#!/usr/bin/env node
/**
 * 교통약자 영구 Fail-Closed 적용 시 HTTP 503(FACILITY_STATUS_UNAVAILABLE) 발생 빈도 실측 도구.
 *
 * - 62.1% 기준 출처(전국 번들 943역 중 시설 보유 586역=62.14%, 설치 엘리베이터 보유 585역=62.04%)를
 *   nationwide-production-canonical-pack.json(및 선택적 route-edge 입력)에서 직접 검증한다.
 * - 정보없음(NO_DATA_UNCOVERED -> 503 FACILITY_STATUS_UNAVAILABLE),
 *   미설치 확정(NOT_INSTALLED_CONFIRMED -> 422),
 *   고장 확정(CONFIRMED_OUTAGE -> 우회 또는 422 ACCESSIBILITY_CONSTRAINT_UNSATISFIED)을
 *   명시적으로 분리해 집계한다.
 * - 동일 권역 O/D 쌍(출발+도착) 및 (역, 노선) 상태 그래프 BFS 최단 경로(출발+환승+도착)에서
 *   정적 시설 기준과 실시간 피드 운영자 기준의 503 비율을 결정적으로 계산한다.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

export const DEFAULT_CANONICAL_PACK_PATH = "tools/datapack/release/nationwide-production-canonical-pack.json";
export const DEFAULT_ROUTE_EDGE_INPUT_PATH = "tools/datapack/release/nationwide-route-edge-input.json";
export const DEFAULT_MAX_INPUT_BYTES = 64 * 1024 * 1024; // 64 MiB fail-closed cap
export const DEFAULT_OUTAGE_SENSITIVITY_RATES = Object.freeze([0.005, 0.01, 0.02, 0.05]);

// 현행 실시간 엘리베이터 가동 상태 수집기(SeoulMetroElevatorStatusCollector, getFcElvtr)가
// 지원하는 단일 공식 운영자 ID.
export const LIVE_FEED_OPERATOR_IDS = Object.freeze(["seoul-metro"]);

const MAX_STATIONS = 20_000;
const MAX_FACILITIES = 200_000;
const MAX_EDGES = 200_000;

const FLAG_NO_DATA = 1;
const FLAG_CONFIRMED_OUTAGE = 2;
const FLAG_NOT_INSTALLED = 4;
const FLAG_NO_LIVE_FEED = 8;

export class AccessibilityMeasureError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AccessibilityMeasureError";
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail) {
  throw new AccessibilityMeasureError(code, detail);
}

function roundRatio(numerator, denominator) {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 1_000_000) / 1_000_000;
}

function roundPercent(numerator, denominator) {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 10_000) / 100;
}

function readJsonBounded(filePath, maxBytes, label) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `${label} path must be non-empty`);
  }
  if (!existsSync(filePath)) {
    fail("E_ACCESSIBILITY_MEASURE_IO", `${label} file not found: ${filePath}`);
  }
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    fail("E_ACCESSIBILITY_MEASURE_IO", `${label} is not a regular file: ${filePath}`);
  }
  if (stat.size > maxBytes) {
    fail(
      "E_ACCESSIBILITY_MEASURE_LIMIT",
      `${label} exceeds maxBytes (${stat.size} > ${maxBytes}): ${filePath}`,
    );
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `${label} is not valid JSON: ${error.message}`);
  }
}

/**
 * 역 단위 엘리베이터 접근성 상태를 정보없음·미설치 확정·고장 확정·정적 설치(실시간 미확인)로 분류한다.
 */
export function classifyStationAccessibilityState({
  installedElevatorCount,
  notInstalledElevatorCount,
  confirmedOutageElevatorCount,
}) {
  for (const [label, value] of [
    ["installedElevatorCount", installedElevatorCount],
    ["notInstalledElevatorCount", notInstalledElevatorCount],
    ["confirmedOutageElevatorCount", confirmedOutageElevatorCount],
  ]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `${label} must be a non-negative integer`);
    }
  }
  if (confirmedOutageElevatorCount > 0) {
    return {
      classification: "CONFIRMED_OUTAGE",
      http503OnPerStationFailClosed: false,
      semanticOutcome: "REROUTE_OR_422_ACCESSIBILITY_CONSTRAINT_UNSATISFIED",
    };
  }
  if (installedElevatorCount > 0) {
    return {
      classification: "STATIC_INSTALLED_OPERATIONAL_UNKNOWN",
      http503OnPerStationFailClosed: false,
      semanticOutcome: "STATIC_COVERED_REALTIME_UNVERIFIED",
    };
  }
  if (notInstalledElevatorCount > 0) {
    return {
      classification: "NOT_INSTALLED_CONFIRMED",
      http503OnPerStationFailClosed: false,
      semanticOutcome: "422_ACCESSIBILITY_CONSTRAINT_UNSATISFIED",
    };
  }
  return {
    classification: "NO_DATA_UNCOVERED",
    http503OnPerStationFailClosed: true,
    semanticOutcome: "503_FACILITY_STATUS_UNAVAILABLE",
  };
}

