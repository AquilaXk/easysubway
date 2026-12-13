#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { NATIONWIDE_CANDIDATE_INPUT_PATHS, validateNationwideCandidateSourceSet } from "./validate-candidate-source-set.mjs";
import { assertNationwideAssemblyInputs } from "./lib/nationwide-assembly-binding.mjs";
import {
  canonicalJson,
  validatePackUrl,
  validatePackUrlMatchesStagedPath,
} from "./lib/manifest-validation.mjs";
import { officialOdFareAdmissionsBySource } from "./lib/official-od-fare-evidence.mjs";
import { assertNoRetiredTransitReferences } from "./project-retired-transit-lines.mjs";
import {
  canonicalCurrentReleaseCandidateAccessibilityAuthorityJson,
  canonicalCurrentReleaseCandidateFixtureJson,
  rebuildCurrentReleaseCandidateFixture,
  validateCurrentReleaseCandidateAccessibilityAuthorityReplay,
} from "./build-current-release-candidate-accessibility-input.mjs";
import { materializeStationLineAccessibility } from "./materialize-station-line-accessibility.mjs";
import { materializeAccessibilitySourceInput } from "./materialize-accessibility-source-input.mjs";
import { buildFixture as buildOfficialSourceFixture } from "./import-official-sources.mjs";
import {
  retainPreAuthorityRideEdges,
  syncCanonicalAccessibilityEvidence,
} from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { bindStationContacts, loadStationContactInputs } from "./build-station-contacts.mjs";
import {
  deriveTransferGuideSteps,
  loadTransferGuideInputs,
  transferGuideReport,
  transferGuideSourceRow,
} from "./build-transfer-guide-steps.mjs";
import { expandExternalStopTimes } from "./lib/external-stop-times.mjs";
import { validateSourceSnapshotFreshness } from "./validate-source-snapshot-freshness.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  buildExpiresAt,
  buildPublishedAt,
  candidateBuildNow,
  defaultReleaseSequence,
  isAsymmetricTransferLink,
  optionalPositiveInteger,
  optionalUtcDateString,
  outOfStationTransferNetworkEdges,
  parseArgs,
  requireArg,
  requiredPositiveInteger,
  requiredString,
  requiredStringArray,
  requiredUtcDateString,
  sha256HexString,
  transferValidatedItxStationCatalogEvidence,
} from "./lib/datapack-value-validators.mjs";
import { validateFixture } from "./lib/datapack-fixture-validation.mjs";
import {
  canonicalRepresentativeRouteRegressions,
  canonicalRouteRegressionScope,
  manifestSignature,
  outputPathForPack,
  packSignature,
  regionalQualityMetrics,
  representativeRouteRegressionSignature,
} from "./lib/datapack-manifest-metrics.mjs";
import { packFieldProvenance } from "./lib/datapack-field-provenance.mjs";
import {
  candidateArtifactFreshness,
  productionAccessibilityFreshUntil,
  productionTimetableFreshness,
  timetableFreshnessSkipReason,
} from "./lib/datapack-freshness-evaluator.mjs";
import {
  admittedCapitalLineEvidence,
  admittedIncheonTopologyEvidence,
  materializeIncheonNetworkEdges,
  normalizeUnverifiedNetworkEdgeStates,
  projectCapitalTopologyIntoCanonicalFixture,
  projectIncheonNetworkEdges,
  validateProductionIncheonNetworkEdgeFixture,
  validateSourceSeparatedCurrentTopology,
} from "./lib/datapack-topology-projection.mjs";
import { buildSqlitePack } from "./lib/datapack-sqlite-writer.mjs";
import {
  assertSourceSnapshotSet,
  readPinnedBuildJson,
  requiredSourceSnapshots,
  resolveBuildInputPath,
  validateOfficialOdFareEvidence,
} from "./lib/datapack-pinned-inputs.mjs";
import {
  admittedItxNetworkEdgeEvidence,
  projectedItxDirectionalPairs,
  validateItxCurrentTopologyAdmission,
  validateTrackedItxTopologyEvidence,
} from "./lib/datapack-itx-admission.mjs";
import {
  admittedKricEscalatorAccessibilityEvidence,
  admittedRegisteredIncheonAccessibilityEvidence,
  admittedTrackedIncheonAccessibilityEvidence,
  validateRegisteredIncheonAccessibilityFixture,
} from "./lib/datapack-accessibility-admission.mjs";
import {
  applyCandidateNetworkEdgeProjection,
  applyCandidateNetworkEdgeProjectionInternal,
  candidateNetworkEdgeEvidence,
  validateCapitalTopologyReverification,
} from "./lib/datapack-network-edge-admission.mjs";

