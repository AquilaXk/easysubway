#!/usr/bin/env node
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { isDeepStrictEqual } from "node:util";

import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import {
  createSourceRegistrationTransaction,
  SOURCE_REGISTRATION_OUTPUTS,
} from "./lib/source-registration-transaction.mjs";
import { requiredUtcInstant } from "./lib/utc-instant.mjs";
import {
  buildMolitRailwayTransferMovementSnapshot,
  MOLIT_RAILWAY_TRANSFER_MOVEMENT_ADMITTED_RAW_SHA256,
  MOLIT_RAILWAY_TRANSFER_MOVEMENT_SOURCE_ID,
  molitRailwayTransferMovementEditionFromSnapshotId,
} from "./collect-molit-railway-transfer-movement.mjs";
import { deriveFreshnessExpiresAt } from "./freshness-policy.mjs";
import {
  deriveRawRetentionExpiresAt,
  evaluateSourceGovernance,
  validateSourceGovernancePolicy,
} from "./source-governance-policy.mjs";
import { validateLineage } from "./source-snapshot-policy.mjs";
import { sha256 } from "../lib/hash.mjs";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SOURCE_ID = MOLIT_RAILWAY_TRANSFER_MOVEMENT_SOURCE_ID;
const SOURCE_CLASS_ID = "annual_official_file";
const CANDIDATES_PATH = "tools/datapack/source-candidates.json";
const DETAIL_PAGE_URL = "https://www.data.go.kr/data/15130556/fileData.do";
const OUTPUTS = SOURCE_REGISTRATION_OUTPUTS;
const MAX_EVIDENCE_BYTES = 64 * 1024;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const EVIDENCE_KEYS = Object.freeze([
  "schemaVersion", "artifactKind", "contractVersion", "sourceId", "snapshotId", "observedAt",
  "operation", "lockedSnapshot", "providerObservation", "outcome", "credentialRedacted", "evidenceHash",
]);
const OPERATION_KEYS = Object.freeze(["method", "operationId", "detailPageUrl"]);
const LOCKED_SNAPSHOT_KEYS = Object.freeze([
  "metadataPath", "metadataFileSha256", "rawSha256", "gzipSha256", "sortedContentSha256", "rowCount",
]);
const PROVIDER_OBSERVATION_KEYS = Object.freeze([
  "rawSha256", "byteSize", "canonicalRowsSha256", "totalCount",
]);

const sha = (value) => sha256(value);
const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const fail = (code) => {
  throw new Error(`MOLIT_TRANSFER_RETENTION_${code}`);
};

function parse(bytes, label) {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    fail(`${label}_INVALID`);
  }
}

function instant(value, label) {
  let millis;
  try {
    millis = requiredUtcInstant(value, label);
  } catch {
    fail(`${label}_INVALID`);
  }
  if (new Date(millis).toISOString() !== value) fail(`${label}_INVALID`);
  return millis;
}

function one(items, predicate, label) {
  const matches = Array.isArray(items) ? items.filter((item) => predicate(item)) : [];
  if (matches.length !== 1) fail(`${label}_MISSING_OR_AMBIGUOUS`);
  return matches[0];
}

function exactKeys(value, keys) {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return false;
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key, index) => key === keys[index]);
}

async function readEvidenceFile(filePath, repositoryRoot) {
  if (!path.isAbsolute(filePath ?? "")) fail("ARGUMENT");
  const resolved = path.resolve(filePath);
  if (resolved === repositoryRoot || resolved.startsWith(`${repositoryRoot}${path.sep}`)) fail("EVIDENCE_FILE");
  let handle;
  try {
    handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await handle.stat();
    if (!before.isFile() || before.size < 1 || before.size > MAX_EVIDENCE_BYTES) fail("EVIDENCE_FILE");
    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (!after.isFile() || after.dev !== before.dev || after.ino !== before.ino
      || after.size !== before.size || offset !== before.size) fail("EVIDENCE_FILE");
    return { absolute: resolved, bytes };
  } catch (error) {
    if (/^MOLIT_TRANSFER_RETENTION_/u.test(error?.message ?? "")) throw error;
    fail("EVIDENCE_FILE");
  } finally {
    try { await handle?.close(); } catch {}
  }
}

