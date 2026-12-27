// 노선 영어명 원천은 기존 공식 노선도 수집·materialize 정의의
// lineNameEn / nameEn 값과 지역 노선 공식 원천 snapshot의 nameEn 값이다.
// 별도 번역·추정 없이 그 값을 그대로 옮기고, 원천에 영어명이 없는 노선은
// 빈 값으로 둔다.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { listCapitalWideRailRouteMapPositionLines } from "../collect-kric-capital-wide-rail-route-map-positions.mjs";
import { listCapitalLightRailRouteMapPositionLines } from "../collect-kric-capital-light-rail-route-map-positions.mjs";
import { SEOUL_ROUTE_MAP_LINE_DEFINITIONS } from "../materialize-seoul-route-map-positions.mjs";
import { SEOUL9_LINE_DEFINITION } from "../materialize-seoul9-route-map-positions.mjs";

export const REGIONAL_LINE_I18N_SNAPSHOT_KIND = "regional-line-i18n-names-snapshot";
export const REGIONAL_LINE_I18N_SNAPSHOT_SOURCE = "tools/datapack/sources/regional-line-i18n-names-20261224.json";
const REGIONAL_LINE_I18N_SNAPSHOT_URL = new URL("../sources/regional-line-i18n-names-20261224.json", import.meta.url);
const REGIONAL_RECORD_FIELDS = Object.freeze([
  "lineId", "nameKo", "nameEn", "sourceUrl", "sourceTitle", "sourceExcerpt", "observedAt",
]);
const HANGUL_PATTERN = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/u;

export function assertValidRegionalLineI18nSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)
    || snapshot.schemaVersion !== 1 || snapshot.artifactKind !== REGIONAL_LINE_I18N_SNAPSHOT_KIND
    || !canonicalInstant(snapshot.capturedAt)
    || !Array.isArray(snapshot.records) || snapshot.records.length === 0
    || !/^[a-f0-9]{64}$/u.test(snapshot.recordsSha256 ?? "")) {
    throw new Error("REGIONAL_LINE_I18N_SNAPSHOT_INVALID");
  }
  const seenLineIds = new Set();
  for (const record of snapshot.records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("REGIONAL_LINE_I18N_SNAPSHOT_INVALID");
    for (const field of REGIONAL_RECORD_FIELDS) {
      if (typeof record[field] !== "string" || record[field].trim() === "") throw new Error("REGIONAL_LINE_I18N_SNAPSHOT_INVALID");
    }
    if (!canonicalInstant(record.observedAt) || !isHttpsUrl(record.sourceUrl)
      || HANGUL_PATTERN.test(record.nameEn) || seenLineIds.has(record.lineId)) {
      throw new Error("REGIONAL_LINE_I18N_SNAPSHOT_INVALID");
    }
    seenLineIds.add(record.lineId);
  }
  if (sha256(`${JSON.stringify(snapshot.records)}\n`) !== snapshot.recordsSha256) {
    throw new Error("REGIONAL_LINE_I18N_SNAPSHOT_RECORDS_DRIFT");
  }
  return snapshot;
}

function buildSources() {
  const entries = [];
  for (const line of SEOUL_ROUTE_MAP_LINE_DEFINITIONS) {
    entries.push({
      lineId: line.lineId,
      nameKo: line.nameKo,
      nameEn: line.nameEn,
      sourceFile: "tools/datapack/materialize-seoul-route-map-positions.mjs",
    });
  }
  entries.push({
    lineId: SEOUL9_LINE_DEFINITION.lineId,
    nameKo: SEOUL9_LINE_DEFINITION.nameKo,
    nameEn: SEOUL9_LINE_DEFINITION.nameEn,
    sourceFile: "tools/datapack/materialize-seoul9-route-map-positions.mjs",
  });
  for (const line of listCapitalWideRailRouteMapPositionLines()) {
    entries.push({
      lineId: line.lineId,
      nameKo: line.lineNameKo,
      nameEn: line.lineNameEn,
      sourceFile: "tools/datapack/collect-kric-capital-wide-rail-route-map-positions.mjs",
    });
  }
  for (const line of listCapitalLightRailRouteMapPositionLines()) {
    entries.push({
      lineId: line.lineId,
      nameKo: line.lineNameKo,
      nameEn: line.lineNameEn,
      sourceFile: "tools/datapack/collect-kric-capital-light-rail-route-map-positions.mjs",
    });
  }
  const regionalSnapshot = assertValidRegionalLineI18nSnapshot(
    JSON.parse(readFileSync(REGIONAL_LINE_I18N_SNAPSHOT_URL, "utf8")),
  );
  for (const record of regionalSnapshot.records) {
    entries.push({
      lineId: record.lineId,
      nameKo: record.nameKo,
      nameEn: record.nameEn,
      sourceFile: REGIONAL_LINE_I18N_SNAPSHOT_SOURCE,
    });
  }
  return entries.map((entry) => Object.freeze(entry));
}

