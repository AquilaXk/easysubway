import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { gunzipSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "../..");
const contractPath = path.join(root, "tools/realtime/seoul-topis-provider-contract.json");

test("서울 TOPIS backend 계약은 capability·secret·quota 경계를 고정한다", async () => {
  const contract = await readJson(contractPath);
  assert.equal(contract.schemaVersion, 1);
  assert.equal(contract.providerId, "seoul-topis");
  assert.equal(contract.secretBoundary.serviceKeyHandling, "backend_env_only");
  assert.equal(contract.secretBoundary.mobileBundleAllowed, false);
  assert.equal(contract.transport.mobileDirectCallAllowed, false);
  assert.equal(contract.gatewayPolicy.requestCoalescing, true);
  assert.ok(contract.gatewayPolicy.cacheTtlSeconds > 0);
  assertNoStaleServingDeclaration(contract.gatewayPolicy, contract.fallbackCodes);
  assert.deepEqual(
    contract.capabilities.map(({ id }) => id).sort(),
    ["ARRIVALS", "TRAIN_POSITIONS"],
  );
  assert.deepEqual(contract.quotaPolicy, {
    providerDefaultDailyLimit: 1000,
    galleryReviewStatus: "PENDING_CAPACITY_ENHANCEMENT_NOT_REQUIRED_FOR_GUARDED_USE",
    productionUseAllowed: true,
  });
});

test("서울 TOPIS production evidence는 fixture hash와 runtime fallback을 고정한다", async () => {
  const evidence = await readJson(path.join(root, "tools/realtime/seoul-topis-production-evidence.json"));
  assert.equal(evidence.status, "PASS");
  assert.equal(evidence.runtime.requestCoalescing, true);
  assertNoStaleServingDeclaration(evidence.runtime, []);
  assert.equal(evidence.fallback.outOfProviderScopeEtaSource, "PLANNED");
  assert.equal(evidence.releaseClaim.commercialRealtimeRouteClaimAllowed, false);

  const expected = new Map([
    ["tools/realtime/fixtures/seoul-topis-arrivals.sample.json", "faf66484f765de250a3a64958aeaa7012a1f204d0c144128d399ba2b47afe2e7"],
    ["tools/realtime/fixtures/seoul-topis-train-positions.sample.json", "e69692b28c41a501c3b9883b7b36b66e157c0da5c98508502c96e44b3b9110bf"],
  ]);
  for (const sample of evidence.liveSamples) {
    assert.equal(sample.sha256, expected.get(sample.path));
    assert.equal(await sha256File(path.join(root, sample.path)), sample.sha256);
    expected.delete(sample.path);
  }
  assert.equal(expected.size, 0);
});

test("서울 TOPIS sanitized fixtures는 DTO 필수 필드와 credential 경계를 보존한다", async () => {
  const contract = await readJson(contractPath);
  const fixtures = [
    ["ARRIVALS", "seoul-topis-arrivals.sample.json", "realtimeArrivalList"],
    ["TRAIN_POSITIONS", "seoul-topis-train-positions.sample.json", "realtimePositionList"],
  ];
  for (const [capabilityId, fileName, fieldName] of fixtures) {
    const fixture = await readJson(path.join(root, "tools/realtime/fixtures", fileName));
    const items = fixture.payload[fieldName];
    assert.ok(Array.isArray(items) && items.length > 0);
    for (const field of capabilityById(contract, capabilityId).responseDto.requiredItemFields) {
      assert.equal(typeof items[0][field], "string");
      assert.notEqual(items[0][field].trim(), "");
    }
    const serialized = JSON.stringify(fixture);
    assert.doesNotMatch(serialized, /serviceKey=(?!\[서비스키값\])[^&\s"]+/i);
    assert.doesNotMatch(serialized, /swopenapi\.seoul\.go\.kr\/api\/subway\/(?!\[서비스키값\]\/)(?!\{serviceKey\}\/)[^/\s"]+\/json\//i);
  }
});

test("백엔드 TOPIS 매핑 시드는 번들 모바일 데이터팩 station_lines 식별자와 정합한다", async () => {
  const seedRaw = gunzipSync(
    Buffer.from(
      await readFile(
        path.join(root, "backend/src/main/resources/realtime/seoul-topis-mappings.tsv.gz.b64"),
        "ascii",
      ),
      "base64",
    ),
  ).toString("utf8");
  const lines = seedRaw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const seededLineIds = new Set();
  const seededPairs = new Set();
  for (const row of lines) {
    const fields = row.split("\t");
    if (fields.length === 5) {
      seededLineIds.add(fields[1]);
    } else if (fields.length === 7) {
      seededPairs.add(`${fields[2]}\u0000${fields[3]}`);
    } else {
      assert.fail(`unexpected seed column count: ${fields.length}`);
    }
  }
  assert.ok(seededLineIds.size > 0, "seeded lines must not be empty");
  assert.ok(seededPairs.size > 0, "seeded station-line pairs must not be empty");

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "easysubway-topis-seed-"));
  const sqlitePath = path.join(tempDir, "nationwide.sqlite");
  try {
    const gz = await readFile(path.join(root, "apps/mobile/assets/datapacks/nationwide.sqlite.gz"));
    await writeFile(sqlitePath, gunzipSync(gz));
    const db = new DatabaseSync(sqlitePath, { readOnly: true });
    try {
      const datapackPairs = new Set(
        db
          .prepare("SELECT station_id, line_id FROM station_lines")
          .all()
          .map((row) => `${row.station_id}\u0000${row.line_id}`),
      );
      const orphanSeedPairs = [...seededPairs].filter((pair) => !datapackPairs.has(pair));
      assert.deepEqual(
        orphanSeedPairs,
        [],
        `seed pairs missing from mobile datapack station_lines: ${orphanSeedPairs.slice(0, 10).join(", ")}`,
      );

      // TOPIS 지원 시드 노선에서 비지원 예외(경의중앙선 도라산역) 외에는 누락이 없어야 한다.
      const allowedUnsupported = new Set(["station-4c48e8115728\u0000line-6e39be0cb6e2"]);
      const unmappedSeededLineStations = db
        .prepare("SELECT station_id, line_id FROM station_lines")
        .all()
        .filter((row) => seededLineIds.has(row.line_id))
        .map((row) => `${row.station_id}\u0000${row.line_id}`)
        .filter((pair) => !seededPairs.has(pair) && !allowedUnsupported.has(pair));
      assert.deepEqual(
        unmappedSeededLineStations,
        [],
        `datapack stations on TOPIS-seeded lines missing from seed: ${unmappedSeededLineStations.slice(0, 10).join(", ")}`,
      );
    } finally {
      db.close();
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function sha256File(filePath) {
  return createHash("sha256").update(await readFile(filePath)).digest("hex");
}

function capabilityById(contract, capabilityId) {
  const capability = contract.capabilities.find(({ id }) => id === capabilityId);
  assert.ok(capability, `missing capability: ${capabilityId}`);
  return capability;
}

function assertNoStaleServingDeclaration(gatewayPolicy, fallbackCodes) {
  assert.equal("staleCacheTtlSeconds" in gatewayPolicy, false);
  assert.equal("serveStaleOn" in gatewayPolicy, false);
  assert.equal(fallbackCodes.includes("STALE_CACHE"), false);
}
