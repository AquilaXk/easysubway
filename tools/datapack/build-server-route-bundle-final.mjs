#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstat, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { canonicalJson } from "./lib/manifest-validation.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  buildServerRouteBundleFinal,
  canonicalServerRouteBundleFinalJson,
} from "./lib/server-route-bundle-final.mjs";
import {
  canonicalStationLineAccessibilityJson,
  materializeStationLineAccessibility,
} from "./materialize-station-line-accessibility.mjs";
import {
  canonicalRideEdgeSetSha256,
  canonicalRouteEdgeEvaluationJson,
  evaluateRouteAccessibilityEdges,
  routeRequiredCellStateSummary,
} from "./evaluate-route-accessibility-edges.mjs";
import { parseArgs, requiredArg } from "./lib/cli-args.mjs";
import { requiredUtcInstant } from "./lib/utc-instant.mjs";
import { validatePublicationReceipt } from "./publish-server-route-bundle.mjs";
import { validateRequest } from "../release/validate-promotion-request.mjs";
import { validateSourceSnapshotFreshness } from "./validate-source-snapshot-freshness.mjs";
import {
  COMPONENTS,
  E_SERVER_BUNDLE_DECOMPRESSED_BUDGET,
  assertDirectoryEntries,
  assertKeys,
  bytewise,
  canonicalObject,
  evaluateDecompressedBudget,
  inspectArtifact,
  parseCanonicalJson,
  parseCanonicalOrFormattedJson,
  readNonEmptyRegular,
  realDirectory,
  requiredRaw,
} from "./lib/server-route-bundle-artifact-inspector.mjs";
import {
  admittedTransferStairSnapshotId,
  assertEmbeddedEvidence,
} from "./lib/server-route-bundle-embedded-evidence.mjs";

export { E_SERVER_BUNDLE_DECOMPRESSED_BUDGET, evaluateDecompressedBudget };

const OUTPUT_FILES = [
  "artifact-inventory.json",
  "route-edge-evaluation.json",
  "source-freshness.json",
  "station-line-accessibility.json",
];
const BASE_CLI_KEYS = [
  "artifact-root", "evaluation-at", "output", "repository-git-sha", "route-edge-input", "station-line-input",
];
const ELIGIBILITY_CLI_KEY = "eligibility-report";
const RELEASE_CLI_KEYS = [
  "approval-evidence", "compatibility-evidence", "promotion-component", "promotion-inventory",
  "promotion-request", "promotion-workflow-run-id", "publication-receipt", "candidate-execution-evidence-root",
];
const RELEASE_EVIDENCE_KEYS = [
  "approvalEvidencePath", "compatibilityEvidencePath", "promotionComponentPath", "promotionInventoryPath",
  "promotionRequestPath", "promotionWorkflowRunId", "publicationReceiptPath", "candidateExecutionEvidenceRoot",
];
const RECEIPT_CANDIDATE_KEYS = [
  "bundleId", "releaseSequence", "stationSetSha256", "sourceSnapshotSetHash", "signingInputSha256",
  "signedManifestRawSha256", "payloadRootSha256", "componentInventorySha256", "componentDigests",
  "activeFrom", "freshUntil", "keyId",
];
const FIXED_INPUTS = {
  buildContract: "contracts/datapack/server-route-bundle-build-contract.json",
  buildSpec: "tools/datapack/release/candidate-build-spec.json",
  freshnessPolicy: "release/product-gates/datapack-freshness-sla.json",
  governancePolicy: "tools/datapack/source-governance-policy.json",
  routeEdgePolicy: "release/product-gates/route-edge-evaluation-policy.json",
  sourceInventory: "tools/datapack/source-inventory.json",
  sourceSchema: "tools/datapack/schema/catalog-schema.sql",
  sourceSnapshots: "tools/datapack/release/source-snapshots.json",
  tableLayout: "contracts/datapack/artifact-component-table-layout.json",
};
const execFileAsync = promisify(execFile);

