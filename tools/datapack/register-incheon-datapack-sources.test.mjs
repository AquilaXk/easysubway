import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { terminalHead } from "./build-current-five-region-source-fan-in.mjs";
import { deriveFreshnessExpiresAt } from "./freshness-policy.mjs";
import { canonicalJson } from "./lib/manifest-validation.mjs";
import { deriveRawRetentionExpiresAt, validateSourceGovernancePolicy } from "./source-governance-policy.mjs";
import { validateLineage } from "./source-snapshot-policy.mjs";
import {
  INCHEON_DATAPACK_SOURCE_IDS,
  INCHEON_DATAPACK_SOURCE_SPECS,
  buildIncheonInventoryAndGovernance,
  prepareIncheonDatapackSourceRegistration,
  publishAndRegisterIncheonDatapackSources,
} from "./register-incheon-datapack-sources.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const TEST_HOME_MINIO_ENV = Object.freeze({
  EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:19000",
  EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
  EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
  EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-access",
  EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-secret",
});

test("추적 중인 inventory·거버넌스 정책·원장은 인천 3개 원천을 LOCKED 행으로 정식 등록한다", async () => {
  const [inventoryBytes, governanceBytes, freshnessBytes, ledgerBytes] = await Promise.all([
    readFile(path.join(root, "tools/datapack/source-inventory.json")),
    readFile(path.join(root, "tools/datapack/source-governance-policy.json")),
    readFile(path.join(root, "release/product-gates/datapack-freshness-sla.json")),
    readFile(path.join(root, "tools/datapack/release/source-snapshots.json")),
  ]);
  const inventory = JSON.parse(inventoryBytes);
  const governance = JSON.parse(governanceBytes);
  const freshness = JSON.parse(freshnessBytes);
  const ledger = JSON.parse(ledgerBytes);

  assert.doesNotThrow(() => validateSourceGovernancePolicy({
    policy: governance,
    inventory,
    freshnessPolicy: freshness,
  }));
  assert.doesNotThrow(() => validateLineage(ledger));

  const sourceById = new Map(inventory.sources.map((source) => [source.id, source]));
  const governanceById = new Map(governance.sources.map((entry) => [entry.sourceId, entry]));

  for (const spec of INCHEON_DATAPACK_SOURCE_SPECS) {
    const source = sourceById.get(spec.sourceId);
    assert.ok(source, `${spec.sourceId} inventory entry`);
    assert.equal(source.requiredForProductionPack, false, `${spec.sourceId} requiredForProductionPack`);
    const expectedTermsHash = sha256(canonicalJson(source.license));
    assert.deepEqual(source.admissionEvidence, { licenseEvidenceHash: expectedTermsHash }, `${spec.sourceId} admissionEvidence`);

    const govEntry = governanceById.get(spec.sourceId);
    assert.ok(govEntry, `${spec.sourceId} governance entry`);
    assert.equal(govEntry.sourceClassId, spec.sourceClassId);
    assert.equal(govEntry.retentionClassId, "standard-90d");
    assert.deepEqual(govEntry.licenseReview, {
      status: "APPROVED",
      termsHash: expectedTermsHash,
      reviewedAt: "2026-10-01T00:00:00.000Z",
      nextReviewAt: "2027-10-01T00:00:00.000Z",
      termsUrl: source.license.evidenceUrl,
      reviewedProvider: "인천교통공사",
      reviewedDatasetUrl: source.datasetUrl,
      redistributionScopes: ["DERIVED_DATAPACK"],
      approvedByRole: "datapack-release-approver",
    });

    const evidence = source[spec.admissionKind];
    const head = terminalHead(spec.sourceId, ledger);
    assert.equal(head.snapshotStatus, "LOCKED");
    assert.equal(head.provider, "인천교통공사");
    if (ledger.some((row) => row.sourceId === spec.sourceId && row.snapshotId === evidence.snapshotId)) {
      assert.equal(head.snapshotId, evidence.snapshotId);
      assert.equal(head.rawSha256, evidence.rawSha256);
      assert.equal(head.contentSha256, evidence.contentSha256);
      assert.equal(head.capturedAt, evidence.capturedAt);
      assert.equal(head.retrievedAt, evidence.capturedAt);
      assert.equal(head.freshnessExpiresAt, deriveFreshnessExpiresAt({
        policy: freshness,
        sourceClassId: spec.sourceClassId,
        basisAt: evidence.capturedAt,
        evaluationAt: evidence.capturedAt,
      }));
      assert.equal(head.rawRetentionExpiresAt, deriveRawRetentionExpiresAt({
        policy: governance,
        sourceId: spec.sourceId,
        retrievedAt: evidence.capturedAt,
      }));
      assert.deepEqual(head.admissionRecordSha256s, [{
        kind: spec.admissionKind,
        sha256: sha256(canonicalJson(evidence)),
      }]);
    } else {
      const prepared = await prepareIncheonDatapackSourceRegistration({
        repositoryRoot: root,
        inventoryBytes,
        governanceBytes,
        freshnessBytes,
        ledgerBytes,
        now: new Date(Date.parse(evidence.capturedAt) + 60_000),
      });
      assert.ok(prepared.items.some((item) => item.snapshotId === evidence.snapshotId));
    }
  }
});

