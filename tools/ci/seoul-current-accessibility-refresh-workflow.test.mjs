import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { DEFAULT_REQUEST_TIMEOUT_MS, MAX_REQUEST_ATTEMPTS, RETRY_CAP_DELAY_MS } from "../datapack/collect-seoul-accessibility-evidence.mjs";
import { evaluateGithubExpression } from "./github-expression.mjs";
import { assertNoExpressionInRunScripts, ifCondition, loadWorkflow } from "./refresh-workflow-contract-helpers.mjs";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."); const workflowPath = path.join(root, ".github/workflows/seoul-current-accessibility-refresh.yml");
const goldenUpdateScript = path.join(root, "tools/datapack/refresh-coverage-golden.mjs");
const goldenParityTest = path.join(root, "tools/datapack/lib/official-source-coverage-modules.test.mjs");
const goldenPath = path.join(root, "tools/datapack/testdata/official-source-coverage.sha256");
const candidateManifestPath = path.join(root, "tools/datapack/release/nationwide-candidate-input-manifest.json");

// 골든 패리티 테스트는 후보 고정 입력을 읽는다. 작업 트리와 다른 고정 입력은 원격 버킷 대신
// 로컬 git 이력에서 같은 sha256 바이트를 찾아 격리 캐시에 넣어 오프라인 실행을 가능하게 한다.
// 이력이 얕아 고정 바이트를 찾지 못하면 캐시를 만들지 않고 기본 경로·진단 메시지를 그대로 쓴다.
const seedLocalCandidateInputCache = () => {
  if (!existsSync(candidateManifestPath)) return null;
  const manifest = JSON.parse(readFileSync(candidateManifestPath, "utf8"));
  const cacheRoot = mkdtempSync(path.join(tmpdir(), "seoul-golden-candidate-cache-"));
  const cacheDirectory = path.join(cacheRoot, "easysubway-candidate-inputs");
  mkdirSync(cacheDirectory, { recursive: true });
  const gitBin = process.env.GIT_BIN || "git";
  const hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
  for (const entry of manifest.files ?? []) {
    let local = null;
    try {
      local = readFileSync(path.join(root, entry.path));
    } catch {
      // 작업 트리에 없는 입력은 이력에서 찾는다.
    }
    if (local !== null && local.length === entry.byteSize && hex(local) === entry.sha256) continue;
    const revisions = spawnSync(gitBin, ["log", "--format=%H", "--", entry.path], { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    if (revisions.status !== 0) {
      rmSync(cacheRoot, { recursive: true, force: true });
      return null;
    }
    let pinnedBytes = null;
    for (const revision of revisions.stdout.trim().split("\n").filter(Boolean)) {
      const blob = spawnSync(gitBin, ["cat-file", "blob", `${revision}:${entry.path}`], { cwd: root, maxBuffer: Math.max(entry.byteSize + 1024, 1024 * 1024) });
      if (blob.status === 0 && blob.stdout.length === entry.byteSize && hex(blob.stdout) === entry.sha256) {
        pinnedBytes = blob.stdout;
        break;
      }
    }
    if (pinnedBytes === null) {
      rmSync(cacheRoot, { recursive: true, force: true });
      return null;
    }
    writeFileSync(path.join(cacheDirectory, entry.sha256), pinnedBytes);
  }
  return cacheRoot;
};
const localCandidateCacheRoot = seedLocalCandidateInputCache();
if (localCandidateCacheRoot) process.once("exit", () => rmSync(localCandidateCacheRoot, { recursive: true, force: true }));
const spawnFailureMessage = (label, result) => {
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
  const offlineHint = /CANDIDATE_INPUT_FETCH_FAILED|CANDIDATE_INPUT_BASE_URL_REQUIRED/u.test(output)
    ? "\nPinned candidate inputs are unavailable offline; seed the local cache or set EASYSUBWAY_DATA_PACK_BASE_URL."
    : "";
  return `${label} failed (exit=${result.status ?? result.signal})${offlineHint}\n${output}`;
};
const BOT_ENV = {
  CI: "true",
  GITHUB_WORKFLOW: "Seoul Current Accessibility Refresh",
  GITHUB_EVENT_NAME: "schedule",
  GITHUB_REF: "refs/heads/main",
  ALLOW_UPDATE_GOLDEN_IN_BOT: "1",
};
const OTHER_CI_ENV = {
  CI: "true",
  GITHUB_WORKFLOW: "data-ci.yml",
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_REF: "refs/pull/1/merge",
};
const cleanEnv = (overrides) => {
  const env = { ...process.env };
  for (const key of ["CI", "GITHUB_WORKFLOW", "GITHUB_EVENT_NAME", "GITHUB_REF", "ALLOW_UPDATE_GOLDEN_IN_BOT", "UPDATE_GOLDEN", "NODE_TEST_CONTEXT"]) delete env[key];
  return {
    ...env,
    EASYSUBWAY_DATA_PACK_BASE_URL: "https://example.invalid",
    ...(localCandidateCacheRoot ? { TMPDIR: localCandidateCacheRoot } : {}),
    ...overrides,
  };
};
const preserveGolden = (run) => {
  const original = readFileSync(goldenPath);
  try {
    return run();
  } finally {
    if (!readFileSync(goldenPath).equals(original)) writeFileSync(goldenPath, original);
  }
};
const BOT_CONTEXT_VIOLATIONS = [
  { ...BOT_ENV, ALLOW_UPDATE_GOLDEN_IN_BOT: undefined },
  { ...BOT_ENV, GITHUB_WORKFLOW: "seoul-current-accessibility-refresh.yml" },
  { ...BOT_ENV, GITHUB_EVENT_NAME: "pull_request" },
  { ...BOT_ENV, GITHUB_REF: "refs/heads/feature" },
];
test("Seoul refresh workflow is due-only, main-only, collector-retry, OCI registration pushing directly to main", () => {
  assert.ok(existsSync(workflowPath));
  const yml = readFileSync(workflowPath, "utf8");
  assert.match(yml, /cron: "31 \*\/2 \* \* \*"/);
  assert.match(yml, /github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'workflow_dispatch' \|\| vars\.MONOREPO_SCHEDULED_AUTOMATION_ENABLED == 'true'\)/);
  assert.match(yml, /cancel-in-progress: false/);
  assert.match(yml, /mkdir -p "\$\{RUNNER_TEMP\}\/seoul-current-accessibility-refresh\/\$\{GITHUB_RUN_ID\}"/);
  assert.match(yml, /decide-current-seoul-accessibility-refresh\.mjs/);
  assert.match(yml, /run-current-seoul-accessibility-registration\.mjs[^\n]+--phase collect/);
  assert.match(yml, /Commit and push Seoul accessibility refresh[\s\S]*GH_TOKEN: \$\{\{ secrets\.AUTOMATION_PUSH_TOKEN \}\}[\s\S]*git add -- "\$\{untracked\[0\]\}"[\s\S]*git diff --cached --name-only --diff-filter=ACMR[\s\S]*git push origin HEAD:main/);
  assert.match(yml, /Refresh Seoul accessibility snapshot/);
  assert.match(yml, /source-inventory\.json/);
  assert.match(yml, /source-snapshots\.json/);
  assert.match(yml, /capital-pilot-production-source-input\.json/);
  assert.doesNotMatch(yml, /aws|s3:|fallback|automerge|pull-requests:\s*write|issues:\s*write|create-github-app-token|gh pr create|automation\/|gh workflow run|git add -A|git add \./i);
});

test("pending full fan-in cannot reach a Seoul refresh side effect", () => {
  const yml = readFileSync(workflowPath, "utf8");
  for (const name of [
    "Validate provider configuration",
    "Collect current snapshot",
    "Publish and register Seoul accessibility snapshot",
    "Refresh coverage golden hash",
    "Commit and push Seoul accessibility refresh",
  ]) {
    const start = yml.indexOf(`      - name: ${name}\n`);
    assert.notEqual(start, -1, `missing workflow step: ${name}`);
    const end = yml.indexOf("\n      - name: ", start + 1);
    const body = yml.slice(start, end === -1 ? yml.length : end);
    assert.match(body, /\n\s+if: \$\{\{[^\n]+steps\.decision\.outputs\.state/);
    assert.doesNotMatch(body, /PENDING_FULL_FAN_IN|outputs\.state\s*!=/);
  }
});

test("Seoul refresh workflow ends at ledger registration and never commits candidate-side outputs (#862 결정 C)", () => {
  const yml = readFileSync(workflowPath, "utf8");
  for (const candidateSide of ["candidate-build-spec.json", "release-request.json", "hash-evidence.json"]) {
    assert.equal(yml.includes(candidateSide), false, `${candidateSide} belongs to the nationwide candidate refresh`);
  }
  // 변경 파일은 정확히 5개다. 4개는 서울 갱신 산출물이고, 5번째는 4단계에서
  // 추가된 정본 해시 골든 파일이다.
  assert.equal((yml.match(/\[\[ "\$\(wc -l <<< "\$\{changed\}" \| tr -d ' '\)" == "5" \]\]/g) ?? []).length, 1);
});

test("Seoul refresh uses solo permissions and runs failure summary last", () => {
  const yml = readFileSync(workflowPath, "utf8");
  assert.match(yml, /\n    permissions:\n      actions: read\n      contents: write\n/);
  const step = (name) => {
    const start = yml.indexOf(`      - name: ${name}\n`);
    assert.notEqual(start, -1, `missing workflow step: ${name}`);
    const end = yml.indexOf("\n      - name: ", start + 1);
    return yml.slice(start, end === -1 ? yml.length : end);
  };
  const decision = step("Read due state");
  assert.match(decision, /decide-current-seoul-accessibility-refresh\.mjs/);
  assert.doesNotMatch(decision, /gh run list|collect-automation-prs|claim-orphans/);
  const report = step("Report refresh failure summary");
  assert.match(report, /node tools\/ci\/report-refresh-failure\.mjs --workflow seoul-current-accessibility-refresh\.yml/);
  assert.equal(yml.lastIndexOf("      - name: "), yml.indexOf("      - name: Report refresh failure summary\n"));
});

// #995 F1: 수집과 게시·등록을 다른 step으로 나눠야 실패 시 OCI 게시 전후 경계를 분리할 수 있다.
test("Seoul collection and publication are separate steps that share the observation name", () => {
  const yml = readFileSync(workflowPath, "utf8");
  const stepOf = (name) => {
    const start = yml.indexOf(`      - name: ${name}\n`);
    assert.notEqual(start, -1, `missing workflow step: ${name}`);
    const end = yml.indexOf("\n      - name: ", start + 1);
    return yml.slice(start, end === -1 ? yml.length : end);
  };
  const collect = stepOf("Collect current snapshot");
  const publish = stepOf("Publish and register Seoul accessibility snapshot");
  assert.match(collect, /run-current-seoul-accessibility-registration\.mjs --observation-name "refresh-\$\{GITHUB_RUN_ID\}" --receipt "\$\{SEOUL_REFRESH_RECEIPT\}" --phase collect/);
  assert.match(publish, /run-current-seoul-accessibility-registration\.mjs --observation-name "refresh-\$\{GITHUB_RUN_ID\}" --receipt "\$\{SEOUL_REFRESH_RECEIPT\}" --phase publish/);
  for (const body of [collect, publish]) {
    assert.match(body, /DATA_GO_KR_SERVICE_KEY: \$\{\{ secrets\.DATA_GO_KR_SERVICE_KEY \}\}/);
    assert.match(body, /\[\[ "\$\(git rev-parse HEAD\)" == "\$\{SEOUL_REFRESH_MAIN_SHA\}" \]\]/);
    assert.match(body, /\n        if: \$\{\{ \(steps\.decision\.outputs\.state == 'DUE' \|\| steps\.decision\.outputs\.state == 'EXPIRED'\) && steps\.main_guard\.outputs\.current == 'true' \}\}\n/);
  }
  assert.match(publish, /git ls-remote origin refs\/heads\/main/);
  const at = (name) => yml.indexOf(`      - name: ${name}\n`);
  assert.ok(
    at("Prepare paths") < at("Check main did not move before collection")
    && at("Check main did not move before collection") < at("Open home object storage relay")
    && at("Open home object storage relay") < at("Collect current snapshot")
    && at("Collect current snapshot") < at("Publish and register Seoul accessibility snapshot")
    && at("Publish and register Seoul accessibility snapshot") < at("Commit and push Seoul accessibility refresh"),
  );
  assert.equal(yml.includes("Collect and bind current snapshot"), false);
});

test("Seoul refresh guards main movement before collection, publish, and push with notice+exit 0 while surfacing skipped EXPIRED runs", () => {
  const { steps, step } = loadWorkflow(root, "seoul-current-accessibility-refresh.yml");
  assertNoExpressionInRunScripts({ steps, file: "seoul-current-accessibility-refresh.yml" });

  const mainGuard = step("Check main did not move before collection");
  assert.equal(mainGuard.id, "main_guard");
  assert.equal(ifCondition(mainGuard), "${{ steps.decision.outputs.state == 'DUE' || steps.decision.outputs.state == 'EXPIRED' }}");
  assert.equal(mainGuard.env.GH_TOKEN, "${{ github.token }}");
  assert.match(mainGuard.run, /git ls-remote origin refs\/heads\/main \| cut -f1/u);
  assert.match(mainGuard.run, /\[\[ "\$\{remote_main\}" =~ \^\[0-9a-f\]\{40\}\$ \]\]/u);
  assert.match(mainGuard.run, /::notice title=Seoul accessibility refresh::main moved/u);
  assert.match(mainGuard.run, /echo "current=false" >> "\$\{GITHUB_OUTPUT\}"\n\s*exit 0/u);
  assert.match(mainGuard.run, /echo "current=true" >> "\$\{GITHUB_OUTPUT\}"/u);

  const publish = step("Publish and register Seoul accessibility snapshot");
  assert.equal(publish.id, "publish");
  assert.match(publish.run, /git ls-remote origin refs\/heads\/main \| cut -f1/u);
  assert.match(publish.run, /\[\[ "\$\{remote_main\}" =~ \^\[0-9a-f\]\{40\}\$ \]\]/u);
  assert.match(publish.run, /::notice title=Seoul accessibility refresh::main moved/u);
  assert.match(publish.run, /echo "published=false" >> "\$\{GITHUB_OUTPUT\}"\n\s*exit 0/u);
  assert.match(publish.run, /echo "published=true" >> "\$\{GITHUB_OUTPUT\}"/u);

  const golden = step("Refresh coverage golden hash");
  const push = step("Commit and push Seoul accessibility refresh");
  assert.equal(push.id, "push");
  const expectedPostPublishCondition = "${{ (steps.decision.outputs.state == 'DUE' || steps.decision.outputs.state == 'EXPIRED') && steps.main_guard.outputs.current == 'true' && steps.publish.outputs.published == 'true' }}";
  assert.equal(ifCondition(golden), expectedPostPublishCondition);
  assert.equal(ifCondition(push), expectedPostPublishCondition);
  assert.match(push.run, /::notice title=Seoul accessibility refresh::main moved/u);
  assert.match(push.run, /echo "pushed=false" >> "\$\{GITHUB_OUTPUT\}"\n\s*exit 0/u);
  assert.match(push.run, /echo "pushed=true" >> "\$\{GITHUB_OUTPUT\}"/u);

  const expiredSurface = step("Surface an expired refresh skipped by main movement");
  const surfaceCond = ifCondition(expiredSurface);
  assert.match(expiredSurface.run, /::error title=Seoul accessibility refresh::/u);
  assert.match(expiredSurface.run, /\nexit 1$/u);
  assert.equal(
    evaluateGithubExpression(surfaceCond, {
      steps: { decision: { outputs: { state: "EXPIRED" } }, "main_guard": { outputs: { current: "false" } }, publish: { outputs: {} }, push: { outputs: {} } },
    }),
    true,
    "EXPIRED skipped before collection must fail and trigger failure alert",
  );
  assert.equal(
    evaluateGithubExpression(surfaceCond, {
      steps: { decision: { outputs: { state: "EXPIRED" } }, "main_guard": { outputs: { current: "true" } }, publish: { outputs: { published: "false" } }, push: { outputs: {} } },
    }),
    true,
    "EXPIRED skipped before publish must fail and trigger failure alert",
  );
  assert.equal(
    evaluateGithubExpression(surfaceCond, {
      steps: { decision: { outputs: { state: "EXPIRED" } }, "main_guard": { outputs: { current: "true" } }, publish: { outputs: { published: "true" } }, push: { outputs: { pushed: "false" } } },
    }),
    true,
    "EXPIRED skipped before push must fail and trigger failure alert",
  );
  assert.equal(
    evaluateGithubExpression(surfaceCond, {
      steps: { decision: { outputs: { state: "EXPIRED" } }, "main_guard": { outputs: { current: "true" } }, publish: { outputs: { published: "true" } }, push: { outputs: { pushed: "true" } } },
    }),
    false,
    "EXPIRED that successfully pushed does not trip skipped-expired failure",
  );
  assert.equal(
    evaluateGithubExpression(surfaceCond, {
      steps: { decision: { outputs: { state: "DUE" } }, "main_guard": { outputs: { current: "false" } }, publish: { outputs: {} }, push: { outputs: {} } },
    }),
    false,
    "DUE skipped by main movement exits 0 with notice only",
  );
  const stepNames = steps().map(({ name }) => name);
  assert.ok(stepNames.indexOf("Commit and push Seoul accessibility refresh") < stepNames.indexOf(expiredSurface.name));
  assert.ok(stepNames.indexOf(expiredSurface.name) < stepNames.indexOf("Upload sanitized evidence"));
});

const WORST_CASE_PAGES = 10;

// #1326 (Refs #870): 일시 오류 재시도는 수집기 안에서만, 최대 3번 시도로 한정한다. workflow는 재시도를 늘리거나 감싸지 않는다.
test("Seoul refresh retries only inside the collector: attempt cap 3, no unbounded shell retry, worst case fits the job timeout", () => {
  const yml = readFileSync(workflowPath, "utf8");
  assert.equal(MAX_REQUEST_ATTEMPTS, 3);
  assert.doesNotMatch(yml, /--request-attempts/, "workflow must not override the collector attempt cap");
  assert.doesNotMatch(yml, /\bretry\b|--retries|\buntil\b|while true|for attempt|nick-fields\/retry/i, "no workflow-level retry or loop around the collector");
  // 요청 하나의 최악 시간 = 시도 수 × 요청 timeout + (시도 수 - 1) × Retry-After cap. page 10개(현재 행 865개의 10배 이상)까지 job timeout의 절반 안에 들어와야 한다.
  const worstCaseRequestMs = MAX_REQUEST_ATTEMPTS * DEFAULT_REQUEST_TIMEOUT_MS + (MAX_REQUEST_ATTEMPTS - 1) * RETRY_CAP_DELAY_MS;
  const timeoutMs = Number(/timeout-minutes: (\d+)/.exec(yml)[1]) * 60_000;
  assert.ok(WORST_CASE_PAGES * worstCaseRequestMs < timeoutMs / 2, `${WORST_CASE_PAGES * worstCaseRequestMs} ms must stay under half of the ${timeoutMs} ms job timeout`);
});

test("Seoul refresh golden update step passes the explicit bot allowance without bypassing CI", () => {
  const yml = readFileSync(workflowPath, "utf8");
  const start = yml.indexOf("      - name: Refresh coverage golden hash\n");
  assert.notEqual(start, -1);
  const end = yml.indexOf("\n      - name: ", start + 1);
  const step = yml.slice(start, end === -1 ? yml.length : end);
  assert.match(step, /\n          ALLOW_UPDATE_GOLDEN_IN_BOT: "1"\n/);
  assert.doesNotMatch(step, /\bCI:\s*"?false"?/);
});

test("golden update expected workflow value matches the workflow's declared name", () => {
  const yml = readFileSync(workflowPath, "utf8");
  const declaredName = /^name:\s*(.+?)\s*$/m.exec(yml)?.[1]?.replace(/^["']|["']$/g, "");
  assert.equal(declaredName, BOT_ENV.GITHUB_WORKFLOW);
});

test("golden update script rejects general CI but allows the Seoul refresh bot context", () => {
  const rejected = spawnSync(process.execPath, [goldenUpdateScript, "--update"], {
    cwd: root,
    env: cleanEnv(OTHER_CI_ENV),
    encoding: "utf8",
  });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /UPDATE_GOLDEN must not run in CI/);

  for (const context of BOT_CONTEXT_VIOLATIONS) {
    const env = cleanEnv(context);
    for (const [key, value] of Object.entries(context)) if (value === undefined) delete env[key];
    const result = spawnSync(process.execPath, [goldenUpdateScript, "--update"], { cwd: root, env, encoding: "utf8" });
    assert.equal(result.status, 1, JSON.stringify(context));
    assert.match(result.stderr, /UPDATE_GOLDEN must not run in CI/);
  }

  const allowed = preserveGolden(() =>
    spawnSync(process.execPath, [goldenUpdateScript, "--update"], {
      cwd: root,
      env: cleanEnv(BOT_ENV),
      encoding: "utf8",
    }),
  );
  assert.equal(allowed.status, 0, spawnFailureMessage("golden update script in bot context", allowed));
  assert.match(allowed.stdout, /coverage golden unchanged|coverage golden updated/);
});

test("golden parity test rejects UPDATE_GOLDEN in general CI but allows the Seoul refresh bot context", () => {
  const runParity = (env) =>
    spawnSync(
      process.execPath,
      ["--test", "--test-name-pattern=분할 전 정본 SHA-256", goldenParityTest],
      { cwd: root, env: cleanEnv({ ...env, UPDATE_GOLDEN: "1" }), encoding: "utf8" },
    );
  const expectRejected = (env) => {
    const rejected = runParity(env);
    assert.notEqual(rejected.status, 0, spawnFailureMessage("golden parity test rejection", rejected));
    assert.match(`${rejected.stdout}\n${rejected.stderr}`, /UPDATE_GOLDEN must not run in CI/);
  };

  expectRejected(OTHER_CI_ENV);
  expectRejected({ ...OTHER_CI_ENV, ALLOW_UPDATE_GOLDEN_IN_BOT: "1" });
  for (const context of BOT_CONTEXT_VIOLATIONS) {
    const env = { ...context };
    for (const [key, value] of Object.entries(env)) if (value === undefined) delete env[key];
    expectRejected(env);
  }

  const allowed = preserveGolden(() => runParity(BOT_ENV));
  assert.equal(allowed.status, 0, spawnFailureMessage("golden parity test in bot context", allowed));
});
