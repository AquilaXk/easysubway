// 코레일 ITX-청춘 공통 상수·운행일/시각 유틸·원천 HTTP 조회·역 카탈로그 팩 로더.

import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readResponseTextWithLimit } from "./bounded-zlib.mjs";
import { DatabaseSync } from "node:sqlite";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  canonicalJson,
  validateArtifactComponentManifest,
} from "./manifest-validation.mjs";
import { sha256 } from "../../lib/hash.mjs";

export const API_ORIGIN = "https://apis.data.go.kr";
export const DETAIL_URL = "https://www.data.go.kr/data/15125762/openapi.do";
export const TRAVELER_TRAIN_RUN_INFO_ENDPOINT = "https://apis.data.go.kr/B551457/run/v2/travelerTrainRunInfo2";
export const ITX_MAJOR_STOP_FALLBACK_POLICY_VERSION = "itx-major-stop-fallback-v1";
export const ITX_MAJOR_STOP_FALLBACK_PROVENANCE = "KORAIL_TRAIN_RUN_INFO2_TEMPLATE_REDATED";
export const LINE_ID = "line-54a7b980b7c3";
export const CAPITAL_APPROACH_LINE_ID = "line-6e39be0cb6e2";
export const TOPOLOGY_EVIDENCE_PATH = "tools/datapack/itx-cheongchun-topology-evidence.json";
export const STATION_CATALOG_NODE_VERSION = "24.19.0";
export const STATION_CATALOG_SQLITE_VERSION = "3.53.3";
export const PASSENGER_STOP_NAMES = new Set(["시발", "여객승하차", "종착"].map(normalize));
export const ITX_CORRIDOR_MATRIX = Object.freeze([
  ["station-8aa315864466", "용산", CAPITAL_APPROACH_LINE_ID, 28, 1], ["station-c0679b9a6cf8", "옥수", CAPITAL_APPROACH_LINE_ID, 32, 2], ["station-e5cf592cf355", "왕십리", CAPITAL_APPROACH_LINE_ID, 34, 3],
  ["station-b819702fa7d9", "청량리", LINE_ID, 1, 4], ["station-28e5946b8e67", "회기", LINE_ID, 2, 5], ["station-edf782c1647a", "중랑", LINE_ID, 3, 6], ["station-83bcb1eae340", "상봉", LINE_ID, 4, 7], ["station-0ef4e01fa401", "망우", LINE_ID, 5, 8], ["station-b42d22b753ca", "광운대", LINE_ID, 5, 8], ["station-b49a8c5ce5e5", "신내", LINE_ID, 6, 9], ["station-7bc666ad036c", "갈매", LINE_ID, 7, 10], ["station-6f6328bd8ba0", "별내", LINE_ID, 8, 11], ["station-b52ac4dfe64e", "퇴계원", LINE_ID, 9, 12], ["station-2ccf5647f7f7", "사릉", LINE_ID, 10, 13], ["station-10c3ee5f17ae", "금곡", LINE_ID, 11, 14], ["station-f3d9c93ba7d6", "평내호평", LINE_ID, 12, 15], ["station-7dd96f599b01", "천마산", LINE_ID, 13, 16], ["station-661ff65ea040", "마석", LINE_ID, 14, 17], ["station-c7f9f6a29fc1", "대성리", LINE_ID, 15, 18], ["station-6c1f50a5aa3b", "청평", LINE_ID, 16, 19], ["station-d768f1b7c64e", "상천", LINE_ID, 17, 20], ["station-4f6045ff9103", "가평", LINE_ID, 18, 21], ["station-236845fc4e8b", "굴봉산", LINE_ID, 19, 22], ["station-add5012df314", "백양리", LINE_ID, 20, 23], ["station-30ba86472e55", "강촌", LINE_ID, 21, 24], ["station-67e47e3e2da2", "김유정", LINE_ID, 22, 25], ["station-d5e344125b52", "남춘천", LINE_ID, 23, 26], ["station-dd14cfb89cbc", "춘천", LINE_ID, 24, 27],
].map(([canonicalStationId, nameKo, lineId, rawLineSequence, corridorSequence]) => Object.freeze({ canonicalStationId, nameKo, lineId, rawLineSequence, corridorSequence })));
export const CAPITAL_APPROACH_STATIONS = Object.freeze(ITX_CORRIDOR_MATRIX.slice(0, 3).map(({ canonicalStationId, nameKo, lineId, corridorSequence }) => Object.freeze({ canonicalStationId, nameKo, lineId, corridorSequence })));
export const ITX_CORRIDOR = Object.freeze(ITX_CORRIDOR_MATRIX.map(({ canonicalStationId, nameKo, lineId, corridorSequence }) => Object.freeze({ canonicalStationId, nameKo, lineId, corridorSequence })));
export const TABLE_XINFO = Object.freeze({
  stations: [["id", "TEXT", 1, null, 1], ["name_ko", "TEXT", 1, null, 0], ["name_en", "TEXT", 1, "''", 0], ["name_sub", "TEXT", 1, "''", 0], ["normalized_name", "TEXT", 1, null, 0], ["region", "TEXT", 1, "''", 0]],
  station_aliases: [["station_id", "TEXT", 1, null, 0], ["alias", "TEXT", 1, null, 0], ["normalized_alias", "TEXT", 1, null, 0]],
  lines: [["id", "TEXT", 1, null, 1], ["name_ko", "TEXT", 1, null, 0], ["name_en", "TEXT", 1, "''", 0]],
  station_lines: [["station_id", "TEXT", 1, null, 1], ["line_id", "TEXT", 1, null, 2], ["station_code", "TEXT", 1, "''", 0], ["line_sequence", "INTEGER", 1, null, 0]],
  station_search_index: [["station_id", "TEXT", 1, null, 1], ["token", "TEXT", 1, null, 4], ["normalized_token", "TEXT", 1, null, 3], ["source_kind", "TEXT", 1, null, 2]],
});
export const TABLE_DDL = Object.freeze({
  stations: "CREATE TABLE stations(id TEXT NOT NULL PRIMARY KEY,name_ko TEXT NOT NULL,name_en TEXT NOT NULL DEFAULT '',name_sub TEXT NOT NULL DEFAULT '',normalized_name TEXT NOT NULL,region TEXT NOT NULL DEFAULT '')",
  station_aliases: "CREATE TABLE station_aliases(station_id TEXT NOT NULL,alias TEXT NOT NULL,normalized_alias TEXT NOT NULL,FOREIGN KEY(station_id) REFERENCES stations(id))",
  lines: "CREATE TABLE lines(id TEXT NOT NULL PRIMARY KEY,name_ko TEXT NOT NULL,name_en TEXT NOT NULL DEFAULT '')",
  station_lines: "CREATE TABLE station_lines(station_id TEXT NOT NULL,line_id TEXT NOT NULL,station_code TEXT NOT NULL DEFAULT '',line_sequence INTEGER NOT NULL,PRIMARY KEY(station_id,line_id),FOREIGN KEY(station_id) REFERENCES stations(id),FOREIGN KEY(line_id) REFERENCES lines(id))",
  station_search_index: "CREATE TABLE station_search_index(station_id TEXT NOT NULL,token TEXT NOT NULL,normalized_token TEXT NOT NULL,source_kind TEXT NOT NULL CHECK(source_kind IN ('STATION_NAME','STATION_ALIAS')),PRIMARY KEY(station_id,source_kind,normalized_token,token),FOREIGN KEY(station_id) REFERENCES stations(id))",
});
export const completenessCatalogSnapshots = new WeakMap();
export const EXPECTED_FIELDS = Object.freeze({
  codes: Object.freeze(["code", "type", "value"]),
  plan: Object.freeze([
    "run_ymd", "trn_no", "dptre_stn_cd", "dptre_stn_nm", "arvl_stn_cd", "arvl_stn_nm",
    "trn_plan_dptre_dt", "trn_plan_arvl_dt",
  ]),
  info: Object.freeze([
    "run_ymd", "trn_no", "trn_run_sn", "stn_cd", "stn_nm", "mrnt_cd", "mrnt_nm",
    "uppln_dn_se_cd", "stop_se_cd", "stop_se_nm", "trn_dptre_dt", "trn_arvl_dt",
  ]),
});

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function snapshotStationCatalog(stationCatalogPackPath) {
  const canonical = readCanonicalLine(stationCatalogPackPath);
  canonical.close();
  const identity = freezePlain(canonical.identity);
  return freezePlain({
    canonical: {
      stationLookups: [...canonical.byName.entries()].map(([name, stations]) => ({ name, stations })),
      rosterStations: canonical.rosterStations,
      identity,
    },
    identity,
  });
}

