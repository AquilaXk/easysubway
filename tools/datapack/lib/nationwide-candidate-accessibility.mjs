// 전국 후보 접근성 시설·KRIC 수도권/지역 통합·빠른하차 힌트.

import { canonicalJson } from "./manifest-validation.mjs";
import { validateKricAccessibilitySnapshotIdentity } from "../collect-kric-accessibility-snapshots.mjs";
import { observedBusanAccessibilityRows } from "../collect-busan-accessibility.mjs";
import { observedDaeguAccessibleToiletRows } from "../collect-daegu-accessibility.mjs";
import {
  KRIC_REGIONAL_WHEELCHAIR_LIFT_CUTOVER_CAPTURED_AT,
  KRIC_REGIONAL_WHEELCHAIR_LIFT_LINE_SCOPES,
  KRIC_STANDARD_SOURCE_ID,
  isKricRegionalWheelchairLiftQuery,
  kricQueryConvenienceFacilities,
  kricQueryFacilities,
  kricQueryResultCode,
  kricStationContexts,
} from "./kric-standard-facilities.mjs";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  cleanRegionalStationName,
  regionalProviderStationNameKey,
} from "./regional-station-name.mjs";
import { sha256 } from "../../lib/hash.mjs";

// station_car_door_hints 계약: catalog-schema.sql CHECK(대상 시설·칸 1~10·문 1~4)와
// 빠른하차 importer(import-car-door-hints.mjs)의 방향 어휘(UP/DOWN/INNER/OUTER, 미상은 '').
// 계약 밖 KRIC 행은 팩에 싣지 않고 사유와 함께 격리 증거 파일에 남긴다(#854, QA 결정 2026-10-01).
export const CAR_DOOR_HINT_QUARANTINE_PATH = "tools/datapack/release/nationwide-car-door-hint-quarantine.json";

const CAR_DOOR_HINT_FACILITY_TYPES = ["STAIR", "ELEVATOR", "ESCALATOR", "TRANSFER", "WHEELCHAIR_LIFT"];
const CAR_DOOR_HINT_DIRECTIONS = ["", "UP", "DOWN", "INNER", "OUTER"];

export function carDoorHintContractViolations(hint) {
  const reasons = [];
  if (!CAR_DOOR_HINT_FACILITY_TYPES.includes(hint.targetFacilityType)) {
    reasons.push("TARGET_FACILITY_TYPE_OUTSIDE_CONTRACT");
  }
  if (!Number.isInteger(hint.carNumber) || hint.carNumber < 1 || hint.carNumber > 10) {
    reasons.push("CAR_NUMBER_OUTSIDE_CONTRACT");
  }
  if (!Number.isInteger(hint.doorNumber) || hint.doorNumber < 1 || hint.doorNumber > 4) {
    reasons.push("DOOR_NUMBER_OUTSIDE_CONTRACT");
  }
  if (!CAR_DOOR_HINT_DIRECTIONS.includes(hint.direction ?? "")) {
    reasons.push("DIRECTION_OUTSIDE_CONTRACT");
  }
  return reasons;
}

export function formatPlatformInfo(info) {
  if (!info) return "";
  if (typeof info === "string") return info;
  if (typeof info !== "object" || Array.isArray(info)) return "";

  const canonical = {};
  if (info.oppositeCrossing !== undefined && info.oppositeCrossing !== null && info.oppositeCrossing !== "") {
    if (typeof info.oppositeCrossing === "boolean") {
      canonical.oppositeCrossing = info.oppositeCrossing ? "Y" : "N";
    } else {
      canonical.oppositeCrossing = String(info.oppositeCrossing);
    }
  } else if (info.plfCplFlg !== undefined && info.plfCplFlg !== null && info.plfCplFlg !== "") {
    canonical.oppositeCrossing = String(info.plfCplFlg);
  } else if (info.opposite_side !== undefined && info.opposite_side !== null && info.opposite_side !== "") {
    canonical.oppositeCrossing = (info.opposite_side === "가능" || info.opposite_side === "Y" || info.opposite_side === true) ? "Y" : "N";
  }

  if (info.platformType !== undefined && info.platformType !== null && info.platformType !== "") {
    canonical.platformType = String(info.platformType);
  } else if (info.plfTpNm !== undefined && info.plfTpNm !== null && info.plfTpNm !== "") {
    canonical.platformType = String(info.plfTpNm);
  } else if (info.platform !== undefined && info.platform !== null && info.platform !== "") {
    canonical.platformType = String(info.platform);
  }

  if (info.screenDoor !== undefined && info.screenDoor !== null && info.screenDoor !== "") {
    canonical.screenDoor = String(info.screenDoor);
  } else if (info.scrCharExt !== undefined && info.scrCharExt !== null && info.scrCharExt !== "") {
    canonical.screenDoor = String(info.scrCharExt);
  } else if (info.screen_door !== undefined && info.screen_door !== null && info.screen_door !== "") {
    canonical.screenDoor = String(info.screen_door);
  }

  if (info.safetyGap !== undefined && info.safetyGap !== null && info.safetyGap !== "") {
    canonical.safetyGap = String(info.safetyGap);
  } else if (info.sfFotExt !== undefined && info.sfFotExt !== null && info.sfFotExt !== "") {
    canonical.safetyGap = String(info.sfFotExt);
  }

  if (info.unloadDoor !== undefined && info.unloadDoor !== null && info.unloadDoor !== "") {
    canonical.unloadDoor = String(info.unloadDoor);
  } else if (info.unload_door !== undefined && info.unload_door !== null && info.unload_door !== "") {
    canonical.unloadDoor = String(info.unload_door);
  }

  if (Object.keys(canonical).length === 0) return "";
  return JSON.stringify(canonical);
}

