#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { isMainModule } from "../lib/is-main-module.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import {
  retainPreAuthorityRideEdges,
  syncCanonicalAccessibilityEvidence,
} from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import {
  deriveTopology,
  projectItxTopologyIntoCanonicalFixture,
} from "./apply-itx-topology-to-bundled-pack.mjs";
import { buildFixture as buildOfficialSourceFixture } from "./import-official-sources.mjs";
import {
  buildCapitalTopologyReverificationEvidence,
  requireCurrentSourceSeparatedCapitalTopology,
} from "./collect-capital-route-topology.mjs";
import { admittedIncheonAccessibilityEvidence } from "./materialize-incheon-accessibility.mjs";
import {
  admittedCapitalLineEvidence,
  admittedIncheonTopologyEvidence,
  projectCandidateFixtureForAccessibilityAuthority,
  projectCapitalTopologyIntoCanonicalFixture,
  validateSourceSeparatedCurrentTopology,
} from "./build-datapack.mjs";
import { loadCapitalRouteTopologySnapshot } from "./apply-capital-route-topology-to-bundled-pack.mjs";
import { requiredUtcInstant } from "./lib/utc-instant.mjs";
import {
  requiresCurrentCapitalTopologyAdmission,
  withCurrentCapitalTopologyAdmissions,
} from "./rebind-capital-route-map-admissions.mjs";
import {
  capitalTopologyReverificationPathForSnapshotId,
  isCapitalRouteTopologySnapshotId,
} from "./lib/capital-route-topology-snapshot-id.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  activateStaticSourceRevalidations,
  requireOne,
  verifyCurrentSeoulCanonicalMembership,
  verifyCurrentStaticNetworkSuccessorHeads,
} from "./lib/current-source-static-network.mjs";
import {
  activateCurrentIncheonSourceAdmissions,
  projectIncheonCanonicalReplacementSlice,
  requireCurrentIncheonTopologyAdmission,
} from "./lib/current-source-incheon-admission.mjs";
import {
  CURRENT_SOURCE_ACTIVATION_OUTPUTS,
  CURRENT_TOPOLOGY_REFRESH_OUTPUTS,
  CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS,
  commitCurrentSourceActivation,
  contained,
  parseJson,
  readOptionalCurrentItxAdmissionBytes,
  readRegularBytes,
  runNode,
  writeTempFile,
} from "./lib/current-source-transaction.mjs";
import {
  assertExactCurrentCapitalTopologyAdmissions,
  bindApprovedItxCurrentSourceSpec,
  buildCurrentCandidateSpec,
  deriveApprovedItxTopologyEvidencePath,
  exactCurrentTopologySnapshotIdentity,
  historicalCapitalTopologyOwnershipBaseline,
  jsonBytes,
  parseApprovedItxBootstrapArgs,
  parseCurrentTopologySourceAdmissionArgs,
  requiredItxTopologyEvidencePath,
  resolveCurrentTopologyRefreshSpec,
  stageValidationItxTopologyEvidence,
  validateCurrentCapitalTopologyOwnership,
  validateCurrentTopologyRefreshItxEvidence,
  validateFreshCandidateSelectedItxEvidence,
  validateTopologyRefreshInputs,
  validateTopologySourceInputPaths,
} from "./lib/current-source-candidate-spec.mjs";

export {
  CURRENT_SOURCE_ACTIVATION_OUTPUTS,
  CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS,
  activateCurrentIncheonSourceAdmissions,
  activateStaticSourceRevalidations,
  bindApprovedItxCurrentSourceSpec,
  buildCurrentCandidateSpec,
  commitCurrentSourceActivation,
  deriveApprovedItxTopologyEvidencePath,
  parseApprovedItxBootstrapArgs,
  parseCurrentTopologySourceAdmissionArgs,
  readOptionalCurrentItxAdmissionBytes,
  requireCurrentIncheonTopologyAdmission,
  resolveCurrentTopologyRefreshSpec,
  stageValidationItxTopologyEvidence,
  validateCurrentTopologyRefreshItxEvidence,
  validateFreshCandidateSelectedItxEvidence,
  verifyCurrentSeoulCanonicalMembership,
  verifyCurrentStaticNetworkSuccessorHeads,
};

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
// 실측·보안 예산 상한: git diff·cat-file stdout 출력 64 MiB
const MAX_BUFFER = 64 * 1024 * 1024;

