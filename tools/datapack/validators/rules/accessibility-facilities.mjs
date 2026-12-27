import { readFileSync } from "node:fs";
import path from "node:path";

import { hasTable, isNonStepFreePathwayEdge } from "../../lib/validate-datapack-signatures.mjs";

const CAR_DOOR_HINT_FACILITY_TYPES = new Set([
  "STAIR",
  "ELEVATOR",
  "ESCALATOR",
  "TRANSFER",
  "WHEELCHAIR_LIFT",
]);
// 실측·운영 제약 값: 전역 상한 1~10칸·1~4문이며, 노선별 공식 편성 길이(line-consist-lengths.json)가
// 정의된 노선은 해당 노선 maxCars로 더 엄격하게 검증한다.
const CAR_DOOR_HINT_MAX_CAR_NUMBER = 10;
const CAR_DOOR_HINT_MAX_DOOR_NUMBER = 4;

let cachedLineConsistLengths = null;
export function loadLineConsistLengths() {
  if (cachedLineConsistLengths !== null) return cachedLineConsistLengths;
  const raw = JSON.parse(
    readFileSync(path.join(import.meta.dirname, "../../line-consist-lengths.json"), "utf8"),
  );
  if (raw?.schemaVersion !== 1 || raw?.artifactKind !== "line-consist-lengths" || !raw?.lines || typeof raw.lines !== "object") {
    throw new Error("line-consist-lengths.json schema is invalid");
  }
  const map = new Map();
  for (const [lineId, spec] of Object.entries(raw.lines)) {
    if (!Number.isInteger(spec?.maxCars) || spec.maxCars < 1 || spec.maxCars > CAR_DOOR_HINT_MAX_CAR_NUMBER) {
      throw new Error(`line-consist-lengths.json invalid maxCars for ${lineId}`);
    }
    map.set(lineId, spec.maxCars);
  }
  cachedLineConsistLengths = map;
  return map;
}