// #862 결정 #15: 후보 입력 snapshot은 고정 경로가 아니라 원장 head에서 고른다.
// 원장(source-snapshots.json) 원천은 fan-in과 같은 terminal head 선택을 쓰고, fan-in 선택·시계와 맞아야 한다.
// 인천 원천은 원장 행이 없어 inventory admission evidence가 가리키는 snapshot을 쓴다.

export function gwangjuFacilityState({ elevator, wheelchair_lift: wheelchairLift, escalator }) {
  const facilityCounts = [elevator, wheelchairLift, escalator];
  if (facilityCounts.some((count) => count > 0)) return "VERIFIED_PRESENT";
  if (facilityCounts.some((count) => count === null)) return "UNKNOWN";
  return "VERIFIED_ABSENT";
}

const REGIONAL_FACILITY_TYPES = Object.freeze({
  ELEVATOR: { slug: "elevator", labelKo: "엘리베이터" },
  ESCALATOR: { slug: "escalator", labelKo: "에스컬레이터" },
  WHEELCHAIR_LIFT: { slug: "wheelchair-lift", labelKo: "휠체어리프트" },
});

function observedSum(...values) {
  return values.some((value) => value === null || value === undefined)
    ? null
    : values.reduce((total, value) => total + value, 0);
}

// 지역 접근성 원천이 공표한 시설 종류별 count. null은 미관측(부산 원문 빈 필드)이며 0으로 바꾸지 않는다.
// 대전·광주 원천(엘리베이터·에스컬레이터 파일)에는 휠체어리프트 열이 없으므로 그 종류를 만들지 않는다.
// 이전 수집기가 저장한 wheelchair_lift 0은 관측값이 아니다(QA 승인 2026-10-02, Fallback 금지).
export function regionalFacilityTypeCounts(region, row) {
  const counts = region === "busan"
    ? [
      ["ELEVATOR", observedSum(row.el_i, row.el_o)],
      ["ESCALATOR", observedSum(row.es)],
      ["WHEELCHAIR_LIFT", observedSum(row.wl_i, row.wl_o)],
    ]
    : [
      ["ELEVATOR", observedSum(row.elevator)],
      ["ESCALATOR", observedSum(row.escalator)],
      ...(region === "daegu" ? [["WHEELCHAIR_LIFT", observedSum(row.wheelchair_lift)]] : []),
    ];
  return counts.map(([type, count]) => ({ type, count, ...REGIONAL_FACILITY_TYPES[type] }));
}

// 부산 FACILITY 판정도 광주와 같은 규칙: 관측된 양수가 있으면 존재, 미관측이 남아 있으면 UNKNOWN, 전부 0일 때만 부재.
export function busanFacilityState(observedRow) {
  const counts = Object.fromEntries(regionalFacilityTypeCounts("busan", observedRow).map(({ type, count }) => [type, count]));
  return gwangjuFacilityState({
    elevator: counts.ELEVATOR,
    wheelchair_lift: counts.WHEELCHAIR_LIFT,
    escalator: counts.ESCALATOR,
  });
}

// 원천이 다루지 않는 유형이라 남긴 UNKNOWN 칸이다. 그 유형을 다루는 원천의 증거가 같은 칸에 오면 그 증거로 바뀐다.
const isUncoveredTypePlaceholder = ({ evidenceKind, statusMeaning }) => evidenceKind === "UNKNOWN" && statusMeaning === "SOURCE_DOES_NOT_COVER_TYPE";
const facilityEvidenceKey = ({ stationId, lineId, facilityType }) => `${stationId}\0${lineId}\0${facilityType}`;

// 이 snapshot이 채우는 칸의 기존 증거 중 다른 원천의 원천 밖 UNKNOWN만 빼고, 그 밖의 증거와 겹치면 덮지 않고 실패한다.
function supersedeFacilityEvidence(rows, claimed, sourceId) {
  return rows.filter((row) => {
    if (!claimed.has(facilityEvidenceKey(row))) return true;
    if (isUncoveredTypePlaceholder(row)) return false;
    throw new Error(`facility evidence conflict: ${row.stationId}:${row.lineId}:${row.facilityType} (${row.sourceId} ${row.evidenceKind}:${row.statusMeaning}) by ${sourceId}`);
  });
}

