// 전국 후보 실행 입력 스냅샷 해석·신선도·시계 검증·원천 로더.

import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { gunzipWithLimit } from "./bounded-zlib.mjs";
import { canonicalJson } from "./manifest-validation.mjs";
import { validateKricAccessibilitySnapshotIdentity } from "../collect-kric-accessibility-snapshots.mjs";
import { KRIC_ESCALATOR_SOURCE_ID } from "./kric-standard-facilities.mjs";
import { terminalHead } from "../build-current-five-region-source-fan-in.mjs";
import { materializeIncheonAccessibility } from "../materialize-incheon-accessibility.mjs";
import { deriveFreshnessExpiresAt } from "../freshness-policy.mjs";
import {
  officialOdFareAdmissionsBySource,
  officialOdFareQuoteSetHash,
} from "./official-od-fare-evidence.mjs";
import { capitalTopologyReverificationPathForSnapshotId } from "./capital-route-topology-snapshot-id.mjs";
import {
  BUSAN_TRANSFER_METRICS_PATH,
  buildBusanTransferMetrics,
  canonicalBusanTransferMetricsJson,
  readBusanTransferMetricsInputs,
} from "../build-busan-transfer-metrics.mjs";
import {
  SEOUL_MEASURED_TRANSFER_METRICS_PATH,
  buildSeoulMeasuredTransferMetrics,
  canonicalSeoulMeasuredTransferMetricsJson,
  readSeoulMeasuredTransferMetricsInputs,
} from "../build-seoul-measured-transfer-metrics.mjs";
import { validateLineage } from "../source-snapshot-policy.mjs";
import {
  CAPITAL_TIMETABLE_EVIDENCE_KEY,
  CAPITAL_TIMETABLE_SOURCE_ID,
} from "./capital-official-timetable.mjs";
import { KORAIL_TIMETABLE_EVIDENCE_KEY } from "./kric-korail-timetable.mjs";
import { STATION_LINES_TIMETABLE_SOURCE_ID } from "./kric-station-lines-timetable.mjs";
import {
  RETAINED_DAEJEON_PROJECTION_EVIDENCE_KEY,
  RETAINED_GWANGJU_PROJECTION_EVIDENCE_KEY,
  RETAINED_GWANGJU_PROJECTION_SOURCE_ID,
  validateRetainedDaejeonProjection,
  validateRetainedGwangjuProjection,
} from "./kric-retained-gwangju-projection.mjs";
import { sha256 } from "../../lib/hash.mjs";

const LEDGER_SELECTED_INPUT_SOURCE_IDS = Object.freeze({
  busanAccessibility: "busan-transportation-accessibility",
  daeguAccessibility: "daegu-transportation-accessibility",
  daejeonAccessibility: "daejeon-transportation-accessibility",
  gwangjuAccessibility: "gwangju-transportation-accessibility",
  kricConvenience: "kric-station-convenience-standard",
  busanTimetable: "busan-transportation-timetable",
  daeguTimetable1: "daegu-line1-train-timetable",
  daeguTimetable2: "daegu-line2-train-timetable",
  daeguTimetable3: "daegu-line3-train-timetable",
});
const ADMISSION_EVIDENCE_INPUTS = Object.freeze({
  incheonTopology: ["incheon-transit-station-info", "topologyAdmissionEvidence"],
  incheonLine1: ["incheon-line1-train-timetable", "scheduleAdmissionEvidence"],
  incheonLine2: ["incheon-line2-train-timetable", "scheduleAdmissionEvidence"],
});
const CONTENT_BOUND_INPUT_SOURCE_IDS = Object.freeze({
  daegyeongTimetable: "korail-metropolitan-planned-timetable",
  stationLinesTimetable: STATION_LINES_TIMETABLE_SOURCE_ID,
});
export const SHA256_PATTERN = /^[a-f0-9]{64}$/u;

export function exactInventorySource(sourceInventory, sourceId) {
  const matches = (Array.isArray(sourceInventory?.sources) ? sourceInventory.sources : [])
    .filter((source) => source?.id === sourceId);
  if (matches.length !== 1) throw new Error(`nationwide candidate input inventory source missing or ambiguous for ${sourceId}`);
  return matches[0];
}

function exactSnapshotEvidence(sourceId, snapshotId, evidences) {
  const matching = evidences.filter((evidence) => evidence?.snapshotId === snapshotId && typeof evidence.snapshotPath === "string");
  const paths = new Set(matching.map(({ snapshotPath }) => snapshotPath));
  const rawShas = new Set(matching.map(({ rawSha256 }) => rawSha256));
  if (paths.size !== 1 || rawShas.size !== 1) {
    throw new Error(`nationwide candidate input snapshot path missing or ambiguous for ${sourceId}`);
  }
  const [snapshotPath] = paths;
  const [rawSha256] = rawShas;
  if (snapshotPath !== `tools/datapack/sources/${snapshotId}.json` || !SHA256_PATTERN.test(rawSha256 ?? "")) {
    throw new Error(`nationwide candidate input snapshot path mismatch for ${sourceId}`);
  }
  return { snapshotPath, rawSha256 };
}

async function boundInputSnapshot({ sourceId, snapshotId, snapshotPath, rawSha256, ledgerHead, readSourceBytes }) {
  const bytes = await readSourceBytes(snapshotPath);
  let snapshot;
  try { snapshot = JSON.parse(bytes); } catch { throw new Error(`nationwide candidate input is invalid JSON for ${sourceId}`); }
  const ledgerRawSha256s = ledgerHead == null ? [rawSha256] : [ledgerHead.rawSha256, ledgerHead.rawReceipt?.snapshotRawSha256];
  if (snapshot?.sourceId !== sourceId || (snapshot.snapshotId !== undefined && snapshot.snapshotId !== snapshotId)
    || snapshot.rawSha256 !== rawSha256 || !ledgerRawSha256s.includes(snapshot.rawSha256)) {
    throw new Error(`nationwide candidate input raw binding mismatch for ${sourceId}`);
  }
  return Buffer.from(bytes);
}

async function resolveLedgerSelectedInputSnapshots({
  selected, sourceInventory, sourceSnapshots, fanIn, evaluatedAt, readSourceBytes,
}) {
  for (const [key, sourceId] of Object.entries(LEDGER_SELECTED_INPUT_SOURCE_IDS)) {
    const head = terminalHead(sourceId, sourceSnapshots);
    const fanInRows = fanIn.selectedSources.filter((row) => row?.sourceId === sourceId);
    if (fanInRows.length !== 1) throw new Error(`nationwide candidate input is not selected by fan-in for ${sourceId}`);
    if (fanInRows[0].snapshotId !== head.snapshotId) {
      throw new Error(`nationwide candidate input fan-in selection does not match ledger head for ${sourceId}`);
    }
    const freshnessExpiresAt = fanInRows[0].freshnessExpiresAt;
    const freshUntil = Date.parse(freshnessExpiresAt);
    if (!Number.isFinite(freshUntil) || freshUntil <= evaluatedAt) {
      throw new Error(`nationwide candidate input is expired for ${sourceId}`);
    }
    const source = exactInventorySource(sourceInventory, sourceId);
    const { snapshotPath, rawSha256 } = exactSnapshotEvidence(sourceId, head.snapshotId,
      Object.values(source).filter((value) => value && typeof value === "object" && !Array.isArray(value)));
    selected[key] = {
      sourceId, snapshotId: head.snapshotId, path: snapshotPath, freshnessExpiresAt,
      bytes: await boundInputSnapshot({ sourceId, snapshotId: head.snapshotId, snapshotPath, rawSha256, ledgerHead: head, readSourceBytes }),
    };
  }
}

