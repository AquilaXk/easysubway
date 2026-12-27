import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { sha256 } from "../lib/hash.mjs";
import {
  SOURCE_CAS_ERROR_CODES,
  SourceCasError,
  getSourceCasObject,
  sourceCasObjectKey,
} from "../datapack/lib/source-cas.mjs";
import {
  SYNC_CAS_ERROR_CODES,
  SyncSourceCasError,
  parseSyncCliArgs,
  runSyncDatapackSourceCas,
} from "./sync-datapack-source-cas.mjs";

const cliPath = fileURLToPath(new URL("./sync-datapack-source-cas.mjs", import.meta.url));

function createMockCasClient({ corruptOnRead = false } = {}) {
  const objects = new Map();
  let putCalls = 0;
  let readCalls = 0;
  return {
    objects,
    get putCalls() {
      return putCalls;
    },
    get readCalls() {
      return readCalls;
    },
    async putObjectIfAbsent(key, body) {
      putCalls += 1;
      if (objects.has(key)) return false;
      objects.set(key, Buffer.from(body));
      return true;
    },
    async readObject(key, { maxResponseBytes } = {}) {
      readCalls += 1;
      if (!objects.has(key)) return { exists: false };
      const body = corruptOnRead ? Buffer.from("corrupted-zstd-payload") : Buffer.from(objects.get(key));
      if (maxResponseBytes !== undefined && body.byteLength > maxResponseBytes) {
        throw new Error(`${key} exceeds maxResponseBytes`);
      }
      return { exists: true, body };
    },
  };
}