function buildCandidateMetadata(artifact, repositoryGitSha) {
  return {
    repository: "AquilaXk/easysubway",
    gitSha: repositoryGitSha,
    bundleId: artifact.manifest.bundleId,
    releaseSequence: artifact.manifest.releaseSequence,
    stationSetSha256: artifact.manifest.stationSetSha256,
    sourceSnapshotSetHash: artifact.provenance.sourceSnapshotSetHash,
    signingInputSha256: artifact.signingInputSha256,
    signedManifestRawSha256: artifact.signedManifestRawSha256,
    payloadRootSha256: artifact.manifest.payloadSha256,
    componentInventorySha256: artifact.componentInventorySha256,
    componentDigests: Object.fromEntries(COMPONENTS.map((component) => [
      component,
      artifact.manifest[`${component}Sha256`],
    ])),
    activeFrom: artifact.manifest.activeFrom,
    freshUntil: artifact.manifest.freshUntil,
    keyId: artifact.manifest.keyId,
  };
}

async function writeFinalOutputDirectory({
  outputParent,
  output,
  artifactInventoryBytes,
  evaluationBytes,
  sourceFreshnessBytes,
  materializationBytes,
  finalBytes,
  release,
  final,
  input,
}) {
  const temp = await mkdtemp(path.join(outputParent, ".server-route-final-"));
  try {
    for (const [name, bytes] of [
      ["artifact-inventory.json", artifactInventoryBytes],
      ["route-edge-evaluation.json", evaluationBytes],
      ["source-freshness.json", sourceFreshnessBytes],
      ["station-line-accessibility.json", materializationBytes],
    ]) {
      await writeFile(path.join(temp, name), bytes, { flag: "wx" });
    }
    await writeFile(path.join(temp, "server-route-bundle-final.json"), finalBytes, { flag: "wx" });
    await assertExactOutput(temp);
    if (release !== null) {
      await input.beforeReleaseOutput?.();
      await assertEvidenceFilesUnchanged(release.files);
      assertReleaseCandidateFresh(final.candidate.freshUntil, (input.clock ?? Date.now)());
    }
    await rename(temp, output);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

export async function buildServerRouteBundleFinalEvidence(input) {
  if (input.beforeReleaseOutput !== undefined && typeof input.beforeReleaseOutput !== "function") {
    throw new Error("beforeReleaseOutput must be a function");
  }
  if (input.clock !== undefined && typeof input.clock !== "function") {
    throw new Error("clock must be a function");
  }
  const repositoryRoot = await realDirectory(input.repositoryRoot ?? process.cwd(), "repository root");
  const artifactRoot = await realDirectory(input.artifactRoot, "artifact root");
  const output = path.resolve(requiredRaw(input.output, "output"));
  await requireNewOutput(output);
  const outputParent = await realDirectory(path.dirname(output), "output parent");
  const evaluationAt = new Date(requiredUtcInstant(input.evaluationAt, "evaluationAt")).toISOString();
  const repositoryGitSha = await verifiedRepositoryGitSha(repositoryRoot, input.repositoryGitSha);

  const fixed = await readFixedInputs(repositoryRoot);
  const candidateId = requiredRaw(fixed.buildSpec.value.candidateId, "build spec candidate id");
  const maxTotalDecompressedBytes = input.maxTotalDecompressedBytes ?? fixed.buildContract.value.maxTotalDecompressedBytes;
  const artifact = await inspectArtifact(artifactRoot, fixed, maxTotalDecompressedBytes);
  const sourceFreshness = evaluateSourceFreshness({ fixed, artifact, evaluationAt });
  // #913 후속: 발행 전 FINAL(RC)도 발행 경로와 같은 입력으로 원천 신선도 cutoff를 검사한다.
  // seq126은 RC에서 이 검사를 건너뛰어 production-publish에서야 실패했다.
  if (sourceFreshness.state === "PASS") assertSourceFreshnessCoversCandidate(sourceFreshness, artifact.manifest.freshUntil);
  const stationLineInput = validateStationLineInput(input.stationLineInput, artifact, candidateId);
  const materialization = materializeStationLineAccessibility({
    ...stationLineInput,
    observedAt: evaluationAt,
  });
  const routeEdgeInput = validateRouteEdgeInput(
    input.routeEdgeInput,
    artifact,
    candidateId,
    stationLineInput.candidate.stationSetSha256,
  );
  const evaluation = evaluateRouteAccessibilityEdges({
    ...routeEdgeInput,
    evaluationAt,
    materialization,
  }, fixed.routeEdgePolicy.value);

  const sourceFreshnessBytes = Buffer.from(canonicalJson(sourceFreshness.evidence));
  const artifactInventoryBytes = Buffer.from(canonicalJson(artifact.evidence));
  const materializationBytes = Buffer.from(canonicalStationLineAccessibilityJson(materialization));
  const evaluationBytes = Buffer.from(canonicalRouteEdgeEvaluationJson(evaluation));
  await assertEmbeddedEvidence({
    accessibilityPayloadBytes: artifact.accessibilityPayloadBytes,
    topologyPayloadBytes: artifact.topologyPayloadBytes,
    transferStairSnapshotId: admittedTransferStairSnapshotId(fixed.sourceInventory.value),
    routeEdges: routeEdgeInput.routeEdges,
    evaluation,
    evaluationBytes,
    materialization,
    materializationBytes,
    outputParent,
  });
  const candidate = buildCandidateMetadata(artifact, repositoryGitSha);
  const eligibility = await routeAccessibilityEligibilityGate({
    reportPath: input.eligibilityReportPath,
    candidate,
    materialization,
    materializationBytes,
    evaluation,
    evaluationBytes,
  });
  const prePublicationFinal = buildServerRouteBundleFinal({
    candidate,
    gates: {
      sourceFreshness: { state: sourceFreshness.state, evidenceSha256: sha256(sourceFreshnessBytes) },
      stationLineAccessibility: {
        // #873: 평가가 요구한 cell(환승 끝점 TRANSFER 등)만 닫혀 있어야 한다. 근거 파일은 materialization 전체다.
        state: stationLineGateState(routeRequiredCellStateSummary(evaluation)),
        evidenceSha256: sha256(materializationBytes),
      },
      routeEdgeEvaluation: {
        state: routeEdgeGateState(evaluation),
        evidenceSha256: sha256(evaluationBytes),
      },
      routeAccessibilityEligibility: eligibility.gate,
      artifactInventory: { state: "PASS", evidenceSha256: sha256(artifactInventoryBytes) },
      signature: artifact.signedManifestRawSha256 === null
        ? { state: "UNAVAILABLE", evidenceSha256: null }
        : { state: "PASS", evidenceSha256: artifact.signedManifestRawSha256 },
      publication: { state: "UNAVAILABLE", evidenceSha256: null },
      promotionAuthorization: { state: "UNAVAILABLE", evidenceSha256: null },
    },
  });
  const release = input.releaseEvidence === undefined
    ? null
    : await closeReleaseFinal(
      prePublicationFinal,
      input.releaseEvidence,
      artifact.publicationObjects,
      sourceFreshness,
    );
  if (release !== null && eligibility.file !== null) release.files.push(eligibility.file);
  const final = release?.final ?? prePublicationFinal;
  const finalBytes = Buffer.from(canonicalServerRouteBundleFinalJson(final));

  await writeFinalOutputDirectory({
    outputParent,
    output,
    artifactInventoryBytes,
    evaluationBytes,
    sourceFreshnessBytes,
    materializationBytes,
    finalBytes,
    release,
    final,
    input,
  });
  return final;
}

// 발행 단계 FINAL 종료. 테스트가 발행 전 검사와 별개로 이 단계의 가드를 직접 겨누도록 export한다(#916 리뷰 F1).
export async function closeReleaseFinal(prePublicationFinal, releaseEvidence, publicationObjects, sourceFreshness) {
  if (prePublicationFinal.result !== "NO_GO"
    || canonicalJson(prePublicationFinal.blockers) !== canonicalJson([
      "promotionAuthorization:UNAVAILABLE",
      "publication:UNAVAILABLE",
    ])) {
    throw new Error("pre-publication FINAL is not release eligible");
  }
  assertSourceFreshnessCoversCandidate(sourceFreshness, prePublicationFinal.candidate.freshUntil);
  assertKeys(releaseEvidence, RELEASE_EVIDENCE_KEYS, "release evidence keys");
  const paths = Object.fromEntries(RELEASE_EVIDENCE_KEYS
    .filter((key) => key.endsWith("Path"))
    .map((key) => [key, path.resolve(requiredRaw(releaseEvidence[key], key))]));
  const executionEvidence = await snapshotCandidateExecutionEvidence(
    requiredRaw(releaseEvidence.candidateExecutionEvidenceRoot, "candidateExecutionEvidenceRoot"),
  );
  const allPaths = [...Object.values(paths), ...executionEvidence.files.map((file) => file.target)];
  if (new Set(allPaths).size !== allPaths.length) {
    throw new Error("release evidence paths must be distinct");
  }
  const files = [
    ...await Promise.all(Object.entries(paths).map(async ([key, target]) => ({
    key,
    target,
    bytes: await readNonEmptyRegular(target, key),
    }))),
    ...executionEvidence.files,
  ];
  const bytes = Object.fromEntries(files.map((entry) => [entry.key, entry.bytes]));
  const publicationReceipt = validatePublicationReceipt(parseCanonicalJson(
    bytes.publicationReceiptPath,
    "publication receipt",
  ));
  assertReceiptCandidate(prePublicationFinal, publicationReceipt, publicationObjects);

  const promotionRequest = parseCanonicalOrFormattedJson(bytes.promotionRequestPath, "promotion request");
  const promotionComponent = parseCanonicalOrFormattedJson(bytes.promotionComponentPath, "promotion component");
  const promotionInventory = parseCanonicalOrFormattedJson(bytes.promotionInventoryPath, "promotion inventory");
  const compatibilityEvidence = parseCanonicalOrFormattedJson(
    bytes.compatibilityEvidencePath,
    "compatibility evidence",
  );
  validateRequest({
    request: promotionRequest,
    component: promotionComponent,
    inventory: promotionInventory,
    inventoryBytes: bytes.promotionInventoryPath,
    compatibility: compatibilityEvidence,
    compatibilityBytes: bytes.compatibilityEvidencePath,
    ...executionEvidence,
    approvalBytes: bytes.approvalEvidencePath,
    workflowRunId: requiredRaw(releaseEvidence.promotionWorkflowRunId, "promotionWorkflowRunId"),
  });
  assertPromotionCandidate(prePublicationFinal, promotionComponent, promotionInventory, publicationReceipt);

  return {
    final: buildServerRouteBundleFinal({
      candidate: prePublicationFinal.candidate,
      gates: {
        ...prePublicationFinal.gates,
        publication: { state: "PASS", evidenceSha256: sha256(bytes.publicationReceiptPath) },
        promotionAuthorization: { state: "PASS", evidenceSha256: sha256(bytes.promotionRequestPath) },
      },
    }),
    files,
  };
}

function assertReceiptCandidate(prePublicationFinal, receipt, publicationObjects) {
  if (receipt.repository.name !== prePublicationFinal.candidate.repository
    || receipt.repository.gitSha !== prePublicationFinal.candidate.gitSha
    || receipt.candidate.prePublicationFinalSha256 !== prePublicationFinal.finalSha256) {
    throw new Error("publication receipt FINAL identity mismatch");
  }
  for (const key of RECEIPT_CANDIDATE_KEYS) {
    if (canonicalJson(receipt.candidate[key]) !== canonicalJson(prePublicationFinal.candidate[key])) {
      throw new Error(`publication receipt candidate ${key} mismatch`);
    }
  }
  const receiptObjects = receipt.objects.map(({ path: objectPath, sizeBytes, sha256: digest }) => ({
    path: objectPath,
    sizeBytes,
    sha256: digest,
  }));
  if (canonicalJson(receiptObjects) !== canonicalJson(publicationObjects)) {
    throw new Error("publication receipt object inventory mismatch");
  }
}

function assertSourceFreshnessCoversCandidate(sourceFreshness, freshUntil) {
  const results = sourceFreshness?.evidence?.validation?.results;
  if (sourceFreshness?.state !== "PASS" || !Array.isArray(results) || results.length === 0) {
    throw new Error("source freshness cutoff evidence is unavailable");
  }
  const candidateCutoff = Date.parse(freshUntil);
  if (!Number.isFinite(candidateCutoff)) throw new Error("candidate freshUntil is invalid");
  // #913: nationwide 예외(#761)를 없앤다. 번들 freshUntil이 이제 시간표 원천 만료까지 반영하므로(build-datapack),
  // 인용 원천 중 하나라도 번들보다 먼저 만료되면 원천이 만료된 데이터를 서빙하게 된다.
  for (const result of results) {
    if (requiredUtcInstant(result.freshnessExpiresAt, "source freshness cutoff") < candidateCutoff) {
      throw new Error("source freshness cutoff must cover candidate freshUntil");
    }
  }
}

function assertPromotionCandidate(final, component, inventory, receipt) {
  if (component.gitSha !== final.candidate.gitSha
    || component.releaseSequence !== final.candidate.releaseSequence
    || component.provenance.sourceSnapshotSetHash !== final.candidate.sourceSnapshotSetHash) {
    throw new Error("promotion candidate identity mismatch");
  }
  const actual = inventory.entries.filter((entry) => (
    entry.path.startsWith("server-route-bundle/")
    && entry.path !== "server-route-bundle/manifest.json"
  ));
  const expected = receipt.objects
    .filter((entry) => entry.path !== "manifest.json")
    .map((entry) => ({
      path: `server-route-bundle/${entry.path}`,
      sizeBytes: entry.sizeBytes,
      sha256: entry.sha256,
    }));
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Error("promotion server-route-bundle inventory mismatch");
  }
}

async function assertEvidenceFilesUnchanged(files) {
  for (const file of files) {
    const current = await readNonEmptyRegular(file.target, file.key);
    if (!current.equals(file.bytes)) throw new Error(`${file.key} changed during FINAL build`);
  }
}

async function snapshotCandidateExecutionEvidence(root) {
  const target = await realDirectory(root, "candidate execution evidence");
  await assertDirectoryEntries(
    target,
    ["release-decision.json", "release-evidence-bundle.json"],
    "candidate execution evidence file set",
  );
  const files = await Promise.all([
    ["candidateReleaseDecisionPath", "release-decision.json", "candidate execution evidence/release-decision.json"],
    ["candidateReleaseEvidenceBundlePath", "release-evidence-bundle.json", "candidate execution evidence/release-evidence-bundle.json"],
  ].map(async ([key, name, label]) => {
    const file = path.join(target, name);
    return { key, target: file, bytes: await readNonEmptyRegular(file, label) };
  }));
  const bytes = Object.fromEntries(files.map((file) => [file.key, file.bytes]));
  return {
    files,
    releaseDecision: parseCanonicalOrFormattedJson(
      bytes.candidateReleaseDecisionPath,
      "candidate execution evidence/release-decision.json",
    ),
    releaseDecisionBytes: bytes.candidateReleaseDecisionPath,
    releaseEvidenceBundle: parseCanonicalOrFormattedJson(
      bytes.candidateReleaseEvidenceBundlePath,
      "candidate execution evidence/release-evidence-bundle.json",
    ),
    releaseEvidenceBundleBytes: bytes.candidateReleaseEvidenceBundlePath,
  };
}

function assertReleaseCandidateFresh(freshUntil, now) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error("clock result must be epoch milliseconds");
  if (Date.parse(freshUntil) <= now) {
    throw new Error("candidate freshUntil must be in the future at FINAL closure");
  }
}

