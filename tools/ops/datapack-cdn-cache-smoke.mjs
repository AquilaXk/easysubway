#!/usr/bin/env node
// Public datapack CDN cache smoke probe (Phase 1-4):
// Verifies unauthenticated GET/HEAD responses from https://datapack.aquilaxk.site
// against tools/ops/datapack-cdn-cache-smoke-contract.json:
// - Origin Cache-Control & ETag preservation (MinIO -> Caddy -> Cloudflare Edge)
// - Repeated-request edge cache behavior (CF-Cache-Status: HIT) with explicit
//   header-based root-cause diagnosis when HIT is not achieved
// - Query-string rejection (HTTP 403 empty body) to prevent S3 listing / cache-key pollution
//
// [@test: tools/ops/datapack-cdn-cache-smoke.test.mjs]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { readResponseBytesWithLimit, readResponseTextWithLimit } from "../lib/bounded-http.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

export const DEFAULT_CONTRACT_PATH = path.join(
  import.meta.dirname,
  "datapack-cdn-cache-smoke-contract.json",
);

// 안전 제약: 카탈로그 매니페스트 JSON은 실측 ~38 KiB이므로 1 MiB 상한으로 메모리 소진을 막는다.
export const MAX_MANIFEST_BODY_BYTES = 1024 * 1024;
// 안전 제약: 차단 경로(403) 및 오류 본문 상한(4 KiB).
export const MAX_BLOCKED_BODY_BYTES = 4 * 1024;
// 안전 제약: 반복 요청·타임아웃·지연 상한 (휴리스틱 상한으로 DoS성 과다 요청 방지).
const MIN_REPEAT_REQUESTS = 2;
const MAX_REPEAT_REQUESTS = 5;
const MIN_TIMEOUT_MS = 100;
const MAX_TIMEOUT_MS = 60_000;
const MAX_REPEAT_DELAY_MS = 10_000;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

const CAPTURED_HEADER_NAMES = Object.freeze([
  "date",
  "content-type",
  "content-length",
  "cache-control",
  "etag",
  "last-modified",
  "age",
  "vary",
  "cf-cache-status",
  "cf-ray",
  "server",
  "x-amz-request-id",
  "x-amz-meta-sha256",
  "x-amz-meta-size-bytes",
]);

export function loadDatapackCdnCacheContract(contractPath = DEFAULT_CONTRACT_PATH) {
  const contract = JSON.parse(readFileSync(contractPath, "utf8"));
  if (contract?.schemaVersion !== 1 || contract?.gate !== "datapack-cdn-cache-smoke") {
    throw new Error("E_CDN_CONTRACT_INVALID: unexpected datapack CDN cache smoke contract schema");
  }
  const requiredChecks = [
    "catalogCurrent",
    "catalogReleaseManifest",
    "catalogImmutablePack",
    "queryStringBlocked",
  ];
  for (const key of requiredChecks) {
    if (!contract.checks?.[key] || typeof contract.checks[key] !== "object") {
      throw new Error(`E_CDN_CONTRACT_INVALID: missing contract.checks.${key}`);
    }
  }
  return contract;
}

export function validateDatapackBaseUrl(rawUrl, { allowLoopbackHttp = false } = {}) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    throw new Error("E_CDN_PROBE_INVALID_URL: --base-url must be a non-empty URL");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`E_CDN_PROBE_INVALID_URL: malformed URL: ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("E_CDN_PROBE_INVALID_URL: URL must not include userinfo credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("E_CDN_PROBE_INVALID_URL: base URL must not include query or fragment");
  }
  if (parsed.protocol === "https:") {
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  }
  if (allowLoopbackHttp && parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  }
  throw new Error(
    `E_CDN_PROBE_INVALID_URL: only https base URLs are permitted (got ${parsed.protocol}//${parsed.hostname})`,
  );
}

