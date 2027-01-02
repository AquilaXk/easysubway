#!/usr/bin/env node
/**
 * Soft-Stale 진입 및 HTTP 503 비율 관측 지표 계약 검증·평가 모듈.
 *
 * 기존 Prometheus + Alloy textfile + Spring Micrometer 관측 구조만 사용하며
 * 새 외부 서비스를 도입하지 않는다.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { validateSchema } from "../ci/lib/json-schema-lite.mjs";

export const DEFAULT_CONTRACT_PATH = "contracts/release/soft-stale-observability-metrics.json";
export const DEFAULT_SCHEMA_PATH = "contracts/release/soft-stale-observability-metrics.schema.json";
const MAX_CONTRACT_BYTES = 1024 * 1024; // 1 MiB fail-closed cap
const ALLOWED_SCRAPE_JOBS = new Set(["backend_app_metrics", "source_freshness_metrics"]);

export class SoftStaleObservabilityError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "SoftStaleObservabilityError";
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail) {
  throw new SoftStaleObservabilityError(code, detail);
}

function readJsonBounded(filePath, label) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    fail("E_OBS_METRIC_INVALID_INPUT", `${label} path must be non-empty`);
  }
  if (!existsSync(filePath)) {
    fail("E_OBS_METRIC_IO", `${label} missing: ${filePath}`);
  }
  const stat = statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_CONTRACT_BYTES) {
    fail("E_OBS_METRIC_LIMIT", `${label} invalid file or size out of bounds: ${filePath}`);
  }
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (error) {
    fail("E_OBS_METRIC_INVALID_INPUT", `${label} is not valid JSON: ${error.message}`);
  }
}

function roundRatio(numerator, denominator) {
  if (denominator === 0) return 0;
  return Math.round((numerator / denominator) * 1_000_000) / 1_000_000;
}

export function loadAndValidateSoftStaleObservabilityContract({
  contractPath = DEFAULT_CONTRACT_PATH,
  schemaPath = DEFAULT_SCHEMA_PATH,
} = {}) {
  const schema = readJsonBounded(path.resolve(schemaPath), "schema");
  const contract = readJsonBounded(path.resolve(contractPath), "contract");
  const schemaResult = validateSchema(schema, contract);
  if (!schemaResult.ok) {
    fail("E_OBS_METRIC_SCHEMA_INVALID", schemaResult.errors.join("; "));
  }
  if (!Array.isArray(contract.externalServicesAdded) || contract.externalServicesAdded.length !== 0) {
    fail("E_OBS_METRIC_EXTERNAL_SERVICE_FORBIDDEN", "externalServicesAdded must be empty");
  }
  const seenIds = new Set();
  for (const metric of contract.metrics) {
    if (seenIds.has(metric.id)) {
      fail("E_OBS_METRIC_DUPLICATE_ID", `duplicate metric id: ${metric.id}`);
    }
    seenIds.add(metric.id);
    if (!ALLOWED_SCRAPE_JOBS.has(metric.scrapeJob)) {
      fail("E_OBS_METRIC_UNKNOWN_JOB", `unsupported scrapeJob: ${metric.scrapeJob}`);
    }
  }
  if (contract.thresholds.http503RatioWarning > contract.thresholds.http503RatioCritical) {
    fail("E_OBS_METRIC_THRESHOLD_ORDER", "http503RatioWarning must be <= http503RatioCritical");
  }
  if (contract.thresholds.failClosedRatioWarning > contract.thresholds.failClosedRatioCritical) {
    fail("E_OBS_METRIC_THRESHOLD_ORDER", "failClosedRatioWarning must be <= failClosedRatioCritical");
  }
  return contract;
}

function assertNonNegativeInt(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail("E_OBS_METRIC_INVALID_INPUT", `${label} must be a non-negative integer`);
  }
}

function assertFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail("E_OBS_METRIC_INVALID_INPUT", `${label} must be a finite number`);
  }
}

/**
 * 파이프라인 Soft TTL 및 서빙 신선도 표본을 평가해 Soft-Stale 진입 상태를 판정한다.
 */
