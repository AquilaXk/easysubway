import { isDeepStrictEqual } from "node:util";

import { sha256 } from "../../lib/hash.mjs";
import { SEOUL_POSITION_SCHEMA_FINGERPRINT } from "../collect-current-static-network-successors.mjs";
import {
  requireCanonicalPublicStaticNetworkV2OuterSnapshot,
  requirePublicStaticNetworkV2Admission,
} from "../public-static-network-v2-admission.mjs";
import { buildSnapshotDiff, validateLineage } from "../source-snapshot-policy.mjs";
import {
  CURRENT_MOLIT_FULL_ROUTE_ROW_COUNT,
  CURRENT_SEOUL_PUBLIC_POSITION_COUNT,
  assertCurrentMolitFullRouteCompleteness,
  assertCurrentSeoulPositionProjectionCompleteness,
} from "./static-network-successor-completeness.mjs";
import { requiredUtcInstant } from "./utc-instant.mjs";

const SHA256 = /^[0-9a-f]{64}$/u;
const MOLIT_V2_FIELDS = Object.freeze([
  "region_code", "region_name", "operator_name", "line_name", "station_sequence", "station_name",
]);
const STATIC_REVALIDATION_SOURCE_IDS = Object.freeze([
  "seoulmetro-station-line-info",
]);
const STATIC_REVALIDATION_EVIDENCE_KEYS = Object.freeze([
  "schemaVersion", "artifactKind", "contractVersion", "sourceId", "previousSnapshotId",
  "observedAt", "operation", "rowCount", "canonicalRawSha256", "schemaFingerprint",
  "providerRecordHashesSha256", "responseSha256", "outcome", "credentialRedacted",
  "evidenceSha256",
]);
const STATIC_CHANGE_ADMISSION_EVIDENCE_KEYS = Object.freeze([
  "schemaVersion", "artifactKind", "contractVersion", "sourceId", "previousSnapshotId",
  "observedAt", "operation", "rowCount", "canonicalRawSha256", "schemaFingerprint",
  "redactedRequestFingerprint", "providerRecordHashesSha256", "responseSha256",
  "canonicalPackSha256", "canonicalMembershipSha256", "rawObjectUri", "outcome",
  "credentialRedacted", "evidenceSha256",
]);

export function canonicalJsonSha256(value) {
  return sha256(Buffer.from(`${JSON.stringify(value)}\n`));
}

export function requireOne(rows, predicate, label) {
  const matches = rows.filter(predicate);
  if (matches.length !== 1) throw new Error(`${label} must have exactly one match`);
  return matches[0];
}

function requireCurrentSuccessorReceipt(snapshot, extension, contentType) {
  const date = snapshot.retrievedAt?.slice(0, 10).replaceAll("-", "");
  const objectKey = date == null
    ? null
    : `source-raw/${snapshot.sourceId}/${date}/${snapshot.rawSha256}.${extension}`;
  const receipt = snapshot.rawReceipt;
  const expectedUri = objectKey == null
    ? null
    : `oci://axvym6vk8g7i/easysubway-datapacks/${objectKey}`;
  if (!SHA256.test(snapshot.rawSha256 ?? "")
    || snapshot.rawObjectUri !== expectedUri
    || receipt?.schemaVersion !== 1
    || receipt.artifactKind !== "static-network-source-raw-object-receipt"
    || receipt.sourceId !== snapshot.sourceId
    || receipt.snapshotId !== snapshot.snapshotId
    || receipt.capturedAt !== snapshot.retrievedAt
    || receipt.rawObjectSha256 !== snapshot.rawSha256
    || receipt.rawObjectUri !== snapshot.rawObjectUri
    || receipt.ociNamespace !== "axvym6vk8g7i"
    || receipt.bucket !== "easysubway-datapacks"
    || receipt.objectKey !== objectKey
    || receipt.contentType !== contentType
    || !Number.isSafeInteger(receipt.byteSize) || receipt.byteSize < 1) {
    throw new Error("current successor OCI receipt binding is invalid");
  }
}

