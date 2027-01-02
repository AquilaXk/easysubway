import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  AccessibilityMeasureError,
  DEFAULT_CANONICAL_PACK_PATH,
  DEFAULT_ROUTE_EDGE_INPUT_PATH,
  LIVE_FEED_OPERATOR_IDS,
  classifyStationAccessibilityState,
  measureAccessibilityFailClosed503,
  measureAccessibilityFailClosedFromFiles,
} from "./measure-accessibility-fail-closed-503.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT_PATH = fileURLToPath(new URL("./measure-accessibility-fail-closed-503.mjs", import.meta.url));

function buildSyntheticPack() {
  // 4개 역(동일 권역):
  // s1(seoul-metro): 엘리베이터 설치(정적 확인, 라이브 피드 대상 운영자)
  // s2(seoul-metro): 엘리베이터 설치(환승 허브, 라이브 피드 대상 운영자)
  // s3(korail): 시설 정보 없음(NO_DATA)
  // s4(busan-transportation): 엘리베이터 미설치 확정(NOT_INSTALLED만 존재)
  return {
    packs: [
      {
        id: "synthetic",
        stations: [
          { id: "s1", nameKo: "역1", region: "수도권" },
          { id: "s2", nameKo: "역2", region: "수도권" },
          { id: "s3", nameKo: "역3", region: "수도권" },
          { id: "s4", nameKo: "역4", region: "수도권" },
        ],
        operators: [
          { id: "seoul-metro", nameKo: "서울교통공사" },
          { id: "korail", nameKo: "코레일" },
        ],
        lines: [
          { id: "l1", operatorId: "seoul-metro", nameKo: "1호선" },
          { id: "l2", operatorId: "korail", nameKo: "경의선" },
        ],
        stationLines: [
          { stationId: "s1", lineId: "l1" },
          { stationId: "s2", lineId: "l1" },
          { stationId: "s2", lineId: "l2" },
          { stationId: "s3", lineId: "l2" },
          { stationId: "s4", lineId: "l1" },
        ],
        facilities: [
          {
            id: "fac-s1-elev",
            stationId: "s1",
            type: "ELEVATOR",
            installationStatus: "INSTALLED",
            operationalStatus: "UNKNOWN",
            sourceId: "seoul-metro-accessibility",
          },
          {
            id: "fac-s2-elev",
            stationId: "s2",
            type: "ELEVATOR",
            installationStatus: "INSTALLED",
            operationalStatus: "UNKNOWN",
            sourceId: "seoul-metro-accessibility",
          },
          {
            id: "fac-s4-elev-absent",
            stationId: "s4",
            type: "ELEVATOR",
            installationStatus: "NOT_INSTALLED",
            operationalStatus: "UNKNOWN",
            sourceId: "kric-station-convenience-standard",
          },
        ],
        stationFacilityEvidence: [
          { stationId: "s1", lineId: "l1", facilityType: "ELEVATOR", evidenceKind: "EXISTS" },
          { stationId: "s2", lineId: "l1", facilityType: "ELEVATOR", evidenceKind: "EXISTS" },
          { stationId: "s4", lineId: "l1", facilityType: "ELEVATOR", evidenceKind: "NOT_EXISTS" },
        ],
        networkEdges: [
          { fromNodeId: "s1:l1", toNodeId: "s2:l1", edgeType: "RIDE" },
          { fromNodeId: "s2:l1", toNodeId: "s1:l1", edgeType: "RIDE" },
          { fromNodeId: "s2:l2", toNodeId: "s3:l2", edgeType: "RIDE" },
          { fromNodeId: "s3:l2", toNodeId: "s2:l2", edgeType: "RIDE" },
          { fromNodeId: "s2:l1", toNodeId: "s4:l1", edgeType: "RIDE" },
          { fromNodeId: "s4:l1", toNodeId: "s2:l1", edgeType: "RIDE" },
        ],
        transferRules: [
          { fromStationId: "s2", fromLineId: "l1", toStationId: "s2", toLineId: "l2" },
          { fromStationId: "s2", fromLineId: "l2", toStationId: "s2", toLineId: "l1" },
        ],
        stationPathwayEdges: [
          { id: "pe-1", includesStairs: false, requiresElevator: true, requiresFacilityId: null, accessibilityStatus: "UNKNOWN" },
        ],
      },
    ],
  };
}