function validateMetadata(metadata, metadataBytes, gzipBytes, admission, freshnessPolicy) {
  if (!Buffer.isBuffer(metadataBytes) || !Buffer.isBuffer(gzipBytes)
    || metadata?.schemaVersion !== 1
    || metadata.artifactKind !== "molit-railway-transfer-movement-snapshot-metadata"
    || metadata.sourceId !== SOURCE_ID
    || metadata.snapshotId !== admission.snapshotId
    || metadata.detailUrl !== DETAIL_PAGE_URL
    || !SHA256_PATTERN.test(metadata.rawSha256 ?? "")
    || !SHA256_PATTERN.test(metadata.gzipSha256 ?? "")
    || !SHA256_PATTERN.test(metadata.sortedContentSha256 ?? "")
    || !SHA256_PATTERN.test(metadata.licenseSha256 ?? "")
    || metadata.gzipSha256 !== sha(gzipBytes)
    || !Number.isSafeInteger(metadata.rowCount)
    || metadata.rowCount < 1) {
    fail("SOURCE_IDENTITY");
  }
  instant(metadata.capturedAt, "metadata.capturedAt");
  instant(metadata.observedAt, "metadata.observedAt");
  instant(metadata.freshUntil, "metadata.freshUntil");
  let editionDate;
  try {
    editionDate = molitRailwayTransferMovementEditionFromSnapshotId(metadata.snapshotId);
  } catch {
    fail("SOURCE_IDENTITY");
  }
  if (metadata.gzipPath !== `${metadata.snapshotId}.csv.gz`) fail("SOURCE_IDENTITY");
  const rawBytes = gunzipWithLimit(gzipBytes, {
    maxOutputLength: 128 * 1024 * 1024,
    label: `${SOURCE_ID} snapshot`,
  });
  if (sha(rawBytes) !== metadata.rawSha256) fail("SOURCE_IDENTITY");
  let rebuilt;
  try {
    rebuilt = buildMolitRailwayTransferMovementSnapshot({
      bytes: rawBytes,
      capturedAt: metadata.capturedAt,
      editionDate,
      freshnessPolicy,
      expectedRowCount: admission.rowCount,
      expectedRawSha256: admission.rawSha256,
    });
  } catch {
    fail("SOURCE_IDENTITY");
  }
  const { gzipBytes: ignoredGzipBytes, gzipSha256: ignoredGzipSha256, rows: ignoredRows, ...rebuiltMetadata } = rebuilt;
  const { gzipSha256: ignoredMetadataGzipSha256, ...logicalMetadata } = metadata;
  if (JSON.stringify({ ...rebuiltMetadata, gzipPath: metadata.gzipPath }) !== JSON.stringify(logicalMetadata)) {
    fail("SOURCE_IDENTITY");
  }
  return { rawBytes, rawByteSize: rawBytes.length };
}

function validateEvidence(evidence, metadata, metadataBytes, admission, rawByteSize) {
  if (!exactKeys(evidence, EVIDENCE_KEYS)) fail("EVIDENCE");
  const { evidenceHash, ...payload } = evidence;
  if (!SHA256_PATTERN.test(evidenceHash ?? "") || evidenceHash !== sha(JSON.stringify(payload))) fail("EVIDENCE");
  let editionDate;
  try {
    editionDate = molitRailwayTransferMovementEditionFromSnapshotId(metadata.snapshotId);
  } catch {
    fail("EVIDENCE");
  }
  const metadataPath = `tools/datapack/sources/${metadata.snapshotId}.csv.gz.json`;
  if (evidence.schemaVersion !== 1
    || evidence.artifactKind !== "current-molit-transfer-source-revalidation-evidence"
    || evidence.contractVersion !== "1.0.0"
    || evidence.sourceId !== SOURCE_ID
    || evidence.snapshotId !== metadata.snapshotId
    || evidence.outcome !== "NO_CHANGE_REVALIDATED"
    || evidence.credentialRedacted !== true
    || !exactKeys(evidence.operation, OPERATION_KEYS)
    || evidence.operation.method !== "FILE_DOWNLOAD"
    || evidence.operation.operationId !== `15130556-fileData-${editionDate}`
    || evidence.operation.detailPageUrl !== DETAIL_PAGE_URL
    || !exactKeys(evidence.lockedSnapshot, LOCKED_SNAPSHOT_KEYS)
    || evidence.lockedSnapshot.metadataPath !== metadataPath
    || evidence.lockedSnapshot.metadataPath !== admission.metadataPath
    || evidence.lockedSnapshot.metadataFileSha256 !== sha(metadataBytes)
    || evidence.lockedSnapshot.metadataFileSha256 !== admission.metadataFileSha256
    || evidence.lockedSnapshot.rawSha256 !== metadata.rawSha256
    || evidence.lockedSnapshot.rawSha256 !== admission.rawSha256
    || evidence.lockedSnapshot.gzipSha256 !== metadata.gzipSha256
    || evidence.lockedSnapshot.gzipSha256 !== admission.gzipSha256
    || evidence.lockedSnapshot.sortedContentSha256 !== metadata.sortedContentSha256
    || evidence.lockedSnapshot.rowCount !== metadata.rowCount
    || evidence.lockedSnapshot.rowCount !== admission.rowCount
    || !exactKeys(evidence.providerObservation, PROVIDER_OBSERVATION_KEYS)
    || evidence.providerObservation.rawSha256 !== metadata.rawSha256
    || evidence.providerObservation.byteSize !== rawByteSize
    || evidence.providerObservation.canonicalRowsSha256 !== metadata.sortedContentSha256
    || evidence.providerObservation.totalCount !== metadata.rowCount) {
    fail("EVIDENCE");
  }
  instant(evidence.observedAt, "evidence.observedAt");
  return { metadataPath };
}

