// 원천 스냅샷 신선도 조기 경고 단계(만료 30일 전 통지, 7일 전 경고, 1일 전 위험).
// - freshness-policy.mjs의 FRESH/STALE 판정과 승격 게이트는 그대로 둔다. 이 모듈은 만료 전에
//   사람이 먼저 재수집·검토를 시작할 수 있도록 원장(release/source-snapshots.json)의 각 원천 head를
//   남은 시간 기준으로 분류하는 순수 함수만 제공한다.
// - 만료·임박은 값을 낮춰서 덮지 않는다. 입력이 모자라면 NONE이 아니라 오류다.
const DAY_MS = 24 * 60 * 60 * 1_000;

export const DEFAULT_WARNING_TIERS = Object.freeze([
  Object.freeze({ id: "T_MINUS_30D", thresholdMs: 30 * DAY_MS, severity: "notice" }),
  Object.freeze({ id: "T_MINUS_7D", thresholdMs: 7 * DAY_MS, severity: "warning" }),
  Object.freeze({ id: "T_MINUS_1D", thresholdMs: 1 * DAY_MS, severity: "critical" }),
]);

const SEVERITY_RANK = Object.freeze({ none: 0, notice: 1, warning: 2, critical: 3 });

export function tierDefinitionsFromDays({
  noticeDays = 30,
  warningDays = 7,
  criticalDays = 1,
} = {}) {
  const days = { noticeDays, warningDays, criticalDays };
  for (const [label, value] of Object.entries(days)) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`SOURCE_FRESHNESS_WARNING_INVALID: ${label} must be a non-negative integer`);
    }
  }
  if (!(noticeDays >= warningDays && warningDays >= criticalDays)) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: tiers must be ordered notice >= warning >= critical");
  }
  return [
    { id: "T_MINUS_30D", thresholdMs: noticeDays * DAY_MS, severity: "notice" },
    { id: "T_MINUS_7D", thresholdMs: warningDays * DAY_MS, severity: "warning" },
    { id: "T_MINUS_1D", thresholdMs: criticalDays * DAY_MS, severity: "critical" },
  ];
}

function validateTiers(tiers) {
  if (!Array.isArray(tiers) || tiers.length === 0) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: tiers must be a non-empty array");
  }
  let previous = Number.POSITIVE_INFINITY;
  for (const tier of tiers) {
    if (!tier || typeof tier.id !== "string" || typeof tier.severity !== "string") {
      throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: tier entry");
    }
    if (!Number.isSafeInteger(tier.thresholdMs) || tier.thresholdMs < 0 || tier.thresholdMs > previous) {
      throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: tier thresholds must be non-increasing");
    }
    if (!Object.hasOwn(SEVERITY_RANK, tier.severity) || tier.severity === "none") {
      throw new Error(`SOURCE_FRESHNESS_WARNING_INVALID: tier severity ${tier.severity}`);
    }
    previous = tier.thresholdMs;
  }
  return tiers;
}

function normalizeNow(now) {
  const millis = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Number.NaN;
  if (!Number.isFinite(millis)) throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: now");
  return millis;
}

export function classifySourceFreshnessWarning({
  freshUntil,
  now,
  tiers = DEFAULT_WARNING_TIERS,
}) {
  const validatedTiers = validateTiers(tiers);
  const nowMillis = normalizeNow(now);
  const freshUntilMillis = Date.parse(freshUntil ?? "");
  if (!Number.isFinite(freshUntilMillis)) {
    throw new Error(`SOURCE_FRESHNESS_WARNING_INVALID: freshUntil ${String(freshUntil)}`);
  }
  const remainingMs = freshUntilMillis - nowMillis;
  const remainingSeconds = Math.floor(remainingMs / 1_000);
  const expired = remainingMs <= 0;
  let severity = "none";
  let tierId = null;
  if (expired) {
    severity = "critical";
    tierId = "EXPIRED";
  } else {
    for (const tier of validatedTiers) {
      if (remainingMs <= tier.thresholdMs) {
        if (SEVERITY_RANK[tier.severity] >= SEVERITY_RANK[severity]) {
          severity = tier.severity;
          tierId = tier.id;
        }
      }
    }
  }
  return {
    freshUntil,
    freshUntilEpochSeconds: Math.floor(freshUntilMillis / 1_000),
    evaluatedAt: new Date(nowMillis).toISOString(),
    remainingSeconds,
    remainingDays: Math.floor(remainingMs / DAY_MS),
    expired,
    tierId,
    severity,
    status: severity === "none" ? "OK" : "FIRING",
  };
}

export function selectSourceHeads(snapshots) {
  if (!Array.isArray(snapshots) || snapshots.length === 0) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: snapshots must be a non-empty array");
  }
  const heads = new Map();
  for (const row of snapshots) {
    if (!row || typeof row.sourceId !== "string" || typeof row.snapshotId !== "string") {
      throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: snapshot row identity");
    }
    const current = heads.get(row.sourceId);
    if (!current || isLaterSnapshot(row, current)) heads.set(row.sourceId, row);
  }
  return [...heads.values()];
}

function isLaterSnapshot(candidate, current) {
  const candidateRetrieved = Date.parse(candidate.retrievedAt ?? "");
  const currentRetrieved = Date.parse(current.retrievedAt ?? "");
  if (Number.isFinite(candidateRetrieved) && Number.isFinite(currentRetrieved)) {
    if (candidateRetrieved !== currentRetrieved) return candidateRetrieved > currentRetrieved;
  }
  return candidate.snapshotId > current.snapshotId;
}

export function evaluateSourceFreshnessWarnings({
  snapshots,
  now,
  tiers = DEFAULT_WARNING_TIERS,
}) {
  const validatedTiers = validateTiers(tiers);
  const nowMillis = normalizeNow(now);
  const rows = selectSourceHeads(snapshots).map((row) => ({
    sourceId: row.sourceId,
    snapshotId: row.snapshotId,
    freshnessExpiresAt: row.freshnessExpiresAt,
    ...classifySourceFreshnessWarning({
      freshUntil: row.freshnessExpiresAt,
      now: nowMillis,
      tiers: validatedTiers,
    }),
  })).sort((left, right) => (
    left.remainingSeconds - right.remainingSeconds || (left.sourceId < right.sourceId ? -1 : 1)
  ));
  const counts = { none: 0, notice: 0, warning: 0, critical: 0 };
  for (const row of rows) counts[row.severity] += 1;
  let overall = "none";
  for (const row of rows) {
    if (SEVERITY_RANK[row.severity] > SEVERITY_RANK[overall]) overall = row.severity;
  }
  const firingCount = rows.length - counts.none;
  return {
    schemaVersion: 1,
    artifactKind: "source-freshness-warning-evidence",
    evaluatedAt: new Date(nowMillis).toISOString(),
    tiers: validatedTiers.map(({ id, thresholdMs, severity }) => ({
      id,
      thresholdSeconds: Math.floor(thresholdMs / 1_000),
      severity,
    })),
    alert: {
      status: firingCount > 0 ? "FIRING" : "OK",
      severity: overall,
      firingCount,
    },
    summary: {
      total: rows.length,
      ...counts,
    },
    sources: rows,
  };
}
