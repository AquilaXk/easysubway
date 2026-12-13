#!/usr/bin/env node
// #2138 전국 coverage 재크롤 파이프라인 — search plan 생성기 + 공공기관 API 실조회 collector.
//
// 두 단계로 쓴다.
//   1) plan 생성(오프라인): --targets/--fixture/--source-candidates/--inventory → plan.json
//      --inventory의 admission을 반영해 이미 입고된 requirement를 재크롤 대상에서 뺀다.
//   2) 재크롤(live): --plan/--output → resolutions.json
//      DATA_GO_KR_SERVICE_KEY가 필요하며 자격증명은 `node --env-file=<.env> <이 스크립트>`로만 주입한다.
//
// 재발행 절차(언제 live probe가 필요한가):
//   - inventory admission만 늘어난 PR은 두 아티팩트를 재발행하지 않아도 된다. 계획이 미admission
//     requirement를 전부 덮고 있으면 되고(nationwide-public-api-coverage-evidence.test.mjs가 포함 관계로
//     검증), 계획에 남은 admitted entry는 다음 정기 재생성에서 정리된다.
//   - 계획을 재생성하면 resolutions의 searchPlanSha256이 어긋나 게이트(report-coverage-gaps.mjs)가
//     throw하므로, 계획과 resolutions는 반드시 같은 커밋에서 함께 재발행한다(= live 재크롤 필요).
//   - 재발행 시 파일명 날짜를 올리고 datapack-release.yml 참조 경로, release gate refreshBinding
//     SHA-256 pin, tally ledger(build-nationwide-coverage-tally.mjs)를 같은 커밋에서 갱신한다.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { scanXmlStructure } from "./lib/source-candidate-evidence-collector.mjs";
import { buildAttemptRecord, emitAttemptRecord } from "./lib/source-fetch-telemetry.mjs";
import { readResponseTextWithLimit } from "./lib/bounded-zlib.mjs";
import { extractXmlScalar } from "./lib/xml-decode.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  evaluateCoverageReauditCallAllowance,
  formatProviderBudgetBlockReason,
  parseProviderCallBudgetPolicy,
  parseProviderCallLedger,
} from "../ci/provider-call-budget.mjs";
import {
  BUILTIN_KNOWN_PROVIDER_CANDIDATES,
  alphabeticalCompare,
  buildNationwidePublicApiSearchPlan as buildSearchPlanWithCredential,
  requiredString,
  validatePlan as validateSearchPlan,
} from "./lib/nationwide-public-api-plan.mjs";

export { BUILTIN_KNOWN_PROVIDER_CANDIDATES };

const DATA_GO_CREDENTIAL_ENV = "DATA_GO_KR_SERVICE_KEY";
const CREDENTIAL_ENVS = new Set([DATA_GO_CREDENTIAL_ENV, "KRIC_SERVICE_KEY", "SEOUL_OPENAPI_KEY"]);

export const COVERAGE_REAUDIT_DEFAULT_OPERATION_ID = "data-go-search-searchData";
export const DEFAULT_PARTIAL_REAUDIT_LINE_IDS = Object.freeze([
  "line-e4cce88f0d7f",
  "line-0ffaa95b1b5d",
  "line-5b8d9b05e7e6",
  "line-e2938a4cc492",
]);

export function buildNationwidePublicApiSearchPlan({
  targets,
  fixture,
  sourceCandidates,
  inventory,
} = {}) {
  return buildSearchPlanWithCredential({
    targets,
    fixture,
    sourceCandidates,
    inventory,
    credentialEnv: DATA_GO_CREDENTIAL_ENV,
  });
}

function validatePlan(plan) {
  validateSearchPlan(plan, CREDENTIAL_ENVS);
}

