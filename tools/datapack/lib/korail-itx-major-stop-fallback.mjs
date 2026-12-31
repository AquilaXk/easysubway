// ITX-청춘 TAGO OD 수집에서 빠진 주요역(백양리 뒤 남춘천/가평)을 코레일 운행정보 원천으로 보강한다.
//
// - 보강 대상은 승격 게이트(itx-promotion-gate.mjs)의 주요역 가드 규칙과 같은 집합이다. 규칙을 새로 만들지 않는다.
// - 코레일 travelerTrainRunInfo2는 과거 운행일만 제공한다. 그래서 미래 운행일은 대표 과거일 템플릿을 골라
//   같은 시각(서비스일 기준 초)을 대상 운행일로 재날짜화한다. 템플릿 편성 집합은 대상 운행일 Plan2 편성 집합과
//   정확히 같아야 하고, 템플릿 정차 시각은 대상 TAGO 인접 정차 사이에 단조로 들어가야 한다. 어느 하나라도 어긋나면
//   추정·보간하지 않고 실패한다(fail-closed).
// - 보강한 정차와 출처(운영·엔드포인트·템플릿 운행일·응답 해시·편성 집합 해시)는 artifact의 stopAugmentation에 남긴다.
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  ITX_MAJOR_STOP_GUARD_REASON_CODES,
  ITX_MAJOR_STOP_GUARD_RULES,
} from "../itx-promotion-gate.mjs";
import { validateMaterializedProjection } from "./korail-itx-candidate-validation.mjs";
import {
  ALTERNATE_TIMESTAMP_PATTERN,
  API_ORIGIN,
  EXPECTED_FIELDS,
  ITX_CORRIDOR,
  LINE_ID,
  ITX_MAJOR_STOP_FALLBACK_POLICY_VERSION,
  ITX_MAJOR_STOP_FALLBACK_PROVENANCE,
  TRAVELER_TRAIN_RUN_INFO_ENDPOINT,
  fetchAll,
  isoServiceSeconds,
  normalize,
  normalizeStationName,
  normalizeTrainNumber,
  operationEvidence,
  positiveInteger,
  sameSet,
  timestampSeconds,
} from "./korail-itx-common.mjs";
import {
  passengerStopCodeMappings,
  uniqueGyeongchunRouteCode,
} from "./korail-itx-materialize.mjs";

const DEFAULT_TEMPLATE_LOOKBACK_DAYS = 28;
const CORRIDOR_BY_ID = new Map(ITX_CORRIDOR.map((station) => [station.canonicalStationId, station]));
const CORRIDOR_BY_NORMALIZED_NAME = new Map(ITX_CORRIDOR.map((station) => [normalizeStationName(station.nameKo), station]));
const CORRIDOR_NAME_SET = new Set(CORRIDOR_BY_NORMALIZED_NAME.keys());
const GUARD_RULE_BY_DIRECTION = new Map(ITX_MAJOR_STOP_GUARD_RULES.map((rule) => [rule.directionId, rule]));

function fallbackError(code, detail = null) {
  return new Error(detail === null ? code : `${code}: ${detail}`);
}

// 같은 열차 번호는 문자열 정렬이 아니라 숫자 순으로 맞춘다. 자리 수가 달라도 같은 열차가 한 번만 나오게 한다.
export function compareTrainNumbers(left, right) {
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) {
    return leftNumber - rightNumber;
  }
  return codepointCompare(String(left), String(right));
}

/**
 * materialized 정차열에서 주요역 가드가 막을 누락을 찾는다.
 * 가드 규칙(백양리 정차 시 진행방향 뒤 남춘천/가평 필수)과 같은 규칙을 쓰며, 방향을 알 수 없으면 보강 불가로 표시한다.
 */
