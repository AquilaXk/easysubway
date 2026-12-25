#!/usr/bin/env node
// S3 호환 오브젝트 버킷 간 전체 객체 이전·검증 도구.
// - 원본 버킷은 읽기만 하고, 대상 버킷에 같은 키로 스트리밍 복사한다.
// - 크기·SHA-256을 양쪽에서 계산해 누락·불일치를 fail-closed로 보고한다.
// - 삭제는 하지 않는다. --dry-run/--verify-only/--prefix/--ledger를 지원한다.
import { createHash, createHmac } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const TOOL_VERSION = "1";
const DEFAULT_REGION = "us-east-1";
const MAX_RESPONSE_BYTES = 512 * 1024 * 1024;
const CONCURRENCY = Number(process.env.MIGRATION_CONCURRENCY || "6");

const compareCodePoints = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) throw new Error(`invalid argument: ${key}`);
    const name = key.slice(2);
    if (["dry-run", "verify-only"].includes(name)) {
      args.set(name, true);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`missing value for ${key}`);
    if (args.has(name)) throw new Error(`duplicate argument: ${key}`);
    args.set(name, value);
    index += 1;
  }
  return args;
}

function requireArg(args, name) {
  const value = args.get(name);
  if (typeof value !== "string" || value.trim() === "") throw new Error(`missing required argument: --${name}`);
  return value;
}

async function readDotenv(filePath) {
  const source = await readFile(path.resolve(filePath), "utf8");
  const values = {};
  for (const line of source.split(/\r?\n/)) {
    if (!line || line.trimStart().startsWith("#") || !line.includes("=")) continue;
    const index = line.indexOf("=");
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

function credentialsFromDotenv(values) {
  return {
    endpoint: values.EASYSUBWAY_OBJECT_STORAGE_ENDPOINT,
    accessKey: values.EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY,
    secretKey: values.EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY,
    region: values.EASYSUBWAY_OBJECT_STORAGE_REGION || DEFAULT_REGION,
    bucket: values.EASYSUBWAY_DATAPACK_BUCKET || "easysubway-datapacks",
  };
}

function credentialsFromEnv(env) {
  return {
    endpoint: env.MIGRATION_TARGET_ENDPOINT,
    accessKey: env.MIGRATION_TARGET_ACCESS_KEY,
    secretKey: env.MIGRATION_TARGET_SECRET_KEY,
    region: env.MIGRATION_TARGET_REGION || DEFAULT_REGION,
    bucket: env.MIGRATION_TARGET_BUCKET || env.EASYSUBWAY_DATAPACK_BUCKET || "easysubway-datapacks",
  };
}

function validateCredentials(creds, label) {
  for (const field of ["endpoint", "accessKey", "secretKey", "region", "bucket"]) {
    if (typeof creds[field] !== "string" || creds[field].trim() === "") {
      throw new Error(`${label} credentials missing ${field}`);
    }
  }
  const url = new URL(creds.endpoint);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error(`${label} endpoint must be HTTP(S)`);
  return creds;
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectPath(bucket, key) {
  const parts = key.split("/").map(encodeRfc3986);
  return `/${encodeRfc3986(bucket)}${key === "" ? "" : `/${parts.join("/")}`}`;
}

function canonicalQuery(query) {
  return Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(String(value))])
    .sort(([leftKey, leftValue], [rightKey, rightValue]) => (leftKey === rightKey ? leftValue.localeCompare(rightValue) : leftKey.localeCompare(rightKey)))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
}

function signingKey(secretKey, dateStamp, region) {
  const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
  const dateKey = hmac(`AWS4${secretKey}`, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

function s3Request({ creds, method, key = "", query = {}, body = Buffer.alloc(0), extraHeaders = {} }) {
  const base = new URL(creds.endpoint);
  const canonicalPath = encodeObjectPath(creds.bucket, key);
  const search = canonicalQuery(query);
  const requestUrl = new URL(`${base.protocol}//${base.host}${canonicalPath}${search ? `?${search}` : ""}`);
  const payloadHash = sha256(body);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: requestUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...extraHeaders,
  };
  const lowerHeaders = Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
  const signedHeaderNames = Object.keys(lowerHeaders).sort(compareCodePoints);
  const canonicalHeaders = `${signedHeaderNames.map((name) => `${name}:${String(lowerHeaders[name]).trim().replace(/\s+/g, " ")}`).join("\n")}\n`;
  const canonicalRequest = [
    method,
    canonicalPath,
    search,
    canonicalHeaders,
    signedHeaderNames.join(";"),
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${creds.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    createHash("sha256").update(canonicalRequest).digest("hex"),
  ].join("\n");
  const signature = createHmac("sha256", signingKey(creds.secretKey, dateStamp, creds.region)).update(stringToSign).digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKey}/${scope}, SignedHeaders=${signedHeaderNames.join(";")}, Signature=${signature}`;
  const transport = requestUrl.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = transport.request(
      requestUrl,
      { method, headers, timeout: 120_000 },
      (response) => {
        const chunks = [];
        let total = 0;
        response.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            response.destroy(new Error(`${method} ${key || "/"} response exceeds ${MAX_RESPONSE_BYTES} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          resolve({ statusCode: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks) });
        });
      },
    );
    request.on("timeout", () => request.destroy(new Error(`${method} ${key || "/"} timed out`)));
    request.on("error", reject);
    request.on("socket", (socket) => socket.setKeepAlive(true, 30_000));
    if (method !== "HEAD" && body.length > 0) request.write(body);
    request.end();
  });
}

