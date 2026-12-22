import { codepointCompare } from "../../lib/codepoint-compare.mjs";

export const STATION_IMPORTANCE_SNAPSHOT_KIND = "station-ridership-daily-snapshot";
export const STATION_IMPORTANCE_COLUMN = "importance_score";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// 일별 승하차 원천의 호선명 → 카탈로그 호선명. 원천은 물리 구간별로 행을 나누고
// 카탈로그는 운행 계통별로 호선을 합치므로 계통에 속한 구간을 모두 매핑한다.
export const RIDERSHIP_LINE_TO_PACK_LINES = Object.freeze({
  "1호선": Object.freeze(["수도권 1호선"]),
  "2호선": Object.freeze(["수도권 2호선"]),
  "3호선": Object.freeze(["수도권 3호선"]),
  "4호선": Object.freeze(["수도권 4호선"]),
  "5호선": Object.freeze(["수도권 5호선"]),
  "6호선": Object.freeze(["수도권 6호선"]),
  "7호선": Object.freeze(["수도권 7호선"]),
  "8호선": Object.freeze(["수도권 8호선"]),
  "9호선": Object.freeze(["수도권 9호선"]),
  "9호선2~3단계": Object.freeze(["수도권 9호선"]),
  경부선: Object.freeze(["수도권 1호선"]),
  경인선: Object.freeze(["수도권 1호선"]),
  장항선: Object.freeze(["수도권 1호선"]),
  경원선: Object.freeze(["수도권 1호선", "수도권 경의중앙"]),
  경의선: Object.freeze(["수도권 경의중앙"]),
  중앙선: Object.freeze(["수도권 경의중앙"]),
  경춘선: Object.freeze(["수도권 경춘"]),
  경강선: Object.freeze(["수도권 경강"]),
  분당선: Object.freeze(["수도권 수인분당"]),
  수인선: Object.freeze(["수도권 수인분당"]),
  과천선: Object.freeze(["수도권 4호선"]),
  안산선: Object.freeze(["수도권 4호선"]),
  일산선: Object.freeze(["수도권 3호선"]),
  "공항철도 1호선": Object.freeze(["수도권 공항"]),
  서해선: Object.freeze(["수도권 서해선"]),
  신림선: Object.freeze(["수도권 신림선"]),
  우이신설선: Object.freeze(["수도권 우이신설"]),
});

export function normalizeStationNameKey(value) {
  let normalized = String(value ?? "").normalize("NFC").trim();
  normalized = normalized.split(/[(（]/u)[0] ?? "";
  normalized = normalized.replace(/\s+/gu, "");
  for (const separator of ["ㆍ", "·", "•", "・"]) {
    normalized = normalized.replaceAll(separator, ".");
  }
  if (normalized.length > 1 && normalized.endsWith("역")) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function stationNameKeys({ nameKo, nameSub = "" }) {
  const keys = new Set();
  const add = (value) => {
    const key = normalizeStationNameKey(value);
    if (key.length > 0) keys.add(key);
  };
  add(nameKo);
  if (String(nameKo ?? "").includes("(") || String(nameKo ?? "").includes("（")) {
    for (const match of String(nameKo).matchAll(/[(（]([^)）]*)[)）]/gu)) {
      add(match[1]);
    }
  }
  add(nameSub);
  return keys;
}

function assertDate(value, label) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new Error(`${label} must be a YYYY-MM-DD date`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error(`${label} must be a valid calendar date`);
  }
  return value;
}

function assertNonNegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function assertValidStationImportanceSnapshot(snapshot) {
  if (snapshot == null || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new Error("station ridership snapshot must be an object");
  }
  if (snapshot.schemaVersion !== 1) {
    throw new Error("station ridership snapshot schemaVersion must be 1");
  }
  if (snapshot.artifactKind !== STATION_IMPORTANCE_SNAPSHOT_KIND) {
    throw new Error(`station ridership snapshot artifactKind must be ${STATION_IMPORTANCE_SNAPSHOT_KIND}`);
  }
  const periodStart = assertDate(snapshot.periodStart, "periodStart");
  const periodEnd = assertDate(snapshot.periodEnd, "periodEnd");
  if (periodStart > periodEnd) {
    throw new Error("station ridership snapshot periodStart must not be after periodEnd");
  }
  if (!Number.isSafeInteger(snapshot.dayCount) || snapshot.dayCount <= 0) {
    throw new Error("station ridership snapshot dayCount must be a positive integer");
  }
  if (!Array.isArray(snapshot.rows)) {
    throw new Error("station ridership snapshot rows must be an array");
  }
  if (snapshot.rowCount !== snapshot.rows.length) {
    throw new Error("station ridership snapshot rowCount must equal rows.length");
  }
  const dates = new Set();
  for (const [index, row] of snapshot.rows.entries()) {
    if (row == null || typeof row !== "object") {
      throw new Error(`station ridership row ${index} must be an object`);
    }
    const date = assertDate(row.date, `rows[${index}].date`);
    if (date < periodStart || date > periodEnd) {
      throw new Error(`rows[${index}].date is outside the snapshot period`);
    }
    if (typeof row.line !== "string" || row.line.trim() === "") {
      throw new Error(`rows[${index}].line must be a non-empty string`);
    }
    if (typeof row.station !== "string" || row.station.trim() === "") {
      throw new Error(`rows[${index}].station must be a non-empty string`);
    }
    assertNonNegativeInteger(row.boarding, `rows[${index}].boarding`);
    assertNonNegativeInteger(row.alighting, `rows[${index}].alighting`);
    dates.add(date);
  }
  if (dates.size !== snapshot.dayCount) {
    throw new Error("station ridership snapshot dayCount must equal distinct dates in rows");
  }
  return snapshot;
}

