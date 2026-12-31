// 코레일 ITX-청춘 후보 스키마·신선도·스냅샷 이상 탐지·승인 검증·이력 감사.

import {
  lstat,
  mkdir,
  readFile,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import { readResponseJsonWithLimit } from "./bounded-zlib.mjs";
import { repoRoot } from "../../route-map/pack-io.mjs";
import { validateItxServiceDates } from "../collect-tago-itx-cheongchun-od.mjs";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { parseItxOwnerApprovalUrl } from "./itx-promotion-authority.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  ITX_CORRIDOR,
  ITX_MAJOR_STOP_FALLBACK_POLICY_VERSION,
  ITX_MAJOR_STOP_FALLBACK_PROVENANCE,
  LINE_ID,
  TRAVELER_TRAIN_RUN_INFO_ENDPOINT,
  completenessCatalogSnapshots,
  isPlainObject,
  snapshotStationCatalog,
  offsetIsoEpoch,
  isoServiceSeconds,
  freshUntil,
  normalizeTrainNumber,
  requiredString,
  canonicalJsonBytes,
  naturalCompare,
} from "./korail-itx-common.mjs";
import { ITX_MAJOR_STOP_GUARD_RULES } from "../itx-promotion-gate.mjs";

export function evaluateItxSnapshotAnomaly({ serviceDays, previousArtifact = null }) {
  const currentSets = serviceDays.map((day) => ({ dayCd: day.dayCd, sets: snapshotSets(day) }));
  if (previousArtifact === null) return compareSnapshotSets(currentSets, null, null);
  const previousCompleteness = previousArtifact?.artifactKind === "korail-itx-cheongchun-completeness-evidence"
    && previousArtifact.admissionStatus === "ADMITTED"
    && previousArtifact.admissionEligible === true
    && Array.isArray(previousArtifact.serviceDays);
  const previousSource = previousArtifact?.artifactKind === "itx-cheongchun-source-timetable"
    && Array.isArray(previousArtifact.normalizedSnapshotSets);
  const previousValid = previousCompleteness || previousSource;
  const previousSets = previousCompleteness
    ? previousArtifact.serviceDays.map((day) => [day.dayCd, snapshotSets(day)])
    : previousSource ? previousArtifact.normalizedSnapshotSets.map(({ dayCd, sets }) => [dayCd, sets]) : [];
  return applyStationMappingAuthority(compareSnapshotSets(
    currentSets,
    previousSets.map(([dayCd, sets]) => ({ dayCd, sets })),
    previousValid ? previousArtifact.sourceTimetableArtifact?.sha256 ?? previousArtifact.evidenceHash ?? null : null,
  ), stationMappingsFromServiceDays(serviceDays), previousCompleteness
    ? stationMappingsFromServiceDays(previousArtifact.serviceDays)
    : stationMappingsFromSource(previousArtifact));
}

export function compareSnapshotSets(currentRows, previousRows, previousArtifactSha256) {
  const policy = { policyVersion: "itx-snapshot-anomaly-v1", threshold: "ZERO_TOLERANCE" };
  if (previousRows === null) {
    return { ...policy, status: "BOOTSTRAP_REVIEW_REQUIRED", previousArtifactSha256: null, serviceDays: [] };
  }
  const previousByDay = new Map(previousRows.map(({ dayCd, sets }) => [dayCd, sets]));
  const comparisons = currentRows.map(({ dayCd, sets: current }) => {
    const previous = previousByDay.get(dayCd);
    const names = ["stationSet", "odSet", "trainSet", "stopSequenceSet", "timetableTupleSet"];
    const sets = Object.fromEntries(names.map((name) => [name, summarizeSet(current[name], previous?.[name] ?? [])]));
    return {
      dayCd,
      blocked: !previous || Object.values(sets).some(({ added, removed }) => added.length > 0 || removed.length > 0),
      ...(!previous ? { reason: "PREVIOUS_ADMITTED_SNAPSHOT_MISSING" } : {}),
      sets,
    };
  });
  return {
    ...policy,
    status: comparisons.some(({ blocked }) => blocked) ? "CHANGE_REVIEW_REQUIRED" : "SUPPORTED",
    previousArtifactSha256,
    serviceDays: comparisons,
  };
}

export function stationMappingsFromServiceDays(serviceDays) {
  return new Map((serviceDays ?? []).map((day) => [day.dayCd, stationMappingSet(day.roster?.stations)]));
}

export function stationMappingsFromSource(source) {
  return new Map((source?.stationRosters ?? []).map((day) => [day.dayCd, stationMappingSet(day.stations)]));
}

export function stationMappingSet(stations = []) {
  return stations.map(({ canonicalStationId, providerStationId }) => (
    [canonicalStationId, providerStationId ?? canonicalStationId]
  ));
}

export function applyStationMappingAuthority(snapshotDiff, currentMappings, previousMappings) {
  if (previousMappings === null) return snapshotDiff;
  for (const day of snapshotDiff.serviceDays) {
    const summary = summarizeSet(currentMappings.get(day.dayCd) ?? [], previousMappings.get(day.dayCd) ?? []);
    if (summary.added.length > 0 || summary.removed.length > 0) {
      day.blocked = true;
      day.sets.stationSet = summary;
    }
  }
  if (snapshotDiff.serviceDays.some(({ blocked }) => blocked)) snapshotDiff.status = "CHANGE_REVIEW_REQUIRED";
  return snapshotDiff;
}

export async function buildItxSourceCandidate({ completeness, stationCatalogPackPath, now = new Date(), repositoryRoot = repoRoot }) {
  const catalog = completenessCatalogSnapshots.get(completeness) ?? snapshotStationCatalog(stationCatalogPackPath);
  if (JSON.stringify(completeness?.stationCatalogPackIdentity) !== JSON.stringify(catalog.identity)) {
    throw new Error("STATION_CATALOG_PACK_IDENTITY_MISMATCH");
  }
  const candidate = buildItxSourceCandidatePayload({ completeness, now });
  candidate.stationCatalogPackIdentity = catalog.identity;
  validateSourceCandidateSchema(candidate);
  candidate.evidenceHash = sha256(JSON.stringify(candidate));
  return candidate;
}

