import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "../../lib/hash.mjs";
import { validateKricAccessibilitySnapshotIdentity } from "../collect-kric-accessibility-snapshots.mjs";
import { deriveFreshnessExpiresAt } from "../freshness-policy.mjs";
import {
  admittedIncheonAccessibilityEvidence,
  validateProductionIncheonAccessibilityFixture,
} from "../materialize-incheon-accessibility.mjs";
import { incheonAccessibilitySourceId } from "./datapack-freshness-evaluator.mjs";
import { readPinnedBuildJson, requiredSourceSnapshots } from "./datapack-pinned-inputs.mjs";
import { candidateBuildNow, requiredStringArray } from "./datapack-value-validators.mjs";
import { KRIC_ESCALATOR_SOURCE_ID, kricQueryFacilities, kricStationContexts } from "./kric-standard-facilities.mjs";

const defaultRepositoryRoot = path.resolve(import.meta.dirname, "../../..");
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/u;

export async function admittedTrackedIncheonAccessibilityEvidence(reference, {
  sourceInventory,
  topologySnapshot,
  repositoryRoot = defaultRepositoryRoot,
  topologyMode = "exact-current",
  now = candidateBuildNow(),
} = {}) {
  const pinned = await readPinnedBuildJson(
    reference,
    "registered Incheon accessibility snapshot",
    ["path", "sha256", "snapshotId"],
    repositoryRoot,
  );
  const admission = admittedIncheonAccessibilityEvidence({
    sourceInventory,
    snapshot: pinned.value,
    snapshotBytes: pinned.bytes,
    topologySnapshot,
    topologyMode,
    now,
  });
  if (pinned.pinned.snapshotId !== admission.snapshotId
    || pinned.pinned.path !== admission.snapshotPath) {
    throw new Error("pinned Incheon accessibility admission identity mismatch");
  }
  return admission;
}

export async function admittedRegisteredIncheonAccessibilityEvidence(buildSpec, {
  sourceInventory,
  topologySnapshot,
  repositoryRoot = defaultRepositoryRoot,
  topologyMode = "exact-current",
  now = candidateBuildNow(),
} = {}) {
  const validatedProjections = requiredSourceSnapshots(
    buildSpec?.sourceSnapshots,
    "buildSpec.sourceSnapshots",
    now,
  ).filter(({ sourceId }) => sourceId === incheonAccessibilitySourceId);
  const projections = buildSpec.sourceSnapshots.filter(
    ({ sourceId }) => sourceId === incheonAccessibilitySourceId,
  );
  if (validatedProjections.length !== 1 || projections.length !== 1
    || validatedProjections[0].snapshotId !== projections[0].snapshotId) {
    throw new Error("buildSpec requires exactly one registered Incheon accessibility projection");
  }
  const [projection] = projections;
  const sourceSnapshotIds = requiredStringArray(
    buildSpec?.sourceSnapshotIds,
    "buildSpec.sourceSnapshotIds",
  );
  if (sourceSnapshotIds.filter((snapshotId) => snapshotId === projection.snapshotId).length !== 1) {
    throw new Error("buildSpec requires the registered Incheon accessibility snapshot exactly once");
  }
  const ledgerRow = await validateRegisteredIncheonAccessibilityLedgerProjection(buildSpec, projection, repositoryRoot);
  const source = sourceInventory?.sources?.find(({ id }) => id === incheonAccessibilitySourceId);
  const registration = source?.registrationEvidence;
  const admission = await admittedTrackedIncheonAccessibilityEvidence({
    path: `tools/datapack/sources/${registration?.snapshotId}.json`,
    sha256: registration?.snapshotFileSha256,
    snapshotId: registration?.snapshotId,
  }, {
    sourceInventory,
    topologySnapshot,
    repositoryRoot,
    topologyMode,
    now,
  });
  const snapshotPath = `tools/datapack/sources/${admission.snapshotId}.json`;
  const requestedPath = path.resolve(repositoryRoot, snapshotPath);
  const metadata = await lstat(requestedPath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error("registered Incheon accessibility snapshot must be a regular non-symlink file");
  }
  const snapshotBytes = await readFile(requestedPath);
  const snapshot = JSON.parse(snapshotBytes);
  const admittedRegistration = admission.source.registrationEvidence;
  if (projection.snapshotId !== admission.snapshotId
    || ledgerRow.contentSha256 !== admittedRegistration.contentSha256
    || ledgerRow.contentSha256 !== admission.evidenceHash
    || projection.rawObjectUri !== admittedRegistration.rawObjectUri
    || projection.rawSha256 !== admittedRegistration.rawObjectSha256
    || projection.schemaFingerprint !== admittedRegistration.normalizedSchemaFingerprint
    || projection.adminReviewRecordHash !== admittedRegistration.adminReviewRecordHash
    || projection.licenseStatus !== "PASS"
    || projection.redistributionAllowed !== true
    || projection.credentialRedacted !== true
    || projection.snapshotStatus !== "LOCKED") {
    throw new Error("registered Incheon accessibility projection does not match admission");
  }
  return { admission, projection, snapshot, snapshotBytes };
}

