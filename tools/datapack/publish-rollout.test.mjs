import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import http from "node:http";
import test from "node:test";

import { sha256 } from "../lib/hash.mjs";
import {
  canonicalJson,
  verifyRsaSha256Signature,
  withoutSignature,
} from "./lib/manifest-validation.mjs";
import { rsaSha256Signature } from "./lib/manifest-signing.mjs";
import { parseArgs, resolveRolloutStorage, runPublishRollout } from "./publish-rollout.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();

const PACK_BYTES = Buffer.from("synthetic-rollout-pack-bytes-v1");
const PACK_SHA = sha256(PACK_BYTES);
const PACK_SQLITE_SHA = sha256(Buffer.from("synthetic-rollout-sqlite-bytes-v1"));

function buildSignedManifest({ channel = "production", releaseSequence = 10, keyId = "production-v1" } = {}) {
  const isProduction = channel === "production";
  const url = isProduction
    ? "https://datapack.aquilaxk.site/catalog/capital-v1.sqlite.gz"
    : "catalog/capital-v1.sqlite.gz";
  const pack = {
    id: "capital",
    version: "1",
    artifactKind: isProduction ? "production" : "fixture",
    schemaVersion: "1",
    url,
    sha256: PACK_SHA,
    sqliteSha256: PACK_SQLITE_SHA,
    sizeBytes: PACK_BYTES.length,
    sourceInventory: [
      {
        id: "src1",
        owner: "test-owner",
        url: "https://data.example.com/catalog",
        license: "CC-BY-4.0",
        licenseStatus: "redistributable",
        redistributionAllowed: true,
        updateFrequency: "daily",
        updatedAt: "2027-01-01T00:00:00.000Z",
        fields: ["stations"],
        coverageScope: {
          regionIds: ["seoul"],
          operatorIds: ["seoulmetro"],
          sourceDomains: ["station_map"],
        },
      },
    ],
    regionalQualityMetrics: {
      stationCount: 100,
      edgeCount: 200,
      facilityCoverageRatio: 0.5,
      requiredFacilityEvidenceCoverageRatio: 0.5,
      strictRouteEligibleFacilityRatio: 0.5,
      operationalKnownRatio: 1.0,
      freshnessValidRatio: 0.8,
      fieldVerifiedPathwayRatio: 0.3,
      unknownAccessibilityRatio: 0.2,
      unknownEdgeRatioByProfile: { wheelchair: 0.1, stroller: 0.1, lowMobility: 0.1 },
    },
    requiredTables: ["stations"],
    minimumTableRows: {
      stations: 1,
      station_lines: 1,
      network_edges: 1,
      facilities: 1,
      station_facility_evidence: 1,
    },
    representativeRouteRegressions: [],
    signature: isProduction
      ? { algorithm: "rsa-sha256-pack-manifest-v2", value: rsaSha256Signature(privateKeyPem, "rollout-pack") }
      : { algorithm: "sha256-pack-manifest-v2", value: sha256(Buffer.from("rollout-pack")) },
    representativeRouteRegressionSignature: isProduction
      ? { algorithm: "rsa-sha256-route-regression-v1", value: rsaSha256Signature(privateKeyPem, "rollout-route") }
      : { algorithm: "sha256-route-regression-v1", value: sha256(Buffer.from("rollout-route")) },
  };
  const unsigned = {
    manifestVersion: 2,
    channel,
    releaseSequence,
    publishedAt: "2027-01-01T00:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    keyId,
    ttlSeconds: 3600,
    packs: [pack],
  };
  return {
    ...unsigned,
    signature: isProduction
      ? { algorithm: "rsa-sha256-manifest-v2", value: rsaSha256Signature(privateKeyPem, canonicalJson(unsigned)) }
      : { algorithm: "sha256-manifest-v2", value: sha256(Buffer.from(canonicalJson(unsigned))) },
  };
}

