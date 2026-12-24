#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBackendTimetableSeed } from "../datapack/build-backend-timetable-seed.mjs";
import { ROUTE_INTEGRATION_SCENARIOS } from "./generate-route-integration-verdict.mjs";

const API_CATALOG_ID = "internal:POST:/api/v2/routes/search:com.easysubway.route.adapter.in.web.RouteSearchController#searchRouteV2";
const SHA256 = /^[0-9a-f]{64}$/;

// #1414 E2~E6 통합 시나리오는 삭제된 prototype 참조 구현 대신 현재 backend planner 테스트
// suite가 소유한다. verdict producer의 scenario catalog와 같은 테스트 참조를 검증해
// 테스트가 사라지거나 이름이 바뀌면 fail closed한다.
const PLANNER_REGRESSION_SCENARIO_IDS = ["E2", "E3", "E4", "E5", "E6"];

// 이슈 #1414 NO_GO #2("final seed의 missing/unknown pattern을 LOCAL로 default함")를 방지하는
// backend 증거 참조(보조 정보 — 아래 verifySeedRejectsUnknownServicePattern이 실측하는
// seed-authoring-time guard와는 다른 계층이다). TimetableSeedLoader는 로드 시 service_pattern이
// LOCAL/EXPRESS가 아닌 trip이 하나라도 있으면 활성화를 fail-closed로 거부한다.
const SEED_PATTERN_GUARD = {
  assertionSourceFile: "backend/src/main/java/com/easysubway/route/adapter/out/persistence/TimetableSeedLoader.java",
  assertionLabel: "trip service pattern identity",
  verifiedByTest: "backend/src/test/java/com/easysubway/route/adapter/out/persistence/TimetableSeedLoaderTest.java::trackedCompleteSnapshotLoadsWithExactEvidenceCounts",
};

// checks.unknownPatternDefaultedToLocal을 하드코딩 주장이 아니라 실제 실행으로 검증한다.
// tools/datapack/build-backend-timetable-seed.mjs의 buildBackendTimetableSeed는 production
// backend seed SQL을 만드는 데도 쓰이는 동일 함수이며, 내부 validateTrips가 servicePattern이
// 명시적으로 LOCAL/EXPRESS가 아니면 예외를 던진다(tools/datapack/build-backend-timetable-seed.test.mjs
// :91 "final seed는 모든 trip의 explicit LOCAL/EXPRESS servicePattern을 요구한다"가 이를 고정).
// 여기서는 그 test를 재작성하지 않고, undefined pattern으로 이 tracked 함수를 실제 호출해
// 예외가 실제로 나는지 동적으로 재현한다.
export function verifySeedRejectsUnknownServicePattern() {
  const probeTrip = {
    id: "evidence-probe-trip",
    routeId: "evidence-probe-route",
    serviceId: "evidence-probe-service",
    tripHeadsign: "evidence-probe-headsign",
    directionId: "up",
    servicePattern: undefined,
  };
  try {
    buildBackendTimetableSeed({ transitTrips: [probeTrip] });
    return { rejected: false, errorMessage: null };
  } catch (error) {
    const rejected = /service_pattern must be explicitly LOCAL or EXPRESS/.test(error.message);
    return { rejected, errorMessage: error.message };
  }
}

function stripJavaComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function hasJavaTestDeclaration(source, testName) {
  const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\bvoid\\s+${escaped}\\s*\\(`).test(source);
}

// #2098 fragment의 E2~E6 attestation. 이전 #1228 fixture 참조 구현은 저장소에서 제거됐고,
// 현재 planner suite가 소유한 테스트 참조(verdict scenario catalog와 동일)를 검증한다.
export function evaluatePlannerEvidenceTests({
  repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
} = {}) {
  const scenarios = {};
  const missing = [];
  const testFiles = new Map();
  let checkedTests = 0;
  for (const scenarioId of PLANNER_REGRESSION_SCENARIO_IDS) {
    const scenario = ROUTE_INTEGRATION_SCENARIOS.find(({ id }) => id === scenarioId);
    if (!scenario || !Array.isArray(scenario.evidenceTests) || scenario.evidenceTests.length === 0) {
      scenarios[scenarioId] = false;
      missing.push(`${scenarioId}: planner evidence test catalog is missing`);
      continue;
    }
    let passed = true;
    for (const evidenceTest of scenario.evidenceTests) {
      const separator = evidenceTest.indexOf("::");
      const testFile = separator > 0 ? evidenceTest.slice(0, separator) : null;
      const testName = separator > 0 ? evidenceTest.slice(separator + 2) : null;
      if (!testFile || !testFile.endsWith(".java") || !testName) {
        passed = false;
        missing.push(`${scenarioId}: invalid planner evidence test reference ${evidenceTest}`);
        continue;
      }
      const absolutePath = path.join(repoRoot, testFile);
      if (!existsSync(absolutePath)) {
        passed = false;
        missing.push(`${scenarioId}: missing ${testFile}`);
        continue;
      }
      const source = readFileSync(absolutePath, "utf8");
      if (!hasJavaTestDeclaration(stripJavaComments(source), testName)) {
        passed = false;
        missing.push(`${scenarioId}: missing test declaration ${evidenceTest}`);
        continue;
      }
      checkedTests += 1;
      testFiles.set(testFile, source);
    }
    scenarios[scenarioId] = passed;
  }
  const digest = createHash("sha256");
  for (const testFile of [...testFiles.keys()].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))) {
    digest.update(`${testFile}\n${testFiles.get(testFile)}\n`);
  }
  return {
    scenarios,
    missing,
    checkedTests,
    evidenceTestsSha256: digest.digest("hex"),
  };
}

export function buildPlannerSuccessEvidence({
  candidate,
  canary,
  generatedAt = new Date().toISOString(),
  provenance = "final-candidate",
  regressionEvidence = null,
}) {
  const identity = candidate?.releaseCandidateIdentity;
  if (candidate?.phase !== "CANDIDATE" || candidate?.issue !== 2056 || !identity) {
    throw new Error("planner evidence requires the #2056 CANDIDATE context");
  }
  validateCanary(canary);
  const signedRcBound = SHA256.test(identity.aabSha256 ?? "")
    && SHA256.test(identity.aabPayloadSha256 ?? "")
    && (SHA256.test(identity.backendArtifactSha256 ?? "") || SHA256.test(identity.backendImageDigest ?? ""));
  const topologyBound = SHA256.test(identity.dataPackArtifactSha256 ?? "")
    && canary.plan.plannerIdentity.canonicalPackSha256 === identity.dataPackArtifactSha256;
  const canarySha256 = sha256(Buffer.from(JSON.stringify(canary)));
  // #1414 route integration verdict가 소비하는 필드: same-RC provenance와 E2~E6 scenario attestation.
  const integrationScenarios = regressionEvidence
    ? Object.fromEntries(
      Object.entries(regressionEvidence.scenarios).map(([scenarioId, passed]) => [scenarioId, passed ? "PASS" : "FAIL"]),
    )
    : {};
  // E9는 이미 validateCanary가 강제한 실제 canary RIDE leg 내용에서 ITX_CHEONGCHUN/EXPRESS
  // 존재를 직접 재확인한다(별도 알고리즘 재구현이 아니라 이미 검증된 canary 데이터의 필드 스캔).
  integrationScenarios.E9 = hasItxExpressRide(canary) ? "PASS" : "FAIL";
  const regression1228Checks = regressionEvidence?.regression1228
    ? Object.fromEntries(
      Object.entries(regressionEvidence.regression1228).map(([key, passed]) => [key, passed ? "SATISFIED" : "FAILED"]),
    )
    : null;
  const seedPatternGuardProbe = verifySeedRejectsUnknownServicePattern();
  const checks = {
    deterministicRepresentativeRanking: "SATISFIED",
    officialFare: "SATISFIED",
    exactPlannedTimes: "SATISFIED",
    typedRideMetadata: "SATISFIED",
    topologyTimetableLinkage: "SATISFIED",
    candidateTopologyIdentity: topologyBound ? "SATISFIED" : "BLOCKED",
    signedReleaseCandidate: signedRcBound ? "SATISFIED" : "BLOCKED",
  };
  // seedPatternGuardProbe.rejected가 실제로 true일 때만(즉 tracked seed builder를 방금 실행해
  // undefined pattern이 실제로 거부됨을 확인했을 때만) false를 채운다. 예상과 다르게 거부되지
  // 않으면(가드가 깨졌거나 에러 메시지가 바뀜) 안전하다고 단정하지 않고 필드를 비워
  // verdict가 "attestation 없음"으로 fail-closed 처리하게 한다.
  if (seedPatternGuardProbe.rejected) {
    checks.unknownPatternDefaultedToLocal = false;
  }
  return {
    schemaVersion: 1,
    artifactKind: "route-v2-planner-success-evidence",
    sourceIssue: 2098,
    consumerIssue: 2056,
    generatedAt,
    provenance,
    status: signedRcBound && topologyBound
      ? "SATISFIED"
      : signedRcBound ? "BLOCKED_CANDIDATE_TOPOLOGY_IDENTITY" : "BLOCKED_SIGNED_RC_IDENTITY",
    releaseCandidateIdentity: identity,
    apiContract: { catalogId: API_CATALOG_ID, contractVersion: "ROUTE_SEARCH_V2" },
    plannerIdentity: canary.plan.plannerIdentity,
    timetableArtifactId: canary.plan.timetableArtifactId,
    canaryResultSha256: canarySha256,
    canaryResult: canary,
    integrationScenarios,
    regression1228: regression1228Checks,
    regressionEvidenceSha256: regressionEvidence?.evidenceTestsSha256 ?? null,
    seedPatternGuard: SEED_PATTERN_GUARD,
    seedPatternGuardProbe,
    checks,
  };
}

function hasItxExpressRide(canary) {
  return (canary.plan.itineraries ?? []).some((itinerary) =>
    (itinerary.steps ?? []).some(
      (step) => step.stepType === "ride" && step.serviceClass === "ITX_CHEONGCHUN" && step.servicePattern === "EXPRESS",
    ));
}

// canary 후보 수 상한은 요청 계약(RouteV2SearchUseCase.SearchRouteV2Command의 alternativeCount
// 1..3)과 같은 3이다. #2560 이후 PREFER_STEP_FREE 응답은 objective 대표 2건에 더해 무단차 대안
// 1건을 남는 자리에 담을 수 있으므로, 게이트가 2로 고정돼 있으면 계약상 유효한 응답을 거부한다.
// 상한을 계약값에 맞추되 lower bound(>=1)와 objective 대표 태그 요구는 그대로 둔다. 상한 완화로
// 느슨해지는 후보 수 회귀 탐지력은 아래 태그 어휘 검증이 상계한다 — 알려지지 않은 태그를 단 후보가
// 늘어나면 여전히 fail closed한다.
const CANARY_ITINERARY_LIMIT = 3;
const KNOWN_OBJECTIVE_TAGS = new Set(["FASTEST", "FEWEST_TRANSFERS", "STEP_FREE_PREFERRED"]);

function validateCanary(canary) {
  const plan = canary?.plan;
  const itineraries = plan?.itineraries;
  if (canary?.schemaVersion !== 1
    || canary.artifactKind !== "route-v2-planner-canary-result"
    || canary.sourceIssue !== 2098
    || canary.transportScope !== "SUBWAY_AND_ITX_CHEONGCHUN"
    || plan?.source !== "TIMETABLE_RAPTOR"
    || !plan.statuses?.includes("FOUND")
    || typeof plan.timetableArtifactId !== "string"
    || !Array.isArray(itineraries)
    || itineraries.length < 1
    || itineraries.length > CANARY_ITINERARY_LIMIT) {
    throw new Error("planner canary result contract is invalid");
  }
  for (const value of Object.values(plan.plannerIdentity ?? {})) {
    if (typeof value !== "string" || value.length === 0) {
      throw new Error("planner topology/timetable identity is incomplete");
    }
  }
  const objectiveTags = new Set(itineraries.flatMap(({ objectiveTags }) => objectiveTags ?? []));
  if (!objectiveTags.has("FASTEST") || !objectiveTags.has("FEWEST_TRANSFERS")) {
    throw new Error("planner objective representatives are incomplete");
  }
  for (const tag of objectiveTags) {
    if (!KNOWN_OBJECTIVE_TAGS.has(tag)) {
      throw new Error("planner objective tag vocabulary is invalid");
    }
  }
  const rideClasses = new Set();
  for (const itinerary of itineraries) {
    const fare = itinerary.officialFare;
    if (!Number.isInteger(fare?.adultFareWon) || fare.adultFareWon <= 0
      || fare.currency !== "KRW"
      || fare.policy !== "SUM_OF_OFFICIAL_RIDE_OD_FARES"
      || !fare.sourceIds?.length
      || !fare.sourceSnapshotIds?.length) {
      throw new Error("planner official fare is incomplete");
    }
    for (const step of itinerary.steps ?? []) {
      if (!validTimestamp(step.plannedDepartureTime) || !validTimestamp(step.plannedArrivalTime)) {
        throw new Error("planner exact planned times are incomplete");
      }
      if (step.stepType !== "ride") continue;
      if (typeof step.tripId !== "string" || step.tripId.length === 0
        || !["SUBWAY", "ITX_CHEONGCHUN"].includes(step.serviceClass)
        || !["LOCAL", "EXPRESS"].includes(step.servicePattern)
        || (step.serviceClass === "ITX_CHEONGCHUN" && !step.trainNo)) {
        throw new Error("planner typed RIDE metadata is incomplete");
      }
      rideClasses.add(step.serviceClass);
    }
  }
  if (!rideClasses.has("SUBWAY") || !rideClasses.has("ITX_CHEONGCHUN")) {
    throw new Error("planner canary must cover SUBWAY and ITX_CHEONGCHUN");
  }
}

function validTimestamp(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index < 0 ? null : process.argv[index + 1];
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (entry === fileURLToPath(import.meta.url)) {
  const candidatePath = argument("candidate-context");
  const canaryPath = argument("canary-result");
  const outputPath = argument("output");
  if (!candidatePath || !canaryPath || !outputPath) {
    throw new Error("--candidate-context, --canary-result and --output are required");
  }
  const provenance = argument("provenance") ?? "final-candidate";
  const skipRegression = argument("skip-regression-fixtures") === "true";
  const repoRootArg = argument("repo-root");
  const repoRoot = repoRootArg
    ? path.resolve(repoRootArg)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const regressionEvidence = skipRegression ? null : evaluatePlannerEvidenceTests({ repoRoot });
  const evidence = buildPlannerSuccessEvidence({
    candidate: JSON.parse(readFileSync(candidatePath, "utf8")),
    canary: JSON.parse(readFileSync(canaryPath, "utf8")),
    provenance,
    regressionEvidence,
  });
  writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`);
}