export function findMajorStopAugmentationNeeds(stationSequences) {
  if (!Array.isArray(stationSequences)) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_INPUT_INVALID");
  const needs = [];
  for (const sequence of stationSequences) {
    if (!Array.isArray(sequence?.stops)) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_INPUT_INVALID");
    const stationIds = sequence.stops.map(({ stationId }) => stationId);
    for (const rule of ITX_MAJOR_STOP_GUARD_RULES) {
      if (sequence.directionId !== rule.directionId) continue;
      const triggerIndex = stationIds.indexOf(rule.triggerStationId);
      if (triggerIndex === -1) continue;
      const requiredIndex = stationIds.indexOf(rule.requiredStationId);
      if (requiredIndex > triggerIndex) continue;
      needs.push({
        trainNumber: normalizeTrainNumber(sequence.trainNumber),
        directionId: sequence.directionId,
        triggerStationId: rule.triggerStationId,
        requiredStationId: rule.requiredStationId,
        reasonCode: rule.reasonCode,
        requiredAlreadyPresent: requiredIndex !== -1,
        unresolvable: false,
      });
    }
    // 백양리 정차인데 방향이 up/down이 아니면 가드가 UNKNOWN_DIRECTION으로 막는다. 보강으로 풀 수 없다.
    for (const rule of ITX_MAJOR_STOP_GUARD_RULES) {
      if (stationIds.includes(rule.triggerStationId) && !GUARD_RULE_BY_DIRECTION.has(sequence.directionId)) {
        needs.push({
          trainNumber: normalizeTrainNumber(sequence.trainNumber),
          directionId: sequence.directionId ?? null,
          triggerStationId: rule.triggerStationId,
          requiredStationId: null,
          reasonCode: ITX_MAJOR_STOP_GUARD_REASON_CODES.unknownDirectionAtBaekyangri,
          requiredAlreadyPresent: false,
          unresolvable: true,
        });
        break;
      }
    }
  }
  return needs.sort((left, right) => (
    compareTrainNumbers(left.trainNumber, right.trainNumber)
    || codepointCompare(left.reasonCode, right.reasonCode)
  ));
}

/**
 * 대상 운행일 travelerTrainRunPlan2 응답에서 ITX-청춘(경춘선 축 역 사이 토큰) 편성 집합을 뽑는다.
 * 응답에는 전국 열차가 섞여 있으므로 출발·도착 역 이름이 모두 ITX 축 28개 역에 속하고 서로 다른 행만 센다.
 */
export function extractItxPlanFormation({ plans, runDate }) {
  if (!Array.isArray(plans)) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_PLAN_FORMATION_INVALID", "plans");
  const byTrain = new Set();
  for (const plan of plans) {
    if (String(plan?.run_ymd) !== runDate) {
      throw fallbackError("ITX_MAJOR_STOP_FALLBACK_PLAN_FORMATION_INVALID", "run_ymd");
    }
    const departure = normalizeStationName(plan?.dptre_stn_nm);
    const arrival = normalizeStationName(plan?.arvl_stn_nm);
    if (!CORRIDOR_NAME_SET.has(departure) || !CORRIDOR_NAME_SET.has(arrival) || departure === arrival) continue;
    const trainNumber = normalizeTrainNumber(plan?.trn_no);
    if (byTrain.has(trainNumber)) {
      throw fallbackError("ITX_MAJOR_STOP_FALLBACK_PLAN_FORMATION_INVALID", "duplicate");
    }
    byTrain.add(trainNumber);
  }
  if (byTrain.size === 0) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_PLAN_FORMATION_INVALID", "empty");
  return [...byTrain].sort(compareTrainNumbers);
}

export function shiftRunDate(runDate, offsetDays) {
  if (!/^\d{8}$/.test(runDate ?? "") || !Number.isInteger(offsetDays)) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_INPUT_INVALID", "runDate");
  }
  const [year, month, day] = [Number(runDate.slice(0, 4)), Number(runDate.slice(4, 6)), Number(runDate.slice(6, 8))];
  const date = new Date(Date.UTC(year, month - 1, day + offsetDays));
  const shifted = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
  if (!/^\d{8}$/.test(shifted) || shifted.length !== 8) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_INPUT_INVALID", "runDate");
  return shifted;
}

/**
 * 과거 템플릿 후보 날짜 순서. 같은 요일(7·14·21·28일 전)을 먼저 보고, 그다음 최근 과거일(1일 전부터)을 본다.
 * 공휴일 편성 차이(성탄 52편·신정 36편)는 편성 집합 비교에서 걸러지므로 같은 요일 후보가 형식만 다르면 다음 후보로 넘어간다.
 */
