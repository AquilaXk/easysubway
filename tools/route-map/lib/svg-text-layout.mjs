// SVG 텍스트 레이아웃 정규화(font-weight 매칭·OpenType 메트릭·좌표 리스트·baseline·스케일 평탄화·위치 완결).

import {
  buildSvgTree,
  declaredStyleOrAttr,
  firstAttr,
  inheritedStyleOrAttr,
  readReferenceFontBytes,
  REFERENCE_TEXT_FACES,
  REFERENCE_TEXT_FONT_WEIGHTS,
  roundCoord,
  TEXT_PROPERTY_INITIAL_VALUES,
} from "../basemap-svg-core.mjs";
import { isVisiblePaint } from "./svg-hidden-paint-order.mjs";
import {
  ancestorMatrixOf,
  applyOpenTagEdits,
  composeMatrix,
  decomposeUniformScale,
  firstCoordinateToken,
  invertMatrix,
  isIdentityMatrix,
  parseLengthOrThrow,
  parseTransformChain,
  scaleCoordinateDeclaration,
  scaleLengthDeclaration,
  serializeSimilarity,
  splitOpenTagEnd,
  withProperty,
} from "./svg-transform-geometry.mjs";

// ── font-weight: CSS Fonts 4 폰트 매칭(#2068 오너 지적, 2026-07-26) ──────────
//
// 오너 SVG는 650·720·750·760·780·850 같은 **비 100배수** font-weight를 쓴다.
// vector_graphics_compiler 1.2.6의 `parseFontWeight`는 100 배수 문자열만 받고
// 나머지는 `StateError`로 던진다 — 그래서 컴파일 입력에서 값을 확정해야 한다.
// 여기 적은 compiler 1.2.6은 그 동작을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
//
// 종전 구현은 `Math.round(n/100)*100`(가장 가까운 100배수)이었다. 이는 CSS 사양이
// 아니라 임의 반올림이라 원본 의미를 잃는다: 720은 이 규칙에서 700이 되지만,
// CSS Fonts 4 §5.2 폰트 매칭은 "목표가 500 초과면 **목표 이상**의 굵기를 오름차순
// 우선"이라 실제 렌더 페이스는 800이다. 즉 준수 렌더러(브라우저·Inkscape)와
// 우리 산출물이 서로 다른 페이스를 골랐다.
//
// 여기서는 사양의 매칭 알고리즘을 **참조 Pretendard 페이스 집합**에 그대로
// 적용해, 준수 렌더러가 고를 페이스의 굵기를 확정 값으로 적는다. 실측 계수가
// 아니라 사양 + 참조 페이스 목록에서 유도된 값이다.
// 참조 페이스 집합과 바이트 검증은 basemap-svg-core.mjs에 있고, 게이트
// (basemap-font-weight-gate.test.mjs)가 컴파일 입력이 이 집합 안에서만 확정되는지
// 지킨다. 매칭이 불가능하면(참조 굵기 0건 등) 조용히 넘기지 않고 던진다.
/**
 * CSS Fonts 4 §5.2 "font-weight 매칭"을 [available]에 적용한다.
 *   - 목표가 정확히 있으면 그것.
 *   - 400 ≤ 목표 ≤ 500: 목표 이상 500 이하 오름차순, 그다음 목표 미만 내림차순,
 *     그다음 500 초과 오름차순.
 *   - 목표 < 400: 목표 미만 내림차순, 그다음 목표 초과 오름차순.
 *   - 목표 > 500: 목표 초과 오름차순, 그다음 목표 미만 내림차순.
 */
export function matchFontWeight(target, available = REFERENCE_TEXT_FONT_WEIGHTS) {
  const pool = [...new Set(available)].sort((a, b) => a - b);
  if (pool.length === 0) {
    throw new Error("font-weight 매칭 대상(참조 굵기)이 비어 있습니다.");
  }
  if (pool.includes(target)) return target;
  const below = pool.filter((w) => w < target).sort((a, b) => b - a);
  const above = pool.filter((w) => w > target).sort((a, b) => a - b);
  const order = [];
  if (target >= 400 && target <= 500) {
    // 400~500: 목표 이상 500 이하를 오름차순 → 목표 미만 내림차순 → 500 초과 오름차순.
    order.push(
      ...above.filter((weight) => weight <= 500),
      ...below,
      ...above.filter((weight) => weight > 500),
    );
  } else if (target < 400) {
    order.push(...below, ...above);
  } else {
    order.push(...above, ...below);
  }
  const matched = order.find((w) => pool.includes(w));
  if (matched == null) {
    throw new Error(`font-weight ${target}에 매칭되는 참조 굵기가 없습니다.`);
  }
  return matched;
}

// 키워드 → 수치(CSS Fonts 4). 상대 키워드(bolder/lighter)는 상속 문맥이 필요해
// 지원하지 않는다 — 등장하면 던진다(현행 5권역 소스에는 0건).
const FONT_WEIGHT_KEYWORDS = new Map([
  ["normal", 400],
  ["bold", 700],
]);

