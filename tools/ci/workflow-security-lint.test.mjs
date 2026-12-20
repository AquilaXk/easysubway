import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), "utf8");

test("Platform CI runs pinned offline zizmor workflow security lint", () => {
  const platform = read(".github/workflows/platform-ci.yml");
  const step = platform.match(/      - name: Lint workflow security\n([\s\S]*?)(?=\n      - name: |\n  [a-z])/u)?.[1];
  assert.ok(step, "workflow security lint step must exist");
  assert.match(
    step,
    /uses: zizmorcore\/zizmor-action@1b4550e929643b8b26a62303c6bd64814271a4f1 # v0\.9\.2/u,
  );
  for (const entry of [
    "inputs: .github",
    "collect: default",
    'strict-collection: "true"',
    'online-audits: "false"',
    'version: "1.33.1"',
    "min-severity: high",
    "min-confidence: high",
    'advanced-security: "false"',
    'annotations: "true"',
    'color: "false"',
  ]) {
    assert.ok(step.includes(`${entry}\n`) || step.trimEnd().endsWith(entry), entry);
  }
  assert.ok(platform.includes("          node --test tools/ci/workflow-security-lint.test.mjs\n"));
});

function actionRefs(text) {
  return text.split("\n").flatMap((line, index) => {
    if (/^\s*#/u.test(line)) return [];
    const match = line.match(/^\s*(?:-\s+)?uses:\s*(\S+)/u);
    return match ? [{ ref: match[1], line: index + 1 }] : [];
  });
}

function assertPinnedActionRefs(file, text) {
  for (const { ref, line } of actionRefs(text)) {
    if (ref.startsWith("./")) continue;
    assert.match(ref, /^[^@\s]+@[0-9a-f]{40}$/u, `${file}:${line} must pin a 40-hex SHA: ${ref}`);
  }
}

test("list-form uses entries with mutable tags fail the SHA pin guard", () => {
  assert.throws(
    () => assertPinnedActionRefs("fixture.yml", "steps:\n  - uses: actions/checkout@v4\n"),
    /fixture\.yml:2 must pin a 40-hex SHA: actions\/checkout@v4/u,
  );
  assert.doesNotThrow(() =>
    assertPinnedActionRefs("fixture.yml", "steps:\n  - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd\n"),
  );
});

test("every external GitHub Actions reference is pinned to a 40-hex commit", () => {
  const workflowsDir = path.join(repositoryRoot, ".github/workflows");
  const files = readdirSync(workflowsDir)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) => `.github/workflows/${name}`);
  const actionsDir = path.join(repositoryRoot, ".github/actions");
  for (const name of readdirSync(actionsDir)) {
    for (const fileName of ["action.yml", "action.yaml"]) {
      const actionFile = `.github/actions/${name}/${fileName}`;
      if (existsSync(path.join(repositoryRoot, actionFile))) files.push(actionFile);
    }
  }
  assert.ok(files.length > 0);
  let externalCount = 0;
  let localCount = 0;
  for (const file of files) {
    const text = read(file);
    assertPinnedActionRefs(file, text);
    for (const { ref } of actionRefs(text)) {
      if (ref.startsWith("./")) {
        localCount += 1;
      } else {
        externalCount += 1;
      }
    }
  }
  assert.equal(externalCount, 403, "external action reference count changed; verify the scanner covers every form");
  assert.equal(localCount, 10, "local action reference count changed");
});
