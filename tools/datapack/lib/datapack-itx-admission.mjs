import { readFile } from "node:fs/promises";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  validateSourceCandidateSchema,
  validateSourceFreshness,
} from "../collect-korail-itx-cheongchun-timetable.mjs";
import { validateItxServiceDates } from "../collect-tago-itx-cheongchun-od.mjs";
import {
  readPinnedBuildJson,
  requiredStationCatalogPackIdentity,
  requiredTopologyInputPackIdentity,
  resolveBuildInputPath,
  sameStationCatalogPackIdentity,
  sameTopologyInputPackIdentity,
} from "./datapack-pinned-inputs.mjs";
import { HOLIDAYS_2026_2027 } from "../materialize-incheon-timetable.mjs";
import {
  assertExactKeys,
  candidateBuildNow,
  compareStrings,
  requiredNonNegativeSafeInteger,
  requiredPositiveSafeInteger,
  requiredString,
  requiredUtcDateString,
  sha256HexString,
} from "./datapack-value-validators.mjs";
import {
  hasCurrentItxPromotionIdentity,
  isCurrentItxPromotionMode,
  verifyCurrentItxPromotion,
} from "./itx-promotion-authority.mjs";
import {
  isIsolatedItxBaseline,
  loadItxFreshnessGracePolicy,
  resolveEffectiveItxFreshUntil,
} from "./itx-freshness-grace.mjs";
import { canonicalJson } from "./manifest-validation.mjs";

const defaultRepositoryRoot = path.resolve(import.meta.dirname, "../../..");

export function projectedItxDirectionalPairs(stationSequences) {
  const directionalPairs = [];
  const pairHashes = new Map();
  for (const sequence of stationSequences ?? []) {
    for (let index = 0; index < (sequence.stops?.length ?? 0) - 1; index += 1) {
      const fromStationId = requiredString(sequence.stops[index].stationId, "ITX network edge from stationId");
      const toStationId = requiredString(sequence.stops[index + 1].stationId, "ITX network edge to stationId");
      const tuple = [fromStationId, toStationId, "ITX_CHEONGCHUN"];
      directionalPairs.push(tuple);
      const record = { fromStationId, toStationId, serviceClass: "ITX_CHEONGCHUN" };
      pairHashes.set(`${fromStationId}\0${toStationId}`, sha256(Buffer.from(canonicalJson(record))));
    }
  }
  const admittedPairs = [...new Map(directionalPairs.map((tuple) => [JSON.stringify(tuple), tuple])).values()]
    .sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right), "en"));
  if (admittedPairs.length === 0 || pairHashes.size !== admittedPairs.length) {
    throw new Error("ITX network edge admission has no exact directional pairs");
  }
  const stationIds = [...new Set(admittedPairs.flatMap(([fromStationId, toStationId]) =>
    [fromStationId, toStationId]))].sort(compareStrings);
  return { admittedPairs, pairHashes, stationIds };
}

