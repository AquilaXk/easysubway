// SVG 래퍼·표장·장애물(obstacle)·오너 라벨 추출.

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  buildSvgTree,
  firstAttr,
  roundCoord,
} from "../basemap-svg-core.mjs";
import {
  BUSAN,
  DAEGU,
  DAEJEON,
  GWANGJU,
  SEOUL,
} from "../sma-region-configs.mjs";
import {
  ancestorMatrixOf,
  ancestorTransformValue,
  applyMatrix,
  collectShapeBoundsRecursive,
  composeMatrix,
  composeTransformValues,
  firstCoordinateToken,
  isServiceMarkOpenTag,
  matchingGroupEnd,
  nodeAttr,
  nodeBounds,
  parseTransformChain,
  parseTranslate,
  scaleFromMapTransform,
} from "./svg-transform-geometry.mjs";
import { extractStyleContents } from "./svg-css-cascade.mjs";
import { isHiddenNode } from "./svg-hidden-paint-order.mjs";

// 지도 본문을 통째로 감싸는 래퍼 레이어 id(바깥 → 안 순서). 권역마다 이름이
// 다르지만 성격은 같다 — 그 안의 모든 좌표가 래퍼 transform을 거쳐 최종 root
// 좌표가 되므로, 컴파일(.vec)·오너 라벨 sidecar·표장 obstacle이 전부 같은
// 변환을 흡수해야 팩 좌표(route_map_positions)와 한 좌표계에 놓인다.
//   - main-map-scaled-layer      : seoul(translate + scale(0.455))
//   - map-content-positioned-layer: daejeon v3(translate(0 88) — 오너가 상단
//     안내 영역과의 겹침을 피하려고 본문을 88px 내렸다. #2068 실측)
// 두 래퍼가 한 SVG에 함께 오면 SVG transform 합성 규칙과 같은 순서로 이어
// 붙인다(현행 5권역 소스에는 각각 하나씩만 존재).
const MAP_WRAPPER_LAYER_IDS = [
  "main-map-scaled-layer",
  "map-content-positioned-layer",
];
const MAP_WRAPPER_TRANSFORM_PATTERNS = Object.freeze(
  MAP_WRAPPER_LAYER_IDS.map(
    (layerId) =>
      new RegExp(
        `<g\\b(?=[^>]*\\bid="${layerId}")(?=[^>]*\\btransform="([^"]+)")[^>]*>`,
      ),
  ),
);

function mapWrapperTransform(svgText) {
  const parts = [];
  for (const pattern of MAP_WRAPPER_TRANSFORM_PATTERNS) {
    const transform = svgText.match(pattern)?.[1];
    if (transform) parts.push(transform);
  }
  return parts.length ? parts.join(" ") : undefined;
}

// ── 지도 본문 / 캔버스 장식 분류 계약(#2068 오너 결정 2026-07-26) ─────────────
//
// 오너 판정: "버그 전부 SVG를 그대로 가져다 쓰지 않아서 발생". 바탕층(.vec)은
// 오너 SVG의 **지도 본문 요소 전수**(노선·심벌·배지·표장·역명 라벨)를 그대로
// 굽는다. 반대로 캔버스 장식(제목·헤더·범례·상단 설명 박스·카드 배경/테두리)은
// 앱이 자체 UI로 그리므로 반입하지 않는다(오너 추가 지시 2026-07-26).
//
// 두 목록을 **명시 계약**으로 선언한다 — 화이트리스트에 "없어서" 조용히 빠지는
// 구조를 금지한다. 새 레이어가 오너 SVG에 생기면 세 목록 어디에도 없어서
// classifyLayerId가 "unclassified"를 내고 분류 완전성 게이트
// (compile-basemap-vec.test.mjs)가 실패한다 — 사람이 본문/장식/구조 래퍼를
// 판정해 등재해야 한다. 반대 방향(장식이 조용히 반입되는 것)도 같은 게이트가
// 컴파일 산출 안에 장식 id가 없음을 확인해 막는다.

// 역명 라벨 레이어 자리표시자 — 실제 id가 권역마다 달라(아래
// resolveStationNameLabelLayerId) 런타임에 해석한다. 반입 순서(z-순서)에서의
// 위치만 이 상수로 고정한다.
const LABEL_LAYER_PLACEHOLDER_ID = "@station-name-labels-layer";

// 지도 본문 레이어 — 아래 순서대로 이어붙여 컴파일한다(= 렌더 z-순서, 오너 SVG
// 문서 순서와 동일). 미보유 권역은 extractGroup이 빈 문자열을 내 영향이 없다.
const MAP_BODY_LAYER_IDS = [
  "transfer-station-shell-underlay-layer",
  "route-lines-layer",
  // #2408 수도권: 오너가 직접 제작한 종점 노선 심볼 연결 연장선. route-lines-layer
  // 직후(오너 SVG 문서 순서)에 이어 노선 형상과 같은 하단 층위로 렌더한다.
  "terminal-route-extensions-layer",
  "route-endpoint-markers-layer",
  "terminal-station-symbols-layer",
  "station-symbols-layer",
  "transfer-station-symbols-layer",
  // #2068 SVG 충실도(2026-07-26): 수도권 노선 중간 표기(route-midline-markers-v2).
  // 지도 본문 심벌인데도 allow-list에 없어 조용히 누락돼 있었다 — 오너 도식에는
  // 있고 앱에는 없던 차이. 오너 문서 순서대로 환승 심벌 위·종점 배지 아래에 둔다.
  "route-midline-markers-layer",
  // #2408 수도권: 오너 직접 제작 종점 노선 심볼(캡슐 배지). 각 칩 그룹의 축정렬
  // 스케일은 foldTerminalChipScale이 선보정한다.
  "terminal-route-badges-layer",
  // #2068 종점 호선 마크(원+숫자/캡슐) — 대구 전용. 수도권은 #2408에서 이 레이어를
  // 걷어내고 terminal-route-badges-layer(오너 칩)로 대체했다(상호배타).
  "line-terminal-badges-layer",
  // #2068 KTX·SRT·공항 표장: service-tag(inline-svg-paths 벡터 로고) 레이어.
  "service-tags-layer",
  // #2068 대전·광주 v1 형식의 rail chip 레이어(v3 재제작본에서는 비었거나 없음).
  "rail-transfer-layer",
  // #2068 SVG 충실도(2026-07-26, 오너 결정): **역명 라벨도 바탕층에 그대로 굽는다.**
  // "글자도 복붙" — 화면이 SVG와 픽셀 동일해야 한다. 이 레이어는 권역마다 id가
  // 달라(id 또는 class=label-layer) resolveStationNameLabelLayerId가 해석한다.
  // 대전·광주의 KTX·SRT 표장(rail-service-marks)이 이 레이어 안에 있어 함께 반입된다.
  LABEL_LAYER_PLACEHOLDER_ID,
  // #2068 대전: 지도 본문 위 노선 번호 배지(map-line-number-badge). 오너 문서
  // 순서상 역명 라벨 다음(최상단)이다.
  "route-number-badges-layer",
];

// 좌표계를 옮기기만 하는 구조 래퍼 — 그 자체는 본문도 장식도 아니고, 자식이
// 각각 분류된다. compiled-map-coordinate-layer(mapWrapperTransform)가 이 변환을
// 흡수한다.
const STRUCTURAL_WRAPPER_LAYER_IDS = [
  "map-card-clipped-content-layer",
  "main-map-scaled-layer",
  "map-content-positioned-layer",
  "subway-map-all-current-lines-layer",
];

