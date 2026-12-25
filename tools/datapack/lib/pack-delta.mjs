import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { constants, zstdCompressSync, zstdDecompressSync } from "node:zlib";

import {
  DEFAULT_MAX_COMPRESSED_BYTES,
  DEFAULT_MAX_ZSTD_BYTES,
} from "./bounded-zlib.mjs";

export const PACK_DELTA_SCHEMA_VERSION = 1;
export const PACK_DELTA_CODEC_ZSTD_DICTIONARY = "zstd-dictionary-v1";
export const PACK_DELTA_CODEC_ZSTD_CLI = "zstd-patch-from-cli-v1";
export const SUPPORTED_PACK_DELTA_CODECS = Object.freeze([
  PACK_DELTA_CODEC_ZSTD_DICTIONARY,
  PACK_DELTA_CODEC_ZSTD_CLI,
]);

// 실측·계약 제약: server-route-bundle-build-contract.json의 Zstd 기본 압축 레벨(10)과 동일하다.
export const DEFAULT_COMPRESSION_LEVEL = 10;
// 프로토콜 제약: Zstandard 표준 압축 레벨 범위(1..19).
export const MIN_COMPRESSION_LEVEL = 1;
export const MAX_COMPRESSION_LEVEL = 19;
// 안전 제약: bounded-zlib.mjs의 기본 Zstd 해제·압축 상한을 그대로 따른다.
export const DEFAULT_MAX_INPUT_BYTES = DEFAULT_MAX_ZSTD_BYTES;
export const DEFAULT_MAX_OUTPUT_LENGTH = DEFAULT_MAX_ZSTD_BYTES;
export const DEFAULT_MAX_PATCH_BYTES = DEFAULT_MAX_COMPRESSED_BYTES;
// 휴리스틱 값: 델타 크기가 전체 대상의 90% 이상이면 전체 내려받기를 권고한다.
export const DEFAULT_MAX_PATCH_RATIO = 0.9;
// 휴리스틱 값: zstd CLI 서브프로세스 단일 호출 상한(ms).
const ZSTD_CLI_TIMEOUT_MS = 60_000;

const SHA256_HEX = /^[a-f0-9]{64}$/u;

export const PACK_DELTA_REASON_CODES = Object.freeze({
  INVALID_INPUT: "INVALID_INPUT",
  INVALID_METADATA: "INVALID_METADATA",
  INPUT_LIMIT_EXCEEDED: "INPUT_LIMIT_EXCEEDED",
  PATCH_LIMIT_EXCEEDED: "PATCH_LIMIT_EXCEEDED",
  OUTPUT_LIMIT_EXCEEDED: "OUTPUT_LIMIT_EXCEEDED",
  FROM_SHA256_MISMATCH: "FROM_SHA256_MISMATCH",
  PATCH_SHA256_MISMATCH: "PATCH_SHA256_MISMATCH",
  DECOMPRESS_FAILED: "DECOMPRESS_FAILED",
  TARGET_LENGTH_MISMATCH: "TARGET_LENGTH_MISMATCH",
  TARGET_SHA256_MISMATCH: "TARGET_SHA256_MISMATCH",
  ZSTD_CLI_UNAVAILABLE: "ZSTD_CLI_UNAVAILABLE",
});

export class PackDeltaError extends Error {
  constructor(code, message, { fallbackToFullDownload = true, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "PackDeltaError";
    this.code = code;
    this.fallbackToFullDownload = fallbackToFullDownload;
  }
}

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function asByteBuffer(input, label) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, `${label} must be a Buffer or Uint8Array`);
}

function requirePositiveInteger(value, label, code = PACK_DELTA_REASON_CODES.INVALID_INPUT) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new PackDeltaError(code, `${label} must be a positive safe integer`);
  }
  return value;
}

function requireCompressionLevel(level) {
  if (!Number.isSafeInteger(level) || level < MIN_COMPRESSION_LEVEL || level > MAX_COMPRESSION_LEVEL) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.INVALID_INPUT,
      `compressionLevel must be an integer between ${MIN_COMPRESSION_LEVEL} and ${MAX_COMPRESSION_LEVEL}`,
    );
  }
  return level;
}

