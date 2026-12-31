// 코레일 ITX-청춘 운행계획·시간표·3운행일 완전성 수집기.

import { normalizeDataGoKrServiceKey } from "./provider-call-integrity.mjs";
import {
  collectTagoItxCheongchunRoster,
  validateItxServiceDates,
} from "../collect-tago-itx-cheongchun-od.mjs";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  API_ORIGIN,
  DETAIL_URL,
  LINE_ID,
  completenessCatalogSnapshots,
  EXPECTED_FIELDS,
  snapshotStationCatalog,
  kstCalendarDate,
  fetchAll,
  freshUntil,
  operationEvidence,
  normalizeTrainNumber,
  requiredString,
  safeToken,
  safeLabel,
  naturalCompare,
} from "./korail-itx-common.mjs";
import {
  legacyDaejeonCounts,
  validateKorailItxPlans,
  validateKorailItxDepartureOnlySegments,
  analyzeKorailItxRows,
  materializeAnalyzedKorailItxRows,
  uniqueGyeongchunRouteCode,
  passengerStopCodeMappings,
  validateTrainNumberEvidence,
  validateTagoOdJoin,
} from "./korail-itx-materialize.mjs";
import {
  evaluateItxSnapshotAnomaly,
  validateMaterializedProjection,
} from "./korail-itx-candidate-validation.mjs";
import { resolveMajorStopFallback } from "./korail-itx-major-stop-fallback.mjs";

export function buildCompletenessFailedDayEntry({ dayCd, serviceDate, error, roster, failureStage }) {
  if (!roster && error?.rosterEvidence?.schemaVersion === 2
    && error.rosterEvidence.artifactKind === "tago-itx-cheongchun-roster-evidence"
    && error.rosterEvidence.serviceDate === serviceDate
    && error.rosterEvidence.kricServiceDayCode === dayCd
    && error.rosterEvidence.credentialRedacted === true) {
    roster = error.rosterEvidence;
  }
  const failureContext = completenessFailureContext(error) ?? rosterOdFailureContext(roster);
  const failureReasonCode = completenessFailureReason(error);
  const classifiedFailureStage = failureReasonCode === "TAGO_QUOTA_BUDGET_EXHAUSTED"
    || failureReasonCode.startsWith("TAGO_OD_")
    ? "OD_MATERIALIZATION"
    : failureReasonCode.startsWith("KORAIL_PLAN_") ? "PLAN_CORROBORATION" : failureStage;
  return {
    dayCd,
    serviceDate,
    status: "MISSING",
    failureStage: classifiedFailureStage,
    failureReasonCode,
    expectedOdCount: roster?.expectedOdCount ?? 0,
    completedOdCount: roster?.completedOdCount ?? 0,
    failedOdCount: roster?.failedOdCount ?? 0,
    stationSetHash: roster?.stationSetHash ?? sha256(JSON.stringify([])),
    odMatrixHash: roster?.odMatrixHash ?? sha256(JSON.stringify([])),
    trainSetHashes: emptyTrainSetHashes(roster),
    korailPlanSummary: {
      availableCount: 0,
      missingWarningCount: 0,
      duplicateCount: failureReasonCode === "KORAIL_PLAN_DUPLICATE" ? 1 : 0,
      mismatchCount: failureReasonCode === "KORAIL_PLAN_MISMATCH" ? 1 : 0,
    },
    warnings: [],
    reconstructionSummary: roster?.reconstructionSummary ?? emptyReconstructionSummary(),
    legacyDaejeonRowCount: Number.isInteger(error?.legacyDaejeonRowCount) ? error.legacyDaejeonRowCount : 0,
    legacyYongsanDaejeonTripCount: Number.isInteger(error?.legacyYongsanDaejeonTripCount)
      ? error.legacyYongsanDaejeonTripCount : 0,
    ...(roster ? {
      expectedOdCount: roster.expectedOdCount,
      completedOdCount: roster.completedOdCount,
      failedOdCount: roster.failedOdCount,
      stationSetHash: roster.stationSetHash,
      odMatrixHash: roster.odMatrixHash,
      roster,
    } : {}),
    ...(failureContext ? { failureContext } : {}),
  };
}

