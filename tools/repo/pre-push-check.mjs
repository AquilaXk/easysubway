#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { checkDocumentationFragmentSync } from "../ci/check-documentation-fragment-sync.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { refreshDocumentationFragment } from "./refresh-documentation-fragment.mjs";

const GIT_EXECUTABLE = "/usr/bin/git";
const ZERO_SHA = "0".repeat(40);
const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const CANDIDATE_RELEASE_FILES = Object.freeze([
  "tools/datapack/release/candidate-build-spec.json",
  "tools/datapack/release/release-request.json",
]);

export function parsePrePushStdin(stdinText) {
  const refs = [];
  for (const rawLine of String(stdinText ?? "").split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/u);
    if (parts.length < 4) {
      throw new Error(`malformed pre-push stdin line: ${line}`);
    }
    const [localRef, localSha, remoteRef, remoteSha] = parts;
    if (!SHA_PATTERN.test(localSha) || !SHA_PATTERN.test(remoteSha)) {
      throw new Error(`invalid commit SHA in pre-push stdin line: ${line}`);
    }
    if (localSha === ZERO_SHA) {
      // Branch/tag deletion has no local commit to validate.
      continue;
    }
    refs.push({ localRef, localSha, remoteRef, remoteSha });
  }
  return refs;
}

