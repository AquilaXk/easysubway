import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relative) => readFileSync(path.join(root, relative), "utf8");

const deployWorkflow = read(".github/workflows/homeserver-deploy.yml");
const chainWorkflow = read(".github/workflows/datapack-release-cross-repo-chain.yml");

function stepBody(workflow, name) {
  const begin = workflow.indexOf(`      - name: ${name}\n`);
  assert.notEqual(begin, -1, `missing workflow step: ${name}`);
  const end = workflow.indexOf("\n      - name: ", begin + 1);
  return workflow.slice(begin, end === -1 ? workflow.length : end);
}

function runBlock(workflow, name) {
  const body = stepBody(workflow, name);
  const marker = "\n        run: |\n";
  const begin = body.indexOf(marker);
  assert.notEqual(begin, -1, `missing run block: ${name}`);
  const lines = body.slice(begin + marker.length).split("\n");
  const end = lines.findIndex((line) => line !== "" && !/^ {10}/u.test(line));
  return (end === -1 ? lines : lines.slice(0, end)).join("\n");
}

test("중복된 .github/workflows/gitops-runtime-refresh.yml은 제거되었고 homeserver-deploy.yml이 GitOps 단일 경로로 커밋·push한다", () => {
  assert.equal(existsSync(path.join(root, ".github/workflows/gitops-runtime-refresh.yml")), false);
  assert.match(deployWorkflow, /^name: Home Server Deploy$/mu);
  assert.match(deployWorkflow, /\npermissions: \{\}\n/u);
  assert.match(deployWorkflow, /\n    permissions:\n      actions: read\n      contents: write\n/u);
  assert.match(deployWorkflow, /\n    concurrency:\n      group: homeserver-deploy-main\n      cancel-in-progress: false\n/u);
  assert.doesNotMatch(deployWorkflow, /allow_flux_override|EASYSUBWAY_ALLOW_FLUX_OVERRIDE/u);
  assert.doesNotMatch(deployWorkflow, /tailscale\/github-action|homeserver-k8s-deploy\.sh|\bssh\b|\bscp\b|HOME_TAILSCALE_HOST|HOME_SSH_KEY/u);
});

