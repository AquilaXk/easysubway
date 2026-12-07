// 코레일 ITX-청춘 계획 검증·정차열 분석·노선/방향 실체화·TAGO OD 대조.

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  LINE_ID,
  CAPITAL_APPROACH_LINE_ID,
  PASSENGER_STOP_NAMES,
  sameSet,
  isoServiceSeconds,
  readCanonicalLine,
  canonicalStationMatches,
  timestampSeconds,
  providerTimestamp,
  validProviderTimestamp,
  positiveInteger,
  korailDirectionCode,
  normalize,
  normalizeTrainNumber,
  normalizeStationName,
  requiredString,
  safeToken,
  safeLabel,
  naturalCompare,
} from "./korail-itx-common.mjs";

export function materializeKorailItxRows({
  plans,
  infoRows,
  runDate,
  kricServiceDayCode,
  stationCatalogPackPath,
  trainNumbers,
  routeCode,
  passengerStopCodes,
  stationCatalogSnapshot = null,
}) {
  const analyzed = analyzeKorailItxRows({
    plans,
    infoRows,
    runDate,
    kricServiceDayCode,
    stationCatalogPackPath,
    trainNumbers,
    routeCode,
    passengerStopCodes,
    stationCatalogSnapshot,
  });
  if (analyzed.missingTimestampStopCount > 0) throw new Error("Korail ITX planned timestamp missing");
  return materializeAnalyzedKorailItxRows(analyzed, kricServiceDayCode, runDate);
}

export function classifyKorailPlanEndpoint({ plan, sequence, trainNumber }) {
  const first = sequence?.stops?.[0];
  const last = sequence?.stops?.at(-1);
  if (!first || !last) throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} tago_endpoint_missing`);
  let departureName;
  let arrivalName;
  try {
    departureName = requiredString(plan.dptre_stn_nm, "plan departure station");
    arrivalName = requiredString(plan.arvl_stn_nm, "plan arrival station");
  } catch {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} endpoint`);
  }
  if ([departureName, arrivalName].some((name) => normalizeStationName(name) === normalizeStationName("대전"))) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} forbidden_daejeon_endpoint`);
  }
  const planDeparture = normalizeStationName(departureName);
  const planArrival = normalizeStationName(arrivalName);
  const tagoDeparture = normalizeStationName(first.nameKo);
  const tagoArrival = normalizeStationName(last.nameKo);
  if (planDeparture === tagoDeparture && planArrival === tagoArrival) return { relation: null, first, last };
  if (planDeparture === tagoArrival && planArrival === tagoDeparture) return { relation: "reversed", first, last };
  if (planArrival === tagoArrival) return { relation: "arrival_only", first, last };
  if (planDeparture === tagoDeparture) return { relation: "departure_only", first, last };
  return { relation: "neither", first, last };
}

export function selectPartialKorailPlan({
  relation, plan, trainNumber, allowDepartureOnly, allowArrivalOnly, allowNeither,
  departureOnlyPlans, arrivalOnlyPlans, neitherPlans,
}) {
  const selected = { ...plan, normalizedTrainNumber: normalizeTrainNumber(plan.trn_no), endpointRelation: relation };
  if (relation === "departure_only" && allowDepartureOnly) {
    departureOnlyPlans.push(selected);
    return;
  }
  if (relation === "arrival_only" && allowArrivalOnly) {
    arrivalOnlyPlans.push(selected);
    return;
  }
  if (relation === "neither" && allowNeither) {
    neitherPlans.push(selected);
    return;
  }
  throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} ${relation}`);
}