function requireCurrentInventoryHead(sourceInventory, snapshot) {
  const source = requireOne(
    sourceInventory.sources,
    ({ id }) => id === snapshot.sourceId,
    `current successor inventory ${snapshot.sourceId}`,
  );
  const admission = source.admissionEvidence;
  assertNoForbiddenV2SelectedPath(source);
  if (admission?.sourceId !== snapshot.sourceId
    || admission.decision !== "APPROVED"
    || admission.snapshotId !== snapshot.snapshotId
    || admission.rawSha256 !== snapshot.rawSha256
    || admission.schemaFingerprint !== snapshot.schemaFingerprint) {
    throw new Error("current successor inventory head binding is invalid");
  }
  return source;
}

// The static five-record sample is not an activation authority.  The successor
// transaction is the only way the full national membership and public Seoul
// coordinate heads become current.
function assertNoForbiddenV2SelectedPath(value) {
  const visit = (current) => {
    if (typeof current === "string") {
      if (/(?:cyber|\.js(?:\b|$)|s3:\/\/|amazonaws\.com)/iu.test(current)) throw new Error("current v2 selected path is invalid");
      return;
    }
    if (!current || typeof current !== "object") return;
    for (const [key, child] of Object.entries(current)) {
      if (["projectionMigration", "migration", "rootSupersession", "historicalPredecessorAudit"].includes(key)) {
        throw new Error("current v2 selected path is invalid");
      }
      visit(child);
    }
  };
  visit(value);
}

function requireCurrentV2HeadLineage({ snapshot, sourceId, sourceSnapshots }) {
  if (snapshot.sourceId !== sourceId) {
    throw new Error("current v2 successor binding is invalid");
  }
  assertNoForbiddenV2SelectedPath(snapshot);
  if (snapshot.previousSnapshotId === null) {
    if (snapshot.diffSummary !== null) throw new Error("current v2 successor binding is invalid");
    return;
  }
  if (typeof snapshot.previousSnapshotId !== "string" || snapshot.previousSnapshotId.length === 0) {
    throw new Error("current v2 successor binding is invalid");
  }
  const previous = requireOne(
    sourceSnapshots,
    ({ snapshotId }) => snapshotId === snapshot.previousSnapshotId,
    `current v2 predecessor ${sourceId}`,
  );
  const observation = previous.publicStaticNetworkV2Observation;
  if (previous.sourceId !== sourceId
    || observation?.schemaVersion !== 2
    || observation.artifactKind !== "public-static-network-v2-observation"
    || observation.sourceId !== sourceId
    || observation.snapshotId !== previous.snapshotId
    || !isDeepStrictEqual(snapshot.diffSummary, buildSnapshotDiff(previous, snapshot))) {
    throw new Error("current v2 successor binding is invalid");
  }
}

function requireCurrentV2ObservationBinding({ snapshot, sourceId, count }) {
  const observation = snapshot.publicStaticNetworkV2Observation;
  const expectedSchemaFingerprint = sourceId === "seoul-metro-route-map-positions"
    ? SEOUL_POSITION_SCHEMA_FINGERPRINT
    : sha256(Buffer.from(JSON.stringify(MOLIT_V2_FIELDS)));
  if (snapshot.projectionMigration != null
    || observation?.schemaVersion !== 2
    || observation.artifactKind !== "public-static-network-v2-observation"
    || observation.sourceId !== sourceId
    || observation.snapshotId !== snapshot.snapshotId
    || observation.capturedAt !== snapshot.retrievedAt
    || observation.rawSha256 !== snapshot.rawSha256
    || observation.contentSha256 !== snapshot.contentSha256
    || observation.schemaFingerprint !== snapshot.schemaFingerprint
    || observation.schemaFingerprint !== expectedSchemaFingerprint
    || observation.rowCount !== snapshot.rowCount
    || !isDeepStrictEqual(observation.providerRecordHashes, snapshot.providerRecordHashes)
    || !isDeepStrictEqual(observation.rawReceipt, snapshot.rawReceipt)
    || observation.contentSha256 !== canonicalJsonSha256(observation.normalizedProjection)
    || !Array.isArray(observation.normalizedProjection)
    || observation.rowCount !== observation.normalizedProjection.length
    || !isDeepStrictEqual(observation.providerRecordHashes, observation.normalizedProjection.map((record) => sha256(Buffer.from(JSON.stringify(record)))))
    || snapshot.normalizedObservationSha256 !== canonicalJsonSha256(observation)
    || snapshot.rowCount !== count || snapshot.coverageCount !== count
    || !Array.isArray(snapshot.providerRecordHashes) || snapshot.providerRecordHashes.length !== count
    || !snapshot.providerRecordHashes.every((hash) => SHA256.test(hash))) throw new Error("current v2 successor binding is invalid");
  return observation;
}

