#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";

import { scanXmlStructure } from "./lib/source-candidate-evidence-collector.mjs";
import { topologySnapshotFreshUntil } from "./lib/topology-freshness-cutover.mjs";
import {
  classifyDataGoProviderFailure,
  fetchBytesWithSourceRetry,
  HUMETRO_REQUEST_INTERVAL_MS,
  isTransientDataGoKrResultCode,
  transportFailureWithCode,
  withRequestInterval,
} from "./lib/source-collection-retry.mjs";
import { decodeXmlBytes, decodeXmlEntities } from "./lib/xml-decode.mjs";
import { sha256 } from "../lib/hash.mjs";

const BUSAN_TOPOLOGY_XML_DECODE_OPTIONS = Object.freeze({
  respectDeclaredEncoding: true,
  rejectReplacementChar: true,
  errorPrefix: "Busan route topology schema mismatch: ",
});

const ENDPOINT = "https://apis.data.go.kr/B551542/distance/getDistance";
const LEGACY_ENDPOINT = "http://data.humetro.busan.kr/voc/api/open_api_distance.tnn"; // NOSONAR -- legacy locked snapshots only
const SOURCE_ID = "busan-transportation-route-topology";
const DETAIL_URL = "https://www.data.go.kr/data/15158989/openapi.do";
const LEGACY_DETAIL_URL = "https://www.data.go.kr/data/15001019/openapi.do";
const KNOWN_ENDPOINTS = Object.freeze(new Set([ENDPOINT, LEGACY_ENDPOINT]));
const KNOWN_DETAIL_URLS = Object.freeze(new Set([DETAIL_URL, LEGACY_DETAIL_URL]));
const REQUEST_ACCEPT = "application/json";
const PAGE_SIZE = 1000;
const FIELDS = ["startSn", "startSc", "endSn", "endSc", "dist", "time", "stoppingTime", "exchange"];
const BUSAN_ROUTE_TOPOLOGY_FIELDS = Object.freeze([
  "network_edges", "duration_seconds", "distance_meters", "line", "station_name", "station_code",
]);
const NORMALIZED_EDGE_FIELDS = [
  "edgeId", "lineId", "fromStationCode", "fromStationName", "toStationCode", "toStationName",
  "distanceMeters", "durationSeconds", "stoppingSeconds", "exchange",
].sort(compareText);
// 부산 노선 구성 정본. 조립 하네스가 spec 선언(lineNumber·lineId)을 이 목록과 대조해 선언이 데이터와
// 갈리면 fail closed 하도록 내보낸다(대구의 DAEGU_LINES와 같은 축).
export const BUSAN_LINES = Object.freeze([
  Object.freeze({ lineNumber: 1, lineId: "line-ab1a041f6266" }),
  Object.freeze({ lineNumber: 2, lineId: "line-eb7b47920390" }),
  Object.freeze({ lineNumber: 3, lineId: "line-d74614a04530" }),
  Object.freeze({ lineNumber: 4, lineId: "line-d812a5bc1e5f" }),
]);
const LINE_IDS = Object.freeze(Object.fromEntries(
  BUSAN_LINES.map(({ lineNumber, lineId }) => [lineNumber, lineId]),
));
const EXPECTED_LINE_IDS = Object.values(LINE_IDS).sort((left, right) => left.localeCompare(right, "en"));
const XML_CONTENT_TYPES = new Set(["application/xml", "text/xml"]);
const JSON_CONTENT_TYPES = new Set(["application/json"]);

export async function collectBusanRouteTopology({
  serviceKey,
  stationCode = null,
  stationScopes = null,
  fetchImpl: providerFetch = fetch,
  now = new Date(),
  concurrency = 4,
  sleepImpl = sleep,
  retryBudget,
  randomImpl,
  requestIntervalMs = 0,
  recordTelemetry = true,
  telemetry = true,
  replay = false,
} = {}) {
  const capturedAt = validDate(now, "now");
  const key = normalizeDataGoKrServiceKey(serviceKey);
  const shouldRecordTelemetry = key !== "retained-replay" && recordTelemetry !== false && telemetry !== false && replay !== true;
  const scope = stationScopes == null ? null : validateStationScopes(stationScopes);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error("concurrency is invalid");
  if (typeof sleepImpl !== "function") throw new TypeError("sleepImpl must be a function");
  const fetchImpl = withRequestInterval(providerFetch, { intervalMs: requestIntervalMs, sleep: sleepImpl });
  const allowedScopeCodes = scope ? new Set(scope.map(({ stationCode: code }) => code)) : null;
  const requestCodes = scope ? scope.map(({ stationCode: code }) => code) : [stationCode];
  const responses = new Array(requestCodes.length);
  let next = 0;
  let aborted = false;
  const failures = [];
  const worker = async () => {
    while (!aborted && next < requestCodes.length) {
      const index = next;
      next += 1;
      try {
        responses[index] = await collectResponse({
          key, stationCode: requestCodes[index], allowedScopeCodes, fetchImpl, sleepImpl, retryBudget, randomImpl,
          recordTelemetry: shouldRecordTelemetry,
        });
      } catch (error) {
        aborted = true;
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, requestCodes.length) }, () => worker()));
  if (failures.length > 0) throw failures[0];
  const edges = responses.flatMap((response) => response.edges)
    .sort((left, right) => left.edgeId.localeCompare(right.edgeId, "en"));
  validateNormalizedEdges(edges);
  if (scope) validateEdgesAgainstScope(edges, scope);
  const lineIds = [...new Set(edges.map(({ lineId }) => lineId))].sort((left, right) => left.localeCompare(right, "en"));
  const rawResponses = responses.flatMap((response, index) => response.pages.map((page) => ({
    stationCode: requestCodes[index],
    pageNo: page.pageNo,
    rawBytes: page.rawBytes,
    rawSha256: page.rawSha256,
  })));
  const rawSha256 = sha256(JSON.stringify(rawResponses.map(({ stationCode, pageNo, rawSha256: pageSha256 }) => ({
    stationCode, pageNo, rawSha256: pageSha256,
  }))));
  if (JSON.stringify(lineIds) !== JSON.stringify(EXPECTED_LINE_IDS)) {
    throw new Error(`Busan route topology schema mismatch: line scope: lines=${lineIds.join(",") || "none"}; `
      + `edges=${edges.length}; rawSha256=${rawSha256}`);
  }
  return {
    schemaVersion: 1,
    artifactKind: "busan-route-topology-snapshot",
    sourceId: SOURCE_ID,
    detailUrl: DETAIL_URL,
    endpoint: ENDPOINT,
    capturedAt: capturedAt.toISOString(),
    freshUntil: topologySnapshotFreshUntil(capturedAt),
    official: true,
    fixture: false,
    credentialRedacted: true,
    responseEncodings: [...new Set(responses.flatMap(({ pages }) => pages.map(({ responseEncoding }) => responseEncoding)))]
      .sort(compareText),
    requestCount: rawResponses.length,
    excludedTransferCount: responses.reduce((sum, response) => sum + response.excludedTransferCount, 0),
    excludedOutOfScopeEdgeCount: responses.reduce((sum, response) => sum + response.excludedOutOfScopeEdgeCount, 0),
    stationCount: scope?.length ?? new Set(edges.flatMap(({ fromStationCode, toStationCode }) => [fromStationCode, toStationCode])).size,
    rowCount: edges.length,
    edgeCount: edges.length,
    lineIds,
    fieldsProvided: [...BUSAN_ROUTE_TOPOLOGY_FIELDS],
    license: {
      type: "PUBLIC_DATA_FREE_USE",
      attribution: "부산교통공사 · 공공데이터포털 이용허락범위 제한 없음",
      redistributionAllowed: true,
      evidenceUrl: DETAIL_URL,
    },
    scope,
    scopeSha256: scope ? sha256(JSON.stringify(scope)) : null,
    rawSha256,
    rawResponses: rawResponses.map(({ stationCode, pageNo, rawBytes }) => ({
      stationCode,
      pageNo,
      bytesBase64: rawBytes.toString("base64"),
    })),
    contentSha256: busanRouteTopologyContentHash(edges, scope),
    edges,
  };
}