async function resolveAdmissionEvidenceInputSnapshots({
  selected, sourceInventory, sourceSnapshots, fanIn, freshnessPolicy, evaluatedAt, readSourceBytes,
}) {
  // 인천 3개 원천은 원장 LOCKED terminal head·inventory admission evidence·정책 신선도·약관 해시를 함께 대조한다.
  // 원천 등록 전 고정 입력 매니페스트(pinnedRead) 재현 시에만 등록 전 상태를 허용하고, 등록된 inventory나 원장 행이 있으면
  // terminalHead·snapshotStatus·rawSha256·contentSha256·freshnessExpiresAt·licenseEvidenceHash 불일치를 모두 거부한다.
  const registeredSourceIds = new Set(sourceSnapshots.map((row) => row?.sourceId).filter(Boolean));
  for (const [key, [sourceId, evidenceKey]] of Object.entries(ADMISSION_EVIDENCE_INPUTS)) {
    const source = exactInventorySource(sourceInventory, sourceId);
    const evidence = source[evidenceKey];
    const snapshotId = evidence?.snapshotId;
    if (typeof snapshotId !== "string" || snapshotId.length === 0) {
      throw new Error(`nationwide candidate input snapshot path missing or ambiguous for ${sourceId}`);
    }
    const { snapshotPath, rawSha256 } = exactSnapshotEvidence(sourceId, snapshotId, [evidence]);
    const capturedAt = requiredInstant(evidence.capturedAt, `${sourceId} capturedAt`);
    if (Date.parse(capturedAt) > evaluatedAt) {
      throw new Error(`nationwide candidate input is observed after the candidate clock for ${sourceId}`);
    }
    const freshnessExpiresAt = policyFreshUntil({
      policy: freshnessPolicy, sourceId, record: { capturedAt, retrievedAt: capturedAt }, evaluationAt: fanIn.evaluatedAt,
    });
    if (Date.parse(freshnessExpiresAt) <= evaluatedAt) {
      throw new Error(`nationwide candidate input is expired for ${sourceId}`);
    }
    let head = null;
    if (source.admissionEvidence !== undefined || registeredSourceIds.has(sourceId)) {
      head = terminalHead(sourceId, sourceSnapshots);
      const expectedTermsHash = sha256(canonicalJson(source.license));
      if (source.admissionEvidence?.licenseEvidenceHash !== expectedTermsHash
        || head.admissionEvidence?.licenseEvidenceHash !== expectedTermsHash) {
        throw new Error(`nationwide candidate input license evidence does not match inventory license for ${sourceId}`);
      }
      if (head.snapshotStatus !== "LOCKED" || head.snapshotId !== snapshotId
        || head.rawSha256 !== rawSha256 || head.contentSha256 !== evidence.contentSha256
        || head.freshnessExpiresAt !== freshnessExpiresAt
        || head.capturedAt !== capturedAt || head.retrievedAt !== capturedAt) {
        throw new Error(`nationwide candidate input admission evidence does not match ledger head for ${sourceId}`);
      }
    }
    const bytes = await boundInputSnapshot({ sourceId, snapshotId, snapshotPath, rawSha256, ledgerHead: head, readSourceBytes });
    if (head !== null && JSON.parse(bytes).contentSha256 !== head.contentSha256) {
      throw new Error(`nationwide candidate input content binding mismatch for ${sourceId}`);
    }
    selected[key] = {
      sourceId, snapshotId, path: snapshotPath, freshnessExpiresAt, bytes,
    };
  }
}

async function resolveCapitalAndKorailTimetableSnapshots({
  selected, sourceInventory, fanIn, freshnessPolicy, evaluatedAt, readSourceBytes,
}) {
  // #899: 수도권 공식 시간표(KRIC 전체_도시철도운행정보 projection)도 원장 행이 없다. inventory admission evidence가
  // 가리키는 snapshot을 쓰고, 신선도는 원천 정책 클래스(official_static_timetable_confirmation, observedAt)로 유도한다.
  // #903: 같은 원천·같은 수집의 코레일 6개 노선 projection(korailScheduleAdmissionEvidence)도 같은 규칙으로 고른다.
  for (const [key, evidenceKey] of [["capitalTimetable", CAPITAL_TIMETABLE_EVIDENCE_KEY], ["korailTimetable", KORAIL_TIMETABLE_EVIDENCE_KEY]]) {
    const sourceId = CAPITAL_TIMETABLE_SOURCE_ID;
    const evidence = exactInventorySource(sourceInventory, sourceId)[evidenceKey];
    const snapshotId = evidence?.snapshotId;
    if (typeof snapshotId !== "string" || snapshotId.length === 0) {
      throw new Error(`nationwide candidate input snapshot path missing or ambiguous for ${sourceId} ${evidenceKey}`);
    }
    const { snapshotPath, rawSha256 } = exactSnapshotEvidence(sourceId, snapshotId, [evidence]);
    const observedAt = requiredInstant(evidence.observedAt, `${sourceId} observedAt`);
    if (Date.parse(observedAt) > evaluatedAt) {
      throw new Error(`nationwide candidate input is observed after the candidate clock for ${sourceId}`);
    }
    const freshnessExpiresAt = policyFreshUntil({
      policy: freshnessPolicy, sourceId, record: { observedAt }, evaluationAt: fanIn.evaluatedAt,
    });
    if (Date.parse(freshnessExpiresAt) <= evaluatedAt) {
      throw new Error(`nationwide candidate input is expired for ${sourceId}`);
    }
    selected[key] = {
      sourceId, snapshotId, path: snapshotPath, freshnessExpiresAt,
      bytes: await boundInputSnapshot({ sourceId, snapshotId, snapshotPath, rawSha256, ledgerHead: null, readSourceBytes }),
    };
  }
}

async function resolveContentBoundInputSnapshots({
  selected, sourceInventory, sourceSnapshots, fanIn, evaluatedAt, readSourceBytes,
}) {
  // #903: 대경선 계획 시각표·KRIC 역별 시간표 파생 스냅샷은 원장 head·fan-in으로 고르고, 스냅샷 내용 해시를
  // 원장 행·inventory evidence와 대조한다(두 스냅샷은 원본 sha를 최상위가 아닌 raw 블록에 둔다).
  for (const [key, sourceId] of Object.entries(CONTENT_BOUND_INPUT_SOURCE_IDS)) {
    const head = terminalHead(sourceId, sourceSnapshots);
    const fanInRows = fanIn.selectedSources.filter((row) => row?.sourceId === sourceId);
    if (fanInRows.length !== 1 || fanInRows[0].snapshotId !== head.snapshotId) {
      throw new Error(`nationwide candidate input fan-in selection does not match ledger head for ${sourceId}`);
    }
    const freshnessExpiresAt = fanInRows[0].freshnessExpiresAt;
    if (!(Date.parse(freshnessExpiresAt) > evaluatedAt)) throw new Error(`nationwide candidate input is expired for ${sourceId}`);
    const evidence = exactInventorySource(sourceInventory, sourceId).scheduleAdmissionEvidence;
    const snapshotPath = `tools/datapack/sources/${head.snapshotId}.json`;
    if (evidence?.snapshotId !== head.snapshotId || evidence.snapshotPath !== snapshotPath || evidence.contentSha256 !== head.contentSha256) {
      throw new Error(`nationwide candidate input admission evidence does not match ledger head for ${sourceId}`);
    }
    const bytes = await readSourceBytes(snapshotPath);
    let snapshot;
    try { snapshot = JSON.parse(bytes); } catch { throw new Error(`nationwide candidate input is invalid JSON for ${sourceId}`); }
    if (snapshot?.sourceId !== sourceId || snapshot.snapshotId !== head.snapshotId || snapshot.contentSha256 !== head.contentSha256) {
      throw new Error(`nationwide candidate input content binding mismatch for ${sourceId}`);
    }
    selected[key] = { sourceId, snapshotId: head.snapshotId, path: snapshotPath, freshnessExpiresAt, bytes: Buffer.from(bytes) };
  }
}

