// SVG 2D 아핀 변환 행렬·경로 좌표·요소 바운딩·여는 태그 편집 유틸리티.

import {
  firstAttr,
  parseSvgLength,
  roundCoord,
} from "../basemap-svg-core.mjs";

export function extractGroup(svgText, groupId) {
  const id = `id="${groupId}"`;
  const idIndex = svgText.indexOf(id);
  if (idIndex < 0) return "";
  const groupStart = svgText.lastIndexOf("<g", idIndex);
  if (groupStart < 0) return "";

  // #2068 오너 v3 반입 실측: 내용이 빈 레이어를 편집기가 자기폐쇄 태그
  // (`<g id="service-tags-layer" ... />`)로 마감하는 경우가 있다(busan v3의
  // service-tags-layer — v1은 같은 빈 레이어를 `<g ...></g>`로 썼다). 아래
  // depth 카운터는 자기폐쇄 태그로 depth를 올리지 않으므로, 이 태그에서
  // 시작하면 depth가 0인 채로 다음 형제 레이어까지 삼켜 첫 `</g>`에서 끊긴다
  // — 그 결과 allow-list 밖 레이어(station-name-labels-layer 등)가 바탕층에
  // 딸려 들어간다. 자기폐쇄 여는 태그면 그 태그 하나가 곧 빈 그룹 전체다.
  const selfClosingGroup = svgText.slice(groupStart).match(/^<g\b[^>]*?\/>/);
  if (selfClosingGroup) return selfClosingGroup[0];

  const groupTags = /<\/?g\b[^>]*>/g;
  groupTags.lastIndex = groupStart;
  let depth = 0;
  let groupEnd = -1;
  for (let match = groupTags.exec(svgText); match; match = groupTags.exec(svgText)) {
    if (match[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) {
        groupEnd = groupTags.lastIndex;
        break;
      }
    } else if (!match[0].endsWith("/>")) {
      depth += 1;
    }
  }
  if (groupEnd < 0) {
    throw new Error(`${groupId}의 닫는 태그를 찾지 못했습니다.`);
  }
  return svgText.slice(groupStart, groupEnd);
}

// id가 rail-service-marks-로 시작하거나, class에 rail-service-marks·service-tag가
// 있거나, data-services 속성이 있는 요소.
const MARK_ID_PATTERN = /logo-ktx|logo-srt|^rail-service-marks-/;
const MARK_CLASS_NAMES = ["rail-service-marks", "service-tag"];