async function collectResponse({ key, stationCode, allowedScopeCodes, fetchImpl, sleepImpl, retryBudget, randomImpl, recordTelemetry }) {
  const pages = [];
  const edges = [];
  let excludedTransferCount = 0;
  let excludedOutOfScopeEdgeCount = 0;
  let totalCount = null;
  let pageNo = 1;
  while (totalCount === null || (pageNo - 1) * PAGE_SIZE < totalCount) {
    const url = new URL(ENDPOINT);
    url.searchParams.set("serviceKey", key);
    url.searchParams.set("act", "json");
    if (stationCode != null) {
      if (!lineIdForStationCode(stationCode)) throw new Error("stationCode must be an admitted Busan station code");
      url.searchParams.set("scode", stationCode);
    }
    url.searchParams.set("pageNo", String(pageNo));
    url.searchParams.set("numOfRows", String(PAGE_SIZE));
    const { response, bytes: rawBytes } = await fetchWithRetry(url, fetchImpl, sleepImpl, retryBudget, randomImpl, recordTelemetry);
    const rawSha256 = sha256(rawBytes);
    const rawEvidence = `rawBytes=${rawBytes.length}; rawSha256=${rawSha256}`;
    const providerFailure = providerFailureOf(rawBytes);
    if (providerFailure != null) {
      throw new Error(`Busan route topology provider resultCode ${safeToken(providerFailure.resultCode || "missing")}; `
        + `classification=${classifyDataGoProviderFailure(providerFailure.resultCode, providerFailure.resultMessage)}; ${rawEvidence}`);
    }
    if (!response.ok) throw new Error(`Busan route topology HTTP ${response.status}; ${rawEvidence}`);
    validateResponseContentType(response, rawEvidence);
    let decoded;
    let parsed;
    try {
      decoded = decodeJsonBytes(rawBytes);
      const page = parseJsonPage(decoded.raw, { pageNo, pageSize: PAGE_SIZE, rawEvidence });
      if (totalCount !== null && page.totalCount !== totalCount) {
        throw new Error("Busan route topology schema mismatch: totalCount changed");
      }
      totalCount = page.totalCount;
      parsed = parseJsonItems(page.items, { allowedScopeCodes });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Busan route topology schema mismatch";
      throw new Error(`${message}; requestScope=${stationCode ?? "all"}; pageNo=${pageNo}; ${rawEvidence}`);
    }
    edges.push(...parsed.edges);
    excludedTransferCount += parsed.transfers.length;
    excludedOutOfScopeEdgeCount += parsed.excludedOutOfScopeEdgeCount;
    pages.push({ pageNo, rawBytes, rawSha256, responseEncoding: decoded.responseEncoding });
    pageNo += 1;
  }
  if (stationCode != null && edges.some(({ fromStationCode }) => fromStationCode !== stationCode)) {
    throw new Error(`Busan route topology schema mismatch: request scope ${stationCode}; pages=${pages.length}`);
  }
  return { edges, excludedTransferCount, excludedOutOfScopeEdgeCount, pages };
}

function decodeJsonBytes(bytes) {
  try {
    return { raw: new TextDecoder("utf-8", { fatal: true }).decode(bytes), responseEncoding: "utf-8" };
  } catch {
    throw new Error("Busan route topology schema mismatch: response encoding");
  }
}

function providerFailureOf(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  return providerFailureFromDocument(parsed);
}

