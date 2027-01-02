import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { busanTimetableCounts, collectBusanTimetable, main } from "./collect-busan-timetable.mjs";
import { canonicalJson } from "./lib/manifest-validation.mjs";
import { defineCliRequestIntervalTests, defineDataGoKrResultCodeRetryTests, defineRequestIntervalTests, defineSourceCollectionRetryTests, defineTelemetrySourceIdTests } from "./lib/source-collection-retry-test-support.mjs";
import { SOURCE_REGISTRATION_OUTPUTS } from "./lib/source-registration-transaction.mjs";
import {
  prepareBusanTimetableRegistration,
  registerBusanTimetable,
} from "./register-busan-timetable.mjs";

const topology = JSON.parse(await readFile(
  new URL("./sources/busan-transportation-route-topology-20260720.json", import.meta.url),
  "utf8",
));
const FROZEN_TOPOLOGY_BYTES = await readFile(
  new URL("./sources/busan-transportation-route-topology-20260720.json", import.meta.url),
);

// GW 응답 필드(실측): scode·sname·line·engname·trainno·arrtime(HH:MM:SS)·dayType·updown·endcode.
function providerItem({ station, line, trainno, arrtime, dayType, updown, endcode }) {
  return {
    scode: station.stationCode, sname: station.stationName, line, engname: `Station ${station.stationCode}`,
    trainno, arrtime, dayType, updown, endcode,
  };
}

function stationItems({ station, line, endcode = station.stationCode }) {
  return ["1", "2", "3"].flatMap((dayType) => ["0", "1"].map((updown) => providerItem({
    station, line, trainno: `${line}${dayType}0${updown}`,
    arrtime: `05:01:${updown === "0" ? "00" : "30"}`, dayType, updown, endcode,
  })));
}

function jsonResponse(items, { stationCode, captureRaw = null, totalCount = items.length, pageNo = 1, numOfRows = 1000, resultCode = "00", resultMsg = "정상" } = {}) {
  const body = resultCode === "00"
    ? { header: { resultCode, resultMsg }, body: { items: { item: items.map((item) => item.scode === undefined && stationCode ? { scode: stationCode, ...item } : item) }, numOfRows, pageNo, totalCount } }
    : { header: { resultCode, resultMsg } };
  const raw = JSON.stringify(body);
  captureRaw?.(Buffer.from(raw));
  return new Response(raw, { headers: { "content-type": "application/json" } });
}

function response({ stationName, stationCode, line, items, captureRaw = null, totalCount = items.length, pageNo = 1, numOfRows = 1000 }) {
  return jsonResponse(items.map((item) => ({
    scode: stationCode, sname: stationName, line, engname: `Station ${stationCode}`, ...item,
  })), { stationCode, captureRaw, totalCount, pageNo, numOfRows });
}

test("Busan timetable counts retain distinct opaque destination groups", () => {
  const rows = [
    { line: "1", day: "1", trainno: "10", updown: "0", endcode: "318", scode: "100" },
    { line: "1", day: "1", trainno: "10", updown: "0", endcode: "318", scode: "101" },
    { line: "1", day: "1", trainno: "10", updown: "0", endcode: "319", scode: "100" },
  ];

  assert.deepEqual(busanTimetableCounts(rows), {
    departureCount: 3,
    tripCount: 2,
    stopTimeCount: 3,
  });
});

test("부산 timetable collector는 malformed credential로 provider를 호출하지 않는다", async () => {
  let calls = 0;
  await assert.rejects(collectBusanTimetable({ serviceKey: "invalid%ZZ", stationScopes: topology.scope, fetchImpl: async () => { calls += 1; } }), /DATA_GO_KR_SERVICE_KEY is invalid/);
  assert.equal(calls, 0);
});