export function openStationCatalogPack(stationCatalogPackPath) {
  if (process.versions.node !== STATION_CATALOG_NODE_VERSION
    || process.versions.sqlite !== STATION_CATALOG_SQLITE_VERSION) {
    throw new Error(`STATION_CATALOG_RUNTIME_UNSUPPORTED: requires Node ${STATION_CATALOG_NODE_VERSION} / SQLite ${STATION_CATALOG_SQLITE_VERSION}, received Node ${process.versions.node} / SQLite ${process.versions.sqlite ?? "unknown"}`);
  }
  let tempDir = null;
  let db = null;
  try {
    requiredString(stationCatalogPackPath, "stationCatalogPackPath");
    const root = path.resolve(stationCatalogPackPath);
    const rootStat = lstatSync(root);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error();
    const rootReal = realpathSync(root);
    const entries = readdirSync(root, { withFileTypes: true });
    if (entries.length !== 2 || !entries.some(({ name }) => name === "manifest.json") || !entries.some(({ name }) => name === "payload")) throw new Error();
    const payloadDir = path.join(root, "payload");
    const manifestStat = lstatSync(path.join(root, "manifest.json"));
    const payloadStat = lstatSync(payloadDir);
    if (!manifestStat.isFile() || manifestStat.isSymbolicLink() || !payloadStat.isDirectory() || payloadStat.isSymbolicLink()) throw new Error();
    if (realpathSync(payloadDir) !== path.join(rootReal, "payload")) throw new Error();
    const payloadEntries = readdirSync(payloadDir, { withFileTypes: true });
    if (payloadEntries.length !== 1 || payloadEntries[0].name !== "catalog.sqlite") throw new Error();
    const sqlitePath = path.join(payloadDir, "catalog.sqlite");
    const sqliteStat = lstatSync(sqlitePath);
    if (!sqliteStat.isFile() || sqliteStat.isSymbolicLink() || realpathSync(sqlitePath) !== path.join(rootReal, "payload", "catalog.sqlite")) throw new Error();
    const manifestBytes = readFileSync(path.join(root, "manifest.json"));
    const manifest = JSON.parse(manifestBytes);
    if (manifestBytes.toString("utf8") !== canonicalJson(manifest)) throw new Error();
    validateArtifactComponentManifest(manifest);
    if (manifest.artifactKind !== "station-catalog-pack") throw new Error();
    const payloadBytes = readFileSync(sqlitePath);
    const inventory = [{ path: "payload/catalog.sqlite", sizeBytes: payloadBytes.length, sha256: sha256(payloadBytes) }];
    if (sha256(Buffer.from(canonicalJson(inventory))) !== manifest.payloadSha256) throw new Error();
    tempDir = mkdtempSync(path.join(tmpdir(), "korail-itx-station-catalog-"));
    const tempSqlitePath = path.join(tempDir, "catalog.sqlite");
    writeFileSync(tempSqlitePath, payloadBytes);
    db = new DatabaseSync(tempSqlitePath, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name COLLATE BINARY").all().map(({ name }) => name);
    if (JSON.stringify(tables) !== JSON.stringify(["lines", "station_aliases", "station_lines", "station_search_index", "stations"])
        || JSON.stringify(db.prepare("SELECT name, sql FROM sqlite_schema WHERE type='table' ORDER BY name COLLATE BINARY").all().map(({ name, sql }) => [name, sql])) !== JSON.stringify(Object.entries(TABLE_DDL).sort(([left], [right]) => left.localeCompare(right)))
        || Object.entries(TABLE_XINFO).some(([table, expected]) => JSON.stringify(db.prepare(`PRAGMA table_xinfo(${table})`).all().map(({ name, type, notnull, dflt_value, pk }) => [name, type, notnull, dflt_value, pk])) !== JSON.stringify(expected))
        || db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok"
        || db.prepare("PRAGMA foreign_key_check").all().length
        || payloadBytes.readUInt32BE(96) !== 3053003
        || db.prepare("PRAGMA page_size").get().page_size !== 4096
        || db.prepare("PRAGMA auto_vacuum").get().auto_vacuum !== 0
        || db.prepare("PRAGMA encoding").get().encoding !== "UTF-8"
        || db.prepare("PRAGMA user_version").get().user_version !== 18
        || !foreignKeyMatricesMatch(db)) throw new Error();
      const stationIds = db.prepare("SELECT id FROM stations ORDER BY id COLLATE BINARY").all().map(({ id }) => id);
      if (sha256(Buffer.from(canonicalJson(stationIds))) !== manifest.stationSetSha256) throw new Error();
    let closed = false;
    return { db, identity: { artifactKind: "station-catalog-pack", manifestVersion: 1, catalogPackId: manifest.catalogPackId, stationSetSha256: manifest.stationSetSha256, payloadSha256: manifest.payloadSha256, manifestSha256: sha256(manifestBytes) }, close() { if (closed) return; closed = true; try { db.close(); } finally { rmSync(tempDir, { recursive: true, force: true }); } } };
  } catch (error) {
    try { db?.close(); } finally { if (tempDir) rmSync(tempDir, { recursive: true, force: true }); }
    throw new Error("STATION_CATALOG_PACK_INVALID", { cause: error });
  }
}

export function foreignKeyMatricesMatch(db) {
  const expected = {
    stations: [], lines: [],
    station_aliases: [[0, 0, "stations", "station_id", "id", "NO ACTION", "NO ACTION", "NONE"]],
    station_lines: [[0, 0, "lines", "line_id", "id", "NO ACTION", "NO ACTION", "NONE"], [1, 0, "stations", "station_id", "id", "NO ACTION", "NO ACTION", "NONE"]],
    station_search_index: [[0, 0, "stations", "station_id", "id", "NO ACTION", "NO ACTION", "NONE"]],
  };
  return Object.entries(expected).every(([table, matrix]) => JSON.stringify(db.prepare(`PRAGMA foreign_key_list(${table})`).all().map(({ id, seq, table: target, from, to, on_update, on_delete, match }) => [id, seq, target, from, to, on_update, on_delete, match])) === JSON.stringify(matrix));
}

export function freezePlain(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(freezePlain));
  if (value !== null && typeof value === "object") return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, child]) => [key, freezePlain(child)])));
  return value;
}

