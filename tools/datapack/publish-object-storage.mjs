#!/usr/bin/env node
import { createHmac } from "node:crypto";
import { lstat, open, readFile, unlink } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseFlagMap, requireCliArg } from "../lib/cli-args.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";
import { HOME_MINIO_BUCKET, isAllowedHomeMinioEndpoint } from "./lib/home-minio-endpoint.mjs";
import { isContentAddressedPackKey, isMutablePackKey } from "./lib/manifest-validation.mjs";
import { decodeXmlBytes, decodeXmlEntities } from "./lib/xml-decode.mjs";

const emptySha256 = sha256(Buffer.alloc(0));
const CURRENT_LIVE_CHAIN_OCI_PAR = /^https:\/\/objectstorage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.oraclecloud\.com\/p\/[^\/?#\s]+\/n\/axvym6vk8g7i\/b\/easysubway-datapacks\/o\/?$/u;
const HOME_SIGNED_STORAGE = Symbol("homeSignedStorage");
// 안전 제약 상한: ListObjectsV2 비신뢰 XML 응답의 메모리·페이지·엔트리 상한(fail-closed).
const MAX_LIST_OBJECTS_XML_BYTES = 16 * 1024 * 1024;
const MAX_LIST_OBJECTS_PAGES = 1_000;
const MAX_LIST_OBJECTS_PER_PAGE = 10_000;
const MAX_LIST_OBJECTS_TOTAL = 100_000;
// 안전 제약 상한: lib/object-storage-publish.mjs와 동일한 SigV4 HTTP 타임아웃·응답 크기 상한.
const SIGNED_REQUEST_TIMEOUT_MS = 30_000;
const SIGNED_REQUEST_MAX_RESPONSE_BYTES = 256 * 1024 * 1024;
const OCI_PAR_REQUEST_TIMEOUT_MS = 20_000;
const OCI_PAR_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const OCI_PAR_ERROR_RESPONSE_MAX_BYTES = 64 * 1024;
const OCI_PAR_EXPECT_CONTINUE_THRESHOLD_BYTES = 64 * 1024;
const OCI_PAR_EXPECT_CONTINUE_WAIT_MS = 1_000;
const OCI_PAR_WRITE_CHUNK_BYTES = 64 * 1024;
const OCI_PAR_MIN_TRANSFER_BYTES_PER_SECOND = 500_000;
const LATE_WRITE_SOCKET_ERROR_CODES = new Set(["EPIPE", "ECONNRESET", "ERR_STREAM_DESTROYED"]);

function boundedOciParTimeoutMs(bodyBytes = 0, maxResponseBytes = 0) {
  const safeBody = Number.isFinite(bodyBytes) && bodyBytes > 0 ? bodyBytes : 0;
  const safeResponse = Number.isFinite(maxResponseBytes) && maxResponseBytes > 0 ? maxResponseBytes : 0;
  const transferBytes = Math.max(safeBody, safeResponse);
  if (transferBytes <= 1_000_000) return OCI_PAR_REQUEST_TIMEOUT_MS;
  return OCI_PAR_REQUEST_TIMEOUT_MS + Math.ceil((transferBytes / OCI_PAR_MIN_TRANSFER_BYTES_PER_SECOND) * 1_000);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const planPath = path.resolve(requireArg(args, "plan"));
  const root = path.resolve(requireArg(args, "root"));
  const dryRun = args.has("dry-run");
  const verifyOnly = args.has("verify-only");
  const cliExpectedCurrentSha256 = parseExpectedCurrentSha256Arg(args.get("expected-current-sha256"));
  const plan = JSON.parse(await readFile(planPath, "utf8"));
  validatePlan(plan);

  const client = dryRun ? null : objectStorageClient();
  const putPackKeys = new Set();
  const verifiedPackKeys = new Set();
  const putDeltaKeys = new Set();
  const verifiedDeltaKeys = new Set();

  for (const step of plan.steps) {
    if (step.type === "put-pack-object") {
      const bytes = await readAndVerifySource(root, step);
      putPackKeys.add(step.objectKey);
      if (!dryRun && !verifyOnly) {
        if (isContentAddressedPackKey(step.objectKey)) {
          const created = await client.putObjectIfAbsent(step.objectKey, bytes, step);
          if (!created) {
            const existing = await client.readObject(step.objectKey, { maxResponseBytes: step.sizeBytes });
            if (!existing.exists
              || existing.body.length !== step.sizeBytes
              || sha256(existing.body) !== step.sha256) {
              throw new Error(`${step.objectKey} immutable violation`);
            }
          }
        } else {
          await client.putObject(step.objectKey, bytes, step);
        }
      }
      continue;
    }

    if (step.type === "verify-pack-object") {
      if (!verifyOnly && !putPackKeys.has(step.objectKey)) {
        throw new Error(`${step.objectKey} must be uploaded before verification`);
      }
      if (!dryRun) {
        await client.verifyObject(step.objectKey, step);
      }
      verifiedPackKeys.add(step.objectKey);
      continue;
    }

    if (step.type === "put-delta-object") {
      const bytes = await readAndVerifySource(root, step);
      putDeltaKeys.add(step.objectKey);
      if (!dryRun && !verifyOnly) {
        const created = await client.putObjectIfAbsent(step.objectKey, bytes, step);
        if (!created) {
          const existing = await client.readObject(step.objectKey, { maxResponseBytes: step.sizeBytes });
          if (!existing.exists
            || existing.body.length !== step.sizeBytes
            || sha256(existing.body) !== step.sha256) {
            throw new Error(`${step.objectKey} immutable violation`);
          }
        }
      }
      continue;
    }

    if (step.type === "verify-delta-object") {
      if (!verifyOnly && !putDeltaKeys.has(step.objectKey)) {
        throw new Error(`${step.objectKey} must be uploaded before verification`);
      }
      if (!dryRun) {
        await client.verifyObject(step.objectKey, step);
      }
      verifiedDeltaKeys.add(step.objectKey);
      continue;
    }

    if (step.type === "put-manifest-object") {
      for (const key of putPackKeys) {
        if (!verifiedPackKeys.has(key)) {
          throw new Error(`catalog/current.json cannot be published before ${key} verification`);
        }
      }
      for (const key of putDeltaKeys) {
        if (!verifiedDeltaKeys.has(key)) {
          throw new Error(`catalog/current.json cannot be published before ${key} verification`);
        }
      }
      const bytes = await readAndVerifySource(root, step);
      const expectedPreviousSha256 = resolveExpectedPreviousSha256(step, cliExpectedCurrentSha256);
      if (!dryRun && !verifyOnly) {
        if (expectedPreviousSha256 !== undefined) {
          await client.putObjectIfMatch(step.objectKey, bytes, step, { expectedPreviousSha256 });
        } else {
          await client.putObject(step.objectKey, bytes, step);
        }
      }
      continue;
    }

    if (step.type === "verify-manifest-object") {
      if (!dryRun) {
        await client.verifyObject(step.objectKey, step);
      }
      continue;
    }

    if (step.type === "put-release-manifest-object") {
      const bytes = await readAndVerifySource(root, step);
      if (!dryRun && !verifyOnly) {
        const existing = await client.headObject(step.objectKey);
        if (existing.exists) {
          if (existing.sha256 !== step.sha256) {
            throw new Error(`${step.objectKey} immutable violation: stored sha ${existing.sha256} != ${step.sha256}`);
          }
          // 동일 바이트 → 멱등 skip.
        } else {
          await client.putObject(step.objectKey, bytes, step);
        }
      }
      continue;
    }

    if (step.type === "verify-release-manifest-object") {
      if (!dryRun) {
        await client.verifyObject(step.objectKey, step);
      }
      continue;
    }

    if (step.type === "put-source-raw-object") {
      const bytes = await readAndVerifySource(root, step);
      if (!dryRun && !verifyOnly) {
        const created = await client.putObjectIfAbsent(step.objectKey, bytes, step);
        if (!created) {
          const existing = await client.readObject(step.objectKey);
          if (!existing.exists
            || existing.body.length !== step.sizeBytes
            || sha256(existing.body) !== step.sha256) {
            throw new Error(`${step.objectKey} immutable violation`);
          }
        }
      }
      continue;
    }

    if (step.type === "verify-source-raw-object") {
      if (!dryRun) {
        const stored = await client.readObject(step.objectKey);
        if (!stored.exists
          || stored.body.length !== step.sizeBytes
          || sha256(stored.body) !== step.sha256) {
          throw new Error(`${step.objectKey} uploaded checksum mismatch`);
        }
      }
      continue;
    }

    if (step.type === "fetch-source-raw-object") {
      if (!dryRun && !verifyOnly) {
        await fetchSourceRawObject(client, root, step);
      }
      continue;
    }

    if (step.type === "put-release-request-binding-object") {
      const bytes = await readAndVerifySource(root, step);
      if (!dryRun && !verifyOnly) {
        const created = await client.putObjectIfAbsent(step.objectKey, bytes, step);
        if (!created) {
          const existing = await client.readObject(step.objectKey);
          if (!existing.exists) {
            throw new Error(`${step.objectKey} conditional create conflict but object is unavailable`);
          }
          const storedSha256 = sha256(existing.body);
          if (storedSha256 !== step.sha256) {
            throw new Error(`${step.objectKey} immutable violation: stored sha ${storedSha256} != ${step.sha256}`);
          }
        }
      }
      continue;
    }

    if (step.type === "verify-release-request-binding-object") {
      if (!dryRun) {
        const stored = await client.readObject(step.objectKey);
        if (!stored.exists || stored.body.length !== step.sizeBytes
          || sha256(stored.body) !== step.sha256) {
          throw new Error(`${step.objectKey} uploaded checksum mismatch`);
        }
      }
      continue;
    }

    throw new Error(`unsupported publish step: ${step.type}`);
  }
}

/**
 * The live-chain is OCI-PAR-only.  Unlike the generic publisher it never
 * selects the legacy signed/AWS-compatible client, even when those variables
 * happen to be present in the process environment.
 */
export function requireCurrentCapitalLiveChainOciParBaseUrl(env = process.env) {
  const home = homeStorageConfigFromEnv(env);
  if (home) {
    // 기존 파싱 코드가 namespace·bucket을 읽을 수 있도록 PAR 형태의 경로를 유지하되
    // 실제 요청은 마커에 담긴 홈 MinIO 서명 자격증명으로 보낸다.
    const url = new URL("/p/home/n/axvym6vk8g7i/b/easysubway-datapacks/o", home.endpoint);
    Object.defineProperty(url, HOME_SIGNED_STORAGE, { value: Object.freeze(home), enumerable: false });
    return url;
  }
  const value = env?.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL;
  if (typeof value === "string" && CURRENT_LIVE_CHAIN_OCI_PAR.test(value.trim())) {
    return new URL(value.trim());
  }
  throw new Error("current live-chain OCI publication requires the exact Oracle Object Storage PAR base URL");
}

export function isHomeMinioStorageEnv(env = process.env) {
  return homeStorageConfigFromEnv(env) !== null;
}

export function homeObjectStorageClientFromEnv(env = process.env, options = {}) {
  const config = homeStorageConfigFromEnv(env);
  return config ? homeObjectStorageClient(config, options) : null;
}

export function s3SigV4ConfigFromEnv(env = process.env) {
  const rawEndpoint = env?.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT?.trim();
  const rawBucket = env?.EASYSUBWAY_DATAPACK_BUCKET?.trim();
  const region = env?.EASYSUBWAY_OBJECT_STORAGE_REGION?.trim();
  const accessKey = env?.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY?.trim();
  const secretKey = env?.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY?.trim();
  if (!rawEndpoint && !rawBucket && !region && !accessKey && !secretKey) {
    return null;
  }
  const endpointUrl = new URL(requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_ENDPOINT"));
  if (!["http:", "https:"].includes(endpointUrl.protocol) || endpointUrl.username || endpointUrl.password) {
    throw new Error("EASYSUBWAY_OBJECT_STORAGE_ENDPOINT must be a credential-free HTTP(S) URL");
  }
  const bucket = requiredSafeObjectSegment(requireEnv(env, "EASYSUBWAY_DATAPACK_BUCKET"), "EASYSUBWAY_DATAPACK_BUCKET");
  return {
    endpoint: endpointUrl.toString(),
    bucket,
    region: requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_REGION"),
    accessKey: requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY"),
    secretKey: requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY"),
  };
}

function homeStorageConfigFromEnv(env) {
  const endpoint = env?.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT?.trim();
  if (!isAllowedHomeMinioEndpoint(endpoint)) return null;
  const bucket = env?.EASYSUBWAY_DATAPACK_BUCKET?.trim();
  if (bucket !== HOME_MINIO_BUCKET) return null;
  const region = env?.EASYSUBWAY_OBJECT_STORAGE_REGION?.trim();
  const accessKey = env?.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY?.trim();
  const secretKey = env?.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY?.trim();
  if (!region || !accessKey || !secretKey) return null;
  return { endpoint, bucket, region, accessKey, secretKey };
}

export async function publishImmutableObjectPlan({ plan, root, client = null, env = process.env }) {
  const resolvedRoot = path.resolve(root);
  validateImmutableObjectPlan(plan);
  const storage = client ?? objectStorageClient(env);
  for (const step of plan.steps) {
    if (step.type === "put-immutable-bundle-object") {
      await putImmutableObject(storage, resolvedRoot, step);
    } else {
      await verifyImmutableObject(storage, step);
    }
  }
}

async function putImmutableObject(client, root, step) {
  const bytes = await readAndVerifySource(root, step);
  if (await client.putObjectIfAbsent(step.objectKey, bytes, step)) return;
  const existing = await client.readObject(step.objectKey, { maxResponseBytes: step.sizeBytes });
  if (!exactStoredObject(existing, step)) throw new Error(`${step.objectKey} immutable violation`);
}

async function verifyImmutableObject(client, step) {
  const stored = await client.readObject(step.objectKey, { maxResponseBytes: step.sizeBytes });
  if (!exactStoredObject(stored, step)) throw new Error(`${step.objectKey} uploaded checksum mismatch`);
}

function exactStoredObject(stored, step) {
  return stored.exists
    && stored.body.length === step.sizeBytes
    && sha256(stored.body) === step.sha256;
}

function validateImmutableObjectPlan(plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    throw new Error("immutable object plan steps must be a non-empty array");
  }
  for (const step of plan.steps) {
    if (!new Set(["put-immutable-bundle-object", "verify-immutable-bundle-object"]).has(step.type)) {
      throw new Error(`unsupported immutable object step: ${step.type}`);
    }
    safeRelativeObjectPath(requireString(step.objectKey, "step.objectKey"), "step.objectKey");
    safeRelativeObjectPath(requireString(step.sourcePath, "step.sourcePath"), "step.sourcePath");
    if (!/^[a-f0-9]{64}$/.test(step.sha256)) throw new Error(`${step.objectKey} sha256 must be lowercase hex`);
    if (!Number.isInteger(step.sizeBytes) || step.sizeBytes < 1) {
      throw new Error(`${step.objectKey} sizeBytes must be a positive integer`);
    }
  }
}

function createPutObjectIfMatch({ readObject, conditionalPut }) {
  return async (key, bytes, step, { expectedPreviousSha256 } = {}) => {
    if (expectedPreviousSha256 !== null && (typeof expectedPreviousSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedPreviousSha256))) {
      throw new Error(`${key} expectedPreviousSha256 must be null or 64-char lowercase hex`);
    }
    if (expectedPreviousSha256 === null) {
      const response = await conditionalPut(key, bytes, step, { "if-none-match": "*" });
      if (response.statusCode === 412) {
        throw new Error(`${key} CAS precondition failed; concurrent publish preserved`);
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} CAS PUT failed with HTTP ${response.statusCode}${response.errorSuffix ?? ""}`);
      }
      return { created: true, previousSha256: null };
    }
    const existing = await readObject(key);
    if (!existing.exists) {
      throw new Error(`${key} CAS precondition failed: expected existing object ${expectedPreviousSha256} but object is missing`);
    }
    const actualSha256 = sha256(existing.body);
    if (actualSha256 !== expectedPreviousSha256) {
      throw new Error(`${key} CAS precondition failed: expected previous sha256 ${expectedPreviousSha256}, got ${actualSha256}`);
    }
    if (typeof existing.etag !== "string" || existing.etag.trim() === "") {
      throw new Error(`${key} CAS precondition failed: GET response is missing ETag`);
    }
    const response = await conditionalPut(key, bytes, step, { "if-match": existing.etag });
    if (response.statusCode === 412) {
      throw new Error(`${key} CAS precondition failed; concurrent publish preserved`);
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`${key} CAS PUT failed with HTTP ${response.statusCode}${response.errorSuffix ?? ""}`);
    }
    return { created: false, previousSha256: actualSha256 };
  };
}

function parseExpectedCurrentSha256Arg(rawValue) {
  if (rawValue === undefined) return undefined;
  const trimmed = String(rawValue).trim();
  if (trimmed === "absent") return null;
  if (/^[a-f0-9]{64}$/.test(trimmed)) return trimmed;
  throw new Error("--expected-current-sha256 must be 'absent' or a 64-char lowercase hex SHA-256");
}

function resolveExpectedPreviousSha256(step, cliExpectedCurrentSha256) {
  if (step.expectedPreviousSha256 !== undefined && cliExpectedCurrentSha256 !== undefined
    && step.expectedPreviousSha256 !== cliExpectedCurrentSha256) {
    throw new Error(`${step.objectKey} expectedPreviousSha256 conflicts with --expected-current-sha256`);
  }
  return step.expectedPreviousSha256 !== undefined
    ? step.expectedPreviousSha256
    : cliExpectedCurrentSha256;
}

export function objectStorageClient(env = process.env) {
  const home = homeStorageConfigFromEnv(env);
  if (home) {
    return homeObjectStorageClient(home);
  }
  const preauthBaseUrl = env?.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL?.trim();
  if (preauthBaseUrl) {
    return preauthenticatedObjectStorageClient(new URL(preauthBaseUrl));
  }

  const endpoint = new URL(requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_ENDPOINT"));
  const bucket = requiredSafeObjectSegment(requireEnv(env, "EASYSUBWAY_DATAPACK_BUCKET"), "EASYSUBWAY_DATAPACK_BUCKET");
  const region = requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_REGION");
  const accessKey = requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY");
  const secretKey = requireEnv(env, "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY");

  const readObject = async (key) => {
    const response = await signedRequest({
      endpoint, bucket, key, region, accessKey, secretKey,
      method: "GET", body: Buffer.alloc(0),
    });
    if (response.statusCode === 404) return { exists: false };
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`${key} GET failed with HTTP ${response.statusCode}`);
    }
    return { exists: true, body: response.body, etag: response.headers.etag ?? null };
  };
  const conditionalPut = (key, bytes, step, extraHeaders) => signedRequest({
    endpoint,
    bucket,
    key,
    region,
    accessKey,
    secretKey,
    method: "PUT",
    body: bytes,
    headers: {
      "content-length": String(bytes.length),
      "content-type": contentTypeForKey(key),
      "cache-control": cacheControlForKey(key),
      "x-amz-meta-sha256": step.sha256,
      "x-amz-meta-size-bytes": String(step.sizeBytes),
      ...extraHeaders,
    },
  });

  return {
    putObject: async (key, bytes, step) => {
      const response = await conditionalPut(key, bytes, step, {});
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} PUT failed with HTTP ${response.statusCode}`);
      }
    },
    putObjectIfAbsent: async (key, bytes, step) => {
      const response = await conditionalPut(key, bytes, step, { "if-none-match": "*" });
      if (response.statusCode === 412) return false;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} conditional PUT failed with HTTP ${response.statusCode}`);
      }
      return true;
    },
    putObjectIfMatch: createPutObjectIfMatch({ readObject, conditionalPut }),
    verifyObject: async (key, step) => {
      const response = await signedRequest({
        endpoint,
        bucket,
        key,
        region,
        accessKey,
        secretKey,
        method: "HEAD",
        body: Buffer.alloc(0),
      });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} HEAD failed with HTTP ${response.statusCode}`);
      }
      if (Number(response.headers["content-length"]) !== step.sizeBytes) {
        throw new Error(`${key} uploaded size mismatch`);
      }
      if (response.headers["x-amz-meta-sha256"] !== step.sha256) {
        throw new Error(`${key} uploaded checksum mismatch`);
      }
      const expectedCacheControl = cacheControlForKey(key);
      if (response.headers["cache-control"] !== expectedCacheControl) {
        throw new Error(`${key} cache-control mismatch: ${response.headers["cache-control"]} != ${expectedCacheControl}`);
      }
    },
    headObject: async (key) => {
      const response = await signedRequest({
        endpoint, bucket, key, region, accessKey, secretKey,
        method: "HEAD", body: Buffer.alloc(0),
      });
      if (response.statusCode === 404) return { exists: false };
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} HEAD failed with HTTP ${response.statusCode}`);
      }
      return { exists: true, sha256: response.headers["x-amz-meta-sha256"] };
    },
    readObject,
    listObjects: createListObjectsV2({
      signedCall: (query, { maxResponseBytes } = {}) => signedRequest({
        endpoint,
        bucket,
        key: "",
        query,
        region,
        accessKey,
        secretKey,
        method: "GET",
        body: Buffer.alloc(0),
        maxResponseBytes,
      }),
      failureSuffix: (body) => s3ErrorCodeSuffix(body),
    }),
  };
}

export function preauthenticatedObjectStorageClient(baseUrl, { includeErrorBody = true, requestImpl = unsignedRequest } = {}) {
  const home = baseUrl?.[HOME_SIGNED_STORAGE];
  if (home) return homeObjectStorageClient(home, { includeErrorBody });
  const failureSuffix = (body) => includeErrorBody ? errorBodySuffix(body) : "";
  const boundedRequest = (options) => requestImpl({
    ...options,
    timeoutMs: boundedOciParTimeoutMs(options.body?.length ?? 0, options.maxResponseBytes ?? 0),
    maxResponseBytes: options.maxResponseBytes ?? OCI_PAR_MAX_RESPONSE_BYTES,
  });
  return {
    // verifyObject가 실제 GET 본문으로 크기·sha256을 계산한다(같은 원본 재확인이 요구하는 능력, #911 F4).
    verifiesObjectBytes: true,
    putObject: async (key, bytes, step) => {
      const response = await boundedRequest({
        url: preauthObjectUrl(baseUrl, key),
        method: "PUT",
        body: bytes,
        headers: {
          "content-length": String(bytes.length),
          "content-type": contentTypeForKey(key),
          "cache-control": cacheControlForKey(key),
          "opc-meta-sha256": step.sha256,
          "opc-meta-size-bytes": String(step.sizeBytes),
        },
      });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} PUT failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
    },
    putObjectIfAbsent: async (key, bytes, step) => {
      const url = preauthObjectUrl(baseUrl, key);
      let response;
      try {
        response = await boundedRequest({
          url,
          method: "PUT",
          body: bytes,
          headers: {
            "content-length": String(bytes.length),
            "content-type": contentTypeForKey(key),
            "cache-control": cacheControlForKey(key),
            "if-none-match": "*",
            "opc-meta-sha256": step.sha256,
            "opc-meta-size-bytes": String(step.sizeBytes),
          },
        });
      } catch (error) {
        if (!LATE_WRITE_SOCKET_ERROR_CODES.has(error?.code)) throw error;
        // RFC 7230 §6.6: 대용량 조건부 PUT 중 서버가 412와 함께 연결을 닫아 TCP RST가 먼저 도착하면
        // 412 대신 EPIPE/ECONNRESET이 날 수 있다. 객체가 이미 존재함이 확인될 때만 412(false)로 판정하고
        // 부재(404)·조회 실패 시에는 원래 네트워크 오류를 그대로 던진다(fail closed).
        const probe = await boundedRequest({
          url,
          method: "GET",
          body: Buffer.alloc(0),
          maxResponseBytes: step?.sizeBytes ?? bytes.length,
        }).catch(() => null);
        if (probe && probe.statusCode >= 200 && probe.statusCode < 300) return false;
        throw error;
      }
      if (response.statusCode === 412) return false;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} conditional PUT failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      return true;
    },
    verifyObject: async (key, step) => {
      const response = await boundedRequest({
        url: preauthObjectUrl(baseUrl, key),
        method: "GET",
        body: Buffer.alloc(0),
        maxResponseBytes: step.sizeBytes,
      });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      if (response.body.length !== step.sizeBytes) {
        throw new Error(`${key} uploaded size mismatch`);
      }
      if (sha256(response.body) !== step.sha256) {
        throw new Error(`${key} uploaded checksum mismatch`);
      }
      const expectedCacheControl = cacheControlForKey(key);
      if (response.headers["cache-control"] !== expectedCacheControl) {
        console.warn(`warning: ${key} cache-control not verified in preauth mode (got ${response.headers["cache-control"] ?? "none"})`);
      }
    },
    headObject: async (key) => {
      const response = await boundedRequest({ url: preauthObjectUrl(baseUrl, key), method: "GET", body: Buffer.alloc(0) });
      if (response.statusCode === 404) return { exists: false };
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      return { exists: true, sha256: sha256(response.body) };
    },
    readObject: async (key, { maxResponseBytes } = {}) => {
      const response = await boundedRequest({
        url: preauthObjectUrl(baseUrl, key), method: "GET", body: Buffer.alloc(0),
        maxResponseBytes,
      });
      if (response.statusCode === 404) return { exists: false };
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      return { exists: true, body: response.body, etag: response.headers.etag ?? null };
    },
    putObjectIfMatch: createPutObjectIfMatch({
      readObject: async (key) => {
        const response = await boundedRequest({ url: preauthObjectUrl(baseUrl, key), method: "GET", body: Buffer.alloc(0) });
        if (response.statusCode === 404) return { exists: false };
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
        }
        return { exists: true, body: response.body, etag: response.headers.etag ?? null };
      },
      conditionalPut: async (key, bytes, step, extraHeaders) => {
        const response = await boundedRequest({
          url: preauthObjectUrl(baseUrl, key),
          method: "PUT",
          body: bytes,
          headers: {
            "content-length": String(bytes.length),
            "content-type": contentTypeForKey(key),
            "cache-control": cacheControlForKey(key),
            "opc-meta-sha256": step.sha256,
            "opc-meta-size-bytes": String(step.sizeBytes),
            ...extraHeaders,
          },
        });
        return { statusCode: response.statusCode, errorSuffix: failureSuffix(response.body) };
      },
    }),
  };
}

export function homeObjectStorageClient(config, { includeErrorBody = true, requestImpl = signedRequest } = {}) {
  const endpoint = new URL(config.endpoint);
  const failureSuffix = (body) => includeErrorBody ? errorBodySuffix(body) : "";
  const call = (method, key, body, headers = {}) => requestImpl({
    endpoint,
    bucket: config.bucket,
    key,
    region: config.region,
    accessKey: config.accessKey,
    secretKey: config.secretKey,
    method,
    body,
    headers,
  });
  return {
    verifiesObjectBytes: true,
    putObject: async (key, bytes, step) => {
      const response = await call("PUT", key, bytes, {
        "content-length": String(bytes.length),
        "content-type": contentTypeForKey(key),
        "cache-control": cacheControlForKey(key),
        "x-amz-meta-sha256": step.sha256,
        "x-amz-meta-size-bytes": String(step.sizeBytes),
      });
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} PUT failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
    },
    putObjectIfAbsent: async (key, bytes, step) => {
      const response = await call("PUT", key, bytes, {
        "content-length": String(bytes.length),
        "content-type": contentTypeForKey(key),
        "cache-control": cacheControlForKey(key),
        "if-none-match": "*",
        "x-amz-meta-sha256": step.sha256,
        "x-amz-meta-size-bytes": String(step.sizeBytes),
      });
      if (response.statusCode === 412) return false;
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} conditional PUT failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      return true;
    },
    verifyObject: async (key, step) => {
      const response = await call("GET", key, Buffer.alloc(0));
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      if (response.body.length !== step.sizeBytes) {
        throw new Error(`${key} uploaded size mismatch`);
      }
      if (sha256(response.body) !== step.sha256) {
        throw new Error(`${key} uploaded checksum mismatch`);
      }
      const expectedCacheControl = cacheControlForKey(key);
      if (response.headers["cache-control"] !== expectedCacheControl) {
        throw new Error(`${key} cache-control mismatch: ${response.headers["cache-control"]} != ${expectedCacheControl}`);
      }
    },
    headObject: async (key) => {
      const response = await call("HEAD", key, Buffer.alloc(0));
      if (response.statusCode === 404) return { exists: false };
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} HEAD failed with HTTP ${response.statusCode}`);
      }
      return { exists: true, sha256: response.headers["x-amz-meta-sha256"] };
    },
    readObject: async (key, { maxResponseBytes } = {}) => {
      const response = await call("GET", key, Buffer.alloc(0));
      if (response.statusCode === 404) return { exists: false };
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      if (maxResponseBytes !== undefined && response.body.length > maxResponseBytes) {
        throw new Error(`${key} GET response exceeds bounded size`);
      }
      return { exists: true, body: response.body, etag: response.headers.etag ?? null };
    },
    putObjectIfMatch: createPutObjectIfMatch({
      readObject: async (key) => {
        const response = await call("GET", key, Buffer.alloc(0));
        if (response.statusCode === 404) return { exists: false };
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw new Error(`${key} GET failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
        }
        return { exists: true, body: response.body, etag: response.headers.etag ?? null };
      },
      conditionalPut: async (key, bytes, step, extraHeaders) => {
        const response = await call("PUT", key, bytes, {
          "content-length": String(bytes.length),
          "content-type": contentTypeForKey(key),
          "cache-control": cacheControlForKey(key),
          "x-amz-meta-sha256": step.sha256,
          "x-amz-meta-size-bytes": String(step.sizeBytes),
          ...extraHeaders,
        });
        return { statusCode: response.statusCode, errorSuffix: failureSuffix(response.body) };
      },
    }),
    listObjects: createListObjectsV2({
      signedCall: (query, { maxResponseBytes } = {}) => signedRequest({
        endpoint,
        bucket: config.bucket,
        key: "",
        query,
        region: config.region,
        accessKey: config.accessKey,
        secretKey: config.secretKey,
        method: "GET",
        body: Buffer.alloc(0),
        maxResponseBytes,
      }),
      failureSuffix: (body) => s3ErrorCodeSuffix(body) || failureSuffix(body),
    }),
  };
}

export function parseListObjectsV2Xml(
  bytes,
  { maxBytes = MAX_LIST_OBJECTS_XML_BYTES, maxEntries = MAX_LIST_OBJECTS_PER_PAGE } = {},
) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? "");
  const { raw } = decodeXmlBytes(buffer, {
    maxBytes,
    respectDeclaredEncoding: true,
    rejectReplacementChar: true,
    label: "S3 ListObjectsV2 XML",
  });
  if (/<!(?:DOCTYPE|ENTITY)\b/iu.test(raw)) {
    throw new Error("S3 ListObjectsV2 XML must not contain DOCTYPE or ENTITY declarations");
  }
  const rootMatch = /<ListBucketResult\b[^>]*>([\s\S]*)<\/ListBucketResult>/u.exec(raw);
  if (!rootMatch) {
    throw new Error("S3 ListObjectsV2 response must contain a complete ListBucketResult XML element");
  }
  const rootBody = rootMatch[1];
  const rootWithoutContents = rootBody.replace(/<Contents>[\s\S]*?<\/Contents>/gu, "");

  const encodingTypeMatch = /<EncodingType>([\s\S]*?)<\/EncodingType>/u.exec(rootWithoutContents);
  const encodingType = encodingTypeMatch
    ? decodeXmlEntities(encodingTypeMatch[1].trim(), { label: "S3 ListObjectsV2 EncodingType" })
    : "";
  if (encodingType !== "" && encodingType !== "url") {
    throw new Error(`unsupported S3 ListObjectsV2 EncodingType: ${encodingType}`);
  }

  const truncatedMatch = /<IsTruncated>([\s\S]*?)<\/IsTruncated>/u.exec(rootWithoutContents);
  if (!truncatedMatch) {
    throw new Error("S3 ListObjectsV2 IsTruncated is missing");
  }
  const truncatedText = truncatedMatch[1].trim();
  if (truncatedText !== "true" && truncatedText !== "false") {
    throw new Error(`S3 ListObjectsV2 IsTruncated is invalid: ${truncatedText}`);
  }
  const isTruncated = truncatedText === "true";

  const objects = [];
  for (const match of rootBody.matchAll(/<Contents>([\s\S]*?)<\/Contents>/gu)) {
    if (objects.length >= maxEntries) {
      throw new Error(`S3 ListObjectsV2 page exceeds maximum entries (${maxEntries})`);
    }
    const block = match[1];
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/u.exec(block);
    if (!keyMatch) {
      throw new Error("S3 ListObjectsV2 Contents entry is missing Key");
    }
    let key = decodeXmlEntities(keyMatch[1], { label: "S3 ListObjectsV2 Key" });
    if (encodingType === "url") {
      try {
        key = decodeURIComponent(key.replaceAll("+", "%20"));
      } catch {
        throw new Error("S3 ListObjectsV2 URL-encoded Key is malformed");
      }
    }
    if (key.length === 0) {
      throw new Error("S3 ListObjectsV2 Key must be non-empty");
    }
    const etagMatch = /<ETag>([\s\S]*?)<\/ETag>/u.exec(block);
    const etag = etagMatch
      ? decodeXmlEntities(etagMatch[1].trim(), { label: "S3 ListObjectsV2 ETag" })
      : null;
    const sizeMatch = /<Size>([\s\S]*?)<\/Size>/u.exec(block);
    let sizeBytes = null;
    if (sizeMatch) {
      const sizeText = sizeMatch[1].trim();
      if (!/^(?:0|[1-9][0-9]*)$/u.test(sizeText)) {
        throw new Error("S3 ListObjectsV2 Size is invalid");
      }
      sizeBytes = Number(sizeText);
      if (!Number.isSafeInteger(sizeBytes)) {
        throw new Error("S3 ListObjectsV2 Size exceeds safe integer range");
      }
    }
    objects.push({ key, etag, sizeBytes });
  }

  let nextContinuationToken;
  if (isTruncated) {
    const tokenMatch = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/u.exec(rootWithoutContents);
    nextContinuationToken = tokenMatch
      ? decodeXmlEntities(tokenMatch[1].trim(), { label: "S3 ListObjectsV2 NextContinuationToken" })
      : "";
    if (!nextContinuationToken) {
      throw new Error("S3 ListObjectsV2 NextContinuationToken is missing when IsTruncated is true");
    }
  }
  return { objects, isTruncated, nextContinuationToken };
}

function s3ErrorCodeSuffix(body) {
  if (!body || body.length === 0) return "";
  const snippet = Buffer.from(body.subarray(0, Math.min(body.length, 4096))).toString("utf8");
  const code = /<Code>([A-Za-z0-9._-]{1,64})<\/Code>/u.exec(snippet)?.[1];
  return code ? ` (${code})` : "";
}

function createListObjectsV2({ signedCall, failureSuffix }) {
  return async (
    prefix = "",
    {
      maxKeys = 1_000,
      maxPages = MAX_LIST_OBJECTS_PAGES,
      maxObjects = MAX_LIST_OBJECTS_TOTAL,
      maxXmlBytes = MAX_LIST_OBJECTS_XML_BYTES,
    } = {},
  ) => {
    if (!Number.isSafeInteger(maxKeys) || maxKeys < 1 || maxKeys > 1_000) {
      throw new Error("S3 ListObjectsV2 maxKeys must be an integer between 1 and 1000");
    }
    const objects = [];
    const seenTokens = new Set();
    let continuationToken;
    let pages = 0;
    do {
      if (continuationToken !== undefined) {
        if (seenTokens.has(continuationToken)) {
          throw new Error("immutable catalog pagination did not advance");
        }
        seenTokens.add(continuationToken);
      }
      pages += 1;
      if (pages > maxPages) {
        throw new Error(`immutable catalog pagination exceeds ${maxPages} pages`);
      }
      const response = await signedCall(
        {
          "list-type": "2",
          prefix: prefix || undefined,
          "max-keys": String(maxKeys),
          "continuation-token": continuationToken,
        },
        { maxResponseBytes: maxXmlBytes },
      );
      if (response.statusCode !== 200) {
        throw new Error(`immutable catalog listing failed with HTTP ${response.statusCode}${failureSuffix(response.body)}`);
      }
      const page = parseListObjectsV2Xml(response.body, { maxBytes: maxXmlBytes });
      if (objects.length + page.objects.length > maxObjects) {
        throw new Error(`immutable catalog listing exceeds maximum objects (${maxObjects})`);
      }
      for (const entry of page.objects) {
        objects.push(entry);
      }
      continuationToken = page.isTruncated ? page.nextContinuationToken : undefined;
    } while (continuationToken !== undefined);
    return objects;
  };
}

export async function signedRequest(options) {
  const canonicalQuery = options.query !== undefined ? canonicalQueryString(options.query) : "";
  const requestUrl = objectUrl(options.endpoint, options.bucket, options.key ?? "", canonicalQuery);
  const body = options.body ?? Buffer.alloc(0);
  const payloadHash = options.method === "HEAD" ? emptySha256 : sha256(body);
  const amzDate = amzTimestamp(new Date());
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: requestUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(options.headers ?? {}),
  };
  const authorization = authorizationHeader({
    accessKey: options.accessKey,
    secretKey: options.secretKey,
    region: options.region,
    method: options.method,
    requestUrl,
    canonicalQuery,
    headers,
    payloadHash,
    dateStamp,
    amzDate,
  });
  const timeoutMs = options.timeoutMs ?? SIGNED_REQUEST_TIMEOUT_MS;
  const maxResponseBytes = options.maxResponseBytes ?? SIGNED_REQUEST_MAX_RESPONSE_BYTES;
  const transport = requestUrl.protocol === "https:" ? https : http;
  return await new Promise((resolve, reject) => {
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const request = transport.request(
      requestUrl,
      {
        method: options.method,
        headers: {
          ...headers,
          authorization,
        },
      },
      (response) => {
        const chunks = [];
        let totalBytes = 0;
        response.on("data", (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes > maxResponseBytes) {
            const limitError = new Error(`object storage response exceeds maximum size (${maxResponseBytes} bytes)`);
            request.destroy(limitError);
            fail(limitError);
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", fail);
        response.on("end", () => {
          if (settled) return;
          if (!response.complete) {
            fail(new Error("object storage response truncated before completion"));
            return;
          }
          settled = true;
          response.body = Buffer.concat(chunks, totalBytes);
          resolve(response);
        });
      },
    );
    request.setTimeout(timeoutMs, () => {
      const timeoutError = new Error(`request timeout after ${timeoutMs}ms`);
      request.destroy(timeoutError);
      fail(timeoutError);
    });
    request.on("error", fail);
    if (options.method !== "HEAD" && body.length > 0) {
      request.write(body);
    }
    request.end();
  });
}

async function unsignedRequest(options) {
  const transport = options.url.protocol === "https:" ? https : http;
  const body = Buffer.isBuffer(options.body)
    ? options.body
    : options.body != null
      ? Buffer.from(options.body)
      : Buffer.alloc(0);
  const hasBody = options.method !== "HEAD" && body.length > 0;
  const rawHeaders = { ...(options.headers ?? {}) };
  const hasExpect = Object.keys(rawHeaders).some((key) => key.toLowerCase() === "expect");
  const useExpectContinue = hasBody && body.length >= OCI_PAR_EXPECT_CONTINUE_THRESHOLD_BYTES && !hasExpect;
  const headers = useExpectContinue ? { ...rawHeaders, expect: "100-continue" } : rawHeaders;
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let responseSize = 0;
    let settled = false;
    let responseReceived = false;
    let bodyStarted = false;
    let bodyFinished = !hasBody;
    let continueTimer = null;
    let continueImmediate = null;
    let attachedSocket = null;
    let onSocketError = null;
    let onSocketClose = null;
    let request = null;
    const clearTimers = () => {
      if (continueTimer !== null) {
        clearTimeout(continueTimer);
        continueTimer = null;
      }
      if (continueImmediate !== null) {
        clearImmediate(continueImmediate);
        continueImmediate = null;
      }
    };
    const detachSocketListeners = () => {
      if (!attachedSocket) return;
      if (onSocketError) attachedSocket.off("error", onSocketError);
      if (onSocketClose) attachedSocket.off("close", onSocketClose);
      attachedSocket = null;
      onSocketError = null;
      onSocketClose = null;
    };
    const destroyTransport = () => {
      if (request && !request.destroyed) request.destroy();
      // Node HTTP responseOnEnd가 이미 request.socket을 null로 분리했을 수 있으므로 attachedSocket도 직접 닫는다.
      if (attachedSocket && !attachedSocket.destroyed) attachedSocket.destroy();
      if (attachedSocket?.closed) detachSocketListeners();
    };
    const fail = (error) => {
      clearTimers();
      if (settled) return;
      settled = true;
      destroyTransport();
      reject(error);
    };
    request = transport.request(
      options.url,
      {
        method: options.method,
        headers,
      },
      (response) => {
        responseReceived = true;
        clearTimers();
        const isSuccess = response.statusCode >= 200 && response.statusCode < 300;
        const responseByteLimit = isSuccess ? options.maxResponseBytes : OCI_PAR_ERROR_RESPONSE_MAX_BYTES;
        response.on("data", (chunk) => {
          responseSize += chunk.length;
          if (responseSize > responseByteLimit) {
            response.destroy(new Error("OCI PAR response exceeds bounded size"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", fail);
        response.on("close", () => {
          if (!settled && !response.complete) {
            fail(new Error("OCI PAR response aborted before completion"));
          }
        });
        response.on("end", () => {
          if (settled) return;
          if (!response.complete) {
            fail(new Error("OCI PAR response truncated before completion"));
            return;
          }
          settled = true;
          response.body = Buffer.concat(chunks);
          // 본문 미완료 조기 응답은 반쯤 쓴 소켓이 keep-alive 풀에 돌아가지 않게 닫고(후속 TLSSocket EPIPE는
          // 소켓 close까지 onSocketError가 흡수), 본문 전송이 끝난 응답(>=400 포함)은 즉시 리스너를 해제해 누수를 막는다.
          if (hasBody && (!bodyFinished || !request.writableFinished)) {
            destroyTransport();
          } else {
            detachSocketListeners();
          }
          resolve(response);
        });
      },
    );
    if (hasBody) {
      request.on("socket", (socket) => {
        detachSocketListeners();
        attachedSocket = socket;
        onSocketError = (error) => {
          if (settled) {
            if (!socket.destroyed) socket.destroy();
            return;
          }
          if (responseReceived && LATE_WRITE_SOCKET_ERROR_CODES.has(error?.code)) {
            return;
          }
          fail(error);
        };
        onSocketClose = () => {
          detachSocketListeners();
        };
        socket.on("error", onSocketError);
        socket.once("close", onSocketClose);
      });
    }
    request.setTimeout(options.timeoutMs, () => request.destroy(new Error("OCI PAR request timed out")));
    request.on("error", (error) => {
      if ((settled || responseReceived) && LATE_WRITE_SOCKET_ERROR_CODES.has(error?.code)) return;
      fail(error);
    });
    let offset = 0;
    const pumpBody = () => {
      while (offset < body.length) {
        if (settled || responseReceived || request.destroyed) return;
        const end = Math.min(offset + OCI_PAR_WRITE_CHUNK_BYTES, body.length);
        const chunk = body.subarray(offset, end);
        offset = end;
        if (!request.write(chunk)) {
          request.once("drain", pumpBody);
          return;
        }
      }
      if (settled || responseReceived || request.destroyed) return;
      bodyFinished = true;
      request.end();
    };
    const startBody = () => {
      clearTimers();
      if (bodyStarted || settled || responseReceived || request.destroyed) return;
      bodyStarted = true;
      pumpBody();
    };
    if (!hasBody) {
      request.end();
    } else if (useExpectContinue) {
      request.once("continue", () => {
        clearTimers();
        // 100 Continue 직후 같은 패킷에 실린 조기 412 응답이 파싱될 틈을 준 뒤 본문을 보낸다.
        continueImmediate = setImmediate(startBody);
      });
      continueTimer = setTimeout(startBody, OCI_PAR_EXPECT_CONTINUE_WAIT_MS);
    } else {
      startBody();
    }
  });
}

function authorizationHeader(input) {
  const canonical = canonicalRequest(
    input.method,
    input.requestUrl,
    input.headers,
    input.payloadHash,
    input.canonicalQuery,
  );
  const scope = `${input.dateStamp}/${input.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    input.amzDate,
    scope,
    sha256(Buffer.from(canonical)),
  ].join("\n");
  const signature = hmac(signingKey(input.secretKey, input.dateStamp, input.region), stringToSign).toString("hex");
  return `AWS4-HMAC-SHA256 Credential=${input.accessKey}/${scope}, SignedHeaders=${signedHeaders(input.headers)}, Signature=${signature}`;
}

function canonicalRequest(method, requestUrl, headers, payloadHash, canonicalQuery = undefined) {
  const canonicalHeaders = Object.entries(lowercaseHeaders(headers))
    .sort(([left], [right]) => codepointCompare(left, right))
    .map(([key, value]) => `${key}:${String(value).trim().replace(/\s+/g, " ")}`)
    .join("\n");
  const query = canonicalQuery !== undefined ? canonicalQuery : canonicalQueryString(requestUrl.searchParams);
  return [
    method,
    requestUrl.pathname,
    query,
    `${canonicalHeaders}\n`,
    signedHeaders(headers),
    payloadHash,
  ].join("\n");
}

function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function canonicalQueryString(query) {
  if (!query) return "";
  const entries = query instanceof URLSearchParams
    ? [...query.entries()]
    : query instanceof Map
      ? [...query.entries()]
      : Object.entries(query);
  return entries
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)])
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => (
      codepointCompare(leftKey, rightKey) || codepointCompare(leftValue, rightValue)
    ))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