// 대전 1호선(DJ/1, 22역)·광주 1호선(GJ/1, 20역)의 KRIC 휠체어리프트 조회가 포함된 경우(또는 컷오버 이후 스냅샷인 경우),
// 노선-역 코드 정합성, 결과 코드 00(전수 조회 완료), 정본 역-노선 누락 여부를 Fail-Closed로 검증한다.
function assertKricRegionalWheelchairLiftQueryCoverage(pack, snapshot) {
  if (snapshot?.sourceId !== KRIC_STANDARD_SOURCE_ID) return;
  const regionalQueries = (snapshot?.queries ?? []).filter(isKricRegionalWheelchairLiftQuery);
  const requiresRegionalCoverage = regionalQueries.length > 0
    || (typeof snapshot?.capturedAt === "string"
      && snapshot.capturedAt > KRIC_REGIONAL_WHEELCHAIR_LIFT_CUTOVER_CAPTURED_AT);
  if (!requiresRegionalCoverage) return;

  const expectedStationLineKeys = new Set();
  for (const { stationId, lineId } of pack.stationLines ?? []) {
    if (KRIC_REGIONAL_WHEELCHAIR_LIFT_LINE_SCOPES.has(lineId)) {
      expectedStationLineKeys.add(`${stationId}\0${lineId}`);
    }
  }
  const seenKeys = new Set();
  for (const query of regionalQueries) {
    const scope = KRIC_REGIONAL_WHEELCHAIR_LIFT_LINE_SCOPES.get(query.lineId);
    if (!scope || query.railOprIsttCd !== scope.railOprIsttCd || query.lnCd !== scope.lnCd) {
      throw new Error(
        `KRIC regional wheelchair-lift query scope mismatch: ${query.railOprIsttCd}/${query.lnCd}/${query.stinCd} ${query.stationId}:${query.lineId}`,
      );
    }
    const resultCode = kricQueryResultCode(query, snapshot);
    if (query.status === "UNVERIFIED_EVIDENCE_BLOCKED" || resultCode !== "00") {
      throw new Error(
        `KRIC regional wheelchair-lift query result is not 00: ${query.railOprIsttCd}/${query.lnCd}/${query.stinCd} (${resultCode ?? query.status ?? "<missing>"})`,
      );
    }
    const key = `${query.stationId}\0${query.lineId}`;
    if (seenKeys.has(key)) {
      throw new Error(`KRIC regional wheelchair-lift query duplicated: ${query.stationId}:${query.lineId}`);
    }
    seenKeys.add(key);
  }
  if (snapshot?.sourceId === KRIC_STANDARD_SOURCE_ID && expectedStationLineKeys.size > 0) {
    const missing = [...expectedStationLineKeys].filter((key) => !seenKeys.has(key));
    if (missing.length > 0) {
      throw new Error(
        `KRIC regional wheelchair-lift coverage incomplete: missing ${missing.length} station-lines (${missing.slice(0, 5).map((k) => k.replace("\0", ":")).join(", ")})`,
      );
    }
  }
}

// #3036: 수도권 KRIC 시설 snapshot(편의시설 표준, 에스컬레이터)의 결과 00 조회를 모두 팩 시설·증거로 싣는다.
// 기반 팩의 같은 원천 행(pilot 2역, 이전 snapshot)은 같은 결정적 id 규칙으로 다시 만들어지므로 이 snapshot의 행으로 바꾼다.
// 결과 00 조회의 (역, 노선, 유형)마다 EXISTS·NOT_EXISTS·UNKNOWN 증거 하나를 싣는다(QA 승인 2026-10-23).
// 결과 03 조회(UNVERIFIED_EVIDENCE_BLOCKED)는 시설도 부재도 만들지 않는다. 팩 역-노선에 없는 조회는 실패한다.
export function withCapitalKricFacilities({ pack, snapshot }) {
  assertKricRegionalWheelchairLiftQueryCoverage(pack, snapshot);
  const stationNames = new Map(pack.stations.map(({ id, nameKo }) => [id, nameKo]));
  const stationLineKeys = new Set(pack.stationLines.map(({ stationId, lineId }) => `${stationId}\0${lineId}`));
  const queries = snapshot.queries.filter(({ status }) => status !== "UNVERIFIED_EVIDENCE_BLOCKED");
  const unmapped = queries.filter(({ stationId, lineId }) => !stationLineKeys.has(`${stationId}\0${lineId}`) || !stationNames.get(stationId));
  if (unmapped.length > 0) {
    const labels = unmapped.map(({ railOprIsttCd, lnCd, stinCd, stationId, lineId }) => `${railOprIsttCd}/${lnCd}/${stinCd} ${stationId}:${lineId}`);
    throw new Error(`nationwide candidate KRIC facility station-line missing: ${unmapped.length} queries (${labels.slice(0, 5).join(", ")})`);
  }
  const stationContexts = kricStationContexts(snapshot, queries, pack.stationLines);
  const facilities = [];
  const evidence = [];
  for (const query of queries) {
    const stationName = stationNames.get(query.stationId);
    const observed = kricQueryFacilities({ snapshot, query, stationName, stationContexts });
    const convenienceFacilities = kricQueryConvenienceFacilities({ snapshot, query, stationName });
    const rows = [...observed.facilities, ...convenienceFacilities].map(({ id, type, name, floorFrom, floorTo, description, providerFacilityRef, providerRecordHash, evidenceHash }) => ({
      id,
      stationId: query.stationId,
      lineId: query.lineId,
      exitId: null,
      type,
      name,
      status: "UNKNOWN",
      floorFrom,
      floorTo: floorTo ?? "",
      description,
      sourceId: snapshot.sourceId,
      sourceSnapshotId: snapshot.snapshotId,
      providerFacilityRef,
      providerRecordHash,
      provenanceKind: "OFFICIAL_SOURCE",
      statusMeaning: "STATIC_LOCATION",
      operationalStatus: "UNKNOWN",
      installationStatus: "INSTALLED",
      verifiedAt: snapshot.observedAt,
      retrievedAt: snapshot.capturedAt,
      evidenceHash,
      confidence: 100,
      derivationKind: "OFFICIAL",
      lastVerifiedAt: snapshot.observedAt,
    }));
    facilities.push(...rows);
    // 존재 증거는 import-official-sources의 stationFacilityEvidenceRows와 같이 (역, 노선, 유형)마다 id가 가장 작은 시설 행을 가리킨다.
    const firstByType = new Map();
    for (const row of [...rows].sort((left, right) => codepointCompare(left.id, right.id))) {
      if (!firstByType.has(row.type)) firstByType.set(row.type, row);
    }
    for (const row of firstByType.values()) {
      evidence.push({
        stationId: row.stationId,
        lineId: row.lineId,
        facilityType: row.type,
        evidenceKind: "EXISTS",
        sourceId: row.sourceId,
        sourceSnapshotId: row.sourceSnapshotId,
        providerRecordHash: row.providerRecordHash,
        evidenceHash: row.evidenceHash,
        provenanceKind: row.provenanceKind,
        installationStatus: row.installationStatus,
        operationalStatus: row.operationalStatus,
        statusMeaning: row.statusMeaning,
        confidence: row.confidence,
        verifiedAt: row.verifiedAt,
        retrievedAt: row.retrievedAt,
        strictRouteEligible: false,
        strictRouteEligibleReason: "OPERATION_STATUS_UNKNOWN",
      });
    }
    for (const { strictRouteEligibleReason, ...row } of observed.statusEvidence) {
      evidence.push({ ...row, strictRouteEligible: false, strictRouteEligibleReason });
    }
  }
  // 시설 id는 역·유형·원문 행 hash로 정해진다. 같은 원문 행이 같은 역의 두 노선 조회에 실리면 id가 겹치므로
  // materializer와 같이 조용히 합치지 않고 실패한다.
  const facilityIds = new Set();
  for (const { id } of facilities) {
    if (facilityIds.has(id)) throw new Error(`facility identity collision: ${id}`);
    facilityIds.add(id);
  }
  const isOtherSource = ({ sourceId }) => sourceId !== snapshot.sourceId;
  const claimed = new Set(evidence.map(facilityEvidenceKey));
  return {
    facilities: [...pack.facilities.filter(isOtherSource), ...facilities],
    stationFacilityEvidence: [...supersedeFacilityEvidence(pack.stationFacilityEvidence.filter(isOtherSource), claimed, snapshot.sourceId), ...evidence],
  };
}