test("homeserver-deploy.yml은 검증된 런타임을 적용한 뒤 허용한 두 GitOps 파일만 한 커밋으로 CAS push한다", () => {
  const render = stepBody(deployWorkflow, "Update and validate GitOps manifests");
  const push = stepBody(deployWorkflow, "Commit and push GitOps deployment state");
  assert.match(render, /tools\/ci\/refresh-gitops-journey-runtime\.mjs/u);
  assert.match(render, /node tools\/platform\/validate-gitops-manifests\.mjs/u);
  assert.match(deployWorkflow, /AUTOMATION_PUSH_TOKEN/u);
  assert.equal(deployWorkflow.split("secrets.AUTOMATION_PUSH_TOKEN").length - 1, 1);
  for (const relative of [
    "infra/gitops/base/journey-runtime-configmap.yaml",
    "infra/gitops/base/kustomization.yaml",
  ]) {
    assert.ok(push.includes(relative), relative);
  }
  assert.match(push, /expected=\(\n\s+"infra\/gitops\/base\/journey-runtime-configmap\.yaml"\n\s+"infra\/gitops\/base\/kustomization\.yaml"\n\s+\)/u);
  assert.match(push, /GitOps deploy changed an unsupported path/u);
  assert.match(push, /if \[\[ "\$\{#changed\[@\]\}" -eq 0 \]\]; then[\s\S]*?nothing to commit/u);
  assert.match(push, /git fetch --no-tags origin main/u);
  assert.match(push, /max_attempts=5/u);
  assert.match(push, /git rebase origin\/main/u);
  assert.match(push, /git rebase --abort/u);
  assert.match(push, /git add -- "\$\{expected\[@\]\}"/u);
  assert.match(push, /git commit -m "chore\(gitops\): \$\{DEPLOY_ACTION\} backend \$\{DIGEST_SHORT\} \(seq \$\{RELEASE_SEQUENCE\}, run \$\{DEPLOY_RUN_ID\}\)"/u);
  assert.match(push, /gh auth setup-git/u);
  assert.match(push, /if git push origin HEAD:main; then/u);
  assert.doesNotMatch(runBlock(deployWorkflow, "Update and validate GitOps manifests"), /\$\{\{/u);
  assert.doesNotMatch(runBlock(deployWorkflow, "Commit and push GitOps deployment state"), /\$\{\{/u);

  const order = [
    "Validate GitOps deployment inputs",
    "Resolve immutable backend image digest",
    "Update and validate GitOps manifests",
    "Commit and push GitOps deployment state",
    "Wait for Flux reconciliation and verify live production edge",
  ].map((name) => deployWorkflow.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1));
  assert.deepEqual([...order].sort((left, right) => left - right), order);
});

test("Commit and push GitOps deployment state step은 main이 중간에 이동하면 rebase·재시도해 push하고 충돌 시 fail-closed로 중단한다", () => {
  const pushScript = runBlock(deployWorkflow, "Commit and push GitOps deployment state")
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  const runScenario = ({ remoteAdvance = null }) => {
    const base = mkdtempSync(path.join(os.tmpdir(), "gitops-deploy-rebase-"));
    try {
      const origin = path.join(base, "origin.git");
      const seed = path.join(base, "seed");
      const runner = path.join(base, "runner");
      const binDir = path.join(base, "bin");
      const outputFile = path.join(base, "github-output");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(outputFile, "", "utf8");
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

      git(base, "clone", "-q", origin, runner);
      git(runner, "checkout", "-q", "--detach", "origin/main");

      writeFileSync(path.join(runner, "infra/gitops/base/journey-runtime-configmap.yaml"), "data:\n  KEY: new\n");
      writeFileSync(path.join(runner, "infra/gitops/base/kustomization.yaml"), "digest: sha256:new\n");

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
          GITHUB_OUTPUT: outputFile,
          DEPLOY_ACTION: "deploy",
          DIGEST_SHORT: "abcdef123456",
          RELEASE_SEQUENCE: "259",
          DEPLOY_RUN_ID: "4242",
        },
      });
      const originHeadFiles = git(origin, "show", "main:infra/gitops/base/journey-runtime-configmap.yaml");
      const output = readFileSync(outputFile, "utf8");
      return { result, originHeadFiles, output };
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  };

  const rebased = runScenario({ remoteAdvance: "unrelated" });
  assert.equal(rebased.result.status, 0, rebased.result.stderr);
  assert.match(rebased.result.stdout, /pushed GitOps deploy commit/u);
  assert.match(rebased.output, /^gitops_pushed=true$/mu);
  assert.match(rebased.originHeadFiles, /KEY: new/u);

  const conflict = runScenario({ remoteAdvance: "conflict" });
  assert.notEqual(conflict.result.status, 0);
  assert.match(conflict.result.stderr, /rebase conflict against origin\/main/u);
  assert.match(conflict.originHeadFiles, /KEY: conflicting/u);

  const identical = runScenario({ remoteAdvance: "identical" });
  assert.equal(identical.result.status, 0, identical.result.stderr);
  assert.match(identical.result.stdout, /already matches target state after rebase/u);
  assert.match(identical.output, /^gitops_pushed=false$/mu);
});

test("Commit and push GitOps deployment state step은 depth=1 shallow 체크아웃, push 경합 재시도, kustomization 비중첩 변경, 재시도 소진 시 fail-closed를 처리한다", () => {
  const pushScript = runBlock(deployWorkflow, "Commit and push GitOps deployment state")
    .split("\n")
    .map((line) => line.replace(/^ {10}/u, ""))
    .join("\n");

  const runAdvancedScenario = ({ mode }) => {
    const base = mkdtempSync(path.join(os.tmpdir(), "gitops-deploy-edge-"));
    try {
      const origin = path.join(base, "origin.git");
      const seed = path.join(base, "seed");
      const runner = path.join(base, "runner");
      const binDir = path.join(base, "bin");
      const pushCountFile = path.join(base, "push-count.txt");
      const outputFile = path.join(base, "github-output");
      mkdirSync(binDir, { recursive: true });
      writeFileSync(outputFile, "", "utf8");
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
          GITHUB_OUTPUT: outputFile,
          DEPLOY_ACTION: "deploy",
          DIGEST_SHORT: "abcdef123456",
          RELEASE_SEQUENCE: "259",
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
  assert.match(shallow.result.stdout, /pushed GitOps deploy commit/u);
  assert.match(shallow.originConfigMap, /KEY: new/u);
  assert.match(shallow.originKust, /digest: sha256:new/u);
  assert.match(shallow.originKust, /value: cron-v2/u);

  const raceOnce = runAdvancedScenario({ mode: "push-race-once" });
  assert.equal(raceOnce.result.status, 0, raceOnce.result.stderr);
  assert.equal(raceOnce.pushAttempts, 2);
  assert.match(raceOnce.result.stdout, /retrying fetch and rebase/u);
  assert.match(raceOnce.result.stdout, /pushed GitOps deploy commit/u);
  assert.match(raceOnce.originConfigMap, /KEY: new/u);

  const exhausted = runAdvancedScenario({ mode: "push-race-exhaust" });
  assert.notEqual(exhausted.result.status, 0);
  assert.equal(exhausted.pushAttempts, 5);
  assert.match(exhausted.result.stderr, /push failed after 5 attempts/u);
  assert.match(exhausted.originConfigMap, /KEY: old/u);
});

test("발행 체인은 별도 gitops-refresh 단계 없이 homeserver-deploy.yml 직후 공개 검증으로 이어진다", () => {
  const chain = chainWorkflow.slice(chainWorkflow.indexOf("\n  chain:\n"));
  const order = [
    "Deploy the release to the home server",
    "Verify the public release",
  ].map((name) => chain.indexOf(`      - name: ${name}\n`));
  assert.ok(order.every((index) => index !== -1), "deploy and verify steps must exist");
  assert.deepEqual([...order].sort((left, right) => left - right), order);
  assert.doesNotMatch(chain, /gitops-refresh|gitops-runtime-refresh/u);
});
