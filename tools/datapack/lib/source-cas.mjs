// 홈서버 MinIO용 Fail-Closed 콘텐츠 주소 지정 저장소(CAS) 헬퍼.
// 외부 유료 LFS/DVC 없이 기존 홈서버 MinIO 버킷(`easysubway-datapacks`)의
// `source-cas/sha256/<digest>.json.zst` (또는 `.bin`) 경로에 원본 스냅샷 본문을 보관하고
// PUT·GET 양쪽에서 SHA-256 다이제스트와 바이트 상한을 검증한다.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { constants, zstdCompressSync } from "node:zlib";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  DEFAULT_MAX_COMPRESSED_BYTES,
  DEFAULT_MAX_ZSTD_BYTES,
  zstdDecompressWithLimit,
} from "./bounded-zlib.mjs";
import { isAllowedHomeMinioEndpoint } from "./home-minio-endpoint.mjs";
import { homeObjectStorageClient, homeObjectStorageClientFromEnv } from "../publish-object-storage.mjs";

export const SOURCE_CAS_PREFIX = "source-cas/sha256";
export const SOURCE_CAS_COMPRESSIONS = Object.freeze(["zst", "bin"]);
export const SECONDARY_CAS_ENV_PREFIX = "EASYSUBWAY_CAS_SECONDARY";

// 안전 제약: bounded-zlib.mjs의 Zstd 해제·압축 상한을 그대로 따른다.
export const DEFAULT_MAX_CAS_PAYLOAD_BYTES = DEFAULT_MAX_ZSTD_BYTES;
export const DEFAULT_MAX_CAS_STORED_BYTES = DEFAULT_MAX_COMPRESSED_BYTES;
// 안전 제약: 복구 리허설 전체 복원 바이트 상한(8 GiB).
export const DEFAULT_MAX_RESTORE_TOTAL_BYTES = 8 * 1024 * 1024 * 1024;
// 휴리스틱 값: 스냅샷 JSON용 Zstd 기본 압축 레벨(빠른 수집 + 높은 압축률 균형).
export const DEFAULT_CAS_COMPRESSION_LEVEL = 6;

const SHA256_HEX = /^[a-f0-9]{64}$/u;
const ENV_PREFIX_RE = /^[A-Z][A-Z0-9_]*$/u;
const SAFE_BUCKET_RE = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/u;
const SAFE_REGION_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u;

export const SOURCE_CAS_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: "HOME_MINIO_CAS_NOT_CONFIGURED",
  SECONDARY_NOT_CONFIGURED: "SECONDARY_CAS_NOT_CONFIGURED",
  INVALID_INPUT: "SOURCE_CAS_INVALID_INPUT",
  PAYLOAD_LIMIT_EXCEEDED: "SOURCE_CAS_PAYLOAD_LIMIT_EXCEEDED",
  STORED_LIMIT_EXCEEDED: "SOURCE_CAS_STORED_LIMIT_EXCEEDED",
  IMMUTABLE_COLLISION: "SOURCE_CAS_IMMUTABLE_COLLISION",
  DIGEST_MISMATCH: "SOURCE_CAS_DIGEST_MISMATCH",
  VERIFY_FAILED: "SOURCE_CAS_VERIFY_FAILED",
  MISSING_OBJECT: "SOURCE_CAS_MISSING_OBJECT",
  PATH_TRAVERSAL: "SOURCE_CAS_PATH_TRAVERSAL",
  RESTORE_VERIFY_FAILED: "SOURCE_CAS_RESTORE_VERIFY_FAILED",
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

/**
 * 환경 변수 접두사(`${prefix}_ENDPOINT`, `${prefix}_BUCKET`, `${prefix}_REGION`,
 * `${prefix}_ACCESS_KEY`, `${prefix}_SECRET_KEY`)로 S3 SigV4 객체 저장소 클라이언트를 생성한다.
 * - 5개 변수가 모두 비어 있으면 null을 반환한다.
 * - 일부만 설정되었거나 비허용 평문 HTTP·자격증명 포함 URL·경로/쿼리 포함 URL이면 Fail-Closed 예외를 던진다.
 */
