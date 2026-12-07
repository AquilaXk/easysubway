import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import {
  addDays,
  fail,
  normalizeEvidenceReferences,
  readJsonIfExists,
  requirePassingChecks,
  requireResultSchema,
  sameRcIdentity,
  sha256FileIfExists,
} from "./rc-evidence-common.mjs";

export function projectRcEvidenceContract(contract) {
  const sourceIssue = (issueRef) => {
    const match = typeof issueRef === "string" && issueRef.match(/^AquilaXk\/easysubway#([1-9][0-9]*)$/);
    if (!match) fail(`Invalid EasySubway issue reference: ${issueRef}`);
    return Number(match[1]);
  };
  return {
    ...contract,
    issue: sourceIssue(contract?.issueRef),
    parentIssues: contract.parentIssueRefs.map(sourceIssue),
    linkedEvidenceIssues: contract.linkedEvidenceIssueRefs.map(sourceIssue),
    phaseConsumers: Object.fromEntries(
      Object.entries(contract.phaseConsumers ?? {}).map(([phase, issueRefs]) => [phase, issueRefs.map(sourceIssue)]),
    ),
    requiredFinalFragmentIssues: contract.requiredFinalFragmentIssueRefs.map(sourceIssue),
    activeBlockerIssues: contract.activeBlockerIssueRefs.map(sourceIssue),
    requiredEvidenceEntryFields: contract.requiredEvidenceEntryFields.map(
      (field) => (field === "issueRef" ? "sourceIssue" : field),
    ),
    requiredEvidenceEntries: contract.requiredEvidenceEntries.map(({ issueRef, ...entry }) => ({
      ...entry, sourceIssue: sourceIssue(issueRef),
    })),
    requiredDatapackGates: contract.requiredDatapackGates.map(({ issueRef, ...gate }) => ({
      ...gate, sourceIssue: sourceIssue(issueRef),
    })),
  };
}

export function validateCandidateContext(candidate, expected) {
  if (
    candidate?.schemaVersion !== 1
    || candidate.phase !== "CANDIDATE"
    || candidate.producerVersion !== expected.producerVersion
    || Object.hasOwn(candidate, "readiness")
    || Object.hasOwn(candidate, "decision")
    || Object.hasOwn(candidate, "summaryArtifactDigest")
    || Object.hasOwn(candidate, "finalReleaseIdentity")
  ) {
    fail("--candidate-context must be a CANDIDATE artifact without readiness or decision fields");
  }
  if (!sameRcIdentity(candidate.releaseCandidateIdentity, expected.releaseCandidateIdentity)) {
    fail("FINAL releaseCandidateIdentity does not match --candidate-context");
  }
  for (const field of ["requiredGateStatuses", "requiredEvidenceEntries", "requiredDatapackGates", "consumerIssues"]) {
    if (JSON.stringify(candidate[field]) !== JSON.stringify(expected[field])) {
      fail(`--candidate-context ${field} does not match the current contract`);
    }
  }
}

export function validateIssueDag(activeBlockerIssues, states) {
  const duplicateIssue = activeBlockerIssues.find(
    (issue, index) => activeBlockerIssues.indexOf(issue) !== index,
  );
  if (duplicateIssue !== undefined) fail(`Duplicate active blocker issue in contract: ${duplicateIssue}`);
  if (activeBlockerIssues.some((issue) => !Number.isInteger(issue) || issue <= 0)) {
    fail("activeBlockerIssues must contain positive issue numbers");
  }
  for (const [issue, state] of Object.entries(states)) {
    if (!/^[1-9]\d*$/.test(issue) || !["OPEN", "CLOSED"].includes(state)) {
      fail(`Invalid issue state: ${issue}=${state}`);
    }
  }
  for (const issue of activeBlockerIssues) {
    if (states[issue] === "CLOSED") {
      fail(`Closed issue is still referenced as an active blocker: ${issue}`);
    }
  }
}

export function requiredGateEntries(
  requiredIds,
  requiredChecksById,
  provided,
  paths,
  identity,
  generatedAt,
  validationContext,
  resolvePath,
) {
  if (
    Object.keys(requiredChecksById).sort(codepointCompare).join(",")
      !== [...requiredIds].sort(codepointCompare).join(",")
    || requiredIds.some((id) => !Array.isArray(requiredChecksById[id]) || requiredChecksById[id].length === 0)
  ) {
    fail("requiredGateChecks must exactly cover requiredGateStatuses");
  }
  const duplicateId = requiredIds.find((id, index) => requiredIds.indexOf(id) !== index);
  if (duplicateId) fail(`Duplicate required gate status in contract: ${duplicateId}`);
  const knownIds = new Set(requiredIds);
  for (const id of [...Object.keys(provided), ...Object.keys(paths)]) {
    if (!knownIds.has(id)) fail(`Unknown gate status: ${id}`);
  }
  return requiredIds.map((id) => {
    const status = provided[id] ?? "BLOCKED_EXTERNAL";
    if (!["SATISFIED", "BLOCKED_EXTERNAL"].includes(status)) {
      fail(`Invalid gate status for ${id}: ${status}`);
    }
    if (status !== "SATISFIED") {
      return {
        id, status, reasonCodes: ["EVIDENCE_NOT_PROVIDED"],
        evidenceSha256: null, evaluatedAt: null, expiresAt: null, rcIdentity: identity,
      };
    }
    const evidencePath = paths[id];
    if (!evidencePath || !existsSync(resolvePath(evidencePath))) {
      fail(`SATISFIED gate requires existing --gate-evidence: ${id}`);
    }
    const evidenceBytes = readFileSync(resolvePath(evidencePath));
    const evidence = JSON.parse(evidenceBytes);
    const canonicalEnvelope = evidence.schemaVersion === 1
      && evidence.gateId === id
      && evidence.status === "SATISFIED"
      && Array.isArray(evidence.reasonCodes)
      && evidence.reasonCodes.length === 0
      && sameRcIdentity(evidence.rcIdentity, identity);
    if (!canonicalEnvelope && id !== "postLaunchOperations") {
      fail(`SATISFIED gate evidence identity or status mismatch: ${id}`);
    }
    if (id === "postLaunchOperations") {
      validateSatisfiedEvidence("post_launch_operations", 1019, evidencePath, generatedAt, validationContext, undefined, resolvePath);
    } else {
      requireResultSchema(evidence.result, id);
      requirePassingChecks(id, evidence.result.checks, requiredChecksById[id]);
      normalizeEvidenceReferences(id, evidence.result.evidenceReferences);
    }
    const evaluatedAt = evidence.evidenceValidity?.evaluatedAt ?? evidence.evidenceValidity?.testedAt;
    const expiresAt = evidence.evidenceValidity?.expiresAt ?? evidence.evidenceValidity?.expiresWhen;
    if (
      !Number.isFinite(Date.parse(evaluatedAt))
      || !Number.isFinite(Date.parse(expiresAt))
      || Date.parse(evaluatedAt) > Date.parse(generatedAt)
      || Date.parse(expiresAt) < Date.parse(generatedAt)
      || Date.parse(expiresAt) < Date.parse(evaluatedAt)
      || Date.parse(expiresAt) > Date.parse(addDays(evaluatedAt, 14))
    ) {
      fail(`SATISFIED gate has invalid, future, expired, or overlong evidenceValidity: ${id}`);
    }
    return {
      id, status, reasonCodes: [],
      evidenceSha256: createHash("sha256").update(evidenceBytes).digest("hex"),
      evaluatedAt: new Date(evaluatedAt).toISOString(), expiresAt: new Date(expiresAt).toISOString(),
      rcIdentity: identity,
    };
  });
}

export function requiredEvidenceEntries(
  baseTestedAt,
  rootPath,
  device,
  androidVersion,
  statuses,
  paths,
  generatedAt,
  contractEntries,
  validationContext,
  resolvePath,
) {
  const knownIds = new Set(contractEntries.map(({ id }) => id));
  for (const id of [...Object.keys(statuses), ...Object.keys(paths)]) {
    if (!knownIds.has(id)) fail(`Unknown evidence entry: ${id}`);
  }
  for (const [id, status] of Object.entries(statuses)) {
    if (!["SATISFIED", "BLOCKED_EXTERNAL", "PENDING_LOCAL_EVIDENCE"].includes(status)) {
      fail(`Invalid evidence status for ${id}: ${status}`);
    }
    if (status === "SATISFIED" && !paths[id]) {
      fail(`SATISFIED evidence entry requires --evidence-path: ${id}`);
    }
    if (status === "SATISFIED" && !existsSync(resolvePath(paths[id]))) {
      fail(`SATISFIED evidence path does not exist for ${id}: ${paths[id]}`);
    }
  }
  return contractEntries.map(({ id, sourceIssue, expiresAfterDays, requiredChecks }) => {
    if (!id || !Number.isInteger(sourceIssue) || !Number.isInteger(expiresAfterDays) || expiresAfterDays <= 0) {
      fail(`Invalid RC evidence contract entry: ${id ?? "<missing>"}`);
    }
    const evidencePaths = [`${rootPath}${id}/`];
    if (paths[id]) evidencePaths.push(paths[id]);
    const evidenceBytes = statuses[id] === "SATISFIED" ? readFileSync(resolvePath(paths[id])) : null;
    const evidence = evidenceBytes ? JSON.parse(evidenceBytes) : null;
    if (statuses[id] === "SATISFIED" && (
      evidence?.evidenceValidity?.testedAt === undefined
      || evidence?.evidenceValidity?.expiresWhen === undefined
    )) {
      fail(`SATISFIED evidence entry requires evidenceValidity.testedAt and evidenceValidity.expiresWhen: ${id}`);
    }
    const evidenceTestedAt = evidence?.evidenceValidity?.testedAt ?? baseTestedAt;
    const evidenceExpiresWhen = evidence?.evidenceValidity?.expiresWhen ?? addDays(baseTestedAt, expiresAfterDays);
    const maxEvidenceExpiresWhen = addDays(evidenceTestedAt, expiresAfterDays);
    if (statuses[id] === "SATISFIED" && (
      !Number.isFinite(Date.parse(evidenceTestedAt))
      || !Number.isFinite(Date.parse(evidenceExpiresWhen))
      || Date.parse(evidenceTestedAt) > Date.parse(generatedAt)
      || Date.parse(evidenceExpiresWhen) < Date.parse(generatedAt)
      || Date.parse(evidenceExpiresWhen) < Date.parse(baseTestedAt)
      || Date.parse(evidenceExpiresWhen) < Date.parse(evidenceTestedAt)
    )) {
      fail(`SATISFIED evidence entry has invalid, future, or expired evidenceValidity: ${id}`);
    }
    if (statuses[id] === "SATISFIED" && Date.parse(evidenceExpiresWhen) > Date.parse(maxEvidenceExpiresWhen)) {
      fail(`SATISFIED evidence entry exceeds the ${expiresAfterDays}-day evidence lifetime: ${id}`);
    }
    if (statuses[id] === "SATISFIED") {
      validateSatisfiedEvidence(id, sourceIssue, paths[id], generatedAt, validationContext, requiredChecks, resolvePath);
    }
    return {
      id, sourceIssue,
      device: device ?? "local_android_emulator",
      androidVersion: androidVersion ?? "android-15-or-16",
      testedAt: evidenceTestedAt, evidencePaths,
      evidenceSha256: evidenceBytes
        ? createHash("sha256").update(evidenceBytes).digest("hex")
        : null,
      expiresWhen: evidenceExpiresWhen, status: statuses[id] ?? "PENDING_LOCAL_EVIDENCE",
    };
  });
}

export function readIdentityLinkage(evidencePath, identity, identityMatrix, generatedAt, resolvePath) {
  if (!evidencePath) {
    return {
      status: "BLOCKED_EXTERNAL", reasonCodes: ["EVIDENCE_NOT_PROVIDED"],
      evidenceSha256: null, evaluatedAt: null, expiresAt: null, sharedIdentity: null,
    };
  }
  const resolved = resolvePath(evidencePath);
  if (!existsSync(resolved)) fail("--identity-linkage-evidence path does not exist");
  const evidenceBytes = readFileSync(resolved);
  const evidence = JSON.parse(evidenceBytes);
  if (
    evidence.schemaVersion !== 1
    || evidence.status !== "SATISFIED"
    || !Array.isArray(evidence.reasonCodes)
    || evidence.reasonCodes.length > 0
  ) {
    fail("identity linkage evidence must be schemaVersion 1 SATISFIED with empty reasonCodes");
  }
  if (!sameRcIdentity(evidence.rcIdentity, identity)) {
    fail("identity linkage evidence RC identity mismatch");
  }
  const evaluatedAt = evidence.evidenceValidity?.evaluatedAt;
  const expiresAt = evidence.evidenceValidity?.expiresAt;
  if (
    !Number.isFinite(Date.parse(evaluatedAt))
    || !Number.isFinite(Date.parse(expiresAt))
    || Date.parse(evaluatedAt) > Date.parse(generatedAt)
    || Date.parse(expiresAt) < Date.parse(generatedAt)
    || Date.parse(expiresAt) > Date.parse(addDays(evaluatedAt, 14))
  ) {
    fail("identity linkage evidence has invalid, future, expired, or overlong evidenceValidity");
  }
  const artifactNames = ["sourceTimetableArtifact", "serverTimetableSnapshot", "mobileTopologyPack"];
  const requiredFields = identityMatrix.requiredSharedFields;
  if (!Array.isArray(requiredFields) || requiredFields.length === 0) {
    fail("identity linkage matrix requires shared fields");
  }
  const artifacts = artifactNames.map((name) => [name, evidence[name]]);
  const artifactIds = new Set();
  for (const [name, artifact] of artifacts) {
    if (
      typeof artifact?.artifactId !== "string"
      || artifact.artifactId.length === 0
      || !/^[a-f0-9]{64}$/.test(artifact.sha256 ?? "")
      || !Number.isFinite(Date.parse(artifact.freshUntil))
      || Date.parse(artifact.freshUntil) < Date.parse(generatedAt)
    ) {
      fail(`identity linkage has invalid or expired ${name}`);
    }
    if (Date.parse(artifact.freshUntil) < Date.parse(expiresAt)) {
      fail(`identity linkage freshness does not cover evidence expiry: ${name}`);
    }
    if (name === "mobileTopologyPack" && artifact.sha256 !== identity.dataPackArtifactSha256) {
      fail("mobileTopologyPack sha256 does not match the RC data pack artifact");
    }
    artifact.identity = normalizeArtifactIdentity(name, artifact.identity, requiredFields);
    artifactIds.add(artifact.artifactId);
  }
  if (artifactIds.size !== artifactNames.length) fail("identity linkage artifactId values must be distinct");
  const sharedIdentity = Object.fromEntries(requiredFields.map((field) => {
    const value = artifacts[0][1].identity?.[field];
    if (!validSharedIdentityField(field, value)) {
      fail(`identity linkage has missing or invalid shared field: ${field}`);
    }
    if (artifacts.some(([, artifact]) => artifact.identity?.[field] !== value)) {
      fail(`identity linkage shared field mismatch: ${field}`);
    }
    return [field, value];
  }));
  return {
    status: "SATISFIED", reasonCodes: [],
    evidenceSha256: createHash("sha256").update(evidenceBytes).digest("hex"),
    evaluatedAt: new Date(evaluatedAt).toISOString(), expiresAt: new Date(expiresAt).toISOString(), sharedIdentity,
    ...Object.fromEntries(artifacts.map(([name, artifact]) => [name, {
      artifactId: artifact.artifactId, sha256: artifact.sha256,
      freshUntil: new Date(artifact.freshUntil).toISOString(),
      identity: artifact.identity,
    }])),
  };
}

export function normalizeArtifactIdentity(name, identity, requiredFields) {
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) {
    fail(`identity linkage has invalid ${name}.identity`);
  }
  const entries = Object.entries(identity).sort(([left], [right]) => codepointCompare(left, right));
  const allowedFields = new Set(requiredFields);
  if (
    entries.length === 0
    || entries.some(([key, value]) => (
      !allowedFields.has(key)
      || !/^[A-Za-z][A-Za-z0-9]*$/.test(key)
      || /(secret|token|credential|password|privatekey)/i.test(key)
      || !["string", "number", "boolean"].includes(typeof value)
      || (typeof value === "string" && value.trim().length === 0)
      || (typeof value === "number" && !Number.isFinite(value))
    ))
  ) {
    fail(`identity linkage has unsafe or non-scalar ${name}.identity`);
  }
  return Object.fromEntries(requiredFields.map((field) => [field, identity[field]]));
}