function evaluateSourceFreshness({ fixed, artifact, evaluationAt }) {
  const buildSpec = fixed.buildSpec.value;
  if (buildSpec.sourceSnapshotEvidencePath !== FIXED_INPUTS.sourceSnapshots) {
    throw new Error("source snapshot evidence path mismatch");
  }
  if (artifact.provenance.sourceSnapshotSetHash !== buildSpec.sourceSnapshotSetHash) {
    throw new Error("source set identity mismatch");
  }
  if (sha256(Buffer.from(JSON.stringify(fixed.sourceInventory.value))) !== buildSpec.sourceInventorySha256) {
    throw new Error("source inventory semantic digest mismatch");
  }
  let validation = null;
  let state = "PASS";
  let reason = "FRESH";
  const buildSpecPublishedAtMillis = typeof buildSpec.publishedAt === "string" ? Date.parse(buildSpec.publishedAt) : Number.NaN;
  const evaluationAtMillis = Date.parse(evaluationAt);
  const freshnessEvaluationAt = Number.isFinite(buildSpecPublishedAtMillis) && buildSpecPublishedAtMillis > evaluationAtMillis
    ? buildSpec.publishedAt
    : evaluationAt;
  try {
    validation = validateSourceSnapshotFreshness({
      buildSpec,
      snapshots: fixed.sourceSnapshots.value,
      policy: fixed.freshnessPolicy.value,
      evaluationAt: freshnessEvaluationAt,
      governancePolicy: fixed.governancePolicy.value,
      inventory: fixed.sourceInventory.value,
      governancePolicySha256: fixed.governancePolicy.sha256,
      governancePolicyBytes: fixed.governancePolicy.bytes,
    });
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "SOURCE_SNAPSHOT_EXPIRED") throw error;
    state = "STALE";
    reason = error.message;
  }
  if (Date.parse(artifact.manifest.freshUntil) <= Date.parse(freshnessEvaluationAt)) {
    state = "STALE";
    reason = "BUNDLE_FRESH_UNTIL_EXPIRED";
  }
  return {
    state,
    evidence: canonicalObject({
      schemaVersion: 1,
      artifactKind: "server-route-bundle-source-freshness",
      bundleId: artifact.manifest.bundleId,
      sourceSnapshotSetHash: buildSpec.sourceSnapshotSetHash,
      evaluationAt: freshnessEvaluationAt,
      freshUntil: artifact.manifest.freshUntil,
      state,
      reason,
      inputs: Object.fromEntries([
        "buildSpec", "sourceSnapshots", "freshnessPolicy", "governancePolicy", "sourceInventory",
      ].map((name) => [name, fixed[name].sha256])),
      validation,
    }),
  };
}