function providerFailureFromDocument(document) {
  if (!isPlainObject(document)) return null;
  const gateway = document.OpenAPI_ServiceResponse;
  if (isPlainObject(gateway)) {
    const header = gateway.cmmMsgHeader;
    if (!isPlainObject(header)) return { resultCode: "missing", resultMessage: "" };
    const resultCode = typeof header.returnReasonCode === "string" ? header.returnReasonCode : "";
    const resultMessage = typeof header.returnAuthMsg === "string" ? header.returnAuthMsg
      : typeof header.errMsg === "string" ? header.errMsg : "";
    return { resultCode, resultMessage };
  }
  if (isPlainObject(document.header) && typeof document.header.resultCode === "string"
    && document.header.resultCode !== "00") {
    return { resultCode: document.header.resultCode,
      resultMessage: typeof document.header.resultMsg === "string" ? document.header.resultMsg : "" };
  }
  return null;
}

function parseJsonPage(raw, { pageNo, pageSize, rawEvidence }) {
  let document;
  try {
    document = JSON.parse(raw);
  } catch {
    throw new Error("Busan route topology schema mismatch: JSON response");
  }
  if (!isPlainObject(document) || !isPlainObject(document.header) || document.header.resultCode !== "00"
    || typeof document.header.resultMsg !== "string" || !isPlainObject(document.body)) {
    throw new Error("Busan route topology schema mismatch: response envelope");
  }
  const body = document.body;
  const totalCount = integerField(body.totalCount, "response.totalCount");
  const numOfRows = integerField(body.numOfRows, "response.numOfRows");
  const responsePageNo = integerField(body.pageNo, "response.pageNo");
  if (numOfRows !== pageSize || responsePageNo !== pageNo) {
    throw new Error("Busan route topology schema mismatch: response paging");
  }
  const itemsContainer = body.items;
  if (!isPlainObject(itemsContainer)) throw new Error("Busan route topology schema mismatch: response items");
  const itemValue = itemsContainer.item;
  const items = itemValue == null ? []
    : Array.isArray(itemValue) ? itemValue
      : isPlainObject(itemValue) ? [itemValue]
        : (() => { throw new Error("Busan route topology schema mismatch: response items"); })();
  const expectedItems = Math.max(0, Math.min(pageSize, totalCount - (pageNo - 1) * pageSize));
  if (items.length !== expectedItems) {
    throw new Error(`Busan route topology schema mismatch: truncated items; items=${items.length}; `
      + `expected=${expectedItems}; totalCount=${totalCount}; rawSha256=${rawEvidence.split("rawSha256=")[1]}`);
  }
  return { items, totalCount };
}

function parseJsonItems(items, { allowedScopeCodes }) {
  const seen = new Set();
  const transfers = [];
  let excludedOutOfScopeEdgeCount = 0;
  const edges = items.map((item, index) => {
    if (!isPlainObject(item) || JSON.stringify(Object.keys(item).sort(compareText)) !== JSON.stringify([...FIELDS].sort(compareText))) {
      throw new Error(`Busan route topology schema mismatch: item[${index}] envelope`);
    }
    const values = Object.fromEntries(FIELDS.map((field) => {
      if (typeof item[field] !== "string") {
        throw new Error(`Busan route topology schema mismatch: item[${index}].${field}`);
      }
      return [field, item[field].trim()];
    }));
    const { startSc, endSc } = values;
    if (!new Set(["", "Y", "N"]).has(values.exchange)) {
      throw new Error(`Busan route topology schema mismatch: item[${index}].exchange`);
    }
    const lineId = lineIdForStationCode(startSc);
    const endLineId = lineIdForStationCode(endSc);
    if (values.exchange === "Y") {
      const externalTransfer = /^[789]\d{2}$/.test(endSc);
      if (!lineId || (!endLineId && !externalTransfer) || endLineId === lineId) {
        throw new Error(`Busan route topology schema mismatch: item[${index}] transfer scope`);
      }
      transfers.push({
        fromStationCode: startSc, toStationCode: endSc, dist: values.dist, time: values.time, stoppingTime: values.stoppingTime,
      });
      return null;
    }
    if (!lineId || endLineId !== lineId) {
      throw new Error(`Busan route topology schema mismatch: item[${index}] station scope`);
    }
    const distanceUnits = unsignedInteger(values.dist, 1, 100_000, `item[${index}].dist`);
    const durationSeconds = unsignedInteger(values.time, 1, 86_400, `item[${index}].time`);
    const stoppingSeconds = unsignedInteger(values.stoppingTime, 0, 3_600, `item[${index}].stoppingTime`);
    if (allowedScopeCodes && (!allowedScopeCodes.has(startSc) || !allowedScopeCodes.has(endSc))) {
      excludedOutOfScopeEdgeCount += 1;
      return null;
    }
    const lineCode = Object.keys(LINE_IDS).find((code) => LINE_IDS[code] === lineId);
    const edgeId = `busan:${lineCode}:${startSc}:${endSc}`;
    if (seen.has(edgeId)) throw new Error(`Busan route topology schema mismatch: duplicate edge ${edgeId}`);
    seen.add(edgeId);
    return {
      edgeId,
      lineId,
      fromStationCode: startSc,
      fromStationName: requiredText(values.startSn, `item[${index}].startSn`),
      toStationCode: endSc,
      toStationName: requiredText(values.endSn, `item[${index}].endSn`),
      distanceMeters: distanceUnits * 100,
      durationSeconds,
      stoppingSeconds,
      exchange: values.exchange || null,
    };
  }).filter(Boolean);
  return { edges, transfers, excludedOutOfScopeEdgeCount };
}

