import { readFile } from "node:fs/promises";
import path from "node:path";
import { NATIONWIDE_CANDIDATE_INPUT_PATHS, validateNationwideCandidateSourceSet } from "../validate-candidate-source-set.mjs";
import { assertNationwideAssemblyInputs } from "./nationwide-assembly-binding.mjs";
import { canonicalJson } from "./manifest-validation.mjs";
import { officialOdFareAdmissionsBySource } from "./official-od-fare-evidence.mjs";
import { assertNoRetiredTransitReferences } from "../project-retired-transit-lines.mjs";
import {
  canonicalCurrentReleaseCandidateAccessibilityAuthorityJson,
  canonicalCurrentReleaseCandidateFixtureJson,
  rebuildCurrentReleaseCandidateFixture,
} from "../build-current-release-candidate-accessibility-input.mjs";
import { materializeAccessibilitySourceInput } from "../materialize-accessibility-source-input.mjs";
import { buildFixture as buildOfficialSourceFixture } from "../import-official-sources.mjs";
import {
  retainPreAuthorityRideEdges,
  syncCanonicalAccessibilityEvidence,
} from "../apply-accessibility-evidence-to-bundled-pack.mjs";
import { expandExternalStopTimes } from "./external-stop-times.mjs";
import { validateSourceSnapshotFreshness } from "../validate-source-snapshot-freshness.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  candidateBuildNow,
  requiredPositiveInteger,
  requiredString,
  requiredStringArray,
  requiredUtcDateString,
  sha256HexString,
} from "./datapack-value-validators.mjs";
import {
  candidateArtifactFreshness,
  productionStationExitFreshUntil,
  productionTimetableFreshness,
  timetableFreshnessSkipReason,
} from "./datapack-freshness-evaluator.mjs";
import {
  assertSourceSnapshotSet,
  readPinnedBuildJson,
  requiredSourceSnapshots,
  resolveBuildInputPath,
  validateOfficialOdFareEvidence,
} from "./datapack-pinned-inputs.mjs";
import {
  applyCandidateNetworkEdgeProjectionInternal,
  candidateNetworkEdgeEvidence,
} from "./datapack-network-edge-admission.mjs";

const defaultRepositoryRoot = path.resolve(import.meta.dirname, "../../..");
const candidateBuildSpecArtifactKind = "datapack-candidate-build-spec";
const candidateBuildSpecHashFields = [
  "sourceSnapshotSetHash",
  "approvedAliasLedgerHash",
  "facilityEvidenceLedgerHash",
  "routeEvidenceLedgerHash",
  "approvedOverrideSetHash",
  "sourceInventorySha256",
];

