// 홈서버 MinIO용 Fail-Closed 콘텐츠 주소 지정 저장소(CAS) 헬퍼.
// 외부 유료 LFS/DVC 없이 기존 홈서버 MinIO 버킷(`easysubway-datapacks`)의
// `source-cas/sha256/<digest>.json.zst` (또는 `.bin`) 경로에 원본 스냅샷 본문을 보관하고
// PUT·GET 양쪽에서 SHA-256 다이제스트와 바이트 상한을 검증한다.
import { constants, zstdCompressSync } from "node:zlib";

import { sha256 } from "../../lib/hash.mjs";
import {
  DEFAULT_MAX_COMPRESSED_BYTES,
  DEFAULT_MAX_ZSTD_BYTES,
  zstdDecompressWithLimit,
} from "./bounded-zlib.mjs";
import { homeObjectStorageClientFromEnv } from "../publish-object-storage.mjs";

export const SOURCE_CAS_PREFIX = "source-cas/sha256";
export const SOURCE_CAS_COMPRESSIONS = Object.freeze(["zst", "bin"]);

// 안전 제약: bounded-zlib.mjs의 Zstd 해제·압축 상한을 그대로 따른다.
export const DEFAULT_MAX_CAS_PAYLOAD_BYTES = DEFAULT_MAX_ZSTD_BYTES;
export const DEFAULT_MAX_CAS_STORED_BYTES = DEFAULT_MAX_COMPRESSED_BYTES;
// 휴리스틱 값: 스냅샷 JSON용 Zstd 기본 압축 레벨(빠른 수집 + 높은 압축률 균형).
export const DEFAULT_CAS_COMPRESSION_LEVEL = 6;

const SHA256_HEX = /^[a-f0-9]{64}$/u;

export const SOURCE_CAS_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: "HOME_MINIO_CAS_NOT_CONFIGURED",
  INVALID_INPUT: "SOURCE_CAS_INVALID_INPUT",
  PAYLOAD_LIMIT_EXCEEDED: "SOURCE_CAS_PAYLOAD_LIMIT_EXCEEDED",
  STORED_LIMIT_EXCEEDED: "SOURCE_CAS_STORED_LIMIT_EXCEEDED",
  IMMUTABLE_COLLISION: "SOURCE_CAS_IMMUTABLE_COLLISION",
  DIGEST_MISMATCH: "SOURCE_CAS_DIGEST_MISMATCH",
  VERIFY_FAILED: "SOURCE_CAS_VERIFY_FAILED",
});

export class SourceCasError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "SourceCasError";
    this.code = code;
  }
}

function asBuffer(input, label) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  if (typeof input === "string") {
    return Buffer.from(input, "utf8");
  }
  throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, `${label} must be a Buffer, Uint8Array, or string`);
}

function requirePositiveInt(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, `${label} must be a positive safe integer`);
  }
  return value;
}

function requireCompression(compression) {
  if (!SOURCE_CAS_COMPRESSIONS.includes(compression)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `unsupported CAS compression: ${String(compression)}`,
    );
  }
  return compression;
}

