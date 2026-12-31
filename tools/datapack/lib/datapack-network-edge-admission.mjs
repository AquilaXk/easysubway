import path from "node:path";
import { sha256 } from "../../lib/hash.mjs";
import { loadCapitalRouteTopologySnapshot } from "../apply-capital-route-topology-to-bundled-pack.mjs";
import {
  CAPITAL_MAP_LINE_IDS,
  projectCapitalTopologyOwnership,
  requireCurrentSourceSeparatedCapitalTopology,
} from "../collect-capital-route-topology.mjs";
import {
  admittedIncheonTimetableEvidence,
  validateProductionIncheonTimetableFixture,
} from "../materialize-incheon-timetable.mjs";
import {
  admittedKricEscalatorAccessibilityEvidence,
  admittedRegisteredIncheonAccessibilityEvidence,
  loadVerifiedLedgerAndFreshnessPolicy,
  resolveVerifiedIncheonTimetableLedgerFreshness,
  validateRegisteredIncheonAccessibilityFixture,
} from "./datapack-accessibility-admission.mjs";
import { productionAccessibilityFreshUntil } from "./datapack-freshness-evaluator.mjs";
import {
  admittedItxNetworkEdgeEvidence,
  applyItxNetworkEdgeEvidence,
  validateTrackedItxTopologyEvidence,
} from "./datapack-itx-admission.mjs";
import { pinnedBuildInput, readPinnedBuildJson } from "./datapack-pinned-inputs.mjs";
import {
  admittedCapitalLineEvidence,
  admittedIncheonTopologyEvidence,
  applyCapitalNetworkEdgeEvidence,
  hasNetworkEdgeFixtureProvenance,
  incheonTopologyLineIds,
  materializeCapitalTopologySource,
  materializeIncheonNetworkEdges,
  normalizeUnverifiedNetworkEdgeStates,
  projectIncheonNetworkEdges,
  validateProductionIncheonNetworkEdgeFixture,
  validateSourceSeparatedCurrentTopology,
} from "./datapack-topology-projection.mjs";
import {
  assertExactKeys,
  candidateBuildNow,
  compareStrings,
  requiredInteger,
  requiredString,
  requiredUtcDateString,
  sha256HexString,
  validatedItxStationCatalogEvidence,
} from "./datapack-value-validators.mjs";
import { topologySnapshotFreshnessMillis } from "./topology-freshness-cutover.mjs";

const defaultRepositoryRoot = path.resolve(import.meta.dirname, "../../..");

const currentNetworkEdgeEvidenceKeys = Object.freeze([
  "sourceInventory",
  "capitalTopology",
  "capitalTopologyAdmission",
  "capitalTopologyCandidate",
  "capitalTopologyReverification",
  "itxCoverageContract",
]);

function exactNetworkEdgeEvidenceKeys(evidence) {
  return [
    ...currentNetworkEdgeEvidenceKeys,
    ...(evidence?.itxCurrentTopologyAdmission == null ? [] : ["itxCurrentTopologyAdmission"]),
    ...(evidence?.incheonTimetables == null ? [] : ["incheonTimetables"]),
  ];
}

