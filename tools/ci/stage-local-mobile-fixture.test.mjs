import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  defaultMobileRepoCandidates,
  stageLocalMobileFixture,
  expectedDerivedCapitalGzipSha256,
  PINNED_MOBILE_REVISION,
} from "./stage-local-mobile-fixture.mjs";
import {
  MOBILE_FIXTURE_PARENT_RELATIVE_DIR,
  MOBILE_FIXTURE_RELATIVE_DIR,
  resolveMobileRepoRelativePath,
  toLogicalMobileRelPath,
} from "../datapack/lib/mobile-fixture-root.mjs";
import {
  PINNED_MOBILE_REVISION as IMMUTABLE_MOBILE_REVISION,
  resolveImmutableMobileRepository,
} from "../datapack/lib/immutable-mobile-test-fixture.mjs";
import { resolvePackAssetRelativePath } from "../datapack/verify-production-pack-artifact-identity.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("stageLocalMobileFixture verifies pinned mobile fixture idempotently without touching live apps/mobile", () => {
  const result = stageLocalMobileFixture({ repositoryRoot: root });
  assert.ok(result.staged === true || result.alreadyPresent === true);

  const capitalGzipPath = path.join(root, MOBILE_FIXTURE_RELATIVE_DIR, "assets/datapacks/capital.sqlite.gz");
  assert.ok(existsSync(capitalGzipPath), "capital.sqlite.gz must exist in isolated fixture dir");

  const indexPath = path.join(root, MOBILE_FIXTURE_RELATIVE_DIR, "assets/datapacks/index.json");
  assert.ok(existsSync(indexPath), "index.json must exist in isolated fixture dir");

  const actualSha256 = createHash("sha256").update(readFileSync(capitalGzipPath)).digest("hex");
  // 파생된 팩의 sha256은 커밋된 topology 증거가 정한다(승격마다 코드에 박지 않는다).
  assert.equal(actualSha256, expectedDerivedCapitalGzipSha256(root));
});

test("stageLocalMobileFixture rejects invalid repository root without candidates", () => {
  const nonExistent = path.join(tmpdir(), `non-existent-easysubway-${Date.now()}`);
  assert.throws(
    () => stageLocalMobileFixture({ repositoryRoot: nonExistent, candidatePaths: [] }),
    /Could not locate local mobile repository with pinned revision/
  );
});

