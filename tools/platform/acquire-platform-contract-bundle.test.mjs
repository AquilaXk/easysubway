import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  BUNDLE_PATH,
  BUNDLE_SHA256,
  HUB_REVISION,
  acquirePlatformContractBundle,
  inspectPlatformContractBundle,
  inspectStagedPlatformContractBundle,
} from "./acquire-platform-contract-bundle.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const identities = [["platform/a.json", sha256("{}")], ["platform/b.json", sha256("[]")]];
const bundleFixture = (overrides = {}) => Buffer.from(JSON.stringify({
  schemaVersion: 1,
  bundleVersion: "1.3.0",
  componentManifestSchemaSha256: "0".repeat(64),
  issueRefSchemaSha256: "0".repeat(64),
  resources: { "platform/a.json": "{}", "platform/b.json": "[]" },
  ...overrides,
}));
// 각 가드만 겨냥하도록 fixture의 번들 digest를 다시 계산해 주입한다.
const inspect = (bytes) => inspectPlatformContractBundle(bytes, { bundleSha256: sha256(bytes), resourceIdentities: identities });
const codeOf = (action) => {
  try { action(); } catch (error) { return error.code; }
  return undefined;
};

test("Hub contract bundle accepts a bundle that satisfies every pin", () => {
  const inspected = inspect(bundleFixture());
  assert.deepEqual(inspected.resources.map(({ resourcePath }) => resourcePath), ["platform/a.json", "platform/b.json"]);
});

test("Hub contract bundle stages the tracked v1.3.0 bundle and passes staged inspection", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "platform-bundle-acquire-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputRoot = path.join(root, "staged-bundle");

  const acquired = await acquirePlatformContractBundle({ outputRoot });
  assert.equal(acquired.hubRevision, HUB_REVISION);
  assert.equal(acquired.bundleSha256, `sha256:${BUNDLE_SHA256}`);

  const staged = await inspectStagedPlatformContractBundle({
    runtimeContractPath: path.join(outputRoot, "resources", "platform", "k3s-runtime-contract.json"),
    readStableFile: (target) => readFile(target),
  });
  assert.equal(staged.hubRevision, HUB_REVISION);
  assert.equal(staged.bundleSha256, `sha256:${BUNDLE_SHA256}`);
  assert.equal(staged.acquisitionEvidenceDigest, acquired.evidenceSha256);

  await assert.rejects(
    acquirePlatformContractBundle({ outputRoot }),
    (error) => error.code === "HUB_BUNDLE_OUTPUT_EXISTS",
  );

  const linkPath = path.join(root, "bundle-link.json");
  await symlink(BUNDLE_PATH, linkPath);
  await assert.rejects(
    acquirePlatformContractBundle({ outputRoot: path.join(root, "from-link"), bundlePath: linkPath }),
    (error) => error.code === "HUB_BUNDLE_UNAVAILABLE",
  );

  const linkDir = path.join(root, "bundle-dir-link");
  await symlink(path.dirname(BUNDLE_PATH), linkDir);
  await assert.rejects(
    acquirePlatformContractBundle({
      outputRoot: path.join(root, "from-link-dir"),
      bundlePath: path.join(linkDir, path.basename(BUNDLE_PATH)),
    }),
    (error) => error.code === "HUB_BUNDLE_UNAVAILABLE",
  );

  const emptyPath = path.join(root, "empty-bundle.json");
  await writeFile(emptyPath, "");
  await assert.rejects(
    acquirePlatformContractBundle({ outputRoot: path.join(root, "from-empty"), bundlePath: emptyPath }),
    (error) => error.code === "HUB_BUNDLE_UNAVAILABLE",
  );

  const oversizedPath = path.join(root, "oversized-bundle.json");
  await writeFile(oversizedPath, "");
  await truncate(oversizedPath, 4 * 1024 * 1024 + 1);
  await assert.rejects(
    acquirePlatformContractBundle({ outputRoot: path.join(root, "from-oversized"), bundlePath: oversizedPath }),
    (error) => error.code === "HUB_BUNDLE_UNAVAILABLE",
  );

  const tamperedPath = path.join(root, "tampered-bundle.json");
  await writeFile(tamperedPath, "{}\n");
  await assert.rejects(
    acquirePlatformContractBundle({ outputRoot: path.join(root, "from-tampered"), bundlePath: tamperedPath }),
    (error) => error.code === "HUB_BUNDLE_DIGEST_DRIFT",
  );
});