export function candidateNetworkEdgeEvidence(evidence, validationNow = candidateBuildNow(), requireFresh = true) {
  assertExactKeys(
    evidence,
    exactNetworkEdgeEvidenceKeys(evidence),
    "buildSpec.networkEdgeEvidence",
  );
  const sourceInventory = pinnedBuildInput(evidence.sourceInventory, "buildSpec.networkEdgeEvidence.sourceInventory");
  const capitalTopology = pinnedBuildInput(
    evidence.capitalTopology,
    "buildSpec.networkEdgeEvidence.capitalTopology",
    ["path", "sha256", "snapshotId"],
  );
  const itxCoverageContract = pinnedBuildInput(
    evidence.itxCoverageContract,
    "buildSpec.networkEdgeEvidence.itxCoverageContract",
  );
  const capitalTopologyReverification = pinnedBuildInput(
    evidence.capitalTopologyReverification,
    "buildSpec.networkEdgeEvidence.capitalTopologyReverification",
  );
  const capitalTopologyCandidate = pinnedBuildInput(
    evidence.capitalTopologyCandidate,
    "buildSpec.networkEdgeEvidence.capitalTopologyCandidate",
    ["path", "sha256", "snapshotId"],
  );
  const itxCurrentTopologyAdmission = evidence.itxCurrentTopologyAdmission == null
    ? null
    : pinnedBuildInput(
        evidence.itxCurrentTopologyAdmission,
        "buildSpec.networkEdgeEvidence.itxCurrentTopologyAdmission",
      );
  if (!evidence?.incheonTimetables || typeof evidence.incheonTimetables !== "object") {
    throw new Error("production build requires pinned Incheon timetable evidence");
  }
  assertExactKeys(evidence.incheonTimetables, ["line1", "line2"],
    "buildSpec.networkEdgeEvidence.incheonTimetables");
  const incheonTimetables = Object.fromEntries([1, 2].map((lineNumber) => [`line${lineNumber}`,
    pinnedBuildInput(evidence.incheonTimetables[`line${lineNumber}`],
      `buildSpec.networkEdgeEvidence.incheonTimetables.line${lineNumber}`, ["path", "sha256", "snapshotId"])]));
  return {
    sourceInventorySha256: sourceInventory.sha256,
    capitalTopologySnapshotId: capitalTopology.snapshotId,
    capitalTopologySha256: capitalTopology.sha256,
    capitalTopologyCandidateSnapshotId: capitalTopologyCandidate.snapshotId,
    capitalTopologyCandidateSha256: capitalTopologyCandidate.sha256,
    capitalTopologyReverificationSha256: capitalTopologyReverification.sha256,
    capitalTopologyAdmission: candidateCapitalTopologyAdmission(
      evidence.capitalTopologyAdmission,
      validationNow,
      requireFresh,
    ),
    itxCoverageContractSha256: itxCoverageContract.sha256,
    ...(itxCurrentTopologyAdmission == null
      ? {}
      : { itxCurrentTopologyAdmissionSha256: itxCurrentTopologyAdmission.sha256 }),
    incheonTimetableSnapshotIds: Object.fromEntries([1, 2].map((lineNumber) => [
      `line${lineNumber}`, incheonTimetables[`line${lineNumber}`].snapshotId,
    ])),
  };
}

function candidateCapitalTopologyAdmission(admission, validationNow = candidateBuildNow(), requireFresh = true) {
  if (admission == null) throw new Error("production build requires capital topology edge admission");
  assertExactKeys(
    admission,
    ["schemaVersion", "artifactKind", "issue", "status", "snapshotId", "contentSha256", "reviewedAt", "reverifiedAt", "freshUntil"],
    "buildSpec.networkEdgeEvidence.capitalTopologyAdmission",
  );
  const normalized = {
    schemaVersion: requiredInteger(admission.schemaVersion, "capital topology edge admission schemaVersion"),
    artifactKind: requiredString(admission.artifactKind, "capital topology edge admission artifactKind"),
    issue: requiredInteger(admission.issue, "capital topology edge admission issue"),
    status: requiredString(admission.status, "capital topology edge admission status"),
    snapshotId: requiredString(admission.snapshotId, "capital topology edge admission snapshotId"),
    contentSha256: sha256HexString(admission.contentSha256, "capital topology edge admission contentSha256"),
    reviewedAt: requiredUtcDateString(admission.reviewedAt, "capital topology edge admission reviewedAt"),
    reverifiedAt: requiredUtcDateString(admission.reverifiedAt, "capital topology edge admission reverifiedAt"),
    freshUntil: requiredUtcDateString(admission.freshUntil, "capital topology edge admission freshUntil"),
  };
  if (normalized.schemaVersion !== 1
    || normalized.artifactKind !== "capital-network-edge-admission"
    || normalized.issue !== 2649
    || normalized.status !== "ADMITTED") {
    throw new Error("capital topology edge admission identity is invalid");
  }
  if (!(validationNow instanceof Date) || Number.isNaN(validationNow.getTime())) {
    throw new TypeError("capital topology admission validation time is invalid");
  }
  const now = validationNow.getTime();
  if (Date.parse(normalized.reviewedAt) > Date.parse(normalized.reverifiedAt)) {
    throw new Error("capital topology edge admission review order is invalid");
  }
  if (Date.parse(normalized.reverifiedAt) > now) throw new Error("capital topology edge admission is future-dated");
  if (requireFresh && Date.parse(normalized.freshUntil) <= now) throw new Error("capital topology edge admission is stale");
  return normalized;
}

