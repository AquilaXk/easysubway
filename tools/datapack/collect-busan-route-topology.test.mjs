import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  admitBusanRouteTopology,
  collectBusanRouteTopology,
  extractBusanTransferRows,
  main,
  parseBusanRouteTopologyScope,
  validateBusanRouteTopologySnapshot,
} from "./collect-busan-route-topology.mjs";
import { defineCliRequestIntervalTests, defineDataGoKrResultCodeRetryTests, defineRequestIntervalTests, defineSourceCollectionRetryTests, defineTelemetrySourceIdTests } from "./lib/source-collection-retry-test-support.mjs";
import { SOURCE_FETCH_TELEMETRY_PATH_ENV } from "./lib/source-fetch-telemetry.mjs";
import { createTransientRetryBudget } from "./lib/transient-retry.mjs";

// #1099·#1334: 일시 오류는 같은 요청을 full jitter(base 2초·cap 20초)로 최대 2번 다시 보낸다. 난수 0.5로 대기는 1·2초다. 재시도 대기와 예산은 테스트마다 격리한다.
const retryFast = (delays = []) => ({ sleepImpl: async (delay) => { delays.push(delay); }, retryBudget: createTransientRetryBudget(), randomImpl: () => 0.5 });

const ITEMS = Object.freeze([
  { startSn: "신평", startSc: "101", endSn: "하단", endSc: "102", dist: "16", time: "140", stoppingTime: "0", exchange: "" },
  { startSn: "장산", startSc: "201", endSn: "중동", endSc: "202", dist: "9", time: "90", stoppingTime: "20", exchange: "N" },
  { startSn: "수영", startSc: "301", endSn: "망미", endSc: "302", dist: "7", time: "80", stoppingTime: "20", exchange: "N" },
  { startSn: "미남", startSc: "401", endSn: "동래", endSc: "402", dist: "8", time: "85", stoppingTime: "20", exchange: "" },
]);
const JSON_BODY = successJson(ITEMS);

test("부산 topology collector는 malformed credential로 provider를 호출하지 않는다", async () => {
  let calls = 0;
  await assert.rejects(collect({ serviceKey: "invalid%ZZ", stationCode: "101", fetchImpl: async () => { calls += 1; } }), /DATA_GO_KR_SERVICE_KEY is invalid/);
  assert.equal(calls, 0);
});

const SCOPE_HTML = `
<div class="s101 s-1"><a onclick="one_point('101', '1', '신평', event )"></a></div>
<div class="l101-102 l102-101 w-1"></div>
<div class="s102 s-1"><a onclick="one_point('102', '1', '하단역', event )"></a></div>
<div class="s201 s-2"><a onclick="one_point('201', '2', '장산', event )"></a></div>
<div class="l201-202 l202-201 w-2"></div>
<div class="s202 s-2"><a onclick="one_point('202', '2', '중동', event )"></a></div>
<div class="s301 s-3"><a onclick="one_point('301', '3', '수영', event )"></a></div>
<div class="l301-302 l302-301 w-3"></div>
<div class="s302 s-3"><a onclick="one_point('302', '3', '망미', event )"></a></div>
<div class="s401 s-4"><a onclick="one_point('401', '4', '미남', event )"></a></div>
<div class="l401-402 l402-401 w-4"></div>
<div class="s402 s-4"><a onclick="one_point('402', '4', '동래', event )"></a></div>`;

function response(body = JSON_BODY, { status = 200, contentType = "application/json", headers = {} } = {}) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": contentType, ...headers } });
}

function successJson(items, { pageNo = 1, numOfRows = 1000, totalCount = items.length } = {}) {
  return {
    header: { resultCode: "00", resultMsg: "정상" },
    body: { items: { item: items }, numOfRows, pageNo, totalCount },
  };
}

function errorJson(code, message = "x") {
  return { header: { resultCode: code, resultMsg: message } };
}

function gatewayErrorJson(code, message = "x") {
  return { OpenAPI_ServiceResponse: { cmmMsgHeader: { errMsg: message, returnAuthMsg: message, returnReasonCode: code } } };
}

function contentHash(edges, scope) {
  return createHash("sha256").update(JSON.stringify({ scope, edges })).digest("hex");
}

function collect(options = {}) {
  return collectBusanRouteTopology({ serviceKey: "key", ...options });
}

