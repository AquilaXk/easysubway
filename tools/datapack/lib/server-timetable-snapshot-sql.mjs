import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { gunzipWithLimit } from "./bounded-zlib.mjs";
import { approvedLegacyGovernanceBinding } from "../legacy-source-governance.mjs";
import { codepointCompare, utf8ByteCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";

export function parseJson(bytes, label) {
  try {
    return JSON.parse(bytes);
  } catch (error) {
    throw new Error(`${label} must be valid JSON`, { cause: error });
  }
}

export function canonicalAccessibilitySql(reviewedPackBytes, sourceSnapshotsBytes, canonicalPackIdentity) {
  const fixture = parseJson(reviewedPackBytes, "reviewed production pack");
  const sourceSnapshots = parseJson(sourceSnapshotsBytes, "source snapshots");
  const pack = fixture?.packs?.find(({ id }) => id === canonicalPackIdentity.id);
  if (!pack || !Array.isArray(pack.networkEdges) || !Array.isArray(sourceSnapshots)) {
    throw new Error("canonical accessibility source is invalid");
  }
  const edges = pack.networkEdges
    .filter(({ edgeType }) => edgeType === "ENTRY" || edgeType === "EXIT")
    .sort((left, right) => codepointCompare(left.id, right.id));
  if (edges.length === 0) throw new Error("canonical accessibility source has no entry or exit edges");
  const snapshotsById = new Map(sourceSnapshots.map((row) => [row.snapshotId, row]));
  const nodes = new Map();
  const usedSnapshots = new Map();
  for (const edge of edges) {
    if (typeof edge.includesStairs !== "boolean") {
      throw new Error(`canonical accessibility edge includesStairs is invalid: ${edge.id}`);
    }
    const endpoint = accessEdgeEndpoint(edge);
    addAccessNode(nodes, endpoint.stationId, null, edge.edgeType === "ENTRY" ? edge.fromNodeId : edge.toNodeId);
    addAccessNode(nodes, endpoint.stationId, endpoint.lineId, edge.edgeType === "ENTRY" ? edge.toNodeId : edge.fromNodeId);
    const snapshot = snapshotsById.get(edge.sourceSnapshotId);
    if (!snapshot || snapshot.sourceId !== edge.sourceId) {
      throw new Error(`canonical accessibility source snapshot is missing: ${edge.id}`);
    }
    addSourceSnapshotLineage(snapshot, snapshotsById, usedSnapshots, new Set());
  }
  const snapshotStatements = [...usedSnapshots.values()]
    .map(sourceSnapshotInsert);
  const nodeStatements = [...nodes.values()]
    .sort((left, right) => codepointCompare(left.id, right.id))
    .map(accessNodeInsert);
  const edgeStatements = edges.map(accessEdgeInsert);
  const evidenceStatements = edges.map((edge) => routeEdgeEvidenceInsert(edge, accessEdgeEndpoint(edge)));
  const sql = `${[...snapshotStatements, ...nodeStatements, ...edgeStatements, ...evidenceStatements].join("\n")}\n`;
  return {
    sql,
    source: {
      materializedSqlSha256: sha256(Buffer.from(sql)),
    },
    nodeCount: nodes.size,
    edgeCount: edges.length,
    transferRuleCount: 0,
    evidenceCount: evidenceStatements.length,
  };
}

function addSourceSnapshotLineage(snapshot, snapshotsById, usedSnapshots, visiting) {
  if (usedSnapshots.has(snapshot.snapshotId)) return;
  if (visiting.has(snapshot.snapshotId)) throw new Error("canonical accessibility source snapshot lineage cycles");
  visiting.add(snapshot.snapshotId);
  if (snapshot.previousSnapshotId != null) {
    const previous = snapshotsById.get(snapshot.previousSnapshotId);
    if (!previous || previous.sourceId !== snapshot.sourceId) {
      throw new Error(`canonical accessibility source snapshot ancestor is missing: ${snapshot.snapshotId}`);
    }
    addSourceSnapshotLineage(previous, snapshotsById, usedSnapshots, visiting);
  }
  visiting.delete(snapshot.snapshotId);
  usedSnapshots.set(snapshot.snapshotId, snapshot);
}

function accessEdgeEndpoint(edge) {
  const platformNodeId = edge.edgeType === "ENTRY" ? edge.toNodeId : edge.fromNodeId;
  const stationNodeId = edge.edgeType === "ENTRY" ? edge.fromNodeId : edge.toNodeId;
  if (typeof platformNodeId !== "string" || typeof stationNodeId !== "string") {
    throw new Error(`canonical accessibility edge endpoints are invalid: ${edge.id}`);
  }
  const separator = platformNodeId.lastIndexOf(":");
  const stationId = platformNodeId.slice(0, separator);
  const lineId = platformNodeId.slice(separator + 1);
  if (separator < 1 || stationNodeId !== stationId || !lineId) {
    throw new Error(`canonical accessibility edge endpoints are invalid: ${edge.id}`);
  }
  return { stationId, lineId };
}

function addAccessNode(nodes, stationId, lineId, id) {
  const node = { id, stationId, lineId, nodeType: lineId == null ? "CONCOURSE" : "PLATFORM" };
  const existing = nodes.get(id);
  if (existing && JSON.stringify(existing) !== JSON.stringify(node)) {
    throw new Error(`canonical accessibility node identity collision: ${id}`);
  }
  nodes.set(id, node);
}

function sourceSnapshotInsert(row) {
  if (typeof row.redistributionAllowed !== "boolean" || typeof row.credentialRedacted !== "boolean") {
    throw new Error(`canonical accessibility source snapshot policy boolean is invalid: ${row.snapshotId}`);
  }
  const rowCount = sqlInteger(row.rowCount, "snapshot rowCount");
  const coverageCount = sourceSnapshotCoverageCount(row, rowCount);
  const legacyGovernance = approvedLegacyGovernanceBinding(row);
  const diffSummary = row.diffSummary == null
    ? null
    : (typeof row.diffSummary === "string" ? row.diffSummary : row.diffSummary.status);
  const valuesList = [
    sqlText(row.snapshotId, "snapshot id"), sqlText(row.sourceId, "snapshot source id"),
    sqlText(row.provider, "snapshot provider"), sqlTimestamp(row.retrievedAt, "snapshot retrievedAt"),
    sqlNullableTimestamp(row.sourceUpdatedAt, "snapshot sourceUpdatedAt"),
    sqlNullableTimestamp(row.freshnessBasisAt, "snapshot freshnessBasisAt"),
    sqlNullableTimestamp(row.providerValidUntil, "snapshot providerValidUntil"),
    rowCount, coverageCount,
    sqlText(row.rawSha256, "snapshot rawSha256"), sqlText(row.rawObjectUri, "snapshot rawObjectUri"),
    sqlText(row.redactedRequestFingerprint, "snapshot request fingerprint"),
    sqlText(row.schemaFingerprint, "snapshot schema fingerprint"), sqlText(row.snapshotStatus, "snapshot status"),
    sqlText(row.schemaStatus, "snapshot schema status"), sqlText(row.licenseStatus, "snapshot license status"),
    sqlText(row.fetchStatus, "snapshot fetch status"), row.redistributionAllowed ? "TRUE" : "FALSE",
    row.credentialRedacted ? "TRUE" : "FALSE",
    sqlNullableText(row.previousSnapshotId, "snapshot previous id"),
    sqlNullableText(diffSummary, "snapshot diff summary"),
    row.diffSummary == null ? "NULL" : sqlText(JSON.stringify(row.diffSummary), "snapshot diff summary JSON"),
    sqlTimestamp(row.freshnessExpiresAt, "snapshot freshnessExpiresAt"),
    sqlTimestamp(row.rawRetentionExpiresAt, "snapshot rawRetentionExpiresAt"),
    sqlNullableText(row.governancePolicyVersion ?? legacyGovernance?.governancePolicyVersion,
      "snapshot governance policy version"),
    sqlNullableText(row.governancePolicySha256 ?? legacyGovernance?.governancePolicySha256,
      "snapshot governance policy hash"),
  ];
  const columns = [
    "snapshot_id", "source_id", "provider", "retrieved_at", "source_updated_at", "freshness_basis_at",
    "provider_valid_until", "row_count", "coverage_count", "raw_sha256", "raw_object_uri",
    "redacted_request_fingerprint", "schema_fingerprint", "snapshot_status", "schema_status",
    "license_status", "fetch_status", "redistribution_allowed", "credential_redacted", "previous_snapshot_id",
    "diff_summary", "diff_summary_json", "freshness_expires_at", "raw_retention_expires_at",
    "governance_policy_version", "governance_policy_sha256",
  ];
  // Global governance policy can be re-evaluated without changing locked source snapshot bytes.
  const governanceColumns = ["governance_policy_version", "governance_policy_sha256"];
  const columnValues = columns.map((column, index) => [column, valuesList[index]]);
  const exactIdentity = columnValues
    .filter(([column]) => !governanceColumns.includes(column))
    .map(([column, value]) => `${column} IS NOT DISTINCT FROM ${value}`)
    .join(" AND ");
  const governanceBinding = columnValues.filter(([column]) => governanceColumns.includes(column));
  const governanceAssignments = governanceBinding
    .map(([column, value]) => `${column} = ${value}`)
    .join(", ");
  const governanceUpdate = governanceBinding.every(([, value]) => value !== "NULL")
    ? `UPDATE data_source_snapshots SET ${governanceAssignments} WHERE ${exactIdentity};\n`
    : "";
  return governanceUpdate + `INSERT INTO data_source_snapshots (${columns.join(", ")}) `
    + `SELECT ${valuesList.join(", ")} WHERE NOT EXISTS (SELECT 1 FROM data_source_snapshots WHERE ${exactIdentity});`;
}

function sourceSnapshotCoverageCount(row, rowCount) {
  if (Number.isInteger(row.coverageCount) && row.coverageCount >= 0) return row.coverageCount;
  if (row.previousSnapshotId == null && row.diffSummary == null
    && approvedLegacyGovernanceBinding(row) != null) return rowCount;
  throw new Error(`canonical accessibility source snapshot coverage is missing: ${row.snapshotId}`);
}

function accessNodeInsert(node) {
  return "INSERT INTO station_pathway_nodes (id, station_id, line_id, node_type, label) VALUES ("
    + `${sqlText(node.id, "pathway node id")}, ${sqlText(node.stationId, "pathway station id")}, `
    + `${node.lineId == null ? "NULL" : sqlText(node.lineId, "pathway line id")}, `
    + `${sqlText(node.nodeType, "pathway node type")}, ${sqlText(node.id, "pathway node label")});`;
}

function accessEdgeInsert(edge) {
  return "INSERT INTO station_pathway_edges (id, from_node_id, to_node_id, edge_type, duration_seconds, distance_meters, bidirectional, includes_stairs, reliability_score, accessibility_status, source_id, source_snapshot_id, provider_record_hash, provenance_kind, verification_status, last_verified_at, evidence_hash, instruction, legacy_internal_route_edge_id) VALUES ("
    + `${sqlText(edge.id, "pathway edge id")}, ${sqlText(edge.fromNodeId, "pathway from node")}, `
    + `${sqlText(edge.toNodeId, "pathway to node")}, ${sqlText(edge.edgeType, "pathway edge type")}, `
    + `${sqlInteger(edge.durationSeconds, "pathway duration")}, `
    + `${sqlInteger(edge.distanceMeters, "pathway distance")}, FALSE, ${edge.includesStairs ? "TRUE" : "FALSE"}, `
    + `${sqlInteger(edge.reliabilityScore, "pathway reliability", 100)}, `
    + `${sqlText(edge.accessibilityStatus, "pathway accessibility status")}, `
    + `${sqlText(edge.sourceId, "pathway source id")}, ${sqlText(edge.sourceSnapshotId, "pathway source snapshot id")}, `
    + `${sqlText(edge.providerRecordHash, "pathway provider hash")}, ${sqlText(edge.provenanceKind, "pathway provenance")}, `
    + `${sqlText(edge.verificationStatus, "pathway verification")}, ${sqlTimestamp(edge.lastVerifiedAt, "pathway verifiedAt")}, `
    + `${sqlText(edge.evidenceHash, "pathway evidence hash")}, '', ${sqlText(edge.id, "legacy pathway edge id")});`;
}

function routeEdgeEvidenceInsert(edge, endpoint) {
  const strictEligible = edge.accessibilityStatus === "AVAILABLE"
    && edge.verificationStatus === "VERIFIED"
    && ["OFFICIAL_SOURCE", "OPERATOR_CONFIRMED", "FIELD_VERIFIED"].includes(edge.provenanceKind)
    // AquilaXk/easysubway-backend#480: includesStairs=false는 기본값일 수 있어 계단 없음 근거가 아니다. STEP_FREE만 인정한다.
    && edge.includesStairs === false
    && edge.stairAccessState === "STEP_FREE";
  const verificationStatus = edge.verificationStatus === "NOT_VERIFIED" ? "UNKNOWN" : edge.verificationStatus;
  return "INSERT INTO route_edge_evidence (id, station_id, line_id, edge_id, edge_type, source_id, source_snapshot_id, provenance_kind, verification_status, last_verified_at, evidence_hash, strict_route_eligible, blocker_reason, created_at) VALUES ("
    + `${sqlText(`route-evidence-${edge.id}`, "route evidence id")}, ${sqlText(endpoint.stationId, "route evidence station")}, `
    + `${sqlText(endpoint.lineId, "route evidence line")}, ${sqlText(edge.id, "route evidence edge")}, `
    + `${sqlText(edge.edgeType, "route evidence type")}, ${sqlText(edge.sourceId, "route evidence source")}, `
    + `${sqlText(edge.sourceSnapshotId, "route evidence snapshot")}, ${sqlText(edge.provenanceKind, "route evidence provenance")}, `
    + `${sqlText(verificationStatus, "route evidence verification")}, ${sqlTimestamp(edge.lastVerifiedAt, "route evidence verifiedAt")}, `
    + `${sqlText(edge.evidenceHash, "route evidence hash")}, ${strictEligible ? "TRUE" : "FALSE"}, `
    + `${strictEligible ? "NULL" : sqlText(edge.accessibilityStatus, "route evidence blocker")}, `
    + `${sqlTimestamp(edge.lastVerifiedAt, "route evidence createdAt")});`;
}

function sqlTimestamp(value, label) {
  const date = new Date(requiredText(value, label));
  if (Number.isNaN(date.getTime())) throw new Error(`${label} is invalid`);
  return `'${date.toISOString().slice(0, 19).replace("T", " ")}'`;
}

function sqlInteger(value, label, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

function sqlNullableTimestamp(value, label) {
  return value == null ? "NULL" : sqlTimestamp(value, label);
}

function sqlNullableText(value, label) {
  return value == null ? "NULL" : sqlText(value, label);
}

export function plannerIdentitySql(source, completeness) {
  const tripByServiceDayAndTrain = new Map();
  const trainUpdates = source.transitTrips.map((trip) => {
    const match = trip.id.match(/-(\d+)-([789])$/);
    if (!match) throw new Error(`ITX trip train identity is invalid: ${trip.id}`);
    const [, trainNumber, dayCd] = match;
    const key = `${dayCd}:${trainNumber}`;
    if (tripByServiceDayAndTrain.has(key)) {
      throw new Error(`duplicate ITX trip train identity: ${key}`);
    }
    tripByServiceDayAndTrain.set(key, trip.id);
    return `UPDATE transit_trips SET train_no = ${sqlText(trainNumber, "train number")} WHERE id = ${sqlText(trip.id, "trip id")};`;
  }).sort((left, right) => codepointCompare(left, right));

  const fares = new Map();
  for (const serviceDay of completeness.serviceDays ?? []) {
    if (!/[789]/.test(serviceDay?.dayCd) || !Array.isArray(serviceDay?.roster?.itineraries)) {
      throw new Error("complete timetable fare evidence is invalid");
    }
    for (const itinerary of serviceDay.roster.itineraries) {
      const tripId = tripByServiceDayAndTrain.get(`${serviceDay.dayCd}:${itinerary.trainNumber}`);
      const adultFareWon = Number(itinerary.adultFareWon);
      if (!tripId || !Number.isInteger(adultFareWon) || adultFareWon <= 0) {
        throw new Error("complete timetable fare evidence is invalid");
      }
      const originStationId = requiredText(itinerary.departureStationId, "fare origin station");
      const destinationStationId = requiredText(itinerary.arrivalStationId, "fare destination station");
      const key = `${tripId}\0${originStationId}\0${destinationStationId}`;
      const row = { tripId, originStationId, destinationStationId, adultFareWon };
      const existing = fares.get(key);
      if (existing && existing.adultFareWon !== adultFareWon) {
        throw new Error("conflicting official fare for trip OD");
      }
      fares.set(key, row);
    }
  }
  const fareRows = [...fares.values()].sort((left, right) => codepointCompare(left.tripId, right.tripId)
    || codepointCompare(left.originStationId, right.originStationId)
    || codepointCompare(left.destinationStationId, right.destinationStationId));
  if (fareRows.length === 0) throw new Error("complete timetable official fares are required");
  const fareStatements = fareRows.map((fare) => (
    "INSERT INTO transit_trip_official_fares "
      + "(trip_id, origin_station_id, destination_station_id, adult_fare_won, currency, source_id, source_snapshot_id) "
      + `VALUES (${sqlText(fare.tripId, "fare trip id")}, ${sqlText(fare.originStationId, "fare origin")}, `
      + `${sqlText(fare.destinationStationId, "fare destination")}, ${fare.adultFareWon}, 'KRW', `
      + `'tago-train-schedule-fares', ${sqlText(source.artifactId, "fare snapshot id")});`
  ));
  return { sql: `${[...trainUpdates, ...fareStatements].join("\n")}\n`, fareCount: fareRows.length };
}

export function subwayTrainIdentitySql(baselineSql, baselineLines = null) {
  const lines = baselineLines ?? baselineSql.split("\n");
  const statements = lines
    .filter((line) => line.startsWith("INSERT INTO transit_trips "))
    .map((line) => requiredSqlColumn(valuesByColumn(line, "transit_trips"), "id"))
    .map((tripId) => {
      const match = /^route-seoul-4-(?:up|down)-([A-Z]?\d+)-[789]$/.exec(tripId);
      if (!match) throw new Error(`subway trip train identity is invalid: ${tripId}`);
      const providerTrainNo = match[1].replace(/^[A-Z](?=\d+$)/, "");
      return `UPDATE transit_trips SET train_no = ${sqlText(providerTrainNo, "subway train number")} WHERE id = ${sqlText(tripId, "subway trip id")};`;
    })
    .sort((left, right) => codepointCompare(left, right));
  if (statements.length === 0) throw new Error("subway trip train identity is missing");
  return `${statements.join("\n")}\n`;
}

export function officialSubwayFareSql(
  canonicalPackGzipBytes,
  baselineSql,
  { database: sharedDb = null, baselineLines = null } = {},
) {
  const directory = sharedDb ? null : mkdtempSync(path.join(tmpdir(), "server-snapshot-fares-"));
  let db = sharedDb;
  try {
    if (!db) {
      const sqlitePath = path.join(directory, "capital.sqlite");
      writeFileSync(sqlitePath, gunzipWithLimit(canonicalPackGzipBytes, {
        maxOutputLength: 512 * 1024 * 1024,
        label: "canonical datapack sqlite",
      }));
      db = new DatabaseSync(sqlitePath, { readOnly: true });
    }
    const quotes = db.prepare(`
      SELECT origin_station_id, destination_station_id, gnrl_card_fare, source_id, snapshot_id
      FROM official_od_fare_quotes
      WHERE gnrl_card_fare > 0
      ORDER BY origin_station_id, destination_station_id
    `).all();
    // 출발역별로 quotes를 색인(각 버킷은 destination_station_id BINARY 정렬 유지)해
    // O(T * Q * S) 3중 스캔을 O(Q + T * (S log S + Q_trip))로 줄이면서 SQL 바이트 순서를 그대로 보존한다.
    const quotesByOrigin = new Map();
    for (const quote of quotes) {
      let bucket = quotesByOrigin.get(quote.origin_station_id);
      if (!bucket) {
        bucket = [];
        quotesByOrigin.set(quote.origin_station_id, bucket);
      }
      bucket.push(quote);
    }
    const stopsByTrip = new Map();
    const lines = baselineLines ?? baselineSql.split("\n");
    for (const line of lines) {
      if (!line.startsWith("INSERT INTO transit_stop_times ")) continue;
      const [tripId, stopSequence, stationId] = values(line);
      let stops = stopsByTrip.get(tripId);
      if (!stops) {
        stops = [];
        stopsByTrip.set(tripId, stops);
      }
      stops.push({ sequence: Number(stopSequence), stationId });
    }
    const rows = [];
    for (const [tripId, stops] of [...stopsByTrip].sort(([left], [right]) => codepointCompare(left, right))) {
      const stationIds = orderedStationIds(stops);
      // 기존 stationIds.indexOf()와 동일하게 각 역의 최초 등장 인덱스를 저장한다.
      const firstIndexByStation = new Map();
      for (let idx = 0; idx < stationIds.length; idx += 1) {
        const sid = stationIds[idx];
        if (!firstIndexByStation.has(sid)) firstIndexByStation.set(sid, idx);
      }
      const tripOrigins = [];
      for (const sid of firstIndexByStation.keys()) {
        if (quotesByOrigin.has(sid)) tripOrigins.push(sid);
      }
      tripOrigins.sort(utf8ByteCompare);
      const tripIdSql = sqlText(tripId, "fare trip id");
      for (const originStationId of tripOrigins) {
        const originIndex = firstIndexByStation.get(originStationId);
        const originQuotes = quotesByOrigin.get(originStationId);
        for (let i = 0; i < originQuotes.length; i += 1) {
          const quote = originQuotes[i];
          const destinationIndex = firstIndexByStation.get(quote.destination_station_id);
          if (destinationIndex === undefined || destinationIndex <= originIndex) continue;
          rows.push(
            "INSERT INTO transit_trip_official_fares "
              + "(trip_id, origin_station_id, destination_station_id, adult_fare_won, currency, source_id, source_snapshot_id) "
              + `VALUES (${tripIdSql}, ${sqlText(quote.origin_station_id, "fare origin")}, `
              + `${sqlText(quote.destination_station_id, "fare destination")}, ${Number(quote.gnrl_card_fare)}, 'KRW', `
              + `${sqlText(quote.source_id, "fare source")}, ${sqlText(quote.snapshot_id, "fare snapshot id")});`,
          );
        }
      }
    }
    return { sql: rows.length === 0 ? "" : `${rows.join("\n")}\n`, fareCount: rows.length };
  } catch (error) {
    throw new Error("canonical official subway fare materialization failed", { cause: error });
  } finally {
    if (!sharedDb) {
      db?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
}

function requiredText(value, label) {
  if (typeof value !== "string" || value.length === 0 || /[\r\n\0]/.test(value)) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

function sqlText(value, label) {
  return `'${requiredText(value, label).replaceAll("'", "''")}'`;
}

export function orderedStationIds(stops = []) {
  return [...stops]
    .sort((left, right) => left.sequence - right.sequence)
    .map(({ stationId }) => stationId);
}

export function statementCounts(sql, baselineLines = null) {
  if (baselineLines !== null) {
    let calendars = 0;
    let routes = 0;
    let trips = 0;
    let stopTimes = 0;
    for (const line of baselineLines) {
      if (line.startsWith("INSERT INTO service_calendars (")) calendars += 1;
      else if (line.startsWith("INSERT INTO transit_routes (")) routes += 1;
      else if (line.startsWith("INSERT INTO transit_trips (")) trips += 1;
      else if (line.startsWith("INSERT INTO transit_stop_times (")) stopTimes += 1;
    }
    return { calendars, routes, trips, stopTimes };
  }
  const count = (table) => (sql.match(new RegExp(`INSERT INTO ${table} \\(`, "g")) ?? []).length;
  return {
    calendars: count("service_calendars"),
    routes: count("transit_routes"),
    trips: count("transit_trips"),
    stopTimes: count("transit_stop_times"),
  };
}

export function insertedIds(sql, table, baselineLines = null) {
  const ids = new Set();
  const prefix = `INSERT INTO ${table} `;
  const lines = baselineLines ?? sql.split("\n");
  for (const line of lines) {
    if (line.startsWith(prefix)) ids.add(values(line)[0]);
  }
  return ids;
}

export function values(statement) {
  const marker = " VALUES (";
  const start = statement.indexOf(marker);
  if (start < 0 || !statement.endsWith(");")) throw new Error("unsupported seed statement shape");
  const input = statement.slice(start + marker.length, -2);
  const result = [];
  let token = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === "'") {
      if (quoted && input[index + 1] === "'") {
        token += "'";
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === "," && !quoted) {
      result.push(token.trim());
      token = "";
    } else {
      token += character;
    }
  }
  if (quoted) throw new Error("unterminated SQL string");
  result.push(token.trim());
  return result;
}

export function valuesByColumn(statement, table) {
  const prefix = `INSERT INTO ${table} (`;
  const marker = ") VALUES (";
  const end = statement.indexOf(marker);
  if (!statement.startsWith(prefix) || end < 0) throw new Error("unsupported seed statement shape");
  const columns = statement.slice(prefix.length, end).split(",").map((column) => column.trim());
  const row = values(statement);
  if (columns.length !== row.length) throw new Error("seed statement column/value count mismatch");
  return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
}

export function requiredSqlColumn(row, column) {
  const value = row[column];
  if (value == null || value === "") throw new Error(`seed statement column is missing: ${column}`);
  return value;
}
