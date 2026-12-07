// 전국 후보 환승 지표·실측 환승 우선순위·역외 환승·환승 간선 구성.

import { canonicalJson } from "./manifest-validation.mjs";
import { routeEdgeSha256 } from "../evaluate-route-accessibility-edges.mjs";
import { deriveMeasuredTransferProfileCombinations } from "../build-seoul-measured-transfer-metrics.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  DISTANCE_TRANSFER_SOURCE_ID,
  MEASURED_TRANSFER_SOURCE_ID,
  requiredInstant,
  resolveKricEscalatorSnapshot,
  resolveSeoulMeasuredTransferMetrics,
  SHA256_PATTERN,
} from "./nationwide-candidate-snapshots.mjs";

export function officialTransferMetricsByDirection(sources) {
  const byDirection = new Map();
  for (const { sourceId, sourceSnapshotId, lastVerifiedAt, metrics, durationOf } of sources) {
    for (const metric of metrics) {
      const key = `${metric.stationId}:${metric.fromLineId}->${metric.toLineId}`;
      if (byDirection.has(key)) throw new Error(`nationwide candidate transfer metric is claimed by two sources: ${key}`);
      byDirection.set(key, { metric, sourceId, sourceSnapshotId, lastVerifiedAt, durationSeconds: durationOf(metric) });
    }
  }
  return byDirection;
}

// #872 S3: 부산교통공사 공식 환승 지표는 fan-in이 고른 부산 원천 head snapshot에서 다시 만든 결과와 커밋된 산출물이
// 바이트까지 같고, 원천 식별(snapshot·raw·content·수집 시각)이 그 head와 같을 때만 쓴다.

