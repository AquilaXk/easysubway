import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { zstdCompressSync } from "node:zlib";

import {
  PACK_DELTA_CODEC_ZSTD_CLI,
  PACK_DELTA_CODEC_ZSTD_DICTIONARY,
  PACK_DELTA_REASON_CODES,
  PackDeltaError,
  applyPackDelta,
  applyPackDeltaFile,
  createPackDelta,
  createPackDeltaFile,
  tryApplyPackDelta,
  validatePackDeltaMetadata,
} from "./pack-delta.mjs";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function buildSampleSqliteBytes(dir, filename, extraRows = []) {
  const dbPath = path.join(dir, filename);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      PRAGMA page_size = 4096;
      PRAGMA journal_mode = DELETE;
      CREATE TABLE stations (id TEXT PRIMARY KEY, name_ko TEXT NOT NULL, region TEXT NOT NULL);
    `);
    const insert = db.prepare("INSERT INTO stations (id, name_ko, region) VALUES (?, ?, ?)");
    db.exec("BEGIN");
    for (let i = 1; i <= 500; i += 1) {
      insert.run(`station-${String(i).padStart(4, "0")}`, `역이름-${i}`, i % 2 === 0 ? "수도권" : "부산권");
    }
    for (const [id, nameKo, region] of extraRows) {
      insert.run(id, nameKo, region);
    }
    db.exec("COMMIT");
  } finally {
    db.close();
  }
  return readFile(dbPath);
}

test("createPackDelta + applyPackDelta는 SQLite 스냅샷을 결정론적 소형 델타로 압축·복원한다", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "easysubway-pack-delta-sqlite-"));
  context.after(() => rm(dir, { recursive: true, force: true }));

  const v1 = await buildSampleSqliteBytes(dir, "v1.sqlite");
  const v2 = await buildSampleSqliteBytes(dir, "v2.sqlite", [
    ["station-0501", "신규역A", "수도권"],
    ["station-0502", "신규역B", "대전권"],
  ]);

  const first = await createPackDelta(v1, v2);
  const second = await createPackDelta(v1, v2);

  // anti-cheat-allow: circular-oracle -- byte-level determinism proof across two independent runs on identical inputs
  assert.deepEqual(first.patchBytes, second.patchBytes);
  // anti-cheat-allow: circular-oracle -- metadata digest determinism proof across two independent runs on identical inputs
  assert.deepEqual(first.metadata, second.metadata);

  assert.equal(first.metadata.schemaVersion, 1);
  assert.equal(first.metadata.codec, PACK_DELTA_CODEC_ZSTD_DICTIONARY);
  assert.equal(first.metadata.fromSha256, sha256(v1));
  assert.equal(first.metadata.targetSha256, sha256(v2));
  assert.equal(first.metadata.patchSha256, sha256(first.patchBytes));
  assert.equal(first.metadata.fromByteLength, v1.byteLength);
  assert.equal(first.metadata.targetByteLength, v2.byteLength);
  assert.equal(first.metadata.patchByteLength, first.patchBytes.byteLength);
  assert.equal(first.recommendFullDownload, false);
  assert.ok(first.patchBytes.byteLength < v2.byteLength * 0.25,
    `expected compact delta (<25% of target), got ${first.patchBytes.byteLength}/${v2.byteLength}`);

  const applied = await applyPackDelta(v1, first.patchBytes, first.metadata, {
    maxOutputLength: v2.byteLength,
  });
  assert.equal(applied.targetSha256, sha256(v2));
  assert.equal(applied.targetByteLength, v2.byteLength);
  assert.equal(applied.targetBytes.equals(v2), true);

  const fallbackCheck = await tryApplyPackDelta(v1, first.patchBytes, first.metadata, {
    maxOutputLength: v2.byteLength,
  });
  assert.equal(fallbackCheck.ok, true);
  assert.equal(fallbackCheck.fallbackToFullDownload, false);
  assert.equal(fallbackCheck.targetBytes.equals(v2), true);
});

test("applyPackDelta 및 tryApplyPackDelta는 다이제스트 불일치·손상·상한 초과 시 fail-closed하고 전체 다운로드 폴백을 알린다", async () => {
  const fromBytes = Buffer.from("A".repeat(32_768) + "old-block" + "B".repeat(32_768));
  const targetBytes = Buffer.from("A".repeat(32_768) + "new-block" + "B".repeat(32_768));
  const { metadata, patchBytes } = await createPackDelta(fromBytes, targetBytes);

  // 1. Base (fromSha256) mismatch
  const wrongFrom = Buffer.from(fromBytes);
  wrongFrom[0] ^= 0xff;
  const fromMismatch = await tryApplyPackDelta(wrongFrom, patchBytes, metadata);
  assert.equal(fromMismatch.ok, false);
  assert.equal(fromMismatch.fallbackToFullDownload, true);
  assert.equal(fromMismatch.reasonCode, PACK_DELTA_REASON_CODES.FROM_SHA256_MISMATCH);

  // 2. Patch (patchSha256) mismatch
  const tamperedPatch = Buffer.from(patchBytes);
  tamperedPatch[tamperedPatch.length - 1] ^= 0x01;
  const patchMismatch = await tryApplyPackDelta(fromBytes, tamperedPatch, metadata);
  assert.equal(patchMismatch.ok, false);
  assert.equal(patchMismatch.fallbackToFullDownload, true);
  assert.equal(patchMismatch.reasonCode, PACK_DELTA_REASON_CODES.PATCH_SHA256_MISMATCH);

  // 3. Target (targetSha256) mismatch with valid patchSha256
  const wrongTargetMeta = { ...metadata, targetSha256: "0".repeat(64) };
  const targetMismatch = await tryApplyPackDelta(fromBytes, patchBytes, wrongTargetMeta);
  assert.equal(targetMismatch.ok, false);
  assert.equal(targetMismatch.fallbackToFullDownload, true);
  assert.equal(targetMismatch.reasonCode, PACK_DELTA_REASON_CODES.TARGET_SHA256_MISMATCH);

  // 4. maxOutputLength cap exceeded (metadata declares target larger than cap)
  const capExceeded = await tryApplyPackDelta(fromBytes, patchBytes, metadata, {
    maxOutputLength: targetBytes.byteLength - 1,
  });
  assert.equal(capExceeded.ok, false);
  assert.equal(capExceeded.fallbackToFullDownload, true);
  assert.equal(capExceeded.reasonCode, PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED);

  // 5. Zstd decompression bomb: crafted metadata claims small targetByteLength, actual compressed stream expands far beyond cap
  const bombPayload = Buffer.alloc(2 * 1024 * 1024, 0x41);
  const bombCompressed = zstdCompressSync(bombPayload);
  const bombMeta = {
    schemaVersion: 1,
    codec: PACK_DELTA_CODEC_ZSTD_DICTIONARY,
    compressionLevel: 10,
    fromSha256: sha256(fromBytes),
    fromByteLength: fromBytes.byteLength,
    patchSha256: sha256(bombCompressed),
    patchByteLength: bombCompressed.byteLength,
    targetSha256: sha256(bombPayload),
    targetByteLength: 4096,
  };
  const bombResult = await tryApplyPackDelta(fromBytes, bombCompressed, bombMeta, {
    maxOutputLength: 8192,
  });
  assert.equal(bombResult.ok, false);
  assert.equal(bombResult.fallbackToFullDownload, true);
  assert.equal(bombResult.reasonCode, PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED);

  // 6. Corrupted zstd frame with matching patchSha256 -> DECOMPRESS_FAILED
  const garbage = Buffer.from("not-a-valid-zstd-frame-payload");
  const garbageMeta = {
    ...metadata,
    patchSha256: sha256(garbage),
    patchByteLength: garbage.byteLength,
  };
  await assert.rejects(
    () => applyPackDelta(fromBytes, garbage, garbageMeta),
    (error) => error instanceof PackDeltaError
      && error.code === PACK_DELTA_REASON_CODES.DECOMPRESS_FAILED
      && error.fallbackToFullDownload === true,
  );

  // 7. Patch byte cap exceeded
  const patchCapResult = await tryApplyPackDelta(fromBytes, patchBytes, metadata, {
    maxPatchBytes: Math.max(1, patchBytes.byteLength - 1),
  });
  assert.equal(patchCapResult.ok, false);
  assert.equal(patchCapResult.fallbackToFullDownload, true);
  assert.equal(patchCapResult.reasonCode, PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED);
});

test("validatePackDeltaMetadata는 잘못된 스키마·코덱·다이제스트·상한을 거부한다", () => {
  assert.throws(() => validatePackDeltaMetadata(null), /INVALID_METADATA|must be an object/);
  assert.throws(() => validatePackDeltaMetadata({ schemaVersion: 2 }), /schemaVersion/);
  assert.throws(() => validatePackDeltaMetadata({
    schemaVersion: 1,
    codec: "unknown-codec",
    fromSha256: "a".repeat(64),
    fromByteLength: 10,
    patchSha256: "b".repeat(64),
    patchByteLength: 10,
    targetSha256: "c".repeat(64),
    targetByteLength: 10,
  }), /unsupported pack delta codec/);
  assert.throws(() => validatePackDeltaMetadata({
    schemaVersion: 1,
    codec: PACK_DELTA_CODEC_ZSTD_DICTIONARY,
    fromSha256: "NOT_HEX",
    fromByteLength: 10,
    patchSha256: "b".repeat(64),
    patchByteLength: 10,
    targetSha256: "c".repeat(64),
    targetByteLength: 10,
  }), /fromSha256/);
});

test("createPackDeltaFile + applyPackDeltaFile은 원자적 0600 파일로 델타를 쓰고 복원한다", async (context) => {
  const dir = await mkdtemp(path.join(tmpdir(), "easysubway-pack-delta-file-"));
  context.after(() => rm(dir, { recursive: true, force: true }));

  const fromPath = path.join(dir, "from.sqlite");
  const targetPath = path.join(dir, "target.sqlite");
  const patchPath = path.join(dir, "delta.zst");
  const metadataPath = path.join(dir, "delta.json");
  const restoredPath = path.join(dir, "restored.sqlite");

  const v1 = await buildSampleSqliteBytes(dir, "src1.sqlite");
  const v2 = await buildSampleSqliteBytes(dir, "src2.sqlite", [["station-0999", "추가역", "광주권"]]);
  await writeFile(fromPath, v1);
  await writeFile(targetPath, v2);

  const created = await createPackDeltaFile({ fromPath, targetPath, patchPath, metadataPath });
  assert.equal((await stat(patchPath)).mode & 0o777, 0o600);
  assert.equal((await stat(metadataPath)).mode & 0o777, 0o600);

  const persistedMeta = JSON.parse(await readFile(metadataPath, "utf8"));
  assert.deepEqual(persistedMeta, created.metadata);

  const applied = await applyPackDeltaFile({
    fromPath,
    patchPath,
    metadata: persistedMeta,
    outputPath: restoredPath,
    maxOutputLength: v2.byteLength,
  });
  assert.equal(applied.targetSha256, sha256(v2));
  assert.equal((await readFile(restoredPath)).equals(v2), true);
  assert.equal((await stat(restoredPath)).mode & 0o777, 0o600);
});

test("zstd --patch-from CLI 코덱도 결정론적으로 생성·적용되고 바이너리 부재 시 fail-closed한다", async () => {
  const fromBytes = Buffer.from("X".repeat(16_384) + "before" + "Y".repeat(16_384));
  const targetBytes = Buffer.from("X".repeat(16_384) + "after!" + "Y".repeat(16_384));

  const missingResult = await tryApplyPackDelta(fromBytes, Buffer.from("dummy"), {
    schemaVersion: 1,
    codec: PACK_DELTA_CODEC_ZSTD_CLI,
    compressionLevel: 10,
    fromSha256: sha256(fromBytes),
    fromByteLength: fromBytes.byteLength,
    patchSha256: sha256(Buffer.from("dummy")),
    patchByteLength: 5,
    targetSha256: sha256(targetBytes),
    targetByteLength: targetBytes.byteLength,
  }, { zstdBinary: "/nonexistent/zstd-missing-binary" });
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.fallbackToFullDownload, true);
  assert.equal(missingResult.reasonCode, PACK_DELTA_REASON_CODES.ZSTD_CLI_UNAVAILABLE);

  let hasZstd = false;
  try {
    execFileSync("zstd", ["--version"], { stdio: "ignore" });
    hasZstd = true;
  } catch {
    hasZstd = false;
  }
  if (!hasZstd) return;

  const first = await createPackDelta(fromBytes, targetBytes, { codec: PACK_DELTA_CODEC_ZSTD_CLI });
  const second = await createPackDelta(fromBytes, targetBytes, { codec: PACK_DELTA_CODEC_ZSTD_CLI });
  // anti-cheat-allow: circular-oracle -- byte-level determinism proof across two independent zstd --patch-from runs
  assert.deepEqual(first.patchBytes, second.patchBytes);

  const applied = await applyPackDelta(fromBytes, first.patchBytes, first.metadata, {
    maxOutputLength: targetBytes.byteLength,
  });
  assert.equal(applied.targetBytes.equals(targetBytes), true);
});
