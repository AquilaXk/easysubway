import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  parseArgs,
  refreshDocumentationFragment,
  runCli,
  syncDocumentationCatalog,
} from "./refresh-documentation-fragment.mjs";
import { validateDocumentationRecord } from "../ci/documentation-inventory.mjs";
import { validateSchema } from "../ci/lib/json-schema-lite.mjs";

const FRAGMENT_SCHEMA = JSON.parse(
  readFileSync(
    new URL(
      "../../contracts/documentation/documentation-fragment.schema.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

function createMockGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), "refresh-doc-test-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test Agent"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "agent@test.local"], { cwd: dir });

  // Create tracked files
  mkdirSync(join(dir, "docs"), { recursive: true });
  mkdirSync(join(dir, "contracts/documentation"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "# Initial Readme\n", "utf8");
  writeFileSync(join(dir, "docs/guide.md"), "# Guide Content\n", "utf8");

  execFileSync("git", ["add", "."], { cwd: dir });
  execFileSync("git", ["commit", "-m", "Initial commit"], { cwd: dir });

  const initialCommitSha = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: dir,
    encoding: "utf8",
  }).trim();

  const readmeBlob = execFileSync(
    "git",
    ["rev-parse", `HEAD:README.md`],
    { cwd: dir, encoding: "utf8" },
  ).trim();

  const guideBlob = execFileSync(
    "git",
    ["rev-parse", `HEAD:docs/guide.md`],
    { cwd: dir, encoding: "utf8" },
  ).trim();

  const fragment = {
    $schema:
      "https://raw.githubusercontent.com/AquilaXk/easysubway/32ce139789b97ce1f0c9bb059966cfc19f497480/contracts/documentation/documentation-fragment.schema.json",
    schemaVersion: 1,
    repository: "AquilaXk/easysubway",
    sourceSha: initialCommitSha,
    status: "ACTIVE",
    lastVerifiedAt: "2026-08-01T00:00:00.000Z",
    verificationEvidence: ["https://github.com/AquilaXk/easysubway/issues/2748"],
    resources: [
      {
        resource: "AquilaXk/easysubway:README.md",
        resourceClass: "CANONICAL_RESOURCE",
        documentationFamily: "PRODUCT",
        kindCandidate: "PRODUCT_README",
        sourceSurface: "TRACKED",
        canonicalIdentity: `git:${initialCommitSha}:README.md:${readmeBlob}`,
        status: "ACTIVE",
        ownerRepository: "AquilaXk/easysubway",
        ownerIssue: "https://github.com/AquilaXk/easysubway/issues/2748",
        currentConsumers: ["consumer:product"],
        releaseReachability: "PUBLIC",
        publicSurfaceReachability: [],
        assertionState: "CURRENTLY_IMPLEMENTED_AND_EVIDENCED",
        sensitivity: "INTERNAL",
        duplicateGroup: null,
        disposition: "RETAIN_CANONICAL",
        deletePrerequisite: [],
        supersedes: [],
        supersededBy: null,
        invalidatedBy: null,
        invalidationReason: null,
        invalidationEvidence: [],
        mutationPolicy: "CURRENT_STATE_WITH_CHANGE",
        reviewPolicyId: "RELEASE_BOUND",
        reviewTrigger: ["event:change"],
        lastVerifiedAt: "2026-08-01T00:00:00.000Z",
        lastVerifiedIdentity: `git:${initialCommitSha}:README.md:${readmeBlob}`,
        verificationMethod: "contract-test",
        verificationEvidence: ["https://github.com/AquilaXk/easysubway/issues/2748"],
        nextReviewAtOrSemanticExpiry: null,
        implementationPlan: "PLAN-DOC",
        workloadClass: null,
        orchestrationProfile: null,
        stateClass: null,
        configurationDelivery: null,
        healthContract: null,
        availabilityContract: null,
        securityContract: null,
        releaseContract: null,
        portabilityOwner: null,
        portabilityEvidence: [],
        portabilityGap: [],
      },
      {
        resource: "AquilaXk/easysubway:docs/guide.md",
        resourceClass: "CANONICAL_RESOURCE",
        documentationFamily: "ARCHITECTURE",
        kindCandidate: "ARCHITECTURE_DECISION",
        sourceSurface: "TRACKED",
        canonicalIdentity: `git:${initialCommitSha}:docs/guide.md:${guideBlob}`,
        status: "ACTIVE",
        ownerRepository: "AquilaXk/easysubway",
        ownerIssue: "https://github.com/AquilaXk/easysubway/issues/2748",
        currentConsumers: ["consumer:architecture"],
        releaseReachability: "BUILD",
        publicSurfaceReachability: [],
        assertionState: "CURRENTLY_IMPLEMENTED_AND_EVIDENCED",
        sensitivity: "INTERNAL",
        duplicateGroup: null,
        disposition: "RETAIN_CANONICAL",
        deletePrerequisite: [],
        supersedes: [],
        supersededBy: null,
        invalidatedBy: null,
        invalidationReason: null,
        invalidationEvidence: [],
        mutationPolicy: "CURRENT_STATE_WITH_CHANGE",
        reviewPolicyId: "RELEASE_BOUND",
        reviewTrigger: ["event:change"],
        lastVerifiedAt: "2026-08-01T00:00:00.000Z",
        lastVerifiedIdentity: `git:${initialCommitSha}:docs/guide.md:${guideBlob}`,
        verificationMethod: "contract-test",
        verificationEvidence: ["https://github.com/AquilaXk/easysubway/issues/2748"],
        nextReviewAtOrSemanticExpiry: null,
        implementationPlan: "PLAN-DOC",
        workloadClass: null,
        orchestrationProfile: null,
        stateClass: null,
        configurationDelivery: null,
        healthContract: null,
        availabilityContract: null,
        securityContract: null,
        releaseContract: null,
        portabilityOwner: null,
        portabilityEvidence: [],
        portabilityGap: [],
      },
    ],
  };

  const fragPath = join(dir, "contracts/documentation/documentation-fragment.json");
  writeFileSync(fragPath, JSON.stringify(fragment, null, 2) + "\n", "utf8");

  return { dir, initialCommitSha, readmeBlob, guideBlob, fragPath };
}