test("Busan timetable registration replays retained responses through the source transaction", async (context) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "busan-timetable-register-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const capturedAt = new Date("2026-03-02T00:00:00.000Z");
  const now = new Date(capturedAt.valueOf() + 60_000);
  const snapshot = await collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    now: capturedAt,
    fetchImpl: async (url) => {
      const request = new URL(url);
      const station = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
      const line = lineCode(station.lineId);
      return response({
        stationName: station.stationName,
        stationCode: station.stationCode,
        line,
        items: stationItems({ station, line }).map(({ scode: _scode, sname: _sname, line: _line, engname: _engname, ...item }) => item),
      });
    },
  });
  const snapshotBytes = Buffer.from(`${JSON.stringify(snapshot)}\n`);
  const snapshotPath = path.join(root, "retained-timetable.json");
  const topologySnapshotId = "frozen-busan-topology";
  const topologyRelative = `tools/datapack/sources/${topologySnapshotId}.json`;
  const sourceId = "busan-transportation-timetable";
  const license = { redistributionAllowed: true, evidenceUrl: "https://example.test/license" };
  const licenseHash = createHash("sha256").update(canonicalJson(license)).digest("hex");
  const freshness = {
    id: "busan_timetable_observation",
    sourceIds: [sourceId],
    basisField: "capturedAt",
    reverificationCadence: "P30D",
    futureBasisAllowed: false,
    providerValidityEndField: null,
    eventTriggers: ["official timetable revision"],
  };
  const governance = governancePolicy({ sourceId, sourceClassId: freshness.id, licenseHash, license, now });
  const source = {
    id: sourceId,
    provider: "fixture Busan operator",
    datasetUrl: "https://example.test/timetable",
    productionUseAllowed: true,
    requiredForProductionPack: false,
    license,
    capabilities: { schedule: { productionUseAllowed: true } },
    scheduleAdmissionEvidence: {
      issue: 2368,
      materializer: "tools/datapack/materialize-busan-timetable.mjs",
      verificationTest: "tools/datapack/materialize-busan-timetable.test.mjs",
      capturedAt: new Date(capturedAt.valueOf() - 24 * 60 * 60 * 1_000).toISOString(),
      freshUntil: capturedAt.toISOString(),
    },
  };
  const topologySource = {
    id: "busan-transportation-route-topology",
    productionUseAllowed: true,
    requiredForProductionPack: false,
    license: { redistributionAllowed: true },
    topologyAdmissionEvidence: {
      snapshotId: topologySnapshotId,
      snapshotPath: topologyRelative,
      capturedAt: topology.capturedAt,
      stationCount: topology.stationCount,
      edgeCount: topology.edgeCount,
      rawSha256: topology.rawSha256,
      contentSha256: topology.contentSha256,
    },
  };
  const outputValues = [
    { sources: [source, topologySource] },
    [],
    governance,
    { sourceClasses: [] },
  ];
  for (const [index, relative] of SOURCE_REGISTRATION_OUTPUTS.entries()) {
    const target = path.join(root, relative);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(outputValues[index], null, 2)}\n`);
  }
  await mkdir(path.join(root, "tools/datapack/sources"), { recursive: true });
  await writeFile(path.join(root, topologyRelative), FROZEN_TOPOLOGY_BYTES);
  await writeFile(snapshotPath, snapshotBytes);
  await writeFile(path.join(root, "tools/datapack/source-candidates.json"), JSON.stringify({ candidates: [{
    id: sourceId,
    domain: "schedule_timetable",
    registrationMetadata: { governance: governance.sources[0], freshness },
  }] }));

  const telemetryPath = path.join(root, "telemetry.jsonl");
  await writeFile(telemetryPath, "");
  const prevTelemetry = process.env.SOURCE_FETCH_TELEMETRY_PATH;
  process.env.SOURCE_FETCH_TELEMETRY_PATH = telemetryPath;
  context.after(() => {
    if (prevTelemetry === undefined) delete process.env.SOURCE_FETCH_TELEMETRY_PATH;
    else process.env.SOURCE_FETCH_TELEMETRY_PATH = prevTelemetry;
  });
  const receiptPath = path.join(root, "receipt.json");
  const options = { repositoryRoot: root, snapshotPath, receiptPath, now, env: fixtureOciEnv() };
  const prepared = await prepareBusanTimetableRegistration(options);
  await writeFile(receiptPath, `${JSON.stringify(receiptFor(prepared, now))}\n`);
  await registerBusanTimetable(options);
  assert.equal(await readFile(telemetryPath, "utf8"), "");

  const [registeredInventory, registeredLedger, , registeredFreshness] = await Promise.all(
    SOURCE_REGISTRATION_OUTPUTS.map(async (relative) => JSON.parse(await readFile(path.join(root, relative), "utf8"))),
  );
  const registered = registeredInventory.sources.find(({ id }) => id === sourceId);
  assert.equal(registered.requiredForProductionPack, true);
  assert.deepEqual(registered.admissionEvidence, { licenseEvidenceHash: licenseHash });
  assert.equal(registered.scheduleAdmissionEvidence.snapshotId, prepared.snapshotId);
  assert.equal(registered.scheduleAdmissionEvidence.rowCount, snapshot.rows.length);
  assert.equal(registered.scheduleAdmissionEvidence.departureCount, snapshot.rows.length);
  assert.equal(registered.scheduleAdmissionEvidence.stopTimeCount, snapshot.rows.length);
  assert.equal(registered.scheduleAdmissionEvidence.tripCount,
    new Set(snapshot.rows.map((row) => [row.line, row.day, row.trainno, row.updown, row.endcode].join("\0"))).size);
  assert.equal(registered.scheduleAdmissionEvidence.topologySnapshotId, topologySnapshotId);
  assert.equal(registeredLedger.at(-1).freshUntil, snapshot.freshUntil);
  assert.equal(registeredFreshness.sourceClasses.at(-1).id, freshness.id);
  assert.deepEqual(await readFile(path.join(root, registered.scheduleAdmissionEvidence.snapshotPath)), snapshotBytes);
});

test("부산 timetable collector는 114개 역의 모든 요일·방향을 bounded fan-out한다", async () => {
  const requested = [];
  const originalBytes = new Map();
  const secret = "never-print-service-key";
  const opaqueDestinationCode = "318";
  const snapshot = await collectBusanTimetable({
    serviceKey: secret,
    stationScopes: topology.scope,
    now: new Date("2026-07-20T09:00:00.000Z"),
    fetchImpl: async (url) => {
      const request = new URL(url);
      requested.push(request);
      const station = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
      const line = lineCode(station.lineId);
      const stationName = station.stationCode === "205" ? "벡스코 공식별칭" : station.stationName;
      return response({
        stationName,
        stationCode: station.stationCode,
        line,
        items: stationItems({
          station,
          line,
          endcode: station.stationCode === topology.scope[0].stationCode
            ? opaqueDestinationCode : station.stationCode,
        }).map(({ scode: _scode, sname: _sname, line: _line, engname: _engname, ...item }) => item),
        captureRaw: (bytes) => originalBytes.set(station.stationCode, bytes),
      });
    },
  });

  assert.equal(requested.length, 114);
  assert.equal(snapshot.requestCount, 114);
  assert.equal(snapshot.stationCount, 114);
  assert.equal(snapshot.rowCount, 684);
  assert.equal(snapshot.endpoint, "https://apis.data.go.kr/B551542/trainTime/getTrainTime");
  assert.equal(snapshot.detailUrl, "https://www.data.go.kr/data/15158990/openapi.do");
  assert.deepEqual(snapshot.dayTypes, ["1", "2", "3"]);
  assert.deepEqual(snapshot.lineIds, topology.lineIds);
  assert.deepEqual([...requested[0].searchParams], [
    ["serviceKey", secret], ["act", "json"], ["scode", topology.scope[0].stationCode],
    ["pageNo", "1"], ["numOfRows", "1000"],
  ]);
  assert.equal(snapshot.credentialRedacted, true);
  assert.equal(snapshot.license.type, "PUBLIC_DATA_FREE_USE");
  assert.deepEqual(snapshot.responseEncodings, ["utf-8"]);
  assert.match(snapshot.rowsSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(snapshot.rawResponses, topology.scope.map(({ stationCode }) => ({
    stationCode,
    pageNo: 1,
    bytesBase64: originalBytes.get(stationCode).toString("base64"),
  })));
  assert.equal(snapshot.rawSha256, createHash("sha256").update(JSON.stringify(topology.scope.map(({ stationCode }) => ({
    stationCode,
    pageNo: 1,
    rawSha256: createHash("sha256").update(originalBytes.get(stationCode)).digest("hex"),
  })))).digest("hex"));
  assert.deepEqual(snapshot.scope, topology.scope.map(({ stationCode, stationName, lineId }) => ({
    stationCode, stationName, lineId,
  })));
  assert.equal(snapshot.rows.find(({ scode }) => scode === "205").sname, "벡스코 공식별칭");
  assert.ok(snapshot.rows.some(({ scode, endcode }) =>
    scode === topology.scope[0].stationCode && endcode === opaqueDestinationCode));
  assert.doesNotMatch(JSON.stringify(snapshot), new RegExp(secret));
});

test("부산 timetable collector는 역·요일별 양방향 누락을 fail closed한다", async () => {
  await assert.rejects(collectBusanTimetable({
    serviceKey: "key",
    stationScopes: topology.scope,
    fetchImpl: async (url) => {
      const request = new URL(url);
      const station = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
      const line = lineCode(station.lineId);
      const items = stationItems({ station, line })
        .filter((item) => !(station.stationCode === topology.scope[0].stationCode
          && item.dayType === "1" && item.updown === "1"))
        .map(({ scode: _scode, sname: _sname, line: _line, engname: _engname, ...item }) => item);
      return response({ stationName: station.stationName, stationCode: station.stationCode, line, items });
    },
  }), /station\/day\/direction scope incomplete/);
});

test("부산 timetable collector는 페이지 경계를 넘는 응답을 끝까지 모은다", async () => {
  const station = topology.scope[0];
  const line = lineCode(station.lineId);
  const days = ["1", "2", "3"];
  const directions = ["0", "1"];
  const items = Array.from({ length: 1_005 }, (_, index) => providerItem({
    station, line, trainno: String(10_000 + index),
    arrtime: `05:${String(Math.floor(index / 60) % 60).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}`,
    dayType: days[index % 3], updown: directions[Math.floor(index / 3) % 2], endcode: station.stationCode,
  }));
  const snapshot = await collectBusanTimetable({
    serviceKey: "key",
    concurrency: 1,
    stationScopes: topology.scope,
    fetchImpl: async (url) => {
      const request = new URL(url);
      const requestedStation = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
      const requestedLine = lineCode(requestedStation.lineId);
      if (requestedStation.stationCode !== station.stationCode) {
        return response({
          stationName: requestedStation.stationName, stationCode: requestedStation.stationCode, line: requestedLine,
          items: stationItems({ station: requestedStation, line: requestedLine })
            .map(({ scode: _scode, sname: _sname, line: _line, engname: _engname, ...item }) => item),
        });
      }
      const pageNo = Number(request.searchParams.get("pageNo"));
      return jsonResponse(pageNo === 1 ? items.slice(0, 1000) : items.slice(1000), {
        stationCode: station.stationCode, totalCount: items.length, pageNo, numOfRows: 1000,
      });
    },
  });
  assert.equal(snapshot.rows.filter(({ scode }) => scode === station.stationCode).length, items.length);
  assert.equal(snapshot.requestCount, topology.scope.length + 1);
  assert.deepEqual(snapshot.rawResponses.filter(({ stationCode }) => stationCode === station.stationCode)
    .map(({ pageNo }) => pageNo), [1, 2]);
});

test("부산 timetable collector는 credential 없는 transport code만 진단한다", async () => {
  const transport = Object.assign(new Error("secret-bearing transport detail"), { code: "ENOTFOUND" });
  await assert.rejects(collectBusanTimetable({
    serviceKey: "never-print-service-key",
    stationScopes: topology.scope,
    sleepImpl: async () => {},
    fetchImpl: async () => { throw transport; },
  }), (error) => {
    assert.match(error.message, /transport failure; code=ENOTFOUND/);
    assert.doesNotMatch(error.message, /never-print|secret-bearing/);
    return true;
  });
});

test("부산 timetable collector는 pagination mismatch count만 진단한다", async () => {
  await assert.rejects(collectBusanTimetable({
    serviceKey: "key",
    stationScopes: topology.scope,
    fetchImpl: async () => jsonResponse([providerItem({
      station: topology.scope[0], line: "1", trainno: "101", arrtime: "05:01:00", dayType: "1", updown: "0",
    })], { totalCount: 2 }),
  }), /truncated items; items=1; totalCount=2; rawSha256=[a-f0-9]{64}/);
});

test("부산 timetable collector는 값 대신 실패 field만 진단한다", async () => {
  await assert.rejects(collectBusanTimetable({
    serviceKey: "key",
    concurrency: 1,
    stationScopes: topology.scope,
    fetchImpl: async (url) => {
      const request = new URL(url);
      const station = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
      const line = lineCode(station.lineId);
      return response({
        stationName: station.stationName, stationCode: station.stationCode, line,
        items: [{
          trainno: "INVALID", arrtime: "05:01:00", dayType: "1", updown: "0", endcode: station.stationCode,
        }],
      });
    },
  }), (error) => {
    assert.match(error.message, /item\[0\] values=trainno/);
    assert.match(error.message, new RegExp(`stationCode=${topology.scope[0].stationCode}; day=1`));
    assert.doesNotMatch(error.message, /INVALID|never-print-service-key/);
    return true;
  });
  await assert.rejects(collectBusanTimetable({
    serviceKey: "key",
    stationScopes: topology.scope,
    fetchImpl: async (url) => {
      const station = topology.scope.find(({ stationCode }) => stationCode === new URL(url).searchParams.get("scode"));
      return jsonResponse([providerItem({
        station, line: lineCode(station.lineId), trainno: "101", arrtime: "5:1", dayType: "1", updown: "0", endcode: station.stationCode,
      })]);
    },
  }), /values=arrtime/);
});

function lineCode(lineId) {
  return {
    "line-ab1a041f6266": "1",
    "line-eb7b47920390": "2",
    "line-d74614a04530": "3",
    "line-d812a5bc1e5f": "4",
  }[lineId];
}

function governancePolicy({ sourceId, sourceClassId, licenseHash, license, now }) {
  return {
    schemaVersion: 1,
    artifactKind: "datapack-source-governance-policy",
    policyVersion: "2026-03-01",
    sources: [{
      sourceId,
      sourceClassId,
      retentionClassId: "standard-90d",
      ownerRole: "data-owner",
      stewardRole: "data-steward",
      approvalRole: "data-owner",
      escalationHours: 24,
      alertRoute: "data-owner",
      licenseReview: {
        status: "APPROVED",
        termsHash: licenseHash,
        termsUrl: license.evidenceUrl,
        reviewedProvider: "fixture Busan operator",
        reviewedDatasetUrl: "https://example.test/timetable",
        reviewedAt: new Date(now.valueOf() - 60_000).toISOString(),
        nextReviewAt: new Date(now.valueOf() + 60_000).toISOString(),
        redistributionScopes: ["DERIVED_DATAPACK"],
        approvedByRole: "data-owner",
      },
    }],
    retentionClasses: [{ id: "standard-90d", retentionDays: 90 }],
    reasonCodeEscalations: [{
      responsibleRole: "data-owner",
      alertRoute: "data-owner",
      escalationHours: 24,
      reasonCodes: [
        "SOURCE_LINEAGE_BROKEN", "SOURCE_DIFF_MISSING", "SOURCE_FRESHNESS_POLICY_MISSING",
        "SOURCE_SNAPSHOT_EXPIRED", "RAW_RETENTION_OVERDUE", "LEGAL_HOLD_INVALID",
        "LICENSE_REVIEW_REQUIRED", "REDISTRIBUTION_NOT_APPROVED", "SOURCE_GOVERNANCE_OWNER_MISSING",
      ],
    }],
  };
}

function fixtureOciEnv() {
  return {
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:19000",
    EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-access",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-secret",
  };
}

function receiptFor(prepared, now) {
  const objectKey = `source-raw/busan-transportation-timetable/${prepared.snapshotId.slice(-8)}/${prepared.snapshotSha256}.json`;
  return {
    schemaVersion: 1,
    artifactKind: "static-network-source-raw-object-receipt",
    sourceId: "busan-transportation-timetable",
    snapshotId: prepared.snapshotId,
    capturedAt: prepared.snapshot.capturedAt,
    rawObjectUri: `oci://axvym6vk8g7i/easysubway-datapacks/${objectKey}`,
    rawObjectSha256: prepared.snapshotSha256,
    byteSize: prepared.snapshotBytes.length,
    storedAt: now.toISOString(),
    rawRetentionExpiresAt: prepared.rawRetentionExpiresAt,
    ociNamespace: "axvym6vk8g7i",
    bucket: "easysubway-datapacks",
    objectKey,
    contentType: "application/json",
  };
}

