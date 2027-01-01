import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const CANDIDATE_BOUND_PATH_FILES = [
  "tools/datapack/candidate-bound-paths.mjs",
  "tools/datapack/lib/candidate-bound-paths.mjs",
  "tools/datapack/release/nationwide-candidate-input-manifest.json",
];

async function installCandidateBoundPaths(root) {
  for (const relative of CANDIDATE_BOUND_PATH_FILES) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), readFileSync(relative));
  }
}

const yml = readFileSync(new URL("../../.github/workflows/datapack-release-cross-repo-chain.yml", import.meta.url), "utf8");

// F3: 기본은 꺼짐이다. 메인 세션이 설정 변경을 적용한 뒤 저장소 변수를 'true'로 켤 때만 job이 실행된다.
// 시작 경로는 둘이다(data#1158). (1) 사람이 띄운 RC의 workflow_run, (2) RC chain이 GITHUB_TOKEN으로 띄운 RC는 workflow_run을 만들지 않으므로
// RC chain이 RC 완료 뒤 이 workflow를 workflow_dispatch한다. (2)는 이 run을 시작한 행위자가 허용 목록일 때만 인정한다.
// 행위자 판정은 forgeable한 github 컨텍스트가 아니라 identify step이 API로 다시 읽은 값으로 한다(SonarCloud githubactions:S8232).
const RC_GUARD = "    if: ${{ "
  + "vars.DATAPACK_CROSS_REPO_CHAIN_ENABLED == 'true' && ("
  + "(github.event_name == 'workflow_run' && github.event.workflow_run.conclusion == 'success' && github.event.workflow_run.event == 'workflow_dispatch' "
  + "&& github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository "
  + "&& github.event.workflow_run.path == '.github/workflows/datapack-release.yml' "
  + "&& github.event.workflow_run.display_title == 'Data Pack Release (release-candidate)') "
  + "|| (github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main')) }}";
const FAILURE_GUARD = "    if: ${{ "
  + "vars.DATAPACK_CROSS_REPO_CHAIN_ENABLED == 'true' && "
  + "github.event.workflow_run.conclusion == 'failure' && github.event.workflow_run.event == 'workflow_dispatch' "
  + "&& github.event.workflow_run.head_branch == 'main' && github.event.workflow_run.head_repository.full_name == github.repository "
  + "&& github.event.workflow_run.path == '.github/workflows/datapack-release.yml' "
  + "&& (github.event.workflow_run.display_title == 'Data Pack Release (release-candidate)' || github.event.workflow_run.display_title == 'Data Pack Release (production-publish)') }}";
const CHAIN_GUARD = "    if: ${{ needs.identify.outputs.rc == 'true' }}";
const NOTIFY_GUARD = "    if: ${{ always() && (needs.identify.result == 'failure' || needs.identify.result == 'cancelled' || (needs.identify.outputs.rc == 'true' && (needs.chain.result == 'failure' || needs.chain.result == 'cancelled'))) }}";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");

function stepBody(name) {
  const begin = yml.indexOf(`      - name: ${name}\n`);
  assert.notEqual(begin, -1, `missing workflow step: ${name}`);
  const end = yml.indexOf("\n      - name: ", begin + 1);
  return yml.slice(begin, end === -1 ? yml.length : end);
}

function stepScript(name) {
  const body = stepBody(name);
  const marker = "\n        run: |\n";
  const begin = body.indexOf(marker);
  assert.notEqual(begin, -1, `step has no run block: ${name}`);
  return runLines(body.slice(begin + marker.length)).map((line) => line.replace(/^ {10}/u, "")).join("\n");
}

// step 본문 뒤에 다른 job이 이어질 수 있으므로 run 블록(10칸 이상 들여쓰기·빈 줄)까지만 자른다.
function runLines(text) {
  const lines = text.split("\n");
  const end = lines.findIndex((line) => line !== "" && !/^ {10}/u.test(line));
  return end === -1 ? lines : lines.slice(0, end);
}