export function validateExactKorailPlanTimes({ plan, first, last, runDate, trainNumber }) {
  let departureSeconds;
  let arrivalSeconds;
  try {
    departureSeconds = timestampSeconds(
      plan.trn_plan_dptre_dt, runDate, `plan departure[${safeToken(trainNumber)}]`,
    );
    arrivalSeconds = timestampSeconds(
      plan.trn_plan_arvl_dt, runDate, `plan arrival[${safeToken(trainNumber)}]`,
    );
  } catch {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} timestamp_format`);
  }
  if (departureSeconds !== first.departureSeconds) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} departure_time`);
  }
  if (arrivalSeconds !== last.arrivalSeconds) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} arrival_time`);
  }
}

export function validatePartialKorailPlanTimes({ plan, relation, first, last, runDate, trainNumber }) {
  let planDeparture;
  let planArrival;
  try {
    planDeparture = timestampSeconds(
      plan.trn_plan_dptre_dt, runDate, `plan departure[${safeToken(trainNumber)}]`,
    );
    planArrival = timestampSeconds(
      plan.trn_plan_arvl_dt, runDate, `plan arrival[${safeToken(trainNumber)}]`,
    );
  } catch {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} timestamp_format`);
  }
  const corridorDeparture = first.departureSeconds;
  const corridorArrival = last.arrivalSeconds;
  if (!Number.isSafeInteger(corridorDeparture) || corridorDeparture < 0
    || !Number.isSafeInteger(corridorArrival) || corridorArrival < 0
    || planDeparture >= planArrival || corridorDeparture >= corridorArrival) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} timestamp_format`);
  }
  if ((relation === "departure_only" && planDeparture !== corridorDeparture)
    || (relation !== "departure_only" && planDeparture >= corridorDeparture)) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} departure_time`);
  }
  if ((relation === "arrival_only" && planArrival !== corridorArrival)
    || (relation !== "arrival_only" && planArrival <= corridorArrival)) {
    throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} arrival_time`);
  }
}

export function validateKorailItxPlans({
  plans, materialized, runDate,
  allowDepartureOnly = false, allowArrivalOnly = false, allowNeither = false,
  validateTemporalContainment = false,
}) {
  if (!Array.isArray(plans)) throw new Error("KORAIL_PLAN_MISMATCH: plans");
  const trainNumbers = (materialized?.trainNumbers ?? []).map(normalizeTrainNumber).sort(naturalCompare);
  if (trainNumbers.length === 0 || new Set(trainNumbers).size !== trainNumbers.length) {
    throw new Error("KORAIL_PLAN_MISMATCH: TAGO train set");
  }
  const stationSequences = new Map((materialized?.stationSequences ?? []).map((sequence) => (
    [normalizeTrainNumber(sequence.trainNumber), sequence]
  )));
  const selectedPlans = [];
  const departureOnlyPlans = [];
  const arrivalOnlyPlans = [];
  const neitherPlans = [];
  const missingTrainNumbers = [];
  for (const trainNumber of trainNumbers) {
    const matches = plans.filter((plan) => normalizeTrainNumber(plan?.trn_no) === trainNumber);
    if (matches.length === 0) {
      missingTrainNumbers.push(trainNumber);
      continue;
    }
    if (matches.length > 1) throw new Error(`KORAIL_PLAN_DUPLICATE: ${safeToken(trainNumber)}`);
    const plan = matches[0];
    if (String(plan.run_ymd) !== runDate) {
      throw new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} run_date`);
    }
    const endpoint = classifyKorailPlanEndpoint({
      plan, sequence: stationSequences.get(trainNumber), trainNumber,
    });
    if (endpoint.relation) {
      selectPartialKorailPlan({
        relation: endpoint.relation,
        plan,
        trainNumber,
        allowDepartureOnly,
        allowArrivalOnly,
        allowNeither,
        departureOnlyPlans,
        arrivalOnlyPlans,
        neitherPlans,
      });
      if (validateTemporalContainment) {
        validatePartialKorailPlanTimes({ plan, ...endpoint, runDate, trainNumber });
      }
      continue;
    }
    validateExactKorailPlanTimes({ plan, ...endpoint, runDate, trainNumber });
    selectedPlans.push({ ...plan, normalizedTrainNumber: normalizeTrainNumber(plan.trn_no) });
  }
  const selectedTrainNumbers = selectedPlans
    .map(({ normalizedTrainNumber }) => normalizedTrainNumber)
    .sort(naturalCompare);
  return {
    trainNumbers: selectedTrainNumbers,
    missingTrainNumbers,
    selectedPlans,
    departureOnlyPlans,
    arrivalOnlyPlans,
    neitherPlans,
    trainSetHash: sha256(JSON.stringify(selectedTrainNumbers)),
  };
}