export function createRegionalStationIdFinder(finalPack) {
  return function findRegionalStationId(lineId, rawName) {
    const name = regionalProviderStationNameKey(rawName);
    const candidates = finalPack.stationLines.filter((sl) => sl.lineId === lineId);
    const found = candidates.find((sl) => {
      const st = finalPack.stations.find((s) => s.id === sl.stationId);
      return st && (cleanRegionalStationName(st.nameKo) === name);
    });
    if (!found) throw new Error(`Station not found: ${lineId} ${rawName}`);
    return found.stationId;
  };
}

function appendProviderRegionalAccessibility({
  regionalFacilities,
  regionalEvidence,
  finalPack,
  findRegionalStationId,
  providerSlug,
  sourceId,
  snapshotId,
  snapshot,
  descriptionPrefix,
  typeRowAt = (row) => row,
  recordHashPayload = (row, t) => ({
    stationCode: row.stationCode, lineId: row.lineId, type: t.type, count: t.count,
    elevator: row.elevator, escalator: row.escalator, wheelchair_lift: row.wheelchair_lift,
  }),
}) {
  for (const [rowIndex, row] of snapshot.rows.entries()) {
    const stationId = findRegionalStationId(row.lineId, row.stationName);
    const stationName = finalPack.stations.find((s) => s.id === stationId)?.nameKo ?? row.stationName;
    const types = regionalFacilityTypeCounts(providerSlug, typeRowAt(row, rowIndex));
    for (const t of types) {
      if (t.count === null) continue;
      const exists = t.count > 0;
      const providerRecordHash = sha256(JSON.stringify(recordHashPayload(row, t)));
      const id = `facility-${providerSlug}-${row.stationCode}-${t.slug}`;
      regionalFacilities.push({
        id,
        stationId,
        lineId: row.lineId,
        exitId: null,
        type: t.type,
        name: `${stationName}역 ${t.labelKo} 설치 정보`,
        status: "UNKNOWN",
        floorFrom: "",
        floorTo: "",
        description: exists
          ? `${descriptionPrefix} 기준 ${t.labelKo} ${t.count}대 설치 정보이며 실시간 운행 상태가 아닙니다.`
          : `${descriptionPrefix} 기준 ${t.labelKo} 미설치(count=0) 기록이며 실시간 운행 상태가 아닙니다.`,
        sourceId,
        sourceSnapshotId: snapshotId,
        providerFacilityRef: `${providerSlug}-accessibility-${row.stationCode}-${t.slug}`,
        providerRecordHash,
        provenanceKind: "OFFICIAL_SOURCE",
        statusMeaning: "STATIC_LOCATION",
        operationalStatus: "UNKNOWN",
        installationStatus: exists ? "INSTALLED" : "NOT_INSTALLED",
        verifiedAt: snapshot.capturedAt,
        retrievedAt: snapshot.capturedAt,
        evidenceHash: snapshot.rowsSha256,
        confidence: 80,
        derivationKind: "OFFICIAL",
        lastVerifiedAt: snapshot.capturedAt,
      });
      regionalEvidence.push({
        stationId,
        lineId: row.lineId,
        facilityType: t.type,
        evidenceKind: exists ? "EXISTS" : "NOT_EXISTS",
        sourceId,
        sourceSnapshotId: snapshotId,
        providerRecordHash,
        evidenceHash: snapshot.rowsSha256,
        provenanceKind: "OFFICIAL_SOURCE",
        installationStatus: exists ? "INSTALLED" : "NOT_INSTALLED",
        operationalStatus: "UNKNOWN",
        statusMeaning: "STATIC_LOCATION",
        confidence: 80,
        verifiedAt: snapshot.capturedAt,
        retrievedAt: snapshot.capturedAt,
        strictRouteEligible: false,
        strictRouteEligibleReason: exists ? "OPERATION_STATUS_UNKNOWN" : "FACILITY_NOT_INSTALLED",
      });
    }
  }
}