/** 선언된 font-weight 값을 참조 페이스 굵기 문자열로 확정한다. */
export function resolveFontWeightValue(raw) {
  const value = String(raw).trim();
  if (FONT_WEIGHT_KEYWORDS.has(value)) {
    return String(matchFontWeight(FONT_WEIGHT_KEYWORDS.get(value)));
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 1000) {
    throw new Error(
      `지원하지 않는 font-weight 값입니다: "${raw}". CSS Fonts 4는 1~1000 정수 ` +
        "또는 normal/bold만 허용합니다 — 조용히 반올림하지 않고 실패합니다.",
    );
  }
  return String(matchFontWeight(n));
}

/** 마크업 전체의 font-weight(속성형·style 선언형)를 참조 페이스 굵기로 확정한다. */
export function resolveFontWeights(markup) {
  return markup
    .replace(
      /font-weight="([^"]+)"/g,
      (_m, v) => `font-weight="${resolveFontWeightValue(v)}"`,
    )
    .replace(
      /font-weight:\s*([^;"}]+)/g,
      (_m, v) => `font-weight:${resolveFontWeightValue(v)}`,
    );
}

// ── `.vec` 텍스트 형식이 담지 못하는 글자 간격·스타일 property(#2593 리뷰, #1488) ─────────
//
// `.vec` 텍스트 형식에는 letter-spacing·word-spacing·font-style 자리가 없다. 윤곽선 변형은
// 라벨을 윤곽선으로 굽기 때문에(outline-basemap-text.mjs) 이 값들은 텍스트 draw가
// 아니라 윤곽선 단계가 읽는다. 캐스케이드는 유효값을 요소에 그대로 인라인하고, 윤곽선
// 단계가 letter-spacing을 배치에 쓰고 초기값이 아닌 word-spacing·font-style은 던진다.
// 텍스트 변형(#1495)에서는 인코딩에서 사라지므로 unrepresentableTextDeclarations가 센다.
export const VEC_UNCARRIED_TEXT_PROPERTIES = new Set([
  "letter-spacing",
  "word-spacing",
  "font-style",
]);

// `<text>`의 dominant-baseline만 유효하다. 모르는 값은 던진다.

// 참조 서체 파일은 mobile 픽스처가 아니라 data 레포가 소유한다(mobile #504가 번들
// Pretendard를 지웠다). 메트릭은 Regular에서 읽는다. 다섯 페이스의 hhea ascender·
// descender와 OS/2 sxHeight가 같아(1950·-494·1086) 어느 굵기에도 같은 baseline
// 오프셋이 맞다.
export const TEXT_FONT_FILE = REFERENCE_TEXT_FACES.get(400).file;
export const TEXT_FONT_SHA256 = REFERENCE_TEXT_FACES.get(400).sha256;

/**
 * OpenType(head·hhea·OS/2) 메트릭을 읽는다. sfnt 테이블 디렉터리만 파싱한다.
 * 참조 서체 바이트가 고정 digest와 다르면 던진다.
 */
export function readOpenTypeMetrics(fontPath, expectedSha256 = TEXT_FONT_SHA256) {
  const buffer = readReferenceFontBytes(fontPath, expectedSha256);
  const tableCount = buffer.readUInt16BE(4);
  const offsets = new Map();
  for (let index = 0; index < tableCount; index += 1) {
    const entry = 12 + index * 16;
    offsets.set(
      buffer.toString("ascii", entry, entry + 4),
      buffer.readUInt32BE(entry + 8),
    );
  }
  for (const table of ["head", "hhea", "OS/2"]) {
    if (!offsets.has(table)) {
      throw new Error(`${fontPath}: ${table} 테이블이 없어 메트릭을 읽을 수 없습니다.`);
    }
  }
  const head = offsets.get("head");
  const hhea = offsets.get("hhea");
  const os2 = offsets.get("OS/2");
  const unitsPerEm = buffer.readUInt16BE(head + 18);
  const os2Version = buffer.readUInt16BE(os2);
  if (unitsPerEm <= 0) throw new Error(`${fontPath}: unitsPerEm이 유효하지 않습니다.`);
  if (os2Version < 2) {
    throw new Error(`${fontPath}: OS/2 v${os2Version}에는 sxHeight가 없습니다.`);
  }
  return {
    unitsPerEm,
    ascender: buffer.readInt16BE(hhea + 4),
    descender: buffer.readInt16BE(hhea + 6),
    xHeight: buffer.readInt16BE(os2 + 86),
  };
}

export const TEXT_FONT_METRICS = readOpenTypeMetrics(TEXT_FONT_FILE);

/**
 * dominant-baseline 값 → alphabetic baseline을 **아래로** 옮길 비율(em 단위).
 * 사양 밖 값은 조용히 무시하지 않고 던진다.
 */
export function baselineShiftRatio(value, metrics = TEXT_FONT_METRICS) {
  switch (String(value).trim()) {
    case "":
    case "auto":
    case "baseline":
    case "alphabetic":
      return 0;
    case "central":
      return (metrics.ascender + metrics.descender) / 2 / metrics.unitsPerEm;
    case "middle":
      return metrics.xHeight / 2 / metrics.unitsPerEm;
    default:
      throw new Error(
        `지원하지 않는 dominant-baseline 값입니다: "${value}". ` +
          "런타임이 alphabetic baseline만 그리므로 사양대로 y로 전개해야 합니다 " +
          "— 조용히 무시하지 않고 실패합니다.",
      );
  }
}

function declaredFontSizeOf(openTag) {
  const declared = declaredStyleOrAttr(openTag, "font-size");
  if (declared == null || declared === "" || declared === "inherit") return null;
  const name = /^<([^\s/>]+)/.exec(openTag)?.[1];
  const describe = `<${name}>(${firstAttr(openTag, "id") ?? "id 없음"})`;
  return parseLengthOrThrow(declared, "font-size", describe).number;
}

/** 조상 체인에서 상속되는 font-size(로컬 단위). 없으면 null. */
function inheritedFontSizeOf(node) {
  for (let current = node; current && current.name !== "#root"; current = current.parent) {
    const size = declaredFontSizeOf(current.openTag);
    if (size != null) return size;
  }
  return null;
}

// ── per-glyph 좌표 리스트 해소(#2068 오너 지적, 2026-07-26) ──────────────────
//
// SVG는 `<text>`/`<tspan>`의 x·y·dx·dy에 **글리프별 값 리스트**를 허용한다
// (i번째 값이 i번째 글리프에 적용되고, 리스트 길이를 넘는 글리프에는 x·y는 자연
// 진행, dx·dy는 0). 컴파일러의 `DoubleOrPercentage.fromString`은 단일 double만
// 파싱하므로 리스트를 그대로 넘길 수 없다.
//
// 종전 구현은 **무조건 첫 토큰만 남겼다** — 2번째 이후 글리프의 오프셋을 조용히
// 버리는 재해석이다. 여기서는 SVG 의미와 **동치일 때만** 단일 값으로 접고, 동치가
// 아니면 던진다:
//   - dx·dy: 글리프 수 범위 안의 2번째 이후 값이 전부 0이면 첫 값 하나와 동치다
//     (SVG의 dx는 누적 이동이라 첫 값이 런 전체를 민다). 아니면 실패.
//   - x·y: 2번째 이후 값이 글리프 수 범위 안에 있으면 절대 위치 재지정이라 단일
//     값으로 접을 수 없다. 범위 밖이면(=적용될 글리프가 없으면) 첫 값과 동치다.
// 실측(5권역): 부산 v3 벡스코 `dy="0 0 … 59.27"`(19값, 글자 3)만 해당하고 적용
// 범위 안 값이 전부 0이라 동치로 접힌다. 나머지 권역은 리스트 0건이다.
const GLYPH_COORDINATE_ATTRIBUTES = ["x", "y", "dx", "dy"];

/**
 * 요소가 여는 텍스트 청크의 **자손 문자 데이터 전체**.
 *
 * SVG 1.1 §10.5에서 `x`/`y`/`dx`/`dy` 리스트는 그 요소가 여는 청크의 **자손 글리프
 * 전부**에 적용된다. 직접 문자 데이터만 세면 `<text x="1 20 30"><tspan>가나다</tspan></text>`
 * 에서 글리프 수가 0이 돼 리스트가 조용히 첫 토큰으로 잘린다(#2593 리뷰 실증).
 */
function chunkTextOf(svgText, node) {
  if (node.openTag.endsWith("/>")) return "";
  const innerStart = node.start + node.openTag.length;
  const innerEnd = Math.max(node.end - `</${node.name}>`.length, innerStart);
  let stripped = svgText.slice(innerStart, innerEnd);
  for (;;) {
    const next = stripped.replace(/<[^>]*>/g, "");
    if (next === stripped) break;
    stripped = next;
  }
  return stripped.replace(/[<>]/g, "");
}

/** 렌더되는 글리프 수(XML 공백 정규화 후 코드포인트 수). */
function glyphCount(text) {
  return [...text.replace(/\s+/g, " ").trim()].length;
}

/**
 * per-glyph 좌표 리스트를 SVG 의미와 동치인 단일 값으로 접는다.
 * 동치가 아니면 던진다(조용한 재해석 금지).
 */
export function resolveGlyphCoordinateLists(svgText) {
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node) {
    for (const child of node.children) {
      let openTag = child.openTag;
      for (const name of GLYPH_COORDINATE_ATTRIBUTES) {
        const raw = firstAttr(openTag, name);
        if (raw == null) continue;
        const tokens = raw.trim().split(/[\s,]+/).filter(Boolean);
        if (tokens.length <= 1) continue;
        const describe = `<${child.name}>(${firstAttr(openTag, "id") ?? "id 없음"})의 ${name}="${raw}"`;
        if (child.name !== "text" && child.name !== "tspan") {
          throw new Error(
            `${describe}: 텍스트 요소가 아닌데 좌표 리스트를 씁니다 — 해석 규칙이 없어 실패합니다.`,
          );
        }
        const glyphs = glyphCount(chunkTextOf(svgText, child));
        const applied = tokens.slice(0, Math.max(glyphs, 0));
        const tail = applied.slice(1);
        const foldable =
          tail.length === 0 ||
          ((name === "dx" || name === "dy") && tail.every((value) => Number(value) === 0));
        if (!foldable) {
          throw new Error(
            `${describe}: 글리프 ${glyphs}자에 적용되는 값이 2개 이상이라 ` +
              "단일 값으로 접을 수 없습니다(컴파일러가 리스트를 파싱하지 못함) " +
              "— 조용히 잘라내지 않고 실패합니다.",
          );
        }
        openTag = openTag.replace(
          cachedAttrReplaceRe(name),
          ` ${name}="${tokens[0]}"`,
        );
      }
      if (openTag !== child.openTag) {
        edits.push({ start: child.start, length: child.openTag.length, openTag });
      }
      walk(child);
    }
  })(root);
  return applyOpenTagEdits(svgText, edits);
}

