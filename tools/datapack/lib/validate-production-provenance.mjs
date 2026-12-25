import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { isNationwideCandidateId } from "../build-current-release-candidate-accessibility-input.mjs";
import { requiredString } from "./manifest-validation.mjs";
import {
  coverageNodeId,
  edgePairKey,
  hasTable,
  isAuthorizedServerRouteCoverageGap,
  isNonStepFreePathwayEdge,
  requiredProductionSha256,
  sourceSupportsCoverageScope,
  sourceSupportsDomain,
  stationLineNodeId,
  timestampSeconds,
} from "./validate-datapack-signatures.mjs";
import {
  isNetworkTransferEdgeType,
  normalizedEdgeType,
  stationLineNodeFromEdgeEndpoint,
} from "./validate-route-graph.mjs";

const facilityEvidenceProvenanceColumns = [
  "source_id",
  "source_snapshot_id",
  "provider_record_hash",
  "evidence_hash",
  "provenance_kind",
  "installation_status",
  "operational_status",
  "status_meaning",
  "confidence",
  "verified_at",
  "retrieved_at",
];
const productionFacilityProvenanceKinds = ["OFFICIAL_SOURCE", "OPERATOR_CONFIRMED", "FIELD_SURVEY"];
const positiveFacilityStatuses = new Set(["NORMAL", "AVAILABLE", "IN_SERVICE", "OPERATING", "OPEN", "ADMIN_VERIFIED"]);
// #1996: 게시 coverage는 "가용 보장"이 아니라 "실측 증거로 검증된 상태의 정직한 기록"이다.
// AVAILABLE(실측 가동), UNDER_MAINTENANCE(실측 비가용: 보수/점검/중지/공사), NO_OFFICIAL_FEED(공식 상태 피드
// 구조적 부재의 명시 기록) 셋은 모두 "검증된 상태"로 게시 가능하다. 증거 없는 UNKNOWN만 게시를 차단한다.
// 단 strict route guarantee(#1394 휠체어 이용 보장)는 AVAILABLE 전용으로 불변이며, UNDER_MAINTENANCE/
// NO_OFFICIAL_FEED edge는 strict_route_eligible=0 이어야 한다.
const verifiedAccessibilityStatuses = new Set(["AVAILABLE", "UNDER_MAINTENANCE", "NO_OFFICIAL_FEED"]);
const coverageRegionIdByStationRegion = new Map([
  ["수도권", "capital"],
  ["부산권", "busan"],
  ["대구권", "daegu"],
  ["광주권", "gwangju"],
  ["대전권", "daejeon"],
]);
const maintenanceOperationalStatuses = new Set([
  "UNDER_MAINTENANCE",
  "MAINTENANCE",
  "OUT_OF_SERVICE",
  "SUSPENDED",
  "INSPECTION",
  "UNDER_CONSTRUCTION",
]);

export function validateProductionNetworkEdgeProvenance(database, pack, serverRouteCoverageEvidence = null, routePresence = null) {
  if (pack.artifactKind !== "production" || !hasTable(database, "network_edges")) {
    return null;
  }
  const requiredColumns = [
    "source_id",
    "source_snapshot_id",
    "provider_record_hash",
    "provenance_kind",
    "verification_status",
    "last_verified_at",
    "evidence_hash",
  ];
  const columns = new Set(database.prepare("PRAGMA table_info(network_edges)").all().map((row) => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) {
      throw new Error(`${pack.id}@${pack.version} network_edges provenance column missing: ${column}`);
    }
  }

  const sourceUpdatedAtById = new Map(
    pack.sourceInventory.map((source) => [
      source.id,
      timestampSeconds(requiredString(source.updatedAt, "sourceInventory.updatedAt")),
    ]),
  );
  const edgeRows = database
    .prepare(`
      SELECT id, from_node_id, to_node_id, edge_type, service_class, service_pattern, duration_seconds,
             distance_meters, stair_access_state, accessibility_status, reliability_score, source_id,
             source_snapshot_id, provider_record_hash, provenance_kind,
             verification_status, last_verified_at, evidence_hash
      FROM network_edges
      ORDER BY id
    `)
    .all();
  const accessibilityEvidence = productionAccessibilityEvidence(database, pack);
  const { coverage, requiredPairs, claimedStationLineRows } = productionVerifiedCoverage(database, edgeRows, accessibilityEvidence);
  const unverifiedAccessibilityCoverageEdges = edgeRows
    .filter(isUnverifiedAccessibilityCoverageEdge)
    .map((edge) => edge.id);

  for (const edge of edgeRows) {
    if (!isExactUnknownNetworkEdgeProvenance(edge)) {
      validateNetworkEdgeBaseProvenance(edge, sourceUpdatedAtById, pack);
    }
    if (isAccessibilityProvenanceCandidate(edge)) {
      validateAccessibilityCoverageEdgeProvenance(edge, sourceUpdatedAtById, pack, accessibilityEvidence);
    }
    if (isPositiveAccessibilityEdge(edge)) {
      validatePositiveEdgeProvenance(edge, sourceUpdatedAtById, pack, accessibilityEvidence);
    }
  }

  // #873 / #866 PR-D: 경로는 승강장(역-노선)에서 시작해 승강장에서 끝난다. 역 단위 ENTRY/EXIT 간선은 coverage 분모가 아니다.
  // 청구 역-노선 존재성은 출시 게이트다. --require-production이 아닌 검증은 이 게이트를 판정하지 않는다(routePresence null).
  if (routePresence !== null) {
    assertClaimedStationLinesHaveRouteEndpoints({
      pack,
      stationLineRows: claimedStationLineRows,
      edgeRows,
    });
  }

  const report = {
    type: "datapack_verified_edge_coverage",
    pack: `${pack.id}@${pack.version}`,
    transfer: coverage.transfer,
    unverifiedAccessibilityCoverageEdges,
    generatedConnectorGapCount: coverage.transfer.missingCount,
  };
  console.log(JSON.stringify(report));

  return productionCoverageError({
    pack,
    coverage,
    requiredPairs,
    edgeRows,
    unverifiedAccessibilityCoverageEdges,
    serverRouteCoverageEvidence,
  });
}

