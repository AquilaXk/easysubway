import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_HTTP_TIMEOUT_MS,
  DEFAULT_MAX_HTTP_JSON_BYTES,
  DEFAULT_MAX_HTTP_RESPONSE_BYTES,
  HttpResponseSizeLimitError,
  isHttpResponseSizeLimitError,
  readResponseBytesWithLimit,
  readResponseJsonWithLimit,
  readResponseTextWithLimit,
} from "./bounded-http.mjs";

test("readResponseBytesWithLimit rejects oversized Content-Length and streaming bodies before full buffering", async () => {
  assert.ok(DEFAULT_MAX_HTTP_RESPONSE_BYTES > DEFAULT_MAX_HTTP_JSON_BYTES);
  assert.equal(DEFAULT_HTTP_TIMEOUT_MS, 30_000);

  const headerOversized = new Response("ok", { status: 200, headers: { "content-length": "4096" } });
  await assert.rejects(
    readResponseBytesWithLimit(headerOversized, { maxBytes: 1024, label: "header test" }),
    /header test Content-Length exceeds maximum size \(1024 bytes\)/,
  );

  let chunksEmitted = 0;
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      chunksEmitted += 1;
      controller.enqueue(new Uint8Array(600));
    },
    cancel() {
      cancelled = true;
    },
  });
  const streamedOversized = new Response(stream, { status: 200 });
  await assert.rejects(
    readResponseBytesWithLimit(streamedOversized, { maxBytes: 1000, label: "stream test" }),
    /stream test exceeds maximum size \(1000 bytes\)/,
  );
  assert.equal(chunksEmitted, 2);
  assert.equal(cancelled, true);
});

test("readResponseJsonWithLimit parses bounded Response and mock .json() responses and rejects oversized payloads", async () => {
  const ok = new Response(JSON.stringify({ ok: true, count: 3 }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
  assert.deepEqual(await readResponseJsonWithLimit(ok, { maxBytes: 128 }), { ok: true, count: 3 });

  const oversized = new Response(JSON.stringify({ pad: "x".repeat(256) }), { status: 200 });
  await assert.rejects(
    readResponseJsonWithLimit(oversized, { maxBytes: 64, label: "json test" }),
    /json test exceeds maximum size \(64 bytes\)/,
  );

  const mockJsonOnly = { json: async () => ({ status: "ok" }) };
  assert.deepEqual(await readResponseJsonWithLimit(mockJsonOnly, { maxBytes: 64 }), { status: "ok" });

  const mockJsonOversized = { json: async () => ({ data: "y".repeat(200) }) };
  await assert.rejects(
    readResponseJsonWithLimit(mockJsonOversized, { maxBytes: 64, label: "mock json" }),
    /mock json exceeds maximum size \(64 bytes\)/,
  );

  const plainHeaderOversized = {
    headers: { "Content-Length": "999" },
    text: async () => "short",
  };
  await assert.rejects(
    readResponseTextWithLimit(plainHeaderOversized, { maxBytes: 64, label: "plain header" }),
    (error) => isHttpResponseSizeLimitError(error) && error instanceof HttpResponseSizeLimitError,
  );
});

test("readResponseTextWithLimit and readResponseJsonWithLimit strip UTF-8 BOM like native Fetch", async () => {
  const bomPayload = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('{"ok":true,"name":"서울역"}', "utf8")]);
  assert.equal(
    await readResponseTextWithLimit(new Response(bomPayload, { status: 200 }), { maxBytes: 256 }),
    '{"ok":true,"name":"서울역"}',
  );
  assert.deepEqual(
    await readResponseJsonWithLimit(new Response(bomPayload, { status: 200 }), { maxBytes: 256 }),
    { ok: true, name: "서울역" },
  );
});

test("readResponseBytesWithLimit handles ArrayBuffer/string stream chunks and rejects non-string .text()", async () => {
  const ab = new Uint8Array([0x61, 0x62]).buffer;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(ab);
      controller.enqueue("cd");
      controller.close();
    },
  });
  const bytes = await readResponseBytesWithLimit({ body: stream }, { maxBytes: 16 });
  assert.equal(bytes.toString("utf8"), "abcd");

  await assert.rejects(
    readResponseBytesWithLimit({ text: async () => null }, { maxBytes: 16 }),
    TypeError,
  );
  await assert.rejects(
    readResponseTextWithLimit({ text: async () => 123 }, { maxBytes: 16 }),
    TypeError,
  );
});

test("safeCancel tolerates synchronous undefined returns and synchronous throws from body/reader cancel()", async () => {
  let bodyCancelCalled = false;
  await assert.rejects(
    readResponseBytesWithLimit({
      headers: { "content-length": "999" },
      body: {
        cancel() {
          bodyCancelCalled = true;
          return undefined;
        },
      },
    }, { maxBytes: 64, label: "sync undefined cancel" }),
    (error) => isHttpResponseSizeLimitError(error),
  );
  assert.equal(bodyCancelCalled, true);

  let readerCancelCalled = false;
  await assert.rejects(
    readResponseBytesWithLimit({
      body: {
        getReader() {
          return {
            async read() {
              return { done: false, value: new Uint8Array(128) };
            },
            cancel() {
              readerCancelCalled = true;
              throw new Error("sync cancel failure");
            },
            releaseLock() {},
          };
        },
      },
    }, { maxBytes: 64, label: "sync throw cancel" }),
    (error) => isHttpResponseSizeLimitError(error),
  );
  assert.equal(readerCancelCalled, true);
});