// 캔버스 장식 — 바탕층에 절대 반입하지 않는다(오너 지시 2026-07-26). 앱이 자체
// 헤더·범례 UI로 그리는 영역이라 바탕층에 들어가면 지도 위에 유령 텍스트로 남는다.
const EXCLUDED_DECOR_LAYERS = [
  {
    id: "header-title-legend-and-status-layer",
    reason: "제목·상태 배지 헤더 바 — 앱 앱바가 담당",
  },
  {
    id: "header-complete-route-badges-layer",
    reason: "헤더 전체 노선 약어 배지 — 앱 범례 UI가 담당",
  },
  {
    id: "top-route-line-explanation-layer",
    reason: "상단 간선 노선 설명 박스(범례) — 앱 범례 UI가 담당",
  },
  { id: "legend-layer", reason: "광주 범례 — 앱 범례 UI가 담당" },
  {
    id: "route-label-badges-layer",
    reason:
      "오너가 display:none으로 폐기한 구버전 노선 중간표기(route-midline-markers-v2로 대체)",
  },
  {
    id: "sma-v4-component-spec-library",
    reason: "컴포넌트 규격 견본(display:none) — 지도 본문 아님",
  },
  { id: "header-line-chip", reason: "광주 헤더 노선 칩" },
  { id: "header-status-chip", reason: "광주 헤더 상태 칩" },
];

export const EXCLUDED_DECOR_LAYER_ID_SET = new Set(
  EXCLUDED_DECOR_LAYERS.map((layer) => layer.id),
);

// 역명 라벨 레이어 id는 권역마다 다르다(실측):
//   busan·daegu·daejeon·gwangju : id="station-name-labels-layer"
//   seoul                        : id="station-label-group-전곡"(Inkscape가 첫 역명
//                                  그룹 id를 상속시킨 사고성 이름) — 공통 표식은
//                                  class="label-layer"뿐이다.
// id 우선, 없으면 class=label-layer로 해석한다. 둘 다 없으면 null(라벨 레이어
// 미보유 권역 — 현행 5권역엔 없음).
export function resolveStationNameLabelLayerId(svgText) {
  if (svgText.includes('id="station-name-labels-layer"')) {
    return "station-name-labels-layer";
  }
  const classMatch = svgText.match(
    /<g\b(?=[^>]*\bclass="[^"]*\blabel-layer\b[^"]*")[^>]*\bid="([^"]+)"[^>]*>/,
  );
  return classMatch ? classMatch[1] : null;
}

// ── KTX·SRT 표장 전수 수집(#2068 오너 지적 2026-07-26) ────────────────────────
//
// 종전 구현은 수도권 표장을 id 정규식 두 개
// (`logo-ktx-inline-vector-footer-0-6-9-\d+` · `logo-srt-inline-vector-footer-2-6-2-\d+`)
// 로만 잡았다. 오너가 v4에서 일부 마크를 `<g id="rail-service-logo-chip-ktx-srt">`
// 안으로 옮기면서 그 id들이 패턴을 벗어나 **실제 역 표장 6건이 조용히 누락**됐다
// (실측: 반입 18/24 — 누락분은 전부 chip 안의 비어 있지 않은 로고 그룹).
// 패턴 나열을 버리고 **문서 전수 수집 + 명시 제외**로 뒤집는다.
//
// 표장 판정(오너 지시 그대로): `<g>`의 id/class에 logo-ktx·logo-srt가 있거나,

// 하나로 갈랐는데, 실측 여유가 **148단위(viewBox 높이의 4.9%)** 뿐이라
// (최상단 본문 표장 `logo-ktx-inline-vector-footer-0-6-9-4`의 minY=388.23 vs
// 상단 설명 박스 하단 240) 오너가 상단 설명 박스를 키우거나 도면 최상단 역에
// 표장을 추가하면 **본문 표장이 조용히 장식으로 오판**돼 바탕층에서 사라진다.
//
// 그래서 판정을 두 단계로 나눈다:
//   1) **명시 견본 목록**(아래) — id가 확정된 장식 견본만 무조건 제외한다.
//      오너가 견본을 어디로 옮겨도 제외가 유지되고, 반대로 본문 표장이 장식
//      영역에 가까워져도 이 목록에 없으면 절대 제외되지 않는다.
//   2) **기하 판정**(장식 레이어 bbox 안) — 목록에 없는 표장이 장식 영역에
//      들어앉으면 **조용히 빼지 않고 실패**시킨다(fail-closed). 새 장식 견본이
//      생기면 사람이 아래 목록에 사유와 함께 등재해야 한다.
// 두 규칙의 조합으로 "조용한 누락 금지" 원칙이 기하 여유와 무관하게 성립한다.
export const DECOR_SERVICE_MARK_SAMPLE_IDS = [
  {
    id: "logo-ktx-inline-vector-footer-0",
    reason:
      "수도권 헤더 상단 설명 박스의 KTX 범례 견본(translate(1400 0)로 헤더 배지 프레임에 얹혀 있다) — 지도 본문 표장 아님",
  },
  {
    id: "logo-srt-inline-vector-footer-2",
    reason:
      "수도권 헤더 상단 설명 박스의 SRT 범례 견본(위와 같은 프레임) — 지도 본문 표장 아님",
  },
];

const DECOR_SERVICE_MARK_SAMPLE_ID_SET = new Set(
  DECOR_SERVICE_MARK_SAMPLE_IDS.map((sample) => sample.id),
);

/**
 * 장식 레이어들의 절대 bbox 합집합. 명시 견본 목록 밖의 표장이 이 영역에
 * 들어앉으면 fail-closed로 빌드를 실패시키는 데 쓴다(위 주석 참고).
 */
export function decorLayerBoundsOf(svgText) {
  return decorBoundsOf(svgText, buildSvgTree(svgText));
}

function decorBoundsOf(svgText, root) {
  const bounds = [];
  (function walk(node) {
    for (const child of node.children) {
      const id = nodeAttr(child, "id");
      if (id && EXCLUDED_DECOR_LAYER_ID_SET.has(id)) {
        // 렌더되지 않는 장식(display:none)은 화면에 영역을 차지하지 않으므로
        // 판정 영역에서 뺀다 — 넣으면 수도권 route-label-badges-layer(폐기된
        // 구버전 중간표기, 지도 본문 전역에 걸쳐 있다)의 bbox가 지도 대부분을
        // 덮어 정상 표장까지 장식으로 오판한다(실측: 수도권 표장 17→4).
        if (!isHiddenNode(child)) {
          const box = nodeBounds(svgText, child, ancestorMatrixOf(child));
          if (box) bounds.push(box);
        }
        continue; // 장식 레이어 내부는 더 볼 필요 없다.
      }
      walk(child);
    }
  })(root);
  return bounds;
}

function centerInsideAny(box, boxes) {
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  return boxes.some(
    (b) => cx >= b.minX && cx <= b.maxX && cy >= b.minY && cy <= b.maxY,
  );
}

/**
 * 지도 본문 표장 전수(문서 순서). 반환 항목:
 *   { id, markup, ancestorTransform, bounds, insideBodyLayer }
 * - `insideBodyLayer`: 이미 본문 레이어 슬라이스로 반입되는 표장(부산 station-symbols
 *   -layer, 대구 service-tags-layer, 대전·광주 역명 라벨 레이어). 중복 반입을
 *   막으려고 별도 반입은 하지 않지만 전수 대조 게이트의 분모에는 포함한다.
 * - 제외: display:none(자신·조상), 시각 내용이 없는 빈 그룹, 장식 레이어 소속·
 *   장식 영역 안(헤더 범례 견본), 이미 표장으로 잡힌 요소의 하위 서브그룹.
 */
