import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";
import { isRetryAfterExceedsCap, isTransientDataGoKrResultCode, withSourceCollectionRetry } from "./lib/source-collection-retry.mjs";
import { request as httpsRequest } from "node:https";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { readResponseBytesWithLimit } from "./lib/bounded-zlib.mjs";
import { decodeXmlEntities } from "./lib/xml-decode.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

const ENDPOINT = "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo";

/** 완료 manifest가 지목한 원문을 읽는다. 수집 시각을 갱신하거나 부족한 월을 보충하지 않는다. */
export async function readKasiHolidayCalendarFiles(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("absolute calendar directory required");
  const bytes = await readFile(path.join(directory, "months.json"));
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (manifest.schemaVersion !== 1 || manifest.sourceId !== "kasi-public-holiday-calendar"
    || !Array.isArray(manifest.months) || manifest.months.length === 0) throw new Error("KASI manifest is invalid");
  const months = [];
  const files = new Set();
  for (const entry of manifest.months) {
    const file = `${entry.year}-${String(entry.month).padStart(2, "0")}.xml`;
    if (!/^\d{4}-\d{2}\.xml$/.test(file) || entry.file !== file || files.has(file)
      || typeof entry.retrievedAt !== "string" || !Number.isFinite(Date.parse(entry.retrievedAt))) {
      throw new Error("KASI manifest month is invalid");
    }
    files.add(file);
    const raw = await readFile(path.join(directory, file));
    parseRetainedKasiHolidayMonth({ ...entry, raw });
    months.push({ ...entry, raw });
  }
  return { manifestSha256: createHash("sha256").update(bytes).digest("hex"), months };
}

/**
 * 보관된 KASI 원문(months.json + 월별 XML)에서 공휴일 날짜 집합을 동기로 읽는다(#919).
 * 원문 해시·월 식별이 맞지 않으면 parseRetainedKasiHolidayMonth가 실패한다.
 */
export function readRetainedKasiHolidayDatesSync(directory) {
  if (typeof directory !== "string" || !path.isAbsolute(directory)) throw new Error("absolute calendar directory required");
  const manifest = JSON.parse(readFileSync(path.join(directory, "months.json"), "utf8"));
  if (manifest.schemaVersion !== 1 || manifest.sourceId !== "kasi-public-holiday-calendar"
    || !Array.isArray(manifest.months) || manifest.months.length === 0) throw new Error("KASI manifest is invalid");
  const dates = manifest.months.flatMap((entry) => {
    const file = `${entry.year}-${String(entry.month).padStart(2, "0")}.xml`;
    if (entry.file !== file) throw new Error("KASI manifest month is invalid");
    return parseRetainedKasiHolidayMonth({ ...entry, raw: readFileSync(path.join(directory, file)) }).holidayDates;
  });
  return [...new Set(dates)].sort(utf16Compare);
}

/** 새 디렉터리만 예약한다. 실패한 수집에는 완료 manifest를 남기지 않는다. */
export async function collectKasiHolidayCalendarFiles({ outputDirectory, ...input }) {
  if (typeof outputDirectory !== "string" || !path.isAbsolute(outputDirectory)) throw new Error("absolute output directory required");
  await mkdir(outputDirectory);
  const observation = await fetchKasiPublicHolidayCalendarObservation(input);
  return writeKasiHolidayCalendarFiles(outputDirectory, observation.months);
}

/** 한국 날짜의 시작일·종료일을 포함하는 월만 수집하고 하나의 완료 manifest로 묶는다. */
export async function collectKasiHolidayCalendarWindowFiles({ outputDirectory, startDate, endDate, ...providerInput }) {
  if (typeof outputDirectory !== "string" || !path.isAbsolute(outputDirectory)) throw new Error("absolute output directory required");
  const batches = kasiHolidayWindowBatches(startDate, endDate);
  await mkdir(outputDirectory);
  const months = [];
  for (const { year, requestedMonths } of batches) {
    const observation = await fetchKasiPublicHolidayCalendarObservation({ ...providerInput, year, months: requestedMonths });
    months.push(...observation.months);
  }
  return writeKasiHolidayCalendarFiles(outputDirectory, months);
}

