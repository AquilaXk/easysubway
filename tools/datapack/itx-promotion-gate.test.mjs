import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  ITX_MAJOR_STOP_GUARD_CHECK_ID,
  ITX_MAJOR_STOP_GUARD_REASON_CODES,
  ITX_PROMOTION_GATE_POLICY_ID,
  evaluateItxMajorStopGuard,
  evaluateItxPromotionGate,
  evaluateItxPromotionMetrics,
  parseItxPromotionGatePolicy,
  runItxPromotionGateCli,
} from "./itx-promotion-gate.mjs";
import { ITX_CORRIDOR } from "./lib/korail-itx-common.mjs";
import {
  ITX_PROMOTION_MODE_OWNER_APPROVED,
  hasCurrentItxPromotionIdentity,
} from "./lib/itx-promotion-authority.mjs";
import { createProviderResponseRecorder, providerResponseCaptureBytes } from "./provider-response-capture.mjs";
import { sha256 } from "../lib/hash.mjs";

const POLICY = parseItxPromotionGatePolicy(JSON.parse(await readFile(new URL("./itx-promotion-gate-policy.json", import.meta.url), "utf8")));
const SOURCES = new URL("./sources/", import.meta.url);

// ---------------------------------------------------------------------------
// 합성 snapshot: 평일(8) 40편 x 7정차 = 280 tuple, 토(7)·일(9) 52편 x 7정차 = 364 tuple. 역은 18개다.
// ---------------------------------------------------------------------------
const STATIONS = Array.from({ length: 18 }, (_, index) => `station-${String(index).padStart(2, "0")}`);
const PATTERN = [0, 3, 6, 9, 12, 15, 17];
const TRAIN_COUNTS = { "8": 40, "7": 52, "9": 52 };

function daySets(dayCd, { trains = TRAIN_COUNTS[dayCd], stations = STATIONS } = {}) {
  const stationSet = [...stations];
  const provider = stationSet.map((id) => `NAT-${id}`);
  const odSet = provider.flatMap((from) => provider.filter((to) => to !== from).map((to) => [dayCd, from, to]));
  const trainSet = Array.from({ length: trains }, (_, index) => String(2001 + index));
  const stopSequenceSet = trainSet.map((train) => [dayCd, train, "up", PATTERN.map((index) => stationSet[index] ?? stationSet.at(-1))]);
  const timetableTupleSet = trainSet.flatMap((train, trainIndex) => PATTERN.map((_, stopIndex) => {
    const base = 20_000 + trainIndex * 600 + stopIndex * 300;
    return [dayCd, train, stationSet[PATTERN[stopIndex]] ?? stationSet.at(-1), base, base + 60];
  }));
  return { stationSet, odSet, trainSet, stopSequenceSet, timetableTupleSet };
}

function snapshot(name, { observedAt = "2026-10-04T15:15:19.524Z", freshUntil = "2026-10-12T00:00:00+09:00", mutate = () => {} } = {}) {
  const sets = Object.fromEntries(["8", "7", "9"].map((dayCd) => [dayCd, daySets(dayCd)]));
  const days = { sets };
  mutate(days);
  const selectedServiceDates = { "8": "20261006", "7": "20261010", "9": "20261011" };
  return {
    schemaVersion: 1,
    artifactKind: "itx-cheongchun-source-timetable",
    artifactId: `itx-cheongchun-source-timetable-${name}`,
    observedAt,
    freshUntil,
    selectedServiceDates,
    validationStatus: "SUPPORTED",
    normalizedSnapshotSets: ["8", "7", "9"].map((dayCd) => ({ dayCd, sets: days.sets[dayCd] })),
    stationRosters: ["8", "7", "9"].map((dayCd) => ({
      dayCd,
      stations: days.sets[dayCd].stationSet.map((id) => ({ canonicalStationId: id, providerStationId: `NAT-${id}` })),
    })),
    sourceLineage: ["8", "7", "9"].map((dayCd) => ({ dayCd, rosterEvidenceHash: sha256(`roster-${name}-${dayCd}`), timetableEvidenceHash: sha256(`timetable-${name}-${dayCd}`) })),
    completenessEvidenceSha256: sha256(`completeness-${name}`),
    warnings: [],
  };
}

function completenessFor(candidate, overrides = {}) {
  return {
    artifactKind: "korail-itx-cheongchun-completeness-evidence",
    validationMode: "ADMISSION",
    validationStatus: "SUPPORTED",
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
    sourceTimetableArtifact: { artifactId: candidate.artifactId },
    serviceDays: candidate.sourceLineage.map(({ dayCd, rosterEvidenceHash, timetableEvidenceHash }) => ({
      dayCd,
      status: "SUPPORTED",
      expectedOdCount: 306,
      completedOdCount: 306,
      failedOdCount: 0,
      roster: { evidenceHash: rosterEvidenceHash },
      timetable: { evidenceHash: timetableEvidenceHash },
    })),
    ...overrides,
  };
}

function captureFor(candidate, { records } = {}) {
  return {
    artifactKind: "provider-response-capture",
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
    requestCount: 3,
    contentSha256: sha256(`capture-${candidate.artifactId}`),
    records: records ?? [0, 1, 2].map((index) => ({ index, outcome: { kind: "RESPONSE", response: { status: 200 } } })),
  };
}

function replayFor(candidate, overrides = {}) {
  return {
    artifactKind: "korail-itx-cheongchun-completeness-evidence",
    validationMode: "REPLAY",
    validationStatus: "SUPPORTED",
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
    evidenceHash: sha256(`replay-${candidate.artifactId}`),
    serviceDays: completenessFor(candidate).serviceDays,
    ...overrides,
  };
}

function gateInput(candidateOverrides = {}, previousOverrides = {}) {
  const previous = snapshot("previous", { observedAt: "2026-09-30T16:38:54.026Z", freshUntil: "2026-10-11T00:00:00+09:00", ...previousOverrides });
  const candidate = snapshot("candidate", candidateOverrides);
  return {
    policy: POLICY,
    candidate,
    candidateSha256: sha256("candidate-bytes"),
    completeness: completenessFor(candidate),
    completenessSha256: candidate.completenessEvidenceSha256,
    previous,
    previousSha256: sha256("previous-bytes"),
    capture: captureFor(candidate),
    captureSha256: sha256("capture-bytes"),
    replay: replayFor(candidate),
  };
}

// 한도 산식(천분율을 내림해 열차·tuple 수로 바꾸고 초과만 차단)을 한도가 0이 아닌 정책으로 따로 검증한다. 실제 정책 한도는 0이다.
const WIDE = parseItxPromotionGatePolicy({
  ...structuredClone(POLICY),
  limits: {
    ...POLICY.limits,
    tripCountDeltaPermille: 50,
    tripMembershipDeltaPermille: 50,
    stopPatternChangedTripsPermille: 50,
    timetableTupleRemovedPermille: 50,
    timetableTupleAddedPermille: 50,
  },
});
function wideMetrics(candidateMutate) {
  return evaluateItxPromotionMetrics({ policy: WIDE, candidate: snapshot("candidate", { mutate: candidateMutate }), previous: snapshot("previous") });
}

function metricsOnly(candidateMutate) {
  const previous = snapshot("previous");
  const candidate = snapshot("candidate", { mutate: candidateMutate });
  return evaluateItxPromotionMetrics({ policy: POLICY, candidate, previous });
}

const blockedIds = (checks) => checks.filter(({ status }) => status === "BLOCK").map(({ id, dayCd }) => `${id}:${dayCd ?? "-"}`).sort();

function retimeTuples(sets, dayCd, count, delta, { skipEnds = true } = {}) {
  // 각 열차의 가운데 정차 tuple만 시각을 옮겨 첫차·막차 시각을 건드리지 않는다.
  let moved = 0;
  sets[dayCd].timetableTupleSet = sets[dayCd].timetableTupleSet.map((tuple, index) => {
    const inMiddle = !skipEnds || (index % PATTERN.length !== 0 && index % PATTERN.length !== PATTERN.length - 1);
    if (moved < count && inMiddle) {
      moved += 1;
      return [tuple[0], tuple[1], tuple[2], tuple[3] + delta, tuple[4] + delta];
    }
    return tuple;
  });
  assert.equal(moved, count);
}

// ---------------------------------------------------------------------------
// 정책 파일
// ---------------------------------------------------------------------------
test("게이트 정책은 닫힌 형식이고 기존 이상 판정 정책 이름에 결속된다", () => {
  assert.equal(POLICY.policyId, ITX_PROMOTION_GATE_POLICY_ID);
  assert.equal(POLICY.anomalyPolicyVersion, "itx-snapshot-anomaly-v1");
  assert.deepEqual(POLICY.dayCds, ["8", "7", "9"]);
  for (const mutate of [
    (value) => { value.limits.extra = 1; },
    (value) => { delete value.limits.stationSetDelta; },
    (value) => { value.limits.tripCountDeltaPermille = -1; },
    (value) => { value.limits.tripCountDeltaPermille = 50.5; },
    (value) => { value.limits.firstDepartureShiftSeconds = "300"; },
    (value) => { value.policyId = "itx-promotion-gate-v2"; },
    (value) => { value.anomalyPolicyVersion = "itx-snapshot-anomaly-v2"; },
    (value) => { value.dayCds = ["8", "7"]; },
    (value) => { value.extra = true; },
  ]) {
    const copy = structuredClone(POLICY);
    mutate(copy);
    assert.throws(() => parseItxPromotionGatePolicy(copy), /ITX_PROMOTION_GATE_POLICY_INVALID/u);
  }
});