function extractPack(canonicalPack) {
  if (!canonicalPack || typeof canonicalPack !== "object") {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", "canonicalPack must be an object");
  }
  const pack = Array.isArray(canonicalPack.packs) ? canonicalPack.packs[0] : canonicalPack;
  if (!pack || typeof pack !== "object") {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", "canonicalPack must contain a pack object");
  }
  const stations = pack.stations;
  const facilities = pack.facilities;
  if (!Array.isArray(stations) || stations.length === 0 || stations.length > MAX_STATIONS) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `stations count out of bounds: ${stations?.length}`);
  }
  if (!Array.isArray(facilities) || facilities.length > MAX_FACILITIES) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `facilities count out of bounds: ${facilities?.length}`);
  }
  const networkEdges = Array.isArray(pack.networkEdges) ? pack.networkEdges : [];
  if (networkEdges.length > MAX_EDGES) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `networkEdges count out of bounds: ${networkEdges.length}`);
  }
  return {
    packId: typeof pack.id === "string" ? pack.id : "unknown",
    stations,
    operators: Array.isArray(pack.operators) ? pack.operators : [],
    lines: Array.isArray(pack.lines) ? pack.lines : [],
    stationLines: Array.isArray(pack.stationLines) ? pack.stationLines : [],
    facilities,
    evidence: Array.isArray(pack.stationFacilityEvidence) ? pack.stationFacilityEvidence : [],
    networkEdges,
    transferRules: Array.isArray(pack.transferRules) ? pack.transferRules : [],
    stationPathwayEdges: Array.isArray(pack.stationPathwayEdges) ? pack.stationPathwayEdges : [],
  };
}

function parseNodeId(nodeId) {
  if (typeof nodeId !== "string") return null;
  const sep = nodeId.indexOf(":");
  if (sep <= 0 || sep >= nodeId.length - 1) return null;
  return {
    stationId: nodeId.slice(0, sep),
    lineId: nodeId.slice(sep + 1),
  };
}

function computeSameRegionOdEndpoints(stations, stationFlags) {
  const byRegion = new Map();
  for (let i = 0; i < stations.length; i += 1) {
    const region = stations[i].region || "UNSPECIFIED";
    let list = byRegion.get(region);
    if (!list) {
      list = [];
      byRegion.set(region, list);
    }
    list.push(i);
  }

  let totalPairs = 0;
  let http503NoDataPairs = 0;
  let confirmedOutageNon503Pairs = 0;
  let notInstalledConfirmedNon503Pairs = 0;
  let passPairs = 0;
  let liveFeed503Pairs = 0;

  const regionStats = {};
  for (const [region, indices] of [...byRegion.entries()].sort((a, b) => codepointCompare(a[0], b[0]))) {
    const n = indices.length;
    const regionTotal = n * (n - 1);
    let rNoData = 0;
    let rOutage = 0;
    let rNotInstalled = 0;
    let rPass = 0;
    let rLive503 = 0;

    let countNoData = 0;
    let countOutage = 0;
    let countNotInstalled = 0;
    let countNoLive = 0;
    for (const idx of indices) {
      const f = stationFlags[idx];
      if (f & FLAG_NO_DATA) countNoData += 1;
      else if (f & FLAG_CONFIRMED_OUTAGE) countOutage += 1;
      else if (f & FLAG_NOT_INSTALLED) countNotInstalled += 1;
      if (f & FLAG_NO_LIVE_FEED) countNoLive += 1;
    }
    const countClean = n - countNoData - countOutage - countNotInstalled;

    // Ordered pairs (O != D) counted in O(1) per region via exact inclusion-exclusion:
    // Priority: NO_DATA (503) > CONFIRMED_OUTAGE (422/reroute) > NOT_INSTALLED (422) > PASS.
    const nonNoData = n - countNoData;
    rNoData = regionTotal - nonNoData * (nonNoData - 1);

    const noDataOrOutage = countNoData + countOutage;
    const withoutNoDataOrOutage = n - noDataOrOutage;
    rOutage = nonNoData * (nonNoData - 1) - withoutNoDataOrOutage * (withoutNoDataOrOutage - 1);

    rPass = countClean * (countClean - 1);
    rNotInstalled = regionTotal - rNoData - rOutage - rPass;

    const liveCovered = n - countNoLive;
    rLive503 = regionTotal - liveCovered * (liveCovered - 1);

    totalPairs += regionTotal;
    http503NoDataPairs += rNoData;
    confirmedOutageNon503Pairs += rOutage;
    notInstalledConfirmedNon503Pairs += rNotInstalled;
    passPairs += rPass;
    liveFeed503Pairs += rLive503;

    regionStats[region] = {
      totalPairs: regionTotal,
      http503NoDataPairs: rNoData,
      http503NoDataRatio: roundRatio(rNoData, regionTotal),
      http503NoDataPercent: roundPercent(rNoData, regionTotal),
      confirmedOutageNon503Pairs: rOutage,
      notInstalledConfirmedNon503Pairs: rNotInstalled,
      passPairs: rPass,
      liveFeed503NoDataPairs: rLive503,
      liveFeed503NoDataPercent: roundPercent(rLive503, regionTotal),
    };
  }

  return {
    staticEndpoints: {
      totalPairs,
      http503NoDataPairs,
      http503NoDataRatio: roundRatio(http503NoDataPairs, totalPairs),
      http503NoDataPercent: roundPercent(http503NoDataPairs, totalPairs),
      confirmedOutageNon503Pairs,
      confirmedOutageNon503Percent: roundPercent(confirmedOutageNon503Pairs, totalPairs),
      notInstalledConfirmedNon503Pairs,
      notInstalledConfirmedNon503Percent: roundPercent(notInstalledConfirmedNon503Pairs, totalPairs),
      passPairs,
      passPercent: roundPercent(passPairs, totalPairs),
    },
    liveFeedEndpoints: {
      totalPairs,
      http503NoDataPairs: liveFeed503Pairs,
      http503NoDataRatio: roundRatio(liveFeed503Pairs, totalPairs),
      http503NoDataPercent: roundPercent(liveFeed503Pairs, totalPairs),
      coveredPairs: totalPairs - liveFeed503Pairs,
      coveredPercent: roundPercent(totalPairs - liveFeed503Pairs, totalPairs),
    },
    byRegion: regionStats,
  };
}