const STANDARD_PACE_DISTANCE_DERIVATION = "STANDARD_PACE_FROM_MEASURED_TIME";
// 1.2 m/s를 정수 비율(12/10)로 곱한다. 초 × 12는 짝수라 반올림 경계(.5)가 생기지 않는다.
const STANDARD_PACE_METERS_PER_SECOND = 1.2;
const standardPaceDistanceMeters = (seconds) => Math.round((seconds * 12) / 10);
export function applyMeasuredTransferTimePrecedence({ officialByDirection, measured }) {
  const byDirection = new Map(officialByDirection);
  const derivedDistanceDirections = [];
  const unavailableDirections = [];
  const seen = new Set();
  for (const metric of measured.metrics) {
    if (metric?.distanceMeters !== null || metric.metricProvenance !== "OFFICIAL_SOURCE" || metric.measurement !== "MEASURED"
      || !Number.isSafeInteger(metric.measuredDurationSeconds) || metric.measuredDurationSeconds < 0
      || !/^[a-f0-9]{64}$/u.test(metric.sourceRecordSha256 ?? "")) {
      throw new Error("nationwide candidate measured transfer metric contract mismatch");
    }
    const minDurationSeconds = metric.minDurationSeconds ?? metric.measuredDurationSeconds;
    const maxDurationSeconds = metric.maxDurationSeconds ?? metric.measuredDurationSeconds;
    const medianDurationSeconds = metric.medianDurationSeconds ?? metric.measuredDurationSeconds;
    const durationSpreadSeconds = metric.durationSpreadSeconds ?? (maxDurationSeconds - minDurationSeconds);
    if (!Number.isSafeInteger(minDurationSeconds) || minDurationSeconds !== metric.measuredDurationSeconds
      || !Number.isSafeInteger(maxDurationSeconds) || maxDurationSeconds < minDurationSeconds
      || !Number.isSafeInteger(medianDurationSeconds) || medianDurationSeconds < minDurationSeconds || medianDurationSeconds > maxDurationSeconds
      || !Number.isSafeInteger(durationSpreadSeconds) || durationSpreadSeconds !== maxDurationSeconds - minDurationSeconds) {
      throw new Error("nationwide candidate measured transfer metric contract mismatch");
    }
    const fallbackHints = metric.fastTransferHints ?? [{ sourceRowNumber: "1" }];
    const profileCombinations = metric.profileCombinations ?? deriveMeasuredTransferProfileCombinations({
      minDurationSeconds,
      maxDurationSeconds,
      fastTransferHints: fallbackHints,
      slowTransferHints: metric.slowTransferHints ?? fallbackHints,
    });
    const key = `${metric.stationId}:${metric.fromLineId}->${metric.toLineId}`;
    if (seen.has(key)) throw new Error(`nationwide candidate measured transfer direction is duplicated: ${key}`);
    seen.add(key);
    const distance = officialByDirection.get(key);
    if (!distance) {
      const direction = {
        directionKey: key,
        stationId: metric.stationId,
        ...(typeof metric.stationNameKo === "string" ? { stationNameKo: metric.stationNameKo } : {}),
        fromLineId: metric.fromLineId,
        ...(typeof metric.fromLineNameKo === "string" ? { fromLineNameKo: metric.fromLineNameKo } : {}),
        toLineId: metric.toLineId,
        ...(typeof metric.toLineNameKo === "string" ? { toLineNameKo: metric.toLineNameKo } : {}),
        measuredDurationSeconds: metric.measuredDurationSeconds,
        minDurationSeconds,
        maxDurationSeconds,
        medianDurationSeconds,
        durationSpreadSeconds,
        profileCombinations,
        sourceRecordSha256: metric.sourceRecordSha256,
      };
      const distanceMeters = standardPaceDistanceMeters(metric.measuredDurationSeconds);
      if (distanceMeters === 0) {
        unavailableDirections.push({ ...direction, reason: "ZERO_MEASURED_DURATION" });
        continue;
      }
      const derivedRecordSha256 = sha256(canonicalJson({
        derivationPaceMetersPerSecond: STANDARD_PACE_METERS_PER_SECOND,
        distanceDerivation: STANDARD_PACE_DISTANCE_DERIVATION,
        durationSourceRecordSha256: metric.sourceRecordSha256,
      }));
      derivedDistanceDirections.push({
        ...direction,
        distanceMeters,
        minDerivedDistanceMeters: standardPaceDistanceMeters(minDurationSeconds),
        maxDerivedDistanceMeters: standardPaceDistanceMeters(maxDurationSeconds),
        distanceDerivation: STANDARD_PACE_DISTANCE_DERIVATION,
        derivationPaceMetersPerSecond: STANDARD_PACE_METERS_PER_SECOND,
        derivedRecordSha256,
      });
      byDirection.set(key, {
        metric: {
          stationId: metric.stationId,
          fromLineId: metric.fromLineId,
          toLineId: metric.toLineId,
          distanceMeters,
          metricProvenance: "OFFICIAL_SOURCE",
          sourceRecordSha256: derivedRecordSha256,
        },
        sourceId: measured.sourceId,
        sourceSnapshotId: measured.sourceSnapshotId,
        lastVerifiedAt: measured.lastVerifiedAt,
        durationSeconds: metric.measuredDurationSeconds,
        durationSourceRecordSha256: metric.sourceRecordSha256,
        distanceDerivation: STANDARD_PACE_DISTANCE_DERIVATION,
        derivationPaceMetersPerSecond: STANDARD_PACE_METERS_PER_SECOND,
        profileCombinations,
      });
      continue;
    }
    if (distance.sourceId !== DISTANCE_TRANSFER_SOURCE_ID) {
      throw new Error(`nationwide candidate measured transfer time overlaps a non-distance official source: ${key}`);
    }
    if (!Number.isSafeInteger(distance.metric.distanceMeters) || distance.metric.distanceMeters <= 0) {
      throw new Error(`nationwide candidate measured transfer distance source is invalid: ${key}`);
    }
    byDirection.set(key, {
      metric: {
        stationId: metric.stationId,
        fromLineId: metric.fromLineId,
        toLineId: metric.toLineId,
        distanceMeters: distance.metric.distanceMeters,
        metricProvenance: distance.metric.metricProvenance,
        sourceRecordSha256: sha256(canonicalJson({
          distanceSourceRecordSha256: distance.metric.sourceRecordSha256,
          durationSourceRecordSha256: metric.sourceRecordSha256,
        })),
      },
      sourceId: measured.sourceId,
      sourceSnapshotId: measured.sourceSnapshotId,
      lastVerifiedAt: measured.lastVerifiedAt,
      durationSeconds: metric.measuredDurationSeconds,
      durationSourceRecordSha256: metric.sourceRecordSha256,
      distanceSource: {
        sourceId: distance.sourceId,
        sourceSnapshotId: distance.sourceSnapshotId,
        sourceRecordSha256: distance.metric.sourceRecordSha256,
        metricProvenance: distance.metric.metricProvenance,
      },
    });
  }
  return { byDirection, derivedDistanceDirections, unavailableDirections };
}

