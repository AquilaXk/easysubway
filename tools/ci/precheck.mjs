#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseBaselineBytes, parsePolicyBytes } from "./mobile-coverage-ratchet.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_BUFFER = 16 * 1024 * 1024;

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

function coverageRatchetCheck(repositoryRoot) {
  return {
    name: "coverage-ratchet",
    run() {
      try {
        const policyBytes = readFileSync(
          path.join(repositoryRoot, "tools/ci/mobile-coverage-policy.json"),
        );
        const baselineBytes = readFileSync(
          path.join(repositoryRoot, "tools/ci/mobile-coverage-baseline.json"),
        );
        parsePolicyBytes(policyBytes);
        parseBaselineBytes(baselineBytes);
        return {
          ok: true,
          summary: "pinned policy and reviewed baseline provenance are valid",
        };
      } catch (error) {
        return {
          ok: false,
          detail: `coverage ratchet contract rejected pinned inputs: ${error.message}`,
        };
      }
    },
  };
}

export function createChecks({
  repositoryRoot = REPOSITORY_ROOT,
  nodePath = process.execPath,
  flutterPath = resolveFlutterExecutable(process.env, repositoryRoot),
  dartPath = resolveDartExecutable(process.env, repositoryRoot),
  runCommand = defaultRunCommand,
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
    coverageRatchetCheck(repositoryRoot),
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
