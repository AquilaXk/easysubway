// SVG 숨김 요소 제거(display:none / opacity:0)와 paint-order 분해.

import { buildSvgTree } from "../basemap-svg-core.mjs";
import { stripImportantSuffix, withProperty } from "./svg-transform-geometry.mjs";

export function isHiddenNode(node) {
  return declaresDisplayNone(node.openTag);
}

// 어느 쪽도 아니라 자기 opacity가 적용되지 않고, pattern·marker·symbol은 컨테이너 요소라
// 자기 opacity가 0이면 일반 요소처럼 지운다.
//
// "이 요소가 컴파일 입력에서 지워지는가"는 `isRemovedByHiddenRules` 하나가 답한다. 숨김 제거기와
// 스타일시트 전개(분류되지 않은 선언을 버리는 요소는 던진다)가 모두 이 판정을 쓰므로, 제거기가
// 남기는 요소에서 선언이 조용히 사라지는 틈이 없다.
const STYLE_ATTR_RE = /\sstyle="([^"]*)"/;
const DISPLAY_ATTR_RE = /\sdisplay="([^"]*)"/;
const DISPLAY_STYLE_DECL_RE = /(?:^|;)\s*display\s*:\s*([^;"]*)/;
const OPACITY_ATTR_RE = /\sopacity="([^"]*)"/;
const OPACITY_STYLE_DECL_RE = /(?:^|;)\s*opacity\s*:\s*([^;"]*)/;

function effectiveTagProperty(openTag, styleRe, attrRe) {
  const style = STYLE_ATTR_RE.exec(openTag)?.[1];
  if (style !== undefined) {
    const styled = styleRe.exec(style)?.[1];
    if (styled !== undefined) return stripImportantSuffix(styled);
  }
  const attr = attrRe.exec(openTag)?.[1];
  return attr === undefined ? null : attr.trim();
}

/** 여는 태그의 유효 display 선언이 none인지(인라인 style이 동명 속성을 이긴다). `font-display:none`은 아니다. */
export function declaresDisplayNone(openTag) {
  return effectiveTagProperty(openTag, DISPLAY_STYLE_DECL_RE, DISPLAY_ATTR_RE) === "none";
}

export function declaresOpacityZero(openTag) {
  const value = effectiveTagProperty(openTag, OPACITY_STYLE_DECL_RE, OPACITY_ATTR_RE);
  return value !== null && /^0(?:\.0+)?$/.test(value);
}

// 컴파일러(_readSubtree)는 정의 요소라도 자신의 display가 none이면 서브트리째 버린다.
// 사양상 display가 적용되지 않는 정의 일곱 가지는 남길 때 자기 display 선언을 함께 벗긴다.
function withoutDisplayDeclaration(openTag) {
  return openTag
    .replace(/\sdisplay="[^"]*"/g, "")
    .replace(/\sstyle="([^"]*)"/, (_m, styleValue) => {
      const kept = styleValue
        .split(";")
        .map((item) => item.trim())
        .filter(Boolean)
        .filter((item) => !/^display\s*:/.test(item));
      return kept.length ? ` style="${kept.join(";")}"` : "";
    });
}

// 참조할 수 있는 정의 → 자기 자신의 opacity가 적용되는지(위 설명).
const REFERENCEABLE_DEFINITIONS = new Map([
  ["clipPath", { opacityApplies: false }],
  ["mask", { opacityApplies: false }],
  ["linearGradient", { opacityApplies: false }],
  ["radialGradient", { opacityApplies: false }],
  ["pattern", { opacityApplies: true }],
  ["marker", { opacityApplies: true }],
  ["symbol", { opacityApplies: true }],
]);

const HIDDEN_ELEMENT_RULES = [
  {
    declares: declaresDisplayNone,
    appliesTo: (name) => !REFERENCEABLE_DEFINITIONS.has(name),
    ignoredByClipPath: false,
  },
  {
    declares: declaresOpacityZero,
    appliesTo: (name) => REFERENCEABLE_DEFINITIONS.get(name)?.opacityApplies ?? true,
    ignoredByClipPath: true,
  },
];

// 요소가 놓인 자리: 지워지는 서브트리 안인지, 남은 clipPath 안인지.
export const ROOT_HIDDEN_SCOPE = { inRemovedSubtree: false, insideClipPath: false };