export function collectServiceMarks(svgText) {
  const root = buildSvgTree(svgText);
  const labelLayerId = resolveStationNameLabelLayerId(svgText);
  const bodyLayerIds = new Set(
    MAP_BODY_LAYER_IDS.filter((id) => id !== LABEL_LAYER_PLACEHOLDER_ID),
  );
  if (labelLayerId) bodyLayerIds.add(labelLayerId);
  const decorBounds = decorBoundsOf(svgText, root);
  const marks = [];

  (function walk(node, inDecor, inBodyLayer) {
    for (const child of node.children) {
      if (child.name === "defs" || child.name === "style") continue;
      const id = nodeAttr(child, "id") ?? "";
      const childInDecor = inDecor || EXCLUDED_DECOR_LAYER_ID_SET.has(id);
      const childInBody = inBodyLayer || bodyLayerIds.has(id);
      if (isHiddenNode(child)) continue; // display:none 견본·폐기 레이어.
      // 표장 그룹을 더 담고 있는 `<g>`는 마크가 아니라 컨테이너다(수도권
      // `rail-service-logo-chip-ktx-srt`는 data-services를 달고 있으면서 안에
      // 로고 그룹 8개를 담는다 — 컨테이너를 마크로 세면 지도 절반을 덮는 bbox
      // 하나가 되고 실제 마크 8건이 통째로 사라진다). 내부 마크를 개별로 센다.
      if (
        child.name === "g" &&
        isServiceMarkOpenTag(child.openTag) &&
        !containsNestedServiceMark(child)
      ) {
        const bounds = nodeBounds(svgText, child, ancestorMatrixOf(child));
        // 시각 내용이 없는 빈 표장(오너 소스의 잔재 `<g/>`)은 반입 대상이 아니다.
        if (!bounds) {
          walk(child, childInDecor, childInBody);
          continue;
        }
        // (1) 명시 견본 목록 — id가 확정된 장식 견본만 무조건 제외한다.
        if (DECOR_SERVICE_MARK_SAMPLE_ID_SET.has(id)) continue;
        // (2) 장식 레이어 소속이면 제외(레이어 단위 계약).
        if (childInDecor) continue;
        // (3) 명시 목록에 없는데 장식 영역에 들어앉았다 — 조용히 빼지 않고
        //     실패시킨다. 종전에는 여기서 조용히 제외해, 오너가 상단 설명 박스를
        //     키우거나 도면 최상단에 표장을 추가하면 본문 표장이 소리 없이
        //     사라졌다(#2068 리뷰 M5). 새 장식 견본이면 사람이
        //     DECOR_SERVICE_MARK_SAMPLE_IDS에 사유와 함께 등재해야 한다.
        if (centerInsideAny(bounds, decorBounds)) {
          throw new Error(
            `표장 ${id || "(id 없음)"}가 장식 레이어 영역 안에 있습니다 ` +
              `(bbox [${bounds.minX.toFixed(1)},${bounds.minY.toFixed(1)} .. ` +
              `${bounds.maxX.toFixed(1)},${bounds.maxY.toFixed(1)}]). ` +
              "지도 본문 표장이면 장식 레이어 bbox와 겹치지 않게 오너 SVG를 확인하고, " +
              "장식 견본이면 DECOR_SERVICE_MARK_SAMPLE_IDS에 사유와 함께 등재하세요 " +
              "— 조용히 누락시키지 않고 실패합니다.",
          );
        }
        marks.push({
          id,
          markup: svgText.slice(child.start, child.end),
          ancestorTransform: ancestorTransformValue(child),
          bounds,
          insideBodyLayer: childInBody,
        });
        continue; // 하위 서브그룹(로고 path 묶음)은 이 마크에 포함된다.
      }
      walk(child, childInDecor, childInBody);
    }
  })(root, false, false);

  return marks;
}

/** 자손에 표장 `<g>`가 하나라도 있으면 true(= 이 노드는 마크가 아니라 컨테이너). */
function containsNestedServiceMark(node) {
  return node.children.some(
    (child) =>
      (child.name === "g" && isServiceMarkOpenTag(child.openTag)) ||
      containsNestedServiceMark(child),
  );
}

// ── 전량 반입 계약(#2068 오너 최종 지시, 2026-07-26) ─────────────────────────
//
// 오너 결정: **"이제 그냥 100% 동일하게 해서 써도 돼, 건들지 마."**
// 오너가 SVG를 정리해 주므로 앱은 **입력 SVG 전체를 그대로 굽는다.** 무엇을 담을지
// 고르는 코드는 파이프라인에 하나도 없다 — 레이어 화이트리스트, 장식 제외 계약,
// 장식 bbox 판정, 표장 골라 담기, 색·상태 기반 필터, 요소 재생성이 전부 폐기됐다.
//
// 남는 것은 **동치 변환**뿐이다. vector_graphics_compiler 1.2.6이 SVG의 일부
// 의미를 직접 해석하지 못하므로, 그 의미를 잃지 않도록 마크업에 **명시적으로
// 펼치는** 단계만 둔다(각 단계 주석에 근거와 동치성 논증을 적는다). 값을 보정하는
// 계수·근사는 금지다.
export function extractMapSvg(svgText) {
  if (!/<svg\b[^>]*>/.test(svgText)) {
    throw new Error("SVG 루트 태그를 찾지 못했습니다.");
  }
  return svgText;
}

// 오너 SVG 라벨 실측 좌표 추출(#2068 6차) — 자동 솔버가 밀집부에서 선을
// 가로지르는 한계를, 오너가 SVG에서 손으로 배치한 역명 라벨 앵커로 대체한다.
// station-name-labels-layer(및 gwangju의 동등 레이어)는 컴파일 대상(.vec)에서
// 제외되므로(제목·범례·역명은 구조화 오버레이가 담당) 원본 svgText에서 별도
// 추출해 sidecar JSON으로 낸다.
//
// 5권역 실측(2026-07) 결과 마크업이 서로 다르다:
//   - seoul/busan/daegu/daejeon: data-label-role이 <text> 태그 자체에 있다.
//   - gwangju: data-label-role이 감싸는 <g>에 있고 바로 안에 <text>가 온다.
// 위치도 2형식이 섞여 있다: x/y 속성형(대부분) / transform="translate(a b)"
// + tspan x="0" y="0" 형(예: 뚝섬). 드물게(인천 다중행 라벨 2건) 양쪽 다 있어
// "발견한 모든 translate 오프셋의 합 + text(또는 첫 tspan) x/y"라는 단일
// 공식을 쓴다 — SVG 렌더 의미(자신의 transform이 좌표계를 옮긴 뒤 그 안에서
// x/y를 해석)와 정확히 일치해 모든 형식을 하나로 포섭한다.
//
// 역명 키는 속성명이 권역마다 다르다(seoul/busan="data-station" 직접 한글명,
// daejeon="data-full-official-name", gwangju="data-station-name" g 래퍼) —
// 신뢰하지 않는다. 대신 렌더된 텍스트 내용(tspan 연결)을 station 키로 쓴다.
// 전 권역 실측 결과 텍스트 내용이 해당 속성값과 항상 일치해 더 단순·강건하다.
//
// role 필터: ordinary/transfer/terminal만 포함. code(대구 역번호 라벨) 제외.
// daejeon의 planned·regional 6+2건은 전부 data-status="construction"/"planned"
// (미개통 연장·충청권 광역철도 공사중 표기)이라 제외 — compile-basemap-vec.mjs의
// 기존 construction/planned 제외 관례와 일치한다.
//
// font-size는 대개 <text> 속성이지만 gwangju는 CSS class(.station-label-<role>)
// 에서만 온다 — 클래스 규칙을 role별로 미리 읽어 인라인 속성이 없을 때 쓴다.
const ownerLabelRoles = ["ordinary", "transfer", "terminal"];
const OWNER_LABEL_ROLE_PATTERN = ownerLabelRoles.join("|");
const STATION_LABEL_FONT_RULE_PATTERNS = Object.freeze(
  ownerLabelRoles.map((role) => [
    role,
    new RegExp(`\\.station-label-${role}\\s*\\{([^}]*)\\}`),
  ]),
);
const OWNER_LABEL_TEXT_RE = new RegExp(
  `<text\\b[^>]*\\bdata-label-role="(${OWNER_LABEL_ROLE_PATTERN})"[^>]*>[\\s\\S]*?<\\/text>`,
  "g",
);
const OWNER_LABEL_GROUP_RE = new RegExp(
  `<g\\b[^>]*\\bdata-label-role="(${OWNER_LABEL_ROLE_PATTERN})"[^>]*>\\s*<text\\b[^>]*>[\\s\\S]*?<\\/text>`,
  "g",
);

function mapScaleAndTranslateFrom(svgText) {
  const mapTransform = mapWrapperTransform(svgText);
  return {
    mapScale: scaleFromMapTransform(mapTransform),
    mapTranslate: parseTranslate(mapTransform),
  };
}