async function validateRegisteredIncheonAccessibilityLedgerProjection(
  buildSpec,
  projection,
  repositoryRoot,
) {
  const ledgerPath = path.join(repositoryRoot, "tools/datapack/release/source-snapshots.json");
  const metadata = await lstat(ledgerPath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error("registered Incheon source snapshot ledger must be a regular non-symlink file");
  }
  const ledgerBytes = await readFile(ledgerPath);
  const ledger = JSON.parse(ledgerBytes);
  if (!Array.isArray(ledger)) throw new Error("registered Incheon source snapshot ledger is invalid");
  const selectedIds = requiredStringArray(buildSpec.sourceSnapshotIds, "buildSpec.sourceSnapshotIds");
  const selectedIdSet = new Set(selectedIds);
  const selected = ledger.filter(({ snapshotId }) => selectedIdSet.has(snapshotId));
  if (selected.length !== selectedIds.length
    || new Set(selected.map(({ snapshotId }) => snapshotId)).size !== selectedIds.length
    || sha256(Buffer.from(JSON.stringify(selected))) !== buildSpec.sourceSnapshotSetHash) {
    throw new Error("buildSpec source snapshot set is not bound to the tracked ledger");
  }
  const rows = selected.filter(({ sourceId }) => sourceId === incheonAccessibilitySourceId);
  if (rows.length !== 1 || rows[0].snapshotId !== projection.snapshotId) {
    throw new Error("registered Incheon accessibility ledger selection is invalid");
  }
  const row = rows[0];
  const expected = Object.fromEntries([
    "snapshotId", "sourceId", "rawObjectUri", "rawSha256", "redactedRequestFingerprint",
    "schemaFingerprint", "licenseStatus", "redistributionAllowed", "adminReviewRecordHash",
    "snapshotStatus", "credentialRedacted", "freshnessExpiresAt", "rawRetentionExpiresAt",
    "governancePolicyVersion", "governancePolicySha256",
  ].map((key) => [key, row[key]]));
  if (!isDeepStrictEqual(projection, expected)) {
    throw new Error("registered Incheon accessibility projection does not match tracked ledger");
  }
  return row;
}

