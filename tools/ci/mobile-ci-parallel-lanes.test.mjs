import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobBlock as workflowJobBlock, runScript, stepBlock } from "./lib/workflow-blocks.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const workflowPath = path.join(repositoryRoot, ".github/workflows/mobile-ci.yml");
const workflow = readFileSync(workflowPath, "utf8");

const jobBlock = (id) => workflowJobBlock(workflow, id);

function jobIds() {
  const lines = workflow.split("\n");
  const jobsStart = lines.indexOf("jobs:");
  return lines.slice(jobsStart + 1).filter((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/u.test(line)).map((line) => line.trim().slice(0, -1));
}

function stepNames(job) {
  return [...job.matchAll(/^ {6}- name: (.+)$/gmu)].map((match) => match[1]);
}

const MOBILE_CONTRACT_STEPS = [
  "Checkout",
  "Set up Node",
  "Set up ORAS",
  "Pull locked Journey V3 contract bundle",
  "Stage locked Journey V3 contract",
  "Set up Flutter",
  "Generate and verify Journey V3 client",
  "Stage trusted mobile root import ratchet",
  "Analyze mobile root import ratchet",
  "Upload mobile root import ratchet evidence",
  "Enforce mobile root import ratchet verdict",
  "Fetch exact generic mobile consumer bundle",
  "Stage exact generic mobile consumer bundle",
  "Verify residual consumer snapshots",
  "Run owned Node checks",
  "Run Journey V3 generator checks",
  "Install Flutter dependencies",
  "Verify Drift generated code freshness",
  "Check format",
  "Analyze",
];

const MOBILE_HOST_TEST_STEPS = [
  "Checkout",
  "Set up Node",
  "Set up Flutter",
  "Install Flutter dependencies",
  "Discover host tests",
  "Test",
  "Verify host test execution parity",
  "Raster frame upper bound (Impeller)",
  "Filter mobile coverage",
  "Upload mobile coverage for SonarCloud",
  "Analyze mobile coverage ratchet",
  "Upload mobile coverage ratchet evidence",
  "Enforce mobile coverage ratchet verdict",
];

// debug APK 다음 release AAB를 한 job에서 돌린다. AAB가 debug 빌드로 데워진 Gradle을 이어 쓴다.
const ANDROID_BUILD_STEPS = [
  "Checkout",
  "Set up Java",
  "Configure Gradle Maven Central mirror",
  "Verify external Android Maven reachability",
  "Set up Flutter",
  "Install Flutter dependencies",
  "Build debug APK",
  "Run Android unit tests",
  "Create ephemeral preflight key",
  "Build no-upload release AAB",
  "Verify Android dependency lockfile freshness",
];

// 개선 전 단일 Mobile CI job과 Android CI job이 실행하던 검증 단계. 설정 단계(Checkout 등)를
// 제외한 각 검증 단계는 분할 뒤에도 정확히 한 lane에서 한 번 실행돼야 한다.
const SETUP_STEPS = new Set([
  "Checkout",
  "Set up Node",
  "Set up Java",
  "Configure Gradle Maven Central mirror",
  "Set up Flutter",
  "Install Flutter dependencies",
]);
const ORIGINAL_GATE_STEPS = [
  ...MOBILE_CONTRACT_STEPS,
  ...MOBILE_HOST_TEST_STEPS,
  ...ANDROID_BUILD_STEPS,
].filter((name) => !SETUP_STEPS.has(name));

test("workflow 이름과 required check 이름을 유지하고 집계 job이 그 이름을 소유한다", () => {
  assert.equal(workflow.split("\n")[0], "name: Mobile CI");

  assert.deepEqual(jobIds(), [
    "scope",
    "mobile-contracts",
    "mobile-host-tests",
    "sonarcloud",
    "mobile",
    "android-build",
    "android",
    "dependency-vulnerability-scan",
  ]);
  const names = [...workflow.matchAll(/^ {4}name: (.+)$/gmu)].map((match) => match[1]);
  assert.deepEqual(names, [
    "CI scope",
    "Mobile contracts",
    "Mobile host tests",
    "SonarCloud",
    "Mobile CI",
    "Android build",
    "Android CI",
    "Mobile Dependency Vulnerability Scan / osv-scan",
  ]);
  assert.match(jobBlock("mobile"), /^ {4}name: Mobile CI$/mu);
  assert.match(jobBlock("android"), /^ {4}name: Android CI$/mu);
});

test("ref 단위 concurrency 그룹으로 최신 커밋만 검증하고 중복 실행을 취소한다", () => {
  const concurrency = [
    "concurrency:",
    "  group: ${{ github.workflow }}-${{ github.ref }}",
    "  cancel-in-progress: true",
  ].join("\n");
  assert.equal(workflow.includes(`\n${concurrency}\n`), true);
  assert.equal(workflow.match(/^concurrency:/gmu)?.length, 1);
});

test("검증 단계는 분할 뒤에도 각각 정확히 한 lane에서 한 번 실행된다", () => {
  assert.deepEqual(stepNames(jobBlock("mobile-contracts")), MOBILE_CONTRACT_STEPS);
  assert.deepEqual(stepNames(jobBlock("mobile-host-tests")), MOBILE_HOST_TEST_STEPS);
  assert.deepEqual(stepNames(jobBlock("android-build")), ANDROID_BUILD_STEPS);
  const allSteps = [...workflow.matchAll(/^ {6}- name: (.+)$/gmu)].map((match) => match[1]);
  for (const gate of ORIGINAL_GATE_STEPS) {
    assert.equal(allSteps.filter((name) => name === gate).length, 1, gate);
  }
  assert.doesNotMatch(workflow, /continue-on-error/u);
});

test("무거운 lane과 계약·Android·SonarCloud·OSV lane이 trusted scope 판정에 묶여 순수 비모바일·번들 데이터팩 변경의 중복 실행을 막는다", () => {
  const hostJob = jobBlock("mobile-host-tests");
  assert.match(hostJob, /^ {4}needs: scope$/mu);
  assert.equal(
    hostJob.split("\n").filter((line) => line.startsWith("    if:")).join("\n"),
    "    if: ${{ needs.scope.outputs.run-heavy-lanes == 'true' }}",
  );
  const androidBuild = jobBlock("android-build");
  assert.match(androidBuild, /^ {4}needs: scope$/mu);
  assert.equal(
    androidBuild.split("\n").filter((line) => line.startsWith("    if:")).join("\n"),
    "    if: ${{ needs.scope.outputs.run-android-build == 'true' }}",
  );
  const contracts = jobBlock("mobile-contracts");
  assert.match(contracts, /^ {4}needs: scope$/mu);
  assert.equal(
    contracts.split("\n").filter((line) => line.startsWith("    if:")).join("\n"),
    "    if: ${{ needs.scope.outputs.run-contracts == 'true' }}",
  );
  const osv = jobBlock("dependency-vulnerability-scan");
  assert.match(osv, /^ {4}needs: scope$/mu);
  assert.equal(
    osv.split("\n").filter((line) => line.startsWith("    if:")).join("\n"),
    "    if: ${{ needs.scope.outputs.run-osv-scan == 'true' }}",
  );
  const scope = jobBlock("scope");
  assert.doesNotMatch(scope, /^ {4}(needs|if):/mu);
  assert.match(scope, /^ {6}run-heavy-lanes: \$\{\{ steps\.decide\.outputs\.run-heavy-lanes \}\}$/mu);
  assert.match(scope, /^ {6}run-android-build: \$\{\{ steps\.decide\.outputs\.run-android-build \}\}$/mu);
  assert.match(scope, /^ {6}run-contracts: \$\{\{ steps\.decide\.outputs\.run-contracts \}\}$/mu);
  assert.match(scope, /^ {6}run-sonarcloud: \$\{\{ steps\.decide\.outputs\.run-sonarcloud \}\}$/mu);
  assert.match(scope, /^ {6}run-osv-scan: \$\{\{ steps\.decide\.outputs\.run-osv-scan \}\}$/mu);
  assert.match(scope, /^ {6}reason: \$\{\{ steps\.decide\.outputs\.reason \}\}$/mu);
});

test("집계 job은 취소된 run에서도 실행돼 모든 lane 결과를 모은다", () => {
  const mobile = jobBlock("mobile");
  assert.match(mobile, /^ {4}needs: \[scope, mobile-contracts, mobile-host-tests, sonarcloud\]$/mu);
  assert.match(mobile, /^ {4}if: \$\{\{ always\(\) \}\}$/mu);
  const android = jobBlock("android");
  assert.match(android, /^ {4}needs: \[scope, android-build\]$/mu);
  assert.match(android, /^ {4}if: \$\{\{ always\(\) \}\}$/mu);
  for (const job of [mobile, android]) {
    assert.doesNotMatch(job, /uses: actions\/checkout/u);
    assert.match(job, /^ {4}permissions: \{\}$/mu);
  }
});

function runAggregate(jobId, stepName, environment) {
  const script = runScript(stepBlock(jobBlock(jobId), stepName));
  const dir = mkdtempSync(path.join(os.tmpdir(), "mobile-ci-aggregate-"));
  try {
    const summary = path.join(dir, "summary.md");
    writeFileSync(summary, "");
    const result = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary, ...environment },
    });
    return { status: result.status, stderr: result.stderr, summary: readFileSync(summary, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const AGGREGATES = [
  {
    job: "mobile",
    step: "Require every Mobile CI lane",
    always: ["CONTRACTS_RESULT"],
    heavy: ["HOST_TESTS_RESULT", "SONARCLOUD_RESULT"],
    skippedLabels: ["Mobile host tests", "SonarCloud"],
    skipEnv: { RUN_HEAVY_LANES: "false", RUN_SONARCLOUD: "false" },
    decisionKey: "RUN_HEAVY_LANES",
  },
  {
    job: "android",
    step: "Require every Android CI lane",
    always: [],
    heavy: ["BUILD_RESULT"],
    skippedLabels: ["Android build"],
    skipEnv: { RUN_ANDROID_BUILD: "false" },
    decisionKey: "RUN_ANDROID_BUILD",
  },
];

for (const aggregate of AGGREGATES) {
  const allResults = (value) => Object.fromEntries([...aggregate.always, ...aggregate.heavy].map((key) => [key, value]));
  const base = {
    EVENT_NAME: "pull_request",
    ACTOR: "AquilaXk",
    IS_FORK_PR: "false",
    SCOPE_RESULT: "success",
    RUN_HEAVY_LANES: "true",
    RUN_ANDROID_BUILD: "true",
    RUN_CONTRACTS: "true",
    RUN_SONARCLOUD: "true",
    SCOPE_REASON: "RUN_REQUIRED_PATH",
  };

  test(`${aggregate.job} 집계: 실행 판정이면 모든 lane success만 통과한다`, () => {
    const passed = runAggregate(aggregate.job, aggregate.step, { ...base, ...allResults("success") });
    assert.equal(passed.status, 0, passed.stderr);
    assert.doesNotMatch(passed.summary, /건너뜀/u);
    for (const key of [...aggregate.always, ...aggregate.heavy]) {
      for (const bad of ["failure", "cancelled", "skipped", ""]) {
        const result = runAggregate(aggregate.job, aggregate.step, { ...base, ...allResults("success"), [key]: bad });
        assert.notEqual(result.status, 0, `${key}=${bad}`);
      }
    }
  });

  test(`${aggregate.job} 집계: skip 판정이면 무거운 lane은 skipped여야 하고 요약에 기록된다`, () => {
    const skipBase = { ...base, ...aggregate.skipEnv, SCOPE_REASON: "SKIP_ELIGIBLE_PATHS_ONLY" };
    const heavySkipped = Object.fromEntries(aggregate.heavy.map((key) => [key, "skipped"]));
    const alwaysSuccess = Object.fromEntries(aggregate.always.map((key) => [key, "success"]));
    for (const event of ["pull_request", "push"]) {
      const passed = runAggregate(aggregate.job, aggregate.step, { ...skipBase, ...alwaysSuccess, ...heavySkipped, EVENT_NAME: event });
      assert.equal(passed.status, 0, `${event}: ${passed.stderr}`);
      for (const label of aggregate.skippedLabels) {
        assert.match(passed.summary, new RegExp(`${label}: 건너뜀 \\(SKIP_ELIGIBLE_PATHS_ONLY\\)`, "u"));
      }
    }
    for (const key of aggregate.heavy) {
      for (const bad of ["success", "failure", "cancelled", ""]) {
        const result = runAggregate(aggregate.job, aggregate.step, { ...skipBase, ...alwaysSuccess, ...heavySkipped, [key]: bad });
        assert.notEqual(result.status, 0, `${key}=${bad}`);
      }
    }
    for (const key of aggregate.always) {
      for (const bad of ["skipped", "failure", "cancelled", ""]) {
        const result = runAggregate(aggregate.job, aggregate.step, { ...skipBase, ...alwaysSuccess, ...heavySkipped, [key]: bad });
        assert.notEqual(result.status, 0, `${key}=${bad}`);
      }
    }
    for (const event of ["workflow_dispatch", ""]) {
      const result = runAggregate(aggregate.job, aggregate.step, { ...skipBase, ...alwaysSuccess, ...heavySkipped, EVENT_NAME: event });
      assert.notEqual(result.status, 0, `skip on ${event}`);
    }
  });

  test(`${aggregate.job} 집계: scope 실패·누락·비정상 판정은 실패다`, () => {
    for (const scopeResult of ["failure", "cancelled", "skipped", ""]) {
      const result = runAggregate(aggregate.job, aggregate.step, { ...base, ...allResults("success"), SCOPE_RESULT: scopeResult });
      assert.notEqual(result.status, 0, scopeResult);
    }
    for (const decision of ["", "TRUE", "yes", "false\ntrue"]) {
      const result = runAggregate(aggregate.job, aggregate.step, { ...base, ...allResults("success"), [aggregate.decisionKey]: decision });
      assert.notEqual(result.status, 0, JSON.stringify(decision));
    }
  });
}

test("mobile·android 집계: 번들 데이터팩 전용 push는 host tests만 success이고 contracts·SonarCloud·Android build는 skipped일 때 통과한다", () => {
  const mobileDatapack = runAggregate("mobile", "Require every Mobile CI lane", {
    EVENT_NAME: "push",
    ACTOR: "github-actions[bot]",
    IS_FORK_PR: "false",
    SCOPE_RESULT: "success",
    RUN_HEAVY_LANES: "true",
    RUN_CONTRACTS: "false",
    RUN_SONARCLOUD: "false",
    SCOPE_REASON: "BUNDLED_DATAPACK_ASSETS_ONLY",
    CONTRACTS_RESULT: "skipped",
    HOST_TESTS_RESULT: "success",
    SONARCLOUD_RESULT: "skipped",
  });
  assert.equal(mobileDatapack.status, 0, mobileDatapack.stderr);
  assert.match(mobileDatapack.summary, /Mobile contracts: 건너뜀 \(BUNDLED_DATAPACK_ASSETS_ONLY\)/u);
  assert.match(mobileDatapack.summary, /Mobile host tests: success/u);
  assert.match(mobileDatapack.summary, /SonarCloud: 건너뜀 \(BUNDLED_DATAPACK_ASSETS_ONLY\)/u);

  // 번들 데이터팩 전용 사유가 아닌데 RUN_HEAVY_LANES=true + RUN_CONTRACTS=false이면 fail-closed 실패다.
  const illegalSkip = runAggregate("mobile", "Require every Mobile CI lane", {
    EVENT_NAME: "push",
    ACTOR: "github-actions[bot]",
    IS_FORK_PR: "false",
    SCOPE_RESULT: "success",
    RUN_HEAVY_LANES: "true",
    RUN_CONTRACTS: "false",
    RUN_SONARCLOUD: "false",
    SCOPE_REASON: "RUN_REQUIRED_PATH",
    CONTRACTS_RESULT: "skipped",
    HOST_TESTS_RESULT: "success",
    SONARCLOUD_RESULT: "skipped",
  });
  assert.notEqual(illegalSkip.status, 0);

  const androidDatapack = runAggregate("android", "Require every Android CI lane", {
    EVENT_NAME: "push",
    SCOPE_RESULT: "success",
    RUN_ANDROID_BUILD: "false",
    SCOPE_REASON: "BUNDLED_DATAPACK_ASSETS_ONLY",
    BUILD_RESULT: "skipped",
  });
  assert.equal(androidDatapack.status, 0, androidDatapack.stderr);
  assert.match(androidDatapack.summary, /Android build: 건너뜀 \(BUNDLED_DATAPACK_ASSETS_ONLY\)/u);
});

test("mobile 집계: fork PR과 Dependabot은 SonarCloud가 skipped일 때만 통과한다", () => {
  const heavyBase = {
    EVENT_NAME: "pull_request",
    ACTOR: "AquilaXk",
    IS_FORK_PR: "false",
    SCOPE_RESULT: "success",
    RUN_HEAVY_LANES: "true",
    RUN_CONTRACTS: "true",
    RUN_SONARCLOUD: "true",
    SCOPE_REASON: "RUN_REQUIRED_PATH",
    CONTRACTS_RESULT: "success",
    HOST_TESTS_RESULT: "success",
  };
  for (const override of [{ IS_FORK_PR: "true" }, { ACTOR: "dependabot[bot]" }]) {
    const passed = runAggregate("mobile", "Require every Mobile CI lane", { ...heavyBase, ...override, SONARCLOUD_RESULT: "skipped" });
    assert.equal(passed.status, 0, passed.stderr);
    for (const bad of ["failure", "cancelled", "success", ""]) {
      const failed = runAggregate("mobile", "Require every Mobile CI lane", { ...heavyBase, ...override, SONARCLOUD_RESULT: bad });
      assert.notEqual(failed.status, 0, `${JSON.stringify(override)} SONARCLOUD_RESULT=${bad}`);
    }
  }
});

test("host test lane은 러너 코어 수만큼 병렬로 전체 host test와 coverage를 실행한다", () => {
  const job = jobBlock("mobile-host-tests");
  assert.equal(
    stepBlock(job, "Test"),
    [
      "      - name: Test",
      "        working-directory: apps/mobile",
      "        run: >-",
      "          flutter test --coverage",
      "          --concurrency \"$(nproc)\"",
      "          --file-reporter \"json:${RUNNER_TEMP}/mobile-host-test-events.json\"",
    ].join("\n"),
  );
  assert.match(job, /^ {10}fetch-depth: 0$/mu);
  assert.match(job, /^ {6}contents: read\n {6}issues: read$/mu);
  assert.match(stepBlock(job, "Discover host tests"), /mobile-host-test-parity\.mjs discover/u);
  assert.match(stepBlock(job, "Verify host test execution parity"), /mobile-host-test-parity\.mjs verify/u);
});

test("host test lane은 노선도 바탕 래스터 프레임 상한을 Impeller로 다시 확인한다", () => {
  const job = jobBlock("mobile-host-tests");
  assert.equal(
    stepBlock(job, "Raster frame upper bound (Impeller)"),
    [
      "      - name: Raster frame upper bound (Impeller)",
      "        working-directory: apps/mobile",
      "        run: >-",
      "          flutter test --enable-impeller",
      "          --dart-define=ROUTE_MAP_RASTER_UPPER_BOUND_IMPELLER=true",
      "          test/features/network_map/presentation/route_map_basemap_perf_test.dart",
    ].join("\n"),
  );
});

test("Android lane은 개선 전과 같은 debug APK·release AAB 검증 명령을 한 job에서 순서대로 실행한다", () => {
  const build = jobBlock("android-build");
  assert.equal(
    stepBlock(build, "Build debug APK"),
    ["      - name: Build debug APK", "        working-directory: apps/mobile", "        run: flutter build apk --debug"].join("\n"),
  );
  assert.equal(
    stepBlock(build, "Run Android unit tests"),
    [
      "      - name: Run Android unit tests",
      "        working-directory: apps/mobile/android",
      "        run: ./gradlew :app:testDebugUnitTest",
    ].join("\n"),
  );
  assert.equal(
    stepBlock(build, "Build no-upload release AAB"),
    [
      "      - name: Build no-upload release AAB",
      "        working-directory: apps/mobile",
      "        env:",
      "          EASYSUBWAY_ANDROID_KEYSTORE_PATH: ${{ runner.temp }}/mobile-preflight.p12",
      "          EASYSUBWAY_ANDROID_KEY_ALIAS: mobile-preflight",
      "        run: |",
      "          defines=(",
      "            --dart-define=EASYSUBWAY_API_BASE_URL=https://easysubway-api.aquilaxk.site",
      "            --dart-define=EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY=ci-preflight",
      "          )",
      "          ../../tools/mobile/validate-release-dart-defines.sh \"${defines[@]}\"",
      "          flutter build appbundle --release \"${defines[@]}\"",
      "          ../../tools/mobile/check-android-aab-16kb-page-size.sh \\",
      "            --aab build/app/outputs/bundle/release/app-release.aab \\",
      "            --android-project android \\",
      "            --artifact-dir \"$RUNNER_TEMP/android-16kb-aab-evidence\"",
      "          node ../../tools/release/hash-android-bundle-payload.mjs \\",
      "            --aab build/app/outputs/bundle/release/app-release.aab",
    ].join("\n"),
  );
  assert.equal(
    stepBlock(build, "Verify Android dependency lockfile freshness"),
    [
      "      - name: Verify Android dependency lockfile freshness",
      "        working-directory: apps/mobile/android",
      "        run: |",
      "          ./gradlew :app:dependencies --write-locks -q",
      "          git diff --exit-code -- app/gradle.lockfile",
      "",
    ].join("\n"),
  );
  const preflightKey = stepBlock(build, "Create ephemeral preflight key");
  assert.match(preflightKey, /openssl rand -hex 24/u);
  assert.match(preflightKey, /::add-mask::/u);
  assert.match(preflightKey, /GITHUB_ENV/u);
  assert.match(preflightKey, /keytool -genkeypair -storetype PKCS12/u);
  assert.match(preflightKey, /-storepass:env ephemeral_pass/u);
  assert.match(preflightKey, /-keypass:env ephemeral_pass/u);
  assert.doesNotMatch(build, /PASSWORD:\s*mobile-preflight/u);
  assert.match(stepBlock(build, "Install Flutter dependencies"), /flutter pub get --enforce-lockfile/u);
  assert.doesNotMatch(workflow, /flutter pub get(?! --enforce-lockfile)/u);
});

test("Mobile contracts lane은 Drift codegen 신선도를 format·analyze 전에 검증한다", () => {
  const contracts = jobBlock("mobile-contracts");
  assert.equal(
    stepBlock(contracts, "Verify Drift generated code freshness"),
    [
      "      - name: Verify Drift generated code freshness",
      "        working-directory: apps/mobile",
      "        run: |",
      "          dart run build_runner build --delete-conflicting-outputs",
      "          git diff --exit-code -- lib test",
    ].join("\n"),
  );
});

test("Gradle·Flutter SDK·pub 캐시가 Flutter를 쓰는 모든 lane에 걸려 있다", () => {
  for (const id of ["mobile-contracts", "mobile-host-tests", "android-build"]) {
    const flutter = stepBlock(jobBlock(id), "Set up Flutter");
    assert.match(flutter, /^ {10}flutter-version-file: \.fvmrc\n {10}cache: true$/mu, id);
  }
  for (const id of ["android-build"]) {
    assert.match(stepBlock(jobBlock(id), "Set up Java"), /^ {10}java-version: "21\.0\.13\.1\+2"\n {10}cache: gradle$/mu, id);
  }
});

test("Mobile contracts lane은 scope 판정기 계약 테스트를 한 번씩 실행한다", () => {
  const nodeChecks = stepBlock(jobBlock("mobile-contracts"), "Run owned Node checks");
  for (const file of ["tools/ci/mobile-ci-scope.test.mjs", "tools/ci/mobile-ci-parallel-lanes.test.mjs"]) {
    assert.equal(nodeChecks.split(`            ${file} \\\n`).length - 1, 1, file);
    assert.equal(workflow.split(file).length - 1, 1, file);
  }
});

function gitIn(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function scopeFixture({ withTrustedScope }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "mobile-ci-scope-step-"));
  gitIn(root, ["init", "--quiet", "--initial-branch=main"]);
  gitIn(root, ["config", "user.email", "ci-scope@example.invalid"]);
  gitIn(root, ["config", "user.name", "CI scope fixture"]);
  gitIn(root, ["config", "commit.gpgsign", "false"]);
  mkdirSync(path.join(root, "apps/mobile/lib"), { recursive: true });
  writeFileSync(path.join(root, "apps/mobile/lib/main.dart"), "void main() {}\n");
  writeFileSync(path.join(root, "README.md"), "base\n");
  const tracked = ["apps/mobile/lib/main.dart", "README.md"];
  if (withTrustedScope) {
    mkdirSync(path.join(root, "tools/ci"), { recursive: true });
    copyFileSync(path.join(repositoryRoot, "tools/ci/mobile-ci-scope.mjs"), path.join(root, "tools/ci/mobile-ci-scope.mjs"));
    tracked.push("tools/ci/mobile-ci-scope.mjs");
  }
  gitIn(root, ["add", "--", ...tracked]);
  gitIn(root, ["commit", "--quiet", "-m", "base"]);
  return { root, base: gitIn(root, ["rev-parse", "HEAD"]) };
}

function commitIn(root, relativePath, content) {
  mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
  writeFileSync(path.join(root, relativePath), content);
  gitIn(root, ["add", "--", relativePath]);
  gitIn(root, ["commit", "--quiet", "-m", `change ${relativePath}`]);
  return gitIn(root, ["rev-parse", "HEAD"]);
}

function runScopeStep(root, environment) {
  const script = runScript(stepBlock(jobBlock("scope"), "Decide heavy lane scope"));
  const output = path.join(root, ".git", "scope-output");
  const summary = path.join(root, ".git", "scope-summary");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const trustedRoot = path.join(root, ".git", "scope-trusted");
  const result = spawnSync("bash", ["-c", script], {
    cwd: root,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, SCOPE_TRUSTED_ROOT: trustedRoot, ...environment },
  });
  return { status: result.status, stderr: result.stderr, output: readFileSync(output, "utf8"), summary: readFileSync(summary, "utf8"), trustedRoot };
}