/**
 * `<text>`의 dominant-baseline을 명시적 y로 전개하고 그 속성을 제거한다.
 * (SVG 1.1: alignment-baseline은 `<text>`에 적용되지 않으므로 값만 제거한다.)
 */
export function expandDominantBaseline(svgText) {
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node) {
    for (const child of node.children) {
      if (child.name !== "text") {
        walk(child);
        continue;
      }
      const ratio = baselineShiftRatio(
        declaredStyleOrAttr(child.openTag, "dominant-baseline") ?? "",
      );
      const stripBaseline = (tag) =>
        tag
          .replace(/\sdominant-baseline="[^"]*"/g, "")
          .replace(/\salignment-baseline="[^"]*"/g, "")
          .replace(/\sstyle="([^"]*)"/, (_m, styleValue) => {
            const kept = styleValue
              .split(";")
              .map((item) => item.trim())
              .filter(Boolean)
              .filter((item) => !/^(?:dominant|alignment)-baseline\s*:/.test(item));
            return kept.length ? ` style="${kept.join(";")}"` : "";
          });
      // font-size는 상속 property다 — 자기 선언이 없으면 조상까지 본다.
      const textFontSize =
        declaredFontSizeOf(child.openTag) ?? inheritedFontSizeOf(child.parent);
      const push = (node_, openTag) => {
        if (openTag !== node_.openTag) {
          edits.push({ start: node_.start, length: node_.openTag.length, openTag });
        }
      };
      if (ratio !== 0 && textFontSize == null) {
        throw new Error(
          `dominant-baseline이 있는 <text>(${firstAttr(child.openTag, "id") ?? "id 없음"})에 ` +
            "font-size가 없어 baseline 이동량을 계산할 수 없습니다 — 실패합니다.",
        );
      }
      push(
        child,
        stripBaseline(
          ratio === 0
            ? child.openTag
            : shiftDeclaredY(child.openTag, ratio * textFontSize, {
                defaultWhenAbsent: true,
              }),
        ),
      );
      (function walkTspans(parent, inheritedFontSize) {
        for (const tspan of parent.children) {
          if (tspan.name !== "tspan") continue;
          // SVG 1.1 §10.9.2에서 alignment-baseline은 tspan에 적용되고
          // dominant-baseline도 tspan에서 재선언될 수 있다. 이 전개는 부모 `<text>`
          // 선언만 해석하므로, tspan 자신의 선언은 조용히 무시하지 않고 던진다
          // (현행 5권역 실측 0건 — 오너 SVG에 생기면 사람이 판정해야 한다).
          for (const property of ["dominant-baseline", "alignment-baseline"]) {
            const declared = declaredStyleOrAttr(tspan.openTag, property);
            if (declared != null && baselineShiftRatio(declared) !== 0) {
              throw new Error(
                `<tspan>이 ${property}="${declared}"를 선언했습니다 — 이 전개는 ` +
                  "부모 <text> 선언만 해석하므로 조용히 무시하지 않고 실패합니다.",
              );
            }
          }
          const own = declaredFontSizeOf(tspan.openTag) ?? inheritedFontSize;
          if (ratio !== 0) {
            push(tspan, shiftDeclaredY(tspan.openTag, ratio * own));
          }
          walkTspans(tspan, own);
        }
      })(child, textFontSize);
    }
  })(root);
  return applyOpenTagEdits(svgText, edits);
}

