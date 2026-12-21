#!/usr/bin/env node
// KRIC 4호선 시각표 수집+재구성 러너 (③b→③c 연결).
// 로스터(subwayRouteInfo 캡처) → 계획(plan-kric-line4-collection) → KRIC 라이브 호출 →
// normalizer(#1803) → 재구성 코어(#1797) → transitTrips/transitStopTimes 산출물.
//
// 실행: KRIC_SERVICE_KEY=... node collect-kric-line4-timetables.mjs \
//         --roster tools/datapack/sources/kric-line4-route-roster-20260706.json \
//         --line-id seoul-4 --service-pattern-evidence <evidence.json> \
//         --output <out.json> [--day-cds 8,7,9] [--no-express]
//
// serviceKey는 URL 로그·산출물에 남기지 않는다(#1397 공통 규칙).
import { isMainModule } from "../lib/is-main-module.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { buildKricLine4CollectionPlan } from "./plan-kric-line4-collection.mjs";
import { normalizeKricSubwayTimetable } from "./normalize-kric-timetable.mjs";
import { reconstructTransitTrips } from "./reconstruct-transit-trips.mjs";
import { cleanupPackDir, openPack } from "../route-map/pack-io.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { classifyKricTransportFailure } from "./collect-kric-accessibility-snapshots.mjs";
import { fetchBytesWithSourceRetry, isTransientKricResultCode, kricJsonResultCodeOf } from "./lib/source-collection-retry.mjs";
import {
  assertCompleteSaturdayNoData,
  buildCollectionTimestamps,
  buildOperationTrainDiagnosticArtifact,
  buildRawCollectionInventory,
  buildRawResponseRecord,
  buildReconstructionAnomalyDiagnosticArtifact,
  buildServicePatternObservation,
  buildTimetableNoDataObservation,
  buildTrainDiagnosticArtifact,
  classifyKricTimetablePayload,
  normalizeTrainNumber,
  selectServicePatternProbeRequest,
  summarizeOperationTrainDiagnosticArtifact,
  summarizeTrainDiagnosticArtifact,
  validateKricLine4PilotCollectionArtifact,
  validateServicePatternEvidence,
  validateTimetableNoDataEvidence,
} from "./lib/kric-line4-diagnostics.mjs";

export {
  assertCompleteSaturdayNoData,
  buildCollectionTimestamps,
  buildOperationTrainDiagnosticArtifact,
  buildRawCollectionInventory,
  buildRawResponseRecord,
  buildReconstructionAnomalyDiagnosticArtifact,
  buildServicePatternObservation,
  buildTimetableNoDataObservation,
  buildTrainDiagnosticArtifact,
  classifyKricTimetablePayload,
  selectServicePatternProbeRequest,
  summarizeOperationTrainDiagnosticArtifact,
  summarizeTrainDiagnosticArtifact,
  validateKricLine4PilotCollectionArtifact,
  validateServicePatternEvidence,
  validateTimetableNoDataEvidence,
};

const SERVICE_ID_BY_DAY_CD = { "8": "weekday-kric", "7": "saturday-kric", "9": "holiday-kric" };

