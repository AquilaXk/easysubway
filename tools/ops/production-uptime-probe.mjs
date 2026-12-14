#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isMainModule } from "../lib/is-main-module.mjs";

export const DEFAULT_PUBLIC_API_BASE_URL = "https://easysubway-api.aquilaxk.site";
export const READINESS_PATH = "/actuator/health/readiness";
export const EXPECTED_READINESS_CACHE_CONTROL = /^public,\s*max-age=1$/i;
export const BLOCKED_PATHS = Object.freeze([
  "/actuator/prometheus",
  "/actuator",
  "/internal/probe",
]);

// 안전 제약: 헬스·404 응답은 수백 바이트 이내이므로 비정상 대용량 응답으로 인한 메모리 소진을 막는다.
export const MAX_PROBE_BODY_BYTES = 64 * 1024;
// 휴리스틱 기본값: 라이브 프로브 타임아웃 및 재시도 상한.
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_RETRIES = 3;
export const DEFAULT_RETRY_DELAY_MS = 2_000;
const MAX_RETRIES = 30;
const MAX_TIMEOUT_MS = 60_000;
const MAX_RETRY_DELAY_MS = 30_000;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

export function validateBaseUrl(rawUrl, { allowLoopbackHttp = false } = {}) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    throw new Error("E_PROBE_INVALID_URL: --base-url must be a non-empty URL");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`E_PROBE_INVALID_URL: malformed URL: ${rawUrl}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("E_PROBE_INVALID_URL: URL must not include userinfo credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new Error("E_PROBE_INVALID_URL: base URL must not include query or fragment");
  }
  if (parsed.protocol === "https:") {
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  }
  if (allowLoopbackHttp && parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) {
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  }
  throw new Error(
    `E_PROBE_INVALID_URL: only https base URLs are permitted (got ${parsed.protocol}//${parsed.hostname})`,
  );
}

