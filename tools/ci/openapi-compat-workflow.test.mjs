import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), "utf8");

test("OpenAPI compatibility workflow diffs every contract spec between immutable base and head SHAs", () => {
  const workflow = read(".github/workflows/openapi-compat.yml");
  const onSection = workflow.slice(0, workflow.indexOf("\njobs:"));
  assert.match(onSection, /^  pull_request:\n    branches: \[main\]\n    paths:/mu);
  assert.match(onSection, /^  push:\n    branches: \[main\]\n    paths:/mu);
  assert.ok(onSection.includes('      - ".github/workflows/openapi-compat.yml"\n'));
  assert.ok(onSection.includes('      - "contracts/api/**"\n'));
  assert.ok(onSection.includes('      - "backend/**"\n'));
  const specs = readdirSync(path.join(repositoryRoot, "contracts/api"))
    .filter((name) => name.endsWith(".openapi.yaml"))
    .map((name) => name.slice(0, -".openapi.yaml".length))
    .sort();
  assert.ok(specs.length > 0);
  for (const spec of specs) {
    assert.ok(onSection.includes(`      - "contracts/api/${spec}.openapi.yaml"\n`), spec);
  }

  const matrixBlock = workflow.match(/^        spec:\n((?:          - [a-z0-9-]+\n)+)/mu)?.[1] ?? "";
  const matrixSpecs = [...matrixBlock.matchAll(/^          - ([a-z0-9-]+)$/gmu)]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(matrixSpecs, specs);

  assert.match(workflow, /^permissions: \{\}$/mu);
  assert.match(workflow, /^  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/mu);
  assert.match(workflow, /^    permissions:\n      contents: read$/mu);
  assert.doesNotMatch(workflow, /(?:write|packages|id-token|pull-requests|statuses):/u);
  assert.equal(
    (workflow.match(/uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n/gu) ?? []).length,
    2,
  );
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.base\.sha \|\| \(github\.event\.before != '0000000000000000000000000000000000000000' && github\.event\.before \|\| github\.sha\) \}\}/u,
  );
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event_name == 'pull_request' && github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/u,
  );
  assert.match(
    workflow,
    /uses: oasdiff\/oasdiff-action\/breaking@3fe3c9d05cf99c7b9e85983096bba7cfada9d1d9 # v0\.2\.8\n/u,
  );
  assert.match(
    workflow,
    /base: base\/contracts\/api\/\$\{\{ matrix\.spec \}\}\.openapi\.yaml\n          revision: head\/contracts\/api\/\$\{\{ matrix\.spec \}\}\.openapi\.yaml\n/u,
  );
  assert.match(workflow, /^          fail-on: ERR$/mu);
  assert.match(workflow, /^          allow-external-refs: "false"$/mu);
  assert.match(workflow, /^          review: "false"$/mu);
  assert.match(workflow, /^          github-token: ""$/mu);
});

test("Admin QA Gates in ci.yml verifies Playwright and Axe browser runtime fail-closed", () => {
  const ciWorkflow = read(".github/workflows/ci.yml");
  const start = ciWorkflow.indexOf("  admin-qa-gates:");
  const next = ciWorkflow.indexOf("\n  repository-contracts:", start);
  assert.ok(start >= 0 && next > start, "admin-qa-gates job block not found");
  const block = ciWorkflow.slice(start, next);
  assert.match(block, /Admin QA Gates \/ Run static QA gates/);
  assert.match(block, /Admin QA Gates \/ Verify Playwright and Axe browser runtime/);
  assert.match(block, /node --check admin-accessibility-qa\.mjs/);
  assert.match(block, /node --check admin-accessibility-qa-smoke\.mjs/);
  assert.match(block, /ADMIN_QA_CHROME_NO_SANDBOX: "1"/);
  assert.match(block, /CHROME_PATH="\$\{chrome_bin\}" node admin-accessibility-qa-smoke\.mjs/);
  assert.doesNotMatch(block, /continue-on-error:\s*true/);

  const smokeScript = read("tools/qa/admin-accessibility-qa-smoke.mjs");
  for (const fn of [
    "auditPage",
    "keyboardSmoke",
    "dashboardKpiHierarchyCheck",
    "noCurrentWorkspaceDisclosure",
    "keyboardTableCheck",
    "masterListStatusSignalCheck",
    "reportQueueActionSignalCheck",
    "listToolbarSheetCheck",
    "textScalePass",
    "reflowPass",
    "runLoginStatePass",
    "finalizeReport",
  ]) {
    assert.match(smokeScript, new RegExp(`\\b${fn}\\(`), `smoke script must execute ${fn}`);
  }
  assert.match(smokeScript, /button-name/);
  assert.match(smokeScript, /reflow-400-horizontal-scroll/);
  assert.match(smokeScript, /dashboard-kpi-hierarchy-missing/);
});

test("Platform CI runs the OpenAPI compatibility workflow contract", () => {
  assert.ok(
    read(".github/workflows/platform-ci.yml").includes(
      "          node --test tools/ci/openapi-compat-workflow.test.mjs\n",
    ),
  );
});