const SEOUL_METRO_ACCESSIBILITY_SOURCE_ID = "seoul-metro-accessibility";
const SEOUL_METRO_LINE_ID_BY_NAME = new Map([
  ["1호선", "line-472a81add377"],
  ["2호선", "seoul-2"],
  ["3호선", "line-41a8c75ec9d8"],
  ["4호선", "seoul-4"],
  ["5호선", "line-80fc4d5350d4"],
  ["6호선", "line-3f41718e0833"],
  ["7호선", "line-15b3b8a93259"],
  ["8호선", "line-2b2d9eaa53d0"],
]);

function normalizeSeoulMetroStationName(rawName) {
  const base = String(rawName ?? "").split("(")[0].trim();
  return base.endsWith("역") && base.length > 2 ? base.slice(0, -1) : base;
}

function buildSeoulMetroStationLookup(pack) {
  const stationsById = new Map((pack.stations ?? []).map((station) => [station.id, station]));
  const lookup = new Map();
  const addKey = (lineId, name, stationId) => {
    const trimmed = String(name ?? "").trim();
    if (!trimmed) return;
    const key = `${lineId}\0${trimmed}`;
    const existing = lookup.get(key) ?? new Set();
    existing.add(stationId);
    lookup.set(key, existing);
  };
  for (const { stationId, lineId } of pack.stationLines ?? []) {
    const station = stationsById.get(stationId);
    if (!station) continue;
    addKey(lineId, station.nameKo, stationId);
    addKey(lineId, normalizeSeoulMetroStationName(station.nameKo), stationId);
    if (station.nameSub) {
      addKey(lineId, station.nameSub, stationId);
      addKey(lineId, normalizeSeoulMetroStationName(station.nameSub), stationId);
    }
  }
  return { lookup, stationsById };
}

function resolveSeoulMetroStationId(lookup, lineId, stationName) {
  const candidates = [stationName, normalizeSeoulMetroStationName(stationName)];
  for (const candidate of candidates) {
    const matches = lookup.get(`${lineId}\0${String(candidate ?? "").trim()}`);
    if (!matches || matches.size === 0) continue;
    if (matches.size > 1) {
      throw new Error(`Seoul Metro accessibility station match is ambiguous: ${lineId}:${stationName}`);
    }
    return [...matches][0];
  }
  throw new Error(`Seoul Metro accessibility canonical station missing: ${lineId}:${stationName}`);
}

// 서울교통공사 승인 스냅샷(1~8호선 273역) 중 KRIC·인천 원천이 아직 커버하지 않은 자사 역-노선(1·3·7·8호선)의
// 승강기 설치 위치 행을 정적 시설·존재 증거로 싣는다. 실시간 고장·운행 상태는 별도 실시간 수집기가 덮는다.
export function withSeoulMetroAccessibilityElevators({ pack, snapshot }) {
  if (!snapshot || snapshot.sourceId !== SEOUL_METRO_ACCESSIBILITY_SOURCE_ID || !Array.isArray(snapshot.stations)) {
    throw new Error("Seoul Metro accessibility snapshot is invalid");
  }
  const { lookup, stationsById } = buildSeoulMetroStationLookup(pack);
  const existingElevatorKeys = new Set(
    (pack.stationFacilityEvidence ?? [])
      .filter((row) => row.facilityType === "ELEVATOR" && row.sourceId !== SEOUL_METRO_ACCESSIBILITY_SOURCE_ID)
      .map((row) => `${row.stationId}\0${row.lineId}`),
  );
  const facilities = [];
  const evidence = [];
  const seenStationLines = new Set();

  for (const entry of snapshot.stations) {
    const lineId = SEOUL_METRO_LINE_ID_BY_NAME.get(entry.lineName);
    if (!lineId) {
      throw new Error(`Seoul Metro accessibility unsupported lineName: ${entry.lineName}`);
    }
    const stationId = resolveSeoulMetroStationId(lookup, lineId, entry.stationName);
    const stationLineKey = `${stationId}\0${lineId}`;
    if (seenStationLines.has(stationLineKey)) {
      throw new Error(`Seoul Metro accessibility duplicate station-line: ${stationId}:${lineId}`);
    }
    seenStationLines.add(stationLineKey);
    if (existingElevatorKeys.has(stationLineKey)) continue;

    const rawFacilities = Array.isArray(entry.facilities) ? entry.facilities : [];
    if (rawFacilities.length === 0) continue;
    const stationName = stationsById.get(stationId)?.nameKo ?? entry.stationName;
    const sorted = [...rawFacilities]
      .map((item) => ({ pathDescription: String(item?.pathDescription ?? "").trim() }))
      .sort((left, right) => codepointCompare(left.pathDescription, right.pathDescription));
    const descriptionCounts = new Map();
    const stationRows = [];
    for (const [index, item] of sorted.entries()) {
      const ordinal = (descriptionCounts.get(item.pathDescription) ?? 0) + 1;
      descriptionCounts.set(item.pathDescription, ordinal);
      const providerRecordHash = sha256(JSON.stringify({
        lineName: entry.lineName,
        stationName: entry.stationName,
        pathDescription: item.pathDescription,
        ordinal,
      }));
      const id = `facility-${stationId}-elevator-seoul-metro-${providerRecordHash.slice(0, 16)}`;
      const evidenceHash = sha256(JSON.stringify({
        snapshotId: snapshot.snapshotId,
        stationId,
        lineId,
        providerRecordHash,
      }));
      stationRows.push({
        id,
        stationId,
        lineId,
        exitId: null,
        type: "ELEVATOR",
        name: `${stationName}역 ELEVATOR ${index + 1}`,
        status: "UNKNOWN",
        floorFrom: "",
        floorTo: "",
        description: item.pathDescription,
        sourceId: SEOUL_METRO_ACCESSIBILITY_SOURCE_ID,
        sourceSnapshotId: snapshot.snapshotId,
        providerFacilityRef: `seoul-metro:${entry.lineName}:${entry.stationName}:EV:${providerRecordHash}`,
        providerRecordHash,
        provenanceKind: "OFFICIAL_SOURCE",
        statusMeaning: "STATIC_LOCATION",
        operationalStatus: "UNKNOWN",
        installationStatus: "INSTALLED",
        verifiedAt: snapshot.observedAt ?? snapshot.capturedAt,
        retrievedAt: snapshot.capturedAt,
        evidenceHash,
        confidence: 100,
        derivationKind: "OFFICIAL",
        lastVerifiedAt: snapshot.observedAt ?? snapshot.capturedAt,
      });
    }
    facilities.push(...stationRows);
    const first = [...stationRows].sort((left, right) => codepointCompare(left.id, right.id))[0];
    evidence.push({
      stationId,
      lineId,
      facilityType: "ELEVATOR",
      evidenceKind: "EXISTS",
      sourceId: SEOUL_METRO_ACCESSIBILITY_SOURCE_ID,
      sourceSnapshotId: snapshot.snapshotId,
      providerRecordHash: first.providerRecordHash,
      evidenceHash: first.evidenceHash,
      provenanceKind: "OFFICIAL_SOURCE",
      installationStatus: "INSTALLED",
      operationalStatus: "UNKNOWN",
      statusMeaning: "STATIC_LOCATION",
      confidence: 100,
      verifiedAt: first.verifiedAt,
      retrievedAt: first.retrievedAt,
      strictRouteEligible: false,
      strictRouteEligibleReason: "OPERATION_STATUS_UNKNOWN",
    });
  }

  const otherFacilities = (pack.facilities ?? []).filter(
    (row) => !(row.sourceId === SEOUL_METRO_ACCESSIBILITY_SOURCE_ID && row.type === "ELEVATOR"),
  );
  const otherEvidence = (pack.stationFacilityEvidence ?? []).filter(
    (row) => !(row.sourceId === SEOUL_METRO_ACCESSIBILITY_SOURCE_ID && row.facilityType === "ELEVATOR"),
  );
  const mergedFacilities = [...otherFacilities, ...facilities];
  const ids = new Set();
  for (const { id } of mergedFacilities) {
    if (ids.has(id)) throw new Error(`facility identity collision: ${id}`);
    ids.add(id);
  }
  const claimed = new Set(evidence.map(facilityEvidenceKey));
  return {
    facilities: mergedFacilities,
    stationFacilityEvidence: [...supersedeFacilityEvidence(otherEvidence, claimed, SEOUL_METRO_ACCESSIBILITY_SOURCE_ID), ...evidence],
  };
}