export function validateKorailItxDepartureOnlySegments({ infoRows, departureOnlyPlans, materialized, runDate }) {
  if (!Array.isArray(infoRows)) throw new Error("KORAIL_PLAN_MISMATCH: run_info_rows");
  const sequences = new Map((materialized?.stationSequences ?? []).map((sequence) => (
    [normalizeTrainNumber(sequence.trainNumber), sequence]
  )));
  return departureOnlyPlans.map((plan) => {
    const trainNumber = plan.normalizedTrainNumber;
    const mismatch = (reason) => new Error(`KORAIL_PLAN_MISMATCH: ${safeToken(trainNumber)} run_info_${reason}`);
    const rows = [];
    for (const row of infoRows) {
      let rowTrainNumber;
      try { rowTrainNumber = normalizeTrainNumber(row?.trn_no); } catch { continue; }
      if (rowTrainNumber !== trainNumber) continue;
      if (String(row.run_ymd) !== runDate) throw mismatch("run_date");
      rows.push(row);
    }
    if (rows.length === 0) throw mismatch("missing");
    const ordered = rows.map((row) => {
      const sequence = Number(row.trn_run_sn);
      if (!Number.isInteger(sequence) || sequence <= 0) throw mismatch("trn_run_sn");
      return { row, sequence };
    }).sort((left, right) => left.sequence - right.sequence);
    if (new Set(ordered.map(({ sequence }) => sequence)).size !== ordered.length) throw mismatch("duplicate_trn_run_sn");
    const { legacyDaejeonRowCount, legacyYongsanDaejeonTripCount } = legacyDaejeonCounts([plan], rows, [trainNumber]);
    if (legacyDaejeonRowCount > 0 || legacyYongsanDaejeonTripCount > 0) throw mismatch("legacy_daejeon");
    const passengerOrdered = ordered.filter(({ row }) => isPassengerStopName(row.stop_se_nm));
    const first = passengerOrdered[0]?.row;
    const last = passengerOrdered.at(-1)?.row;
    const stationMatches = (row, code, name) => {
      const rowName = normalizeStationName(requiredString(String(row?.stn_nm ?? ""), "run info station name"));
      const planName = normalizeStationName(requiredString(String(name ?? ""), "plan station name"));
      return rowName !== "" && planName !== ""
        && requiredString(String(row?.stn_cd ?? ""), "run info station code")
          === requiredString(String(code ?? ""), "plan station code")
        && rowName === planName;
    };
    try {
      if (!stationMatches(first, plan.dptre_stn_cd, plan.dptre_stn_nm)) throw mismatch("first_station");
      if (!stationMatches(last, plan.arvl_stn_cd, plan.arvl_stn_nm)) throw mismatch("last_station");
      const planDeparture = timestampSeconds(plan.trn_plan_dptre_dt, runDate, "plan departure");
      const planArrival = timestampSeconds(plan.trn_plan_arvl_dt, runDate, "plan arrival");
      if (timestampSeconds(first.trn_dptre_dt, runDate, "run info first departure") !== planDeparture) {
        throw mismatch("first_departure_time");
      }
      if (timestampSeconds(last.trn_arvl_dt, runDate, "run info last arrival") !== planArrival) {
        throw mismatch("last_arrival_time");
      }
    } catch (error) {
      if (error.message?.startsWith("KORAIL_PLAN_MISMATCH:")) throw error;
      throw mismatch("endpoint");
    }
    const sequence = sequences.get(trainNumber);
    const tagoStops = sequence?.stops ?? [];
    const tagoNames = tagoStops.map(({ nameKo }) => normalizeStationName(nameKo));
    if (tagoNames.length === 0 || tagoNames.some((name) => name === "")) throw mismatch("tago_sequence");
    const segmentStarts = [];
    for (let index = 0; index <= passengerOrdered.length - tagoNames.length; index += 1) {
      if (tagoNames.every((name, offset) => normalizeStationName(passengerOrdered[index + offset].row.stn_nm) === name)) {
        segmentStarts.push(index);
      }
    }
    if (segmentStarts.length !== 1) throw mismatch("segment");
    const segmentStart = segmentStarts[0];
    if (plan.endpointRelation === "arrival_only" && segmentStart + tagoNames.length !== passengerOrdered.length) {
      throw mismatch("segment_position");
    }
    if (plan.endpointRelation === "neither"
      && (segmentStart === 0 || segmentStart + tagoNames.length === passengerOrdered.length)) {
      throw mismatch("segment_position");
    }
    const segmentFirst = passengerOrdered[segmentStart].row;
    const segmentLast = passengerOrdered[segmentStart + tagoNames.length - 1].row;
    try {
      const planDeparture = timestampSeconds(plan.trn_plan_dptre_dt, runDate, "plan departure");
      const planArrival = timestampSeconds(plan.trn_plan_arvl_dt, runDate, "plan arrival");
      const segmentDeparture = timestampSeconds(segmentFirst.trn_dptre_dt, runDate, "run info segment departure");
      const segmentArrival = timestampSeconds(segmentLast.trn_arvl_dt, runDate, "run info segment arrival");
      if (segmentDeparture !== tagoStops[0].departureSeconds) {
        throw mismatch("segment_departure_time");
      }
      if (segmentArrival !== tagoStops.at(-1).arrivalSeconds) {
        throw mismatch("segment_arrival_time");
      }
      if (planDeparture > segmentDeparture || segmentDeparture > segmentArrival || segmentArrival > planArrival) {
        throw mismatch("time_order");
      }
    } catch (error) {
      if (error.message?.startsWith("KORAIL_PLAN_MISMATCH:")) throw error;
      throw mismatch("segment_time");
    }
    return trainNumber;
  });
}

