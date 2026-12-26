// 바탕층 `.vec`의 그리기 명령을 렌더 결과를 바꾸지 않고 합친다(#1495).
//
// 기기 래스터 스레드는 매 프레임 그리기 명령을 하나씩 다시 처리한다(mobile #517).
// 같은 paint로 그리는 path 여럿을 path 하나로 이으면 같은 그림을 명령 하나로 그린다. 이득은
// 렌더러마다 다르다. Impeller에서는 이득이 측정됐고 Skia OpenGL에서는 느려졌다. 그래서 변형이
// 합치기 여부를 고른다(측정 기록과 원인 미확인 여부는 basemap-variants.mjs 머리 주석).
//
// 합치는 규칙은 Skia Ganesh의 연산 묶기를 옮긴다(google/skia a625b534, BSD-3-Clause,
// Copyright 2019 Google LLC).
//   - src/gpu/ganesh/ops/OpsTask.cpp 1097-1118행 recordOp: 새 명령을 앞 묶음에 붙여 보고,
//     안 되면 그 묶음과 영역이 겹치지 않을 때만 더 앞 묶음으로 간다. 겹치면 멈춘다
//     (그리는 순서가 바뀌면 그림이 바뀐다). 54-55행 kMaxOpChainDistance=10이 거슬러
//     보는 묶음 수의 상한이다.
//   - src/gpu/ganesh/geometry/GrRect.h 17-22행 GrRectsOverlap: 넓이가 있는 겹침만 겹침이다.
//   - src/core/SkStrokeRec.cpp 151-171행 GetInflationRadius: 선의 영역은 path 영역을
//     선 굵기 절반 × (miter 이음이면 miterLimit, 사각 끝이면 √2)만큼 넓힌 것이다. 굵기 0
//     (hairline)은 기기 픽셀 단위라 viewBox 영역을 알 수 없어 합치지 않는다.
// Skia는 묶은 연산의 도형을 하나씩 그리지만, 여기서는 path 하나로 이어 한 번에 칠한다.
// 그래서 우리가 더한 조건이 있다. 묶음 안 도형끼리도 영역이 겹치지 않아야 한다(겹치면
// nonzero 감김수 합과 반투명 색 겹침이 달라진다). 또 엔진은 화면 밖 명령을 건너뛰므로
// (flutter engine lib/ui/painting/picture_recorder.cc 30행 prepare_rtree=true,
// impeller/display_list/dl_dispatcher.cc 815-826행 cull_rect로 Dispatch), 묶음 크기에
// 상한(MAX_GROUP_EXTENT)을 둬 확대 상태에서 건너뛰던 일을 크게 되살리지 않는다.
//
// 한 요소를 paint마다 다시 그리는 단위(채우기와 선, 여러 줄 라벨)가 묶음 크기 상한이나 조각
// 겹침 때문에 한 단위가 되지 못하면 줄(조각) 열로 잘라, 앞에서부터 가장 길게 맞는 열을 단위로
// 둔다. 자르면 그리는 순서가 줄 단위로 바뀌므로 순서가 바뀐 그리기끼리 영역이 겹치지 않을
// 때만 자른다(OpsTask::recordOp이 새 명령을 앞 묶음으로 옮기는 조건과 같다).
//
// 텍스트 그리기를 담은 .vec에서 텍스트 위치 갱신과 텍스트 그리기는 장벽이다. 텍스트는 기기 서체로 그려 칠할
// 영역을 알 수 없고, 런타임은 글자 덩이를 다음 위치 갱신까지 미뤄 그린다(vector_graphics 1.2.3
// listener.dart 629-750행). 그래서 path 그리기가 텍스트 명령을 넘어 옮겨지지 않는다.
//
// 노선 강조 레이어는 바탕 그리기 순서의 부분 수열이다. 바탕에서 정한 묶음을 레이어에도
// 그대로 쓰고, 한 묶음은 같은 레이어 집합에 속한 명령으로만 만든다. 그래서 합친 뒤에도
// 레이어는 바탕의 부분 수열이고 앱이 흐린 바탕 위에 겹쳐 그리는 위치가 그대로다.

export const MAX_OP_CHAIN_DISTANCE = 10;

