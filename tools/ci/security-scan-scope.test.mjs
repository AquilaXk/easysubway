import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  decideSecurityScanScope,
  isSecurityScanSkipEligiblePath,
} from "./security-scan-scope.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(root, relativePath), "utf8");

test("security-scan-scope skips only root docs and Trivy-skipped datapack source/release paths on pull_request", () => {
  for (const skipPath of [
    "README.md",
    "README.ko.md",
    "SECURITY.md",
    "THIRD_PARTY_NOTICES.md",
    "LICENSE",
    "LICENSE.APACHE-2.0",
    "tools/datapack/sources/incheon-transit-accessibility-20270101T000000000Z.json",
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/release/candidate-build-spec.json",
    "tools/datapack/reports/nationwide-requirement-ownership-ledger.json",
    "tools/datapack/reports/nested/summary.json",
    "apps/mobile/assets/datapacks/index.json",
    "apps/mobile/assets/datapacks/nationwide.sqlite.gz",
    "apps/mobile/assets/datapacks/capital_v1.sqlite.gz",
  ]) {
    assert.equal(isSecurityScanSkipEligiblePath(skipPath), true, skipPath);
  }

  for (const scanPath of [
    "backend/src/main/java/com/easysubway/App.java",
    "apps/mobile/lib/main.dart",
    "apps/mobile/assets/datapacks/script.js",
    "apps/mobile/assets/datapacks/index.json.bak",
    "apps/mobile/assets/datapacks/nested/nationwide.sqlite.gz",
    "apps/mobile/assets/datapacks/metro_map_pack/manifest.json",
    "infra/homeserver/k3s/20-backend.yaml",
    "infra/gitops/kustomization.yaml",
    ".github/workflows/security-scan.yml",
    ".github/actions/setup-node-pinned/action.yml",
    "tools/datapack/build-datapack.mjs",
    "tools/datapack/reports/../build-datapack.mjs",
    "tools/ci/security-scan-scope.mjs",
    "contracts/api/realtime-api.openapi.yaml",
    "",
    "/etc/passwd",
    "tools/datapack/sources/../build-datapack.mjs",
  ]) {
    assert.equal(isSecurityScanSkipEligiblePath(scanPath), false, scanPath);
  }
});

test("decideSecurityScanScope fails closed on schedule/dispatch, empty diffs, and mixed PR/push changes", () => {
  assert.equal(decideSecurityScanScope({ event: "schedule", changedPaths: [] }).scan, true);
  assert.equal(decideSecurityScanScope({ event: "workflow_dispatch", changedPaths: [] }).scan, true);
  assert.equal(decideSecurityScanScope({ event: "pull_request", changedPaths: [] }).scan, true);
  assert.equal(decideSecurityScanScope({ event: "push", changedPaths: [] }).scan, true);
  assert.equal(
    decideSecurityScanScope({
      event: "pull_request",
      changedPaths: ["README.md", "tools/datapack/release/source-snapshots.json"],
    }).scan,
    false,
  );
  assert.equal(
    decideSecurityScanScope({
      event: "push",
      changedPaths: [
        "tools/datapack/sources/seoul-metro-accessibility-20270101T000000000Z.json",
        "tools/datapack/release/source-snapshots.json",
        "tools/datapack/reports/nationwide-requirement-ownership-ledger.json",
        "apps/mobile/assets/datapacks/index.json",
        "apps/mobile/assets/datapacks/nationwide.sqlite.gz",
      ],
    }).scan,
    false,
  );
  const mixed = decideSecurityScanScope({
    event: "pull_request",
    changedPaths: ["README.md", "infra/gitops/kustomization.yaml"],
  });
  assert.equal(mixed.scan, true);
  assert.deepEqual(mixed.blockingPaths, ["infra/gitops/kustomization.yaml"]);
});

test("security-scan.yml keeps triggers unfiltered for promote parity and gates trivy/semgrep via scope job", () => {
  const workflow = read(".github/workflows/security-scan.yml");
  assert.doesNotMatch(workflow, /paths-ignore:/u, "security-scan push must not use paths-ignore (promote parity)");
  assert.match(workflow, /git show "\$\{BASE_SHA\}:tools\/ci\/security-scan-scope\.mjs"/u);
  assert.match(workflow, /node tools\/ci\/security-scan-scope\.mjs decide --event "\$\{EVENT_NAME\}" --base-sha "\$\{BEFORE_SHA\}" --tested-sha "\$\{TESTED_SHA\}"/u);
  assert.match(workflow, /trivy:\n    name: Security Scan \/ Trivy\n    needs: scope\n    if: \$\{\{ needs\.scope\.outputs\.scan == 'true' \}\}/u);
  assert.match(workflow, /semgrep:\n    name: Security Scan \/ Semgrep\n    needs: scope\n    if: \$\{\{ needs\.scope\.outputs\.scan == 'true' \}\}/u);
});

test("sonarcloud.yml, backend-ci.yml, and mobile-ci.yml exclude non-code/unrelated push paths to prevent duplicate automation runs", () => {
  const sonar = read(".github/workflows/sonarcloud.yml");
  assert.equal((sonar.match(/"!tools\/datapack\/sources\/\*\*"/gu) ?? []).length, 2);
  assert.equal((sonar.match(/"!tools\/datapack\/release\/\*\*"/gu) ?? []).length, 2);
  assert.equal((sonar.match(/"!tools\/datapack\/reports\/\*\*"/gu) ?? []).length, 2);
  assert.equal((sonar.match(/"!tools\/route-map\/vendor\/\*\*"/gu) ?? []).length, 2);
  assert.match(sonar, /^permissions: \{\}$/mu);
  assert.match(sonar, /group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name \}\}-\$\{\{ github\.ref \}\}/u);
  assert.doesNotMatch(sonar, /"backend\/\*\*"/u, "sonarcloud.yml must not duplicate backend-ci.yml SonarCloud scan");
  assert.doesNotMatch(sonar, /"apps\/mobile\/\*\*"/u, "sonarcloud.yml must not duplicate mobile-ci.yml SonarCloud scan");
  assert.doesNotMatch(sonar, /\.\/gradlew\b/u, "sonarcloud.yml root tools scan must not duplicate backend Gradle builds");

  const backend = read(".github/workflows/backend-ci.yml");
  for (const included of ['"contracts/api/**"', '"contracts/bundles/**"', '"contracts/route/**"']) {
    assert.ok(backend.includes(included), `backend-ci.yml push.paths must include ${included}`);
  }
  assert.doesNotMatch(backend, /"contracts\/\*\*"/u, "backend-ci.yml push.paths must not match non-backend contracts/**");

  const mobile = read(".github/workflows/mobile-ci.yml");
  for (const excluded of [
    '"!contracts/documentation/**"',
    '"!contracts/platform/**"',
    '"!contracts/release/**"',
    '"!contracts/workspaces/**"',
  ]) {
    assert.ok(mobile.includes(excluded), `mobile-ci.yml push.paths must exclude ${excluded}`);
  }
});
