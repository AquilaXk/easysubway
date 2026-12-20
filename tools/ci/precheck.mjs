#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseBaselineBytes, parsePolicyBytes } from "./mobile-coverage-ratchet.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_BUFFER = 16 * 1024 * 1024;
const COVERAGE_IGNORE_DIRECTIVE = /\/\/\s*coverage:ignore-(?:line|start|end|file)[\w\d\s]*$/u;
const MOBILE_DART_PATHSPEC = ":(glob)apps/mobile/lib/**/*.dart";

function resolveSdkExecutable(binaryName, { env = process.env, repositoryRoot = REPOSITORY_ROOT } = {}) {
  if (typeof env.FLUTTER_ROOT === "string" && env.FLUTTER_ROOT.trim().length > 0) {
    // Explicit FLUTTER_ROOT fails closed if misconfigured instead of silently falling back to PATH.
    return path.join(env.FLUTTER_ROOT.trim(), "bin", binaryName);
  }
  for (const relPath of [
    path.join(".fvm", "flutter_sdk", "bin", binaryName),
    path.join("apps", "mobile", ".fvm", "flutter_sdk", "bin", binaryName),
  ]) {
    const candidate = path.join(repositoryRoot, relPath);
    if (existsSync(candidate)) return candidate;
  }
  return binaryName;
}

export function resolveFlutterExecutable(env = process.env, repositoryRoot = REPOSITORY_ROOT) {
  return resolveSdkExecutable("flutter", { env, repositoryRoot });
}

export function resolveDartExecutable(env = process.env, repositoryRoot = REPOSITORY_ROOT) {
  return resolveSdkExecutable("dart", { env, repositoryRoot });
}

export function defaultRunCommand(executable, args, options) {
  const result = spawnSync(executable, args, { ...options, maxBuffer: MAX_BUFFER });
  return {
    ok: result.status === 0,
    exitCode: result.status,
    signal: result.signal,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
    error: result.error ? result.error.message : null,
  };
}

function commandCheck({
  name,
  executable,
  args = [],
  cwd,
  commandLabel,
  runCommand,
}) {
  return {
    name,
    command: [executable, ...args],
    run() {
      const result = runCommand(executable, args, {
        cwd,
        encoding: "utf8",
        env: process.env,
      });
      if (result.ok) return { ok: true };
      const exit = result.signal
        ? `signal ${result.signal}`
        : `status ${result.exitCode ?? "unknown"}`;
      const lines = [
        `${commandLabel} exited with ${exit}${result.error ? ` (${result.error})` : ""}`,
      ];
      if (result.stdout.trim()) lines.push("stdout:", result.stdout.trimEnd());
      if (result.stderr.trim()) lines.push("stderr:", result.stderr.trimEnd());
      return { ok: false, detail: lines.join("\n") };
    },
  };
}

function nodeCommandCheck({ name, script, args = [], repositoryRoot, nodePath, runCommand }) {
  const command = [script, ...args];
  return commandCheck({
    name,
    executable: nodePath,
    args: command,
    cwd: repositoryRoot,
    commandLabel: `node ${command.join(" ")}`,
    runCommand,
  });
}

function runGit(repositoryRoot, args, runCommand = defaultRunCommand) {
  return runCommand("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: process.env,
  });
}

function resolveCoverageBaseSha(repositoryRoot, env, runCommand) {
  const explicitRef =
    typeof env.PRECHECK_COVERAGE_BASE_REF === "string"
      ? env.PRECHECK_COVERAGE_BASE_REF.trim()
      : "";
  if (explicitRef) {
    const verify = runGit(
      repositoryRoot,
      ["rev-parse", "--verify", `${explicitRef}^{commit}`],
      runCommand,
    );
    if (!verify.ok) {
      return {
        error: `explicit PRECHECK_COVERAGE_BASE_REF "${explicitRef}" could not be resolved: ${verify.stderr.trim() || verify.error || "invalid git commit ref"}`,
      };
    }
    const sha = verify.stdout.trim();
    if (explicitRef === "HEAD") return { ref: explicitRef, sha };
    const mergeBase = runGit(repositoryRoot, ["merge-base", "HEAD", sha], runCommand);
    if (mergeBase.ok && mergeBase.stdout.trim()) {
      return { ref: explicitRef, sha: mergeBase.stdout.trim() };
    }
    return { ref: explicitRef, sha };
  }

  for (const ref of ["origin/main", "@{u}", "HEAD"]) {
    const verify = runGit(repositoryRoot, ["rev-parse", "--verify", `${ref}^{commit}`], runCommand);
    if (!verify.ok) {
      if (verify.error) {
        return { error: `unable to run git rev-parse for ${ref}: ${verify.error}` };
      }
      continue;
    }
    const sha = verify.stdout.trim();
    if (ref === "HEAD") return { ref, sha };
    const mergeBase = runGit(repositoryRoot, ["merge-base", "HEAD", sha], runCommand);
    if (mergeBase.ok && mergeBase.stdout.trim()) {
      return { ref, sha: mergeBase.stdout.trim() };
    }
    return { ref, sha };
  }
  return null;
}