async function resolveRetainedGwangjuTimetableSnapshot({
  selected, sourceInventory, sourceSnapshots, fanIn, evaluatedAt, readSourceBytes,
}) {
  // #913: 광주 1호선 시간표는 원장 head(fan-in 선택)가 결속한 KRIC 보관본의 계약 노선 projection이다.
  // 신선도는 보관본 head의 정책 신선도(fan-in 행)다. projection이 현재 head에서 만든 것이 아니면 실패한다.
  const sourceId = RETAINED_GWANGJU_PROJECTION_SOURCE_ID;
  const head = terminalHead(sourceId, sourceSnapshots);
  const fanInRows = fanIn.selectedSources.filter((row) => row?.sourceId === sourceId);
  if (fanInRows.length !== 1 || fanInRows[0].snapshotId !== head.snapshotId) {
    throw new Error(`nationwide candidate input fan-in selection does not match ledger head for ${sourceId}`);
  }
  const freshnessExpiresAt = fanInRows[0].freshnessExpiresAt;
  if (!(Date.parse(freshnessExpiresAt) > evaluatedAt)) throw new Error(`nationwide candidate input is expired for ${sourceId} retained Gwangju`);
  const source = exactInventorySource(sourceInventory, sourceId);
  const retainedEvidence = source.retainedScheduleAdmissionEvidence;
  if (retainedEvidence?.snapshotId !== head.snapshotId) {
    throw new Error(`nationwide candidate input admission evidence does not match ledger head for ${sourceId} retained Gwangju`);
  }
  const evidence = source[RETAINED_GWANGJU_PROJECTION_EVIDENCE_KEY];
  if (typeof evidence?.snapshotPath !== "string" || evidence.snapshotPath !== `tools/datapack/sources/${evidence.snapshotId}.json`) {
    throw new Error(`nationwide candidate input snapshot path missing or ambiguous for ${sourceId} ${RETAINED_GWANGJU_PROJECTION_EVIDENCE_KEY}`);
  }
  const bytes = await readSourceBytes(evidence.snapshotPath);
  let snapshot;
  try { snapshot = JSON.parse(bytes); } catch { throw new Error(`nationwide candidate input is invalid JSON for ${sourceId} retained Gwangju`); }
  validateRetainedGwangjuProjection({ snapshot, evidence, retainedEvidence, retainedHead: head });
  const contract = head.retainedTimetableInputs?.contract;
  if (!contract || createHash("sha256").update(canonicalJson(contract)).digest("hex") !== retainedEvidence.retainedContractSha256) {
    throw new Error(`nationwide candidate retained Gwangju contract does not match the admitted head for ${sourceId}`);
  }
  selected.gwangjuTimetable = {
    sourceId, snapshotId: evidence.snapshotId, path: evidence.snapshotPath, freshnessExpiresAt, bytes: Buffer.from(bytes),
    retainedSnapshotId: head.snapshotId, contract, retainedEvidence,
  };
  const daejeonEvidence = source[RETAINED_DAEJEON_PROJECTION_EVIDENCE_KEY];
  if (typeof daejeonEvidence?.snapshotPath !== "string" || daejeonEvidence.snapshotPath !== `tools/datapack/sources/${daejeonEvidence.snapshotId}.json`) {
    throw new Error(`nationwide candidate input snapshot path missing or ambiguous for ${sourceId} ${RETAINED_DAEJEON_PROJECTION_EVIDENCE_KEY}`);
  }
  const daejeonBytes = await readSourceBytes(daejeonEvidence.snapshotPath);
  let daejeonSnapshot;
  try { daejeonSnapshot = JSON.parse(daejeonBytes); } catch { throw new Error(`nationwide candidate input is invalid JSON for ${sourceId} retained Daejeon`); }
  validateRetainedDaejeonProjection({ snapshot: daejeonSnapshot, evidence: daejeonEvidence, retainedEvidence, retainedHead: head });
  selected.daejeonTimetable = {
    sourceId, snapshotId: daejeonEvidence.snapshotId, path: daejeonEvidence.snapshotPath, freshnessExpiresAt,
    bytes: Buffer.from(daejeonBytes), retainedSnapshotId: head.snapshotId, retainedEvidence,
  };
}

export async function resolveNationwideCandidateInputSnapshots({ sourceInventory, sourceSnapshots, fanIn, freshnessPolicy, readSourceBytes }) {
  if (!Array.isArray(sourceSnapshots) || !Array.isArray(fanIn?.selectedSources) || typeof readSourceBytes !== "function"
    || !Array.isArray(freshnessPolicy?.sourceClasses)) {
    throw new Error("nationwide candidate input selection arguments are invalid");
  }
  const evaluatedAt = Date.parse(fanIn.evaluatedAt);
  if (!Number.isFinite(evaluatedAt) || new Date(evaluatedAt).toISOString() !== fanIn.evaluatedAt) {
    throw new Error("nationwide candidate input fan-in clock is invalid");
  }
  const selected = {};
  const context = { selected, sourceInventory, sourceSnapshots, fanIn, freshnessPolicy, evaluatedAt, readSourceBytes };
  await resolveLedgerSelectedInputSnapshots(context);
  await resolveAdmissionEvidenceInputSnapshots(context);
  await resolveCapitalAndKorailTimetableSnapshots(context);
  await resolveContentBoundInputSnapshots(context);
  await resolveRetainedGwangjuTimetableSnapshot(context);
  return selected;
}

// #862: 후보 증거의 신선도·식별자는 상수가 아니라 fan-in head(원장·정책), inventory head, 정책에서 가져온다.
export function fanInHead(fanIn, sourceId) {
  const rows = (fanIn?.selectedSources ?? []).filter((row) => row?.sourceId === sourceId);
  if (rows.length !== 1) throw new Error(`nationwide candidate evidence is not selected by fan-in for ${sourceId}`);
  return rows[0];
}

export function requiredInstant(value, label) {
  const millis = Date.parse(value);
  if (typeof value !== "string" || !Number.isFinite(millis)) throw new Error(`nationwide candidate ${label} is missing`);
  return value;
}