// 묶음 하나의 최대 크기(viewBox 단위). 엔진은 화면과 겹치는 그리기만 처리하므로 묶음이
// 넓을수록 확대 화면에서 화면 밖 도형까지 다시 처리한다. 수도권 바탕 실측(#1495, 합치기
// 전 명령 2756개)에서 256은 명령을 1654개(−40%)로 줄이고, 최대 줌 한 화면이 처리하는
// 좌표 최댓값을 1991에서 2847로 늘린다(전체 보기가 그리는 좌표 110614의 2.6%). 512는
// 1424개에 6046, 제한 없음은 1166개에 22378이다. 기기 래스터 실측으로 다시 고른다.
export const MAX_GROUP_EXTENT = Object.freeze({ width: 256, height: 256 });

const SRC_OVER_BLEND_MODE = 3;
const STROKE_CAP_SQUARE = 2;
const STROKE_JOIN_MITER = 0;

function pointBounds(points) {
  if (points.length === 0) return null;
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (let i = 0; i < points.length; i += 2) {
    box.minX = Math.min(box.minX, points[i]);
    box.maxX = Math.max(box.maxX, points[i]);
    box.minY = Math.min(box.minY, points[i + 1]);
    box.maxY = Math.max(box.maxY, points[i + 1]);
  }
  return box;
}

function strokeInflation({ width, join, miterLimit, cap }) {
  let multiplier = 1;
  if (join === STROKE_JOIN_MITER) multiplier = Math.max(multiplier, miterLimit);
  if (cap === STROKE_CAP_SQUARE) multiplier = Math.max(multiplier, Math.SQRT2);
  return (width / 2) * multiplier;
}

/** drawPath 명령이 칠할 수 있는 영역(viewBox 좌표). 알 수 없으면 null. */
export function commandBounds(doc, command) {
  if (command.op !== "drawPath") return null;
  const paint = doc.paints[command.paintId];
  const box = pointBounds(doc.paths[command.pathId].points);
  if (!box) return null;
  if (paint.style === "fill") return box;
  if (paint.width <= 0) return null;
  const outset = strokeInflation(paint);
  return { minX: box.minX - outset, minY: box.minY - outset, maxX: box.maxX + outset, maxY: box.maxY + outset };
}

// 제어점이 모두 한 직선 위에 있으면 곡선도 그 위에 있어 칠할 넓이가 없다. 오너 SVG의
// 직선 path는 기본 fill(검정)과 stroke를 함께 가져 fill 그리기가 빈 그리기로 남는다.
function enclosesNoArea({ points }) {
  const x0 = points[0];
  const y0 = points[1];
  let dx = 0;
  let dy = 0;
  for (let i = 2; i < points.length; i += 2) {
    const ex = points[i] - x0;
    const ey = points[i + 1] - y0;
    if (dx === 0 && dy === 0) {
      dx = ex;
      dy = ey;
    } else if (dx * ey - dy * ex !== 0) {
      return false;
    }
  }
  return true;
}

/** 두 영역이 넓이 있게 겹치는지(GrRectsOverlap). */
export function rectsOverlap(a, b) {
  return a.maxX > b.minX && a.maxY > b.minY && b.maxX > a.minX && b.maxY > a.minY;
}

