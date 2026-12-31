import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  buildTemplateCandidateDates,
  extractItxPlanFormation,
  findMajorStopAugmentationNeeds,
  resolveMajorStopFallback,
} from "./korail-itx-major-stop-fallback.mjs";
import {
  ITX_CORRIDOR,
  LINE_ID,
} from "./korail-itx-common.mjs";
import {
  validateSourceSnapshotSets,
  validateStationCatalogCorridorAuthority,
} from "./korail-itx-candidate-validation.mjs";
import {
  buildItxSourceCandidate,
  collectKorailItxCheongchunCompleteness,
  collectKorailItxCheongchunPlan,
} from "../collect-korail-itx-cheongchun-timetable.mjs";
import { completenessFailureReason } from "./korail-itx-collect.mjs";
import { runItxMajorStopIntegrityCheck } from "../check-itx-major-stop-integrity.mjs";
import {
  createProviderResponseRecorder,
  createProviderResponseReplay,
  providerResponseCaptureBytes,
} from "../provider-response-capture.mjs";
import { sha256 } from "../../lib/hash.mjs";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const POLICY_PATH = path.join(ROOT, "tools/datapack/itx-promotion-gate-policy.json");
const STATION = new Map(ITX_CORRIDOR.map((station) => [station.nameKo, station]));

function stationOf(nameKo) {
  const station = STATION.get(nameKo);
  if (!station) throw new Error(`unknown corridor station: ${nameKo}`);
  return station;
}

