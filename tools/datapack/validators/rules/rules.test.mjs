import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { LINE_I18N_CATALOG_METADATA_KEY, buildLineI18nCatalogMetadata } from "../../lib/line-i18n-names.mjs";
import { validateStationCarDoorHints, validateStationPathwayReachability } from "./accessibility-facilities.mjs";
import { validateNetworkEdgeTypes } from "./graph-topology.mjs";
import { validateMinimumTableRows, validateNoRealtimePayloadTables } from "./schema.mjs";
import { validateCalendarHorizon, validateTransitSchedule } from "./timetable-service.mjs";
import { validateCatalogLineI18nMetadataIfPresent, validateFareTables } from "./transfer-fare.mjs";

test("validateTransitSchedule preserves single-pass constant statement count independent of trip count N", () => {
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
      INSERT INTO lines VALUES ('l1');
      INSERT INTO service_calendars VALUES ('wd', 1,1,1,1,1,0,0, '20260101', '20261231');
      INSERT INTO transit_routes VALUES ('r1', 'l1');
    `);
    const insTrip = db.prepare("INSERT INTO transit_trips VALUES (?, 'r1', 'wd')");
    const insStop = db.prepare("INSERT INTO transit_stop_times VALUES (?, ?, ?, 'l1', ?, ?)");
    const tripCount = 200;
    db.exec("BEGIN");
    for (let i = 0; i < tripCount; i += 1) {
      const tripId = `trip-${String(i).padStart(4, "0")}`;
      insTrip.run(tripId);
      const base = 21_600 + i * 120;
      insStop.run(tripId, 1, "s1", base, base + 20);
      insStop.run(tripId, 2, "s2", base + 120, base + 140);
      insStop.run(tripId, 3, "s3", base + 240, base + 260);
    }
    db.exec("COMMIT");

    let prepareCalls = 0;
    const wrappedDb = {
      prepare(sql) {
        prepareCalls += 1;
        return db.prepare(sql);
      },
    };
    const pack = { id: "work-counter", version: "1" };
    const result = validateTransitSchedule(wrappedDb, pack, { nationwide: true });
    assert.deepEqual(result.semanticIssues, []);
    // 알고리즘 복잡도 제약 값: N=200 trip이어도 단일 스트리밍 패스이므로 prepare 호출은 O(1) 상수(<=12회)여야 한다.
    assert.ok(prepareCalls <= 12, `expected O(1) prepared statements (<=12), got ${prepareCalls}`);
  } finally {
    db.close();
  }
});

test("modular rules validate schema, graph types, calendar horizon, fare tables, pathways, car-door hints, and i18n metadata", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`
      CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE realtime_live_arrivals (id TEXT PRIMARY KEY);
      CREATE TABLE network_edges (id TEXT PRIMARY KEY, edge_type TEXT NOT NULL);
      CREATE TABLE station_pathway_nodes (id TEXT PRIMARY KEY, station_id TEXT NOT NULL);
      CREATE TABLE station_pathway_edges (id TEXT PRIMARY KEY, from_node_id TEXT NOT NULL, to_node_id TEXT NOT NULL);
      CREATE TABLE fare_zones (id TEXT PRIMARY KEY);
      CREATE TABLE fare_rules (id TEXT PRIMARY KEY, zone_id TEXT NOT NULL);
      CREATE TABLE station_fare_zones (station_id TEXT NOT NULL, line_id TEXT NOT NULL, zone_id TEXT NOT NULL);
      CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL);
      CREATE TABLE station_car_door_hints (
        id INTEGER PRIMARY KEY, station_id TEXT NOT NULL, line_id TEXT NOT NULL,
        target_facility_type TEXT NOT NULL, car_number INTEGER NOT NULL, door_number INTEGER NOT NULL
      );
      CREATE TABLE service_calendars (
        service_id TEXT PRIMARY KEY, monday INTEGER, tuesday INTEGER, wednesday INTEGER,
        thursday INTEGER, friday INTEGER, saturday INTEGER, sunday INTEGER,
        start_date TEXT, end_date TEXT
      );
      INSERT INTO network_edges VALUES ('e1', 'INVALID_TYPE');
      INSERT INTO station_pathway_nodes VALUES ('n1', 's1'), ('n2', 's1');
      INSERT INTO service_calendars VALUES ('wd', 1,1,1,1,1,0,0, '20260101', '20261231');
    `);
    const pack = { id: "mod", version: "1", artifactKind: "production", minimumTableRows: { network_edges: 1 } };

    assert.throws(() => validateNoRealtimePayloadTables(db, pack), /realtime payload table is not allowed/);
    assert.throws(() => validateNetworkEdgeTypes(db, pack), /edge_type is not allowed/);
    assert.doesNotThrow(() => validateMinimumTableRows(db, pack));
    assert.doesNotThrow(() => validateFareTables(db, pack));
    assert.doesNotThrow(() => validateStationCarDoorHints(db, pack));
    assert.equal(validateCalendarHorizon(db, pack, { asOfDate: "20261101", mode: "error" }).ok, true);
    assert.throws(() => validateStationPathwayReachability(db, pack, { mode: "error" }), /disconnected in station s1/);

    // Optional catalog_metadata line_i18n_names_v1 passes when valid and fails closed when corrupted
    assert.doesNotThrow(() => validateCatalogLineI18nMetadataIfPresent(db, pack));
    const validMeta = buildLineI18nCatalogMetadata();
    db.prepare("INSERT INTO catalog_metadata VALUES (?, ?)").run(LINE_I18N_CATALOG_METADATA_KEY, JSON.stringify(validMeta));
    assert.doesNotThrow(() => validateCatalogLineI18nMetadataIfPresent(db, pack));

    db.prepare("UPDATE catalog_metadata SET value = ? WHERE key = ?").run(
      JSON.stringify({ schemaVersion: 1, lines: { "seoul-2": { name_en: "Line 2", name_ja: "", name_zh_hans: "2号线" } } }),
      LINE_I18N_CATALOG_METADATA_KEY,
    );
    assert.throws(() => validateCatalogLineI18nMetadataIfPresent(db, pack), /entry invalid for seoul-2/);
  } finally {
    db.close();
  }
});
