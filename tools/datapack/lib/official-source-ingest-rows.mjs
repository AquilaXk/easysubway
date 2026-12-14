import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  optionalInteger,
  optionalRows,
  optionalString,
  productionEvidenceHash,
  productionInteger,
  productionPercentageInteger,
  productionString,
  requiredInteger,
  requiredKnownSource,
  requiredNonNegativeInteger,
  requiredString,
  requiredStringArray,
  sourceDomainEnabled,
  sourceKey,
  sourceSupportsDomain,
} from "./official-source-ingest-common.mjs";

const SUMMARY_RIDE_EDGE_PRODUCTION_POLICY = "fixture-only";
// #1996: 게시 가능한 검증된 상태 3분류. AVAILABLE(실측 가동), UNDER_MAINTENANCE(실측 비가용),
// NO_OFFICIAL_FEED(공식 상태 피드 부재 기록). UNKNOWN만 게시 차단 대상이다.
const verifiedAccessibilityStatuses = ["AVAILABLE", "UNDER_MAINTENANCE", "NO_OFFICIAL_FEED"];
const maintenanceOperationalStatuses = [
  "UNDER_MAINTENANCE",
  "MAINTENANCE",
  "OUT_OF_SERVICE",
  "SUSPENDED",
  "INSPECTION",
  "UNDER_CONSTRUCTION",
];
const strictRouteEligibilityReasons = new Set([
  "FACILITY_NOT_INSTALLED",
  "FACILITY_OPERATION_VERIFIED",
  "FACILITY_PRESENCE_UNKNOWN",
  "NO_OFFICIAL_STATUS_FEED",
  "OPERATION_EVIDENCE_MISSING",
  "OPERATION_STATUS_NOT_AVAILABLE",
  "OPERATION_STATUS_UNKNOWN",
  "STATUS_PROBE_NOT_ROUTE_EVIDENCE",
]);

export function retiredStationIdSet(retiredStationIds) {
  if (!Array.isArray(retiredStationIds)) {
    throw new Error("retiredStationIds must be an array");
  }
  const ids = new Set();
  for (const entry of retiredStationIds) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("retiredStationIds entries must be objects");
    }
    const stationId = requiredString(entry.stationId, "retiredStationIds.stationId");
    requiredString(entry.reason, "retiredStationIds.reason");
    ids.add(stationId);
  }
  return ids;
}

export function stationMappingBySourceKey(stationMappings, allowedSourceIds, retiredStationIds) {
  if (!Array.isArray(stationMappings) || stationMappings.length === 0) {
    throw new Error("stationMappings must be a non-empty array");
  }
  const mappings = new Map();
  for (const mapping of stationMappings) {
    const sourceId = requiredKnownSource(mapping.sourceId, allowedSourceIds, "stationMappings.sourceId");
    const sourceStationCode = requiredString(mapping.sourceStationCode, "stationMappings.sourceStationCode");
    const lineId = requiredString(mapping.lineId, "stationMappings.lineId");
    const stationId = requiredString(mapping.stationId, "stationMappings.stationId");
    const stationLineId = requiredString(mapping.stationLineId, "stationMappings.stationLineId");
    const mappingStatus = mapping.mappingStatus ?? "active";
    if (!["active", "renamed", "merged"].includes(mappingStatus)) {
      throw new Error(`station mapping status is invalid: ${mappingStatus}`);
    }
    if (mappingStatus !== "active" && !hasMappingEvidence(mapping)) {
      throw new Error(`station mapping evidence is required: ${stationId}`);
    }
    if (retiredStationIds.has(stationId)) {
      throw new Error(`station id reuse is forbidden: ${stationId}`);
    }
    if (stationLineId !== `${stationId}:${lineId}`) {
      throw new Error(`stationLineId must equal stationId:lineId: ${stationLineId}`);
    }
    const key = sourceKey({ sourceId, sourceStationCode, lineId });
    if (mappings.has(key)) {
      throw new Error(`duplicate station mapping: ${key}`);
    }
    mappings.set(key, {
      ...mapping,
      sourceId,
      sourceStationCode,
      lineId,
      stationId,
      stationLineId,
      mappingStatus,
    });
  }
  return mappings;
}

function hasMappingEvidence(mapping) {
  return (
    (Array.isArray(mapping.previousNames) && mapping.previousNames.length > 0) ||
    (Array.isArray(mapping.mergedFromStationIds) && mapping.mergedFromStationIds.length > 0) ||
    typeof mapping.evidence === "string" && mapping.evidence.trim() !== ""
  );
}

export function stationLineRows(rows, allowedSourceIds, mappingBySourceKey) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("stationLineRows must be a non-empty array");
  }
  return rows.map((row) => {
    requiredKnownSource(row.sourceId, allowedSourceIds, "stationLineRows.sourceId");
    const key = sourceKey(row);
    const mapping = mappingBySourceKey.get(key);
    if (!mapping) {
      throw new Error(`source mapping missing: ${key}`);
    }
    return { row, mapping };
  });
}

