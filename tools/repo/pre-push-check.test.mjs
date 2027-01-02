import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { installGitHooks } from "./install-git-hooks.mjs";
import { parsePrePushStdin, runPrePushChecks } from "./pre-push-check.mjs";

const REPO_ROOT = path.resolve(".");

function createGitEnv() {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
    EASYSUBWAY_NODE_BIN: process.execPath,
  };
}

function setupTempRepoWithRemote() {
  const base = realpathSync(mkdtempSync(path.join(os.tmpdir(), "pre-push-guard-")));
  const remoteDir = path.join(base, "remote.git");
  const workDir = path.join(base, "work");
  const env = createGitEnv();
  const git = (cwd, args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env, stdio: ["pipe", "pipe", "pipe"] });

  mkdirSync(remoteDir, { recursive: true });
  mkdirSync(workDir, { recursive: true });
  git(remoteDir, ["init", "--bare", "-b", "main"]);
  git(workDir, ["init", "-b", "main"]);
  git(workDir, ["remote", "add", "origin", remoteDir]);

  // Copy real repo scripts & hook into the temp repo so the hook runs identically to production.
  const filesToCopy = [
    ".githooks/pre-push",
    "tools/repo/pre-push-check.mjs",
    "tools/repo/refresh-documentation-fragment.mjs",
    "tools/repo/install-git-hooks.mjs",
    "tools/ci/check-documentation-fragment-sync.mjs",
    "tools/ci/backend-coverage-gate.mjs",
    "tools/ci/backend-coverage-local-guard.mjs",
    "tools/ci/openapi-compat-local-guard.mjs",
    "tools/lib/codepoint-compare.mjs",
    "tools/lib/git-blob-hash.mjs",
    "backend/quality/jacoco-coverage-policy.json",
    "backend/quality/jacoco-coverage-baseline.json",
  ];
  for (const rel of filesToCopy) {
    const src = path.join(REPO_ROOT, rel);
    const dst = path.join(workDir, rel);
    try {
      mkdirSync(path.dirname(dst), { recursive: true });
      copyFileSync(src, dst);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  chmodSync(path.join(workDir, ".githooks/pre-push"), 0o755);
  writeFileSync(path.join(workDir, "package.json"), JSON.stringify({ type: "module" }, null, 2) + "\n");

  mkdirSync(path.join(workDir, ".github/workflows"), { recursive: true });
  mkdirSync(path.join(workDir, "contracts/documentation"), { recursive: true });
  const trackedWorkflow = path.join(workDir, ".github/workflows/datapack-release.yml");
  writeFileSync(trackedWorkflow, "name: Data Pack Release\non: workflow_dispatch\n");
  git(workDir, ["add", "."]);
  git(workDir, ["commit", "-m", "chore: initial fixture"]);

  const headSha = git(workDir, ["rev-parse", "HEAD"]).trim();
  const workflowBlob = git(workDir, ["hash-object", ".github/workflows/datapack-release.yml"]).trim();
  const observedAt = "2026-12-27T00:00:00.000Z";
  const identity = `git:${headSha}:.github/workflows/datapack-release.yml:${workflowBlob}`;

  const fragmentPath = path.join(workDir, "contracts/documentation/documentation-fragment.json");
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
            resource: "AquilaXk/easysubway:.github/workflows/datapack-release.yml",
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
  const fragmentBlob = git(workDir, ["hash-object", "contracts/documentation/documentation-fragment.json"]).trim();
  const catalogPath = path.join(workDir, "contracts/documentation/documentation-system-catalog.json");
  writeFileSync(
    catalogPath,
    JSON.stringify(
      {
        schemaVersion: 1,
        repository: "AquilaXk/easysubway",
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
  git(workDir, ["add", "contracts/documentation/documentation-fragment.json", "contracts/documentation/documentation-system-catalog.json"]);
  git(workDir, ["commit", "-m", "chore: add synced documentation fragment"]);

  return { base, remoteDir, workDir, env, git, trackedWorkflow, fragmentPath, catalogPath };
}

test("parsePrePushStdin parses pushed refs and skips branch deletions", () => {
  const shaA = "a".repeat(40);
  const shaB = "b".repeat(40);
  const zero = "0".repeat(40);
  const parsed = parsePrePushStdin(
    `refs/heads/feat/x ${shaA} refs/heads/main ${shaB}\n(delete) ${zero} refs/heads/old ${shaB}\n`,
  );
  assert.deepEqual(parsed, [
    { localRef: "refs/heads/feat/x", localSha: shaA, remoteRef: "refs/heads/main", remoteSha: shaB },
  ]);
  assert.throws(() => parsePrePushStdin("bad-line"), /malformed pre-push stdin line/);
});

test("installGitHooks configures core.hooksPath to .githooks and real git push blocks drifted documentation fragments", () => {
  const { base, workDir, env, git, trackedWorkflow, catalogPath } = setupTempRepoWithRemote();
  try {
    const beforeInstall = installGitHooks({ repoRoot: workDir, check: true });
    assert.equal(beforeInstall.ok, false);

    const installed = installGitHooks({ repoRoot: workDir });
    assert.equal(installed.ok, true);
    assert.equal(installed.hooksPath, ".githooks");

    const afterInstall = installGitHooks({ repoRoot: workDir, check: true });
    assert.equal(afterInstall.ok, true);

    // 1. Clean synced repository pushes cleanly.
    git(workDir, ["push", "origin", "HEAD:main"]);

    // 2. Modifying a tracked workflow without refreshing documentation-fragment.json blocks git push.
    writeFileSync(trackedWorkflow, "name: Data Pack Release\non: [workflow_dispatch, push]\n");
    git(workDir, ["add", ".github/workflows/datapack-release.yml"]);
    git(workDir, ["commit", "-m", "ci: modify tracked workflow without fragment sync"]);

    assert.throws(
      () => git(workDir, ["push", "origin", "HEAD:main"]),
      (error) =>
        error.status !== 0
        && String(error.stderr).includes("FAIL [pre-push] documentation-fragment-sync")
        && String(error.stderr).includes("npm run refresh:fragment"),
    );

    // 3. Refreshing the fragment + catalog and committing allows git push to succeed.
    execFileSync(
      process.execPath,
      [path.join(workDir, "tools/repo/refresh-documentation-fragment.mjs"), "--worktree"],
      { cwd: workDir, env, encoding: "utf8" },
    );
    git(workDir, ["add", "contracts/documentation/documentation-fragment.json", "contracts/documentation/documentation-system-catalog.json"]);
    git(workDir, ["commit", "-m", "chore: sync documentation fragment"]);
    git(workDir, ["push", "origin", "HEAD:main"]);

    // 4. Tampering catalog blobSha blocks git push.
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    catalog.repositories[0].fragment.blobSha = "0".repeat(40);
    writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");
    git(workDir, ["add", "contracts/documentation/documentation-system-catalog.json"]);
    git(workDir, ["commit", "-m", "chore: corrupt catalog"]);

    assert.throws(
      () => git(workDir, ["push", "origin", "HEAD:main"]),
      (error) =>
        error.status !== 0
        && String(error.stderr).includes("catalog blobSha"),
    );
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("runPrePushChecks returns ok for deletion-only push", async () => {
  const result = await runPrePushChecks({ repoRoot: REPO_ROOT, refs: [] });
  assert.equal(result.ok, true);
});

test("runPrePushChecks requires local critical backend coverage evidence for pushed backend Java changes", async () => {
  const { base, workDir, git } = setupTempRepoWithRemote();
  try {
    git(workDir, ["checkout", "-b", "work"]);
    const criticalPath = "backend/src/main/java/com/easysubway/transit/domain/PushCoverageProbe.java";
    mkdirSync(path.join(workDir, path.dirname(criticalPath)), { recursive: true });
    writeFileSync(
      path.join(workDir, criticalPath),
      "package com.easysubway.transit.domain;\npublic final class PushCoverageProbe {}\n",
    );
    git(workDir, ["add", criticalPath]);
    git(workDir, ["commit", "-m", "feat: probe critical source"]);

    const headSha = git(workDir, ["rev-parse", "HEAD"]).trim();
    const result = await runPrePushChecks({
      repoRoot: workDir,
      refs: [{
        localRef: "refs/heads/work",
        localSha: headSha,
        remoteRef: "refs/heads/work",
        remoteSha: "0".repeat(40),
      }],
    });
    assert.equal(result.ok, false);
    const failure = result.failures.find((item) => item.name === "backend-critical-coverage");
    assert.ok(failure);
    assert.match(failure.detail, /local JaCoCo report is missing/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("runPrePushChecks blocks breaking OpenAPI additions on closed response schemas before push", async () => {
  const { base, workDir, git } = setupTempRepoWithRemote();
  try {
    mkdirSync(path.join(workDir, "contracts/api"), { recursive: true });
    const specPath = path.join(workDir, "contracts/api/journey-v3.openapi.yaml");
    const baseSpec = [
      "openapi: 3.0.3",
      "info:",
      "  title: Fixture",
      "  version: 1.0.0",
      "paths:",
      "  /api/v3/journeys/profile:",
      "    post:",
      "      responses:",
      '        "200":',
      "          content:",
      "            application/json:",
      "              schema:",
      '                $ref: "#/components/schemas/Summary"',
      "components:",
      "  schemas:",
      "    Summary:",
      "      type: object",
      "      additionalProperties: false",
      "      required: [kind]",
      "      properties:",
      "        kind:",
      "          type: string",
      "",
    ].join("\n");
    writeFileSync(specPath, baseSpec);
    git(workDir, ["add", "contracts/api/journey-v3.openapi.yaml"]);
    git(workDir, ["commit", "-m", "chore: add base openapi"]);
    git(workDir, ["push", "origin", "HEAD:main"]);
    const remoteSha = git(workDir, ["rev-parse", "HEAD"]).trim();

    writeFileSync(specPath, `${baseSpec}        warningTier:\n          type: string\n`);
    git(workDir, ["add", "contracts/api/journey-v3.openapi.yaml"]);
    git(workDir, ["commit", "-m", "feat: add optional field to closed response"]);
    const localSha = git(workDir, ["rev-parse", "HEAD"]).trim();

    const result = await runPrePushChecks({
      repoRoot: workDir,
      refs: [{ localRef: "refs/heads/main", localSha, remoteRef: "refs/heads/main", remoteSha }],
    });
    assert.equal(result.ok, false);
    const failure = result.failures.find((item) => item.name === "openapi-compat");
    assert.ok(failure);
    assert.match(failure.detail, /response-optional-property-added/);
    assert.match(failure.detail, /Summary\.warningTier/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("pre-push check pins git executable and sorts with codepoint comparator", () => {
  const source = readFileSync(path.join(REPO_ROOT, "tools/repo/pre-push-check.mjs"), "utf8");
  assert.doesNotMatch(source, /(?:execFileSync|exec)\(\s*["']git["']/u);
  assert.doesNotMatch(source, /\.sort\(\s*\)/u);
  assert.match(source, /const GIT_EXECUTABLE = "\/usr\/bin\/git";/u);
  assert.match(source, /import \{ codepointCompare \} from "\.\.\/lib\/codepoint-compare\.mjs";/u);
  assert.match(source, /\.sort\(codepointCompare\)/u);
});
