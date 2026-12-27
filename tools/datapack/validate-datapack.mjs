#!/usr/bin/env node
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";

import { optionalNonNegativeIntCliArg } from "../lib/cli-args.mjs";
import { sha256 } from "../lib/hash.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { stagedPackPath, validateManifest } from "./lib/manifest-validation.mjs";
import { officialOdFareAdmissionsBySource } from "./lib/official-od-fare-evidence.mjs";
import {
  assertServerRouteCoverageConsumed,
  coverageNodeId,
  isAuthorizedServerRouteCoverageGap,
  optionalPositiveIntegerArgument,
  packSignature,
  parseArgs,
  parseServerRouteCoverageEvidence,
  parseServerRouteCoverageProvenance,
  representativeRouteRegressionSignature,
  requireArg,
} from "./lib/validate-datapack-signatures.mjs";
import {
  assertClaimedStationLinesHaveRouteEndpoints,
  resolveRoutePresenceScope,
  validateProductionFacilityProvenance,
  validateProductionInternalRouteEdgeProvenance,
  validateProductionNetworkEdgeProvenance,
  validateProductionStationFacilityEvidence,
  validateProductionStationPathwayEdgeProvenance,
} from "./lib/validate-production-provenance.mjs";
import {
  loadLineConsistLengths,
  validateStationCarDoorHints,
  validateStationPathwayReachability,
  validateStationPathways,
} from "./validators/rules/accessibility-facilities.mjs";
import {
  stationLineNodeFromEdgeEndpoint,
  validateNetworkEdgeReferences,
  validateProductionRideEdgeAdjacency,
  validateProductionRideEdgeSpeed,
  validateRepresentativeRouteRegressions,
} from "./validators/rules/graph-topology.mjs";
import {
  validateMinimumTableRows,
  validateNoRealtimePayloadTables,
  validateRegionalQualityMetricsMatchDatabase,
  validateSqliteHeaderAndTables,
} from "./validators/rules/schema.mjs";
import {
  DEFAULT_CALENDAR_HORIZON_DAYS,
  DEFAULT_MAX_HIGH_SPEED_RAIL_KMH,
  DEFAULT_MAX_SUBWAY_SPEED_KMH,
  assertLaunchScopeLinesHaveTimetableTrips,
  validateCalendarHorizon,
  validateTransitSchedule,
} from "./validators/rules/timetable-service.mjs";
import {
  validateCatalogLineI18nMetadataIfPresent,
  validateFareTables,
  validateOfficialOdFareQuotes,
} from "./validators/rules/transfer-fare.mjs";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const manifestPath = path.resolve(requireArg(args, "manifest"));
  const root = path.resolve(requireArg(args, "root"));
  const requireProduction = args["require-production"] === true;
  const coverageEvidencePath = args["server-route-coverage-evidence"];
  const coverageProvenancePath = args["server-route-coverage-provenance"];
  if ((coverageEvidencePath || coverageProvenancePath) && (!coverageEvidencePath || !coverageProvenancePath || !requireProduction)) {
    throw new Error("server route coverage evidence and provenance require --require-production");
  }
  const serverRouteCoverageEvidence = coverageEvidencePath
    ? {
      report: parseServerRouteCoverageEvidence(await readFile(path.resolve(coverageEvidencePath))),
      provenance: parseServerRouteCoverageProvenance(await readFile(path.resolve(coverageProvenancePath))),
      consumptionCount: 0,
    }
    : null;
  const releasesTarget = args["releases-target"] === true;
  const maxPublicCatalogUserVersion = optionalPositiveIntegerArgument(
    args["max-public-catalog-user-version"],
    "--max-public-catalog-user-version",
  );
  const calendarHorizonAsOf = args["calendar-horizon-as-of"] ?? null;
  const calendarHorizonDays = optionalNonNegativeIntCliArg(
    args["calendar-horizon-days"],
    "--calendar-horizon-days",
    DEFAULT_CALENDAR_HORIZON_DAYS,
  );
  const calendarHorizonMode = args["calendar-horizon-mode"] ?? (calendarHorizonAsOf ? "error" : "off");
  const calendarHorizon = calendarHorizonAsOf
    ? {
      asOfDate: calendarHorizonAsOf,
      minHorizonDays: calendarHorizonDays,
      mode: calendarHorizonMode,
      emitStderr: calendarHorizonMode === "warn",
    }
    : null;
  const semanticMode = args["semantic-mode"] ?? "off";
  if (!["off", "warn", "error"].includes(semanticMode)) {
    throw new Error(`--semantic-mode must be off, warn, or error: ${semanticMode}`);
  }
  const semanticValidation = semanticMode === "off"
    ? null
    : { mode: semanticMode, emitStderr: semanticMode === "warn" };
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const officialOdFareAdmissions = officialOdFareAdmissionsBySource(JSON.parse(
    await readFile(path.join(import.meta.dirname, "official-od-fare-admission.json"), "utf8"),
  ));
  validateManifest(manifest, { requireProduction, releasesTarget });
  const routePresence = resolveRoutePresenceScope({
    requireProduction,
    provenance: serverRouteCoverageEvidence?.provenance ?? null,
  });

  const temporaryDir = await mkdtemp(path.join(tmpdir(), "easysubway-datapack-validate-"));
  try {
    for (const pack of manifest.packs) {
      await validatePack(root, temporaryDir, pack, manifest.manifestVersion ?? 1, {
        requireProduction,
        maxPublicCatalogUserVersion,
        officialOdFareAdmission: officialOdFareAdmissions,
        serverRouteCoverageEvidence,
        routePresence,
        calendarHorizon,
        semanticValidation,
      });
    }
    assertServerRouteCoverageConsumed(serverRouteCoverageEvidence);
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}