function signedHeaders(headers) {
  return Object.keys(lowercaseHeaders(headers)).sort(codepointCompare).join(";");
}

function lowercaseHeaders(headers) {
  return Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
}

function signingKey(secretKey, dateStamp, region) {
  const dateKey = hmac(`AWS4${secretKey}`, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function hmac(key, value) {
  return createHmac("sha256", key).update(value).digest();
}

async function readAndVerifySource(root, step) {
  const sourcePath = safeRelativeObjectPath(requireString(step.sourcePath, "step.sourcePath"), "step.sourcePath");
  const bytes = await readFile(path.join(root, sourcePath));
  if (bytes.length !== step.sizeBytes) {
    throw new Error(`${step.objectKey} source size mismatch`);
  }
  const checksum = sha256(bytes);
  if (checksum !== step.sha256) {
    throw new Error(`${step.objectKey} source checksum mismatch`);
  }
  return bytes;
}

async function fetchSourceRawObject(client, root, step) {
  const destinationPath = safeRelativeObjectPath(
    requireString(step.destinationPath, "step.destinationPath"),
    "step.destinationPath",
  );
  const outputPath = await safeCreateNewOutputPath(root, destinationPath);
  let output;
  try {
    output = await open(outputPath, "wx", 0o600);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new Error(`${destinationPath} create-new destination already exists`);
    }
    throw error;
  }

  let complete = false;
  try {
    const stored = await client.readObject(step.objectKey);
    if (!stored.exists) {
      throw new Error(`${step.objectKey} source object is unavailable`);
    }
    if (stored.body.length !== step.sizeBytes) {
      throw new Error(`${step.objectKey} source size mismatch`);
    }
    if (sha256(stored.body) !== step.sha256) {
      throw new Error(`${step.objectKey} source checksum mismatch`);
    }
    await output.writeFile(stored.body);
    await output.sync();
    await output.close();
    output = null;

    const written = await readFile(outputPath);
    if (written.length !== step.sizeBytes || sha256(written) !== step.sha256) {
      throw new Error(`${step.objectKey} downloaded file checksum mismatch`);
    }
    complete = true;
  } finally {
    if (output) {
      await output.close().catch(() => {});
    }
    if (!complete) {
      await unlink(outputPath).catch((error) => {
        if (error?.code !== "ENOENT") throw error;
      });
    }
  }
}

async function safeCreateNewOutputPath(root, destinationPath) {
  const rootStat = await lstat(root);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error("fetch destination root must be a real directory, not a symlink");
  let parent = root;
  for (const segment of path.posix.dirname(destinationPath).split("/")) {
    if (segment === "." || segment === "") continue;
    parent = path.join(parent, segment);
    const stat = await lstat(parent);
    if (stat.isSymbolicLink()) throw new Error(`${destinationPath} parent must not be a symlink`);
    if (!stat.isDirectory()) throw new Error(`${destinationPath} parent must be a directory`);
  }
  return path.join(root, destinationPath);
}

async function safeCreateNewAbsoluteOutputPath(destinationPath) {
  const output = path.resolve(destinationPath);
  const parent = path.dirname(output);
  const stat = await lstat(parent);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("current live-chain fetch destination parent must be a real directory");
  }
  return output;
}