export function policyFreshUntil({ policy, sourceId, record, evaluationAt }) {
  const classes = (policy?.sourceClasses ?? []).filter(({ sourceIds }) => sourceIds?.includes(sourceId));
  if (classes.length !== 1) throw new Error(`nationwide candidate freshness policy missing or ambiguous for ${sourceId}`);
  const [sourceClass] = classes;
  return deriveFreshnessExpiresAt({
    policy,
    sourceClassId: sourceClass.id,
    basisAt: requiredInstant(record?.[sourceClass.basisField], `${sourceId} ${sourceClass.basisField}`),
    providerValidUntil: sourceClass.providerValidityEndField ? record?.[sourceClass.providerValidityEndField] : undefined,
    evaluationAt,
  });
}

export function policyBasisAt({ policy, sourceId, record }) {
  const classes = (policy?.sourceClasses ?? []).filter(({ sourceIds }) => sourceIds?.includes(sourceId));
  if (classes.length !== 1) throw new Error(`nationwide candidate freshness policy missing or ambiguous for ${sourceId}`);
  return requiredInstant(record?.[classes[0].basisField], `${sourceId} ${classes[0].basisField}`);
}

// MOLIT 환승 이동 원천은 원장 행이 없다. inventory rawSnapshotAdmission이 head이고, 신선도는 정책으로 유도한다.
// 유도한 freshUntil이 후보 시계 이전이면 만료로 실패한다(#862).
export async function resolveMolitTransferSnapshot({ sourceInventory, sourceSnapshots, freshnessPolicy, evaluatedAt, read }) {
  const molitAdmission = exactInventorySource(sourceInventory, "molit-railway-transfer-movement").rawSnapshotAdmission;
  if (molitAdmission?.status !== "LOCKED" || typeof molitAdmission.metadataPath !== "string") {
    throw new Error("nationwide candidate MOLIT transfer snapshot admission is missing");
  }
  const molitTransferMetaBytes = await read(molitAdmission.metadataPath);
  if (sha256(molitTransferMetaBytes) !== molitAdmission.metadataFileSha256) {
    throw new Error("nationwide candidate MOLIT transfer metadata binding mismatch");
  }
  const molitTransferMeta = JSON.parse(molitTransferMetaBytes);
  if (molitTransferMeta.snapshotId !== molitAdmission.snapshotId || molitTransferMeta.rawSha256 !== molitAdmission.rawSha256
    || molitTransferMeta.gzipSha256 !== molitAdmission.gzipSha256 || typeof molitTransferMeta.gzipPath !== "string") {
    throw new Error("nationwide candidate MOLIT transfer metadata identity mismatch");
  }
  const molitTransferGzipBytes = await read(path.posix.join(path.posix.dirname(molitAdmission.metadataPath), molitTransferMeta.gzipPath));
  if (sha256(molitTransferGzipBytes) !== molitAdmission.gzipSha256) {
    throw new Error("nationwide candidate MOLIT transfer raw binding mismatch");
  }
  const ledgerRows = sourceSnapshots === undefined
    ? await Promise.resolve(read("tools/datapack/release/source-snapshots.json")).then((bytes) => JSON.parse(bytes), () => null)
    : sourceSnapshots;
  if (!Array.isArray(ledgerRows)) {
    throw new Error("nationwide candidate MOLIT transfer snapshot is missing from the ledger");
  }
  let head;
  try {
    head = terminalHead("molit-railway-transfer-movement", ledgerRows);
  } catch {
    throw new Error("nationwide candidate MOLIT transfer snapshot is missing from the ledger");
  }
  if (head.snapshotStatus !== "LOCKED" || head.snapshotId !== molitAdmission.snapshotId
    || head.rawSha256 !== molitAdmission.rawSha256 || head.gzipSha256 !== molitAdmission.gzipSha256
    || head.rowCount !== molitAdmission.rowCount || head.freshUntil !== molitTransferMeta.freshUntil
    || head.freshnessExpiresAt !== molitTransferMeta.freshUntil) {
    throw new Error("nationwide candidate MOLIT transfer snapshot does not match the ledger head");
  }
  const evaluatedMillis = Date.parse(requiredInstant(evaluatedAt, "MOLIT transfer evaluatedAt"));
  if (Date.parse(policyBasisAt({ policy: freshnessPolicy, sourceId: "molit-railway-transfer-movement", record: molitTransferMeta })) > evaluatedMillis) {
    throw new Error("nationwide candidate MOLIT transfer snapshot is observed after the candidate clock");
  }
  const molitTransferFreshUntil = policyFreshUntil({
    policy: freshnessPolicy, sourceId: "molit-railway-transfer-movement", record: molitTransferMeta, evaluationAt: evaluatedAt,
  });
  if (molitTransferMeta.freshUntil !== molitTransferFreshUntil) {
    throw new Error("nationwide candidate MOLIT transfer freshness does not match the freshness policy");
  }
  if (Date.parse(molitTransferFreshUntil) <= evaluatedMillis) {
    throw new Error("nationwide candidate MOLIT transfer snapshot is expired");
  }
  return { admission: molitAdmission, metadata: molitTransferMeta, gzipBytes: molitTransferGzipBytes, freshUntil: molitTransferFreshUntil, row: head };
}

// #872 S3: 공식 환승 지표 원천(서울교통공사·부산교통공사)을 방향별로 모은다. 방향마다 원천 id·snapshot·검증 시각과
// 원천 시간을 함께 들고, 두 원천(또는 한 원천의 중복 행)이 같은 방향을 주장하면 어느 값도 고르지 않고 실패한다.

export async function resolveBusanTransferMetrics({ fanIn, sourceInventory, read }) {
  const head = fanInHead(fanIn, "busan-transportation-route-topology");
  const inputs = await readBusanTransferMetricsInputs({ snapshotId: head.snapshotId, read });
  const rebuilt = Buffer.from(canonicalBusanTransferMetricsJson(buildBusanTransferMetrics({
    ...inputs, sourceInventoryBytes: Buffer.from(JSON.stringify(sourceInventory)),
  })));
  const committed = await read(BUSAN_TRANSFER_METRICS_PATH);
  if (!Buffer.isBuffer(committed) || !committed.equals(rebuilt)) {
    throw new Error("nationwide candidate Busan transfer metrics differ from the rebuild");
  }
  const artifact = JSON.parse(committed);
  const identity = artifact.sourceIdentity;
  if (identity.snapshotId !== head.snapshotId || identity.rawSha256 !== head.rawSha256
    || identity.contentSha256 !== head.contentSha256 || identity.capturedAt !== head.capturedAt) {
    throw new Error("nationwide candidate Busan transfer metrics do not match the fan-in head");
  }
  return { artifact, metrics: artifact.metrics, head };
}

// #876(QA 결정 2026-10-02): 서울교통공사_서울 도시철도 환승정보(15098252)의 실측 소요시간은 공식 환승 시간 원천이다.
// 이 원천은 fan-in 선택 집합 밖(requiredForProductionPack=false)이다. inventory admission의 snapshot이 원장 head와 같고,
// 그 snapshot으로 다시 만든 지표가 커밋된 산출물과 바이트까지 같고, 정책으로 유도한 신선도가 원장과 같고 후보 시계 이후일 때만 쓴다.
export const MEASURED_TRANSFER_SOURCE_ID = "seoul-metro-transfer-car-door-duration";
export const DISTANCE_TRANSFER_SOURCE_ID = "seoul-metro-transfer-distance-duration";
export function assertCandidateClockAfterRawStorage({ evaluatedAt, stored }) {
  const evaluatedMillis = Date.parse(requiredInstant(evaluatedAt, "candidate clock"));
  for (const { sourceId, storedAt } of stored) {
    const storedMillis = Date.parse(storedAt);
    if (typeof storedAt !== "string" || !Number.isFinite(storedMillis) || new Date(storedMillis).toISOString() !== storedAt) {
      throw new Error(`nationwide candidate cited raw object storedAt is invalid: ${sourceId}`);
    }
    if (storedMillis > evaluatedMillis) {
      throw new Error(`nationwide candidate clock precedes the raw object storage of a cited source: ${sourceId}`);
    }
  }
}

