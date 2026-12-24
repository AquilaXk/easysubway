#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalScopeHash } from "../datapack/build-launch-denominator-report.mjs";
import { governedExecutionPaths } from "./validate-system-release-manifest.mjs";
import {
  RcEvidenceFailureError,
  argFrom,
  booleanArgFrom,
  fail,
  normalizeEvidenceRoot,
  normalizeReleaseSequence,
  parseArgs,
  parsePairs,
  readJsonIfExists,
  readKeyValueFileIfExists,
  sha256FileIfExists,
  writeManifest,
} from "./lib/rc-evidence-common.mjs";
import {
  readDataPackRehearsalBinding,
  readFinalDataPackReleaseDecision,
  readNationwideFinalReceipt,
  validatePrePlayUploadReadiness,
  validateProductionDataPackBinding,
} from "./lib/rc-evidence-datapack-binding.mjs";
import {
  buildSourceInventory,
  requiredDatapackGates,
} from "./lib/rc-evidence-datapack-gates.mjs";
import {
  projectRcEvidenceContract,
  readIdentityLinkage,
  requiredEvidenceEntries,
  requiredGateEntries,
  validateCandidateContext,
  validateIssueDag,
} from "./lib/rc-evidence-entries.mjs";
import {
  activeIssueBlockers,
  androidReleaseMetadataMismatchBlockers,
  datapackGateBlockers,
  evidenceBlockers,
  expectedMismatchBlockers,
  gateStatusBlockers,
  identityBlockers,
  identityLinkageBlockers,
  nationwideFinalReceiptBlockers,
  openP0Blockers,
  requiredOpenP0Count,
} from "./lib/rc-evidence-blockers.mjs";
import {
  buildSystemReleaseManifest,
  readSystemReleaseInputs,
} from "./lib/rc-evidence-system-release.mjs";