function verifyCurrentV2SnapshotBinding({ snapshot, sourceId, count, extension, contentType, sourceSnapshots, sourceInventory, now }) {
  requireCurrentV2HeadLineage({ snapshot, sourceId, sourceSnapshots });
  const observation = requireCurrentV2ObservationBinding({ snapshot, sourceId, count });
  requireCanonicalPublicStaticNetworkV2OuterSnapshot({ snapshot, now, requireCurrentFreshness: true });
  if (sourceId === "seoul-metro-route-map-positions") assertCurrentSeoulPositionProjectionCompleteness(observation.normalizedProjection);
  else assertCurrentMolitFullRouteCompleteness(observation.normalizedProjection);
  requireCurrentSuccessorReceipt(snapshot, extension, contentType);
  requireCurrentInventoryHead(sourceInventory, snapshot);
}

function verifyCurrentPublicStaticNetworkV2Heads({ sourceSnapshots, sourceInventory, now = new Date() }) {
  if (!Array.isArray(sourceSnapshots) || sourceInventory?.schemaVersion !== 1 || sourceInventory.artifactKind !== "production-source-inventory" || !Array.isArray(sourceInventory.sources)) throw new Error("current v2 successor inputs are invalid");
  const heads = validateLineage(sourceSnapshots).headsBySource;
  const headFor = (sourceId) => requireOne(sourceSnapshots, ({ snapshotId }) => snapshotId === heads[sourceId], `current v2 successor head ${sourceId}`);
  const positions = headFor("seoul-metro-route-map-positions"); const molit = headFor("molit-urban-rail-full-route");
  for (const [snapshot, sourceId, count, extension, contentType] of [
    [positions, "seoul-metro-route-map-positions", CURRENT_SEOUL_PUBLIC_POSITION_COUNT, "json", "application/json"],
    [molit, "molit-urban-rail-full-route", CURRENT_MOLIT_FULL_ROUTE_ROW_COUNT, "csv", "text/csv; charset=euc-kr"],
  ]) verifyCurrentV2SnapshotBinding({ snapshot, sourceId, count, extension, contentType, sourceSnapshots, sourceInventory, now });
  const positionSource = requireCurrentInventoryHead(sourceInventory, positions);
  const molitSource = requireCurrentInventoryHead(sourceInventory, molit);
  if ([positionSource, molitSource].some(({ requiredForProductionPack, productionUseAllowed }) =>
    requiredForProductionPack !== true || productionUseAllowed !== true)) {
    throw new Error("current v2 production source is invalid");
  }
  requirePublicStaticNetworkV2Admission({ positions, positionSource });
  assertNoForbiddenV2SelectedPath({ positions, molit, positionSource, molitSource });
  return { positions, molit };
}

export function verifyCurrentStaticNetworkSuccessorHeads({ sourceSnapshots, sourceInventory, now = new Date() }) {
  if (!Array.isArray(sourceSnapshots)
    || sourceInventory?.schemaVersion !== 1
    || sourceInventory.artifactKind !== "production-source-inventory"
    || !Array.isArray(sourceInventory.sources)) {
    throw new Error("current successor inputs are invalid");
  }
  const heads = validateLineage(sourceSnapshots).headsBySource;
  const positions = sourceSnapshots.find(({ snapshotId }) => snapshotId === heads["seoul-metro-route-map-positions"]);
  const molit = sourceSnapshots.find(({ snapshotId }) => snapshotId === heads["molit-urban-rail-full-route"]);
  const hasPositionsV2 = positions?.publicStaticNetworkV2Observation != null;
  const hasMolitV2 = molit?.publicStaticNetworkV2Observation != null;
  if (!hasPositionsV2 && !hasMolitV2) throw new Error("V2_MISSING");
  if (hasPositionsV2 !== hasMolitV2) throw new Error("V2_MIXED");
  return verifyCurrentPublicStaticNetworkV2Heads({ sourceSnapshots, sourceInventory, now });
}

