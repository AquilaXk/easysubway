import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";

const SOURCE_ARTIFACT_IDS = new Set(["kric-subway-timetable", "kric-subway-route-info"]);
const LINE_ID = "seoul-4";
// 프로토콜·로스터 고정 수량: 4호선 로스터 51개 역 × 3개 dayCd(8·7·9) = 153건, 토요일(dayCd=7) 무응답 51건.
const EXPECTED_STATIONS_PER_DAY_CD = 51;
const EXPECTED_REQUEST_COUNT = EXPECTED_STATIONS_PER_DAY_CD * 3;
const EXPECTED_NO_DATA_REQUEST_COUNT = EXPECTED_STATIONS_PER_DAY_CD;
const PILOT_REQUEST_KEY_PATTERN = /^subwayTimetableExp\|[^|]+\|[^|]+\|([789])$/;
const ACTIVE_PILOT_SERVICE_IDS = new Set(["weekday-kric", "holiday-kric"]);
// 도메인 불변식: 재구성된 모든 열차 운행(trip)은 출발·도착 최소 2개 정차 시각을 가져야 한다.
const MIN_STOPS_PER_TRIP = 2;
// 임의(휴리스틱) 절단·폭증 가드: 상류 시각표 개정에 따른 정상 건수 변동을 허용하되 부분 수집·조인 폭증은 Fail-Closed로 차단한다.
// 참고 실측치(2026-10-01 / 2026-12-13): intermediate 32,677~32,693, reconstruction 21,645~21,687, trips 458, nonStop 0~42, outside 415.
const MIN_INTERMEDIATE_ROW_COUNT = 10_000;
const MAX_INTERMEDIATE_ROW_COUNT = 200_000;
const MIN_RECONSTRUCTION_ROW_COUNT = 5_000;
const MAX_RECONSTRUCTION_ROW_COUNT = 150_000;
const MIN_TRANSIT_TRIP_COUNT = 100;
const MAX_TRANSIT_TRIP_COUNT = 5_000;
const MAX_EXCLUDED_OUTSIDE_PILOT_GROUP_COUNT = 5_000;
const MAX_EXCLUDED_NON_STOP_ROW_COUNT = 5_000;

export function normalizeTrainNumber(value) {
  const digits = String(value ?? "").replace(/\D+/g, "").replace(/^0+/, "");
  if (digits === "") throw new Error(`invalid train number: ${value ?? "missing"}`);
  return digits;
}

export function hasExactKeys(value, expectedKeys) {
  return value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && JSON.stringify(Object.keys(value).sort(codepointCompare))
      === JSON.stringify([...expectedKeys].sort(codepointCompare));
}