function decodeXmlText(value) {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

async function listObjects(creds, prefix, label) {
  const objects = new Map();
  let continuationToken;
  do {
    const response = await s3Request({
      creds,
      method: "GET",
      key: "",
      query: {
        "list-type": "2",
        prefix: prefix || undefined,
        "max-keys": "1000",
        "continuation-token": continuationToken,
      },
    });
    if (response.statusCode !== 200) {
      throw new Error(`${label} list-objects-v2 failed with HTTP ${response.statusCode}`);
    }
    const xml = response.body.toString("utf8");
    for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const block = match[1];
      const key = decodeXmlText(/<Key>([\s\S]*?)<\/Key>/u.exec(block)?.[1] ?? "");
      const size = Number(/<Size>([0-9]+)<\/Size>/u.exec(block)?.[1] ?? "NaN");
      if (!key || !Number.isSafeInteger(size) || size < 0) throw new Error(`${label} list entry is malformed`);
      objects.set(key, { key, sizeBytes: size });
    }
    const truncated = /<IsTruncated>true<\/IsTruncated>/u.test(xml);
    continuationToken = truncated ? decodeXmlText(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/u.exec(xml)?.[1] ?? "") : undefined;
    if (truncated && !continuationToken) throw new Error(`${label} list pagination token is missing`);
  } while (continuationToken);
  return objects;
}

async function readObject(creds, key, label) {
  const response = await s3Request({ creds, method: "GET", key });
  if (response.statusCode !== 200) throw new Error(`${label} GET ${key} failed with HTTP ${response.statusCode}`);
  return { body: response.body, headers: response.headers };
}

async function headObject(creds, key) {
  const response = await s3Request({ creds, method: "HEAD", key });
  if (response.statusCode === 404) return { exists: false };
  if (response.statusCode !== 200) throw new Error(`target HEAD ${key} failed with HTTP ${response.statusCode}`);
  return {
    exists: true,
    sizeBytes: Number(response.headers["content-length"]),
    sha256: response.headers["x-amz-meta-sha256"],
  };
}

async function putObject(creds, key, bytes, sourceHeaders) {
  const headers = {
    "content-length": String(bytes.length),
    "x-amz-meta-sha256": sha256(bytes),
    "x-amz-meta-size-bytes": String(bytes.length),
  };
  if (typeof sourceHeaders["content-type"] === "string") headers["content-type"] = sourceHeaders["content-type"];
  if (typeof sourceHeaders["cache-control"] === "string") headers["cache-control"] = sourceHeaders["cache-control"];
  const response = await s3Request({ creds, method: "PUT", key, body: bytes, extraHeaders: headers });
  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`target PUT ${key} failed with HTTP ${response.statusCode}`);
  }
}