export function hiddenScopeOfChildren(name, scope, removed) {
  return {
    inRemovedSubtree: removed,
    insideClipPath: scope.insideClipPath || (name === "clipPath" && !removed),
  };
}

export function isRemovedByHiddenRules(openTag, name, { inRemovedSubtree, insideClipPath }) {
  if (inRemovedSubtree && (insideClipPath || !REFERENCEABLE_DEFINITIONS.has(name))) return true;
  return HIDDEN_ELEMENT_RULES.some(
    ({ declares, appliesTo, ignoredByClipPath }) =>
      appliesTo(name) && declares(openTag) && !(ignoredByClipPath && insideClipPath),
  );
}

// 태그를 한 번만 훑는다. 열린 요소를 스택으로 세므로 숨김 요소 수나 clipPath 수에 입력 크기가
// 곱해지지 않는다. 지우는 중(suppressed)에는 글자와 태그를 내보내지 않고, 그 안의 clipPath
// 정의를 만나면 지우는 상태를 풀고 내보낸다.
class HiddenElementStripper {
  #markup;
  #frames = [];
  #openCounts = new Map();
  #output = "";
  #copiedUntil = 0;
  #suppressed = false;
  #clipDepth = 0;

  constructor(markup) {
    this.#markup = markup;
  }