/**
 * 창 기간의 KASI 공휴일 월을 라이브로 수집하되, 일시적인 공급자·네트워크 장애면 저장소에 보관된 공식 KASI 원문
 * (tools/datapack/release/kasi-public-holiday-<year>)으로 대체한다.
 * 공휴일은 자주 바뀌지 않는 공식 기준 자료이고 보관 원문의 해시·월 범위가 검증되므로, 일시 장애로 일일 갱신 전체를
 * 멈추지 않는다. fail-closed: 창의 모든 월이 보관본에 있고 원문 해시가 맞을 때만 대체하며, 인증·형식·계약 오류와
 * 보관본이 창을 덮지 못하는 경우는 대체하지 않는다. 대체 사실과 원래 라이브 실패 분류를 함께 돌려준다.
 */
export async function collectKasiHolidayCalendarWindowWithRetainedFallback({
  outputDirectory, startDate, endDate, repositoryRoot, now = new Date(), ...providerInput
}) {
  if (typeof outputDirectory !== "string" || !path.isAbsolute(outputDirectory)) throw new Error("absolute output directory required");
  try {
    const manifest = await collectKasiHolidayCalendarWindowFiles({ outputDirectory, startDate, endDate, ...providerInput });
    return { manifest, holidayCalendarSource: "live" };
  } catch (error) {
    if (!isTransientKasiFailure(error)) throw error;
    let fallback;
    try {
      fallback = await collectKasiHolidayCalendarWindowFromRetainedArchive({ repositoryRoot, outputDirectory, startDate, endDate, now });
    } catch (archiveError) {
      throw Object.assign(new Error(
        `KASI holiday calendar live request failed (${String(error.failureCategory)}) and the retained official archive cannot cover the window: ${archiveError.message}`,
      ), {
        code: "KASI_RETAINED_HOLIDAY_ARCHIVE_UNAVAILABLE",
        failureCategory: String(error.failureCategory),
        attemptCount: Number.isSafeInteger(error.attemptCount) ? error.attemptCount : 1,
      });
    }
    return {
      manifest: fallback.manifest,
      holidayCalendarSource: "retained-official-archive",
      liveFailure: {
        failureCategory: String(error.failureCategory),
        attemptCount: Number.isSafeInteger(error.attemptCount) ? error.attemptCount : 1,
        ...(Number.isInteger(error.httpStatus) ? { httpStatus: error.httpStatus } : {}),
      },
      archivedRetrievedAt: fallback.oldestRetrievedAt,
    };
  }
}

