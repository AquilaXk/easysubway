#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import {
  validateManifest,
  stagedPackPath,
} from "./lib/manifest-validation.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  officialOdFareAdmissionsBySource,
  officialOdFareQuoteSetHash,
} from "./lib/official-od-fare-evidence.mjs";
import { SERVICE_DAY_BOUNDARY_SECONDS } from "./lib/service-day-seconds.mjs";
import { codepointCompare, utf8ByteCompare } from "../lib/codepoint-compare.mjs";
import {
  assertServerRouteCoverageConsumed,
  coverageNodeId,
  hasTable,
  isAuthorizedServerRouteCoverageGap,
  isNonStepFreePathwayEdge,
  optionalPositiveIntegerArgument,
  packSignature,
  parseArgs,
  parseServerRouteCoverageEvidence,
  parseServerRouteCoverageProvenance,
  representativeRouteRegressionSignature,
  requireArg,
} from "./lib/validate-datapack-signatures.mjs";
import {
  normalizedEdgeType,
  stationLineNodeFromEdgeEndpoint,
  validateNetworkEdgeFacilityReferences,
  validateNetworkEdgeStationLineEndpoints,
  validateProductionRideEdgeAdjacency,
  validateProductionRideEdgeSpeed,
  validateRepresentativeRouteRegressions,
} from "./lib/validate-route-graph.mjs";
import {
  assertClaimedStationLinesHaveRouteEndpoints,
  resolveRoutePresenceScope,
  validateProductionFacilityProvenance,
  validateProductionInternalRouteEdgeProvenance,
  validateProductionNetworkEdgeProvenance,
  validateProductionStationFacilityEvidence,
  validateProductionStationPathwayEdgeProvenance,
} from "./lib/validate-production-provenance.mjs";