function validatePlan(plan) {
  if (!plan || typeof plan !== "object" || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    throw new Error("publish plan steps must be a non-empty array");
  }
  for (const step of plan.steps) {
    requireString(step.type, "step.type");
    requireString(step.objectKey, "step.objectKey");
    safeRelativeObjectPath(step.objectKey, "step.objectKey");
    if (step.sourcePath !== undefined) {
      safeRelativeObjectPath(step.sourcePath, "step.sourcePath");
    }
    if (step.destinationPath !== undefined) {
      safeRelativeObjectPath(step.destinationPath, "step.destinationPath");
    }
    if (step.type === "fetch-source-raw-object" && step.destinationPath === undefined) {
      throw new Error("fetch-source-raw-object destinationPath is required");
    }
    if (step.sha256 !== undefined && !/^[a-f0-9]{64}$/.test(step.sha256)) {
      throw new Error(`${step.objectKey} sha256 must be lowercase hex`);
    }
    if (step.sizeBytes !== undefined && (!Number.isInteger(step.sizeBytes) || step.sizeBytes < 1)) {
      throw new Error(`${step.objectKey} sizeBytes must be a positive integer`);
    }
    if (
      step.expectedPreviousSha256 !== undefined
      && step.expectedPreviousSha256 !== null
      && (typeof step.expectedPreviousSha256 !== "string" || !/^[a-f0-9]{64}$/.test(step.expectedPreviousSha256))
    ) {
      throw new Error(`${step.objectKey} expectedPreviousSha256 must be null or lowercase hex sha256`);
    }
  }
}

