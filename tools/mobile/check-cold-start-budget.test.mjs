import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  evaluateColdStartSamples,
  loadBudgetPolicy,
  parseColdStartCsv,
  parseStartupLogcat,
  validateBudgetPolicy,
} from "./check-cold-start-budget.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const policyPath = path.join(repositoryRoot, "apps/mobile/release/cold-start-budget.json");
const scriptPath = path.join(repositoryRoot, "tools/mobile/check-cold-start-budget.mjs");

test("단일 정본 콜드 스타트 예산 정책 JSON은 스키마와 상한 불변식을 만족한다", () => {
  const policy = loadBudgetPolicy(policyPath);
  assert.equal(policy.schemaVersion, 1);
  assert.ok(policy.hostPipeline.sampleCount >= 5);
  assert.ok(policy.androidDevice.minSamples >= 5);
  assert.ok(policy.androidDevice.firstInfoMedianMaxMs <= 2000);
  assert.ok(policy.androidDevice.firstInfoP95MaxMs >= policy.androidDevice.firstInfoMedianMaxMs);
});

test("예산 정책 검증은 음수 상한·표본 부족·역전된 CI 상한을 fail-closed로 거부한다", () => {
  const valid = loadBudgetPolicy(policyPath);
  assert.throws(() => validateBudgetPolicy({ ...valid, hostPipeline: { ...valid.hostPipeline, sampleCount: 2 } }));
  assert.throws(() =>
    validateBudgetPolicy({
      ...valid,
      hostPipeline: {
        ...valid.hostPipeline,
        ci: { totalMedianMaxMs: 100, catalogDbMedianMaxMs: 50 },
        local: { totalMedianMaxMs: 250, catalogDbMedianMaxMs: 120 },
      },
    }),
  );
  assert.throws(() =>
    validateBudgetPolicy({
      ...valid,
      androidDevice: { ...valid.androidDevice, minSamples: 3 },
    }),
  );
  assert.throws(() =>
    validateBudgetPolicy({
      ...valid,
      androidDevice: { ...valid.androidDevice, firstInfoP95MaxMs: 1500, firstInfoMedianMaxMs: 2000 },
    }),
  );
});

test("evaluateColdStartSamples는 중앙값·p95 통과와 상한 초과·표본 부족 실패를 정확히 판정한다", () => {
  const policy = loadBudgetPolicy(policyPath);

  const pass = evaluateColdStartSamples({
    policy,
    samples: [980, 1020, 1100, 1150, 1210],
    metric: "map_load_ms",
  });
  assert.equal(pass.status, "PASS");
  assert.equal(pass.stats.medianMs, 1100);
  assert.equal(pass.stats.p95Ms, 1210);
  assert.deepEqual(pass.violations, []);

  const medianFail = evaluateColdStartSamples({
    policy,
    samples: [1950, 2010, 2050, 2100, 2200],
    metric: "map_load_ms",
  });
  assert.equal(medianFail.status, "FAIL");
  assert.ok(medianFail.violations.some((item) => item.startsWith("median_exceeded:")));

  const p95Fail = evaluateColdStartSamples({
    policy,
    samples: [900, 950, 1000, 1050, 3100],
    metric: "map_load_ms",
  });
  assert.equal(p95Fail.status, "FAIL");
  assert.ok(p95Fail.violations.some((item) => item.startsWith("p95_exceeded:")));

  const tooFew = evaluateColdStartSamples({
    policy,
    samples: [900, 950, 1000],
    metric: "map_load_ms",
  });
  assert.equal(tooFew.status, "FAIL");
  assert.ok(tooFew.violations.some((item) => item.startsWith("insufficient_samples:")));
});