export function offsetIsoEpoch(value) {
  if (typeof value !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

export function kstCalendarDate(value) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error("now must be a valid Date");
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value).map(({ type, value: part }) => [type, part]));
  return `${parts.year}${parts.month}${parts.day}`;
}

export function sameSet(left, right) {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

export function isoServiceSeconds(value, runDate, label) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+09:00$/.exec(String(value ?? ""));
  if (!match) throw new Error(`${label} must use Asia/Seoul ISO timestamp`);
  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  const seconds = Number(match[6]);
  if (hours > 23 || minutes > 59 || seconds > 59) throw new Error(`${label} is invalid`);
  const timestampDate = `${match[1]}${match[2]}${match[3]}`;
  return serviceDateOffsetSeconds(timestampDate, runDate, label) + hours * 3600 + minutes * 60 + seconds;
}

export function readCanonicalLine(stationCatalogPackPath) {
  const opened = openStationCatalogPack(stationCatalogPackPath);
  try {
    const catalogRows = opened.db.prepare(`
      SELECT stations.id AS canonicalStationId, stations.name_ko AS nameKo,
        station_lines.line_id AS lineId, station_lines.line_sequence AS rawLineSequence
      FROM station_lines
      JOIN stations ON stations.id = station_lines.station_id
      WHERE (station_lines.station_id, station_lines.line_id) IN (${ITX_CORRIDOR_MATRIX.map(() => "(?, ?)").join(", ")})
    `).all(...ITX_CORRIDOR_MATRIX.flatMap(({ canonicalStationId, lineId }) => [canonicalStationId, lineId]));
    const corridorRows = ITX_CORRIDOR_MATRIX.map((expected) => {
      const row = catalogRows.find(({ canonicalStationId, lineId }) => canonicalStationId === expected.canonicalStationId && lineId === expected.lineId);
      return row ? { ...row, corridorSequence: expected.corridorSequence } : null;
    });
    if (catalogRows.length !== ITX_CORRIDOR_MATRIX.length
      || corridorRows.some((row, index) => {
        const expected = ITX_CORRIDOR_MATRIX[index];
        return row === null || row.canonicalStationId !== expected.canonicalStationId
          || row.nameKo !== expected.nameKo || row.lineId !== expected.lineId
          || row.rawLineSequence !== expected.rawLineSequence
          || row.corridorSequence !== expected.corridorSequence;
      })) throw new Error("canonical ITX corridor differs from artifact contract");
    const lineRows = corridorRows.slice(3).map(({ canonicalStationId: id, nameKo, rawLineSequence: lineSequence }) => ({ id, nameKo, lineSequence }));
    if (lineRows.length === 0) throw new Error(`canonical pack has no line: ${LINE_ID}`);
    const rows = opened.db.prepare(`
      SELECT stations.id, stations.name_ko, station_lines.line_id, station_lines.line_sequence
      FROM stations
      JOIN station_lines ON station_lines.station_id = stations.id
      WHERE stations.region = '수도권'
      ORDER BY stations.id, station_lines.line_id
    `).all();
    const { byName, rosterStations } = buildCanonicalStationLookup({ lineRows, rows });
    if (rosterStations.length !== ITX_CORRIDOR.length || rosterStations.some((station, index) => {
      const expected = ITX_CORRIDOR[index];
      return station.canonicalStationId !== expected.canonicalStationId || station.nameKo !== expected.nameKo
        || station.corridorSequence !== expected.corridorSequence || station.lineId !== expected.lineId;
    })) throw new Error("canonical ITX corridor differs from artifact contract");
    return {
      byName,
      rosterStations,
      identity: opened.identity,
      close() {
        opened.close();
      },
    };
  } catch (error) {
    opened.close();
    throw error;
  }
}