function objectUrl(endpoint, bucket, key = "", canonicalQuery = "") {
  const url = new URL(endpoint.toString());
  const basePath = url.pathname.replace(/\/+$/, "");
  const encodedBucket = encodeRfc3986(bucket);
  if (key === "") {
    url.pathname = `${basePath}/${encodedBucket}`;
  } else {
    url.pathname = `${basePath}/${encodedBucket}/${safeRelativeObjectPath(key, "objectKey")
      .split("/")
      .map((segment) => encodeRfc3986(segment))
      .join("/")}`;
  }
  url.search = canonicalQuery ? `?${canonicalQuery}` : "";
  return url;
}

function preauthObjectUrl(baseUrl, key) {
  const url = new URL(baseUrl.toString());
  const basePath = url.pathname.replace(/\/+$/, "");
  url.pathname = `${basePath}/${safeRelativeObjectPath(key, "objectKey")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/")}`;
  return url;
}

function errorBodySuffix(body) {
  const text = body?.toString("utf8").trim();
  return text ? `: ${text.slice(0, 500)}` : "";
}

function parseArgs(argv) {
  return parseFlagMap(argv, {
    valueFlags: ["plan", "root", "expected-current-sha256"],
    booleanFlags: ["dry-run", "verify-only"],
  });
}

