// 안전 예산(실측 최대 데이터팩·바이너리 응답 여유 상한): 128 MiB
export const DEFAULT_MAX_HTTP_RESPONSE_BYTES = 128 * 1024 * 1024;
// 안전 예산(JSON·텍스트 API 메타데이터 응답 상한): 16 MiB
export const DEFAULT_MAX_HTTP_JSON_BYTES = 16 * 1024 * 1024;
// 임의(휴리스틱) 값: 외부 HTTP fetch 기본 타임아웃 30초
export const DEFAULT_HTTP_TIMEOUT_MS = 30_000;

const UTF8_DECODER = new TextDecoder("utf-8");

export class HttpResponseSizeLimitError extends Error {
  constructor(message, { maxBytes } = {}) {
    super(message);
    this.name = "HttpResponseSizeLimitError";
    this.code = "HTTP_RESPONSE_SIZE_LIMIT_EXCEEDED";
    if (maxBytes !== undefined) {
      this.maxBytes = maxBytes;
    }
  }
}

export function isHttpResponseSizeLimitError(error) {
  return error instanceof HttpResponseSizeLimitError
    || (error instanceof Error && error.code === "HTTP_RESPONSE_SIZE_LIMIT_EXCEEDED");
}

function normalizeStreamChunk(value, label) {
  if (Buffer.isBuffer(value)) return value;
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return Buffer.from(value);
  }
  if (typeof value === "string") {
    return Buffer.from(value, "utf8");
  }
  throw new TypeError(`${label} stream chunk must be binary or string`);
}

function requirePositiveLimit(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive integer`);
  }
  return value;
}

function getContentLengthHeader(response) {
  const headers = response?.headers;
  if (!headers) return null;
  if (typeof headers.get === "function") {
    return headers.get("content-length");
  }
  if (typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === "content-length") {
        return value;
      }
    }
  }
  return null;
}

function findOversizedContentLength(response, maxBytes) {
  const contentLengthRaw = getContentLengthHeader(response);
  if (contentLengthRaw !== null && contentLengthRaw !== undefined && String(contentLengthRaw).trim() !== "") {
    const contentLength = Number(String(contentLengthRaw).trim());
    if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > maxBytes) {
      return true;
    }
  }
  return false;
}

async function safeCancel(target) {
  try {
    await Promise.resolve(target?.cancel?.());
  } catch {
    // ignore stream cancel failures when aborting an oversized response
  }
}

export async function readResponseBytesWithLimit(response, {
  maxBytes = DEFAULT_MAX_HTTP_RESPONSE_BYTES,
  label = "HTTP response",
} = {}) {
  requirePositiveLimit(maxBytes, "maxBytes");
  if (findOversizedContentLength(response, maxBytes)) {
    await safeCancel(response?.body);
    throw new HttpResponseSizeLimitError(`${label} Content-Length exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
  }

  if (typeof response?.body?.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value == null) continue;
        const chunk = normalizeStreamChunk(value, label);
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          await safeCancel(reader);
          throw new HttpResponseSizeLimitError(`${label} exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
        }
        chunks.push(chunk);
      }
    } finally {
      reader.releaseLock?.();
    }
    return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, totalBytes);
  }

  if (typeof response?.arrayBuffer === "function") {
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > maxBytes) {
      throw new HttpResponseSizeLimitError(`${label} exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    return buffer;
  }

  if (typeof response?.text === "function") {
    const text = await response.text();
    if (typeof text !== "string") {
      throw new TypeError(`${label} text body must be a string`);
    }
    const buffer = Buffer.from(text, "utf8");
    if (buffer.length > maxBytes) {
      throw new HttpResponseSizeLimitError(`${label} exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    return buffer;
  }

  throw new TypeError(`${label} response body is unreadable`);
}

export async function readResponseTextWithLimit(response, options = {}) {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_HTTP_RESPONSE_BYTES;
  const label = options?.label ?? "HTTP response";
  if (
    typeof response?.body?.getReader !== "function" &&
    typeof response?.arrayBuffer !== "function" &&
    typeof response?.text === "function"
  ) {
    requirePositiveLimit(maxBytes, "maxBytes");
    if (findOversizedContentLength(response, maxBytes)) {
      await safeCancel(response?.body);
      throw new HttpResponseSizeLimitError(`${label} Content-Length exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    const text = await response.text();
    if (typeof text !== "string") {
      throw new TypeError(`${label} text body must be a string`);
    }
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new HttpResponseSizeLimitError(`${label} exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    return text;
  }
  const bytes = await readResponseBytesWithLimit(response, { maxBytes, label });
  return UTF8_DECODER.decode(bytes);
}

export async function readResponseJsonWithLimit(response, options = {}) {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_HTTP_JSON_BYTES;
  const label = options?.label ?? "HTTP JSON response";
  if (
    typeof response?.body?.getReader !== "function" &&
    typeof response?.arrayBuffer !== "function" &&
    typeof response?.text !== "function" &&
    typeof response?.json === "function"
  ) {
    requirePositiveLimit(maxBytes, "maxBytes");
    if (findOversizedContentLength(response, maxBytes)) {
      await safeCancel(response?.body);
      throw new HttpResponseSizeLimitError(`${label} Content-Length exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    const value = await response.json();
    const serialized = JSON.stringify(value);
    if (serialized !== undefined && Buffer.byteLength(serialized, "utf8") > maxBytes) {
      throw new HttpResponseSizeLimitError(`${label} exceeds maximum size (${maxBytes} bytes)`, { maxBytes });
    }
    return value;
  }
  const text = await readResponseTextWithLimit(response, { maxBytes, label });
  return JSON.parse(text);
}
