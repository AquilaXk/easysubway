#!/usr/bin/env node
// 하이브리드 바탕층(#2068) 컴파일 파이프라인.
//
// 5권역 오너 자작 노선도 SVG에서 현재 운행 노선 형상과 기존 역 심벌만 추출해
// vector_graphics 바이너리(.vec) 오프라인 바탕 자산을 만든다. 역명·인터랙션은
// 구조화 데이터 렌더러가 담당한다. 산출 .vec는
// 원본 SVG의 viewBox 좌표계(예: sma-v2 `0 0 2400 1800`)를 그대로 유지하므로,
// 앱은 designScale 곱셈 없이 카메라 변환만으로 인터랙션 좌표와 1:1 정렬한다.
//
// [결정성 확보] 재실행 시 동일 바이트가 나오도록 다음을 고정한다:
//   1) 입력 불변: svg-sources/*.svg 원본 파일은 수정하지 않는다. 필요한 노선층만
//      추출·정규화한 임시 사본을 만들어 컴파일한다. 원본은 그대로다.
//   2) 컴파일러 버전 고정: pubspec dev_dependencies의 vector_graphics_compiler를
//      `dart run`으로 호출한다(패키지 버전은 pubspec.lock에 잠긴다).
//   3) 재현 검증: `--verify` 플래그로 각 SVG를 2회 컴파일해 두 산출물의 sha256이
//      동일한지 확인한다(비결정적 출력 조기 감지). 검증은 별도 임시 파일에 쓰고
//      비교 후 정리한다 — 커밋 산출물은 1회 컴파일 결과다.
//
// 원본 CSS의 비표준 font-weight도 컴파일러가 파싱할 수 있도록 표준 100 배수로
// 정규화한다. 환승 캡슐 내부 노선 표기는 유지하고 역명·제목·범례는 제외한다.
//
// 라벨을 담는 방식이 다른 두 변형(basemap-variants.mjs: 윤곽선·텍스트)을 같은 정규화와 같은
// 노선 강조 레이어 분할에서 함께 굽는다(#1495). 텍스트 변형은 윤곽선 단계만 거치지 않는다.
//
// 사용법(apps/mobile pubspec 컨텍스트가 필요하므로 컴파일은 apps/mobile cwd에서 실행):
//   node tools/route-map/compile-basemap-vec.mjs           # 5권역 두 변형 컴파일 + sha256 출력
//   node tools/route-map/compile-basemap-vec.mjs --verify  # 2회 컴파일 sha256 동일 검증
//
// build-datapack.mjs의 결정적 빌드 관례(canonicalJson·sha256 산출)와 톤을 맞춘다.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { BASEMAP_VARIANTS, basemapVariant, basemapVectorFileName, TEXT_VARIANT_ID } from "./basemap-variants.mjs";

import { mergeBasemapDraws } from "./merge-basemap-vec-draws.mjs";
import { REGION_CONFIGS } from "./sma-region-configs.mjs";
import { decodeVec, encodeVec } from "./vec-codec.mjs";
import {
  buildBasemapLineOverlays,
  buildLineOverlayIndex,
  LINE_OVERLAY_INDEX_FILE,
  requireSha256,
} from "./lib/basemap-line-overlays.mjs";
import {
  applyStylesheet,
  expandNonScalingStroke,
  parseCssSelector,
  parseStylesheet,
  resolveMediaBlocks,
} from "./lib/svg-css-cascade.mjs";
import {
  decomposePaintOrder,
  PAINT_ORDER_STROKE_COPY_ATTR,
  PAINT_ORDER_STROKE_COPY_ID_SUFFIX,
  resolvePaintOrderSequence,
  stripHiddenElements,
} from "./lib/svg-hidden-paint-order.mjs";
import {
  collectServiceMarks,
  DECOR_SERVICE_MARK_SAMPLE_IDS,
  decorLayerBoundsOf,
  EXCLUDED_DECOR_LAYER_ID_SET,
  extractMapSvg,
  extractOwnerLabels,
  extractRailTransferChipObstacles,
  extractServiceTagObstacles,
  markLineTerminalBadgeEntries,
  resolveStationNameLabelLayerId,
} from "./lib/svg-labels-obstacles.mjs";
import {
  baselineShiftRatio,
  completePartialTextPositions,
  expandDominantBaseline,
  flattenTextScale,
  matchFontWeight,
  readOpenTypeMetrics,
  resolveFontWeights,
  resolveFontWeightValue,
  resolveGlyphCoordinateLists,
  TEXT_FONT_FILE,
  TEXT_FONT_METRICS,
  TEXT_FONT_SHA256,
  unrepresentableTextDeclarations,
  VEC_UNCARRIED_TEXT_PROPERTIES,
} from "./lib/svg-text-layout.mjs";
import {
  applyMatrix,
  composeMatrix,
  decomposeUniformScale,
  invertMatrix,
  matchingGroupEnd,
  parseSvgNumbers,
  parseTransformChain,
  SVG_NUMBER_TOKEN_RE,
} from "./lib/svg-transform-geometry.mjs";