/**
 * (역, 노선) 상태 그래프에서 모든 출발역에 대해 BFS 최단 경로를 실행한다.
 * 열차 통과역은 엘리베이터를 쓰지 않으므로 플래그에 누적하지 않고,
 * 출발역 + 환승역(노선 변경 지점) + 도착역의 시설 상태만 정확히 합산한다.
 */
function computeShortestPathWithTransfers({
  stations,
  stationIndexById,
  stationLines,
  networkEdges,
  transferRules,
  stationFlags,
}) {
  const nodeKeyToIndex = new Map();
  const nodeStationIdx = [];
  const stationToNodes = Array.from({ length: stations.length }, () => []);

  function ensureNode(stationId, lineId) {
    const sIdx = stationIndexById.get(stationId);
    if (sIdx === undefined) return -1;
    const key = `${stationId}:${lineId}`;
    let nIdx = nodeKeyToIndex.get(key);
    if (nIdx === undefined) {
      nIdx = nodeStationIdx.length;
      nodeKeyToIndex.set(key, nIdx);
      nodeStationIdx.push(sIdx);
      stationToNodes[sIdx].push(nIdx);
    }
    return nIdx;
  }

  for (const sl of stationLines) {
    if (sl?.stationId && sl?.lineId) {
      ensureNode(sl.stationId, sl.lineId);
    }
  }

  const rideAdj = [];
  const transferAdj = [];
  function syncAdjSize() {
    while (rideAdj.length < nodeStationIdx.length) {
      rideAdj.push([]);
      transferAdj.push([]);
    }
  }

  for (const edge of networkEdges) {
    const from = parseNodeId(edge?.fromNodeId);
    const to = parseNodeId(edge?.toNodeId);
    if (!from || !to) continue;
    const u = ensureNode(from.stationId, from.lineId);
    const v = ensureNode(to.stationId, to.lineId);
    if (u === -1 || v === -1) continue;
    syncAdjSize();
    rideAdj[u].push(v);
    rideAdj[v].push(u);
  }
  syncAdjSize();

  // 동일 역 내 다중 노선 환승 연결(5개 권역 전체 커버)
  for (let sIdx = 0; sIdx < stationToNodes.length; sIdx += 1) {
    const nodes = stationToNodes[sIdx];
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        transferAdj[nodes[i]].push(nodes[j]);
        transferAdj[nodes[j]].push(nodes[i]);
      }
    }
  }

  // transferRules의 명시적 환승(역외 환승 포함) 추가
  for (const rule of transferRules) {
    if (!rule?.fromStationId || !rule?.fromLineId || !rule?.toStationId || !rule?.toLineId) continue;
    const u = ensureNode(rule.fromStationId, rule.fromLineId);
    const v = ensureNode(rule.toStationId, rule.toLineId);
    if (u === -1 || v === -1 || u === v) continue;
    syncAdjSize();
    transferAdj[u].push(v);
  }

  const numNodes = nodeStationIdx.length;
  const numStations = stations.length;
  const dist = new Int32Array(numNodes);
  const pathFlags = new Uint8Array(numNodes);
  const queue = new Int32Array(numNodes);
  const bestStationDist = new Int32Array(numStations);
  const bestStationFlags = new Uint8Array(numStations);

  let totalReachablePairs = 0;
  let http503NoDataPairs = 0;
  let confirmedOutageNon503Pairs = 0;
  let notInstalledConfirmedNon503Pairs = 0;
  let passPairs = 0;
  let liveFeed503NoDataPairs = 0;

  for (let origin = 0; origin < numStations; origin += 1) {
    const startNodes = stationToNodes[origin];
    if (startNodes.length === 0) continue;

    dist.fill(-1);
    pathFlags.fill(0);
    bestStationDist.fill(-1);
    bestStationFlags.fill(0);

    let head = 0;
    let tail = 0;
    const originFlag = stationFlags[origin];
    for (const startNode of startNodes) {
      dist[startNode] = 0;
      pathFlags[startNode] = originFlag;
      queue[tail++] = startNode;
    }

    while (head < tail) {
      const u = queue[head++];
      const nextDist = dist[u] + 1;
      const curFlags = pathFlags[u];

      const rides = rideAdj[u];
      for (let i = 0; i < rides.length; i += 1) {
        const v = rides[i];
        if (dist[v] === -1) {
          dist[v] = nextDist;
          pathFlags[v] = curFlags;
          queue[tail++] = v;
        }
      }

      const transfers = transferAdj[u];
      if (transfers.length > 0) {
        const transferStationFlag = stationFlags[nodeStationIdx[u]];
        const withTransfer = curFlags | transferStationFlag;
        for (let i = 0; i < transfers.length; i += 1) {
          const v = transfers[i];
          if (dist[v] === -1) {
            dist[v] = nextDist;
            pathFlags[v] = withTransfer | stationFlags[nodeStationIdx[v]];
            queue[tail++] = v;
          }
        }
      }
    }

    for (let nIdx = 0; nIdx < numNodes; nIdx += 1) {
      const d = dist[nIdx];
      if (d === -1) continue;
      const dest = nodeStationIdx[nIdx];
      if (dest === origin) continue;
      const combined = pathFlags[nIdx] | stationFlags[dest];
      if (bestStationDist[dest] === -1 || d < bestStationDist[dest]) {
        bestStationDist[dest] = d;
        bestStationFlags[dest] = combined;
      }
    }

    const originRegion = stations[origin].region || "UNSPECIFIED";
    for (let dest = 0; dest < numStations; dest += 1) {
      if (dest === origin || bestStationDist[dest] === -1) continue;
      if ((stations[dest].region || "UNSPECIFIED") !== originRegion) continue;
      totalReachablePairs += 1;
      const f = bestStationFlags[dest];
      if (f & FLAG_NO_DATA) http503NoDataPairs += 1;
      else if (f & FLAG_CONFIRMED_OUTAGE) confirmedOutageNon503Pairs += 1;
      else if (f & FLAG_NOT_INSTALLED) notInstalledConfirmedNon503Pairs += 1;
      else passPairs += 1;
      if (f & FLAG_NO_LIVE_FEED) liveFeed503NoDataPairs += 1;
    }
  }

  return {
    staticShortestPath: {
      totalReachablePairs,
      http503NoDataPairs,
      http503NoDataRatio: roundRatio(http503NoDataPairs, totalReachablePairs),
      http503NoDataPercent: roundPercent(http503NoDataPairs, totalReachablePairs),
      confirmedOutageNon503Pairs,
      confirmedOutageNon503Percent: roundPercent(confirmedOutageNon503Pairs, totalReachablePairs),
      notInstalledConfirmedNon503Pairs,
      notInstalledConfirmedNon503Percent: roundPercent(notInstalledConfirmedNon503Pairs, totalReachablePairs),
      passPairs,
      passPercent: roundPercent(passPairs, totalReachablePairs),
    },
    liveFeedShortestPath: {
      totalReachablePairs,
      http503NoDataPairs: liveFeed503NoDataPairs,
      http503NoDataRatio: roundRatio(liveFeed503NoDataPairs, totalReachablePairs),
      http503NoDataPercent: roundPercent(liveFeed503NoDataPairs, totalReachablePairs),
      coveredPairs: totalReachablePairs - liveFeed503NoDataPairs,
      coveredPercent: roundPercent(totalReachablePairs - liveFeed503NoDataPairs, totalReachablePairs),
    },
  };
}