export function analyzeKorailItxRows({
  plans,
  infoRows,
  runDate,
  stationCatalogPackPath,
  trainNumbers,
  routeCode,
  passengerStopCodes,
  stationCatalogSnapshot = null,
}) {
  if (!Array.isArray(plans) || plans.length === 0) throw new Error("Korail run plan returned zero rows");
  if (!Array.isArray(infoRows) || infoRows.length === 0) throw new Error("Korail ITX run info returned zero rows");
  const planByTrain = uniqueRowsByTrain(plans, runDate, "run plan");
  const allowed = new Set((trainNumbers ?? []).map(normalizeTrainNumber));
  if (allowed.size === 0 || allowed.size !== trainNumbers.length) throw new Error("TAGO ITX train numbers must be non-empty and unique");
  if (!(passengerStopCodes instanceof Map) || passengerStopCodes.size === 0) {
    throw new Error("Korail passenger stop code mappings are required");
  }
  const suppliedCanonical = stationCatalogSnapshot?.canonical;
  const canonical = suppliedCanonical ?? readCanonicalLine(stationCatalogPackPath);
  try {
    const grouped = groupKorailInfoRows({ infoRows, runDate, routeCode, allowed, planByTrain });
    const sequenceAnalysis = analyzeStationSequences({ grouped, canonical, passengerStopCodes, planByTrain, runDate });
    return {
      trainNumbers: [...grouped.keys()].sort(naturalCompare),
      stationMappings: [...sequenceAnalysis.stationMappings.values()].sort((left, right) => (
        left.lineSequence - right.lineSequence || naturalCompare(left.providerStationCode, right.providerStationCode)
      )),
      stationSequences: sequenceAnalysis.stationSequences,
      missingTimestampStopCount: sequenceAnalysis.missingTimestampStopCount,
      requiredTimestampFieldCount: sequenceAnalysis.requiredTimestampFieldCount,
      populatedTimestampFieldCount: sequenceAnalysis.populatedTimestampFieldCount,
    };
  } finally { if (!suppliedCanonical) canonical.close(); }
}

export function groupKorailInfoRows({ infoRows, runDate, routeCode, allowed, planByTrain }) {
  const grouped = new Map();
  for (const row of infoRows) {
    if (String(row.run_ymd) !== runDate) throw new Error("Korail ITX run info run date mismatch");
    if (normalize(row.mrnt_nm) !== normalize("경춘선") || String(row.mrnt_cd) !== routeCode) {
      throw new Error("Korail run info contains non-경춘선 row");
    }
    const trainNumber = normalizeTrainNumber(row.trn_no);
    if (!allowed.has(trainNumber)) continue;
    if (!planByTrain.has(trainNumber)) throw new Error(`Korail ITX run plan missing train: ${safeToken(trainNumber)}`);
    const rows = grouped.get(trainNumber) ?? [];
    rows.push(row);
    grouped.set(trainNumber, rows);
  }
  for (const trainNumber of allowed) {
    if (!grouped.has(trainNumber)) throw new Error(`Korail station rows missing TAGO ITX train: ${safeToken(trainNumber)}`);
  }
  return grouped;
}

export function analyzeStationSequences({ grouped, canonical, passengerStopCodes, planByTrain, runDate }) {
  const stationMappings = new Map();
  const stationSequences = [];
  let missingTimestampStopCount = 0;
  let requiredTimestampFieldCount = 0;
  let populatedTimestampFieldCount = 0;
  for (const [trainNumber, trainRows] of [...grouped.entries()].sort(([left], [right]) => naturalCompare(left, right))) {
    const ordered = orderedTrainRows(trainRows, trainNumber);
    const directionCodes = new Set(ordered.map(({ row }) => korailDirectionCode(row.uppln_dn_se_cd, trainNumber)));
    if (directionCodes.size !== 1) throw new Error(`Korail ITX direction mismatch: ${safeToken(trainNumber)}`);
    const selected = selectPassengerStops({ ordered, canonical, passengerStopCodes, stationMappings, trainNumber });
    const stops = assignCanonicalLineIds(selected.stops, trainNumber);
    const plan = planByTrain.get(trainNumber);
    validateCanonicalTrip(stops, ordered, trainNumber, plan, runDate);
    missingTimestampStopCount += selected.missingTimestampStopCount;
    requiredTimestampFieldCount += selected.requiredTimestampFieldCount;
    populatedTimestampFieldCount += selected.populatedTimestampFieldCount;
    stationSequences.push({
      trainNumber,
      directionCode: [...directionCodes][0],
      originStationName: plan.dptre_stn_nm,
      destinationStationName: plan.arvl_stn_nm,
      stops,
    });
  }
  return {
    stationMappings,
    stationSequences,
    missingTimestampStopCount,
    requiredTimestampFieldCount,
    populatedTimestampFieldCount,
  };
}