export function validSharedIdentityField(field, value) {
  return field === "schemaVersion"
    ? Number.isSafeInteger(value) && value > 0
    : typeof value === "string" && value.trim().length > 0;
}

export function validateSatisfiedEvidence(id, sourceIssue, evidencePath, generatedAt, context, requiredChecks, resolvePath) {
  const evidence = readJsonIfExists(resolvePath(evidencePath));
  if (id === "post_launch_operations") {
    validatePostLaunchOperationsEvidence(evidencePath, generatedAt, context, resolvePath);
    return;
  }
  if (!(
    evidence?.schemaVersion === 1
    && evidence?.evidenceId === id
    && evidence?.sourceIssue === sourceIssue
    && evidence?.status === "SATISFIED"
    && Array.isArray(evidence?.reasonCodes)
    && evidence.reasonCodes.length === 0
    && sameRcIdentity(evidence?.rcIdentity, context.identity)
  )) {
    fail(`SATISFIED evidence entry failed canonical envelope validation: ${id}`);
  }
  if (id === "abuse_penetration_rehearsal") {
    if (typeof evidence.canonicalSummaryPath !== "string" || evidence.canonicalSummaryPath.length === 0) {
      fail(`${id} requires an existing canonicalSummaryPath`);
    }
    const canonicalSummaryPath = resolvePath(evidence.canonicalSummaryPath);
    if (!existsSync(canonicalSummaryPath)) {
      fail(`${id} requires an existing canonicalSummaryPath`);
    }
    const canonicalSummarySha256 = sha256FileIfExists(canonicalSummaryPath, resolvePath);
    if (evidence.canonicalSummarySha256 !== canonicalSummarySha256) {
      fail(`${id} canonicalSummarySha256 mismatch`);
    }
    runCanonicalValidator(id, context.repoRoot, [
      path.join(context.repoRoot, "tools/security/validate-abuse-penetration-summary.mjs"),
      "--summary",
      canonicalSummaryPath,
      "--require-pass",
    ]);
    validateAbuseSummaryIdentity(canonicalSummaryPath, context);
    return;
  }
  if (!Array.isArray(requiredChecks) || requiredChecks.length === 0) {
    fail(`SATISFIED evidence entry has no canonical validator or required checks: ${id}`);
  }
  requireResultSchema(evidence.result, id);
  requirePassingChecks(id, evidence.result.checks, requiredChecks);
  normalizeEvidenceReferences(id, evidence.result.evidenceReferences);
}

