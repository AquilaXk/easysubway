// ITX-청춘 한시 신선도 유예·격리 정책 로더 및 판정기 (QA C1 승인 2026-12-26).
//
// 오염된 공급자 스냅샷을 승인·승격하거나 추정 시각을 합성하지 않고 오염 전 정상 기준선으로 격리할 때,
// 자연 만료(sourceFreshUntil) 경과로 인한 manifest 만료 연쇄만 시간 한정으로 차단한다.
// - 허용 조건: 정확히 지정된 isolatedArtifactId + isolatedArtifactSha256 + isolatedSourceFreshUntil 일치,
//   effectiveFrom <= now < graceUntil 범위 안, 최대 유예 기간 72시간 상한.
// - 자동 해제: 새 정상 원천이 승격돼 artifactId/sha256이 바뀌면 즉시 비활성화되고,
//   graceUntil에 도달하면 fail-closed로 만료된다.
import { lstatSync, readFileSync } from "node:fs";
import path from "node:path";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";

export const ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH = "tools/datapack/itx-freshness-grace-policy.json";
export const ITX_FRESHNESS_GRACE_POLICY_ID = "itx-freshness-grace-v1";
export const ITX_FRESHNESS_GRACE_MAX_WINDOW_MS = 72 * 60 * 60 * 1_000;

const POLICY_KEYS = Object.freeze(["activeIsolation", "artifactKind", "policyId", "schemaVersion"]);
const ISOLATION_KEYS = Object.freeze([
  "autoDeactivationRule",
  "decisionRef",
  "effectiveFrom",
  "graceUntil",
  "incidentId",
  "isolatedArtifactId",
  "isolatedArtifactSha256",
  "isolatedSourceFreshUntil",
  "manualCleanupProcedure",
  "quarantinedArtifactIds",
  "reason",
  "recheckScheduledAt",
]);
const ARTIFACT_ID_PATTERN = /^itx-cheongchun-source-timetable-\d{17}$/u;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const OFFSET_ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/u;

function fail(detail) {
  throw new Error(`ITX_FRESHNESS_GRACE_POLICY_INVALID: ${detail}`);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value, expectedKeys) {
  if (!isPlainObject(value)) return false;
  return JSON.stringify(Object.keys(value).sort(codepointCompare))
    === JSON.stringify([...expectedKeys].sort(codepointCompare));
}

function requiredNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim() === "") fail(label);
  return value;
}

function requiredOffsetIsoMillis(value, label) {
  if (typeof value !== "string" || !OFFSET_ISO_PATTERN.test(value)) fail(label);
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) fail(label);
  return millis;
}

export function parseItxFreshnessGracePolicy(value) {
  if (!hasExactKeys(value, POLICY_KEYS)) fail("keys");
  if (value.schemaVersion !== 1 || value.artifactKind !== "itx-freshness-grace-policy") fail("identity");
  if (value.policyId !== ITX_FRESHNESS_GRACE_POLICY_ID) fail("policyId");
  if (value.activeIsolation === null) {
    return structuredClone(value);
  }
  const isolation = value.activeIsolation;
  if (!hasExactKeys(isolation, ISOLATION_KEYS)) fail("activeIsolation keys");
  requiredNonEmptyString(isolation.incidentId, "incidentId");
  requiredNonEmptyString(isolation.decisionRef, "decisionRef");
  requiredNonEmptyString(isolation.reason, "reason");
  requiredNonEmptyString(isolation.autoDeactivationRule, "autoDeactivationRule");
  requiredNonEmptyString(isolation.manualCleanupProcedure, "manualCleanupProcedure");
  if (typeof isolation.isolatedArtifactId !== "string" || !ARTIFACT_ID_PATTERN.test(isolation.isolatedArtifactId)) {
    fail("isolatedArtifactId");
  }
  if (typeof isolation.isolatedArtifactSha256 !== "string" || !SHA256_PATTERN.test(isolation.isolatedArtifactSha256)) {
    fail("isolatedArtifactSha256");
  }
  const sourceFreshUntilMs = requiredOffsetIsoMillis(isolation.isolatedSourceFreshUntil, "isolatedSourceFreshUntil");
  const effectiveFromMs = requiredOffsetIsoMillis(isolation.effectiveFrom, "effectiveFrom");
  const graceUntilMs = requiredOffsetIsoMillis(isolation.graceUntil, "graceUntil");
  requiredOffsetIsoMillis(isolation.recheckScheduledAt, "recheckScheduledAt");
  if (!(effectiveFromMs < graceUntilMs)) fail("grace window must be positive");
  if (graceUntilMs - effectiveFromMs > ITX_FRESHNESS_GRACE_MAX_WINDOW_MS) {
    fail("grace window exceeds maximum 72h limit");
  }
  if (sourceFreshUntilMs > graceUntilMs) fail("isolatedSourceFreshUntil exceeds graceUntil");
  if (!Array.isArray(isolation.quarantinedArtifactIds) || isolation.quarantinedArtifactIds.length === 0) {
    fail("quarantinedArtifactIds");
  }
  const seenQuarantined = new Set();
  for (const artifactId of isolation.quarantinedArtifactIds) {
    if (typeof artifactId !== "string" || !ARTIFACT_ID_PATTERN.test(artifactId) || seenQuarantined.has(artifactId)) {
      fail("quarantinedArtifactIds entry");
    }
    if (artifactId === isolation.isolatedArtifactId) {
      fail("isolatedArtifactId cannot be quarantined");
    }
    seenQuarantined.add(artifactId);
  }
  return structuredClone(value);
}