function requireCodec(codec, code = PACK_DELTA_REASON_CODES.INVALID_INPUT) {
  if (typeof codec !== "string" || !SUPPORTED_PACK_DELTA_CODECS.includes(codec)) {
    throw new PackDeltaError(code, `unsupported pack delta codec: ${String(codec)}`);
  }
  return codec;
}

function requireSha256Hex(value, label) {
  if (typeof value !== "string" || !SHA256_HEX.test(value)) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_METADATA, `${label} must be a 64-char lowercase SHA-256 hex string`);
  }
  return value;
}

/**
 * 델타 패치 메타데이터의 스키마·다이제스트 형식·바이트 상한을 fail-closed로 검증한다.
 */
export function validatePackDeltaMetadata(metadata, {
  maxOutputLength = DEFAULT_MAX_OUTPUT_LENGTH,
  maxPatchBytes = DEFAULT_MAX_PATCH_BYTES,
  maxInputBytes = DEFAULT_MAX_INPUT_BYTES,
} = {}) {
  requirePositiveInteger(maxOutputLength, "maxOutputLength");
  requirePositiveInteger(maxPatchBytes, "maxPatchBytes");
  requirePositiveInteger(maxInputBytes, "maxInputBytes");

  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_METADATA, "delta metadata must be an object");
  }
  if (metadata.schemaVersion !== PACK_DELTA_SCHEMA_VERSION) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_METADATA, `unsupported delta schemaVersion: ${String(metadata.schemaVersion)}`);
  }
  const codec = requireCodec(metadata.codec, PACK_DELTA_REASON_CODES.INVALID_METADATA);
  const compressionLevel = metadata.compressionLevel === undefined
    ? DEFAULT_COMPRESSION_LEVEL
    : requireCompressionLevel(metadata.compressionLevel);
  const fromSha256 = requireSha256Hex(metadata.fromSha256, "fromSha256");
  const patchSha256 = requireSha256Hex(metadata.patchSha256, "patchSha256");
  const targetSha256 = requireSha256Hex(metadata.targetSha256, "targetSha256");

  const fromByteLength = requirePositiveInteger(metadata.fromByteLength, "fromByteLength", PACK_DELTA_REASON_CODES.INVALID_METADATA);
  const patchByteLength = requirePositiveInteger(metadata.patchByteLength, "patchByteLength", PACK_DELTA_REASON_CODES.INVALID_METADATA);
  const targetByteLength = requirePositiveInteger(metadata.targetByteLength, "targetByteLength", PACK_DELTA_REASON_CODES.INVALID_METADATA);

  if (fromByteLength > maxInputBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED,
      `fromByteLength (${fromByteLength}) exceeds maxInputBytes (${maxInputBytes})`,
    );
  }
  if (patchByteLength > maxPatchBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED,
      `patchByteLength (${patchByteLength}) exceeds maxPatchBytes (${maxPatchBytes})`,
    );
  }
  if (targetByteLength > maxOutputLength) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED,
      `targetByteLength (${targetByteLength}) exceeds maxOutputLength (${maxOutputLength})`,
    );
  }

  return Object.freeze({
    schemaVersion: PACK_DELTA_SCHEMA_VERSION,
    codec,
    compressionLevel,
    fromSha256,
    fromByteLength,
    patchSha256,
    patchByteLength,
    targetSha256,
    targetByteLength,
  });
}

function compressWithNodeZstdDictionary(fromBuffer, targetBuffer, compressionLevel) {
  return zstdCompressSync(targetBuffer, {
    dictionary: fromBuffer,
    params: {
      [constants.ZSTD_c_compressionLevel]: compressionLevel,
      [constants.ZSTD_c_checksumFlag]: 1,
      [constants.ZSTD_c_nbWorkers]: 0,
    },
  });
}