export function buildCollectionContext(roster, lineId, fixture = null, servicePatternByExptCd) {
  const stationIdByProviderStation = {};
  const lineIdByProviderLine = {};
  const lineSequenceByStationLine = {};
  const canonical = fixture ? canonicalStationIndex(fixture, lineId) : null;
  for (const station of roster.stations) {
    const canonicalStation = canonical?.get(normalizeStationName(station.stinNm));
    if (canonical && !canonicalStation) {
      throw new Error(`KRIC roster station has no canonical mapping: ${station.stinCd}/${station.stinNm}`);
    }
    const stationId = canonicalStation?.stationId ?? `station-${lineId}-${station.stinCd}`;
    stationIdByProviderStation[`${station.railOprIsttCd}|${roster.lnCd}|${station.stinCd}`] = stationId;
    lineIdByProviderLine[`${station.railOprIsttCd}|${roster.lnCd}`] = lineId;
    lineSequenceByStationLine[`${stationId}|${lineId}`] = canonicalStation?.lineSequence ?? station.stinConsOrdr;
  }
  const pilotEndpointStationIds = lineId === "seoul-4"
    ? ["433", "448"].map((stationCode) => {
      const matches = roster.stations.filter(({ stinCd }) => stinCd === stationCode);
      if (matches.length !== 1) throw new Error(`KRIC pilot endpoint station is not unique: ${stationCode}`);
      const station = matches[0];
      return stationIdByProviderStation[`${station.railOprIsttCd}|${roster.lnCd}|${station.stinCd}`];
    })
    : [];
  return {
    stationIdByProviderStation,
    lineIdByProviderLine,
    lineSequenceByStationLine,
    routeIdByLineDirection: { [`${lineId}|up`]: `route-${lineId}-up`, [`${lineId}|down`]: `route-${lineId}-down` },
    serviceIdByDayCd: SERVICE_ID_BY_DAY_CD,
    servicePatternByExptCd: requireServicePatternMapping(servicePatternByExptCd),
    pilotEndpointStationIds,
  };
}

export function buildCollectionContextFromPack(roster, lineId, packPath, servicePatternByExptCd) {
  const opened = openPack(packPath, "kric-canonical-");
  try {
    const rows = opened.db.prepare(`
      SELECT stations.id, stations.name_ko, station_lines.line_sequence
      FROM station_lines
      JOIN stations ON stations.id = station_lines.station_id
      WHERE station_lines.line_id = ?
      ORDER BY station_lines.line_sequence, stations.id
    `).all(lineId);
    return buildCollectionContext(roster, lineId, { packs: [{
      stations: rows.map(({ id, name_ko }) => ({ id, nameKo: name_ko })),
      stationLines: rows.map(({ id, line_sequence }) => ({ stationId: id, lineId, lineSequence: line_sequence })),
    }] }, servicePatternByExptCd);
  } finally {
    opened.db.close();
    cleanupPackDir(opened.dir);
  }
}

export function filterRowsByTrainNumbers(rows, trainNumbers) {
  if (!Array.isArray(trainNumbers) || trainNumbers.length === 0) {
    throw new Error("train number filter must be a non-empty array");
  }
  const allowed = new Set(trainNumbers.map(normalizeTrainNumber));
  const filtered = rows.filter((row) => allowed.has(normalizeTrainNumber(row.trnNo)));
  if (filtered.some(({ servicePattern }) => servicePattern !== "LOCAL" && servicePattern !== "EXPRESS")) {
    throw new Error("filtered rows must have servicePattern LOCAL or EXPRESS");
  }
  return filtered;
}