test("registerIncheonDatapackSources는 OCI 원본 발행·영수증 검증·원장 LOCKED 등록을 수행하고 위변조 입력을 거부한다", async () => {
  const [inventoryBytes, governanceBytes, freshnessBytes, ledgerBytes] = await Promise.all([
    readFile(path.join(root, "tools/datapack/source-inventory.json")),
    readFile(path.join(root, "tools/datapack/source-governance-policy.json")),
    readFile(path.join(root, "release/product-gates/datapack-freshness-sla.json")),
    readFile(path.join(root, "tools/datapack/release/source-snapshots.json")),
  ]);
  const parsedInventory = JSON.parse(inventoryBytes);
  const maxCapturedMillis = Math.max(...INCHEON_DATAPACK_SOURCE_SPECS.map((spec) => (
    Date.parse(parsedInventory.sources.find(({ id }) => id === spec.sourceId)[spec.admissionKind].capturedAt)
  )));
  const minCapturedMillis = Math.min(...INCHEON_DATAPACK_SOURCE_SPECS.map((spec) => (
    Date.parse(parsedInventory.sources.find(({ id }) => id === spec.sourceId)[spec.admissionKind].capturedAt)
  )));
  const baseLedger = JSON.parse(ledgerBytes).filter((row) => !INCHEON_DATAPACK_SOURCE_IDS.includes(row.sourceId));
  const storedObjects = new Map();
  const mockClient = {
    async putObjectIfAbsent(objectKey, bytes) {
      if (storedObjects.has(objectKey)) return false;
      storedObjects.set(objectKey, Buffer.from(bytes));
      return true;
    },
    async readObject(objectKey) {
      const body = storedObjects.get(objectKey);
      return body ? { exists: true, body } : { exists: false };
    },
  };
  const now = new Date(maxCapturedMillis + 3_600_000);
  const result = await publishAndRegisterIncheonDatapackSources({
    repositoryRoot: root,
    inventoryBytes,
    governanceBytes,
    freshnessBytes,
    ledgerBytes: Buffer.from(`${JSON.stringify(baseLedger, null, 2)}\n`),
    env: TEST_HOME_MINIO_ENV,
    client: mockClient,
    now,
    writeFiles: false,
  });

  assert.equal(result.addedRows.length, 3);
  assert.equal(storedObjects.size, 3);
  for (const row of result.addedRows) {
    assert.equal(row.snapshotStatus, "LOCKED");
    assert.match(row.rawObjectUri, /^oci:\/\/axvym6vk8g7i\/easysubway-datapacks\/source-raw\/incheon-/u);
  }

  // 이미 등록된 스냅샷 재등록 거부
  await assert.rejects(
    publishAndRegisterIncheonDatapackSources({
      repositoryRoot: root,
      inventoryBytes: result.inventoryBytes,
      governanceBytes: result.governanceBytes,
      freshnessBytes,
      ledgerBytes: result.ledgerBytes,
      env: TEST_HOME_MINIO_ENV,
      client: mockClient,
      now,
      writeFiles: false,
    }),
    /Incheon source snapshot is already registered/u,
  );

  // 라이선스 약관 위변조 거부
  const tamperedInventory = JSON.parse(inventoryBytes);
  tamperedInventory.sources.find(({ id }) => id === "incheon-transit-station-info").license.type = "UNKNOWN";
  assert.throws(
    () => buildIncheonInventoryAndGovernance({
      inventoryBytes: Buffer.from(JSON.stringify(tamperedInventory)),
      governanceBytes,
      freshnessPolicy: JSON.parse(freshnessBytes),
      now,
    }),
    /Incheon source license is invalid/u,
  );

  // 미래 관측 시각 거부
  await assert.rejects(
    prepareIncheonDatapackSourceRegistration({
      repositoryRoot: root,
      inventoryBytes,
      governanceBytes,
      freshnessBytes,
      ledgerBytes: Buffer.from(`${JSON.stringify(baseLedger, null, 2)}\n`),
      now: new Date(minCapturedMillis - 86_400_000),
    }),
    /Incheon source snapshot freshness is not current/u,
  );
});