// #876(#866 메인 결정 D1 선행): 역내 환승 간선의 끝점 TRANSFER 칸을 닫는 근거는 그 간선 방향을 실제로 뒷받침하는 공식 환승 원천의 레코드다.
// route edge가 없는 방향(실측 0초 등)과 다른 원천이 뒷받침하는 방향의 레코드는 모으지 않는다. 한 칸을 두 원천이 함께 뒷받침하면
// 우선순위가 정해지지 않았으므로 실패한다. 반환: `${stationId}\0${lineId}` → { sourceId, metrics(원천 레코드 원문) }.
export function officialTransferEndpointRecords({ edgeDirections, officialByDirection, sources }) {
  const byCell = new Map();
  for (const { sourceId, metrics } of sources) {
    for (const metric of metrics) {
      const direction = `${metric.stationId}:${metric.fromLineId}->${metric.toLineId}`;
      if (!edgeDirections.has(direction) || officialByDirection.get(direction)?.sourceId !== sourceId) continue;
      for (const lineId of [metric.fromLineId, metric.toLineId]) {
        const cell = `${metric.stationId}\0${lineId}`;
        const records = byCell.get(cell);
        if (records && records.sourceId !== sourceId) {
          throw new Error(`nationwide candidate transfer endpoint is claimed by two official transfer sources: ${metric.stationId} ${lineId}`);
        }
        if (records) records.metrics.push(metric);
        else byCell.set(cell, { sourceId, metrics: [metric] });
      }
    }
  }
  return byCell;
}

export function admitOutOfStationTransferLinks(links, { sourceInventory, sourceSnapshots }) {
  const admitted = [];
  const excluded = [];
  const hash = (value) => typeof value === "string" && SHA256_PATTERN.test(value);
  const boundToLedger = (link) => (Array.isArray(sourceInventory?.sources) ? sourceInventory.sources : [])
    .filter((source) => source?.id === link.sourceId && source.productionUseAllowed === true).length === 1
    && (Array.isArray(sourceSnapshots) ? sourceSnapshots : [])
      .some((row) => row?.sourceId === link.sourceId && row.snapshotId === link.sourceSnapshotId);
  const positive = (value) => Number.isInteger(value) && value > 0;
  for (const link of links) {
    let reason = null;
    if (link.provenanceKind !== "OFFICIAL_SOURCE" || link.verificationStatus !== "VERIFIED"
      || !boundToLedger(link) || !hash(link.providerRecordHash) || !hash(link.evidenceHash)) {
      reason = "NO_OFFICIAL_VERIFIED_EVIDENCE";
    } else if (!positive(link.durationSeconds) || !positive(link.distanceMeters)) {
      reason = "NO_OFFICIAL_MEASUREMENT";
    }
    if (reason === null) {
      admitted.push(link);
      continue;
    }
    const { id, fromStationId, fromLineId, toStationId, toLineId } = link;
    excluded.push({ id, fromStationId, fromLineId, toStationId, toLineId, bidirectional: link.bidirectional === true, reason });
  }
  return { admitted, excluded };
}

export function packOutOfStationTransferLinks(links) {
  return links.map((link) => ({
    ...link,
    accessibilityStatus: "UNKNOWN",
    stairAccessState: "UNKNOWN",
    curbCutStatus: "UNKNOWN",
    sidewalkStatus: "UNKNOWN",
    crossingRisk: "UNKNOWN",
    coveredRoute: "UNKNOWN",
  }));
}

// 광주 접근성 행의 FACILITY 판정. 공식 행이 없는 유형(null)은 미관측이다. 관측된 시설이 하나도 없고
// 미관측 유형이 남아 있으면 부재로 단정하지 않고 UNKNOWN으로 막는다(#862: 휠체어리프트 0만으로
// VERIFIED_ABSENT가 되던 문제). 세 유형이 모두 0일 때만 부재다.