export function normalizedStations(stationRows) {
  const stations = new Map();
  for (const { row, mapping } of stationRows) {
    const station = {
      id: mapping.stationId,
      nameKo: requiredString(row.stationNameKo, "stationLineRows.stationNameKo"),
      nameEn: row.stationNameEn ?? "",
      normalizedName: requiredString(row.normalizedName ?? row.stationNameKo, "stationLineRows.normalizedName"),
      region: row.region ?? "",
      latitude: row.latitude ?? null,
      longitude: row.longitude ?? null,
      dataQualityLevel: row.dataQualityLevel ?? "LEVEL_2",
      dataSourceType: row.dataSourceType ?? "OFFICIAL_FILE",
      sourceId: row.sourceId,
      derivationKind: "OFFICIAL",
      lastVerifiedAt: requiredString(row.lastVerifiedAt, "stationLineRows.lastVerifiedAt"),
    };
    const existing = stations.get(station.id);
    if (existing && existing.nameKo !== station.nameKo) {
      throw new Error(`station mapping conflict: ${station.id}`);
    }
    stations.set(station.id, existing ?? station);
  }
  return [...stations.values()];
}

export function normalizedStationLines(stationRows) {
  const stationLines = new Map();
  for (const { row, mapping } of stationRows) {
    const stationLine = {
      stationId: mapping.stationId,
      lineId: mapping.lineId,
      stationCode: requiredString(row.stationCode ?? row.sourceStationCode, "stationLineRows.stationCode"),
      lineSequence: requiredInteger(row.lineSequence, "stationLineRows.lineSequence"),
      platformInfo: row.platformInfo ?? "",
      sourceId: row.sourceId,
      derivationKind: "OFFICIAL",
      lastVerifiedAt: requiredString(row.lastVerifiedAt, "stationLineRows.lastVerifiedAt"),
    };
    const key = `${stationLine.stationId}:${stationLine.lineId}`;
    const existing = stationLines.get(key);
    if (existing) {
      assertSameStationLine(existing, stationLine, key);
      continue;
    }
    stationLines.set(key, stationLine);
  }
  return [...stationLines.values()];
}

function assertSameStationLine(existing, next, key) {
  for (const field of ["stationCode", "lineSequence", "platformInfo"]) {
    if (existing[field] !== next[field]) {
      throw new Error(`station line mapping conflict: ${key}.${field}`);
    }
  }
}

export function stationAliases(stationMappings, mappingBySourceKey) {
  const aliases = [];
  for (const mapping of stationMappings) {
    const normalized = mappingBySourceKey.get(sourceKey(mapping));
    for (const previousName of mapping.previousNames ?? []) {
      aliases.push({
        stationId: normalized.stationId,
        alias: requiredString(previousName, "stationMappings.previousNames"),
        normalizedAlias: requiredString(previousName, "stationMappings.previousNames"),
      });
    }
  }
  return aliases;
}

export function routeEdges(rows, allowedSourceIds, mappingBySourceKey, isProductionPack) {
  return rows.map((row) => {
    requiredKnownSource(row.sourceId, allowedSourceIds, "routeEdges.sourceId");
    const id = requiredString(row.id, "routeEdges.id");
    return {
      id,
      fromNodeId: nodeIdForEndpoint(row.from, allowedSourceIds, mappingBySourceKey),
      toNodeId: nodeIdForEndpoint(row.to, allowedSourceIds, mappingBySourceKey),
      durationSeconds: row.durationSeconds ?? 0,
      distanceMeters: row.distanceMeters ?? 0,
      edgeType: row.edgeType ?? "RIDE",
      servicePattern: row.servicePattern ?? "LOCAL",
      includesStairs: row.includesStairs === true,
      stairAccessState: row.stairAccessState ?? (row.includesStairs ? "STAIR_ONLY" : "UNKNOWN"),
      accessibilityStatus:
        productionString(row.accessibilityStatus, isProductionPack, "routeEdges.accessibilityStatus") ?? "UNKNOWN",
      reliabilityScore: productionInteger(row.reliabilityScore, isProductionPack, "routeEdges.reliabilityScore") ?? 100,
      sourceId: row.sourceId,
      sourceSnapshotId: productionString(row.sourceSnapshotId, isProductionPack, "routeEdges.sourceSnapshotId"),
      providerRecordHash: productionEvidenceHash(
        row.providerRecordHash,
        isProductionPack,
        id,
        "routeEdges.providerRecordHash",
      ),
      provenanceKind:
        productionString(row.provenanceKind, isProductionPack, "routeEdges.provenanceKind") ?? "OFFICIAL_SOURCE",
      verificationStatus:
        productionString(row.verificationStatus, isProductionPack, "routeEdges.verificationStatus") ?? "VERIFIED",
      facilityId: row.facilityId ?? undefined,
      lastVerifiedAt: requiredString(row.verifiedAt ?? row.lastVerifiedAt, "routeEdges.lastVerifiedAt"),
      evidenceHash: productionEvidenceHash(row.evidenceHash, isProductionPack, id, "routeEdges.evidenceHash"),
    };
  });
}