async function registeredIncheonFixture() {
  const [inventoryBytes, governanceBytes, freshnessBytes, ledgerBytes] = await Promise.all([
    readFile(path.join(root, "tools/datapack/source-inventory.json")),
    readFile(path.join(root, "tools/datapack/source-governance-policy.json")),
    readFile(path.join(root, "release/product-gates/datapack-freshness-sla.json")),
    readFile(path.join(root, "tools/datapack/release/source-snapshots.json")),
  ]);
  const parsedInventory = JSON.parse(inventoryBytes);
  const maxCapturedMillis = Math.max(...INCHEON_DATAPACK_SOURCE_SPECS.map((spec) => (
    Date.parse(parsedInventory.sources.find(({ id }) => id === spec.sourceId)[spec.admissionKind].capturedAt)
  )));
  const baseLedger = JSON.parse(ledgerBytes).filter((row) => !INCHEON_DATAPACK_SOURCE_IDS.includes(row.sourceId));
  const storedObjects = new Map();
  const puts = [];
  const reads = [];
  const client = {
    async putObjectIfAbsent(objectKey, bytes) {
      puts.push(objectKey);
      if (storedObjects.has(objectKey)) return false;
      storedObjects.set(objectKey, Buffer.from(bytes));
      return true;
    },
    async readObject(objectKey) {
      reads.push(objectKey);
      const body = storedObjects.get(objectKey);
      return body ? { exists: true, body: Buffer.from(body) } : { exists: false };
    },
  };
  const env = TEST_HOME_MINIO_ENV;
  const now = new Date(maxCapturedMillis + 3_600_000);
  const registered = await publishAndRegisterIncheonDatapackSources({
    repositoryRoot: root,
    inventoryBytes,
    governanceBytes,
    freshnessBytes,
    ledgerBytes: Buffer.from(`${JSON.stringify(baseLedger, null, 2)}\n`),
    env,
    client,
    now,
    writeFiles: false,
  });
  return { freshnessBytes, storedObjects, puts, reads, client, env, now, registered };
}

async function callSkipRegisteredHeads(fixture, repositoryRoot = root) {
  return publishAndRegisterIncheonDatapackSources({
    repositoryRoot,
    inventoryBytes: fixture.registered.inventoryBytes,
    governanceBytes: fixture.registered.governanceBytes,
    freshnessBytes: fixture.freshnessBytes,
    ledgerBytes: fixture.registered.ledgerBytes,
    env: fixture.env,
    client: fixture.client,
    now: fixture.now,
    writeFiles: false,
    skipRegisteredHeads: true,
    forbidPolicyChange: true,
  });
}

