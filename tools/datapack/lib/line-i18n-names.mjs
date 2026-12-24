// 노선 영어명 원천은 기존 공식 노선도 수집·materialize 정의가 보유한
// lineNameEn / nameEn 값이다. 별도 번역·추정 없이 그 값을 그대로 옮기고,
// 원천에 영어명이 없는 노선은 빈 값으로 둔다.
import { listCapitalWideRailRouteMapPositionLines } from "../collect-kric-capital-wide-rail-route-map-positions.mjs";
import { listCapitalLightRailRouteMapPositionLines } from "../collect-kric-capital-light-rail-route-map-positions.mjs";
import { SEOUL_ROUTE_MAP_LINE_DEFINITIONS } from "../materialize-seoul-route-map-positions.mjs";
import { SEOUL9_LINE_DEFINITION } from "../materialize-seoul9-route-map-positions.mjs";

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