function parseUnifiedZeroAddedLines(patchText, excludedPaths) {
  const addedByFile = new Map();
  let currentFile = null;
  let remainingDeleted = 0;
  let remainingAdded = 0;

  for (const row of patchText.split("\n")) {
    if (remainingDeleted > 0 || remainingAdded > 0) {
      if (row.startsWith("-") && remainingDeleted > 0) {
        remainingDeleted -= 1;
        continue;
      }
      if (row.startsWith("+") && remainingAdded > 0) {
        remainingAdded -= 1;
        continue;
      }
      if (row.startsWith("\\")) {
        continue;
      }
      throw new Error(`unexpected unified=0 diff body line while parsing ${currentFile ?? "diff"}`);
    }

    if (row.startsWith("diff --git ")) {
      currentFile = null;
      continue;
    }
    if (row.startsWith("+++ ")) {
      currentFile = row.startsWith("+++ b/") ? row.slice(6).replace(/\t$/u, "") : null;
      if (
        currentFile &&
        (!currentFile.startsWith("apps/mobile/lib/") ||
          !currentFile.endsWith(".dart") ||
          excludedPaths.has(currentFile))
      ) {
        currentFile = null;
      }
      continue;
    }
    const match = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(row);
    if (!match) continue;
    remainingDeleted = match[1] === undefined ? 1 : Number(match[1]);
    const start = Number(match[2]);
    remainingAdded = match[3] === undefined ? 1 : Number(match[3]);
    if (!currentFile || remainingAdded === 0) continue;
    let lines = addedByFile.get(currentFile);
    if (!lines) {
      lines = new Set();
      addedByFile.set(currentFile, lines);
    }
    for (let line = start; line < start + remainingAdded; line += 1) {
      lines.add(line);
    }
  }
  if (remainingDeleted !== 0 || remainingAdded !== 0) {
    throw new Error("truncated unified=0 diff hunk");
  }
  return addedByFile;
}

function parseLocalLcov(lcovText) {
  const records = new Map();
  let currentFile = null;
  let lines = null;
  for (const rawLine of lcovText.split(/\r?\n/u)) {
    if (rawLine.startsWith("SF:")) {
      const sf = rawLine.slice(3).replaceAll("\\", "/");
      if (sf.startsWith("apps/mobile/lib/")) {
        currentFile = sf;
      } else if (sf.startsWith("lib/")) {
        currentFile = `apps/mobile/${sf}`;
      } else {
        currentFile = null;
      }
      lines = currentFile ? (records.get(currentFile) ?? new Map()) : null;
      if (currentFile) records.set(currentFile, lines);
      continue;
    }
    if (currentFile && lines && rawLine.startsWith("DA:")) {
      const match = /^DA:(\d+),(\d+)/u.exec(rawLine);
      if (match) {
        const lineNumber = Number(match[1]);
        const hits = Number(match[2]);
        lines.set(lineNumber, (lines.get(lineNumber) ?? 0) + hits);
      }
      continue;
    }
    if (rawLine === "end_of_record") {
      currentFile = null;
      lines = null;
    }
  }
  return records;
}