export const BUSAN_DAEGU_TRANSFER_INFO = new Map([
  ["station-dbfe9e072d98", { molitStation: "동래", lineMapping: { "line-ab1a041f6266": "1호선", "line-d812a5bc1e5f": "4호선" } }],
  ["station-1fc7a7c971c8", { molitStation: "서면", lineMapping: { "line-ab1a041f6266": "1호선", "line-eb7b47920390": "2호선" } }],
  ["station-803200d76012", { molitStation: "연산", lineMapping: { "line-ab1a041f6266": "1호선", "line-d74614a04530": "3호선" } }],
  ["station-85f3b04485c3", { molitStation: "덕천(부산과기대)", lineMapping: { "line-d74614a04530": "3호선", "line-eb7b47920390": "2호선" } }],
  ["station-fbcc387e1db9", { molitStation: "벡스코(시립미술관)", lineMapping: { "line-eb7b47920390": "2호선", "line-f52eb59d8497": "동해선" } }],
  ["station-2d67389c6338", { molitStation: "사상(서부터미널)", lineMapping: { "line-e4cce88f0d7f": "부산김해경전철", "line-eb7b47920390": "2호선" } }],
  ["station-902ff39b9a39", { molitStation: "수영", lineMapping: { "line-d74614a04530": "3호선", "line-eb7b47920390": "2호선" } }],
  ["station-623ba7995f56", { molitStation: "거제(법원.검찰청)", lineMapping: { "line-d74614a04530": "3호선", "line-f52eb59d8497": "동해선" } }],
  ["station-e0daeeda6b37", { molitStation: "대저", lineMapping: { "line-d74614a04530": "3호선", "line-e4cce88f0d7f": "부산김해경전철" } }],
  ["station-3b042820c466", { molitStation: "미남", lineMapping: { "line-d74614a04530": "3호선", "line-d812a5bc1e5f": "4호선" } }],
  ["station-a94cb65fc5ee", { molitStation: "명덕(2.28민주운동기념회관)", lineMapping: { "line-0ffaa95b1b5d": "3호선", "line-5b8d9b05e7e6": "1호선" } }],
  ["station-44dc03b65cae", { molitStation: "반월당", lineMapping: { "line-5b8d9b05e7e6": "1호선", "line-e2938a4cc492": "2호선" } }],
  ["station-3de9d5097085", { molitStation: "청라언덕", lineMapping: { "line-0ffaa95b1b5d": "3호선", "line-e2938a4cc492": "2호선" } }],
]);

const OUT_OF_STATION_TRANSFER_CANDIDATE_DEFS = [
  // 1. 수도권: 신촌 2호선 <-> 신촌 경의중앙선
  { id: "out-link-sinchon-2-to-gj", fromStationId: "station-4e123a19a88f", fromLineId: "seoul-2", toStationId: "station-d6935359840d", toLineId: "line-6e39be0cb6e2" },
  { id: "out-link-sinchon-gj-to-2", fromStationId: "station-d6935359840d", fromLineId: "line-6e39be0cb6e2", toStationId: "station-4e123a19a88f", toLineId: "seoul-2" },
  // 2. 수도권: 석남 7호선 <-> 석남 인천2호선
  { id: "out-link-seongnam-7-incheon2", fromStationId: "station-57db2f1fb4f6", fromLineId: "line-15b3b8a93259", toStationId: "station-37866f28b417", toLineId: "line-42b5805f3b5a", bidirectional: true },
  // 3. 부산권: 동래 1호선 <-> 동래 동해선
  { id: "out-link-dongnae-1-to-dh", fromStationId: "station-dbfe9e072d98", fromLineId: "line-ab1a041f6266", toStationId: "station-b65d6408d975", toLineId: "line-f52eb59d8497" },
  { id: "out-link-dongnae-dh-to-1", fromStationId: "station-b65d6408d975", fromLineId: "line-f52eb59d8497", toStationId: "station-dbfe9e072d98", toLineId: "line-ab1a041f6266" },
  // 4. 부산권: 부전 1호선 <-> 동해선
  { id: "out-link-bujeon-1-to-dh", fromStationId: "station-9acc028dded4", fromLineId: "line-ab1a041f6266", toStationId: "station-ee8407a487c2", toLineId: "line-f52eb59d8497", bidirectional: true },
  // 5. 대구권: 청라언덕 <-> 반월당
  { id: "out-link-daegu-cheongna-to-banwoldang", fromStationId: "station-3de9d5097085", fromLineId: "line-e2938a4cc492", toStationId: "station-44dc03b65cae", toLineId: "line-5b8d9b05e7e6" },
  { id: "out-link-daegu-banwoldang-to-cheongna", fromStationId: "station-44dc03b65cae", fromLineId: "line-5b8d9b05e7e6", toStationId: "station-3de9d5097085", toLineId: "line-e2938a4cc492" },
  // 6. 대전권: 서대전네거리 <-> 오룡
  { id: "out-link-daejeon-seodaejeon-to-oryong", fromStationId: "station-ee3cc9d04ee7", fromLineId: "line-7051a9c2525c", toStationId: "station-49f924643e04", toLineId: "line-7051a9c2525c" },
  { id: "out-link-daejeon-oryong-to-seodaejeon", fromStationId: "station-49f924643e04", fromLineId: "line-7051a9c2525c", toStationId: "station-ee3cc9d04ee7", toLineId: "line-7051a9c2525c" },
  // 7. 광주권: 광주송정역 <-> 도산
  { id: "out-link-gwangju-songjeong-dosan", fromStationId: "station-45d732c94df2", fromLineId: "line-e57a361e8892", toStationId: "station-25f856602c61", toLineId: "line-e57a361e8892", bidirectional: true },
];