function exactObjectKeys(value, expected) {
  return value && typeof value === "object" && !Array.isArray(value)
    && Object.keys(value).length === expected.length
    && Object.keys(value).every((key, index) => key === expected[index]);
}

export function verifyCurrentSeoulCanonicalMembership(canonicalPackBytes, snapshot) {
  if (!Buffer.isBuffer(canonicalPackBytes) || canonicalPackBytes.length === 0
    || !snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
    || !SHA256.test(snapshot.rawSha256 ?? "")
    || !Array.isArray(snapshot.providerRecordHashes)
    || snapshot.providerRecordHashes.length !== 5
    || new Set(snapshot.providerRecordHashes).size !== snapshot.providerRecordHashes.length
    || snapshot.providerRecordHashes.some((value) => !SHA256.test(value ?? ""))) {
    throw new Error("current Seoul canonical membership mismatch");
  }

  let document;
  try {
    document = JSON.parse(canonicalPackBytes.toString("utf8"));
  } catch {
    throw new Error("current Seoul canonical membership mismatch");
  }
  if (!Array.isArray(document?.packs)) {
    throw new Error("current Seoul canonical membership mismatch");
  }
  const capitalPacks = document.packs.filter(({ id }) => id === "capital");
  if (capitalPacks.length !== 1
    || !Array.isArray(capitalPacks[0].stations)
    || !Array.isArray(capitalPacks[0].stationLines)) {
    throw new Error("current Seoul canonical membership mismatch");
  }

  const capital = capitalPacks[0];
  const stationsById = new Map();
  for (const station of capital.stations) {
    if (typeof station?.id !== "string" || station.id.length === 0
      || typeof station.nameKo !== "string" || station.nameKo.length === 0
      || stationsById.has(station.id)) {
      throw new Error("current Seoul canonical membership mismatch");
    }
    stationsById.set(station.id, station);
  }

  const lineStationIds = [];
  const seenLineStationIds = new Set();
  for (const stationLine of capital.stationLines) {
    if (stationLine?.lineId !== "seoul-4") continue;
    if (typeof stationLine.stationId !== "string"
      || seenLineStationIds.has(stationLine.stationId)
      || !stationsById.has(stationLine.stationId)) {
      throw new Error("current Seoul canonical membership mismatch");
    }
    seenLineStationIds.add(stationLine.stationId);
    lineStationIds.push(stationLine.stationId);
  }
  if (lineStationIds.length === 0) {
    throw new Error("current Seoul canonical membership mismatch");
  }

  const targetHashes = new Set(snapshot.providerRecordHashes);
  const matches = new Map();
  for (const stationId of lineStationIds) {
    const station = stationsById.get(stationId);
    for (let code = 0; code <= 9_999; code += 1) {
      const record = {
        line: "04호선",
        station_code: String(code).padStart(4, "0"),
        station_name: station.nameKo,
      };
      const recordHash = sha256(JSON.stringify(record));
      if (!targetHashes.has(recordHash)) continue;
      if (matches.has(recordHash)) {
        throw new Error("current Seoul canonical membership mismatch");
      }
      matches.set(recordHash, { record, stationId });
    }
  }
  if (matches.size !== snapshot.providerRecordHashes.length) {
    throw new Error("current Seoul canonical membership mismatch");
  }

  const orderedMatches = snapshot.providerRecordHashes.map((recordHash) => matches.get(recordHash));
  const records = orderedMatches.map(({ record }) => record);
  if (sha256(Buffer.from(`${JSON.stringify(records)}\n`)) !== snapshot.rawSha256) {
    throw new Error("current Seoul canonical membership mismatch");
  }
  return sha256(JSON.stringify(orderedMatches.map(({ record, stationId }) => ({
    stationCode: record.station_code,
    stationName: record.station_name,
    canonicalStationId: stationId,
    canonicalLineId: "seoul-4",
  }))));
}

