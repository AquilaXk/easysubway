// 전국 후보 공식 노선 시간표·지역/광주 보존 시간표 통합·외부 정차시각 마무리.

import {
  KRIC_ESCALATOR_SOURCE_ID,
  KRIC_STANDARD_SOURCE_ID,
} from "./kric-standard-facilities.mjs";
import { buildNationwideAssemblyInputs } from "./nationwide-assembly-binding.mjs";
import { routeEdgeSha256 } from "../evaluate-route-accessibility-edges.mjs";
import { outOfStationTransferNetworkEdges } from "../build-datapack.mjs";
import {
  HOLIDAYS_2026_2027,
  materializeIncheonTimetable,
} from "../materialize-incheon-timetable.mjs";
import { buildNationwidePlatformInfoMap } from "./nationwide-platform-resolver.mjs";
import { isOfficialToiletSourceAdmitted } from "./kric-official-platform-info.mjs";
import {
  RETAINED_KASI_CALENDAR_WINDOW,
  holidayCalendarViolations,
  integrateRegionalTimetables,
  retainedKasiHolidayDates,
} from "./regional-timetable-integrator.mjs";
import {
  EXTERNAL_STOP_TIMES_KEY,
  buildExternalStopTimesArtifact,
} from "./external-stop-times.mjs";
import {
  CAPITAL_TIMETABLE_SOURCE_ID,
  buildCapitalOfficialTimetable,
  removeLine4PilotTimetable,
} from "./capital-official-timetable.mjs";
import {
  KORAIL_TIMETABLE_EVIDENCE_KEY,
  KORAIL_TIMETABLE_SERVICE_ID_PREFIX,
  KORAIL_TIMETABLE_TRIP_ID_PREFIX,
  kricKorailOfficialTimetable,
} from "./kric-korail-timetable.mjs";
import {
  STATION_LINES_SERVICE_ID_PREFIX,
  STATION_LINES_TIMETABLE_SOURCE_ID,
  STATION_LINES_TRIP_ID_PREFIX,
  kricStationLinesOfficialTimetable,
} from "./kric-station-lines-timetable.mjs";
import { materializeOfficialLineTimetables } from "./official-line-timetable.mjs";
import { materializeKorailTimetable } from "../materialize-korail-timetable.mjs";
import { buildRetainedGwangjuScheduleTables } from "../materialize-gwangju-timetable.mjs";
import { duplicateDepartureGroups } from "./timetable-duplicate-departures.mjs";
import {
  RETAINED_GWANGJU_PROJECTION_SOURCE_ID,
  buildRetainedDaejeonScheduleTables,
} from "./kric-retained-gwangju-projection.mjs";
import {
  exactInventorySource,
  fanInHead,
  MEASURED_TRANSFER_SOURCE_ID,
  policyBasisAt,
  rematerializeIncheonAccessibilityIntoFixture,
  requiredInstant,
} from "./nationwide-candidate-snapshots.mjs";
import { formatPlatformInfo } from "./nationwide-candidate-accessibility.mjs";
import { packOutOfStationTransferLinks } from "./nationwide-candidate-transfers.mjs";
import { applyLineEnglishNamesToPack } from "./line-i18n-names.mjs";
import { applyStationI18nNamesToPack } from "./station-i18n-names.mjs";

// 팩 JSON 밖 결정적 gzip 파일로 싣는 공식 원천 시간표. trip이 원천 공통 provenance와 행 hash를 가진 원천만 둔다.
const EXTERNAL_TIMETABLE_SOURCE_IDS = Object.freeze([
  CAPITAL_TIMETABLE_SOURCE_ID,
  "incheon-line1-train-timetable",
  "incheon-line2-train-timetable",
  STATION_LINES_TIMETABLE_SOURCE_ID,
  "busan-transportation-timetable",
  "daegu-line1-train-timetable",
  "daegu-line2-train-timetable",
  "daegu-line3-train-timetable",
]);
// #903: 코레일 6개 노선·역별 API 5개 노선의 노선별 적재 요약과 격리 행.
export const OFFICIAL_LINE_TIMETABLE_REPORT_PATH = "tools/datapack/release/nationwide-official-line-timetable-report.json";
// 공용 적재기 운행 달력과 격리 상한(수도권과 같은 값).
const OFFICIAL_LINE_CALENDAR = Object.freeze({
  startDate: RETAINED_KASI_CALENDAR_WINDOW.startDate,
  endDate: RETAINED_KASI_CALENDAR_WINDOW.endDate,
  maxQuarantineRatio: 0.05,
});

