import { sha256 } from "../../lib/hash.mjs";
import { compareStrings } from "./ledger-admission-cli.mjs";
import {
  canonicalJson,
  requiredDate,
  requiredString,
  requiredStringArray,
  requirementKey,
} from "./coverage-gap-contracts.mjs";

const PUBLIC_API_ORIGINS = new Set([
  "https://api.odcloud.kr",
  "https://apis.data.go.kr",
  "https://openapi.kric.go.kr",
  "https://openapi.seoul.go.kr",
]);
const COVERAGE_FALLBACKS = new Set(["PLANNED", "STATIC_LOCAL", "UNSUPPORTED_REGION"]);
const CREDENTIAL_PARAM_NAMES = new Set([
  "apikey",
  "apitoken",
  "credential",
  "key",
  "secret",
  "servicekey",
  "token",
]);

export function applyCoverageResolutions(targets, requirements, document, searchPlan, now) {
  if (document === undefined) return [];
  assertCoverageResolutionsDocument(document, targets);
  const planByKey = coverageResolutionPlanIndex(targets, document, searchPlan);

  const byKey = new Map(requirements.map((entry) => [requirementKey(entry), entry]));
  const seen = new Set();
  const transitions = [];
  for (const [index, resolution] of document.entries.entries()) {
    const label = `coverage resolutions entries[${index}]`;
    const key = requiredRequirementKey(resolution, label);
    if (seen.has(key)) throw new Error(`duplicate coverage resolution: ${key}`);
    seen.add(key);
    const requirement = byKey.get(key);
    assertResolvableRequirement(resolution, requirement, key);
    const evidence = validateUnsupportedResolution(resolution, label, now);
    validateResolutionSearchPlan(resolution, planByKey.get(key), label);
    if (evidence.expired || resolution.supportStartedAt) {
      requirement.resolutionReviewStatus = resolution.supportStartedAt ? "SUPPORT_STARTED" : "EXPIRED";
      continue;
    }
    transitions.push(applyUnsupportedResolution(requirement, resolution, key));
  }
  return transitions;
}

function assertCoverageResolutionsDocument(document, targets) {
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new TypeError("coverage resolutions must be an object");
  }
  if (document.schemaVersion !== 1) throw new Error("coverage resolutions schemaVersion must be 1");
  if (document.artifactKind !== "nationwide-coverage-resolutions") {
    throw new Error("coverage resolutions artifactKind must be nationwide-coverage-resolutions");
  }
  if (document.targetVersion !== targets.targetVersion) {
    throw new Error("coverage resolutions targetVersion must match coverage targets");
  }
  if (!Array.isArray(document.entries)) throw new Error("coverage resolutions entries must be an array");
}

function requiredRequirementKey(entry, label) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error(`${label} must be an object`);
  }
  return requirementKey({
    regionId: requiredString(entry.regionId, `${label}.regionId`),
    operatorId: requiredString(entry.operatorId, `${label}.operatorId`),
    lineId: requiredString(entry.lineId, `${label}.lineId`),
    sourceDomain: requiredString(entry.sourceDomain, `${label}.sourceDomain`),
  });
}

function assertResolvableRequirement(resolution, requirement, key) {
  if (!requirement) throw new Error(`unknown coverage resolution requirement: ${key}`);
  if (resolution.state !== "EXPLICITLY_UNSUPPORTED_WITH_EVIDENCE") {
    throw new Error(`coverage resolution state is invalid: ${resolution.state ?? "missing"}`);
  }
  if (requirement.status === "SUPPORTED") {
    throw new Error(`supported requirement must not have unsupported resolution: ${key}`);
  }
}

function applyUnsupportedResolution(requirement, resolution, key) {
  requirement.status = resolution.state;
  requirement.capabilityFallback = resolution.fallback;
  requirement.reasonCode = resolution.reasonCode;
  requirement.userMessageKo = resolution.userMessageKo;
  requirement.resolutionEvidenceHash = resolution.evidenceHash;
  requirement.resolutionReviewStatus = "CURRENT";
  requirement.publicApiQueries = resolution.publicApiQueries;
  return {
    requirementKey: key,
    before: "MISSING",
    after: resolution.state,
    reasonCode: resolution.reasonCode,
    evidenceHash: resolution.evidenceHash,
    reviewedAt: resolution.reviewedAt,
  };
}

function coverageResolutionPlanIndex(targets, resolutions, plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new Error("coverage resolution search plan must be an object");
  }
  if (plan.schemaVersion !== 1) throw new Error("coverage resolution search plan schemaVersion must be 1");
  if (plan.artifactKind !== "nationwide-public-api-coverage-search-plan") {
    throw new Error("coverage resolution search plan artifactKind is invalid");
  }
  if (plan.targetVersion !== targets.targetVersion) {
    throw new Error("coverage resolution search plan targetVersion must match coverage targets");
  }
  const actualHash = sha256(JSON.stringify(plan));
  if (requiredString(resolutions.searchPlanSha256, "coverage resolutions.searchPlanSha256") !== actualHash) {
    throw new Error("coverage resolutions search plan hash mismatch");
  }
  if (!Array.isArray(plan.entries) || plan.entries.length === 0) {
    throw new Error("coverage resolution search plan entries must be a non-empty array");
  }
  const byKey = new Map();
  for (const [index, entry] of plan.entries.entries()) {
    const label = `coverage resolution search plan entries[${index}]`;
    const key = requiredRequirementKey(entry, label);
    if (byKey.has(key)) throw new Error(`duplicate coverage resolution search plan entry: ${key}`);
    if (!Array.isArray(entry.queries) || entry.queries.length === 0) {
      throw new Error(`${label}.queries must be a non-empty array`);
    }
    byKey.set(key, entry);
  }
  return byKey;
}