function integerField(value, label) {
  const text = typeof value === "number" ? String(value) : value;
  if (!/^\d+$/.test(text ?? "")) throw new Error(`Busan route topology schema mismatch: ${label}`);
  const number = Number(text);
  if (!Number.isSafeInteger(number)) throw new Error(`Busan route topology schema mismatch: ${label}`);
  return number;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function looksLikeJson(bytes) {
  for (const byte of bytes) {
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
    return byte === 0x7b;
  }
  return false;
}

export function parseBusanRouteTopologyScope(html) {
  requireScopeHtml(html);
  const stations = new Map();
  for (const match of html.matchAll(/one_point\(\s*'(\d{2,3})'\s*,\s*'([1-4])'\s*,\s*'([^']{1,100})'/g)) {
    const [, stationCode, lineCode, encodedName] = match;
    if (lineIdForStationCode(stationCode) !== LINE_IDS[lineCode]) {
      throw new Error(`Busan route topology scope station line mismatch: ${stationCode}`);
    }
    if (stations.has(stationCode)) throw new Error(`Busan route topology scope duplicate station: ${stationCode}`);
    stations.set(stationCode, {
      stationCode,
      stationName: decodeXmlEntities(encodedName.trim(), { stripControlChars: true }),
      lineId: LINE_IDS[lineCode],
      neighbors: new Set(),
    });
  }
  for (const match of html.matchAll(/<div\s+class="l(\d{2,3})-(\d{2,3})\s+l(\d{2,3})-(\d{2,3})\b[^"]*"/g)) {
    const [, from, to, reverseFrom, reverseTo] = match;
    if (from !== reverseTo || to !== reverseFrom) throw new Error(`Busan route topology scope asymmetric edge: ${from}:${to}`);
    const fromStation = stations.get(from);
    const toStation = stations.get(to);
    if (!fromStation && !toStation) continue;
    if (!fromStation || !toStation) throw new Error(`Busan route topology scope unmatched edge: ${from}:${to}`);
    if (fromStation.lineId !== toStation.lineId) throw new Error(`Busan route topology scope cross-line edge: ${from}:${to}`);
    fromStation.neighbors.add(to);
    toStation.neighbors.add(from);
  }
  const scope = [...stations.values()].map(({ neighbors, ...station }) => {
    if (neighbors.size === 0) throw new Error(`Busan route topology scope isolated station: ${station.stationCode}`);
    return { ...station, neighborCodes: [...neighbors].sort((left, right) => left.localeCompare(right, "en")) };
  }).sort((left, right) => left.stationCode.localeCompare(right.stationCode, "en"));
  return validateStationScopes(scope);
}

function validateStationScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0) throw new Error("Busan route topology station scopes are required");
  const byCode = new Map();
  for (const entry of scopes) {
    const stationCode = requiredValue(entry?.stationCode, "station scope.stationCode");
    const lineId = requiredValue(entry?.lineId, `station scope ${stationCode}.lineId`);
    if (lineIdForStationCode(stationCode) !== lineId) {
      throw new Error(`Busan route topology station scope line mismatch: ${stationCode}`);
    }
    if (byCode.has(stationCode)) throw new Error(`Busan route topology station scope duplicate station: ${stationCode}`);
    const neighborCodes = entry.neighborCodes;
    if (!Array.isArray(neighborCodes) || neighborCodes.length === 0
      || neighborCodes.some((code) => !lineIdForStationCode(code))
      || new Set(neighborCodes).size !== neighborCodes.length) {
      throw new Error(`Busan route topology station scope neighbors are invalid: ${stationCode}`);
    }
    byCode.set(stationCode, {
      stationCode,
      stationName: requiredValue(entry.stationName, `station scope ${stationCode}.stationName`),
      lineId,
      neighborCodes: [...neighborCodes].sort((left, right) => left.localeCompare(right, "en")),
    });
  }
  for (const station of byCode.values()) {
    for (const neighborCode of station.neighborCodes) {
      const neighbor = byCode.get(neighborCode);
      if (!neighbor || neighbor.lineId !== station.lineId || !neighbor.neighborCodes.includes(station.stationCode)) {
        throw new Error(`Busan route topology station scope adjacency mismatch: ${station.stationCode}:${neighborCode}`);
      }
    }
  }
  const lineIds = [...new Set([...byCode.values()].map(({ lineId }) => lineId))].sort((left, right) => left.localeCompare(right, "en"));
  if (JSON.stringify(lineIds) !== JSON.stringify(EXPECTED_LINE_IDS)) {
    throw new Error("Busan route topology station scope line set is incomplete");
  }
  return [...byCode.values()].sort((left, right) => left.stationCode.localeCompare(right.stationCode, "en"));
}

function validateEdgesAgainstScope(edges, scope) {
  const scopeByCode = new Map(scope.map((station) => [station.stationCode, station]));
  const actual = new Map(scope.map(({ stationCode }) => [stationCode, []]));
  for (const edge of edges) {
    if (!actual.has(edge.fromStationCode) || !actual.has(edge.toStationCode)) {
      throw new Error(`Busan route topology adjacency scope has unmatched edge: ${edge.edgeId}`);
    }
    if (canonicalStationName(edge.fromStationName) !== canonicalStationName(scopeByCode.get(edge.fromStationCode).stationName)
      || canonicalStationName(edge.toStationName) !== canonicalStationName(scopeByCode.get(edge.toStationCode).stationName)) {
      throw new Error(`Busan route topology adjacency scope station name mismatch: ${edge.edgeId}; `
        + `actual=${edge.fromStationName}:${edge.toStationName}; `
        + `expected=${scopeByCode.get(edge.fromStationCode).stationName}:${scopeByCode.get(edge.toStationCode).stationName}`);
    }
    actual.get(edge.fromStationCode).push(edge.toStationCode);
  }
  for (const station of scope) {
    const observed = actual.get(station.stationCode).sort((left, right) => left.localeCompare(right, "en"));
    if (JSON.stringify(observed) !== JSON.stringify(station.neighborCodes)) {
      throw new Error(`Busan route topology adjacency scope mismatch: ${station.stationCode}`);
    }
  }
}