export function buildItxSourceCandidatePayload({ completeness, now }) {
  if (completeness?.validationStatus !== "SUPPORTED" || completeness?.validationMode !== "ADMISSION") {
    throw new Error("ITX source candidate requires SUPPORTED admission completeness");
  }
  validateSourceFreshness(completeness.sourceTimetableArtifact, completeness.selectedServiceDates, now);
  const serviceDays = ["8", "7", "9"].map((dayCd) => {
    const matches = completeness.serviceDays.filter((day) => day?.dayCd === dayCd);
    if (matches.length !== 1) throw new Error("ITX source candidate requires one entry per service day");
    return matches[0];
  });
  if (completeness.serviceDays.length !== serviceDays.length) {
    throw new Error("ITX source candidate requires one entry per service day");
  }
  for (const { dayCd, timetable } of serviceDays) {
    validateMaterializedProjection(timetable, dayCd, "TAGO_OD_STOP_SEQUENCE_INVALID");
  }
  const stationSequences = serviceDays.flatMap(({ dayCd, timetable }) => (
    (timetable?.stationSequences ?? []).map((sequence) => ({ dayCd, ...sequence }))
  )).sort((left, right) => naturalCompare(left.dayCd, right.dayCd)
    || naturalCompare(left.trainNumber, right.trainNumber));
  const transitTrips = serviceDays.flatMap(({ timetable }) => timetable?.transitTrips ?? [])
    .sort((left, right) => naturalCompare(left.id, right.id));
  const transitStopTimes = serviceDays.flatMap(({ timetable }) => timetable?.transitStopTimes ?? [])
    .sort((left, right) => naturalCompare(left.tripId, right.tripId) || left.stopSequence - right.stopSequence);
  const warnings = serviceDays.flatMap(({ dayCd, timetable }) => (
    (timetable?.korailPlanCorroboration?.missingTrainNumbers ?? []).map((trainNumber) => ({
      code: "KORAIL_PLAN_NOT_AVAILABLE", dayCd, trainNumber,
    }))
  ));
  const stopAugmentation = serviceDays.flatMap(({ timetable }) => (
    timetable?.stopAugmentation ? [timetable.stopAugmentation] : []
  ));
  return {
    schemaVersion: 1,
    artifactKind: "itx-cheongchun-source-timetable",
    artifactId: completeness.sourceTimetableArtifact.artifactId,
    serviceId: "ITX_CHEONGCHUN",
    observedAt: completeness.observedAt,
    freshUntil: completeness.sourceTimetableArtifact.freshUntil,
    policyVersion: "itx-snapshot-anomaly-v1",
    validationStatus: "SUPPORTED",
    promotionStatus: completeness.sourceTimetableArtifact.status,
    completenessEvidenceSha256: sha256(canonicalJsonBytes(completeness)),
    selectedServiceDates: completeness.selectedServiceDates,
    sourceLineage: serviceDays.map((day) => ({
      dayCd: day.dayCd,
      rosterEvidenceHash: day.roster?.evidenceHash,
      timetableEvidenceHash: day.timetable?.evidenceHash,
    })),
    stationRosters: serviceDays.map((day) => ({
      dayCd: day.dayCd,
      stations: day.roster?.stations ?? [],
    })),
    stationSequences,
    transitTrips,
    transitStopTimes,
    warnings,
    ...(stopAugmentation.length > 0 ? { stopAugmentation } : {}),
    normalizedSnapshotSets: serviceDays.map((day) => ({ dayCd: day.dayCd, sets: snapshotSets(day) })),
    snapshotDiff: completeness.snapshotDiff,
    credentialRedacted: true,
  };
}

export function validateTopologyInputPackIdentity(identity) {
  const keys = ["id", "sha256", "sqliteSha256", "byteSize"];
  if (!isPlainObject(identity)
    || Object.keys(identity).sort(codepointCompare).join(",")
      !== keys.slice().sort(codepointCompare).join(",")
    || identity.id !== "capital"
    || ![identity.sha256, identity.sqliteSha256]
      .every((digest) => /^[a-f0-9]{64}$/.test(digest ?? ""))
    || !Number.isSafeInteger(identity.byteSize)
    || identity.byteSize <= 0) {
    throw new Error("TOPOLOGY_INPUT_PACK_IDENTITY_INVALID");
  }
  return identity;
}