export {
  applyMatrix,
  applyStylesheet,
  baselineShiftRatio,
  buildBasemapLineOverlays,
  buildLineOverlayIndex,
  collectServiceMarks,
  completePartialTextPositions,
  composeMatrix,
  DECOR_SERVICE_MARK_SAMPLE_IDS,
  decomposePaintOrder,
  decomposeUniformScale,
  decorLayerBoundsOf,
  EXCLUDED_DECOR_LAYER_ID_SET,
  expandDominantBaseline,
  extractOwnerLabels,
  extractRailTransferChipObstacles,
  extractServiceTagObstacles,
  flattenTextScale,
  invertMatrix,
  LINE_OVERLAY_INDEX_FILE,
  markLineTerminalBadgeEntries,
  matchFontWeight,
  matchingGroupEnd,
  PAINT_ORDER_STROKE_COPY_ATTR,
  PAINT_ORDER_STROKE_COPY_ID_SUFFIX,
  parseCssSelector,
  parseStylesheet,
  parseSvgNumbers,
  parseTransformChain,
  readOpenTypeMetrics,
  resolveFontWeightValue,
  resolveGlyphCoordinateLists,
  resolveMediaBlocks,
  resolvePaintOrderSequence,
  resolveStationNameLabelLayerId,
  stripHiddenElements,
  SVG_NUMBER_TOKEN_RE,
  TEXT_FONT_FILE,
  TEXT_FONT_METRICS,
  TEXT_FONT_SHA256,
  unrepresentableTextDeclarations,
  VEC_UNCARRIED_TEXT_PROPERTIES,
};

const root = path.resolve(import.meta.dirname, "../..");
const svgSourceDir = path.join(
  root,
  "tools/route-map/route-map-defs/svg-sources",
);
const mobileDir = path.join(root, "apps/mobile");
const outDir = path.join(
  mobileDir,
  "assets/datapacks/metro_map_pack/basemap",
);
const dartBin = process.env.DART_BIN ?? "dart";
const compilerVersion = "1.3.4";
// 컴파일러의 clip 최적화(vector_graphics_compiler 1.3.0 clipping_optimizer.dart)는 clip
// 안 채우기 path를 path_ops로 clip과 교차시켜 다시 쓰지만, 선(stroke)이 섞인 clip은 지우지
// 못해 런타임 clip도 그대로 남는다. 다시 쓴 채우기는 같은 요소의 선과 path를 함께 쓰지
// 못해 따로 적힌다. 끄면 그리기 수는 같고 대전·광주 .vec 좌표가 44% 준다(#1495 실측).
// 여기 적은 compiler 1.3.0은 clip 최적화 동작을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
const compilerFlags = ["--no-optimize-clips"];
// 바탕층 컴파일 파이프라인의 산출 의미 개정 번호(#2068 리뷰 M2, 2026-07-26).
// compiler.version(=pubspec.lock에 잠긴 vector_graphics_compiler 패키지 버전)과
// 분리해, "무엇을 굽는가"가 바뀔 때만 올린다.
//   1 — 노선 형상 + 역 심벌만 굽던 시기(라벨은 앱 솔버가 그림)
//   2 — 지도 본문 레이어 전수(역명 라벨·표장·중간표기·노선번호 배지 포함)를 굽고
//       캔버스 장식은 명시 계약으로 제외(오너 결정 "글자도 복붙"·"장식 제거")
//   3 — 바탕은 그대로 두고 노선별 강조 레이어(.vec)와 노선 id 색인을 함께 굽는다(#1484)
//   4 — 라벨을 참조 서체의 글리프 윤곽선으로 굽는다(#1488). `.vec`에 텍스트 draw가 없다.
//   5 — 같은 그림을 더 적은 그리기 명령으로 낸다(#1495). 불투명도 0 요소를 지우고, clip
//       최적화를 끄고, 컴파일 뒤 같은 paint 그리기를 합친다(merge-basemap-vec-draws.mjs).
//   6 — 묶음 상한이나 겹침 때문에 한 단위가 되지 못하는 여러 줄 라벨을 줄 열로 잘라, 줄마다
//       테두리와 글자가 path 하나를 나눠 쓴다.
//   7 — 같은 입력에서 라벨을 윤곽선으로 구운 변형과 텍스트 그리기로 둔 변형을 함께 굽는다(#1495).
//       색인은 변형마다 바탕·강조 레이어 파일과 sha256을 싣는다(schemaVersion 2).
//   8 — 텍스트 변형은 그리기를 합치지 않는다(basemap-variants.mjs mergeDraws, 측정 기록은 그 머리
//       주석). 불투명도 0 요소와 넓이 없는 채우기는 두 변형 모두 덜어낸다.
const basemapPipelineRevision = 8;
const buildManifestPath = path.join(
  root,
  "tools/route-map/basemap-build-manifest.json",
);