  run() {
    const tagRe = /<(\/?)([A-Za-z][\w:.-]*)\b[^>]*>/g;
    for (let match = tagRe.exec(this.#markup); match; match = tagRe.exec(this.#markup)) {
      const [tag, closing, name] = match;
      if (!this.#suppressed) this.#output += this.#markup.slice(this.#copiedUntil, match.index);
      this.#copiedUntil = match.index + tag.length;
      if (closing) this.#close(tag, name);
      else this.#open(tag, name);
    }
    const unclosed = this.#frames.find(({ hiddenStart }) => hiddenStart);
    if (unclosed) throw unclosedHiddenElement(unclosed.name);
    return this.#output + this.#markup.slice(this.#copiedUntil);
  }

  #open(tag, name) {
    const dropped = isRemovedByHiddenRules(tag, name, {
      inRemovedSubtree: this.#suppressed,
      insideClipPath: this.#clipDepth > 0,
    });
    if (!dropped) {
      this.#output += REFERENCEABLE_DEFINITIONS.has(name) ? withoutDisplayDeclaration(tag) : tag;
    }
    if (tag.endsWith("/>")) return;
    const frame = { name, emitted: !dropped, hiddenStart: dropped && !this.#suppressed, suppressedBefore: this.#suppressed };
    this.#frames.push(frame);
    this.#openCounts.set(name, (this.#openCounts.get(name) ?? 0) + 1);
    if (name === "clipPath" && frame.emitted) this.#clipDepth += 1;
    this.#suppressed = dropped;
  }

  #close(tag, name) {
    if ((this.#openCounts.get(name) ?? 0) === 0) {
      if (!this.#suppressed) this.#output += tag;
      return;
    }
    let frame = this.#pop();
    while (frame.name !== name) {
      if (frame.hiddenStart) throw unclosedHiddenElement(frame.name);
      frame = this.#pop();
    }
    if (frame.emitted) this.#output += tag;
  }

  #pop() {
    const frame = this.#frames.pop();
    this.#openCounts.set(frame.name, this.#openCounts.get(frame.name) - 1);
    if (frame.name === "clipPath" && frame.emitted) this.#clipDepth -= 1;
    this.#suppressed = frame.suppressedBefore;
    return frame;
  }
}

export function stripHiddenElements(markup) {
  return new HiddenElementStripper(markup).run();
}

function unclosedHiddenElement(name) {
  return new Error(`${name}의 닫는 태그를 찾지 못했습니다 — 조용히 건너뛰지 않고 실패합니다.`);
}

// ── SVG paint-order 지원(#2068 오너 실기기 회귀, 2026-07-26) ────────────────
//
// [원인] vector_graphics_compiler 1.2.6은 `paint-order`를 **읽지 않는다** —
// svg/parser.dart의 presentation attribute 목록에도, style 선언 파서에도 없어
// 조용히 무시된다(에러도 경고도 없다). 런타임 vector_graphics 1.2.2의
// listener.dart `onDrawText`는 fill paragraph를 먼저 큐에 넣고 stroke paragraph를
// 그 뒤에 넣어 `_flushPendingTextChunk`가 순서대로 그린다 — 즉 파이프라인 전체가
// **fill → stroke 고정**이다.
// 여기 적은 compiler 1.2.6·runtime 1.2.2는 원인을 확인할 때 참고한 소스 버전이다.
// 현재 잠금·고지 버전은 vector_graphics_compiler 1.3.4·vector_graphics 1.2.3이다
// (2026-12-25, apps/mobile/pubspec.lock·THIRD_PARTY_NOTICES.md 대조).
// 오너 SVG의 역명 라벨은 `paint-order:stroke fill` + 흰 halo를 쓴다
// (busan `.station-name` stroke 5.747px @ font-size 48.85px,
//  daegu `.station-name` stroke 5px @ 34px). stroke는 글리프 외곽선 중심으로
// 그려져 안쪽으로 절반이 파고들므로, 순서가 뒤집히면 흰 stroke가 글자 fill을
// 덮어 속이 빈 유령 글자가 된다(대구는 획 대비 stroke 비율이 커 역명이 화면에서
// 사실상 소멸, 부산은 일반역명 파편화 + 환승역명 가늘어짐 — 오너 실기기 실측).
//
// [수정] 오너 SVG 원본은 불변이라는 원칙을 지키면서 컴파일 경로가 SVG 의미론을
// 따르게 만든다. 정규화 단계에서 해당 요소를
//   ① stroke 전용 사본(fill:none) → ② fill 전용 사본(stroke:none)
// 두 형제로 분해해 halo가 글자 **뒤에** 깔리게 한다. 서브트리를 통째로 복제하므로
// 좌표·transform·text-anchor·다줄 tspan·letter-spacing·font가 전부 동일하다.
// `<text>`는 컴파일러가 anchored chunk를 reset하며 시작하므로(codec의 reset 플래그
// → listener의 `_flushPendingTextChunk`) 두 사본은 각각 독립 chunk로 앵커링돼
// text-anchor 계산도 어긋나지 않는다.
//
// [범위] fill과 stroke가 **둘 다 보이는** 요소만 분해한다. 한쪽이 none/미지정이면
// paint-order는 렌더 결과에 영향이 없어(무의미한 draw 하나만 늘어난다) 원본
// 마크업을 그대로 둔다. 그 결과 권역별 영향은 다음과 같다(실측):
//   - 부산 text 147 + path 2, 대구 text 97 — 역명 라벨이 복원된다.
//   - 수도권 path 6(공항 아이콘)만 분해 — **역명 라벨은 분해 대상 0건**이지만
//     아이콘 분해 때문에 seoul.vec 자체는 바뀐다(라벨 불변 ≠ .vec 불변).

//   - 대전·광주 0건 — 산출물이 바이트 단위로 동일하다.
const PAINT_ORDER_DEFAULT_SEQUENCE = ["fill", "stroke", "markers"];
// halo(stroke 전용) 사본의 표식. 오너 요소 전수를 세는 게이트들이 halo 사본을
// 오너 요소로 오인하지 않도록 이 상수를 공유한다(문자열 중복 금지).
//   - 표식 속성이 정본이다: id가 없는 요소도 분해될 수 있어 id 접미사만으로는
//     판별이 불가능하다. 게이트는 이 속성으로 판별한다.
//   - id 접미사는 그와 별개로 **문서 내 id 중복을 피하기 위한** 것이다.
export const PAINT_ORDER_STROKE_COPY_ATTR = "data-paint-order-stroke-copy";
export const PAINT_ORDER_STROKE_COPY_ID_SUFFIX = "-paint-order-stroke";
// SVG presentation attribute로 실제 쓰이는 마커 property. CSS 축약형 `marker`는
// presentation attribute가 아니라서 축약형만 보면 마커를 전부 놓친다.
const MARKER_PROPERTIES = ["marker", "marker-start", "marker-mid", "marker-end"];

// SVG 사양(`paint-order: normal | [ fill || stroke || markers ]`)대로 실제 그리기
// 순서를 해석한다. 명시되지 않은 나머지 레이어는 기본 순서(fill·stroke·markers)로
// 뒤에 붙는다. 사양 밖 토큰·중복 토큰은 fail-closed로 던진다 — 조용히 무시하면
// 이번 회귀와 똑같은 종류의 사고가 다시 난다.
export function resolvePaintOrderSequence(rawValue) {
  const value = String(rawValue ?? "").trim();
  if (value === "" || value === "normal") return [...PAINT_ORDER_DEFAULT_SEQUENCE];
  const specified = [];
  for (const token of value.split(/\s+/)) {
    if (!PAINT_ORDER_DEFAULT_SEQUENCE.includes(token) || specified.includes(token)) {
      throw new Error(
        `지원하지 않는 paint-order 값입니다: "${rawValue}". ` +
          "SVG 사양은 `normal` 또는 fill/stroke/markers의 중복 없는 나열만 허용합니다 " +
          "— 조용히 무시하지 않고 실패합니다.",
      );
    }
    specified.push(token);
  }
  return [
    ...specified,
    ...PAINT_ORDER_DEFAULT_SEQUENCE.filter((layer) => !specified.includes(layer)),
  ];
}

const MAX_PAINT_ORDER_RE_CACHE = 64;
const DECLARED_STYLE_RE_CACHE = new Map();
const DECLARED_ATTR_RE_CACHE = new Map();
const STRIP_ATTR_RE_CACHE = new Map();
const STRIP_STYLE_RE_CACHE = new Map();

function cachedPaintRe(cache, key, factory) {
  let re = cache.get(key);
  if (re === undefined) {
    re = factory(key);
    if (cache.size < MAX_PAINT_ORDER_RE_CACHE) {
      cache.set(key, re);
    }
  }
  return re;
}

// 여는 태그에 **직접 선언된** property 값(style 선언이 동명 presentation attribute를
// 이긴다 — SVG/CSS 명세). 선언이 없으면 undefined.
function declaredProperty(openTag, property) {
  const style = openTag.match(/\sstyle="([^"]*)"/)?.[1];
  if (style) {
    const styleRe = cachedPaintRe(
      DECLARED_STYLE_RE_CACHE,
      property,
      (k) => new RegExp(`(?:^|;)\\s*${k}\\s*:\\s*([^;]+)`),
    );
    const declared = style.match(styleRe)?.[1];
    if (declared != null) return declared.trim();
  }
  const attrRe = cachedPaintRe(
    DECLARED_ATTR_RE_CACHE,
    property,
    (k) => new RegExp(`\\s${k}="([^"]*)"`),
  );
  return openTag.match(attrRe)?.[1]?.trim();
}

// 상속을 반영한 유효 paint 값. 조상까지 선언이 없으면 SVG 초기값
// (fill=black 가시, stroke=none 비가시)을 쓴다.
function effectivePaintValue(node, property) {
  for (let current = node; current && current.name !== "#root"; current = current.parent) {
    const value = declaredProperty(current.openTag, property);
    if (value != null && value !== "" && value !== "inherit") return value;
  }
  return property === "fill" ? "#000000" : "none";
}

export function isVisiblePaint(value) {
  const normalized = value.toLowerCase();
  return normalized !== "none" && normalized !== "transparent";
}

// 서브트리의 모든 여는 태그에서 property 선언(속성형·style형)을 제거한다.
// `fill`/`stroke`만 지우고 `fill-opacity`·`stroke-width` 등 하이픈 파생 속성은
// 건드리지 않는다(정규식이 `="`를 요구하고 style 선언은 `^property\s*:`로 앵커).
function stripPropertyDeclarations(markup, property) {
  const attrRe = cachedPaintRe(STRIP_ATTR_RE_CACHE, property, (k) => new RegExp(`\\s${k}="[^"]*"`, "g"));
  const styleDeclRe = cachedPaintRe(STRIP_STYLE_RE_CACHE, property, (k) => new RegExp(`^${k}\\s*:`));
  return markup.replace(/<[A-Za-z][\w:.-]*\b[^>]*>/g, (tag) =>
    tag
      .replace(attrRe, "")
      .replace(/\sstyle="([^"]*)"/, (_m, styleValue) => {
        const kept = styleValue
          .split(";")
          .map((declaration) => declaration.trim())
          .filter(Boolean)
          .filter((declaration) => !styleDeclRe.test(declaration));
        return ` style="${kept.join(";")}"`;
      }),
  );
}