async function collectKasiHolidayCalendarWindowFromRetainedArchive({ repositoryRoot, outputDirectory, startDate, endDate, now }) {
  if (typeof repositoryRoot !== "string" || !path.isAbsolute(repositoryRoot)) {
    throw new Error("absolute repository root required for the retained KASI holiday archive");
  }
  if (!(now instanceof Date) || !Number.isFinite(now.valueOf())) throw new Error("retained KASI holiday archive clock is invalid");
  const batches = kasiHolidayWindowBatches(startDate, endDate);
  const selected = [];
  for (const { year, requestedMonths } of batches) {
    const directory = path.join(repositoryRoot, "tools/datapack/release", `kasi-public-holiday-${year}`);
    let archive;
    try {
      archive = await readKasiHolidayCalendarFiles(directory);
    } catch (error) {
      if (error?.code === "ENOENT") throw new Error(`KASI_RETAINED_HOLIDAY_ARCHIVE_UNAVAILABLE: kasi-public-holiday-${year}`);
      throw new Error(`KASI_RETAINED_HOLIDAY_ARCHIVE_INVALID: kasi-public-holiday-${year}: ${error.message}`);
    }
    for (const month of requestedMonths) {
      const matches = archive.months.filter((entry) => entry.year === year && entry.month === month);
      if (matches.length !== 1) throw new Error(`KASI_RETAINED_HOLIDAY_ARCHIVE_INCOMPLETE: kasi-public-holiday-${year} month ${month}`);
      const [entry] = matches;
      if (Date.parse(entry.retrievedAt) > now.valueOf()) {
        throw new Error(`KASI_RETAINED_HOLIDAY_ARCHIVE_INVALID: kasi-public-holiday-${year} month ${month} was retrieved in the future`);
      }
      selected.push(entry);
    }
  }
  selected.sort((left, right) => left.year - right.year || left.month - right.month);
  let existing = null;
  try {
    existing = await readdir(outputDirectory);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (existing === null) await mkdir(outputDirectory, { recursive: true });
  else if (existing.length > 0) throw new Error("KASI retained holiday fallback output directory is not empty");
  const months = [];
  for (const { raw, ...entry } of selected) {
    const file = `${entry.year}-${String(entry.month).padStart(2, "0")}.xml`;
    await writeFile(path.join(outputDirectory, file), raw, { flag: "wx", mode: 0o600 });
    months.push({ ...entry, file });
  }
  const manifest = { schemaVersion: 1, sourceId: "kasi-public-holiday-calendar", months };
  await writeFile(path.join(outputDirectory, "months.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  const retrievedAt = months.map((entry) => entry.retrievedAt).sort(utf16Compare);
  return { manifest, oldestRetrievedAt: retrievedAt[0] };
}

/** 연말 달력 만료 방지를 위해 기준 연도(YYYY)와 다음 연도(YYYY+1) 24개월을 하나의 완료 manifest로 수집한다. */
export async function collectKasiAnnualRollingHolidayCalendarFiles({ outputDirectory, startYear, ...providerInput }) {
  if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 9998) {
    throw new Error("KASI annual rolling startYear is invalid");
  }
  return collectKasiHolidayCalendarWindowFiles({
    outputDirectory,
    startDate: `${startYear}0101`,
    endDate: `${startYear + 1}1231`,
    ...providerInput,
  });
}

async function writeKasiHolidayCalendarFiles(outputDirectory, observations) {
  const months = [];
  for (const { raw, xml, ...identity } of observations) {
    const file = `${identity.year}-${String(identity.month).padStart(2, "0")}.xml`;
    await writeFile(path.join(outputDirectory, file), raw, { flag: "wx", mode: 0o600 });
    months.push({ ...identity, file });
  }
  const manifest = { schemaVersion: 1, sourceId: "kasi-public-holiday-calendar", months };
  await writeFile(path.join(outputDirectory, "months.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  return manifest;
}

function kasiHolidayWindowBatches(startDate, endDate) {
  const start = parseKasiWindowDate(startDate), end = parseKasiWindowDate(endDate);
  if (start.value > end.value) throw new Error("KASI public holiday window is invalid");
  const batches = [];
  for (let year = start.year; year <= end.year; year += 1) {
    const firstMonth = year === start.year ? start.month : 1;
    const lastMonth = year === end.year ? end.month : 12;
    batches.push({ year, requestedMonths: Array.from({ length: lastMonth - firstMonth + 1 }, (_, index) => firstMonth + index) });
  }
  return batches;
}

function parseKasiWindowDate(value) {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) throw new Error("KASI public holiday window is invalid");
  const year = Number(value.slice(0, 4)), month = Number(value.slice(4, 6));
  const date = new Date(`${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T00:00:00.000Z`);
  if (year < 2000 || year > 9999 || !Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`) {
    throw new Error("KASI public holiday window is invalid");
  }
  return { value, year, month };
}

/** 보관 원문만 소비한다. 조회 월과 원문 해시는 유지하고 수집 시각은 새로 만들지 않는다. */
export function parseRetainedKasiHolidayMonth({ raw, sha256, year, month }) {
  if (!(raw instanceof Uint8Array) || !/^[a-f0-9]{64}$/.test(sha256 ?? "")
    || !Number.isInteger(year) || year < 2000 || year > 9999
    || !Number.isInteger(month) || month < 1 || month > 12) throw new Error("retained KASI month identity is invalid");
  if (createHash("sha256").update(raw).digest("hex") !== sha256) throw new Error("retained KASI digest mismatch");
  const xml = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const dates = parseMonth(xml, { year, month });
  return { year, month, rawSha256: sha256, rawByteLength: raw.byteLength, holidayDates: [...dates].sort(utf16Compare),
    festivalDates: [...festivalDatesOf(xml, dates)].sort(utf16Compare) };
}

export async function fetchKasiPublicHolidayCalendar(input = {}) {
  const observation = await fetchKasiPublicHolidayCalendarObservation(input);
  return observation.holidays;
}

/** 기존 요청 한 번에서 날짜 집합과 보관 가능한 월별 XML을 함께 얻는다. */
export async function fetchKasiPublicHolidayCalendarObservation({
  serviceKey,
  year,
  months,
  fetchImpl,
  httpsRequestImpl = httpsRequest,
  sleepImpl,
  retryBudget,
  randomImpl,
} = {}) {
  const normalizedServiceKey = normalizeDataGoKrServiceKey(serviceKey, { label: "DATA_GO_KR_SERVICE_KEY" });
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error("KASI public holiday year is invalid");
  const requestedMonths = [...new Set(months ?? [])].sort((left, right) => left - right);
  if (requestedMonths.length === 0 || requestedMonths.some((month) => !Number.isInteger(month) || month < 1 || month > 12)) {
    throw new Error("KASI public holiday months are invalid");
  }
  const holidays = new Set();
  const observations = [];
  for (const month of requestedMonths) {
    const url = new URL(ENDPOINT);
    url.searchParams.set("ServiceKey", normalizedServiceKey);
    url.searchParams.set("pageNo", "1");
    url.searchParams.set("numOfRows", "100");
    url.searchParams.set("solYear", String(year));
    url.searchParams.set("solMonth", String(month).padStart(2, "0"));
    const request = fetchImpl
      ? (options) => fetchImpl(url, options)
      : (options) => nativeHttpsGet(url, options, httpsRequestImpl);
    const fetched = await fetchKasiMonth(request, { url, sleepImpl, retryBudget, randomImpl });
    const { raw, xml, dates } = readKasiMonthResponse(fetched, { year, month });
    for (const date of dates) holidays.add(date);
    observations.push({ year, month, raw, xml, sha256: createHash("sha256").update(raw).digest("hex"),
      retrievedAt: new Date().toISOString() });
  }
  return { holidays, months: observations };
}

// 재시도 정책(source-collection-retry.mjs)이 같은 요청을 다시 보내는 일시 오류만 보관본 대체 대상이다.
// 인증(20·21·22·30·31)·요청 형식·보관 계약 위반과 Retry-After 상한 초과는 대체하지 않고 fail-closed로 드러낸다.
export const KASI_TRANSIENT_NETWORK_CATEGORIES = Object.freeze(new Set([
  "NETWORK_DNS",
  "NETWORK_TLS",
  "NETWORK_CONNECT_TIMEOUT",
  "NETWORK_REQUEST_TIMEOUT",
  "NETWORK_SOCKET",
  "NETWORK_UNKNOWN",
]));
export const KASI_TRANSIENT_HTTP_STATUSES = Object.freeze(new Set([429, 500, 502, 503, 504]));
const KASI_TRANSIENT_PROVIDER_RESULT_CODE = /^KASI public holiday provider resultCode (?:01|02|04|05|23|99)$/u;

/** KASI 공휴일 수집 실패가 같은 요청 재시도로 풀릴 수 있는 일시적 공급자·네트워크 장애인가. */
export function isTransientKasiFailure(error) {
  if (error === null || typeof error !== "object") return false;
  if (KASI_TRANSIENT_NETWORK_CATEGORIES.has(error.failureCategory)) return true;
  if (error.failureCategory === "KASI_HTTP") return KASI_TRANSIENT_HTTP_STATUSES.has(error.httpStatus);
  if (error.failureCategory === "KASI_SCHEMA") return KASI_TRANSIENT_PROVIDER_RESULT_CODE.test(String(error.message ?? ""));
  return false;
}

function readKasiMonthResponse({ response, raw, attemptCount }, { year, month }) {
    if (!response?.ok) {
      const status = safeStatus(response?.status);
      throw kasiFailure(`KASI public holiday request failed: HTTP_${status}`, "KASI_HTTP", attemptCount, [], Number.isInteger(status) ? status : undefined);
    }
    let xml;
    try { xml = new TextDecoder("utf-8", { fatal: true }).decode(raw); }
    catch (error) { throw kasiFailure(error.message, "KASI_SCHEMA", attemptCount); }
    let dates;
    try {
      dates = parseMonth(xml, { year, month });
    } catch (error) {
      throw kasiFailure(error.message, "KASI_SCHEMA", attemptCount);
    }
    return { raw, xml, dates };
}

// data.go.kr 공통 오류 envelope의 resultCode 중 일시 오류 코드(isTransientDataGoKrResultCode: 99·30·23 등)는 다시 요청한다. 쿼터(22)·권한(20)·기한(31) 등은 재시도하지 않는다.
function providerResultCodeOf(raw) {
  try {
    return scalar(singleElement(new TextDecoder("utf-8", { fatal: true }).decode(raw), "header"), "resultCode");
  } catch {
    return undefined;
  }
}

const isTransientProviderBody = (raw) => isTransientDataGoKrResultCode(providerResultCodeOf(raw));

/**
 * 요청과 본문 읽기를 한 번의 시도로 묶어 원천 수집 표준 정책(lib/source-collection-retry.mjs: 최대 3회, full jitter, HTTP 429·502·503·504와
 * 연결·요청·본문 timeout 등 전송 오류)으로 같은 요청을 다시 보낸다(#1099, #1334). resultCode 99(UNKNOWN_ERROR)도 일시 오류로 본다.
 * 인증·형식 오류는 재시도하지 않는다. 한도(2번 재시도)를 다 쓰면 마지막 응답/오류를 기존 분류(KASI_HTTP·KASI_SCHEMA·NETWORK_*)로 드러낸다.
 */
async function fetchKasiMonth(request, { url, sleepImpl, retryBudget, randomImpl }) {
  const transportAttempts = [];
  let attemptCount = 0;
  let outcome;
  try {
    outcome = await withSourceCollectionRetry(async ({ attemptNumber }) => {
      attemptCount = attemptNumber;
      try {
        const options = { redirect: "error", signal: AbortSignal.timeout(15_000), headers: { accept: "application/xml, text/xml" } };
        const response = await request(options);
        if (!response?.ok) return { response, raw: null };
        return {
          response,
          raw: await readResponseBytesWithLimit(response, { maxBytes: 16 * 1024 * 1024, label: "KASI public holiday" }),
        };
      } catch (error) {
        const attempt = closedTransportAttempt(error, attemptNumber);
        if (attempt !== null) transportAttempts.push(attempt);
        throw error;
      }
    }, {
      label: "KASI public holiday",
      sourceId: "kasi-public-holiday",
      url,
      isTransientResult: ({ raw }) => raw !== null && isTransientProviderBody(raw),
      resultCodeOf: ({ raw }) => providerResultCodeOf(raw),
      sleep: sleepImpl,
      budget: retryBudget,
      random: randomImpl,
    });
  } catch (error) {
    if (isRetryAfterExceedsCap(error)) throw error;
    throw transportFailure(error, attemptCount, transportAttempts);
  }
  return { ...outcome, attemptCount };
}

function utf16Compare(left, right) { return left < right ? -1 : left > right ? 1 : 0; }

function nativeHttpsGet(url, { signal, headers }, httpsRequestImpl) {
  return new Promise((resolve, reject) => {
    let secureConnected = false;
    const diagnostic = {
      failurePhase: "UNKNOWN",
      ipv4AttemptCount: 0,
      ipv6AttemptCount: 0,
    };
    const request = httpsRequestImpl(url, { method: "GET", headers, signal }, (response) => {
      diagnostic.failurePhase = "RESPONSE_HEADERS";
      if (response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        resolve({ ok: false, status: response.statusCode });
        return;
      }
      const chunks = [];
      response.once("error", reject);
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.once("end", () => resolve({
        ok: true,
        status: response.statusCode,
        arrayBuffer: async () => Buffer.concat(chunks),
      }));
    });
    request.once("socket", (socket) => {
      if (socket.secureConnecting === false) {
        secureConnected = true;
        diagnostic.failurePhase = "RESPONSE_HEADERS";
        return;
      }
      diagnostic.failurePhase = "DNS_LOOKUP";
      socket.once("lookup", (error) => {
        if (error === null || error === undefined) diagnostic.failurePhase = "TCP_CONNECT";
      });
      if (typeof socket.on === "function") {
        socket.on("connectionAttempt", (_ip, _port, family) => {
          diagnostic.failurePhase = "TCP_CONNECT";
          if (family === 4) diagnostic.ipv4AttemptCount += 1;
          if (family === 6) diagnostic.ipv6AttemptCount += 1;
        });
      }
      socket.once("connect", () => { diagnostic.failurePhase = "TLS_HANDSHAKE"; });
      socket.once("secureConnect", () => {
        secureConnected = true;
        diagnostic.failurePhase = "RESPONSE_HEADERS";
      });
    });
    request.once("error", (error) => reject(nativeRequestFailure(error, secureConnected, diagnostic)));
    request.end();
  });
}

function nativeRequestFailure(error, secureConnected, diagnostic) {
  const transportDiagnostic = Object.freeze({ ...diagnostic });
  if (!isNativeAbortError(error)) {
    return Object.assign(new Error("KASI native HTTPS request failed"), {
      cause: error,
      transportDiagnostic,
    });
  }
  const failure = new Error(secureConnected
    ? "KASI native HTTPS request timed out"
    : "KASI native HTTPS connect timed out");
  failure.name = secureConnected ? "AbortError" : "Error";
  failure.code = secureConnected ? "ABORT_ERR" : "UND_ERR_CONNECT_TIMEOUT";
  // 연결 전 timeout은 generic ABORT_ERR 대신 UND_ERR_CONNECT_TIMEOUT으로 정제했다.
  // generic ABORT_ERR을 cause로 남기면 source-fetch-telemetry(errorCodeOf)가 더 깊은 ABORT_ERR을 우선 골라 connect 단계가 가려진다.
  if (secureConnected) failure.cause = error;
  failure.transportDiagnostic = transportDiagnostic;
  return failure;
}

function closedTransportAttempt(error, attemptCount) {
  const diagnostic = error?.transportDiagnostic;
  if (diagnostic === null || typeof diagnostic !== "object") return null;
  const phases = new Set(["DNS_LOOKUP", "TCP_CONNECT", "TLS_HANDSHAKE", "RESPONSE_HEADERS", "UNKNOWN"]);
  return Object.freeze({
    attemptCount,
    failurePhase: phases.has(diagnostic.failurePhase) ? diagnostic.failurePhase : "UNKNOWN",
    ipv4AttemptCount: safeFamilyAttemptCount(diagnostic.ipv4AttemptCount),
    ipv6AttemptCount: safeFamilyAttemptCount(diagnostic.ipv6AttemptCount),
  });
}

function safeFamilyAttemptCount(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 255 ? value : 0;
}

function isNativeAbortError(error) {
  const details = transportDetails(error);
  return details !== null && (details.name === "AbortError" || details.code === "ABORT_ERR");
}

// #913: 설·추석 명절 기간. KASI 특일 이름이 정확히 "설날"·"추석"인 공휴일만 명절이다(대체공휴일은 휴일).
const FESTIVAL_DATE_NAMES = Object.freeze(["설날", "추석"]);
function festivalDatesOf(xml, holidays) {
  const festivals = new Set();
  for (const [, item] of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const names = [...item.matchAll(/<dateName\b[^>]*>([\s\S]*?)<\/dateName>/gi)].map((match) => match[1].trim());
    if (names.length > 1) throw new Error("KASI public holiday response schema is invalid");
    const locdate = scalar(item, "locdate");
    if (names.length === 1 && FESTIVAL_DATE_NAMES.includes(names[0]) && holidays.has(locdate)) festivals.add(locdate);
  }
  return festivals;
}

function parseMonth(xml, { year, month }) {
  if (typeof xml !== "string" || !/<response\b[^>]*>/i.test(xml)) throw new Error("KASI public holiday response schema is invalid");
  const header = singleElement(xml, "header");
  const resultCode = scalar(header, "resultCode");
  if (resultCode !== "00") throw new Error(`KASI public holiday provider resultCode ${safeToken(resultCode)}`);
  const body = singleElement(xml, "body");
  const items = itemsElement(body);
  const totalCount = nonnegativeInteger(scalar(body, "totalCount"));
  const itemBlocks = [...items.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((match) => match[1]);
  if (itemBlocks.length !== totalCount) throw new Error("KASI public holiday response month coverage is invalid");
  const prefix = `${year}${String(month).padStart(2, "0")}`;
  const holidays = new Set();
  for (const item of itemBlocks) {
    const locdate = scalar(item, "locdate");
    const isHoliday = scalar(item, "isHoliday");
    if (!/^\d{8}$/.test(locdate) || !locdate.startsWith(prefix) || !["Y", "N"].includes(isHoliday)) {
      throw new Error("KASI public holiday response month coverage is invalid");
    }
    if (isHoliday === "Y") holidays.add(locdate);
  }
  return holidays;
}

function itemsElement(xml) {
  const paired = [...xml.matchAll(/<items\b[^>]*>([\s\S]*?)<\/items>/gi)];
  const empty = [...xml.matchAll(/<items\b[^>]*\/>/gi)];
  if (paired.length + empty.length !== 1) throw new Error("KASI public holiday response schema is invalid");
  return paired.length === 1 ? paired[0][1] : "";
}

const MAX_KASI_TAG_RE_CACHE = 64;
const KASI_SINGLE_ELEMENT_RE_CACHE = new Map();
const KASI_SCALAR_RE_CACHE = new Map();

function cachedKasiRe(cache, tag, factory) {
  let re = cache.get(tag);
  if (re === undefined) {
    re = factory(tag);
    if (cache.size < MAX_KASI_TAG_RE_CACHE) {
      cache.set(tag, re);
    }
  }
  return re;
}

function singleElement(xml, tag) {
  const re = cachedKasiRe(
    KASI_SINGLE_ELEMENT_RE_CACHE,
    tag,
    (k) => new RegExp(`<${k}\\b[^>]*>([\\s\\S]*?)<\\/${k}>`, "gi"),
  );
  const matches = [...xml.matchAll(re)];
  if (matches.length !== 1) throw new Error("KASI public holiday response schema is invalid");
  return matches[0][1];
}

function scalar(xml, tag) {
  const re = cachedKasiRe(
    KASI_SCALAR_RE_CACHE,
    tag,
    (k) => new RegExp(`<${k}\\b[^>]*>\\s*([^<]*?)\\s*<\\/${k}>`, "gi"),
  );
  const matches = [...xml.matchAll(re)];
  if (matches.length !== 1 || matches[0][1] === "") throw new Error("KASI public holiday response schema is invalid");
  return decodeXml(matches[0][1]);
}

function nonnegativeInteger(value) {
  if (!/^\d+$/.test(value)) throw new Error("KASI public holiday response schema is invalid");
  return Number(value);
}

function transportFailure(error, attemptCount = 1, transportAttempts = []) {
  const category = transportCategory(error);
  return kasiFailure(`KASI public holiday request failed: ${category}`, category, attemptCount, transportAttempts);
}

function kasiFailure(message, failureCategory, attemptCount, transportAttempts = [], httpStatus = undefined) {
  const error = new Error(message);
  error.failureCategory = failureCategory;
  error.attemptCount = attemptCount;
  if (Number.isInteger(httpStatus)) error.httpStatus = httpStatus;
  if (transportAttempts.length > 0) error.transportAttempts = transportAttempts.map((attempt) => ({ ...attempt }));
  return error;
}

function transportCategory(error) {
  const seen = new Set();
  let current = error;
  let category = "NETWORK_UNKNOWN";
  for (let depth = 0; depth <= 4; depth += 1) {
    if ((typeof current !== "object" && typeof current !== "function") || current === null || seen.has(current)) return "NETWORK_UNKNOWN";
    seen.add(current);
    const details = transportDetails(current);
    if (details === null) return "NETWORK_UNKNOWN";
    category = category === "NETWORK_UNKNOWN" ? categoryFor(details) : category;
    if (details.cause === undefined || details.cause === null) return category;
    if (depth === 4) return "NETWORK_UNKNOWN";
    current = details.cause;
  }
  return "NETWORK_UNKNOWN";
}

function transportDetails(error) {
  try {
    return {
      name: typeof error.name === "string" ? error.name : "",
      code: typeof error.code === "string" ? error.code : "",
      cause: error.cause,
    };
  } catch {
    return null;
  }
}

function categoryFor({ name, code }) {
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "NETWORK_DNS";
  if ([
    "ERR_TLS_CERT_ALTNAME_INVALID",
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "SELF_SIGNED_CERT_IN_CHAIN",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    "ERR_SSL_WRONG_VERSION_NUMBER",
    "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION",
    "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE",
  ].includes(code)) return "NETWORK_TLS";
  if (code === "UND_ERR_CONNECT_TIMEOUT") return "NETWORK_CONNECT_TIMEOUT";
  if (["TimeoutError", "AbortError"].includes(name) || ["ABORT_ERR", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"].includes(code)) {
    return "NETWORK_REQUEST_TIMEOUT";
  }
  if (["ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT", "UND_ERR_SOCKET"].includes(code)) return "NETWORK_SOCKET";
  return "NETWORK_UNKNOWN";
}

export function decodeXml(value) {
  return decodeXmlEntities(value);
}
function safeStatus(value) { return Number.isInteger(value) && value >= 100 && value <= 599 ? value : "UNKNOWN"; }
function safeToken(value) { return /^[A-Za-z0-9._-]{1,32}$/.test(value ?? "") ? value : "UNKNOWN"; }

if (isMainModule(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length === 4 && args[0] === "--rolling-from-year" && args[2] === "--output-directory"
      && /^\d{4}$/.test(args[1])) {
      await collectKasiAnnualRollingHolidayCalendarFiles({
        startYear: Number(args[1]),
        outputDirectory: args[3],
        serviceKey: process.env.DATA_GO_KR_SERVICE_KEY,
      });
      console.log("KASI annual rolling (24-month) evidence written");
    } else if (args.length === 6 && args[0] === "--year" && args[2] === "--months" && args[4] === "--output-directory"
      && /^\d{4}$/.test(args[1]) && /^\d{1,2}(,\d{1,2})*$/.test(args[3])) {
      await collectKasiHolidayCalendarFiles({ year: Number(args[1]), months: args[3].split(",").map(Number),
        outputDirectory: args[5], serviceKey: process.env.DATA_GO_KR_SERVICE_KEY });
      console.log("KASI monthly evidence written");
    } else {
      throw new Error("usage: --year YYYY --months M,M --output-directory <new-absolute-directory> | --rolling-from-year YYYY --output-directory <new-absolute-directory>");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