function buildInStationPathwaysAndTransferRules({ stationToLines, officialTransferMetricMap }) {
  const stationPathwayNodes = [];
  const stationPathwayEdges = [];
  const transferEdges = [];
  const transferEdgeDirections = new Set();
  const transferRules = [];

  for (const [stationId, lines] of stationToLines) {
    if (lines.length <= 1) continue;
    for (const lineId of lines) {
      stationPathwayNodes.push({
        id: `pathway-node-${stationId}-${lineId}`,
        stationId,
        lineId,
        nodeType: "PLATFORM",
        label: `${stationId}:${lineId} 승강장`,
        level: "",
        legacyInternalRouteNodeId: "",
      });
    }

    for (let i = 0; i < lines.length; i++) {
      for (let j = 0; j < lines.length; j++) {
        if (i === j) continue;
        const fromLine = lines[i];
        const toLine = lines[j];
        const ruleId = `rule-transfer-${stationId}-${fromLine}-${toLine}`;
        const official = officialTransferMetricMap.get(`${stationId}:${fromLine}->${toLine}`);
        const officialMetric = official?.metric;

        // #872 S1: 공식 거리·시간이 없는 환승은 경로 행·route edge를 만들지 않는다. 규칙은 FK 없이 UNVERIFIED로 남겨
        // 서버가 사용 불가로 드러내게 한다. MOLIT 환승 이동 원천은 거리·시간이 없어 여기서 쓰지 않는다.
        // 무단차 간선은 공식 경로와 공식 거리가 함께 있는 원천이 생길 때만 만든다(현재 없음).
        if (!official) {
          transferRules.push({
            id: ruleId,
            fromStationId: stationId,
            fromLineId: fromLine,
            toStationId: stationId,
            toLineId: toLine,
            transferType: "IN_STATION",
            minTransferSeconds: 0,
            pathwayEdgeId: null,
            strictStepFreePathwayEdgeId: null,
            sourceId: "",
            verificationStatus: "UNVERIFIED",
          });
          continue;
        }
        if (!["OFFICIAL_SOURCE", "DERIVED_RECIPROCAL"].includes(officialMetric.metricProvenance)) {
          throw new Error(`nationwide candidate transfer metric provenance is not allowed: ${stationId} ${fromLine}->${toLine}`);
        }
        const normalized = {
          edgeId: `transfer-${stationId}-${fromLine}-${toLine}`,
          edgeType: "IN_STATION_TRANSFER",
          fromNodeId: `${stationId}:${fromLine}`,
          toNodeId: `${stationId}:${toLine}`,
          durationSeconds: official.durationSeconds,
          distanceMeters: officialMetric.distanceMeters,
          servicePattern: "",
          serviceClass: "SUBWAY",
        };
        transferEdges.push({ ...normalized, edgeSha256: routeEdgeSha256(normalized) });
        transferEdgeDirections.add(`${stationId}:${fromLine}->${toLine}`);

        // D4(보완): 역방향 값(DERIVED_RECIPROCAL)은 #350 승인대로 길찾기 route edge에만 쓴다. production pathway 계약은
        // DERIVED_RECIPROCAL을 받지 않으므로 경로 행을 만들지 않고, 규칙은 FK 없이 UNVERIFIED로 둔다.
        if (officialMetric.metricProvenance === "DERIVED_RECIPROCAL") {
          transferRules.push({
            id: ruleId,
            fromStationId: stationId,
            fromLineId: fromLine,
            toStationId: stationId,
            toLineId: toLine,
            transferType: "IN_STATION",
            minTransferSeconds: official.durationSeconds,
            pathwayEdgeId: null,
            strictStepFreePathwayEdgeId: null,
            sourceId: official.sourceId,
            verificationStatus: "UNVERIFIED",
          });
          continue;
        }

        const walkPathwayEdgeId = `pathway-edge-${stationId}-${fromLine}-${toLine}-walk`;
        stationPathwayEdges.push({
          id: walkPathwayEdgeId,
          fromNodeId: `pathway-node-${stationId}-${fromLine}`,
          toNodeId: `pathway-node-${stationId}-${toLine}`,
          edgeType: "WALK",
          durationSeconds: official.durationSeconds,
          distanceMeters: officialMetric.distanceMeters,
          bidirectional: false,
          includesStairs: false,
          requiresElevator: false,
          requiresEscalator: false,
          accessibilityStatus: "UNKNOWN",
          reliabilityScore: 100,
          sourceId: official.sourceId,
          sourceSnapshotId: official.sourceSnapshotId,
          providerRecordHash: officialMetric.sourceRecordSha256,
          provenanceKind: "OFFICIAL_SOURCE",
          verificationStatus: "VERIFIED",
          lastVerifiedAt: official.lastVerifiedAt,
          evidenceHash: officialMetric.sourceRecordSha256,
          instruction: "환승 이동 경로",
        });

        transferRules.push({
          id: ruleId,
          fromStationId: stationId,
          fromLineId: fromLine,
          toStationId: stationId,
          toLineId: toLine,
          transferType: "IN_STATION",
          minTransferSeconds: official.durationSeconds,
          pathwayEdgeId: walkPathwayEdgeId,
          strictStepFreePathwayEdgeId: null,
          sourceId: official.sourceId,
          verificationStatus: "VERIFIED",
        });
      }
    }
  }

  return { stationPathwayNodes, stationPathwayEdges, transferEdges, transferEdgeDirections, transferRules };
}