export function validateRegisteredIncheonAccessibilityFixture(
  packs,
  { admission, projection },
  now = candidateBuildNow(),
) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())
    || admission?.source?.id !== incheonAccessibilitySourceId
    || admission.source.requiredForProductionPack !== true
    || admission.source.productionUseAllowed !== true
    || admission.source.license?.redistributionAllowed !== true
    || !SHA256_HEX_PATTERN.test(admission.evidenceHash ?? "")
    || admission.source.registrationEvidence?.contentSha256 !== admission.evidenceHash
    || projection?.snapshotId !== admission.snapshotId
    || projection.rawObjectUri !== admission.source.registrationEvidence?.rawObjectUri
    || projection.rawSha256 !== admission.source.registrationEvidence?.rawObjectSha256
    || projection.schemaFingerprint !== admission.source.registrationEvidence?.normalizedSchemaFingerprint
    || projection.adminReviewRecordHash !== admission.source.registrationEvidence?.adminReviewRecordHash
    || projection.snapshotStatus !== "LOCKED"
    || projection.licenseStatus !== "PASS"
    || projection.redistributionAllowed !== true
    || projection.credentialRedacted !== true
    || Date.parse(projection.freshnessExpiresAt) <= now.getTime()) {
    throw new Error("registered Incheon accessibility projection is invalid or stale");
  }
  for (const row of packs.flatMap((pack) => [
    ...(pack?.facilities ?? []),
    ...(pack?.stationFacilityEvidence ?? []),
  ]).filter(({ sourceId }) => sourceId === incheonAccessibilitySourceId)) {
    if (row.sourceId !== admission.source.id
      || row.sourceSnapshotId !== admission.snapshotId
      || row.evidenceHash !== admission.evidenceHash) {
      throw new Error("registered Incheon accessibility row does not match admission");
    }
  }
  return validateProductionIncheonAccessibilityFixture(packs, admission);
}

export async function loadVerifiedLedgerAndFreshnessPolicy(repositoryRoot = defaultRepositoryRoot) {
  const ledgerPath = path.join(repositoryRoot, "tools/datapack/release/source-snapshots.json");
  const policyPath = path.join(repositoryRoot, "release/product-gates/datapack-freshness-sla.json");
  const [ledgerStat, policyStat] = await Promise.all([lstat(ledgerPath), lstat(policyPath)]);
  if (!ledgerStat.isFile() || ledgerStat.isSymbolicLink()
    || !policyStat.isFile() || policyStat.isSymbolicLink()) {
    throw new Error("non-regular ledger or policy file");
  }
  const [ledgerBytes, policyBytes] = await Promise.all([readFile(ledgerPath), readFile(policyPath)]);
  const ledger = JSON.parse(ledgerBytes);
  const freshnessPolicy = JSON.parse(policyBytes);
  if (!Array.isArray(ledger) || !Array.isArray(freshnessPolicy?.sourceClasses)) {
    throw new Error("invalid ledger or freshness policy");
  }
  return { ledger, freshnessPolicy };
}

function deriveVerifiedLedgerFreshness(freshnessPolicy, sourceId, row, evidenceFreshUntil) {
  const matchingClasses = freshnessPolicy.sourceClasses.filter((entry) =>
    Array.isArray(entry?.sourceIds) && entry.sourceIds.includes(sourceId));
  if (matchingClasses.length !== 1 || typeof matchingClasses[0].basisField !== "string") {
    throw new Error("ambiguous or missing freshness sourceClass");
  }
  const [sourceClass] = matchingClasses;
  const expectedFreshnessExpiresAt = deriveFreshnessExpiresAt({
    policy: freshnessPolicy,
    sourceClassId: sourceClass.id,
    basisAt: row[sourceClass.basisField],
    providerValidUntil: row.providerValidUntil,
    evaluationAt: row.retrievedAt,
  });
  if (row.freshnessExpiresAt !== expectedFreshnessExpiresAt
    || !Number.isFinite(Date.parse(row.freshnessExpiresAt))
    || Date.parse(row.freshnessExpiresAt) < Date.parse(evidenceFreshUntil)) {
    throw new Error("ledger freshness mismatch");
  }
  return row.freshnessExpiresAt;
}

