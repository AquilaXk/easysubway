import { lstat, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import { NATIVE_ADMISSION_KINDS } from "../build-current-five-region-source-fan-in.mjs";
import { requiredCredentialFreeObjectUri, requiredObjectKey } from "../source-snapshot-policy.mjs";
import {
  assertExactKeys,
  candidateBuildNow,
  officialOdFareQuoteValues,
  requiredPositiveSafeInteger,
  requiredString,
  requiredStringArray,
  requiredUtcDateString,
  sha256HexString,
} from "./datapack-value-validators.mjs";
import { officialOdFareQuoteSetHash } from "./official-od-fare-evidence.mjs";

const defaultRepositoryRoot = path.resolve(import.meta.dirname, "../../..");
const sourceSnapshotStatuses = new Set(["LOCKED"]);
const stationCatalogPackIdentityKeys = Object.freeze([
  "artifactKind",
  "manifestVersion",
  "catalogPackId",
  "stationSetSha256",
  "payloadSha256",
  "manifestSha256",
]);

export function pinnedBuildInput(reference, label, keys = ["path", "sha256"]) {
  assertExactKeys(reference, keys, label);
  return {
    path: requiredString(reference.path, `${label}.path`),
    sha256: sha256HexString(reference.sha256, `${label}.sha256`),
    ...(reference.snapshotId === undefined
      ? {}
      : { snapshotId: requiredString(reference.snapshotId, `${label}.snapshotId`) }),
  };
}

export async function readPinnedBuildJson(reference, label, keys, repositoryRoot = defaultRepositoryRoot) {
  const pinned = pinnedBuildInput(reference, label, keys);
  const requestedPath = path.resolve(repositoryRoot, pinned.path);
  const metadata = await lstat(requestedPath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label}.path must be a regular non-symlink file`);
  }
  const bytes = await readFile(await resolveBuildInputPath(
    pinned.path,
    `${label}.path`,
    repositoryRoot,
  ));
  if (sha256(bytes) !== pinned.sha256) throw new Error(`${label}.sha256 must match tracked input bytes`);
  return { bytes, pinned, value: JSON.parse(bytes) };
}

export function requiredTopologyInputPackIdentity(identity, label) {
  assertExactKeys(identity, ["id", "sha256", "sqliteSha256", "byteSize"], label);
  return {
    id: requiredString(identity.id, `${label}.id`),
    sha256: sha256HexString(identity.sha256, `${label}.sha256`),
    sqliteSha256: sha256HexString(identity.sqliteSha256, `${label}.sqliteSha256`),
    byteSize: requiredPositiveSafeInteger(identity.byteSize, `${label}.byteSize`),
  };
}

export function sameTopologyInputPackIdentity(left, right) {
  return left.id === right.id
    && left.sha256 === right.sha256
    && left.sqliteSha256 === right.sqliteSha256
    && left.byteSize === right.byteSize;
}

export function requiredStationCatalogPackIdentity(identity, label) {
  assertExactKeys(identity, stationCatalogPackIdentityKeys, label);
  if (identity.artifactKind !== "station-catalog-pack" || identity.manifestVersion !== 1) {
    throw new Error(`${label} must identify a station-catalog-pack manifest v1`);
  }
  return {
    artifactKind: identity.artifactKind,
    manifestVersion: identity.manifestVersion,
    catalogPackId: requiredString(identity.catalogPackId, `${label}.catalogPackId`),
    stationSetSha256: sha256HexString(identity.stationSetSha256, `${label}.stationSetSha256`),
    payloadSha256: sha256HexString(identity.payloadSha256, `${label}.payloadSha256`),
    manifestSha256: sha256HexString(identity.manifestSha256, `${label}.manifestSha256`),
  };
}

export function sameStationCatalogPackIdentity(left, right) {
  return stationCatalogPackIdentityKeys.every((key) => left?.[key] === right?.[key]);
}

export function validateOfficialOdFareEvidence(evidence, fixture, admissions, admissionBytes) {
  const allCandidateQuotes = fixture?.packs?.flatMap((pack) => pack.officialOdFareQuotes ?? []) ?? [];
  const candidateQuotes = evidence == null
    ? allCandidateQuotes
    : allCandidateQuotes.filter((quote) => quote.sourceId === evidence.sourceId);
  if (evidence == null && candidateQuotes.length === 0) return null;
  const label = "officialOdFareEvidence";
  const keys = ["sourceId", "snapshotId", "evidenceHash", "admissionHash", "quoteSetHash", "mappingLedgerHash", "quotes"];
  assertExactKeys(evidence, keys, label);
  const admission = admissions.get(requiredString(evidence.sourceId, `${label}.sourceId`));
  if (admission?.decision !== "APPROVED") throw new Error(`${label} requires an approved admission`);
  if (requiredString(evidence.snapshotId, `${label}.snapshotId`) !== admission.snapshotId) {
    throw new Error(`${label}.snapshotId must match admission`);
  }
  if (sha256HexString(evidence.evidenceHash, `${label}.evidenceHash`) !== admission.evidenceHash) {
    throw new Error(`${label}.evidenceHash must match admission`);
  }
  if (sha256HexString(evidence.admissionHash, `${label}.admissionHash`) !== sha256(admissionBytes)) {
    throw new Error(`${label}.admissionHash must match tracked admission bytes`);
  }
  if (sha256HexString(evidence.quoteSetHash, `${label}.quoteSetHash`) !== admission.quoteSetHash) {
    throw new Error(`${label}.quoteSetHash must match admission`);
  }
  if (sha256HexString(evidence.mappingLedgerHash, `${label}.mappingLedgerHash`) !== admission.fareStationLineMappingLedgerHash) {
    throw new Error(`${label}.mappingLedgerHash must match admission`);
  }
  if (!Array.isArray(evidence.quotes) || evidence.quotes.length !== admission.quoteCount) {
    throw new Error(`${label}.quotes count must match admission`);
  }
  for (const quote of evidence.quotes) officialOdFareQuoteValues(quote, admission);
  if (officialOdFareQuoteSetHash(evidence.quotes) !== admission.quoteSetHash) {
    throw new Error(`${label}.quotes must match admission quote set`);
  }
  if (officialOdFareQuoteSetHash(candidateQuotes) !== officialOdFareQuoteSetHash(evidence.quotes)) {
    throw new Error(`${label}.quotes must match candidate fixture quote set`);
  }
  return evidence;
}

function requiredSourceSnapshotRawObjectUri(snapshot, label) {
  const isRawSnapshotAdmission = Array.isArray(snapshot.admissionRecordSha256s)
    && snapshot.admissionRecordSha256s.length > 0
    && snapshot.admissionRecordSha256s.every((record) => record?.kind === "rawSnapshotAdmission");
  if (isRawSnapshotAdmission && typeof snapshot.rawObjectUri === "string" && snapshot.rawObjectUri.startsWith("tools/datapack/sources/")) {
    return requiredObjectKey(snapshot.rawObjectUri, label);
  }
  return requiredCredentialFreeObjectUri(snapshot.rawObjectUri, label);
}

export function requiredSourceSnapshots(value, label, now = candidateBuildNow()) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label} must be a non-empty array`);
  }
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError(`${label} validation time is invalid`);
  }
  return value.map((snapshot, index) => {
    const prefix = `${label}[${index}]`;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new Error(`${prefix} must be an object`);
    }
    const normalized = {
      snapshotId: requiredString(snapshot.snapshotId, `${prefix}.snapshotId`),
      sourceId: requiredString(snapshot.sourceId, `${prefix}.sourceId`),
      rawObjectUri: requiredSourceSnapshotRawObjectUri(snapshot, `${prefix}.rawObjectUri`),
      rawSha256: sha256HexString(snapshot.rawSha256, `${prefix}.rawSha256`),
      redactedRequestFingerprint: sha256HexString(
        snapshot.redactedRequestFingerprint,
        `${prefix}.redactedRequestFingerprint`,
      ),
      schemaFingerprint: sha256HexString(snapshot.schemaFingerprint, `${prefix}.schemaFingerprint`),
      licenseStatus: requiredString(snapshot.licenseStatus, `${prefix}.licenseStatus`),
      redistributionAllowed: snapshot.redistributionAllowed,
      snapshotStatus: requiredString(snapshot.snapshotStatus, `${prefix}.snapshotStatus`),
      credentialRedacted: snapshot.credentialRedacted,
      freshnessExpiresAt: requiredUtcDateString(snapshot.freshnessExpiresAt, `${prefix}.freshnessExpiresAt`),
    };
    if (snapshot.rawRetentionExpiresAt) {
      normalized.rawRetentionExpiresAt = requiredUtcDateString(
        snapshot.rawRetentionExpiresAt,
        `${prefix}.rawRetentionExpiresAt`,
      );
    }
    if (snapshot.governancePolicyVersion) {
      normalized.governancePolicyVersion = requiredString(
        snapshot.governancePolicyVersion,
        `${prefix}.governancePolicyVersion`,
      );
    }
    if (snapshot.governancePolicySha256) {
      normalized.governancePolicySha256 = sha256HexString(
        snapshot.governancePolicySha256,
        `${prefix}.governancePolicySha256`,
      );
    }
    const hasGeneric = Object.hasOwn(snapshot, "adminReviewRecordHash");
    const hasNative = Object.hasOwn(snapshot, "admissionRecordSha256s");
    if (hasGeneric === hasNative) {
      throw new Error(`${prefix} must contain exactly one admission projection`);
    }
    if (hasGeneric) {
      normalized.adminReviewRecordHash = sha256HexString(snapshot.adminReviewRecordHash, `${prefix}.adminReviewRecordHash`);
    } else if (!Array.isArray(snapshot.admissionRecordSha256s) || snapshot.admissionRecordSha256s.length === 0
      || snapshot.admissionRecordSha256s.some((record) => !NATIVE_ADMISSION_KINDS.includes(record?.kind)
        || !/^[a-f0-9]{64}$/.test(record.sha256 ?? ""))) {
      throw new Error(`${prefix}.admissionRecordSha256s is invalid`);
    } else {
      normalized.admissionRecordSha256s = structuredClone(snapshot.admissionRecordSha256s);
    }
    if (normalized.licenseStatus !== "PASS") {
      throw new Error(`${prefix}.licenseStatus must be PASS`);
    }
    if (snapshot.redistributionAllowed !== true) {
      throw new Error(`${prefix}.redistributionAllowed must be true`);
    }
    if (!sourceSnapshotStatuses.has(normalized.snapshotStatus)) {
      throw new Error(`${prefix}.snapshotStatus must be LOCKED`);
    }
    if (snapshot.credentialRedacted !== true) {
      throw new Error(`${prefix}.credentialRedacted must be true`);
    }
    if (Date.parse(normalized.freshnessExpiresAt) <= now.getTime()) {
      throw new Error(`${prefix}.freshnessExpiresAt must be in the future`);
    }
    return normalized;
  });
}