function validateStationLineInput(value, artifact, candidateId) {
  assertKeys(value, ["candidate", "stationLines", "evidenceRows"], "station-line input keys");
  if (!Array.isArray(value.stationLines) || !Array.isArray(value.evidenceRows)) {
    throw new Error("station-line arrays are required");
  }
  assertCandidateBinding(value.candidate, artifact, false, candidateId);
  if (value.candidate.stationSetSha256 !== scopedStationSetSha256(value.stationLines)) {
    throw new Error("station-line scoped station set identity mismatch");
  }
  return value;
}

function validateRouteEdgeInput(value, artifact, candidateId, stationSetSha256) {
  assertKeys(value, ["candidate", "stationLines", "routeEdges"], "route-edge input keys");
  if (!Array.isArray(value.stationLines) || !Array.isArray(value.routeEdges)) {
    throw new Error("route-edge arrays are required");
  }
  assertCandidateBinding(value.candidate, artifact, false, candidateId);
  if (value.candidate.stationSetSha256 !== stationSetSha256) {
    throw new Error("route-edge station-line candidate station set identity mismatch");
  }
  const rides = value.routeEdges.filter(({ edgeType }) => edgeType === "RIDE");
  const seedTopologySha256 = canonicalRideEdgeSetSha256(rides);
  if (value.candidate.topologySha256 !== artifact.manifest.topologySha256
    && value.candidate.topologySha256 !== seedTopologySha256) {
    throw new Error("topology identity mismatch");
  }
  const evaluationCandidate = {
    ...value.candidate,
    stationSetSha256: artifact.manifest.stationSetSha256,
    topologySha256: artifact.manifest.topologySha256,
  };
  assertCandidateBinding(evaluationCandidate, artifact, true, candidateId);
  return { ...value, candidate: evaluationCandidate };
}

