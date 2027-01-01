import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relative) => readFileSync(path.join(root, relative), "utf8");

const workflow = read(".github/workflows/gitops-runtime-refresh.yml");
const chainWorkflow = read(".github/workflows/datapack-release-cross-repo-chain.yml");
const deployWorkflow = read(".github/workflows/homeserver-deploy.yml");
const deployScript = read("tools/deploy/homeserver-k8s-deploy.sh");

function stepBody(name) {
  const begin = workflow.indexOf(`      - name: ${name}\n`);
  assert.notEqual(begin, -1, `missing workflow step: ${name}`);
  const end = workflow.indexOf("\n      - name: ", begin + 1);
  return workflow.slice(begin, end === -1 ? workflow.length : end);
}

function runBlock(name) {
  const body = stepBody(name);
  const marker = "\n        run: |\n";
  const begin = body.indexOf(marker);
  assert.notEqual(begin, -1, `missing run block: ${name}`);
  const lines = body.slice(begin + marker.length).split("\n");
  const end = lines.findIndex((line) => line !== "" && !/^ {10}/u.test(line));
  return (end === -1 ? lines : lines.slice(0, end)).join("\n");
}

test("GitOps 런타임 갱신 workflow는 성공한 배포 run id 하나만 입력으로 받는 수동 dispatch 전용이다", () => {
  assert.match(workflow, /^name: GitOps Runtime Refresh$/mu);
  assert.match(workflow, /^on:\n  workflow_dispatch:\n    inputs:\n      deploy_run_id:\n/mu);
  assert.match(workflow, /required: true\n        type: string/u);
  assert.doesNotMatch(workflow, /\n  (push|schedule|pull_request|pull_request_target|workflow_run|repository_dispatch):/u);
  assert.match(workflow, /\npermissions: \{\}\n/u);
  assert.match(workflow, /\n    if: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}\n/u);
  assert.match(workflow, /\n    permissions:\n      actions: read\n      contents: read\n/u);
  assert.match(workflow, /\nconcurrency:\n  group: gitops-runtime-refresh\n  cancel-in-progress: false\n/u);
});