test("classifyStationAccessibilityState는 정보없음(NO_DATA), 미설치 확정(NOT_INSTALLED), 고장 확정(CONFIRMED_OUTAGE), 정적 설치·실시간 미확인 상태를 엄격히 구분한다", () => {
  assert.equal(
    classifyStationAccessibilityState({
      installedElevatorCount: 0,
      notInstalledElevatorCount: 0,
      confirmedOutageElevatorCount: 0,
    }).classification,
    "NO_DATA_UNCOVERED",
  );
  assert.equal(
    classifyStationAccessibilityState({
      installedElevatorCount: 0,
      notInstalledElevatorCount: 1,
      confirmedOutageElevatorCount: 0,
    }).classification,
    "NOT_INSTALLED_CONFIRMED",
  );
  assert.equal(
    classifyStationAccessibilityState({
      installedElevatorCount: 1,
      notInstalledElevatorCount: 0,
      confirmedOutageElevatorCount: 1,
    }).classification,
    "CONFIRMED_OUTAGE",
  );
  assert.equal(
    classifyStationAccessibilityState({
      installedElevatorCount: 2,
      notInstalledElevatorCount: 0,
      confirmedOutageElevatorCount: 0,
    }).classification,
    "STATIC_INSTALLED_OPERATIONAL_UNKNOWN",
  );
});

test("measureAccessibilityFailClosed503는 합성 그래프에서 정보없음 503과 고장 확정 422/우회 대상을 섞지 않고 정확히 집계한다", () => {
  const pack = buildSyntheticPack();
  const result = measureAccessibilityFailClosed503({
    canonicalPack: pack,
    routeEdges: [{ edgeId: "e1", edgeType: "IN_STATION_TRANSFER", facilityId: null }],
    confirmedOutageStationIds: ["s1"],
    outageSensitivityRates: [0.01, 0.05],
  });

  assert.equal(result.coverageBaseline.totalStations, 4);
  assert.equal(result.coverageBaseline.stationsWithAnyFacility, 3);
  assert.equal(result.coverageBaseline.stationsWithInstalledElevator, 2);
  assert.equal(result.coverageBaseline.stationsWithoutInstalledElevator, 2);
  assert.equal(result.stationBreakdown.NO_DATA_UNCOVERED, 1);
  assert.equal(result.stationBreakdown.NOT_INSTALLED_CONFIRMED, 1);
  assert.equal(result.stationBreakdown.CONFIRMED_OUTAGE, 1);
  assert.equal(result.stationBreakdown.STATIC_INSTALLED_OPERATIONAL_UNKNOWN, 1);

  // 동일 권역 O/D 총 4*3 = 12쌍.
  // s3(NO_DATA)를 출발 또는 도착으로 포함하는 쌍은 6쌍 -> 503 (50.00%).
  // s1(CONFIRMED_OUTAGE)을 포함하되 NO_DATA가 아닌 쌍: (s1,s2),(s2,s1),(s1,s4),(s4,s1) = 4쌍 -> 고장 확정 영향(422/우회), 503 아님.
  // s4(NOT_INSTALLED_CONFIRMED)만 포함하고 NO_DATA·CONFIRMED_OUTAGE가 아닌 쌍: (s2,s4),(s4,s2) = 2쌍 -> 미설치 확정(422), 503 아님.
  assert.equal(result.models.staticStationFailClosed.odEndpoints.totalPairs, 12);
  assert.equal(result.models.staticStationFailClosed.odEndpoints.http503NoDataPairs, 6);
  assert.equal(result.models.staticStationFailClosed.odEndpoints.confirmedOutageNon503Pairs, 4);
  assert.equal(result.models.staticStationFailClosed.odEndpoints.notInstalledConfirmedNon503Pairs, 2);
  assert.equal(result.models.staticStationFailClosed.odEndpoints.passPairs, 0);

  // 최단 경로 모델에서도 s1<->s3는 s3(NO_DATA) 포함 -> 503, (s2,s4)는 통과/미설치(503 아님).
  assert.equal(result.models.staticStationFailClosed.shortestPathWithTransfers.totalReachablePairs, 12);
  assert.equal(result.models.staticStationFailClosed.shortestPathWithTransfers.http503NoDataPairs, 6);

  // 라이브 피드 범위 모델: s3(korail only)는 라이브 피드 미커버 -> NO_DATA 503.
  assert.deepEqual(LIVE_FEED_OPERATOR_IDS, ["seoul-metro"]);
  assert.equal(result.models.liveFeedOperatorFailClosed.stationsWithoutLiveFeed, 1);
  assert.equal(result.sensitivity.length, 2);
});

