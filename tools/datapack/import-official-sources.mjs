#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isMainModule } from "../lib/is-main-module.mjs";
import {
  compactUnique,
  optionalRows,
  parseArgs,
  requireArg,
  requiredString,
  requiredStringArray,
  sourceDomainEnabled,
} from "./lib/official-source-ingest-common.mjs";
import {
  inventorySourceMap,
  latestEvidenceObservedDates,
  packSourceInventoryEntry,
  productionCoverageEvidenceSummary,
  productionMinimumTableRows,
  validateHeader,
  validateInventoryHeader,
  validateProductionSourceSelection,
  validateSelectedSourceRows,
  validateSupportedFacilityCoverage,
  validateSupportedScopeDenominator,
  hasTimetableRows,
} from "./lib/official-source-ingest-coverage.mjs";
import {
  facilityRows,
  movementPathCandidates,
  normalizedStationLines,
  normalizedStations,
  retiredStationIdSet,
  routeEdges,
  routeMapPositionRows,
  stationAliases,
  stationFacilityEvidenceRows,
  stationLineRows,
  stationMappingBySourceKey,
  transitScheduleMinimumTableRows,
  transitScheduleRows,
  transitScheduleRowsWithProvenance,
  validateProductionAccessibilityCoverageEdges,
  validateProductionRideEdgeAdmission,
  validateProductionScheduleProvenance,
  validateProductionSummaryRideEdgePolicy,
  validateTransitStopTimesFollowLineSequence,
} from "./lib/official-source-ingest-rows.mjs";

