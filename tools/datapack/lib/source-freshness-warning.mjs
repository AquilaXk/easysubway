// 원천 스냅샷 신선도 조기 경고 단계(만료 30일 전 통지, 7일 전 경고, 1일 전 위험).
// - freshness-policy.mjs의 FRESH/STALE 판정과 승격 게이트는 그대로 둔다. 이 모듈은 만료 전에
//   사람이 먼저 재수집·검토를 시작할 수 있도록 원장(release/source-snapshots.json)의 각 원천 head를
//   남은 시간 기준으로 분류하는 순수 함수만 제공한다.
// - 만료·임박은 값을 낮춰서 덮지 않는다. 입력이 모자라면 NONE이 아니라 오류다.
const DAY_MS = 24 * 60 * 60 * 1_000;

// 휴리스틱 값: 원천별 조기 경고 단계(T-30d 통지 / T-7d 경고 / T-1d 위험).
export const DEFAULT_WARNING_TIERS = Object.freeze([
  Object.freeze({ id: "T_MINUS_30D", thresholdMs: 30 * DAY_MS, severity: "notice" }),
  Object.freeze({ id: "T_MINUS_7D", thresholdMs: 7 * DAY_MS, severity: "warning" }),
  Object.freeze({ id: "T_MINUS_1D", thresholdMs: 1 * DAY_MS, severity: "critical" }),
]);

// 휴리스틱 값: 3단계 Soft TTL 기본 재수집 권고 창(만료 7일 전부터 SOFT_EXPIRED).
export const DEFAULT_SOFT_TTL_WINDOW_MS = 7 * DAY_MS;

export const SOFT_TTL_STAGES = Object.freeze({
  FRESH: "FRESH",
  SOFT_EXPIRED: "SOFT_EXPIRED",
  HARD_EXPIRED: "HARD_EXPIRED",
});

// 아키텍처 제약: 데이터 변동성 기준 4계층 논리 분류(모바일 SQLite는 단일 파일 유지).
export const SOURCE_VOLATILITY_LAYERS = Object.freeze([
  "L1_TOPOLOGY_MAP",
  "L2_TIMETABLE_CALENDAR",
  "L3_ACCESSIBILITY_FACILITY",
  "L4_REALTIME_EMERGENCY",
]);

const SOURCE_CLASS_TO_LAYER = Object.freeze({
  route_graph_topology: "L1_TOPOLOGY_MAP",
  static_network_metadata: "L1_TOPOLOGY_MAP",
  route_map_positions: "L1_TOPOLOGY_MAP",
  route_map_asset_historical: "L1_TOPOLOGY_MAP",
  annual_official_file: "L1_TOPOLOGY_MAP",
  planned_timetable: "L2_TIMETABLE_CALENDAR",
  official_static_timetable_confirmation: "L2_TIMETABLE_CALENDAR",
  daejeon_timetable_observation: "L2_TIMETABLE_CALENDAR",
  busan_timetable_observation: "L2_TIMETABLE_CALENDAR",
  daegu_timetable_observation: "L2_TIMETABLE_CALENDAR",
  incheon_timetable_observation: "L2_TIMETABLE_CALENDAR",
  static_accessibility_facility: "L3_ACCESSIBILITY_FACILITY",
  realtime_overlay: "L4_REALTIME_EMERGENCY",
});

const EXTRA_SOURCE_ID_TO_LAYER = Object.freeze({
  "itx-cheongchun-source-timetable": "L2_TIMETABLE_CALENDAR",
  "korail-itx-cheongchun-timetable": "L2_TIMETABLE_CALENDAR",
});

const SEVERITY_RANK = Object.freeze({ none: 0, notice: 1, warning: 2, critical: 3 });
const SOFT_TTL_RANK = Object.freeze({ FRESH: 0, SOFT_EXPIRED: 1, HARD_EXPIRED: 2 });

/**
 * datapack-freshness-sla.json의 sourceClasses에서 sourceId -> sourceClassId 색인을 만든다.
 */
export function buildSourceClassIndex(freshnessPolicy) {
  const index = new Map();
  if (!Array.isArray(freshnessPolicy?.sourceClasses)) return index;
  for (const sourceClass of freshnessPolicy.sourceClasses) {
    if (!sourceClass || typeof sourceClass.id !== "string" || !Array.isArray(sourceClass.sourceIds)) continue;
    for (const sourceId of sourceClass.sourceIds) {
      if (typeof sourceId === "string" && sourceId.length > 0) {
        index.set(sourceId, sourceClass.id);
      }
    }
  }
  return index;
}

