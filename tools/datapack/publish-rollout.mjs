#!/usr/bin/env node
// #1692: releases/<N>.json을 rollout 변환 후 catalog/current.json으로 PUT 게시.
// 흐름: storage 해석(oci-par / s3-sigv4 / home-minio) → GET releases/<N> + current.json(채널·CAS 대조)
//       → buildRolloutManifest → verifyReferencedPacks(fail-closed)
//       → putCurrentAndVerify(변환본, expectedPreviousSha256 CAS) / dry-run 시 PUT 생략.
import { isMainModule } from "../lib/is-main-module.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  createOciParStorageAdapter,
  putCurrentAndVerify,
  verifyReferencedPacks,
} from "./lib/object-storage-publish.mjs";
import { validateManifest } from "./lib/manifest-validation.mjs";
import {
  isHomeMinioStorageEnv,
  s3SigV4ConfigFromEnv,
  signedRequest,
} from "./publish-object-storage.mjs";
import { buildRolloutManifest } from "./update-rollout.mjs";

const ALLOWED_STORAGE_MODES = new Set(["oci-par", "s3-sigv4", "home-minio"]);
const ALLOWED_CHANNELS = new Set(["dev", "staging", "production"]);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/u;

export function parseExpectedCurrentSha256(value) {
  if (value === undefined) return undefined;
  if (value === "absent") return null;
  if (typeof value === "string" && SHA256_HEX_RE.test(value)) return value;
  throw new Error("--expected-current-sha256 must be 'absent' or a 64-char lowercase hex SHA-256");
}

function assertMatchingS3BaseUrl(parsedBaseUrl, endpoint) {
  if (!parsedBaseUrl) return;
  const endpointUrl = new URL(endpoint);
  if (parsedBaseUrl.origin !== endpointUrl.origin) {
    throw new Error("--base-url origin does not match EASYSUBWAY_OBJECT_STORAGE_ENDPOINT");
  }
}

function createS3SigV4RolloutStorage(config, mode) {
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
  };
}

export function resolveRolloutStorage(args, env = process.env) {
  const requestedMode = args.get("storage-mode")?.trim();
  if (requestedMode !== undefined && !ALLOWED_STORAGE_MODES.has(requestedMode)) {
    throw new Error(`--storage-mode must be one of: ${[...ALLOWED_STORAGE_MODES].join(", ")}`);
  }
  const rawBaseUrl = args.get("base-url")?.trim();
  const parsedBaseUrl = rawBaseUrl ? new URL(rawBaseUrl) : null;

  if (requestedMode === "oci-par") {
    if (!parsedBaseUrl) throw new Error("--storage-mode oci-par requires --base-url");
    return createOciParStorageAdapter(parsedBaseUrl);
  }
  if (requestedMode === "home-minio") {
    if (!isHomeMinioStorageEnv(env)) {
      throw new Error("--storage-mode home-minio requires valid home MinIO relay S3 SigV4 environment variables");
    }
    const config = s3SigV4ConfigFromEnv(env);
    assertMatchingS3BaseUrl(parsedBaseUrl, config.endpoint);
    return createS3SigV4RolloutStorage(config, "home-minio");
  }
  if (requestedMode === "s3-sigv4") {
    const config = s3SigV4ConfigFromEnv(env);
    if (!config) {
      throw new Error("--storage-mode s3-sigv4 requires S3 SigV4 environment variables");
    }
    assertMatchingS3BaseUrl(parsedBaseUrl, config.endpoint);
    return createS3SigV4RolloutStorage(config, "s3-sigv4");
  }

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
      return createOciParStorageAdapter(parsedBaseUrl);
    }
  }
  if (isHomeMinioStorageEnv(env)) {
    const config = s3SigV4ConfigFromEnv(env);
    return createS3SigV4RolloutStorage(config, "home-minio");
  }
  const s3Config = s3SigV4ConfigFromEnv(env);
  if (s3Config) {
    return createS3SigV4RolloutStorage(s3Config, "s3-sigv4");
  }
  throw new Error("missing storage target: pass --base-url (OCI PAR) or configure S3 SigV4 environment variables");
}

