#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { parseBaselineBytes, parsePolicyBytes } from "./mobile-coverage-ratchet.mjs";
import { parsePorcelainStatusLine } from "./run-affected-tests.mjs";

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

export function defaultRunCommandAsync(executable, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let spawnError = null;

    child.stdout?.on("data", (chunk) => {
      if (stdoutBytes < MAX_BUFFER) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      } else {
        truncated = true;
      }
    });
    child.stderr?.on("data", (chunk) => {
      if (stderrBytes < MAX_BUFFER) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      } else {
        truncated = true;
      }
    });
    child.on("error", (error) => {
      spawnError = error.message;
      resolve({
        ok: false,
        exitCode: null,
        signal: null,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        error: spawnError,
      });
    });
    child.on("close", (code, signal) => {
      if (spawnError !== null) return;
      resolve({
        ok: code === 0 && !truncated,
        exitCode: code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
        error: truncated ? `output exceeded MAX_BUFFER (${MAX_BUFFER} bytes)` : null,
      });
    });
  });
}

function formatCommandFailure(commandLabel, result) {
  const exit = result.signal
    ? `signal ${result.signal}`
    : `status ${result.exitCode ?? "unknown"}`;
  const lines = [
    `${commandLabel} exited with ${exit}${result.error ? ` (${result.error})` : ""}`,
  ];
  if (result.stdout.trim()) lines.push("stdout:", result.stdout.trimEnd());
  if (result.stderr.trim()) lines.push("stderr:", result.stderr.trimEnd());
  return { ok: false, detail: lines.join("\n") };
}

function commandCheck({
  name,
  executable,
  args = [],
  cwd,
  commandLabel,
  runCommand,
  runCommandAsync,
  pathPrefixes = null,
}) {
  return {
    name,
    command: [executable, ...args],
    pathPrefixes,
    run() {
      const result = runCommand(executable, args, {
        cwd,
        encoding: "utf8",
        env: process.env,
      });
      if (result.ok) return { ok: true };
      return formatCommandFailure(commandLabel, result);
    },
    async runAsync() {
      if (runCommandAsync) {
        const result = await runCommandAsync(executable, args, {
          cwd,
          encoding: "utf8",
          env: process.env,
        });
        if (result.ok) return { ok: true };
        return formatCommandFailure(commandLabel, result);
      }
      return this.run();
    },
  };
}