const allowedRealtimeDatapackTables = new Set([
  "realtime_provider_line_mappings",
  "realtime_provider_station_mappings",
]);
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
  const calendarHorizonDays = args["calendar-horizon-days"] !== undefined
    ? optionalNonNegativeIntegerArgument(args["calendar-horizon-days"], "--calendar-horizon-days")
    : DEFAULT_CALENDAR_HORIZON_DAYS;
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
    const quickCheck = database.prepare("PRAGMA quick_check").all();
    if (quickCheck.some((row) => row.quick_check !== "ok")) {
      throw new Error(`${pack.id}@${pack.version} PRAGMA quick_check failed`);
    }

    const foreignKeyRows = database.prepare("PRAGMA foreign_key_check").all();
    if (foreignKeyRows.length > 0) {
      throw new Error(`${pack.id}@${pack.version} PRAGMA foreign_key_check failed`);
    }

    const metadata = database.prepare("SELECT value FROM catalog_metadata WHERE key = 'schemaVersion'").get();
    if (!metadata || metadata.value !== pack.schemaVersion) {
      throw new Error(`${pack.id}@${pack.version} schemaVersion mismatch`);
    }
    const userVersion = database.prepare("PRAGMA user_version").get().user_version;
    const manifestSchemaVersion = Number(pack.schemaVersion);
    if (!Number.isInteger(manifestSchemaVersion) || manifestSchemaVersion <= 0) {
      throw new Error(`${pack.id}@${pack.version} schemaVersion must be a positive integer string`);
    }
    if (userVersion < manifestSchemaVersion) {
      throw new Error(`${pack.id}@${pack.version} PRAGMA user_version mismatch`);
    }
    if (
      maxPublicCatalogUserVersion !== null &&
      userVersion > maxPublicCatalogUserVersion
    ) {
      throw new Error(
        `${pack.id}@${pack.version} catalog user_version ${userVersion} exceeds public compatibility maximum ${maxPublicCatalogUserVersion}`,
      );
    }

    const existingTables = new Set(
      database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((row) => row.name),
    );
    for (const tableName of pack.requiredTables) {
      if (!existingTables.has(tableName)) {
        throw new Error(`${pack.id}@${pack.version} missing required table: ${tableName}`);
      }
    }

    validateNoRealtimePayloadTables(database, pack);
    validateNetworkEdgeReferences(database, pack);
    validateTransitSchedule(database, pack, routePresence, semanticValidation ?? {});
    if (calendarHorizon) {
      validateCalendarHorizon(database, pack, calendarHorizon);
    }
    validateFareTables(database, pack);
    validateOfficialOdFareQuotes(database, pack, officialOdFareAdmission);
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

    for (const [tableName, minimumRows] of Object.entries(pack.minimumTableRows ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tableName)) {
        throw new Error(`${pack.id}@${pack.version} invalid table name in minimumTableRows: ${tableName}`);
      }
      const row = database.prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`).get();
      if (row.count < minimumRows) {
        throw new Error(`${pack.id}@${pack.version} ${tableName} row count ${row.count} is below ${minimumRows}`);
      }
    }
    if (productionCoverageError) {
      throw productionCoverageError;
    }
  } finally {
    database.close();
  }
}

function validateFareTables(database, pack) {
  if (!hasTable(database, "fare_zones")) {
    return;
  }
  const fareZoneCount = database.prepare("SELECT COUNT(*) AS count FROM fare_zones").get().count;
  const fareRuleCount = database.prepare("SELECT COUNT(*) AS count FROM fare_rules").get().count;
  const stationFareZoneCount = database.prepare("SELECT COUNT(*) AS count FROM station_fare_zones").get().count;
  if (fareZoneCount === 0 && fareRuleCount === 0 && stationFareZoneCount === 0) {
    return;
  }
  if (fareZoneCount === 0) {
    throw new Error(`${pack.id}@${pack.version} fare rules require at least one fare_zones row`);
  }
  if (fareRuleCount === 0) {
    throw new Error(`${pack.id}@${pack.version} fare zones require at least one fare_rules row`);
  }

  const zonesWithoutRules = database
    .prepare(
      `
      SELECT z.id
      FROM fare_zones z
      LEFT JOIN fare_rules r ON r.zone_id = z.id
      WHERE r.id IS NULL
      ORDER BY z.id
    `,
    )
    .all();
  if (zonesWithoutRules.length > 0) {
    throw new Error(`${pack.id}@${pack.version} fare zone has no rule: ${zonesWithoutRules[0].id}`);
  }

  const unmapped = database
    .prepare(
      `
      SELECT sl.station_id, sl.line_id
      FROM station_lines sl
      LEFT JOIN station_fare_zones sfz
        ON sfz.station_id = sl.station_id AND sfz.line_id = sl.line_id
      WHERE sfz.zone_id IS NULL
      ORDER BY sl.station_id, sl.line_id
    `,
    )
    .all();
  if (unmapped.length > 0) {
    const first = unmapped[0];
    throw new Error(`${pack.id}@${pack.version} fare zone mapping missing: ${first.station_id}/${first.line_id}`);
  }
}

function validateOfficialOdFareQuotes(database, pack, admissions) {
  if (!hasTable(database, "official_od_fare_quotes")) return;
  const rows = database.prepare("SELECT * FROM official_od_fare_quotes").all();
  if (rows.length === 0) return;
  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  validateOfficialOdFareQuoteRows(rows, sourceIds, admissions, pack);
  validateOfficialOdFareQuoteSets(rows, admissions, pack);
}

function validateOfficialOdFareQuoteRows(rows, sourceIds, admissions, pack) {
  for (const row of rows) {
    const admission = admissions?.get(row.source_id);
    if (admission?.decision !== "APPROVED") {
      throw new Error(`${pack.id}@${pack.version} official OD fare admission is not approved`);
    }
    if (row.origin_station_id === row.destination_station_id) {
      throw new Error(`${pack.id}@${pack.version} official OD fare endpoints must be distinct`);
    }
    if (!sourceIds.has(row.source_id)) {
      throw new Error(`${pack.id}@${pack.version} official OD fare source_id is not in sourceInventory`);
    }
    if (row.snapshot_id !== admission.snapshotId) {
      throw new Error(`${pack.id}@${pack.version} official OD fare snapshot_id must match admission`);
    }
    if (row.mapping_ledger_hash !== admission.fareStationLineMappingLedgerHash) {
      throw new Error(`${pack.id}@${pack.version} official OD fare mapping_ledger_hash must match admission`);
    }
    for (const field of [
      "gnrl_card_fare",
      "gnrl_cash_fare",
      "yung_card_fare",
      "yung_cash_fare",
      "child_card_fare",
      "child_cash_fare",
    ]) {
      if (!Number.isSafeInteger(row[field]) || row[field] < 0) {
        throw new Error(`${pack.id}@${pack.version} official OD fare ${field} must be a non-negative integer`);
      }
    }
  }
}

function validateOfficialOdFareQuoteSets(rows, admissions, pack) {
  const rowsBySourceId = new Map();
  for (const row of rows) {
    let sourceRows = rowsBySourceId.get(row.source_id);
    if (!sourceRows) {
      sourceRows = [];
      rowsBySourceId.set(row.source_id, sourceRows);
    }
    sourceRows.push(row);
  }
  for (const [sourceId, sourceRows] of rowsBySourceId) {
    const admission = admissions.get(sourceId);
    if (sourceRows.length !== admission.quoteCount) {
      throw new Error(`${pack.id}@${pack.version} official OD fare quote count must match admission`);
    }
    const quoteSetHash = officialOdFareQuoteSetHash(sourceRows.map((row) => ({
      originStationId: row.origin_station_id,
      destinationStationId: row.destination_station_id,
      gnrlCardFare: row.gnrl_card_fare,
      gnrlCashFare: row.gnrl_cash_fare,
      yungCardFare: row.yung_card_fare,
      yungCashFare: row.yung_cash_fare,
      childCardFare: row.child_card_fare,
      childCashFare: row.child_cash_fare,
    })));
    if (quoteSetHash !== admission.quoteSetHash) {
      throw new Error(`${pack.id}@${pack.version} official OD fare quote set hash must match admission`);
    }
  }
}

function validateNoRealtimePayloadTables(database, pack) {
  if (pack.artifactKind !== "production") {
    return;
  }
  const rows = database
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'realtime_%' ORDER BY name")
    .all();
  for (const row of rows) {
    if (!allowedRealtimeDatapackTables.has(row.name)) {
      throw new Error(`${pack.id}@${pack.version} realtime payload table is not allowed in production datapack: ${row.name}`);
    }
  }
}

function validateNetworkEdgeReferences(database, pack) {
  validateNetworkEdgeTypes(database, pack);
  validateNetworkEdgeStationLineEndpoints(database, pack);
  validateNetworkEdgeFacilityReferences(database, pack);
}

function validateNetworkEdgeTypes(database, pack) {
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

// 실측·프로토콜 제약 값: 도시철도·광역철도 구간 최고 영업속도 상한(130 km/h)과
// 고속 광역철도(GTX-A, ITX-청춘) 최고 영업속도 상한(200 km/h).
export const DEFAULT_MAX_SUBWAY_SPEED_KMH = 130;
export const DEFAULT_MAX_HIGH_SPEED_RAIL_KMH = 200;
const HIGH_SPEED_LINE_IDS = new Set(["line-8604048b6430"]); // 수도권 GTX-A

function haversineMeters(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function loadSemanticDistanceLookups(database) {
  const rideDistanceMeters = new Map();
  if (hasTable(database, "network_edges")) {
    const edgeCols = new Set(database.prepare("PRAGMA table_info(network_edges)").all().map((c) => c.name));
    if (edgeCols.has("from_node_id") && edgeCols.has("to_node_id") && edgeCols.has("distance_meters") && edgeCols.has("edge_type")) {
      for (const edge of database
        .prepare("SELECT from_node_id, to_node_id, distance_meters FROM network_edges WHERE edge_type = 'RIDE' AND distance_meters > 0")
        .all()) {
        const fromParts = String(edge.from_node_id).split(":");
        const toParts = String(edge.to_node_id).split(":");
        if (fromParts.length >= 2 && toParts.length >= 2 && fromParts[1] === toParts[1]) {
          const key = `${fromParts[0]}\0${toParts[0]}\0${fromParts[1]}`;
          const prev = rideDistanceMeters.get(key);
          if (prev === undefined || edge.distance_meters < prev) {
            rideDistanceMeters.set(key, edge.distance_meters);
          }
        }
      }
    }
  }
  const stationCoords = new Map();
  if (hasTable(database, "stations")) {
    const stationCols = new Set(database.prepare("PRAGMA table_info(stations)").all().map((c) => c.name));
    if (stationCols.has("latitude") && stationCols.has("longitude")) {
      for (const row of database
        .prepare("SELECT id, latitude, longitude FROM stations WHERE latitude IS NOT NULL AND longitude IS NOT NULL")
        .all()) {
        if (Number.isFinite(row.latitude) && Number.isFinite(row.longitude)) {
          stationCoords.set(row.id, { lat: row.latitude, lon: row.longitude });
        }
      }
    }
  }
  return { rideDistanceMeters, stationCoords };
}

function resolveInterStopDistanceMeters(fromStationId, toStationId, lineId, lookups) {
  const direct = lookups.rideDistanceMeters.get(`${fromStationId}\0${toStationId}\0${lineId}`);
  if (direct !== undefined) return direct;
  const reverse = lookups.rideDistanceMeters.get(`${toStationId}\0${fromStationId}\0${lineId}`);
  if (reverse !== undefined) return reverse;
  const fromCoord = lookups.stationCoords.get(fromStationId);
  const toCoord = lookups.stationCoords.get(toStationId);
  if (fromCoord && toCoord) {
    return haversineMeters(fromCoord.lat, fromCoord.lon, toCoord.lat, toCoord.lon);
  }
  return null;
}

function validateTransitSchedule(
  database,
  pack,
  routePresence = null,
  {
    mode: semanticMode = "off",
    maxSpeedKmh = DEFAULT_MAX_SUBWAY_SPEED_KMH,
    maxHighSpeedKmh = DEFAULT_MAX_HIGH_SPEED_RAIL_KMH,
    warnings = null,
    emitStderr = false,
  } = {},
) {
  if (!["off", "warn", "error"].includes(semanticMode)) {
    throw new Error(`semanticValidation mode must be off, warn, or error: ${semanticMode}`);
  }
  if (!hasTable(database, "transit_trips")) {
    return { semanticIssues: [] };
  }
  const runSemantics = semanticMode !== "off";
  const semanticIssues = [];
  const distanceLookups = runSemantics ? loadSemanticDistanceLookups(database) : null;
  const tripCols = new Set(database.prepare("PRAGMA table_info(transit_trips)").all().map((c) => c.name));
  const hasTrainNoCol = tripCols.has("train_no");
  const hasServiceClassCol = tripCols.has("service_class");

  const calendars = new Map(
    database
      .prepare(
        `
        SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
               start_date, end_date
        FROM service_calendars
      `,
      )
      .all()
      .map((row) => [row.service_id, row]),
  );
  const calendarDateAddsByService = new Map();
  if (hasTable(database, "service_calendar_dates")) {
    for (const row of database
      .prepare("SELECT service_id, date FROM service_calendar_dates WHERE exception_type = 1")
      .all()) {
      const dates = calendarDateAddsByService.get(row.service_id) ?? [];
      dates.push(row.date);
      calendarDateAddsByService.set(row.service_id, dates);
    }
  }
  const routes = new Map(
    database
      .prepare("SELECT id, line_id FROM transit_routes")
      .all()
      .map((row) => [row.id, row]),
  );
  const tripSelect = [
    "id",
    "route_id",
    "service_id",
    ...(hasTrainNoCol ? ["train_no"] : []),
    ...(hasServiceClassCol ? ["service_class"] : []),
  ].join(", ");
  const trips = database
    .prepare(`SELECT ${tripSelect} FROM transit_trips ORDER BY id`)
    .all();
  // PRIMARY KEY (trip_id, stop_sequence) B-tree 순서대로 단일 스트리밍 패스 병합 조인해
  // trip별 N+1 쿼리·statement 재컴파일과 assertLaunchScopeLinesHaveTimetableTrips 중복 스캔을 제거한다.
  // MobilityData 의미 검증(구간 속도 상한, 0초 역간 이동, 열차번호 시간 겹침)도 같은 단일 패스에 얹는다.
  const stopTimesIter = database
    .prepare(
      `
      SELECT trip_id, stop_sequence, station_id, line_id, arrival_seconds, departure_seconds
      FROM transit_stop_times
      ORDER BY trip_id, stop_sequence
    `,
    )
    .iterate();
  let currentStop = stopTimesIter.next();
  const tripCountByLine = new Map();
  const stopTimeCountByLine = new Map();
  const trainIntervalsByKey = runSemantics && hasTrainNoCol ? new Map() : null;
  try {
    for (const trip of trips) {
      const calendar = calendars.get(trip.service_id);
      if (!calendar || !serviceCalendarHasActiveDate(calendar, calendarDateAddsByService.get(trip.service_id) ?? [])) {
        throw new Error(`${pack.id}@${pack.version} transit_trips service_id is not active: ${trip.id}`);
      }
      const route = routes.get(trip.route_id);
      if (!route) {
        throw new Error(`${pack.id}@${pack.version} transit_trips route_id is missing: ${trip.id}`);
      }
      tripCountByLine.set(route.line_id, (tripCountByLine.get(route.line_id) ?? 0) + 1);
      while (!currentStop.done && utf8ByteCompare(currentStop.value.trip_id, trip.id) < 0) {
        const orphanLineId = currentStop.value.line_id;
        stopTimeCountByLine.set(orphanLineId, (stopTimeCountByLine.get(orphanLineId) ?? 0) + 1);
        currentStop = stopTimesIter.next();
      }
      let stopCount = 0;
      let previousSequence = 0;
      let previousDeparture = -1;
      let previousStationId = null;
      let firstStopSeconds = null;
      let lastStopSeconds = null;
      let firstViolation = null;
      const speedLimitKmh =
        (hasServiceClassCol && trip.service_class === "ITX_CHEONGCHUN") || HIGH_SPEED_LINE_IDS.has(route.line_id)
          ? maxHighSpeedKmh
          : maxSpeedKmh;
      while (!currentStop.done && currentStop.value.trip_id === trip.id) {
        const stopTime = currentStop.value;
        stopCount += 1;
        stopTimeCountByLine.set(stopTime.line_id, (stopTimeCountByLine.get(stopTime.line_id) ?? 0) + 1);
        if (firstStopSeconds === null) firstStopSeconds = stopTime.arrival_seconds;
        lastStopSeconds = stopTime.departure_seconds;
        if (firstViolation === null) {
          if (stopTime.stop_sequence <= previousSequence) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times stop_sequence must be strictly increasing: ${trip.id}`;
          } else if (stopTime.arrival_seconds > stopTime.departure_seconds) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times arrival_seconds must be <= departure_seconds: ${trip.id}`;
          } else if (stopTime.arrival_seconds < previousDeparture) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times must be monotonic: ${trip.id}`;
          } else if (stopTime.arrival_seconds < SERVICE_DAY_BOUNDARY_SECONDS || stopTime.departure_seconds < SERVICE_DAY_BOUNDARY_SECONDS) {
            // #918: 03:00(운행일 경계) 전 시각은 전날 운행일의 24시 이후 초로 실어야 한다. 0시대 값이 남으면 기관과 상관없이 거부한다.
            firstViolation = `${pack.id}@${pack.version} transit_stop_times must not precede the 03:00 service-day boundary: ${trip.id}`;
          } else if (stopTime.line_id !== route.line_id) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times line_id must match route line_id: ${trip.id}`;
          } else if (runSemantics && previousStationId !== null && stopTime.station_id !== previousStationId) {
            const hopSeconds = stopTime.arrival_seconds - previousDeparture;
            if (hopSeconds <= 0) {
              semanticIssues.push({
                code: "TRANSIT_ZERO_DURATION_HOP",
                detail: `${pack.id}@${pack.version} transit_stop_times has 0s non-same-station hop: ${trip.id} (${previousStationId} -> ${stopTime.station_id})`,
              });
            } else {
              const distMeters = resolveInterStopDistanceMeters(
                previousStationId,
                stopTime.station_id,
                route.line_id,
                distanceLookups,
              );
              if (distMeters !== null && distMeters > 0) {
                const speedKmh = (distMeters / 1000) / (hopSeconds / 3600);
                if (speedKmh > speedLimitKmh) {
                  semanticIssues.push({
                    code: "TRANSIT_SPEED_EXCEEDS_BOUND",
                    detail: `${pack.id}@${pack.version} transit_stop_times speed ${speedKmh.toFixed(1)} km/h exceeds ${speedLimitKmh} km/h: ${trip.id} (${previousStationId} -> ${stopTime.station_id}, ${Math.round(distMeters)}m/${hopSeconds}s)`,
                  });
                }
              }
            }
          }
          previousSequence = stopTime.stop_sequence;
          previousDeparture = stopTime.departure_seconds;
          previousStationId = stopTime.station_id;
        }
        currentStop = stopTimesIter.next();
      }
      if (stopCount < 2) {
        throw new Error(`${pack.id}@${pack.version} transit_trips must have at least 2 stop_times: ${trip.id}`);
      }
      if (firstViolation !== null) {
        throw new Error(firstViolation);
      }
      if (trainIntervalsByKey !== null && typeof trip.train_no === "string" && trip.train_no.trim() !== "") {
        const trainKey = `${trip.service_id}\0${route.line_id}\0${trip.train_no.trim()}`;
        let list = trainIntervalsByKey.get(trainKey);
        if (!list) {
          list = [];
          trainIntervalsByKey.set(trainKey, list);
        }
        list.push({ tripId: trip.id, start: firstStopSeconds, end: lastStopSeconds });
      }
    }
    while (!currentStop.done) {
      const remainingLineId = currentStop.value.line_id;
      stopTimeCountByLine.set(remainingLineId, (stopTimeCountByLine.get(remainingLineId) ?? 0) + 1);
      currentStop = stopTimesIter.next();
    }
  } finally {
    stopTimesIter.return?.();
  }

  if (trainIntervalsByKey !== null) {
    for (const [trainKey, intervals] of trainIntervalsByKey) {
      if (intervals.length < 2) continue;
      intervals.sort((a, b) => a.start - b.start || a.end - b.end || codepointCompare(a.tripId, b.tripId));
      let active = intervals[0];
      for (let i = 1; i < intervals.length; i += 1) {
        const curr = intervals[i];
        if (curr.start < active.end) {
          const [serviceId, lineId, trainNo] = trainKey.split("\0");
          semanticIssues.push({
            code: "TRANSIT_TRAIN_INTERVAL_OVERLAP",
            detail: `${pack.id}@${pack.version} overlapping train_no interval (${serviceId}/${lineId}/${trainNo}): ${active.tripId}[${active.start}..${active.end}] overlaps ${curr.tripId}[${curr.start}..${curr.end}]`,
          });
        }
        if (curr.end > active.end) {
          active = curr;
        }
      }
    }
  }

  if (semanticIssues.length > 0) {
    if (semanticMode === "error") {
      throw new Error(semanticIssues[0].detail);
    }
    for (const issue of semanticIssues) {
      warnings?.push(issue);
      if (emitStderr) {
        process.stderr.write(`WARN [${issue.code}] ${issue.detail}\n`);
      }
    }
  }

  if (hasTable(database, "transit_frequencies")) {
    const frequencies = database
      .prepare("SELECT trip_id, start_time_seconds, end_time_seconds, headway_seconds FROM transit_frequencies")
      .all();
    const tripIds = new Set(trips.map((trip) => trip.id));
    for (const frequency of frequencies) {
      if (!tripIds.has(frequency.trip_id)) {
        throw new Error(`${pack.id}@${pack.version} transit_frequencies trip_id is missing: ${frequency.trip_id}`);
      }
      if (frequency.end_time_seconds <= frequency.start_time_seconds || frequency.headway_seconds <= 0) {
        throw new Error(`${pack.id}@${pack.version} transit_frequencies time range is invalid: ${frequency.trip_id}`);
      }
    }
  }

  if (routePresence !== null) {
    assertLaunchScopeLinesHaveTimetableTrips({
      database,
      pack,
      nationwide: routePresence.nationwide,
      tripCountByLine,
      stopTimeCountByLine,
    });
  }
  return { semanticIssues };
}

export function assertLaunchScopeLinesHaveTimetableTrips({
  database,
  pack,
  nationwide,
  tripCountByLine = null,
  stopTimeCountByLine = null,
}) {
  if (typeof nationwide !== "boolean") {
    throw new Error("launch-scope line timetable presence nationwide flag is required");
  }
  if (!nationwide) return;
  const launchScopeLineIds = [
    ...new Set([
      ...(hasTable(database, "lines")
        ? database.prepare("SELECT id FROM lines ORDER BY id").all().map((row) => row.id)
        : []),
      ...(pack.lines ?? []).map((line) => line.id),
      ...(pack.verifiedAccessibilityScope?.includedLineIds ?? []),
    ]),
  ].sort(codepointCompare);
  const resolvedTripCounts = tripCountByLine ?? new Map(
    database
      .prepare(
        `
        SELECT r.line_id AS line_id, COUNT(t.id) AS trip_count
        FROM transit_routes r
        JOIN transit_trips t ON t.route_id = r.id
        GROUP BY r.line_id
      `,
      )
      .all()
      .map((row) => [row.line_id, Number(row.trip_count)]),
  );
  const resolvedStopTimeCounts = stopTimeCountByLine ?? new Map(
    database
      .prepare(
        `
        SELECT line_id, COUNT(*) AS stop_time_count
        FROM transit_stop_times
        GROUP BY line_id
      `,
      )
      .all()
      .map((row) => [row.line_id, Number(row.stop_time_count)]),
  );
  const missingLineIds = launchScopeLineIds.filter(
    (lineId) => (resolvedTripCounts.get(lineId) ?? 0) === 0 || (resolvedStopTimeCounts.get(lineId) ?? 0) === 0,
  );
  if (missingLineIds.length > 0) {
    throw new Error(
      `${pack.id}@${pack.version} launch-scope line has 0 transit_trips: ${missingLineIds.length} (${missingLineIds.join(", ")})`,
    );
  }
}

// 운영 안전 제약 값: 연말·개정기 달력 만료 최소 D-30(30일) 전에 조기 감지한다.
export const DEFAULT_CALENDAR_HORIZON_DAYS = 30;
const YYYYMMDD_RE = /^(\d{4})(\d{2})(\d{2})$/u;

function optionalNonNegativeIntegerArgument(value, flagName) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${flagName} must be a non-negative integer`);
  }
  return parsed;
}