function productionCoverageError({
  pack,
  coverage,
  requiredPairs,
  edgeRows,
  unverifiedAccessibilityCoverageEdges,
  serverRouteCoverageEvidence,
}) {
  if (serverRouteCoverageEvidence?.report && isAuthorizedServerRouteCoverageGap({
    pack,
    report: serverRouteCoverageEvidence.report,
    provenance: serverRouteCoverageEvidence.provenance,
    coverage,
    requiredPairs,
    edgeRows,
    unverifiedAccessibilityCoverageEdges,
  })) {
    serverRouteCoverageEvidence.consumptionCount += 1;
    return null;
  }

  for (const [kind, item] of Object.entries(coverage)) {
    if (item.missingCount > 0) {
      return new Error(
        `${pack.id}@${pack.version} verified ${kind.toUpperCase()} coverage gap: ${item.missingCount}/${item.denominator}`,
      );
    }
  }
  return null;
}

function isExactUnknownNetworkEdgeProvenance(edge) {
  return edge.source_id === ""
    && edge.source_snapshot_id === ""
    && edge.provider_record_hash === ""
    && edge.evidence_hash === ""
    && edge.provenance_kind === "UNKNOWN"
    && edge.verification_status === "UNKNOWN"
    && edge.last_verified_at == null
    && edge.accessibility_status === "UNKNOWN"
    && edge.stair_access_state === "UNKNOWN";
}

function validateNetworkEdgeBaseProvenance(edge, sourceUpdatedAtById, pack) {
  const sourceId = requiredString(edge.source_id, `network_edges.${edge.id}.source_id`);
  if (!sourceUpdatedAtById.has(sourceId)) {
    throw new Error(`${pack.id}@${pack.version} network_edges source_id is not in sourceInventory: ${edge.id}`);
  }
  requiredString(edge.source_snapshot_id, `network_edges.${edge.id}.source_snapshot_id`);
  requiredProductionSha256(edge.provider_record_hash, `network_edges.${edge.id}.provider_record_hash`);
  requiredProductionSha256(edge.evidence_hash, `network_edges.${edge.id}.evidence_hash`);
}