export function buildTemplateCandidateDates(runDate, { maxLookbackDays = DEFAULT_TEMPLATE_LOOKBACK_DAYS } = {}) {
  if (!Number.isInteger(maxLookbackDays) || maxLookbackDays < 7) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_INPUT_INVALID", "maxLookbackDays");
  }
  const offsets = [];
  const seen = new Set();
  for (const offset of [7, 14, 21, 28]) {
    if (offset <= maxLookbackDays && !seen.has(offset)) {
      seen.add(offset);
      offsets.push(offset);
    }
  }
  for (let offset = 1; offset <= maxLookbackDays; offset += 1) {
    if (!seen.has(offset)) {
      seen.add(offset);
      offsets.push(offset);
    }
  }
  return offsets.map((offset) => shiftRunDate(runDate, -offset));
}

/**
 * 과거 운행일 travelerTrainRunInfo2 응답을 열차별 정차 행으로 묶는다.
 * 응답의 run_ymd·경춘선 노선 코드가 어긋나면 다른 날짜 데이터를 템플릿으로 쓰지 않도록 즉시 거부한다.
 */
export function parseKorailTemplateRunInfo({ rows, runDate, routeCode, passengerStopCodes }) {
  if (!Array.isArray(rows)) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", "rows");
  if (!(passengerStopCodes instanceof Map) || passengerStopCodes.size === 0) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", "stop_codes");
  }
  const byTrain = new Map();
  for (const row of rows) {
    if (String(row?.run_ymd) !== runDate) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", "run_ymd");
    if (String(row?.mrnt_cd) !== routeCode || normalize(row?.mrnt_nm) !== normalize("경춘선")) {
      throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", "route");
    }
    const trainNumber = normalizeTrainNumber(row.trn_no);
    const sequence = positiveInteger(row.trn_run_sn, "trn_run_sn");
    const list = byTrain.get(trainNumber) ?? [];
    list.push({ row, sequence });
    byTrain.set(trainNumber, list);
  }
  for (const [trainNumber, list] of byTrain) {
    list.sort((left, right) => left.sequence - right.sequence);
    if (new Set(list.map(({ sequence }) => sequence)).size !== list.length) {
      throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", `sequence:${trainNumber}`);
    }
  }
  return { byTrain, trainNumbers: [...byTrain.keys()].sort(compareTrainNumbers) };
}

// travelerTrainRunInfo2 시각은 YYYYMMDDHHMISS와 "YYYY-MM-DD HH:MM:SS.f" 두 형식으로 온다(코레일 원천 관측).
function templateProviderTimestamp(value) {
  const text = String(value ?? "");
  return /^\d{14}$/.test(text) || ALTERNATE_TIMESTAMP_PATTERN.test(text) ? text : null;
}

function passengerRowsOf(template, trainNumber, passengerStopCodes) {
  const rows = template.byTrain.get(normalizeTrainNumber(trainNumber)) ?? [];
  return rows.flatMap(({ row, sequence }) => {
    const expectedName = passengerStopCodes.get(String(row.stop_se_cd));
    if (!expectedName) return [];
    if (normalize(expectedName) !== normalize(row.stop_se_nm)) {
      throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_INVALID", "stop_name");
    }
    return [{ row, sequence }];
  });
}

/**
 * 템플릿 열차의 필수역 정차 시각을 읽어 대상 운행일 시각으로 재날짜화한다.
 * - 도착·출발 시각이 모두 있지 않으면 그 템플릿은 쓰지 않는다.
 * - 템플릿과 대상의 다른 정차 시각이 조금 달라 절대 시각을 그대로 옮기면 순서가 깨진다.
 *   그래서 템플릿에서 실제 관측한 필수역 도착·출발 오프셋(인접 정차 기준)을 대상 운행일의 같은 기준 정차 시각에 더한다.
 *   기준 정차는 백양리(가드 트리거)를 먼저 쓰고, 없으면 템플릿에서 필수역에 가장 가까운 이전·다음 공통 정차를 쓴다.
 *   결과가 대상 인접 정차 사이에 단조로 들어가지 않으면 이 템플릿은 쓰지 않는다.
 */
