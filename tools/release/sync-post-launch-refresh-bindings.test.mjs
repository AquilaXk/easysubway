import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  POST_LAUNCH_GATE_PATH,
  collectPostLaunchRefreshBindingPaths,
  collectReleaseBoundPaths,
  syncPostLaunchRefreshBindings,
} from "./sync-post-launch-refresh-bindings.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPO_ROOT, "tools/release/sync-post-launch-refresh-bindings.mjs");

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function createTempGateRepo({ workflowContent = "name: Datapack Release\n", recordedSha = null, duplicatePath = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "sync-refresh-bindings-"));
  mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
  mkdirSync(path.join(dir, "release/product-gates"), { recursive: true });

  const workflowPath = ".github/workflows/datapack-release.yml";
  const opsPath = "release/product-gates/operations-release-evidence.json";
  const opsContent = "{\"status\":\"SATISFIED\"}\n";

  writeFileSync(path.join(dir, workflowPath), workflowContent);
  writeFileSync(path.join(dir, opsPath), opsContent);

  const workflowDigest = recordedSha ?? sha256(workflowContent);
  const opsDigest = sha256(opsContent);

  const gateText = [
    "{",
    '  "schemaVersion": 1,',
    '  "preLaunchReadiness": {',
    '    "finalRcBinding": {',
    '      "evidenceValidity": {',
    '        "refreshOn": ["operations-contract-change", "fixed-release-procedure-change"]',
    "      },",
    '      "refreshBindings": [',
    "        {",
    '          "refreshOn": "operations-contract-change",',
    '          "files": [',
    `            {"path": "${opsPath}", "sha256": "${opsDigest}"}`,
    "          ]",
    "        },",
    "        {",
    '          "refreshOn": "fixed-release-procedure-change",',
    '          "files": [',
    ...(duplicatePath
      ? [
          `            {"path": "${workflowPath}", "sha256": "${workflowDigest}"},`,
          `            {"path": "${workflowPath}", "sha256": "${workflowDigest}"}`,
        ]
      : [`            {"path": "${workflowPath}", "sha256": "${workflowDigest}"}`]),
    "          ]",
    "        }",
    "      ]",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");

  writeFileSync(path.join(dir, POST_LAUNCH_GATE_PATH), gateText);
  return { dir, workflowPath, opsPath, gateText };
}

