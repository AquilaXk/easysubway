import { octilinearSegment } from "../octolinearize-line-tracks.mjs";

// ── 8방향 유틸 ──────────────────────────────────────────────────────────────

export const DIRS = [
  { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 },
  { x: -1, y: 0 }, { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 },
].map((d) => ({ x: d.x / Math.hypot(d.x, d.y), y: d.y / Math.hypot(d.x, d.y) }));

/** dx,dy를 최근접 8방향 인덱스(0..7)로. 길이 0이면 null. */
export function snapDirIndex(dx, dy) {
  if (dx === 0 && dy === 0) return null;
  // 모든 DIRS[i]가 단위벡터이므로 양의 상수인 Math.hypot(dx, dy) 나눗셈 없이 내적 argmax와 동치.
  let best = 0;
  let bestDot = dx * DIRS[0].x + dy * DIRS[0].y;
  for (let i = 1; i < DIRS.length; i += 1) {
    const dot = dx * DIRS[i].x + dy * DIRS[i].y;
    if (dot > bestDot) {
      bestDot = dot;
      best = i;
    }
  }
  return best;
}

/** 방향 인덱스를 단위벡터로. */
export function dirVec(i) {
  return DIRS[i];
}

/** 방향 인덱스의 수직(90° 회전) 단위벡터(일관된 부호 — "왼쪽"). */
export function perpVec(i) {
  const d = DIRS[i];
  return { x: -d.y, y: d.x };
}

/**
 * 노선별 최종(락 해소된) 역 순서 목록(Map lineId → [{key,x,y}])에서, 물리
 * edge(정렬된 station key 쌍)를 공유하는 노선들을 묶어 번들을 만든다. 번들
 * 크기가 1이면(공유 없음) 오프셋 0. 반환: Map("lineId|key1|key2" → offsetIndex,
 * bundleSize) — 렌더 단계에서 edge별 수직 오프셋 계산에 쓴다.
 */
