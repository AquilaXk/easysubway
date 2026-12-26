import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { canonicalJson, withoutSignature } from "../datapack/lib/manifest-validation.mjs";
import { sha256 } from "../lib/hash.mjs";
import { CANDIDATE_ARTIFACT_MANIFEST_PATH, parseCandidateArtifactManifest } from "../datapack/lib/candidate-artifact-manifest.mjs";

const buildComponent = path.resolve("tools/datapack/build-data-component-manifest.mjs");
const manifestCli = path.resolve("tools/datapack/candidate-artifact-manifest.mjs");
const COMMIT = "a".repeat(40);
const sourceSnapshotSetHash = "b".repeat(64);

function run(script, args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

function currentManifest() {
  const manifest = {
    manifestVersion: 2,
    channel: "staging",
    releaseSequence: 249,
    publishedAt: "2026-07-30T00:00:00.000Z",
    expiresAt: "2026-08-01T00:00:00.000Z",
    keyId: "production-v1",
    ttlSeconds: 3600,
    activePack: { id: "capital", version: "20260730" },
    packs: [{
      id: "capital",
      version: "20260730",
      artifactKind: "fixture",
      url: "catalog/capital-v20260730.sqlite.gz",
      sha256: "c".repeat(64),
      sqliteSha256: "d".repeat(64),
      sizeBytes: 1,
      signature: { algorithm: "sha256-pack-manifest-v2", value: "e".repeat(64) },
      schemaVersion: "1",
      sourceInventory: [{
        id: "fixture-source", owner: "fixture", url: "https://example.com/source", license: "fixture-only",
        licenseStatus: "fixture-only", redistributionAllowed: false, updateFrequency: "manual",
        updatedAt: "2026-07-30T00:00:00.000Z", fields: ["stations"],
      }],
      regionalQualityMetrics: {
        stationCount: 1, edgeCount: 1, facilityCoverageRatio: 1, requiredFacilityEvidenceCoverageRatio: 1,
        strictRouteEligibleFacilityRatio: 1, operationalKnownRatio: 1, freshnessValidRatio: 1,
        fieldVerifiedPathwayRatio: 1, unknownAccessibilityRatio: 0,
        unknownEdgeRatioByProfile: { wheelchair: 0, stroller: 0, lowMobility: 0 },
      },
      representativeRouteRegressions: [],
      representativeRouteRegressionSignature: { algorithm: "sha256-route-regression-v1", value: "f".repeat(64) },
      requiredTables: ["stations"],
      minimumTableRows: { stations: 1 },
    }],
  };
  manifest.signature = { algorithm: "sha256-manifest-v2", value: sha256(Buffer.from(canonicalJson(withoutSignature(manifest)))) };
  return manifest;
}

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "candidate-artifact-integration-"));
  const stage = path.join(root, "stage");
  mkdirSync(path.join(stage, "catalog"), { recursive: true });
  writeFileSync(path.join(stage, "catalog", "current.json"), `${JSON.stringify(currentManifest(), null, 2)}\n`);
  writeFileSync(path.join(stage, "catalog", "current.provenance.json"), `${JSON.stringify({
    schemaVersion: 1, artifactKind: "datapack-field-provenance", candidateBuild: { sourceSnapshotSetHash },
  }, null, 2)}\n`);
  writeFileSync(path.join(stage, "catalog", "capital-v20260730.sqlite.gz"), "declared gzip");
  const buildSpec = { candidateId: "nationwide-candidate-20261226-seq249", releaseSequence: 249, fixturePath: "x.json" };
  const files = {
    buildSpec: path.join(root, "candidate-build-spec.json"),
    releaseRequest: path.join(root, "release-request.json"),
    inputManifest: path.join(root, "nationwide-candidate-input-manifest.json"),
  };
  writeFileSync(files.buildSpec, `${JSON.stringify(buildSpec)}\n`);
  writeFileSync(files.releaseRequest, `${JSON.stringify({ approvalId: "approval-1" })}\n`);
  writeFileSync(files.inputManifest, `${JSON.stringify({ schemaVersion: 1, files: [] })}\n`);
  return { root, stage, files, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("S1 통합: RC metadata → manifest write → production-publish inventory/component 재생성·verify가 실제 파일에서 일치한다", () => {
  const f = fixture();
  try {
    const componentArgs = (root, inventory, component) => [
      "--root", root,
      "--manifest", path.join(root, "catalog", "current.json"),
      "--provenance", path.join(root, "catalog", "current.provenance.json"),
      "--repository", "AquilaXk/easysubway",
      "--git-sha", COMMIT,
      "--workflow-run-id", "123456789",
      "--contract-version", "datapack-contract-v3",
      "--issue-ref", "AquilaXk/easysubway#2705",
      "--inventory-output", inventory,
      "--output", component,
    ];
    const inventory = path.join(f.stage, "data-artifact-inventory.json");
    const component = path.join(f.stage, "data-component-manifest.json");
    const built = run(buildComponent, componentArgs(f.stage, inventory, component));
    assert.equal(built.status, 0, built.stderr);
    const originalInventory = readFileSync(inventory);
    const originalComponent = readFileSync(component);
    assert.equal(JSON.parse(originalInventory).entries.some((entry) => entry.path === CANDIDATE_ARTIFACT_MANIFEST_PATH), false);

    const manifestArgs = [
      "--root", f.stage,
      "--build-spec", f.files.buildSpec,
      "--release-request", f.files.releaseRequest,
      "--input-manifest", f.files.inputManifest,
      "--candidate-commit-sha", COMMIT,
    ];
    const written = run(manifestCli, ["write", ...manifestArgs]);
    assert.equal(written.status, 0, written.stderr);
    const manifest = parseCandidateArtifactManifest(readFileSync(path.join(f.stage, CANDIDATE_ARTIFACT_MANIFEST_PATH)));
    assert.equal(manifest.candidateCommitSha, COMMIT);
    assert.equal(manifest.files.some((entry) => entry.path === CANDIDATE_ARTIFACT_MANIFEST_PATH), false);

    // production-publish: 다운로드한 후보를 validation root로 복사한 뒤 metadata를 빼고 다시 만든다.
    const validation = path.join(f.root, "validation");
    cpSync(f.stage, validation, { recursive: true });
    const regeneratedInventory = path.join(validation, "data-artifact-inventory.json");
    const regeneratedComponent = path.join(validation, "data-component-manifest.json");
    rmSync(regeneratedInventory);
    rmSync(regeneratedComponent);
    const rebuilt = run(buildComponent, componentArgs(validation, regeneratedInventory, regeneratedComponent));
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    assert.deepEqual(readFileSync(regeneratedInventory), originalInventory);
    assert.deepEqual(readFileSync(regeneratedComponent), originalComponent);

    // manifest verify는 기대 커밋이 같고 파일이 온전하면 통과하고, 다르면 fail-closed다.
    const verified = run(manifestCli, ["verify", ...manifestArgs]);
    assert.equal(verified.status, 0, verified.stderr);
    assert.equal(JSON.parse(verified.stdout).candidateCommitSha, COMMIT);
    const wrongCommit = run(manifestCli, ["verify", ...manifestArgs.slice(0, -1), "b".repeat(40)]);
    assert.notEqual(wrongCommit.status, 0);
    assert.match(wrongCommit.stderr, /CANDIDATE_ARTIFACT_COMMIT_MISMATCH/u);
  } finally {
    f.cleanup();
  }
});
