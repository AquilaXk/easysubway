import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { insertRows } from "./datapack-sqlite-insert.mjs";
import {
  boolFlag,
  normalizedAccessibilityStatus,
  optionalLatitude,
  optionalLongitude,
  requiredInteger,
  requiredString,
  timestamp,
} from "./datapack-value-validators.mjs";

function productionFacilityString(value, isProductionPack, field) {
  if (!isProductionPack) {
    return value ?? "";
  }
  return requiredString(value, `production facilities.${field}`);
}

function productionFacilityTimestamp(value, isProductionPack, field) {
  if (!isProductionPack) {
    return timestamp(value);
  }
  return timestamp(requiredString(value, `production facilities.${field}`));
}

function facilityOperationalStatus(row, isProductionPack) {
  if (isProductionPack) {
    return productionFacilityString(row.operationalStatus, isProductionPack, "operationalStatus");
  }
  if (row.operationalStatus) {
    return row.operationalStatus;
  }
  const status = String(row.status ?? "").toUpperCase();
  if (["NORMAL", "AVAILABLE", "IN_SERVICE", "OPERATING", "OPEN", "ADMIN_VERIFIED"].includes(status)) {
    return "AVAILABLE";
  }
  if (["BROKEN", "UNDER_CONSTRUCTION", "CLOSED", "UNAVAILABLE", "OUT_OF_SERVICE"].includes(status)) {
    return "UNAVAILABLE";
  }
  return "";
}

function facilityInstallationStatus(row, isProductionPack) {
  if (isProductionPack) {
    return productionFacilityString(row.installationStatus, isProductionPack, "installationStatus");
  }
  return row.installationStatus ?? "UNKNOWN";
}