test("measureAccessibilityFailClosed503는 잘못된 입력과 상한 초과를 Fail-Closed로 거부한다", () => {
  assert.throws(
    () => measureAccessibilityFailClosed503({ canonicalPack: null }),
    (err) => err instanceof AccessibilityMeasureError && err.code === "E_ACCESSIBILITY_MEASURE_INVALID_INPUT",
  );
  assert.throws(
    () =>
      measureAccessibilityFailClosed503({
        canonicalPack: buildSyntheticPack(),
        outageSensitivityRates: [1.5],
      }),
    (err) => err instanceof AccessibilityMeasureError && err.code === "E_ACCESSIBILITY_MEASURE_INVALID_INPUT",
  );
  const dir = mkdtempSync(path.join(tmpdir(), "a11y-measure-"));
  try {
    const missingPath = path.join(dir, "missing.json");
    assert.throws(
      () => measureAccessibilityFailClosedFromFiles({ canonicalPackPath: missingPath }),
      (err) => err instanceof AccessibilityMeasureError && err.code === "E_ACCESSIBILITY_MEASURE_IO",
    );
    const hugePath = path.join(dir, "oversized.json");
    writeFileSync(hugePath, "{}", "utf8");
    assert.throws(
      () => measureAccessibilityFailClosedFromFiles({ canonicalPackPath: hugePath, maxBytes: 1 }),
      (err) => err instanceof AccessibilityMeasureError && err.code === "E_ACCESSIBILITY_MEASURE_LIMIT",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("실제 전국 데이터팩에서 62.1% 기준 출처(586/943)와 503 빈도를 결정적으로 실측한다", () => {
  const report = measureAccessibilityFailClosedFromFiles({
    canonicalPackPath: path.join(REPO_ROOT, DEFAULT_CANONICAL_PACK_PATH),
    routeEdgeInputPath: path.join(REPO_ROOT, DEFAULT_ROUTE_EDGE_INPUT_PATH),
  });

  assert.equal(report.coverageBaseline.totalStations, 943);
  assert.equal(report.coverageBaseline.stationsWithAnyFacility, 586);
  assert.equal(report.coverageBaseline.anyFacilityCoveragePercent, 62.14);
  assert.equal(report.coverageBaseline.stationsWithInstalledElevator, 585);
  assert.equal(report.coverageBaseline.installedElevatorCoveragePercent, 62.04);
  assert.equal(report.coverageBaseline.staticOperationalUnknownFacilities, 5221);
  assert.equal(report.coverageBaseline.staticConfirmedOutageFacilities, 0);
  assert.equal(report.coverageBaseline.smrtElevBoundFacilities, 0);
  assert.equal(report.coverageBaseline.routeEdgesWithFacilityId, 0);

  // 수도권 657역 중 정적 엘리베이터 미보유 312역 -> O/D 기준 503 빈도 > 70%
  assert.equal(report.byRegion["수도권"].totalStations, 657);
  assert.equal(report.byRegion["수도권"].stationsWithInstalledElevator, 345);
  assert.ok(report.models.staticStationFailClosed.odEndpoints.http503NoDataRatio > 0.6);
  assert.ok(report.models.liveFeedOperatorFailClosed.odEndpoints.http503NoDataRatio > 0.8);

  // CLI JSON 출력 검증
  const stdout = execFileSync(process.execPath, [SCRIPT_PATH, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.coverageBaseline.totalStations, 943);
  assert.equal(parsed.coverageBaseline.stationsWithAnyFacility, 586);
});
