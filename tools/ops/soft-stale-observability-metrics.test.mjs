import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateSourceFreshnessWarnings,
  formatSourceFreshnessPrometheusMetrics,
} from "../datapack/lib/source-freshness-warning.mjs";
import {
  SoftStaleObservabilityError,
  evaluateHttp503Ratio,
  evaluateSoftStaleEntry,
  loadAndValidateSoftStaleObservabilityContract,
} from "./soft-stale-observability-metrics.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CONTRACT_PATH = path.join(REPO_ROOT, "contracts/release/soft-stale-observability-metrics.json");
const SCHEMA_PATH = path.join(REPO_ROOT, "contracts/release/soft-stale-observability-metrics.schema.json");

test("soft-stale-observability-metrics 계약은 JSON 스키마를 통과하고 새 외부 서비스 없이 기존 Prometheus·Micrometer·Alloy 관측 구조만 사용한다", () => {
  const contract = loadAndValidateSoftStaleObservabilityContract({
    contractPath: CONTRACT_PATH,
    schemaPath: SCHEMA_PATH,
  });

  assert.equal(contract.schemaVersion, "SOFT_STALE_OBSERVABILITY_METRICS_V1");
  assert.equal(contract.artifactKind, "soft-stale-observability-metrics");
  assert.deepEqual(contract.externalServicesAdded, []);
  assert.deepEqual(
    contract.existingScrapeJobs,
    ["backend_app_metrics", "source_freshness_metrics"],
  );

  const metricIds = new Set(contract.metrics.map((item) => item.id));
  assert.equal(metricIds.has("pipeline_soft_stale_entry_ratio"), true);
  assert.equal(metricIds.has("pipeline_layer_soft_stale_active"), true);
  assert.equal(metricIds.has("serving_timetable_soft_stale_window"), true);
  assert.equal(metricIds.has("serving_elevator_feed_stale"), true);
  assert.equal(metricIds.has("journey_http_503_ratio"), true);
  assert.equal(metricIds.has("journey_fail_closed_ratio_by_mode"), true);
  assert.equal(metricIds.has("accessibility_503_no_data_vs_outage_separation"), true);
});

test("formatSourceFreshnessPrometheusMetrics는 기존 메트릭을 유지하면서 Soft-Stale 진입 비율과 계층별 활성 게이지를 함께 출력한다", () => {
  const now = new Date("2027-01-02T00:00:00.000Z");
  const dayMs = 86_400_000;
  const evidence = evaluateSourceFreshnessWarnings({
    now,
    sourceClassIndex: {
      "capital-route-topology": "route_graph_topology",
      "kric-subway-timetable": "planned_timetable",
      "seoul-metro-accessibility": "static_accessibility_facility",
    },
    snapshots: [
      {
        sourceId: "capital-route-topology",
        snapshotId: "t1",
        retrievedAt: "2026-12-20T00:00:00.000Z",
        freshnessExpiresAt: new Date(now.getTime() + 2 * dayMs).toISOString(),
      },
      {
        sourceId: "kric-subway-timetable",
        snapshotId: "k1",
        retrievedAt: "2026-12-20T00:00:00.000Z",
        freshnessExpiresAt: new Date(now.getTime() - dayMs).toISOString(),
      },
      {
        sourceId: "seoul-metro-accessibility",
        snapshotId: "a1",
        retrievedAt: "2026-12-20T00:00:00.000Z",
        freshnessExpiresAt: new Date(now.getTime() + 30 * dayMs).toISOString(),
      },
    ],
  });

  const prom = formatSourceFreshnessPrometheusMetrics(evidence);
  // 기존 메트릭 유지
  assert.match(prom, /easysubway_source_soft_ttl_count\{stage="SOFT_EXPIRED"\} 1/u);
  assert.match(prom, /easysubway_source_soft_ttl_count\{stage="HARD_EXPIRED"\} 1/u);
  // 신규 Soft-Stale 진입 지표
  assert.match(prom, /# TYPE easysubway_source_soft_ttl_ratio gauge/u);
  assert.match(prom, /easysubway_source_soft_ttl_ratio\{stage="SOFT_EXPIRED"\} 0\.333333/u);
  assert.match(prom, /easysubway_source_soft_ttl_ratio\{stage="HARD_EXPIRED"\} 0\.333333/u);
  assert.match(prom, /# TYPE easysubway_source_layer_soft_stale_active gauge/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L1_TOPOLOGY_MAP"\} 1/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L2_TIMETABLE_CALENDAR"\} 1/u);
  assert.match(prom, /easysubway_source_layer_soft_stale_active\{layer="L3_ACCESSIBILITY_FACILITY"\} 0/u);
});

test("evaluateSoftStaleEntry와 evaluateHttp503Ratio는 임계치·최소 트래픽 가드·정보없음 vs 고장 확정 분리를 정확히 판정하고 비정상 입력을 Fail-Closed 거부한다", () => {
  const contract = JSON.parse(readFileSync(CONTRACT_PATH, "utf8"));

  const softEntry = evaluateSoftStaleEntry({
    totalSources: 20,
    softExpiredSources: 2,
    hardExpiredSources: 0,
    timetableRemainingSeconds: 50_000,
    elevatorFeedSecondsSinceSuccess: 60,
  }, contract);
  assert.equal(softEntry.status, "WARNING");
  assert.equal(softEntry.pipelineSoftExpiredRatio, 0.1);
  assert.equal(softEntry.timetableInSoftStaleWindow, true);
  assert.equal(softEntry.elevatorFeedStale, false);

  const lowTraffic = evaluateHttp503Ratio({
    windowSeconds: 300,
    totalRequests: 2,
    http503Requests: 2,
    failClosedRequests: 2,
    confirmedOutage422Requests: 0,
  }, contract);
  assert.equal(lowTraffic.status, "INSUFFICIENT_TRAFFIC");
  assert.equal(lowTraffic.alertFiring, false);

  const high503 = evaluateHttp503Ratio({
    windowSeconds: 300,
    totalRequests: 1000,
    http503Requests: 60,
    failClosedRequests: 60,
    confirmedOutage422Requests: 5,
  }, contract);
  assert.equal(high503.status, "CRITICAL");
  assert.equal(high503.alertFiring, true);
  assert.equal(high503.http503Ratio, 0.06);
  assert.equal(high503.confirmedOutage422Ratio, 0.005);

  assert.throws(
    () => evaluateHttp503Ratio({
      windowSeconds: 300,
      totalRequests: 100,
      http503Requests: 101,
      failClosedRequests: 0,
      confirmedOutage422Requests: 0,
    }, contract),
    (err) => err instanceof SoftStaleObservabilityError && err.code === "E_OBS_METRIC_INVALID_INPUT",
  );
});