/**
 * sourceId를 4계층 논리 레이어로 분류한다. 미등록 원천은 추정하지 않고 UNCLASSIFIED로 남긴다.
 */
export function classifySourceLayer(sourceId, sourceClassIndex = null) {
  if (typeof sourceId !== "string" || sourceId.length === 0) return "UNCLASSIFIED";
  const classId = sourceClassIndex instanceof Map
    ? sourceClassIndex.get(sourceId)
    : sourceClassIndex && typeof sourceClassIndex === "object"
      ? sourceClassIndex[sourceId]
      : undefined;
  if (classId && Object.hasOwn(SOURCE_CLASS_TO_LAYER, classId)) {
    return SOURCE_CLASS_TO_LAYER[classId];
  }
  if (Object.hasOwn(EXTRA_SOURCE_ID_TO_LAYER, sourceId)) {
    return EXTRA_SOURCE_ID_TO_LAYER[sourceId];
  }
  return "UNCLASSIFIED";
}

/**
 * 파이프라인·관측용 3단계 Soft TTL 판정. 서빙 계층 Fail-Closed(503) 정책은 건드리지 않는다.
 */
export function classifySoftTtlStage({ remainingMs, softWindowMs = DEFAULT_SOFT_TTL_WINDOW_MS }) {
  if (typeof remainingMs !== "number" || !Number.isFinite(remainingMs)) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: remainingMs must be finite");
  }
  if (typeof softWindowMs !== "number" || !Number.isSafeInteger(softWindowMs) || softWindowMs < 0) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: softWindowMs must be a non-negative integer");
  }
  if (remainingMs <= 0) {
    return {
      softTtlStage: SOFT_TTL_STAGES.HARD_EXPIRED,
      refreshRecommended: true,
      failClosed: true,
    };
  }
  if (remainingMs <= softWindowMs) {
    return {
      softTtlStage: SOFT_TTL_STAGES.SOFT_EXPIRED,
      refreshRecommended: true,
      failClosed: false,
    };
  }
  return {
    softTtlStage: SOFT_TTL_STAGES.FRESH,
    refreshRecommended: false,
    failClosed: false,
  };
}

function defaultSoftWindowFromTiers(tiers) {
  const warningTier = tiers.find((tier) => tier.severity === "warning");
  return warningTier ? warningTier.thresholdMs : DEFAULT_SOFT_TTL_WINDOW_MS;
}

