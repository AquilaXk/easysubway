#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";
import { sha256 } from "../lib/hash.mjs";
import { fetchBytesWithSourceRetry, HUMETRO_REQUEST_INTERVAL_MS, isTransientDataGoKrResultCode, transportFailureWithCode, withRequestInterval } from "./lib/source-collection-retry.mjs";
import { writeSnapshotWithDedup } from "./lib/source-snapshot-dedup.mjs";

const ENDPOINT = "https://apis.data.go.kr/B551542/trainTime/getTrainTime";
const SOURCE_ID = "busan-transportation-timetable";
const DETAIL_URL = "https://www.data.go.kr/data/15158990/openapi.do";
const REQUEST_ACCEPT = "application/json";
const PAGE_SIZE = 1000;
const DAYS = Object.freeze(["1", "2", "3"]);
// GW 응답 필드(실측): scode·sname·line·engname·trainno·arrtime(HH:MM:SS)·dayType·updown·endcode.
// snapshot row는 기존 소비자 계약을 유지하려고 hour·time·day로 정규화한다.
const PROVIDER_FIELDS = Object.freeze([
  "scode", "sname", "line", "engname", "trainno", "arrtime", "dayType", "updown", "endcode",
]);
const RESPONSE_FIELDS = Object.freeze([
  "sname", "engname", "trainno", "hour", "time", "day", "updown", "endcode", "scode", "line",
]);
const LINE_CODES = Object.freeze({
  "line-ab1a041f6266": "1",
  "line-eb7b47920390": "2",
  "line-d74614a04530": "3",
  "line-d812a5bc1e5f": "4",
});
const EXPECTED_LINE_IDS = Object.keys(LINE_CODES).sort(compareText);
const JSON_CONTENT_TYPES = new Set(["application/json"]);
const FRESHNESS_MILLIS = 24 * 60 * 60 * 1000;

export function busanTimetableCounts(rows) {
  const trips = new Set();
  for (const row of rows) trips.add([row.line, row.day, row.trainno, row.updown, row.endcode].join("\0"));
  return { departureCount: rows.length, tripCount: trips.size, stopTimeCount: rows.length };
}