// KRIC 에스컬레이터(requiredForProductionPack=false)는 buildSpec.sourceSnapshots에 실리지 않으므로,
// 원장(LOCKED)과 freshness policy(P90D) 결속을 검증한 뒤 원장 만료 시각을 사용한다(prepare-nationwide-candidate-run.mjs:666과 동일).
async function resolveVerifiedKricEscalatorLedgerFreshness(kricEscalatorSource, evidence, repositoryRoot) {
  try {
    const { ledger, freshnessPolicy } = await loadVerifiedLedgerAndFreshnessPolicy(repositoryRoot);
    const matchingRows = ledger.filter((row) =>
      row?.sourceId === KRIC_ESCALATOR_SOURCE_ID && row?.snapshotId === evidence.snapshotId);
    if (matchingRows.length !== 1) throw new Error("ambiguous or missing ledger row");
    const [row] = matchingRows;
    if (row.snapshotStatus !== "LOCKED"
      || row.licenseStatus !== "PASS"
      || row.redistributionAllowed !== true
      || row.credentialRedacted !== true
      || row.retrievedAt !== evidence.capturedAt
      || row.contentSha256 !== evidence.contentSha256
      || row.schemaFingerprint !== evidence.schemaFingerprint
      || row.rawReceipt?.snapshotFileSha256 !== evidence.snapshotFileSha256
      || row.rawReceipt?.snapshotRawSha256 !== evidence.rawSha256
      || row.adminReviewRecordHash !== kricEscalatorSource.admissionEvidence?.adminReviewRecordHash) {
      throw new Error("ledger row binding mismatch");
    }
    return deriveVerifiedLedgerFreshness(freshnessPolicy, KRIC_ESCALATOR_SOURCE_ID, row, evidence.freshUntil);
  } catch {
    throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
  }
}

// 인천 1·2호선 시간표 역시 buildSpec.sourceSnapshots에 실리지 않으므로, 스냅샷 수집 창(24h)을 넘긴 후보 시계에서는
// 원장(LOCKED)과 freshness policy(incheon_timetable_observation, P30D) 결속을 Fail-Closed로 검증한 원장 만료 시각을 사용한다.
export async function resolveVerifiedIncheonTimetableLedgerFreshness(
  source,
  evidence,
  pinnedSha256,
  repositoryRoot = defaultRepositoryRoot,
  { ledgerAndPolicy = null } = {},
) {
  const sourceId = source?.id;
  try {
    if (typeof sourceId !== "string" || sourceId.length === 0) {
      throw new Error("missing source id");
    }
    const { ledger, freshnessPolicy } = ledgerAndPolicy ?? await loadVerifiedLedgerAndFreshnessPolicy(repositoryRoot);
    const matchingRows = ledger.filter((row) =>
      row?.sourceId === sourceId && row?.snapshotId === evidence?.snapshotId);
    if (matchingRows.length !== 1) throw new Error("ambiguous or missing ledger row");
    const [row] = matchingRows;
    const sourceLicenseHash = source.admissionEvidence?.licenseEvidenceHash;
    const rowLicenseHash = row.admissionEvidence?.licenseEvidenceHash;
    const licenseHashPresent = sourceLicenseHash !== undefined || rowLicenseHash !== undefined;
    if (row.snapshotStatus !== "LOCKED"
      || row.licenseStatus !== "PASS"
      || row.redistributionAllowed !== true
      || row.credentialRedacted !== true
      || row.capturedAt !== evidence.capturedAt
      || row.retrievedAt !== evidence.capturedAt
      || row.freshUntil !== evidence.freshUntil
      || row.rawSha256 !== evidence.rawSha256
      || row.contentSha256 !== evidence.contentSha256
      || row.rawObjectSha256 !== pinnedSha256
      || (licenseHashPresent && (!SHA256_HEX_PATTERN.test(sourceLicenseHash ?? "") || rowLicenseHash !== sourceLicenseHash))) {
      throw new Error("ledger row binding mismatch");
    }
    return deriveVerifiedLedgerFreshness(freshnessPolicy, sourceId, row, evidence.freshUntil);
  } catch {
    throw new Error(`${sourceId ?? "incheon-timetable"} evidence freshness is invalid`);
  }
}