function union(a, b) {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

function withinExtent(box, maxExtent) {
  return box.maxX - box.minX <= maxExtent.width && box.maxY - box.minY <= maxExtent.height;
}

function paintKey(paint) {
  if (paint.style === "stroke") {
    return `s|${paint.color}|${paint.cap}|${paint.join}|${paint.blendMode}|${paint.miterLimit}|${paint.width}|${paint.shaderId}`;
  }
  return `f|${paint.color}|${paint.blendMode}|${paint.shaderId}`;
}

// fillType·verbs 길이·원시 바이트·IEEE-754 float32 비트열(-0.0은 +0.0으로 정규화)의
// 단사(충돌 불가) 인코딩. Float32→10진 문자열 변환을 없애면서 기존 문자열 키와 동치다.
function pathKey({ fillType, verbs, points }) {
  const verbStr = Buffer.from(verbs.buffer, verbs.byteOffset, verbs.byteLength).toString("latin1");
  const words = new Uint32Array(points.buffer, points.byteOffset, points.length);
  let hasNegZero = false;
  for (let i = 0; i < words.length; i += 1) {
    if (words[i] === 0x80000000) {
      hasNegZero = true;
      break;
    }
  }
  let pointBytes;
  if (!hasNegZero) {
    pointBytes = Buffer.from(points.buffer, points.byteOffset, points.byteLength);
  } else {
    const normalized = new Uint32Array(words.length);
    for (let i = 0; i < words.length; i += 1) {
      const word = words[i];
      normalized[i] = word === 0x80000000 ? 0 : word;
    }
    pointBytes = Buffer.from(normalized.buffer);
  }
  return `${fillType}:${verbs.length}:${verbStr}${pointBytes.toString("latin1")}`;
}

function textPositionKey({ x, y, dx, dy, reset, transform }) {
  return JSON.stringify([x, y, dx, dy, reset, transform && Array.from(transform)]);
}

function textKey(text) {
  return JSON.stringify(text);
}

function createDocKeyCache(doc, counters = null) {
  const paintKeys = new Array(doc.paints.length);
  const pathKeys = new Array(doc.paths.length);
  const textPositionKeys = new Array(doc.textPositions?.length ?? 0);
  const textKeys = new Array(doc.texts?.length ?? 0);
  return {
    paint(id) {
      let key = paintKeys[id];
      if (key === undefined) {
        key = paintKey(doc.paints[id]);
        paintKeys[id] = key;
      }
      return key;
    },
    optionalPaint(id) {
      return id === null ? "-" : this.paint(id);
    },
    path(id) {
      let key = pathKeys[id];
      if (key === undefined) {
        key = pathKey(doc.paths[id]);
        pathKeys[id] = key;
        if (counters) counters.pathKeyComputations = (counters.pathKeyComputations ?? 0) + 1;
      }
      return key;
    },
    textPosition(id) {
      let key = textPositionKeys[id];
      if (key === undefined) {
        key = textPositionKey(doc.textPositions[id]);
        textPositionKeys[id] = key;
      }
      return key;
    },
    text(id) {
      let key = textKeys[id];
      if (key === undefined) {
        key = textKey(doc.texts[id]);
        textKeys[id] = key;
      }
      return key;
    },
  };
}

function commandKey(doc, command, cache) {
  switch (command.op) {
    case "drawPath":
      return `draw|${cache.paint(command.paintId)}|${cache.path(command.pathId)}|${command.patternId}`;
    case "saveLayer":
      return `saveLayer|${cache.paint(command.paintId)}`;
    case "clipPath":
      return `clip|${cache.path(command.pathId)}`;
    case "pattern":
      return `pattern|${command.x},${command.y},${command.width},${command.height}|${command.transform.join(",")}`;
    case "updateTextPosition":
      return `textPosition|${cache.textPosition(command.textPositionId)}`;
    case "drawText":
      return [
        "text",
        cache.text(command.textId),
        cache.optionalPaint(command.fillId),
        cache.optionalPaint(command.strokeId),
        command.patternId,
      ].join("|");
    default:
      return command.op;
  }
}

// 레이어 명령 열이 바탕 명령 열의 부분 수열인지 확인하고, 레이어 명령마다 바탕 위치를 낸다.
function embedLayer(baseKeys, layer, layerName, counters = null) {
  const layerCache = createDocKeyCache(layer, counters);
  const positions = [];
  let cursor = 0;
  for (const command of layer.commands) {
    const key = commandKey(layer, command, layerCache);
    while (cursor < baseKeys.length && baseKeys[cursor] !== key) cursor += 1;
    if (cursor === baseKeys.length) {
      throw new Error(`${layerName}: 그리기 명령 ${positions.length}번이 바탕 순서에 없습니다.`);
    }
    positions.push(cursor);
    cursor += 1;
  }
  return positions;
}

// 합칠 수 있는 명령: 기본 합성(srcOver)으로 칠하는 drawPath. pattern·restore·clip·
// saveLayer·mask와 무늬를 쓰는 drawPath(런타임이 paint의 shader를 바꾼다, vector_graphics
// 1.2.3 listener.dart 328-335행)는 장벽이라 아무것도 그 너머로 옮겨지지 않는다. 그래서
// 무늬 정의(pattern ~ restore) 안의 그리기는 그 안에서만 묶인다.
function classifyCommands(doc, cache) {
  return doc.commands.map((command) => {
    if (command.op !== "drawPath" || command.patternId !== null) return { barrier: true };
    const paint = doc.paints[command.paintId];
    const path = doc.paths[command.pathId];
    if (paint.style === "fill" && enclosesNoArea(path)) return { paintsNothing: true };
    const bounds = commandBounds(doc, command);
    if (paint.blendMode !== SRC_OVER_BLEND_MODE || !bounds) return { barrier: true };
    return { barrier: false, bounds, mergeKey: `${path.fillType}|${cache.paint(command.paintId)}` };
  });
}

// 한 요소를 paint마다 다시 그리는 명령 묶음은 한 단위로 옮긴다. 채우기와 선은 같은 path를
// 잇달아 그리고(블록 크기 1), paint-order로 나눈 여러 줄 라벨은 줄 path 열을 테두리로 한 번,
// 글자로 한 번 그린다(블록 크기 = 줄 수). 단위끼리 묶으면 이은 path 하나를 단위의 paint 순서대로
// 다시 그리므로, 컴파일러가 한 번만 적던 path를 계속 한 번만 적는다. 한 paint 안에서
// 이어 칠하는 조각끼리도 겹치지 않아야 한다.
function sameBlockPaint(head, draw) {
  return !draw.barrier && draw.layerMask === head.layerMask && draw.mergeKey === head.mergeKey;
}

function piecesDisjoint(block) {
  for (let i = 0; i < block.length; i += 1) {
    const a = block[i].bounds;
    for (let j = i + 1; j < block.length; j += 1) {
      if (rectsOverlap(a, block[j].bounds)) return false;
    }
  }
  return true;
}

function unionBlocks(blocks) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    for (let j = 0; j < block.length; j += 1) {
      const b = block[j].bounds;
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
  }
  return { minX, minY, maxX, maxY };
}