export async function resolveSeoulMeasuredTransferMetrics({ sourceInventory, sourceSnapshots, freshnessPolicy, evaluatedAt, read }) {
  const admission = exactInventorySource(sourceInventory, MEASURED_TRANSFER_SOURCE_ID).admissionEvidence;
  const head = validateLineage(sourceSnapshots).headsBySource[MEASURED_TRANSFER_SOURCE_ID];
  if (typeof admission?.snapshotId !== "string" || head !== admission.snapshotId) {
    throw new Error("nationwide candidate Seoul measured transfer admission is not the ledger head");
  }
  const row = sourceSnapshots.find(({ snapshotId }) => snapshotId === head);
  const inputs = await readSeoulMeasuredTransferMetricsInputs({ snapshotId: head, read });
  const rebuilt = Buffer.from(canonicalSeoulMeasuredTransferMetricsJson(buildSeoulMeasuredTransferMetrics({
    ...inputs, sourceInventoryBytes: Buffer.from(JSON.stringify(sourceInventory)),
  })));
  const committed = await read(SEOUL_MEASURED_TRANSFER_METRICS_PATH);
  if (!Buffer.isBuffer(committed) || !committed.equals(rebuilt)) {
    throw new Error("nationwide candidate Seoul measured transfer metrics differ from the rebuild");
  }
  const artifact = JSON.parse(committed);
  const identity = artifact.sourceIdentity;
  if (identity.snapshotId !== row.snapshotId || identity.rawSha256 !== row.rawSha256
    || identity.contentSha256 !== row.contentSha256 || identity.capturedAt !== row.capturedAt) {
    throw new Error("nationwide candidate Seoul measured transfer metrics do not match the ledger head");
  }
  const snapshot = JSON.parse(inputs.snapshotBytes);
  const evaluatedMillis = Date.parse(requiredInstant(evaluatedAt, "Seoul measured transfer evaluatedAt"));
  if (Date.parse(policyBasisAt({ policy: freshnessPolicy, sourceId: MEASURED_TRANSFER_SOURCE_ID, record: snapshot })) > evaluatedMillis) {
    throw new Error("nationwide candidate Seoul measured transfer snapshot is observed after the candidate clock");
  }
  const freshUntil = policyFreshUntil({ policy: freshnessPolicy, sourceId: MEASURED_TRANSFER_SOURCE_ID, record: snapshot, evaluationAt: evaluatedAt });
  if (row.freshnessExpiresAt !== freshUntil) {
    throw new Error("nationwide candidate Seoul measured transfer freshness does not match the freshness policy");
  }
  if (Date.parse(freshUntil) <= evaluatedMillis) throw new Error("nationwide candidate Seoul measured transfer snapshot is expired");
  const receiptBytes = await read(`tools/datapack/sources/${head}.receipt.json`);
  const receipt = JSON.parse(receiptBytes);
  if (sha256(receiptBytes) !== row.rawReceiptSha256 || receipt.sourceId !== MEASURED_TRANSFER_SOURCE_ID || receipt.snapshotId !== head
    || receipt.rawObjectUri !== row.rawObjectUri || receipt.rawObjectSha256 !== row.rawObjectSha256) {
    throw new Error("nationwide candidate Seoul measured transfer receipt does not match the ledger");
  }
  assertCandidateClockAfterRawStorage({ evaluatedAt, stored: [{ sourceId: MEASURED_TRANSFER_SOURCE_ID, storedAt: receipt.storedAt }] });
  // #876: 끝점 TRANSFER 칸의 라이선스 id는 fan-in licenseRecordSha256과 같은 기준(inventory license 레코드 hash)이다.
  const licenseRecordSha256 = sha256(canonicalJson(exactInventorySource(sourceInventory, MEASURED_TRANSFER_SOURCE_ID).license));
  if (admission.licenseEvidenceHash !== licenseRecordSha256) {
    throw new Error("nationwide candidate Seoul measured transfer license evidence does not match the inventory license");
  }
  return { artifact, metrics: artifact.metrics, row, receipt, licenseRecordSha256 };
}

// #3036(QA 승인 2026-10-23): KRIC stationEscalator 원천도 fan-in 선택 집합 밖(requiredForProductionPack=false)이고 #876과 같은 규칙으로 고른다.
// 첫 등록 전(inventory 항목이 없거나 accessibilityAdmissionEvidence가 없음)에는 후보 입력이 아니다. 이때 원장 행이 있으면 상태가 어긋난 것이다.
// 등록된 뒤에는 증거가 원장 head이고, snapshot 바이트가 증거·원장 영수증과 같고, 정책으로 유도한 신선도가 원장과 같고 후보 시계 이후이며,
// 인용 원문 저장이 후보 시계 이전이고, 약관 해시가 inventory license 레코드 hash일 때만 쓴다.
export const SEOUL_ACCESSIBILITY_SOURCE_ID = "seoul-metro-accessibility";

// 서울교통공사 승강기 운행상황(seoul-metro-accessibility)은 fan-in 선택 원천(1~8호선 자사 구간 273역)이다.
// 직전 후보 입력 매니페스트(seq252)에 아직 등재되지 않았더라도 fan-in·원장 head의 rawSha256·contentSha256으로
// 불변 스냅샷 바이트를 대조한다(ITX 원천과 동일한 Fail-Closed 경로).
export async function resolveSeoulAccessibilitySnapshot({
  repositoryRoot, sourceInventory, sourceSnapshots, fanIn, read,
}) {
  const head = fanInHead(fanIn, SEOUL_ACCESSIBILITY_SOURCE_ID);
  const ledgerHead = terminalHead(SEOUL_ACCESSIBILITY_SOURCE_ID, sourceSnapshots);
  if (head.snapshotId !== ledgerHead.snapshotId) {
    throw new Error(`nationwide candidate input fan-in selection does not match ledger head for ${SEOUL_ACCESSIBILITY_SOURCE_ID}`);
  }
  const evaluatedAt = Date.parse(requiredInstant(fanIn.evaluatedAt, "Seoul accessibility evaluatedAt"));
  const freshUntil = Date.parse(head.freshnessExpiresAt);
  if (!Number.isFinite(freshUntil) || freshUntil <= evaluatedAt) {
    throw new Error(`nationwide candidate input is expired for ${SEOUL_ACCESSIBILITY_SOURCE_ID}`);
  }
  const source = exactInventorySource(sourceInventory, SEOUL_ACCESSIBILITY_SOURCE_ID);
  if (source.productionUseAllowed !== true || source.capabilities?.facility?.productionUseAllowed !== true) {
    throw new Error(`nationwide candidate ${SEOUL_ACCESSIBILITY_SOURCE_ID} is not admitted for production facility use`);
  }
  const snapshotPath = `tools/datapack/sources/${head.snapshotId}.json`;
  let bytes;
  try {
    bytes = await read(snapshotPath);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("CANDIDATE_INPUT_NOT_PINNED") || typeof repositoryRoot !== "string") {
      throw error;
    }
    const fullPath = path.join(repositoryRoot, snapshotPath);
    const stat = await lstat(fullPath);
    if (!stat.isFile()) {
      throw new Error(`nationwide candidate ${SEOUL_ACCESSIBILITY_SOURCE_ID} snapshot must be a regular file`);
    }
    bytes = await readFile(fullPath);
  }
  let snapshot;
  try {
    snapshot = JSON.parse(bytes);
  } catch {
    throw new Error(`nationwide candidate input is invalid JSON for ${SEOUL_ACCESSIBILITY_SOURCE_ID}`);
  }
  const expectedRawShas = [ledgerHead.rawSha256, ledgerHead.rawReceipt?.snapshotRawSha256].filter(Boolean);
  const expectedFileSha = ledgerHead.rawReceipt?.snapshotFileSha256;
  if (snapshot?.sourceId !== SEOUL_ACCESSIBILITY_SOURCE_ID
    || snapshot.snapshotId !== head.snapshotId
    || !expectedRawShas.includes(snapshot.rawSha256)
    || snapshot.contentSha256 !== head.contentSha256
    || (typeof expectedFileSha === "string" && sha256(bytes) !== expectedFileSha)
    || !Array.isArray(snapshot.stations)) {
    throw new Error(`nationwide candidate input raw binding mismatch for ${SEOUL_ACCESSIBILITY_SOURCE_ID}`);
  }
  return { snapshot, snapshotId: head.snapshotId, path: snapshotPath, freshnessExpiresAt: head.freshnessExpiresAt };
}

