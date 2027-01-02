import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import test from "node:test";

import {
  homeObjectStorageClient,
  LIVE_CHAIN_RECEIPT_NAMESPACE,
  objectStorageClient,
  publishImmutableObjectPlan,
  requireHomeObjectStorageClient,
  requireHomeObjectStorageConfig,
  requireLiveChainObjectStorageTarget,
} from "./publish-object-storage.mjs";
import { sha256 } from "../lib/hash.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const HOME_MINIO_ENV = Object.freeze({
  EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:19000",
  EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
  EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
  EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "home-access",
  EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "home-secret",
});

test("라이브 체인 저장소 설정은 홈 MinIO 사설 릴레이만 허용하며 OCI PAR·공개 엔드포인트를 거부한다", () => {
  for (const invalidEnv of [
    {},
    { EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL: "https://objectstorage.ap-seoul-1.oraclecloud.com/p/secret/n/axvym6vk8g7i/b/easysubway-datapacks/o/" },
    { ...HOME_MINIO_ENV, EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "https://objectstorage.ap-seoul-1.oraclecloud.com" },
    { ...HOME_MINIO_ENV, EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:9000" },
    { ...HOME_MINIO_ENV, EASYSUBWAY_DATAPACK_BUCKET: "wrong-bucket" },
    { ...HOME_MINIO_ENV, EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "" },
  ]) {
    assert.throws(() => requireHomeObjectStorageConfig(invalidEnv), /home MinIO object storage environment variables are required/u);
    assert.throws(() => requireLiveChainObjectStorageTarget(invalidEnv), /home MinIO object storage environment variables are required/u);
    assert.throws(() => requireHomeObjectStorageClient(invalidEnv), /home MinIO object storage environment variables are required/u);
  }

  assert.throws(
    () => objectStorageClient({ EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL: "https://objectstorage.ap-seoul-1.oraclecloud.com/p/secret/n/axvym6vk8g7i/b/easysubway-datapacks/o/" }),
    /EASYSUBWAY_OBJECT_STORAGE_ENDPOINT is required/u,
  );

  assert.deepEqual(requireLiveChainObjectStorageTarget(HOME_MINIO_ENV), {
    namespace: LIVE_CHAIN_RECEIPT_NAMESPACE,
    bucket: "easysubway-datapacks",
  });
  const tailnetEnv = { ...HOME_MINIO_ENV, EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://aquila-server.tail1234.ts.net:19001" };
  assert.equal(requireHomeObjectStorageClient(tailnetEnv).verifiesObjectBytes, true);
});

test("홈 MinIO 클라이언트 오류는 includeErrorBody=false일 때 provider response 본문을 노출하지 않는다", async () => {
  const secret = "reflected-provider-secret";
  let observed;
  const client = homeObjectStorageClient({
    endpoint: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT,
    bucket: HOME_MINIO_ENV.EASYSUBWAY_DATAPACK_BUCKET,
    region: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_REGION,
    accessKey: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY,
    secretKey: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY,
  }, {
    includeErrorBody: false,
    requestImpl: async (input) => { observed = input; return { statusCode: 500, headers: {}, body: Buffer.from(`internal secret=${secret}`) }; },
  });
  await assert.rejects(
    () => client.putObjectIfAbsent("safe/object.json", Buffer.from("x"), { sha256: "a".repeat(64), sizeBytes: 1 }),
    (error) => error instanceof Error && /HTTP 500/.test(error.message) && !error.message.includes(secret),
  );
  assert.equal(observed.bucket, "easysubway-datapacks");
});

// 메모리 객체 저장소 mock: PUT 저장, HEAD/GET 응답. Cache-Control·meta-sha256 기록.
function startMockStorage({ stripBucket = false } = {}) {
  const objects = new Map(); // key -> { body, sha256, cacheControl }
  const conditionalPutAttempts = new Map();
  const server = createServer((req, res) => {
    let key = decodeURIComponent(req.url.replace(/^\//, ""));
    if (stripBucket) key = key.replace(/^testbucket\//, "");
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*") {
        conditionalPutAttempts.set(key, (conditionalPutAttempts.get(key) ?? 0) + 1);
        if (objects.has(key)) {
          res.statusCode = 412;
          res.end();
          return;
        }
      }
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        objects.set(key, {
          body,
          sha256: req.headers["x-amz-meta-sha256"],
          cacheControl: req.headers["cache-control"],
        });
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    const found = objects.get(key);
    if (!found) { res.statusCode = 404; res.end(); return; }
    if (found.cacheControl) res.setHeader("cache-control", found.cacheControl);
    res.setHeader("content-length", String(found.body.length));
    if (found.sha256) res.setHeader("x-amz-meta-sha256", found.sha256);
    res.statusCode = 200;
    res.end(req.method === "HEAD" ? undefined : found.body);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      server, objects, conditionalPutAttempts, port: server.address().port,
    }));
  });
}

async function runPublishSigned(planPath, root, port, extraArgs = []) {
  const env = { ...process.env };
  delete env.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL;
  env.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT = `http://127.0.0.1:${port}`;
  env.EASYSUBWAY_DATAPACK_BUCKET = "testbucket";
  env.EASYSUBWAY_OBJECT_STORAGE_REGION = "us-east-1";
  env.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY = "test";
  env.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY = "test";
  return execFileAsync("node", [
    path.join(REPO_ROOT, "tools/datapack/publish-object-storage.mjs"),
    "--plan", planPath, "--root", root,
    ...extraArgs,
  ], { env });
}

test("generic immutable bundle object는 conditional create와 full-byte GET 검증만 허용한다", async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-immutable-bundle-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  await mkdir(path.join(workspace, "payload"));
  const bytes = Buffer.from("signed bundle payload bytes");
  await writeFile(path.join(workspace, "payload/topology.sqlite.zst"), bytes);
  const objectKey = `server-route-bundles/v1/${"a".repeat(64)}/payload/topology.sqlite.zst`;
  const step = {
    sourcePath: "payload/topology.sqlite.zst",
    objectKey,
    sha256: sha256(bytes),
    sizeBytes: bytes.length,
  };
  const plan = {
    steps: [
      { type: "put-immutable-bundle-object", ...step },
      { type: "verify-immutable-bundle-object", ...step },
    ],
  };
  const objects = new Map();
  let conditionalPuts = 0;
  let fullReads = 0;
  const client = {
    async putObjectIfAbsent(key, body) {
      conditionalPuts += 1;
      if (objects.has(key)) return false;
      objects.set(key, Buffer.from(body));
      return true;
    },
    async readObject(key) {
      fullReads += 1;
      return objects.has(key) ? { exists: true, body: Buffer.from(objects.get(key)) } : { exists: false };
    },
  };

  await publishImmutableObjectPlan({ plan, root: workspace, client });
  assert.equal(conditionalPuts, 1);
  assert.equal(fullReads, 1);
  assert.deepEqual(objects.get(objectKey), bytes);

  await publishImmutableObjectPlan({ plan, root: workspace, client });
  assert.equal(conditionalPuts, 2);
  assert.equal(fullReads, 3, "existing bytes are read once for collision proof and once for final verification");

  objects.set(objectKey, Buffer.from("collision"));
  await assert.rejects(
    () => publishImmutableObjectPlan({ plan, root: workspace, client }),
    /immutable violation/,
  );
});