function defaultExecGit(args, cwd) {
  return execFileSync(GIT_EXECUTABLE, args, {
    cwd,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function resolveRepositoryRoot(repoRoot, exec = execFileSync) {
  if (repoRoot) return path.resolve(repoRoot);
  return exec(GIT_EXECUTABLE, ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}

function readChangedFilesBetween(root, remoteSha, localSha, exec) {
  if (!SHA_PATTERN.test(remoteSha) || remoteSha === ZERO_SHA) {
    return null;
  }
  try {
    exec(GIT_EXECUTABLE, ["-C", root, "cat-file", "-e", `${remoteSha}^{commit}`], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    const output = exec(GIT_EXECUTABLE, ["-C", root, "diff", "--name-only", remoteSha, localSha], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return output.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

function readChangedFilesForRef(root, ref, exec) {
  const direct = readChangedFilesBetween(root, ref.remoteSha, ref.localSha, exec);
  if (direct !== null) return direct;
  for (const baseRef of ["origin/main", "main"]) {
    try {
      const output = exec(GIT_EXECUTABLE, ["-C", root, "diff", "--name-only", `${baseRef}...${ref.localSha}`], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
      });
      return output.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
    } catch {
      // Try the next local base ref; a brand-new repository may not have one.
    }
  }
  return null;
}

export async function runPrePushChecks({
  repoRoot = null,
  refs = null,
  fromGitHook = false,
  exec = execFileSync,
} = {}) {
  const root = resolveRepositoryRoot(repoRoot, exec);
  const failures = [];
  const checks = [];

  let targetRefs = Array.isArray(refs) ? refs : null;
  if (targetRefs === null) {
    const headSha = exec(GIT_EXECUTABLE, ["-C", root, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    targetRefs = [{ localRef: "HEAD", localSha: headSha, remoteRef: "origin/main", remoteSha: ZERO_SHA }];
  }

  if (targetRefs.length === 0) {
    return { ok: true, checks: [{ name: "pre-push", ok: true, summary: "no commits to push (deletion only)" }], failures: [] };
  }

  const fragmentFile = path.join(root, "contracts/documentation/documentation-fragment.json");
  if (existsSync(fragmentFile)) {
    const uniqueShas = [...new Set(targetRefs.map((entry) => entry.localSha))];
    for (const commitSha of uniqueShas) {
      const syncResult = checkDocumentationFragmentSync({
        repoRoot: root,
        headRef: commitSha,
        checkAll: true,
        exec,
      });
      const refreshCheck = refreshDocumentationFragment({
        repoRoot: root,
        headSha: commitSha,
        check: true,
        exec,
      });
      const catalogDrift = refreshCheck.catalogSync?.drift ?? [];
      const fragmentOk =
        syncResult.passed
        && refreshCheck.sourceShaReachable
        && !refreshCheck.hasIdentityCommitMismatch
        && !refreshCheck.hasContentDrift
        && catalogDrift.length === 0;

      if (!fragmentOk) {
        const details = [];
        if (!syncResult.sourceShaReachable || !refreshCheck.sourceShaReachable) {
          details.push(`sourceSha (${syncResult.sourceSha ?? "missing"}) is not reachable from ${commitSha.slice(0, 8)}`);
        }
        for (const mismatch of syncResult.mismatches ?? []) {
          details.push(
            mismatch.error
              ? `${mismatch.path}: ${mismatch.error}`
              : `${mismatch.path}: recorded=${mismatch.recordedBlobSha?.slice(0, 8)} actual=${(mismatch.headBlobSha ?? mismatch.currentBlobSha)?.slice(0, 8)}`,
          );
        }
        for (const item of catalogDrift) {
          details.push(`catalog ${item.field}: ${item.current} -> ${item.target}`);
        }
        const message = [
          `documentation-fragment drift detected for commit ${commitSha.slice(0, 8)}:`,
          ...details.map((line) => `  - ${line}`),
          "  remediation: run `npm run refresh:fragment`, commit contracts/documentation/documentation-fragment.json and contracts/documentation/documentation-system-catalog.json, then push again",
        ].join("\n");
        failures.push({ name: "documentation-fragment-sync", detail: message });
        checks.push({ name: "documentation-fragment-sync", ok: false, detail: message });
      } else {
        checks.push({
          name: "documentation-fragment-sync",
          ok: true,
          summary: `${commitSha.slice(0, 8)} (${syncResult.totalTrackedCount} tracked resources + catalog in sync)`,
        });
      }
    }
  }

  const candidateChainWorkflow = path.join(root, ".github/workflows/datapack-release-candidate-chain.yml");
  const candidateManifest = path.join(root, "tools/datapack/release/nationwide-candidate-input-manifest.json");
  if (existsSync(candidateChainWorkflow) && existsSync(candidateManifest)) {
    const { syncCandidateChainTriggerPaths } = await import("../ci/sync-candidate-chain-trigger-paths.mjs");
    const triggerCheck = syncCandidateChainTriggerPaths({ repositoryRoot: root, check: true });
    if (!triggerCheck.ok) {
      const detail = [
        "datapack-release-candidate-chain.yml on.push.paths drifted from tools/datapack/lib/candidate-bound-paths.mjs",
        ...(triggerCheck.volatilePatterns?.length ? [`  volatile: ${triggerCheck.volatilePatterns.join(", ")}`] : []),
        ...(triggerCheck.missing?.length ? [`  missing: ${triggerCheck.missing.join(", ")}`] : []),
        ...(triggerCheck.extra?.length ? [`  extra: ${triggerCheck.extra.join(", ")}`] : []),
        "  remediation: run `npm run sync:candidate-paths` and commit .github/workflows/datapack-release-candidate-chain.yml",
      ].join("\n");
      failures.push({ name: "candidate-chain-trigger-paths", detail });
      checks.push({ name: "candidate-chain-trigger-paths", ok: false, detail });
    } else {
      checks.push({
        name: "candidate-chain-trigger-paths",
        ok: true,
        summary: `${triggerCheck.expectedPatterns.length} trigger patterns in sync`,
      });
    }
  }

  const shouldCheckCandidateBinding = targetRefs.some((ref) => {
    const changed = readChangedFilesBetween(root, ref.remoteSha, ref.localSha, exec);
    return changed !== null && changed.some((file) => CANDIDATE_RELEASE_FILES.includes(file));
  });
  if (shouldCheckCandidateBinding && existsSync(path.join(root, "tools/datapack/source-inventory.json"))) {
    const { assessCandidateSourceBinding } = await import("../ci/plan-datapack-release-chain.mjs");
    const binding = await assessCandidateSourceBinding({ repositoryRoot: root });
    if (!binding.ok) {
      const detail = `candidate source binding failed before push: ${binding.reason}`;
      failures.push({ name: "candidate-source-binding", detail });
      checks.push({ name: "candidate-source-binding", ok: false, detail });
    } else {
      checks.push({ name: "candidate-source-binding", ok: true, summary: "candidate build spec matches source inventory and ledger heads" });
    }
  }

  const changedForPush = new Set();
  for (const ref of targetRefs) {
    const changed = readChangedFilesForRef(root, ref, exec);
    if (changed !== null) for (const file of changed) changedForPush.add(file);
  }
  const backendJavaChanged = [...changedForPush].some((file) =>
    /^backend\/src\/(?:main|test)\/java\/.*\.java$/u.test(file),
  );
  const backendBaselineChanged = [...changedForPush].some((file) =>
    file === "backend/quality/jacoco-coverage-baseline.json"
    || file === "tools/ci/backend-coverage-gate.mjs",
  );
  if (backendJavaChanged || backendBaselineChanged) {
    const guardPath = path.join(root, "tools/ci/backend-coverage-local-guard.mjs");
    if (!existsSync(guardPath)) {
      const detail = "backend critical coverage guard script is missing";
      failures.push({ name: "backend-critical-coverage", detail });
      checks.push({ name: "backend-critical-coverage", ok: false, detail });
    } else {
      const { checkBackendCoverageBaselineSync, checkBackendCriticalCoverageLocal } = await import(
        pathToFileURL(guardPath).href
      );
      const syncResult = checkBackendCoverageBaselineSync({ repositoryRoot: root });
      if (!syncResult.ok) {
        failures.push({ name: "backend-coverage-baseline-sync", detail: syncResult.detail });
        checks.push({ name: "backend-coverage-baseline-sync", ok: false, detail: syncResult.detail });
      } else {
        checks.push({ name: "backend-coverage-baseline-sync", ok: true, summary: syncResult.summary });
      }
      if (backendJavaChanged) {
        const result = checkBackendCriticalCoverageLocal({
          repositoryRoot: root,
          changedFiles: [...changedForPush].sort(codepointCompare),
        });
        if (!result.ok) {
          failures.push({ name: "backend-critical-coverage", detail: result.detail });
          checks.push({ name: "backend-critical-coverage", ok: false, detail: result.detail });
        } else {
          checks.push({
            name: "backend-critical-coverage",
            ok: true,
            summary: result.summary ?? "critical backend Java coverage check passed",
          });
        }
      }
    }
  }

  const openApiChanged = [...changedForPush].some((file) =>
    /^contracts\/api\/.*\.openapi\.yaml$/u.test(file),
  );
  if (openApiChanged) {
    const openApiGuardPath = path.join(root, "tools/ci/openapi-compat-local-guard.mjs");
    if (!existsSync(openApiGuardPath)) {
      const detail = "OpenAPI compatibility local guard script is missing";
      failures.push({ name: "openapi-compat", detail });
      checks.push({ name: "openapi-compat", ok: false, detail });
    } else {
      const { checkOpenApiCompatLocal } = await import(pathToFileURL(openApiGuardPath).href);
      for (const ref of targetRefs) {
        const baseRef = SHA_PATTERN.test(ref.remoteSha) && ref.remoteSha !== ZERO_SHA ? ref.remoteSha : "origin/main";
        const result = checkOpenApiCompatLocal({
          repositoryRoot: root,
          baseRef,
          headRef: ref.localSha,
        });
        if (!result.ok) {
          failures.push({ name: "openapi-compat", detail: result.detail });
          checks.push({ name: "openapi-compat", ok: false, detail: result.detail });
        } else {
          checks.push({ name: "openapi-compat", ok: true, summary: result.summary });
        }
      }
    }
  }

  if (fromGitHook && failures.length === 0) {
    // Also detect uncommitted edits to tracked documentation resources so local edits are not accidentally omitted from the push.
    if (existsSync(fragmentFile)) {
      const statusOut = defaultExecGit(["-c", "core.quotepath=false", "status", "--porcelain"], root);
      const dirtyPaths = statusOut
        .split(/\r?\n/u)
        .filter(Boolean)
        .map((line) => line.slice(3).trim().split(" -> ").pop());
      const fragment = JSON.parse(readFileSync(fragmentFile, "utf8"));
      const prefix = `${fragment.repository}:`;
      const tracked = new Set(
        (fragment.resources ?? [])
          .filter((item) => item.sourceSurface === "TRACKED")
          .map((item) => (item.resource.startsWith(prefix) ? item.resource.slice(prefix.length) : item.resource.split(":").slice(1).join(":"))),
      );
      tracked.add("contracts/documentation/documentation-fragment.json");
      tracked.add("contracts/documentation/documentation-system-catalog.json");
      const dirtyTracked = dirtyPaths.filter((file) => tracked.has(file));
      if (dirtyTracked.length > 0) {
        const detail = [
          `uncommitted tracked documentation/fragment file(s) present during push: ${dirtyTracked.join(", ")}`,
          "  remediation: commit or revert tracked documentation edits and run `npm run refresh:fragment` before pushing",
        ].join("\n");
        failures.push({ name: "documentation-fragment-worktree", detail });
        checks.push({ name: "documentation-fragment-worktree", ok: false, detail });
      }
    }
  }

  return { ok: failures.length === 0, checks, failures };
}

export async function runCli(argv = process.argv.slice(2), { stdinText = null, repoRoot = null } = {}) {
  let fromGitHook = false;
  let quiet = false;
  let targetRepoRoot = repoRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--from-git-hook") fromGitHook = true;
    else if (arg === "--quiet") quiet = true;
    else if (arg === "--repo-root") targetRepoRoot = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write("Usage: node tools/repo/pre-push-check.mjs [--from-git-hook] [--repo-root <path>] [--quiet]\n");
      return 0;
    } else if (!fromGitHook) {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      return 2;
    }
  }

  let refs = null;
  if (fromGitHook) {
    const rawStdin = stdinText ?? (process.stdin.isTTY ? "" : readFileSync(0, "utf8"));
    refs = parsePrePushStdin(rawStdin);
  }

  try {
    const result = await runPrePushChecks({ repoRoot: targetRepoRoot, refs, fromGitHook });
    if (!quiet) {
      for (const check of result.checks) {
        if (check.ok) {
          process.stdout.write(`PASS [pre-push] ${check.name}${check.summary ? `: ${check.summary}` : ""}\n`);
        } else {
          process.stderr.write(`FAIL [pre-push] ${check.name}: ${check.detail}\n`);
        }
      }
    }
    return result.ok ? 0 : 1;
  } catch (error) {
    if (!quiet) {
      process.stderr.write(`ERROR [pre-push]: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    return 1;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await runCli();
}