export function normalizeCacheControl(raw) {
  return String(raw ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
    .join(", ");
}

export function classifyEdgeCacheStatus(attempts, contract) {
  const steadyStates = new Set(
    (contract.edgeCache?.acceptedSteadyStates ?? ["HIT"]).map((value) => value.toUpperCase()),
  );
  const statuses = attempts.map((attempt) => {
    const raw = attempt.headers["cf-cache-status"];
    return typeof raw === "string" && raw.trim() !== "" ? raw.trim().toUpperCase() : null;
  });
  const lastStatus = statuses[statuses.length - 1] ?? null;

  if (lastStatus && steadyStates.has(lastStatus)) {
    const requestIds = attempts.map((attempt) => attempt.headers["x-amz-request-id"]).filter(Boolean);
    const stableOriginRequestId = requestIds.length >= 2 && new Set(requestIds).size === 1;
    return {
      edgeCacheHit: true,
      observedStatuses: statuses,
      finalStatus: lastStatus,
      diagnosis: "EDGE_CACHE_HIT",
      diagnosisDetail: stableOriginRequestId
        ? "Repeated requests served from CDN edge cache (CF-Cache-Status: HIT with stable origin request id)."
        : "Repeated requests achieved CDN edge cache HIT.",
    };
  }

  if (statuses.every((status) => status === null)) {
    return {
      edgeCacheHit: false,
      observedStatuses: statuses,
      finalStatus: null,
      diagnosis: "CDN_HEADER_MISSING",
      diagnosisDetail: "Response omitted CF-Cache-Status header (request did not traverse CDN proxy or header was stripped).",
    };
  }

  if (lastStatus === "DYNAMIC") {
    return {
      edgeCacheHit: false,
      observedStatuses: statuses,
      finalStatus: lastStatus,
      diagnosis: "RULE_ABSENT_OR_DYNAMIC",
      diagnosisDetail: "CDN classified path as DYNAMIC across repeated requests (extension not cached by default and no Cache Rule enables edge caching).",
    };
  }

  if (lastStatus === "BYPASS") {
    return {
      edgeCacheHit: false,
      observedStatuses: statuses,
      finalStatus: lastStatus,
      diagnosis: "CACHE_BYPASSED",
      diagnosisDetail: "CDN explicitly bypassed cache (BYPASS rule, origin cache directive, or bypass condition matched).",
    };
  }

  if (lastStatus === "REVALIDATED") {
    return {
      edgeCacheHit: false,
      observedStatuses: statuses,
      finalStatus: lastStatus,
      diagnosis: "REVALIDATED_WITHOUT_HIT",
      diagnosisDetail: "CDN revalidated with origin on repeat requests instead of serving a direct HIT.",
    };
  }

  if (lastStatus === "MISS" || lastStatus === "EXPIRED") {
    return {
      edgeCacheHit: false,
      observedStatuses: statuses,
      finalStatus: lastStatus,
      diagnosis: "NEVER_WARMED_MISS",
      diagnosisDetail: `Repeated requests remained ${lastStatus} without transitioning to HIT (check Edge TTL, cache key, or PoP routing).`,
    };
  }

  return {
    edgeCacheHit: false,
    observedStatuses: statuses,
    finalStatus: lastStatus,
    diagnosis: "UNEXPECTED_CACHE_STATUS",
    diagnosisDetail: `Observed non-HIT CF-Cache-Status '${String(lastStatus)}' on final attempt.`,
  };
}

function captureHeaders(headers) {
  const captured = {};
  if (!headers || typeof headers.get !== "function") {
    return captured;
  }
  for (const name of CAPTURED_HEADER_NAMES) {
    const value = headers.get(name);
    if (value !== null && value !== "") {
      captured[name] = value;
    }
  }
  return captured;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function performRequest(fetchImpl, url, { method, timeoutMs, readBody = "none", maxBytes = MAX_MANIFEST_BODY_BYTES }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(url, {
      method,
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: method === "HEAD" ? "*/*" : "application/json, application/octet-stream;q=0.5",
        "user-agent": "easysubway-datapack-cdn-cache-smoke/1.0",
      },
    });
    const headers = captureHeaders(response.headers);
    let bodyText = null;
    let bodyBytesLength = 0;

    if (readBody === "text") {
      bodyText = await readResponseTextWithLimit(response, {
        maxBytes,
        label: `datapack CDN smoke ${method} ${url}`,
      });
      bodyBytesLength = Buffer.byteLength(bodyText, "utf8");
    } else if (readBody === "bytes-length") {
      const buf = await readResponseBytesWithLimit(response, {
        maxBytes,
        label: `datapack CDN smoke ${method} ${url}`,
      });
      bodyBytesLength = buf.byteLength;
    } else if (response.body?.cancel) {
      await response.body.cancel().catch(() => {});
    }

    return {
      httpStatus: response.status,
      headers,
      bodyText,
      bodyBytesLength,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

function resolvePackPath(packUrl, baseUrl, pathPattern) {
  if (typeof packUrl !== "string" || packUrl.trim() === "") {
    throw new Error("manifest pack.url must be a non-empty string");
  }
  const base = new URL(`${baseUrl}/`);
  let resolved;
  try {
    resolved = new URL(packUrl.trim(), base);
  } catch {
    throw new Error(`malformed pack.url: ${packUrl}`);
  }
  if (resolved.origin !== base.origin) {
    throw new Error(`pack.url origin '${resolved.origin}' does not match base URL origin '${base.origin}'`);
  }
  if (resolved.search || resolved.hash) {
    throw new Error(`pack.url must not include query or fragment: ${packUrl}`);
  }
  if (resolved.pathname.includes("..")) {
    throw new Error(`pack.url must not contain path traversal: ${packUrl}`);
  }
  const pattern = new RegExp(pathPattern, "u");
  if (!pattern.test(resolved.pathname)) {
    throw new Error(`pack.url path '${resolved.pathname}' does not match immutable pack pattern`);
  }
  return resolved.pathname;
}

async function runRepeatedCacheCheck({
  baseUrl,
  checkDef,
  pathname,
  contract,
  repeatRequests,
  repeatDelayMs,
  timeoutMs,
  requireEdgeHit,
  fetchImpl,
  sleepImpl,
  parseManifest = false,
}) {
  const url = `${baseUrl}${pathname}`;
  const attempts = [];
  let parsedBody = null;
  const originErrors = [];

  for (let i = 0; i < repeatRequests; i += 1) {
    if (i > 0 && repeatDelayMs > 0) {
      await sleepImpl(repeatDelayMs);
    }
    try {
      const readBody = parseManifest && i === 0 ? "text" : "none";
      const res = await performRequest(fetchImpl, url, {
        method: checkDef.method,
        timeoutMs,
        readBody,
        maxBytes: MAX_MANIFEST_BODY_BYTES,
      });
      attempts.push({
        attempt: i + 1,
        httpStatus: res.httpStatus,
        latencyMs: res.latencyMs,
        headers: res.headers,
        error: null,
      });

      if (res.httpStatus !== checkDef.expectedHttpStatus) {
        originErrors.push(`attempt ${i + 1}: expected HTTP ${checkDef.expectedHttpStatus}, got ${res.httpStatus}`);
      }
      const expectedCc = normalizeCacheControl(checkDef.expectedCacheControl);
      const actualCc = normalizeCacheControl(res.headers["cache-control"]);
      if (actualCc !== expectedCc) {
        originErrors.push(`attempt ${i + 1}: expected Cache-Control '${checkDef.expectedCacheControl}', got '${res.headers["cache-control"] ?? ""}'`);
      }
      if (checkDef.requireEtag && (!res.headers.etag || res.headers.etag.trim() === "")) {
        originErrors.push(`attempt ${i + 1}: missing ETag header`);
      }
      if (parseManifest && i === 0 && res.httpStatus === checkDef.expectedHttpStatus) {
        try {
          parsedBody = JSON.parse(res.bodyText ?? "");
        } catch {
          originErrors.push("attempt 1: response body is not valid JSON");
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      attempts.push({
        attempt: i + 1,
        httpStatus: 0,
        latencyMs: 0,
        headers: {},
        error: message,
      });
      originErrors.push(`attempt ${i + 1}: request failed: ${message}`);
    }
  }

  const cacheEvaluation = classifyEdgeCacheStatus(attempts, contract);
  const originOk = originErrors.length === 0;
  const edgeOk = !requireEdgeHit || !checkDef.requireEdgeHit || cacheEvaluation.edgeCacheHit;

  const errors = [...originErrors];
  if (requireEdgeHit && checkDef.requireEdgeHit && !cacheEvaluation.edgeCacheHit) {
    errors.push(
      `edge cache did not reach HIT (observed: ${cacheEvaluation.observedStatuses.map((s) => s ?? "MISSING").join(" -> ")}, diagnosis: ${cacheEvaluation.diagnosis})`,
    );
  }

  return {
    result: {
      id: checkDef.id,
      titleKo: checkDef.titleKo,
      method: checkDef.method,
      path: pathname,
      ok: originOk && edgeOk,
      originOk,
      edgeCacheHit: cacheEvaluation.edgeCacheHit,
      expectedCacheControl: checkDef.expectedCacheControl,
      observedCacheStatuses: cacheEvaluation.observedStatuses,
      finalCacheStatus: cacheEvaluation.finalStatus,
      diagnosis: originOk ? cacheEvaluation.diagnosis : "ORIGIN_CONTRACT_FAILED",
      diagnosisDetail: originOk ? cacheEvaluation.diagnosisDetail : originErrors[0],
      attempts,
      errors,
    },
    parsedBody,
  };
}

async function runQueryBlockedCheck({ baseUrl, checkDef, timeoutMs, fetchImpl }) {
  const url = `${baseUrl}${checkDef.path}`;
  try {
    const res = await performRequest(fetchImpl, url, {
      method: checkDef.method,
      timeoutMs,
      readBody: "bytes-length",
      maxBytes: MAX_BLOCKED_BODY_BYTES,
    });
    const errors = [];
    if (res.httpStatus !== checkDef.expectedHttpStatus) {
      errors.push(`expected HTTP ${checkDef.expectedHttpStatus}, got ${res.httpStatus}`);
    }
    if (res.bodyBytesLength > checkDef.expectedMaxBodyBytes) {
      errors.push(`expected empty error body (<=${checkDef.expectedMaxBodyBytes} bytes), got ${res.bodyBytesLength} bytes`);
    }
    const ok = errors.length === 0;
    return {
      id: checkDef.id,
      titleKo: checkDef.titleKo,
      method: checkDef.method,
      path: checkDef.path,
      ok,
      originOk: ok,
      edgeCacheHit: null,
      expectedCacheControl: null,
      observedCacheStatuses: [res.headers["cf-cache-status"]?.trim().toUpperCase() ?? null],
      finalCacheStatus: res.headers["cf-cache-status"]?.trim().toUpperCase() ?? null,
      diagnosis: ok ? "QUERY_BLOCKED_OK" : "QUERY_BLOCK_FAILED",
      diagnosisDetail: ok ? "Query-string listing path blocked with HTTP 403 and empty body." : errors[0],
      attempts: [
        {
          attempt: 1,
          httpStatus: res.httpStatus,
          latencyMs: res.latencyMs,
          headers: res.headers,
          bodyBytesLength: res.bodyBytesLength,
          error: null,
        },
      ],
      errors,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      id: checkDef.id,
      titleKo: checkDef.titleKo,
      method: checkDef.method,
      path: checkDef.path,
      ok: false,
      originOk: false,
      edgeCacheHit: null,
      expectedCacheControl: null,
      observedCacheStatuses: [null],
      finalCacheStatus: null,
      diagnosis: "REQUEST_ERROR",
      diagnosisDetail: message,
      attempts: [
        {
          attempt: 1,
          httpStatus: 0,
          latencyMs: 0,
          headers: {},
          error: message,
        },
      ],
      errors: [`request failed: ${message}`],
    };
  }
}

function makeSkippedCheck(checkDef, reason) {
  return {
    id: checkDef.id,
    titleKo: checkDef.titleKo,
    method: checkDef.method,
    path: checkDef.path ?? checkDef.pathTemplate ?? null,
    ok: false,
    originOk: false,
    edgeCacheHit: false,
    expectedCacheControl: checkDef.expectedCacheControl ?? null,
    observedCacheStatuses: [],
    finalCacheStatus: null,
    diagnosis: "PREREQUISITE_FAILED",
    diagnosisDetail: reason,
    attempts: [],
    errors: [reason],
  };
}

export async function runDatapackCdnCacheSmoke({
  contractPath = DEFAULT_CONTRACT_PATH,
  baseUrl,
  allowLoopbackHttp = false,
  repeatRequests,
  repeatDelayMs,
  timeoutMs,
  requireEdgeHit = true,
  fetchImpl = fetch,
  sleepImpl = sleep,
  now = () => new Date().toISOString(),
} = {}) {
  const contract = loadDatapackCdnCacheContract(contractPath);
  const normalizedBaseUrl = validateDatapackBaseUrl(baseUrl ?? contract.baseUrl, { allowLoopbackHttp });
  const repeats = repeatRequests ?? contract.defaults.repeatRequests;
  const delayMs = repeatDelayMs ?? contract.defaults.repeatDelayMs;
  const reqTimeoutMs = timeoutMs ?? contract.defaults.timeoutMs;

  if (!Number.isInteger(repeats) || repeats < MIN_REPEAT_REQUESTS || repeats > MAX_REPEAT_REQUESTS) {
    throw new Error(
      `E_CDN_PROBE_INVALID_ARG: repeat must be an integer between ${MIN_REPEAT_REQUESTS} and ${MAX_REPEAT_REQUESTS}`,
    );
  }
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > MAX_REPEAT_DELAY_MS) {
    throw new Error(`E_CDN_PROBE_INVALID_ARG: repeat-delay-ms must be an integer between 0 and ${MAX_REPEAT_DELAY_MS}`);
  }
  if (!Number.isInteger(reqTimeoutMs) || reqTimeoutMs < MIN_TIMEOUT_MS || reqTimeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`E_CDN_PROBE_INVALID_ARG: timeout-ms must be an integer between ${MIN_TIMEOUT_MS} and ${MAX_TIMEOUT_MS}`);
  }

  const { catalogCurrent, catalogReleaseManifest, catalogImmutablePack, queryStringBlocked } = contract.checks;

  const currentOutcome = await runRepeatedCacheCheck({
    baseUrl: normalizedBaseUrl,
    checkDef: catalogCurrent,
    pathname: catalogCurrent.path,
    contract,
    repeatRequests: repeats,
    repeatDelayMs: delayMs,
    timeoutMs: reqTimeoutMs,
    requireEdgeHit,
    fetchImpl,
    sleepImpl,
    parseManifest: true,
  });

  const manifest = currentOutcome.parsedBody;
  const packs = manifest?.[catalogCurrent.requiredArrayField];
  const releaseSequence = manifest?.releaseSequence;

  if (currentOutcome.result.originOk) {
    if (!Array.isArray(packs) || packs.length === 0) {
      currentOutcome.result.originOk = false;
      currentOutcome.result.ok = false;
      currentOutcome.result.diagnosis = "ORIGIN_CONTRACT_FAILED";
      currentOutcome.result.diagnosisDetail = `catalog ${catalogCurrent.requiredArrayField} must be a non-empty array`;
      currentOutcome.result.errors.push(currentOutcome.result.diagnosisDetail);
    }
    if (
      catalogCurrent.requirePositiveReleaseSequence &&
      (!Number.isInteger(releaseSequence) || releaseSequence < 1)
    ) {
      currentOutcome.result.originOk = false;
      currentOutcome.result.ok = false;
      currentOutcome.result.diagnosis = "ORIGIN_CONTRACT_FAILED";
      currentOutcome.result.diagnosisDetail = `catalog releaseSequence must be a positive integer (got ${String(releaseSequence)})`;
      currentOutcome.result.errors.push(currentOutcome.result.diagnosisDetail);
    }
  }

  let releaseOutcome;
  if (Number.isInteger(releaseSequence) && releaseSequence >= 1) {
    const releasePath = catalogReleaseManifest.pathTemplate.replace("{releaseSequence}", String(releaseSequence));
    const check = await runRepeatedCacheCheck({
      baseUrl: normalizedBaseUrl,
      checkDef: catalogReleaseManifest,
      pathname: releasePath,
      contract,
      repeatRequests: repeats,
      repeatDelayMs: delayMs,
      timeoutMs: reqTimeoutMs,
      requireEdgeHit,
      fetchImpl,
      sleepImpl,
      parseManifest: true,
    });
    if (check.result.originOk && check.parsedBody?.releaseSequence !== releaseSequence) {
      check.result.originOk = false;
      check.result.ok = false;
      check.result.diagnosis = "ORIGIN_CONTRACT_FAILED";
      check.result.diagnosisDetail = `release manifest releaseSequence mismatch: expected ${releaseSequence}, got ${String(check.parsedBody?.releaseSequence)}`;
      check.result.errors.push(check.result.diagnosisDetail);
    }
    releaseOutcome = check.result;
  } else {
    releaseOutcome = makeSkippedCheck(
      catalogReleaseManifest,
      "skipped because catalog/current.json did not provide a valid releaseSequence",
    );
  }

  let packOutcome;
  if (Array.isArray(packs) && packs.length > 0) {
    try {
      const packPath = resolvePackPath(packs[0]?.url, normalizedBaseUrl, catalogImmutablePack.pathPattern);
      const check = await runRepeatedCacheCheck({
        baseUrl: normalizedBaseUrl,
        checkDef: catalogImmutablePack,
        pathname: packPath,
        contract,
        repeatRequests: repeats,
        repeatDelayMs: delayMs,
        timeoutMs: reqTimeoutMs,
        requireEdgeHit,
        fetchImpl,
        sleepImpl,
        parseManifest: false,
      });
      packOutcome = check.result;
    } catch (error) {
      packOutcome = makeSkippedCheck(
        catalogImmutablePack,
        error instanceof Error ? error.message : String(error),
      );
    }
  } else {
    packOutcome = makeSkippedCheck(
      catalogImmutablePack,
      "skipped because catalog/current.json did not provide a valid pack url",
    );
  }

  const queryBlockedOutcome = await runQueryBlockedCheck({
    baseUrl: normalizedBaseUrl,
    checkDef: queryStringBlocked,
    timeoutMs: reqTimeoutMs,
    fetchImpl,
  });

  const checks = [currentOutcome.result, releaseOutcome, packOutcome, queryBlockedOutcome];
  const allOriginOk = checks.every((entry) => entry.originOk);
  const cacheChecks = checks.filter((entry) => entry.edgeCacheHit !== null);
  const allEdgeHit = cacheChecks.length > 0 && cacheChecks.every((entry) => entry.edgeCacheHit === true);
  const ok = checks.every((entry) => entry.ok);

  return {
    schemaVersion: 1,
    artifactKind: "datapack-cdn-cache-smoke-report",
    checkedAt: now(),
    baseUrl: normalizedBaseUrl,
    mode: requireEdgeHit ? "strict" : "observe",
    requireEdgeHit,
    releaseSequence: Number.isInteger(releaseSequence) ? releaseSequence : null,
    status: ok ? "PASS" : "FAIL",
    allOriginOk,
    allEdgeHit,
    checks,
  };
}

function sanitizeMarkdownCell(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|").trim();
}

export function renderDatapackCdnCacheSummaryMarkdown(report) {
  const lines = [
    `### Datapack CDN Cache Smoke (${report.status}, mode=${report.mode})`,
    "",
    `- Base URL: \`${report.baseUrl}\``,
    `- Checked At: \`${report.checkedAt}\``,
    `- Origin Contract: **${report.allOriginOk ? "PASS" : "FAIL"}**`,
    `- Edge Cache HIT: **${report.allEdgeHit ? "PASS" : "FAIL"}**`,
    "",
    "| Check | Method & Path | Observed CF-Cache-Status | Diagnosis | Result |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const check of report.checks) {
    const statuses = check.observedCacheStatuses.length > 0
      ? check.observedCacheStatuses.map((s) => s ?? "MISSING").join(" -> ")
      : "N/A";
    lines.push(
      `| ${sanitizeMarkdownCell(check.titleKo)} | \`${check.method} ${sanitizeMarkdownCell(check.path ?? "")}\` | \`${sanitizeMarkdownCell(statuses)}\` | \`${sanitizeMarkdownCell(check.diagnosis)}\` | ${check.ok ? "PASS" : "FAIL"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function parseIntArg(flag, raw) {
  if (!/^\d+$/.test(raw ?? "")) {
    throw new Error(`E_CDN_PROBE_INVALID_ARG: ${flag} must be a non-negative integer`);
  }
  return Number.parseInt(raw, 10);
}

function parseStringArg(flag, raw) {
  if (typeof raw !== "string" || raw.trim() === "" || raw.startsWith("--")) {
    throw new Error(`E_CDN_PROBE_INVALID_ARG: ${flag} requires a value`);
  }
  return raw;
}

export function parseCliArgs(argv) {
  const options = {
    contractPath: DEFAULT_CONTRACT_PATH,
    baseUrl: undefined,
    allowLoopbackHttp: false,
    repeatRequests: undefined,
    repeatDelayMs: undefined,
    timeoutMs: undefined,
    requireEdgeHit: true,
    outputPath: null,
    summaryPath: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--contract":
        options.contractPath = parseStringArg("--contract", argv[++i]);
        break;
      case "--base-url":
        options.baseUrl = parseStringArg("--base-url", argv[++i]);
        break;
      case "--repeat":
        options.repeatRequests = parseIntArg("--repeat", argv[++i]);
        break;
      case "--repeat-delay-ms":
        options.repeatDelayMs = parseIntArg("--repeat-delay-ms", argv[++i]);
        break;
      case "--timeout-ms":
        options.timeoutMs = parseIntArg("--timeout-ms", argv[++i]);
        break;
      case "--output":
        options.outputPath = parseStringArg("--output", argv[++i]);
        break;
      case "--summary":
        options.summaryPath = parseStringArg("--summary", argv[++i]);
        break;
      case "--observe-only":
        options.requireEdgeHit = false;
        break;
      case "--require-edge-hit":
        options.requireEdgeHit = true;
        break;
      case "--allow-loopback-http":
        options.allowLoopbackHttp = true;
        break;
      default:
        throw new Error(`E_CDN_PROBE_INVALID_ARG: unknown argument: ${arg}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const report = await runDatapackCdnCacheSmoke(options);
  const summary = renderDatapackCdnCacheSummaryMarkdown(report);

  if (options.outputPath) {
    mkdirSync(path.dirname(path.resolve(options.outputPath)), { recursive: true });
    writeFileSync(options.outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }
  if (options.summaryPath) {
    mkdirSync(path.dirname(path.resolve(options.summaryPath)), { recursive: true });
    writeFileSync(options.summaryPath, summary, { encoding: "utf8", flag: "a" });
  }

  process.stdout.write(`${JSON.stringify(report)}\n`);
  if (report.status !== "PASS") {
    const failures = report.checks
      .filter((entry) => !entry.ok)
      .map((entry) => `${entry.id}: ${entry.errors.join("; ")}`);
    process.stderr.write(`datapack-cdn-cache-smoke failed: ${failures.join(" | ")}\n`);
    process.exitCode = 1;
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
