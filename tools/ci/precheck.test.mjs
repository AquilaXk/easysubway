import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createChecks, runPrecheck } from "./precheck.mjs";

const repositoryRoot = path.resolve(".");

function collectOutput() {
  const lines = [];
  return { lines, output: (line) => lines.push(line) };
}

test("precheck runs every check and reports which check failed with its output", () => {
  const calls = [];
  const runCommand = (nodePath, args) => {
    calls.push([nodePath, ...args]);
    if (args.includes("tools/ci/data-test-discovery.mjs")) {
      return {
        ok: false,
        exitCode: 1,
        signal: null,
        stdout: '{"event":"data-test-owned-verify","issues":["UNOWNED_TRACKED_TEST"]}',
        stderr: "data test ownership validation failed with 1 issue(s)",
        error: null,
      };
    }
    return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
  };
  const { lines, output } = collectOutput();
  const result = runPrecheck({
    checks: createChecks({ repositoryRoot, nodePath: "node", runCommand }),
    output,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(
    calls,
    [
      ["node", "tools/ci/check-boundaries.mjs"],
      ["node", "tools/ci/data-test-discovery.mjs", "verify"],
      ["node", "tools/ci/mobile-golden-parity.mjs"],
    ],
  );
  assert.deepEqual(result.results.map((entry) => [entry.name, entry.ok]), [
    ["boundaries", true],
    ["test-ownership", false],
    ["coverage-ratchet", true],
    ["golden-parity", true],
  ]);
  const text = lines.join("\n");
  assert.match(text, /^PASS boundaries$/m);
  assert.match(
    text,
    /^FAIL test-ownership: node tools\/ci\/data-test-discovery\.mjs verify exited with status 1$/m,
  );
  assert.match(text, /data test ownership validation failed with 1 issue\(s\)/);
  assert.match(text, /UNOWNED_TRACKED_TEST/);
  assert.match(text, /^PASS golden-parity$/m);
  assert.match(text, /^FAILED 1\/4 prechecks: test-ownership$/m);
});

test("precheck reports invalid coverage ratchet pinned inputs", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "precheck-ratchet-"));
  try {
    mkdirSync(path.join(directory, "tools/ci"), { recursive: true });
    writeFileSync(path.join(directory, "tools/ci/mobile-coverage-policy.json"), "{\n  \"schemaVersion\": 1\n}\n");
    writeFileSync(path.join(directory, "tools/ci/mobile-coverage-baseline.json"), "{\n  \"schemaVersion\": 1\n}\n");
    const runCommand = () => ({
      ok: true,
      exitCode: 0,
      signal: null,
      stdout: "",
      stderr: "",
      error: null,
    });
    const { lines, output } = collectOutput();
    const result = runPrecheck({
      checks: createChecks({ repositoryRoot: directory, nodePath: "node", runCommand }),
      output,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.results.filter((entry) => !entry.ok).map((entry) => entry.name),
      ["coverage-ratchet"],
    );
    const text = lines.join("\n");
    assert.match(text, /^FAIL coverage-ratchet: coverage ratchet contract rejected pinned inputs:/m);
    assert.match(text, /^FAILED 1\/4 prechecks: coverage-ratchet$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("precheck succeeds only when all four checks pass", () => {
  const runCommand = () => ({
    ok: true,
    exitCode: 0,
    signal: null,
    stdout: "",
    stderr: "",
    error: null,
  });
  const { lines, output } = collectOutput();
  const result = runPrecheck({
    checks: createChecks({ repositoryRoot, nodePath: "node", runCommand }),
    output,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.results.map((entry) => entry.name), [
    "boundaries",
    "test-ownership",
    "coverage-ratchet",
    "golden-parity",
  ]);
  assert.match(lines.join("\n"), /^PASS all 4 prechecks$/m);
});

test("precheck reports command launch failures instead of treating them as passes", () => {
  const runCommand = () => ({
    ok: false,
    exitCode: null,
    signal: null,
    stdout: "",
    stderr: "",
    error: "spawn node ENOENT",
  });
  const { lines, output } = collectOutput();
  const result = runPrecheck({
    checks: createChecks({ repositoryRoot, nodePath: "node", runCommand }),
    output,
  });
  assert.equal(result.ok, false);
  const text = lines.join("\n");
  assert.match(text, /exited with status unknown \(spawn node ENOENT\)/);
});
