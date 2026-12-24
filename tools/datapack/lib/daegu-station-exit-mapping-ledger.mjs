import { DAEGU_LINES, normalizedStationName } from "../collect-daegu-datapack-sources.mjs";
import { sha256 } from "../../lib/hash.mjs";

export const DAEGU_STATION_EXIT_SOURCE_ID = "daegu-transportation-route-map-positions";
export const DAEGU_STATION_EXIT_DOMAIN = "station_exits";
export const DAEGU_STATION_EXIT_FIELDS = Object.freeze([
  "exit_number",
  "station_exit_latitude",
  "station_exit_longitude",
]);
export const DAEGU_STATION_EXIT_FIELDS_PROVIDED = Object.freeze([
  "route_map_position",
  "route_map_label_polygon",
  ...DAEGU_STATION_EXIT_FIELDS,
]);
export const DAEGU_STATION_EXIT_LEDGER_PATH = "tools/datapack/release/daegu-station-exit-mapping-ledger.json";

const LINE_IDS = Object.freeze(DAEGU_LINES.map(({ lineId }) => lineId));
const LINE_ORDER = new Map(LINE_IDS.map((lineId, index) => [lineId, index]));

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareStationCode(left, right) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) {
    return leftNumber - rightNumber;
  }
  return compareStrings(String(left), String(right));
}

function canonicalStationIndex(pack) {
  const stationsById = new Map((pack.stations ?? []).map((station) => [station.id, station]));
  const index = new Map();
  for (const stationLine of pack.stationLines ?? []) {
    if (!LINE_ORDER.has(stationLine.lineId)) continue;
    const station = stationsById.get(stationLine.stationId);
    if (!station) throw new Error(`Daegu station exit canonical station missing: ${stationLine.stationId}`);
    const key = `${stationLine.lineId}\0${normalizedStationName(station.nameKo)}`;
    const matches = index.get(key) ?? [];
    matches.push({
      lineId: stationLine.lineId,
      canonicalStationId: station.id,
      canonicalStationName: station.nameKo,
      canonicalStationCode: stationLine.stationCode,
    });
    index.set(key, matches);
  }
  return index;
}

function providerCodeByStation(snapshot) {
  const codes = new Map();
  for (const position of snapshot.positions ?? []) {
    codes.set(`${position.lineId}\0${position.stationName}`, position.stationCode);
  }
  return codes;
}

/**
 * 공식 출구 CSV 원문 행을 canonical pack station_exits 고유 행으로 접는다.
 * 조인 규칙은 (lineId, normalizedStationName) → canonical pack stationId 하나뿐이다.
 * stationCode가 달라도 이름이 유일하게 결속되면 채택하고, 0개·2개 이상이면 추정하지 않고 제외한다.
 */