function validateStaticSourceChangeAdmission(
  previous,
  snapshot,
  evidence,
  sourceId,
  canonicalPackSha256,
  canonicalMembershipSha256,
) {
  if (!exactObjectKeys(evidence, STATIC_CHANGE_ADMISSION_EVIDENCE_KEYS)) {
    throw new Error("static revalidation evidence shape mismatch");
  }
  const { evidenceSha256, ...payload } = evidence;
  const observedMillis = requiredUtcInstant(evidence.observedAt, "static revalidation observedAt");
  const expectedDate = evidence.observedAt.slice(0, 10).replaceAll("-", "");
  const expectedRawObjectUri =
    `oci://easysubway-datapacks/source-raw/${sourceId}/${expectedDate}/${snapshot.rawSha256}.json`;
  const expectedDiff = buildSnapshotDiff(previous, snapshot);
  if (sourceId !== "seoulmetro-station-line-info"
    || evidence.schemaVersion !== 1
    || evidence.artifactKind !== "current-static-source-change-admission-evidence"
    || evidence.contractVersion !== "1.0.0"
    || evidence.sourceId !== sourceId
    || evidence.previousSnapshotId !== previous.snapshotId
    || evidence.observedAt !== snapshot.retrievedAt
    || evidence.operation !== "seoulmetro-line4-stations-one-to-five"
    || evidence.rowCount !== 5
    || evidence.canonicalRawSha256 !== snapshot.rawSha256
    || evidence.schemaFingerprint !== snapshot.schemaFingerprint
    || evidence.redactedRequestFingerprint !== snapshot.redactedRequestFingerprint
    || evidence.providerRecordHashesSha256 !== sha256(JSON.stringify(snapshot.providerRecordHashes))
    || !SHA256.test(evidence.responseSha256 ?? "")
    || !SHA256.test(evidence.canonicalPackSha256 ?? "")
    || !SHA256.test(canonicalPackSha256 ?? "")
    || !SHA256.test(evidence.canonicalMembershipSha256 ?? "")
    || !SHA256.test(canonicalMembershipSha256 ?? "")
    || evidence.canonicalMembershipSha256 !== canonicalMembershipSha256
    || evidence.rawObjectUri !== snapshot.rawObjectUri
    || evidence.outcome !== "CONTENT_CHANGE_ADMITTED"
    || evidence.credentialRedacted !== true
    || evidenceSha256 !== sha256(JSON.stringify(payload))
    || snapshot.sourceId !== sourceId
    || snapshot.snapshotId !== `${sourceId}-change-admitted-${expectedDate}`
    || snapshot.previousSnapshotId !== previous.snapshotId
    || snapshot.rawObjectUri !== expectedRawObjectUri
    || snapshot.provider !== previous.provider
    || snapshot.sourceUpdatedAt !== previous.sourceUpdatedAt
    || snapshot.rowCount !== previous.rowCount
    || snapshot.coverageCount !== (previous.coverageCount ?? previous.rowCount)
    || snapshot.schemaFingerprint !== previous.schemaFingerprint
    || snapshot.rawSha256 === previous.rawSha256
    || snapshot.redactedRequestFingerprint === previous.redactedRequestFingerprint
    || !Array.isArray(snapshot.providerRecordHashes)
    || snapshot.providerRecordHashes.length !== 5
    || snapshot.providerRecordHashes.some((value) => !SHA256.test(value ?? ""))
    || snapshot.freshnessExpiresAt
      !== new Date(observedMillis + 30 * 24 * 60 * 60 * 1000).toISOString()
    || snapshot.rawRetentionExpiresAt
      !== new Date(observedMillis + 90 * 24 * 60 * 60 * 1000).toISOString()
    || snapshot.revalidationEvidenceSha256 !== evidenceSha256
    || JSON.stringify(snapshot.diffSummary) !== JSON.stringify(expectedDiff)
    || JSON.stringify(expectedDiff) !== JSON.stringify({
      status: "CHANGED",
      rawHashChanged: true,
      schemaHashChanged: false,
      requestHashChanged: true,
      sourceUpdatedAtChanged: false,
      rowDelta: 0,
      coverageDelta: 0,
    })) {
    throw new Error("static revalidation evidence identity mismatch");
  }
}