export function requireCasSha256(digest, label = "sha256") {
  if (typeof digest !== "string" || !SHA256_HEX.test(digest)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${label} must be a 64-char lowercase SHA-256 hex string`,
    );
  }
  return digest;
}

export function sourceCasObjectKey(digest, { compression = "zst" } = {}) {
  const validDigest = requireCasSha256(digest, "digest");
  const mode = requireCompression(compression);
  return mode === "zst"
    ? `${SOURCE_CAS_PREFIX}/${validDigest}.json.zst`
    : `${SOURCE_CAS_PREFIX}/${validDigest}.bin`;
}

function resolveCasClient(client, env) {
  if (client) {
    if (typeof client.putObjectIfAbsent !== "function" || typeof client.readObject !== "function") {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
        "CAS client must implement putObjectIfAbsent and readObject",
      );
    }
    return client;
  }
  const homeClient = homeObjectStorageClientFromEnv(env);
  if (!homeClient) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.NOT_CONFIGURED,
      "homeserver MinIO environment variables are required for source CAS",
    );
  }
  return homeClient;
}

function encodePayload(payloadBuffer, compression, compressionLevel) {
  if (compression === "bin") return payloadBuffer;
  if (!Number.isSafeInteger(compressionLevel) || compressionLevel < 1 || compressionLevel > 19) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "compressionLevel must be an integer between 1 and 19");
  }
  return zstdCompressSync(payloadBuffer, {
    params: {
      [constants.ZSTD_c_compressionLevel]: compressionLevel,
      [constants.ZSTD_c_checksumFlag]: 1,
      [constants.ZSTD_c_nbWorkers]: 0,
    },
  });
}

function decodePayload(storedBuffer, compression, { maxPayloadBytes, maxStoredBytes, label }) {
  if (storedBuffer.byteLength === 0 || storedBuffer.byteLength > maxStoredBytes) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.STORED_LIMIT_EXCEEDED,
      `${label} stored size (${storedBuffer.byteLength}) is empty or exceeds limit (${maxStoredBytes})`,
    );
  }
  if (compression === "bin") {
    if (storedBuffer.byteLength > maxPayloadBytes) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
        `${label} payload size (${storedBuffer.byteLength}) exceeds limit (${maxPayloadBytes})`,
      );
    }
    return storedBuffer;
  }
  try {
    return zstdDecompressWithLimit(storedBuffer, {
      maxOutputLength: maxPayloadBytes,
      maxCompressedBytes: maxStoredBytes,
      label,
    });
  } catch (error) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
      `${label} zstd decompression failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

/**
 * 페이로드를 SHA-256 키로 홈서버 MinIO CAS에 불변 저장하고 읽기 재검증까지 끝낸다.
 */
export async function putSourceCasObject({
  client = null,
  env = process.env,
  payloadBytes,
  compression = "zst",
  compressionLevel = DEFAULT_CAS_COMPRESSION_LEVEL,
  maxPayloadBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
} = {}) {
  const mode = requireCompression(compression);
  const maxPayload = requirePositiveInt(maxPayloadBytes, "maxPayloadBytes");
  const maxStored = requirePositiveInt(maxStoredBytes, "maxStoredBytes");
  const payload = asBuffer(payloadBytes, "payloadBytes");
  if (payload.byteLength === 0) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "payloadBytes must not be empty");
  }
  if (payload.byteLength > maxPayload) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
      `CAS payload (${payload.byteLength}B) exceeds maxPayloadBytes (${maxPayload}B)`,
    );
  }

  const storage = resolveCasClient(client, env);
  const payloadSha256 = sha256(payload);
  const objectKey = sourceCasObjectKey(payloadSha256, { compression: mode });
  const storedBytes = encodePayload(payload, mode, compressionLevel);
  if (storedBytes.byteLength === 0 || storedBytes.byteLength > maxStored) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.STORED_LIMIT_EXCEEDED,
      `CAS encoded object (${storedBytes.byteLength}B) exceeds maxStoredBytes (${maxStored}B)`,
    );
  }
  const storedSha256 = sha256(storedBytes);
  const step = { sha256: storedSha256, sizeBytes: storedBytes.byteLength };
  const created = await storage.putObjectIfAbsent(objectKey, storedBytes, step);

  const readback = await storage.readObject(objectKey, { maxResponseBytes: maxStored });
  if (!readback?.exists || !Buffer.isBuffer(readback.body)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.VERIFY_FAILED,
      `${objectKey} readback verification failed: object missing`,
    );
  }
  const decoded = decodePayload(readback.body, mode, {
    maxPayloadBytes: maxPayload,
    maxStoredBytes: maxStored,
    label: objectKey,
  });
  const actualPayloadSha256 = sha256(decoded);
  if (actualPayloadSha256 !== payloadSha256) {
    throw new SourceCasError(
      created ? SOURCE_CAS_ERROR_CODES.VERIFY_FAILED : SOURCE_CAS_ERROR_CODES.IMMUTABLE_COLLISION,
      `${objectKey} SHA-256 mismatch on ${created ? "readback" : "existing object"}: expected ${payloadSha256}, got ${actualPayloadSha256}`,
    );
  }

  return Object.freeze({
    objectKey,
    compression: mode,
    payloadSha256,
    payloadByteLength: payload.byteLength,
    storedSha256: sha256(readback.body),
    storedByteLength: readback.body.byteLength,
    created,
  });
}

