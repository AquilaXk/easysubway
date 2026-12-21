#!/usr/bin/env node
/**
 * 국가철도공단(관련) 수도권 역간거리 FILE → capital route topology snapshot.
 *
 * 규칙:
 * - 동일 선명(branch) 내 연속 역 = bidirectional LOCAL SUBWAY RIDE edge
 * - 운영기관 경계는 기본 분리. 공식 스플라이스만 예외(1호선 지하, 3호선 삼송-지축,
 *   7호선 온수-까치울, 서해선 부천종합운동장-소사)
 * - MOLIT 도시철도 전체노선 순번 연속 = bidirectional LOCAL SUBWAY RIDE (거리 0 허용)
 * - 동일 선명에서 기점 재시작(5호선) / 역 재방문 지선(2·경춘)은 새 segment
 * - geo/좌표 휴리스틱 금지. data.go.kr 15058404 미사용.
 *
 * lineId 매핑 (CSV/선명 → pack):
 *   1호선*          → line-472a81add377
 *   2호선           → seoul-2
 *   3호선           → line-41a8c75ec9d8
 *   4호선           → seoul-4
 *   5호선           → line-80fc4d5350d4
 *   6호선           → line-3f41718e0833
 *   7호선           → line-15b3b8a93259
 *   8호선           → line-2b2d9eaa53d0
 *   9호선           → line-f0e747248a31
 *   신분당          → shinbundang
 *   공항            → line-e9e9a5b520a4
 *   경의중앙        → line-6e39be0cb6e2
 *   경춘            → line-54a7b980b7c3
 *   경강            → line-e4939a4b4713
 *   수인분당        → line-558d0bd8312d
 *   에버라인        → line-828f04afc588
 *   우이신설        → line-30886152e4f8
 *   의정부          → line-62096860ab09
 *   인천1호선       → line-98718184f016
 *   인천2호선       → line-42b5805f3b5a
 *   GTX-A(xlsx)     → line-8604048b6430
 *   김포골드라인(MOLIT 순번) → line-5500c1600f71
 *   신림선(MOLIT 순번)      → line-aefa08ccc0a9
 *   서해선(코레일15081858+MOLIT≥10+스플라이스) → line-051552e50435
 *
 * topologyGaps: 없음 (공식 순번/역간거리로 24개 수도권 지도 노선 모두 포함)
 */
import { readFile, writeFile } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { readResponseBytesWithLimit } from "./lib/bounded-zlib.mjs";
import {
  ARTIFACT_KIND as LINE1_ARTIFACT_KIND,
  DATASET_ID as LINE1_DATASET_ID,
  DETAIL_URL as LINE1_DETAIL_URL,
  DOWNLOAD_URL as LINE1_DOWNLOAD_URL,
  LINE_ID as LINE1_LINE_ID,
  SOURCE_ID as LINE1_SOURCE_ID,
  decodeOfficialCsv,
  normalizeStationName,
} from "./collect-capital-line1-route-topology.mjs";
import {
  ARTIFACT_KIND,
  CAPITAL_MAP_LINE_IDS,
  CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS,
  LINE_SOURCES,
  MOLIT_FULL_ROUTE_DETAIL_URL,
  SOURCE_ID,
  TOPOLOGY_GAPS,
} from "./lib/capital-route-topology-sources.mjs";
import {
  edgeKey,
  mergeOfficialDistanceEvidence,
  parseGenericCapitalDistanceCsv,
  parseGtxADistanceXlsx,
  parseLine6DistanceCsv,
  parseLineSource,
  parseMolitSequenceCsv,
  parseSeohaeMerged,
} from "./lib/capital-route-topology-parsers.mjs";
import { downloadDataGoFile } from "./lib/data-go-file-download.mjs";
import { topologySnapshotFreshUntil } from "./lib/topology-freshness-cutover.mjs";
import { withSourceCollectionRetry } from "./lib/source-collection-retry.mjs";
import { unwrapTransientRetryFailure } from "./lib/transient-retry.mjs";
import { sha256 } from "../lib/hash.mjs";

export {
  ARTIFACT_KIND,
  CAPITAL_MAP_LINE_IDS,
  CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS,
  LINE_SOURCES,
  MOLIT_FULL_ROUTE_DETAIL_URL,
  SOURCE_ID,
  TOPOLOGY_GAPS,
  decodeOfficialCsv,
  mergeOfficialDistanceEvidence,
  normalizeStationName,
  parseGenericCapitalDistanceCsv,
  parseGtxADistanceXlsx,
  parseLine6DistanceCsv,
  parseLineSource,
  parseMolitSequenceCsv,
  parseSeohaeMerged,
};