export async function collectNationwidePublicApiCoverage({
  searchPlan,
  credentials = process.env,
  fetchImpl = fetch,
  now = new Date(),
} = {}) {
  const normalizedCredentials = planReferencesDataGoCredential(searchPlan)
    ? {
      ...(credentials ?? {}),
      DATA_GO_KR_SERVICE_KEY: normalizeDataGoKrServiceKey(
        requiredString(credentials?.DATA_GO_KR_SERVICE_KEY, "DATA_GO_KR_SERVICE_KEY"),
      ),
    }
    : credentials;
  validatePlan(searchPlan);
  const entries = [];
  const unresolved = [];
  const requestCache = new Map();
  for (const target of searchPlan.entries) {
    const results = [];
    let unresolvedResult = null;
    for (const query of target.queries) {
      const result = await runQuery(query, normalizedCredentials, fetchImpl, requestCache);
      if (result.reasonCode) {
        unresolvedResult = result;
        break;
      }
      results.push(result.evidence);
      if (result.evidence.matchCount > 0) {
        unresolvedResult = {
          reasonCode: query.coverageScope === "OPERATOR_DISCOVERY"
            ? "PUBLIC_API_CANDIDATE_REQUIRES_LINE_VALIDATION"
            : "PUBLIC_API_DATA_AVAILABLE",
          matchCount: result.evidence.matchCount,
          ...(result.evidence.capturedRows ? { matches: result.evidence.capturedRows } : {}),
        };
        break;
      }
    }
    if (unresolvedResult) {
      unresolved.push({
        regionId: target.regionId,
        operatorId: target.operatorId,
        lineId: target.lineId,
        sourceDomain: target.sourceDomain,
        ...unresolvedResult,
      });
      continue;
    }
    if (target.knownProviderCandidateIds?.length > 0) {
      unresolved.push({
        regionId: target.regionId,
        operatorId: target.operatorId,
        lineId: target.lineId,
        sourceDomain: target.sourceDomain,
        reasonCode: "KNOWN_PROVIDER_REQUIRES_LINE_VALIDATION",
        providerCandidateIds: target.knownProviderCandidateIds,
      });
      continue;
    }
    const checkedAt = now.toISOString();
    const nextReviewAt = new Date(now);
    nextReviewAt.setUTCDate(nextReviewAt.getUTCDate() + 90);
    entries.push({
      regionId: target.regionId,
      operatorId: target.operatorId,
      lineId: target.lineId,
      sourceDomain: target.sourceDomain,
      state: "EXPLICITLY_UNSUPPORTED_WITH_EVIDENCE",
      reasonCode: "PUBLIC_API_NO_DATA",
      userMessageKo: target.userMessageKo,
      fallback: target.fallback,
      checkedAt,
      reviewedAt: checkedAt,
      reviewerRole: "AUTOMATED_PUBLIC_API_AUDIT",
      nextReviewAt: nextReviewAt.toISOString(),
      requiredProviderIds: [...new Set(target.queries.map(({ providerId }) => providerId))].sort(alphabeticalCompare),
      publicApiQueries: results,
      evidenceHash: sha256(JSON.stringify(results)),
    });
  }
  return {
    schemaVersion: 1,
    artifactKind: "nationwide-coverage-resolutions",
    targetVersion: searchPlan.targetVersion,
    searchPlanSha256: sha256(JSON.stringify(searchPlan)),
    generatedAt: now.toISOString(),
    auditScope: {
      mode: "FULL_SEARCH_PLAN",
      auditedEntryCount: searchPlan.entries.length,
      totalSearchPlanEntryCount: searchPlan.entries.length,
    },
    entries,
    unresolved,
  };
}

export function mergePartialCoverageReaudit({
  baseResolutions,
  subsetResolutions,
  totalSearchPlanEntryCount = (baseResolutions?.entries?.length ?? 0) + (baseResolutions?.unresolved?.length ?? 0),
  now = new Date(),
}) {
  if (!baseResolutions || typeof baseResolutions !== "object" || !Array.isArray(baseResolutions.entries) || !Array.isArray(baseResolutions.unresolved)) {
    throw new Error("baseResolutions is invalid");
  }
  if (!subsetResolutions || typeof subsetResolutions !== "object" || !Array.isArray(subsetResolutions.entries) || !Array.isArray(subsetResolutions.unresolved)) {
    throw new Error("subsetResolutions is invalid");
  }
  const keyOf = (entry) => `${entry.regionId}:${entry.operatorId}:${entry.lineId}:${entry.sourceDomain}`;
  const subsetKeys = new Set([
    ...subsetResolutions.entries.map(keyOf),
    ...subsetResolutions.unresolved.map(keyOf),
  ]);
  const fullCrawlGeneratedAt = baseResolutions.auditScope?.fullCrawlGeneratedAt ?? baseResolutions.generatedAt;
  const entriesByKey = new Map(baseResolutions.entries.filter((entry) => !subsetKeys.has(keyOf(entry))).map((entry) => [keyOf(entry), entry]));
  for (const entry of subsetResolutions.entries) entriesByKey.set(keyOf(entry), entry);
  const unresolvedByKey = new Map(baseResolutions.unresolved.filter((entry) => !subsetKeys.has(keyOf(entry))).map((entry) => [keyOf(entry), entry]));
  for (const entry of subsetResolutions.unresolved) unresolvedByKey.set(keyOf(entry), entry);
  return {
    schemaVersion: 1,
    artifactKind: "nationwide-coverage-resolutions",
    targetVersion: baseResolutions.targetVersion,
    searchPlanSha256: baseResolutions.searchPlanSha256,
    generatedAt: fullCrawlGeneratedAt,
    auditScope: {
      mode: "PARTIAL_REAUDIT",
      fullCrawlGeneratedAt,
      reauditedAt: now.toISOString(),
      auditedEntryCount: subsetResolutions.entries.length + subsetResolutions.unresolved.length,
      totalSearchPlanEntryCount,
    },
    entries: [...entriesByKey.values()],
    unresolved: [...unresolvedByKey.values()],
  };
}

