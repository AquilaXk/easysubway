import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  addDays,
  fail,
  normalizeEvidenceReferences,
  requireNonNegativeFiniteNumber,
  requirePassingChecks,
  requirePositiveFiniteNumber,
  requirePositiveSafeInteger,
  requireResultSchema,
  requireSha256,
  sameRcIdentity,
} from "./rc-evidence-common.mjs";

export function requiredDatapackGates(
  contractGates,
  statuses,
  paths,
  identity,
  generatedAt,
  dataPackArtifactPath,
  dataPackArtifactBytes,
  requiredSourceIds,
  { resolvePath, repoRoot },
) {
  const contractIds = contractGates.map(({ id }) => id);
  const duplicateId = contractIds.find((id, index) => contractIds.indexOf(id) !== index);
  if (duplicateId) fail(`Duplicate datapack gate in contract: ${duplicateId}`);
  const knownIds = new Set(contractIds);
  for (const id of [...Object.keys(statuses), ...Object.keys(paths)]) {
    if (!knownIds.has(id)) fail(`Unknown datapack gate: ${id}`);
  }

  return contractGates.map(({ id, sourceIssue, expiresAfterDays }) => {
    validateDatapackGateContract(id, sourceIssue, expiresAfterDays);
    const status = requiredDatapackGateStatus(statuses, id);
    if (status !== "SATISFIED") {
      return {
        id, sourceIssue, status, reasonCodes: ["EVIDENCE_NOT_PROVIDED"],
        evidenceSha256: null, evaluatedAt: null, expiresAt: null, rcIdentity: identity,
      };
    }

    const evidencePath = paths[id];
    if (!evidencePath || !existsSync(resolvePath(evidencePath))) {
      fail(`SATISFIED datapack gate requires existing --datapack-gate-evidence: ${id}`);
    }
    const evidenceBytes = readFileSync(resolvePath(evidencePath));
    const evidence = JSON.parse(evidenceBytes);
    if (evidence.schemaVersion !== 1) {
      fail(`SATISFIED datapack gate has unsupported schemaVersion: ${id}`);
    }
    if (evidence.gateId !== id || evidence.sourceIssue !== sourceIssue || evidence.status !== "SATISFIED") {
      fail(`SATISFIED datapack gate identity mismatch: ${id}`);
    }
    if (!sameRcIdentity(evidence.rcIdentity, identity)) {
      fail(`SATISFIED datapack gate RC identity mismatch: ${id}`);
    }
    if (!Array.isArray(evidence.reasonCodes) || evidence.reasonCodes.some((reason) => typeof reason !== "string")) {
      fail(`SATISFIED datapack gate reasonCodes must be a string array: ${id}`);
    }
    if (evidence.reasonCodes.length > 0) {
      fail(`SATISFIED datapack gate reasonCodes must be empty: ${id}`);
    }
    const evaluatedAt = evidence.evidenceValidity?.evaluatedAt;
    const expiresAt = evidence.evidenceValidity?.expiresAt;
    if (
      !Number.isFinite(Date.parse(evaluatedAt))
      || !Number.isFinite(Date.parse(expiresAt))
      || Date.parse(evaluatedAt) > Date.parse(generatedAt)
      || Date.parse(expiresAt) < Date.parse(generatedAt)
      || Date.parse(expiresAt) < Date.parse(evaluatedAt)
    ) {
      fail(`SATISFIED datapack gate has invalid, future, or expired evidenceValidity: ${id}`);
    }
    if (Date.parse(expiresAt) > Date.parse(addDays(evaluatedAt, expiresAfterDays))) {
      fail(`SATISFIED datapack gate exceeds the ${expiresAfterDays}-day evidence lifetime: ${id}`);
    }
    const normalized = {
      id, sourceIssue, status,
      reasonCodes: [...evidence.reasonCodes].sort(codepointCompare),
      evidenceSha256: createHash("sha256").update(evidenceBytes).digest("hex"),
      evaluatedAt: new Date(evaluatedAt).toISOString(), expiresAt: new Date(expiresAt).toISOString(),
      rcIdentity: identity,
    };
    if (["source_admission", "source_governance", "freshness_conditional_publish"].includes(id)) {
      if (!/^[a-f0-9]{64}$/.test(evidence.snapshotSetIdentity ?? "")) {
        fail(`SATISFIED source datapack gate requires snapshotSetIdentity: ${id}`);
      }
      if (evidence.snapshotSetIdentity !== identity.sourceSnapshotSetHash) {
        fail(`source datapack gate snapshotSetIdentity does not match RC sourceSnapshotSetHash: ${id}`);
      }
      normalized.snapshotSetIdentity = evidence.snapshotSetIdentity;
    }
    if (id === "source_governance") {
      normalized.sourceInventory = normalizeSourceInventory(
        evidence.sourceInventory,
        generatedAt,
        expiresAt,
        requiredSourceIds,
      );
    }
    const gateResult = normalizeDatapackGateResult(
      id,
      evidence,
      identity,
      dataPackArtifactPath,
      dataPackArtifactBytes,
      repoRoot,
    );
    if (gateResult) normalized.gateResult = gateResult;
    return normalized;
  });
}