export function admitBusanRouteTopology(snapshot, { now = new Date() } = {}) {
  const current = validDate(now, "now");
  validateBusanRouteTopologySnapshot(snapshot);
  const capturedAt = validDate(new Date(snapshot.capturedAt), "snapshot.capturedAt");
  const freshUntil = validDate(new Date(snapshot.freshUntil), "snapshot.freshUntil");
  if (current.getTime() < capturedAt.getTime() || current.getTime() >= freshUntil.getTime()) {
    throw new Error("Busan route topology admission stale snapshot is rejected");
  }
  return {
    status: "ADMITTED",
    issue: 2319,
    admittedAt: current.toISOString(),
    sourceId: snapshot.sourceId,
    contentSha256: snapshot.contentSha256,
    lineIds: snapshot.lineIds,
    edgeCount: snapshot.edgeCount,
  };
}

export function validateBusanRouteTopologySnapshot(snapshot) {
  if (snapshot?.schemaVersion !== 1 || snapshot.artifactKind !== "busan-route-topology-snapshot"
    || snapshot.sourceId !== SOURCE_ID || snapshot.official !== true
    || !KNOWN_DETAIL_URLS.has(snapshot.detailUrl) || !KNOWN_ENDPOINTS.has(snapshot.endpoint)
    || snapshot.credentialRedacted !== true) {
    throw new Error("Busan route topology admission identity is invalid");
  }
  if (snapshot.fixture !== false) throw new Error("Busan route topology admission rejects fixture evidence");
  const responseEncodings = snapshot.responseEncodings;
  if (!Array.isArray(responseEncodings) || responseEncodings.length === 0
    || new Set(responseEncodings).size !== responseEncodings.length
    || responseEncodings.some((encoding) => !new Set(["utf-8", "euc-kr", "euc-kr-after-invalid-utf8"]).has(encoding))) {
    throw new Error("Busan route topology admission response encoding is invalid");
  }
  if (!new Set(["KOGL-1", "PUBLIC_DATA_FREE_USE"]).has(snapshot.license?.type)
    || snapshot.license.redistributionAllowed !== true) {
    throw new Error("Busan route topology admission license is invalid");
  }
  if (JSON.stringify(snapshot.lineIds) !== JSON.stringify(EXPECTED_LINE_IDS)) {
    throw new Error("Busan route topology admission line scope is incomplete");
  }
  if (JSON.stringify(snapshot.fieldsProvided) !== JSON.stringify(BUSAN_ROUTE_TOPOLOGY_FIELDS)) {
    throw new Error("Busan route topology admission fields are invalid");
  }
  const scope = validateStationScopes(snapshot.scope);
  if (snapshot.stationCount !== scope.length || !Number.isSafeInteger(snapshot.requestCount)
    || snapshot.requestCount < scope.length
    || snapshot.scopeSha256 !== sha256(JSON.stringify(scope))) {
    throw new Error("Busan route topology admission station scope is invalid");
  }
  if (snapshot.excludedOutOfScopeEdgeCount !== undefined
    && (!Number.isSafeInteger(snapshot.excludedOutOfScopeEdgeCount) || snapshot.excludedOutOfScopeEdgeCount < 0)) {
    throw new Error("Busan route topology admission excluded out-of-scope edge count is invalid");
  }
  if (!Array.isArray(snapshot.edges) || snapshot.edges.length === 0
    || snapshot.edgeCount !== snapshot.edges.length || snapshot.rowCount !== snapshot.edges.length
    || snapshot.edges.some(({ lineId }) => !EXPECTED_LINE_IDS.includes(lineId))) {
    throw new Error("Busan route topology admission partial snapshot is invalid");
  }
  if (!Number.isSafeInteger(snapshot.excludedTransferCount) || snapshot.excludedTransferCount < 0) {
    throw new Error("Busan route topology admission excluded transfer count is invalid");
  }
  validateNormalizedEdges(snapshot.edges);
  validateEdgesAgainstScope(snapshot.edges, scope);
  if (snapshot.contentSha256 !== busanRouteTopologyContentHash(snapshot.edges, scope)) {
    throw new Error("Busan route topology admission content hash mismatch");
  }
  if (!/^[a-f0-9]{64}$/.test(snapshot.rawSha256 ?? "")) {
    throw new Error("Busan route topology admission raw hash is invalid");
  }
  const capturedAt = validDate(new Date(snapshot.capturedAt), "snapshot.capturedAt");
  const freshUntil = validDate(new Date(snapshot.freshUntil), "snapshot.freshUntil");
  if (freshUntil.toISOString() !== topologySnapshotFreshUntil(capturedAt)) {
    throw new Error("Busan route topology admission freshness contract is invalid");
  }
  return snapshot;
}