export async function runPublishRollout(argv, env = process.env) {
  const args = parseArgs(argv);
  const targetSequence = Number(requireArg(args, "target-sequence"));
  const percentage = Number(requireArg(args, "percentage"));
  const channel = args.get("channel") ?? "production";
  const reason = args.get("reason") ?? null;
  const idempotencyKey = args.get("idempotency-key") ?? null;
  const expectedCurrentSha256 = parseExpectedCurrentSha256(args.get("expected-current-sha256"));
  const dryRun = args.has("dry-run");

  if (!Number.isInteger(targetSequence) || targetSequence < 1) {
    throw new Error("--target-sequence must be a positive integer");
  }
  if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
    throw new Error("--percentage must be integer 0..100");
  }
  if (!ALLOWED_CHANNELS.has(channel)) {
    throw new Error(`--channel must be one of: ${[...ALLOWED_CHANNELS].join(", ")}`);
  }

  const storage = resolveRolloutStorage(args, env);

  // (1) releases/<N>.json GET + 검증 + 채널·시퀀스 일치 검사 (fail-closed)
  const releaseKey = `catalog/releases/${targetSequence}.json`;
  const releaseResponse = await storage.getObject(releaseKey);
  if (releaseResponse.statusCode !== 200) {
    throw new Error(`rollout target ${releaseKey} not found (HTTP ${releaseResponse.statusCode})`);
  }
  const manifest = JSON.parse(releaseResponse.body.toString("utf8"));
  validateManifest(manifest, { requireProduction: channel === "production", releasesTarget: true });
  if (manifest.channel !== channel) {
    throw new Error(`rollout target channel mismatch: ${manifest.channel} != ${channel}`);
  }
  if (manifest.releaseSequence !== targetSequence) {
    throw new Error(`rollout target releaseSequence mismatch: ${manifest.releaseSequence} != ${targetSequence}`);
  }

  // (2) current.json GET (seed 계승 + 채널 일치 + CAS 기대 해시 검증)
  const currentRes = await storage.getObject("catalog/current.json");
  if (currentRes.statusCode !== 200 && currentRes.statusCode !== 404) {
    throw new Error(`current.json GET failed with HTTP ${currentRes.statusCode}`);
  }
  const currentBytes = currentRes.statusCode === 200 ? currentRes.body : null;
  const current = currentBytes ? JSON.parse(currentBytes.toString("utf8")) : null;
  if (current !== null && current.channel !== channel) {
    throw new Error(`current manifest channel mismatch: ${current.channel} != ${channel}`);
  }
  const previousCurrentSha256 = currentBytes ? sha256(currentBytes) : null;
  if (expectedCurrentSha256 !== undefined && previousCurrentSha256 !== expectedCurrentSha256) {
    throw new Error(
      `catalog/current.json CAS precondition failed: expected ${String(expectedCurrentSha256)}, got ${String(previousCurrentSha256)}`,
    );
  }

  // (3) rollout 변환본 계산
  const rolloutManifest = buildRolloutManifest({ releases: manifest, current, targetSequence, percentage });
  const rolloutBytes = Buffer.from(JSON.stringify(rolloutManifest));

  // (4) 참조 팩 존재·sha256 대조 (fail-closed)
  await verifyReferencedPacks(storage, manifest);

  // (5) current.json CAS PUT + 재검증 (dry-run 시 생략)
  const casExpectedSha256 = expectedCurrentSha256 !== undefined ? expectedCurrentSha256 : previousCurrentSha256;
  if (!dryRun) {
    await putCurrentAndVerify(storage, rolloutBytes, casExpectedSha256);
  }

  return {
    targetSequence,
    percentage,
    channel,
    storageMode: storage.mode,
    previousCurrentSha256,
    newCurrentSha256: sha256(rolloutBytes),
    reason,
    idempotencyKey,
  };
}

export function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--dry-run") {
      args.set("dry-run", "true");
      continue;
    }
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      throw new Error(`invalid argument near ${key ?? "<end>"}`);
    }
    args.set(key.slice(2), value);
    i += 1;
  }
  return args;
}

function requireArg(args, name) {
  const v = args.get(name);
  if (!v) throw new Error(`missing required argument: --${name}`);
  return v;
}

async function main() {
  const report = await runPublishRollout(process.argv.slice(2), process.env);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