export function validateItxOdJoin(rows, evidence) {
  if (evidence?.serviceId !== "ITX_CHEONGCHUN") throw new Error("ITX OD evidence serviceId is invalid");
  const dayCd = evidence?.kricServiceDayCode;
  if (!["7", "8", "9"].includes(dayCd)) throw new Error("kricServiceDayCode must be 7, 8, or 9");
  const departureStationId = evidence?.departureStation?.canonicalStationId;
  const arrivalStationId = evidence?.arrivalStation?.canonicalStationId;
  if (typeof departureStationId !== "string" || typeof arrivalStationId !== "string") {
    throw new Error("ITX OD evidence canonical endpoint mappings are required");
  }
  if (!Array.isArray(evidence.trainNumbers) || !Array.isArray(evidence.itineraries)
    || evidence.trainNumbers.length === 0 || evidence.trainNumbers.length !== evidence.itineraries.length) {
    throw new Error("ITX OD evidence trainNumbers and itineraries must be complete and unique");
  }
  const rowsByTrain = new Map();
  for (const row of rows) {
    const trainNumber = normalizeTrainNumber(row.trnNo);
    const key = `${trainNumber}|${row.dayCd}`;
    const grouped = rowsByTrain.get(key) ?? [];
    grouped.push(row);
    rowsByTrain.set(key, grouped);
  }
  const itineraryNumbers = new Set();
  for (const [index, itinerary] of evidence.itineraries.entries()) {
    const trainNumber = normalizeTrainNumber(itinerary?.trainNumber);
    if (itineraryNumbers.has(trainNumber)) throw new Error(`ITX OD evidence duplicate train number: ${trainNumber}`);
    itineraryNumbers.add(trainNumber);
    const trainRows = rowsByTrain.get(`${trainNumber}|${dayCd}`) ?? [];
    const departures = trainRows.filter(({ stationId }) => stationId === departureStationId);
    const arrivals = trainRows.filter(({ stationId }) => stationId === arrivalStationId);
    if (departures.length === 0 || arrivals.length === 0) {
      throw new Error(`ITX timetable missing OD endpoint row: ${trainNumber}`);
    }
    if (departures.length !== 1 || arrivals.length !== 1) {
      throw new Error(`ITX timetable duplicate OD endpoint row: ${trainNumber}`);
    }
    const expectedDeparture = isoServiceSeconds(itinerary.departureAt, `itineraries[${index}].departureAt`);
    const expectedArrival = isoServiceSeconds(itinerary.arrivalAt, `itineraries[${index}].arrivalAt`);
    if (departures[0].departureSeconds !== expectedDeparture || arrivals[0].arrivalSeconds !== expectedArrival) {
      throw new Error(`ITX timetable OD time mismatch: ${trainNumber}`);
    }
  }
  const declared = new Set(evidence.trainNumbers.map(normalizeTrainNumber));
  if (declared.size !== evidence.trainNumbers.length || declared.size !== itineraryNumbers.size
    || [...declared].some((trainNumber) => !itineraryNumbers.has(trainNumber))) {
    throw new Error("ITX OD evidence trainNumbers and itineraries do not match");
  }
}

function isoServiceSeconds(value, label) {
  const match = /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2}):(\d{2})\+09:00$/.exec(String(value ?? ""));
  if (!match) throw new Error(`${label} must use Asia/Seoul ISO timestamp`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (hours > 23 || minutes > 59 || seconds > 59) throw new Error(`${label} is invalid`);
  return (hours < 3 ? hours + 24 : hours) * 3600 + minutes * 60 + seconds;
}

function evidenceServiceDayCds(evidence) {
  if (!["7", "8", "9"].includes(evidence?.kricServiceDayCode)) {
    throw new Error("kricServiceDayCode must be 7, 8, or 9");
  }
  return new Set([evidence.kricServiceDayCode]);
}

export function validateKricTimetablePayload(payload) {
  const code = payload?.header?.resultCode;
  if (code !== "00") {
    const safeCode = /^[A-Za-z0-9._-]{1,32}$/.test(String(code ?? "")) ? code : "UNKNOWN";
    throw new Error(`KRIC timetable provider resultCode ${safeCode}`);
  }
  if (!Array.isArray(payload.body)) throw new Error("KRIC timetable body must be an array");
  return payload.body;
}

export function assertCompleteKricCollection(failedRequestCount, requestCount, perRequest = []) {
  if (failedRequestCount !== 0) {
    const diagnostics = [...new Set(perRequest.flatMap(({ error }) => error ? [error] : []))].slice(0, 10);
    const suffix = diagnostics.length === 0 ? "" : `; diagnostics=${diagnostics.join(",")}`;
    throw new Error(`KRIC timetable collection failed requests: ${failedRequestCount}/${requestCount}${suffix}`);
  }
}