test("홈 MinIO immutable readback은 plan 크기 상한을 적용하고 불일치를 거부한다", async (t) => {
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-immutable-readback-bound-"));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const sourceBytes = Buffer.from("x");
  await writeFile(path.join(workspace, "payload.json"), sourceBytes);
  const objectKey = `server-route-bundles/v1/${"b".repeat(64)}/payload.json`;
  const captured = [];
  const client = homeObjectStorageClient({
    endpoint: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT,
    bucket: HOME_MINIO_ENV.EASYSUBWAY_DATAPACK_BUCKET,
    region: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_REGION,
    accessKey: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY,
    secretKey: HOME_MINIO_ENV.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY,
  }, {
    requestImpl: async (input) => {
      captured.push(input);
      if (input.method === "PUT") return { statusCode: 412, headers: {}, body: Buffer.alloc(0) };
      return { statusCode: 200, headers: {}, body: Buffer.from("wrong") };
    },
  });

  await assert.rejects(
    () => publishImmutableObjectPlan({
      root: workspace,
      client,
      plan: { steps: [{
        type: "put-immutable-bundle-object",
        sourcePath: "payload.json",
        objectKey,
        sha256: sha256(sourceBytes),
        sizeBytes: sourceBytes.length,
      }] },
    }),
    /exceeds bounded size|immutable violation/,
  );
  assert.equal(captured.at(-1).maxResponseBytes, 64 * 1024);

  const retainedSizeBytes = 161 * 1024 * 1024;
  await assert.rejects(
    () => publishImmutableObjectPlan({
      root: workspace,
      client,
      plan: { steps: [{
        type: "verify-immutable-bundle-object",
        sourcePath: "payload.json",
        objectKey,
        sha256: sha256(sourceBytes),
        sizeBytes: retainedSizeBytes,
      }] },
    }),
    /uploaded checksum mismatch/,
  );
  assert.equal(captured.at(-1).maxResponseBytes, retainedSizeBytes);
});