function appendRegionalConvenienceFacility({
  regionalFacilities,
  regionalEvidence,
  stationId,
  stationName,
  lineId,
  stationCode,
  providerSlug,
  sourceId,
  snapshotId,
  capturedAt,
  rowsSha256,
  type,
  slug,
  labelKo,
  description,
  providerRecordHash,
}) {
  regionalFacilities.push({
    id: `facility-${providerSlug}-${stationCode}-${slug}`,
    stationId,
    lineId,
    exitId: null,
    type,
    name: `${stationName}역 ${labelKo} 설치 정보`,
    status: "UNKNOWN",
    floorFrom: "",
    floorTo: "",
    description,
    sourceId,
    sourceSnapshotId: snapshotId,
    providerFacilityRef: `${providerSlug}-accessibility-${stationCode}-${slug}`,
    providerRecordHash,
    provenanceKind: "OFFICIAL_SOURCE",
    statusMeaning: "STATIC_LOCATION",
    operationalStatus: "UNKNOWN",
    installationStatus: "INSTALLED",
    verifiedAt: capturedAt,
    retrievedAt: capturedAt,
    evidenceHash: rowsSha256,
    confidence: 80,
    derivationKind: "OFFICIAL",
    lastVerifiedAt: capturedAt,
  });
  regionalEvidence.push({
    stationId,
    lineId,
    facilityType: type,
    evidenceKind: "EXISTS",
    sourceId,
    sourceSnapshotId: snapshotId,
    providerRecordHash,
    evidenceHash: rowsSha256,
    provenanceKind: "OFFICIAL_SOURCE",
    installationStatus: "INSTALLED",
    operationalStatus: "UNKNOWN",
    statusMeaning: "STATIC_LOCATION",
    confidence: 80,
    verifiedAt: capturedAt,
    retrievedAt: capturedAt,
    strictRouteEligible: false,
    strictRouteEligibleReason: "OPERATION_STATUS_UNKNOWN",
  });
}

