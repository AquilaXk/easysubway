#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOOKS_DIR_RELATIVE = ".githooks";
const REQUIRED_HOOKS = Object.freeze(["pre-push"]);

export function installGitHooks({
  repoRoot = null,
  check = false,
  exec = execFileSync,
} = {}) {
  const root = repoRoot
    ? path.resolve(repoRoot)
    : exec("git", ["rev-parse", "--show-toplevel"], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();

  for (const hookName of REQUIRED_HOOKS) {
    const hookPath = path.join(root, HOOKS_DIR_RELATIVE, hookName);
    if (!existsSync(hookPath)) {
      throw new Error(`required git hook is missing: ${HOOKS_DIR_RELATIVE}/${hookName}`);
    }
    if (!check) {
      chmodSync(hookPath, 0o755);
    }
  }

  let currentHooksPath = "";
  try {
    currentHooksPath = exec("git", ["-C", root, "config", "--get", "core.hooksPath"], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch {
    currentHooksPath = "";
  }

  if (check) {
    return {
      ok: currentHooksPath === HOOKS_DIR_RELATIVE,
      hooksPath: currentHooksPath,
      expectedHooksPath: HOOKS_DIR_RELATIVE,
    };
  }

  exec("git", ["-C", root, "config", "core.hooksPath", HOOKS_DIR_RELATIVE], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return {
    ok: true,
    updated: currentHooksPath !== HOOKS_DIR_RELATIVE,
    hooksPath: HOOKS_DIR_RELATIVE,
    expectedHooksPath: HOOKS_DIR_RELATIVE,
  };
}

export function runCli(argv = process.argv.slice(2)) {
  const check = argv.includes("--check");
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write("Usage: node tools/repo/install-git-hooks.mjs [--check]\n");
    return 0;
  }
  const unknown = argv.filter((arg) => arg !== "--check");
  if (unknown.length > 0) {
    process.stderr.write(`Unknown argument(s): ${unknown.join(" ")}\n`);
    return 2;
  }
  try {
    const result = installGitHooks({ check });
    if (!result.ok) {
      process.stderr.write(
        `FAIL git hooks not configured (core.hooksPath=${result.hooksPath || "<unset>"}, expected ${result.expectedHooksPath}). Run: npm run hooks:install\n`,
      );
      return 1;
    }
    process.stdout.write(
      check
        ? `OK git hooks configured (core.hooksPath=${result.hooksPath})\n`
        : `INSTALLED git hooks (core.hooksPath=${result.hooksPath})\n`,
    );
    return 0;
  } catch (error) {
    process.stderr.write(`ERROR installing git hooks: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = runCli();
}