export function isServiceMarkOpenTag(openTag) {
  const id = (openTag.match(/\bid="([^"]*)"/) || [])[1] ?? "";
  const className = (openTag.match(/\bclass="([^"]*)"/) || [])[1] ?? "";
  if (/\bdata-services="/.test(openTag)) return true;
  if (MARK_ID_PATTERN.test(id)) return true;
  if (/logo-ktx|logo-srt/.test(className)) return true;
  return className.split(/\s+/).some((name) => MARK_CLASS_NAMES.includes(name));
}

const MAX_GEOM_RE_CACHE = 128;
const NODE_ATTR_RE_CACHE = new Map();
const SCALE_LENGTH_ATTR_RE_CACHE = new Map();
const SCALE_LENGTH_STYLE_RE_CACHE = new Map();
const SCALE_COORD_ATTR_RE_CACHE = new Map();

function cachedGeomRe(cache, key, factory) {
  let re = cache.get(key);
  if (re === undefined) {
    re = factory(key);
    if (cache.size < MAX_GEOM_RE_CACHE) {
      cache.set(key, re);
    }
  }
  return re;
}

// 속성명 앞을 공백/태그시작으로 앵커한다. `\b`는 `-`와 문자 사이에서도 성립해
// `data-curve-style="round"`(daegu v3 실재)가 `style` 조회에 잡힌다(#2593 리뷰).
export function nodeAttr(node, name) {
  const re = cachedGeomRe(NODE_ATTR_RE_CACHE, name, (k) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`));
  return (node.openTag.match(re) || [])[1];
}

/** 조상(자기 자신 제외) transform 체인을 합성한 행렬. */
export function ancestorMatrixOf(node) {
  const chain = [];
  for (let p = node.parent; p && p.name !== "#root"; p = p.parent) chain.unshift(p);
  let matrix = IDENTITY_MATRIX;
  for (const ancestor of chain) {
    const transform = nodeAttr(ancestor, "transform");
    if (transform) matrix = composeMatrix(matrix, parseTransformChain(transform));
  }
  return matrix;
}

/** 여는 태그와 닫는 태그 사이의 본문 텍스트(자기폐쇄면 빈 문자열). */
export function nodeInnerText(svgText, node) {
  if (node.openTag.endsWith("/>")) return "";
  const innerStart = node.start + node.openTag.length;
  const innerEnd = Math.max(node.end - `</${node.name}>`.length, innerStart);
  return svgText.slice(innerStart, innerEnd);
}

export function nodeBounds(svgText, node, matrix) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const ownTransform = nodeAttr(node, "transform");
  const own = ownTransform
    ? composeMatrix(matrix, parseTransformChain(ownTransform))
    : matrix;
  collectShapeBoundsRecursive(nodeInnerText(svgText, node), own, (x, y) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  });
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

// ── 장식 표장 견본 명시 목록(#2068 리뷰 M5, 2026-07-26) ──────────────────────
//
// 오너 수도권 v4는 헤더 범례용 KTX·SRT 로고 **견본** 2건을 지도 본문 마크 6건과
// **같은 chip 그룹 안**(`rail-service-logo-chip-ktx-srt`)에 담았다 — 컨테이너

/** 조상 transform 속성값들을 바깥→안 순서로 이어 붙인 문자열(없으면 ""). */
export function ancestorTransformValue(node) {
  const values = [];
  for (let p = node.parent; p && p.name !== "#root"; p = p.parent) {
    const transform = nodeAttr(p, "transform");
    if (transform) values.unshift(transform);
  }
  return values.join(" ");
}

export function splitOpenTagEnd(openTag) {
  const withoutBracket = openTag.slice(0, -1).trimEnd();
  const selfClosing = withoutBracket.endsWith("/");
  const head = selfClosing ? withoutBracket.slice(0, -1).trimEnd() : withoutBracket;
  return { head, selfClosing };
}

// compiled-map-coordinate-layer 래퍼의 `scale(k)`에서 k를 파싱한다(없으면 1).
// `scale(x y)` 2값 형식은 첫 값을 쓴다(축정렬 가정과 정합).
export function scaleFromMapTransform(transform) {
  if (!transform) return 1;
  const match = transform.match(/scale\(\s*(-?[\d.]+)/);
  const k = match ? Number(match[1]) : 1;
  return Number.isFinite(k) ? k : 1;
}

// #2068 오너 기준본 전환(2026-07-19) 실측 버그 수정: transform 속성에 여러
// translate(...)가 공백으로 이어 붙은 체인(예: 반복 패치가 누적된
// "translate(a,b) translate(c,d) translate(e,f)")이면 SVG 의미상 전부
// 합산돼야 하는데, .match()는 첫 translate 하나만 읽고 나머지를 버렸다 —
// 라벨 위치가 실제와 크게 어긋나(원종 등 다수가 같은 좌표 근처로 뭉침)
// 오너 라벨 매치율이 650→185로 붕괴하는 회귀를 실측으로 잡았다. .matchAll()
// 로 전부 찾아 합산한다(단순 translate만 조합되는 한 순서 무관하게 합이
// 곧 최종 오프셋 — rotate/scale이 섞이면 이 근사가 깨지지만, 라벨 transform은
// 실측상 translate만 쌓인다).
export function parseTranslate(transformValue) {
  if (!transformValue) return { dx: 0, dy: 0 };
  const matches = [...transformValue.matchAll(/translate\(\s*(-?[\d.]+)[,\s]+(-?[\d.]+)\s*\)/g)];
  if (matches.length === 0) return { dx: 0, dy: 0 };
  let dx = 0;
  let dy = 0;
  for (const m of matches) {
    dx += Number(m[1]);
    dy += Number(m[2]);
  }
  return { dx, dy };
}

// SVG path `d` number 토큰 렉서(#2068 ITX-청춘 chip 반입 대비 파서 강화 —
// 정본). SVG 좌표는 공백/콤마로 구분되지 않고 그냥 이어붙을 수 있다(선행
// 0 생략 + 연접 소수, 예: 벡터 최적화 export가 흔히 내는 ".191.132" =
// 0.191과 0.132 두 숫자). 기존 `/-?\d+\.?\d*/g`(정수부 우선)는 이 표기에서
// "191.132" 하나로 오병합해(정수부를 억지로 채워 넣음) bbox가 크게 부풀거나
// 좌표가 어긋난다 — extract-svg-geometry.mjs의 pathEndpointVertices가 이미
// 쓰는 순서(선택 부호 → 선택 정수부 → 선택 소수부 → 필수 최소 1자리)를
// 공유해 "정수부 없이 소수부만"과 "정수부만"을 모두 정확히 개별 숫자로
// 나눈다: 정수부를 최대한 욕심껏 먼저 소비하고, 소수점 뒤에 최소 1자리가
// 없으면 정규식 엔진이 역추적해 정수부를 한 자리씩 양보하며 재시도한다 —
// 그 결과 "12.34.56"도 12.34·0.56 두 숫자로 올바르게 분리된다(수동 검증:
// 이 파일의 compile-basemap-vec.test.mjs 참고). 지수 표기(e/E)도 지원.
export const SVG_NUMBER_TOKEN_RE = /-?\d*\.?\d+(?:[eE][+-]?\d+)?/g;
const PATH_COMMAND_OR_NUMBER_RE = new RegExp(`[a-zA-Z]|${SVG_NUMBER_TOKEN_RE.source}`, "g");

/** path `d`(또는 임의 좌표 나열 문자열)에서 숫자 토큰만 뽑는다(위 렉서). */
export function parseSvgNumbers(d) {
  return [...d.matchAll(SVG_NUMBER_TOKEN_RE)].map((m) => Number(m[0]));
}

// 커맨드별 인자 개수(#2068 ITX-청춘 chip 반입 대비 정본). collectShapeBounds의
// 기존 "커맨드 무시, 숫자 2개씩 짝짓기" 간이 파서는 KTX/SRT/rail chip 로고가
// 전부 M/L/C(2·2·6개 인자, 항상 2의 배수)만 쓰는 절대좌표 path라 우연히
// 맞았다. ITX-청춘 로고는 A(호, 7개 인자 — rx ry x축회전 large-arc sweep x y,
// 마지막 2개만 좌표)와 상대좌표 명령(소문자, 현재점 기준 델타)을 함께 쓴다 —
// 숫자를 그냥 2개씩 짝지으면 A의 비좌표 인자(rx/ry/플래그)가 좌표로 오인되며
// 그 뒤 전체 인자 정렬이 밀리고, 상대좌표 델타를 절대좌표인 양 그대로 쓰면
// 도형이 원점 근처로 뭉친다 — 그 결과 bbox가 실제보다 훨씬 크게 부풀었다
// (헤드리스 렌더·실측 대조로 발견: ITX 로고 자체 bbox가 viewBox 300 대비
// 590 높이로 나옴). 아래 표는 각 커맨드의 인자 개수(좌표쌍 여부와 무관하게
// 정확한 인자 소비량만 규정) — A는 좌표가 아닌 5개를 건너뛰고 마지막 (x,y)만
// 좌표로 낸다.
const PATH_COMMAND_ARITY = {
  M: 2, L: 2, T: 2, // (x y)
  H: 1, V: 1, // (x) / (y)
  C: 6, S: 4, Q: 4, // (cp... x y) — 좌표쌍 전부 좌표로 취급(제어점 포함 보수적 bbox)
  A: 7, // rx ry x-rot large-arc sweep x y — 좌표는 마지막 (x,y)뿐
  Z: 0,
};

/**
 * path `d`를 명령 인식 파서로 순회하며 실제 도형 좌표(절대화됨)만 [visit]에
 * 넘긴다. curve 제어점(C/S/Q)은 여전히 좌표로 방문해 기존의 "보수적으로
 * 넉넉한 bbox" 방향을 유지하되, A의 반지름·플래그 인자와 상대좌표 누적은
 * 정확히 처리한다(extract-svg-geometry.mjs의 pathEndpointVertices와 동일한
 * 커맨드·상대/절대 처리 원리 — 그쪽은 끝점만, 이쪽은 제어점도 포함).
 */
function visitPathCoordinates(d, visit) {
  const tokens = d.match(PATH_COMMAND_OR_NUMBER_RE) || [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    const c = cmd.toUpperCase();
    const rel = cmd === cmd.toLowerCase();
    if (c === "Z") {
      cx = startX;
      cy = startY;
      continue;
    }
    if (c === "H") {
      cx = (rel ? cx : 0) + num();
      visit(cx, cy);
      continue;
    }
    if (c === "V") {
      cy = (rel ? cy : 0) + num();
      visit(cx, cy);
      continue;
    }
    if (c === "A") {
      num();
      num();
      num();
      num();
      num(); // rx ry x-rot large-arc sweep — 좌표 아님, 건너뜀.
      cx = (rel ? cx : 0) + num();
      cy = (rel ? cy : 0) + num();
      visit(cx, cy);
      continue;
    }
    const pairCount = (PATH_COMMAND_ARITY[c] ?? 2) / 2;
    if (!Number.isInteger(pairCount)) break; // 알 수 없는 커맨드 방어.
    for (let p = 0; p < pairCount; p += 1) {
      const isLast = p === pairCount - 1;
      const x = (rel ? cx : 0) + num();
      const y = (rel ? cy : 0) + num();
      visit(x, y);
      if (isLast) {
        cx = x;
        cy = y;
        if (c === "M") {
          startX = cx;
          startY = cy;
          cmd = rel ? "l" : "L"; // 후속 좌표쌍은 lineto(SVG 스펙).
        }
      }
    }
  }
}

// 2D 아핀 [a,b,c,d,e,f]: x'=a*x+c*y+e, y'=b*x+d*y+f. SVG transform 속성 합성 관례.
export const IDENTITY_MATRIX = [1, 0, 0, 1, 0, 0];

export function composeMatrix(A, B) {
  const [a1, b1, c1, d1, e1, f1] = A;
  const [a2, b2, c2, d2, e2, f2] = B;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function applyMatrix([a, b, c, d, e, f], x, y) {
  return [a * x + c * y + e, b * x + d * y + f];
}

/**
 * `translate(dx,dy)`·`matrix(a,b,c,d,e,f)`·`scale(sx[,sy])` 체인을 순서대로
 * 합성한 단일 행렬. scale 누락 시 로고 내부 path 로컬 좌표(수백~수천 단위)가
 * 거의 미스케일된 채로 절대화돼 바운딩박스가 터무니없이 커진다(#2068 마감
 * 라운드 실측: 센텀·태화강·공항 KTX/AIR 로고가 `scale(0.036)`류를 쓴다).
 */
// 이 체인 파서가 아는 transform 함수. 그 밖(skewX·skewY 등)을 만나면 조용히
// 항등 취급하지 않고 실패한다(#2068 리뷰): 표장 obstacle bbox는 게이트가
// 교차 검증할 수단이 없어서, 무시된 변환 하나가 회피 영역을 통째로 엉뚱한 곳에
// 놓아도 label overlap 게이트는 green으로 통과한다. 잘못된 좌표가 아니라 빌드
// 실패로 드러나야 한다.
//
// #2068 SVG 충실도(2026-07-26): rotate를 "미지원 → throw"에서 **정확한 회전
// 행렬 지원**으로 승격한다. 오너 부산 v3 재수정본이 환승 심벌·종점 배지에
// rotate(±90,cx,cy)를 쓰고(실측 5건), 이후 도입하는 표장 전수 수집·장식 레이어
// bbox 판정이 그 요소들을 지나가므로, throw로 두면 정상 소스에서 빌드가 죽는다.
// rotate(a)와 rotate(a,cx,cy) 두 형식 모두 SVG 스펙대로 translate·rotate·
// translate⁻¹로 합성한다(항등 취급이 아니라 실제 계산 — 조용한 오차 없음).
const SUPPORTED_TRANSFORM_FUNCTIONS = new Set([
  "translate",
  "matrix",
  "scale",
  "rotate",
]);

export function parseTransformChain(transformValue) {
  let M = IDENTITY_MATRIX;
  if (!transformValue) return M;
  for (const m of transformValue.matchAll(/([A-Za-z]+)\s*\(([^)]*)\)/g)) {
    const fn = m[1];
    if (!SUPPORTED_TRANSFORM_FUNCTIONS.has(fn)) {
      throw new Error(
        `지원하지 않는 transform 함수 ${fn}(...)입니다 — 조용히 무시하지 않고 실패합니다: "${transformValue}"`,
      );
    }
    const args = m[2]
      .trim()
      .split(/[,\s]+/)
      .map(Number);
    let T;
    if (fn === "translate") {
      T = [1, 0, 0, 1, args[0], args[1] ?? 0];
    } else if (fn === "scale") {
      const sx = args[0];
      const sy = args[1] ?? sx;
      T = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate") {
      const radians = (args[0] * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const rotation = [cos, sin, -sin, cos, 0, 0];
      T =
        args.length >= 3
          ? composeMatrix(
              composeMatrix([1, 0, 0, 1, args[1], args[2]], rotation),
              [1, 0, 0, 1, -args[1], -args[2]],
            )
          : rotation;
    } else {
      T = args;
    }
    M = composeMatrix(M, T);
  }
  return M;
}

// obstacle 좌표계 정합(#2068 수도권 표장 마감) — service-tags-layer·
// rail-transfer-layer는 seoul처럼 main-map-scaled-layer(scale(k)+translate) 안에
// 중첩될 수 있다(예: seoul k=0.455). 그 안의 표장은 SVG 저자 좌표(로컬, pre-scale)
// 로 쓰여 있으므로, extractOwnerLabels와 동일한 공식(로컬×mapScale+mapTranslate)
// 으로 최종 라벨·vec 좌표계(라벨 sidecar·route_map_positions와 공유하는 좌표계)
// 로 변환해야 게이트가 참조하는 라벨·노드 위치와 정합한다. main-map-scaled-layer가
// 없는 권역(busan·daegu·daejeon·gwangju)은 mapScale=1·mapTranslate=(0,0)이라
// 항등 변환 — 기존 obstacle 좌표는 완전히 불변이다(회귀 테스트로 실증).

export function composeTransformValues(...values) {
  return values.filter(Boolean).join(" ");
}

// 표장 레이어(service-tags-layer·rail-transfer-layer) `<g>` 슬라이스.
//
// #2068 오너 v3 리뷰 지적(2026-07-25): extractGroup(:115)과 같은 결함이 표장
// 추출기 두 곳에 복제돼 있었다 — 여는 태그를 `/<g\b|<\/g>/`(태그 접두만)로 세어
// **자기폐쇄 `<g …/>`도 depth를 올려** 균형이 영구히 깨진다. 그러면 layerEnd를
// 못 찾고 조용히 `return []`이 되어 **표장 회피 목록이 통째로 사라져도 게이트가
// green**이다(라벨이 KTX·SRT 로고 위에 얹혀도 아무도 못 잡는다). 세 가지를
// 고친다:
//   1) 레이어 여는 태그 자체가 자기폐쇄면 그 태그가 곧 빈 레이어다(표장 0건).
//   2) depth는 자기폐쇄가 아닌 여는 태그에서만 올린다(extractGroup과 동일 규칙).
//   3) 닫는 태그를 못 찾으면 빈 배열이 아니라 **명시 실패(throw)** — 회피 목록
//      소실을 조용히 통과시키지 않는다(fail-closed).
// 레이어가 아예 없는 권역은 null(정상 — 호출부가 빈 배열을 낸다).
// [startIndex]의 여는 `<g>` 태그에 대응하는 `</g>` 끝 인덱스(자기폐쇄면 그 태그
// 끝). depth는 자기폐쇄가 아닌 여는 태그에서만 올린다 — `/<g\b|<\/g>/`처럼 태그
// 접두만 세면 자기폐쇄 `<g …/>`가 균형을 깨고, 깨진 스캔을 조용한 continue나
// 부분 슬라이스로 넘기면 표장이 목록에서 사라지거나 다음 형제까지 삼킨 과대
// bbox가 된다. 균형을 못 찾으면 실패한다(fail-closed).
//
// 표장 레이어·표장 블록·중첩 <g> 세 층위가 모두 이 함수를 쓴다. 다만 공개
// 진입점(extractServiceTagObstacles·extractRailTransferChipObstacles)으로는
// 블록 층위의 throw에 도달할 수 없다 — 레이어 슬라이스가 균형을 이룬 시점에
// 그 안은 well-nested가 보장되므로, 블록이 닫히지 않은 입력은 레이어 스캔이
// 먼저 잡는다(실측: 블록 미종료·중첩 2중 미종료·잉여 </g> 배치를 모두 시도해도
// 예외 메시지가 항상 레이어 층위였다). 블록·중첩 층위 가드는 그래서 이 함수를
// 직접 호출하는 단위 테스트로 고정한다.
export function matchingGroupEnd(text, startIndex, context) {
  const openTag = text.slice(startIndex).match(/^<g\b[^>]*>/)?.[0];
  if (!openTag) {
    throw new Error(`${context}의 여는 <g> 태그를 해석하지 못했습니다.`);
  }
  if (openTag.endsWith("/>")) return startIndex + openTag.length;

  const tagRe = /<g\b[^>]*>|<\/g>/g;
  tagRe.lastIndex = startIndex;
  let depth = 0;
  for (let m = tagRe.exec(text); m; m = tagRe.exec(text)) {
    if (m[0].startsWith("</")) {
      depth -= 1;
      if (depth === 0) return tagRe.lastIndex;
    } else if (!m[0].endsWith("/>")) {
      depth += 1;
    }
  }
  throw new Error(
    `${context}의 닫는 태그를 찾지 못했습니다 — 조용히 건너뛰지 않고 실패합니다.`,
  );
}

export function collectShapeBoundsRecursive(text, matrix, visit) {
  const nestedGroupRe = /<g\b[^>]*>/g;
  let cursor = 0;
  let m;
  while ((m = nestedGroupRe.exec(text))) {
    if (m.index < cursor) continue;
    collectShapeBounds(text.slice(cursor, m.index), matrix, visit);
    const openTag = m[0];
    const childTransform = firstAttr(openTag, "transform");
    const childMatrix = childTransform
      ? composeMatrix(matrix, parseTransformChain(childTransform))
      : matrix;
    const innerEnd = matchingGroupEnd(
      text,
      m.index,
      `중첩 <g>(${firstAttr(openTag, "id") ?? "id 없음"})`,
    );
    // 자기폐쇄 <g …/>는 내용이 없다 — 도형 없이 건너뛴다(부분 슬라이스 폴백 금지).
    if (!openTag.endsWith("/>")) {
      const innerBody = text.slice(
        m.index + openTag.length,
        innerEnd - "</g>".length,
      );
      collectShapeBoundsRecursive(innerBody, childMatrix, visit);
    }
    cursor = innerEnd;
    nestedGroupRe.lastIndex = innerEnd;
  }
  collectShapeBounds(text.slice(cursor), matrix, visit);
}

/**
 * [text] 안의 <path d>/<circle>/<rect> 좌표를 [matrix]로 절대화해 [visit]에
 * 넘긴다. 도형 태그 자체에 `transform`이 직접 붙은 경우(예: 부산 공항 AIR
 * 픽토그램 `<path transform="matrix(...)">`, `<g>` 래핑 없이 도형 태그
 * 자체에 스케일이 온다)도 [matrix]와 합성해 반영한다.
 */
export function collectShapeBounds(text, matrix, visit) {
  // path는 커맨드 인식 파서(visitPathCoordinates)로 절대좌표를 정확히
  // 추적하되, curve 제어점까지 좌표로 방문해 실제 외곽보다 넉넉한(장애물
  // 회피에는 안전한 방향) bbox를 낸다 — A(호)의 비좌표 인자·상대좌표
  // 누적은 정확히 처리한다(#2068 ITX-청춘 chip: 절대/상대 혼용 + arc 사용).
  for (const pm of text.matchAll(/<path\b[^>]*\/?>/g)) {
    const tag = pm[0];
    const d = firstAttr(tag, "d");
    if (!d) continue;
    const pathTransform = firstAttr(tag, "transform");
    const pathMatrix = pathTransform
      ? composeMatrix(matrix, parseTransformChain(pathTransform))
      : matrix;
    visitPathCoordinates(d, (px, py) => {
      const [x, y] = applyMatrix(pathMatrix, px, py);
      visit(x, y);
    });
  }
  for (const cm of text.matchAll(/<circle\b[^>]*\/?>/g)) {
    const tag = cm[0];
    const cx = Number(firstAttr(tag, "cx"));
    const cy = Number(firstAttr(tag, "cy"));
    const r = Number(firstAttr(tag, "r"));
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r)) {
      continue;
    }
    const shapeTransform = firstAttr(tag, "transform");
    const shapeMatrix = shapeTransform
      ? composeMatrix(matrix, parseTransformChain(shapeTransform))
      : matrix;
    for (const [dx, dy] of [
      [-r, 0],
      [r, 0],
      [0, -r],
      [0, r],
    ]) {
      const [x, y] = applyMatrix(shapeMatrix, cx + dx, cy + dy);
      visit(x, y);
    }
  }
  for (const rm of text.matchAll(/<rect\b[^>]*\/?>/g)) {
    const tag = rm[0];
    const x = Number(firstAttr(tag, "x"));
    const y = Number(firstAttr(tag, "y"));
    const w = Number(firstAttr(tag, "width"));
    const h = Number(firstAttr(tag, "height"));
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(w) ||
      !Number.isFinite(h)
    ) {
      continue;
    }
    const shapeTransform = firstAttr(tag, "transform");
    const shapeMatrix = shapeTransform
      ? composeMatrix(matrix, parseTransformChain(shapeTransform))
      : matrix;
    for (const [px, py] of [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ]) {
      const [ax, ay] = applyMatrix(shapeMatrix, px, py);
      visit(ax, ay);
    }
  }
}

// <style> 블록에서 .station-label-<role> { ... font-size:<n>px ... } 규칙을
// role → local px 맵으로 읽는다(gwangju처럼 인라인 font-size가 없는 경우 폴백).

/** 선언된 길이를 parseSvgLength로 읽는다. 문법에 맞지 않거나 유한하지 않으면 던진다. */
export function parseLengthOrThrow(raw, property, describe) {
  const length = parseSvgLength(raw);
  if (length == null) {
    throw new Error(`${describe}: ${property} "${String(raw).trim()}"를 해석하지 못했습니다.`);
  }
  return length;
}

/**
 * 여는 태그의 길이 property(font-size·stroke-width·letter-spacing)를 factor배 한다(px 접미사와
 * 쓴 대소문자 유지). 선언된 값이 길이 문법(parseSvgLength)에 맞지 않으면 던진다.
 */
export function scaleLengthDeclaration(openTag, property, factor, describe) {
  const scaleWritten = (written) => {
    const length = parseLengthOrThrow(written, property, describe);
    const unit = length.unit && written.trim().slice(-length.unit.length);
    return written.replace(/\S(?:.*\S)?/s, `${roundCoord(length.number * factor)}${unit}`);
  };
  const attrRe = cachedGeomRe(
    SCALE_LENGTH_ATTR_RE_CACHE,
    property,
    (k) => new RegExp(String.raw`(\s${k}=")([^"]*)(")`),
  );
  const styleRe = cachedGeomRe(
    SCALE_LENGTH_STYLE_RE_CACHE,
    property,
    (k) => new RegExp(String.raw`(^|;)(\s*${k}\s*:)([^;]*)`),
  );
  const result = openTag.replace(
    attrRe,
    (_m, head, written, tail) => `${head}${scaleWritten(written)}${tail}`,
  );
  return result.replace(/\sstyle="([^"]*)"/, (_m, styleValue) => {
    const scaled = styleValue.replace(
      styleRe,
      (_sm, head, label, written) => `${head}${label}${scaleWritten(written)}`,
    );
    return ` style="${scaled}"`;
  });
}