/**
 * 여는 태그의 절대 y를 shift만큼 내린다.
 *
 * `<text>`가 y를 선언하지 않으면 SVG 기본값 y=0이므로 **명시적으로 붙인다** —
 * 그냥 두면 baseline 속성만 제거돼 이동량이 통째로 사라진다(#2593 리뷰 실증).
 * `<tspan>`은 y 미선언이 "부모에서 온 펜을 그대로 쓴다"는 뜻이고 부모가 이미
 * 이동했으므로 건드리지 않는다.
 */
function shiftDeclaredY(openTag, shift, { defaultWhenAbsent = false } = {}) {
  if (/\sy="(-?[\d.]+)"/.test(openTag)) {
    return openTag.replace(
      /\sy="(-?[\d.]+)"/,
      (_m, value) => ` y="${roundCoord(Number(value) + shift)}"`,
    );
  }
  if (!defaultWhenAbsent) return openTag;
  return withProperty(openTag, "y", String(roundCoord(shift)));
}

const TEXT_SCALED_LENGTH_PROPERTIES = ["font-size", "stroke-width", "letter-spacing"];
const TEXT_SCALED_COORDINATES = ["x", "y", "dx", "dy"];

/**
 * 각 `<text>`의 조상+자신 transform에서 **균일 스케일 성분을 좌표·font-size·
 * stroke-width로 흡수**하고, 남는 평행이동·회전만 요소 transform으로 남긴다.
 * 스케일이 1인 텍스트는 마크업을 그대로 둔다(산출 바이트 불변).
 */
