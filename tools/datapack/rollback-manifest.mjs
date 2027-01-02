#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildRescueManifest, validateRollbackApproval } from "./build-rescue-manifest.mjs";
import { signingPrivateKey } from "./lib/manifest-signing.mjs";
import { signingKeyId, validateManifest } from "./lib/manifest-validation.mjs";
import {
  createOciParStorageAdapter,
  putCurrentAndVerify,
  putImmutableAndVerify,
  request,
  validateReferencedPacksForRescue,
} from "./lib/object-storage-publish.mjs";
import {
  homeObjectStorageClientFromEnv,
  isHomeMinioStorageEnv,
  objectStorageClient,
  s3SigV4ConfigFromEnv,
  signedRequest,
} from "./publish-object-storage.mjs";
import { sha256 } from "../lib/hash.mjs";

const ALLOWED_STORAGE_MODES = new Set(["oci-par", "s3-sigv4", "home-minio"]);

async function main() {
  const startedAtMs = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const targetSequence = positiveInteger(Number(requiredArg(args, "target-sequence")), "--target-sequence");
  const failedSequence = positiveInteger(Number(requiredArg(args, "failed-sequence")), "--failed-sequence");
  const channel = requiredArg(args, "channel");
  const dryRun = args.has("dry-run");
  const execute = args.has("execute");
  if (dryRun && execute) {
    throw new Error("--dry-run and --execute are mutually exclusive");
  }
  if (channel === "production" && !dryRun && !execute) {
    throw new Error("production rollback requires explicit --dry-run or --execute");
  }
  const storage = resolveRollbackStorage(args, process.env);
  const baseUrl = storage.targetUrl;
  const approval = validateRollbackApproval(
    JSON.parse(await readFile(path.resolve(requiredArg(args, "approval")), "utf8")),
  );
  const manifestOutput = path.resolve(requiredArg(args, "manifest-output"));
  const evidenceOutput = path.resolve(requiredArg(args, "evidence-output"));

  const currentResponse = await getRequiredObject(storage, "catalog/current.json");
  const currentBytes = currentResponse.body;
  const current = JSON.parse(currentBytes.toString("utf8"));
  validateManifest(current, { requireProduction: channel === "production" });
  if (current.channel !== channel) throw new Error(`current channel mismatch: ${current.channel} != ${channel}`);

  const releaseKey = `catalog/releases/${targetSequence}.json`;
  const knownGoodResponse = await getRequiredObject(storage, releaseKey);
  const knownGoodBytes = knownGoodResponse.body;
  const knownGood = JSON.parse(knownGoodBytes.toString("utf8"));
  validateManifest(knownGood, { requireProduction: channel === "production", releasesTarget: true });
  if (knownGood.channel !== channel) throw new Error(`known-good channel mismatch: ${knownGood.channel} != ${channel}`);
  if (knownGood.releaseSequence !== targetSequence) throw new Error("known-good releaseSequence mismatch");
  if (approval.targetChannel !== channel) throw new Error("approval targetChannel mismatch");
  if (approval.knownGoodManifestSha256 !== sha256(knownGoodBytes)) {
    throw new Error("approval known-good manifest identity mismatch");
  }
  await validateReferencedPacksForRescue(storage, knownGood);
  const catalogSequences = await authenticatedCatalogSequences(storage, channel);

  if (isSameApprovedRescue(current, approval, targetSequence)) {
    if (approval.failedManifestSha256 !== current.rollbackProvenance.failedManifestSha256) {
      throw new Error("approval failed manifest identity mismatch");
    }
    if (Date.parse(current.expiresAt) <= Date.now()) {
      throw new Error("idempotent rescue expired");
    }
    if (Math.max(...catalogSequences) > current.releaseSequence) {
      throw new Error("immutable catalog advanced beyond the idempotent rescue");
    }
    if (sha256(knownGoodBytes) !== current.rollbackProvenance.knownGoodManifestSha256) {
      throw new Error("idempotent rescue known-good manifest identity mismatch");
    }
    const immutable = await getRequiredObject(storage, `catalog/releases/${current.releaseSequence}.json`);
    if (sha256(immutable.body) !== sha256(currentBytes)) {
      throw new Error("idempotent rescue immutable/current identity mismatch");
    }
    const report = buildReport({
      knownGood,
      knownGoodBytes,
      rescue: current,
      rescueBytes: currentBytes,
      approval,
      baseUrl,
      dryRun,
      manifestLastStatus: "PASS",
      startedAtMs,
      idempotentReplay: true,
    });
    await Promise.all([
      writeOutput(manifestOutput, currentBytes),
      writeOutput(evidenceOutput, Buffer.from(`${JSON.stringify(report, null, 2)}\n`)),
    ]);
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }

  if (current.releaseSequence !== failedSequence) {
    throw new Error("failedSequence must match current manifest releaseSequence");
  }
  const failedResponse = await getRequiredObject(storage, `catalog/releases/${failedSequence}.json`);
  const failedBytes = failedResponse.body;
  const failed = JSON.parse(failedBytes.toString("utf8"));
  validateManifest(failed, { requireProduction: channel === "production", releasesTarget: true });
  if (failed.channel !== channel || failed.releaseSequence !== failedSequence) {
    throw new Error("failed immutable release identity mismatch");
  }
  if (approval.failedManifestSha256 !== sha256(failedBytes)) {
    throw new Error("approval failed manifest identity mismatch");
  }
  const hasProductionPack = knownGood.packs?.some((pack) => pack.artifactKind === "production");
  const result = buildRescueManifest({
    currentManifest: failed,
    currentManifestBytes: failedBytes,
    failedSequence,
    knownGoodManifest: knownGood,
    knownGoodManifestBytes: knownGoodBytes,
    catalogSequences,
    approval,
    publishedAt: requiredArg(args, "published-at"),
    expiresAt: requiredArg(args, "expires-at"),
    ...(args.has("signing-key-id")
      ? { signingKeyId: args.get("signing-key-id") }
      : (hasProductionPack ? { signingKeyId: signingKeyId() } : {})),
    privateKey: hasProductionPack
      ? signingPrivateKey()
      : undefined,
  });
  await writeOutput(manifestOutput, result.manifestBytes);

  let manifestLastStatus = "NOT_EXECUTED";
  if (!dryRun) {
    const rescueKey = `catalog/releases/${result.manifest.releaseSequence}.json`;
    await putImmutableAndVerify(storage, rescueKey, result.manifestBytes);
    await putCurrentAndVerify(storage, result.manifestBytes, sha256(currentBytes));
    manifestLastStatus = "PASS";
  }
  const report = {
    ...result.evidence,
    status: "PASS",
    validatorStatus: "PASS",
    manifestLastStatus,
    dryRun,
    productionExecuted: !dryRun && channel === "production" && !isLoopback(baseUrl.hostname),
    executionEnvironment: executionEnvironment(baseUrl, channel, dryRun),
    idempotentReplay: false,
    startedAt: new Date(startedAtMs).toISOString(),
    completedAt: new Date().toISOString(),
    recoveryDurationSeconds: Math.max(0, Math.ceil((Date.now() - startedAtMs) / 1000)),
  };
  await writeOutput(evidenceOutput, Buffer.from(`${JSON.stringify(report, null, 2)}\n`));
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

function buildReport({ knownGood, knownGoodBytes, rescue, rescueBytes, approval, baseUrl, dryRun, manifestLastStatus, startedAtMs, idempotentReplay }) {
  return {
    schemaVersion: 1,
    artifactKind: "datapack-rollback-rescue-evidence",
    rollbackApprovalEventId: approval.rollbackApprovalEventId,
    approvedByRole: approval.approvedByRole,
    approvedAt: approval.approvedAt,
    reasonCode: approval.reasonCode,
    from: {
      channel: rescue.channel,
      releaseSequence: rescue.rollbackProvenance.currentReleaseSequence,
      manifestSha256: rescue.rollbackProvenance.failedManifestSha256,
    },
    failed: {
      channel: rescue.channel,
      releaseSequence: rescue.rollbackProvenance.failedReleaseSequence,
      manifestSha256: rescue.rollbackProvenance.failedManifestSha256,
    },
    knownGood: {
      ...identity(knownGood, knownGoodBytes),
      packs: knownGood.packs.map((pack) => ({ id: pack.id, version: pack.version, sha256: pack.sha256, sqliteSha256: pack.sqliteSha256 })),
    },
    rescue: identity(rescue, rescueBytes),
    status: "PASS",
    validatorStatus: "PASS",
    manifestLastStatus,
    dryRun,
    productionExecuted: !dryRun && rescue.channel === "production" && !isLoopback(baseUrl.hostname),
    executionEnvironment: executionEnvironment(baseUrl, rescue.channel, dryRun),
    idempotentReplay,
    startedAt: new Date(startedAtMs).toISOString(),
    completedAt: new Date().toISOString(),
    recoveryDurationSeconds: Math.max(0, Math.ceil((Date.now() - startedAtMs) / 1000)),
  };
}

function isSameApprovedRescue(current, approval, targetSequence) {
  const provenance = current.rollbackProvenance;
  return provenance?.kind === "MONOTONIC_RESCUE"
    && provenance.rollbackApprovalEventId === approval.rollbackApprovalEventId
    && provenance.approvedByRole === approval.approvedByRole
    && provenance.approvedAt === approval.approvedAt
    && provenance.reasonCode === approval.reasonCode
    && provenance.knownGoodReleaseSequence === targetSequence;
}

function identity(manifest, bytes) {
  return { channel: manifest.channel, releaseSequence: manifest.releaseSequence, manifestSha256: sha256(bytes) };
}

export function resolveRollbackStorage(args, env = process.env) {
  const requestedMode = args.get("storage-mode")?.trim();
  if (requestedMode !== undefined && !ALLOWED_STORAGE_MODES.has(requestedMode)) {
    throw new Error(`--storage-mode must be one of: ${[...ALLOWED_STORAGE_MODES].join(", ")}`);
  }
  const rawBaseUrl = args.get("base-url")?.trim();
  const parsedBaseUrl = rawBaseUrl ? new URL(rawBaseUrl) : null;

  if (requestedMode === "oci-par") {
    if (!parsedBaseUrl) throw new Error("--storage-mode oci-par requires --base-url");
    return createOciParRollbackStorage(parsedBaseUrl);
  }
  if (requestedMode === "home-minio") {
    if (!isHomeMinioStorageEnv(env)) {
      throw new Error("--storage-mode home-minio requires valid home MinIO relay S3 SigV4 environment variables");
    }
    const config = s3SigV4ConfigFromEnv(env);
    assertMatchingS3BaseUrl(parsedBaseUrl, config.endpoint);
    return createS3SigV4RollbackStorage(config, "home-minio", homeObjectStorageClientFromEnv(env));
  }
  if (requestedMode === "s3-sigv4") {
    const config = s3SigV4ConfigFromEnv(env);
    if (!config) {
      throw new Error("--storage-mode s3-sigv4 requires S3 SigV4 environment variables");
    }
    assertMatchingS3BaseUrl(parsedBaseUrl, config.endpoint);
    return createS3SigV4RollbackStorage(config, "s3-sigv4", s3ClientForConfig(env, config));
  }

  // --storage-mode 미지정 시:
  // (1) --base-url이 주어지고 S3 endpoint origin과 다르면 기존 OCI PAR 경로를 그대로 유지한다.
  // (2) --base-url이 생략되었거나 S3 endpoint origin과 일치하면 홈 MinIO 또는 일반 S3 SigV4 경로를 선택한다.
  if (parsedBaseUrl) {
    const envEndpoint = env?.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT?.trim();
    let matchesS3Origin = false;
    if (envEndpoint) {
      try {
        matchesS3Origin = new URL(envEndpoint).origin === parsedBaseUrl.origin;
      } catch {
        matchesS3Origin = false;
      }
    }
    if (!matchesS3Origin) {
      return createOciParRollbackStorage(parsedBaseUrl);
    }
  }
  if (isHomeMinioStorageEnv(env)) {
    const config = s3SigV4ConfigFromEnv(env);
    return createS3SigV4RollbackStorage(config, "home-minio", homeObjectStorageClientFromEnv(env));
  }
  const s3Config = s3SigV4ConfigFromEnv(env);
  if (s3Config) {
    return createS3SigV4RollbackStorage(s3Config, "s3-sigv4", s3ClientForConfig(env, s3Config));
  }
  throw new Error(
    "missing storage target: pass --base-url (OCI PAR) or configure S3 SigV4 environment variables",
  );
}

function assertMatchingS3BaseUrl(parsedBaseUrl, endpoint) {
  if (!parsedBaseUrl) return;
  const endpointUrl = new URL(endpoint);
  if (parsedBaseUrl.origin !== endpointUrl.origin) {
    throw new Error("--base-url origin does not match EASYSUBWAY_OBJECT_STORAGE_ENDPOINT");
  }
}

function s3ClientForConfig(env, config) {
  const cleanEnv = {
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: config.endpoint,
    EASYSUBWAY_DATAPACK_BUCKET: config.bucket,
    EASYSUBWAY_OBJECT_STORAGE_REGION: config.region,
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: config.accessKey,
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: config.secretKey,
  };
  return objectStorageClient(cleanEnv);
}

function createOciParRollbackStorage(baseUrl) {
  const adapter = createOciParStorageAdapter(baseUrl);
  return {
    ...adapter,
    listObjectNames: (prefix) => listOciParObjectNames(baseUrl, prefix),
  };
}

function createS3SigV4RollbackStorage(config, mode, client) {
  const endpoint = new URL(config.endpoint);
  return {
    mode,
    targetUrl: endpoint,
    getObject: (key, options = {}) => signedRequest({
      endpoint,
      bucket: config.bucket,
      key,
      region: config.region,
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      method: "GET",
      body: Buffer.alloc(0),
      maxResponseBytes: options.maxResponseBytes,
    }),
    putObject: (key, bytes, headers = {}) => signedRequest({
      endpoint,
      bucket: config.bucket,
      key,
      region: config.region,
      accessKey: config.accessKey,
      secretKey: config.secretKey,
      method: "PUT",
      body: bytes,
      headers: {
        ...headers,
        "x-amz-meta-sha256": sha256(bytes),
        "x-amz-meta-size-bytes": String(bytes.length),
      },
    }),
    listObjectNames: async (prefix) => {
      const objects = await client.listObjects(prefix);
      return objects.map((entry) => entry.key);
    },
  };
}

async function getRequiredObject(storage, key) {
  const response = await storage.getObject(key);
  if (response.statusCode !== 200) throw new Error(`${key} not found (HTTP ${response.statusCode})`);
  return response;
}

async function listOciParObjectNames(baseUrl, prefix) {
  const names = [];
  const starts = new Set();
  let start;
  do {
    if (start && starts.has(start)) throw new Error("immutable catalog pagination did not advance");
    if (start) starts.add(start);
    if (starts.size > 1_000) throw new Error("immutable catalog pagination exceeds 1000 pages");
    const url = new URL(baseUrl);
    url.searchParams.set("prefix", prefix);
    url.searchParams.set("fields", "name,etag");
    if (start) url.searchParams.set("start", start);
    const response = await request(url, "GET");
    if (response.statusCode !== 200) {
      throw new Error(`immutable catalog listing failed with HTTP ${response.statusCode}`);
    }
    let page;
    try {
      page = JSON.parse(response.body.toString("utf8"));
    } catch {
      throw new Error("immutable catalog listing must be JSON");
    }
    if (!page || typeof page !== "object" || !Array.isArray(page.objects)) {
      throw new Error("immutable catalog listing objects must be an array");
    }
    for (const object of page.objects) {
      if (!object || typeof object.name !== "string") {
        throw new Error("immutable catalog object name is required");
      }
      names.push(object.name);
    }
    start = page.nextStartWith;
    if (start !== undefined && (typeof start !== "string" || start.length === 0)) {
      throw new Error("immutable catalog nextStartWith is invalid");
    }
  } while (start);
  return names;
}

async function authenticatedCatalogSequences(storage, channel) {
  const names = await storage.listObjectNames("catalog/releases/");

  const sequences = names.map((name) => {
    const match = name.match(/^catalog\/releases\/([1-9][0-9]*)\.json$/);
    if (!match) throw new Error(`unexpected immutable catalog object: ${name}`);
    return positiveInteger(Number(match[1]), "immutable catalog sequence");
  });
  if (sequences.length === 0 || new Set(sequences).size !== sequences.length) {
    throw new Error("immutable catalog listing must contain unique release sequences");
  }
  const maximum = Math.max(...sequences);
  const maximumResponse = await getRequiredObject(storage, `catalog/releases/${maximum}.json`);
  const maximumManifest = JSON.parse(maximumResponse.body.toString("utf8"));
  validateManifest(maximumManifest, { requireProduction: channel === "production", releasesTarget: true });
  if (maximumManifest.channel !== channel || maximumManifest.releaseSequence !== maximum) {
    throw new Error("maximum immutable release identity mismatch");
  }
  return sequences;
}

async function writeOutput(outputPath, bytes) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, bytes);
}

function isLoopback(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

function executionEnvironment(baseUrl, channel, dryRun) {
  if (dryRun) return "DRY_RUN";
  if (isLoopback(baseUrl.hostname)) return "LOCAL_FIXTURE";
  return channel === "production" ? "PRODUCTION" : "NON_PRODUCTION";
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} must be a positive integer`);
  return value;
}

function parseArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--dry-run" || key === "--execute") {
      const name = key.slice(2);
      if (args.has(name)) throw new Error(`duplicate argument: ${key}`);
      args.set(name, "true");
      continue;
    }
    const value = argv[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`invalid argument near ${key ?? "<end>"}`);
    }
    const name = key.slice(2);
    if (args.has(name)) throw new Error(`duplicate argument: ${key}`);
    args.set(name, value);
    index += 1;
  }
  return args;
}

function requiredArg(args, name) {
  const value = args.get(name);
  if (typeof value !== "string" || value.trim() === "") throw new Error(`missing required argument: --${name}`);
  return value.trim();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