export function extractTemplateStop({
  template,
  trainNumber,
  stationNameKo,
  directionId,
  triggerStationId,
  targetStops,
  runDate,
  passengerStopCodes,
}) {
  const trainLabel = normalizeTrainNumber(trainNumber);
  const passengerRows = passengerRowsOf(template, trainNumber, passengerStopCodes).map(({ row, sequence }, index) => {
    const arrivalTimestamp = templateProviderTimestamp(row.trn_arvl_dt);
    const departureTimestamp = templateProviderTimestamp(row.trn_dptre_dt);
    return {
      row,
      sequence,
      index,
      station: CORRIDOR_BY_NORMALIZED_NAME.get(normalizeStationName(row.stn_nm)) ?? null,
      arrivalTimestamp,
      departureTimestamp,
      arrivalSeconds: arrivalTimestamp === null
        ? null
        : timestampSeconds(arrivalTimestamp, runDate, `template arrival[${trainLabel}]`),
      departureSeconds: departureTimestamp === null
        ? null
        : timestampSeconds(departureTimestamp, runDate, `template departure[${trainLabel}]`),
    };
  });
  const expectedName = normalizeStationName(stationNameKo);
  const matches = passengerRows.filter(({ row }) => normalizeStationName(row.stn_nm) === expectedName);
  if (matches.length !== 1) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_STOP_MISSING", `train=${trainLabel}`);
  }
  const match = matches[0];
  if (match.arrivalSeconds === null || match.departureSeconds === null) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_TIMESTAMP_MISSING", `train=${trainLabel}`);
  }
  if (match.arrivalSeconds > match.departureSeconds) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_TIMESTAMP_INVALID", `train=${trainLabel}`);
  }
  const previousTemplate = passengerRows[match.index - 1] ?? null;
  const nextTemplate = passengerRows[match.index + 1] ?? null;
  const previousSeconds = previousTemplate === null
    ? null
    : previousTemplate.departureSeconds ?? previousTemplate.arrivalSeconds;
  const nextSeconds = nextTemplate === null
    ? null
    : nextTemplate.arrivalSeconds ?? nextTemplate.departureSeconds;
  if ((previousSeconds !== null && previousSeconds > match.arrivalSeconds)
    || (nextSeconds !== null && match.departureSeconds > nextSeconds)) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_TIMESTAMP_INVALID", `order:${trainLabel}`);
  }
  const requiredStation = CORRIDOR_BY_NORMALIZED_NAME.get(expectedName);
  const direction = directionId === "up" ? 1 : directionId === "down" ? -1 : 0;
  if (!requiredStation || direction === 0) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "direction");
  const targetSequence = targetStops ?? [];
  const insertAt = targetSequence.findIndex((stop) => (
    direction === 1
      ? stop.corridorSequence > requiredStation.corridorSequence
      : stop.corridorSequence < requiredStation.corridorSequence
  ));
  if (insertAt <= 0 || insertAt >= targetSequence.length) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "insert_position");
  }
  const previousTarget = targetSequence[insertAt - 1];
  const nextTarget = targetSequence[insertAt];
  const targetById = new Map(targetSequence.map((stop) => [stop.stationId, stop]));
  const anchors = [];
  const triggerTemplate = passengerRows.find((entry) => (
    entry.station?.canonicalStationId === triggerStationId
    && entry.index < match.index
    && entry.departureSeconds !== null
    && targetById.has(triggerStationId)
  ));
  if (triggerTemplate) {
    anchors.push({
      relation: "PRECEDING_DEPARTURE",
      stationId: triggerStationId,
      nameKo: triggerTemplate.station.nameKo,
      templateTimestamp: triggerTemplate.departureTimestamp,
      templateSeconds: triggerTemplate.departureSeconds,
      targetSeconds: targetById.get(triggerStationId).departureSeconds,
    });
  }
  for (let index = match.index - 1; index >= 0; index -= 1) {
    const entry = passengerRows[index];
    if (!entry.station || entry.departureSeconds === null || !targetById.has(entry.station.canonicalStationId)) continue;
    anchors.push({
      relation: "PRECEDING_DEPARTURE",
      stationId: entry.station.canonicalStationId,
      nameKo: entry.station.nameKo,
      templateTimestamp: entry.departureTimestamp,
      templateSeconds: entry.departureSeconds,
      targetSeconds: targetById.get(entry.station.canonicalStationId).departureSeconds,
    });
    break;
  }
  for (let index = match.index + 1; index < passengerRows.length; index += 1) {
    const entry = passengerRows[index];
    if (!entry.station || entry.arrivalSeconds === null || !targetById.has(entry.station.canonicalStationId)) continue;
    anchors.push({
      relation: "FOLLOWING_ARRIVAL",
      stationId: entry.station.canonicalStationId,
      nameKo: entry.station.nameKo,
      templateTimestamp: entry.arrivalTimestamp,
      templateSeconds: entry.arrivalSeconds,
      targetSeconds: targetById.get(entry.station.canonicalStationId).arrivalSeconds,
    });
    break;
  }
  if (anchors.length === 0) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_ANCHOR_MISSING", `train=${trainLabel}`);
  }
  for (const anchor of anchors) {
    const arrivalOffset = match.arrivalSeconds - anchor.templateSeconds;
    const departureOffset = match.departureSeconds - anchor.templateSeconds;
    const arrivalSeconds = anchor.targetSeconds + arrivalOffset;
    const departureSeconds = anchor.targetSeconds + departureOffset;
    if (!Number.isSafeInteger(arrivalSeconds) || !Number.isSafeInteger(departureSeconds)
      || arrivalSeconds < 0 || departureSeconds >= 2 * 86_400 || arrivalSeconds > departureSeconds) continue;
    if (!(previousTarget.departureSeconds <= arrivalSeconds && departureSeconds <= nextTarget.arrivalSeconds)) continue;
    return {
      templateArrivalTimestamp: match.arrivalTimestamp,
      templateDepartureTimestamp: match.departureTimestamp,
      arrivalSeconds,
      departureSeconds,
      templateAnchorStationId: anchor.stationId,
      templateAnchorNameKo: anchor.nameKo,
      templateAnchorRelation: anchor.relation,
      templateAnchorTimestamp: anchor.templateTimestamp,
      templateAnchorSeconds: anchor.templateSeconds,
      targetAnchorSeconds: anchor.targetSeconds,
      templateArrivalOffsetSeconds: arrivalOffset,
      templateDepartureOffsetSeconds: departureOffset,
    };
  }
  throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_TIME_ORDER", `train=${trainLabel}`);
}