export async function collectSingleServiceDayCompleteness({
  dayCd,
  serviceDate,
  serviceKey,
  canonicalStations,
  fetchImpl,
  now,
  tagoRequestBudget,
  waitImpl,
  usingDefaultAdmissionCollector,
  collectRosterImpl,
  collectTimetable,
  stationCatalogPackPath,
  catalog,
}) {
  let failureStage = "ROSTER";
  let roster;
  try {
    roster = await collectRosterImpl({
      serviceKey, serviceDate, kricServiceDayCode: dayCd, canonicalStations, fetchImpl, now,
      requestBudget: tagoRequestBudget,
      ...(waitImpl === undefined ? {} : { waitImpl }),
    });
    failureStage = "OD_MATERIALIZATION";
    if (roster.completedOdCount !== roster.expectedOdCount || roster.failedOdCount !== 0) {
      throw new Error("TAGO ITX OD matrix evidence is incomplete");
    }
    if (usingDefaultAdmissionCollector) {
      const directions = new Set(roster.stationSequences?.map(({ directionId }) => directionId));
      if (roster.schemaVersion !== 2 || !directions.has("up") || !directions.has("down")
        || roster.reconstructionSummary?.conflictingTimestampCount !== 0
        || roster.reconstructionSummary?.missingPairCount !== 0
        || roster.reconstructionSummary?.duplicateOdCount !== 0) {
        throw new Error("TAGO_OD_STOP_SEQUENCE_INVALID");
      }
    }
    failureStage = "PLAN_CORROBORATION";
    const timetable = await collectTimetable({
      serviceKey,
      runDate: serviceDate,
      kricServiceDayCode: dayCd,
      stationCatalogPackPath,
      stationCatalogSnapshot: catalog,
      trainNumberEvidence: roster,
      fetchImpl,
      now,
    });
    const timetableSupported = timetable.materialization?.status === "SUPPORTED";
    return {
      dayCd,
      serviceDate,
      status: timetableSupported ? "SUPPORTED" : "MISSING",
      ...(!timetableSupported ? {
        failureStage: "PLAN_CORROBORATION",
        failureReasonCode: timetable.materialization?.status === "MISSING_STATION_TIMES"
          ? timetable.materialization?.stationTimeCapability?.reasonCode ?? "PLANNED_TIME_MISSING"
          : "TIMETABLE_MATERIALIZATION_INCOMPLETE",
      } : {}),
      expectedOdCount: roster.expectedOdCount,
      completedOdCount: roster.completedOdCount,
      failedOdCount: roster.failedOdCount,
      stationSetHash: roster.stationSetHash,
      odMatrixHash: roster.odMatrixHash,
      trainSetHashes: timetable.trainSetHashes ?? emptyTrainSetHashes(roster),
      korailPlanSummary: {
        availableCount: timetable.korailPlanCorroboration?.availableCount ?? 0,
        missingWarningCount: timetable.korailPlanCorroboration?.missingCount ?? 0,
        duplicateCount: timetable.korailPlanCorroboration?.duplicateCount ?? 0,
        mismatchCount: timetable.korailPlanCorroboration?.mismatchCount ?? 0,
      },
      warnings: (timetable.korailPlanCorroboration?.missingTrainNumbers ?? []).map((trainNumber) => ({
        code: "KORAIL_PLAN_NOT_AVAILABLE", trainNumber,
      })),
      reconstructionSummary: roster.reconstructionSummary ?? emptyReconstructionSummary(),
      roster,
      timetable,
    };
  } catch (error) {
    return buildCompletenessFailedDayEntry({ dayCd, serviceDate, error, roster, failureStage });
  }
}