test("syncPostLaunchRefreshBindings detects drift, updates sha256 while preserving inline formatting, and becomes idempotent", async () => {
  const staleSha = "0".repeat(64);
  const { dir, workflowPath, gateText } = createTempGateRepo({
    workflowContent: "name: Datapack Release\n# updated\n",
    recordedSha: staleSha,
  });
  try {
    const checkBefore = await syncPostLaunchRefreshBindings({ repositoryRoot: dir, write: false });
    assert.equal(checkBefore.ok, false);
    assert.equal(checkBefore.changed, false);
    assert.equal(checkBefore.drifts.length, 1);
    assert.equal(checkBefore.drifts[0].refreshOn, "fixed-release-procedure-change");
    assert.equal(checkBefore.drifts[0].path, workflowPath);
    assert.equal(checkBefore.drifts[0].recordedSha256, staleSha);
    assert.equal(checkBefore.drifts[0].actualSha256, sha256("name: Datapack Release\n# updated\n"));

    const written = await syncPostLaunchRefreshBindings({ repositoryRoot: dir, write: true });
    assert.equal(written.ok, true);
    assert.equal(written.changed, true);

    const updatedText = readFileSync(path.join(dir, POST_LAUNCH_GATE_PATH), "utf8");
    const expectedText = gateText.replace(staleSha, sha256("name: Datapack Release\n# updated\n"));
    assert.equal(updatedText, expectedText, "inline formatting outside the updated digest must be preserved");

    const checkAfter = await syncPostLaunchRefreshBindings({ repositoryRoot: dir, write: false });
    assert.equal(checkAfter.ok, true);
    assert.equal(checkAfter.changed, false);
    assert.deepEqual(checkAfter.drifts, []);

    const writeAgain = await syncPostLaunchRefreshBindings({ repositoryRoot: dir, write: true });
    assert.equal(writeAgain.ok, true);
    assert.equal(writeAgain.changed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sync-post-launch-refresh-bindings CLI supports --check/--write and fails closed on invalid flags or drift", () => {
  const staleSha = "a".repeat(64);
  const { dir } = createTempGateRepo({ recordedSha: staleSha });
  try {
    assert.throws(
      () => execFileSync(process.execPath, [SCRIPT_PATH, "--bogus"], { cwd: dir, encoding: "utf8", stdio: "pipe" }),
      (error) => error.status !== 0 && String(error.stderr).includes("usage: --check | --write"),
    );

    assert.throws(
      () => execFileSync(process.execPath, [SCRIPT_PATH, "--check"], { cwd: dir, encoding: "utf8", stdio: "pipe" }),
      (error) =>
        error.status !== 0
        && String(error.stderr).includes("fixed-release-procedure-change: .github/workflows/datapack-release.yml")
        && String(error.stderr).includes("npm run sync:release-bindings"),
    );

    const writeOut = execFileSync(process.execPath, [SCRIPT_PATH, "--write"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    });
    assert.match(writeOut, /Updated 1 refresh binding/);

    execFileSync(process.execPath, [SCRIPT_PATH, "--check"], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("syncPostLaunchRefreshBindings fails closed on symlinks, path traversal, and duplicate paths", async () => {
  const { dir } = createTempGateRepo();
  try {
    const targetFile = path.join(dir, ".github/workflows/real.yml");
    writeFileSync(targetFile, "name: Real\n");
    rmSync(path.join(dir, ".github/workflows/datapack-release.yml"));
    symlinkSync(targetFile, path.join(dir, ".github/workflows/datapack-release.yml"));
    await assert.rejects(
      () => syncPostLaunchRefreshBindings({ repositoryRoot: dir, write: false }),
      /symlink/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const dup = createTempGateRepo({ duplicatePath: true });
  try {
    await assert.rejects(
      () => syncPostLaunchRefreshBindings({ repositoryRoot: dup.dir, write: false }),
      /duplicate bound path/,
    );
  } finally {
    rmSync(dup.dir, { recursive: true, force: true });
  }

  const traversal = createTempGateRepo();
  try {
    const gateFile = path.join(traversal.dir, POST_LAUNCH_GATE_PATH);
    writeFileSync(gateFile, readFileSync(gateFile, "utf8").replace(".github/workflows/datapack-release.yml", "../escape.yml"));
    await assert.rejects(
      () => syncPostLaunchRefreshBindings({ repositoryRoot: traversal.dir, write: false }),
      /unsafe bound path/,
    );
  } finally {
    rmSync(traversal.dir, { recursive: true, force: true });
  }
});

test("collectPostLaunchRefreshBindingPaths returns sorted unique bound paths including datapack-release.yml", () => {
  const boundPaths = collectPostLaunchRefreshBindingPaths({ repositoryRoot: REPO_ROOT });
  assert.ok(boundPaths.includes(".github/workflows/datapack-release.yml"));
  assert.ok(boundPaths.includes("apps/mobile/pubspec.yaml"));
  assert.ok(boundPaths.includes("release/product-gates/operations-release-evidence.json"));
  assert.equal(new Set(boundPaths).size, boundPaths.length);

  const allReleaseBoundPaths = collectReleaseBoundPaths({ repositoryRoot: REPO_ROOT });
  assert.ok(allReleaseBoundPaths.includes("tools/release/validate-system-release-manifest.mjs"));
  assert.ok(allReleaseBoundPaths.includes(".github/workflows/datapack-release.yml"));
  assert.equal(new Set(allReleaseBoundPaths).size, allReleaseBoundPaths.length);
});
