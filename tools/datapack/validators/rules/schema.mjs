import { hasTable } from "../../lib/validate-datapack-signatures.mjs";

const allowedRealtimeDatapackTables = new Set([
  "realtime_provider_line_mappings",
  "realtime_provider_station_mappings",
]);

export function validateSqliteHeaderAndTables(
  database,
  pack,
  { maxPublicCatalogUserVersion = null } = {},
) {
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
}

export function validateNoRealtimePayloadTables(database, pack) {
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

export function validateMinimumTableRows(database, pack) {
  for (const [tableName, minimumRows] of Object.entries(pack.minimumTableRows ?? {})) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(tableName)) {
      throw new Error(`${pack.id}@${pack.version} invalid table name in minimumTableRows: ${tableName}`);
    }
    const row = database.prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`).get();
    if (row.count < minimumRows) {
      throw new Error(`${pack.id}@${pack.version} ${tableName} row count ${row.count} is below ${minimumRows}`);
    }
  }
}

export function validateRegionalQualityMetricsMatchDatabase(database, pack) {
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