// 계기: source-reverification run 39111228495(#1333)에서 collect 한 번의 timeout이 부산 그룹 3개 recipe를 함께 롤백했다.
const stationTimetableFetch = async (url) => {
  const request = new URL(url);
  const station = topology.scope.find(({ stationCode }) => stationCode === request.searchParams.get("scode"));
  const line = lineCode(station.lineId);
  return response({
    stationName: station.stationName, stationCode: station.stationCode, line,
    items: stationItems({ station, line })
      .map(({ scode: _scode, sname: _sname, line: _line, engname: _engname, ...item }) => item),
  });
};

defineSourceCollectionRetryTests({
  name: "부산 timetable collector",
  httpError: /HTTP 403/,
  delegate: stationTimetableFetch,
  headers: { "content-type": "application/json" },
  run: ({ fetchImpl, sleepImpl }) => collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    now: new Date("2026-07-20T09:00:00.000Z"),
    fetchImpl,
    sleepImpl,
    randomImpl: () => 0,
  }),
});

defineRequestIntervalTests({
  name: "부산 timetable collector",
  delegate: stationTimetableFetch,
  run: ({ fetchImpl, sleepImpl, requestIntervalMs }) => collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    now: new Date("2026-07-20T09:00:00.000Z"),
    fetchImpl,
    sleepImpl,
    randomImpl: () => 0,
    requestIntervalMs,
  }),
});