export function validateProductionInternalRouteEdgeProvenance(database, pack) {
  if (pack.artifactKind !== "production" || !hasTable(database, "internal_route_edges")) {
    return;
  }
  const requiredColumns = [
    "source_id",
    "source_snapshot_id",
    "provider_record_hash",
    "provenance_kind",
    "verification_status",
    "last_verified_at",
    "evidence_hash",
  ];
  const columns = new Set(database.prepare("PRAGMA table_info(internal_route_edges)").all().map((row) => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) {
      throw new Error(`${pack.id}@${pack.version} internal_route_edges provenance column missing: ${column}`);
    }
  }

  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  const rows = database
    .prepare(`
      SELECT id, source_id, source_snapshot_id, provider_record_hash,
             provenance_kind, verification_status, last_verified_at, evidence_hash
      FROM internal_route_edges
      ORDER BY id
    `)
    .all();
  for (const row of rows) {
    const sourceId = requiredString(row.source_id, `internal_route_edges.${row.id}.source_id`);
    if (!sourceIds.has(sourceId)) {
      throw new Error(`${pack.id}@${pack.version} internal_route_edges source_id is not in sourceInventory: ${row.id}`);
    }
    requiredString(row.source_snapshot_id, `internal_route_edges.${row.id}.source_snapshot_id`);
    requiredProductionSha256(row.provider_record_hash, `internal_route_edges.${row.id}.provider_record_hash`);
    const provenanceKind = requiredString(row.provenance_kind, `internal_route_edges.${row.id}.provenance_kind`);
    if (!["OFFICIAL_SOURCE", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(provenanceKind)) {
      throw new Error(`${pack.id}@${pack.version} internal_route_edges provenance_kind is not allowed: ${row.id}`);
    }
    const verificationStatus = requiredString(row.verification_status, `internal_route_edges.${row.id}.verification_status`);
    if (verificationStatus !== "VERIFIED") {
      throw new Error(`${pack.id}@${pack.version} internal_route_edges verification_status must be VERIFIED: ${row.id}`);
    }
    if (!Number.isInteger(row.last_verified_at) || row.last_verified_at <= 0) {
      throw new Error(`${pack.id}@${pack.version} internal_route_edges verifiedAt is required: ${row.id}`);
    }
    requiredProductionSha256(row.evidence_hash, `internal_route_edges.${row.id}.evidence_hash`);
  }
}

export function validateProductionStationPathwayEdgeProvenance(database, pack) {
  if (pack.artifactKind !== "production" || !hasTable(database, "station_pathway_edges")) {
    return;
  }
  const requiredColumns = [
    "source_id",
    "source_snapshot_id",
    "provider_record_hash",
    "provenance_kind",
    "verification_status",
    "last_verified_at",
    "evidence_hash",
  ];
  const columns = new Set(database.prepare("PRAGMA table_info(station_pathway_edges)").all().map((row) => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges provenance column missing: ${column}`);
    }
  }

  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  const rows = database
    .prepare(`
      SELECT id, source_id, source_snapshot_id, provider_record_hash,
             provenance_kind, verification_status, last_verified_at, evidence_hash
      FROM station_pathway_edges
      ORDER BY id
    `)
    .all();
  for (const row of rows) {
    const sourceId = requiredString(row.source_id, `station_pathway_edges.${row.id}.source_id`);
    if (!sourceIds.has(sourceId)) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges source_id is not in sourceInventory: ${row.id}`);
    }
    requiredString(row.source_snapshot_id, `station_pathway_edges.${row.id}.source_snapshot_id`);
    requiredProductionSha256(row.provider_record_hash, `station_pathway_edges.${row.id}.provider_record_hash`);
    const provenanceKind = requiredString(row.provenance_kind, `station_pathway_edges.${row.id}.provenance_kind`);
    if (!productionFacilityProvenanceKinds.includes(provenanceKind)) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges provenance_kind is not allowed: ${row.id}`);
    }
    const verificationStatus = requiredString(row.verification_status, `station_pathway_edges.${row.id}.verification_status`);
    if (verificationStatus !== "VERIFIED") {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges verification_status must be VERIFIED: ${row.id}`);
    }
    if (!Number.isInteger(row.last_verified_at) || row.last_verified_at <= 0) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges verifiedAt is required: ${row.id}`);
    }
    requiredProductionSha256(row.evidence_hash, `station_pathway_edges.${row.id}.evidence_hash`);
  }
}

export function validateProductionFacilityProvenance(database, pack) {
  if (pack.artifactKind !== "production" || !hasTable(database, "facilities")) {
    return;
  }
  const requiredColumns = [
    "provider_facility_ref",
    ...facilityEvidenceProvenanceColumns,
  ];
  const columns = new Set(database.prepare("PRAGMA table_info(facilities)").all().map((row) => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) {
      throw new Error(`${pack.id}@${pack.version} facilities provenance column missing: ${column}`);
    }
  }
  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  const rows = database
    .prepare(`
      SELECT id, status, source_id, source_snapshot_id, provider_facility_ref,
             provider_record_hash, provenance_kind,
             verified_at, retrieved_at, evidence_hash, status_meaning,
             operational_status, installation_status, confidence
      FROM facilities
      ORDER BY id
    `)
    .all();
  for (const row of rows) {
    validateProductionFacilityRow(row, sourceIds, pack);
  }
}

function validateProductionFacilityRow(row, sourceIds, pack) {
  validateProductionEvidenceSource(row, sourceIds, pack, "facilities", row.id);
  requiredString(row.provider_facility_ref, `facilities.${row.id}.provider_facility_ref`);
  validateProductionEvidenceHashesAndKind(row, pack, "facilities", row.id);
  const statusMeaning = validateProductionFacilityEvidenceState(row, pack, "facilities", row.id);
  validateProductionFacilityPositiveStatus(row, statusMeaning, pack);
}

function validateProductionEvidenceSource(row, sourceIds, pack, tableName, rowId) {
  const label = `${tableName}.${rowId}`;
  if (!sourceIds.has(requiredString(row.source_id, `${label}.source_id`))) {
    throw new Error(`${pack.id}@${pack.version} ${tableName} source_id is not in sourceInventory: ${rowId}`);
  }
  requiredString(row.source_snapshot_id, `${label}.source_snapshot_id`);
}

function validateProductionEvidenceHashesAndKind(row, pack, tableName, rowId) {
  const label = `${tableName}.${rowId}`;
  requiredProductionSha256(row.provider_record_hash, `${label}.provider_record_hash`);
  requiredProductionSha256(row.evidence_hash, `${label}.evidence_hash`);
  const provenanceKind = requiredString(row.provenance_kind, `${label}.provenance_kind`);
  if (!productionFacilityProvenanceKinds.includes(provenanceKind)) {
    throw new Error(`${pack.id}@${pack.version} ${tableName} provenance_kind is not allowed: ${rowId}`);
  }
}

function validateProductionFacilityEvidenceState(row, pack, tableName, rowId) {
  const label = `${tableName}.${rowId}`;
  const statusMeaning = requiredString(row.status_meaning, `${label}.status_meaning`);
  requiredString(row.operational_status, `${label}.operational_status`);
  requiredString(row.installation_status, `${label}.installation_status`);
  validateProductionFacilityEvidenceConfidence(row.confidence, pack, tableName, rowId);
  validateProductionFacilityEvidenceTimestamps(row, pack, tableName, rowId);
  return statusMeaning;
}

function validateProductionFacilityEvidenceTimestamps(row, pack, tableName, rowId) {
  if (!Number.isInteger(row.verified_at) || row.verified_at <= 0) {
    throw new Error(`${pack.id}@${pack.version} ${tableName} verified_at is required: ${rowId}`);
  }
  if (!Number.isInteger(row.retrieved_at) || row.retrieved_at <= 0) {
    throw new Error(`${pack.id}@${pack.version} ${tableName} retrieved_at is required: ${rowId}`);
  }
}

function validateProductionFacilityEvidenceConfidence(confidence, pack, tableName, rowId) {
  if (!Number.isInteger(confidence) || confidence < 0 || confidence > 100) {
    throw new Error(`${pack.id}@${pack.version} ${tableName} confidence must be between 0 and 100: ${rowId}`);
  }
}

function validateProductionFacilityPositiveStatus(row, statusMeaning, pack) {
  const positiveStatus = [row.status, row.operational_status].some((status) =>
    positiveFacilityStatuses.has(String(status ?? "").toUpperCase()),
  );
  if (positiveStatus && !["REALTIME_OPERATION", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(statusMeaning)) {
    throw new Error(`${pack.id}@${pack.version} facilities positive status requires verified operation evidence: ${row.id}`);
  }
}

export function validateProductionStationFacilityEvidence(database, pack) {
  if (pack.artifactKind !== "production" || !hasTable(database, "station_facility_evidence")) {
    return;
  }
  const requiredColumns = [
    "station_id",
    "line_id",
    "facility_type",
    "evidence_kind",
    ...facilityEvidenceProvenanceColumns,
    "strict_route_eligible",
    "strict_route_eligible_reason",
  ];
  const columns = new Set(database.prepare("PRAGMA table_info(station_facility_evidence)").all().map((row) => row.name));
  for (const column of requiredColumns) {
    if (!columns.has(column)) {
      throw new Error(`${pack.id}@${pack.version} station_facility_evidence provenance column missing: ${column}`);
    }
  }

  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  const rows = database
    .prepare(`
      SELECT station_id, line_id, facility_type, evidence_kind, source_id,
             source_snapshot_id, provider_record_hash, evidence_hash,
             provenance_kind, installation_status, operational_status,
             status_meaning, confidence, verified_at, retrieved_at,
             strict_route_eligible, strict_route_eligible_reason
      FROM station_facility_evidence
      ORDER BY station_id, line_id, facility_type
    `)
    .all();
  for (const row of rows) {
    validateProductionStationFacilityEvidenceRow(row, sourceIds, pack);
  }
}

function validateProductionStationFacilityEvidenceRow(row, sourceIds, pack) {
  const id = `${row.station_id}:${row.line_id}:${row.facility_type}`;
  requiredString(row.station_id, `station_facility_evidence.${id}.station_id`);
  requiredString(row.line_id, `station_facility_evidence.${id}.line_id`);
  requiredString(row.facility_type, `station_facility_evidence.${id}.facility_type`);
  const evidenceKind = requiredString(row.evidence_kind, `station_facility_evidence.${id}.evidence_kind`);
  if (!["EXISTS", "NOT_EXISTS", "UNKNOWN"].includes(evidenceKind)) {
    throw new Error(`${pack.id}@${pack.version} station_facility_evidence evidence_kind is not allowed: ${id}`);
  }
  validateProductionEvidenceSource(row, sourceIds, pack, "station_facility_evidence", id);
  validateProductionEvidenceHashesAndKind(row, pack, "station_facility_evidence", id);
  validateProductionFacilityEvidenceState(row, pack, "station_facility_evidence", id);
  if (row.strict_route_eligible === 1 && evidenceKind !== "EXISTS") {
    throw new Error(`${pack.id}@${pack.version} station_facility_evidence strict route eligibility requires EXISTS: ${id}`);
  }
  if (row.strict_route_eligible === 1) {
    requiredString(row.strict_route_eligible_reason, `station_facility_evidence.${id}.strict_route_eligible_reason`);
    validateStrictRouteEligibleFacilityEvidence(row, pack, id);
  }
}

function validateStrictRouteEligibleFacilityEvidence(row, pack, id) {
  const operationalStatus = String(row.operational_status ?? "").toUpperCase();
  const statusMeaning = String(row.status_meaning ?? "").toUpperCase();
  if (!["NORMAL", "AVAILABLE", "IN_SERVICE", "OPERATING", "OPEN", "ADMIN_VERIFIED"].includes(operationalStatus)) {
    throw new Error(`${pack.id}@${pack.version} station_facility_evidence strict route eligibility requires available operation status: ${id}`);
  }
  if (!["REALTIME_OPERATION", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(statusMeaning)) {
    throw new Error(`${pack.id}@${pack.version} station_facility_evidence strict route eligibility requires verified operation evidence: ${id}`);
  }
}

function validateAccessibilityCoverageEdgeProvenance(edge, sourceUpdatedAtById, pack, accessibilityEvidence) {
  const sourceId = requiredString(edge.source_id, `network_edges.${edge.id}.source_id`);
  const sourceUpdatedAt = sourceUpdatedAtById.get(sourceId);
  if (sourceUpdatedAt === undefined) {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge source_id is not in sourceInventory: ${edge.id}`);
  }
  const provenanceKind = requiredString(edge.provenance_kind, `network_edges.${edge.id}.provenance_kind`);
  if (!["OFFICIAL_SOURCE", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(provenanceKind)) {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge provenance_kind is not allowed: ${edge.id}`);
  }
  const verificationStatus = requiredString(edge.verification_status, `network_edges.${edge.id}.verification_status`);
  if (verificationStatus !== "VERIFIED") {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge verification_status must be VERIFIED: ${edge.id}`);
  }
  if (!Number.isInteger(edge.last_verified_at) || edge.last_verified_at <= 0) {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge verifiedAt is required: ${edge.id}`);
  }
  if (edge.last_verified_at < sourceUpdatedAt) {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge verifiedAt is older than source evidence: ${edge.id}`);
  }
  if (!Number.isInteger(edge.reliability_score) || edge.reliability_score < 80) {
    throw new Error(`${pack.id}@${pack.version} network_edges accessibility edge reliability_score is below 80: ${edge.id}`);
  }
  validateVerifiedAccessEdgeEvidence(edge, accessibilityEvidence, pack);
}