const MAX_TEXT_LAYOUT_REGEX_CACHE = 64;
const ATTR_REPLACE_RE_CACHE = new Map();
const ATTR_PRESENCE_RE_CACHE = new Map();
const STYLE_DECL_PRESENCE_RE_CACHE = new Map();

function cachedRegex(cache, key, factory) {
  let re = cache.get(key);
  if (re === undefined) {
    re = factory(key);
    if (cache.size < MAX_TEXT_LAYOUT_REGEX_CACHE) {
      cache.set(key, re);
    }
  }
  return re;
}

function cachedAttrReplaceRe(name) {
  return cachedRegex(ATTR_REPLACE_RE_CACHE, name, (k) => new RegExp(`\\s${k}="[^"]*"`));
}

/** 여는 태그가 그 property를 직접 선언하는가(속성형·인라인 style형). */
function declaresLength(openTag, property) {
  const attrRe = cachedRegex(ATTR_PRESENCE_RE_CACHE, property, (k) => new RegExp(`\\s${k}="`));
  if (attrRe.test(openTag)) return true;
  const styleRe = cachedRegex(STYLE_DECL_PRESENCE_RE_CACHE, property, (k) => new RegExp(`(?:^|;)\\s*${k}\\s*:`));
  return styleRe.test(firstAttr(openTag, "style") ?? "");
}

/** 조상에서 해석한 길이 값을 scale배한다. 길이 문법(parseSvgLength)에 맞지 않으면 던진다. */
function scaleInheritedLength(raw, property, scale, describe) {
  const length = parseLengthOrThrow(raw, property, describe);
  return { number: roundCoord(length.number * scale), unit: length.unit };
}

function materializeFontSize(node, openTag, describe, scale) {
  if (declaresLength(openTag, "font-size")) return openTag;
  const inherited = inheritedFontSizeOf(node.parent);
  if (inherited == null) {
    throw new Error(
      `${describe}: font-size 선언을 요소에서도 조상에서도 찾지 못해 스케일 ` +
        "흡수 후 렌더 크기를 확정할 수 없습니다 — 조용히 어긋난 크기를 내지 않고 실패합니다.",
    );
  }
  return withProperty(openTag, "font-size", String(roundCoord(inherited * scale)));
}

// stroke-width는 stroke가 실제로 보일 때만 의미가 있다. 그때 아무도 선언하지 않았다면
// SVG 초기값 1을 쓴다.
function materializeStrokeWidth(node, openTag, describe, scale) {
  if (declaresLength(openTag, "stroke-width")) return openTag;
  const stroke = inheritedStyleOrAttr(node, "stroke");
  if (stroke == null || !isVisiblePaint(stroke)) return openTag;
  const width = inheritedStyleOrAttr(node, "stroke-width") ?? "1";
  const { number } = scaleInheritedLength(width, "stroke-width", scale, describe);
  return withProperty(openTag, "stroke-width", String(number));
}

// letter-spacing은 `normal`(간격 없음)이거나 길이다. `normal`은 명시할 값이 없다.
function materializeLetterSpacing(node, openTag, describe, scale) {
  if (declaresLength(openTag, "letter-spacing")) return openTag;
  const spacing = inheritedStyleOrAttr(node.parent, "letter-spacing");
  if (spacing == null || spacing.trim() === "normal") return openTag;
  const { number, unit } = scaleInheritedLength(spacing, "letter-spacing", scale, describe);
  return withProperty(openTag, "letter-spacing", `${number}${unit}`);
}

/**
 * `<text>`가 스스로 선언하지 않은 font-size·stroke-width·letter-spacing을 조상에서
 * 해석해 **s배한 값으로 요소에 명시**한다. 해석할 수 없으면 던진다.
 */