export function buildServicePatternObservation(request, rawResponse, rows) {
  if (request?.operation !== "subwayTimetableExp") {
    throw new Error("service-pattern probe requires subwayTimetableExp");
  }
  const params = request.params ?? {};
  for (const field of ["railOprIsttCd", "dayCd", "lnCd", "stinCd"]) {
    if (typeof params[field] !== "string" || params[field].length === 0) {
      throw new Error(`service-pattern probe request.${field} is required`);
    }
  }
  const expectedRequestKey = [
    request.operation,
    params.railOprIsttCd,
    params.stinCd,
    params.dayCd,
  ].join("|");
  if (request.requestKey !== expectedRequestKey) {
    throw new Error("service-pattern probe requestKey does not match request params");
  }
  if (typeof rawResponse !== "string" || rawResponse.length === 0) {
    throw new Error("service-pattern probe raw response is required");
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("service-pattern probe response rows must be non-empty");
  }

  const counts = new Map();
  for (const row of rows) {
    if (!Object.hasOwn(row ?? {}, "exptCd")) {
      throw new Error("service-pattern probe response row exptCd is required");
    }
    if (row.exptCd !== null && typeof row.exptCd !== "string") {
      throw new Error("service-pattern probe response row exptCd must be a string or null");
    }
    const key = JSON.stringify(row.exptCd);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const observedExptCd = [...counts]
    .map(([key, count]) => ({ value: JSON.parse(key), count }))
    .sort((left, right) => {
      if (left.value === null) return right.value === null ? 0 : -1;
      if (right.value === null) return 1;
      return left.value < right.value ? -1 : left.value > right.value ? 1 : 0;
    });

  return {
    schemaVersion: 1,
    artifactKind: "kric-subway-timetable-service-pattern-observation",
    sourceId: "kric-subway-timetable",
    operation: request.operation,
    request: {
      requestKey: request.requestKey,
      railOprIsttCd: params.railOprIsttCd,
      dayCd: params.dayCd,
      lnCd: params.lnCd,
      stinCd: params.stinCd,
    },
    response: {
      rawSha256: sha256(rawResponse),
      rowCount: rows.length,
      observedExptCd,
    },
  };
}

export function selectServicePatternProbeRequest(plan, requestKey) {
  const matches = (plan?.requests ?? []).filter((request) => request.requestKey === requestKey);
  if (matches.length !== 1) {
    throw new Error("service-pattern probe request key must match exactly one tracked request");
  }
  return matches[0];
}

export function buildTimetableNoDataObservation(request, rawResponse, payload) {
  if (request?.operation !== "subwayTimetableExp" || request?.params?.dayCd !== "7") {
    throw new Error("timetable no-data probe requires subwayTimetableExp dayCd=7");
  }
  const params = request.params;
  const expectedRequestKey = [
    request.operation,
    params.railOprIsttCd,
    params.stinCd,
    params.dayCd,
  ].join("|");
  if (request.requestKey !== expectedRequestKey) {
    throw new Error("timetable no-data probe requestKey does not match request params");
  }
  if (typeof rawResponse !== "string" || rawResponse.length === 0) {
    throw new Error("timetable no-data probe raw response is required");
  }
  const resultCode = payload?.header?.resultCode;
  const resultMsg = payload?.header?.resultMsg;
  if (resultCode !== "03" || typeof resultMsg !== "string" || resultMsg.trim() === "") {
    throw new Error("timetable no-data probe requires provider resultCode 03 and message");
  }
  const body = payload?.body;
  if (body != null && (!Array.isArray(body) || body.length !== 0)) {
    throw new Error("timetable no-data probe body must be empty");
  }
  return {
    schemaVersion: 1,
    artifactKind: "kric-subway-timetable-no-data-observation",
    sourceId: "kric-subway-timetable",
    operation: request.operation,
    request: {
      requestKey: request.requestKey,
      railOprIsttCd: params.railOprIsttCd,
      dayCd: params.dayCd,
      lnCd: params.lnCd,
      stinCd: params.stinCd,
    },
    response: {
      rawSha256: sha256(rawResponse),
      resultCode,
      resultMsg,
      bodyRowCount: Array.isArray(body) ? body.length : 0,
    },
  };
}

export function validateServicePatternEvidence(evidence) {
  const expectedTopKeys = [
    "artifactKind",
    "mapping",
    "officialDocumentationUrl",
    "operation",
    "probe",
    "providerResultCode",
    "schemaVersion",
    "sourceId",
    "sourceIssue",
  ];
  if (!hasExactKeys(evidence, expectedTopKeys)
    || evidence.schemaVersion !== 1
    || evidence.artifactKind !== "kric-subway-timetable-service-pattern-evidence"
    || evidence.sourceIssue !== 28
    || evidence.sourceId !== "kric-subway-timetable"
    || evidence.officialDocumentationUrl !== "https://data.kric.go.kr/rips/M_01_02/detail.do?id=434&service=trainUseInfo&operation=subwayTimetableExp"
    || evidence.operation !== "subwayTimetableExp"
    || evidence.providerResultCode !== "00") {
    throw new Error("service-pattern evidence identity is invalid");
  }

  const probe = evidence.probe;
  if (!hasExactKeys(probe, ["observedExptCd", "rawSha256", "requestKey", "rowCount"])
    || probe.requestKey !== "subwayTimetableExp|S1|433|8"
    || probe.rawSha256 !== "7a930f324ceb68dfc99f8543da5b442489355b743987235c031aafdedbd202fc"
    || probe.rowCount !== 473
    || JSON.stringify(probe.observedExptCd) !== JSON.stringify([
      { value: null, count: 466 },
      { value: "1", count: 7 },
    ])) {
    throw new Error("service-pattern evidence probe identity is invalid");
  }

  if (JSON.stringify(evidence.mapping) !== JSON.stringify([
    { exptCd: null, servicePattern: "LOCAL" },
    { exptCd: "1", servicePattern: "EXPRESS" },
  ])) {
    throw new Error("service-pattern evidence closed mapping is invalid");
  }
  return new Map(evidence.mapping.map(({ exptCd, servicePattern }) => [exptCd, servicePattern]));
}

export function validateTimetableNoDataEvidence(evidence) {
  if (!hasExactKeys(evidence, [
    "artifactKind",
    "classification",
    "officialDocumentationUrl",
    "operation",
    "probe",
    "schemaVersion",
    "sourceId",
    "sourceIssue",
  ])
    || evidence.schemaVersion !== 1
    || evidence.artifactKind !== "kric-subway-timetable-no-data-evidence"
    || evidence.sourceIssue !== 28
    || evidence.sourceId !== "kric-subway-timetable"
    || evidence.officialDocumentationUrl !== "https://data.kric.go.kr/rips/M_01_02/detail.do?id=434&service=trainUseInfo&operation=subwayTimetableExp"
    || evidence.operation !== "subwayTimetableExp"
    || JSON.stringify(evidence.probe) !== JSON.stringify({
      requestKey: "subwayTimetableExp|S1|433|7",
      rawSha256: "826aedce696396835866fce27ff5f4770ef2a24e9aab1247556a7952972cde14",
      resultCode: "03",
      resultMsg: "데이터가 없습니다.",
      bodyRowCount: 0,
    })
    || JSON.stringify(evidence.classification) !== JSON.stringify({
      state: "EXPECTED_NO_DATA_SATURDAY",
      expectedDayCd: "7",
      expectedRequestCount: 51,
      calendarServiceId: "holiday-kric",
      productionCoverageClaim: false,
    })) {
    throw new Error("timetable no-data evidence identity is invalid");
  }
  return evidence;
}

export function classifyKricTimetablePayload(payload, request, noDataEvidence) {
  const code = payload?.header?.resultCode;
  if (code === "00") {
    if (!Array.isArray(payload.body) || payload.body.length === 0) {
      throw new Error("KRIC timetable success body must be a non-empty array");
    }
    return { classification: "ROWS", rows: payload.body };
  }
  if (code === "03"
    && request?.params?.dayCd === noDataEvidence?.classification?.expectedDayCd
    && payload?.header?.resultMsg === noDataEvidence?.probe?.resultMsg
    && (payload.body == null || (Array.isArray(payload.body) && payload.body.length === 0))) {
    return { classification: noDataEvidence.classification.state, rows: [] };
  }
  const safeCode = /^[A-Za-z0-9._-]{1,32}$/.test(String(code ?? "")) ? code : "UNKNOWN";
  throw new Error(`KRIC timetable provider resultCode ${safeCode}`);
}

export function assertCompleteSaturdayNoData(plan, perRequest, noDataEvidence) {
  const expected = (plan?.requests ?? [])
    .filter((request) => request?.params?.dayCd === noDataEvidence?.classification?.expectedDayCd)
    .map(({ requestKey }) => requestKey);
  const observed = (perRequest ?? [])
    .filter(({ classification }) => classification === noDataEvidence?.classification?.state)
    .map(({ requestKey, resultCode, rows, normalized }) => ({ requestKey, resultCode, rows, normalized }));
  if (expected.length !== noDataEvidence?.classification?.expectedRequestCount
    || observed.length !== expected.length
    || observed.some((entry, index) => entry.requestKey !== expected[index]
      || entry.resultCode !== "03" || entry.rows !== 0 || entry.normalized !== 0)) {
    throw new Error("KRIC timetable Saturday no-data complete-set is invalid");
  }
}

export function buildRawResponseRecord(request, rawResponse) {
  if (typeof request?.requestKey !== "string" || request.requestKey.length === 0) {
    throw new Error("raw response requestKey is required");
  }
  if (typeof rawResponse !== "string" || rawResponse.length === 0) {
    throw new Error("raw provider response bytes are required");
  }
  const bytes = Buffer.from(rawResponse, "utf8");
  return {
    requestKey: request.requestKey,
    rawSha256: sha256(bytes),
    byteSize: bytes.length,
    bodyBase64: bytes.toString("base64"),
  };
}

export function buildRawCollectionInventory(plan, responses) {
  const requests = plan?.requests;
  if (!Array.isArray(requests) || requests.length === 0
    || !Array.isArray(responses) || responses.length !== requests.length) {
    throw new Error("raw response inventory must cover every tracked request");
  }
  const seen = new Set();
  responses.forEach((response, index) => {
    if (!hasExactKeys(response, ["bodyBase64", "byteSize", "rawSha256", "requestKey"])
      || response.requestKey !== requests[index]?.requestKey) {
      throw new Error("raw response inventory request order is invalid");
    }
    if (seen.has(response.requestKey)) {
      throw new Error("raw response inventory request keys must be unique");
    }
    seen.add(response.requestKey);
    if (typeof response.bodyBase64 !== "string" || response.bodyBase64.length === 0
      || !Number.isInteger(response.byteSize) || response.byteSize < 1
      || !/^[a-f0-9]{64}$/.test(response.rawSha256)) {
      throw new Error("raw response identity is invalid");
    }
    const bytes = Buffer.from(response.bodyBase64, "base64");
    if (bytes.toString("base64") !== response.bodyBase64
      || bytes.length !== response.byteSize
      || sha256(bytes) !== response.rawSha256) {
      throw new Error("raw response identity is invalid");
    }
  });
  return {
    responseCount: responses.length,
    inventorySha256: sha256(JSON.stringify(responses)),
    responses,
  };
}

export function buildCollectionTimestamps(now = new Date()) {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error("collection clock must be a valid Date");
  }
  const collectedAt = now.toISOString();
  return { collectedAt, capturedAt: collectedAt.slice(0, 10) };
}