function admitCapitalAndIncheonTopologyInventory({
  sourceInventory,
  currentTopology,
  currentTopologyBytes,
  currentTopologyPath,
  currentIncheonTopology,
  currentIncheonTopologyBytes,
  currentIncheonTopologyPath,
  currentIncheonAccessibility,
  currentIncheonAccessibilityBytes,
  currentIncheonAccessibilityPath,
  currentIncheonTimetables,
  currentIncheonTimetableBytes,
  currentIncheonTimetablePaths,
  buildNow,
  snapshotBytesByPath,
  layoutTopologySnapshotBytesById,
}) {
  const fullTopology = loadCapitalRouteTopologySnapshot(currentTopology);
  const topologySnapshotId = exactCurrentTopologySnapshotIdentity({
    snapshot: fullTopology,
    snapshotBytes: currentTopologyBytes,
    snapshotPath: currentTopologyPath,
    prefix: "capital-route-topology",
  });
  const topology = requireCurrentSourceSeparatedCapitalTopology(fullTopology);
  validateCurrentCapitalTopologyOwnership(topology);
  validateSourceSeparatedCurrentTopology({
    capitalTopology: topology,
    incheonSnapshot: currentIncheonTopology,
  });
  const activationNow = new Date(requiredUtcInstant(buildNow, "buildNow"));
  if (activationNow < new Date(topology.capturedAt)
    || activationNow >= new Date(topology.freshUntil)) {
    throw new Error("current capital topology snapshot is not active at buildNow");
  }
  const capitalInventory = withCurrentCapitalTopologyAdmissions({
    inventory: sourceInventory,
    topology,
    topologySnapshotId,
    reviewedAt: topology.capturedAt,
    snapshotBytesByPath,
    topologySnapshotBytes: currentTopologyBytes,
    layoutTopologySnapshotBytesById,
  });
  const nextInventory = activateCurrentIncheonSourceAdmissions({
    sourceInventory: capitalInventory,
    topologySnapshot: currentIncheonTopology,
    topologySnapshotBytes: currentIncheonTopologyBytes,
    topologySnapshotPath: currentIncheonTopologyPath,
    accessibilitySnapshot: currentIncheonAccessibility,
    accessibilitySnapshotBytes: currentIncheonAccessibilityBytes,
    accessibilitySnapshotPath: currentIncheonAccessibilityPath,
    timetableSnapshots: currentIncheonTimetables,
    timetableSnapshotBytes: currentIncheonTimetableBytes,
    timetableSnapshotPaths: currentIncheonTimetablePaths,
    now: buildNow,
  });
  const incheonTopologyAdmission = admittedIncheonTopologyEvidence({
    sourceInventory: nextInventory,
    snapshot: currentIncheonTopology,
    snapshotBytes: currentIncheonTopologyBytes,
    now: activationNow,
  });
  const incheonAccessibilityAdmission = admittedIncheonAccessibilityEvidence({
    sourceInventory: nextInventory,
    snapshot: currentIncheonAccessibility,
    snapshotBytes: currentIncheonAccessibilityBytes,
    topologySnapshot: currentIncheonTopology,
    topologyMode: "registered-topology-successor",
    now: activationNow,
  });
  if (incheonAccessibilityAdmission.snapshotPath !== currentIncheonAccessibilityPath) {
    throw new Error("current Incheon accessibility snapshot path does not match admission");
  }
  assertExactCurrentCapitalTopologyAdmissions(nextInventory, topology, topologySnapshotId);
  return {
    topology,
    topologySnapshotId,
    activationNow,
    nextInventory,
    incheonTopologyAdmission,
  };
}

export function buildCurrentTopologySourceAdmissionOutputs({
  baseSpec,
  sourceInventory,
  currentTopology,
  currentTopologyBytes,
  currentTopologyPath,
  currentIncheonTopology,
  currentIncheonTopologyBytes,
  currentIncheonTopologyPath,
  currentIncheonAccessibility,
  currentIncheonAccessibilityBytes,
  currentIncheonAccessibilityPath,
  currentIncheonTimetables,
  currentIncheonTimetableBytes,
  currentIncheonTimetablePaths,
  approvedItxTopology = null,
  baselineTopology,
  baselineTopologyBytes,
  canonical,
  productionInput,
  buildNow,
  snapshotBytesByPath,
  layoutTopologySnapshotBytesById,
}) {
  const {
    topology,
    topologySnapshotId,
    activationNow,
    nextInventory,
    incheonTopologyAdmission,
  } = admitCapitalAndIncheonTopologyInventory({
    sourceInventory,
    currentTopology,
    currentTopologyBytes,
    currentTopologyPath,
    currentIncheonTopology,
    currentIncheonTopologyBytes,
    currentIncheonTopologyPath,
    currentIncheonAccessibility,
    currentIncheonAccessibilityBytes,
    currentIncheonAccessibilityPath,
    currentIncheonTimetables,
    currentIncheonTimetableBytes,
    currentIncheonTimetablePaths,
    buildNow,
    snapshotBytesByPath,
    layoutTopologySnapshotBytesById,
  });
  const topologyReverification = buildCapitalTopologyReverificationEvidence(
    historicalCapitalTopologyOwnershipBaseline({ baseSpec, baselineTopology, baselineTopologyBytes }),
    topology,
  );
  topologyReverification.baseline.snapshotId = baseSpec.networkEdgeEvidence.capitalTopology.snapshotId;
  const sourceInventoryBytes = jsonBytes(nextInventory);
  const topologyReverificationBytes = jsonBytes(topologyReverification);
  const sourceSeparatedTopologyPath = currentTopologyPath;
  const sourceSeparatedTopologyBytes = currentTopologyBytes;
  const capitalAdmissions = admittedCapitalLineEvidence(
    nextInventory,
    topology,
    topologySnapshotId,
    topology.capturedAt,
    activationNow,
  );
  const nextCanonical = structuredClone(canonical);
  const reviewedPack = buildOfficialSourceFixture(nextInventory, productionInput);
  const reviewedCapital = reviewedPack.packs?.find(({ id }) => id === "capital");
  if (!reviewedCapital) throw new Error("current reviewed capital pack is missing");
  syncCanonicalAccessibilityEvidence(nextCanonical, reviewedCapital);
  retainPreAuthorityRideEdges(nextCanonical, "canonical pack");
  const projection = projectCapitalTopologyIntoCanonicalFixture(
    nextCanonical,
    topology,
    topologySnapshotId,
    capitalAdmissions,
  );
  const { incheonProjection, canonicalWithIncheon } = projectIncheonCanonicalReplacementSlice({
    reviewedPack,
    currentIncheonTopology,
    currentIncheonTopologyBytes,
    currentIncheonTopologyPath,
    currentIncheonAccessibility,
    currentIncheonAccessibilityBytes,
    currentIncheonTimetables,
    nextInventory,
    activationNow,
    incheonTopologyAdmission,
    nextCanonical,
  });
  if (approvedItxTopology != null) {
    projectItxTopologyIntoCanonicalFixture(canonicalWithIncheon, approvedItxTopology);
  }
  const canonicalBytes = jsonBytes(canonicalWithIncheon, false);
  return {
    sourceInventory: nextInventory,
    sourceInventoryBytes,
    topologyReverification,
    topologyReverificationBytes,
    sourceSeparatedTopologyPath,
    sourceSeparatedTopologyBytes,
    reviewedPack,
    reviewedPackBytes: jsonBytes(reviewedPack),
    incheonProjection,
    canonical: canonicalWithIncheon,
    canonicalBytes,
    projectedEdgeCount: projection.edgeCount,
  };
}