export async function collectKorailItxCheongchunCompleteness({
  serviceKey,
  serviceDates,
  stationCatalogPackPath,
  fetchImpl = fetch,
  now = new Date(),
  replay = false,
  previousAdmittedArtifact = null,
  collectRosterImpl = collectTagoItxCheongchunRoster,
  collectTimetableImpl = null,
  stationCatalogSnapshot = null,
  waitImpl = undefined,
} = {}) {
  serviceKey = normalizeDataGoKrServiceKey(serviceKey);
  const selectedServiceDates = validateItxServiceDates(serviceDates, { now, replay });
  const collectTimetable = collectTimetableImpl ?? (replay
    ? collectKorailItxCheongchunTimetable
    : collectKorailItxCheongchunPlan);
  const usingDefaultAdmissionCollector = (collectTimetableImpl === null && !replay)
    || collectTimetableImpl === collectKorailItxCheongchunPlan;
  requiredString(stationCatalogPackPath, "stationCatalogPackPath");
  const catalog = stationCatalogSnapshot ?? snapshotStationCatalog(stationCatalogPackPath);
  const canonicalStations = catalog.canonical.rosterStations;
  const serviceDays = [];
  const tagoRequestBudget = { limit: 10_000, remaining: 10_000 };
  for (const dayCd of ["8", "7", "9"]) {
    serviceDays.push(await collectSingleServiceDayCompleteness({
      dayCd,
      serviceDate: selectedServiceDates[dayCd],
      serviceKey,
      canonicalStations,
      fetchImpl,
      now,
      tagoRequestBudget,
      waitImpl,
      usingDefaultAdmissionCollector,
      collectRosterImpl,
      collectTimetable,
      stationCatalogPackPath,
      catalog,
    }));
  }
  const complete = serviceDays.length === 3 && serviceDays.every(({ status }) => status === "SUPPORTED");
  const snapshotDiff = complete && !replay
    ? evaluateItxSnapshotAnomaly({ serviceDays, previousArtifact: previousAdmittedArtifact })
    : { policyVersion: "itx-snapshot-anomaly-v1", status: "NOT_EVALUATED", serviceDays: [] };
  const snapshotBlocked = snapshotDiff.status === "CHANGE_REVIEW_REQUIRED";
  const validationStatus = complete ? "SUPPORTED" : "MISSING";
  const admissionStatus = complete
    ? replay ? "REPLAY_ONLY" : snapshotDiff.status
    : "MISSING";
  const artifact = {
    schemaVersion: 2,
    artifactKind: "korail-itx-cheongchun-completeness-evidence",
    serviceId: "ITX_CHEONGCHUN",
    observedAt: now.toISOString(),
    timezone: "Asia/Seoul",
    validationMode: replay ? "REPLAY" : "ADMISSION",
    selectedServiceDates,
    validationStatus,
    admissionStatus,
    admissionEligible: false,
    ...(snapshotBlocked ? {
      failureStage: "SNAPSHOT_DIFF",
      failureReasonCode: "SNAPSHOT_ANOMALY_BLOCKED",
    } : {}),
    allowedConsumerIssues: ["#2145", "#1400", "#2098", "#2099", "#2058", "#2137"],
    legacyDaejeonRowCount: serviceDays.reduce((total, day) => (
      total + (day.timetable?.legacyDaejeonRowCount ?? day.legacyDaejeonRowCount ?? 0)
    ), 0),
    legacyYongsanDaejeonTripCount: serviceDays.reduce((total, day) => (
      total + (day.timetable?.legacyYongsanDaejeonTripCount ?? day.legacyYongsanDaejeonTripCount ?? 0)
    ), 0),
    serviceDays,
    snapshotDiff,
    sourceTimetableArtifact: {
      status: admissionStatus,
      artifactId: `itx-cheongchun-source-timetable-${now.toISOString().replace(/\D/g, "")}`,
      policyVersion: "itx-snapshot-anomaly-v1",
      freshUntil: freshUntil(selectedServiceDates),
    },
    materialization: { status: complete ? "SUPPORTED" : "MISSING" },
    stationCatalogPackIdentity: catalog.identity,
    credentialRedacted: true,
  };
  artifact.evidenceHash = sha256(JSON.stringify(artifact));
  completenessCatalogSnapshots.set(artifact, catalog);
  return artifact;
}

export async function corroborateKorailPartialEndpointPlans({
  selected,
  useCurrentPlanContainment,
  runDate,
  key,
  fetchImpl,
  materialized,
}) {
  const partialEndpointPlans = [
    ...selected.departureOnlyPlans, ...selected.arrivalOnlyPlans, ...selected.neitherPlans,
  ];
  if (partialEndpointPlans.length > 0 && useCurrentPlanContainment) {
    selected.trainNumbers = [
      ...selected.trainNumbers,
      ...partialEndpointPlans.map(({ normalizedTrainNumber }) => normalizedTrainNumber),
    ].sort(naturalCompare);
    selected.trainSetHash = sha256(JSON.stringify(selected.trainNumbers));
    return null;
  }
  if (partialEndpointPlans.length > 0) {
    const runInfo = await fetchAll({
      endpoint: `${API_ORIGIN}/B551457/run/v2/travelerTrainRunInfo2`,
      query: {
        "cond[run_ymd::GTE]": runDate,
        "cond[run_ymd::LTE]": runDate,
      },
      expectedFields: EXPECTED_FIELDS.info,
      key,
      fetchImpl,
    });
    const corroboratedPartialEndpointTrainNumbers = validateKorailItxDepartureOnlySegments({
      infoRows: runInfo.rows,
      departureOnlyPlans: partialEndpointPlans,
      materialized,
      runDate,
    });
    selected.trainNumbers = [...selected.trainNumbers, ...corroboratedPartialEndpointTrainNumbers].sort(naturalCompare);
    selected.trainSetHash = sha256(JSON.stringify(selected.trainNumbers));
    return runInfo;
  }
  return null;
}