function withInheritedLengthMaterialized(node, openTag, describe, scale) {
  return [materializeFontSize, materializeStrokeWidth, materializeLetterSpacing].reduce(
    (tag, materialize) => materialize(node, tag, describe, scale),
    openTag,
  );
}

export function flattenTextScale(svgText) {
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node) {
    for (const child of node.children) {
      if (child.name !== "text") {
        walk(child);
        continue;
      }
      const ancestor = ancestorMatrixOf(child);
      const own = parseTransformChain(firstAttr(child.openTag, "transform"));
      const matrix = composeMatrix(ancestor, own);
      const describe = `<text>(${firstAttr(child.openTag, "id") ?? "id 없음"})`;
      const { scale, translateRotate } = decomposeUniformScale(matrix, describe);
      if (Math.abs(scale - 1) < 1e-12) continue;
      const residual = composeMatrix(invertMatrix(ancestor), translateRotate);
      let openTag = child.openTag;
      for (const property of TEXT_SCALED_LENGTH_PROPERTIES) {
        openTag = scaleLengthDeclaration(openTag, property, scale, describe);
      }
      for (const name of TEXT_SCALED_COORDINATES) {
        openTag = scaleCoordinateDeclaration(openTag, name, scale);
      }
      // 유효 행렬에서 스케일을 없애는 이상, **상속된** font-size·stroke-width도
      // 함께 s배해 요소에 명시해야 크기가 맞는다. 선언을 못 찾으면 조용히 넘기지
      // 않고 던진다(#2593 리뷰 실증: `<g transform="scale(0.5)" font-size="12">`
      // 아래 텍스트가 2배로 렌더되는데 경고조차 없었다).
      openTag = withInheritedLengthMaterialized(child, openTag, describe, scale);
      const residualTransform = serializeSimilarity(residual, `${describe}의 잔여 transform`);
      openTag = /\stransform="[^"]*"/.test(openTag)
        ? openTag.replace(/\stransform="[^"]*"/, ` transform="${residualTransform}"`)
        : withProperty(openTag, "transform", residualTransform);
      edits.push({ start: child.start, length: child.openTag.length, openTag });
      (function walkTspans(parent) {
        for (const tspan of parent.children) {
          if (tspan.name !== "tspan") continue;
          if (firstAttr(tspan.openTag, "transform") != null) {
            throw new Error(
              `${describe}: <tspan>에 transform이 있습니다 — SVG는 tspan transform을 ` +
                "정의하지 않으며 동치 전개도 불가능해 실패합니다.",
            );
          }
          let tag = tspan.openTag;
          for (const property of TEXT_SCALED_LENGTH_PROPERTIES) {
            tag = scaleLengthDeclaration(tag, property, scale, describe);
          }
          for (const name of TEXT_SCALED_COORDINATES) {
            tag = scaleCoordinateDeclaration(tag, name, scale);
          }
          if (tag !== tspan.openTag) {
            edits.push({ start: tspan.start, length: tspan.openTag.length, openTag: tag });
          }
          walkTspans(tspan);
        }
      })(child);
    }
  })(root);
  return applyOpenTagEdits(svgText, edits);
}

// ── 텍스트 위치 선언 완결화(#2068 대전 라벨 이중 이동, 2026-07-26) ───────────
//
// vector_graphics_compiler 1.2.6의 `TextPositionNode.computeTextPosition`
// (src/svg/node.dart)은 그 노드가 **x·y(또는 dx·dy)를 둘 다** 선언했을 때만
// 조상 transform을 좌표에 흡수한다(consumeTransform). 흡수하지 못하면 그
// transform을 .vec 텍스트 위치 명령에 그대로 싣고, vector_graphics 1.2.2 런타임
// (src/listener.dart의 `_flushPendingTextChunk`)이 그리기 직전
// `canvas.transform(...)`으로 한 번 더 적용한다.
// 여기 적은 compiler 1.2.6·runtime 1.2.2는 그 동작을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
//
// 오너 역명 라벨 마크업은 `<text x y …><tspan x dy="0">역명</tspan></text>`
// 형식이라 부모 `<text>`는 x·y를 둘 다 가져 흡수하는데, 자식 `<tspan>`은 x만
// 있고 y가 없어 흡수하지 못한다 — **같은 transform이 부모에서 한 번(좌표),
// 자식에서 또 한 번(캔버스) 적용**돼 이중 이동이 된다. 실측(2026-07-26,
// .vec 디코드 + 런타임 청크 로직 재현):
//   daejeon 22건 — map-content-positioned-layer의 translate(0 88)가 두 번.
//     월드컵경기장 baseline y 695.727(기대) → 783.727(실측, +88).
//   busan  63건 — 라벨 자신의 transform="translate(dx dy)"가 두 번.
//     김해대학 y 2395.725(기대) → 3364.091(실측, +968.366).
//   gwangju·daegu — 라벨 조상 transform이 항등이라 흡수 판정이 갈리지 않는다(정합).
//   seoul — 래퍼 행렬에 미세 회전 성분이 남아 부모도 흡수하지 못한다(둘 다
//     미흡수 → transform 1회 적용, 정합). 게다가 tspan이 이미 x·y를 둘 다 갖는다.
//
// 교정은 컴파일 입력에서 **부분 선언 `<tspan>`을 완전한 절대 x·y 쌍으로 채우는
// 것**이다. 부모와 자식이 같은 흡수 판정을 받으므로 이중 적용이 구조적으로
// 불가능해진다 — 컴파일러가 흡수하면 양쪽 다 좌표에 반영되고, 흡수하지 않으면
// 양쪽 다 transform으로 남아 런타임이 정확히 한 번 적용한다. 즉 컴파일러 내부
// 판정(encodableInRect 등)에 의존하지 않는다. 조상 transform이 항등인 텍스트는
// 애초에 갈릴 판정이 없어 건드리지 않는다(gwangju·daegu 산출 바이트 불변).
// 오너 SVG 원본은 불변이며 이 정규화는 컴파일 입력 사본에만 적용된다.