export async function collectBusanTimetable({
  serviceKey,
  stationScopes,
  fetchImpl: providerFetch = fetch,
  now = new Date(),
  concurrency = 4,
  sleepImpl = sleep,
  randomImpl,
  requestIntervalMs = 0,
  recordTelemetry = true,
  telemetry = true,
  replay = false,
} = {}) {
  const capturedAt = validDate(now, "now");
  const key = normalizeDataGoKrServiceKey(serviceKey);
  const shouldRecordTelemetry = key !== "retained-replay" && recordTelemetry !== false && telemetry !== false && replay !== true;
  const scope = normalizeBusanTimetableScope(stationScopes);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) throw new Error("concurrency is invalid");
  const fetchImpl = withRequestInterval(providerFetch, { intervalMs: requestIntervalMs, sleep: sleepImpl });
  // GW operation은 scode 하나로 그 역의 모든 요일(dayType 1·2·3)과 양방향 열차를 한 번에 준다.
  const requests = scope.map((station) => ({ station }));
  const responses = new Array(requests.length);
  let next = 0;
  let failure;
  const worker = async () => {
    while (!failure && next < requests.length) {
      const index = next;
      next += 1;
      try {
        responses[index] = await collectResponse({ ...requests[index], key, fetchImpl, sleepImpl, randomImpl, recordTelemetry: shouldRecordTelemetry });
      } catch (error) {
        failure = error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, requests.length) }, () => worker()));
  if (failure) throw failure;
  const rows = responses.flatMap(({ rows }) => rows).sort(compareRows);
  validateCompleteRows(rows, scope);
  const rawResponses = responses.flatMap((response, index) => response.pages.map((page) => ({
    stationCode: requests[index].station.stationCode,
    pageNo: page.pageNo,
    rawSha256: page.rawSha256,
    rawBytes: page.rawBytes,
  })));
  const rawSha256 = sha256(JSON.stringify(rawResponses.map(({ stationCode, pageNo, rawSha256: pageSha256 }) => ({
    stationCode, pageNo, rawSha256: pageSha256,
  }))));
  return {
    schemaVersion: 1,
    artifactKind: "busan-timetable-snapshot",
    sourceId: SOURCE_ID,
    detailUrl: DETAIL_URL,
    endpoint: ENDPOINT,
    capturedAt: capturedAt.toISOString(),
    freshUntil: new Date(capturedAt.getTime() + FRESHNESS_MILLIS).toISOString(),
    official: true,
    fixture: false,
    credentialRedacted: true,
    requestCount: rawResponses.length,
    stationCount: scope.length,
    rowCount: rows.length,
    dayTypes: [...DAYS],
    lineIds: [...EXPECTED_LINE_IDS],
    outputFields: [...PROVIDER_FIELDS],
    fieldsProvided: ["service_calendar", "trip", "stop_time"],
    responseEncodings: [...new Set(responses.flatMap(({ pages }) => pages.map(({ responseEncoding }) => responseEncoding)))]
      .sort(compareText),
    license: {
      type: "PUBLIC_DATA_FREE_USE",
      attribution: "부산교통공사 · 공공데이터포털 이용허락범위 제한 없음",
      redistributionAllowed: true,
      evidenceUrl: DETAIL_URL,
    },
    scope,
    scopeSha256: sha256(JSON.stringify(scope)),
    rawSha256,
    rawResponses: rawResponses.map(({ stationCode, pageNo, rawBytes }) => ({
      stationCode,
      pageNo,
      bytesBase64: rawBytes.toString("base64"),
    })),
    rowsSha256: sha256(JSON.stringify(rows)),
    rows,
  };
}

async function collectResponse({ station, key, fetchImpl, sleepImpl, randomImpl, recordTelemetry }) {
  const pages = [];
  const rows = [];
  let totalCount = null;
  let pageNo = 1;
  while (totalCount === null || (pageNo - 1) * PAGE_SIZE < totalCount) {
    const url = new URL(ENDPOINT);
    url.searchParams.set("serviceKey", key);
    url.searchParams.set("act", "json");
    url.searchParams.set("scode", station.stationCode);
    url.searchParams.set("pageNo", String(pageNo));
    url.searchParams.set("numOfRows", String(PAGE_SIZE));
    const { response, bytes } = await fetchWithRetry(url, fetchImpl, sleepImpl, randomImpl, recordTelemetry);
    const rawSha256 = sha256(bytes);
    const providerFailure = providerFailureOf(bytes);
    if (providerFailure != null) {
      throw new Error(`Busan timetable provider resultCode ${safeToken(providerFailure.resultCode ?? "missing")}; rawSha256=${rawSha256}`);
    }
    if (!response.ok) throw new Error(`Busan timetable HTTP ${response.status}; rawBytes=${bytes.length}; rawSha256=${rawSha256}`);
    const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() ?? "";
    if (!JSON_CONTENT_TYPES.has(contentType)) {
      throw new Error(`Busan timetable schema mismatch: content-type ${contentType || "missing"}; rawSha256=${rawSha256}`);
    }
    let raw;
    try {
      raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error(`Busan timetable schema mismatch: response encoding; rawSha256=${rawSha256}`);
    }
    let document;
    try {
      document = JSON.parse(raw);
    } catch {
      throw new Error(`Busan timetable schema mismatch: JSON response; rawSha256=${rawSha256}`);
    }
    if (!isPlainObject(document) || !isPlainObject(document.header) || document.header.resultCode !== "00"
      || !isPlainObject(document.body) || !isPlainObject(document.body.items)) {
      throw new Error(`Busan timetable schema mismatch: response envelope; rawSha256=${rawSha256}`);
    }
    const body = document.body;
    const pageTotal = integerField(body.totalCount, rawSha256);
    const numOfRows = integerField(body.numOfRows, rawSha256);
    const responsePageNo = integerField(body.pageNo, rawSha256);
    if (numOfRows !== PAGE_SIZE || responsePageNo !== pageNo
      || (totalCount !== null && pageTotal !== totalCount)) {
      throw new Error(`Busan timetable schema mismatch: response paging; rawSha256=${rawSha256}`);
    }
    totalCount = pageTotal;
    const itemValue = body.items.item;
    const items = itemValue == null ? []
      : Array.isArray(itemValue) ? itemValue
        : isPlainObject(itemValue) ? [itemValue]
          : (() => { throw new Error(`Busan timetable schema mismatch: response items; rawSha256=${rawSha256}`); })();
    const expectedItems = Math.max(0, Math.min(PAGE_SIZE, totalCount - (pageNo - 1) * PAGE_SIZE));
    if (items.length !== expectedItems) {
      throw new Error(`Busan timetable schema mismatch: truncated items; items=${items.length}; `
        + `totalCount=${safeToken(totalCount)}; rawSha256=${rawSha256}`);
    }
    for (const [index, item] of items.entries()) {
      rows.push(normalizeProviderRow(item, { station, pageNo, index }));
    }
    pages.push({ pageNo, rawBytes: bytes, rawSha256, responseEncoding: "utf-8" });
    pageNo += 1;
  }
  return { rows, pages };
}