function validatePositiveEdgeProvenance(edge, sourceUpdatedAtById, pack, accessibilityEvidence) {
  validateAccessibilityCoverageEdgeProvenance(edge, sourceUpdatedAtById, pack, accessibilityEvidence);
}

function productionVerifiedCoverage(database, edgeRows, accessibilityEvidence) {
  const accessibilityScopes = accessibilityCoverageScopes(database, accessibilityEvidence.sourceById);
  const stationLineRows = database
    .prepare(`
      SELECT sl.station_id, sl.line_id, l.operator_id, s.region
      FROM station_lines sl
      JOIN lines l ON l.id = sl.line_id
      JOIN stations s ON s.id = sl.station_id
      ORDER BY sl.station_id, sl.line_id
    `)
    .all();
  const claimedStationLineRows = accessibilityScopes === null
    ? stationLineRows
    : stationLineRows.filter((row) => accessibilityScopes.has(
      accessibilityCoverageScopeKey(stationRegionId(row.region), row.operator_id),
    ));
  const requiredPairs = requiredAccessibilityCoveragePairs(claimedStationLineRows);
  const verifiedPairs = verifiedAccessibilityCoveragePairs(edgeRows, accessibilityEvidence);

  return {
    coverage: {
      transfer: coverageItem(requiredPairs.transfer, verifiedPairs.transfer),
    },
    requiredPairs,
    claimedStationLineRows,
  };
}

