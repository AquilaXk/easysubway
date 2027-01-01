import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const script = path.join(root, "tools/datapack/check-datapack-expiry-alert.mjs");
const NOW = "2027-01-02T00:00:00.000Z";

async function runAlert({ manifestExpiresAt, freshnessExpiresAt, bundledIndex } = {}) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "datapack-expiry-alert-"));
  try {
    const manifestPath = path.join(workspace, "current.json");
    const bundledIndexPath = path.join(workspace, "index.json");
    const outputPath = path.join(workspace, "evidence.json");
    await writeFile(manifestPath, JSON.stringify({
      manifestVersion: 2, channel: "production", releaseSequence: 42,
      publishedAt: "2026-12-01T00:00:00.000Z", expiresAt: manifestExpiresAt ?? "2027-02-01T00:00:00.000Z", packs: [],
    }));
    await writeFile(bundledIndexPath, JSON.stringify(bundledIndex ?? {
      schemaVersion: 1, qualityAsOf: "2026-09-09T03:16:08.098Z", freshnessExpiresAt: freshnessExpiresAt ?? "2027-02-01T00:00:00.000Z", packs: [],
    }));
    await execFileAsync(process.execPath, [
      script, "--manifest", manifestPath, "--bundled-index", bundledIndexPath, "--output", outputPath, "--now", NOW,
    ], { cwd: root });
    return JSON.parse(await readFile(outputPath, "utf8"));
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

test("번들 데이터팩 만료가 SLA 임박이면 운영 manifest가 신선해도 FIRING이다", async () => {
  const evidence = await runAlert({ freshnessExpiresAt: "2027-01-02T03:00:00.000Z" });
  assert.equal(evidence.alert.status, "FIRING");
  assert.equal(evidence.alert.severity, "warning");
  assert.equal(evidence.alert.secondsUntilExpiry, 10800);
  assert.equal(evidence.manifest.alert.status, "OK");
  assert.equal(evidence.bundledDatapack.alert.status, "FIRING");
  assert.equal(evidence.bundledDatapack.alert.secondsUntilExpiry, 10800);
  assert.equal(evidence.bundledDatapack.qualityAsOf, "2026-09-09T03:16:08.098Z");
  assert.match(evidence.alert.summary, /Bundled datapack is near expiry/u);
});

test("번들 데이터팩이 이미 만료됐으면 severity는 critical이다", async () => {
  const evidence = await runAlert({ freshnessExpiresAt: "2027-01-01T23:00:00.000Z" });
  assert.equal(evidence.alert.status, "FIRING");
  assert.equal(evidence.alert.severity, "critical");
  assert.equal(evidence.bundledDatapack.alert.severity, "critical");
});

test("운영 manifest와 번들 모두 신선하면 OK이고 더 이른 만료를 보고한다", async () => {
  const evidence = await runAlert({ manifestExpiresAt: "2027-02-01T00:00:00.000Z", freshnessExpiresAt: "2027-01-10T00:00:00.000Z" });
  assert.equal(evidence.alert.status, "OK");
  assert.equal(evidence.alert.severity, "none");
  assert.equal(evidence.alert.secondsUntilExpiry, 8 * 86_400);
  assert.match(evidence.alert.summary, /within SLA/u);
});

test("번들 index freshnessExpiresAt이 정확한 UTC instant가 아니면 추정하지 않고 실패한다", async () => {
  for (const bad of ["2027-01-02T00:00:00Z", "not-a-date", undefined]) {
    await assert.rejects(
      runAlert({ bundledIndex: { schemaVersion: 1, freshnessExpiresAt: bad, packs: [] } }),
      /freshnessExpiresAt/u,
      String(bad),
    );
  }
});