export function selectKricPilotReconstructionRows(rows, endpointStationIds = [
  "station-seoul-4-433",
  "station-seoul-4-448",
]) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError("KRIC pilot reconstruction rows must be a non-empty array");
  }
  const requiredStationIds = new Set(endpointStationIds);
  if (!Array.isArray(endpointStationIds) || endpointStationIds.length !== 2
    || requiredStationIds.size !== 2
    || endpointStationIds.some((stationId) => typeof stationId !== "string" || stationId.length === 0)) {
    throw new TypeError("KRIC pilot endpoint station IDs are invalid");
  }
  const groups = new Map();
  for (const row of rows) {
    for (const field of ["stationId", "lineId", "trnNo", "dayCd"]) {
      if (typeof row?.[field] !== "string" || row[field].length === 0) {
        throw new TypeError(`KRIC pilot reconstruction row ${field} is invalid`);
      }
    }
    const key = `${row.lineId}|${row.trnNo}|${row.dayCd}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  const selectedRows = [];
  const excludedGroups = [];
  for (const key of [...groups.keys()].sort(codepointCompare)) {
    const group = groups.get(key);
    const stationIds = [...new Set(group.map(({ stationId }) => stationId))]
      .sort(codepointCompare);
    if ([...requiredStationIds].every((stationId) => stationIds.includes(stationId))) {
      selectedRows.push(...group);
      continue;
    }
    const { lineId, trnNo, dayCd } = group[0];
    excludedGroups.push({
      lineId,
      trnNo,
      dayCd,
      rowCount: group.length,
      stationIds,
      reason: "OUTSIDE_PILOT_CORRIDOR",
    });
  }
  if (selectedRows.length === 0) {
    throw new Error("KRIC collection has no paired pilot reconstruction rows");
  }
  return { rows: selectedRows, excludedGroups };
}

export function classifyKricRowsForReconstruction(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError("KRIC reconstruction rows must be a non-empty array");
  }
  const groups = new Map();
  for (const row of rows) {
    for (const field of ["stationId", "lineId", "trnNo", "dayCd"]) {
      if (typeof row?.[field] !== "string" || row[field].length === 0) {
        throw new TypeError(`KRIC reconstruction row ${field} is invalid`);
      }
    }
    const key = `${row.lineId}|${row.trnNo}|${row.dayCd}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }

  const classifiedRows = [];
  const excludedNonStopRows = [];
  for (const key of [...groups.keys()].sort(codepointCompare)) {
    const ordered = groups.get(key).toSorted((left, right) => {
      const leftSeconds = left.departureSeconds ?? left.arrivalSeconds;
      const rightSeconds = right.departureSeconds ?? right.arrivalSeconds;
      if (!Number.isInteger(leftSeconds) || !Number.isInteger(rightSeconds)) {
        throw new TypeError(`KRIC reconstruction row time is invalid: ${key}`);
      }
      return leftSeconds - rightSeconds || codepointCompare(left.stationId, right.stationId);
    });
    const stationIds = new Set();
    let previousSeconds = null;
    ordered.forEach((row, index) => {
      const orderSeconds = row.departureSeconds ?? row.arrivalSeconds;
      if (stationIds.has(row.stationId)) {
        throw new Error(`KRIC reconstruction group has duplicate station: ${key}`);
      }
      stationIds.add(row.stationId);
      if (previousSeconds !== null && orderSeconds === previousSeconds) {
        throw new Error(`KRIC reconstruction group has duplicate service time: ${key}`);
      }
      previousSeconds = orderSeconds;

      if (row.arrivalSeconds === null) {
        if (index === 0) {
          if (row.stopRole !== "ORIGIN" || !Number.isInteger(row.departureSeconds)) {
            throw new Error(`KRIC reconstruction first row origin is invalid: ${key}`);
          }
          classifiedRows.push(row);
          return;
        }
        // #862 QA 결정(2026-10-01): 급행 표시(exptCd)가 없어도 중간역의 dptTm-only 행은 통과(비정차)다.
        // exptCd 기반 분류와 reason을 구분한다. 끝 역의 도착 누락은 비정차로 보지 않는다.
        const expressPassage = row.servicePattern === "EXPRESS";
        if (!Number.isInteger(row.departureSeconds) || (!expressPassage && index === ordered.length - 1)) {
          throw new Error(`KRIC ${row.servicePattern ?? "UNKNOWN"} intermediate row has missing arrival: ${key}`);
        }
        excludedNonStopRows.push({
          stationId: row.stationId,
          lineId: row.lineId,
          trnNo: row.trnNo,
          dayCd: row.dayCd,
          passageSeconds: row.departureSeconds,
          servicePattern: row.servicePattern,
          reason: expressPassage ? "EXPRESS_NO_ARRIVAL" : "NO_ARRIVAL_DEPARTURE_ONLY",
        });
        return;
      }
      if (row.departureSeconds === null && index !== ordered.length - 1) {
        throw new Error(`KRIC intermediate row has missing departure: ${key}`);
      }
      classifiedRows.push(row);
    });
  }
  return { rows: classifiedRows, excludedNonStopRows };
}