test("부산 topology collector는 공식 GW JSON operation을 4개 노선 edge로 정규화한다", async () => {
  let requestUrl;
  let acceptHeader;
  const secret = "never-print-service-key";
  const snapshot = await collect({
    serviceKey: secret,
    now: new Date("2026-07-20T00:00:00.000Z"),
    fetchImpl: async (url, init) => {
      requestUrl = new URL(url);
      acceptHeader = init.headers.accept;
      assert.equal(init.redirect, "error");
      return response();
    },
  });

  assert.equal(requestUrl.origin, "https://apis.data.go.kr");
  assert.equal(requestUrl.pathname, "/B551542/distance/getDistance");
  assert.equal(acceptHeader, "application/json");
  assert.deepEqual([...requestUrl.searchParams], [
    ["serviceKey", secret], ["act", "json"], ["pageNo", "1"], ["numOfRows", "1000"],
  ]);
  assert.equal(snapshot.sourceId, "busan-transportation-route-topology");
  assert.equal(snapshot.endpoint, "https://apis.data.go.kr/B551542/distance/getDistance");
  assert.equal(snapshot.detailUrl, "https://www.data.go.kr/data/15158989/openapi.do");
  assert.equal(snapshot.capturedAt, "2026-07-20T00:00:00.000Z");
  assert.equal(snapshot.rowCount, 4);
  assert.deepEqual(snapshot.responseEncodings, ["utf-8"]);
  assert.equal(snapshot.edgeCount, 4);
  assert.equal(snapshot.excludedOutOfScopeEdgeCount, 0);
  assert.deepEqual(snapshot.lineIds, [
    "line-ab1a041f6266",
    "line-d74614a04530",
    "line-d812a5bc1e5f",
    "line-eb7b47920390",
  ]);
  assert.deepEqual(snapshot.edges, [
    {
      edgeId: "busan:1:101:102", lineId: "line-ab1a041f6266", fromStationCode: "101",
      fromStationName: "신평", toStationCode: "102", toStationName: "하단",
      distanceMeters: 1600, durationSeconds: 140, stoppingSeconds: 0, exchange: null,
    },
    {
      edgeId: "busan:2:201:202", lineId: "line-eb7b47920390", fromStationCode: "201",
      fromStationName: "장산", toStationCode: "202", toStationName: "중동",
      distanceMeters: 900, durationSeconds: 90, stoppingSeconds: 20, exchange: "N",
    },
    {
      edgeId: "busan:3:301:302", lineId: "line-d74614a04530", fromStationCode: "301",
      fromStationName: "수영", toStationCode: "302", toStationName: "망미",
      distanceMeters: 700, durationSeconds: 80, stoppingSeconds: 20, exchange: "N",
    },
    {
      edgeId: "busan:4:401:402", lineId: "line-d812a5bc1e5f", fromStationCode: "401",
      fromStationName: "미남", toStationCode: "402", toStationName: "동래",
      distanceMeters: 800, durationSeconds: 85, stoppingSeconds: 20, exchange: null,
    },
  ]);
  assert.equal(snapshot.license.type, "PUBLIC_DATA_FREE_USE");
  assert.equal(snapshot.license.redistributionAllowed, true);
  const originalBytes = Buffer.from(JSON.stringify(JSON_BODY));
  assert.deepEqual(snapshot.rawResponses, [{
    stationCode: null,
    pageNo: 1,
    bytesBase64: originalBytes.toString("base64"),
  }]);
  assert.equal(snapshot.rawSha256, createHash("sha256").update(JSON.stringify([{
    stationCode: null,
    pageNo: 1,
    rawSha256: createHash("sha256").update(originalBytes).digest("hex"),
  }])).digest("hex"));
  assert.equal(snapshot.scope, null);
  assert.match(snapshot.contentSha256, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(snapshot), new RegExp(secret));
});

test("부산 topology collector는 공식 scode 필터만 추가로 허용한다", async () => {
  let requestUrl;
  const firstItemOnly = successJson([ITEMS[0]]);
  await assert.rejects(collect({
    stationCode: "101",
    fetchImpl: async (url) => {
      requestUrl = new URL(url);
      return response(firstItemOnly);
    },
  }), /line scope: lines=line-ab1a041f6266; edges=1/);
  assert.deepEqual([...requestUrl.searchParams], [
    ["serviceKey", "key"], ["act", "json"], ["scode", "101"], ["pageNo", "1"], ["numOfRows", "1000"],
  ]);
  await assert.rejects(collect({ stationCode: "10", fetchImpl: async () => response() }), /stationCode/);
  await assert.rejects(collectBusanRouteTopology({ fetchImpl: async () => response() }), /DATA_GO_KR_SERVICE_KEY/);
  await assert.rejects(
    collect({ stationCode: "101", fetchImpl: async () => response(firstItemOnly) }),
    /line scope: lines=line-ab1a041f6266; edges=1.*rawSha256=[a-f0-9]{64}/,
  );
});

test("부산 topology collector는 1호선 95~99 두 자리 역 코드를 보존한다", async () => {
  const items = ITEMS.map((item, index) => index === 0
    ? { ...item, startSc: "100", endSc: "99" } : item);
  const snapshot = await collect({ fetchImpl: async () => response(successJson(items)) });
  assert.equal(snapshot.edges[0].edgeId, "busan:1:100:99");
  assert.equal(snapshot.edges[0].lineId, "line-ab1a041f6266");
});

test("부산 topology collector는 잘못된 UTF-8 JSON 본문을 손실 없이 거부한다", async () => {
  const prefix = Buffer.from('{"header":{"resultCode":"00","resultMsg":"OK"},"body":{"items":{"item":[{"startSn":"');
  const suffix = Buffer.from('","startSc":"101","endSn":"x","endSc":"102","dist":"16","time":"140","stoppingTime":"0","exchange":"N"}]},"numOfRows":1000,"pageNo":1,"totalCount":1}}');
  const bytes = Buffer.concat([prefix, Buffer.from("bdc5c6f2", "hex"), suffix]);
  await assert.rejects(collect({ fetchImpl: async () => new Response(bytes, { headers: { "content-type": "application/json" } }) }), /response encoding/);
});