function requireArg(args, name) {
  return requireCliArg(args, name);
}

function requireEnv(env, name) {
  const value = env?.[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

function requiredSafeObjectSegment(value, label) {
  if (!/^[A-Za-z0-9._-]+$/.test(value) || value === "." || value === "..") {
    throw new Error(`${label} must be a safe object storage segment`);
  }
  return value;
}

function requireString(value, label) {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function safeRelativeObjectPath(value, label) {
  if (/%[0-9a-f]{2}/i.test(value)) {
    throw new Error(`${label} must be a safe relative object key`);
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) || value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    throw new Error(`${label} must be a safe relative object key`);
  }
  if (value.split("/").includes("..")) {
    throw new Error(`${label} must be a safe relative object key`);
  }
  const normalized = path.posix.normalize(value);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
    throw new Error(`${label} must be a safe relative object key`);
  }
  return normalized;
}

function contentTypeForKey(key) {
  if (key.endsWith(".json")) {
    return "application/json";
  }
  if (key.endsWith(".pdf")) {
    return "application/pdf";
  }
  if (key.endsWith(".svg")) {
    return "image/svg+xml";
  }
  if (key.endsWith(".js")) {
    return "application/javascript";
  }
  if (key.endsWith(".csv")) {
    return "text/csv; charset=euc-kr";
  }
  return "application/octet-stream";
}

export function cacheControlForKey(key) {
  if (key === "catalog/current.json") {
    return "public, max-age=60";
  }
  // 콘텐츠 해시가 없는 가변 팩 URL은 덮어쓰기 시 엣지·클라이언트 캐시 오염을 막기 위해 immutable을 금지한다.
  if (isMutablePackKey(key)) {
    return "public, max-age=60, must-revalidate";
  }
  return "public, max-age=31536000, immutable";
}

function amzTimestamp(date) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