function applyMapScaleToObstacles(obstacles, svgText) {
  const { mapScale, mapTranslate } = mapScaleAndTranslateFrom(svgText);
  return obstacles.map((o) => ({
    ...o,
    x: mapTranslate.dx + o.x * mapScale,
    y: mapTranslate.dy + o.y * mapScale,
    halfWidth: o.halfWidth * mapScale,
    halfHeight: o.halfHeight * mapScale,
  }));
}

// 표장 레이어(service-tags-layer·rail-transfer-layer) 자신의 transform.
//
// #2068 오너 v3 실측 회귀(2026-07-25): 표장 bbox 합성이 `<g class="service-tag">`
// 자신의 transform에서 시작해, 그 부모인 레이어 <g>의 transform을 빠뜨렸다.
// 대구 service-tags-layer는 matrix(1.2543717,0,0,1.1621081,-619.36561,-141.97865)
// 를 갖고 있어 동대구역 KTX·SRT 표장 장애물이 실제 렌더 위치에서 x +58~62px
// 어긋나고 크기도 1/1.25배로 축소돼, 오너 도식에서는 4.2px 떨어져 있는 동대구역
// 환승 라벨과 유령 겹침(18px)을 만들었다(Chrome getBBox 실측 대조로 확정).
// 레이어 transform을 체인 최외곽에 합성한다.
function layerOwnTransform(layerSlice) {
  const openTag = layerSlice.match(/^<g\b[^>]*>/)?.[0] ?? "";
  return (openTag.match(/\btransform="([^"]*)"/) || [])[1] ?? "";
}

// SVG transform 속성값들을 바깥→안 순서로 이어 붙인다(SVG `transform="A B"`는

function extractObstacleLayerSlice(svgText, layerId) {
  const layerStart = svgText.indexOf(`id="${layerId}"`);
  if (layerStart < 0) return null;
  const groupStart = svgText.lastIndexOf("<g", layerStart);
  if (groupStart < 0) return null;
  return svgText.slice(
    groupStart,
    matchingGroupEnd(svgText, groupStart, layerId),
  );
}

// service-tag(KTX·SRT·AIR 표장) 장애물 목록(#2068 마감 라운드 item 3) — 라벨
// solver가 이 표장 위에 라벨을 얹지 않도록 회피 대상으로 쓴다. 각
// `<g class="service-tag">` 서브그룹의 transform 체인(중첩 `<g transform>`
// 포함)을 실제로 합성해 내부 <path>/<circle>/<rect> 좌표를 절대 좌표로 변환한
// 외접 바운딩박스를 낸다(근사 상수가 아니라 실측) — path는 curve 제어점도
// 좌표 토큰으로 잡아 실제보다 살짝 넓게 잡히는 보수적 근사(안전 방향). 시각
// 내용이 없는 빈 그룹(예: 부산 기장 KTX — title만 있고 실제 로고 도형이 없는
// 소스 데이터 결측)은 회피할 것이 없으므로 건너뛴다. 같은 역에 서브그룹이
// 여럿(예: 부전 KTX 아이콘+배경 pill)이면 각자 별도 obstacle로 낸다 — 합집합
// 커버리지가 되어 더 안전하다. 반환 좌표는 mapScaleAndTranslateFrom으로 최종
// 좌표계로 변환됨(위 주석 참고).
export function extractServiceTagObstacles(svgText) {
  const layer = extractObstacleLayerSlice(svgText, "service-tags-layer");
  if (layer === null) return [];
  const layerTransform = layerOwnTransform(layer);

  const obstacles = [];
  // 속성 순서 무관용(#2068 마감): 소스마다 여는 <g> 태그의 속성 나열 순서가
  // 다르다(부산: class→data-station→transform, 대구: class→transform→
  // data-station). 예전 정규식은 data-station이 transform보다 앞에 오는 순서를
  // 고정 가정해 대구 동대구 KTX·SRT 표장을 놓쳤다. 여는 태그 전체를 먼저 잡고
  // class·data-station·transform을 각각 순서 독립으로 추출한다.
  const tagOpenRe = /<g\b[^>]*>/g;
  for (const tm of layer.matchAll(tagOpenRe)) {
    const openTag = tm[0];
    // id·class를 순서 독립으로 검사한다 — id를 첫 속성으로 고정 가정하면
    // 편집기가 class·transform을 앞에 내보내는 순간 그 권역 표장이 전량 0건이
    // 되고, 회피 목록 소실을 아무 게이트도 잡지 못한다(#2068 리뷰).
    if (!/\bid="service-tag-[^"]*"/.test(openTag)) continue;
    if (!/\bclass="service-tag"/.test(openTag)) continue;
    const station = (openTag.match(/\bdata-station="([^"]*)"/) || [])[1] ?? "";
    const rootTransform =
      (openTag.match(/\btransform="([^"]*)"/) || [])[1] ?? "";
    const blockStart = tm.index;
    const blockEnd = matchingGroupEnd(
      layer,
      blockStart,
      `service-tag 블록(${station || openTag.match(/\bid="([^"]*)"/)?.[1] || "id 없음"})`,
    );
    const block = layer.slice(blockStart + openTag.length, blockEnd);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const visit = (x, y) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    };
    collectShapeBoundsRecursive(
      block,
      parseTransformChain(composeTransformValues(layerTransform, rootTransform)),
      visit,
    );
    if (!Number.isFinite(minX)) {
      continue; // 시각 내용 없는 빈 표장(예: 기장 KTX) — 회피 대상 아님.
    }
    obstacles.push({
      station,
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      halfWidth: (maxX - minX) / 2,
      halfHeight: (maxY - minY) / 2,
    });
  }
  return applyMapScaleToObstacles(obstacles, svgText);
}

// 대전·광주 rail chip 표장 장애물(#2068 대전·광주 마감) — 부산·대구는
// service-tags-layer에 class="service-tag"·data-station 마크업을 쓰지만,
// 재설계된 대전·광주 SVG는 rail-transfer-layer 안에 data-services를 가진
// chip <g>(대전 대전역·서대전역, 광주 광주송정역)로 KTX·SRT 로고를 담는다.
// extractServiceTagObstacles의 인식 조건(class="service-tag")에 걸리지 않으므로
// 별도 인식기로 스캔한다. chip <g>는 data-services 속성으로 판별하고(내부 로고
// 서브그룹은 data-logo만 가져 제외됨), 역 앵커는 data-station-name(없으면 <g>
// id)으로 잡는다. bbox는 extractServiceTagObstacles와 같은 transform 체인 합성·
// 재귀 도형 수집으로 절대 좌표화한다. 표장이 없는 권역은 빈 배열.
//
// #2068 대전·광주 v3 실측: 오너가 재제작하며 rail chip을 rail-transfer-layer
// (v1에선 두 권역 모두 내용이 빈 껍데기였다)에서 station-name-labels-layer 안
// `<g class="rail-service-marks" data-services="KTX,SRT" data-station-name="…">`
// 로 옮겼다. 마크업 문법(data-services + data-station-name)은 그대로라 인식기는
// 재사용하고 스캔 대상 레이어만 넓힌다. 다른 권역은 이 레이어에 data-services
// chip이 없어(부산 0 · 대구는 service-tags-layer에 있음 · 수도권은 레이어 자체
// 부재) 산출물이 불변이다 — 회귀 가드 테스트가 커밋된 labels.json과 대조한다.
const RAIL_CHIP_LAYER_IDS = ["rail-transfer-layer", "station-name-labels-layer"];