// 벽시계(now)를 받지 않는다. freshness는 증거 안의 capturedAt·freshUntil·
// reverifiedAt만으로 판정하므로 빌드 시각과 무관하게 같은 증거는 같은
// 결과를 낸다. 빌드 시계 의존 검사는 앞단의 admission 게이트가 맡는다.
export function validateCapitalTopologyReverification(
  evidence,
  topology,
  candidateTopology,
  admission,
  candidateSnapshotId,
  baselineSnapshotId,
) {
  const sourceSeparatedLineIds = CAPITAL_MAP_LINE_IDS.filter(
    (lineId) => !incheonTopologyLineIds.includes(lineId),
  );
  const candidateLineIds = new Set(candidateTopology.lines?.map(({ lineId }) => lineId) ?? []);
  const sourceSeparated = candidateLineIds.size === sourceSeparatedLineIds.length
    && sourceSeparatedLineIds.every((lineId) => candidateLineIds.has(lineId));
  const topologyLineIds = new Set(topology.lines?.map(({ lineId }) => lineId) ?? []);
  const sourceSeparatedBaseline = topologyLineIds.size === sourceSeparatedLineIds.length
    && sourceSeparatedLineIds.every((lineId) => topologyLineIds.has(lineId));
  const fullBaseline = topologyLineIds.size === CAPITAL_MAP_LINE_IDS.length
    && CAPITAL_MAP_LINE_IDS.every((lineId) => topologyLineIds.has(lineId));
  if (!sourceSeparated) {
    throw new Error("capital topology reverification identity is invalid");
  }
  if (sourceSeparated && !sourceSeparatedBaseline && !fullBaseline) {
    throw new Error("capital topology reverification baseline ownership is invalid");
  }
  const baselineTopology = sourceSeparated && fullBaseline
    ? projectCapitalTopologyOwnership(topology)
    : topology;
  assertExactKeys(
    evidence,
    ["schemaVersion", "artifactKind", "sourceIssue", "admissionIssue", "baseline", "candidate", "comparison"],
    "capital topology reverification evidence",
  );
  assertExactKeys(evidence.baseline, ["snapshotId", "contentSha256", "normalizedLineSetSha256"], "capital topology reverification baseline");
  assertExactKeys(
    evidence.candidate,
    ["capturedAt", "freshUntil", "contentSha256", "normalizedLineSetSha256", "lineCount", "totalEdgeCount", "lines"],
    "capital topology reverification candidate",
  );
  assertExactKeys(
    evidence.comparison,
    ["changedLineCount", "addedEdgeCount", "removedEdgeCount", "modifiedEdgeCount"],
    "capital topology reverification comparison",
  );
  if (evidence.schemaVersion !== 1
    || evidence.artifactKind !== "capital-topology-reverification-evidence"
    || evidence.sourceIssue !== 60
    || evidence.admissionIssue !== 2649
    || evidence.baseline.snapshotId !== baselineSnapshotId
    || evidence.baseline.contentSha256 !== baselineTopology.contentSha256
    || admission.snapshotId !== candidateSnapshotId
    || admission.contentSha256 !== candidateTopology.contentSha256
    || evidence.candidate.freshUntil !== admission.freshUntil
    || Object.values(evidence.comparison).some((count) => count !== 0)) {
    throw new Error("capital topology reverification identity is invalid");
  }
  if (!Array.isArray(evidence.candidate.lines)
    || evidence.candidate.lines.length !== candidateTopology.lines.length
    || evidence.candidate.lineCount !== candidateTopology.lineCount
    || evidence.candidate.totalEdgeCount !== candidateTopology.totalEdgeCount) {
    throw new Error("capital topology reverification coverage mismatch");
  }
  sha256HexString(evidence.baseline.normalizedLineSetSha256, "capital topology reverification baseline normalizedLineSetSha256");
  sha256HexString(evidence.candidate.contentSha256, "capital topology reverification candidate contentSha256");
  sha256HexString(evidence.candidate.normalizedLineSetSha256, "capital topology reverification candidate normalizedLineSetSha256");
  const evidenceCandidateLines = evidence.candidate.lines.map((line) => {
    const label = "capital topology reverification candidate line";
    assertExactKeys(line, ["lineId", "datasetId", "rawSha256", "contentSha256"], label);
    return {
      lineId: requiredString(line.lineId, `${label}.lineId`),
      contentSha256: sha256HexString(line.contentSha256, `${label}.contentSha256`),
      rawSha256: sha256HexString(line.rawSha256, `${label}.rawSha256`),
      datasetId: requiredString(line.datasetId, `${label}.datasetId`),
    };
  });
  const candidateLines = candidateTopology.lines.map(({
    lineId, datasetId, rawSha256, contentSha256,
  }) => ({ lineId, contentSha256, rawSha256, datasetId }));
  const candidateNormalized = sha256(Buffer.from(JSON.stringify(candidateLines
    .map(({ lineId, contentSha256 }) => ({ lineId, contentSha256 }))
    .sort((left, right) => compareStrings(left.lineId, right.lineId)))));
  const topologyNormalized = sha256(Buffer.from(JSON.stringify(baselineTopology.lines
    .map(({ lineId, contentSha256 }) => ({ lineId, contentSha256 }))
    .sort((left, right) => compareStrings(left.lineId, right.lineId)))));
  if (candidateNormalized !== evidence.candidate.normalizedLineSetSha256
    || topologyNormalized !== evidence.baseline.normalizedLineSetSha256
    || candidateNormalized !== topologyNormalized) {
    throw new Error("capital topology reverification normalized content mismatch");
  }
  if (candidateTopology.official !== true
    || candidateTopology.fixture !== false
    || candidateTopology.credentialRequired !== false
    || candidateTopology.credentialRedacted !== true
    || candidateTopology.license?.redistributionAllowed !== true
    || candidateTopology.contentSha256 !== evidence.candidate.contentSha256
    || candidateTopology.capturedAt !== evidence.candidate.capturedAt
    || candidateTopology.lines.some(({ capturedAt }) => capturedAt !== candidateTopology.capturedAt)
    || candidateTopology.freshUntil !== evidence.candidate.freshUntil
    || candidateTopology.lineCount !== evidence.candidate.lineCount
    || candidateTopology.totalEdgeCount !== evidence.candidate.totalEdgeCount
    || JSON.stringify(candidateTopology.topologyGaps) !== JSON.stringify(baselineTopology.topologyGaps)
    || JSON.stringify(candidateLines) !== JSON.stringify(evidenceCandidateLines)) {
    throw new Error("capital topology reverification candidate snapshot mismatch");
  }
  const capturedAt = Date.parse(requiredUtcDateString(
    evidence.candidate.capturedAt,
    "capital topology reverification candidate capturedAt",
  ));
  const freshUntil = Date.parse(requiredUtcDateString(
    evidence.candidate.freshUntil,
    "capital topology reverification candidate freshUntil",
  ));
  if (freshUntil - capturedAt !== topologySnapshotFreshnessMillis(capturedAt)
    || capturedAt > Date.parse(admission.reverifiedAt)
    || freshUntil <= Date.parse(admission.reverifiedAt)) {
    throw new Error("capital topology reverification freshness is invalid");
  }
}

