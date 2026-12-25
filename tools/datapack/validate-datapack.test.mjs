import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  coverageNodeId,
  stationLineNodeFromEdgeEndpoint,
  validateCalendarHorizon,
  validateSqlite,
  validateStationCarDoorHints,
  validateTransitSchedule,
} from "./validate-datapack.mjs";
import { validateNetworkEdgeStationLineEndpoints } from "./lib/validate-route-graph.mjs";

const itxExpressRide = {
  edge_type: "RIDE",
  service_class: "ITX_CHEONGCHUN",
  service_pattern: "EXPRESS",
};

test("network edge endpoints accept only exact station-line nodes except ITX EXPRESS RIDE", () => {
  assert.equal(
    stationLineNodeFromEdgeEndpoint("station-a:line-1", { edge_type: "RIDE", service_class: "SUBWAY", service_pattern: "LOCAL" }),
    "station-a:line-1",
  );
  assert.equal(stationLineNodeFromEdgeEndpoint("station-a:line-k:EXPRESS", itxExpressRide), "station-a:line-k");
  assert.equal(coverageNodeId("station-a:line-1"), "station-a:line-1");
  assert.equal(coverageNodeId("station-a:line-k:EXPRESS"), "station-a:line-k:EXPRESS");
  assert.equal(coverageNodeId("station-a:line-k:LOCAL"), "station-a:line-k:LOCAL");

  for (const [suffix, edge] of [
    ["LOCAL", { edge_type: "RIDE", service_class: "SUBWAY", service_pattern: "LOCAL" }],
    ["EXPRESS", { edge_type: "RIDE", service_class: "SUBWAY", service_pattern: "EXPRESS" }],
    ["LOCAL", { edge_type: "TRANSFER", service_class: "SUBWAY", service_pattern: "LOCAL" }],
    ["EXPRESS", { edge_type: "TRANSFER", service_class: "SUBWAY", service_pattern: "EXPRESS" }],
    ["LOCAL", { edge_type: "RIDE", service_class: "ITX_CHEONGCHUN", service_pattern: "EXPRESS" }],
    ["EXPRESS", { edge_type: "RIDE", service_class: "ITX_CHEONGCHUN", service_pattern: "LOCAL" }],
  ]) {
    assert.equal(stationLineNodeFromEdgeEndpoint(`station-a:line-1:${suffix}`, edge), null);
  }
});