export {
  admittedCapitalLineEvidence,
  admittedIncheonTopologyEvidence,
  admittedItxNetworkEdgeEvidence,
  admittedKricEscalatorAccessibilityEvidence,
  admittedRegisteredIncheonAccessibilityEvidence,
  admittedTrackedIncheonAccessibilityEvidence,
  applyCandidateNetworkEdgeProjection,
  buildSqlitePack,
  candidateArtifactFreshness,
  candidateNetworkEdgeEvidence,
  isAsymmetricTransferLink,
  materializeIncheonNetworkEdges,
  normalizeUnverifiedNetworkEdgeStates,
  outOfStationTransferNetworkEdges,
  packFieldProvenance,
  productionAccessibilityFreshUntil,
  productionTimetableFreshness,
  projectCapitalTopologyIntoCanonicalFixture,
  projectIncheonNetworkEdges,
  projectedItxDirectionalPairs,
  timetableFreshnessSkipReason,
  transferValidatedItxStationCatalogEvidence,
  validateCapitalTopologyReverification,
  validateItxCurrentTopologyAdmission,
  validateProductionIncheonNetworkEdgeFixture,
  validateRegisteredIncheonAccessibilityFixture,
  validateSourceSeparatedCurrentTopology,
  validateTrackedItxTopologyEvidence,
};

const root = path.resolve(import.meta.dirname, "../..");
const canonicalSqliteHeaderVersion = 3_053_000;
const candidateBuildSpecArtifactKind = "datapack-candidate-build-spec";
const candidateBuildSpecHashFields = [
  "sourceSnapshotSetHash",
  "approvedAliasLedgerHash",
  "facilityEvidenceLedgerHash",
  "routeEvidenceLedgerHash",
  "approvedOverrideSetHash",
  "sourceInventorySha256",
];