function withRevalidationEvidenceSha256(row, evidenceSha256) {
  const updated = {};
  let placed = false;
  for (const [key, value] of Object.entries(row)) {
    updated[key] = value;
    if (key === "rawRetentionExpiresAt") {
      updated.revalidationEvidenceSha256 = evidenceSha256;
      placed = true;
    }
  }
  if (!placed) updated.revalidationEvidenceSha256 = evidenceSha256;
  return updated;
}

export async function buildCurrentMolitTransferRawRetentionOutputs({
  repositoryRoot = ROOT,
  revalidationEvidence,
  now = new Date(),
} = {}) {
  if (!(now instanceof Date) || Number.isNaN(now.valueOf())) fail("NOW_INVALID");
  const root = path.resolve(repositoryRoot);
  const currentBytes = await Promise.all(OUTPUTS.map((relative) => readFile(path.join(root, relative))));
  const [inventory, ledger, governance, freshness] = currentBytes.map((bytes, index) => parse(bytes, "OUTPUT"));
  const evidenceFile = await readEvidenceFile(revalidationEvidence, root);
  const evidence = parse(evidenceFile.bytes, "EVIDENCE");
  const candidateBytes = await readFile(path.join(root, CANDIDATES_PATH));
  const candidates = parse(candidateBytes, "CANDIDATES");

  const { policySources } = validateSourceGovernancePolicy({
    policy: governance,
    inventory,
    freshnessPolicy: freshness,
  });
  const heads = validateLineage(ledger).headsBySource;
  const head = one(ledger, ({ snapshotId }) => snapshotId === heads[SOURCE_ID], "LEDGER_HEAD");
  if (head.sourceId !== SOURCE_ID || head.snapshotStatus !== "LOCKED" || head.licenseStatus !== "PASS"
    || head.schemaStatus !== "PASS" || head.fetchStatus !== "SUCCESS" || head.redistributionAllowed !== true
    || head.credentialRedacted !== true) fail("LEDGER_HEAD");

  const source = one(inventory.sources, ({ id }) => id === SOURCE_ID, "INVENTORY_SOURCE");
  const candidate = one(candidates.candidates, ({ id }) => id === SOURCE_ID, "SOURCE_CANDIDATE");
  const admission = source.rawSnapshotAdmission;
  if (candidate.admissionStatus !== "official_snapshot_admitted"
    || !isDeepStrictEqual(candidate.rawSnapshotAdmission, admission)
    || admission?.status !== "LOCKED"
    || admission.snapshotId !== head.snapshotId
    || admission.metadataPath !== `tools/datapack/sources/${admission.snapshotId}.csv.gz.json`
    || admission.rawSha256 !== head.rawSha256
    || admission.gzipSha256 !== head.gzipSha256
    || admission.rowCount !== head.rowCount
    || MOLIT_RAILWAY_TRANSFER_MOVEMENT_ADMITTED_RAW_SHA256[admission.snapshotId] !== admission.rawSha256) {
    fail("SNAPSHOT_BINDING");
  }
  const metadataBytes = await readFile(path.join(root, admission.metadataPath));
  if (sha(metadataBytes) !== admission.metadataFileSha256) fail("SOURCE_IDENTITY");
  const metadata = parse(metadataBytes, "METADATA");
  const gzipPath = `tools/datapack/sources/${metadata.gzipPath}`;
  const gzipBytes = await readFile(path.join(root, gzipPath));
  if (sha(gzipBytes) !== admission.gzipSha256) fail("SOURCE_IDENTITY");
  const { rawByteSize } = validateMetadata(metadata, metadataBytes, gzipBytes, admission, freshness);
  const { metadataPath } = validateEvidence(evidence, metadata, metadataBytes, admission, rawByteSize);

  if (head.rawSha256 !== metadata.rawSha256 || head.gzipSha256 !== metadata.gzipSha256
    || head.rowCount !== metadata.rowCount || head.contentSha256 !== metadata.sortedContentSha256
    || head.observedAt !== metadata.observedAt || head.freshUntil !== metadata.freshUntil
    || head.freshnessExpiresAt !== metadata.freshUntil || head.schemaFingerprint !== metadata.schemaFingerprint
    || head.rawObjectUri !== metadataPath.replace(/\.json$/u, "")) {
    fail("LEDGER_HEAD");
  }

  const policy = policySources.get(SOURCE_ID);
  const review = policy?.licenseReview;
  if (source.requiredForProductionPack !== false
    || source.admissionEvidence?.decision != null
    || source.admissionEvidence?.licenseEvidenceHash !== metadata.licenseSha256
    || source.license?.redistributionAllowed !== true || source.license?.commercialUseAllowed !== true
    || source.license?.derivativeWorkAllowed !== true
    || review?.status !== "APPROVED" || review.termsHash !== source.admissionEvidence?.licenseEvidenceHash
    || review.termsHash !== metadata.licenseSha256
    || !(requiredUtcInstant(review.nextReviewAt, "license nextReviewAt") > now.getTime())) {
    fail("LICENSE_REVIEW");
  }
  if (source.retrievedAt !== head.retrievedAt.slice(0, 10)) fail("INVENTORY_BINDING");

  const sourceClass = one(freshness.sourceClasses, ({ sourceIds }) => sourceIds?.includes(SOURCE_ID), "FRESHNESS_CLASS");
  if (sourceClass.id !== SOURCE_CLASS_ID || sourceClass.id !== policy.sourceClassId
    || sourceClass.basisField !== "observedAt") fail("FRESHNESS_POLICY");
  const freshnessExpiresAt = deriveFreshnessExpiresAt({
    policy: freshness,
    sourceClassId: sourceClass.id,
    basisAt: metadata[sourceClass.basisField],
    evaluationAt: now.toISOString(),
  });
  if (freshnessExpiresAt !== metadata.freshUntil || Date.parse(freshnessExpiresAt) <= now.getTime()) {
    fail("FRESHNESS_POLICY");
  }

  const observedAtMillis = instant(evidence.observedAt, "evidence.observedAt");
  const headRetrievedAtMillis = instant(head.retrievedAt, "head.retrievedAt");
  if (observedAtMillis > now.getTime()) fail("OBSERVATION_FUTURE");
  if (observedAtMillis <= instant(metadata.capturedAt, "metadata.capturedAt")) fail("OBSERVATION_STALE");
  if (observedAtMillis < headRetrievedAtMillis) fail("OBSERVATION_STALE");
  const rawRetentionExpiresAt = deriveRawRetentionExpiresAt({
    policy: governance,
    sourceId: SOURCE_ID,
    retrievedAt: evidence.observedAt,
  });
  if (Date.parse(rawRetentionExpiresAt) <= now.getTime()) fail("RETENTION_EXPIRED");
  if (observedAtMillis === headRetrievedAtMillis) {
    if (head.revalidationEvidenceSha256 !== evidence.evidenceHash
      || head.rawRetentionExpiresAt !== rawRetentionExpiresAt) fail("OBSERVATION_CONFLICT");
  }

  const row = withRevalidationEvidenceSha256({
    ...head,
    retrievedAt: evidence.observedAt,
    rawRetentionExpiresAt,
  }, evidence.evidenceHash);
  const nextLedger = ledger.map((entry) => (entry.snapshotId === head.snapshotId ? row : entry));
  validateLineage(nextLedger);
  const nextInventory = structuredClone(inventory);
  const nextSource = nextInventory.sources.find(({ id }) => id === SOURCE_ID);
  nextSource.retrievedAt = evidence.observedAt.slice(0, 10);
  nextSource.admissionEvidence = {
    ...nextSource.admissionEvidence,
    snapshotId: head.snapshotId,
    revalidationEvidenceSha256: evidence.evidenceHash,
    revalidatedAt: evidence.observedAt,
  };
  validateSourceGovernancePolicy({ policy: governance, inventory: nextInventory, freshnessPolicy: freshness });
  const evaluation = evaluateSourceGovernance({
    source: nextSource,
    snapshot: row,
    policy: governance,
    freshnessPolicy: freshness,
    evaluationAt: now.toISOString(),
  });
  if (evaluation.decision !== "GO") fail("GOVERNANCE");

  const inputs = [
    evidenceFile,
    { relative: metadataPath, bytes: metadataBytes },
    { relative: gzipPath, bytes: gzipBytes },
    { relative: CANDIDATES_PATH, bytes: candidateBytes },
  ];
  const values = [json(nextInventory), json(nextLedger), currentBytes[2], currentBytes[3]];
  return OUTPUTS.map((relative, index) => ({
    relative,
    bytes: values[index],
    prestateBytes: currentBytes[index],
    inputs,
  }));
}

