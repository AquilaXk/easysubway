import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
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

test("resolveMobileRepoRelativePath prefers isolated fixture over live apps/mobile when staged", async () => {
  const { writeFileSync } = await import("node:fs");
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