// #872 S3: snapshot에 보존된 키 없는 raw 응답에서 수집 때와 같은 파서로 환승 행(exchange=Y)을 다시 꺼낸다.
// snapshot 형식은 바꾸지 않으므로 이미 승인된 snapshot도 재수집 없이 쓴다. raw hash·역간 edge·환승 행 수가
// snapshot 기록과 하나라도 다르면 실패한다.
export function extractBusanTransferRows(snapshot) {
  if (snapshot?.sourceId !== SOURCE_ID || snapshot.credentialRedacted !== true) {
    throw new Error("Busan route topology transfer extraction identity is invalid");
  }
  if (!Array.isArray(snapshot.rawResponses) || snapshot.rawResponses.length === 0
    || snapshot.rawResponses.length !== snapshot.requestCount) {
    throw new Error("Busan route topology raw responses are required");
  }
  const decoded = snapshot.rawResponses.map((entry) => {
    if (typeof entry?.bytesBase64 !== "string") throw new Error("Busan route topology raw responses are required");
    const bytes = Buffer.from(entry.bytesBase64, "base64");
    if (bytes.toString("base64") !== entry.bytesBase64) throw new Error("Busan route topology raw response encoding is invalid");
    return {
      stationCode: entry.stationCode ?? null,
      pageNo: Number.isInteger(entry.pageNo) ? entry.pageNo : null,
      bytes,
      rawSha256: sha256(bytes),
    };
  });
  const rawSha256 = sha256(JSON.stringify(decoded.map(({ stationCode, pageNo, rawSha256: responseSha256 }) => (
    pageNo === null ? { stationCode, rawSha256: responseSha256 } : { stationCode, pageNo, rawSha256: responseSha256 }
  ))));
  if (rawSha256 !== snapshot.rawSha256) throw new Error("Busan route topology raw hash mismatch");
  const allowedScopeCodes = Array.isArray(snapshot.scope)
    ? new Set(snapshot.scope.map(({ stationCode }) => stationCode))
    : null;
  const parsed = decoded.map(({ stationCode, bytes, rawSha256: responseSha256 }) => {
    if (looksLikeJson(bytes)) {
      const { raw } = decodeJsonBytes(bytes);
      let document;
      try { document = JSON.parse(raw); } catch { throw new Error("Busan route topology retained response is invalid JSON"); }
      if (!isPlainObject(document) || !isPlainObject(document.header) || document.header.resultCode !== "00"
        || !isPlainObject(document.body) || !isPlainObject(document.body.items)) {
        throw new Error(`Busan route topology retained response is not a success: ${safeToken(stationCode ?? "all")}`);
      }
      const itemValue = document.body.items.item;
      const items = itemValue == null ? []
        : Array.isArray(itemValue) ? itemValue
          : isPlainObject(itemValue) ? [itemValue]
            : (() => { throw new Error("Busan route topology retained response items are invalid"); })();
      const { edges: responseEdges, transfers } = parseJsonItems(items, { allowedScopeCodes });
      return { stationCode, responseSha256, edges: responseEdges, transfers };
    }
    const { raw } = decodeXmlBytes(bytes, BUSAN_TOPOLOGY_XML_DECODE_OPTIONS);
    const envelope = parseXmlEnvelope(raw);
    if (envelope.resultCode !== "00" || envelope.body == null) {
      throw new Error(`Busan route topology retained response is not a success: ${safeToken(stationCode ?? "all")}`);
    }
    return { stationCode, responseSha256, ...parseEdges(envelope.body) };
  });
  const edges = parsed.flatMap(({ edges: responseEdges }) => responseEdges)
    .sort((left, right) => left.edgeId.localeCompare(right.edgeId, "en"));
  if (JSON.stringify(edges) !== JSON.stringify(snapshot.edges)) {
    throw new Error("Busan route topology retained raw edges do not match the snapshot");
  }
  const rows = parsed.flatMap(({ stationCode, responseSha256, transfers }) => transfers.map((transfer) => ({
    requestStationCode: stationCode,
    rawResponseSha256: responseSha256,
    ...transfer,
  })));
  if (rows.length !== snapshot.excludedTransferCount) {
    throw new Error("Busan route topology retained transfer row count does not match the snapshot");
  }
  return rows;
}

export function busanLineIdForStationCode(stationCode) {
  return lineIdForStationCode(stationCode);
}

function parseEdges(body) {
  const items = [...body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)];
  if (items.length === 0) throw new Error("Busan route topology schema mismatch: XML items");
  const bodyRemainder = body.replace(/<item\b[^>]*>[\s\S]*?<\/item>/gi, "").trim();
  if (bodyRemainder !== "") throw new Error("Busan route topology schema mismatch: response body envelope");
  const seen = new Set();
  // #872 S3: 환승 행(exchange=Y)은 역간 edge가 아니므로 edge 목록에서는 빼되, 버리지 않고 원천 값 그대로 보존한다.
  // 역명은 매핑에 쓰지 않으므로 담지 않는다. 숫자 검증은 환승 지표 빌더가 대상 행에만 한다.
  const transfers = [];
  const edges = items.map(([, item], index) => {
    const values = Object.fromEntries(FIELDS.map((field) => [field, singleScalar(item, field, `item[${index}]`)]));
    const itemRemainder = FIELDS.reduce(
      (remainder, field) => remainder.replace(new RegExp(String.raw`<${field}\b[^>]*>[^<]{0,512}</${field}>`, "i"), ""),
      item,
    ).trim();
    if (itemRemainder !== "") throw new Error(`Busan route topology schema mismatch: item[${index}] envelope`);
    const { startSc, endSc } = values;
    const lineId = lineIdForStationCode(startSc);
    if (!new Set(["", "Y", "N"]).has(values.exchange)) {
      throw new Error(`Busan route topology schema mismatch: item[${index}].exchange`);
    }
    const endLineId = lineIdForStationCode(endSc);
    if (values.exchange === "Y") {
      const externalTransfer = /^[89]\d{2}$/.test(endSc);
      if (!lineId || (!endLineId && !externalTransfer) || endLineId === lineId) {
        throw new Error(`Busan route topology schema mismatch: item[${index}] transfer scope`);
      }
      transfers.push({
        fromStationCode: startSc, toStationCode: endSc, dist: values.dist, time: values.time, stoppingTime: values.stoppingTime,
      });
      return null;
    }
    if (!lineId || endLineId !== lineId) {
      throw new Error(`Busan route topology schema mismatch: item[${index}] station scope`);
    }
    const distanceUnits = unsignedInteger(values.dist, 1, 100_000, `item[${index}].dist`);
    const durationSeconds = unsignedInteger(values.time, 1, 86_400, `item[${index}].time`);
    const stoppingSeconds = unsignedInteger(values.stoppingTime, 0, 3_600, `item[${index}].stoppingTime`);
    const lineCode = Object.keys(LINE_IDS).find((code) => LINE_IDS[code] === lineId);
    const edgeId = `busan:${lineCode}:${startSc}:${endSc}`;
    if (seen.has(edgeId)) throw new Error(`Busan route topology schema mismatch: duplicate edge ${edgeId}`);
    seen.add(edgeId);
    return {
      edgeId,
      lineId,
      fromStationCode: startSc,
      fromStationName: requiredText(values.startSn, `item[${index}].startSn`),
      toStationCode: endSc,
      toStationName: requiredText(values.endSn, `item[${index}].endSn`),
      distanceMeters: distanceUnits * 100,
      durationSeconds,
      stoppingSeconds,
      exchange: values.exchange || null,
    };
  }).filter(Boolean);
  edges.sort((left, right) => left.edgeId.localeCompare(right.edgeId, "en"));
  return {
    edges,
    excludedTransferCount: transfers.length,
    transfers,
  };
}