/**
 * 전국 역·시설·경로 간선 데이터에서 교통약자 영구 Fail-Closed 503 빈도를 실측한다.
 */
export function measureAccessibilityFailClosed503({
  canonicalPack,
  routeEdges = [],
  confirmedOutageStationIds = [],
  liveFeedOperatorIds = LIVE_FEED_OPERATOR_IDS,
  outageSensitivityRates = DEFAULT_OUTAGE_SENSITIVITY_RATES,
}) {
  const {
    packId,
    stations,
    operators,
    lines,
    stationLines,
    facilities,
    evidence,
    networkEdges,
    transferRules,
    stationPathwayEdges,
  } = extractPack(canonicalPack);

  if (!Array.isArray(routeEdges) || routeEdges.length > MAX_EDGES) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", "routeEdges must be a bounded array");
  }
  if (!Array.isArray(confirmedOutageStationIds)) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", "confirmedOutageStationIds must be an array");
  }
  if (!Array.isArray(outageSensitivityRates)) {
    fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", "outageSensitivityRates must be an array");
  }
  for (const rate of outageSensitivityRates) {
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0 || rate > 1) {
      fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `outageSensitivityRate out of [0, 1]: ${String(rate)}`);
    }
  }

  const confirmedOutageSet = new Set(confirmedOutageStationIds);
  const liveOperatorSet = new Set(liveFeedOperatorIds);

  const stationIndexById = new Map();
  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    if (!st || typeof st.id !== "string" || st.id.length === 0) {
      fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `invalid station at index ${i}`);
    }
    stationIndexById.set(st.id, i);
  }

  const operatorNameById = new Map(operators.map((op) => [op.id, op.nameKo || op.id]));
  const lineOperatorById = new Map(lines.map((line) => [line.id, line.operatorId]));
  const stationOperatorIds = Array.from({ length: stations.length }, () => new Set());
  for (const sl of stationLines) {
    const sIdx = stationIndexById.get(sl?.stationId);
    const opId = lineOperatorById.get(sl?.lineId);
    if (sIdx !== undefined && opId) {
      stationOperatorIds[sIdx].add(opId);
    }
  }

  const anyFacilityStationSet = new Set();
  const installedFacilityStationSet = new Set();
  const installedElevatorCountByStation = new Int32Array(stations.length);
  const notInstalledElevatorCountByStation = new Int32Array(stations.length);
  const confirmedOutageElevatorCountByStation = new Int32Array(stations.length);

  let staticOperationalUnknownFacilities = 0;
  let staticConfirmedOutageFacilities = 0;
  let smrtElevBoundFacilities = 0;
  let installedFacilities = 0;
  let notInstalledFacilities = 0;

  for (const fac of facilities) {
    if (!fac || typeof fac !== "object") continue;
    if (fac.installationStatus === "INSTALLED") installedFacilities += 1;
    else if (fac.installationStatus === "NOT_INSTALLED") notInstalledFacilities += 1;

    if (fac.operationalStatus === "OUT_OF_SERVICE") staticConfirmedOutageFacilities += 1;
    else staticOperationalUnknownFacilities += 1;

    if (typeof fac.id === "string" && fac.id.startsWith("smrt-elev:")) {
      smrtElevBoundFacilities += 1;
    }

    const sIdx = stationIndexById.get(fac.stationId);
    if (sIdx === undefined) continue;
    anyFacilityStationSet.add(fac.stationId);
    if (fac.installationStatus === "INSTALLED") {
      installedFacilityStationSet.add(fac.stationId);
    }
    if (fac.type === "ELEVATOR") {
      if (fac.installationStatus === "INSTALLED") {
        installedElevatorCountByStation[sIdx] += 1;
      } else if (fac.installationStatus === "NOT_INSTALLED") {
        notInstalledElevatorCountByStation[sIdx] += 1;
      }
      if (fac.operationalStatus === "OUT_OF_SERVICE") {
        confirmedOutageElevatorCountByStation[sIdx] += 1;
      }
    }
  }

  // 명시적 시뮬레이션 고장 역 반영(고장 확정 vs 정보없음 분리 검증용)
  for (const stationId of confirmedOutageSet) {
    const sIdx = stationIndexById.get(stationId);
    if (sIdx !== undefined && confirmedOutageElevatorCountByStation[sIdx] === 0) {
      confirmedOutageElevatorCountByStation[sIdx] = 1;
    }
  }

  const stationBreakdown = {
    NO_DATA_UNCOVERED: 0,
    NOT_INSTALLED_CONFIRMED: 0,
    CONFIRMED_OUTAGE: 0,
    STATIC_INSTALLED_OPERATIONAL_UNKNOWN: 0,
  };
  const stationFlags = new Uint8Array(stations.length);
  const byRegionAcc = new Map();
  const byOperatorAcc = new Map();

  let stationsWithInstalledElevator = 0;
  let stationsWithLiveFeedOperator = 0;
  let stationsWithoutLiveFeedOperator = 0;

  for (let i = 0; i < stations.length; i += 1) {
    const st = stations[i];
    const hasInstalledElev = installedElevatorCountByStation[i] > 0;
    if (hasInstalledElev) stationsWithInstalledElevator += 1;

    const state = classifyStationAccessibilityState({
      installedElevatorCount: installedElevatorCountByStation[i],
      notInstalledElevatorCount: notInstalledElevatorCountByStation[i],
      confirmedOutageElevatorCount: confirmedOutageElevatorCountByStation[i],
    });
    stationBreakdown[state.classification] += 1;

    let flags = 0;
    if (state.classification === "NO_DATA_UNCOVERED") flags |= FLAG_NO_DATA;
    else if (state.classification === "CONFIRMED_OUTAGE") flags |= FLAG_CONFIRMED_OUTAGE;
    else if (state.classification === "NOT_INSTALLED_CONFIRMED") flags |= FLAG_NOT_INSTALLED;

    const ops = stationOperatorIds[i];
    let hasLiveFeed = false;
    for (const opId of ops) {
      if (liveOperatorSet.has(opId)) {
        hasLiveFeed = true;
        break;
      }
    }
    if (hasLiveFeed) {
      stationsWithLiveFeedOperator += 1;
    } else {
      stationsWithoutLiveFeedOperator += 1;
      flags |= FLAG_NO_LIVE_FEED;
    }
    stationFlags[i] = flags;

    const region = st.region || "UNSPECIFIED";
    let reg = byRegionAcc.get(region);
    if (!reg) {
      reg = {
        totalStations: 0,
        stationsWithAnyFacility: 0,
        stationsWithInstalledElevator: 0,
        stationsNoDataUncovered: 0,
        stationsWithLiveFeedOperator: 0,
      };
      byRegionAcc.set(region, reg);
    }
    reg.totalStations += 1;
    if (anyFacilityStationSet.has(st.id)) reg.stationsWithAnyFacility += 1;
    if (hasInstalledElev) reg.stationsWithInstalledElevator += 1;
    if (state.classification === "NO_DATA_UNCOVERED") reg.stationsNoDataUncovered += 1;
    if (hasLiveFeed) reg.stationsWithLiveFeedOperator += 1;

    for (const opId of ops) {
      let opEntry = byOperatorAcc.get(opId);
      if (!opEntry) {
        opEntry = {
          operatorId: opId,
          operatorName: operatorNameById.get(opId) || opId,
          liveFeedSupported: liveOperatorSet.has(opId),
          totalStations: 0,
          stationsWithInstalledElevator: 0,
          stationsNoDataUncovered: 0,
        };
        byOperatorAcc.set(opId, opEntry);
      }
      opEntry.totalStations += 1;
      if (hasInstalledElev) opEntry.stationsWithInstalledElevator += 1;
      if (state.classification === "NO_DATA_UNCOVERED") opEntry.stationsNoDataUncovered += 1;
    }
  }

  const odEndpoints = computeSameRegionOdEndpoints(stations, stationFlags);
  const shortestPath = computeShortestPathWithTransfers({
    stations,
    stationIndexById,
    stationLines,
    networkEdges,
    transferRules,
    stationFlags,
  });

  const routeEdgesWithFacilityId = routeEdges.filter(
    (edge) => typeof edge?.facilityId === "string" && edge.facilityId.length > 0,
  ).length;
  const pathwayEdgesWithFacilityId = stationPathwayEdges.filter(
    (edge) => typeof edge?.requiresFacilityId === "string" && edge.requiresFacilityId.length > 0,
  ).length;
  const pathwayEdgesAccessibilityUnknown = stationPathwayEdges.filter(
    (edge) => edge?.accessibilityStatus !== "AVAILABLE",
  ).length;

  const byRegion = {};
  for (const [region, reg] of [...byRegionAcc.entries()].sort((a, b) => codepointCompare(a[0], b[0]))) {
    byRegion[region] = {
      ...reg,
      anyFacilityCoveragePercent: roundPercent(reg.stationsWithAnyFacility, reg.totalStations),
      installedElevatorCoveragePercent: roundPercent(reg.stationsWithInstalledElevator, reg.totalStations),
      noDataStationPercent: roundPercent(reg.stationsNoDataUncovered, reg.totalStations),
      liveFeedOperatorStationPercent: roundPercent(reg.stationsWithLiveFeedOperator, reg.totalStations),
      odEndpoints: odEndpoints.byRegion[region],
    };
  }

  const byOperator = [...byOperatorAcc.values()]
    .sort((a, b) => b.totalStations - a.totalStations || codepointCompare(a.operatorId, b.operatorId))
    .map((entry) => ({
      ...entry,
      installedElevatorCoveragePercent: roundPercent(entry.stationsWithInstalledElevator, entry.totalStations),
      noDataStationPercent: roundPercent(entry.stationsNoDataUncovered, entry.totalStations),
    }));

  // 정보없음(실측 고정) 대비 고장 확정률(파라메트릭 민감도) 비교:
  // 두 역(O, D) 모두 정적 커버된 쌍(passRatio) 중 최소 한 역에 고장 확정(rate r)이 겹칠 확률 = passRatio * (1 - (1 - r)^2).
  const coveredOdRatio = roundRatio(odEndpoints.staticEndpoints.passPairs, odEndpoints.staticEndpoints.totalPairs);
  const sensitivity = outageSensitivityRates.map((rate) => {
    const confirmedOutageOdRatio = Math.round(coveredOdRatio * (1 - (1 - rate) * (1 - rate)) * 1_000_000) / 1_000_000;
    const noData503OdRatio = odEndpoints.staticEndpoints.http503NoDataRatio;
    return {
      assumedConfirmedOutageRatePerCoveredStation: rate,
      assumedConfirmedOutagePercent: Math.round(rate * 10_000) / 100,
      http503NoDataOdRatio: noData503OdRatio,
      http503NoDataOdPercent: odEndpoints.staticEndpoints.http503NoDataPercent,
      confirmedOutageAffectedOdRatio: confirmedOutageOdRatio,
      confirmedOutageAffectedOdPercent: Math.round(confirmedOutageOdRatio * 10_000) / 100,
      noDataToOutageRatio: confirmedOutageOdRatio > 0
        ? Math.round((noData503OdRatio / confirmedOutageOdRatio) * 100) / 100
        : null,
      note: "parametric sensitivity on covered stations; observed static bundle confirmed outages = 0",
    };
  });

  const totalStations = stations.length;
  return {
    schemaVersion: 1,
    artifactKind: "accessibility-fail-closed-503-measurement",
    packId,
    coverageBaseline: {
      totalStations,
      totalFacilities: facilities.length,
      installedFacilities,
      notInstalledFacilities,
      totalEvidenceRows: evidence.length,
      stationsWithAnyFacility: anyFacilityStationSet.size,
      anyFacilityCoveragePercent: roundPercent(anyFacilityStationSet.size, totalStations),
      stationsWithInstalledFacility: installedFacilityStationSet.size,
      installedFacilityCoveragePercent: roundPercent(installedFacilityStationSet.size, totalStations),
      stationsWithInstalledElevator,
      stationsWithoutInstalledElevator: totalStations - stationsWithInstalledElevator,
      installedElevatorCoveragePercent: roundPercent(stationsWithInstalledElevator, totalStations),
      staticOperationalUnknownFacilities,
      staticConfirmedOutageFacilities,
      smrtElevBoundFacilities,
      totalRouteEdges: routeEdges.length,
      routeEdgesWithFacilityId,
      totalStationPathwayEdges: stationPathwayEdges.length,
      pathwayEdgesWithFacilityId,
      pathwayEdgesAccessibilityUnknown,
    },
    stationBreakdown,
    models: {
      staticStationFailClosed: {
        description: "62.1% 정적 시설 커버리지 기준으로 역 단위 영구 fail-closed(정보없음 -> 503, 고장 확정/미설치 확정 -> 422·우회)",
        singleStationHttp503NoDataCount: stationBreakdown.NO_DATA_UNCOVERED,
        singleStationHttp503NoDataRatio: roundRatio(stationBreakdown.NO_DATA_UNCOVERED, totalStations),
        singleStationHttp503NoDataPercent: roundPercent(stationBreakdown.NO_DATA_UNCOVERED, totalStations),
        odEndpoints: odEndpoints.staticEndpoints,
        shortestPathWithTransfers: shortestPath.staticShortestPath,
      },
      liveFeedOperatorFailClosed: {
        description: "실시간 엘리베이터 가동 피드 보유 운영자(seoul-metro) 외 전 역을 영구 정보없음(503)으로 닫을 때의 실측",
        liveFeedOperatorIds: [...liveOperatorSet],
        stationsWithLiveFeed: stationsWithLiveFeedOperator,
        stationsWithoutLiveFeed: stationsWithoutLiveFeedOperator,
        singleStationHttp503NoDataRatio: roundRatio(stationsWithoutLiveFeedOperator, totalStations),
        singleStationHttp503NoDataPercent: roundPercent(stationsWithoutLiveFeedOperator, totalStations),
        odEndpoints: odEndpoints.liveFeedEndpoints,
        shortestPathWithTransfers: shortestPath.liveFeedShortestPath,
      },
      currentBackendGlobalFeedFailClosed: {
        description: "현행 JourneyFacilityBlockOverlay(required=true, MAX_AGE=5m): 단일 SEOUL_METRO_ELEVATOR 피드 하트비트 지연·부재 시 전국 REQUIRE_STEP_FREE 100% 503, 신선 시 정보없음 역도 503 미발생(ACCESSIBILITY_UNDETERMINED)",
        http503PercentWhenFeedFresh: 0,
        http503PercentWhenFeedStaleOrMissing: 100,
        bundleSmrtElevMatchCount: smrtElevBoundFacilities,
      },
    },
    byRegion,
    byOperator,
    sensitivity,
  };
}

