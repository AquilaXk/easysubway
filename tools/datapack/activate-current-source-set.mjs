#!/usr/bin/env node
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { isMainModule } from "../lib/is-main-module.mjs";
import { verifyCurrentItxPromotion } from "./lib/itx-promotion-authority.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import {
  retainPreAuthorityRideEdges,
  syncCanonicalAccessibilityEvidence,
} from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import {
  admittedTopologySource,
  deriveTopology,
  parseAuthenticatedAdmittedSourceDocuments,
  projectItxTopologyIntoCanonicalFixture,
  validateAdmittedSourceDocuments,
} from "./apply-itx-topology-to-bundled-pack.mjs";
import { buildFixture as buildOfficialSourceFixture } from "./import-official-sources.mjs";
import {
  CAPITAL_MAP_LINE_IDS,
  buildCapitalTopologyReverificationEvidence,
  projectCapitalTopologyOwnership,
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
  CAPITAL_ROUTE_TOPOLOGY_SNAPSHOT_PATH_PATTERN,
  capitalRouteTopologySnapshotIdMatchesCapturedAt,
  capitalRouteTopologySnapshotVersion,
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

export {
  CURRENT_SOURCE_ACTIVATION_OUTPUTS,
  CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS,
  activateCurrentIncheonSourceAdmissions,
  activateStaticSourceRevalidations,
  commitCurrentSourceActivation,
  readOptionalCurrentItxAdmissionBytes,
  requireCurrentIncheonTopologyAdmission,
  verifyCurrentSeoulCanonicalMembership,
  verifyCurrentStaticNetworkSuccessorHeads,
};

const SHA256 = /^[0-9a-f]{64}$/u;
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

function exactCurrentTopologySnapshotIdentity({
  snapshot,
  snapshotBytes,
  snapshotPath,
  prefix,
}) {
  if (!Buffer.isBuffer(snapshotBytes)
    || !snapshotBytes.equals(Buffer.from(`${JSON.stringify(snapshot)}\n`))) {
    throw new Error(`current ${prefix} snapshot byte identity mismatch`);
  }
  const match = CAPITAL_ROUTE_TOPOLOGY_SNAPSHOT_PATH_PATTERN.exec(snapshotPath ?? "");
  if (prefix !== "capital-route-topology" || match == null
    || !capitalRouteTopologySnapshotIdMatchesCapturedAt(match[1], snapshot.capturedAt)) {
    throw new Error(`current ${prefix} snapshot path identity mismatch`);
  }
  return match[1];
}

function validateCurrentCapitalTopologyOwnership(topology) {
  const expectedLineIds = CAPITAL_MAP_LINE_IDS.filter(
    (lineId) => !["line-42b5805f3b5a", "line-98718184f016"].includes(lineId),
  );
  const expectedLineIdSet = new Set(expectedLineIds);
  const observedLineIds = topology.lines.map(({ lineId }) => lineId);
  if (observedLineIds.length !== expectedLineIds.length
    || new Set(observedLineIds).size !== observedLineIds.length
    || observedLineIds.some((lineId) => !expectedLineIdSet.has(lineId))
    || topology.lines.reduce((count, line) => count + line.edgeCount, 0) !== 1_438) {
    throw new Error("current capital topology ownership projection is invalid");
  }
}

function assertExactCurrentCapitalTopologyAdmissions(inventory, topology, topologySnapshotId) {
  const sources = inventory.sources.filter((source) =>
    requiresCurrentCapitalTopologyAdmission(source, topology.sourceId));
  const candidateLineIds = new Set(topology.lines.map(({ lineId }) => lineId));
  if (sources.length !== 16 || sources.some((source) => {
    const admission = source.routeMapAdmissionEvidence.currentTopologyAdmission;
    const expectedLineIds = [...source.routeMapAdmissionEvidence.lineIds].sort(codepointCompare);
    const observedLineIds = admission.topologyLineages.map(({ lineId }) => lineId).sort(codepointCompare);
    return admission.topologySnapshotId !== topologySnapshotId
      || admission.topologyContentSha256 !== topology.contentSha256
      || admission.reviewedAt !== topology.capturedAt
      || admission.freshUntil !== topology.freshUntil
      || new Set(expectedLineIds).size !== expectedLineIds.length
      || expectedLineIds.some((lineId) => !candidateLineIds.has(lineId))
      || new Set(observedLineIds).size !== observedLineIds.length
      || observedLineIds.length !== expectedLineIds.length
      || observedLineIds.some((lineId, index) => lineId !== expectedLineIds[index])
      || !admission.topologyLineages.every((lineage) => lineage.sourceId === topology.sourceId
        && lineage.snapshotId === topologySnapshotId
        && lineage.contentSha256 === topology.contentSha256);
  })) {
    throw new Error("current capital topology admissions are not exactly rebound");
  }
}

function historicalCapitalTopologyOwnershipBaseline({ baseSpec, baselineTopology, baselineTopologyBytes }) {
  const evidence = baseSpec?.networkEdgeEvidence?.capitalTopology;
  let bytesTopology;
  try { bytesTopology = JSON.parse(baselineTopologyBytes?.toString("utf8")); } catch { bytesTopology = null; }
  const expectedPath = typeof evidence?.path === "string" ? evidence.path : "";
  const expectedSnapshotId = expectedPath.startsWith("tools/datapack/sources/")
    ? path.basename(expectedPath, ".json") : "";
  if (!CAPITAL_ROUTE_TOPOLOGY_SNAPSHOT_PATH_PATTERN.test(expectedPath)
    || evidence.snapshotId !== expectedSnapshotId
    || !Buffer.isBuffer(baselineTopologyBytes)
    || sha256(baselineTopologyBytes) !== evidence.sha256
    || JSON.stringify(bytesTopology) !== JSON.stringify(baselineTopology)) {
    throw new Error("historical capital topology baseline identity is invalid");
  }
  return projectCapitalTopologyOwnership(baselineTopology);
}
function jsonBytes(value, pretty = true) {
  return Buffer.from(`${JSON.stringify(value, null, pretty ? 2 : 0)}\n`);
}

function requiredSha(value, label) {
  if (!SHA256.test(value ?? "")) throw new Error(`${label} must be a lowercase sha256`);
  return value;
}

function validateCurrentCandidateSpecInputs({
  baseSpec,
  builderGitSha,
  sourceInventoryBytes,
  fullTopology,
  fullTopologyBytes,
  fullTopologyPath,
  candidateTopology,
  candidateTopologyBytes,
  candidateTopologyPath,
  topologyReverificationBytes,
  productionScopePolicyBytes,
  incheonAccessibilityPath,
  incheonAccessibilityBytes,
  incheonAccessibilitySnapshotId,
  incheonTimetablePaths,
  incheonTimetableBytes,
  incheonTimetableSnapshotIds,
  itxCurrentAdmissionPath,
  itxCurrentAdmissionBytes,
  terminalCandidateId,
}) {
  if (!baseSpec || baseSpec.schemaVersion !== 1
    || baseSpec.artifactKind !== "datapack-candidate-build-spec"
    || !/^[0-9a-f]{40}$/u.test(builderGitSha ?? "")) {
    throw new Error("current candidate base spec or builder identity is invalid");
  }
  if (!Buffer.isBuffer(sourceInventoryBytes)
    || !Buffer.isBuffer(fullTopologyBytes)
    || !Buffer.isBuffer(candidateTopologyBytes)
    || !Buffer.isBuffer(topologyReverificationBytes)
    || !Buffer.isBuffer(productionScopePolicyBytes)
    || !Buffer.isBuffer(incheonAccessibilityBytes)
    || ![1, 2].every((lineNumber) => Buffer.isBuffer(incheonTimetableBytes?.[lineNumber]))) {
    throw new Error("current capital topology candidate identity is invalid");
  }
  const topologySnapshotId = exactCurrentTopologySnapshotIdentity({
    snapshot: loadCapitalRouteTopologySnapshot(fullTopology),
    snapshotBytes: fullTopologyBytes,
    snapshotPath: fullTopologyPath,
    prefix: "capital-route-topology",
  });
  if (candidateTopologyPath !== fullTopologyPath
    || !candidateTopologyBytes.equals(fullTopologyBytes)
    || candidateTopology !== fullTopology) {
    throw new Error("current capital topology candidate must use the exact current snapshot");
  }
  const topologyReverificationPath = capitalTopologyReverificationPathForSnapshotId(topologySnapshotId);
  if (typeof incheonAccessibilityPath !== "string"
    || !/^incheon-transit-accessibility-\d{8}T\d{9}Z$/u.test(incheonAccessibilitySnapshotId ?? "")
    || incheonAccessibilityPath !== `tools/datapack/sources/${incheonAccessibilitySnapshotId}.json`) {
    throw new Error("current Incheon accessibility candidate identity is invalid");
  }
  if (![1, 2].every((lineNumber) => typeof incheonTimetablePaths?.[lineNumber] === "string"
    && /^incheon-line[12]-train-timetable-\d{8}$/u.test(incheonTimetableSnapshotIds?.[lineNumber] ?? "")
    && incheonTimetablePaths[lineNumber]
      === `tools/datapack/sources/${incheonTimetableSnapshotIds[lineNumber]}.json`)) {
    throw new Error("current Incheon timetable candidate identity is invalid");
  }
  const hasItxCurrentAdmission = itxCurrentAdmissionPath != null
    || itxCurrentAdmissionBytes != null;
  if (hasItxCurrentAdmission
    && (!/^tools\/datapack\/itx-current-network-edge-admission-[0-9]{8}\.json$/u
      .test(itxCurrentAdmissionPath ?? "")
      || !Buffer.isBuffer(itxCurrentAdmissionBytes))) {
    throw new Error("current ITX topology admission identity is invalid");
  }
  if (terminalCandidateId != null
    && (typeof terminalCandidateId !== "string" || terminalCandidateId.trim() === "")) {
    throw new Error("terminal candidate identity is invalid");
  }
  return { topologySnapshotId, topologyReverificationPath, hasItxCurrentAdmission };
}

export function buildCurrentCandidateSpec({
  baseSpec,
  builderGitSha,
  sourceInventoryBytes,
  fullTopology,
  fullTopologyBytes,
  fullTopologyPath,
  candidateTopology,
  candidateTopologyBytes,
  candidateTopologyPath,
  topologyReverificationBytes,
  productionScopePolicyBytes,
  incheonAccessibilityPath,
  incheonAccessibilityBytes,
  incheonAccessibilitySnapshotId,
  incheonTimetablePaths,
  incheonTimetableBytes,
  incheonTimetableSnapshotIds,
  itxCurrentAdmissionPath,
  itxCurrentAdmissionBytes,
  terminalCandidateId,
}) {
  const { topologySnapshotId, topologyReverificationPath, hasItxCurrentAdmission } =
    validateCurrentCandidateSpecInputs({
      baseSpec,
      builderGitSha,
      sourceInventoryBytes,
      fullTopology,
      fullTopologyBytes,
      fullTopologyPath,
      candidateTopology,
      candidateTopologyBytes,
      candidateTopologyPath,
      topologyReverificationBytes,
      productionScopePolicyBytes,
      incheonAccessibilityPath,
      incheonAccessibilityBytes,
      incheonAccessibilitySnapshotId,
      incheonTimetablePaths,
      incheonTimetableBytes,
      incheonTimetableSnapshotIds,
      itxCurrentAdmissionPath,
      itxCurrentAdmissionBytes,
      terminalCandidateId,
    });
  const spec = structuredClone(baseSpec);
  if (spec.networkEdgeEvidence) {
    delete spec.networkEdgeEvidence.itxCurrentTopologyAdmission;
    if (Object.hasOwn(spec.networkEdgeEvidence, "incheonAccessibility")) {
      throw new Error("current candidate base spec contains superseded Incheon accessibility evidence");
    }
  }
  spec.candidateId = terminalCandidateId ?? `capital-pilot-candidate-${capitalRouteTopologySnapshotVersion(topologySnapshotId)}`;
  spec.builderGitSha = builderGitSha;
  spec.builderVersion = "build-datapack.mjs@26";
  spec.fixturePath = "tools/datapack/release/capital-production-canonical-pack.json";
  spec.productionScopePolicy = {
    path: "tools/datapack/nationwide-coverage-targets.json",
    sha256: sha256(productionScopePolicyBytes),
  };
  spec.networkEdgeEvidence = {
    ...spec.networkEdgeEvidence,
    sourceInventory: {
      path: "tools/datapack/source-inventory.json",
      sha256: sha256(sourceInventoryBytes),
    },
    capitalTopologyCandidate: {
      path: candidateTopologyPath,
      sha256: sha256(candidateTopologyBytes),
      snapshotId: topologySnapshotId,
    },
    capitalTopologyReverification: {
      path: topologyReverificationPath,
      sha256: sha256(topologyReverificationBytes),
    },
    capitalTopologyAdmission: {
      schemaVersion: 1,
      artifactKind: "capital-network-edge-admission",
      issue: 2649,
      status: "ADMITTED",
      snapshotId: topologySnapshotId,
      contentSha256: candidateTopology.contentSha256,
      reviewedAt: candidateTopology.capturedAt,
      reverifiedAt: candidateTopology.capturedAt,
      freshUntil: candidateTopology.freshUntil,
    },
    incheonTimetables: Object.fromEntries([1, 2].map((lineNumber) => [`line${lineNumber}`, {
      path: incheonTimetablePaths[lineNumber],
      sha256: sha256(incheonTimetableBytes[lineNumber]),
      snapshotId: incheonTimetableSnapshotIds[lineNumber],
    }])),
    ...(hasItxCurrentAdmission ? {
      itxCurrentTopologyAdmission: {
        path: itxCurrentAdmissionPath,
        sha256: sha256(itxCurrentAdmissionBytes),
      },
    } : {}),
  };
  return spec;
}

export function deriveApprovedItxTopologyEvidencePath(reference) {
  const artifactMatch = /^itx-cheongchun-source-timetable-([0-9]{17})$/u
    .exec(reference?.artifactId ?? "");
  if (artifactMatch == null) {
    throw new Error("approved ITX source artifact identity is invalid");
  }
  return `tools/datapack/itx-cheongchun-topology-evidence-${artifactMatch[1]}.json`;
}

export async function bindApprovedItxCurrentSourceSpec({
  baseSpec,
  coverageContractBytes,
  sourceBytes,
  completenessBytes,
  topologyEvidenceBytes,
  topologyEvidencePath,
  buildNow,
  repositoryRoot = null,
}) {
  const activationNow = new Date(requiredUtcInstant(buildNow, "approved ITX bootstrap buildNow"));
  const contract = parseJson(coverageContractBytes, "approved ITX coverage contract");
  const reference = contract?.sourceTimetableArtifact;
  if (topologyEvidencePath !== deriveApprovedItxTopologyEvidencePath(reference)) {
    throw new Error("approved ITX topology evidence path is invalid");
  }
  const { source, completeness } = parseAuthenticatedAdmittedSourceDocuments(
    reference,
    sourceBytes,
    completenessBytes,
  );
  verifyCurrentItxPromotion({ reference, repositoryRoot });
  validateAdmittedSourceDocuments(
    contract,
    reference,
    source,
    completeness,
    sha256(sourceBytes),
    sha256(completenessBytes),
    activationNow,
  );
  const admittedInput = await admittedTopologySource(reference, source, null, contract);
  const topology = deriveTopology(source);
  let evidence;
  try {
    evidence = JSON.parse(topologyEvidenceBytes?.toString("utf8"));
  } catch {
    throw new Error("approved ITX topology evidence is invalid");
  }
  const contractInput = contract?.officialEvidence?.korailCompletenessAdmission
    ?.topologyInputPackIdentity;
  if (!Buffer.isBuffer(topologyEvidenceBytes)
    || evidence?.schemaVersion !== 1
    || evidence?.artifactKind !== "itx-cheongchun-mobile-topology-evidence"
    || evidence?.serviceId !== "ITX_CHEONGCHUN"
    || evidence?.sourceIssue !== 2135
    || evidence?.sourceArtifact?.id !== reference.artifactId
    || evidence?.sourceArtifact?.sha256 !== reference.sha256
    || evidence?.sourceArtifact?.completenessEvidenceSha256
      !== reference.completenessEvidenceSha256
    || evidence?.sourceArtifact?.freshUntil !== reference.freshUntil
    || JSON.stringify(evidence?.sourceArtifact?.stationCatalogPackIdentity)
      !== JSON.stringify(source.stationCatalogPackIdentity)
    || evidence?.topology?.stationMembershipCount !== topology.stations.length
    || evidence?.topology?.servedStationCount !== topology.servedStations.length
    || evidence?.topology?.edgeCount !== topology.edges.length
    || evidence?.topology?.sha256 !== topology.sha256
    || evidence?.pack?.id !== "capital"
    || evidence?.pack?.inputSha256 !== admittedInput.gzipSha256
    || evidence?.pack?.inputSqliteSha256 !== admittedInput.sqliteSha256
    || evidence?.pack?.inputByteSize !== admittedInput.byteSize
    || contractInput?.sha256 !== admittedInput.gzipSha256
    || contractInput?.sqliteSha256 !== admittedInput.sqliteSha256
    || contractInput?.byteSize !== admittedInput.byteSize
    || !SHA256.test(evidence?.pack?.outputSha256 ?? "")
    || !SHA256.test(evidence?.pack?.outputSqliteSha256 ?? "")
    || !Number.isSafeInteger(evidence?.pack?.byteSize)
    || evidence.pack.byteSize <= 0) {
    throw new Error("approved ITX topology evidence is invalid");
  }
  if (baseSpec?.schemaVersion !== 1
    || baseSpec?.artifactKind !== "datapack-candidate-build-spec"
    || baseSpec.networkEdgeEvidence == null) {
    throw new Error("approved ITX bootstrap base spec is invalid");
  }
  const next = structuredClone(baseSpec);
  next.itxTopologyEvidencePath = topologyEvidencePath;
  next.itxTopologyEvidenceSha256 = sha256(topologyEvidenceBytes);
  next.networkEdgeEvidence.itxCoverageContract = {
    path: "tools/datapack/itx-cheongchun-coverage-contract.json",
    sha256: sha256(coverageContractBytes),
  };
  delete next.networkEdgeEvidence.itxCurrentTopologyAdmission;
  return next;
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

function requiredItxTopologyEvidencePath(spec) {
  const relativePath = spec?.itxTopologyEvidencePath;
  if (!/^tools\/datapack\/itx-cheongchun-topology-evidence(?:-[0-9]{17})?\.json$/u
    .test(relativePath ?? "")
    || !SHA256.test(spec?.itxTopologyEvidenceSha256 ?? "")) {
    throw new Error("ITX topology evidence path is invalid");
  }
  return relativePath;
}

export function validateFreshCandidateSelectedItxEvidence({ spec, evidencePath, evidenceBytes, buildNow }) {
  if (evidencePath !== requiredItxTopologyEvidencePath(spec)
    || !Buffer.isBuffer(evidenceBytes)
    || sha256(evidenceBytes) !== spec.itxTopologyEvidenceSha256) {
    throw new Error("candidate-selected ITX topology evidence identity is invalid");
  }
  const evidencePathMatch = /^tools\/datapack\/itx-cheongchun-topology-evidence-([0-9]{17})\.json$/u
    .exec(evidencePath);
  if (evidencePathMatch == null) {
    throw new Error("candidate-selected ITX topology evidence identity is invalid");
  }
  const evidence = parseJson(evidenceBytes, "candidate-selected ITX topology evidence");
  const source = evidence?.sourceArtifact;
  const freshUntilMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{3})?(Z|[+-]\d{2}:\d{2})$/u
    .exec(source?.freshUntil ?? "");
  const freshUntil = Date.parse(source?.freshUntil ?? "");
  const freshUntilParts = freshUntilMatch?.slice(1, 7).map(Number);
  const localFreshUntil = freshUntilParts == null ? null : new Date(Date.UTC(
    freshUntilParts[0], freshUntilParts[1] - 1, freshUntilParts[2], freshUntilParts[3],
    freshUntilParts[4], freshUntilParts[5],
  ));
  if (freshUntilMatch == null || !Number.isFinite(freshUntil)
    || localFreshUntil.getUTCFullYear() !== freshUntilParts[0]
    || localFreshUntil.getUTCMonth() + 1 !== freshUntilParts[1]
    || localFreshUntil.getUTCDate() !== freshUntilParts[2]
    || localFreshUntil.getUTCHours() !== freshUntilParts[3]
    || localFreshUntil.getUTCMinutes() !== freshUntilParts[4]
    || localFreshUntil.getUTCSeconds() !== freshUntilParts[5]) {
    throw new Error("candidate-selected ITX topology evidence freshUntil is invalid");
  }
  const now = requiredUtcInstant(buildNow, "buildNow");
  if (evidence?.schemaVersion !== 1
    || evidence.artifactKind !== "itx-cheongchun-mobile-topology-evidence"
    || evidence.serviceId !== "ITX_CHEONGCHUN"
    || source?.id !== `itx-cheongchun-source-timetable-${evidencePathMatch[1]}`
    || !SHA256.test(source?.sha256 ?? "")
    || !SHA256.test(source?.completenessEvidenceSha256 ?? "")
    || freshUntil <= now) {
    throw new Error("candidate-selected ITX topology evidence is not active at buildNow");
  }
}

export function validateCurrentTopologyRefreshItxEvidence({
  spec,
  itxCurrentAdmissionPath,
  selectedItxTopologyEvidencePath,
  currentItxTopologyEvidenceBytes,
  buildNow,
}) {
  if (itxCurrentAdmissionPath == null) {
    validateFreshCandidateSelectedItxEvidence({
      spec,
      evidencePath: selectedItxTopologyEvidencePath,
      evidenceBytes: currentItxTopologyEvidenceBytes,
      buildNow,
    });
  }
}

export async function stageValidationItxTopologyEvidence({
  spec,
  temporaryRoot,
  repositoryRoot = root,
  topologyEvidenceBytes = null,
}) {
  const relativePath = requiredItxTopologyEvidencePath(spec);
  const bytes = topologyEvidenceBytes == null
    ? await readRegularBytes(repositoryRoot, relativePath, "ITX topology evidence")
    : Buffer.from(topologyEvidenceBytes);
  if (sha256(bytes) !== spec.itxTopologyEvidenceSha256) {
    throw new Error("ITX topology evidence identity mismatch");
  }
  await writeTempFile(temporaryRoot, relativePath, bytes);
  return relativePath;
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

// 현재 토폴로지 갱신이 쓸 candidate spec을 정하고, 선택한 ITX 증거가 그 spec과 맞는지 검사한다.
// 승인 ITX 교체 모드는 먼저 승인 원천으로 spec을 교체(bindApprovedItxCurrentSourceSpec: 승인 URL·sha·
// freshUntil 검증)한 뒤, 교체한 spec과 새 증거로 같은 검사를 한다. 옛 spec으로 새 증거를 검사하면
// 교체 모드는 항상 실패한다(#848).
export async function resolveCurrentTopologyRefreshSpec({
  baseSpec,
  approvedItxBootstrap,
  itxCurrentAdmissionPath,
  selectedItxTopologyEvidencePath,
  currentItxTopologyEvidenceBytes,
  buildNow,
  bindApprovedSpec,
}) {
  const spec = approvedItxBootstrap ? await bindApprovedSpec(baseSpec) : baseSpec;
  validateCurrentTopologyRefreshItxEvidence({
    spec,
    itxCurrentAdmissionPath,
    selectedItxTopologyEvidencePath,
    currentItxTopologyEvidenceBytes,
    buildNow,
  });
  return spec;
}

function validateTopologySourceInputPaths({
  capitalTopologyPath,
  incheonTopologyPath,
  incheonAccessibilityPath,
  incheonLine1TimetablePath,
  incheonLine2TimetablePath,
}) {
  const capitalPathMatch = CAPITAL_ROUTE_TOPOLOGY_SNAPSHOT_PATH_PATTERN
    .exec(capitalTopologyPath ?? "");
  if (capitalPathMatch == null) {
    throw new Error("current topology input must be a tracked source snapshot path");
  }
  if (!/^tools\/datapack\/sources\/incheon-transit-station-info-[0-9]{8}\.json$/u
    .test(incheonTopologyPath ?? "")) {
    throw new Error("current Incheon topology input must be a tracked source snapshot path");
  }
  if ([
    [incheonAccessibilityPath, /^tools\/datapack\/sources\/incheon-transit-accessibility-[0-9]{8}T[0-9]{9}Z\.json$/u],
    [incheonLine1TimetablePath, /^tools\/datapack\/sources\/incheon-line1-train-timetable-[0-9]{8}\.json$/u],
    [incheonLine2TimetablePath, /^tools\/datapack\/sources\/incheon-line2-train-timetable-[0-9]{8}\.json$/u],
  ].some(([value, pattern]) => !pattern.test(value ?? ""))) {
    throw new Error("current Incheon dependent inputs must be tracked source snapshot paths");
  }
  return capitalPathMatch;
}

function validateTopologyRefreshInputs({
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
}) {
  if (prepareOnly && check) throw new Error("current topology prepare/check mode mismatch");
  if (terminalCandidateId != null
    && (!prepareOnly || typeof terminalCandidateId !== "string" || terminalCandidateId.trim() === "")) {
    throw new Error("terminal candidate identity is invalid");
  }
  const capitalPathMatch = validateTopologySourceInputPaths({
    capitalTopologyPath,
    incheonTopologyPath,
    incheonAccessibilityPath,
    incheonLine1TimetablePath,
    incheonLine2TimetablePath,
  });
  if (!/^tools\/datapack\/itx-cheongchun-topology-evidence(?:-[0-9]{17})?\.json$/u
    .test(itxTopologyEvidencePath ?? "")) {
    throw new Error("current ITX topology evidence must be a tracked artifact path");
  }
  if (itxCurrentAdmissionPath != null
    && !/^tools\/datapack\/itx-current-network-edge-admission-[0-9]{8}\.json$/u
      .test(itxCurrentAdmissionPath)) {
    throw new Error("current ITX topology admission must be a tracked artifact path");
  }
  return capitalPathMatch;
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

export function parseCurrentTopologySourceAdmissionArgs(argv) {
  const args = { check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--check") {
      args.check = true;
      continue;
    }
    if (!["--capital-topology", "--incheon-topology", "--incheon-accessibility",
      "--incheon-line1-timetable", "--incheon-line2-timetable",
      "--builder-git-sha", "--build-now"].includes(flag)) {
      throw new Error(`unknown topology source admission argument: ${flag ?? ""}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    const key = flag.slice(2).replaceAll("-", "_");
    if (args[key] != null) throw new Error(`duplicate topology source admission argument: ${flag}`);
    args[key] = value;
    index += 1;
  }
  for (const key of ["capital_topology", "incheon_topology", "incheon_accessibility",
    "incheon_line1_timetable", "incheon_line2_timetable", "builder_git_sha", "build_now"]) {
    if (!args[key]) throw new Error(`--${key.replaceAll("_", "-")} is required`);
  }
  return args;
}

export function parseApprovedItxBootstrapArgs(argv) {
  const args = { approved_itx_bootstrap: true, check: false };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--check") {
      args.check = true;
      continue;
    }
    if (!["--capital-topology", "--incheon-topology", "--incheon-accessibility",
      "--incheon-line1-timetable", "--incheon-line2-timetable", "--itx-topology-evidence",
      "--builder-git-sha", "--build-now"].includes(flag)) {
      throw new Error(`unknown approved ITX bootstrap argument: ${flag ?? ""}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    const key = flag.slice(2).replaceAll("-", "_");
    if (args[key] != null) throw new Error(`duplicate approved ITX bootstrap argument: ${flag}`);
    args[key] = value;
    index += 1;
  }
  for (const key of ["capital_topology", "incheon_topology", "incheon_accessibility",
    "incheon_line1_timetable", "incheon_line2_timetable", "itx_topology_evidence",
    "builder_git_sha", "build_now"]) {
    if (!args[key]) throw new Error(`--${key.replaceAll("_", "-")} is required`);
  }
  return args;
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