export function buildTrainDiagnosticArtifact({ lineId, trainNumber, plan, rawResponses, rows, timestamps }) {
  const normalizedTrainNumber = normalizeTrainNumber(trainNumber);
  const matchingRows = (rows ?? []).filter(
    (row) => normalizeTrainNumber(row.trnNo) === normalizedTrainNumber,
  );
  if (matchingRows.length === 0) {
    throw new Error(`KRIC timetable train diagnostic has no rows: ${normalizedTrainNumber}`);
  }
  return {
    schemaVersion: 1,
    artifactKind: "kric-line4-timetable-train-diagnostic",
    sourceId: "kric-subway-timetable",
    lineId,
    trainNumber: normalizedTrainNumber,
    ...timestamps,
    requestCount: plan.requests.length,
    rowCount: matchingRows.length,
    rawResponseInventory: buildRawCollectionInventory(plan, rawResponses),
    rows: matchingRows,
  };
}

export function buildOperationTrainDiagnosticArtifact({
  operation,
  lineId,
  trainNumber,
  plan,
  rawResponses,
  providerRows,
  timestamps,
}) {
  if (operation !== "subwayTimetable"
    || plan?.operation !== operation
    || JSON.stringify(plan?.dayCds) !== JSON.stringify(["8"])
    || !Array.isArray(plan?.requests)
    || plan.requests.length === 0
    || plan.requests.some((request) => request?.operation !== operation)) {
    throw new Error("KRIC operation train diagnostic requires subwayTimetable dayCd=8 plan");
  }
  const normalizedTrainNumber = normalizeTrainNumber(trainNumber);
  const trackedRequestKeys = new Set(plan.requests.map((request) => {
    const { railOprIsttCd, dayCd, lnCd, stinCd } = request.params ?? {};
    const expected = `${operation}|${railOprIsttCd}|${stinCd}|${dayCd}`;
    if (request.requestKey !== expected) {
      throw new Error("KRIC operation train diagnostic tracked request identity is invalid");
    }
    return `${railOprIsttCd}|${lnCd}|${stinCd}|${dayCd}`;
  }));
  const matchingRows = [];
  for (const row of providerRows ?? []) {
    if (!hasExactKeys(row, [
      "arvTm",
      "dayCd",
      "dayNm",
      "dptTm",
      "lnCd",
      "railOprIsttCd",
      "stinCd",
      "trnNo",
    ])) {
      throw new Error("KRIC operation train diagnostic provider row schema is invalid");
    }
    for (const field of ["railOprIsttCd", "trnNo", "dayCd", "dayNm", "stinCd", "lnCd"]) {
      if (typeof row[field] !== "string" || row[field].length === 0) {
        throw new Error(`KRIC operation train diagnostic provider row ${field} is invalid`);
      }
    }
    for (const field of ["arvTm", "dptTm"]) {
      if (row[field] !== null && typeof row[field] !== "string") {
        throw new Error(`KRIC operation train diagnostic provider row ${field} is invalid`);
      }
    }
    const requestIdentity = `${row.railOprIsttCd}|${row.lnCd}|${row.stinCd}|${row.dayCd}`;
    if (!trackedRequestKeys.has(requestIdentity)) {
      throw new Error("KRIC operation train diagnostic provider row does not match tracked request");
    }
    if (normalizeTrainNumber(row.trnNo) === normalizedTrainNumber) {
      matchingRows.push(row);
    }
  }
  if (matchingRows.length === 0) {
    throw new Error(`KRIC operation train diagnostic has no rows: ${normalizedTrainNumber}`);
  }
  return {
    schemaVersion: 1,
    artifactKind: "kric-line4-timetable-operation-train-diagnostic",
    sourceId: "kric-subway-timetable",
    operation,
    lineId,
    trainNumber: normalizedTrainNumber,
    ...timestamps,
    requestCount: plan.requests.length,
    rowCount: matchingRows.length,
    rawResponseInventory: buildRawCollectionInventory(plan, rawResponses),
    rows: matchingRows,
  };
}