function parseXmlEnvelope(raw) {
  if (typeof raw !== "string" || /<!DOCTYPE|<!ENTITY/i.test(raw)) {
    throw new Error("Busan route topology schema mismatch: XML document");
  }
  const document = /^\s*<\?xml\b[^>]*\?>\s*<response\b[^>]*>([\s\S]*?)<\/response>\s*$/i.exec(raw);
  if (!document) throw new Error("Busan route topology schema mismatch: response envelope");
  const response = /^\s*<header\b[^>]*>([\s\S]*?)<\/header>([\s\S]*)$/i.exec(document[1]);
  if (!response) throw new Error("Busan route topology schema mismatch: response/header/body envelope");
  const header = response[1];
  const resultCode = singleScalar(header, "resultCode", "response.header");
  const resultMessage = singleScalar(header, "resultMsg", "response.header");
  const headerRemainder = header
    .replace(/<resultCode\b[^>]*>[^<]{0,512}<\/resultCode>/i, "")
    .replace(/<resultMsg\b[^>]*>[^<]{0,512}<\/resultMsg>/i, "").trim();
  if (headerRemainder !== "") throw new Error("Busan route topology schema mismatch: response header envelope");
  const tail = response[2].trim();
  if (tail === "") return { resultCode, resultMessage, body: null };
  const success = /^<body\b[^>]*>([\s\S]*?)<\/body>\s*<numOfRows\b[^>]*>(\d+)<\/numOfRows>\s*<pageNo\b[^>]*>(\d+)<\/pageNo>\s*<totalCount\b[^>]*>(\d+)<\/totalCount>$/i.exec(tail);
  if (!success || Number(success[2]) < 1 || Number(success[3]) < 1 || Number(success[4]) < 1) {
    throw new Error("Busan route topology schema mismatch: response/header/body envelope");
  }
  return { resultCode, resultMessage, body: success[1] };
}

function validateNormalizedEdges(edges) {
  if (!Array.isArray(edges) || edges.length === 0) throw new Error("Busan route topology admission edge set is invalid");
  const seen = new Set();
  let previousId = null;
  for (const [index, edge] of edges.entries()) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)
      || JSON.stringify(Object.keys(edge).sort(compareText)) !== JSON.stringify(NORMALIZED_EDGE_FIELDS)) {
      throw new Error(`Busan route topology admission edge[${index}] schema is invalid`);
    }
    const lineId = lineIdForStationCode(edge.fromStationCode);
    const endLineId = lineIdForStationCode(edge.toStationCode);
    const lineCode = Object.keys(LINE_IDS).find((code) => LINE_IDS[code] === lineId);
    const expectedId = `busan:${lineCode}:${edge.fromStationCode}:${edge.toStationCode}`;
    if (!lineId || endLineId !== lineId || edge.lineId !== lineId || edge.edgeId !== expectedId
      || !Number.isInteger(edge.distanceMeters) || edge.distanceMeters < 100 || edge.distanceMeters > 10_000_000
      || !Number.isInteger(edge.durationSeconds) || edge.durationSeconds < 1 || edge.durationSeconds > 86_400
      || !Number.isInteger(edge.stoppingSeconds) || edge.stoppingSeconds < 0 || edge.stoppingSeconds > 3_600
      || !new Set([null, "N"]).has(edge.exchange)) {
      throw new Error(`Busan route topology admission edge[${index}] values are invalid`);
    }
    requiredText(edge.fromStationName, `edge[${index}].fromStationName`);
    requiredText(edge.toStationName, `edge[${index}].toStationName`);
    if (seen.has(edge.edgeId) || (previousId != null && previousId.localeCompare(edge.edgeId, "en") >= 0)) {
      throw new Error(`Busan route topology admission edge ordering is invalid: ${edge.edgeId}`);
    }
    seen.add(edge.edgeId);
    previousId = edge.edgeId;
  }
  return edges;
}

// 부산교통공사 envelope도 data.go.kr 코드 체계라 일시 오류 코드(01·02·04·05·30·99)만 재시도한다.
// 서비스 부재·폐기(12: NO_OPENAPI_SERVICE_ERROR)와 쿼터(22·23)·파라미터(10·11)·권한/기한(20·21·31·32·33)은 재시도하지 않는다.
function providerResultCodeOf(rawBytes) {
  try {
    if (looksLikeJson(rawBytes)) {
      return providerFailureOf(rawBytes)?.resultCode;
    }
    return parseXmlEnvelope(decodeXmlBytes(rawBytes, BUSAN_TOPOLOGY_XML_DECODE_OPTIONS).raw).resultCode;
  } catch {
    return undefined;
  }
}

// 요청과 본문 읽기를 한 번의 시도로 묶어 원천 수집 표준 정책으로 재시도한다(lib/source-collection-retry.mjs, #1099, #1334).
// 200 응답이어도 data.go.kr 코드 체계(부산교통공사 게이트웨이도 같은 이름을 쓴다)의 envelope resultCode가 일시 오류 코드(01·02·04·05·30·99)면 다시 보낸다.
// 인증·형식·서비스 폐기(12) 오류는 재시도하지 않는다. 한도를 다 쓰면 마지막 응답(HTTP 오류·provider 오류)이나 전송 오류를 기존 오류와 원본 증거로 드러낸다.
function fetchWithRetry(url, fetchImpl, sleepImpl, retryBudget, randomImpl, recordTelemetry = true) {
  return fetchBytesWithSourceRetry({
    url,
    fetchImpl,
    accept: REQUEST_ACCEPT,
    label: "Busan route topology",
    sourceId: SOURCE_ID,
    resultCodeOf: ({ bytes }) => providerResultCodeOf(bytes),
    isTransientResult: ({ bytes }) => isTransientDataGoKrResultCode(providerResultCodeOf(bytes)),
    transportFailure: transportFailureWithCode("Busan route topology"),
    recordTelemetry,
    sleep: sleepImpl,
    budget: retryBudget,
    random: randomImpl,
  });
}