function validateResolutionSearchPlan(resolution, planEntry, label) {
  if (!planEntry) throw new Error(`${label} has no matching search plan entry`);
  if (resolution.fallback !== planEntry.fallback || resolution.userMessageKo !== planEntry.userMessageKo) {
    throw new Error(`${label} search plan resolution contract mismatch`);
  }
  const actual = resolution.publicApiQueries.map(publicApiQueryContract).map(canonicalJson).sort(compareStrings);
  const expected = planEntry.queries.map(publicApiQueryContract).map(canonicalJson).sort(compareStrings);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label} search plan query mismatch`);
  }
}

function publicApiQueryContract(query) {
  if (!query || typeof query !== "object" || Array.isArray(query)) return query;
  return Object.fromEntries([
    "providerId",
    "endpoint",
    "operation",
    "query",
    "matchAnyTerms",
    "matchTermGroups",
    "captureFields",
  ].flatMap((field) => query[field] === undefined ? [] : [[field, query[field]]]));
}

export function validateUnsupportedResolution(resolution, label, now) {
  if (requiredString(resolution.reasonCode, `${label}.reasonCode`) !== "PUBLIC_API_NO_DATA") {
    throw new Error(`${label}.reasonCode must be PUBLIC_API_NO_DATA`);
  }
  requiredString(resolution.userMessageKo, `${label}.userMessageKo`);
  if (!COVERAGE_FALLBACKS.has(resolution.fallback)) {
    throw new Error(`${label}.fallback is invalid: ${resolution.fallback ?? "missing"}`);
  }
  requiredDate(resolution.checkedAt, `${label}.checkedAt`);
  requiredDate(resolution.reviewedAt, `${label}.reviewedAt`);
  requiredString(resolution.reviewerRole, `${label}.reviewerRole`);
  const nextReviewAt = requiredDate(resolution.nextReviewAt, `${label}.nextReviewAt`);
  if (resolution.supportStartedAt !== undefined) {
    requiredDate(resolution.supportStartedAt, `${label}.supportStartedAt`);
  }
  const requiredProviderIds = [...new Set(requiredStringArray(
    resolution.requiredProviderIds,
    `${label}.requiredProviderIds`,
  ))].sort(compareStrings);
  if (requiredProviderIds.length !== resolution.requiredProviderIds.length) {
    throw new Error(`${label}.requiredProviderIds must not contain duplicates`);
  }
  if (!Array.isArray(resolution.publicApiQueries) || resolution.publicApiQueries.length === 0) {
    throw new Error(`${label}.publicApiQueries must be a non-empty array`);
  }
  const queriedProviderIds = [...new Set(resolution.publicApiQueries.map((query, index) =>
    validatePublicApiQuery(query, `${label}.publicApiQueries[${index}]`)))].sort(compareStrings);
  if (JSON.stringify(requiredProviderIds) !== JSON.stringify(queriedProviderIds)) {
    throw new Error(`${label}.publicApiQueries must cover every requiredProviderId`);
  }
  const evidenceHash = requiredString(resolution.evidenceHash, `${label}.evidenceHash`);
  if (!/^[a-f0-9]{64}$/.test(evidenceHash)) throw new Error(`${label}.evidenceHash must be sha256 hex`);
  if (evidenceHash !== sha256(JSON.stringify(resolution.publicApiQueries))) {
    throw new Error(`${label}.evidenceHash mismatch`);
  }
  return { expired: nextReviewAt.getTime() <= now.getTime() };
}

export function validatePublicApiQuery(query, label) {
  if (!query || typeof query !== "object" || Array.isArray(query)) throw new Error(`${label} must be an object`);
  const providerId = requiredString(query.providerId, `${label}.providerId`);
  const endpoint = new URL(requiredString(query.endpoint, `${label}.endpoint`));
  if (!PUBLIC_API_ORIGINS.has(endpoint.origin)) throw new Error(`${label} public API origin is not allowed`);
  if (endpoint.username || endpoint.password || endpoint.hash
    || [...endpoint.searchParams.keys()].some(isCredentialName)) {
    throw new Error(`${label}.endpoint must not contain credentials`);
  }
  requiredString(query.operation, `${label}.operation`);
  if (!query.query || typeof query.query !== "object" || Array.isArray(query.query)) {
    throw new Error(`${label}.query must be an object`);
  }
  for (const [name, value] of Object.entries(query.query)) {
    if (isCredentialName(name)) throw new Error(`${label}.query must not contain credentials`);
    requiredString(String(value), `${label}.query.${name}`);
  }
  if (!Number.isInteger(query.httpStatus) || query.httpStatus < 200 || query.httpStatus >= 300) {
    throw new Error(`${label}.httpStatus must be successful`);
  }
  if (query.providerResultCode !== "00") throw new Error(`${label}.providerResultCode must be 00`);
  if (query.schemaStatus !== "EXPECTED") throw new Error(`${label}.schemaStatus must be EXPECTED`);
  if (query.matchCount !== 0) throw new Error(`${label}.matchCount must be 0`);
  if (typeof query.responseSha256 !== "string" || !/^[a-f0-9]{64}$/.test(query.responseSha256)) {
    throw new Error(`${label}.responseSha256 must be sha256 hex`);
  }
  return providerId;
}

function isCredentialName(name) {
  return CREDENTIAL_PARAM_NAMES.has(name.replace(/[^a-z]/gi, "").toLowerCase());
}
