
import { signedRequest } from "../publish-object-storage.mjs";
import { sha256 } from "../../lib/hash.mjs";

export function createMapCatalogObjectStoragePublisher({ target, credentials, transport } = {}) {
  validateTarget(target);
  validateCredentials(credentials);
  if (!transport || typeof transport.putObject !== "function" || typeof transport.getObject !== "function") throw new Error("object storage transport is invalid");
  const request = (method, key, body, headers = {}) => ({ method, endpoint: target.endpoint, bucket: target.bucket, region: target.region, key: safeKey(key), body, headers, credentials });
  return {
    async putObjectIfAbsent(key, bytes) {
      const body = bytesOf(bytes);
      const response = await transport.putObject(request("PUT", key, body, { "if-none-match": "*", "content-length": String(body.length) }));
      if (response?.statusCode === 412) throw new Error("object storage immutable collision");
      if (!Number.isInteger(response?.statusCode) || response.statusCode < 200 || response.statusCode >= 300) throw new Error("object storage conditional PUT failed");
    },
    async fullGet(key) {
      const response = await transport.getObject(request("GET", key, undefined));
      if (response?.statusCode !== 200 || !Buffer.isBuffer(response.body)) throw new Error("object storage full GET failed");
      return Buffer.from(response.body);
    },
  };
}

export function createMapCatalogObjectStorageTransport({ target, credentials } = {}) {
  validateTarget(target);
  validateCredentials(credentials);
  const endpoint = new URL(target.endpoint);
  const exact = (request) => {
    if (!request || request.endpoint !== target.endpoint || request.bucket !== target.bucket || request.region !== target.region) throw new Error("object storage transport target mismatch");
    return safeKey(request.key);
  };
  return {
    async putObject(request) {
      const key = exact(request); const body = bytesOf(request.body);
      return await signedRequest({
        endpoint,
        bucket: target.bucket,
        key,
        region: target.region,
        accessKey: credentials.accessKey,
        secretKey: credentials.secretKey,
        method: "PUT",
        body,
        headers: request.headers,
      });
    },
    async getObject(request) {
      const key = exact(request);
      return await signedRequest({
        endpoint,
        bucket: target.bucket,
        key,
        region: target.region,
        accessKey: credentials.accessKey,
        secretKey: credentials.secretKey,
        method: "GET",
        body: Buffer.alloc(0),
      });
    },
  };
}

export async function putCreateOnlyAndFullGet(publisher, { key, bytes } = {}) {
  if (!publisher || typeof publisher.putObjectIfAbsent !== "function" || typeof publisher.fullGet !== "function") throw new Error("object storage publisher is invalid");
  const expected = bytesOf(bytes); const safe = safeKey(key);
  await publisher.putObjectIfAbsent(safe, expected);
  const body = await publisher.fullGet(safe);
  if (body.length !== expected.length || sha256(body) !== sha256(expected)) throw new Error("object storage full GET mismatch");
  return { statusCode: 200, sizeBytes: body.length, sha256: sha256(body) };
}

export function validateMapCatalogStorageTarget(value) {
  exactKeys(value, ["endpoint", "bucket", "region", "objectPrefix"], "object storage target");
  if ([value.endpoint, value.bucket, value.region, value.objectPrefix].some((item) => typeof item !== "string")) throw new Error("object storage target is invalid");
  let endpoint;
  try { endpoint = new URL(value.endpoint); } catch { throw new Error("object storage target endpoint mismatch"); }
  const localHttp = endpoint.protocol === "http:" && (endpoint.hostname === "127.0.0.1" || endpoint.hostname === "localhost");
  if (!((endpoint.protocol === "https:" || localHttp) && endpoint.origin === value.endpoint && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash)) throw new Error("object storage target endpoint mismatch");
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/u.test(value.bucket) || !/^[a-z0-9][a-z0-9-]{0,62}$/u.test(value.region) || !/^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)*$/u.test(value.objectPrefix)) throw new Error("object storage target is invalid");
  return value;
}

function validateTarget(value) { validateMapCatalogStorageTarget(value); }

function validateCredentials(value) { exactKeys(value, ["accessKey", "secretKey"], "object storage credentials"); if (typeof value.accessKey !== "string" || value.accessKey.length === 0 || typeof value.secretKey !== "string" || value.secretKey.length === 0) throw new Error("object storage credentials are invalid"); }
function bytesOf(value) { if (!Buffer.isBuffer(value) || value.length < 1) throw new Error("object storage bytes are invalid"); return Buffer.from(value); }
function safeKey(value) { if (typeof value !== "string" || !value || value.startsWith("/") || value.split("/").some((part) => !part || part === "." || part === "..")) throw new Error("object storage key is invalid"); return value; }
function exactKeys(value, expected, label) { if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== expected.length || expected.some((key) => !Object.hasOwn(value, key))) throw new Error(`${label} is invalid`); }