export const REGIONAL_TIMETABLE_QUARANTINE_PATH = "tools/datapack/release/nationwide-regional-timetable-quarantine.json";

export function initializeNationwidePackAndOfficialTimetables({
  baseFixture, targets, stationPathwayNodes, stationPathwayEdges, transferRules,
  outOfStationTransferLinks, rides, incheonTopology, incheonTopologySnapshotId,
  incheonLine1, incheonLine2, incheonAccessibility, capitalTimetable, korailTimetable, stationLinesTimetable,
  daegyeongTimetable, sourceInventory, snapshots, evaluatedAt, stationI18nSnapshot,
}) {
  const nationwideFixture = structuredClone(baseFixture);
  const nationwidePack = nationwideFixture.packs[0];
  nationwidePack.coverageLineOperatorScopes = targets.activeLineScopes;
  nationwidePack.stationPathwayNodes = stationPathwayNodes;
  nationwidePack.stationPathwayEdges = stationPathwayEdges;
  nationwidePack.transferRules = transferRules;
  nationwidePack.outOfStationTransferLinks = packOutOfStationTransferLinks(outOfStationTransferLinks);
  nationwidePack.networkEdges = rides;

  const outOfStationNetworkEdgesList = outOfStationTransferNetworkEdges(nationwidePack);
  const outOfStationEdges = outOfStationNetworkEdgesList.map((edge) => {
    const normalized = {
      edgeId: edge.id,
      edgeType: edge.edgeType,
      fromNodeId: edge.fromNodeId,
      toNodeId: edge.toNodeId,
      durationSeconds: edge.durationSeconds ?? 0,
      distanceMeters: edge.distanceMeters ?? 0,
      servicePattern: "",
      serviceClass: "SUBWAY",
    };
    return { ...normalized, edgeSha256: routeEdgeSha256(normalized) };
  });

  const incheonSourceIds = new Set(["incheon-line1-train-timetable", "incheon-line2-train-timetable"]);
  nationwidePack.sourceInventory = (baseFixture.packs[0].sourceInventory ?? []).filter((s) => !incheonSourceIds.has(s.id));
  nationwidePack.serviceCalendars = (baseFixture.packs[0].serviceCalendars ?? []).filter((c) => !c.serviceId.startsWith("incheon-line"));
  nationwidePack.serviceCalendarDates = (baseFixture.packs[0].serviceCalendarDates ?? []).filter((d) => !d.serviceId.startsWith("incheon-line"));
  nationwidePack.transitRoutes = (baseFixture.packs[0].transitRoutes ?? []).filter((r) => !r.id.startsWith("route-incheon-"));
  nationwidePack.transitTrips = (baseFixture.packs[0].transitTrips ?? []).filter((t) => !t.id.startsWith("trip-incheon-"));
  nationwidePack.transitStopTimes = (baseFixture.packs[0].transitStopTimes ?? []).filter((st) => !st.tripId.startsWith("trip-incheon-"));
  nationwidePack.stationCarDoorHints = baseFixture.packs[0].stationCarDoorHints ?? [];
  // #899: 4호선 pilot(상록수·사당 2정차)은 아래 수도권 공식 시간표(4호선 전 노선)로 교체한다.
  Object.assign(nationwidePack, removeLine4PilotTimetable(nationwidePack));

  const incheonNow = new Date(Math.max(Date.parse(incheonLine1.capturedAt), Date.parse(incheonLine2.capturedAt)) + 1000);
  let materializedFixture = materializeIncheonTimetable({
    baseFixture: nationwideFixture,
    topologySnapshot: { ...incheonTopology, snapshotId: incheonTopologySnapshotId },
    timetableSnapshots: { 1: incheonLine1, 2: incheonLine2 },
    inventory: sourceInventory,
    now: incheonNow,
  });

  if (incheonAccessibility) {
    materializedFixture = rematerializeIncheonAccessibilityIntoFixture({
      materializedFixture,
      incheonAccessibility,
      incheonTopology,
      incheonTopologySnapshotId,
      sourceInventory,
      evaluatedAt,
    });
  }

  const finalPack = materializedFixture.packs[0];

  // #899: 수도권 공식 시간표(정차 순서를 명시한 노선)를 싣는다. 역 미매칭·노선 trip 0·격리 상한 초과는 실패한다.
  const capitalSchedule = buildCapitalOfficialTimetable({
    pack: finalPack,
    snapshot: capitalTimetable,
    inventorySource: exactInventorySource(sourceInventory, CAPITAL_TIMETABLE_SOURCE_ID),
    holidayDates: HOLIDAYS_2026_2027,
  });
  for (const [table, rows] of Object.entries(capitalSchedule.tables)) finalPack[table] = [...finalPack[table], ...rows];
  if (finalPack.sourceInventory.some(({ id }) => id === CAPITAL_TIMETABLE_SOURCE_ID)) {
    throw new Error(`nationwide candidate pack source already exists: ${CAPITAL_TIMETABLE_SOURCE_ID}`);
  }
  finalPack.sourceInventory.push(capitalSchedule.packSource);

  // #903: 코레일 6개 노선(파일 900 역별 행 재구성)과 KRIC 역별 API 5개 노선을 같은 공용 적재기로 싣는다.
  // 역 미매칭·노선 trip 0·운행일 종류 누락·격리 상한 초과·급행 고정 집합 불일치는 실패한다.
  const kricSource = exactInventorySource(sourceInventory, CAPITAL_TIMETABLE_SOURCE_ID);
  const korailEvidence = kricSource[KORAIL_TIMETABLE_EVIDENCE_KEY];
  const korailInput = kricKorailOfficialTimetable(korailTimetable, { observedAt: korailEvidence.observedAt });
  const stationLinesSource = exactInventorySource(sourceInventory, STATION_LINES_TIMETABLE_SOURCE_ID);
  const stationLinesInput = kricStationLinesOfficialTimetable(stationLinesTimetable, stationLinesSource.scheduleAdmissionEvidence);
  const officialLineResults = [
    ["korail", korailInput, KORAIL_TIMETABLE_SERVICE_ID_PREFIX, KORAIL_TIMETABLE_TRIP_ID_PREFIX],
    ["stationLines", stationLinesInput, STATION_LINES_SERVICE_ID_PREFIX, STATION_LINES_TRIP_ID_PREFIX],
  ].map(([name, { provider, lineBindings }, serviceIdPrefix, tripIdPrefix]) => {
    const { quarantine, lineSummaries, ...tables } = materializeOfficialLineTimetables({
      pack: finalPack, provider, lineBindings, serviceIdPrefix, tripIdPrefix, holidayDates: HOLIDAYS_2026_2027, ...OFFICIAL_LINE_CALENDAR,
    });
    for (const [table, rows] of Object.entries(tables)) finalPack[table] = [...finalPack[table], ...rows];
    return { name, provider, quarantine, lineSummaries };
  });
  // 코레일 projection은 수도권과 같은 원천·같은 관측이다: 팩 원천 항목 하나에 노선 범위를 합친다.
  if (korailEvidence.observedAt !== capitalSchedule.packSource.updatedAt) {
    throw new Error("nationwide candidate korail timetable observation differs from the capital observation of the same source");
  }
  for (const field of ["regionIds", "operatorIds", "lineIds"]) {
    capitalSchedule.packSource.coverageScope[field] = [...new Set([...capitalSchedule.packSource.coverageScope[field], ...korailEvidence.coverageScope[field]])]
      .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  }
  if (finalPack.sourceInventory.some(({ id }) => id === STATION_LINES_TIMETABLE_SOURCE_ID)) {
    throw new Error(`nationwide candidate pack source already exists: ${STATION_LINES_TIMETABLE_SOURCE_ID}`);
  }
  finalPack.sourceInventory.push({
    id: STATION_LINES_TIMETABLE_SOURCE_ID, owner: stationLinesSource.owner, url: stationLinesSource.datasetUrl,
    license: stationLinesSource.license.name, licenseStatus: "redistributable", redistributionAllowed: true,
    updateFrequency: stationLinesSource.updateFrequency, updatedAt: stationLinesTimetable.collectedAt,
    fields: ["service_calendar", "trip", "stop_time"], coverageScope: structuredClone(stationLinesSource.coverageScope),
  });
  const officialLineTimetableReport = {
    schemaVersion: 1,
    artifactKind: "datapack-official-line-timetable-report",
    issue: "https://github.com/AquilaXk/easysubway-data/issues/903",
    sources: officialLineResults.map(({ name, provider, quarantine, lineSummaries }) => ({
      name, sourceId: provider.sourceId, snapshotId: provider.sourceSnapshotId, rawSha256: provider.rawSha256,
      recordsSha256: provider.recordsSha256, observedAt: provider.observedAt, lines: lineSummaries,
      summary: { lineCount: lineSummaries.length, admittedTripCount: lineSummaries.reduce((sum, line) => sum + line.admittedTripCount, 0),
        quarantinedCount: quarantine.length },
      rows: quarantine,
    })),
  };

  // #903: 대경선(코레일 광역전철 계획 시각표)을 승인 snapshot 그대로 싣는다(부모 topology·원장 결속은 materializer가 검증).
  Object.assign(finalPack, materializeKorailTimetable({
    pack: finalPack, snapshot: daegyeongTimetable, inventory: sourceInventory, ledger: snapshots, now: new Date(evaluatedAt),
  }));
  applyLineEnglishNamesToPack(finalPack);
  applyStationI18nNamesToPack(finalPack, stationI18nSnapshot);

  return {
    materializedFixture,
    finalPack,
    outOfStationEdges,
    capitalSchedule,
    officialLineTimetableReport,
  };
}

