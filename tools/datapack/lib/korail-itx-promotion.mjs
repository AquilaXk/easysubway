// 코레일 ITX-청춘 후보 승격 트랜잭션·게이트/승인 근거 결속.

import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { repoRoot } from "../../route-map/pack-io.mjs";
import { validateItxServiceDates } from "../collect-tago-itx-cheongchun-od.mjs";
import {
  ITX_PROMOTION_MODE_GATE_PASSED,
  ITX_PROMOTION_MODE_OWNER_APPROVED,
  ITX_SNAPSHOT_LEDGER_RELATIVE_PATH,
  appendItxPromotionLedgerRow,
  expectedItxRawObjectKey,
  expectedItxRawObjectUri,
  itxPromotionReceiptPath,
  readTrackedItxSource,
} from "./itx-promotion-authority.mjs";
import { publishSourceRawObject } from "./source-raw-object-publication.mjs";
import {
  evaluateItxPromotionGate,
  itxPromotionGateReceiptBytes,
  parseItxPromotionGatePolicy,
} from "../itx-promotion-gate.mjs";
import { parseProviderResponseCapture } from "../provider-response-capture.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  isPlainObject,
  snapshotStationCatalog,
  requiredString,
} from "./korail-itx-common.mjs";
import {
  compareSnapshotSets,
  stationMappingsFromSource,
  applyStationMappingAuthority,
  validateTopologyInputPackIdentity,
  loadCompletenessEvidence,
  validateSourceFreshness,
  validateSourceCandidateSchema,
  validateStationCatalogCorridorAuthority,
  validateSourceSnapshotSets,
  validateSourceOutputPath,
  validateCoverageContractPath,
  validateCoverageContractAuthority,
  loadAdmittedSourceReference,
  verifyOwnerApproval,
} from "./korail-itx-candidate-validation.mjs";

