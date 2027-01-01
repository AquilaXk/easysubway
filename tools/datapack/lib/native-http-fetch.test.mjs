import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { createNativeHttpFetch, nativeHttpFetch, resolveCollectionFetch } from "./native-http-fetch.mjs";
import { fetchBytesWithSourceRetry, transportFailureWithCode } from "./source-collection-retry.mjs";
import { createTransientRetryBudget } from "./transient-retry.mjs";

async function withServer(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  return `http://127.0.0.1:${port}`;
}

const reasonCode = (error) => error?.cause?.code ?? error?.code;

test("기본 전송은 상태·헤더·본문을 Response 모양으로 돌려주고 비-2xx 본문도 읽을 수 있다", async (t) => {
  const base = await withServer(t, (request, response) => {
    if (request.url === "/not-found") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("missing");
      return;
    }
    response.writeHead(200, { "content-type": "application/json", "x-test": "yes" });
    response.end('{"ok":true}');
  });
  const ok = await nativeHttpFetch(`${base}/ok`);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("content-type"), "application/json");
  assert.equal(ok.headers.get("x-test"), "yes");
  assert.deepEqual(await ok.json(), { ok: true });

  const missing = await nativeHttpFetch(`${base}/not-found`, { redirect: "error" });
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "missing");
});

test("리다이렉트는 따르지 않고 전송 오류로 거부한다", async (t) => {
  const base = await withServer(t, (request, response) => {
    response.writeHead(302, { location: "/elsewhere" });
    response.end();
  });
  const error = await nativeHttpFetch(`${base}/redirect`, { redirect: "error" }).catch((caught) => caught);
  assert.ok(error instanceof TypeError);
  assert.equal(reasonCode(error), "ERR_HTTP_REDIRECT");
});

test("AbortSignal이 연결 전·헤더 대기 단계에 맞는 타임아웃 코드를 남긴다", async (t) => {
  const preAborted = new AbortController();
  preAborted.abort();
  const beforeConnect = await nativeHttpFetch("http://127.0.0.1:9/never", { signal: preAborted.signal }).catch((caught) => caught);
  assert.equal(reasonCode(beforeConnect), "UND_ERR_CONNECT_TIMEOUT");

  const stalledHeaders = await withServer(t, () => {});
  const headerError = await nativeHttpFetch(`${stalledHeaders}/headers`, { signal: AbortSignal.timeout(80) }).catch((caught) => caught);
  assert.equal(reasonCode(headerError), "UND_ERR_HEADERS_TIMEOUT");
});

test("본문 수신 중 abort 타임아웃은 UND_ERR_BODY_TIMEOUT 코드로 거부된다", async (t) => {
  let stalled = null;
  const base = await withServer(t, (request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.write("partial");
    stalled = response;
  });
  t.after(() => stalled?.destroy?.());
  const abort = new AbortController();
  const response = await nativeHttpFetch(`${base}/body`, { signal: abort.signal });
  const reader = response.body.getReader();
  const first = await reader.read();
  assert.equal(Buffer.from(first.value).toString("utf8"), "partial");
  abort.abort();
  const error = await reader.read().catch((caught) => caught);
  assert.equal(error?.code, "UND_ERR_BODY_TIMEOUT");
});

test("공용 fetchBytesWithSourceRetry는 기본 전송에서 정한 타임아웃 예산을 그대로 쓴다", async (t) => {
  const base = await withServer(t, (request, response) => {
    if (request.url === "/slow") return;
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("ok-body");
  });
  const ok = await fetchBytesWithSourceRetry({
    url: `${base}/ok`,
    accept: "text/plain",
    label: "test fetch",
    transportFailure: transportFailureWithCode("test fetch"),
    sleep: async () => {},
    budget: createTransientRetryBudget(),
  });
  assert.equal(ok.response.status, 200);
  assert.equal(ok.bytes.toString("utf8"), "ok-body");

  const error = await fetchBytesWithSourceRetry({
    url: `${base}/slow`,
    accept: "text/plain",
    label: "test fetch",
    transportFailure: transportFailureWithCode("test fetch"),
    timeoutMs: 80,
    sleep: async () => {},
    budget: createTransientRetryBudget(),
  }).catch((caught) => caught);
  assert.match(error.message, /test fetch transport failure; code=UND_ERR_HEADERS_TIMEOUT/u);
});

test("기본 fetch만 내장 전송으로 바뀌고 주입한 fetchImpl은 그대로 쓴다", () => {
  assert.equal(resolveCollectionFetch(undefined), nativeHttpFetch);
  assert.equal(resolveCollectionFetch(fetch), nativeHttpFetch);
  const injected = async () => new Response("x");
  assert.equal(resolveCollectionFetch(injected), injected);
  assert.notEqual(createNativeHttpFetch(), nativeHttpFetch);
});