async function runStep(name, env, ghScript = null, files = {}) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cross-repo-chain-"));
  try {
    const output = path.join(directory, "github-output");
    const summary = path.join(directory, "step-summary");
    const githubEnv = path.join(directory, "github-env");
    await writeFile(output, "");
    await writeFile(summary, "");
    await writeFile(githubEnv, "");
    for (const [fileName, content] of Object.entries(files)) await writeFile(path.join(directory, fileName), content);
    let PATH = process.env.PATH;
    if (ghScript !== null) {
      await writeFile(path.join(directory, "gh"), `#!/bin/sh\n${ghScript}\n`);
      await chmod(path.join(directory, "gh"), 0o755);
      PATH = `${directory}:${PATH}`;
    }
    const result = spawnSync("/bin/bash", ["-e", "-c", stepScript(name)], {
      encoding: "utf8",
      cwd: ROOT,
      env: { PATH, HOME: process.env.HOME, GITHUB_OUTPUT: output, GITHUB_ENV: githubEnv, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: directory, ...env },
    });
    return { ...result, directory, output: await readFile(output, "utf8"), summary: await readFile(summary, "utf8"), githubEnv: await readFile(githubEnv, "utf8") };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function jobBlock(name) {
  const begin = yml.indexOf(`\n  ${name}:\n`);
  assert.notEqual(begin, -1, `missing job: ${name}`);
  const rest = yml.slice(begin + 1);
  const next = rest.slice(1).search(/\n  [a-z][a-z-]*:\n/u);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

test("the chain reacts only to a main workflow_dispatch Data Pack Release run of this repository, by its mode (#932, data#1084)", () => {
  assert.match(yml, /^on:\n  workflow_run:\n    workflows: \["Data Pack Release"\]\n    types: \[completed\]\n  workflow_dispatch:\n    inputs:\n      rc_run_id:\n        description: [^\n]+\n        required: true\n        type: string\n\n/mu);
  assert.doesNotMatch(yml, /\n  (schedule|push|pull_request|pull_request_target|repository_dispatch):/u);
  // 읽기 권한도 workflow 전체가 아니라 job마다 준다(SonarCloud githubactions:S8264).
  assert.match(yml, /\npermissions: \{\}\n/u);
  assert.match(jobBlock("identify"), /\n    permissions:\n      actions: read\n      contents: read\n/u);
  // App 토큰 경로 앞의 유일한 장벽이므로 guard 전체를 정확히 고정한다(&&를 ||로 바꾸는 변이가 잡혀야 한다).
  assert.deepEqual(yml.split("\n").filter((line) => line.startsWith("    if: ")), [RC_GUARD, CHAIN_GUARD, NOTIFY_GUARD, FAILURE_GUARD]);
  assert.match(jobBlock("identify"), new RegExp(`\\n${RC_GUARD.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\n`, "u"));
  assert.match(jobBlock("chain"), /\n    needs: identify\n/u);
  assert.match(jobBlock("chain"), new RegExp(`\\n${CHAIN_GUARD.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}\\n`, "u"));
  assert.match(jobBlock("notify-chain-failure"), /\n    needs: \[identify, chain\]\n/u);
  assert.match(jobBlock("notify-chain-failure"), /\n    permissions: \{\}\n/u);
  assert.match(jobBlock("notify-chain-failure"), /SLACK_RELEASE_WEBHOOK_URL: \$\{\{ secrets\.SLACK_RELEASE_WEBHOOK_URL \}\}/u);
  assert.match(jobBlock("notify-chain-failure"), /uses: slackapi\/slack-github-action@[0-9a-f]{40}/u);
  assert.doesNotMatch(yml, /ref: \$\{\{ github\.event\.workflow_run/u);
  assert.doesNotMatch(yml, /continue-on-error/u);
  // 행위자는 forgeable한 컨텍스트 값이 아니라 API로 다시 읽은 기록으로만 판정한다(SonarCloud githubactions:S8232).
  assert.doesNotMatch(yml, /\$\{\{[^}]*github\.(triggering_)?actor/u);
});

test("every dispatch uses the workflow GITHUB_TOKEN; no app token, app secret or other secret reaches the chain job", () => {
  assert.doesNotMatch(yml, /create-github-app-token|EASYSUBWAY_RELEASE_APP/u);
  assert.doesNotMatch(jobBlock("chain"), /\$\{\{ secrets\./u);
  for (const name of [
    "Plan the chain from the release candidate commit", "Run the hub compatibility and promotion gates", "Publish the data pack to production",
    "Download the published route bundle descriptor", "Deploy the release to the home server",
    "Refresh the GitOps journey runtime descriptor",
  ]) {
    assert.match(stepBody(name), /\n        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}\n/u, name);
  }
  // 토큰은 env로만 들어가고, run 스크립트에는 expression이 직접 쓰이지 않는다.
  for (const block of yml.split("\n      - name: ").slice(1)) {
    const afterRun = block.split("\n        run: ")[1];
    if (afterRun === undefined) continue;
    const script = afterRun.startsWith("|\n") ? runLines(afterRun.slice(2)).join("\n") : afterRun.split("\n")[0];
    assert.doesNotMatch(script, /\$\{\{/u);
  }
});

test("the chain job runs the stages in order, serializes itself and leaves a failed deploy to the deploy script's own rollback", () => {
  const chain = jobBlock("chain");
  const order = [
    "Plan the chain from the release candidate commit", "Run the hub compatibility and promotion gates", "Publish the data pack to production",
    "Download the published route bundle descriptor", "Deploy the release to the home server",
    "Refresh the GitOps journey runtime descriptor", "Verify the public release",
    "Upload the chain state", "Report the chain failure summary",
  ].map((name) => chain.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1), "all stages exist");
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(chain, /\n    concurrency:\n      group: datapack-release-chain\n      cancel-in-progress: false\n/u);
  assert.match(chain, /\n    timeout-minutes: 150\n/u);
  assert.match(chain, /\n    permissions:\n      actions: write\n      contents: read\n/u);
  assert.doesNotMatch(yml, /\bissues:\s*write\b/u);
  for (const stage of ["plan", "hub-gates", "publish", "deploy", "gitops-refresh", "verify"]) {
    assert.equal(chain.split(`node tools/ci/datapack-release-chain.mjs ${stage} --state "\${RUNNER_TEMP}/chain-state.json"`).length - 1, 1, stage);
  }
  for (const removed of ["select-deploy", "rollback", "PREVIEW"]) assert.equal(chain.includes(removed), false, removed);
  assert.match(stepBody("Upload the chain state"), /if: \$\{\{ always\(\) \}\}/u);
  // 실패 보고는 마지막 step이고 failure()에서만 돈다.
  const report = stepBody("Report the chain failure summary");
  assert.match(report, /if: \$\{\{ failure\(\) \}\}/u);
  assert.ok(report.includes('node tools/ci/report-refresh-failure.mjs --workflow datapack-release-cross-repo-chain.yml --repository "${GITHUB_REPOSITORY}" --run-id "${GITHUB_RUN_ID}"'));
  // 발행·배포 단계가 쓰는 공개 URL은 저장소 변수에서만 온다.
  assert.match(chain, /CHAIN_API_BASE_URL: \$\{\{ vars\.DEPLOY_PUBLIC_API_BASE_URL \}\}/u);
  assert.match(chain, /CHAIN_DATAPACK_BASE_URL: \$\{\{ vars\.OCI_SERVER_ROUTE_PUBLIC_BASE_URL \}\}/u);
  assert.match(chain, /CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: \$\{\{ vars\.OCI_SERVER_ROUTE_PUBLIC_BASE_URL \}\}/u);
});

test("a failed release-candidate or production-publish run is reported in the workflow summary", () => {
  const job = jobBlock("report-release-failure");
  assert.match(job, /\n    permissions:\n      contents: read\n/u);
  assert.match(job, /FAILED_RUN_ID: \$\{\{ github\.event\.workflow_run\.id \}\}/u);
  assert.match(job, /SLACK_RELEASE_WEBHOOK_URL: \$\{\{ secrets\.SLACK_RELEASE_WEBHOOK_URL \}\}/u);
  assert.match(job, /uses: slackapi\/slack-github-action@[0-9a-f]{40}/u);
  assert.ok(job.includes('--workflow datapack-release-cross-repo-chain.yml --repository "${GITHUB_REPOSITORY}" --run-id "${FAILED_RUN_ID}"'));
});

test("only a run with exactly one unexpired RC candidate artifact of the same run and head commit is dispatched (F2)", async () => {
  const runId = 37109648483;
  const headSha = "a".repeat(40);
  // workflow_run 경로는 이벤트의 head_sha를 함께 주고, workflow_dispatch 경로는 비운다(둘 다 API로 다시 읽은 값으로 판정한다).
  // GITHUB_RUN_ID는 이 체인 run 자신이다(RC run과 다른 번호). workflow_dispatch 경로만 이 run의 시작 행위자를 API로 읽는다.
  const env = { GITHUB_REPOSITORY: "AquilaXk/easysubway", GITHUB_RUN_ID: "5555", EVENT_NAME: "workflow_run", RUN_ID: String(runId), EVENT_HEAD_SHA: headSha, GH_TOKEN: "test" };
  const dispatchEnv = { ...env, EVENT_NAME: "workflow_dispatch", EVENT_HEAD_SHA: "" };
  const artifact = (overrides = {}) => ({
    id: 11269456267, name: `easysubway-datapack-candidate-${runId}`, expired: false,
    workflow_run: { id: runId, head_sha: headSha }, ...overrides,
  });
  const runRecord = (actor, overrides = {}) => ({
    path: ".github/workflows/datapack-release.yml", event: "workflow_dispatch", head_branch: "main",
    head_repository: { full_name: "AquilaXk/easysubway" }, display_title: "Data Pack Release (release-candidate)",
    conclusion: "success", head_sha: headSha, created_at: "2026-10-11T04:30:00Z", triggering_actor: { login: actor }, ...overrides,
  });
  // 가짜 gh: artifact 조회는 payload를, 그 밖의 run 조회는 run 기록을 답한다. 판정은 이벤트 값이 아니라 이 API 응답이 근거다.
  // 같은 RC로 이미 시작된 체인 run(F3)은 목록 API(prior)와 그 run의 job 목록(jobs, run id별)으로 답한다.
  const ghWith = (record, payload, starter = "github-actions[bot]", prior = [], jobs = {}) => `case "$*" in
*"/artifacts"*) cat <<'JSON'
${JSON.stringify(payload)}
JSON
;;
*"datapack-release-cross-repo-chain.yml/runs"*) cat <<'JSON'
${JSON.stringify({ workflow_runs: prior })}
JSON
;;
${Object.entries(jobs).map(([id, list]) => `*"/runs/${id}/jobs"*) cat <<'JSON'\n${JSON.stringify({ jobs: list })}\nJSON\n;;`).join("\n")}
*"/runs/5555"*) echo '${starter}' ;;
*) cat <<'JSON'
${JSON.stringify(record)}
JSON
;;
esac`;
  const ghAs = (actor, payload) => ghWith(runRecord(actor), payload);
  const gh = (payload) => ghAs("github-actions[bot]", payload);
  const ok = { total_count: 1, artifacts: [artifact()] };
  const chainRun = (id, status, conclusion = null, title = `chain rc=${runId}`) => ({ id, status, conclusion, display_title: title });
  const withPrior = (prior, jobs = {}) => ghWith(runRecord("github-actions[bot]"), ok, "github-actions[bot]", prior, jobs);
  const started = `rc=true\nrun_id=${runId}\nhead_sha=${headSha}\n`;
  const candidate = await runStep("Identify the release-candidate run", env, gh(ok));
  assert.equal(candidate.status, 0, candidate.stderr);
  assert.equal(candidate.output, started);
  assert.match(candidate.summary, /37109648483/u);
  // workflow_dispatch 경로: 이벤트 값 없이 입력 run id만으로 같은 판정을 한다. head_sha는 API 기록에서 온다.
  const handedOver = await runStep("Identify the release-candidate run", dispatchEnv, gh(ok));
  assert.equal(handedOver.status, 0, handedOver.stderr);
  assert.equal(handedOver.output, started);
  const handedOverByOwner = await runStep("Identify the release-candidate run", dispatchEnv, ghWith(runRecord("github-actions[bot]"), ok, "AquilaXk"));
  assert.equal(handedOverByOwner.output, started);
  // 체인 run을 시작한 행위자가 허용 목록 밖이면 RC가 완전해도 체인을 시작하지 않는다(job `if`가 아니라 API로 읽은 값으로 판정한다).
  for (const starter of ["write-collaborator", "AquilaXk-evil", "aquilaxk", "github-actions", "easysubway-release-chain[bot]", ""]) {
    const denied = await runStep("Identify the release-candidate run", dispatchEnv, ghWith(runRecord("github-actions[bot]"), ok, starter));
    assert.equal(denied.status, 0, `${starter}: ${denied.stderr}`);
    assert.equal(denied.output, "rc=false\n", starter);
    assert.match(denied.summary, /허용되지 않은 행위자가 dispatch/u, starter);
    // workflow_run 경로는 이 run의 시작 행위자를 보지 않는다(시스템이 띄운 run이다). RC run의 행위자만 판정한다.
    const viaEvent = await runStep("Identify the release-candidate run", env, ghWith(runRecord("github-actions[bot]"), ok, starter));
    assert.equal(viaEvent.output, started, starter);
  }
  const owner = await runStep("Identify the release-candidate run", env, ghAs("AquilaXk", ok));
  assert.equal(owner.output, started);
  // 허용 목록 밖 행위자(유사 이름·대소문자·빈 값 포함)가 dispatch한 RC는 후보 artifact가 완전해도 체인을 시작하지 않는다.
  for (const actor of ["write-collaborator", "AquilaXk-evil", "aquilaxk", "github-actions", "github-actions[bot]x", "easysubway-release-chain[bot]", ""]) {
    for (const eventHeadSha of [headSha, ""]) {
      const denied = await runStep("Identify the release-candidate run", { ...env, EVENT_HEAD_SHA: eventHeadSha }, ghAs(actor, ok));
      assert.equal(denied.status, 0, `${actor}: ${denied.stderr}`);
      assert.equal(denied.output, "rc=false\n", actor);
      assert.match(denied.summary, /허용되지 않은 행위자/u, actor);
    }
  }
  const exploratory = await runStep("Identify the release-candidate run", env, gh({ total_count: 0, artifacts: [] }));
  assert.equal(exploratory.status, 0, exploratory.stderr);
  assert.equal(exploratory.output, "rc=false\n");
  assert.match(exploratory.summary, /시작하지 않는다/u);
  // 입력으로 받은 run id가 성공한 main의 이 저장소 RC가 아니면 조용히 건너뛰지 않고 실패한다(잘못된 handover는 이상이다).
  for (const [label, overrides] of [
    ["other workflow", { path: ".github/workflows/ci.yml" }],
    ["not dispatched", { event: "push" }],
    ["other branch", { head_branch: "feature" }],
    ["other repository", { head_repository: { full_name: "someone/easysubway" } }],
    ["publish run", { display_title: "Data Pack Release (production-publish)" }],
    ["failed run", { conclusion: "failure" }],
    ["unfinished run", { conclusion: null }],
    ["no head sha", { head_sha: "abc" }],
  ]) {
    for (const eventHeadSha of [headSha, ""]) {
      const result = await runStep("Identify the release-candidate run", { ...env, EVENT_HEAD_SHA: eventHeadSha }, ghWith(runRecord("github-actions[bot]", overrides), ok));
      assert.notEqual(result.status, 0, label);
      assert.equal(result.output, "", label);
    }
  }
  // F3: 같은 RC로 이미 진행된(성공했거나 진행 중인) 체인 run이 있으면 시작하지 않고 실패로 드러낸다. 두 시작 경로 모두 같다.
  const releaseChainJob = (conclusion) => [{ name: "Identify the release-candidate run", conclusion: "success" }, { name: "Release chain", conclusion }];
  for (const [label, scenarioEnv] of [["workflow_run", env], ["workflow_dispatch", dispatchEnv]]) {
    for (const [name, prior, jobs] of [
      ["earlier run in progress", [chainRun(5000, "in_progress")], {}],
      ["earlier run queued", [chainRun(5001, "queued")], {}],
      ["earlier run waiting on the chain lock", [chainRun(5002, "pending")], {}],
      ["completed run whose chain succeeded", [chainRun(5003, "completed", "success")], { 5003: releaseChainJob("success") }],
    ]) {
      const duplicate = await runStep("Identify the release-candidate run", scenarioEnv, withPrior(prior, jobs));
      assert.notEqual(duplicate.status, 0, `${label}: ${name}`);
      assert.equal(duplicate.output, "", `${label}: ${name}`);
      assert.match(duplicate.stderr, /duplicate/u, `${label}: ${name}`);
    }
    for (const [name, prior, jobs] of [
      ["no earlier run", [], {}],
      ["a later run in progress loses the tie, this earlier run wins", [chainRun(6000, "in_progress")], {}],
      ["completed run whose chain job was skipped", [chainRun(5003, "completed", "success")], { 5003: releaseChainJob("skipped") }],
      ["completed run that failed", [chainRun(5004, "completed", "failure")], {}],
      ["completed run that was cancelled", [chainRun(5005, "completed", "cancelled")], {}],
      ["another release candidate's chain run", [chainRun(5006, "in_progress", null, "chain rc=1")], {}],
      ["a run without the chain title", [chainRun(5007, "in_progress", null, "Data Pack Release Cross-Repository Chain")], {}],
    ]) {
      const fresh = await runStep("Identify the release-candidate run", scenarioEnv, withPrior(prior, jobs));
      assert.equal(fresh.status, 0, `${label}: ${name}: ${fresh.stderr}`);
      assert.equal(fresh.output, started, `${label}: ${name}`);
    }
  }
  // 이전 chain run 조회는 RC가 시작된 시각 이후로 한정하고, 목록을 못 읽으면 중복이 없다고 가정하지 않고 실패한다.
  const lookupFails = await runStep("Identify the release-candidate run", env, `case "$*" in\n*"datapack-release-cross-repo-chain.yml/runs"*) echo boom >&2; exit 1 ;;\n*) ${ghWith(runRecord("github-actions[bot]"), ok)} ;;\nesac`);
  assert.notEqual(lookupFails.status, 0);
  assert.equal(lookupFails.output, "");
  assert.match(stepScript("Identify the release-candidate run"), /-f "created=>=\$\{rc_created\}"/u);
  const movedHead = await runStep("Identify the release-candidate run", { ...env, EVENT_HEAD_SHA: "b".repeat(40) }, gh(ok));
  assert.notEqual(movedHead.status, 0);
  assert.equal(movedHead.output, "");
  for (const [label, payload] of [
    ["expired", { total_count: 1, artifacts: [artifact({ expired: true })] }],
    ["other head", { total_count: 1, artifacts: [artifact({ workflow_run: { id: runId, head_sha: "b".repeat(40) } })] }],
    ["other run", { total_count: 1, artifacts: [artifact({ workflow_run: { id: 1, head_sha: headSha } })] }],
    ["two artifacts", { total_count: 2, artifacts: [artifact(), artifact({ id: 2 })] }],
    ["inconsistent", { total_count: "1", artifacts: [] }],
  ]) {
    const result = await runStep("Identify the release-candidate run", env, gh(payload));
    assert.notEqual(result.status, 0, label);
    assert.equal(result.output, "", label);
  }
  const apiFailure = await runStep("Identify the release-candidate run", env, "echo boom >&2; exit 1");
  assert.notEqual(apiFailure.status, 0);
  assert.equal(apiFailure.output, "");
  const badRunId = await runStep("Identify the release-candidate run", { ...env, RUN_ID: "1;rm" }, gh({ total_count: 0, artifacts: [] }));
  assert.notEqual(badRunId.status, 0);
  assert.match(badRunId.stderr, /workflow_run id is invalid/u);
  const badSha = await runStep("Identify the release-candidate run", { ...env, EVENT_HEAD_SHA: "abc" }, gh({ total_count: 0, artifacts: [] }));
  assert.notEqual(badSha.status, 0);
  assert.match(badSha.stderr, /workflow_run head_sha is invalid/u);
  const identify = stepBody("Identify the release-candidate run");
  assert.match(identify, /node tools\/ci\/require-workflow-artifact\.mjs "\$\{response\}" "\$\{name\}" "\$\{RUN_ID\}" "\$\{head_sha\}"/u);
  // run id는 두 경로에서 오고, 이벤트의 head_sha는 API 기록과 대조하는 값일 뿐이다. 둘 다 expression이 아니라 env로만 스크립트에 들어간다.
  assert.match(yml, /RUN_ID: \$\{\{ github\.event\.workflow_run\.id \|\| inputs\.rc_run_id \}\}/u);
  assert.match(yml, /EVENT_HEAD_SHA: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/u);
  assert.match(jobBlock("identify"), /\n    outputs:\n      rc: \$\{\{ steps\.rc\.outputs\.rc \}\}\n      run_id: \$\{\{ steps\.rc\.outputs\.run_id \}\}\n      head_sha: \$\{\{ steps\.rc\.outputs\.head_sha \}\}\n/u);
  assert.match(jobBlock("chain"), /\n      RC_RUN_ID: \$\{\{ needs\.identify\.outputs\.run_id \}\}\n      RC_RUN_SHA: \$\{\{ needs\.identify\.outputs\.head_sha \}\}\n/u);
  assert.match(yml, /- uses: actions\/checkout@[0-9a-f]{40}\n        with:\n          persist-credentials: false\n/u);
  assert.doesNotMatch(yml, /ref: \$\{\{ github\.event\.workflow_run/u);
});

test("every chain run is named by the release-candidate run it was started for, so a duplicate start is detectable (data#1158 F2/F3)", () => {
  assert.match(yml, /\nrun-name: \$\{\{ format\('chain rc=\{0\}', github\.event\.workflow_run\.id \|\| inputs\.rc_run_id\) \}\}\n/u);
  assert.ok(yml.indexOf("\nrun-name:") < yml.indexOf("\non:\n"));
});

test("the descriptor download step accepts only a chain state with a valid publish artifact and exports the descriptor path", async () => {
  const fakeGh = `dir=""
while [ "$#" -gt 0 ]; do [ "$1" = "--dir" ] && dir="$2"; shift; done
mkdir -p "$dir/nested"
echo '{"descriptorSha256":"${"c".repeat(64)}"}' > "$dir/nested/server-route-bundle-publication-descriptor.json"`;
  const state = (publish) => JSON.stringify({ publish });
  const good = state({ runId: 7100, finalArtifact: { name: `easysubway-datapacks-${"a".repeat(40)}` } });
  const env = { GITHUB_REPOSITORY: "AquilaXk/easysubway", GH_TOKEN: "t" };
  const ok = await runStep("Download the published route bundle descriptor", env, fakeGh, { "chain-state.json": good });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.githubEnv, `PUBLISHED_DESCRIPTOR_FILE=${ok.directory}/published/nested/server-route-bundle-publication-descriptor.json\n`);
  const direct = await runStep("Download the published route bundle descriptor", env, fakeGh.replace('"$dir/nested"', '"$dir"').replace('$dir/nested/', '$dir/'), { "chain-state.json": good });
  assert.equal(direct.githubEnv, `PUBLISHED_DESCRIPTOR_FILE=${direct.directory}/published/server-route-bundle-publication-descriptor.json\n`);
  for (const [label, content] of [
    ["bad run id", state({ runId: "1;rm", finalArtifact: { name: `easysubway-datapacks-${"a".repeat(40)}` } })],
    ["bad artifact name", state({ runId: 7100, finalArtifact: { name: "other" } })],
    ["no publish state", "{}"],
  ]) {
    const denied = await runStep("Download the published route bundle descriptor", env, fakeGh, { "chain-state.json": content });
    assert.notEqual(denied.status, 0, label);
    assert.equal(denied.githubEnv, "", label);
  }
  const noDescriptor = await runStep("Download the published route bundle descriptor", env, "mkdir -p \"$RUNNER_TEMP/published\"", { "chain-state.json": good });
  assert.notEqual(noDescriptor.status, 0);
  assert.equal(noDescriptor.githubEnv, "");
  const twoDescriptors = await runStep("Download the published route bundle descriptor", env, `${fakeGh}\nmkdir -p "$dir/other" && cp "$dir/nested/server-route-bundle-publication-descriptor.json" "$dir/other/"`, { "chain-state.json": good });
  assert.notEqual(twoDescriptors.status, 0);
  assert.equal(twoDescriptors.githubEnv, "");
  // NO_CHANGE_VALID 발행 run은 새 디스크립터를 만들지 않으므로 디스크립터 없이 배포가 활성 디스크립터를 재사용한다.
  const decisionOnlyGh = (outcome) => `dir=""
while [ "$#" -gt 0 ]; do [ "$1" = "--dir" ] && dir="$2"; shift; done
mkdir -p "$dir"
echo '{"outcome":"${outcome}"}' > "$dir/final-release-decision.json"`;
  const noChange = await runStep("Download the published route bundle descriptor", env, decisionOnlyGh("NO_CHANGE_VALID"), { "chain-state.json": good });
  assert.equal(noChange.status, 0, noChange.stderr);
  assert.equal(noChange.githubEnv, "PUBLISHED_RELEASE_NO_CHANGE=true\n");
  for (const outcome of ["PUBLISHED_AND_VERIFIED", "OTHER"]) {
    const denied = await runStep("Download the published route bundle descriptor", env, decisionOnlyGh(outcome), { "chain-state.json": good });
    assert.notEqual(denied.status, 0, outcome);
    assert.equal(denied.githubEnv, "", outcome);
  }
});

test("CHAIN_MAIN_MOVED pre-publish failure requeues candidate chain only when candidate files are unchanged and no active/succeeded run exists", async () => {
  const stepName = "Requeue candidate chain when main moved before publish";
  const body = stepBody(stepName);
  assert.match(body, /if: \$\{\{ failure\(\) \}\}/u);
  assert.match(body, /\n        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}\n/u);
  const script = stepScript(stepName);
  assert.doesNotMatch(script, /\$\{\{/u);

  const base = await mkdtemp(path.join(os.tmpdir(), "cross-chain-requeue-"));
  const origin = path.join(base, "origin");
  const clone = path.join(base, "clone");
  try {
    const git = (cwd, ...args) => {
      const result = spawnSync("/usr/bin/git", args, { cwd, env: process.env, encoding: "utf8" });
      assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
      return result.stdout.trim();
    };
    await mkdir(origin, { recursive: true });
    git(origin, "init", "-q", "-b", "main");
    git(origin, "config", "user.name", "test");
    git(origin, "config", "user.email", "test@example.invalid");
    await mkdir(path.join(origin, "tools/datapack/release"), { recursive: true });
    await installCandidateBoundPaths(origin);
    await writeFile(path.join(origin, "tools/datapack/release/candidate-build-spec.json"), '{"candidateId":"seq245"}\n');
    await writeFile(path.join(origin, "tools/datapack/release/release-request.json"), '{"candidateId":"seq245"}\n');
    git(origin, "add", ".");
    git(origin, "commit", "-q", "-m", "rc commit");
    const rcSha = git(origin, "rev-parse", "HEAD");
    git(base, "clone", "-q", origin, clone);

    await writeFile(path.join(origin, "unrelated.txt"), "unrelated move\n");
    git(origin, "add", "unrelated.txt");
    git(origin, "commit", "-q", "-m", "unrelated move");
    const unrelatedSha = git(origin, "rev-parse", "HEAD");

    const runRequeue = async ({ state, mainSha = unrelatedSha, candidateRuns = [] }) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "cross-chain-requeue-run-"));
      try {
        const log = path.join(dir, "calls");
        await writeFile(log, "");
        if (state !== null) {
          await writeFile(path.join(dir, "chain-state.json"), JSON.stringify(state));
        }
        await writeFile(path.join(dir, "gh"), `#!/bin/bash
echo "gh $*" >> "${log}"
case "$*" in
  *"git/ref/heads/main"*) echo "${mainSha}" ;;
  *"datapack-release-candidate-chain.yml/runs"*) cat <<'JSON'
${JSON.stringify({ workflow_runs: candidateRuns })}
JSON
;;
  "workflow run "*) exit 0 ;;
  *) echo "unexpected gh call: $*" >&2; exit 2 ;;
esac
`);
        await chmod(path.join(dir, "gh"), 0o755);
        const result = spawnSync("/bin/bash", ["-e", "-c", script], {
          cwd: clone,
          encoding: "utf8",
          env: {
            PATH: `${dir}:${process.env.PATH}`,
            HOME: process.env.HOME,
            RUNNER_TEMP: dir,
            GITHUB_REPOSITORY: "AquilaXk/easysubway",
            RC_RUN_SHA: rcSha,
            GH_TOKEN: "t",
          },
        });
        const calls = (await readFile(log, "utf8")).split("\n").filter(Boolean);
        return { ...result, calls };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };

    // plan/publish CHAIN_MAIN_MOVED with unchanged candidate files -> requeues once.
    for (const stage of ["plan", "publish"]) {
      const ok = await runRequeue({
        state: { schemaVersion: 1, rc: { runId: "7001", sha: rcSha }, anomaly: { stage, code: "CHAIN_MAIN_MOVED", detail: "moved" } },
      });
      assert.equal(ok.status, 0, `${stage}: ${ok.stderr}`);
      assert.ok(ok.calls.includes("gh workflow run datapack-release-candidate-chain.yml --repo AquilaXk/easysubway --ref main"), stage);
    }

    // Duplicate requeue prevented when a candidate chain run is active or already succeeded on main_sha.
    for (const [label, candidateRuns] of [
      ["active run", [{ id: 1, status: "in_progress", conclusion: null, head_sha: unrelatedSha }]],
      ["queued run", [{ id: 2, status: "queued", conclusion: null, head_sha: rcSha }]],
      ["already succeeded on new main", [{ id: 3, status: "completed", conclusion: "success", head_sha: unrelatedSha }]],
    ]) {
      const skipped = await runRequeue({
        state: { schemaVersion: 1, rc: { runId: "7001", sha: rcSha }, anomaly: { stage: "plan", code: "CHAIN_MAIN_MOVED", detail: "moved" } },
        candidateRuns,
      });
      assert.equal(skipped.status, 0, `${label}: ${skipped.stderr}`);
      assert.equal(skipped.calls.some((call) => call.startsWith("gh workflow run")), false, label);
    }

    // Non-CHAIN_MAIN_MOVED, post-publish, or missing state never requeues and makes no gh calls.
    for (const [label, state] of [
      ["missing state", null],
      ["other error", { anomaly: { stage: "hub-gates", code: "COMPAT_FAILED", detail: "fail" } }],
      ["post-publish", { publish: { runId: 99 }, anomaly: { stage: "publish", code: "CHAIN_MAIN_MOVED", detail: "x" } }],
      ["deploy stage", { anomaly: { stage: "deploy", code: "CHAIN_MAIN_MOVED", detail: "x" } }],
    ]) {
      const untouched = await runRequeue({ state });
      assert.equal(untouched.status, 0, `${label}: ${untouched.stderr}`);
      assert.deepEqual(untouched.calls, [], label);
    }

    // Candidate files changed on the new main -> newer push's candidate chain takes over.
    await writeFile(path.join(origin, "tools/datapack/release/candidate-build-spec.json"), '{"candidateId":"seq246"}\n');
    git(origin, "commit", "-q", "-am", "newer candidate");
    const newerSha = git(origin, "rev-parse", "HEAD");
    const newer = await runRequeue({
      state: { schemaVersion: 1, rc: { runId: "7001", sha: rcSha }, anomaly: { stage: "plan", code: "CHAIN_MAIN_MOVED", detail: "moved" } },
      mainSha: newerSha,
    });
    assert.equal(newer.status, 0, newer.stderr);
    assert.equal(newer.calls.some((call) => call.startsWith("gh workflow run")), false);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
