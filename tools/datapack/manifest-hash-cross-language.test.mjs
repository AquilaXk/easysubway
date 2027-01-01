// Node 주입 도구의 bundledManifestSha256과 Dart DataPackManifest.manifestHash가
// 같은 매니페스트에서 같은 해시를 내는지 고정하는 교차 언어 테스트의 Node 쪽.
//
// Dart 쪽은 같은 fixture 파일을 읽는다:
//   apps/mobile/test/core/datapack/data_pack_manifest_hash_cross_language_test.dart
// fixture:
//   apps/mobile/test/core/datapack/fixtures/production_manifest_envelope.json
//   apps/mobile/test/core/datapack/fixtures/manifest_hash_cross_language.json
import assert from "node:assert/strict";
import { createHash, createPublicKey, createVerify } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  buildInjectedIndex,
  bundledManifestSha256,
} from "./inject-release-datapack-seed.mjs";
import { canonicalJson, withoutSignature } from "./lib/manifest-validation.mjs";

const FIXTURE_DIR = new URL("../../apps/mobile/test/core/datapack/fixtures/", import.meta.url);

function loadFixture(name) {
  return JSON.parse(readFileSync(new URL(name, FIXTURE_DIR), "utf8"));
}

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function verifyRsa(publicKey, manifest) {
  const key = createPublicKey({
    key: { kty: "RSA", n: publicKey.modulusBase64Url, e: publicKey.exponentBase64Url },
    format: "jwk",
  });
  const verifier = createVerify("RSA-SHA256");
  verifier.update(canonicalJson(withoutSignature(manifest)));
  verifier.end();
  return verifier.verify(key, Buffer.from(manifest.signature.value, "base64url"));
}

const production = loadFixture("production_manifest_envelope.json");
const cross = loadFixture("manifest_hash_cross_language.json");

test("production 서명 매니페스트의 주입 해시가 fixture 기대값과 같다", () => {
  const manifest = production.manifest;
  assert.equal(manifest.channel, "production");
  assert.equal(manifest.signature.algorithm, "rsa-sha256-manifest-v2");
  assert.equal(
    manifest.packs.every((pack) => pack.artifactKind === "production"),
    true,
  );
  // 서명이 실제로 유효한 매니페스트임을 먼저 확인한다(test 전용 키).
  assert.equal(verifyRsa(production.publicKey, manifest), true);

  assert.equal(canonicalJson(withoutSignature(manifest)), production.canonicalSignedPayload);
  assert.equal(bundledManifestSha256(manifest), production.manifestHashSha256);
  assert.equal(sha256Hex(production.canonicalSignedPayload), production.manifestHashSha256);
});

test("주입 도구가 index에 기록하는 해시는 Dart가 읽는 fixture index와 일치한다", () => {
  const manifest = production.manifest;
  const index = buildInjectedIndex({
    index: {
      schemaVersion: 1,
      schemaIdentity: "catalog-schema-v1",
      sourceSnapshotSetHash: cross.productionSeedIndex.sourceSnapshotSetHash,
      qualityAsOf: cross.productionSeedIndex.qualityAsOf,
    },
    manifest,
    pack: manifest.packs[0],
  });
  assert.deepEqual(index, cross.productionSeedIndex);
  assert.equal(index.bundledManifestSha256, production.manifestHashSha256);
  assert.equal(index.bundledReleaseSequence, manifest.releaseSequence);
});

test("production 매니페스트의 서명 필드를 바꿔도 해시는 그대로다", () => {
  const expected = production.manifestHashSha256;
  const variants = [
    { algorithm: "sha256-manifest-v2", value: "0".repeat(64) },
    { algorithm: "rsa-sha256-manifest-v2", value: "AAAA" },
    { algorithm: "rsa-sha256-manifest-v2", value: production.manifest.signature.value.slice(0, -4) },
    { algorithm: "unknown", value: "", extra: { nested: [1, 2, 3] } },
  ];
  for (const signature of variants) {
    const manifest = { ...production.manifest, signature };
    assert.equal(bundledManifestSha256(manifest), expected, JSON.stringify(signature));
  }
  const unsigned = { ...production.manifest };
  delete unsigned.signature;
  assert.equal(bundledManifestSha256(unsigned), expected);
});

test("production 매니페스트의 본문 필드를 바꾸면 해시가 바뀐다", () => {
  const base = production.manifest;
  const mutations = {
    releaseSequence: (m) => { m.releaseSequence += 1; },
    expiresAt: (m) => { m.expiresAt = "2026-07-03T00:00:00.000Z"; },
    keyId: (m) => { m.keyId = `${m.keyId}-x`; },
    rolloutPercentage: (m) => { m.rollout.percentage = 50; },
    nestedPackSha256: (m) => { m.packs[0].sha256 = "c".repeat(64); },
    nestedRegressionEdge: (m) => { m.packs[0].representativeRouteRegressions[0].requiredEdgeIds.push("edge-x"); },
    packOrder: (m) => { m.packs.reverse(); },
  };
  const seen = new Set([production.manifestHashSha256]);
  for (const [name, mutate] of Object.entries(mutations)) {
    const manifest = structuredClone(base);
    mutate(manifest);
    const hash = bundledManifestSha256(manifest);
    assert.equal(seen.has(hash), false, `${name} must produce a new hash`);
    seen.add(hash);
  }
});

test("교차 fixture 사례의 서명이 유효하고 기대 해시를 다시 계산해도 같다", () => {
  assert.equal(cross.cases.length >= 5, true);
  for (const item of cross.cases) {
    const { manifest } = item;
    const canonical = canonicalJson(withoutSignature(manifest));
    if (item.verifier === "selfHash") {
      assert.equal(manifest.signature.algorithm, "sha256-manifest-v2", item.id);
      assert.equal(manifest.signature.value, sha256Hex(canonical), item.id);
    } else {
      assert.equal(item.verifier, "rsa", item.id);
      assert.equal(manifest.signature.algorithm, "rsa-sha256-manifest-v2", item.id);
      assert.equal(verifyRsa(cross.rsaPublicKey, manifest), true, item.id);
    }
    assert.equal(bundledManifestSha256(manifest), item.expectedManifestSha256, item.id);
    assert.equal(sha256Hex(canonical), item.expectedManifestSha256, item.id);
  }
});

test("교차 fixture: 서명만 다른 사례는 해시가 같고 본문이 다른 사례는 모두 다르다", () => {
  const byId = new Map(cross.cases.map((item) => [item.id, item]));
  const invariant = cross.cases.filter((item) => item.invariantOf != null);
  assert.equal(invariant.length >= 1, true);
  for (const item of invariant) {
    const base = byId.get(item.invariantOf);
    assert.notDeepEqual(item.manifest.signature, base.manifest.signature, item.id);
    assert.deepEqual(withoutSignature(item.manifest), withoutSignature(base.manifest), item.id);
    assert.equal(item.expectedManifestSha256, base.expectedManifestSha256, item.id);
  }
  const bodyChanged = cross.cases.filter((item) => item.invariantOf == null);
  const hashes = bodyChanged.map((item) => item.expectedManifestSha256);
  assert.equal(new Set(hashes).size, hashes.length);
  assert.equal(bodyChanged.length >= 4, true);
});

test("교차 fixture index는 기준 사례의 해시와 순번을 기록한다", () => {
  const baseline = cross.cases.find((item) => item.id === "baseline-self-hash");
  assert.equal(cross.syntheticSeedIndex.bundledManifestSha256, baseline.expectedManifestSha256);
  assert.equal(cross.syntheticSeedIndex.bundledReleaseSequence, baseline.manifest.releaseSequence);
});