export function buildReconstructionAnomalyDiagnosticArtifact({
  lineId,
  plan,
  rawResponses,
  rows,
  timestamps,
}) {
  if (typeof lineId !== "string" || lineId.length === 0
    || !Array.isArray(rows) || rows.length === 0) {
    throw new TypeError("KRIC reconstruction anomaly diagnostic inputs are invalid");
  }
  const groups = new Map();
  for (const row of rows) {
    const key = `${row?.lineId}|${row?.trnNo}|${row?.dayCd}`;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const anomalies = [];
  for (const key of [...groups.keys()].sort(codepointCompare)) {
    const ordered = groups.get(key).toSorted((left, right) => {
      const leftSeconds = left.departureSeconds ?? left.arrivalSeconds;
      const rightSeconds = right.departureSeconds ?? right.arrivalSeconds;
      if (!Number.isInteger(leftSeconds) || !Number.isInteger(rightSeconds)) {
        throw new TypeError(`KRIC reconstruction anomaly row time is invalid: ${key}`);
      }
      return leftSeconds - rightSeconds || codepointCompare(left.stationId, right.stationId);
    });
    ordered.forEach((row, rowIndex) => {
      const common = {
        stationId: row.stationId,
        lineId: row.lineId,
        trnNo: row.trnNo,
        dayCd: row.dayCd,
        rowIndex,
        rowCount: ordered.length,
        arrivalSeconds: row.arrivalSeconds,
        departureSeconds: row.departureSeconds,
        servicePattern: row.servicePattern,
      };
      if (row.arrivalSeconds === null && rowIndex > 0) {
        anomalies.push({
          ...common,
          missingField: "arvTm",
          classification: row.servicePattern === "EXPRESS"
            ? "APPROVED_EXPRESS_NON_STOP"
            : "BLOCKING_LOCAL_MISSING_ARRIVAL",
        });
      }
      if (row.departureSeconds === null && rowIndex < ordered.length - 1) {
        anomalies.push({
          ...common,
          missingField: "dptTm",
          classification: row.servicePattern === "LOCAL"
            ? "BLOCKING_LOCAL_MISSING_DEPARTURE"
            : "BLOCKING_EXPRESS_MISSING_DEPARTURE",
        });
      }
    });
  }
  const approvedExpressNonStopCount = anomalies.filter(
    ({ classification }) => classification === "APPROVED_EXPRESS_NON_STOP",
  ).length;
  return {
    schemaVersion: 1,
    artifactKind: "kric-line4-timetable-reconstruction-anomaly-diagnostic",
    sourceId: "kric-subway-timetable",
    lineId,
    ...timestamps,
    requestCount: plan?.requests?.length,
    rowCount: rows.length,
    anomalyCount: anomalies.length,
    approvedExpressNonStopCount,
    blockingAnomalyCount: anomalies.length - approvedExpressNonStopCount,
    rawResponseInventory: buildRawCollectionInventory(plan, rawResponses),
    anomalies,
  };
}

export function summarizeTrainDiagnosticArtifact(artifact) {
  if (artifact?.artifactKind !== "kric-line4-timetable-train-diagnostic"
    || artifact.sourceId !== "kric-subway-timetable"
    || typeof artifact.lineId !== "string" || artifact.lineId.length === 0
    || typeof artifact.trainNumber !== "string" || artifact.trainNumber.length === 0
    || typeof artifact.collectedAt !== "string" || Number.isNaN(Date.parse(artifact.collectedAt))
    || !Array.isArray(artifact.rows) || artifact.rows.length === 0
    || artifact.rowCount !== artifact.rows.length
    || artifact.rawResponseInventory?.responseCount !== artifact.requestCount) {
    throw new Error("KRIC train diagnostic artifact identity is invalid");
  }
  return {
    artifactKind: "kric-line4-timetable-train-diagnostic-summary",
    sourceId: artifact.sourceId,
    lineId: artifact.lineId,
    trainNumber: artifact.trainNumber,
    collectedAt: artifact.collectedAt,
    rowCount: artifact.rows.length,
    rows: artifact.rows.map((row, rowIndex) => ({
      rowIndex,
      stationId: row.stationId,
      arrivalSeconds: row.arrivalSeconds,
      departureSeconds: row.departureSeconds,
      stopRole: row.stopRole,
      servicePattern: row.servicePattern,
    })),
  };
}

export function summarizeOperationTrainDiagnosticArtifact(artifact) {
  if (artifact?.artifactKind !== "kric-line4-timetable-operation-train-diagnostic"
    || artifact.sourceId !== "kric-subway-timetable"
    || artifact.operation !== "subwayTimetable"
    || typeof artifact.lineId !== "string" || artifact.lineId.length === 0
    || typeof artifact.trainNumber !== "string" || artifact.trainNumber.length === 0
    || typeof artifact.collectedAt !== "string" || Number.isNaN(Date.parse(artifact.collectedAt))
    || !Number.isInteger(artifact.requestCount) || artifact.requestCount < 1
    || artifact.rawResponseInventory?.responseCount !== artifact.requestCount
    || !Array.isArray(artifact.rows) || artifact.rows.length === 0
    || artifact.rowCount !== artifact.rows.length
    || artifact.rows.some((row) => !hasExactKeys(row, [
      "arvTm",
      "dayCd",
      "dayNm",
      "dptTm",
      "lnCd",
      "railOprIsttCd",
      "stinCd",
      "trnNo",
    ]))) {
    throw new Error("KRIC operation train diagnostic artifact identity is invalid");
  }
  return {
    artifactKind: "kric-line4-timetable-operation-train-diagnostic-summary",
    sourceId: artifact.sourceId,
    operation: artifact.operation,
    lineId: artifact.lineId,
    trainNumber: artifact.trainNumber,
    collectedAt: artifact.collectedAt,
    requestCount: artifact.requestCount,
    rowCount: artifact.rows.length,
    rows: artifact.rows.map((row) => ({
      railOprIsttCd: row.railOprIsttCd,
      trnNo: row.trnNo,
      dayCd: row.dayCd,
      dayNm: row.dayNm,
      stinCd: row.stinCd,
      lnCd: row.lnCd,
      arvTm: row.arvTm,
      dptTm: row.dptTm,
    })),
  };
}

export function validateKricLine4PilotCollectionArtifact(artifact) {
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    throw new Error("KRIC pilot artifact must be an object");
  }
  requireEqual(artifact.artifactKind, "kric-line4-timetable-collection", "artifactKind");
  if (typeof artifact.sourceId !== "string" || artifact.sourceId.length === 0) {
    throw new Error("KRIC pilot artifact sourceId is required");
  }
  if (!SOURCE_ARTIFACT_IDS.has(artifact.sourceId)) {
    throw new Error(`KRIC pilot artifact sourceId mismatch: ${artifact.sourceId}`);
  }
  requireEqual(artifact.lineId, LINE_ID, "lineId");
  requireEqual(artifact.operation, "subwayTimetableExp", "operation");
  if (artifact.trainNumberFilter != null) {
    throw new Error("KRIC pilot artifact must not include trainNumberFilter");
  }
  requireEqual(artifact.requestCount, EXPECTED_REQUEST_COUNT, "requestCount");
  requireEqual(artifact.failedRequestCount, 0, "failedRequestCount");
  requireEqual(artifact.expectedNoDataRequestCount, EXPECTED_NO_DATA_REQUEST_COUNT, "expectedNoDataRequestCount");
  requireSafeIntegerInRange(artifact.intermediateRowCount, MIN_INTERMEDIATE_ROW_COUNT, MAX_INTERMEDIATE_ROW_COUNT, "intermediateRowCount");
  requireSafeIntegerInRange(artifact.excludedOutsidePilotGroupCount, 0, MAX_EXCLUDED_OUTSIDE_PILOT_GROUP_COUNT, "excludedOutsidePilotGroupCount");
  requireSafeIntegerInRange(artifact.excludedNonStopRowCount, 0, MAX_EXCLUDED_NON_STOP_ROW_COUNT, "excludedNonStopRowCount");
  requireSafeIntegerInRange(artifact.reconstructionRowCount, MIN_RECONSTRUCTION_ROW_COUNT, MAX_RECONSTRUCTION_ROW_COUNT, "reconstructionRowCount");
  requireSafeIntegerInRange(artifact.transitTripCount, MIN_TRANSIT_TRIP_COUNT, MAX_TRANSIT_TRIP_COUNT, "transitTripCount");
  requireSafeIntegerInRange(artifact.transitStopTimeCount, MIN_RECONSTRUCTION_ROW_COUNT, MAX_RECONSTRUCTION_ROW_COUNT, "transitStopTimeCount");
  if (artifact.reconstructionRowCount + artifact.excludedNonStopRowCount > artifact.intermediateRowCount) {
    throw new Error(
      `KRIC pilot artifact reconstructionRowCount + excludedNonStopRowCount (${artifact.reconstructionRowCount + artifact.excludedNonStopRowCount}) exceeds intermediateRowCount (${artifact.intermediateRowCount})`,
    );
  }
  requireEqual(artifact.transitStopTimeCount, artifact.reconstructionRowCount, "transitStopTimeCount");
  if (artifact.transitStopTimeCount < artifact.transitTripCount * MIN_STOPS_PER_TRIP) {
    throw new Error(
      `KRIC pilot artifact transitStopTimeCount (${artifact.transitStopTimeCount}) violates minimum ${MIN_STOPS_PER_TRIP} stops per trip for ${artifact.transitTripCount} trips`,
    );
  }
  if (!Array.isArray(artifact.transitTrips) || !Array.isArray(artifact.transitStopTimes)) {
    throw new TypeError("KRIC pilot artifact transit rows are invalid");
  }
  requireEqual(artifact.transitTrips.length, artifact.transitTripCount, "transitTrips.length");
  requireEqual(artifact.transitStopTimes.length, artifact.transitStopTimeCount, "transitStopTimes.length");
  validatePilotServiceDayCoverage(artifact.transitTrips);
  if (typeof artifact.collectedAt !== "string" || Number.isNaN(Date.parse(artifact.collectedAt))
    || artifact.capturedAt !== artifact.collectedAt.slice(0, 10)) {
    throw new TypeError("KRIC pilot artifact collection time is invalid");
  }
  validateRawResponseInventory(artifact.rawResponseInventory);
  validatePerRequestInventory(artifact);
  if (!Array.isArray(artifact.excludedOutsidePilotGroups)
    || artifact.excludedOutsidePilotGroups.length !== artifact.excludedOutsidePilotGroupCount) {
    throw new TypeError("KRIC pilot artifact excludedOutsidePilotGroups length mismatch");
  }
  if (!Array.isArray(artifact.excludedNonStopRows)
    || artifact.excludedNonStopRows.length !== artifact.excludedNonStopRowCount) {
    throw new TypeError("KRIC pilot artifact excludedNonStopRows length mismatch");
  }
  let excludedOutsideRowCount = 0;
  for (const group of artifact.excludedOutsidePilotGroups) {
    if (!group || typeof group !== "object" || Array.isArray(group)
      || !Number.isSafeInteger(group.rowCount) || group.rowCount < 1) {
      throw new TypeError("KRIC pilot artifact excludedOutsidePilotGroups rowCount is invalid");
    }
    excludedOutsideRowCount += group.rowCount;
  }
  const partitionedRowCount = excludedOutsideRowCount + artifact.excludedNonStopRowCount + artifact.reconstructionRowCount;
  if (partitionedRowCount !== artifact.intermediateRowCount) {
    throw new Error(
      `KRIC pilot artifact row conservation mismatch: outside(${excludedOutsideRowCount}) + nonStop(${artifact.excludedNonStopRowCount}) + reconstruction(${artifact.reconstructionRowCount}) = ${partitionedRowCount} !== intermediate(${artifact.intermediateRowCount})`,
    );
  }
}