function validateStaticRevalidation(
  previous,
  snapshot,
  evidence,
  sourceId,
  canonicalPackSha256,
  canonicalMembershipSha256,
) {
  if (evidence?.artifactKind === "current-static-source-change-admission-evidence") {
    validateStaticSourceChangeAdmission(
      previous,
      snapshot,
      evidence,
      sourceId,
      canonicalPackSha256,
      canonicalMembershipSha256,
    );
    return;
  }
  if (!exactObjectKeys(evidence, STATIC_REVALIDATION_EVIDENCE_KEYS)) {
    throw new Error("static revalidation evidence shape mismatch");
  }
  const { evidenceSha256, ...payload } = evidence;
  const observedMillis = requiredUtcInstant(evidence.observedAt, "static revalidation observedAt");
  const expectedDate = evidence.observedAt.slice(0, 10).replaceAll("-", "");
  const expectedOperation = "seoulmetro-line4-stations-one-to-five";
  if (evidence.schemaVersion !== 1
    || evidence.artifactKind !== "current-static-source-revalidation-evidence"
    || evidence.contractVersion !== "1.0.0"
    || evidence.sourceId !== sourceId
    || evidence.previousSnapshotId !== previous.snapshotId
    || evidence.observedAt !== snapshot.retrievedAt
    || evidence.operation !== expectedOperation
    || evidence.rowCount !== 5
    || evidence.canonicalRawSha256 !== snapshot.rawSha256
    || evidence.schemaFingerprint !== snapshot.schemaFingerprint
    || evidence.providerRecordHashesSha256 !== sha256(JSON.stringify(snapshot.providerRecordHashes))
    || !SHA256.test(evidence.responseSha256 ?? "")
    || evidence.outcome !== "NO_CHANGE_REVALIDATED"
    || evidence.credentialRedacted !== true
    || evidenceSha256 !== sha256(JSON.stringify(payload))
    || snapshot.sourceId !== sourceId
    || snapshot.snapshotId !== `${sourceId}-revalidated-${expectedDate}`
    || snapshot.previousSnapshotId !== previous.snapshotId
    || snapshot.rawObjectUri !== previous.rawObjectUri
    || snapshot.provider !== previous.provider
    || JSON.stringify(snapshot.providerRecordHashes) !== JSON.stringify(previous.providerRecordHashes)
    || snapshot.freshnessExpiresAt !== new Date(observedMillis + 30 * 24 * 60 * 60 * 1000).toISOString()
    || snapshot.rawRetentionExpiresAt !== new Date(observedMillis + 90 * 24 * 60 * 60 * 1000).toISOString()
    || snapshot.revalidationEvidenceSha256 !== evidenceSha256
    || snapshot.diffSummary?.status !== "NO_CHANGE") {
    throw new Error("static revalidation evidence identity mismatch");
  }
}