/**
 * 저장소 루트에서 ITX 한시 신선도 유예 정책 파일을 읽는다.
 * - 파일이 없으면(ENOENT, 격리 합성 테스트 루트 등) null을 반환한다.
 * - 파일이 심볼릭 링크이거나 JSON·스키마가 잘못되면 fail-closed로 오류를 던진다.
 */
export function loadItxFreshnessGracePolicy(repositoryRoot) {
  if (typeof repositoryRoot !== "string" || repositoryRoot === "") return null;
  const policyPath = path.join(repositoryRoot, ...ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH.split("/"));
  let stat;
  try {
    stat = lstatSync(policyPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    fail("policy path must be a regular non-symlink file");
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(policyPath, "utf8"));
  } catch (error) {
    throw new Error("ITX_FRESHNESS_GRACE_POLICY_INVALID: malformed JSON", { cause: error });
  }
  return parseItxFreshnessGracePolicy(parsed);
}

/**
 * 격리 정책이 정확히 지정한 오염 전 기준선(artifactId + sha256 + sourceFreshUntil)이고
 * effectiveFrom 이후 시계라면 후보 파이프라인이 해당 원천을 신선도 판정에서 제외한다.
 */
export function isIsolatedItxBaseline({
  artifactId,
  artifactSha256,
  sourceFreshUntil,
  now,
  policy,
}) {
  const nowMillis = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Number.NaN;
  const isolation = policy?.activeIsolation ?? null;
  if (!isolation || !Number.isFinite(nowMillis)) return false;
  if (artifactId !== isolation.isolatedArtifactId
    || artifactSha256 !== isolation.isolatedArtifactSha256
    || sourceFreshUntil !== isolation.isolatedSourceFreshUntil) {
    return false;
  }
  return nowMillis >= Date.parse(isolation.effectiveFrom);
}

/**
 * 현재 시계(now)에서 ITX 원천의 유효 신선도 만료 시각을 계산한다.
 * 유예 정책이 정확히 일치하는 격리 기준선(artifactId + sha256 + sourceFreshUntil)이고
 * effectiveFrom <= now < graceUntil일 때만 graceUntil을 적용하며, 그 외에는 원천의 freshUntil을 그대로 돌려준다.
 */
export function resolveEffectiveItxFreshUntil({
  artifactId,
  artifactSha256,
  sourceFreshUntil,
  now,
  policy,
}) {
  const nowMillis = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Number.NaN;
  const isolation = policy?.activeIsolation ?? null;
  if (!isolation || !Number.isFinite(nowMillis)) {
    return { effectiveFreshUntil: sourceFreshUntil, graceApplied: false, incidentId: null };
  }
  if (artifactId !== isolation.isolatedArtifactId
    || artifactSha256 !== isolation.isolatedArtifactSha256
    || sourceFreshUntil !== isolation.isolatedSourceFreshUntil) {
    return { effectiveFreshUntil: sourceFreshUntil, graceApplied: false, incidentId: null };
  }
  const effectiveFromMs = Date.parse(isolation.effectiveFrom);
  const graceUntilMs = Date.parse(isolation.graceUntil);
  if (nowMillis >= effectiveFromMs && nowMillis < graceUntilMs) {
    return {
      effectiveFreshUntil: isolation.graceUntil,
      graceApplied: true,
      incidentId: isolation.incidentId,
    };
  }
  return { effectiveFreshUntil: sourceFreshUntil, graceApplied: false, incidentId: null };
}