export async function collectKorailItxCheongchunPlan({
  serviceKey,
  runDate,
  kricServiceDayCode,
  stationCatalogPackPath,
  trainNumberEvidence,
  fetchImpl = fetch,
  now = new Date(),
  stationCatalogSnapshot = null,
} = {}) {
  const key = normalizeDataGoKrServiceKey(serviceKey);
  if (!/^\d{8}$/.test(runDate ?? "")) throw new Error("runDate must be YYYYMMDD");
  if (!["7", "8", "9"].includes(kricServiceDayCode)) throw new Error("kricServiceDayCode must be 7, 8, or 9");
  requiredString(stationCatalogPackPath, "stationCatalogPackPath");
  if (stationCatalogSnapshot == null) void snapshotStationCatalog(stationCatalogPackPath);
  if (trainNumberEvidence?.schemaVersion !== 2
    || trainNumberEvidence?.artifactKind !== "tago-itx-cheongchun-roster-evidence"
    || trainNumberEvidence.serviceDate !== runDate
    || trainNumberEvidence.kricServiceDayCode !== kricServiceDayCode
    || trainNumberEvidence.completedOdCount !== trainNumberEvidence.expectedOdCount
    || trainNumberEvidence.failedOdCount !== 0) {
    throw new Error("TAGO ITX materialized evidence is invalid");
  }
  const materialized = {
    trainNumbers: trainNumberEvidence.trainNumbers,
    stationSequences: trainNumberEvidence.stationSequences,
    transitTrips: trainNumberEvidence.transitTrips,
    transitStopTimes: trainNumberEvidence.transitStopTimes,
  };
  validateMaterializedProjection(materialized, kricServiceDayCode, "TAGO_OD_STOP_SEQUENCE_INVALID");
  const useCurrentPlanContainment = runDate >= kstCalendarDate(now);
  const plans = await fetchAll({
    endpoint: `${API_ORIGIN}/B551457/run/v2/travelerTrainRunPlan2`,
    query: {
      "cond[run_ymd::GTE]": runDate,
      "cond[run_ymd::LTE]": runDate,
    },
    expectedFields: EXPECTED_FIELDS.plan,
    key,
    fetchImpl,
  });
  const selected = validateKorailItxPlans({
    plans: plans.rows, materialized, runDate,
    allowDepartureOnly: true, allowArrivalOnly: true, allowNeither: true,
    validateTemporalContainment: useCurrentPlanContainment,
  });
  const runInfo = await corroborateKorailPartialEndpointPlans({
    selected,
    useCurrentPlanContainment,
    runDate,
    key,
    fetchImpl,
    materialized,
  });
  // TAGO OD 정차열에 주요역 누락(백양리 뒤 남춘천/가평)이 있으면 코레일 과거 운행일 템플릿으로 그 정차만 보강한다.
  // 누락이 없으면 요청도 하지 않는다. 실패하면 추정하지 않고 오류로 끝나 이 운행일이 MISSING이 된다(fail-closed).
  const fallback = await resolveMajorStopFallback({
    key,
    fetchImpl,
    runDate,
    kricServiceDayCode,
    stationSequences: materialized.stationSequences,
    transitTrips: materialized.transitTrips,
    transitStopTimes: materialized.transitStopTimes,
    planRows: plans.rows,
  });
  if (fallback) {
    materialized.stationSequences = fallback.stationSequences;
    materialized.transitStopTimes = fallback.transitStopTimes;
  }
  const tagoOdTrainSetHash = sha256(JSON.stringify(materialized.trainNumbers.map(normalizeTrainNumber).sort(naturalCompare)));
  const materializedTrainSetHash = sha256(JSON.stringify(
    materialized.stationSequences.map(({ trainNumber }) => normalizeTrainNumber(trainNumber)).sort(naturalCompare),
  ));
  if (tagoOdTrainSetHash !== materializedTrainSetHash) {
    throw new Error("TAGO_OD_STOP_SEQUENCE_INVALID: train set");
  }
  const artifact = {
    schemaVersion: 2,
    artifactKind: "korail-itx-cheongchun-station-sequence-evidence",
    serviceId: "ITX_CHEONGCHUN",
    canonicalLineId: LINE_ID,
    servicePattern: "EXPRESS",
    officialSourceUrl: DETAIL_URL,
    observedAt: now.toISOString(),
    runDate,
    kricServiceDayCode,
    providerResultCode: "0",
    schemaStatus: "EXPECTED",
    requiredTrainNumberSets: ["TAGO_OD", "MATERIALIZED"],
    trainNumbers: materialized.trainNumbers.map(normalizeTrainNumber).sort(naturalCompare),
    trainNumberSets: {
      tagoOd: materialized.trainNumbers.map(normalizeTrainNumber).sort(naturalCompare),
      korailPlan: selected.trainNumbers,
      materialized: materialized.stationSequences.map(({ trainNumber }) => normalizeTrainNumber(trainNumber)).sort(naturalCompare),
    },
    trainSetHashes: {
      tagoOd: tagoOdTrainSetHash,
      korailPlan: selected.trainSetHash,
      materialized: materializedTrainSetHash,
    },
    korailPlanCorroboration: {
      availableCount: selected.trainNumbers.length,
      missingCount: selected.missingTrainNumbers.length,
      duplicateCount: 0,
      mismatchCount: 0,
      warningCodes: selected.missingTrainNumbers.length > 0 ? ["KORAIL_PLAN_NOT_AVAILABLE"] : [],
      missingTrainNumbers: selected.missingTrainNumbers,
      corroboratedTrainSetHash: selected.trainSetHash,
    },
    selectedPlans: selected.selectedPlans,
    stationSequences: materialized.stationSequences,
    transitTrips: materialized.transitTrips,
    transitStopTimes: materialized.transitStopTimes,
    reconstructionSummary: trainNumberEvidence.reconstructionSummary,
    legacyDaejeonRowCount: 0,
    legacyYongsanDaejeonTripCount: 0,
    materialization: { status: "SUPPORTED" },
    ...(fallback ? { stopAugmentation: fallback.stopAugmentation } : {}),
    operations: [
      operationEvidence("travelerTrainRunPlan2", plans),
      ...(runInfo ? [operationEvidence("travelerTrainRunInfo2", runInfo)] : []),
      ...(fallback ? fallback.operations : []),
    ],
    credentialRedacted: true,
  };
  artifact.evidenceHash = sha256(JSON.stringify(artifact));
  return artifact;
}

