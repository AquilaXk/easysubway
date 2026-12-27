import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// AquilaXk/easysubway-platform#227: 운영 관측 설정 배포 workflow의 계약. 승인 환경·1회 실행·run 블록 무보간 등
// 기존 production deploy workflow 관례를 homeserver-k3s와 레거시 compose 두 런타임 모두에 같은 기준으로 고정한다.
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

test("homeserver-k3s는 ubuntu-latest에서 promtool/alloy 검증 후 DEPLOY 시 Tailscale SSH로 k3s 스크립트를 실행한다", () => {
  assert.match(k3sJob, /runs-on: ubuntu-latest/u);
  assert.equal(count(k3sJob, "self-hosted"), 0);
  assert.match(k3sJob, /prom\/prometheus:v3\.16\.0@sha256:[0-9a-f]{64}/u);
  assert.match(k3sJob, /check config \/etc\/prometheus\/prometheus\.yml/u);
  assert.match(k3sJob, /grafana\/alloy:v1\.21\.3@sha256:[0-9a-f]{64}/u);
  assert.match(k3sJob, /validate \/etc\/alloy\/config\.alloy/u);
  assert.match(k3sJob, /tailscale\/github-action@[0-9a-f]{40}/u);
  assert.match(k3sJob, /git -C "\$\{HOME_APP_DIR\}\/repo" archive "\$\{DEPLOY_SHA\}"/u);
  assert.match(k3sJob, /git -C "\$\{HOME_APP_DIR\}\/repo" show "\$\{TOOL_SHA\}:tools\/deploy\/lib\/inspect-alertmanager-receiver\.py"/u);
  assert.match(k3sJob, /git -C "\$\{HOME_APP_DIR\}\/repo" show "\$\{TOOL_SHA\}:tools\/deploy\/homeserver-k8s-observability-deploy\.sh"/u);
  assert.match(k3sJob, /bash "\$\{OBS_STAGE\}\/homeserver-k8s-observability-deploy\.sh"/u);
  assert.doesNotMatch(k3sJob, /checkout --force/u);
  // PREVIEW·DEPLOY 해시 계산은 파일 절대경로에 의존하지 않도록 해시 열만 합산한다.
  assert.match(k3sJob, /prometheus\.yml" "\$\{K8S_SRC\}\/alerts\.yml" \| awk '\{print \$1\}' \| sha256sum/u);
  // PREVIEW 단계(Validate k3s observability config)는 시크릿을 참조하지 않는다.
  const previewPortion = k3sJob.slice(0, k3sJob.indexOf("Validate Tailscale and SSH deploy inputs"));
  assert.equal(count(previewPortion, "secrets."), 0);
  // DEPLOY 전용 스텝은 모두 if: inputs.mode == 'DEPLOY'로 가드된다.
  for (const stepName of [
    "Validate Tailscale and SSH deploy inputs",
    "Connect to Tailscale",
    "Configure SSH credentials",
    "Deploy k3s observability config over Tailscale SSH",
  ]) {
    assert.match(k3sJob, new RegExp(`- name: ${stepName}\\n\\s+if: inputs\\.mode == 'DEPLOY'`, "u"));
  }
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

test("두 job 모두 승인 receipt 검증 → 커밋 입력 검증 → 설정 커밋 checkout → main 포함 확인 → 배포 도구 순서다", () => {
  for (const [label, block, deployMarker] of [
    ["k3s", k3sJob, "homeserver-k8s-observability-deploy.sh"],
    ["compose", composeJob, "node tools/platform/deploy-observability-config.mjs --mode"],
  ]) {
    const order = [
      "verify-production-deploy-effective-admission-receipt.mjs",
      "COMMIT_INPUT: ${{ inputs.commit }}",
      "path: config-source",
      "merge-base --is-ancestor HEAD origin/main",
      deployMarker,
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

test("homeserver-k3s DEPLOY 단계는 Slack webhook 시크릿을 mode-0600 임시 파일로만 전달하고 종료 시 원격/로컬 파일을 정리한다", () => {
  const deployStep = k3sJob.slice(k3sJob.indexOf("- name: Deploy k3s observability config over Tailscale SSH"));
  assert.match(deployStep, /SLACK_RELEASE_WEBHOOK_URL: \$\{\{ secrets\.SLACK_RELEASE_WEBHOOK_URL \}\}/u);
  assert.match(deployStep, /SLACK_SECURITY_WEBHOOK_URL: \$\{\{ secrets\.SLACK_SECURITY_WEBHOOK_URL \}\}/u);
  assert.match(deployStep, /umask 077/u);
  assert.match(deployStep, /chmod 600 "\$\{LOCAL_AM_WEBHOOK\}"/u);
  assert.match(deployStep, /trap cleanup_remote EXIT/u);
  assert.match(deployStep, /EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE="\$\{AM_SLACK_WEBHOOK_FILE\}"/u);
  // Slack webhook 값은 SSH 위치 인자나 echo로 전달하지 않는다.
  assert.doesNotMatch(deployStep, /sh_quote "\$\{ALERTMANAGER_SLACK_WEBHOOK_URL\}"/u);
  assert.doesNotMatch(deployStep, /echo[^\n]*SLACK_.*WEBHOOK_URL/u);
});