const transaction = createSourceRegistrationTransaction({
  label: SOURCE_ID,
  validateOutputs(outputs) {
    const inputs = outputs?.[0]?.inputs;
    if (!Array.isArray(outputs) || !isDeepStrictEqual(outputs.map(({ relative }) => relative), [...OUTPUTS])
      || !Array.isArray(inputs) || inputs.length !== 4
      || outputs.some((output) => !Buffer.isBuffer(output.bytes) || !Buffer.isBuffer(output.prestateBytes)
        || output.inputs !== inputs)) {
      fail("OUTPUTS_INVALID");
    }
  },
});

export async function refreshCurrentMolitTransferRawRetention({
  repositoryRoot = ROOT,
  revalidationEvidence,
  expectedHeadSha,
  now = new Date(),
  gitRunner = async (args, settings) => (await promisify(execFile)("git", args, settings)).stdout,
} = {}) {
  const root = path.resolve(repositoryRoot);
  if (!/^[a-f0-9]{40}$/u.test(expectedHeadSha ?? "")
    || String(await gitRunner(["rev-parse", "HEAD"], { cwd: root })).trim() !== expectedHeadSha) {
    fail("EXECUTION_HEAD");
  }
  await transaction.recover({ repositoryRoot: root });
  const outputs = await buildCurrentMolitTransferRawRetentionOutputs({ repositoryRoot: root, revalidationEvidence, now });
  await transaction.commit({ repositoryRoot: root, outputs });
  const nextLedger = parse(outputs[1].bytes, "OUTPUT");
  const row = nextLedger.find(({ snapshotId }) => snapshotId === validateLineage(nextLedger).headsBySource[SOURCE_ID]);
  return {
    sourceId: SOURCE_ID,
    snapshotId: row.snapshotId,
    status: "REFRESHED",
    rawRetentionExpiresAt: row.rawRetentionExpiresAt,
    revalidationEvidenceSha256: row.revalidationEvidenceSha256,
  };
}

export function parseCurrentMolitTransferRawRetentionArgs(argv) {
  const names = ["revalidation-evidence", "expected-head-sha"];
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index]?.startsWith("--") ? argv[index].slice(2) : null;
    if (!names.includes(name) || Object.hasOwn(args, name)
      || typeof argv[index + 1] !== "string" || argv[index + 1].startsWith("--")) {
      fail("ARGUMENT");
    }
    args[name] = argv[index + 1];
  }
  if (names.some((name) => !Object.hasOwn(args, name))) {
    fail("ARGUMENT");
  }
  if (!path.isAbsolute(args["revalidation-evidence"])) fail("ARGUMENT");
  return {
    revalidationEvidence: args["revalidation-evidence"],
    expectedHeadSha: args["expected-head-sha"],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const args = parseCurrentMolitTransferRawRetentionArgs(process.argv.slice(2));
    const result = await refreshCurrentMolitTransferRawRetention(args);
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : `${SOURCE_ID} retention refresh failed`);
    process.exitCode = 1;
  }
}