/** 여는 태그의 좌표 property를 factor배 한다(단일 토큰 전제 — 리스트는 앞 단계가 해소). */
export function scaleCoordinateDeclaration(openTag, name, factor) {
  const coordRe = cachedGeomRe(
    SCALE_COORD_ATTR_RE_CACHE,
    name,
    (k) => new RegExp(`\\s${k}="(-?[\\d.]+)"`),
  );
  return openTag.replace(
    coordRe,
    (_m, value) => ` ${name}="${roundCoord(Number(value) * factor)}"`,
  );
}

/**
 * 여는 태그가 선언한 font-size(로컬 단위). 선언이 없거나 `inherit`면 null이고, 선언했는데
 * 길이 문법(parseSvgLength)에 맞지 않으면 다른 값으로 대체하지 않고 던진다.

/** 여는 태그 교체 편집 목록을 순서대로 단일 패스로 적용한다. */
export function applyOpenTagEdits(svgText, edits) {
  if (edits.length === 0) return svgText;
  const sorted = [...edits].sort((a, b) => a.start - b.start);
  const parts = [];
  let cursor = 0;
  for (const edit of sorted) {
    if (edit.start > cursor) {
      parts.push(svgText.slice(cursor, edit.start));
    }
    parts.push(edit.openTag);
    cursor = edit.start + edit.length;
  }
  if (cursor < svgText.length) {
    parts.push(svgText.slice(cursor));
  }
  return parts.join("");
}

