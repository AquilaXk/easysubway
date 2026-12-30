#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import {
  canonicalJson,
  contentAddressedPackUrl,
  validatePackUrl,
  validatePackUrlMatchesStagedPath,
} from "./lib/manifest-validation.mjs";
import { officialOdFareAdmissionsBySource } from "./lib/official-od-fare-evidence.mjs";
import {
  validateCurrentReleaseCandidateAccessibilityAuthorityReplay,
} from "./build-current-release-candidate-accessibility-input.mjs";
import { materializeStationLineAccessibility } from "./materialize-station-line-accessibility.mjs";
import { bindStationContacts, loadStationContactInputs } from "./build-station-contacts.mjs";
import {
  deriveTransferGuideSteps,
  loadTransferGuideInputs,
  transferGuideReport,
  transferGuideSourceRow,
} from "./build-transfer-guide-steps.mjs";
import { expandExternalStopTimes } from "./lib/external-stop-times.mjs";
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
  requiredUtcDateString,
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
  productionStationExitFreshUntil,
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
import { resolveBuildInputPath } from "./lib/datapack-pinned-inputs.mjs";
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
  candidateNetworkEdgeEvidence,
  validateCapitalTopologyReverification,
} from "./lib/datapack-network-edge-admission.mjs";
import {
  alignCandidateScheduleProvenance,
  applyCandidateReleaseIdentity,
  assertBuildSpecFixtureSha256,
  candidateReplayNow,
  projectCandidateFixtureForAccessibilityAuthority,
  resolveCandidateBuildFreshnessAndProvenance,
  validateCandidateBuildSpec,
  validateCandidateFixtureOverride,
  validateCandidateProductionScope,
} from "./lib/datapack-candidate-spec.mjs";

export {
  admittedCapitalLineEvidence,
  admittedIncheonTopologyEvidence,
  admittedItxNetworkEdgeEvidence,
  admittedKricEscalatorAccessibilityEvidence,
  admittedRegisteredIncheonAccessibilityEvidence,
  admittedTrackedIncheonAccessibilityEvidence,
  alignCandidateScheduleProvenance,
  applyCandidateNetworkEdgeProjection,
  applyCandidateReleaseIdentity,
  buildSqlitePack,
  candidateArtifactFreshness,
  candidateNetworkEdgeEvidence,
  isAsymmetricTransferLink,
  materializeIncheonNetworkEdges,
  normalizeUnverifiedNetworkEdgeStates,
  outOfStationTransferNetworkEdges,
  packFieldProvenance,
  productionAccessibilityFreshUntil,
  productionStationExitFreshUntil,
  productionTimetableFreshness,
  projectCandidateFixtureForAccessibilityAuthority,
  projectCapitalTopologyIntoCanonicalFixture,
  projectIncheonNetworkEdges,
  projectedItxDirectionalPairs,
  timetableFreshnessSkipReason,
  transferValidatedItxStationCatalogEvidence,
  validateCandidateFixtureOverride,
  validateCandidateProductionScope,
  validateCapitalTopologyReverification,
  validateItxCurrentTopologyAdmission,
  validateProductionIncheonNetworkEdgeFixture,
  validateRegisteredIncheonAccessibilityFixture,
  validateSourceSeparatedCurrentTopology,
  validateTrackedItxTopologyEvidence,
};

const root = path.resolve(import.meta.dirname, "../..");
const canonicalSqliteHeaderVersion = 3_053_000;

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
    // 운영 팩 URL은 compressed sha256 접두를 포함한 불변 경로로 발행해 같은 URL의 엣지 immutable 캐시 오염을 원천 차단한다.
    const resolvedPackUrl = artifactKind === "production" && /^https:\/\//u.test(packUrl)
      ? contentAddressedPackUrl(packUrl, pack, compressedSha256)
      : packUrl;
    const outputPackPath = outputPathForPack(outputDir, resolvedPackUrl, {
      ...pack,
      url: resolvedPackUrl,
      sha256: compressedSha256,
    });
    const outputSqlitePath = outputPackPath.replace(/\.gz$/, "");
    stagedPackFiles.push({ outputPackPath, outputSqlitePath, sqliteBytes, compressedBytes });
    const representativeRouteRegressions = canonicalRepresentativeRouteRegressions(
      pack.representativeRouteRegressions,
    );

    const manifestPack = {
      id: pack.id,
      version: pack.version,
      artifactKind,
      url: resolvedPackUrl,
      sha256: compressedSha256,
      sqliteSha256,
      sizeBytes,
      signature: packSignature({
        id: pack.id,
        version: pack.version,
        manifestVersion: fixture.manifest.manifestVersion ?? 1,
        artifactKind,
        url: resolvedPackUrl,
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
        url: resolvedPackUrl,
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