export function validateStationPathways(database, pack) {
  if (!hasTable(database, "station_pathway_edges")) {
    return;
  }

  const edges = database
    .prepare(
      `
      SELECT spe.id, spe.from_node_id, spe.to_node_id, spe.edge_type, spe.duration_seconds, spe.bidirectional,
             spe.includes_stairs, spe.requires_elevator, spe.requires_escalator, spe.requires_facility_id,
             spe.accessibility_status, spe.provenance_kind, spe.verification_status, spe.legacy_internal_route_edge_id,
             from_node.station_id AS from_station_id, from_node.line_id AS from_line_id,
             to_node.station_id AS to_station_id, to_node.line_id AS to_line_id
      FROM station_pathway_edges spe
      JOIN station_pathway_nodes from_node ON from_node.id = spe.from_node_id
      JOIN station_pathway_nodes to_node ON to_node.id = spe.to_node_id
      ORDER BY spe.id
    `,
    )
    .all();
  const edgesById = new Map(edges.map((edge) => [edge.id, edge]));

  for (const edge of edges) {
    if (edge.duration_seconds < 0) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges duration_seconds must be non-negative: ${edge.id}`);
    }
    if (edge.provenance_kind === "GENERATED" && edge.verification_status === "VERIFIED") {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges generated connector cannot be VERIFIED: ${edge.id}`);
    }
  }

  validateStationPathwayLegacyMappings(database, pack);
  validateStationPathwayFacilities(database, pack);

  for (const rule of database
    .prepare(
      `
      SELECT id, from_station_id, from_line_id, to_station_id, to_line_id,
             min_transfer_seconds, pathway_edge_id, strict_step_free_pathway_edge_id
      FROM transfer_rules
      ORDER BY id
    `,
    )
    .all()) {
    if (rule.min_transfer_seconds < 0) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules min_transfer_seconds must be non-negative: ${rule.id}`);
    }
    const pathwayEdge = rule.pathway_edge_id ? edgesById.get(rule.pathway_edge_id) : null;
    if (rule.pathway_edge_id && !pathwayEdge) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules pathway_edge_id is missing: ${rule.id}`);
    }
    if (pathwayEdge && !pathwayEdgeConnectsTransferRule(pathwayEdge, rule)) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules pathway edge does not match endpoints: ${rule.id}`);
    }
    const strictEdge = rule.strict_step_free_pathway_edge_id
      ? edgesById.get(rule.strict_step_free_pathway_edge_id)
      : null;
    if (rule.strict_step_free_pathway_edge_id && !strictEdge) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules strict_step_free_pathway_edge_id is missing: ${rule.id}`);
    }
    if (strictEdge && !pathwayEdgeConnectsTransferRule(strictEdge, rule)) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules strict step-free edge does not match endpoints: ${rule.id}`);
    }
    if (strictEdge && isNonStepFreePathwayEdge(strictEdge)) {
      throw new Error(`${pack.id}@${pack.version} transfer_rules strict step-free edge is not step-free: ${rule.id}`);
    }
    const strictAccessibilityStatus = String(strictEdge?.accessibility_status ?? "").toUpperCase();
    if (strictEdge && strictAccessibilityStatus !== "AVAILABLE") {
      throw new Error(`${pack.id}@${pack.version} transfer_rules strict step-free edge is unavailable: ${rule.id}`);
    }
  }
}

export function validateStationCarDoorHints(database, pack, { lineConsistLengths = loadLineConsistLengths() } = {}) {
  if (!hasTable(database, "station_car_door_hints")) {
    return;
  }

  const hints = database
    .prepare(
      `
      SELECT id, station_id, line_id, target_facility_type, car_number, door_number
      FROM station_car_door_hints
      ORDER BY id
    `,
    )
    .all();

  const stationLinesByStation = new Map();
  for (const row of database.prepare("SELECT station_id, line_id FROM station_lines").all()) {
    let lines = stationLinesByStation.get(row.station_id);
    if (!lines) {
      lines = new Set();
      stationLinesByStation.set(row.station_id, lines);
    }
    lines.add(row.line_id);
  }

  for (const hint of hints) {
    if (!CAR_DOOR_HINT_FACILITY_TYPES.has(hint.target_facility_type)) {
      throw new Error(
        `${pack.id}@${pack.version} station_car_door_hints target_facility_type is invalid: ${hint.id}`,
      );
    }
    const maxCarsForLine = lineConsistLengths?.get(hint.line_id) ?? CAR_DOOR_HINT_MAX_CAR_NUMBER;
    if (
      !Number.isInteger(hint.car_number) ||
      hint.car_number < 1 ||
      hint.car_number > maxCarsForLine
    ) {
      throw new Error(
        `${pack.id}@${pack.version} station_car_door_hints car_number out of range (${hint.car_number} > ${maxCarsForLine} for ${hint.line_id}): ${hint.id}`,
      );
    }
    if (
      !Number.isInteger(hint.door_number) ||
      hint.door_number < 1 ||
      hint.door_number > CAR_DOOR_HINT_MAX_DOOR_NUMBER
    ) {
      throw new Error(
        `${pack.id}@${pack.version} station_car_door_hints door_number out of range: ${hint.id}`,
      );
    }
    if (!stationLinesByStation.get(hint.station_id)?.has(hint.line_id)) {
      throw new Error(
        `${pack.id}@${pack.version} station_car_door_hints references missing station-line: ${hint.id}`,
      );
    }
  }
}

function pathwayEdgeConnectsTransferRule(edge, rule) {
  const direct =
    edge.from_station_id === rule.from_station_id &&
    edge.from_line_id === rule.from_line_id &&
    edge.to_station_id === rule.to_station_id &&
    edge.to_line_id === rule.to_line_id;
  const reverse =
    edge.bidirectional === 1 &&
    edge.from_station_id === rule.to_station_id &&
    edge.from_line_id === rule.to_line_id &&
    edge.to_station_id === rule.from_station_id &&
    edge.to_line_id === rule.from_line_id;
  return direct || reverse;
}

/**
 * 역별 pathway 그래프의 연결성(BFS 도달 가능성)을 선형 O(V + E)로 검증한다.
 */
export function validateStationPathwayReachability(
  database,
  pack,
  { mode = "error", warnings = null, emitStderr = false } = {},
) {
  if (!["off", "warn", "error"].includes(mode)) {
    throw new Error(`pathwayReachability mode must be off, warn, or error: ${mode}`);
  }
  if (mode === "off" || !hasTable(database, "station_pathway_nodes") || !hasTable(database, "station_pathway_edges")) {
    return { ok: true, issues: [] };
  }
  const nodesByStation = new Map();
  const stationByNode = new Map();
  for (const row of database
    .prepare("SELECT id, station_id FROM station_pathway_nodes ORDER BY station_id, id")
    .all()) {
    stationByNode.set(row.id, row.station_id);
    let list = nodesByStation.get(row.station_id);
    if (!list) {
      list = [];
      nodesByStation.set(row.station_id, list);
    }
    list.push(row.id);
  }
  const adj = new Map();
  const addLink = (a, b) => {
    let list = adj.get(a);
    if (!list) {
      list = [];
      adj.set(a, list);
    }
    list.push(b);
  };
  for (const edge of database
    .prepare("SELECT from_node_id, to_node_id FROM station_pathway_edges ORDER BY id")
    .all()) {
    const fromStation = stationByNode.get(edge.from_node_id);
    const toStation = stationByNode.get(edge.to_node_id);
    if (fromStation && fromStation === toStation) {
      addLink(edge.from_node_id, edge.to_node_id);
      addLink(edge.to_node_id, edge.from_node_id);
    }
  }

  const issues = [];
  for (const [stationId, nodeIds] of nodesByStation) {
    if (nodeIds.length < 2) continue;
    const visited = new Set([nodeIds[0]]);
    const queue = [nodeIds[0]];
    for (let head = 0; head < queue.length; head += 1) {
      const current = queue[head];
      const neighbors = adj.get(current);
      if (!neighbors) continue;
      for (const next of neighbors) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (visited.size < nodeIds.length) {
      const unreachable = nodeIds.filter((id) => !visited.has(id));
      issues.push({
        code: "PATHWAY_STATION_DISCONNECTED",
        stationId,
        unreachableNodeIds: unreachable,
        detail: `${pack.id}@${pack.version} station_pathway_nodes disconnected in station ${stationId}: unreachable=${unreachable.join(", ")}`,
      });
    }
  }

  if (issues.length > 0) {
    if (mode === "error") {
      throw new Error(issues[0].detail);
    }
    for (const issue of issues) {
      warnings?.push(issue);
      if (emitStderr) {
        process.stderr.write(`WARN [${issue.code}] ${issue.detail}\n`);
      }
    }
  }
  return { ok: issues.length === 0, issues };
}

function validateStationPathwayLegacyMappings(database, pack) {
  if (!hasTable(database, "internal_route_edges")) {
    return;
  }
  const rows = database
    .prepare(
      `
      SELECT spe.id, spe.legacy_internal_route_edge_id, spe.edge_type, spe.duration_seconds, spe.distance_meters,
             spe.includes_stairs, spe.requires_elevator, spe.requires_escalator, spe.accessibility_status,
             ire.id AS legacy_id,
             ire.edge_type AS legacy_edge_type, ire.duration_seconds AS legacy_duration_seconds,
             ire.distance_meters AS legacy_distance_meters, ire.includes_stairs AS legacy_includes_stairs,
             ire.requires_elevator AS legacy_requires_elevator, ire.requires_escalator AS legacy_requires_escalator,
             ire.accessibility_status AS legacy_accessibility_status
      FROM station_pathway_edges spe
      LEFT JOIN internal_route_edges ire ON ire.id = spe.legacy_internal_route_edge_id
      WHERE spe.legacy_internal_route_edge_id <> ''
    `,
    )
    .all();
  for (const row of rows) {
    if (row.legacy_id == null) {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges legacy mapping is missing: ${row.id}`);
    }
    for (const [current, legacy] of [
      ["edge_type", "legacy_edge_type"],
      ["duration_seconds", "legacy_duration_seconds"],
      ["distance_meters", "legacy_distance_meters"],
      ["includes_stairs", "legacy_includes_stairs"],
      ["requires_elevator", "legacy_requires_elevator"],
      ["requires_escalator", "legacy_requires_escalator"],
      ["accessibility_status", "legacy_accessibility_status"],
    ]) {
      if (row[current] !== row[legacy]) {
        throw new Error(`${pack.id}@${pack.version} station_pathway_edges legacy mapping mismatch: ${row.id}`);
      }
    }
  }
}

function validateStationPathwayFacilities(database, pack) {
  if (!hasTable(database, "facilities")) {
    return;
  }
  const rows = database
    .prepare(
      `
      SELECT spe.id, spe.accessibility_status, f.status, f.operational_status
      FROM station_pathway_edges spe
      JOIN facilities f ON f.id = spe.requires_facility_id
      WHERE spe.requires_facility_id IS NOT NULL
    `,
    )
    .all();
  for (const row of rows) {
    const facilityAvailable =
      ["NORMAL", "AVAILABLE"].includes(row.status) && ["NORMAL", "AVAILABLE"].includes(row.operational_status);
    if (!facilityAvailable && row.accessibility_status === "AVAILABLE") {
      throw new Error(`${pack.id}@${pack.version} station_pathway_edges unavailable facility cannot be AVAILABLE: ${row.id}`);
    }
  }
}