export function validateProductionRideEdgeAdmission(stationLines, networkEdges, isProductionPack) {
  if (!isProductionPack) {
    return;
  }
  const stationLineByNode = new Map(
    stationLines.map((row) => [
      `${row.stationId}:${row.lineId}`,
      { lineId: row.lineId, lineSequence: row.lineSequence },
    ]),
  );
  for (const edge of networkEdges) {
    if (edge.edgeType !== "RIDE" || String(edge.servicePattern || "LOCAL").toUpperCase() === "EXPRESS") {
      continue;
    }
    const from = stationLineByNode.get(stationLineNodeFromRouteNode(edge.fromNodeId));
    const to = stationLineByNode.get(stationLineNodeFromRouteNode(edge.toNodeId));
    if (!from || !to) {
      continue;
    }
    if (from.lineId !== to.lineId) {
      throw new Error(`production routeEdges RIDE edge must stay on one line: ${edge.id}`);
    }
    if (Math.abs(from.lineSequence - to.lineSequence) !== 1) {
      throw new Error(`production routeEdges LOCAL RIDE edge must connect adjacent station-line sequences: ${edge.id}`);
    }
  }
}

export function validateProductionSummaryRideEdgePolicy(stationLines, networkEdges, policy, isProductionPack) {
  if (!isProductionPack) {
    return;
  }
  const stationLineByNode = new Map(
    stationLines.map((row) => [
      `${row.stationId}:${row.lineId}`,
      { lineId: row.lineId, lineSequence: row.lineSequence },
    ]),
  );
  const nonAdjacentExpressRideEdgeIds = networkEdges
    .filter((edge) =>
      String(edge.edgeType ?? "").toUpperCase() === "RIDE" &&
      String(edge.servicePattern || "LOCAL").toUpperCase() === "EXPRESS"
    )
    .filter((edge) => {
      const from = stationLineByNode.get(stationLineNodeFromRouteNode(edge.fromNodeId));
      const to = stationLineByNode.get(stationLineNodeFromRouteNode(edge.toNodeId));
      return from && to && (from.lineId !== to.lineId || Math.abs(from.lineSequence - to.lineSequence) !== 1);
    })
    .map((edge) => edge.id)
    .sort((left, right) => codepointCompare(left, right));
  if (nonAdjacentExpressRideEdgeIds.length === 0) {
    return;
  }
  if (policy?.summaryRideEdges && policy.summaryRideEdges !== SUMMARY_RIDE_EDGE_PRODUCTION_POLICY) {
    throw new Error(
      `routeGraphTopologyPolicy.summaryRideEdges must be ${SUMMARY_RIDE_EDGE_PRODUCTION_POLICY} for non-adjacent EXPRESS RIDE edges`,
    );
  }
  throw new Error(
    `production routeEdges non-adjacent EXPRESS summary edge is ${SUMMARY_RIDE_EDGE_PRODUCTION_POLICY}: ${nonAdjacentExpressRideEdgeIds.join(", ")}`,
  );
}

function stationLineNodeFromRouteNode(nodeId) {
  const parts = nodeId.split(":");
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : "";
}

export function facilityRows(rows, allowedSourceIds, mappingBySourceKey, isProductionPack) {
  return rows.map((row) => {
    const sourceId = row.sourceId ?? row.station?.sourceId;
    requiredKnownSource(sourceId, allowedSourceIds, "facilityRows.sourceId");
    const id = requiredString(row.id, "facilityRows.id");
    const evidenceHash = productionEvidenceHash(row.evidenceHash, isProductionPack, id, "facilityRows.evidenceHash");
    const providerRecordHash = productionEvidenceHash(
      row.providerRecordHash,
      isProductionPack,
      id,
      "facilityRows.providerRecordHash",
    );
    const stationMapping = mappingForEndpoint(row.station, allowedSourceIds, mappingBySourceKey);
    return {
      id,
      stationId: stationMapping.stationId,
      lineId: stationMapping.lineId,
      exitId: row.exitId ?? null,
      type: requiredString(row.type, "facilityRows.type"),
      name: requiredString(row.name, "facilityRows.name"),
      status: row.status ?? "UNKNOWN",
      floorFrom: row.floorFrom ?? "",
      floorTo: row.floorTo ?? "",
      description: row.description ?? "",
      sourceId,
      sourceSnapshotId: productionString(row.sourceSnapshotId, isProductionPack, "facilityRows.sourceSnapshotId"),
      providerFacilityRef:
        productionString(row.providerFacilityRef, isProductionPack, "facilityRows.providerFacilityRef") ?? id,
      providerRecordHash,
      provenanceKind:
        productionString(row.provenanceKind, isProductionPack, "facilityRows.provenanceKind") ?? "OFFICIAL_SOURCE",
      statusMeaning: productionString(row.statusMeaning, isProductionPack, "facilityRows.statusMeaning"),
      operationalStatus:
        productionString(row.operationalStatus, isProductionPack, "facilityRows.operationalStatus") ?? "UNKNOWN",
      installationStatus:
        productionString(row.installationStatus, isProductionPack, "facilityRows.installationStatus") ?? "UNKNOWN",
      verifiedAt: productionString(row.verifiedAt, isProductionPack, "facilityRows.verifiedAt") ?? row.lastVerifiedAt,
      retrievedAt: productionString(row.retrievedAt, isProductionPack, "facilityRows.retrievedAt"),
      evidenceHash,
      confidence: productionPercentageInteger(row.confidence, isProductionPack, "facilityRows.confidence"),
      derivationKind: "OFFICIAL",
      lastVerifiedAt: productionString(row.verifiedAt, isProductionPack, "facilityRows.verifiedAt") ?? row.lastVerifiedAt,
    };
  });
}