export function validateDatapackGateContract(id, sourceIssue, expiresAfterDays) {
  if (!id || !Number.isInteger(sourceIssue) || !Number.isInteger(expiresAfterDays) || expiresAfterDays <= 0) {
    fail(`Invalid datapack gate contract entry: ${id ?? "<missing>"}`);
  }
}

export function requiredDatapackGateStatus(statuses, id) {
  const status = statuses[id] ?? "BLOCKED_EXTERNAL";
  if (!["SATISFIED", "BLOCKED_EXTERNAL"].includes(status)) {
    fail(`Invalid datapack gate status for ${id}: ${status}`);
  }
  return status;
}

export function normalizeDatapackGateResult(
  id,
  evidence,
  identity,
  dataPackArtifactPath,
  dataPackArtifactBytes,
  repoRoot,
) {
  if (["source_admission", "source_governance", "freshness_conditional_publish"].includes(id)) {
    return normalizeSourceGateResult(id, evidence.result, evidence.snapshotSetIdentity);
  }
  if (id === "rollback_rescue") return normalizeRollbackRescueResult(evidence.result, identity);
  if (id === "device_performance") {
    return normalizeDevicePerformanceResult(
      evidence.result,
      identity,
      dataPackArtifactPath,
      dataPackArtifactBytes,
      repoRoot,
    );
  }
  if (id === "callback_reconciliation") {
    return normalizeCallbackReconciliationResult(evidence.result, identity);
  }
  return null;
}

export function normalizeSourceGateResult(gateId, result, snapshotSetIdentity) {
  const requiredChecks = {
    source_admission: ["schemaValidated", "licenseApproved", "redistributionApproved", "credentialRedacted", "snapshotLocked"],
    source_governance: ["inventoryComplete", "freshnessCurrent", "retentionPolicyCurrent", "rawPurgeAccounted", "credentialsRedacted"],
    freshness_conditional_publish: ["freshnessValidated", "materialChangeClassified", "approvalPolicyApplied", "monotonicSequenceVerified", "noChangeHandled"],
  };
  requireResultSchema(result, gateId);
  if (result.snapshotSetIdentity !== snapshotSetIdentity) {
    fail(`${gateId} result snapshotSetIdentity does not match the gate evidence`);
  }
  return {
    schemaVersion: 1, snapshotSetIdentity,
    checks: requirePassingChecks(gateId, result.checks, requiredChecks[gateId]),
    evidenceReferences: normalizeEvidenceReferences(gateId, result.evidenceReferences),
  };
}