export async function resolveCandidateBuildFreshnessAndProvenance({
  buildSpec,
  buildSpecBytes,
  sourceFixture,
  fixture,
  officialOdFareEvidence,
  overrideBinding,
  validationNow,
  artifactFreshUntil,
  validationOnlyProductionFixture,
  repositoryRoot,
}) {
  // #913: 시간표 원천 신선도를 팩 만료에 반영한다. inventory는 network edge 증거와 같은 결속 입력
  // (buildSpec.networkEdgeEvidence.sourceInventory, 바이트 sha 고정)이고 spec sourceInventorySha256과 같아야 한다.
  // 대상은 발행 범위인 전국 후보의 production 팩이다. 수도권 pilot 범위(capital_pilot_android_v1) 팩의 4호선 pilot trip은
  // 원천 표기가 없어 이 계산에 넣을 수 없고, 그 범위와 fixture 팩, 검증 전용 빌드(dev 채널 출력)는 발행 대상이 아니다.
  const productionPacks = (sourceFixture.packs ?? []).filter(({ artifactKind }) => artifactKind === "production");
  const skipReason = timetableFreshnessSkipReason({
    productionScopeId: buildSpec.productionScopeId, productionPacks, validationOnly: validationOnlyProductionFixture,
  });
  if (skipReason !== null) {
    return {
      fixture,
      candidateBuild: {
        ...candidateBuildProvenance(buildSpec, sha256(buildSpecBytes), officialOdFareEvidence, overrideBinding, validationNow),
        // 리뷰 F2: 시간표 신선도를 의도적으로 계산하지 않은 사유를 남긴다.
        artifactFreshness: { timetableFreshness: "SKIPPED", skipReason, freshUntil: artifactFreshUntil },
      },
      artifactFreshUntil,
      outputArtifactKind: validationOnlyProductionFixture ? "fixture" : null,
      validationOnlyProductionFixture,
    };
  }
  const [{ value: timetableInventory }, freshnessPolicyBytes, ledgerBytes, governancePolicyBytes] = await Promise.all([
    readPinnedBuildJson(buildSpec.networkEdgeEvidence?.sourceInventory, "buildSpec.networkEdgeEvidence.sourceInventory", undefined, repositoryRoot),
    readFile(path.join(repositoryRoot, "release/product-gates/datapack-freshness-sla.json")),
    readFile(path.join(repositoryRoot, "tools/datapack/release/source-snapshots.json")),
    readFile(path.join(repositoryRoot, "tools/datapack/source-governance-policy.json")),
  ]);
  if (sha256(Buffer.from(JSON.stringify(timetableInventory))) !== buildSpec.sourceInventorySha256) {
    throw new Error("candidate timetable freshness inventory does not match buildSpec.sourceInventorySha256");
  }
  // #913 후속: 서버 번들 FINAL과 같은 입력·같은 계산으로 spec 인용 원천 전체의 정책 신선도를 구한다.
  const citedSourceFreshness = validateSourceSnapshotFreshness({
    buildSpec,
    snapshots: JSON.parse(ledgerBytes),
    policy: JSON.parse(freshnessPolicyBytes),
    evaluationAt: requiredUtcDateString(buildSpec.publishedAt, "buildSpec.publishedAt"),
    governancePolicy: JSON.parse(governancePolicyBytes),
    inventory: timetableInventory,
    governancePolicySha256: sha256(governancePolicyBytes),
    governancePolicyBytes,
  });
  const artifactFreshness = candidateArtifactFreshness({
    networkFreshUntil: artifactFreshUntil,
    citedSources: citedSourceFreshness.results,
    timetable: productionTimetableFreshness({
      packs: productionPacks,
      sourceSnapshots: buildSpec.sourceSnapshots,
      inventory: timetableInventory,
      freshnessPolicy: JSON.parse(freshnessPolicyBytes),
      evaluationAt: requiredUtcDateString(buildSpec.publishedAt, "buildSpec.publishedAt"),
      now: validationNow,
    }),
    stationExits: productionStationExitFreshUntil(
      productionPacks,
      timetableInventory,
      buildSpec.sourceSnapshots,
      validationNow,
    ),
  });
  const resolvedFreshUntil = artifactFreshness.freshUntil;
  return {
    fixture,
    candidateBuild: {
      ...candidateBuildProvenance(
        buildSpec,
        sha256(buildSpecBytes),
        officialOdFareEvidence,
        overrideBinding,
        validationNow,
      ),
      artifactFreshness,
    },
    artifactFreshUntil: resolvedFreshUntil,
    outputArtifactKind: validationOnlyProductionFixture ? "fixture" : null,
    validationOnlyProductionFixture,
  };
}