export function detectCorridorBundles(lineStationSeqs) {
  const edgeLines = new Map(); // edgeKey → Set(lineId)
  const edgeKeyOf = (k1, k2) =>
    [k1, k2].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("|");
  for (const [lineId, seqOrPieces] of lineStationSeqs) {
    const pieces = Array.isArray(seqOrPieces[0]) ? seqOrPieces : [seqOrPieces];
    for (const seq of pieces) {
      for (let i = 0; i + 1 < seq.length; i += 1) {
        const ek = edgeKeyOf(seq[i].key, seq[i + 1].key);
        if (!edgeLines.has(ek)) edgeLines.set(ek, new Set());
        edgeLines.get(ek).add(lineId);
      }
    }
  }
  const assignment = new Map(); // "lineId#edgeKey" → { index, size }
  for (const [ek, lineSet] of edgeLines) {
    if (lineSet.size < 2) continue;
    const sortedLines = [...lineSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    sortedLines.forEach((lineId, index) => {
      assignment.set(`${lineId}#${ek}`, { index, size: sortedLines.length });
    });
  }
  return { assignment, edgeKeyOf };
}

/**
 * 위상(같은 station-pair edge 공유)이 아니라 기하학적 공선+구간겹침으로
 * 우연히 포개지는 노선쌍을 찾아 같은 assignment(bundles)에 추가한다.
 */
export function detectGeometricCorridorBundles(finalPiecesBySlug, bundles, collinearFn, opts = {}) {
  const { assignment, edgeKeyOf } = bundles;
  const { maxSeparationForBundlePx = 3 } = opts;
  const edgesBySlug = new Map();
  for (const [slug, pieces] of finalPiecesBySlug) {
    const edges = [];
    for (const seq of pieces) {
      for (let i = 0; i + 1 < seq.length; i += 1) {
        edges.push({ a: seq[i], b: seq[i + 1], ek: edgeKeyOf(seq[i].key, seq[i + 1].key) });
      }
    }
    edgesBySlug.set(slug, edges);
  }
  const slugs = [...edgesBySlug.keys()];
  const coBundle = new Map(); // "slug#ek" → { slug, ek, partners: Set(slug) }
  const entryFor = (slug, ek) => {
    const key = `${slug}#${ek}`;
    if (!coBundle.has(key)) coBundle.set(key, { slug, ek, partners: new Set([slug]) });
    return coBundle.get(key);
  };
  for (let i = 0; i < slugs.length; i += 1) {
    for (let j = i + 1; j < slugs.length; j += 1) {
      for (const eA of edgesBySlug.get(slugs[i])) {
        for (const eB of edgesBySlug.get(slugs[j])) {
          const ov = collinearFn(eA, eB);
          if (ov && ov.separationPx < maxSeparationForBundlePx && ov.overlapLenPx > 1) {
            entryFor(slugs[i], eA.ek).partners.add(slugs[j]);
            entryFor(slugs[j], eB.ek).partners.add(slugs[i]);
          }
        }
      }
    }
  }
  for (const [key, entry] of coBundle) {
    if (assignment.has(key)) continue; // 위상 번들 우선(이미 배정됨).
    if (entry.partners.size < 2) continue;
    const sorted = [...entry.partners].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    assignment.set(key, { index: sorted.indexOf(entry.slug), size: sorted.length });
  }
  return bundles;
}

/**
 * G-NODE-STRAIGHT(노드 직선여유) 위반을 일으키는 edge를 완전 8선형(축 또는 45°)으로
 * 미세 정렬한다.
 */
export function resolveNodeClearanceByMicroAlign(finalPiecesBySlug, locked, opts = {}) {
  const { thresholdPx = 6, maxRounds = 6, bundles = null, bundleSpacingPx = 0 } = opts;
  const movedKeys = new Set();
  const fixes = [];
  let skipped = [];

  const pieceKeysBySlug = new Map();
  const touches = new Map();
  for (const [slug, pieces] of finalPiecesBySlug) {
    const keyPieces = pieces.map((seq) => seq.map((s) => s.key));
    pieceKeysBySlug.set(slug, keyPieces);
    keyPieces.forEach((keys, pieceIdx) => {
      keys.forEach((key, idx) => {
        if (!touches.has(key)) touches.set(key, []);
        touches.get(key).push({ slug, pieceIdx, idx });
      });
    });
  }

  function posOf(key) {
    return locked.get(key);
  }
  function renderedOf(slug, pieceIdx) {
    const keys = pieceKeysBySlug.get(slug)[pieceIdx];
    const seq = keys.map((k) => ({ key: k, ...(posOf(k) ?? { x: 0, y: 0 }) }));
    if (!bundles) return seq;
    return applyCorridorBundleOffsets(slug, seq, bundles, bundleSpacingPx);
  }
  function legsOk(p, q, threshold) {
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const adx = Math.abs(dx);
    const ady = Math.abs(dy);
    if (adx < 1e-6 && ady < 1e-6) return false;
    if (dx === 0 || dy === 0 || adx === ady) return true;
    const diag = Math.min(adx, ady);
    const longAxis = Math.max(adx, ady);
    return diag * Math.SQRT2 >= threshold && longAxis - diag >= threshold;
  }
  function wouldBreakOtherEdges(key, delta, excludeSlug, excludePieceIdx, excludeIdx, threshold) {
    for (const t of touches.get(key) ?? []) {
      const keys = pieceKeysBySlug.get(t.slug)[t.pieceIdx];
      const sameTouchSet = t.slug === excludeSlug && t.pieceIdx === excludePieceIdx;
      const rendered = renderedOf(t.slug, t.pieceIdx);
      const prevIsExcluded = sameTouchSet && t.idx === excludeIdx + 1;
      if (t.idx > 0 && !prevIsExcluded) {
        const p = rendered[t.idx - 1];
        const qAfter = { x: rendered[t.idx].x + delta.x, y: rendered[t.idx].y + delta.y };
        if (!legsOk(p, qAfter, threshold)) return true;
      }
      const nextIsExcluded = sameTouchSet && t.idx === excludeIdx;
      if (t.idx + 1 < keys.length && !nextIsExcluded) {
        const pAfter = { x: rendered[t.idx].x + delta.x, y: rendered[t.idx].y + delta.y };
        const q = rendered[t.idx + 1];
        if (!legsOk(pAfter, q, threshold)) return true;
      }
    }
    return false;
  }

  for (let round = 0; round < maxRounds; round += 1) {
    let anyFixed = false;
    skipped = [];
    for (const [slug, keyPieces] of pieceKeysBySlug) {
      for (let pieceIdx = 0; pieceIdx < keyPieces.length; pieceIdx += 1) {
        const keys = keyPieces[pieceIdx];
        for (let i = 0; i + 1 < keys.length; i += 1) {
          const rendered = renderedOf(slug, pieceIdx);
          const a = rendered[i];
          const b = rendered[i + 1];
          if (!a || !b) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const adx = Math.abs(dx);
          const ady = Math.abs(dy);
          if (dx === 0 || dy === 0 || adx === ady) continue;
          const diag = Math.min(adx, ady);
          const longAxis = Math.max(adx, ady);
          const legAtA = diag * Math.SQRT2;
          const legAtB = longAxis - diag;
          if (legAtA >= thresholdPx && legAtB >= thresholdPx) continue;

          const useDiagonalSnap = legAtB < diag;
          const snapY = adx > ady;
          const signX = Math.sign(dx) || 1;
          const signY = Math.sign(dy) || 1;
          let deltaForA;
          let deltaForB;
          let moveCostPx;
          if (useDiagonalSnap) {
            deltaForA = snapY
              ? { x: signX * legAtB, y: 0 }
              : { x: 0, y: signY * legAtB };
            deltaForB = snapY ? { x: -signX * legAtB, y: 0 } : { x: 0, y: -signY * legAtB };
            moveCostPx = legAtB;
          } else {
            deltaForA = snapY ? { x: 0, y: b.y - a.y } : { x: b.x - a.x, y: 0 };
            deltaForB = snapY ? { x: 0, y: a.y - b.y } : { x: a.x - b.x, y: 0 };
            moveCostPx = diag;
          }
          const aBreaks = wouldBreakOtherEdges(keys[i], deltaForA, slug, pieceIdx, i, thresholdPx);
          const bBreaks = wouldBreakOtherEdges(keys[i + 1], deltaForB, slug, pieceIdx, i, thresholdPx);
          let target = null;
          if (!bBreaks) target = "b";
          else if (!aBreaks) target = "a";
          if (!target) {
            skipped.push({
              slug,
              station: keys[i],
              partnerStation: keys[i + 1],
              diagPx: Math.round(diag * 100) / 100,
              reason: "양끝 모두 옮기면 다른 이웃 edge가 위반(또는 악화)됨 — 연쇄 방지로 스킵",
            });
            continue;
          }

          const key = target === "a" ? keys[i] : keys[i + 1];
          const delta = target === "a" ? deltaForA : deltaForB;
          const rawCur = posOf(key);
          const next = { x: rawCur.x + delta.x, y: rawCur.y + delta.y };
          locked.set(key, next);
          movedKeys.add(key);
          fixes.push({
            slug,
            station: key,
            from: { x: rawCur.x, y: rawCur.y },
            to: next,
            diagPx: Math.round(moveCostPx * 100) / 100,
          });
          anyFixed = true;
        }
      }
    }
    if (!anyFixed) break;
  }
  return { movedKeys, fixes, skipped };
}

/**
 * 위상적으로 무관한 두 노선의 edge가 우연히 공선+구간겹침이면, 겹치는 쪽 run의
 * 실제 역을 edge 수직 방향으로 강체 이동해 분리한다.
 */
export function resolveOverlapsByMovingStations(finalPiecesBySlug, locked, opts = {}) {
  const {
    offsetPx = 8,
    maxSeparationForOverlapPx = 2,
    maxIters = 80,
    bundles = null,
    bundleSpacingPx = 0,
  } = opts;
  const clusterCounts = new Map();
  const movedKeys = new Set();

  function seqsFor(slug) {
    return finalPiecesBySlug.get(slug).map((seq) =>
      seq.map((s) => ({ key: s.key, ...(locked.get(s.key) ?? s) })),
    );
  }

  function renderedSeqsFor(slug, seqs) {
    if (!bundles) return seqs;
    return seqs.map((seq) => applyCorridorBundleOffsets(slug, seq, bundles, bundleSpacingPx));
  }

  function edgeDirMatches(seq, i, target) {
    if (i < 0 || i + 1 >= seq.length) return false;
    const d = snapDirIndex(seq[i + 1].x - seq[i].x, seq[i + 1].y - seq[i].y);
    return d !== null && d % 4 === target;
  }

  function subSegmentsOf(seq) {
    const out = [];
    for (let i = 0; i + 1 < seq.length; i += 1) {
      const realA = seq[i];
      const realB = seq[i + 1];
      const pts = octilinearSegment(realA, realB);
      for (let k = 0; k + 1 < pts.length; k += 1) {
        out.push({ edgeIndex: i, a: pts[k], b: pts[k + 1], realA, realB });
      }
    }
    return out;
  }

  for (let iter = 0; iter < maxIters; iter += 1) {
    const slugs = [...finalPiecesBySlug.keys()].sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    let anyMoved = false;

    for (let i = 0; i < slugs.length; i += 1) {
      for (let j = i + 1; j < slugs.length; j += 1) {
        const slugA = slugs[i];
        const slugB = slugs[j];
        let fixedThisGuard = true;
        for (let guard = 0; guard < 40 && fixedThisGuard; guard += 1) {
          fixedThisGuard = false;
          const seqsA = seqsFor(slugA);
          const seqsB = seqsFor(slugB);
          const renderedA = renderedSeqsFor(slugA, seqsA);
          const renderedB = renderedSeqsFor(slugB, seqsB);
          pairScan: for (let pai = 0; pai < seqsA.length; pai += 1) {
            for (const eA of subSegmentsOf(renderedA[pai])) {
              for (let pbi = 0; pbi < seqsB.length; pbi += 1) {
                const seqB = seqsB[pbi];
                for (const eB of subSegmentsOf(renderedB[pbi])) {
                  const bi = eB.edgeIndex;
                  if (
                    eA.realA.key === eB.realA.key || eA.realA.key === eB.realB.key ||
                    eA.realB.key === eB.realA.key || eA.realB.key === eB.realB.key
                  ) {
                    continue;
                  }
                  const degA = segmentAngleDegLocal(eA.a, eA.b);
                  const degB = segmentAngleDegLocal(eB.a, eB.b);
                  if (degA === null || degB === null) continue;
                  let diff = Math.abs(degA - degB);
                  if (diff > 90) diff = 180 - diff;
                  if (diff > 0.5) continue;
                  const dirIndex = snapDirIndex(eA.b.x - eA.a.x, eA.b.y - eA.a.y);
                  if (dirIndex === null) continue;
                  const canonicalDir = dirIndex % 4;
                  const v = perpVec(canonicalDir);
                  const signedPerp = (p) => (p.x - eA.a.x) * v.x + (p.y - eA.a.y) * v.y;
                  const pA = signedPerp(eB.a);
                  const pB = signedPerp(eB.b);
                  const maxAbsPerp = Math.max(Math.abs(pA), Math.abs(pB));
                  if (maxAbsPerp >= maxSeparationForOverlapPx) continue;
                  const u = { x: v.y, y: -v.x };
                  const alongOf = (p) => (p.x - eA.a.x) * u.x + (p.y - eA.a.y) * u.y;
                  const aMinMax = [0, alongOf(eA.b)].sort((x, y) => x - y);
                  const bMinMax = [alongOf(eB.a), alongOf(eB.b)].sort((x, y) => x - y);
                  const overlapLen = Math.min(aMinMax[1], bMinMax[1]) - Math.max(aMinMax[0], bMinMax[0]);
                  if (overlapLen <= 1) continue;

                  let lo = bi;
                  let hi = bi + 1;
                  while (lo > 0 && edgeDirMatches(seqB, lo - 1, canonicalDir)) lo -= 1;
                  while (hi + 1 < seqB.length && edgeDirMatches(seqB, hi, canonicalDir)) hi += 1;

                  const sign = pA + pB >= 0 ? 1 : -1;
                  const push = { x: v.x * sign * offsetPx, y: v.y * sign * offsetPx };
                  for (let k = lo; k <= hi; k += 1) {
                    const key = seqB[k].key;
                    const cur = locked.get(key);
                    if (!cur) continue;
                    locked.set(key, { x: cur.x + push.x, y: cur.y + push.y });
                    movedKeys.add(key);
                  }
                  const ck = [slugA, slugB]
                    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
                    .join("|");
                  clusterCounts.set(ck, (clusterCounts.get(ck) ?? 0) + 1);
                  anyMoved = true;
                  fixedThisGuard = true;
                  break pairScan;
                }
              }
            }
          }
        }
      }
    }
    if (!anyMoved) break;
  }
  const clusters = [...clusterCounts.entries()].map(([k, count]) => {
    const [lineA, lineB] = k.split("|");
    return { lineA, lineB, edgesMoved: count };
  });
  return { movedKeys, clusters };
}

function segmentAngleDegLocal(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) return null;
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  return deg;
}