export function compareCapitalRouteTopologies(baseline, candidate) {
  if (!Array.isArray(baseline?.lines) || !Array.isArray(candidate?.lines)) {
    throw new Error("capital topology snapshots require lines arrays");
  }
  const baselineNormalizedLineSetSha256 = normalizedLineSetSha256(baseline, "baseline");
  const candidateNormalizedLineSetSha256 = normalizedLineSetSha256(candidate, "candidate");
  const baselineLines = new Map(baseline.lines.map((line) => [line.lineId, line]));
  const candidateLines = new Map(candidate.lines.map((line) => [line.lineId, line]));
  const changes = [];
  for (const lineId of [...new Set([...baselineLines.keys(), ...candidateLines.keys()])]
    .sort(codepointCompare)) {
    const before = baselineLines.get(lineId);
    const after = candidateLines.get(lineId);
    const beforeEdges = new Map((before?.edges ?? [])
      .map((edge) => [`${edge.fromStationName}\u0000${edge.toStationName}`, edge]));
    const afterEdges = new Map((after?.edges ?? [])
      .map((edge) => [`${edge.fromStationName}\u0000${edge.toStationName}`, edge]));
    const added = [];
    const removed = [];
    const modified = [];
    for (const [key, edge] of afterEdges) {
      if (!beforeEdges.has(key)) added.push(edge);
      else if (JSON.stringify(beforeEdges.get(key)) !== JSON.stringify(edge)) {
        modified.push({ before: beforeEdges.get(key), after: edge });
      }
    }
    for (const [key, edge] of beforeEdges) if (!afterEdges.has(key)) removed.push(edge);
    if (added.length !== 0 || removed.length !== 0 || modified.length !== 0) {
      changes.push({ lineId, added, removed, modified });
    }
  }
  return {
    baselineContentSha256: baseline.contentSha256,
    candidateContentSha256: candidate.contentSha256,
    baselineNormalizedLineSetSha256,
    candidateNormalizedLineSetSha256,
    changes,
  };
}

function normalizedLineSetSha256(snapshot, label) {
  return sha256(JSON.stringify(snapshot.lines
    .map((line) => ({
      lineId: line.lineId,
      contentSha256: verifiedLineContentSha256(line, label),
    }))
    .sort((left, right) => codepointCompare(left.lineId, right.lineId))));
}

function verifiedLineContentSha256(line, label) {
  const actual = sha256(JSON.stringify({ scope: line.scope, edges: line.edges }));
  if (line.contentSha256 !== actual) {
    throw new Error(`capital topology ${label} line ${line.lineId} contentSha256 mismatch`);
  }
  return actual;
}

function topologyContentPayload(lines, topologyGaps) {
  return {
    lines: lines.map(({ lineId, edgeCount, stationCount, contentSha256, rawSha256, datasetId }) => ({
      lineId,
      edgeCount,
      stationCount,
      contentSha256,
      rawSha256,
      datasetId,
    })),
    topologyGaps,
  };
}

function verifiedLineTopologyIdentity(line, label) {
  if (!Array.isArray(line?.scope)
    || !Array.isArray(line.edges)
    || !Array.isArray(line.branchSequences)
    || line.stationCount !== line.scope.length
    || line.edgeCount !== line.edges.length
    || line.scopeSha256 !== sha256(JSON.stringify(line.scope))
    || line.edgesSha256 !== sha256(JSON.stringify(line.edges))
    || line.contentSha256 !== sha256(JSON.stringify({ scope: line.scope, edges: line.edges }))) {
    throw new Error(`capital topology ${label} line identity mismatch`);
  }
}

function directedEdgeKey(fromStationName, toStationName) {
  return `${fromStationName}\u0000${toStationName}`;
}

const LINE8_ID = "line-2b2d9eaa53d0";
const LINE8_BYEOLLAE_EXTENSION = Object.freeze([
  "별내", "다산", "동구릉", "구리", "장자호수공원", "암사역사공원", "암사",
]);