async function validatePack(
  root,
  temporaryDir,
  pack,
  manifestVersion,
  {
    requireProduction = false,
    maxPublicCatalogUserVersion = null,
    officialOdFareAdmission = null,
    serverRouteCoverageEvidence = null,
    routePresence = null,
    calendarHorizon = null,
    semanticValidation = null,
  } = {},
) {
  const compressedPath = localPackPathForUrl(root, pack);
  const compressedBytes = await readFile(compressedPath);
  if (compressedBytes.length !== pack.sizeBytes) {
    throw new Error(`${pack.id}@${pack.version} sizeBytes mismatch: ${compressedBytes.length}`);
  }
  const compressedSha = sha256(compressedBytes);
  if (compressedSha !== pack.sha256) {
    throw new Error(`${pack.id}@${pack.version} compressed checksum mismatch: ${compressedSha}`);
  }

  const sqliteBytes = gunzipWithLimit(compressedBytes, {
    maxOutputLength: 512 * 1024 * 1024,
    label: `${pack.id}@${pack.version} pack`,
  });
  const sqliteSha = sha256(sqliteBytes);
  if (sqliteSha !== pack.sqliteSha256) {
    throw new Error(`${pack.id}@${pack.version} sqlite checksum mismatch: ${sqliteSha}`);
  }
  const signature = packSignature(pack, manifestVersion);
  if (
    pack.signature.algorithm !== signature.algorithm ||
    pack.signature.value !== signature.value
  ) {
    throw new Error(`${pack.id}@${pack.version} signature mismatch`);
  }
  const routeRegressionSignature = representativeRouteRegressionSignature(pack, signature.matchedPublicKey);
  if (
    pack.representativeRouteRegressionSignature.algorithm !== routeRegressionSignature.algorithm ||
    pack.representativeRouteRegressionSignature.value !== routeRegressionSignature.value
  ) {
    throw new Error(`${pack.id}@${pack.version} representativeRouteRegressionSignature mismatch`);
  }

  const sqlitePath = path.join(temporaryDir, `${pack.id}-v${pack.version}.sqlite`);
  await writeFile(sqlitePath, sqliteBytes);
  validateSqlite(sqlitePath, pack, {
    requireProduction,
    maxPublicCatalogUserVersion,
    officialOdFareAdmission,
    serverRouteCoverageEvidence,
    routePresence,
    calendarHorizon,
    semanticValidation,
  });
}

function localPackPathForUrl(root, pack) {
  if (/^https:\/\//.test(pack.url)) {
    return path.join(root, stagedPackPath(pack));
  }
  return path.join(root, pack.url);
}

function validateSqlite(
  sqlitePath,
  pack,
  {
    requireProduction,
    maxPublicCatalogUserVersion = null,
    officialOdFareAdmission = null,
    serverRouteCoverageEvidence = null,
    routePresence = null,
    calendarHorizon = null,
    semanticValidation = null,
  },
) {
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    validateSqliteHeaderAndTables(database, pack, { maxPublicCatalogUserVersion });
    validateNoRealtimePayloadTables(database, pack);
    validateNetworkEdgeReferences(database, pack);
    validateTransitSchedule(database, pack, routePresence, semanticValidation ?? {});
    if (calendarHorizon) {
      validateCalendarHorizon(database, pack, calendarHorizon);
    }
    validateFareTables(database, pack);
    validateOfficialOdFareQuotes(database, pack, officialOdFareAdmission);
    validateCatalogLineI18nMetadataIfPresent(database, pack);
    validateStationPathways(database, pack);
    if (semanticValidation && semanticValidation.mode !== "off") {
      validateStationPathwayReachability(database, pack, semanticValidation);
    }
    validateStationCarDoorHints(database, pack);
    const productionCoverageError = validateProductionNetworkEdgeProvenance(database, pack, serverRouteCoverageEvidence, routePresence);
    validateProductionInternalRouteEdgeProvenance(database, pack);
    validateProductionStationPathwayEdgeProvenance(database, pack);
    validateProductionFacilityProvenance(database, pack);
    validateProductionStationFacilityEvidence(database, pack);
    validateRegionalQualityMetricsMatchDatabase(database, pack);
    validateRepresentativeRouteRegressions(database, pack);
    validateProductionRideEdgeSpeed(database, pack);
    validateProductionRideEdgeAdjacency(database, pack, requireProduction);
    validateMinimumTableRows(database, pack);
    if (productionCoverageError) {
      throw productionCoverageError;
    }
  } finally {
    database.close();
  }
}

export {
  DEFAULT_CALENDAR_HORIZON_DAYS,
  DEFAULT_MAX_HIGH_SPEED_RAIL_KMH,
  DEFAULT_MAX_SUBWAY_SPEED_KMH,
  assertClaimedStationLinesHaveRouteEndpoints,
  assertLaunchScopeLinesHaveTimetableTrips,
  assertServerRouteCoverageConsumed,
  coverageNodeId,
  isAuthorizedServerRouteCoverageGap,
  loadLineConsistLengths,
  parseArgs,
  parseServerRouteCoverageEvidence,
  parseServerRouteCoverageProvenance,
  resolveRoutePresenceScope,
  stationLineNodeFromEdgeEndpoint,
  validateCalendarHorizon,
  validateProductionRideEdgeAdjacency,
  validateSqlite,
  validateStationCarDoorHints,
  validateStationPathwayReachability,
  validateTransitSchedule,
};

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
