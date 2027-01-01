import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ITX_MAJOR_STOP_GUARD_CHECK_ID,
  ITX_MAJOR_STOP_GUARD_POLICY_VERSION,
  evaluateItxPromotionGate,
  itxPromotionGateReceiptBytes,
  parseItxPromotionGatePolicy,
} from "../itx-promotion-gate.mjs";
import {
  ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH,
  loadItxFreshnessGracePolicy,
  parseItxFreshnessGracePolicy,
  resolveEffectiveItxFreshUntil,
} from "./itx-freshness-grace.mjs";
import { decideItxCurrentPromotion } from "../../ci/decide-itx-current-promotion.mjs";
import { verifyOwnerApproval } from "../collect-korail-itx-cheongchun-timetable.mjs";
import {
  createProviderResponseRecorder,
  providerResponseCaptureBytes,
} from "../provider-response-capture.mjs";
import { createGatedPromotionRoot } from "../test-fixtures/itx-gated-promotion-root.mjs";
import { resolvePromotionBasisAndReceipt } from "./korail-itx-promotion.mjs";
import {
  ITX_PROMOTION_MODE_GATE_PASSED,
  ITX_PROMOTION_MODE_OWNER_APPROVED,
  ITX_SNAPSHOT_LEDGER_RELATIVE_PATH,
  appendItxPromotionLedgerRow,
  buildItxPromotionLedgerRow,
  hasCurrentItxPromotionIdentity,
  isCurrentItxPromotionMode,
  itxPromotionReceiptPath,
  parseItxOwnerApprovalUrl,
  verifyItxGatePromotion,
} from "./itx-promotion-authority.mjs";
import { sha256 } from "../../lib/hash.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");
const POLICY = parseItxPromotionGatePolicy(JSON.parse(await readFile(path.join(repositoryRoot, "tools/datapack/itx-promotion-gate-policy.json"), "utf8")));
const ARTIFACT_ID = "itx-cheongchun-source-timetable-20261010000000000";
const PREVIOUS_ID = "itx-cheongchun-source-timetable-20261003000000000";

function ownerReference(overrides = {}) {
  const sha = "a".repeat(64);
  return {
    artifactId: ARTIFACT_ID,
    sha256: sha,
    promotion: {
      mode: ITX_PROMOTION_MODE_OWNER_APPROVED,
      previousArtifactSha256: "b".repeat(64),
      previousArtifactPath: `tools/datapack/sources/${PREVIOUS_ID}.json`,
      approvalUrl: "https://github.com/AquilaXk/easysubway-data/issues/636#issuecomment-5981684543",
      approvedArtifactSha256: sha,
    },
    ...overrides,
  };
}

function gateReference(overrides = {}) {
  const sha = "a".repeat(64);
  return {
    artifactId: ARTIFACT_ID,
    sha256: sha,
    promotion: {
      mode: ITX_PROMOTION_MODE_GATE_PASSED,
      previousArtifactSha256: "b".repeat(64),
      previousArtifactPath: `tools/datapack/sources/${PREVIOUS_ID}.json`,
      gate: { policyId: "itx-promotion-gate-v1", receiptPath: itxPromotionReceiptPath(ARTIFACT_ID), receiptSha256: "c".repeat(64) },
      gatedArtifactSha256: sha,
      baselineArtifactPath: `tools/datapack/sources/${PREVIOUS_ID}.json`,
      baselineArtifactSha256: "b".repeat(64),
    },
    ...overrides,
  };
}

test("승격 모드는 승인·게이트 두 가지만 현재 승격으로 인정한다", () => {
  assert.equal(isCurrentItxPromotionMode(ITX_PROMOTION_MODE_OWNER_APPROVED), true);
  assert.equal(isCurrentItxPromotionMode(ITX_PROMOTION_MODE_GATE_PASSED), true);
  for (const mode of ["UNCHANGED_AUTO", "CURRENT_CANDIDATE_AUTO", undefined, null, ""]) assert.equal(isCurrentItxPromotionMode(mode), false);
});

