import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zstdDecompressSync } from "node:zlib";

import {
  buildTransitionFacilityRequirements,
  readBundledStepFreeInputs,
  sortTransitionFacilityRequirements,
  validateTransitionFacilityRequirements,
} from "../build-step-free-path-transitions.mjs";
import { GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL } from "../emit-artifact-components.mjs";
import { assertBundleEdgeProvenanceInvariants } from "./bundle-edge-provenance.mjs";
import { canonicalJson } from "./manifest-validation.mjs";
import {
  SERVER_ROUTE_BUNDLE_MAX_TOTAL_DECOMPRESSED_BYTES,
  bytewise,
} from "./server-route-bundle-artifact-inspector.mjs";

function assertEmbeddedElevatorAndTransitionTables(database, routeEdges) {
  assertEmbeddedTable(database, "station_elevator_path", [
    { name: "path_id", type: "TEXT", notnull: 1, pk: 1 },
    { name: "station_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "line_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "next_station_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "exit_no", type: "TEXT", notnull: 1, pk: 0 },
    { name: "platform_direction", type: "TEXT", notnull: 1, pk: 0 },
    { name: "step", type: "INTEGER", notnull: 1, pk: 2 },
    { name: "detail", type: "TEXT", notnull: 1, pk: 0 },
  ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.station_elevator_path);
  assertEmbeddedTable(database, "station_elevator_path_facility", [
    { name: "path_id", type: "TEXT", notnull: 1, pk: 1 },
    { name: "group_kind", type: "TEXT", notnull: 1, pk: 2 },
    { name: "facility_id", type: "TEXT", notnull: 1, pk: 3 },
  ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.station_elevator_path_facility);
  if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='facilities'").get()) {
    throw new Error("facilities table is missing");
  }
  const orphanPaths = database.prepare(
    "SELECT DISTINCT path_id FROM station_elevator_path_facility WHERE path_id NOT IN (SELECT path_id FROM station_elevator_path) ORDER BY path_id",
  ).all();
  if (orphanPaths.length > 0) {
    throw new Error(`station_elevator_path_facility contains orphan path_id: ${orphanPaths.map((row) => row.path_id).join(", ")}`);
  }
  const orphanFacilities = database.prepare(
    "SELECT DISTINCT facility_id FROM station_elevator_path_facility WHERE facility_id NOT IN (SELECT id FROM facilities) ORDER BY facility_id",
  ).all();
  if (orphanFacilities.length > 0) {
    throw new Error(`station_elevator_path_facility contains orphan facility_id: ${orphanFacilities.map((row) => row.facility_id).join(", ")}`);
  }
  // #827: 무단차 요구 행은 번들 경로·시설 묶음과 route edge의 승강장 노드(#873)로 다시 만든 결과와 정확히 같아야 한다.
  assertEmbeddedTable(database, "transition_facility_requirement", [
    { name: "transition_key", type: "TEXT", notnull: 1, pk: 1 },
    { name: "path_id", type: "TEXT", notnull: 1, pk: 2 },
    { name: "direction_next_station_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "group_kind", type: "TEXT", notnull: 1, pk: 3 },
    { name: "facility_id", type: "TEXT", notnull: 1, pk: 4 },
  ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.transition_facility_requirement);
  const requirements = sortTransitionFacilityRequirements(database.prepare(
    "SELECT transition_key, path_id, direction_next_station_id, group_kind, facility_id FROM transition_facility_requirement",
  ).all());
  if (requirements.length === 0) throw new Error("transition_facility_requirement is empty");
  const stepFreeInputs = readBundledStepFreeInputs(database);
  validateTransitionFacilityRequirements({ ...stepFreeInputs, requirements, routeEdges });
  if (canonicalJson(buildTransitionFacilityRequirements({ ...stepFreeInputs, routeEdges })) !== canonicalJson(requirements)) {
    throw new Error("transition_facility_requirement does not match station elevator path derivation");
  }
  // #837: 승강장 연단 간격 등급 행은 번들 station_lines에 속한 역·노선에만 있어야 한다.
  assertEmbeddedTable(database, "station_platform_gaps", [
    { name: "id", type: "TEXT", notnull: 0, pk: 1 },
    { name: "station_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "line_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "direction", type: "TEXT", notnull: 0, pk: 0 },
    { name: "platform_position", type: "TEXT", notnull: 1, pk: 0 },
    { name: "car_number", type: "INTEGER", notnull: 0, pk: 0 },
    { name: "door_number", type: "INTEGER", notnull: 0, pk: 0 },
    { name: "gap_grade", type: "TEXT", notnull: 1, pk: 0 },
    { name: "height_diff_grade", type: "TEXT", notnull: 1, pk: 0 },
    { name: "curved", type: "INTEGER", notnull: 1, pk: 0 },
    { name: "source_snapshot_id", type: "TEXT", notnull: 1, pk: 0 },
  ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.station_platform_gaps);
  if (database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='station_lines'").get()) {
    const orphanPlatformGaps = database.prepare(
      "SELECT DISTINCT station_id, line_id FROM station_platform_gaps WHERE (station_id, line_id) NOT IN (SELECT station_id, line_id FROM station_lines) ORDER BY station_id, line_id",
    ).all();
    if (orphanPlatformGaps.length > 0) {
      throw new Error(`station_platform_gaps contains orphan station-line: ${orphanPlatformGaps.map((row) => `${row.station_id}/${row.line_id}`).join(", ")}`);
    }
  }
}

async function assertEmbeddedTransferStairAndTopologyInvariants(database, input, temporary) {
  // #925: 환승 계단 근거 행은 route-edge 입력의 역 안 환승 간선만 가리킨다(emit 단계가 topology STEP_FREE 집합과 같음을 검사한다).
  assertEmbeddedTable(database, "transfer_stair_access_evidence", [
    { name: "edge_id", type: "TEXT", notnull: 1, pk: 1 },
    { name: "from_direction_station_id", type: "TEXT", notnull: 1, pk: 2 },
    { name: "to_direction_station_id", type: "TEXT", notnull: 1, pk: 3 },
    { name: "path_sha256", type: "TEXT", notnull: 1, pk: 4 },
    { name: "source_snapshot_id", type: "TEXT", notnull: 1, pk: 0 },
    { name: "duration_basis", type: "TEXT", notnull: 1, pk: 0 },
  ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.transfer_stair_access_evidence);
  const foreignSnapshotIds = database.prepare("SELECT DISTINCT source_snapshot_id FROM transfer_stair_access_evidence WHERE source_snapshot_id <> ? ORDER BY source_snapshot_id")
    .all(input.transferStairSnapshotId).map((row) => row.source_snapshot_id);
  if (foreignSnapshotIds.length > 0) {
    throw new Error(`transfer_stair_access_evidence source_snapshot_id does not match the admitted MOLIT snapshot: ${foreignSnapshotIds.join(", ")}`);
  }
  const inStationTransferEdgeIds = new Set(input.routeEdges
    .filter(({ edgeType }) => edgeType === "IN_STATION_TRANSFER").map(({ edgeId }) => edgeId));
  const evidenceEdgeIds = database.prepare("SELECT DISTINCT edge_id FROM transfer_stair_access_evidence ORDER BY edge_id").all()
    .map((row) => row.edge_id);
  const orphanTransferStairEdges = evidenceEdgeIds.filter((edgeId) => !inStationTransferEdgeIds.has(edgeId));
  if (orphanTransferStairEdges.length > 0) {
    throw new Error(`transfer_stair_access_evidence contains edge_id outside in-station transfer route edges: ${orphanTransferStairEdges.join(", ")}`);
  }
  // #944 F4: topology의 STEP_FREE 역 안 환승 간선 집합은 근거 간선 집합과 정확히 같고, STEP_FREE 간선에는 계단이 없다.
  const { edges: topology, transferRules } = await readEmbeddedTopology(input.topologyPayloadBytes, temporary);
  const stairedStepFree = topology.filter(({ stairAccessState, includesStairs }) => stairAccessState === "STEP_FREE" && includesStairs !== 0)
    .map(({ id }) => id);
  if (stairedStepFree.length > 0) throw new Error(`network_edges STEP_FREE edge includes stairs: ${stairedStepFree.join(", ")}`);
  const stepFreeTransfers = topology.filter(({ edgeType, stairAccessState }) => edgeType === "IN_STATION_TRANSFER" && stairAccessState === "STEP_FREE")
    .map(({ id }) => id).sort(bytewise);
  if (canonicalJson(stepFreeTransfers) !== canonicalJson([...evidenceEdgeIds].sort(bytewise))) {
    throw new Error("transfer_stair_access_evidence does not match network_edges STEP_FREE in-station transfers");
  }
  // #951: 간선 출처·검증 상태 칸은 원천 근거(원천 칸·transfer_rules)와 모순되지 않아야 한다.
  assertBundleEdgeProvenanceInvariants({ edges: topology, transferRules });
}

export async function assertEmbeddedEvidence(input) {
  const temporary = await mkdtemp(path.join(input.outputParent, ".server-route-evidence-inspect-"));
  const sqlitePath = path.join(temporary, "accessibility.sqlite");
  let database;
  try {
    let sqliteBytes;
    try {
      sqliteBytes = zstdDecompressSync(input.accessibilityPayloadBytes, {
        maxOutputLength: SERVER_ROUTE_BUNDLE_MAX_TOTAL_DECOMPRESSED_BYTES,
      });
    } catch {
      throw new Error("embedded accessibility evidence component is not valid Zstd");
    }
    await writeFile(sqlitePath, sqliteBytes, { flag: "wx" });
    database = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
    if (database.prepare("PRAGMA user_version").get().user_version !== 19) {
      throw new Error("embedded accessibility evidence SQLite user_version mismatch");
    }
    if (database.prepare("PRAGMA quick_check").all().some((row) => row.quick_check !== "ok")) {
      throw new Error("embedded accessibility evidence SQLite quick_check failed");
    }
    if (database.prepare("PRAGMA foreign_key_check").all().length !== 0) {
      throw new Error("embedded accessibility evidence foreign key mismatch");
    }
    assertEmbeddedTable(database, "station_line_accessibility_evidence", [
      { name: "materialization_digest", type: "TEXT", notnull: 1, pk: 1 },
      { name: "canonical_json", type: "TEXT", notnull: 1, pk: 0 },
    ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.station_line_accessibility_evidence);
    assertEmbeddedTable(database, "route_accessibility_edge_evidence", [
      { name: "evaluation_digest", type: "TEXT", notnull: 1, pk: 1 },
      { name: "materialization_digest", type: "TEXT", notnull: 1, pk: 0 },
      { name: "canonical_json", type: "TEXT", notnull: 1, pk: 0 },
    ], GENERATED_ACCESSIBILITY_EVIDENCE_TABLE_DDL.route_accessibility_edge_evidence);
    assertEmbeddedElevatorAndTransitionTables(database, input.routeEdges);
    await assertEmbeddedTransferStairAndTopologyInvariants(database, input, temporary);
    const stationRows = database.prepare("SELECT materialization_digest, canonical_json FROM station_line_accessibility_evidence").all();
    if (stationRows.length !== 1
      || stationRows[0].materialization_digest !== input.materialization.materializationDigest
      || stationRows[0].canonical_json !== input.materializationBytes.toString("utf8")) {
      throw new Error("embedded station-line accessibility evidence mismatch");
    }
    const routeRows = database.prepare("SELECT evaluation_digest, materialization_digest, canonical_json FROM route_accessibility_edge_evidence").all();
    if (routeRows.length !== 1
      || routeRows[0].evaluation_digest !== input.evaluation.evaluationDigest
      || routeRows[0].materialization_digest !== input.materialization.materializationDigest
      || routeRows[0].canonical_json !== input.evaluationBytes.toString("utf8")) {
      throw new Error("embedded route-edge evaluation evidence mismatch");
    }
  } finally {
    database?.close();
    await rm(temporary, { recursive: true, force: true });
  }
}

// #944 F4·#951: topology component에서 network_edges의 계단·출처 칸과 transfer_rules를 읽는다. 표가 없으면 실패한다.
async function readEmbeddedTopology(topologyPayloadBytes, temporary) {
  let sqliteBytes;
  try {
    sqliteBytes = zstdDecompressSync(topologyPayloadBytes, {
      maxOutputLength: SERVER_ROUTE_BUNDLE_MAX_TOTAL_DECOMPRESSED_BYTES,
    });
  } catch {
    throw new Error("embedded topology component is not valid Zstd");
  }
  const sqlitePath = path.join(temporary, "topology.sqlite");
  await writeFile(sqlitePath, sqliteBytes, { flag: "wx" });
  const database = new DatabaseSync(sqlitePath, { open: true, readOnly: true });
  try {
    for (const table of ["network_edges", "transfer_rules"]) {
      if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) {
        throw new Error(`embedded topology ${table} is missing`);
      }
    }
    return {
      edges: database.prepare(`SELECT id, edge_type AS edgeType, from_node_id AS fromNodeId, to_node_id AS toNodeId, duration_seconds AS durationSeconds,
          includes_stairs AS includesStairs, stair_access_state AS stairAccessState, source_id AS sourceId, source_snapshot_id AS sourceSnapshotId,
          provider_record_hash AS providerRecordHash, provenance_kind AS provenanceKind, verification_status AS verificationStatus,
          last_verified_at AS lastVerifiedAt, evidence_hash AS evidenceHash
        FROM network_edges ORDER BY id`).all().map((row) => ({ ...row })),
      transferRules: database.prepare(`SELECT id, from_station_id AS fromStationId, from_line_id AS fromLineId, to_station_id AS toStationId,
          to_line_id AS toLineId, transfer_type AS transferType, min_transfer_seconds AS minTransferSeconds, source_id AS sourceId, verification_status AS verificationStatus
        FROM transfer_rules ORDER BY id`).all().map((row) => ({ ...row })),
    };
  } finally {
    database.close();
  }
}

// #925: 환승 계단 근거의 기준 원천은 source inventory가 잠근 MOLIT 환승 이동경로 스냅샷이다.
export function admittedTransferStairSnapshotId(sourceInventory) {
  const matches = (sourceInventory?.sources ?? []).filter(({ id }) => id === "molit-railway-transfer-movement");
  const admission = matches[0]?.rawSnapshotAdmission;
  if (matches.length !== 1 || admission?.status !== "LOCKED" || typeof admission.snapshotId !== "string" || admission.snapshotId === "") {
    throw new Error("source inventory MOLIT transfer snapshot admission is missing");
  }
  return admission.snapshotId;
}

function assertEmbeddedTable(database, table, expected, expectedDdl) {
  const actual = database.prepare(`PRAGMA table_xinfo(${table})`).all().map((column) => ({
    name: column.name,
    type: column.type,
    notnull: column.notnull,
    pk: column.pk,
  }));
  const definition = database.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (canonicalJson(actual) !== canonicalJson(expected) || definition?.sql !== expectedDdl) {
    throw new Error(`embedded ${table} schema mismatch`);
  }
}
