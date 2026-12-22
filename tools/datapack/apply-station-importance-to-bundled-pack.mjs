#!/usr/bin/env node
// 번들 nationwide 팩의 stations.importance_score를 일별 승하차 snapshot에서 계산한
// 역별 일평균 승차+하차 인원으로 채운다. 매칭되지 않은 역은 0으로 둔다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import {
  assertValidStationImportanceSnapshot,
  resolveStationImportance,
  STATION_IMPORTANCE_COLUMN,
  stationImportanceSummary,
} from "./lib/station-importance.mjs";
import { sha256 } from "../lib/hash.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";
const DEFAULT_SNAPSHOT = "tools/datapack/sources/station-ridership-daily-20261219.json";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(`station importance postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`);
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
  const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length > 0) throw new Error("bundled datapack foreign_key_check failed");
}

export function readStationRows(database) {
  const lines = new Map();
  for (const row of database.prepare(`
    SELECT sl.station_id AS stationId, l.name_ko AS lineName
    FROM station_lines sl JOIN lines l ON l.id = sl.line_id
    ORDER BY sl.station_id, l.name_ko
  `).all()) {
    const bucket = lines.get(row.stationId);
    if (bucket) bucket.push(row.lineName);
    else lines.set(row.stationId, [row.lineName]);
  }
  return database.prepare(`
    SELECT id, name_ko AS nameKo, name_sub AS nameSub, region
    FROM stations ORDER BY id
  `).all().map((row) => ({
    ...row,
    lines: lines.get(row.id) ?? [],
  }));
}

function resolveForDatabase(database, snapshot) {
  return resolveStationImportance({ stations: readStationRows(database), snapshot });
}

function ensureColumn(database) {
  const columns = new Set(database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name));
  if (!columns.has(STATION_IMPORTANCE_COLUMN)) {
    database.exec(`ALTER TABLE stations ADD COLUMN ${STATION_IMPORTANCE_COLUMN} REAL NOT NULL DEFAULT 0`);
  }
}

export function applyStationImportance(database, snapshot) {
  requireBundledCatalogVersion(database);
  database.exec("PRAGMA foreign_keys = ON");
  ensureColumn(database);
  const resolved = resolveForDatabase(database, snapshot);
  const current = new Map(database.prepare(
    `SELECT id, ${STATION_IMPORTANCE_COLUMN} AS score FROM stations`,
  ).all().map((row) => [row.id, row.score]));
  const update = database.prepare(`UPDATE stations SET ${STATION_IMPORTANCE_COLUMN} = ? WHERE id = ?`);
  let changed = 0;
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const stationId of current.keys()) {
      const next = resolved.stationScores.get(stationId)?.score ?? 0;
      if (current.get(stationId) === next) continue;
      update.run(next, stationId);
      changed += 1;
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return { changed, ...resolved, summary: stationImportanceSummary(resolved) };
}

export function assertStationImportance(database, snapshot) {
  requireBundledCatalogVersion(database);
  assertIntegrity(database);
  const columns = new Set(database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name));
  if (!columns.has(STATION_IMPORTANCE_COLUMN)) {
    throw new Error(`bundled stations table is missing column: ${STATION_IMPORTANCE_COLUMN}`);
  }
  const resolved = resolveForDatabase(database, snapshot);
  const stored = new Map(database.prepare(
    `SELECT id, ${STATION_IMPORTANCE_COLUMN} AS score FROM stations`,
  ).all().map((row) => [row.id, row.score]));
  for (const [stationId, score] of stored) {
    const expected = resolved.stationScores.get(stationId)?.score ?? 0;
    if (typeof score !== "number" || Math.abs(score - expected) > 1e-9) {
      throw new Error(`bundled station importance score is stale: ${stationId}`);
    }
  }
  return resolved;
}

function assertBundleIdentity(index, gzipBytes, sqliteBytes) {
  const pack = index.packs?.find(({ id }) => id === "nationwide");
  if (!pack || pack.sha256 !== sha256(gzipBytes)
    || pack.sqliteSha256 !== sha256(sqliteBytes)
    || pack.byteSize !== gzipBytes.length) {
    throw new Error("bundled nationwide station importance pack index is stale");
  }
}

async function main() {
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const snapshotPath = path.resolve(root, option("--snapshot", DEFAULT_SNAPSHOT));
  const check = process.argv.includes("--check");
  const snapshot = assertValidStationImportanceSnapshot(JSON.parse(await readFile(snapshotPath, "utf8")));
  const directory = await mkdtemp(path.join(os.tmpdir(), `station-importance-pack-${randomUUID()}-`));
  try {
    const sqlitePath = path.join(directory, "nationwide.sqlite");
    const currentGzipBytes = await readFile(packPath);
    await writeFile(sqlitePath, gunzipWithLimit(currentGzipBytes, {
      maxOutputLength: 512 * 1024 * 1024,
      label: "nationwide bundled pack",
    }));
    const database = new DatabaseSync(sqlitePath, { readOnly: check });
    try {
      if (check) {
        const resolved = assertStationImportance(database, snapshot);
        const sqliteBytes = await readFile(sqlitePath);
        assertBundleIdentity(JSON.parse(await readFile(indexPath, "utf8")), currentGzipBytes, sqliteBytes);
        process.stdout.write(`station importance verified: ${JSON.stringify(stationImportanceSummary(resolved))} sourceUnmatchedPairs=${resolved.unmatchedSourceRows.length}\n`);
        return;
      }
      const result = applyStationImportance(database, snapshot);
      assertStationImportance(database, snapshot);
      process.stdout.write(`station importance applied: ${JSON.stringify(result.summary)} sourceUnmatchedPairs=${result.unmatchedSourceRows.length} rowsChanged=${result.changed}\n`);
    } finally {
      database.close();
    }
    if (check) return;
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
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? "")).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