function normalizeLine8ByeollaeExtension(line) {
  if (line.lineId !== LINE8_ID) return line;
  const branches = line.branchSequences.filter(({ branchName }) => branchName === "8호선");
  if (branches.length !== 1) {
    throw new Error("capital topology line 8 branch sequence is invalid");
  }
  const branch = branches[0];
  const normalized = branch.stationNames.map(normalizeStationName);
  const amsaIndex = normalized.indexOf("암사");
  const expectedExtension = LINE8_BYEOLLAE_EXTENSION.slice(0, -1);
  const observedExtension = normalized.slice(0, amsaIndex);
  if (amsaIndex !== expectedExtension.length
    || new Set(observedExtension).size !== expectedExtension.length
    || expectedExtension.some((stationName) => !observedExtension.includes(stationName))) {
    throw new Error("capital topology line 8 Byeollae extension identity mismatch");
  }
  branch.stationNames = [
    ...expectedExtension,
    branch.stationNames[amsaIndex],
    ...branch.stationNames.slice(amsaIndex + 1),
  ];

  const extensionScope = new Set(LINE8_BYEOLLAE_EXTENSION);
  const allowedDirections = new Set();
  for (let index = 1; index < LINE8_BYEOLLAE_EXTENSION.length; index += 1) {
    const left = LINE8_BYEOLLAE_EXTENSION[index - 1];
    const right = LINE8_BYEOLLAE_EXTENSION[index];
    allowedDirections.add(directedEdgeKey(left, right));
    allowedDirections.add(directedEdgeKey(right, left));
  }
  line.edges = line.edges.filter(({ fromStationName, toStationName }) => (
    !extensionScope.has(fromStationName)
    || !extensionScope.has(toStationName)
    || allowedDirections.has(directedEdgeKey(fromStationName, toStationName))
  ));
  return line;
}

/** Restore official branch-sequence adjacency without inventing distance evidence. */
export function repairCapitalTopologyBranchCoverage(snapshot) {
  if (snapshot?.schemaVersion !== 1
    || snapshot.artifactKind !== ARTIFACT_KIND
    || snapshot.sourceId !== SOURCE_ID
    || !Array.isArray(snapshot.lines)
    || !Array.isArray(snapshot.topologyGaps)) {
    throw new Error("capital topology branch coverage input is invalid");
  }
  for (const line of snapshot.lines) verifiedLineTopologyIdentity(line, "branch coverage input");
  if (snapshot.lineCount !== snapshot.lines.length
    || snapshot.totalEdgeCount !== snapshot.lines.reduce((sum, { edgeCount }) => sum + edgeCount, 0)
    || snapshot.contentSha256 !== sha256(JSON.stringify(
      topologyContentPayload(snapshot.lines, snapshot.topologyGaps),
    ))) {
    throw new Error("capital topology branch coverage input identity mismatch");
  }

  const lines = snapshot.lines.map((inputLine) => {
    const line = normalizeLine8ByeollaeExtension(structuredClone(inputLine));
    const edgesByDirection = new Map();
    const incidentStationNames = new Set();
    for (const edge of line.edges) {
      const key = directedEdgeKey(edge.fromStationName, edge.toStationName);
      if (edgesByDirection.has(key)) {
        throw new Error(`capital topology duplicate directed edge: ${line.lineId}`);
      }
      edgesByDirection.set(key, edge);
      incidentStationNames.add(edge.fromStationName);
      incidentStationNames.add(edge.toStationName);
    }
    for (const branch of line.branchSequences) {
      if (typeof branch?.branchName !== "string"
        || branch.branchName.length === 0
        || !Array.isArray(branch.stationNames)
        || branch.stationNames.length < 1) {
        throw new Error(`capital topology branch sequence is invalid: ${line.lineId}`);
      }
      const stationNames = branch.stationNames.map((stationName) => normalizeStationName(stationName));
      for (let index = 1; index < stationNames.length; index += 1) {
        const fromStationName = stationNames[index - 1];
        const toStationName = stationNames[index];
        if (fromStationName.length === 0 || toStationName.length === 0 || fromStationName === toStationName) {
          throw new Error(`capital topology branch station is invalid: ${line.lineId}`);
        }
        const forwardKey = directedEdgeKey(fromStationName, toStationName);
        const reverseKey = directedEdgeKey(toStationName, fromStationName);
        const hasForward = edgesByDirection.has(forwardKey);
        const hasReverse = edgesByDirection.has(reverseKey);
        if (hasForward !== hasReverse) {
          throw new Error(`capital topology branch edge is asymmetric: ${line.lineId}`);
        }
        if (hasForward) continue;
        const repairInternalLine8Adjacency = line.lineId === LINE8_ID
          && branch.branchName === "8호선";
        if (!repairInternalLine8Adjacency
          && incidentStationNames.has(fromStationName) && incidentStationNames.has(toStationName)) {
          continue;
        }
        const branchNames = [branch.branchName];
        const forward = {
          fromStationName,
          toStationName,
          distanceMeters: 0,
          durationSeconds: 0,
          branchNames,
        };
        const reverse = {
          ...forward,
          fromStationName: toStationName,
          toStationName: fromStationName,
        };
        line.edges.push(forward, reverse);
        edgesByDirection.set(forwardKey, forward);
        edgesByDirection.set(reverseKey, reverse);
        incidentStationNames.add(fromStationName);
        incidentStationNames.add(toStationName);
      }
    }
    for (const branch of line.branchSequences) {
      for (const stationName of branch.stationNames.map(normalizeStationName)) {
        if (!incidentStationNames.has(stationName)) {
          throw new Error(`capital topology branch station is disconnected: ${line.lineId}`);
        }
      }
    }
    line.edges.sort((left, right) => codepointCompare(left.fromStationName, right.fromStationName)
      || codepointCompare(left.toStationName, right.toStationName));
    const stationNames = [...new Set(line.edges.flatMap(({ fromStationName, toStationName }) => [
      fromStationName,
      toStationName,
    ]))].sort(codepointCompare);
    line.scope = stationNames.map((stationName, index) => ({ stationName, sequence: index + 1 }));
    line.stationCount = line.scope.length;
    line.edgeCount = line.edges.length;
    line.scopeSha256 = sha256(JSON.stringify(line.scope));
    line.edgesSha256 = sha256(JSON.stringify(line.edges));
    line.contentSha256 = sha256(JSON.stringify({ scope: line.scope, edges: line.edges }));
    verifiedLineTopologyIdentity(line, "branch coverage output");
    return line;
  });
  const lineCount = lines.length;
  const totalEdgeCount = lines.reduce((sum, { edgeCount }) => sum + edgeCount, 0);
  const contentSha256 = sha256(JSON.stringify(topologyContentPayload(lines, snapshot.topologyGaps)));
  const repaired = {
    ...structuredClone(snapshot),
    lineCount,
    totalEdgeCount,
    lines,
    contentSha256,
  };
  if (repaired.admission != null) {
    Object.assign(repaired.admission, {
      contentSha256,
      lineCount,
      totalEdgeCount,
      gapLineIds: repaired.topologyGaps.map(({ lineId }) => lineId),
    });
  }
  return repaired;
}

