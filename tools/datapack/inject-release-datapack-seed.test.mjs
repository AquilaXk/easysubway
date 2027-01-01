import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { sha256 } from "../lib/hash.mjs";
import {
  buildInjectedIndex,
  injectReleaseDatapackSeed,
  resolveSeedPackUrl,
  selectSeedPack,
  verifySeedPackBytes,
} from "./inject-release-datapack-seed.mjs";
import { canonicalJson, withoutSignature } from "./lib/manifest-validation.mjs";

function buildFixtureManifest({
  releaseSequence = 7,
  sqliteBytes,
  compressedBytes,
  packId = "nationwide",
  version = "3",
  publishedAt = "2026-07-30T00:00:00.000Z",
  expiresAt = "2026-08-01T00:00:00.000Z",
} = {}) {
  const compressedSha = sha256(compressedBytes);
  const sqliteSha = sha256(sqliteBytes);
  const url = `catalog/${packId}-v${version}.sqlite.gz`;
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
      updatedAt: "2026-07-30T00:00:00.000Z",
      fields: ["stations"],
    }],
    regionalQualityMetrics: {
      stationCount: 1,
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
    representativeRouteRegressions: [],
    representativeRouteRegressionSignature: {
      algorithm: "sha256-route-regression-v1",
      value: sha256(Buffer.from(`${basePayload}:[]`)),
    },
    requiredTables: ["stations"],
    minimumTableRows: { stations: 1 },
  };
  const unsigned = {
    manifestVersion: 2,
    channel: "dev",
    releaseSequence,
    publishedAt,
    expiresAt,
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

function baseIndex() {
  return {
    schemaVersion: 1,
    builtAt: "2026-07-29T00:00:00.000Z",
    qualityAsOf: "2026-07-29T00:00:00.000Z",
    freshnessExpiresAt: "2026-09-01T00:00:00.000Z",
    sourceSnapshotSetHash: "a".repeat(64),
    schemaIdentity: "catalog-schema-v1",
    packs: [{
      id: "nationwide",
      asset: "assets/datapacks/nationwide.sqlite.gz",
      sha256: "b".repeat(64),
      sqliteSha256: "c".repeat(64),
      byteSize: 10,
    }],
  };
}

async function createFixture(overrides = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "seed-injection-"));
  const rootDir = path.join(directory, "mobile");
  const indexPath = path.join(rootDir, "assets", "datapacks", "index.json");
  const manifestPath = path.join(directory, "current.json");
  const packPath = path.join(directory, "nationwide.sqlite.gz");
  await mkdir(path.dirname(indexPath), { recursive: true });
  const sqliteBytes = Buffer.from("sqlite-seed-bytes");
  const compressedBytes = gzipSync(sqliteBytes);
  const manifest = buildFixtureManifest({ sqliteBytes, compressedBytes, ...overrides.manifest });
  await writeFile(indexPath, `${JSON.stringify(overrides.index ?? baseIndex(), null, 2)}\n`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(packPath, overrides.packBytes ?? compressedBytes);
  return { directory, rootDir, indexPath, manifestPath, packPath, manifest, compressedBytes, sqliteBytes };
}

