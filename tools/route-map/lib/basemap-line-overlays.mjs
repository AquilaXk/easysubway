// 바탕층 노선별 강조 레이어 분할과 line-overlays.json 색인 생성.

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { buildSvgTree } from "../basemap-svg-core.mjs";
import { BASEMAP_VARIANTS, basemapVectorFileName } from "../basemap-variants.mjs";
import { ownerLabelStationKey } from "./svg-labels-obstacles.mjs";
import {
  ancestorMatrixOf,
  applyMatrix,
  collectShapeBoundsRecursive,
  composeMatrix,
  firstCoordinateToken,
  isServiceMarkOpenTag,
  nodeAttr,
  nodeInnerText,
  parseTransformChain,
} from "./svg-transform-geometry.mjs";

// ── 노선별 강조 레이어(#1484) ─────────────────────────────────────────────────
//
// 앱이 고른 노선만 원래 색으로 그리고 나머지를 흐리게 그리려면 노선 단위 그림이
// 따로 있어야 한다. 바탕 .vec는 그대로 두고, 노선마다 "바탕 컴파일 입력에서 그
// 노선에 속하지 않는 요소를 지운 부분 문서"를 굽는다. 앱은 바탕을 흐리게 그린 뒤
// 고른 노선 레이어를 위에 그린다. 요소를 지우기만 하므로 레이어의 요소는 바탕과
// 같은 마크업·같은 순서로 그려진다.
//
// 요소의 노선 소속은 오너 SVG가 단 속성으로 정한다(위에서부터 먼저 맞는 규칙):
//   1) 그리지 않는 요소(defs·metadata 등)와 내용 없는 요소 → 모든 레이어에 남긴다.
//   2) KTX·SRT 표장 → 어느 레이어에도 넣지 않는다(노선이 아니라 철도 서비스 표시).
//   3) data-transfer-lines → 나열된 노선.
//   4) 역 이름이 역 심벌 색인에 있으면 → 그 역 심벌의 노선. 같은 이름 심벌이 서로
//      다른 노선으로 둘 이상일 때, 권역 설정 distinctSameNameStations에 등록된
//      동명 별개역(양평·좌천 등)이면 가장 가까운 심벌을 따른다. 오너 SVG는 심벌
//      이름을 가장 가까운 역명 라벨에서 붙였다(data-name-source=
//      "nearest-rendered-station-label") — 그 관례를 거꾸로 쓴다. 등록되지 않은
//      이름은 한 역을 심벌 둘로 그린 것(김포공항: 캡슐 + 공항철도 픽토그램)이라
//      심벌 노선의 합집합을 따른다. 등록된 이름의 심벌이 둘 미만이면 실패한다.
//   5) data-line → 그 노선.
//   6) 권역 설정 basemapElementRules(id·class) → 규칙의 노선.
//   7) 자식이 있는 컨테이너 → 자식마다 다시 판정.
// 어디에도 맞지 않는 그려지는 요소, 등록되지 않은 슬러그, 아무 요소에도 맞지 않는
// 규칙, 요소가 하나도 없는 노선은 실패한다.

export const LINE_OVERLAY_INDEX_FILE = "line-overlays.json";

const NON_RENDERING_ELEMENTS = new Set([
  "clipPath",
  "defs",
  "desc",
  "filter",
  "inkscape:path-effect",
  "linearGradient",
  "marker",
  "mask",
  "metadata",
  "pattern",
  "radialGradient",
  "sodipodi:namedview",
  "style",
  "symbol",
  "title",
]);
const CONTAINER_ELEMENTS = new Set(["a", "g", "svg", "switch", "text"]);
const STATION_KEY_ATTRIBUTES = [
  "data-station",
  "data-station-name",
  "data-full-official-name",
];

function presentAttr(node, name) {
  return nodeAttr(node, name) || undefined;
}

function describeNode(node) {
  const id = presentAttr(node, "id");
  return id ? `<${node.name} id="${id}">` : node.openTag.slice(0, 120);
}