// #873 / #866 PR-D: 출시 게이트 활성화 및 전국 후보 시간표 게이트(#900, #1262) 판정.
// - --require-production이면 출시 게이트를 켜고, provenance 후보 id가 전국 후보이면 nationwide를 켠다.
// - --require-production이 아니면 출시 게이트를 판정하지 않는다(null).
export function resolveRoutePresenceScope({ requireProduction, provenance }) {
  if (!requireProduction) return null;
  return { nationwide: Boolean(provenance && isNationwideCandidateId(provenance.candidateId)) };
}

// #873 리뷰 F1 / #866 PR-D: 경로는 승강장(역-노선)에서 시작해 승강장에서 끝난다. 청구 범위의 모든 역-노선은
// 경로 간선(RIDE·환승) 끝점(승강장 노드)으로 존재해야 하며, ENTRY/EXIT로만 존재하는 역-노선은 팩과 무관하게 거부한다.
// authority로 인정할 수 있는 coverage gap이 아니므로 인정 경로 전에 명시적으로 실패한다.
export function assertClaimedStationLinesHaveRouteEndpoints({ pack, stationLineRows, edgeRows }) {
  const endpointNodes = new Set();
  for (const edge of edgeRows) {
    const edgeType = normalizedEdgeType(edge.edge_type);
    if (edgeType !== "RIDE" && !isNetworkTransferEdgeType(edgeType)) continue;
    for (const nodeId of [edge.from_node_id, edge.to_node_id]) {
      const node = stationLineNodeFromEdgeEndpoint(nodeId, edge);
      if (node !== null) endpointNodes.add(node);
    }
  }
  const missing = [...new Set(stationLineRows.map((row) => stationLineNodeId(row.station_id, row.line_id)))]
    .filter((node) => !endpointNodes.has(node))
    .sort(codepointCompare);
  if (missing.length > 0) {
    throw new Error(
      `${pack.id}@${pack.version} claimed station-line has no route edge endpoint: ${missing.length} (${missing.slice(0, 20).join(", ")}${missing.length > 20 ? ", ..." : ""})`,
    );
  }
}

function accessibilityCoverageScopes(database, sourceById) {
  const row = database.prepare(
    "SELECT value FROM catalog_metadata WHERE key = 'productionCoverageEvidence'",
  ).get();
  if (!row) return null;
  let entries;
  try {
    entries = JSON.parse(row.value);
  } catch {
    throw new Error("productionCoverageEvidence metadata must be valid JSON");
  }
  if (!Array.isArray(entries)) throw new Error("productionCoverageEvidence metadata must be an array");
  const scopes = new Set();
  const hasAccessibilitySource = [...sourceById.values()]
    .some((source) => sourceSupportsDomain(source, "accessibility_facilities"));
  for (const entry of entries) {
    if (entry?.sourceDomain !== "accessibility_facilities") continue;
    if (typeof entry.regionId !== "string" || !entry.regionId
      || typeof entry.operatorId !== "string" || !entry.operatorId
      || !Array.isArray(entry.sourceIds) || entry.sourceIds.length === 0
      || entry.sourceIds.some((sourceId) => !sourceSupportsCoverageScope(
        sourceById.get(sourceId), entry.regionId, entry.operatorId, "accessibility_facilities",
      ))) {
      throw new Error("productionCoverageEvidence accessibility scope is invalid");
    }
    scopes.add(accessibilityCoverageScopeKey(entry.regionId, entry.operatorId));
  }
  if (hasAccessibilitySource && scopes.size === 0) {
    throw new Error("productionCoverageEvidence accessibility scope is missing");
  }
  return scopes;
}