export function canonicalStationMatches(canonical, name) {
  if (canonical.byName instanceof Map) return canonical.byName.get(name) ?? [];
  return canonical.stationLookups.find(({ name: lookupName }) => lookupName === name)?.stations ?? [];
}

export function buildCanonicalStationLookup({ lineRows, rows }) {
  const lineSequenceByStation = new Map(lineRows.map(({ id, lineSequence }) => [id, lineSequence]));
  const stationsById = new Map();
  for (const row of rows) {
    const station = stationsById.get(row.id) ?? { stationId: row.id, nameKo: row.name_ko, lineMemberships: [] };
    station.lineMemberships.push({ lineId: row.line_id, lineSequence: row.line_sequence });
    stationsById.set(row.id, station);
  }
  const byName = new Map();
  for (const station of stationsById.values()) {
    const name = normalizeStationName(station.nameKo);
    const matches = byName.get(name) ?? [];
    matches.push({
      stationId: station.stationId,
      lineSequence: lineSequenceByStation.get(station.stationId) ?? null,
      lineMemberships: station.lineMemberships,
    });
    byName.set(name, matches);
  }
  return {
    byName,
    rosterStations: [
      ...CAPITAL_APPROACH_STATIONS,
      ...lineRows.map(({ id, nameKo, lineSequence }) => ({
        canonicalStationId: id,
        nameKo,
        corridorSequence: Number(lineSequence) + 3,
        lineId: LINE_ID,
      })),
    ],
  };
}

