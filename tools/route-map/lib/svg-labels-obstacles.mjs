// SVG 래퍼·표장·장애물(obstacle) 추출 및 오너 라벨 재수출.

import { buildSvgTree } from "../basemap-svg-core.mjs";
import {
  ancestorMatrixOf,
  ancestorTransformValue,
  collectShapeBoundsRecursive,
  composeTransformValues,
  isServiceMarkOpenTag,
  mapScaleAndTranslateFrom,
  matchingGroupEnd,
  nodeAttr,
  nodeBounds,
  parseTransformChain,
} from "./svg-transform-geometry.mjs";
import { isHiddenNode } from "./svg-hidden-paint-order.mjs";

export {
  extractOwnerLabels,
  markLineTerminalBadgeEntries,
  ownerLabelStationKey,
} from "./svg-owner-labels.mjs";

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
// 여기 적은 compiler 1.2.6은 그 의미 해석을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
export function extractMapSvg(svgText) {
  if (!/<svg\b[^>]*>/.test(svgText)) {
    throw new Error("SVG 루트 태그를 찾지 못했습니다.");
  }
  return svgText;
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