// 여는 태그의 x/y/dx/dy를 지우고 절대 x·y만 남긴다(자기폐쇄 형태 보존).
function withAbsoluteTextPosition(openTag, x, y) {
  const name = openTag.match(/^<([A-Za-z][\w:.-]*)/)?.[1];
  if (!name) {
    throw new Error(`텍스트 위치 태그를 해석하지 못했습니다: ${openTag}`);
  }
  const { head, selfClosing } = splitOpenTagEnd(openTag);
  const attributes = head
    .slice(1 + name.length)
    .replace(/\s+(?:dx|dy|x|y)="[^"]*"/g, "");
  return `<${name}${attributes} x="${x}" y="${y}"${selfClosing ? " /" : ""}>`;
}

// [textNode] 한 그루의 `<tspan>` 위치 선언을 완결화하는 편집 목록을 모은다.
function collectTextPositionEdits(textNode, edits) {
  const matrix = composeMatrix(
    ancestorMatrixOf(textNode),
    parseTransformChain(firstAttr(textNode.openTag, "transform")),
  );
  // 조상·자신 transform이 항등이면 흡수 판정이 갈릴 여지가 없다(산출 불변).
  if (isIdentityMatrix(matrix)) return;
  // 부모 `<text>`가 x·y를 둘 다 선언하지 않으면 부모도 흡수하지 않는다 — 자식과
  // 판정이 갈리지 않으므로 그대로 둔다(수도권 "뚝섬형" transform 배치 라벨).
  const textX = firstCoordinateToken(firstAttr(textNode.openTag, "x"));
  const textY = firstCoordinateToken(firstAttr(textNode.openTag, "y"));
  if (textX == null || textY == null) return;
  let penY = Number(textY);
  if (!Number.isFinite(Number(textX)) || !Number.isFinite(penY)) return;

  (function walk(node) {
    for (const child of node.children) {
      if (child.name !== "tspan") {
        walk(child);
        continue;
      }
      // 자기폐쇄 `<tspan/>`은 컴파일러가 위치 노드를 만들지 않는다(parser.dart의
      // textOrTspan이 isSelfClosing에서 즉시 반환) — 펜도 움직이지 않는다.
      if (child.openTag.endsWith("/>")) continue;
      const rawX = firstCoordinateToken(firstAttr(child.openTag, "x"));
      const rawY = firstCoordinateToken(firstAttr(child.openTag, "y"));
      const rawDx = firstCoordinateToken(firstAttr(child.openTag, "dx"));
      const rawDy = firstCoordinateToken(firstAttr(child.openTag, "dy"));
      if (rawX == null) {
        // x를 스스로 선언하지 않는 tspan의 절대 x는 **직전 글리프들의 진행폭**에
        // 달려 있어 폰트 메트릭 없이는 계산할 수 없다. 조용히 넘기면 그 라벨만
        // transform이 이중 적용된 채 배포되므로 실패시킨다(현행 5권역 소스에는
        // 이 형태가 0건 — 오너 SVG에 새로 생기면 사람이 판정해야 한다).
        throw new Error(
          `x를 선언하지 않은 <tspan>이 transform이 걸린 <text>(${firstAttr(textNode.openTag, "id") ?? "id 없음"}) 안에 있습니다 ` +
            "— 절대 x를 계산할 수 없어 텍스트 위치 완결화가 불가능합니다. " +
            "오너 SVG에서 해당 tspan에 x를 명시하거나 이 정규화를 확장하세요.",
        );
      }
      const x = Number(rawX) + (rawDx == null ? 0 : Number(rawDx));
      const y =
        (rawY == null ? penY : Number(rawY)) +
        (rawDy == null ? 0 : Number(rawDy));
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        walk(child);
        continue;
      }
      penY = y;
      // 이미 완전 선언(x·y만 있고 상대 이동 없음)이면 손대지 않는다 — 수도권처럼
      // 정합인 권역의 산출 바이트를 흔들지 않기 위함이다.
      const alreadyComplete = rawY != null && rawDx == null && rawDy == null;
      if (!alreadyComplete) {
        edits.push({
          start: child.start,
          length: child.openTag.length,
          openTag: withAbsoluteTextPosition(
            child.openTag,
            rawDx == null ? rawX : roundCoord(x),
            rawY != null && rawDy == null ? rawY : roundCoord(y),
          ),
        });
      }
      walk(child);
    }
  })(textNode);
}