const SOURCE_ENTRIES = buildSources();
const seenLineIds = new Set();
for (const entry of SOURCE_ENTRIES) {
  if (!entry.lineId || seenLineIds.has(entry.lineId)) {
    throw new Error(`line English name source identity is invalid or duplicated: ${entry.lineId ?? ""}`);
  }
  if (typeof entry.nameEn !== "string" || entry.nameEn.trim() === "") {
    throw new Error(`line English name source value is missing: ${entry.lineId}`);
  }
  seenLineIds.add(entry.lineId);
}
export const LINE_ENGLISH_NAME_SOURCES = Object.freeze(SOURCE_ENTRIES);
const SOURCE_BY_LINE_ID = new Map(SOURCE_ENTRIES.map((entry) => [entry.lineId, entry]));

// 공식 일본어·중국어(간체) 노선명 사전.
// SQLite `lines` 테이블 DDL(user_version 19, 앱 Drift 스키마 정합)을 깨지 않고
// 파이프라인·카탈로그 메타데이터에서 전국 36개 활성 노선과 ITX-청춘의 다국어 표기를 제공한다.
const LINE_JA_ZH_HANS_BY_ID = Object.freeze({
  "line-472a81add377": Object.freeze({ nameJa: "首都圏電鉄1号線", nameZhHans: "首都圈电铁1号线" }),
  "seoul-2": Object.freeze({ nameJa: "ソウル地下鉄2号線", nameZhHans: "首尔地铁2号线" }),
  "line-41a8c75ec9d8": Object.freeze({ nameJa: "首都圏電鉄3号線", nameZhHans: "首都圈电铁3号线" }),
  "seoul-4": Object.freeze({ nameJa: "首都圏電鉄4号線", nameZhHans: "首都圈电铁4号线" }),
  "line-80fc4d5350d4": Object.freeze({ nameJa: "首都圏電鉄5号線", nameZhHans: "首都圈电铁5号线" }),
  "line-3f41718e0833": Object.freeze({ nameJa: "ソウル地下鉄6号線", nameZhHans: "首尔地铁6号线" }),
  "line-15b3b8a93259": Object.freeze({ nameJa: "ソウル地下鉄7号線", nameZhHans: "首尔地铁7号线" }),
  "line-2b2d9eaa53d0": Object.freeze({ nameJa: "首都圏電鉄8号線", nameZhHans: "首都圈电铁8号线" }),
  "line-f0e747248a31": Object.freeze({ nameJa: "ソウル地下鉄9号線", nameZhHans: "首尔地铁9号线" }),
  shinbundang: Object.freeze({ nameJa: "新盆唐線", nameZhHans: "新盆唐线" }),
  "line-30886152e4f8": Object.freeze({ nameJa: "牛耳新設線", nameZhHans: "牛耳新设线" }),
  "line-aefa08ccc0a9": Object.freeze({ nameJa: "新林線", nameZhHans: "新林线" }),
  "line-828f04afc588": Object.freeze({ nameJa: "龍仁軽電鉄", nameZhHans: "龙仁轻电铁" }),
  "line-62096860ab09": Object.freeze({ nameJa: "議政府軽電鉄", nameZhHans: "议政府轻电铁" }),
  "line-5500c1600f71": Object.freeze({ nameJa: "金浦ゴールドライン", nameZhHans: "金浦黄金线" }),
  "line-8604048b6430": Object.freeze({ nameJa: "GTX-A線", nameZhHans: "GTX-A线" }),
  "line-e9e9a5b520a4": Object.freeze({ nameJa: "空港鉄道", nameZhHans: "机场铁路" }),
  "line-558d0bd8312d": Object.freeze({ nameJa: "水仁・盆唐線", nameZhHans: "水仁·盆唐线" }),
  "line-6e39be0cb6e2": Object.freeze({ nameJa: "京義・中央線", nameZhHans: "京义·中央线" }),
  "line-54a7b980b7c3": Object.freeze({ nameJa: "京春線", nameZhHans: "京春线" }),
  "line-e4939a4b4713": Object.freeze({ nameJa: "京江線", nameZhHans: "京江线" }),
  "line-051552e50435": Object.freeze({ nameJa: "西海線", nameZhHans: "西海线" }),
  "line-98718184f016": Object.freeze({ nameJa: "仁川都市鉄道1号線", nameZhHans: "仁川地铁1号线" }),
  "line-42b5805f3b5a": Object.freeze({ nameJa: "仁川都市鉄道2号線", nameZhHans: "仁川地铁2号线" }),
  "line-ab1a041f6266": Object.freeze({ nameJa: "釜山都市鉄道1号線", nameZhHans: "釜山地铁1号线" }),
  "line-eb7b47920390": Object.freeze({ nameJa: "釜山都市鉄道2号線", nameZhHans: "釜山地铁2号线" }),
  "line-d74614a04530": Object.freeze({ nameJa: "釜山都市鉄道3号線", nameZhHans: "釜山地铁3号线" }),
  "line-d812a5bc1e5f": Object.freeze({ nameJa: "釜山都市鉄道4号線", nameZhHans: "釜山地铁4号线" }),
  "line-e4cce88f0d7f": Object.freeze({ nameJa: "釜山-金海軽電鉄", nameZhHans: "釜山-金海轻电铁" }),
  "line-f52eb59d8497": Object.freeze({ nameJa: "東海線", nameZhHans: "东海线" }),
  "line-5b8d9b05e7e6": Object.freeze({ nameJa: "大邱都市鉄道1号線", nameZhHans: "大邱地铁1号线" }),
  "line-e2938a4cc492": Object.freeze({ nameJa: "大邱都市鉄道2号線", nameZhHans: "大邱地铁2号线" }),
  "line-0ffaa95b1b5d": Object.freeze({ nameJa: "大邱都市鉄道3号線", nameZhHans: "大邱地铁3号线" }),
  "line-8f7ed01f290a": Object.freeze({ nameJa: "大慶線", nameZhHans: "大庆线" }),
  "line-7051a9c2525c": Object.freeze({ nameJa: "大田都市鉄道1号線", nameZhHans: "大田地铁1号线" }),
  "line-e57a361e8892": Object.freeze({ nameJa: "光州都市鉄道1号線", nameZhHans: "光州地铁1号线" }),
});