test("Hub contract bundle rejects a bundle whose digest differs from the pin", () => {
  for (const bytes of [Buffer.from("{}"), bundleFixture()]) {
    assert.equal(codeOf(() => inspectPlatformContractBundle(bytes)), "HUB_BUNDLE_DIGEST_DRIFT");
  }
  assert.equal(codeOf(() => inspectPlatformContractBundle("not a buffer")), "HUB_BUNDLE_DIGEST_DRIFT");
  const bytes = bundleFixture();
  assert.equal(codeOf(() => inspectPlatformContractBundle(bytes, { bundleSha256: "f".repeat(64), resourceIdentities: identities })), "HUB_BUNDLE_DIGEST_DRIFT");
});

test("Hub contract bundle rejects a stale or unexpected bundleVersion even when its digest matches", () => {
  for (const bundleVersion of ["1.1.0", "1.2.0", "1.4.0", undefined]) {
    assert.equal(codeOf(() => inspect(bundleFixture({ bundleVersion }))), "HUB_BUNDLE_MALFORMED", String(bundleVersion));
  }
});

test("Hub contract bundle rejects malformed structure even when its digest matches", () => {
  assert.equal(codeOf(() => inspect(Buffer.from("not json"))), "HUB_BUNDLE_MALFORMED");
  assert.equal(codeOf(() => inspect(bundleFixture({ extra: true }))), "HUB_BUNDLE_MALFORMED");
  assert.equal(codeOf(() => inspect(bundleFixture({ schemaVersion: 2 }))), "HUB_BUNDLE_MALFORMED");
});

test("Hub contract bundle rejects incomplete or reordered resource sets", () => {
  assert.equal(codeOf(() => inspect(bundleFixture({ resources: { "platform/a.json": "{}" } }))), "HUB_BUNDLE_RESOURCE_SET_DRIFT");
  assert.equal(codeOf(() => inspect(bundleFixture({ resources: { "platform/b.json": "[]", "platform/a.json": "{}" } }))), "HUB_BUNDLE_RESOURCE_SET_DRIFT");
});

test("Hub contract bundle rejects a resource whose digest differs from its pin", () => {
  assert.equal(codeOf(() => inspect(bundleFixture({ resources: { "platform/a.json": "{}", "platform/b.json": "[1]" } }))), "HUB_BUNDLE_RESOURCE_DIGEST_DRIFT");
  assert.equal(codeOf(() => inspect(bundleFixture({ resources: { "platform/a.json": "", "platform/b.json": "[]" } }))), "HUB_BUNDLE_RESOURCE_DIGEST_DRIFT");
});

test("Hub bundle CLI reports malformed arguments as one typed line without a stack", () => {
  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL("./acquire-platform-contract-bundle.mjs", import.meta.url)),
    "--wrong",
  ], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "HUB_BUNDLE_USAGE\n");
});

test("Hub bundle CLI stages the tracked bundle and executes from paths containing spaces", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "platform-bundle-cli-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const outputRoot = path.join(root, "cli-staged");
  const scriptPath = fileURLToPath(new URL("./acquire-platform-contract-bundle.mjs", import.meta.url));

  const staged = spawnSync(process.execPath, [scriptPath, "--output-root", outputRoot], { encoding: "utf8" });
  assert.equal(staged.status, 0);
  assert.equal(staged.stderr, "");
  const parsed = JSON.parse(staged.stdout);
  assert.equal(parsed.hubRevision, HUB_REVISION);
  assert.equal(parsed.bundleSha256, `sha256:${BUNDLE_SHA256}`);
  assert.equal(parsed.outputRoot, outputRoot);

  const spacedDir = path.join(root, "dir with space");
  await mkdir(spacedDir, { recursive: true });
  const copiedScript = path.join(spacedDir, "acquire-platform-contract-bundle.mjs");
  await copyFile(scriptPath, copiedScript);
  const spacedResult = spawnSync(process.execPath, [copiedScript, "--wrong"], { encoding: "utf8" });
  assert.equal(spacedResult.status, 1);
  assert.equal(spacedResult.stdout, "");
  assert.equal(spacedResult.stderr, "HUB_BUNDLE_USAGE\n");
});