export function orderedTrainRows(trainRows, trainNumber) {
  const ordered = trainRows
    .map((row) => ({ row, sequence: positiveInteger(row.trn_run_sn, "trn_run_sn") }))
    .sort((left, right) => left.sequence - right.sequence);
  if (new Set(ordered.map(({ sequence }) => sequence)).size !== ordered.length) {
    throw new Error(`Korail ITX duplicate trn_run_sn: ${safeToken(trainNumber)}`);
  }
  return ordered;
}

export function selectPassengerStops({ ordered, canonical, passengerStopCodes, stationMappings, trainNumber }) {
  const stops = [];
  let missingTimestampStopCount = 0;
  let requiredTimestampFieldCount = 0;
  let populatedTimestampFieldCount = 0;
  const passengerRows = ordered.flatMap(({ row, sequence }, index) => {
    const stopCode = String(row.stop_se_cd);
    const expectedStopName = passengerStopCodes.get(stopCode);
    if (!expectedStopName) return [];
    if (normalize(expectedStopName) !== normalize(row.stop_se_nm)) {
      throw new Error(`Korail ITX passenger stop name mismatch: ${safeToken(trainNumber)}/${safeLabel(row.stn_nm)}`);
    }
    const matches = canonicalStationMatches(canonical, normalizeStationName(row.stn_nm));
    const station = matches.length === 1 ? matches[0] : null;
    return [{ row, sequence, index, station, stopCode }];
  });
  for (const [index, { row, sequence, station, stopCode }] of passengerRows.entries()) {
    if (!station) throw new Error(`Korail ITX passenger stop canonical mapping missing: ${safeToken(trainNumber)}/${safeLabel(row.stn_nm)}`);
    const arrivalTimestamp = validProviderTimestamp(row.trn_arvl_dt);
    const departureTimestamp = validProviderTimestamp(row.trn_dptre_dt);
    if (index > 0) {
      requiredTimestampFieldCount += 1;
      if (arrivalTimestamp !== null) populatedTimestampFieldCount += 1;
    }
    if (index < passengerRows.length - 1) {
      requiredTimestampFieldCount += 1;
      if (departureTimestamp !== null) populatedTimestampFieldCount += 1;
    }
    if ((index > 0 && arrivalTimestamp === null)
      || (index < passengerRows.length - 1 && departureTimestamp === null)) missingTimestampStopCount += 1;
    stationMappings.set(`${row.stn_cd}|${station.stationId}`, {
      providerStationCode: String(row.stn_cd),
      providerStationName: String(row.stn_nm),
      canonicalStationId: station.stationId,
      lineSequence: station.lineSequence,
    });
    stops.push({
      providerSequence: sequence,
      providerStationCode: String(row.stn_cd),
      providerStationName: String(row.stn_nm),
      canonicalStationId: station.stationId,
      lineSequence: station.lineSequence,
      lineMemberships: station.lineMemberships,
      stopCode,
      stopName: String(row.stop_se_nm),
      arrivalTimestamp,
      departureTimestamp,
    });
  }
  return { stops, missingTimestampStopCount, requiredTimestampFieldCount, populatedTimestampFieldCount };
}

export function assignCanonicalLineIds(stops, trainNumber) {
  const resolved = stops.map((stop) => ({
    ...stop,
    canonicalLineId: Number.isInteger(stop.lineSequence) ? LINE_ID : null,
  }));
  const lineIndexes = resolved.flatMap((stop, index) => Number.isInteger(stop.lineSequence) ? [index] : []);
  const firstLineIndex = lineIndexes[0];
  const lastLineIndex = lineIndexes.at(-1);
  if (firstLineIndex === undefined || lastLineIndex === undefined) {
    throw new Error(`Korail ITX canonical line segment missing: ${safeToken(trainNumber)}`);
  }
  resolveOutsideSegmentLine(resolved, 0, firstLineIndex, trainNumber);
  resolveOutsideSegmentLine(resolved, lastLineIndex, resolved.length - 1, trainNumber);
  if (resolved.some(({ canonicalLineId }) => canonicalLineId === null)) {
    throw new Error(`Korail ITX outside-line segment mapping is incomplete: ${safeToken(trainNumber)}`);
  }
  return resolved;
}

