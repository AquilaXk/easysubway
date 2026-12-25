import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import {
  coverageNodeId,
  loadLineConsistLengths,
  stationLineNodeFromEdgeEndpoint,
  validateCalendarHorizon,
  validateSqlite,
  validateStationCarDoorHints,
  validateStationPathwayReachability,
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

  // Official per-line consist lengths from line-consist-lengths.json
  const consistLengths = loadLineConsistLengths();
  assert.equal(consistLengths.size, 36);
  assert.equal(consistLengths.get("line-7051a9c2525c"), 4); // 대전 1호선
  assert.equal(consistLengths.get("line-828f04afc588"), 1); // 수도권 에버라인
  assert.equal(consistLengths.get("line-f0e747248a31"), 6); // 수도권 9호선

  const daejeonValid = createDb([["s-dj", "line-7051a9c2525c"]], [[10, "s-dj", "line-7051a9c2525c", "ELEVATOR", 4, 2]]);
  assert.doesNotThrow(() => validateStationCarDoorHints(daejeonValid, { id: "nationwide", version: "1" }));
  daejeonValid.close();

  const daejeonOver = createDb([["s-dj", "line-7051a9c2525c"]], [[11, "s-dj", "line-7051a9c2525c", "ELEVATOR", 5, 2]]);
  assert.throws(
    () => validateStationCarDoorHints(daejeonOver, { id: "nationwide", version: "1" }),
    /car_number out of range \(5 > 4 for line-7051a9c2525c\): 11/,
  );
  daejeonOver.close();

  const everlineOver = createDb([["s-ev", "line-828f04afc588"]], [[12, "s-ev", "line-828f04afc588", "STAIR", 2, 1]]);
  assert.throws(
    () => validateStationCarDoorHints(everlineOver, { id: "nationwide", version: "1" }),
    /car_number out of range \(2 > 1 for line-828f04afc588\): 12/,
  );
  everlineOver.close();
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

test("validateTransitSchedule semantic mode catches 0s hops, >130 km/h speed violations, and overlapping train_no intervals in single pass", () => {
  const createScheduleDb = () => {
    const db = new DatabaseSync(":memory:");
    db.exec(`
      CREATE TABLE stations (id TEXT PRIMARY KEY, latitude REAL, longitude REAL);
      CREATE TABLE lines (id TEXT PRIMARY KEY);
      CREATE TABLE network_edges (
        id TEXT PRIMARY KEY, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL,
        distance_meters INTEGER NOT NULL, edge_type TEXT NOT NULL
      );
      CREATE TABLE service_calendars (
        service_id TEXT PRIMARY KEY, monday INTEGER, tuesday INTEGER, wednesday INTEGER,
        thursday INTEGER, friday INTEGER, saturday INTEGER, sunday INTEGER,
        start_date TEXT, end_date TEXT
      );
      CREATE TABLE transit_routes (id TEXT PRIMARY KEY, line_id TEXT NOT NULL);
      CREATE TABLE transit_trips (
        id TEXT PRIMARY KEY, route_id TEXT NOT NULL, service_id TEXT NOT NULL,
        train_no TEXT, service_class TEXT NOT NULL DEFAULT 'SUBWAY'
      );
      CREATE TABLE transit_stop_times (
        trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, station_id TEXT NOT NULL,
        line_id TEXT NOT NULL, arrival_seconds INTEGER NOT NULL, departure_seconds INTEGER NOT NULL,
        PRIMARY KEY (trip_id, stop_sequence)
      );
      INSERT INTO stations VALUES ('s1', 37.5000, 127.0000), ('s2', 37.5100, 127.0000), ('s3', 37.5200, 127.0000);
      INSERT INTO lines VALUES ('l1');
      INSERT INTO network_edges VALUES ('e1', 's1:l1', 's2:l1', 1200, 'RIDE'), ('e2', 's2:l1', 's3:l1', 1200, 'RIDE');
      INSERT INTO service_calendars VALUES ('wd', 1,1,1,1,1,0,0, '20260101', '20261231');
      INSERT INTO transit_routes VALUES ('r1', 'l1');
    `);
    return db;
  };
  const pack = { id: "semantic-test", version: "1" };

  // Valid schedule: 1200m / 60s = 72 km/h <= 130 km/h, non-overlapping train_no
  {
    const db = createScheduleDb();
    try {
      db.exec(`
        INSERT INTO transit_trips VALUES ('t1', 'r1', 'wd', '1001', 'SUBWAY'), ('t2', 'r1', 'wd', '1001', 'SUBWAY');
        INSERT INTO transit_stop_times VALUES
          ('t1', 1, 's1', 'l1', 21600, 21620), ('t1', 2, 's2', 'l1', 21680, 21700),
          ('t2', 1, 's2', 'l1', 21700, 21720), ('t2', 2, 's3', 'l1', 21780, 21800);
      `);
      const res = validateTransitSchedule(db, pack, null, { mode: "error" });
      assert.deepEqual(res.semanticIssues, []);
    } finally {
      db.close();
    }
  }

  // 0s non-same-station hop fails in error mode, warns in warn mode
  {
    const db = createScheduleDb();
    try {
      db.exec(`
        INSERT INTO transit_trips VALUES ('t1', 'r1', 'wd', '1001', 'SUBWAY');
        INSERT INTO transit_stop_times VALUES ('t1', 1, 's1', 'l1', 21600, 21600), ('t1', 2, 's2', 'l1', 21600, 21620);
      `);
      assert.throws(
        () => validateTransitSchedule(db, pack, null, { mode: "error" }),
        /0s non-same-station hop: t1 \(s1 -> s2\)/,
      );
      const warnings = [];
      validateTransitSchedule(db, pack, null, { mode: "warn", warnings });
      assert.equal(warnings[0].code, "TRANSIT_ZERO_DURATION_HOP");
    } finally {
      db.close();
    }
  }

  // Speed > 130 km/h (1200m / 20s = 216 km/h) fails in error mode
  {
    const db = createScheduleDb();
    try {
      db.exec(`
        INSERT INTO transit_trips VALUES ('t1', 'r1', 'wd', '1002', 'SUBWAY');
        INSERT INTO transit_stop_times VALUES ('t1', 1, 's1', 'l1', 21600, 21600), ('t1', 2, 's2', 'l1', 21620, 21640);
      `);
      assert.throws(
        () => validateTransitSchedule(db, pack, null, { mode: "error" }),
        /speed 216\.0 km\/h exceeds 130 km\/h: t1/,
      );
    } finally {
      db.close();
    }
  }

  // Overlapping (service_id, line_id, train_no) interval fails in error mode
  {
    const db = createScheduleDb();
    try {
      db.exec(`
        INSERT INTO transit_trips VALUES ('t1', 'r1', 'wd', '2001', 'SUBWAY'), ('t2', 'r1', 'wd', '2001', 'SUBWAY');
        INSERT INTO transit_stop_times VALUES
          ('t1', 1, 's1', 'l1', 21600, 21620), ('t1', 2, 's2', 'l1', 21720, 21740),
          ('t2', 1, 's2', 'l1', 21700, 21720), ('t2', 2, 's3', 'l1', 21820, 21840);
      `);
      assert.throws(
        () => validateTransitSchedule(db, pack, null, { mode: "error" }),
        /overlapping train_no interval \(wd\/l1\/2001\): t1\[21600\.\.21740\] overlaps t2\[21700\.\.21840\]/,
      );
    } finally {
      db.close();
    }
  }

  // Long enclosing interval t1[21600..23000] spanning past contained t2[21700..21800] still catches t1 vs t3[22000..22100]
  {
    const db = createScheduleDb();
    try {
      db.exec(`
        INSERT INTO transit_trips VALUES
          ('t1', 'r1', 'wd', '2002', 'SUBWAY'),
          ('t2', 'r1', 'wd', '2002', 'SUBWAY'),
          ('t3', 'r1', 'wd', '2002', 'SUBWAY');
        INSERT INTO transit_stop_times VALUES
          ('t1', 1, 's1', 'l1', 21600, 21620), ('t1', 2, 's2', 'l1', 22980, 23000),
          ('t2', 1, 's1', 'l1', 21700, 21720), ('t2', 2, 's2', 'l1', 21780, 21800),
          ('t3', 1, 's2', 'l1', 22000, 22020), ('t3', 2, 's3', 'l1', 22080, 22100);
      `);
      const warnings = [];
      validateTransitSchedule(db, pack, null, { mode: "warn", warnings });
      const overlapWarnings = warnings.filter((w) => w.code === "TRANSIT_TRAIN_INTERVAL_OVERLAP");
      assert.equal(overlapWarnings.length, 2);
      assert.match(overlapWarnings[0].detail, /t1\[21600\.\.23000\] overlaps t2\[21700\.\.21800\]/);
      assert.match(overlapWarnings[1].detail, /t1\[21600\.\.23000\] overlaps t3\[22000\.\.22100\]/);
    } finally {
      db.close();
    }
  }
});

test("validateStationPathwayReachability verifies intra-station pathway BFS connectivity", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE station_pathway_nodes (id TEXT PRIMARY KEY, station_id TEXT NOT NULL);
      CREATE TABLE station_pathway_edges (id TEXT PRIMARY KEY, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL);
      INSERT INTO station_pathway_nodes VALUES ('n1', 's1'), ('n2', 's1'), ('n3', 's1');
      INSERT INTO station_pathway_edges VALUES ('pe1', 'n1', 'n2'), ('pe2', 'n2', 'n3');
    `);
    const pack = { id: "pathway-test", version: "1" };
    assert.equal(validateStationPathwayReachability(db, pack, { mode: "error" }).ok, true);

    // Add an isolated node in station s1
    db.exec("INSERT INTO station_pathway_nodes VALUES ('n4', 's1')");
    assert.throws(
      () => validateStationPathwayReachability(db, pack, { mode: "error" }),
      /station_pathway_nodes disconnected in station s1: unreachable=n4/,
    );
    const warnings = [];
    const warnResult = validateStationPathwayReachability(db, pack, { mode: "warn", warnings });
    assert.equal(warnResult.ok, false);
    assert.equal(warnings[0].code, "PATHWAY_STATION_DISCONNECTED");
    assert.deepEqual(warnings[0].unreachableNodeIds, ["n4"]);
  } finally {
    db.close();
  }
});