// manifest maps[].id → 원본 SVG 파일명. .vec 파일명은 manifest id를 따른다.
const regions = [
  { id: "seoul", svg: "easy-subway-sma-v4.svg" },
  { id: "busan", svg: "easy-subway-busan-v3.svg" },
  { id: "daegu", svg: "easy-subway-daegu-v3.svg" },
  { id: "daejeon", svg: "easy-subway-daejeon-v3.svg" },
  { id: "gwangju", svg: "easy-subway-gwangju-v3.svg" },
];

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function sha256Value(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function normalizeSvgForCompile(svgText) {
  // ① `<style>` 캐스케이드를 요소 선언으로 전개(컴파일러가 <style>을 못 읽는다).
  //    이후 모든 단계가 "요소에 선언된 값"만 보면 되도록 가장 먼저 둔다.
  const styled = applyStylesheet(extractMapSvg(svgText));
  // ② 오너가 숨긴 요소 제거(class가 준 display:none도 ①이 펼친 뒤라야 잡힌다).
  const visible = stripHiddenElements(styled);
  // ③ font-weight를 참조 페이스 굵기로 확정(컴파일러가 100배수만 받는다).
  const weighted = resolveFontWeights(visible);
  // ④ per-glyph 좌표 리스트를 단일 값으로 해소(동치가 아니면 fail-closed).
  const coordinated = resolveGlyphCoordinateLists(weighted);
  // ⑤ vector-effect:non-scaling-stroke를 stroke-width로 동치 전개.
  const strokes = expandNonScalingStroke(coordinated);
  // ⑥ dominant-baseline을 명시적 y로 전개(런타임은 alphabetic baseline만 그린다).
  const baselined = expandDominantBaseline(strokes);
  // ⑥ 조상 transform의 균일 스케일을 좌표·font-size·stroke-width로 흡수하고
  //    요소 transform에는 평행이동·회전만 남긴다(컴파일러의 fontSize 미변환
  //    동작 자체를 무력화한다).
  const flattened = flattenTextScale(baselined);
  // ⑦ 텍스트 위치 완결화는 ⑤·⑥이 `<text>` 좌표를 최종값으로 옮긴 **뒤**라야
  //    한다 — 그 값에서 파생한 tspan y가 부모와 같은 기준선을 갖는다. 동시에
  //    paint-order 분해보다는 **앞**이다(분해가 복제하는 마크업이 이미 완결된
  //    위치 선언을 담고 있어야 두 사본이 동일하다).
  const positioned = completePartialTextPositions(flattened);
  // ⑧ paint-order 분해는 마지막 — 앞선 전개를 모두 마친 마크업을 복제해야 두
  //    사본이 paint 선언을 제외하고 완전히 동일해진다.
  return decomposePaintOrder(positioned);
}

// vector_graphics_compiler를 apps/mobile 컨텍스트에서 실행한다. `--packages`가
// 자동 해석되도록 cwd를 apps/mobile로 둔다. 경로는 전부 절대경로로 넘긴다.
// 윤곽선까지 구운 컴파일 입력([jobs]: { fileName, compileInputSvg }[])을 임시 SVG로 써서
// 한 번에 굽는다(원본 불변). 컴파일러의 --input-dir 모드는 한 프로세스 안에서
// isolate로 나눠 구워, 파일마다 dart를 다시 띄우는 비용(1회 약 0.27초)을 한 번으로
// 줄인다. 산출 바이트는 파일 단위(-i/-o) 모드와 같다(#1484 실측 36/36 sha256 동일).
export function compileAll(jobs, outputDir, workDir) {
  const inputDir = path.join(workDir, "svg");
  const compiledDir = path.join(workDir, "vec");
  mkdirSync(inputDir, { recursive: true });
  for (const { fileName, compileInputSvg } of jobs) {
    writeFileSync(path.join(inputDir, `${path.basename(fileName, ".vec")}.svg`), compileInputSvg);
  }
  execFileSync(dartBin, [
    "run",
    "vector_graphics_compiler",
    ...compilerFlags,
    "--input-dir",
    inputDir,
    "--out-dir",
    compiledDir,
  ], { cwd: mobileDir, stdio: ["ignore", "inherit", "inherit"] });
  mkdirSync(outputDir, { recursive: true });
  for (const { fileName } of jobs) {
    renameSync(
      path.join(compiledDir, `${path.basename(fileName, ".vec")}.svg.vec`),
      path.join(outputDir, fileName),
    );
  }
}

/** 변형 등록부의 mergeDraws에 따라 한 변형의 바탕과 강조 레이어를 정리한다(합치기는 윤곽선 변형만). */
export function mergeVariantDraws(variantId, base, layers) {
  return mergeBasemapDraws(base, layers, { mergeDraws: basemapVariant(variantId).mergeDraws });
}

// 변형·권역마다 바탕과 노선 강조 레이어를 함께 읽어 그리기를 정리하고 같은 자리에 다시 쓴다.
// 레이어는 같은 변형 바탕의 부분 수열로 남는다. 반환은 fileName → 최종 .vec sha256.
export function mergeRegionDraws(jobs, dir) {
  const digests = new Map();
  const read = (fileName) => decodeVec(new Uint8Array(readFileSync(path.join(dir, fileName))));
  const write = (fileName, doc) => {
    const bytes = encodeVec(doc);
    writeFileSync(path.join(dir, fileName), bytes);
    digests.set(fileName, sha256Value(bytes));
  };
  const groups = Map.groupBy(jobs, ({ variantId, regionId }) => `${variantId}/${regionId}`);
  for (const group of groups.values()) {
    const [base, ...layers] = group;
    const merged = mergeVariantDraws(
      base.variantId,
      read(base.fileName),
      layers.map(({ fileName }) => ({ name: fileName, doc: read(fileName) })),
    );
    write(base.fileName, merged.base);
    for (const { name, doc } of merged.layers) write(name, doc);
  }
  return digests;
}

function relativeToRoot(file) {
  return path.relative(root, file).replaceAll(path.sep, "/");
}

function readViewBox(sourceText, svgName) {
  const viewBox = sourceText
    .match(/\bviewBox="([^"]+)"/)?.[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (viewBox?.length !== 4 || viewBox.some((value) => !Number.isFinite(value))) {
    throw new Error(`${svgName}: 유효한 viewBox를 찾지 못했습니다.`);
  }
  return viewBox;
}