export function resolveOutsideSegmentLine(stops, start, end, trainNumber) {
  if (start === end || stops.slice(start, end + 1).every(({ canonicalLineId }) => canonicalLineId === LINE_ID)) return;
  const common = stops.slice(start, end + 1).reduce((shared, stop) => {
    const memberships = new Set(stop.lineMemberships.map(({ lineId }) => lineId));
    return shared === null ? memberships : new Set([...shared].filter((lineId) => memberships.has(lineId)));
  }, null);
  const candidates = [...(common ?? [])].filter((lineId) => lineId !== LINE_ID).sort(codepointCompare);
  const selectedLineId = candidates.includes(CAPITAL_APPROACH_LINE_ID)
    ? CAPITAL_APPROACH_LINE_ID
    : candidates.length === 1 ? candidates[0] : null;
  if (selectedLineId === null) {
    throw new Error(`Korail ITX outside-line segment mapping is missing or ambiguous: ${safeToken(trainNumber)}`);
  }
  for (let index = start; index <= end; index += 1) {
    if (stops[index].canonicalLineId === null) stops[index].canonicalLineId = selectedLineId;
  }
}

export function validateCanonicalTrip(stops, ordered, trainNumber, plan, runDate) {
  if (stops.length < 2) {
    const observed = ordered.slice(0, 30).map(({ row }) => (
      `${safeLabel(row.stn_nm)}:${safeLabel(row.stop_se_cd)}:${safeLabel(row.stop_se_nm)}`
    ));
    throw new Error(
      `Korail ITX trip must have at least 2 canonical stops: ${safeToken(trainNumber)}; observed=${observed.join(",")}`,
    );
  }
  const stationIds = stops.map(({ canonicalStationId }) => canonicalStationId);
  if (new Set(stationIds).size !== stationIds.length) {
    throw new Error(`Korail ITX duplicate canonical stop: ${safeToken(trainNumber)}`);
  }
  const lineStops = stops.filter(({ lineSequence }) => Number.isInteger(lineSequence));
  if (lineStops.length < 2) throw new Error(`Korail ITX trip must have at least 2 canonical line stops: ${safeToken(trainNumber)}`);
  if (validProviderTimestamp(plan.trn_plan_dptre_dt) === null || validProviderTimestamp(plan.trn_plan_arvl_dt) === null) {
    throw new Error(`Korail ITX plan timestamp missing: ${safeToken(trainNumber)}`);
  }
  const planDepartureSeconds = timestampSeconds(plan.trn_plan_dptre_dt, runDate, `plan departure[${safeToken(trainNumber)}]`);
  const planArrivalSeconds = timestampSeconds(plan.trn_plan_arvl_dt, runDate, `plan arrival[${safeToken(trainNumber)}]`);
  if (planDepartureSeconds > planArrivalSeconds) throw new Error(`Korail ITX plan arrival must follow departure: ${safeToken(trainNumber)}`);
  if (stops[0].departureTimestamp !== null
    && timestampSeconds(stops[0].departureTimestamp, runDate, `first stop departure[${safeToken(trainNumber)}]`)
      !== planDepartureSeconds) {
    throw new Error(`Korail ITX plan departure does not match first stop departure: ${safeToken(trainNumber)}`);
  }
  if (stops.at(-1).arrivalTimestamp !== null
    && timestampSeconds(stops.at(-1).arrivalTimestamp, runDate, `last stop arrival[${safeToken(trainNumber)}]`)
      !== planArrivalSeconds) {
    throw new Error(`Korail ITX plan arrival does not match last stop arrival: ${safeToken(trainNumber)}`);
  }
  if (normalizeStationName(stops[0].providerStationName) !== normalizeStationName(plan.dptre_stn_nm)
    || normalizeStationName(stops.at(-1).providerStationName) !== normalizeStationName(plan.arvl_stn_nm)) {
    throw new Error(`Korail ITX plan endpoint mismatch: ${safeToken(trainNumber)}`);
  }
  validateLineSequenceOnly(lineStops, trainNumber);
}