function writeStaleCatalog(dir) {
  const catalogPath = join(
    dir,
    "contracts/documentation/documentation-system-catalog.json",
  );
  const catalog = {
    $schema: "./documentation-system-catalog.schema.json",
    schemaVersion: 1,
    status: "PROPOSED",
    repositories: [
      {
        repository: "AquilaXk/easysubway",
        status: "ACTIVE",
        fragment: {
          gitSha: "0000000000000000000000000000000000000000",
          path: "contracts/documentation/documentation-fragment.json",
          blobSha: "0".repeat(40),
          lastVerifiedAt: "2020-01-01T00:00:00.000Z",
          verificationEvidence: [],
        },
      },
    ],
  };
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n", "utf8");
  return catalogPath;
}

function fragmentBlobSha(dir) {
  return execFileSync(
    "git",
    ["hash-object", "contracts/documentation/documentation-fragment.json"],
    { cwd: dir, encoding: "utf8" },
  ).trim();
}

test("parseArgs parses flags and rejects unknown options", () => {
  const args = parseArgs([
    "--check",
    "--strict-commit-sha",
    "--worktree",
    "--quiet",
    "--head",
    "a".repeat(40),
    "--observed-at",
    "2026-09-23T00:00:00.000Z",
    "--fragment",
    "custom/path.json",
    "--repo-root",
    "/custom/root",
  ]);

  assert.equal(args.check, true);
  assert.equal(args.strictCommitSha, true);
  assert.equal(args.worktree, true);
  assert.equal(args.quiet, true);
  assert.equal(args.headSha, "a".repeat(40));
  assert.equal(args.observedAt, "2026-09-23T00:00:00.000Z");
  assert.equal(args.fragmentPath, "custom/path.json");
  assert.equal(args.repoRoot, "/custom/root");

  assert.throws(() => parseArgs(["--invalid-flag"]), /Unknown option/);
});

