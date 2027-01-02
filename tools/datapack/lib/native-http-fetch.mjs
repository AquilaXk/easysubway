// 공공 API 수집기의 기본 전송 계층. node:http/https 요청 하나가 연결·헤더·본문에 같은 AbortSignal 타임아웃을 그대로 적용한다.
//
// Node 내장 fetch(undici)의 기본 Agent connectTimeout(10초)이 호출자가 정한 예산보다 먼저 연결을 끊는 문제를 없앤다.
// 2026-12-30 서울 접근성 수집기가 같은 이유로 node:https 직접 요청으로 옮긴 것을 공용 전송으로 뺀 것이다.
// 서버가 준 상태·헤더·본문 스트림을 브라우저 Response와 같은 모양으로 돌려주고, 리다이렉트는 따르지 않는다(fail-closed).
// 압축은 요청하지 않는다(accept-encoding: identity). 요청 본문은 지원하지 않는다(수집기는 모두 멱등 GET).
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const NO_BODY_STATUSES = new Set([204, 205, 304]);

function normalizeRequestHeaders(input) {
  const headers = {};
  const set = (key, value) => {
    if (value === undefined || value === null) return;
    headers[String(key).toLowerCase()] = String(value);
  };
  if (typeof input?.forEach === "function" && typeof input?.get === "function") {
    input.forEach((value, key) => set(key, value));
    return headers;
  }
  if (Array.isArray(input)) {
    for (const entry of input) if (Array.isArray(entry) && entry.length >= 2) set(entry[0], entry[1]);
    return headers;
  }
  if (input && typeof input === "object") {
    for (const [key, value] of Object.entries(input)) set(key, value);
  }
  return headers;
}

function toResponseHeaders(rawHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders ?? {})) {
    if (value === undefined || value === null) continue;
    headers.set(key.toLowerCase(), Array.isArray(value) ? value.join(", ") : String(value));
  }
  return headers;
}

const failure = (code, message) => Object.assign(new Error(message), { name: "TimeoutError", code });

/** fetch가 던지는 것과 같은 TypeError("fetch failed", { cause })로 감싸 호출자의 전송 오류 분류가 cause 코드를 읽게 한다. */
function transportFailure(error) {
  if (error instanceof TypeError) return error;
  const cause = error instanceof Error ? error : new Error(String(error));
  return new TypeError("fetch failed", { cause });
}

const DEFAULT_GLOBAL_FETCH = globalThis.fetch;

export function createNativeHttpFetch({ httpRequestImpl, httpsRequestImpl } = {}) {
  return function nativeHttpFetch(input, init = {}) {
    let url;
    try {
      url = input instanceof URL ? input : new URL(String(input));
    } catch (error) {
      return Promise.reject(transportFailure(error));
    }
    const requestImpl = url.protocol === "https:"
      ? (httpsRequestImpl ?? httpsRequest)
      : url.protocol === "http:"
        ? (httpRequestImpl ?? httpRequest)
        : null;
    if (requestImpl === null) return Promise.reject(new TypeError("native HTTP fetch requires an http or https URL"));
    const method = typeof init.method === "string" ? init.method.toUpperCase() : "GET";
    if (init.body !== undefined && init.body !== null) return Promise.reject(new TypeError("native HTTP fetch does not support request bodies"));
    const redirect = init.redirect ?? "follow";
    const signal = init.signal;
    const headers = normalizeRequestHeaders(init.headers);
    if (!Object.hasOwn(headers, "accept-encoding")) headers["accept-encoding"] = "identity";
    // Node 내장 fetch(undici)와 맞춰 기본 User-Agent를 채운다. User-Agent가 비어 있으면 일부 공공 API(www.grtc.co.kr 등)가 HTTP 400을 반환한다.
    if (!Object.hasOwn(headers, "user-agent")) headers["user-agent"] = "node";

    return new Promise((resolve, reject) => {
      let settled = false;
      let connected = false;
      let headersReceived = false;
      let responseStream = null;
      let abortListener = null;

      const cleanup = () => {
        if (abortListener !== null && signal) signal.removeEventListener("abort", abortListener);
        abortListener = null;
      };
      const timeoutError = () => {
        const code = !connected ? "UND_ERR_CONNECT_TIMEOUT" : headersReceived ? "UND_ERR_BODY_TIMEOUT" : "UND_ERR_HEADERS_TIMEOUT";
        return failure(code, `native HTTP request failed (${code})`);
      };
      const fail = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(transportFailure(error));
      };

      if (signal?.aborted) {
        fail(timeoutError());
        return;
      }

      let request;
      try {
        request = requestImpl(url, { method, headers }, (response) => {
          headersReceived = true;
          const status = response.statusCode ?? 0;
          if (REDIRECT_STATUSES.has(status) && redirect !== "manual") {
            response.resume?.();
            fail(Object.assign(new Error("native HTTP fetch does not follow redirects"), { code: "ERR_HTTP_REDIRECT" }));
            return;
          }
          if (!Number.isInteger(status) || status < 200 || status > 599) {
            response.resume?.();
            fail(Object.assign(new Error(`native HTTP fetch received invalid status ${status}`), { code: "ERR_HTTP_STATUS" }));
            return;
          }
          let body = null;
          if (!NO_BODY_STATUSES.has(status) && method !== "HEAD") {
            responseStream = response;
            body = Readable.toWeb(response);
          } else {
            response.resume?.();
          }
          response.once?.("close", cleanup);
          let result;
          try {
            result = new Response(body, { status, headers: toResponseHeaders(response.headers) });
          } catch (error) {
            response.destroy?.(error);
            fail(error);
            return;
          }
          settled = true;
          resolve(result);
        });
      } catch (error) {
        fail(error);
        return;
      }
      request.once("socket", (socket) => {
        if (url.protocol === "https:") {
          if (socket.secureConnecting === false) {
            connected = true;
            return;
          }
          socket.once?.("secureConnect", () => { connected = true; });
        } else if (socket.connecting === false) {
          connected = true;
        } else {
          socket.once?.("connect", () => { connected = true; });
        }
      });
      request.once("error", (error) => {
        if (!settled) fail(error);
      });
      if (signal) {
        abortListener = () => {
          const error = timeoutError();
          if (settled) {
            // 응답 헤더를 받은 뒤 본문을 읽는 중이면 그 타임아웃을 응답 스트림에 그대로 전달한다.
            responseStream?.destroy?.(error);
            cleanup();
            return;
          }
          request.destroy(error);
          fail(error);
        };
        signal.addEventListener("abort", abortListener, { once: true });
      }
      request.end();
    });
  };
}

export const nativeHttpFetch = createNativeHttpFetch();

/** Node 기본 fetch(또는 미지정)일 때만 내장 HTTP 전송으로 바꾼다. 테스트·재생이 fetchImpl을 주입하거나 globalThis.fetch를 교체한 경우에는 그대로 쓴다. */
export const resolveCollectionFetch = (fetchImpl) => {
  if (fetchImpl === undefined) {
    return globalThis.fetch === DEFAULT_GLOBAL_FETCH ? nativeHttpFetch : globalThis.fetch;
  }
  return fetchImpl === DEFAULT_GLOBAL_FETCH ? nativeHttpFetch : fetchImpl;
};
