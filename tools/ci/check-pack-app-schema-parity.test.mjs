import assert from "node:assert/strict";
import test from "node:test";

import {
  checkPackAppSchemaParity,
  evaluatePackAppSchemaParity,
  evaluateRawSqlTableContract,
  scanRawSqlTableTokens,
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

test("scanRawSqlTableTokens ignores SQL-like prose in Dart string literals", () => {
  const tokens = scanRawSqlTableTokens([
    {
      path: "generated/l10n/app_localizations_en.dart",
      text: `
class AppLocalizationsEn {
  String get mapApp => 'Coordinates copied. Paste them into a map app.';
  String get removeFavorite => 'Remove from favorites';
  String get updateFailed => "Couldn't update your favorites.";
  String get album => 'Choose from album';
  String get clearDevice => 'Review what will be cleared from this device.';
  String get excluded => 'Select the lines to exclude from route search. Selected lines will be excluded from routes.';
  String get updateGuidance => 'Update the app from the store to continue using route search.';
  String fromTo(String origin, String destination) => 'From $origin to $destination';
}
`,
    },
  ]);

  assert.deepEqual([...tokens.keys()], []);
});

test("scanRawSqlTableTokens ignores Dart comments and for-in loops", () => {
  const tokens = scanRawSqlTableTokens([
    {
      path: "features/sample.dart",
      text: `
// SELECT * FROM line_comment_table
/* UPDATE block_comment_table SET value = 1 */
for (final table in allTables) {
  // JOIN loop_comment_table
}
`,
    },
  ]);

  assert.deepEqual([...tokens.keys()], []);
});

test("scanRawSqlTableTokens reads SQL string literals and skips interpolation and SQL keywords", () => {
  const tokens = scanRawSqlTableTokens([
    {
      path: "features/sample.dart",
      text: `
final stations = customSelect('''
  SELECT s.id
  FROM stations s
  JOIN station_lines sl ON sl.station_id = s.id
  WHERE s.id IN ($ids)
''');
final rescued = customStatement('CREATE TABLE IF NOT EXISTS route_map_positions (id TEXT)');
final updated = customStatement('''
UPDATE route_map_positions
SET source_id = ?
WHERE id = ?
''');
final altered = customStatement('ALTER TABLE $tableName ADD COLUMN $columnName $definition');
final alteredBrace = customStatement('ALTER TABLE \${tableName} ADD COLUMN \${columnName} TEXT');
final upserted = customStatement('''
INSERT INTO favorite_routes (id) VALUES (?)
ON CONFLICT(id) DO UPDATE SET added_at = ?
''');
final deleted = r'DELETE FROM data_pack_update_state WHERE key = ?';
`,
    },
  ]);

  assert.deepEqual([...tokens.keys()].sort(), [
    "data_pack_update_state",
    "favorite_routes",
    "route_map_positions",
    "station_lines",
    "stations",
  ]);
});

test("evaluateRawSqlTableContract rejects a table referenced only in a new raw SQL literal", () => {
  const tokens = scanRawSqlTableTokens([
    {
      path: "features/route/data/new_repository.dart",
      text: "final rows = customSelect('SELECT id FROM route_new_table');",
    },
  ]);
  const report = evaluateRawSqlTableContract({
    tokens,
    driftTables: ["stations"],
    userDriftTables: [],
    contractTables: ["route_map_positions"],
    ignoredTokens: [],
  });

  assert.deepEqual(report.observed, ["route_new_table"]);
  assert.match(
    report.errors.join(" / "),
    /앱 raw SQL이 참조하는 'route_new_table'이 계약에 없다/,
  );
});

test("checkPackAppSchemaParity passes on the current repository state", async () => {
  const report = await checkPackAppSchemaParity();
  assert.deepEqual(report.documentErrors, []);
  assert.equal(report.ok, true);
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0].packUserVersion, 19);
  assert.equal(report.results[0].appSchemaVersion, 20);
  assert.equal(report.results[0].migrationMayRun, true);
});