test("refreshDocumentationFragment detects in-sync state without modifications", () => {
  const { dir, initialCommitSha } = createMockGitRepo();
  try {
    const checkResult = refreshDocumentationFragment({
      repoRoot: dir,
      check: true,
    });

    assert.equal(checkResult.driftCount, 0);
    assert.equal(checkResult.sourceShaChanged, false);
    assert.equal(checkResult.updated, false);
    assert.equal(checkResult.headSha, initialCommitSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment detects drift in --check mode after commit without mutating fragment", () => {
  const { dir, fragPath, initialCommitSha } = createMockGitRepo();
  try {
    // Modify README and commit
    writeFileSync(join(dir, "README.md"), "# Updated Readme Header\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Update README"], { cwd: dir });

    const newCommitSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();

    const beforeCheck = readFileSync(fragPath, "utf8");

    const checkResult = refreshDocumentationFragment({
      repoRoot: dir,
      check: true,
    });

    const afterCheck = readFileSync(fragPath, "utf8");

    // File must NOT be modified in check mode
    assert.equal(beforeCheck, afterCheck);
    assert.equal(checkResult.sourceShaChanged, true);
    assert.equal(checkResult.previousSourceSha, initialCommitSha);
    assert.equal(checkResult.headSha, newCommitSha);
    assert.equal(checkResult.driftCount, 2); // both README and guide (due to commitSha change)
    const readmeDrift = checkResult.drift.find((d) => d.path === "README.md");
    assert.ok(readmeDrift);
    assert.equal(readmeDrift.blobChanged, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment refreshes fragment to match Git HEAD and validates against schemas", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    // Modify both files and commit
    writeFileSync(join(dir, "README.md"), "# Brand New Content\n", "utf8");
    writeFileSync(join(dir, "docs/guide.md"), "# Updated Guide Steps\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Update docs"], { cwd: dir });

    const newCommitSha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();

    const newReadmeBlob = execFileSync(
      "git",
      ["rev-parse", "HEAD:README.md"],
      { cwd: dir, encoding: "utf8" },
    ).trim();

    const newGuideBlob = execFileSync(
      "git",
      ["rev-parse", "HEAD:docs/guide.md"],
      { cwd: dir, encoding: "utf8" },
    ).trim();

    const refreshResult = refreshDocumentationFragment({
      repoRoot: dir,
      observedAt: "2026-09-23T12:00:00.000Z",
    });

    assert.equal(refreshResult.updated, true);
    assert.equal(refreshResult.headSha, newCommitSha);

    const updatedFragment = JSON.parse(readFileSync(fragPath, "utf8"));
    assert.equal(updatedFragment.sourceSha, newCommitSha);
    assert.equal(updatedFragment.lastVerifiedAt, "2026-09-23T12:00:00.000Z");

    const readmeRecord = updatedFragment.resources.find(
      (r) => r.resource === "AquilaXk/easysubway:README.md",
    );
    assert.equal(
      readmeRecord.canonicalIdentity,
      `git:${newCommitSha}:README.md:${newReadmeBlob}`,
    );
    assert.equal(readmeRecord.lastVerifiedIdentity, readmeRecord.canonicalIdentity);
    assert.equal(readmeRecord.lastVerifiedAt, "2026-09-23T12:00:00.000Z");

    const guideRecord = updatedFragment.resources.find(
      (r) => r.resource === "AquilaXk/easysubway:docs/guide.md",
    );
    assert.equal(
      guideRecord.canonicalIdentity,
      `git:${newCommitSha}:docs/guide.md:${newGuideBlob}`,
    );

    // Validate fragment schema
    const schemaValidation = validateSchema(FRAGMENT_SCHEMA, updatedFragment);
    assert.equal(schemaValidation.ok, true, `Schema errors: ${schemaValidation.errors.join("; ")}`);

    // Validate resource semantic rules
    for (const record of updatedFragment.resources) {
      validateDocumentationRecord(record, {
        ownerRepository: updatedFragment.repository,
        gitSha: updatedFragment.sourceSha,
        tracked: true,
      });
    }

    // Running check now must return in-sync
    const postCheck = refreshDocumentationFragment({
      repoRoot: dir,
      check: true,
    });
    assert.equal(postCheck.driftCount, 0);
    assert.equal(postCheck.sourceShaChanged, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment --worktree는 커밋 트리와 다른 dirty 추적 자산을 sourceSha에 묶지 않는다", () => {
  const { dir, fragPath, initialCommitSha } = createMockGitRepo();
  try {
    // Uncommitted change in README
    writeFileSync(join(dir, "README.md"), "# Uncommitted Change\n", "utf8");

    assert.throws(
      () => refreshDocumentationFragment({
        repoRoot: dir,
        worktree: true,
        headSha: initialCommitSha,
        observedAt: "2026-09-23T12:00:00.000Z",
      }),
      /uncommitted|committed|working tree|dirty/i,
    );

    // The same worktree content is accepted once a commit actually contains it.
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Commit readme"], { cwd: dir });
    const newHead = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();

    const worktreeBlob = execFileSync(
      "git",
      ["hash-object", "README.md"],
      { cwd: dir, encoding: "utf8" },
    ).trim();

    const result = refreshDocumentationFragment({
      repoRoot: dir,
      worktree: true,
      headSha: newHead,
      observedAt: "2026-09-23T12:00:00.000Z",
    });

    assert.equal(result.updated, true);
    const updatedFragment = JSON.parse(readFileSync(fragPath, "utf8"));
    const readmeRecord = updatedFragment.resources.find(
      (r) => r.resource === "AquilaXk/easysubway:README.md",
    );
    assert.equal(
      readmeRecord.canonicalIdentity,
      `git:${newHead}:README.md:${worktreeBlob}`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment --check는 sourceSha 커밋 트리에 기록된 blob이 없으면 실패한다", () => {
  const { dir, fragPath, initialCommitSha } = createMockGitRepo();
  try {
    writeFileSync(join(dir, "README.md"), "# Updated Readme\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Update README"], { cwd: dir });
    const newBlob = execFileSync("git", ["rev-parse", "HEAD:README.md"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();

    // Simulate the broken dirty-worktree refresh: the identity names the old
    // sourceSha but carries the blob hash from the newer commit.
    const fragment = JSON.parse(readFileSync(fragPath, "utf8"));
    const readmeRecord = fragment.resources.find(
      (r) => r.resource === "AquilaXk/easysubway:README.md",
    );
    readmeRecord.canonicalIdentity = `git:${initialCommitSha}:README.md:${newBlob}`;
    readmeRecord.lastVerifiedIdentity = readmeRecord.canonicalIdentity;
    writeFileSync(fragPath, JSON.stringify(fragment, null, 2) + "\n", "utf8");

    const result = refreshDocumentationFragment({ repoRoot: dir, check: true });
    assert.equal(result.hasContentDrift, true);
    assert.ok(result.drift.some((item) => item.path === "README.md" && item.sourceBlobMismatch === true));
    assert.equal(runCli(["--repo-root", dir, "--check", "--quiet"]), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment throws when a tracked resource is deleted", () => {
  const { dir } = createMockGitRepo();
  try {
    execFileSync("git", ["rm", "docs/guide.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Delete guide"], { cwd: dir });

    assert.throws(
      () => refreshDocumentationFragment({ repoRoot: dir }),
      /does not exist in commit/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runCli returns 0 on in-sync and 1 on drift in check mode", () => {
  const { dir } = createMockGitRepo();
  try {
    const inSyncCode = runCli(["--repo-root", dir, "--check", "--quiet"]);
    assert.equal(inSyncCode, 0);

    // Make a commit to cause drift
    writeFileSync(join(dir, "README.md"), "# Drifted\n", "utf8");
    execFileSync("git", ["commit", "-am", "drift"], { cwd: dir });

    const driftCode = runCli(["--repo-root", dir, "--check", "--quiet"]);
    assert.equal(driftCode, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment in --check mode distinguishes content drift from commit SHA drift", () => {
  const { dir, initialCommitSha } = createMockGitRepo();
  try {
    // Commit an unrelated file
    writeFileSync(join(dir, "unrelated.txt"), "some content\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Unrelated commit"], { cwd: dir });

    const newCommitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

    const checkResult = refreshDocumentationFragment({
      repoRoot: dir,
      check: true,
    });

    assert.equal(checkResult.sourceShaChanged, true);
    assert.equal(checkResult.previousSourceSha, initialCommitSha);
    assert.equal(checkResult.headSha, newCommitSha);
    assert.equal(checkResult.hasContentDrift, false);
    assert.equal(checkResult.contentDriftCount, 0);

    // Default --check should pass (exit code 0) because content has not drifted
    const defaultCheckExitCode = runCli(["--repo-root", dir, "--check", "--quiet"]);
    assert.equal(defaultCheckExitCode, 0);

    // Strict --check --strict-commit-sha should fail (exit code 1) because commit SHA changed
    const strictCheckExitCode = runCli(["--repo-root", dir, "--check", "--strict-commit-sha", "--quiet"]);
    assert.equal(strictCheckExitCode, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment는 내용이 같으면 관측 시각이 달라도 fragment를 바이트 단위로 유지한다", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    writeFileSync(join(dir, "README.md"), "# Changed\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Change readme"], { cwd: dir });

    refreshDocumentationFragment({ repoRoot: dir, observedAt: "2026-09-23T12:00:00.000Z" });
    const first = readFileSync(fragPath, "utf8");
    const second = refreshDocumentationFragment({ repoRoot: dir, observedAt: "2026-09-24T12:00:00.000Z" });

    assert.equal(second.updated, false);
    assert.equal(readFileSync(fragPath, "utf8"), first);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment는 tracked resource가 없어도 sourceSha가 바뀌면 fragment를 다시 쓴다", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    const fragment = JSON.parse(readFileSync(fragPath, "utf8"));
    fragment.resources = [];
    writeFileSync(fragPath, JSON.stringify(fragment, null, 2) + "\n", "utf8");
    writeFileSync(join(dir, "unrelated.txt"), "x\n", "utf8");
    execFileSync("git", ["add", "unrelated.txt", "contracts/documentation"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Unrelated commit"], { cwd: dir });
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

    const result = refreshDocumentationFragment({ repoRoot: dir, observedAt: "2026-09-23T12:00:00.000Z" });

    assert.equal(result.driftCount, 0);
    assert.equal(result.updated, true);
    assert.equal(JSON.parse(readFileSync(fragPath, "utf8")).sourceSha, headSha);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment syncs the catalog together with the fragment", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    const catalogPath = writeStaleCatalog(dir);
    writeFileSync(join(dir, "README.md"), "# Brand New Content\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Update docs"], { cwd: dir });

    const result = refreshDocumentationFragment({
      repoRoot: dir,
      observedAt: "2026-09-23T12:00:00.000Z",
    });

    assert.equal(result.updated, true);
    assert.equal(result.catalogSync.updated, true);
    assert.equal(result.catalogSync.status, "drift");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    const entry = catalog.repositories[0].fragment;
    assert.equal(entry.blobSha, fragmentBlobSha(dir));
    assert.equal(entry.lastVerifiedAt, "2026-09-23T12:00:00.000Z");
    assert.equal(
      entry.lastVerifiedAt,
      JSON.parse(readFileSync(fragPath, "utf8")).lastVerifiedAt,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment fixes a stale catalog even when the fragment is already in sync", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    const catalogPath = writeStaleCatalog(dir);
    const beforeFragment = readFileSync(fragPath, "utf8");

    const result = refreshDocumentationFragment({ repoRoot: dir });

    // The fragment itself must not be rewritten (a5af224 lesson: regenerating
    // the fragment would move its blobSha again).
    assert.equal(readFileSync(fragPath, "utf8"), beforeFragment);
    assert.equal(result.updated, false);
    assert.equal(result.catalogSync.updated, true);
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
    const entry = catalog.repositories[0].fragment;
    assert.equal(entry.blobSha, fragmentBlobSha(dir));
    assert.equal(
      entry.lastVerifiedAt,
      JSON.parse(beforeFragment).lastVerifiedAt,
    );

    // A second run is a no-op, and --check passes now.
    const second = refreshDocumentationFragment({ repoRoot: dir, check: true });
    assert.equal(second.catalogSync.updated, false);
    assert.equal(second.catalogSync.drift.length, 0);
    assert.equal(runCli(["--repo-root", dir, "--check", "--quiet"]), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment --check fails on catalog drift without writing", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    const catalogPath = writeStaleCatalog(dir);
    const beforeFragment = readFileSync(fragPath, "utf8");
    const beforeCatalog = readFileSync(catalogPath, "utf8");

    const result = refreshDocumentationFragment({ repoRoot: dir, check: true });

    assert.equal(readFileSync(fragPath, "utf8"), beforeFragment);
    assert.equal(readFileSync(catalogPath, "utf8"), beforeCatalog);
    assert.equal(result.catalogSync.drift.length, 2);
    assert.deepEqual(
      result.catalogSync.drift.map((d) => d.field),
      ["blobSha", "lastVerifiedAt"],
    );
    assert.equal(runCli(["--repo-root", dir, "--check", "--quiet"]), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("syncDocumentationCatalog skips a missing catalog file instead of throwing", () => {
  const { dir } = createMockGitRepo();
  try {
    const result = syncDocumentationCatalog({
      root: dir,
      fragmentPath: join(dir, "contracts/documentation/documentation-fragment.json"),
    });
    assert.equal(result.status, "skipped");
    assert.equal(result.reason, "catalog-not-found");
    assert.equal(result.updated, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment --check는 리베이스·amend 후 HEAD 조상이 아닌 dangling sourceSha를 거부한다", () => {
  const { dir, fragPath } = createMockGitRepo();
  try {
    // 1. Update tracked file and commit on a feature branch.
    execFileSync("git", ["checkout", "-b", "feat/rebase-case"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    writeFileSync(join(dir, "README.md"), "# Feature Readme\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Update README on branch"], { cwd: dir });
    const preRebaseSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

    // 2. Refresh fragment while HEAD is preRebaseSha and commit fragment.
    refreshDocumentationFragment({
      repoRoot: dir,
      worktree: true,
      observedAt: "2026-12-20T03:00:00.000Z",
    });
    execFileSync("git", ["add", "contracts/documentation/documentation-fragment.json"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Sync fragment before rebase"], { cwd: dir });

    // 3. Advance main and rebase feature branch so preRebaseSha becomes a local dangling commit.
    execFileSync("git", ["checkout", "main"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    writeFileSync(join(dir, "main-only.txt"), "advance main\n", "utf8");
    execFileSync("git", ["add", "main-only.txt"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Advance main"], { cwd: dir });

    execFileSync("git", ["checkout", "feat/rebase-case"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    execFileSync("git", ["rebase", "main"], { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });

    // Precondition: dangling commit still exists in local object DB, but is not an ancestor of HEAD.
    assert.equal(
      execFileSync("git", ["cat-file", "-t", preRebaseSha], { cwd: dir, encoding: "utf8" }).trim(),
      "commit",
    );
    assert.equal(JSON.parse(readFileSync(fragPath, "utf8")).sourceSha, preRebaseSha);

    const checkResult = refreshDocumentationFragment({
      repoRoot: dir,
      worktree: true,
      check: true,
    });
    assert.equal(checkResult.sourceShaReachable, false);
    assert.equal(runCli(["--repo-root", dir, "--worktree", "--check", "--quiet"]), 1);

    // Re-running the canonical generator rebinds sourceSha to current HEAD and passes --check.
    const refreshed = refreshDocumentationFragment({
      repoRoot: dir,
      worktree: true,
      observedAt: "2026-12-20T04:00:00.000Z",
    });
    assert.equal(refreshed.updated, true);
    assert.equal(runCli(["--repo-root", dir, "--worktree", "--check", "--quiet"]), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment는 --head로 HEAD 조상이 아닌 커밋을 넘기면 거부한다", () => {
  const { dir } = createMockGitRepo();
  try {
    writeFileSync(join(dir, "README.md"), "# Amended Content\n", "utf8");
    execFileSync("git", ["add", "README.md"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Before amend"], { cwd: dir });
    const preAmendSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    execFileSync("git", ["commit", "--amend", "-m", "After amend"], { cwd: dir });

    assert.throws(
      () => refreshDocumentationFragment({
        repoRoot: dir,
        headSha: preAmendSha,
        worktree: true,
      }),
      /not an ancestor of HEAD/i,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshDocumentationFragment --check는 canonicalIdentity의 커밋 SHA가 sourceSha와 다르면 실패한다", () => {
  const { dir, fragPath, initialCommitSha } = createMockGitRepo();
  try {
    writeFileSync(join(dir, "unrelated.txt"), "x\n", "utf8");
    execFileSync("git", ["add", "unrelated.txt"], { cwd: dir });
    execFileSync("git", ["commit", "-m", "Unrelated"], { cwd: dir });
    const headSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

    const fragment = JSON.parse(readFileSync(fragPath, "utf8"));
    const readmeBlob = fragment.resources[0].canonicalIdentity.split(":").pop();
    // sourceSha is still initialCommitSha (ancestor), but identity carries headSha
    fragment.resources[0].canonicalIdentity = `git:${headSha}:README.md:${readmeBlob}`;
    fragment.resources[0].lastVerifiedIdentity = fragment.resources[0].canonicalIdentity;
    writeFileSync(fragPath, JSON.stringify(fragment, null, 2) + "\n", "utf8");

    const checkResult = refreshDocumentationFragment({ repoRoot: dir, check: true });
    assert.equal(checkResult.sourceShaReachable, true);
    assert.equal(checkResult.previousSourceSha, initialCommitSha);
    assert.equal(checkResult.hasIdentityCommitMismatch, true);
    assert.equal(runCli(["--repo-root", dir, "--check", "--quiet"]), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