export function stationFacilityEvidenceRows(input, stationRows, facilities, isProductionPack) {
  if (!isProductionPack) {
    return [];
  }
  const includedStationIds = requiredStringArray(
    input.supportedV1Scope?.includedStationIds,
    "supportedV1Scope.includedStationIds",
  );
  const requiredFacilityTypes = requiredStringArray(
    input.supportedV1Scope?.requiredFacilityTypes,
    "supportedV1Scope.requiredFacilityTypes",
  );

  const facilitiesByCoverageKey = new Map();
  const stationLineKeys = new Set(stationRows.map(({ mapping }) => `${mapping.stationId}:${mapping.lineId}`));
  for (const facility of facilities) {
    const key = `${facility.stationId}:${facility.lineId}:${requiredString(facility.type, "facilities.type")}`;
    if (!stationLineKeys.has(`${facility.stationId}:${facility.lineId}`)) {
      throw new Error(`production facility evidence station-line missing: ${key}:${facility.id}`);
    }
    const current = facilitiesByCoverageKey.get(key);
    if (!current || codepointCompare(facility.id, current.id) < 0) {
      facilitiesByCoverageKey.set(key, facility);
    }
  }

  // O(1) (stationId, facilityType) 버킷 인덱싱으로 943역 * 3유형 * 전체 시설 반복 스캔(O(S*T*F)) 제거.
  const facilitiesByStationAndType = new Map();
  for (const facility of facilitiesByCoverageKey.values()) {
    const bucketKey = `${facility.stationId}\u0000${facility.type}`;
    let bucket = facilitiesByStationAndType.get(bucketKey);
    if (!bucket) {
      bucket = [];
      facilitiesByStationAndType.set(bucketKey, bucket);
    }
    bucket.push(facility);
  }
  for (const bucket of facilitiesByStationAndType.values()) {
    if (bucket.length > 1) {
      bucket.sort((left, right) => codepointCompare(left.lineId, right.lineId));
    }
  }

  const sortedStationIds = [...includedStationIds].sort((left, right) => codepointCompare(left, right));
  const sortedFacilityTypes = [...requiredFacilityTypes].sort((left, right) => codepointCompare(left, right));

  const rows = [];
  for (const stationId of sortedStationIds) {
    for (const facilityType of sortedFacilityTypes) {
      const bucket = facilitiesByStationAndType.get(`${stationId}\u0000${facilityType}`);
      if (!bucket) continue;
      for (const facility of bucket) {
        const strictEligibility = facilityStrictRouteEligibility(facility);
        rows.push({
          stationId,
          lineId: facility.lineId,
          facilityType,
          evidenceKind: "EXISTS",
          sourceId: facility.sourceId,
          sourceSnapshotId: facility.sourceSnapshotId,
          providerRecordHash: facility.providerRecordHash,
          evidenceHash: facility.evidenceHash,
          provenanceKind: facility.provenanceKind,
          installationStatus: facility.installationStatus,
          operationalStatus: facility.operationalStatus,
          statusMeaning: facility.statusMeaning,
          confidence: facility.confidence,
          verifiedAt: facility.verifiedAt,
          retrievedAt: facility.retrievedAt,
          strictRouteEligible: strictEligibility.eligible,
          strictRouteEligibleReason: strictEligibility.reason,
        });
      }
    }
  }
  rows.push(...accessibilityStatusEvidenceRows(input, stationLineKeys, isProductionPack));
  return rows;
}