async function readBoundedText(response, maxBytes = MAX_PROBE_BODY_BYTES) {
  if (!response.body) {
    return "";
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`E_PROBE_BODY_TOO_LARGE: response exceeded ${maxBytes} bytes`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timeout after ${timeoutMs}ms`)), timeoutMs);
  const startedAt = Date.now();
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        accept: "application/json, text/plain;q=0.5",
        "user-agent": "easysubway-production-uptime-probe/1.0",
      },
    });
    const body = await readBoundedText(response);
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control") ?? "",
      body,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeReadiness({
  baseUrl,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  const url = `${baseUrl}${READINESS_PATH}`;
  let lastError = "no attempts executed";
  let lastHttpStatus = 0;
  let lastCacheControl = "";
  let lastLatencyMs = 0;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      lastHttpStatus = res.status;
      lastCacheControl = res.cacheControl.trim();
      lastLatencyMs = res.latencyMs;

      if (res.status !== 200) {
        lastError = `expected HTTP 200, got ${res.status}`;
      } else if (!EXPECTED_READINESS_CACHE_CONTROL.test(lastCacheControl)) {
        lastError = `expected Cache-Control 'public, max-age=1', got '${lastCacheControl}'`;
      } else {
        let parsed;
        try {
          parsed = JSON.parse(res.body);
        } catch {
          lastError = "readiness response body is not valid JSON";
          parsed = null;
        }
        if (parsed && typeof parsed === "object" && parsed.status === "UP") {
          return {
            path: READINESS_PATH,
            ok: true,
            httpStatus: res.status,
            cacheControl: lastCacheControl,
            latencyMs: res.latencyMs,
            attempts: attempt,
            error: null,
          };
        }
        if (parsed !== null) {
          lastError = `expected readiness status 'UP', got '${String(parsed?.status ?? "")}'`;
        }
      }
    } catch (error) {
      lastHttpStatus = 0;
      lastError = error instanceof Error ? error.message : String(error);
    }

    if (attempt < retries && retryDelayMs > 0) {
      await sleepImpl(retryDelayMs);
    }
  }

  return {
    path: READINESS_PATH,
    ok: false,
    httpStatus: lastHttpStatus,
    cacheControl: lastCacheControl,
    latencyMs: lastLatencyMs,
    attempts: retries,
    error: lastError,
  };
}

export async function probeBlockedPath({
  baseUrl,
  targetPath,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  sleepImpl = sleep,
}) {
  const url = `${baseUrl}${targetPath}`;
  let lastError = "no attempts executed";
  let lastHttpStatus = 0;
  let lastLatencyMs = 0;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
      lastHttpStatus = res.status;
      lastLatencyMs = res.latencyMs;
      if (res.status === 404) {
        return {
          path: targetPath,
          ok: true,
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          attempts: attempt,
          error: null,
        };
      }
      lastError = `blocked path returned HTTP ${res.status} (expected 404)`;
      // 5xx 게이트웨이 일시 오류만 재시도한다. 2xx·3xx·4xx(404 제외)는 즉시 노출/오설정으로 판정해 재시도 은폐를 막는다.
      if (res.status < 500 || res.status >= 600) {
        return {
          path: targetPath,
          ok: false,
          httpStatus: lastHttpStatus,
          latencyMs: lastLatencyMs,
          attempts: attempt,
          error: lastError,
        };
      }
    } catch (error) {
      lastHttpStatus = 0;
      lastError = error instanceof Error ? error.message : String(error);
    }

    if (attempt < retries && retryDelayMs > 0) {
      await sleepImpl(retryDelayMs);
    }
  }

  return {
    path: targetPath,
    ok: false,
    httpStatus: lastHttpStatus,
    latencyMs: lastLatencyMs,
    attempts: retries,
    error: lastError,
  };
}

export async function runProductionUptimeProbe({
  baseUrl = DEFAULT_PUBLIC_API_BASE_URL,
  allowLoopbackHttp = false,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch,
  sleepImpl = sleep,
  now = () => new Date().toISOString(),
} = {}) {
  const normalizedBaseUrl = validateBaseUrl(baseUrl, { allowLoopbackHttp });
  if (!Number.isInteger(retries) || retries < 1 || retries > MAX_RETRIES) {
    throw new Error(`E_PROBE_INVALID_ARG: retries must be an integer between 1 and ${MAX_RETRIES}`);
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`E_PROBE_INVALID_ARG: timeout-ms must be an integer between 100 and ${MAX_TIMEOUT_MS}`);
  }
  if (!Number.isInteger(retryDelayMs) || retryDelayMs < 0 || retryDelayMs > MAX_RETRY_DELAY_MS) {
    throw new Error(`E_PROBE_INVALID_ARG: retry-delay-ms must be an integer between 0 and ${MAX_RETRY_DELAY_MS}`);
  }

  const readiness = await probeReadiness({
    baseUrl: normalizedBaseUrl,
    retries,
    retryDelayMs,
    timeoutMs,
    fetchImpl,
    sleepImpl,
  });

  const blockedChecks = [];
  for (const targetPath of BLOCKED_PATHS) {
    blockedChecks.push(
      await probeBlockedPath({
        baseUrl: normalizedBaseUrl,
        targetPath,
        retries,
        retryDelayMs,
        timeoutMs,
        fetchImpl,
        sleepImpl,
      }),
    );
  }

  const ok = readiness.ok && blockedChecks.every((entry) => entry.ok);
  return {
    schemaVersion: 1,
    artifactKind: "production-uptime-probe-report",
    checkedAt: now(),
    baseUrl: normalizedBaseUrl,
    status: ok ? "PASS" : "FAIL",
    readiness,
    blockedChecks,
  };
}

function sanitizeMarkdownCell(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|").trim();
}

export function renderProbeSummaryMarkdown(report) {
  const readinessErr = report.readiness.error ? ` (${sanitizeMarkdownCell(report.readiness.error)})` : "";
  const lines = [
    `### Production Uptime Probe (${report.status})`,
    "",
    `- Base URL: \`${report.baseUrl}\``,
    `- Checked At: \`${report.checkedAt}\``,
    "",
    "| Check | Expected | Observed | Latency (ms) | Attempts | Result |",
    "| --- | --- | --- | ---: | ---: | --- |",
    `| \`${report.readiness.path}\` | HTTP 200, \`status=UP\`, \`public, max-age=1\` | HTTP ${report.readiness.httpStatus}${readinessErr} | ${report.readiness.latencyMs} | ${report.readiness.attempts} | ${report.readiness.ok ? "PASS" : "FAIL"} |`,
  ];
  for (const check of report.blockedChecks) {
    const checkErr = check.error ? ` (${sanitizeMarkdownCell(check.error)})` : "";
    lines.push(
      `| \`${check.path}\` | HTTP 404 | HTTP ${check.httpStatus}${checkErr} | ${check.latencyMs} | ${check.attempts} | ${check.ok ? "PASS" : "FAIL"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function parseIntArg(flag, raw) {
  if (!/^\d+$/.test(raw ?? "")) {
    throw new Error(`E_PROBE_INVALID_ARG: ${flag} must be a non-negative integer`);
  }
  return Number.parseInt(raw, 10);
}

function parseStringArg(flag, raw) {
  if (typeof raw !== "string" || raw.trim() === "" || raw.startsWith("--")) {
    throw new Error(`E_PROBE_INVALID_ARG: ${flag} requires a value`);
  }
  return raw;
}

export function parseCliArgs(argv) {
  const options = {
    baseUrl: DEFAULT_PUBLIC_API_BASE_URL,
    allowLoopbackHttp: false,
    retries: DEFAULT_RETRIES,
    retryDelayMs: DEFAULT_RETRY_DELAY_MS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    outputPath: null,
    summaryPath: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--base-url":
        options.baseUrl = parseStringArg("--base-url", argv[++i]);
        break;
      case "--retries":
        options.retries = parseIntArg("--retries", argv[++i]);
        break;
      case "--retry-delay-ms":
        options.retryDelayMs = parseIntArg("--retry-delay-ms", argv[++i]);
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
      case "--allow-loopback-http":
        options.allowLoopbackHttp = true;
        break;
      default:
        throw new Error(`E_PROBE_INVALID_ARG: unknown argument: ${arg}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const report = await runProductionUptimeProbe(options);
  const summary = renderProbeSummaryMarkdown(report);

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
    const failures = [
      ...(report.readiness.ok ? [] : [`${report.readiness.path}: ${report.readiness.error}`]),
      ...report.blockedChecks.filter((entry) => !entry.ok).map((entry) => `${entry.path}: ${entry.error}`),
    ];
    process.stderr.write(`production-uptime-probe failed: ${failures.join("; ")}\n`);
    process.exitCode = 1;
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