// CLI 연결 계약(data #1359): main이 운영 요청 간격을 수집 함수에 넘기는지 실제 main 실행으로 고정한다.
defineCliRequestIntervalTests({
  name: "부산 timetable collector",
  delegate: stationTimetableFetch,
  run: async (io) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "busan-timetable-cli-"));
    try {
      const scopeSnapshot = path.join(dir, "scope.json");
      await writeFile(scopeSnapshot, JSON.stringify(topology));
      await main(["--scope-snapshot", scopeSnapshot, "--output", path.join(dir, "out.json")], {
        ...io, env: { DATA_GO_KR_SERVICE_KEY: "fixture-key" }, randomImpl: () => 0,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
});

// 부산교통공사 GW envelope resultCode 분류(공용 isTransientDataGoKrResultCode): 일시 코드(01·02·04·05·23·30·99)는 재시도하고, 그 밖은 즉시 실패한다.
const envelopeResponse = (code) => jsonResponse([], { resultCode: code, resultMsg: "x" });
const collectWithEnvelopes = async (codes) => {
  let calls = 0;
  const collection = collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    concurrency: 1,
    now: new Date("2026-07-20T09:00:00.000Z"),
    sleepImpl: async () => {},
    randomImpl: () => 0,
    fetchImpl: async (url) => {
      calls += 1;
      return calls <= codes.length ? envelopeResponse(codes[calls - 1]) : stationTimetableFetch(url);
    },
  });
  return { collection, calls: () => calls };
};