export function integrateRegionalAndCapitalAccessibilityFacilities({
  finalPack, inputSnapshots, busanAccessibility, daeguAccessibility, daejeonAccessibility,
  gwangjuAccessibility, kricConvenience, kricEscalator, seoulAccessibility, findRegionalStationId,
}) {
  const regionalFacilities = [];
  const regionalEvidence = [];
  const busanObservedRows = observedBusanAccessibilityRows(busanAccessibility);
  const daeguAccessibleToiletRows = observedDaeguAccessibleToiletRows(daeguAccessibility);

  // 1. Busan — count는 잠긴 snapshot의 보존 원문에 명시된 값만 쓴다(빈 필드는 미관측).
  appendProviderRegionalAccessibility({
    regionalFacilities,
    regionalEvidence,
    finalPack,
    findRegionalStationId,
    providerSlug: "busan",
    sourceId: "busan-transportation-accessibility",
    snapshotId: inputSnapshots.busanAccessibility.snapshotId,
    snapshot: busanAccessibility,
    descriptionPrefix: "부산교통공사 편의시설 API",
    typeRowAt: (_row, rowIndex) => busanObservedRows[rowIndex],
    recordHashPayload: (row, t) => ({
      stationCode: row.stationCode, lineId: row.lineId, type: t.type, count: t.count,
      wl_i: row.wl_i, wl_o: row.wl_o, el_i: row.el_i, el_o: row.el_o, es: row.es,
    }),
  });
  // 부산 공식 API 원문(toilet·toilet_gubun)에서 설치 확인된(count > 0) 화장실만 정적 편의시설로 싣는다.
  for (const [rowIndex, row] of busanAccessibility.rows.entries()) {
    const observed = busanObservedRows[rowIndex];
    if (!Number.isInteger(observed.toilet) || observed.toilet <= 0) continue;
    const stationId = findRegionalStationId(row.lineId, row.stationName);
    const stationName = finalPack.stations.find((s) => s.id === stationId)?.nameKo ?? row.stationName;
    const gubunLabel = observed.toilet_gubun === "분리" ? "남녀 분리" : observed.toilet_gubun === "공용" ? "남녀 공용" : "";
    const countLabel = gubunLabel ? `화장실 ${observed.toilet}개소(${gubunLabel})` : `화장실 ${observed.toilet}개소`;
    appendRegionalConvenienceFacility({
      regionalFacilities,
      regionalEvidence,
      stationId,
      stationName,
      lineId: row.lineId,
      stationCode: row.stationCode,
      providerSlug: "busan",
      sourceId: "busan-transportation-accessibility",
      snapshotId: inputSnapshots.busanAccessibility.snapshotId,
      capturedAt: busanAccessibility.capturedAt,
      rowsSha256: busanAccessibility.rowsSha256,
      type: "TOILET",
      slug: "toilet",
      labelKo: "화장실",
      description: `부산교통공사 편의시설 API 기준 ${countLabel} 설치 정보이며 실시간 운행 상태가 아닙니다.`,
      providerRecordHash: sha256(JSON.stringify({
        stationCode: row.stationCode,
        lineId: row.lineId,
        type: "TOILET",
        count: observed.toilet,
        toilet_gubun: observed.toilet_gubun,
      })),
    });
  }

  // 2. Daegu, 3. Daejeon, 4. Gwangju
  for (const [providerSlug, sourceId, snapshotId, snapshot, descriptionPrefix] of [
    ["daegu", "daegu-transportation-accessibility", inputSnapshots.daeguAccessibility.snapshotId, daeguAccessibility, "대구교통공사 역사별 장애인 편의시설 현황"],
    ["daejeon", "daejeon-transportation-accessibility", inputSnapshots.daejeonAccessibility.snapshotId, daejeonAccessibility, "대전교통공사 역별 편의시설 현황"],
    ["gwangju", "gwangju-transportation-accessibility", inputSnapshots.gwangjuAccessibility.snapshotId, gwangjuAccessibility, "광주교통공사 역사별 장애인 편의시설 현황"],
  ]) {
    appendProviderRegionalAccessibility({
      regionalFacilities, regionalEvidence, finalPack, findRegionalStationId,
      providerSlug, sourceId, snapshotId, snapshot, descriptionPrefix,
    });
  }
  // 대구 공식 CSV 원문(dataset 15149872, 장애인화장실(개소))에서 설치 확인된(count > 0) 장애인화장실만 싣는다.
  for (const [rowIndex, row] of daeguAccessibility.rows.entries()) {
    const count = daeguAccessibleToiletRows[rowIndex].accessible_toilet;
    if (!Number.isInteger(count) || count <= 0) continue;
    const stationId = findRegionalStationId(row.lineId, row.stationName);
    const stationName = finalPack.stations.find((s) => s.id === stationId)?.nameKo ?? row.stationName;
    appendRegionalConvenienceFacility({
      regionalFacilities,
      regionalEvidence,
      stationId,
      stationName,
      lineId: row.lineId,
      stationCode: row.stationCode,
      providerSlug: "daegu",
      sourceId: "daegu-transportation-accessibility",
      snapshotId: inputSnapshots.daeguAccessibility.snapshotId,
      capturedAt: daeguAccessibility.capturedAt,
      rowsSha256: daeguAccessibility.rowsSha256,
      type: "ACCESSIBLE_TOILET",
      slug: "accessible-toilet",
      labelKo: "장애인화장실",
      description: `대구교통공사 역사별 장애인 편의시설 현황 기준 장애인화장실 ${count}개소 설치 정보이며 실시간 운행 상태가 아닙니다.`,
      providerRecordHash: sha256(JSON.stringify({
        stationCode: row.stationCode,
        lineId: row.lineId,
        type: "ACCESSIBLE_TOILET",
        count,
      })),
    });
  }

  finalPack.facilities.push(...regionalFacilities);
  finalPack.stationFacilityEvidence.push(...regionalEvidence);
  Object.assign(finalPack, withCapitalKricFacilities({
    pack: finalPack, snapshot: validateKricAccessibilitySnapshotIdentity(kricConvenience),
  }));
  // #3036: 표준이 남긴 에스컬레이터 원천 밖 UNKNOWN 칸을 에스컬레이터 원천 증거로 바꾼다(등록 전이면 표준의 칸 그대로다).
  if (kricEscalator) Object.assign(finalPack, withCapitalKricFacilities({ pack: finalPack, snapshot: kricEscalator.snapshot }));
  if (seoulAccessibility) Object.assign(finalPack, withSeoulMetroAccessibilityElevators({ pack: finalPack, snapshot: seoulAccessibility }));
}

