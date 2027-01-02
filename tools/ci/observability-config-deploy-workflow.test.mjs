import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";

// AquilaXk/easysubway-platform#227: 운영 관측 설정 검증·배포 workflow의 계약.
// - homeserver-k3s: Flux GitOps 단일 경로 원칙에 따라 Tailscale SSH push DEPLOY를 제거하고 PREVIEW 검증 전용으로 축소한다.
// - compose(레거시): 기존 Compose 호스트 Prometheus PREVIEW/DEPLOY 경로를 유지한다.
const workflowUrl = new URL("../../.github/workflows/observability-config-deploy.yml", import.meta.url);
const ciUrl = new URL("../../.github/workflows/platform-ci.yml", import.meta.url);
const workflow = readFileSync(workflowUrl, "utf8");
const count = (text, needle) => text.split(needle).length - 1;

function jobBlock(text, jobName) {
  const start = text.indexOf(`\n  ${jobName}:\n`);
  assert.notEqual(start, -1, `missing job ${jobName}`);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [A-Za-z0-9_-]+:\n/u);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

const k3sJob = jobBlock(workflow, "observability-homeserver-k3s");
const composeJob = jobBlock(workflow, "observability");

// `run: |` 블록 본문만 뽑는다(들여쓰기가 run 키보다 깊은 줄).
function runBlocks(text) {
  const lines = text.split("\n");
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(\s*)run: \|\s*$/u.exec(lines[index]);
    if (!match) continue;
    const body = [];
    for (let next = index + 1; next < lines.length; next += 1) {
      const indent = /^(\s*)/u.exec(lines[next])[1].length;
      if (lines[next].trim() !== "" && indent <= match[1].length) break;
      body.push(lines[next]);
    }
    blocks.push(body.join("\n"));
  }
  return blocks;
}

test("workflow_dispatch로만 실행되고 mode(PREVIEW/DEPLOY), commit, runtime(homeserver-k3s/compose)만 받는다", () => {
  assert.match(workflow, /^on:\n  workflow_dispatch:\n/mu);
  assert.doesNotMatch(workflow, /^\s+(push|pull_request|schedule|workflow_run):/mu);
  assert.match(workflow, /options:\s*\n\s*- PREVIEW\s*\n\s*- DEPLOY\s*\n/u);
  assert.match(workflow, /commit:\n\s+description:[^\n]+\n\s+required: false\n\s+default: ""\n\s+type: string/u);
  assert.match(workflow, /runtime:\n\s+description:[^\n]+\n\s+required: false\n\s+default: homeserver-k3s\n\s+type: choice\n\s+options:\n\s+- homeserver-k3s\n\s+- compose\n/u);
});

test("두 런타임 job 모두 main 첫 시도·AquilaXk·production-deploy 승인 환경에서만 돈다", () => {
  assert.match(k3sJob, /if: github\.ref == 'refs\/heads\/main' && github\.run_attempt == 1 && github\.triggering_actor == 'AquilaXk' && inputs\.runtime == 'homeserver-k3s'/u);
  assert.match(k3sJob, /environment: production-deploy/u);
  assert.match(k3sJob, /\n    concurrency:\n      group: observability-config-homeserver-k3s\n      cancel-in-progress: false/u);
  assert.match(composeJob, /if: github\.ref == 'refs\/heads\/main' && github\.run_attempt == 1 && github\.triggering_actor == 'AquilaXk' && inputs\.runtime == 'compose'/u);
  assert.match(composeJob, /environment: production-deploy/u);
  assert.match(composeJob, /\n    concurrency:\n      group: observability-config-production\n      cancel-in-progress: false/u);
  assert.equal(count(workflow, "environment:"), 2);
});