export async function resolveKricEscalatorSnapshot({ sourceInventory, sourceSnapshots, freshnessPolicy, evaluatedAt, read }) {
  const sources = (Array.isArray(sourceInventory?.sources) ? sourceInventory.sources : []).filter(({ id }) => id === KRIC_ESCALATOR_SOURCE_ID);
  if (sources.length > 1) throw new Error("nationwide candidate input inventory source missing or ambiguous for kric-station-escalator-detailed");
  const [source] = sources;
  const head = validateLineage(sourceSnapshots).headsBySource[KRIC_ESCALATOR_SOURCE_ID];
  const evidence = source?.accessibilityAdmissionEvidence;
  if (evidence === undefined) {
    if (head !== undefined) throw new Error("nationwide candidate KRIC escalator first registration state is invalid");
    return null;
  }
  if (source.requiredForProductionPack !== false || source.productionUseAllowed !== true || source.capabilities?.facility?.productionUseAllowed !== true
    || evidence.productionUseAllowed !== true || evidence.decision !== "APPROVED") {
    throw new Error("nationwide candidate KRIC escalator is not admitted for production facility use");
  }
  if (typeof evidence.snapshotId !== "string" || head !== evidence.snapshotId) throw new Error("nationwide candidate KRIC escalator admission is not the ledger head");
  if (evidence.snapshotPath !== `tools/datapack/sources/${head}.json`) throw new Error("nationwide candidate KRIC escalator snapshot path mismatch");
  const row = sourceSnapshots.find(({ snapshotId }) => snapshotId === head);
  const bytes = await read(evidence.snapshotPath);
  const snapshot = validateKricAccessibilitySnapshotIdentity(JSON.parse(bytes));
  if (sha256(bytes) !== evidence.snapshotFileSha256 || snapshot.snapshotId !== head || snapshot.sourceId !== KRIC_ESCALATOR_SOURCE_ID
    || snapshot.rawSha256 !== evidence.rawSha256 || snapshot.contentSha256 !== evidence.contentSha256 || snapshot.capturedAt !== evidence.capturedAt) {
    throw new Error("nationwide candidate KRIC escalator snapshot does not match its admission");
  }
  if (row.rawReceipt?.snapshotRawSha256 !== snapshot.rawSha256 || row.rawReceipt?.snapshotFileSha256 !== evidence.snapshotFileSha256
    || row.contentSha256 !== snapshot.contentSha256 || row.retrievedAt !== snapshot.capturedAt) {
    throw new Error("nationwide candidate KRIC escalator snapshot does not match the ledger head");
  }
  const evaluatedMillis = Date.parse(requiredInstant(evaluatedAt, "KRIC escalator evaluatedAt"));
  if (Date.parse(policyBasisAt({ policy: freshnessPolicy, sourceId: KRIC_ESCALATOR_SOURCE_ID, record: row })) > evaluatedMillis) {
    throw new Error("nationwide candidate KRIC escalator snapshot is observed after the candidate clock");
  }
  const freshUntil = policyFreshUntil({ policy: freshnessPolicy, sourceId: KRIC_ESCALATOR_SOURCE_ID, record: row, evaluationAt: evaluatedAt });
  if (row.freshnessExpiresAt !== freshUntil) throw new Error("nationwide candidate KRIC escalator freshness does not match the freshness policy");
  if (Date.parse(freshUntil) <= evaluatedMillis) throw new Error("nationwide candidate KRIC escalator snapshot is expired");
  assertCandidateClockAfterRawStorage({ evaluatedAt, stored: [{ sourceId: KRIC_ESCALATOR_SOURCE_ID, storedAt: row.rawReceipt.storedAt }] });
  if (source.admissionEvidence?.licenseEvidenceHash !== sha256(canonicalJson(source.license)) || evidence.licenseEvidenceHash !== source.admissionEvidence.licenseEvidenceHash) {
    throw new Error("nationwide candidate KRIC escalator license evidence does not match the inventory license");
  }
  return { snapshot, row, source };
}

// #876 메인 결정 B(2026-10-02): 실측 환승시간과 서울교통공사 거리 원천의 우선순위.
// - 두 원천이 같은 방향을 덮으면 시간은 실측 원천, 거리는 서울교통공사 공식 거리다. 행의 원천 id는 시간 원천이고,
//   거리 원천(id·snapshot·레코드 hash·표기)은 distanceSource로 함께 들고 간다. 레코드 hash는 두 원천 레코드 hash의 결속이다.
// - 거리 원천이 역방향(DERIVED_RECIPROCAL)이면 그 표기를 유지한다(경로 행 없이 route edge만, #872 D4 보완).
// - #878(QA 결정 2026-10-02, 스키마 v20 계획 대체): 실측 원천만 있는 방향은 실측 시간을 표준 보행속도(1.2 m/s, #1700 앵커)로
//   걸은 시간으로 보고 거리 = round(실측초 × 1.2)m로 유도한다. 시간은 실측 그대로다. 행 원천은 시간 원천이고,
//   유도 표기(distanceDerivation·derivationPaceMetersPerSecond)를 함께 들고 간다. 레코드 hash는 유도 표기와 실측 레코드 hash의 결속이라
//   실측 레코드 hash만 가진 행(공식 측정 거리)과 구별된다. 팩 v19에는 유도 표기 열이 없으므로 이 결속이 팩 행의 표기다.
// - 실측 0초 방향은 유도 거리도 0이다. 서버 근거 판별(거리 > 0 또는 시간 > 0)이 0/0을 버리므로 값을 만들지 않고 사용 불가로 남긴다.
// - 실측 원천이 부산교통공사 등 다른 공식 원천과 겹치면 우선순위가 정해지지 않았으므로 실패한다.