function assertCandidateBinding(candidate, artifact, requireTopology, expectedCandidateId) {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("candidate identity is required");
  }
  if (candidate.candidateId !== expectedCandidateId) throw new Error("candidate identity mismatch");
  if (requireTopology && candidate.stationSetSha256 !== artifact.manifest.stationSetSha256) throw new Error("station set identity mismatch");
  if (candidate.sourceSetSha256 !== artifact.provenance.sourceSnapshotSetHash) throw new Error("source set identity mismatch");
  if (requireTopology && candidate.topologySha256 !== artifact.manifest.topologySha256) {
    throw new Error("topology identity mismatch");
  }
}

function scopedStationSetSha256(stationLines) {
  const stationIds = stationLines.map((line) => line?.stationId);
  if (stationIds.some((stationId) => typeof stationId !== "string" || stationId === "")) {
    throw new Error("station-line scoped station set identity mismatch");
  }
  return sha256(Buffer.from(canonicalJson([...new Set(stationIds)].sort(bytewise))));
}

function stationLineGateState(summary) {
  const unresolved = ["STALE", "MISSING", "UNKNOWN"].filter((state) => summary[state] > 0);
  if (unresolved.length === 0) return "PASS";
  return unresolved.length === 1 ? unresolved[0] : "PARTIAL";
}

