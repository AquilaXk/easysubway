import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac, createSign, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import {
  canonicalJson,
  validateManifest,
  verifyRsaSha256Signature,
  withoutSignature,
} from "./lib/manifest-validation.mjs";
import { verifyReferencedPacks } from "./lib/object-storage-publish.mjs";
import { canonicalQueryString, parseListObjectsV2Xml } from "./publish-object-storage.mjs";
import { resolveRollbackStorage } from "./rollback-manifest.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "../..");
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });

test("known-good pack 검증 후 immutable rescue를 쓰고 current를 마지막에 교체한다", async () => {
  await withFixture(async ({ directory, storage, current, knownGood, packBytes }) => {
    const result = await runRollback(directory, storage.baseUrl);
    const report = JSON.parse(result.stdout);
    const rescueKey = `catalog/releases/${report.rescue.releaseSequence}.json`;
    assert.ok(report.rescue.releaseSequence > current.releaseSequence);
    assert.equal(report.knownGood.releaseSequence, knownGood.releaseSequence);
    assert.equal(report.manifestLastStatus, "PASS");
    assert.equal(report.productionExecuted, false);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, storage.objects.get(rescueKey).body);

    const packGet = storage.log.indexOf("GET catalog/capital-v1.sqlite.gz");
    const immutablePut = storage.log.indexOf(`PUT ${rescueKey}`);
    const currentPut = storage.log.indexOf("PUT catalog/current.json");
    assert.ok(packGet >= 0 && packGet < immutablePut);
    assert.ok(immutablePut < currentPut);
    assert.equal(sha256(packBytes), knownGood.packs[0].sha256);

    const evidence = JSON.parse(await readFile(path.join(directory, "rollback-evidence.json"), "utf8"));
    const rescueManifest = await readFile(path.join(directory, "rollback-manifest.json"));
    assert.equal(evidence.rescue.manifestSha256, report.rescue.manifestSha256);
    assert.equal(sha256(rescueManifest), report.rescue.manifestSha256);
    assert.equal(evidence.manifestLastStatus, "PASS");
  });
});

test("rollout current pointer는 failed immutable 승인 해시로 rollback한다", async () => {
  await withFixture(async ({ directory, storage, current }) => {
    current.rollout = { percentage: 10, seed: "a".repeat(32) };
    resignManifest(current);
    const rolloutBytes = bytes(current);
    storage.objects.set("catalog/current.json", { body: rolloutBytes });

    const report = JSON.parse((await runRollback(directory, storage.baseUrl)).stdout);

    assert.equal(report.from.manifestSha256, sha256(storage.originalFailedBytes));
    assert.notEqual(report.from.manifestSha256, sha256(rolloutBytes));
    assert.equal(storage.currentIfMatch, sha256(rolloutBytes));
  });
});

test("동일 승인 입력 재실행은 immutable/current PUT 없이 멱등 성공한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    const first = JSON.parse((await runRollback(directory, storage.baseUrl)).stdout);
    const putCount = storage.log.filter((entry) => entry.startsWith("PUT ")).length;
    const second = JSON.parse((await runRollback(directory, storage.baseUrl)).stdout);
    assert.equal(second.idempotentReplay, true);
    assert.deepEqual(second.rescue, first.rescue);
    assert.deepEqual(second.from, first.from);
    assert.equal(storage.log.filter((entry) => entry.startsWith("PUT ")).length, putCount);
  });
});

test("멱등 재실행도 승인된 failed identity가 바뀌면 거부한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    await runRollback(directory, storage.baseUrl);
    const approvalPath = path.join(directory, "approval.json");
    const approval = JSON.parse(await readFile(approvalPath, "utf8"));
    approval.failedManifestSha256 = "0".repeat(64);
    await writeFile(approvalPath, `${JSON.stringify(approval)}\n`);
    await assert.rejects(runRollback(directory, storage.baseUrl), /approval failed manifest identity mismatch/);
  });
});

test("만료된 동일 rescue 재실행은 성공 evidence를 만들지 않는다", async () => {
  await withFixture(async ({ directory, storage }) => {
    const first = JSON.parse((await runRollback(directory, storage.baseUrl)).stdout);
    const rescueKey = `catalog/releases/${first.rescue.releaseSequence}.json`;
    const expired = JSON.parse(storage.objects.get(rescueKey).body);
    expired.publishedAt = "2019-01-01T00:00:00.000Z";
    expired.expiresAt = "2020-01-01T00:00:00.000Z";
    resignManifest(expired);
    const expiredBytes = bytes(expired);
    storage.objects.set(rescueKey, { body: expiredBytes });
    storage.objects.set("catalog/current.json", { body: expiredBytes });

    await assert.rejects(runRollback(directory, storage.baseUrl), /idempotent rescue expired/);
  });
});

test("dry-run은 모든 검증과 report 생성을 수행하되 object를 쓰지 않는다", async () => {
  await withFixture(async ({ directory, storage, currentBytes }) => {
    const report = JSON.parse((await runRollback(directory, storage.baseUrl, ["--dry-run"])).stdout);
    assert.equal(report.dryRun, true);
    assert.equal(report.manifestLastStatus, "NOT_EXECUTED");
    assert.equal(report.executionEnvironment, "DRY_RUN");
    assert.equal(storage.log.some((entry) => entry.startsWith("PUT ")), false);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);
  });
});

test("fixture rescue wrapper는 production private key 없이 sha256 manifest를 게시한다", async () => {
  await withFixture(async ({ directory, storage, current, knownGood }) => {
    signFixtureManifest(current);
    signFixtureManifest(knownGood);
    const currentBytes = bytes(current);
    const knownGoodBytes = bytes(knownGood);
    storage.objects.set("catalog/current.json", { body: currentBytes });
    storage.objects.set("catalog/releases/115.json", { body: currentBytes });
    storage.objects.set("catalog/releases/114.json", { body: knownGoodBytes });
    const approvalPath = path.join(directory, "approval.json");
    const approval = JSON.parse(await readFile(approvalPath, "utf8"));
    approval.failedManifestSha256 = sha256(currentBytes);
    approval.knownGoodManifestSha256 = sha256(knownGoodBytes);
    await writeFile(approvalPath, `${JSON.stringify(approval)}\n`);

    const report = JSON.parse((await runRollback(directory, storage.baseUrl, [], false)).stdout);
    const rescue = JSON.parse(storage.objects.get(`catalog/releases/${report.rescue.releaseSequence}.json`).body);
    assert.equal(rescue.signature.algorithm, "sha256-manifest-v2");
  });
});