function main() {
  const args = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const resolvePath = (value) => path.resolve(cwd, value);
  const arg = (camelName, kebabName) => argFrom(args, camelName, kebabName);
  const booleanArg = (camelName, kebabName) => booleanArgFrom(args, camelName, kebabName);

  const executionRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const trustedGovernanceExecutionPaths = Object.fromEntries(
    governedExecutionPaths.map((entryPath) => (
      [entryPath, path.join(executionRepoRoot, entryPath)]
    )),
  );
  const requestedPhase = arg("phase") ?? "FINAL";
  if (!["CANDIDATE", "FINAL"].includes(requestedPhase)) {
    fail("--phase must be CANDIDATE or FINAL");
  }
  const repoRoot = resolvePath(arg("repoRoot", "repo-root") ?? ".");
  const appRoot = resolvePath(arg("appRoot", "app-root") ?? path.join(repoRoot, "apps/mobile"));
  const outputPath = args.output ? resolvePath(args.output) : null;

  if (!outputPath) {
    fail("--output is required");
  }

  const nowArg = arg("now");
  const generatedAtMillis = nowArg === undefined ? Date.now() : Date.parse(nowArg);
  if (!Number.isFinite(generatedAtMillis)) {
    fail("--now must be a valid timestamp");
  }
  const generatedAt = new Date(generatedAtMillis).toISOString();
  const testedAt = arg("testedAt", "tested-at") ?? generatedAt;
  const evidenceRoot = normalizeEvidenceRoot(
    arg("evidenceRoot", "evidence-root") ?? ".evidence/evidence/release/rc-evidence-manifest/<rc-or-run>/",
  );
  const appVersion = readFlutterVersion(path.join(appRoot, "pubspec.yaml"));
  const bundledDataManifestPath = path.join(appRoot, "assets/datapacks/index.json");
  const dataPackManifestPath = resolvePath(
    arg("dataPackManifest", "data-pack-manifest") ?? bundledDataManifestPath,
  );
  const dataPackManifest = readJsonIfExists(dataPackManifestPath);
  const dataPackArtifactArg = arg("dataPackArtifact", "data-pack-artifact");
  const dataPackArtifactPath = dataPackArtifactArg ? resolvePath(dataPackArtifactArg) : null;
  const dataPackArtifactBytes = dataPackArtifactPath && existsSync(dataPackArtifactPath)
    ? statSync(dataPackArtifactPath).size
    : null;
  const dataPackFallbackArtifactArg = arg("dataPackFallbackArtifact", "data-pack-fallback-artifact");
  const dataPackFallbackArtifactPath = dataPackFallbackArtifactArg
    ? resolvePath(dataPackFallbackArtifactArg)
    : dataPackArtifactPath;
  const dataPackFallbackArtifactBytes = dataPackFallbackArtifactPath && existsSync(dataPackFallbackArtifactPath)
    ? statSync(dataPackFallbackArtifactPath).size
    : null;
  const requestedProductionDataPackBinding = booleanArg(
    "requireProductionDataPackBinding",
    "require-production-data-pack-binding",
  );
  const requirePrePlayUploadReady = booleanArg(
    "requirePrePlayUploadReady",
    "require-pre-play-upload-ready",
  );
  const failOnBlocked = booleanArg("failOnBlocked", "fail-on-blocked");
  const dataPackReleaseDecisionPath = arg("dataPackReleaseDecision", "data-pack-release-decision");
  const requireProductionDataPackBinding = requestedProductionDataPackBinding
    || (requestedPhase === "FINAL" && Boolean(dataPackReleaseDecisionPath));
  const dataPackReleaseDecision = readFinalDataPackReleaseDecision(
    dataPackReleaseDecisionPath,
    requireProductionDataPackBinding,
    resolvePath,
  );
  const dataPackRehearsalBindingPath = arg("dataPackRehearsalBinding", "data-pack-rehearsal-binding");
  if (dataPackReleaseDecisionPath && dataPackRehearsalBindingPath) {
    fail("production decision and prelaunch rehearsal binding are mutually exclusive");
  }
  const dataPackRehearsalBinding = readDataPackRehearsalBinding(
    dataPackRehearsalBindingPath,
    dataPackManifestPath,
    dataPackManifest,
    dataPackArtifactPath,
    resolvePath,
  );
  if (
    dataPackManifest?.sourceSnapshotSetHash !== undefined
    && !/^[a-f0-9]{64}$/.test(dataPackManifest.sourceSnapshotSetHash)
  ) {
    fail("data pack manifest sourceSnapshotSetHash must be a SHA-256 digest");
  }
  const sourceSnapshotSetHash = dataPackReleaseDecision?.sourceSnapshotSetHash
    ?? dataPackRehearsalBinding?.sourceSnapshotSetHash
    ?? dataPackManifest?.sourceSnapshotSetHash
    ?? null;
  if (requireProductionDataPackBinding) {
    validateProductionDataPackBinding(
      dataPackManifest,
      dataPackManifestPath,
      dataPackArtifactPath,
      dataPackArtifactBytes,
      dataPackFallbackArtifactPath,
      dataPackFallbackArtifactBytes,
      dataPackReleaseDecision,
      generatedAtMillis,
    );
  }
  const backendIdentity = readBackendIdentity(args, resolvePath);
  const providedGateStatuses = parsePairs(arg("gateStatus", "gate-status"));
  const gateEvidencePaths = parsePairs(arg("gateEvidence", "gate-evidence"));
  const evidenceStatuses = parsePairs(arg("evidenceStatus", "evidence-status"));
  const evidencePaths = parsePairs(arg("evidencePath", "evidence-path"));
  const datapackGateStatuses = parsePairs(arg("datapackGateStatus", "datapack-gate-status"));
  const datapackGateEvidencePaths = parsePairs(arg("datapackGateEvidence", "datapack-gate-evidence"));
  const issueStates = parsePairs(arg("issueState", "issue-state"));
  const expectedValues = parsePairs(args.expect);
  const androidReleaseMetadata = readKeyValueFileIfExists(arg("androidReleaseMetadata", "android-release-metadata"), resolvePath);
  const suppliedGitSha = arg("gitSha", "git-sha");
  const verifyGithubSha = arg("verifyGithubSha", "verify-github-sha") === "true";
  const checkoutGitSha = currentGitSha(repoRoot);
  if (verifyGithubSha && (!suppliedGitSha || !process.env.GITHUB_SHA)) {
    fail("--verify-github-sha requires --git-sha and GITHUB_SHA");
  }
  if (verifyGithubSha && suppliedGitSha !== process.env.GITHUB_SHA) {
    fail("GITHUB_SHA does not match --git-sha");
  }
  const gitSha = suppliedGitSha ?? process.env.GITHUB_SHA ?? checkoutGitSha;
  if (!/^[a-f0-9]{40}$/.test(gitSha) || gitSha !== checkoutGitSha) {
    fail("--git-sha must match the current checkout HEAD");
  }
  const rcEvidenceContractPath = resolvePath(
    arg("rcEvidenceContract", "rc-evidence-contract")
      ?? path.join(repoRoot, "release/product-gates/rc-evidence-manifest-contract.json"),
  );
  const rcEvidenceContract = projectRcEvidenceContract(readJsonIfExists(rcEvidenceContractPath));
  if (!Array.isArray(rcEvidenceContract?.requiredEvidenceEntries)) {
    fail("RC evidence manifest contract with requiredEvidenceEntries is required");
  }
  if (!Array.isArray(rcEvidenceContract.requiredDatapackGates)) {
    fail("RC evidence manifest contract with requiredDatapackGates is required");
  }
  if (!Array.isArray(rcEvidenceContract.requiredGateStatuses)) {
    fail("RC evidence manifest contract with requiredGateStatuses is required");
  }
  if (!rcEvidenceContract.requiredGateChecks || typeof rcEvidenceContract.requiredGateChecks !== "object") {
    fail("RC evidence manifest contract with requiredGateChecks is required");
  }
  if (
    !rcEvidenceContract.phaseConsumers
    || !Array.isArray(rcEvidenceContract.phaseConsumers.CANDIDATE)
    || !Array.isArray(rcEvidenceContract.phaseConsumers.FINAL)
  ) {
    fail("RC evidence manifest contract with phaseConsumers is required");
  }
  if (!Array.isArray(rcEvidenceContract.requiredFinalFragmentIssues)) {
    fail("RC evidence manifest contract with requiredFinalFragmentIssues is required");
  }
  const finalFragmentEntries = rcEvidenceContract.requiredEvidenceEntries.filter(({ sourceIssue }) => (
    rcEvidenceContract.requiredFinalFragmentIssues.includes(sourceIssue)
  ));
  if (
    new Set(rcEvidenceContract.requiredFinalFragmentIssues).size !== rcEvidenceContract.requiredFinalFragmentIssues.length
    || finalFragmentEntries.length !== rcEvidenceContract.requiredFinalFragmentIssues.length
    || finalFragmentEntries.map(({ sourceIssue }) => sourceIssue).sort((left, right) => left - right).join(",")
      !== [...rcEvidenceContract.requiredFinalFragmentIssues].sort((left, right) => left - right).join(",")
  ) {
    fail("requiredFinalFragmentIssues must exactly match required evidence entries");
  }
  if (!Array.isArray(rcEvidenceContract.activeBlockerIssues)) {
    fail("RC evidence manifest contract with activeBlockerIssues is required");
  }
  validateIssueDag(rcEvidenceContract.activeBlockerIssues, issueStates);
  const launchScope = readJsonIfExists(path.join(repoRoot, "release/product-gates/production-datapack-scope.json"));
  if (!launchScope?.routingLaunchScope || !launchScope?.identityMatrix) {
    fail("production routing launch scope and identity matrix are required");
  }
  if (!launchScope?.nationwideRoadmapScope || !launchScope?.nationwideFinalLaunchScope) {
    fail("production nationwide roadmap and final launch scopes are required");
  }
  const nationwideFinalReceipt = readNationwideFinalReceipt(dataPackReleaseDecision);

  const identity = {
    gitSha,
    appVersionName: appVersion.name,
    versionCode: appVersion.code,
    aabSha256: sha256FileIfExists(args.aab, resolvePath),
    aabPayloadSha256: aabPayloadSha256IfExists(args.aab, resolvePath, repoRoot),
    bundledDataManifestSha256: sha256FileIfExists(bundledDataManifestPath, resolvePath),
    backendImageDigest: backendIdentity.backendImageDigest,
    backendArtifactSha256: backendIdentity.backendArtifactSha256,
    dataPackManifestSha256: sha256FileIfExists(dataPackManifestPath, resolvePath),
    dataPackArtifactSha256: sha256FileIfExists(dataPackArtifactPath, resolvePath),
    dataPackFallbackArtifactSha256: sha256FileIfExists(dataPackFallbackArtifactPath, resolvePath),
    sourceSnapshotSetHash,
    supportContactSetSha256: arg("supportContactSetSha256", "support-contact-set-sha256")
      ?? androidReleaseMetadata.supportContactSetSha256
      ?? null,
    releaseSequence: normalizeReleaseSequence(
      arg("releaseSequence", "release-sequence"),
      dataPackManifest?.releaseSequence,
    ),
    routeContractVersion: arg("routeContractVersion", "route-contract-version") ?? "route-map-contract-v1",
    realtimeContractVersion: arg("realtimeContractVersion", "realtime-contract-version") ?? readRealtimeContractVersion(repoRoot),
    launchScopeId: launchScope.routingLaunchScope.id,
    launchScopeSha256: canonicalScopeHash(launchScope.routingLaunchScope),
    nationwideRoadmapScopeId: nationwideFinalReceipt?.nationwideRoadmapScopeId ?? null,
    nationwideRoadmapScopeSha256: nationwideFinalReceipt?.nationwideRoadmapScopeSha256 ?? null,
    nationwideTargetsSha256: nationwideFinalReceipt?.nationwideTargetsSha256 ?? null,
    launchDenominatorDecision: nationwideFinalReceipt?.launchDenominatorDecision ?? null,
    launchDenominatorReportSha256: nationwideFinalReceipt?.launchDenominatorReportSha256 ?? null,
    nationwideFinalEvidenceBundleSha256: nationwideFinalReceipt?.releaseEvidenceBundleSha256 ?? null,
    identityLinkageMatrixSha256: canonicalScopeHash(launchScope.identityMatrix),
  };
  if (requirePrePlayUploadReady) {
    if (requestedPhase !== "FINAL") {
      fail("pre-Play upload readiness is only valid for FINAL manifests");
    }
    validatePrePlayUploadReadiness(
      identity,
      androidReleaseMetadata,
      requireProductionDataPackBinding,
      dataPackReleaseDecision,
    );
  }
  const producerVersion = 2;
  const releaseCandidateIdentity = identity;
  const candidateContext = {
    schemaVersion: 1, releaseGate: "rc-evidence-manifest", issue: 2056, producerVersion, phase: "CANDIDATE",
    applicationId: "easysubway",
    androidApplicationId: "com.easysubway.app",
    generatedAt, releaseCandidateIdentity,
    rcIdentity: releaseCandidateIdentity,
    requiredGateStatuses: [...rcEvidenceContract.requiredGateStatuses],
    requiredEvidenceEntries: rcEvidenceContract.requiredEvidenceEntries.map(({ id, sourceIssue }) => ({ id, sourceIssue })),
    requiredDatapackGates: rcEvidenceContract.requiredDatapackGates.map(({ id, sourceIssue }) => ({ id, sourceIssue })),
    consumerIssues: rcEvidenceContract.phaseConsumers.CANDIDATE,
    activeBlockerIssues: rcEvidenceContract.activeBlockerIssues,
    sourceManifests: {
      androidRcEvidenceManifest: "apps/mobile/release/android-rc-store-evidence.json",
      signedReleaseArtifactGate: "apps/mobile/release/signed-release-artifact-gate.json",
      releaseGovernanceGate: "release/product-gates/release-governance-gate.json",
      dataPackManifest: path.relative(repoRoot, dataPackManifestPath),
    },
  };

  if (requestedPhase === "CANDIDATE") {
    writeManifest(outputPath, candidateContext, "--output");
    process.exit(0);
  }

  const candidateContextPath = arg("candidateContext", "candidate-context");
  if (requestedPhase === "FINAL" && !candidateContextPath) {
    fail("FINAL phase requires --candidate-context");
  }
  if (candidateContextPath) {
    validateCandidateContext(readJsonIfExists(resolvePath(candidateContextPath)), candidateContext);
  }
  const systemReleaseInputs = arg("systemReleaseOutput", "system-release-output")
    ? readSystemReleaseInputs({
        args,
        outputPath,
        repoRoot,
        resolvePath,
        trustedGovernanceExecutionPaths,
      })
    : null;

  const gateEntries = requiredGateEntries(
    rcEvidenceContract.requiredGateStatuses, rcEvidenceContract.requiredGateChecks,
    providedGateStatuses, gateEvidencePaths, identity, generatedAt,
    { identity, repoRoot, androidApplicationId: "com.easysubway.app" },
    resolvePath,
  );
  const gateStatuses = Object.fromEntries(gateEntries.map(({ id, status }) => [id, status]));

  const evidenceEntries = requiredEvidenceEntries(
    testedAt, evidenceRoot, args.device, arg("androidVersion", "android-version"),
    evidenceStatuses, evidencePaths, generatedAt, rcEvidenceContract.requiredEvidenceEntries,
    { identity, repoRoot, androidApplicationId: "com.easysubway.app" },
    resolvePath,
  );
  const datapackGates = requiredDatapackGates(
    rcEvidenceContract.requiredDatapackGates, datapackGateStatuses, datapackGateEvidencePaths,
    identity, generatedAt, dataPackArtifactPath, dataPackArtifactBytes,
    launchScope.productionSourceSet?.requiredSourceIds,
    { resolvePath, repoRoot },
  );
  const sourceInventory = buildSourceInventory(datapackGates, generatedAt, producerVersion);
  const identityLinkage = readIdentityLinkage(
    arg("identityLinkageEvidence", "identity-linkage-evidence"), identity, launchScope.identityMatrix, generatedAt, resolvePath,
  );
  const openAndroidP0Count = requiredOpenP0Count(arg("openAndroidP0Count", "open-android-p0-count"));
  const blockers = [
    ...identityBlockers(identity),
    ...androidReleaseMetadataMismatchBlockers(identity, androidReleaseMetadata),
    ...expectedMismatchBlockers(identity, expectedValues),
    ...gateStatusBlockers(gateStatuses),
    ...openP0Blockers(openAndroidP0Count),
    ...evidenceBlockers(evidenceEntries),
    ...datapackGateBlockers(datapackGates),
    ...identityLinkageBlockers(identityLinkage),
    ...nationwideFinalReceiptBlockers(
      nationwideFinalReceipt,
      launchScope.nationwideFinalLaunchScope,
      dataPackReleaseDecision,
    ),
    ...activeIssueBlockers(rcEvidenceContract.activeBlockerIssues),
  ];
  const summaryArtifactDigest = createHash("sha256")
    .update(JSON.stringify({
      producerVersion,
      releaseCandidateIdentity,
      gateEntries,
      evidenceEntries: evidenceEntries.map((entry) => ({
        id: entry.id, sourceIssue: entry.sourceIssue, device: entry.device,
        androidVersion: entry.androidVersion, status: entry.status,
        evidenceSha256: entry.evidenceSha256,
        testedAt: entry.status === "SATISFIED" ? entry.testedAt : null,
        expiresWhen: entry.status === "SATISFIED" ? entry.expiresWhen : null,
      })),
      datapackGates,
      sourceInventory: sourceInventory && {
        inventoryAsOf: sourceInventory.inventoryAsOf, producerVersion: sourceInventory.producerVersion,
        statusCounts: sourceInventory.statusCounts, entries: sourceInventory.entries,
        snapshotSetIdentity: sourceInventory.snapshotSetIdentity,
      },
      identityLinkage,
      consumerIssues: rcEvidenceContract.phaseConsumers.FINAL,
      activeBlockerIssues: rcEvidenceContract.activeBlockerIssues,
      openAndroidP0Count,
      blockers,
    }))
    .digest("hex");

  const workflowRunUrl = arg("workflowRunUrl", "workflow-run-url")
    ?? githubWorkflowRunUrl(process.env)
    ?? null;

  const manifest = {
    schemaVersion: 1, releaseGate: "rc-evidence-manifest", issue: 1020, producerVersion, phase: "FINAL",
    evaluatedAt: generatedAt, releaseCandidateIdentity, summaryArtifactDigest,
    decision: blockers.length === 0 ? "GO" : "NO_GO",
    applicationId: "easysubway", androidApplicationId: "com.easysubway.app", generatedAt,
    ...identity,
    rcIdentity: releaseCandidateIdentity,
    evidenceEntries, datapackGates, gateEntries, sourceInventory, identityLinkage,
    consumerIssues: rcEvidenceContract.phaseConsumers.FINAL,
    activeBlockerIssues: rcEvidenceContract.activeBlockerIssues,
    closureEvidence: {
      releaseCandidateIdentity, summaryArtifactDigest,
      producerCommand: "node tools/release/generate-rc-evidence-manifest.mjs",
      workflowRunUrl,
    },
    readiness: {
      status: blockers.length === 0 ? "GO" : "NO_GO",
      gateStatus: blockers.length === 0 ? "SATISFIED" : "BLOCKED_RC_EVIDENCE",
      blockers, openAndroidP0Count, gateStatuses,
    },
    sourceManifests: {
      androidRcEvidenceManifest: "apps/mobile/release/android-rc-store-evidence.json",
      signedReleaseArtifactGate: "apps/mobile/release/signed-release-artifact-gate.json",
      releaseGovernanceGate: "release/product-gates/release-governance-gate.json",
      dataPackManifest: path.relative(repoRoot, dataPackManifestPath),
    },
  };

  const systemReleaseManifest = systemReleaseInputs
    ? buildSystemReleaseManifest(manifest, systemReleaseInputs, generatedAt)
    : null;
  writeManifest(outputPath, manifest, "--output");
  if (systemReleaseInputs) {
    writeManifest(systemReleaseInputs.outputPath, systemReleaseManifest, "--system-release-output");
  }

  if (failOnBlocked && blockers.length > 0) {
    fail(`RC evidence manifest is blocked: ${blockers.map((blocker) => blocker.id).join(", ")}`);
  }
}