test("CSV 파서와 CLI는 빈 값·비정상 숫자·상한 초과 시 비영 종료(exit 1)한다", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cold-start-budget-test-"));
  try {
    const passCsv = path.join(dir, "pass.csv");
    writeFileSync(
      passCsv,
      [
        "iteration,am_total_time_ms,launch_to_frame_ms,map_load_ms",
        "1,420,1200,980",
        "2,410,1250,1010",
        "3,430,1300,1090",
        "4,415,1280,1040",
        "5,405,1210,990",
      ].join("\n"),
    );
    const verdictOut = path.join(dir, "verdict.json");
    const ok = spawnSync(
      process.execPath,
      [scriptPath, "evaluate", "--policy", policyPath, "--csv", passCsv, "--output", verdictOut],
      { encoding: "utf8" },
    );
    assert.equal(ok.status, 0, ok.stderr);
    const verdict = JSON.parse(readFileSync(verdictOut, "utf8"));
    assert.equal(verdict.status, "PASS");
    assert.equal(verdict.stats.medianMs, 1010);

    const failCsv = path.join(dir, "fail.csv");
    writeFileSync(
      failCsv,
      [
        "iteration,am_total_time_ms,launch_to_frame_ms,map_load_ms",
        "1,500,2400,2100",
        "2,510,2500,2200",
        "3,520,2600,2300",
        "4,505,2450,2150",
        "5,530,2700,2400",
      ].join("\n"),
    );
    const ng = spawnSync(process.execPath, [scriptPath, "evaluate", "--policy", policyPath, "--csv", failCsv], {
      encoding: "utf8",
    });
    assert.equal(ng.status, 1);
    assert.match(ng.stderr, /median_exceeded/u);

    assert.throws(() => parseColdStartCsv("iteration,map_load_ms\n1,\n", "map_load_ms"));
    assert.throws(() => parseColdStartCsv("iteration,map_load_ms\n1,abc\n", "map_load_ms"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseStartupLogcat는 easySubwayStartup 구간별 계측 라인을 추출한다", () => {
  const sample = [
    "12-28 10:00:01.000 I/flutter (1234): easySubwayStartup phase=main_start elapsedMs=0.00 sinceMainMs=0.00",
    "12-28 10:00:01.012 I/flutter (1234): easySubwayStartup phase=bootstrap.catalog_db elapsedMs=10.68 sinceMainMs=17.40",
    "12-28 10:00:01.045 I/flutter (1234): easySubwayStartup phase=first_info_displayed elapsedMs=0.00 sinceMainMs=41.27 surface=route_map",
  ].join("\n");
  const parsed = parseStartupLogcat(sample);
  assert.equal(parsed.spanCount, 3);
  assert.equal(parsed.byPhase["bootstrap.catalog_db"].elapsedMs, 10.68);
  assert.equal(parsed.byPhase.first_info_displayed.sinceMainMs, 41.27);
  assert.equal(parsed.byPhase.first_info_displayed.details.surface, "route_map");
});

test("CI·릴리즈 워크플로우와 실기기 하네스가 콜드 스타트 상한 게이트를 연결한다", () => {
  const mobileCi = readFileSync(path.join(repositoryRoot, ".github/workflows/mobile-ci.yml"), "utf8");
  const mobileReleasePreflight = readFileSync(
    path.join(repositoryRoot, ".github/workflows/mobile-release-artifacts.yml"),
    "utf8",
  );
  const releaseArtifacts = readFileSync(path.join(repositoryRoot, ".github/workflows/release-artifacts.yml"), "utf8");
  const launchHarness = readFileSync(
    path.join(repositoryRoot, "tools/mobile/run-route-map-launch-region-evidence.sh"),
    "utf8",
  );

  assert.match(mobileCi, /tools\/mobile\/check-cold-start-budget\.test\.mjs/u);
  assert.match(mobileReleasePreflight, /check-cold-start-budget\.mjs verify-policy/u);
  assert.match(mobileReleasePreflight, /test\/core\/perf\/cold_start_budget_test\.dart/u);
  assert.match(releaseArtifacts, /check-cold-start-budget\.mjs verify-policy/u);
  assert.match(releaseArtifacts, /test\/core\/perf\/cold_start_budget_test\.dart/u);
  assert.match(launchHarness, /check-cold-start-budget\.mjs" evaluate/u);
});