export function parseMolitTransferCsvRows(molitTransferGzipBytes) {
  const molitTransferUncompressed = gunzipWithLimit(molitTransferGzipBytes, {
    maxOutputLength: 128 * 1024 * 1024,
    label: "molit railway transfer CSV",
  });
  const molitTransferText = new TextDecoder("euc-kr").decode(molitTransferUncompressed);
  const molitLines = molitTransferText.split(/\r?\n/).filter(Boolean);
  return molitLines.slice(1).map((line) => {
    const parts = line.split(",");
    return {
      RAIL_OPR_ISTT_CD: parts[0],
      LN_NM: parts[1],
      STIN_NM: parts[2],
      CHTN_MV_TP_ORDR: parts[3],
      MV_CONT_DTL: parts[4],
      CHTN_MV_CONT: parts.slice(5).join(","),
    };
  });
}

export async function resolveIncheonAccessibilityRematerialization({ pack, fanIn, sourceInventory, snapshots, read }) {
  const sourceId = "incheon-transit-accessibility";
  const head = fanInHead(fanIn, sourceId);
  const ledgerHead = terminalHead(sourceId, snapshots);
  if (ledgerHead.snapshotId !== head.snapshotId) {
    throw new Error(`nationwide candidate input fan-in selection does not match ledger head for ${sourceId}`);
  }
  const source = exactInventorySource(sourceInventory, sourceId);
  const reg = source.registrationEvidence;
  const baseRows = (pack.stationFacilityEvidence ?? []).filter((row) => row?.sourceId === sourceId);
  const baseFacilities = (pack.facilities ?? []).filter((row) => row?.sourceId === sourceId);
  const baseSources = (pack.sourceInventory ?? []).filter((row) => row?.id === sourceId);
  const expectedEvidenceHash = reg?.contentSha256 ?? head.contentSha256;
  const expectedCapturedAt = reg?.capturedAt ?? ledgerHead.retrievedAt;
  const baseMatchesHead = baseRows.length > 0
    && baseFacilities.length > 0
    && baseRows.length === baseFacilities.length
    && baseSources.length === 1
    && baseSources[0].updatedAt === expectedCapturedAt
    && baseRows.every((row) => row.sourceSnapshotId === head.snapshotId && row.evidenceHash === expectedEvidenceHash)
    && baseFacilities.every((row) => row.sourceSnapshotId === head.snapshotId && row.evidenceHash === expectedEvidenceHash);
  if (baseMatchesHead) return null;
  if (!reg
    || reg.snapshotId !== head.snapshotId
    || !SHA256_PATTERN.test(reg.snapshotFileSha256 ?? "")
    || reg.contentSha256 !== head.contentSha256
    || reg.rawObjectSha256 !== head.rawSha256) {
    throw new Error(`nationwide candidate Incheon accessibility registration does not match fan-in head`);
  }
  const snapshotPath = `tools/datapack/sources/${head.snapshotId}.json`;
  const bytes = Buffer.from(await read(snapshotPath));
  if (sha256(bytes) !== reg.snapshotFileSha256) {
    throw new Error(`nationwide candidate input digest mismatch for ${sourceId}`);
  }
  let snapshot;
  try { snapshot = JSON.parse(bytes.toString("utf8")); }
  catch { throw new Error(`nationwide candidate input is invalid JSON for ${sourceId}`); }
  return { snapshotPath, bytes, snapshot };
}

export function rematerializeIncheonAccessibilityIntoFixture({
  materializedFixture,
  incheonAccessibility,
  incheonTopology,
  incheonTopologySnapshotId,
  sourceInventory,
  evaluatedAt,
}) {
  const preIncheonAccPack = materializedFixture.packs[0];
  preIncheonAccPack.sourceInventory = (preIncheonAccPack.sourceInventory ?? [])
    .filter((s) => s.id !== "incheon-transit-accessibility");
  preIncheonAccPack.facilities = (preIncheonAccPack.facilities ?? [])
    .filter((f) => f.sourceId !== "incheon-transit-accessibility");
  preIncheonAccPack.stationFacilityEvidence = (preIncheonAccPack.stationFacilityEvidence ?? [])
    .filter((e) => e.sourceId !== "incheon-transit-accessibility");
  return materializeIncheonAccessibility({
    baseFixture: materializedFixture,
    accessibilitySnapshot: incheonAccessibility.snapshot,
    accessibilitySnapshotBytes: incheonAccessibility.bytes,
    topologySnapshot: { ...incheonTopology, snapshotId: incheonTopologySnapshotId },
    inventory: sourceInventory,
    topologyMode: "registered-topology-successor",
    now: new Date(evaluatedAt),
  });
}

