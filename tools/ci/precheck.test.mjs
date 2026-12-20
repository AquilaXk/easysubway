import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  createChecks,
  resolveDartExecutable,
  resolveFlutterExecutable,
  runPrecheck,
} from "./precheck.mjs";

const repositoryRoot = path.resolve(".");

function collectOutput() {
  const lines = [];
  return { lines, output: (line) => lines.push(line) };
}

test("precheck runs every check and reports which check failed with its output", () => {
  const calls = [];
  const runCommand = (executable, args, options) => {
    calls.push({ executable, args, cwd: options.cwd });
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
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      runCommand,
    }),
    output,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(
    calls,
    [
      { executable: "node", args: ["tools/ci/check-boundaries.mjs"], cwd: repositoryRoot },
      {
        executable: "node",
        args: ["tools/ci/mobile-cross-feature-boundary-ratchet.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/lib/basemap-provenance-guard.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/data-test-discovery.mjs", "verify"],
        cwd: repositoryRoot,
      },
      { executable: "node", args: ["tools/ci/mobile-golden-parity.mjs"], cwd: repositoryRoot },
      {
        executable: "dart",
        args: ["format", "--output=none", "--set-exit-if-changed", "lib", "test"],
        cwd: path.join(repositoryRoot, "apps/mobile"),
      },
      {
        executable: "flutter",
        args: ["test", "test/guards/slop_pattern_guard_test.dart"],
        cwd: path.join(repositoryRoot, "apps/mobile"),
      },
    ],
  );
  assert.deepEqual(result.results.map((entry) => [entry.name, entry.ok]), [
    ["boundaries", true],
    ["mobile-cross-feature-boundary", true],
    ["basemap-provenance", true],
    ["test-ownership", false],
    ["coverage-ratchet", true],
    ["golden-parity", true],
    ["mobile-dart-format", true],
    ["mobile-slop-baseline", true],
  ]);
  const text = lines.join("\n");
  assert.match(text, /^PASS boundaries$/m);
  assert.match(text, /^PASS mobile-cross-feature-boundary$/m);
  assert.match(text, /^PASS basemap-provenance$/m);
  assert.match(
    text,
    /^FAIL test-ownership: node tools\/ci\/data-test-discovery\.mjs verify exited with status 1$/m,
  );
  assert.match(text, /data test ownership validation failed with 1 issue\(s\)/);
  assert.match(text, /UNOWNED_TRACKED_TEST/);
  assert.match(text, /^PASS golden-parity$/m);
  assert.match(text, /^PASS mobile-dart-format$/m);
  assert.match(text, /^PASS mobile-slop-baseline$/m);
  assert.match(text, /^FAILED 1\/8 prechecks: test-ownership$/m);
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
      checks: createChecks({
        repositoryRoot: directory,
        nodePath: "node",
        flutterPath: "flutter",
        dartPath: "dart",
        runCommand,
      }),
      output,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.results.filter((entry) => !entry.ok).map((entry) => entry.name),
      ["coverage-ratchet"],
    );
    const text = lines.join("\n");
    assert.match(text, /^FAIL coverage-ratchet: coverage ratchet contract rejected pinned inputs:/m);
    assert.match(text, /^FAILED 1\/8 prechecks: coverage-ratchet$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("precheck succeeds only when all eight checks pass", () => {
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
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      runCommand,
    }),
    output,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.results.map((entry) => entry.name), [
    "boundaries",
    "mobile-cross-feature-boundary",
    "basemap-provenance",
    "test-ownership",
    "coverage-ratchet",
    "golden-parity",
    "mobile-dart-format",
    "mobile-slop-baseline",
  ]);
  assert.match(lines.join("\n"), /^PASS all 8 prechecks$/m);
});

test("precheck fails closed when basemap-provenance, cross-feature boundary, dart format, or slop baseline fails", () => {
  const runCommand = (executable, args) => {
    if (
      args.includes("tools/ci/mobile-cross-feature-boundary-ratchet.mjs") ||
      args.includes("tools/ci/lib/basemap-provenance-guard.mjs") ||
      executable === "dart" ||
      executable === "flutter"
    ) {
      return {
        ok: false,
        exitCode: 1,
        signal: null,
        stdout: "",
        stderr: "guard violation",
        error: null,
      };
    }
    return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
  };
  const { lines, output } = collectOutput();
  const result = runPrecheck({
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      runCommand,
    }),
    output,
  });
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.results.filter((entry) => !entry.ok).map((entry) => entry.name),
    ["mobile-cross-feature-boundary", "basemap-provenance", "mobile-dart-format", "mobile-slop-baseline"],
  );
  assert.match(
    lines.join("\n"),
    /^FAILED 4\/8 prechecks: mobile-cross-feature-boundary, basemap-provenance, mobile-dart-format, mobile-slop-baseline$/m,
  );
});

test("resolveFlutterExecutable and resolveDartExecutable honor FLUTTER_ROOT fail-closed, repo FVM SDK, and PATH fallback", () => {
  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "precheck-sdk-"));
  try {
    assert.equal(
      resolveFlutterExecutable({ FLUTTER_ROOT: "/nonexistent/flutter" }, tempRoot),
      path.join("/nonexistent/flutter", "bin", "flutter"),
    );
    assert.equal(
      resolveDartExecutable({ FLUTTER_ROOT: "/nonexistent/flutter" }, tempRoot),
      path.join("/nonexistent/flutter", "bin", "dart"),
    );
    assert.equal(resolveFlutterExecutable({}, tempRoot), "flutter");
    assert.equal(resolveDartExecutable({}, tempRoot), "dart");

    const fvmBin = path.join(tempRoot, ".fvm", "flutter_sdk", "bin");
    mkdirSync(fvmBin, { recursive: true });
    writeFileSync(path.join(fvmBin, "flutter"), "");
    writeFileSync(path.join(fvmBin, "dart"), "");
    assert.equal(resolveFlutterExecutable({}, tempRoot), path.join(fvmBin, "flutter"));
    assert.equal(resolveDartExecutable({}, tempRoot), path.join(fvmBin, "dart"));
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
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
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      runCommand,
    }),
    output,
  });
  assert.equal(result.ok, false);
  const text = lines.join("\n");
  assert.match(text, /exited with status unknown \(spawn node ENOENT\)/);
});