// 단위 하나도 묶음 하나처럼 최대 크기를 넘지 않고, 이어 칠하는 조각끼리 겹치지 않아야 한다.
function unitFits(blocks, maxExtent) {
  for (let i = 0; i < blocks.length; i += 1) {
    if (!piecesDisjoint(blocks[i])) return false;
  }
  return withinExtent(unionBlocks(blocks), maxExtent);
}

// 블록 열(paint마다 같은 조각 열)을 조각 단위로 앞에서부터 가장 길게 맞는 조각 열로 자른다.
// 혼자서도 맞지 않는 조각은 단위로 묶지 않고 그리기 하나씩 둔다.
function splitByPieces(blocks, maxExtent) {
  const pieceCount = blocks[0].length;
  const chunks = [];
  let covered = 0;
  for (let from = 0; from < pieceCount; from += 1) {
    if (from < covered) continue;
    let to = pieceCount;
    while (to > from && !unitFits(blocks.map((block) => block.slice(from, to)), maxExtent)) to -= 1;
    if (to === from) {
      for (const block of blocks) chunks.push([[block[from]]]);
    } else {
      chunks.push(blocks.map((block) => block.slice(from, to)));
      covered = to;
    }
  }
  return chunks;
}

// 자르면 그리는 순서가 줄 단위로 바뀐다(테두리 줄들, 글자 줄들 → 줄마다 테두리와 글자). 순서가
// 바뀐 두 그리기의 영역이 겹치지 않을 때만 그림이 같다. OpsTask::recordOp이 새 명령을 앞 묶음
// 으로 옮기는 조건(영역이 겹치지 않을 때만)과 같다.
function reorderKeepsPicture(chunks, blocks) {
  const originalOrder = new Map();
  let order = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    for (let j = 0; j < block.length; j += 1) {
      originalOrder.set(block[j], order);
      order += 1;
    }
  }
  const emitted = [];
  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    for (let j = 0; j < chunk.length; j += 1) {
      const block = chunk[j];
      for (let k = 0; k < block.length; k += 1) emitted.push(block[k]);
    }
  }
  for (let i = 0; i < emitted.length; i += 1) {
    const first = emitted[i];
    const firstOrder = originalOrder.get(first);
    for (let j = i + 1; j < emitted.length; j += 1) {
      const second = emitted[j];
      if (firstOrder >= originalOrder.get(second) && rectsOverlap(first.bounds, second.bounds)) {
        return false;
      }
    }
  }
  return true;
}