/** 2×3 아핀 행렬의 역행렬. 특이 행렬이면 던진다. */
export function invertMatrix(matrix) {
  const [a, b, c, d, e, f] = matrix;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new Error(`역행렬이 없는 transform입니다: matrix(${matrix.join(",")})`);
  }
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
}

/** M = TR·S(균일 스케일 s)로 분해한다. 균일 스케일이 아니면 던진다. */
export function decomposeUniformScale(matrix, describe) {
  const [a, b, c, d, e, f] = matrix;
  const sx = Math.hypot(a, b);
  const sy = Math.hypot(c, d);
  const det = a * d - b * c;
  const tolerance = 1e-9 * Math.max(sx, sy, 1);
  if (
    !(sx > 0) ||
    !(sy > 0) ||
    det <= 0 ||
    Math.abs(sx - sy) > tolerance ||
    Math.abs(a * c + b * d) > tolerance * Math.max(sx, sy)
  ) {
    throw new Error(
      `${describe}: 균일 스케일이 아닌 transform(matrix(${matrix
        .map((v) => Number(v.toFixed(6)))
        .join(",")}))이라 텍스트 크기를 SVG와 동치로 펼칠 수 없습니다 ` +
        "— 조용히 어긋난 렌더를 내지 않고 실패합니다.",
    );
  }
  return { scale: sx, translateRotate: [a / sx, b / sx, c / sx, d / sx, e, f] };
}