function normalizeReauditTokens(value, label) {
  if (value === undefined || value === null || value === "") return [];
  const rawList = typeof value === "string" ? value.split(",") : value;
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error(`COVERAGE_REAUDIT_INPUT_INVALID: ${label} must be a non-empty list`);
  }
  const normalized = rawList.map((item) => (typeof item === "string" ? item.trim() : ""));
  if (normalized.some((item) => item === "")) {
    throw new Error(`COVERAGE_REAUDIT_INPUT_INVALID: ${label} contains an empty token`);
  }
  return [...new Set(normalized)];
}

function queryRequestKey(query) {
  return JSON.stringify({
    endpoint: query.endpoint,
    method: query.method ?? "GET",
    format: query.format,
    credentialEnv: query.credentialEnv,
    credentialPlacement: query.credentialPlacement ?? "query",
    query: query.query,
  });
}

function queryOperationId(query) {
  return `${query.providerId}-${query.operation}`;
}

export function selectCoverageReauditSearchPlan(searchPlan, {
  scope = "PARTIAL",
  lineIds,
  sourceDomains,
  baseResolutions,
} = {}) {
  validatePlan(searchPlan);
  if (scope === "FULL") {
    return { ...searchPlan, entries: [...searchPlan.entries] };
  }
  if (scope !== "PARTIAL") {
    throw new Error(`COVERAGE_REAUDIT_SCOPE_INVALID: scope must be PARTIAL or FULL (received ${String(scope)})`);
  }
  const requestedLineIds = normalizeReauditTokens(lineIds, "lineIds");
  const requestedDomains = normalizeReauditTokens(sourceDomains, "sourceDomains");
  const entryKey = (entry) => `${entry.regionId}:${entry.operatorId}:${entry.lineId}:${entry.sourceDomain}`;
  const planLineIds = new Set(searchPlan.entries.map(({ lineId }) => lineId));

  let effectiveLineIds;
  let unsupportedKeys = null;
  if (baseResolutions !== undefined && baseResolutions !== null) {
    if (typeof baseResolutions !== "object" || !Array.isArray(baseResolutions.entries) || baseResolutions.entries.length === 0) {
      throw new Error("COVERAGE_REAUDIT_INPUT_INVALID: baseResolutions.entries must be a non-empty array");
    }
    unsupportedKeys = new Set(baseResolutions.entries.map(entryKey));
    const baseLineIds = [...new Set(baseResolutions.entries.map(({ lineId }) => lineId))];
    effectiveLineIds = requestedLineIds.length > 0 ? requestedLineIds : baseLineIds;
  } else {
    effectiveLineIds = requestedLineIds.length > 0 ? requestedLineIds : [...DEFAULT_PARTIAL_REAUDIT_LINE_IDS];
  }

  for (const lineId of effectiveLineIds) {
    if (!planLineIds.has(lineId)) {
      throw new Error(`COVERAGE_REAUDIT_LINE_NOT_FOUND: ${lineId}`);
    }
  }
  const lineIdSet = new Set(effectiveLineIds);
  const domainSet = requestedDomains.length > 0 ? new Set(requestedDomains) : null;
  const selectedEntries = searchPlan.entries.filter((entry) => {
    if (!lineIdSet.has(entry.lineId)) return false;
    if (domainSet !== null) return domainSet.has(entry.sourceDomain);
    if (unsupportedKeys !== null) return unsupportedKeys.has(entryKey(entry));
    return true;
  });
  if (selectedEntries.length === 0) {
    throw new Error("COVERAGE_REAUDIT_EMPTY_SELECTION: no search plan entries matched the reaudit scope");
  }
  return {
    ...searchPlan,
    entries: selectedEntries,
  };
}