export async function projectCandidateFixtureForAccessibilityAuthority({
  buildSpec,
  sourceFixture,
  repositoryRoot = defaultRepositoryRoot,
  retainPreAuthorityRideOnly = true,
}) {
  if (typeof retainPreAuthorityRideOnly !== "boolean") {
    throw new TypeError("retainPreAuthorityRideOnly must be a boolean");
  }
  const trackedSourceFixture = expandExternalStopTimes(JSON.parse(await readFile(await resolveBuildInputPath(
    buildSpec?.fixturePath,
    "buildSpec.fixturePath",
    repositoryRoot,
  ))), { repositoryRoot });
  if (canonicalJson(sourceFixture) !== canonicalJson(trackedSourceFixture)) {
    throw new Error("accessibility replay source fixture mismatch");
  }
  const fixture = structuredClone(sourceFixture);
  const validationNow = candidateReplayNow(buildSpec);
  const officialOdFareAdmissionBytes = await readFile(
    path.join(repositoryRoot, "tools/datapack/official-od-fare-admission.json"),
  );
  const officialOdFareAdmissions = officialOdFareAdmissionsBySource(
    JSON.parse(officialOdFareAdmissionBytes.toString("utf8")),
  );
  await validateCandidateBuildSpec(
    structuredClone(buildSpec),
    fixture,
    officialOdFareAdmissions,
    officialOdFareAdmissionBytes,
    repositoryRoot,
    validationNow,
    { includePackAccessibilityFreshness: false },
  );
  const accessibilitySourceIds = [
    "kric-station-convenience-standard",
    "seoul-metro-accessibility",
  ];
  const [inputBytes, inventoryBytes] = await Promise.all([
    readFile(await resolveBuildInputPath(
      "tools/datapack/inputs/capital-pilot-production-source-input.json",
      "capital accessibility source input",
      repositoryRoot,
    )),
    readFile(await resolveBuildInputPath(
      buildSpec?.networkEdgeEvidence?.sourceInventory?.path,
      "source inventory",
      repositoryRoot,
    )),
  ]);
  const input = JSON.parse(inputBytes);
  const inventory = JSON.parse(inventoryBytes);
  const snapshotsBySourceId = new Map(await Promise.all(accessibilitySourceIds.map(async (sourceId) => {
    const inventorySources = inventory.sources?.filter(({ id }) => id === sourceId) ?? [];
    const candidateSources = buildSpec.sourceSnapshots?.filter((row) => row.sourceId === sourceId) ?? [];
    const evidence = inventorySources[0]?.accessibilityAdmissionEvidence;
    const snapshotPath = evidence?.snapshotPath;
    if (inventorySources.length !== 1 || candidateSources.length !== 1
      || typeof snapshotPath !== "string"
      || evidence.snapshotId !== candidateSources[0].snapshotId) {
      throw new Error(`candidate-selected ${sourceId} accessibility snapshot missing`);
    }
    const snapshotBytes = await readFile(await resolveBuildInputPath(
      snapshotPath,
      `candidate-selected ${sourceId} accessibility snapshot`,
      repositoryRoot,
    ));
    const snapshot = JSON.parse(snapshotBytes);
    if (snapshot.snapshotId !== candidateSources[0].snapshotId) {
      throw new Error(`candidate-selected ${sourceId} accessibility snapshot mismatch`);
    }
    return [sourceId, snapshot];
  })));
  const materializedInput = alignCandidateScheduleProvenance(
    materializeAccessibilitySourceInput({
      input,
      kricSnapshot: snapshotsBySourceId.get("kric-station-convenience-standard"),
      seoulSnapshot: snapshotsBySourceId.get("seoul-metro-accessibility"),
    }),
    inventory,
    buildSpec,
  );
  const reviewedFixture = buildOfficialSourceFixture(inventory, materializedInput);
  const reviewedPack = reviewedFixture.packs?.find(({ id }) => id === "capital");
  if (reviewedFixture.packs?.filter(({ id }) => id === "capital").length !== 1 || !reviewedPack) {
    throw new Error("candidate-selected reviewed accessibility capital pack is invalid");
  }
  syncCanonicalAccessibilityEvidence(fixture, reviewedPack);
  if (retainPreAuthorityRideOnly) {
    retainPreAuthorityRideEdges(fixture, "candidate-selected canonical pack");
  }
  return fixture;
}

// capital-pilot-production-source-input.json은 후보 입력 매니페스트에 고정되지 않아 원천 재승인 커밋이
// 후보 갱신보다 먼저 scheduleProvenance를 새 스냅샷으로 올릴 수 있다. 접근성 투영(syncCanonicalAccessibilityEvidence)은
// 시간표를 소비하지 않으므로, 후보 spec과 후보 inventory가 동일한 승인 시간표 스냅샷을 가리킬 때만
// scheduleProvenance를 후보 승인 스냅샷에 정렬한다(불일치·미승인은 그대로 두어 fail-closed 유지).
export function alignCandidateScheduleProvenance(input, inventory, buildSpec) {
  const provenance = input?.scheduleProvenance;
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance) || typeof provenance.sourceId !== "string") {
    return input;
  }
  const inventoryMatches = inventory?.sources?.filter(({ id }) => id === provenance.sourceId) ?? [];
  const candidateMatches = buildSpec?.sourceSnapshots?.filter((row) => row?.sourceId === provenance.sourceId) ?? [];
  if (inventoryMatches.length !== 1 || candidateMatches.length !== 1) return input;
  const admission = inventoryMatches[0]?.admissionEvidence;
  const candidateSnapshot = candidateMatches[0];
  if (admission?.decision !== "APPROVED"
    || typeof admission.snapshotId !== "string"
    || admission.snapshotId !== candidateSnapshot?.snapshotId
    || typeof admission.rawSha256 !== "string"
    || typeof admission.adminReviewRecordHash !== "string") {
    return input;
  }
  const reverified = Array.isArray(admission.reverifiedFromSnapshotIds) ? admission.reverifiedFromSnapshotIds : [];
  if (provenance.sourceSnapshotId === admission.snapshotId || reverified.includes(provenance.sourceSnapshotId)) {
    return input;
  }
  return {
    ...input,
    scheduleProvenance: {
      ...provenance,
      sourceSnapshotId: admission.snapshotId,
      providerRecordHash: admission.rawSha256,
      evidenceHash: admission.adminReviewRecordHash,
      retrievedAt: candidateSnapshot.retrievedAt ?? admission.approvedAt ?? provenance.retrievedAt,
    },
  };
}

