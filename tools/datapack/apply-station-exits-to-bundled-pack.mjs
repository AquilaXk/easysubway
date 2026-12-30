#!/usr/bin/env node
// 번들 nationwide 팩의 station_exits를 전국 정본 팩의 stationExits로 맞춘다.
// 정본 팩 행은 후보 생성기가 승인 원천에서 만든 값이므로 원천을 다시 수집하지 않는다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { boolFlag, optionalLatitude, optionalLongitude, requiredString, timestamp } from "./lib/datapack-value-validators.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { DAEGU_STATION_EXIT_SOURCE_ID } from "./lib/daegu-station-exit-mapping-ledger.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";

const defaultRoot = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_CANONICAL_PACK = "tools/datapack/release/nationwide-production-canonical-pack.json";
const DEFAULT_INVENTORY = "tools/datapack/source-inventory.json";
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function compareKeys(left, right) {
  return codepointCompare(left.id, right.id)
    || codepointCompare(`${left.stationId}\0${left.exitNumber}`, `${right.stationId}\0${right.exitNumber}`);
}

export function canonicalStationExitRows(pack) {
  if (!pack || !Array.isArray(pack.stationExits)) {
    throw new Error("canonical stationExits rows are missing");
  }
  const ids = new Set();
  const stationExitKeys = new Set();
  return pack.stationExits.map((row) => {
    const id = requiredString(row.id, "stationExits.id");
    const stationId = requiredString(row.stationId, `stationExits.stationId (${id})`);
    const exitNumber = requiredString(row.exitNumber, `stationExits.exitNumber (${id})`);
    if (ids.has(id)) throw new Error(`duplicate canonical station exit id: ${id}`);
    const stationExitKey = `${stationId}\0${exitNumber}`;
    if (stationExitKeys.has(stationExitKey)) {
      throw new Error(`duplicate canonical station exit station/number: ${stationId}:${exitNumber}`);
    }
    ids.add(id);
    stationExitKeys.add(stationExitKey);
    return {
      id,
      stationId,
      exitNumber,
      description: row.description ?? "",
      latitude: optionalLatitude(row.latitude, `stationExits.latitude (${id})`),
      longitude: optionalLongitude(row.longitude, `stationExits.longitude (${id})`),
      hasElevatorConnection: boolFlag(row.hasElevatorConnection, `stationExits.hasElevatorConnection (${id})`),
      sourceId: row.sourceId ?? "",
      sourceSnapshotId: row.sourceSnapshotId ?? "",
      dataSourceType: row.dataSourceType ?? "OFFICIAL_FILE",
      lastVerifiedAt: timestamp(row.lastVerifiedAt),
    };
  }).sort(compareKeys);
}

const INTERNAL_STATION_EXIT_SOURCE_IDS = new Set(["baseline-exit-source-capital"]);

function assertApprovedStationExitSources(rows, sourceInventory) {
  const sources = new Map((sourceInventory?.sources ?? []).map((source) => [source.id, source]));
  for (const sourceId of new Set(rows.map(({ sourceId }) => sourceId))) {
    if (INTERNAL_STATION_EXIT_SOURCE_IDS.has(sourceId)) continue;
    const source = sources.get(sourceId);
    if (!source) throw new Error(`station exit source is not in the source inventory: ${sourceId}`);
    if (source.productionUseAllowed !== true
      || !source.coverageScope?.sourceDomains?.includes("station_exits")
      || (sourceId === DAEGU_STATION_EXIT_SOURCE_ID && source.stationExitAdmissionEvidence == null)) {
      throw new Error(`station exit source is not approved for production: ${sourceId}`);
    }
  }
}

export async function readCanonicalStationExitRows({ canonicalPath, inventoryPath }) {
  const [document, sourceInventory] = await Promise.all([
    readFile(canonicalPath, "utf8").then((text) => JSON.parse(text)),
    readFile(inventoryPath, "utf8").then((text) => JSON.parse(text)),
  ]);
  const pack = Array.isArray(document?.packs)
    ? document.packs.find(({ id }) => id === "nationwide")
    : null;
  if (!pack) throw new Error("nationwide canonical pack is missing");
  const rows = canonicalStationExitRows(pack);
  assertApprovedStationExitSources(rows, sourceInventory);
  return rows;
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(
      `station exit postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`,
    );
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
  const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length > 0) throw new Error("bundled datapack foreign_key_check failed");
}