const SOURCE_SEPARATED_INCHEON_LINE_IDS = Object.freeze([
  "line-42b5805f3b5a",
  "line-98718184f016",
]);

/**
 * Require the current capital topology admission to already be source-separated.
 * This is an identity gate: it never projects or repairs the admitted bytes.
 */
export function requireCurrentSourceSeparatedCapitalTopology(snapshot) {
  if (snapshot?.schemaVersion !== 1
    || snapshot.artifactKind !== ARTIFACT_KIND
    || snapshot.sourceId !== SOURCE_ID
    || !Array.isArray(snapshot.lines)
    || !Array.isArray(snapshot.topologyGaps)) {
    throw new Error("current capital topology ownership failure");
  }
  const lineIds = snapshot.lines.map(({ lineId }) => lineId);
  if (lineIds.some((lineId) => SOURCE_SEPARATED_INCHEON_LINE_IDS.includes(lineId))) {
    throw new Error("topology line ownership overlap");
  }
  const expectedLineIds = CAPITAL_MAP_LINE_IDS.filter(
    (lineId) => !SOURCE_SEPARATED_INCHEON_LINE_IDS.includes(lineId),
  );
  const expectedLineIdSet = new Set(expectedLineIds);
  if (lineIds.length !== expectedLineIds.length
    || new Set(lineIds).size !== lineIds.length
    || lineIds.some((lineId) => !expectedLineIdSet.has(lineId))
    || snapshot.topologyGaps.some(({ lineId }) => SOURCE_SEPARATED_INCHEON_LINE_IDS.includes(lineId))) {
    throw new Error("current capital topology ownership failure");
  }
  try {
    for (const line of snapshot.lines) verifiedLineTopologyIdentity(line, "current ownership");
    const totalEdgeCount = snapshot.lines.reduce((sum, { edgeCount }) => sum + edgeCount, 0);
    const contentSha256 = sha256(JSON.stringify(
      topologyContentPayload(snapshot.lines, snapshot.topologyGaps),
    ));
    if (snapshot.lineCount !== snapshot.lines.length
      || snapshot.totalEdgeCount !== totalEdgeCount
      || snapshot.contentSha256 !== contentSha256) {
      throw new Error("identity mismatch");
    }
  } catch {
    throw new Error("current capital topology ownership failure");
  }
  return snapshot;
}