export function extractRailTransferChipObstacles(svgText) {
  const obstacles = [];
  for (const layerId of RAIL_CHIP_LAYER_IDS) {
    const layer = extractObstacleLayerSlice(svgText, layerId);
    if (layer === null) continue;
    const layerTransform = layerOwnTransform(layer);

    const tagOpenRe = /<g\b[^>]*>/g;
    for (const tm of layer.matchAll(tagOpenRe)) {
      const openTag = tm[0];
      if (!/\bdata-services="/.test(openTag)) continue; // chip <g>만(로고 서브그룹 제외).
      const station =
        (openTag.match(/\bdata-station-name="([^"]*)"/) || [])[1] ??
        (openTag.match(/\bid="([^"]*)"/) || [])[1] ??
        "";
      const rootTransform =
        (openTag.match(/\btransform="([^"]*)"/) || [])[1] ?? "";
      const blockStart = tm.index;
      const blockEnd = matchingGroupEnd(
        layer,
        blockStart,
        `rail chip 블록(${station || "id 없음"})`,
      );
      const block = layer.slice(blockStart + openTag.length, blockEnd);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const visit = (x, y) => {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      };
      collectShapeBoundsRecursive(
        block,
        parseTransformChain(
          composeTransformValues(layerTransform, rootTransform),
        ),
        visit,
      );
      if (!Number.isFinite(minX)) continue; // 시각 내용 없는 빈 chip — 회피 대상 아님.
      obstacles.push({
        station,
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        halfWidth: (maxX - minX) / 2,
        halfHeight: (maxY - minY) / 2,
      });
    }
  }
  return applyMapScaleToObstacles(obstacles, svgText);
}

/**
 * [text](임의 중첩 깊이의 <g transform>·<path>·<circle>·<rect> 혼재) 안의
 * 도형 좌표를 [matrix] 기준으로 재귀 합성해 절대 좌표로 [visit]에 넘긴다.
 * 중첩 <g transform>은 그 balanced 내용만 재귀 처리하고, 그 구간을 제외한
 * "직계" 텍스트(= <g> 바깥에 직접 놓인 <path>/<circle>/<rect>, 예: 센텀
 * 배경 rect)는 현재 [matrix]로 처리한다 — 이중 계산·누락을 모두 막는다.
 */

function stationLabelFontSizesByRole(svgText) {
  const css = extractStyleContents(svgText);
  const byRole = {};
  for (const [role, rulePattern] of STATION_LABEL_FONT_RULE_PATTERNS) {
    const rule = css.match(rulePattern);
    const fontSize = rule?.[1].match(/font-size:\s*([\d.]+)px/)?.[1];
    if (fontSize) byRole[role] = Number(fontSize);
  }
  return byRole;
}

// SVG x/y/dx/dy는 **글리프별 값 리스트**가 올 수 있다(예: 부산 벡스코 첫 줄
// tspan의 dy="0 0 0 … 59.27" — 3글자 라벨에 19개 값). 첫 값이 그 청크(줄)의
// 위치를 결정하고 나머지는 뒤 글리프 개별 이동이다. Number("0 0 … 59.27")은
// NaN이라 그대로 쓰면 그 줄이 조용히 버려진다(#2068 벡스코 실측: 다줄 라벨
// "벡스코"/"(시립미술관)" 중 첫 줄이 NaN으로 탈락해 lines가 1건→빈 배열이
// 되고 둘째 줄이 통째로 사라졌다). 컴파일 입력 정규화(normalizeSvgForCompile)가
// 같은 규칙으로 첫 토큰만 남기므로 .vec과 sidecar가 같은 값을 본다.
function ownerLabelTextContent(textBlock) {
  let stripped = textBlock
    .replace(/^<text\b[^>]*>/, "")
    .replace(/<\/text>$/, "");
  for (;;) {
    const next = stripped.replace(/<[^>]+>/g, "");
    if (next === stripped) break;
    stripped = next;
  }
  return stripped
    .replace(/[<>]/g, "")
    .replace(/\s+/g, "")
    .trim();
}

// station 키 결정: daejeon 환승 라벨(v1 5역)은 텍스트 내용이 메인+부기 tspan을
// 이어붙인 복합 표기("1호선 대동"+"하늘공원" → "대동하늘공원")라 카탈로그 표기
// ("대동")와 매치되지 않는다(#2068 실기기 확정 — 좌열 왼쪽 폴백 배치로 화면 밖
// 잘림). 오너가 <text>에 직접 단 data-full-official-name("1호선 대동 | 2호선
// 208 대동(하늘공원)")이 역 신원의 제1 원천이고, sma-region-configs.mjs의 권역
// canonicalRules가 이미 정확히 같은 정규화를 파이프라인 노드 매칭에 쓰고 있으므로
// 그 정본 규칙을 그대로 재사용해 station 키를 뽑는다 — 텍스트 flatten보다
// 우선한다.
//
// #2068 대전·광주 v3(2026-07-25): 오너가 재제작하며 **광주 라벨도** 이 속성으로
// 통일했다(대전 22건·광주 20건). 규칙을 DAEJEON.canonicalRules로 고정해 두면
// 광주가 대전 규칙(역 접미 제거·가운뎃점 보존)으로 뽑혀 카탈로그와 어긋난다 —
// 광주송정역→"광주송정"(카탈로그 "광주송정역"), 학동·증심사입구는 가운뎃점이
// 남아 "학동증심사입구"와 불일치. 두 역만 조용히 폴백 미니 크기로 회귀하는
// #2068 광주송정역 사례와 동형이라, 권역 규칙([canonicalize])으로 뽑는다.
// [canonicalize]가 없으면(regionId 미지정 호출) 마크업 값을 그대로 쓴다.
//
// daegu/busan(#2068 QA): 오너 라벨 <text> 내용이 카탈로그 name_ko와 어긋나는
// 역이 data-full-official-name 없이 순수 <text> 내용으로만 온다 — daegu 3역
// (부호(경일대·호산대)→부호, 하양(대구가톨릭대)→하양, 서대구→서대구역), busan
// 4역(벡스코(시립미술관)→벡스코, 부산역→부산, 경성대·부경대→경성대.부경대,
// 국제금융센터·부산은행→국제금융센터.부산은행). 같은 정본 규칙을 flatten
// 텍스트에 적용해 station 키를 카탈로그 표기와 맞춘다 — 매칭 실패로 앱이 폴백
// 미니 크기로 잘못 배치하던 회귀(실기기)를 없앤다.
export function ownerLabelStationKey(textOpenTag, textBlock, canonicalize) {
  const fullOfficialName = firstAttr(textOpenTag, "data-full-official-name");
  if (fullOfficialName) {
    return canonicalize?.(fullOfficialName)?.name ?? fullOfficialName;
  }
  // #2068 오너 v4 실측: 오너가 라벨에 직접 단 data-station이 역 신원의 제1
  // 원천이다. v2까지는 렌더 텍스트가 그 값과 (콜론 접미 표기를 빼면) 항상
  // 같아 텍스트만 써도 됐지만, v4의 성신여대입구는 오너가 둘째 줄 tspan
  // ("입구")을 걷어내 렌더 텍스트가 "성신여대"가 됐다 — 텍스트를 키로 쓰면
  // 카탈로그 "성신여대입구"와 어긋나 그 역만 폴백 미니 크기로 회귀한다
  // (#2068 광주송정역 사례와 동형). 명시 신원 속성을 우선한다.
  // 실측 영향 범위: seoul v4 1건(성신여대입구)뿐 — busan은 147건 전부
  // 텍스트와 동일하고, daegu·daejeon·gwangju 라벨엔 이 속성이 없어 기존
  // 텍스트 경로를 그대로 탄다(산출물 불변).
  const dataStation =
    firstAttr(textOpenTag, "data-station") ??
    firstAttr(textOpenTag, "data-station-name");
  const textContent = dataStation || ownerLabelTextContent(textBlock);
  if (canonicalize) {
    const canonical = canonicalize(textContent)?.name;
    if (canonical) return canonical;
  }
  return textContent;
}

// 여러 줄(2단) 라벨의 줄 구성을 local(pre-transform) 단위로 뽑는다(#2068
// 다줄 라벨 렌더 — 앱이 오너 매치 라벨을 늘 단일 줄로 측정·렌더해, 오너가 2줄로
// 좁게 배치한 이름(예: 검단사거리="검단"/"사거리")을 풀네임 1줄 폭으로 오판해
// 이웃 라벨과 오탐 겹침을 만들었다).
//
// "leaf" tspan(직계 텍스트만 담고 다른 태그를 안 감싸는 tspan)만 대상으로 한다
// — 중첩 wrapper tspan(이수형 sodipodi:role="line")은 자기 텍스트가 없어(다음
// 문자가 바로 `<tspan`) 자동 제외된다. y는 절대값이 있으면 그 값을, 없고 dy만
// 있으면(daegu·busan·daejeon 관례) 직전 커서 + dy로 누적한다(seoul·gwangju는
// 절대 y만 씀, 관측 확인). x도 tspan 자체 값이 있으면 갱신하고 없으면 직전
// 커서를 이어받는다.
//
// class="station-sub"(daejeon 부기 캡션 — 예: "오정" 메인 + "한남대" 부기, 메인과
// 다른 축소 font-size)는 표시 라벨의 일부가 아니라 장식 주석이라 제외한다 —
// 포함하면 카탈로그가 모르는 텍스트가 둘째 줄로 렌더되고 per-line 별도 font-size
// 지원도 필요해진다(범위 밖). daejeon 환승 5역(대동 등)은 이 필터로 "station-main"
// 한 줄만 남아 lines.length<=1이 되므로 기존 단일 줄 렌더가 그대로 유지된다.
//
// 반환이 2줄 미만이면 호출부가 entry에 lines를 붙이지 않는다(스키마 최소화 —
// 기존 단일 줄 엔트리·매치 키(ownerLabelStationKey는 무관)와 100% 호환).
function extractOwnerLabelLineLocalPositions(textOpenTag, textBlock) {
  // 다음 `<`는 **선행 탐색으로만** 확인하고 소비하지 않는다(#2068 벡스코 실측):
  // 소비하면 wrapper tspan을 건너뛴 직후 그 안쪽 leaf tspan의 여는 `<`까지 함께
  // 먹어 leaf 줄 하나가 통째로 사라진다. 부산 벡스코가 정확히 이 형태
  // (`<tspan role=line><tspan dy=…>벡스코</tspan></tspan><tspan …>(시립미술관)`)
  // 라 첫 줄 "벡스코"를 잃고 남은 1줄이 임계(2줄) 미만이 돼 다줄 정보가 통째로
  // 비었다.
  const leafTspanRe = /<tspan\b([^>]*)>([^<]*)(?=<)/g;
  let cursorX = firstAttr(textOpenTag, "x");
  let cursorY = firstAttr(textOpenTag, "y");
  const lines = [];
  for (const match of textBlock.matchAll(leafTspanRe)) {
    const tspanAttrs = match[1];
    const rawText = match[2];
    // 커서 갱신은 **빈 텍스트 wrapper tspan에도** 적용한다 — SVG에서 x/y를 단
    // tspan은 자기 텍스트가 없어도 그 자리에서 새 텍스트 청크를 연다. 종전처럼
    // 먼저 continue하면 wrapper가 준 위치를 잃고 안쪽 leaf 줄이 부모 <text>의
    // x/y로 되돌아간다(부산 벡스코 wrapper x=9301.377 / text x=9646).
    const tspanX = firstCoordinateToken(firstAttr(tspanAttrs, "x"));
    if (tspanX != null) cursorX = tspanX;
    const tspanY = firstCoordinateToken(firstAttr(tspanAttrs, "y"));
    const tspanDy = firstCoordinateToken(firstAttr(tspanAttrs, "dy"));
    if (tspanY != null) {
      cursorY = tspanY;
    } else if (tspanDy != null && cursorY != null) {
      cursorY = String(Number(cursorY) + Number(tspanDy));
    }
    if (!rawText || !rawText.trim()) continue; // wrapper-only(빈 텍스트) 제외.
    if ((firstAttr(tspanAttrs, "class") ?? "").includes("station-sub")) {
      continue; // 부기 캡션 제외.
    }
    if (cursorX == null || cursorY == null) continue; // 위치 미상 줄은 제외.
    const localX = Number(cursorX);
    const localY = Number(cursorY);
    if (!Number.isFinite(localX) || !Number.isFinite(localY)) continue;
    lines.push({ text: rawText.trim(), localX, localY });
  }
  return lines;
}

// [groupOpenTag]는 gwangju처럼 role이 감싸는 <g>에 있을 때만 넘긴다(그 외 null).
function ownerLabelEntryFrom(
  groupOpenTag,
  textBlock,
  role,
  mapScale,
  mapTranslate,
  cssFontSizeByRole,
  canonicalize,
) {
  const textOpenTagMatch = textBlock.match(/^<text\b[^>]*>/);
  if (!textOpenTagMatch) return null;
  const textOpenTag = textOpenTagMatch[0];
  // 미개통(공사중) 라벨 제외 — role만으로는 못 거른다(daejeon 2호선 트램 39건이
  // role="ordinary/transfer/terminal"이면서 data-status="construction"). 기존
  // compile-basemap-vec.mjs의 construction/planned 제외 관례와 일치시킨다.
  const constructionPattern = /data-(?:status|state)="(?:construction|planned)"/;
  if (
    constructionPattern.test(textOpenTag) ||
    (groupOpenTag && constructionPattern.test(groupOpenTag))
  ) {
    return null;
  }
  // #2068 SVG 충실도(2026-07-26): 라벨 로컬 변환은 translate 합이 아니라 **행렬
  // 합성**으로 계산한다. 오너 수도권 v4는 라벨 10건에 `transform="rotate(±0.1~0.7)"`
  // (미세 기울임)을 쓰는데, translate만 더하던 종전 계산은 그 회전을 통째로
  // 무시해 앵커가 로컬 기준 최대 (-54, +33) → 최종 좌표계로 약 25px 어긋났다
  // (병점·동오·새말·경기도청북부청사·효자·곤제·어룡·송산·범골·흥선 — 전수 대조
  // 게이트가 실측으로 잡아냈다). translate만 있는 라벨은 결과가 완전히 동일하다.
  const localMatrix = composeMatrix(
    parseTransformChain(
      groupOpenTag ? firstAttr(groupOpenTag, "transform") : null,
    ),
    parseTransformChain(firstAttr(textOpenTag, "transform")),
  );
  // 첫 tspan이 스스로 x/y를 선언하면 SVG 텍스트 청크 규칙상 그 지점이 실제
  // 앵커 기준이다(text-anchor는 그 청크 기준으로 계산됨) — 부모 <text>의 x/y
  // 보다 우선한다. 일반 라벨은 tspan이 부모와 같은 x/y를 반복해(무의미) 결과가
  // 같지만, 여러 줄 라벨 4건(#2068 수도권 게이트 조사 실측 — 영등포구청·이수·
  // 부천종합운동장·신검단중앙)은 tspan이 부모보다 작은 x를 가져, 부모 값을
  // 쓰면 앵커가 실제보다 오른쪽으로 밀려 이웃 라벨과 오탐 겹침을 만들었다.
  // tspan에 x/y가 없으면(daegu 등 transform 전용 다음 줄 tspan 관례, 뚝섬형
  // 위치형 포함) 부모 값을 그대로 쓴다.
  // 글리프별 좌표 리스트(`x="9301.4 9355.9 9410.5"`)는 entry-level x/y에도 올 수
  // 있다 — 줄 단위 경로(extractOwnerLabelLineLocalPositions)에만
  // firstCoordinateToken을 적용하면 비대칭이 되고, 리스트를 만난 라벨은
  // Number()가 NaN을 내 아래 유한성 검사에서 엔트리가 통째로 사라진다(lines는
  // 정상 좌표인데 entry만 없어지는 자기모순). 컴파일 입력 정규화
  // (normalizeSvgForCompile)가 이미 같은 "첫 토큰만" 규칙을 쓰므로 .vec와
  // sidecar가 같은 값을 본다.
  const firstTspan = textBlock.match(/<tspan\b[^>]*>/)?.[0] ?? null;
  const x =
    firstCoordinateToken(firstTspan && firstAttr(firstTspan, "x")) ??
    firstCoordinateToken(firstAttr(textOpenTag, "x"));
  const y =
    firstCoordinateToken(firstTspan && firstAttr(firstTspan, "y")) ??
    firstCoordinateToken(firstAttr(textOpenTag, "y"));
  const [localX, localY] = applyMatrix(
    localMatrix,
    Number(x ?? NaN),
    Number(y ?? NaN),
  );
  // text-anchor는 속성형(`text-anchor="middle"`)뿐 아니라 style 선언 안
  // (`style="text-align:center;text-anchor:middle"`, Inkscape 수작업 라벨 —
  // sma-v2 6건 실측: 영등포구청·이수·부천종합운동장·송도달빛축제공원·
  // 신검단중앙·국제업무지구)으로도 온다. 속성형만 읽으면 이 라벨들이 전부
  // "start"로 오판돼 앵커가 실제보다 좌측으로 쏠려 이웃 라벨과 겹친다(#2068
  // 수도권 게이트 회귀 조사). style font-size를 이미 파싱하는 관례
  // (scaleStyleFontSize)와 같은 자리에서 style text-anchor도 폴백으로 읽는다.
  const styleValue = firstAttr(textOpenTag, "style");
  const styleAnchorRaw = styleValue?.match(
    /text-anchor\s*:\s*(start|middle|end)/,
  )?.[1];
  // #2068 벡스코 오배치 원인(2026-07-26 실측 확정): SVG/CSS 명세상 **style
  // 선언이 동명 presentation attribute를 이긴다**. 종전 코드는 속성을 먼저 읽어
  // 두 값이 어긋나는 라벨에서 앵커를 뒤집었다. 부산 벡스코는
  // `text-anchor="start"` + `style="text-align:end;text-anchor:end"`라 실제
  // 렌더는 end(=x가 오른쪽 끝)인데 sidecar는 start로 기록돼, 앱이 앵커 x에서
  // **오른쪽으로** 라벨 폭(4자×54.6px ≈ 218px)만큼 밀어 그렸다 — 오너가 왼쪽에
  // 배치한 라벨이 노드 반대편에 찍혀 "완전히 다른 곳"으로 보였다.
  // 실측 영향 범위: busan 4건(벡스코·부산대양산캠퍼스·서부산유통지구·괘법르네시떼)
  // + daegu 3건 = 7건. 나머지 권역은 두 값이 일치하거나 한쪽만 있어 산출 불변.
  const anchorRaw =
    styleAnchorRaw ?? firstAttr(textOpenTag, "text-anchor") ?? "start";
  const anchor = ["start", "middle", "end"].includes(anchorRaw)
    ? anchorRaw
    : "start";
  const fontSizeAttr = firstAttr(textOpenTag, "font-size");
  const fontSizeLocal = fontSizeAttr
    ? Number(fontSizeAttr.replace(/px$/, ""))
    : cssFontSizeByRole[role];
  const station = ownerLabelStationKey(textOpenTag, textBlock, canonicalize);
  if (
    !station ||
    !Number.isFinite(localX) ||
    !Number.isFinite(localY) ||
    !Number.isFinite(fontSizeLocal)
  ) {
    return null;
  }
  // 2줄 이상일 때만 lines에 항목을 채운다(#2068 다줄 라벨 렌더) — entry-level
  // x/y와 같은 변환 파이프라인(localMatrix 합성 후 ×mapScale+mapTranslate)을
  // 줄마다 적용해 최종 좌표계(entry.x/y와 동일 단위)로 낸다. 단일 줄이면 빈
  // 배열(스키마 항상 존재, 호출부가 length로 분기).
  const lineLocalPositions = extractOwnerLabelLineLocalPositions(
    textOpenTag,
    textBlock,
  );
  const lines =
    lineLocalPositions.length >= 2
      ? lineLocalPositions.map((line) => {
          const [lineX, lineY] = applyMatrix(
            localMatrix,
            line.localX,
            line.localY,
          );
          return {
            text: line.text,
            x: roundCoord(mapTranslate.dx + lineX * mapScale),
            y: roundCoord(mapTranslate.dy + lineY * mapScale),
          };
        })
      : [];
  return {
    station,
    role,
    x: roundCoord(mapTranslate.dx + localX * mapScale),
    y: roundCoord(mapTranslate.dy + localY * mapScale),
    anchor,
    fontSizePx: roundCoord(fontSizeLocal * mapScale),
    lines,
  };
}

// 오너 라벨 sidecar의 station 키를 카탈로그 표기로 정규화하는 권역별 정본 규칙.
// 파이프라인 노드 매칭(apply-sma-svg-positions)이 이미 쓰는 그 규칙을 그대로
// 재사용한다 — 도식 표기와 카탈로그 표기가 다른 역이 매칭에 실패하면 그 역만
// 조용히 솔버 폴백(미니 크기)으로 렌더되기 때문이다(#2068 광주송정역 사례).
// 실측 교정 이력:
//   daegu  — 부호(경일대·호산대)→부호 · 하양(대구가톨릭대)→하양 · 서대구→서대구역
//   busan  — 벡스코(시립미술관)→벡스코 · 부산역→부산 · 경성대·부경대→경성대.부경대 ·
//            국제금융센터·부산은행→국제금융센터.부산은행
//   seoul  — 총신대입구(이수)→총신대입구 · 신촌(경의중앙선)→신촌 · 하남검단산→하남검단산역
//   daejeon— "1호선 대동 | 2호선 208 대동(하늘공원)"→대동 · 대전역→대전
//   gwangju— 광주송정역(유지) · 학동·증심사입구→학동증심사입구 ·
//            김대중컨벤션센터(마륵)→김대중컨벤션센터 · 문화전당(구도청)→문화전당
// regionId를 넘기지 않는 호출(단위 테스트 등)은 null이라 마크업 값을 그대로 쓴다.
const OWNER_LABEL_CANONICAL_RULES = {
  seoul: SEOUL.canonicalRules,
  busan: BUSAN.canonicalRules,
  daegu: DAEGU.canonicalRules,
  daejeon: DAEJEON.canonicalRules,
  gwangju: GWANGJU.canonicalRules,
};

// 원본 svgText(정규화·레이어 추출 이전)에서 오너 라벨 앵커 목록을 뽑는다.
// 반환은 station 오름차순(로케일 정렬) → role 오름차순으로 정렬해 결정적이다.
export function extractOwnerLabels(svgText, regionId) {
  const mapTransform = mapWrapperTransform(svgText);
  const mapScale = scaleFromMapTransform(mapTransform);
  const mapTranslate = parseTranslate(mapTransform);
  const cssFontSizeByRole = stationLabelFontSizesByRole(svgText);
  const canonicalize = OWNER_LABEL_CANONICAL_RULES[regionId] ?? null;

  const entries = [];
  for (const match of svgText.matchAll(OWNER_LABEL_TEXT_RE)) {
    // #2068 오너 기준본 전환(2026-07-19) 실측 버그 수정: 오너 v2.1 일부 라벨은
    // data-label-role이 <text> 자신에 있지만(이 정규식 경로), 그 <text>가
    // <g id="station-label-group-<name>" transform="...">로 한 겹 더 감싸여
    // 있다(수도권 기존 관례에 없던 패턴 — 인천1·2호선 다수). 이 그룹 변환을
    // 못 읽으면 라벨이 station-label-group의 transform만큼(관측 최대
    // 500px대) 엉뚱한 곳에 앉아 오너 매치율이 붕괴한다(실측: 601/656 중
    // 다수가 이 패턴). 매치 직전 512자 이내에서 가장 가까운
    // station-label-group 열림 태그를 찾아 감싸는지 확인한다.
    const before = svgText.slice(Math.max(0, match.index - 512), match.index);
    // #2068 대구 오너 직접 제작본 전환(2026-07-20) 실측 버그 수정: 대구 오너는
    // 밀집 회랑(line3 매천~북구청 등)의 라벨 17건을 per-라벨 그룹
    // <g class="horizontal-station-label-group" id="lineN-N-horizontal-label"
    // transform="translate(...)">로 감싸 nudge한다 — seoul/gwangju의
    // id="station-label-group-…" 래퍼와 문법만 다를 뿐 같은 "라벨 감싸는 그룹
    // transform"이다. 이 래퍼를 못 읽으면 라벨이 translate만큼(관측 최대 ~215px)
    // 엉뚱한 곳(예: 팔달 라벨이 매천시장 노드 위)에 앉아 라벨-노드 겹침 게이트
    // 오탐·실기기 오배치를 낸다. 두 래퍼 문법을 모두 인식한다(다른 권역 SVG엔
    // horizontal-station-label-group 클래스가 없어 산출물 불변).
    const wrapMatch =
      before.match(/<g\b[^>]*\bid="station-label-group-[^"]*"[^>]*>\s*$/) ??
      before.match(
        /<g\b[^>]*\bclass="[^"]*horizontal-station-label-group[^"]*"[^>]*>\s*$/,
      );
    const entry = ownerLabelEntryFrom(
      wrapMatch ? wrapMatch[0] : null,
      match[0],
      match[1],
      mapScale,
      mapTranslate,
      cssFontSizeByRole,
      canonicalize,
    );
    if (entry) entries.push(entry);
  }
  for (const match of svgText.matchAll(OWNER_LABEL_GROUP_RE)) {
    const groupOpenTag = match[0].match(/^<g\b[^>]*>/)[0];
    const textBlock = match[0].slice(groupOpenTag.length).trim();
    const entry = ownerLabelEntryFrom(
      groupOpenTag,
      textBlock,
      match[1],
      mapScale,
      mapTranslate,
      cssFontSizeByRole,
      canonicalize,
    );
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) =>
    a.station === b.station
      ? codepointCompare(a.role, b.role)
      : a.station.localeCompare(b.station, "ko"),
  );
  return entries;
}