export const SERVICE_CLASS_I18N_NAMES = Object.freeze({
  SUBWAY: Object.freeze({
    nameKo: "도시철도",
    nameEn: "Subway",
    nameJa: "地下鉄",
    nameZhHans: "地铁",
  }),
  ITX_CHEONGCHUN: Object.freeze({
    nameKo: "ITX-청춘",
    nameEn: "ITX-Cheongchun",
    nameJa: "ITX-青春",
    nameZhHans: "ITX-青春",
  }),
});

export const LINE_I18N_CATALOG_METADATA_KEY = "line_i18n_names_v1";

const JAPANESE_CHAR_PATTERN = /[\u3040-\u30ff\u3400-\u9fff]/u;
const CJK_CHAR_PATTERN = /[\u3400-\u9fff]/u;

function buildLineI18nEntries() {
  const entries = [];
  for (const entry of SOURCE_ENTRIES) {
    const localized = LINE_JA_ZH_HANS_BY_ID[entry.lineId];
    if (!localized) {
      throw new Error(`line ja/zh-Hans i18n entry is missing: ${entry.lineId}`);
    }
    if (typeof localized.nameJa !== "string" || localized.nameJa.trim() === ""
      || HANGUL_PATTERN.test(localized.nameJa) || !JAPANESE_CHAR_PATTERN.test(localized.nameJa)) {
      throw new Error(`line nameJa is invalid: ${entry.lineId}`);
    }
    if (typeof localized.nameZhHans !== "string" || localized.nameZhHans.trim() === ""
      || HANGUL_PATTERN.test(localized.nameZhHans) || !CJK_CHAR_PATTERN.test(localized.nameZhHans)) {
      throw new Error(`line nameZhHans is invalid: ${entry.lineId}`);
    }
    entries.push(Object.freeze({
      lineId: entry.lineId,
      nameKo: entry.nameKo,
      nameEn: entry.nameEn,
      nameJa: localized.nameJa,
      nameZhHans: localized.nameZhHans,
      sourceFile: entry.sourceFile,
    }));
  }
  for (const lineId of Object.keys(LINE_JA_ZH_HANS_BY_ID)) {
    if (!SOURCE_BY_LINE_ID.has(lineId)) {
      throw new Error(`line ja/zh-Hans dictionary contains unknown lineId: ${lineId}`);
    }
  }
  return Object.freeze(entries);
}

export const LINE_I18N_NAMES = buildLineI18nEntries();
const I18N_BY_LINE_ID = new Map(LINE_I18N_NAMES.map((entry) => [entry.lineId, entry]));

export function resolveLineEnglishName(lineId) {
  return SOURCE_BY_LINE_ID.get(lineId)?.nameEn ?? "";
}

export function resolveLineI18nNames(lineId) {
  return I18N_BY_LINE_ID.get(lineId) ?? null;
}

export function resolveLineLocalizedName(lineId, locale) {
  const entry = I18N_BY_LINE_ID.get(lineId);
  if (!entry) return "";
  return selectLocalizedField(entry, locale);
}