function routeEdgeGateState(evaluation) {
  if (evaluation.eligible) return "PASS";
  const unresolved = ["STALE", "MISSING", "UNKNOWN", "NOT_EVALUATED"]
    .filter((state) => evaluation.stateSummary[state] > 0);
  return unresolved.length === 1 ? unresolved[0] : "PARTIAL";
}

async function readFixedInputs(repositoryRoot) {
  const entries = await Promise.all(Object.entries(FIXED_INPUTS).map(async ([name, relative]) => {
    const bytes = await readNonEmptyRegular(path.join(repositoryRoot, relative), `repository input ${name}`);
    const value = name === "sourceSchema" ? null : parseCanonicalOrFormattedJson(bytes, `repository input ${name}`);
    return [name, { bytes, value, sha256: sha256(bytes) }];
  }));
  return Object.fromEntries(entries);
}

async function routeAccessibilityEligibilityGate({ reportPath, candidate, materialization, materializationBytes, evaluation, evaluationBytes }) {
  if (reportPath === undefined) {
    return { gate: { state: "UNAVAILABLE", evidenceSha256: null }, file: null };
  }
  const target = path.resolve(requiredRaw(reportPath, "eligibility report"));
  const bytes = await readNonEmptyRegular(target, "eligibility report");
  const report = parseCanonicalJson(bytes, "eligibility report");
  assertKeys(report, [
    "schemaVersion", "artifactKind", "decision", "candidate", "stationLineAccessibility", "routeEdgeEvaluation", "blockers", "eligibilitySha256",
  ], "eligibility report keys");
  assertKeys(report.stationLineAccessibility, [
    "rowCount", "stateSummary", "materializationDigest", "evidenceSha256",
  ], "eligibility station-line keys");
  assertKeys(report.routeEdgeEvaluation, [
    "edgeCount", "stateSummary", "evaluationDigest", "evidenceSha256",
  ], "eligibility route-edge keys");
  const payload = { ...report };
  delete payload.eligibilitySha256;
  if (report.schemaVersion !== 1 || report.artifactKind !== "route-accessibility-eligibility"
    || !["ELIGIBLE", "INELIGIBLE"].includes(report.decision)
    || report.eligibilitySha256 !== sha256(Buffer.from(canonicalJson(payload)))) {
    throw new Error("eligibility report identity mismatch");
  }
  if (!Array.isArray(report.blockers) || report.blockers.some((blocker) => typeof blocker !== "string" || blocker.length === 0)
    || canonicalJson(report.blockers) !== canonicalJson([...new Set(report.blockers)].sort(bytewise))) {
    throw new Error("eligibility report blockers mismatch");
  }
  const evidenceSha256 = sha256(bytes);
  const matches = canonicalJson(report.candidate) === canonicalJson(candidate)
    && report.stationLineAccessibility.rowCount === materialization.rows.length
    && canonicalJson(report.stationLineAccessibility.stateSummary) === canonicalJson(materialization.stateSummary)
    && report.stationLineAccessibility?.materializationDigest === materialization.materializationDigest
    && report.stationLineAccessibility?.evidenceSha256 === sha256(materializationBytes)
    && report.routeEdgeEvaluation.edgeCount === evaluation.results.length
    && canonicalJson(report.routeEdgeEvaluation.stateSummary) === canonicalJson(evaluation.stateSummary)
    && report.routeEdgeEvaluation?.evaluationDigest === evaluation.evaluationDigest
    && report.routeEdgeEvaluation?.evidenceSha256 === sha256(evaluationBytes)
    && (report.decision === "ELIGIBLE" ? report.blockers.length === 0 : report.blockers.length > 0);
  const file = { key: "eligibilityReportPath", target, bytes };
  if (!matches) {
    return { gate: { state: "IDENTITY_MISMATCH", evidenceSha256 }, file };
  }
  return {
    gate: {
      state: report.decision === "ELIGIBLE" ? "PASS" : "INELIGIBLE",
      evidenceSha256,
    },
    file,
  };
}