function validatePilotServiceDayCoverage(transitTrips) {
  const counts = new Map();
  for (const trip of transitTrips) {
    if (!trip || typeof trip !== "object" || Array.isArray(trip) || !ACTIVE_PILOT_SERVICE_IDS.has(trip.serviceId)) {
      throw new TypeError("KRIC pilot artifact transitTrips serviceId is invalid");
    }
    counts.set(trip.serviceId, (counts.get(trip.serviceId) ?? 0) + 1);
  }
  for (const serviceId of ACTIVE_PILOT_SERVICE_IDS) {
    if ((counts.get(serviceId) ?? 0) < 1) {
      throw new Error(`KRIC pilot artifact missing active serviceId trips: ${serviceId}`);
    }
  }
}

function validatePerRequestInventory(artifact) {
  const perRequest = artifact.perRequest;
  const responses = artifact.rawResponseInventory.responses;
  if (!Array.isArray(perRequest) || perRequest.length !== EXPECTED_REQUEST_COUNT) {
    throw new TypeError("KRIC pilot artifact perRequest inventory is invalid");
  }
  let normalizedSum = 0;
  let noDataCount = 0;
  for (let index = 0; index < EXPECTED_REQUEST_COUNT; index += 1) {
    const entry = perRequest[index];
    const response = responses[index];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)
      || entry.requestKey !== response.requestKey
      || entry.error !== undefined) {
      throw new TypeError("KRIC pilot artifact perRequest entry is invalid");
    }
    const dayCd = PILOT_REQUEST_KEY_PATTERN.exec(entry.requestKey)?.[1];
    if (dayCd === "7") {
      if (entry.resultCode !== "03" || entry.rows !== 0 || entry.normalized !== 0) {
        throw new Error(`KRIC pilot artifact Saturday no-data perRequest entry is invalid: ${entry.requestKey}`);
      }
      noDataCount += 1;
      continue;
    }
    if (entry.resultCode !== "00"
      || !Number.isSafeInteger(entry.rows) || entry.rows < 1
      || !Number.isSafeInteger(entry.normalized) || entry.normalized !== entry.rows) {
      throw new Error(`KRIC pilot artifact active day perRequest entry is invalid: ${entry.requestKey}`);
    }
    normalizedSum += entry.normalized;
  }
  requireEqual(noDataCount, EXPECTED_NO_DATA_REQUEST_COUNT, "perRequest no-data count");
  requireEqual(normalizedSum, artifact.intermediateRowCount, "perRequest normalized row sum");
}