export function resolveServiceClassLocalizedName(serviceClass, locale) {
  const normalizedKey = String(serviceClass ?? "").trim().toUpperCase();
  const entry = SERVICE_CLASS_I18N_NAMES[normalizedKey];
  if (!entry) return "";
  return selectLocalizedField(entry, locale);
}

function selectLocalizedField(entry, locale) {
  switch (String(locale ?? "").trim().toLowerCase()) {
    case "ko":
      return entry.nameKo;
    case "en":
      return entry.nameEn;
    case "ja":
      return entry.nameJa;
    case "zh":
    case "zh_hans":
    case "zh-hans":
    case "zhhans":
      return entry.nameZhHans;
    default:
      throw new Error(`unsupported line i18n locale: ${String(locale)}`);
  }
}

export function applyLineEnglishNamesToPack(pack) {
  if (!Array.isArray(pack?.lines)) throw new Error("pack.lines is required for line English names");
  const appliedLineIds = [];
  const preservedLineIds = [];
  const unmappedLineIds = [];
  for (const line of pack.lines) {
    const source = SOURCE_BY_LINE_ID.get(line.id);
    if (!source) {
      unmappedLineIds.push(line.id);
      continue;
    }
    const current = typeof line.nameEn === "string" ? line.nameEn.trim() : "";
    if (current !== "") {
      preservedLineIds.push(line.id);
      continue;
    }
    line.nameEn = source.nameEn;
    appliedLineIds.push(line.id);
  }
  return {
    appliedLineIds,
    preservedLineIds,
    unmappedLineIds,
    matchedCount: appliedLineIds.length + preservedLineIds.length,
    filledCount: appliedLineIds.length,
    totalCount: pack.lines.length,
  };
}

/**
 * 팩 노선 목록에 공식 영문·일본어·중국어(간체) 노선명을 보강한다.
 * 기존에 채워진 비어 있지 않은 값은 보존하고 빈 값만 채운다.
 */
export function applyLineI18nNamesToPack(pack) {
  if (!Array.isArray(pack?.lines)) throw new Error("pack.lines is required for line i18n names");
  const appliedLineIds = [];
  const preservedLineIds = [];
  const unmappedLineIds = [];
  for (const line of pack.lines) {
    const entry = I18N_BY_LINE_ID.get(line.id);
    if (!entry) {
      unmappedLineIds.push(line.id);
      continue;
    }
    let changed = false;
    for (const [field, value] of [
      ["nameEn", entry.nameEn],
      ["nameJa", entry.nameJa],
      ["nameZhHans", entry.nameZhHans],
    ]) {
      const current = typeof line[field] === "string" ? line[field].trim() : "";
      if (current === "") {
        line[field] = value;
        changed = true;
      }
    }
    if (changed) {
      appliedLineIds.push(line.id);
    } else {
      preservedLineIds.push(line.id);
    }
  }
  return {
    appliedLineIds,
    preservedLineIds,
    unmappedLineIds,
    matchedCount: appliedLineIds.length + preservedLineIds.length,
    filledCount: appliedLineIds.length,
    totalCount: pack.lines.length,
  };
}

/**
 * SQLite 스키마 변경 없이 catalog_metadata에 실을 수 있는 결정론적 노선 다국어 사전을 생성한다.
 */
export function buildLineI18nCatalogMetadata(lines = LINE_I18N_NAMES) {
  const lineEntries = {};
  const sortedIds = [...new Set(lines.map((line) => line.id ?? line.lineId))]
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  for (const lineId of sortedIds) {
    const entry = I18N_BY_LINE_ID.get(lineId);
    if (!entry) {
      throw new Error(`cannot build line i18n metadata for unmapped lineId: ${lineId}`);
    }
    lineEntries[lineId] = {
      name_en: entry.nameEn,
      name_ja: entry.nameJa,
      name_zh_hans: entry.nameZhHans,
    };
  }
  return Object.freeze({
    schemaVersion: 1,
    lines: Object.freeze(lineEntries),
    serviceClasses: Object.freeze({
      SUBWAY: {
        name_en: SERVICE_CLASS_I18N_NAMES.SUBWAY.nameEn,
        name_ja: SERVICE_CLASS_I18N_NAMES.SUBWAY.nameJa,
        name_zh_hans: SERVICE_CLASS_I18N_NAMES.SUBWAY.nameZhHans,
      },
      ITX_CHEONGCHUN: {
        name_en: SERVICE_CLASS_I18N_NAMES.ITX_CHEONGCHUN.nameEn,
        name_ja: SERVICE_CLASS_I18N_NAMES.ITX_CHEONGCHUN.nameJa,
        name_zh_hans: SERVICE_CLASS_I18N_NAMES.ITX_CHEONGCHUN.nameZhHans,
      },
    }),
  });
}

function canonicalInstant(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === value;
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
