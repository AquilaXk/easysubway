// SVG <style> CSS 캐스케이드 인라인 전개와 non-scaling-stroke 동치 전개.

import {
  buildSvgTree,
  declaredStyleOrAttr,
  decodeXmlText,
  encodeXmlAttributeValue,
  firstAttr,
  inheritedStyleOrAttr,
  roundCoord,
} from "../basemap-svg-core.mjs";
import {
  ancestorMatrixOf,
  applyOpenTagEdits,
  composeMatrix,
  decomposeUniformScale,
  parseLengthOrThrow,
  parseTransformChain,
  scaleLengthDeclaration,
  splitOpenTagEnd,
  stripImportantSuffix,
  withProperty,
} from "./svg-transform-geometry.mjs";
import {
  hiddenScopeOfChildren,
  isRemovedByHiddenRules,
  ROOT_HIDDEN_SCOPE,
} from "./svg-hidden-paint-order.mjs";
import { VEC_UNCARRIED_TEXT_PROPERTIES } from "./svg-text-layout.mjs";

// 노선 형상·역 심벌만 추출하고 컴파일러가 거부하는 SVG 속성을 정규화한다(원본 불변).
// CSS 인라인화 대상 property 목록 — 나머지는 렌더 무관 property 목록
// (RENDER_NEUTRAL_STYLE_PROPERTIES)에 있어야 하며, 둘 다 아니면 fail-closed다.
const supportedClassStyleProperties = new Set([
  "alignment-baseline",
  "display",
  "dominant-baseline",
  "fill",
  "fill-opacity",
  "font-family",
  "font-size",
  "font-weight",
  "opacity",
  "paint-order",
  "stroke",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke-width",
  "text-anchor",
  // SVG2 기하 property(원 반지름). CSS로 선언되면 presentation attribute를 이긴다.
  "r",
  // non-scaling-stroke는 expandNonScalingStroke가 stroke-width로 동치 전개한다.
  "vector-effect",
]);

// ── `<style>` 캐스케이드 전개(#2068 오너 지적, 2026-07-26) ────────────────────
//
// vector_graphics_compiler 1.2.6은 `<style>` 블록을 **읽지 않는다**. 그래서 CSS가
// 준 선언을 컴파일 입력에서 요소 속성으로 펼쳐야 오너 도식과 같은 렌더가 나온다.
// 여기 적은 compiler 1.2.6은 그 동작을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
//
// 종전 구현은 `.class`·`.a.b` 형태의 단순 선택자만 인라인하고 나머지를 **조용히
// 버렸다** — 실측 5권역에서 버려진 규칙이 84건(수도권 57)이었고, 그중에는
// `#…-map text { font-family:Pretendard }`(전 텍스트의 서체!),
// `#station-name-labels-layer text { paint-order:stroke; stroke:#FFFFFF; … }`
// (대전·광주 역명 halo) 같은 렌더 핵심 선언이 들어 있었다. 즉 "SVG 그대로"가
// 아니었다.
//
// 여기서는 SVG/CSS 캐스케이드를 사양대로 구현한다:
//   - 선택자: 타입·`*`·`.class`·`#id`·`[attr]`·`[attr=value]`·`:not(단순선택자)`의
//     compound와, 자손(공백)·자식(`>`) 결합자.
//   - 특이도: (#id, .class/[attr]/:pseudo, 타입) 3원 튜플. `:not()`은 인자의
//     특이도를 그대로 더한다(CSS Selectors 4).
//   - 정렬: !important 우선 → 특이도 → 소스 순서(뒤가 이김).
//   - presentation attribute는 어떤 CSS 선언에도 진다(SVG 사양) → 인라인 시 덮어씀.
//   - 인라인 `style="…"`은 !important 아닌 CSS를 이긴다 → 그런 선언은 속성으로
//     쓰되 기존 인라인 style 선언을 건드리지 않는다(속성 < style 우선순위 그대로).
//     !important CSS는 인라인 style도 이기므로 style 선언 자체를 교체한다.
// 지원하지 않는 선택자·at-rule·property를 만나면 **던진다** — 조용한 유실 금지.