function normalizeProviderRow(item, { station, pageNo, index }) {
  if (!isPlainObject(item) || JSON.stringify(Object.keys(item).sort(compareText)) !== JSON.stringify([...PROVIDER_FIELDS].sort(compareText))) {
    throw new Error(`Busan timetable schema mismatch: item[${index}] fields; stationCode=${station.stationCode}; pageNo=${pageNo}`);
  }
  for (const field of PROVIDER_FIELDS) {
    if (typeof item[field] !== "string") {
      throw new Error(`Busan timetable schema mismatch: item[${index}] fields; stationCode=${station.stationCode}; pageNo=${pageNo}`);
    }
  }
  const arrtime = /^(\d{2}):(\d{2}):(\d{2})$/.exec(item.arrtime.trim());
  const values = {
    sname: item.sname,
    engname: item.engname,
    trainno: item.trainno,
    hour: arrtime ? arrtime[1] : "",
    time: arrtime ? arrtime[2] : "",
    day: item.dayType,
    updown: item.updown,
    endcode: item.endcode,
    scode: item.scode,
    line: item.line,
  };
  if (!arrtime || Number(arrtime[3]) > 59) {
    throw new Error(`Busan timetable schema mismatch: item[${index}] values=arrtime; `
      + `stationCode=${station.stationCode}; day=${safeToken(item.dayType)}`);
  }
  return validateRow(values, { station, day: item.dayType, index, pageNo });
}

function integerField(value, rawSha256) {
  const text = typeof value === "number" ? String(value) : value;
  if (!/^\d+$/.test(text ?? "")) throw new Error(`Busan timetable schema mismatch: response totalCount; rawSha256=${rawSha256}`);
  const number = Number(text);
  if (!Number.isSafeInteger(number)) throw new Error(`Busan timetable schema mismatch: response totalCount; rawSha256=${rawSha256}`);
  return number;
}