export async function fetchKorailItxTimetableOperations({ runDate, key, fetchImpl, trainNumbers }) {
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
  const commonQuery = {
    "cond[run_ymd::GTE]": runDate,
    "cond[run_ymd::LTE]": runDate,
  };
  const plans = await fetchAll({
    endpoint: `${API_ORIGIN}/B551457/run/v2/travelerTrainRunPlan2`,
    query: commonQuery,
    expectedFields: EXPECTED_FIELDS.plan,
    key,
    fetchImpl,
  });
  const info = await fetchAll({
    endpoint: `${API_ORIGIN}/B551457/run/v2/travelerTrainRunInfo2`,
    query: { ...commonQuery, "cond[mrnt_cd::EQ]": routeCode.code },
    expectedFields: EXPECTED_FIELDS.info,
    key,
    fetchImpl,
  });
  const { legacyDaejeonRowCount, legacyYongsanDaejeonTripCount } = legacyDaejeonCounts(
    plans.rows,
    info.rows,
    trainNumbers,
  );
  if (legacyDaejeonRowCount !== 0 || legacyYongsanDaejeonTripCount !== 0) {
    const error = new Error("Korail ITX legacy Daejeon data must be zero");
    error.legacyDaejeonRowCount = legacyDaejeonRowCount;
    error.legacyYongsanDaejeonTripCount = legacyYongsanDaejeonTripCount;
    throw error;
  }
  return {
    codes,
    routeCode,
    stopCodes,
    passengerStopCodes,
    plans,
    info,
    legacyDaejeonRowCount,
    legacyYongsanDaejeonTripCount,
  };
}