function serviceSecondsToIso(seconds, runDate) {
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds >= 2 * 86_400) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "seconds");
  }
  const dayOffset = Math.floor(seconds / 86_400);
  const remainder = seconds % 86_400;
  const date = shiftRunDate(runDate, dayOffset);
  const clock = [Math.floor(remainder / 3_600), Math.floor((remainder % 3_600) / 60), remainder % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}T${clock}+09:00`;
  if (isoServiceSeconds(iso, runDate, "fallback stop time") !== seconds) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "time_roundtrip");
  }
  return iso;
}

function insertMissingStop({ sequence, need, required, templateStop, runDate, trainNumber }) {
  const direction = sequence.directionId === "up" ? 1 : sequence.directionId === "down" ? -1 : 0;
  if (direction === 0) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "direction");
  const stops = sequence.stops;
  const triggerIndex = stops.findIndex(({ stationId }) => stationId === need.triggerStationId);
  if (triggerIndex === -1) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "trigger");
  const requiredIndex = stops.findIndex(({ stationId }) => stationId === need.requiredStationId);
  if (requiredIndex > triggerIndex) return { stops, inserted: null };
  if (requiredIndex !== -1) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "required_before_trigger");
  let insertAt = -1;
  for (let index = triggerIndex + 1; index < stops.length; index += 1) {
    const reached = direction === 1
      ? stops[index].corridorSequence > required.corridorSequence
      : stops[index].corridorSequence < required.corridorSequence;
    if (reached) {
      insertAt = index;
      break;
    }
  }
  if (insertAt <= triggerIndex || insertAt >= stops.length) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "insert_position");
  }
  const previous = stops[insertAt - 1];
  const next = stops[insertAt];
  const corridorOrder = direction === 1
    ? previous.corridorSequence < required.corridorSequence && required.corridorSequence < next.corridorSequence
    : previous.corridorSequence > required.corridorSequence && required.corridorSequence > next.corridorSequence;
  if (!corridorOrder) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "corridor_order");
  const { arrivalSeconds, departureSeconds } = templateStop;
  if (arrivalSeconds > departureSeconds
    || !(previous.departureSeconds <= arrivalSeconds && departureSeconds <= next.arrivalSeconds)) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", `time_order:${trainNumber}`);
  }
  const stop = {
    stationId: required.canonicalStationId,
    nameKo: required.nameKo,
    corridorSequence: required.corridorSequence,
    lineId: required.lineId,
    arrivalAt: serviceSecondsToIso(arrivalSeconds, runDate),
    departureAt: serviceSecondsToIso(departureSeconds, runDate),
    arrivalSeconds,
    departureSeconds,
    stopSequence: insertAt + 1,
  };
  return {
    stops: [...stops.slice(0, insertAt), stop, ...stops.slice(insertAt)],
    inserted: {
      insertionIndex: insertAt,
      stop,
    },
  };
}

function rebuildTransitStopTimes({ stationSequences, transitTrips, kricServiceDayCode }) {
  const tripIds = new Set(transitTrips.map(({ id }) => id));
  const rows = [];
  for (const sequence of stationSequences) {
    const tripId = `route-${LINE_ID}-${sequence.directionId}-${sequence.trainNumber}-${kricServiceDayCode}`;
    if (!tripIds.has(tripId)) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "trip");
    sequence.stops.forEach((stop, index) => {
      rows.push({
        tripId,
        stopSequence: index + 1,
        stationId: stop.stationId,
        lineId: stop.lineId,
        arrivalSeconds: stop.arrivalSeconds,
        departureSeconds: stop.departureSeconds,
      });
    });
  }
  return rows.sort((left, right) => codepointCompare(left.tripId, right.tripId) || left.stopSequence - right.stopSequence);
}

/**
 * 선택한 템플릿 정차 시각을 대상 정차열에 끼워 넣는다. 기존 TAGO 정차는 건드리지 않는다.
 * 보강 뒤 주요역 가드가 더 막을 게 없고 materialized projection이 유효할 때만 결과를 돌려준다.
 */
export function applyMajorStopAugmentation({
  stationSequences,
  transitTrips,
  transitStopTimes,
  kricServiceDayCode,
  runDate,
  needs,
  templateStops,
  provenanceMeta,
}) {
  if (!Array.isArray(stationSequences) || !Array.isArray(transitTrips) || !Array.isArray(transitStopTimes)) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "input");
  }
  const needsByTrain = new Map();
  for (const need of needs) {
    if (need.unresolvable) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_UNRESOLVED", "direction");
    const trainNumber = normalizeTrainNumber(need.trainNumber);
    const list = needsByTrain.get(trainNumber) ?? [];
    list.push(need);
    needsByTrain.set(trainNumber, list);
  }
  const templateByKey = new Map((templateStops ?? []).map((entry) => (
    [`${normalizeTrainNumber(entry.trainNumber)}\u0000${entry.stationId}`, entry]
  )));
  const provenanceStops = [];
  const updatedSequences = stationSequences.map((sequence) => {
    const trainNumber = normalizeTrainNumber(sequence.trainNumber);
    const trainNeeds = needsByTrain.get(trainNumber);
    if (!trainNeeds || trainNeeds.length === 0) return sequence;
    const tagoStopCount = sequence.stops.length;
    const tagoObservedOdCount = sequence.observedOdCount;
    let current = { ...sequence, stops: sequence.stops.map((stop) => ({ ...stop })) };
    for (const need of trainNeeds) {
      const required = CORRIDOR_BY_ID.get(need.requiredStationId);
      if (!required) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "station");
      const templateStop = templateByKey.get(`${trainNumber}\u0000${need.requiredStationId}`);
      if (!templateStop) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "template_stop");
      const { stops, inserted } = insertMissingStop({
        sequence: current, need, required, templateStop, runDate, trainNumber,
      });
      if (inserted === null) continue;
      current = { ...current, stops };
      provenanceStops.push({
        trainNumber,
        directionId: sequence.directionId,
        triggerStationId: need.triggerStationId,
        stationId: required.canonicalStationId,
        nameKo: required.nameKo,
        corridorSequence: required.corridorSequence,
        reasonCode: need.reasonCode,
        arrivalAt: inserted.stop.arrivalAt,
        departureAt: inserted.stop.departureAt,
        arrivalSeconds: inserted.stop.arrivalSeconds,
        departureSeconds: inserted.stop.departureSeconds,
        templateRunDate: provenanceMeta.templateRunDate,
        templateArrivalTimestamp: templateStop.templateArrivalTimestamp,
        templateDepartureTimestamp: templateStop.templateDepartureTimestamp,
        templateAnchorStationId: templateStop.templateAnchorStationId,
        templateAnchorNameKo: templateStop.templateAnchorNameKo,
        templateAnchorRelation: templateStop.templateAnchorRelation,
        templateAnchorTimestamp: templateStop.templateAnchorTimestamp,
        templateAnchorSeconds: templateStop.templateAnchorSeconds,
        targetAnchorSeconds: templateStop.targetAnchorSeconds,
        templateArrivalOffsetSeconds: templateStop.templateArrivalOffsetSeconds,
        templateDepartureOffsetSeconds: templateStop.templateDepartureOffsetSeconds,
        tagoStopCount,
        tagoObservedOdCount,
        augmentedStopCount: stops.length,
        augmentedObservedOdCount: stops.length * (stops.length - 1) / 2,
      });
    }
    const stops = current.stops.map((stop, index) => ({ ...stop, stopSequence: index + 1 }));
    return {
      ...current,
      stops,
      stopCount: stops.length,
      observedOdCount: stops.length * (stops.length - 1) / 2,
    };
  });
  const rebuiltStopTimes = rebuildTransitStopTimes({
    stationSequences: updatedSequences,
    transitTrips,
    kricServiceDayCode,
  });
  validateMaterializedProjection({
    stationSequences: updatedSequences,
    transitTrips,
    transitStopTimes: rebuiltStopTimes,
  }, kricServiceDayCode, "ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID");
  if (findMajorStopAugmentationNeeds(updatedSequences).length > 0) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_UNRESOLVED", "remaining");
  }
  const stopAugmentation = {
    schemaVersion: 1,
    policyVersion: ITX_MAJOR_STOP_FALLBACK_POLICY_VERSION,
    provenance: ITX_MAJOR_STOP_FALLBACK_PROVENANCE,
    dayCd: kricServiceDayCode,
    provider: "한국철도공사",
    sourceOperation: "travelerTrainRunInfo2",
    sourceEndpoint: TRAVELER_TRAIN_RUN_INFO_ENDPOINT,
    targetServiceDate: runDate,
    templateRunDate: provenanceMeta.templateRunDate,
    redatePolicy: "TEMPLATE_ADJACENT_ANCHOR_OFFSETS_ON_TARGET_DATE",
    formationReconciliation: provenanceMeta.formationReconciliation,
    templateRawResponseSha256: provenanceMeta.templateRawResponseSha256,
    templateTrainNumbers: provenanceMeta.templateTrainNumbers,
    trainCount: new Set(provenanceStops.map(({ trainNumber }) => trainNumber)).size,
    stopCount: provenanceStops.length,
    stops: provenanceStops,
    operations: provenanceMeta.operations,
    templateFetches: provenanceMeta.templateFetches,
  };
  stopAugmentation.evidenceHash = sha256(JSON.stringify(stopAugmentation));
  return { stationSequences: updatedSequences, transitStopTimes: rebuiltStopTimes, stopAugmentation };
}

/**
 * 누락이 있으면 대상 Plan2 편성 집합과 맞는 과거 템플릿을 찾아 보강한다. 누락이 없으면 아무 요청도 하지 않고 null이다.
 */
export async function resolveMajorStopFallback({
  key,
  fetchImpl = fetch,
  runDate,
  kricServiceDayCode,
  stationSequences,
  transitTrips,
  transitStopTimes,
  planRows,
}) {
  const needs = findMajorStopAugmentationNeeds(stationSequences);
  if (needs.length === 0) return null;
  if (needs.some(({ unresolvable }) => unresolvable)) {
    throw fallbackError("ITX_MAJOR_STOP_FALLBACK_UNRESOLVED", "direction");
  }
  const plannedFormation = extractItxPlanFormation({ plans: planRows, runDate });
  const codes = await fetchAll({
    endpoint: `${API_ORIGIN}/B551457/run/v2/codes2`,
    query: { "cond[type::EQ]": "mrnt_cd" },
    expectedFields: EXPECTED_FIELDS.codes,
    key,
    fetchImpl,
  });
  const routeCode = uniqueGyeongchunRouteCode(codes.rows);
  const stopCodes = await fetchAll({
    endpoint: `${API_ORIGIN}/B551457/run/v2/codes2`,
    query: { "cond[type::EQ]": "stop_se_cd" },
    expectedFields: EXPECTED_FIELDS.codes,
    key,
    fetchImpl,
  });
  const passengerStopCodes = passengerStopCodeMappings(stopCodes.rows);
  const operationEntries = [
    operationEvidence("codes2", codes),
    operationEvidence("codes2", stopCodes),
  ];
  const templateFetches = [];
  let lastFailure = "NO_CANDIDATE";
  for (const templateRunDate of buildTemplateCandidateDates(runDate)) {
    const info = await fetchAll({
      endpoint: TRAVELER_TRAIN_RUN_INFO_ENDPOINT,
      query: {
        "cond[run_ymd::GTE]": templateRunDate,
        "cond[run_ymd::LTE]": templateRunDate,
        "cond[mrnt_cd::EQ]": routeCode.code,
      },
      expectedFields: EXPECTED_FIELDS.info,
      key,
      fetchImpl,
    });
    const evidence = operationEvidence("travelerTrainRunInfo2", info);
    operationEntries.push(evidence);
    templateFetches.push({ runDate: templateRunDate, ...evidence });
    if (info.rows.length === 0) {
      lastFailure = "EMPTY";
      continue;
    }
    const template = parseKorailTemplateRunInfo({
      rows: info.rows,
      runDate: templateRunDate,
      routeCode: routeCode.code,
      passengerStopCodes,
    });
    if (!sameSet(new Set(template.trainNumbers), new Set(plannedFormation))) {
      lastFailure = "FORMATION_MISMATCH";
      continue;
    }
    const sequenceByTrain = new Map(stationSequences.map((sequence) => [
      normalizeTrainNumber(sequence.trainNumber),
      sequence,
    ]));
    let templateStops;
    try {
      templateStops = needs.map((need) => {
        const required = CORRIDOR_BY_ID.get(need.requiredStationId);
        const targetSequence = sequenceByTrain.get(normalizeTrainNumber(need.trainNumber));
        if (!required || !targetSequence) throw fallbackError("ITX_MAJOR_STOP_FALLBACK_APPLY_INVALID", "station");
        return {
          trainNumber: normalizeTrainNumber(need.trainNumber),
          stationId: required.canonicalStationId,
          ...extractTemplateStop({
            template,
            trainNumber: need.trainNumber,
            stationNameKo: required.nameKo,
            directionId: need.directionId,
            triggerStationId: need.triggerStationId,
            targetStops: targetSequence.stops,
            runDate: templateRunDate,
            passengerStopCodes,
          }),
        };
      });
    } catch (error) {
      lastFailure = error instanceof Error ? error.message.split(":")[0] : "TEMPLATE_STOP";
      continue;
    }
    const formationReconciliation = {
      sourceOperation: "travelerTrainRunPlan2",
      planTrainCount: plannedFormation.length,
      templateTrainCount: template.trainNumbers.length,
      planTrainSetHash: sha256(JSON.stringify(plannedFormation)),
      templateTrainSetHash: sha256(JSON.stringify(template.trainNumbers)),
      matched: true,
    };
    try {
      const applied = applyMajorStopAugmentation({
        stationSequences,
        transitTrips,
        transitStopTimes,
        kricServiceDayCode,
        runDate,
        needs,
        templateStops,
        provenanceMeta: {
          templateRunDate,
          formationReconciliation,
          templateRawResponseSha256: info.rawResponseSha256,
          templateTrainNumbers: template.trainNumbers,
          operations: operationEntries,
          templateFetches,
        },
      });
      return { ...applied, operations: operationEntries };
    } catch (error) {
      lastFailure = error instanceof Error ? error.message.split(":")[0] : "APPLY";
    }
  }
  throw fallbackError("ITX_MAJOR_STOP_FALLBACK_TEMPLATE_UNRESOLVED", lastFailure);
}