test("stageLocalMobileFixture rejects symlink target directory before staging", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "stage-fixture-symlink-"));
  try {
    const appsDir = path.join(scratch, MOBILE_FIXTURE_PARENT_RELATIVE_DIR);
    const realTarget = path.join(scratch, "real-target");
    mkdirSync(appsDir, { recursive: true });
    mkdirSync(realTarget, { recursive: true });
    symlinkSync(realTarget, path.join(scratch, MOBILE_FIXTURE_RELATIVE_DIR));
    assert.throws(
      () => stageLocalMobileFixture({ repositoryRoot: scratch, candidatePaths: [] }),
      /Target mobile directory must be a real directory/
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("resolvePackAssetRelativePath maps isolated fixture and legacy apps/mobile assets to mobile-relative paths", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "pack-asset-rel-"));
  try {
    const fixtureAsset = path.join(scratch, MOBILE_FIXTURE_RELATIVE_DIR, "assets/datapacks/capital.sqlite.gz");
    const legacyAsset = path.join(scratch, "apps/mobile/assets/datapacks/capital.sqlite.gz");
    const outsideAsset = path.join(scratch, "other/capital.sqlite.gz");

    assert.equal(resolvePackAssetRelativePath(fixtureAsset, scratch), "assets/datapacks/capital.sqlite.gz");
    assert.equal(resolvePackAssetRelativePath(legacyAsset, scratch), "assets/datapacks/capital.sqlite.gz");
    assert.notEqual(resolvePackAssetRelativePath(outsideAsset, scratch), "assets/datapacks/capital.sqlite.gz");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("resolveMobileRepoRelativePath prefers isolated fixture over live apps/mobile when staged", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "mobile-repo-rel-"));
  try {
    const liveFile = path.join(scratch, "apps/mobile/assets/datapacks/index.json");
    mkdirSync(path.dirname(liveFile), { recursive: true });
    writeFileSync(liveFile, "{}\n");
    assert.equal(
      resolveMobileRepoRelativePath(scratch, "apps/mobile/assets/datapacks/index.json"),
      liveFile,
    );

    const fixtureFile = path.join(scratch, MOBILE_FIXTURE_RELATIVE_DIR, "assets/datapacks/index.json");
    mkdirSync(path.dirname(fixtureFile), { recursive: true });
    writeFileSync(fixtureFile, "{}\n");
    assert.equal(
      resolveMobileRepoRelativePath(scratch, "apps/mobile/assets/datapacks/index.json"),
      fixtureFile,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("toLogicalMobileRelPath normalizes isolated fixture paths back to canonical apps/mobile relative paths", () => {
  assert.equal(
    toLogicalMobileRelPath(".external/mobile-fixture/apps/mobile/assets/datapacks/capital.sqlite.gz"),
    "apps/mobile/assets/datapacks/capital.sqlite.gz",
  );
  assert.equal(
    toLogicalMobileRelPath("apps/mobile/assets/datapacks/capital.sqlite.gz"),
    "apps/mobile/assets/datapacks/capital.sqlite.gz",
  );
  assert.equal(toLogicalMobileRelPath("other/path.gz"), "other/path.gz");
});

test("defaultMobileRepoCandidates excludes hardcoded host paths and prioritizes repository-relative env override", () => {
  const source = readFileSync(path.join(root, "tools/ci/stage-local-mobile-fixture.mjs"), "utf8");
  assert.doesNotMatch(source, /\/Volumes\/|\/Users\/|\/home\/|[A-Za-z]:\\/);

  const syntheticRoot = path.resolve("/tmp/easysubway-workspace/hub");
  assert.deepEqual(defaultMobileRepoCandidates(syntheticRoot, {}), [
    path.join(syntheticRoot, ".external/mobile"),
    syntheticRoot,
    path.resolve(syntheticRoot, "../easysubway-mobile"),
    path.resolve(syntheticRoot, "../../easysubway-mobile"),
  ]);

  assert.deepEqual(
    defaultMobileRepoCandidates(syntheticRoot, { EASYSUBWAY_MOBILE_REPO_DIR: "   " }),
    [
      path.join(syntheticRoot, ".external/mobile"),
      syntheticRoot,
      path.resolve(syntheticRoot, "../easysubway-mobile"),
      path.resolve(syntheticRoot, "../../easysubway-mobile"),
    ],
  );

  const customDir = path.resolve("/tmp/custom-mobile-checkout");
  assert.deepEqual(
    defaultMobileRepoCandidates(syntheticRoot, { EASYSUBWAY_MOBILE_REPO_DIR: `  ${customDir}  ` }),
    [
      customDir,
      path.join(syntheticRoot, ".external/mobile"),
      syntheticRoot,
      path.resolve(syntheticRoot, "../easysubway-mobile"),
      path.resolve(syntheticRoot, "../../easysubway-mobile"),
    ],
  );

  // 상대 경로 override는 process.cwd()가 아니라 repositoryRoot 기준으로 해석한다.
  assert.deepEqual(
    defaultMobileRepoCandidates(syntheticRoot, { EASYSUBWAY_MOBILE_REPO_DIR: "../custom-mobile" }),
    [
      path.resolve(syntheticRoot, "../custom-mobile"),
      path.join(syntheticRoot, ".external/mobile"),
      syntheticRoot,
      path.resolve(syntheticRoot, "../easysubway-mobile"),
      path.resolve(syntheticRoot, "../../easysubway-mobile"),
    ],
  );

  // 중복 후보라도 명시적 override가 첫 순서를 유지한다.
  assert.deepEqual(
    defaultMobileRepoCandidates(syntheticRoot, {
      EASYSUBWAY_MOBILE_REPO_DIR: path.resolve(syntheticRoot, "../easysubway-mobile"),
    }),
    [
      path.resolve(syntheticRoot, "../easysubway-mobile"),
      path.join(syntheticRoot, ".external/mobile"),
      syntheticRoot,
      path.resolve(syntheticRoot, "../../easysubway-mobile"),
    ],
  );

  assert.throws(
    () => defaultMobileRepoCandidates(syntheticRoot, { EASYSUBWAY_MOBILE_REPO_DIR: "/tmp/bad\0path" }),
    /EASYSUBWAY_MOBILE_REPO_DIR must not contain NUL/,
  );

  assert.throws(
    () => defaultMobileRepoCandidates(syntheticRoot, { EASYSUBWAY_MOBILE_REPO_DIR: 123 }),
    { name: "TypeError", message: /EASYSUBWAY_MOBILE_REPO_DIR must be a string/ },
  );

  assert.deepEqual(defaultMobileRepoCandidates(syntheticRoot, null), [
    path.join(syntheticRoot, ".external/mobile"),
    syntheticRoot,
    path.resolve(syntheticRoot, "../easysubway-mobile"),
    path.resolve(syntheticRoot, "../../easysubway-mobile"),
  ]);

  assert.throws(
    () => stageLocalMobileFixture({ repositoryRoot: syntheticRoot, env: { EASYSUBWAY_MOBILE_REPO_DIR: customDir } }),
    (error) => {
      assert.match(error.message, /Could not locate local mobile repository with pinned revision/);
      assert.ok(error.message.includes(customDir));
      assert.match(error.message, /EASYSUBWAY_MOBILE_REPO_DIR/);
      assert.match(error.message, /no network fetch is attempted/);
      assert.doesNotMatch(error.message, /\/Volumes\/MACSSD/);
      return true;
    },
  );
});

test("stageLocalMobileFixture respects injected env.GIT_BIN, override-first candidate probing, and idempotent alreadyPresent fast path", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "stage-fixture-env-"));
  try {
    const repoRoot = path.join(scratch, "hub");
    const overrideDir = path.join(scratch, "custom-mobile");
    const externalDir = path.join(repoRoot, ".external/mobile");
    mkdirSync(overrideDir, { recursive: true });
    mkdirSync(externalDir, { recursive: true });

    assert.throws(
      () => stageLocalMobileFixture({ repositoryRoot: repoRoot, candidatePaths: [], env: { GIT_BIN: "/bin/git\0bad" } }),
      /GIT_BIN must not contain NUL/,
    );
    assert.throws(
      () => stageLocalMobileFixture({ repositoryRoot: repoRoot, candidatePaths: [], env: { GIT_BIN: 42 } }),
      { name: "TypeError", message: /GIT_BIN must be a string/ },
    );

    const logFile = path.join(scratch, "git-calls.log");
    const stubGit = path.join(scratch, "stub-git.sh");
    writeFileSync(
      stubGit,
      [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> "${logFile}"`,
        `if [ "$3" = "rev-parse" ]; then printf '%s\\n' "${PINNED_MOBILE_REVISION}"; exit 0; fi`,
        "echo 'stub-archive-stop' >&2",
        "exit 1",
      ].join("\n") + "\n",
      "utf8",
    );
    chmodSync(stubGit, 0o755);

    assert.throws(
      () =>
        stageLocalMobileFixture({
          repositoryRoot: repoRoot,
          env: {
            EASYSUBWAY_MOBILE_REPO_DIR: "../custom-mobile",
            GIT_BIN: ` ${stubGit} `,
          },
        }),
      /Command failed/,
    );

    const recordedCalls = readFileSync(logFile, "utf8").trim().split("\n");
    assert.equal(recordedCalls.length, 2, "override hit should stop probing before .external/mobile");
    assert.equal(recordedCalls[0], `-C ${overrideDir} rev-parse --verify ${PINNED_MOBILE_REVISION}^{commit}`);
    assert.equal(recordedCalls[1], `-C ${overrideDir} archive ${PINNED_MOBILE_REVISION} apps/mobile`);

    // 이미 기대 sha256을 만족하는 픽스처가 있으면 git/파생 실행 없이 alreadyPresent로 즉시 반환한다.
    const stagedDataDir = path.join(repoRoot, MOBILE_FIXTURE_RELATIVE_DIR, "assets/datapacks");
    const evidenceDir = path.join(repoRoot, "tools/datapack");
    mkdirSync(stagedDataDir, { recursive: true });
    mkdirSync(evidenceDir, { recursive: true });
    const fakePackBytes = Buffer.from("derived-pack-fixture-bytes", "utf8");
    const fakePackSha = createHash("sha256").update(fakePackBytes).digest("hex");
    writeFileSync(path.join(stagedDataDir, "capital.sqlite.gz"), fakePackBytes);
    writeFileSync(path.join(stagedDataDir, "index.json"), "{}\n");
    writeFileSync(
      path.join(evidenceDir, "itx-cheongchun-topology-evidence.json"),
      JSON.stringify({ pack: { outputSha256: fakePackSha } }),
    );

    const idempotent = stageLocalMobileFixture({
      repositoryRoot: repoRoot,
      env: { GIT_BIN: "/non-existent-git-binary" },
    });
    assert.deepEqual(idempotent, { staged: false, alreadyPresent: true });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("stageLocalMobileFixture falls back to monorepo root when .external/mobile and override are absent", () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "stage-fixture-monorepo-root-"));
  try {
    const repoRoot = path.join(scratch, "hub");
    const legacySibling = path.join(scratch, "easysubway-mobile");
    mkdirSync(repoRoot, { recursive: true });
    mkdirSync(legacySibling, { recursive: true });

    const logFile = path.join(scratch, "git-calls.log");
    const stubGit = path.join(scratch, "stub-git.sh");
    writeFileSync(
      stubGit,
      [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> "${logFile}"`,
        `if [ "$3" = "rev-parse" ] && [ "$2" = "${repoRoot}" ]; then printf '%s\\n' "${PINNED_MOBILE_REVISION}"; exit 0; fi`,
        "echo 'stub-archive-stop' >&2",
        "exit 1",
      ].join("\n") + "\n",
      "utf8",
    );
    chmodSync(stubGit, 0o755);

    assert.throws(
      () =>
        stageLocalMobileFixture({
          repositoryRoot: repoRoot,
          env: { GIT_BIN: stubGit },
        }),
      /Command failed/,
    );

    const recordedCalls = readFileSync(logFile, "utf8").trim().split("\n");
    assert.deepEqual(recordedCalls, [
      `-C ${repoRoot} rev-parse --verify ${PINNED_MOBILE_REVISION}^{commit}`,
      `-C ${repoRoot} archive ${PINNED_MOBILE_REVISION} apps/mobile`,
    ]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("resolveImmutableMobileRepository resolves monorepo root before legacy sibling and fails closed on broken .external/mobile", async () => {
  const scratch = mkdtempSync(path.join(tmpdir(), "immutable-mobile-repo-"));
  try {
    const repoRoot = path.join(scratch, "hub");
    const legacySibling = path.join(scratch, "easysubway-mobile");
    mkdirSync(repoRoot, { recursive: true });
    mkdirSync(legacySibling, { recursive: true });

    const calls = [];
    const monorepoHit = await resolveImmutableMobileRepository({
      repositoryRoot: repoRoot,
      runGit: async (repository, args) => {
        calls.push({ repository, args });
        if (repository === repoRoot && args[1] === "--is-inside-work-tree") return "true\n";
        if (repository === repoRoot && args[1] === "--verify") return `${IMMUTABLE_MOBILE_REVISION}\n`;
        throw new Error(`unexpected git call for ${repository}`);
      },
    });
    assert.equal(monorepoHit, repoRoot);
    assert.equal(calls.every(({ repository }) => repository === repoRoot), true);

    const legacyHit = await resolveImmutableMobileRepository({
      repositoryRoot: repoRoot,
      runGit: async (repository, args) => {
        if (repository === repoRoot) throw new Error("commit missing in shallow root");
        if (repository === legacySibling && args[1] === "--is-inside-work-tree") return "true\n";
        if (repository === legacySibling && args[1] === "--verify") return `${IMMUTABLE_MOBILE_REVISION}\n`;
        throw new Error(`unexpected git call for ${repository}`);
      },
    });
    assert.equal(legacyHit, legacySibling);

    // .external/mobile이 존재하지만 깨져 있으면 모노레포나 legacy로 침묵 폴백하지 않고 실패한다.
    const brokenExternal = path.join(repoRoot, ".external/mobile");
    mkdirSync(brokenExternal, { recursive: true });
    await assert.rejects(
      resolveImmutableMobileRepository({
        repositoryRoot: repoRoot,
        runGit: async (repository, args) => {
          if (repository === brokenExternal) return "false\n";
          if (repository === repoRoot && args[1] === "--is-inside-work-tree") return "true\n";
          if (repository === repoRoot && args[1] === "--verify") return `${IMMUTABLE_MOBILE_REVISION}\n`;
          throw new Error("unexpected");
        },
      }),
      /immutable Mobile checkout does not contain the expected d857 commit/,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