export function objectStorageClientFromEnv(
  env = process.env,
  prefix = SECONDARY_CAS_ENV_PREFIX,
  options = {},
) {
  if (typeof prefix !== "string" || !ENV_PREFIX_RE.test(prefix)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `invalid object storage env prefix: ${String(prefix)}`,
    );
  }
  const readVar = (suffix) => {
    const raw = env?.[`${prefix}_${suffix}`];
    return typeof raw === "string" ? raw.trim() : "";
  };
  const endpointRaw = readVar("ENDPOINT");
  const bucket = readVar("BUCKET");
  const region = readVar("REGION");
  const accessKey = readVar("ACCESS_KEY");
  const secretKey = readVar("SECRET_KEY");

  const values = [endpointRaw, bucket, region, accessKey, secretKey];
  if (values.every((v) => v === "")) {
    return null;
  }
  if (values.some((v) => v === "")) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_* object storage environment variables are partially configured`,
    );
  }

  let endpointUrl;
  try {
    endpointUrl = new URL(endpointRaw);
  } catch (error) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_ENDPOINT is not a valid URL`,
      { cause: error },
    );
  }
  if (
    endpointUrl.username
    || endpointUrl.password
    || endpointUrl.search
    || endpointUrl.hash
    || (endpointUrl.pathname !== "/" && endpointUrl.pathname !== "")
  ) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_ENDPOINT must be a credential-free origin URL without path, query, or fragment`,
    );
  }
  const isHttps = endpointUrl.protocol === "https:";
  const isAllowedPrivateHttp = endpointUrl.protocol === "http:" && isAllowedHomeMinioEndpoint(endpointUrl.origin);
  if (!isHttps && !isAllowedPrivateHttp) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_ENDPOINT must use https or an allowed private MinIO relay endpoint`,
    );
  }
  if (!SAFE_BUCKET_RE.test(bucket) || bucket.includes("..")) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_BUCKET is invalid: ${bucket}`,
    );
  }
  if (!SAFE_REGION_RE.test(region)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      `${prefix}_REGION is invalid: ${region}`,
    );
  }

  return homeObjectStorageClient(
    {
      endpoint: endpointUrl.origin,
      bucket,
      region,
      accessKey,
      secretKey,
    },
    options,
  );
}

export function secondarySourceCasClientFromEnv(env = process.env, options = {}) {
  return objectStorageClientFromEnv(env, SECONDARY_CAS_ENV_PREFIX, options);
}

function resolveCasClient(client, env, envPrefix = null) {
  if (client) {
    if (typeof client.putObjectIfAbsent !== "function" || typeof client.readObject !== "function") {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
        "CAS client must implement putObjectIfAbsent and readObject",
      );
    }
    return client;
  }
  if (envPrefix !== null && envPrefix !== undefined) {
    const prefixedClient = objectStorageClientFromEnv(env, envPrefix);
    if (!prefixedClient) {
      throw new SourceCasError(
        envPrefix === SECONDARY_CAS_ENV_PREFIX
          ? SOURCE_CAS_ERROR_CODES.SECONDARY_NOT_CONFIGURED
          : SOURCE_CAS_ERROR_CODES.NOT_CONFIGURED,
        `${envPrefix}_* object storage environment variables are required for source CAS`,
      );
    }
    return prefixedClient;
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
  envPrefix = null,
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

  const storage = resolveCasClient(client, env, envPrefix);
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
  envPrefix = null,
  expectedSha256,
  compression = "zst",
  maxPayloadBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
} = {}) {
  const mode = requireCompression(compression);
  const digest = requireCasSha256(expectedSha256, "expectedSha256");
  const maxPayload = requirePositiveInt(maxPayloadBytes, "maxPayloadBytes");
  const maxStored = requirePositiveInt(maxStoredBytes, "maxStoredBytes");
  const storage = resolveCasClient(client, env, envPrefix);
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

function isPathInside(parentDir, candidatePath) {
  const rel = path.relative(parentDir, candidatePath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function assertSafeRelativeCasPath(rawPath, { maxDepth = 8, label = "path" } = {}) {
  if (typeof rawPath !== "string" || rawPath.length === 0 || rawPath.includes("\0") || rawPath.includes("\\")) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL, `invalid ${label}: ${String(rawPath)}`);
  }
  if (rawPath.startsWith("/") || rawPath.endsWith("/") || path.posix.normalize(rawPath) !== rawPath) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL, `unsafe relative ${label}: ${rawPath}`);
  }
  const segments = rawPath.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL, `path traversal forbidden in ${label}: ${rawPath}`);
  }
  if (segments.length - 1 > maxDepth) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
      `${label} directory depth (${segments.length - 1}) exceeds maxDepth (${maxDepth}): ${rawPath}`,
    );
  }
  return rawPath;
}

async function prepareCleanRestoreDir(restoreDir, forbiddenRestoreRoots) {
  if (typeof restoreDir !== "string" || restoreDir.trim() === "" || restoreDir.includes("\0")) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "restoreDir must be a non-empty valid path");
  }
  const resolvedRestoreDir = path.resolve(restoreDir);
  for (const forbidden of forbiddenRestoreRoots) {
    const resolvedForbidden = path.resolve(forbidden);
    if (isPathInside(resolvedForbidden, resolvedRestoreDir) || isPathInside(resolvedRestoreDir, resolvedForbidden)) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `restoreDir (${resolvedRestoreDir}) overlaps protected directory (${resolvedForbidden})`,
      );
    }
  }

  let existing = null;
  try {
    existing = await lstat(resolvedRestoreDir);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (existing !== null) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `restoreDir must be an empty directory, not a symlink or file: ${resolvedRestoreDir}`,
      );
    }
    const entries = await readdir(resolvedRestoreDir);
    if (entries.length > 0) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
        `restoreDir must be empty before restore rehearsal: ${resolvedRestoreDir}`,
      );
    }
  } else {
    await mkdir(resolvedRestoreDir, { recursive: true });
    const created = await lstat(resolvedRestoreDir);
    if (created.isSymbolicLink() || !created.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `restoreDir resolved to non-directory after creation: ${resolvedRestoreDir}`,
      );
    }
  }
  return resolvedRestoreDir;
}

async function writeRestoredFileSafe(restoreDir, relPath, payloadBytes) {
  const targetPath = path.resolve(restoreDir, relPath);
  if (!isPathInside(restoreDir, targetPath) || targetPath === restoreDir) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL, `restored path escapes restoreDir: ${relPath}`);
  }
  const segments = relPath.split("/");
  let current = restoreDir;
  for (let index = 0; index < segments.length - 1; index += 1) {
    current = path.join(current, segments[index]);
    let dirStat = null;
    try {
      dirStat = await lstat(current);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (dirStat === null) {
      await mkdir(current);
    } else if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `non-directory or symlink encountered in restore path: ${relPath}`,
      );
    }
  }
  await writeFile(targetPath, payloadBytes, { flag: "wx", mode: 0o600 });
}

async function streamHashFileBounded(fullPath, maxBytes) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    let totalBytes = 0;
    const stream = createReadStream(fullPath, { highWaterMark: 64 * 1024 });
    stream.on("data", (chunk) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        stream.destroy(
          new SourceCasError(
            SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
            `restored file exceeds maxPayloadBytes (${maxBytes}B): ${fullPath}`,
          ),
        );
        return;
      }
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => {
      resolve({ sha256: hash.digest("hex"), byteLength: totalBytes });
    });
  });
}

async function verifyRestoredTreeOnDisk(restoreDir, expectedFiles, { maxFiles, maxDepth, maxPayloadBytes }) {
  const discovered = new Map();
  const stack = [{ dir: restoreDir, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = await readdir(current.dir, { withFileTypes: true });
    entries.sort((a, b) => codepointCompare(a.name, b.name));
    for (const entry of entries) {
      const fullPath = path.join(current.dir, entry.name);
      const relPath = path.relative(restoreDir, fullPath).split(path.sep).join("/");
      if (entry.isSymbolicLink()) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
          `unexpected symlink in restoreDir: ${relPath}`,
        );
      }
      if (entry.isDirectory()) {
        const nextDepth = current.depth + 1;
        if (nextDepth > maxDepth) {
          throw new SourceCasError(
            SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
            `restored directory depth exceeds maxDepth (${maxDepth}): ${relPath}`,
          );
        }
        stack.push({ dir: fullPath, depth: nextDepth });
        continue;
      }
      if (!entry.isFile()) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
          `unexpected non-regular entry in restoreDir: ${relPath}`,
        );
      }
      const stat = await lstat(fullPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
          `restored entry changed to non-regular file: ${relPath}`,
        );
      }
      if (discovered.size + 1 > maxFiles) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
          `restored file count exceeds maxFiles (${maxFiles})`,
        );
      }
      discovered.set(relPath, fullPath);
    }
  }

  if (discovered.size !== expectedFiles.size) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
      `restored file count mismatch: expected ${expectedFiles.size}, found ${discovered.size}`,
    );
  }

  let totalRestoredBytes = 0;
  for (const [relPath, expected] of [...expectedFiles.entries()].sort(([a], [b]) => codepointCompare(a, b))) {
    const fullPath = discovered.get(relPath);
    if (!fullPath) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
        `expected restored file is missing on disk: ${relPath}`,
      );
    }
    const actual = await streamHashFileBounded(fullPath, maxPayloadBytes);
    if (actual.byteLength !== expected.payloadByteLength || actual.sha256 !== expected.payloadSha256) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
        `restored file mismatch for ${relPath}: expected ${expected.payloadSha256} (${expected.payloadByteLength}B), got ${actual.sha256} (${actual.byteLength}B)`,
      );
    }
    totalRestoredBytes += actual.byteLength;
  }
  return totalRestoredBytes;
}

function validateSourceCasManifestEntries(
  manifest,
  { maxFiles, maxDepth, maxPayloadBytes, maxTotalRestoreBytes },
) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "manifest must be a JSON object");
  }
  if (manifest.schemaVersion !== 1 || manifest.artifactKind !== "datapack-source-cas-sync-manifest") {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      "manifest must have schemaVersion=1 and artifactKind=datapack-source-cas-sync-manifest",
    );
  }
  if (!Array.isArray(manifest.objects)) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
      "manifest.objects must be an array (audit-duplicates manifests cannot be used for restore verification)",
    );
  }

  const maxFilesLimit = requirePositiveInt(maxFiles, "maxFiles");
  const maxDepthLimit = requirePositiveInt(maxDepth, "maxDepth");
  const maxPayloadLimit = requirePositiveInt(maxPayloadBytes, "maxPayloadBytes");
  const maxTotalBytesLimit = requirePositiveInt(maxTotalRestoreBytes, "maxTotalRestoreBytes");

  const defaultCompression = manifest.compression ?? "zst";
  const expectedFiles = new Map();
  const validatedEntries = [];
  let expectedTotalRestoredBytes = 0;

  for (const [index, entry] of manifest.objects.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, `manifest.objects[${index}] must be an object`);
    }
    const payloadSha256 = requireCasSha256(entry.payloadSha256, `manifest.objects[${index}].payloadSha256`);
    const compression = requireCompression(entry.compression ?? defaultCompression);
    const expectedKey = sourceCasObjectKey(payloadSha256, { compression });
    if (entry.casObjectKey !== expectedKey) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
        `manifest.objects[${index}].casObjectKey (${String(entry.casObjectKey)}) does not match ${expectedKey}`,
      );
    }
    const payloadByteLength = requirePositiveInt(entry.payloadByteLength, `manifest.objects[${index}].payloadByteLength`);
    if (payloadByteLength > maxPayloadLimit) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
        `manifest.objects[${index}].payloadByteLength (${payloadByteLength}B) exceeds maxPayloadBytes (${maxPayloadLimit}B)`,
      );
    }
    const canonicalPath = assertSafeRelativeCasPath(entry.canonicalPath, {
      maxDepth: maxDepthLimit,
      label: `manifest.objects[${index}].canonicalPath`,
    });
    if (!Array.isArray(entry.aliasPaths)) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
        `manifest.objects[${index}].aliasPaths must be an array`,
      );
    }
    const aliasPaths = entry.aliasPaths.map((aliasPath, aliasIndex) =>
      assertSafeRelativeCasPath(aliasPath, {
        maxDepth: maxDepthLimit,
        label: `manifest.objects[${index}].aliasPaths[${aliasIndex}]`,
      }),
    );
    const allPaths = [canonicalPath, ...aliasPaths];
    for (const relPath of allPaths) {
      if (expectedFiles.has(relPath)) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.INVALID_INPUT,
          `duplicate target path in manifest: ${relPath}`,
        );
      }
      expectedFiles.set(relPath, { payloadSha256, payloadByteLength });
      if (expectedFiles.size > maxFilesLimit) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
          `manifest target file count exceeds maxFiles (${maxFilesLimit})`,
        );
      }
      expectedTotalRestoredBytes += payloadByteLength;
      if (expectedTotalRestoredBytes > maxTotalBytesLimit) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.PAYLOAD_LIMIT_EXCEEDED,
          `manifest total restore bytes (${expectedTotalRestoredBytes}B) exceeds limit (${maxTotalBytesLimit}B)`,
        );
      }
    }
    validatedEntries.push({
      payloadSha256,
      compression,
      casObjectKey: expectedKey,
      payloadByteLength,
      canonicalPath,
      aliasPaths,
      allPaths,
    });
  }

  if (manifest.summary && typeof manifest.summary === "object") {
    if (
      manifest.summary.uniquePayloads !== undefined
      && manifest.summary.uniquePayloads !== validatedEntries.length
    ) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
        `manifest summary.uniquePayloads (${manifest.summary.uniquePayloads}) does not match objects.length (${validatedEntries.length})`,
      );
    }
    if (
      manifest.summary.scannedFiles !== undefined
      && manifest.summary.scannedFiles !== expectedFiles.size
    ) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
        `manifest summary.scannedFiles (${manifest.summary.scannedFiles}) does not match target path count (${expectedFiles.size})`,
      );
    }
  }

  return {
    maxFilesLimit,
    maxDepthLimit,
    maxPayloadLimit,
    expectedFiles,
    validatedEntries,
    expectedTotalRestoredBytes,
  };
}

/**
 * CAS 동기화 매니페스트의 모든 객체를 getSourceCasObject로 내려받아 Fail-Closed로 검증하고,
 * restoreDir가 주어지면 모든 canonicalPath + aliasPaths를 클린 디렉터리에 복원한 뒤
 * 100% 파일 수·SHA-256 일치를 독립 재검증한다.
 */
export async function verifyAndRestoreSourceCasManifest({
  manifest,
  client = null,
  env = process.env,
  envPrefix = null,
  restoreDir = null,
  maxFiles = 10_000,
  maxDepth = 8,
  maxPayloadBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
  maxTotalRestoreBytes = DEFAULT_MAX_RESTORE_TOTAL_BYTES,
  forbiddenRestoreRoots = [],
} = {}) {
  const {
    maxFilesLimit,
    maxDepthLimit,
    maxPayloadLimit,
    expectedFiles,
    validatedEntries,
  } = validateSourceCasManifestEntries(manifest, {
    maxFiles,
    maxDepth,
    maxPayloadBytes,
    maxTotalRestoreBytes,
  });
  const maxStoredLimit = requirePositiveInt(maxStoredBytes, "maxStoredBytes");

  const storage = resolveCasClient(client, env, envPrefix);
  const resolvedRestoreDir = restoreDir !== null && restoreDir !== undefined
    ? await prepareCleanRestoreDir(restoreDir, forbiddenRestoreRoots)
    : null;

  let totalUniquePayloadBytes = 0;
  let totalStoredBytes = 0;
  const verifiedEntries = [];

  for (const entry of validatedEntries) {
    const fetched = await getSourceCasObject({
      client: storage,
      expectedSha256: entry.payloadSha256,
      compression: entry.compression,
      maxPayloadBytes: maxPayloadLimit,
      maxStoredBytes: maxStoredLimit,
    });
    if (!fetched.exists) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.MISSING_OBJECT,
        `CAS object missing during verification: ${entry.casObjectKey} (${entry.canonicalPath})`,
      );
    }
    if (fetched.payloadByteLength !== entry.payloadByteLength) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
        `CAS object payloadByteLength mismatch for ${entry.casObjectKey}: expected ${entry.payloadByteLength}, got ${fetched.payloadByteLength}`,
      );
    }
    if (resolvedRestoreDir !== null) {
      for (const relPath of entry.allPaths) {
        await writeRestoredFileSafe(resolvedRestoreDir, relPath, fetched.payloadBytes);
      }
    }
    totalUniquePayloadBytes += fetched.payloadByteLength;
    totalStoredBytes += fetched.storedByteLength;
    verifiedEntries.push({
      payloadSha256: entry.payloadSha256,
      casObjectKey: entry.casObjectKey,
      compression: entry.compression,
      payloadByteLength: fetched.payloadByteLength,
      storedSha256: fetched.storedSha256,
      storedByteLength: fetched.storedByteLength,
      canonicalPath: entry.canonicalPath,
      aliasPaths: entry.aliasPaths,
      restoredPathCount: resolvedRestoreDir !== null ? entry.allPaths.length : 0,
      status: resolvedRestoreDir !== null ? "restored-and-verified" : "verified",
    });
  }

  let totalRestoredBytes = 0;
  if (resolvedRestoreDir !== null) {
    totalRestoredBytes = await verifyRestoredTreeOnDisk(resolvedRestoreDir, expectedFiles, {
      maxFiles: maxFilesLimit,
      maxDepth: maxDepthLimit,
      maxPayloadBytes: maxPayloadLimit,
    });
  }

  return Object.freeze({
    verifiedObjects: verifiedEntries.length,
    expectedFiles: expectedFiles.size,
    restoredFiles: resolvedRestoreDir !== null ? expectedFiles.size : 0,
    totalUniquePayloadBytes,
    totalStoredBytes,
    totalRestoredBytes,
    restoreDir: resolvedRestoreDir,
    allSha256Matched: true,
    objects: verifiedEntries,
  });
}

async function prepareHydrationTargetDir(targetDir) {
  if (typeof targetDir !== "string" || targetDir.trim() === "" || targetDir.includes("\0")) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.INVALID_INPUT, "targetDir must be a non-empty valid path");
  }
  const resolvedTargetDir = path.resolve(targetDir);
  let existing = null;
  try {
    existing = await lstat(resolvedTargetDir);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (existing !== null) {
    if (existing.isSymbolicLink() || !existing.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `targetDir must be a directory, not a symlink or file: ${resolvedTargetDir}`,
      );
    }
  } else {
    await mkdir(resolvedTargetDir, { recursive: true });
    const created = await lstat(resolvedTargetDir);
    if (created.isSymbolicLink() || !created.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `targetDir resolved to non-directory after creation: ${resolvedTargetDir}`,
      );
    }
  }
  return resolvedTargetDir;
}

async function inspectTargetFileSafe(targetDir, relPath) {
  const targetPath = path.resolve(targetDir, relPath);
  if (!isPathInside(targetDir, targetPath) || targetPath === targetDir) {
    throw new SourceCasError(SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL, `target path escapes targetDir: ${relPath}`);
  }
  const segments = relPath.split("/");
  let current = targetDir;
  for (let index = 0; index < segments.length - 1; index += 1) {
    current = path.join(current, segments[index]);
    let dirStat = null;
    try {
      dirStat = await lstat(current);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (dirStat === null) {
      return { exists: false, targetPath };
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
        `non-directory or symlink encountered in target path: ${relPath}`,
      );
    }
  }
  let fileStat = null;
  try {
    fileStat = await lstat(targetPath);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  if (fileStat === null) {
    return { exists: false, targetPath };
  }
  if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
    throw new SourceCasError(
      SOURCE_CAS_ERROR_CODES.PATH_TRAVERSAL,
      `non-regular file or symlink encountered in target path: ${relPath}`,
    );
  }
  return { exists: true, targetPath };
}

/**
 * 작업 트리(targetDir)에 이미 존재하는 스냅샷은 SHA-256을 검증(불일치 시 Fail-Closed)하고,
 * 누락된 파일만 CAS에서 내려받아 복원·재검증한다.
 * 모든 파일이 이미 존재하고 SHA-256이 일치하면 원격 조회 없이 통과한다.
 */
export async function hydrateSourceCasManifest({
  manifest,
  targetDir,
  client = null,
  env = process.env,
  envPrefix = null,
  maxFiles = 10_000,
  maxDepth = 8,
  maxPayloadBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
  maxTotalRestoreBytes = DEFAULT_MAX_RESTORE_TOTAL_BYTES,
} = {}) {
  const {
    maxPayloadLimit,
    expectedFiles,
    validatedEntries,
    expectedTotalRestoredBytes,
  } = validateSourceCasManifestEntries(manifest, {
    maxFiles,
    maxDepth,
    maxPayloadBytes,
    maxTotalRestoreBytes,
  });
  const maxStoredLimit = requirePositiveInt(maxStoredBytes, "maxStoredBytes");
  const resolvedTargetDir = await prepareHydrationTargetDir(targetDir);

  let storage = null;
  let verifiedExistingFiles = 0;
  let hydratedObjects = 0;
  let hydratedFiles = 0;
  let totalHydratedStoredBytes = 0;

  for (const entry of validatedEntries) {
    const missingPaths = [];
    for (const relPath of entry.allPaths) {
      const inspected = await inspectTargetFileSafe(resolvedTargetDir, relPath);
      if (!inspected.exists) {
        missingPaths.push(relPath);
        continue;
      }
      const actual = await streamHashFileBounded(inspected.targetPath, maxPayloadLimit);
      if (actual.byteLength !== entry.payloadByteLength || actual.sha256 !== entry.payloadSha256) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
          `existing file mismatch for ${relPath}: expected ${entry.payloadSha256} (${entry.payloadByteLength}B), got ${actual.sha256} (${actual.byteLength}B)`,
        );
      }
      verifiedExistingFiles += 1;
    }

    if (missingPaths.length === 0) continue;

    storage ??= resolveCasClient(client, env, envPrefix);
    const fetched = await getSourceCasObject({
      client: storage,
      expectedSha256: entry.payloadSha256,
      compression: entry.compression,
      maxPayloadBytes: maxPayloadLimit,
      maxStoredBytes: maxStoredLimit,
    });
    if (!fetched.exists) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.MISSING_OBJECT,
        `CAS object missing during hydration: ${entry.casObjectKey} (${entry.canonicalPath})`,
      );
    }
    if (fetched.payloadByteLength !== entry.payloadByteLength) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
        `CAS object payloadByteLength mismatch for ${entry.casObjectKey}: expected ${entry.payloadByteLength}, got ${fetched.payloadByteLength}`,
      );
    }
    for (const relPath of missingPaths) {
      await writeRestoredFileSafe(resolvedTargetDir, relPath, fetched.payloadBytes);
      const writtenPath = path.resolve(resolvedTargetDir, relPath);
      const actual = await streamHashFileBounded(writtenPath, maxPayloadLimit);
      if (actual.byteLength !== entry.payloadByteLength || actual.sha256 !== entry.payloadSha256) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.RESTORE_VERIFY_FAILED,
          `hydrated file mismatch for ${relPath}: expected ${entry.payloadSha256} (${entry.payloadByteLength}B), got ${actual.sha256} (${actual.byteLength}B)`,
        );
      }
    }
    hydratedObjects += 1;
    hydratedFiles += missingPaths.length;
    totalHydratedStoredBytes += fetched.storedByteLength;
  }

  return Object.freeze({
    totalObjects: validatedEntries.length,
    expectedFiles: expectedFiles.size,
    verifiedExistingFiles,
    hydratedObjects,
    hydratedFiles,
    totalPayloadBytes: expectedTotalRestoredBytes,
    totalHydratedStoredBytes,
    targetDir: resolvedTargetDir,
    allSha256Matched: true,
  });
}