defineDataGoKrResultCodeRetryTests({
  name: "부산 timetable collector",
  delegate: stationTimetableFetch,
  rejectedResponse: envelopeResponse,
  run: ({ fetchImpl }) => collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    concurrency: 1,
    now: new Date("2026-07-20T09:00:00.000Z"),
    sleepImpl: async () => {},
    randomImpl: () => 0,
    fetchImpl,
  }),
  assertRecovered: (snapshot) => assert.equal(snapshot.requestCount, 114),
  assertFinal: (outcome, resultCode) => assert.rejects(outcome, new RegExp(`provider resultCode ${resultCode}; rawSha256=[a-f0-9]{64}`)),
});

test("부산 timetable collector는 resultCode 30이 3회 이어지면(키 미등록) 소진 뒤 resultCode 30을 담아 실패한다", async () => {
  const { collection, calls } = await collectWithEnvelopes(["30", "30", "30", "30"]);
  await assert.rejects(collection, /Busan timetable provider resultCode 30; rawSha256=[a-f0-9]{64}/);
  assert.equal(calls(), 3);
});

// 하루 호출 예산(Refs AquilaXk/easysubway#3036): 원천 재확인이 이 수집기의 요청을 inventory 원천 id로 센다.
defineTelemetrySourceIdTests({
  name: "부산 timetable collector",
  sourceId: "busan-transportation-timetable",
  run: ({ fetchImpl, sleepImpl }) => collectBusanTimetable({
    serviceKey: "fixture-key",
    stationScopes: topology.scope,
    now: new Date("2026-07-20T09:00:00.000Z"),
    fetchImpl,
    sleepImpl,
    randomImpl: () => 0,
  }),
});