test("부산 topology collector는 exchange=Y인 범위 밖 환승 edge만 분리한다", async () => {
  const transfer = { startSn: "부전", startSc: "120", endSn: "부전", endSc: "801", dist: "", time: "", stoppingTime: "", exchange: "Y" };
  const snapshot = await collect({ fetchImpl: async () => response(successJson([...ITEMS, transfer])) });
  assert.equal(snapshot.edgeCount, 4);
  assert.equal(snapshot.excludedTransferCount, 1);
  await assert.rejects(collect({
    fetchImpl: async () => response(successJson([...ITEMS, { ...transfer, endSc: "501" }])),
  }), /transfer scope/);
  await assert.rejects(collect({
    fetchImpl: async () => response(successJson([...ITEMS, { ...transfer, exchange: "N" }])),
  }), /station scope/);
  // 7xx(부산김해) 외부 환승도 GW 응답에서는 환승 행으로 인정한다.
  const external7xx = { startSn: "노포", startSc: "134", endSn: "노포", endSc: "701", dist: "1", time: "100", stoppingTime: "0", exchange: "Y" };
  const with7xx = await collect({ fetchImpl: async () => response(successJson([...ITEMS, external7xx])) });
  assert.equal(with7xx.excludedTransferCount, 1);
});

test("부산 topology collector는 승인 scope 밖 역(244 양산중앙) edge를 명시적으로 제외한다", async () => {
  const scope = parseBusanRouteTopologyScope(SCOPE_HTML);
  const names = new Map(scope.map(({ stationCode, stationName }) => [stationCode, stationName]));
  const byCode = new Map(scope.map((entry) => [entry.stationCode, entry]));
  const snapshot = await collect({
    stationScopes: scope,
    fetchImpl: async (url) => {
      const stationCode = new URL(url).searchParams.get("scode");
      const station = byCode.get(stationCode);
      const items = station.neighborCodes.map((neighborCode) => ({
        startSn: station.stationName, startSc: stationCode,
        endSn: names.get(neighborCode), endSc: neighborCode,
        dist: "10", time: "60", stoppingTime: "20", exchange: "N",
      }));
      if (stationCode === "201") {
        items.push({
          startSn: station.stationName, startSc: "201", endSn: "양산중앙", endSc: "244",
          dist: "8", time: "120", stoppingTime: "30", exchange: "N",
        });
      }
      return response(successJson(items));
    },
  });
  assert.equal(snapshot.edgeCount, 8);
  assert.equal(snapshot.excludedOutOfScopeEdgeCount, 1);
  assert.equal(snapshot.edges.some(({ toStationCode }) => toStationCode === "244"), false);
});

// #872 S3: 수집기는 exchange=Y 환승 행을 세기만 하고 버렸다. 이제 원천 값(역 코드·dist·time·stoppingTime)을
// 그대로 보존해 환승 지표 빌더가 쓰게 한다. 역명은 매핑에 쓰지 않으므로 보존 행에 넣지 않는다.
test("#872 S3 부산 topology collector는 exchange=Y 환승 행을 역 코드와 원천 값 그대로 보존한다", async () => {
  const internal = { startSn: "서면", startSc: "119", endSn: "서면", endSc: "219", dist: "1", time: "120", stoppingTime: "0", exchange: "Y" };
  const external = { startSn: "부전", startSc: "120", endSn: "부전", endSc: "801", dist: "", time: "", stoppingTime: "", exchange: "Y" };
  const body = successJson([...ITEMS, internal, external]);
  const snapshot = await collect({ fetchImpl: async () => response(body) });
  assert.equal(snapshot.edgeCount, 4);
  assert.equal(snapshot.excludedTransferCount, 2);

  const rows = extractBusanTransferRows(snapshot);
  const rawResponseSha256 = createHash("sha256").update(Buffer.from(JSON.stringify(body))).digest("hex");
  assert.deepEqual(rows, [
    { requestStationCode: null, rawResponseSha256, fromStationCode: "119", toStationCode: "219", dist: "1", time: "120", stoppingTime: "0" },
    { requestStationCode: null, rawResponseSha256, fromStationCode: "120", toStationCode: "801", dist: "", time: "", stoppingTime: "" },
  ]);
  assert.equal(rows.some((row) => Object.hasOwn(row, "fromStationName") || Object.hasOwn(row, "startSn")), false);
});

test("#872 S3 커밋된 fan-in 선택 부산 snapshot의 raw 응답에서 환승 18행을 다시 꺼내고, raw가 바뀌면 거부한다", async () => {
  const snapshotPath = "./sources/busan-transportation-route-topology-31fc36651cdb7859ac3c0171c2ee26af8808809b8443899905908960d295d275.json";
  const snapshot = JSON.parse(await readFile(new URL(snapshotPath, import.meta.url), "utf8"));
  const rows = extractBusanTransferRows(snapshot);
  assert.equal(rows.length, snapshot.excludedTransferCount);
  assert.equal(rows.length, 18);
  const seomyeon = rows.find(({ fromStationCode, toStationCode }) => fromStationCode === "119" && toStationCode === "219");
  assert.deepEqual({ ...seomyeon, rawResponseSha256: undefined },
    { requestStationCode: "119", rawResponseSha256: undefined, fromStationCode: "119", toStationCode: "219", dist: "1", time: "120", stoppingTime: "0" });
  assert.match(seomyeon.rawResponseSha256, /^[a-f0-9]{64}$/);
  for (const row of rows) assert.equal(row.requestStationCode, row.fromStationCode, "환승 행은 요청 역 코드의 응답에서 나온다");

  const tampered = structuredClone(snapshot);
  const index = tampered.rawResponses.findIndex(({ stationCode }) => stationCode === "119");
  tampered.rawResponses[index].bytesBase64 = Buffer.from(
    Buffer.from(tampered.rawResponses[index].bytesBase64, "base64").toString("latin1").replace("<time>120</time>", "<time>060</time>"),
    "latin1",
  ).toString("base64");
  assert.throws(() => extractBusanTransferRows(tampered), /raw hash mismatch/);

  const withoutRaw = structuredClone(snapshot);
  delete withoutRaw.rawResponses;
  assert.throws(() => extractBusanTransferRows(withoutRaw), /raw responses are required/);
});