export function projectCapitalTopologyOwnership(snapshot) {
  if (snapshot?.schemaVersion !== 1
    || snapshot.artifactKind !== ARTIFACT_KIND
    || snapshot.sourceId !== SOURCE_ID
    || !Array.isArray(snapshot.lines)
    || !Array.isArray(snapshot.topologyGaps)) {
    throw new Error("capital topology ownership input is invalid");
  }
  const lineIds = snapshot.lines.map(({ lineId }) => lineId);
  const requiredLineIds = new Set(CAPITAL_MAP_LINE_IDS);
  if (new Set(lineIds).size !== requiredLineIds.size
    || lineIds.some((lineId) => !requiredLineIds.has(lineId))
    || SOURCE_SEPARATED_INCHEON_LINE_IDS.some((lineId) => !lineIds.includes(lineId))) {
    throw new Error("Incheon topology ownership input is invalid");
  }
  for (const line of snapshot.lines) verifiedLineContentSha256(line, "ownership input");
  const inputPayload = topologyContentPayload(snapshot.lines, snapshot.topologyGaps);
  if (snapshot.lineCount !== snapshot.lines.length
    || snapshot.totalEdgeCount !== snapshot.lines.reduce((sum, { edgeCount }) => sum + edgeCount, 0)
    || snapshot.contentSha256 !== sha256(JSON.stringify(inputPayload))
    || snapshot.topologyGaps.some(({ lineId }) => SOURCE_SEPARATED_INCHEON_LINE_IDS.includes(lineId))) {
    throw new Error("capital topology ownership input identity mismatch");
  }
  const separated = new Set(SOURCE_SEPARATED_INCHEON_LINE_IDS);
  const lines = structuredClone(snapshot.lines.filter(({ lineId }) => !separated.has(lineId)));
  const topologyGaps = structuredClone(snapshot.topologyGaps);
  const lineCount = lines.length;
  const totalEdgeCount = lines.reduce((sum, { edgeCount }) => sum + edgeCount, 0);
  const contentSha256 = sha256(JSON.stringify(topologyContentPayload(lines, topologyGaps)));
  const projected = {
    ...structuredClone(snapshot),
    lines,
    lineCount,
    totalEdgeCount,
    contentSha256,
    topologyGaps,
  };
  if (projected.admission != null) {
    Object.assign(projected.admission, {
      contentSha256,
      lineCount,
      totalEdgeCount,
      gapLineIds: topologyGaps.map(({ lineId }) => lineId),
    });
  }
  return repairCapitalTopologyBranchCoverage(projected);
}

export function buildCapitalTopologyReverificationEvidence(baseline, candidate) {
  const comparison = compareCapitalRouteTopologies(baseline, candidate);
  if (comparison.changes.length !== 0
    || comparison.baselineNormalizedLineSetSha256 !== comparison.candidateNormalizedLineSetSha256
    || JSON.stringify(baseline.topologyGaps ?? []) !== JSON.stringify(candidate.topologyGaps ?? [])) {
    throw new Error("capital topology normalized content changed; re-admission required");
  }
  const candidateContentSha256 = sha256(JSON.stringify(
    topologyContentPayload(candidate.lines, candidate.topologyGaps),
  ));
  if (candidate.contentSha256 !== candidateContentSha256) {
    throw new Error("capital topology candidate contentSha256 mismatch");
  }
  return {
    schemaVersion: 1,
    artifactKind: "capital-topology-reverification-evidence",
    sourceIssue: 60,
    admissionIssue: 2649,
    baseline: {
      snapshotId: "capital-route-topology-20260724",
      contentSha256: baseline.contentSha256,
      normalizedLineSetSha256: comparison.baselineNormalizedLineSetSha256,
    },
    candidate: {
      capturedAt: candidate.capturedAt,
      freshUntil: candidate.freshUntil,
      contentSha256: candidate.contentSha256,
      normalizedLineSetSha256: comparison.candidateNormalizedLineSetSha256,
      lineCount: candidate.lineCount,
      totalEdgeCount: candidate.totalEdgeCount,
      lines: candidate.lines.map(({
        lineId, datasetId, rawSha256, contentSha256,
      }) => ({ lineId, datasetId, rawSha256, contentSha256 })),
    },
    comparison: {
      changedLineCount: 0,
      addedEdgeCount: 0,
      removedEdgeCount: 0,
      modifiedEdgeCount: 0,
    },
  };
}

export async function collectMolitFullRouteCsv({ fetchImpl = fetch, sleepImpl, retryBudget, randomImpl } = {}) {
  const downloaded = await downloadDataGoDetailFile(
    fetchImpl,
    MOLIT_FULL_ROUTE_DETAIL_URL,
    CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS,
    { sleepImpl, retryBudget, randomImpl },
  );
  return downloaded.bytes;
}