// 종점 호선 마크 sidecar 플래그(#2068 광주 2차) — region의 원본 SVG가 자체
// 종점 배지를 그리면 앱 솔버가 같은 자리에 노선 뱃지 pill을 중복해 그리지 않도록
// terminal role 오너 라벨 엔트리에 hasLineTerminalBadge:true를 표시한다. 감지
// 대상 자체 배지는 두 형식이다:
//   1) 광주·대전형: route-lines-layer 내 <g data-role="line-terminal-badge"> 원+숫자.
//   2) #2408 수도권형: 오너 직접 제작 종점 심볼(terminal-route-badges-layer의 캡슐
//      칩). 수도권은 기계 이식 배지를 걷어내고 이 오너 칩을 렌더하므로, 같은 자리에
//      앱 pill을 중복하지 않도록 이 레이어가 있으면 동일하게 플래그를 켠다.
// region 단위 감지(개별 역 좌표 매칭 불필요 — terminal 엔트리 전부에 표시해도
// 의미가 동일하다). 두 형식 모두 없는 권역은 기존 엔트리 그대로 — 하위 호환.
export function markLineTerminalBadgeEntries(ownerLabels, sourceText) {
  const hasOwnTerminalBadges =
    /data-role="line-terminal-badge"/.test(sourceText) ||
    /id="terminal-route-badges-layer"/.test(sourceText);
  if (!hasOwnTerminalBadges) {
    return ownerLabels;
  }
  return ownerLabels.map((entry) =>
    entry.role === "terminal"
      ? { ...entry, hasLineTerminalBadge: true }
      : entry,
  );
}