async function requireNewOutput(output) {
  try {
    await lstat(output);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  throw new Error("output must not already exist");
}

async function assertExactOutput(root) {
  await assertDirectoryEntries(root, [...OUTPUT_FILES, "server-route-bundle-final.json"], "FINAL output file set");
  for (const name of [...OUTPUT_FILES, "server-route-bundle-final.json"]) {
    await readNonEmptyRegular(path.join(root, name), `FINAL output ${name}`);
  }
}

function requiredGitSha(value) {
  if (typeof value !== "string" || !/^[a-f0-9]{40}$/.test(value)) {
    throw new Error("repositoryGitSha must be a full lowercase Git SHA");
  }
  return value;
}

async function verifiedRepositoryGitSha(repositoryRoot, supplied) {
  const expected = requiredGitSha(supplied);
  let head;
  let status;
  try {
    ({ stdout: head } = await execFileAsync(
      "git",
      ["-C", repositoryRoot, "rev-parse", "--verify", "HEAD^{commit}"],
      { encoding: "utf8" },
    ));
    ({ stdout: status } = await execFileAsync(
      "git",
      ["-C", repositoryRoot, "status", "--porcelain=v1", "--untracked-files=no"],
      { encoding: "utf8" },
    ));
  } catch {
    throw new Error("repository root must be a readable Git worktree");
  }
  const actual = head.trim();
  if (actual !== expected) throw new Error("repositoryGitSha does not match repository HEAD");
  if (status !== "") throw new Error("repository tracked worktree must be clean");
  return actual;
}

async function main(argv) {
  const args = parseArgs(argv);
  const cliArguments = Object.fromEntries(args);
  const suppliedKeys = Object.keys(cliArguments).sort(bytewise);
  const baseKeys = [...BASE_CLI_KEYS].sort(bytewise);
  const boundKeys = [...BASE_CLI_KEYS, ELIGIBILITY_CLI_KEY].sort(bytewise);
  const releaseKeys = [...boundKeys, ...RELEASE_CLI_KEYS].sort(bytewise);
  const baseMode = canonicalJson(suppliedKeys) === canonicalJson(baseKeys);
  const boundMode = canonicalJson(suppliedKeys) === canonicalJson(boundKeys);
  const releaseMode = canonicalJson(suppliedKeys) === canonicalJson(releaseKeys);
  if (!baseMode && !boundMode && !releaseMode) throw new Error("CLI arguments mismatch");
  const stationLinePath = path.resolve(requiredArg(args, "station-line-input"));
  const routeEdgePath = path.resolve(requiredArg(args, "route-edge-input"));
  const [stationLineBytes, routeEdgeBytes] = await Promise.all([
    readNonEmptyRegular(stationLinePath, "station-line input"),
    readNonEmptyRegular(routeEdgePath, "route-edge input"),
  ]);
  const final = await buildServerRouteBundleFinalEvidence({
    repositoryRoot: process.cwd(),
    repositoryGitSha: requiredArg(args, "repository-git-sha"),
    artifactRoot: requiredArg(args, "artifact-root"),
    stationLineInput: parseCanonicalJson(stationLineBytes, "station-line input"),
    routeEdgeInput: parseCanonicalJson(routeEdgeBytes, "route-edge input"),
    evaluationAt: requiredArg(args, "evaluation-at"),
    output: requiredArg(args, "output"),
    ...(boundMode || releaseMode ? { eligibilityReportPath: requiredArg(args, ELIGIBILITY_CLI_KEY) } : {}),
    ...(releaseMode ? {
      releaseEvidence: {
        approvalEvidencePath: requiredArg(args, "approval-evidence"),
        compatibilityEvidencePath: requiredArg(args, "compatibility-evidence"),
        promotionComponentPath: requiredArg(args, "promotion-component"),
        promotionInventoryPath: requiredArg(args, "promotion-inventory"),
        promotionRequestPath: requiredArg(args, "promotion-request"),
        promotionWorkflowRunId: requiredArg(args, "promotion-workflow-run-id"),
        publicationReceiptPath: requiredArg(args, "publication-receipt"),
        candidateExecutionEvidenceRoot: requiredArg(args, "candidate-execution-evidence-root"),
      },
    } : {}),
  });
  process.stdout.write(`${final.result} ${final.finalSha256}\n`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`build-server-route-bundle-final: ${error.message}\n`);
    process.exitCode = 1;
  });
}