// 요소 서브트리를 한쪽 paint만 남긴 사본으로 만든다.
//   keep="stroke" → fill:none 사본(halo), keep="fill" → stroke:none 사본(글자).
function paintOnlyCopy(subtree, keep) {
  const dropped = keep === "stroke" ? "fill" : "stroke";
  let copy = stripPropertyDeclarations(
    stripPropertyDeclarations(subtree, dropped),
    "paint-order",
  );
  if (keep === "stroke") {
    // id 충돌을 피한다 — 원본 id는 글자(fill) 사본이 그대로 유지해 id 기반
    // 조회(게이트·후속 도구)가 오너 요소를 계속 가리키게 한다.
    copy = copy.replace(
      /(\sid=")([^"]*)(")/g,
      (_m, head, id, tail) => `${head}${id}${PAINT_ORDER_STROKE_COPY_ID_SUFFIX}${tail}`,
    );
  }
  const openTagEnd = copy.indexOf(">") + 1;
  let openTag = withProperty(copy.slice(0, openTagEnd), dropped, "none");
  if (keep === "stroke") {
    // halo 사본의 정본 표식 — id가 없는 요소도 다운스트림 게이트가 정확히
    // 걸러낼 수 있게 한다. 컴파일러가 무시하는 data-* 속성이라 렌더에 영향이 없다.
    openTag = withProperty(openTag, PAINT_ORDER_STROKE_COPY_ATTR, "true");
  }
  return openTag + copy.slice(openTagEnd);
}