test("승인 모드 승격은 모노레포 이슈 코멘트와 과거 #96·#636 코멘트 URL 및 승인 sha가 있어야 하고 게이트 키를 섞지 못한다", () => {
  assert.equal(hasCurrentItxPromotionIdentity(ownerReference()), true);
  assert.deepEqual(
    parseItxOwnerApprovalUrl("https://github.com/AquilaXk/easysubway-data/issues/96#issuecomment-42"),
    { repository: "AquilaXk/easysubway-data", issueNumber: "96", commentId: "42" },
  );
  assert.deepEqual(
    parseItxOwnerApprovalUrl("https://github.com/AquilaXk/easysubway-data/issues/636#issuecomment-5981684543"),
    { repository: "AquilaXk/easysubway-data", issueNumber: "636", commentId: "5981684543" },
  );
  assert.deepEqual(
    parseItxOwnerApprovalUrl("https://github.com/AquilaXk/easysubway/issues/42#issuecomment-999"),
    { repository: "AquilaXk/easysubway", issueNumber: "42", commentId: "999" },
  );
  const monorepoRef = ownerReference();
  monorepoRef.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-999";
  assert.equal(hasCurrentItxPromotionIdentity(monorepoRef), true);
  const cases = {
    "foreign issue on legacy data repo": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway-data/issues/1#issuecomment-1"; },
    "pull request on monorepo": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway/pull/42#issuecomment-1"; },
    "zero issue number on monorepo": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway/issues/0#issuecomment-1"; },
    "zero comment id on monorepo": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-0"; },
    "foreign repository": (reference) => { reference.promotion.approvalUrl = "https://github.com/other/easysubway-data/issues/636#issuecomment-1"; },
    "foreign monorepo owner": (reference) => { reference.promotion.approvalUrl = "https://github.com/other/easysubway/issues/42#issuecomment-1"; },
    "other component repo": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway-backend/issues/42#issuecomment-1"; },
    "approved sha": (reference) => { reference.promotion.approvedArtifactSha256 = "d".repeat(64); },
    "gate key mixed in": (reference) => { reference.promotion.gate = gateReference().promotion.gate; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const reference = ownerReference();
    mutate(reference);
    assert.equal(hasCurrentItxPromotionIdentity(reference), false, name);
  }
});

test("게이트 모드 승격은 정확한 키·영수증 경로·정책 id·후보 sha를 요구하고 승인 키를 섞지 못한다", () => {
  assert.equal(hasCurrentItxPromotionIdentity(gateReference()), true);
  const cases = {
    "approval url": (reference) => { reference.promotion.approvalUrl = "https://github.com/AquilaXk/easysubway-data/issues/636#issuecomment-1"; },
    "approved sha": (reference) => { reference.promotion.approvedArtifactSha256 = reference.sha256; },
    "policy id": (reference) => { reference.promotion.gate.policyId = "itx-promotion-gate-v2"; },
    "receipt path": (reference) => { reference.promotion.gate.receiptPath = "tools/datapack/sources/other-promotion-gate.json"; },
    "receipt sha": (reference) => { reference.promotion.gate.receiptSha256 = "xyz"; },
    "gated sha": (reference) => { reference.promotion.gatedArtifactSha256 = "d".repeat(64); },
    "missing previous": (reference) => { reference.promotion.previousArtifactSha256 = null; },
    "extra gate key": (reference) => { reference.promotion.gate.extra = true; },
    "missing baseline": (reference) => { delete reference.promotion.baselineArtifactSha256; },
    "baseline sha": (reference) => { reference.promotion.baselineArtifactSha256 = "short"; },
    "baseline path": (reference) => { reference.promotion.baselineArtifactPath = "tools/datapack/other.json"; },
    "extra promotion key": (reference) => { reference.promotion.extra = true; },
  };
  for (const [name, mutate] of Object.entries(cases)) {
    const reference = gateReference();
    mutate(reference);
    assert.equal(hasCurrentItxPromotionIdentity(reference), false, name);
  }
});

// ---------------------------------------------------------------------------
// 커밋된 증거 재검증
// ---------------------------------------------------------------------------
function daySets(dayCd, { shiftSeconds = 0 } = {}) {
  const stations = ["station-a", "station-b", "station-c"];
  const trains = Array.from({ length: 40 }, (_, index) => String(2001 + index));
  return {
    stationSet: stations,
    odSet: stations.flatMap((from) => stations.filter((to) => to !== from).map((to) => [dayCd, from, to])),
    trainSet: trains,
    stopSequenceSet: trains.map((train) => [dayCd, train, "up", stations]),
    timetableTupleSet: trains.flatMap((train, index) => stations.map((station, stop) => [
      dayCd, train, station, 20_000 + index * 600 + stop * 300 + (index === 5 && stop === 1 ? shiftSeconds : 0), 20_060 + index * 600 + stop * 300 + (index === 5 && stop === 1 ? shiftSeconds : 0),
    ])),
  };
}

function snapshot(artifactId, { shiftSeconds = 0 } = {}) {
  return {
    artifactKind: "itx-cheongchun-source-timetable",
    artifactId,
    observedAt: "2026-10-04T15:15:19.524Z",
    freshUntil: "2026-10-12T00:00:00+09:00",
    selectedServiceDates: { "8": "20261006", "7": "20261010", "9": "20261011" },
    validationStatus: "SUPPORTED",
    normalizedSnapshotSets: ["8", "7", "9"].map((dayCd) => ({ dayCd, sets: daySets(dayCd, { shiftSeconds }) })),
    stationRosters: ["8", "7", "9"].map((dayCd) => ({
      dayCd,
      stations: ["station-a", "station-b", "station-c"].map((id) => ({ canonicalStationId: id, providerStationId: `P-${id}` })),
    })),
    sourceLineage: ["8", "7", "9"].map((dayCd) => ({ dayCd, rosterEvidenceHash: sha256(`r${dayCd}`), timetableEvidenceHash: sha256(`t${dayCd}`) })),
    completenessEvidenceSha256: sha256("completeness"),
  };
}

async function committedPromotion({ shiftSeconds = 0, baselineShiftSeconds = null, gatePolicy = POLICY } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-promotion-authority-"));
  const sourceDir = path.join(dir, "tools/datapack/sources");
  await mkdir(sourceDir, { recursive: true });
  const previous = snapshot(PREVIOUS_ID);
  const candidate = snapshot(ARTIFACT_ID, { shiftSeconds });
  const previousBytes = Buffer.from(`${JSON.stringify(previous, null, 2)}\n`);
  // 기준선(마지막 owner 승인 원천)이 직전 원천과 다르면 별도 파일이다.
  const BASELINE_ID = "itx-cheongchun-source-timetable-20260920000000000";
  const baseline = baselineShiftSeconds === null ? previous : snapshot(BASELINE_ID, { shiftSeconds: baselineShiftSeconds });
  const baselineBytes = baselineShiftSeconds === null ? previousBytes : Buffer.from(`${JSON.stringify(baseline, null, 2)}\n`);
  const completeness = {
    validationMode: "ADMISSION",
    validationStatus: "SUPPORTED",
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
    sourceTimetableArtifact: { artifactId: ARTIFACT_ID },
    serviceDays: candidate.sourceLineage.map(({ dayCd, rosterEvidenceHash, timetableEvidenceHash }) => ({
      dayCd, status: "SUPPORTED", expectedOdCount: 6, completedOdCount: 6, failedOdCount: 0,
      roster: { evidenceHash: rosterEvidenceHash }, timetable: { evidenceHash: timetableEvidenceHash },
    })),
  };
  const completenessBytes = Buffer.from(`${JSON.stringify(completeness, null, 2)}\n`);
  candidate.completenessEvidenceSha256 = sha256(completenessBytes);
  const candidateBytes = Buffer.from(`${JSON.stringify(candidate, null, 2)}\n`);
  const capture = {
    artifactKind: "provider-response-capture",
    observedAt: candidate.observedAt,
    selectedServiceDates: candidate.selectedServiceDates,
    contentSha256: sha256("capture-content"),
    records: [{ index: 0, outcome: { kind: "RESPONSE", response: { status: 200 } } }],
  };
  const replay = { ...completeness, validationMode: "REPLAY", evidenceHash: sha256("replay") };
  const receipt = evaluateItxPromotionGate({
    policy: gatePolicy,
    candidate,
    candidateSha256: sha256(candidateBytes),
    completeness,
    completenessSha256: sha256(completenessBytes),
    previous,
    previousSha256: sha256(previousBytes),
    baseline,
    baselineSha256: sha256(baselineBytes),
    capture,
    captureSha256: sha256("capture-bytes"),
    replay,
  });
  const receiptBytes = itxPromotionGateReceiptBytes(receipt);
  await writeFile(path.join(sourceDir, `${PREVIOUS_ID}.json`), previousBytes);
  if (baselineShiftSeconds !== null) await writeFile(path.join(sourceDir, `${BASELINE_ID}.json`), baselineBytes);
  await writeFile(path.join(sourceDir, `${ARTIFACT_ID}.json`), candidateBytes);
  await writeFile(path.join(dir, itxPromotionReceiptPath(ARTIFACT_ID)), receiptBytes);
  await writeFile(path.join(sourceDir, `${ARTIFACT_ID}-completeness-evidence.json`), completenessBytes);
  await mkdir(path.join(dir, "tools/datapack"), { recursive: true });
  await writeFile(path.join(dir, "tools/datapack/itx-promotion-gate-policy.json"), JSON.stringify(POLICY, null, 2));
  await mkdir(path.join(dir, "tools/datapack/release"), { recursive: true });
  const rawCaptureSha256 = receipt.source.rawCaptureSha256;
  const candidateSha256 = sha256(candidateBytes);
  const rowCount = candidate.normalizedSnapshotSets.reduce((sum, day) => sum + day.sets.timetableTupleSet.length, 0);
  const coverageCount = candidate.normalizedSnapshotSets.reduce((sum, day) => sum + day.sets.stationSet.length + day.sets.odSet.length, 0);
  const ledgerRow = {
    sourceId: "itx-cheongchun-source-timetable",
    snapshotId: ARTIFACT_ID,
    previousSnapshotId: null,
    retrievedAt: candidate.observedAt,
    sourceUpdatedAt: candidate.observedAt,
    freshnessExpiresAt: new Date(Date.parse(candidate.freshUntil)).toISOString(),
    fetchStatus: "SUCCESS",
    httpStatus: 200,
    rawObjectUri: `oci://easysubway-source-raw/source-raw/itx-cheongchun-source-timetable/${candidate.observedAt.slice(0, 10).replaceAll("-", "")}/${rawCaptureSha256}.json`,
    rawSha256: rawCaptureSha256,
    rawObjectSha256: rawCaptureSha256,
    contentSha256: candidateSha256,
    rowCount,
    coverageCount,
    schemaFingerprint: sha256("itx-cheongchun-source-timetable-snapshot:v1"),
    schemaStatus: "PASS",
    licenseStatus: "PASS",
    redistributionAllowed: true,
    credentialRedacted: true,
    redactedRequestFingerprint: receipt.source.captureContentSha256,
    diffSummary: null,
    rawReceipt: {
      receiptVersion: 1,
      sourceId: "itx-cheongchun-source-timetable",
      snapshotId: ARTIFACT_ID,
      capturedAt: candidate.observedAt,
      storedAt: candidate.observedAt,
      rawObjectUri: `oci://easysubway-source-raw/source-raw/itx-cheongchun-source-timetable/${candidate.observedAt.slice(0, 10).replaceAll("-", "")}/${rawCaptureSha256}.json`,
      rawObjectSha256: rawCaptureSha256,
      snapshotRawSha256: rawCaptureSha256,
      snapshotFileSha256: candidateSha256,
      byteSize: 256,
      contentType: "application/json",
      storageMode: "OBJECT_STORAGE_PREAUTH",
      immutableWriteVerified: true,
      redactedRequestUrl: "https://apis.data.go.kr/B551457/run/v2/travelerTrainRunPlan2",
    },
    snapshotStatus: "LOCKED",
  };
  await writeFile(path.join(dir, "tools/datapack/release/source-snapshots.json"), `${JSON.stringify([ledgerRow], null, 2)}\n`);
  const reference = gateReference({
    completenessEvidencePath: `tools/datapack/sources/${ARTIFACT_ID}-completeness-evidence.json`,
    completenessEvidenceSha256: sha256(completenessBytes),
    sha256: candidateSha256,
    artifactPath: `tools/datapack/sources/${ARTIFACT_ID}.json`,
    freshUntil: candidate.freshUntil,
  });
  reference.promotion.previousArtifactSha256 = sha256(previousBytes);
  reference.promotion.gatedArtifactSha256 = reference.sha256;
  reference.promotion.gate.receiptSha256 = sha256(receiptBytes);
  reference.promotion.baselineArtifactSha256 = sha256(baselineBytes);
  reference.promotion.baselineArtifactPath = `tools/datapack/sources/${baselineShiftSeconds === null ? PREVIOUS_ID : BASELINE_ID}.json`;
  return { dir, reference, receipt, sourceDir, candidate, previous, ledgerRow };
}

test("커밋된 게이트 영수증은 두 원천 파일에서 지표를 다시 계산해 PASS를 확인한다", async () => {
  const fixture = await committedPromotion();
  try {
    const receipt = await verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir });
    assert.equal(receipt.status, "PASS");
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("영수증·후보·직전 원천 중 하나라도 어긋나면 재검증이 실패한다", async () => {
  const cases = {
    "receipt bytes": async ({ dir }) => writeFile(path.join(dir, itxPromotionReceiptPath(ARTIFACT_ID)), "{}\n"),
    "candidate bytes": async ({ dir }) => writeFile(path.join(dir, `tools/datapack/sources/${ARTIFACT_ID}.json`), "{}\n"),
    "previous bytes": async ({ dir }) => writeFile(path.join(dir, `tools/datapack/sources/${PREVIOUS_ID}.json`), "{}\n"),
  };
  for (const [name, tamper] of Object.entries(cases)) {
    const fixture = await committedPromotion();
    try {
      await tamper(fixture);
      assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_/u, name);
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }
});

test("영수증이 PASS여도 영수증에 적힌 지표가 원천 파일에서 다시 계산한 값과 다르면 실패한다", async () => {
  const fixture = await committedPromotion();
  try {
    const receipt = JSON.parse(await readFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), "utf8"));
    receipt.checks.find(({ id, dayCd }) => id === "TRIP_COUNT" && dayCd === "8").observed.delta = 1;
    const forged = itxPromotionGateReceiptBytes(receipt);
    await writeFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), forged);
    fixture.reference.promotion.gate.receiptSha256 = sha256(forged);
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("원천이 한도를 넘게 달라졌다면 다시 계산한 지표가 차단이라 PASS 영수증도 거부된다", async () => {
  // 후보 파일을 영수증 발급 뒤에 한도 밖으로 바꾸고 sha를 다시 맞춘 위조: 지표 재계산이 막는다.
  const fixture = await committedPromotion();
  try {
    const forgedCandidate = snapshot(ARTIFACT_ID, { shiftSeconds: 100 });
    for (const day of forgedCandidate.normalizedSnapshotSets) {
      day.sets.timetableTupleSet = day.sets.timetableTupleSet.map((tuple, index) => (index % 3 === 1 ? [tuple[0], tuple[1], tuple[2], tuple[3] + 900, tuple[4] + 900] : tuple));
    }
    const bytes = Buffer.from(`${JSON.stringify(forgedCandidate, null, 2)}\n`);
    await writeFile(path.join(fixture.sourceDir, `${ARTIFACT_ID}.json`), bytes);
    fixture.reference.sha256 = sha256(bytes);
    fixture.reference.promotion.gatedArtifactSha256 = fixture.reference.sha256;
    const receipt = JSON.parse(await readFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), "utf8"));
    receipt.candidate.sha256 = fixture.reference.sha256;
    const rebound = itxPromotionGateReceiptBytes(receipt);
    await writeFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), rebound);
    fixture.reference.promotion.gate.receiptSha256 = sha256(rebound);
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("영수증의 판정이 PASS가 아니거나 후보·직전 결속이 다르면 지표가 맞아도 거부한다", async () => {
  for (const [name, mutate] of Object.entries({
    "status BLOCK": (receipt) => { receipt.status = "BLOCK"; },
    "blocked ids": (receipt) => { receipt.blockedCheckIds = ["TRIP_COUNT:8"]; },
    "other candidate": (receipt) => { receipt.candidate.artifactId = PREVIOUS_ID; },
    "other previous": (receipt) => { receipt.previous.sha256 = "d".repeat(64); },
    "other freshUntil": (receipt) => { receipt.candidate.freshUntil = "2026-10-19T00:00:00+09:00"; },
    "other policy": (receipt) => { receipt.policyId = "itx-promotion-gate-v2"; },
  })) {
    const fixture = await committedPromotion();
    try {
      const receipt = JSON.parse(await readFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), "utf8"));
      mutate(receipt);
      const forged = itxPromotionGateReceiptBytes(receipt);
      await writeFile(path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID)), forged);
      fixture.reference.promotion.gate.receiptSha256 = sha256(forged);
      assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_IDENTITY_INVALID/u, name);
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }
});