// 요청과 본문 읽기(read)를 한 번의 시도로 묶어 원천 수집 표준 정책(lib/source-collection-retry.mjs: 최대 3회, full jitter, HTTP 429·502·503·504와
// 연결·요청·본문 timeout·소켓 끊김)으로 같은 요청을 다시 보낸다(#1099, #1334). 인증·내용 오류(그 밖의 HTTP 4xx·5xx)는 재시도하지 않는다. 한도를 다 쓰면 마지막 응답(호출자가 기존 HTTP 오류로 던진다)이나 마지막 전송 오류를 돌려준다.
async function getWithTransientRetry(request, read, { url, sleepImpl, retryBudget, randomImpl } = {}) {
  try {
    return await withSourceCollectionRetry(async () => {
      const response = await request();
      if (!response.ok) {
        try { await response.body?.cancel(); } catch { /* best effort */ }
        return { response };
      }
      return { response, value: await read(response) };
    }, { label: "Capital route topology", url, sleep: sleepImpl, budget: retryBudget, random: randomImpl });
  } catch (error) {
    throw unwrapTransientRetryFailure(error);
  }
}

function responseFromBytes(status, headers, bytes) {
  const normalizedHeaders = headers instanceof Headers
    ? headers
    : new Headers(
      Object.entries(headers ?? {})
        .filter(([, value]) => value != null)
        .map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)]),
    );
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: normalizedHeaders,
    body: [bytes],
    text: async () => bytes.toString("utf8"),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

async function nativeHttpsGet(input, init = {}, httpsRequestImpl = httpsRequest) {
  const url = input instanceof URL ? input : new URL(input);
  if (url.protocol !== "https:") throw new Error("capital topology transport requires HTTPS");
  const redirectLimit = 20;
  const signal = init.signal;

  const requestOnce = (requestUrl, redirectsRemaining) => new Promise((resolve, reject) => {
    const request = httpsRequestImpl(requestUrl, {
      method: "GET",
      headers: { ...init.headers, "Accept-Encoding": "identity" },
      signal,
    }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      response.once("error", reject);
      if (new Set([301, 302, 303, 307, 308]).has(status) && location != null) {
        if (redirectsRemaining === 0) {
          response.resume();
          reject(new Error("capital topology HTTPS redirect limit exceeded"));
          return;
        }
        let redirected;
        try {
          redirected = new URL(location, requestUrl);
          if (redirected.protocol !== "https:") throw new Error();
        } catch {
          response.resume();
          reject(new Error("capital topology HTTPS redirect is invalid"));
          return;
        }
        response.once("end", () => resolve(requestOnce(redirected, redirectsRemaining - 1)));
        response.resume();
        return;
      }
      const chunks = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.once("end", () => resolve(responseFromBytes(
        status,
        response.headers,
        Buffer.concat(chunks),
      )));
    });
    request.once("error", reject);
    request.end();
  });

  return requestOnce(url, redirectLimit);
}

function requireCapitalTopologyRequestTimeout(requestTimeoutMs) {
  if (requestTimeoutMs !== CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS) {
    throw new Error("capital topology requestTimeoutMs must be exactly 30000");
  }
  return requestTimeoutMs;
}