// ── 텍스트 verbatim 렌더(#2068 오너 실기기 반려, 2026-07-26) ──────────────────
//
// [원인] vector_graphics_compiler 1.2.6은 텍스트의 **위치와 크기를 다른 규칙으로**
// 처리한다:
//   - 위치: `TextPositionNode.computeTextPosition`(svg/node.dart)이 조상 transform을
//     좌표에 흡수하거나(consumeTransform) .vec에 실어 런타임에 넘긴다.
//   - 크기: `TextNode.computeTextConfig`가 `attributes.fontSize`를 **그대로** 적는다
//     — 어떤 transform도 반영하지 않는다.
//   흡수 판정은 `AffineMatrix.encodableInRect`(= `a>0 && b==0 && c==0 && d>0 &&
//   _m4_10==a`)인데, transform 파서가 `scale(...)`에서는 _m4_10을 a와 같이 키우고
//   `matrix(...)`에서는 1.0으로 고정한다(svg/parsers.dart). 즉 **오너가 같은 배치를
//   scale()로 쓰느냐 matrix()로 쓰느냐에 따라 글자 크기가 배율만큼 달라진다.**
//
// 종전 파이프라인은 이 우연에 맞춘 보정을 쌓았다 — 전역 맵 스케일 k를 모든
// font-size에 선곱(normalizeTextBaselineAndScale)하고, 그 규칙이 깨지는 종점 칩만
// 면제 표식(data-basemap-chip-font-exempt)으로 빼는 식(foldTerminalChipScale).
// 실측 결과 수도권에서 **회전 성분이 남은 텍스트 12건**은 흡수가 일어나지 않아
// 런타임이 스케일을 한 번 더 적용, 의도 크기의 0.455배(≈4.8배 작게)로 렌더됐다.
//
// [수정] 보정 대신 **SVG 의미론을 마크업에 펼친다**. 각 `<text>`의 조상+자신
// transform 합성 M을 M = TR·S(평행이동·회전 TR, 균일 스케일 S=s)로 분해하고
//   ① 좌표(x·y·dx·dy, 자손 tspan 포함)를 s배,
//   ② font-size·stroke-width를 s배,
//   ③ 요소 자신의 transform을 `A⁻¹·TR`(A=조상 합성)로 바꿔 **유효 행렬에서 스케일
//      성분을 제거**한다.
// 결과 행렬에 스케일이 없으므로 컴파일러가 흡수하든(좌표만 이동) 싣든(런타임이 TR을
// 적용) 렌더가 같다 — "fontSize에 transform이 반영되지 않는" 버그가 작동할 여지가
// 사라진다. 수학적 동치이고 맞춘 계수가 없다.
// s=1인 텍스트(부산·대구·대전·광주 전량)는 아예 손대지 않아 산출 바이트가 불변이다.
// 균일 스케일이 아니거나(비균일·기울임) 반전(det≤0)이면 이 동치 변환이 성립하지
// 않으므로 던진다 — 조용히 어긋난 렌더를 배포하지 않는다.