function buildPackSourceEntry(source, updatedAt) {
  const coverageScope = structuredClone(source.coverageScope);
  if (source.id === "molit-railway-transfer-movement") {
    delete coverageScope.mappingStatus;
    coverageScope.regionIds = ["busan", "daegu"];
    coverageScope.operatorIds = ["busan-transportation", "daegu-transportation"];
    coverageScope.sourceDomains = ["indoor_movement_paths"];
  }
  return {
    id: source.id,
    owner: source.owner,
    url: source.datasetUrl,
    license: source.license.name,
    licenseStatus: "redistributable",
    redistributionAllowed: true,
    updateFrequency: source.updateFrequency,
    updatedAt,
    fields: [...source.fieldsProvided],
    coverageScope,
  };
}

export async function integrateRegionalAndRetainedGwangjuTimetables({
  finalPack, sourceInventory, fanIn, read, busanTimetable, busanAccessibility,
  daeguTimetable1, daeguTimetable2, daeguTimetable3, daeguAccessibility,
  daejeonTimetable, daejeonRetainedRecords, daejeonAccessibility, gwangjuAccessibility,
  gwangjuTimetable, gwangjuRetainedRecords,
}) {
  const regionalSchedule = integrateRegionalTimetables({
    finalPack,
    // #919: 공휴일은 KASI 특일 정보 기준 목록(fetch-kasi 테스트가 2026·2027년 원문과 같음을 고정)이다.
    holidayDates: HOLIDAYS_2026_2027,
    busanTimetable,
    busanAccessibility,
    daeguTimetable1,
    daeguTimetable2,
    daeguTimetable3,
    daeguAccessibility,
    daejeonTimetable: null,
    daejeonAccessibility,
    gwangjuTimetable: null,
    gwangjuAccessibility,
  });

  finalPack.transitRoutes = regionalSchedule.transitRoutes;
  finalPack.transitTrips = regionalSchedule.transitTrips;
  finalPack.transitStopTimes = regionalSchedule.transitStopTimes;
  finalPack.serviceCalendars = regionalSchedule.serviceCalendars;
  finalPack.serviceCalendarDates = regionalSchedule.serviceCalendarDates;

  const daejeonSchedule = buildRetainedDaejeonScheduleTables({
    records: daejeonRetainedRecords,
    retainedEvidence: daejeonTimetable.retainedEvidence,
    finalPack,
  });
  for (const table of ["transitTrips", "transitStopTimes"]) {
    finalPack[table] = [...finalPack[table], ...daejeonSchedule[table]];
  }

  // #913: 광주 1호선 route·trip·stop_time·달력은 KRIC 보관본 계약(원장 head)과 projection 행으로 만든다.
  const gwangjuTopologyEvidence = exactInventorySource(sourceInventory, "gwangju-transportation-route-topology").topologyAdmissionEvidence;
  const gwangjuTopologyHead = fanInHead(fanIn, "gwangju-transportation-route-topology");
  if (gwangjuTopologyEvidence?.snapshotId !== gwangjuTopologyHead.snapshotId
    || gwangjuTopologyEvidence.snapshotPath !== `tools/datapack/sources/${gwangjuTopologyHead.snapshotId}.json`) {
    throw new Error("nationwide candidate Gwangju topology evidence does not match the fan-in head");
  }
  const gwangjuTopologySnapshot = JSON.parse(await read(gwangjuTopologyEvidence.snapshotPath));
  if (gwangjuTopologySnapshot.contentSha256 !== gwangjuTopologyHead.contentSha256) {
    throw new Error("nationwide candidate Gwangju topology snapshot does not match the fan-in head");
  }
  const gwangjuSchedule = buildRetainedGwangjuScheduleTables({
    records: gwangjuRetainedRecords,
    contract: gwangjuTimetable.contract,
    retainedEvidence: gwangjuTimetable.retainedEvidence,
    topologySnapshot: gwangjuTopologySnapshot,
    packStationIds: new Set(finalPack.stationLines.filter(({ lineId }) => lineId === "line-e57a361e8892").map(({ stationId }) => stationId)),
  });
  for (const table of ["transitRoutes", "transitTrips", "transitStopTimes", "serviceCalendars", "serviceCalendarDates"]) {
    finalPack[table] = [...finalPack[table], ...gwangjuSchedule[table]];
  }
  const holidayCalendarRows = holidayCalendarViolations({ ...finalPack, holidayDates: retainedKasiHolidayDates() });
  if (holidayCalendarRows.length > 0) {
    const routes = [...new Set(holidayCalendarRows.map(({ routeId }) => routeId))];
    throw new Error(`nationwide candidate public-holiday calendar violations: ${holidayCalendarRows.length} rows on ${routes.length} routes (${routes.slice(0, 5).join(", ")})`);
  }
  // 광주·대전 보관본은 수도권·코레일과 같은 원천(kric-nationwide-timetable-file)이다: 팩 원천 항목 하나에 노선 범위를 합친다.
  const kricPackSources = finalPack.sourceInventory.filter(({ id }) => id === RETAINED_GWANGJU_PROJECTION_SOURCE_ID);
  if (kricPackSources.length !== 1) throw new Error("nationwide candidate KRIC timetable pack source is missing or ambiguous");
  for (const [label, topologySourceId] of [
    ["Gwangju", "gwangju-transportation-route-topology"],
    ["Daejeon", "daejeon-station-distance-fare"],
  ]) {
    const topologySource = exactInventorySource(sourceInventory, topologySourceId);
    for (const field of ["regionIds", "operatorIds", "lineIds"]) {
      if (!Array.isArray(topologySource.coverageScope?.[field])) throw new Error(`nationwide candidate ${label} coverage ${field} is missing`);
      kricPackSources[0].coverageScope[field] = [...new Set([...kricPackSources[0].coverageScope[field],
        ...topologySource.coverageScope[field]])].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    }
  }

  // #920: 모든 시간표 원천을 합친 뒤 같은 달력에서 (노선, 역, 출발 시각, 다음 역, 종착역)이 같은 trip이 있으면 후보를 만들지 않는다.
  const duplicateDepartures = duplicateDepartureGroups(finalPack);
  if (duplicateDepartures.length > 0) {
    const tripIds = [...new Set(duplicateDepartures.flatMap(({ tripIds: ids }) => ids))];
    throw new Error(`nationwide candidate has duplicate trip departures: ${duplicateDepartures.length} groups (${tripIds.slice(0, 6).join(", ")})`);
  }

  // #855: 대전·광주 원천은 KRIC 열차별 운행정보 보관본을 쓰며, 시각 역전 행·승객 정차 2개 미만 묶음 등은 격리 증거로 남긴다.
  const timetableQuarantine = [
    ...regionalSchedule.regionalTimetableQuarantine,
    ...daejeonSchedule.nonRoutableGroups.map(({ identity, records, reason }) => ({
      sourceId: RETAINED_GWANGJU_PROJECTION_SOURCE_ID, sourceSnapshotId: daejeonTimetable.retainedSnapshotId,
      trainNumber: identity.trainNumber, weekdayType: identity.weekdayType,
      originStationName: identity.originStationName, destinationStationName: identity.destinationStationName,
      sourceRowNumbers: records.map(({ sourceRowNumber }) => sourceRowNumber), reason,
    })),
    // #913: 보관본 열차 묶음 중 승객 정차가 2개 미만인 묶음(차량기지 출입 등)은 trip으로 만들지 않고 여기 남긴다.
    ...gwangjuSchedule.nonRoutableGroups.map(({ identity, records, reason }) => ({
      sourceId: RETAINED_GWANGJU_PROJECTION_SOURCE_ID, sourceSnapshotId: gwangjuTimetable.retainedSnapshotId,
      trainNumber: identity.trainNumber, weekdayType: identity.weekdayType,
      originStationName: identity.originStationName, destinationStationName: identity.destinationStationName,
      sourceRowNumbers: records.map(({ sourceRowNumber }) => sourceRowNumber), reason,
    })),
    // 계약 달력 창 안에 운행일이 없는 서비스(예: 명절 기간이 없는 창의 명절 시각표)의 trip은 운행하지 않으므로 싣지 않는다.
    ...gwangjuSchedule.inactiveServiceTrips.map(({ id, serviceId, trainNo }) => ({
      sourceId: RETAINED_GWANGJU_PROJECTION_SOURCE_ID, sourceSnapshotId: gwangjuTimetable.retainedSnapshotId,
      tripId: id, serviceId, trainNumber: trainNo, reason: "SERVICE_NOT_ACTIVE_IN_WINDOW",
    })),
  ];
  const timetableQuarantineByReason = {};
  for (const { reason } of timetableQuarantine) {
    timetableQuarantineByReason[reason] = (timetableQuarantineByReason[reason] ?? 0) + 1;
  }
  return {
    schemaVersion: 1,
    artifactKind: "datapack-regional-timetable-quarantine",
    issue: "https://github.com/AquilaXk/easysubway-data/issues/855",
    contract: {
      stopTime: "원천 시각 하나인 정차는 arrivalSeconds = departureSeconds = 원천 값. 원천 시각이 없는 정차(종착역 도착)는 만들지 않는다.",
      references: [
        "tools/datapack/schema/catalog-schema.sql transit_stop_times arrival_seconds NOT NULL, arrival_seconds <= departure_seconds",
        "tools/datapack/reconstruct-transit-trips.mjs arrivalSeconds ?? departureSeconds",
      ],
    },
    sources: [
      { sourceId: RETAINED_GWANGJU_PROJECTION_SOURCE_ID, sourceSnapshotId: gwangjuTimetable.retainedSnapshotId,
        rawSha256: gwangjuTimetable.retainedEvidence.rawSha256 },
    ].map((source) => {
      const sourceTripIds = new Set(
        finalPack.transitTrips
          .filter(({ sourceId, sourceSnapshotId }) => sourceId === source.sourceId
            && (source.sourceSnapshotId === undefined || sourceSnapshotId === source.sourceSnapshotId))
          .map(({ id }) => id),
      );
      return {
        ...source,
        admittedStopTimeCount: finalPack.transitStopTimes.filter(({ tripId }) => sourceTripIds.has(tripId)).length,
        quarantinedCount: timetableQuarantine.filter(({ sourceId }) => sourceId === source.sourceId).length,
      };
    }),
    summary: {
      quarantinedCount: timetableQuarantine.length,
      byReason: timetableQuarantineByReason,
    },
    rows: timetableQuarantine,
  };
}

