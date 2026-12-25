#!/usr/bin/env node
// 바탕층 `.vec`의 그리기 구성을 잰다(#1495). 기기 래스터 스레드가 매 프레임 다시
// 처리하는 것은 그리기 명령이므로 명령 종류별 수와, 최대 줌 한 화면에 걸리는 명령·
// 좌표 수(엔진이 화면 밖 명령을 건너뛴 뒤 남는 일)를 함께 낸다. 텍스트 변형의 글자는 기기 서체로
// 그려 영역을 모르므로 창 부하는 path 그리기만 세고, 텍스트 그리기는 명령 수로만 센다.
//
//   node tools/route-map/measure-basemap-vec.mjs <dir> [<dir-after>]
//
// 두 번째 디렉터리를 주면 같은 파일 이름끼리 전후를 나란히 적는다.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import { basemapVariant, parseBasemapVectorFileName } from "./basemap-variants.mjs";
import { commandBounds } from "./merge-basemap-vec-draws.mjs";
import { decodeVec } from "./vec-codec.mjs";

// 앱 최대 줌(mobile network_map_camera_policy.dart `_maxMapScale` 4.8, viewBox 1단위당
// 논리 픽셀)에서 기기 지도 영역(mobile #518 Galaxy A17 실측 1080×1420 px, 1080 px = 411 dp
// 기준 2.625배)이 덮는 viewBox 크기.
const MAX_MAP_SCALE = 4.8;
const DEVICE_PIXEL_RATIO = 1080 / 411;
export const MAX_ZOOM_VIEWPORT = Object.freeze({
  width: 1080 / DEVICE_PIXEL_RATIO / MAX_MAP_SCALE,
  height: 1420 / DEVICE_PIXEL_RATIO / MAX_MAP_SCALE,
});

// 최대 줌 화면 크기의 창을 반 화면씩 옮기며, 창에 걸리는 그리기 명령과 그 path 좌표 수의
// 최댓값을 센다. 각 도형이 겹치는 창 인덱스 직사각형 [ixStart..ixEnd] × [iyStart..iyEnd]를
// 2D 차분 배열(Int32Array/Float64Array)에 O(1)로 누적한 뒤 단일 2D 누적합 패스로 최댓값을
// 구해 O(nx·ny·D) 전체 스캔을 O(D + nx·ny)로 줄인다.
function maxZoomWindowLoad(doc, counters = null) {
  const { width, height } = MAX_ZOOM_VIEWPORT;
  if (!Number.isFinite(doc.width) || !Number.isFinite(doc.height) || doc.width <= 0 || doc.height <= 0) {
    return { draws: 0, points: 0 };
  }
  const stepX = width / 2;
  const stepY = height / 2;
  const xs = [];
  for (let x = 0; x < doc.width; x += stepX) xs.push(x);
  const ys = [];
  for (let y = 0; y < doc.height; y += stepY) ys.push(y);
  const nx = xs.length;
  const ny = ys.length;
  if (nx === 0 || ny === 0) return { draws: 0, points: 0 };

  const stride = nx + 1;
  const cellCount = (ny + 1) * stride;
  const drawsDiff = new Int32Array(cellCount);
  const pointsDiff = new Float64Array(cellCount);
  let unboundedDraws = 0;
  let unboundedPoints = 0;
  let drawUpdates = 0;

  for (let i = 0; i < doc.commands.length; i += 1) {
    const command = doc.commands[i];
    if (command.op !== "drawPath") continue;
    drawUpdates += 1;
    const points = doc.paths[command.pathId].points.length / 2;
    const bounds = commandBounds(doc, command);
    if (!bounds) {
      unboundedDraws += 1;
      unboundedPoints += points;
      continue;
    }
    const { minX, minY, maxX, maxY } = bounds;
    // rectsOverlap(bounds, { minX: x, minY: y, maxX: x + width, maxY: y + height }):
    //   x + width > minX  &&  x < maxX  &&  y + height > minY  &&  y < maxY
    let ixStart = Math.max(0, Math.min(nx, Math.floor((minX - width) / stepX)));
    while (ixStart > 0 && xs[ixStart - 1] + width > minX) ixStart -= 1;
    while (ixStart < nx && !(xs[ixStart] + width > minX)) ixStart += 1;

    let ixEnd = Math.max(-1, Math.min(nx - 1, Math.ceil(maxX / stepX)));
    while (ixEnd < nx - 1 && xs[ixEnd + 1] < maxX) ixEnd += 1;
    while (ixEnd >= 0 && !(xs[ixEnd] < maxX)) ixEnd -= 1;
    if (ixStart > ixEnd) continue;

    let iyStart = Math.max(0, Math.min(ny, Math.floor((minY - height) / stepY)));
    while (iyStart > 0 && ys[iyStart - 1] + height > minY) iyStart -= 1;
    while (iyStart < ny && !(ys[iyStart] + height > minY)) iyStart += 1;

    let iyEnd = Math.max(-1, Math.min(ny - 1, Math.ceil(maxY / stepY)));
    while (iyEnd < ny - 1 && ys[iyEnd + 1] < maxY) iyEnd += 1;
    while (iyEnd >= 0 && !(ys[iyEnd] < maxY)) iyEnd -= 1;
    if (iyStart > iyEnd) continue;

    const r0 = iyStart * stride;
    const r1 = (iyEnd + 1) * stride;
    const c0 = ixStart;
    const c1 = ixEnd + 1;
    drawsDiff[r0 + c0] += 1;
    drawsDiff[r0 + c1] -= 1;
    drawsDiff[r1 + c0] -= 1;
    drawsDiff[r1 + c1] += 1;

    pointsDiff[r0 + c0] += points;
    pointsDiff[r0 + c1] -= points;
    pointsDiff[r1 + c0] -= points;
    pointsDiff[r1 + c1] += points;
  }

  let worstDraws = 0;
  let worstPoints = 0;
  for (let iy = 0; iy < ny; iy += 1) {
    const rowOffset = iy * stride;
    const prevRowOffset = (iy - 1) * stride;
    let rowDraws = 0;
    let rowPoints = 0;
    for (let ix = 0; ix < nx; ix += 1) {
      rowDraws += drawsDiff[rowOffset + ix];
      rowPoints += pointsDiff[rowOffset + ix];
      const totalDraws = rowDraws + (iy > 0 ? drawsDiff[prevRowOffset + ix] : 0);
      const totalPoints = rowPoints + (iy > 0 ? pointsDiff[prevRowOffset + ix] : 0);
      drawsDiff[rowOffset + ix] = totalDraws;
      pointsDiff[rowOffset + ix] = totalPoints;
      const cellDraws = totalDraws + unboundedDraws;
      const cellPoints = totalPoints + unboundedPoints;
      if (cellDraws > worstDraws) worstDraws = cellDraws;
      if (cellPoints > worstPoints) worstPoints = cellPoints;
    }
  }
  if (counters) {
    counters.drawUpdates = (counters.drawUpdates ?? 0) + drawUpdates;
    counters.windowCells = (counters.windowCells ?? 0) + nx * ny;
  }
  return { draws: worstDraws, points: worstPoints };
}