export function candidateReplayNow(buildSpec) {
  return new Date(requiredUtcDateString(
    buildSpec?.publishedAt,
    "buildSpec.publishedAt",
  ));
}

export function validateCandidateFixtureOverride({
  authorityBytes,
  buildSpec,
  buildSpecBytes,
  candidateFixtureBytes,
  projectedFixture,
  sourceFixtureBytes,
}) {
  for (const [label, bytes] of Object.entries({
    authorityBytes,
    buildSpecBytes,
    candidateFixtureBytes,
    sourceFixtureBytes,
  })) {
    if (!Buffer.isBuffer(bytes)) throw new Error(`${label} must be bytes`);
  }
  let authority;
  let candidateFixture;
  try {
    authority = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(authorityBytes));
    candidateFixture = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(candidateFixtureBytes));
  } catch {
    throw new Error("candidate fixture override must be UTF-8 JSON");
  }
  const canonicalAuthority = canonicalCurrentReleaseCandidateAccessibilityAuthorityJson(authority);
  const canonicalFixture = canonicalCurrentReleaseCandidateFixtureJson(candidateFixture);
  if (authorityBytes.toString("utf8") !== canonicalAuthority
    || candidateFixtureBytes.toString("utf8") !== canonicalFixture) {
    throw new Error("candidate fixture override bytes are not canonical");
  }
  const buildSpecSha256 = sha256(buildSpecBytes);
  const sourceFixtureSha256 = sha256(sourceFixtureBytes);
  const candidateFixtureSha256 = sha256(candidateFixtureBytes);
  if (authority.buildInput.buildSpecSha256 !== buildSpecSha256
    || authority.buildInput.sourceFixtureSha256 !== sourceFixtureSha256
    || authority.buildInput.candidateFixtureSha256 !== candidateFixtureSha256
    || authority.candidate.candidateId !== buildSpec?.candidateId
    || authority.candidate.sourceSetSha256 !== buildSpec?.sourceSnapshotSetHash) {
    throw new Error("candidate fixture override authority binding mismatch");
  }
  const expected = rebuildCurrentReleaseCandidateFixture({ projectedFixture, authority });
  if (canonicalJson(expected) !== canonicalJson(candidateFixture)) {
    throw new Error("candidate fixture override projection mismatch");
  }
  return {
    authority,
    fixture: candidateFixture,
    binding: {
      sourceFixtureSha256,
      candidateFixtureSha256,
      serverRouteCoverageAuthoritySha256: authority.authoritySha256,
    },
  };
}

export function assertBuildSpecFixtureSha256(buildSpec, sourceFixtureBytes, sourceFixture = undefined) {
  const hasNativeAdmission = Array.isArray(buildSpec?.sourceSnapshots)
    && buildSpec.sourceSnapshots.some((snapshot) =>
      Object.hasOwn(snapshot ?? {}, "admissionRecordSha256s"));
  const hasAssemblyInputs = Object.hasOwn(sourceFixture ?? {}, "assemblyInputs");
  const fixtureSha256 = buildSpec?.fixtureSha256;
  if (fixtureSha256 === undefined && !hasNativeAdmission && !hasAssemblyInputs) return;
  if (typeof fixtureSha256 !== "string" || !/^[a-f0-9]{64}$/.test(fixtureSha256)) {
    throw new Error("buildSpec.fixtureSha256 must be a lowercase SHA-256");
  }
  if (fixtureSha256 !== sha256(sourceFixtureBytes)) {
    throw new Error("buildSpec.fixtureSha256 must match source fixture bytes");
  }
}