const singleDraw = (head) => ({ units: [[[head]]], length: 1 });

function computeNextSamePath(draws) {
  const nextSamePath = new Int32Array(draws.length);
  nextSamePath.fill(-1);
  const lastSeen = new Map();
  for (let i = draws.length - 1; i >= 0; i -= 1) {
    const draw = draws[i];
    if (draw.barrier) continue;
    const pathId = draw.command.pathId;
    const prev = lastSeen.get(pathId);
    if (prev !== undefined) nextSamePath[i] = prev;
    lastSeen.set(pathId, i);
  }
  return nextSamePath;
}

// 머리 draw의 path가 처음 다시 나오는 거리가 블록 크기다(블록 안 path는 서로 다르다). 반환은
// 만들 단위들(각각 블록 열)과 그 단위들이 먹는 draw 수다. 단위 전체가 맞지 않으면 맞는 가장
// 긴 조각 열로 자르고, 자를 수 없으면 단위로 묶지 않고 draw를 하나씩 둔다.
function repeatedBlocks(draws, start, maxExtent, nextSamePath, counters) {
  const head = draws[start];
  const repeatAt = nextSamePath[start];
  if (repeatAt === -1) return singleDraw(head);
  const size = repeatAt - start;
  if (size > 1) {
    const seenPaths = new Set([head.command.pathId]);
    for (let offset = 1; offset < size; offset += 1) {
      const draw = draws[start + offset];
      if (counters) counters.repeatedBlockScans = (counters.repeatedBlockScans ?? 0) + 1;
      if (!sameBlockPaint(head, draw)) return singleDraw(head);
      const pid = draw.command.pathId;
      if (seenPaths.has(pid)) return singleDraw(head);
      seenPaths.add(pid);
    }
  }
  let blockCount = 1;
  for (let next = start + size; next + size <= draws.length; next += size) {
    const blockHead = draws[next];
    if (blockHead.barrier || blockHead.layerMask !== head.layerMask || blockHead.command.pathId !== head.command.pathId) {
      break;
    }
    let repeats = true;
    for (let offset = 1; offset < size; offset += 1) {
      const draw = draws[next + offset];
      if (counters) counters.repeatedBlockScans = (counters.repeatedBlockScans ?? 0) + 1;
      if (!sameBlockPaint(blockHead, draw) || draw.command.pathId !== draws[start + offset].command.pathId) {
        repeats = false;
        break;
      }
    }
    if (!repeats) break;
    blockCount += 1;
  }
  if (blockCount < 2) return singleDraw(head);
  const blocks = new Array(blockCount);
  for (let b = 0; b < blockCount; b += 1) {
    blocks[b] = draws.slice(start + b * size, start + (b + 1) * size);
  }
  const length = blockCount * size;
  if (unitFits(blocks, maxExtent)) return { units: [blocks], length };
  const chunks = splitByPieces(blocks, maxExtent);
  const keepsUnit = chunks.some((chunk) => chunk.length > 1);
  return keepsUnit && reorderKeepsPicture(chunks, blocks) ? { units: chunks, length } : singleDraw(head);
}

const barrierUnit = ({ layerMask, command }) => ({ barrier: true, layerMask, commands: [command] });

function paintUnit(blocks) {
  return {
    barrier: false,
    mergeKey: blocks.map(([first]) => first.mergeKey).join("\n"),
    layerMask: blocks[0][0].layerMask,
    bounds: unionBlocks(blocks),
    pathIds: blocks[0].map(({ command }) => command.pathId),
    commands: blocks.map(([first]) => first.command),
  };
}

function buildUnits(draws, maxExtent, counters) {
  const nextSamePath = computeNextSamePath(draws);
  const units = [];
  for (let start = 0; start < draws.length; ) {
    if (draws[start].barrier) {
      units.push(barrierUnit(draws[start]));
      start += 1;
      continue;
    }
    const repeated = repeatedBlocks(draws, start, maxExtent, nextSamePath, counters);
    units.push(...repeated.units.map(paintUnit));
    start += repeated.length;
  }
  return units;
}

