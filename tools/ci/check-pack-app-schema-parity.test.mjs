import assert from "node:assert/strict";
import test from "node:test";

import {
  checkPackAppSchemaParity,
  evaluatePackAppSchemaParity,
} from "./check-pack-app-schema-parity.mjs";

test("evaluatePackAppSchemaParity rejects pack user_version higher than app schema version", () => {
  const report = evaluatePackAppSchemaParity({
    packId: "nationwide",
    assetPath: "apps/mobile/assets/datapacks/nationwide.sqlite.gz",
    packTables: ["stations", "station_lines"],
    packIndexes: ["idx_station_exits_station"],
    packUserVersion: 19,
    appSchemaVersion: 18,
    driftTables: ["stations", "station_lines"],
    rawSqlTables: [],
    absenceTolerantTables: [],
    schemaIndexes: new Map([["idx_station_exits_station", "station_exits"]]),
    rescuableTables: new Set(),
    allowlistEntry: undefined,
  });

  assert.equal(report.ok, false);
  assert.match(report.failures.join(" / "), /팩 user_version\(19\)이 앱 catalogDatabaseSchemaVersion\(18\)보다 높다/);
});

test("evaluatePackAppSchemaParity tolerates missing ABSENCE_TOLERATED tables while rejecting unallowed missing tables", () => {
  const tolerated = evaluatePackAppSchemaParity({
    packId: "nationwide",
    assetPath: "apps/mobile/assets/datapacks/nationwide.sqlite.gz",
    packTables: ["stations", "station_lines"],
    packIndexes: ["idx_stations_normalized_name"],
    packUserVersion: 19,
    appSchemaVersion: 19,
    driftTables: ["stations", "station_lines"],
    rawSqlTables: ["station_contacts", "transfer_guide_sources", "transfer_guide_steps"],
    absenceTolerantTables: ["station_contacts", "transfer_guide_sources", "transfer_guide_steps"],
    schemaIndexes: new Map([["idx_stations_normalized_name", "stations"]]),
    rescuableTables: new Set(),
    allowlistEntry: undefined,
  });

  assert.equal(tolerated.ok, true);
  assert.deepEqual(tolerated.toleratedMissingTables, [
    "station_contacts",
    "transfer_guide_sources",
    "transfer_guide_steps",
  ]);
  assert.deepEqual(tolerated.missingTables, []);

  const blocked = evaluatePackAppSchemaParity({
    packId: "nationwide",
    assetPath: "apps/mobile/assets/datapacks/nationwide.sqlite.gz",
    packTables: ["stations"],
    packIndexes: ["idx_stations_normalized_name"],
    packUserVersion: 19,
    appSchemaVersion: 19,
    driftTables: ["stations", "station_lines"],
    rawSqlTables: [],
    absenceTolerantTables: [],
    schemaIndexes: new Map([["idx_stations_normalized_name", "stations"]]),
    rescuableTables: new Set(),
    allowlistEntry: undefined,
  });

  assert.equal(blocked.ok, false);
  assert.deepEqual(blocked.unallowedMissingTables, ["station_lines"]);
});

test("checkPackAppSchemaParity passes on the current repository state", async () => {
  const report = await checkPackAppSchemaParity();
  assert.deepEqual(report.documentErrors, []);
  assert.equal(report.ok, true);
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].packUserVersion, 19);
  assert.equal(report.results[0].appSchemaVersion, 19);
});