export async function fetchAll({ endpoint, query, expectedFields, key, fetchImpl }) {
  const operation = new URL(endpoint).pathname.split("/").at(-1);
  const rows = [];
  const hashes = [];
  let totalCount = null;
  for (let pageNo = 1; pageNo <= 100; pageNo += 1) {
    const url = new URL(endpoint);
    for (const [name, value] of Object.entries({
      serviceKey: key,
      pageNo: String(pageNo),
      numOfRows: "1000",
      returnType: "JSON",
      ...query,
    })) url.searchParams.set(name, value);
    const response = await fetchWithRetry(url, fetchImpl);
    if (!response.ok) {
      if (response.body) await response.body.cancel().catch(() => {});
      throw new Error(`Korail train operation API HTTP ${response.status}`);
    }
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
    if (contentType !== "application/json") throw new Error(`Korail train operation API schema mismatch: content-type ${safeToken(contentType)}`);
    const raw = await readResponseTextWithLimit(response, { label: "Korail train operation API" });
    hashes.push(sha256(raw));
    const page = parsePage(raw, expectedFields);
    totalCount ??= page.totalCount;
    if (totalCount !== page.totalCount) throw new Error("Korail train operation API schema mismatch: totalCount changed");
    rows.push(...page.rows);
    if (rows.length >= totalCount) break;
    if (page.rows.length === 0) {
      throw new Error(
        `Korail train operation API pagination incomplete: operation=${safeToken(operation)},` +
        `collected=${rows.length},total=${totalCount ?? "UNKNOWN"},pages=${hashes.length}`,
      );
    }
  }
  if (rows.length !== totalCount) {
    throw new Error(
      `Korail train operation API pagination incomplete: operation=${safeToken(operation)},` +
      `collected=${rows.length},total=${totalCount ?? "UNKNOWN"},pages=${hashes.length}`,
    );
  }
  return { endpoint, rows, pageCount: hashes.length, totalCount, rawResponseSha256: sha256(hashes.join("|")) };
}