export function measureAccessibilityFailClosedFromFiles({
  canonicalPackPath = DEFAULT_CANONICAL_PACK_PATH,
  routeEdgeInputPath = DEFAULT_ROUTE_EDGE_INPUT_PATH,
  maxBytes = DEFAULT_MAX_INPUT_BYTES,
  confirmedOutageStationIds = [],
  outageSensitivityRates = DEFAULT_OUTAGE_SENSITIVITY_RATES,
} = {}) {
  const canonicalPack = readJsonBounded(canonicalPackPath, maxBytes, "canonicalPack");
  let routeEdges = [];
  if (routeEdgeInputPath && existsSync(routeEdgeInputPath)) {
    const routeEdgeDoc = readJsonBounded(routeEdgeInputPath, maxBytes, "routeEdgeInput");
    routeEdges = Array.isArray(routeEdgeDoc?.routeEdges) ? routeEdgeDoc.routeEdges : [];
  }
  return measureAccessibilityFailClosed503({
    canonicalPack,
    routeEdges,
    confirmedOutageStationIds,
    outageSensitivityRates,
  });
}

function parseCliArgs(argv) {
  const options = {
    canonicalPackPath: DEFAULT_CANONICAL_PACK_PATH,
    routeEdgeInputPath: DEFAULT_ROUTE_EDGE_INPUT_PATH,
    json: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      options.json = true;
    } else if (arg === "--pack" && i + 1 < argv.length) {
      options.canonicalPackPath = argv[++i];
    } else if (arg === "--route-edges" && i + 1 < argv.length) {
      options.routeEdgeInputPath = argv[++i];
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else {
      fail("E_ACCESSIBILITY_MEASURE_INVALID_INPUT", `unknown argument: ${arg}`);
    }
  }
  return options;
}

