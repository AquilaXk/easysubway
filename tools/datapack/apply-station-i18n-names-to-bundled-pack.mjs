#!/usr/bin/env node
// 번들 nationwide 팩의 stations에 공식 KRIC 다국어 역명(name_ja, name_zh_hans,
// name_zh_hant)과 비어 있던 name_en을 채우고, lines.name_en은 기존 공식 노선도
// 정의가 보유한 영어명으로 채운다. 원천에 없는 역·언어·노선은 빈 값으로 두고,
// 이미 공식 값이 있는 행은 기존 값을 보존한다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { resolveLineEnglishName } from "./lib/line-i18n-names.mjs";
import {
  assertValidStationI18nSnapshot,
  normalizeEnglishStationNameLeadingCase,
  resolveStationLocalizedNames,
  STATION_I18N_SNAPSHOT_PATH,
} from "./lib/station-i18n-names.mjs";
import { sha256 } from "../lib/hash.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";
const DEFAULT_SNAPSHOT = STATION_I18N_SNAPSHOT_PATH;
const STATION_I18N_COLUMNS = ["name_ja", "name_zh_hans", "name_zh_hant"];

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(`station i18n postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`);
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
  const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length > 0) throw new Error("bundled datapack foreign_key_check failed");
}

export function readStationRows(database) {
  const columns = new Set(database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name));
  const projected = (name) => (columns.has(name) ? `s.${name}` : `''`);
  return database.prepare(`
    SELECT s.id, s.name_ko AS nameKo, s.name_en AS nameEn, s.region,
           ${projected("name_ja")} AS nameJa,
           ${projected("name_zh_hans")} AS nameZhHans,
           ${projected("name_zh_hant")} AS nameZhHant
    FROM stations s ORDER BY s.id
  `).all().map((row) => ({ ...row, lines: [] }));
}

function stationLinesByStationId(database) {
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
  return lines;
}

function resolveForDatabase(database, snapshot) {
  const stations = readStationRows(database);
  const lines = stationLinesByStationId(database);
  for (const station of stations) station.lines = lines.get(station.id) ?? [];
  return resolveStationLocalizedNames({ stations, records: snapshot.records });
}

function ensureColumns(database) {
  const columns = new Set(database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name));
  for (const column of STATION_I18N_COLUMNS) {
    if (!columns.has(column)) database.exec(`ALTER TABLE stations ADD COLUMN ${column} TEXT NOT NULL DEFAULT ''`);
  }
}

export function applyStationI18nNames(database, snapshot) {
  requireBundledCatalogVersion(database);
  database.exec("PRAGMA foreign_keys = ON");
  ensureColumns(database);
  const resolved = resolveForDatabase(database, snapshot);
  const update = database.prepare(`
    UPDATE stations
    SET name_en = ?, name_ja = ?, name_zh_hans = ?, name_zh_hant = ?
    WHERE id = ?
  `);
  let changed = 0;
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const [stationId, names] of resolved.byStationId) {
      const current = database.prepare("SELECT name_en, name_ja, name_zh_hans, name_zh_hant FROM stations WHERE id = ?").get(stationId);
      if (!current) throw new Error(`station disappeared during i18n update: ${stationId}`);
      const next = {
        name_en: names.nameEn || normalizeEnglishStationNameLeadingCase(current.name_en) || "",
        name_ja: names.nameJa ?? "",
        name_zh_hans: names.nameZhHans ?? "",
        name_zh_hant: names.nameZhHant ?? "",
      };
      if (next.name_en === current.name_en && next.name_ja === current.name_ja
        && next.name_zh_hans === current.name_zh_hans && next.name_zh_hant === current.name_zh_hant) continue;
      update.run(next.name_en, next.name_ja, next.name_zh_hans, next.name_zh_hant, stationId);
      changed += 1;
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return { changed, ...resolved };
}

export function readLineRows(database) {
  return database.prepare("SELECT id, name_ko AS nameKo, name_en AS nameEn FROM lines ORDER BY id").all();
}