export function buildDaeguStationExitMappingLedger({ snapshot, pack, snapshotId = null } = {}) {
  if (!snapshot || !Array.isArray(snapshot.exitRows)) {
    throw new Error("Daegu station exit snapshot exitRows are required");
  }
  if (!pack || !Array.isArray(pack.stations) || !Array.isArray(pack.stationLines)) {
    throw new Error("Daegu station exit canonical pack stations are required");
  }
  const index = canonicalStationIndex(pack);
  const providerCodes = providerCodeByStation(snapshot);
  const mappings = new Map();
  const excluded = new Map();
  for (const exitRow of snapshot.exitRows) {
    if (!LINE_ORDER.has(exitRow.lineId)) {
      throw new Error(`Daegu station exit line is outside admitted scope: ${exitRow.lineId}`);
    }
    const key = `${exitRow.lineId}\0${normalizedStationName(exitRow.stationName)}`;
    if (mappings.has(key) || excluded.has(key)) continue;
    const matches = index.get(key) ?? [];
    const providerStationCode = providerCodes.get(`${exitRow.lineId}\0${exitRow.stationName}`) ?? "";
    if (matches.length === 1) {
      mappings.set(key, {
        lineId: exitRow.lineId,
        providerStationCode,
        providerStationName: exitRow.stationName,
        ...matches[0],
      });
    } else {
      excluded.set(key, {
        lineId: exitRow.lineId,
        providerStationCode,
        providerStationName: exitRow.stationName,
        reasonCode: matches.length === 0 ? "CANONICAL_STATION_UNMATCHED" : "CANONICAL_STATION_AMBIGUOUS",
      });
    }
  }

  const stations = [...mappings.values()].sort((left, right) =>
    LINE_ORDER.get(left.lineId) - LINE_ORDER.get(right.lineId)
    || compareStationCode(left.providerStationCode, right.providerStationCode)
    || compareStrings(left.providerStationName, right.providerStationName));
  const excludedStations = [...excluded.values()].sort((left, right) =>
    LINE_ORDER.get(left.lineId) - LINE_ORDER.get(right.lineId)
    || compareStationCode(left.providerStationCode, right.providerStationCode)
    || compareStrings(left.providerStationName, right.providerStationName));

  const aliasCounts = new Map();
  for (const row of snapshot.exitRows) {
    if (row.rawStationName === row.stationName) continue;
    const key = `${row.lineId}\0${row.rawStationName}\0${row.stationName}`;
    const entry = aliasCounts.get(key);
    if (entry) entry.rowCount += 1;
    else aliasCounts.set(key, {
      lineId: row.lineId,
      rawStationName: row.rawStationName,
      stationName: row.stationName,
      rowCount: 1,
    });
  }
  const aliasLedger = [...aliasCounts.values()].sort((left, right) =>
    compareStrings(left.lineId, right.lineId)
    || compareStrings(left.rawStationName, right.rawStationName)
    || compareStrings(left.stationName, right.stationName));

  const stationExitCounts = new Map();
  for (const row of snapshot.exitRows) {
    const key = `${row.lineId}\0${normalizedStationName(row.stationName)}`;
    const mapped = mappings.get(key);
    if (!mapped) continue;
    stationExitCounts.set(mapped.canonicalStationId, (stationExitCounts.get(mapped.canonicalStationId) ?? 0) + 1);
  }
  for (const station of stations) {
    const rawMatch = snapshot.positions?.find((position) =>
      position.lineId === station.lineId && position.stationCode === station.providerStationCode
      && position.stationName === station.providerStationName);
    station.exitCount = rawMatch?.exitCount ?? stationExitCounts.get(station.canonicalStationId) ?? 0;
  }

  const groups = new Map();
  const materialized = [];
  let excludedExitRowCount = 0;
  let mappedExitRowCount = 0;
  for (const row of snapshot.exitRows) {
    const key = `${row.lineId}\0${normalizedStationName(row.stationName)}`;
    const mapped = mappings.get(key);
    if (!mapped) {
      excludedExitRowCount += 1;
      continue;
    }
    mappedExitRowCount += 1;
    const dedupeKey = `${mapped.canonicalStationId}\0${row.exitNumber}`;
    const existing = groups.get(dedupeKey);
    if (existing) {
      if (existing.latitude !== row.latitude || existing.longitude !== row.longitude) {
        throw new Error(`Daegu station exit coordinate conflict: ${mapped.canonicalStationId}:${row.exitNumber}`);
      }
      existing.rowCount += 1;
      if (!existing.lineIds.includes(row.lineId)) existing.lineIds.push(row.lineId);
      continue;
    }
    const group = {
      stationId: mapped.canonicalStationId,
      exitNumber: row.exitNumber,
      latitude: row.latitude,
      longitude: row.longitude,
      lineIds: [row.lineId],
      rowCount: 1,
    };
    groups.set(dedupeKey, group);
    materialized.push(group);
  }
  const duplicatePairs = [...groups.values()]
    .filter(({ rowCount }) => rowCount > 1)
    .map(({ stationId, exitNumber, latitude, longitude, lineIds, rowCount }) => ({
      stationId,
      exitNumber,
      latitude,
      longitude,
      lineIds: [...lineIds].sort((left, right) => LINE_ORDER.get(left) - LINE_ORDER.get(right)),
      rowCount,
    }))
    .sort((left, right) => compareStrings(left.stationId, right.stationId)
      || compareStationCode(left.exitNumber, right.exitNumber));
  const canonicalStationCount = new Set(materialized.map(({ stationId }) => stationId)).size;
  const topologyGaps = structuredClone(snapshot.topologyGaps ?? []);
  const ledger = {
    schemaVersion: 1,
    artifactKind: "daegu-station-exit-mapping-ledger",
    sourceId: DAEGU_STATION_EXIT_SOURCE_ID,
    snapshotId,
    exitRowsSha256: snapshot.exitRowsSha256,
    capturedAt: snapshot.capturedAt,
    observedDataUpdatedAt: snapshot.observedDataUpdatedAt,
    mappingRule: "lineId + normalizedStationName(NFKC, alias, trailing line ordinal/역 removed) -> canonical pack stationId. Unmatched or ambiguous stations are excluded, never guessed.",
    lineIds: [...LINE_IDS],
    stations,
    excludedStations,
    topologyGaps,
    aliasLedger,
    dedupe: {
      rawExitRowCount: snapshot.exitRows.length,
      mappedExitRowCount,
      uniqueExitRowCount: materialized.length,
      excludedExitRowCount,
      transferDuplicatePairCount: duplicatePairs.length,
      pairs: duplicatePairs,
    },
    summary: {
      rawExitRowCount: snapshot.exitRows.length,
      mappedExitRowCount,
      uniqueExitRowCount: materialized.length,
      lineStationCount: stations.length,
      canonicalStationCount,
      excludedStationLineCount: excludedStations.length,
      excludedExitRowCount,
      topologyGapCount: topologyGaps.length,
      transferDuplicatePairCount: duplicatePairs.length,
    },
  };
  return {
    ledger,
    rows: materialized.map(({ stationId, exitNumber, latitude, longitude }) => ({
      stationId,
      exitNumber,
      latitude,
      longitude,
    })),
    hashes: {
      mappingLedgerSha256: sha256(JSON.stringify(stations)),
      aliasLedgerSha256: sha256(JSON.stringify(aliasLedger)),
      dedupeLedgerSha256: sha256(JSON.stringify(duplicatePairs)),
    },
  };
}