export function expandNationwideCarDoorHints({ finalPack, kricConvenience }) {
  const seenCarDoorKey = new Set();
  const mergedCarDoorHints = [];
  const quarantinedCarDoorHints = [];
  let kricCarDoorHintCount = 0;

  for (const hint of (finalPack.stationCarDoorHints ?? [])) {
    const key = `${hint.stationId}:${hint.lineId}:${hint.direction}:${hint.targetFacilityType}:${hint.carNumber}:${hint.doorNumber}`;
    if (!seenCarDoorKey.has(key)) {
      seenCarDoorKey.add(key);
      mergedCarDoorHints.push(hint);
    }
  }

  for (const q of kricConvenience.queries ?? []) {
    const regionalWheelchairLiftOnly = isKricRegionalWheelchairLiftQuery(q);
    for (const row of q.rows ?? []) {
      if (regionalWheelchairLiftOnly && row.gubun !== "WCLF") continue;
      const loc = row.dtlLoc || "";
      if (!loc) continue;

      const parts = loc.split(/[,/]/);
      for (const part of parts) {
        const matches = [...part.matchAll(/([0-9]{1,2})\s*[-–—~]\s*([0-9]{1,2})/g)];
        for (const m of matches) {
          const car = parseInt(m[1], 10);
          const door = parseInt(m[2], 10);
          if (car < 1 || car > 10 || door < 1 || door > 10) continue;
          const prefix = part.slice(0, m.index);
          let direction = "";
          if (prefix.includes("상선") || prefix.includes("상행")) direction = "UP";
          else if (prefix.includes("하선") || prefix.includes("하행")) direction = "DOWN";
          else if (prefix.includes("내선")) direction = "INNER";
          else if (prefix.includes("외선")) direction = "OUTER";

          const targetFacilityType = row.gubun === "WCLF" ? "WHEELCHAIR_LIFT" : "ELEVATOR";
          const key = `${q.stationId}:${q.lineId}:${direction}:${targetFacilityType}:${car}:${door}`;
          if (seenCarDoorKey.has(key)) continue;
          seenCarDoorKey.add(key);
          const hash = sha256(canonicalJson({
            stationId: q.stationId,
            lineId: q.lineId,
            direction,
            targetFacilityType,
            carNumber: car,
            doorNumber: door,
            dtlLoc: loc,
          }));
          const hint = {
            id: `cardoor-${q.stationId}-${q.lineId}-${direction}-${targetFacilityType}-${car}-${door}-${hash.slice(0, 16)}`,
            stationId: q.stationId,
            lineId: q.lineId,
            direction,
            targetFacilityType,
            carNumber: car,
            doorNumber: door,
            sourceId: "kric-station-convenience-standard",
            sourceSnapshotId: kricConvenience.snapshotId,
            providerRecordHash: q.providerRecordHash,
            provenanceKind: "OFFICIAL_SOURCE",
            verificationStatus: "VERIFIED",
            lastVerifiedAt: kricConvenience.capturedAt,
            evidenceHash: kricConvenience.rawSha256,
          };
          kricCarDoorHintCount += 1;
          const reasons = carDoorHintContractViolations(hint);
          if (reasons.length > 0) {
            quarantinedCarDoorHints.push({
              id: hint.id,
              stationId: hint.stationId,
              lineId: hint.lineId,
              direction: hint.direction,
              targetFacilityType: hint.targetFacilityType,
              carNumber: hint.carNumber,
              doorNumber: hint.doorNumber,
              gubun: row.gubun ?? "",
              dtlLoc: loc,
              providerRecordHash: hint.providerRecordHash,
              reasons,
            });
          } else {
            mergedCarDoorHints.push(hint);
          }
        }
      }
    }
  }

  finalPack.stationCarDoorHints = mergedCarDoorHints;

  const quarantineByReason = {};
  for (const { reasons } of quarantinedCarDoorHints) {
    for (const reason of reasons) quarantineByReason[reason] = (quarantineByReason[reason] ?? 0) + 1;
  }
  return {
    schemaVersion: 1,
    artifactKind: "datapack-car-door-hint-quarantine",
    issue: "https://github.com/AquilaXk/easysubway-data/issues/854",
    sourceId: "kric-station-convenience-standard",
    sourceSnapshotId: kricConvenience.snapshotId,
    rawSha256: kricConvenience.rawSha256,
    contract: {
      targetFacilityTypes: CAR_DOOR_HINT_FACILITY_TYPES,
      carNumber: { min: 1, max: 10 },
      doorNumber: { min: 1, max: 4 },
      directions: CAR_DOOR_HINT_DIRECTIONS,
      references: [
        "tools/datapack/schema/catalog-schema.sql station_car_door_hints CHECK",
        "tools/datapack/import-car-door-hints.mjs DIRECTION_MAP",
      ],
    },
    summary: {
      generatedCount: kricCarDoorHintCount,
      admittedCount: kricCarDoorHintCount - quarantinedCarDoorHints.length,
      quarantinedCount: quarantinedCarDoorHints.length,
      byReason: quarantineByReason,
    },
    rows: quarantinedCarDoorHints,
  };
}