async function requestCapitalTopologyGet(fetchImpl, url, init, requestTimeoutMs) {
  const timeoutMs = requireCapitalTopologyRequestTimeout(requestTimeoutMs);
  return fetchImpl(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

export async function collectCapitalRouteTopology({
  root = path.resolve(import.meta.dirname, "../.."),
  httpsRequestImpl = httpsRequest,
  fetchImpl = (input, init) => nativeHttpsGet(input, init, httpsRequestImpl),
  now = new Date(),
  useLocalFiles = true,
  sources = LINE_SOURCES,
  requestTimeoutMs = CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS,
  sleepImpl,
  retryBudget,
  randomImpl,
} = {}) {
  const retry = { sleepImpl, retryBudget, randomImpl };
  const captured = validDate(now, "now");
  requireCapitalTopologyRequestTimeout(requestTimeoutMs);
  const lines = [];
  const detailDownloads = new Map();
  const downloadDetailFile = (detailUrl) => {
    if (!detailDownloads.has(detailUrl)) {
      detailDownloads.set(detailUrl, downloadDataGoDetailFile(fetchImpl, detailUrl, requestTimeoutMs, retry));
    }
    return detailDownloads.get(detailUrl);
  };
  for (const source of sources) {
    const primary = useLocalFiles
      ? {
          bytes: await readFile(path.resolve(root, source.localCsv)),
          downloadUrl: source.downloadUrl,
        }
      : await downloadBytes(fetchImpl, source, requestTimeoutMs, downloadDetailFile, retry);
    let secondary = null;
    if (source.kind === "seohae-merged") {
      if (typeof source.localMolitCsv !== "string" || source.localMolitCsv.length === 0) {
        throw new Error(`${source.slug}: localMolitCsv required`);
      }
      secondary = useLocalFiles
        ? {
            bytes: await readFile(path.resolve(root, source.localMolitCsv)),
            downloadUrl: source.molitDownloadUrl,
          }
        : await withCapitalTopologyTransportIdentity(
          { slug: source.slug, datasetId: source.molitDatasetId },
          () => downloadDetailFile(source.molitDownloadUrl),
        );
    }
    try {
      lines.push(parseLineSource(source, primary.bytes, {
        capturedAt: captured,
        resolvedDownloadUrl: primary.downloadUrl,
        secondaryBytes: secondary?.bytes ?? null,
        secondaryProvenance: secondary == null ? null : {
          datasetId: source.molitDatasetId,
          detailUrl: source.molitDownloadUrl,
          downloadUrl: secondary.downloadUrl,
        },
      }));
    } catch (error) {
      throw new Error(`${source.slug}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  lines.sort((left, right) => codepointCompare(left.lineId, right.lineId));
  const topologyGaps = [...TOPOLOGY_GAPS];
  const payload = topologyContentPayload(lines, topologyGaps);
  return {
    schemaVersion: 1,
    artifactKind: ARTIFACT_KIND,
    sourceId: SOURCE_ID,
    official: true,
    fixture: false,
    capturedAt: captured.toISOString(),
    freshUntil: topologySnapshotFreshUntil(captured),
    credentialRequired: false,
    credentialRedacted: true,
    capitalMapLineIds: [...CAPITAL_MAP_LINE_IDS],
    fieldsProvided: [
      "network_edges",
      "distance_meters",
      "line",
      "station_name",
      "branch_name",
    ],
    license: {
      type: "KOGL-1",
      attribution: "국가철도공단, 국토교통부(MOLIT 도시철도 전체노선), 공공누리 제1유형(출처표시)",
      redistributionAllowed: true,
      evidenceUrl: "https://www.data.go.kr/",
    },
    lineCount: lines.length,
    totalEdgeCount: lines.reduce((sum, line) => sum + line.edgeCount, 0),
    topologyGaps,
    lines,
    contentSha256: sha256(JSON.stringify(payload)),
    admission: {
      status: "SNAPSHOT",
      issue: null,
      sourceId: SOURCE_ID,
      contentSha256: sha256(JSON.stringify(payload)),
      lineCount: lines.length,
      totalEdgeCount: lines.reduce((sum, line) => sum + line.edgeCount, 0),
      gapLineIds: topologyGaps.map(({ lineId }) => lineId),
    },
    // Keep line1 identity fields for thin re-export consumers.
    line1: {
      artifactKind: LINE1_ARTIFACT_KIND,
      sourceId: LINE1_SOURCE_ID,
      datasetId: LINE1_DATASET_ID,
      detailUrl: LINE1_DETAIL_URL,
      endpoint: LINE1_DOWNLOAD_URL,
      lineId: LINE1_LINE_ID,
    },
  };
}

async function downloadBytes(fetchImpl, source, requestTimeoutMs, downloadDetailFile = (detailUrl) =>
  downloadDataGoDetailFile(fetchImpl, detailUrl, requestTimeoutMs), retry = {}) {
  return withCapitalTopologyTransportIdentity(source, async () => {
    if (source.resolveDownloadFromDetail === true) {
      return downloadDetailFile(source.downloadUrl);
    }
    const { response, value } = await getWithTransientRetry(
      () => requestCapitalTopologyGet(fetchImpl, source.downloadUrl, {
        headers: {
          "User-Agent": "easysubway-datapack-collector/1.0",
          Referer: source.detailUrl,
        },
      }, requestTimeoutMs),
      async (fileResponse) => readResponseBytesWithLimit(fileResponse, { label: `${source.slug} CSV` }),
      { ...retry, url: source.downloadUrl },
    );
    if (!response.ok) throw new Error(`${source.slug} CSV HTTP ${response.status}`);
    return {
      bytes: value,
      downloadUrl: source.downloadUrl,
    };
  });
}

async function withCapitalTopologyTransportIdentity(source, operation) {
  try {
    return await operation();
  } catch (error) {
    const transportCode = capitalTopologyTransportCode(error);
    if (transportCode == null) throw error;
    throw new Error(`capital topology transport ${transportCode}: ${source.slug}/${source.datasetId}`);
  }
}

function capitalTopologyTransportCode(error) {
  const dnsCodes = new Set(["EAI_AGAIN", "ENOTFOUND"]);
  const timeoutCodes = new Set([
    "ETIMEDOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT",
  ]);
  const socketCodes = new Set([
    "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "UND_ERR_SOCKET",
  ]);
  const seen = new Set();
  let current = error;
  let rejectedFetch = false;
  for (let depth = 0; current != null && depth < 8 && !seen.has(current); depth += 1) {
    seen.add(current);
    let code;
    let name;
    let message;
    let cause;
    try {
      code = typeof current.code === "string" ? current.code : "";
      name = typeof current.name === "string" ? current.name : "";
      message = typeof current.message === "string" ? current.message : "";
      cause = current.cause;
    } catch {
      return null;
    }
    if (dnsCodes.has(code)) return "NETWORK_DNS";
    if (code.startsWith("ERR_TLS_") || code.startsWith("ERR_SSL_") || code.startsWith("CERT_")
      || [
        "DEPTH_ZERO_SELF_SIGNED_CERT",
        "SELF_SIGNED_CERT_IN_CHAIN",
        "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      ].includes(code)) return "NETWORK_TLS";
    if (timeoutCodes.has(code) || code === "TimeoutError" || code === "AbortError" || name === "AbortError" || name === "TimeoutError") return "NETWORK_TIMEOUT";
    if (socketCodes.has(code)) return "NETWORK_SOCKET";
    if (name === "TypeError" && (message === "fetch failed" || /transport failure; code=/u.test(message))) rejectedFetch = true;
    current = cause;
  }
  return rejectedFetch ? "NETWORK_UNKNOWN" : null;
}

async function downloadDataGoDetailFile(fetchImpl, detailUrl, requestTimeoutMs, retry = {}) {
  const timeoutMs = requireCapitalTopologyRequestTimeout(requestTimeoutMs);
  const match = /^https:\/\/www\.data\.go\.kr\/data\/([1-9]\d{0,11})\/fileData\.do$/u.exec(String(detailUrl));
  if (!match) throw new Error("data.go.kr detail URL is invalid");
  const downloaded = await downloadDataGoFile(fetchImpl, match[1], {
    headerTimeoutMs: timeoutMs,
    bodyTimeoutMs: timeoutMs,
    sleepImpl: retry.sleepImpl,
    retryBudget: retry.retryBudget,
    randomImpl: retry.randomImpl,
  });
  return {
    bytes: downloaded.bytes,
    downloadUrl: downloaded.downloadUrl,
  };
}

function validDate(value, label) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} must be a valid date`);
  return date;
}

function option(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

async function main() {
  const root = path.resolve(import.meta.dirname, "../..");
  const compareBaseline = option("--compare-baseline");
  const compareCandidate = option("--compare-candidate");
  if (compareBaseline || compareCandidate) {
    if (!compareBaseline || !compareCandidate) {
      throw new Error("--compare-baseline and --compare-candidate are both required");
    }
    const baseline = JSON.parse(await readFile(compareBaseline, "utf8"));
    const candidate = JSON.parse(await readFile(compareCandidate, "utf8"));
    const evidenceOutput = option("--evidence-output");
    if (evidenceOutput) {
      const bytes = Buffer.from(`${JSON.stringify(
        buildCapitalTopologyReverificationEvidence(baseline, candidate), null, 2,
      )}\n`);
      await writeFile(evidenceOutput, bytes, { flag: "wx" });
      process.stdout.write(
        `capital topology reverification evidence ready: capturedAt=${candidate.capturedAt} `
        + `freshUntil=${candidate.freshUntil} sha256=${sha256(bytes)} path=${evidenceOutput}\n`,
      );
      return;
    }
    const comparison = compareCapitalRouteTopologies(baseline, candidate);
    process.stdout.write(`${JSON.stringify(comparison, null, 2)}\n`);
    return;
  }
  const output = option(
    "--output",
    path.join(root, "tools/datapack/sources/capital-route-topology-20260724.json"),
  );
  const download = process.argv.includes("--download");
  if (download && !path.isAbsolute(output)) {
    throw new Error("--download requires an absolute --output path");
  }
  const capturedAt = option("--captured-at")
    ?? (download ? new Date().toISOString() : "2026-07-24T08:20:00.000Z");
  const collected = await collectCapitalRouteTopology({
    root,
    now: new Date(capturedAt),
    useLocalFiles: !download,
  });
  const snapshot = download ? projectCapitalTopologyOwnership(collected) : collected;
  await writeFile(output, `${JSON.stringify(snapshot)}\n`, { flag: "wx" });
  process.stdout.write(
    `capital route topology snapshot ready: lines=${snapshot.lineCount} `
    + `edges=${snapshot.totalEdgeCount} gaps=${snapshot.topologyGaps.length} `
    + `capturedAt=${snapshot.capturedAt} freshUntil=${snapshot.freshUntil} `
    + `sha256=${snapshot.contentSha256} path=${output}\n`,
  );
  for (const line of snapshot.lines) {
    process.stdout.write(`  ${line.lineId} edges=${line.edgeCount} stations=${line.stationCount}\n`);
  }
  for (const gap of snapshot.topologyGaps) {
    process.stdout.write(`  GAP ${gap.lineId} ${gap.nameKo}: ${gap.reason}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