export async function main(
  argv = process.argv.slice(2),
  { repositoryRoot = root } = {},
) {
  const root = path.resolve(repositoryRoot);
  const args = parseArgs(argv);
  const buildSpecValidationOnlyRequested = args["build-spec"] != null
    && process.env.EASYSUBWAY_DATAPACK_BUILD_SPEC_VALIDATION_ONLY === "true";
  const outputDir = path.resolve(root, requireArg(args, "output"));
  const schema = await readFile(path.join(root, "tools/datapack/schema/catalog-schema.sql"), "utf8");
  const officialOdFareAdmissionBytes = await readFile(path.join(root, "tools/datapack/official-od-fare-admission.json"));
  const officialOdFareAdmissionBundle = JSON.parse(officialOdFareAdmissionBytes);
  const officialOdFareAdmissions = officialOdFareAdmissionsBySource(officialOdFareAdmissionBundle);
  const {
    fixture,
    candidateBuild,
    artifactFreshUntil,
    outputArtifactKind,
    validationOnlyProductionFixture,
  } = await loadBuildInput(
    args,
    officialOdFareAdmissions,
    officialOdFareAdmissionBytes,
    root,
  );
  if (buildSpecValidationOnlyRequested && validationOnlyProductionFixture !== true) {
    throw new Error(
      "build-spec validation-only requires a production source fixture without accessibility authority replay",
    );
  }
  if (fixture.coverageLineOperatorScopeSemantics === "UNION_OF_PACK_SCOPES" && Array.isArray(fixture.packs)) {
    const packScopes = fixture.packs.flatMap((pack) => pack.coverageLineOperatorScopes ?? []);
    if (packScopes.length > 0) {
      const seen = new Set();
      fixture.coverageLineOperatorScopes = packScopes.filter((scope) => {
        const key = `${scope.regionId}:${scope.operatorId}:${scope.lineId}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
  }
  validateFixture(fixture);
  const manifestPacks = [];
  const provenancePacks = [];
  const stagedPackFiles = [];
  for (const pack of fixture.packs) {
    const artifactKind = outputArtifactKind ?? pack.artifactKind ?? "fixture";
    if (artifactKind === "production" && pack.stationContacts == null) {
      const contactsInputs = await loadStationContactInputs({ repositoryRoot: root });
      pack.stationContacts = bindStationContacts({ ...contactsInputs, pack }).rows;
    }
    // #957: 국토교통부 환승 이동경로 단계 문장을 원문 그대로 싣는다. 매핑하지 못한 시퀀스는 빼고 provenance 보고에 개수와 목록으로 남긴다.
    if (artifactKind === "production" && pack.transferGuideSteps == null) {
      const guideInputs = await loadTransferGuideInputs({ repositoryRoot: root, evaluationAt: candidateBuildNow().toISOString() });
      const guide = deriveTransferGuideSteps({
        ...guideInputs,
        catalog: { stations: pack.stations, lines: pack.lines, stationLines: pack.stationLines },
        routeEdges: pack.networkEdges ?? [],
      });
      pack.transferGuideSteps = guide.rows;
      pack.transferGuideSources = guide.rows.length === 0
        ? []
        : [transferGuideSourceRow({ result: guide, rawSha256: guideInputs.snapshot.rawSha256 })];
      pack.transferGuideReport = transferGuideReport({ result: guide, rawSha256: guideInputs.snapshot.rawSha256 });
    }
    const packUrl = pack.url ?? `catalog/${pack.id}-v${pack.version}.sqlite.gz`;
    // requiredString은 non-empty 문자열을 강제하고, 검증·경로 파생·매니페스트는 모두 raw packUrl을
    // 대상으로 한다(추출 전 로컬 validatePackUrl과 동일 — 검증 대상과 실사용 문자열 일치).
    requiredString(packUrl, "pack.url");
    validatePackUrl(packUrl, "pack.url");
    validatePackUrlMatchesStagedPath(packUrl, pack, "pack.url");
    const outputPackPath = outputPathForPack(outputDir, packUrl, pack);
    const outputSqlitePath = outputPackPath.replace(/\.gz$/, "");
    const stagingDir = await mkdtemp(path.join(tmpdir(), "easysubway-datapack-pack-"));
    const stagedSqlitePath = path.join(stagingDir, "pack.sqlite");
    let sqliteBytes;
    try {
      buildSqlitePack(stagedSqlitePath, schema, pack, officialOdFareAdmissions, { repositoryRoot: root });
      sqliteBytes = await readFile(stagedSqlitePath);
      // ponytail: offset 96 is informational and otherwise records the platform SQLite patch version.
      sqliteBytes.writeUInt32BE(canonicalSqliteHeaderVersion, 96);
    } finally {
      await rm(stagingDir, { recursive: true, force: true });
    }
    // #998: Z_RLE는 SQLite 페이지에서 LZ77 일치를 쓰지 못해 같은 팩이 약 6배 커졌다. 기본 전략 level 9를 쓴다.
    // 결정성은 mtime 0과 고정 Node 런타임(.nvmrc)이, byte 9(OS 표지) 255가 플랫폼 차이 제거를 맡는다.
    const compressedBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
    compressedBytes[9] = 255;
    const compressedSha256 = sha256(compressedBytes);
    const sqliteSha256 = sha256(sqliteBytes);
    const sizeBytes = compressedBytes.length;
    stagedPackFiles.push({ outputPackPath, outputSqlitePath, sqliteBytes, compressedBytes });
    const representativeRouteRegressions = canonicalRepresentativeRouteRegressions(
      pack.representativeRouteRegressions,
    );

    const manifestPack = {
      id: pack.id,
      version: pack.version,
      artifactKind,
      url: packUrl,
      sha256: compressedSha256,
      sqliteSha256,
      sizeBytes,
      signature: packSignature({
        id: pack.id,
        version: pack.version,
        manifestVersion: fixture.manifest.manifestVersion ?? 1,
        artifactKind,
        url: packUrl,
        sha256: compressedSha256,
        sqliteSha256,
        sizeBytes,
      }),
      schemaVersion: pack.schemaVersion,
      sourceInventory: pack.sourceInventory,
      regionalQualityMetrics: regionalQualityMetrics(pack),
      ...(pack.routeRegressionScope ? { routeRegressionScope: canonicalRouteRegressionScope(pack.routeRegressionScope) } : {}),
      representativeRouteRegressions,
      representativeRouteRegressionSignature: representativeRouteRegressionSignature({
        id: pack.id,
        version: pack.version,
        artifactKind,
        url: packUrl,
        sha256: compressedSha256,
        sqliteSha256,
        sizeBytes,
        representativeRouteRegressions,
      }),
      requiredTables: pack.requiredTables,
      minimumTableRows: pack.minimumTableRows ?? {},
    };
    manifestPacks.push(manifestPack);
    provenancePacks.push(packFieldProvenance(pack, {
      artifactKind,
      sqliteSha256,
    }));
  }

  await mkdir(outputDir, { recursive: true });
  for (const staged of stagedPackFiles) {
    await mkdir(path.dirname(staged.outputPackPath), { recursive: true });
    await rm(staged.outputPackPath, { force: true });
    await rm(staged.outputSqlitePath, { force: true });
    await writeFile(staged.outputSqlitePath, staged.sqliteBytes);
    await writeFile(staged.outputPackPath, staged.compressedBytes);
  }

  const manifestPublishedAt = optionalUtcDateString(fixture.manifest.publishedAt, "manifest.publishedAt") ?? buildPublishedAt();
  const manifestExpiresAt = optionalUtcDateString(fixture.manifest.expiresAt, "manifest.expiresAt")
    ?? buildExpiresAt(manifestPublishedAt);
  const boundedManifestExpiresAt = artifactFreshUntil != null
    && Date.parse(artifactFreshUntil) < Date.parse(manifestExpiresAt)
    && Date.parse(artifactFreshUntil) > Date.parse(manifestPublishedAt)
    ? artifactFreshUntil
    : manifestExpiresAt;
  const manifest = {
    ...(fixture.manifest.manifestVersion === 2
      ? {
          manifestVersion: 2,
          channel: requiredString(fixture.manifest.channel, "manifest.channel"),
          releaseSequence: optionalPositiveInteger(fixture.manifest.releaseSequence, "manifest.releaseSequence")
            ?? defaultReleaseSequence(),
          publishedAt: manifestPublishedAt,
          expiresAt: boundedManifestExpiresAt,
          keyId: requiredString(fixture.manifest.keyId, "manifest.keyId"),
        }
      : fixture.manifest.releaseSequence === undefined
        ? {}
        : {
            // fixture(v1) manifest도 fixture build spec이 선언한 releaseSequence를 명시적으로 싣는다.
            releaseSequence: requiredPositiveInteger(fixture.manifest.releaseSequence, "manifest.releaseSequence"),
          }),
    ttlSeconds: fixture.manifest.ttlSeconds,
    packs: manifestPacks,
  };
  if (fixture.manifest.activePack !== undefined) {
    manifest.activePack = fixture.manifest.activePack;
  }
  if (fixture.manifest.emergencyOverride !== undefined) {
    manifest.emergencyOverride = fixture.manifest.emergencyOverride;
  }
  if (fixture.manifest.manifestVersion === 2) {
    manifest.signature = manifestSignature(manifest, manifestPacks);
  }

  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;
  await writeFile(path.join(outputDir, "current.json"), manifestJson);
  await writeFile(
    path.join(outputDir, "current.provenance.json"),
    `${JSON.stringify({
      schemaVersion: 1,
      artifactKind: "datapack-field-provenance",
      manifestSha256: sha256(Buffer.from(manifestJson)),
      ...(candidateBuild ? { candidateBuild } : {}),
      packs: provenancePacks,
    }, null, 2)}\n`,
  );
}

async function loadFixtureModeInput(args, fixtureArg, authorityArgs, repositoryRoot) {
  if (authorityArgs.some((value) => value != null)) {
    throw new Error("candidate fixture override requires --build-spec");
  }
  const fixture = JSON.parse(await readFile(path.resolve(repositoryRoot, fixtureArg), "utf8"));
  rejectTestOnlyBuildInput(fixture);
  if (Object.hasOwn(fixture, "assemblyInputs")) {
    throw new Error("assembly inputs require --build-spec");
  }
  const hasProductionPack = fixture.packs?.some(({ artifactKind }) => artifactKind === "production");
  const fixtureChannel = fixture.manifest?.channel == null
    ? null
    : requiredString(fixture.manifest.channel, "manifest.channel");
  if (hasProductionPack) {
    if (process.env.EASYSUBWAY_DATAPACK_PRODUCTION_FIXTURE_VALIDATION_ONLY !== "true") {
      throw new Error("production fixture builds are validation-only; release builds require --build-spec");
    }
  }
  if (fixture.manifest.manifestVersion === 2 && (hasProductionPack || fixtureChannel === "production")) {
    fixture.manifest = {
      ...fixture.manifest,
      manifestVersion: 2,
      channel: fixtureChannel === "candidate" ? "candidate" : "dev",
      releaseSequence: fixture.manifest.releaseSequence ?? 1,
      publishedAt: fixture.manifest.publishedAt ?? buildPublishedAt(),
      ...(hasProductionPack
        ? { keyId: process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID?.trim() || "production-v1" }
        : {}),
    };
  }
  if (args["test-only-itx-admission"] != null) {
    const admissionPath = await resolveBuildInputPath(
      args["test-only-itx-admission"],
      "testOnlyItxAdmission",
      repositoryRoot,
    );
    const admissionBytes = await readFile(admissionPath);
    await materializeTestOnlyItxAdmission(fixture, JSON.parse(admissionBytes), admissionBytes);
  }
  return {
    fixture,
    candidateBuild: null,
    artifactFreshUntil: null,
    outputArtifactKind: hasProductionPack ? "fixture" : null,
    validationOnlyProductionFixture: false,
  };
}

async function applyCandidateFixtureOverrideInput({
  buildSpec,
  buildSpecBytes,
  accessibilityReplaySourceFixture,
  sourceFixture,
  sourceFixtureBytes,
  candidateFixtureOverrideArg,
  routeCoverageAuthorityArg,
  stationLineInputArg,
  routeEdgeInputArg,
  repositoryRoot,
  validationNow,
  artifactFreshUntil,
}) {
  const projectedFixture = await projectCandidateFixtureForAccessibilityAuthority({
    buildSpec,
    sourceFixture: accessibilityReplaySourceFixture,
    repositoryRoot,
  });
  const [candidateFixtureBytes, authorityBytes] = await Promise.all([
    readFile(await resolveBuildInputPath(
      candidateFixtureOverrideArg,
      "candidateFixtureOverride",
      repositoryRoot,
    )),
    readFile(await resolveBuildInputPath(
      routeCoverageAuthorityArg,
      "serverRouteCoverageAuthority",
      repositoryRoot,
    )),
  ]);
  const validated = validateCandidateFixtureOverride({
    authorityBytes,
    buildSpec,
    buildSpecBytes,
    candidateFixtureBytes,
    projectedFixture,
    sourceFixtureBytes,
  });
  const fixture = transferValidatedItxStationCatalogEvidence(
    sourceFixture,
    validated.fixture,
  );
  const overrideBinding = validated.binding;
  const [stationLineInputBytes, routeEdgeInputBytes, transferMetricsBytes] = await Promise.all([
    readFile(await resolveBuildInputPath(
      stationLineInputArg,
      "current full-capital station-line input",
      repositoryRoot,
    )),
    readFile(await resolveBuildInputPath(
      routeEdgeInputArg,
      "current full-capital route-edge input",
      repositoryRoot,
    )),
    readFile(await resolveBuildInputPath(
      "tools/datapack/release/current-transfer-topology-metrics.json",
      "current transfer topology metrics",
      repositoryRoot,
    )),
  ]);
  validateCurrentReleaseCandidateAccessibilityAuthorityReplay({
    authority: validated.authority,
    projectedFixture,
    stationLineInputBytes,
    routeEdgeInputBytes,
    transferMetricsBytes,
  });
  const isNationwide = buildSpec?.productionScopeId === "nationwide_routing_android_v1"
    && (Array.isArray(buildSpec?.sourceSnapshots) && buildSpec.sourceSnapshots.length > 10);
  const accessibilityFreshUntil = candidateOverrideAccessibilityFreshUntil({
    authority: validated.authority,
    stationLineInputBytes,
    validationNow,
    isNationwide,
  });
  const nextArtifactFreshUntil = new Date(Math.min(
    Date.parse(artifactFreshUntil),
    Date.parse(accessibilityFreshUntil),
  )).toISOString();
  return { fixture, overrideBinding, artifactFreshUntil: nextArtifactFreshUntil };
}

async function resolveCandidateBuildFreshnessAndProvenance({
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

async function loadBuildInput(
  args,
  officialOdFareAdmissions,
  officialOdFareAdmissionBytes,
  repositoryRoot = root,
) {
  const fixtureArg = args.fixture;
  const buildSpecArg = args["build-spec"];
  const candidateFixtureOverrideArg = args["candidate-fixture-override"];
  const routeCoverageAuthorityArg = args["server-route-coverage-authority"];
  const stationLineInputArg = args["current-capital-station-line-input"];
  const routeEdgeInputArg = args["current-capital-route-edge-input"];
  const authorityArgs = [
    candidateFixtureOverrideArg,
    routeCoverageAuthorityArg,
    stationLineInputArg,
    routeEdgeInputArg,
  ];
  if (authorityArgs.some((value) => value != null) && authorityArgs.some((value) => value == null)) {
    throw new Error("--candidate-fixture-override, --server-route-coverage-authority, --current-capital-station-line-input and --current-capital-route-edge-input must be provided together");
  }
  if ((fixtureArg == null) === (buildSpecArg == null)) {
    throw new Error("exactly one of --fixture or --build-spec is required");
  }
  if (fixtureArg != null) {
    return loadFixtureModeInput(args, fixtureArg, authorityArgs, repositoryRoot);
  }
  if (args["test-only-itx-admission"] != null) {
    throw new Error("--test-only-itx-admission cannot be used with --build-spec");
  }

  const buildSpecPath = await resolveBuildInputPath(buildSpecArg, "buildSpec", repositoryRoot);
  const buildSpecBytes = await readFile(buildSpecPath);
  const buildSpec = JSON.parse(buildSpecBytes);
  const sourceFixturePath = await resolveBuildInputPath(
    buildSpec.fixturePath,
    "buildSpec.fixturePath",
    repositoryRoot,
  );
  const sourceFixtureBytes = await readFile(sourceFixturePath);
  const boundFixture = JSON.parse(sourceFixtureBytes);
  assertBuildSpecFixtureSha256(buildSpec, sourceFixtureBytes, boundFixture);
  // #899: 팩이 sha로 결속한 외부 공식 stop_times를 펼친다(결속 불일치는 실패).
  const sourceFixture = expandExternalStopTimes(boundFixture, { repositoryRoot });
  rejectTestOnlyBuildInput(sourceFixture);
  const hasProductionPack = sourceFixture.packs?.some(({ artifactKind }) => artifactKind === "production") === true;
  const replaysAccessibilityAuthority = candidateFixtureOverrideArg != null;
  const accessibilityReplaySourceFixture = replaysAccessibilityAuthority
    ? structuredClone(sourceFixture)
    : null;
  const validationOnlyProductionFixture = hasProductionPack
    && !replaysAccessibilityAuthority
    && process.env.EASYSUBWAY_DATAPACK_BUILD_SPEC_VALIDATION_ONLY === "true";
  const validationNow = replaysAccessibilityAuthority
    ? candidateReplayNow(buildSpec)
    : candidateBuildNow();
  const candidateValidation = await validateCandidateBuildSpec(
    buildSpec,
    sourceFixture,
    officialOdFareAdmissions,
    officialOdFareAdmissionBytes,
    repositoryRoot,
    validationNow,
    { includePackAccessibilityFreshness: !replaysAccessibilityAuthority },
  );
  const { officialOdFareEvidence } = candidateValidation;
  if (hasProductionPack && !replaysAccessibilityAuthority && !validationOnlyProductionFixture) {
    throw new Error("production accessibility evidence mismatch: current full-capital authority is required");
  }
  let { artifactFreshUntil } = candidateValidation;
  let fixture = validationOnlyProductionFixture
    ? {
        ...sourceFixture,
        manifest: { ...sourceFixture.manifest, channel: "dev" },
      }
    : sourceFixture;
  let overrideBinding = null;
  if (candidateFixtureOverrideArg != null) {
    ({ fixture, overrideBinding, artifactFreshUntil } = await applyCandidateFixtureOverrideInput({
      buildSpec,
      buildSpecBytes,
      accessibilityReplaySourceFixture,
      sourceFixture,
      sourceFixtureBytes,
      candidateFixtureOverrideArg,
      routeCoverageAuthorityArg,
      stationLineInputArg,
      routeEdgeInputArg,
      repositoryRoot,
      validationNow,
      artifactFreshUntil,
    }));
  }
  return resolveCandidateBuildFreshnessAndProvenance({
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
  });
}

export async function projectCandidateFixtureForAccessibilityAuthority({
  buildSpec,
  sourceFixture,
  repositoryRoot = root,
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

function candidateReplayNow(buildSpec) {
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

export function candidateOverrideAccessibilityFreshUntil({
  authority,
  stationLineInputBytes,
  routeEdgeInputBytes,
  validationNow,
  isNationwide = false,
}) {
  if (!Buffer.isBuffer(stationLineInputBytes)) {
    throw new TypeError("station-line input must be bytes");
  }
  if (!(validationNow instanceof Date) || Number.isNaN(validationNow.getTime())) {
    throw new TypeError("station-line input validation time is invalid");
  }
  if (routeEdgeInputBytes !== undefined && !Buffer.isBuffer(routeEdgeInputBytes)) {
    throw new TypeError("route-edge input must be bytes");
  }
  if (routeEdgeInputBytes !== undefined
    && sha256(routeEdgeInputBytes) !== authority?.buildInput?.routeEdgeInputSha256) {
    throw new Error("route-edge input identity mismatch");
  }
  let stationLineInput;
  try {
    stationLineInput = JSON.parse(new TextDecoder("utf-8", { fatal: true })
      .decode(stationLineInputBytes));
  } catch {
    throw new Error("station-line input must be UTF-8 JSON");
  }
  const evidenceRows = stationLineInput?.evidenceRows;
  if (sha256(stationLineInputBytes) !== authority?.buildInput?.stationLineInputSha256
    || canonicalJson(stationLineInput?.candidate) !== canonicalJson(authority?.candidate)
    || !Array.isArray(evidenceRows) || evidenceRows.length === 0) {
    throw new Error("station-line input identity mismatch");
  }
  const freshness = evidenceRows.map((row, index) => {
    requiredString(row?.sourceId, `station-line input evidenceRows[${index}].sourceId`);
    requiredString(
      row?.sourceSnapshotId,
      `station-line input evidenceRows[${index}].sourceSnapshotId`,
    );
    const capturedAt = requiredUtcDateString(
      row?.capturedAt,
      `station-line input evidenceRows[${index}].capturedAt`,
    );
    const freshUntil = requiredUtcDateString(
      row?.freshUntil,
      `station-line input evidenceRows[${index}].freshUntil`,
    );
    if (Date.parse(freshUntil) <= Date.parse(capturedAt)) {
      throw new Error("station-line input evidence freshness mismatch");
    }
    return { capturedAt, freshUntil };
  });
  const observedAt = new Date(Math.max(...freshness
    .map(({ capturedAt }) => Date.parse(capturedAt)))).toISOString();
  if (authority.buildInput.observedAt !== observedAt) {
    throw new Error("station-line input identity mismatch");
  }
  const materialization = materializeStationLineAccessibility({
    ...stationLineInput,
    observedAt,
  });
  // #866 D1: 닫힘 요구는 authority가 환승 간선 양끝 TRANSFER cell에만 건다(authority replay가 다시 확인한다).
  // 여기서는 materialization이 authority에 결속된 것과 같은지만 본다.
  if (materialization.materializationDigest !== authority.buildInput.materializationDigest) {
    throw new Error("station-line input identity mismatch");
  }
  const earliestFreshUntil = Math.min(...freshness
    .map(({ freshUntil }) => Date.parse(freshUntil)));
  const nationwide = isNationwide
    || authority?.candidate?.candidateId?.startsWith("nationwide-candidate")
    || authority?.candidate?.candidateId?.includes("five-region");
  if (!nationwide && earliestFreshUntil <= Math.max(validationNow.getTime(), Date.parse(observedAt))) {
    throw new Error("station-line input accessibility evidence is stale");
  }
  if (nationwide && earliestFreshUntil <= Date.parse(observedAt)) {
    throw new Error("station-line input accessibility evidence is stale");
  }
  return new Date(earliestFreshUntil).toISOString();
}

async function materializeTestOnlyItxAdmission(_fixture, admission, _admissionBytes) {
  validateTestOnlyItxAdmission(admission);
  if (Object.hasOwn(admission, "canonicalPackIdentity")) {
    throw new Error("test-only ITX legacy canonical pack identity is forbidden");
  }
  validateTestOnlyItxTimetableIdentity(admission);
  throw new Error("test-only ITX admission cannot create v19 route service evidence without an independently verified #2135 canonical tuple");
}

function validateTestOnlyItxAdmission(admission) {
  if (
    admission?.fixtureClass !== "TEST_ONLY"
    || admission?.artifactKind !== "deterministic-itx-cheongchun-admission-fixture"
  ) {
    throw new Error("--test-only-itx-admission requires the deterministic TEST_ONLY fixture");
  }
  if (
    admission.serviceClass !== "ITX_CHEONGCHUN"
    || admission.sourceIssue !== 2116
    || admission.admissionStatus !== "ADMITTED"
    || admission.admissionEligible !== true
    || admission.freshness?.status !== "FRESH"
  ) {
    throw new Error("test-only ITX admission must be FRESH and ADMITTED by #2116");
  }
  const freshUntil = requiredUtcDateString(
    admission.freshness.freshUntil,
    "testOnlyItxAdmission.freshness.freshUntil",
  );
  if (Date.parse(freshUntil) <= candidateBuildNow().getTime()) {
    throw new Error("test-only ITX admission freshness must be in the future");
  }
  return freshUntil;
}

function validateTestOnlyItxTimetableIdentity(admission) {
  if (admission.timetableArtifactIdentity?.sha256Source !== "FIXTURE_FILE_BYTES") {
    throw new Error("test-only ITX timetable identity must hash fixture file bytes");
  }
}

function rejectTestOnlyBuildInput(fixture) {
  if (fixture?.fixtureClass === "TEST_ONLY") {
    throw new Error("TEST_ONLY artifact cannot be used as datapack build input");
  }
}

function assertBuildSpecFixtureSha256(buildSpec, sourceFixtureBytes, sourceFixture = undefined) {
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

async function validateCandidateBuildSpec(
  buildSpec,
  fixture,
  admissions,
  admissionBytes,
  repositoryRoot = root,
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

export async function validateCandidateProductionScope(buildSpec, fixture, { repositoryRoot = root } = {}) {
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