test("부산 topology collector는 JSON raw 응답에서 환승 행을 다시 꺼내고 tamper를 거부한다", async () => {
  const internal = { startSn: "서면", startSc: "119", endSn: "서면", endSc: "219", dist: "1", time: "120", stoppingTime: "0", exchange: "Y" };
  const snapshot = await collect({ fetchImpl: async () => response(successJson([...ITEMS, internal])) });
  const rows = extractBusanTransferRows(snapshot);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fromStationCode, "119");
  const tampered = structuredClone(snapshot);
  tampered.rawResponses[0].bytesBase64 = Buffer.from(
    Buffer.from(tampered.rawResponses[0].bytesBase64, "base64").toString("utf8").replace('"time":"120"', '"time":"060"'),
  ).toString("base64");
  assert.throws(() => extractBusanTransferRows(tampered), /raw hash mismatch/);
});

/** scope의 이웃 관계를 그대로 돌려주는 정상 응답 fetch. */
function adjacencyFetch(scope) {
  const names = new Map(scope.map(({ stationCode, stationName }) => [stationCode, stationName]));
  const byCode = new Map(scope.map((entry) => [entry.stationCode, entry]));
  return async (url) => {
    const stationCode = new URL(url).searchParams.get("scode");
    const station = byCode.get(stationCode);
    const items = station.neighborCodes.map((neighborCode) => ({
      startSn: station.stationName, startSc: stationCode,
      endSn: names.get(neighborCode).replace(/역$/, ""), endSc: neighborCode,
      dist: "10", time: "60", stoppingTime: "20", exchange: "",
    }));
    return response(successJson(items));
  };
}

defineRequestIntervalTests({
  name: "부산 topology collector",
  delegate: adjacencyFetch(parseBusanRouteTopologyScope(SCOPE_HTML)),
  run: ({ fetchImpl, sleepImpl, requestIntervalMs }) => collect({
    stationScopes: parseBusanRouteTopologyScope(SCOPE_HTML),
    now: new Date("2026-07-20T00:00:00.000Z"),
    fetchImpl,
    sleepImpl,
    randomImpl: () => 0,
    requestIntervalMs,
  }),
});

// CLI 연결 계약(data #1359): main이 운영 요청 간격을 수집 함수에 넘기는지 실제 main 실행으로 고정한다.
defineCliRequestIntervalTests({
  name: "부산 topology collector",
  delegate: adjacencyFetch(parseBusanRouteTopologyScope(SCOPE_HTML)),
  run: async (io) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "busan-topology-cli-"));
    try {
      const scopeHtml = path.join(dir, "scope.html");
      await writeFile(scopeHtml, SCOPE_HTML);
      await main(["--output", path.join(dir, "out.json"), "--scope-html", scopeHtml], {
        ...io, env: { DATA_GO_KR_SERVICE_KEY: "fixture-key" }, randomImpl: () => 0,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
});

test("부산 topology collector는 공식 station/adjacency scope 전체를 bounded fan-out한다", async () => {
  const scope = parseBusanRouteTopologyScope(SCOPE_HTML);
  assert.equal(scope.length, 8);
  assert.deepEqual(scope[0], {
    stationCode: "101", stationName: "신평", lineId: "line-ab1a041f6266", neighborCodes: ["102"],
  });
  const names = new Map(scope.map(({ stationCode, stationName }) => [stationCode, stationName]));
  const byCode = new Map(scope.map((entry) => [entry.stationCode, entry]));
  const requested = [];
  const adjacency = adjacencyFetch(scope);
  const snapshot = await collect({
    stationScopes: scope,
    now: new Date("2026-07-20T00:00:00.000Z"),
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams.get("scode"));
      return adjacency(url);
    },
  });
  assert.deepEqual(requested.sort(), scope.map(({ stationCode }) => stationCode));
  assert.equal(snapshot.stationCount, 8);
  assert.equal(snapshot.requestCount, 8);
  assert.equal(snapshot.edgeCount, 8);
  assert.deepEqual(snapshot.scope, scope);
  assert.equal(admitBusanRouteTopology(snapshot, { now: new Date("2026-07-20T12:00:00.000Z") }).status, "ADMITTED");

  await assert.rejects(collect({
    stationScopes: scope,
    fetchImpl: async (url) => {
      const stationCode = new URL(url).searchParams.get("scode");
      const station = byCode.get(stationCode);
      const neighborCode = stationCode === "101" ? "103" : station.neighborCodes[0];
      return response(successJson([{
        startSn: station.stationName, startSc: stationCode, endSn: "역", endSc: neighborCode,
        dist: "10", time: "60", stoppingTime: "20", exchange: "",
      }]));
    },
  }), /adjacency scope/);

  await assert.rejects(collect({
    stationScopes: scope,
    fetchImpl: async (url) => {
      const stationCode = new URL(url).searchParams.get("scode");
      const station = byCode.get(stationCode);
      const neighborCode = station.neighborCodes[0];
      return response(successJson([{
        startSn: station.stationName, startSc: stationCode,
        endSn: stationCode === "101" ? "완전다름" : names.get(neighborCode), endSc: neighborCode,
        dist: "10", time: "60", stoppingTime: "20", exchange: "N",
      }]));
    },
  }), /station name mismatch/);
});