function stationRegionId(region) {
  const regionId = coverageRegionIdByStationRegion.get(String(region ?? "").normalize("NFKC"));
  if (!regionId) throw new Error(`station region is not mapped to a coverage region: ${region}`);
  return regionId;
}

function accessibilityCoverageScopeKey(regionId, operatorId) {
  return `${regionId}\0${operatorId}`;
}

// #873: 필수 쌍은 같은 역의 다른 노선 사이 환승(TRANSFER)뿐이다. 역 단위 ENTRY/EXIT 쌍은 요구하지 않는다.
function requiredAccessibilityCoveragePairs(stationLineRows) {
  const requiredTransferPairs = new Set();
  const lineNodesByStation = new Map();
  for (const row of stationLineRows) {
    const nodeId = stationLineNodeId(row.station_id, row.line_id);
    const stationNodes = lineNodesByStation.get(row.station_id) ?? [];
    stationNodes.push(nodeId);
    lineNodesByStation.set(row.station_id, stationNodes);
  }
  for (const stationNodes of lineNodesByStation.values()) {
    for (const fromNode of stationNodes) {
      for (const toNode of stationNodes) {
        if (fromNode !== toNode) {
          requiredTransferPairs.add(edgePairKey(fromNode, toNode));
        }
      }
    }
  }
  return { transfer: requiredTransferPairs };
}

function verifiedAccessibilityCoveragePairs(edgeRows, accessibilityEvidence) {
  const verifiedTransferPairs = new Set();
  for (const edge of edgeRows) {
    if (!isVerifiedAccessibilityCoverageEdge(edge, accessibilityEvidence)) {
      continue;
    }
    const edgeType = normalizedEdgeType(edge.edge_type);
    if (isNetworkTransferEdgeType(edgeType)) {
      const fromNodeId = coverageNodeId(edge.from_node_id);
      const toNodeId = coverageNodeId(edge.to_node_id);
      verifiedTransferPairs.add(edgePairKey(fromNodeId, toNodeId));
      verifiedTransferPairs.add(edgePairKey(toNodeId, fromNodeId));
    }
  }
  return { transfer: verifiedTransferPairs };
}

function coverageItem(requiredPairs, verifiedPairs) {
  const missing = [...requiredPairs].filter((pair) => !verifiedPairs.has(pair));
  return {
    denominator: requiredPairs.size,
    verified: requiredPairs.size - missing.length,
    missingCount: missing.length,
    ratio: requiredPairs.size === 0 ? 1 : Number(((requiredPairs.size - missing.length) / requiredPairs.size).toFixed(4)),
  };
}

function isPositiveAccessibilityEdge(edge) {
  return (
    String(edge.stair_access_state ?? "").toUpperCase() === "STEP_FREE" &&
    String(edge.accessibility_status ?? "").toUpperCase() === "AVAILABLE"
  );
}

function isAccessibilityCoverageEdgeType(edge) {
  const edgeType = normalizedEdgeType(edge.edge_type);
  return (
    (edgeType === "ENTRY" || edgeType === "EXIT" || isNetworkTransferEdgeType(edgeType)) &&
    String(edge.stair_access_state ?? "").toUpperCase() === "STEP_FREE"
  );
}

function isAccessibilityCoverageCandidate(edge) {
  return (
    isAccessibilityCoverageEdgeType(edge) &&
    verifiedAccessibilityStatuses.has(String(edge.accessibility_status ?? "").toUpperCase())
  );
}

function isAccessibilityProvenanceCandidate(edge) {
  // 검증된 상태 3분류(AVAILABLE/UNDER_MAINTENANCE/NO_OFFICIAL_FEED) edge는 provenance 요건을 강제한다.
  return isAccessibilityCoverageCandidate(edge);
}

function isUnverifiedAccessibilityCoverageEdge(edge) {
  // 게시 차단 대상은 오직 미검증(증거 없는 UNKNOWN)이다.
  return (
    isAccessibilityCoverageEdgeType(edge) &&
    !verifiedAccessibilityStatuses.has(String(edge.accessibility_status ?? "").toUpperCase())
  );
}

function isVerifiedAccessibilityCoverageEdge(edge, accessibilityEvidence) {
  return (
    isAccessibilityCoverageCandidate(edge) &&
    edge.source_id &&
    edge.provenance_kind &&
    edge.verification_status === "VERIFIED" &&
    Number.isInteger(edge.last_verified_at) &&
    edge.last_verified_at > 0 &&
    Number.isInteger(edge.reliability_score) &&
    edge.reliability_score >= 80 &&
    hasVerifiedAccessEdgeEvidence(edge, accessibilityEvidence)
  );
}

