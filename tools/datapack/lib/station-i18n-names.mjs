import { createHash } from "node:crypto";
import path from "node:path";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { parseKricCurrentStationLineWorkbookLocalized } from "../collect-kric-nationwide-timetable-file.mjs";

export const STATION_I18N_SOURCE_ID = "kric-current-station-line-file";
export const STATION_I18N_SNAPSHOT_KIND = "kric-station-i18n-names-snapshot";
export const STATION_I18N_SNAPSHOT_PATH = "tools/datapack/sources/kric-station-i18n-names-20261222.json";
export const STATION_I18N_SOURCE_URL = "https://data.kric.go.kr/rips/dataset/download.file?type=filedata&id=1294&operation=1";
export const STATION_I18N_LICENSE = Object.freeze({
  type: "PUBLIC_DATA_FREE_USE",
  name: "공공데이터포털 이용허락범위 제한 없음",
  attribution: "국가철도공단 · KRIC 전국 도시광역철도 역사정보(1294) · 공공데이터포털 이용허락범위 제한 없음",
});

const LANGUAGES = Object.freeze(["en", "ja", "zhHans", "zhHant"]);
const LANGUAGE_FIELDS = Object.freeze({
  en: "nameEn",
  ja: "nameJa",
  zhHans: "nameZhHans",
  zhHant: "nameZhHant",
});
const PLACEHOLDER_VALUES = new Set(["없음", "해당없음", "삭제요청", "-"]);
// QA 결정(2026-12-28): KRIC 원천 ja 역명 'ソヅョソニ'(서정리)는 실제 일본어
// 표기가 아닌 잘못된 값이라 공용 정제 단계에서 빈 값으로 차단한다. 원천
// 스냅샷은 그대로 두고 번들·후보 팩에만 반영한다.
const REJECTED_LOCALIZED_NAMES = Object.freeze({
  ja: new Set(["ソヅョソニ"]),
});
const HANGUL_PATTERN = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/u;
const JAPANESE_PATTERN = /[\u3040-\u30ff\u3400-\u9fff]/u;
const CJK_PATTERN = /[\u3400-\u9fff]/u;
const LATIN_PATTERN = /[A-Za-z]/u;
const ONLY_PUNCTUATION_PATTERN = /^[-–—.?*~]+$/u;

const REGION_OPERATOR_PRIORITY = Object.freeze({
  수도권: [
    "서울교통공사", "서울시메트로9호선㈜", "인천교통공사", "공항철도", "신분당선",
    "용인경전철", "우이신설도시철도㈜", "의정부경전철", "김포골드라인", "남서울경전철",
    "지티엑스에이운영", "㈜SR", "서해철도㈜", "남양주도시공사", "구리도시공사", "코레일",
  ],
  부산권: ["부산교통공사", "부산김해경전철", "코레일"],
  대구권: ["대구교통공사", "코레일"],
  대전권: ["대전교통공사"],
  광주권: ["광주교통공사"],
});

const KRIC_LINE_TO_PACK_LINE = Object.freeze({
  서울교통공사: Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`${index + 1}호선`, `수도권 ${index + 1}호선`])),
  "서울시메트로9호선㈜": { "9호선": "수도권 9호선" },
  인천교통공사: { 인천1호선: "인천 1호선", 인천2호선: "인천 2호선", "7호선": "수도권 7호선" },
  공항철도: { 공항철도선: "수도권 공항" },
  신분당선: { 신분당선: "수도권 신분당" },
  용인경전철: { 에버라인: "수도권 에버라인" },
  "우이신설도시철도㈜": { 우이신설선: "수도권 우이신설" },
  의정부경전철: { 의정부: "수도권 의정부" },
  김포골드라인: { 김포골드라인: "수도권 김포골드라인" },
  남서울경전철: { 신림선: "수도권 신림선" },

  지티엑스에이운영: { "GTX-A": "수도권 GTX-A" },
  "㈜SR": { "GTX-A": "수도권 GTX-A" },
  "서해철도㈜": { 서해선: "수도권 서해선" },
  남양주도시공사: { "8호선": "수도권 8호선", "진접선": "수도권 8호선" },
  구리도시공사: { "8호선": "수도권 8호선" },
  대구교통공사: Object.fromEntries(Array.from({ length: 3 }, (_, index) => [`${index + 1}호선`, `대구 ${index + 1}호선`])),
  대전교통공사: { "1호선": "대전 1호선" },
  광주교통공사: { "1호선": "광주 1호선" },
  부산교통공사: Object.fromEntries(Array.from({ length: 4 }, (_, index) => [`${index + 1}호선`, `부산 ${index + 1}호선`])),
  부산김해경전철: { 부산김해선: "부산 부산김해경전철" },
  코레일: {
    "1호선": "수도권 1호선",
    "3호선": "수도권 3호선",
    "4호선": "수도권 4호선",
    경의중앙선: "수도권 경의중앙",
    경춘선: "수도권 경춘",
    경강선: "수도권 경강",
    서해선: "수도권 서해선",
    수인선: "수도권 수인분당",
    수인분당선: "수도권 수인분당",
    분당선: "수도권 수인분당",
    동해선: "부산 동해",
    대경선: "대구 대경선",
  },
});