/**
 * 홈서버 MinIO CAS에서 객체를 내려받아 크기 상한·Zstd 해제·SHA-256을 Fail-Closed로 검증한다.
 */
export async function getSourceCasObject({
  client = null,
  env = process.env,
  expectedSha256,
  compression = "zst",
  maxPayloadBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
} = {}) {
  const mode = requireCompression(compression);
  const digest = requireCasSha256(expectedSha256, "expectedSha256");
  const maxPayload = requirePositiveInt(maxPayloadBytes, "maxPayloadBytes");
  const maxStored = requirePositiveInt(maxStoredBytes, "maxStoredBytes");
  const storage = resolveCasClient(client, env);
  const objectKey = sourceCasObjectKey(digest, { compression: mode });

  const stored = await storage.readObject(objectKey, { maxResponseBytes: maxStored });
  if (!stored?.exists) {
    return { exists: false, objectKey };
  }
  const storedBody = asBuffer(stored.body, `${objectKey} body`);
  const payloadBytes = decodePayload(storedBody, mode, {
    maxPayloadBytes: maxPayload,
    maxStoredBytes: maxStored,
    label: objectKey,
  });
  const actualSha256 = sha256(payloadBytes);
  if (actualSha256 !== digest) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
      `${objectKey} payload SHA-256 mismatch: expected ${digest}, got ${actualSha256}`,
    );
  }
  return {
    exists: true,
    objectKey,
    compression: mode,
    payloadSha256: actualSha256,
    payloadByteLength: payloadBytes.byteLength,
    payloadBytes,
    storedSha256: sha256(storedBody),
    storedByteLength: storedBody.byteLength,
  };
}

/**
 * Git에는 대용량 본문 대신 소형 CAS 매니페스트 포인터만 추적할 수 있도록 표준 포인터 객체를 생성한다.
 */
export function buildSourceCasManifestPointer({
  sourceId,
  snapshotId,
  capturedAt,
  lastVerifiedAt = capturedAt,
  freshUntil,
  casDescriptor,
  rawSha256 = null,
  rowsSha256 = null,
  rowCount = null,
} = {}) {
  if (typeof sourceId !== "string" || sourceId.trim() === "") {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "sourceId is required");
  }
  if (typeof snapshotId !== "string" || snapshotId.trim() === "") {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "snapshotId is required");
  }
  if (!casDescriptor || typeof casDescriptor !== "object") {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "casDescriptor is required");
  }
  const payloadSha256 = requireCasSha256(casDescriptor.payloadSha256, "casDescriptor.payloadSha256");
  const storedSha256 = requireCasSha256(casDescriptor.storedSha256, "casDescriptor.storedSha256");
  const expectedKey = sourceCasObjectKey(payloadSha256, { compression: casDescriptor.compression });
  if (casDescriptor.objectKey !== expectedKey) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "casDescriptor.objectKey does not match payloadSha256");
  }
  return Object.freeze({
    schemaVersion: 1,
    artifactKind: "source-cas-manifest-pointer",
    sourceId: sourceId.trim(),
    snapshotId: snapshotId.trim(),
    capturedAt,
    lastVerifiedAt,
    freshUntil,
    casObjectKey: casDescriptor.objectKey,
    casCompression: casDescriptor.compression,
    payloadSha256,
    payloadByteLength: requirePositiveInt(casDescriptor.payloadByteLength, "casDescriptor.payloadByteLength"),
    storedSha256,
    storedByteLength: requirePositiveInt(casDescriptor.storedByteLength, "casDescriptor.storedByteLength"),
    ...(rawSha256 ? { rawSha256: requireCasSha256(rawSha256, "rawSha256") } : {}),
    ...(rowsSha256 ? { rowsSha256: requireCasSha256(rowsSha256, "rowsSha256") } : {}),
    ...(rowCount != null ? { rowCount } : {}),
  });
}