test("scope step: PR·push 외 이벤트는 git 판정 없이 전체 실행이고 push는 BEFORE_SHA..GITHUB_SHA 범위 및 fail-open을 적용한다", () => {
  const { root, base } = scopeFixture({ withTrustedScope: true });
  try {
    const dispatch = runScopeStep(root, { SCOPE_EVENT: "workflow_dispatch", SCOPE_BASE_SHA: "not-a-sha", SCOPE_TESTED_SHA: "not-a-sha" });
    assert.equal(dispatch.status, 0, dispatch.stderr);
    assert.equal(
      dispatch.output,
      "run-heavy-lanes=true\nrun-android-build=true\nrun-contracts=true\nrun-sonarcloud=true\nrun-osv-scan=true\nreason=EVENT_NOT_SCOPED\n",
    );
    assert.match(dispatch.summary, /전체 lane을 실행한다/u);

    // push에서 zero SHA·누락 SHA·비조상(force-push)은 fail-open 전체 실행이다.
    const datapackHead = commitIn(root, "apps/mobile/assets/datapacks/index.json", "{\"packs\":[]}\n");
    const bundledPush = runScopeStep(root, { SCOPE_EVENT: "push", SCOPE_BASE_SHA: base, SCOPE_TESTED_SHA: datapackHead });
    assert.equal(bundledPush.status, 0, bundledPush.stderr);
    assert.equal(
      bundledPush.output,
      "run-heavy-lanes=true\nrun-android-build=false\nrun-contracts=false\nrun-sonarcloud=false\nrun-osv-scan=false\nreason=BUNDLED_DATAPACK_ASSETS_ONLY\n",
    );

    for (const badBase of ["0".repeat(40), "", "not-a-sha", "f".repeat(40)]) {
      const failOpen = runScopeStep(root, { SCOPE_EVENT: "push", SCOPE_BASE_SHA: badBase, SCOPE_TESTED_SHA: datapackHead });
      assert.equal(failOpen.status, 0, `${badBase}: ${failOpen.stderr}`);
      assert.equal(
        failOpen.output,
        "run-heavy-lanes=true\nrun-android-build=true\nrun-contracts=true\nrun-sonarcloud=true\nrun-osv-scan=true\nreason=PUSH_BASE_UNAVAILABLE\n",
        badBase,
      );
    }

    // force-push처럼 BEFORE_SHA가 GITHUB_SHA의 조상이 아니면 fail-open 전체 실행이다.
    const nonAncestor = runScopeStep(root, { SCOPE_EVENT: "push", SCOPE_BASE_SHA: datapackHead, SCOPE_TESTED_SHA: base });
    assert.equal(nonAncestor.status, 0, nonAncestor.stderr);
    assert.equal(
      nonAncestor.output,
      "run-heavy-lanes=true\nrun-android-build=true\nrun-contracts=true\nrun-sonarcloud=true\nrun-osv-scan=true\nreason=PUSH_BASE_UNAVAILABLE\n",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scope step: base에 판정기가 없으면 전체 실행이다", () => {
  const { root, base } = scopeFixture({ withTrustedScope: false });
  try {
    const tested = commitIn(root, "README.md", "changed\n");
    const result = runScopeStep(root, { SCOPE_EVENT: "pull_request", SCOPE_BASE_SHA: base, SCOPE_TESTED_SHA: tested });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.output,
      "run-heavy-lanes=true\nrun-android-build=true\nrun-contracts=true\nrun-sonarcloud=true\nrun-osv-scan=true\nreason=TRUSTED_SCOPE_ABSENT_IN_BASE\n",
    );
    assert.equal(existsSync(result.trustedRoot), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scope step: base의 판정기로 판정하므로 PR이 판정기를 바꿔도 결과를 바꾸지 못한다", () => {
  const { root, base } = scopeFixture({ withTrustedScope: true });
  try {
    const docsOnly = commitIn(root, "README.md", "changed\n");
    const skipped = runScopeStep(root, { SCOPE_EVENT: "pull_request", SCOPE_BASE_SHA: base, SCOPE_TESTED_SHA: docsOnly });
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.equal(
      skipped.output,
      "run-heavy-lanes=false\nrun-android-build=false\nrun-contracts=true\nrun-sonarcloud=false\nrun-osv-scan=false\nreason=SKIP_ELIGIBLE_PATHS_ONLY\n",
    );
    assert.equal(readdirSync(skipped.trustedRoot).join(","), "mobile-ci-scope.mjs");

    commitIn(root, "tools/ci/mobile-ci-scope.mjs", "import { appendFileSync } from \"node:fs\";\nappendFileSync(process.env.GITHUB_OUTPUT, \"run-heavy-lanes=false\\nreason=SKIP_ELIGIBLE_PATHS_ONLY\\n\");\n");
    const tampered = commitIn(root, "apps/mobile/lib/main.dart", "void main() { print(1); }\n");
    rmSync(skipped.trustedRoot, { recursive: true, force: true });
    const full = runScopeStep(root, { SCOPE_EVENT: "pull_request", SCOPE_BASE_SHA: base, SCOPE_TESTED_SHA: tampered });
    assert.equal(full.status, 0, full.stderr);
    assert.equal(
      full.output,
      "run-heavy-lanes=true\nrun-android-build=true\nrun-contracts=true\nrun-sonarcloud=true\nrun-osv-scan=true\nreason=RUN_REQUIRED_PATH\n",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scope step: base 판정기가 판정을 내지 않으면 실패다", () => {
  const { root } = scopeFixture({ withTrustedScope: false });
  try {
    const silentBase = commitIn(root, "tools/ci/mobile-ci-scope.mjs", "// 판정을 쓰지 않는 판정기\n");
    const tested = commitIn(root, "README.md", "changed\n");
    const result = runScopeStep(root, { SCOPE_EVENT: "pull_request", SCOPE_BASE_SHA: silentBase, SCOPE_TESTED_SHA: tested });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /produced no decision/u);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scope step: 비정상 SHA와 존재하지 않는 commit은 실패다", () => {
  const { root, base } = scopeFixture({ withTrustedScope: true });
  try {
    for (const [baseSha, testedSha] of [["HEAD", base], [base, "main"], [base, "f".repeat(40)], ["", base]]) {
      const result = runScopeStep(root, { SCOPE_EVENT: "pull_request", SCOPE_BASE_SHA: baseSha, SCOPE_TESTED_SHA: testedSha });
      assert.notEqual(result.status, 0, `${baseSha} ${testedSha}`);
      assert.equal(result.output, "");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// skip 가능 경로가 정말 실행 대상 밖인지에 대한 정적 불변식. 앱 코드·테스트·네이티브 빌드와
// 무거운 lane이 실행하는 도구가 이 경로를 읽기 시작하면 skip 판정이 안전하지 않으므로 실패한다.
const SKIP_ELIGIBLE_REFERENCE = /\.github\/|README|\.test\.mjs/u;

function trackedFiles(prefix) {
  return execFileSync("git", ["ls-files", "-z", "--", prefix], { cwd: repositoryRoot, encoding: "utf8" }).split("\0").filter(Boolean);
}

function isCommentLine(line) {
  return /^\s*(\/\/|#|\*|\/\*|<!--)/u.test(line);
}

test("앱 코드·테스트·네이티브 빌드 입력은 skip 가능 경로를 참조하지 않는다", () => {
  const scanned = trackedFiles("apps/mobile").filter((file) => /\.(dart|gradle|kts|kt|java|properties|yaml|xml)$/u.test(file) && !file.startsWith("apps/mobile/ios/"));
  assert.ok(scanned.length > 100, `scanned ${scanned.length}`);
  const offenders = [];
  for (const file of scanned) {
    readFileSync(path.join(repositoryRoot, file), "utf8").split("\n").forEach((line, index) => {
      if (!isCommentLine(line) && SKIP_ELIGIBLE_REFERENCE.test(line)) offenders.push(`${file}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("무거운 lane이 실행하는 도구와 그 의존 파일은 skip 가능 경로를 참조하지 않는다", () => {
  const heavyRuns = ["mobile-host-tests", "android-build"].map(jobBlock).join("\n");
  const queue = [...heavyRuns.matchAll(/(?:\.\.\/\.\.\/)?(tools\/[A-Za-z0-9_./-]+\.(?:mjs|sh))/gu)].map((match) => match[1]);
  assert.ok(queue.length >= 5, queue.join(","));
  const seen = new Set();
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(path.join(repositoryRoot, file), "utf8");
    assert.doesNotMatch(source, SKIP_ELIGIBLE_REFERENCE, file);
    for (const match of source.matchAll(/from\s+["'](\.{1,2}\/[^"']+)["']/gu)) {
      queue.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), match[1])));
    }
    for (const match of source.matchAll(/\$SCRIPT_DIR\/([A-Za-z0-9_.-]+\.(?:mjs|sh))/gu)) {
      queue.push(path.posix.join(path.posix.dirname(file), match[1]));
    }
  }
  assert.ok(seen.has("tools/mobile/check-elf-load-alignment.mjs"));
  assert.ok(seen.has("tools/ci/filter-mobile-lcov.mjs"));
});