export function normalizeRollbackRescueResult(result, identity) {
  const gateId = "rollback_rescue";
  requireResultSchema(result, gateId);
  const sequenceFields = [
    "currentReleaseSequence", "failedReleaseSequence", "catalogMaxReleaseSequence", "rescueReleaseSequence",
  ];
  for (const field of sequenceFields) requirePositiveSafeInteger(result[field], `${gateId}.${field}`);
  if (result.currentReleaseSequence !== result.failedReleaseSequence) {
    fail(`${gateId} currentReleaseSequence must equal failedReleaseSequence`);
  }
  if (result.rescueReleaseSequence <= Math.max(
    result.currentReleaseSequence,
    result.failedReleaseSequence,
    result.catalogMaxReleaseSequence,
  )) {
    fail(`${gateId} rescueReleaseSequence must exceed current, failed, and catalog maximum sequences`);
  }
  requireSha256(result.knownGoodPackSha256, `${gateId}.knownGoodPackSha256`);
  if (![identity.dataPackArtifactSha256, identity.dataPackFallbackArtifactSha256]
    .includes(result.knownGoodPackSha256)) {
    fail(`${gateId} knownGoodPackSha256 does not match the RC identity`);
  }
  requireSha256(result.failedPackSha256, `${gateId}.failedPackSha256`);
  if (result.failedPackSha256 === result.knownGoodPackSha256) {
    fail(`${gateId} failedPackSha256 must differ from knownGoodPackSha256`);
  }
  requireSha256(result.rescueManifestSha256, `${gateId}.rescueManifestSha256`);
  if (result.rescueReleaseSequence !== identity.releaseSequence
    || result.rescueManifestSha256 !== identity.dataPackManifestSha256) {
    fail(`${gateId} result does not match the RC identity`);
  }
  const checks = requirePassingChecks(gateId, result.checks, [
    "monotonicSequence", "signatureVerified", "sqliteIntegrityVerified", "immutableCatalogWritten",
    "channelManifestPublishedLast", "idempotentRetryVerified", "androidReplayRecoveryVerified",
    "productionPreservedOnFailure", "secretRedactionVerified",
  ]);
  return {
    schemaVersion: 1,
    ...Object.fromEntries(sequenceFields.map((field) => [field, result[field]])),
    knownGoodPackSha256: result.knownGoodPackSha256,
    failedPackSha256: result.failedPackSha256,
    rescueManifestSha256: result.rescueManifestSha256,
    checks,
    evidenceReferences: normalizeEvidenceReferences(gateId, result.evidenceReferences),
  };
}