/**
 * 닮음 행렬을 `translate(...) rotate(...) scale(...)` 원시 함수열로 직렬화한다.
 *
 * `matrix(...)`로 쓰지 않는 이유는 컴파일러 내부 상태 때문이다:
 * `AffineMatrix`는 z축 성분 `_m4_10`을 따로 추적하는데 `_parseSvgMatrix`는 이를
 * **1.0으로 고정**하고 `_parseSvgScale`은 x 배율만큼 키운다(svg/parsers.dart).
 * `encodableInRect`가 `_m4_10 == a`를 요구하므로, matrix()로 쓰면 축정렬 텍스트도
 * 흡수 대상에서 빠져 텍스트마다 4×4 행렬(128B)이 .vec에 실린다. 원시 함수열로
 * 쓰면 스케일 추적이 일관돼 축정렬 텍스트는 좌표로 흡수되고 회전 텍스트만
 * 행렬을 싣는다 — 렌더 결과는 어느 쪽이든 같고(둘 다 동치) 산출만 작아진다.
 * 10자리 고정 소수라 결정적이다.
 */
export function serializeSimilarity(matrix, describe) {
  const { scale } = decomposeUniformScale(matrix, describe);
  const round = (value) => Number(value.toFixed(10));
  const degrees = (Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI;
  const parts = [];
  if (round(matrix[4]) !== 0 || round(matrix[5]) !== 0) {
    parts.push(`translate(${round(matrix[4])},${round(matrix[5])})`);
  }
  if (round(degrees) !== 0) parts.push(`rotate(${round(degrees)})`);
  if (round(scale) !== 1) parts.push(`scale(${round(scale)})`);
  return parts.length ? parts.join(" ") : "translate(0,0)";
}

export function isIdentityMatrix(matrix) {
  return matrix.every(
    (value, index) => Math.abs(value - IDENTITY_MATRIX[index]) < 1e-12,
  );
}

// 여는 태그에 property="value"를 덧붙인다(자기폐쇄 여부 유지).
export function withProperty(openTag, property, value) {
  const { head, selfClosing } = splitOpenTagEnd(openTag);
  return `${head} ${property}="${value}"${selfClosing ? " />" : ">"}`;
}

export function stripImportantSuffix(rawValue) {
  const trimmed = rawValue.trim();
  return trimmed.endsWith("!important")
    ? trimmed.slice(0, -"!important".length).trimEnd()
    : trimmed;
}

export function firstCoordinateToken(value) {
  if (value == null) return null;
  const first = value.trim().split(/[\s,]+/)[0];
  return first === "" ? null : first;
}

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

export function mapWrapperTransform(svgText) {
  const parts = [];
  for (const pattern of MAP_WRAPPER_TRANSFORM_PATTERNS) {
    const transform = svgText.match(pattern)?.[1];
    if (transform) parts.push(transform);
  }
  return parts.length ? parts.join(" ") : undefined;
}

export function mapScaleAndTranslateFrom(svgText) {
  const mapTransform = mapWrapperTransform(svgText);
  return {
    mapScale: scaleFromMapTransform(mapTransform),
    mapTranslate: parseTranslate(mapTransform),
  };
}