export async function validateCandidateBuildSpec(
  buildSpec,
  fixture,
  admissions,
  admissionBytes,
  repositoryRoot = defaultRepositoryRoot,
  now = candidateBuildNow(),
  { includePackAccessibilityFreshness = true } = {},
) {
  if (typeof includePackAccessibilityFreshness !== "boolean") {
    throw new TypeError("candidate accessibility freshness mode is invalid");
  }
  if (!buildSpec || typeof buildSpec !== "object" || Array.isArray(buildSpec)) {
    throw new Error("buildSpec must be an object");
  }
  if (buildSpec.schemaVersion !== 1) {
    throw new Error("buildSpec.schemaVersion must be 1");
  }
  if (requiredString(buildSpec.artifactKind, "buildSpec.artifactKind") !== candidateBuildSpecArtifactKind) {
    throw new Error(`buildSpec.artifactKind must be ${candidateBuildSpecArtifactKind}`);
  }
  requiredString(buildSpec.candidateId, "buildSpec.candidateId");
  requiredString(buildSpec.productionScopeId, "buildSpec.productionScopeId");
  applyCandidateReleaseIdentity(buildSpec, fixture);
  await resolveBuildInputPath(buildSpec.fixturePath, "buildSpec.fixturePath", repositoryRoot);
  requiredStringArray(buildSpec.sourceSnapshotIds, "buildSpec.sourceSnapshotIds");
  const sourceSnapshots = requiredSourceSnapshots(
    buildSpec.sourceSnapshots,
    "buildSpec.sourceSnapshots",
    now,
  );
  const hasNativeAdmissions = sourceSnapshots.some((snapshot) => snapshot.admissionRecordSha256s);
  const hasAssemblyInputs = Object.hasOwn(fixture, "assemblyInputs");
  if (hasNativeAdmissions || hasAssemblyInputs) {
    const inputBytes = Object.fromEntries(await Promise.all(Object.entries(NATIONWIDE_CANDIDATE_INPUT_PATHS)
      .map(async ([name, relative]) => [name, await readFile(path.join(repositoryRoot, relative))])));
    inputBytes.productionScope = await readFile(path.join(repositoryRoot, buildSpec.productionScope.path));
    validateNationwideCandidateSourceSet({ candidate: buildSpec, inputBytes });
    if (hasAssemblyInputs) {
      assertNationwideAssemblyInputs({
        assemblyInputs: fixture.assemblyInputs,
        expectedSourceIds: buildSpec.assemblySourceIds,
        selectedSources: JSON.parse(inputBytes.fanIn).selectedSources,
      });
    }
  }
  assertSourceSnapshotSet(buildSpec.sourceSnapshotIds, sourceSnapshots);
  for (const field of candidateBuildSpecHashFields) {
    sha256HexString(buildSpec[field], `buildSpec.${field}`);
  }
  const builderGitSha = requiredString(buildSpec.builderGitSha, "buildSpec.builderGitSha");
  if (!/^[a-f0-9]{7,40}$/i.test(builderGitSha)) {
    throw new Error("buildSpec.builderGitSha must be a git sha");
  }
  requiredString(buildSpec.builderVersion, "buildSpec.builderVersion");
  await validateCandidateProductionScope(buildSpec, fixture, { repositoryRoot });
  const artifactFreshUntil = await applyCandidateNetworkEdgeProjectionInternal(
    buildSpec,
    fixture,
    { repositoryRoot, now, includePackAccessibilityFreshness },
  );
  return {
    officialOdFareEvidence: validateOfficialOdFareEvidence(
      buildSpec.officialOdFareEvidence,
      fixture,
      admissions,
      admissionBytes,
    ),
    artifactFreshUntil,
  };
}

export async function validateCandidateProductionScope(buildSpec, fixture, { repositoryRoot = defaultRepositoryRoot } = {}) {
  const policyPath = path.join(repositoryRoot, "tools/datapack/nationwide-coverage-targets.json");
  const policyBytes = await readFile(policyPath);
  if (buildSpec.productionScopePolicy?.path !== "tools/datapack/nationwide-coverage-targets.json"
    || buildSpec.productionScopePolicy?.sha256 !== sha256(policyBytes)) {
    throw new Error("buildSpec production scope policy identity mismatch");
  }
  const retiredPolicy = JSON.parse(policyBytes);
  assertNoRetiredTransitReferences(fixture, retiredPolicy.inactiveLineExclusions);
}