export function normalizeDevicePerformanceResult(
  result,
  identity,
  dataPackArtifactPath,
  dataPackArtifactBytes,
  repoRoot,
) {
  const gateId = "device_performance";
  requireResultSchema(result, gateId);
  const profile = result.deviceProfile;
  // 실측·하드웨어 제약 상한: 최소 지원 Android 기기 RAM 프로파일(4 GiB 이하) 검증
  const MAX_LOWEST_DEVICE_RAM_BYTES = 4 * 1024 * 1024 * 1024;
  if (
    typeof profile?.model !== "string" || profile.model.trim().length === 0
    || !Number.isSafeInteger(profile.ramBytes) || profile.ramBytes <= 0 || profile.ramBytes > MAX_LOWEST_DEVICE_RAM_BYTES
    || !Number.isSafeInteger(profile.androidApiLevel) || profile.androidApiLevel <= 0
    || typeof profile.osBuild !== "string" || profile.osBuild.trim().length === 0
    || !Number.isSafeInteger(profile.repetitions) || profile.repetitions <= 0
  ) {
    fail(`${gateId} requires an exact device profile and positive repetition count`);
  }
  const artifact = result.artifact;
  requireSha256(artifact?.sha256, `${gateId}.artifact.sha256`);
  if (artifact.sha256 !== identity.dataPackArtifactSha256) {
    fail(`${gateId} artifact.sha256 does not match the RC identity`);
  }
  requirePositiveSafeInteger(artifact?.compressedBytes, `${gateId}.artifact.compressedBytes`);
  requirePositiveSafeInteger(artifact?.uncompressedBytes, `${gateId}.artifact.uncompressedBytes`);
  if (artifact.compressedBytes !== dataPackArtifactBytes) {
    fail(`${gateId} compressedBytes does not match the supplied data pack artifact`);
  }
  // 실측·출시 SLO 상한: 압축 데이터팩 250 MiB 상한
  if (artifact.compressedBytes > 250 * 1024 * 1024) {
    fail(`${gateId} compressed artifact exceeds the 250 MiB cap`);
  }
  const actualUncompressedBytes = dataPackUncompressedBytes(dataPackArtifactPath, gateId, repoRoot);
  if (artifact.uncompressedBytes !== actualUncompressedBytes) {
    fail(`${gateId} uncompressedBytes does not match the supplied data pack artifact`);
  }
  const metrics = result.metrics;
  // 실측·출시 SLO 상한: 각 데이터팩 수명주기 단계별 지연 및 최대 RSS 증가량 한도
  const metricLimits = {
    manifestFetchP95Ms: 3_000, downloadChunkIdleMaxMs: 20_000, decompressP95Ms: 30_000,
    hashSignatureP95Ms: 10_000, sqliteValidationP95Ms: 15_000, activationP95Ms: 2_000,
    peakRssIncreaseBytes: 256 * 1024 * 1024,
  };
  for (const [field, limit] of Object.entries(metricLimits)) {
    requirePositiveFiniteNumber(metrics?.[field], `${gateId}.metrics.${field}`);
    if (metrics[field] > limit) fail(`${gateId}.${field} exceeds its release SLO`);
  }
  for (const field of ["coldLoadP50Ms", "coldLoadP95Ms", "routeSearchP50Ms", "routeSearchP95Ms"]) {
    requirePositiveFiniteNumber(metrics?.[field], `${gateId}.metrics.${field}`);
  }
  if (metrics.coldLoadP95Ms < metrics.coldLoadP50Ms || metrics.routeSearchP95Ms < metrics.routeSearchP50Ms) {
    fail(`${gateId} requires P95 metrics to be greater than or equal to P50 metrics`);
  }
  for (const field of ["temporaryStorageBytes", "temporaryStorageLimitBytes"]) {
    requirePositiveSafeInteger(metrics?.[field], `${gateId}.metrics.${field}`);
  }
  const calculatedTemporaryStorageLimit = artifact.compressedBytes + (2 * artifact.uncompressedBytes);
  if (!Number.isSafeInteger(calculatedTemporaryStorageLimit)
    || metrics.temporaryStorageLimitBytes !== calculatedTemporaryStorageLimit) {
    fail(`${gateId} temporary storage limit must equal compressedBytes + 2 * uncompressedBytes`);
  }
  if (metrics.temporaryStorageBytes > metrics.temporaryStorageLimitBytes) {
    fail(`${gateId} temporary storage exceeds its calculated limit`);
  }
  const checks = requirePassingChecks(gateId, result.checks, [
    "productionTopologyArtifact", "lowestSupportedAndroidProfile", "allStageSlosPassed",
    "baselineRegressionPassed", "atomicRecoveryPassed", "rolloutBlockerConnected", "zeroCrashAnrOom",
    "zeroMainThreadStallOver700Ms", "meteredNetworkConsentVerified", "secretRedactionVerified",
  ]);
  return {
    schemaVersion: 1,
    deviceProfile: {
      model: profile.model, ramBytes: profile.ramBytes, androidApiLevel: profile.androidApiLevel,
      osBuild: profile.osBuild, repetitions: profile.repetitions,
    },
    artifact: {
      sha256: artifact.sha256, compressedBytes: artifact.compressedBytes,
      uncompressedBytes: artifact.uncompressedBytes,
    },
    metrics: Object.fromEntries([
      ...Object.keys(metricLimits),
      "coldLoadP50Ms", "coldLoadP95Ms", "routeSearchP50Ms", "routeSearchP95Ms",
      "temporaryStorageBytes", "temporaryStorageLimitBytes",
    ].map((field) => [field, metrics[field]])),
    checks,
    evidenceReferences: normalizeEvidenceReferences(gateId, result.evidenceReferences),
  };
}