export function checkChangedMobileLineCoverage({
  repositoryRoot = REPOSITORY_ROOT,
  policy,
  env = process.env,
  lcovPath,
  runCommand = defaultRunCommand,
}) {
  const excludedPaths = new Set((policy.exclusions ?? []).map((entry) => entry.path));
  const base = resolveCoverageBaseSha(repositoryRoot, env, runCommand);
  if (base?.error) {
    return { ok: false, detail: base.error };
  }
  if (!base) {
    return { ok: true, summary: "no git commit history to diff changed mobile lines" };
  }
  const diffResult = runGit(
    repositoryRoot,
    [
      "-c",
      "core.quotepath=false",
      "-c",
      "color.diff=never",
      "-c",
      "diff.noprefix=false",
      "-c",
      "diff.mnemonicPrefix=false",
      "-c",
      "diff.renameLimit=10000",
      "diff",
      "--no-ext-diff",
      "--no-color",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      "--diff-algorithm=myers",
      "--find-renames=90%",
      "--find-copies=90%",
      "--find-copies-harder",
      "--unified=0",
      base.sha,
      "--",
      MOBILE_DART_PATHSPEC,
    ],
    runCommand,
  );
  if (!diffResult.ok) {
    return {
      ok: false,
      detail: `unable to diff changed mobile Dart files against ${base.ref} (${base.sha}): ${diffResult.stderr.trim() || diffResult.error || "git diff failed"}`,
    };
  }
  let addedByFile;
  try {
    addedByFile = parseUnifiedZeroAddedLines(diffResult.stdout, excludedPaths);
  } catch (error) {
    return {
      ok: false,
      detail: `unable to parse git diff for changed mobile Dart files: ${error.message}`,
    };
  }

  const untracked = runGit(
    repositoryRoot,
    ["ls-files", "-z", "--others", "--exclude-standard", "--", "apps/mobile/lib"],
    runCommand,
  );
  if (!untracked.ok) {
    return {
      ok: false,
      detail: `unable to list untracked mobile Dart files: ${untracked.stderr.trim() || untracked.error || "git ls-files failed"}`,
    };
  }
  if (untracked.stdout) {
    for (const relPath of untracked.stdout.split("\0")) {
      if (!relPath || !relPath.endsWith(".dart") || excludedPaths.has(relPath)) continue;
      const absPath = path.join(repositoryRoot, relPath);
      if (!existsSync(absPath)) continue;
      const text = readFileSync(absPath, "utf8");
      const lineCount = text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0;
      const lineSet = new Set();
      for (let line = 1; line <= lineCount; line += 1) lineSet.add(line);
      if (lineSet.size > 0) addedByFile.set(relPath, lineSet);
    }
  }

  if (addedByFile.size === 0) {
    return { ok: true, summary: "no changed mobile production Dart lines" };
  }

  const sortedFiles = [...addedByFile.keys()].sort();
  const ignoreDirectiveFiles = [];
  let newestSourceMtimeMs = 0;
  let newestSourceFile = null;
  for (const relPath of sortedFiles) {
    const absPath = path.join(repositoryRoot, relPath);
    if (!existsSync(absPath)) continue;
    const mtimeMs = statSync(absPath).mtimeMs;
    if (mtimeMs > newestSourceMtimeMs) {
      newestSourceMtimeMs = mtimeMs;
      newestSourceFile = relPath;
    }
    const sourceText = readFileSync(absPath, "utf8");
    if (sourceText.split("\n").some((line) => COVERAGE_IGNORE_DIRECTIVE.test(line))) {
      ignoreDirectiveFiles.push(relPath);
    }
  }
  if (ignoreDirectiveFiles.length > 0) {
    return {
      ok: false,
      detail: `forbidden coverage:ignore directive in changed mobile source(s): ${ignoreDirectiveFiles.join(", ")}`,
    };
  }

  const resolvedLcov = lcovPath
    ? path.resolve(repositoryRoot, lcovPath)
    : typeof env.PRECHECK_MOBILE_LCOV === "string" && env.PRECHECK_MOBILE_LCOV.trim()
      ? path.resolve(repositoryRoot, env.PRECHECK_MOBILE_LCOV.trim())
      : path.join(repositoryRoot, "apps/mobile/coverage/lcov.info");
  const relLcov = path.relative(repositoryRoot, resolvedLcov) || resolvedLcov;
  const floorBp = policy.thresholds?.changedLineBasisPoints ?? 10000;

  if (!existsSync(resolvedLcov)) {
    return {
      ok: false,
      detail: [
        `changed mobile production Dart lines require ${floorBp} bp coverage, but ${relLcov} is missing`,
        `changed files (${sortedFiles.length}): ${sortedFiles.join(", ")}`,
        "remediation: run `cd apps/mobile && flutter test --coverage <affected test files>` and re-run precheck",
      ].join("\n"),
    };
  }

  const lcovMtimeMs = statSync(resolvedLcov).mtimeMs;
  if (lcovMtimeMs + 1 < newestSourceMtimeMs) {
    return {
      ok: false,
      detail: [
        `${relLcov} is older than modified Dart source ${newestSourceFile}`,
        "remediation: re-run `cd apps/mobile && flutter test --coverage <affected test files>` after editing Dart sources",
      ].join("\n"),
    };
  }

  const coverageRecords = parseLocalLcov(readFileSync(resolvedLcov, "utf8"));
  const missingInLcov = [];
  const uncoveredByFile = [];
  let executableLines = 0;
  let coveredLines = 0;

  for (const relPath of sortedFiles) {
    const fileCoverage = coverageRecords.get(relPath);
    if (!fileCoverage) {
      missingInLcov.push(relPath);
      continue;
    }
    const uncovered = [];
    for (const line of [...addedByFile.get(relPath)].sort((a, b) => a - b)) {
      if (!fileCoverage.has(line)) continue;
      executableLines += 1;
      if (fileCoverage.get(line) > 0) {
        coveredLines += 1;
      } else {
        uncovered.push(line);
      }
    }
    if (uncovered.length > 0) {
      uncoveredByFile.push(`${relPath}: ${uncovered.join(", ")}`);
    }
  }

  const achievedBp =
    executableLines === 0 ? 10000 : Math.floor((coveredLines * 10000) / executableLines);
  if (missingInLcov.length > 0 || uncoveredByFile.length > 0 || achievedBp < floorBp) {
    const header =
      executableLines === 0 && missingInLcov.length > 0
        ? `changed mobile Dart line coverage failed (${missingInLcov.length} changed file(s) missing from ${relLcov}; floor ${floorBp} bp)`
        : achievedBp < floorBp
          ? `changed mobile Dart line coverage failed (${coveredLines}/${executableLines} executable lines, ${achievedBp} bp < floor ${floorBp} bp)`
          : `changed mobile Dart line coverage failed (${coveredLines}/${executableLines} measured executable lines, ${achievedBp} bp; ${missingInLcov.length} changed file(s) missing from ${relLcov})`;
    const lines = [header];
    if (missingInLcov.length > 0) {
      lines.push(`missing LCOV record for changed file(s): ${missingInLcov.join(", ")}`);
    }
    for (const entry of uncoveredByFile) {
      lines.push(`uncovered changed lines in ${entry}`);
    }
    lines.push(
      "remediation: add tests covering the uncovered changed lines and re-run `cd apps/mobile && flutter test --coverage <affected test files>`",
    );
    return { ok: false, detail: lines.join("\n") };
  }

  return {
    ok: true,
    summary: `changed mobile Dart lines ${coveredLines}/${executableLines} covered (${achievedBp} bp across ${sortedFiles.length} file(s))`,
  };
}