export function activateStaticSourceRevalidations({
  sourceSnapshots,
  sourceInventory,
  revalidations,
  governancePolicyBinding,
  canonicalPackSha256 = null,
  canonicalMembershipSha256 = null,
  buildNow,
  observationDate,
}) {
  if (!Array.isArray(sourceSnapshots)
    || !Array.isArray(revalidations)
    || revalidations.length !== STATIC_REVALIDATION_SOURCE_IDS.length
    || sourceInventory?.schemaVersion !== 1
    || sourceInventory.artifactKind !== "production-source-inventory"
    || !Array.isArray(sourceInventory.sources)) {
    throw new Error("static revalidation inputs are invalid");
  }
  if (typeof governancePolicyBinding?.governancePolicyVersion !== "string"
    || governancePolicyBinding.governancePolicyVersion.length === 0
    || !SHA256.test(governancePolicyBinding.governancePolicySha256 ?? "")) {
    throw new Error("static revalidation governance policy binding is invalid");
  }
  const buildMillis = requiredUtcInstant(buildNow, "static revalidation buildNow");
  if (!/^[0-9]{8}$/u.test(observationDate ?? "")) {
    throw new Error("static revalidation observation date mismatch");
  }
  const heads = validateLineage(sourceSnapshots).headsBySource;
  const nextSnapshots = structuredClone(sourceSnapshots);
  const nextInventory = structuredClone(sourceInventory);
  for (const [index, sourceId] of STATIC_REVALIDATION_SOURCE_IDS.entries()) {
    const revalidation = revalidations[index];
    if (revalidation?.snapshot?.sourceId !== sourceId || revalidation?.evidence?.sourceId !== sourceId) {
      throw new Error("static revalidation source order mismatch");
    }
    const head = requireOne(sourceSnapshots, ({ snapshotId }) => snapshotId === heads[sourceId], `static revalidation head ${sourceId}`);
    const reusesCurrentHead = revalidation.snapshot.snapshotId === head.snapshotId;
    const previous = reusesCurrentHead
      ? requireOne(sourceSnapshots, ({ snapshotId }) => snapshotId === head.previousSnapshotId, `static revalidation predecessor ${sourceId}`)
      : head;
    validateStaticRevalidation(
      previous,
      revalidation.snapshot,
      revalidation.evidence,
      sourceId,
      canonicalPackSha256,
      canonicalMembershipSha256,
    );
    const observedMillis = requiredUtcInstant(
      revalidation.snapshot.retrievedAt,
      "static revalidation retrievedAt",
    );
    const freshnessMillis = requiredUtcInstant(
      revalidation.snapshot.freshnessExpiresAt,
      "static revalidation freshnessExpiresAt",
    );
    if (revalidation.snapshot.retrievedAt.slice(0, 10).replaceAll("-", "") !== observationDate) {
      throw new Error("static revalidation observation date mismatch");
    }
    if (observedMillis > buildMillis || buildMillis >= freshnessMillis) {
      throw new Error("static revalidation is outside build time");
    }
    if ((revalidation.snapshot.governancePolicyVersion != null
        && revalidation.snapshot.governancePolicyVersion
          !== governancePolicyBinding.governancePolicyVersion)
      || (revalidation.snapshot.governancePolicySha256 != null
        && revalidation.snapshot.governancePolicySha256
          !== governancePolicyBinding.governancePolicySha256)) {
      throw new Error("static revalidation governance policy binding mismatch");
    }
    const source = requireOne(nextInventory.sources, ({ id }) => id === sourceId, sourceId);
    if (!source.admissionEvidence || typeof source.admissionEvidence !== "object") {
      throw new Error("static revalidation inventory admission evidence is missing");
    }
    if (reusesCurrentHead) {
      const expectedSnapshot = { ...structuredClone(revalidation.snapshot), ...governancePolicyBinding };
      const expectedSource = structuredClone(source);
      applyStaticRevalidationToInventory(expectedSource, revalidation);
      if (JSON.stringify(head) !== JSON.stringify(expectedSnapshot)
        || source.retrievedAt !== expectedSource.retrievedAt
        || JSON.stringify(source.admissionEvidence) !== JSON.stringify(expectedSource.admissionEvidence)) {
        throw new Error("static revalidation current head reuse identity mismatch");
      }
    } else {
      nextSnapshots.push({ ...structuredClone(revalidation.snapshot), ...governancePolicyBinding });
      applyStaticRevalidationToInventory(source, revalidation);
    }
  }
  validateLineage(nextSnapshots);
  return { sourceSnapshots: nextSnapshots, sourceInventory: nextInventory };
}

function applyStaticRevalidationToInventory(source, revalidation) {
  source.retrievedAt = revalidation.snapshot.retrievedAt.slice(0, 10);
  source.admissionEvidence.snapshotId = revalidation.snapshot.snapshotId;
  source.admissionEvidence.revalidationEvidenceSha256 = revalidation.evidence.evidenceSha256;
  source.admissionEvidence.revalidationResponseSha256 = revalidation.evidence.responseSha256;
  source.admissionEvidence.revalidatedAt = revalidation.snapshot.retrievedAt;
  if (revalidation.evidence.outcome === "CONTENT_CHANGE_ADMITTED") {
    source.admissionEvidence.rawSha256 = revalidation.snapshot.rawSha256;
    source.admissionEvidence.schemaFingerprint = revalidation.snapshot.schemaFingerprint;
    source.admissionEvidence.rawObjectUri = revalidation.snapshot.rawObjectUri;
  }
}
