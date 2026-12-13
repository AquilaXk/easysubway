import path from "node:path";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  admittedTopologySource,
  deriveTopology,
  parseAuthenticatedAdmittedSourceDocuments,
  validateAdmittedSourceDocuments,
} from "../apply-itx-topology-to-bundled-pack.mjs";
import { loadCapitalRouteTopologySnapshot } from "../apply-capital-route-topology-to-bundled-pack.mjs";
import {
  CAPITAL_MAP_LINE_IDS,
  projectCapitalTopologyOwnership,
} from "../collect-capital-route-topology.mjs";
import { requiresCurrentCapitalTopologyAdmission } from "../rebind-capital-route-map-admissions.mjs";
import {
  CAPITAL_ROUTE_TOPOLOGY_SNAPSHOT_PATH_PATTERN,
  capitalRouteTopologySnapshotIdMatchesCapturedAt,
  capitalRouteTopologySnapshotVersion,
  capitalTopologyReverificationPathForSnapshotId,
} from "./capital-route-topology-snapshot-id.mjs";
import { parseJson, readRegularBytes, writeTempFile } from "./current-source-transaction.mjs";
import { verifyCurrentItxPromotion } from "./itx-promotion-authority.mjs";
import { requiredUtcInstant } from "./utc-instant.mjs";

const SHA256 = /^[0-9a-f]{64}$/u;
const root = path.resolve(import.meta.dirname, "../../..");

export function jsonBytes(value, pretty = true) {
  return Buffer.from(`${JSON.stringify(value, null, pretty ? 2 : 0)}\n`);
}

export function exactCurrentTopologySnapshotIdentity({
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

export function validateCurrentCapitalTopologyOwnership(topology) {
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

export function assertExactCurrentCapitalTopologyAdmissions(inventory, topology, topologySnapshotId) {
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

export function historicalCapitalTopologyOwnershipBaseline({ baseSpec, baselineTopology, baselineTopologyBytes }) {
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

export function requiredItxTopologyEvidencePath(spec) {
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

export function validateTopologySourceInputPaths({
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

export function validateTopologyRefreshInputs({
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