test("homeserver-k3s는 GitOps 단일 경로 원칙에 따라 PREVIEW 전용(promtool·alloy·GitOps 매니페스트 검증)이며 SSH apply·시크릿을 갖지 않는다", () => {
  assert.match(k3sJob, /runs-on: ubuntu-latest/u);
  assert.equal(count(k3sJob, "self-hosted"), 0);
  assert.equal(count(k3sJob, "secrets."), 0, "homeserver-k3s PREVIEW must not reference any secrets");
  assert.doesNotMatch(k3sJob, /tailscale\/github-action|homeserver-k8s-observability-deploy\.sh|HOME_TAILSCALE_HOST|HOME_SSH_KEY|SLACK_.*WEBHOOK_URL|\bssh\b|\bscp\b/u);
  assert.match(k3sJob, /prom\/prometheus:v3\.16\.0@sha256:[0-9a-f]{64}/u);
  assert.match(k3sJob, /check config \/etc\/prometheus\/prometheus\.yml/u);
  assert.match(k3sJob, /grafana\/alloy:v1\.21\.3@sha256:[0-9a-f]{64}/u);
  assert.match(k3sJob, /validate \/etc\/alloy\/config\.alloy/u);
  assert.match(k3sJob, /node tools\/platform\/validate-gitops-manifests\.mjs/u);
  assert.match(k3sJob, /"reconciler": "flux-gitops"/u);
  // PREVIEW 해시 계산은 파일 절대경로에 의존하지 않도록 해시 열만 합산한다.
  assert.match(k3sJob, /prometheus\.yml" "\$\{K8S_SRC\}\/alerts\.yml" \| awk '\{print \$1\}' \| sha256sum/u);

  // mode=DEPLOY 시 fail-closed로 거부하는 가드 스크립트를 실제 bash로 검증한다.
  const guardBegin = k3sJob.indexOf("      - name: Reject push-based k3s observability deploy under GitOps\n");
  assert.notEqual(guardBegin, -1, "GitOps DEPLOY reject step missing");
  const guardEnd = k3sJob.indexOf("\n      - name: ", guardBegin + 1);
  const guardBody = k3sJob.slice(guardBegin, guardEnd);
  const guardRun = guardBody.slice(guardBody.indexOf("\n        run: |\n") + "\n        run: |\n".length)
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");
  const previewOk = spawnSync("/bin/bash", ["-c", guardRun], { encoding: "utf8", env: { PATH: process.env.PATH, MODE: "PREVIEW" } });
  assert.equal(previewOk.status, 0, previewOk.stderr);
  const deployBlocked = spawnSync("/bin/bash", ["-c", guardRun], { encoding: "utf8", env: { PATH: process.env.PATH, MODE: "DEPLOY" } });
  assert.notEqual(deployBlocked.status, 0);
  assert.match(deployBlocked.stderr, /E_GITOPS_SINGLE_PATH/u);
});

test("레거시 compose job은 DEPLOY만 self-hosted production runner를 쓰고 PREVIEW는 GitHub-hosted다", () => {
  assert.match(composeJob, /runs-on: \$\{\{ fromJSON\(inputs\.mode == 'DEPLOY' && '\["self-hosted","Linux","ARM64","easysubway-production"\]' \|\| '\["ubuntu-latest"\]'\) \}\}/u);
  const code = composeJob.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
  assert.equal(count(code, "self-hosted"), 1);
  assert.equal(count(composeJob, "secrets."), 0);
});

test("권한은 읽기뿐이고 actions·contents 읽기는 job별로 선언하며 액션은 모두 커밋 SHA 고정이고 자격 증명을 checkout에 남기지 않는다", () => {
  assert.doesNotMatch(workflow, /^permissions:/mu);
  for (const [label, block] of [["k3s", k3sJob], ["compose", composeJob]]) {
    assert.match(block, /\n    permissions:\n      contents: read\n      actions: read\n/u, label);
  }
  assert.doesNotMatch(workflow, /: write/u);
  assert.equal(count(workflow, "actions/checkout@"), 4);
  assert.equal(count(workflow, "persist-credentials: false"), 4);
  assert.equal(count(workflow, "continue-on-error"), 0);
  for (const [, action, ref] of workflow.matchAll(/uses: ([\w./-]+)@(\S+)/gu)) assert.match(ref, /^[0-9a-f]{40}$/u, `${action} must be pinned to a commit SHA`);
});

test("run 블록에는 ${{ }} 보간이 없고 입력은 env를 거친다", () => {
  const blocks = runBlocks(workflow);
  assert.ok(blocks.length >= 10);
  for (const block of blocks) assert.equal(block.includes("${{"), false, block);
  assert.match(k3sJob, /COMMIT_INPUT: \$\{\{ inputs\.commit \}\}/u);
  assert.match(k3sJob, /MODE: \$\{\{ inputs\.mode \}\}/u);
  assert.match(composeJob, /COMMIT_INPUT: \$\{\{ inputs\.commit \}\}/u);
  assert.match(composeJob, /MODE: \$\{\{ inputs\.mode \}\}/u);
  assert.match(composeJob, /DEPLOY_ROOT: \$\{\{ vars\.DEPLOY_ROOT \}\}/u);
});

test("두 job 모두 승인 receipt 검증 → 커밋 입력 검증 → 설정 커밋 checkout → main 포함 확인 → 검증·배포 도구 순서다", () => {
  for (const [label, block, finalMarker] of [
    ["k3s", k3sJob, "node tools/platform/validate-gitops-manifests.mjs"],
    ["compose", composeJob, "node tools/platform/deploy-observability-config.mjs --mode"],
  ]) {
    const order = [
      "verify-production-deploy-effective-admission-receipt.mjs",
      "COMMIT_INPUT: ${{ inputs.commit }}",
      "path: config-source",
      "merge-base --is-ancestor HEAD origin/main",
      finalMarker,
    ].map((needle) => block.indexOf(needle));
    for (const index of order) assert.notEqual(index, -1, label);
    assert.deepEqual([...order].sort((a, b) => a - b), order, label);
    assert.match(block, /ref: \$\{\{ inputs\.commit != '' && inputs\.commit \|\| github\.sha \}\}/u, label);
    assert.match(block, /\[\[ -z "\$\{COMMIT_INPUT\}" \|\| "\$\{COMMIT_INPUT\}" =~ \^\[0-9a-f\]\{40\}\$ \]\]/u, label);
  }
});

test("compose job은 경로·커밋·run 정보를 env로 넘기고 DEPLOY일 때만 호스트 입력을 내보낸다", () => {
  assert.equal(count(composeJob, "deploy-observability-config.mjs"), 1);
  assert.match(composeJob, /node tools\/platform\/deploy-observability-config\.mjs --mode "\$\{MODE\}"/u);
  assert.doesNotMatch(composeJob.slice(composeJob.indexOf("Preview or deploy Prometheus config")), /--(commit|source-root|deploy-root|compose-env|run-url|run-id)/u);
  const deployBranch = composeJob.slice(composeJob.indexOf('if [[ "${MODE}" == "DEPLOY" ]]; then'), composeJob.indexOf("fi\n          node tools/platform/deploy-observability-config.mjs"));
  for (const assignment of [
    'OBSERVABILITY_DEPLOY_ROOT="${DEPLOY_ROOT}"',
    'OBSERVABILITY_COMPOSE_ENV="${DEPLOY_ROOT}/shared/current-env/compose.env"',
    "OBSERVABILITY_RUN_URL=",
    'OBSERVABILITY_RUN_ID="${GITHUB_RUN_ID}"',
  ]) assert.ok(deployBranch.includes(assignment), assignment);
  const beforeBranch = composeJob.slice(0, composeJob.indexOf('if [[ "${MODE}" == "DEPLOY" ]]; then'));
  for (const hostVariable of ["DEPLOY_ROOT=", "COMPOSE_ENV", "RUN_ID", "RUN_URL"]) assert.equal(beforeBranch.includes(`OBSERVABILITY_${hostVariable}`), false, hostVariable);
  assert.match(beforeBranch, /OBSERVABILITY_COMMIT="\$\(git -C config-source rev-parse HEAD\)"/u);
  assert.match(composeJob, /\[\[ -n "\$\{DEPLOY_ROOT\}" \]\]/u);
});

test("결과를 step summary와 artifact로 남긴다", () => {
  assert.match(k3sJob, /observability-result\.json/u);
  assert.match(k3sJob, />> "\$\{GITHUB_STEP_SUMMARY\}"/u);
  assert.match(k3sJob, /actions\/upload-artifact@[0-9a-f]{40}/u);
  assert.match(composeJob, /observability-result\.json/u);
  assert.match(composeJob, />> "\$\{GITHUB_STEP_SUMMARY\}"/u);
  assert.match(composeJob, /actions\/upload-artifact@[0-9a-f]{40}/u);
});

test("Platform CI가 새 계약 테스트와 k3s 관측 스크립트 구문 검사를 실행한다", () => {
  const ci = readFileSync(ciUrl, "utf8");
  for (const command of [
    "bash -n tools/deploy/homeserver-k8s-observability-deploy.sh",
    "node --test tools/platform/deploy-observability-config.test.mjs",
    "node --test tools/platform/deploy-observability-config-series.test.mjs",
    "node --test tools/platform/deploy-observability-config-recovery.test.mjs",
    "node --test tools/platform/observability-network.test.mjs",
    "node --test tools/platform/shared-deploy-lock.test.mjs",
    "node --test tools/ci/observability-config-deploy-workflow.test.mjs",
  ]) assert.ok(ci.includes(command), command);
});
