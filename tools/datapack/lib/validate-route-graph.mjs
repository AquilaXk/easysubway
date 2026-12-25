import { requiredRepresentativeRoutePatterns } from "./manifest-validation.mjs";
import {
  edgePairKey,
  hasTable,
  sourceSupportsDomain,
  stationLineNodeId,
} from "./validate-datapack-signatures.mjs";

export function validateRepresentativeRouteRegressions(database, pack) {
  if (!hasTable(database, "stations") || !hasTable(database, "station_lines") || !hasTable(database, "network_edges")) {
    return;
  }
  const routes = pack.representativeRouteRegressions;
  const requiredPatterns =
    !pack.routeRegressionScope && Array.isArray(routes) && routes.length === 0
      ? new Set()
      : requiredRepresentativeRoutePatterns(pack.routeRegressionScope);
  const seenPatterns = new Set(routes.map((route) => route.pattern));
  for (const pattern of requiredPatterns) {
    if (!seenPatterns.has(pattern)) {
      throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions missing required pattern: ${pattern}`);
    }
  }

  const graph = representativeRouteGraph(database);
  for (const route of routes) {
    const fromEndpoint = routeEndpoint(route.fromNodeId, graph.stationIds, graph.stationLineNodes);
    const toEndpoint = routeEndpoint(route.toNodeId, graph.stationIds, graph.stationLineNodes);
    if (
      !fromEndpoint.valid ||
      !toEndpoint.valid ||
      fromEndpoint.stationLineNode === null ||
      toEndpoint.stationLineNode === null
    ) {
      throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions endpoint invalid: ${route.id}`);
    }
    for (const edgeId of route.requiredEdgeIds) {
      if (!graph.routeEdgeIds.has(edgeId)) {
        throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions required edge missing: ${route.id} -> ${edgeId}`);
      }
    }
    validateRequiredRouteEdgeSequence(route, graph, pack);
    validateRepresentativeRoutePatternTopology(route, graph, pack);
    const reachableNodes = reachableNodesFrom(fromEndpoint.stationLineNode, graph.directedAdjacency);
    if (!reachableNodes.has(toEndpoint.stationLineNode)) {
      throw new Error(
        `${pack.id}@${pack.version} representativeRouteRegressions route unreachable: ${route.id}`,
      );
    }
  }
}

export function validateProductionRideEdgeSpeed(database, pack) {
  if (pack.artifactKind !== "production" || !hasTable(database, "network_edges")) {
    return;
  }
  const rows = database
    .prepare(`
      SELECT id, duration_seconds, distance_meters
      FROM network_edges
      WHERE edge_type = 'RIDE'
        AND duration_seconds > 0
        AND distance_meters > 0
      ORDER BY id
    `)
    .all();
  for (const row of rows) {
    const speedKmh = (row.distance_meters / row.duration_seconds) * 3.6;
    if (speedKmh < 15 || speedKmh > 110) {
      throw new Error(`${pack.id}@${pack.version} network_edges ride speed is outside production bounds: ${row.id}`);
    }
  }
}

export function validateProductionRideEdgeAdjacency(database, pack, requireProduction) {
  if (!requireProduction || pack.artifactKind !== "production" || !hasTable(database, "station_lines") || !hasTable(database, "network_edges")) {
    return;
  }
  const stationLineByNode = new Map(
    database
      .prepare("SELECT station_id, line_id, line_sequence FROM station_lines")
      .all()
      .map((row) => [
        stationLineNodeId(row.station_id, row.line_id),
        { lineId: row.line_id, lineSequence: row.line_sequence },
      ]),
  );
  const edges = database
    .prepare(`
      SELECT id, from_node_id, to_node_id, service_pattern, service_class,
             source_id, source_snapshot_id, provider_record_hash,
             provenance_kind, verification_status, last_verified_at, evidence_hash
      FROM network_edges
      WHERE edge_type = 'RIDE'
      ORDER BY id
    `)
    .all();
  const localEdgesByPair = new Map();
  for (const edge of edges) {
    if (edge.service_pattern !== "LOCAL") continue;
    const key = edgePairKey(edge.from_node_id, edge.to_node_id);
    const pairEdges = localEdgesByPair.get(key) ?? [];
    pairEdges.push(edge);
    localEdgesByPair.set(key, pairEdges);
  }
  const sourceById = new Map((pack.sourceInventory ?? []).map((source) => [source.id, source]));
  for (const edge of edges) {
    if (String(edge.service_pattern || "LOCAL").toUpperCase() === "EXPRESS") {
      continue;
    }
    const from = stationLineByNode.get(stationLineNodeFromEdgeEndpoint(edge.from_node_id, {
      edge_type: "RIDE",
      service_pattern: edge.service_pattern,
      service_class: edge.service_class,
    }));
    const to = stationLineByNode.get(stationLineNodeFromEdgeEndpoint(edge.to_node_id, {
      edge_type: "RIDE",
      service_pattern: edge.service_pattern,
      service_class: edge.service_class,
    }));
    if (!from || !to) {
      continue;
    }
    if (from.lineId !== to.lineId) {
      throw new Error(`${pack.id}@${pack.version} network_edges RIDE edge must stay on one line: ${edge.id}`);
    }
    if (Math.abs(from.lineSequence - to.lineSequence) !== 1) {
      if (isVerifiedTopologyBranchEdge(edge, from.lineId, localEdgesByPair, sourceById)) {
        continue;
      }
      throw new Error(`${pack.id}@${pack.version} network_edges LOCAL RIDE edge must connect adjacent station-line sequences: ${edge.id}`);
    }
  }
}

function isVerifiedTopologyBranchEdge(edge, lineId, localEdgesByPair, sourceById) {
  const source = sourceById.get(edge.source_id);
  if (edge.service_pattern !== "LOCAL"
    || !sourceSupportsDomain(source, "route_graph_topology")
    || source.coverageScope?.lineIds?.includes(lineId) !== true
    || !hasCompleteOfficialTopologyProvenance(edge)) {
    return false;
  }
  const reverseEdges = localEdgesByPair.get(edgePairKey(edge.to_node_id, edge.from_node_id)) ?? [];
  return reverseEdges.some((reverse) =>
    reverse.service_class === edge.service_class
    && reverse.source_id === edge.source_id
    && reverse.source_snapshot_id === edge.source_snapshot_id
    && reverse.evidence_hash === edge.evidence_hash
    && reverse.last_verified_at === edge.last_verified_at
    && hasCompleteOfficialTopologyProvenance(reverse));
}

function hasCompleteOfficialTopologyProvenance(edge) {
  return edge.provenance_kind === "OFFICIAL_SOURCE"
    && edge.verification_status === "VERIFIED"
    && typeof edge.source_snapshot_id === "string"
    && edge.source_snapshot_id.length > 0
    && isProductionSha256(edge.provider_record_hash)
    && isProductionSha256(edge.evidence_hash)
    && Number.isInteger(edge.last_verified_at)
    && edge.last_verified_at > 0;
}

function isProductionSha256(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/u.test(value)) return false;
  return !/^([0-9a-f])\1{63}$/u.test(value);
}

function representativeRouteGraph(database) {
  const stationLineRows = database
    .prepare("SELECT station_id, line_id FROM station_lines")
    .all();
  const stationIds = new Set(
    database
      .prepare("SELECT id FROM stations")
      .all()
      .map((row) => row.id),
  );
  const stationLineNodes = new Set(
    stationLineRows.map((row) => stationLineNodeId(row.station_id, row.line_id)),
  );
  const connectedNodes = new Set();
  const directedAdjacency = new Map(
    [...stationLineNodes].map((nodeId) => [nodeId, new Set()]),
  );
  const undirectedAdjacency = new Map(
    [...stationLineNodes].map((nodeId) => [nodeId, new Set()]),
  );
  const routeEdgeIds = new Set();
  const routeEdges = new Map();
  const localEdgePairs = new Set();
  addGeneratedStationTransferEdges(
    stationLineRows,
    stationLineNodes,
    connectedNodes,
    directedAdjacency,
    undirectedAdjacency,
  );

  const hasServiceClass = database
    .prepare("PRAGMA table_info(network_edges)")
    .all()
    .some(({ name }) => name === "service_class");
  const edges = database
    .prepare(`
      SELECT id, from_node_id, to_node_id, edge_type, service_pattern,
             ${hasServiceClass ? "service_class" : "'SUBWAY' AS service_class"}
      FROM network_edges
      ORDER BY id
    `)
    .all();
  for (const edge of edges) {
    if (String(edge.service_class).toUpperCase() !== "SUBWAY") {
      continue;
    }
    const routeGraphEdgeType = routeGraphConnectivityEdgeType(edge.edge_type);
    if (routeGraphEdgeType === null) {
      continue;
    }
    const fromEndpoint = routeEndpoint(edge.from_node_id, stationIds, stationLineNodes, edge);
    const toEndpoint = routeEndpoint(edge.to_node_id, stationIds, stationLineNodes, edge);
    if (fromEndpoint.stationLineNode === null || toEndpoint.stationLineNode === null) {
      continue;
    }
    routeEdgeIds.add(edge.id);
    if (String(edge.service_pattern ?? "").toUpperCase() === "LOCAL") {
      localEdgePairs.add(edgePairKey(fromEndpoint.stationLineNode, toEndpoint.stationLineNode));
    }
    routeEdges.set(edge.id, {
      fromNode: fromEndpoint.stationLineNode,
      toNode: toEndpoint.stationLineNode,
      fromRouteNodeId: edge.from_node_id,
      toRouteNodeId: edge.to_node_id,
      edgeType: routeGraphEdgeType,
      servicePattern: edge.service_pattern,
      serviceClass: edge.service_class,
    });
    addRouteGraphEdge(
      fromEndpoint.stationLineNode,
      toEndpoint.stationLineNode,
      connectedNodes,
      directedAdjacency,
      undirectedAdjacency,
    );
    if (routeGraphEdgeType === "TRANSFER") {
      addRouteGraphEdge(
        toEndpoint.stationLineNode,
        fromEndpoint.stationLineNode,
        connectedNodes,
        directedAdjacency,
        undirectedAdjacency,
      );
    }
  }
  return { stationIds, stationLineNodes, directedAdjacency, routeEdgeIds, routeEdges, localEdgePairs };
}

function validateRequiredRouteEdgeSequence(route, graph, pack) {
  let currentRouteNodeId = route.fromNodeId;
  for (const edgeId of route.requiredEdgeIds) {
    const edge = graph.routeEdges.get(edgeId);
    if (!edge) {
      continue;
    }
    if (routeNodeMatches(currentRouteNodeId, edge.fromRouteNodeId)) {
      currentRouteNodeId = edge.toRouteNodeId;
      continue;
    }
    if (
      edge.edgeType === "TRANSFER" &&
      routeNodeMatches(currentRouteNodeId, edge.toRouteNodeId)
    ) {
      currentRouteNodeId = edge.fromRouteNodeId;
      continue;
    }
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions required edge not on route: ${route.id} -> ${edgeId}`);
  }
  if (!routeNodeMatches(route.toNodeId, currentRouteNodeId)) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions required edge not on route: ${route.id} -> ${route.requiredEdgeIds.at(-1)}`);
  }
}

function validateRepresentativeRoutePatternTopology(route, graph, pack) {
  const edges = route.requiredEdgeIds.map((edgeId) => graph.routeEdges.get(edgeId)).filter(Boolean);
  const transferCount = edges.filter((edge) => edge.edgeType === "TRANSFER").length;
  if (route.pattern === "DIRECT" && transferCount > 0) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions DIRECT route must not include transfer edges: ${route.id}`);
  }
  if (route.pattern === "TRANSFER" && transferCount < 1) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions TRANSFER route must include a transfer edge: ${route.id}`);
  }
  if (route.pattern === "MULTI_TRANSFER" && transferCount < 2) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions MULTI_TRANSFER route must include two transfer edges: ${route.id}`);
  }
  if (
    route.pattern === "LOOP_BRANCH" &&
    !edges.some((edge) => edge.fromRouteNodeId.includes("branch") || edge.toRouteNodeId.includes("branch"))
  ) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions LOOP_BRANCH route must include branch topology: ${route.id}`);
  }
  if (route.pattern === "EXPRESS_LOCAL") {
    const hasExpress = edges.some((edge) => String(edge.servicePattern ?? "").toUpperCase() === "EXPRESS");
    const hasLocalParallel = edges.some((edge) =>
      graph.localEdgePairs.has(edgePairKey(edge.fromNode, edge.toNode)),
    );
    if (!hasExpress || !hasLocalParallel) {
      throw new Error(`${pack.id}@${pack.version} representativeRouteRegressions EXPRESS_LOCAL route must include express edge with local parallel: ${route.id}`);
    }
  }
}

function routeNodeMatches(expectedRouteNodeId, actualRouteNodeId) {
  return expectedRouteNodeId === actualRouteNodeId;
}

export function validateNetworkEdgeStationLineEndpoints(database, pack) {
  if (!hasTable(database, "station_lines") || !hasTable(database, "network_edges")) {
    return;
  }
  const stationLineRows = database
    .prepare(`
      SELECT sl.station_id, sl.line_id, s.region, l.operator_id
      FROM station_lines sl
      JOIN stations s ON s.id = sl.station_id
      JOIN lines l ON l.id = sl.line_id
    `)
    .all();
  const stationIds = new Set(
    database
      .prepare("SELECT id FROM stations")
      .all()
      .map((row) => row.id),
  );
  const stationLineNodes = new Set(
    stationLineRows.map((row) => stationLineNodeId(row.station_id, row.line_id)),
  );
  if (stationLineNodes.size === 0) {
    return;
  }
  const edges = database
    .prepare("SELECT id, from_node_id, to_node_id, edge_type, service_pattern, service_class FROM network_edges ORDER BY id")
    .all();
  const explicitRouteGraphLineIds = new Set();
  const resolvedEdges = edges.map((edge) => {
    const edgeType = normalizedEdgeType(edge.edge_type);
    const endpoints = [
      routeEndpoint(edge.from_node_id, stationIds, stationLineNodes, edge),
      routeEndpoint(edge.to_node_id, stationIds, stationLineNodes, edge),
    ];
    for (const endpoint of endpoints) {
      if (!endpoint.valid) {
        throw new Error(
          `${pack.id}@${pack.version} network_edges endpoint references missing station-line or station: ${edge.id} -> ${endpoint.value}`,
        );
      }
      if (endpoint.stationLineNode === null && !isAccessEdge(edgeType)) {
        throw new Error(
          `${pack.id}@${pack.version} network_edges station endpoint must be ENTRY or EXIT: ${edge.id} -> ${endpoint.value}`,
        );
      }
    }
    validateAccessEdgeEndpointShape(edge, edgeType, endpoints, pack);
    const routeGraphEdgeType = routeGraphConnectivityEdgeType(edgeType);
    if (routeGraphEdgeType !== null) {
      for (const { stationLineNode } of endpoints) {
        if (stationLineNode !== null) explicitRouteGraphLineIds.add(stationLineNode.split(":")[1]);
      }
    }
    return { edge, endpoints, routeGraphEdgeType };
  });

  const hasRegressionContract = Boolean(pack.routeRegressionScope)
    || (Array.isArray(pack.representativeRouteRegressions) && pack.representativeRouteRegressions.length > 0);
  if (explicitRouteGraphLineIds.size === 0 && !hasRegressionContract) return;
  const requiredLineIds = hasRegressionContract
    ? new Set(stationLineRows.map(({ line_id }) => line_id))
    : explicitRouteGraphLineIds;
  const routeGraphRequiredNodes = connectedLineNodes(stationLineRows, requiredLineIds);
  const connectedNodes = new Set();
  const directedAdjacency = new Map(
    [...routeGraphRequiredNodes].map((nodeId) => [nodeId, new Set()]),
  );
  const undirectedAdjacency = new Map(
    [...routeGraphRequiredNodes].map((nodeId) => [nodeId, new Set()]),
  );
  addGeneratedStationTransferEdges(
    stationLineRows,
    routeGraphRequiredNodes,
    connectedNodes,
    directedAdjacency,
    undirectedAdjacency,
  );
  for (const { endpoints, routeGraphEdgeType } of resolvedEdges) {
    const fromNode = endpoints[0].stationLineNode;
    const toNode = endpoints[1].stationLineNode;
    if (
      routeGraphEdgeType !== null &&
      routeGraphRequiredNodes.has(fromNode) &&
      routeGraphRequiredNodes.has(toNode)
    ) {
      addRouteGraphEdge(
        fromNode,
        toNode,
        connectedNodes,
        directedAdjacency,
        undirectedAdjacency,
      );
      if (routeGraphEdgeType === "TRANSFER") {
        addRouteGraphEdge(
          toNode,
          fromNode,
          connectedNodes,
          directedAdjacency,
          undirectedAdjacency,
        );
      }
    }
  }
  for (const nodeId of routeGraphRequiredNodes) {
    if (!connectedNodes.has(nodeId)) {
      throw new Error(`${pack.id}@${pack.version} station-line node is isolated from route graph: ${nodeId}`);
    }
  }
  for (const networkNodes of routeGraphNetworkScopes(stationLineRows, resolvedEdges, routeGraphRequiredNodes)) {
    validateRouteGraphSingleComponent(scopedAdjacency(undirectedAdjacency, networkNodes), pack);
    validateRouteGraphDirectedReachability(scopedAdjacency(directedAdjacency, networkNodes), pack);
  }
}

function routeEndpoint(value, stationIds, stationLineNodes, edge = null) {
  if (stationIds.has(value)) {
    return { valid: true, value, stationLineNode: null };
  }
  const stationLineNode = stationLineNodeFromEdgeEndpoint(value, edge);
  if (stationLineNode !== null && stationLineNodes.has(stationLineNode)) {
    return { valid: true, value, stationLineNode };
  }
  return { valid: false, value, stationLineNode: null };
}

export function stationLineNodeFromEdgeEndpoint(nodeId, edge = null) {
  const parts = String(nodeId ?? "").split(":");
  if (parts.length < 2 || parts[0] === "" || parts[1] === "") {
    return null;
  }
  if (parts.length === 2) {
    return stationLineNodeId(parts[0], parts[1]);
  }
  if (
    parts.length !== 3
    || parts[2] !== "EXPRESS"
    || !isItxExpressRideEdge(edge)
  ) {
    return null;
  }
  return stationLineNodeId(parts[0], parts[1]);
}

function isItxExpressRideEdge(edge) {
  return String(edge?.edge_type ?? "").toUpperCase() === "RIDE"
    && String(edge?.service_class ?? "").toUpperCase() === "ITX_CHEONGCHUN"
    && String(edge?.service_pattern ?? "").toUpperCase() === "EXPRESS";
}

function isAccessEdge(edgeType) {
  const normalized = normalizedEdgeType(edgeType);
  return normalized === "ENTRY" || normalized === "EXIT";
}

function validateAccessEdgeEndpointShape(edge, edgeType, endpoints, pack) {
  if (edgeType === "ENTRY") {
    if (endpoints[0].stationLineNode !== null || endpoints[1].stationLineNode === null) {
      throw new Error(
        `${pack.id}@${pack.version} network_edges access edge must connect station and station-line: ${edge.id}`,
      );
    }
    if (endpoints[0].value !== stationIdFromStationLineNode(endpoints[1].stationLineNode)) {
      throw new Error(
        `${pack.id}@${pack.version} network_edges access edge station mismatch: ${edge.id}`,
      );
    }
  } else if (edgeType === "EXIT") {
    if (endpoints[0].stationLineNode === null || endpoints[1].stationLineNode !== null) {
      throw new Error(
        `${pack.id}@${pack.version} network_edges access edge must connect station and station-line: ${edge.id}`,
      );
    }
    if (stationIdFromStationLineNode(endpoints[0].stationLineNode) !== endpoints[1].value) {
      throw new Error(
        `${pack.id}@${pack.version} network_edges access edge station mismatch: ${edge.id}`,
      );
    }
  }
}

function stationIdFromStationLineNode(stationLineNode) {
  return stationLineNode.split(":")[0];
}

function routeGraphConnectivityEdgeType(edgeType) {
  const normalized = normalizedEdgeType(edgeType);
  if (normalized === "RIDE") {
    return normalized;
  }
  if (isNetworkTransferEdgeType(normalized)) {
    return "TRANSFER";
  }
  return null;
}

export function normalizedEdgeType(edgeType) {
  return String(edgeType ?? "").toUpperCase();
}

export function isNetworkTransferEdgeType(edgeType) {
  return edgeType === "IN_STATION_TRANSFER" ||
    edgeType === "OUT_OF_STATION_TRANSFER" ||
    edgeType === "LEGACY_TRANSFER";
}

function connectedLineNodes(stationLineRows, requiredLineIds) {
  const lineCounts = new Map();
  for (const row of stationLineRows) {
    lineCounts.set(row.line_id, (lineCounts.get(row.line_id) ?? 0) + 1);
  }
  return new Set(
    stationLineRows
      .filter((row) => requiredLineIds.has(row.line_id) && (lineCounts.get(row.line_id) ?? 0) > 1)
      .map((row) => stationLineNodeId(row.station_id, row.line_id)),
  );
}

function routeGraphNetworkScopes(stationLineRows, resolvedEdges, requiredNodes) {
  const scopeByNode = new Map();
  const parentByScope = new Map();
  for (const row of stationLineRows) {
    const nodeId = stationLineNodeId(row.station_id, row.line_id);
    if (!requiredNodes.has(nodeId)) continue;
    const scope = `${row.region}\0${row.operator_id}`;
    scopeByNode.set(nodeId, scope);
    if (!parentByScope.has(scope)) parentByScope.set(scope, scope);
  }
  const root = (scope) => {
    let current = scope;
    while (parentByScope.get(current) !== current) current = parentByScope.get(current);
    let cursor = scope;
    while (parentByScope.get(cursor) !== current) {
      const next = parentByScope.get(cursor);
      parentByScope.set(cursor, current);
      cursor = next;
    }
    return current;
  };
  const union = (left, right) => {
    const leftRoot = root(left);
    const rightRoot = root(right);
    if (leftRoot !== rightRoot) parentByScope.set(rightRoot, leftRoot);
  };
  const scopesByStation = new Map();
  for (const row of stationLineRows) {
    const scope = scopeByNode.get(stationLineNodeId(row.station_id, row.line_id));
    if (!scope) continue;
    const scopes = scopesByStation.get(row.station_id) ?? [];
    scopes.push(scope);
    scopesByStation.set(row.station_id, scopes);
  }
  for (const scopes of scopesByStation.values()) {
    for (let index = 1; index < scopes.length; index += 1) union(scopes[0], scopes[index]);
  }
  for (const { endpoints, routeGraphEdgeType } of resolvedEdges) {
    if (routeGraphEdgeType === null) continue;
    const left = scopeByNode.get(endpoints[0].stationLineNode);
    const right = scopeByNode.get(endpoints[1].stationLineNode);
    if (left && right) union(left, right);
  }
  const nodesByNetwork = new Map();
  for (const [nodeId, scope] of scopeByNode) {
    const network = root(scope);
    const nodes = nodesByNetwork.get(network) ?? new Set();
    nodes.add(nodeId);
    nodesByNetwork.set(network, nodes);
  }
  return nodesByNetwork.values();
}

function scopedAdjacency(adjacency, nodes) {
  return new Map([...nodes].map((nodeId) => [
    nodeId,
    new Set([...(adjacency.get(nodeId) ?? [])].filter((nextNodeId) => nodes.has(nextNodeId))),
  ]));
}

function addGeneratedStationTransferEdges(
  stationLineRows,
  routeGraphRequiredNodes,
  connectedNodes,
  directedAdjacency,
  undirectedAdjacency,
) {
  const nodesByStation = new Map();
  for (const row of stationLineRows) {
    const nodeId = stationLineNodeId(row.station_id, row.line_id);
    if (!routeGraphRequiredNodes.has(nodeId)) {
      continue;
    }
    const stationNodes = nodesByStation.get(row.station_id) ?? [];
    stationNodes.push(nodeId);
    nodesByStation.set(row.station_id, stationNodes);
  }

  for (const stationNodes of nodesByStation.values()) {
    for (const fromNode of stationNodes) {
      for (const toNode of stationNodes) {
        if (fromNode === toNode) {
          continue;
        }
        addRouteGraphEdge(
          fromNode,
          toNode,
          connectedNodes,
          directedAdjacency,
          undirectedAdjacency,
        );
      }
    }
  }
}

function addRouteGraphEdge(
  fromNode,
  toNode,
  connectedNodes,
  directedAdjacency,
  undirectedAdjacency,
) {
  connectedNodes.add(fromNode);
  connectedNodes.add(toNode);
  directedAdjacency.get(fromNode)?.add(toNode);
  undirectedAdjacency.get(fromNode)?.add(toNode);
  undirectedAdjacency.get(toNode)?.add(fromNode);
}

function validateRouteGraphSingleComponent(adjacency, pack) {
  const [startNode] = adjacency.keys();
  if (!startNode) {
    return;
  }

  const visited = new Set();
  const stack = [startNode];
  while (stack.length > 0) {
    const nodeId = stack.pop();
    if (visited.has(nodeId)) {
      continue;
    }
    visited.add(nodeId);
    for (const nextNodeId of adjacency.get(nodeId) ?? []) {
      if (!visited.has(nextNodeId)) {
        stack.push(nextNodeId);
      }
    }
  }

  for (const nodeId of adjacency.keys()) {
    if (!visited.has(nodeId)) {
      throw new Error(`${pack.id}@${pack.version} route graph has disconnected component: ${nodeId}`);
    }
  }
}

// Kosaraju 2-pass 강연결 판정(O(V+E)): 임의 시작점 s에서 정방향(G)과 역방향(G^T) 모두
// 전체 정점에 도달 가능하면 모든 정점 쌍이 상호 도달 가능하다. 실패 시에도 정방향에서 s가
// 모든 정점에 닿았다면 역방향에 없는 최초 정점이 정확히 최초 실패 시작점이므로 오류 메시지가 동일하다.
function validateRouteGraphDirectedReachability(adjacency, pack) {
  if (adjacency.size <= 1) return;
  const [firstNode] = adjacency.keys();
  const forwardVisited = reachableNodesFrom(firstNode, adjacency);
  if (forwardVisited.size < adjacency.size) {
    for (const nodeId of adjacency.keys()) {
      if (!forwardVisited.has(nodeId)) {
        throw new Error(
          `${pack.id}@${pack.version} route graph has unreachable directed path: ${firstNode} -> ${nodeId}`,
        );
      }
    }
  }

  const reverseAdjacency = new Map();
  for (const nodeId of adjacency.keys()) {
    reverseAdjacency.set(nodeId, []);
  }
  for (const [fromNode, neighbors] of adjacency) {
    for (const toNode of neighbors) {
      reverseAdjacency.get(toNode)?.push(fromNode);
    }
  }
  const reverseVisited = reachableNodesFrom(firstNode, reverseAdjacency);
  if (reverseVisited.size === adjacency.size) return;

  for (const startNode of adjacency.keys()) {
    if (reverseVisited.has(startNode)) continue;
    const visited = reachableNodesFrom(startNode, adjacency);
    for (const nodeId of adjacency.keys()) {
      if (!visited.has(nodeId)) {
        throw new Error(
          `${pack.id}@${pack.version} route graph has unreachable directed path: ${startNode} -> ${nodeId}`,
        );
      }
    }
  }
}

function reachableNodesFrom(startNode, adjacency) {
  const visited = new Set();
  const stack = [startNode];
  while (stack.length > 0) {
    const nodeId = stack.pop();
    if (visited.has(nodeId)) {
      continue;
    }
    visited.add(nodeId);
    for (const nextNodeId of adjacency.get(nodeId) ?? []) {
      if (!visited.has(nextNodeId)) {
        stack.push(nextNodeId);
      }
    }
  }
  return visited;
}

export function validateNetworkEdgeFacilityReferences(database, pack) {
  if (!hasTable(database, "network_edges") || !hasTable(database, "facilities")) {
    return;
  }
  const hasFacilityIdColumn = database
    .prepare("PRAGMA table_info(network_edges)")
    .all()
    .some((row) => row.name === "facility_id");
  if (!hasFacilityIdColumn) {
    return;
  }

  const missingReference = database
    .prepare(`
      SELECT ne.id AS edge_id, ne.facility_id AS facility_id
      FROM network_edges ne
      LEFT JOIN facilities f ON f.id = ne.facility_id
      WHERE ne.facility_id IS NOT NULL
        AND f.id IS NULL
      ORDER BY ne.id
      LIMIT 1
    `)
    .get();
  if (missingReference) {
    throw new Error(
      `${pack.id}@${pack.version} network_edges facility_id references missing facility: ${missingReference.edge_id} -> ${missingReference.facility_id}`,
    );
  }
}