export {
  latestEvidenceObservedDates,
  packSourceInventoryEntry,
  validateProductionScheduleProvenance,
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const inventory = JSON.parse(await readFile(requireArg(args, "inventory"), "utf8"));
  const input = JSON.parse(await readFile(requireArg(args, "input"), "utf8"));
  const outputPath = requireArg(args, "output");
  const fixture = buildFixture(inventory, input);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(fixture, null, 2)}\n`);
}

export function buildFixture(inventory, input) {
  validateHeader(input);
  validateInventoryHeader(inventory, input.region);
  const isProductionPack = (input.pack.artifactKind ?? "fixture") === "production";
  const inventorySources = inventorySourceMap(inventory);
  const sourceIds = requiredStringArray(input.sourceIds, "sourceIds");
  const selectedSources = sourceIds.map((sourceId) => {
    const source = inventorySources.get(sourceId);
    if (!source) {
      throw new Error(`source inventory missing: ${sourceId}`);
    }
    return source;
  });
  validateProductionSourceSelection(selectedSources, isProductionPack);
  const allowedSourceIds = new Set(sourceIds);
  const retiredStationIds = retiredStationIdSet(input.retiredStationIds ?? []);
  const mappingBySourceKey = stationMappingBySourceKey(input.stationMappings, allowedSourceIds, retiredStationIds);
  const stationRows = stationLineRows(input.stationLineRows, allowedSourceIds, mappingBySourceKey);
  const stations = normalizedStations(stationRows);
  const stationLines = normalizedStationLines(stationRows);
  const networkEdges = routeEdges(input.routeEdges ?? [], allowedSourceIds, mappingBySourceKey, isProductionPack);
  validateProductionRideEdgeAdmission(stationLines, networkEdges, isProductionPack);
  validateProductionSummaryRideEdgePolicy(stationLines, networkEdges, input.routeGraphTopologyPolicy, isProductionPack);
  const facilities = facilityRows(input.facilityRows ?? [], allowedSourceIds, mappingBySourceKey, isProductionPack);
  const stationFacilityEvidence = stationFacilityEvidenceRows(input, stationRows, facilities, isProductionPack);
  const movementCandidates = movementPathCandidates(
    input.movementPathCandidates ?? [],
    allowedSourceIds,
    mappingBySourceKey,
    isProductionPack,
  );
  validateProductionAccessibilityCoverageEdges(
    networkEdges,
    selectedSources,
    stationFacilityEvidence,
    movementCandidates,
    isProductionPack,
  );
  const routeMapPositions = routeMapPositionRows(input.routeMapPositions ?? [], allowedSourceIds, mappingBySourceKey);
  const transitSchedule = transitScheduleRows(input);
  const officialOdFareQuotes = optionalRows(input.officialOdFareQuotes, "officialOdFareQuotes");
  const routeServiceArtifactEvidence = optionalRows(
    input.routeServiceArtifactEvidence,
    "routeServiceArtifactEvidence",
  );
  validateTransitStopTimesFollowLineSequence(transitSchedule.transitStopTimes, stationLines, input.lines ?? []);
  const transitScheduleTableRows = transitScheduleMinimumTableRows(transitSchedule);
  let scheduleProvenance = null;
  const hasSelectedScheduleSource = selectedSources.some((source) =>
    sourceDomainEnabled([source], "schedule_timetable"));
  if (isProductionPack && (hasSelectedScheduleSource || Object.keys(transitScheduleTableRows).length > 0)) {
    scheduleProvenance = validateProductionScheduleProvenance(input.scheduleProvenance, selectedSources, allowedSourceIds);
    if (hasSelectedScheduleSource && !hasTimetableRows(transitSchedule)) {
      throw new Error("production schedule source requires non-empty transitRoutes, transitTrips, and transitStopTimes");
    }
  }
  const transitScheduleWithProvenance = scheduleProvenance
    ? transitScheduleRowsWithProvenance(transitSchedule, scheduleProvenance)
    : transitSchedule;
  validateSelectedSourceRows(input, sourceIds, transitSchedule, scheduleProvenance);
  validateSupportedScopeDenominator(input, stationRows, networkEdges, facilities, movementCandidates, routeMapPositions);
  validateSupportedFacilityCoverage(input, stationRows, stationFacilityEvidence);
  const requiresRouteMapPositions = sourceDomainEnabled(selectedSources, "route_map_positions");
  if (requiresRouteMapPositions && routeMapPositions.length === 0) {
    throw new Error("routeMapPositions must include at least one row when route_map_positions source coverage is selected");
  }
  const productionMinimumRows = productionMinimumTableRows(input, {
    stations: stations.length,
    stationLines: stationLines.length,
    routeEdges: networkEdges.length,
    facilities: facilities.length,
  });
  const productionCoverageEvidence = productionCoverageEvidenceSummary(input, selectedSources, allowedSourceIds);
  const evidenceObservedDates = latestEvidenceObservedDates([...facilities, ...stationFacilityEvidence]);

  return {
    manifest: input.manifest,
    packs: [
      {
        id: requiredString(input.pack.id, "pack.id"),
        version: requiredString(input.pack.version, "pack.version"),
        artifactKind: input.pack.artifactKind ?? "fixture",
        schemaVersion: requiredString(input.pack.schemaVersion, "pack.schemaVersion"),
        url: input.pack.url ?? `catalog/${input.pack.id}-v${input.pack.version}.sqlite.gz`,
        sourceInventory: selectedSources.map((source) =>
          packSourceInventoryEntry(source, evidenceObservedDates.get(source.id), input.supportedV1Scope),
        ),
        requiredTables: input.requiredTables ?? compactUnique([
          "catalog_metadata",
          "operators",
          "lines",
          "stations",
          "station_lines",
          "network_edges",
          ...(requiresRouteMapPositions ? ["route_map_positions"] : []),
          ...Object.keys(transitScheduleTableRows),
          ...(officialOdFareQuotes.length > 0 ? ["official_od_fare_quotes"] : []),
          "facilities",
          "station_facility_evidence",
        ]),
        minimumTableRows: {
          catalog_metadata: 2,
          operators: input.operators?.length ?? 0,
          lines: input.lines?.length ?? 0,
          stations: productionMinimumRows?.stations ?? stations.length,
          station_lines: productionMinimumRows?.station_lines ?? stationLines.length,
          network_edges: productionMinimumRows?.network_edges ?? networkEdges.length,
          ...(requiresRouteMapPositions ? { route_map_positions: routeMapPositions.length } : {}),
          ...transitScheduleTableRows,
          ...(officialOdFareQuotes.length > 0 ? { official_od_fare_quotes: officialOdFareQuotes.length } : {}),
          facilities: productionMinimumRows?.facilities ?? facilities.length,
          station_facility_evidence: stationFacilityEvidence.length,
        },
        metadata: {
          activePack: requiredString(input.pack.id, "pack.id"),
          sourceIngestAdapter: "official-source-ingest-v1",
          sourceInventoryRetrievedAt: requiredString(inventory.retrievedAt, "inventory.retrievedAt"),
          ...(movementCandidates.length > 0
            ? {
                movementPathCandidateCount: String(movementCandidates.length),
              }
            : {}),
          ...(productionCoverageEvidence
            ? {
                productionCoverageEvidence: JSON.stringify(productionCoverageEvidence),
              }
            : {}),
        },
        operators: input.operators ?? [],
        lines: input.lines ?? [],
        stations,
        stationLines,
        stationAliases: stationAliases(input.stationMappings ?? [], mappingBySourceKey),
        networkEdges,
        routeMapPositions,
        stationExits: input.stationExits ?? [],
        facilities,
        stationFacilityEvidence,
        ...transitScheduleWithProvenance,
        officialOdFareQuotes,
        routeServiceArtifactEvidence,
        movementPathCandidates: movementCandidates,
        stationAccessibilitySummaries: input.stationAccessibilitySummaries ?? [],
        routeRegressionScope: input.routeRegressionScope,
        representativeRouteRegressions: input.representativeRouteRegressions ?? [],
      },
    ],
  };
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