/**
 * 컴파일 입력의 `<tspan>` 위치 선언을 완전한 절대 x·y 쌍으로 정규화한다
 * (위 주석의 이중 transform 적용 방지). 텍스트 내용·순서·그 밖의 속성은 불변.
 */
export function completePartialTextPositions(svgText) {
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node) {
    for (const child of node.children) {
      if (child.name === "text") {
        collectTextPositionEdits(child, edits);
        continue;
      }
      walk(child);
    }
  })(root);
  if (edits.length === 0) return svgText;
  let result = svgText;
  // 뒤에서부터 치환해 앞쪽 인덱스가 어긋나지 않게 한다.
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result =
      result.slice(0, edit.start) +
      edit.openTag +
      result.slice(edit.start + edit.length);
  }
  return result;
}

// #2068 SVG 충실도(2026-07-26): display:none 요소를 컴파일 입력에서 제거한다.
// 오너가 숨긴 요소는 오너 도식에 **보이지 않는다** — 바탕층에도 없어야 한다.
// 역명 라벨 레이어를 반입하면서 대구 역번호 라벨 17건(class="station-code"
// display="none")이 컴파일 입력에 들어오는데, vector_graphics_compiler가 이
// 속성을 존중하는지에 산출 충실도를 의존시키지 않고 여기서 결정적으로 잘라낸다
// (수도권 경의중앙선 숨김 path 2건·환승 베이스 레이어도 같은 처리). CSS 클래스가
// 준 display:none도 잡히도록 inlineSimpleClassStyles 뒤에 적용한다.
// `<style>`/`<defs>` 자체는 속성에 display가 없어 대상이 아니다.
// 불투명도 0(`opacity="0"` 속성과 `style="opacity:0"`)도 같은 처리다(#1495). SVG 1.1 14.5절대로
// opacity는 요소를 그룹으로 합성한 뒤 곱하므로 0이면 서브트리가 아무것도 그리지 않는다. 수도권
// 오너 SVG의 캔버스 격자(background-grid-overlay)가 opacity 0인데, 컴파일러는 이를 무늬 정의 +
// 알파 0 paint의 전면 채우기로 남겨 기기가 매 프레임 지도 전체를 무늬로 칠했다.
// 다만 clipPath 자식은 fill·stroke 같은 렌더링 속성을 뺀 원본 도형으로 오려내기 영역을 정한다
// (SVG 1.1 14.3.5절). opacity는 그 영역에 기여하지 않으므로 opacity 0은 clipPath 안에서 지우지
// 않는다. display:none은 오려내기에도 기여하지 않으므로 clipPath 안에서도 지운다.
//
// 참조할 수 있는 정의(clipPath·mask·pattern·marker·symbol·linearGradient·radialGradient)는
// 반대로 숨겨진 조상 안에서도 `clip-path`·`mask`·`fill`·`marker`·`use` 참조가 계속 유효하다.
// 사양이 이 일곱 요소에 'display'가 적용되지 않으며 자신이나 어떤 조상이 display:none이어도
// 참조할 수 있다고 적기 때문이다(5.5 symbol, 11.6.2 marker, 13.2.2 linearGradient, 13.2.3
// radialGradient, 13.3 pattern, 14.3.5 clipPath, 14.4 mask). 그래서 숨겨진 요소를 지울 때 그
// 안의 정의는 문서 순서대로 남기고, 정의 안의 자식은 다시 일반 요소처럼 판정한다. 'opacity'는
// 14.5가 "컨테이너 요소(mask 제외)와 그래픽 요소"에만 적용된다고 적는다. clipPath·gradient는

/**
 * 텍스트 변형 컴파일 입력에서 **.vec 텍스트 형식이 담지 못하는 선언이 실제로 걸린 텍스트 요소**를
 * `"property:value"` → 요소 수로 센다(#2593 리뷰, #1495). 초기값(TEXT_PROPERTY_INITIAL_VALUES)은 제외한다.
 */
export function unrepresentableTextDeclarations(normalizedSvg) {
  const counts = new Map();
  for (const tag of normalizedSvg.matchAll(/<(?:text|tspan)\b[^>]*>/g)) {
    for (const property of VEC_UNCARRIED_TEXT_PROPERTIES) {
      const value = declaredStyleOrAttr(tag[0], property)?.trim();
      if (value == null || TEXT_PROPERTY_INITIAL_VALUES.get(property).has(value)) continue;
      const key = `${property}:${value}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}