function nextDayMidnightKst(value) {
  if (!/^\d{8}$/u.test(value ?? "")) throw new Error("ITX current topology admission serviceDate must be YYYYMMDD");
  const date = new Date(Date.UTC(
    Number(value.slice(0, 4)),
    Number(value.slice(4, 6)) - 1,
    Number(value.slice(6, 8)),
  ));
  const actual = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
  if (actual !== value) throw new Error("ITX current topology admission serviceDate is invalid");
  date.setUTCDate(date.getUTCDate() + 1);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}T00:00:00+09:00`;
}

export function validateItxCurrentTopologyAdmission(currentAdmission, {
  previousArtifactSha256,
  stationSequences,
  now = candidateBuildNow(),
  requireFresh = true,
}) {
  const keys = [
    "schemaVersion",
    "artifactKind",
    "artifactId",
    "serviceId",
    "sourceIssue",
    "status",
    "scheduleAdmissionStatus",
    "topologyMode",
    "serviceDate",
    "observedAt",
    "freshUntil",
    "collectionSha256",
    "previousArtifactSha256",
    "stationSetHash",
    "odMatrixHash",
    "operationEvidenceSha256",
    "stationSequenceSha256",
    "canonicalStationSetSha256",
    "observedPairSetSha256",
    "admittedPairSetSha256",
    "observedPairChange",
    "pairHashes",
    "reconstructionSummary",
    "credentialRedacted",
    "evidenceHash",
  ];
  assertExactKeys(currentAdmission, keys, "networkEdgeEvidence.itxCurrentTopologyAdmission");
  const { admittedPairs, pairHashes, stationIds } = projectedItxDirectionalPairs(stationSequences);
  const { evidenceHash, ...withoutEvidenceHash } = currentAdmission;
  const observedAt = requiredUtcDateString(
    currentAdmission.observedAt,
    "ITX current topology admission observedAt",
  );
  const freshUntil = requiredUtcDateString(
    currentAdmission.freshUntil,
    "ITX current topology admission freshUntil",
  );
  const expectedFreshUntil = nextDayMidnightKst(currentAdmission.serviceDate);
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("ITX current topology admission validation time is invalid");
  }
  if (currentAdmission.schemaVersion !== 1
    || currentAdmission.artifactKind !== "itx-current-network-edge-admission"
    || currentAdmission.artifactId !== `itx-current-network-edge-admission-${currentAdmission.serviceDate}`
    || currentAdmission.serviceId !== "ITX_CHEONGCHUN"
    || currentAdmission.sourceIssue !== 2776
    || currentAdmission.status !== "ADMITTED"
    || currentAdmission.scheduleAdmissionStatus !== "MISSING"
    || currentAdmission.topologyMode !== "UNCHANGED_AUTO_STATION_SET"
    || !/^\d{8}$/u.test(currentAdmission.serviceDate ?? "")
    || currentAdmission.previousArtifactSha256
      !== sha256HexString(previousArtifactSha256, "ITX previous artifact sha256")
    || currentAdmission.credentialRedacted !== true
    || evidenceHash !== sha256(Buffer.from(JSON.stringify(withoutEvidenceHash)))
    || currentAdmission.canonicalStationSetSha256 !== sha256(Buffer.from(JSON.stringify(stationIds)))
    || currentAdmission.admittedPairSetSha256 !== sha256(Buffer.from(JSON.stringify(admittedPairs)))
    || JSON.stringify(currentAdmission.pairHashes)
      !== JSON.stringify(admittedPairs.map((tuple) => sha256(Buffer.from(JSON.stringify(tuple)))))) {
    throw new Error("ITX current topology admission identity mismatch");
  }
  if (freshUntil !== expectedFreshUntil) {
    throw new Error("ITX current topology admission freshUntil must equal serviceDate next-day midnight KST");
  }
  for (const [field, value] of Object.entries({
    collectionSha256: currentAdmission.collectionSha256,
    stationSetHash: currentAdmission.stationSetHash,
    odMatrixHash: currentAdmission.odMatrixHash,
    operationEvidenceSha256: currentAdmission.operationEvidenceSha256,
    stationSequenceSha256: currentAdmission.stationSequenceSha256,
    observedPairSetSha256: currentAdmission.observedPairSetSha256,
    evidenceHash,
  })) {
    sha256HexString(value, `ITX current topology admission ${field}`);
  }
  assertExactKeys(
    currentAdmission.observedPairChange,
    ["addedCount", "removedCount", "addedSha256", "removedSha256"],
    "ITX current topology admission observedPairChange",
  );
  requiredNonNegativeSafeInteger(
    currentAdmission.observedPairChange.addedCount,
    "ITX current topology admission addedCount",
  );
  requiredNonNegativeSafeInteger(
    currentAdmission.observedPairChange.removedCount,
    "ITX current topology admission removedCount",
  );
  sha256HexString(
    currentAdmission.observedPairChange.addedSha256,
    "ITX current topology admission addedSha256",
  );
  sha256HexString(
    currentAdmission.observedPairChange.removedSha256,
    "ITX current topology admission removedSha256",
  );
  assertExactKeys(
    currentAdmission.reconstructionSummary,
    ["trainCount", "stopCount", "conflictingTimestampCount", "missingPairCount", "duplicateOdCount"],
    "ITX current topology admission reconstructionSummary",
  );
  requiredPositiveSafeInteger(
    currentAdmission.reconstructionSummary.trainCount,
    "ITX current topology admission trainCount",
  );
  requiredPositiveSafeInteger(
    currentAdmission.reconstructionSummary.stopCount,
    "ITX current topology admission stopCount",
  );
  for (const field of ["conflictingTimestampCount", "missingPairCount", "duplicateOdCount"]) {
    if (requiredNonNegativeSafeInteger(
      currentAdmission.reconstructionSummary[field],
      `ITX current topology admission ${field}`,
    ) !== 0) {
      throw new Error(`ITX current topology admission ${field} must be zero`);
    }
  }
  if (Date.parse(observedAt) > now.getTime()) {
    throw new Error("ITX current topology admission is future-dated");
  }
  if (requireFresh && Date.parse(freshUntil) <= now.getTime()) {
    throw new Error("ITX current topology admission is stale");
  }
  return {
    sourceId: currentAdmission.artifactKind,
    sourceSnapshotId: currentAdmission.artifactId,
    evidenceHash,
    verifiedAt: observedAt,
    freshUntil,
    pairHashes,
  };
}

export async function admittedItxNetworkEdgeEvidence(
  contract,
  topologyAdmission,
  currentAdmission = null,
  repositoryRoot = defaultRepositoryRoot,
  now = candidateBuildNow(),
  requireFresh = true,
) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError("ITX network edge validation time is invalid");
  }
  const reference = contract?.sourceTimetableArtifact;
  if (contract?.schemaVersion !== 2
    || contract.artifactKind !== "itx-cheongchun-coverage-contract"
    || contract.serviceId !== "ITX_CHEONGCHUN"
    || contract.coverageStates?.route_graph_topology !== "SUPPORTED"
    || !contract.allowedConsumerIssues?.includes("#2649")
    || reference?.schemaVersion !== 1
    || reference?.status !== "ADMITTED"
    || reference.admissionEligible !== true
    || !isCurrentItxPromotionMode(reference.promotion?.mode)
    || topologyAdmission?.evidence?.sourceArtifact?.sha256 !== reference?.sha256) {
    throw new Error("ITX network edge topology is not admitted for #2649");
  }
  validateCurrentItxApprovalIdentity(reference);
  // 게이트 승격이면 커밋된 영수증을 정책·원천 파일에서 다시 계산해 대조한다(구조 검사만으로 받지 않는다).
  verifyCurrentItxPromotion({ reference, repositoryRoot });
  if (contract.coverageStates?.schedule_timetable !== "MISSING"
    || contract.claimGate?.currentStatus !== "NO_GO"
    || contract.claimGate?.supportClaimAllowed !== false) {
    throw new Error("ITX network edge claim boundary is invalid");
  }
  const sourceBytes = await readFile(await resolveBuildInputPath(
    reference.artifactPath,
    "networkEdgeEvidence.itxCoverageContract.sourceTimetableArtifact.artifactPath",
    repositoryRoot,
  ));
  const completenessBytes = await readFile(await resolveBuildInputPath(
    reference.completenessEvidencePath,
    "networkEdgeEvidence.itxCoverageContract.sourceTimetableArtifact.completenessEvidencePath",
    repositoryRoot,
  ));
  if (sha256(sourceBytes) !== reference.sha256
    || sha256(completenessBytes) !== reference.completenessEvidenceSha256) {
    throw new Error("ITX network edge admission bytes mismatch");
  }
  const source = JSON.parse(sourceBytes);
  const completeness = JSON.parse(completenessBytes);
  const { evidenceHash: sourceEvidenceHash, ...sourceWithoutEvidenceHash } = source;
  const { evidenceHash: completenessEvidenceHash, ...completenessWithoutEvidenceHash } = completeness;
  if (source?.schemaVersion !== 1
    || source.artifactKind !== "itx-cheongchun-source-timetable"
    || source.artifactId !== reference.artifactId
    || source.serviceId !== "ITX_CHEONGCHUN"
    || source.validationStatus !== "SUPPORTED"
    || source.policyVersion !== reference.policyVersion
    || source.freshUntil !== reference.freshUntil
    || source.completenessEvidenceSha256 !== reference.completenessEvidenceSha256
    || sourceEvidenceHash !== sha256(Buffer.from(JSON.stringify(sourceWithoutEvidenceHash)))
    || completeness?.schemaVersion !== 2
    || completeness.artifactKind !== "korail-itx-cheongchun-completeness-evidence"
    || completeness.serviceId !== "ITX_CHEONGCHUN"
    || completeness.validationMode !== "ADMISSION"
    || completeness.validationStatus !== "SUPPORTED"
    || completeness.admissionStatus !== source.promotionStatus
    || completeness.materialization?.status !== "SUPPORTED"
    || completeness.observedAt !== source.observedAt
    || completeness.sourceTimetableArtifact?.status !== source.promotionStatus
    || !["SUPPORTED", "BOOTSTRAP_REVIEW_REQUIRED", "CHANGE_REVIEW_REQUIRED"]
      .includes(source.promotionStatus)
    || completeness.sourceTimetableArtifact?.artifactId !== reference.artifactId
    || completeness.sourceTimetableArtifact?.policyVersion !== source.policyVersion
    || completeness.sourceTimetableArtifact?.freshUntil !== reference.freshUntil
    || JSON.stringify(completeness.selectedServiceDates) !== JSON.stringify(source.selectedServiceDates)
    || !completeness.allowedConsumerIssues?.includes("#1400")
    || completeness.credentialRedacted !== true
    || completenessEvidenceHash !== sha256(Buffer.from(JSON.stringify(completenessWithoutEvidenceHash)))) {
    throw new Error("ITX network edge admission evidence mismatch");
  }
  try {
    const schemaSource = currentAdmission != null
      && source.stationCatalogPackIdentity == null
      && source.canonicalPackIdentity != null
      ? (() => {
          const normalized = structuredClone(source);
          delete normalized.canonicalPackIdentity;
          normalized.stationCatalogPackIdentity = topologyAdmission.stationCatalogPackIdentity;
          return normalized;
        })()
      : source;
    validateSourceCandidateSchema(schemaSource);
    const observedAt = new Date(source.observedAt);
    if (observedAt.getTime() > now.getTime()) throw new Error("future-dated ITX observation");
    validateItxServiceDates(source.selectedServiceDates, { now: observedAt });
    validateSourceFreshness(source, source.selectedServiceDates, observedAt);
  } catch (error) {
    throw new Error("ITX network edge admission evidence mismatch", { cause: error });
  }
  const inheritedStationCatalogPackIdentity = topologyAdmission.stationCatalogPackIdentity;
  const sourceStationCatalogPackIdentity = currentAdmission != null
    && source.stationCatalogPackIdentity == null
    ? inheritedStationCatalogPackIdentity
    : requiredStationCatalogPackIdentity(
        source.stationCatalogPackIdentity,
        "ITX network edge source.stationCatalogPackIdentity",
      );
  const completenessAdmission = contract?.officialEvidence?.korailCompletenessAdmission;
  const contractStationCatalogPackIdentity = currentAdmission != null
    && completenessAdmission?.stationCatalogPackIdentity == null
    ? inheritedStationCatalogPackIdentity
    : requiredStationCatalogPackIdentity(
        completenessAdmission?.stationCatalogPackIdentity,
        "ITX coverage contract stationCatalogPackIdentity",
      );
  const contractTopologyInputPackIdentity = currentAdmission != null
    && completenessAdmission?.topologyInputPackIdentity == null
    ? topologyAdmission.topologyInputPackIdentity
    : requiredTopologyInputPackIdentity(
        completenessAdmission?.topologyInputPackIdentity,
        "ITX coverage contract topologyInputPackIdentity",
      );
  const topologyEvidenceInputPackIdentity = topologyAdmission.topologyInputPackIdentity;
  const topologyInputMatches = sameTopologyInputPackIdentity(
    contractTopologyInputPackIdentity,
    topologyEvidenceInputPackIdentity,
  );
  if (!topologyInputMatches) {
    throw new Error("ITX topology input pack identity does not match coverage contract admission");
  }
  if (Object.hasOwn(completeness, "canonicalPackIdentity")
    || Object.hasOwn(completeness, "readmissions")) {
    throw new Error("ITX completeness legacy admission identity is forbidden");
  }
  const completenessStationCatalogPackIdentity = currentAdmission != null
    && completeness.stationCatalogPackIdentity == null
    ? inheritedStationCatalogPackIdentity
    : requiredStationCatalogPackIdentity(
        completeness.stationCatalogPackIdentity,
        "ITX completeness stationCatalogPackIdentity",
      );
  if (!sameStationCatalogPackIdentity(
    topologyAdmission.stationCatalogPackIdentity,
    sourceStationCatalogPackIdentity,
  ) || !sameStationCatalogPackIdentity(
    contractStationCatalogPackIdentity,
    sourceStationCatalogPackIdentity,
  ) || !sameStationCatalogPackIdentity(
    completenessStationCatalogPackIdentity,
    sourceStationCatalogPackIdentity,
  )) {
    throw new Error("ITX topology, source, completeness, and contract station catalog identities must match exactly");
  }
  const observedAt = requiredUtcDateString(source.observedAt, "ITX network edge source observedAt");
  const freshUntil = requiredUtcDateString(source.freshUntil, "ITX network edge source freshUntil");
  const gracePolicy = loadItxFreshnessGracePolicy(repositoryRoot);
  const isolatedBaseline = currentAdmission == null && isIsolatedItxBaseline({
    artifactId: source.artifactId,
    artifactSha256: reference.sha256,
    sourceFreshUntil: freshUntil,
    now,
    policy: gracePolicy,
  });
  const { effectiveFreshUntil } = resolveEffectiveItxFreshUntil({
    artifactId: source.artifactId,
    artifactSha256: reference.sha256,
    sourceFreshUntil: freshUntil,
    now,
    policy: gracePolicy,
  });
  if (requireFresh && currentAdmission == null && !isolatedBaseline && Date.parse(effectiveFreshUntil) <= now.getTime()) {
    throw new Error("ITX network edge admission is stale");
  }
  const legacyProjection = projectedItxDirectionalPairs(source.stationSequences);
  const topology = topologyAdmission.evidence.topology;
  if (topology.edgeCount !== legacyProjection.pairHashes.size
    || JSON.stringify(topology.directions) !== JSON.stringify(["up", "down"])
    || topology.connectedComponentCount !== 1
    || topology.isolatedServedStationCount !== 0
    || topology.durationSecondsEmbedded !== false
    || topology.fareEmbedded !== false
    || !/^[a-f0-9]{64}$/.test(topology.sha256 ?? "")) {
    throw new Error("ITX topology evidence projection does not match admitted directional pairs");
  }
  const currentProjection = currentAdmission == null
    ? {
        sourceId: source.artifactKind,
        sourceSnapshotId: source.artifactId,
        evidenceHash: sourceEvidenceHash,
        verifiedAt: observedAt,
        freshUntil: isolatedBaseline ? freshUntil : effectiveFreshUntil,
        ...(isolatedBaseline ? { excludedFromFreshness: true } : {}),
        pairHashes: legacyProjection.pairHashes,
      }
    : validateItxCurrentTopologyAdmission(currentAdmission, {
        previousArtifactSha256: reference.sha256,
        stationSequences: source.stationSequences,
        now,
        requireFresh,
      });
  return {
    ...currentProjection,
    routeServiceArtifactEvidence: {
      artifactEvidence: {
        serviceClass: "ITX_CHEONGCHUN",
        timetableArtifactId: source.artifactId,
        timetableArtifactSha256: sha256(sourceBytes),
        canonicalPackId: contractTopologyInputPackIdentity.id,
        canonicalPackSha256: contractTopologyInputPackIdentity.sha256,
        canonicalPackSqliteSha256: contractTopologyInputPackIdentity.sqliteSha256,
        admissionStatus: "ADMITTED",
        admissionEligible: true,
        freshUntil: currentProjection.freshUntil,
        sourceIssue: 2135,
      },
      stationCatalogEvidence: {
        serviceClass: "ITX_CHEONGCHUN",
        stationCatalogArtifactKind: sourceStationCatalogPackIdentity.artifactKind,
        stationCatalogManifestVersion: sourceStationCatalogPackIdentity.manifestVersion,
        stationCatalogPackId: sourceStationCatalogPackIdentity.catalogPackId,
        stationCatalogStationSetSha256: sourceStationCatalogPackIdentity.stationSetSha256,
        stationCatalogPayloadSha256: sourceStationCatalogPackIdentity.payloadSha256,
        stationCatalogManifestSha256: sourceStationCatalogPackIdentity.manifestSha256,
        admissionStatus: "ADMITTED",
        admissionEligible: true,
        freshUntil: currentProjection.freshUntil,
        sourceIssue: 2649,
      },
    },
  };
}

function validateCurrentItxApprovalIdentity(reference) {
  if (!hasCurrentItxPromotionIdentity(reference)) {
    throw new Error("ITX network edge approval identity is invalid");
  }
}

export function applyItxNetworkEdgeEvidence(pack, admission) {
  const edges = (pack.networkEdges ?? []).filter(({ serviceClass }) => serviceClass === "ITX_CHEONGCHUN");
  if (edges.length !== admission.pairHashes.size) throw new Error("ITX network edge fixture projection is partial");
  const projectedPairIds = new Set();
  const lineIds = [...new Set(edges.flatMap(({ fromNodeId, toNodeId }) =>
    [fromNodeId, toNodeId].map((nodeId) => String(nodeId).split(":")[1])))].sort(compareStrings);
  const lineIdSet = new Set(lineIds);
  const source = {
    id: admission.sourceId,
    owner: "국토교통부·한국철도공사",
    url: "https://www.data.go.kr/",
    license: "공공데이터포털 이용허락범위 제한 없음",
    licenseStatus: "redistributable",
    redistributionAllowed: true,
    updateFrequency: "weekly-snapshot",
    updatedAt: admission.verifiedAt,
    fields: ["network_edges"],
    coverageScope: {
      regionIds: ["capital"],
      operatorIds: [...new Set((pack.lines ?? [])
        .filter(({ id }) => lineIdSet.has(id))
        .map(({ operatorId }) => operatorId))].sort(compareStrings),
      lineIds,
      sourceDomains: ["route_graph_topology"],
    },
  };
  const existing = pack.sourceInventory.find(({ id }) => id === source.id);
  if (existing == null) pack.sourceInventory.push(source);
  else if (JSON.stringify(existing) !== JSON.stringify(source)) {
    throw new Error("ITX network edge pack source inventory mismatch");
  }
  for (const edge of edges) {
    const fromStationId = requiredString(edge.fromNodeId, "ITX network edge fromNodeId").split(":")[0];
    const toStationId = requiredString(edge.toNodeId, "ITX network edge toNodeId").split(":")[0];
    const pairId = `${fromStationId}\0${toStationId}`;
    if (projectedPairIds.has(pairId)) {
      throw new Error("ITX network edge fixture projection must contain each admitted directional pair exactly once");
    }
    projectedPairIds.add(pairId);
    const providerRecordHash = admission.pairHashes.get(pairId);
    if (providerRecordHash == null) throw new Error(`ITX network edge fixture projection mismatch: ${edge.id}`);
    Object.assign(edge, {
      sourceId: admission.sourceId,
      sourceSnapshotId: admission.sourceSnapshotId,
      providerRecordHash,
      provenanceKind: "OFFICIAL_SOURCE",
      verificationStatus: "VERIFIED",
      lastVerifiedAt: admission.verifiedAt,
      evidenceHash: admission.evidenceHash,
      fieldProvenance: {
        ...edge.fieldProvenance,
        duration_seconds: { derivationKind: "GENERATED" },
        distance_meters: { derivationKind: "GENERATED" },
      },
    });
  }
}

export const ITX_TIMETABLE_SOURCE_ID = "itx-cheongchun-source-timetable";
const ITX_SERVICE_CALENDAR_IDS = Object.freeze({
  "weekday-kric": "itx-cheongchun-weekday-kric",
  "saturday-kric": "itx-cheongchun-saturday-kric",
  "holiday-kric": "itx-cheongchun-holiday-kric",
});
const ITX_SERVICE_CALENDAR_DAYS = Object.freeze({
  "weekday-kric": Object.freeze({
    monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false,
  }),
  "saturday-kric": Object.freeze({
    monday: false, tuesday: false, wednesday: false, thursday: false, friday: false, saturday: true, sunday: false,
  }),
  "holiday-kric": Object.freeze({
    monday: false, tuesday: false, wednesday: false, thursday: false, friday: false, saturday: false, sunday: true,
  }),
});

function utcDay(date) {
  return new Date(Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(4, 6)) - 1,
    Number(date.slice(6, 8)),
  )).getUTCDay();
}

// ITX 원천 시간표는 날짜별 표본 3일(평일·토·일/휴일)을 한 주의 운행일 창으로 싣는다.
// 공휴일은 주말 시간표와 겹치지 않게 해당 요일 달력에서 빼고 휴일 달력에 더한다.
export function buildItxTimetableRows(source, { artifactId, evidenceHash, observedAt }) {
  if (source?.artifactId !== artifactId || source?.serviceId !== "ITX_CHEONGCHUN"
    || !Array.isArray(source.transitTrips) || source.transitTrips.length === 0
    || !Array.isArray(source.transitStopTimes) || source.transitStopTimes.length === 0) {
    throw new Error("ITX timetable source is invalid");
  }
  const serviceDates = Object.values(source.selectedServiceDates ?? {}).sort(codepointCompare);
  if (serviceDates.length === 0 || serviceDates.some((date) => !/^\d{8}$/u.test(date))) {
    throw new Error("ITX timetable source service dates are invalid");
  }
  const startDate = serviceDates[0];
  const endDate = serviceDates.at(-1);
  const provenance = {
    sourceId: ITX_TIMETABLE_SOURCE_ID,
    sourceSnapshotId: artifactId,
    evidenceHash,
    provenanceKind: "OFFICIAL_SOURCE",
    derivationKind: "GENERATED",
    updatedAt: observedAt,
  };
  const serviceIds = [...new Set(source.transitTrips.map((trip) => trip.serviceId))].sort(codepointCompare);
  const serviceCalendars = serviceIds.map((serviceId) => {
    const calendarId = ITX_SERVICE_CALENDAR_IDS[serviceId];
    const days = ITX_SERVICE_CALENDAR_DAYS[serviceId];
    if (!calendarId || !days) throw new Error(`ITX timetable service calendar is unsupported: ${serviceId}`);
    return {
      serviceId: calendarId,
      ...days,
      startDate,
      endDate,
      timezone: "Asia/Seoul",
      ...provenance,
    };
  });
  const activeCalendars = new Set(serviceCalendars.map((calendar) => calendar.serviceId));
  const calendarDates = [];
  for (const date of HOLIDAYS_2026_2027.filter((value) => value >= startDate && value <= endDate).sort(codepointCompare)) {
    const weekday = utcDay(date);
    if (weekday >= 1 && weekday <= 5 && activeCalendars.has(ITX_SERVICE_CALENDAR_IDS["weekday-kric"])) {
      calendarDates.push({
        serviceId: ITX_SERVICE_CALENDAR_IDS["weekday-kric"],
        date,
        exceptionType: 2,
        ...provenance,
      });
      if (activeCalendars.has(ITX_SERVICE_CALENDAR_IDS["holiday-kric"])) {
        calendarDates.push({
          serviceId: ITX_SERVICE_CALENDAR_IDS["holiday-kric"],
          date,
          exceptionType: 1,
          ...provenance,
        });
      }
    } else if (weekday === 6 && activeCalendars.has(ITX_SERVICE_CALENDAR_IDS["saturday-kric"])) {
      calendarDates.push({
        serviceId: ITX_SERVICE_CALENDAR_IDS["saturday-kric"],
        date,
        exceptionType: 2,
        ...provenance,
      });
      if (activeCalendars.has(ITX_SERVICE_CALENDAR_IDS["holiday-kric"])) {
        calendarDates.push({
          serviceId: ITX_SERVICE_CALENDAR_IDS["holiday-kric"],
          date,
          exceptionType: 1,
          ...provenance,
        });
      }
    }
  }
  calendarDates.sort((left, right) => codepointCompare(left.serviceId, right.serviceId)
    || codepointCompare(left.date, right.date));

  const routeHeadsigns = new Map();
  for (const trip of source.transitTrips) {
    requiredString(trip.routeId, "ITX timetable trip routeId");
    if (trip.servicePattern !== "EXPRESS") {
      throw new Error(`ITX timetable trip must be EXPRESS: ${trip.id}`);
    }
    const headsigns = routeHeadsigns.get(trip.routeId) ?? new Set();
    headsigns.add(requiredString(trip.tripHeadsign, "ITX timetable trip tripHeadsign"));
    routeHeadsigns.set(trip.routeId, headsigns);
  }
  const transitRoutes = [...routeHeadsigns.entries()].sort(([left], [right]) => codepointCompare(left, right))
    .map(([id, headsigns]) => {
      const match = /^route-(.+)-(up|down)$/u.exec(id);
      if (!match) throw new Error(`ITX timetable route id is invalid: ${id}`);
      if (headsigns.size !== 1) throw new Error(`ITX timetable route direction is ambiguous: ${id}`);
      return {
        id,
        lineId: match[1],
        routeShortName: "ITX-청춘",
        routeLongName: "ITX-청춘",
        directionName: [...headsigns][0],
        timezone: "Asia/Seoul",
        ...provenance,
      };
    });
  const transitTrips = source.transitTrips.map((trip) => {
    const serviceId = ITX_SERVICE_CALENDAR_IDS[trip.serviceId];
    if (!serviceId) throw new Error(`ITX timetable service is unsupported: ${trip.serviceId}`);
    return {
      id: requiredString(trip.id, "ITX timetable trip id"),
      routeId: trip.routeId,
      serviceId,
      tripHeadsign: trip.tripHeadsign,
      directionId: trip.directionId,
      servicePattern: "EXPRESS",
      serviceClass: "ITX_CHEONGCHUN",
      trainNo: requiredString(trip.trainNo, "ITX timetable trip trainNo"),
      serviceDayStartSeconds: 0,
      ...provenance,
    };
  }).sort((left, right) => codepointCompare(left.id, right.id));
  const tripIds = new Set(transitTrips.map((trip) => trip.id));
  if (tripIds.size !== transitTrips.length) throw new Error("ITX timetable trip id is duplicated");
  const transitStopTimes = source.transitStopTimes.map((stop) => {
    if (!tripIds.has(stop.tripId)) throw new Error(`ITX timetable stop references missing trip: ${stop.tripId}`);
    return {
      tripId: stop.tripId,
      stopSequence: stop.stopSequence,
      stationId: requiredString(stop.stationId, "ITX timetable stop stationId"),
      lineId: requiredString(stop.lineId, "ITX timetable stop lineId"),
      arrivalSeconds: stop.arrivalSeconds,
      departureSeconds: stop.departureSeconds,
      pickupType: 0,
      dropOffType: 0,
      ...provenance,
    };
  }).sort((left, right) => codepointCompare(left.tripId, right.tripId)
    || left.stopSequence - right.stopSequence);
  return { serviceCalendars, serviceCalendarDates: calendarDates, transitRoutes, transitTrips, transitStopTimes };
}

// 서버 경로 번들 생성은 후보 팩에 실린 ITX 네트워크 간선·admission 증거를 확인한 뒤에만 시간표를 싣는다.
// 합성 fixture처럼 ITX 간선과 증거가 모두 없는 입력은 건드리지 않는다.
export async function admittedItxTimetableSource({
  buildSpec,
  repositoryRoot = defaultRepositoryRoot,
  now = candidateBuildNow(),
} = {}) {
  const contract = await readPinnedBuildJson(
    buildSpec?.networkEdgeEvidence?.itxCoverageContract,
    "buildSpec.networkEdgeEvidence.itxCoverageContract",
    undefined,
    repositoryRoot,
  );
  const topologyAdmission = await validateTrackedItxTopologyEvidence(buildSpec, {
    packs: [{
      transitTrips: [],
      networkEdges: [{
        id: "itx-admission-probe",
        fromNodeId: "station-probe:line-54a7b980b7c3:EXPRESS",
        toNodeId: "station-probe:line-54a7b980b7c3:EXPRESS",
        durationSeconds: 0,
        distanceMeters: 0,
        edgeType: "RIDE",
        servicePattern: "EXPRESS",
        serviceClass: "ITX_CHEONGCHUN",
      }],
    }],
  }, repositoryRoot);
  if (topologyAdmission == null) throw new Error("ITX timetable requires tracked topology evidence");
  await admittedItxNetworkEdgeEvidence(contract.value, topologyAdmission, null, repositoryRoot, now, true);
  const reference = contract.value.sourceTimetableArtifact;
  const sourceBytes = await readFile(await resolveBuildInputPath(
    reference.artifactPath,
    "ITX timetable source artifact",
    repositoryRoot,
  ));
  if (sha256(sourceBytes) !== reference.sha256) throw new Error("ITX timetable source artifact bytes mismatch");
  const source = JSON.parse(sourceBytes);
  const completenessBytes = await readFile(await resolveBuildInputPath(
    reference.completenessEvidencePath,
    "ITX timetable completeness evidence",
    repositoryRoot,
  ));
  const completenessSha256 = sha256(completenessBytes);
  if (completenessSha256 !== reference.completenessEvidenceSha256
    || completenessSha256 !== source.completenessEvidenceSha256) {
    throw new Error("ITX timetable completeness evidence bytes mismatch");
  }
  const completeness = JSON.parse(completenessBytes);
  if (completeness?.serviceId !== "ITX_CHEONGCHUN"
    || !Array.isArray(completeness?.serviceDays)
    || completeness.serviceDays.length === 0) {
    throw new Error("ITX timetable completeness evidence is invalid");
  }
  return {
    source,
    completeness,
    artifactId: reference.artifactId,
    completenessSha256,
    evidenceHash: source.evidenceHash,
    observedAt: source.observedAt,
  };
}

export async function validateTrackedItxTopologyEvidence(buildSpec, fixture, repositoryRoot = defaultRepositoryRoot) {
  if (fixture.packs?.some((pack) => (pack.transitTrips ?? [])
    .some(({ serviceClass }) => serviceClass === "ITX_CHEONGCHUN"))) {
    throw new Error("production ITX timetable rows require explicit admission");
  }
  const packs = fixture.packs?.filter((pack) => [
    ...(pack.transitTrips ?? []),
    ...(pack.networkEdges ?? []),
  ].some(({ serviceClass }) => serviceClass === "ITX_CHEONGCHUN")) ?? [];
  if (packs.length === 0) return null;
  const evidencePath = await resolveBuildInputPath(
    buildSpec.itxTopologyEvidencePath,
    "buildSpec.itxTopologyEvidencePath",
    repositoryRoot,
  );
  const evidenceBytes = await readFile(evidencePath);
  if (sha256HexString(buildSpec.itxTopologyEvidenceSha256, "buildSpec.itxTopologyEvidenceSha256")
    !== sha256(evidenceBytes)) {
    throw new Error("buildSpec.itxTopologyEvidenceSha256 must match tracked evidence bytes");
  }
  const evidence = JSON.parse(evidenceBytes);
  if (Object.hasOwn(evidence, "migration") || Object.hasOwn(evidence, "routeServiceEvidence")) {
    throw new Error("ITX topology migration evidence is forbidden by the current-only datapack contract");
  }
  assertExactKeys(evidence, [
    "schemaVersion", "artifactKind", "serviceId", "sourceIssue", "stationCatalogPackIdentity",
    "sourceArtifact", "topology", "pack",
  ], "ITX topology evidence");
  if (evidence?.artifactKind !== "itx-cheongchun-mobile-topology-evidence"
    || evidence.serviceId !== "ITX_CHEONGCHUN"
    || evidence.sourceIssue !== 2135) {
    throw new Error("buildSpec ITX topology evidence must be the #2135 admission artifact");
  }
  const sourceArtifact = evidence.sourceArtifact;
  if (!sourceArtifact || typeof sourceArtifact !== "object" || Array.isArray(sourceArtifact)) {
    throw new Error("ITX topology evidence must contain its source artifact");
  }
  assertExactKeys(sourceArtifact, [
    "id", "sha256", "completenessEvidenceSha256", "freshUntil", "stationCatalogPackIdentity",
  ], "ITX topology evidence.sourceArtifact");
  requiredString(sourceArtifact.id, "ITX topology evidence.sourceArtifact.id");
  sha256HexString(sourceArtifact.sha256, "ITX topology evidence.sourceArtifact.sha256");
  sha256HexString(
    sourceArtifact.completenessEvidenceSha256,
    "ITX topology evidence.sourceArtifact.completenessEvidenceSha256",
  );
  requiredUtcDateString(sourceArtifact.freshUntil, "ITX topology evidence.sourceArtifact.freshUntil");
  assertExactKeys(evidence.topology, [
    "stationMembershipCount", "servedStationCount", "edgeCount", "directions",
    "connectedComponentCount", "isolatedServedStationCount", "sha256",
    "durationSecondsEmbedded", "fareEmbedded",
  ], "ITX topology evidence.topology");
  assertExactKeys(evidence.pack, [
    "id", "inputSha256", "inputSqliteSha256", "inputByteSize", "outputSha256",
    "outputSqliteSha256", "byteSize", "byteSizeDelta",
  ], "ITX topology evidence.pack");
  const stationCatalogPackIdentity = requiredStationCatalogPackIdentity(
    evidence.stationCatalogPackIdentity,
    "ITX topology evidence.stationCatalogPackIdentity",
  );
  if (!sameStationCatalogPackIdentity(
    stationCatalogPackIdentity,
    requiredStationCatalogPackIdentity(
      sourceArtifact.stationCatalogPackIdentity,
      "ITX topology evidence.sourceArtifact.stationCatalogPackIdentity",
    ),
  )) {
    throw new Error("ITX topology evidence station catalog identity mismatch");
  }
  const topologyInputPackIdentity = requiredTopologyInputPackIdentity({
    id: evidence.pack.id, sha256: evidence.pack.inputSha256,
    sqliteSha256: evidence.pack.inputSqliteSha256, byteSize: evidence.pack.inputByteSize,
  }, "ITX topology evidence input pack identity");
  for (const pack of packs) {
    const edges = (pack.networkEdges ?? [])
      .filter(({ serviceClass }) => serviceClass === "ITX_CHEONGCHUN")
      .map((row) => ({
        id: row.id,
        from_node_id: row.fromNodeId,
        to_node_id: row.toNodeId,
        duration_seconds: row.durationSeconds,
        distance_meters: row.distanceMeters,
        edge_type: row.edgeType,
        service_pattern: row.servicePattern,
        service_class: row.serviceClass,
      }))
      .sort((left, right) => codepointCompare(left.id, right.id));
    if (edges.length === 0) throw new Error("ITX topology evidence has no ITX_CHEONGCHUN edges");
  }
  const pack = evidence.pack;
  if (pack.id !== "capital"
    || !/^[a-f0-9]{64}$/.test(pack.inputSha256 ?? "")
    || !/^[a-f0-9]{64}$/.test(pack.inputSqliteSha256 ?? "")
    || !Number.isSafeInteger(pack.inputByteSize) || pack.inputByteSize <= 0
    || !/^[a-f0-9]{64}$/.test(pack.outputSha256 ?? "")
    || !/^[a-f0-9]{64}$/.test(pack.outputSqliteSha256 ?? "")
    || !Number.isSafeInteger(pack.byteSize) || pack.byteSize <= 0
    || !Number.isSafeInteger(pack.byteSizeDelta)
    || pack.byteSizeDelta !== pack.byteSize - pack.inputByteSize) {
    throw new Error("ITX topology evidence pack identity is invalid");
  }
  return {
    evidence,
    stationCatalogPackIdentity,
    topologyInputPackIdentity,
  };
}