// 합치지 않는 변형은 그리기 하나가 단위 하나이고 단위 하나가 묶음 하나다.
const singleDrawUnits = (draws) => draws.map((draw) => (draw.barrier ? barrierUnit(draw) : paintUnit([[draw]])));
const standaloneGroup = (unit) => ({ ...unit, units: [unit] });

function canJoin(group, unit, maxExtent) {
  if (group.barrier || group.mergeKey !== unit.mergeKey || group.layerMask !== unit.layerMask) return false;
  if (!withinExtent(union(group.bounds, unit.bounds), maxExtent)) return false;
  for (let i = 0; i < group.units.length; i += 1) {
    if (rectsOverlap(group.units[i].bounds, unit.bounds)) return false;
  }
  return true;
}

// OpsTask::recordOp(1097-1118행)의 뒤로 붙이기. 붙일 묶음이 없으면 null.
function joinTarget(groups, unit, maxExtent) {
  const lookback = Math.min(MAX_OP_CHAIN_DISTANCE, groups.length);
  for (let i = 1; i <= lookback; i += 1) {
    const candidate = groups[groups.length - i];
    if (canJoin(candidate, unit, maxExtent)) return candidate;
    if (candidate.barrier || rectsOverlap(candidate.bounds, unit.bounds)) return null;
  }
  return null;
}

function planGroups(units, maxExtent) {
  const groups = [];
  for (const unit of units) {
    const target = unit.barrier ? null : joinTarget(groups, unit, maxExtent);
    if (target) {
      target.units.push(unit);
      target.bounds = union(target.bounds, unit.bounds);
    } else {
      groups.push(standaloneGroup(unit));
    }
  }
  return groups;
}

function concatPaths(paths) {
  if (paths.length === 1) return paths[0];
  let verbCount = 0;
  let pointCount = 0;
  for (let i = 0; i < paths.length; i += 1) {
    verbCount += paths[i].verbs.length;
    pointCount += paths[i].points.length;
  }
  const verbs = new Uint8Array(verbCount);
  const points = new Float32Array(pointCount);
  let verbOffset = 0;
  let pointOffset = 0;
  for (let i = 0; i < paths.length; i += 1) {
    const path = paths[i];
    verbs.set(path.verbs, verbOffset);
    points.set(path.points, pointOffset);
    verbOffset += path.verbs.length;
    pointOffset += path.points.length;
  }
  return { fillType: paths[0].fillType, verbs, points };
}

// 같은 값은 한 번만 적고 처음 쓰는 순서대로 번호를 매기는 목록.
function internTable(keyOf) {
  const values = [];
  const ids = new Map();
  const intern = (value, precomputedKey = undefined) => {
    const key = precomputedKey === undefined ? keyOf(value) : precomputedKey;
    const existing = ids.get(key);
    if (existing !== undefined) return existing;
    const nextId = values.length;
    ids.set(key, nextId);
    values.push(value);
    return nextId;
  };
  return { values, intern };
}

