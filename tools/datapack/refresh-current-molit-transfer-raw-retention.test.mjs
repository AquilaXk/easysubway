import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";

import { sha256 } from "../lib/hash.mjs";
import { nativeAdmissionRecordForHead } from "./build-current-five-region-source-fan-in.mjs";
import { refreshCurrentMolitTransferRawRetention } from "./refresh-current-molit-transfer-raw-retention.mjs";
import { validateLineage } from "./source-snapshot-policy.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SOURCE_ID = "molit-railway-transfer-movement";
const HEAD = "c".repeat(40);
const NOW = new Date("2026-12-30T12:30:00.000Z");
const PREVIOUS_RETRIEVED_AT = "2026-08-14T00:00:00.000Z";
const OBSERVED_AT = "2026-12-29T00:00:00.000Z";
const INPUTS = [
  "tools/datapack/source-inventory.json",
  "tools/datapack/release/source-snapshots.json",
  "tools/datapack/source-governance-policy.json",
  "release/product-gates/datapack-freshness-sla.json",
];
const CANDIDATES_PATH = "tools/datapack/source-candidates.json";
const gitRunner = async (args) => (args[0] === "rev-parse" ? `${HEAD}\n` : "");

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "molit-transfer-retention-repo-"));
  const outside = await mkdtemp(path.join(os.tmpdir(), "molit-transfer-retention-evidence-"));
  t.after(() => Promise.all([
    rm(root, { recursive: true, force: true }),
    rm(outside, { recursive: true, force: true }),
  ]));
  for (const relative of [...INPUTS, CANDIDATES_PATH]) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await cp(path.join(ROOT, relative), path.join(root, relative));
  }
  const inventoryPath = path.join(root, INPUTS[0]);
  const fullInventory = JSON.parse(await readFile(inventoryPath, "utf8"));
  const inventory = { ...fullInventory, sources: fullInventory.sources.filter(({ id }) => id === SOURCE_ID) };
  const source = inventory.sources[0];
  const binding = source.rawSnapshotAdmission;
  const metadataPath = binding.metadataPath;
  const gzipPath = metadataPath.replace(/\.json$/u, "");
  for (const relative of [metadataPath, gzipPath]) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await cp(path.join(ROOT, relative), path.join(root, relative));
  }
  const ledgerPath = path.join(root, INPUTS[1]);
  const fullLedger = JSON.parse(await readFile(ledgerPath, "utf8"));
  const ledger = fullLedger.filter(({ sourceId }) => sourceId === SOURCE_ID);
  const head = ledger.find(({ snapshotId }) => snapshotId === validateLineage(ledger).headsBySource[SOURCE_ID]);
  const previous = structuredClone(head);
  head.retrievedAt = PREVIOUS_RETRIEVED_AT;
  head.rawRetentionExpiresAt = "2026-11-12T00:00:00.000Z";
  delete head.revalidationEvidenceSha256;
  await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  source.retrievedAt = PREVIOUS_RETRIEVED_AT.slice(0, 10);
  delete source.admissionEvidence.snapshotId;
  delete source.admissionEvidence.revalidationEvidenceSha256;
  delete source.admissionEvidence.revalidatedAt;
  await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`);
  const governancePath = path.join(root, INPUTS[2]);
  const governance = JSON.parse(await readFile(governancePath, "utf8"));
  governance.sources = governance.sources.filter(({ sourceId }) => sourceId === SOURCE_ID);
  await writeFile(governancePath, `${JSON.stringify(governance, null, 2)}\n`);
  const candidatesPath = path.join(root, CANDIDATES_PATH);
  const fullCandidates = JSON.parse(await readFile(candidatesPath, "utf8"));
  const candidates = { ...fullCandidates, candidates: fullCandidates.candidates.filter(({ id }) => id === SOURCE_ID) };
  await writeFile(candidatesPath, `${JSON.stringify(candidates, null, 2)}\n`);

  const metadataBytes = await readFile(path.join(root, metadataPath));
  const metadata = JSON.parse(metadataBytes);
  const gzipBytes = await readFile(path.join(root, gzipPath));
  const rawByteSize = gunzipSync(gzipBytes).length;
  const evidence = buildEvidence({ metadata, metadataBytes, rawByteSize });
  const evidencePath = path.join(outside, "evidence.json");
  return {
    root,
    outside,
    metadataPath,
    gzipPath,
    metadataBytes,
    metadata,
    rawByteSize,
    evidence,
    evidencePath,
    source,
    binding,
    head: previous,
    writeEvidence(value = evidence) {
      return writeFile(evidencePath, `${JSON.stringify(value, null, 2)}\n`);
    },
  };
}

function buildEvidence({ metadata, metadataBytes, rawByteSize }, overrides = {}) {
  const payload = {
    schemaVersion: 1,
    artifactKind: "current-molit-transfer-source-revalidation-evidence",
    contractVersion: "1.0.0",
    sourceId: SOURCE_ID,
    snapshotId: metadata.snapshotId,
    observedAt: OBSERVED_AT,
    operation: {
      method: "FILE_DOWNLOAD",
      operationId: `15130556-fileData-${metadata.snapshotId.slice(`${SOURCE_ID}-`.length)}`,
      detailPageUrl: metadata.detailUrl,
    },
    lockedSnapshot: {
      metadataPath: `tools/datapack/sources/${metadata.snapshotId}.csv.gz.json`,
      metadataFileSha256: sha256(metadataBytes),
      rawSha256: metadata.rawSha256,
      gzipSha256: metadata.gzipSha256,
      sortedContentSha256: metadata.sortedContentSha256,
      rowCount: metadata.rowCount,
    },
    providerObservation: {
      rawSha256: metadata.rawSha256,
      byteSize: rawByteSize,
      canonicalRowsSha256: metadata.sortedContentSha256,
      totalCount: metadata.rowCount,
    },
    outcome: "NO_CHANGE_REVALIDATED",
    credentialRedacted: true,
    ...overrides,
  };
  return { ...payload, evidenceHash: sha256(JSON.stringify(payload)) };
}

test("same-edition FILE_DOWNLOAD revalidation refreshes raw retention in place and is idempotent", async (t) => {
  const fixtureData = await fixture(t);
  const { root, evidencePath, evidence, metadata } = fixtureData;
  await fixtureData.writeEvidence();
  const before = Object.fromEntries(await Promise.all(INPUTS.map(async (relative) => [relative, await readFile(path.join(root, relative))])));

  const result = await refreshCurrentMolitTransferRawRetention({
    repositoryRoot: root,
    revalidationEvidence: evidencePath,
    expectedHeadSha: HEAD,
    gitRunner,
    now: NOW,
  });

  const expectedRetention = new Date(Date.parse(OBSERVED_AT) + 90 * 24 * 60 * 60 * 1_000).toISOString();
  assert.equal(result.status, "REFRESHED");
  assert.equal(result.snapshotId, metadata.snapshotId);
  assert.equal(result.rawRetentionExpiresAt, expectedRetention);
  assert.equal(result.revalidationEvidenceSha256, evidence.evidenceHash);
  const ledger = JSON.parse(await readFile(path.join(root, INPUTS[1]), "utf8"));
  assert.equal(ledger.filter(({ sourceId }) => sourceId === SOURCE_ID).length, 1);
  const row = ledger.find(({ snapshotId }) => snapshotId === metadata.snapshotId);
  assert.equal(row.retrievedAt, OBSERVED_AT);
  assert.equal(row.capturedAt, fixtureData.head.capturedAt);
  assert.equal(row.rawRetentionExpiresAt, expectedRetention);
  assert.equal(row.freshnessExpiresAt, fixtureData.head.freshnessExpiresAt);
  assert.equal(row.revalidationEvidenceSha256, evidence.evidenceHash);
  assert.deepEqual(validateLineage(ledger).headsBySource[SOURCE_ID], metadata.snapshotId);
  const inventory = JSON.parse(await readFile(path.join(root, INPUTS[0]), "utf8"));
  const source = inventory.sources.find(({ id }) => id === SOURCE_ID);
  assert.equal(source.retrievedAt, OBSERVED_AT.slice(0, 10));
  assert.equal(source.admissionEvidence.snapshotId, metadata.snapshotId);
  assert.equal(source.admissionEvidence.revalidationEvidenceSha256, evidence.evidenceHash);
  assert.equal(source.admissionEvidence.revalidatedAt, OBSERVED_AT);
  assert.equal(source.admissionEvidence.licenseEvidenceHash, fixtureData.source.admissionEvidence.licenseEvidenceHash);
  assert.deepEqual(source.rawSnapshotAdmission, fixtureData.binding);
  const nativeRecord = nativeAdmissionRecordForHead({ source, head: row });
  assert.equal(nativeRecord?.kind, "rawSnapshotAdmission");
  assert.match(nativeRecord.sha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(await readFile(path.join(root, INPUTS[2])), before[INPUTS[2]]);
  assert.deepEqual(await readFile(path.join(root, INPUTS[3])), before[INPUTS[3]]);

  const afterFirst = Object.fromEntries(await Promise.all(INPUTS.map(async (relative) => [relative, await readFile(path.join(root, relative))])));
  const second = await refreshCurrentMolitTransferRawRetention({
    repositoryRoot: root,
    revalidationEvidence: evidencePath,
    expectedHeadSha: HEAD,
    gitRunner,
    now: NOW,
  });
  assert.deepEqual(second, result);
  for (const relative of INPUTS) {
    assert.deepEqual(await readFile(path.join(root, relative)), afterFirst[relative], relative);
  }

  const staleEvidence = buildEvidence({
    metadata,
    metadataBytes: fixtureData.metadataBytes,
    rawByteSize: fixtureData.rawByteSize,
  }, { observedAt: "2026-12-15T00:00:00.000Z" });
  await fixtureData.writeEvidence(staleEvidence);
  await assert.rejects(refreshCurrentMolitTransferRawRetention({
    repositoryRoot: root,
    revalidationEvidence: evidencePath,
    expectedHeadSha: HEAD,
    gitRunner,
    now: NOW,
  }), /MOLIT_TRANSFER_RETENTION_OBSERVATION_STALE/u);
  for (const relative of INPUTS) {
    assert.deepEqual(await readFile(path.join(root, relative)), afterFirst[relative], relative);
  }
});

test("retention refresh fails closed and leaves outputs untouched on invalid evidence or policy state", async (t) => {
  const fixtureData = await fixture(t);
  const { root, outside, evidencePath, evidence, metadata, metadataBytes, rawByteSize } = fixtureData;
  await fixtureData.writeEvidence();
  const before = Object.fromEntries(await Promise.all(INPUTS.map(async (relative) => [relative, await readFile(path.join(root, relative))])));
  const run = (overrides = {}) => refreshCurrentMolitTransferRawRetention({
    repositoryRoot: root,
    revalidationEvidence: evidencePath,
    expectedHeadSha: HEAD,
    gitRunner,
    now: NOW,
    ...overrides,
  });
  const assertUnchanged = async () => {
    for (const relative of INPUTS) {
      assert.deepEqual(await readFile(path.join(root, relative)), before[relative], relative);
    }
  };

  await assert.rejects(run({ expectedHeadSha: "d".repeat(40) }), /MOLIT_TRANSFER_RETENTION_EXECUTION_HEAD/u);
  await assert.rejects(run({ revalidationEvidence: path.join(root, INPUTS[0]) }), /MOLIT_TRANSFER_RETENTION_EVIDENCE_FILE/u);
  await assert.rejects(run({ revalidationEvidence: path.join(outside, "missing.json") }), /MOLIT_TRANSFER_RETENTION_EVIDENCE_FILE/u);
  await assertUnchanged();

  for (const mutate of [
    (value) => { value.evidenceHash = "0".repeat(64); },
    (value) => { value.operation.method = "GET"; },
    (value) => { value.providerObservation.byteSize += 1; },
    (value) => { value.lockedSnapshot.rawSha256 = "0".repeat(64); },
    (value) => { value.outcome = "CONTENT_CHANGE_ADMITTED"; },
  ]) {
    const invalid = structuredClone(evidence);
    mutate(invalid);
    await fixtureData.writeEvidence(invalid);
    await assert.rejects(run(), /MOLIT_TRANSFER_RETENTION_EVIDENCE/u);
    await assertUnchanged();
  }

  for (const [observedAt, now, expected] of [
    [OBSERVED_AT, new Date("2027-05-01T00:00:00.000Z"), /MOLIT_TRANSFER_RETENTION_RETENTION_EXPIRED/u],
    [OBSERVED_AT, new Date("2026-12-28T00:00:00.000Z"), /MOLIT_TRANSFER_RETENTION_OBSERVATION_FUTURE/u],
    ["2026-08-14T00:00:00.000Z", NOW, /MOLIT_TRANSFER_RETENTION_OBSERVATION_STALE/u],
  ]) {
    const timed = buildEvidence({ metadata, metadataBytes, rawByteSize }, { observedAt });
    await fixtureData.writeEvidence(timed);
    await assert.rejects(run({ now }), expected);
    await assertUnchanged();
  }

  const futureObserved = buildEvidence({ metadata, metadataBytes, rawByteSize }, { observedAt: "2027-01-01T00:00:00.000Z" });
  await fixtureData.writeEvidence(futureObserved);
  await assert.rejects(run(), /MOLIT_TRANSFER_RETENTION_OBSERVATION_FUTURE/u);
  await assertUnchanged();
});