function productionAccessibilityEvidence(database, pack) {
  const sourceById = new Map(pack.sourceInventory.map((source) => [source.id, source]));
  const strictFacilityStationLines = new Set();
  const maintenanceFacilityStationLines = new Set();
  const noOfficialFeedStationLines = new Set();
  if (hasTable(database, "station_facility_evidence")) {
    const rows = database
      .prepare(`
        SELECT station_id, line_id, source_id, evidence_kind, operational_status,
               status_meaning, strict_route_eligible
        FROM station_facility_evidence
        ORDER BY station_id, line_id, facility_type
      `)
      .all();
    for (const row of rows) {
      const operationalStatus = String(row.operational_status ?? "").toUpperCase();
      const statusMeaning = String(row.status_meaning ?? "").toUpperCase();
      const accessibilitySource = sourceSupportsDomain(sourceById.get(row.source_id), "accessibility_facilities");
      if (
        row.strict_route_eligible === 1 &&
        row.evidence_kind === "EXISTS" &&
        positiveFacilityStatuses.has(operationalStatus) &&
        accessibilitySource
      ) {
        strictFacilityStationLines.add(stationLineEvidenceKey(row.station_id, row.line_id));
      }
      // UNDER_MAINTENANCE edge 증거: 실측 비가용 상태(보수/점검/중지/공사)가 실시간·현장 조사로 확인된 시설 증거.
      // strict_route_eligible=0 이어야 하며 movement pathway 가용 증거는 요구하지 않는다.
      if (
        row.evidence_kind === "EXISTS" &&
        row.strict_route_eligible !== 1 &&
        maintenanceOperationalStatuses.has(operationalStatus) &&
        ["REALTIME_OPERATION", "OPERATOR_CONFIRMED", "FIELD_SURVEY"].includes(statusMeaning) &&
        accessibilitySource
      ) {
        maintenanceFacilityStationLines.add(stationLineEvidenceKey(row.station_id, row.line_id));
      }
      // NO_OFFICIAL_FEED edge 증거: 해당 station-line을 공식 상태 피드가 구조적으로 커버하지 않음을 명시 기록한
      // 부재 증거(evidence_kind=NOT_EXISTS). 실측 근거는 "이 API가 그 구간을 커버하지 않는다"는 기록이다.
      // statusMeaning=FEED_ABSENCE_RECORD + operationalStatus=NOT_COVERED를 강제해 임의 NOT_EXISTS(예: 시설
      // 물리 부재)가 피드 부재 커버리지를 채우지 못하게 한다(UNDER_MAINTENANCE 분기의 statusMeaning 강제와 대칭).
      if (
        row.evidence_kind === "NOT_EXISTS" &&
        statusMeaning === "FEED_ABSENCE_RECORD" &&
        operationalStatus === "NOT_COVERED" &&
        accessibilitySource
      ) {
        noOfficialFeedStationLines.add(stationLineEvidenceKey(row.station_id, row.line_id));
      }
    }
  }
  const approvedMovementPathways = approvedMovementPathwayStationLines(database, sourceById);
  return {
    sourceById,
    strictFacilityStationLines,
    maintenanceFacilityStationLines,
    noOfficialFeedStationLines,
    ...approvedMovementPathways,
  };
}

function approvedMovementPathwayStationLines(database, sourceById) {
  const approvedEntryMovementStationLines = new Set();
  const approvedExitMovementStationLines = new Set();
  if (!hasTable(database, "station_pathway_nodes") || !hasTable(database, "station_pathway_edges")) {
    return { approvedEntryMovementStationLines, approvedExitMovementStationLines };
  }

  const nodes = database
    .prepare(`
      SELECT id, station_id, line_id, node_type
      FROM station_pathway_nodes
      ORDER BY id
    `)
    .all();
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const adjacency = new Map(nodes.map((node) => [node.id, new Set()]));
  const pathwayEdges = database
    .prepare(`
      SELECT from_node_id, to_node_id, edge_type, bidirectional, includes_stairs, requires_escalator,
             accessibility_status, reliability_score, source_id, provenance_kind,
             verification_status, last_verified_at
      FROM station_pathway_edges
      ORDER BY id
    `)
    .all();
  for (const edge of pathwayEdges) {
    const fromNode = nodeById.get(edge.from_node_id);
    const toNode = nodeById.get(edge.to_node_id);
    if (
      !fromNode ||
      !toNode ||
      fromNode.station_id !== toNode.station_id ||
      isNonStepFreePathwayEdge(edge) ||
      String(edge.accessibility_status ?? "").toUpperCase() !== "AVAILABLE" ||
      !Number.isInteger(edge.reliability_score) ||
      edge.reliability_score < 80 ||
      !productionFacilityProvenanceKinds.includes(edge.provenance_kind) ||
      edge.verification_status !== "VERIFIED" ||
      !Number.isInteger(edge.last_verified_at) ||
      edge.last_verified_at <= 0 ||
      !sourceSupportsDomain(sourceById.get(edge.source_id), "accessibility_facilities")
    ) {
      continue;
    }
    adjacency.get(fromNode.id).add(toNode.id);
    if (edge.bidirectional === 1) {
      adjacency.get(toNode.id).add(fromNode.id);
    }
  }

  const nodesByStation = new Map();
  const platformGroups = new Map();
  for (const node of nodes) {
    let stationNodes = nodesByStation.get(node.station_id);
    if (!stationNodes) {
      stationNodes = [];
      nodesByStation.set(node.station_id, stationNodes);
    }
    stationNodes.push(node);
    if (String(node.node_type ?? "").toUpperCase() !== "PLATFORM" || !node.line_id) {
      continue;
    }
    const key = stationLineEvidenceKey(node.station_id, node.line_id);
    const group = platformGroups.get(key) ?? [];
    group.push(node.id);
    platformGroups.set(key, group);
  }
  for (const [stationLineKey, platformNodeIds] of platformGroups) {
    const [stationId, lineId] = stationLineKey.split("|");
    const stationNodes = nodesByStation.get(stationId) ?? [];
    const allowedNodeIds = new Set();
    const surfaceNodeIds = [];
    for (const node of stationNodes) {
      if (!node.line_id || node.line_id === lineId) {
        allowedNodeIds.add(node.id);
        const nodeType = String(node.node_type ?? "").toUpperCase();
        if (nodeType === "ENTRANCE" || nodeType === "EXIT") {
          surfaceNodeIds.push(node.id);
        }
      }
    }
    if (pathwayReachable(surfaceNodeIds, new Set(platformNodeIds), adjacency, allowedNodeIds)) {
      approvedEntryMovementStationLines.add(stationLineKey);
    }
    if (pathwayReachable(platformNodeIds, new Set(surfaceNodeIds), adjacency, allowedNodeIds)) {
      approvedExitMovementStationLines.add(stationLineKey);
    }
  }

  return { approvedEntryMovementStationLines, approvedExitMovementStationLines };
}