test("릴리즈 시드 주입은 번들 팩과 시드 정체성을 index에 기록한다", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.directory, { recursive: true, force: true }));

  const summary = injectReleaseDatapackSeed({
    manifestPath: fixture.manifestPath,
    packPath: fixture.packPath,
    indexPath: fixture.indexPath,
    rootDir: fixture.rootDir,
    requireProduction: false,
  });

  assert.equal(summary.packId, "nationwide");
  assert.equal(summary.packVersion, "3");
  assert.equal(summary.releaseSequence, 7);
  assert.equal(summary.manifestSha256, sha256(Buffer.from(canonicalJson(withoutSignature(fixture.manifest)))));
  assert.equal(summary.freshnessExpiresAt, "2026-08-01T00:00:00.000Z");
  assert.equal(summary.packChanged, true);
  assert.equal(summary.indexChanged, true);

  const index = JSON.parse(await readFile(fixture.indexPath, "utf8"));
  assert.deepEqual(index, {
    schemaVersion: 1,
    builtAt: "2026-07-30T00:00:00.000Z",
    qualityAsOf: "2026-07-29T00:00:00.000Z",
    freshnessExpiresAt: "2026-08-01T00:00:00.000Z",
    sourceSnapshotSetHash: "a".repeat(64),
    schemaIdentity: "catalog-schema-v1",
    bundledReleaseSequence: 7,
    bundledManifestSha256: summary.manifestSha256,
    packs: [{
      id: "nationwide",
      asset: "assets/datapacks/nationwide.sqlite.gz",
      sha256: sha256(fixture.compressedBytes),
      sqliteSha256: sha256(fixture.sqliteBytes),
      byteSize: fixture.compressedBytes.length,
    }],
  });
  const assetPath = path.join(fixture.rootDir, "assets", "datapacks", "nationwide.sqlite.gz");
  assert.deepEqual(await readFile(assetPath), fixture.compressedBytes);

  const second = injectReleaseDatapackSeed({
    manifestPath: fixture.manifestPath,
    packPath: fixture.packPath,
    indexPath: fixture.indexPath,
    rootDir: fixture.rootDir,
    requireProduction: false,
  });
  assert.equal(second.packChanged, false);
  assert.equal(second.indexChanged, false);
});

test("릴리즈 시드 주입은 압축·해제 해시와 크기가 다르면 거부한다", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.directory, { recursive: true, force: true }));

  assert.throws(
    () => verifySeedPackBytes(fixture.manifest.packs[0], Buffer.from("wrong-size")),
    /pack byte size mismatch/,
  );
  const tampered = Buffer.from(fixture.compressedBytes);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(
    () => verifySeedPackBytes(fixture.manifest.packs[0], tampered),
    /pack compressed sha256 mismatch/,
  );
  assert.throws(
    () => injectReleaseDatapackSeed({
      manifestPath: fixture.manifestPath,
      packPath: fixture.packPath,
      indexPath: fixture.indexPath,
      rootDir: fixture.rootDir,
      requireProduction: true,
    }),
    /fixture artifactKind|production/,
  );
});

test("릴리즈 시드 주입은 모바일 번들 팩 id와 index 시각 계약을 강제한다", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.directory, { recursive: true, force: true }));

  const manifest = fixture.manifest;
  assert.throws(
    () => buildInjectedIndex({
      index: { ...baseIndex(), qualityAsOf: "2026-07-31T00:00:00.000Z" },
      manifest,
      pack: manifest.packs[0],
    }),
    /publishedAt must not precede/,
  );
  const capitalManifest = buildFixtureManifest({
    sqliteBytes: fixture.sqliteBytes,
    compressedBytes: fixture.compressedBytes,
    packId: "capital",
  });
  assert.throws(
    () => selectSeedPack(capitalManifest),
    /activePack must be nationwide/,
  );
});

test("시드 팩 URL은 기준 URL과 같은 origin일 때만 해석한다", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.directory, { recursive: true, force: true }));

  const manifest = fixture.manifest;
  const relativeUrl = manifest.packs[0].url;
  assert.equal(
    resolveSeedPackUrl(manifest, "https://data.example.test/base"),
    `https://data.example.test/base/${relativeUrl}`,
  );
  assert.equal(
    resolveSeedPackUrl(manifest, "https://data.example.test/base/"),
    `https://data.example.test/base/${relativeUrl}`,
  );
  const foreign = structuredClone(manifest);
  foreign.packs[0].url = "https://evil.example.test/nationwide.sqlite.gz";
  assert.throws(
    () => resolveSeedPackUrl(foreign, "https://data.example.test/base"),
    /origin must match/,
  );
});