test("datapack and route-map source scripts do not contain raw 0x00 NUL bytes", () => {
  const repoRoot = path.resolve(import.meta.dirname, "../..");
  const offenders = [];
  for (const relativeDir of ["tools/datapack", "tools/route-map", "tools/ci", "tools/release"]) {
    const dir = path.join(repoRoot, relativeDir);
    for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile() || !/\.(?:mjs|js|sh|json|yml|yaml)$/.test(entry.name)) continue;
      const fullPath = path.join(entry.parentPath, entry.name);
      const bytes = readFileSync(fullPath);
      if (bytes.includes(0)) {
        offenders.push(path.relative(repoRoot, fullPath));
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("validateStationCarDoorHints rejects missing station-line pairs without delimiter collisions", () => {
  const createDb = (stationLines, hints) => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL);
      CREATE TABLE station_car_door_hints (
        id INTEGER PRIMARY KEY,
        station_id TEXT NOT NULL,
        line_id TEXT NOT NULL,
        target_facility_type TEXT NOT NULL,
        car_number INTEGER NOT NULL,
        door_number INTEGER NOT NULL
      );
    `);
    const insLine = db.prepare("INSERT INTO station_lines (station_id, line_id) VALUES (?, ?)");
    for (const [s, l] of stationLines) insLine.run(s, l);
    const insHint = db.prepare(
      "INSERT INTO station_car_door_hints (id, station_id, line_id, target_facility_type, car_number, door_number) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const [id, s, l, type, car, door] of hints) insHint.run(id, s, l, type, car, door);
    return db;
  };

  const validDb = createDb([["s1", "l1"]], [[1, "s1", "l1", "ELEVATOR", 2, 3]]);
  assert.doesNotThrow(() => validateStationCarDoorHints(validDb, { id: "nationwide", version: "1" }));
  validDb.close();

  const missingDb = createDb([["s1", "l1"]], [[2, "s1", "l2", "STAIR", 1, 1]]);
  assert.throws(
    () => validateStationCarDoorHints(missingDb, { id: "nationwide", version: "1" }),
    /references missing station-line: 2/,
  );
  missingDb.close();

  const collisionDb = createDb([["a", "b\u0000c"]], [[3, "a\u0000b", "c", "ELEVATOR", 1, 1]]);
  assert.throws(
    () => validateStationCarDoorHints(collisionDb, { id: "nationwide", version: "1" }),
    /references missing station-line: 3/,
  );
  collisionDb.close();
});

test("validateTransitSchedule validates multi-trip schedules in a single streaming pass and preserves exact error rules", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE lines (id TEXT PRIMARY KEY);
      CREATE TABLE service_calendars (
        service_id TEXT PRIMARY KEY, monday INTEGER, tuesday INTEGER, wednesday INTEGER,
        thursday INTEGER, friday INTEGER, saturday INTEGER, sunday INTEGER,
        start_date TEXT, end_date TEXT
      );
      CREATE TABLE transit_routes (id TEXT PRIMARY KEY, line_id TEXT NOT NULL);
      CREATE TABLE transit_trips (id TEXT PRIMARY KEY, route_id TEXT NOT NULL, service_id TEXT NOT NULL);
      CREATE TABLE transit_stop_times (
        trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, station_id TEXT NOT NULL,
        line_id TEXT NOT NULL, arrival_seconds INTEGER NOT NULL, departure_seconds INTEGER NOT NULL,
        PRIMARY KEY (trip_id, stop_sequence)
      );
      INSERT INTO lines VALUES ('l1'), ('l2');
      INSERT INTO service_calendars VALUES ('wd', 1,1,1,1,1,0,0, '20260101', '20261231');
      INSERT INTO transit_routes VALUES ('r1', 'l1'), ('r2', 'l2');
      INSERT INTO transit_trips VALUES ('t1', 'r1', 'wd'), ('t2', 'r1', 'wd');
      INSERT INTO transit_stop_times VALUES
        ('t1', 1, 's1', 'l1', 21600, 21630),
        ('t1', 2, 's2', 'l1', 21750, 21780),
        ('t2', 1, 's1', 'l1', 22000, 22030),
        ('t2', 2, 's2', 'l1', 22150, 22180);
    `);
    const pack = { id: "test-pack", version: "1" };
    assert.doesNotThrow(() => validateTransitSchedule(db, pack, { nationwide: false }));
    assert.throws(
      () => validateTransitSchedule(db, pack, { nationwide: true }),
      /launch-scope line has 0 transit_trips: 1 \(l2\)/,
    );

    // 1-stop trip fails closed
    db.exec("INSERT INTO transit_trips VALUES ('t3', 'r1', 'wd'); INSERT INTO transit_stop_times VALUES ('t3', 1, 's1', 'l1', 23000, 23030);");
    assert.throws(() => validateTransitSchedule(db, pack), /must have at least 2 stop_times: t3/);

    // 03:00 boundary violation fails closed
    db.exec("INSERT INTO transit_stop_times VALUES ('t3', 2, 's2', 'l1', 3600, 3630);");
    assert.throws(() => validateTransitSchedule(db, pack), /monotonic: t3/);

    db.exec("DELETE FROM transit_stop_times WHERE trip_id = 't3'; INSERT INTO transit_stop_times VALUES ('t3', 1, 's1', 'l1', 3600, 3630), ('t3', 2, 's2', 'l1', 3700, 3730);");
    assert.throws(() => validateTransitSchedule(db, pack), /03:00 service-day boundary: t3/);
  } finally {
    db.close();
  }
});