export function deriveTerminalVariantsAndStationTimeCapability(analyzed) {
  const directions = [...new Set(analyzed.stationSequences.map(({ directionCode }) => directionCode))].sort(codepointCompare);
  if (!directions.includes("U") || !directions.includes("D")) {
    throw new Error("Korail ITX roster must include both directions");
  }
  const terminalVariants = [...new Map(analyzed.stationSequences.map((trip) => {
    const variant = {
      directionCode: trip.directionCode,
      originStationName: trip.originStationName,
      destinationStationName: trip.destinationStationName,
    };
    return [JSON.stringify(variant), variant];
  })).values()].sort((left, right) => (
    codepointCompare(left.directionCode, right.directionCode)
    || naturalCompare(left.originStationName, right.originStationName)
    || naturalCompare(left.destinationStationName, right.destinationStationName)
  ));
  const checkedStopCount = analyzed.stationSequences.reduce((total, trip) => total + trip.stops.length, 0);
  const populatedTimestampStopCount = checkedStopCount - analyzed.missingTimestampStopCount;
  let stationTimeCapabilityStatus = "SUPPORTED";
  let stationTimeCapabilityReasonCode = "OFFICIAL_OPERATION_FIELDS_POPULATED";
  if (analyzed.missingTimestampStopCount > 0) {
    stationTimeCapabilityStatus = analyzed.populatedTimestampFieldCount === 0
      ? "EXPLICITLY_UNSUPPORTED_WITH_EVIDENCE" : "MISSING";
    stationTimeCapabilityReasonCode = analyzed.populatedTimestampFieldCount === 0
      ? "OFFICIAL_OPERATION_FIELDS_EMPTY" : "PARTIAL_OFFICIAL_OPERATION_FIELDS_EMPTY";
  }
  return {
    directions,
    terminalVariants,
    checkedStopCount,
    populatedTimestampStopCount,
    stationTimeCapabilityStatus,
    stationTimeCapabilityReasonCode,
  };
}

export async function collectKorailItxCheongchunTimetable({
  serviceKey,
  runDate,
  kricServiceDayCode,
  stationCatalogPackPath,
  trainNumberEvidence,
  fetchImpl = fetch,
  now = new Date(),
  stationCatalogSnapshot = null,
} = {}) {
  const key = normalizeDataGoKrServiceKey(serviceKey);
  if (!/^\d{8}$/.test(runDate ?? "")) throw new Error("runDate must be YYYYMMDD");
  if (!["7", "8", "9"].includes(kricServiceDayCode)) throw new Error("kricServiceDayCode must be 7, 8, or 9");
  requiredString(stationCatalogPackPath, "stationCatalogPackPath");
  validateTrainNumberEvidence(trainNumberEvidence, kricServiceDayCode);
  const catalog = stationCatalogSnapshot ?? snapshotStationCatalog(stationCatalogPackPath);

  const {
    codes,
    routeCode,
    stopCodes,
    passengerStopCodes,
    plans,
    info,
    legacyDaejeonRowCount,
    legacyYongsanDaejeonTripCount,
  } = await fetchKorailItxTimetableOperations({
    runDate,
    key,
    fetchImpl,
    trainNumbers: trainNumberEvidence.trainNumbers,
  });
  const analyzed = analyzeKorailItxRows({
    plans: plans.rows,
    infoRows: info.rows,
    runDate,
    kricServiceDayCode,
    stationCatalogPackPath,
    stationCatalogSnapshot: catalog,
    trainNumbers: trainNumberEvidence.trainNumbers,
    routeCode: routeCode.code,
    passengerStopCodes,
  });
  const {
    directions,
    terminalVariants,
    checkedStopCount,
    populatedTimestampStopCount,
    stationTimeCapabilityStatus,
    stationTimeCapabilityReasonCode,
  } = deriveTerminalVariantsAndStationTimeCapability(analyzed);
  const materialized = analyzed.missingTimestampStopCount === 0
    ? materializeAnalyzedKorailItxRows(analyzed, kricServiceDayCode, runDate)
    : { transitTrips: [], transitStopTimes: [], trainNumbers: [], stationMappings: analyzed.stationMappings };
  if (analyzed.missingTimestampStopCount === 0) {
    validateTagoOdJoin(materialized, trainNumberEvidence, kricServiceDayCode, runDate);
  }

  return {
    schemaVersion: 1,
    artifactKind: "korail-itx-cheongchun-station-sequence-evidence",
    serviceId: "ITX_CHEONGCHUN",
    canonicalLineId: LINE_ID,
    servicePattern: "EXPRESS",
    officialSourceUrl: DETAIL_URL,
    observedAt: now.toISOString(),
    runDate,
    kricServiceDayCode,
    providerResultCode: "0",
    schemaStatus: "EXPECTED",
    routeCodeMapping: { providerCode: routeCode.code, providerName: routeCode.value },
    stopCodeMappings: [...passengerStopCodes].map(([providerCode, providerName]) => ({ providerCode, providerName })),
    trainNumberFilter: {
      sourceArtifactKind: trainNumberEvidence.artifactKind,
      trainNumberCount: trainNumberEvidence.trainNumbers.length,
      evidenceHash: trainNumberEvidence.evidenceHash,
    },
    trainCount: analyzed.trainNumbers.length,
    stationSequenceRowCount: checkedStopCount,
    stopTimeCount: materialized.transitStopTimes.length,
    trainNumbers: analyzed.trainNumbers,
    stationMappings: analyzed.stationMappings,
    stationSequences: analyzed.stationSequences,
    directions,
    terminalVariants,
    legacyDaejeonRowCount,
    legacyYongsanDaejeonTripCount,
    trainNumberSets: {
      roster: [...new Set(trainNumberEvidence.trainNumbers.map(normalizeTrainNumber))].sort(naturalCompare),
      plan: analyzed.trainNumbers,
      info: analyzed.trainNumbers,
      materialized: materialized.trainNumbers,
    },
    materialization: {
      status: analyzed.missingTimestampStopCount === 0 ? "SUPPORTED" : "MISSING_STATION_TIMES",
      missingTimestampStopCount: analyzed.missingTimestampStopCount,
      stationTimeCapability: {
        status: stationTimeCapabilityStatus,
        reasonCode: stationTimeCapabilityReasonCode,
        checkedStopCount,
        populatedTimestampStopCount,
        requiredTimestampFieldCount: analyzed.requiredTimestampFieldCount,
        populatedTimestampFieldCount: analyzed.populatedTimestampFieldCount,
      },
    },
    operations: [
      operationEvidence("codes2", codes),
      operationEvidence("codes2", stopCodes),
      operationEvidence("travelerTrainRunPlan2", plans),
      operationEvidence("travelerTrainRunInfo2", info),
    ],
    transitTrips: materialized.transitTrips,
    transitStopTimes: materialized.transitStopTimes,
    evidenceHash: sha256(JSON.stringify({
      runDate,
      kricServiceDayCode,
      trainNumberEvidenceHash: trainNumberEvidence.evidenceHash,
      stationMappings: analyzed.stationMappings,
      stationSequences: analyzed.stationSequences,
      plans: plans.rows,
      info: info.rows,
      transitTrips: materialized.transitTrips,
      transitStopTimes: materialized.transitStopTimes,
    })),
    credentialRedacted: true,
  };
}