export async function admittedKricEscalatorAccessibilityEvidence(
  sourceInventory,
  productionPacks,
  repositoryRoot = defaultRepositoryRoot,
  { ledgerFreshness = false } = {},
) {
  const escalatorPacks = (productionPacks ?? []).filter((pack) => [
    ...(pack?.facilities ?? []),
    ...(pack?.stationFacilityEvidence ?? []),
    ...(pack?.networkEdges ?? []).filter(({ edgeType }) => ["ENTRY", "EXIT"].includes(edgeType)),
  ].some(({ sourceId }) => sourceId === KRIC_ESCALATOR_SOURCE_ID));
  if (escalatorPacks.length === 0) return null;
  const kricEscalatorSource = sourceInventory?.sources?.find(({ id }) => id === KRIC_ESCALATOR_SOURCE_ID);
  const evidence = kricEscalatorSource?.accessibilityAdmissionEvidence;
  if (evidence == null) return null;
  if (kricEscalatorSource.requiredForProductionPack !== false
    || kricEscalatorSource.productionUseAllowed !== true
    || kricEscalatorSource.capabilities?.facility?.productionUseAllowed !== true
    || kricEscalatorSource.license?.redistributionAllowed !== true
    || evidence.decision !== "APPROVED"
    || evidence.productionUseAllowed !== true
    || typeof evidence.snapshotId !== "string"
    || evidence.snapshotId.length === 0
    || evidence.snapshotPath !== `tools/datapack/sources/${evidence.snapshotId}.json`
    || typeof evidence.licenseEvidenceHash !== "string"
    || evidence.licenseEvidenceHash.length === 0
    || evidence.licenseEvidenceHash !== kricEscalatorSource.admissionEvidence?.licenseEvidenceHash) {
    throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
  }
  let snapshot;
  try {
    const { value: rawSnapshot } = await readPinnedBuildJson(
      { path: evidence.snapshotPath, sha256: evidence.snapshotFileSha256 },
      "kricEscalatorSource.accessibilityAdmissionEvidence",
      undefined,
      repositoryRoot,
    );
    snapshot = validateKricAccessibilitySnapshotIdentity(rawSnapshot);
  } catch {
    throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
  }
  if (snapshot.snapshotId !== evidence.snapshotId
    || snapshot.sourceId !== KRIC_ESCALATOR_SOURCE_ID
    || snapshot.rawSha256 !== evidence.rawSha256
    || snapshot.contentSha256 !== evidence.contentSha256
    || snapshot.capturedAt !== evidence.capturedAt
    || snapshot.observedAt !== evidence.observedAt
    || snapshot.freshUntil !== evidence.freshUntil
    || snapshot.schemaFingerprint !== evidence.schemaFingerprint
    || snapshot.absenceEvidenceMode !== evidence.absenceEvidenceMode
    || !Array.isArray(snapshot.queries)) {
    throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
  }
  const queries = snapshot.queries.filter(({ status }) => status !== "UNVERIFIED_EVIDENCE_BLOCKED");
  const evidenceHashes = new Set();
  for (const pack of escalatorPacks) {
    if (!Array.isArray(pack.stations) || !Array.isArray(pack.stationLines)) {
      throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
    }
    const stationNames = new Map(pack.stations.map(({ id, nameKo }) => [id, nameKo]));
    const stationContexts = kricStationContexts(snapshot, queries, pack.stationLines);
    for (const query of queries) {
      const stationName = stationNames.get(query.stationId);
      if (typeof stationName !== "string" || stationName.length === 0) {
        throw new Error(`production accessibility snapshot mismatch: ${KRIC_ESCALATOR_SOURCE_ID}`);
      }
      const observed = kricQueryFacilities({
        snapshot,
        query,
        stationName,
        stationContexts,
      });
      for (const row of observed.facilities) evidenceHashes.add(row.evidenceHash);
      for (const row of observed.statusEvidence) evidenceHashes.add(row.evidenceHash);
    }
  }
  const result = {
    source: kricEscalatorSource,
    snapshotId: evidence.snapshotId,
    freshUntil: evidence.freshUntil,
    evidenceHashes,
  };
  if (ledgerFreshness === true) {
    result.ledgerFreshnessExpiresAt = await resolveVerifiedKricEscalatorLedgerFreshness(
      kricEscalatorSource,
      evidence,
      repositoryRoot,
    );
  }
  return result;
}