export function finalizeNationwidePackAndExternalStopTimes({
  materializedFixture, finalPack, sourceInventory, freshnessPolicy,
  busanAccessibility, busanTimetable, daeguAccessibility, daeguTimetable1, daeguTimetable2, daeguTimetable3,
  daejeonAccessibility, gwangjuAccessibility, molitTransferMeta,
  busanTransfer, measuredTransfer, kricEscalator, stationPathwayNodes, stationPathwayEdges,
  transferRules, outOfStationTransferLinks, rides, outOfStationEdges, platformInfoMap,
  officialPlatformInfoMap, basePackBytes, fanIn, overridesBytes,
}) {
  const regionalSourcesToAdd = [
    {
      id: "kric-station-platform",
      updatedAt: requiredInstant(exactInventorySource(sourceInventory, "kric-station-platform").observedDataUpdatedAt,
        "kric-station-platform observedDataUpdatedAt"),
    },
    ...(isOfficialToiletSourceAdmitted(sourceInventory)
      ? [{
          id: "kric-station-toilet",
          updatedAt: requiredInstant(exactInventorySource(sourceInventory, "kric-station-toilet").observedDataUpdatedAt,
            "kric-station-toilet observedDataUpdatedAt"),
        }]
      : []),
    { id: "busan-transportation-accessibility", updatedAt: busanAccessibility.capturedAt },
    { id: "busan-transportation-timetable", updatedAt: policyBasisAt({ policy: freshnessPolicy, sourceId: "busan-transportation-timetable", record: busanTimetable }) },
    { id: "daegu-transportation-accessibility", updatedAt: daeguAccessibility.capturedAt },
    { id: "daegu-line1-train-timetable", updatedAt: policyBasisAt({ policy: freshnessPolicy, sourceId: "daegu-line1-train-timetable", record: daeguTimetable1 }) },
    { id: "daegu-line2-train-timetable", updatedAt: policyBasisAt({ policy: freshnessPolicy, sourceId: "daegu-line2-train-timetable", record: daeguTimetable2 }) },
    { id: "daegu-line3-train-timetable", updatedAt: policyBasisAt({ policy: freshnessPolicy, sourceId: "daegu-line3-train-timetable", record: daeguTimetable3 }) },
    { id: "daejeon-transportation-accessibility", updatedAt: daejeonAccessibility.capturedAt },
    { id: "gwangju-transportation-accessibility", updatedAt: gwangjuAccessibility.capturedAt },
    { id: "molit-railway-transfer-movement", updatedAt: molitTransferMeta.capturedAt },
    // #872 S3: 부산 공식 환승 경로 행이 이 원천을 가리킨다(production pathway 계약: source_id는 팩 sourceInventory에 있어야 한다).
    { id: "busan-transportation-route-topology", updatedAt: busanTransfer.head.capturedAt },
    // #876: 실측 환승시간 원천을 시간 원천으로 인용하는 경로 행·규칙이 이 원천을 가리킨다.
    { id: MEASURED_TRANSFER_SOURCE_ID, updatedAt: measuredTransfer.row.capturedAt },
    // #3036: 에스컬레이터 시설·부재 증거 행이 이 원천을 가리킨다(build-datapack 출처 기록이 팩 원천 목록의 coverageScope를 쓴다).
    ...(kricEscalator ? [{ id: KRIC_ESCALATOR_SOURCE_ID, updatedAt: kricEscalator.snapshot.capturedAt }] : []),
  ];

  for (const item of regionalSourcesToAdd) {
    if (!finalPack.sourceInventory.some((s) => s.id === item.id)) {
      const source = sourceInventory.sources.find((s) => s.id === item.id);
      if (!source) throw new Error(`Source not found in inventory: ${item.id}`);
      finalPack.sourceInventory.push(buildPackSourceEntry(source, item.updatedAt));
    }
  }
  const kricStandardInventorySource = sourceInventory.sources.find((s) => s.id === KRIC_STANDARD_SOURCE_ID);
  const kricStandardPackSource = finalPack.sourceInventory.find((s) => s.id === KRIC_STANDARD_SOURCE_ID);
  if (kricStandardInventorySource?.coverageScope && kricStandardPackSource) {
    kricStandardPackSource.coverageScope = structuredClone(kricStandardInventorySource.coverageScope);
  }

  for (const transferSourceId of ["busan-transportation-route-topology", MEASURED_TRANSFER_SOURCE_ID]) {
    const transferPackSource = finalPack.sourceInventory.find(({ id }) => id === transferSourceId);
    const citingTables = [["station_pathway_edges", stationPathwayEdges], ["transfer_rules", transferRules]]
      .filter(([, rows]) => rows.some(({ sourceId }) => sourceId === transferPackSource.id))
      .map(([table]) => table);
    const transferDomains = exactInventorySource(sourceInventory, "seoul-metro-transfer-distance-duration").coverageScope?.sourceDomains;
    if (!Array.isArray(transferDomains) || transferDomains.length === 0) {
      throw new Error("nationwide candidate official transfer source domain is missing");
    }
    transferPackSource.fields = [...new Set([...transferPackSource.fields, ...citingTables])];
    transferPackSource.coverageScope.sourceDomains = [...new Set([...transferPackSource.coverageScope.sourceDomains, ...transferDomains])];
  }

  const defaultPlatformMap = buildNationwidePlatformInfoMap(finalPack);
  finalPack.stationLines = finalPack.stationLines.map((sl) => {
    const key = `${sl.stationId}:${sl.lineId}`;
    let entry = null;
    if (platformInfoMap && (platformInfoMap instanceof Map || typeof platformInfoMap === "object")) {
      const getLookup = (k) => (platformInfoMap instanceof Map ? platformInfoMap.get(k) : platformInfoMap[k]);
      entry = getLookup(key) ?? getLookup(sl.stationId);
    }
    const official = officialPlatformInfoMap instanceof Map
      ? officialPlatformInfoMap.get(key)
      : officialPlatformInfoMap?.[key];
    const raw = entry || official || sl.platformInfo || defaultPlatformMap.get(key);
    return { ...sl, platformInfo: formatPlatformInfo(raw) };
  });

  finalPack.id = "nationwide";
  finalPack.version = "1";
  finalPack.url = "https://datapack.aquilaxk.site/catalog/nationwide-v1.sqlite.gz";
  finalPack.transferRules = transferRules;
  finalPack.transitFeedInfo = [{ id: 1, feedEndDate: RETAINED_KASI_CALENDAR_WINDOW.endDate }];
  finalPack.metadata = {
    ...finalPack.metadata,
    activePack: "nationwide",
  };
  materializedFixture.manifest.activePack = { id: "nationwide", version: "1" };

  finalPack.minimumTableRows = {
    ...finalPack.minimumTableRows,
    stations: finalPack.stations.length,
    station_lines: finalPack.stationLines.length,
    facilities: finalPack.facilities.length,
    station_facility_evidence: finalPack.stationFacilityEvidence.length,
    station_pathway_nodes: stationPathwayNodes.length,
    station_pathway_edges: stationPathwayEdges.length,
    transfer_rules: transferRules.length,
    out_of_station_transfer_links: outOfStationTransferLinks.length,
    network_edges: rides.length + outOfStationEdges.length,
    transit_routes: finalPack.transitRoutes.length,
    transit_trips: finalPack.transitTrips.length,
    transit_stop_times: finalPack.transitStopTimes.length,
    service_calendars: finalPack.serviceCalendars.length,
    service_calendar_dates: finalPack.serviceCalendarDates.length,
    transit_feed_info: finalPack.transitFeedInfo.length,
    station_car_door_hints: finalPack.stationCarDoorHints?.length ?? 0,
  };

  materializedFixture.assemblyInputs = buildNationwideAssemblyInputs({
    baseFixtureBytes: basePackBytes,
    selectedSources: fanIn.selectedSources,
    auxiliaryInputs: {
      overrides: overridesBytes,
    },
  });

  const nationwidePackRelPath = "tools/datapack/release/nationwide-production-canonical-pack.json";
  // #899·#908: 공식 원천(수도권·인천·부산·대구·대전·광주 보관본) trip·stop_times는 결정적 gzip 파일로 분리하고 팩에는 sha·건수만 결속한다.
  // 반환하는 finalPack은 펼친 상태 그대로다(읽는 쪽은 expandExternalStopTimes로 같은 표를 얻는다).
  const officialStopTimes = buildExternalStopTimesArtifact({
    trips: finalPack.transitTrips,
    stopTimes: finalPack.transitStopTimes,
    sourceIds: EXTERNAL_TIMETABLE_SOURCE_IDS,
  });
  const writtenFixture = {
    ...materializedFixture,
    packs: [{
      ...finalPack,
      transitTrips: officialStopTimes.inlineTrips,
      transitStopTimes: officialStopTimes.inlineStopTimes,
      [EXTERNAL_STOP_TIMES_KEY]: officialStopTimes.binding,
    }, ...materializedFixture.packs.slice(1)],
  };
  const nationwidePackBytes = Buffer.from(`${JSON.stringify(writtenFixture)}\n`);
  return { nationwidePackRelPath, officialStopTimes, nationwidePackBytes };
}
