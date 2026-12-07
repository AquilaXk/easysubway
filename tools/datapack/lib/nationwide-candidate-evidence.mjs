// 전국 후보 경로 간선 입력·시설/환승 증거 행·역-노선 입력 생성.

import { canonicalJson } from "./manifest-validation.mjs";
import { observedBusanAccessibilityRows } from "../collect-busan-accessibility.mjs";
import { isKricRegionalWheelchairLiftQuery } from "./kric-standard-facilities.mjs";
import { canonicalRideEdgeSetSha256 } from "../evaluate-route-accessibility-edges.mjs";
import {
  canonicalCurrentCapitalRouteEdgeInputJson,
  canonicalCurrentCapitalStationLineInputJson,
} from "../current-capital-station-line-contract.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  fanInHead,
  requiredInstant,
} from "./nationwide-candidate-snapshots.mjs";
import {
  busanFacilityState,
  gwangjuFacilityState,
} from "./nationwide-candidate-accessibility.mjs";
import { BUSAN_DAEGU_TRANSFER_INFO } from "./nationwide-candidate-transfers.mjs";

export function buildNationwideRouteEdgeInput({
  transferEdges, outOfStationEdges, rideEdges, fanIn, snapshots, finalPack,
  candidateIdOverride, releaseSequence, pairs, molitAdmission,
}) {
  const routeEdges = [...transferEdges, ...outOfStationEdges, ...rideEdges]
    .sort((a, b) => Buffer.compare(Buffer.from(a.edgeId), Buffer.from(b.edgeId)));

  const selectedSnapshotIds = new Set([
    ...fanIn.selectedSources.map((s) => s.snapshotId),
    ...(molitAdmission?.snapshotId ? [molitAdmission.snapshotId] : []),
  ]);
  const selectedSnapshots = snapshots.filter((s) => selectedSnapshotIds.has(s.snapshotId));
  const sourceSetSha256 = sha256(JSON.stringify(selectedSnapshots));

  const stationIds = [...new Set(finalPack.stations.map((s) => s.id))].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const stationSetSha256 = sha256(JSON.stringify(stationIds));
  const topologySha256 = canonicalRideEdgeSetSha256(rideEdges);

  // 후보 ID 날짜는 후보 시계(fan-in evaluatedAt = publishedAt)의 UTC 날짜다.
  const candidateDate = requiredInstant(fanIn.evaluatedAt, "fan-in evaluatedAt").slice(0, 10).replaceAll("-", "");
  const candidateId = candidateIdOverride ?? `nationwide-candidate-${candidateDate}-seq${releaseSequence}`;
  const scopeId = "nationwide_routing_android_v1";

  const lineOperatorMap = new Map(finalPack.lines.map((l) => [l.id, l.operatorId]));

  const stationLinesForRoute = [...pairs.values()].map(({ stationId, lineId, lineSequence }) => ({
    stationId,
    lineId,
    operatorId: lineOperatorMap.get(lineId),
    lineSequence,
  })).sort((a, b) => Buffer.compare(Buffer.from(a.stationId), Buffer.from(b.stationId))
    || Buffer.compare(Buffer.from(a.lineId), Buffer.from(b.lineId)));

  const routeInput = {
    candidate: {
      candidateId,
      evaluatorVersion: "1",
      policyVersion: "route-edge-evaluation-v2",
      sourceSetSha256,
      stationSetSha256,
      topologySha256,
    },
    stationLines: stationLinesForRoute,
    routeEdges,
  };

  const routeInputRelPath = "tools/datapack/release/nationwide-route-edge-input.json";
  const routeInputBytes = Buffer.from(canonicalCurrentCapitalRouteEdgeInputJson(routeInput));

  return {
    candidateId,
    scopeId,
    sourceSetSha256,
    stationSetSha256,
    lineOperatorMap,
    routeInput,
    routeInputRelPath,
    routeInputBytes,
  };
}

