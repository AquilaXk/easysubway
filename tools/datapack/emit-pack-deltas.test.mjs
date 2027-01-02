import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import { sha256 } from "../lib/hash.mjs";
import {
  applyManifestDelta,
  emitPackDeltas,
} from "./emit-pack-deltas.mjs";
import {
  canonicalJson,
  isContentAddressedDeltaKey,
  validateManifest,
  validateManifestDeltas,
  withoutSignature,
} from "./lib/manifest-validation.mjs";
import { PACK_DELTA_REASON_CODES } from "./lib/pack-delta.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

function buildSampleSqliteBytes(dir, filename, extraRows = []) {
  const dbPath = path.join(dir, filename);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA page_size = 4096;
      PRAGMA journal_mode = DELETE;
      CREATE TABLE stations (id TEXT PRIMARY KEY, name_ko TEXT NOT NULL, region TEXT NOT NULL);
    `);
    const insert = db.prepare("INSERT INTO stations (id, name_ko, region) VALUES (?, ?, ?)");
    db.exec("BEGIN");
    for (let i = 1; i <= 400; i += 1) {
      insert.run(`station-${String(i).padStart(4, "0")}`, `역-${i}`, "수도권");
    }
    for (const [id, nameKo, region] of extraRows) {
      insert.run(id, nameKo, region);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  return readFile(dbPath);
}

function buildFixtureV2Manifest({ releaseSequence, sqliteBytes, compressedBytes, packId = "nationwide", version = "1" }) {
  const compressedSha = sha256(compressedBytes);
  const sqliteSha = sha256(sqliteBytes);
  const url = `catalog/${packId}-v${version}.sqlite.gz`;
  const routes = [];
  const basePayload = `${packId}:${version}:${compressedSha}:${sqliteSha}:${compressedBytes.length}`;
  const pack = {
    id: packId,
    version,
    artifactKind: "fixture",
    url,
    sha256: compressedSha,
    sqliteSha256: sqliteSha,
    sizeBytes: compressedBytes.length,
    signature: {
      algorithm: "sha256-pack-manifest-v2",
      value: sha256(Buffer.from(basePayload)),
    },
    schemaVersion: "19",
    sourceInventory: [{
      id: "official-fixture-source",
      owner: "Test Operator",
      url: "https://example.test/source",
      license: "PUBLIC_DATA_FREE_USE",
      licenseStatus: "redistributable",
      redistributionAllowed: true,
      updateFrequency: "daily",
      updatedAt: "2026-12-27T00:00:00.000Z",
      fields: ["stations"],
    }],
    regionalQualityMetrics: {
      stationCount: 400,
      facilityCoverageRatio: 1,
      requiredFacilityEvidenceCoverageRatio: 1,
      strictRouteEligibleFacilityRatio: 1,
      operationalKnownRatio: 1,
      freshnessValidRatio: 1,
      fieldVerifiedPathwayRatio: 1,
      edgeCount: 0,
      unknownAccessibilityRatio: 0,
      unknownEdgeRatioByProfile: { wheelchair: 0, stroller: 0, lowMobility: 0 },
    },
    representativeRouteRegressions: routes,
    representativeRouteRegressionSignature: {
      algorithm: "sha256-route-regression-v1",
      value: sha256(Buffer.from(`${basePayload}:${JSON.stringify(routes)}`)),
    },
    requiredTables: ["stations"],
    minimumTableRows: { stations: 1 },
  };
  const unsigned = {
    manifestVersion: 2,
    channel: "dev",
    releaseSequence,
    publishedAt: "2026-12-27T00:00:00.000Z",
    expiresAt: "2026-12-28T00:00:00.000Z",
    keyId: "dev-v1",
    ttlSeconds: 3600,
    activePack: { id: packId, version },
    packs: [pack],
  };
  return {
    ...unsigned,
    signature: {
      algorithm: "sha256-manifest-v2",
      value: sha256(Buffer.from(canonicalJson(withoutSignature(unsigned)))),
    },
  };
}

function startMockMinioServer() {
  const objects = new Map();
  const putOrder = [];
  const server = createServer((req, res) => {
    const key = decodeURIComponent(req.url.replace(/^\/easysubway-datapacks\//u, ""));
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*" && objects.has(key)) {
        res.statusCode = 412;
        res.end();
        return;
      }
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        objects.set(key, {
          body,
          sha256: req.headers["opc-meta-sha256"] ?? req.headers["x-amz-meta-sha256"],
          cacheControl: req.headers["cache-control"],
        });
        putOrder.push(key);
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    const found = objects.get(key);
    if (!found) {
      res.statusCode = 404;
      res.end();
      return;
    }
    if (found.cacheControl) res.setHeader("cache-control", found.cacheControl);
    res.setHeader("content-length", String(found.body.length));
    if (found.sha256) res.setHeader("x-amz-meta-sha256", found.sha256);
    res.statusCode = 200;
    res.end(req.method === "HEAD" ? undefined : found.body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server,
      objects,
      putOrder,
      port: server.address().port,
    }));
  });
}

test("emitPackDeltas round-trips with manifest signing, publish plan, MinIO upload, and applyManifestDelta", async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), "emit-pack-deltas-e2e-"));
  const mock = await startMockMinioServer();
  t.after(async () => {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  });

  const v1Sqlite = await buildSampleSqliteBytes(workspace, "v1.sqlite");
  const v2Sqlite = await buildSampleSqliteBytes(workspace, "v2.sqlite", [
    ["station-0401", "신규역A", "수도권"],
    ["station-0402", "신규역B", "부산권"],
  ]);
  const v1Gz = gzipSync(v1Sqlite, { level: 9, mtime: 0 });
  const v2Gz = gzipSync(v2Sqlite, { level: 9, mtime: 0 });

  const stageDir = path.join(workspace, "stage");
  await mkdir(path.join(stageDir, "catalog"), { recursive: true });
  await writeFile(path.join(stageDir, "catalog", "nationwide-v1.sqlite.gz"), v2Gz);

  const manifestPath = path.join(stageDir, "catalog", "current.json");
  const provenancePath = path.join(stageDir, "current.provenance.json");
  const initialManifest = buildFixtureV2Manifest({ releaseSequence: 10, sqliteBytes: v2Sqlite, compressedBytes: v2Gz });
  // Legacy manifest without deltas validates cleanly (backward compatibility)
  assert.doesNotThrow(() => validateManifest(initialManifest));
  await writeFile(manifestPath, `${JSON.stringify(initialManifest, null, 2)}\n`);
  await writeFile(provenancePath, `${JSON.stringify({ schemaVersion: 1, manifestSha256: "0".repeat(64) }, null, 2)}\n`);

  const previousPackPath = path.join(workspace, "prev-v9.sqlite.gz");
  await writeFile(previousPackPath, v1Gz);

  const emitted = await emitPackDeltas({
    manifestPath,
    root: stageDir,
    provenancePath,
    previousPackPath,
    previousReleaseSequence: 9,
    reSignManifest: true,
  });
  assert.equal(emitted.emitted, true);
  assert.equal(emitted.reason, "EMITTED");
  assert.ok(isContentAddressedDeltaKey(emitted.deltaEntry.patchPath));
  assert.equal(emitted.deltaEntry.fromReleaseSequence, 9);
  assert.equal(emitted.deltaEntry.fromPackSha256, sha256(v1Sqlite));
  assert.equal(emitted.deltaEntry.targetPackSha256, sha256(v2Sqlite));
  assert.ok(emitted.deltaEntry.patchSizeBytes < v2Sqlite.byteLength * 0.25);

  const updatedManifestBytes = await readFile(manifestPath);
  const updatedManifest = JSON.parse(updatedManifestBytes.toString("utf8"));
  assert.doesNotThrow(() => validateManifest(updatedManifest));
  const updatedProvenance = JSON.parse(await readFile(provenancePath, "utf8"));
  assert.equal(updatedProvenance.manifestSha256, sha256(updatedManifestBytes));

  // Create manifest-last publish plan -> must include put-delta-object + verify-delta-object BEFORE put-manifest-object
  const planPath = path.join(workspace, "publish-plan.json");
  await execFileAsync(process.execPath, [
    path.join(REPO_ROOT, "tools/datapack/create-publish-plan.mjs"),
    "--manifest", manifestPath,
    "--root", stageDir,
    "--output", planPath,
  ]);
  const plan = JSON.parse(await readFile(planPath, "utf8"));
  const stepTypes = plan.steps.map((step) => step.type);
  const putDeltaIndex = stepTypes.indexOf("put-delta-object");
  const verifyDeltaIndex = stepTypes.indexOf("verify-delta-object");
  const putManifestIndex = stepTypes.indexOf("put-manifest-object");
  assert.ok(putDeltaIndex >= 0 && verifyDeltaIndex > putDeltaIndex && verifyDeltaIndex < putManifestIndex,
    `delta objects must be uploaded and verified before catalog/current.json: ${stepTypes.join(", ")}`);

  // Publish to mock MinIO storage and verify-only
  const env = {
    ...process.env,
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${mock.port}`,
    EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-access",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-secret",
  };
  delete env.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL;
  await execFileAsync(process.execPath, [
    path.join(REPO_ROOT, "tools/datapack/publish-object-storage.mjs"),
    "--plan", planPath,
    "--root", stageDir,
  ], { env });
  await execFileAsync(process.execPath, [
    path.join(REPO_ROOT, "tools/datapack/publish-object-storage.mjs"),
    "--plan", planPath,
    "--root", stageDir,
    "--verify-only",
  ], { env });

  const uploadedDelta = mock.objects.get(emitted.deltaEntry.patchPath);
  assert.ok(uploadedDelta, "delta patch must be uploaded to object storage");
  assert.equal(uploadedDelta.cacheControl, "public, max-age=31536000, immutable");
  assert.ok(
    mock.putOrder.indexOf(emitted.deltaEntry.patchPath) < mock.putOrder.indexOf("catalog/current.json"),
    "delta object must be PUT before catalog/current.json",
  );

  // Client applyManifestDelta round-trip using uploaded delta bytes
  const applied = await applyManifestDelta({
    manifest: updatedManifest,
    fromSqliteBytes: v1Sqlite,
    patchBytes: uploadedDelta.body,
    maxOutputLength: v2Sqlite.byteLength,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.fallbackToFullDownload, false);
  assert.equal(applied.targetSha256, sha256(v2Sqlite));
  assert.equal(applied.targetBytes.equals(v2Sqlite), true);

  // Tampered patch bytes -> Fail-Closed fallbackToFullDownload=true
  const tamperedPatch = Buffer.from(uploadedDelta.body);
  tamperedPatch[tamperedPatch.length - 1] ^= 0xff;
  const tamperedResult = await applyManifestDelta({
    manifest: updatedManifest,
    fromSqliteBytes: v1Sqlite,
    patchBytes: tamperedPatch,
    maxOutputLength: v2Sqlite.byteLength,
  });
  assert.equal(tamperedResult.ok, false);
  assert.equal(tamperedResult.fallbackToFullDownload, true);
  assert.equal(tamperedResult.reasonCode, PACK_DELTA_REASON_CODES.PATCH_SHA256_MISMATCH);

  // Wrong local base SQLite -> NO_MATCHING_DELTA -> fallbackToFullDownload=true
  const wrongBaseResult = await applyManifestDelta({
    manifest: updatedManifest,
    fromSqliteBytes: Buffer.from("different-base"),
    patchBytes: uploadedDelta.body,
  });
  assert.equal(wrongBaseResult.ok, false);
  assert.equal(wrongBaseResult.fallbackToFullDownload, true);
  assert.equal(wrongBaseResult.reasonCode, "NO_MATCHING_DELTA");
});