test("행위자와 배포 run·artifact를 API 기록으로 검증하고 공개 런타임 JSON 파일만 받는다", () => {
  const validate = stepBody("Validate the dispatcher and the deployed runtime artifact");
  assert.match(validate, /actions\/runs\/\$\{GITHUB_RUN_ID\}" --jq '\.triggering_actor\.login'/u);
  assert.match(validate, /"github-actions\[bot\]"\|"AquilaXk"/u);
  assert.match(validate, /\.github\/workflows\/homeserver-deploy\.yml/u);
  assert.match(validate, /field \.conclusion\)" == "success"/u);
  assert.match(validate, /field \.run_attempt\)" == "1"/u);
  assert.match(validate, /require-workflow-artifact\.mjs "\$\{artifacts\}" "\$\{artifact_name\}" "\$\{DEPLOY_RUN_ID\}" "\$\{head_sha\}"/u);
  assert.match(validate, /gh run download "\$\{DEPLOY_RUN_ID\}" --repo "\$\{GITHUB_REPOSITORY\}" --name "\$\{artifact_name\}"/u);
  assert.match(validate, /find "\$\{RUNNER_TEMP\}\/journey-runtime" -type f -name journey-runtime-public\.json/u);
  assert.doesNotMatch(runBlock("Validate the dispatcher and the deployed runtime artifact"), /\$\{\{/u);
});

test("검증된 런타임을 적용한 뒤 허용한 세 GitOps 파일만 한 커밋으로 CAS push한다", () => {
  const apply = stepBody("Apply the deployed runtime to the GitOps manifests");
  const push = stepBody("Commit and push the GitOps runtime refresh");
  assert.match(apply, /node tools\/ci\/refresh-gitops-journey-runtime\.mjs --runtime-file "\$\{RUNTIME_FILE\}" --repo-root \./u);
  assert.match(workflow, /AUTOMATION_PUSH_TOKEN/u);
  assert.equal(workflow.split("secrets.AUTOMATION_PUSH_TOKEN").length - 1, 1);
  assert.equal(workflow.split("secrets.").length - 1, 1, "the push token is the only secret referenced");
  for (const relative of [
    "infra/gitops/base/journey-runtime-configmap.yaml",
    "infra/gitops/base/kustomization.yaml",
    "infra/gitops/base/patch-backend-journey-runtime.yaml",
  ]) {
    assert.ok(push.includes(relative), relative);
  }
  assert.match(push, /expected=\(\n\s+"infra\/gitops\/base\/journey-runtime-configmap\.yaml"\n\s+"infra\/gitops\/base\/kustomization\.yaml"\n\s+"infra\/gitops\/base\/patch-backend-journey-runtime\.yaml"\n\s+\)/u);
  assert.match(push, /GitOps runtime refresh changed an unsupported path/u);
  assert.match(push, /if \[\[ "\$\{#changed\[@\]\}" -eq 0 \]\]; then[\s\S]*?nothing to commit/u);
  assert.match(push, /git fetch --no-tags origin main/u);
  assert.match(push, /\[\[ "\$\(git rev-parse HEAD\)" == "\$\(git rev-parse origin\/main\)" \]\]/u);
  assert.match(push, /git add -- "\$\{expected\[@\]\}"/u);
  assert.match(push, /git commit -m "chore\(gitops\): sync journey runtime descriptor for deploy \$\{DEPLOY_RUN_ID\}"/u);
  assert.match(push, /gh auth setup-git\n\s+git push origin HEAD:main/u);
  assert.doesNotMatch(runBlock("Commit and push the GitOps runtime refresh"), /\$\{\{/u);
  // 검증 → 적용 → 커밋 순서를 고정한다.
  const order = ["Validate the dispatcher and the deployed runtime artifact", "Apply the deployed runtime to the GitOps manifests", "Commit and push the GitOps runtime refresh"]
    .map((name) => workflow.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1));
  assert.deepEqual([...order].sort((left, right) => left - right), order);
});

test("발행 체인은 배포 성공 뒤 GitOps 런타임 갱신을 dispatch하고 검증보다 먼저 끝낸다", () => {
  const chain = chainWorkflow.slice(chainWorkflow.indexOf("\n  chain:\n"));
  const order = [
    "Deploy the release to the home server",
    "Refresh the GitOps journey runtime descriptor",
    "Verify the public release",
  ].map((name) => chain.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1), "GitOps refresh step must exist between deploy and verify");
  assert.deepEqual([...order].sort((left, right) => left - right), order);
  const refreshStep = chain.slice(chain.indexOf("      - name: Refresh the GitOps journey runtime descriptor\n"));
  const block = refreshStep.slice(0, refreshStep.indexOf("\n      - name: "));
  assert.match(block, /\n        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}\n/u);
  assert.match(block, /node tools\/ci\/datapack-release-chain\.mjs gitops-refresh --state "\$\{RUNNER_TEMP\}\/chain-state\.json"/u);
  assert.doesNotMatch(block, /\$\{\{ secrets\./u);
});

test("홈서버 배포는 공개 런타임 파일을 runner로 가져와 artifact로 올리고 rollback에서는 올리지 않는다", () => {
  assert.match(deployWorkflow, /scp "\$\{SSH_OPTS\[@\]\}" -P "\$\{PORT\}" "\$\{HOME_SSH_USER\}@\$\{HOME_TAILSCALE_HOST\}:\$\{HOME_APP_DIR\}\/shared\/journey-runtime-public\.json" "\$\{RUNNER_TEMP\}\/journey-runtime-public\.json"/u);
  assert.match(deployWorkflow, /if: \$\{\{ steps\.resolve\.outputs\.deploy_action == 'deploy' \}\}/u);
  assert.match(deployWorkflow, /name: easysubway-homeserver-journey-runtime/u);
  assert.match(deployWorkflow, /if-no-files-found: error/u);
  const deployScriptBlock = deployScript.slice(deployScript.indexOf("GitOps 자동 갱신용 공개 런타임 스냅샷"));
  assert.ok(deployScriptBlock.includes('"artifactKind": "homeserver-journey-runtime-public"'));
  assert.ok(deployScriptBlock.includes("journey-runtime-public.json"));
  assert.ok(deployScriptBlock.includes("EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64"));
  const publicKeysBlock = deployScriptBlock.slice(0, deployScriptBlock.indexOf("]\n"));
  assert.doesNotMatch(publicKeysBlock, /SERVICE_TOKEN|CONTROL_TOKEN/u, "public runtime artifact must not carry readiness tokens");
});
