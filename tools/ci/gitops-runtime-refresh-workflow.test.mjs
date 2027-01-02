import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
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

test("검증된 런타임을 적용한 뒤 허용한 두 GitOps 파일만 한 커밋으로 CAS push한다", () => {
  const apply = stepBody("Apply the deployed runtime to the GitOps manifests");
  const push = stepBody("Commit and push the GitOps runtime refresh");
  assert.match(apply, /node tools\/ci\/refresh-gitops-journey-runtime\.mjs --runtime-file "\$\{RUNTIME_FILE\}" --repo-root \./u);
  assert.match(workflow, /AUTOMATION_PUSH_TOKEN/u);
  assert.equal(workflow.split("secrets.AUTOMATION_PUSH_TOKEN").length - 1, 1);
  assert.equal(workflow.split("secrets.").length - 1, 1, "the push token is the only secret referenced");
  for (const relative of [
    "infra/gitops/base/journey-runtime-configmap.yaml",
    "infra/gitops/base/kustomization.yaml",
  ]) {
    assert.ok(push.includes(relative), relative);
  }
  assert.match(push, /expected=\(\n\s+"infra\/gitops\/base\/journey-runtime-configmap\.yaml"\n\s+"infra\/gitops\/base\/kustomization\.yaml"\n\s+\)/u);
  assert.match(push, /GitOps runtime refresh changed an unsupported path/u);
  assert.match(push, /if \[\[ "\$\{#changed\[@\]\}" -eq 0 \]\]; then[\s\S]*?nothing to commit/u);
  assert.match(push, /git fetch --no-tags origin main/u);
  assert.match(push, /max_attempts=5/u);
  assert.match(push, /git rebase origin\/main/u);
  assert.match(push, /git rebase --abort/u);
  assert.match(push, /git add -- "\$\{expected\[@\]\}"/u);
  assert.match(push, /git commit -m "chore\(gitops\): sync journey runtime descriptor for deploy \$\{DEPLOY_RUN_ID\}"/u);
  assert.match(push, /gh auth setup-git/u);
  assert.match(push, /if git push origin HEAD:main; then/u);
  assert.doesNotMatch(runBlock("Commit and push the GitOps runtime refresh"), /\$\{\{/u);
  // 검증 → 적용 → 커밋 순서를 고정한다.
  const order = ["Validate the dispatcher and the deployed runtime artifact", "Apply the deployed runtime to the GitOps manifests", "Commit and push the GitOps runtime refresh"]
    .map((name) => workflow.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1));
  assert.deepEqual([...order].sort((left, right) => left - right), order);
});

test("Commit and push step은 main이 중간에 이동하면 rebase·재시도해 push하고 충돌 시 fail-closed로 중단한다", () => {
  const pushScript = runBlock("Commit and push the GitOps runtime refresh")
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  const runScenario = ({ remoteAdvance = null }) => {
    const base = mkdtempSync(path.join(os.tmpdir(), "gitops-refresh-rebase-"));
    try {
      const origin = path.join(base, "origin.git");
      const seed = path.join(base, "seed");
      const runner = path.join(base, "runner");
      const binDir = path.join(base, "bin");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(path.join(binDir, "gh"), "#!/bin/bash\nexit 0\n");
      writeFileSync(path.join(binDir, "sleep"), "#!/bin/bash\nexit 0\n");
      chmodSync(path.join(binDir, "gh"), 0o755);
      chmodSync(path.join(binDir, "sleep"), 0o755);

      const git = (cwd, ...args) => {
        const res = spawnSync("git", args, { cwd, encoding: "utf8" });
        assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
        return res.stdout.trim();
      };
      git(base, "init", "--bare", "-q", "-b", "main", origin);
      git(base, "clone", "-q", origin, seed);
      git(seed, "config", "user.name", "tester");
      git(seed, "config", "user.email", "tester@example.invalid");
      mkdirSync(path.join(seed, "infra/gitops/base"), { recursive: true });
      writeFileSync(path.join(seed, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: old\n");
      writeFileSync(path.join(seed, "infra/gitops/base/kustomization.yaml"), "digest: sha256:old\n");
      writeFileSync(path.join(seed, "README.txt"), "initial\n");
      git(seed, "add", ".");
      git(seed, "commit", "-q", "-m", "initial");
      git(seed, "push", "-q", "origin", "HEAD:main");

      // Runner checks out initial main before remote advances.
      git(base, "clone", "-q", origin, runner);
      git(runner, "checkout", "-q", "--detach", "origin/main");

      // Apply GitOps runtime refresh change locally in runner.
      writeFileSync(path.join(runner, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: new\n");
      writeFileSync(path.join(runner, "infra/gitops/base/kustomization.yaml"), "digest: sha256:new\n");

      // Remote main advances mid-run.
      if (remoteAdvance === "unrelated") {
        writeFileSync(path.join(seed, "README.txt"), "advanced\n");
        git(seed, "add", "README.txt");
        git(seed, "commit", "-q", "-m", "unrelated advance");
        git(seed, "push", "-q", "origin", "HEAD:main");
      } else if (remoteAdvance === "conflict") {
        writeFileSync(path.join(seed, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: conflicting\n");
        git(seed, "add", "infra/gitops/base/journey-runtime-configmap.yaml");
        git(seed, "commit", "-q", "-m", "conflicting runtime");
        git(seed, "push", "-q", "origin", "HEAD:main");
      } else if (remoteAdvance === "identical") {
        writeFileSync(path.join(seed, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: new\n");
        writeFileSync(path.join(seed, "infra/gitops/base/kustomization.yaml"), "digest: sha256:new\n");
        git(seed, "add", "infra/gitops/base/journey-runtime-configmap.yaml", "infra/gitops/base/kustomization.yaml");
        git(seed, "commit", "-q", "-m", "already refreshed");
        git(seed, "push", "-q", "origin", "HEAD:main");
      }

      const result = spawnSync("/bin/bash", ["-euo", "pipefail", "-c", pushScript], {
        cwd: runner,
        encoding: "utf8",
        env: {
          PATH: `${binDir}:${process.env.PATH}`,
          HOME: process.env.HOME,
          DEPLOY_RUN_ID: "4242",
        },
      });
      const originHeadFiles = git(origin, "show", "main:infra/gitops/base/journey-runtime-configmap.yaml");
      return { result, originHeadFiles };
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  };

  const rebased = runScenario({ remoteAdvance: "unrelated" });
  assert.equal(rebased.result.status, 0, rebased.result.stderr);
  assert.match(rebased.result.stdout, /pushed GitOps journey runtime refresh for deploy 4242/u);
  assert.match(rebased.originHeadFiles, /KEY: new/u);

  const conflict = runScenario({ remoteAdvance: "conflict" });
  assert.notEqual(conflict.result.status, 0);
  assert.match(conflict.result.stderr, /rebase conflict against origin\/main/u);
  assert.match(conflict.originHeadFiles, /KEY: conflicting/u);

  const identical = runScenario({ remoteAdvance: "identical" });
  assert.equal(identical.result.status, 0, identical.result.stderr);
  assert.match(identical.result.stdout, /already matches deploy run 4242 after rebase/u);
});

test("Commit and push step은 depth=1 shallow 체크아웃, push 경합 재시도, kustomization 비중첩 변경, 재시도 소진 시 fail-closed를 처리한다", () => {
  const pushScript = runBlock("Commit and push the GitOps runtime refresh")
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  const runAdvancedScenario = ({ mode }) => {
    const base = mkdtempSync(path.join(os.tmpdir(), "gitops-refresh-edge-"));
    try {
      const origin = path.join(base, "origin.git");
      const seed = path.join(base, "seed");
      const runner = path.join(base, "runner");
      const binDir = path.join(base, "bin");
      const pushCountFile = path.join(base, "push-count.txt");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(path.join(binDir, "gh"), "#!/bin/bash\nexit 0\n");
      writeFileSync(path.join(binDir, "sleep"), "#!/bin/bash\nexit 0\n");
      chmodSync(path.join(binDir, "gh"), 0o755);
      chmodSync(path.join(binDir, "sleep"), 0o755);

      const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
      const git = (cwd, ...args) => {
        const res = spawnSync(realGit, args, { cwd, encoding: "utf8" });
        assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
        return res.stdout.trim();
      };

      git(base, "init", "--bare", "-q", "-b", "main", origin);
      git(base, "clone", "-q", origin, seed);
      git(seed, "config", "user.name", "tester");
      git(seed, "config", "user.email", "tester@example.invalid");
      mkdirSync(path.join(seed, "infra/gitops/base"), { recursive: true });
      writeFileSync(path.join(seed, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: old\n");
      writeFileSync(
        path.join(seed, "infra/gitops/base/kustomization.yaml"),
        [
          "images:",
          "  - name: __BACKEND_IMAGE__",
          "    digest: sha256:old",
          "patches:",
          "  - target: backend",
          "    line1: keep",
          "    line2: keep",
          "    line3: keep",
          "    line4: keep",
          "  - target: cronjob",
          "    value: cron-v1",
          "",
        ].join("\n"),
      );
      writeFileSync(path.join(seed, "README.txt"), "initial\n");
      git(seed, "add", ".");
      git(seed, "commit", "-q", "-m", "initial");
      git(seed, "push", "-q", "origin", "HEAD:main");

      // Simulate actions/checkout default fetch-depth: 1 shallow detached checkout.
      git(base, "init", "-q", runner);
      git(runner, "remote", "add", "origin", origin);
      git(runner, "fetch", "--no-tags", "--depth=1", "origin", "+refs/heads/main:refs/remotes/origin/main");
      git(runner, "checkout", "-q", "--detach", "origin/main");

      writeFileSync(path.join(runner, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: new\n");
      writeFileSync(
        path.join(runner, "infra/gitops/base/kustomization.yaml"),
        [
          "images:",
          "  - name: __BACKEND_IMAGE__",
          "    digest: sha256:new",
          "patches:",
          "  - target: backend",
          "    line1: keep",
          "    line2: keep",
          "    line3: keep",
          "    line4: keep",
          "  - target: cronjob",
          "    value: cron-v1",
          "",
        ].join("\n"),
      );

      if (mode === "shallow-non-overlapping") {
        // Advance origin/main by 2 commits, including a non-overlapping edit to kustomization.yaml.
        writeFileSync(path.join(seed, "README.txt"), "step-1\n");
        git(seed, "add", "README.txt");
        git(seed, "commit", "-q", "-m", "unrelated-1");
        const updatedKust = readFileSync(path.join(seed, "infra/gitops/base/kustomization.yaml"), "utf8").replace(
          "value: cron-v1",
          "value: cron-v2",
        );
        writeFileSync(path.join(seed, "infra/gitops/base/kustomization.yaml"), updatedKust);
        git(seed, "add", "infra/gitops/base/kustomization.yaml");
        git(seed, "commit", "-q", "-m", "cronjob patch update");
        git(seed, "push", "-q", "origin", "HEAD:main");
      } else if (mode === "push-race-once" || mode === "push-race-exhaust") {
        // Intercept `git push` to advance origin/main right before the push lands (simulating mid-push race).
        const maxRaceCount = mode === "push-race-once" ? 1 : 10;
        writeFileSync(pushCountFile, "0", "utf8");
        writeFileSync(
          path.join(binDir, "git"),
          `#!/bin/bash
set -euo pipefail
if [[ "\${1:-}" == "push" ]]; then
  count="$(cat "${pushCountFile}")"
  count="$((count + 1))"
  printf '%s' "\${count}" > "${pushCountFile}"
  if (( count <= ${maxRaceCount} )); then
    printf 'race-%s\\n' "\${count}" > "${seed}/README.txt"
    "${realGit}" -C "${seed}" add README.txt
    "${realGit}" -C "${seed}" commit -q -m "race-\${count}"
    "${realGit}" -C "${seed}" push -q origin HEAD:main
  fi
fi
exec "${realGit}" "$@"
`,
        );
        chmodSync(path.join(binDir, "git"), 0o755);
      }

      const result = spawnSync("/bin/bash", ["-euo", "pipefail", "-c", pushScript], {
        cwd: runner,
        encoding: "utf8",
        env: {
          PATH: `${binDir}:${process.env.PATH}`,
          HOME: process.env.HOME,
          DEPLOY_RUN_ID: "4243",
        },
      });
      const originConfigMap = git(origin, "show", "main:infra/gitops/base/journey-runtime-configmap.yaml");
      const originKust = git(origin, "show", "main:infra/gitops/base/kustomization.yaml");
      const pushAttempts = mode.startsWith("push-race-") ? Number(readFileSync(pushCountFile, "utf8")) : null;
      return { result, originConfigMap, originKust, pushAttempts };
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  };

  const shallow = runAdvancedScenario({ mode: "shallow-non-overlapping" });
  assert.equal(shallow.result.status, 0, shallow.result.stderr);
  assert.match(shallow.result.stdout, /pushed GitOps journey runtime refresh for deploy 4243/u);
  assert.match(shallow.originConfigMap, /KEY: new/u);
  assert.match(shallow.originKust, /digest: sha256:new/u);
  assert.match(shallow.originKust, /value: cron-v2/u);

  const raceOnce = runAdvancedScenario({ mode: "push-race-once" });
  assert.equal(raceOnce.result.status, 0, raceOnce.result.stderr);
  assert.equal(raceOnce.pushAttempts, 2);
  assert.match(raceOnce.result.stdout, /retrying fetch and rebase/u);
  assert.match(raceOnce.result.stdout, /pushed GitOps journey runtime refresh for deploy 4243/u);
  assert.match(raceOnce.originConfigMap, /KEY: new/u);

  const exhausted = runAdvancedScenario({ mode: "push-race-exhaust" });
  assert.notEqual(exhausted.result.status, 0);
  assert.equal(exhausted.pushAttempts, 5);
  assert.match(exhausted.result.stderr, /push failed after 5 attempts/u);
  assert.match(exhausted.originConfigMap, /KEY: old/u);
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