export function redactKricCredential(text, key) {
  let redacted = String(text);
  for (const value of [key, key ? encodeURIComponent(key) : ""]) {
    if (value) redacted = redacted.split(value).join("[KEY]");
  }
  return redacted;
}

// 키가 든 요청 URL은 여기서만 만들고, fetchWithRetry의 모든 오류(HTTP·전송·Retry-After)는 URL 없이 분류된 문구만 담는다.
export function fetchKricRequest(request, key, options) {
  return fetchWithRetry(kricRequestUrl(request, key), options);
}

function requireServicePatternMapping(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("servicePatternByExptCd is required");
  }
  const entries = value instanceof Map ? [...value.entries()] : Object.entries(value);
  for (const [code, servicePattern] of entries) {
    if ((code !== null && (typeof code !== "string" || code.trim() === ""))
      || (servicePattern !== "LOCAL" && servicePattern !== "EXPRESS")) {
      throw new Error("servicePatternByExptCd values must be LOCAL or EXPRESS");
    }
  }
  if (entries.length === 0) throw new Error("servicePatternByExptCd is required");
  return value;
}

function canonicalStationIndex(fixture, lineId) {
  const pack = fixture?.packs?.[0];
  if (!pack || !Array.isArray(pack.stations) || !Array.isArray(pack.stationLines)) {
    throw new Error("canonical fixture stations and stationLines are required");
  }
  const stationById = new Map(pack.stations.map((station) => [station.id, station]));
  const index = new Map();
  for (const stationLine of pack.stationLines.filter((entry) => entry.lineId === lineId)) {
    const station = stationById.get(stationLine.stationId);
    if (!station || !Number.isInteger(stationLine.lineSequence)) {
      throw new Error(`canonical fixture line mapping is invalid: ${stationLine.stationId}`);
    }
    const name = normalizeStationName(station.nameKo);
    if (index.has(name)) throw new Error(`duplicate canonical station name on line: ${name}`);
    index.set(name, { stationId: station.id, lineSequence: stationLine.lineSequence });
  }
  if (index.size === 0) throw new Error(`canonical fixture has no stations for line: ${lineId}`);
  return index;
}