function nodeCommandCheck({
  name,
  script,
  args = [],
  repositoryRoot,
  nodePath,
  runCommand,
  runCommandAsync,
  pathPrefixes = null,
}) {
  const command = [script, ...args];
  return commandCheck({
    name,
    executable: nodePath,
    args: command,
    cwd: repositoryRoot,
    commandLabel: `node ${command.join(" ")}`,
    runCommand,
    runCommandAsync,
    pathPrefixes,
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

  const sortedFiles = [...addedByFile.keys()].sort(codepointCompare);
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
    pathPrefixes: ["apps/mobile/", "tools/ci/mobile-coverage-"],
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

const WORKFLOW_SECURITY_CONTRACT_TESTS = [
  "tools/ci/workflow-security-lint.test.mjs",
  "tools/security/security-scan-workflow.test.mjs",
  "tools/ci/security-scan-scope.test.mjs",
];

export function createNodeGateChecks({
  repositoryRoot = REPOSITORY_ROOT,
  nodePath = process.execPath,
  runCommand = defaultRunCommand,
  runCommandAsync = runCommand === defaultRunCommand ? defaultRunCommandAsync : null,
} = {}) {
  const shared = { repositoryRoot, nodePath, runCommand, runCommandAsync };
  return [
    nodeCommandCheck({
      name: "contracts",
      script: "tools/ci/check-contracts.mjs",
      args: ["--workspace", "contracts/workspaces/hub.json", "--current-only", "--local-contracts-only"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "boundaries",
      script: "tools/ci/check-boundaries.mjs",
      ...shared,
    }),
    nodeCommandCheck({
      name: "workflow-security-contracts",
      script: "--test",
      args: [...WORKFLOW_SECURITY_CONTRACT_TESTS],
      ...shared,
    }),
    nodeCommandCheck({
      name: "release-governance-contracts",
      script: "--test",
      args: ["tools/ops/validate-production-readiness-evidence.test.mjs"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "candidate-chain-trigger-paths",
      script: "tools/ci/sync-candidate-chain-trigger-paths.mjs",
      args: ["--check"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "datapack-auto-publish-guards",
      script: "tools/ci/precheck-datapack-auto-publish.mjs",
      ...shared,
    }),
    nodeCommandCheck({
      name: "schedule-refresh-guards",
      script: "tools/ci/precheck-schedule-refresh.mjs",
      ...shared,
    }),
    nodeCommandCheck({
      name: "documentation-fragment-sync",
      script: "tools/repo/refresh-documentation-fragment.mjs",
      args: ["--worktree", "--check"],
      ...shared,
    }),
  ];
}

function resolveReleaseGovernancePathPrefixes() {
  return [
    "release/",
    "contracts/",
    ".github/workflows/",
    "tools/ops/validate-production-readiness",
    "tools/release/",
  ];
}

export function createChecks({
  repositoryRoot = REPOSITORY_ROOT,
  nodePath = process.execPath,
  flutterPath = resolveFlutterExecutable(process.env, repositoryRoot),
  dartPath = resolveDartExecutable(process.env, repositoryRoot),
  runCommand = defaultRunCommand,
  runCommandAsync = runCommand === defaultRunCommand ? defaultRunCommandAsync : null,
  checkChangedMobileCoverage = runCommand === defaultRunCommand,
  env = process.env,
  lcovPath,
} = {}) {
  const shared = { repositoryRoot, nodePath, runCommand, runCommandAsync };
  const mobileCwd = path.join(repositoryRoot, "apps/mobile");
  return [
    nodeCommandCheck({
      name: "boundaries",
      script: "tools/ci/check-boundaries.mjs",
      pathPrefixes: ["apps/mobile/", "backend/", "contracts/", "tools/ci/check-boundaries", "tools/repo/"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "mobile-cross-feature-boundary",
      script: "tools/ci/mobile-cross-feature-boundary-ratchet.mjs",
      pathPrefixes: ["apps/mobile/", "tools/ci/mobile-cross-feature-boundary", "tools/ci/lib/mobile-dart-source-graph"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "basemap-provenance",
      script: "tools/ci/lib/basemap-provenance-guard.mjs",
      pathPrefixes: [
        "apps/mobile/assets/route_map/",
        "tools/route-map/",
        "tools/ci/lib/basemap-provenance",
        "contracts/datapack/server-route-bundle-build-contract",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "test-ownership",
      script: "tools/ci/data-test-discovery.mjs",
      args: ["verify"],
      pathPrefixes: ["tools/", ".github/workflows/data-ci.yml", "contracts/"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "candidate-pinned-input-reads",
      script: "tools/ci/guard-candidate-pinned-input-reads.mjs",
      pathPrefixes: [
        "tools/ci/",
        "tools/datapack/",
        "tools/lib/",
        "tools/release/",
        "tools/route-map/",
        "tools/routes/",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "platform-observability-contracts",
      script: "--test",
      args: [
        "tools/platform/deploy-observability-config.test.mjs",
        "tools/platform/deploy-observability-config-series.test.mjs",
        "tools/platform/deploy-observability-config-recovery.test.mjs",
        "tools/platform/observability-network.test.mjs",
        "tools/platform/shared-deploy-lock.test.mjs",
      ],
      pathPrefixes: [
        "tools/platform/deploy-observability-config",
        "tools/platform/observability-",
        "tools/platform/shared-deploy-lock",
        "tools/platform/lib/process.mjs",
        "tools/ci/observability-config-deploy-workflow",
        ".github/workflows/platform-ci.yml",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "backend-ci-gradle-contracts",
      script: "--test",
      args: [
        "tools/ci/backend-ci-workflow.test.mjs",
        "tools/ci/backend-setup-composite.test.mjs",
        "tools/ci/backend-gradle-prefetch.test.mjs",
        "tools/ci/backend-coverage-gate.test.mjs",
      ],
      pathPrefixes: ["backend/", ".github/workflows/backend-ci.yml", ".github/actions/backend-setup/", "tools/ci/backend-"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "backend-critical-coverage",
      script: "tools/ci/backend-coverage-local-guard.mjs",
      args: ["--base", "origin/main"],
      pathPrefixes: [
        "backend/src/main/java/",
        "backend/src/test/java/",
        "backend/quality/jacoco-coverage-",
        "tools/ci/backend-coverage-gate",
        "tools/ci/backend-coverage-local-guard",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "openapi-compat",
      script: "tools/ci/openapi-compat-local-guard.mjs",
      args: ["--base", "origin/main"],
      pathPrefixes: [
        "contracts/api/",
        ".github/workflows/openapi-compat.yml",
        "tools/ci/openapi-compat-",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "mobile-ci-gradle-contracts",
      script: "--test",
      args: [
        "tools/ci/mobile-gradle-ci.test.mjs",
        "tools/ci/mobile-ci-parallel-lanes.test.mjs",
        "tools/ci/mobile-home-widget-release-gate.test.mjs",
      ],
      pathPrefixes: [
        "apps/mobile/",
        ".github/workflows/mobile-ci.yml",
        ".github/workflows/mobile-release-artifacts.yml",
        ".github/workflows/mobile-signing-reusable.yml",
        ".github/workflows/release-artifacts.yml",
        "tools/mobile/run-home-widget-regression-gate.sh",
        "tools/ci/mobile-",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "workflow-security-contracts",
      script: "--test",
      args: [...WORKFLOW_SECURITY_CONTRACT_TESTS],
      pathPrefixes: [
        ".github/workflows/",
        ".github/actions/",
        ".trivyignore.yaml",
        ".sonarcloud.properties",
        "backend/osv-scanner.toml",
        "backend/Dockerfile",
        "tools/ci/workflow-security-lint",
        "tools/ci/security-scan-scope",
        "tools/security/",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "release-governance-contracts",
      script: "--test",
      args: [
        "tools/ops/validate-production-readiness-evidence.test.mjs",
      ],
      pathPrefixes: resolveReleaseGovernancePathPrefixes(),
      ...shared,
    }),
    nodeCommandCheck({
      name: "candidate-chain-trigger-paths",
      script: "tools/ci/sync-candidate-chain-trigger-paths.mjs",
      args: ["--check"],
      pathPrefixes: [
        ".github/workflows/datapack-release-candidate-chain.yml",
        "tools/datapack/lib/candidate-bound-paths",
        "tools/datapack/release/nationwide-candidate-input-manifest.json",
        "tools/ci/sync-candidate-chain-trigger-paths",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "datapack-auto-publish-guards",
      script: "tools/ci/precheck-datapack-auto-publish.mjs",
      pathPrefixes: [
        ".github/workflows/nationwide-candidate-refresh.yml",
        ".github/workflows/datapack-release.yml",
        "tools/ci/decide-nationwide-candidate-refresh",
        "tools/ci/nationwide-candidate-refresh-workflow.test.mjs",
        "tools/ci/datapack-release-workflow.test.mjs",
        "tools/ci/datapack-release-steps.mjs",
        "tools/ci/precheck-datapack-auto-publish",
        "tools/datapack/lib/scheduled-release-authority",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "schedule-refresh-guards",
      script: "tools/ci/precheck-schedule-refresh.mjs",
      pathPrefixes: [
        ".github/workflows/source-reverification.yml",
        ".github/workflows/retained-gwangju-timetable-refresh.yml",
        ".github/workflows/seoul-current-accessibility-refresh.yml",
        "tools/ci/decide-source-reverification",
        "tools/ci/decide-current-seoul-accessibility-refresh",
        "tools/ci/source-reverification-workflow.test.mjs",
        "tools/ci/seoul-current-accessibility-refresh-workflow.test.mjs",
        "tools/ci/refresh-workflow-pull-request-lifecycle.test.mjs",
        "tools/ci/pull-request-creation-scan",
        "tools/ci/refresh-open-pr-age",
        "tools/ci/scheduled-automation-health",
        "tools/ci/retained-gwangju-timetable-refresh-workflow.test.mjs",
        "tools/ci/precheck-schedule-refresh",
        "tools/datapack/fetch-kasi-public-holiday-calendar",
        "tools/datapack/run-retained-gwangju-timetable-refresh",
        "tools/datapack/prepare-retained-gwangju-contract",
        "tools/datapack/run-source-reverification",
        "tools/datapack/test-fixtures/block-network",
        "tools/datapack/lib/native-http-fetch",
        "tools/datapack/lib/source-collection-retry",
        "tools/datapack/lib/data-go-file-download",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "candidate-source-binding",
      script: "tools/ci/plan-datapack-release-chain.mjs",
      args: ["check-source-binding", "--allow-awaiting-refresh"],
      pathPrefixes: [
        "tools/datapack/release/candidate-build-spec.json",
        "tools/datapack/release/release-request.json",
        "tools/datapack/release/hash-evidence.json",
        "tools/datapack/validate-candidate-source-set",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "documentation-fragment-sync",
      script: "tools/repo/refresh-documentation-fragment.mjs",
      args: ["--worktree", "--check"],
      pathPrefixes: null,
      ...shared,
    }),
    coverageRatchetCheck(repositoryRoot, {
      checkChangedMobileCoverage,
      env,
      lcovPath,
      runCommand,
    }),
    nodeCommandCheck({
      name: "root-import-ratchet",
      script: "tools/ci/mobile-root-import-ratchet.mjs",
      args: ["check"],
      pathPrefixes: [
        "apps/mobile/",
        "tools/ci/mobile-root-import-ratchet",
        "tools/ci/mobile-root-import-policy.json",
        "tools/ci/mobile-root-import-baseline.json",
        "tools/ci/lib/mobile-dart-source-graph",
      ],
      ...shared,
    }),
    nodeCommandCheck({
      name: "golden-parity",
      script: "tools/ci/mobile-golden-parity.mjs",
      pathPrefixes: ["apps/mobile/", "tools/ci/mobile-golden-parity"],
      ...shared,
    }),
    nodeCommandCheck({
      name: "mobile-status-voice-inventory",
      script: "--test",
      args: ["tools/mobile/status-voice-inventory.test.mjs"],
      pathPrefixes: ["apps/mobile/lib/", "tools/mobile/status-voice-inventory"],
      ...shared,
    }),
    commandCheck({
      name: "mobile-dart-format",
      executable: dartPath,
      args: ["format", "--output=none", "--set-exit-if-changed", "lib", "test"],
      cwd: mobileCwd,
      commandLabel: "dart format --output=none --set-exit-if-changed lib test",
      runCommand,
      runCommandAsync,
      pathPrefixes: ["apps/mobile/"],
    }),
    commandCheck({
      name: "mobile-flutter-analyze",
      executable: flutterPath,
      args: ["analyze"],
      cwd: mobileCwd,
      commandLabel: "flutter analyze",
      runCommand,
      runCommandAsync,
      pathPrefixes: ["apps/mobile/"],
    }),
    commandCheck({
      name: "mobile-slop-baseline",
      executable: flutterPath,
      args: ["test", "test/guards/slop_pattern_guard_test.dart"],
      cwd: mobileCwd,
      commandLabel: "flutter test test/guards/slop_pattern_guard_test.dart",
      runCommand,
      runCommandAsync,
      pathPrefixes: ["apps/mobile/"],
    }),
  ];
}

export function filterChecksForChangedFiles(checks, changedFiles) {
  if (!Array.isArray(changedFiles)) return checks;
  if (changedFiles.some((file) => file === "tools/ci/precheck.mjs" || file === "package.json")) {
    return checks;
  }
  return checks.filter((check) => {
    if (!Array.isArray(check.pathPrefixes) || check.pathPrefixes.length === 0) return true;
    return changedFiles.some((file) =>
      check.pathPrefixes.some((prefix) => file.startsWith(prefix)),
    );
  });
}

export function collectChangedFilesSinceBase(repositoryRoot = REPOSITORY_ROOT, baseRef = "origin/main", runCommand = defaultRunCommand) {
  const files = new Set();
  const diffResult = runGit(
    repositoryRoot,
    ["-c", "core.quotepath=false", "diff", "--name-only", `${baseRef}...HEAD`],
    runCommand,
  );
  if (!diffResult.ok) return null;
  for (const line of diffResult.stdout.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed) files.add(trimmed);
  }
  const statusResult = runGit(
    repositoryRoot,
    ["-c", "core.quotepath=false", "status", "--porcelain"],
    runCommand,
  );
  if (!statusResult.ok) return null;
  for (const line of statusResult.stdout.split(/\r?\n/u)) {
    for (const filePath of parsePorcelainStatusLine(line)) {
      if (filePath) files.add(filePath);
    }
  }
  return [...files].sort(codepointCompare);
}

export function filterChecksByNames(checks, onlyNames) {
  if (!Array.isArray(onlyNames) || onlyNames.length === 0) return checks;
  const available = new Map(checks.map((check) => [check.name, check]));
  const unknown = onlyNames.filter((name) => !available.has(name));
  if (unknown.length > 0) {
    throw new Error(
      `unknown precheck name(s): ${unknown.join(", ")} (available: ${[...available.keys()].join(", ")})`,
    );
  }
  const wanted = new Set(onlyNames);
  return checks.filter((check) => wanted.has(check.name));
}

export function parsePrecheckArgs(argv = process.argv.slice(2)) {
  const options = {
    changedOnly: false,
    gatesOnly: false,
    base: "origin/main",
    sequential: false,
    timings: true,
    concurrency: 4,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--changed-only") options.changedOnly = true;
    else if (arg === "--gates-only") options.gatesOnly = true;
    else if (arg === "--sequential") options.sequential = true;
    else if (arg === "--no-timings") options.timings = false;
    else if (arg === "--stream") options.stream = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--base") {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith("-")) {
        throw new Error("--base requires a git reference value");
      }
      options.base = argv[++i];
    } else if (arg === "--only") {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith("-")) {
        throw new Error("--only requires a comma-separated list of check names");
      }
      const names = argv[++i].split(",").map((name) => name.trim()).filter(Boolean);
      if (names.length === 0) {
        throw new Error("--only requires at least one check name");
      }
      options.only = [...(options.only ?? []), ...names];
    } else if (arg === "--concurrency") {
      if (i + 1 >= argv.length) {
        throw new Error("--concurrency requires an integer from 1 to 16");
      }
      const raw = argv[++i];
      const parsed = /^\d+$/u.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 16) {
        throw new Error(`--concurrency must be an integer from 1 to 16 (received "${raw}")`);
      }
      options.concurrency = parsed;
    } else {
      throw new Error(`unknown precheck argument: ${arg}`);
    }
  }
  return options;
}

function emitCheckOutcome(result, { output, showTimings = false }) {
  const durationLabel = showTimings && Number.isFinite(result.durationMs)
    ? ` (${Math.round(result.durationMs)}ms)`
    : "";
  if (result.ok) {
    output(`PASS ${result.name}${durationLabel}${result.summary ? `: ${result.summary}` : ""}`);
  } else {
    const lines = String(result.detail ?? "check failed").split("\n");
    output(`FAIL ${result.name}${durationLabel}: ${lines[0]}`);
    for (const line of lines.slice(1)) output(`  ${line}`);
  }
}

export function runPrecheck({
  checks,
  output = (line) => process.stdout.write(`${line}\n`),
  showTimings = false,
}) {
  const startedAt = performance.now();
  const results = [];
  for (const check of checks) {
    const checkStart = performance.now();
    let result;
    try {
      result = check.run();
    } catch (error) {
      result = { ok: false, detail: error.message };
    }
    const entry = { name: check.name, ...result, durationMs: performance.now() - checkStart };
    results.push(entry);
    emitCheckOutcome(entry, { output, showTimings });
  }
  const totalMs = Math.round(performance.now() - startedAt);
  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0) {
    output(
      `FAILED ${failures.length}/${results.length} prechecks${showTimings ? ` in ${totalMs}ms` : ""}: ${failures.map((result) => result.name).join(", ")}`,
    );
    return { ok: false, results, durationMs: totalMs };
  }
  output(`PASS all ${results.length} prechecks${showTimings ? ` in ${totalMs}ms` : ""}`);
  return { ok: true, results, durationMs: totalMs };
}

export async function runPrecheckAsync({
  checks,
  output = (line) => process.stdout.write(`${line}\n`),
  concurrency = 4,
  showTimings = true,
  stream = false,
}) {
  const startedAt = performance.now();
  const results = new Array(checks.length);
  const workerCount = Math.max(1, Math.min(concurrency, checks.length || 1));
  let cursor = 0;

  async function worker() {
    while (cursor < checks.length) {
      const index = cursor;
      cursor += 1;
      const check = checks[index];
      const checkStart = performance.now();
      let result;
      try {
        result = typeof check.runAsync === "function" ? await check.runAsync() : check.run();
      } catch (error) {
        result = { ok: false, detail: error.message };
      }
      const entry = { name: check.name, ...result, durationMs: performance.now() - checkStart };
      results[index] = entry;
      if (stream) emitCheckOutcome(entry, { output, showTimings });
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (!stream) {
    for (const entry of results) {
      emitCheckOutcome(entry, { output, showTimings });
    }
  }
  const totalMs = Math.round(performance.now() - startedAt);
  const failures = results.filter((result) => !result.ok);
  if (failures.length > 0) {
    output(
      `FAILED ${failures.length}/${results.length} prechecks${showTimings ? ` in ${totalMs}ms` : ""}: ${failures.map((result) => result.name).join(", ")}`,
    );
    return { ok: false, results, durationMs: totalMs };
  }
  output(`PASS all ${results.length} prechecks${showTimings ? ` in ${totalMs}ms` : ""}`);
  return { ok: true, results, durationMs: totalMs };
}

export function resolvePrecheckCoverageEnv(argv, options, env = process.env) {
  if (
    typeof env.PRECHECK_COVERAGE_BASE_REF === "string" &&
    env.PRECHECK_COVERAGE_BASE_REF.trim().length > 0
  ) {
    return env;
  }
  if (Array.isArray(argv) && argv.includes("--base") && options?.base) {
    return { ...env, PRECHECK_COVERAGE_BASE_REF: options.base };
  }
  return env;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const cliArgv = process.argv.slice(2);
  let options;
  try {
    options = parsePrecheckArgs(cliArgv);
  } catch (error) {
    process.stderr.write(`precheck: ${error.message}\n`);
    process.exitCode = 2;
  }
  if (options?.help) {
    process.stdout.write(
      "Usage: node tools/ci/precheck.mjs [--changed-only] [--gates-only] [--base <ref>] [--only <name1,name2>] [--concurrency <1..16>] [--sequential] [--stream] [--no-timings]\n",
    );
  } else if (options) {
    const coverageEnv = resolvePrecheckCoverageEnv(cliArgv, options, process.env);
    let checks = options.gatesOnly ? createNodeGateChecks() : createChecks({ env: coverageEnv });
    if (options.changedOnly && !options.gatesOnly) {
      const changed = collectChangedFilesSinceBase(REPOSITORY_ROOT, options.base);
      if (changed !== null) {
        checks = filterChecksForChangedFiles(checks, changed);
      }
    }
    try {
      checks = filterChecksByNames(checks, options.only);
      const result = options.sequential
        ? runPrecheck({ checks, showTimings: options.timings })
        : await runPrecheckAsync({
            checks,
            concurrency: options.concurrency,
            showTimings: options.timings,
            stream: Boolean(options.stream),
          });
      process.exitCode = result.ok ? 0 : 1;
    } catch (error) {
      process.stderr.write(`precheck: ${error.message}\n`);
      process.exitCode = 2;
    }
  }
}