function providerFailureOf(bytes) {
  let document;
  try {
    document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!isPlainObject(document)) return null;
  const gateway = document.OpenAPI_ServiceResponse;
  if (isPlainObject(gateway)) {
    const header = gateway.cmmMsgHeader;
    const resultCode = isPlainObject(header) && typeof header.returnReasonCode === "string" ? header.returnReasonCode : "";
    return { resultCode };
  }
  if (isPlainObject(document.header) && typeof document.header.resultCode === "string"
    && document.header.resultCode !== "00") {
    return { resultCode: document.header.resultCode };
  }
  return null;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateRow(values, { station, day, index }) {
  if (Object.values(values).some((value) => value == null)) {
    throw new Error(`Busan timetable schema mismatch: item[${index}] fields`);
  }
  const hour = Number(values.hour);
  const minute = Number(values.time);
  const expectedLine = LINE_CODES[station.lineId];
  const invalid = [];
  if (values.sname.trim() === "" || values.sname.trim().length > 100) invalid.push("sname");
  if (values.engname.trim() === "" || values.engname.trim().length > 100) invalid.push("engname");
  if (!/^\d{1,8}$/.test(values.trainno)) invalid.push("trainno");
  if (!/^\d{1,2}$/.test(values.hour) || hour < 0 || hour > 29) invalid.push("hour");
  if (!/^\d{1,2}$/.test(values.time) || minute < 0 || minute > 59) invalid.push("time");
  if (values.day !== day || !DAYS.includes(values.day)) invalid.push("day");
  if (!new Set(["0", "1"]).has(values.updown)) invalid.push("updown");
  if (values.scode !== station.stationCode) invalid.push("scode");
  if (values.line !== expectedLine) invalid.push("line");
  if (!/^\d{2,3}$/.test(values.endcode)) invalid.push("endcode");
  if (invalid.length > 0) {
    const endcodeDiagnostic = invalid.includes("endcode") ? "; endcodeFormat=MALFORMED" : "";
    throw new Error(`Busan timetable schema mismatch: item[${index}] values=${invalid.join(",")}; `
      + `stationCode=${station.stationCode}; day=${day}${endcodeDiagnostic}`);
  }
  return { ...values, hour: String(hour).padStart(2, "0"), time: String(minute).padStart(2, "0") };
}

function validateCompleteRows(rows, scope) {
  const expected = new Set(scope.flatMap(({ stationCode }) =>
    DAYS.flatMap((day) => ["0", "1"].map((updown) => `${stationCode}:${day}:${updown}`))));
  const seen = new Set();
  const keys = new Set();
  for (const row of rows) {
    seen.add(`${row.scode}:${row.day}:${row.updown}`);
    const key = RESPONSE_FIELDS.map((field) => row[field]).join(":");
    if (keys.has(key)) throw new Error("Busan timetable schema mismatch: duplicate row");
    keys.add(key);
  }
  if (seen.size !== expected.size || [...expected].some((key) => !seen.has(key))) {
    throw new Error("Busan timetable schema mismatch: station/day/direction scope incomplete");
  }
}

export function normalizeBusanTimetableScope(scope) {
  if (!Array.isArray(scope) || scope.length !== 114) throw new Error("Busan timetable scope must contain 114 stations");
  const codes = new Set();
  const normalized = scope.map((entry) => {
    const stationCode = requiredText(entry?.stationCode, "scope.stationCode");
    const stationName = requiredText(entry?.stationName, `scope ${stationCode}.stationName`);
    const lineId = requiredText(entry?.lineId, `scope ${stationCode}.lineId`);
    if (!/^\d{2,3}$/.test(stationCode) || !LINE_CODES[lineId] || codes.has(stationCode)) {
      throw new Error(`Busan timetable scope is invalid: ${stationCode}`);
    }
    codes.add(stationCode);
    return { stationCode, stationName, lineId };
  }).sort((left, right) => left.stationCode.localeCompare(right.stationCode, "en"));
  const lineIds = [...new Set(normalized.map(({ lineId }) => lineId))].sort(compareText);
  if (JSON.stringify(lineIds) !== JSON.stringify(EXPECTED_LINE_IDS)) throw new Error("Busan timetable scope line set is incomplete");
  return normalized;
}

// 요청과 본문 읽기를 한 번의 시도로 묶어 원천 수집 표준 정책으로 재시도한다(lib/source-collection-retry.mjs).
// 본문 수신 중 timeout도 같은 GET을 다시 보내고(#1333: 본문 timeout 한 번이 부산 그룹 3개 recipe를 롤백했다),
// 200 응답이어도 data.go.kr 코드 체계의 envelope resultCode가 일시 오류 코드(01·02·04·05·30·99)면 다시 보낸다.
// 소진하면 마지막 응답이 아래 검증에서 resultCode와 함께 실패한다.
function fetchWithRetry(url, fetchImpl, sleepImpl, randomImpl, recordTelemetry = true) {
  return fetchBytesWithSourceRetry({
    url,
    fetchImpl,
    accept: REQUEST_ACCEPT,
    label: "Busan timetable",
    sourceId: SOURCE_ID,
    resultCodeOf: ({ bytes }) => providerResultCode(bytes),
    isTransientResult: ({ bytes }) => isTransientDataGoKrResultCode(providerResultCode(bytes)),
    transportFailure: transportFailureWithCode("Busan timetable"),
    recordTelemetry,
    sleep: sleepImpl,
    random: randomImpl,
  });
}

function providerResultCode(bytes) {
  return providerFailureOf(bytes)?.resultCode ?? null;
}

function validDate(value, label) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${label} is invalid`);
  return date;
}

function requiredText(value, label) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required`);
  return value.trim();
}