// ---------------------------------------------------------------------------
// 지표별 반증 가능성: 한도 값은 통과, 한도+1은 차단
// ---------------------------------------------------------------------------
test("동일한 snapshot은 모든 지표를 통과한다", () => {
  const checks = metricsOnly(() => {});
  assert.deepEqual(blockedIds(checks), []);
  assert.ok(checks.length >= 3 * 9);
});

test("역 집합이 하나라도 달라지면 역·OD 커버리지가 차단된다", () => {
  const checks = metricsOnly(({ sets }) => {
    sets["8"] = daySets("8", { stations: STATIONS.slice(0, 17) });
  });
  const blocked = blockedIds(checks);
  assert.ok(blocked.includes("STATION_COVERAGE:8"));
  assert.ok(blocked.includes("OD_COVERAGE:8"));
  assert.ok(!blocked.some((id) => id.endsWith(":7") || id.endsWith(":9")));
});

test("역 canonical-provider 매핑이 바뀌면 역 집합이 같아도 차단된다", () => {
  const previous = snapshot("previous");
  const candidate = snapshot("candidate");
  candidate.stationRosters[0].stations[0].providerStationId = "NAT-OTHER";
  const blocked = blockedIds(evaluateItxPromotionMetrics({ policy: POLICY, candidate, previous }));
  assert.ok(blocked.includes("STATION_COVERAGE:8"));
});

test("[5% 한도 정책] 편수 변화는 한도(평일 40편 -> 2편)까지 통과하고 한도+1에서 차단된다", () => {
  const limit = Math.floor((40 * WIDE.limits.tripCountDeltaPermille) / 1000);
  assert.equal(limit, 2);
  for (const direction of ["drop", "add"]) {
    const change = (count) => ({ sets }) => {
      sets["8"] = daySets("8", { trains: direction === "drop" ? 40 - count : 40 + count });
    };
    assert.deepEqual(blockedIds(wideMetrics(change(limit))).filter((id) => id.startsWith("TRIP_COUNT")), [], direction);
    assert.deepEqual(blockedIds(wideMetrics(change(limit + 1))).filter((id) => id.startsWith("TRIP_COUNT")), ["TRIP_COUNT:8"], direction);
  }
});

test("[5% 한도 정책] 열차 구성이 바뀌면 편수가 같아도 TRIP_MEMBERSHIP이 한도+1에서 차단된다", () => {
  const limit = Math.floor((40 * WIDE.limits.tripMembershipDeltaPermille) / 1000);
  const swap = (count) => ({ sets }) => {
    const trains = sets["8"].trainSet;
    sets["8"].trainSet = trains.map((train, index) => (index < count ? `9${train}` : train));
  };
  assert.deepEqual(blockedIds(wideMetrics(swap(limit))).filter((id) => id.startsWith("TRIP_MEMBERSHIP")), []);
  assert.deepEqual(blockedIds(wideMetrics(swap(limit + 1))).filter((id) => id.startsWith("TRIP_MEMBERSHIP")), ["TRIP_MEMBERSHIP:8"]);
});

test("[5% 한도 정책] 정차 순서가 바뀐 열차 수는 한도(52편 -> 2편)까지 통과하고 한도+1에서 차단된다", () => {
  const limit = Math.floor((52 * WIDE.limits.stopPatternChangedTripsPermille) / 1000);
  assert.equal(limit, 2);
  const changePattern = (count) => ({ sets }) => {
    sets["7"].stopSequenceSet = sets["7"].stopSequenceSet.map((entry, index) => (
      index < count ? [entry[0], entry[1], entry[2], entry[3].slice(0, -2).concat(entry[3].at(-1))] : entry
    ));
  };
  assert.deepEqual(blockedIds(wideMetrics(changePattern(limit))).filter((id) => id.startsWith("STOP_PATTERN")), []);
  assert.deepEqual(blockedIds(wideMetrics(changePattern(limit + 1))).filter((id) => id.startsWith("STOP_PATTERN")), ["STOP_PATTERN:7"]);
});

test("[5% 한도 정책] 시각 tuple 이동은 한도(평일 280개 -> 14개)까지 통과하고 한도+1에서 제거·추가가 함께 차단된다", () => {
  const limit = Math.floor((280 * WIDE.limits.timetableTupleRemovedPermille) / 1000);
  assert.equal(limit, 14);
  const retime = (count) => ({ sets }) => retimeTuples(sets, "8", count, 120);
  assert.deepEqual(blockedIds(wideMetrics(retime(limit))).filter((id) => id.startsWith("TUPLE_")), []);
  assert.deepEqual(blockedIds(wideMetrics(retime(limit + 1))).filter((id) => id.startsWith("TUPLE_")), ["TUPLE_ADDED:8", "TUPLE_REMOVED:8"]);
});

test("[5% 한도 정책] tuple 제거만 일어나도(정차 소실) 제거 한도에서 차단되고 추가 지표는 통과한다", () => {
  const limit = Math.floor((364 * WIDE.limits.timetableTupleRemovedPermille) / 1000);
  assert.equal(limit, 18);
  const dropStops = (count) => ({ sets }) => { sets["9"].timetableTupleSet = sets["9"].timetableTupleSet.filter((_, index) => !(index % PATTERN.length === 3 && index / PATTERN.length < count)); };
  assert.deepEqual(blockedIds(wideMetrics(dropStops(limit))).filter((id) => id.startsWith("TUPLE_")), []);
  assert.deepEqual(blockedIds(wideMetrics(dropStops(limit + 1))).filter((id) => id.startsWith("TUPLE_")), ["TUPLE_REMOVED:9"]);
});

test("편수·열차 구성·정차 순서·시각 tuple 한도는 0이다: 이력상 안정 구간이 모두 0이라 한 편·한 tuple 변화도 멈춘다 (F2)", () => {
  for (const key of ["tripCountDeltaPermille", "tripMembershipDeltaPermille", "stopPatternChangedTripsPermille", "timetableTupleRemovedPermille", "timetableTupleAddedPermille"]) {
    assert.equal(POLICY.limits[key], 0, key);
  }
  for (const direction of ["drop", "add"]) {
    const oneTrip = ({ sets }) => { sets["8"] = daySets("8", { trains: direction === "drop" ? 39 : 41 }); };
    assert.ok(blockedIds(metricsOnly(oneTrip)).includes("TRIP_COUNT:8"), direction);
  }
  const swapOne = ({ sets }) => { sets["8"].trainSet = sets["8"].trainSet.map((train, index) => (index === 0 ? `9${train}` : train)); };
  assert.ok(blockedIds(metricsOnly(swapOne)).includes("TRIP_MEMBERSHIP:8"));
  const patternOne = ({ sets }) => { sets["7"].stopSequenceSet = sets["7"].stopSequenceSet.map((entry, index) => (index === 0 ? [entry[0], entry[1], entry[2], entry[3].slice(0, -2).concat(entry[3].at(-1))] : entry)); };
  assert.ok(blockedIds(metricsOnly(patternOne)).includes("STOP_PATTERN:7"));
  const retimeOne = ({ sets }) => retimeTuples(sets, "8", 1, 60);
  assert.deepEqual(blockedIds(metricsOnly(retimeOne)).filter((id) => id.startsWith("TUPLE_")), ["TUPLE_ADDED:8", "TUPLE_REMOVED:8"]);
  const dropOne = ({ sets }) => { sets["9"].timetableTupleSet = sets["9"].timetableTupleSet.filter((_, index) => index !== 3); };
  assert.deepEqual(blockedIds(metricsOnly(dropOne)).filter((id) => id.startsWith("TUPLE_")), ["TUPLE_REMOVED:9"]);
  assert.deepEqual(blockedIds(metricsOnly(() => {})), []);
});

// F2: 직전 승인본 대비만 보면 매번 조금씩 어긋나는 누적 drift를 놓친다. 마지막 owner 기준선 대비도 같은 한도로 비교한다.
function driftChain({ previousShift, candidateShift }) {
  const shiftLast = (seconds) => ({ sets }) => {
    const lastTrain = sets["9"].trainSet.at(-1);
    sets["9"].timetableTupleSet = sets["9"].timetableTupleSet.map((tuple) => (
      tuple[1] === lastTrain ? [tuple[0], tuple[1], tuple[2], tuple[3] + seconds, tuple[4] + seconds] : tuple
    ));
  };
  return {
    baseline: snapshot("baseline", { observedAt: "2026-09-20T16:00:00.000Z", freshUntil: "2026-09-27T00:00:00+09:00" }),
    previous: snapshot("previous", { observedAt: "2026-09-30T16:38:54.026Z", freshUntil: "2026-10-11T00:00:00+09:00", mutate: shiftLast(previousShift) }),
    candidate: shiftLast(candidateShift),
  };
}