function escapePrometheusLabelValue(value) {
  return String(value)
    .replace(/\\/gu, "\\\\")
    .replace(/"/gu, '\\"')
    .replace(/\n/gu, "\\n");
}

/**
 * 원천 신선도 평가 결과를 Prometheus textfile collector 형식으로 직렬화한다.
 */
export function formatSourceFreshnessPrometheusMetrics(evidence) {
  if (!evidence || typeof evidence !== "object" || !evidence.softTtlSummary || !evidence.layers) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: evidence must include softTtlSummary and layers");
  }
  const evaluatedMs = Date.parse(evidence.evaluatedAt ?? "");
  if (!Number.isFinite(evaluatedMs)) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: evidence must include finite evaluatedAt");
  }
  const lines = [
    "# HELP easysubway_source_freshness_last_evaluated_timestamp_seconds Unix timestamp when source freshness warnings were last evaluated.",
    "# TYPE easysubway_source_freshness_last_evaluated_timestamp_seconds gauge",
    `easysubway_source_freshness_last_evaluated_timestamp_seconds ${Math.floor(evaluatedMs / 1_000)}`,
    "# HELP easysubway_source_layer_min_remaining_seconds Minimum seconds until expiry for each source volatility layer.",
    "# TYPE easysubway_source_layer_min_remaining_seconds gauge",
  ];
  for (const [layerId, summary] of Object.entries(evidence.layers)) {
    if (!summary || !Number.isFinite(summary.minRemainingSeconds)) continue;
    lines.push(
      `easysubway_source_layer_min_remaining_seconds{layer="${escapePrometheusLabelValue(layerId)}"} ${summary.minRemainingSeconds}`,
    );
  }
  lines.push(
    "# HELP easysubway_source_soft_ttl_count Number of source heads in each 3-stage Soft TTL state.",
    "# TYPE easysubway_source_soft_ttl_count gauge",
  );
  const stageCounts = [
    [SOFT_TTL_STAGES.FRESH, evidence.softTtlSummary.fresh],
    [SOFT_TTL_STAGES.SOFT_EXPIRED, evidence.softTtlSummary.softExpired],
    [SOFT_TTL_STAGES.HARD_EXPIRED, evidence.softTtlSummary.hardExpired],
  ];
  for (const [stage, count] of stageCounts) {
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`SOURCE_FRESHNESS_WARNING_INVALID: invalid soft TTL count for ${stage}`);
    }
    lines.push(`easysubway_source_soft_ttl_count{stage="${escapePrometheusLabelValue(stage)}"} ${count}`);
  }
  const totalSources = evidence.softTtlSummary.fresh
    + evidence.softTtlSummary.softExpired
    + evidence.softTtlSummary.hardExpired;
  if (totalSources > 0) {
    lines.push(
      "# HELP easysubway_source_soft_ttl_ratio Share of source heads in each 3-stage Soft TTL state (0 to 1).",
      "# TYPE easysubway_source_soft_ttl_ratio gauge",
    );
    for (const [stage, count] of stageCounts) {
      const ratio = Math.round((count / totalSources) * 1_000_000) / 1_000_000;
      lines.push(`easysubway_source_soft_ttl_ratio{stage="${escapePrometheusLabelValue(stage)}"} ${ratio}`);
    }
  }
  lines.push(
    "# HELP easysubway_source_layer_soft_stale_active Whether a source volatility layer has entered SOFT_EXPIRED or HARD_EXPIRED (1=active, 0=fresh).",
    "# TYPE easysubway_source_layer_soft_stale_active gauge",
  );
  for (const [layerId, summary] of Object.entries(evidence.layers)) {
    if (!summary || typeof summary.softTtlStage !== "string") continue;
    const active = summary.softTtlStage === SOFT_TTL_STAGES.FRESH ? 0 : 1;
    lines.push(
      `easysubway_source_layer_soft_stale_active{layer="${escapePrometheusLabelValue(layerId)}"} ${active}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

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
  sourceClassIndex = null,
  softTtlWindowMs = undefined,
}) {
  const validatedTiers = validateTiers(tiers);
  const nowMillis = normalizeNow(now);
  const resolvedSoftWindowMs = softTtlWindowMs === undefined
    ? defaultSoftWindowFromTiers(validatedTiers)
    : softTtlWindowMs;
  const rows = selectSourceHeads(snapshots).map((row) => {
    const classification = classifySourceFreshnessWarning({
      freshUntil: row.freshnessExpiresAt,
      now: nowMillis,
      tiers: validatedTiers,
    });
    const remainingMs = Date.parse(row.freshnessExpiresAt) - nowMillis;
    const softTtl = classifySoftTtlStage({ remainingMs, softWindowMs: resolvedSoftWindowMs });
    return {
      sourceId: row.sourceId,
      snapshotId: row.snapshotId,
      freshnessExpiresAt: row.freshnessExpiresAt,
      layerId: classifySourceLayer(row.sourceId, sourceClassIndex),
      softTtlStage: softTtl.softTtlStage,
      refreshRecommended: softTtl.refreshRecommended,
      ...classification,
    };
  }).sort((left, right) => (
    left.remainingSeconds - right.remainingSeconds || (left.sourceId < right.sourceId ? -1 : 1)
  ));
  const counts = { none: 0, notice: 0, warning: 0, critical: 0 };
  const softTtlSummary = { fresh: 0, softExpired: 0, hardExpired: 0, refreshRecommendedCount: 0 };
  const layers = {};
  for (const row of rows) {
    counts[row.severity] += 1;
    if (row.softTtlStage === SOFT_TTL_STAGES.FRESH) softTtlSummary.fresh += 1;
    else if (row.softTtlStage === SOFT_TTL_STAGES.SOFT_EXPIRED) softTtlSummary.softExpired += 1;
    else softTtlSummary.hardExpired += 1;
    if (row.refreshRecommended) softTtlSummary.refreshRecommendedCount += 1;

    const existing = layers[row.layerId];
    if (!existing) {
      layers[row.layerId] = {
        total: 1,
        minRemainingSeconds: row.remainingSeconds,
        minFreshUntil: row.freshnessExpiresAt,
        softTtlStage: row.softTtlStage,
        refreshRecommendedCount: row.refreshRecommended ? 1 : 0,
      };
    } else {
      existing.total += 1;
      if (row.remainingSeconds < existing.minRemainingSeconds) {
        existing.minRemainingSeconds = row.remainingSeconds;
        existing.minFreshUntil = row.freshnessExpiresAt;
      }
      if (SOFT_TTL_RANK[row.softTtlStage] > SOFT_TTL_RANK[existing.softTtlStage]) {
        existing.softTtlStage = row.softTtlStage;
      }
      if (row.refreshRecommended) existing.refreshRecommendedCount += 1;
    }
  }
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
    softTtlSummary,
    layers,
    sources: rows,
  };
}
