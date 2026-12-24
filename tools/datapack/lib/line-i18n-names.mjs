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

export function resolveLineEnglishName(lineId) {
  return SOURCE_BY_LINE_ID.get(lineId)?.nameEn ?? "";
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