function startS3RolloutServer(initialObjects, { bucket = "easysubway-datapacks", onBeforePutCurrent = null } = {}) {
  const objects = new Map();
  for (const [key, body] of initialObjects) {
    objects.set(key, { body, etag: `"${createHash("md5").update(body).digest("hex")}"` });
  }
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
      const bucketPrefix = `/${bucket}/`;
      const key = urlPath.startsWith(bucketPrefix) ? urlPath.slice(bucketPrefix.length) : urlPath.replace(/^\/+/, "");
      requests.push({ method: req.method, key, headers: { ...req.headers } });
      if (req.method === "PUT") {
        if (key === "catalog/current.json" && onBeforePutCurrent) {
          onBeforePutCurrent(objects);
        }
        const existing = objects.get(key);
        if (req.headers["if-none-match"] === "*" && existing) {
          res.statusCode = 412;
          res.end();
          return;
        }
        if (req.headers["if-match"] && (!existing || existing.etag !== req.headers["if-match"])) {
          res.statusCode = 412;
          res.end();
          return;
        }
        const etag = `"${createHash("md5").update(body).digest("hex")}"`;
        objects.set(key, { body, etag });
        res.setHeader("etag", etag);
        res.statusCode = 200;
        res.end();
        return;
      }
      const found = objects.get(key);
      if (!found) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.setHeader("etag", found.etag);
      res.statusCode = 200;
      res.end(found.body);
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({
    server,
    objects,
    requests,
    port: server.address().port,
  })));
}