test("부산 topology scope parser는 duplicate·cross-line·고립 station을 거부한다", () => {
  assert.throws(() => parseBusanRouteTopologyScope(`${SCOPE_HTML}${SCOPE_HTML}`), /duplicate station/);
  assert.throws(() => parseBusanRouteTopologyScope(SCOPE_HTML.replace("l101-102 l102-101", "l101-202 l202-101")), /cross-line/);
  assert.throws(() => parseBusanRouteTopologyScope(SCOPE_HTML.replace('<div class="l401-402 l402-401 w-4"></div>', "")), /isolated station/);
});

test("부산 topology collector는 실제 response/header/body envelope와 단일 field를 강제한다", async () => {
  const item = ITEMS[0];
  await assert.rejects(
    collect({ fetchImpl: async () => response({ message: "none" }) }),
    /schema mismatch/,
  );
  await assert.rejects(
    collect({ fetchImpl: async () => response(successJson([{ ...item, dist: null }])) }),
    /item\[0\]\.dist/,
  );
  await assert.rejects(
    collect({ fetchImpl: async () => response(successJson([{ ...item, extra: "x" }])) }),
    /item\[0\] envelope/,
  );
});

test("부산 topology scope parser는 보존된 공식 노선도에서 4개 노선 114개 역을 고정한다", async () => {
  const html = await readFile(new URL("./sources/humetro-cyberstation-map-20260623.html", import.meta.url), "utf8");
  const scope = parseBusanRouteTopologyScope(html);
  assert.equal(scope.length, 114);
  assert.equal(scope.reduce((sum, station) => sum + station.neighborCodes.length, 0), 220);
  assert.deepEqual([...new Set(scope.map(({ lineId }) => lineId))].sort(), [
    "line-ab1a041f6266",
    "line-d74614a04530",
    "line-d812a5bc1e5f",
    "line-eb7b47920390",
  ]);
});

test("부산 topology collector는 JSON schema·숫자·노선 scope를 fail closed한다", async (context) => {
  const invalidCases = [
    ["missing value", successJson([{ ...ITEMS[0], dist: undefined }]), /schema mismatch/],
    ["invalid station code", successJson(ITEMS.map((item, index) => index === 0 ? { ...item, startSc: "501" } : item)), /schema mismatch/],
    ["cross line", successJson(ITEMS.map((item, index) => index === 0 ? { ...item, endSc: "202" } : item)), /schema mismatch/],
    ["invalid distance", successJson(ITEMS.map((item, index) => index === 0 ? { ...item, dist: "1.6" } : item)), /schema mismatch/],
    ["invalid duration", successJson(ITEMS.map((item, index) => index === 0 ? { ...item, time: "-1" } : item)), /schema mismatch/],
    ["duplicate edge", successJson([...ITEMS, ITEMS[1]]), /duplicate edge/],
    ["unmatched document", "{\"distance\":{\"row\":{}}}", /schema mismatch/],
    ["truncated items", successJson([ITEMS[0]], { totalCount: 2 }), /truncated items/],
  ];
  for (const [name, body, pattern] of invalidCases) {
    await context.test(name, async () => {
      await assert.rejects(collect({ fetchImpl: async () => response(body) }), pattern);
    });
  }
});

test("부산 topology collector는 HTTP/content-type/transport failure를 bounded 처리한다", async (context) => {
  await context.test("transport retry", async () => {
    let calls = 0;
    const snapshot = await collect({
      ...retryFast(),
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error("temporary"), { code: "ECONNRESET" });
        return response();
      },
    });
    assert.equal(calls, 2);
    assert.equal(snapshot.edgeCount, 4);
  });
  await context.test("rate-limit retry delay", async () => {
    let calls = 0;
    const delays = [];
    const snapshot = await collect({
      ...retryFast(delays),
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return response("rate limited", {
          status: 429,
          contentType: "text/plain",
          headers: { "retry-after": "10" },
        });
        return response();
      },
    });
    assert.equal(calls, 2);
    assert.deepEqual(delays, [10_000], "Retry-After 10초를 그대로 따른다");
    assert.equal(snapshot.edgeCount, 4);
  });
  await context.test("HTTP", async () => {
    await assert.rejects(
      collect({ fetchImpl: async () => response("forbidden", { status: 403 }) }),
      /HTTP 403.*rawSha256=[a-f0-9]{64}/,
    );
  });
  await context.test("content type", async () => {
    await assert.rejects(
      collect({ fetchImpl: async () => response(JSON_BODY, { contentType: "text/html" }) }),
      /schema mismatch: content-type text\/html/,
    );
  });
  await context.test("provider error", async () => {
    await assert.rejects(
      collect({ ...retryFast(), fetchImpl: async () => response(errorJson("30", "인증 정보가 없습니다")) }),
      /provider resultCode 30; classification=authorization.*rawSha256=[a-f0-9]{64}/,
    );
  });
  await context.test("provider success code", async () => {
    for (const resultCode of ["0", "SUCCESS", ""]) {
      const body = { ...JSON_BODY, header: { resultCode, resultMsg: "x" } };
      await assert.rejects(
        collect({ fetchImpl: async () => response(body) }),
        /provider resultCode|schema mismatch/,
      );
    }
  });
});