export function estimateCoverageReauditProviderCalls(firstArg = {}, secondArg = {}) {
  const options = Array.isArray(firstArg?.entries)
    ? { ...secondArg, searchPlan: firstArg }
    : firstArg;
  const {
    searchPlan,
    scope = "PARTIAL",
    lineIds,
    sourceDomains,
    baseResolutions,
  } = options ?? {};
  const selectedPlan = selectCoverageReauditSearchPlan(searchPlan, { scope, lineIds, sourceDomains, baseResolutions });
  const seenKeysByOperation = new Map();
  for (const entry of selectedPlan.entries) {
    for (const query of entry.queries) {
      const operationId = queryOperationId(query);
      let seen = seenKeysByOperation.get(operationId);
      if (!seen) {
        seen = new Set();
        seenKeysByOperation.set(operationId, seen);
      }
      seen.add(queryRequestKey(query));
    }
  }
  const expectedRequests = Object.fromEntries(
    [...seenKeysByOperation.entries()]
      .sort(([left], [right]) => alphabeticalCompare(left, right))
      .map(([operationId, keys]) => [operationId, keys.size]),
  );
  const totalExpectedCalls = Object.values(expectedRequests).reduce((sum, count) => sum + count, 0);
  return {
    scope,
    lineIds: [...new Set(selectedPlan.entries.map(({ lineId }) => lineId))],
    auditedEntryCount: selectedPlan.entries.length,
    totalSearchPlanEntryCount: searchPlan.entries.length,
    expectedRequests,
    totalExpectedCalls,
  };
}

export function evaluateCoverageReauditBudget({
  searchPlan,
  scope = "PARTIAL",
  lineIds,
  sourceDomains,
  baseResolutions,
  policy,
  ledger,
  allowSameDayBudgetRetry = false,
} = {}) {
  const estimate = estimateCoverageReauditProviderCalls({
    searchPlan,
    scope,
    lineIds,
    sourceDomains,
    baseResolutions,
  });
  const allowance = evaluateCoverageReauditCallAllowance({
    policy,
    ledger,
    expectedRequests: estimate.expectedRequests,
    allowSameDayBudgetRetry,
  });
  return {
    ...allowance,
    estimate,
  };
}

function planReferencesDataGoCredential(searchPlan) {
  return Array.isArray(searchPlan?.entries) && searchPlan.entries.some((entry) => (
    Array.isArray(entry?.queries) && entry.queries.some((query) => (
      query?.credentialEnv === "DATA_GO_KR_SERVICE_KEY"
    ))
  ));
}