function withSigningEnv(extra, fn) {
  const keys = [
    "EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM",
    "EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM",
    "EASYSUBWAY_DATAPACK_SIGNING_KEY_ID",
    ...Object.keys(extra),
  ];
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM = publicKeyPem;
  process.env.EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM = privateKeyPem;
  process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID = "production-v1";
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve().then(fn).finally(() => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test("resolveRolloutStorage resolves home-minio relay S3 SigV4 mode and rejects non-relay endpoints", () => {
  const validHomeEnv = {
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:19000",
    EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-access",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-secret",
  };
  const resolved = resolveRolloutStorage(parseArgs(["--storage-mode", "home-minio"]), validHomeEnv);
  assert.equal(resolved.mode, "home-minio");
  assert.equal(resolved.targetUrl.origin, "http://127.0.0.1:19000");

  const tailnetEnv = {
    ...validHomeEnv,
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://homeserver.tailnet.ts.net:19000",
  };
  assert.equal(resolveRolloutStorage(parseArgs(["--storage-mode", "home-minio"]), tailnetEnv).mode, "home-minio");

  assert.throws(
    () => resolveRolloutStorage(parseArgs(["--storage-mode", "home-minio"]), {
      ...validHomeEnv,
      EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "https://public.example.com",
    }),
    /valid home MinIO relay/u,
  );
  assert.throws(
    () => resolveRolloutStorage(parseArgs(["--storage-mode", "home-minio", "--base-url", "http://127.0.0.1:9999"]), validHomeEnv),
    /--base-url origin does not match/u,
  );
});

test("publish-rollout supports S3 SigV4 storage with CAS If-Match and valid re-signature", async () => {
  const releaseManifest = buildSignedManifest({ channel: "production", releaseSequence: 10 });
  const releaseBytes = Buffer.from(JSON.stringify(releaseManifest));
  const oldCurrentBytes = Buffer.from(JSON.stringify(releaseManifest));
  const oldCurrentSha = sha256(oldCurrentBytes);

  const storage = await startS3RolloutServer([
    ["catalog/releases/10.json", releaseBytes],
    ["catalog/capital-v1.sqlite.gz", PACK_BYTES],
    ["catalog/current.json", oldCurrentBytes],
  ]);
  const s3Env = {
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${storage.port}`,
    EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-access",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-secret",
  };
  try {
    await withSigningEnv(s3Env, async () => {
      const report = await runPublishRollout([
        "--storage-mode", "s3-sigv4",
        "--target-sequence", "10",
        "--percentage", "10",
        "--channel", "production",
        "--expected-current-sha256", oldCurrentSha,
      ], { ...process.env, ...s3Env });

      assert.equal(report.storageMode, "s3-sigv4");
      assert.equal(report.channel, "production");
      assert.equal(report.previousCurrentSha256, oldCurrentSha);

      const putReq = storage.requests.find((r) => r.method === "PUT" && r.key === "catalog/current.json");
      assert.ok(putReq, "must PUT catalog/current.json");
      assert.ok(putReq.headers.authorization?.startsWith("AWS4-HMAC-SHA256 "), "must use S3 SigV4");
      assert.ok(putReq.headers["if-match"], "must send If-Match CAS header");
      assert.equal(putReq.headers["x-amz-meta-sha256"], report.newCurrentSha256);

      const updated = JSON.parse(storage.objects.get("catalog/current.json").body.toString("utf8"));
      assert.equal(updated.rollout.percentage, 10);
      assert.ok(verifyRsaSha256Signature(publicKeyPem, canonicalJson(withoutSignature(updated)), updated.signature.value));
    });
  } finally {
    storage.server.close();
  }
});

test("publish-rollout fails closed on CAS mismatch, concurrent modification, and channel mismatch", async () => {
  const prodManifest = buildSignedManifest({ channel: "production", releaseSequence: 10 });
  const stagingManifest = buildSignedManifest({ channel: "staging", releaseSequence: 10 });
  const prodBytes = Buffer.from(JSON.stringify(prodManifest));
  const stagingBytes = Buffer.from(JSON.stringify(stagingManifest));

  // (1) Explicit --expected-current-sha256 mismatch -> blocks before PUT.
  const casServer = await startS3RolloutServer([
    ["catalog/releases/10.json", prodBytes],
    ["catalog/capital-v1.sqlite.gz", PACK_BYTES],
    ["catalog/current.json", prodBytes],
  ]);
  try {
    await withSigningEnv({}, async () => {
      await assert.rejects(
        () => runPublishRollout([
          "--storage-mode", "oci-par",
          "--base-url", `http://127.0.0.1:${casServer.port}`,
          "--target-sequence", "10",
          "--percentage", "10",
          "--channel", "production",
          "--expected-current-sha256", "0".repeat(64),
        ], process.env),
        /CAS precondition failed/u,
      );
      assert.equal(casServer.requests.filter((r) => r.method === "PUT").length, 0);
    });
  } finally {
    casServer.server.close();
  }

  // (2) Concurrent overwrite between initial GET and PUT -> 412 fail-closed.
  let mutated = false;
  const raceServer = await startS3RolloutServer(
    [
      ["catalog/releases/10.json", prodBytes],
      ["catalog/capital-v1.sqlite.gz", PACK_BYTES],
      ["catalog/current.json", prodBytes],
    ],
    {
      onBeforePutCurrent(objects) {
        if (!mutated) {
          mutated = true;
          const other = Buffer.from(JSON.stringify({ ...prodManifest, rollout: { percentage: 5, seed: "a".repeat(32) } }));
          objects.set("catalog/current.json", { body: other, etag: `"${createHash("md5").update(other).digest("hex")}"` });
        }
      },
    },
  );
  try {
    await withSigningEnv({}, async () => {
      await assert.rejects(
        () => runPublishRollout([
          "--storage-mode", "oci-par",
          "--base-url", `http://127.0.0.1:${raceServer.port}`,
          "--target-sequence", "10",
          "--percentage", "10",
          "--channel", "production",
        ], process.env),
        /precondition failed|concurrent/u,
      );
    });
  } finally {
    raceServer.server.close();
  }

  // (3) Target release channel mismatch and current manifest channel mismatch -> fail-closed before PUT.
  const chanServer = await startS3RolloutServer([
    ["catalog/releases/10.json", stagingBytes],
    ["catalog/capital-v1.sqlite.gz", PACK_BYTES],
    ["catalog/current.json", prodBytes],
  ]);
  try {
    await withSigningEnv({}, async () => {
      await assert.rejects(
        () => runPublishRollout([
          "--storage-mode", "oci-par",
          "--base-url", `http://127.0.0.1:${chanServer.port}`,
          "--target-sequence", "10",
          "--percentage", "10",
          "--channel", "production",
        ], process.env),
        /channel|production/u,
      );
      await assert.rejects(
        () => runPublishRollout([
          "--storage-mode", "oci-par",
          "--base-url", `http://127.0.0.1:${chanServer.port}`,
          "--target-sequence", "10",
          "--percentage", "10",
          "--channel", "staging",
        ], process.env),
        /current manifest channel mismatch/u,
      );
      assert.equal(chanServer.requests.filter((r) => r.method === "PUT").length, 0);
    });
  } finally {
    chanServer.server.close();
  }
});