function buildFacilityEvidenceRow({
  stationLineCandidate, stationId, lineId, operatorId, key,
  kricMap, kricMeta, busanMap, busanObservedByCode, busanMeta,
  daeguMap, daeguMeta, daejeonMap, daejeonMeta, gwangjuMap, gwangjuMeta,
}) {
  const baseRow = (sourceMeta, { state, providerRecordHash, evidenceKind, evidenceReason }) => ({
    ...stationLineCandidate,
    stationId,
    lineId,
    operatorId,
    domain: "FACILITY",
    state,
    sourceId: sourceMeta.sourceId,
    sourceSnapshotId: sourceMeta.snapshotId,
    evidenceRawSha256: sourceMeta.rawSha,
    providerRecordHash,
    capturedAt: sourceMeta.capturedAt,
    freshUntil: sourceMeta.freshUntil,
    provenanceId: sourceMeta.rawSha,
    licenseId: sourceMeta.licenseId,
    mappingContractVersion: "station-line-v1",
    materializerVersion: "1",
    evidenceKind,
    evidenceReason,
  });
  const unknownHash = () => sha256(canonicalJson({ stationId, lineId, domain: "FACILITY", state: "UNKNOWN" }));

  if (kricMap.has(key)) {
    const q = kricMap.get(key);
    if (q.status === "UNVERIFIED_EVIDENCE_BLOCKED") {
      return baseRow(kricMeta, {
        state: "UNKNOWN",
        providerRecordHash: unknownHash(),
        evidenceKind: "PROVIDER_NO_DATA",
        evidenceReason: "UNVERIFIED_PROVIDER_EVIDENCE_BLOCKED",
      });
    }
    return baseRow(kricMeta, {
      state: "VERIFIED_PRESENT",
      providerRecordHash: q.providerRecordHash,
      evidenceKind: "OBSERVED",
      evidenceReason: "OFFICIAL_FACILITY_OBSERVED",
    });
  }
  if (busanMap.has(key)) {
    const r = busanMap.get(key);
    const facilityState = busanFacilityState(busanObservedByCode.get(r.stationCode));
    if (facilityState === "UNKNOWN") {
      return baseRow(busanMeta, {
        state: "UNKNOWN",
        providerRecordHash: unknownHash(),
        evidenceKind: "PROVIDER_NO_DATA",
        evidenceReason: "UNVERIFIED_PROVIDER_EVIDENCE_BLOCKED",
      });
    }
    const hasFac = facilityState === "VERIFIED_PRESENT";
    return baseRow(busanMeta, {
      state: hasFac ? "VERIFIED_PRESENT" : "VERIFIED_ABSENT",
      providerRecordHash: sha256(canonicalJson(r)),
      evidenceKind: hasFac ? "OBSERVED" : "EXPLICIT_ZERO",
      evidenceReason: hasFac ? "OFFICIAL_FACILITY_OBSERVED" : "OFFICIAL_FACILITY_ZERO_RECORD",
    });
  }
  for (const [map, meta] of [[daeguMap, daeguMeta], [daejeonMap, daejeonMeta]]) {
    if (map.has(key)) {
      const r = map.get(key);
      const hasFac = (r.elevator > 0) || (r.wheelchair_lift > 0) || (r.escalator > 0);
      return baseRow(meta, {
        state: hasFac ? "VERIFIED_PRESENT" : "VERIFIED_ABSENT",
        providerRecordHash: sha256(canonicalJson(r)),
        evidenceKind: hasFac ? "OBSERVED" : "EXPLICIT_ZERO",
        evidenceReason: hasFac ? "OFFICIAL_FACILITY_OBSERVED" : "OFFICIAL_FACILITY_ZERO_RECORD",
      });
    }
  }
  if (gwangjuMap.has(key)) {
    const r = gwangjuMap.get(key);
    const facilityState = gwangjuFacilityState(r);
    if (facilityState === "UNKNOWN") {
      return baseRow(gwangjuMeta, {
        state: "UNKNOWN",
        providerRecordHash: unknownHash(),
        evidenceKind: "PROVIDER_NO_DATA",
        evidenceReason: "UNVERIFIED_PROVIDER_EVIDENCE_BLOCKED",
      });
    }
    const hasFac = facilityState === "VERIFIED_PRESENT";
    return baseRow(gwangjuMeta, {
      state: facilityState,
      providerRecordHash: sha256(canonicalJson(r)),
      evidenceKind: hasFac ? "OBSERVED" : "EXPLICIT_ZERO",
      evidenceReason: hasFac ? "OFFICIAL_FACILITY_OBSERVED" : "OFFICIAL_FACILITY_ZERO_RECORD",
    });
  }
  return baseRow(kricMeta, {
    state: "UNKNOWN",
    providerRecordHash: unknownHash(),
    evidenceKind: "PROVIDER_NO_DATA",
    evidenceReason: "FACILITY_DATA_NOT_PROVIDED",
  });
}