export function applyCandidateReleaseIdentity(buildSpec, fixture) {
  const publishedAt = requiredUtcDateString(buildSpec.publishedAt, "buildSpec.publishedAt");
  const releaseSequence = requiredPositiveInteger(
    buildSpec.releaseSequence,
    "buildSpec.releaseSequence",
  );
  const manifest = fixture?.manifest;
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("fixture.manifest must be an object");
  }
  if (
    manifest.publishedAt !== undefined
    && requiredUtcDateString(manifest.publishedAt, "manifest.publishedAt") !== publishedAt
  ) {
    throw new Error("manifest.publishedAt must match buildSpec.publishedAt");
  }
  if (
    manifest.releaseSequence !== undefined
    && requiredPositiveInteger(manifest.releaseSequence, "manifest.releaseSequence") !== releaseSequence
  ) {
    throw new Error("manifest.releaseSequence must match buildSpec.releaseSequence");
  }
  Object.assign(manifest, { publishedAt, releaseSequence });
  return { publishedAt, releaseSequence };
}

function candidateBuildProvenance(
  buildSpec,
  buildSpecSha256,
  officialOdFareEvidence,
  overrideBinding = null,
  validationNow = candidateBuildNow(),
) {
  const normalizedHashes = Object.fromEntries(candidateBuildSpecHashFields.map((field) => [
    field,
    sha256HexString(buildSpec[field], `buildSpec.${field}`),
  ]));
  return {
    schemaVersion: buildSpec.schemaVersion,
    artifactKind: requiredString(buildSpec.artifactKind, "buildSpec.artifactKind"),
    candidateId: requiredString(buildSpec.candidateId, "buildSpec.candidateId"),
    productionScopeId: requiredString(buildSpec.productionScopeId, "buildSpec.productionScopeId"),
    publishedAt: requiredUtcDateString(buildSpec.publishedAt, "buildSpec.publishedAt"),
    releaseSequence: requiredPositiveInteger(buildSpec.releaseSequence, "buildSpec.releaseSequence"),
    buildSpecSha256,
    sourceSnapshotIds: requiredStringArray(buildSpec.sourceSnapshotIds, "buildSpec.sourceSnapshotIds"),
    sourceSnapshots: requiredSourceSnapshots(
      buildSpec.sourceSnapshots,
      "buildSpec.sourceSnapshots",
      validationNow,
    ),
    sourceSnapshotSetHash: normalizedHashes.sourceSnapshotSetHash,
    approvedAliasLedgerHash: normalizedHashes.approvedAliasLedgerHash,
    facilityEvidenceLedgerHash: normalizedHashes.facilityEvidenceLedgerHash,
    routeEvidenceLedgerHash: normalizedHashes.routeEvidenceLedgerHash,
    approvedOverrideSetHash: normalizedHashes.approvedOverrideSetHash,
    sourceInventorySha256: normalizedHashes.sourceInventorySha256,
    builderGitSha: requiredString(buildSpec.builderGitSha, "buildSpec.builderGitSha"),
    builderVersion: requiredString(buildSpec.builderVersion, "buildSpec.builderVersion"),
    ...(overrideBinding ? {
      sourceFixtureSha256: sha256HexString(
        overrideBinding.sourceFixtureSha256,
        "candidate fixture override sourceFixtureSha256",
      ),
      candidateFixtureSha256: sha256HexString(
        overrideBinding.candidateFixtureSha256,
        "candidate fixture override candidateFixtureSha256",
      ),
      serverRouteCoverageAuthoritySha256: sha256HexString(
        overrideBinding.serverRouteCoverageAuthoritySha256,
        "candidate fixture override serverRouteCoverageAuthoritySha256",
      ),
    } : {}),
    ...(buildSpec.itxTopologyEvidenceSha256
      ? { itxTopologyEvidenceSha256: sha256HexString(
          buildSpec.itxTopologyEvidenceSha256,
          "buildSpec.itxTopologyEvidenceSha256",
        ) }
      : {}),
    ...(buildSpec.networkEdgeEvidence
      ? { networkEdgeEvidence: candidateNetworkEdgeEvidence(
          buildSpec.networkEdgeEvidence,
          validationNow,
          overrideBinding == null,
        ) }
      : {}),
    ...(officialOdFareEvidence ? { officialOdFareEvidence } : {}),
  };
}
