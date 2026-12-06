import { gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
export {
  DEFAULT_HTTP_TIMEOUT_MS,
  DEFAULT_MAX_HTTP_JSON_BYTES,
  DEFAULT_MAX_HTTP_RESPONSE_BYTES,
  HttpResponseSizeLimitError,
  isHttpResponseSizeLimitError,
  readResponseBytesWithLimit,
  readResponseJsonWithLimit,
  readResponseTextWithLimit,
} from "../../lib/bounded-http.mjs";

export const DEFAULT_MAX_COMPRESSED_BYTES = 256 * 1024 * 1024;
export const DEFAULT_MAX_GUNZIP_BYTES = 512 * 1024 * 1024;
export const DEFAULT_MAX_ZSTD_BYTES = 201_326_592;

function requirePositiveLimit(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

function asByteBuffer(input, label) {
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof Uint8Array) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError(`${label} must be a Buffer or Uint8Array`);
}

function decompressWithLimit(decompressFn, input, {
  maxOutputLength,
  maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES,
  label = "compressed payload",
}) {
  requirePositiveLimit(maxOutputLength, "maxOutputLength");
  requirePositiveLimit(maxCompressedBytes, "maxCompressedBytes");
  const buffer = asByteBuffer(input, label);
  if (buffer.length === 0) {
    throw new Error(`${label} is empty`);
  }
  if (buffer.length > maxCompressedBytes) {
    throw new Error(`${label} compressed size (${buffer.length}) exceeds maximum (${maxCompressedBytes} bytes)`);
  }
  try {
    return decompressFn(buffer, { maxOutputLength });
  } catch (cause) {
    if (cause?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new Error(`${label} exceeds maximum decompressed size (${maxOutputLength} bytes)`, { cause });
    }
    throw cause;
  }
}

export function gunzipWithLimit(input, {
  maxOutputLength = DEFAULT_MAX_GUNZIP_BYTES,
  maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES,
  label = "gzip payload",
} = {}) {
  return decompressWithLimit(gunzipSync, input, { maxOutputLength, maxCompressedBytes, label });
}

export function inflateWithLimit(input, {
  maxOutputLength,
  maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES,
  label = "zlib payload",
} = {}) {
  return decompressWithLimit(inflateSync, input, { maxOutputLength, maxCompressedBytes, label });
}

export function zstdDecompressWithLimit(input, {
  maxOutputLength = DEFAULT_MAX_ZSTD_BYTES,
  maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES,
  label = "zstd payload",
} = {}) {
  return decompressWithLimit(zstdDecompressSync, input, { maxOutputLength, maxCompressedBytes, label });
}