export async function loadCompletenessEvidence(completenessPath, candidate, repositoryRoot, now, stationCatalogIdentity) {
  requiredString(completenessPath, "completenessPath");
  let stat;
  try {
    stat = await lstat(completenessPath);
  } catch (error) {
    throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH", { cause: error });
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH");
  const bytes = await readFile(completenessPath);
  let completeness;
  try {
    completeness = JSON.parse(bytes);
  } catch (error) {
    throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH", { cause: error });
  }
  const { evidenceHash, ...withoutEvidenceHash } = completeness;
  if (!/^[a-f0-9]{64}$/.test(candidate.completenessEvidenceSha256 ?? "")
    || sha256(bytes) !== candidate.completenessEvidenceSha256
    || bytes.toString("utf8") !== canonicalJsonBytes(completeness).toString("utf8")
    || evidenceHash !== sha256(JSON.stringify(withoutEvidenceHash))
    || completeness?.schemaVersion !== 2
    || completeness.artifactKind !== "korail-itx-cheongchun-completeness-evidence"
    || completeness.serviceId !== "ITX_CHEONGCHUN"
    || completeness.validationMode !== "ADMISSION"
    || completeness.validationStatus !== "SUPPORTED"
    || completeness.materialization?.status !== "SUPPORTED"
    || JSON.stringify(completeness?.stationCatalogPackIdentity) !== JSON.stringify(stationCatalogIdentity)
    || JSON.stringify(candidate?.stationCatalogPackIdentity) !== JSON.stringify(stationCatalogIdentity)
    || completeness.credentialRedacted !== true) {
    throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH");
  }
  const expectedAdmissionPayload = buildItxSourceCandidatePayload({ completeness, now });
  const {
    stationCatalogPackIdentity: _admittedPackIdentity,
    evidenceHash: _admittedEvidenceHash,
    ...admittedPayload
  } = candidate;
  if (JSON.stringify(expectedAdmissionPayload) !== JSON.stringify(admittedPayload)) {
    throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH");
  }
  return { bytes, completeness };
}

export function validateSourceFreshness(source, selectedServiceDates, now = null) {
  const value = source?.freshUntil;
  if (typeof value !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !Number.isFinite(Date.parse(value))
    || value !== freshUntil(selectedServiceDates)) {
    throw new Error("SOURCE_SNAPSHOT_FRESHNESS_INVALID");
  }
  if (now && now.getTime() >= Date.parse(value)) throw new Error("SOURCE_SNAPSHOT_EXPIRED");
}

export function validateSourceCandidateSchema(candidate) {
  validateSourceCandidateSchemaInternal(candidate, false);
}

export function validateHistoricalSourceAuditSchema(candidate) {
  validateSourceCandidateSchemaInternal(candidate, true);
}

export function validateSourceCandidateSchemaInternal(candidate, historicalAudit) {
  const dayCodes = ["8", "7", "9"];
  const selectedDayCodes = Object.keys(candidate?.selectedServiceDates ?? {}).sort(naturalCompare);
  const lineage = candidate?.sourceLineage;
  let serviceDatesValid = true;
  try {
    validateItxServiceDates(candidate?.selectedServiceDates, { replay: true });
  } catch {
    serviceDatesValid = false;
  }
  if (!hasClosedCandidateShape(candidate, historicalAudit)
    || !sourceWarningsMatchTrainSets(candidate)
    || candidate?.artifactKind !== "itx-cheongchun-source-timetable" || candidate.schemaVersion !== 1
    || !/^itx-cheongchun-source-timetable-\d{17}$/.test(candidate.artifactId ?? "")
    || candidate.serviceId !== "ITX_CHEONGCHUN" || candidate.validationStatus !== "SUPPORTED"
    || candidate.policyVersion !== "itx-snapshot-anomaly-v1" || candidate.credentialRedacted !== true
    || offsetIsoEpoch(candidate.observedAt) === null
    || !["BOOTSTRAP_REVIEW_REQUIRED", "CHANGE_REVIEW_REQUIRED", "SUPPORTED"].includes(candidate.promotionStatus)
    || candidate.snapshotDiff?.policyVersion !== "itx-snapshot-anomaly-v1"
    || JSON.stringify(selectedDayCodes) !== JSON.stringify([...dayCodes].sort(naturalCompare))
    || !serviceDatesValid
    || !Array.isArray(lineage) || lineage.length !== dayCodes.length
    || !Array.isArray(candidate.warnings)) {
    throw new Error("ITX source candidate schema is invalid");
  }
  for (const dayCd of dayCodes) {
    const rows = lineage.filter((row) => row?.dayCd === dayCd);
    if (rows.length !== 1 || !/^[a-f0-9]{64}$/.test(rows[0].rosterEvidenceHash ?? "")
      || !/^[a-f0-9]{64}$/.test(rows[0].timetableEvidenceHash ?? "")) {
      throw new Error("ITX source candidate schema is invalid");
    }
  }
}

export function hasClosedCandidateShape(candidate, historicalAudit = false) {
  const allowed = (value, keys) => isPlainObject(value)
    && Object.keys(value).every((key) => keys.includes(key));
  const topLevel = [
    "schemaVersion", "artifactKind", "artifactId", "serviceId", "observedAt", "freshUntil",
    "policyVersion", "validationStatus", "promotionStatus", "completenessEvidenceSha256",
    historicalAudit ? "canonicalPackIdentity" : "stationCatalogPackIdentity",
    "selectedServiceDates", "sourceLineage", "stationRosters", "stationSequences", "transitTrips",
    "transitStopTimes", "warnings", ...(historicalAudit ? [] : ["stopAugmentation"]),
    "normalizedSnapshotSets", "snapshotDiff", "credentialRedacted", "evidenceHash",
  ];
  const stationKeys = [
    "providerStationId", "providerStationName", "canonicalStationId", "nameKo", "corridorSequence", "lineId",
  ];
  const sequenceKeys = [
    "dayCd", "trainNumber", "directionId", "originStationName", "destinationStationName", "terminalVariant",
    "observedOdCount", "stopCount", "conflictingTimestampCount", "missingPairCount", "duplicateOdCount", "stops",
  ];
  const stopKeys = [
    "stationId", "nameKo", "corridorSequence", "lineId", "arrivalAt", "departureAt",
    "arrivalSeconds", "departureSeconds", "stopSequence",
  ];
  const tripKeys = ["id", "routeId", "serviceId", "directionId", "servicePattern", "tripHeadsign", "trainNo"];
  const stopTimeKeys = ["tripId", "stopSequence", "stationId", "lineId", "arrivalSeconds", "departureSeconds"];
  const summaryKeys = ["count", "added", "removed", "sha256"];
  const setNames = ["stationSet", "odSet", "trainSet", "stopSequenceSet", "timetableTupleSet"];
  const identityValid = historicalAudit
    ? allowed(candidate?.canonicalPackIdentity, ["path", "sha256"])
      && candidate.canonicalPackIdentity.path === "apps/mobile/assets/datapacks/capital.sqlite.gz"
      && /^[a-f0-9]{64}$/.test(candidate.canonicalPackIdentity.sha256 ?? "")
    : allowed(candidate?.stationCatalogPackIdentity, ["artifactKind", "manifestVersion", "catalogPackId", "stationSetSha256", "payloadSha256", "manifestSha256"])
      && candidate.stationCatalogPackIdentity.artifactKind === "station-catalog-pack"
      && candidate.stationCatalogPackIdentity.manifestVersion === 1
      && ["stationSetSha256", "payloadSha256", "manifestSha256"].every((key) => /^[a-f0-9]{64}$/.test(candidate.stationCatalogPackIdentity[key] ?? ""))
      && typeof candidate.stationCatalogPackIdentity.catalogPackId === "string" && candidate.stationCatalogPackIdentity.catalogPackId.trim() === candidate.stationCatalogPackIdentity.catalogPackId && candidate.stationCatalogPackIdentity.catalogPackId !== "";
  if (!allowed(candidate, topLevel) || !identityValid
    || (candidate?.stopAugmentation !== undefined
      && (!Array.isArray(candidate.stopAugmentation) || candidate.stopAugmentation.length === 0
        || candidate.stopAugmentation.some((entry) => !isPlainObject(entry) || typeof entry.dayCd !== "string"
          || !Array.isArray(entry.stops))))
    || !allowed(candidate?.selectedServiceDates, ["7", "8", "9"])
    || !Array.isArray(candidate?.sourceLineage)
    || candidate.sourceLineage.some((row) => !allowed(row, ["dayCd", "rosterEvidenceHash", "timetableEvidenceHash"]))
    || !Array.isArray(candidate?.stationRosters)
    || candidate.stationRosters.some((row) => !allowed(row, ["dayCd", "stations"])
      || !Array.isArray(row.stations) || row.stations.some((station) => !allowed(station, stationKeys)))
    || !Array.isArray(candidate?.stationSequences)
    || candidate.stationSequences.some((sequence) => !allowed(sequence, sequenceKeys)
      || !Array.isArray(sequence.stops) || sequence.stops.some((stop) => !allowed(stop, stopKeys)))
    || !Array.isArray(candidate?.transitTrips)
    || candidate.transitTrips.some((trip) => !allowed(trip, tripKeys))
    || !Array.isArray(candidate?.transitStopTimes)
    || candidate.transitStopTimes.some((row) => !allowed(row, stopTimeKeys))
    || !Array.isArray(candidate?.warnings)
    || candidate.warnings.some((warning) => !allowed(warning, ["code", "dayCd", "trainNumber"])
      || !validSourceWarning(warning))
    || !Array.isArray(candidate?.normalizedSnapshotSets)
    || candidate.normalizedSnapshotSets.some((row) => !allowed(row, ["dayCd", "sets"])
      || !allowed(row.sets, setNames) || !setNames.every((name) => Array.isArray(row.sets[name])))
    || !allowed(candidate?.snapshotDiff, ["policyVersion", "threshold", "status", "previousArtifactSha256", "serviceDays"])
    || !Array.isArray(candidate.snapshotDiff.serviceDays)
    || candidate.snapshotDiff.serviceDays.some((day) => !allowed(day, ["dayCd", "blocked", "reason", "sets"])
      || !allowed(day.sets, setNames)
      || !setNames.every((name) => allowed(day.sets[name], summaryKeys)
        && Array.isArray(day.sets[name].added) && Array.isArray(day.sets[name].removed)))) {
    return false;
  }
  return true;
}

export function validSourceWarning(warning) {
  if (warning.code !== "KORAIL_PLAN_NOT_AVAILABLE" || !["7", "8", "9"].includes(warning.dayCd)
    || typeof warning.trainNumber !== "string") return false;
  try {
    return normalizeTrainNumber(warning.trainNumber) === warning.trainNumber;
  } catch {
    return false;
  }
}

export function sourceWarningsMatchTrainSets(candidate) {
  try {
    const trainSets = new Map(["7", "8", "9"].map((dayCd) => [
      dayCd,
      new Set(candidate.stationSequences
        .filter((sequence) => sequence.dayCd === dayCd)
        .map((sequence) => normalizeTrainNumber(sequence.trainNumber))),
    ]));
    const seen = new Set();
    return candidate.warnings.every((warning) => {
      const key = JSON.stringify([warning.code, warning.dayCd, warning.trainNumber]);
      if (seen.has(key) || !trainSets.get(warning.dayCd)?.has(warning.trainNumber)) return false;
      seen.add(key);
      return true;
    });
  } catch {
    return false;
  }
}

export function validateMaterializedProjection(source, dayCd, errorCode) {
  const invalid = () => { throw new Error(errorCode); };
  if (!["8", "7", "9"].includes(dayCd) || !Array.isArray(source?.stationSequences)
    || !Array.isArray(source?.transitTrips) || !Array.isArray(source?.transitStopTimes)) invalid();
  const serviceId = { "8": "weekday-kric", "7": "saturday-kric", "9": "holiday-kric" }[dayCd];
  const sequences = source.stationSequences.filter((row) => row?.dayCd === undefined || row.dayCd === dayCd)
    .sort((left, right) => naturalCompare(normalizeTrainNumber(left.trainNumber), normalizeTrainNumber(right.trainNumber)));
  const trainNumbers = sequences.map(({ trainNumber }) => normalizeTrainNumber(trainNumber));
  const directions = new Set(sequences.map(({ directionId }) => directionId));
  if (sequences.length < 2 || new Set(trainNumbers).size !== sequences.length
    || directions.size !== 2 || !directions.has("up") || !directions.has("down")) invalid();
  const trips = source.transitTrips.filter(({ id }) => typeof id === "string" && id.endsWith(`-${dayCd}`));
  if (trips.length !== sequences.length) invalid();
  const tripIds = new Set(trips.map(({ id }) => id));
  if (tripIds.size !== trips.length
    || source.transitTrips.some(({ id }) => typeof id !== "string" || !id.endsWith(`-${dayCd}`))
    || source.transitStopTimes.some(({ tripId }) => !tripIds.has(tripId))) invalid();
  for (const sequence of sequences) {
    const trainNumber = normalizeTrainNumber(sequence.trainNumber);
    const directionId = sequence.directionId;
    const expectedTripId = `route-${LINE_ID}-${directionId}-${trainNumber}-${dayCd}`;
    const trip = trips.find(({ id }) => id === expectedTripId);
    if (!trip || trip.routeId !== `route-${LINE_ID}-${directionId}` || trip.serviceId !== serviceId
      || trip.directionId !== directionId || trip.servicePattern !== "EXPRESS"
      || !Array.isArray(sequence.stops) || sequence.stops.length < 2) invalid();
    const rows = source.transitStopTimes.filter(({ tripId }) => tripId === expectedTripId)
      .sort((left, right) => left.stopSequence - right.stopSequence);
    if (rows.length !== sequence.stops.length) invalid();
    rows.forEach((row, index) => {
      const stop = sequence.stops[index];
      if (row.stopSequence !== index + 1 || row.stationId !== stop.stationId || row.lineId !== stop.lineId
        || row.arrivalSeconds !== stop.arrivalSeconds || row.departureSeconds !== stop.departureSeconds) invalid();
    });
  }
  return { sequences, trips, stopTimes: source.transitStopTimes };
}

const STOP_AUGMENTATION_ENTRY_KEYS = [
  "dayCd", "schemaVersion", "policyVersion", "provenance", "provider", "sourceOperation",
  "sourceEndpoint", "targetServiceDate", "templateRunDate", "redatePolicy", "formationReconciliation",
  "templateRawResponseSha256", "templateTrainNumbers", "trainCount", "stopCount", "stops",
  "operations", "templateFetches", "evidenceHash",
];
const STOP_AUGMENTATION_STOP_KEYS = [
  "trainNumber", "directionId", "triggerStationId", "stationId", "nameKo", "corridorSequence",
  "reasonCode", "arrivalAt", "departureAt", "arrivalSeconds", "departureSeconds", "templateRunDate",
  "templateArrivalTimestamp", "templateDepartureTimestamp", "templateAnchorStationId",
  "templateAnchorNameKo", "templateAnchorRelation", "templateAnchorTimestamp", "templateAnchorSeconds",
  "targetAnchorSeconds", "templateArrivalOffsetSeconds", "templateDepartureOffsetSeconds",
  "tagoStopCount", "tagoObservedOdCount", "augmentedStopCount", "augmentedObservedOdCount",
];
const STOP_AUGMENTATION_FORMATION_KEYS = [
  "sourceOperation", "planTrainCount", "templateTrainCount", "planTrainSetHash", "templateTrainSetHash", "matched",
];
const OPERATION_EVIDENCE_KEYS = [
  "operation", "endpoint", "pageCount", "totalCount", "providerResultCode", "schemaStatus", "rawResponseSha256",
];
const TEMPLATE_FETCH_KEYS = [...OPERATION_EVIDENCE_KEYS, "runDate"];
const CORRIDOR_STATION_BY_ID = new Map(ITX_CORRIDOR.map((station) => [station.canonicalStationId, station]));
const SHA256_HEX = /^[a-f0-9]{64}$/u;
const PROVIDER_TIMESTAMP_TEXT = /^(?:\d{14}|\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?)$/u;
const NORMALIZED_TRAIN_NUMBER_TEXT = /^[1-9]\d*$/u;

const exactKeys = (value, keys) => isPlainObject(value)
  && JSON.stringify(Object.keys(value).sort(codepointCompare)) === JSON.stringify([...keys].sort(codepointCompare));

/**
 * stopAugmentation 보강 출처를 검증한다. 보강이 없으면 통과한다.
 * 각 보강 정차가 후보 정차열의 같은 열차·역·시각과 일치하고, 주요역 가드 규칙이 요구하는 방향·역이며,
 * 편성 집합 대조(Plan2 ↔ 과거 템플릿)와 응답 해시·증거 해시가 맞아야 한다.
 */
export function validateStopAugmentationProvenance(source) {
  if (!Object.hasOwn(source, "stopAugmentation")) return;
  const entries = source.stopAugmentation;
  const invalid = (detail) => {
    throw new Error(`ITX_MAJOR_STOP_FALLBACK_PROVENANCE_INVALID: ${detail}`);
  };
  if (!Array.isArray(entries) || entries.length === 0) invalid("entries");
  const seenDays = new Set();
  for (const entry of entries) {
    if (!exactKeys(entry, STOP_AUGMENTATION_ENTRY_KEYS)) invalid("entry keys");
    if (!["7", "8", "9"].includes(entry.dayCd) || seenDays.has(entry.dayCd)) invalid("dayCd");
    seenDays.add(entry.dayCd);
    if (entry.schemaVersion !== 1
      || entry.policyVersion !== ITX_MAJOR_STOP_FALLBACK_POLICY_VERSION
      || entry.provenance !== ITX_MAJOR_STOP_FALLBACK_PROVENANCE
      || entry.provider !== "한국철도공사"
      || entry.sourceOperation !== "travelerTrainRunInfo2"
      || entry.sourceEndpoint !== TRAVELER_TRAIN_RUN_INFO_ENDPOINT
      || entry.redatePolicy !== "TEMPLATE_ADJACENT_ANCHOR_OFFSETS_ON_TARGET_DATE") invalid("identity");
    if (entry.targetServiceDate !== source.selectedServiceDates?.[entry.dayCd]
      || !/^\d{8}$/.test(entry.templateRunDate ?? "")
      || entry.templateRunDate >= entry.targetServiceDate) invalid("service date");
    if (!SHA256_HEX.test(entry.templateRawResponseSha256 ?? "")) invalid("templateRawResponseSha256");
    const formation = entry.formationReconciliation;
    if (!exactKeys(formation, STOP_AUGMENTATION_FORMATION_KEYS)
      || formation.sourceOperation !== "travelerTrainRunPlan2" || formation.matched !== true
      || !Number.isSafeInteger(formation.planTrainCount) || formation.planTrainCount <= 0
      || formation.templateTrainCount !== formation.planTrainCount
      || !SHA256_HEX.test(formation.planTrainSetHash ?? "")
      || formation.planTrainSetHash !== formation.templateTrainSetHash) invalid("formation");
    if (!Array.isArray(entry.templateTrainNumbers)
      || entry.templateTrainNumbers.length !== formation.templateTrainCount
      || new Set(entry.templateTrainNumbers).size !== entry.templateTrainNumbers.length
      || entry.templateTrainNumbers.some((trainNumber) => (
        typeof trainNumber !== "string" || !NORMALIZED_TRAIN_NUMBER_TEXT.test(trainNumber)
        || normalizeTrainNumber(trainNumber) !== trainNumber
      ))) invalid("templateTrainNumbers");
    if (!Array.isArray(entry.operations) || entry.operations.length === 0
      || entry.operations.some((operation) => !exactKeys(operation, OPERATION_EVIDENCE_KEYS)
        || (operation.operation !== "codes2" && operation.operation !== "travelerTrainRunInfo2")
        || !SHA256_HEX.test(operation.rawResponseSha256 ?? ""))) invalid("operations");
    if (!Array.isArray(entry.templateFetches) || entry.templateFetches.length === 0
      || entry.templateFetches.some((fetchRow) => !exactKeys(fetchRow, TEMPLATE_FETCH_KEYS)
        || fetchRow.operation !== "travelerTrainRunInfo2"
        || !/^\d{8}$/.test(fetchRow.runDate ?? "")
        || !SHA256_HEX.test(fetchRow.rawResponseSha256 ?? ""))) invalid("templateFetches");
    if (!Array.isArray(entry.stops) || entry.stops.length === 0 || entry.stopCount !== entry.stops.length) invalid("stops");
    const trainSet = new Set();
    for (const stop of entry.stops) {
      if (!exactKeys(stop, STOP_AUGMENTATION_STOP_KEYS)) invalid("stop keys");
      if (typeof stop.trainNumber !== "string" || !NORMALIZED_TRAIN_NUMBER_TEXT.test(stop.trainNumber)
        || normalizeTrainNumber(stop.trainNumber) !== stop.trainNumber) invalid("stop train");
      trainSet.add(stop.trainNumber);
      const rule = ITX_MAJOR_STOP_GUARD_RULES.find(({ directionId, reasonCode }) => (
        directionId === stop.directionId && reasonCode === stop.reasonCode
      ));
      const corridor = CORRIDOR_STATION_BY_ID.get(stop.stationId);
      if (!rule || rule.triggerStationId !== stop.triggerStationId || rule.requiredStationId !== stop.stationId
        || !corridor || corridor.nameKo !== stop.nameKo || corridor.corridorSequence !== stop.corridorSequence) {
        invalid("stop rule");
      }
      if (stop.templateRunDate !== entry.templateRunDate
        || !PROVIDER_TIMESTAMP_TEXT.test(String(stop.templateArrivalTimestamp ?? ""))
        || !PROVIDER_TIMESTAMP_TEXT.test(String(stop.templateDepartureTimestamp ?? ""))) invalid("stop template");
      const anchorStation = CORRIDOR_STATION_BY_ID.get(stop.templateAnchorStationId);
      if (!anchorStation || anchorStation.nameKo !== stop.templateAnchorNameKo
        || !["PRECEDING_DEPARTURE", "FOLLOWING_ARRIVAL"].includes(stop.templateAnchorRelation)
        || !PROVIDER_TIMESTAMP_TEXT.test(String(stop.templateAnchorTimestamp ?? ""))
        || ![stop.templateAnchorSeconds, stop.targetAnchorSeconds].every(Number.isSafeInteger)
        || ![stop.templateArrivalOffsetSeconds, stop.templateDepartureOffsetSeconds].every(Number.isSafeInteger)) {
        invalid("stop anchor");
      }
      if (stop.targetAnchorSeconds + stop.templateArrivalOffsetSeconds !== stop.arrivalSeconds
        || stop.targetAnchorSeconds + stop.templateDepartureOffsetSeconds !== stop.departureSeconds
        || stop.templateArrivalOffsetSeconds > stop.templateDepartureOffsetSeconds) {
        invalid("stop anchor arithmetic");
      }
      if (!Number.isSafeInteger(stop.arrivalSeconds) || !Number.isSafeInteger(stop.departureSeconds)
        || stop.arrivalSeconds > stop.departureSeconds) invalid("stop seconds");
      if (![stop.tagoStopCount, stop.tagoObservedOdCount, stop.augmentedStopCount, stop.augmentedObservedOdCount]
        .every((value) => Number.isSafeInteger(value) && value >= 0)
        || stop.augmentedObservedOdCount !== stop.augmentedStopCount * (stop.augmentedStopCount - 1) / 2) invalid("stop counts");
      const sequence = source.stationSequences.find((candidateSequence) => (
        candidateSequence.dayCd === entry.dayCd && normalizeTrainNumber(candidateSequence.trainNumber) === stop.trainNumber
      ));
      if (!sequence) invalid("sequence");
      const triggerIndex = sequence.stops.findIndex(({ stationId }) => stationId === stop.triggerStationId);
      const requiredIndex = sequence.stops.findIndex(({ stationId }) => stationId === stop.stationId);
      if (triggerIndex === -1 || requiredIndex <= triggerIndex) invalid("stop order");
      const anchorIndex = sequence.stops.findIndex(({ stationId }) => stationId === stop.templateAnchorStationId);
      if (anchorIndex === -1
        || (stop.templateAnchorRelation === "PRECEDING_DEPARTURE"
          ? anchorIndex >= requiredIndex
          : anchorIndex <= requiredIndex)) invalid("stop anchor position");
      const anchorStop = sequence.stops[anchorIndex];
      const expectedAnchorSeconds = stop.templateAnchorRelation === "PRECEDING_DEPARTURE"
        ? anchorStop.departureSeconds
        : anchorStop.arrivalSeconds;
      if (expectedAnchorSeconds !== stop.targetAnchorSeconds) invalid("stop anchor time");
      const sequenceStop = sequence.stops[requiredIndex];
      if (sequenceStop.nameKo !== stop.nameKo || sequenceStop.arrivalAt !== stop.arrivalAt
        || sequenceStop.departureAt !== stop.departureAt || sequenceStop.arrivalSeconds !== stop.arrivalSeconds
        || sequenceStop.departureSeconds !== stop.departureSeconds) invalid("stop match");
      try {
        if (isoServiceSeconds(stop.arrivalAt, entry.targetServiceDate, "arrivalAt") !== stop.arrivalSeconds
          || isoServiceSeconds(stop.departureAt, entry.targetServiceDate, "departureAt") !== stop.departureSeconds) invalid("stop time");
      } catch {
        invalid("stop time");
      }
    }
    if (entry.trainCount !== trainSet.size) invalid("trainCount");
    const { evidenceHash, ...withoutEvidenceHash } = entry;
    if (evidenceHash !== sha256(JSON.stringify(withoutEvidenceHash))) invalid("evidenceHash");
  }
}

export function validateStationCatalogCorridorAuthority(source, catalog) {
  const canonical = catalog?.canonical;
  {
    const invalid = () => { throw new Error("CANONICAL_CORRIDOR_AUTHORITY_INVALID"); };
    const stationsById = new Map(canonical.rosterStations.map((station) => (
      [station.canonicalStationId, station]
    )));
    const matchesCanonical = (value, stationId) => {
      const expected = stationsById.get(stationId);
      return expected !== undefined && value.nameKo === expected.nameKo
        && value.corridorSequence === expected.corridorSequence && value.lineId === expected.lineId;
    };
    if (source.stationRosters.some(({ stations }) => stations.some((station) => (
      !matchesCanonical(station, station.canonicalStationId)
      || station.providerStationName !== station.nameKo
    )))) invalid();
    const sequenceByTripId = new Map();
    for (const sequence of source.stationSequences) {
      const first = sequence.stops[0];
      const last = sequence.stops.at(-1);
      if (!first || !last || sequence.originStationName !== first.nameKo
        || sequence.destinationStationName !== last.nameKo
        || sequence.terminalVariant !== `${first.nameKo}→${last.nameKo}`
        || sequence.stopCount !== sequence.stops.length
        || sequence.observedOdCount !== sequence.stops.length * (sequence.stops.length - 1) / 2
        || sequence.conflictingTimestampCount !== 0 || sequence.missingPairCount !== 0
        || sequence.duplicateOdCount !== 0) invalid();
      const serviceDate = source.selectedServiceDates?.[sequence.dayCd];
      for (const [index, stop] of sequence.stops.entries()) {
        try {
          if (!matchesCanonical(stop, stop.stationId) || stop.stopSequence !== index + 1
            || isoServiceSeconds(stop.arrivalAt, serviceDate, "arrivalAt") !== stop.arrivalSeconds
            || isoServiceSeconds(stop.departureAt, serviceDate, "departureAt") !== stop.departureSeconds
            || stop.arrivalSeconds > stop.departureSeconds) invalid();
        } catch {
          invalid();
        }
      }
      const stationIds = sequence.stops.map(({ stationId }) => stationId);
      if (new Set(stationIds).size !== stationIds.length) invalid();
      const direction = sequence.directionId === "up" ? 1 : sequence.directionId === "down" ? -1 : 0;
      for (let index = 1; index < sequence.stops.length; index += 1) {
        const previousStop = sequence.stops[index - 1];
        const currentStop = sequence.stops[index];
        if (direction === 0
          || (currentStop.corridorSequence === previousStop.corridorSequence
            ? !isCanonicalEqualSequencePair(sequence.directionId, previousStop, currentStop)
            : direction * (currentStop.corridorSequence - previousStop.corridorSequence) < 0)
          || previousStop.departureSeconds > currentStop.arrivalSeconds) invalid();
      }
      sequenceByTripId.set(
        `route-${LINE_ID}-${sequence.directionId}-${normalizeTrainNumber(sequence.trainNumber)}-${sequence.dayCd}`,
        sequence,
      );
    }
    if (source.transitTrips.some((trip) => {
      const sequence = sequenceByTripId.get(trip.id);
      return sequence === undefined || trip.tripHeadsign !== sequence.stops.at(-1).nameKo;
    })) {
      invalid();
    }
  }
  validateStopAugmentationProvenance(source);
}

export function isCanonicalEqualSequencePair(directionId, left, right) {
  return directionId === "up"
    ? left.stationId === "station-0ef4e01fa401" && right.stationId === "station-b42d22b753ca"
    : directionId === "down"
      && left.stationId === "station-b42d22b753ca" && right.stationId === "station-0ef4e01fa401";
}

export function validateSourceSnapshotSets(source) {
  const dayCodes = ["8", "7", "9"];
  if (!Array.isArray(source?.stationRosters) || !Array.isArray(source.stationSequences)
    || !Array.isArray(source.transitTrips) || !Array.isArray(source.transitStopTimes)
    || !Array.isArray(source.normalizedSnapshotSets)) {
    throw new Error("ITX source candidate schema is invalid");
  }
  const result = dayCodes.map((dayCd) => {
    const rosterRows = source.stationRosters.filter((row) => row?.dayCd === dayCd);
    const storedRows = source.normalizedSnapshotSets.filter((row) => row?.dayCd === dayCd);
    if (rosterRows.length !== 1 || storedRows.length !== 1) throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
    const stations = rosterRows[0].stations ?? [];
    const stationSet = stations.map(({ canonicalStationId }) => requiredString(canonicalStationId, "canonicalStationId"))
      .sort(naturalCompare);
    const providerStationIds = stations.map(({ providerStationId }) => requiredString(providerStationId, "providerStationId"))
      .sort(naturalCompare);
    if (stationSet.length < 2 || new Set(stationSet).size !== stationSet.length
      || new Set(providerStationIds).size !== providerStationIds.length) {
      throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
    }
    const { sequences, trips } = validateMaterializedProjection({
      stationSequences: source.stationSequences.filter((row) => row?.dayCd === dayCd),
      transitTrips: source.transitTrips.filter(({ id }) => typeof id === "string" && id.endsWith(`-${dayCd}`)),
      transitStopTimes: source.transitStopTimes.filter(({ tripId }) => (
        source.transitTrips.some(({ id }) => id === tripId && id.endsWith(`-${dayCd}`))
      )),
    }, dayCd, "SOURCE_SNAPSHOT_SETS_MISMATCH");
    const tripIds = new Set(trips.map(({ id }) => id));
    const stopTimes = source.transitStopTimes.filter(({ tripId }) => tripIds.has(tripId));
    const rosterStationIds = new Set(stationSet);
    if (sequences.some((sequence) => sequence.stops.some(({ stationId }) => !rosterStationIds.has(stationId)))
      || stopTimes.some(({ stationId }) => !rosterStationIds.has(stationId))) {
      throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
    }
    const trainSet = sequences.map(({ trainNumber }) => normalizeTrainNumber(trainNumber));
    if (trainSet.length === 0 || new Set(trainSet).size !== trainSet.length || trips.length !== sequences.length) {
      throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
    }
    const stopSequenceSet = [];
    const timetableTupleSet = [];
    for (const sequence of sequences) {
      const trainNumber = normalizeTrainNumber(sequence.trainNumber);
      const matchingTrips = trips.filter(({ id }) => id.endsWith(`-${trainNumber}-${dayCd}`));
      if (matchingTrips.length !== 1 || matchingTrips[0].directionId !== sequence.directionId
        || !Array.isArray(sequence.stops) || sequence.stops.length < 2) {
        throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
      }
      const rows = stopTimes.filter(({ tripId }) => tripId === matchingTrips[0].id)
        .sort((left, right) => left.stopSequence - right.stopSequence);
      if (rows.length !== sequence.stops.length) throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
      const stationIds = [];
      rows.forEach((row, index) => {
        const stop = sequence.stops[index];
        if (row.stopSequence !== index + 1 || row.stationId !== stop.stationId || row.lineId !== stop.lineId
          || row.arrivalSeconds !== stop.arrivalSeconds || row.departureSeconds !== stop.departureSeconds) {
          throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
        }
        stationIds.push(row.stationId);
        timetableTupleSet.push([dayCd, trainNumber, row.stationId, row.arrivalSeconds, row.departureSeconds]);
      });
      stopSequenceSet.push([dayCd, trainNumber, sequence.directionId, stationIds]);
    }
    const sets = {
      stationSet,
      odSet: providerStationIds.flatMap((departure) => providerStationIds
        .filter((arrival) => arrival !== departure)
        .map((arrival) => [dayCd, departure, arrival])),
      trainSet,
      stopSequenceSet,
      timetableTupleSet,
    };
    if (JSON.stringify(sets) !== JSON.stringify(storedRows[0].sets)) {
      throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
    }
    return { dayCd, sets };
  });
  if (source.stationRosters.length !== dayCodes.length
    || source.normalizedSnapshotSets.length !== dayCodes.length
    || source.stationSequences.some(({ dayCd }) => !dayCodes.includes(dayCd))
    || source.transitTrips.some(({ id }) => !dayCodes.some((dayCd) => typeof id === "string" && id.endsWith(`-${dayCd}`)))
    || source.transitStopTimes.some(({ tripId }) => !source.transitTrips.some(({ id }) => id === tripId))) {
    throw new Error("SOURCE_SNAPSHOT_SETS_MISMATCH");
  }
  return result;
}

export async function validateSourceOutputPath(sourceOutputDir, artifactRelativePath, repositoryRoot) {
  const expectedDir = path.join(repositoryRoot, "tools/datapack/sources");
  if (path.resolve(sourceOutputDir) !== path.resolve(expectedDir)) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  await mkdir(expectedDir, { recursive: true });
  const [realRoot, realDir] = await Promise.all([realpath(repositoryRoot), realpath(expectedDir)]);
  if (realDir !== path.join(realRoot, "tools/datapack/sources")) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  return path.join(repositoryRoot, ...artifactRelativePath.split("/"));
}

export function validateCoverageContractPath(contractPath, repositoryRoot) {
  const expectedPath = path.join(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json");
  if (path.resolve(requiredString(contractPath, "--coverage-contract")) !== path.resolve(expectedPath)) {
    throw new Error("ITX coverage contract path must be canonical");
  }
  return expectedPath;
}

export function validateCoverageContractAuthority(contract) {
  if (contract?.schemaVersion !== 2
    || contract.artifactKind !== "itx-cheongchun-coverage-contract"
    || contract.serviceId !== "ITX_CHEONGCHUN"
    || contract.canonicalLineId !== LINE_ID
    || contract.completenessAdmission?.snapshotAnomalyPolicy?.policyId !== "itx-snapshot-anomaly-v1"
    || !isPlainObject(contract.freshness)
    || offsetIsoEpoch(contract.freshness.nextReviewAt) === null) {
    throw new Error("ITX_COVERAGE_CONTRACT_INVALID");
  }
  return contract;
}

export async function validateHistoricalCompletenessAudit(reference, source, repositoryRoot) {
  const expectedEvidencePath = `tools/datapack/sources/${source.artifactId}-completeness-evidence.json`;
  if (reference.completenessEvidencePath !== expectedEvidencePath
    || reference.completenessEvidenceSha256 !== source.completenessEvidenceSha256
    || path.isAbsolute(reference.completenessEvidencePath)
    || path.posix.normalize(reference.completenessEvidencePath) !== reference.completenessEvidencePath) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  const bytes = await readFile(path.join(repositoryRoot, ...reference.completenessEvidencePath.split("/")));
  if (sha256(bytes) !== reference.completenessEvidenceSha256) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  const evidence = JSON.parse(bytes);
  const { evidenceHash, ...withoutEvidenceHash } = evidence;
  if (Object.hasOwn(evidence, "canonicalPackIdentity")
    || Object.hasOwn(evidence, "stationCatalogPackIdentity")
    || evidence?.schemaVersion !== 2
    || evidence.artifactKind !== "korail-itx-cheongchun-completeness-evidence"
    || evidence.serviceId !== "ITX_CHEONGCHUN"
    || evidence.validationMode !== "ADMISSION"
    || evidence.validationStatus !== "SUPPORTED"
    || evidence.materialization?.status !== "SUPPORTED"
    || evidence.sourceTimetableArtifact?.status !== "SUPPORTED"
    || evidence.sourceTimetableArtifact?.artifactId !== source.artifactId
    || evidence.sourceTimetableArtifact?.freshUntil !== source.freshUntil
    || JSON.stringify(evidence.selectedServiceDates) !== JSON.stringify(source.selectedServiceDates)
    || evidenceHash !== sha256(JSON.stringify(withoutEvidenceHash))
    || bytes.toString("utf8") !== `${JSON.stringify(evidence, null, 2)}\n`) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
}

export async function loadAdmittedSourceReference(contract, repositoryRoot, catalog) {
  const reference = contract?.sourceTimetableArtifact;
  if (reference?.status !== "ADMITTED") return null;
  const expectedPath = `tools/datapack/sources/${reference.artifactId}.json`;
  if (reference.admissionEligible !== true || reference.schemaVersion !== 1
    || reference.policyVersion !== "itx-snapshot-anomaly-v1"
    || !/^itx-cheongchun-source-timetable-\d{17}$/.test(reference.artifactId ?? "")
    || !/^[a-f0-9]{64}$/.test(reference.sha256 ?? "")
    || reference.artifactPath !== expectedPath || path.isAbsolute(reference.artifactPath)
    || path.posix.normalize(reference.artifactPath) !== reference.artifactPath) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  const artifactPath = path.join(repositoryRoot, ...reference.artifactPath.split("/"));
  let stat;
  try {
    const [realRoot, realDir] = await Promise.all([
      realpath(repositoryRoot),
      realpath(path.dirname(artifactPath)),
    ]);
    stat = await lstat(artifactPath);
    if (realDir !== path.join(realRoot, "tools/datapack/sources")) {
      throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "ADMITTED_SOURCE_REFERENCE_INVALID") throw error;
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID", { cause: error });
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  const bytes = await readFile(artifactPath);
  if (sha256(bytes) !== reference.sha256) throw new Error("previous ADMITTED source hash mismatch");
  const source = JSON.parse(bytes);
  const historicalAudit = Object.hasOwn(source, "canonicalPackIdentity")
    && !Object.hasOwn(source, "stationCatalogPackIdentity");
  if ((!historicalAudit && (Object.hasOwn(source, "canonicalPackIdentity")
      || !Object.hasOwn(source, "stationCatalogPackIdentity")))
    || (historicalAudit && reference.promotion?.mode !== "UNCHANGED_AUTO")) {
    throw new Error("LEGACY_CURRENT_ADMISSION_FORBIDDEN");
  }
  const { evidenceHash, ...withoutEvidenceHash } = source;
  if (source.artifactKind !== "itx-cheongchun-source-timetable" || source.schemaVersion !== 1
    || source.artifactId !== reference.artifactId || source.freshUntil !== reference.freshUntil
    || evidenceHash !== sha256(JSON.stringify(withoutEvidenceHash))
    || bytes.toString("utf8") !== `${JSON.stringify(source, null, 2)}\n`) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  if (historicalAudit) validateHistoricalSourceAuditSchema(source);
  else validateSourceCandidateSchema(source);
  validateSourceFreshness(source, source.selectedServiceDates);
  if (!historicalAudit) {
    validateStationCatalogCorridorAuthority(source, catalog);
  }
  validateSourceSnapshotSets(source);
  if (source.completenessEvidenceSha256 !== undefined) {
    if (historicalAudit) {
      await validateHistoricalCompletenessAudit(reference, source, repositoryRoot);
    } else {
      const expectedEvidencePath = `tools/datapack/sources/${source.artifactId}-completeness-evidence.json`;
      if (reference.completenessEvidencePath !== expectedEvidencePath
        || reference.completenessEvidenceSha256 !== source.completenessEvidenceSha256
        || path.isAbsolute(reference.completenessEvidencePath)
        || path.posix.normalize(reference.completenessEvidencePath) !== reference.completenessEvidencePath) {
        throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
      }
      await loadCompletenessEvidence(
        path.join(repositoryRoot, ...reference.completenessEvidencePath.split("/")),
        source,
        repositoryRoot,
        null,
        source.stationCatalogPackIdentity,
      );
    }
  } else if (reference.completenessEvidencePath !== undefined
    || reference.completenessEvidenceSha256 !== undefined) {
    throw new Error("ADMITTED_SOURCE_REFERENCE_INVALID");
  }
  source.sourceTimetableArtifact = {
    sha256: reference.sha256,
    artifactPath: reference.artifactPath,
  };
  return source;
}

export async function verifyOwnerApproval({ approvalUrl, expectedBody, observedAt, fetchImpl, githubToken }) {
  const parsed = parseItxOwnerApprovalUrl(approvalUrl);
  if (!parsed) throw new Error("SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let record;
  try {
    const response = await fetchImpl(`https://api.github.com/repos/${parsed.repository}/issues/comments/${parsed.commentId}`, {
      redirect: "error",
      signal: controller.signal,
      headers: {
        accept: "application/vnd.github+json",
        ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
      },
    });
    if (!response.ok) throw new Error("approval response is not OK");
    record = await readResponseJsonWithLimit(response, { label: "snapshot bootstrap approval response" });
  } catch {
    throw new Error("SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID");
  } finally {
    clearTimeout(timeout);
  }
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error("SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID");
  }
  const approvalAt = offsetIsoEpoch(record.created_at);
  const candidateObservedAt = offsetIsoEpoch(observedAt);
  if (record.author_association !== "OWNER" || record.user?.login !== "AquilaXk"
    || record.html_url !== approvalUrl || record.body !== expectedBody
    || approvalAt === null || candidateObservedAt === null || approvalAt <= candidateObservedAt) {
    throw new Error("SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID");
  }
}

export function snapshotSets(day) {
  const stations = day.roster?.stations ?? [];
  const stationSet = stations.map(({ canonicalStationId }) => canonicalStationId).sort(naturalCompare);
  const providerStationIds = stations.map(({ providerStationId, canonicalStationId }) => (
    providerStationId ?? canonicalStationId
  )).sort(naturalCompare);
  const odSet = providerStationIds.flatMap((departure) => providerStationIds
    .filter((arrival) => arrival !== departure)
    .map((arrival) => [day.dayCd, departure, arrival]));
  const trainSet = (day.roster?.trainNumbers ?? []).map(normalizeTrainNumber).sort(naturalCompare);
  const sequences = [...(day.timetable?.stationSequences ?? day.roster?.stationSequences ?? [])]
    .sort((left, right) => naturalCompare(normalizeTrainNumber(left.trainNumber), normalizeTrainNumber(right.trainNumber)));
  const stopSequenceSet = sequences.map((sequence) => [
    day.dayCd,
    normalizeTrainNumber(sequence.trainNumber),
    sequence.directionId,
    sequence.stops.map(({ stationId }) => stationId),
  ]);
  const timetableTupleSet = sequences.flatMap((sequence) => sequence.stops.map((stop) => [
    day.dayCd,
    normalizeTrainNumber(sequence.trainNumber),
    stop.stationId,
    stop.arrivalSeconds,
    stop.departureSeconds,
  ]));
  return {
    stationSet,
    odSet,
    trainSet,
    stopSequenceSet,
    timetableTupleSet,
  };
}

export function summarizeSet(current, previous) {
  const currentValues = current.map((value) => JSON.stringify(value)).sort();
  const previousValues = previous.map((value) => JSON.stringify(value)).sort();
  const currentSet = new Set(currentValues);
  const previousSet = new Set(previousValues);
  return {
    count: currentValues.length,
    added: currentValues.filter((value) => !previousSet.has(value)).map(JSON.parse),
    removed: previousValues.filter((value) => !currentSet.has(value)).map(JSON.parse),
    sha256: sha256(JSON.stringify(currentValues.map(JSON.parse))),
  };
}
