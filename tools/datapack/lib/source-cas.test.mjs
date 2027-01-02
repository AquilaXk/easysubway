import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";

import { sha256 } from "../../lib/hash.mjs";
import {
  SECONDARY_CAS_DIR_ENV,
  SECONDARY_CAS_ENV_PREFIX,
  SOURCE_CAS_ERROR_CODES,
  SourceCasError,
  assertSafeRelativeCasPath,
  buildSourceCasManifestPointer,
  getSourceCasObject,
  hydrateSourceCasManifest,
  localDirSourceCasClient,
  objectStorageClientFromEnv,
  parseSourceCasObjectKey,
  putSourceCasObject,
  secondarySourceCasClientFromEnv,
  sourceCasObjectKey,
  syncPrimaryToSecondaryCas,
  verifyAndRestoreSourceCasManifest,
  verifyLocalSourceCasDir,
} from "./source-cas.mjs";

function createMemoryStorageClient() {
  const objects = new Map();
  let putCalls = 0;
  return {
    objects,
    get putCalls() {
      return putCalls;
    },
    async putObjectIfAbsent(key, body) {
      putCalls += 1;
      if (objects.has(key)) return false;
      objects.set(key, Buffer.from(body));
      return true;
    },
    async readObject(key, { maxResponseBytes } = {}) {
      if (!objects.has(key)) return { exists: false };
      const body = Buffer.from(objects.get(key));
      if (maxResponseBytes !== undefined && body.byteLength > maxResponseBytes) {
        throw new Error(`${key} GET response exceeds bounded size`);
      }
      return { exists: true, body };
    },
  };
}

test("putSourceCasObject + getSourceCasObject round-trips deterministically with Zstd and idempotent dedup", async () => {
  const client = createMemoryStorageClient();
  const payload = Buffer.from(JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `station-${i}` })) }));
  const expectedDigest = sha256(payload);

  const first = await putSourceCasObject({ client, payloadBytes: payload, compression: "zst" });
  assert.equal(first.created, true);
  assert.equal(first.objectKey, `source-cas/sha256/${expectedDigest}.json.zst`);
  assert.equal(first.payloadSha256, expectedDigest);
  assert.equal(first.payloadByteLength, payload.byteLength);
  assert.ok(first.storedByteLength < payload.byteLength);

  // Idempotent second put reuses existing object and verifies payload SHA-256
  const second = await putSourceCasObject({ client, payloadBytes: payload, compression: "zst" });
  assert.equal(second.created, false);
  assert.equal(second.objectKey, first.objectKey);
  assert.equal(second.storedSha256, first.storedSha256);

  const fetched = await getSourceCasObject({ client, expectedSha256: expectedDigest, compression: "zst" });
  assert.equal(fetched.exists, true);
  assert.equal(fetched.payloadSha256, expectedDigest);
  assert.equal(fetched.payloadBytes.equals(payload), true);

  // Raw binary mode (.bin)
  const binPut = await putSourceCasObject({ client, payloadBytes: payload, compression: "bin" });
  assert.equal(binPut.objectKey, `source-cas/sha256/${expectedDigest}.bin`);
  const binGet = await getSourceCasObject({ client, expectedSha256: expectedDigest, compression: "bin" });
  assert.equal(binGet.exists, true);
  assert.equal(binGet.payloadBytes.equals(payload), true);

  const pointer = buildSourceCasManifestPointer({
    sourceId: "busan-transportation-timetable",
    snapshotId: "busan-transportation-timetable-20261227",
    capturedAt: "2026-12-27T00:00:00.000Z",
    freshUntil: "2026-12-28T00:00:00.000Z",
    casDescriptor: first,
    rowsSha256: expectedDigest,
    rowCount: 200,
  });
  assert.equal(pointer.casObjectKey, first.objectKey);
  assert.equal(pointer.payloadSha256, expectedDigest);
});