export function materializeAnalyzedKorailItxRows(analyzed, kricServiceDayCode, runDate) {
  const transitTrips = [];
  const transitStopTimes = [];
  const serviceId = { "8": "weekday-kric", "7": "saturday-kric", "9": "holiday-kric" }[kricServiceDayCode];
  if (serviceId === undefined) throw new Error("kricServiceDayCode must be 7, 8, or 9");
  for (const trip of analyzed.stationSequences) {
    const rows = trip.stops.map((stop) => {
      const timestampContext = `${safeToken(trip.trainNumber)}/${safeLabel(stop.providerStationName)}/${safeLabel(stop.stopCode)}`;
      const arrivalSeconds = timestampSeconds(
        providerTimestamp(stop.arrivalTimestamp, stop.departureTimestamp, `trn_arvl_dt[${timestampContext}]`),
        runDate,
        `trn_arvl_dt[${timestampContext}]`,
      );
      const departureSeconds = timestampSeconds(
        providerTimestamp(stop.departureTimestamp, stop.arrivalTimestamp, `trn_dptre_dt[${timestampContext}]`),
        runDate,
        `trn_dptre_dt[${timestampContext}]`,
      );
      if (arrivalSeconds > departureSeconds) throw new Error(`Korail ITX arrival must precede departure: ${safeToken(trip.trainNumber)}`);
      return {
        stationId: stop.canonicalStationId,
        lineId: stop.canonicalLineId,
        trnNo: trip.trainNumber,
        dayCd: kricServiceDayCode,
        arrivalSeconds,
        departureSeconds,
        servicePattern: "EXPRESS",
        lineSequence: stop.lineSequence,
      };
    });
    validateProviderOrder(rows, trip.trainNumber);
    const lineRows = rows.filter(({ lineSequence }) => Number.isInteger(lineSequence));
    const directionId = lineRows.at(-1).lineSequence > lineRows[0].lineSequence ? "up" : "down";
    const routeId = `route-${LINE_ID}-${directionId}`;
    const tripId = `${routeId}-${trip.trainNumber}-${kricServiceDayCode}`;
    transitTrips.push({
      id: tripId,
      routeId,
      serviceId,
      tripHeadsign: trip.stops.at(-1).providerStationName,
      directionId,
      servicePattern: "EXPRESS",
      trainNo: trip.trainNumber,
    });
    rows.forEach((row, index) => transitStopTimes.push({
      tripId,
      stopSequence: index + 1,
      stationId: row.stationId,
      lineId: row.lineId,
      arrivalSeconds: row.arrivalSeconds,
      departureSeconds: row.departureSeconds,
    }));
  }
  return {
    transitTrips,
    transitStopTimes,
    trainNumbers: analyzed.trainNumbers,
    stationMappings: analyzed.stationMappings,
  };
}

export function uniqueGyeongchunRouteCode(rows) {
  const matches = rows.filter((row) => row.type === "mrnt_cd" && normalize(row.value) === normalize("경춘선"));
  if (matches.length !== 1) throw new Error("Korail mrnt_cd 경춘선 mapping is missing or ambiguous");
  return {
    code: requiredString(String(matches[0].code), "mrnt_cd.code"),
    value: requiredString(String(matches[0].value), "mrnt_cd.value"),
  };
}

export function passengerStopCodeMappings(rows) {
  const matches = rows.filter((row) => row.type === "stop_se_cd" && isPassengerStopName(row.value));
  if (matches.length === 0) throw new Error("Korail passenger stop code mapping is missing");
  return new Map(matches.map((row) => [
    requiredString(String(row.code), "stop_se_cd.code"),
    requiredString(String(row.value), "stop_se_cd.value"),
  ]));
}

export function isPassengerStopName(value) {
  return PASSENGER_STOP_NAMES.has(normalize(value));
}

export function validateTrainNumberEvidence(evidence, kricServiceDayCode) {
  if (evidence?.artifactKind !== "tago-itx-cheongchun-roster-evidence" || evidence?.serviceId !== "ITX_CHEONGCHUN") {
    throw new Error("TAGO ITX train number evidence is invalid");
  }
  if (evidence.kricServiceDayCode !== kricServiceDayCode) throw new Error("TAGO/Korail service day code mismatch");
  if (!Number.isInteger(evidence.expectedOdCount) || evidence.expectedOdCount <= 0
    || evidence.completedOdCount !== evidence.expectedOdCount || evidence.failedOdCount !== 0) {
    throw new Error("TAGO ITX OD matrix evidence is incomplete");
  }
  if (![evidence.stationSetHash, evidence.odMatrixHash, evidence.evidenceHash]
    .every((value) => /^[a-f0-9]{64}$/.test(value ?? ""))) {
    throw new Error("TAGO ITX roster hash is invalid");
  }
  if (!Array.isArray(evidence.trainNumbers) || !Array.isArray(evidence.itineraries)
    || evidence.trainNumbers.length === 0 || evidence.itineraries.length === 0) {
    throw new Error("TAGO ITX train number evidence is incomplete");
  }
  const roster = new Set(evidence.trainNumbers.map(normalizeTrainNumber));
  const itineraryTrains = new Set(evidence.itineraries.map(({ trainNumber }) => normalizeTrainNumber(trainNumber)));
  if (roster.size !== evidence.trainNumbers.length || !sameSet(roster, itineraryTrains)) {
    throw new Error("TAGO ITX roster/itinerary train number set mismatch");
  }
}