async function mapWithConcurrency(items, concurrency, worker) {
  let nextIndex = 0;
  const results = new Array(items.length);
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function loadLedgerKeys(ledgerPath) {
  const rows = JSON.parse(await readFile(path.resolve(ledgerPath), "utf8"));
  if (!Array.isArray(rows)) throw new Error("ledger must be a JSON array");
  const keys = new Set();
  let ociRows = 0;
  for (const row of rows) {
    const uri = row?.rawObjectUri;
    if (typeof uri !== "string" || !uri.startsWith("oci://")) continue;
    ociRows += 1;
    const withoutScheme = uri.slice("oci://".length);
    const slash = withoutScheme.indexOf("/");
    if (slash <= 0) throw new Error("ledger rawObjectUri is malformed");
    const rest = withoutScheme.slice(slash + 1);
    const bucketSeparator = rest.indexOf("/");
    if (bucketSeparator <= 0) throw new Error("ledger rawObjectUri is malformed");
    keys.add(rest.slice(bucketSeparator + 1));
  }
  return { rows: rows.length, ociRows, uniqueKeys: [...keys].sort(compareCodePoints) };
}

function prefixSummary(objects) {
  const summary = {};
  for (const object of objects) {
    const prefix = `${object.key.split("/")[0] || "(root)"}/`;
    summary[prefix] ??= { count: 0, bytes: 0 };
    summary[prefix].count += 1;
    summary[prefix].bytes += object.sizeBytes;
  }
  return summary;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = validateCredentials(
    credentialsFromDotenv(await readDotenv(requireArg(args, "source-env"))),
    "source",
  );
  const target = validateCredentials(
    args.has("target-env")
      ? credentialsFromDotenv(await readDotenv(args.get("target-env")))
      : credentialsFromEnv(process.env),
    "target",
  );
  const bucket = args.get("bucket") || source.bucket;
  source.bucket = bucket;
  target.bucket = target.bucket || bucket;
  const prefix = args.get("prefix") || "";
  const dryRun = args.get("dry-run") === true;
  const verifyOnly = args.get("verify-only") === true;
  const reportPath = args.get("report");
  const ledger = args.has("ledger") ? await loadLedgerKeys(args.get("ledger")) : null;
  const startedAt = new Date().toISOString();

  console.log(`listing source and target objects (prefix=${prefix || "(all)"})`);
  const [sourceObjects, targetObjects] = await Promise.all([
    listObjects(source, prefix, "source"),
    listObjects(target, prefix, "target"),
  ]);
  console.log(`source=${sourceObjects.size} target=${targetObjects.size}`);

  const sourceList = [...sourceObjects.values()].sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  const records = new Array(sourceList.length);
  const missingKeys = [];
  const mismatchedKeys = [];
  let copiedCount = 0;
  let copiedBytes = 0;
  let verifiedCount = 0;
  let processedCount = 0;
  let processedBytes = 0;

  const record = (index, value) => {
    records[index] = value;
    processedCount += 1;
    processedBytes += value.sizeBytes;
    if (processedCount % 200 === 0 || processedCount === sourceList.length) {
      console.log(`progress ${processedCount}/${sourceList.length} bytes=${processedBytes}`);
    }
  };

  if (!verifyOnly) {
    const copyItems = sourceList
      .map((object, index) => ({ object, index }))
      .filter(({ object }) => {
        const existing = targetObjects.get(object.key);
        return !existing || existing.sizeBytes !== object.sizeBytes;
      });
    const existingSameSize = sourceList
      .map((object, index) => ({ object, index }))
      .filter(({ object }) => {
        const existing = targetObjects.get(object.key);
        return existing && existing.sizeBytes === object.sizeBytes;
      });
    if (dryRun) {
      sourceList.forEach((object, index) => {
        const existing = targetObjects.get(object.key);
        const status = existing ? (existing.sizeBytes === object.sizeBytes ? "PRESENT_SAME_SIZE" : "SIZE_MISMATCH") : "MISSING";
        if (status === "MISSING") missingKeys.push(object.key);
        if (status === "SIZE_MISMATCH") mismatchedKeys.push(object.key);
        record(index, { key: object.key, sizeBytes: object.sizeBytes, status });
      });
    } else {
      // Copy missing objects first, then compare same-size existing objects by full bytes.
      await mapWithConcurrency(copyItems, CONCURRENCY, async ({ object, index }) => {
        const sourceObject = await readObject(source, object.key, "source");
        const sourceSha = sha256(sourceObject.body);
        if (sourceObject.body.length !== object.sizeBytes) {
          throw new Error(`source size changed during copy: ${object.key}`);
        }
        await putObject(target, object.key, sourceObject.body, sourceObject.headers);
        const targetHead = await headObject(target, object.key);
        if (!targetHead.exists || targetHead.sizeBytes !== object.sizeBytes || targetHead.sha256 !== sourceSha) {
          throw new Error(`target verification failed after copy: ${object.key}`);
        }
        targetObjects.set(object.key, { key: object.key, sizeBytes: object.sizeBytes });
        copiedCount += 1;
        copiedBytes += object.sizeBytes;
        record(index, { key: object.key, sizeBytes: object.sizeBytes, sourceSha256: sourceSha, status: "COPIED" });
      });
      for (const { object, index } of existingSameSize) {
        record(index, { key: object.key, sizeBytes: object.sizeBytes, status: "ALREADY_PRESENT_SKIPPED" });
      }
    }
  } else {
    await mapWithConcurrency(sourceList, CONCURRENCY, async (object, index) => {
      const targetEntry = targetObjects.get(object.key);
      if (!targetEntry) {
        missingKeys.push(object.key);
        record(index, { key: object.key, sizeBytes: object.sizeBytes, status: "MISSING" });
        return;
      }
      if (targetEntry.sizeBytes !== object.sizeBytes) {
        mismatchedKeys.push(object.key);
        record(index, { key: object.key, sizeBytes: object.sizeBytes, targetSizeBytes: targetEntry.sizeBytes, status: "SIZE_MISMATCH" });
        return;
      }
      const [sourceObject, targetObject] = await Promise.all([
        readObject(source, object.key, "source"),
        readObject(target, object.key, "target"),
      ]);
      const sourceSha = sha256(sourceObject.body);
      const targetSha = sha256(targetObject.body);
      const status = sourceSha === targetSha && sourceObject.body.length === targetObject.body.length ? "MATCH" : "SHA_MISMATCH";
      if (status !== "MATCH") mismatchedKeys.push(object.key);
      verifiedCount += status === "MATCH" ? 1 : 0;
      record(index, { key: object.key, sizeBytes: object.sizeBytes, sourceSha256: sourceSha, targetSha256: targetSha, status });
    });
  }

  const sourceTotalBytes = sourceList.reduce((sum, object) => sum + object.sizeBytes, 0);
  const targetObjectsAfter = verifyOnly || dryRun ? targetObjects : await listObjects(target, prefix, "target");
  const targetTotalBytes = [...targetObjectsAfter.values()].reduce((sum, object) => sum + object.sizeBytes, 0);
  const targetMissing = sourceList.filter((object) => !targetObjectsAfter.has(object.key)).map((object) => object.key);
  const targetMismatched = sourceList
    .filter((object) => {
      const entry = targetObjectsAfter.get(object.key);
      return entry && entry.sizeBytes !== object.sizeBytes;
    })
    .map((object) => object.key);
  const ledgerMissing = ledger
    ? ledger.uniqueKeys.filter((key) => (prefix && !key.startsWith(prefix)) ? false : !targetObjectsAfter.has(key))
    : [];
  const finishedAt = new Date().toISOString();
  const report = {
    toolVersion: TOOL_VERSION,
    mode: verifyOnly ? "verify-only" : dryRun ? "dry-run" : "copy",
    bucket,
    prefix,
    startedAt,
    finishedAt,
    sourceCount: sourceObjects.size,
    targetCount: targetObjectsAfter.size,
    sourceBytes: sourceTotalBytes,
    targetBytes: targetTotalBytes,
    copiedCount,
    copiedBytes,
    verifiedCount,
    missingKeys: [...new Set([...missingKeys, ...targetMissing])].sort(compareCodePoints),
    mismatchedKeys: [...new Set([...mismatchedKeys, ...targetMismatched])].sort(compareCodePoints),
    prefixes: prefixSummary(sourceList),
    ledger: ledger
      ? {
        rows: ledger.rows,
        ociRows: ledger.ociRows,
        uniqueKeys: ledger.uniqueKeys.length,
        missingKeys: ledgerMissing.sort(compareCodePoints),
      }
      : null,
    objects: records.filter(Boolean),
  };
  if (reportPath) {
    const resolved = path.resolve(reportPath);
    await mkdir(path.dirname(resolved), { recursive: true });
    await writeFile(resolved, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(JSON.stringify({
    mode: report.mode,
    sourceCount: report.sourceCount,
    targetCount: report.targetCount,
    sourceBytes: report.sourceBytes,
    targetBytes: report.targetBytes,
    copiedCount: report.copiedCount,
    verifiedCount: report.verifiedCount,
    missingKeys: report.missingKeys.length,
    mismatchedKeys: report.mismatchedKeys.length,
    ledgerMissingKeys: ledgerMissing.length,
    report: reportPath || null,
  }));
  if (report.missingKeys.length > 0 || report.mismatchedKeys.length > 0 || ledgerMissing.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