function pathwayReachable(startNodeIds, targetNodeIds, adjacency, allowedNodeIds) {
  const queue = [...startNodeIds];
  const visited = new Set(queue);
  for (let head = 0; head < queue.length; head += 1) {
    const nodeId = queue[head];
    if (targetNodeIds.has(nodeId)) {
      return true;
    }
    for (const nextNodeId of adjacency.get(nodeId) ?? []) {
      if (allowedNodeIds.has(nextNodeId) && !visited.has(nextNodeId)) {
        visited.add(nextNodeId);
        queue.push(nextNodeId);
      }
    }
  }
  return false;
}

function validateVerifiedAccessEdgeEvidence(edge, accessibilityEvidence, pack) {
  const edgeType = normalizedEdgeType(edge.edge_type);
  if (!["ENTRY", "EXIT"].includes(edgeType)) {
    return;
  }
  const status = String(edge.accessibility_status ?? "").toUpperCase();
  if (!sourceSupportsDomain(accessibilityEvidence.sourceById.get(edge.source_id), "accessibility_facilities")) {
    throw new Error(`${pack.id}@${pack.version} ${status} ENTRY/EXIT edge requires accessibility_facilities source: ${edge.id}`);
  }
  const stationLineKey = accessibilityEdgeStationLineKey(edge, edgeType);
  if (status === "AVAILABLE") {
    if (!accessibilityEvidence.strictFacilityStationLines.has(stationLineKey)) {
      throw new Error(
        `${pack.id}@${pack.version} AVAILABLE ENTRY/EXIT edge requires strict-eligible operational facility evidence: ${edge.id}:${stationLineKey}`,
      );
    }
    const approvedMovementStationLines =
      edgeType === "ENTRY"
        ? accessibilityEvidence.approvedEntryMovementStationLines
        : accessibilityEvidence.approvedExitMovementStationLines;
    if (!approvedMovementStationLines.has(stationLineKey)) {
      throw new Error(
        `${pack.id}@${pack.version} AVAILABLE ENTRY/EXIT edge requires approved movement pathway: ${edge.id}:${stationLineKey}`,
      );
    }
    return;
  }
  if (status === "UNDER_MAINTENANCE") {
    if (!accessibilityEvidence.maintenanceFacilityStationLines.has(stationLineKey)) {
      throw new Error(
        `${pack.id}@${pack.version} UNDER_MAINTENANCE ENTRY/EXIT edge requires field-verified maintenance facility evidence: ${edge.id}:${stationLineKey}`,
      );
    }
    return;
  }
  if (status === "NO_OFFICIAL_FEED") {
    if (!accessibilityEvidence.noOfficialFeedStationLines.has(stationLineKey)) {
      throw new Error(
        `${pack.id}@${pack.version} NO_OFFICIAL_FEED ENTRY/EXIT edge requires recorded absence-of-feed evidence: ${edge.id}:${stationLineKey}`,
      );
    }
    return;
  }
  throw new Error(`${pack.id}@${pack.version} ENTRY/EXIT edge accessibility_status is not a verified status: ${edge.id}:${status}`);
}

function hasVerifiedAccessEdgeEvidence(edge, accessibilityEvidence) {
  const edgeType = normalizedEdgeType(edge.edge_type);
  if (!["ENTRY", "EXIT"].includes(edgeType)) {
    return true;
  }
  const status = String(edge.accessibility_status ?? "").toUpperCase();
  if (!sourceSupportsDomain(accessibilityEvidence.sourceById.get(edge.source_id), "accessibility_facilities")) {
    return false;
  }
  const stationLineKey = accessibilityEdgeStationLineKey(edge, edgeType);
  if (status === "AVAILABLE") {
    const approvedMovementStationLines =
      edgeType === "ENTRY"
        ? accessibilityEvidence.approvedEntryMovementStationLines
        : accessibilityEvidence.approvedExitMovementStationLines;
    return (
      accessibilityEvidence.strictFacilityStationLines.has(stationLineKey) &&
      approvedMovementStationLines.has(stationLineKey)
    );
  }
  if (status === "UNDER_MAINTENANCE") {
    return accessibilityEvidence.maintenanceFacilityStationLines.has(stationLineKey);
  }
  if (status === "NO_OFFICIAL_FEED") {
    return accessibilityEvidence.noOfficialFeedStationLines.has(stationLineKey);
  }
  return false;
}

function accessibilityEdgeStationLineKey(edge, edgeType) {
  const stationLineNodeId = edgeType === "ENTRY" ? edge.to_node_id : edge.from_node_id;
  const [stationId, lineId] = stationLineNodeId.split(":");
  return stationLineEvidenceKey(stationId, lineId);
}

function stationLineEvidenceKey(stationId, lineId) {
  return `${stationId}|${lineId}`;
}