/// 역별 일평균 승차+하차 인원. 같은 날짜·역의 호선별 행을 합산한 뒤
/// 그 역 관측일 수로 나눈다. 매칭되지 않은 팩 역은 점수를 만들지 않는다(0).
export function resolveStationImportance({ stations, snapshot }) {
  assertValidStationImportanceSnapshot(snapshot);
  const byKey = new Map();
  for (const station of stations) {
    for (const key of stationNameKeys(station)) {
      const bucket = byKey.get(key);
      if (bucket) bucket.push(station.id);
      else byKey.set(key, [station.id]);
    }
  }
  const stationById = new Map(stations.map((station) => [station.id, station]));
  const stationLineNames = new Map(
    stations.map((station) => [station.id, new Set(station.lines ?? [])]),
  );
  const dailyTotals = new Map();
  const rowCounts = new Map();
  const unmatchedSourceRows = [];
  const unmatchedSourcePairKeys = new Set();

  for (const row of snapshot.rows) {
    const allowedLines = RIDERSHIP_LINE_TO_PACK_LINES[row.line];
    const candidates = new Set();
    if (allowedLines) {
      const allowed = new Set(allowedLines);
      for (const key of stationNameKeys({ nameKo: row.station })) {
        for (const stationId of byKey.get(key) ?? []) {
          const lines = stationLineNames.get(stationId);
          if ([...lines].some((line) => allowed.has(line))) {
            candidates.add(stationId);
          }
        }
      }
    }
    if (candidates.size !== 1) {
      const pairKey = `${row.line}\u0000${row.station}`;
      if (!unmatchedSourcePairKeys.has(pairKey)) {
        unmatchedSourcePairKeys.add(pairKey);
        unmatchedSourceRows.push({ line: row.line, station: row.station, reason: candidates.size === 0 ? "UNMATCHED" : "AMBIGUOUS" });
      }
      if (candidates.size > 1) {
        throw new Error(
          `ambiguous station ridership join for ${row.line}/${row.station}: ${[...candidates].sort(codepointCompare).join(",")}`,
        );
      }
      continue;
    }
    const [stationId] = candidates;
    const totals = dailyTotals.get(stationId) ?? new Map();
    const dateTotal = (totals.get(row.date) ?? 0) + row.boarding + row.alighting;
    totals.set(row.date, dateTotal);
    dailyTotals.set(stationId, totals);
    rowCounts.set(stationId, (rowCounts.get(stationId) ?? 0) + 1);
  }

  const stationScores = new Map();
  const matchedStationIds = [];
  const unmatchedStations = [];
  for (const station of [...stations].sort((a, b) => codepointCompare(a.id, b.id))) {
    const totals = dailyTotals.get(station.id);
    if (!totals || totals.size === 0) {
      unmatchedStations.push({
        id: station.id,
        nameKo: station.nameKo,
        region: station.region ?? "",
        lines: [...(station.lines ?? [])].sort(codepointCompare),
      });
      continue;
    }
    let totalRiders = 0;
    for (const value of totals.values()) totalRiders += value;
    const matchedDayCount = totals.size;
    stationScores.set(station.id, {
      score: Math.round((totalRiders / matchedDayCount) * 1000) / 1000,
      matchedDayCount,
      totalRiders,
      rowCount: rowCounts.get(station.id) ?? 0,
    });
    matchedStationIds.push(station.id);
  }

  unmatchedSourceRows.sort((a, b) =>
    codepointCompare(a.line, b.line) || codepointCompare(a.station, b.station));
  return {
    stationScores,
    matchedStationIds,
    unmatchedStations,
    unmatchedSourceRows,
  };
}

export function stationImportanceSummary(result) {
  return {
    matchedStations: result.matchedStationIds.length,
    unmatchedStations: result.unmatchedStations.length,
    unmatchedSourceRows: result.unmatchedSourceRows.length,
  };
}