test("validateManifestDeltas rejects tampered, non-monotonic, duplicate, path-traversal, and unknown-target entries", () => {
  const fromHash = "a".repeat(64);
  const patchHash = "b".repeat(64);
  const targetHash = "c".repeat(64);
  const manifest = {
    releaseSequence: 10,
    packs: [{ sqliteSha256: targetHash }],
  };
  const validEntry = {
    fromReleaseSequence: 9,
    fromPackSha256: fromHash,
    patchPath: `catalog/deltas/nationwide-from-9-${fromHash.slice(0, 16)}-to-${targetHash.slice(0, 16)}.sqlite.zst.delta`,
    patchSha256: patchHash,
    patchSizeBytes: 1234,
    targetPackSha256: targetHash,
    codec: "zstd-dictionary-v1",
  };
  assert.doesNotThrow(() => validateManifestDeltas([validEntry], manifest));
  assert.throws(() => validateManifestDeltas([{ ...validEntry, extra: 1 }], manifest), /additional field is unsupported/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, fromReleaseSequence: 10 }], manifest), /must be less than manifest\.releaseSequence/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, fromPackSha256: targetHash }], manifest), /must differ/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, targetPackSha256: "d".repeat(64) }], manifest), /does not match any pack/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, patchPath: "../escape.delta" }], manifest), /safe relative path/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, patchPath: "https://evil.example/x.delta" }], manifest), /relative catalog path/);
  assert.throws(() => validateManifestDeltas([{ ...validEntry, codec: "bogus" }], manifest), /codec is unsupported/);
  assert.throws(() => validateManifestDeltas([validEntry, validEntry], manifest), /duplicate delta entry/);
});