// 한 권역의 컴파일 입력·sidecar 재료를 만든다(컴파일 전 단계, 파일 쓰기 없음).
function prepareRegion(region) {
  const inputSvg = path.join(svgSourceDir, region.svg);
  const sourceSvg = readFileSync(inputSvg);
  const sourceText = sourceSvg.toString("utf8");
  const normalizedSvg = normalizeSvgForCompile(sourceText);
  return {
    region,
    inputSvg,
    sourceSvg,
    normalizedSvg,
    viewBox: readViewBox(sourceText, region.svg),
    ownerLabels: markLineTerminalBadgeEntries(
      extractOwnerLabels(sourceText, region.id),
      sourceText,
    ),
    // 부산·대구형(service-tag) + 대전·광주형(rail chip) 표장 장애물을 합쳐
    // 단일 회피 목록으로 낸다 — 앱·게이트는 origin 구분 없이 rect로 소비한다.
    serviceTagObstacles: [
      ...extractServiceTagObstacles(sourceText),
      ...extractRailTransferChipObstacles(sourceText),
    ],
    // 루트에 직접 놓인 고속철 로고 표장(수도권·부산 등)은 위 layer 인식기 밖이라
    // collectServiceMarks의 최종 root bbox로 따로 낸다. 큰 글자 지도 라벨이
    // 표장 위에 겹치지 않도록 앱 라벨 오버레이가 장애물로 소비한다.
    logoObstacles: collectServiceMarks(sourceText)
      .filter((mark) => mark.bounds)
      .map(({ bounds }) => ({
        x: (bounds.minX + bounds.maxX) / 2,
        y: (bounds.minY + bounds.maxY) / 2,
        halfWidth: (bounds.maxX - bounds.minX) / 2,
        halfHeight: (bounds.maxY - bounds.minY) / 2,
      })),
    lineOverlays: buildBasemapLineOverlays(normalizedSvg, REGION_CONFIGS[region.id]),
  };
}