const CSS_COMBINATORS = new Set([" ", ">"]);

/** 따옴표 안의 구분자를 건너뛰며 자른다(`font-family:"a; b", c` 안전). */
function splitTopLevel(value, separator) {
  const parts = [];
  let current = "";
  let quote = null;
  let depth = 0;
  for (const char of value) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

// 렌더에 영향이 없어 인라인하지 않아도 의미가 보존되는 property → 중립인 값 집합
// (null이면 모든 값이 중립). 여기에도 supportedClassStyleProperties에도 없는
// property, 또는 중립 값 집합 밖의 값이 **실제 요소에 적용되면** 던진다.
//   - pointer-events·cursor·will-change : 정적 래스터 산출에 영향이 없다.
//   - shape-rendering·text-rendering·color-scheme : 렌더 힌트일 뿐 기하가 안 변한다.
//   - isolation : 혼합 그룹 격리. 이 문서에는 mix-blend-mode가 없어 무의미하다.
//   - vector-effect : `none`만 중립. `non-scaling-stroke`는 stroke 폭 의미가 달라
//     컴파일러가 표현하지 못하므로 실제 적용되면 실패한다.
//   - mix-blend-mode : `normal`만 중립.
const RENDER_NEUTRAL_STYLE_PROPERTIES = new Map([
  ["color-scheme", null],
  ["cursor", null],
  ["isolation", null],
  ["mix-blend-mode", new Set(["normal"])],
  ["pointer-events", null],
  ["shape-rendering", null],
  ["text-rendering", null],
  // `none`만 중립. `non-scaling-stroke`는 expandNonScalingStroke가 동치 전개한다.
  ["vector-effect", new Set(["none"])],
  ["will-change", null],
]);

function isRenderNeutralDeclaration(property, value) {
  if (!RENDER_NEUTRAL_STYLE_PROPERTIES.has(property)) return false;
  const neutralValues = RENDER_NEUTRAL_STYLE_PROPERTIES.get(property);
  return neutralValues == null || neutralValues.has(value);
}

/** compound 선택자 하나를 파싱한다(타입/`*`/`.`/`#`/`[]`/`:not()`). */
function parseCompoundSelector(raw, whole) {
  const compound = {
    tag: null,
    ids: [],
    classes: [],
    attributes: [],
    negations: [],
    root: false,
    specificity: [0, 0, 0],
  };
  let rest = raw;
  // 타입 선택자에 `:`를 넣지 않는다 — `circle:not(...)`의 의사클래스를 삼킨다.
  const typeMatch = rest.match(/^(\*|[A-Za-z][\w-]*)/);
  if (typeMatch) {
    if (typeMatch[1] !== "*") {
      compound.tag = typeMatch[1];
      compound.specificity[2] += 1;
    }
    rest = rest.slice(typeMatch[1].length);
  }
  while (rest.length > 0) {
    let match;
    if ((match = rest.match(/^#([^\s.#[\]:>,]+)/))) {
      compound.ids.push(match[1]);
      compound.specificity[0] += 1;
    } else if ((match = rest.match(/^\.([^\s.#[\]:>,]+)/))) {
      compound.classes.push(match[1]);
      compound.specificity[1] += 1;
    } else if (
      (match = rest.match(
        /^\[\s*([\w:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]/,
      ))
    ) {
      compound.attributes.push({
        name: match[1],
        value: match[2] ?? match[3] ?? match[4] ?? null,
      });
      compound.specificity[1] += 1;
    } else if ((match = rest.match(/^:root\b/))) {
      compound.root = true;
      compound.specificity[1] += 1;
    } else if ((match = rest.match(/^:not\(([^()]*)\)/))) {
      const inner = parseCompoundSelector(match[1].trim(), whole);
      compound.negations.push(inner);
      for (let index = 0; index < 3; index += 1) {
        compound.specificity[index] += inner.specificity[index];
      }
    } else {
      throw new Error(
        `지원하지 않는 CSS 선택자 조각입니다: "${rest}" (선택자 "${whole}"). ` +
          "조용히 버리지 않고 실패합니다 — 파서를 확장하거나 오너 SVG를 조정하세요.",
      );
    }
    rest = rest.slice(match[0].length);
  }
  return compound;
}

/** 복합 선택자를 `[{combinator, compound}, …]`(문서 앞→뒤 순)으로 파싱한다. */
export function parseCssSelector(selector) {
  const trimmed = selector.trim();
  if (trimmed === "") throw new Error("빈 CSS 선택자입니다.");
  if (/[+~]/.test(trimmed)) {
    throw new Error(
      `지원하지 않는 형제 결합자(+/~)가 있습니다: "${selector}" — 실패합니다.`,
    );
  }
  const tokens = trimmed
    .split(/\s*(>)\s*|\s+/)
    .filter((part) => part != null && part !== "");
  const parts = [];
  let combinator = null;
  for (const token of tokens) {
    if (CSS_COMBINATORS.has(token)) {
      combinator = token;
      continue;
    }
    parts.push({
      combinator: parts.length === 0 ? null : (combinator ?? " "),
      compound: parseCompoundSelector(token, selector),
    });
    combinator = null;
  }
  if (parts.length === 0) {
    throw new Error(`CSS 선택자를 해석하지 못했습니다: "${selector}"`);
  }
  const specificity = [0, 0, 0];
  for (const part of parts) {
    for (let index = 0; index < 3; index += 1) {
      specificity[index] += part.compound.specificity[index];
    }
  }
  return { parts, specificity };
}

function elementClasses(node) {
  return new Set(
    (firstAttr(node.openTag, "class") ?? "").split(/\s+/).filter(Boolean),
  );
}

function matchesCompound(node, compound) {
  if (compound.root && !(node.parent && node.parent.name === "#root")) return false;
  if (compound.tag != null && compound.tag !== node.name) return false;
  const id = firstAttr(node.openTag, "id");
  if (compound.ids.some((wanted) => wanted !== id)) return false;
  if (compound.classes.length > 0) {
    const classes = elementClasses(node);
    if (!compound.classes.every((name) => classes.has(name))) return false;
  }
  for (const attribute of compound.attributes) {
    const actual = firstAttr(node.openTag, attribute.name);
    if (actual == null) return false;
    if (attribute.value != null && actual !== attribute.value) return false;
  }
  return compound.negations.every((inner) => !matchesCompound(node, inner));
}

/** 오른쪽 compound부터 조상으로 거슬러 올라가며 결합자를 확인한다. */
function matchesSelector(node, selector) {
  const parts = selector.parts;
  if (!matchesCompound(node, parts[parts.length - 1].compound)) return false;
  let current = node;
  for (let index = parts.length - 1; index > 0; index -= 1) {
    const combinator = parts[index].combinator;
    const target = parts[index - 1].compound;
    if (combinator === ">") {
      current = current.parent;
      if (!current || current.name === "#root" || !matchesCompound(current, target)) {
        return false;
      }
    } else {
      let ancestor = current.parent;
      let found = null;
      while (ancestor && ancestor.name !== "#root") {
        if (matchesCompound(ancestor, target)) {
          found = ancestor;
          break;
        }
        ancestor = ancestor.parent;
      }
      if (!found) return false;
      current = found;
    }
  }
  return true;
}

/** `--name: value` 정의를 모은다. 같은 이름에 서로 다른 값이 오면 던진다. */
function collectCustomProperties(blocks) {
  const values = new Map();
  for (const block of blocks) {
    for (const raw of splitTopLevel(block, ";")) {
      const item = raw.trim();
      if (!item.startsWith("--")) continue;
      const [name, value] = splitTopLevel(item, ":").map((part) => part?.trim());
      if (!name || value == null) continue;
      if (values.has(name) && values.get(name) !== value) {
        throw new Error(
          `CSS 사용자 정의 속성 ${name}이 서로 다른 값(${values.get(name)} / ${value})으로 ` +
            "정의돼 있습니다 — 캐스케이드 문맥별 해석이 필요해 실패합니다.",
        );
      }
      values.set(name, value);
    }
  }
  return values;
}

/** `var(--name[, fallback])`을 정의 값으로 치환한다. 정의가 없으면 던진다. */
function resolveCustomPropertyReferences(value, customProperties) {
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/g, (_m, name, fallback) => {
    if (customProperties.has(name)) return customProperties.get(name);
    if (fallback != null) return fallback.trim();
    throw new Error(
      `정의되지 않은 CSS 사용자 정의 속성을 참조합니다: ${name} — 실패합니다.`,
    );
  });
}

// 바탕층 산출의 렌더 매체. `@media` 질의는 이 매체 기준으로 평가한다 — 화면용
// 자산이므로 `print` 전용 블록은 애초에 적용되지 않는다(무시가 아니라 사양대로의
// 평가 결과다). 매체 이름 외의 질의(feature·논리 연산)는 던진다.
const TARGET_CSS_MEDIA = "screen";

/**
 * `@media` 블록을 대상 매체 기준으로 평가해 펼치거나 제거한다.
 * 그 밖의 at-rule은 던진다(조용한 무시 금지).
 */
export function resolveMediaBlocks(css) {
  let result = "";
  let cursor = 0;
  for (;;) {
    const at = css.indexOf("@", cursor);
    if (at < 0) {
      result += css.slice(cursor);
      return result;
    }
    result += css.slice(cursor, at);
    const header = css.slice(at).match(/^@([A-Za-z-]+)([^{]*)\{/);
    if (!header || header[1] !== "media") {
      throw new Error(
        `지원하지 않는 CSS at-rule입니다: "${css.slice(at, at + 40).trim()}" ` +
          "— 조용히 무시하지 않고 실패합니다.",
      );
    }
    const query = header[2].trim();
    if (!/^[A-Za-z-]+$/.test(query)) {
      throw new Error(
        `지원하지 않는 @media 질의입니다: "${query}". 매체 이름 하나만 해석합니다 — 실패합니다.`,
      );
    }
    let depth = 0;
    let index = at + header[0].length - 1;
    for (; index < css.length; index += 1) {
      if (css[index] === "{") depth += 1;
      else if (css[index] === "}") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    if (depth !== 0) throw new Error("@media 블록의 닫는 중괄호를 찾지 못했습니다.");
    const body = css.slice(at + header[0].length, index);
    // 본문에 또 다른 at-rule이 중첩될 수 있으므로 재귀로 다시 평가한다.
    if (query === TARGET_CSS_MEDIA || query === "all") result += resolveMediaBlocks(body);
    cursor = index + 1;
  }
}

const STYLE_OPEN_TAG = "<style";
const STYLE_CLOSE_TAG = "</style>";

function isStyleTagBoundary(ch) {
  return ch === ">" || ch === "/" || ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function nextStyleBlock(svgText, fromIndex) {
  for (
    let start = svgText.indexOf(STYLE_OPEN_TAG, fromIndex);
    start >= 0;
    start = svgText.indexOf(STYLE_OPEN_TAG, start + STYLE_OPEN_TAG.length)
  ) {
    if (!isStyleTagBoundary(svgText[start + STYLE_OPEN_TAG.length])) continue;
    const openEnd = svgText.indexOf(">", start + STYLE_OPEN_TAG.length);
    if (openEnd < 0) return null;
    if (svgText[openEnd - 1] === "/") {
      return { start, bodyStart: openEnd + 1, bodyEnd: openEnd + 1, end: openEnd + 1 };
    }
    const closeStart = svgText.indexOf(STYLE_CLOSE_TAG, openEnd + 1);
    return closeStart < 0
      ? null
      : { start, bodyStart: openEnd + 1, bodyEnd: closeStart, end: closeStart + STYLE_CLOSE_TAG.length };
  }
  return null;
}

export function extractStyleContents(svgText) {
  const contents = [];
  for (let cursor = 0, block = nextStyleBlock(svgText, 0); block; block = nextStyleBlock(svgText, cursor)) {
    contents.push(svgText.slice(block.bodyStart, block.bodyEnd));
    cursor = block.end;
  }
  return contents.join("\n");
}

function stripStyleBlocks(svgText) {
  let result = "";
  let cursor = 0;
  for (let block = nextStyleBlock(svgText, 0); block; block = nextStyleBlock(svgText, cursor)) {
    result += svgText.slice(cursor, block.start).trimEnd();
    cursor = block.end;
  }
  return result + svgText.slice(cursor);
}

/** `<style>` 블록에서 규칙 목록을 읽는다(소스 순서 유지). */
export function parseStylesheet(svgText) {
  const css = decodeXmlText(
    extractStyleContents(svgText)
      .replaceAll("<![CDATA[", "")
      .replaceAll("]]>", ""),
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = [...resolveMediaBlocks(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const customProperties = collectCustomProperties(blocks.map((block) => block[2]));
  const rules = [];
  let order = 0;
  for (const block of blocks) {
    const declarations = [];
    for (const raw of splitTopLevel(block[2], ";")) {
      const item = raw.trim();
      if (item === "") continue;
      const separator = item.indexOf(":");
      if (separator < 0) {
        throw new Error(`CSS 선언을 해석하지 못했습니다: "${item}"`);
      }
      const property = item.slice(0, separator).trim();
      const rawValue = resolveCustomPropertyReferences(
        item.slice(separator + 1).trim(),
        customProperties,
      );
      if (property.startsWith("--")) continue; // 정의 자체는 렌더하지 않는다.
      const value = stripImportantSuffix(rawValue);
      const important = value.length !== rawValue.trim().length;
      const neutral = isRenderNeutralDeclaration(property, value);
      if (
        !neutral &&
        !supportedClassStyleProperties.has(property) &&
        !VEC_UNCARRIED_TEXT_PROPERTIES.has(property)
      ) {
        // 실제로 요소에 적용될 때 던진다(적용되지 않는 규칙은 무해하다).
        declarations.push({ property, value, important, unsupported: true });
        continue;
      }
      if (neutral) continue;
      declarations.push({ property, value, important, unsupported: false });
    }
    for (const raw of splitTopLevel(block[1], ",")) {
      const selector = raw.trim();
      if (selector === "") continue;
      rules.push({
        selector: parseCssSelector(selector),
        declarations,
        order: order++,
      });
    }
  }
  return rules;
}

// ── vector-effect: non-scaling-stroke 전개(#2068, 2026-07-26) ────────────────
//
// SVG 2 §13.4: `non-scaling-stroke`는 stroke를 **viewport 좌표계**에서 그리라는
// 뜻이다 — 조상 transform이 stroke 폭을 키우거나 줄이지 않는다. 컴파일러는 이
// property를 읽지 않고 stroke 폭에 누적 transform 스케일을 곱한다
// (`AffineMatrix.scaleStrokeWidth`).
//
// .vec는 원본 viewBox 좌표계를 그대로 쓰므로, 요소의 누적 스케일 s로 stroke-width를
// **나눠 두면** 컴파일러가 다시 s를 곱해 viewport 단위 폭이 선언값 그대로 남는다 —
// 사양과 동치인 전개다(맞춘 계수가 아니라 s의 역수). 균일 스케일이 아니면 던진다.
// 렌더 대상이 아닌 컨테이너 요소(자신은 stroke를 그리지 않는다).
const CONTAINER_ELEMENT_NAMES = new Set([
  "svg",
  "g",
  "defs",
  "symbol",
  "marker",
  "clipPath",
  "mask",
  "pattern",
  "switch",
  "a",
]);

export function expandNonScalingStroke(svgText) {
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node) {
    for (const child of node.children) {
      const effect = declaredStyleOrAttr(child.openTag, "vector-effect");
      // SVG 2 §13.4에서 vector-effect는 **상속되지 않는다** — 컨테이너(`<g>` 등)에
      // 붙은 선언은 렌더에 아무 영향이 없는 no-op이므로 건드리지 않는다.
      if (effect === "non-scaling-stroke" && !CONTAINER_ELEMENT_NAMES.has(child.name)) {
        const matrix = composeMatrix(
          ancestorMatrixOf(child),
          parseTransformChain(firstAttr(child.openTag, "transform")),
        );
        const describe = `<${child.name}>(${firstAttr(child.openTag, "id") ?? "id 없음"})`;
        const { scale } = decomposeUniformScale(matrix, describe);
        // stroke-width는 상속 property다 — 조상 선언까지 보고, 아무도 선언하지
        // 않았으면 SVG 초기값 1을 쓴다(사양값이라 맞춘 계수가 아니다).
        const width = inheritedStyleOrAttr(child, "stroke-width") ?? "1";
        let openTag = /\sstroke-width="[^"]*"/.test(child.openTag) ||
          /stroke-width\s*:/.test(firstAttr(child.openTag, "style") ?? "")
          ? scaleLengthDeclaration(child.openTag, "stroke-width", 1 / scale, describe)
          : withProperty(
              child.openTag,
              "stroke-width",
              String(roundCoord(parseLengthOrThrow(width, "stroke-width", describe).number / scale)),
            );
        openTag = openTag
          .replace(/\svector-effect="[^"]*"/g, "")
          .replace(/\sstyle="([^"]*)"/, (_m, styleValue) => {
            const kept = styleValue
              .split(";")
              .map((item) => item.trim())
              .filter(Boolean)
              .filter((item) => !/^vector-effect\s*:/.test(item));
            return kept.length ? ` style="${kept.join(";")}"` : "";
          });
        edits.push({ start: child.start, length: child.openTag.length, openTag });
      }
      walk(child);
    }
  })(root);
  return applyOpenTagEdits(svgText, edits);
}

/** 인라인 `style="…"` 선언을 `Map(property → value)`으로 읽는다. */
function parseInlineStyle(openTag) {
  const style = firstAttr(openTag, "style");
  const declarations = new Map();
  if (!style) return declarations;
  for (const raw of splitTopLevel(decodeXmlText(style), ";")) {
    const item = raw.trim();
    if (item === "") continue;
    const separator = item.indexOf(":");
    if (separator < 0) continue;
    declarations.set(item.slice(0, separator).trim(), item.slice(separator + 1).trim());
  }
  return declarations;
}

function withInlineStyle(openTag, declarations) {
  const serialized = encodeXmlAttributeValue(
    [...declarations].map(([property, value]) => `${property}:${value}`).join(";"),
  );
  if (/\sstyle="[^"]*"/.test(openTag)) {
    return openTag.replace(/\sstyle="[^"]*"/, ` style="${serialized}"`);
  }
  const { head, selfClosing } = splitOpenTagEnd(openTag);
  return `${head} style="${serialized}"${selfClosing ? " />" : ">"}`;
}

// 캐스케이드: !important → 특이도 → 소스 순서. 뒤에 오는 것이 이긴다.
function compareCascadeOrder(a, b) {
  if (a.important !== b.important) return a.important ? 1 : -1;
  for (let index = 0; index < 3; index += 1) {
    if (a.specificity[index] !== b.specificity[index]) {
      return a.specificity[index] - b.specificity[index];
    }
  }
  return a.order - b.order;
}

const PRESENTATION_ATTR_RE_CACHE = new Map();
const MAX_PRESENTATION_ATTR_RE_CACHE = 256;

// presentation attribute는 CSS에 지므로 같은 이름의 속성을 덮어쓰고, 없으면 여는 태그 끝에 붙인다.
function setPresentationAttribute(openTag, property, value) {
  let pattern = PRESENTATION_ATTR_RE_CACHE.get(property);
  if (pattern === undefined) {
    pattern = new RegExp(`\\s${property}="[^"]*"`);
    if (PRESENTATION_ATTR_RE_CACHE.size < MAX_PRESENTATION_ATTR_RE_CACHE) {
      PRESENTATION_ATTR_RE_CACHE.set(property, pattern);
    }
  }
  const attribute = ` ${property}="${encodeXmlAttributeValue(value)}"`;
  if (pattern.test(openTag)) return openTag.replace(pattern, attribute);
  const { head, selfClosing } = splitOpenTagEnd(openTag);
  return `${head}${attribute}${selfClosing ? " />" : ">"}`;
}

// 요소에 걸린 선언을 캐스케이드(!important → 특이도 → 소스 순서, 뒤에 오는 것이 이긴다)로 가려
// 요소 속성·인라인 style로 펼친 여는 태그와, 어디에도 펼 수 없어 버려질 첫 선언(없으면 null)을 낸다.
function expandMatchedDeclarations(openTagBefore, matched) {
  matched.sort(compareCascadeOrder);
  const winners = new Map();
  for (const declaration of matched) winners.set(declaration.property, declaration);
  let openTag = openTagBefore;
  let dropped = null;
  const inline = parseInlineStyle(openTag);
  let inlineChanged = false;
  for (const [property, declaration] of winners) {
    if (declaration.unsupported) {
      // `!important`는 인라인 style도 이기므로 인라인 선언 유무와 무관하게 버려진다.
      if (declaration.important || !inline.has(property)) dropped ??= declaration;
      continue;
    }
    if (declaration.important) {
      // !important는 인라인 style도 이긴다 → style 선언 자체를 교체한다.
      inline.set(property, declaration.value);
      inlineChanged = true;
      continue;
    }
    if (inline.has(property)) continue; // 인라인 style이 일반 CSS를 이긴다.
    openTag = setPresentationAttribute(openTag, property, declaration.value);
  }
  if (inlineChanged) openTag = withInlineStyle(openTag, inline);
  return { openTag, dropped };
}

function matchedDeclarationsOf(rules, element) {
  const matched = [];
  for (const rule of rules) {
    if (!matchesSelector(element, rule.selector)) continue;
    for (const declaration of rule.declarations) {
      matched.push({ ...declaration, specificity: rule.selector.specificity, order: rule.order });
    }
  }
  return matched;
}

/**
 * `<style>` 규칙을 SVG/CSS 캐스케이드대로 요소 속성·인라인 style로 전개한다.
 * 텍스트 내용·요소 순서는 불변이며 원본 SVG는 건드리지 않는다(컴파일 입력 사본).
 */
export function applyStylesheet(svgText) {
  const rules = parseStylesheet(svgText);
  if (rules.length === 0) return svgText;
  const root = buildSvgTree(svgText);
  const edits = [];
  (function walk(node, scope) {
    for (const child of node.children) {
      const matched = matchedDeclarationsOf(rules, child);
      const { openTag, dropped } =
        matched.length > 0
          ? expandMatchedDeclarations(child.openTag, matched)
          : { openTag: child.openTag, dropped: null };
      if (openTag !== child.openTag) {
        edits.push({ start: child.start, length: child.openTag.length, openTag });
      }
      // 숨김 제거기가 지울 요소는 선언을 버려도 산출이 같다. 살아남는 요소만 던진다.
      const removed = isRemovedByHiddenRules(openTag, child.name, scope);
      if (dropped && !removed) {
        throw new Error(
          `분류되지 않은 CSS 선언이 실제 요소에 적용됩니다: "${dropped.property}: ${dropped.value}" ` +
            `(${child.openTag.slice(0, 120)}). 렌더에 영향이 있으면 ` +
            "supportedClassStyleProperties에, 없으면 RENDER_NEUTRAL_STYLE_PROPERTIES에 " +
            "등재하세요 — 조용히 버리지 않고 실패합니다.",
        );
      }
      walk(child, hiddenScopeOfChildren(child.name, scope, removed));
    }
  })(root, ROOT_HIDDEN_SCOPE);
  let result = svgText;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start) + edit.openTag + result.slice(edit.start + edit.length);
  }
  // 전개가 끝난 `<style>` 블록은 컴파일 입력에서 지운다 — 컴파일러가 읽지 않는
  // 원본 CSS가 남아 있으면 "요소 선언이 정본"이라는 이 단계의 계약이 흐려지고,
  // 뒤따르는 단계(font-weight 확정 등)가 죽은 텍스트까지 훑는다.
  return stripStyleBlocks(result);
}