function sleep(delayMillis) {
  return new Promise((resolve) => setTimeout(resolve, delayMillis));
}

function scalar(raw, field) {
  const match = new RegExp(String.raw`<${field}\b[^>]*>([^<]{0,512})</${field}>`, "i").exec(raw);
  return match ? decodeXmlEntities(match[1].trim(), { stripControlChars: true }) : null;
}

function singleScalar(raw, field, label) {
  const matches = [...raw.matchAll(new RegExp(String.raw`<${field}\b[^>]*>([^<]{0,512})</${field}>`, "gi"))];
  if (matches.length !== 1) {
    throw new Error(`Busan route topology schema mismatch: ${label}.${field} ${matches.length > 1 ? "duplicate field" : "missing field"}`);
  }
  return decodeXmlEntities(matches[0][1].trim(), { stripControlChars: true });
}

function stationPairs(raw) {
  const pairs = [...raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => {
    const start = scalar(item, "startSc");
    const end = scalar(item, "endSc");
    const exchange = scalar(item, "exchange");
    return /^\d{2,3}$/.test(start ?? "") && /^\d{2,3}$/.test(end ?? "")
      ? `${start}:${end}:${exchange || "-"}` : "invalid";
  });
  return pairs.slice(0, 8).join(",") || "none";
}

function xmlTagStructure(raw) {
  return scanXmlStructure(raw).tagSummary;
}

function unsignedInteger(value, minimum, maximum, label) {
  if (!/^\d+$/.test(value ?? "")) throw new Error(`Busan route topology schema mismatch: ${label}`);
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(`Busan route topology schema mismatch: ${label}`);
  }
  return number;
}

function requiredText(value, label) {
  if (typeof value !== "string" || value.trim() === "" || value.includes("\uFFFD")) {
    throw new Error(`Busan route topology schema mismatch: ${label}`);
  }
  return value.trim();
}

function canonicalStationName(value) {
  let normalized = requiredText(value, "station name").normalize("NFKC");
  const parenthesis = normalized.lastIndexOf("(");
  if (parenthesis >= 0 && normalized.endsWith(")")) normalized = normalized.slice(0, parenthesis);
  if (normalized.endsWith("역")) normalized = normalized.slice(0, -1);
  return normalized.replace(/[^\p{L}\p{N}]/gu, "");
}

function requiredValue(value, label) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required`);
  return value;
}

function lineIdForStationCode(stationCode) {
  if (!/^\d{2,3}$/.test(stationCode ?? "")) return null;
  const code = Number(stationCode);
  if (code >= 95 && code <= 134) return LINE_IDS[1];
  // GW 원천은 2호선 양산중앙(244)까지 내려준다. 승인 scope(114역) 밖 역은 수집 범위에서 제외하고
  // 같은 노선 역 코드로 인정해 scope 필터가 판단하게 둔다.
  if (code >= 201 && code <= 244) return LINE_IDS[2];
  if (code >= 301 && code <= 317) return LINE_IDS[3];
  if (code >= 401 && code <= 414) return LINE_IDS[4];
  return null;
}

function validDate(value, label) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error(`${label} is invalid`);
  return value;
}

export function busanRouteTopologyContentHash(edges, scope) {
  return sha256(JSON.stringify({ scope, edges }));
}

function safeToken(value) {
  return /^[A-Za-z0-9._/+:-]{1,64}$/.test(value) ? value : "UNKNOWN";
}

function parseArgs(argv) {
  if (argv.length !== 4 || argv[0] !== "--output" || !path.isAbsolute(argv[1])
    || !["--scope-html", "--scode"].includes(argv[2])) {
    throw new Error("usage: collect-busan-route-topology.mjs --output <absolute.json> (--scope-html <path> | --scode <station-code>)");
  }
  return { output: argv[1], scopeHtml: argv[2] === "--scope-html" ? argv[3] : null, stationCode: argv[2] === "--scode" ? argv[3] : null };
}

export async function main(argv, { env = process.env, fetchImpl, sleepImpl, randomImpl } = {}) {
  const { output, scopeHtml, stationCode } = parseArgs(argv);
  const stationScopes = scopeHtml ? parseBusanRouteTopologyScope(await readFile(scopeHtml, "utf8")) : null;
  const snapshot = await collectBusanRouteTopology({
    serviceKey: env.DATA_GO_KR_SERVICE_KEY, stationCode, stationScopes, fetchImpl, sleepImpl, randomImpl, requestIntervalMs: HUMETRO_REQUEST_INTERVAL_MS,
  });
  if (stationCode) throw new Error(`diagnostic station response is not admissible: scode=${stationCode}; edges=${snapshot.edgeCount}`);
  const admission = admitBusanRouteTopology(snapshot);
  await writeFile(output, `${JSON.stringify({ ...snapshot, admission }, null, 2)}\n`, { mode: 0o600 });
  console.log(`sanitized Busan route topology ready: lines=${snapshot.lineIds.length} edges=${snapshot.edgeCount}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Busan route topology collection failed");
    process.exitCode = 1;
  }
}

function compareText(left, right) {
  return left.localeCompare(right, "en");
}

function requireScopeHtml(html) {
  if (typeof html !== "string" || html.length === 0) {
    throw new Error("Busan route topology scope HTML is required");
  }
}

function validateResponseContentType(response, rawEvidence) {
  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
  if (!JSON_CONTENT_TYPES.has(contentType)) {
    throw new Error(`Busan route topology schema mismatch: content-type ${safeToken(contentType || "missing")}; ${rawEvidence}`);
  }
}