/** `.vec` 한 개의 그리기 구성. */
export function measureVec(bytes, { counters = null } = {}) {
  const doc = decodeVec(bytes);
  const commands = {};
  let drawnPoints = 0;
  for (const command of doc.commands) {
    const key = command.op === "drawPath" && command.patternId !== null ? "drawPath(pattern)" : command.op;
    commands[key] = (commands[key] ?? 0) + 1;
    if (command.op === "drawPath") {
      drawnPoints += doc.paths[command.pathId].points.length / 2;
    }
  }
  const window = maxZoomWindowLoad(doc, counters);
  return {
    commands,
    paths: doc.paths.length,
    controlPoints: doc.paths.reduce((sum, { points }) => sum + points.length / 2, 0),
    // 전체 보기 한 프레임이 그리는 좌표 수. 같은 path를 두 번 그리면 두 번 센다.
    drawnPoints,
    bytes: bytes.byteLength,
    gzipBytes: gzipSync(bytes).byteLength,
    maxZoomWindowDraws: window.draws,
    maxZoomWindowPoints: window.points,
  };
}

function measureDirectory(dir) {
  return new Map(
    readdirSync(dir)
      .filter((name) => name.endsWith(".vec"))
      .sort(codepointCompare)
      .map((name) => [name, measureVec(new Uint8Array(readFileSync(path.join(dir, name))))]),
  );
}

function rowKeyOf(name) {
  const { variantId, regionId, lineId } = parseBasemapVectorFileName(name);
  if (lineId === null) return name;
  return `${regionId}${basemapVariant(variantId).fileSuffix} 강조 레이어 합`;
}

// 바탕은 파일마다 한 줄, 노선 강조 레이어는 변형·권역마다 합친 한 줄이다. 창 부하는 최댓값이다.
const SUMMED_COLUMNS = ["files", "drawPath", "drawText", "other", "paths", "controlPoints", "drawnPoints", "bytes", "gzipBytes"];
const MAXED_COLUMNS = ["maxZoomWindowDraws", "maxZoomWindowPoints"];