export function buildCurrentTopologyRefreshPrimaryOutputs({
  baseSpec,
  builderGitSha,
  currentItxTopologyEvidencePath,
  currentItxTopologyEvidenceBytes,
  currentItxAdmissionPath,
  currentItxAdmissionBytes,
  productionScopePolicyBytes,
  terminalCandidateId,
  ...sourceAdmissionInputs
}) {
  const admission = buildCurrentTopologySourceAdmissionOutputs({ baseSpec, ...sourceAdmissionInputs });
  const {
    currentTopology, currentTopologyBytes, currentTopologyPath,
    currentIncheonAccessibility, currentIncheonAccessibilityBytes, currentIncheonAccessibilityPath,
    currentIncheonTopology, currentIncheonTimetablePaths, currentIncheonTimetableBytes, buildNow,
  } = sourceAdmissionInputs;
  const topology = requireCurrentSourceSeparatedCapitalTopology(loadCapitalRouteTopologySnapshot(currentTopology));
  const activationNow = new Date(requiredUtcInstant(buildNow, "buildNow"));
  const nextInventory = admission.sourceInventory;
  const { sourceInventoryBytes, topologyReverificationBytes } = admission;
  const incheonAccessibilityAdmission = admittedIncheonAccessibilityEvidence({
    sourceInventory: nextInventory,
    snapshot: currentIncheonAccessibility,
    snapshotBytes: currentIncheonAccessibilityBytes,
    topologySnapshot: currentIncheonTopology,
    topologyMode: "registered-topology-successor",
    now: activationNow,
  });
  const spec = buildCurrentCandidateSpec({
    baseSpec,
    builderGitSha,
    sourceInventoryBytes,
    fullTopology: topology,
    fullTopologyBytes: currentTopologyBytes,
    fullTopologyPath: currentTopologyPath,
    candidateTopology: topology,
    candidateTopologyBytes: currentTopologyBytes,
    candidateTopologyPath: currentTopologyPath,
    topologyReverificationBytes,
    productionScopePolicyBytes,
    incheonAccessibilityPath: currentIncheonAccessibilityPath,
    incheonAccessibilityBytes: currentIncheonAccessibilityBytes,
    incheonAccessibilitySnapshotId: incheonAccessibilityAdmission.snapshotId,
    incheonTimetablePaths: currentIncheonTimetablePaths,
    incheonTimetableBytes: currentIncheonTimetableBytes,
    incheonTimetableSnapshotIds: Object.fromEntries([1, 2].map((lineNumber) => [lineNumber,
      requireOne(nextInventory.sources, ({ id }) => id === `incheon-line${lineNumber}-train-timetable`,
        `admitted Incheon line ${lineNumber} timetable source`).scheduleAdmissionEvidence.snapshotId])),
    itxCurrentAdmissionPath: currentItxAdmissionPath,
    itxCurrentAdmissionBytes: currentItxAdmissionBytes,
    terminalCandidateId,
  });
  spec.publishedAt = activationNow.toISOString();
  if (currentItxTopologyEvidencePath !== requiredItxTopologyEvidencePath(baseSpec)
    || !Buffer.isBuffer(currentItxTopologyEvidenceBytes)
    || sha256(currentItxTopologyEvidenceBytes) !== baseSpec.itxTopologyEvidenceSha256) {
    throw new Error("current ITX topology evidence input is invalid");
  }
  return { ...admission, spec };
}

export async function collectPositionSnapshotBytes(sourceInventory, repositoryRoot = root) {
  const snapshotBytesByPath = new Map();
  for (const source of sourceInventory.sources ?? []) {
    const evidence = source.routeMapAdmissionEvidence;
    if (!requiresCurrentCapitalTopologyAdmission(source)) continue;
    const snapshotPath = evidence.currentLayoutAdmission?.snapshotPath ?? evidence.snapshotPath;
    if (snapshotBytesByPath.has(snapshotPath)) {
      throw new Error(`duplicate capital position snapshot path: ${snapshotPath}`);
    }
    snapshotBytesByPath.set(
      snapshotPath,
      await readRegularBytes(repositoryRoot, snapshotPath, `${source.id} position snapshot`),
    );
    const layoutTopologyId = evidence.currentLayoutAdmission?.topologySnapshotId;
    if (layoutTopologyId != null) {
      const layoutTopologyPath = `tools/datapack/sources/${layoutTopologyId}.json`;
      if (!snapshotBytesByPath.has(layoutTopologyPath)) {
        snapshotBytesByPath.set(
          layoutTopologyPath,
          await readRegularBytes(
            repositoryRoot,
            layoutTopologyPath,
            `${source.id} current layout topology`,
          ),
        );
      }
    }
  }
  if (snapshotBytesByPath.size === 0) throw new Error("capital position snapshots are missing");
  return snapshotBytesByPath;
}