export function validateTagoOdJoin(materialized, evidence, dayCd, runDate) {
  if (evidence.serviceDate !== runDate) throw new Error("Korail/TAGO ITX service date mismatch");
  const tripsByNumber = new Map(materialized.trainNumbers.map((trainNumber) => [
    trainNumber,
    materialized.transitTrips.find(({ id }) => id.endsWith(`-${trainNumber}-${dayCd}`)),
  ]));
  for (const [index, itinerary] of evidence.itineraries.entries()) {
    const trainNumber = normalizeTrainNumber(itinerary.trainNumber);
    const departureStationId = requiredString(itinerary.departureStationId, `itineraries[${index}].departureStationId`);
    const arrivalStationId = requiredString(itinerary.arrivalStationId, `itineraries[${index}].arrivalStationId`);
    const trip = tripsByNumber.get(trainNumber);
    if (!trip) throw new Error(`Korail trip missing TAGO ITX train: ${safeToken(trainNumber)}`);
    const stops = materialized.transitStopTimes.filter(({ tripId }) => tripId === trip.id);
    const departure = stops.filter(({ stationId }) => stationId === departureStationId);
    const arrival = stops.filter(({ stationId }) => stationId === arrivalStationId);
    if (departure.length !== 1 || arrival.length !== 1) throw new Error(`Korail ITX canonical endpoint mismatch: ${safeToken(trainNumber)}`);
    if (departure[0].departureSeconds !== isoServiceSeconds(itinerary.departureAt, runDate, `itineraries[${index}].departureAt`)
      || arrival[0].arrivalSeconds !== isoServiceSeconds(itinerary.arrivalAt, runDate, `itineraries[${index}].arrivalAt`)) {
      throw new Error(`Korail/TAGO ITX endpoint time mismatch: ${safeToken(trainNumber)}`);
    }
  }
}

export function uniqueRowsByTrain(rows, runDate, label) {
  const result = new Map();
  for (const row of rows) {
    if (String(row.run_ymd) !== runDate) throw new Error(`Korail ${label} run date mismatch`);
    const trainNumber = normalizeTrainNumber(row.trn_no);
    if (result.has(trainNumber)) throw new Error(`Korail ${label} duplicate train: ${safeToken(trainNumber)}`);
    result.set(trainNumber, row);
  }
  return result;
}

export function validateProviderOrder(rows, trainNumber) {
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index - 1].departureSeconds > rows[index].arrivalSeconds) {
      throw new Error(`Korail ITX stop time is not monotonic: ${safeToken(trainNumber)}`);
    }
  }
  validateLineSequenceOnly(rows.filter(({ lineSequence }) => Number.isInteger(lineSequence)), trainNumber);
}

export function validateLineSequenceOnly(rows, trainNumber) {
  let direction = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const step = Math.sign(rows[index].lineSequence - rows[index - 1].lineSequence);
    if (step === 0 || (direction !== 0 && step !== direction)) {
      throw new Error(`Korail ITX stop order must follow canonical lineSequence: ${safeToken(trainNumber)}`);
    }
    direction ||= step;
  }
}

export function legacyDaejeonCounts(plans, infoRows, trainNumbers) {
  const allowed = new Set(trainNumbers.map(normalizeTrainNumber));
  const isAllowed = (row) => allowed.has(normalizeTrainNumber(row.trn_no));
  const legacyDaejeonRowCount = infoRows.filter((row) => (
    isAllowed(row) && normalizeStationName(row.stn_nm) === normalizeStationName("대전")
  )).length;
  const legacyYongsanDaejeonTripCount = plans.filter((row) => {
    if (!isAllowed(row)) return false;
    const endpoints = [row.dptre_stn_nm, row.arvl_stn_nm].map(normalizeStationName);
    return endpoints.includes(normalizeStationName("용산")) && endpoints.includes(normalizeStationName("대전"));
  }).length;
  return { legacyDaejeonRowCount, legacyYongsanDaejeonTripCount };
}