test("validateNetworkEdgeStationLineEndpoints Kosaraju strong-connectivity check preserves exact first unreachable directed pair", () => {
  const buildDb = (edges) => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE stations (id TEXT PRIMARY KEY, region TEXT NOT NULL);
      CREATE TABLE lines (id TEXT PRIMARY KEY, operator_id TEXT NOT NULL);
      CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL);
      CREATE TABLE network_edges (
        id TEXT PRIMARY KEY, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL,
        edge_type TEXT NOT NULL, service_pattern TEXT NOT NULL, service_class TEXT NOT NULL
      );
      INSERT INTO stations VALUES ('s1', '수도권'), ('s2', '수도권'), ('s3', '수도권');
      INSERT INTO lines VALUES ('l1', 'op1');
      INSERT INTO station_lines VALUES ('s1', 'l1'), ('s2', 'l1'), ('s3', 'l1');
    `);
    const ins = db.prepare("INSERT INTO network_edges VALUES (?, ?, ?, 'RIDE', 'LOCAL', 'SUBWAY')");
    for (const [id, from, to] of edges) ins.run(id, from, to);
    return db;
  };
  const pack = { id: "g", version: "1" };

  // Strongly connected cycle s1 -> s2 -> s3 -> s1 passes
  const scDb = buildDb([["e1", "s1:l1", "s2:l1"], ["e2", "s2:l1", "s3:l1"], ["e3", "s3:l1", "s1:l1"]]);
  assert.doesNotThrow(() => validateNetworkEdgeStationLineEndpoints(scDb, pack));
  scDb.close();

  // Forward-only chain s1 -> s2 -> s3: s1 reaches all, but s2 cannot reach s1 (exact first failing pair s2:l1 -> s1:l1)
  const revFailDb = buildDb([["e1", "s1:l1", "s2:l1"], ["e2", "s2:l1", "s3:l1"]]);
  assert.throws(
    () => validateNetworkEdgeStationLineEndpoints(revFailDb, pack),
    /route graph has unreachable directed path: s2:l1 -> s1:l1/,
  );
  revFailDb.close();
});

test("validateSqlite rejects invalid SQL table identifiers in minimumTableRows fail-closed", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "validate-sqlite-id-"));
  const sqlitePath = path.join(dir, "pack.sqlite");
  try {
    const db = new DatabaseSync(sqlitePath);
    db.exec(`
      PRAGMA user_version = 19;
      CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO catalog_metadata VALUES ('schemaVersion', '19');
    `);
    db.close();
    assert.throws(
      () => validateSqlite(
        sqlitePath,
        {
          id: "test",
          version: "1",
          schemaVersion: "19",
          artifactKind: "fixture",
          requiredTables: ["catalog_metadata"],
          minimumTableRows: { "catalog_metadata; SELECT 1": 1 },
        },
        { requireProduction: false },
      ),
      /invalid table name in minimumTableRows/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("validateCalendarHorizon enforces D-30 active calendar and feed_end_date horizon with error and warn modes", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE service_calendars (
        service_id TEXT PRIMARY KEY, monday INTEGER, tuesday INTEGER, wednesday INTEGER,
        thursday INTEGER, friday INTEGER, saturday INTEGER, sunday INTEGER,
        start_date TEXT, end_date TEXT
      );
      CREATE TABLE transit_feed_info (id INTEGER PRIMARY KEY, feed_end_date TEXT NOT NULL);
      INSERT INTO service_calendars VALUES ('wd', 1,1,1,1,1,0,0, '20260101', '20261231');
      INSERT INTO transit_feed_info VALUES (1, '20261231');
    `);
    const pack = { id: "nationwide", version: "1" };

    // Exactly D-30 (2026-12-01 + 30d = 2026-12-31) passes
    const okResult = validateCalendarHorizon(db, pack, { asOfDate: "20261201", minHorizonDays: 30, mode: "error" });
    assert.equal(okResult.ok, true);
    assert.equal(okResult.requiredEndDate, "20261231");
    assert.equal(okResult.maxCalendarEndDate, "20261231");

    // D-29 (2026-12-02 + 30d = 2027-01-01 > 2026-12-31) fails closed in error mode
    assert.throws(
      () => validateCalendarHorizon(db, pack, { asOfDate: "20261202", minHorizonDays: 30, mode: "error" }),
      /service_calendars active horizon expires within 30 days: max_end_date=20261231 < required=20270101/,
    );

    // Warn mode records structured warnings without throwing
    const warnings = [];
    const warnResult = validateCalendarHorizon(db, pack, {
      asOfDate: "20261226",
      minHorizonDays: 30,
      mode: "warn",
      warnings,
    });
    assert.equal(warnResult.ok, false);
    assert.deepEqual(
      warnings.map((w) => w.code),
      ["CALENDAR_HORIZON_SHORT", "FEED_INFO_HORIZON_SHORT"],
    );

    // Off mode does not break historical fixtures
    const offResult = validateCalendarHorizon(db, pack, { asOfDate: "20261226", minHorizonDays: 30, mode: "off" });
    assert.equal(offResult.ok, true);

    // Calendar extended to 20271231 but stale transit_feed_info still caught
    db.exec("UPDATE service_calendars SET end_date = '20271231' WHERE service_id = 'wd'");
    assert.throws(
      () => validateCalendarHorizon(db, pack, { asOfDate: "20261226", minHorizonDays: 30, mode: "error" }),
      /transit_feed_info\.feed_end_date expires within 30 days: feed_end_date=20261231 < required=20270125/,
    );
  } finally {
    db.close();
  }
});