test("부산 topology는 컷오버(2026-10-03T00:00Z) 이후 수집분을 P7D 창으로 만들고 정확히 그 창만 허용한다", async () => {
  const scope = parseBusanRouteTopologyScope(SCOPE_HTML);
  const byCode = new Map(scope.map((entry) => [entry.stationCode, entry]));
  const collectAt = (now) => collect({
    now,
    stationScopes: scope,
    fetchImpl: async (url) => {
      const stationCode = new URL(url).searchParams.get("scode");
      const station = byCode.get(stationCode);
      const items = station.neighborCodes.map((neighborCode) => ({
        startSn: station.stationName, startSc: stationCode,
        endSn: scope.find(({ stationCode: code }) => code === neighborCode).stationName,
        endSc: neighborCode, dist: "10", time: "60", stoppingTime: "20", exchange: "",
      }));
      return response(successJson(items));
    },
  });
  const day = 86_400_000;
  const cutover = Date.parse("2026-10-03T00:00:00.000Z");
  const snapshot = await collectAt(new Date(cutover));
  assert.equal(snapshot.freshUntil, new Date(cutover + 7 * day).toISOString());
  assert.equal(admitBusanRouteTopology(snapshot, { now: new Date(cutover + 7 * day - 1) }).status, "ADMITTED");
  assert.throws(() => admitBusanRouteTopology(snapshot, { now: new Date(cutover + 7 * day) }), /stale/);
  assert.throws(
    () => validateBusanRouteTopologySnapshot({ ...snapshot, freshUntil: new Date(cutover + day).toISOString() }),
    /freshness contract/,
  );
  const legacy = await collectAt(new Date(cutover - 1));
  assert.equal(legacy.freshUntil, new Date(cutover - 1 + day).toISOString());
  assert.equal(validateBusanRouteTopologySnapshot(legacy), legacy);
});

test("부산 topology admission은 4개 노선 full snapshot만 허용하고 stale·partial·fixture를 거부한다", async () => {
  const scope = parseBusanRouteTopologyScope(SCOPE_HTML);
  const byCode = new Map(scope.map((entry) => [entry.stationCode, entry]));
  const snapshot = await collect({
    now: new Date("2026-07-20T00:00:00.000Z"),
    stationScopes: scope,
    fetchImpl: async (url) => {
      const stationCode = new URL(url).searchParams.get("scode");
      const station = byCode.get(stationCode);
      const items = station.neighborCodes.map((neighborCode) => ({
        startSn: station.stationName, startSc: stationCode,
        endSn: scope.find(({ stationCode: code }) => code === neighborCode).stationName,
        endSc: neighborCode, dist: "10", time: "60", stoppingTime: "20", exchange: "",
      }));
      return response(successJson(items));
    },
  });
  const admit = (candidate) => admitBusanRouteTopology(candidate, { now: new Date("2026-07-20T23:59:59.999Z") });
  assert.equal(validateBusanRouteTopologySnapshot(snapshot), snapshot);
  assert.equal(admit(snapshot).status, "ADMITTED");
  assert.throws(() => admit({ ...snapshot, fixture: true }), /fixture/);
  assert.throws(() => admit({ ...snapshot, lineIds: snapshot.lineIds.slice(1) }), /line scope/);
  const changedContent = { ...snapshot, contentSha256: "0".repeat(64) };
  assert.throws(() => validateBusanRouteTopologySnapshot(changedContent), /content hash/);
  assert.throws(() => admit(changedContent), /content hash/);
  assert.throws(() => admit({ ...snapshot, scope: snapshot.scope.slice(1) }), /scope/);
  assert.throws(() => admit({ ...snapshot, credentialRedacted: false }), /identity/);
  assert.throws(() => admit({ ...snapshot, endpoint: "https://example.invalid" }), /identity/);
  assert.throws(() => admit({ ...snapshot, fieldsProvided: ["network_edges"] }), /fields/);
  assert.throws(() => admit({ ...snapshot, responseEncodings: ["unknown"] }), /encoding/);
  assert.throws(() => admit({ ...snapshot, excludedTransferCount: -1 }), /excluded transfer/);
  assert.throws(() => admit({ ...snapshot, freshUntil: snapshot.capturedAt }), /freshness/);
  const edges = structuredClone(snapshot.edges);
  edges[0].distanceMeters = -1;
  assert.throws(() => admit({
    ...snapshot,
    edges,
    contentSha256: contentHash(edges, snapshot.scope),
  }), /edge/);
  const reversed = [...snapshot.edges].reverse();
  assert.throws(() => admit({
    ...snapshot,
    edges: reversed,
    contentSha256: contentHash(reversed, snapshot.scope),
  }), /edge/);
  assert.throws(
    () => admitBusanRouteTopology(snapshot, { now: new Date("2026-07-21T00:00:00.001Z") }),
    /stale/,
  );
  assert.equal(validateBusanRouteTopologySnapshot(snapshot), snapshot);
});

