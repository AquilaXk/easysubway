import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  decodeOfficialCsv,
  normalizeStationName,
  parseCapitalLine1RouteTopology,
} from "../collect-capital-line1-route-topology.mjs";
import { unzipXlsx } from "./zip-xlsx.mjs";

const STANDARD_HEADERS = Object.freeze([
  ["철도운영기관명", "선명", "역명", "역간거리", "후행역간거리"],
  ["철도운영기관명", "선명", "역명", "역간거리(Km)"],
  ["철도운영기관명", "선명", "역명", "역간거리(km)"],
  ["철도운영기관명", "선명", "역명", "역간거리"],
]);

const MOLIT_FULL_ROUTE_HEADER = Object.freeze([
  "권역",
  "권역명",
  "철도운영기관명",
  "노선명",
  "순번",
  "역명",
]);

export function edgeKey(fromName, toName) {
  return [fromName, toName].sort(codepointCompare).join("\u0000");
}

function validDate(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} invalid`);
  return date;
}

function parseOptionalKilometers(value) {
  const text = String(value ?? "").trim();
  if (text.length === 0) return null;
  const number = Number(text);
  if (!Number.isFinite(number) || number < 0) throw new Error(`invalid kilometers: ${value}`);
  return number;
}

function kilometersToMeters(value) {
  const meters = Math.round(Number(value) * 1_000);
  if (!Number.isInteger(meters) || meters < 0) throw new Error(`invalid distance km: ${value}`);
  return meters;
}

function parseDistanceCsv(csvBytes) {
  const text = decodeOfficialCsv(csvBytes);
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 2) throw new Error("distance CSV is empty");
  const rows = lines.map((line) => line.split(","));
  const [header, ...body] = rows;
  const matched = STANDARD_HEADERS.some((candidate) => JSON.stringify(candidate) === JSON.stringify(header));
  if (!matched) throw new Error(`distance CSV header mismatch: ${header.join(",")}`);
  const hasTrailing = header.length >= 5;
  return body.map((cols, index) => {
    if (cols.length < 4) {
      throw new Error(`CSV column count mismatch at row ${index + 2}`);
    }
    return {
      operatorName: cols[0].trim(),
      branchName: cols[1].trim(),
      stationName: cols[2].trim(),
      distanceKilometers: parseOptionalKilometers(cols[3]),
      trailingDistanceKilometers: hasTrailing ? parseOptionalKilometers(cols[4]) : null,
    };
  });
}

function upsertUndirected(map, fromStationName, toStationName, distanceMeters, branchName) {
  if (fromStationName === toStationName) {
    throw new Error(`self edge: ${fromStationName}`);
  }
  if (!Number.isInteger(distanceMeters) || distanceMeters < 0) {
    throw new Error(`distance invalid: ${fromStationName}-${toStationName}`);
  }
  const key = edgeKey(fromStationName, toStationName);
  const existing = map.get(key);
  if (existing == null) {
    const [left, right] = [fromStationName, toStationName].sort(codepointCompare);
    map.set(key, {
      fromStationName: left,
      toStationName: right,
      distanceMeters,
      branchNames: new Set([branchName]),
    });
    return;
  }
  const mergedDistance = mergeOfficialDistanceEvidence(existing, distanceMeters);
  existing.distanceMeters = mergedDistance.distanceMeters;
  if (mergedDistance.distanceConflictMeters) {
    existing.distanceConflictMeters = mergedDistance.distanceConflictMeters;
  }
  existing.branchNames.add(branchName);
}

export function mergeOfficialDistanceEvidence(existing, incomingDistanceMeters) {
  if (!Number.isInteger(existing?.distanceMeters) || existing.distanceMeters < 0
    || !Number.isInteger(incomingDistanceMeters) || incomingDistanceMeters < 0) {
    throw new TypeError("official distance evidence must be non-negative integer meters");
  }
  const priorConflicts = existing.distanceConflictMeters ?? [];
  if (!Array.isArray(priorConflicts)
    || priorConflicts.some((value) => !Number.isInteger(value) || value < 1)) {
    throw new TypeError("official distance conflict evidence is invalid");
  }
  const positive = [...new Set([
    ...priorConflicts,
    existing.distanceMeters,
    incomingDistanceMeters,
  ].filter((value) => value > 0))].sort((left, right) => left - right);
  if (priorConflicts.length > 0 || positive.length > 1) {
    return { distanceMeters: 0, distanceConflictMeters: positive };
  }
  return { distanceMeters: positive[0] ?? 0 };
}

function materializeEdges(undirected) {
  const edges = [];
  for (const edge of [...undirected.values()]
    .sort((left, right) => codepointCompare(left.fromStationName, right.fromStationName)
      || codepointCompare(left.toStationName, right.toStationName))) {
    const branchNames = [...edge.branchNames].sort(codepointCompare);
    edges.push({
      fromStationName: edge.fromStationName,
      toStationName: edge.toStationName,
      distanceMeters: edge.distanceMeters,
      durationSeconds: 0,
      branchNames,
      ...(edge.distanceConflictMeters
        ? { distanceConflictMeters: [...edge.distanceConflictMeters] }
        : {}),
    });
    edges.push({
      fromStationName: edge.toStationName,
      toStationName: edge.fromStationName,
      distanceMeters: edge.distanceMeters,
      durationSeconds: 0,
      branchNames,
      ...(edge.distanceConflictMeters
        ? { distanceConflictMeters: [...edge.distanceConflictMeters] }
        : {}),
    });
  }
  edges.sort((left, right) => codepointCompare(left.fromStationName, right.fromStationName)
    || codepointCompare(left.toStationName, right.toStationName));
  return edges;
}

function buildScope(undirected) {
  const stationNames = [...new Set(
    [...undirected.values()].flatMap(({ fromStationName, toStationName }) => [
      fromStationName,
      toStationName,
    ]),
  )].sort(codepointCompare);
  return stationNames.map((stationName, index) => ({ stationName, sequence: index + 1 }));
}

function findRow(rows, name) {
  const normalized = normalizeStationName(name);
  return rows.find((row) => normalizeStationName(row.stationName) === normalized) ?? null;
}

/**
 * Generic CSV → undirected edges for one capital line.
 */
export function parseGenericCapitalDistanceCsv(csvBytes, source) {
  const parsedRows = parseDistanceCsv(csvBytes);
  const acceptedBranchNames = source.acceptedBranchNames == null
    ? null
    : new Set(source.acceptedBranchNames);
  if (acceptedBranchNames != null
    && (acceptedBranchNames.size === 0
      || acceptedBranchNames.size !== source.acceptedBranchNames.length
      || [...acceptedBranchNames].some((value) => typeof value !== "string" || value.length === 0))) {
    throw new Error(`${source.slug}: acceptedBranchNames is invalid`);
  }
  const rows = acceptedBranchNames == null
    ? parsedRows
    : parsedRows.filter(({ branchName }) => acceptedBranchNames.has(branchName));
  if (rows.length < 2) throw new Error(`${source.slug}: too few rows`);
  if (acceptedBranchNames != null) {
    const observedBranchNames = new Set(rows.map(({ branchName }) => branchName));
    for (const branchName of acceptedBranchNames) {
      if (!observedBranchNames.has(branchName)) {
        throw new Error(`${source.slug}: accepted branch is missing: ${branchName}`);
      }
    }
  }
  const undirected = new Map();
  const branchSequences = [];

  const branchNames = [...new Set(rows.map(({ branchName }) => branchName))].sort(codepointCompare);

  for (const branchName of branchNames) {
    const branchRows = rows.filter((row) => row.branchName === branchName);
    const segments = splitBranchSegments(branchRows, source);
    for (const [segmentIndex, segment] of segments.entries()) {
      branchSequences.push({
        branchName,
        stationNames: segment.map(({ stationName }) => stationName),
        operatorRunCount: new Set(segment.map(({ operatorName }) => operatorName)).size,
      });
      addConsecutiveEdges(undirected, segment, branchName, source);
      const closeCycle = (source.closeCycleOnSegmentEnd && segment.length >= 3)
        || (source.closeCycleOnFirstSegmentOnly && segmentIndex === 0 && segment.length >= 3);
      if (closeCycle) {
        const first = segment[0];
        const last = segment[segment.length - 1];
        if (first.distanceKilometers != null && first.distanceKilometers > 0) {
          upsertUndirected(
            undirected,
            normalizeStationName(last.stationName),
            normalizeStationName(first.stationName),
            kilometersToMeters(first.distanceKilometers),
            branchName,
          );
        }
      }
    }
  }

  applyConfiguredSplices(undirected, rows, source);
  return { undirected, branchNames, branchSequences, rows };
}

function splitBranchSegments(branchRows, source) {
  if (source.chainAcrossOperators) {
    return splitByRestartAndRevisit(branchRows, source);
  }
  const runs = [];
  let current = [];
  for (const row of branchRows) {
    if (current.length > 0 && current[0].operatorName !== row.operatorName) {
      runs.push(current);
      current = [];
    }
    current.push(row);
  }
  if (current.length > 0) runs.push(current);
  return runs.flatMap((run) => splitByRestartAndRevisit(run, source));
}

function splitByRestartAndRevisit(rows, source) {
  if (rows.length === 0) return [];
  const segments = [];
  let segment = [];
  const seenInBranch = new Set();
  const firstName = normalizeStationName(rows[0].stationName);

  for (const row of rows) {
    const name = normalizeStationName(row.stationName);
    const restart = source.restartOnFirstStation
      && segment.length > 0
      && name === firstName
      && (row.distanceKilometers == null || row.distanceKilometers === 0);
    const revisit = segment.length > 0 && seenInBranch.has(name);
    if (restart || revisit) {
      if (segment.length > 0) segments.push(segment);
      segment = [row];
      continue;
    }
    segment.push(row);
    seenInBranch.add(name);
  }
  if (segment.length > 0) segments.push(segment);
  return segments;
}

function addConsecutiveEdges(undirected, segment, branchName, source) {
  for (let index = 1; index < segment.length; index += 1) {
    const from = segment[index - 1];
    const to = segment[index];
    if (!source.chainAcrossOperators && from.operatorName !== to.operatorName) continue;
    let km = to.distanceKilometers;
    if ((km == null || km <= 0) && from.trailingDistanceKilometers != null && from.trailingDistanceKilometers > 0) {
      km = from.trailingDistanceKilometers;
    }
    upsertUndirected(
      undirected,
      normalizeStationName(from.stationName),
      normalizeStationName(to.stationName),
      km == null || km <= 0 ? 0 : kilometersToMeters(km),
      branchName,
    );
  }
}

function applyConfiguredSplices(undirected, rows, source) {
  for (const splice of source.splices ?? []) {
    const fromRow = findRow(rows, splice.from);
    const toRow = findRow(rows, splice.to);
    if (fromRow == null || toRow == null) {
      throw new Error(`${source.slug}: splice stations missing ${splice.from}-${splice.to}`);
    }
    let km = null;
    if (splice.useTrailingFrom) {
      const anchor = findRow(rows, splice.useTrailingFrom);
      km = anchor?.trailingDistanceKilometers ?? null;
    } else if (splice.useDistanceOf) {
      const anchor = findRow(rows, splice.useDistanceOf);
      km = anchor?.distanceKilometers ?? null;
    }
    if (km == null || km <= 0) {
      throw new Error(`${source.slug}: splice distance missing ${splice.from}-${splice.to}`);
    }
    upsertUndirected(
      undirected,
      normalizeStationName(splice.from),
      normalizeStationName(splice.to),
      kilometersToMeters(km),
      fromRow.branchName,
    );
  }
}

/**
 * 6호선 응암순환: CSV는 응암→…→구산→새절이지만
 * - 응암 행 역간거리 = 구산→응암
 * - 새절 행 역간거리 = 응암→새절
 * 구산→새절 직접 edge는 만들지 않는다.
 */
export function parseLine6DistanceCsv(csvBytes, source) {
  const rows = parseDistanceCsv(csvBytes);
  const undirected = new Map();
  const loopNames = ["응암", "역촌", "불광", "독바위", "연신내", "구산"];
  const normalized = rows.map((row) => ({
    ...row,
    norm: normalizeStationName(row.stationName),
  }));
  const loopRows = [];
  for (const name of loopNames) {
    const row = normalized.find((item) => item.norm === name);
    if (row == null) throw new Error("line6 eungam loop station missing: " + name);
    loopRows.push(row);
  }
  const eungam = loopRows[0];
  const gusan = loopRows[loopRows.length - 1];
  for (let index = 1; index < loopRows.length; index += 1) {
    const to = loopRows[index];
    if (to.distanceKilometers == null || to.distanceKilometers <= 0) {
      throw new Error(`line6 loop distance missing at ${to.stationName}`);
    }
    upsertUndirected(
      undirected,
      loopRows[index - 1].norm,
      to.norm,
      kilometersToMeters(to.distanceKilometers),
      "6호선",
    );
  }
  if (eungam.distanceKilometers == null || eungam.distanceKilometers <= 0) {
    throw new Error("line6 eungam closing distance missing");
  }
  upsertUndirected(
    undirected,
    gusan.norm,
    eungam.norm,
    kilometersToMeters(eungam.distanceKilometers),
    "6호선",
  );

  const saejeolIndex = normalized.findIndex((row) => row.norm === "새절");
  if (saejeolIndex < 0) throw new Error("line6 새절 missing");
  const saejeol = normalized[saejeolIndex];
  if (saejeol.distanceKilometers == null || saejeol.distanceKilometers <= 0) {
    throw new Error("line6 응암→새절 distance missing");
  }
  upsertUndirected(
    undirected,
    eungam.norm,
    saejeol.norm,
    kilometersToMeters(saejeol.distanceKilometers),
    "6호선",
  );
  for (let index = saejeolIndex + 1; index < normalized.length; index += 1) {
    const from = normalized[index - 1];
    const to = normalized[index];
    if (to.distanceKilometers == null || to.distanceKilometers <= 0) continue;
    upsertUndirected(
      undirected,
      from.norm,
      to.norm,
      kilometersToMeters(to.distanceKilometers),
      "6호선",
    );
  }

  return {
    undirected,
    branchNames: ["6호선"],
    branchSequences: [{
      branchName: "6호선",
      stationNames: rows.map(({ stationName }) => stationName),
      operatorRunCount: 1,
    }],
    rows,
  };
}

/**
 * MOLIT 도시철도 전체노선 CSV → 동일 노선명 순번 연속 bidirectional edges (거리 0).
 */
export function parseMolitSequenceCsv(csvBytes, source) {
  const routeName = source.molitRouteName;
  if (typeof routeName !== "string" || routeName.length === 0) {
    throw new Error(`${source.slug}: molitRouteName required`);
  }
  const rows = parseMolitFullRouteRows(csvBytes)
    .filter((row) => row.routeName === routeName)
    .sort((left, right) => left.sequence - right.sequence);
  if (rows.length < 2) {
    throw new Error(`${source.slug}: MOLIT route ${routeName} has too few stations`);
  }
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index].sequence !== rows[index - 1].sequence + 1) {
      throw new Error(
        `${source.slug}: MOLIT ${routeName} sequence gap `
        + `${rows[index - 1].sequence} → ${rows[index].sequence}`,
      );
    }
  }
  const undirected = new Map();
  for (let index = 1; index < rows.length; index += 1) {
    upsertUndirected(
      undirected,
      normalizeStationName(rows[index - 1].stationName),
      normalizeStationName(rows[index].stationName),
      0,
      routeName,
    );
  }
  return {
    undirected,
    branchNames: [routeName],
    branchSequences: [{
      branchName: routeName,
      stationNames: rows.map(({ stationName }) => stationName),
      operatorRunCount: new Set(rows.map(({ operatorName }) => operatorName)).size,
    }],
    rows,
  };
}

/**
 * 서해선: 코레일 역간거리(원종 포함) + MOLIT 순번≥10(소사~원시) + 운영기관 경계 스플라이스.
 */
export function parseSeohaeMerged(korailBytes, molitBytes, source) {
  const routeName = source.molitRouteName ?? "서해선";
  const korailParsed = parseGenericCapitalDistanceCsv(korailBytes, {
    ...source,
    slug: `${source.slug}-korail`,
    splices: [],
    acceptedBranchNames: source.acceptedBranchNames ?? [routeName],
  });
  const minSequence = Number.isInteger(source.molitMinSequence) ? source.molitMinSequence : 10;
  const molitRows = parseMolitFullRouteRows(molitBytes)
    .filter((row) => row.routeName === routeName && row.sequence >= minSequence)
    .sort((left, right) => left.sequence - right.sequence);
  if (molitRows.length < 2) {
    throw new Error(`${source.slug}: MOLIT ${routeName} seq>=${minSequence} too few stations`);
  }
  for (let index = 1; index < molitRows.length; index += 1) {
    if (molitRows[index].sequence !== molitRows[index - 1].sequence + 1) {
      throw new Error(
        `${source.slug}: MOLIT ${routeName} sequence gap `
        + `${molitRows[index - 1].sequence} → ${molitRows[index].sequence}`,
      );
    }
  }
  const undirected = korailParsed.undirected;
  for (let index = 1; index < molitRows.length; index += 1) {
    upsertUndirected(
      undirected,
      normalizeStationName(molitRows[index - 1].stationName),
      normalizeStationName(molitRows[index].stationName),
      0,
      routeName,
    );
  }
  const korailSpliceEndpoint = findRow(korailParsed.rows, "부천종합운동장역")
    ?? findRow(korailParsed.rows, "부천종합운동장");
  if (korailSpliceEndpoint == null || findRow(molitRows, "소사") == null) {
    throw new Error("서해선 splice endpoint missing: 부천종합운동장-소사");
  }
  upsertUndirected(
    undirected,
    normalizeStationName(korailSpliceEndpoint.stationName),
    normalizeStationName("소사"),
    0,
    routeName,
  );
  return {
    undirected,
    branchNames: [...new Set([...korailParsed.branchNames, routeName])].sort(codepointCompare),
    branchSequences: [
      ...korailParsed.branchSequences,
      {
        branchName: routeName,
        stationNames: molitRows.map(({ stationName }) => stationName),
        operatorRunCount: new Set(molitRows.map(({ operatorName }) => operatorName)).size,
      },
    ],
    rows: [...korailParsed.rows, ...molitRows],
  };
}

function parseMolitFullRouteRows(csvBytes) {
  const text = decodeOfficialCsv(csvBytes);
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 2) throw new Error("MOLIT full-route CSV is empty");
  const rows = lines.map((line) => line.split(","));
  const [header, ...body] = rows;
  if (JSON.stringify(header) !== JSON.stringify(MOLIT_FULL_ROUTE_HEADER)) {
    throw new Error(`MOLIT full-route header mismatch: ${header.join(",")}`);
  }
  return body.map((cols, index) => {
    if (cols.length < 6) {
      throw new Error(`MOLIT column count mismatch at row ${index + 2}`);
    }
    const sequence = Number(cols[4].trim());
    if (!Number.isInteger(sequence) || sequence < 1) {
      throw new Error(`MOLIT invalid sequence at row ${index + 2}: ${cols[4]}`);
    }
    return {
      regionCode: cols[0].trim(),
      regionName: cols[1].trim(),
      operatorName: cols[2].trim(),
      routeName: cols[3].trim(),
      sequence,
      stationName: cols[5].trim(),
    };
  });
}

/** GTX-A 철도거리표 xlsx (sharedStrings + sheet1). */
export function parseGtxADistanceXlsx(xlsxBytes) {
  if (!(xlsxBytes instanceof Uint8Array) && !Buffer.isBuffer(xlsxBytes)) {
    throw new Error("gtxa xlsx bytes required");
  }
  const buffer = Buffer.from(xlsxBytes);
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new Error("gtxa source is not a zip/xlsx");
  }
  const files = unzipXlsx(buffer);
  const shared = files.get("xl/sharedStrings.xml");
  const sheet = files.get("xl/worksheets/sheet1.xml");
  if (shared == null || sheet == null) throw new Error("gtxa xlsx missing sheet/sharedStrings");
  const strings = [...shared.toString("utf8").matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]);
  const rows = parseSheetRows(sheet.toString("utf8"), strings);
  const header = rows[0] ?? [];
  const nameIdx = header.indexOf("정거장명");
  const lineIdx = header.indexOf("노선명");
  const distIdx = header.indexOf("철도거리(역간)");
  if (nameIdx < 0 || lineIdx < 0 || distIdx < 0) {
    throw new Error(`gtxa header mismatch: ${header.join(",")}`);
  }
  const undirected = new Map();
  const branchSequences = [];
  /** @type {Map<string, Array<{name:string, dist:number|null}>>} */
  const seq = new Map();
  for (const row of rows.slice(1)) {
    const lineName = String(row[lineIdx] ?? "").trim();
    let station = String(row[nameIdx] ?? "").trim();
    if (!lineName || !station || station === "(기점)" || station === "(종점)") continue;
    if (station === "서울") station = "서울역";
    const distRaw = String(row[distIdx] ?? "").trim();
    const dist = distRaw === "" || distRaw === "-" ? null : Number(distRaw);
    if (dist != null && !Number.isFinite(dist)) throw new Error(`gtxa invalid dist ${distRaw}`);
    if (!seq.has(lineName)) seq.set(lineName, []);
    seq.get(lineName).push({ name: station, dist });
  }
  for (const [lineName, stations] of seq) {
    branchSequences.push({
      branchName: lineName,
      stationNames: stations.map(({ name }) => name),
      operatorRunCount: 1,
    });
    for (let index = 1; index < stations.length; index += 1) {
      const to = stations[index];
      if (to.dist == null || to.dist <= 0) continue;
      upsertUndirected(
        undirected,
        normalizeStationName(stations[index - 1].name),
        normalizeStationName(to.name),
        kilometersToMeters(to.dist),
        lineName,
      );
    }
  }
  return {
    undirected,
    branchNames: [...seq.keys()],
    branchSequences,
    rows: [],
  };
}

function parseSheetRows(xml, strings) {
  const rows = [];
  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = new Map();
    for (const cellMatch of rowMatch[1].matchAll(/<c r="([A-Z]+)(\d+)"([^>]*)>(?:<v>([^<]*)<\/v>)?/g)) {
      const col = cellMatch[1];
      const attrs = cellMatch[3] ?? "";
      const value = cellMatch[4] ?? "";
      let text = value;
      if (attrs.includes('t="s"')) text = strings[Number(value)] ?? "";
      cells.set(col, text);
    }
    if (cells.size === 0) continue;
    const width = Math.max(...[...cells.keys()].map(columnToIndex)) + 1;
    const row = Array.from({ length: width }, (_, index) => cells.get(indexToColumn(index)) ?? "");
    rows.push(row);
  }
  return rows;
}

function columnToIndex(col) {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function indexToColumn(index) {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function lineSnapshotFromUndirected(source, csvBytes, parsed, capturedAt, resolvedDownloadUrl) {
  const edges = materializeEdges(parsed.undirected);
  const scope = buildScope(parsed.undirected);
  const rawSha256 = sha256(Buffer.from(csvBytes));
  return {
    lineId: source.lineId,
    slug: source.slug,
    datasetId: source.datasetId,
    detailUrl: source.detailUrl,
    endpoint: resolvedDownloadUrl,
    branchNames: parsed.branchNames,
    branchSequences: parsed.branchSequences,
    stationCount: scope.length,
    edgeCount: edges.length,
    scope,
    edges,
    scopeSha256: sha256(JSON.stringify(scope)),
    edgesSha256: sha256(JSON.stringify(edges)),
    rawSha256,
    contentSha256: sha256(JSON.stringify({ scope, edges })),
    capturedAt: capturedAt.toISOString(),
  };
}

export function parseLineSource(source, fileBytes, {
  capturedAt = new Date(),
  resolvedDownloadUrl = source.downloadUrl,
  secondaryBytes = null,
  secondaryProvenance = null,
} = {}) {
  const captured = validDate(capturedAt, "capturedAt");
  if (source.kind === "line1") {
    const snap = parseCapitalLine1RouteTopology(fileBytes, { capturedAt: captured });
    return {
      lineId: snap.lineId,
      slug: source.slug,
      datasetId: snap.datasetId,
      detailUrl: snap.detailUrl,
      endpoint: snap.endpoint,
      branchNames: snap.branchNames,
      branchSequences: snap.branchSequences,
      stationCount: snap.stationCount,
      edgeCount: snap.edgeCount,
      scope: snap.scope,
      edges: snap.edges,
      scopeSha256: snap.scopeSha256,
      edgesSha256: snap.edgesSha256,
      rawSha256: snap.rawSha256,
      contentSha256: snap.contentSha256,
      capturedAt: snap.capturedAt,
    };
  }
  if (source.kind === "line6") {
    return lineSnapshotFromUndirected(
      source,
      fileBytes,
      parseLine6DistanceCsv(fileBytes, source),
      captured,
      resolvedDownloadUrl,
    );
  }
  if (source.kind === "gtxa-xlsx") {
    return lineSnapshotFromUndirected(
      source,
      fileBytes,
      parseGtxADistanceXlsx(fileBytes),
      captured,
      resolvedDownloadUrl,
    );
  }
  if (source.kind === "molit-sequence") {
    return lineSnapshotFromUndirected(
      source,
      fileBytes,
      parseMolitSequenceCsv(fileBytes, source),
      captured,
      resolvedDownloadUrl,
    );
  }
  if (source.kind === "seohae-merged") {
    if (secondaryBytes == null) {
      throw new Error(`${source.slug}: MOLIT secondaryBytes required for seohae-merged`);
    }
    if (secondaryProvenance == null) {
      throw new Error(`${source.slug}: secondaryProvenance required for seohae-merged`);
    }
    const parsed = parseSeohaeMerged(fileBytes, secondaryBytes, source);
    const rawSha256 = sha256(Buffer.concat([
      Buffer.from(fileBytes),
      Buffer.from("\n"),
      Buffer.from(secondaryBytes),
    ]));
    const edges = materializeEdges(parsed.undirected);
    const scope = buildScope(parsed.undirected);
    return {
      lineId: source.lineId,
      slug: source.slug,
      datasetId: source.datasetId,
      detailUrl: source.detailUrl,
      endpoint: resolvedDownloadUrl,
      inputProvenance: [
        {
          datasetId: source.datasetId,
          detailUrl: source.detailUrl,
          downloadUrl: resolvedDownloadUrl,
          rawSha256: sha256(Buffer.from(fileBytes)),
        },
        {
          datasetId: secondaryProvenance.datasetId,
          detailUrl: secondaryProvenance.detailUrl,
          downloadUrl: secondaryProvenance.downloadUrl,
          rawSha256: sha256(Buffer.from(secondaryBytes)),
        },
      ],
      branchNames: parsed.branchNames,
      branchSequences: parsed.branchSequences,
      stationCount: scope.length,
      edgeCount: edges.length,
      scope,
      edges,
      scopeSha256: sha256(JSON.stringify(scope)),
      edgesSha256: sha256(JSON.stringify(edges)),
      rawSha256,
      contentSha256: sha256(JSON.stringify({ scope, edges })),
      capturedAt: captured.toISOString(),
    };
  }
  return lineSnapshotFromUndirected(
    source,
    fileBytes,
    parseGenericCapitalDistanceCsv(fileBytes, source),
    captured,
    resolvedDownloadUrl,
  );
}