function decompressWithNodeZstdDictionary(fromBuffer, patchBuffer, maxOutputLength) {
  try {
    return zstdDecompressSync(patchBuffer, {
      dictionary: fromBuffer,
      maxOutputLength,
    });
  } catch (cause) {
    if (cause?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new PackDeltaError(
        PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED,
        `delta output exceeds maxOutputLength (${maxOutputLength} bytes)`,
        { cause },
      );
    }
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.DECOMPRESS_FAILED,
      `zstd dictionary decompression failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    );
  }
}

async function compressWithZstdCli(fromBuffer, targetBuffer, compressionLevel, zstdBinary) {
  const workDir = await mkdtemp(path.join(tmpdir(), "easysubway-pack-delta-create-"));
  const fromPath = path.join(workDir, "from.bin");
  const targetPath = path.join(workDir, "target.bin");
  const patchPath = path.join(workDir, "delta.zst");
  try {
    await writeFile(fromPath, fromBuffer, { flag: "wx", mode: 0o600 });
    await writeFile(targetPath, targetBuffer, { flag: "wx", mode: 0o600 });
    try {
      execFileSync(zstdBinary, [
        `-${compressionLevel}`,
        "-T1",
        "--check",
        "--no-progress",
        "--quiet",
        `--patch-from=${fromPath}`,
        targetPath,
        "-o",
        patchPath,
      ], {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: ZSTD_CLI_TIMEOUT_MS,
      });
    } catch (cause) {
      if (cause?.code === "ENOENT") {
        throw new PackDeltaError(PACK_DELTA_REASON_CODES.ZSTD_CLI_UNAVAILABLE, `zstd binary not found: ${zstdBinary}`, { cause });
      }
      throw new PackDeltaError(
        PACK_DELTA_REASON_CODES.DECOMPRESS_FAILED,
        `zstd --patch-from compression failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
    return await readFile(patchPath);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function decompressWithZstdCli(fromBuffer, patchBuffer, maxOutputLength, zstdBinary) {
  const workDir = await mkdtemp(path.join(tmpdir(), "easysubway-pack-delta-apply-"));
  const fromPath = path.join(workDir, "from.bin");
  const patchPath = path.join(workDir, "delta.zst");
  const outPath = path.join(workDir, "target.bin");
  try {
    await writeFile(fromPath, fromBuffer, { flag: "wx", mode: 0o600 });
    await writeFile(patchPath, patchBuffer, { flag: "wx", mode: 0o600 });
    let stdout;
    try {
      stdout = execFileSync(zstdBinary, [
        "-d",
        "--stdout",
        "--quiet",
        `--patch-from=${fromPath}`,
        patchPath,
      ], {
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: maxOutputLength,
        timeout: ZSTD_CLI_TIMEOUT_MS,
      });
    } catch (cause) {
      if (cause?.code === "ENOENT") {
        throw new PackDeltaError(PACK_DELTA_REASON_CODES.ZSTD_CLI_UNAVAILABLE, `zstd binary not found: ${zstdBinary}`, { cause });
      }
      if (cause?.code === "ENOBUFS" || cause?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
        throw new PackDeltaError(
          PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED,
          `delta output exceeds maxOutputLength (${maxOutputLength} bytes)`,
          { cause },
        );
      }
      throw new PackDeltaError(
        PACK_DELTA_REASON_CODES.DECOMPRESS_FAILED,
        `zstd --patch-from decompression failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        { cause },
      );
    }
    if (stdout.byteLength > maxOutputLength) {
      throw new PackDeltaError(
        PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED,
        `delta output (${stdout.byteLength}) exceeds maxOutputLength (${maxOutputLength} bytes)`,
      );
    }
    await rm(outPath, { force: true });
    return stdout;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * 두 바이너리/SQLite 스냅샷(fromBytes -> targetBytes) 사이의 결정론적 델타 패치를 생성한다.
 * 동일 입력에서 항상 동일한 바이트와 SHA-256을 산출한다.
 */
export async function createPackDelta(fromBytes, targetBytes, {
  codec = PACK_DELTA_CODEC_ZSTD_DICTIONARY,
  compressionLevel = DEFAULT_COMPRESSION_LEVEL,
  maxInputBytes = DEFAULT_MAX_INPUT_BYTES,
  maxPatchBytes = DEFAULT_MAX_PATCH_BYTES,
  maxPatchRatio = DEFAULT_MAX_PATCH_RATIO,
  zstdBinary = "zstd",
} = {}) {
  requireCodec(codec);
  requireCompressionLevel(compressionLevel);
  requirePositiveInteger(maxInputBytes, "maxInputBytes");
  requirePositiveInteger(maxPatchBytes, "maxPatchBytes");
  if (typeof maxPatchRatio !== "number" || !Number.isFinite(maxPatchRatio) || maxPatchRatio <= 0 || maxPatchRatio > 1) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, "maxPatchRatio must be in (0, 1]");
  }

  const fromBuffer = asByteBuffer(fromBytes, "fromBytes");
  const targetBuffer = asByteBuffer(targetBytes, "targetBytes");
  if (fromBuffer.byteLength === 0) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, "fromBytes must not be empty");
  }
  if (targetBuffer.byteLength === 0) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, "targetBytes must not be empty");
  }
  if (fromBuffer.byteLength > maxInputBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED,
      `fromBytes (${fromBuffer.byteLength}) exceeds maxInputBytes (${maxInputBytes})`,
    );
  }
  if (targetBuffer.byteLength > maxInputBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED,
      `targetBytes (${targetBuffer.byteLength}) exceeds maxInputBytes (${maxInputBytes})`,
    );
  }

  const patchBytes = codec === PACK_DELTA_CODEC_ZSTD_CLI
    ? await compressWithZstdCli(fromBuffer, targetBuffer, compressionLevel, zstdBinary)
    : compressWithNodeZstdDictionary(fromBuffer, targetBuffer, compressionLevel);

  if (patchBytes.byteLength === 0 || patchBytes.byteLength > maxPatchBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED,
      `patchBytes (${patchBytes.byteLength}) is empty or exceeds maxPatchBytes (${maxPatchBytes})`,
    );
  }

  const fromSha256 = sha256Hex(fromBuffer);
  const targetSha256 = sha256Hex(targetBuffer);
  const patchSha256 = sha256Hex(patchBytes);
  const patchRatio = patchBytes.byteLength / targetBuffer.byteLength;
  const savingsRatio = Number((1 - patchRatio).toFixed(6));
  const recommendFullDownload = patchRatio >= maxPatchRatio;

  const metadata = Object.freeze({
    schemaVersion: PACK_DELTA_SCHEMA_VERSION,
    codec,
    compressionLevel,
    fromSha256,
    fromByteLength: fromBuffer.byteLength,
    patchSha256,
    patchByteLength: patchBytes.byteLength,
    targetSha256,
    targetByteLength: targetBuffer.byteLength,
  });

  return {
    metadata,
    patchBytes,
    savingsRatio,
    recommendFullDownload,
  };
}

/**
 * 델타 패치를 적용하고 fromSha256·patchSha256·maxOutputLength·targetSha256을 fail-closed로 검증한다.
 * 어떤 불일치나 상한 초과라도 PackDeltaError(fallbackToFullDownload=true)를 던진다.
 */
export async function applyPackDelta(fromBytes, patchBytes, metadata, {
  maxOutputLength = DEFAULT_MAX_OUTPUT_LENGTH,
  maxPatchBytes = DEFAULT_MAX_PATCH_BYTES,
  maxInputBytes = DEFAULT_MAX_INPUT_BYTES,
  zstdBinary = "zstd",
} = {}) {
  const validated = validatePackDeltaMetadata(metadata, { maxOutputLength, maxPatchBytes, maxInputBytes });
  const fromBuffer = asByteBuffer(fromBytes, "fromBytes");
  const patchBuffer = asByteBuffer(patchBytes, "patchBytes");

  if (fromBuffer.byteLength > maxInputBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED,
      `fromBytes (${fromBuffer.byteLength}) exceeds maxInputBytes (${maxInputBytes})`,
    );
  }
  if (patchBuffer.byteLength === 0 || patchBuffer.byteLength > maxPatchBytes) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED,
      `patchBytes (${patchBuffer.byteLength}) is empty or exceeds maxPatchBytes (${maxPatchBytes})`,
    );
  }

  const actualFromSha256 = sha256Hex(fromBuffer);
  if (fromBuffer.byteLength !== validated.fromByteLength || actualFromSha256 !== validated.fromSha256) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.FROM_SHA256_MISMATCH,
      `base pack mismatch: expected ${validated.fromSha256} (${validated.fromByteLength}B), got ${actualFromSha256} (${fromBuffer.byteLength}B)`,
    );
  }

  const actualPatchSha256 = sha256Hex(patchBuffer);
  if (patchBuffer.byteLength !== validated.patchByteLength || actualPatchSha256 !== validated.patchSha256) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.PATCH_SHA256_MISMATCH,
      `delta patch mismatch: expected ${validated.patchSha256} (${validated.patchByteLength}B), got ${actualPatchSha256} (${patchBuffer.byteLength}B)`,
    );
  }

  const effectiveOutputCap = Math.min(maxOutputLength, validated.targetByteLength);
  const targetBytes = validated.codec === PACK_DELTA_CODEC_ZSTD_CLI
    ? await decompressWithZstdCli(fromBuffer, patchBuffer, effectiveOutputCap, zstdBinary)
    : decompressWithNodeZstdDictionary(fromBuffer, patchBuffer, effectiveOutputCap);

  if (targetBytes.byteLength !== validated.targetByteLength) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.TARGET_LENGTH_MISMATCH,
      `reconstructed target size (${targetBytes.byteLength}) does not match expected (${validated.targetByteLength})`,
    );
  }

  const actualTargetSha256 = sha256Hex(targetBytes);
  if (actualTargetSha256 !== validated.targetSha256) {
    throw new PackDeltaError(
      PACK_DELTA_REASON_CODES.TARGET_SHA256_MISMATCH,
      `reconstructed target SHA-256 mismatch: expected ${validated.targetSha256}, got ${actualTargetSha256}`,
    );
  }

  return {
    targetBytes,
    targetSha256: actualTargetSha256,
    targetByteLength: targetBytes.byteLength,
  };
}

/**
 * 델타 적용을 시도하고 실패 시 예외 대신 전체 내려받기 폴백 신호를 반환한다.
 */
export async function tryApplyPackDelta(fromBytes, patchBytes, metadata, options = {}) {
  try {
    const applied = await applyPackDelta(fromBytes, patchBytes, metadata, options);
    return {
      ok: true,
      fallbackToFullDownload: false,
      ...applied,
    };
  } catch (error) {
    if (error instanceof PackDeltaError) {
      return {
        ok: false,
        fallbackToFullDownload: error.fallbackToFullDownload,
        reasonCode: error.code,
        message: error.message,
      };
    }
    throw error;
  }
}

async function readBoundedFile(filePath, maxBytes, limitCode, label) {
  const info = await stat(filePath);
  if (!info.isFile()) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, `${label} must be a regular file`);
  }
  if (info.size === 0) {
    throw new PackDeltaError(PACK_DELTA_REASON_CODES.INVALID_INPUT, `${label} is empty`);
  }
  if (info.size > maxBytes) {
    throw new PackDeltaError(limitCode, `${label} size (${info.size}) exceeds limit (${maxBytes} bytes)`);
  }
  return readFile(filePath);
}

async function writeAtomicPrivateFile(targetPath, contents) {
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, contents, { flag: "wx", mode: 0o600 });
    await chmod(tempPath, 0o600);
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function createPackDeltaFile({
  fromPath,
  targetPath,
  patchPath,
  metadataPath,
  ...options
}) {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const fromBytes = await readBoundedFile(fromPath, maxInputBytes, PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED, "fromPath");
  const targetBytes = await readBoundedFile(targetPath, maxInputBytes, PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED, "targetPath");
  const result = await createPackDelta(fromBytes, targetBytes, options);
  await writeAtomicPrivateFile(patchPath, result.patchBytes);
  if (metadataPath) {
    await writeAtomicPrivateFile(metadataPath, `${JSON.stringify(result.metadata, null, 2)}\n`);
  }
  return result;
}

export async function applyPackDeltaFile({
  fromPath,
  patchPath,
  metadata,
  outputPath,
  ...options
}) {
  const maxInputBytes = options.maxInputBytes ?? DEFAULT_MAX_INPUT_BYTES;
  const maxPatchBytes = options.maxPatchBytes ?? DEFAULT_MAX_PATCH_BYTES;
  const fromBytes = await readBoundedFile(fromPath, maxInputBytes, PACK_DELTA_REASON_CODES.INPUT_LIMIT_EXCEEDED, "fromPath");
  const patchBytes = await readBoundedFile(patchPath, maxPatchBytes, PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED, "patchPath");
  const applied = await applyPackDelta(fromBytes, patchBytes, metadata, options);
  await writeAtomicPrivateFile(outputPath, applied.targetBytes);
  return applied;
}