export function insertAccessibilityAndPathwayTables(database, pack, isProductionPack) {
  insertRows(
    database,
    "station_exits",
    [
      "id",
      "station_id",
      "exit_number",
      "description",
      "latitude",
      "longitude",
      "has_elevator_connection",
      "source_id",
      "source_snapshot_id",
      "data_source_type",
      "last_verified_at",
    ],
    pack.stationExits ?? [],
    (row) => [
      requiredString(row.id, "stationExits.id"),
      requiredString(row.stationId, "stationExits.stationId"),
      requiredString(row.exitNumber, "stationExits.exitNumber"),
      row.description ?? "",
      optionalLatitude(row.latitude, "stationExits.latitude"),
      optionalLongitude(row.longitude, "stationExits.longitude"),
      boolFlag(row.hasElevatorConnection, "stationExits.hasElevatorConnection"),
      row.sourceId ?? "",
      row.sourceSnapshotId ?? "",
      row.dataSourceType ?? "OFFICIAL_FILE",
      timestamp(row.lastVerifiedAt),
    ],
  );
  insertRows(
    database,
    "facilities",
    [
      "id",
      "station_id",
      "exit_id",
      "type",
      "name",
      "status",
      "floor_from",
      "floor_to",
      "description",
      "source_id",
      "source_snapshot_id",
      "provider_facility_ref",
      "provider_record_hash",
      "provenance_kind",
      "verified_at",
      "retrieved_at",
      "evidence_hash",
      "status_meaning",
      "operational_status",
      "installation_status",
      "confidence",
    ],
    pack.facilities ?? [],
    (row) => {
      const id = requiredString(row.id, "facilities.id");
      return [
        id,
        requiredString(row.stationId, "facilities.stationId"),
        row.exitId ?? null,
        requiredString(row.type, "facilities.type"),
        requiredString(row.name, "facilities.name"),
        row.status ?? "UNKNOWN",
        row.floorFrom ?? "",
        row.floorTo ?? "",
        row.description ?? "",
        productionFacilityString(row.sourceId, isProductionPack, "sourceId"),
        productionFacilityString(row.sourceSnapshotId, isProductionPack, "sourceSnapshotId"),
        productionFacilityString(row.providerFacilityRef, isProductionPack, "providerFacilityRef") || id,
        productionFacilityString(row.providerRecordHash, isProductionPack, "providerRecordHash"),
        productionFacilityString(row.provenanceKind, isProductionPack, "provenanceKind") || "UNKNOWN",
        productionFacilityTimestamp(row.verifiedAt ?? row.lastVerifiedAt, isProductionPack, "verifiedAt") ?? 0,
        productionFacilityTimestamp(row.retrievedAt, isProductionPack, "retrievedAt") ?? 0,
        productionFacilityString(row.evidenceHash, isProductionPack, "evidenceHash"),
        productionFacilityString(row.statusMeaning, isProductionPack, "statusMeaning"),
        facilityOperationalStatus(row, isProductionPack),
        facilityInstallationStatus(row, isProductionPack),
        row.confidence ?? 0,
      ];
    },
  );
  insertRows(
    database,
    "station_facility_evidence",
    [
      "station_id",
      "line_id",
      "facility_type",
      "evidence_kind",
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
      "strict_route_eligible",
      "strict_route_eligible_reason",
    ],
    pack.stationFacilityEvidence ?? [],
    (row) => [
      requiredString(row.stationId, "stationFacilityEvidence.stationId"),
      requiredString(row.lineId, "stationFacilityEvidence.lineId"),
      requiredString(row.facilityType, "stationFacilityEvidence.facilityType"),
      requiredString(row.evidenceKind, "stationFacilityEvidence.evidenceKind"),
      requiredString(row.sourceId, "stationFacilityEvidence.sourceId"),
      requiredString(row.sourceSnapshotId, "stationFacilityEvidence.sourceSnapshotId"),
      requiredString(row.providerRecordHash, "stationFacilityEvidence.providerRecordHash"),
      requiredString(row.evidenceHash, "stationFacilityEvidence.evidenceHash"),
      requiredString(row.provenanceKind, "stationFacilityEvidence.provenanceKind"),
      row.installationStatus ?? "UNKNOWN",
      row.operationalStatus ?? "UNKNOWN",
      row.statusMeaning ?? "",
      row.confidence ?? 0,
      timestamp(row.verifiedAt) ?? 0,
      timestamp(row.retrievedAt) ?? 0,
      boolFlag(row.strictRouteEligible, "stationFacilityEvidence.strictRouteEligible"),
      row.strictRouteEligibleReason ?? "",
    ],
  );
  insertRows(
    database,
    "station_accessibility_summaries",
    ["station_id", "summary", "warning"],
    pack.stationAccessibilitySummaries ?? [],
    (row) => [
      requiredString(row.stationId, "stationAccessibilitySummaries.stationId"),
      requiredString(row.summary, "stationAccessibilitySummaries.summary"),
      row.warning ?? "",
    ],
  );
  insertRows(database, "internal_route_nodes", ["id", "station_id", "label", "node_type"], pack.internalRouteNodes ?? [], (row) => [
    requiredString(row.id, "internalRouteNodes.id"),
    requiredString(row.stationId, "internalRouteNodes.stationId"),
    requiredString(row.label, "internalRouteNodes.label"),
    requiredString(row.nodeType, "internalRouteNodes.nodeType"),
  ]);
  insertRows(
    database,
    "internal_route_edges",
    [
      "id",
      "from_node_id",
      "to_node_id",
      "edge_type",
      "distance_meters",
      "duration_seconds",
      "includes_stairs",
      "requires_elevator",
      "requires_escalator",
      "slope_level",
      "width_level",
      "reliability_score",
      "accessibility_status",
      "source_id",
      "source_snapshot_id",
      "provider_record_hash",
      "provenance_kind",
      "verification_status",
      "facility_id",
      "last_verified_at",
      "evidence_hash",
      "instruction",
    ],
    pack.internalRouteEdges ?? [],
    (row) => [
      requiredString(row.id, "internalRouteEdges.id"),
      requiredString(row.fromNodeId, "internalRouteEdges.fromNodeId"),
      requiredString(row.toNodeId, "internalRouteEdges.toNodeId"),
      row.edgeType ?? "WALK",
      row.distanceMeters ?? 0,
      row.durationSeconds ?? 0,
      row.includesStairs ? 1 : 0,
      row.requiresElevator ? 1 : 0,
      row.requiresEscalator ? 1 : 0,
      row.slopeLevel ?? 1,
      row.widthLevel ?? 2,
      row.reliabilityScore ?? 100,
      normalizedAccessibilityStatus(row.accessibilityStatus, "internalRouteEdges.accessibilityStatus"),
      row.sourceId ?? "",
      row.sourceSnapshotId ?? "",
      row.providerRecordHash ?? "",
      row.provenanceKind ?? "UNKNOWN",
      row.verificationStatus ?? "UNKNOWN",
      row.facilityId ?? null,
      timestamp(row.verifiedAt ?? row.lastVerifiedAt) ?? 0,
      row.evidenceHash ?? "",
      row.instruction ?? "",
    ],
  );
  insertRows(
    database,
    "station_pathway_nodes",
    ["id", "station_id", "line_id", "node_type", "label", "level", "legacy_internal_route_node_id"],
    pack.stationPathwayNodes ?? [],
    (row) => [
      requiredString(row.id, "stationPathwayNodes.id"),
      requiredString(row.stationId, "stationPathwayNodes.stationId"),
      row.lineId ?? null,
      requiredString(row.nodeType, "stationPathwayNodes.nodeType"),
      requiredString(row.label, "stationPathwayNodes.label"),
      row.level ?? "",
      row.legacyInternalRouteNodeId ?? "",
    ],
  );
  insertRows(
    database,
    "station_pathway_edges",
    [
      "id",
      "from_node_id",
      "to_node_id",
      "edge_type",
      "duration_seconds",
      "distance_meters",
      "bidirectional",
      "includes_stairs",
      "requires_elevator",
      "requires_escalator",
      "level_from",
      "level_to",
      "requires_facility_id",
      "min_width_cm",
      "slope_percent",
      "vertical_meters",
      "reliability_score",
      "accessibility_status",
      "source_id",
      "source_snapshot_id",
      "provider_record_hash",
      "provenance_kind",
      "verification_status",
      "last_verified_at",
      "evidence_hash",
      "instruction",
      "legacy_internal_route_edge_id",
    ],
    pack.stationPathwayEdges ?? [],
    (row) => [
      requiredString(row.id, "stationPathwayEdges.id"),
      requiredString(row.fromNodeId, "stationPathwayEdges.fromNodeId"),
      requiredString(row.toNodeId, "stationPathwayEdges.toNodeId"),
      row.edgeType ?? "WALK",
      row.durationSeconds ?? 0,
      row.distanceMeters ?? 0,
      boolFlag(row.bidirectional, "stationPathwayEdges.bidirectional"),
      boolFlag(row.includesStairs, "stationPathwayEdges.includesStairs"),
      boolFlag(row.requiresElevator, "stationPathwayEdges.requiresElevator"),
      boolFlag(row.requiresEscalator, "stationPathwayEdges.requiresEscalator"),
      row.levelFrom ?? "",
      row.levelTo ?? "",
      row.requiresFacilityId ?? null,
      row.minWidthCm ?? null,
      row.slopePercent ?? null,
      row.verticalMeters ?? null,
      row.reliabilityScore ?? 100,
      normalizedAccessibilityStatus(row.accessibilityStatus, "stationPathwayEdges.accessibilityStatus"),
      row.sourceId ?? "",
      row.sourceSnapshotId ?? "",
      row.providerRecordHash ?? "",
      row.provenanceKind ?? "UNKNOWN",
      row.verificationStatus ?? "UNKNOWN",
      timestamp(row.verifiedAt ?? row.lastVerifiedAt) ?? 0,
      row.evidenceHash ?? "",
      row.instruction ?? "",
      row.legacyInternalRouteEdgeId ?? "",
    ],
  );
  insertRows(
    database,
    "transfer_rules",
    [
      "id",
      "from_station_id",
      "from_line_id",
      "to_station_id",
      "to_line_id",
      "transfer_type",
      "min_transfer_seconds",
      "pathway_edge_id",
      "strict_step_free_pathway_edge_id",
      "source_id",
      "verification_status",
    ],
    [...(pack.transferRules ?? [])].sort(
      (a, b) =>
        (a.minTransferSeconds ?? 0) - (b.minTransferSeconds ?? 0) ||
        codepointCompare(String(a.id), String(b.id)),
    ),
    (row) => [
      requiredString(row.id, "transferRules.id"),
      requiredString(row.fromStationId, "transferRules.fromStationId"),
      requiredString(row.fromLineId, "transferRules.fromLineId"),
      requiredString(row.toStationId, "transferRules.toStationId"),
      requiredString(row.toLineId, "transferRules.toLineId"),
      row.transferType ?? "IN_STATION",
      row.minTransferSeconds ?? 0,
      row.pathwayEdgeId ?? null,
      row.strictStepFreePathwayEdgeId ?? null,
      row.sourceId ?? "",
      row.verificationStatus ?? "UNKNOWN",
    ],
  );
  insertRows(
    database,
    "station_car_door_hints",
    [
      "id",
      "station_id",
      "line_id",
      "direction",
      "target_facility_type",
      "car_number",
      "door_number",
      "source_id",
      "source_snapshot_id",
      "provider_record_hash",
      "provenance_kind",
      "verification_status",
      "last_verified_at",
      "evidence_hash",
    ],
    pack.stationCarDoorHints ?? [],
    (row) => {
      const provenanceKind =
        row.provenanceKind == null
          ? "UNKNOWN"
          : requiredString(row.provenanceKind, "stationCarDoorHints.provenanceKind");
      const isOfficial = provenanceKind === "OFFICIAL";
      return [
        requiredString(row.id, "stationCarDoorHints.id"),
        requiredString(row.stationId, "stationCarDoorHints.stationId"),
        requiredString(row.lineId, "stationCarDoorHints.lineId"),
        row.direction ?? "",
        requiredString(row.targetFacilityType, "stationCarDoorHints.targetFacilityType"),
        requiredInteger(row.carNumber, "stationCarDoorHints.carNumber"),
        requiredInteger(row.doorNumber, "stationCarDoorHints.doorNumber"),
        isOfficial ? requiredString(row.sourceId, "stationCarDoorHints.sourceId") : row.sourceId ?? "",
        isOfficial
          ? requiredString(row.sourceSnapshotId, "stationCarDoorHints.sourceSnapshotId")
          : row.sourceSnapshotId ?? "",
        isOfficial
          ? requiredString(row.providerRecordHash, "stationCarDoorHints.providerRecordHash")
          : row.providerRecordHash ?? "",
        provenanceKind,
        row.verificationStatus ?? "UNKNOWN",
        timestamp(row.verifiedAt ?? row.lastVerifiedAt) ?? 0,
        row.evidenceHash ?? "",
      ];
    },
  );
  insertRows(
    database,
    "data_quality_records",
    ["id", "target_type", "target_id", "quality_level", "checked_at"],
    pack.dataQualityRecords ?? [],
    (row) => [
      requiredString(row.id, "dataQualityRecords.id"),
      requiredString(row.targetType, "dataQualityRecords.targetType"),
      requiredString(row.targetId, "dataQualityRecords.targetId"),
      requiredString(row.qualityLevel, "dataQualityRecords.qualityLevel"),
      timestamp(row.checkedAt),
    ],
  );
}