test("rescue sequence는 caller 파일이 아니라 원격 immutable catalog 최대값 다음으로 계산한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    storage.objects.set("catalog/releases/120.json", { body: bytes(manifest(120, storage.pack)) });
    const report = JSON.parse((await runRollback(directory, storage.baseUrl)).stdout);
    assert.equal(report.rescue.releaseSequence, 121);
    assert.ok(storage.log.some((entry) => entry.startsWith("GET ?prefix=catalog%2Freleases%2F")));
    assert.ok(storage.log.includes("GET catalog/releases/120.json"));
  });
});

test("known-good immutable key와 manifest releaseSequence가 다르면 거부한다", async () => {
  await withFixture(async (fixture) => {
    fixture.knownGood.releaseSequence = 113;
    resignManifest(fixture.knownGood);
    fixture.storage.objects.set("catalog/releases/114.json", { body: bytes(fixture.knownGood) });
    await bindApprovalToKnownGood(fixture);
    await assert.rejects(
      runRollback(fixture.directory, fixture.storage.baseUrl),
      /known-good releaseSequence mismatch/,
    );
  });
});

test("승인된 rollback event의 channel과 manifest identity가 실제 대상과 다르면 거부한다", async (t) => {
  for (const [name, mutate, expected] of [
    ["channel", (approval) => { approval.targetChannel = "production"; }, /approval targetChannel mismatch/],
    ["failed hash", (approval) => { approval.failedManifestSha256 = "0".repeat(64); }, /approval failed manifest identity mismatch/],
    ["known-good hash", (approval) => { approval.knownGoodManifestSha256 = "0".repeat(64); }, /approval known-good manifest identity mismatch/],
  ]) {
    await t.test(name, async () => {
      await withFixture(async ({ directory, storage }) => {
        const approvalPath = path.join(directory, "approval.json");
        const approval = JSON.parse(await readFile(approvalPath, "utf8"));
        mutate(approval);
        await writeFile(approvalPath, `${JSON.stringify(approval)}\n`);
        await assert.rejects(runRollback(directory, storage.baseUrl), expected);
      });
    });
  }
});

test("immutable rescue key에 다른 bytes가 있으면 current PUT 전에 거부한다", async () => {
  await withFixture(async ({ directory, storage, currentBytes }) => {
    storage.afterCatalogList = () => {
      storage.objects.set("catalog/releases/116.json", { body: Buffer.from("collision") });
    };
    await assert.rejects(runRollback(directory, storage.baseUrl), /immutable collision/);
    assert.equal(storage.log.includes("PUT catalog/current.json"), false);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);
  });
});

test("immutable 게시 뒤 current identity가 경합하면 기존 새 current를 보존한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    const concurrent = manifest(120, storage.pack);
    const concurrentBytes = bytes(concurrent);
    storage.afterImmutablePut = () => storage.objects.set("catalog/current.json", { body: concurrentBytes });
    await assert.rejects(runRollback(directory, storage.baseUrl), /current manifest changed during rescue/);
    assert.equal(storage.log.includes("PUT catalog/current.json"), false);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, concurrentBytes);
  });
});

test("current GET 뒤 동시 게시가 발생하면 조건부 PUT이 최신 current를 보존한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    const concurrent = manifest(120, storage.pack);
    const concurrentBytes = bytes(concurrent);
    storage.afterImmutablePut = () => {
      storage.afterCurrentGet = () => storage.objects.set("catalog/current.json", { body: concurrentBytes });
    };

    await assert.rejects(runRollback(directory, storage.baseUrl), /precondition failed/);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, concurrentBytes);
  });
});

test("immutable 또는 current PUT 실패에서 이전 current를 보존한다", async (t) => {
  for (const failedKey of ["catalog/releases/116.json", "catalog/current.json"]) {
    await t.test(failedKey, async () => {
      await withFixture(async ({ directory, storage, currentBytes }) => {
        storage.failPutKey = failedKey;
        await assert.rejects(runRollback(directory, storage.baseUrl), /PUT failed/);
        assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);
      });
    });
  }
});

test("pack hash, RSA signature, SQLite quick/FK/schema/minimum row 오류를 current PUT 전에 거부한다", async (t) => {
  const cases = [
    ["compressed hash", ({ storage, packBytes }) => {
      storage.objects.set("catalog/capital-v1.sqlite.gz", { body: Buffer.alloc(packBytes.length, 0x61) });
    }, /sha256 mismatch/],
    ["pack signature", ({ knownGood, storage }) => {
      knownGood.packs[0].signature.value = "AAAA";
      resignManifest(knownGood);
      storage.objects.set("catalog/releases/114.json", { body: bytes(knownGood) });
    }, /pack signature mismatch/],
    ["sqlite schema", async ({ directory, knownGood, storage }) => {
      const { compressedBytes, sqliteBytes } = await invalidSqlitePack(directory);
      const pack = knownGood.packs[0];
      pack.sha256 = sha256(compressedBytes);
      pack.sqliteSha256 = sha256(sqliteBytes);
      pack.sizeBytes = compressedBytes.length;
      signPack(pack);
      resignManifest(knownGood);
      storage.objects.set("catalog/releases/114.json", { body: bytes(knownGood) });
      storage.objects.set("catalog/capital-v1.sqlite.gz", { body: compressedBytes });
    }, /missing required table/],
  ];
  for (const [name, mutate, expected] of cases) {
    await t.test(name, async () => {
      await withFixture(async (fixture) => {
        await mutate(fixture);
        await bindApprovalToKnownGood(fixture);
        await assert.rejects(runRollback(fixture.directory, fixture.storage.baseUrl), expected);
        assert.equal(fixture.storage.log.includes("PUT catalog/current.json"), false);
      });
    });
  }
});

async function bindApprovalToKnownGood({ directory, knownGood }) {
  const approvalPath = path.join(directory, "approval.json");
  const approval = JSON.parse(await readFile(approvalPath, "utf8"));
  approval.knownGoodManifestSha256 = sha256(bytes(knownGood));
  await writeFile(approvalPath, `${JSON.stringify(approval)}\n`);
}

