import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  decidePlatformCiScope,
  isPlatformCiSkipEligiblePath,
} from "./platform-ci-scope.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(root, relativePath), "utf8");

test("platform-ci-scope skips heavy platform checks only for strictly non-platform paths on pull_request", () => {
  for (const skipPath of [
    "README.md",
    "README.ko.md",
    "apps/mobile/lib/main.dart",
    "backend/src/main/java/com/easysubway/App.java",
    "tools/datapack/release/source-snapshots.json",
    "tools/route-map/build-map.mjs",
    "contracts/api/realtime-api.openapi.yaml",
    "contracts/documentation/documentation-fragment.json",
  ]) {
    assert.equal(isPlatformCiSkipEligiblePath(skipPath), true, skipPath);
  }

  for (const requiredPath of [
    "infra/homeserver/k3s/20-backend.yaml",
    "infra/prometheus/alerts.yml",
    ".github/workflows/platform-ci.yml",
    ".github/actions/setup-node-pinned/action.yml",
    "tools/platform/deploy-observability-config.mjs",
    "tools/deploy/homeserver-k8s-deploy.sh",
    "tools/ops/postgres-backup.sh",
    "tools/ci/platform-ci-scope.mjs",
    "tools/lib/is-main-module.mjs",
    "tools/repo/sync-component-mirrors.mjs",
    "contracts/platform/deploy-contract.json",
    "docker-compose.dev.yml",
    ".env.example",
    ".nvmrc",
    "",
    "/etc/passwd",
    "backend/../infra/docker-compose.yml",
  ]) {
    assert.equal(isPlatformCiSkipEligiblePath(requiredPath), false, requiredPath);
  }
});

test("decidePlatformCiScope fails closed on non-PR events, empty diffs, and mixed PRs", () => {
  assert.equal(decidePlatformCiScope({ event: "push", changedPaths: ["README.md"] }).runPlatformChecks, true);
  assert.equal(decidePlatformCiScope({ event: "workflow_dispatch", changedPaths: [] }).runPlatformChecks, true);
  assert.equal(decidePlatformCiScope({ event: "pull_request", changedPaths: [] }).runPlatformChecks, true);
  assert.equal(
    decidePlatformCiScope({
      event: "pull_request",
      changedPaths: ["backend/src/main/java/App.java", "contracts/api/realtime-api.openapi.yaml"],
    }).runPlatformChecks,
    false,
  );
  const mixed = decidePlatformCiScope({
    event: "pull_request",
    changedPaths: ["backend/src/main/java/App.java", "infra/docker-compose.yml"],
  });
  assert.equal(mixed.runPlatformChecks, true);
  assert.deepEqual(mixed.blockingPaths, ["infra/docker-compose.yml"]);
});

test("platform-ci.yml keeps Platform CI required job unconditional, runs hygiene unconditionally, and gates heavy steps via trusted base scope", () => {
  const workflow = read(".github/workflows/platform-ci.yml");
  assert.ok(workflow.includes('"!contracts/documentation/**"'));
  assert.match(workflow, /git show "\$\{BASE_SHA\}:tools\/ci\/platform-ci-scope\.mjs"/u);
  const hygieneIndex = workflow.indexOf("- name: Guard tracked agent and AI hygiene");
  const scopeIndex = workflow.indexOf("- name: Determine platform CI scope");
  const lintIndex = workflow.indexOf("- name: Lint workflows");
  assert.ok(hygieneIndex > 0 && hygieneIndex < scopeIndex && scopeIndex < lintIndex);
  const hygieneBlock = workflow.slice(hygieneIndex, scopeIndex);
  assert.doesNotMatch(hygieneBlock, /^\s+if:/mu, "repo hygiene guard must run unconditionally on every PR");
});