export function emptyTrainSetHashes(roster) {
  const emptyHash = sha256(JSON.stringify([]));
  const tagoOd = Array.isArray(roster?.trainNumbers)
    ? sha256(JSON.stringify(roster.trainNumbers.map(normalizeTrainNumber).sort(naturalCompare)))
    : emptyHash;
  const materialized = Array.isArray(roster?.stationSequences)
    ? sha256(JSON.stringify(roster.stationSequences.map(({ trainNumber }) => normalizeTrainNumber(trainNumber)).sort(naturalCompare)))
    : emptyHash;
  return { tagoOd, korailPlan: emptyHash, materialized };
}

export function emptyReconstructionSummary() {
  return {
    trainCount: 0,
    stopCount: 0,
    conflictingTimestampCount: 0,
    missingPairCount: 0,
    duplicateOdCount: 0,
  };
}

export function completenessFailureReason(error) {
  const message = error instanceof Error ? error.message : "";
  const fallback = /^(ITX_MAJOR_STOP_FALLBACK_[A-Z0-9_]+)(?::|$)/.exec(message);
  if (fallback) return fallback[1];
  for (const code of [
    "TAGO_QUOTA_BUDGET_EXHAUSTED",
    "TAGO_RETRY_TIME_BUDGET_EXHAUSTED",
    "TAGO_OD_DUPLICATE",
    "TAGO_OD_PAIR_COVERAGE_INCOMPLETE",
    "TAGO_OD_TIME_CONFLICT",
    "TAGO_OD_STOP_SEQUENCE_INVALID",
    "KORAIL_PLAN_DUPLICATE",
    "KORAIL_PLAN_MISMATCH",
  ]) if (message.startsWith(code)) return code;
  if (/HTTP \d+/.test(message)) return "PROVIDER_HTTP_FAILURE";
  if (/transport failure/.test(message)) return "PROVIDER_TRANSPORT_FAILURE";
  if (/pagination incomplete/.test(message)) return "PROVIDER_PAGINATION_INCOMPLETE";
  if (/schema mismatch/.test(message)) return "PROVIDER_SCHEMA_FAILURE";
  if (/provider resultCode/.test(message)) return "PROVIDER_RESULT_FAILURE";
  if (/train grade is missing or ambiguous/.test(message)) return "TRAIN_GRADE_MAPPING_INCOMPLETE";
  if (/station mapping/.test(message)) return "STATION_MAPPING_INCOMPLETE";
  if (/canonical mapping missing/.test(message)) return "CANONICAL_STATION_MAPPING_INCOMPLETE";
  if (/roster stations must be unique/.test(message)) return "ROSTER_STATION_SET_INVALID";
  if (/roster returned zero rows/.test(message)) return "ROSTER_EMPTY";
  if (/run plan returned zero rows/.test(message)) return "OFFICIAL_RUN_PLAN_EMPTY";
  if (/run info returned zero rows/.test(message)) return "OFFICIAL_RUN_INFO_EMPTY";
  if (/legacy Daejeon data must be zero/.test(message)) return "LEGACY_DAEJEON_DATA_PRESENT";
  if (/OD matrix/.test(message)) return "OD_MATRIX_INCOMPLETE";
  if (/both directions/.test(message)) return "PARTIAL_DIRECTION";
  if (/timestamp missing/.test(message)) return "PLANNED_TIME_MISSING";
  return "PROVIDER_OR_SCHEMA_FAILURE";
}