// 역 신원 키. 오너 라벨 sidecar와 같은 규칙(ownerLabelStationKey + 권역
// canonicalRules)을 쓴다 — 속성이 없는 역명 <text>(대구 등)는 글자가 신원이다.
function stationKeyOf(svgText, node, config) {
  const hasStationAttribute = STATION_KEY_ATTRIBUTES.some((name) => presentAttr(node, name));
  if (!hasStationAttribute && node.name !== "text") return undefined;
  return ownerLabelStationKey(
    node.openTag,
    svgText.slice(node.start, node.end),
    config.canonicalRules,
  );
}

function registeredSlugs(slugs, config, node) {
  for (const slug of slugs) {
    if (!Object.hasOwn(config.slugToLineId, slug)) {
      throw new Error(
        `${config.id}: ${describeNode(node)}의 노선 슬러그 "${slug}"가 ` +
          "slugToLineId에 등록되지 않았습니다.",
      );
    }
  }
  return slugs;
}

function declaredLineSlugs(node, config) {
  const transferLines = presentAttr(node, "data-transfer-lines");
  if (transferLines) {
    return registeredSlugs(transferLines.trim().split(/\s+/), config, node);
  }
  const line = presentAttr(node, "data-line");
  return line ? registeredSlugs([line], config, node) : undefined;
}

// 도형은 그 자체로 그린다. 컨테이너·텍스트는 자식이나 글자가 있어야 그린다.
function drawsNothing(svgText, node) {
  return (
    NON_RENDERING_ELEMENTS.has(node.name) ||
    (CONTAINER_ELEMENTS.has(node.name) &&
      node.children.length === 0 &&
      nodeInnerText(svgText, node).trim() === "")
  );
}

function shapeCenter(svgText, node) {
  let box = null;
  collectShapeBoundsRecursive(
    svgText.slice(node.start, node.end),
    ancestorMatrixOf(node),
    (x, y) => {
      box ??= { minX: x, minY: y, maxX: x, maxY: y };
      box.minX = Math.min(box.minX, x);
      box.minY = Math.min(box.minY, y);
      box.maxX = Math.max(box.maxX, x);
      box.maxY = Math.max(box.maxY, y);
    },
  );
  if (!box) throw new Error(`${describeNode(node)}: 역 심벌 도형 좌표가 없습니다.`);
  return [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
}

function firstTextNode(node) {
  if (node.name === "text") return node;
  for (const child of node.children) {
    const found = firstTextNode(child);
    if (found) return found;
  }
  return null;
}

function firstPositionedNode(node, axis) {
  if (firstCoordinateToken(nodeAttr(node, axis)) != null) return node;
  for (const child of node.children) {
    const found = firstPositionedNode(child, axis);
    if (found) return found;
  }
  return null;
}

// 역명 글자 기준점(첫 글자 위치)을 루트 좌표로.
function labelAnchor(node) {
  const text = firstTextNode(node);
  const xNode = text && firstPositionedNode(text, "x");
  const yNode = text && firstPositionedNode(text, "y");
  if (!xNode || !yNode) {
    throw new Error(`${describeNode(node)}: 같은 이름 역이 여럿인데 역명 위치를 읽을 수 없습니다.`);
  }
  let matrix = ancestorMatrixOf(text);
  const transform = nodeAttr(text, "transform");
  if (transform) matrix = composeMatrix(matrix, parseTransformChain(transform));
  return applyMatrix(
    matrix,
    Number(firstCoordinateToken(nodeAttr(xNode, "x"))),
    Number(firstCoordinateToken(nodeAttr(yNode, "y"))),
  );
}

// 역 이름 → 그 이름을 단 역 심벌들(data-node-role)과 각 심벌의 노선.
function buildStationSymbolIndex(svgText, root, config) {
  const index = new Map();
  (function walk(node) {
    for (const child of node.children) {
      const key = presentAttr(child, "data-node-role") && stationKeyOf(svgText, child, config);
      if (key) {
        const hint = config.missingLineHint?.[key];
        const slugs = declaredLineSlugs(child, config) ??
          (hint ? registeredSlugs([hint], config, child) : undefined);
        if (!slugs) {
          throw new Error(`${config.id}: 역 심벌 ${describeNode(child)}에 노선이 없습니다.`);
        }
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ node: child, slugs });
      }
      walk(child);
    }
  })(root);
  for (const name of config.distinctSameNameStations ?? []) {
    if ((index.get(name)?.length ?? 0) < 2) {
      throw new Error(
        `${config.id}: 동명 별개역 "${name}"의 역 심벌이 둘 미만입니다. ` +
          "distinctSameNameStations 등록과 SVG가 어긋났습니다.",
      );
    }
  }
  return index;
}