function parseYyyymmddUtc(value, label) {
  const match = typeof value === "string" ? YYYYMMDD_RE.exec(value) : null;
  if (!match) {
    throw new Error(`${label} must be YYYYMMDD: ${value}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const millis = Date.UTC(year, month - 1, day);
  const date = new Date(millis);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`${label} is not a valid calendar date: ${value}`);
  }
  return millis;
}

function addCalendarDaysYyyymmdd(yyyymmdd, days) {
  const millis = parseYyyymmddUtc(yyyymmdd, "asOfDate");
  const shifted = new Date(millis + days * 86_400_000);
  return [
    String(shifted.getUTCFullYear()).padStart(4, "0"),
    String(shifted.getUTCMonth() + 1).padStart(2, "0"),
    String(shifted.getUTCDate()).padStart(2, "0"),
  ].join("");
}

export function validateCalendarHorizon(
  database,
  pack,
  {
    asOfDate,
    minHorizonDays = DEFAULT_CALENDAR_HORIZON_DAYS,
    mode = "error",
    warnings = null,
    emitStderr = false,
  } = {},
) {
  if (!["off", "warn", "error"].includes(mode)) {
    throw new Error(`calendarHorizon mode must be off, warn, or error: ${mode}`);
  }
  if (mode === "off" || !hasTable(database, "service_calendars")) {
    return {
      ok: true,
      asOfDate: asOfDate ?? null,
      minHorizonDays,
      requiredEndDate: null,
      maxCalendarEndDate: null,
      feedEndDate: null,
      issues: [],
    };
  }
  if (!Number.isSafeInteger(minHorizonDays) || minHorizonDays < 0) {
    throw new Error(`calendarHorizon minHorizonDays must be a non-negative integer: ${minHorizonDays}`);
  }
  const requiredEndDate = addCalendarDaysYyyymmdd(asOfDate, minHorizonDays);
  const calendarDateAddsByService = new Map();
  if (hasTable(database, "service_calendar_dates")) {
    for (const row of database
      .prepare("SELECT service_id, date FROM service_calendar_dates WHERE exception_type = 1")
      .all()) {
      const dates = calendarDateAddsByService.get(row.service_id) ?? [];
      dates.push(row.date);
      calendarDateAddsByService.set(row.service_id, dates);
    }
  }
  let maxCalendarEndDate = null;
  for (const calendar of database
    .prepare(
      `
      SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
             start_date, end_date
      FROM service_calendars
      ORDER BY service_id
    `,
    )
    .all()) {
    if (!serviceCalendarHasActiveDate(calendar, calendarDateAddsByService.get(calendar.service_id) ?? [])) {
      continue;
    }
    if (maxCalendarEndDate === null || calendar.end_date > maxCalendarEndDate) {
      maxCalendarEndDate = calendar.end_date;
    }
  }

  let feedEndDate = null;
  if (hasTable(database, "transit_feed_info")) {
    const feedRow = database.prepare("SELECT feed_end_date FROM transit_feed_info WHERE id = 1").get();
    if (feedRow?.feed_end_date) {
      feedEndDate = feedRow.feed_end_date;
    }
  }

  const issues = [];
  if (maxCalendarEndDate === null || maxCalendarEndDate < requiredEndDate) {
    issues.push({
      code: "CALENDAR_HORIZON_SHORT",
      detail: `${pack.id}@${pack.version} service_calendars active horizon expires within ${minHorizonDays} days: max_end_date=${maxCalendarEndDate ?? "NONE"} < required=${requiredEndDate} (as_of=${asOfDate})`,
    });
  }
  if (feedEndDate !== null && feedEndDate < requiredEndDate) {
    issues.push({
      code: "FEED_INFO_HORIZON_SHORT",
      detail: `${pack.id}@${pack.version} transit_feed_info.feed_end_date expires within ${minHorizonDays} days: feed_end_date=${feedEndDate} < required=${requiredEndDate} (as_of=${asOfDate})`,
    });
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

  return {
    ok: issues.length === 0,
    asOfDate,
    minHorizonDays,
    requiredEndDate,
    maxCalendarEndDate,
    feedEndDate,
    issues,
  };
}

function serviceCalendarHasActiveDate(calendar, addedDates) {
  if (calendar.start_date > calendar.end_date) {
    return false;
  }
  if (addedDates.some((date) => calendar.start_date <= date && date <= calendar.end_date)) {
    return true;
  }
  return [
    calendar.monday,
    calendar.tuesday,
    calendar.wednesday,
    calendar.thursday,
    calendar.friday,
    calendar.saturday,
    calendar.sunday,
  ].some((value) => value === 1);
}

function validateStationPathways(database, pack) {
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

// 빠른하차 칸/문 힌트(station_car_door_hints)의 애플리케이션 레벨 방어 검증.
// station_car_door_hints는 데이터 적재가 후속 PR로 예정되어 있어 아직 required table로
// 편입하지 않는다 — 테이블이 없으면(적재 전 pack) 스킵한다.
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
    readFileSync(path.join(import.meta.dirname, "line-consist-lengths.json"), "utf8"),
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
    // FK 정합은 PRAGMA foreign_key_check가 1차로 잡지만, station-line 참조 정합을
    // 명시적으로 재확인한다(방어적 계층 원칙).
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
 * 같은 station_id 안의 pathway 노드들이 서로 단절된 연결 요소로 나뉘면 보고·거부한다.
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
      // 역 내부 pathway 연결 요소 판정은 무방향 도달 가능성(약연결)을 확인한다.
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

function validateRegionalQualityMetricsMatchDatabase(database, pack) {
  if (!hasTable(database, "stations") || !hasTable(database, "facilities") || !hasTable(database, "network_edges")) {
    return;
  }
  const stationCount = database.prepare("SELECT COUNT(DISTINCT id) AS count FROM stations").get().count;
  const coveredStationCount = database
    .prepare(`
      SELECT COUNT(DISTINCT f.station_id) AS count
      FROM facilities f
      INNER JOIN stations s ON s.id = f.station_id
    `)
    .get().count;
  const edgeCount = database.prepare("SELECT COUNT(*) AS count FROM network_edges").get().count;
  const unknownAccessibilityCount = database
    .prepare(`
      SELECT COUNT(*) AS count
      FROM network_edges
      WHERE UPPER(COALESCE(accessibility_status, 'UNKNOWN')) = 'UNKNOWN'
    `)
    .get().count;
  const expectedMetrics = {
    stationCount,
    facilityCoverageRatio: stationCount === 0 ? 0 : Number((coveredStationCount / stationCount).toFixed(4)),
    edgeCount,
    unknownAccessibilityRatio: edgeCount === 0 ? 0 : Number((unknownAccessibilityCount / edgeCount).toFixed(4)),
  };
  for (const [key, expectedValue] of Object.entries(expectedMetrics)) {
    if (pack.regionalQualityMetrics[key] !== expectedValue) {
      throw new Error(
        `${pack.id}@${pack.version} regionalQualityMetrics mismatch: ${key} ${pack.regionalQualityMetrics[key]} != ${expectedValue}`,
      );
    }
  }
}


export {
  assertClaimedStationLinesHaveRouteEndpoints,
  assertServerRouteCoverageConsumed,
  coverageNodeId,
  isAuthorizedServerRouteCoverageGap,
  parseArgs,
  parseServerRouteCoverageEvidence,
  parseServerRouteCoverageProvenance,
  resolveRoutePresenceScope,
  stationLineNodeFromEdgeEndpoint,
  validateProductionRideEdgeAdjacency,
  validateSqlite,
  validateTransitSchedule,
};

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