export function replaceStationExitRowsInDatabase(database, rows) {
  requireBundledCatalogVersion(database);
  database.exec("PRAGMA foreign_keys = ON");
  const insertExit = database.prepare(`
    INSERT INTO station_exits (
      id, station_id, exit_number, description, latitude, longitude,
      has_elevator_connection, source_id, source_snapshot_id, data_source_type, last_verified_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec("PRAGMA defer_foreign_keys = ON");
    database.exec("DELETE FROM station_exits");
    for (const row of rows) {
      insertExit.run(
        row.id, row.stationId, row.exitNumber, row.description, row.latitude, row.longitude,
        row.hasElevatorConnection, row.sourceId, row.sourceSnapshotId, row.dataSourceType, row.lastVerifiedAt,
      );
    }
    database.prepare(`
      DELETE FROM data_quality_records
      WHERE LOWER(target_type) = 'station_exit'
        AND target_id NOT IN (SELECT id FROM station_exits)
    `).run();
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return { stationExits: rows.length };
}

function storedStationExitRows(database) {
  return database.prepare(`
    SELECT id, station_id AS stationId, exit_number AS exitNumber, description,
      latitude, longitude, has_elevator_connection AS hasElevatorConnection,
      source_id AS sourceId, source_snapshot_id AS sourceSnapshotId,
      data_source_type AS dataSourceType, last_verified_at AS lastVerifiedAt
    FROM station_exits ORDER BY id COLLATE BINARY
  `).all().map((row) => ({ ...row }));
}

export function assertBundleStationExitRows(database, rows) {
  requireBundledCatalogVersion(database);
  assertIntegrity(database);
  if (JSON.stringify(storedStationExitRows(database)) !== JSON.stringify(rows)) {
    throw new Error("bundled nationwide station exits are stale");
  }
}

function assertBundleIdentity(index, gzipBytes, sqliteBytes) {
  const pack = index.packs?.find(({ id }) => id === "nationwide");
  if (!pack || pack.sha256 !== sha256(gzipBytes)
    || pack.sqliteSha256 !== sha256(sqliteBytes)
    || pack.byteSize !== gzipBytes.length) {
    throw new Error("bundled nationwide station exits pack index is stale");
  }
}

async function main() {
  const root = path.resolve(option("--root", defaultRoot));
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const canonicalPath = path.resolve(root, option("--canonical", DEFAULT_CANONICAL_PACK));
  const inventoryPath = path.resolve(root, option("--inventory", DEFAULT_INVENTORY));
  const check = process.argv.includes("--check");
  const rows = await readCanonicalStationExitRows({ canonicalPath, inventoryPath });
  const directory = await mkdtemp(path.join(os.tmpdir(), `station-exit-pack-${randomUUID()}-`));
  try {
    const sqlitePath = path.join(directory, "nationwide.sqlite");
    const currentGzipBytes = await readFile(packPath);
    await writeFile(sqlitePath, gunzipWithLimit(currentGzipBytes, {
      maxOutputLength: 512 * 1024 * 1024,
      label: "nationwide bundled pack",
    }));
    if (check) {
      const database = new DatabaseSync(sqlitePath, { readOnly: true });
      try {
        assertBundleStationExitRows(database, rows);
      } finally {
        database.close();
      }
      assertBundleIdentity(JSON.parse(await readFile(indexPath, "utf8")), currentGzipBytes, await readFile(sqlitePath));
      return;
    }
    const database = new DatabaseSync(sqlitePath);
    try {
      replaceStationExitRowsInDatabase(database, rows);
      assertBundleStationExitRows(database, rows);
    } finally {
      database.close();
    }
    const sqliteBytes = await readFile(sqlitePath);
    const gzipBytes = gzipBundledPack(sqliteBytes);
    const index = JSON.parse(await readFile(indexPath, "utf8"));
    const pack = index.packs?.find(({ id }) => id === "nationwide");
    if (!pack) throw new Error("nationwide pack index entry is missing");
    Object.assign(pack, {
      sha256: sha256(gzipBytes),
      sqliteSha256: sha256(sqliteBytes),
      byteSize: gzipBytes.length,
    });
    await writeFile(packPath, gzipBytes);
    await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    process.stdout.write(`station exit rows synced: ${rows.length}\n`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
