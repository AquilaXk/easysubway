#!/usr/bin/env node
// 분리 경로(disjoint-path) 전용 안전 bot-push 헬퍼.
// - origin/<branch>가 --base-sha와 같으면 바로 git push origin HEAD:<branch>를 수행한다.
// - origin/<branch>가 이동했으면 git diff --name-only <base-sha> <remote-sha> -- <bound-paths>로
//   결속 입력 경로가 바뀌었는지 확인한다.
//   * 결속 경로가 하나라도 바뀌었으면 Fail-Closed로 즉시 중단(pushed=false, reason=BOUND_PATHS_CHANGED:<paths>).
//   * 결속 경로 변경이 0건이면 git rebase <remote-sha>를 수행한다(충돌 시 git rebase --abort 후 pushed=false, reason=REBASE_CONFLICT).
//   * 선택적 --allowed-paths-file이 주어지면 rebase 뒤 <remote-sha>..HEAD의 변경 경로가 허용 목록 안인지 검증한다.
//   * 선택적 --reverify-cmd가 주어지면 rebase 뒤 새 기준 커밋으로 재검증 명령을 실행한다(실패 시 Fail-Closed 예외).
// - 동시 push 경합 시 최대 --max-attempts(기본 5)회 재시도하며, 원격 main이 움직이지 않은 push 오류는 즉시 실패한다.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";

import { optionalPositiveIntCliArg, parseCliArgs } from "../lib/cli-args.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