async function validateAndApplyNetworkEdgeProvenance(
  buildSpec,
  fixture,
  itxTopologyEvidence,
  repositoryRoot = defaultRepositoryRoot,
  now = candidateBuildNow(),
  includePackAccessibilityFreshness = true,
) {
  if (typeof includePackAccessibilityFreshness !== "boolean") {
    throw new TypeError("network edge accessibility freshness mode is invalid");
  }
  const evidence = buildSpec.networkEdgeEvidence;
  if (evidence == null) {
    if (fixture.packs?.some(({ artifactKind }) => artifactKind === "production")) {
      throw new Error("production build requires network edge evidence");
    }
    return null;
  }
  if (evidence.capitalTopologyAdmission == null) {
    throw new Error("production build requires capital topology edge admission");
  }
  assertExactKeys(
    evidence,
    exactNetworkEdgeEvidenceKeys(evidence),
    "buildSpec.networkEdgeEvidence",
  );
  const sourceInventory = await readPinnedBuildJson(
    evidence.sourceInventory,
    "buildSpec.networkEdgeEvidence.sourceInventory",
    undefined,
    repositoryRoot,
  );
  if (sha256(Buffer.from(JSON.stringify(sourceInventory.value)))
    !== sha256HexString(buildSpec.sourceInventorySha256, "buildSpec.sourceInventorySha256")) {
    throw new Error("network edge source inventory must match buildSpec.sourceInventorySha256");
  }
  const capitalTopology = await readPinnedBuildJson(
    evidence.capitalTopology,
    "buildSpec.networkEdgeEvidence.capitalTopology",
    ["path", "sha256", "snapshotId"],
    repositoryRoot,
  );
  const capitalTopologyReverification = await readPinnedBuildJson(
    evidence.capitalTopologyReverification,
    "buildSpec.networkEdgeEvidence.capitalTopologyReverification",
    undefined,
    repositoryRoot,
  );
  const capitalTopologyCandidate = await readPinnedBuildJson(
    evidence.capitalTopologyCandidate,
    "buildSpec.networkEdgeEvidence.capitalTopologyCandidate",
    ["path", "sha256", "snapshotId"],
    repositoryRoot,
  );
  const itxContract = await readPinnedBuildJson(
    evidence.itxCoverageContract,
    "buildSpec.networkEdgeEvidence.itxCoverageContract",
    undefined,
    repositoryRoot,
  );
  const itxCurrentTopologyAdmission = evidence.itxCurrentTopologyAdmission == null
    ? null
    : await readPinnedBuildJson(
        evidence.itxCurrentTopologyAdmission,
        "buildSpec.networkEdgeEvidence.itxCurrentTopologyAdmission",
        undefined,
        repositoryRoot,
      );
  const topology = loadCapitalRouteTopologySnapshot(capitalTopology.value);
  const candidateTopologyInput = loadCapitalRouteTopologySnapshot(capitalTopologyCandidate.value);
  const candidateTopology = requireCurrentSourceSeparatedCapitalTopology(candidateTopologyInput);
  const incheonSource = sourceInventory.value.sources?.find(
    ({ id }) => id === "incheon-transit-station-info",
  );
  if (!incheonSource?.routeMapAdmissionEvidence) {
    throw new Error("production build requires pinned Incheon topology evidence");
  }
  const incheonTopology = await readPinnedBuildJson(
    {
      path: incheonSource.routeMapAdmissionEvidence.snapshotPath,
      sha256: incheonSource.routeMapAdmissionEvidence.snapshotSha256,
    },
    "buildSpec.networkEdgeEvidence.incheonTopology",
    undefined,
    repositoryRoot,
  );
  const incheonAdmission = admittedIncheonTopologyEvidence({
    sourceInventory: sourceInventory.value,
    snapshot: incheonTopology.value,
    snapshotBytes: incheonTopology.bytes,
    now,
    requireFresh: includePackAccessibilityFreshness,
  });
  const registeredIncheonAccessibility = await admittedRegisteredIncheonAccessibilityEvidence(buildSpec, {
    sourceInventory: sourceInventory.value,
    topologySnapshot: incheonTopology.value,
    repositoryRoot,
    topologyMode: "registered-topology-successor",
    now,
  });
  const incheonAccessibilityAdmission = registeredIncheonAccessibility.admission;
  const incheonTimetablePins = await Promise.all([1, 2].map(async (lineNumber) => {
    const pinned = await readPinnedBuildJson(evidence.incheonTimetables[`line${lineNumber}`],
      `buildSpec.networkEdgeEvidence.incheonTimetables.line${lineNumber}`,
      ["path", "sha256", "snapshotId"], repositoryRoot);
    return [lineNumber, pinned];
  }));
  const incheonTimetableSnapshots = Object.fromEntries(incheonTimetablePins.map(([lineNumber, pinned]) =>
    [lineNumber, pinned.value]));
  const incheonTimetableAdmission = admittedIncheonTimetableEvidence({
    inventory: sourceInventory.value,
    topologySnapshot: { ...incheonTopology.value, snapshotId: incheonAdmission.snapshotId },
    timetableSnapshots: incheonTimetableSnapshots,
    now,
    requireFresh: false,
  });
  let incheonLedgerAndPolicy = null;
  for (const [lineNumber, pinned] of incheonTimetablePins) {
    const admitted = incheonTimetableAdmission.lines.find(({ config }) => config.lineNumber === lineNumber);
    const scheduleEvidence = admitted.source.scheduleAdmissionEvidence;
    if (pinned.pinned.snapshotId !== scheduleEvidence.snapshotId) {
      throw new Error("pinned Incheon timetable admission identity mismatch");
    }
    if (includePackAccessibilityFreshness && now.getTime() >= Date.parse(scheduleEvidence.freshUntil)) {
      if (incheonLedgerAndPolicy === null) {
        try {
          incheonLedgerAndPolicy = await loadVerifiedLedgerAndFreshnessPolicy(repositoryRoot);
        } catch {
          throw new Error(`${admitted.source.id} evidence freshness is invalid`);
        }
      }
      const ledgerFreshUntil = await resolveVerifiedIncheonTimetableLedgerFreshness(
        admitted.source,
        scheduleEvidence,
        pinned.pinned.sha256,
        repositoryRoot,
        { ledgerAndPolicy: incheonLedgerAndPolicy },
      );
      if (now.getTime() >= Date.parse(ledgerFreshUntil)) {
        throw new Error(`${admitted.source.id} evidence freshness is invalid`);
      }
    }
  }
  validateSourceSeparatedCurrentTopology({
    capitalTopology: candidateTopology,
    incheonSnapshot: incheonTopology.value,
  });
  const expectedTopologyFields = JSON.stringify(["branch_name", "distance_meters", "line", "network_edges", "station_name"]);
  if ([topology, candidateTopology].some((snapshot) =>
    JSON.stringify([...(snapshot.fieldsProvided ?? [])].sort(compareStrings)) !== expectedTopologyFields)) {
    throw new Error("capital topology fieldsProvided is invalid");
  }
  // 게이트 순서 명세: admission stale 검사가 먼저, reverification freshness
  // 검사가 그 다음이다. admission이 만료됐으면(freshUntil <= now) 그 사실
  // 자체가 Fail-Closed 거부 사유이며, reverification은 admission이 유효할
  // 때만 의미를 가진다. 순서를 바꾸면 만료된 admission이 freshness 문구로
  // 가려지므로 바꾸지 않는다. 두 게이트가 같은 `now`(빌드 시계)를 쓴다.
  const topologyAdmission = candidateCapitalTopologyAdmission(
    evidence.capitalTopologyAdmission,
    now,
    includePackAccessibilityFreshness,
  );
  if (topologyAdmission.snapshotId !== capitalTopologyCandidate.pinned.snapshotId
    || topologyAdmission.contentSha256 !== candidateTopology.contentSha256) {
    throw new Error("capital topology edge admission does not match pinned snapshot");
  }
  validateCapitalTopologyReverification(
    capitalTopologyReverification.value,
    topology,
    candidateTopology,
    topologyAdmission,
    capitalTopologyCandidate.pinned.snapshotId,
    capitalTopology.pinned.snapshotId,
  );
  const capitalAdmissions = admittedCapitalLineEvidence(
    sourceInventory.value,
    candidateTopology,
    capitalTopologyCandidate.pinned.snapshotId,
    topologyAdmission.reviewedAt,
    now,
    includePackAccessibilityFreshness,
  );
  const itxAdmission = await admittedItxNetworkEdgeEvidence(
    itxContract.value,
    itxTopologyEvidence,
    itxCurrentTopologyAdmission?.value ?? null,
    repositoryRoot,
    now,
    includePackAccessibilityFreshness,
  );
  const productionPacks = fixture.packs?.filter(({ artifactKind }) => artifactKind === "production") ?? [];
  if (productionPacks.length === 0) throw new Error("network edge evidence requires a production pack");
  if (productionPacks.some(({ sourceInventory: packSources }) => !Array.isArray(packSources))) {
    throw new TypeError("network edge evidence requires pack.sourceInventory");
  }
  validateRegisteredIncheonAccessibilityFixture(
    productionPacks,
    registeredIncheonAccessibility,
    now,
  );
  validateProductionIncheonTimetableFixture(productionPacks, incheonTimetableAdmission);
  for (const pack of productionPacks) {
    const expectedIncheonEdges = projectIncheonNetworkEdges(
      pack,
      incheonTopology.value,
      incheonAdmission,
    );
    validateProductionIncheonNetworkEdgeFixture(pack, expectedIncheonEdges);
    if ((pack.outOfStationTransferLinks ?? []).some(hasNetworkEdgeFixtureProvenance)) {
      throw new Error("production network edge fixture must not contain provenance");
    }
    materializeCapitalTopologySource(pack, candidateTopology, capitalAdmissions);
    applyCapitalNetworkEdgeEvidence(
      pack,
      candidateTopology,
      capitalTopologyCandidate.pinned.snapshotId,
      capitalAdmissions,
    );
    materializeIncheonNetworkEdges(pack, incheonTopology.value, incheonAdmission);
    applyItxNetworkEdgeEvidence(pack, itxAdmission);
    // The candidate fixture's persisted legacy row is never an admission input. The verified
    // #2135 canonical and #2649 station identities are materialized as independent v19 rows.
    pack.routeServiceArtifactEvidence = [];
    validatedItxStationCatalogEvidence.set(pack, itxAdmission.routeServiceArtifactEvidence);
    normalizeUnverifiedNetworkEdgeStates(pack);
  }
  const freshnessMillis = [
    Date.parse(topologyAdmission.freshUntil),
    Date.parse(incheonAdmission.freshUntil),
    ...(itxAdmission.excludedFromFreshness === true ? [] : [Date.parse(itxAdmission.freshUntil)]),
    ...[...capitalAdmissions.values()].map(({ freshUntil }) => Date.parse(freshUntil)),
  ];
  if (includePackAccessibilityFreshness) {
    const admittedAccessibilityEvidence = new Map([[
      incheonAccessibilityAdmission.source.id,
      incheonAccessibilityAdmission,
    ]]);
    const kricEscalatorAdmission = await admittedKricEscalatorAccessibilityEvidence(
      sourceInventory.value,
      productionPacks,
      repositoryRoot,
      { ledgerFreshness: true },
    );
    if (kricEscalatorAdmission != null) {
      admittedAccessibilityEvidence.set(kricEscalatorAdmission.source.id, kricEscalatorAdmission);
    }
    freshnessMillis.push(Date.parse(productionAccessibilityFreshUntil(
      productionPacks,
      sourceInventory.value,
      buildSpec.sourceSnapshots,
      now,
      { admittedAccessibilityEvidence },
    )));
  }
  return new Date(Math.min(...freshnessMillis)).toISOString();
}

export async function applyCandidateNetworkEdgeProjection(
  buildSpec,
  fixture,
  { repositoryRoot = defaultRepositoryRoot, now = candidateBuildNow() } = {},
) {
  return applyCandidateNetworkEdgeProjectionInternal(buildSpec, fixture, {
    repositoryRoot,
    now,
    includePackAccessibilityFreshness: true,
  });
}

export async function applyCandidateNetworkEdgeProjectionInternal(
  buildSpec,
  fixture,
  {
    repositoryRoot = defaultRepositoryRoot,
    now = candidateBuildNow(),
    includePackAccessibilityFreshness,
  },
) {
  const projectionRoot = path.resolve(repositoryRoot);
  const itxTopologyEvidence = await validateTrackedItxTopologyEvidence(
    buildSpec,
    fixture,
    projectionRoot,
  );
  return validateAndApplyNetworkEdgeProvenance(
    buildSpec,
    fixture,
    itxTopologyEvidence,
    projectionRoot,
    now,
    includePackAccessibilityFreshness,
  );
}