test("emitPackDeltas skips cleanly when previous pack is identical or sequence is non-monotonic", async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), "emit-pack-deltas-skip-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));

  const sqlite = await buildSampleSqliteBytes(workspace, "same.sqlite");
  const gz = gzipSync(sqlite, { level: 9, mtime: 0 });
  await mkdir(path.join(workspace, "catalog"), { recursive: true });
  await writeFile(path.join(workspace, "catalog", "nationwide-v1.sqlite.gz"), gz);
  const manifestPath = path.join(workspace, "catalog", "current.json");
  await writeFile(manifestPath, `${JSON.stringify(buildFixtureV2Manifest({ releaseSequence: 10, sqliteBytes: sqlite, compressedBytes: gz }), null, 2)}\n`);

  const identical = await emitPackDeltas({
    manifestPath,
    root: workspace,
    previousSqliteBytes: sqlite,
    previousReleaseSequence: 9,
  });
  assert.equal(identical.emitted, false);
  assert.equal(identical.reason, "IDENTICAL_PACK");

  const nonMonotonic = await emitPackDeltas({
    manifestPath,
    root: workspace,
    previousSqliteBytes: Buffer.from("different-bytes"),
    previousReleaseSequence: 10,
  });
  assert.equal(nonMonotonic.emitted, false);
  assert.equal(nonMonotonic.reason, "NON_MONOTONIC_SEQUENCE");
});