function safeToken(value) {
  return /^[A-Za-z0-9._-]{1,32}$/.test(value) ? value : "UNKNOWN";
}

function compareRows(left, right) {
  return RESPONSE_FIELDS.map((field) => left[field]).join(":")
    .localeCompare(RESPONSE_FIELDS.map((field) => right[field]).join(":"), "en");
}

function compareText(left, right) { return left.localeCompare(right, "en"); }
function sleep(milliseconds) { return new Promise((resolve) => setTimeout(resolve, milliseconds)); }

export async function main(args = process.argv.slice(2), { env = process.env, fetchImpl, sleepImpl, randomImpl } = {}) {
  let scopeSnapshotPath;
  let output;
  let dedupDir = null;
  if (args.length === 4 && args[0] === "--scope-snapshot" && args[2] === "--output") {
    scopeSnapshotPath = args[1];
    output = args[3];
  } else if (
    args.length === 6
    && args[0] === "--scope-snapshot"
    && args[2] === "--output"
    && args[4] === "--dedup-dir"
  ) {
    scopeSnapshotPath = args[1];
    output = args[3];
    dedupDir = args[5];
    if (!path.isAbsolute(dedupDir)) throw new Error("dedup-dir must be absolute");
  } else {
    throw new Error("usage: collect-busan-timetable.mjs --scope-snapshot <json> --output <absolute.json> [--dedup-dir <absolute-dir>]");
  }
  if (!path.isAbsolute(output)) throw new Error("output must be absolute");
  const topology = JSON.parse(await readFile(scopeSnapshotPath, "utf8"));
  const snapshot = await collectBusanTimetable({
    serviceKey: env.DATA_GO_KR_SERVICE_KEY,
    stationScopes: topology.scope,
    fetchImpl,
    sleepImpl,
    randomImpl,
    requestIntervalMs: HUMETRO_REQUEST_INTERVAL_MS,
  });
  if (dedupDir !== null) {
    const result = await writeSnapshotWithDedup({
      snapshot,
      outputPath: output,
      familyDir: dedupDir,
      familyPrefix: `${SOURCE_ID}-`,
      mode: 0o600,
      allowOverwriteTarget: true,
    });
    console.log(
      result.deduplicated
        ? `sanitized Busan timetable snapshot deduplicated in place: ${path.basename(result.snapshotPath)} rows=${snapshot.rowCount}`
        : `sanitized Busan timetable snapshot ready: rows=${snapshot.rowCount}`,
    );
    return result;
  }
  await writeFile(output, `${JSON.stringify(snapshot)}\n`, { mode: 0o600 });
  console.log(`sanitized Busan timetable snapshot ready: rows=${snapshot.rowCount}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Busan timetable collection failed");
    process.exitCode = 1;
  }
}