// 컴파일러 DrawCommandBuilder(draw_command_builder.dart 27행 _getOrGenerateId)처럼 path·paint·
// 텍스트 위치·텍스트 설정을 처음 쓰는 순서대로 번호를 매기고 같은 값은 한 번만 적는다.
function emitDoc(source, groups, sourceCache) {
  const paints = internTable(paintKey);
  const paths = internTable(pathKey);
  const textPositions = internTable(textPositionKey);
  const texts = internTable(textKey);
  const internPaintById = (paintId) => paints.intern(source.paints[paintId], sourceCache.paint(paintId));
  const internPathById = (pathId) => paths.intern(source.paths[pathId], sourceCache.path(pathId));
  const internOptionalPaintById = (paintId) => (paintId === null ? null : internPaintById(paintId));
  const remap = (command) => {
    switch (command.op) {
      case "drawPath":
        return {
          ...command,
          pathId: internPathById(command.pathId),
          paintId: internPaintById(command.paintId),
        };
      case "saveLayer":
        return { ...command, paintId: internPaintById(command.paintId) };
      case "clipPath":
        return { ...command, pathId: internPathById(command.pathId) };
      case "updateTextPosition":
        return {
          ...command,
          textPositionId: textPositions.intern(
            source.textPositions[command.textPositionId],
            sourceCache.textPosition(command.textPositionId),
          ),
        };
      case "drawText":
        return {
          ...command,
          textId: texts.intern(source.texts[command.textId], sourceCache.text(command.textId)),
          fillId: internOptionalPaintById(command.fillId),
          strokeId: internOptionalPaintById(command.strokeId),
        };
      default:
        return command;
    }
  };
  const commands = [];
  for (let i = 0; i < groups.length; i += 1) {
    const { barrier, units } = groups[i];
    if (barrier) {
      commands.push(remap(units[0].commands[0]));
      continue;
    }
    let pathId;
    if (units.length === 1 && units[0].pathIds.length === 1) {
      pathId = internPathById(units[0].pathIds[0]);
    } else {
      const pieces = [];
      for (let u = 0; u < units.length; u += 1) {
        const pids = units[u].pathIds;
        for (let p = 0; p < pids.length; p += 1) pieces.push(source.paths[pids[p]]);
      }
      pathId = paths.intern(concatPaths(pieces));
    }
    const unitCommands = units[0].commands;
    for (let c = 0; c < unitCommands.length; c += 1) {
      const command = unitCommands[c];
      commands.push({ ...command, pathId, paintId: internPaintById(command.paintId) });
    }
  }
  return {
    width: source.width,
    height: source.height,
    paints: paints.values,
    paths: paths.values,
    textPositions: textPositions.values,
    texts: texts.values,
    commands,
  };
}

/**
 * @param {bigint} mask
 * @param {bigint} bit
 * @returns {boolean}
 */
function hasLayerBit(mask, bit) {
  return (mask & bit) !== 0n;
}

/**
 * 바탕 [base]와 노선 강조 레이어 [layers]({ name, doc }[])의 그리기 명령을 합친다.
 * 반환은 { base, layers: { name, doc }[] }이고 레이어는 바탕의 부분 수열로 남는다.
 * [mergeDraws]가 false이면 그리기를 합치지 않고 넓이 없는 채우기만 뺀다. 이은 다중 윤곽선
 * path가 오히려 느린 렌더러(Skia OpenGL)를 위한 변형이 쓴다(basemap-variants.mjs).
 */
export function mergeBasemapDraws(
  base,
  layers = [],
  { maxExtent = MAX_GROUP_EXTENT, mergeDraws = true, counters = null } = {},
) {
  const baseCache = createDocKeyCache(base, counters);
  /** @type {bigint[]} */
  const layerMasks = new Array(base.commands.length).fill(0n);
  /** @type {Map<string, bigint>} */
  const bitByLayerName = new Map();
  /** @type {Array<{ name: string, bit: bigint }>} */
  const layerBits = [];
  let nextLayerBit = 1n;
  const baseKeys = base.commands.map((command) => commandKey(base, command, baseCache));
  for (const { name, doc } of layers) {
    let bit = bitByLayerName.get(name);
    if (bit === undefined) {
      bit = nextLayerBit;
      bitByLayerName.set(name, bit);
      nextLayerBit <<= 1n;
    }
    layerBits.push({ name, bit });
    for (const position of embedLayer(baseKeys, doc, name, counters)) layerMasks[position] |= bit;
  }
  const classes = classifyCommands(base, baseCache);
  const draws = [];
  for (let index = 0; index < base.commands.length; index += 1) {
    if (classes[index].paintsNothing) continue;
    draws.push({ ...classes[index], command: base.commands[index], layerMask: layerMasks[index] });
  }
  const groups = mergeDraws
    ? planGroups(buildUnits(draws, maxExtent, counters), maxExtent)
    : singleDrawUnits(draws).map(standaloneGroup);
  return {
    base: emitDoc(base, groups, baseCache),
    layers: layerBits.map(({ name, bit }) => ({
      name,
      doc: emitDoc(
        base,
        groups.filter((group) => hasLayerBit(group.layerMask, bit)),
        baseCache,
      ),
    })),
  };
}