function coverageRatchetCheck(
  repositoryRoot,
  {
    checkChangedMobileCoverage = false,
    env = process.env,
    lcovPath,
    runCommand = defaultRunCommand,
  } = {},
) {
  return {
    name: "coverage-ratchet",
    run() {
      let policy;
      try {
        const policyBytes = readFileSync(
          path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json"),
        );
        const baselineBytes = readFileSync(
          path.join(repositoryRoot, "tools/ci/mobile-coverage-baseline.json"),
        );
        policy = parsePolicyBytes(policyBytes);
        parseBaselineBytes(baselineBytes);
      } catch (error) {
        return {
          ok: false,
          detail: `coverage ratchet contract rejected pinned inputs: ${error.message}`,
        };
      }
      if (!checkChangedMobileCoverage) {
        return {
          ok: true,
          summary: "pinned policy and reviewed baseline provenance are valid",
        };
      }
      const changed = checkChangedMobileLineCoverage({
        repositoryRoot,
        policy,
        env,
        lcovPath,
        runCommand,
      });
      if (!changed.ok) return changed;
      return {
        ok: true,
        summary: `pinned policy and reviewed baseline provenance are valid; ${changed.summary}`,
      };
    },
  };
}

export function createChecks({
  repositoryRoot = REPOSITORY_ROOT,
  nodePath = process.execPath,
  flutterPath = resolveFlutterExecutable(process.env, repositoryRoot),
  dartPath = resolveDartExecutable(process.env, repositoryRoot),
  runCommand = defaultRunCommand,
  checkChangedMobileCoverage = runCommand === defaultRunCommand,
  env = process.env,
  lcovPath,
} = {}) {
  const shared = { repositoryRoot, nodePath, runCommand };
  const mobileCwd = path.join(repositoryRoot, "apps/mobile");
  return [
    nodeCommandCheck({ name: "boundaries", script: "tools/ci/check-boundaries.mjs", ...shared }),
    nodeCommandCheck({
      name: "mobile-cross-feature-boundary",
      script: "tools/ci/mobile-cross-feature-boundary-ratchet.mjs",
      ...shared,
    }),
    nodeCommandCheck({
      name: "basemap-provenance",
      script: "tools/ci/lib/basemap-provenance-guard.mjs",
      ...shared,
    }),
    nodeCommandCheck({
      name: "test-ownership",
      script: "tools/ci/data-test-discovery.mjs",
      args: ["verify"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "backend-ci-gradle-contracts",
      script: "--test",
      args: [
        "tools/ci/backend-ci-workflow.test.mjs",
        "tools/ci/backend-setup-composite.test.mjs",
        "tools/ci/backend-gradle-prefetch.test.mjs",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "mobile-ci-gradle-contracts",
      script: "--test",
      args: [
        "tools/ci/mobile-gradle-ci.test.mjs",
        "tools/ci/mobile-ci-parallel-lanes.test.mjs",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "release-governance-contracts",
      script: "--test",
      args: [
        "tools/ops/validate-production-readiness-evidence.test.mjs",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "documentation-fragment-sync",
      script: "tools/repo/refresh-documentation-fragment.mjs",
      args: ["--worktree", "--check"],
      ...shared,
    }),
    coverageRatchetCheck(repositoryRoot, {
      checkChangedMobileCoverage,
      env,
      lcovPath,
      runCommand,
    }),
    nodeCommandCheck({
      name: "golden-parity",
      script: "tools/ci/mobile-golden-parity.mjs",
      ...shared,
    }),
    commandCheck({
      name: "mobile-dart-format",
      executable: dartPath,
      args: ["format", "--output=none", "--set-exit-if-changed", "lib", "test"],
      cwd: mobileCwd,
      commandLabel: "dart format --output=none --set-exit-if-changed lib test",
      runCommand,
    }),
    commandCheck({
      name: "mobile-slop-baseline",
      executable: flutterPath,
      args: ["test", "test/guards/slop_pattern_guard_test.dart"],
      cwd: mobileCwd,
      commandLabel: "flutter test test/guards/slop_pattern_guard_test.dart",
      runCommand,
    }),
  ];
}

export function runPrecheck({
  checks,
  output = (line) => process.stdout.write(`${line}\n`),
}) {
  const results = [];
  for (const check of checks) {
    let result;
    try {
      result = check.run();
    } catch (error) {
      result = { ok: false, detail: error.message };
    }
    results.push({ name: check.name, ...result });
    if (result.ok) {
      output(`PASS ${check.name}${result.summary ? `: ${result.summary}` : ""}`);
    } else {
      const lines = String(result.detail ?? "check failed").split("\n");
      output(`FAIL ${check.name}: ${lines[0]}`);
      for (const line of lines.slice(1)) output(`  ${line}`);
    }
  }
  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0) {
    output(
      `FAILED ${failures.length}/${results.length} prechecks: ${failures.map((result) => result.name).join(", ")}`,
    );
    return { ok: false, results };
  }
  output(`PASS all ${results.length} prechecks`);
  return { ok: true, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = runPrecheck({ checks: createChecks() });
  process.exitCode = result.ok ? 0 : 1;
}