/**
 * paint-order가 stroke를 fill보다 먼저 그리도록 지정한 요소를
 * `stroke 전용 사본 → fill 전용 사본` 두 형제로 분해한다.
 * 그 외(기본 순서·한쪽 paint만 가시)는 마크업을 그대로 둔다.
 */
export function decomposePaintOrder(markup) {
  const root = buildSvgTree(markup);
  const targets = [];
  (function walk(node) {
    for (const child of node.children) {
      const declared = declaredProperty(child.openTag, "paint-order");
      if (declared != null) {
        const sequence = resolvePaintOrderSequence(declared);
        const strokeFirst = sequence.indexOf("stroke") < sequence.indexOf("fill");
        const fillVisible = isVisiblePaint(effectivePaintValue(child, "fill"));
        const strokeVisible = isVisiblePaint(effectivePaintValue(child, "stroke"));
        if (strokeFirst && fillVisible && strokeVisible) {
          // 마커를 가진 요소를 분해하면 두 사본이 마커를 중복 렌더한다.
          // 축약형 `marker`뿐 아니라 실제로 쓰이는 marker-start/mid/end까지 본다.
          const marker = MARKER_PROPERTIES.find((property) => {
            const value = declaredProperty(child.openTag, property);
            return value != null && isVisiblePaint(value);
          });
          if (marker) {
            throw new Error(
              `marker(${marker})와 paint-order를 함께 쓰는 요소는 지원하지 ` +
                `않습니다 — 사본이 마커를 중복 렌더합니다: ${child.openTag}`,
            );
          }
          targets.push(child);
        }
      }
      walk(child);
    }
  })(root);
  if (targets.length === 0) return markup;

  for (const target of targets) {
    for (const other of targets) {
      if (other !== target && other.start > target.start && other.end <= target.end) {
        throw new Error(
          "paint-order 분해 대상이 서로 중첩돼 있습니다 — 순서 보장이 불가능해 " +
            `실패합니다: ${target.openTag}`,
        );
      }
    }
  }

  let result = markup;
  // 인덱스가 밀리지 않도록 문서 역순으로 치환한다.
  for (const target of [...targets].sort((a, b) => b.start - a.start)) {
    const subtree = result.slice(target.start, target.end);
    const lineStart = result.lastIndexOf("\n", target.start - 1) + 1;
    const indent = /^[ \t]*/.exec(result.slice(lineStart, target.start))[0];
    result =
      result.slice(0, target.start) +
      paintOnlyCopy(subtree, "stroke") +
      `\n${indent}` +
      paintOnlyCopy(subtree, "fill") +
      result.slice(target.end);
  }
  return result;
}
