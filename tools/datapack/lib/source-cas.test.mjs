import assert from "node:assert/strict";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";

import { sha256 } from "../../lib/hash.mjs";
import {
  SOURCE_CAS_ERROR_CODES,
  SourceCasError,
  buildSourceCasManifestPointer,
  getSourceCasObject,
  putSourceCasObject,
  sourceCasObjectKey,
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