export function completenessFailureContext(error) {
  const message = error instanceof Error ? error.message : "";
  const tagoHttpStatus = /^TAGO GetStrtpntAlocFndTrainInfo HTTP ([0-9]{3})$/.exec(message)?.[1];
  if (tagoHttpStatus) {
    return `operation=GetStrtpntAlocFndTrainInfo,httpStatus=${tagoHttpStatus}`;
  }
  const station = /station mapping is missing or ambiguous: (.+)$/.exec(message)?.[1];
  if (station) return safeLabel(station);
  const requiredStations = /^TAGO required station mapping is incomplete: ([\p{L}\p{N},._-]+)$/u.exec(message)?.[1];
  if (requiredStations) return `missingStations=${requiredStations}`;
  const plan = /^(KORAIL_PLAN_(?:MISSING|DUPLICATE)): ([0-9]+)$/.exec(message);
  if (plan) return `reason=${plan[1]},trainNumber=${plan[2]}`;
  const mismatch = /^KORAIL_PLAN_MISMATCH: ([0-9]+) (run_date|endpoint|tago_endpoint_missing|forbidden_daejeon_endpoint|reversed|departure_only|arrival_only|neither|departure_time|arrival_time|timestamp_format|run_info_(?:run_date|missing|trn_run_sn|duplicate_trn_run_sn|first_station|last_station|first_departure_time|last_arrival_time|endpoint|tago_sequence|segment|segment_departure_time|segment_arrival_time|segment_time|legacy_daejeon|time_order))$/.exec(message);
  if (mismatch) return `reason=KORAIL_PLAN_MISMATCH,trainNumber=${mismatch[1]},relation=${mismatch[2]}`;
  const tagoSchema = /^TAGO ([A-Za-z0-9]+) schema mismatch: (content-type|invalid JSON|body|item|totalCount)(?: bodyFields=([A-Za-z0-9_,.-]+))?$/.exec(message);
  if (tagoSchema) {
    const reason = tagoSchema[2] === "invalid JSON" ? "invalid-json" : tagoSchema[2];
    return `operation=${tagoSchema[1]},reason=schema_mismatch,${reason}`
      + (tagoSchema[3] ? `,bodyFields=${tagoSchema[3]}` : "");
  }
  const pagination = /pagination incomplete: (operation=[A-Za-z0-9]+,collected=\d+,total=(?:\d+|UNKNOWN),pages=\d+)$/.exec(message)?.[1];
  if (pagination) return pagination;
  if (/run plan returned zero rows/.test(message)) return "operation=travelerTrainRunPlan2,total=0";
  if (/run info returned zero rows/.test(message)) return "operation=travelerTrainRunInfo2,total=0";
  return null;
}

export function rosterOdFailureContext(roster) {
  const failure = Array.isArray(roster?.failedOds) && roster.failedOds.length === 1 ? roster.failedOds[0] : null;
  if (!failure || !/^[A-Za-z0-9=,._-]+$/.test(failure.failureContext ?? "")) return null;
  return `${failure.failureContext},departureStationId=${safeToken(failure.departureStationId)},`
    + `arrivalStationId=${safeToken(failure.arrivalStationId)}`;
}