export function parsePage(raw, expectedFields) {
  let document;
  try { document = JSON.parse(raw); } catch { throw new Error("Korail train operation API schema mismatch: invalid JSON"); }
  const code = safeToken(document?.response?.header?.resultCode);
  if (code !== "0") throw new Error(`Korail train operation API provider resultCode ${code}`);
  const body = document?.response?.body;
  const item = body?.items?.item;
  const rows = item == null ? [] : Array.isArray(item) ? item : [item];
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`Korail train operation API schema mismatch: item[${index}]`);
    const missing = expectedFields.filter((field) => !Object.hasOwn(row, field));
    if (missing.length > 0) throw new Error(`Korail train operation API schema mismatch: item[${index}] fields missing=${missing.join(",")}`);
  }
  const totalCount = Number(body?.totalCount);
  if (!Number.isInteger(totalCount) || totalCount < rows.length) throw new Error("Korail train operation API schema mismatch: totalCount");
  return { rows, totalCount };
}

export async function fetchWithRetry(url, fetchImpl) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(url, {
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { accept: "application/json" },
      });
      const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
      if (!retryable || attempt === 2) return response;
      if (response.body) await response.body.cancel().catch(() => {});
    } catch (error) {
      if (attempt === 2) throw new Error("Korail train operation API transport failure", { cause: error });
    }
  }
  throw new Error("Korail train operation API transport failure");
}

// travelerTrainRunPlan2의 trn_plan_dptre_dt/trn_plan_arvl_dt는 보통 YYYYMMDDHHMISS로 오지만,
// 관측상 일부 레코드는 "YYYY-MM-DD HH:MM:SS[.f]"로도 온다. 두 포맷만 엄격히 수용하고
// 그 외는 그대로 fail — 파싱 이후의 비교·불일치 판정 로직은 변경하지 않는다.
export const ALTERNATE_TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/;

export function timestampSeconds(value, runDate, label) {
  const text = requiredString(String(value), label);
  let digits;
  if (/^\d{14}$/.test(text)) {
    digits = text;
  } else {
    const match = ALTERNATE_TIMESTAMP_PATTERN.exec(text);
    if (!match) throw new Error(`${label} must use YYYYMMDDHHMISS`);
    digits = `${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}${match[6]}`;
  }
  const hours = Number(digits.slice(8, 10));
  const minutes = Number(digits.slice(10, 12));
  const seconds = Number(digits.slice(12, 14));
  if (hours > 23 || minutes > 59 || seconds > 59) throw new Error(`${label} is invalid`);
  return serviceDateOffsetSeconds(digits.slice(0, 8), runDate, label) + hours * 3600 + minutes * 60 + seconds;
}