export function dataPackUncompressedBytes(artifactPath, gateId, repoRoot) {
  if (!artifactPath || !existsSync(artifactPath)) {
    fail(`${gateId} requires an existing data pack artifact`);
  }
  let descriptor;
  try {
    descriptor = openSync(artifactPath, "r");
    // 보안 예산 상한: 바이트 수 텍스트 응답 64 KiB
    const output = execFileSync(process.execPath, [
      path.join(repoRoot, "tools/release/count-gzip-uncompressed-bytes.mjs"),
    ], { encoding: "utf8", maxBuffer: 64 * 1024, stdio: [descriptor, "pipe", "pipe"] }).trim();
    const bytes = Number(output);
    if (!/^(?:0|[1-9]\d*)$/.test(output) || !Number.isSafeInteger(bytes)) throw new Error("invalid byte count");
    return bytes;
  } catch {
    fail(`${gateId} data pack artifact must be valid gzip data`);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function normalizeCallbackReconciliationResult(result, identity) {
  const gateId = "callback_reconciliation";
  requireResultSchema(result, gateId);
  const delivery = result.deliveryIdentity;
  if (
    typeof delivery?.releaseRequestId !== "string" || delivery.releaseRequestId.trim().length === 0
    || !Number.isSafeInteger(delivery.releaseSequence) || delivery.releaseSequence <= 0
  ) {
    fail(`${gateId} requires releaseRequestId and a positive releaseSequence`);
  }
  requireSha256(delivery.manifestSha256, `${gateId}.deliveryIdentity.manifestSha256`);
  requireSha256(delivery.idempotencyKeySha256, `${gateId}.deliveryIdentity.idempotencyKeySha256`);
  if (delivery.manifestSha256 !== identity.dataPackManifestSha256) {
    fail(`${gateId} manifestSha256 does not match the RC identity`);
  }
  if (String(delivery.releaseSequence) !== String(identity.releaseSequence)) {
    fail(`${gateId} releaseSequence does not match the RC identity`);
  }
  const expectedIdempotencyKeySha256 = createHash("sha256")
    .update(`${delivery.releaseRequestId}:${delivery.releaseSequence}:${delivery.manifestSha256}`)
    .digest("hex");
  if (delivery.idempotencyKeySha256 !== expectedIdempotencyKeySha256) {
    fail(`${gateId} idempotencyKeySha256 does not match the delivery identity`);
  }
  requireNonNegativeFiniteNumber(result.metrics?.controlPlaneConvergenceP95Ms, `${gateId}.metrics.controlPlaneConvergenceP95Ms`);
  requireNonNegativeFiniteNumber(result.metrics?.terminalDispositionMaxMs, `${gateId}.metrics.terminalDispositionMaxMs`);
  // 실측·출시 SLO 상한: 컨트롤 플레인 수렴 10분, 최종 종결 70분
  if (result.metrics.controlPlaneConvergenceP95Ms > 10 * 60 * 1_000) {
    fail(`${gateId} control-plane convergence P95 exceeds 10 minutes`);
  }
  if (result.metrics.terminalDispositionMaxMs > 70 * 60 * 1_000) {
    fail(`${gateId} terminal disposition exceeds 70 minutes`);
  }
  const checks = requirePassingChecks(gateId, result.checks, [
    "boundedRetryConverged", "independentReconciliationConverged", "duplicateSingleApply",
    "concurrentSingleApply", "identityMismatchDeadLetter", "invalidSignatureDeadLetter",
    "missingRequestDeadLetter", "rolloutCappedUntilConfirmed", "secretRedactionVerified", "manualRepairAudited",
  ]);
  return {
    schemaVersion: 1,
    deliveryIdentity: {
      releaseRequestId: delivery.releaseRequestId, releaseSequence: delivery.releaseSequence,
      manifestSha256: delivery.manifestSha256,
      idempotencyKeySha256: delivery.idempotencyKeySha256,
    },
    metrics: {
      controlPlaneConvergenceP95Ms: result.metrics.controlPlaneConvergenceP95Ms,
      terminalDispositionMaxMs: result.metrics.terminalDispositionMaxMs,
    },
    checks,
    evidenceReferences: normalizeEvidenceReferences(gateId, result.evidenceReferences),
  };
}

export function normalizeSourceInventory(inventory, generatedAt, gateExpiresAt, requiredSourceIds) {
  const requiredStatuses = ["APPROVED", "REVIEW_REQUIRED", "BLOCKED", "EXPIRED"];
  const inventoryAsOfMillis = Date.parse(inventory?.inventoryAsOf);
  if (!Number.isFinite(inventoryAsOfMillis) || inventoryAsOfMillis > Date.parse(generatedAt)) {
    fail("source governance evidence requires sourceInventory.inventoryAsOf");
  }
  if (!Array.isArray(inventory.entries) || inventory.entries.length === 0) {
    fail("source governance evidence requires current sourceInventory.entries");
  }
  if (inventory.entries.some((entry) => Date.parse(entry?.evaluatedAt) > Date.parse(inventory.inventoryAsOf))) {
    fail("sourceInventory.inventoryAsOf must cover child evidence");
  }
  const sourceIds = new Set();
  const entries = inventory.entries.map((entry) => {
    if (
      typeof entry?.sourceId !== "string"
      || entry.sourceId.length === 0
      || sourceIds.has(entry.sourceId)
      || !requiredStatuses.includes(entry.status)
      || !Number.isInteger(entry.producerVersion)
      || entry.producerVersion <= 0
      || !/^[a-f0-9]{64}$/.test(entry.evidenceSha256 ?? "")
      || !Number.isFinite(Date.parse(entry.evaluatedAt))
      || !Number.isFinite(Date.parse(entry.expiresAt))
      || Date.parse(entry.evaluatedAt) > Date.parse(generatedAt)
      || Date.parse(entry.expiresAt) < Date.parse(entry.evaluatedAt)
      || Date.parse(entry.expiresAt) < Date.parse(gateExpiresAt)
      || (entry.status === "EXPIRED") !== (Date.parse(entry.expiresAt) < Date.parse(generatedAt))
    ) {
      fail("source governance evidence has invalid, duplicate, stale, or contradictory sourceInventory.entries");
    }
    sourceIds.add(entry.sourceId);
    return {
      sourceId: entry.sourceId, status: entry.status, producerVersion: entry.producerVersion,
      evidenceSha256: entry.evidenceSha256, evaluatedAt: new Date(entry.evaluatedAt).toISOString(),
      expiresAt: new Date(entry.expiresAt).toISOString(),
    };
  }).sort((left, right) => codepointCompare(left.sourceId, right.sourceId));
  const statusCounts = Object.fromEntries(requiredStatuses.map((status) => (
    [status, entries.filter((entry) => entry.status === status).length]
  )));
  const latestChildEvidenceMillis = Math.max(...entries.map(({ evaluatedAt }) => Date.parse(evaluatedAt)));
  if (inventoryAsOfMillis !== latestChildEvidenceMillis) {
    fail("sourceInventory.inventoryAsOf must equal the latest child evidence evaluatedAt");
  }
  if (
    !Array.isArray(requiredSourceIds)
    || requiredSourceIds.length === 0
    || new Set(requiredSourceIds).size !== requiredSourceIds.length
    || requiredSourceIds.some((sourceId) => typeof sourceId !== "string" || !sourceIds.has(sourceId))
  ) {
    fail("source governance inventory must include every required production source");
  }
  if (statusCounts.REVIEW_REQUIRED + statusCounts.BLOCKED + statusCounts.EXPIRED > 0) {
    fail("SATISFIED source governance requires every current inventory entry to be APPROVED");
  }
  if (
    !inventory?.statusCounts
    || Object.keys(inventory.statusCounts).sort(codepointCompare).join(",")
      !== [...requiredStatuses].sort(codepointCompare).join(",")
    || requiredStatuses.some((status) => inventory.statusCounts[status] !== statusCounts[status])
  ) {
    fail("source governance evidence statusCounts must match current sourceInventory.entries");
  }
  return { inventoryAsOf: new Date(inventory.inventoryAsOf).toISOString(), statusCounts, entries };
}

export function buildSourceInventory(gates, generatedAt, producerVersion) {
  const sourceGateIds = ["source_admission", "source_governance", "freshness_conditional_publish"];
  const sourceGates = sourceGateIds.map((id) => gates.find((gate) => gate.id === id));
  if (sourceGates.some((gate) => gate?.status !== "SATISFIED")) return null;
  const snapshotSetIdentity = sourceGates[0].snapshotSetIdentity;
  if (sourceGates.some((gate) => gate.snapshotSetIdentity !== snapshotSetIdentity)) {
    fail("SATISFIED source datapack gates have mixed snapshotSetIdentity");
  }
  const governance = sourceGates.find(({ id }) => id === "source_governance");
  const inventoryAsOfMillis = Date.parse(governance.sourceInventory.inventoryAsOf);
  const latestEvidenceMillis = Math.max(...sourceGates.map(({ evaluatedAt }) => Date.parse(evaluatedAt)));
  if (inventoryAsOfMillis !== latestEvidenceMillis || inventoryAsOfMillis > Date.parse(generatedAt)) {
    fail("sourceInventory.inventoryAsOf must equal the latest source gate evidence and not be in the future");
  }
  return {
    inventoryAsOf: new Date(inventoryAsOfMillis).toISOString(),
    generatedAt,
    producerVersion,
    statusCounts: Object.fromEntries(
      ["APPROVED", "REVIEW_REQUIRED", "BLOCKED", "EXPIRED"]
        .map((status) => [status, governance.sourceInventory.statusCounts[status]]),
    ),
    entries: governance.sourceInventory.entries,
    snapshotSetIdentity,
  };
}