// #1699, #1704: register-busan-timetable의 인메모리 retained-replay 검증은 실제 원천 HTTP 호출이 아니므로 하루 호출 예산 계측에 기록하지 않는다.
test("부산 timetable collector는 retained-replay·replay=true·telemetry=false 인메모리 검증 시 SOURCE_FETCH_TELEMETRY_PATH에 계측 줄을 쓰지 않는다 (#1699, #1704)", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "busan-timetable-replay-telemetry-"));
  const telemetryPath = path.join(dir, "telemetry.jsonl");
  const prevTelemetry = process.env.SOURCE_FETCH_TELEMETRY_PATH;
  t.after(async () => {
    if (prevTelemetry === undefined) delete process.env.SOURCE_FETCH_TELEMETRY_PATH;
    else process.env.SOURCE_FETCH_TELEMETRY_PATH = prevTelemetry;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(telemetryPath, "");
  process.env.SOURCE_FETCH_TELEMETRY_PATH = telemetryPath;

  for (const extra of [{ serviceKey: "retained-replay" }, { serviceKey: "fixture-key", replay: true }, { serviceKey: "fixture-key", telemetry: false }]) {
    const replayed = await collectBusanTimetable({
      stationScopes: topology.scope,
      now: new Date("2026-07-20T09:00:00.000Z"),
      fetchImpl: stationTimetableFetch,
      sleepImpl: async () => {},
      randomImpl: () => 0,
      ...extra,
    });
    assert.equal(replayed.requestCount, 114);
  }
  assert.equal(await readFile(telemetryPath, "utf8"), "");
});