function assertDistinctFileNames(jobs) {
  const seen = new Set();
  for (const { fileName } of jobs) {
    if (seen.has(fileName)) throw new Error(`${fileName}: 두 컴파일 작업이 같은 파일 이름을 씁니다.`);
    seen.add(fileName);
  }
}

/**
 * 변형마다 권역 바탕과 노선 강조 레이어의 컴파일 작업. [prepared]는 prepareRegion 결과다.
 * 반환은 변형·권역 순으로 바탕이 먼저 오는 `{ variantId, regionId, lineId, fileName,
 * compileInputSvg }[]`이다. 두 변형은 같은 정규화 입력과 강조 레이어 분할에서 라벨 단계만 다르다.
 */
export function basemapCompileJobs(prepared, outlineBasemapText) {
  const jobs = BASEMAP_VARIANTS.flatMap((variant) =>
    prepared.flatMap(({ region, normalizedSvg, lineOverlays }) =>
      [{ lineId: null, svg: normalizedSvg }, ...lineOverlays].map(({ lineId, svg }) => ({
        variantId: variant.id,
        regionId: region.id,
        lineId,
        fileName: basemapVectorFileName(variant.id, region.id, lineId),
        compileInputSvg: variant.compileInput(svg, outlineBasemapText),
      })),
    ),
  );
  assertDistinctFileNames(jobs);
  return jobs;
}

// 텍스트 변형에서 .vec가 담지 못하는 선언은 조용히 사라지지 않고 산출 로그에 드러낸다(#2593 리뷰).
function logUnrepresentableText(regionId, normalizedSvg) {
  const unrepresentable = unrepresentableTextDeclarations(normalizedSvg);
  if (unrepresentable.size === 0) return;
  process.stdout.write(
    `${basemapVectorFileName(TEXT_VARIANT_ID, regionId)}  .vec 형식이 담지 못하는 텍스트 선언: ` +
      `${[...unrepresentable]
        .sort((a, b) => b[1] - a[1])
        .map(([key, count]) => `${key} ×${count}`)
        .join(", ")}\n`,
  );
}

// manifest maps[].variants의 한 변형. 파일 이름은 compileAll이 쓴 이름 그대로다.
export function variantManifestEntry(variantId, region, lineOverlays, compileInputSha256, digests) {
  const entryOf = (lineId) => {
    const fileName = basemapVectorFileName(variantId, region.id, lineId);
    return {
      compiledVector: relativeToRoot(path.join(outDir, fileName)),
      compileInputSvgSha256: requireSha256(compileInputSha256, fileName, "컴파일 입력"),
      compiledVectorSha256: requireSha256(digests, fileName, "컴파일 산출"),
    };
  };
  return {
    ...entryOf(null),
    lineOverlays: lineOverlays.map(({ lineId }) => ({ lineId, ...entryOf(lineId) })),
  };
}