const GIT_CANDIDATES = Object.freeze(["/usr/bin/git", "/usr/local/bin/git", "/opt/homebrew/bin/git"]);
const BASH_EXECUTABLE = "/bin/bash";
const SHA_RE = /^[0-9a-f]{40}$/u;
const REMOTE_RE = /^[A-Za-z0-9._-]+$/u;
const BRANCH_RE = /^[A-Za-z0-9._/-]+$/u;
const FORBIDDEN_PATHSPEC_CHARS = /[\0\r\n\\;|&$`<>]/u;

export const DEFAULT_MAX_ATTEMPTS = 5;
export const MAX_ALLOWED_ATTEMPTS = 20;
export const DEFAULT_BACKOFF_BASE_MS = 2_000;
const MAX_ALLOWED_PATHS_FILE_BYTES = 2 * 1024 * 1024;

export const SAFE_BOT_PUSH_ERROR_CODES = Object.freeze({
  INVALID_ARGS: "SAFE_BOT_PUSH_INVALID_ARGS",
  GIT_NOT_FOUND: "SAFE_BOT_PUSH_GIT_NOT_FOUND",
  GIT_FAILED: "SAFE_BOT_PUSH_GIT_FAILED",
  ALLOWED_PATHS_VIOLATION: "SAFE_BOT_PUSH_ALLOWED_PATHS_VIOLATION",
  REVERIFY_FAILED: "SAFE_BOT_PUSH_REVERIFY_FAILED",
  PUSH_FAILED: "SAFE_BOT_PUSH_FAILED",
});

export class SafeBotPushError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "SafeBotPushError";
    this.code = code;
  }
}

export function resolveGitExecutable(candidates = GIT_CANDIDATES) {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new SafeBotPushError(
    SAFE_BOT_PUSH_ERROR_CODES.GIT_NOT_FOUND,
    `git executable not found in ${candidates.join(", ")}`,
  );
}

function validatePathspec(rawPath, label) {
  if (typeof rawPath !== "string") {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `${label} must be a string`);
  }
  const value = rawPath.trim();
  if (
    value.length === 0
    || value.startsWith("/")
    || value.startsWith("-")
    || value.startsWith(":(")
    || FORBIDDEN_PATHSPEC_CHARS.test(value)
    || value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `invalid ${label}: ${rawPath}`);
  }
  return value;
}

export function parseBoundPaths(rawValue) {
  if (typeof rawValue !== "string" || rawValue.trim() === "") {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--bound-paths must be a non-empty comma-separated list");
  }
  const items = rawValue.split(",").map((item) => validatePathspec(item, "bound path"));
  return Object.freeze([...new Set(items)].sort(codepointCompare));
}

export function parseSafeBotPushArgs(argv) {
  let parsed;
  try {
    parsed = parseCliArgs(argv, {
      options: {
        "base-sha": { type: "string" },
        "bound-paths": { type: "string" },
        remote: { type: "string" },
        branch: { type: "string" },
        "max-attempts": { type: "string" },
        "reverify-cmd": { type: "string" },
        "allowed-paths-file": { type: "string" },
        "github-output": { type: "string" },
        "backoff-base-ms": { type: "string" },
      },
      allowPositionals: false,
    });
  } catch (error) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }

  const { values } = parsed;
  const baseSha = values["base-sha"]?.trim() ?? "";
  if (!SHA_RE.test(baseSha)) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--base-sha must be a 40-hex commit SHA");
  }
  const boundPaths = parseBoundPaths(values["bound-paths"] ?? "");
  const remote = values.remote?.trim() ?? "origin";
  if (!REMOTE_RE.test(remote) || remote.startsWith("-")) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `--remote is invalid: ${remote}`);
  }
  const branch = values.branch?.trim() ?? "main";
  if (!BRANCH_RE.test(branch) || branch.startsWith("-") || branch.startsWith("/") || branch.endsWith("/") || branch.includes("..")) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `--branch is invalid: ${branch}`);
  }

  let maxAttempts = DEFAULT_MAX_ATTEMPTS;
  try {
    const parsedAttempts = optionalPositiveIntCliArg(values["max-attempts"], "--max-attempts");
    if (parsedAttempts !== null) {
      if (parsedAttempts > MAX_ALLOWED_ATTEMPTS) {
        throw new Error(`--max-attempts must be between 1 and ${MAX_ALLOWED_ATTEMPTS}`);
      }
      maxAttempts = parsedAttempts;
    }
  } catch (error) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS,
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }

  let backoffBaseMs = DEFAULT_BACKOFF_BASE_MS;
  if (values["backoff-base-ms"] !== undefined) {
    const rawBackoff = values["backoff-base-ms"].trim();
    if (!/^(?:0|[1-9][0-9]*)$/u.test(rawBackoff)) {
      throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--backoff-base-ms must be a non-negative integer");
    }
    backoffBaseMs = Number(rawBackoff);
    if (!Number.isSafeInteger(backoffBaseMs) || backoffBaseMs > 60_000) {
      throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--backoff-base-ms must be between 0 and 60000");
    }
  }

  const reverifyCmd = values["reverify-cmd"] !== undefined ? values["reverify-cmd"].trim() : null;
  if (reverifyCmd === "") {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--reverify-cmd must not be empty when provided");
  }

  const allowedPathsFile = values["allowed-paths-file"] !== undefined ? values["allowed-paths-file"].trim() : null;
  if (allowedPathsFile === "" || (allowedPathsFile !== null && allowedPathsFile.includes("\0"))) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--allowed-paths-file must be a valid path");
  }

  const githubOutput = values["github-output"] !== undefined ? values["github-output"].trim() : null;
  if (githubOutput === "" || (githubOutput !== null && githubOutput.includes("\0"))) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--github-output must be a valid path");
  }

  return Object.freeze({
    baseSha,
    boundPaths,
    remote,
    branch,
    maxAttempts,
    reverifyCmd,
    allowedPathsFile,
    githubOutput,
    backoffBaseMs,
  });
}

async function loadAllowedPaths(allowedPathsFile, cwd) {
  if (!allowedPathsFile) return null;
  const resolved = path.resolve(cwd, allowedPathsFile);
  const content = await readFile(resolved, "utf8");
  if (Buffer.byteLength(content, "utf8") > MAX_ALLOWED_PATHS_FILE_BYTES) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `--allowed-paths-file exceeds ${MAX_ALLOWED_PATHS_FILE_BYTES} bytes`);
  }
  const entries = content
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => validatePathspec(line, "allowed path"));
  if (entries.length === 0) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "--allowed-paths-file contains no paths");
  }
  return new Set(entries);
}

function runGit(gitBin, args, cwd, env) {
  const result = spawnSync(gitBin, args, {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.GIT_FAILED,
      `git ${args[0]} failed to spawn: ${result.error.message}`,
      { cause: result.error },
    );
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function requireGitOk(gitBin, args, cwd, env, label) {
  const result = runGit(gitBin, args, cwd, env);
  if (result.status !== 0) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.GIT_FAILED,
      `${label} failed (exit ${result.status}): ${result.stderr.trim() || result.stdout.trim()}`,
    );
  }
  return result.stdout.trim();
}

function sanitizeOutputValue(value) {
  return String(value).replace(/[\r\n]+/gu, " ").trim();
}

async function writeGithubOutputs(githubOutput, result) {
  if (!githubOutput) return;
  const lines = [
    `pushed=${result.pushed ? "true" : "false"}`,
    `rebased=${result.rebased ? "true" : "false"}`,
    `reason=${sanitizeOutputValue(result.reason)}`,
    `base_sha=${sanitizeOutputValue(result.baseSha)}`,
    `head_sha=${sanitizeOutputValue(result.headSha)}`,
  ];
  await appendFile(githubOutput, `${lines.join("\n")}\n`, "utf8");
}

function verifyAllowedPaths(gitBin, baseRef, allowedPathsSet, cwd, env) {
  if (!allowedPathsSet) return;
  const rawChanged = requireGitOk(gitBin, ["diff", "--name-only", `${baseRef}..HEAD`], cwd, env, "git diff allowed paths");
  const changed = rawChanged.split("\n").map((line) => line.trim()).filter(Boolean);
  if (changed.length === 0) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.ALLOWED_PATHS_VIOLATION,
      `no changed paths found between ${baseRef}..HEAD`,
    );
  }
  const disallowed = changed.filter((entry) => !allowedPathsSet.has(entry)).sort(codepointCompare);
  if (disallowed.length > 0) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.ALLOWED_PATHS_VIOLATION,
      `rebased commit modifies path(s) outside allowed list: ${disallowed.join(", ")}`,
    );
  }
}

function runReverifyCommand(reverifyCmd, { cwd, env, originalBaseSha, currentBaseSha, headSha }) {
  if (!reverifyCmd) return;
  const result = spawnSync(BASH_EXECUTABLE, ["-euo", "pipefail", "-c", reverifyCmd], {
    cwd,
    env: {
      ...env,
      SAFE_BOT_PUSH_ORIGINAL_BASE_SHA: originalBaseSha,
      SAFE_BOT_PUSH_BASE_SHA: currentBaseSha,
      SAFE_BOT_PUSH_HEAD_SHA: headSha,
    },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.REVERIFY_FAILED,
      `reverify command failed to spawn: ${result.error.message}`,
      { cause: result.error },
    );
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().slice(0, 500);
    throw new SafeBotPushError(
      SAFE_BOT_PUSH_ERROR_CODES.REVERIFY_FAILED,
      `reverify command failed after rebase (exit ${result.status})${detail ? `: ${detail}` : ""}`,
    );
  }
}

function isRebaseInProgress(gitBin, cwd, env) {
  const gitDir = requireGitOk(gitBin, ["rev-parse", "--git-dir"], cwd, env, "git rev-parse --git-dir");
  const resolvedGitDir = path.resolve(cwd, gitDir);
  return existsSync(path.join(resolvedGitDir, "rebase-merge")) || existsSync(path.join(resolvedGitDir, "rebase-apply"));
}

/**
 * 분리 경로 기반 안전 rebase + 재검증 + push를 수행한다.
 */
export async function safeBotPush({
  baseSha,
  boundPaths,
  remote = "origin",
  branch = "main",
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  reverifyCmd = null,
  allowedPaths = null,
  allowedPathsFile = null,
  githubOutput = null,
  backoffBaseMs = DEFAULT_BACKOFF_BASE_MS,
  cwd = process.cwd(),
  env = process.env,
  gitExecutable = null,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  if (!SHA_RE.test(baseSha ?? "")) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "baseSha must be a 40-hex commit SHA");
  }
  if (!Array.isArray(boundPaths) || boundPaths.length === 0) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, "boundPaths must be a non-empty array");
  }
  const normalizedBoundPaths = [...new Set(boundPaths.map((p) => validatePathspec(p, "bound path")))].sort(codepointCompare);
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_ALLOWED_ATTEMPTS) {
    throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS, `maxAttempts must be between 1 and ${MAX_ALLOWED_ATTEMPTS}`);
  }

  const gitBin = gitExecutable ?? resolveGitExecutable();
  const allowedPathsSet = allowedPaths
    ? new Set([...allowedPaths].map((p) => validatePathspec(p, "allowed path")))
    : await loadAllowedPaths(allowedPathsFile, cwd);

  const remoteRef = `refs/remotes/${remote}/${branch}`;
  let currentBaseSha = baseSha;
  let rebased = false;

  const initialCount = Number(
    requireGitOk(gitBin, ["rev-list", "--count", `${baseSha}..HEAD`], cwd, env, "git rev-list --count"),
  );
  if (initialCount === 0) {
    const headSha = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
    const outcome = Object.freeze({
      pushed: false,
      rebased: false,
      reason: "NO_COMMITS_TO_PUSH",
      attempts: 0,
      baseSha,
      headSha,
      changedBoundPaths: [],
    });
    await writeGithubOutputs(githubOutput, outcome);
    return outcome;
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    requireGitOk(gitBin, ["fetch", "--no-tags", remote, `${branch}:${remoteRef}`], cwd, env, `git fetch ${remote} ${branch}`);
    const remoteSha = requireGitOk(gitBin, ["rev-parse", remoteRef], cwd, env, `git rev-parse ${remoteRef}`);
    if (!SHA_RE.test(remoteSha)) {
      throw new SafeBotPushError(SAFE_BOT_PUSH_ERROR_CODES.GIT_FAILED, `invalid remote SHA: ${remoteSha}`);
    }

    if (remoteSha !== currentBaseSha) {
      const boundDiff = requireGitOk(
        gitBin,
        ["diff", "--name-only", baseSha, remoteSha, "--", ...normalizedBoundPaths],
        cwd,
        env,
        "git diff bound paths",
      );
      const changedBoundPaths = boundDiff
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .sort(codepointCompare);
      if (changedBoundPaths.length > 0) {
        const headSha = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
        const outcome = Object.freeze({
          pushed: false,
          rebased,
          reason: `BOUND_PATHS_CHANGED:${changedBoundPaths.join(",")}`,
          attempts: attempt,
          baseSha: currentBaseSha,
          remoteSha,
          headSha,
          changedBoundPaths,
        });
        await writeGithubOutputs(githubOutput, outcome);
        return outcome;
      }

      const rebaseResult = runGit(gitBin, ["rebase", remoteSha], cwd, env);
      if (rebaseResult.status !== 0) {
        if (isRebaseInProgress(gitBin, cwd, env)) {
          requireGitOk(gitBin, ["rebase", "--abort"], cwd, env, "git rebase --abort");
        }
        const headSha = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
        const outcome = Object.freeze({
          pushed: false,
          rebased: false,
          reason: "REBASE_CONFLICT",
          attempts: attempt,
          baseSha: currentBaseSha,
          remoteSha,
          headSha,
          changedBoundPaths: [],
        });
        await writeGithubOutputs(githubOutput, outcome);
        return outcome;
      }

      rebased = true;
      currentBaseSha = remoteSha;
      const headAfterRebase = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
      if (headAfterRebase === remoteSha) {
        const outcome = Object.freeze({
          pushed: false,
          rebased: true,
          reason: "ALREADY_UP_TO_DATE",
          attempts: attempt,
          baseSha: remoteSha,
          remoteSha,
          headSha: headAfterRebase,
          changedBoundPaths: [],
        });
        await writeGithubOutputs(githubOutput, outcome);
        return outcome;
      }

      verifyAllowedPaths(gitBin, remoteSha, allowedPathsSet, cwd, env);
      runReverifyCommand(reverifyCmd, {
        cwd,
        env,
        originalBaseSha: baseSha,
        currentBaseSha: remoteSha,
        headSha: headAfterRebase,
      });
    } else if (allowedPathsSet) {
      verifyAllowedPaths(gitBin, currentBaseSha, allowedPathsSet, cwd, env);
    }

    const pushResult = runGit(gitBin, ["push", remote, `HEAD:${branch}`], cwd, env);
    if (pushResult.status === 0) {
      const finalHeadSha = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
      const outcome = Object.freeze({
        pushed: true,
        rebased,
        reason: rebased ? "REBASED_AND_PUSHED" : "PUSHED",
        attempts: attempt,
        baseSha: currentBaseSha,
        headSha: finalHeadSha,
        changedBoundPaths: [],
      });
      await writeGithubOutputs(githubOutput, outcome);
      return outcome;
    }

    // push 실패가 동시 main 이동 때문인지 확인한다. 원격 ref가 그대로면 권한·네트워크·보호 규칙 오류이므로 즉시 실패한다.
    requireGitOk(gitBin, ["fetch", "--no-tags", remote, `${branch}:${remoteRef}`], cwd, env, `git fetch ${remote} ${branch}`);
    const afterPushRemoteSha = requireGitOk(gitBin, ["rev-parse", remoteRef], cwd, env, `git rev-parse ${remoteRef}`);
    if (afterPushRemoteSha === currentBaseSha) {
      throw new SafeBotPushError(
        SAFE_BOT_PUSH_ERROR_CODES.PUSH_FAILED,
        `git push ${remote} HEAD:${branch} failed without remote movement (exit ${pushResult.status}): ${pushResult.stderr.trim() || pushResult.stdout.trim()}`,
      );
    }

    if (attempt < maxAttempts && backoffBaseMs > 0) {
      await sleep(attempt * backoffBaseMs);
    }
  }

  const headSha = requireGitOk(gitBin, ["rev-parse", "HEAD"], cwd, env, "git rev-parse HEAD");
  const outcome = Object.freeze({
    pushed: false,
    rebased,
    reason: "MAX_ATTEMPTS_EXCEEDED",
    attempts: maxAttempts,
    baseSha: currentBaseSha,
    headSha,
    changedBoundPaths: [],
  });
  await writeGithubOutputs(githubOutput, outcome);
  return outcome;
}

async function main() {
  const options = parseSafeBotPushArgs(process.argv.slice(2));
  const result = await safeBotPush(options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    const code = error?.code ? `[${error.code}] ` : "";
    process.stderr.write(`${code}${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = error instanceof SafeBotPushError && error.code === SAFE_BOT_PUSH_ERROR_CODES.INVALID_ARGS ? 2 : 1;
  });
}