function buildTransferEvidenceRow({
  stationLineCandidate, stationId, lineId, operatorId, key,
  stationToLines, outOfStationTransferStationIds, busanDaeguTransferStationIds,
  transferMetrics, officialEndpointRecords, officialEndpointSources,
  molitRows, seoulMeta, molitMeta,
}) {
  const isTransfer = (stationToLines.get(stationId)?.length ?? 0) > 1 || outOfStationTransferStationIds.has(stationId);
  const isBusanDaeguTransfer = busanDaeguTransferStationIds.has(stationId);
  const matchedMetrics = (transferMetrics?.metrics ?? []).filter(
    (m) => m.stationId === stationId && (m.fromLineId === lineId || m.toLineId === lineId)
  );
  const endpointRecords = officialEndpointRecords.get(key);

  if (!isTransfer) {
    return {
      ...stationLineCandidate,
      stationId,
      lineId,
      operatorId,
      domain: "TRANSFER",
      state: "NOT_APPLICABLE",
      sourceId: "seoul-metro-transfer-distance-duration",
      sourceSnapshotId: seoulMeta.snapshotId,
      evidenceRawSha256: seoulMeta.rawSha,
      providerRecordHash: sha256(canonicalJson({ stationId, lineId, domain: "TRANSFER", state: "NOT_APPLICABLE" })),
      capturedAt: seoulMeta.capturedAt,
      freshUntil: seoulMeta.freshUntil,
      provenanceId: seoulMeta.rawSha,
      licenseId: seoulMeta.licenseId,
      mappingContractVersion: "station-line-v1",
      materializerVersion: "1",
      evidenceKind: "CURRENT_APPLICABILITY_RULE",
      evidenceReason: "canonical transfer applicability",
    };
  }
  if (endpointRecords && matchedMetrics.length === 0) {
    // #876: 서울 거리 지표가 닿지 않는 끝점은 간선을 뒷받침하는 실측·부산 원천 레코드로 닫는다. 부산 환승 간선 끝점은
    // MOLIT 환승 존재 대신 부산교통공사 공식 레코드가 근거다(#872: MOLIT는 새 근거로 쓰지 않는다).
    const source = officialEndpointSources.get(endpointRecords.sourceId);
    return {
      ...stationLineCandidate,
      stationId,
      lineId,
      operatorId,
      domain: "TRANSFER",
      state: "VERIFIED_PRESENT",
      sourceId: endpointRecords.sourceId,
      sourceSnapshotId: source.sourceSnapshotId,
      evidenceRawSha256: source.rawSha256,
      providerRecordHash: sha256(canonicalJson(endpointRecords.metrics)),
      capturedAt: source.capturedAt,
      freshUntil: source.freshUntil,
      provenanceId: source.rawSha256,
      licenseId: source.licenseId,
      mappingContractVersion: "station-line-v1",
      materializerVersion: "1",
      evidenceKind: "OBSERVED",
      evidenceReason: "OFFICIAL_TRANSFER_TOPOLOGY_PRESENT",
    };
  }
  if (isBusanDaeguTransfer) {
    const info = BUSAN_DAEGU_TRANSFER_INFO.get(stationId);
    const molitLine = info?.lineMapping[lineId];
    let lineMatched = molitRows.filter((r) => r.STIN_NM === info?.molitStation && r.LN_NM === molitLine);
    if (lineMatched.length === 0) {
      lineMatched = molitRows.filter((r) => r.STIN_NM === info?.molitStation);
    }
    const transferLineRecordHash = sha256(canonicalJson(lineMatched));

    return {
      ...stationLineCandidate,
      stationId,
      lineId,
      operatorId,
      domain: "TRANSFER",
      state: "VERIFIED_PRESENT",
      sourceId: "molit-railway-transfer-movement",
      sourceSnapshotId: molitMeta.snapshotId,
      evidenceRawSha256: molitMeta.rawSha,
      providerRecordHash: transferLineRecordHash,
      capturedAt: molitMeta.capturedAt,
      freshUntil: molitMeta.freshUntil,
      provenanceId: molitMeta.rawSha,
      licenseId: molitMeta.licenseId,
      mappingContractVersion: "station-line-v1",
      materializerVersion: "1",
      evidenceKind: "OBSERVED",
      evidenceReason: "OFFICIAL_TRANSFER_TOPOLOGY_PRESENT",
    };
  }
  if (matchedMetrics.length > 0) {
    return {
      ...stationLineCandidate,
      stationId,
      lineId,
      operatorId,
      domain: "TRANSFER",
      state: "VERIFIED_PRESENT",
      sourceId: "seoul-metro-transfer-distance-duration",
      sourceSnapshotId: seoulMeta.snapshotId,
      evidenceRawSha256: seoulMeta.rawSha,
      providerRecordHash: sha256(canonicalJson(matchedMetrics)),
      capturedAt: seoulMeta.capturedAt,
      freshUntil: seoulMeta.freshUntil,
      provenanceId: seoulMeta.rawSha,
      licenseId: seoulMeta.licenseId,
      mappingContractVersion: "station-line-v1",
      materializerVersion: "1",
      evidenceKind: "OBSERVED",
      evidenceReason: "OFFICIAL_TRANSFER_TOPOLOGY_PRESENT",
    };
  }
  return {
    ...stationLineCandidate,
    stationId,
    lineId,
    operatorId,
    domain: "TRANSFER",
    state: "UNKNOWN",
    sourceId: "seoul-metro-transfer-distance-duration",
    sourceSnapshotId: seoulMeta.snapshotId,
    evidenceRawSha256: seoulMeta.rawSha,
    providerRecordHash: sha256(canonicalJson({ stationId, lineId, domain: "TRANSFER", state: "UNKNOWN" })),
    capturedAt: seoulMeta.capturedAt,
    freshUntil: seoulMeta.freshUntil,
    provenanceId: seoulMeta.rawSha,
    licenseId: seoulMeta.licenseId,
    mappingContractVersion: "station-line-v1",
    materializerVersion: "1",
    evidenceKind: "PROVIDER_NO_DATA",
    evidenceReason: "TRANSFER_DATA_NOT_PROVIDED",
  };
}