export async function promoteItxSourceCandidate(options = {}) {
  let preflightCandidate;
  try { preflightCandidate = JSON.parse(await readFile(options.candidatePath)); } catch { /* locked path reports malformed input */ }
  if (isPlainObject(preflightCandidate) && (
    Object.hasOwn(preflightCandidate, "canonicalPackIdentity")
    || !Object.hasOwn(preflightCandidate, "stationCatalogPackIdentity")
  )) {
    throw new Error("LEGACY_CURRENT_ADMISSION_FORBIDDEN");
  }
  const repositoryRoot = options.repositoryRoot ?? repoRoot;
  const coverageContractPath = validateCoverageContractPath(options.coverageContractPath, repositoryRoot);
  const lockPath = `${coverageContractPath}.promotion.lock`;
  try {
    await writeFile(lockPath, `${randomUUID()}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error?.code === "EEXIST") throw new Error("ADMISSION_PROMOTION_CONFLICT");
    throw error;
  }
  try {
    return await promoteItxSourceCandidateLocked({ ...options, coverageContractPath, repositoryRoot });
  } finally {
    await unlink(lockPath).catch((error) => {
      if (error?.code !== "ENOENT") throw error;
    });
  }
}

export async function loadAndValidatePromotionCandidate({
  candidatePath,
  stationCatalogPackPath,
  coverageContractPath,
  repositoryRoot,
  now,
}) {
  const candidateBytes = await readFile(candidatePath);
  const candidateSha256 = sha256(candidateBytes);
  const candidate = JSON.parse(candidateBytes);
  validateSourceCandidateSchema(candidate);
  const { evidenceHash, ...candidateWithoutEvidenceHash } = candidate;
  if (evidenceHash !== sha256(JSON.stringify(candidateWithoutEvidenceHash))
    || candidateBytes.toString("utf8") !== `${JSON.stringify(candidate, null, 2)}\n`) {
    throw new Error("ITX source candidate hash is invalid");
  }
  validateSourceFreshness(candidate, candidate.selectedServiceDates, now);
  validateItxServiceDates(candidate.selectedServiceDates, { now });
  const catalog = snapshotStationCatalog(stationCatalogPackPath);
  if (JSON.stringify(candidate.stationCatalogPackIdentity) !== JSON.stringify(catalog.identity)) {
    throw new Error("STATION_CATALOG_PACK_IDENTITY_MISMATCH");
  }
  validateStationCatalogCorridorAuthority(candidate, catalog);
  const candidateSets = validateSourceSnapshotSets(candidate);
  const contract = validateCoverageContractAuthority(JSON.parse(await readFile(coverageContractPath, "utf8")));
  const admission = contract?.officialEvidence?.korailCompletenessAdmission;
  if (!isPlainObject(admission)) throw new Error("ITX_COVERAGE_CONTRACT_INVALID");
  validateTopologyInputPackIdentity(admission.topologyInputPackIdentity);
  const previousSource = await loadAdmittedSourceReference(contract, repositoryRoot, catalog);
  const previous = previousSource?.sourceTimetableArtifact ?? null;
  const bootstrap = previousSource === null;
  if (previous !== null && (
    candidate.artifactId === previousSource.artifactId
    || Date.parse(candidate.freshUntil) <= Date.parse(previousSource.freshUntil)
  )) {
    throw new Error("CURRENT_CANDIDATE_FRESHNESS_INVALID");
  }
  const expectedSnapshotDiff = applyStationMappingAuthority(compareSnapshotSets(
    candidateSets,
    bootstrap ? null : validateSourceSnapshotSets(previousSource),
    previous?.sha256 ?? null,
  ), stationMappingsFromSource(candidate), bootstrap ? null : stationMappingsFromSource(previousSource));
  const expectedStatus = expectedSnapshotDiff.status;
  if (candidate.promotionStatus !== expectedStatus
    || JSON.stringify(candidate.snapshotDiff) !== JSON.stringify(expectedSnapshotDiff)) {
    throw new Error("SNAPSHOT_PROMOTION_AUTHORITY_INVALID");
  }
  return {
    candidateBytes,
    candidateSha256,
    candidate,
    catalog,
    contract,
    admission,
    previousSource,
    previous,
  };
}

export async function resolvePromotionBasisAndReceipt({
  gate,
  approvedSha256,
  approvalUrl,
  contract,
  candidate,
  candidateSha256,
  completeness,
  completenessBytes,
  previousSource,
  previous,
  now,
  fetchImpl,
  githubToken,
  repositoryRoot,
}) {
  if (gate !== null) {
    // 영수증을 믿지 않고 같은 입력으로 게이트를 다시 계산한다. PASS가 아니면 아무것도 쓰지 않는다.
    // 기준선은 마지막 owner 승인 원천이다. 현재 원천이 게이트 승격이면 그 승격이 이어받은 기준선을, 아니면(승인 승격) 현재 원천 자신을 쓴다.
    const currentPromotion = contract.sourceTimetableArtifact?.promotion;
    const baselineReference = currentPromotion?.mode === ITX_PROMOTION_MODE_GATE_PASSED
      ? { path: currentPromotion.baselineArtifactPath, sha256: currentPromotion.baselineArtifactSha256 }
      : previous === null ? null : { path: previous.artifactPath, sha256: previous.sha256 };
    const baselineSource = baselineReference === null || baselineReference.sha256 === previous?.sha256
      ? previousSource
      : JSON.parse(readTrackedItxSource({ repositoryRoot, relativePath: baselineReference.path, sha256: baselineReference.sha256 }));
    const { receipt, captureBytes } = await evaluateGateForPromotion({
      gate, candidate, candidateSha256, completeness, completenessBytes, previousSource, baselineSource,
      baselineSha256: baselineReference?.sha256 ?? null, repositoryRoot,
    });
    if (receipt.status !== "PASS") throw new Error(`ITX_PROMOTION_GATE_BLOCKED: ${receipt.blockedCheckIds.join(",")}`);
    const rawObjectKey = expectedItxRawObjectKey(candidate.observedAt, receipt.source.rawCaptureSha256);
    const rawObjectUri = expectedItxRawObjectUri(candidate.observedAt, receipt.source.rawCaptureSha256);
    const storedAt = now.toISOString();
    if (gate.rawStorageClient !== undefined || (typeof gate.rawStorageBaseUrl === "string" && gate.rawStorageBaseUrl.trim() !== "")) {
      await publishSourceRawObject({
        sourcePath: gate.capturePath,
        sha256: receipt.source.rawCaptureSha256,
        sizeBytes: captureBytes.length,
        target: { objectKey: rawObjectKey },
        baseUrl: gate.rawStorageBaseUrl,
        client: gate.rawStorageClient,
        label: "ITX raw capture",
      });
    }
    const ledgerPath = path.join(repositoryRoot, ...ITX_SNAPSHOT_LEDGER_RELATIVE_PATH.split("/"));
    let existingSnapshots = [];
    try {
      const ledgerStat = await lstat(ledgerPath);
      if (ledgerStat.isSymbolicLink() || !ledgerStat.isFile()) {
        throw new Error("ITX_PROMOTION_GATE_RAW_CAPTURE_LEDGER_MISMATCH");
      }
      existingSnapshots = JSON.parse(await readFile(ledgerPath, "utf8"));
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const nextSnapshots = appendItxPromotionLedgerRow({
      snapshots: existingSnapshots,
      candidate,
      candidateSha256,
      receipt,
      rawByteSize: captureBytes.length,
      storedAt,
      rawObjectUri,
      previousSource,
      repositoryRoot,
    });
    const ledgerBytes = Buffer.from(`${JSON.stringify(nextSnapshots, null, 2)}\n`, "utf8");
    const gateReceiptBytes = itxPromotionGateReceiptBytes(receipt);
    return {
      gateReceiptBytes,
      ledgerBytes,
      ledgerPath,
      promotionBasis: {
        gate: {
          policyId: receipt.policyId,
          receiptPath: itxPromotionReceiptPath(candidate.artifactId),
          receiptSha256: sha256(gateReceiptBytes),
        },
        gatedArtifactSha256: candidateSha256,
        baselineArtifactPath: baselineReference.path,
        baselineArtifactSha256: baselineReference.sha256,
      },
    };
  }
  if (approvedSha256 !== candidateSha256 || !/^[a-f0-9]{64}$/.test(approvedSha256 ?? "")) {
    throw new Error("CURRENT_CANDIDATE_APPROVAL_INVALID");
  }
  await verifyOwnerApproval({
    approvalUrl,
    expectedBody: `/approve-itx-current artifactId=${candidate.artifactId} sha256=${candidateSha256} policy=itx-snapshot-anomaly-v1`,
    observedAt: candidate.observedAt,
    fetchImpl,
    githubToken,
  });
  return {
    gateReceiptBytes: null,
    ledgerBytes: null,
    ledgerPath: null,
    promotionBasis: { approvalUrl, approvedArtifactSha256: candidateSha256 },
  };
}

export async function promoteItxSourceCandidateLocked({
  candidatePath,
  completenessPath,
  approvedSha256,
  approvalUrl,
  gate = null,
  sourceOutputDir,
  coverageContractPath,
  stationCatalogPackPath,
  now = new Date(),
  fetchImpl = fetch,
  githubToken,
  repositoryRoot = repoRoot,
}) {
  // 승격 권한은 하나다: QA 승인 코멘트(approvalUrl) 또는 자동 이상 판정 게이트(gate). 둘을 함께 받으면 어느 쪽도 쓰지 않는다.
  if (gate !== null && (approvedSha256 !== undefined || approvalUrl !== undefined)) {
    throw new Error("ITX_PROMOTION_AUTHORITY_AMBIGUOUS");
  }
  const {
    candidateBytes,
    candidateSha256,
    candidate,
    catalog,
    contract,
    admission,
    previousSource,
    previous,
  } = await loadAndValidatePromotionCandidate({
    candidatePath,
    stationCatalogPackPath,
    coverageContractPath,
    repositoryRoot,
    now,
  });
  const { bytes: completenessBytes, completeness } = await loadCompletenessEvidence(
    completenessPath ?? `${candidatePath}.completeness.json`,
    candidate,
    repositoryRoot,
    now,
    catalog.identity,
  );
  const { gateReceiptBytes, ledgerBytes, ledgerPath, promotionBasis } = await resolvePromotionBasisAndReceipt({
    gate,
    approvedSha256,
    approvalUrl,
    contract,
    candidate,
    candidateSha256,
    completeness,
    completenessBytes,
    previousSource,
    previous,
    now,
    fetchImpl,
    githubToken,
    repositoryRoot,
  });
  const artifactRelativePath = `tools/datapack/sources/${candidate.artifactId}.json`;
  const completenessRelativePath = `tools/datapack/sources/${candidate.artifactId}-completeness-evidence.json`;
  const artifactPath = await validateSourceOutputPath(sourceOutputDir, artifactRelativePath, repositoryRoot);
  const completenessArtifactPath = await validateSourceOutputPath(
    sourceOutputDir,
    completenessRelativePath,
    repositoryRoot,
  );
  delete admission.canonicalPackIdentity;
  admission.stationCatalogPackIdentity = catalog.identity;
  const receiptArtifactPath = gateReceiptBytes === null
    ? null
    : await validateSourceOutputPath(sourceOutputDir, itxPromotionReceiptPath(candidate.artifactId), repositoryRoot);
  await writeImmutableArtifact(artifactPath, candidateBytes, "ADMITTED_SOURCE_ARTIFACT");
  await writeImmutableArtifact(completenessArtifactPath, completenessBytes, "ADMITTED_COMPLETENESS_EVIDENCE");
  if (receiptArtifactPath !== null) await writeImmutableArtifact(receiptArtifactPath, gateReceiptBytes, "ADMITTED_PROMOTION_GATE_RECEIPT");
  if (ledgerBytes !== null && ledgerPath !== null) {
    await mkdir(path.dirname(ledgerPath), { recursive: true });
    const ledgerTempPath = `${ledgerPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(ledgerTempPath, ledgerBytes, { flag: "wx", mode: 0o644 });
      await rename(ledgerTempPath, ledgerPath);
    } finally {
      await unlink(ledgerTempPath).catch((error) => {
        if (error?.code !== "ENOENT") throw error;
      });
    }
  }
  contract.sourceTimetableArtifact = {
    status: "ADMITTED",
    admissionEligible: true,
    artifactId: candidate.artifactId,
    artifactPath: artifactRelativePath,
    sha256: candidateSha256,
    completenessEvidencePath: completenessRelativePath,
    completenessEvidenceSha256: sha256(completenessBytes),
    schemaVersion: 1,
    freshUntil: candidate.freshUntil,
    policyVersion: "itx-snapshot-anomaly-v1",
    promotion: {
      mode: gate === null ? ITX_PROMOTION_MODE_OWNER_APPROVED : ITX_PROMOTION_MODE_GATE_PASSED,
      previousArtifactSha256: previous?.sha256 ?? null,
      previousArtifactPath: previous?.artifactPath ?? null,
      ...promotionBasis,
    },
  };
  contract.freshness.nextReviewAt = candidate.freshUntil;
  const contractTempPath = `${coverageContractPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(contractTempPath, `${JSON.stringify(contract, null, 2)}\n`, { flag: "wx", mode: 0o644 });
    await rename(contractTempPath, coverageContractPath);
  } finally {
    await unlink(contractTempPath).catch((error) => {
      if (error?.code !== "ENOENT") throw error;
    });
  }
  return {
    candidateSha256,
    artifactPath,
    completenessArtifactPath,
    sourceTimetableArtifact: contract.sourceTimetableArtifact,
  };
}

export const ITX_PROMOTION_GATE_POLICY_RELATIVE_PATH = "tools/datapack/itx-promotion-gate-policy.json";

export async function evaluateGateForPromotion({
  gate, candidate, candidateSha256, completeness, completenessBytes, previousSource, baselineSource, baselineSha256, repositoryRoot,
}) {
  // 정책은 호출자가 고르지 않는다. 저장소의 정책 파일만 쓴다.
  const policy = parseItxPromotionGatePolicy(JSON.parse(await readFile(
    path.join(repositoryRoot, ...ITX_PROMOTION_GATE_POLICY_RELATIVE_PATH.split("/")),
    "utf8",
  )));
  const captureBytes = await readFile(requiredString(gate?.capturePath, "gate.capturePath"));
  const capture = parseProviderResponseCapture(captureBytes);
  const replay = JSON.parse(await readFile(requiredString(gate?.replayEvidencePath, "gate.replayEvidencePath"), "utf8"));
  const receipt = evaluateItxPromotionGate({
    policy,
    candidate,
    candidateSha256,
    completeness,
    completenessSha256: sha256(completenessBytes),
    previous: previousSource,
    previousSha256: previousSource?.sourceTimetableArtifact?.sha256 ?? null,
    baseline: baselineSource ?? null,
    baselineSha256,
    capture,
    captureSha256: sha256(captureBytes),
    replay,
  });
  return { receipt, captureBytes };
}

export async function writeImmutableArtifact(artifactPath, bytes, errorPrefix) {
  try {
    await writeFile(artifactPath, bytes, { flag: "wx", mode: 0o644 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const existingStat = await lstat(artifactPath);
    if (existingStat.isSymbolicLink() || !existingStat.isFile()) {
      throw new Error(`${errorPrefix}_INVALID`);
    }
    const existingBytes = await readFile(artifactPath);
    if (!existingBytes.equals(bytes)) throw new Error(`${errorPrefix}_CONFLICT`);
  }
}