export function evaluateSoftStaleEntry(sample, contract) {
  if (!sample || typeof sample !== "object") {
    fail("E_OBS_METRIC_INVALID_INPUT", "sample must be an object");
  }
  if (!contract?.thresholds) {
    fail("E_OBS_METRIC_INVALID_INPUT", "contract thresholds are required");
  }
  const {
    totalSources,
    softExpiredSources,
    hardExpiredSources,
    timetableRemainingSeconds,
    elevatorFeedSecondsSinceSuccess,
  } = sample;

  assertNonNegativeInt(totalSources, "totalSources");
  assertNonNegativeInt(softExpiredSources, "softExpiredSources");
  assertNonNegativeInt(hardExpiredSources, "hardExpiredSources");
  if (totalSources === 0 || softExpiredSources + hardExpiredSources > totalSources) {
    fail("E_OBS_METRIC_INVALID_INPUT", "source counts are inconsistent");
  }
  assertFiniteNumber(timetableRemainingSeconds, "timetableRemainingSeconds");
  assertFiniteNumber(elevatorFeedSecondsSinceSuccess, "elevatorFeedSecondsSinceSuccess");
  if (elevatorFeedSecondsSinceSuccess < 0) {
    fail("E_OBS_METRIC_INVALID_INPUT", "elevatorFeedSecondsSinceSuccess must be >= 0");
  }

  const t = contract.thresholds;
  const pipelineSoftExpiredRatio = roundRatio(softExpiredSources, totalSources);
  const pipelineHardExpiredRatio = roundRatio(hardExpiredSources, totalSources);
  const timetableInSoftStaleWindow = timetableRemainingSeconds <= t.timetableSoftStaleRemainingSeconds;
  const timetableCritical = timetableRemainingSeconds <= t.timetableCriticalRemainingSeconds;
  const elevatorFeedStale = elevatorFeedSecondsSinceSuccess > t.elevatorFeedStaleSeconds;

  const triggers = [];
  let status = "OK";
  if (hardExpiredSources >= t.pipelineHardExpiredCountCritical) {
    triggers.push("PIPELINE_HARD_EXPIRED");
    status = "CRITICAL";
  }
  if (timetableCritical) {
    triggers.push("TIMETABLE_CRITICAL_WINDOW");
    status = "CRITICAL";
  }
  if (pipelineSoftExpiredRatio >= t.pipelineSoftExpiredRatioWarning) {
    triggers.push("PIPELINE_SOFT_EXPIRED_RATIO");
    if (status === "OK") status = "WARNING";
  }
  if (timetableInSoftStaleWindow && !timetableCritical) {
    triggers.push("TIMETABLE_SOFT_STALE_WINDOW");
    if (status === "OK") status = "WARNING";
  }
  if (elevatorFeedStale) {
    triggers.push("ELEVATOR_FEED_STALE");
    if (status === "OK") status = "WARNING";
  }

  return {
    status,
    triggers,
    pipelineSoftExpiredRatio,
    pipelineHardExpiredRatio,
    timetableInSoftStaleWindow,
    timetableCritical,
    elevatorFeedStale,
  };
}

/**
 * Journey API 창의 HTTP 503 비율과 Fail-Closed 비율을 평가한다.
 * 최소 트래픽 가드 미만이면 오경보를 막기 위해 INSUFFICIENT_TRAFFIC으로 분류하며,
 * 고장 확정(422) 비율을 503(정보없음/신선도 만료) 비율과 분리해 반환한다.
 */
export function evaluateHttp503Ratio(sample, contract) {
  if (!sample || typeof sample !== "object") {
    fail("E_OBS_METRIC_INVALID_INPUT", "sample must be an object");
  }
  if (!contract?.thresholds || !contract?.minimumTrafficGuard) {
    fail("E_OBS_METRIC_INVALID_INPUT", "contract thresholds and minimumTrafficGuard are required");
  }
  const {
    windowSeconds,
    totalRequests,
    http503Requests,
    failClosedRequests,
    confirmedOutage422Requests = 0,
  } = sample;

  assertNonNegativeInt(windowSeconds, "windowSeconds");
  assertNonNegativeInt(totalRequests, "totalRequests");
  assertNonNegativeInt(http503Requests, "http503Requests");
  assertNonNegativeInt(failClosedRequests, "failClosedRequests");
  assertNonNegativeInt(confirmedOutage422Requests, "confirmedOutage422Requests");

  if (windowSeconds <= 0) {
    fail("E_OBS_METRIC_INVALID_INPUT", "windowSeconds must be > 0");
  }
  if (
    http503Requests > totalRequests
    || failClosedRequests > totalRequests
    || confirmedOutage422Requests > totalRequests
  ) {
    fail("E_OBS_METRIC_INVALID_INPUT", "outcome request counts cannot exceed totalRequests");
  }

  const http503Ratio = roundRatio(http503Requests, totalRequests);
  const failClosedRatio = roundRatio(failClosedRequests, totalRequests);
  const confirmedOutage422Ratio = roundRatio(confirmedOutage422Requests, totalRequests);
  const requestsPerMinute = Math.round(((totalRequests / windowSeconds) * 60) * 1_000) / 1_000;

  const guard = contract.minimumTrafficGuard;
  if (totalRequests < guard.minRequestsInWindow || requestsPerMinute < guard.minRatePerMinute) {
    return {
      status: "INSUFFICIENT_TRAFFIC",
      alertFiring: false,
      requestsPerMinute,
      http503Ratio,
      failClosedRatio,
      confirmedOutage422Ratio,
    };
  }

  const t = contract.thresholds;
  let status = "OK";
  if (http503Ratio >= t.http503RatioCritical || failClosedRatio >= t.failClosedRatioCritical) {
    status = "CRITICAL";
  } else if (http503Ratio >= t.http503RatioWarning || failClosedRatio >= t.failClosedRatioWarning) {
    status = "WARNING";
  }

  return {
    status,
    alertFiring: status !== "OK",
    requestsPerMinute,
    http503Ratio,
    failClosedRatio,
    confirmedOutage422Ratio,
  };
}