export async function prepareNationwideTransfersAndEdges({
  pack, targets, seoulTransferHead, seoulTransferCapturedAt, transferMetrics, busanTransfer,
  sourceInventory, snapshots, freshnessPolicy, evaluatedAt, read,
}) {
  const selectedLines = new Set(targets.activeLineScopes.map((r) => r.lineId));
  const pairs = new Map();
  for (const row of pack.stationLines) {
    if (!selectedLines.has(row.lineId)) continue;
    pairs.set(JSON.stringify([row.stationId, row.lineId]), row);
  }

  const stationToLines = new Map();
  for (const { stationId, lineId } of pairs.values()) {
    if (!stationToLines.has(stationId)) stationToLines.set(stationId, []);
    stationToLines.get(stationId).push(lineId);
  }

  // #872 S3: 공식 환승 지표는 서울교통공사 지표와 부산교통공사 지표다. 방향마다 원천 id·snapshot·검증 시각과
  // 값(거리, 원천 시간)을 함께 들고, 두 원천이 같은 방향을 주장하면 실패한다.
  const distanceTransferMetricMap = officialTransferMetricsByDirection([
    {
      sourceId: "seoul-metro-transfer-distance-duration", sourceSnapshotId: seoulTransferHead.snapshotId,
      lastVerifiedAt: seoulTransferCapturedAt, metrics: transferMetrics.metrics, durationOf: (m) => m.officialDurationSecondsReference,
    },
    {
      sourceId: "busan-transportation-route-topology", sourceSnapshotId: busanTransfer.head.snapshotId,
      lastVerifiedAt: requiredInstant(busanTransfer.head.capturedAt, "Busan transfer capturedAt"),
      metrics: busanTransfer.metrics, durationOf: (m) => m.officialDurationSeconds,
    },
  ]);
  // #876: 실측 환승시간 원천을 우선순위 규칙으로 합친다. #878: 거리 없이 시간만 있는 방향은 표준 보행속도로 거리를 유도해 쓰고,
  // 실측 0초 방향만 사용 불가로 남는다.
  const measuredTransfer = await resolveSeoulMeasuredTransferMetrics({
    sourceInventory, sourceSnapshots: snapshots, freshnessPolicy, evaluatedAt, read,
  });
  const kricEscalator = await resolveKricEscalatorSnapshot({
    sourceInventory, sourceSnapshots: snapshots, freshnessPolicy, evaluatedAt, read,
  });
  const {
    byDirection: officialTransferMetricMap,
    derivedDistanceDirections,
    unavailableDirections: unavailableMeasuredTransferDirections,
  } = applyMeasuredTransferTimePrecedence({
    officialByDirection: distanceTransferMetricMap,
    measured: {
      sourceId: MEASURED_TRANSFER_SOURCE_ID,
      sourceSnapshotId: measuredTransfer.row.snapshotId,
      lastVerifiedAt: requiredInstant(measuredTransfer.row.capturedAt, "Seoul measured transfer capturedAt"),
      metrics: measuredTransfer.metrics,
    },
  });

  const {
    stationPathwayNodes, stationPathwayEdges, transferEdges, transferEdgeDirections, transferRules,
  } = buildInStationPathwaysAndTransferRules({ stationToLines, officialTransferMetricMap });

  // #876(#866 D1 선행): 실측·부산 원천이 뒷받침하는 역내 환승 간선의 끝점은 그 원천 레코드로 TRANSFER 칸을 닫는다.
  // 서울 거리 원천은 아래 기존 경로(지표가 닿는 역-노선)로 닫는다.
  const officialEndpointRecords = officialTransferEndpointRecords({
    edgeDirections: transferEdgeDirections,
    officialByDirection: officialTransferMetricMap,
    sources: [
      { sourceId: MEASURED_TRANSFER_SOURCE_ID, metrics: measuredTransfer.metrics },
      { sourceId: "busan-transportation-route-topology", metrics: busanTransfer.metrics },
    ],
  });
  const officialEndpointSources = new Map([
    [MEASURED_TRANSFER_SOURCE_ID, {
      sourceSnapshotId: measuredTransfer.row.snapshotId,
      rawSha256: measuredTransfer.row.rawSha256,
      capturedAt: requiredInstant(measuredTransfer.row.capturedAt, "Seoul measured transfer capturedAt"),
      freshUntil: measuredTransfer.row.freshnessExpiresAt,
      licenseId: measuredTransfer.licenseRecordSha256,
    }],
    ["busan-transportation-route-topology", {
      sourceSnapshotId: busanTransfer.head.snapshotId,
      rawSha256: busanTransfer.head.rawSha256,
      capturedAt: requiredInstant(busanTransfer.head.capturedAt, "Busan transfer capturedAt"),
      freshUntil: busanTransfer.head.freshnessExpiresAt,
      licenseId: busanTransfer.head.licenseRecordSha256,
    }],
  ]);

  const outOfStationTransferCandidates = OUT_OF_STATION_TRANSFER_CANDIDATE_DEFS
    .map((candidate) => ({ bidirectional: false, ...candidate, provenanceKind: "UNVERIFIED", verificationStatus: "UNVERIFIED" }));
  const { admitted: outOfStationTransferLinks, excluded: excludedOutOfStationTransferLinks } =
    admitOutOfStationTransferLinks(outOfStationTransferCandidates, { sourceInventory, sourceSnapshots: snapshots });

  const rides = pack.networkEdges.filter((e) => e.edgeType === "RIDE");
  const rideEdges = rides.map((edge) => {
    const normalized = {
      edgeId: edge.id,
      edgeType: edge.edgeType,
      fromNodeId: edge.fromNodeId,
      toNodeId: edge.toNodeId,
      durationSeconds: edge.durationSeconds ?? 0,
      distanceMeters: edge.distanceMeters ?? 0,
      servicePattern: edge.servicePattern ?? "LOCAL",
      serviceClass: edge.serviceClass ?? "SUBWAY",
    };
    return { ...normalized, edgeSha256: routeEdgeSha256(normalized) };
  });

  return {
    pairs,
    stationToLines,
    measuredTransfer,
    derivedDistanceDirections,
    unavailableMeasuredTransferDirections,
    kricEscalator,
    stationPathwayNodes,
    stationPathwayEdges,
    transferEdges,
    transferRules,
    officialEndpointRecords,
    officialEndpointSources,
    outOfStationTransferCandidates,
    outOfStationTransferLinks,
    excludedOutOfStationTransferLinks,
    rides,
    rideEdges,
  };
}