export async function collectLayoutTopologySnapshotBytes(sourceInventory, repositoryRoot = root) {
  const bytesBySnapshotId = new Map();
  for (const source of sourceInventory.sources ?? []) {
    const admission = source.routeMapAdmissionEvidence?.currentLayoutAdmission;
    if (admission == null) continue;
    const snapshotId = admission.topologySnapshotId;
    if (!isCapitalRouteTopologySnapshotId(snapshotId)) {
      throw new Error("current layout topology snapshot id is invalid");
    }
    if (!bytesBySnapshotId.has(snapshotId)) {
      bytesBySnapshotId.set(
        snapshotId,
        await readRegularBytes(
          repositoryRoot,
          `tools/datapack/sources/${snapshotId}.json`,
          "current layout historical topology snapshot",
        ),
      );
    }
  }
  if (bytesBySnapshotId.size === 0) throw new Error("current layout topology snapshots are missing");
  return bytesBySnapshotId;
}

async function prepareReleaseEvidenceRoot(temporaryRoot, spec, {
  repositoryRoot = root,
  readMutableInput = (relativePath) => readRegularBytes(repositoryRoot, relativePath),
  topologyEvidenceBytes = null,
} = {}) {
  for (const relativePath of [
    "tools/datapack/release/release-request.json",
    "tools/datapack/release/hash-evidence.json",
  ]) {
    await writeTempFile(temporaryRoot, relativePath, await readMutableInput(relativePath));
  }
  for (const relativePath of [
    "tools/datapack/source-governance-policy.json",
    "release/product-gates/datapack-freshness-sla.json",
    "release/product-gates/production-datapack-scope.json",
  ]) {
    await writeTempFile(
      temporaryRoot,
      relativePath,
      await readRegularBytes(repositoryRoot, relativePath),
    );
  }
  await stageValidationItxTopologyEvidence({
    spec,
    temporaryRoot,
    repositoryRoot,
    topologyEvidenceBytes,
  });
}