test("audit-duplicates reports exact byte savings for identical snapshots without deleting or modifying any file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-cas-audit-"));
  try {
    const sourcesDir = path.join(dir, "sources");
    mkdirSync(path.join(sourcesDir, "nested"), { recursive: true });

    const payloadA = JSON.stringify({ line: "1", rows: Array.from({ length: 40 }, (_, i) => ({ id: i })) });
    const payloadB = JSON.stringify({ line: "2", rows: [{ id: 99, station: "Gangnam" }] });
    writeFileSync(path.join(sourcesDir, "busan-20261101.json"), payloadA, "utf8");
    writeFileSync(path.join(sourcesDir, "busan-20261102.json"), payloadA, "utf8");
    writeFileSync(path.join(sourcesDir, "nested/busan-20261103.json"), payloadA, "utf8");
    writeFileSync(path.join(sourcesDir, "seoul-20261101.json"), payloadB, "utf8");

    const bytesA = Buffer.byteLength(payloadA, "utf8");
    const bytesB = Buffer.byteLength(payloadB, "utf8");

    const cli = spawnSync(
      process.execPath,
      [cliPath, "--audit-duplicates", "--sources-dir", sourcesDir],
      { encoding: "utf8" },
    );
    assert.equal(cli.status, 0, cli.stderr);
    const report = JSON.parse(cli.stdout);

    assert.equal(report.schemaVersion, 1);
    assert.equal(report.artifactKind, "datapack-source-cas-sync-manifest");
    assert.equal(report.mode, "audit-duplicates");
    assert.equal(report.summary.scannedFiles, 4);
    assert.equal(report.summary.uniquePayloads, 2);
    assert.equal(report.summary.duplicateGroups, 1);
    assert.equal(report.summary.duplicateFiles, 2);
    assert.equal(report.summary.totalBytes, bytesA * 3 + bytesB);
    assert.equal(report.summary.uniqueBytes, bytesA + bytesB);
    assert.equal(report.summary.reclaimableDuplicateBytes, bytesA * 2);
    assert.equal(report.duplicateGroups.length, 1);
    assert.equal(report.duplicateGroups[0].payloadSha256, sha256(payloadA));
    assert.equal(report.duplicateGroups[0].canonicalPath, "busan-20261101.json");
    assert.deepEqual(report.duplicateGroups[0].paths, [
      "busan-20261101.json",
      "busan-20261102.json",
      "nested/busan-20261103.json",
    ]);
    assert.equal(report.objects, undefined);

    // Non-destructive guarantee: all original files remain untouched on disk
    for (const rel of ["busan-20261101.json", "busan-20261102.json", "nested/busan-20261103.json", "seoul-20261101.json"]) {
      assert.equal(existsSync(path.join(sourcesDir, rel)), true, `file must remain intact: ${rel}`);
    }

    // Semantic payload duplicate audit: snapshots differing only in capturedAt/freshUntil share identical rawSha256
    const sharedRawSha = "a".repeat(64);
    const snapDay1 = JSON.stringify({
      sourceId: "busan-transportation-accessibility",
      capturedAt: "2026-11-27T14:12:47.769Z",
      freshUntil: "2026-11-28T14:12:47.769Z",
      rawSha256: sharedRawSha,
      rows: [{ stationCode: "100", elevator: 2 }],
    });
    const snapDay2 = JSON.stringify({
      sourceId: "busan-transportation-accessibility",
      capturedAt: "2026-12-04T11:12:43.926Z",
      freshUntil: "2026-12-05T11:12:43.926Z",
      rawSha256: sharedRawSha,
      rows: [{ stationCode: "100", elevator: 2 }],
    });
    writeFileSync(path.join(sourcesDir, "busan-snap-day1.json"), snapDay1, "utf8");
    writeFileSync(path.join(sourcesDir, "busan-snap-day2.json"), snapDay2, "utf8");

    const semantic = await runSyncDatapackSourceCas({ mode: "audit-duplicates", sourcesDir });
    assert.equal(semantic.summary.payloadDuplicateGroups, 1);
    assert.equal(semantic.summary.payloadDuplicateFiles, 1);
    assert.equal(
      semantic.summary.reclaimablePayloadDuplicateBytes,
      Math.max(Buffer.byteLength(snapDay1, "utf8"), Buffer.byteLength(snapDay2, "utf8")),
    );
    assert.equal(semantic.payloadDuplicateGroups[0].sourceId, "busan-transportation-accessibility");
    assert.equal(semantic.payloadDuplicateGroups[0].payloadDigest, sharedRawSha);
    assert.deepEqual(semantic.payloadDuplicateGroups[0].paths, ["busan-snap-day1.json", "busan-snap-day2.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dry-run supports bounded --limit and writes compact deterministic JSON manifest without touching MinIO", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-cas-dryrun-"));
  try {
    const sourcesDir = path.join(dir, "sources");
    const manifestOut = path.join(dir, "out", "cas-manifest.json");
    mkdirSync(sourcesDir, { recursive: true });
    writeFileSync(path.join(sourcesDir, "a.json"), '{"id":"a"}', "utf8");
    writeFileSync(path.join(sourcesDir, "b.json"), '{"id":"a"}', "utf8");
    writeFileSync(path.join(sourcesDir, "c.json"), '{"id":"c"}', "utf8");

    const cli = spawnSync(
      process.execPath,
      [cliPath, "--dry-run", "--sources-dir", sourcesDir, "--limit", "2", "--manifest-out", manifestOut],
      { encoding: "utf8" },
    );
    assert.equal(cli.status, 0, cli.stderr);
    const stdoutManifest = JSON.parse(cli.stdout);
    const fileManifest = JSON.parse(readFileSync(manifestOut, "utf8"));
    assert.deepEqual(fileManifest, stdoutManifest);
    assert.equal(fileManifest.mode, "dry-run");
    assert.equal(fileManifest.summary.scannedFiles, 2);
    assert.equal(fileManifest.summary.uniquePayloads, 1);
    assert.equal(fileManifest.objects.length, 1);
    assert.equal(fileManifest.objects[0].status, "planned");
    assert.equal(fileManifest.objects[0].casObjectKey, sourceCasObjectKey(sha256('{"id":"a"}'), { compression: "zst" }));
    assert.deepEqual(fileManifest.objects[0].aliasPaths, ["b.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upload deduplicates canonical payloads to mock MinIO CAS with Zstd + SHA-256 readback verification and idempotent rerun", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-cas-upload-"));
  try {
    const sourcesDir = path.join(dir, "sources");
    const manifestOut = path.join(dir, "upload-manifest.json");
    mkdirSync(sourcesDir, { recursive: true });

    const repeated = Buffer.from(JSON.stringify({ rows: Array.from({ length: 120 }, (_, i) => ({ stationId: `S${i}`, name: "Seoul" })) }));
    const unique = Buffer.from(JSON.stringify({ rows: [{ stationId: "B1", name: "Busan" }] }));
    writeFileSync(path.join(sourcesDir, "snap-1.json"), repeated);
    writeFileSync(path.join(sourcesDir, "snap-2.json"), repeated);
    writeFileSync(path.join(sourcesDir, "snap-3.json"), unique);

    const checksumsFile = path.join(dir, "checksums.json");
    writeFileSync(
      checksumsFile,
      JSON.stringify({
        "snap-1.json": sha256(repeated),
        "snap-2.json": sha256(repeated),
        "snap-3.json": sha256(unique),
      }),
      "utf8",
    );

    const client = createMockCasClient();
    const first = await runSyncDatapackSourceCas({
      mode: "upload",
      sourcesDir,
      manifestOut,
      checksumsFile,
      compression: "zst",
      client,
    });

    assert.equal(first.mode, "upload");
    assert.equal(first.summary.scannedFiles, 3);
    assert.equal(first.summary.uniquePayloads, 2);
    assert.equal(first.summary.uploadedObjects, 2);
    assert.equal(first.summary.reusedObjects, 0);
    assert.equal(client.putCalls, 2);
    assert.equal(client.readCalls, 2);
    assert.ok(first.summary.totalStoredBytes < first.summary.uniqueBytes);

    for (const obj of first.objects) {
      assert.equal(obj.status, "uploaded");
      assert.match(obj.casObjectKey, /^source-cas\/sha256\/[a-f0-9]{64}\.json\.zst$/);
      const readback = await getSourceCasObject({ client, expectedSha256: obj.payloadSha256, compression: "zst" });
      assert.equal(readback.exists, true);
      assert.equal(readback.payloadSha256, obj.payloadSha256);
    }

    // Second run is idempotent: reuses existing objects in MinIO CAS without re-creating
    const second = await runSyncDatapackSourceCas({
      mode: "upload",
      sourcesDir,
      compression: "zst",
      client,
    });
    assert.equal(second.summary.uploadedObjects, 0);
    assert.equal(second.summary.reusedObjects, 2);
    assert.ok(second.objects.every((obj) => obj.status === "reused"));

    // Corrupted readback fails closed via SourceCasError
    const badClient = createMockCasClient({ corruptOnRead: true });
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "upload", sourcesDir, client: badClient }),
      (error) => error instanceof SourceCasError && error.code === SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fails closed on invalid CLI args, missing/symlinked paths, oversized/empty files, depth/file bounds, and checksum mismatches", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-cas-failclosed-"));
  try {
    // 1. CLI arg validation: missing mode, conflicting modes, unknown flag, bad compression
    assert.throws(
      () => parseSyncCliArgs([]),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS,
    );
    assert.throws(
      () => parseSyncCliArgs(["--dry-run", "--upload"]),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS,
    );
    assert.throws(
      () => parseSyncCliArgs(["--dry-run", "--unknown"]),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS,
    );
    assert.throws(
      () => parseSyncCliArgs(["--dry-run", "--compression", "gzip"]),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS,
    );

    // 2. Missing sourcesDir
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: path.join(dir, "does-not-exist") }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_PATH,
    );

    // 3. Symlinked sourcesDir and symlinked entry inside sourcesDir
    const realSources = path.join(dir, "real-sources");
    mkdirSync(realSources, { recursive: true });
    const outsideSecret = path.join(dir, "outside.json");
    writeFileSync(outsideSecret, '{"secret":true}', "utf8");
    const symDir = path.join(dir, "sym-sources");
    symlinkSync(realSources, symDir);
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: symDir }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN,
    );

    symlinkSync(outsideSecret, path.join(realSources, "escape.json"));
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN,
    );
    rmSync(path.join(realSources, "escape.json"));

    // 4. Empty 0-byte file and file exceeding maxFileBytes
    const emptyFile = path.join(realSources, "empty.json");
    writeFileSync(emptyFile, "", "utf8");
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
    );
    rmSync(emptyFile);

    writeFileSync(path.join(realSources, "big.json"), "x".repeat(256), "utf8");
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources, maxFileBytes: 128 }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
    );

    // 5. maxFiles and maxDepth bounds
    writeFileSync(path.join(realSources, "second.json"), '{"ok":true}', "utf8");
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources, maxFiles: 1 }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.SCAN_LIMIT_EXCEEDED,
    );

    mkdirSync(path.join(realSources, "d1", "d2"), { recursive: true });
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources, maxDepth: 1 }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.SCAN_LIMIT_EXCEEDED,
    );
    rmSync(path.join(realSources, "d1"), { recursive: true, force: true });

    // 6. manifestOut inside sourcesDir rejected
    await assert.rejects(
      () => runSyncDatapackSourceCas({
        mode: "dry-run",
        sourcesDir: realSources,
        manifestOut: path.join(realSources, "manifest.json"),
      }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_PATH,
    );

    // 7. Invalid checksum format and checksum mismatch
    const badFormatChecksums = path.join(dir, "bad-format-checksums.json");
    writeFileSync(badFormatChecksums, JSON.stringify({ "second.json": "not-a-sha256" }), "utf8");
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources, checksumsFile: badFormatChecksums }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS,
    );

    const wrongChecksums = path.join(dir, "wrong-checksums.json");
    writeFileSync(wrongChecksums, JSON.stringify({ "second.json": "0".repeat(64) }), "utf8");
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "dry-run", sourcesDir: realSources, checksumsFile: wrongChecksums }),
      (err) => err instanceof SyncSourceCasError && err.code === SYNC_CAS_ERROR_CODES.CHECKSUM_MISMATCH,
    );

    // 8. Upload without MinIO credentials fails closed with HOME_MINIO_CAS_NOT_CONFIGURED
    await assert.rejects(
      () => runSyncDatapackSourceCas({ mode: "upload", sourcesDir: realSources, env: {} }),
      (err) => err instanceof SourceCasError && err.code === SOURCE_CAS_ERROR_CODES.NOT_CONFIGURED,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