function slugsFromStationSymbols(svgText, node, stationKey, symbols, config) {
  const own = symbols.find((symbol) => symbol.node === node);
  if (own) return own.slugs;
  if (!config.distinctSameNameStations?.has(stationKey)) {
    return [...new Set(symbols.flatMap(({ slugs }) => slugs))];
  }
  const distinctLineSets = new Set(symbols.map(({ slugs }) => [...slugs].sort(codepointCompare).join(" ")));
  if (distinctLineSets.size === 1) return symbols[0].slugs;
  const [x, y] = labelAnchor(node);
  const ranked = symbols
    .map((symbol) => {
      const [sx, sy] = shapeCenter(svgText, symbol.node);
      return { symbol, distance: Math.hypot(sx - x, sy - y) };
    })
    .sort((a, b) => a.distance - b.distance);
  if (ranked[0].distance === ranked[1].distance) {
    throw new Error(`${describeNode(node)}: 가장 가까운 같은 이름 역 심벌이 둘입니다.`);
  }
  return ranked[0].symbol.slugs;
}

function matchesElementRule(node, match) {
  if (match.id != null) return presentAttr(node, "id") === match.id;
  const classes = (presentAttr(node, "class") ?? "").split(/\s+/);
  return classes.includes(match.className);
}

/**
 * 정규화된 바탕 컴파일 입력을 노선 소속 단위로 나눈다. 반환한 각 단위는 문서
 * 순서의 겹치지 않는 [start, end) 구간과 그 구간이 속한 슬러그 집합이다(빈 집합 =
 * 어느 노선 레이어에도 넣지 않음). 단위 밖 마크업은 모든 레이어에 남는다.
 */
function classifyLineMembership(svgText, config) {
  const root = buildSvgTree(svgText);
  const stationSymbols = buildStationSymbolIndex(svgText, root, config);
  const rules = (config.basemapElementRules ?? []).map((rule) => ({ ...rule, uses: 0 }));
  const units = [];
  const unclassified = [];

  function membershipOf(node) {
    if (node.name === "g" && isServiceMarkOpenTag(node.openTag)) return [];
    if (presentAttr(node, "data-transfer-lines")) return declaredLineSlugs(node, config);
    const stationKey = stationKeyOf(svgText, node, config);
    const symbols = stationSymbols.get(stationKey);
    if (symbols) return slugsFromStationSymbols(svgText, node, stationKey, symbols, config);
    const declared = declaredLineSlugs(node, config);
    if (declared) return declared;
    const rule = rules.find(({ match }) => matchesElementRule(node, match));
    if (!rule) return undefined;
    rule.uses += 1;
    return registeredSlugs(rule.lines, config, node);
  }

  (function walk(node) {
    for (const child of node.children) {
      if (drawsNothing(svgText, child)) continue;
      const slugs = membershipOf(child);
      if (slugs) {
        units.push({ start: child.start, end: child.end, slugs: new Set(slugs) });
      } else if (CONTAINER_ELEMENTS.has(child.name) && child.children.length > 0) {
        walk(child);
      } else {
        unclassified.push(describeNode(child));
      }
    }
  })(root);

  if (unclassified.length > 0) {
    throw new Error(
      `${config.id}: 노선 소속을 정할 수 없는 그려지는 요소 ${unclassified.length}건 — ` +
        `${unclassified.slice(0, 10).join(", ")}. data-line을 달거나 ` +
        "basemapElementRules에 사유와 함께 분류하세요.",
    );
  }
  const unusedRules = rules.filter(({ uses }) => uses === 0);
  if (unusedRules.length > 0) {
    throw new Error(
      `${config.id}: 아무 요소에도 맞지 않는 basemapElementRules — ` +
        unusedRules.map(({ match }) => JSON.stringify(match)).join(", "),
    );
  }
  return units;
}