if (isMainModule(import.meta.url)) {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    console.log(
      "Usage: node tools/ops/measure-accessibility-fail-closed-503.mjs [--pack <path>] [--route-edges <path>] [--json]",
    );
    process.exit(0);
  }
  const report = measureAccessibilityFailClosedFromFiles({
    canonicalPackPath: path.resolve(options.canonicalPackPath),
    routeEdgeInputPath: path.resolve(options.routeEdgeInputPath),
  });
  if (options.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const b = report.coverageBaseline;
    const m = report.models;
    console.log(
      `[Coverage] stations=${b.totalStations} anyFacility=${b.stationsWithAnyFacility} (${b.anyFacilityCoveragePercent}%) ` +
        `installedElevator=${b.stationsWithInstalledElevator} (${b.installedElevatorCoveragePercent}%) ` +
        `staticOutages=${b.staticConfirmedOutageFacilities} staticUnknown=${b.staticOperationalUnknownFacilities}`,
    );
    console.log(
      `[Static Per-Station Fail-Closed 503 (NO_DATA)] station=${m.staticStationFailClosed.singleStationHttp503NoDataPercent}% ` +
        `odEndpoints=${m.staticStationFailClosed.odEndpoints.http503NoDataPercent}% ` +
        `shortestPathWithTransfers=${m.staticStationFailClosed.shortestPathWithTransfers.http503NoDataPercent}%`,
    );
    console.log(
      `[Live-Feed Operator Fail-Closed 503 (NO_DATA)] station=${m.liveFeedOperatorFailClosed.singleStationHttp503NoDataPercent}% ` +
        `odEndpoints=${m.liveFeedOperatorFailClosed.odEndpoints.http503NoDataPercent}% ` +
        `shortestPathWithTransfers=${m.liveFeedOperatorFailClosed.shortestPathWithTransfers.http503NoDataPercent}%`,
    );
  }
}
