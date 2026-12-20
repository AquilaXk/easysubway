#!/usr/bin/env node
// 번들 nationwide 팩의 station_lines.platform_info를 KRIC 공식 승강장·화장실
// 스냅샷에서 만든 값으로 동기화한다. 정본 팩은 역·호선 식별자만 쓰고 규칙 생성
// platform_info 값은 더 이상 번들에 옮기지 않는다. kric-station-toilet이 운영
// 사용 승인(공공누리 1유형 출처표시 포함)된 경우에만 toiletGate를 함께 반영한다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import {
  assertOfficialPlatformSourceAdmitted,
  buildOfficialPlatformInfoMap,
  formatOfficialPlatformInfo,
  isOfficialToiletSourceAdmitted,
} from "./lib/kric-official-platform-info.mjs";
import { sha256 } from "../lib/hash.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_CANONICAL_PACK = "tools/datapack/release/nationwide-production-canonical-pack.json";
const DEFAULT_INVENTORY = "tools/datapack/source-inventory.json";
const DEFAULT_ROSTERS = "tools/datapack/sources/kric-nationwide-route-rosters-20261001T050420765Z.json";
const DEFAULT_SNAPSHOT = "tools/datapack/sources/kric-nationwide-platform-toilet-20261218.json";
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function keyOf(stationId, lineId) {
  return `${stationId}:${lineId}`;
}

async function readOfficialPlatformInfo({
  canonicalPath,
  inventoryPath,
  snapshotPath,
  rostersPath,
}) {
  const [document, sourceInventory, snapshot, rosters] = await Promise.all([
    readFile(canonicalPath, "utf8").then((text) => JSON.parse(text)),
    readFile(inventoryPath, "utf8").then((text) => JSON.parse(text)),
    readFile(snapshotPath, "utf8").then((text) => JSON.parse(text)),
    readFile(rostersPath, "utf8").then((text) => JSON.parse(text)),
  ]);
  assertOfficialPlatformSourceAdmitted(sourceInventory);
  const pack = Array.isArray(document?.packs)
    ? document.packs.find(({ id }) => id === "nationwide")
    : null;
  if (!pack || !Array.isArray(pack.stationLines) || pack.stationLines.length === 0) {
    throw new Error("nationwide canonical pack stationLines are missing");
  }
  const includeToiletGate = isOfficialToiletSourceAdmitted(sourceInventory);
  const official = buildOfficialPlatformInfoMap({ pack, rosters, snapshot, includeToiletGate });
  const rows = new Map();
  for (const line of pack.stationLines) {
    const stationId = line?.stationId;
    const lineId = line?.lineId;
    if (typeof stationId !== "string" || stationId.length === 0
      || typeof lineId !== "string" || lineId.length === 0) {
      throw new Error("canonical stationLine identity is invalid");
    }
    const key = keyOf(stationId, lineId);
    if (rows.has(key)) throw new Error(`duplicate canonical stationLine: ${key}`);
    if (!official.has(key)) {
      throw new Error(`official platform_info has no station line: ${key}`);
    }
    const platformInfo = formatOfficialPlatformInfo(official.get(key));
    const parsed = JSON.parse(platformInfo);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(`official platform_info must be a JSON object: ${key}`);
    }
    if (typeof line.stationCode !== "string" || !Number.isSafeInteger(line.lineSequence)) {
      throw new Error(`canonical stationLine station code or sequence is invalid: ${key}`);
    }
    rows.set(key, {
      stationCode: line.stationCode,
      lineSequence: line.lineSequence,
      platformInfo,
    });
  }
  return rows;
}

function storedStationLines(database) {
  return database.prepare(`
    SELECT station_id AS stationId, line_id AS lineId, station_code AS stationCode,
           line_sequence AS lineSequence, platform_info AS platformInfo
    FROM station_lines
    ORDER BY station_id, line_id
  `).all().map((row) => ({ ...row }));
}