export function assertSourceSnapshotSet(sourceSnapshotIds, sourceSnapshots) {
  const ids = requiredStringArray(sourceSnapshotIds, "buildSpec.sourceSnapshotIds")
    .sort((left, right) => codepointCompare(left, right));
  const snapshotIds = sourceSnapshots
    .map((snapshot) => snapshot.snapshotId)
    .sort((left, right) => codepointCompare(left, right));
  if (JSON.stringify(ids) !== JSON.stringify(snapshotIds)) {
    throw new Error("buildSpec.sourceSnapshotIds must match buildSpec.sourceSnapshots[].snapshotId");
  }
}

export async function resolveBuildInputPath(value, label, repositoryRoot = defaultRepositoryRoot) {
  const resolved = path.resolve(repositoryRoot, requiredString(value, label));
  const canonicalPath = await realpath(resolved);
  if (!(await isWithinAllowedBuildInputRoot(canonicalPath, repositoryRoot))) {
    throw new Error(`${label} must stay inside repository or temp directory`);
  }
  return canonicalPath;
}

export async function isWithinAllowedBuildInputRoot(resolvedPath, repositoryRoot = defaultRepositoryRoot) {
  const allowedRoots = await allowedBuildInputRoots(repositoryRoot);
  return allowedRoots.some((allowedRoot) => {
    const relative = path.relative(allowedRoot, resolvedPath);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  });
}

export async function allowedBuildInputRoots(repositoryRoot = defaultRepositoryRoot) {
  const candidateRoots = [repositoryRoot, tmpdir(), process.env.RUNNER_TEMP]
    .filter((value) => typeof value === "string" && value.trim() !== "")
    .map((value) => path.resolve(value));
  const canonicalRoots = [];
  for (const candidateRoot of candidateRoots) {
    try {
      canonicalRoots.push(await realpath(candidateRoot));
    } catch {
      // Optional CI temp roots may be absent in local runs.
    }
  }
  return canonicalRoots;
}