function withoutRanges(svgText, ranges) {
  let cursor = 0;
  let result = "";
  for (const { start, end } of ranges) {
    result += svgText.slice(cursor, start);
    cursor = end;
  }
  return result + svgText.slice(cursor);
}

/**
 * 정규화된 바탕 컴파일 입력([normalizedSvg])에서 노선마다 강조 레이어 컴파일
 * 입력을 만든다. 반환은 lines.id 코드포인트 순 `{ lineId, svgLineSlug, svg }[]`.
 */
export function buildBasemapLineOverlays(normalizedSvg, config) {
  const units = classifyLineMembership(normalizedSvg, config);
  const emptySlugs = Object.keys(config.slugToLineId).filter(
    (slug) => !units.some(({ slugs }) => slugs.has(slug)),
  );
  if (emptySlugs.length > 0) {
    throw new Error(
      `${config.id}: 그려지는 요소가 하나도 없는 노선 슬러그 — ${emptySlugs.join(", ")}`,
    );
  }
  return Object.entries(config.slugToLineId)
    .map(([svgLineSlug, lineId]) => ({
      lineId,
      svgLineSlug,
      svg: withoutRanges(
        normalizedSvg,
        units.filter(({ slugs }) => !slugs.has(svgLineSlug)),
      ),
    }))
    .sort((a, b) => codepointCompare(a.lineId, b.lineId));
}

export function requireSha256(shaByFileName, fileName, what) {
  const sha256 = shaByFileName.get(fileName);
  if (sha256 === undefined) throw new Error(`${fileName}: ${what} sha256이 없습니다.`);
  return sha256;
}

function regionIndexEntry(variantId, { id, overlays }, digestOf) {
  const baseVector = basemapVectorFileName(variantId, id);
  return {
    baseVector,
    baseVectorSha256: digestOf(baseVector),
    lines: Object.fromEntries(
      overlays.map(({ lineId, svgLineSlug }) => {
        const vector = basemapVectorFileName(variantId, id, lineId);
        return [lineId, { svgLineSlug, vector, sha256: digestOf(vector) }];
      }),
    ),
  };
}

/**
 * 앱이 읽는 바탕·강조 레이어 색인(line-overlays.json) 본문. [regions]는
 * `{ id, overlays: { lineId, svgLineSlug }[] }[]`, [digests]는 .vec 파일 이름 → sha256이다.
 * 변형마다 schemaVersion 1의 regions 모양에 파일 sha256을 더한다(#1495). 앱은 렌더러에 맞는
 * 변형 하나를 골라 그 아래만 읽는다.
 */
export function buildLineOverlayIndex(regions, digests) {
  const digestOf = (fileName) => requireSha256(digests, fileName, "컴파일 산출");
  const sorted = [...regions].sort((a, b) => codepointCompare(a.id, b.id));
  const variants = Object.fromEntries(
    BASEMAP_VARIANTS.map(({ id: variantId, labels }) => [
      variantId,
      {
        labels,
        regions: Object.fromEntries(sorted.map((region) => [region.id, regionIndexEntry(variantId, region, digestOf)])),
      },
    ]),
  );
  return `${JSON.stringify(
    {
      schemaVersion: 2,
      artifactKind: "route-map-basemap-line-overlays",
      variants,
    },
    null,
    2,
  )}\n`;
}