export function applyLineEnglishNames(database) {
  const update = database.prepare("UPDATE lines SET name_en = ? WHERE id = ?");
  let changed = 0;
  database.exec("BEGIN IMMEDIATE");
  try {
    for (const row of readLineRows(database)) {
      const expected = resolveLineEnglishName(row.id);
      if (!expected || row.nameEn !== "") continue;
      update.run(expected, row.id);
      changed += 1;
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return { changed };
}

export function assertLineEnglishNames(database) {
  assertIntegrity(database);
  const rows = readLineRows(database);
  let mapped = 0;
  let filled = 0;
  for (const row of rows) {
    const expected = resolveLineEnglishName(row.id);
    if (!expected) continue;
    mapped += 1;
    if (row.nameEn === "") throw new Error(`bundled line English name is missing: ${row.id}`);
    filled += 1;
  }
  return { total: rows.length, mapped, filled, unmapped: rows.length - mapped };
}

export function assertStationI18nNames(database, snapshot) {
  requireBundledCatalogVersion(database);
  assertIntegrity(database);
  const columns = new Set(database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name));
  for (const column of STATION_I18N_COLUMNS) {
    if (!columns.has(column)) throw new Error(`bundled stations table is missing column: ${column}`);
  }
  const resolved = resolveForDatabase(database, snapshot);
  const stored = new Map(readStationRows(database).map((row) => [row.id, row]));
  for (const [stationId, names] of resolved.byStationId) {
    const row = stored.get(stationId);
    if (!row) throw new Error(`bundled station row missing: ${stationId}`);
    const expected = {
      nameEn: names.nameEn || normalizeEnglishStationNameLeadingCase(row.nameEn) || "",
      nameJa: names.nameJa ?? "",
      nameZhHans: names.nameZhHans ?? "",
      nameZhHant: names.nameZhHant ?? "",
    };
    if (row.nameEn !== expected.nameEn || row.nameJa !== expected.nameJa
      || row.nameZhHans !== expected.nameZhHans || row.nameZhHant !== expected.nameZhHant) {
      throw new Error(`bundled station i18n names are stale: ${stationId}`);
    }
  }
  return resolved;
}

function assertBundleIdentity(index, gzipBytes, sqliteBytes) {
  const pack = index.packs?.find(({ id }) => id === "nationwide");
  if (!pack || pack.sha256 !== sha256(gzipBytes)
    || pack.sqliteSha256 !== sha256(sqliteBytes)
    || pack.byteSize !== gzipBytes.length) {
    throw new Error("bundled nationwide station i18n pack index is stale");
  }
}

async function main() {
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const snapshotPath = path.resolve(root, option("--snapshot", DEFAULT_SNAPSHOT));
  const check = process.argv.includes("--check");
  const snapshot = assertValidStationI18nSnapshot(JSON.parse(await readFile(snapshotPath, "utf8")));
  const directory = await mkdtemp(path.join(os.tmpdir(), `station-i18n-pack-${randomUUID()}-`));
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
        const resolved = assertStationI18nNames(database, snapshot);
        const lineCoverage = assertLineEnglishNames(database);
        const sqliteBytes = await readFile(sqlitePath);
        assertBundleIdentity(JSON.parse(await readFile(indexPath, "utf8")), currentGzipBytes, sqliteBytes);
        process.stdout.write(`station i18n names verified: ${resolved.byStationId.size} matched stations, coverage=${JSON.stringify(resolved.coverage)}, lines=${JSON.stringify(lineCoverage)}\n`);
        return;
      }
      const result = applyStationI18nNames(database, snapshot);
      const lineResult = applyLineEnglishNames(database);
      assertStationI18nNames(database, snapshot);
      const lineCoverage = assertLineEnglishNames(database);
      process.stdout.write(`station i18n names applied: ${result.byStationId.size} matched stations, ${result.changed} rows changed, coverage=${JSON.stringify(result.coverage)}, lines=${JSON.stringify(lineCoverage)}, lineRowsChanged=${lineResult.changed}\n`);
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