test("generic immutable publisher는 주입된 S3 SigV4 환경으로 기본 client를 생성한다", async (t) => {
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-immutable-env-"));
  t.after(async () => {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  });

  const bytes = Buffer.from("injected S3 SigV4 environment");
  await writeFile(path.join(workspace, "raw.json"), bytes);
  const objectKey = `source-raw/test/20260821/${sha256(bytes)}.json`;
  const step = {
    objectKey,
    sourcePath: "raw.json",
    sha256: sha256(bytes),
    sizeBytes: bytes.length,
  };

  const plan = {
    steps: [
      { type: "put-immutable-bundle-object", ...step },
      { type: "verify-immutable-bundle-object", ...step },
    ],
  };
  const moduleUrl = new URL("./publish-object-storage.mjs", import.meta.url).href;
  const program = `
    const { publishImmutableObjectPlan } = await import(${JSON.stringify(moduleUrl)});
    await publishImmutableObjectPlan({
      root: process.env.TEST_ROOT,
      plan: JSON.parse(process.env.TEST_PLAN),
      env: JSON.parse(process.env.TEST_INJECTED_ENV),
    });
  `;
  await execFileAsync("node", ["--input-type=module", "--eval", program], {
    env: {
      PATH: process.env.PATH ?? "",
      TEST_ROOT: workspace,
      TEST_PLAN: JSON.stringify(plan),
      TEST_INJECTED_ENV: JSON.stringify({
        EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${mock.port}`,
        EASYSUBWAY_DATAPACK_BUCKET: "testbucket",
        EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
        EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test",
        EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test",
      }),
    },
  });

  assert.deepEqual(mock.objects.get(objectKey)?.body, bytes);
});

test("게시 실행기는 동일 sha의 releases 객체 재게시를 멱등 skip하고 상이 sha는 거부한다", async () => {
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-run-"));
  try {
    await mkdir(path.join(workspace, "catalog"), { recursive: true });
    const manifestBytes = Buffer.from(JSON.stringify({ ok: 1 }));
    const bindingBytes = Buffer.from(JSON.stringify({ request: "request-2057" }));
    await writeFile(path.join(workspace, "catalog", "current.json"), manifestBytes);
    await writeFile(path.join(workspace, "catalog", "release-request-binding.json"), bindingBytes);
    const plan = {
      schemaVersion: 2,
      mode: "object-storage-preflight",
      manifestObjectKey: "catalog/current.json",
      steps: [
        { type: "put-release-manifest-object", sourcePath: "catalog/current.json",
          objectKey: "catalog/releases/5.json", sha256: sha256(manifestBytes),
          sizeBytes: manifestBytes.length, packCount: 1, immutable: true },
        { type: "verify-release-manifest-object", objectKey: "catalog/releases/5.json",
          sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1, immutable: true },
        { type: "put-release-request-binding-object", sourcePath: "catalog/release-request-binding.json",
          objectKey: `catalog/release-requests/${"a".repeat(64)}.json`, sha256: sha256(bindingBytes),
          sizeBytes: bindingBytes.length, immutable: true },
        { type: "verify-release-request-binding-object",
          objectKey: `catalog/release-requests/${"a".repeat(64)}.json`, sha256: sha256(bindingBytes),
          sizeBytes: bindingBytes.length, immutable: true },
        { type: "put-manifest-object", sourcePath: "catalog/current.json",
          objectKey: "catalog/current.json", sha256: sha256(manifestBytes),
          sizeBytes: manifestBytes.length, packCount: 1 },
        { type: "verify-manifest-object", objectKey: "catalog/current.json",
          sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1 },
      ],
    };
    const planPath = path.join(workspace, "plan.json");
    await writeFile(planPath, JSON.stringify(plan));

    // 1회차: 정상 게시.
    await runPublishSigned(planPath, workspace, mock.port);
    assert.ok(mock.objects.has("catalog/releases/5.json"));
    assert.ok(mock.objects.has(`catalog/release-requests/${"a".repeat(64)}.json`));

    // 2회차: 동일 바이트 재게시 → 멱등 성공(에러 없음).
    await runPublishSigned(planPath, workspace, mock.port);
    assert.equal(
      mock.conditionalPutAttempts.get(`catalog/release-requests/${"a".repeat(64)}.json`),
      2,
      "immutable binding은 매번 atomic conditional create를 사용해야 한다",
    );

    // 상이 바이트를 같은 seq로: releases/5.json에 다른 sha를 심어두고 재실행 → 거부.
    mock.objects.set("catalog/releases/5.json", { body: Buffer.from("different"), sha256: sha256(Buffer.from("different")), cacheControl: "public, max-age=31536000, immutable" });
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /immutable violation/);
  } finally {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("signed 클라이언트는 releases 객체 불변 제약과 멱등 skip을 올바르게 수행한다", async () => {
  const mock = await startMockStorage();
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-signed-"));
  // signed mode에서 objectUrl은 /<bucket>/<key> 경로를 구성하므로
  // mock은 "testbucket/catalog/releases/5.json" 키로 저장한다.
  const BUCKET_KEY = "testbucket/catalog/releases/5.json";
  const BINDING_KEY = `testbucket/catalog/release-requests/${"a".repeat(64)}.json`;
  try {
    await mkdir(path.join(workspace, "catalog"), { recursive: true });
    const manifestBytes = Buffer.from(JSON.stringify({ signed: true }));
    const bindingBytes = Buffer.from(JSON.stringify({ request: "request-2057" }));
    await writeFile(path.join(workspace, "catalog", "current.json"), manifestBytes);
    await writeFile(path.join(workspace, "catalog", "release-request-binding.json"), bindingBytes);
    const plan = {
      schemaVersion: 2,
      mode: "object-storage-preflight",
      manifestObjectKey: "catalog/current.json",
      steps: [
        { type: "put-release-manifest-object", sourcePath: "catalog/current.json",
          objectKey: "catalog/releases/5.json", sha256: sha256(manifestBytes),
          sizeBytes: manifestBytes.length, packCount: 1, immutable: true },
        { type: "verify-release-manifest-object", objectKey: "catalog/releases/5.json",
          sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1, immutable: true },
        { type: "put-release-request-binding-object", sourcePath: "catalog/release-request-binding.json",
          objectKey: `catalog/release-requests/${"a".repeat(64)}.json`, sha256: sha256(bindingBytes),
          sizeBytes: bindingBytes.length, immutable: true },
        { type: "verify-release-request-binding-object",
          objectKey: `catalog/release-requests/${"a".repeat(64)}.json`, sha256: sha256(bindingBytes),
          sizeBytes: bindingBytes.length, immutable: true },
        { type: "put-manifest-object", sourcePath: "catalog/current.json",
          objectKey: "catalog/current.json", sha256: sha256(manifestBytes),
          sizeBytes: manifestBytes.length, packCount: 1 },
        { type: "verify-manifest-object", objectKey: "catalog/current.json",
          sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1 },
      ],
    };
    const planPath = path.join(workspace, "plan.json");
    await writeFile(planPath, JSON.stringify(plan));

    // 1회차: 정상 게시 — mock에 bucket 포함 경로로 저장.
    await runPublishSigned(planPath, workspace, mock.port);
    assert.ok(mock.objects.has(BUCKET_KEY), `mock에 ${BUCKET_KEY} 저장 확인`);
    assert.ok(mock.objects.has(BINDING_KEY), `mock에 ${BINDING_KEY} 저장 확인`);
    assert.equal(mock.objects.get(BUCKET_KEY).sha256, sha256(manifestBytes));

    // 2회차: 동일 sha → 멱등 skip (에러 없음).
    await runPublishSigned(planPath, workspace, mock.port);
    assert.equal(mock.conditionalPutAttempts.get(BINDING_KEY), 2);

    // metadata가 원래 checksum을 주장해도 실제 immutable binding body가 바뀌면 거부한다.
    mock.objects.set(BINDING_KEY, {
      body: Buffer.from(JSON.stringify({ request: "request-9999" })),
      sha256: sha256(bindingBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /immutable violation|checksum mismatch/);
    mock.objects.set(BINDING_KEY, {
      body: bindingBytes,
      sha256: sha256(bindingBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });

    // 상이 바이트를 같은 seq로 심은 뒤 재실행 → immutable violation 거부.
    const differentBytes = Buffer.from("completely-different-content");
    mock.objects.set(BUCKET_KEY, {
      body: differentBytes,
      sha256: sha256(differentBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /immutable violation/);
  } finally {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("raw source 객체는 조건부 생성 후 전체 바이트로 재검증한다", async () => {
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-source-raw-"));
  const objectKey = `source-raw/kric-subway-timetable/20260809/${"d".repeat(64)}.json`;
  try {
    const rawBytes = Buffer.from(JSON.stringify({ artifactKind: "kric-line4-timetable-collection" }));
    await writeFile(path.join(workspace, "raw.json"), rawBytes);
    const step = {
      sourcePath: "raw.json",
      objectKey,
      sha256: sha256(rawBytes),
      sizeBytes: rawBytes.length,
      immutable: true,
    };
    const planPath = path.join(workspace, "plan.json");
    await writeFile(planPath, JSON.stringify({
      schemaVersion: 2,
      mode: "object-storage-preflight",
      steps: [
        { ...step, type: "put-source-raw-object" },
        { ...step, sourcePath: undefined, type: "verify-source-raw-object" },
      ],
    }));

    await runPublishSigned(planPath, workspace, mock.port);
    assert.deepEqual(mock.objects.get(objectKey)?.body, rawBytes);
    assert.equal(mock.conditionalPutAttempts.get(objectKey), 1);

    await runPublishSigned(planPath, workspace, mock.port);
    assert.equal(mock.conditionalPutAttempts.get(objectKey), 2);

    mock.objects.set(objectKey, {
      body: Buffer.from("different"),
      sha256: sha256(rawBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /immutable violation|checksum mismatch/);
  } finally {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("raw source 객체는 exact bytes를 create-new로만 내려받는다", async () => {
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "fetch-source-raw-"));
  const outside = await mkdtemp(path.join(tmpdir(), "fetch-source-outside-"));
  const objectKey = `source-raw/kric-subway-timetable/20260809/${"d".repeat(64)}.json`;
  const destinationPath = "download/kric.json";
  try {
    const rawBytes = Buffer.from(JSON.stringify({
      artifactKind: "kric-line4-timetable-collection",
      sourceSnapshotId: "kric-subway-timetable-line4-pilot-20260809",
    }));
    mock.objects.set(objectKey, {
      body: rawBytes,
      sha256: sha256(rawBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });
    await mkdir(path.join(workspace, "download"), { recursive: true });
    const planPath = path.join(workspace, "plan.json");
    const step = {
      type: "fetch-source-raw-object",
      objectKey,
      destinationPath,
      sha256: sha256(rawBytes),
      sizeBytes: rawBytes.length,
      immutable: true,
    };
    await writeFile(planPath, JSON.stringify({
      schemaVersion: 2,
      mode: "object-storage-preflight",
      steps: [step],
    }));

    await runPublishSigned(planPath, workspace, mock.port);
    assert.deepEqual(await readFile(path.join(workspace, destinationPath)), rawBytes);

    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /exist|create-new|EEXIST/i);
    assert.deepEqual(await readFile(path.join(workspace, destinationPath)), rawBytes);

    await symlink(outside, path.join(workspace, "download", "escape"), "dir");
    await writeFile(planPath, JSON.stringify({ schemaVersion: 2, mode: "object-storage-preflight",
      steps: [{ ...step, destinationPath: "download/escape/kric.json" }] }));
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /symlink/);
    await assert.rejects(readFile(path.join(outside, "kric.json")), { code: "ENOENT" });

    const mismatchPath = "download/mismatch.json";
    mock.objects.set(objectKey, {
      body: Buffer.from("different"),
      sha256: sha256(rawBytes),
      cacheControl: "public, max-age=31536000, immutable",
    });
    await writeFile(planPath, JSON.stringify({
      schemaVersion: 2,
      mode: "object-storage-preflight",
      steps: [{ ...step, destinationPath: mismatchPath }],
    }));
    await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /size mismatch|checksum mismatch/);
    await assert.rejects(readFile(path.join(workspace, mismatchPath)), { code: "ENOENT" });
  } finally {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("게시 실행기는 current=max-age=60, releases=immutable Cache-Control을 PUT에 부여한다", async () => {
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-cc-"));
  try {
    await mkdir(path.join(workspace, "catalog"), { recursive: true });
    const manifestBytes = Buffer.from(JSON.stringify({ ok: 2 }));
    await writeFile(path.join(workspace, "catalog", "current.json"), manifestBytes);
    const step = (type, objectKey) => ({ type, sourcePath: "catalog/current.json", objectKey,
      sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1, immutable: type.includes("release") });
    const plan = { schemaVersion: 2, mode: "object-storage-preflight", manifestObjectKey: "catalog/current.json",
      steps: [
        step("put-release-manifest-object", "catalog/releases/9.json"),
        { type: "verify-release-manifest-object", objectKey: "catalog/releases/9.json", sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1, immutable: true },
        step("put-manifest-object", "catalog/current.json"),
        { type: "verify-manifest-object", objectKey: "catalog/current.json", sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length, packCount: 1 },
      ] };
    const planPath = path.join(workspace, "plan.json");
    await writeFile(planPath, JSON.stringify(plan));

    await runPublishSigned(planPath, workspace, mock.port);

    assert.equal(mock.objects.get("catalog/current.json").cacheControl, "public, max-age=60");
    assert.equal(mock.objects.get("catalog/releases/9.json").cacheControl, "public, max-age=31536000, immutable");
  } finally {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("homeObjectStorageClient는 소용량 404 XML 오류 본문을 허용하고 200 초과·스트림 절단은 fail-closed로 거부한다", async (t) => {
  const s3NotFoundBody = `<?xml version="1.0" encoding="UTF-8"?><Error><Code>NoSuchKey</Code><Message>The key 'candidate-inputs/sha256/${"0".repeat(64)}' was not found</Message></Error>`;
  const boundServer = createServer((req, res) => {
    const key = decodeURIComponent(req.url.replace(/^\/easysubway-datapacks\//u, ""));
    if (key === "small-missing") {
      res.writeHead(404, { "content-type": "application/xml", "content-length": String(Buffer.byteLength(s3NotFoundBody)) });
      res.end(s3NotFoundBody);
      return;
    }
    if (key === "small-oversized-200") {
      const oversize = Buffer.alloc(128, 0x78);
      res.writeHead(200, { "content-length": String(oversize.length) });
      res.end(oversize);
      return;
    }
    if (key === "huge-error-404") {
      const huge = Buffer.alloc(70 * 1024, 0x65);
      res.writeHead(404, { "content-length": String(huge.length) });
      res.end(huge);
      return;
    }
    if (key === "truncated-200") {
      res.writeHead(200, { "content-length": "10000" });
      res.write("partial");
      setTimeout(() => res.socket.destroy(), 20);
      return;
    }
    res.writeHead(200, { "content-length": "0" });
    res.end();
  });
  await new Promise((resolve) => boundServer.listen(0, "127.0.0.1", resolve));
  t.after(() => boundServer.close());

  const boundClient = homeObjectStorageClient({
    endpoint: `http://127.0.0.1:${boundServer.address().port}`,
    bucket: "easysubway-datapacks",
    region: "us-east-1",
    accessKey: "home-access",
    secretKey: "home-secret",
  }, { includeErrorBody: false });

  assert.deepEqual(await boundClient.readObject("small-missing", { maxResponseBytes: 50 }), { exists: false });
  await assert.rejects(
    () => boundClient.readObject("small-oversized-200", { maxResponseBytes: 50 }),
    /exceeds bounded size/u,
  );
  await assert.rejects(
    () => boundClient.readObject("huge-error-404", { maxResponseBytes: 50 }),
    /exceeds maximum size/u,
  );
  await assert.rejects(
    () => boundClient.readObject("truncated-200", { maxResponseBytes: 10_000 }),
    /truncated|ECONNRESET|aborted/u,
  );
});

test("가변 팩 키에는 immutable 캐시를 금지하고 콘텐츠 해시 팩 키만 immutable + 조건부 생성으로 게시한다", async (t) => {
  const { cacheControlForKey } = await import("./publish-object-storage.mjs");
  const {
    contentAddressedPackPath,
    contentAddressedPackUrl,
    isContentAddressedPackKey,
    isMutablePackKey,
    stagedPackPath,
    validatePackUrlMatchesStagedPath,
  } = await import("./lib/manifest-validation.mjs");

  const packBytes = Buffer.from("content-addressed-production-pack-bytes");
  const packSha = sha256(packBytes);
  const hashedKey = contentAddressedPackPath({ id: "nationwide", version: "1" }, packSha);
  assert.equal(hashedKey, `catalog/nationwide-v1-${packSha.slice(0, 16)}.sqlite.gz`);
  assert.equal(isContentAddressedPackKey(hashedKey), true);
  assert.equal(isMutablePackKey(hashedKey), false);
  assert.equal(cacheControlForKey(hashedKey), "public, max-age=31536000, immutable");

  // 가변 URL(해시 없음)은 절대 immutable이 되어서는 안 된다.
  assert.equal(isMutablePackKey("catalog/nationwide-v1.sqlite.gz"), true);
  assert.equal(isContentAddressedPackKey("catalog/nationwide-v1.sqlite.gz"), false);
  assert.equal(cacheControlForKey("catalog/nationwide-v1.sqlite.gz"), "public, max-age=60, must-revalidate");
  assert.equal(cacheControlForKey("catalog/current.json"), "public, max-age=60");

  const hashedUrl = contentAddressedPackUrl(
    "https://datapack.aquilaxk.site/catalog/nationwide-v1.sqlite.gz",
    { id: "nationwide", version: "1" },
    packSha,
  );
  assert.equal(hashedUrl, `https://datapack.aquilaxk.site/${hashedKey}`);
  assert.equal(stagedPackPath({ id: "nationwide", version: "1", url: hashedUrl }), hashedKey);
  validatePackUrlMatchesStagedPath(hashedUrl, { id: "nationwide", version: "1", sha256: packSha }, "pack.url");
  assert.throws(
    () => validatePackUrlMatchesStagedPath(hashedUrl, { id: "nationwide", version: "1", sha256: "0".repeat(64) }, "pack.url"),
    /content hash suffix .* does not match pack\.sha256/u,
  );

  // 실제 publish-object-storage.mjs가 콘텐츠 해시 팩을 conditional create(If-None-Match: *) + immutable 헤더로 올리고
  // 동일 바이트 재게시는 멱등 통과, 변조 바이트 충돌은 immutable violation으로 거부한다.
  const mock = await startMockStorage({ stripBucket: true });
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-hashed-pack-"));
  t.after(async () => {
    mock.server.close();
    await rm(workspace, { recursive: true, force: true });
  });

  await mkdir(path.join(workspace, "catalog"), { recursive: true });
  await writeFile(path.join(workspace, hashedKey), packBytes);
  const manifestBytes = Buffer.from(JSON.stringify({
    packs: [{ id: "nationwide", version: "1", url: hashedUrl, sha256: packSha, sizeBytes: packBytes.length }],
  }));
  await writeFile(path.join(workspace, "catalog/current.json"), manifestBytes);
  const plan = {
    schemaVersion: 2,
    mode: "object-storage-preflight",
    manifestObjectKey: "catalog/current.json",
    steps: [
      { type: "put-pack-object", sourcePath: hashedKey, objectKey: hashedKey, sha256: packSha, sizeBytes: packBytes.length, immutable: true },
      { type: "verify-pack-object", objectKey: hashedKey, sha256: packSha, sizeBytes: packBytes.length, immutable: true },
      { type: "put-manifest-object", sourcePath: "catalog/current.json", objectKey: "catalog/current.json", sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length },
      { type: "verify-manifest-object", objectKey: "catalog/current.json", sha256: sha256(manifestBytes), sizeBytes: manifestBytes.length },
    ],
  };
  const planPath = path.join(workspace, "plan.json");
  await writeFile(planPath, JSON.stringify(plan));

  await runPublishSigned(planPath, workspace, mock.port);
  assert.equal(mock.objects.get(hashedKey)?.cacheControl, "public, max-age=31536000, immutable");
  assert.equal(mock.objects.get("catalog/current.json")?.cacheControl, "public, max-age=60");
  assert.equal(mock.conditionalPutAttempts.get(hashedKey), 1);

  // 동일 바이트 재게시 -> 멱등 성공.
  await runPublishSigned(planPath, workspace, mock.port);
  assert.equal(mock.conditionalPutAttempts.get(hashedKey), 2);

  // 기존 객체가 다른 바이트로 오염되어 있으면 immutable violation으로 fail-closed.
  mock.objects.set(hashedKey, { body: Buffer.from("tampered"), sha256: sha256(Buffer.from("tampered")), cacheControl: "public, max-age=31536000, immutable" });
  await assert.rejects(runPublishSigned(planPath, workspace, mock.port), /immutable violation/u);

  // create-publish-plan.mjs는 가변(비해시) 운영 팩 URL로 게시 계획을 만드는 것을 거부한다.
  const mutableManifestPath = path.join(workspace, "mutable-manifest.json");
  await writeFile(path.join(workspace, "catalog/nationwide-v1.sqlite.gz"), packBytes);
  await writeFile(mutableManifestPath, JSON.stringify({
    packs: [{
      id: "nationwide",
      version: "1",
      artifactKind: "production",
      url: "https://datapack.aquilaxk.site/catalog/nationwide-v1.sqlite.gz",
      sha256: packSha,
      sizeBytes: packBytes.length,
    }],
  }));
  await assert.rejects(
    execFileAsync(process.execPath, [
      "tools/datapack/create-publish-plan.mjs",
      "--manifest", mutableManifestPath,
      "--root", workspace,
      "--output", path.join(workspace, "mutable-plan.json"),
    ]),
    /production pack objectKey must be content-addressed/u,
  );
});

test("put-manifest-object는 expectedPreviousSha256/ETag CAS 가드로 동시 발행 덮어쓰기를 fail-closed로 차단한다", async (t) => {
  const objects = new Map();
  let putCalls = 0;
  let forceMissingEtag = false;
  let forceConflict412 = false;
  const server = createServer((req, res) => {
    const key = decodeURIComponent(req.url.replace(/^\/testbucket\//, ""));
    if (req.method === "PUT") {
      putCalls += 1;
      if (forceConflict412) {
        res.statusCode = 412;
        res.end();
        return;
      }
      if (req.headers["if-none-match"] === "*" && objects.has(key)) {
        res.statusCode = 412;
        res.end();
        return;
      }
      if (req.headers["if-match"]) {
        const current = objects.get(key);
        if (!current || current.etag !== req.headers["if-match"]) {
          res.statusCode = 412;
          res.end();
          return;
        }
      }
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const digest = sha256(body);
        objects.set(key, {
          body,
          sha256: digest,
          etag: `"${digest.slice(0, 16)}"`,
          cacheControl: req.headers["cache-control"],
        });
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    const found = objects.get(key);
    if (!found) { res.statusCode = 404; res.end(); return; }
    if (found.cacheControl) res.setHeader("cache-control", found.cacheControl);
    res.setHeader("content-length", String(found.body.length));
    res.setHeader("x-amz-meta-sha256", found.sha256);
    if (!forceMissingEtag) res.setHeader("etag", found.etag);
    res.statusCode = 200;
    res.end(req.method === "HEAD" ? undefined : found.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const workspace = await mkdtemp(path.join(tmpdir(), "publish-manifest-cas-"));
  t.after(async () => {
    server.close();
    await rm(workspace, { recursive: true, force: true });
  });

  const port = server.address().port;
  await mkdir(path.join(workspace, "catalog"), { recursive: true });
  const m1 = Buffer.from(JSON.stringify({ releaseSequence: 1, packs: [] }));
  const m2 = Buffer.from(JSON.stringify({ releaseSequence: 2, packs: [] }));
  const m1Sha = sha256(m1);
  const m2Sha = sha256(m2);
  const writePlan = async (bytes, expectedPreviousSha256) => {
    await writeFile(path.join(workspace, "catalog/current.json"), bytes);
    const planPath = path.join(workspace, "plan.json");
    await writeFile(planPath, JSON.stringify({
      schemaVersion: 2,
      mode: "object-storage-preflight",
      manifestObjectKey: "catalog/current.json",
      steps: [
        {
          type: "put-manifest-object",
          sourcePath: "catalog/current.json",
          objectKey: "catalog/current.json",
          sha256: sha256(bytes),
          sizeBytes: bytes.length,
          ...(expectedPreviousSha256 !== undefined ? { expectedPreviousSha256 } : {}),
        },
        {
          type: "verify-manifest-object",
          objectKey: "catalog/current.json",
          sha256: sha256(bytes),
          sizeBytes: bytes.length,
        },
      ],
    }));
    return planPath;
  };

  // (1) 최초 발행(absent / null) -> If-None-Match: * 성공
  const initialPlan = await writePlan(m1, null);
  await runPublishSigned(initialPlan, workspace, port);
  assert.equal(objects.get("catalog/current.json")?.sha256, m1Sha);

  // (2) 이미 객체가 있는데 expectedPreviousSha256=null -> 412 차단
  await assert.rejects(() => runPublishSigned(initialPlan, workspace, port), /CAS precondition failed/u);

  // (3) expectedPreviousSha256 불일치 -> PUT 호출 전에 사전 차단
  const putsBeforeMismatch = putCalls;
  const mismatchPlan = await writePlan(m2, "f".repeat(64));
  await assert.rejects(() => runPublishSigned(mismatchPlan, workspace, port), /expected previous sha256/u);
  assert.equal(putCalls, putsBeforeMismatch);

  // (4) GET 응답에 ETag 누락 -> PUT 호출 전에 fail-closed 차단
  forceMissingEtag = true;
  const validCasPlan = await writePlan(m2, m1Sha);
  await assert.rejects(() => runPublishSigned(validCasPlan, workspace, port), /missing ETag/u);
  forceMissingEtag = false;
  assert.equal(putCalls, putsBeforeMismatch);

  // (5) 서버 412 충돌 -> 동시 발행 보존 fail-closed 차단
  forceConflict412 = true;
  await assert.rejects(() => runPublishSigned(validCasPlan, workspace, port), /concurrent publish preserved/u);
  forceConflict412 = false;
  assert.equal(objects.get("catalog/current.json")?.sha256, m1Sha);

  // (6) 정상 CAS 스왑(m1 -> m2) 및 CLI --expected-current-sha256
  await runPublishSigned(validCasPlan, workspace, port);
  assert.equal(objects.get("catalog/current.json")?.sha256, m2Sha);

  const cliPlan = await writePlan(m1, undefined);
  await runPublishSigned(cliPlan, workspace, port, ["--expected-current-sha256", m2Sha]);
  assert.equal(objects.get("catalog/current.json")?.sha256, m1Sha);

  // (7) S3 SigV4(signed/home MinIO 동형 경로) CAS 스왑(m1 -> m2) 및 불일치 차단
  const signedObjects = new Map();
  const signedServer = createServer((req, res) => {
    const key = decodeURIComponent(req.url.replace(/^\/testbucket\//, ""));
    if (req.method === "PUT") {
      if (req.headers["if-none-match"] === "*" && signedObjects.has(key)) {
        res.statusCode = 412;
        res.end();
        return;
      }
      if (req.headers["if-match"] && signedObjects.get(key)?.etag !== req.headers["if-match"]) {
        res.statusCode = 412;
        res.end();
        return;
      }
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const digest = sha256(body);
        signedObjects.set(key, {
          body,
          sha256: digest,
          etag: `"${digest.slice(0, 16)}"`,
          cacheControl: req.headers["cache-control"],
        });
        res.statusCode = 200;
        res.end();
      });
      return;
    }
    const found = signedObjects.get(key);
    if (!found) { res.statusCode = 404; res.end(); return; }
    if (found.cacheControl) res.setHeader("cache-control", found.cacheControl);
    res.setHeader("content-length", String(found.body.length));
    res.setHeader("x-amz-meta-sha256", found.sha256);
    res.setHeader("etag", found.etag);
    res.statusCode = 200;
    res.end(req.method === "HEAD" ? undefined : found.body);
  });
  await new Promise((resolve) => signedServer.listen(0, "127.0.0.1", resolve));
  t.after(() => signedServer.close());
  const signedInitialPlan = await writePlan(m1, null);
  await runPublishSigned(signedInitialPlan, workspace, signedServer.address().port);
  assert.equal(signedObjects.get("catalog/current.json")?.sha256, m1Sha);
  const signedSwapPlan = await writePlan(m2, m1Sha);
  await runPublishSigned(signedSwapPlan, workspace, signedServer.address().port);
  assert.equal(signedObjects.get("catalog/current.json")?.sha256, m2Sha);
  await assert.rejects(
    () => runPublishSigned(signedSwapPlan, workspace, signedServer.address().port),
    /expected previous sha256/u,
  );
});

test("homeObjectStorageClient.verifyObject는 크기·해시와 함께 Cache-Control 헤더 일치를 검증한다", async () => {
  const manifestBytes = Buffer.from(JSON.stringify({ releaseSequence: 42 }));
  const manifestStep = { sizeBytes: manifestBytes.length, sha256: sha256(manifestBytes) };
  const releaseBytes = Buffer.from(JSON.stringify({ releaseSequence: 42, immutable: true }));
  const releaseStep = { sizeBytes: releaseBytes.length, sha256: sha256(releaseBytes) };

  const responses = new Map([
    ["catalog/current.json", { statusCode: 200, headers: { "cache-control": "public, max-age=60" }, body: manifestBytes }],
    ["catalog/releases/42.json", { statusCode: 200, headers: { "cache-control": "public, max-age=31536000, immutable" }, body: releaseBytes }],
  ]);

  const client = homeObjectStorageClient({
    endpoint: "http://127.0.0.1:19000",
    bucket: "easysubway-datapacks",
    region: "us-east-1",
    accessKey: "home-key",
    secretKey: "home-secret",
  }, {
    requestImpl: async ({ key }) => responses.get(key) ?? { statusCode: 404, headers: {}, body: Buffer.alloc(0) },
  });

  await client.verifyObject("catalog/current.json", manifestStep);
  await client.verifyObject("catalog/releases/42.json", releaseStep);

  // Cache-Control 누락은 fail-closed 차단한다.
  responses.set("catalog/current.json", { statusCode: 200, headers: {}, body: manifestBytes });
  await assert.rejects(
    () => client.verifyObject("catalog/current.json", manifestStep),
    /cache-control mismatch/u,
  );

  // 잘못된 Cache-Control(예: current.json에 immutable 설정)은 fail-closed 차단한다.
  responses.set("catalog/current.json", {
    statusCode: 200,
    headers: { "cache-control": "public, max-age=31536000, immutable" },
    body: manifestBytes,
  });
  await assert.rejects(
    () => client.verifyObject("catalog/current.json", manifestStep),
    /cache-control mismatch/u,
  );
});