function clock(seconds) {
  const remainder = seconds % 86_400;
  return [Math.floor(remainder / 3_600), Math.floor((remainder % 3_600) / 60), remainder % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
}

function serviceIso(runDate, seconds) {
  const [year, month, day] = [Number(runDate.slice(0, 4)), Number(runDate.slice(4, 6)), Number(runDate.slice(6, 8))];
  const date = new Date(Date.UTC(year, month - 1, day + Math.floor(seconds / 86_400)));
  return `${date.toISOString().slice(0, 10)}T${clock(seconds)}+09:00`;
}

function serviceText(runDate, seconds) {
  const [year, month, day] = [Number(runDate.slice(0, 4)), Number(runDate.slice(4, 6)), Number(runDate.slice(6, 8))];
  const date = new Date(Date.UTC(year, month - 1, day + Math.floor(seconds / 86_400)));
  return `${date.toISOString().slice(0, 10)} ${clock(seconds)}.0`;
}

function stopOf(nameKo, arrivalSeconds, departureSeconds, runDate) {
  const station = stationOf(nameKo);
  return {
    stationId: station.canonicalStationId,
    nameKo,
    corridorSequence: station.corridorSequence,
    lineId: station.lineId,
    arrivalAt: serviceIso(runDate, arrivalSeconds),
    departureAt: serviceIso(runDate, departureSeconds),
    arrivalSeconds,
    departureSeconds,
  };
}

function sequenceOf({ trainNumber, directionId, stops, dayCd = null }) {
  const origin = stationOf(stops[0].nameKo);
  const destination = stationOf(stops.at(-1).nameKo);
  return {
    ...(dayCd === null ? {} : { dayCd }),
    trainNumber,
    directionId,
    originStationName: origin.nameKo,
    destinationStationName: destination.nameKo,
    terminalVariant: `${origin.nameKo}→${destination.nameKo}`,
    observedOdCount: stops.length * (stops.length - 1) / 2,
    stopCount: stops.length,
    conflictingTimestampCount: 0,
    missingPairCount: 0,
    duplicateOdCount: 0,
    stops: stops.map((stop, index) => ({ ...stop, stopSequence: index + 1 })),
  };
}

function materializedDay({ runDate, dayCd, withMissingStops = true }) {
  const upStops = [
    stopOf("용산", 30_000, 30_000, runDate),
    stopOf("청량리", 31_200, 31_260, runDate),
    stopOf("가평", 33_300, 33_360, runDate),
    stopOf("백양리", 34_200, 34_260, runDate),
    stopOf("춘천", 35_400, 35_400, runDate),
  ];
  if (!withMissingStops) upStops.splice(4, 0, stopOf("남춘천", 34_860, 34_980, runDate));
  const downStops = [
    stopOf("춘천", 50_000, 50_000, runDate),
    stopOf("남춘천", 50_600, 50_700, runDate),
    stopOf("백양리", 51_600, 51_660, runDate),
    stopOf("평내호평", 54_000, 54_060, runDate),
    stopOf("용산", 57_000, 57_000, runDate),
  ];
  if (!withMissingStops) downStops.splice(3, 0, stopOf("가평", 52_740, 52_860, runDate));
  const stationSequences = [
    sequenceOf({ trainNumber: "2007", directionId: "up", stops: upStops }),
    sequenceOf({ trainNumber: "2024", directionId: "down", stops: downStops }),
  ];
  const serviceId = { "8": "weekday-kric", "7": "saturday-kric", "9": "holiday-kric" }[dayCd];
  const transitTrips = stationSequences.map((sequence) => ({
    id: `route-${LINE_ID}-${sequence.directionId}-${sequence.trainNumber}-${dayCd}`,
    routeId: `route-${LINE_ID}-${sequence.directionId}`,
    serviceId,
    tripHeadsign: sequence.destinationStationName,
    directionId: sequence.directionId,
    servicePattern: "EXPRESS",
    trainNo: sequence.trainNumber,
  }));
  const transitStopTimes = stationSequences.flatMap((sequence) => {
    const tripId = `route-${LINE_ID}-${sequence.directionId}-${sequence.trainNumber}-${dayCd}`;
    return sequence.stops.map((stop, index) => ({
      tripId,
      stopSequence: index + 1,
      stationId: stop.stationId,
      lineId: stop.lineId,
      arrivalSeconds: stop.arrivalSeconds,
      departureSeconds: stop.departureSeconds,
    }));
  });
  return { stationSequences, transitTrips, transitStopTimes };
}

function planRowsFor({ runDate, trainNumbers }) {
  const rows = ["2007", "2024"].filter((trainNumber) => trainNumbers.includes(trainNumber)).map((trainNumber) => (
    trainNumber === "2007"
      ? {
        run_ymd: runDate, trn_no: "02007", dptre_stn_cd: stationOf("용산").canonicalStationId, dptre_stn_nm: "용산",
        arvl_stn_cd: stationOf("춘천").canonicalStationId, arvl_stn_nm: "춘천",
        trn_plan_dptre_dt: serviceText(runDate, 30_000), trn_plan_arvl_dt: serviceText(runDate, 35_400),
      }
      : {
        run_ymd: runDate, trn_no: "02024", dptre_stn_cd: stationOf("춘천").canonicalStationId, dptre_stn_nm: "춘천",
        arvl_stn_cd: stationOf("용산").canonicalStationId, arvl_stn_nm: "용산",
        trn_plan_dptre_dt: serviceText(runDate, 50_000), trn_plan_arvl_dt: serviceText(runDate, 57_000),
      }
  ));
  // 전국 계획 응답에 섞이는 다른 노선 열차. ITX 편성 집합에서 빠져야 한다.
  rows.push({
    run_ymd: runDate, trn_no: "02502", dptre_stn_cd: "0001", dptre_stn_nm: "강릉",
    arvl_stn_cd: "0002", arvl_stn_nm: "영주",
    trn_plan_dptre_dt: serviceText(runDate, 30_000), trn_plan_arvl_dt: serviceText(runDate, 40_000),
  });
  return rows;
}

function infoRow(runDate, trainNumber, sequence, stationName, arrivalSeconds, departureSeconds, lastSequence) {
  const station = stationOf(stationName);
  const isFirst = sequence === 1;
  const isLast = sequence === lastSequence;
  const stopCode = isFirst ? "01" : isLast ? "05" : "11";
  const stopName = isFirst ? "시발" : isLast ? "종착" : "여객승하차";
  return {
    run_ymd: runDate,
    trn_no: trainNumber.padStart(5, "0"),
    trn_run_sn: String(sequence),
    stn_cd: station.canonicalStationId,
    stn_nm: stationName,
    mrnt_cd: "14",
    mrnt_nm: "경춘선",
    uppln_dn_se_cd: trainNumber === "2024" ? "U" : "D",
    stop_se_cd: stopCode,
    stop_se_nm: stopName,
    trn_arvl_dt: arrivalSeconds === null ? "-" : serviceText(runDate, arrivalSeconds),
    trn_dptre_dt: departureSeconds === null ? "-" : serviceText(runDate, departureSeconds),
  };
}

function templateRowsForDate(runDate, { includeMissingStopTime = true } = {}) {
  const upStops = [
    ["용산", null, 30_060],
    ["청량리", 31_200, 31_260],
    ["가평", 33_360, 33_420],
    ["백양리", 34_260, 34_320],
    ["남춘천", includeMissingStopTime ? 34_860 : null, includeMissingStopTime ? 34_980 : null],
    ["춘천", 35_460, null],
  ];
  const downStops = [
    ["춘천", null, 50_060],
    ["남춘천", 50_660, 50_760],
    ["백양리", 51_660, 51_720],
    ["가평", 52_800, 52_920],
    ["평내호평", 54_060, 54_120],
    ["용산", 57_060, null],
  ];
  const make = (trainNumber, stops) => stops.map(([nameKo, arrival, departure], index) => (
    infoRow(runDate, trainNumber, index + 1, nameKo, arrival, departure, stops.length)
  ));
  return [...make("2007", upStops), ...make("2024", downStops)];
}

function jsonResponse(rows) {
  return new Response(JSON.stringify({
    response: {
      header: { resultCode: "0", resultMsg: "NORMAL SERVICE." },
      body: { items: { item: rows }, numOfRows: 1000, pageNo: 1, totalCount: rows.length },
    },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function standardFetchMock({
  planRowsByDate = new Map(),
  templateRows = (runDate) => templateRowsForDate(runDate),
  calls = [],
} = {}) {
  return async (input) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname.endsWith("/travelerTrainRunPlan2")) {
      const runDate = url.searchParams.get("cond[run_ymd::GTE]");
      return jsonResponse(planRowsByDate.get(runDate) ?? []);
    }
    if (url.pathname.endsWith("/codes2")) {
      const type = url.searchParams.get("cond[type::EQ]");
      if (type === "mrnt_cd") return jsonResponse([{ code: "14", type: "mrnt_cd", value: "경춘선" }]);
      return jsonResponse([
        { code: "01", type: "stop_se_cd", value: "시발" },
        { code: "05", type: "stop_se_cd", value: "종착" },
        { code: "11", type: "stop_se_cd", value: "여객승하차" },
      ]);
    }
    if (url.pathname.endsWith("/travelerTrainRunInfo2")) {
      const runDate = url.searchParams.get("cond[run_ymd::GTE]");
      return jsonResponse(templateRows(runDate));
    }
    throw new Error(`unexpected provider request: ${url.pathname}`);
  };
}

function trainNumberEvidenceFor({ runDate, dayCd, materialized, withMissingStops = true }) {
  const stationNames = ["용산", "청량리", "가평", "백양리", "남춘천", "춘천", "평내호평"];
  const stations = stationNames.map((nameKo, index) => {
    const station = stationOf(nameKo);
    return {
      providerStationId: `P${String(index + 1).padStart(2, "0")}`,
      providerStationName: nameKo,
      canonicalStationId: station.canonicalStationId,
      nameKo,
      corridorSequence: station.corridorSequence,
      lineId: station.lineId,
    };
  });
  return {
    schemaVersion: 2,
    artifactKind: "tago-itx-cheongchun-roster-evidence",
    serviceId: "ITX_CHEONGCHUN",
    serviceDate: runDate,
    kricServiceDayCode: dayCd,
    expectedOdCount: materialized.stationSequences.length,
    completedOdCount: materialized.stationSequences.length,
    failedOdCount: 0,
    stationSetHash: sha256(JSON.stringify(stations.map(({ canonicalStationId }) => canonicalStationId))),
    odMatrixHash: sha256(JSON.stringify(stations.map(({ providerStationId }) => providerStationId))),
    trainNumbers: materialized.stationSequences.map(({ trainNumber }) => trainNumber),
    itineraries: materialized.stationSequences.map((sequence) => ({
      trainNumber: sequence.trainNumber,
      departureStationId: sequence.stops[0].stationId,
      arrivalStationId: sequence.stops.at(-1).stationId,
      departureAt: sequence.stops[0].departureAt,
      arrivalAt: sequence.stops.at(-1).arrivalAt,
    })),
    stations,
    stationSequences: materialized.stationSequences,
    transitTrips: materialized.transitTrips,
    transitStopTimes: materialized.transitStopTimes,
    reconstructionSummary: {
      trainCount: materialized.stationSequences.length,
      stopCount: materialized.transitStopTimes.length,
      conflictingTimestampCount: 0,
      missingPairCount: 0,
      duplicateOdCount: 0,
    },
    evidenceHash: sha256(JSON.stringify({ runDate, dayCd, withMissingStops })),
    credentialRedacted: true,
  };
}

function syntheticCatalogSnapshot() {
  return {
    canonical: {
      stationLookups: [],
      rosterStations: ITX_CORRIDOR.map(({ canonicalStationId, nameKo, corridorSequence, lineId }) => ({
        canonicalStationId, nameKo, corridorSequence, lineId,
      })),
    },
    identity: {
      artifactKind: "station-catalog-pack",
      manifestVersion: 1,
      catalogPackId: "itx-fallback-test-pack-v1",
      stationSetSha256: "a".repeat(64),
      payloadSha256: "b".repeat(64),
      manifestSha256: "c".repeat(64),
    },
  };
}

test("주요역 가드는 백양리 뒤 남춘천/가평 누락만 보강 대상으로 찾는다", () => {
  const day = materializedDay({ runDate: "20261231", dayCd: "8", withMissingStops: true });
  const needs = findMajorStopAugmentationNeeds(day.stationSequences);
  assert.deepEqual(needs.map(({ trainNumber, directionId, requiredStationId, reasonCode }) => ({
    trainNumber, directionId, requiredStationId, reasonCode,
  })), [
    { trainNumber: "2007", directionId: "up", requiredStationId: stationOf("남춘천").canonicalStationId, reasonCode: "ITX_MAJOR_STOP_MISSING_NAMCHUNCHEON_AFTER_BAEKYANGRI" },
    { trainNumber: "2024", directionId: "down", requiredStationId: stationOf("가평").canonicalStationId, reasonCode: "ITX_MAJOR_STOP_MISSING_GAPYEONG_AFTER_BAEKYANGRI" },
  ]);
  const clean = materializedDay({ runDate: "20261231", dayCd: "8", withMissingStops: false });
  assert.deepEqual(findMajorStopAugmentationNeeds(clean.stationSequences), []);
});

test("템플릿 후보 날짜는 같은 요일 과거일을 먼저 본다", () => {
  assert.deepEqual(buildTemplateCandidateDates("20270101").slice(0, 3), ["20261225", "20261218", "20261211"]);
  assert.equal(buildTemplateCandidateDates("20270101")[4], "20261231");
});

test("Plan2 편성 집합은 ITX 축 양 끝 역 사이 열차만 센다", () => {
  const formation = extractItxPlanFormation({
    runDate: "20261231",
    plans: planRowsFor({ runDate: "20261231", trainNumbers: ["2007", "2024"] }),
  });
  assert.deepEqual(formation, ["2007", "2024"]);
});

test("공휴일 편성 차이(성탄 52편 vs 신정 36편)를 Plan2 편성 집합으로 걸러 대표 과거일을 고른다", async () => {
  const runDate = "20270101";
  const materialized = materializedDay({ runDate, dayCd: "9", withMissingStops: true });
  const planRows = Array.from({ length: 36 }, (_, index) => ({
    run_ymd: runDate,
    trn_no: String(2001 + index).padStart(5, "0"),
    dptre_stn_nm: "용산",
    arvl_stn_nm: "춘천",
    trn_plan_dptre_dt: serviceText(runDate, 30_000 + index * 60),
    trn_plan_arvl_dt: serviceText(runDate, 35_400 + index * 60),
  }));
  const requestedTemplateDates = [];
  const fetchImpl = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith("/travelerTrainRunPlan2")) return jsonResponse(planRows);
    if (url.pathname.endsWith("/codes2")) {
      const type = url.searchParams.get("cond[type::EQ]");
      if (type === "mrnt_cd") return jsonResponse([{ code: "14", type: "mrnt_cd", value: "경춘선" }]);
      return jsonResponse([
        { code: "01", type: "stop_se_cd", value: "시발" },
        { code: "05", type: "stop_se_cd", value: "종착" },
        { code: "11", type: "stop_se_cd", value: "여객승하차" },
      ]);
    }
    if (url.pathname.endsWith("/travelerTrainRunInfo2")) {
      const templateRunDate = url.searchParams.get("cond[run_ymd::GTE]");
      requestedTemplateDates.push(templateRunDate);
      if (templateRunDate === "20261225") {
        // 성탄(금요일 공휴일)은 토일형 52편 편성이다.
        const rows = Array.from({ length: 52 }, (_, index) => infoRow(
          templateRunDate, String(2051 + index), 1, "용산", null, 30_000, 1,
        ));
        return jsonResponse(rows);
      }
      const rows = Array.from({ length: 36 }, (_, index) => {
        const trainNumber = String(2001 + index);
        if (trainNumber === "2007" || trainNumber === "2024") {
          return templateRowsForDate(templateRunDate).filter((row) => Number(row.trn_no) === Number(trainNumber));
        }
        return [infoRow(templateRunDate, trainNumber, 1, "용산", null, 30_000, 1)];
      }).flat();
      return jsonResponse(rows);
    }
    throw new Error(`unexpected ${url.pathname}`);
  };
  const result = await resolveMajorStopFallback({
    key: "fixture-key",
    fetchImpl,
    runDate,
    kricServiceDayCode: "9",
    stationSequences: materialized.stationSequences,
    transitTrips: materialized.transitTrips,
    transitStopTimes: materialized.transitStopTimes,
    planRows,
  });
  assert.deepEqual(requestedTemplateDates, ["20261225", "20261218"]);
  assert.equal(result.stopAugmentation.templateRunDate, "20261218");
  assert.equal(result.stopAugmentation.formationReconciliation.templateTrainCount, 36);
  assert.equal(result.stopAugmentation.formationReconciliation.planTrainCount, 36);
  assert.equal(result.stopAugmentation.templateFetches.length, 2);
  assert.equal(findMajorStopAugmentationNeeds(result.stationSequences).length, 0);
});

test("누락이 없으면 코레일 보강 요청을 하지 않는다", async () => {
  const runDate = "20261231";
  const calls = [];
  const day = materializedDay({ runDate, dayCd: "8", withMissingStops: false });
  const result = await collectKorailItxCheongchunPlan({
    serviceKey: "fixture-key",
    runDate,
    kricServiceDayCode: "8",
    stationCatalogPackPath: "unused",
    stationCatalogSnapshot: {},
    trainNumberEvidence: trainNumberEvidenceFor({ runDate, dayCd: "8", materialized: day, withMissingStops: false }),
    fetchImpl: standardFetchMock({
      planRowsByDate: new Map([[runDate, planRowsFor({ runDate, trainNumbers: ["2007", "2024"] })]]),
      calls,
    }),
    now: new Date("2026-12-30T00:00:00.000Z"),
  });
  assert.equal(result.stopAugmentation, undefined);
  assert.deepEqual(calls, ["/B551457/run/v2/travelerTrainRunPlan2"]);
});

test("주요역 누락이 있으면 과거 템플릿으로 그 정차만 보강하고 출처를 남긴다", async () => {
  const runDate = "20261231";
  const calls = [];
  const day = materializedDay({ runDate, dayCd: "8", withMissingStops: true });
  const result = await collectKorailItxCheongchunPlan({
    serviceKey: "fixture-key",
    runDate,
    kricServiceDayCode: "8",
    stationCatalogPackPath: "unused",
    stationCatalogSnapshot: {},
    trainNumberEvidence: trainNumberEvidenceFor({ runDate, dayCd: "8", materialized: day, withMissingStops: true }),
    fetchImpl: standardFetchMock({
      planRowsByDate: new Map([[runDate, planRowsFor({ runDate, trainNumbers: ["2007", "2024"] })]]),
      calls,
    }),
    now: new Date("2026-12-30T00:00:00.000Z"),
  });
  assert.equal(result.stopAugmentation.templateRunDate, "20261224");
  assert.equal(result.stopAugmentation.provenance, "KORAIL_TRAIN_RUN_INFO2_TEMPLATE_REDATED");
  assert.equal(result.stopAugmentation.stopCount, 2);
  const up = result.stationSequences.find(({ trainNumber }) => trainNumber === "2007");
  const down = result.stationSequences.find(({ trainNumber }) => trainNumber === "2024");
  assert.deepEqual(up.stops.map(({ nameKo }) => nameKo), ["용산", "청량리", "가평", "백양리", "남춘천", "춘천"]);
  assert.deepEqual(down.stops.map(({ nameKo }) => nameKo), ["춘천", "남춘천", "백양리", "가평", "평내호평", "용산"]);
  const insertedUp = up.stops.find(({ nameKo }) => nameKo === "남춘천");
  assert.equal(insertedUp.arrivalAt, "2026-12-31T09:40:00+09:00");
  assert.equal(insertedUp.departureAt, "2026-12-31T09:42:00+09:00");
  assert.ok(up.stops.every((stop, index) => stop.stopSequence === index + 1));
  assert.equal(up.observedOdCount, 15);
  const downStops = result.transitStopTimes.filter(({ tripId }) => tripId.endsWith("-2024-8"));
  assert.deepEqual(downStops.map(({ stopSequence, stationId }) => [stopSequence, stationId]), down.stops.map(({ stationId }, index) => [index + 1, stationId]));
  assert.deepEqual(calls, [
    "/B551457/run/v2/travelerTrainRunPlan2",
    "/B551457/run/v2/codes2",
    "/B551457/run/v2/codes2",
    "/B551457/run/v2/travelerTrainRunInfo2",
  ]);
  assert.deepEqual(result.operations.map(({ operation }) => operation), [
    "travelerTrainRunPlan2", "codes2", "codes2", "travelerTrainRunInfo2",
  ]);
});

test("템플릿 편성 불일치·필수역 시각 누락은 추정하지 않고 fail-closed로 끝난다", async () => {
  const runDate = "20261231";
  const day = materializedDay({ runDate, dayCd: "8", withMissingStops: true });
  const planRows = planRowsFor({ runDate, trainNumbers: ["2007", "2024"] });
  await assert.rejects(resolveMajorStopFallback({
    key: "fixture-key",
    fetchImpl: standardFetchMock({
      planRowsByDate: new Map([[runDate, planRows]]),
      templateRows: (templateDate) => templateRowsForDate(templateDate, { includeMissingStopTime: false }),
    }),
    runDate,
    kricServiceDayCode: "8",
    stationSequences: day.stationSequences,
    transitTrips: day.transitTrips,
    transitStopTimes: day.transitStopTimes,
    planRows,
  }), /ITX_MAJOR_STOP_FALLBACK_TEMPLATE_UNRESOLVED/u);
  assert.equal(
    completenessFailureReason(new Error("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_UNRESOLVED: TIMESTAMP_MISSING")),
    "ITX_MAJOR_STOP_FALLBACK_TEMPLATE_UNRESOLVED",
  );
  await assert.rejects(collectKorailItxCheongchunPlan({
    serviceKey: "fixture-key",
    runDate,
    kricServiceDayCode: "8",
    stationCatalogPackPath: "unused",
    stationCatalogSnapshot: {},
    trainNumberEvidence: trainNumberEvidenceFor({ runDate, dayCd: "8", materialized: day, withMissingStops: true }),
    fetchImpl: standardFetchMock({
      planRowsByDate: new Map([[runDate, planRows]]),
      templateRows: (templateDate) => templateRowsForDate(templateDate, { includeMissingStopTime: false }),
    }),
    now: new Date("2026-12-30T00:00:00.000Z"),
  }), /ITX_MAJOR_STOP_FALLBACK_TEMPLATE_UNRESOLVED/u);
});

test("보강 요청을 포함한 수집은 보관 capture 오프라인 replay와 같은 결과를 만든다", async () => {
  const serviceDates = { "8": "20261231", "7": "20270102", "9": "20270103" };
  const now = new Date("2026-12-30T00:00:00.000Z");
  const catalogSnapshot = syntheticCatalogSnapshot();
  const planRowsByDate = new Map(Object.entries(serviceDates).map(([, runDate]) => [
    runDate,
    planRowsFor({ runDate, trainNumbers: ["2007", "2024"] }),
  ]));
  const collectRosterImpl = async ({ serviceDate, kricServiceDayCode }) => {
    const materialized = materializedDay({ runDate: serviceDate, dayCd: kricServiceDayCode, withMissingStops: true });
    return trainNumberEvidenceFor({ runDate: serviceDate, dayCd: kricServiceDayCode, materialized, withMissingStops: true });
  };
  const baseFetch = standardFetchMock({ planRowsByDate });
  const recorder = createProviderResponseRecorder({
    fetchImpl: baseFetch,
    observedAt: now.toISOString(),
    selectedServiceDates: serviceDates,
  });
  const live = await collectKorailItxCheongchunCompleteness({
    serviceKey: "fixture-key",
    serviceDates,
    stationCatalogPackPath: "unused",
    fetchImpl: recorder.fetchImpl,
    now,
    replay: false,
    previousAdmittedArtifact: null,
    stationCatalogSnapshot: catalogSnapshot,
    collectRosterImpl,
  });
  const replay = createProviderResponseReplay({
    captureBytes: providerResponseCaptureBytes(recorder.captureArtifact()),
  });
  const replayed = await collectKorailItxCheongchunCompleteness({
    serviceKey: "fixture-key",
    serviceDates,
    stationCatalogPackPath: "unused",
    fetchImpl: replay.fetchImpl,
    now,
    replay: true,
    previousAdmittedArtifact: null,
    stationCatalogSnapshot: catalogSnapshot,
    collectRosterImpl,
    collectTimetableImpl: collectKorailItxCheongchunPlan,
  });
  replay.assertExhausted();
  assert.deepEqual(
    replayed.serviceDays.map(({ timetable }) => timetable.evidenceHash),
    live.serviceDays.map(({ timetable }) => timetable.evidenceHash),
  );
  assert.equal(replayed.validationMode, "REPLAY");
  assert.equal(replayed.validationStatus, "SUPPORTED");
});

test("보강 후 수집 결과·후보가 유효하고 주요역 무결성 검사가 PASS한다", async () => {
  const serviceDates = { "8": "20261231", "7": "20270102", "9": "20270103" };
  const now = new Date("2026-12-30T00:00:00.000Z");
  const catalogSnapshot = syntheticCatalogSnapshot();
  const planRowsByDate = new Map(Object.entries(serviceDates).map(([, runDate]) => [
    runDate,
    planRowsFor({ runDate, trainNumbers: ["2007", "2024"] }),
  ]));
  const fetchImpl = standardFetchMock({ planRowsByDate });
  const completeness = await collectKorailItxCheongchunCompleteness({
    serviceKey: "fixture-key",
    serviceDates,
    stationCatalogPackPath: "unused",
    fetchImpl,
    now,
    replay: false,
    previousAdmittedArtifact: null,
    stationCatalogSnapshot: catalogSnapshot,
    collectRosterImpl: async ({ serviceDate, kricServiceDayCode }) => {
      const materialized = materializedDay({ runDate: serviceDate, dayCd: kricServiceDayCode, withMissingStops: true });
      return trainNumberEvidenceFor({ runDate: serviceDate, dayCd: kricServiceDayCode, materialized, withMissingStops: true });
    },
  });
  assert.equal(completeness.validationStatus, "SUPPORTED");
  assert.ok(completeness.serviceDays.every(({ status }) => status === "SUPPORTED"));
  assert.deepEqual(completeness.serviceDays.map(({ timetable }) => timetable.stopAugmentation.templateRunDate), [
    "20261224", "20261226", "20261227",
  ]);
  const candidate = await buildItxSourceCandidate({
    completeness,
    stationCatalogPackPath: "unused",
    now,
    repositoryRoot: ROOT,
  });
  assert.equal(candidate.stopAugmentation.length, 3);
  assert.doesNotThrow(() => validateStationCatalogCorridorAuthority(candidate, catalogSnapshot));
  assert.doesNotThrow(() => validateSourceSnapshotSets(candidate));
  const dir = await mkdtemp(path.join(os.tmpdir(), "itx-fallback-integrity-"));
  try {
    const candidatePath = path.join(dir, "candidate.json");
    await writeFile(candidatePath, `${JSON.stringify(candidate, null, 2)}\n`);
    const evidence = await runItxMajorStopIntegrityCheck({
      artifactPath: candidatePath,
      policyPath: POLICY_PATH,
      now: new Date("2026-12-30T00:00:00.000Z"),
    });
    assert.equal(evidence.status, "PASS");
    assert.deepEqual(evidence.checks.map(({ dayCd, status }) => [dayCd, status]), [
      ["8", "PASS"], ["7", "PASS"], ["9", "PASS"],
    ]);
    // 보강 출처 변조는 거부된다.
    const tampered = structuredClone(candidate);
    tampered.stopAugmentation[0].stops[0].arrivalSeconds += 60;
    assert.throws(
      () => validateStationCatalogCorridorAuthority(tampered, catalogSnapshot),
      /ITX_MAJOR_STOP_FALLBACK_PROVENANCE_INVALID/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