test("기준선이 직전 원천과 다르면 기준선 대비 지표도 다시 계산해 영수증과 대조한다 (F2)", async () => {
  // 기준선과 같은 내용의 후보: 직전도 기준선과 같아 모든 BASELINE_* check가 통과한다.
  const fixture = await committedPromotion({ baselineShiftSeconds: 0 });
  try {
    assert.ok(fixture.receipt.checks.some(({ id }) => id === "BASELINE_TRIP_COUNT"));
    assert.equal((await verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir })).status, "PASS");
    // 기준선 파일이 바뀌면(sha가 다르면) 거부한다.
    await writeFile(path.join(fixture.dir, fixture.reference.promotion.baselineArtifactPath), "{}\n");
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_SOURCE_SHA256_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

async function rebindReceipt(fixture, mutate) {
  const file = path.join(fixture.dir, itxPromotionReceiptPath(ARTIFACT_ID));
  const receipt = JSON.parse(await readFile(file, "utf8"));
  mutate(receipt);
  const bytes = itxPromotionGateReceiptBytes(receipt);
  await writeFile(file, bytes);
  fixture.reference.promotion.gate.receiptSha256 = sha256(bytes);
}

// F1: 영수증이 스스로 적은 정책으로 판정받으면 한도를 넓힌 영수증이 통과한다. 커밋된 정책과 같아야 한다.
test("한도를 넓힌 정책으로 계산한 PASS 영수증은 contract의 receiptSha를 함께 고쳐도 커밋된 정책과 달라 거부한다 (F1)", async () => {
  const widened = parseItxPromotionGatePolicy({
    ...structuredClone(POLICY),
    limits: Object.fromEntries(Object.entries(POLICY.limits).map(([key, value]) => [key, key.endsWith("Permille") ? 1000 : key.endsWith("Seconds") ? 86_400 : value])),
  });
  // 직전 원천과 시각이 어긋난 후보(100초). 실제 한도에서는 차단되지만 넓힌 정책에서는 PASS 영수증이 나온다.
  const fixture = await committedPromotion({ shiftSeconds: 100, gatePolicy: widened });
  try {
    assert.equal(fixture.receipt.status, "PASS");
    assert.deepEqual(fixture.receipt.policy.limits.tripCountDeltaPermille, 1000);
    // 영수증·contract가 서로 일관돼도(receiptSha 재결속) 정책이 다르면 거부한다.
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_POLICY_MISMATCH/u);
    // 영수증의 정책을 커밋된 정책으로 되돌려도 지표가 한도를 넘으므로 거부한다.
    await rebindReceipt(fixture, (receipt) => { receipt.policy = structuredClone(POLICY); });
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("커밋된 정책 파일이 영수증의 정책과 달라지면(어느 쪽이 바뀌었든) 재검증이 실패한다 (F1)", async () => {
  const fixture = await committedPromotion();
  try {
    const tightened = structuredClone(POLICY);
    tightened.limits.lastDepartureShiftSeconds = 120;
    await writeFile(path.join(fixture.dir, "tools/datapack/itx-promotion-gate-policy.json"), JSON.stringify(tightened, null, 2));
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_POLICY_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("커밋된 완전성 증거가 실패를 담고 있으면 contract의 sha를 맞춰도 영수증과 대조해 거부한다 (F1)", async () => {
  const fixture = await committedPromotion();
  try {
    const file = path.join(fixture.dir, fixture.reference.completenessEvidencePath);
    const completeness = JSON.parse(await readFile(file, "utf8"));
    completeness.serviceDays[1].failedOdCount = 2;
    const bytes = Buffer.from(`${JSON.stringify(completeness, null, 2)}\n`);
    await writeFile(file, bytes);
    fixture.reference.completenessEvidenceSha256 = sha256(bytes);
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u);
    // 완전성 증거 sha가 contract와 다르면 그 전에 거부한다.
    fixture.reference.completenessEvidenceSha256 = "f".repeat(64);
    assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_SOURCE_SHA256_MISMATCH/u);
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

test("raw capture에 의존하는 check는 영수증에 PASS로 한 번씩 있어야 하고 raw sha 형식이 맞아야 한다 (F1)", async () => {
  for (const [name, mutate] of Object.entries({
    "source binding blocked": (receipt) => { receipt.checks.find(({ id }) => id === "SOURCE_BINDING").status = "BLOCK"; },
    "fetch errors missing": (receipt) => { receipt.checks = receipt.checks.filter(({ id }) => id !== "FETCH_ERRORS"); },
    "source binding duplicated": (receipt) => { receipt.checks.push(structuredClone(receipt.checks.find(({ id }) => id === "SOURCE_BINDING"))); },
    "raw sha malformed": (receipt) => { receipt.source.rawCaptureSha256 = "short"; },
    "replay hash missing": (receipt) => { receipt.source.replayEvidenceHash = null; },
  })) {
    const fixture = await committedPromotion();
    try {
      await rebindReceipt(fixture, mutate);
      assert.throws(() => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }), /ITX_PROMOTION_RECEIPT_RAW_CHECK_INVALID/u, name);
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }
});

test("게이트 승격 영수증의 raw capture는 원장(source-snapshots.json) 항목과 결속되어야 하며 누락·해시 불일치 시 거부한다 (#981)", async () => {
  const missing = await committedPromotion();
  try {
    await writeFile(path.join(missing.dir, "tools/datapack/release/source-snapshots.json"), "[]\n");
    assert.throws(
      () => verifyItxGatePromotion({ reference: missing.reference, repositoryRoot: missing.dir }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISSING/u,
    );
  } finally {
    await rm(missing.dir, { recursive: true, force: true });
  }

  for (const [name, mutate] of Object.entries({
    "rawSha256 mismatch": (row) => { row.rawSha256 = "0".repeat(64); },
    "rawObjectSha256 mismatch": (row) => { row.rawObjectSha256 = "0".repeat(64); },
    "contentSha256 mismatch": (row) => { row.contentSha256 = "0".repeat(64); },
    "rawObjectUri mismatch": (row) => { row.rawObjectUri = `oci://easysubway-source-raw/source-raw/itx-cheongchun-source-timetable/20261004/${"0".repeat(64)}.json`; },
    "rawReceipt snapshotRawSha256 mismatch": (row) => { row.rawReceipt.snapshotRawSha256 = "0".repeat(64); },
    "rawReceipt snapshotFileSha256 mismatch": (row) => { row.rawReceipt.snapshotFileSha256 = "0".repeat(64); },
    "snapshotStatus not LOCKED": (row) => { row.snapshotStatus = "QUARANTINED"; },
  })) {
    const fixture = await committedPromotion();
    try {
      const tampered = structuredClone(fixture.ledgerRow);
      mutate(tampered);
      await writeFile(path.join(fixture.dir, "tools/datapack/release/source-snapshots.json"), `${JSON.stringify([tampered], null, 2)}\n`);
      assert.throws(
        () => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }),
        /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
        name,
      );
    } finally {
      await rm(fixture.dir, { recursive: true, force: true });
    }
  }
});

test("승인 모드 승격에는 게이트 재검증을 적용하지 않는다", async () => {
  assert.throws(() => verifyItxGatePromotion({ reference: ownerReference(), repositoryRoot }), /ITX_PROMOTION_GATE_IDENTITY_INVALID/u);
});

test("verifyOwnerApproval은 모노레포 저장소와 과거 easysubway-data #96/#636 코멘트를 각 저장소 API로 검증하고 위조·불일치를 거부한다", async () => {
  const expectedBody = "/approve-itx-current artifactId=itx-test sha256=aaaa policy=itx-snapshot-anomaly-v1";
  const observedAt = "2026-12-06T01:00:00.000Z";
  for (const [approvalUrl, expectedApiUrl] of [
    ["https://github.com/AquilaXk/easysubway/issues/42#issuecomment-98765", "https://api.github.com/repos/AquilaXk/easysubway/issues/comments/98765"],
    ["https://github.com/AquilaXk/easysubway-data/issues/96#issuecomment-12345", "https://api.github.com/repos/AquilaXk/easysubway-data/issues/comments/12345"],
    ["https://github.com/AquilaXk/easysubway-data/issues/636#issuecomment-54321", "https://api.github.com/repos/AquilaXk/easysubway-data/issues/comments/54321"],
  ]) {
    const requested = [];
    await verifyOwnerApproval({
      approvalUrl,
      expectedBody,
      observedAt,
      githubToken: "synthetic-token",
      fetchImpl: async (url, options) => {
        requested.push({ url: String(url), options });
        return new Response(JSON.stringify({
          author_association: "OWNER",
          user: { login: "AquilaXk" },
          html_url: approvalUrl,
          body: expectedBody,
          created_at: "2026-12-06T01:05:00.000Z",
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    assert.equal(requested.length, 1);
    assert.equal(requested[0].url, expectedApiUrl);
    assert.equal(requested[0].options.redirect, "error");
    assert.equal(requested[0].options.headers.authorization, "Bearer synthetic-token");
  }

  for (const badUrl of [
    "https://github.com/AquilaXk/easysubway/pull/42#issuecomment-1",
    "https://github.com/AquilaXk/easysubway/issues/0#issuecomment-1",
    "https://github.com/AquilaXk/easysubway/issues/042#issuecomment-1",
    "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-0",
    "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-01",
    "https://github.com/AquilaXk/easysubway-data/issues/95#issuecomment-1",
    "https://github.com/AquilaXk/easysubway-data/issues/096#issuecomment-1",
    "https://github.com/AquilaXk/easysubway-data/issues/96#issuecomment-01",
    "https://github.com/other/easysubway/issues/42#issuecomment-1",
    "https://github.com/other/easysubway-data/issues/636#issuecomment-1",
    "",
    null,
  ]) {
    let called = false;
    await assert.rejects(verifyOwnerApproval({
      approvalUrl: badUrl,
      expectedBody,
      observedAt,
      fetchImpl: async () => {
        called = true;
        throw new Error("should not be called");
      },
    }), /SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID/u);
    assert.equal(called, false, String(badUrl));
  }

  const validUrl = "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-98765";
  const baseRecord = {
    author_association: "OWNER",
    user: { login: "AquilaXk" },
    html_url: validUrl,
    body: expectedBody,
    created_at: "2026-12-06T01:05:00.000Z",
  };
  for (const badRecord of [
    null,
    [],
    "not-an-object",
    42,
    true,
    { ...baseRecord, author_association: "CONTRIBUTOR" },
    { ...baseRecord, user: { login: "someone-else" } },
    { ...baseRecord, html_url: "https://github.com/AquilaXk/easysubway/issues/42#issuecomment-99999" },
    { ...baseRecord, body: "forged" },
    { ...baseRecord, created_at: observedAt },
    { ...baseRecord, created_at: null },
  ]) {
    await assert.rejects(verifyOwnerApproval({
      approvalUrl: validUrl,
      expectedBody,
      observedAt,
      fetchImpl: async () => new Response(JSON.stringify(badRecord), { status: 200 }),
    }), /SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID/u);
  }

  for (const badResponse of [
    () => new Response("not found", { status: 404 }),
    () => new Response("server error", { status: 500 }),
    () => new Response("{not-json", { status: 200 }),
  ]) {
    await assert.rejects(verifyOwnerApproval({
      approvalUrl: validUrl,
      expectedBody,
      observedAt,
      fetchImpl: async () => badResponse(),
    }), /SNAPSHOT_BOOTSTRAP_APPROVAL_INVALID/u);
  }
});

test("저장소의 현재 승격 근거는 구조가 맞고, 게이트 승격이면 커밋된 영수증이 재검증된다", async () => {
  const contract = JSON.parse(await readFile(path.join(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"), "utf8"));
  const reference = contract.sourceTimetableArtifact;
  assert.equal(hasCurrentItxPromotionIdentity(reference), true);
  if (reference.promotion.mode === ITX_PROMOTION_MODE_GATE_PASSED) {
    const receipt = await verifyItxGatePromotion({ reference, repositoryRoot });
    assert.equal(receipt.status, "PASS");
  }
});

test("resolvePromotionBasisAndReceipt는 게이트 통과 시 스냅샷 원장 경로와 영수증 바이트를 함께 생성한다", async () => {
  const fixture = await createGatedPromotionRoot();
  try {
    await rm(path.join(fixture.root, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH), { force: true });
    const sourceBytes = await readFile(path.join(fixture.root, fixture.reference.artifactPath));
    const completenessBytes = await readFile(path.join(fixture.root, fixture.reference.completenessEvidencePath));
    const source = JSON.parse(sourceBytes);
    const completeness = JSON.parse(completenessBytes);

    const recorder = createProviderResponseRecorder({
      observedAt: source.observedAt,
      selectedServiceDates: source.selectedServiceDates,
      fetchImpl: async () => new Response("ok", { status: 200 }),
    });
    await recorder.fetchImpl("https://apis.data.go.kr/1613000/TrainInfoService/getStrtpntAlocFndTrainInfo");
    const capturePath = path.join(fixture.root, "capture.json");
    const replayPath = path.join(fixture.root, "replay.json");
    await writeFile(capturePath, providerResponseCaptureBytes(recorder.captureArtifact()));
    await writeFile(replayPath, JSON.stringify({ ...completeness, validationMode: "REPLAY", evidenceHash: sha256("replay") }));

    const result = await resolvePromotionBasisAndReceipt({
      gate: { capturePath, replayEvidencePath: replayPath },
      approvedSha256: undefined,
      approvalUrl: undefined,
      contract: fixture.contract,
      candidate: source,
      candidateSha256: fixture.reference.sha256,
      completeness,
      completenessBytes,
      previousSource: source,
      previous: fixture.reference,
      now: new Date(source.observedAt),
      fetchImpl: fetch,
      githubToken: undefined,
      repositoryRoot: fixture.root,
    });

    assert.equal(result.ledgerPath, path.join(fixture.root, ...ITX_SNAPSHOT_LEDGER_RELATIVE_PATH.split("/")));
    assert.ok(Buffer.isBuffer(result.gateReceiptBytes) && result.gateReceiptBytes.length > 0);
    assert.ok(Buffer.isBuffer(result.ledgerBytes) && result.ledgerBytes.length > 0);
    const ledger = JSON.parse(result.ledgerBytes.toString("utf8"));
    assert.ok(Array.isArray(ledger) && ledger.length >= 1);
    assert.equal(result.promotionBasis.gatedArtifactSha256, fixture.reference.sha256);
    assert.equal(result.promotionBasis.gate.receiptPath, itxPromotionReceiptPath(source.artifactId));
    assert.equal(result.promotionBasis.gate.receiptSha256, sha256(result.gateReceiptBytes));
  } finally {
    await fixture.cleanup();
  }
});

async function setupOwnerApprovedBridgeScenario({ ownerHopCount = 1 } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-owner-bridge-"));
  const sourceDir = path.join(dir, "tools/datapack/sources");
  await mkdir(sourceDir, { recursive: true });
  await mkdir(path.join(dir, "tools/datapack/release"), { recursive: true });
  await writeFile(path.join(dir, "tools/datapack/itx-promotion-gate-policy.json"), JSON.stringify(POLICY, null, 2));

  const writeSnapshot = async (artifactId, observedAt, freshUntil, previousSha256 = null) => {
    const snap = {
      ...snapshot(artifactId),
      observedAt,
      freshUntil,
      snapshotDiff: {
        policyVersion: "itx-snapshot-anomaly-v1",
        threshold: "ZERO_TOLERANCE",
        status: previousSha256 === null ? "SUPPORTED" : "CHANGE_REVIEW_REQUIRED",
        previousArtifactSha256: previousSha256,
        serviceDays: [],
      },
    };
    const completeness = {
      validationMode: "ADMISSION",
      validationStatus: "SUPPORTED",
      observedAt,
      selectedServiceDates: snap.selectedServiceDates,
      sourceTimetableArtifact: { artifactId },
      serviceDays: snap.sourceLineage.map(({ dayCd, rosterEvidenceHash, timetableEvidenceHash }) => ({
        dayCd, status: "SUPPORTED", expectedOdCount: 6, completedOdCount: 6, failedOdCount: 0,
        roster: { evidenceHash: rosterEvidenceHash }, timetable: { evidenceHash: timetableEvidenceHash },
      })),
    };
    const completenessBytes = Buffer.from(`${JSON.stringify(completeness, null, 2)}\n`);
    snap.completenessEvidenceSha256 = sha256(completenessBytes);
    const bytes = Buffer.from(`${JSON.stringify(snap, null, 2)}\n`);
    await writeFile(path.join(sourceDir, `${artifactId}.json`), bytes);
    await writeFile(path.join(sourceDir, `${artifactId}-completeness-evidence.json`), completenessBytes);
    return { snap, bytes, sha: sha256(bytes), completeness, completenessBytes };
  };

  const gateA = await writeSnapshot(
    "itx-cheongchun-source-timetable-20261217193012194",
    "2026-12-17T19:30:12.194Z",
    "2026-12-21T00:00:00+09:00",
    null,
  );
  const captureFor = (snap, tag) => ({
    artifactKind: "provider-response-capture",
    observedAt: snap.observedAt,
    selectedServiceDates: snap.selectedServiceDates,
    contentSha256: sha256(`capture-content-${tag}`),
    records: [{ index: 0, outcome: { kind: "RESPONSE", response: { status: 200 } } }],
  });
  const receiptA = evaluateItxPromotionGate({
    policy: POLICY,
    candidate: gateA.snap,
    candidateSha256: gateA.sha,
    completeness: gateA.completeness,
    completenessSha256: sha256(gateA.completenessBytes),
    previous: gateA.snap,
    previousSha256: gateA.sha,
    baseline: gateA.snap,
    baselineSha256: gateA.sha,
    capture: captureFor(gateA.snap, "A"),
    captureSha256: sha256("raw-A"),
    replay: { ...gateA.completeness, validationMode: "REPLAY", evidenceHash: sha256("replay-A") },
  });
  const rowA = buildItxPromotionLedgerRow({
    snapshots: [],
    candidate: gateA.snap,
    candidateSha256: gateA.sha,
    receipt: receiptA,
    rawByteSize: 512,
  });

  const ownerHops = [];
  let prev = gateA;
  for (let hop = 1; hop <= ownerHopCount; hop += 1) {
    const day = 19 + hop;
    const nextOwner = await writeSnapshot(
      `itx-cheongchun-source-timetable-202612${day}184248623`,
      `2026-12-${day}T18:42:48.623Z`,
      `2026-12-${day + 7}T00:00:00+09:00`,
      prev.sha,
    );
    ownerHops.push(nextOwner);
    prev = nextOwner;
  }

  const ownerHead = prev;
  const gateC = await writeSnapshot(
    "itx-cheongchun-source-timetable-20261225184248623",
    "2026-12-25T18:42:48.623Z",
    "2026-12-31T00:00:00+09:00",
    ownerHead.sha,
  );
  const receiptC = evaluateItxPromotionGate({
    policy: POLICY,
    candidate: gateC.snap,
    candidateSha256: gateC.sha,
    completeness: gateC.completeness,
    completenessSha256: sha256(gateC.completenessBytes),
    previous: ownerHead.snap,
    previousSha256: ownerHead.sha,
    baseline: ownerHead.snap,
    baselineSha256: ownerHead.sha,
    capture: captureFor(gateC.snap, "C"),
    captureSha256: sha256("raw-C"),
    replay: { ...gateC.completeness, validationMode: "REPLAY", evidenceHash: sha256("replay-C") },
  });
  assert.equal(receiptC.status, "PASS");
  const receiptCBytes = itxPromotionGateReceiptBytes(receiptC);
  await writeFile(path.join(dir, itxPromotionReceiptPath(gateC.snap.artifactId)), receiptCBytes);

  const referenceC = {
    artifactId: gateC.snap.artifactId,
    artifactPath: `tools/datapack/sources/${gateC.snap.artifactId}.json`,
    sha256: gateC.sha,
    completenessEvidencePath: `tools/datapack/sources/${gateC.snap.artifactId}-completeness-evidence.json`,
    completenessEvidenceSha256: sha256(gateC.completenessBytes),
    freshUntil: gateC.snap.freshUntil,
    promotion: {
      mode: ITX_PROMOTION_MODE_GATE_PASSED,
      previousArtifactPath: `tools/datapack/sources/${ownerHead.snap.artifactId}.json`,
      previousArtifactSha256: ownerHead.sha,
      baselineArtifactPath: `tools/datapack/sources/${ownerHead.snap.artifactId}.json`,
      baselineArtifactSha256: ownerHead.sha,
      gatedArtifactSha256: gateC.sha,
      gate: {
        policyId: "itx-promotion-gate-v1",
        receiptPath: itxPromotionReceiptPath(gateC.snap.artifactId),
        receiptSha256: sha256(receiptCBytes),
      },
    },
  };

  return { dir, gateA, rowA, ownerHops, ownerHead, gateC, receiptC, referenceC, writeSnapshot, captureFor };
}

test("소유자 승인 승격(원장 미기록) 이후 다음 자동 게이트 승격은 직전 원천 해시 체인이 원장 head와 이어질 때 원장 계보를 연결·재검증한다 (1-hop & multi-hop)", async () => {
  for (const ownerHopCount of [1, 2]) {
    const scenario = await setupOwnerApprovedBridgeScenario({ ownerHopCount });
    try {
      const nextLedger = appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: scenario.receiptC,
        rawByteSize: 512,
        previousSource: scenario.ownerHead.snap,
        repositoryRoot: scenario.dir,
      });
      assert.equal(nextLedger.length, 2);
      assert.equal(nextLedger[1].previousSnapshotId, scenario.rowA.snapshotId);
      assert.equal(nextLedger[1].snapshotId, scenario.gateC.snap.artifactId);
      await writeFile(
        path.join(scenario.dir, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH),
        `${JSON.stringify(nextLedger, null, 2)}\n`,
      );
      const verified = verifyItxGatePromotion({ reference: scenario.referenceC, repositoryRoot: scenario.dir });
      assert.equal(verified.status, "PASS");

      // 다리 연결 이후 다음 게이트 승격(C -> D)은 다시 원장 head(C)에 직접 결속된다.
      const gateD = await scenario.writeSnapshot(
        "itx-cheongchun-source-timetable-20261228184248623",
        "2026-12-28T18:42:48.623Z",
        "2027-01-04T00:00:00+09:00",
        scenario.gateC.sha,
      );
      const receiptD = evaluateItxPromotionGate({
        policy: POLICY,
        candidate: gateD.snap,
        candidateSha256: gateD.sha,
        completeness: gateD.completeness,
        completenessSha256: sha256(gateD.completenessBytes),
        previous: scenario.gateC.snap,
        previousSha256: scenario.gateC.sha,
        baseline: scenario.ownerHead.snap,
        baselineSha256: scenario.ownerHead.sha,
        capture: scenario.captureFor(gateD.snap, "D"),
        captureSha256: sha256("raw-D"),
        replay: { ...gateD.completeness, validationMode: "REPLAY", evidenceHash: sha256("replay-D") },
      });
      const chainD = appendItxPromotionLedgerRow({
        snapshots: nextLedger,
        candidate: gateD.snap,
        candidateSha256: gateD.sha,
        receipt: receiptD,
        rawByteSize: 512,
        previousSource: scenario.gateC.snap,
        repositoryRoot: scenario.dir,
      });
      assert.equal(chainD.length, 3);
      assert.equal(chainD[2].previousSnapshotId, scenario.gateC.snap.artifactId);
    } finally {
      await rm(scenario.dir, { recursive: true, force: true });
    }
  }
});

test("소유자 승인 계보 다리는 해시 체인 단절·기준선 불일치·이미 등록된 원천·역전 시각을 fail-closed로 거부한다", async () => {
  const scenario = await setupOwnerApprovedBridgeScenario({ ownerHopCount: 1 });
  try {
    // 1. previousSource 누락
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: scenario.receiptC,
        rawByteSize: 512,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );

    // 2. 직전 소유자 승인 원천의 previousArtifactSha256이 원장 head와 불일치
    const brokenChainOwner = structuredClone(scenario.ownerHead.snap);
    brokenChainOwner.snapshotDiff.previousArtifactSha256 = "f".repeat(64);
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: scenario.receiptC,
        rawByteSize: 512,
        previousSource: brokenChainOwner,
        repositoryRoot: scenario.dir,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );

    // 3. baseline !== previous (게이트 승격 직후가 아닌 임의의 건너뛰기 시도)
    const mismatchedBaselineReceipt = structuredClone(scenario.receiptC);
    mismatchedBaselineReceipt.baseline = { artifactId: scenario.gateA.snap.artifactId, sha256: scenario.gateA.sha };
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: mismatchedBaselineReceipt,
        rawByteSize: 512,
        previousSource: scenario.ownerHead.snap,
        repositoryRoot: scenario.dir,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );

    // 4. 역전된 observedAt
    const backdatedOwner = structuredClone(scenario.ownerHead.snap);
    backdatedOwner.observedAt = scenario.rowA.retrievedAt;
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: scenario.receiptC,
        rawByteSize: 512,
        previousSource: backdatedOwner,
        repositoryRoot: scenario.dir,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );

    // 5. verifyItxGatePromotion 시 원장 head의 contentSha256이 변조된 경우 거부
    const validLedger = appendItxPromotionLedgerRow({
      snapshots: [scenario.rowA],
      candidate: scenario.gateC.snap,
      candidateSha256: scenario.gateC.sha,
      receipt: scenario.receiptC,
      rawByteSize: 512,
      previousSource: scenario.ownerHead.snap,
      repositoryRoot: scenario.dir,
    });
    const tamperedLedger = structuredClone(validLedger);
    tamperedLedger[0].contentSha256 = "e".repeat(64);
    await writeFile(
      path.join(scenario.dir, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH),
      `${JSON.stringify(tamperedLedger, null, 2)}\n`,
    );
    assert.throws(
      () => verifyItxGatePromotion({ reference: scenario.referenceC, repositoryRoot: scenario.dir }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );

    // 6. 1-hop 다리에서도 previousSource의 artifactId 타임스탬프가 원장 head보다 앞서면 거부
    const earlierStampId = "itx-cheongchun-source-timetable-20261210184248623";
    const earlierStampOwner = structuredClone(scenario.ownerHead.snap);
    earlierStampOwner.artifactId = earlierStampId;
    const earlierStampReceipt = structuredClone(scenario.receiptC);
    earlierStampReceipt.previous = { artifactId: earlierStampId, sha256: scenario.ownerHead.sha };
    earlierStampReceipt.baseline = { artifactId: earlierStampId, sha256: scenario.ownerHead.sha };
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: earlierStampReceipt,
        rawByteSize: 512,
        previousSource: earlierStampOwner,
        repositoryRoot: scenario.dir,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );
  } finally {
    await rm(scenario.dir, { recursive: true, force: true });
  }
});

test("다중 소유자 승인 계보 다리는 중간 파일 artifactId 불일치를 fail-closed로 거부한다", async () => {
  const scenario = await setupOwnerApprovedBridgeScenario({ ownerHopCount: 2 });
  try {
    const hop1 = scenario.ownerHops[0];
    const mismatched = structuredClone(hop1.snap);
    mismatched.artifactId = "itx-cheongchun-source-timetable-20261219999999999";
    const mismatchedBytes = Buffer.from(`${JSON.stringify(mismatched, null, 2)}\n`);
    await writeFile(path.join(scenario.dir, `tools/datapack/sources/${hop1.snap.artifactId}.json`), mismatchedBytes);
    const hop2 = structuredClone(scenario.ownerHead.snap);
    hop2.snapshotDiff.previousArtifactSha256 = sha256(mismatchedBytes);
    assert.throws(
      () => appendItxPromotionLedgerRow({
        snapshots: [scenario.rowA],
        candidate: scenario.gateC.snap,
        candidateSha256: scenario.gateC.sha,
        receipt: scenario.receiptC,
        rawByteSize: 512,
        previousSource: hop2,
        repositoryRoot: scenario.dir,
      }),
      /ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH/u,
    );
  } finally {
    await rm(scenario.dir, { recursive: true, force: true });
  }
});

test("주요역 가드 위반 후보를 PASS 영수증으로 위조해도 verifyItxGatePromotion 재검증이 거부한다", async () => {
  const fixture = await committedPromotion();
  try {
    const pollutedPrevious = structuredClone(fixture.previous);
    const pollutedCandidate = structuredClone(fixture.candidate);
    // 기준선·후보 모두 동일하게 오염(델타 0: 용산→춘천 백양리 정차 + 남춘천 누락)해 지표 델타는 0으로 맞춘다.
    for (const target of [pollutedPrevious, pollutedCandidate]) {
      target.normalizedSnapshotSets[0].sets.stopSequenceSet[0] = [
        "8", "2001", "up", ["station-8aa315864466", "station-4f6045ff9103", "station-add5012df314", "station-dd14cfb89cbc"],
      ];
    }
    const previousBytes = Buffer.from(`${JSON.stringify(pollutedPrevious, null, 2)}\n`);
    const candidateBytes = Buffer.from(`${JSON.stringify(pollutedCandidate, null, 2)}\n`);
    await writeFile(path.join(fixture.sourceDir, `${PREVIOUS_ID}.json`), previousBytes);
    await writeFile(path.join(fixture.sourceDir, `${ARTIFACT_ID}.json`), candidateBytes);
    fixture.reference.sha256 = sha256(candidateBytes);
    fixture.reference.promotion.gatedArtifactSha256 = fixture.reference.sha256;
    fixture.reference.promotion.previousArtifactSha256 = sha256(previousBytes);
    fixture.reference.promotion.baselineArtifactSha256 = sha256(previousBytes);
    await rebindReceipt(fixture, (receipt) => {
      receipt.candidate.sha256 = fixture.reference.sha256;
      receipt.previous.sha256 = fixture.reference.promotion.previousArtifactSha256;
      receipt.baseline.sha256 = fixture.reference.promotion.baselineArtifactSha256;
    });
    assert.throws(
      () => verifyItxGatePromotion({ reference: fixture.reference, repositoryRoot: fixture.dir }),
      /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u,
    );
  } finally {
    await rm(fixture.dir, { recursive: true, force: true });
  }
});

async function committedGateReference(artifactId) {
  const receiptPath = itxPromotionReceiptPath(artifactId);
  const receiptBytes = await readFile(path.join(repositoryRoot, receiptPath));
  const receipt = JSON.parse(receiptBytes);
  assert.equal(receipt.candidate.artifactId, artifactId);
  const completenessEvidencePath = `tools/datapack/sources/${artifactId}-completeness-evidence.json`;
  const completenessEvidenceSha256 = sha256(await readFile(path.join(repositoryRoot, completenessEvidencePath)));
  return {
    status: "ADMITTED",
    admissionEligible: true,
    artifactId,
    artifactPath: `tools/datapack/sources/${artifactId}.json`,
    sha256: receipt.candidate.sha256,
    completenessEvidencePath,
    completenessEvidenceSha256,
    schemaVersion: 1,
    freshUntil: receipt.candidate.freshUntil,
    policyVersion: "itx-snapshot-anomaly-v1",
    promotion: {
      mode: ITX_PROMOTION_MODE_GATE_PASSED,
      previousArtifactPath: `tools/datapack/sources/${receipt.previous.artifactId}.json`,
      previousArtifactSha256: receipt.previous.sha256,
      baselineArtifactPath: `tools/datapack/sources/${receipt.baseline.artifactId}.json`,
      baselineArtifactSha256: receipt.baseline.sha256,
      gatedArtifactSha256: receipt.candidate.sha256,
      gate: { policyId: receipt.policyId, receiptPath, receiptSha256: sha256(receiptBytes) },
    },
  };
}

test("리스크3: 컷오버 이전 이력 영수증(MAJOR_STOP_INTEGRITY 미기록)은 후보 재계산 PASS 시 호환하고, 오염 후보·컷오버 이후 누락·버전 불일치·부분 기록은 거부한다", async () => {
  // 1. 실제 커밋된 이력 영수증(20261217193012194)이 재검증을 통과한다.
  const historicalReference = await committedGateReference("itx-cheongchun-source-timetable-20261217193012194");
  const realReceipt = verifyItxGatePromotion({ reference: historicalReference, repositoryRoot });
  assert.equal(realReceipt.status, "PASS");
  assert.equal(Object.hasOwn(realReceipt, "majorStopGuardPolicyVersion"), false);
  assert.equal(realReceipt.checks.some(({ id }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID), false);

  // 2. 컷오버 이전 이력 영수증 형식이라도 후보가 주요역 가드를 위반하면(델타 0 오염) 재계산으로 거부한다.
  const pollutedLegacy = await committedPromotion();
  try {
    const pollutedPrevious = structuredClone(pollutedLegacy.previous);
    const pollutedCandidate = structuredClone(pollutedLegacy.candidate);
    for (const target of [pollutedPrevious, pollutedCandidate]) {
      target.normalizedSnapshotSets[0].sets.stopSequenceSet[0] = [
        "8", "2001", "up", ["station-8aa315864466", "station-4f6045ff9103", "station-add5012df314", "station-dd14cfb89cbc"],
      ];
    }
    const previousBytes = Buffer.from(`${JSON.stringify(pollutedPrevious, null, 2)}\n`);
    const candidateBytes = Buffer.from(`${JSON.stringify(pollutedCandidate, null, 2)}\n`);
    await writeFile(path.join(pollutedLegacy.sourceDir, `${PREVIOUS_ID}.json`), previousBytes);
    await writeFile(path.join(pollutedLegacy.sourceDir, `${ARTIFACT_ID}.json`), candidateBytes);
    pollutedLegacy.reference.sha256 = sha256(candidateBytes);
    pollutedLegacy.reference.promotion.gatedArtifactSha256 = pollutedLegacy.reference.sha256;
    pollutedLegacy.reference.promotion.previousArtifactSha256 = sha256(previousBytes);
    pollutedLegacy.reference.promotion.baselineArtifactSha256 = sha256(previousBytes);
    await rebindReceipt(pollutedLegacy, (receipt) => {
      delete receipt.majorStopGuardPolicyVersion;
      receipt.checks = receipt.checks.filter(({ id }) => id !== ITX_MAJOR_STOP_GUARD_CHECK_ID);
      receipt.candidate.sha256 = pollutedLegacy.reference.sha256;
      receipt.previous.sha256 = pollutedLegacy.reference.promotion.previousArtifactSha256;
      receipt.baseline.sha256 = pollutedLegacy.reference.promotion.baselineArtifactSha256;
    });
    assert.throws(
      () => verifyItxGatePromotion({ reference: pollutedLegacy.reference, repositoryRoot: pollutedLegacy.dir }),
      /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u,
    );
  } finally {
    await rm(pollutedLegacy.dir, { recursive: true, force: true });
  }

  // 3. 컷오버 이전 이력 영수증에서 MAJOR_STOP_INTEGRITY가 일부만 섞여 있으면 거부한다.
  const partialLegacy = await committedPromotion();
  try {
    await rebindReceipt(partialLegacy, (receipt) => {
      delete receipt.majorStopGuardPolicyVersion;
      receipt.checks = receipt.checks.filter(({ id, dayCd }) => !(id === ITX_MAJOR_STOP_GUARD_CHECK_ID && dayCd !== "8"));
    });
    assert.throws(
      () => verifyItxGatePromotion({ reference: partialLegacy.reference, repositoryRoot: partialLegacy.dir }),
      /ITX_PROMOTION_RECEIPT_METRICS_MISMATCH/u,
    );
  } finally {
    await rm(partialLegacy.dir, { recursive: true, force: true });
  }

  // 4. 잘못된 majorStopGuardPolicyVersion은 거부한다.
  const wrongVersion = await committedPromotion();
  try {
    await rebindReceipt(wrongVersion, (receipt) => {
      receipt.majorStopGuardPolicyVersion = "itx-major-stop-guard-v0";
    });
    assert.throws(
      () => verifyItxGatePromotion({ reference: wrongVersion.reference, repositoryRoot: wrongVersion.dir }),
      /ITX_PROMOTION_RECEIPT_IDENTITY_INVALID/u,
    );
  } finally {
    await rm(wrongVersion.dir, { recursive: true, force: true });
  }

  // 5. 컷오버(2026-12-26T00:00:00.000Z) 이후 영수증이 majorStopGuardPolicyVersion을 누락하면 거부한다.
  const postCutover = await committedPromotion();
  try {
    const postObservedAt = "2026-12-26T01:00:00.000Z";
    const postFreshUntil = "2027-01-02T00:00:00+09:00";
    const cand = structuredClone(postCutover.candidate);
    cand.observedAt = postObservedAt;
    cand.freshUntil = postFreshUntil;
    const compPath = path.join(postCutover.dir, postCutover.reference.completenessEvidencePath);
    const comp = JSON.parse(await readFile(compPath, "utf8"));
    comp.observedAt = postObservedAt;
    const compBytes = Buffer.from(`${JSON.stringify(comp, null, 2)}\n`);
    cand.completenessEvidenceSha256 = sha256(compBytes);
    const candBytes = Buffer.from(`${JSON.stringify(cand, null, 2)}\n`);
    await writeFile(compPath, compBytes);
    await writeFile(path.join(postCutover.sourceDir, `${ARTIFACT_ID}.json`), candBytes);
    postCutover.reference.sha256 = sha256(candBytes);
    postCutover.reference.promotion.gatedArtifactSha256 = postCutover.reference.sha256;
    postCutover.reference.completenessEvidenceSha256 = sha256(compBytes);
    postCutover.reference.freshUntil = postFreshUntil;
    await rebindReceipt(postCutover, (receipt) => {
      delete receipt.majorStopGuardPolicyVersion;
      receipt.checks = receipt.checks.filter(({ id }) => id !== ITX_MAJOR_STOP_GUARD_CHECK_ID);
      receipt.candidate.observedAt = postObservedAt;
      receipt.candidate.freshUntil = postFreshUntil;
      receipt.candidate.sha256 = postCutover.reference.sha256;
    });
    assert.throws(
      () => verifyItxGatePromotion({ reference: postCutover.reference, repositoryRoot: postCutover.dir }),
      /ITX_PROMOTION_RECEIPT_IDENTITY_INVALID/u,
    );
  } finally {
    await rm(postCutover.dir, { recursive: true, force: true });
  }
});

test("리스크2: 정상 기준선(20261217193012194)의 무변동 다음 주 승격은 신규 게이트·원장 결속·재검증을 모두 통과한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-unchanged-rebind-gate-"));
  try {
    const prevRef = await committedGateReference("itx-cheongchun-source-timetable-20261217193012194");

    const sourceDir = path.join(dir, "tools/datapack/sources");
    await mkdir(sourceDir, { recursive: true });
    await mkdir(path.join(dir, "tools/datapack/release"), { recursive: true });
    await writeFile(path.join(dir, "tools/datapack/itx-promotion-gate-policy.json"), await readFile(path.join(repositoryRoot, "tools/datapack/itx-promotion-gate-policy.json")));

    const prevBytes = await readFile(path.join(repositoryRoot, prevRef.artifactPath));
    const baselineBytes = await readFile(path.join(repositoryRoot, prevRef.promotion.baselineArtifactPath));
    const prevCompBytes = await readFile(path.join(repositoryRoot, prevRef.completenessEvidencePath));
    await writeFile(path.join(dir, prevRef.artifactPath), prevBytes);
    await writeFile(path.join(dir, prevRef.promotion.baselineArtifactPath), baselineBytes);

    const prevSource = JSON.parse(prevBytes);
    const baselineSource = JSON.parse(baselineBytes);
    const nextObservedAt = "2026-12-27T00:15:00.000Z";
    const nextArtifactId = "itx-cheongchun-source-timetable-20261227001500000";
    const nextFreshUntil = "2027-01-03T00:00:00+09:00";
    const nextServiceDates = { "7": "20270102", "8": "20261228", "9": "20261227" };

    const nextComp = JSON.parse(prevCompBytes);
    nextComp.observedAt = nextObservedAt;
    nextComp.selectedServiceDates = nextServiceDates;
    nextComp.sourceTimetableArtifact.artifactId = nextArtifactId;
    nextComp.sourceTimetableArtifact.freshUntil = nextFreshUntil;
    delete nextComp.evidenceHash;
    nextComp.evidenceHash = sha256(JSON.stringify(nextComp));
    const nextCompBytes = Buffer.from(`${JSON.stringify(nextComp, null, 2)}\n`);

    const nextCandidate = structuredClone(prevSource);
    nextCandidate.artifactId = nextArtifactId;
    nextCandidate.observedAt = nextObservedAt;
    nextCandidate.freshUntil = nextFreshUntil;
    nextCandidate.selectedServiceDates = nextServiceDates;
    nextCandidate.completenessEvidenceSha256 = sha256(nextCompBytes);
    delete nextCandidate.evidenceHash;
    nextCandidate.evidenceHash = sha256(JSON.stringify(nextCandidate));
    const nextCandidateBytes = Buffer.from(`${JSON.stringify(nextCandidate, null, 2)}\n`);

    const capture = {
      artifactKind: "provider-response-capture",
      observedAt: nextObservedAt,
      selectedServiceDates: nextServiceDates,
      contentSha256: sha256("capture-20261227"),
      records: [{ index: 0, outcome: { kind: "RESPONSE", response: { status: 200 } } }],
    };
    const replay = { ...nextComp, validationMode: "REPLAY", evidenceHash: sha256("replay-20261227") };

    const receipt = evaluateItxPromotionGate({
      policy: POLICY,
      candidate: nextCandidate,
      candidateSha256: sha256(nextCandidateBytes),
      completeness: nextComp,
      completenessSha256: sha256(nextCompBytes),
      previous: prevSource,
      previousSha256: prevRef.sha256,
      baseline: baselineSource,
      baselineSha256: prevRef.promotion.baselineArtifactSha256,
      capture,
      captureSha256: sha256("raw-20261227"),
      replay,
    });
    assert.equal(receipt.status, "PASS");
    assert.equal(receipt.majorStopGuardPolicyVersion, ITX_MAJOR_STOP_GUARD_POLICY_VERSION);
    assert.deepEqual(receipt.blockedCheckIds, []);
    assert.equal(receipt.checks.filter(({ id, status }) => id === ITX_MAJOR_STOP_GUARD_CHECK_ID && status === "PASS").length, 3);

    const receiptBytes = itxPromotionGateReceiptBytes(receipt);
    await writeFile(path.join(sourceDir, `${nextArtifactId}.json`), nextCandidateBytes);
    await writeFile(path.join(sourceDir, `${nextArtifactId}-completeness-evidence.json`), nextCompBytes);
    await writeFile(path.join(dir, itxPromotionReceiptPath(nextArtifactId)), receiptBytes);

    const fullLedger = JSON.parse(await readFile(path.join(repositoryRoot, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH), "utf8"));
    const itxRows = fullLedger.filter(({ sourceId }) => sourceId === "itx-cheongchun-source-timetable");
    const nextLedger = appendItxPromotionLedgerRow({
      snapshots: itxRows,
      candidate: nextCandidate,
      candidateSha256: sha256(nextCandidateBytes),
      receipt,
      rawByteSize: 1024,
      storedAt: nextObservedAt,
      previousSource: prevSource,
      repositoryRoot: dir,
    });
    assert.equal(nextLedger.at(-1).previousSnapshotId, prevRef.artifactId);
    await writeFile(path.join(dir, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH), `${JSON.stringify(nextLedger, null, 2)}\n`);

    const nextReference = {
      status: "ADMITTED",
      admissionEligible: true,
      artifactId: nextArtifactId,
      artifactPath: `tools/datapack/sources/${nextArtifactId}.json`,
      sha256: sha256(nextCandidateBytes),
      completenessEvidencePath: `tools/datapack/sources/${nextArtifactId}-completeness-evidence.json`,
      completenessEvidenceSha256: sha256(nextCompBytes),
      schemaVersion: 1,
      freshUntil: nextFreshUntil,
      policyVersion: "itx-snapshot-anomaly-v1",
      promotion: {
        mode: ITX_PROMOTION_MODE_GATE_PASSED,
        previousArtifactPath: prevRef.artifactPath,
        previousArtifactSha256: prevRef.sha256,
        baselineArtifactPath: prevRef.promotion.baselineArtifactPath,
        baselineArtifactSha256: prevRef.promotion.baselineArtifactSha256,
        gatedArtifactSha256: sha256(nextCandidateBytes),
        gate: {
          policyId: POLICY.policyId,
          receiptPath: itxPromotionReceiptPath(nextArtifactId),
          receiptSha256: sha256(receiptBytes),
        },
      },
    };
    const verified = verifyItxGatePromotion({ reference: nextReference, repositoryRoot: dir });
    assert.equal(verified.status, "PASS");
    assert.equal(verified.majorStopGuardPolicyVersion, ITX_MAJOR_STOP_GUARD_POLICY_VERSION);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("C1 한시 신선도 유예·격리 정책: 격리 기준선·유예 창에서만 적용되고 만료·승격 교체·오염 원천은 fail-closed로 거부한다", async () => {
  const policy = loadItxFreshnessGracePolicy(repositoryRoot);
  assert.ok(policy !== null, `${ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH} 정책 파일이 있어야 한다`);
  const isolation = policy.activeIsolation;
  assert.equal(isolation.isolatedArtifactId, "itx-cheongchun-source-timetable-20261217193012194");
  assert.equal(isolation.effectiveFrom, "2026-12-26T00:00:00+09:00");
  assert.equal(isolation.graceUntil, "2026-12-28T00:00:00+09:00");

  // 1. 유예 창 안(2026-12-26 10:00 KST, 2026-12-27 09:00 KST)에서는 격리 기준선에 유예 만료 시각을 적용한다.
  for (const instant of ["2026-12-26T00:00:00+09:00", "2026-12-26T10:00:00+09:00", "2026-12-27T09:00:00+09:00", "2026-12-27T23:59:59+09:00"]) {
    const resolved = resolveEffectiveItxFreshUntil({
      artifactId: isolation.isolatedArtifactId,
      artifactSha256: isolation.isolatedArtifactSha256,
      sourceFreshUntil: isolation.isolatedSourceFreshUntil,
      now: new Date(instant),
      policy,
    });
    assert.equal(resolved.graceApplied, true, instant);
    assert.equal(resolved.effectiveFreshUntil, "2026-12-28T00:00:00+09:00", instant);
  }

  // 2. 유예 창 이전(자연 만료 시점 2026-12-21) 및 유예 종료 시각(2026-12-28 00:00 KST) 이후는 fail-closed로 원천 freshUntil을 유지한다.
  for (const instant of ["2026-12-21T00:00:00+09:00", "2026-12-25T23:59:59+09:00", "2026-12-28T00:00:00+09:00", "2026-12-28T09:00:00+09:00"]) {
    const resolved = resolveEffectiveItxFreshUntil({
      artifactId: isolation.isolatedArtifactId,
      artifactSha256: isolation.isolatedArtifactSha256,
      sourceFreshUntil: isolation.isolatedSourceFreshUntil,
      now: new Date(instant),
      policy,
    });
    assert.equal(resolved.graceApplied, false, instant);
    assert.equal(resolved.effectiveFreshUntil, isolation.isolatedSourceFreshUntil, instant);
  }

  // 3. 새 정상 원천 승격(자동 해제)·해시 불일치·오염 원천(20261220184248623, 20261225181612172)에는 유예가 적용되지 않는다.
  for (const [label, input] of [
    ["12-27 새 정상 승격 자동 해제", { artifactId: "itx-cheongchun-source-timetable-20261227090000000", artifactSha256: "1".repeat(64), sourceFreshUntil: "2027-01-03T00:00:00+09:00" }],
    ["sha256 불일치", { artifactId: isolation.isolatedArtifactId, artifactSha256: "0".repeat(64), sourceFreshUntil: isolation.isolatedSourceFreshUntil }],
    ["오염 원천 20261220184248623", { artifactId: "itx-cheongchun-source-timetable-20261220184248623", artifactSha256: "d481bbba35080316daf12e2fada97d513943b0a8aa08292cdd3c353cc3ed7a2b", sourceFreshUntil: "2026-12-28T00:00:00+09:00" }],
    ["오염 원천 20261225181612172", { artifactId: "itx-cheongchun-source-timetable-20261225181612172", artifactSha256: "2".repeat(64), sourceFreshUntil: "2027-01-01T00:00:00+09:00" }],
  ]) {
    const resolved = resolveEffectiveItxFreshUntil({ ...input, now: new Date("2026-12-26T10:00:00+09:00"), policy });
    assert.equal(resolved.graceApplied, false, label);
    assert.equal(resolved.effectiveFreshUntil, input.sourceFreshUntil, label);
  }

  // 4. 스키마 상한 검증: 72시간 초과 창·격리 대상이 오염 목록과 겹치는 정책은 거부하고 activeIsolation=null은 허용한다.
  assert.doesNotThrow(() => parseItxFreshnessGracePolicy({ ...structuredClone(policy), activeIsolation: null }));
  const tooLong = structuredClone(policy);
  tooLong.activeIsolation.graceUntil = "2026-12-29T00:00:01+09:00";
  assert.throws(() => parseItxFreshnessGracePolicy(tooLong), /ITX_FRESHNESS_GRACE_POLICY_INVALID/u);
  const selfQuarantined = structuredClone(policy);
  selfQuarantined.activeIsolation.quarantinedArtifactIds.push(isolation.isolatedArtifactId);
  assert.throws(() => parseItxFreshnessGracePolicy(selfQuarantined), /ITX_FRESHNESS_GRACE_POLICY_INVALID/u);

  // 5. 2026-12-27 09:00 KST 재확인 시점에도 decideItxCurrentPromotion은 자연 만료 기준으로 COLLECT를 반환해 재수집을 막지 않는다.
  const contract = JSON.parse(await readFile(path.join(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"), "utf8"));
  const isolatedContract = {
    ...contract,
    sourceTimetableArtifact: {
      ...contract.sourceTimetableArtifact,
      status: "ADMITTED",
      freshUntil: isolation.isolatedSourceFreshUntil,
    },
  };
  const decision = decideItxCurrentPromotion({
    now: new Date("2026-12-27T09:00:00+09:00"),
    contract: isolatedContract,
    pullRequests: [],
    branches: [],
    repository: "AquilaXk/easysubway",
    limits: { pullRequests: 100 },
  });
  assert.equal(decision.state, "COLLECT");
  assert.equal(decision.reason, "EXPIRED");
  assert.equal(decision.lapsed, true);
});