export async function loadNationwideCandidateInputs({ repositoryRoot, readRepositoryFile }) {
  const read = readRepositoryFile ?? (async (rel) => readFile(path.join(repositoryRoot, rel)));
  const [
    targetsBytes, fanInBytes, snapshotsBytes, basePackBytes, overridesBytes, sourceInventoryBytes,
    transferMetricsBytes, freshnessPolicyBytes,
  ] = await Promise.all([
    read("tools/datapack/nationwide-coverage-targets.json"),
    read("tools/datapack/release/current-five-region-source-fan-in.json"),
    read("tools/datapack/release/source-snapshots.json"),
    read("tools/datapack/release/capital-production-canonical-pack.json"),
    read("tools/datapack/fixtures/admin-review-overrides.json"),
    read("tools/datapack/source-inventory.json"),
    read("tools/datapack/release/current-transfer-topology-metrics.json"),
    read("release/product-gates/datapack-freshness-sla.json"),
  ]);

  const targets = JSON.parse(targetsBytes);
  const fanIn = JSON.parse(fanInBytes);
  const snapshots = JSON.parse(snapshotsBytes);
  const baseFixture = JSON.parse(basePackBytes);
  const pack = baseFixture.packs[0];
  const sourceInventory = JSON.parse(sourceInventoryBytes);
  const freshnessPolicy = JSON.parse(freshnessPolicyBytes);

  const {
    admission: molitAdmission, metadata: molitTransferMeta, gzipBytes: molitTransferGzipBytes, freshUntil: molitTransferFreshUntil,
  } = await resolveMolitTransferSnapshot({
    sourceInventory, sourceSnapshots: snapshots, freshnessPolicy, evaluatedAt: fanIn.evaluatedAt, read,
  });

  const selectedSnapshotIdsForClock = new Set(fanIn.selectedSources.map(({ snapshotId }) => snapshotId));
  assertCandidateClockAfterRawStorage({
    evaluatedAt: fanIn.evaluatedAt,
    stored: snapshots.filter(({ snapshotId, rawReceipt }) => selectedSnapshotIdsForClock.has(snapshotId) && rawReceipt?.storedAt !== undefined)
      .map(({ sourceId, rawReceipt }) => ({ sourceId, storedAt: rawReceipt.storedAt })),
  });

  // 서울 환승 거리·시간은 fan-in head(원장)와 환승 지표 원천 식별이 같아야 한다.
  const seoulTransferHead = fanInHead(fanIn, "seoul-metro-transfer-distance-duration");
  const inputSnapshots = await resolveNationwideCandidateInputSnapshots({
    sourceInventory,
    sourceSnapshots: snapshots,
    fanIn,
    freshnessPolicy,
    readSourceBytes: read,
  });
  const inputJson = (key) => JSON.parse(inputSnapshots[key].bytes);
  const inputSnapshotJson = (key) => ({ ...inputJson(key), snapshotId: inputSnapshots[key].snapshotId });
  const transferMetrics = JSON.parse(transferMetricsBytes);
  if (transferMetrics.sourceIdentity?.sourceId !== seoulTransferHead.sourceId
    || transferMetrics.sourceIdentity?.rawSha256 !== seoulTransferHead.rawSha256) {
    throw new Error("nationwide candidate Seoul transfer metrics do not match the fan-in head");
  }
  const seoulTransferCapturedAt = requiredInstant(transferMetrics.sourceIdentity.capturedAt, "Seoul transfer capturedAt");
  const busanTransfer = await resolveBusanTransferMetrics({ fanIn, sourceInventory, read });
  const daejeonTimetable = inputSnapshots.daejeonTimetable;
  const gwangjuTimetable = inputSnapshots.gwangjuTimetable;
  const incheonAccessibility = await resolveIncheonAccessibilityRematerialization({
    pack, fanIn, sourceInventory, snapshots, read,
  });
  const seoulAccessibility = await resolveSeoulAccessibilitySnapshot({
    repositoryRoot, sourceInventory, sourceSnapshots: snapshots, fanIn, read,
  });

  return {
    read,
    targets,
    fanIn,
    snapshots,
    basePackBytes,
    overridesBytes,
    baseFixture,
    pack,
    sourceInventory,
    freshnessPolicy,
    molitAdmission,
    molitTransferMeta,
    molitTransferFreshUntil,
    molitRows: parseMolitTransferCsvRows(molitTransferGzipBytes),
    seoulTransferHead,
    seoulTransferCapturedAt,
    inputSnapshots,
    incheonTopology: inputJson("incheonTopology"),
    incheonLine1: inputJson("incheonLine1"),
    incheonLine2: inputJson("incheonLine2"),
    incheonAccessibility,
    seoulAccessibility: seoulAccessibility.snapshot,
    busanAccessibility: inputJson("busanAccessibility"),
    daeguAccessibility: inputJson("daeguAccessibility"),
    daejeonAccessibility: inputJson("daejeonAccessibility"),
    gwangjuAccessibility: inputJson("gwangjuAccessibility"),
    transferMetrics,
    busanTransfer,
    kricConvenience: inputJson("kricConvenience"),
    busanTimetable: inputSnapshotJson("busanTimetable"),
    daeguTimetable1: inputSnapshotJson("daeguTimetable1"),
    daeguTimetable2: inputSnapshotJson("daeguTimetable2"),
    daeguTimetable3: inputSnapshotJson("daeguTimetable3"),
    daejeonTimetable,
    daejeonRetainedRecords: JSON.parse(daejeonTimetable.bytes).records,
    // #913: 광주 1호선 시간표는 KRIC 보관본 projection(원장 head 결속)이다. 원천 만료가 지난 cyberstation snapshot은 쓰지 않는다.
    gwangjuTimetable,
    gwangjuRetainedRecords: JSON.parse(gwangjuTimetable.bytes).records,
    capitalTimetable: inputJson("capitalTimetable"),
    korailTimetable: inputJson("korailTimetable"),
    daegyeongTimetable: inputJson("daegyeongTimetable"),
    stationLinesTimetable: inputJson("stationLinesTimetable"),
  };
}

export async function verifyCapitalTopologyEvidence({ fanIn, sourceInventory, read }) {
  // 수도권 topology 네트워크 증거: fan-in head → inventory admission → 재검증 증거(공식 도구의 파일 이름 규칙) → 기준 snapshot.
  const capitalHead = fanInHead(fanIn, "capital-route-topology");
  const capitalAdmissionEvidence = exactInventorySource(sourceInventory, "capital-route-topology").capitalTopologyAdmissionEvidence;
  const capitalCandidatePath = `tools/datapack/sources/${capitalHead.snapshotId}.json`;
  if (capitalAdmissionEvidence?.snapshotId !== capitalHead.snapshotId || capitalAdmissionEvidence.snapshotPath !== capitalCandidatePath) {
    throw new Error("nationwide candidate capital topology admission does not match the fan-in head");
  }
  const capitalCandidateBytes = await read(capitalCandidatePath);
  const capitalCandidate = JSON.parse(capitalCandidateBytes);
  if (sha256(capitalCandidateBytes) !== capitalAdmissionEvidence.snapshotFileSha256
    || capitalCandidate.contentSha256 !== capitalHead.contentSha256) {
    throw new Error("nationwide candidate capital topology snapshot binding mismatch");
  }
  const capitalReverificationPath = capitalTopologyReverificationPathForSnapshotId(capitalHead.snapshotId);
  const capitalReverificationBytes = await read(capitalReverificationPath);
  const capitalReverification = JSON.parse(capitalReverificationBytes);
  if (capitalReverification.candidate?.contentSha256 !== capitalHead.contentSha256
    || capitalReverification.candidate?.capturedAt !== capitalCandidate.capturedAt
    || typeof capitalReverification.baseline?.snapshotId !== "string") {
    throw new Error("nationwide candidate capital topology reverification does not match the fan-in head");
  }
  const capitalBaselinePath = `tools/datapack/sources/${capitalReverification.baseline.snapshotId}.json`;
  const capitalBaselineBytes = await read(capitalBaselinePath);

  return {
    capitalHead,
    capitalCandidatePath,
    capitalCandidateBytes,
    capitalCandidate,
    capitalReverificationPath,
    capitalReverificationBytes,
    capitalReverification,
    capitalBaselinePath,
    capitalBaselineBytes,
  };
}

export async function verifyOfficialOdFareEvidence({ finalPack, read }) {
  // 공식 OD 운임 증거: 팩에 실린 quote의 원천 admission(승인 묶음)에서 build-datapack이 검증하는 전체 형태로 만든다.
  const odFareAdmissionBytes = await read("tools/datapack/official-od-fare-admission.json");
  const odFareQuoteSourceIds = [...new Set((finalPack.officialOdFareQuotes ?? []).map(({ sourceId }) => sourceId))];
  if (odFareQuoteSourceIds.length !== 1) throw new Error("nationwide candidate official OD fare quotes must come from one source");
  const [odFareSourceId] = odFareQuoteSourceIds;
  const odFareAdmission = officialOdFareAdmissionsBySource(JSON.parse(odFareAdmissionBytes)).get(odFareSourceId);
  const odFareQuotes = finalPack.officialOdFareQuotes.filter(({ sourceId }) => sourceId === odFareSourceId);
  if (odFareAdmission?.decision !== "APPROVED" || odFareQuotes.length !== odFareAdmission.quoteCount
    || officialOdFareQuoteSetHash(odFareQuotes) !== odFareAdmission.quoteSetHash
    || odFareQuotes.some(({ snapshotId }) => snapshotId !== odFareAdmission.snapshotId)) {
    throw new Error("nationwide candidate official OD fare quotes do not match the approved admission");
  }
  return {
    odFareSourceId,
    odFareAdmission,
    odFareAdmissionBytes,
    odFareQuotes,
  };
}