const labelsSidecarPath = path.join(outDir, "labels.json");
const lineOverlaysSidecarPath = path.join(outDir, LINE_OVERLAY_INDEX_FILE);

async function main() {
  const verify = process.argv.slice(2).includes("--verify");
  mkdirSync(outDir, { recursive: true });

  // 정규화 임시 SVG·재현검증 산출물은 커밋 대상 밖(.tmp)에 둔다.
  const tmpDir = path.join(outDir, ".tmp");
  const prepared = regions.map(prepareRegion);
  // 윤곽선 단계는 HarfBuzz WASM과 참조 페이스를 올리므로 굽는 실행에서만 불러온다.
  const { outlineBasemapText } = await import("./outline-basemap-text.mjs");
  const jobs = basemapCompileJobs(prepared, outlineBasemapText);
  const compileInputSha256 = new Map(
    jobs.map(({ fileName, compileInputSvg }) => [fileName, sha256Value(compileInputSvg)]),
  );
  let digests;
  let mismatched = [];
  try {
    compileAll(jobs, outDir, path.join(tmpDir, "compile"));
    digests = mergeRegionDraws(jobs, outDir);
    if (verify) {
      const verifyDir = path.join(tmpDir, "verify");
      compileAll(jobs, verifyDir, path.join(tmpDir, "verify-work"));
      const second = mergeRegionDraws(jobs, verifyDir);
      mismatched = jobs
        .map(({ fileName }) => fileName)
        .filter((fileName) => second.get(fileName) !== digests.get(fileName));
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
  if (verify) {
    if (mismatched.length > 0) {
      process.stderr.write(
        `컴파일 산출이 비결정적입니다(2회 sha256 불일치: ${mismatched.join(", ")}). 실패로 종료합니다.\n`,
      );
      process.exit(1);
    }
    process.stdout.write(`재현검증 통과: ${jobs.length}개 .vec 2회 컴파일 sha256 동일.\n`);
  }

  const buildMaps = prepared.map(
    ({ region, inputSvg, sourceSvg, normalizedSvg, viewBox, ownerLabels, lineOverlays }) => {
      const outputDisplaySvg = path.join(outDir, `${region.id}.svg`);
      copyFileSync(inputSvg, outputDisplaySvg);
      for (const { id: variantId } of BASEMAP_VARIANTS) {
        const fileName = basemapVectorFileName(variantId, region.id);
        process.stdout.write(
          `${fileName}  sha256=${digests.get(fileName)}  ownerLabels=${ownerLabels.length}  ` +
            `노선 강조 레이어 ${lineOverlays.length}개\n`,
        );
      }
      logUnrepresentableText(region.id, normalizedSvg);
      return {
        id: region.id,
        source: relativeToRoot(inputSvg),
        displaySvg: relativeToRoot(outputDisplaySvg),
        sourceSvgSha256: sha256Value(sourceSvg),
        displaySvgSha256: sha256(outputDisplaySvg),
        normalizedSvgSha256: sha256Value(normalizedSvg),
        viewBox,
        ownerLabelCount: ownerLabels.length,
        lineOverlays: lineOverlays.map(({ lineId, svgLineSlug, svg }) => ({
          lineId,
          svgLineSlug,
          normalizedSvgSha256: sha256Value(svg),
        })),
        variants: Object.fromEntries(
          BASEMAP_VARIANTS.map(({ id: variantId }) => [
            variantId,
            variantManifestEntry(variantId, region, lineOverlays, compileInputSha256, digests),
          ]),
        ),
      };
    },
  );
  const labelsByRegion = Object.fromEntries(
    prepared.map(({ region, ownerLabels }) => [region.id, ownerLabels]),
  );
  const serviceTagObstaclesByRegion = Object.fromEntries(
    prepared.map(({ region, serviceTagObstacles }) => [region.id, serviceTagObstacles]),
  );
  const logoObstaclesByRegion = Object.fromEntries(
    prepared.map(({ region, logoObstacles }) => [region.id, logoObstacles]),
  );
  const lineOverlayRegions = prepared.map(({ region, lineOverlays }) => ({
    id: region.id,
    overlays: lineOverlays,
  }));

  // 오너 라벨 sidecar(#2068 6차): basemap 모드가 자동 솔버 대신 참조하는 SVG
  // 실측 앵커. 5권역 결합 단일 파일 — metro_map_pack/basemap/ 디렉터리는
  // pubspec.yaml에 통째로 등록돼 있어 추가 자산 등록이 필요 없다.
  const labelsSidecarJson = `${JSON.stringify(
    {
      schemaVersion: 1,
      artifactKind: "route-map-basemap-owner-labels",
      regions: labelsByRegion,
      // #2068 마감 라운드 item 3: KTX·SRT·AIR 표장 장애물(라벨 회피용) —
      // 추가 필드라 기존 파서(regions만 읽음)와 하위호환.
      serviceTagObstacles: serviceTagObstaclesByRegion,
      logoObstacles: logoObstaclesByRegion,
    },
    null,
    2,
  )}\n`;
  writeFileSync(labelsSidecarPath, labelsSidecarJson);
  const labelsSidecarSha256 = sha256Value(labelsSidecarJson);
  process.stdout.write(
    `labels.json  sha256=${labelsSidecarSha256}  regions=${Object.keys(labelsByRegion).length}\n`,
  );

  const lineOverlaysJson = buildLineOverlayIndex(lineOverlayRegions, digests);
  writeFileSync(lineOverlaysSidecarPath, lineOverlaysJson);
  const lineOverlaysSidecarSha256 = sha256Value(lineOverlaysJson);
  process.stdout.write(
    `${LINE_OVERLAY_INDEX_FILE}  sha256=${lineOverlaysSidecarSha256}\n`,
  );

  writeFileSync(
    buildManifestPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        artifactKind: "route-map-basemap-build-manifest",
        compiler: {
          package: "vector_graphics_compiler",
          version: compilerVersion,
          flags: compilerFlags,
        },
        // #2068 리뷰 M2(2026-07-26): compiler.version은 pubspec.lock에 잠긴
        // **패키지 버전 그대로**를 적는 필드다(현재 1.3.4). 컴파일 의미가 바뀌었다고
        // 이 값을 올리면 패키지 버전에 대한 거짓말이 되므로 올리지 않고, 산출 의미의
        // 개정은 아래 pipelineRevision으로 따로 기록한다.
        pipelineRevision: basemapPipelineRevision,
        content: {
          // #2068 SVG 충실도(2026-07-26): 실태 갱신. 이제 노선·역 심벌만이 아니라
          // 오너 SVG의 **지도 본문 레이어 전수**(MAP_BODY_LAYER_IDS)를 굽는다.
          svgLayer: "owner-svg-map-body-layers",
          stationSymbols: "owner-svg",
          // 앱의 오너 앵커 고정 배치도 솔버 폴백도 바탕층 모드에서 실행되지 않는다
          // — 역명 글자는 .vec에 들어 있다(오너 결정 "글자도 복붙"). 변형마다 담는 방식이 다르다.
          // 윤곽선 변형은 참조 서체 윤곽선(#1488 기기 서체 무관), 텍스트 변형은 텍스트 그리기다(#1495).
          labels: Object.fromEntries(BASEMAP_VARIANTS.map(({ id, labels }) => [id, labels])),
          // 캔버스 장식(헤더·범례·상단 설명 박스·카드 배경·규격 견본)은 반입 금지
          // (EXCLUDED_DECOR_LAYERS 명시 계약 + 분류 완전성 게이트).
          decoration: "excluded",
          interaction: "route_map_positions",
          // 앱은 바탕을 흐리게 그리고 고른 노선 레이어를 위에 그린다(#1484).
          lineOverlays: "per-line-vec-over-faded-basemap",
        },
        ownerLabelsSidecar: {
          path: relativeToRoot(labelsSidecarPath),
          sha256: labelsSidecarSha256,
        },
        lineOverlaysSidecar: {
          path: relativeToRoot(lineOverlaysSidecarPath),
          sha256: lineOverlaysSidecarSha256,
        },
        maps: buildMaps,
      },
      null,
      2,
    )}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error.stack ?? error}\n`);
    process.exitCode = 1;
  }
}
