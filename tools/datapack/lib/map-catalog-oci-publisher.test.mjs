import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { createMapCatalogObjectStoragePublisher, createMapCatalogObjectStorageTransport, putCreateOnlyAndFullGet } from "./map-catalog-oci-publisher.mjs";

const target = { endpoint: "https://minio.example", bucket: "easysubway-map-catalog", region: "us-east-1", objectPrefix: "map-catalog" };
const credentials = { accessKey: "access", secretKey: "secret" };

test("object storage publisher는 conditional create-only PUT 뒤 exact full GET만 수행한다", async () => {
  const calls = []; const stored = new Map();
  const publisher = createMapCatalogObjectStoragePublisher({ target, credentials, transport: {
    async putObject(request) { calls.push(request); stored.set(request.key, Buffer.from(request.body)); return { statusCode: 201 }; },
    async getObject(request) { calls.push(request); return { statusCode: 200, body: stored.get(request.key) }; },
  } });
  const fullGet = await putCreateOnlyAndFullGet(publisher, { key: "map-catalog/v1/content-descriptors/a.json", bytes: Buffer.from("bytes") });
  assert.deepEqual(fullGet, { statusCode: 200, sizeBytes: 5, sha256: "277089d91c0bdf4f2e6862ba7e4a07605119431f5d13f726dd352b06f1b206a9" });
  assert.deepEqual(calls.map((call) => call.method), ["PUT", "GET"]);
  assert.equal(calls[0].headers["if-none-match"], "*");
  assert.equal(calls.every((call) => call.endpoint === target.endpoint && call.bucket === target.bucket && call.region === target.region && call.credentials === credentials), true);
});

test("412 collision과 잘못된 target은 GET reuse 없이 fail closed한다", async () => {
  const calls = [];
  const publisher = createMapCatalogObjectStoragePublisher({ target, credentials, transport: {
    async putObject(request) { calls.push(request); return { statusCode: 412 }; },
    async getObject(request) { calls.push(request); return { statusCode: 200, body: Buffer.from("old") }; },
  } });
  await assert.rejects(putCreateOnlyAndFullGet(publisher, { key: "map-catalog/v1/content-descriptors/a.json", bytes: Buffer.from("new") }), /immutable collision/);
  assert.deepEqual(calls.map((call) => call.method), ["PUT"]);
  assert.throws(() => createMapCatalogObjectStoragePublisher({ target: { ...target, endpoint: "http://minio.example" }, credentials, transport: {} }), /endpoint mismatch/);
  assert.throws(() => createMapCatalogObjectStoragePublisher({ target: { ...target, bucket: "BadBucket" }, credentials, transport: {} }), /target is invalid/);
});

test("full GET byte drift는 create-only PUT 이후에도 fail closed한다", async () => {
  const publisher = createMapCatalogObjectStoragePublisher({ target, credentials, transport: {
    async putObject() { return { statusCode: 201 }; },
    async getObject() { return { statusCode: 200, body: Buffer.from("different") }; },
  } });
  await assert.rejects(putCreateOnlyAndFullGet(publisher, { key: "map-catalog/v1/content-descriptors/a.json", bytes: Buffer.from("expected") }), /object storage full GET mismatch/);
});

test("object storage signed transport는 exact target에 SigV4 PUT/GET만 위임한다", async () => {
  const objects = new Map();
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    const key = decodeURIComponent(req.url.replace(/^\//, ""));
    if (req.method === "PUT") {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        if (req.headers["if-none-match"] === "*" && objects.has(key)) {
          res.statusCode = 412;
          res.end();
          return;
        }
        objects.set(key, Buffer.concat(chunks));
        res.statusCode = 201;
        res.end();
      });
      return;
    }
    const body = objects.get(key);
    if (!body) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;
    const localTarget = { ...target, endpoint: `http://127.0.0.1:${port}` };
    const transport = createMapCatalogObjectStorageTransport({ target: localTarget, credentials });
    const request = { endpoint: localTarget.endpoint, bucket: localTarget.bucket, region: localTarget.region, key: "map-catalog/v1/content-descriptors/a.json", body: Buffer.from("bytes"), headers: { "if-none-match": "*" } };
    assert.equal((await transport.putObject(request)).statusCode, 201);
    const response = await transport.getObject(request);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, Buffer.from("bytes"));
    assert.deepEqual(requests.map(({ method }) => method), ["PUT", "GET"]);
    assert.equal(requests[0].url, "/easysubway-map-catalog/map-catalog/v1/content-descriptors/a.json");
    assert.equal(requests[0].headers["if-none-match"], "*");
    assert.match(requests[0].headers.authorization, /^AWS4-HMAC-SHA256 Credential=access\//);
    const duplicatePublisher = createMapCatalogObjectStoragePublisher({ target: localTarget, credentials, transport });
    await assert.rejects(putCreateOnlyAndFullGet(duplicatePublisher, { key: request.key, bytes: Buffer.from("other") }), /immutable collision/);
    await assert.rejects(transport.getObject({ ...request, endpoint: "https://other.example" }), /object storage transport target mismatch/);
    assert.equal(requests.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