test("누적 drift: 직전 대비는 한도 안이어도 owner 기준선 대비가 한도를 넘으면 BASELINE_* check가 차단한다 (F2)", () => {
  const chain = driftChain({ previousShift: 240, candidateShift: 480 });
  const input = { ...gateInput({ mutate: chain.candidate }), previous: chain.previous, baseline: chain.baseline, baselineSha256: sha256("baseline-bytes") };
  const receipt = evaluateItxPromotionGate(input);
  assert.equal(receipt.status, "BLOCK");
  assert.deepEqual(receipt.blockedCheckIds.filter((id) => id.startsWith("BASELINE_")).sort(), ["BASELINE_LAST_DEPARTURE_SHIFT:9", "BASELINE_TUPLE_ADDED:9", "BASELINE_TUPLE_REMOVED:9"].sort());
  // 직전 대비 check만 보면 마지막 이동은 240초라 통과한다. 기준선 check가 없으면 놓친다.
  assert.ok(!receipt.blockedCheckIds.includes("LAST_DEPARTURE_SHIFT:9"));
  assert.deepEqual(receipt.baseline, { artifactId: chain.baseline.artifactId, sha256: sha256("baseline-bytes") });
});

test("누적 drift: 기준선 대비도 한도 안이면 통과하고, 기준선이 직전 원천이면 추가 check를 만들지 않는다 (F2)", () => {
  const same = evaluateItxPromotionGate({ ...gateInput(), baseline: snapshot("previous"), baselineSha256: sha256("previous-bytes") });
  assert.equal(same.status, "PASS");
  assert.equal(same.checks.some(({ id }) => id.startsWith("BASELINE_")), false);
  assert.deepEqual(same.baseline, { artifactId: "itx-cheongchun-source-timetable-previous", sha256: sha256("previous-bytes") });
  const withinChain = driftChain({ previousShift: 0, candidateShift: 0 });
  const passed = evaluateItxPromotionGate({ ...gateInput({ mutate: withinChain.candidate }), previous: withinChain.previous, baseline: withinChain.baseline, baselineSha256: sha256("baseline-bytes") });
  assert.equal(passed.status, "PASS");
  assert.ok(passed.checks.some(({ id }) => id === "BASELINE_TRIP_COUNT"));
});

test("첫차 시각 이동은 한도 0(이력 최대 0초)에서 0초는 통과하고 1초부터 차단된다", () => {
  assert.equal(POLICY.limits.firstDepartureShiftSeconds, 0);
  const shiftFirst = (seconds) => ({ sets }) => {
    const [first, ...rest] = sets["8"].timetableTupleSet;
    sets["8"].timetableTupleSet = [[first[0], first[1], first[2], first[3] - seconds, first[4] - seconds], ...rest];
  };
  assert.deepEqual(blockedIds(metricsOnly(shiftFirst(0))).filter((id) => id.startsWith("FIRST_DEPARTURE")), []);
  assert.deepEqual(blockedIds(metricsOnly(shiftFirst(1))).filter((id) => id.startsWith("FIRST_DEPARTURE")), ["FIRST_DEPARTURE_SHIFT:8"]);
});

test("막차 시각 이동은 한도 240초(이력 최대)까지 통과하고 241초에서 차단된다 (앞·뒤 방향 모두)", () => {
  assert.equal(POLICY.limits.lastDepartureShiftSeconds, 240);
  for (const sign of [1, -1]) {
    // 마지막 열차의 모든 정차를 함께 옮겨, 옮긴 뒤에도 그 열차가 막차 시각을 정한다.
    const shiftLast = (seconds) => ({ sets }) => {
      const lastTrain = sets["9"].trainSet.at(-1);
      sets["9"].timetableTupleSet = sets["9"].timetableTupleSet.map((tuple) => (
        tuple[1] === lastTrain ? [tuple[0], tuple[1], tuple[2], tuple[3] + sign * seconds, tuple[4] + sign * seconds] : tuple
      ));
    };
    assert.deepEqual(blockedIds(metricsOnly(shiftLast(240))).filter((id) => id.startsWith("LAST_DEPARTURE")), [], `sign ${sign}`);
    assert.deepEqual(blockedIds(metricsOnly(shiftLast(241))).filter((id) => id.startsWith("LAST_DEPARTURE")), ["LAST_DEPARTURE_SHIFT:9"], `sign ${sign}`);
  }
});

test("요일 유형 하나가 비어 있으면 지표를 만들 수 없어 차단된다", () => {
  const previous = snapshot("previous");
  const candidate = snapshot("candidate");
  candidate.normalizedSnapshotSets = candidate.normalizedSnapshotSets.filter(({ dayCd }) => dayCd !== "7");
  const blocked = blockedIds(evaluateItxPromotionMetrics({ policy: POLICY, candidate, previous }));
  assert.ok(blocked.includes("DAY_COVERAGE:7"));
});

// ---------------------------------------------------------------------------
// 전체 게이트: 결속·수집 오류
// ---------------------------------------------------------------------------
test("모든 조건이 맞으면 PASS 영수증이 후보·직전 원천·raw capture sha에 결속된다", () => {
  const input = gateInput();
  const receipt = evaluateItxPromotionGate(input);
  assert.equal(receipt.status, "PASS");
  assert.deepEqual(receipt.blockedCheckIds, []);
  assert.equal(receipt.policyId, ITX_PROMOTION_GATE_POLICY_ID);
  assert.equal(receipt.anomalyPolicyVersion, "itx-snapshot-anomaly-v1");
  assert.deepEqual(receipt.candidate, {
    artifactId: input.candidate.artifactId,
    sha256: input.candidateSha256,
    observedAt: input.candidate.observedAt,
    freshUntil: input.candidate.freshUntil,
  });
  assert.deepEqual(receipt.previous, { artifactId: input.previous.artifactId, sha256: input.previousSha256 });
  assert.deepEqual(receipt.source, {
    rawCaptureSha256: input.captureSha256,
    captureContentSha256: input.capture.contentSha256,
    replayEvidenceHash: input.replay.evidenceHash,
    providerRecordCount: 3,
  });
  assert.deepEqual(receipt.policy, POLICY);
  // 같은 입력은 같은 영수증이다.
  assert.deepEqual(evaluateItxPromotionGate(gateInput()), receipt);
});

test("직전 승인 원천이 없으면(bootstrap) 자동 승격하지 않는다", () => {
  const input = { ...gateInput(), previous: null, previousSha256: null };
  const receipt = evaluateItxPromotionGate(input);
  assert.equal(receipt.status, "BLOCK");
  assert.deepEqual(receipt.blockedCheckIds, ["PREVIOUS_APPROVED_SNAPSHOT_MISSING"]);
});

test("후보 결속이 하나라도 어긋나면 차단된다", () => {
  const cases = {
    "completeness sha": (input) => { input.completenessSha256 = sha256("other"); },
    "completeness artifact id": (input) => { input.completeness.sourceTimetableArtifact.artifactId = "itx-cheongchun-source-timetable-other"; },
    "candidate status": (input) => { input.candidate.validationStatus = "MISSING"; },
    "capture observedAt": (input) => { input.capture.observedAt = "2026-10-04T15:15:19.525Z"; },
    "capture service dates": (input) => { input.capture.selectedServiceDates = { ...input.capture.selectedServiceDates, "8": "20261007" }; },
    "raw capture sha": (input) => { input.captureSha256 = "not-a-sha"; },
    "replay mode": (input) => { input.replay.validationMode = "ADMISSION"; },
    "replay observedAt": (input) => { input.replay.observedAt = "2026-10-04T15:15:19.525Z"; },
    "replay timetable hash": (input) => { input.replay.serviceDays[1].timetable.evidenceHash = sha256("x"); },
    "replay roster hash": (input) => { input.replay.serviceDays[0].roster.evidenceHash = sha256("y"); },
    "replay missing day": (input) => { input.replay.serviceDays.pop(); },
    "lineage mismatch": (input) => { input.candidate.sourceLineage[2].timetableEvidenceHash = sha256("z"); },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const input = gateInput();
    mutate(input);
    const receipt = evaluateItxPromotionGate(input);
    assert.equal(receipt.status, "BLOCK", name);
    assert.ok(receipt.blockedCheckIds.some((id) => id.startsWith("SOURCE_BINDING")), name);
  }
});