export function serviceDateOffsetSeconds(timestampDate, runDate, label) {
  if (timestampDate === runDate) return 0;
  if (timestampDate === nextRunDate(runDate)) return 86_400;
  throw new Error(`${label} must use runDate or the immediately following date`);
}

export function nextRunDate(runDate) {
  if (!/^\d{8}$/.test(runDate)) throw new Error("runDate must be YYYYMMDD");
  const year = Number(runDate.slice(0, 4));
  const month = Number(runDate.slice(4, 6));
  const day = Number(runDate.slice(6, 8));
  const current = new Date(Date.UTC(year, month - 1, day));
  if (`${current.getUTCFullYear()}${String(current.getUTCMonth() + 1).padStart(2, "0")}${String(current.getUTCDate()).padStart(2, "0")}` !== runDate) {
    throw new Error("runDate must be a valid calendar date");
  }
  current.setUTCDate(current.getUTCDate() + 1);
  return `${current.getUTCFullYear()}${String(current.getUTCMonth() + 1).padStart(2, "0")}${String(current.getUTCDate()).padStart(2, "0")}`;
}

export function freshUntil(serviceDates) {
  const latest = Object.values(serviceDates).sort((left, right) => codepointCompare(left, right)).at(-1);
  const next = nextRunDate(latest);
  return `${next.slice(0, 4)}-${next.slice(4, 6)}-${next.slice(6, 8)}T00:00:00+09:00`;
}

export function providerTimestamp(primary, fallback, label) {
  for (const value of [primary, fallback]) {
    const text = String(value ?? "");
    if (/^\d{14}$/.test(text)) return text;
  }
  throw new Error(`${label} and fallback timestamp are missing`);
}

export function validProviderTimestamp(value) {
  const text = String(value ?? "");
  return /^\d{14}$/.test(text) ? text : null;
}

export function operationEvidence(operation, value) {
  return {
    operation,
    endpoint: value.endpoint,
    pageCount: value.pageCount,
    totalCount: value.totalCount,
    providerResultCode: "0",
    schemaStatus: "EXPECTED",
    rawResponseSha256: value.rawResponseSha256,
  };
}

export function positiveInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) throw new Error(`${label} must be a positive integer`);
  return number;
}

export function korailDirectionCode(value, trainNumber) {
  if (value !== "U" && value !== "D") {
    throw new Error(`Korail ITX direction code must be U or D: ${safeToken(trainNumber)}`);
  }
  return value;
}

export function normalize(value) { return String(value ?? "").toLocaleLowerCase("ko-KR").replace(/[^\p{L}\p{N}]+/gu, ""); }
export function normalizeTrainNumber(value) {
  const match = /^(?:ITX-)?(\d+)$/.exec(String(value ?? ""));
  const digits = match?.[1].replace(/^0+/, "") ?? "";
  if (digits === "") throw new Error("invalid train number");
  return digits;
}
export function normalizeStationName(value) { return String(value ?? "").replace(/\([^)]*\)/g, "").replace(/[^\p{L}\p{N}]+/gu, "").toLocaleLowerCase("ko-KR"); }
export function requiredString(value, label) { if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required`); return value; }
export function safeToken(value) { const text = String(value ?? "UNKNOWN"); return /^[A-Za-z0-9._/+:-]{1,64}$/.test(text) ? text : "UNKNOWN"; }
export function safeLabel(value) { const text = String(value ?? "UNKNOWN"); return /^[\p{L}\p{N} ._()+/-]{1,64}$/u.test(text) ? text : "UNKNOWN"; }
export function canonicalJsonBytes(value) { return Buffer.from(`${JSON.stringify(value, null, 2)}\n`); }
export function naturalCompare(left, right) { return String(left).localeCompare(String(right), "ko", { numeric: true }); }