export function normalizeStationNameKey(value, { stripStationSuffix = true } = {}) {
  let normalized = String(value ?? "").normalize("NFC").trim();
  normalized = normalized.split(/[(\uff08]/u)[0] ?? "";
  normalized = normalized.replace(/\s+/gu, "");
  for (const separator of ["ㆍ", "·", "•", "・"]) normalized = normalized.replaceAll(separator, ".");
  if (stripStationSuffix && normalized.endsWith("역")) normalized = normalized.slice(0, -1);
  return normalized;
}

// KRIC 원천 영문 역명 중 첫 글자가 ASCII 소문자인 행만 기계적으로 대문자화한다.
export function normalizeEnglishStationNameLeadingCase(value) {
  const text = String(value ?? "");
  return /^[a-z]/u.test(text) ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
}

export function cleanLocalizedStationName(value, language) {
  if (!Object.hasOwn(LANGUAGE_FIELDS, language)) throw new Error(`unknown station name language: ${language}`);
  if (value == null) return "";
  let normalized = String(value).normalize("NFC").replace(/[\r\n]+/gu, " ");
  normalized = normalized.replace(/\s+/gu, " ").replaceAll("ㆍ", "·").replace(/·{2,}/gu, "·").trim();
  if (normalized === "" || PLACEHOLDER_VALUES.has(normalized) || ONLY_PUNCTUATION_PATTERN.test(normalized)) return "";
  if (REJECTED_LOCALIZED_NAMES[language]?.has(normalized)) return "";
  if (HANGUL_PATTERN.test(normalized)) return "";
  if (language !== "en" && (normalized.includes("/") || normalized.includes("한자"))) return "";
  if (language === "en") {
    if (!LATIN_PATTERN.test(normalized)) return "";
    return normalizeEnglishStationNameLeadingCase(normalized);
  }
  if (language === "ja" && !JAPANESE_PATTERN.test(normalized)) return "";
  if ((language === "zhHans" || language === "zhHant") && !CJK_PATTERN.test(normalized)) return "";
  return normalized;
}

export function kricRecordRegion(record) {
  const operator = record.operatorName;
  const line = record.lineName;
  if (operator === "부산교통공사" || operator === "부산김해경전철") return "부산권";
  if (operator === "대구교통공사") return "대구권";
  if (operator === "대전교통공사") return "대전권";
  if (operator === "광주교통공사") return "광주권";
  if (operator === "코레일") {
    if (line === "동해선") return "부산권";
    if (line === "대경선") return "대구권";
  }
  return "수도권";
}

export function kricRecordPackLine(record) {
  return KRIC_LINE_TO_PACK_LINE[record.operatorName]?.[record.lineName] ?? "";
}

export function resolveStationLocalizedNames({ stations, records }) {
  const recordsByKey = new Map();
  for (const record of records) {
    const key = normalizeStationNameKey(record.stationNameKo);
    if (!key) continue;
    const bucket = recordsByKey.get(key);
    if (bucket) bucket.push(record);
    else recordsByKey.set(key, [record]);
  }
  const byStationId = new Map();
  const unmatchedStationIds = [];
  const conflicts = [];
  const coverage = Object.fromEntries(LANGUAGES.map((language) => [language, 0]));

  for (const station of stations) {
    const key = normalizeStationNameKey(station.nameKo);
    const candidates = [...(recordsByKey.get(key) ?? [])];
    if (candidates.length === 0) {
      unmatchedStationIds.push(station.id);
      continue;
    }
    const regionCandidates = candidates.filter((record) => kricRecordRegion(record) === station.region);
    if (regionCandidates.length === 0) {
      unmatchedStationIds.push(station.id);
      continue;
    }
    const packLines = new Set(station.lines ?? []);
    const lineCandidates = regionCandidates.filter((record) => packLines.has(kricRecordPackLine(record)));
    const usable = lineCandidates.length > 0 ? lineCandidates : regionCandidates;
    const resolved = {};
    for (const language of LANGUAGES) {
      if (language === "en" && station.nameEn) {
        resolved.nameEn = normalizeEnglishStationNameLeadingCase(station.nameEn);
        coverage.en += 1;
        continue;
      }
      const field = LANGUAGE_FIELDS[language];
      const values = [];
      for (const record of usable) {
        const cleaned = cleanLocalizedStationName(record[field], language);
        if (cleaned) values.push({ value: cleaned, record });
      }
      if (values.length === 0) {
        resolved[field] = "";
        continue;
      }
      const counts = new Map();
      for (const { value, record } of values) {
        const entry = counts.get(value);
        if (entry) {
          entry.count += 1;
          entry.records.push(record);
        } else {
          counts.set(value, { count: 1, records: [record] });
        }
      }
      const ranked = [...counts.entries()].toSorted(([leftValue, left], [rightValue, right]) => {
        if (left.count !== right.count) return right.count - left.count;
        const byParenthesis = Number(hasParenthetical(leftValue)) - Number(hasParenthetical(rightValue));
        if (byParenthesis !== 0) return byParenthesis;
        const byPriority = bestOperatorPriority(station.region, left.records) - bestOperatorPriority(station.region, right.records);
        if (byPriority !== 0) return byPriority;
        return codepointCompare(leftValue, rightValue);
      });
      const chosen = ranked[0][0];
      resolved[field] = chosen;
      coverage[language] += 1;
      if (counts.size > 1) {
        conflicts.push({
          stationId: station.id,
          nameKo: station.nameKo,
          language,
          chosen,
          candidates: [...counts.keys()].toSorted(codepointCompare),
        });
      }
    }
    if (Object.values(resolved).some((value) => value !== "")) byStationId.set(station.id, resolved);
  }

  return { byStationId, coverage, unmatchedStationIds, conflicts };
}

// 번들 팩 SQLite 반영과 같은 원천·정제·보존 규칙으로 후보 JSON 팩의 stations 행에 다국어 역명을 싣는다.
export function applyStationI18nNamesToPack(pack, snapshot) {
  assertValidStationI18nSnapshot(snapshot);
  if (!Array.isArray(pack?.stations)) throw new Error("pack.stations is required for station i18n names");
  const lineNamesById = new Map((pack.lines ?? []).map(({ id, nameKo }) => [id, nameKo]));
  const linesByStationId = new Map();
  for (const { stationId, lineId } of pack.stationLines ?? []) {
    const lineName = lineNamesById.get(lineId);
    if (!lineName) continue;
    const bucket = linesByStationId.get(stationId);
    if (bucket) bucket.push(lineName);
    else linesByStationId.set(stationId, [lineName]);
  }
  const resolved = resolveStationLocalizedNames({
    stations: pack.stations.map((station) => ({ ...station, lines: linesByStationId.get(station.id) ?? [] })),
    records: snapshot.records,
  });
  const appliedStationIds = [];
  for (const station of pack.stations) {
    const names = resolved.byStationId.get(station.id);
    if (!names) continue;
    const current = {
      nameEn: typeof station.nameEn === "string" ? station.nameEn : "",
      nameJa: typeof station.nameJa === "string" ? station.nameJa : "",
      nameZhHans: typeof station.nameZhHans === "string" ? station.nameZhHans : "",
      nameZhHant: typeof station.nameZhHant === "string" ? station.nameZhHant : "",
    };
    const next = {
      nameEn: names.nameEn || normalizeEnglishStationNameLeadingCase(current.nameEn) || "",
      nameJa: names.nameJa ?? "",
      nameZhHans: names.nameZhHans ?? "",
      nameZhHant: names.nameZhHant ?? "",
    };
    if (next.nameEn === current.nameEn && next.nameJa === current.nameJa
      && next.nameZhHans === current.nameZhHans && next.nameZhHant === current.nameZhHant) continue;
    Object.assign(station, next);
    appliedStationIds.push(station.id);
  }
  return { appliedStationIds, matchedCount: resolved.byStationId.size, ...resolved };
}

export function buildKricStationI18nSnapshot({ workbookBytes, capturedAt, rawFile, maximumInflatedBytes } = {}) {
  const bytes = Buffer.from(workbookBytes ?? []);
  if (bytes.length === 0) throw new Error("KRIC_STATION_I18N_WORKBOOK_REQUIRED");
  if (!canonicalInstant(capturedAt)) throw new Error("KRIC_STATION_I18N_CAPTURED_AT");
  const fileName = typeof rawFile === "string" && path.basename(rawFile) === rawFile ? rawFile : "kric-current-station-line-file.xlsx";
  const parsed = parseKricCurrentStationLineWorkbookLocalized(bytes, maximumInflatedBytes ? { maximumInflatedBytes } : {});
  const records = parsed.map((row) => ({
    operatorName: row.operator,
    lineName: row.line,
    stationNumber: row.stationCode,
    stationNameKo: row.stationName,
    nameEn: row.nameEn,
    nameJa: row.nameJa,
    nameZhHans: row.nameZhHans,
    nameZhHant: row.nameZhHant,
  })).sort(compareRecords);
  return Object.freeze({
    schemaVersion: 1,
    artifactKind: STATION_I18N_SNAPSHOT_KIND,
    sourceId: STATION_I18N_SOURCE_ID,
    sourceUrl: STATION_I18N_SOURCE_URL,
    license: STATION_I18N_LICENSE,
    capturedAt,
    rawFile: fileName,
    rawByteLength: bytes.length,
    rawSha256: sha256(bytes),
    rowCount: records.length,
    records,
    recordsSha256: sha256(Buffer.from(`${JSON.stringify(records)}\n`)),
  });
}

export function assertValidStationI18nSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("KRIC_STATION_I18N_SNAPSHOT_INVALID");
  if (snapshot.schemaVersion !== 1 || snapshot.artifactKind !== STATION_I18N_SNAPSHOT_KIND
    || snapshot.sourceId !== STATION_I18N_SOURCE_ID || !canonicalInstant(snapshot.capturedAt)
    || typeof snapshot.rawFile !== "string" || path.basename(snapshot.rawFile) !== snapshot.rawFile
    || !Number.isSafeInteger(snapshot.rawByteLength) || snapshot.rawByteLength <= 0
    || !/^[a-f0-9]{64}$/u.test(snapshot.rawSha256 ?? "")
    || !Array.isArray(snapshot.records) || !Number.isSafeInteger(snapshot.rowCount)
    || snapshot.rowCount !== snapshot.records.length
    || !/^[a-f0-9]{64}$/u.test(snapshot.recordsSha256 ?? "")) {
    throw new Error("KRIC_STATION_I18N_SNAPSHOT_INVALID");
  }
  for (const record of snapshot.records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("KRIC_STATION_I18N_SNAPSHOT_INVALID");
    for (const field of ["operatorName", "lineName", "stationNumber", "stationNameKo", "nameEn", "nameJa", "nameZhHans", "nameZhHant"]) {
      if (typeof record[field] !== "string") throw new Error("KRIC_STATION_I18N_SNAPSHOT_INVALID");
    }
    if (record.operatorName === "" || record.lineName === "" || record.stationNumber === "" || record.stationNameKo === "") {
      throw new Error("KRIC_STATION_I18N_SNAPSHOT_INVALID");
    }
  }
  if (sha256(Buffer.from(`${JSON.stringify(snapshot.records)}\n`)) !== snapshot.recordsSha256) {
    throw new Error("KRIC_STATION_I18N_SNAPSHOT_RECORDS_DRIFT");
  }
  return snapshot;
}

function hasParenthetical(value) {
  return value.includes("(") || value.includes("（");
}

function bestOperatorPriority(region, records) {
  const priority = REGION_OPERATOR_PRIORITY[region] ?? [];
  let best = 99;
  for (const record of records) {
    const index = priority.indexOf(record.operatorName);
    if (index >= 0 && index < best) best = index;
  }
  return best;
}

function compareRecords(left, right) {
  for (const field of ["operatorName", "lineName", "stationNumber", "stationNameKo", "nameEn", "nameJa", "nameZhHans", "nameZhHant"]) {
    const comparison = codepointCompare(left[field], right[field]);
    if (comparison !== 0) return comparison;
  }
  return 0;
}

function canonicalInstant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