// #1996: ENTRY/EXIT edge의 검증된 상태(UNDER_MAINTENANCE/NO_OFFICIAL_FEED/AVAILABLE) 근거를 남기는
// 실측 상태 증거 행. required facility 물리 존재(EXISTS 커버리지)와 별도로, accessibility 상태 피드의 실측
// 결과(보수중 실측/피드 부재 기록 등)를 station_facility_evidence로 기입한다. required facility 커버리지와
// 충돌하지 않도록 전용 facilityType(ACCESSIBILITY_STATUS_PROBE)을 쓴다.
function accessibilityStatusEvidenceRows(input, stationLineKeys, isProductionPack) {
  const evidenceInput = input.accessibilityStatusEvidence ?? [];
  if (evidenceInput.length === 0) {
    return [];
  }
  return evidenceInput.map((row) => {
    const stationId = requiredString(row.stationId, "accessibilityStatusEvidence.stationId");
    const lineId = requiredString(row.lineId, "accessibilityStatusEvidence.lineId");
    if (!stationLineKeys.has(`${stationId}:${lineId}`)) {
      throw new Error(`accessibilityStatusEvidence station-line missing: ${stationId}:${lineId}`);
    }
    const evidenceKind = requiredString(row.evidenceKind, "accessibilityStatusEvidence.evidenceKind");
    if (!["EXISTS", "NOT_EXISTS", "UNKNOWN"].includes(evidenceKind)) {
      throw new Error(`accessibilityStatusEvidence.evidenceKind is not allowed: ${stationId}:${lineId}:${evidenceKind}`);
    }
    const strictRouteEligibleReason = row.strictRouteEligibleReason
      ?? (evidenceKind === "NOT_EXISTS" ? "NO_OFFICIAL_STATUS_FEED" : "OPERATION_STATUS_NOT_AVAILABLE");
    if (!strictRouteEligibilityReasons.has(strictRouteEligibleReason)) {
      throw new Error(`accessibilityStatusEvidence.strictRouteEligibleReason is not allowed: ${strictRouteEligibleReason}`);
    }
    return {
      stationId,
      lineId,
      facilityType: requiredString(row.facilityType, "accessibilityStatusEvidence.facilityType"),
      evidenceKind,
      sourceId: requiredString(row.sourceId, "accessibilityStatusEvidence.sourceId"),
      sourceSnapshotId: productionString(row.sourceSnapshotId, isProductionPack, "accessibilityStatusEvidence.sourceSnapshotId"),
      providerRecordHash: productionEvidenceHash(
        row.providerRecordHash,
        isProductionPack,
        `${stationId}:${lineId}`,
        "accessibilityStatusEvidence.providerRecordHash",
      ),
      evidenceHash: productionEvidenceHash(
        row.evidenceHash,
        isProductionPack,
        `${stationId}:${lineId}`,
        "accessibilityStatusEvidence.evidenceHash",
      ),
      provenanceKind: productionString(row.provenanceKind, isProductionPack, "accessibilityStatusEvidence.provenanceKind") ?? "OFFICIAL_SOURCE",
      installationStatus: row.installationStatus ?? "UNKNOWN",
      operationalStatus: productionString(row.operationalStatus, isProductionPack, "accessibilityStatusEvidence.operationalStatus") ?? "UNKNOWN",
      statusMeaning: productionString(row.statusMeaning, isProductionPack, "accessibilityStatusEvidence.statusMeaning") ?? "",
      confidence: productionPercentageInteger(row.confidence, isProductionPack, "accessibilityStatusEvidence.confidence"),
      verifiedAt: productionString(row.verifiedAt, isProductionPack, "accessibilityStatusEvidence.verifiedAt") ?? row.lastVerifiedAt,
      retrievedAt: productionString(row.retrievedAt, isProductionPack, "accessibilityStatusEvidence.retrievedAt"),
      // 검증된 비가용/부재 상태는 strict route(보장) 대상이 아니다 — 항상 ineligible.
      strictRouteEligible: false,
      strictRouteEligibleReason,
    };
  });
}

