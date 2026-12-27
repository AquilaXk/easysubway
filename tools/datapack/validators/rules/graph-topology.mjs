import { hasTable } from "../../lib/validate-datapack-signatures.mjs";
import {
  normalizedEdgeType,
  stationLineNodeFromEdgeEndpoint,
  validateNetworkEdgeFacilityReferences,
  validateNetworkEdgeStationLineEndpoints,
  validateProductionRideEdgeAdjacency,
  validateProductionRideEdgeSpeed,
  validateRepresentativeRouteRegressions,
} from "../../lib/validate-route-graph.mjs";

const allowedNetworkEdgeTypes = new Set([
  "RIDE",
  "IN_STATION_TRANSFER",
  "OUT_OF_STATION_TRANSFER",
  "ENTRY",
  "EXIT",
  "WALKWAY",
  "ELEVATOR",
  "RAMP",
  "STAIR",
  "ESCALATOR",
  "FACILITY_CONNECTOR",
  "LEGACY_TRANSFER",
]);

export function validateNetworkEdgeTypes(database, pack) {
  if (!hasTable(database, "network_edges")) {
    return;
  }
  const edges = database
    .prepare("SELECT id, edge_type FROM network_edges ORDER BY id")
    .all();
  for (const edge of edges) {
    const edgeType = normalizedEdgeType(edge.edge_type);
    if (!allowedNetworkEdgeTypes.has(edgeType)) {
      throw new Error(`${pack.id}@${pack.version} network_edges edge_type is not allowed: ${edge.id} -> ${edge.edge_type}`);
    }
  }
}

export function validateNetworkEdgeReferences(database, pack) {
  validateNetworkEdgeTypes(database, pack);
  validateNetworkEdgeStationLineEndpoints(database, pack);
  validateNetworkEdgeFacilityReferences(database, pack);
}

export {
  normalizedEdgeType,
  stationLineNodeFromEdgeEndpoint,
  validateNetworkEdgeFacilityReferences,
  validateNetworkEdgeStationLineEndpoints,
  validateProductionRideEdgeAdjacency,
  validateProductionRideEdgeSpeed,
  validateRepresentativeRouteRegressions,
};