export function validateAbuseSummaryIdentity(summaryPath, context) {
  const summaryIdentity = readJsonIfExists(summaryPath)?.artifactIdentity;
  const identity = context.identity;
  const baseMatches = summaryIdentity
    && summaryIdentity.gitSha === identity.gitSha
    && String(summaryIdentity.versionCode) === String(identity.versionCode)
    && summaryIdentity.androidApplicationId === context.androidApplicationId
    && summaryIdentity.dataPackManifestSha256 === identity.dataPackManifestSha256
    && summaryIdentity.aabSha256 === identity.aabSha256;
  const backendFields = ["backendImageDigest", "backendArtifactSha256"];
  const backendMatches = backendFields.some((field) => (
    typeof identity[field] === "string"
    && identity[field].length > 0
    && summaryIdentity?.[field] === identity[field]
  )) && backendFields.every((field) => (
    summaryIdentity?.[field] === undefined || summaryIdentity[field] === identity[field]
  ));
  if (!baseMatches || !backendMatches) {
    fail("abuse_penetration_rehearsal canonical summary RC identity mismatch");
  }
}

export function validatePostLaunchOperationsEvidence(evidencePath, generatedAt, context, resolvePath) {
  const validationDir = mkdtempSync(path.join(tmpdir(), "easysubway-rc-evidence-validation-"));
  const rcManifestPath = path.join(validationDir, "rc-evidence-manifest.json");
  writeFileSync(rcManifestPath, `${JSON.stringify({
    schemaVersion: 1,
    releaseGate: "rc-evidence-manifest",
    androidApplicationId: context.androidApplicationId,
    rcIdentity: context.identity,
  }, null, 2)}\n`);
  let validationError = null;
  try {
    execFileSync(process.execPath, [
      path.join(context.repoRoot, "tools/ops/validate-operations-release-summary.mjs"),
      "--summary",
      resolvePath(evidencePath),
      "--rc-manifest",
      rcManifestPath,
      "--now",
      generatedAt,
      "--require-pass",
    ], { cwd: context.repoRoot, stdio: "pipe" });
  } catch (error) {
    validationError = error.stderr?.toString().trim() || error.message;
  } finally {
    rmSync(validationDir, { recursive: true, force: true });
  }
  if (validationError) {
    fail(`SATISFIED evidence entry failed canonical validation: post_launch_operations: ${validationError}`);
  }
}

export function runCanonicalValidator(id, repositoryRoot, validatorArgs) {
  try {
    execFileSync(process.execPath, validatorArgs, { cwd: repositoryRoot, stdio: "pipe" });
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    fail(`SATISFIED evidence entry failed canonical validation: ${id}: ${detail}`);
  }
}