test("등록된 head snapshot의 해시·크기가 원장과 다르면 재발행하고 원장 행을 갱신한다", async (t) => {
  const fixture = await registeredIncheonFixture();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "incheon-source-head-"));
  t.after(() => rm(tempRoot, { recursive: true, force: true }));
  const inventory = JSON.parse(fixture.registered.inventoryBytes);
  const snapshots = INCHEON_DATAPACK_SOURCE_SPECS.map((spec) => {
    const source = inventory.sources.find(({ id }) => id === spec.sourceId);
    const evidence = source[spec.admissionKind];
    return { sourceId: spec.sourceId, snapshotId: evidence.snapshotId, relativePath: evidence.snapshotPath };
  });
  for (const { relativePath } of snapshots) {
    const destination = path.join(tempRoot, relativePath);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(root, relativePath), destination);
  }
  const changed = snapshots.find(({ sourceId }) => sourceId === "incheon-transit-station-info");
  const changedPath = path.join(tempRoot, changed.relativePath);
  const changedBytes = Buffer.concat([await readFile(changedPath), Buffer.from("\n")]);
  await writeFile(changedPath, changedBytes);
  const changedSha256 = sha256(changedBytes);
  const beforePuts = fixture.puts.length;

  const result = await callSkipRegisteredHeads(fixture, tempRoot);

  assert.equal(result.addedRows.length, 0);
  assert.equal(result.repairedRows.length, 1);
  assert.equal(result.repairedRows[0].sourceId, changed.sourceId);
  assert.equal(result.repairedRows[0].snapshotId, changed.snapshotId);
  assert.equal(result.repairedRows[0].rawObjectSha256, changedSha256);
  assert.equal(result.repairedRows[0].byteSize, changedBytes.length);
  assert.match(result.repairedRows[0].rawObjectUri, new RegExp(changedSha256, "u"));
  assert.equal(fixture.puts.length - beforePuts, 1);
  assert.deepEqual(
    fixture.storedObjects.get(result.repairedRows[0].rawObjectUri.replace("oci://axvym6vk8g7i/easysubway-datapacks/", "")),
    changedBytes,
  );
  const changedHead = terminalHead(changed.sourceId, result.ledger);
  assert.equal(changedHead.rawObjectSha256, changedSha256);
  assert.equal(changedHead.byteSize, changedBytes.length);
  assert.equal(changedHead.rawObjectUri, result.repairedRows[0].rawObjectUri);
  for (const spec of INCHEON_DATAPACK_SOURCE_SPECS.filter(({ sourceId }) => sourceId !== changed.sourceId)) {
    assert.deepEqual(
      terminalHead(spec.sourceId, result.ledger),
      terminalHead(spec.sourceId, fixture.registered.ledger),
    );
  }
});

test("등록된 head 원문 객체가 없으면 재발행·검증하고 원장을 바꾸지 않는다", async () => {
  const fixture = await registeredIncheonFixture();
  const sourceId = "incheon-line1-train-timetable";
  const head = terminalHead(sourceId, fixture.registered.ledger);
  const objectKey = head.rawObjectUri.replace("oci://axvym6vk8g7i/easysubway-datapacks/", "");
  const expectedBytes = fixture.storedObjects.get(objectKey);
  assert.ok(expectedBytes);
  fixture.storedObjects.delete(objectKey);
  const beforePuts = fixture.puts.length;

  const result = await callSkipRegisteredHeads(fixture);

  assert.equal(result.addedRows.length, 0);
  assert.equal(result.repairedRows.length, 1);
  assert.equal(result.repairedRows[0].snapshotId, head.snapshotId);
  assert.ok(result.ledgerBytes.equals(fixture.registered.ledgerBytes));
  assert.equal(fixture.puts.length - beforePuts, 1);
  assert.deepEqual(fixture.storedObjects.get(objectKey), expectedBytes);
});

test("등록된 head snapshot의 해시·크기와 원문 객체가 일치하면 재발행 없이 건너뛴다", async () => {
  const fixture = await registeredIncheonFixture();
  const beforePuts = fixture.puts.length;
  const beforeReads = fixture.reads.length;

  const result = await callSkipRegisteredHeads(fixture);

  assert.equal(result.addedRows.length, 0);
  assert.equal(result.repairedRows.length, 0);
  assert.ok(result.ledgerBytes.equals(fixture.registered.ledgerBytes));
  assert.ok(result.inventoryBytes.equals(fixture.registered.inventoryBytes));
  assert.equal(fixture.puts.length, beforePuts);
  assert.equal(fixture.reads.length - beforeReads, 3);
});
