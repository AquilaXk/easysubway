// 소비자 테스트용: 저장소의 현재 승인 원천 파일을 임시 저장소 루트로 복사하고, 그 원천을 게이트 승격으로 승격한 것처럼
// 영수증·정책·contract를 만든다(후보=직전=기준선 = 같은 원천이라 모든 지표가 0이다). 영수증은 실제 게이트가 계산한다.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { evaluateItxMajorStopGuard, evaluateItxPromotionGate, itxPromotionGateReceiptBytes, parseItxPromotionGatePolicy } from "../itx-promotion-gate.mjs";
import { ITX_SNAPSHOT_LEDGER_RELATIVE_PATH, appendItxPromotionLedgerRow, itxPromotionReceiptPath } from "../lib/itx-promotion-authority.mjs";
import { sha256 } from "../../lib/hash.mjs";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");

export async function createGatedPromotionRoot({ policyOverride = null } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "itx-gated-root-"));
  const contract = JSON.parse(await readFile(path.join(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"), "utf8"));
  const reference = contract.sourceTimetableArtifact;
  const copy = async (relativePath) => {
    const bytes = await readFile(path.join(repositoryRoot, relativePath));
    await mkdir(path.dirname(path.join(dir, relativePath)), { recursive: true });
    await writeFile(path.join(dir, relativePath), bytes);
    return bytes;
  };
  const policyBytes = await copy("tools/datapack/itx-promotion-gate-policy.json");
  const policy = parseItxPromotionGatePolicy(JSON.parse(policyBytes));
  let sourceBytes = await readFile(path.join(repositoryRoot, reference.artifactPath));
  let source = JSON.parse(sourceBytes);
  // 현재 소유자 승인 원천이 구조적 주요역 가드에 막혀 있으면(오염 기준선 보정 전 과도기) 직전 정상 게이트 원천으로 격리 픽스처를 구성한다.
  if (evaluateItxMajorStopGuard({ policy, candidate: source }).some(({ status }) => status === "BLOCK")
    && typeof reference.promotion?.previousArtifactPath === "string") {
    const previousArtifactPath = reference.promotion.previousArtifactPath;
    const previousSourceBytes = await readFile(path.join(repositoryRoot, previousArtifactPath));
    const previousSource = JSON.parse(previousSourceBytes);
    const previousCompletenessPath = `tools/datapack/sources/${previousSource.artifactId}-completeness-evidence.json`;
    const previousCompletenessBytes = await readFile(path.join(repositoryRoot, previousCompletenessPath));
    reference.artifactId = previousSource.artifactId;
    reference.artifactPath = previousArtifactPath;
    reference.sha256 = sha256(previousSourceBytes);
    reference.completenessEvidencePath = previousCompletenessPath;
    reference.completenessEvidenceSha256 = sha256(previousCompletenessBytes);
    reference.freshUntil = previousSource.freshUntil;
    contract.freshness.nextReviewAt = previousSource.freshUntil;
    sourceBytes = previousSourceBytes;
    source = previousSource;
  }
  await copy(reference.artifactPath);
  let completenessBytes = await copy(reference.completenessEvidencePath);
  const completeness = JSON.parse(completenessBytes);
  const stamp = reference.artifactId.slice("itx-cheongchun-source-timetable-".length);
  const versionedTopologyPath = `tools/datapack/itx-cheongchun-topology-evidence-${stamp}.json`;
  const topologyBytes = await readFile(path.join(repositoryRoot, versionedTopologyPath));
  const topologyEvidence = JSON.parse(topologyBytes);

  // 현재 승인 원천이 소유자 승인 개정(CHANGE_REVIEW_REQUIRED)이면, 후보=직전=기준선 무변동 게이트 픽스처를 만들기 위해 임시 사본만 SUPPORTED로 정규화한다.
  if (Object.hasOwn(completeness, "failureStage")
    || Object.hasOwn(completeness, "failureReasonCode")
    || completeness.admissionStatus !== "SUPPORTED"
    || source.promotionStatus !== "SUPPORTED") {
    delete completeness.failureStage;
    delete completeness.failureReasonCode;
    completeness.admissionStatus = "SUPPORTED";
    if (completeness.sourceTimetableArtifact) completeness.sourceTimetableArtifact.status = "SUPPORTED";
    if (completeness.snapshotDiff) {
      completeness.snapshotDiff.status = "SUPPORTED";
      for (const day of completeness.snapshotDiff.serviceDays ?? []) {
        day.blocked = false;
        for (const summary of Object.values(day.sets ?? {})) {
          summary.added = [];
          summary.removed = [];
        }
      }
    }
    delete completeness.evidenceHash;
    completeness.evidenceHash = sha256(JSON.stringify(completeness));
    completenessBytes = Buffer.from(`${JSON.stringify(completeness, null, 2)}\n`);
    await writeFile(path.join(dir, reference.completenessEvidencePath), completenessBytes);

    source.promotionStatus = "SUPPORTED";
    source.completenessEvidenceSha256 = sha256(completenessBytes);
    source.snapshotDiff = structuredClone(completeness.snapshotDiff);
    delete source.evidenceHash;
    source.evidenceHash = sha256(JSON.stringify(source));
    sourceBytes = Buffer.from(`${JSON.stringify(source, null, 2)}\n`);
    await writeFile(path.join(dir, reference.artifactPath), sourceBytes);

    reference.completenessEvidenceSha256 = source.completenessEvidenceSha256;
    reference.sha256 = sha256(sourceBytes);
    if (topologyEvidence?.sourceArtifact) {
      topologyEvidence.sourceArtifact.sha256 = reference.sha256;
      topologyEvidence.sourceArtifact.completenessEvidenceSha256 = reference.completenessEvidenceSha256;
    }
  }
  const writtenTopologyBytes = Buffer.from(`${JSON.stringify(topologyEvidence, null, 2)}\n`);
  await mkdir(path.join(dir, "tools/datapack"), { recursive: true });
  await writeFile(path.join(dir, "tools/datapack/itx-cheongchun-topology-evidence.json"), writtenTopologyBytes);
  await writeFile(path.join(dir, versionedTopologyPath), writtenTopologyBytes);
  const receipt = evaluateItxPromotionGate({
    policy: policyOverride ?? policy,
    candidate: source,
    candidateSha256: reference.sha256,
    completeness,
    completenessSha256: reference.completenessEvidenceSha256,
    previous: source,
    previousSha256: reference.sha256,
    baseline: source,
    baselineSha256: reference.sha256,
    capture: {
      artifactKind: "provider-response-capture",
      observedAt: source.observedAt,
      selectedServiceDates: source.selectedServiceDates,
      contentSha256: sha256("capture-content"),
      records: [{ index: 0, outcome: { kind: "RESPONSE", response: { status: 200 } } }],
    },
    captureSha256: sha256("capture-bytes"),
    replay: { ...completeness, validationMode: "REPLAY", evidenceHash: sha256("replay") },
  });
  if (receipt.status !== "PASS") throw new Error(`fixture receipt must pass: ${receipt.blockedCheckIds.join(",")}`);
  const receiptBytes = itxPromotionGateReceiptBytes(receipt);
  await writeFile(path.join(dir, itxPromotionReceiptPath(reference.artifactId)), receiptBytes);
  const ledgerPath = path.join(dir, ITX_SNAPSHOT_LEDGER_RELATIVE_PATH);
  await mkdir(path.dirname(ledgerPath), { recursive: true });
  const snapshots = appendItxPromotionLedgerRow({
    snapshots: [],
    candidate: source,
    candidateSha256: reference.sha256,
    receipt,
    rawByteSize: Buffer.byteLength("capture-bytes"),
    storedAt: source.observedAt,
  });
  await writeFile(ledgerPath, `${JSON.stringify(snapshots, null, 2)}\n`);
  reference.promotion = {
    mode: "CURRENT_CANDIDATE_GATE_PASSED",
    previousArtifactPath: reference.artifactPath,
    previousArtifactSha256: reference.sha256,
    gate: { policyId: policy.policyId, receiptPath: itxPromotionReceiptPath(reference.artifactId), receiptSha256: sha256(receiptBytes) },
    gatedArtifactSha256: reference.sha256,
    baselineArtifactPath: reference.artifactPath,
    baselineArtifactSha256: reference.sha256,
  };
  const contractPath = path.join(dir, "tools/datapack/itx-cheongchun-coverage-contract.json");
  await writeFile(contractPath, `${JSON.stringify(contract, null, 2)}\n`);
  return {
    root: dir,
    contract,
    contractPath,
    reference,
    receiptPath: path.join(dir, itxPromotionReceiptPath(reference.artifactId)),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}