test("source-cas fails closed on tampering, collisions, decompression bombs, size caps, and missing MinIO config", async () => {
  const client = createMemoryStorageClient();
  const payload = Buffer.from('{"rows":[{"station":"seoul"}]}');
  const digest = sha256(payload);
  const key = sourceCasObjectKey(digest, { compression: "zst" });

  // Missing object returns { exists: false }
  const missing = await getSourceCasObject({ client, expectedSha256: digest });
  assert.equal(missing.exists, false);

  // Tampered object in storage -> DIGEST_MISMATCH on get & IMMUTABLE_COLLISION on put
  client.objects.set(key, zstdCompressSync(Buffer.from('{"rows":[{"station":"tampered"}]}')));
  await assert.rejects(
    () => getSourceCasObject({ client, expectedSha256: digest }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
  );
  await assert.rejects(
    () => putSourceCasObject({ client, payloadBytes: payload }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.IMMUTABLE_COLLISION,
  );

  // Decompression bomb -> rejected by maxPayloadBytes
  const bombPlain = Buffer.alloc(512 * 1024, 0x41);
  const bombDigest = sha256(bombPlain);
  const bombKey = sourceCasObjectKey(bombDigest, { compression: "zst" });
  client.objects.set(bombKey, zstdCompressSync(bombPlain));
  await assert.rejects(
    () => getSourceCasObject({ client, expectedSha256: bombDigest, maxPayloadBytes: 4096 }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
  );

  // Payload cap exceeded on put -> PAYLOAD_LIMIT_EXCEEDED
  await assert.rejects(
    () => putSourceCasObject({ client, payloadBytes: Buffer.alloc(1024, 0x42), maxPayloadBytes: 512 }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
  );

  // Missing MinIO env -> HOME_MINIO_CAS_NOT_CONFIGURED
  await assert.rejects(
    () => putSourceCasObject({ env: {}, payloadBytes: payload }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.NOT_CONFIGURED,
  );

  // Invalid digest -> INVALID_INPUT
  assert.throws(
    () => sourceCasObjectKey("not-a-sha256"),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
  );
});

test("objectStorageClientFromEnv validates prefixed secondary env fail-closed and rejects insecure endpoints", () => {
  // Unconfigured returns null
  assert.equal(objectStorageClientFromEnv({}, SECONDARY_CAS_ENV_PREFIX), null);
  assert.equal(secondarySourceCasClientFromEnv({}), null);

  // Valid HTTPS secondary backup config returns client
  const httpsClient = secondarySourceCasClientFromEnv({
    EASYSUBWAY_CAS_SECONDARY_ENDPOINT: "https://backup-s3.example.com",
    EASYSUBWAY_CAS_SECONDARY_BUCKET: "easysubway-cas-backup",
    EASYSUBWAY_CAS_SECONDARY_REGION: "ap-northeast-2",
    EASYSUBWAY_CAS_SECONDARY_ACCESS_KEY: "ak-secondary",
    EASYSUBWAY_CAS_SECONDARY_SECRET_KEY: "sk-secondary",
  });
  assert.equal(typeof httpsClient?.putObjectIfAbsent, "function");
  assert.equal(typeof httpsClient?.readObject, "function");

  // Valid private home MinIO relay HTTP config returns client
  const relayClient = objectStorageClientFromEnv(
    {
      CUSTOM_CAS_ENDPOINT: "http://127.0.0.1:19000",
      CUSTOM_CAS_BUCKET: "backup-bucket",
      CUSTOM_CAS_REGION: "us-east-1",
      CUSTOM_CAS_ACCESS_KEY: "ak",
      CUSTOM_CAS_SECRET_KEY: "sk",
    },
    "CUSTOM_CAS",
  );
  assert.equal(typeof relayClient?.putObjectIfAbsent, "function");

  // Partial config fails closed
  assert.throws(
    () => secondarySourceCasClientFromEnv({ EASYSUBWAY_CAS_SECONDARY_ENDPOINT: "https://backup-s3.example.com" }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
  );

  // Plaintext public HTTP rejected
  assert.throws(
    () => secondarySourceCasClientFromEnv({
      EASYSUBWAY_CAS_SECONDARY_ENDPOINT: "http://public-s3.example.com",
      EASYSUBWAY_CAS_SECONDARY_BUCKET: "easysubway-cas-backup",
      EASYSUBWAY_CAS_SECONDARY_REGION: "ap-northeast-2",
      EASYSUBWAY_CAS_SECONDARY_ACCESS_KEY: "ak",
      EASYSUBWAY_CAS_SECONDARY_SECRET_KEY: "sk",
    }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
  );

  // Embedded credentials or path in endpoint rejected
  assert.throws(
    () => secondarySourceCasClientFromEnv({
      EASYSUBWAY_CAS_SECONDARY_ENDPOINT: "https://user:pass@backup-s3.example.com",
      EASYSUBWAY_CAS_SECONDARY_BUCKET: "easysubway-cas-backup",
      EASYSUBWAY_CAS_SECONDARY_REGION: "ap-northeast-2",
      EASYSUBWAY_CAS_SECONDARY_ACCESS_KEY: "ak",
      EASYSUBWAY_CAS_SECONDARY_SECRET_KEY: "sk",
    }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
  );

  // Missing secondary env when invoked with envPrefix fails closed with SECONDARY_NOT_CONFIGURED
  return assert.rejects(
    () => getSourceCasObject({ env: {}, envPrefix: SECONDARY_CAS_ENV_PREFIX, expectedSha256: "a".repeat(64) }),
    (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.SECONDARY_NOT_CONFIGURED,
  );
});

test("verifyAndRestoreSourceCasManifest restores canonicalPath + aliasPaths with 100% SHA-256 verification and fails closed on traversal/size/tamper", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "source-cas-restore-"));
  try {
    const client = createMemoryStorageClient();
    const payloadA = Buffer.from(JSON.stringify({ sourceId: "src-a", rows: [1, 2, 3] }));
    const payloadB = Buffer.from(JSON.stringify({ sourceId: "src-b", rows: ["x", "y"] }));
    const descA = await putSourceCasObject({ client, payloadBytes: payloadA, compression: "zst" });
    const descB = await putSourceCasObject({ client, payloadBytes: payloadB, compression: "zst" });

    const manifest = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-sync-manifest",
      mode: "upload",
      compression: "zst",
      summary: { scannedFiles: 3, uniquePayloads: 2 },
      objects: [
        {
          payloadSha256: descA.payloadSha256,
          casObjectKey: descA.objectKey,
          compression: "zst",
          payloadByteLength: descA.payloadByteLength,
          canonicalPath: "a-canonical.json",
          aliasPaths: ["nested/a-alias.json"],
        },
        {
          payloadSha256: descB.payloadSha256,
          casObjectKey: descB.objectKey,
          compression: "zst",
          payloadByteLength: descB.payloadByteLength,
          canonicalPath: "b-only.json",
          aliasPaths: [],
        },
      ],
    };

    const restoreDir = path.join(dir, "clean-restore");
    const result = await verifyAndRestoreSourceCasManifest({ manifest, client, restoreDir });
    assert.equal(result.verifiedObjects, 2);
    assert.equal(result.expectedFiles, 3);
    assert.equal(result.restoredFiles, 3);
    assert.equal(result.allSha256Matched, true);
    assert.equal(readFileSync(path.join(restoreDir, "a-canonical.json")).equals(payloadA), true);
    assert.equal(readFileSync(path.join(restoreDir, "nested/a-alias.json")).equals(payloadA), true);
    assert.equal(readFileSync(path.join(restoreDir, "b-only.json")).equals(payloadB), true);

    // Non-empty restoreDir rejected fail-closed
    await assert.rejects(
      () => verifyAndRestoreSourceCasManifest({ manifest, client, restoreDir }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
    );

    // Path traversal in manifest rejected fail-closed
    assert.throws(
      () => assertSafeRelativeCasPath("../escape.json"),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
    );
    const traversalManifest = structuredClone(manifest);
    traversalManifest.objects[0].aliasPaths = ["../escape.json"];
    await assert.rejects(
      () => verifyAndRestoreSourceCasManifest({ manifest: traversalManifest, client, restoreDir: path.join(dir, "r2") }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
    );

    // Total restore byte cap exceeded fails closed
    await assert.rejects(
      () => verifyAndRestoreSourceCasManifest({
        manifest,
        client,
        restoreDir: path.join(dir, "r3"),
        maxTotalRestoreBytes: 10,
      }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
    );

    // Protected restore root overlap rejected
    const protectedRoot = path.join(dir, "protected-sources");
    mkdirSync(protectedRoot, { recursive: true });
    writeFileSync(path.join(protectedRoot, "keep.json"), "{}", "utf8");
    await assert.rejects(
      () => verifyAndRestoreSourceCasManifest({
        manifest,
        client,
        restoreDir: path.join(protectedRoot, "sub"),
        forbiddenRestoreRoots: [protectedRoot],
      }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
    );

    // Missing object in storage fails closed with MISSING_OBJECT
    client.objects.delete(descB.objectKey);
    await assert.rejects(
      () => verifyAndRestoreSourceCasManifest({ manifest, client, restoreDir: path.join(dir, "r4") }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.MISSING_OBJECT,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hydrateSourceCasManifest verifies existing files offline, hydrates only missing files, and fails closed on mismatch/symlink", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "source-cas-hydrate-"));
  try {
    const client = createMemoryStorageClient();
    const payloadA = Buffer.from(JSON.stringify({ sourceId: "alpha", rows: [1, 2] }));
    const payloadB = Buffer.from(JSON.stringify({ sourceId: "beta", rows: [3, 4] }));
    const descA = await putSourceCasObject({ client, payloadBytes: payloadA, compression: "zst" });
    const descB = await putSourceCasObject({ client, payloadBytes: payloadB, compression: "zst" });

    const manifest = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-sync-manifest",
      mode: "upload",
      compression: "zst",
      summary: { scannedFiles: 3, uniquePayloads: 2 },
      objects: [
        {
          payloadSha256: descA.payloadSha256,
          casObjectKey: descA.objectKey,
          compression: "zst",
          payloadByteLength: descA.payloadByteLength,
          canonicalPath: "a-canonical.json",
          aliasPaths: ["nested/a-alias.json"],
        },
        {
          payloadSha256: descB.payloadSha256,
          casObjectKey: descB.objectKey,
          compression: "zst",
          payloadByteLength: descB.payloadByteLength,
          canonicalPath: "b-only.json",
          aliasPaths: [],
        },
      ],
    };

    // 1. Clean targetDir hydrates all 3 files from CAS
    const targetDir = path.join(dir, "hydrated");
    const full = await hydrateSourceCasManifest({ manifest, targetDir, client });
    assert.equal(full.verifiedExistingFiles, 0);
    assert.equal(full.hydratedObjects, 2);
    assert.equal(full.hydratedFiles, 3);
    assert.equal(full.allSha256Matched, true);
    assert.equal(readFileSync(path.join(targetDir, "a-canonical.json")).equals(payloadA), true);
    assert.equal(readFileSync(path.join(targetDir, "nested/a-alias.json")).equals(payloadA), true);
    assert.equal(readFileSync(path.join(targetDir, "b-only.json")).equals(payloadB), true);

    // 2. When all files already exist with matching SHA-256, hydration succeeds with zero network/client access
    const offline = await hydrateSourceCasManifest({ manifest, targetDir, env: {} });
    assert.equal(offline.verifiedExistingFiles, 3);
    assert.equal(offline.hydratedObjects, 0);
    assert.equal(offline.hydratedFiles, 0);
    assert.equal(offline.allSha256Matched, true);

    // 3. Partial hydration restores only the missing file and verifies existing files
    rmSync(path.join(targetDir, "b-only.json"));
    const partial = await hydrateSourceCasManifest({ manifest, targetDir, client });
    assert.equal(partial.verifiedExistingFiles, 2);
    assert.equal(partial.hydratedObjects, 1);
    assert.equal(partial.hydratedFiles, 1);
    assert.equal(readFileSync(path.join(targetDir, "b-only.json")).equals(payloadB), true);

    // 4. Existing tampered file fails closed without clobbering
    writeFileSync(path.join(targetDir, "a-canonical.json"), '{"tampered":true}', "utf8");
    await assert.rejects(
      () => hydrateSourceCasManifest({ manifest, targetDir, client }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
    );

    // 5. Missing file without credentials fails closed
    rmSync(path.join(targetDir, "b-only.json"));
    writeFileSync(path.join(targetDir, "a-canonical.json"), payloadA);
    await assert.rejects(
      () => hydrateSourceCasManifest({ manifest, targetDir, env: {} }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.NOT_CONFIGURED,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("localDirSourceCasClient, EASYSUBWAY_CAS_SECONDARY_DIR, verifyLocalSourceCasDir, and syncPrimaryToSecondaryCas fail closed", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "source-cas-local-dir-"));
  try {
    const secondaryRoot = path.join(dir, "hdd-secondary");
    const primary = createMemoryStorageClient();
    primary.listObjects = async (prefix = "") =>
      [...primary.objects.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, body]) => ({ key, sizeBytes: body.byteLength }));

    const payloadA = Buffer.from(JSON.stringify({ sourceId: "line-1", rows: [1, 2, 3] }));
    const payloadB = Buffer.from(JSON.stringify({ sourceId: "line-2", rows: ["a", "b"] }));
    const descA = await putSourceCasObject({ client: primary, payloadBytes: payloadA, compression: "zst" });
    const descB = await putSourceCasObject({ client: primary, payloadBytes: payloadB, compression: "bin" });
    const parsedA = parseSourceCasObjectKey(descA.objectKey);
    assert.equal(parsedA.digest, descA.payloadSha256);
    assert.equal(parsedA.compression, "zst");
    assert.throws(
      () => parseSourceCasObjectKey("source-cas/sha256/../escape.json.zst"),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
    );

    // Env selection: DIR alone works, DIR + S3 fails closed
    const envClient = secondarySourceCasClientFromEnv({ [SECONDARY_CAS_DIR_ENV]: secondaryRoot });
    assert.equal(envClient?.kind, "local-dir");
    assert.throws(
      () => objectStorageClientFromEnv({
        [SECONDARY_CAS_DIR_ENV]: secondaryRoot,
        EASYSUBWAY_CAS_SECONDARY_ENDPOINT: "https://backup-s3.example.com",
      }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
    );

    // 1. Initial sync copies exact stored bytes from primary to local dir
    const localClient = localDirSourceCasClient(secondaryRoot);
    const sync1 = await syncPrimaryToSecondaryCas({ primaryClient: primary, secondaryClient: localClient });
    assert.equal(sync1.primaryObjects, 2);
    assert.equal(sync1.copiedObjects, 2);
    assert.equal(sync1.reusedObjects, 0);
    assert.equal(sync1.missingObjects, 0);
    assert.equal(sync1.extraObjects, 0);
    assert.equal(sync1.totalPrimaryBytes, descA.storedByteLength + descB.storedByteLength);
    assert.equal(sync1.totalSecondaryBytes, sync1.totalPrimaryBytes);
    assert.equal(sync1.allSha256Matched, true);

    // 2. Incremental rerun copies 0 and re-verifies all existing objects
    const sync2 = await syncPrimaryToSecondaryCas({ primaryClient: primary, secondaryClient: localClient });
    assert.equal(sync2.copiedObjects, 0);
    assert.equal(sync2.reusedObjects, 2);
    assert.equal(sync2.verifiedExistingObjects, 2);
    assert.equal(sync2.totalSecondaryBytes, sync1.totalPrimaryBytes);

    // 3. Standalone offline verification (with and without manifest)
    const standalone = await verifyLocalSourceCasDir({ rootDir: secondaryRoot });
    assert.equal(standalone.verifiedObjects, 2);
    assert.equal(standalone.totalStoredBytes, sync1.totalPrimaryBytes);
    assert.equal(standalone.totalPayloadBytes, payloadA.byteLength + payloadB.byteLength);
    assert.equal(standalone.allSha256Matched, true);

    const manifest = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-sync-manifest",
      mode: "upload",
      compression: "zst",
      summary: { scannedFiles: 2, uniquePayloads: 2 },
      objects: [
        {
          payloadSha256: descA.payloadSha256,
          casObjectKey: descA.objectKey,
          compression: "zst",
          payloadByteLength: descA.payloadByteLength,
          canonicalPath: "a.json",
          aliasPaths: [],
        },
        {
          payloadSha256: descB.payloadSha256,
          casObjectKey: descB.objectKey,
          compression: "bin",
          payloadByteLength: descB.payloadByteLength,
          canonicalPath: "b.bin",
          aliasPaths: [],
        },
      ],
    };
    const withManifest = await verifyLocalSourceCasDir({ rootDir: secondaryRoot, expectedManifest: manifest });
    assert.equal(withManifest.verifiedObjects, 2);

    // 4. Delete one object -> incremental sync restores only the missing object
    const casDir = path.join(secondaryRoot, "source-cas/sha256");
    rmSync(path.join(casDir, `${descA.payloadSha256}.json.zst`));
    await assert.rejects(
      () => verifyLocalSourceCasDir({ rootDir: secondaryRoot, expectedManifest: manifest }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.MISSING_OBJECT,
    );
    const sync3 = await syncPrimaryToSecondaryCas({ primaryClient: primary, secondaryClient: localClient });
    assert.equal(sync3.copiedObjects, 1);
    assert.equal(sync3.reusedObjects, 1);

    // 5. Extra file fails closed without deleting it; allowExtra permits sync
    const extraPath = path.join(casDir, "unexpected.tmp");
    writeFileSync(extraPath, "junk", "utf8");
    await assert.rejects(
      () => syncPrimaryToSecondaryCas({ primaryClient: primary, secondaryClient: localClient }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.VERIFY_FAILED,
    );
    assert.equal(readFileSync(extraPath, "utf8"), "junk");
    await assert.rejects(
      () => verifyLocalSourceCasDir({ rootDir: secondaryRoot }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.VERIFY_FAILED,
    );
    const syncAllowExtra = await syncPrimaryToSecondaryCas({
      primaryClient: primary,
      secondaryClient: localClient,
      allowExtra: true,
    });
    assert.equal(syncAllowExtra.extraObjects, 1);
    rmSync(extraPath);

    // 6. Corrupted file fails closed on both sync and verify
    const targetA = path.join(casDir, `${descA.payloadSha256}.json.zst`);
    const origA = readFileSync(targetA);
    writeFileSync(targetA, zstdCompressSync(Buffer.from('{"corrupted":true}')));
    await assert.rejects(
      () => verifyLocalSourceCasDir({ rootDir: secondaryRoot }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
    );
    await assert.rejects(
      () => syncPrimaryToSecondaryCas({ primaryClient: primary, secondaryClient: localClient }),
      (error) => error instanceof SourceCasError && (
        error.code === SOURCE_CAS_ERROR_CODES.IMMUTABLE_COLLISION
        || error.code === SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH
      ),
    );
    writeFileSync(targetA, origA);

    // 7. Symlink entry fails closed
    const linkPath = path.join(casDir, `${"f".repeat(64)}.bin`);
    symlinkSync(targetA, linkPath);
    await assert.rejects(
      () => localClient.listObjects(),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
    );
    rmSync(linkPath);

    // 8. Oversized stored bytes rejected
    const tinyClient = localDirSourceCasClient(secondaryRoot, { maxStoredBytes: 4 });
    await assert.rejects(
      () => tinyClient.readObject(descB.objectKey),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.STORED_LIMIT_EXCEEDED,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