async function withFixture(callback) {
  const directory = await mkdtemp(path.join(tmpdir(), "rollback-rescue-test-"));
  const { pack, packBytes } = await createPack(directory);
  const current = manifest(115, pack);
  const knownGood = manifest(114, pack);
  const currentBytes = bytes(current);
  const storage = await startStorage([
    ["catalog/current.json", { body: currentBytes }],
    ["catalog/releases/114.json", { body: bytes(knownGood) }],
    ["catalog/releases/115.json", { body: currentBytes }],
    ["catalog/capital-v1.sqlite.gz", { body: packBytes }],
  ]);
  storage.pack = pack;
  storage.originalFailedBytes = currentBytes;
  await writeFile(path.join(directory, "approval.json"), `${JSON.stringify({
    schemaVersion: 1,
    artifactKind: "datapack-rollback-approval",
    rollbackApprovalEventId: "release-channel-event-1",
    targetChannel: "staging",
    failedManifestSha256: sha256(currentBytes),
    knownGoodManifestSha256: sha256(bytes(knownGood)),
    approvedBy: "release-approver",
    approvedByRole: "admin.datapack.rollback",
    approvedAt: "2026-07-15T00:30:00.000Z",
    reasonCode: "ADMIN_APPROVED_ROLLBACK",
  })}\n`);
  try {
    await callback({ directory, storage, current, knownGood, currentBytes, packBytes });
  } finally {
    await new Promise((resolve) => storage.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

async function runRollback(directory, baseUrl, extraArgs = [], includePrivateKey = true) {
  const publishedAt = new Date();
  const expiresAt = new Date(publishedAt.getTime() + 86_400_000);
  return execFileAsync("node", [
    path.join(repoRoot, "tools/datapack/rollback-manifest.mjs"),
    "--target-sequence", "114",
    "--failed-sequence", "115",
    "--channel", "staging",
    "--base-url", baseUrl,
    "--approval", path.join(directory, "approval.json"),
    "--published-at", publishedAt.toISOString(),
    "--expires-at", expiresAt.toISOString(),
    "--manifest-output", path.join(directory, "rollback-manifest.json"),
    "--evidence-output", path.join(directory, "rollback-evidence.json"),
    ...extraArgs,
  ], {
    env: {
      ...process.env,
      EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM: publicKeyPem,
      ...(includePrivateKey ? { EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM: privateKeyPem } : {}),
    },
  });
}

async function startStorage(seed) {
  const objects = new Map(seed);
  const log = [];
  const state = {
    objects, log, failPutKey: null, afterCatalogList: null, afterImmutablePut: null, afterCurrentGet: null,
    currentIfMatch: null,
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://fixture.local");
    const key = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (request.method === "GET" && key === "") {
      log.push(`GET ${url.search}`);
      const prefix = url.searchParams.get("prefix");
      if (prefix !== "catalog/releases/") {
        response.statusCode = 400;
        response.end("invalid prefix");
        return;
      }
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({
        objects: [...objects.keys()].filter((name) => name.startsWith(prefix)).map((name) => ({ name })),
      }));
      const afterCatalogList = state.afterCatalogList;
      state.afterCatalogList = null;
      afterCatalogList?.();
      return;
    }
    log.push(`${request.method} ${key}`);
    if (request.method === "PUT") {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        if (state.failPutKey === key) {
          response.statusCode = 500;
          response.end("injected failure");
          return;
        }
        const current = objects.get(key);
        const expectedEtag = current ? `"${sha256(current.body)}"` : null;
        const condition = request.headers["if-match"] ?? request.headers["if-none-match"];
        if (key === "catalog/current.json") state.currentIfMatch = condition?.replaceAll('"', "") ?? null;
        if (
          key === "catalog/current.json"
          && condition !== (expectedEtag ?? "*")
        ) {
          response.statusCode = 412;
          response.end("precondition failed");
          return;
        }
        objects.set(key, { body: Buffer.concat(chunks) });
        if (key.startsWith("catalog/releases/")) state.afterImmutablePut?.();
        response.statusCode = 200;
        response.end();
      });
      return;
    }
    const object = objects.get(key);
    if (!object) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.statusCode = 200;
    response.setHeader("etag", `"${sha256(object.body)}"`);
    response.end(object.body);
    if (key === "catalog/current.json") {
      const afterCurrentGet = state.afterCurrentGet;
      state.afterCurrentGet = null;
      afterCurrentGet?.();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(state, { server, baseUrl: `http://127.0.0.1:${server.address().port}` });
  return state;
}

async function createPack(directory) {
  const sqlitePath = path.join(directory, "capital.sqlite");
  const database = new DatabaseSync(sqlitePath);
  database.exec(`
    PRAGMA user_version = 1;
    PRAGMA foreign_keys = ON;
    CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO catalog_metadata VALUES ('schemaVersion', '1');
    CREATE TABLE stations (id TEXT PRIMARY KEY);
    CREATE TABLE station_lines (id TEXT PRIMARY KEY);
    CREATE TABLE network_edges (id TEXT PRIMARY KEY);
    CREATE TABLE facilities (id TEXT PRIMARY KEY);
    CREATE TABLE station_facility_evidence (id TEXT PRIMARY KEY);
    INSERT INTO stations VALUES ('s');
    INSERT INTO station_lines VALUES ('sl');
    INSERT INTO network_edges VALUES ('e');
    INSERT INTO facilities VALUES ('f');
    INSERT INTO station_facility_evidence VALUES ('fe');
  `);
  database.close();
  const sqliteBytes = await readFile(sqlitePath);
  const packBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  const pack = {
    id: "capital",
    version: "1",
    artifactKind: "production",
    url: "https://cdn.example.com/catalog/capital-v1.sqlite.gz",
    sha256: sha256(packBytes),
    sqliteSha256: sha256(sqliteBytes),
    sizeBytes: packBytes.length,
    schemaVersion: "1",
    sourceInventory: [{
      id: "source", owner: "owner", url: "https://data.example.com/source",
      license: "CC-BY-4.0", licenseStatus: "redistributable", redistributionAllowed: true,
      updateFrequency: "daily", updatedAt: "2026-07-14T00:00:00.000Z", fields: ["stations"],
      coverageScope: { regionIds: ["seoul"], operatorIds: ["metro"], sourceDomains: ["stations"] },
    }],
    regionalQualityMetrics: {
      stationCount: 1, facilityCoverageRatio: 1, requiredFacilityEvidenceCoverageRatio: 1,
      strictRouteEligibleFacilityRatio: 1, operationalKnownRatio: 1, freshnessValidRatio: 1,
      fieldVerifiedPathwayRatio: 1, edgeCount: 1, unknownAccessibilityRatio: 0,
      unknownEdgeRatioByProfile: { wheelchair: 0, stroller: 0, lowMobility: 0 },
    },
    representativeRouteRegressions: [],
    requiredTables: ["stations", "station_lines", "network_edges", "facilities", "station_facility_evidence"],
    minimumTableRows: { stations: 1, station_lines: 1, network_edges: 1, facilities: 1, station_facility_evidence: 1 },
  };
  signPack(pack);
  return { pack, packBytes };
}

async function invalidSqlitePack(directory) {
  const sqlitePath = path.join(directory, "invalid.sqlite");
  const database = new DatabaseSync(sqlitePath);
  database.exec(`
    PRAGMA user_version = 1;
    CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO catalog_metadata VALUES ('schemaVersion', '1');
    CREATE TABLE wrong (id TEXT PRIMARY KEY);
    INSERT INTO wrong VALUES ('x');
  `);
  database.close();
  const sqliteBytes = await readFile(sqlitePath);
  return { sqliteBytes, compressedBytes: gzipSync(sqliteBytes, { level: 9, mtime: 0 }) };
}

function signPack(pack) {
  const fixturePayload = `${pack.id}:${pack.version}:${pack.sha256}:${pack.sqliteSha256}:${pack.sizeBytes}`;
  pack.signature = {
    algorithm: "rsa-sha256-pack-manifest-v2",
    value: sign(`${fixturePayload}:${new URL(pack.url)}`),
  };
  pack.representativeRouteRegressionSignature = {
    algorithm: "rsa-sha256-route-regression-v1",
    value: sign(`${fixturePayload}:[]:${new URL(pack.url)}`),
  };
}

function manifest(releaseSequence, pack) {
  const value = {
    manifestVersion: 2,
    channel: "staging",
    releaseSequence,
    publishedAt: "2026-07-14T00:00:00.000Z",
    expiresAt: "2026-07-20T00:00:00.000Z",
    keyId: "production-v1",
    ttlSeconds: 3600,
    packs: [structuredClone(pack)],
  };
  resignManifest(value);
  return value;
}

function resignManifest(value) {
  value.signature = {
    algorithm: "rsa-sha256-manifest-v2",
    value: sign(canonicalJson(withoutSignature(value))),
  };
}

function signFixtureManifest(value) {
  const pack = value.packs[0];
  pack.artifactKind = "fixture";
  pack.url = "catalog/capital-v1.sqlite.gz";
  const payload = `${pack.id}:${pack.version}:${pack.sha256}:${pack.sqliteSha256}:${pack.sizeBytes}`;
  pack.signature = { algorithm: "sha256-pack-manifest-v2", value: sha256(payload) };
  pack.representativeRouteRegressionSignature = {
    algorithm: "sha256-route-regression-v1",
    value: sha256(`${payload}:${JSON.stringify(pack.representativeRouteRegressions)}`),
  };
  value.keyId = "fixture-key";
  value.signature = {
    algorithm: "sha256-manifest-v2",
    value: sha256(canonicalJson(withoutSignature(value))),
  };
}

function sign(value) {
  return createSign("RSA-SHA256").update(value).sign(privateKeyPem).toString("base64url");
}

function bytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

// ─── S3 SigV4 / Home MinIO ListObjectsV2 · 페이지네이션 · 오류 · 안전장치 · 런북 계약 테스트 ───

const S3_TEST_BUCKET = "easysubway-datapacks";
const S3_TEST_REGION = "us-east-1";
const S3_TEST_ACCESS_KEY = "test-home-minio-access";
const S3_TEST_SECRET_KEY = "test-home-minio-secret";

function verifySigV4Authorization(req, bodyBuffer, url) {
  const auth = req.headers.authorization;
  if (typeof auth !== "string" || !auth.startsWith("AWS4-HMAC-SHA256 ")) {
    return { ok: false, reason: "missing AWS4-HMAC-SHA256 Authorization header" };
  }
  const match = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/(\d{8})\/([^/]+)\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([a-f0-9]{64})$/u.exec(auth);
  if (!match) return { ok: false, reason: "malformed Authorization header" };
  const [, accessKey, dateStamp, region, signedHeaderList, providedSignature] = match;
  if (accessKey !== S3_TEST_ACCESS_KEY || region !== S3_TEST_REGION) {
    return { ok: false, reason: "credential or region mismatch" };
  }
  const amzDate = req.headers["x-amz-date"];
  const payloadHash = req.headers["x-amz-content-sha256"];
  if (!amzDate || !payloadHash) return { ok: false, reason: "missing x-amz-date or x-amz-content-sha256" };
  const expectedPayloadHash = req.method === "HEAD" ? sha256(Buffer.alloc(0)) : sha256(bodyBuffer);
  if (payloadHash !== expectedPayloadHash) return { ok: false, reason: "payload hash mismatch" };

  const headerNames = signedHeaderList.split(";");
  const canonicalHeaders = `${headerNames.map((name) => `${name}:${String(req.headers[name] ?? "").trim().replace(/\s+/g, " ")}`).join("\n")}\n`;
  const canonicalQuery = canonicalQueryString(url.searchParams);
  const canonicalReq = [
    req.method,
    url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaderList,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(Buffer.from(canonicalReq)),
  ].join("\n");
  const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${S3_TEST_SECRET_KEY}`, dateStamp), region), "s3"), "aws4_request");
  const expectedSignature = hmac(signingKey, stringToSign).toString("hex");
  if (providedSignature !== expectedSignature) {
    return { ok: false, reason: `signature mismatch (canonicalQuery=${canonicalQuery})` };
  }
  return { ok: true };
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&apos;");
}

function buildListObjectsV2Xml({ keys, isTruncated, nextContinuationToken, bucket = S3_TEST_BUCKET, prefix = "catalog/releases/" }) {
  const contents = keys.map((key) => `<Contents><Key>${escapeXml(key)}</Key><ETag>&quot;${sha256(Buffer.from(key)).slice(0, 16)}&quot;</ETag><Size>128</Size></Contents>`).join("");
  const nextTag = nextContinuationToken !== undefined
    ? `<NextContinuationToken>${escapeXml(nextContinuationToken)}</NextContinuationToken>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>${escapeXml(bucket)}</Name><Prefix>${escapeXml(prefix)}</Prefix><KeyCount>${keys.length}</KeyCount><MaxKeys>1000</MaxKeys><IsTruncated>${isTruncated ? "true" : "false"}</IsTruncated>${nextTag}${contents}</ListBucketResult>`;
}

async function startS3SigV4Storage(seed, { pageSize = 1000 } = {}) {
  const objects = new Map(seed);
  const log = [];
  const state = {
    objects,
    log,
    pageSize,
    listHandler: null,
    currentIfMatch: null,
    verifiedSigV4Requests: 0,
    putMetaSha256: new Map(),
  };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const bodyBuffer = Buffer.concat(chunks);
      const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
      const sig = verifySigV4Authorization(req, bodyBuffer, url);
      if (!sig.ok) {
        res.statusCode = 403;
        res.setHeader("content-type", "application/xml");
        res.end(`<Error><Code>SignatureDoesNotMatch</Code><Message>${escapeXml(sig.reason)}</Message></Error>`);
        return;
      }
      state.verifiedSigV4Requests += 1;

      const bucketPrefix = `/${S3_TEST_BUCKET}`;
      if (req.method === "GET" && (url.pathname === bucketPrefix || url.pathname === `${bucketPrefix}/`) && url.searchParams.get("list-type") === "2") {
        log.push(`LIST ${url.search}`);
        if (state.listHandler) {
          state.listHandler(url, res, state);
          return;
        }
        const prefix = url.searchParams.get("prefix") ?? "";
        const token = url.searchParams.get("continuation-token") ?? "";
        const matching = [...objects.keys()].filter((name) => name.startsWith(prefix)).sort(codepointCompare);
        let startIndex = 0;
        if (token) {
          const parsed = /^tok\/page=(\d+)\+sig=ok$/u.exec(token);
          if (!parsed) {
            res.statusCode = 400;
            res.setHeader("content-type", "application/xml");
            res.end("<Error><Code>InvalidArgument</Code><Message>bad continuation token</Message></Error>");
            return;
          }
          startIndex = Number(parsed[1]);
        }
        const slice = matching.slice(startIndex, startIndex + state.pageSize);
        const nextIndex = startIndex + slice.length;
        const isTruncated = nextIndex < matching.length;
        const nextToken = isTruncated ? `tok/page=${nextIndex}+sig=ok` : undefined;
        res.statusCode = 200;
        res.setHeader("content-type", "application/xml");
        res.end(buildListObjectsV2Xml({ keys: slice, isTruncated, nextContinuationToken: nextToken, prefix }));
        return;
      }

      if (!url.pathname.startsWith(`${bucketPrefix}/`)) {
        res.statusCode = 404;
        res.setHeader("content-type", "application/xml");
        res.end("<Error><Code>NoSuchBucket</Code></Error>");
        return;
      }
      const key = decodeURIComponent(url.pathname.slice(bucketPrefix.length + 1));
      log.push(`${req.method} ${key}`);

      if (req.method === "PUT") {
        const current = objects.get(key);
        const expectedEtag = current ? `"${sha256(current.body)}"` : null;
        const condition = req.headers["if-match"] ?? req.headers["if-none-match"];
        if (key === "catalog/current.json") state.currentIfMatch = condition?.replaceAll('"', "") ?? null;
        if (req.headers["if-none-match"] === "*" && current) {
          res.statusCode = 412;
          res.end();
          return;
        }
        if (req.headers["if-match"] && req.headers["if-match"] !== expectedEtag) {
          res.statusCode = 412;
          res.end();
          return;
        }
        state.putMetaSha256.set(key, req.headers["x-amz-meta-sha256"] ?? null);
        objects.set(key, { body: bodyBuffer });
        res.statusCode = 200;
        res.end();
        return;
      }

      const found = objects.get(key);
      if (!found) {
        res.statusCode = 404;
        res.setHeader("content-type", "application/xml");
        res.end("<Error><Code>NoSuchKey</Code></Error>");
        return;
      }
      res.statusCode = 200;
      res.setHeader("etag", `"${sha256(found.body)}"`);
      res.end(found.body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  Object.assign(state, {
    server,
    endpoint: `http://127.0.0.1:${server.address().port}`,
    env: {
      EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${server.address().port}`,
      EASYSUBWAY_DATAPACK_BUCKET: S3_TEST_BUCKET,
      EASYSUBWAY_OBJECT_STORAGE_REGION: S3_TEST_REGION,
      EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: S3_TEST_ACCESS_KEY,
      EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: S3_TEST_SECRET_KEY,
    },
  });
  return state;
}

async function withS3Fixture(callback, { pageSize = 2, channel = "staging", extraSequences = [] } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "rollback-s3-sigv4-test-"));
  const { pack, packBytes } = await createPack(directory);
  const makeManifest = (seq) => {
    const m = manifest(seq, pack);
    m.channel = channel;
    resignManifest(m);
    return m;
  };
  const current = makeManifest(115);
  const knownGood = makeManifest(114);
  const currentBytes = bytes(current);
  const seed = [
    ["catalog/current.json", { body: currentBytes }],
    ["catalog/releases/114.json", { body: bytes(knownGood) }],
    ["catalog/releases/115.json", { body: currentBytes }],
    ...extraSequences.map((seq) => [`catalog/releases/${seq}.json`, { body: bytes(makeManifest(seq)) }]),
    ["catalog/capital-v1.sqlite.gz", { body: packBytes }],
  ];
  const storage = await startS3SigV4Storage(seed, { pageSize });
  await writeFile(path.join(directory, "approval.json"), `${JSON.stringify({
    schemaVersion: 1,
    artifactKind: "datapack-rollback-approval",
    rollbackApprovalEventId: "release-channel-event-s3-1",
    targetChannel: channel,
    failedManifestSha256: sha256(currentBytes),
    knownGoodManifestSha256: sha256(bytes(knownGood)),
    approvedBy: "release-approver",
    approvedByRole: "admin.datapack.rollback",
    approvedAt: "2026-07-15T00:30:00.000Z",
    reasonCode: "ADMIN_APPROVED_ROLLBACK",
  })}\n`);
  try {
    await callback({ directory, storage, current, knownGood, currentBytes, packBytes });
  } finally {
    await new Promise((resolve) => storage.server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
}

async function runS3Rollback(directory, s3Env, { channel = "staging", extraArgs = [] } = {}) {
  const publishedAt = new Date();
  const expiresAt = new Date(publishedAt.getTime() + 86_400_000);
  return execFileAsync("node", [
    path.join(repoRoot, "tools/datapack/rollback-manifest.mjs"),
    "--target-sequence", "114",
    "--failed-sequence", "115",
    "--channel", channel,
    "--approval", path.join(directory, "approval.json"),
    "--published-at", publishedAt.toISOString(),
    "--expires-at", expiresAt.toISOString(),
    "--manifest-output", path.join(directory, "rollback-manifest.json"),
    "--evidence-output", path.join(directory, "rollback-evidence.json"),
    ...extraArgs,
  ], {
    env: {
      PATH: process.env.PATH,
      ...s3Env,
      EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM: publicKeyPem,
      EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM: privateKeyPem,
    },
  });
}

test("S3 SigV4 ListObjectsV2 다중 페이지네이션으로 최대 시퀀스를 계산하고 ETag CAS로 단조 구제를 게시한다", async () => {
  await withS3Fixture(async ({ directory, storage, knownGood }) => {
    const result = await runS3Rollback(directory, storage.env, {
      extraArgs: ["--storage-mode", "s3-sigv4", "--execute"],
    });
    const report = JSON.parse(result.stdout);
    assert.equal(report.rescue.releaseSequence, 121);
    assert.equal(report.knownGood.releaseSequence, knownGood.releaseSequence);
    assert.equal(report.manifestLastStatus, "PASS");
    assert.equal(report.dryRun, false);

    const listCalls = storage.log.filter((entry) => entry.startsWith("LIST "));
    assert.equal(listCalls.length, 3, "5개 release 객체가 pageSize=2로 3페이지 페이지네이션되어야 한다");
    assert.ok(listCalls[1].includes("continuation-token=tok%2Fpage%3D2%2Bsig%3Dok"));
    assert.ok(listCalls[2].includes("continuation-token=tok%2Fpage%3D4%2Bsig%3Dok"));

    const rescueKey = "catalog/releases/121.json";
    assert.ok(storage.verifiedSigV4Requests >= 8);
    assert.equal(storage.putMetaSha256.get(rescueKey), report.rescue.manifestSha256);
    assert.equal(storage.putMetaSha256.get("catalog/current.json"), report.rescue.manifestSha256);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, storage.objects.get(rescueKey).body);
    assert.ok(storage.log.indexOf(`PUT ${rescueKey}`) < storage.log.indexOf("PUT catalog/current.json"));
    const rescue = JSON.parse(storage.objects.get(rescueKey).body.toString("utf8"));
    assert.equal(rescue.rollbackProvenance.kind, "MONOTONIC_RESCUE");
  }, { pageSize: 2, extraSequences: [116, 118, 120] });
});

test("S3 SigV4 dry-run은 ListObjectsV2·팩 검증을 모두 수행하되 스토리지에 아무것도 쓰지 않는다", async () => {
  await withS3Fixture(async ({ directory, storage, currentBytes }) => {
    const report = JSON.parse((await runS3Rollback(directory, storage.env, {
      channel: "production",
      extraArgs: ["--storage-mode", "s3-sigv4", "--dry-run"],
    })).stdout);
    assert.equal(report.dryRun, true);
    assert.equal(report.manifestLastStatus, "NOT_EXECUTED");
    assert.equal(report.executionEnvironment, "DRY_RUN");
    assert.equal(report.rescue.releaseSequence, 121);
    assert.equal(storage.log.some((entry) => entry.startsWith("PUT ")), false);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);
  }, { pageSize: 1, channel: "production", extraSequences: [120] });
});

test("production 채널은 --dry-run 또는 --execute 명시 없이 실행하면 fail-closed로 거부한다", async () => {
  await withS3Fixture(async ({ directory, storage, currentBytes }) => {
    await assert.rejects(
      runS3Rollback(directory, storage.env, { channel: "production", extraArgs: ["--storage-mode", "s3-sigv4"] }),
      /production rollback requires explicit --dry-run or --execute/u,
    );
    assert.equal(storage.log.length, 0);
    assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);

    await assert.rejects(
      runS3Rollback(directory, storage.env, {
        channel: "production",
        extraArgs: ["--storage-mode", "s3-sigv4", "--dry-run", "--execute"],
      }),
      /--dry-run and --execute are mutually exclusive/u,
    );

    const executed = JSON.parse((await runS3Rollback(directory, storage.env, {
      channel: "production",
      extraArgs: ["--storage-mode", "s3-sigv4", "--execute"],
    })).stdout);
    assert.equal(executed.manifestLastStatus, "PASS");
    assert.equal(executed.rescue.releaseSequence, 116);
  }, { channel: "production" });
});

test("S3 SigV4 ListObjectsV2 오류 응답·잘못된 XML·중복 토큰·누락 토큰을 current PUT 전에 fail-closed 차단한다", async (t) => {
  const cases = [
    ["HTTP 403 AccessDenied", (url, res) => {
      res.statusCode = 403;
      res.setHeader("content-type", "application/xml");
      res.end("<Error><Code>AccessDenied</Code><Message>denied</Message></Error>");
    }, /HTTP 403 \(AccessDenied\)/u],
    ["HTTP 500 InternalError", (url, res) => {
      res.statusCode = 500;
      res.setHeader("content-type", "application/xml");
      res.end("<Error><Code>InternalError</Code></Error>");
    }, /HTTP 500 \(InternalError\)/u],
    ["truncated XML without closing ListBucketResult", (url, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/xml");
      res.end("<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>catalog/releases/114.json</Key></Contents>");
    }, /complete ListBucketResult XML element/u],
    ["IsTruncated=true without NextContinuationToken", (url, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/xml");
      res.end(buildListObjectsV2Xml({ keys: ["catalog/releases/114.json"], isTruncated: true }));
    }, /NextContinuationToken is missing/u],
    ["looping duplicate NextContinuationToken", (url, res) => {
      res.statusCode = 200;
      res.setHeader("content-type", "application/xml");
      res.end(buildListObjectsV2Xml({
        keys: ["catalog/releases/114.json"],
        isTruncated: true,
        nextContinuationToken: "stuck-token",
      }));
    }, /pagination did not advance/u],
  ];

  for (const [name, handler, expected] of cases) {
    await t.test(name, async () => {
      await withS3Fixture(async ({ directory, storage, currentBytes }) => {
        storage.listHandler = handler;
        await assert.rejects(
          runS3Rollback(directory, storage.env, { extraArgs: ["--storage-mode", "s3-sigv4", "--execute"] }),
          expected,
        );
        assert.equal(storage.log.some((entry) => entry.startsWith("PUT ")), false);
        assert.deepEqual(storage.objects.get("catalog/current.json").body, currentBytes);
      });
    });
  }
});

test("parseListObjectsV2Xml는 XML 엔티티·URL 인코딩을 해석하고 XXE·상한 초과·오류 형식을 거부한다", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <IsTruncated>true</IsTruncated>
  <NextContinuationToken>tok&amp;1&lt;next&gt;</NextContinuationToken>
  <Contents><Key>catalog/releases/114.json</Key><ETag>&quot;abc&quot;</ETag><Size>42</Size></Contents>
</ListBucketResult>`;
  const parsed = parseListObjectsV2Xml(Buffer.from(xml));
  assert.equal(parsed.isTruncated, true);
  assert.equal(parsed.nextContinuationToken, "tok&1<next>");
  assert.deepEqual(parsed.objects, [{ key: "catalog/releases/114.json", etag: '"abc"', sizeBytes: 42 }]);

  const urlEncoded = `<ListBucketResult><EncodingType>url</EncodingType><IsTruncated>false</IsTruncated><Contents><Key>catalog%2Freleases%2F115.json</Key></Contents></ListBucketResult>`;
  assert.equal(parseListObjectsV2Xml(Buffer.from(urlEncoded)).objects[0].key, "catalog/releases/115.json");

  assert.throws(
    () => parseListObjectsV2Xml(Buffer.from("<!DOCTYPE foo [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]><ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>")),
    /DOCTYPE or ENTITY/u,
  );
  assert.throws(
    () => parseListObjectsV2Xml(Buffer.from("<ListBucketResult><EncodingType>base64</EncodingType><IsTruncated>false</IsTruncated></ListBucketResult>")),
    /unsupported S3 ListObjectsV2 EncodingType/u,
  );
  assert.throws(
    () => parseListObjectsV2Xml(Buffer.from("<ListBucketResult><Contents><Key>catalog/releases/1.json</Key></Contents></ListBucketResult>")),
    /IsTruncated is missing/u,
  );
  assert.throws(
    () => parseListObjectsV2Xml(Buffer.from(xml), { maxBytes: 32 }),
    /exceeds maximum size/u,
  );
  assert.throws(
    () => parseListObjectsV2Xml(Buffer.from(xml), { maxEntries: 0 }),
    /exceeds maximum entries/u,
  );
});

test("resolveRollbackStorage는 home-minio·s3-sigv4·oci-par 경계를 fail-closed로 구분한다", () => {
  const tailnetEnv = {
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://aquila-home.tail1234.ts.net:19000",
    EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "ak",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "sk",
  };
  const homeAdapter = resolveRollbackStorage(new Map([["storage-mode", "home-minio"]]), tailnetEnv);
  assert.equal(homeAdapter.mode, "home-minio");
  assert.equal(homeAdapter.targetUrl.origin, "http://aquila-home.tail1234.ts.net:19000");

  // --base-url이 S3 endpoint와 다른 OCI PAR URL이면 환경 변수에 S3 설정이 있어도 기존 OCI PAR 경로를 유지한다.
  const parAdapter = resolveRollbackStorage(
    new Map([["base-url", "https://objectstorage.ap-seoul-1.oraclecloud.com/p/redacted/n/ns/b/bucket/o"]]),
    tailnetEnv,
  );
  assert.equal(parAdapter.mode, "oci-par");

  // home-minio 모드에서 비허용 공개 HTTP endpoint 또는 다른 버킷은 거부한다.
  assert.throws(
    () => resolveRollbackStorage(new Map([["storage-mode", "home-minio"]]), {
      ...tailnetEnv,
      EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "https://s3.example.com",
    }),
    /valid home MinIO relay/u,
  );
  assert.throws(
    () => resolveRollbackStorage(new Map([["storage-mode", "home-minio"], ["base-url", "http://127.0.0.1:9999"]]), tailnetEnv),
    /origin does not match/u,
  );
  assert.throws(
    () => resolveRollbackStorage(new Map(), {}),
    /missing storage target/u,
  );
});

test("기존 OCI PAR 다중 페이지(nextStartWith) 목록 조회 회귀를 유지한다", async () => {
  await withFixture(async ({ directory, storage }) => {
    storage.objects.set("catalog/releases/118.json", { body: bytes(manifest(118, storage.pack)) });
    storage.objects.set("catalog/releases/120.json", { body: bytes(manifest(120, storage.pack)) });
    const paginatedServer = createServer((req, res) => {
      const url = new URL(req.url, "http://fixture.local");
      const key = decodeURIComponent(url.pathname.replace(/^\//, ""));
      if (req.method === "GET" && key === "") {
        const start = url.searchParams.get("start");
        res.setHeader("content-type", "application/json");
        if (!start) {
          res.end(JSON.stringify({
            objects: [{ name: "catalog/releases/114.json" }, { name: "catalog/releases/115.json" }],
            nextStartWith: "page-2",
          }));
        } else if (start === "page-2") {
          res.end(JSON.stringify({
            objects: [{ name: "catalog/releases/118.json" }, { name: "catalog/releases/120.json" }],
          }));
        } else {
          res.statusCode = 400;
          res.end("unexpected start");
        }
        return;
      }
      const found = storage.objects.get(key);
      if (!found) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader("etag", `"${sha256(found.body)}"`);
      res.end(found.body);
    });
    await new Promise((resolve) => paginatedServer.listen(0, "127.0.0.1", resolve));
    try {
      const report = JSON.parse((await runRollback(
        directory,
        `http://127.0.0.1:${paginatedServer.address().port}`,
        ["--storage-mode", "oci-par", "--dry-run"],
      )).stdout);
      assert.equal(report.rescue.releaseSequence, 121);
      assert.equal(report.dryRun, true);
      assert.equal(report.manifestLastStatus, "NOT_EXECUTED");
    } finally {
      await new Promise((resolve) => paginatedServer.close(resolve));
    }
  });
});

test("서버 경로 번들 동시 롤백 런북은 필수 포인터·검증 명령·중단 기준·금지 규칙을 일관되게 정의한다", async () => {
  const runbookPath = path.join(repoRoot, "contracts/release/datapack-server-bundle-rollback-runbook.json");
  const raw = await readFile(runbookPath, "utf8");
  const runbook = JSON.parse(raw);
  assert.equal(runbook.schemaVersion, "DATAPACK_SERVER_BUNDLE_ROLLBACK_RUNBOOK_V1");
  assert.equal(runbook.artifactKind, "datapack-server-bundle-rollback-runbook");

  const pointerText = runbook.pointersToSynchronize.map((item) => `${item.layer}:${item.pointer}:${item.rule}`).join("\n");
  for (const requiredPointer of [
    "catalog/releases/",
    "catalog/current.json",
    "bundleReleaseSequence",
    "infra/gitops/base/journey-runtime-configmap.yaml",
    "MONOTONIC_RESCUE",
    "BUNDLE_STALE",
  ]) {
    assert.ok(pointerText.includes(requiredPointer), `missing synchronized pointer: ${requiredPointer}`);
  }

  const stepIds = runbook.steps.map((step) => step.id);
  assert.deepEqual(stepIds, [
    "step-0-preflight",
    "step-1-datapack-dry-run",
    "step-2-server-bundle-rollback",
    "step-3-datapack-execute",
    "step-4-gitops-sync",
    "step-5-cross-layer-convergence",
  ]);
  for (const step of runbook.steps) {
    assert.ok(Array.isArray(step.abortIf) && step.abortIf.length > 0, `${step.id} must declare abortIf criteria`);
  }
  assert.match(raw, /--storage-mode home-minio --dry-run/u);
  assert.match(raw, /--storage-mode home-minio --execute/u);
  assert.match(raw, /route_bundle_descriptor_url/u);
  assert.match(raw, /homeserver-deploy\.yml/u);
  assert.match(raw, /refresh-gitops-journey-runtime\.mjs/u);
  assert.doesNotMatch(raw, /gitops-runtime-refresh\.yml/u);
  assert.match(raw, /412 precondition failed/u);
  assert.doesNotMatch(raw, /easysubway-data|easysubway-platform|easysubway-mobile/u, "external/split repo names must not appear in runbook");
});

test("verifyReferencedPacks는 OCI PAR URL과 S3 SigV4 어댑터 모두에서 팩 해시 일치를 검증하고 불일치를 거부한다", async () => {
  await withS3Fixture(async ({ storage, knownGood, packBytes }) => {
    const adapter = resolveRollbackStorage(new Map([["storage-mode", "s3-sigv4"]]), storage.env);
    await verifyReferencedPacks(adapter, knownGood);

    const parServer = await startStorage([["catalog/capital-v1.sqlite.gz", { body: packBytes }]]);
    try {
      await verifyReferencedPacks(new URL(parServer.baseUrl), knownGood);
      parServer.objects.set("catalog/capital-v1.sqlite.gz", { body: Buffer.from("corrupted") });
      await assert.rejects(
        () => verifyReferencedPacks(new URL(parServer.baseUrl), knownGood),
        /sha256 mismatch/u,
      );
    } finally {
      await new Promise((resolve) => parServer.server.close(resolve));
    }

    storage.objects.set("catalog/capital-v1.sqlite.gz", { body: Buffer.from("tampered") });
    await assert.rejects(
      () => verifyReferencedPacks(adapter, knownGood),
      /sha256 mismatch/u,
    );
  });
});

test("키 회전 후 rollback-manifest.mjs는 이전 키로 서명된 current/knownGood에서 새 활성 signingKeyId로 rescue manifest를 게시한다", async () => {
  await withS3Fixture(async ({ directory, storage }) => {
    const rotated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const rotatedPrivatePem = rotated.privateKey.export({ type: "pkcs8", format: "pem" });
    const rotatedPublicPem = rotated.publicKey.export({ type: "spki", format: "pem" });

    const publishedAt = new Date();
    const expiresAt = new Date(publishedAt.getTime() + 86_400_000);
    const result = await execFileAsync("node", [
      path.join(repoRoot, "tools/datapack/rollback-manifest.mjs"),
      "--target-sequence", "114",
      "--failed-sequence", "115",
      "--channel", "staging",
      "--storage-mode", "s3-sigv4",
      "--execute",
      "--approval", path.join(directory, "approval.json"),
      "--published-at", publishedAt.toISOString(),
      "--expires-at", expiresAt.toISOString(),
      "--manifest-output", path.join(directory, "rollback-manifest.json"),
      "--evidence-output", path.join(directory, "rollback-evidence.json"),
    ], {
      env: {
        PATH: process.env.PATH,
        ...storage.env,
        EASYSUBWAY_DATAPACK_SIGNING_KEY_ID: "production-v2",
        EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM: rotatedPrivatePem,
        EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM: rotatedPublicPem,
        EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID: "production-v1",
        EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_PEM: publicKeyPem,
      },
    });

    const report = JSON.parse(result.stdout);
    assert.equal(report.status, "PASS");
    const rescue = JSON.parse(storage.objects.get("catalog/current.json").body.toString("utf8"));
    assert.equal(rescue.keyId, "production-v2");
    assert.equal(rescue.releaseSequence, 116);
    assert.equal(rescue.rollbackProvenance.kind, "MONOTONIC_RESCUE");

    // 구 키(production-v1)를 제거하고 새 키(production-v2)만 신뢰하는 상태에서도
    // 봉투 서명과 pack·route regression 서명이 모두 검증 통과해야 한다.
    const savedKeyId = process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID;
    const savedPub = process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM;
    const savedNextKeyId = process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID;
    const savedNextPub = process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_PEM;
    process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID = "production-v2";
    process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM = rotatedPublicPem;
    delete process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID;
    delete process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_PEM;
    try {
      assert.doesNotThrow(() => validateManifest(rescue, { releasesTarget: true }));
      const rescuedPack = rescue.packs[0];
      const fixturePayload = `${rescuedPack.id}:${rescuedPack.version}:${rescuedPack.sha256}:${rescuedPack.sqliteSha256}:${rescuedPack.sizeBytes}`;
      const canonicalUrl = new URL(rescuedPack.url).toString();
      assert.equal(
        verifyRsaSha256Signature(rotatedPublicPem, `${fixturePayload}:${canonicalUrl}`, rescuedPack.signature.value),
        true,
      );
      assert.equal(
        verifyRsaSha256Signature(
          rotatedPublicPem,
          `${fixturePayload}:${JSON.stringify(rescuedPack.representativeRouteRegressions)}:${canonicalUrl}`,
          rescuedPack.representativeRouteRegressionSignature.value,
        ),
        true,
      );
    } finally {
      if (savedKeyId === undefined) delete process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID;
      else process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID = savedKeyId;
      if (savedPub === undefined) delete process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM;
      else process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM = savedPub;
      if (savedNextKeyId === undefined) delete process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID;
      else process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID = savedNextKeyId;
      if (savedNextPub === undefined) delete process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_PEM;
      else process.env.EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_PEM = savedNextPub;
    }
  });
});


