import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(repoRoot, relativePath), "utf8");

test("setup-node-pinned composite reads .nvmrc via commit-pinned actions/setup-node", () => {
  const action = read(".github/actions/setup-node-pinned/action.yml");
  assert.match(action, /^runs:\n {2}using: composite\n/mu);
  assert.match(action, /uses: actions\/setup-node@[0-9a-f]{40}\n/u);
  assert.match(action, /^\s+node-version-file: \.nvmrc$/mu);
  assert.doesNotMatch(action, /^\s+node-version:/mu);
  const nvmrc = read(".nvmrc").trim();
  assert.match(nvmrc, /^\d+\.\d+\.\d+$/u, ".nvmrc must pin an exact semver Node.js version");
});

test("no GitHub Actions workflow hardcodes node-version instead of .nvmrc or setup-node-pinned", () => {
  const workflowsDir = path.join(repoRoot, ".github/workflows");
  const workflowFiles = readdirSync(workflowsDir).filter((name) => /\.ya?ml$/u.test(name)).sort();
  assert.ok(workflowFiles.length > 0);
  const offenders = [];
  for (const file of workflowFiles) {
    const text = read(`.github/workflows/${file}`);
    if (/^\s*node-version:\s*/mu.test(text)) {
      offenders.push(file);
    }
  }
  assert.deepEqual(offenders, [], "workflows must read .nvmrc or call ./.github/actions/setup-node-pinned");
});