function assertBundleMatchesCanonical(database, canonical) {
  const bundleRows = storedStationLines(database);
  if (bundleRows.length !== canonical.size) {
    throw new Error(
      `bundled station_lines row count ${bundleRows.length} does not match canonical ${canonical.size}`,
    );
  }
  for (const row of bundleRows) {
    const key = keyOf(row.stationId, row.lineId);
    const expected = canonical.get(key);
    if (!expected) throw new Error(`bundled station_lines has no canonical row: ${key}`);
    if (row.stationCode !== expected.stationCode || row.lineSequence !== expected.lineSequence) {
      throw new Error(`bundled station_lines identity differs from canonical: ${key}`);
    }
    if (row.platformInfo !== expected.platformInfo) {
      throw new Error(`bundled station_lines.platform_info is stale: ${key}`);
    }
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(
      `platform_info postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`,
    );
  }
}

function applyPlatformInfo(sqlitePath, canonical) {
  const database = new DatabaseSync(sqlitePath);
  try {
    requireBundledCatalogVersion(database);
    database.exec("PRAGMA foreign_keys = ON");
    const bundleRows = storedStationLines(database);
    if (bundleRows.length !== canonical.size) {
      throw new Error(
        `bundled station_lines row count ${bundleRows.length} does not match canonical ${canonical.size}`,
      );
    }
    for (const row of bundleRows) {
      const key = keyOf(row.stationId, row.lineId);
      const expected = canonical.get(key);
      if (!expected) throw new Error(`bundled station_lines has no canonical row: ${key}`);
      if (row.stationCode !== expected.stationCode || row.lineSequence !== expected.lineSequence) {
        throw new Error(`bundled station_lines identity differs from canonical: ${key}`);
      }
    }
    const staleRows = bundleRows.filter(
      (row) => row.platformInfo !== canonical.get(keyOf(row.stationId, row.lineId)).platformInfo,
    );
    if (staleRows.length === 0) {
      assertIntegrity(database);
      return 0;
    }
    const update = database.prepare(
      "UPDATE station_lines SET platform_info = ? WHERE station_id = ? AND line_id = ?",
    );
    database.exec("BEGIN IMMEDIATE");
    try {
      for (const row of bundleRows) {
        update.run(
          canonical.get(keyOf(row.stationId, row.lineId)).platformInfo,
          row.stationId,
          row.lineId,
        );
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
    assertIntegrity(database);
    return staleRows.length;
  } finally {
    database.close();
  }
}

function assertStoredPlatformInfo(sqlitePath, canonical) {
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    requireBundledCatalogVersion(database);
    assertIntegrity(database);
    assertBundleMatchesCanonical(database, canonical);
  } finally {
    database.close();
  }
}

async function main() {
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const canonicalPath = path.resolve(root, option("--canonical", DEFAULT_CANONICAL_PACK));
  const inventoryPath = path.resolve(root, option("--inventory", DEFAULT_INVENTORY));
  const snapshotPath = path.resolve(root, option("--snapshot", DEFAULT_SNAPSHOT));
  const rostersPath = path.resolve(root, option("--rosters", DEFAULT_ROSTERS));
  const check = process.argv.includes("--check");
  const canonical = await readOfficialPlatformInfo({
    canonicalPath,
    inventoryPath,
    snapshotPath,
    rostersPath,
  });
  const directory = await mkdtemp(path.join(os.tmpdir(), `platform-info-pack-${randomUUID()}-`));
  try {
    const sqlitePath = path.join(directory, "nationwide.sqlite");
    const currentGzipBytes = await readFile(packPath);
    await writeFile(sqlitePath, gunzipWithLimit(currentGzipBytes, {
      maxOutputLength: 512 * 1024 * 1024,
      label: "nationwide bundled pack",
    }));
    if (check) {
      assertStoredPlatformInfo(sqlitePath, canonical);
      const sqliteBytes = await readFile(sqlitePath);
      const index = JSON.parse(await readFile(indexPath, "utf8"));
      const pack = index.packs?.find(({ id }) => id === "nationwide");
      if (!pack || pack.sha256 !== sha256(currentGzipBytes)
        || pack.sqliteSha256 !== sha256(sqliteBytes)
        || pack.byteSize !== currentGzipBytes.length) {
        throw new Error("bundled nationwide platform info pack index is stale");
      }
      return;
    }
    const changedRows = applyPlatformInfo(sqlitePath, canonical);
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
    process.stdout.write(`platform_info rows updated: ${changedRows}\n`);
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