function validateRawResponseInventory(inventory) {
  if (inventory?.responseCount !== EXPECTED_REQUEST_COUNT
    || !Array.isArray(inventory.responses)
    || inventory.responses.length !== EXPECTED_REQUEST_COUNT
    || !/^[a-f0-9]{64}$/.test(inventory.inventorySha256 ?? "")) {
    throw new TypeError("KRIC pilot artifact raw response inventory is invalid");
  }
  const seen = new Set();
  const dayCdCounts = { "8": 0, "7": 0, "9": 0 };
  for (const response of inventory.responses) {
    if (!response || typeof response !== "object" || Array.isArray(response)
      || typeof response.requestKey !== "string" || response.requestKey.length === 0
      || seen.has(response.requestKey)
      || typeof response.bodyBase64 !== "string" || response.bodyBase64.length === 0
      || !Number.isInteger(response.byteSize) || response.byteSize < 1
      || !/^[a-f0-9]{64}$/.test(response.rawSha256 ?? "")) {
      throw new TypeError("KRIC pilot artifact raw response identity is invalid");
    }
    const dayCd = PILOT_REQUEST_KEY_PATTERN.exec(response.requestKey)?.[1];
    if (!dayCd) {
      throw new TypeError("KRIC pilot artifact raw response requestKey is invalid");
    }
    dayCdCounts[dayCd] += 1;
    seen.add(response.requestKey);
    const bytes = Buffer.from(response.bodyBase64, "base64");
    if (bytes.toString("base64") !== response.bodyBase64
      || bytes.length !== response.byteSize
      || sha256(bytes) !== response.rawSha256) {
      throw new TypeError("KRIC pilot artifact raw response identity is invalid");
    }
  }
  for (const dayCd of ["8", "7", "9"]) {
    if (dayCdCounts[dayCd] !== EXPECTED_STATIONS_PER_DAY_CD) {
      throw new Error(`KRIC pilot artifact raw response dayCd=${dayCd} count mismatch: ${dayCdCounts[dayCd]} !== ${EXPECTED_STATIONS_PER_DAY_CD}`);
    }
  }
  if (sha256(JSON.stringify(inventory.responses)) !== inventory.inventorySha256) {
    throw new TypeError("KRIC pilot artifact raw response inventory is invalid");
  }
}

function requireEqual(actual, expected, field) {
  if (actual !== expected) {
    throw new Error(`KRIC pilot artifact ${field} mismatch: ${actual} !== ${expected}`);
  }
}

function requireSafeIntegerInRange(actual, min, max, field) {
  if (!Number.isSafeInteger(actual) || actual < min || actual > max) {
    throw new Error(`KRIC pilot artifact ${field} out of range [${min}, ${max}]: ${actual}`);
  }
}