test("수집 오류는 차단된다: 실패한 provider 응답·전송 실패·OD 미완료·day 실패", () => {
  const cases = {
    "http 500 record": (input) => { input.capture.records[1].outcome.response.status = 500; },
    "http 429 record": (input) => { input.capture.records[2].outcome.response.status = 429; },
    "transport failure": (input) => { input.capture.records[0].outcome = { kind: "TRANSPORT_FAILURE" }; },
    "failed od": (input) => { input.completeness.serviceDays[0].failedOdCount = 1; },
    "incomplete od": (input) => { input.completeness.serviceDays[1].completedOdCount = 305; },
    "day not supported": (input) => { input.completeness.serviceDays[2].status = "MISSING"; },
    "completeness not supported": (input) => { input.completeness.validationStatus = "MISSING"; },
    "completeness failure code": (input) => { input.completeness.failureReasonCode = "TAGO_REQUEST_FAILED"; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const input = gateInput();
    mutate(input);
    const receipt = evaluateItxPromotionGate(input);
    assert.equal(receipt.status, "BLOCK", name);
    assert.ok(receipt.blockedCheckIds.some((id) => id.startsWith("FETCH_ERRORS")), name);
  }
});

async function recoveredCapture(firstAttempt, { finalSuccess = true } = {}) {
  const services = { "7": "20261017", "8": "20261016", "9": "20261018" };
  let calls = 0;
  const recorder = createProviderResponseRecorder({
    observedAt: "2026-10-04T15:15:19.524Z",
    selectedServiceDates: services,
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1 || !finalSuccess) {
        if (firstAttempt === "transport") throw new Error("socket unavailable");
        return firstAttempt();
      }
      return new Response('{"response":{"header":{"resultCode":"00"}}}', { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const url = "https://apis.data.go.kr/1613000/TrainInfo/GetStrtpntAlocFndTrainInfo?_type=json&depPlaceId=NAT010032&arrPlaceId=NAT130104&depPlandTime=20261016";
  try { await recorder.fetchImpl(url); } catch {}
  try { await recorder.fetchImpl(url); } catch {}
  return recorder.captureArtifact().records;
}

test("재시도로 최종 성공한 요청은 오류로 세지 않고, 최종 실패한 요청만 차단한다 (data#1429)", async () => {
  const gateWith = (records) => {
    const input = gateInput();
    input.capture = captureFor(input.candidate, { records });
    return evaluateItxPromotionGate(input);
  };
  const cases = {
    "HTTP 503": () => new Response("temporary", { status: 503 }),
    "HTTP 408": () => new Response("timeout", { status: 408 }),
    "전송 오류": "transport",
    "resultCode 99": () => new Response('{"header":{"resultCode":"99","resultMsg":"UNKNOWN_ERROR."}}', { status: 200, headers: { "content-type": "application/json" } }),
  };
  for (const [name, firstAttempt] of Object.entries(cases)) {
    const receipt = gateWith(await recoveredCapture(firstAttempt));
    assert.equal(receipt.status, "PASS", name);
    const fetchErrors = receipt.checks.find(({ id }) => id === "FETCH_ERRORS");
    assert.equal(fetchErrors.status, "PASS", name);
    assert.deepEqual(fetchErrors.observed.failures, [], name);
    assert.equal(fetchErrors.observed.providerErrorRecords, 0, name);
    assert.equal(fetchErrors.limit.providerErrorRecords, 0, name);
  }
  for (const [name, firstAttempt] of Object.entries({
    "끝까지 실패한 HTTP 503": () => new Response("temporary", { status: 503 }),
    "끝까지 실패한 전송 오류": "transport",
  })) {
    const receipt = gateWith(await recoveredCapture(firstAttempt, { finalSuccess: false }));
    assert.equal(receipt.status, "BLOCK", name);
    const fetchErrors = receipt.checks.find(({ id }) => id === "FETCH_ERRORS");
    assert.equal(fetchErrors.status, "BLOCK", name);
    assert.deepEqual(fetchErrors.observed.failures, ["PROVIDER_ERROR_RECORDS"], name);
    assert.equal(fetchErrors.observed.providerErrorRecords, 1, name);
    assert.equal(fetchErrors.limit.providerErrorRecords, 0, name);
  }
  assert.equal(POLICY.limits.providerErrorRecords, 0);
});

test("지표 차단은 영수증 BLOCK으로 이어지고 차단된 check id가 남는다", () => {
  const input = gateInput({ mutate: ({ sets }) => { sets["8"] = daySets("8", { trains: 36 }); } });
  const receipt = evaluateItxPromotionGate(input);
  assert.equal(receipt.status, "BLOCK");
  assert.ok(receipt.blockedCheckIds.includes("TRIP_COUNT:8"));
  assert.ok(receipt.checks.find(({ id, dayCd }) => id === "TRIP_COUNT" && dayCd === "8").observed.delta === 4);
});

test("정책 한도를 넓히면 같은 입력이 통과한다 (한도가 판정을 실제로 정한다)", () => {
  const mutate = ({ sets }) => { sets["8"] = daySets("8", { trains: 36 }); };
  const blocked = evaluateItxPromotionGate(gateInput({ mutate }));
  assert.equal(blocked.status, "BLOCK");
  const widened = structuredClone(POLICY);
  widened.limits.tripCountDeltaPermille = 100;
  widened.limits.tripMembershipDeltaPermille = 100;
  widened.limits.timetableTupleRemovedPermille = 150;
  widened.limits.stopPatternChangedTripsPermille = 100;
  // 4편이 빠지면 막차도 앞당겨진다(합성 열차는 600초 간격).
  widened.limits.lastDepartureShiftSeconds = 2400;
  const passed = evaluateItxPromotionGate({ ...gateInput({ mutate }), policy: parseItxPromotionGatePolicy(widened) });
  assert.equal(passed.status, "PASS");
});

// ---------------------------------------------------------------------------
// 이력 재생: 실제 승인 원천 10개를 순서대로 비교한다. 정책 한도의 측정 근거다.
// ---------------------------------------------------------------------------
async function allSourceEntries() {
  const names = (await readdir(SOURCES)).filter((name) => /^itx-cheongchun-source-timetable-\d{17}\.json$/u.test(name)).sort();
  const entries = [];
  for (const name of names) {
    const bytes = await readFile(new URL(name, SOURCES));
    entries.push({ name, artifactPath: `tools/datapack/sources/${name}`, bytes, source: JSON.parse(bytes) });
  }
  return entries.sort((left, right) => left.source.observedAt.localeCompare(right.source.observedAt));
}

async function allSources() {
  return (await allSourceEntries()).map(({ source }) => source);
}

// 정책 한도는 승인된 이력 앞쪽 snapshot(measuredBasis.snapshots개)에서 잰 값이다. 이후 자동 승격이 snapshot을 더해도 이 측정 근거는 바뀌지 않는다(#979).
async function historicalSources() {
  const sources = await allSources();
  assert.ok(sources.length >= POLICY.measuredBasis.snapshots, "측정 근거 snapshot이 모두 남아 있어야 한다");
  return sources.slice(0, POLICY.measuredBasis.snapshots);
}

test("측정 근거 이후의 snapshot은 게이트 승격이면 PASS 영수증이 같이 커밋돼 있고, 소유자 승인 개정(CHANGE_REVIEW_REQUIRED)이면 위조 게이트 영수증이 없다", async () => {
  const contract = JSON.parse(await readFile(new URL("./itx-cheongchun-coverage-contract.json", import.meta.url), "utf8"));
  const currentRef = contract.sourceTimetableArtifact;
  const later = (await allSources()).slice(POLICY.measuredBasis.snapshots);
  for (const source of later) {
    const isCurrentOwnerApproved = currentRef?.artifactId === source.artifactId
      && currentRef?.promotion?.mode === ITX_PROMOTION_MODE_OWNER_APPROVED;
    const isOwnerApprovedChange = source.promotionStatus === "CHANGE_REVIEW_REQUIRED" || isCurrentOwnerApproved;
    const receiptUrl = new URL(`${source.artifactId}-promotion-gate.json`, SOURCES);
    if (isOwnerApprovedChange) {
      await assert.rejects(readFile(receiptUrl, "utf8"), { code: "ENOENT" }, `${source.artifactId}는 소유자 승인 원천이라 게이트 영수증이 없어야 함`);
      const completenessBytes = await readFile(new URL(`${source.artifactId}-completeness-evidence.json`, SOURCES));
      assert.equal(sha256(completenessBytes), source.completenessEvidenceSha256);
      if (isCurrentOwnerApproved) {
        assert.equal(hasCurrentItxPromotionIdentity(currentRef), true);
      }
      continue;
    }
    const receipt = JSON.parse(await readFile(receiptUrl, "utf8"));
    assert.equal(receipt.artifactKind, "itx-promotion-gate-receipt");
    assert.equal(receipt.status, "PASS");
    assert.equal(receipt.candidate.artifactId, source.artifactId);
  }
});

test("이력 재생: 안정 구간은 통과하고 시각표가 흔들린 4개 구간은 차단된다", async () => {
  const sources = await historicalSources();
  assert.equal(sources.length, POLICY.measuredBasis.snapshots);
  const outcomes = [];
  for (let index = 1; index < sources.length; index += 1) {
    const checks = evaluateItxPromotionMetrics({ policy: POLICY, candidate: sources[index], previous: sources[index - 1] });
    outcomes.push({ id: sources[index].artifactId.slice(-17), blocked: blockedIds(checks) });
  }
  assert.equal(outcomes.length, POLICY.measuredBasis.transitions);
  const stable = outcomes.filter(({ blocked }) => blocked.length === 0).map(({ id }) => id);
  assert.deepEqual(stable, [
    "20260715112641542", "20260715152903681", "20260719230524758", "20260727071853886", "20261004151519524",
  ]);
  assert.equal(stable.length, POLICY.measuredBasis.stableTransitions);
  const changed = Object.fromEntries(outcomes.filter(({ blocked }) => blocked.length > 0).map(({ id, blocked }) => [id, blocked]));
  assert.deepEqual(Object.keys(changed), ["20260812165525800", "20260824170958799", "20260830151508786", "20260930163854026"]);
  assert.equal(Object.keys(changed).length, POLICY.measuredBasis.changedTransitions);
  // 편수·역·OD는 이력 전체에서 한 번도 흔들리지 않았다. 흔들린 것은 정차 순서와 시각 tuple뿐이다.
  for (const blocked of Object.values(changed)) {
    assert.ok(blocked.every((id) => /^(STOP_PATTERN|TUPLE_ADDED|TUPLE_REMOVED):/u.test(id)), blocked.join(","));
  }
  assert.ok(changed["20260812165525800"].includes("TUPLE_REMOVED:8"));
  assert.ok(changed["20260930163854026"].includes("STOP_PATTERN:8"));
  assert.ok(!changed["20260930163854026"].some((id) => id.endsWith(":7") || id.endsWith(":9")));
});

test("정책 measuredBasis는 이력에서 다시 계산한 값과 같다", async () => {
  const sources = await historicalSources();
  const observed = {
    stationSetDelta: 0, odSetDelta: 0, tripCountDelta: 0, tripMembershipDelta: 0, firstDepartureShiftSeconds: 0, lastDepartureShiftSeconds: 0,
  };
  const min = { stopPatternChangedTrips: Infinity, timetableTupleRemoved: Infinity, timetableTupleAdded: Infinity };
  for (let index = 1; index < sources.length; index += 1) {
    const checks = evaluateItxPromotionMetrics({ policy: POLICY, candidate: sources[index], previous: sources[index - 1] });
    for (const { id, observed: value } of checks) {
      if (id === "STATION_COVERAGE") observed.stationSetDelta = Math.max(observed.stationSetDelta, value.added + value.removed);
      if (id === "OD_COVERAGE") observed.odSetDelta = Math.max(observed.odSetDelta, value.added + value.removed);
      if (id === "TRIP_COUNT") observed.tripCountDelta = Math.max(observed.tripCountDelta, value.delta);
      if (id === "TRIP_MEMBERSHIP") observed.tripMembershipDelta = Math.max(observed.tripMembershipDelta, value.added, value.removed);
      if (id === "FIRST_DEPARTURE_SHIFT") observed.firstDepartureShiftSeconds = Math.max(observed.firstDepartureShiftSeconds, value.shiftSeconds);
      if (id === "LAST_DEPARTURE_SHIFT") observed.lastDepartureShiftSeconds = Math.max(observed.lastDepartureShiftSeconds, value.shiftSeconds);
      const ratio = (count, base) => Math.floor((count * 1000) / base);
      if (id === "STOP_PATTERN" && value.changed > 0) min.stopPatternChangedTrips = Math.min(min.stopPatternChangedTrips, ratio(value.changed, value.previous));
      if (id === "TUPLE_REMOVED" && value.count > 0) min.timetableTupleRemoved = Math.min(min.timetableTupleRemoved, ratio(value.count, value.previous));
      if (id === "TUPLE_ADDED" && value.count > 0) min.timetableTupleAdded = Math.min(min.timetableTupleAdded, ratio(value.count, value.previous));
    }
  }
  assert.deepEqual(observed, POLICY.measuredBasis.observedMax);
  assert.deepEqual(min, POLICY.measuredBasis.changedDayMinPermille);
  // 한도는 이력의 모든 0이 아닌 변화 아래에 있다: 한도 밑의 변화는 이력에 없다.
  assert.ok(POLICY.limits.stopPatternChangedTripsPermille < min.stopPatternChangedTrips);
  assert.ok(POLICY.limits.timetableTupleRemovedPermille < min.timetableTupleRemoved);
  assert.ok(POLICY.limits.timetableTupleAddedPermille < min.timetableTupleAdded);
  assert.ok(POLICY.limits.firstDepartureShiftSeconds >= observed.firstDepartureShiftSeconds);
  assert.ok(POLICY.limits.lastDepartureShiftSeconds >= observed.lastDepartureShiftSeconds);
});

// ---------------------------------------------------------------------------
// CLI: 파일을 읽어 영수증을 쓴다. 영수증은 한 번만 쓴다(wx).
// ---------------------------------------------------------------------------
async function cliFixture({ mutateCandidate = () => {}, previousShaOverride = null } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-gate-cli-"));
  const sourceDir = path.join(dir, "tools/datapack/sources");
  await mkdir(sourceDir, { recursive: true });
  const previous = snapshot("previous", { observedAt: "2026-09-30T16:38:54.026Z", freshUntil: "2026-10-11T00:00:00+09:00" });
  const candidate = snapshot("candidate", { mutate: mutateCandidate });
  const bytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
  const previousBytes = bytes(previous);
  const candidateBytes = bytes(candidate);
  const completeness = completenessFor(candidate);
  const completenessBytes = bytes(completeness);
  candidate.completenessEvidenceSha256 = sha256(completenessBytes);
  const reboundCandidateBytes = bytes(candidate);
  await writeFile(path.join(sourceDir, `${previous.artifactId}.json`), previousBytes);
  const contractPath = path.join(dir, "tools/datapack/itx-cheongchun-coverage-contract.json");
  await writeFile(contractPath, JSON.stringify({ sourceTimetableArtifact: {
    status: "ADMITTED", artifactId: previous.artifactId, artifactPath: `tools/datapack/sources/${previous.artifactId}.json`, sha256: previousShaOverride ?? sha256(previousBytes),
  } }));
  const recorder = createProviderResponseRecorder({
    fetchImpl: async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
  });
  await recorder.fetchImpl("https://apis.data.go.kr/B551457/run/v2/travelerTrainRunPlan2?serviceKey=SECRET&pageNo=1");
  const files = {
    candidate: path.join(dir, "candidate.json"),
    completeness: path.join(dir, "completeness.json"),
    capture: path.join(dir, "capture.json"),
    replay: path.join(dir, "replay.json"),
    "coverage-contract": contractPath,
    policy: path.join(repositoryRootForCli, "tools/datapack/itx-promotion-gate-policy.json"),
    output: path.join(dir, "receipt.json"),
  };
  await writeFile(files.candidate, reboundCandidateBytes);
  await writeFile(files.completeness, completenessBytes);
  await writeFile(files.capture, providerResponseCaptureBytes(recorder.captureArtifact()));
  await writeFile(files.replay, JSON.stringify(replayFor(candidate)));
  const argv = Object.entries(files).flatMap(([name, value]) => [`--${name}`, value]);
  return { dir, files, argv };
}
const repositoryRootForCli = path.resolve(import.meta.dirname, "../..");

test("CLI는 후보·직전 원천(coverage contract)·capture·replay·정책으로 영수증을 한 번만 쓴다", async () => {
  const fixture = await cliFixture();
  try {
    const receipt = await runItxPromotionGateCli({ argv: fixture.argv, repositoryRoot: fixture.dir });
    assert.equal(receipt.status, "PASS");
    const written = JSON.parse(await readFile(fixture.files.output, "utf8"));
    assert.deepEqual(written, receipt);
    assert.equal(receipt.source.providerRecordCount, 1);
    assert.equal(receipt.source.rawCaptureSha256, sha256(await readFile(fixture.files.capture)));
    assert.equal(JSON.stringify(written).includes("SECRET"), false);
    await assert.rejects(runItxPromotionGateCli({ argv: fixture.argv, repositoryRoot: fixture.dir }), /EEXIST/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("CLI는 차단돼도 영수증을 남기고 BLOCK을 돌려준다", async () => {
  const fixture = await cliFixture({ mutateCandidate: ({ sets }) => { sets["9"] = daySets("9", { trains: 48 }); } });
  try {
    const receipt = await runItxPromotionGateCli({ argv: fixture.argv, repositoryRoot: fixture.dir });
    assert.equal(receipt.status, "BLOCK");
    assert.ok(receipt.blockedCheckIds.includes("TRIP_COUNT:9"));
    assert.equal(JSON.parse(await readFile(fixture.files.output, "utf8")).status, "BLOCK");
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("CLI는 직전 원천 sha가 contract와 다르거나 인자가 잘못되면 실패한다", async () => {
  const mismatched = await cliFixture({ previousShaOverride: "f".repeat(64) });
  try {
    await assert.rejects(runItxPromotionGateCli({ argv: mismatched.argv, repositoryRoot: mismatched.dir }), /ITX_PROMOTION_GATE_PREVIOUS_SHA256_MISMATCH/u);
  } finally {
    await rm(mismatched.dir, { recursive: true, force: true });
  }
  const fixture = await cliFixture();
  try {
    await assert.rejects(runItxPromotionGateCli({ argv: fixture.argv.slice(2), repositoryRoot: fixture.dir }), /ITX_PROMOTION_GATE_ARGUMENTS/u);
    await assert.rejects(runItxPromotionGateCli({ argv: [...fixture.argv, "--extra", "x"], repositoryRoot: fixture.dir }), /ITX_PROMOTION_GATE_ARGUMENTS/u);
    const relative = [...fixture.argv];
    relative[relative.indexOf("--candidate") + 1] = "candidate.json";
    await assert.rejects(runItxPromotionGateCli({ argv: relative, repositoryRoot: fixture.dir }), /ITX_PROMOTION_GATE_ARGUMENTS/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 실행 파일: workflow는 종료 코드로 PASS(0)·BLOCK(3)·오류(1)를 가른다. 저장소의 현재 승인 원천을 직전 원천으로 쓴다.
// ---------------------------------------------------------------------------
const execFileAsync = promisify(execFile);

async function executableFixture({ mutate, sourceEntryOverride = null }) {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-gate-exec-"));
  const contractUrl = new URL("./itx-cheongchun-coverage-contract.json", import.meta.url);
  const contract = JSON.parse(await readFile(contractUrl, "utf8"));
  let reference = contract.sourceTimetableArtifact;
  let contractPath = contractUrl.pathname;
  let targetEntry = sourceEntryOverride;
  let current;
  if (targetEntry === null) {
    current = JSON.parse(await readFile(new URL(`../../${reference.artifactPath}`, import.meta.url), "utf8"));
    if (
      evaluateItxMajorStopGuard({ policy: POLICY, candidate: current }).some(({ status }) => status === "BLOCK")
      && typeof reference.promotion?.previousArtifactPath === "string"
    ) {
      const targetBytes = await readFile(new URL(`../../${reference.promotion.previousArtifactPath}`, import.meta.url));
      targetEntry = {
        artifactPath: reference.promotion.previousArtifactPath,
        bytes: targetBytes,
        source: JSON.parse(targetBytes),
      };
    }
  }
  if (targetEntry !== null) {
    const { artifactPath: targetArtifactPath, bytes: targetBytes, source: targetSource } = targetEntry;
    reference = {
      ...reference,
      artifactId: targetSource.artifactId,
      artifactPath: targetArtifactPath,
      sha256: sha256(targetBytes),
      completenessEvidencePath: `tools/datapack/sources/${targetSource.artifactId}-completeness-evidence.json`,
      completenessEvidenceSha256: targetSource.completenessEvidenceSha256,
      freshUntil: targetSource.freshUntil,
    };
    current = targetSource;
    contractPath = path.join(dir, "coverage-contract.json");
    await writeFile(contractPath, JSON.stringify({ ...contract, sourceTimetableArtifact: reference }, null, 2));
  }
  const completeness = JSON.parse(await readFile(new URL(`../../${reference.completenessEvidencePath}`, import.meta.url), "utf8"));
  // 현재 승인 원천이 소유자 승인(CHANGE_REVIEW_REQUIRED)이어도 직전 원천과 동일한 다음 수집은 무변동(SUPPORTED)이다.
  delete completeness.failureStage;
  delete completeness.failureReasonCode;
  completeness.admissionStatus = "SUPPORTED";
  if (completeness.sourceTimetableArtifact) completeness.sourceTimetableArtifact.status = "SUPPORTED";
  const candidate = structuredClone(current);
  candidate.promotionStatus = "SUPPORTED";
  if (candidate.snapshotDiff) candidate.snapshotDiff.status = "SUPPORTED";
  mutate(candidate);
  const completenessBytes = Buffer.from(`${JSON.stringify(completeness, null, 2)}\n`);
  candidate.completenessEvidenceSha256 = sha256(completenessBytes);
  const reboundBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const recorder = createProviderResponseRecorder({
    fetchImpl: async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
  });
  await recorder.fetchImpl("https://apis.data.go.kr/B551457/run/v2/travelerTrainRunPlan2?serviceKey=SECRET&pageNo=1");
  const replay = { ...completeness, validationMode: "REPLAY", evidenceHash: sha256("replay") };
  const files = {
    candidate: path.join(dir, "candidate.json"),
    completeness: path.join(dir, "completeness.json"),
    capture: path.join(dir, "capture.json"),
    replay: path.join(dir, "replay.json"),
    "coverage-contract": contractPath,
    policy: new URL("./itx-promotion-gate-policy.json", import.meta.url).pathname,
    output: path.join(dir, "receipt.json"),
  };
  await writeFile(files.candidate, reboundBytes);
  await writeFile(files.completeness, completenessBytes);
  await writeFile(files.capture, providerResponseCaptureBytes(recorder.captureArtifact()));
  await writeFile(files.replay, JSON.stringify(replay));
  return { dir, files, argv: Object.entries(files).flatMap(([name, value]) => [`--${name}`, value]) };
}

async function runExecutable(argv) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [new URL("./itx-promotion-gate.mjs", import.meta.url).pathname, ...argv]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test("실행 파일은 PASS면 0, BLOCK이면 3, 오류면 1로 끝나고 차단 코드를 stderr에 남긴다", async () => {
  const same = await executableFixture({ mutate: () => {} });
  try {
    const result = await runExecutable(same.argv);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /ITX promotion gate PASS: policy=itx-promotion-gate-v1/u);
    assert.equal(JSON.parse(await readFile(same.files.output, "utf8")).status, "PASS");
    const again = await runExecutable(same.argv);
    assert.equal(again.code, 1);
    assert.match(again.stderr, /EEXIST/u);
  } finally {
    await rm(same.dir, { recursive: true, force: true });
  }
  const blocked = await executableFixture({
    mutate: (candidate) => {
      const day = candidate.normalizedSnapshotSets.find(({ dayCd }) => dayCd === "8");
      day.sets.trainSet = day.sets.trainSet.slice(0, 30);
    },
  });
  try {
    const result = await runExecutable(blocked.argv);
    assert.equal(result.code, 3, result.stderr);
    assert.match(result.stderr, /ITX promotion gate BLOCK: .*blocked=.*TRIP_COUNT:8/u);
    assert.equal(JSON.parse(await readFile(blocked.files.output, "utf8")).status, "BLOCK");
  } finally {
    await rm(blocked.dir, { recursive: true, force: true });
  }
  const invalid = await runExecutable(["--candidate", "relative.json"]);
  assert.equal(invalid.code, 1);
  assert.match(invalid.stderr, /ITX_PROMOTION_GATE_ARGUMENTS/u);
});

test("PASS 게이트 영수증으로 만든 원장(source-snapshots.json) 행은 rawCaptureSha256·후보 sha256·OCI URI에 결속되고 불일치 입력은 거부한다 (#981)", async () => {
  const { appendItxPromotionLedgerRow, buildItxPromotionLedgerRow, expectedItxRawObjectUri } = await import("./lib/itx-promotion-authority.mjs");
  const input = gateInput();
  const receipt = evaluateItxPromotionGate(input);
  const { candidate, candidateSha256 } = input;
  assert.equal(receipt.status, "PASS");
  const row = buildItxPromotionLedgerRow({
    snapshots: [],
    candidate,
    candidateSha256,
    receipt,
    rawByteSize: 512,
  });
  assert.equal(row.sourceId, "itx-cheongchun-source-timetable");
  assert.equal(row.snapshotId, candidate.artifactId);
  assert.equal(row.rawSha256, receipt.source.rawCaptureSha256);
  assert.equal(row.rawObjectSha256, receipt.source.rawCaptureSha256);
  assert.equal(row.contentSha256, candidateSha256);
  assert.equal(row.rawObjectUri, expectedItxRawObjectUri(candidate.observedAt, receipt.source.rawCaptureSha256));
  assert.equal(row.rawReceipt.snapshotRawSha256, receipt.source.rawCaptureSha256);
  assert.equal(row.rawReceipt.snapshotFileSha256, candidateSha256);

  const nextInput = gateInput(
    { observedAt: "2026-10-11T15:15:19.524Z", freshUntil: "2026-10-19T00:00:00+09:00" },
  );
  nextInput.candidate.artifactId = "itx-cheongchun-source-timetable-20261011151519524";
  nextInput.completeness = completenessFor(nextInput.candidate);
  nextInput.completenessSha256 = nextInput.candidate.completenessEvidenceSha256;
  nextInput.previous = candidate;
  nextInput.previousSha256 = candidateSha256;
  nextInput.capture = captureFor(nextInput.candidate);
  nextInput.captureSha256 = sha256("next-capture-bytes");
  nextInput.replay = replayFor(nextInput.candidate);
  nextInput.candidateSha256 = sha256("next-candidate-bytes");
  const nextReceipt = evaluateItxPromotionGate(nextInput);
  const chain = appendItxPromotionLedgerRow({
    snapshots: [row],
    candidate: nextInput.candidate,
    candidateSha256: nextInput.candidateSha256,
    receipt: nextReceipt,
    rawByteSize: 512,
  });
  assert.equal(chain.length, 2);
  assert.equal(chain[1].previousSnapshotId, row.snapshotId);
  assert.equal(chain[1].diffSummary.status, "CHANGED");

  assert.throws(
    () => buildItxPromotionLedgerRow({
      snapshots: [row],
      candidate: nextInput.candidate,
      candidateSha256: nextInput.candidateSha256,
      receipt: { ...nextReceipt, previous: { ...nextReceipt.previous, sha256: "0".repeat(64) } },
      rawByteSize: 512,
    }),
    /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
  );
});

test("ZERO_TOLERANCE SNAPSHOT_DIFF 표지는 수집 오류(COMMITTED_FETCH·FETCH_ERRORS)로 오분류하지 않고 지표 한도로만 판정한다", () => {
  const withSnapshotDiff = ({ mutate = () => {}, policy = POLICY } = {}) => {
    const input = gateInput({ mutate });
    input.completeness.admissionStatus = "CHANGE_REVIEW_REQUIRED";
    input.completeness.failureStage = "SNAPSHOT_DIFF";
    input.completeness.failureReasonCode = "SNAPSHOT_ANOMALY_BLOCKED";
    const completenessBytes = Buffer.from(`${JSON.stringify(input.completeness, null, 2)}\n`);
    input.candidate.completenessEvidenceSha256 = sha256(completenessBytes);
    input.completenessSha256 = sha256(completenessBytes);
    return evaluateItxPromotionGate({ ...input, policy });
  };

  // 실제 시간표 변경이 정책 한도를 넘으면 지표 체크만 BLOCK하고 수집 오류는 PASS로 남는다.
  const mutateTrips = ({ sets }) => { sets["8"] = daySets("8", { trains: 36 }); };
  const blocked = withSnapshotDiff({ mutate: mutateTrips });
  assert.equal(blocked.status, "BLOCK");
  assert.ok(blocked.blockedCheckIds.includes("TRIP_COUNT:8"));
  assert.equal(blocked.blockedCheckIds.includes("COMMITTED_FETCH"), false);
  assert.equal(blocked.blockedCheckIds.includes("FETCH_ERRORS"), false);
  assert.equal(blocked.checks.find(({ id }) => id === "COMMITTED_FETCH").status, "PASS");
  assert.equal(blocked.checks.find(({ id }) => id === "FETCH_ERRORS").status, "PASS");

  // 정책 한도 안의 변경이면 SNAPSHOT_DIFF 표지가 있어도 PASS한다.
  const widened = structuredClone(POLICY);
  widened.limits.tripCountDeltaPermille = 100;
  widened.limits.tripMembershipDeltaPermille = 100;
  widened.limits.timetableTupleRemovedPermille = 150;
  widened.limits.stopPatternChangedTripsPermille = 100;
  widened.limits.lastDepartureShiftSeconds = 2400;
  const passed = withSnapshotDiff({ mutate: mutateTrips, policy: parseItxPromotionGatePolicy(widened) });
  assert.equal(passed.status, "PASS");

  // 부분 표지·상태 불일치·실제 수집 오류 코드는 계속 fail-closed로 차단한다.
  for (const [label, corrupt] of [
    ["reason만 SNAPSHOT_ANOMALY_BLOCKED", (c) => { c.admissionStatus = "CHANGE_REVIEW_REQUIRED"; c.failureReasonCode = "SNAPSHOT_ANOMALY_BLOCKED"; }],
    ["stage만 SNAPSHOT_DIFF", (c) => { c.admissionStatus = "CHANGE_REVIEW_REQUIRED"; c.failureStage = "SNAPSHOT_DIFF"; }],
    ["admissionStatus가 SUPPORTED", (c) => { c.admissionStatus = "SUPPORTED"; c.failureStage = "SNAPSHOT_DIFF"; c.failureReasonCode = "SNAPSHOT_ANOMALY_BLOCKED"; }],
    ["validationStatus가 MISSING", (c) => { c.validationStatus = "MISSING"; c.admissionStatus = "CHANGE_REVIEW_REQUIRED"; c.failureStage = "SNAPSHOT_DIFF"; c.failureReasonCode = "SNAPSHOT_ANOMALY_BLOCKED"; }],
    ["실제 수집 실패 stage", (c) => { c.admissionStatus = "CHANGE_REVIEW_REQUIRED"; c.failureStage = "ROSTER"; c.failureReasonCode = "SNAPSHOT_ANOMALY_BLOCKED"; }],
  ]) {
    const input = gateInput();
    corrupt(input.completeness);
    const bytes = Buffer.from(`${JSON.stringify(input.completeness, null, 2)}\n`);
    input.candidate.completenessEvidenceSha256 = sha256(bytes);
    input.completenessSha256 = sha256(bytes);
    const receipt = evaluateItxPromotionGate(input);
    assert.equal(receipt.status, "BLOCK", label);
    assert.ok(receipt.blockedCheckIds.includes("COMMITTED_FETCH"), label);
    assert.ok(receipt.blockedCheckIds.includes("FETCH_ERRORS"), label);
  }
});

// ---------------------------------------------------------------------------
// 주요역 누락·치환 구조 가드 (백양리 임시정차 편성의 진행방향 직후 주요역 필수 정차)
// ---------------------------------------------------------------------------
const CORRIDOR_BY_NAME = new Map(ITX_CORRIDOR.map((station) => [station.nameKo, station.canonicalStationId]));
const YONGSAN = CORRIDOR_BY_NAME.get("용산");
const CHEONGRYANGNI = CORRIDOR_BY_NAME.get("청량리");
const PYEONGNAE = CORRIDOR_BY_NAME.get("평내호평");
const GAPYEONG = CORRIDOR_BY_NAME.get("가평");
const BAEKYANGRI = CORRIDOR_BY_NAME.get("백양리");
const GANGCHON = CORRIDOR_BY_NAME.get("강촌");
const NAMCHUNCHEON = CORRIDOR_BY_NAME.get("남춘천");
const CHUNCHEON = CORRIDOR_BY_NAME.get("춘천");

function gateInputWithSameBaseline(mutate) {
  // 기준선(previous)과 후보(candidate)를 동일하게 변형해 델타 0(이미 오염된 기준선) 상황을 만든다.
  const input = gateInput({ mutate }, { mutate });
  return input;
}

test("주요역 가드 (a): 용산→춘천(up) 백양리 정차 + 남춘천 누락은 기준선 델타 0이어도 차단된다", () => {
  const mutate = ({ sets }) => {
    sets["8"].stopSequenceSet[0] = ["8", "2001", "up", [YONGSAN, CHEONGRYANGNI, GAPYEONG, BAEKYANGRI, GANGCHON, CHUNCHEON]];
  };
  const receipt = evaluateItxPromotionGate(gateInputWithSameBaseline(mutate));
  assert.equal(receipt.status, "BLOCK");
  assert.deepEqual(receipt.blockedCheckIds, [`${ITX_MAJOR_STOP_GUARD_CHECK_ID}:8`]);
  const guardCheck = receipt.checks.find(({ id, dayCd }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && dayCd === "8");
  assert.equal(guardCheck.status, "BLOCK");
  assert.equal(guardCheck.observed.violationCount, 1);
  assert.deepEqual(guardCheck.observed.reasonCodes, [ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri]);
  assert.deepEqual(guardCheck.observed.violations, [{
    trainNumber: "2001",
    directionId: "up",
    triggerStationId: BAEKYANGRI,
    requiredStationId: NAMCHUNCHEON,
    reasonCode: ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri,
  }]);
});

test("주요역 가드 (b): 춘천→용산(down) 백양리 정차 + 가평 누락은 기준선 델타 0이어도 차단된다", () => {
  const mutate = ({ sets }) => {
    sets["7"].stopSequenceSet[0] = ["7", "2066", "down", [CHUNCHEON, NAMCHUNCHEON, GANGCHON, BAEKYANGRI, PYEONGNAE, CHEONGRYANGNI, YONGSAN]];
  };
  const receipt = evaluateItxPromotionGate(gateInputWithSameBaseline(mutate));
  assert.equal(receipt.status, "BLOCK");
  assert.deepEqual(receipt.blockedCheckIds, [`${ITX_MAJOR_STOP_GUARD_CHECK_ID}:7`]);
  const guardCheck = receipt.checks.find(({ id, dayCd }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && dayCd === "7");
  assert.equal(guardCheck.status, "BLOCK");
  assert.equal(guardCheck.observed.violationCount, 1);
  assert.deepEqual(guardCheck.observed.reasonCodes, [ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri]);
  assert.deepEqual(guardCheck.observed.violations, [{
    trainNumber: "2066",
    directionId: "down",
    triggerStationId: BAEKYANGRI,
    requiredStationId: GAPYEONG,
    reasonCode: ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri,
  }]);
});

test("주요역 가드 (c): 백양리·남춘천·가평에 모두 정차하면 양방향(up/down) 모두 통과한다", () => {
  const mutate = ({ sets }) => {
    sets["7"].stopSequenceSet[0] = ["7", "2057", "up", [YONGSAN, CHEONGRYANGNI, GAPYEONG, BAEKYANGRI, GANGCHON, NAMCHUNCHEON, CHUNCHEON]];
    sets["7"].stopSequenceSet[1] = ["7", "2066", "down", [CHUNCHEON, NAMCHUNCHEON, GANGCHON, BAEKYANGRI, GAPYEONG, CHEONGRYANGNI, YONGSAN]];
    sets["9"].stopSequenceSet[0] = ["9", "2057", "up", [YONGSAN, CHEONGRYANGNI, GAPYEONG, BAEKYANGRI, NAMCHUNCHEON, CHUNCHEON]];
    sets["9"].stopSequenceSet[1] = ["9", "2066", "down", [CHUNCHEON, NAMCHUNCHEON, BAEKYANGRI, GAPYEONG, CHEONGRYANGNI, YONGSAN]];
  };
  const receipt = evaluateItxPromotionGate(gateInputWithSameBaseline(mutate));
  assert.equal(receipt.status, "PASS");
  assert.deepEqual(receipt.blockedCheckIds, []);
  for (const dayCd of ["8", "7", "9"]) {
    const guardCheck = receipt.checks.find(({ id, dayCd: day }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && day === dayCd);
    assert.equal(guardCheck.status, "PASS");
    assert.equal(guardCheck.observed.violationCount, 0);
    assert.deepEqual(guardCheck.observed.reasonCodes, []);
    assert.deepEqual(guardCheck.observed.violations, []);
  }
});

test("주요역 가드 (d): 백양리 무정차 편성은 남춘천·가평 정차 여부와 무관하게 이 가드로 차단되지 않는다", () => {
  const mutate = ({ sets }) => {
    sets["8"].stopSequenceSet[0] = ["8", "2001", "up", [YONGSAN, CHEONGRYANGNI, PYEONGNAE, GANGCHON, CHUNCHEON]];
    sets["8"].stopSequenceSet[1] = ["8", "2002", "down", [CHUNCHEON, NAMCHUNCHEON, PYEONGNAE, CHEONGRYANGNI, YONGSAN]];
    sets["8"].stopSequenceSet[2] = ["8", "2003", "up", [YONGSAN, CHEONGRYANGNI, GAPYEONG, NAMCHUNCHEON, CHUNCHEON]];
    sets["8"].stopSequenceSet[3] = ["8", "2004", "down", [CHUNCHEON, NAMCHUNCHEON, GAPYEONG, CHEONGRYANGNI, YONGSAN]];
  };
  const receipt = evaluateItxPromotionGate(gateInputWithSameBaseline(mutate));
  assert.equal(receipt.status, "PASS");
  assert.deepEqual(receipt.blockedCheckIds, []);
  const guardCheck = receipt.checks.find(({ id, dayCd }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && dayCd === "8");
  assert.equal(guardCheck.status, "PASS");
  assert.equal(guardCheck.observed.violationCount, 0);
});

test("주요역 가드 (e): 주말 15편성 오염 패턴(up 10편성 -남춘천/+백양리, down 5편성 -가평/+백양리)을 델타 0 픽스처로 재현하면 차단된다", () => {
  const upTrains = ["2057", "2061", "2063", "2067", "2071", "2073", "2077", "2079", "2081", "2083"];
  const downTrains = ["2066", "2072", "2080", "2084", "2086"];
  const mutate = ({ sets }) => {
    for (const dayCd of ["7", "9"]) {
      upTrains.forEach((train, index) => {
        sets[dayCd].stopSequenceSet[index] = [
          dayCd, train, "up", [YONGSAN, CHEONGRYANGNI, PYEONGNAE, GAPYEONG, BAEKYANGRI, GANGCHON, CHUNCHEON],
        ];
      });
      downTrains.forEach((train, index) => {
        sets[dayCd].stopSequenceSet[upTrains.length + index] = [
          dayCd, train, "down", [CHUNCHEON, NAMCHUNCHEON, GANGCHON, BAEKYANGRI, PYEONGNAE, CHEONGRYANGNI, YONGSAN],
        ];
      });
    }
  };
  const receipt = evaluateItxPromotionGate(gateInputWithSameBaseline(mutate));
  assert.equal(receipt.status, "BLOCK");
  assert.deepEqual(receipt.blockedCheckIds, [`${ITX_MAJOR_STOP_GUARD_CHECK_ID}:7`, `${ITX_MAJOR_STOP_GUARD_CHECK_ID}:9`]);
  assert.equal(receipt.checks.find(({ id, dayCd }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && dayCd === "8").status, "PASS");
  for (const dayCd of ["7", "9"]) {
    const guardCheck = receipt.checks.find(({ id, dayCd: day }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && day === dayCd);
    assert.equal(guardCheck.status, "BLOCK");
    assert.equal(guardCheck.observed.violationCount, 15);
    assert.deepEqual(guardCheck.observed.reasonCodes, [
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri,
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri,
    ]);
    assert.equal(
      guardCheck.observed.violations.filter((v) => v.reasonCode === ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri).length,
      10,
    );
    assert.equal(
      guardCheck.observed.violations.filter((v) => v.reasonCode === ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri).length,
      5,
    );
  }
});

test("주요역 가드 (e-실물): 오염된 현 승격본(20261220184248623)은 델타 0이어도 게이트와 실행 파일 모두 BLOCK(종료 코드 3)한다", async () => {
  const pollutedEntry = (await allSourceEntries()).find(({ source }) => source.artifactId === "itx-cheongchun-source-timetable-20261220184248623");
  assert.ok(pollutedEntry, "오염된 실물 원천(itx-cheongchun-source-timetable-20261220184248623)이 sources 디렉터리에 있어야 한다");
  const checks = evaluateItxMajorStopGuard({ policy: POLICY, candidate: pollutedEntry.source });
  assert.equal(checks.find(({ dayCd }) => dayCd === "8").status, "PASS");
  for (const dayCd of ["7", "9"]) {
    const dayCheck = checks.find(({ dayCd: day }) => day === dayCd);
    assert.equal(dayCheck.status, "BLOCK");
    assert.equal(dayCheck.observed.violationCount, 15);
    assert.deepEqual(dayCheck.observed.reasonCodes, [
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri,
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri,
    ]);
  }
  const pollutedExec = await executableFixture({
    mutate: () => {},
    sourceEntryOverride: pollutedEntry,
  });
  try {
    const result = await runExecutable(pollutedExec.argv);
    assert.equal(result.code, 3, result.stderr);
    assert.match(result.stderr, /ITX promotion gate BLOCK: .*blocked=MAJOR_STOP_INTEGRITY:7,MAJOR_STOP_INTEGRITY:9/u);
    const receipt = JSON.parse(await readFile(pollutedExec.files.output, "utf8"));
    assert.equal(receipt.status, "BLOCK");
    assert.deepEqual(receipt.blockedCheckIds, ["MAJOR_STOP_INTEGRITY:7", "MAJOR_STOP_INTEGRITY:9"]);
  } finally {
    await rm(pollutedExec.dir, { recursive: true, force: true });
  }
});

test("주요역 가드: 알 수 없는 방향·역순 정차·stopSequenceSet 누락/손상은 fail-closed로 차단한다", () => {
  const cases = [
    [
      "unknown direction",
      ({ sets }) => { sets["8"].stopSequenceSet[0] = ["8", "2001", "sideways", [YONGSAN, BAEKYANGRI, NAMCHUNCHEON]]; },
      ITX_MAJOR_STOP_GUARD_REASON_CODES.unknownDirectionAtBaekyangri,
    ],
    [
      "up reversed order (남춘천 before 백양리)",
      ({ sets }) => { sets["8"].stopSequenceSet[0] = ["8", "2001", "up", [YONGSAN, NAMCHUNCHEON, BAEKYANGRI, CHUNCHEON]]; },
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingNamchuncheonAfterBaekyangri,
    ],
    [
      "down reversed order (가평 before 백양리)",
      ({ sets }) => { sets["8"].stopSequenceSet[0] = ["8", "2002", "down", [CHUNCHEON, GAPYEONG, BAEKYANGRI, YONGSAN]]; },
      ITX_MAJOR_STOP_GUARD_REASON_CODES.missingGapyeongAfterBaekyangri,
    ],
    [
      "malformed stopSequenceSet entry",
      ({ sets }) => { sets["8"].stopSequenceSet[0] = ["8", "2001", "up"]; },
      ITX_MAJOR_STOP_GUARD_REASON_CODES.sequenceInvalid,
    ],
    [
      "missing stopSequenceSet",
      ({ sets }) => { delete sets["8"].stopSequenceSet; },
      ITX_MAJOR_STOP_GUARD_REASON_CODES.sequenceMissing,
    ],
  ];
  for (const [label, mutate, expectedReason] of cases) {
    const candidate = snapshot("candidate", { mutate });
    const checks = evaluateItxMajorStopGuard({ policy: POLICY, candidate });
    const day8 = checks.find(({ dayCd }) => dayCd === "8");
    assert.equal(day8.status, "BLOCK", label);
    assert.ok(day8.observed.reasonCodes.includes(expectedReason), label);
  }
});