function validationBuildSpec(spec, temporaryRoot, repositoryRoot = root) {
  const builderRoot = path.resolve(repositoryRoot);
  const next = structuredClone(spec);
  next.fixturePath = path.join(
    temporaryRoot,
    "tools/datapack/release/capital-production-canonical-pack.json",
  );
  next.itxTopologyEvidencePath = path.join(
    temporaryRoot,
    requiredItxTopologyEvidencePath(spec),
  );
  Object.assign(next.networkEdgeEvidence.sourceInventory, {
    path: path.join(temporaryRoot, "tools/datapack/source-inventory.json"),
  });
  Object.assign(next.networkEdgeEvidence.capitalTopology, {
    path: path.join(builderRoot, next.networkEdgeEvidence.capitalTopology.path),
  });
  Object.assign(next.networkEdgeEvidence.capitalTopologyCandidate, {
    path: path.join(builderRoot, next.networkEdgeEvidence.capitalTopologyCandidate.path),
  });
  Object.assign(next.networkEdgeEvidence.capitalTopologyReverification, {
    path: path.join(temporaryRoot, next.networkEdgeEvidence.capitalTopologyReverification.path),
  });
  Object.assign(next.networkEdgeEvidence.itxCoverageContract, {
    path: path.join(builderRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"),
  });
  return next;
}

export async function validatePreparedCandidate({
  temporaryRoot,
  spec,
  buildNow,
  repositoryRoot = root,
  projectCandidateFixtureImpl = projectCandidateFixtureForAccessibilityAuthority,
  runNodeImpl = runNode,
}) {
  const builderRoot = path.resolve(repositoryRoot);
  const stagedSpec = validationBuildSpec(spec, temporaryRoot, builderRoot);
  const sourceFixture = parseJson(
    await readFile(stagedSpec.fixturePath),
    "prepared candidate source fixture",
  );
  const projectedFixture = await projectCandidateFixtureImpl({
    buildSpec: stagedSpec,
    sourceFixture,
    repositoryRoot: builderRoot,
    retainPreAuthorityRideOnly: false,
  });
  const sourceCapital = requireOne(
    sourceFixture.packs,
    ({ id }) => id === "capital",
    "prepared candidate source capital pack",
  );
  const projectedCapital = requireOne(
    projectedFixture.packs,
    ({ id }) => id === "capital",
    "prepared candidate projected capital pack",
  );
  projectedCapital.networkEdges = [
    ...(sourceCapital.networkEdges ?? []).filter(({ edgeType }) => edgeType === "RIDE"),
    ...(projectedCapital.networkEdges ?? []).filter(({ edgeType }) => edgeType !== "RIDE"),
  ].map((edge) => structuredClone(edge))
    .sort((left, right) => codepointCompare(left.id, right.id));
  projectedCapital.outOfStationTransferLinks = structuredClone(
    sourceCapital.outOfStationTransferLinks ?? [],
  );
  stagedSpec.fixturePath = await writeTempFile(
    temporaryRoot,
    "validation/candidate-fixture.json",
    jsonBytes(projectedFixture),
  );
  const validationSpecPath = await writeTempFile(
    temporaryRoot,
    "validation/candidate-build-spec.json",
    jsonBytes(stagedSpec),
  );
  const outputPath = path.join(temporaryRoot, "validation/output");
  await runNodeImpl("tools/datapack/build-datapack.mjs", [
    "--build-spec", validationSpecPath,
    "--output", outputPath,
  ], { env: {
    EASYSUBWAY_DATAPACK_BUILD_NOW: buildNow,
    EASYSUBWAY_DATAPACK_BUILD_SPEC_VALIDATION_ONLY: "true",
  }, repositoryRoot: builderRoot });
}

export async function requireCleanBuilder(builderGitSha, {
  check = false,
  repositoryRoot = root,
  allowedDescendantPaths = CURRENT_SOURCE_ACTIVATION_OUTPUTS,
} = {}) {
  if (!/^[0-9a-f]{40}$/u.test(builderGitSha ?? "")) {
    throw new Error("--builder-git-sha must be an exact git commit");
  }
  const repositoryPath = path.resolve(repositoryRoot);
  const [{ stdout: head }, { stdout: status }, { stdout: builderType }] = await Promise.all([
    execFileAsync("git", ["rev-parse", "HEAD"], { cwd: repositoryPath, maxBuffer: MAX_BUFFER }),
    execFileAsync("git", ["status", "--porcelain=v1", "--untracked-files=all"], {
      cwd: repositoryPath,
      maxBuffer: MAX_BUFFER,
    }),
    execFileAsync("git", ["cat-file", "-t", builderGitSha], {
      cwd: repositoryPath,
      maxBuffer: MAX_BUFFER,
    }),
  ]);
  if (builderType.trim() !== "commit") throw new Error("builder git SHA must name a commit");
  if (status.trim() !== "") throw new Error("current source activation requires a clean worktree");
  if (head.trim() === builderGitSha) return;
  if (!check) throw new Error("builder git SHA does not match HEAD");
  try {
    await execFileAsync("git", ["merge-base", "--is-ancestor", builderGitSha, "HEAD"], {
      cwd: repositoryPath,
      maxBuffer: MAX_BUFFER,
    });
  } catch {
    throw new Error("check-mode builder identity must be an ancestor of HEAD");
  }
  const allowed = new Set(allowedDescendantPaths);
  const { stdout: changedOutput } = await execFileAsync(
    "git",
    ["diff", "--name-only", builderGitSha, "HEAD", "--"],
    { cwd: repositoryPath, maxBuffer: MAX_BUFFER },
  );
  const changedPaths = changedOutput.split("\n").filter(Boolean);
  if (changedPaths.some((relativePath) => !allowed.has(relativePath))) {
    throw new Error("check-mode builder source or unrelated tracked path changed after generation");
  }
}

export async function readBuilderBaselineBytes(
  builderGitSha,
  relativePath,
  repositoryRoot = root,
) {
  if (!/^[0-9a-f]{40}$/u.test(builderGitSha ?? "")
    || !/^[A-Za-z0-9._/-]+$/u.test(relativePath ?? "")
    || path.isAbsolute(relativePath)
    || relativePath.split("/").includes("..")) {
    throw new Error("builder baseline path identity is invalid");
  }
  const { stdout } = await execFileAsync(
    "git",
    ["show", `${builderGitSha}:${relativePath}`],
    { cwd: path.resolve(repositoryRoot), encoding: "buffer", maxBuffer: MAX_BUFFER },
  );
  return Buffer.from(stdout);
}

async function stageAndVerifyTopologyRefreshOutputs({
  temporaryRoot,
  repositoryPath,
  topologyReverificationPath,
  primary,
  sourceSnapshotsBytes,
  readMutableInput,
  approvedItxBootstrap,
  currentItxTopologyEvidenceBytes,
  selectedItxTopologyEvidencePath,
  buildNow,
}) {
  await Promise.all([
    writeTempFile(temporaryRoot, topologyReverificationPath, primary.topologyReverificationBytes),
    writeTempFile(temporaryRoot, "tools/datapack/source-inventory.json", primary.sourceInventoryBytes),
    writeTempFile(
      temporaryRoot,
      "tools/datapack/release/capital-production-reviewed-pack.json",
      primary.reviewedPackBytes,
    ),
    writeTempFile(
      temporaryRoot,
      "tools/datapack/release/capital-production-canonical-pack.json",
      primary.canonicalBytes,
    ),
    writeTempFile(
      temporaryRoot,
      "tools/datapack/release/candidate-build-spec.json",
      jsonBytes(primary.spec),
    ),
    writeTempFile(
      temporaryRoot,
      "tools/datapack/release/source-snapshots.json",
      sourceSnapshotsBytes,
    ),
  ]);
  await prepareReleaseEvidenceRoot(temporaryRoot, primary.spec, {
    repositoryRoot: repositoryPath,
    readMutableInput,
    topologyEvidenceBytes: approvedItxBootstrap ? currentItxTopologyEvidenceBytes : null,
  });
  await runNode("tools/datapack/apply-accessibility-evidence-to-bundled-pack.mjs", [
    "--release-evidence-only",
    "--release-root", temporaryRoot,
  ], { env: { EASYSUBWAY_DATAPACK_BUILD_NOW: buildNow }, repositoryRoot: repositoryPath });
  const [finalSpecBytes, releaseRequestBytes, hashEvidenceBytes] = await Promise.all([
    readFile(contained(temporaryRoot, "tools/datapack/release/candidate-build-spec.json")),
    readFile(contained(temporaryRoot, "tools/datapack/release/release-request.json")),
    readFile(contained(temporaryRoot, "tools/datapack/release/hash-evidence.json")),
  ]);
  const finalSpec = parseJson(finalSpecBytes, "generated candidate build spec");
  await validatePreparedCandidate({ temporaryRoot, spec: finalSpec, buildNow, repositoryRoot: repositoryPath });
  const outputs = [
    { relativePath: topologyReverificationPath, bytes: primary.topologyReverificationBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[0], bytes: primary.sourceInventoryBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[1], bytes: primary.reviewedPackBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[2], bytes: primary.canonicalBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[3], bytes: finalSpecBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[4], bytes: releaseRequestBytes },
    { relativePath: CURRENT_TOPOLOGY_REFRESH_OUTPUTS[5], bytes: hashEvidenceBytes },
    ...(approvedItxBootstrap ? [{
      relativePath: selectedItxTopologyEvidencePath,
      bytes: currentItxTopologyEvidenceBytes,
    }] : []),
  ];
  return { finalSpec, outputs };
}

async function generateCurrentCapitalTopologyRefresh({
  repositoryRoot = root,
  capitalTopologyPath,
  incheonTopologyPath,
  incheonAccessibilityPath,
  incheonLine1TimetablePath,
  incheonLine2TimetablePath,
  itxTopologyEvidencePath,
  itxCurrentAdmissionPath,
  builderGitSha,
  buildNow,
  check = false,
  prepareOnly = false,
  approvedItxBootstrap = false,
  terminalCandidateId,
}) {
  const repositoryPath = path.resolve(repositoryRoot);
  const capitalPathMatch = validateTopologyRefreshInputs({
    capitalTopologyPath,
    incheonTopologyPath,
    incheonAccessibilityPath,
    incheonLine1TimetablePath,
    incheonLine2TimetablePath,
    itxTopologyEvidencePath,
    itxCurrentAdmissionPath,
    prepareOnly,
    check,
    terminalCandidateId,
  });
  let approvedItxCoverageContractBytes = null;
  let approvedItxCoverageReference = null;
  let selectedItxTopologyEvidencePath = itxTopologyEvidencePath;
  if (approvedItxBootstrap) {
    if (itxTopologyEvidencePath !== "tools/datapack/itx-cheongchun-topology-evidence.json") {
      throw new Error("approved ITX bootstrap input must be the tracked source evidence path");
    }
    approvedItxCoverageContractBytes = await readRegularBytes(
      repositoryPath,
      "tools/datapack/itx-cheongchun-coverage-contract.json",
      "approved ITX coverage contract",
    );
    approvedItxCoverageReference = parseJson(
      approvedItxCoverageContractBytes,
      "approved ITX coverage contract",
    )?.sourceTimetableArtifact;
    selectedItxTopologyEvidencePath =
      deriveApprovedItxTopologyEvidencePath(approvedItxCoverageReference);
  }
  const topologyReverificationPath =
    capitalTopologyReverificationPathForSnapshotId(capitalPathMatch[1]);
  const allowedDescendantPaths = [
    ...CURRENT_TOPOLOGY_REFRESH_OUTPUTS,
    topologyReverificationPath,
    ...(approvedItxBootstrap ? [selectedItxTopologyEvidencePath] : []),
  ];
  await requireCleanBuilder(builderGitSha, { check, repositoryRoot: repositoryPath, allowedDescendantPaths });
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "current-topology-refresh-"));
  try {
    const readMutableInput = (relativePath) => check
      ? readBuilderBaselineBytes(builderGitSha, relativePath, repositoryPath)
      : readRegularBytes(repositoryPath, relativePath);
    const [currentTopologyBytes, currentIncheonTopologyBytes, currentIncheonAccessibilityBytes,
      currentIncheonLine1TimetableBytes, currentIncheonLine2TimetableBytes, currentItxTopologyEvidenceBytes,
      currentItxAdmissionBytes,
      baselineTopologyBytes, sourceInventoryBytes, productionInputBytes,
      baseSpecBytes, canonicalBytes, productionScopePolicyBytes, sourceSnapshotsBytes] =
      await Promise.all([
        readRegularBytes(repositoryPath, capitalTopologyPath, "current capital topology"),
        readRegularBytes(repositoryPath, incheonTopologyPath, "current Incheon topology"),
        readRegularBytes(repositoryPath, incheonAccessibilityPath, "current Incheon accessibility"),
        readRegularBytes(repositoryPath, incheonLine1TimetablePath, "current Incheon line 1 timetable"),
        readRegularBytes(repositoryPath, incheonLine2TimetablePath, "current Incheon line 2 timetable"),
        readRegularBytes(repositoryPath, itxTopologyEvidencePath, "current ITX topology evidence"),
        readOptionalCurrentItxAdmissionBytes(repositoryPath, itxCurrentAdmissionPath),
        readRegularBytes(repositoryPath, "tools/datapack/sources/capital-route-topology-20260724.json"),
        readMutableInput("tools/datapack/source-inventory.json"),
        readMutableInput("tools/datapack/inputs/capital-pilot-production-source-input.json"),
        readMutableInput("tools/datapack/release/candidate-build-spec.json"),
        readMutableInput("tools/datapack/release/capital-production-canonical-pack.json"),
        readRegularBytes(repositoryPath, "tools/datapack/nationwide-coverage-targets.json"),
        readRegularBytes(repositoryPath, "tools/datapack/release/source-snapshots.json"),
      ]);
    await requireCleanBuilder(builderGitSha, { check, repositoryRoot: repositoryPath, allowedDescendantPaths });
    const sourceInventory = parseJson(sourceInventoryBytes, "source inventory");
    let approvedItxTopology = null;
    const baseSpec = await resolveCurrentTopologyRefreshSpec({
      baseSpec: parseJson(baseSpecBytes, "candidate build spec"),
      approvedItxBootstrap,
      itxCurrentAdmissionPath,
      selectedItxTopologyEvidencePath,
      currentItxTopologyEvidenceBytes,
      buildNow,
      bindApprovedSpec: async (priorSpec) => {
        const [sourceBytes, completenessBytes] = await Promise.all([
          readRegularBytes(repositoryPath, approvedItxCoverageReference?.artifactPath, "approved ITX source"),
          readRegularBytes(
            repositoryPath,
            approvedItxCoverageReference?.completenessEvidencePath,
            "approved ITX completeness evidence",
          ),
        ]);
        approvedItxTopology = deriveTopology(parseJson(sourceBytes, "approved ITX source"));
        return bindApprovedItxCurrentSourceSpec({
          baseSpec: priorSpec,
          coverageContractBytes: approvedItxCoverageContractBytes,
          sourceBytes,
          completenessBytes,
          topologyEvidenceBytes: currentItxTopologyEvidenceBytes,
          topologyEvidencePath: selectedItxTopologyEvidencePath,
          buildNow,
          repositoryRoot: repositoryPath,
        });
      },
    });
    const primary = buildCurrentTopologyRefreshPrimaryOutputs({
      baseSpec,
      builderGitSha,
      sourceInventory,
      currentTopology: parseJson(currentTopologyBytes, "current capital topology"),
      currentTopologyBytes,
      currentTopologyPath: capitalTopologyPath,
      currentIncheonTopology: parseJson(
        currentIncheonTopologyBytes,
        "current Incheon topology",
      ),
      currentIncheonTopologyBytes,
      currentIncheonTopologyPath: incheonTopologyPath,
      currentIncheonAccessibility: parseJson(currentIncheonAccessibilityBytes,
        "current Incheon accessibility"),
      currentIncheonAccessibilityBytes,
      currentIncheonAccessibilityPath: incheonAccessibilityPath,
      currentIncheonTimetables: {
        1: parseJson(currentIncheonLine1TimetableBytes, "current Incheon line 1 timetable"),
        2: parseJson(currentIncheonLine2TimetableBytes, "current Incheon line 2 timetable"),
      },
      currentIncheonTimetableBytes: {
        1: currentIncheonLine1TimetableBytes,
        2: currentIncheonLine2TimetableBytes,
      },
      currentIncheonTimetablePaths: {
        1: incheonLine1TimetablePath,
        2: incheonLine2TimetablePath,
      },
      currentItxTopologyEvidencePath: selectedItxTopologyEvidencePath,
      currentItxTopologyEvidenceBytes,
      currentItxAdmissionPath: itxCurrentAdmissionPath,
      currentItxAdmissionBytes,
      approvedItxTopology,
      baselineTopology: parseJson(baselineTopologyBytes, "baseline capital topology"),
      baselineTopologyBytes,
      canonical: parseJson(canonicalBytes, "canonical pack"),
      productionInput: parseJson(productionInputBytes, "production input"),
      productionScopePolicyBytes,
      buildNow,
      terminalCandidateId,
      snapshotBytesByPath: await collectPositionSnapshotBytes(sourceInventory, repositoryPath),
      layoutTopologySnapshotBytesById: await collectLayoutTopologySnapshotBytes(sourceInventory, repositoryPath),
    });
    const { finalSpec, outputs } = await stageAndVerifyTopologyRefreshOutputs({
      temporaryRoot,
      repositoryPath,
      topologyReverificationPath,
      primary,
      sourceSnapshotsBytes,
      readMutableInput,
      approvedItxBootstrap,
      currentItxTopologyEvidenceBytes,
      selectedItxTopologyEvidencePath,
      buildNow,
    });
    const validateOutputBytes = async () => {
      for (const output of outputs) {
        const actual = await readRegularBytes(repositoryPath, output.relativePath);
        if (!actual.equals(output.bytes)) {
          throw new Error(`current topology refresh output mismatch: ${output.relativePath}`);
        }
      }
    };
    if (prepareOnly) return Object.freeze({
      candidateId: finalSpec.candidateId,
      topologySnapshotId: finalSpec.networkEdgeEvidence.capitalTopologyCandidate.snapshotId,
      sourceInventorySha256: finalSpec.sourceInventorySha256,
      outputCount: outputs.length,
      outputs: Object.freeze(outputs.map(({ relativePath, bytes }) => Object.freeze({ relativePath, bytes: Buffer.from(bytes) }))),
    });
    if (check) await validateOutputBytes();
    else {
      await commitCurrentSourceActivation({
        repositoryRoot: repositoryPath,
        outputs,
        validate: validateOutputBytes,
        approvedItxTopologyEvidencePath: approvedItxBootstrap
          ? selectedItxTopologyEvidencePath
          : null,
      });
    }
    return {
      candidateId: finalSpec.candidateId,
      topologySnapshotId: finalSpec.networkEdgeEvidence.capitalTopologyCandidate.snapshotId,
      sourceInventorySha256: finalSpec.sourceInventorySha256,
      outputCount: outputs.length,
      check,
    };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function generateApprovedItxCurrentSourceBootstrap(options) {
  return generateCurrentCapitalTopologyRefresh({
    ...options,
    approvedItxBootstrap: true,
  });
}

/**
 * #862 결정 C: topology 원천 갱신의 마지막 단계다. 원천 admission(inventory·reviewed pack·
 * canonical pack·재검증 증거)만 만든다. 후보 spec·release request·hash evidence는 쓰지 않으며,
 * 후보 재생성은 "전국 후보 갱신"(refresh-nationwide-candidate.mjs)만 한다.
 */
async function generateCurrentCapitalTopologySourceAdmission({
  repositoryRoot = root,
  capitalTopologyPath,
  incheonTopologyPath,
  incheonAccessibilityPath,
  incheonLine1TimetablePath,
  incheonLine2TimetablePath,
  builderGitSha,
  buildNow,
  check = false,
}) {
  const repositoryPath = path.resolve(repositoryRoot);
  const capitalPathMatch = validateTopologySourceInputPaths({
    capitalTopologyPath,
    incheonTopologyPath,
    incheonAccessibilityPath,
    incheonLine1TimetablePath,
    incheonLine2TimetablePath,
  });
  const topologyReverificationPath =
    capitalTopologyReverificationPathForSnapshotId(capitalPathMatch[1]);
  const allowedDescendantPaths = [...CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS, topologyReverificationPath];
  await requireCleanBuilder(builderGitSha, { check, repositoryRoot: repositoryPath, allowedDescendantPaths });
  const readMutableInput = (relativePath) => check
    ? readBuilderBaselineBytes(builderGitSha, relativePath, repositoryPath)
    : readRegularBytes(repositoryPath, relativePath);
  const [currentTopologyBytes, currentIncheonTopologyBytes, currentIncheonAccessibilityBytes,
    currentIncheonLine1TimetableBytes, currentIncheonLine2TimetableBytes, baselineTopologyBytes,
    sourceInventoryBytes, productionInputBytes, baseSpecBytes, canonicalBytes] = await Promise.all([
    readRegularBytes(repositoryPath, capitalTopologyPath, "current capital topology"),
    readRegularBytes(repositoryPath, incheonTopologyPath, "current Incheon topology"),
    readRegularBytes(repositoryPath, incheonAccessibilityPath, "current Incheon accessibility"),
    readRegularBytes(repositoryPath, incheonLine1TimetablePath, "current Incheon line 1 timetable"),
    readRegularBytes(repositoryPath, incheonLine2TimetablePath, "current Incheon line 2 timetable"),
    readRegularBytes(repositoryPath, "tools/datapack/sources/capital-route-topology-20260724.json"),
    readMutableInput("tools/datapack/source-inventory.json"),
    readMutableInput("tools/datapack/inputs/capital-pilot-production-source-input.json"),
    // 후보 spec은 재검증 기준선(networkEdgeEvidence.capitalTopology) 조회에만 읽고 쓰지 않는다.
    readRegularBytes(repositoryPath, "tools/datapack/release/candidate-build-spec.json"),
    readMutableInput("tools/datapack/release/capital-production-canonical-pack.json"),
  ]);
  await requireCleanBuilder(builderGitSha, { check, repositoryRoot: repositoryPath, allowedDescendantPaths });
  const sourceInventory = parseJson(sourceInventoryBytes, "source inventory");
  const primary = buildCurrentTopologySourceAdmissionOutputs({
    baseSpec: parseJson(baseSpecBytes, "candidate build spec"),
    sourceInventory,
    currentTopology: parseJson(currentTopologyBytes, "current capital topology"),
    currentTopologyBytes,
    currentTopologyPath: capitalTopologyPath,
    currentIncheonTopology: parseJson(currentIncheonTopologyBytes, "current Incheon topology"),
    currentIncheonTopologyBytes,
    currentIncheonTopologyPath: incheonTopologyPath,
    currentIncheonAccessibility: parseJson(currentIncheonAccessibilityBytes, "current Incheon accessibility"),
    currentIncheonAccessibilityBytes,
    currentIncheonAccessibilityPath: incheonAccessibilityPath,
    currentIncheonTimetables: {
      1: parseJson(currentIncheonLine1TimetableBytes, "current Incheon line 1 timetable"),
      2: parseJson(currentIncheonLine2TimetableBytes, "current Incheon line 2 timetable"),
    },
    currentIncheonTimetableBytes: { 1: currentIncheonLine1TimetableBytes, 2: currentIncheonLine2TimetableBytes },
    currentIncheonTimetablePaths: { 1: incheonLine1TimetablePath, 2: incheonLine2TimetablePath },
    baselineTopology: parseJson(baselineTopologyBytes, "baseline capital topology"),
    baselineTopologyBytes,
    canonical: parseJson(canonicalBytes, "canonical pack"),
    productionInput: parseJson(productionInputBytes, "production input"),
    buildNow,
    snapshotBytesByPath: await collectPositionSnapshotBytes(sourceInventory, repositoryPath),
    layoutTopologySnapshotBytesById: await collectLayoutTopologySnapshotBytes(sourceInventory, repositoryPath),
  });
  const outputs = [
    { relativePath: topologyReverificationPath, bytes: primary.topologyReverificationBytes },
    { relativePath: CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS[0], bytes: primary.sourceInventoryBytes },
    { relativePath: CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS[1], bytes: primary.reviewedPackBytes },
    { relativePath: CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS[2], bytes: primary.canonicalBytes },
  ];
  const validateOutputBytes = async () => {
    for (const output of outputs) {
      const actual = await readRegularBytes(repositoryPath, output.relativePath);
      if (!actual.equals(output.bytes)) {
        throw new Error(`current topology source admission output mismatch: ${output.relativePath}`);
      }
    }
  };
  if (check) await validateOutputBytes();
  else await commitCurrentSourceActivation({ repositoryRoot: repositoryPath, outputs, validate: validateOutputBytes });
  return {
    topologySnapshotId: path.basename(capitalTopologyPath, ".json"),
    sourceInventorySha256: sha256(primary.sourceInventoryBytes),
    outputCount: outputs.length,
    check,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const topologySourceAdmission = argv.includes("--topology-source-admission");
  const approvedItxBootstrap = argv.includes("--approved-itx-bootstrap");
  if (topologySourceAdmission === approvedItxBootstrap) {
    throw new Error(
      "activate-current-source-set requires --topology-source-admission or --approved-itx-bootstrap",
    );
  }
  if (topologySourceAdmission) {
    const args = parseCurrentTopologySourceAdmissionArgs(
      argv.filter((value) => value !== "--topology-source-admission"),
    );
    const result = await generateCurrentCapitalTopologySourceAdmission({
      capitalTopologyPath: args.capital_topology,
      incheonTopologyPath: args.incheon_topology,
      incheonAccessibilityPath: args.incheon_accessibility,
      incheonLine1TimetablePath: args.incheon_line1_timetable,
      incheonLine2TimetablePath: args.incheon_line2_timetable,
      builderGitSha: args.builder_git_sha,
      buildNow: args.build_now,
      check: args.check,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  const args = parseApprovedItxBootstrapArgs(
    argv.filter((value) => value !== "--approved-itx-bootstrap"),
  );
  const result = await generateApprovedItxCurrentSourceBootstrap({
    capitalTopologyPath: args.capital_topology,
    incheonTopologyPath: args.incheon_topology,
    incheonAccessibilityPath: args.incheon_accessibility,
    incheonLine1TimetablePath: args.incheon_line1_timetable,
    incheonLine2TimetablePath: args.incheon_line2_timetable,
    itxTopologyEvidencePath: args.itx_topology_evidence,
    builderGitSha: args.builder_git_sha,
    buildNow: args.build_now,
    check: args.check,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