export function summarizeUnresolvedDiagnostics(unresolved) {
  const counts = new Map();
  for (const entry of unresolved) {
    const reason = diagnosticToken(entry?.reasonCode, /^PUBLIC_API_[A-Z0-9_]{1,63}$/, "PUBLIC_API_UNKNOWN");
    let detail = "UNSPECIFIED";
    if (entry?.transportReason !== undefined) {
      detail = diagnosticToken(entry.transportReason, /^[A-Z][A-Z0-9_]{1,63}$/, "TRANSPORT_UNKNOWN");
    } else if (entry?.httpStatus !== undefined) {
      detail = Number.isInteger(entry.httpStatus) && entry.httpStatus >= 100 && entry.httpStatus <= 599
        ? `HTTP_${entry.httpStatus}` : "HTTP_UNKNOWN";
    } else if (entry?.providerResultCode !== undefined) {
      detail = `PROVIDER_${diagnosticToken(entry.providerResultCode, /^[A-Za-z0-9._-]{1,32}$/, "UNKNOWN")}`;
    }
    const key = `${reason}/${detail}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([left], [right]) => codepointCompare(left, right)).map(([key, count]) => `${key}=${count}`);
}

function diagnosticToken(value, pattern, fallback) {
  return typeof value === "string" && pattern.test(value) ? value : fallback;
}

async function runQuery(query, credentials, fetchImpl, requestCache) {
  const rawCredential = requiredString(credentials[query.credentialEnv], query.credentialEnv);
  const credential = query.credentialEnv === "DATA_GO_KR_SERVICE_KEY"
    ? normalizeDataGoKrServiceKey(rawCredential)
    : rawCredential;
  const url = new URL(query.endpoint);
  if (query.method !== "POST") {
    for (const [name, value] of Object.entries(query.query)) url.searchParams.set(name, String(value));
    url.searchParams.set("format", query.format);
  }
  if (query.credentialPlacement !== "header") url.searchParams.set(query.credentialParam, credential);
  const authorization = query.credentialPlacement === "header"
    ? { [query.credentialParam]: `Infuser ${credential}` }
    : {};
  const requestKey = queryRequestKey(query);
  const operationId = queryOperationId(query);
  let fetchedPromise = requestCache.get(requestKey);
  if (!fetchedPromise) {
    fetchedPromise = query.format === "json"
      ? fetchAllDataGoPages({ query, url, authorization, fetchImpl, operationId })
      : fetchPublicApiPage({
        url,
        request: {
          redirect: "error",
          headers: { accept: "application/xml,text/xml", ...authorization },
        },
        expectedContentTypes: new Set(["application/xml", "text/xml"]),
        fetchImpl,
        operationId,
      });
    requestCache.set(requestKey, fetchedPromise);
  }
  const fetched = await fetchedPromise;
  if (fetched.reasonCode) return fetched;
  const { raw, httpStatus, contentType } = fetched;
  const matchTermGroups = query.matchTermGroups ?? (query.matchAnyTerms ? [query.matchAnyTerms] : undefined);
  const parsed = query.format === "json"
    ? matchDataGoRows(fetched.rows, matchTermGroups)
    : parseXml(raw);
  if (parsed.reasonCode) return { ...parsed, httpStatus, contentType };
  return {
    evidence: {
      providerId: query.providerId,
      endpoint: query.endpoint,
      operation: query.operation,
      query: query.query,
      httpStatus,
      providerResultCode: "00",
      schemaStatus: "EXPECTED",
      matchCount: parsed.matchCount,
      responseSha256: sha256(raw),
      ...(fetched.pageCount ? { pageCount: fetched.pageCount } : {}),
      ...(query.matchAnyTerms ? { matchAnyTerms: query.matchAnyTerms } : {}),
      ...(query.matchTermGroups ? { matchTermGroups: query.matchTermGroups } : {}),
      ...(query.captureFields ? { captureFields: query.captureFields } : {}),
      ...(parsed.capturedRows ? { capturedRows: parsed.capturedRows } : {}),
      ...(query.captureFields ? { capturedRows: captureXmlRows(raw, query.captureFields) } : {}),
    },
  };
}

async function fetchAllDataGoPages({ query, url, authorization, fetchImpl, operationId }) {
  const firstOffset = Number(query.query.page ?? 0);
  const pageSize = Number(query.query.size ?? 10_000);
  if (firstOffset !== 0 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 10_000) {
    return { reasonCode: "PUBLIC_API_SCHEMA_MISMATCH" };
  }
  const raws = [];
  const rows = [];
  const pageDiagnostics = [];
  let totalCount = null;
  for (let pageOffset = 0; pageOffset < 100; pageOffset += 1) {
    const page = rows.length;
    const fetched = await fetchPublicApiPage({
      url,
      request: {
        method: "POST",
        redirect: "error",
        headers: { accept: "application/json", "content-type": "application/json", ...authorization },
        body: JSON.stringify({ ...query.query, page }),
      },
      expectedContentTypes: new Set(["application/json"]),
      fetchImpl,
      operationId,
    });
    if (fetched.reasonCode) return fetched;
    const parsed = parseDataGoSearchPage(fetched.raw);
    if (parsed.reasonCode) return { ...parsed, httpStatus: fetched.httpStatus, contentType: fetched.contentType };
    pageDiagnostics.push({
      page,
      totalCount: parsed.totalCount,
      dataCount: parsed.dataCount,
      returnedCount: parsed.rows.length,
      responseSha256: sha256(fetched.raw),
    });
    if (totalCount === null) totalCount = parsed.totalCount;
    if (parsed.totalCount !== totalCount || parsed.dataCount !== parsed.rows.length) {
      return { reasonCode: "PUBLIC_API_SEARCH_INCOMPLETE", totalCount, collectedCount: rows.length, pageDiagnostics };
    }
    raws.push(fetched.raw);
    rows.push(...parsed.rows);
    if (rows.length >= totalCount) {
      if (rows.length !== totalCount) {
        return { reasonCode: "PUBLIC_API_SEARCH_INCOMPLETE", totalCount, collectedCount: rows.length, pageDiagnostics };
      }
      return {
        raw: raws.join("\n"),
        rows,
        pageCount: raws.length,
        httpStatus: fetched.httpStatus,
        contentType: fetched.contentType,
      };
    }
    if (parsed.rows.length === 0) {
      return { reasonCode: "PUBLIC_API_SEARCH_INCOMPLETE", totalCount, collectedCount: rows.length, pageDiagnostics };
    }
  }
  return { reasonCode: "PUBLIC_API_SEARCH_INCOMPLETE", totalCount, collectedCount: rows.length, pageDiagnostics };
}

async function fetchPublicApiPage({ url, request, expectedContentTypes, fetchImpl, operationId = COVERAGE_REAUDIT_DEFAULT_OPERATION_ID }) {
  let response;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const startedAt = Date.now();
    try {
      response = await fetchImpl(url, { ...request, signal: AbortSignal.timeout(15_000) });
      emitAttemptRecord(buildAttemptRecord({
        sourceId: operationId,
        url,
        attempt: attempt + 1,
        response,
        durationMs: Date.now() - startedAt,
        nextDelayMs: null,
      }));
      break;
    } catch (error) {
      emitAttemptRecord(buildAttemptRecord({
        sourceId: operationId,
        url,
        attempt: attempt + 1,
        error,
        durationMs: Date.now() - startedAt,
        nextDelayMs: null,
      }));
      if (attempt === 1) {
        return { reasonCode: "PUBLIC_API_FETCH_FAILED", attempts: 2, transportReason: transportReason(error) };
      }
    }
  }
  if (!response.ok) return { reasonCode: "PUBLIC_API_HTTP_FAILURE", httpStatus: response.status };
  const contentType = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!expectedContentTypes.has(contentType)) {
    return { reasonCode: "PUBLIC_API_SCHEMA_MISMATCH", httpStatus: response.status, contentType: contentType ?? null };
  }
  return {
    raw: await readResponseTextWithLimit(response, { maxBytes: 16 * 1024 * 1024, label: "public API coverage" }),
    httpStatus: response.status,
    contentType,
  };
}

function transportReason(error) {
  const reason = error?.cause?.code ?? error?.code ?? error?.name;
  return typeof reason === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(reason.toUpperCase())
    ? reason.toUpperCase()
    : "UNKNOWN";
}

function captureXmlRows(raw, fields) {
  const items = [...raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0, 100);
  return items.map(([, item]) => Object.fromEntries(fields.flatMap((field) => {
    const value = extractXmlScalar(item, field, { maxLength: 512, stripControlChars: true });
    return value == null ? [] : [[field, value]];
  })));
}

function parseXml(raw) {
  const parsed = scanXmlStructure(raw);
  if (parsed.resultCode !== "00") {
    return {
      reasonCode: "PUBLIC_API_PROVIDER_FAILURE",
      providerResultCode: /^[A-Za-z0-9._-]{1,32}$/.test(parsed.resultCode ?? "") ? parsed.resultCode : null,
      matchCount: parsed.itemCount,
      xmlTags: parsed.tagSummary,
    };
  }
  const tags = new Set(parsed.tagSummary.split(","));
  const expectedEnvelope = ["ROOT", "header", "resultCode", "body"].every((tag) => tags.has(tag));
  if (!expectedEnvelope || (!tags.has("resultCnt") && !tags.has("items"))) {
    return {
      reasonCode: "PUBLIC_API_SCHEMA_MISMATCH",
      providerResultCode: parsed.resultCode,
      matchCount: parsed.itemCount,
      xmlTags: parsed.tagSummary,
    };
  }
  return { matchCount: parsed.itemCount };
}

function parseDataGoSearchPage(raw) {
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { reasonCode: "PUBLIC_API_SCHEMA_MISMATCH" };
  }
  if (parsed?.statusCode !== 200) return { reasonCode: "PUBLIC_API_PROVIDER_FAILURE" };
  const result = Array.isArray(parsed.result) ? parsed.result[0] : parsed.result;
  if (!result || !Number.isInteger(result.sum) || result.sum < 0 || !Number.isInteger(result.dataCount)
    || result.dataCount < 0 || !Array.isArray(result.data)) {
    return { reasonCode: "PUBLIC_API_SCHEMA_MISMATCH", jsonShape: jsonShape(parsed) };
  }
  return { totalCount: result.sum, dataCount: result.dataCount, rows: result.data };
}

function matchDataGoRows(rows, matchTermGroups) {
  if (!matchTermGroups) return { matchCount: rows.length, capturedRows: rows.slice(0, 100).map(capturePublicMetadata) };
  const groups = matchTermGroups.map((group) => group.map(normalizeSearchText));
  const matches = rows.filter((row) => {
    const haystack = normalizeSearchText(JSON.stringify(row));
    return groups.every((group) => group.some((term) => haystack.includes(term)));
  });
  return {
    matchCount: matches.length,
    capturedRows: matches.slice(0, 100).map(capturePublicMetadata),
  };
}

function capturePublicMetadata(row) {
  const captured = {};
  for (const field of ["dataName", "dataDescription", "organization", "dataProvisionType", "dataType", "updateDate"]) {
    if (typeof row?.[field] === "string" && row[field].trim() !== "") captured[field] = row[field].slice(0, 2_000);
  }
  if (Array.isArray(row?.keywords)) {
    captured.keywords = row.keywords
      .filter((value) => typeof value === "string" && value.trim() !== "")
      .slice(0, 50)
      .map((value) => value.slice(0, 200));
  }
  if (typeof row?.detailPageUrl === "string") {
    try {
      const url = new URL(row.detailPageUrl);
      if (url.origin === "https://www.data.go.kr" && /^\/data\/\d+\/openapi\.do$/.test(url.pathname)) {
        captured.detailPageUrl = url.href;
      }
    } catch {
      // Malformed public metadata is omitted from the sanitized evidence.
    }
  }
  return captured;
}

function normalizeSearchText(value) {
  return String(value).toLocaleLowerCase("ko-KR").replace(/[^\p{L}\p{N}]+/gu, "");
}

function jsonShape(value, depth = 0) {
  if (Array.isArray(value)) return value.length === 0 ? "array(empty)" : { array: jsonShape(value[0], depth + 1) };
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  if (depth >= 4) return "object";
  return Object.fromEntries(Object.keys(value).sort(alphabeticalCompare).slice(0, 50)
    .map((key) => [key, jsonShape(value[key], depth + 1)]));
}

function parseCollectOptions(argv) {
  const keys = new Map([
    ["--plan", "plan"],
    ["--merge-into", "mergeInto"],
    ["--output", "output"],
    ["--scope", "scope"],
    ["--line-ids", "lineIds"],
    ["--call-budget", "callBudget"],
    ["--provider-call-ledger", "providerCallLedger"],
    ["--allow-same-day-budget-retry", "allowSameDayBudgetRetry"],
  ]);
  const values = { mode: "collect", dryRun: false };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--dry-run") {
      if (values.dryRun) throw new Error("COVERAGE_REAUDIT_INPUT_INVALID: duplicate --dry-run");
      values.dryRun = true;
      continue;
    }
    const key = keys.get(token);
    const next = argv[index + 1];
    if (!key || Object.hasOwn(values, key) || typeof next !== "string") {
      throw new Error("usage: collect-nationwide-public-api-coverage.mjs --targets <targets.json> --fixture <fixture.json> --source-candidates <source-candidates.json> --inventory <source-inventory.json> --plan-output <plan.json> | --plan <plan.json> [--merge-into <base-resolutions.json>] [--scope <PARTIAL|FULL>] [--line-ids <csv>] [--call-budget <budget.json> --provider-call-ledger <ledger.json>] [--allow-same-day-budget-retry <true|false>] [--dry-run] --output <resolutions.json>");
    }
    values[key] = next;
    index += 1;
  }
  if (!Object.hasOwn(values, "plan") || (!Object.hasOwn(values, "output") && !values.dryRun)) {
    throw new Error("usage: collect-nationwide-public-api-coverage.mjs --targets <targets.json> --fixture <fixture.json> --source-candidates <source-candidates.json> --inventory <source-inventory.json> --plan-output <plan.json> | --plan <plan.json> [--merge-into <base-resolutions.json>] [--scope <PARTIAL|FULL>] [--line-ids <csv>] [--call-budget <budget.json> --provider-call-ledger <ledger.json>] [--allow-same-day-budget-retry <true|false>] [--dry-run] --output <resolutions.json>");
  }
  if (Boolean(values.callBudget) !== Boolean(values.providerCallLedger)) {
    throw new Error("COVERAGE_REAUDIT_INPUT_INVALID: --call-budget and --provider-call-ledger must be provided together");
  }
  return values;
}

function parseArgs(argv) {
  // --inventory는 필수다. inventory 없이 만든 plan은 이미 admission된 requirement까지 재크롤해
  // unresolved 우선순위를 부풀리므로 CLI 경계에서 fail closed 한다.
  if (argv.length === 10 && argv[0] === "--targets" && argv[2] === "--fixture"
    && argv[4] === "--source-candidates" && argv[6] === "--inventory" && argv[8] === "--plan-output") {
    return {
      mode: "build",
      targets: argv[1],
      fixture: argv[3],
      sourceCandidates: argv[5],
      inventory: argv[7],
      output: argv[9],
    };
  }
  return parseCollectOptions(argv);
}

function parseCliAllowSameDayBudgetRetry(rawValue, env = process.env) {
  if (rawValue === undefined || rawValue === "" || rawValue === "false") return false;
  if (rawValue !== "true") {
    throw new Error("COVERAGE_REAUDIT_INPUT_INVALID: --allow-same-day-budget-retry must be true or false");
  }
  if (env?.GITHUB_EVENT_NAME === "schedule") {
    throw new Error("COVERAGE_REAUDIT_INPUT_INVALID: --allow-same-day-budget-retry is only permitted on manual workflow_dispatch");
  }
  return true;
}

export async function main(argv, {
  now = new Date(),
  env = process.env,
  fetchImpl = fetch,
  readText = (file) => readFile(file, "utf8"),
  writeText = (file, text) => writeFile(file, text),
  log = console.log,
} = {}) {
  const args = parseArgs(argv);
  const readJson = async (file) => JSON.parse(await readText(file));
  if (args.mode === "build") {
    const targets = await readJson(args.targets);
    const fixture = await readJson(args.fixture);
    const sourceCandidates = await readJson(args.sourceCandidates);
    const inventory = await readJson(args.inventory);
    const plan = buildNationwidePublicApiSearchPlan({ targets, fixture, sourceCandidates, inventory });
    const launchDomainCount = targets.requiredSourceDomains
      .filter(({ releaseTier }) => releaseTier === "LAUNCH_REQUIRED").length;
    const admittedCount = targets.activeLineScopes.length * launchDomainCount - plan.entries.length;
    await writeText(args.output, `${JSON.stringify(plan, null, 2)}\n`);
    log(`public API coverage search plan ready: entries=${plan.entries.length} admittedExcluded=${admittedCount}`);
    return plan;
  }
  const searchPlan = await readJson(args.plan);
  const baseResolutions = args.mergeInto === undefined ? undefined : await readJson(args.mergeInto);
  const hasPartialScope = args.scope !== undefined || (args.lineIds !== undefined && args.lineIds !== "");
  const effectiveScope = args.scope ?? (hasPartialScope ? "PARTIAL" : "FULL");
  const effectivePlan = hasPartialScope
    ? selectCoverageReauditSearchPlan(searchPlan, { scope: effectiveScope, lineIds: args.lineIds, baseResolutions })
    : searchPlan;
  let budgetDecision = null;
  if (args.callBudget) {
    const policy = parseProviderCallBudgetPolicy(await readJson(args.callBudget));
    const ledger = parseProviderCallLedger(await readJson(args.providerCallLedger));
    const allowSameDayBudgetRetry = parseCliAllowSameDayBudgetRetry(args.allowSameDayBudgetRetry, env);
    budgetDecision = evaluateCoverageReauditBudget({
      searchPlan,
      scope: effectiveScope,
      lineIds: args.lineIds,
      baseResolutions,
      policy,
      ledger,
      allowSameDayBudgetRetry,
    });
    if (!budgetDecision.allowed) {
      throw new Error(formatProviderBudgetBlockReason(budgetDecision));
    }
  }
  if (args.dryRun) {
    const estimate = budgetDecision?.estimate ?? estimateCoverageReauditProviderCalls({
      searchPlan,
      scope: effectiveScope,
      lineIds: args.lineIds,
      baseResolutions,
    });
    const summary = {
      dryRun: true,
      estimate,
      ...(budgetDecision ? { budget: { allowed: budgetDecision.allowed, attempts: budgetDecision.attempts, used: budgetDecision.used } } : {}),
    };
    if (args.output) {
      await writeText(args.output, `${JSON.stringify(summary, null, 2)}\n`);
    }
    log(JSON.stringify(summary));
    return summary;
  }
  const collected = await collectNationwidePublicApiCoverage({
    searchPlan: effectivePlan,
    credentials: env,
    fetchImpl,
    now,
  });
  const resolutions = baseResolutions === undefined
    ? collected
    : mergePartialCoverageReaudit({
      baseResolutions,
      subsetResolutions: collected,
      totalSearchPlanEntryCount: searchPlan.entries.length,
      now,
    });
  await writeText(args.output, `${JSON.stringify(resolutions, null, 2)}\n`);
  log(`public API coverage search complete: unsupported=${resolutions.entries.length} unresolved=${resolutions.unresolved.length}`);
  log(`sanitized diagnostics: ${summarizeUnresolvedDiagnostics(resolutions.unresolved).join(", ")}`);
  return resolutions;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