/**
 * 노선의 최종 역 순서에 번들 오프셋을 적용한 "렌더용" 좌표열을 만든다.
 */
export function applyCorridorBundleOffsets(lineId, seq, bundles, spacingPx) {
  const { assignment, edgeKeyOf } = bundles;
  const accum = new Map();
  for (let i = 0; i + 1 < seq.length; i += 1) {
    const a = seq[i];
    const b = seq[i + 1];
    const ek = edgeKeyOf(a.key, b.key);
    const info = assignment.get(`${lineId}#${ek}`);
    if (!info) continue;
    const dirIndex = snapDirIndex(b.x - a.x, b.y - a.y);
    if (dirIndex === null) continue;
    const canonicalDir = dirIndex % 4;
    const v = perpVec(canonicalDir);
    const off = (info.index - (info.size - 1) / 2) * spacingPx;
    for (const p of [a, b]) {
      if (!accum.has(p.key)) accum.set(p.key, { sx: 0, sy: 0, n: 0 });
      const acc = accum.get(p.key);
      acc.sx += v.x * off;
      acc.sy += v.y * off;
      acc.n += 1;
    }
  }
  return seq.map((p) => {
    const acc = accum.get(p.key);
    if (!acc) return { ...p };
    return { key: p.key, x: p.x + acc.sx / acc.n, y: p.y + acc.sy / acc.n };
  });
}

/** annotated 정점열에서 synthetic(코너) 정점 수. */
export function countBends(vertices) {
  return vertices.filter((v) => v.synthetic).length;
}