export function buildNationwideStationLineInput({
  pairs, lineOperatorMap, candidateId, sourceSetSha256, stationSetSha256,
  fanIn, inputSnapshots, kricConvenience, seoulTransferHead, seoulTransferCapturedAt,
  molitAdmission, molitTransferMeta, molitTransferFreshUntil, molitRows,
  busanAccessibility, daeguAccessibility, daejeonAccessibility, gwangjuAccessibility,
  findRegionalStationId, outOfStationTransferCandidates, stationToLines,
  transferMetrics, officialEndpointRecords, officialEndpointSources,
}) {
  const stationLinesForAccessibility = [...pairs.values()].map(({ stationId, lineId }) => ({
    stationId,
    lineId,
    operatorId: lineOperatorMap.get(lineId),
  })).sort((a, b) => Buffer.compare(Buffer.from(a.stationId), Buffer.from(b.stationId))
    || Buffer.compare(Buffer.from(a.lineId), Buffer.from(b.lineId)));

  const stationLineCandidate = {
    candidateId,
    mappingContractVersion: "station-line-v1",
    materializerVersion: "1",
    sourceSetSha256,
    stationSetSha256,
  };

  const kricMeta = {
    sourceId: "kric-station-convenience-standard",
    snapshotId: inputSnapshots.kricConvenience.snapshotId,
    rawSha: kricConvenience.rawSha256,
    licenseId: fanInHead(fanIn, "kric-station-convenience-standard").licenseRecordSha256,
    capturedAt: kricConvenience.capturedAt,
    freshUntil: inputSnapshots.kricConvenience.freshnessExpiresAt,
  };
  const seoulMeta = {
    snapshotId: seoulTransferHead.snapshotId,
    rawSha: seoulTransferHead.rawSha256,
    licenseId: seoulTransferHead.licenseRecordSha256,
    capturedAt: seoulTransferCapturedAt,
    freshUntil: seoulTransferHead.freshnessExpiresAt,
  };
  const molitMeta = {
    snapshotId: molitAdmission.snapshotId,
    rawSha: molitAdmission.rawSha256,
    licenseId: molitTransferMeta.licenseSha256,
    capturedAt: molitTransferMeta.capturedAt,
    freshUntil: molitTransferFreshUntil,
  };

  const regionalAccessibilityMeta = (key, sourceId, snapshot) => ({
    sourceId,
    snapshotId: inputSnapshots[key].snapshotId,
    rawSha: snapshot.rawSha256,
    licenseId: fanInHead(fanIn, sourceId).licenseRecordSha256,
    capturedAt: snapshot.capturedAt,
    freshUntil: inputSnapshots[key].freshnessExpiresAt,
  });
  const busanMeta = regionalAccessibilityMeta("busanAccessibility", "busan-transportation-accessibility", busanAccessibility);
  const daeguMeta = regionalAccessibilityMeta("daeguAccessibility", "daegu-transportation-accessibility", daeguAccessibility);
  const daejeonMeta = regionalAccessibilityMeta("daejeonAccessibility", "daejeon-transportation-accessibility", daejeonAccessibility);
  const gwangjuMeta = regionalAccessibilityMeta("gwangjuAccessibility", "gwangju-transportation-accessibility", gwangjuAccessibility);

  const busanMap = new Map(busanAccessibility.rows.map((r) => [`${findRegionalStationId(r.lineId, r.stationName)}\0${r.lineId}`, r]));
  const busanObservedByCode = new Map(observedBusanAccessibilityRows(busanAccessibility).map((r) => [r.stationCode, r]));
  const daeguMap = new Map(daeguAccessibility.rows.map((r) => [`${findRegionalStationId(r.lineId, r.stationName)}\0${r.lineId}`, r]));
  const daejeonMap = new Map(daejeonAccessibility.rows.map((r) => [`${findRegionalStationId(r.lineId, r.stationName)}\0${r.lineId}`, r]));
  const gwangjuMap = new Map(gwangjuAccessibility.rows.map((r) => [`${findRegionalStationId(r.lineId, r.stationName)}\0${r.lineId}`, r]));
  const kricMap = new Map(
    (kricConvenience.queries ?? [])
      .filter((q) => !isKricRegionalWheelchairLiftQuery(q))
      .map((q) => [`${q.stationId}\0${q.lineId}`, q]),
  );

  // 제외된 역 밖 환승 후보의 끝점도 환승역으로 본다. 근거가 없으므로 TRANSFER 칸은 환승 없음이 아니라 사용 불가로 남는다(#872).
  const outOfStationTransferStationIds = new Set(
    outOfStationTransferCandidates.flatMap((l) => [l.fromStationId, l.toStationId])
  );
  const busanDaeguTransferStationIds = new Set(BUSAN_DAEGU_TRANSFER_INFO.keys());

  const evidenceRows = [];
  for (const { stationId, lineId, operatorId } of stationLinesForAccessibility) {
    const key = `${stationId}\0${lineId}`;
    evidenceRows.push(buildFacilityEvidenceRow({
      stationLineCandidate, stationId, lineId, operatorId, key,
      kricMap, kricMeta, busanMap, busanObservedByCode, busanMeta,
      daeguMap, daeguMeta, daejeonMap, daejeonMeta, gwangjuMap, gwangjuMeta,
    }));
    // EXIT: #873 승강장 기준 경로에서는 출구 이동 증거를 경로 판단에 쓰지 않는다. 원장 근거 없는 하드코딩 행을 만들지 않는다.
    evidenceRows.push(buildTransferEvidenceRow({
      stationLineCandidate, stationId, lineId, operatorId, key,
      stationToLines, outOfStationTransferStationIds, busanDaeguTransferStationIds,
      transferMetrics, officialEndpointRecords, officialEndpointSources,
      molitRows, seoulMeta, molitMeta,
    }));
  }

  const stationLineInput = {
    candidate: stationLineCandidate,
    stationLines: stationLinesForAccessibility,
    evidenceRows,
  };

  const stationLineInputRelPath = "tools/datapack/release/nationwide-station-line-input.json";
  const stationLineInputBytes = Buffer.from(canonicalCurrentCapitalStationLineInputJson(stationLineInput));

  return {
    stationLineInput,
    stationLineInputRelPath,
    stationLineInputBytes,
  };
}