function normalizeStationName(value) {
  return String(value ?? "").replace(/\([^)]*\)/g, "").replace(/[^\p{L}\p{N}]+/gu, "").toLocaleLowerCase("ko-KR");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args["inspect-train-diagnostic"]) {
    const artifact = JSON.parse(await readFile(args["inspect-train-diagnostic"], "utf8"));
    const summary = artifact?.artifactKind === "kric-line4-timetable-operation-train-diagnostic"
      ? summarizeOperationTrainDiagnosticArtifact(artifact)
      : summarizeTrainDiagnosticArtifact(artifact);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  const roster = JSON.parse(await readFile(args.roster, "utf8"));
  const lineId = args["line-id"] ?? "seoul-4";
  const fixture = args["canonical-fixture"]
    ? JSON.parse(await readFile(args["canonical-fixture"], "utf8"))
    : null;
  const trainNumberEvidence = args["train-number-evidence"]
    ? JSON.parse(await readFile(args["train-number-evidence"], "utf8"))
    : null;
  const key = process.env.KRIC_SERVICE_KEY;
  if (!key) {
    throw new Error("KRIC_SERVICE_KEY env is required");
  }
  const plan = buildKricLine4CollectionPlan(roster, {
    dayCds: args["day-cds"] ? args["day-cds"].split(",") : undefined,
    includeExpress: args.express !== "false",
    operation: args.operation,
  });
  if (args["service-pattern-probe-request-key"] && args["no-data-probe-request-key"]) {
    throw new Error("use only one evidence probe request key");
  }
  if (args["no-data-probe-request-key"]) {
    if (!args.output) {
      throw new Error("no-data probe --output is required");
    }
    const request = selectServicePatternProbeRequest(plan, args["no-data-probe-request-key"]);
    const rawResponse = await fetchKricRequest(request, key);
    const observation = buildTimetableNoDataObservation(
      request,
      rawResponse,
      JSON.parse(rawResponse),
    );
    await writeFile(args.output, `${JSON.stringify(observation, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(observation, null, 2)}\n`);
    return;
  }
  if (args["service-pattern-probe-request-key"]) {
    if (!args.output) {
      throw new Error("service-pattern probe --output is required");
    }
    const request = selectServicePatternProbeRequest(
      plan,
      args["service-pattern-probe-request-key"],
    );
    const rawResponse = await fetchKricRequest(request, key);
    const rows = validateKricTimetablePayload(JSON.parse(rawResponse));
    const observation = buildServicePatternObservation(request, rawResponse, rows);
    await writeFile(args.output, `${JSON.stringify(observation, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(observation, null, 2)}\n`);
    return;
  }
  if (args["operation-diagnostic-train-number"]) {
    if (args.operation !== "subwayTimetable" || args["day-cds"] !== "8" || !args.output) {
      throw new Error("operation train diagnostic requires --operation subwayTimetable --day-cds 8 --output");
    }
    const rawResponses = [];
    const providerRows = [];
    const perRequest = [];
    let failed = 0;
    for (const request of plan.requests) {
      try {
        const rawResponse = await fetchKricRequest(request, key);
        const rows = validateKricTimetablePayload(JSON.parse(rawResponse));
        if (rows.length === 0) {
          throw new Error("KRIC operation train diagnostic response rows must be non-empty");
        }
        rawResponses.push(buildRawResponseRecord(request, rawResponse));
        providerRows.push(...rows);
        perRequest.push({ requestKey: request.requestKey, resultCode: "00", rows: rows.length });
      } catch (error) {
        failed += 1;
        perRequest.push({ requestKey: request.requestKey, error: redactKricCredential(String(error.message), key) });
      }
    }
    assertCompleteKricCollection(failed, plan.requestCount, perRequest);
    const artifact = buildOperationTrainDiagnosticArtifact({
      operation: plan.operation,
      lineId,
      trainNumber: args["operation-diagnostic-train-number"],
      plan,
      rawResponses,
      providerRows,
      timestamps: buildCollectionTimestamps(),
    });
    await writeFile(args.output, `${JSON.stringify(artifact, null, 2)}\n`);
    const { rawResponseInventory: _raw, rows: _rows, ...summary } = artifact;
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  if (fixture && args["canonical-pack"]) {
    throw new Error("use only one of --canonical-fixture or --canonical-pack");
  }
  if (!args["service-pattern-evidence"]) {
    throw new Error("--service-pattern-evidence is required");
  }
  if (!args["no-data-evidence"]) {
    throw new Error("--no-data-evidence is required");
  }
  if (args["train-diagnostic-number"] && !args.output) {
    throw new Error("train diagnostic --output is required");
  }
  const servicePatternByExptCd = validateServicePatternEvidence(
    JSON.parse(await readFile(args["service-pattern-evidence"], "utf8")),
  );
  const noDataEvidence = validateTimetableNoDataEvidence(
    JSON.parse(await readFile(args["no-data-evidence"], "utf8")),
  );
  const context = args["canonical-pack"]
    ? buildCollectionContextFromPack(roster, lineId, args["canonical-pack"], servicePatternByExptCd)
    : buildCollectionContext(roster, lineId, fixture, servicePatternByExptCd);

  const intermediate = [];
  const perRequest = [];
  const rawResponses = [];
  let failed = 0;
  for (const request of plan.requests) {
    try {
      const rawResponse = await fetchKricRequest(request, key);
      const payload = JSON.parse(rawResponse);
      const { classification, rows } = classifyKricTimetablePayload(payload, request, noDataEvidence);
      if (classification === noDataEvidence.classification.state) {
        rawResponses.push(buildRawResponseRecord(request, rawResponse));
        perRequest.push({ requestKey: request.requestKey, classification, resultCode: "03", rows: 0, normalized: 0 });
        continue;
      }
      // servicePattern은 evidence-backed closed exptCd mapping이 있어야만 normalizer가 해석한다.
      const normalized = normalizeKricSubwayTimetable(rows, context);
      intermediate.push(...normalized);
      rawResponses.push(buildRawResponseRecord(request, rawResponse));
      perRequest.push({ requestKey: request.requestKey, classification, resultCode: "00", rows: rows.length, normalized: normalized.length });
    } catch (error) {
      failed += 1;
      perRequest.push({ requestKey: request.requestKey, error: redactKricCredential(String(error.message), key) });
    }
  }

  assertCompleteKricCollection(failed, plan.requestCount, perRequest);
  if (args["reconstruction-anomaly-diagnostic"]) {
    if (args["reconstruction-anomaly-diagnostic"] !== "true" || !args.output) {
      throw new Error("reconstruction anomaly diagnostic requires value true and --output");
    }
    const diagnostic = buildReconstructionAnomalyDiagnosticArtifact({
      lineId,
      plan,
      rawResponses,
      rows: intermediate,
      timestamps: buildCollectionTimestamps(),
    });
    await writeFile(args.output, `${JSON.stringify(diagnostic, null, 2)}\n`);
    const { rawResponseInventory: _raw, ...summary } = diagnostic;
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  if (args["train-diagnostic-number"]) {
    const diagnostic = buildTrainDiagnosticArtifact({
      lineId,
      trainNumber: args["train-diagnostic-number"],
      plan,
      rawResponses,
      rows: intermediate,
      timestamps: buildCollectionTimestamps(),
    });
    await writeFile(args.output, `${JSON.stringify(diagnostic, null, 2)}\n`);
    const { rawResponseInventory: _raw, rows: _rows, ...summary } = diagnostic;
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }
  assertCompleteSaturdayNoData(plan, perRequest, noDataEvidence);
  const selected = selectKricPilotReconstructionRows(intermediate, context.pilotEndpointStationIds);
  const classified = classifyKricRowsForReconstruction(selected.rows);
  const evidenceDayCds = trainNumberEvidence ? evidenceServiceDayCds(trainNumberEvidence) : null;
  if (trainNumberEvidence && trainNumberEvidence.serviceId !== "ITX_CHEONGCHUN") {
    throw new Error("ITX OD evidence serviceId is invalid");
  }
  const reconstructionRows = trainNumberEvidence
    ? filterRowsByTrainNumbers(classified.rows, trainNumberEvidence.trainNumbers)
      .filter(({ dayCd }) => evidenceDayCds.has(dayCd))
    : classified.rows;
  if (trainNumberEvidence && reconstructionRows.length === 0) {
    const available = [...new Set(intermediate.map(({ trnNo }) => trnNo))]
      .sort((left, right) => left.localeCompare(right, "ko", { numeric: true }))
      .slice(-50);
    const express = [...new Set(intermediate.filter(({ servicePattern }) => servicePattern === "EXPRESS").map(({ trnNo }) => trnNo))]
      .sort((left, right) => left.localeCompare(right, "ko", { numeric: true }));
    const diagnostics = [...new Set(perRequest.map(({ resultCode, error }) => resultCode ?? error ?? "UNKNOWN"))].slice(0, 10);
    throw new Error(
      `KRIC timetable contains no rows matching TAGO train numbers; diagnostics=${diagnostics.join(",")}; ` +
      `availableTail=${available.join(",")}; express=${express.join(",")}`,
    );
  }
  if (trainNumberEvidence) validateItxOdJoin(reconstructionRows, trainNumberEvidence);
  const { transitTrips, transitStopTimes } = reconstructTransitTrips(reconstructionRows, context);
  const rawResponseInventory = buildRawCollectionInventory(plan, rawResponses);
  const timestamps = buildCollectionTimestamps();
  const artifact = {
    artifactKind: "kric-line4-timetable-collection",
    sourceId: "kric-subway-route-info",
    lineId,
    operation: plan.operation,
    ...timestamps,
    requestCount: plan.requestCount,
    failedRequestCount: failed,
    expectedNoDataRequestCount: perRequest.filter(({ classification }) => classification === noDataEvidence.classification.state).length,
    intermediateRowCount: intermediate.length,
    excludedOutsidePilotGroupCount: selected.excludedGroups.length,
    excludedOutsidePilotGroups: selected.excludedGroups,
    excludedNonStopRowCount: classified.excludedNonStopRows.length,
    excludedNonStopRows: classified.excludedNonStopRows,
    reconstructionRowCount: reconstructionRows.length,
    ...(trainNumberEvidence ? {
      trainNumberFilter: {
        sourceArtifactKind: trainNumberEvidence.artifactKind,
        serviceId: trainNumberEvidence.serviceId,
        trainNumberCount: trainNumberEvidence.trainNumbers.length,
        evidenceHash: trainNumberEvidence.evidenceHash,
      },
    } : {}),
    transitTripCount: transitTrips.length,
    transitStopTimeCount: transitStopTimes.length,
    rawResponseInventory,
    perRequest,
    transitTrips,
    transitStopTimes,
  };
  if (args.output) {
    await writeFile(args.output, `${JSON.stringify(artifact, null, 2)}\n`);
  }
  const {
    transitTrips: _t,
    transitStopTimes: _s,
    excludedNonStopRows: _e,
    excludedOutsidePilotGroups: _o,
    perRequest: _p,
    rawResponseInventory: _r,
    ...summary
  } = artifact;
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

function kricRequestUrl(request, key) {
  return `${request.endpoint}?serviceKey=${encodeURIComponent(key)}&format=json&railOprIsttCd=${request.params.railOprIsttCd}&dayCd=${request.params.dayCd}&lnCd=${request.params.lnCd}&stinCd=${request.params.stinCd}`;
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag.startsWith("--")) {
      throw new Error(`unexpected argument: ${flag}`);
    }
    if (flag === "--no-express") {
      args.express = "false";
      continue;
    }
    args[flag.slice(2)] = argv[index + 1];
    index += 1;
  }
  return args;
}

// 요청과 본문 읽기를 한 번의 시도로 묶어 원천 수집 표준 정책(lib/source-collection-retry.mjs, Refs #870)으로 재시도하고 본문 텍스트를 돌려준다.
// 일시 오류는 HTTP 429·500·502·503·504, 전송 오류, KRIC 일시 resultCode(01·02·04·05·99)다. 그 밖의 HTTP 상태는 즉시 실패하고, 소진해도 원문 없이 분류된 코드만 남긴다.
export const DEFAULT_KRIC_TIMETABLE_TIMEOUT_MS = 15_000;

export async function fetchWithRetry(url, {
  timeoutMs = DEFAULT_KRIC_TIMETABLE_TIMEOUT_MS,
  fetchImpl = fetch,
  sleep,
  budget,
  random,
} = {}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || typeof fetchImpl !== "function") {
    throw new TypeError("KRIC timetable retry options are invalid");
  }
  const { response, bytes } = await fetchBytesWithSourceRetry({
    url,
    fetchImpl,
    accept: "application/json",
    label: "KRIC timetable",
    timeoutMs,
    isTransientResult: ({ bytes: body }) => isTransientKricResultCode(kricJsonResultCodeOf(body)),
    transportFailure: (failure) => new Error(`KRIC timetable transport failure: ${classifyKricTransportFailure(failure) ?? "NETWORK_UNKNOWN"}`),
    sleep,
    budget,
    random,
  });
  if (!response.ok) throw new Error(`KRIC timetable HTTP ${response.status}`);
  return bytes.toString("utf8");
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