// ── dominant-baseline 전개(#2068, 2026-07-26) ────────────────────────────────
//
// 컴파일러는 dominant-baseline을 읽지 않고, 런타임(vector_graphics 1.2.2)은 언제나
// alphabetic baseline에 그린다(listener.dart `_flushPendingTextChunk`의
// `dy - paragraph.alphabeticBaseline`). 종전 구현은 이를 "0.35 × font-size"라는
// **실측으로 맞춘 계수**로 내렸는데, 그 값의 근거는 사양이 아니라 "숫자 잉크 bbox를
// 원 중심에 맞춘 결과"(= cap-height/2, 번들 Pretendard 실측 0.3535em)였다.
//
// 여기서는 사양대로 전개한다. SVG 1.1 §10.9.2: `central` 베이스라인은
// text-before-edge(ascender)와 text-after-edge(descender)의 중점이므로, alphabetic
// baseline 기준 (ascender + descender)/2 만큼 위에 있다. 그 중점을 y에 맞추려면
// baseline을 같은 양만큼 **아래로** 옮기면 된다. `middle`은 x-height의 절반이다.
// 계수는 **참조 서체 파일에서 읽은 메트릭**에서 유도한다(맞춘 값이 아니다):
//   Pretendard unitsPerEm=2048, hhea ascender=1950, descender=-494, sxHeight=1086
//   → central=(1950-494)/2/2048=0.355469em, middle=1086/2/2048=0.265137em
// SVG 1.1에서 `alignment-baseline`은 tspan/tref/altGlyph/textPath에만 적용되고
// `<text>`에는 적용되지 않는다 — 실측상 5권역 tspan에는 baseline 속성이 0건이라
