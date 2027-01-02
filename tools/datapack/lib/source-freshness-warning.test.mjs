import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_WARNING_TIERS,
  SOFT_TTL_STAGES,
  buildSourceClassIndex,
  classifySoftTtlStage,
  classifySourceFreshnessWarning,
  classifySourceLayer,
  evaluateSourceFreshnessWarnings,
  formatSourceFreshnessPrometheusMetrics,
  tierDefinitionsFromDays,
} from "./source-freshness-warning.mjs";

const NOW = new Date("2026-12-30T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;

test("만료 30/7/1일 경계에서 notice→warning→critical 단계로 분류한다", () => {
  const at = (remainingMs) => classifySourceFreshnessWarning({
    freshUntil: new Date(NOW.getTime() + remainingMs).toISOString(),
    now: NOW,
  });
  assert.deepEqual(
    [31, 30, 8, 7, 2, 1].map((days) => {
      const result = at(days * DAY_MS);
      return [result.severity, result.tierId, result.status];
    }),
    [
      ["none", null, "OK"],
      ["notice", "T_MINUS_30D", "FIRING"],
      ["notice", "T_MINUS_30D", "FIRING"],
      ["warning", "T_MINUS_7D", "FIRING"],
      ["warning", "T_MINUS_7D", "FIRING"],
      ["critical", "T_MINUS_1D", "FIRING"],
    ],
  );
});

test("만료된 원천은 EXPIRED critical이고 임계치 0일 설정도 만료를 덮지 않는다", () => {
  const expired = classifySourceFreshnessWarning({
    freshUntil: new Date(NOW.getTime() - 1).toISOString(),
    now: NOW,
  });
  assert.equal(expired.expired, true);
  assert.equal(expired.severity, "critical");
  assert.equal(expired.tierId, "EXPIRED");
  assert.equal(expired.remainingSeconds, -1);
  const zeroTiers = tierDefinitionsFromDays({ noticeDays: 0, warningDays: 0, criticalDays: 0 });
  const stillExpired = classifySourceFreshnessWarning({
    freshUntil: new Date(NOW.getTime() - 1).toISOString(),
    now: NOW,
    tiers: zeroTiers,
  });
  assert.equal(stillExpired.severity, "critical");
  assert.equal(stillExpired.tierId, "EXPIRED");
});

test("단계 정의는 순서가 어기거나 값이 모자라면 거부한다", () => {
  assert.throws(() => tierDefinitionsFromDays({ noticeDays: 5, warningDays: 7 }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
  assert.throws(() => tierDefinitionsFromDays({ criticalDays: -1 }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
  assert.throws(() => classifySourceFreshnessWarning({ freshUntil: "not-a-date", now: NOW }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
  assert.throws(() => classifySourceFreshnessWarning({ freshUntil: NOW.toISOString(), now: new Date("x") }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
  assert.equal(DEFAULT_WARNING_TIERS.length, 3);
});

test("원천별 최신 head를 고르고 심각도 요약을 만든다", () => {
  const evidence = evaluateSourceFreshnessWarnings({
    now: NOW,
    snapshots: [
      { sourceId: "a", snapshotId: "a-1", retrievedAt: "2026-11-01T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() - 10 * DAY_MS).toISOString() },
      { sourceId: "a", snapshotId: "a-2", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 3 * DAY_MS).toISOString() },
      { sourceId: "b", snapshotId: "b-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 20 * DAY_MS).toISOString() },
      { sourceId: "c", snapshotId: "c-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 60 * DAY_MS).toISOString() },
    ],
  });
  assert.equal(evidence.artifactKind, "source-freshness-warning-evidence");
  assert.equal(evidence.alert.status, "FIRING");
  assert.equal(evidence.alert.severity, "warning");
  assert.equal(evidence.alert.firingCount, 2);
  assert.deepEqual(evidence.summary, { total: 3, none: 1, notice: 1, warning: 1, critical: 0 });
  assert.deepEqual(evidence.sources.map(({ sourceId, snapshotId }) => [sourceId, snapshotId]), [
    ["a", "a-2"],
    ["b", "b-1"],
    ["c", "c-1"],
  ]);
});

test("빈 원장이나 신원이 없는 행은 경고 없음으로 넘기지 않고 거부한다", () => {
  assert.throws(() => evaluateSourceFreshnessWarnings({ snapshots: [], now: NOW }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
  assert.throws(() => evaluateSourceFreshnessWarnings({ snapshots: [{ sourceId: "a" }], now: NOW }), /SOURCE_FRESHNESS_WARNING_INVALID/u);
});

test("3단계 Soft TTL 경계와 4계층 레이어 분류가 독립적으로 동작한다", () => {
  const softWindowMs = 7 * DAY_MS;
  assert.deepEqual(classifySoftTtlStage({ remainingMs: softWindowMs + 1, softWindowMs }), {
    softTtlStage: SOFT_TTL_STAGES.FRESH,
    refreshRecommended: false,
    failClosed: false,
  });
  assert.deepEqual(classifySoftTtlStage({ remainingMs: softWindowMs, softWindowMs }), {
    softTtlStage: SOFT_TTL_STAGES.SOFT_EXPIRED,
    refreshRecommended: true,
    failClosed: false,
  });
  assert.deepEqual(classifySoftTtlStage({ remainingMs: 0, softWindowMs }), {
    softTtlStage: SOFT_TTL_STAGES.HARD_EXPIRED,
    refreshRecommended: true,
    failClosed: true,
  });

  const index = buildSourceClassIndex({
    sourceClasses: [
      { id: "route_graph_topology", sourceIds: ["capital-route-topology"] },
      { id: "planned_timetable", sourceIds: ["kric-subway-timetable"] },
      { id: "static_accessibility_facility", sourceIds: ["seoul-metro-accessibility"] },
    ],
  });
  assert.equal(classifySourceLayer("capital-route-topology", index), "L1_TOPOLOGY_MAP");
  assert.equal(classifySourceLayer("kric-subway-timetable", index), "L2_TIMETABLE_CALENDAR");
  assert.equal(classifySourceLayer("itx-cheongchun-source-timetable", index), "L2_TIMETABLE_CALENDAR");
  assert.equal(classifySourceLayer("seoul-metro-accessibility", index), "L3_ACCESSIBILITY_FACILITY");
  assert.equal(classifySourceLayer("unknown-source-x", index), "UNCLASSIFIED");

  const evidence = evaluateSourceFreshnessWarnings({
    now: NOW,
    sourceClassIndex: index,
    snapshots: [
      { sourceId: "capital-route-topology", snapshotId: "t-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 2 * DAY_MS).toISOString() },
      { sourceId: "seoul-metro-accessibility", snapshotId: "a-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 60 * DAY_MS).toISOString() },
      { sourceId: "kric-subway-timetable", snapshotId: "k-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() - DAY_MS).toISOString() },
      { sourceId: "unknown-source-x", snapshotId: "u-1", retrievedAt: "2026-12-20T00:00:00.000Z", freshnessExpiresAt: new Date(NOW.getTime() + 20 * DAY_MS).toISOString() },
    ],
  });
  assert.deepEqual(evidence.softTtlSummary, {
    fresh: 2,
    softExpired: 1,
    hardExpired: 1,
    refreshRecommendedCount: 2,
  });
  assert.equal(evidence.layers.L1_TOPOLOGY_MAP.softTtlStage, SOFT_TTL_STAGES.SOFT_EXPIRED);
  assert.equal(evidence.layers.L2_TIMETABLE_CALENDAR.softTtlStage, SOFT_TTL_STAGES.HARD_EXPIRED);
  assert.equal(evidence.layers.L3_ACCESSIBILITY_FACILITY.softTtlStage, SOFT_TTL_STAGES.FRESH);
  assert.equal(evidence.layers.UNCLASSIFIED.softTtlStage, SOFT_TTL_STAGES.FRESH);

  const prom = formatSourceFreshnessPrometheusMetrics(evidence);
  assert.match(prom, /# TYPE easysubway_source_freshness_last_evaluated_timestamp_seconds gauge/u);
  assert.match(
    prom,
    new RegExp(`easysubway_source_freshness_last_evaluated_timestamp_seconds ${Math.floor(NOW.getTime() / 1_000)}`, "u"),
  );
  assert.match(prom, /# TYPE easysubway_source_layer_min_remaining_seconds gauge/u);
  assert.match(prom, /easysubway_source_layer_min_remaining_seconds\{layer="L1_TOPOLOGY_MAP"\} 172800/u);
  assert.match(prom, /easysubway_source_layer_min_remaining_seconds\{layer="L2_TIMETABLE_CALENDAR"\} -86400/u);
  assert.match(prom, /easysubway_source_soft_ttl_count\{stage="FRESH"\} 2/u);
  assert.match(prom, /easysubway_source_soft_ttl_count\{stage="SOFT_EXPIRED"\} 1/u);
  assert.match(prom, /easysubway_source_soft_ttl_count\{stage="HARD_EXPIRED"\} 1/u);
  assert.match(prom, /easysubway_source_soft_ttl_ratio\{stage="FRESH"\} 0\.5/u);
  assert.match(prom, /easysubway_source_soft_ttl_ratio\{stage="SOFT_EXPIRED"\} 0\.25/u);
  assert.match(prom, /easysubway_source_soft_ttl_ratio\{stage="HARD_EXPIRED"\} 0\.25/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L1_TOPOLOGY_MAP"\} 1/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L2_TIMETABLE_CALENDAR"\} 1/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L3_ACCESSIBILITY_FACILITY"\} 0/u);
  assert.throws(
    () => formatSourceFreshnessPrometheusMetrics({ ...evidence, evaluatedAt: "not-a-timestamp" }),
    /SOURCE_FRESHNESS_WARNING_INVALID: evidence must include finite evaluatedAt/u,
  );
});