/** 파일 이름 → measureVec 결과를 표의 줄(바탕 파일, 변형·권역별 강조 레이어 합)로 묶는다. */
export function summarizeVecMeasures(measures) {
  const rows = new Map();
  for (const [name, measure] of measures) {
    const key = rowKeyOf(name);
    const drawPath = measure.commands.drawPath ?? 0;
    const drawText = measure.commands.drawText ?? 0;
    const values = {
      ...measure,
      files: 1,
      drawPath,
      drawText,
      other: Object.values(measure.commands).reduce((sum, count) => sum + count, 0) - drawPath - drawText,
    };
    const row = rows.get(key) ?? Object.fromEntries([...SUMMED_COLUMNS, ...MAXED_COLUMNS].map((column) => [column, 0]));
    for (const column of SUMMED_COLUMNS) row[column] += values[column];
    for (const column of MAXED_COLUMNS) row[column] = Math.max(row[column], values[column]);
    rows.set(key, row);
  }
  return rows;
}

export const BASEMAP_VEC_BUDGET_METRICS = Object.freeze([
  "bytes",
  "drawPath",
  "maxZoomWindowDraws",
  "maxZoomWindowPoints",
]);

/**
 * 배포 `.vec` 파일들의 실측값(`bytes`, `drawPath`, `maxZoomWindowDraws`, `maxZoomWindowPoints`)을
 * 0-여유 ratchet 예산(`basemap-vec-budget.json`)과 대조한다.
 * 초과(회귀)뿐 아니라 여유(실측 < 상한)도 실패로 드러내 예산을 실측값으로 잠근다.
 */
export function verifyBasemapVecBudget({ basemapDir, budget, measures = null }) {
  if (!budget || budget.schemaVersion !== 1 || budget.artifactKind !== "route-map-basemap-vec-budget"
    || !budget.files || typeof budget.files !== "object" || Array.isArray(budget.files)) {
    throw new Error("basemap-vec-budget schema is invalid");
  }
  const actualMeasures = measures ?? measureDirectory(basemapDir);
  const actualNames = [...actualMeasures.keys()].sort(codepointCompare);
  const budgetNames = Object.keys(budget.files).sort(codepointCompare);
  const violations = [];

  const actualSet = new Set(actualNames);
  const budgetSet = new Set(budgetNames);
  for (const name of actualNames) {
    if (!budgetSet.has(name)) violations.push(`${name}: missing from basemap-vec-budget.json`);
  }
  for (const name of budgetNames) {
    if (!actualSet.has(name)) violations.push(`${name}: budgeted .vec file does not exist`);
  }

  for (const name of actualNames) {
    const ceiling = budget.files[name];
    if (!ceiling) continue;
    const measured = actualMeasures.get(name);
    const values = {
      bytes: measured.bytes,
      drawPath: measured.commands.drawPath ?? 0,
      maxZoomWindowDraws: measured.maxZoomWindowDraws,
      maxZoomWindowPoints: measured.maxZoomWindowPoints,
    };
    for (const metric of BASEMAP_VEC_BUDGET_METRICS) {
      const expected = ceiling[metric];
      const actual = values[metric];
      if (!Number.isSafeInteger(expected) || expected < 0) {
        violations.push(`${name}.${metric}: invalid budget ceiling (${expected})`);
      } else if (actual > expected) {
        violations.push(`${name}.${metric}: exceeded budget (${actual} > ${expected})`);
      } else if (actual < expected) {
        violations.push(`${name}.${metric}: ratchet slack (${actual} < ${expected}); tighten basemap-vec-budget.json`);
      }
    }
  }
  return { ok: violations.length === 0, fileCount: actualNames.length, violations };
}

function main([beforeDir, afterDir]) {
  if (!beforeDir) throw new Error("사용법: measure-basemap-vec.mjs <dir> [<dir-after>]");
  const before = summarizeVecMeasures(measureDirectory(beforeDir));
  const after = afterDir ? summarizeVecMeasures(measureDirectory(afterDir)) : null;
  const columns = [...SUMMED_COLUMNS, ...MAXED_COLUMNS];
  process.stdout.write(`| 대상 | ${columns.join(" | ")} |\n|${"---|".repeat(columns.length + 1)}\n`);
  for (const [key, row] of before) {
    const cells = columns.map((column) => {
      const next = after?.get(key)?.[column];
      return next === undefined ? `${row[column]}` : `${row[column]} → ${next}`;
    });
    process.stdout.write(`| ${key} | ${cells.join(" | ")} |\n`);
  }
}

if (isMainModule(import.meta.url)) main(process.argv.slice(2));