test("부산 topology collector는 503·resultCode 99·연결 timeout·본문 수신 오류 뒤 같은 요청이 성공하면 그 응답을 쓴다", async () => {
  const unknownError = errorJson("99", "UNKNOWN_ERROR.");
  const outcomes = [
    () => response("busy", { status: 503, contentType: "text/plain" }),
    () => response(unknownError),
    () => { throw Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" }) }); },
    () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => { throw Object.assign(new Error("body timeout"), { code: "UND_ERR_BODY_TIMEOUT" }); } }),
  ];
  for (const failure of outcomes) {
    let calls = 0;
    const delays = [];
    const snapshot = await collect({
      ...retryFast(delays),
      fetchImpl: async () => { calls += 1; return calls === 1 ? failure() : response(); },
    });
    assert.equal(calls, 2);
    assert.deepEqual(delays, [1_000]);
    assert.equal(snapshot.edgeCount, 4);
  }
});

test("부산 topology collector는 일시 오류가 한도(2번 재시도)를 넘으면 기존 오류로 끝나고 원본 증거를 남긴다", async () => {
  const delays = [];
  let calls = 0;
  await assert.rejects(collect({
    ...retryFast(delays),
    fetchImpl: async () => { calls += 1; return response("busy", { status: 503, contentType: "text/plain" }); },
  }), /HTTP 503.*rawSha256=[a-f0-9]{64}/);
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1_000, 2_000]);

  let transportCalls = 0;
  await assert.rejects(collect({
    ...retryFast(),
    fetchImpl: async () => { transportCalls += 1; throw Object.assign(new Error("reset"), { code: "ECONNRESET" }); },
  }), /Busan route topology transport failure/);
  assert.equal(transportCalls, 3);

  let budgetCalls = 0;
  await assert.rejects(collect({
    sleepImpl: async () => {}, retryBudget: createTransientRetryBudget(2_500), randomImpl: () => 0.5,
    fetchImpl: async () => { budgetCalls += 1; throw Object.assign(new Error("reset"), { code: "ECONNRESET" }); },
  }), /Busan route topology transport failure/);
  assert.equal(budgetCalls, 2);
});

test("부산 topology collector는 인증·형식 오류(401·403·404·501)를 재시도하지 않고 힌트 없는 429만 한 번 다시 요청한다", async () => {
  for (const [status, expectedCalls] of [[401, 1], [403, 1], [404, 1], [501, 1], [429, 2]]) {
    let calls = 0;
    const delays = [];
    await assert.rejects(collect({
      ...retryFast(delays),
      fetchImpl: async () => { calls += 1; return response("denied", { status, contentType: "text/plain" }); },
    }), new RegExp(`HTTP ${status}`));
    assert.equal(calls, expectedCalls, String(status));
    assert.equal(delays.length, expectedCalls - 1);
  }
  for (const code of ["20", "22", "31"]) {
    let calls = 0;
    await assert.rejects(collect({ ...retryFast(), fetchImpl: async () => { calls += 1; return response(errorJson(code, "x")); } }), new RegExp(`provider resultCode ${code}`));
    assert.equal(calls, 1, code);
  }
});

test("부산 topology collector는 HTTP 503에서 재시도 예산이 소진되면 마지막 응답의 HTTP 오류와 원본 증거로 끝난다(#1099 리뷰 F1)", async () => {
  let calls = 0;
  await assert.rejects(collect({
    sleepImpl: async () => {}, retryBudget: createTransientRetryBudget(2_500), randomImpl: () => 0.5,
    fetchImpl: async () => { calls += 1; return response("busy", { status: 503, contentType: "text/plain" }); },
  }), /HTTP 503.*rawSha256=[a-f0-9]{64}/);
  assert.equal(calls, 2);
});

defineSourceCollectionRetryTests({
  name: "부산 topology collector",
  httpError: /HTTP 403/,
  delegate: async () => response(),
  headers: { "content-type": "application/json" },
  run: ({ fetchImpl, sleepImpl }) => collect({ now: new Date("2026-07-20T00:00:00.000Z"), fetchImpl, sleepImpl, randomImpl: () => 0 }),
});

test("부산 topology collector는 Retry-After가 cap(20초)을 넘으면 기다리지 않고 fail-closed하며 버린 응답의 raw 증거를 남긴다", async () => {
  let calls = 0;
  await assert.rejects(collect({
    ...retryFast(),
    fetchImpl: async () => { calls += 1; return response("busy", { status: 429, contentType: "text/plain", headers: { "retry-after": "300" } }); },
  }), /RETRY_AFTER_EXCEEDS_CAP retryAfterSeconds=300 capSeconds=20; rawBytes=4; rawSha256=[a-f0-9]{64}$/);
  assert.equal(calls, 1);
});

// 부산교통공사 GW resultCode 분류(공용 isTransientDataGoKrResultCode): 01·02·04·05·23·30·99는 재시도하고 그 밖은 즉시 실패한다.
defineDataGoKrResultCodeRetryTests({
  name: "부산 topology collector",
  delegate: async () => response(),
  rejectedResponse: (code) => response(errorJson(code, "x")),
  run: ({ fetchImpl }) => collect({ ...retryFast(), fetchImpl }),
  assertRecovered: (snapshot) => assert.equal(snapshot.edgeCount, 4),
  assertFinal: (outcome, resultCode) => assert.rejects(outcome, new RegExp(`provider resultCode ${resultCode}`)),
});

