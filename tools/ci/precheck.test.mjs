import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  checkChangedMobileLineCoverage,
  collectChangedFilesSinceBase,
  createChecks,
  createNodeGateChecks,
  defaultRunCommand,
  filterChecksByNames,
  filterChecksForChangedFiles,
  parsePrecheckArgs,
  resolveDartExecutable,
  resolveFlutterExecutable,
  resolvePrecheckCoverageEnv,
  runPrecheck,
  runPrecheckAsync,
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
      {
        executable: "node",
        args: ["tools/ci/guard-candidate-pinned-input-reads.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: [
          "--test",
          "tools/platform/deploy-observability-config.test.mjs",
          "tools/platform/deploy-observability-config-series.test.mjs",
          "tools/platform/deploy-observability-config-recovery.test.mjs",
          "tools/platform/observability-network.test.mjs",
          "tools/platform/shared-deploy-lock.test.mjs",
        ],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: [
          "--test",
          "tools/ci/backend-ci-workflow.test.mjs",
          "tools/ci/backend-setup-composite.test.mjs",
          "tools/ci/backend-gradle-prefetch.test.mjs",
          "tools/ci/backend-coverage-gate.test.mjs",
        ],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/backend-coverage-local-guard.mjs", "--base", "origin/main"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/openapi-compat-local-guard.mjs", "--base", "origin/main"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: [
          "--test",
          "tools/ci/mobile-gradle-ci.test.mjs",
          "tools/ci/mobile-ci-parallel-lanes.test.mjs",
          "tools/ci/mobile-home-widget-release-gate.test.mjs",
        ],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: [
          "--test",
          "tools/ci/workflow-security-lint.test.mjs",
          "tools/security/security-scan-workflow.test.mjs",
          "tools/ci/security-scan-scope.test.mjs",
        ],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: [
          "--test",
          "tools/ops/validate-production-readiness-evidence.test.mjs",
        ],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/sync-candidate-chain-trigger-paths.mjs", "--check"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/precheck-datapack-auto-publish.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/precheck-schedule-refresh.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/ci/plan-datapack-release-chain.mjs", "check-source-binding", "--allow-awaiting-refresh"],
        cwd: repositoryRoot,
      },
      {
        executable: "node",
        args: ["tools/repo/refresh-documentation-fragment.mjs", "--worktree", "--check"],
        cwd: repositoryRoot,
      },
      { executable: "node", args: ["tools/ci/mobile-root-import-ratchet.mjs", "check"], cwd: repositoryRoot },
      { executable: "node", args: ["tools/ci/mobile-golden-parity.mjs"], cwd: repositoryRoot },
      {
        executable: "node",
        args: ["--test", "tools/mobile/status-voice-inventory.test.mjs"],
        cwd: repositoryRoot,
      },
      {
        executable: "dart",
        args: ["format", "--output=none", "--set-exit-if-changed", "lib", "test"],
        cwd: path.join(repositoryRoot, "apps/mobile"),
      },
      {
        executable: "flutter",
        args: ["analyze"],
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
    ["candidate-pinned-input-reads", true],
    ["platform-observability-contracts", true],
    ["backend-ci-gradle-contracts", true],
    ["backend-critical-coverage", true],
    ["openapi-compat", true],
    ["mobile-ci-gradle-contracts", true],
    ["workflow-security-contracts", true],
    ["release-governance-contracts", true],
    ["candidate-chain-trigger-paths", true],
    ["datapack-auto-publish-guards", true],
    ["schedule-refresh-guards", true],
    ["candidate-source-binding", true],
    ["documentation-fragment-sync", true],
    ["coverage-ratchet", true],
    ["root-import-ratchet", true],
    ["golden-parity", true],
    ["mobile-status-voice-inventory", true],
    ["mobile-dart-format", true],
    ["mobile-flutter-analyze", true],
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
  assert.match(text, /^PASS platform-observability-contracts$/m);
  assert.match(text, /^PASS backend-ci-gradle-contracts$/m);
  assert.match(text, /^PASS backend-critical-coverage$/m);
  assert.match(text, /^PASS openapi-compat$/m);
  assert.match(text, /^PASS workflow-security-contracts$/m);
  assert.match(text, /^PASS release-governance-contracts$/m);
  assert.match(text, /^PASS documentation-fragment-sync$/m);
  assert.match(text, /^PASS golden-parity$/m);
  assert.match(text, /^PASS mobile-status-voice-inventory$/m);
  assert.match(text, /^PASS mobile-dart-format$/m);
  assert.match(text, /^PASS mobile-flutter-analyze$/m);
  assert.match(text, /^PASS mobile-slop-baseline$/m);
  assert.match(text, /^FAILED 1\/24 prechecks: test-ownership$/m);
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
    assert.match(text, /^FAILED 1\/24 prechecks: coverage-ratchet$/m);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("precheck succeeds only when all checks pass", () => {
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
    "candidate-pinned-input-reads",
    "platform-observability-contracts",
    "backend-ci-gradle-contracts",
    "backend-critical-coverage",
    "openapi-compat",
    "mobile-ci-gradle-contracts",
    "workflow-security-contracts",
    "release-governance-contracts",
    "candidate-chain-trigger-paths",
    "datapack-auto-publish-guards",
    "schedule-refresh-guards",
    "candidate-source-binding",
    "documentation-fragment-sync",
    "coverage-ratchet",
    "root-import-ratchet",
    "golden-parity",
    "mobile-status-voice-inventory",
    "mobile-dart-format",
    "mobile-flutter-analyze",
    "mobile-slop-baseline",
  ]);
  assert.match(lines.join("\n"), /^PASS all 24 prechecks$/m);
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
    ["mobile-cross-feature-boundary", "basemap-provenance", "mobile-dart-format", "mobile-flutter-analyze", "mobile-slop-baseline"],
  );
  assert.match(
    lines.join("\n"),
    /^FAILED 5\/24 prechecks: mobile-cross-feature-boundary, basemap-provenance, mobile-dart-format, mobile-flutter-analyze, mobile-slop-baseline$/m,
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

function createTempCoverageRepo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "precheck-changed-cov-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  git(["init", "-b", "main"]);
  mkdirSync(path.join(dir, "tools/ci"), { recursive: true });
  mkdirSync(path.join(dir, "apps/mobile/lib/features/sample"), { recursive: true });
  copyFileSync(
    path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json"),
    path.join(dir, "tools/ci/mobile-coverage-policy.json"),
  );
  copyFileSync(
    path.join(repositoryRoot, "tools/ci/mobile-coverage-baseline.json"),
    path.join(dir, "tools/ci/mobile-coverage-baseline.json"),
  );
  writeFileSync(
    path.join(dir, "apps/mobile/lib/features/sample/demo.dart"),
    "int compute(int x) {\n  return x + 1;\n}\n",
  );
  git(["add", "."]);
  git(["commit", "-m", "initial"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  return { dir, git };
}

test("checkChangedMobileLineCoverage catches missing, stale, uncovered, and covered changed Dart lines", () => {
  const { dir } = createTempCoverageRepo();
  const policy = JSON.parse(
    execFileSync("cat", [path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json")], {
      encoding: "utf8",
    }),
  );
  try {
    // 1) No changed Dart lines -> PASS without lcov.info
    const clean = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(clean.ok, true);
    assert.match(clean.summary, /no changed mobile production Dart lines/);

    // 2) Modify Dart source without lcov.info -> FAIL closed
    const dartPath = path.join(dir, "apps/mobile/lib/features/sample/demo.dart");
    writeFileSync(
      dartPath,
      "int compute(int x) {\n  if (x < 0) return 0;\n  return x + 1;\n}\n",
    );
    const missing = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /lcov\.info is missing/);
    assert.match(missing.detail, /apps\/mobile\/lib\/features\/sample\/demo\.dart/);

    // 3) Stale lcov.info (older than modified Dart file) -> FAIL closed
    mkdirSync(path.join(dir, "apps/mobile/coverage"), { recursive: true });
    const lcovPath = path.join(dir, "apps/mobile/coverage/lcov.info");
    writeFileSync(
      lcovPath,
      "SF:lib/features/sample/demo.dart\nDA:1,1\nDA:2,1\nDA:3,1\nend_of_record\n",
    );
    const past = new Date(Date.now() - 60_000);
    utimesSync(lcovPath, past, past);
    const stale = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(stale.ok, false);
    assert.match(stale.detail, /is older than modified Dart source/);

    // 4) Fresh lcov.info with uncovered changed line 2 (DA:2,0) -> FAIL with exact line
    const future = new Date(Date.now() + 5_000);
    writeFileSync(
      lcovPath,
      "SF:lib/features/sample/demo.dart\nDA:1,1\nDA:2,0\nDA:3,1\nend_of_record\n",
    );
    utimesSync(lcovPath, future, future);
    const uncovered = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(uncovered.ok, false);
    assert.match(uncovered.detail, /0\/1 executable lines, 0 bp < floor 10000 bp/);
    assert.match(uncovered.detail, /apps\/mobile\/lib\/features\/sample\/demo\.dart: 2/);

    // 5) Fresh lcov.info covering changed line 2 (DA:2,1) -> PASS
    writeFileSync(
      lcovPath,
      "SF:lib/features/sample/demo.dart\nDA:1,1\nDA:2,1\nDA:3,1\nend_of_record\n",
    );
    utimesSync(lcovPath, future, future);
    const covered = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(covered.ok, true);
    assert.match(covered.summary, /1\/1 covered \(10000 bp across 1 file\(s\)\)/);

    // 6) Forbidden coverage:ignore directive in changed Dart file -> FAIL closed
    writeFileSync(
      dartPath,
      "int compute(int x) {\n  // coverage:ignore-line\n  return x + 1;\n}\n",
    );
    const ignored = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(ignored.ok, false);
    assert.match(ignored.detail, /forbidden coverage:ignore directive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkChangedMobileLineCoverage detects untracked new Dart files and ignores policy exclusions", () => {
  const { dir } = createTempCoverageRepo();
  const policy = JSON.parse(
    execFileSync("cat", [path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json")], {
      encoding: "utf8",
    }),
  );
  try {
    // Policy-excluded generated file alone does not trigger coverage requirement.
    mkdirSync(path.join(dir, "apps/mobile/lib/core/database/catalog"), { recursive: true });
    writeFileSync(
      path.join(dir, "apps/mobile/lib/core/database/catalog/catalog_database.g.dart"),
      "// GENERATED CODE - DO NOT MODIFY BY HAND\n",
    );
    const excludedOnly = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(excludedOnly.ok, true);

    // Untracked new production Dart file must be caught and require LCOV presence.
    const newFile = path.join(dir, "apps/mobile/lib/features/sample/brand_new.dart");
    writeFileSync(newFile, "int answer() => 42;\n");
    mkdirSync(path.join(dir, "apps/mobile/coverage"), { recursive: true });
    const lcovPath = path.join(dir, "apps/mobile/coverage/lcov.info");
    writeFileSync(lcovPath, "SF:lib/features/sample/demo.dart\nDA:1,1\nend_of_record\n");
    const future = new Date(Date.now() + 5_000);
    utimesSync(lcovPath, future, future);

    const missingNew = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(missingNew.ok, false);
    assert.match(missingNew.detail, /missing LCOV record for changed file\(s\): apps\/mobile\/lib\/features\/sample\/brand_new\.dart/);
    assert.doesNotMatch(missingNew.detail, /10000 bp < floor 10000 bp/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("checkChangedMobileLineCoverage handles ++ body lines, user git diff configs, non-ASCII untracked files, and explicit base ref fail-closed", () => {
  const { dir, git } = createTempCoverageRepo();
  const policy = JSON.parse(
    execFileSync("cat", [path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json")], {
      encoding: "utf8",
    }),
  );
  try {
    const demoPath = path.join(dir, "apps/mobile/lib/features/sample/demo.dart");
    writeFileSync(
      demoPath,
      "int a() => 1;\n\n\n\n\n\n\n\n\n\nint b() => 2;\n",
    );
    git(["add", "apps/mobile/lib/features/sample/demo.dart"]);
    git(["commit", "-m", "baseline multi-hunk"]);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);

    mkdirSync(path.join(dir, "apps/mobile/coverage"), { recursive: true });
    const lcovPath = path.join(dir, "apps/mobile/coverage/lcov.info");

    // 1) Multiline string containing "++ " (which renders as "+++ " in unified diff)
    // must not terminate or hijack currentFile parsing for subsequent hunks.
    writeFileSync(
      demoPath,
      "const s = '''\n++ fake header\n++ b/apps/mobile/lib/features/sample/other.dart\n''';\nint a() => 1;\n\n\n\n\n\n\n\n\n\nint b() {\n  return 2;\n}\n",
    );
    writeFileSync(
      lcovPath,
      "SF:lib/features/sample/demo.dart\nDA:1,1\nDA:5,1\nDA:15,0\nDA:16,0\nend_of_record\n",
    );
    const future = new Date(Date.now() + 5_000);
    utimesSync(lcovPath, future, future);
    const multilineRes = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(multilineRes.ok, false);
    assert.match(multilineRes.detail, /apps\/mobile\/lib\/features\/sample\/demo\.dart: 15, 16/);

    // 2) Custom user git config (diff.noprefix, diff.mnemonicPrefix, color.diff=always)
    // must not bypass changed-line detection.
    git(["config", "diff.noprefix", "true"]);
    git(["config", "diff.mnemonicPrefix", "true"]);
    git(["config", "color.diff", "always"]);
    const styledRes = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(styledRes.ok, false);
    assert.match(styledRes.detail, /apps\/mobile\/lib\/features\/sample\/demo\.dart: 15, 16/);
    git(["config", "--unset", "diff.noprefix"]);
    git(["config", "--unset", "diff.mnemonicPrefix"]);
    git(["config", "--unset", "color.diff"]);

    // 3) Explicit PRECHECK_COVERAGE_BASE_REF must fail closed when unresolvable.
    const badBase = checkChangedMobileLineCoverage({
      repositoryRoot: dir,
      policy,
      env: { PRECHECK_COVERAGE_BASE_REF: "refs/heads/does-not-exist" },
    });
    assert.equal(badBase.ok, false);
    assert.match(badBase.detail, /explicit PRECHECK_COVERAGE_BASE_REF/);

    // 4) Non-ASCII untracked Dart file must not be dropped by git path quoting.
    writeFileSync(demoPath, "int a() => 1;\n\n\n\n\n\n\n\n\n\nint b() => 2;\n");
    const nonAsciiPath = path.join(dir, "apps/mobile/lib/features/sample/역_helper.dart");
    writeFileSync(nonAsciiPath, "int stationCount() => 3;\n");
    utimesSync(lcovPath, new Date(Date.now() + 10_000), new Date(Date.now() + 10_000));
    const nonAsciiRes = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(nonAsciiRes.ok, false);
    assert.match(
      nonAsciiRes.detail,
      /missing LCOV record for changed file\(s\): apps\/mobile\/lib\/features\/sample\/역_helper\.dart/,
    );
    assert.doesNotMatch(nonAsciiRes.detail, /10000 bp < floor 10000 bp/);

    // 5) Tracked Dart file with spaces in filename (git appends trailing tab on +++ header).
    rmSync(nonAsciiPath);
    const spaceFile = path.join(dir, "apps/mobile/lib/features/sample/space file.dart");
    writeFileSync(spaceFile, "int x() => 1;\n");
    git(["add", "apps/mobile/lib/features/sample/space file.dart"]);
    git(["commit", "-m", "add spaced file"]);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
    writeFileSync(spaceFile, "int x() {\n  return 2;\n}\n");
    writeFileSync(
      lcovPath,
      "SF:lib/features/sample/space file.dart\nDA:1,1\nDA:2,0\nend_of_record\n",
    );
    utimesSync(lcovPath, new Date(Date.now() + 15_000), new Date(Date.now() + 15_000));
    const spaceRes = checkChangedMobileLineCoverage({ repositoryRoot: dir, policy, env: {} });
    assert.equal(spaceRes.ok, false);
    assert.match(spaceRes.detail, /apps\/mobile\/lib\/features\/sample\/space file\.dart: 2/);

    // 6) End-to-end createChecks + runPrecheck surfaces changed-line coverage failure.
    const fakeRunCommand = (executable, args, options) => {
      if (executable === "git") {
        const stdout = execFileSync("git", args, {
          cwd: options.cwd,
          encoding: "utf8",
          env: options.env,
        });
        return { ok: true, exitCode: 0, signal: null, stdout, stderr: "", error: null };
      }
      return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
    };
    const { lines, output } = collectOutput();
    const precheckResult = runPrecheck({
      checks: createChecks({
        repositoryRoot: dir,
        nodePath: "node",
        flutterPath: "flutter",
        dartPath: "dart",
        runCommand: fakeRunCommand,
        checkChangedMobileCoverage: true,
        env: {},
      }),
      output,
    });
    assert.equal(precheckResult.ok, false);
    assert.deepEqual(
      precheckResult.results.filter((entry) => !entry.ok).map((entry) => entry.name),
      ["coverage-ratchet"],
    );
    assert.match(lines.join("\n"), /FAIL coverage-ratchet: changed mobile Dart line coverage failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("precheck documentation-fragment-sync catches uncommitted, committed workflow drift, and catalog drift", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "precheck-doc-fragment-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  const refreshScript = path.join(repositoryRoot, "tools/repo/refresh-documentation-fragment.mjs");

  try {
    git(["init", "-b", "main"]);
    mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
    mkdirSync(path.join(dir, "contracts/documentation"), { recursive: true });
    mkdirSync(path.join(dir, "tools/ci"), { recursive: true });
    copyFileSync(
      path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json"),
      path.join(dir, "tools/ci/mobile-coverage-policy.json"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/ci/mobile-coverage-baseline.json"),
      path.join(dir, "tools/ci/mobile-coverage-baseline.json"),
    );

    const workflowPath = path.join(dir, ".github/workflows/backend-ci.yml");
    writeFileSync(workflowPath, "name: Backend CI\non: push\n");
    git(["add", ".github/workflows/backend-ci.yml", "tools/ci/mobile-coverage-policy.json", "tools/ci/mobile-coverage-baseline.json"]);
    git(["commit", "-m", "initial workflow"]);

    const headSha = git(["rev-parse", "HEAD"]).trim();
    const workflowBlob = git(["hash-object", ".github/workflows/backend-ci.yml"]).trim();
    const observedAt = "2026-12-20T00:00:00.000Z";
    const identity = `git:${headSha}:.github/workflows/backend-ci.yml:${workflowBlob}`;

    const fragmentPath = path.join(dir, "contracts/documentation/documentation-fragment.json");
    writeFileSync(
      fragmentPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          repository: "AquilaXk/easysubway",
          sourceSha: headSha,
          status: "ACTIVE",
          lastVerifiedAt: observedAt,
          resources: [
            {
              resource: "AquilaXk/easysubway:.github/workflows/backend-ci.yml",
              sourceSurface: "TRACKED",
              canonicalIdentity: identity,
              lastVerifiedIdentity: identity,
              lastVerifiedAt: observedAt,
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    const fragmentBlob = git(["hash-object", "contracts/documentation/documentation-fragment.json"]).trim();
    const catalogPath = path.join(dir, "contracts/documentation/documentation-system-catalog.json");
    writeFileSync(
      catalogPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          repositories: [
            {
              repository: "AquilaXk/easysubway",
              status: "ACTIVE",
              fragment: {
                path: "contracts/documentation/documentation-fragment.json",
                blobSha: fragmentBlob,
                lastVerifiedAt: observedAt,
              },
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    git(["add", "contracts/documentation/documentation-fragment.json", "contracts/documentation/documentation-system-catalog.json"]);
    git(["commit", "-m", "add synced fragment and catalog"]);

    const runFragmentPrecheck = () => {
      const { lines, output } = collectOutput();
      const result = runPrecheck({
        checks: createChecks({
          repositoryRoot: dir,
          nodePath: process.execPath,
          flutterPath: "flutter",
          dartPath: "dart",
          checkChangedMobileCoverage: false,
          runCommand: (executable, args, options) => {
            if (args[0] === "tools/repo/refresh-documentation-fragment.mjs") {
              return defaultRunCommand(executable, [refreshScript, ...args.slice(1)], options);
            }
            return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
          },
        }),
        output,
      });
      return { result, text: lines.join("\n") };
    };

    // 1) Initial clean state passes
    const initial = runFragmentPrecheck();
    assert.equal(initial.result.ok, true);
    assert.match(initial.text, /^PASS documentation-fragment-sync$/m);

    // 2) Uncommitted workflow edit fails closed before commit
    writeFileSync(workflowPath, "name: Backend CI\non: [push, pull_request]\n");
    const uncommitted = runFragmentPrecheck();
    assert.equal(uncommitted.result.ok, false);
    assert.deepEqual(
      uncommitted.result.results.filter((entry) => !entry.ok).map((entry) => entry.name),
      ["documentation-fragment-sync"],
    );
    assert.match(uncommitted.text, /has uncommitted working tree changes/);

    // 3) Committed workflow edit without fragment refresh fails closed with blob drift
    git(["add", ".github/workflows/backend-ci.yml"]);
    git(["commit", "-m", "edit workflow without fragment refresh"]);
    const drifted = runFragmentPrecheck();
    assert.equal(drifted.result.ok, false);
    assert.deepEqual(
      drifted.result.results.filter((entry) => !entry.ok).map((entry) => entry.name),
      ["documentation-fragment-sync"],
    );
    assert.match(drifted.text, /DRIFT DETECTED/);
    assert.match(drifted.text, /\.github\/workflows\/backend-ci\.yml: blob changed/);

    // 4) Refresh fragment + catalog, then tamper catalog -> fails closed on catalog drift
    execFileSync(process.execPath, [refreshScript, "--worktree"], { cwd: dir, encoding: "utf8" });
    const syncedCatalogText = readFileSync(catalogPath, "utf8");
    const staleCatalog = JSON.parse(syncedCatalogText);
    staleCatalog.repositories[0].fragment.blobSha = "0".repeat(40);
    writeFileSync(catalogPath, JSON.stringify(staleCatalog, null, 2) + "\n");
    const catalogDrift = runFragmentPrecheck();
    assert.equal(catalogDrift.result.ok, false);
    assert.match(catalogDrift.text, /catalog blobSha/);

    // 5) Restore synced catalog -> passes
    writeFileSync(catalogPath, syncedCatalogText);
    const synced = runFragmentPrecheck();
    assert.equal(synced.result.ok, true);
    assert.match(synced.text, /^PASS documentation-fragment-sync$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("precheck release-governance-contracts runs production readiness hash bindings and fails closed on drift", () => {
  const { lines: passLines, output: passOutput } = collectOutput();
  const livePass = runPrecheck({
    checks: createChecks({
      repositoryRoot,
      nodePath: process.execPath,
      flutterPath: "flutter",
      dartPath: "dart",
      checkChangedMobileCoverage: false,
      runCommand: (executable, args, options) => {
        if (args.includes("tools/ops/validate-production-readiness-evidence.test.mjs")) {
          return defaultRunCommand(executable, args, options);
        }
        return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
      },
    }),
    output: passOutput,
  });
  assert.equal(livePass.ok, true);
  assert.match(passLines.join("\n"), /^PASS release-governance-contracts$/m);

  const { lines: failLines, output: failOutput } = collectOutput();
  const drifted = runPrecheck({
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      checkChangedMobileCoverage: false,
      runCommand: (executable, args) => {
        if (args.includes("tools/ops/validate-production-readiness-evidence.test.mjs")) {
          return {
            ok: false,
            exitCode: 1,
            signal: null,
            stdout: "",
            stderr: "AssertionError [ERR_ASSERTION]: fixed-release-procedure-change: .github/workflows/release-artifacts.yml",
            error: null,
          };
        }
        return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
      },
    }),
    output: failOutput,
  });
  assert.equal(drifted.ok, false);
  assert.deepEqual(
    drifted.results.filter((entry) => !entry.ok).map((entry) => entry.name),
    ["release-governance-contracts"],
  );
  assert.match(failLines.join("\n"), /^FAIL release-governance-contracts:/m);
  assert.match(failLines.join("\n"), /fixed-release-procedure-change: \.github\/workflows\/release-artifacts\.yml/);
});

test("precheck candidate-pinned-input-reads runs live audit and fails closed on unallowlisted reads", () => {
  const { lines: passLines, output: passOutput } = collectOutput();
  const livePass = runPrecheck({
    checks: createChecks({
      repositoryRoot,
      nodePath: process.execPath,
      flutterPath: "flutter",
      dartPath: "dart",
      checkChangedMobileCoverage: false,
      runCommand: (executable, args, options) => {
        if (args.includes("tools/ci/guard-candidate-pinned-input-reads.mjs")) {
          return defaultRunCommand(executable, args, options);
        }
        return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
      },
    }),
    output: passOutput,
  });
  assert.equal(livePass.ok, true);
  assert.match(passLines.join("\n"), /^PASS candidate-pinned-input-reads$/m);

  const { lines: failLines, output: failOutput } = collectOutput();
  const violated = runPrecheck({
    checks: createChecks({
      repositoryRoot,
      nodePath: "node",
      flutterPath: "flutter",
      dartPath: "dart",
      checkChangedMobileCoverage: false,
      runCommand: (_executable, args) => {
        if (args.includes("tools/ci/guard-candidate-pinned-input-reads.mjs")) {
          return {
            ok: false,
            exitCode: 1,
            signal: null,
            stdout: "",
            stderr: '{"status":"FAIL","violationCount":1,"violations":[{"code":"UNALLOWLISTED_PINNED_INPUT_READ"}]}',
            error: null,
          };
        }
        return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
      },
    }),
    output: failOutput,
  });
  assert.equal(violated.ok, false);
  assert.deepEqual(
    violated.results.filter((entry) => !entry.ok).map((entry) => entry.name),
    ["candidate-pinned-input-reads"],
  );
  assert.match(failLines.join("\n"), /^FAIL candidate-pinned-input-reads:/m);
  assert.match(failLines.join("\n"), /UNALLOWLISTED_PINNED_INPUT_READ/);
});

test("runPrecheck emits per-check and total timings when timings are enabled", () => {
  const checks = [
    { name: "sync-a", run: () => ({ ok: true }) },
    { name: "sync-b", run: () => ({ ok: true }) },
  ];
  const { lines, output } = collectOutput();
  const result = runPrecheck({ checks, output, showTimings: true });
  assert.equal(result.ok, true);
  const text = lines.join("\n");
  assert.match(text, /^PASS sync-a \(\d+ms\)$/m);
  assert.match(text, /^PASS sync-b \(\d+ms\)$/m);
  assert.match(text, /^PASS all 2 prechecks in \d+ms$/m);
});

test("check:all delegates to gates-only precheck with unique gate commands", () => {
  const packageJson = JSON.parse(
    readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
  );
  assert.equal(packageJson.scripts["check:all"], "node tools/ci/precheck.mjs --gates-only");
  const noop = () => ({ ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null });
  const gates = createNodeGateChecks({ repositoryRoot, nodePath: "node", runCommand: noop });
  assert.equal(gates.length, 8);
  const commands = gates.map((check) => check.command.join(" "));
  assert.equal(new Set(commands).size, commands.length);
});

test("runPrecheckAsync executes independent checks concurrently and emits per-check timings", async () => {
  let active = 0;
  let peakActive = 0;
  const checks = Array.from({ length: 6 }, (_, index) => ({
    name: `async-check-${index}`,
    run() {
      return { ok: true };
    },
    async runAsync() {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise((resolve) => setTimeout(resolve, 25));
      active -= 1;
      return index === 3 ? { ok: false, detail: "boom" } : { ok: true };
    },
  }));
  const { lines, output } = collectOutput();
  const result = await runPrecheckAsync({ checks, output, concurrency: 3, showTimings: true });
  assert.equal(result.ok, false);
  assert.ok(peakActive >= 2 && peakActive <= 3, `expected peak concurrency 2..3, got ${peakActive}`);
  assert.deepEqual(result.results.map((entry) => entry.name), checks.map((c) => c.name));
  const text = lines.join("\n");
  assert.match(text, /^PASS async-check-0 \(\d+ms\)$/m);
  assert.match(text, /^FAIL async-check-3 \(\d+ms\): boom$/m);
  assert.match(text, /^FAILED 1\/6 prechecks in \d+ms: async-check-3$/m);
});

test("filterChecksForChangedFiles scopes checks by area and fails closed on precheck/package edits", () => {
  const noop = () => ({ ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null });
  const checks = createChecks({
    repositoryRoot,
    nodePath: "node",
    flutterPath: "flutter",
    dartPath: "dart",
    runCommand: noop,
  });

  const backendScoped = filterChecksForChangedFiles(checks, ["backend/src/main/java/App.java"]);
  assert.deepEqual(
    backendScoped.map((c) => c.name),
    ["boundaries", "backend-ci-gradle-contracts", "backend-critical-coverage", "documentation-fragment-sync"],
  );

  const backendTestScoped = filterChecksForChangedFiles(checks, ["backend/src/test/java/AppTest.java"]);
  assert.ok(
    backendTestScoped.some((c) => c.name === "backend-critical-coverage"),
    "backend-critical-coverage must run when backend Java tests change",
  );

  const openApiScoped = filterChecksForChangedFiles(checks, ["contracts/api/journey-v3.openapi.yaml"]);
  assert.ok(
    openApiScoped.some((c) => c.name === "openapi-compat"),
    "openapi-compat must run when contracts/api/*.openapi.yaml changes",
  );

  const bundleContractScoped = filterChecksForChangedFiles(checks, [
    "contracts/datapack/server-route-bundle-build-contract.json",
  ]);
  assert.ok(
    bundleContractScoped.some((c) => c.name === "basemap-provenance"),
    "basemap-provenance must run when server-route-bundle-build-contract changes",
  );

  for (const boundFile of [
    ".github/workflows/datapack-release.yml",
    "tools/release/mobile-release-standard.mjs",
    "tools/ops/validate-production-readiness-evidence.test.mjs",
  ]) {
    const boundScoped = filterChecksForChangedFiles(checks, [boundFile]);
    assert.ok(
      boundScoped.some((c) => c.name === "release-governance-contracts"),
      `release-governance-contracts must run when ${boundFile} changes`,
    );
  }

  for (const securityFile of [
    ".github/workflows/security-scan.yml",
    ".trivyignore.yaml",
    "backend/osv-scanner.toml",
    "tools/security/security-scan-workflow.test.mjs",
    "tools/ci/security-scan-scope.mjs",
  ]) {
    const securityScoped = filterChecksForChangedFiles(checks, [securityFile]);
    assert.ok(
      securityScoped.some((c) => c.name === "workflow-security-contracts"),
      `workflow-security-contracts must run when ${securityFile} changes`,
    );
  }

  const platformScoped = filterChecksForChangedFiles(checks, ["tools/platform/deploy-observability-config-recovery.test.mjs"]);
  assert.deepEqual(
    platformScoped.map((c) => c.name),
    ["test-ownership", "platform-observability-contracts", "documentation-fragment-sync"],
  );

  const datapackScoped = filterChecksForChangedFiles(checks, ["tools/datapack/build-seoul-measured-transfer-metrics.test.mjs"]);
  assert.deepEqual(
    datapackScoped.map((c) => c.name),
    ["test-ownership", "candidate-pinned-input-reads", "documentation-fragment-sync"],
  );
  const pinnedGuardCheck = datapackScoped.find((c) => c.name === "candidate-pinned-input-reads");
  assert.deepEqual(pinnedGuardCheck.command, ["node", "tools/ci/guard-candidate-pinned-input-reads.mjs"]);

  const precheckSelfEdit = filterChecksForChangedFiles(checks, ["tools/ci/precheck.mjs"]);
  assert.equal(precheckSelfEdit.length, checks.length);

  const packageSelfEdit = filterChecksForChangedFiles(checks, ["package.json"]);
  assert.equal(packageSelfEdit.length, checks.length);

  assert.deepEqual(
    filterChecksForChangedFiles(checks, []).map((c) => c.name),
    ["documentation-fragment-sync"],
  );
  assert.deepEqual(
    filterChecksForChangedFiles(checks, ["README.md"]).map((c) => c.name),
    ["documentation-fragment-sync"],
  );
  assert.deepEqual(
    filterChecksForChangedFiles(checks, null).map((c) => c.name),
    checks.map((c) => c.name),
  );

  assert.deepEqual(
    createNodeGateChecks({ repositoryRoot, nodePath: "node", runCommand: noop }).map((c) => c.name),
    ["contracts", "boundaries", "workflow-security-contracts", "release-governance-contracts", "candidate-chain-trigger-paths", "datapack-auto-publish-guards", "schedule-refresh-guards", "documentation-fragment-sync"],
  );
  assert.deepEqual(
    parsePrecheckArgs(["--changed-only", "--gates-only", "--base", "HEAD~1", "--concurrency", "6", "--sequential", "--no-timings"]),
    { changedOnly: true, gatesOnly: true, base: "HEAD~1", concurrency: 6, sequential: true, timings: false },
  );
  assert.deepEqual(
    parsePrecheckArgs(["--only", "boundaries,release-governance-contracts", "--stream", "--help"]),
    {
      changedOnly: false,
      gatesOnly: false,
      base: "origin/main",
      concurrency: 4,
      sequential: false,
      timings: true,
      only: ["boundaries", "release-governance-contracts"],
      stream: true,
      help: true,
    },
  );
  assert.throws(() => parsePrecheckArgs(["--unknown-flag"]), /unknown precheck argument: --unknown-flag/);
  assert.throws(() => parsePrecheckArgs(["--base"]), /--base requires a git reference value/);
  assert.throws(() => parsePrecheckArgs(["--base", "--gates-only"]), /--base requires a git reference value/);
  assert.throws(() => parsePrecheckArgs(["--only"]), /--only requires a comma-separated list of check names/);
  assert.throws(() => parsePrecheckArgs(["--only", " , "]), /--only requires at least one check name/);
  assert.throws(() => parsePrecheckArgs(["--concurrency"]), /--concurrency requires an integer from 1 to 16/);
  assert.throws(() => parsePrecheckArgs(["--concurrency", "0"]), /--concurrency must be an integer from 1 to 16/);
  assert.throws(() => parsePrecheckArgs(["--concurrency", "17"]), /--concurrency must be an integer from 1 to 16/);
  assert.throws(() => parsePrecheckArgs(["--concurrency", "4px"]), /--concurrency must be an integer from 1 to 16/);

  assert.deepEqual(
    filterChecksByNames(checks, ["release-governance-contracts", "boundaries"]).map((c) => c.name),
    ["boundaries", "release-governance-contracts"],
  );
  assert.throws(
    () => filterChecksByNames(checks, ["boundaries", "nonexistent-check"]),
    /unknown precheck name\(s\): nonexistent-check/,
  );

  const defaultCoverageEnv = resolvePrecheckCoverageEnv(
    ["--only", "coverage-ratchet"],
    parsePrecheckArgs(["--only", "coverage-ratchet"]),
    {},
  );
  assert.equal(defaultCoverageEnv.PRECHECK_COVERAGE_BASE_REF, undefined);

  const cliBaseEnv = resolvePrecheckCoverageEnv(
    ["--base", "9ac8a6063", "--only", "coverage-ratchet"],
    parsePrecheckArgs(["--base", "9ac8a6063", "--only", "coverage-ratchet"]),
    {},
  );
  assert.equal(cliBaseEnv.PRECHECK_COVERAGE_BASE_REF, "9ac8a6063");

  const explicitEnvOverride = resolvePrecheckCoverageEnv(
    ["--base", "9ac8a6063", "--only", "coverage-ratchet"],
    parsePrecheckArgs(["--base", "9ac8a6063", "--only", "coverage-ratchet"]),
    { PRECHECK_COVERAGE_BASE_REF: "HEAD~2" },
  );
  assert.equal(explicitEnvOverride.PRECHECK_COVERAGE_BASE_REF, "HEAD~2");
});

test("runPrecheckAsync streams completed check output immediately when stream is enabled", async () => {
  const checks = [
    {
      name: "slow-first",
      run() {
        return { ok: true };
      },
      async runAsync() {
        await new Promise((resolve) => setTimeout(resolve, 45));
        return { ok: true };
      },
    },
    {
      name: "fast-second",
      run() {
        return { ok: true };
      },
      async runAsync() {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { ok: true };
      },
    },
  ];
  const { lines, output } = collectOutput();
  const result = await runPrecheckAsync({ checks, output, concurrency: 2, showTimings: true, stream: true });
  assert.equal(result.ok, true);
  assert.deepEqual(result.results.map((entry) => entry.name), ["slow-first", "fast-second"]);
  assert.match(lines[0], /^PASS fast-second \(\d+ms\)$/);
  assert.match(lines[1], /^PASS slow-first \(\d+ms\)$/);
});

test("collectChangedFilesSinceBase parses porcelain rename and quoted entries", () => {
  const fakeRunGit = (_exe, args) => {
    if (args.includes("diff")) {
      return { ok: true, exitCode: 0, signal: null, stdout: "tools/ci/precheck.mjs\n", stderr: "", error: null };
    }
    return {
      ok: true,
      exitCode: 0,
      signal: null,
      stdout: 'R  tools/ci/old.mjs -> tools/ci/new.mjs\n?? "tools/ci/quoted name.mjs"\n',
      stderr: "",
      error: null,
    };
  };
  assert.deepEqual(
    collectChangedFilesSinceBase(repositoryRoot, "origin/main", fakeRunGit),
    ["tools/ci/new.mjs", "tools/ci/old.mjs", "tools/ci/precheck.mjs", "tools/ci/quoted name.mjs"],
  );
});

test("mobile format and backend coverage local prechecks mirror the CI enforcement commands", () => {
  const mobileWorkflow = readFileSync(
    path.join(repositoryRoot, ".github/workflows/mobile-ci.yml"),
    "utf8",
  );
  assert.match(
    mobileWorkflow,
    /- name: Check format\n\s+working-directory: apps\/mobile\n\s+run: dart format --output=none --set-exit-if-changed lib test/u,
  );
  const backendWorkflow = readFileSync(
    path.join(repositoryRoot, ".github/workflows/backend-ci.yml"),
    "utf8",
  );
  for (const literal of [
    "node tools/ci/backend-coverage-gate.mjs verdict",
    "--policy backend/quality/jacoco-coverage-policy.json",
    "--baseline backend/quality/jacoco-coverage-baseline.json",
    "--raw-xml backend/build/reports/jacoco/test/jacocoTestReport.xml",
  ]) {
    assert.ok(backendWorkflow.includes(literal), `backend workflow must keep ${literal}`);
  }

  const calls = [];
  const noop = (executable, args, options) => {
    calls.push({ executable, args, cwd: options.cwd });
    return { ok: true, exitCode: 0, signal: null, stdout: "", stderr: "", error: null };
  };
  const checks = createChecks({
    repositoryRoot,
    nodePath: "node",
    flutterPath: "flutter",
    dartPath: "dart",
    runCommand: noop,
  });
  const mobileScoped = filterChecksForChangedFiles(checks, ["apps/mobile/lib/features/stations/presentation/station_detail_facility_info.dart"]);
  assert.ok(mobileScoped.some((c) => c.name === "mobile-status-voice-inventory"));
  assert.ok(mobileScoped.some((c) => c.name === "mobile-dart-format"));
  const formatCheck = mobileScoped.find((c) => c.name === "mobile-dart-format");
  assert.deepEqual(formatCheck.command, [
    "dart",
    "format",
    "--output=none",
    "--set-exit-if-changed",
    "lib",
    "test",
  ]);
  assert.equal(formatCheck.run().ok, true);
  assert.deepEqual(calls.at(-1), {
    executable: "dart",
    args: ["format", "--output=none", "--set-exit-if-changed", "lib", "test"],
    cwd: path.join(repositoryRoot, "apps/mobile"),
  });

  const backendScoped = filterChecksForChangedFiles(checks, [
    "backend/src/main/java/com/easysubway/journey/application/JourneySessionService.java",
    "backend/src/test/java/com/easysubway/journey/application/JourneySessionServiceTest.java",
  ]);
  const coverageCheck = backendScoped.find((c) => c.name === "backend-critical-coverage");
  assert.ok(coverageCheck);
  assert.deepEqual(coverageCheck.command, [
    "node",
    "tools/ci/backend-coverage-local-guard.mjs",
    "--base",
    "origin/main",
  ]);
});

test("CI tooling production modules use an explicit comparator for every sort", () => {
  const files = [];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs")) {
        files.push(fullPath);
      }
    }
  };
  visit(path.join(repositoryRoot, "tools/ci"));
  const offenders = files.filter((file) => /\.(?:sort|toSorted)\(\s*\)/u.test(readFileSync(file, "utf8")));
  assert.deepEqual(offenders, []);
});

test("collectChangedFilesSinceBase disables git quotepath so non-ASCII paths match prefixes", () => {
  const { dir } = createTempCoverageRepo();
  try {
    assert.deepEqual(collectChangedFilesSinceBase(dir, "origin/main"), []);
    const nonAsciiPath = path.join(dir, "apps/mobile/lib/features/sample/노선_도움.dart");
    writeFileSync(nonAsciiPath, "int helper() => 1;\n");
    const changed = collectChangedFilesSinceBase(dir, "origin/main");
    assert.ok(
      changed.includes("apps/mobile/lib/features/sample/노선_도움.dart"),
      `expected decoded non-ASCII path, got: ${JSON.stringify(changed)}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit-check.sh fails closed on invalid JSON and stages both fragment and catalog on --fix", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pre-commit-fail-closed-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  try {
    git(["init", "-b", "main"]);
    mkdirSync(path.join(dir, "contracts/documentation"), { recursive: true });
    mkdirSync(path.join(dir, "tools/repo"), { recursive: true });
    mkdirSync(path.join(dir, "tools/lib"), { recursive: true });
    mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
    writeFileSync(path.join(dir, "contracts/documentation/documentation-fragment.json"), "{ invalid json");
    copyFileSync(
      path.join(repositoryRoot, "tools/lib/git-blob-hash.mjs"),
      path.join(dir, "tools/lib/git-blob-hash.mjs"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/repo/refresh-documentation-fragment.mjs"),
      path.join(dir, "tools/repo/refresh-documentation-fragment.mjs"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/repo/pre-commit-check.sh"),
      path.join(dir, "tools/repo/pre-commit-check.sh"),
    );
    assert.throws(
      () => execFileSync("bash", ["tools/repo/pre-commit-check.sh"], { cwd: dir, encoding: "utf8", stdio: "pipe" }),
      (error) => error.status !== 0,
    );

    // Valid tracked workflow + fragment + catalog: --fix must stage BOTH fragment and catalog.
    const workflowPath = path.join(dir, ".github/workflows/backend-ci.yml");
    writeFileSync(workflowPath, "name: Backend CI\non: push\n");
    git(["add", ".github/workflows/backend-ci.yml"]);
    git(["commit", "-m", "initial"]);

    const headSha = git(["rev-parse", "HEAD"]).trim();
    const workflowBlob = git(["hash-object", ".github/workflows/backend-ci.yml"]).trim();
    const observedAt = "2026-12-20T00:00:00.000Z";
    const identity = `git:${headSha}:.github/workflows/backend-ci.yml:${workflowBlob}`;
    const fragmentPath = path.join(dir, "contracts/documentation/documentation-fragment.json");
    writeFileSync(
      fragmentPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          repository: "AquilaXk/easysubway",
          sourceSha: headSha,
          status: "ACTIVE",
          lastVerifiedAt: observedAt,
          resources: [
            {
              resource: "AquilaXk/easysubway:.github/workflows/backend-ci.yml",
              sourceSurface: "TRACKED",
              canonicalIdentity: identity,
              lastVerifiedIdentity: identity,
              lastVerifiedAt: observedAt,
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    const fragmentBlob = git(["hash-object", "contracts/documentation/documentation-fragment.json"]).trim();
    writeFileSync(
      path.join(dir, "contracts/documentation/documentation-system-catalog.json"),
      JSON.stringify(
        {
          schemaVersion: 1,
          repositories: [
            {
              repository: "AquilaXk/easysubway",
              status: "ACTIVE",
              fragment: {
                path: "contracts/documentation/documentation-fragment.json",
                blobSha: fragmentBlob,
                lastVerifiedAt: observedAt,
              },
            },
          ],
        },
        null,
        2,
      ) + "\n",
    );
    git(["add", "contracts/documentation/documentation-fragment.json", "contracts/documentation/documentation-system-catalog.json"]);
    git(["commit", "-m", "add synced fragment and catalog"]);

    // Modify & stage tracked workflow while auto-refresh is disabled -> must fail closed and emit drift diagnostics.
    writeFileSync(workflowPath, "name: Backend CI\non: [push, pull_request]\n");
    git(["add", ".github/workflows/backend-ci.yml"]);
    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, EASYSUBWAY_AUTO_REFRESH_FRAGMENT: "false" },
        }),
      (error) =>
        error.status !== 0 &&
        String(error.stderr).includes("Commit blocked") &&
        String(error.stderr).includes("uncommitted working tree changes"),
    );

    // Unsupported CLI flags must fail closed instead of silently exiting 0.
    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh", "--typo"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, EASYSUBWAY_AUTO_REFRESH_FRAGMENT: "false" },
        }),
      (error) =>
        error.status === 2 &&
        String(error.stderr).includes("Unsupported argument"),
    );

    // --fix must fail closed when tracked files still have uncommitted edits (no false staging).
    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh", "--fix"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, EASYSUBWAY_AUTO_REFRESH_FRAGMENT: "false" },
        }),
      (error) => error.status !== 0,
    );
    assert.deepEqual(
      git(["diff", "--cached", "--name-only"])
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean),
      [".github/workflows/backend-ci.yml"],
    );

    // Commit the tracked workflow change to create committed drift, then run --fix.
    // --fix must synchronize AND stage BOTH documentation-fragment.json and documentation-system-catalog.json.
    git(["commit", "-m", "edit workflow without fragment refresh"]);
    const updatedHeadSha = git(["rev-parse", "HEAD"]).trim();
    const fixOutput = execFileSync("bash", ["tools/repo/pre-commit-check.sh", "--fix"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, EASYSUBWAY_AUTO_REFRESH_FRAGMENT: "false" },
    });
    assert.match(fixOutput, /synchronized and staged/);

    const stagedFiles = git(["diff", "--cached", "--name-only"])
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    assert.deepEqual(stagedFiles, [
      "contracts/documentation/documentation-fragment.json",
      "contracts/documentation/documentation-system-catalog.json",
    ]);

    const syncedFragment = JSON.parse(readFileSync(fragmentPath, "utf8"));
    const catalogPath = path.join(dir, "contracts/documentation/documentation-system-catalog.json");
    const syncedCatalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    const expectedFragmentBlob = git(["hash-object", "contracts/documentation/documentation-fragment.json"]).trim();
    assert.equal(syncedFragment.sourceSha, updatedHeadSha);
    assert.equal(syncedCatalog.repositories[0].fragment.blobSha, expectedFragmentBlob);
    assert.equal(syncedCatalog.repositories[0].fragment.lastVerifiedAt, syncedFragment.lastVerifiedAt);

    // Verify fragment + catalog are now IN SYNC under --worktree --check.
    execFileSync(
      process.execPath,
      ["tools/repo/refresh-documentation-fragment.mjs", "--worktree", "--check"],
      { cwd: dir, encoding: "utf8", stdio: "pipe" },
    );

    // Commit the synced files and verify running --fix again is an idempotent no-op.
    git(["commit", "-m", "sync fragment and catalog"]);
    execFileSync("bash", ["tools/repo/pre-commit-check.sh", "--fix"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, EASYSUBWAY_AUTO_REFRESH_FRAGMENT: "false" },
    });
    assert.equal(git(["diff", "--cached", "--name-only"]).trim(), "");

    // Unborn HEAD repository with valid fragment must exit 0 cleanly without crashing on git diff HEAD.
    const freshDir = mkdtempSync(path.join(os.tmpdir(), "pre-commit-unborn-head-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: freshDir });
      mkdirSync(path.join(freshDir, "contracts/documentation"), { recursive: true });
      mkdirSync(path.join(freshDir, "tools/repo"), { recursive: true });
      copyFileSync(fragmentPath, path.join(freshDir, "contracts/documentation/documentation-fragment.json"));
      copyFileSync(
        path.join(repositoryRoot, "tools/repo/refresh-documentation-fragment.mjs"),
        path.join(freshDir, "tools/repo/refresh-documentation-fragment.mjs"),
      );
      copyFileSync(
        path.join(repositoryRoot, "tools/repo/pre-commit-check.sh"),
        path.join(freshDir, "tools/repo/pre-commit-check.sh"),
      );
      execFileSync("bash", ["tools/repo/pre-commit-check.sh"], { cwd: freshDir, encoding: "utf8", stdio: "pipe" });
    } finally {
      rmSync(freshDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit-check.sh blocks unformatted mobile Dart files and unwired widget test parts", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pre-commit-mobile-dart-"));
  const fakeSdkRoot = path.join(dir, "fake-sdk");
  const fakeDart = path.join(fakeSdkRoot, "bin", "dart");
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  try {
    git(["init", "-b", "main"]);
    mkdirSync(path.join(dir, "tools/repo"), { recursive: true });
    mkdirSync(path.join(dir, "apps/mobile/lib"), { recursive: true });
    mkdirSync(path.join(dir, "apps/mobile/test/support"), { recursive: true });
    mkdirSync(path.join(fakeSdkRoot, "bin"), { recursive: true });
    copyFileSync(
      path.join(repositoryRoot, "tools/repo/pre-commit-check.sh"),
      path.join(dir, "tools/repo/pre-commit-check.sh"),
    );
    writeFileSync(
      fakeDart,
      "#!/bin/sh\necho \"$@\" > dart-args.txt\nexit \"${FAKE_DART_EXIT:-0}\"\n",
    );
    chmodSync(fakeDart, 0o755);
    writeFileSync(path.join(dir, "apps/mobile/lib/sample.dart"), "void sample() {}\n");
    writeFileSync(path.join(dir, "apps/mobile/test/widget_test.dart"), "void main() {}\n");
    writeFileSync(
      path.join(dir, "apps/mobile/test/support/widget_test_orphan.dart"),
      "part of '../widget_test.dart';\n",
    );
    git(["add", "apps/mobile"]);

    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, FLUTTER_ROOT: fakeSdkRoot, FAKE_DART_EXIT: "1" },
        }),
      (error) =>
        error.status !== 0 &&
        String(error.stderr).includes("Unformatted mobile Dart files"),
    );
    assert.equal(
      readFileSync(path.join(dir, "apps/mobile/dart-args.txt"), "utf8").trim(),
      "format --output=none --set-exit-if-changed lib test",
    );

    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { ...process.env, FLUTTER_ROOT: fakeSdkRoot },
        }),
      (error) =>
        error.status !== 0 &&
        String(error.stderr).includes("not declared in widget_test.dart") &&
        String(error.stderr).includes("widget_test_orphan.dart"),
    );

    writeFileSync(
      path.join(dir, "apps/mobile/test/widget_test.dart"),
      "part 'support/widget_test_orphan.dart';\n\nvoid main() {}\n",
    );
    git(["add", "apps/mobile/test/widget_test.dart"]);
    execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: { ...process.env, FLUTTER_ROOT: fakeSdkRoot },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pre-commit-check.sh blocks critical backend Java changes without fresh ratchet-clean JaCoCo report", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "pre-commit-backend-coverage-"));
  const git = (args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  try {
    git(["init", "-b", "main"]);
    mkdirSync(path.join(dir, "tools/repo"), { recursive: true });
    mkdirSync(path.join(dir, "tools/ci"), { recursive: true });
    mkdirSync(path.join(dir, "tools/lib"), { recursive: true });
    mkdirSync(path.join(dir, "backend/quality"), { recursive: true });
    mkdirSync(path.join(dir, "backend/build/reports/jacoco/test"), { recursive: true });
    mkdirSync(path.join(dir, "backend/src/main/java/com/easysubway/health/domain"), { recursive: true });
    copyFileSync(
      path.join(repositoryRoot, "tools/repo/pre-commit-check.sh"),
      path.join(dir, "tools/repo/pre-commit-check.sh"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/ci/backend-coverage-local-guard.mjs"),
      path.join(dir, "tools/ci/backend-coverage-local-guard.mjs"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/ci/backend-coverage-gate.mjs"),
      path.join(dir, "tools/ci/backend-coverage-gate.mjs"),
    );
    copyFileSync(
      path.join(repositoryRoot, "tools/lib/codepoint-compare.mjs"),
      path.join(dir, "tools/lib/codepoint-compare.mjs"),
    );
    copyFileSync(
      path.join(repositoryRoot, "backend/quality/jacoco-coverage-policy.json"),
      path.join(dir, "backend/quality/jacoco-coverage-policy.json"),
    );
    copyFileSync(
      path.join(repositoryRoot, "backend/quality/jacoco-coverage-baseline.json"),
      path.join(dir, "backend/quality/jacoco-coverage-baseline.json"),
    );
    const sourcePath = path.join(dir, "backend/src/main/java/com/easysubway/health/domain/HealthStatus.java");
    writeFileSync(sourcePath, "package com.easysubway.health.domain;\npublic enum HealthStatus { UP }\n");
    git(["add", "backend/src/main/java/com/easysubway/health/domain/HealthStatus.java"]);

    const nodeBinDir = path.dirname(process.execPath);
    const env = {
      ...process.env,
      PATH: `${nodeBinDir}${path.delimiter}${process.env.PATH ?? ""}`,
    };
    assert.throws(
      () =>
        execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env,
        }),
      (error) =>
        error.status !== 0 && String(error.stderr).includes("local JaCoCo report is missing"),
    );

    const reportPath = path.join(dir, "backend/build/reports/jacoco/test/jacocoTestReport.xml");
    writeFileSync(
      reportPath,
      [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd">',
        '<report name="fixture">',
        '<package name="com/easysubway/health/domain">',
        '<sourcefile name="HealthStatus.java">',
        '<line nr="1" mi="1" ci="0" mb="0" cb="0"/>',
        '<line nr="2" mi="0" ci="1" mb="0" cb="0"/>',
        '<line nr="3" mi="0" ci="1" mb="0" cb="0"/>',
        '<line nr="4" mi="0" ci="1" mb="0" cb="0"/>',
        '<line nr="5" mi="0" ci="1" mb="0" cb="0"/>',
        '<counter type="LINE" missed="1" covered="4"/>',
        "</sourcefile>",
        '<counter type="LINE" missed="1" covered="4"/>',
        "</package>",
        '<counter type="LINE" missed="1" covered="4"/>',
        "</report>",
        "",
      ].join(""),
    );
    utimesSync(reportPath, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
    execFileSync("bash", ["tools/repo/pre-commit-check.sh"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