function readFlutterVersion(pubspecPath) {
  const pubspec = readFileSync(pubspecPath, "utf8");
  const match = pubspec.match(/^version:\s*([0-9A-Za-z.+-]+)\s*$/m);
  if (!match) {
    fail(`version not found in ${pubspecPath}`);
  }
  const [name, code] = match[1].split("+");
  if (!name || !code) {
    fail(`Flutter version must include build number: ${match[1]}`);
  }
  return { name, code };
}

function aabPayloadSha256IfExists(filePath, resolvePath, repoRoot) {
  if (!filePath) return null;
  const resolved = resolvePath(filePath);
  if (!existsSync(resolved)) return null;
  try {
    // 보안 예산 상한: 해시 stdout 출력 1 MiB
    const digest = execFileSync(process.execPath, [
      path.join(repoRoot, "tools/release/hash-android-bundle-payload.mjs"),
      "--aab",
      resolved,
    ], { encoding: "utf8", maxBuffer: 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).trim();
    return /^[0-9a-f]{64}$/.test(digest) ? digest : null;
  } catch {
    return null;
  }
}

function readBackendIdentity(parsedArgs, resolvePath) {
  const backendImageDigest = argFrom(parsedArgs, "backendImageDigest", "backend-image-digest");
  const backendArtifact = argFrom(parsedArgs, "backendArtifact", "backend-artifact");
  const backendImageInspect = argFrom(parsedArgs, "backendImageInspect", "backend-image-inspect");
  if (backendImageDigest) {
    return { backendImageDigest, backendArtifactSha256: null };
  }
  if (backendArtifact) {
    return { backendImageDigest: null, backendArtifactSha256: sha256FileIfExists(backendArtifact, resolvePath) };
  }
  if (!backendImageInspect) {
    return { backendImageDigest: null, backendArtifactSha256: null };
  }

  const inspectPath = resolvePath(backendImageInspect);
  if (!existsSync(inspectPath)) {
    return { backendImageDigest: null, backendArtifactSha256: null };
  }
  const inspect = JSON.parse(readFileSync(inspectPath, "utf8"));
  const firstImage = Array.isArray(inspect) ? inspect[0] : inspect;
  const repoDigest = firstImage?.RepoDigests?.find((digest) => digest.includes("@sha256:"));
  const imageId = typeof firstImage?.Id === "string" && firstImage.Id.startsWith("sha256:")
    ? firstImage.Id
    : null;
  return {
    backendImageDigest: repoDigest?.split("@").at(-1) ?? imageId,
    backendArtifactSha256: repoDigest || imageId ? null : sha256FileIfExists(inspectPath, resolvePath),
  };
}

function readRealtimeContractVersion(rootDir) {
  const contract = readJsonIfExists(path.join(rootDir, "tools/realtime/seoul-topis-provider-contract.json"));
  if (!contract) {
    return "realtime-contract-v1";
  }
  return `${contract.providerId ?? "realtime"}-schema-v${contract.schemaVersion ?? 1}`;
}

function githubWorkflowRunUrl(env) {
  if (!env.GITHUB_SERVER_URL || !env.GITHUB_REPOSITORY || !env.GITHUB_RUN_ID) return null;
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

function currentGitSha(repositoryRoot) {
  try {
    return execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
  } catch {
    fail("current checkout Git SHA is required");
  }
}

try {
  main();
} catch (error) {
  if (error instanceof RcEvidenceFailureError) {
    console.error(error.message);
    process.exit(1);
  }
  throw error;
}