// 하루 호출 예산(Refs AquilaXk/easysubway#3036): 원천 재확인이 이 수집기의 요청을 inventory 원천 id로 센다.
defineTelemetrySourceIdTests({
  name: "부산 topology collector",
  sourceId: "busan-transportation-route-topology",
  run: ({ fetchImpl, sleepImpl }) => collect({
    stationScopes: parseBusanRouteTopologyScope(SCOPE_HTML),
    now: new Date("2026-07-20T00:00:00.000Z"),
    fetchImpl,
    sleepImpl,
    randomImpl: () => 0,
  }),
});

test("부산 topology collector는 전송 실패 시 시크릿 없이 안전한 오류 코드를 메시지에 포함한다", async () => {
  await assert.rejects(collect({
    ...retryFast(),
    fetchImpl: async () => { throw new DOMException("The operation was aborted due to timeout", "TimeoutError"); },
  }), /Busan route topology transport failure; code=TimeoutError$/);
  await assert.rejects(collect({
    ...retryFast(),
    fetchImpl: async () => {
      throw Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("connect timeout"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
      });
    },
  }), /Busan route topology transport failure; code=UND_ERR_CONNECT_TIMEOUT$/);
});

test("부산 topology collector는 resultCode 12(NO OPENAPI SERVICE ERROR.)와 영구 오류를 재시도 없이 정확히 분류해 fail-closed하고, 정상(00)은 1회로 통과한다", async () => {
  const realResultCode12Payload = JSON.stringify(gatewayErrorJson("12", "해당 오픈API 서비스가 없거나 폐기됨"));
  let calls12 = 0;
  await assert.rejects(
    collect({ ...retryFast(), fetchImpl: async () => { calls12 += 1; return response(realResultCode12Payload, { status: 400 }); } }),
    /Busan route topology provider resultCode 12; classification=no-openapi-service; rawBytes=\d+; rawSha256=[a-f0-9]{64}$/,
  );
  assert.equal(calls12, 1, "resultCode 12는 결정적 서비스 부재·폐기 오류이므로 재시도하지 않는다");

  let callsOk = 0;
  const okSnapshot = await collect({ ...retryFast(), fetchImpl: async () => { callsOk += 1; return response(JSON_BODY); } });
  assert.equal(callsOk, 1);
  assert.equal(okSnapshot.edgeCount, 4);

  const permanentCases = [
    ["03", "NO DATA", "no-data"],
    ["10", "INVALID REQUEST PARAMETER ERROR.", "invalid-parameter"],
    ["11", "NO MANDATORY REQUEST PARAMETERS ERROR.", "invalid-parameter"],
    ["20", "SERVICE ACCESS DENIED ERROR.", "authorization"],
    ["22", "LIMITED NUMBER OF SERVICE REQUESTS EXCEEDS ERROR.", "quota-exceeded"],
    ["31", "DEADLINE HAS EXPIRED ERROR.", "authorization"],
  ];
  for (const [code, msg, expectedClassification] of permanentCases) {
    let calls = 0;
    await assert.rejects(
      collect({ ...retryFast(), fetchImpl: async () => { calls += 1; return response(errorJson(code, msg)); } }),
      new RegExp(`Busan route topology provider resultCode ${code}; classification=${expectedClassification}; rawBytes=\\d+; rawSha256=[a-f0-9]{64}$`),
    );
    assert.equal(calls, 1, `영구 오류 resultCode ${code}는 재시도하지 않는다`);
  }

  let calls99 = 0;
  await assert.rejects(
    collect({ ...retryFast(), fetchImpl: async () => { calls99 += 1; return response(errorJson("99", "UNKNOWN ERROR.")); } }),
    /Busan route topology provider resultCode 99; classification=transient; rawBytes=\d+; rawSha256=[a-f0-9]{64}$/,
  );
  assert.equal(calls99, 3, "일시 오류 resultCode 99는 최대 3회 시도 후 실패한다");
});

test("부산 topology collector는 일시 resultCode 재시도 시 시도별 계측에 resultCode를 남긴다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "busan-topology-rc-telemetry-"));
  const telemetryPath = path.join(dir, "telemetry.jsonl");
  const previous = process.env[SOURCE_FETCH_TELEMETRY_PATH_ENV];
  t.after(async () => {
    if (previous === undefined) delete process.env[SOURCE_FETCH_TELEMETRY_PATH_ENV];
    else process.env[SOURCE_FETCH_TELEMETRY_PATH_ENV] = previous;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(telemetryPath, "");
  process.env[SOURCE_FETCH_TELEMETRY_PATH_ENV] = telemetryPath;

  const body99 = errorJson("99", "UNKNOWN ERROR.");
  let calls = 0;
  const snapshot = await collect({
    ...retryFast(),
    fetchImpl: async () => {
      calls += 1;
      return calls === 1 ? response(body99) : response(JSON_BODY);
    },
  });
  assert.equal(calls, 2);
  assert.equal(snapshot.edgeCount, 4);
  const records = (await readFile(telemetryPath, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(
    records.map(({ sourceId, attempt, outcome, resultCode }) => ({ sourceId, attempt, outcome, resultCode })),
    [
      { sourceId: "busan-transportation-route-topology", attempt: 1, outcome: "retryable_result", resultCode: "99" },
      { sourceId: "busan-transportation-route-topology", attempt: 2, outcome: "success", resultCode: undefined },
    ],
  );
});