export function facilityStrictRouteEligibility(facility) {
  const operationalStatus = String(facility.operationalStatus ?? "").toUpperCase();
  const statusMeaning = String(facility.statusMeaning ?? "").toUpperCase();
  if (["UNKNOWN", "CHECK_REQUIRED", ""].includes(operationalStatus)) {
    return { eligible: false, reason: "OPERATION_STATUS_UNKNOWN" };
  }
  if (!["NORMAL", "AVAILABLE", "IN_SERVICE", "OPERATING", "OPEN", "ADMIN_VERIFIED"].includes(operationalStatus)) {
    return { eligible: false, reason: "OPERATION_STATUS_NOT_AVAILABLE" };
  }
  if (!["REALTIME_OPERATION", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(statusMeaning)) {
    return { eligible: false, reason: "OPERATION_EVIDENCE_MISSING" };
  }
  return { eligible: true, reason: "FACILITY_OPERATION_VERIFIED" };
}

export function movementPathCandidates(rows, allowedSourceIds, mappingBySourceKey, isProductionPack) {
  return rows.map((row) => {
    requiredKnownSource(row.sourceId, allowedSourceIds, "movementPathCandidates.sourceId");
    const id = requiredString(row.id, "movementPathCandidates.id");
    const stationMapping = mappingForEndpoint(row.station, allowedSourceIds, mappingBySourceKey);
    return {
      id,
      sourceId: requiredString(row.sourceId, "movementPathCandidates.sourceId"),
      sourceSnapshotId: productionString(row.sourceSnapshotId, isProductionPack, "movementPathCandidates.sourceSnapshotId"),
      providerRecordHash: productionEvidenceHash(
        row.providerRecordHash,
        isProductionPack,
        id,
        "movementPathCandidates.providerRecordHash",
      ),
      evidenceHash: productionEvidenceHash(row.evidenceHash, isProductionPack, id, "movementPathCandidates.evidenceHash"),
      stationId: stationMapping.stationId,
      lineId: stationMapping.lineId,
      facilityType: requiredString(row.facilityType, "movementPathCandidates.facilityType"),
      fromLabel: requiredString(row.fromLabel, "movementPathCandidates.fromLabel"),
      toLabel: requiredString(row.toLabel, "movementPathCandidates.toLabel"),
      movementOrder: requiredInteger(row.movementOrder, "movementPathCandidates.movementOrder"),
      instruction: requiredString(row.instruction, "movementPathCandidates.instruction"),
      sourceImageUrl: row.sourceImageUrl ?? "",
      reviewStatus: "PENDING_ADMIN_REVIEW",
    };
  });
}

export function validateProductionAccessibilityCoverageEdges(
  networkEdges,
  selectedSources,
  stationFacilityEvidence,
  movementCandidates,
  isProductionPack,
) {
  if (!isProductionPack) {
    return;
  }
  const sourceById = new Map(selectedSources.map((source) => [source.id, source]));
  const accessibilityFacilityRows = stationFacilityEvidence.filter((row) =>
    sourceSupportsDomain(sourceById.get(row.sourceId), "accessibility_facilities"),
  );
  const strictFacilityStationLines = new Set(
    accessibilityFacilityRows
      .filter((row) => row.strictRouteEligible === true)
      .map((row) => stationLineEvidenceKey(row.stationId, row.lineId)),
  );
  const maintenanceFacilityStationLines = new Set(
    accessibilityFacilityRows
      .filter(
        (row) =>
          row.strictRouteEligible !== true &&
          row.evidenceKind === "EXISTS" &&
          maintenanceOperationalStatuses.includes(String(row.operationalStatus ?? "").toUpperCase()) &&
          ["REALTIME_OPERATION", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(String(row.statusMeaning ?? "").toUpperCase()),
      )
      .map((row) => stationLineEvidenceKey(row.stationId, row.lineId)),
  );
  const noOfficialFeedStationLines = new Set(
    accessibilityFacilityRows
      .filter(
        (row) =>
          row.evidenceKind === "NOT_EXISTS" &&
          String(row.statusMeaning ?? "").toUpperCase() === "FEED_ABSENCE_RECORD" &&
          String(row.operationalStatus ?? "").toUpperCase() === "NOT_COVERED",
      )
      .map((row) => stationLineEvidenceKey(row.stationId, row.lineId)),
  );
  const approvedMovementStationLines = new Set(
    movementCandidates
      .filter((row) => row.reviewStatus === "APPROVED")
      .filter((row) => sourceSupportsDomain(sourceById.get(row.sourceId), "accessibility_facilities"))
      .map((row) => stationLineEvidenceKey(row.stationId, row.lineId)),
  );

  for (const edge of networkEdges) {
    const edgeType = String(edge.edgeType ?? "").toUpperCase();
    if (!["ENTRY", "EXIT"].includes(edgeType)) {
      continue;
    }
    const status = String(edge.accessibilityStatus ?? "").toUpperCase();
    if (!verifiedAccessibilityStatuses.includes(status)) {
      continue;
    }
    if (!sourceSupportsDomain(sourceById.get(edge.sourceId), "accessibility_facilities")) {
      throw new Error(`${status} ENTRY/EXIT edge requires accessibility_facilities source: ${edge.id}`);
    }
    const stationLineKey = accessibilityEdgeStationLineKey(edge, edgeType);
    if (status === "AVAILABLE") {
      if (!strictFacilityStationLines.has(stationLineKey)) {
        throw new Error(
          `AVAILABLE ENTRY/EXIT edge requires strict-eligible operational facility evidence: ${edge.id}:${stationLineKey}`,
        );
      }
      if (!approvedMovementStationLines.has(stationLineKey)) {
        throw new Error(`AVAILABLE ENTRY/EXIT edge requires approved movement pathway: ${edge.id}:${stationLineKey}`);
      }
    } else if (status === "UNDER_MAINTENANCE") {
      if (!maintenanceFacilityStationLines.has(stationLineKey)) {
        throw new Error(
          `UNDER_MAINTENANCE ENTRY/EXIT edge requires field-verified maintenance facility evidence: ${edge.id}:${stationLineKey}`,
        );
      }
    } else if (status === "NO_OFFICIAL_FEED") {
      if (!noOfficialFeedStationLines.has(stationLineKey)) {
        throw new Error(
          `NO_OFFICIAL_FEED ENTRY/EXIT edge requires recorded absence-of-feed evidence: ${edge.id}:${stationLineKey}`,
        );
      }
    }
  }
}

function accessibilityEdgeStationLineKey(edge, edgeType) {
  const stationLineNodeId = edgeType === "ENTRY" ? edge.toNodeId : edge.fromNodeId;
  const [stationId, lineId] = stationLineNodeId.split(":");
  return stationLineEvidenceKey(stationId, lineId);
}

function stationLineEvidenceKey(stationId, lineId) {
  return `${stationId}|${lineId}`;
}

export function routeMapPositionRows(rows, allowedSourceIds, mappingBySourceKey) {
  return rows.map((row) => {
    const sourceId = requiredKnownSource(row.sourceId, allowedSourceIds, "routeMapPositions.sourceId");
    const mapping = mappingForEndpoint(row.station, allowedSourceIds, mappingBySourceKey);
    return {
      stationId: mapping.stationId,
      lineId: mapping.lineId,
      region: requiredString(row.region, "routeMapPositions.region"),
      x: requiredNonNegativeInteger(row.x, "routeMapPositions.x"),
      y: requiredNonNegativeInteger(row.y, "routeMapPositions.y"),
      labelDx: optionalInteger(row.labelDx, "routeMapPositions.labelDx"),
      labelDy: optionalInteger(row.labelDy, "routeMapPositions.labelDy"),
      labelPolygon: row.labelPolygon ?? undefined,
      upPath: optionalString(row.upPath, "routeMapPositions.upPath"),
      downPath: optionalString(row.downPath, "routeMapPositions.downPath"),
      sourceId,
      sourceName: requiredString(row.sourceName, "routeMapPositions.sourceName"),
      sourceUrl: requiredString(row.sourceUrl, "routeMapPositions.sourceUrl"),
      sourceSha256: requiredString(row.sourceSha256, "routeMapPositions.sourceSha256"),
      license: row.license ?? "",
      licenseStatus: requiredString(row.licenseStatus, "routeMapPositions.licenseStatus"),
      commercialUseAllowed: row.commercialUseAllowed === true,
      attributionRequired: row.attributionRequired !== false,
      derivationKind: "OFFICIAL",
      sourceLabel: row.sourceLabel ?? "",
      reviewedAt: requiredString(row.reviewedAt, "routeMapPositions.reviewedAt"),
      updatedAt: requiredString(row.updatedAt, "routeMapPositions.updatedAt"),
    };
  });
}

export function transitScheduleRows(input) {
  return {
    serviceCalendars: optionalRows(input.serviceCalendars, "serviceCalendars"),
    serviceCalendarDates: optionalRows(input.serviceCalendarDates, "serviceCalendarDates"),
    transitRoutes: optionalRows(input.transitRoutes, "transitRoutes"),
    transitTrips: optionalRows(input.transitTrips, "transitTrips"),
    transitStopTimes: optionalRows(input.transitStopTimes, "transitStopTimes"),
    transitFrequencies: optionalRows(input.transitFrequencies, "transitFrequencies"),
    transitFeedInfo: optionalRows(input.transitFeedInfo, "transitFeedInfo"),
  };
}

export function transitScheduleRowsWithProvenance(rows, provenance) {
  return {
    ...rows,
    serviceCalendars: rows.serviceCalendars.map((row) => scheduleRowWithProvenance(row, provenance)),
    serviceCalendarDates: rows.serviceCalendarDates.map((row) => scheduleRowWithProvenance(row, provenance)),
    transitRoutes: rows.transitRoutes.map((row) => scheduleRowWithProvenance(row, provenance)),
    transitTrips: rows.transitTrips.map((row) => scheduleRowWithProvenance(row, provenance)),
    transitStopTimes: rows.transitStopTimes.map((row) => scheduleRowWithProvenance(row, provenance)),
    transitFrequencies: rows.transitFrequencies.map((row) => scheduleRowWithProvenance(row, provenance)),
    transitFeedInfo: rows.transitFeedInfo.map((row) => scheduleRowWithProvenance(row, provenance)),
  };
}

function scheduleRowWithProvenance(row, provenance) {
  return {
    ...row,
    sourceId: provenance.sourceId,
    sourceSnapshotId: provenance.sourceSnapshotId,
    providerRecordHash: provenance.providerRecordHash,
    evidenceHash: provenance.evidenceHash,
    provenanceKind: "OFFICIAL_SOURCE",
    updatedAt: provenance.retrievedAt,
  };
}

export function validateTransitStopTimesFollowLineSequence(stopTimes, stationLines, lines) {
  if (stopTimes.length === 0) {
    return;
  }
  const lineSequences = new Map(stationLines.map((row) => [`${row.stationId}:${row.lineId}`, row.lineSequence]));
  const lineSequenceRanges = lineSequenceRangesByLine(stationLines, lineSequenceWrapAllowedLineIds(lines));
  const byTrip = new Map();

  for (const stopTime of stopTimes) {
    const tripId = requiredString(stopTime.tripId, "transitStopTimes.tripId");
    const stationId = requiredString(stopTime.stationId, "transitStopTimes.stationId");
    const lineId = requiredString(stopTime.lineId, "transitStopTimes.lineId");
    const stationLineKey = `${stationId}:${lineId}`;
    if (!lineSequences.has(stationLineKey)) {
      throw new Error(`transit_stop_times station-line is missing from station_lines: ${tripId}:${stationLineKey}`);
    }
    const rows = byTrip.get(tripId) ?? [];
    rows.push({
      stopSequence: requiredInteger(stopTime.stopSequence, "transitStopTimes.stopSequence"),
      lineSequence: lineSequences.get(stationLineKey),
      lineId,
    });
    byTrip.set(tripId, rows);
  }

  for (const [tripId, rows] of byTrip) {
    rows.sort((left, right) => left.stopSequence - right.stopSequence);
    let direction = 0;
    let wrapped = false;
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      if (previous.lineId !== current.lineId) {
        direction = 0;
        wrapped = false;
        continue;
      }
      const delta = rows[index].lineSequence - rows[index - 1].lineSequence;
      if (delta === 0) {
        throw new Error(`transit_stop_times lineSequence must change between stops: ${tripId}`);
      }
      const stepDirection = Math.sign(delta);
      if (direction === 0 && isLineSequenceBoundaryWrap(previous, current, lineSequenceRanges)) {
        wrapped = true;
        continue;
      }
      if (direction === 0) {
        direction = stepDirection;
        continue;
      }
      if (!wrapped && stepDirection !== direction && isLineSequenceBoundaryWrap(previous, current, lineSequenceRanges)) {
        wrapped = true;
        continue;
      }
      if (stepDirection !== direction) {
        throw new Error(`transit_stop_times stop_sequence must follow station lineSequence order: ${tripId}`);
      }
    }
  }
}

function lineSequenceWrapAllowedLineIds(lines) {
  return new Set(
    lines
      .filter((line) => line.lineSequenceWrapAllowed === true)
      .map((line) => requiredString(line.id, "lines.id")),
  );
}

function lineSequenceRangesByLine(stationLines, wrapAllowedLineIds) {
  const ranges = new Map();
  for (const row of stationLines) {
    const current = ranges.get(row.lineId) ?? {
      min: row.lineSequence,
      max: row.lineSequence,
      count: 0,
      wrapAllowed: wrapAllowedLineIds.has(row.lineId),
    };
    current.min = Math.min(current.min, row.lineSequence);
    current.max = Math.max(current.max, row.lineSequence);
    current.count += 1;
    ranges.set(row.lineId, current);
  }
  return ranges;
}

function isLineSequenceBoundaryWrap(previous, current, ranges) {
  if (previous.lineId !== current.lineId) {
    return false;
  }
  const range = ranges.get(previous.lineId);
  return (
    range?.wrapAllowed === true &&
    range?.count >= 4 &&
    Math.min(previous.lineSequence, current.lineSequence) === range.min &&
    Math.max(previous.lineSequence, current.lineSequence) === range.max
  );
}

export function transitScheduleMinimumTableRows(rows) {
  return Object.fromEntries(
    [
      ["service_calendars", rows.serviceCalendars.length],
      ["service_calendar_dates", rows.serviceCalendarDates.length],
      ["transit_routes", rows.transitRoutes.length],
      ["transit_trips", rows.transitTrips.length],
      ["transit_stop_times", rows.transitStopTimes.length],
      ["transit_frequencies", rows.transitFrequencies.length],
      ["transit_feed_info", rows.transitFeedInfo.length],
    ].filter(([, count]) => count > 0),
  );
}

export function validateProductionScheduleProvenance(provenance, selectedSources, allowedSourceIds) {
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) {
    throw new Error("production transit schedule import requires sourced schedule provenance");
  }
  const sourceId = requiredKnownSource(provenance.sourceId, allowedSourceIds, "scheduleProvenance.sourceId");
  const source = selectedSources.find((entry) => entry.id === sourceId);
  if (!sourceDomainEnabled([source], "schedule_timetable")) {
    throw new Error(`scheduleProvenance source is not a schedule_timetable source: ${sourceId}`);
  }
  if (source.capabilities?.schedule?.productionUseAllowed !== true) {
    throw new Error(`scheduleProvenance source is not admitted for production schedule use: ${sourceId}`);
  }
  if (source.admissionEvidence?.quotaEvidence?.productionUseAllowed !== true) {
    throw new Error(`scheduleProvenance source quota does not allow production schedule use: ${sourceId}`);
  }
  const sourceSnapshotId = requiredString(provenance.sourceSnapshotId, "scheduleProvenance.sourceSnapshotId");
  const admittedSnapshotId = requiredString(
    source.admissionEvidence?.snapshotId,
    `source admission snapshotId: ${sourceId}`,
  );
  const reverifiedFromSnapshotIds = Array.isArray(source.admissionEvidence?.reverifiedFromSnapshotIds)
    ? source.admissionEvidence.reverifiedFromSnapshotIds
    : [];
  if (sourceSnapshotId !== admittedSnapshotId && !reverifiedFromSnapshotIds.includes(sourceSnapshotId)) {
    throw new Error(`scheduleProvenance.sourceSnapshotId must match selected source admission snapshot: ${sourceId}`);
  }
  productionEvidenceHash(provenance.providerRecordHash, true, sourceId, "scheduleProvenance.providerRecordHash");
  productionEvidenceHash(provenance.evidenceHash, true, sourceId, "scheduleProvenance.evidenceHash");
  requiredString(provenance.retrievedAt, "scheduleProvenance.retrievedAt");
  return {
    sourceId,
    sourceSnapshotId,
    providerRecordHash: provenance.providerRecordHash,
    evidenceHash: provenance.evidenceHash,
    retrievedAt: provenance.retrievedAt,
  };
}

function nodeIdForEndpoint(endpoint, allowedSourceIds, mappingBySourceKey) {
  const mapping = mappingForEndpoint(endpoint, allowedSourceIds, mappingBySourceKey);
  if (endpoint.nodeKind === "STATION") {
    return mapping.stationId;
  }
  if (endpoint.nodeKind && endpoint.nodeKind !== "STATION_LINE") {
    throw new Error(`endpoint.nodeKind is invalid: ${endpoint.nodeKind}`);
  }
  const suffix = endpoint.nodeSuffix ? `:${requiredString(endpoint.nodeSuffix, "endpoint.nodeSuffix")}` : "";
  return `${mapping.stationId}:${mapping.lineId}${suffix}`;
}

function mappingForEndpoint(endpoint, allowedSourceIds, mappingBySourceKey) {
  if (!endpoint || typeof endpoint !== "object" || Array.isArray(endpoint)) {
    throw new Error("endpoint must be an object");
  }
  requiredKnownSource(endpoint.sourceId, allowedSourceIds, "endpoint.sourceId");
  const key = sourceKey(endpoint);
  const mapping = mappingBySourceKey.get(key);
  if (!mapping) {
    throw new Error(`source mapping missing: ${key}`);
  }
  return mapping;
}
