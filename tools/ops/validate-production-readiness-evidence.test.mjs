import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  governedExecutionPaths,
  validateGovernanceInventory,
} from "../release/validate-system-release-manifest.mjs";
import { assertTemporaryReleaseDecisionsCurrent } from "./validate-production-readiness-evidence.mjs";

test("production readiness validator module은 argv 없는 ESM import를 허용한다", () => {
  const moduleUrl = new URL("./validate-production-readiness-evidence.mjs", import.meta.url).href;
  assert.doesNotThrow(() => execFileSync(
    process.execPath,
    ["--input-type=module", "-e", `import(${JSON.stringify(moduleUrl)})`],
    { stdio: "pipe" },
  ));
});

function evidenceWithUntilDate(untilDate) {
  const commonDecision = {
    owner: "AquilaXk",
    untilDate,
    risk: "temporary risk",
    mitigation: "temporary mitigation",
    followUpIssue: 1020,
  };
  return {
    backendControlPlane: {
      latestQaEvidenceStatus: {
        status: "SATISFIED",
        temporaryReleaseDecisions: {
          adminAuthTransition: { ...commonDecision },
          operatorTenantScope: { ...commonDecision },
          singleInstanceAbuseControl: {
            backendReplicaCountOneEvidence: "PASS",
            scaleOutProhibitedRunbook: "no scale out",
            owner: "AquilaXk",
            untilDate,
            postLaunchAbuseMonitoringThreshold: "monitor",
            distributedLimiterFollowUpIssue: 1022,
          },
        },
      },
      adminAuthTransition: {
        oidcMfaSsoDeferredExceptionRequired: true,
        temporaryExceptionRequiredFields: ["owner", "untilDate", "risk", "mitigation", "followUpIssue"],
      },
      operatorTenantScope: {
        releaseExceptionRequired: true,
        requiredDecisionFields: ["owner", "untilDate", "risk", "mitigation", "followUpIssue"],
      },
      abuseControlReleaseException: {
        distributedStorePreferred: true,
        singleInstanceExceptionRequiredFields: [
          "backendReplicaCountOneEvidence",
          "scaleOutProhibitedRunbook",
          "owner",
          "untilDate",
          "postLaunchAbuseMonitoringThreshold",
          "distributedLimiterFollowUpIssue",
        ],
      },
    },
  };
}

test("production readiness validator는 유효기간 안의 임시 예외를 허용한다", () => {
  assert.doesNotThrow(() => assertTemporaryReleaseDecisionsCurrent(
    evidenceWithUntilDate("2026-10-13"),
    new Date("2026-10-13T23:59:59.999+09:00"),
  ));
});

test("production readiness validator는 만료된 임시 예외의 SATISFIED 상태를 거부한다", () => {
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(
      evidenceWithUntilDate("2026-10-13"),
      new Date("2026-10-14T00:00:00.000+09:00"),
    ),
    /temporary release decision expired:/,
  );
});

test("production readiness validator는 존재하지 않는 달력 날짜를 거부한다", () => {
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(
      evidenceWithUntilDate("2026-02-31"),
      new Date("2026-02-01T00:00:00.000+09:00"),
    ),
    /\.untilDate must be valid/,
  );
});

test("production readiness validator는 필수 임시 예외 decision 누락을 거부한다", () => {
  const evidence = evidenceWithUntilDate("2026-10-13");
  delete evidence.backendControlPlane.latestQaEvidenceStatus.temporaryReleaseDecisions.adminAuthTransition;
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(evidence, new Date("2026-07-13T00:00:00.000+09:00")),
    /required temporary release decision missing: adminAuthTransition/,
  );
});

test("추적 중인 operations-release-evidence.json은 현재 시점 임시 예외 유효성과 post-launch sha256 결속을 만족한다", () => {
  const evidenceUrl = new URL("../../release/product-gates/operations-release-evidence.json", import.meta.url);
  const postLaunchUrl = new URL("../../release/product-gates/post-launch-operations-review-gate.json", import.meta.url);
  const rawEvidence = readFileSync(evidenceUrl);
  const evidence = JSON.parse(rawEvidence.toString("utf8"));
  assert.doesNotThrow(() => assertTemporaryReleaseDecisionsCurrent(
    evidence,
    new Date("2026-10-14T00:00:00.000+09:00"),
  ));

  const actualSha256 = createHash("sha256").update(rawEvidence).digest("hex");
  const postLaunchGate = JSON.parse(readFileSync(postLaunchUrl, "utf8"));
  const refreshBindings = postLaunchGate.preLaunchReadiness?.finalRcBinding?.refreshBindings ?? [];
  const operationsBinding = refreshBindings
    .find((entry) => entry.refreshOn === "operations-contract-change")
    ?.files?.find((file) => file.path === "release/product-gates/operations-release-evidence.json");
  assert.equal(operationsBinding?.sha256, actualSha256);

  const expectedRefreshOn = postLaunchGate.preLaunchReadiness?.finalRcBinding?.evidenceValidity?.refreshOn ?? [];
  assert.deepEqual(refreshBindings.map((entry) => entry.refreshOn), expectedRefreshOn);
  for (const binding of refreshBindings) {
    assert.ok(Array.isArray(binding.files) && binding.files.length > 0, `${binding.refreshOn}: files must be non-empty`);
    for (const file of binding.files) {
      const fileBytes = readFileSync(new URL(`../../${file.path}`, import.meta.url));
      const fileSha256 = createHash("sha256").update(fileBytes).digest("hex");
      assert.equal(file.sha256, fileSha256, `${binding.refreshOn}: ${file.path}`);
    }
  }
});

test("활성 release gate가 가리키는 레포 내 파일 경로는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const gateIndex = JSON.parse(readFileSync(path.join(repoRoot, "contracts/release/gate-index.json"), "utf8"));
  const workspace = JSON.parse(readFileSync(path.join(repoRoot, "contracts/workspaces/hub.json"), "utf8"));
  const workspaceDirectory = path.join(repoRoot, "contracts", "workspaces");
  const directoryByOwner = Object.fromEntries(
    Object.entries(workspace.gateDirectories).map(([owner, relativePath]) => (
      [owner, path.resolve(workspaceDirectory, relativePath)]
    )),
  );
  const repositoryFilePattern = /(?<![A-Za-z0-9_./-])((?:\.github|tools|backend|apps|contracts|release|infra|scripts)\/[A-Za-z0-9_./-]+\.(?:json|mjs|cjs|js|sh|bash|yml|yaml|dart|kt|java|sql|gz|txt|md))(?![A-Za-z0-9_])/g;
  const missing = [];
  for (const gate of gateIndex.gates) {
    const directory = directoryByOwner[gate.ownerComponent] ?? directoryByOwner[gate.scope];
    assert.ok(directory, `${gate.file}: owner component gate directory missing`);
    const gatePath = path.join(directory, gate.file);
    assert.ok(existsSync(gatePath), `${gate.file}: gate file missing`);
    const gateText = readFileSync(gatePath, "utf8");
    for (const match of gateText.matchAll(repositoryFilePattern)) {
      const candidate = match[1];
      if (candidate.includes("<") || candidate.includes("{") || candidate.includes("*")) continue;
      if (!existsSync(path.join(repoRoot, candidate))) {
        missing.push(`${gate.file}: ${candidate}`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)].sort(), []);
});

const contractReferenceExclusions = [
  {
    file: "contracts/documentation/plan-doc-execution-audit-scope.json",
    pointerPattern: /^\/historical\/\d+\/allowedChangedFiles\/\d+$/,
    reason: "과거 PR 변경 파일 기록은 현재 체크아웃에 존재하는 경로가 아니다",
  },
  {
    file: "contracts/release/platform-deployment-runtime-input-inventory.json",
    pointerPattern: /^\/entries\/\d+\/evidenceTokens\/\d+$/,
    reason: "소스 토큰 문자열은 리터럴 증거로 보존하는 값이며 독립 파일 포인터가 아니다",
  },
  {
    file: "contracts/api/legacy-android-public-operation-inventory.json",
    pointerPattern: /^\/entries\/\d+\/mobileMessageSource$/,
    reason: "evidence.mobileBaseSha 시점의 이동 전 모바일 소스 스냅샷 기록이다",
  },
  {
    file: "contracts/mobile/crashlytics-secret-injection.json",
    pointerPattern: /^\/(?:android|ios)\/localPath$/,
    reason: "커밋 금지 시크릿 파일의 CI 주입 대상 경로라 저장소에 존재하지 않는다",
  },
  {
    file: "contracts/release/server-route-bundle-object-acquisition-contract.json",
    pointerPattern: /^\/producer\/schemas\/\d+\/path$/,
    reason: "producer gitSha에 고정된 스키마 identity이며 계약 테스트가 현재 경로 부재를 고정한다",
  },
  {
    file: "contracts/release/server-route-bundle-object-acquisition-contract.schema.json",
    pointerPattern: /^\/properties\/producer\/properties\/schemas\/const\/\d+\/path$/,
    reason: "producer gitSha에 고정된 스키마 identity 상수이며 계약 테스트가 현재 경로 부재를 고정한다",
  },
  {
    file: "contracts/release/platform-k3s-activation-contract.json",
    pointerPattern: /^\/foundation\/candidateRenderer$/,
    reason: "퇴역한 OCI K3s 렌더러 참조이며 동결 번들 v1.3.0 resource identity와 얽혀 결정이 필요하다",
  },
  {
    file: "contracts/documentation/clean-checkout-reproducibility-audit-scope.json",
    pointerPattern: /^\/slots\/0\/evidenceSource\/workflowPath$/,
    reason: "은퇴한 owner-receipt workflow 참조이며 대체 workflow와 스키마 변경 결정이 필요하다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.1.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.1.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 digest 고정 바이트로 보존한다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.2.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.2.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 digest 고정 바이트로 보존한다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.3.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.3.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 배포 번들 digest 고정 바이트로 보존한다",
  },
];

const repositoryFilePatternSource = String.raw`(?<![A-Za-z0-9_./-])((?:\.github|tools|backend|apps|contracts|release|infra|scripts)\/[A-Za-z0-9_./-]+\.(?:json|mjs|cjs|js|sh|bash|yml|yaml|dart|kt|java|sql|gz|txt|md|plist))(?![A-Za-z0-9_])`;
const repositoryFilePattern = new RegExp(repositoryFilePatternSource, "g");
const repositoryFilePatternDetector = new RegExp(repositoryFilePatternSource);
const excludedScanDirectories = new Set(["node_modules", ".dart_tool", "build", ".git", ".scratch"]);

const collectJsonStrings = (value, pointer, strings) => {
  if (typeof value === "string") {
    strings.push({ pointer, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => collectJsonStrings(item, `${pointer}/${index}`, strings));
  } else if (value != null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      collectJsonStrings(item, `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`, strings);
    }
  }
};

const collectReferenceStrings = (relativePath, raw) => {
  if (!relativePath.endsWith(".json")) return [{ pointer: "", value: raw }];
  try {
    const strings = [];
    collectJsonStrings(JSON.parse(raw), "", strings);
    return strings;
  } catch {
    return [{ pointer: "", value: raw }];
  }
};

const collectFiles = (repoRoot, relativeDirectory, { machineReadableOnly = false, skipDirectories = false } = {}) => (
  readdirSync(path.join(repoRoot, relativeDirectory), { withFileTypes: true })
    .flatMap((entry) => {
      const relativePath = path.posix.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) {
        if (skipDirectories && excludedScanDirectories.has(entry.name)) return [];
        return collectFiles(repoRoot, relativePath, { machineReadableOnly, skipDirectories });
      }
      return !machineReadableOnly || /\.(?:json|ya?ml)$/.test(relativePath) ? [relativePath] : [];
    })
);

const exclusionMatches = (exclusion, relativePath, pointer, candidate) => (
  (exclusion.file === undefined || exclusion.file === relativePath)
  && (exclusion.filePattern === undefined || exclusion.filePattern.test(relativePath))
  && (exclusion.pointerPattern === undefined || exclusion.pointerPattern.test(pointer))
  && (exclusion.referencePattern === undefined || exclusion.referencePattern.test(candidate))
);

const collectMissingReferences = ({ repoRoot, relativePaths, exclusions, matchedExclusions }) => {
  const missing = [];
  for (const relativePath of relativePaths) {
    const raw = readFileSync(path.join(repoRoot, relativePath), "utf8");
    if (!repositoryFilePatternDetector.test(raw)) continue;
    for (const { pointer, value } of collectReferenceStrings(relativePath, raw)) {
      for (const match of value.matchAll(repositoryFilePattern)) {
        const candidate = match[1];
        if (candidate.includes("<") || candidate.includes("{") || candidate.includes("*")) continue;
        const exclusionIndex = exclusions.findIndex((exclusion) => (
          exclusionMatches(exclusion, relativePath, pointer, candidate)
        ));
        if (exclusionIndex !== -1) {
          matchedExclusions.add(exclusionIndex);
          continue;
        }
        if (!existsSync(path.join(repoRoot, candidate))) {
          missing.push(`${relativePath}#${pointer}: ${candidate}`);
        }
      }
    }
  }
  return missing;
};

test("contracts 전체 계약이 가리키는 레포 내 파일 경로는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const matchedExclusions = new Set();
  const missing = collectMissingReferences({
    repoRoot,
    relativePaths: collectFiles(repoRoot, "contracts", { machineReadableOnly: true }).sort(),
    exclusions: contractReferenceExclusions,
    matchedExclusions,
  });
  assert.deepEqual([...new Set(missing)].sort(), []);
  assert.deepEqual(
    contractReferenceExclusions.filter((_, index) => !matchedExclusions.has(index)).map(({ file, reason }) => `${file}: ${reason}`),
    [],
  );
});

const repositoryReferenceExclusions = [
  {
    file: ".github/workflows/backend-ci.yml",
    referencePattern: /^backend\/build\/jacoco\/jacocoTestReport-evidence\.json$/,
    reason: "Gradle JaCoCo 분석 단계가 backend/build에 생성하는 CI 산출물 경로이며 저장소에 커밋하지 않는다",
  },
  {
    file: ".github/workflows/backend-release-artifacts.yml",
    referencePattern: /^backend\/build\/journey-contract-(?:preflight-[ab]|release)\/journey-v3-contract-bundle-v2\.json$/,
    reason: "backend-release-artifacts 잡이 빌드 중 생성하는 임시 계약 번들 경로이며 저장소에 커밋하지 않는다",
  },
  {
    file: ".github/workflows/release-artifacts.yml",
    referencePattern: /^apps\/mobile\/android\/app\/google-services\.json$/,
    reason: "Crashlytics 설정 시크릿을 CI에서 base64로 주입하는 gitignored 대상 경로다",
  },
  {
    file: ".github/workflows/release-artifacts.yml",
    referencePattern: /^release\/(?:signed-release-artifact-gate|android-16kb-page-size-gate|android-rc-store-evidence|play-production-access-gate|play-store-submission-content|play-generated-apk-device-matrix-gate)\.json$/,
    reason: "release-artifacts 워크플로의 working-directory apps/mobile 기준 상대 경로이며 실제 파일은 apps/mobile/release에 있다",
  },
  {
    file: "tools/ci/mobile-changed-path-policy.json",
    pointerPattern: /^\/pathRules\/\d+\/exactPaths\/\d+$/,
    reason: "별도 모바일 레포 기준 변경 경로 분류 정책이며 정책 bytes SHA-256이 분류기와 테스트에 고정돼 있다",
  },
  {
    file: "tools/ci/mobile-coverage-baseline.json",
    pointerPattern: /^\/(?:paths\/\d+\/path|criticalBoundaries\/\d+\/lcovMissingSources\/\d+)$/,
    reason: "모바일 레포 provenance baseSha 기준 커버리지 기준선 스냅샷이며 리뷰된 line-oriented 직렬화와 바이트 해시를 보존한다",
  },
  {
    file: "tools/ci/mobile-cross-feature-boundary-inventory.json",
    pointerPattern: /^\/publicApis\/\d+\/path$/,
    reason: "모바일 레포 기준 cross-feature 공개 API 인벤토리이며 리뷰된 인벤토리 바이트를 경계 래칫 테스트가 고정한다",
  },
  {
    file: "tools/ci/mobile-host-test-policy.json",
    pointerPattern: /^\/deletionDispositions\/\d+\/path$/,
    reason: "이미 삭제된 모바일 호스트 테스트의 삭제 처분 기록이며 부재를 정책 패리티가 검증한다",
  },
  {
    file: "tools/datapack/nationwide-coverage-targets.json",
    pointerPattern: /^\/claimLedger\/\d+\/releaseScopeArtifact$/,
    referencePattern: /^release\/product-gates\/datapack-release-readiness-gate\.json$/,
    reason: "NO_GO 주장 원장이 가리키는 은퇴한 datapack release readiness gate 경로이며 superseded 아카이브로 이동했다. 대체 gate 재결속은 정책 결정이 필요하다",
  },
  {
    file: "tools/datapack/nationwide-coverage-targets.json",
    pointerPattern: /^\/roadmapGateCommands\/\d+\/command$/,
    referencePattern: /^tools\/routes\/check-route-commercialization-gate\.mjs$/,
    reason: "삭제된 상용화 게이트 스크립트를 호출하는 로드맵 명령 기록이며 대체 스크립트가 없어 결정이 필요하다",
  },
  {
    filePattern: /^tools\/datapack\/sources\/itx-cheongchun-source-timetable-[^/]+\.json$/,
    pointerPattern: /^\/canonicalPackIdentity\/path$/,
    reason: "수집 시점의 canonical pack identity(삭제된 capital.sqlite.gz와 sha256)를 보존하는 소스 스냅샷이다",
  },
  {
    file: "tools/datapack/test-fixtures/refresh-recorded-runs.json",
    pointerPattern: /^\/runs\/\d+\/(?:files\/\d+\/filename|inventory\/changed\/\d+\/after\/[^/]+\/snapshotPath)$/,
    reason: "기록된 갱신 PR 재생용 fixture의 과거 스냅샷 파일명이며 이후 정리된 파일을 기록으로 보존한다",
  },
  {
    filePattern: /^tools\/route-map\/route-map-defs\/(?:busan|daegu|daejeon|gwangju|seoul)-alignment-fixture\.json$/,
    pointerPattern: /^\/generatedFrom\/pack$/,
    reason: "삭제된 capital.sqlite.gz 기준으로 생성된 5권역 alignment fixture 기록이며 packSha256이 구 capital pack digest다. 현행 nationwide pack 재생성은 정책 결정이 필요하다",
  },
  {
    file: "tools/route-map/route-map-license-decision.json",
    pointerPattern: /^\/priorVersionSvgRetentionPolicy\/removedAt\/\d+$/,
    reason: "폐기된 구버전 geometry 파일의 제거 이력 기록이며 계약 테스트가 현재 부재를 고정한다",
  },
  {
    file: "tools/route-map/route-map-license-decision.json",
    pointerPattern: /^\/retiredStaleArtifacts\/items\/\d+\/path$/,
    reason: "퇴역 stale 자산의 폐기 기록이며 계약 테스트가 현재 부재를 고정한다",
  },
  {
    file: "apps/mobile/test/core/datapack/fixtures/production_manifest_envelope.json",
    pointerPattern: /^\/\$comment$/,
    reason: "생성기 설명 주석이며 서명 대상 manifest가 아니고 생성기 스크립트는 허브 이력에 없다",
  },
  {
    file: "release/migrations/repository-contraction-inventory.json",
    pointerPattern: /^\/entries\/\d+\/path$/,
    reason: "저장소 축소 이관 계획 인벤토리이며 계약 스키마와 테스트가 backend·mobile·도구의 제거·이관 대상 경로를 계획 상태로 고정한다",
  },
  {
    file: "release/product-gates/superseded/datapack-release-readiness-gate.json",
    pointerPattern: /^\/requiredArtifacts\/regionalRealtimeProviderDecisionReport$/,
    referencePattern: /^tools\/realtime\/regional-realtime-provider-decision-report\.json$/,
    reason: "superseded 아카이브 gate의 과거 산출물 경로이며 현재 생성 도구와 산출물이 제거됐다",
  },
  {
    file: "release/product-gates/superseded/datapack-release-readiness-gate.json",
    pointerPattern: /^\/requiredVerificationCommands\/\d+$/,
    referencePattern: /^(?:tools\/routes\/(?:build-regional-realtime-provider-decision-report|check-route-commercialization-gate)\.mjs|tools\/realtime\/regional-realtime-provider-decision(?:s|-report)?\.json)$/,
    reason: "superseded 아카이브 gate의 과거 검증 명령이며 삭제된 도구와 산출물을 참조한다",
  },
  {
    file: "backend/quality/spotbugs-suppression-policy.json",
    pointerPattern: /^\/findings\/\d+\/sourcePath$/,
    reason: "FIXED 처리된 SpotBugs finding의 sourcePath·sourceSha256 identity 기록이며 정책 bytes SHA-256이 게이트 테스트에 고정돼 있다",
  },
  {
    file: "backend/src/test/resources/journey-benchmark/engine-performance-baseline.json",
    pointerPattern: /^\/workloads\/[^/]+\/candidatePolicyReplay\/source$/,
    reason: "퇴역한 tools/platform/render-journey-kubernetes-candidate.mjs(38bd785b3 삭제)로 기록한 성능 기준선 identity이며 기준선 재측정·재결속은 정책 결정이 필요하다",
  },
];

test("contracts 밖 기계 판독 가능한 레포 파일 경로 참조는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const relativePaths = collectFiles(repoRoot, ".", { machineReadableOnly: true, skipDirectories: true })
    .filter((relativePath) => !relativePath.startsWith("contracts/"))
    .sort();
  const matchedExclusions = new Set();
  const missing = collectMissingReferences({
    repoRoot,
    relativePaths,
    exclusions: repositoryReferenceExclusions,
    matchedExclusions,
  });
  assert.deepEqual([...new Set(missing)].sort(), []);
  assert.deepEqual(
    repositoryReferenceExclusions
      .filter((_, index) => !matchedExclusions.has(index))
      .map(({ file, filePattern, reason }) => `${file ?? filePattern}: ${reason}`),
    [],
  );
});

const markdownExcludedScanDirectories = new Set(["node_modules", ".dart_tool", "build", ".git", ".scratch", "generated"]);
const markdownRepositoryPathPrefixes = [".github", "tools", "backend", "apps", "contracts", "release", "infra", "scripts"];
const markdownRepositoryPathPattern = /(?<![A-Za-z0-9_./-])((?:\.github|tools|backend|apps|contracts|release|infra|scripts)\/[A-Za-z0-9_./-]*[A-Za-z0-9_-])(?![A-Za-z0-9_./-])/g;
const markdownPlaceholderPattern = /[<{*]|\.\.\./;
const markdownExternalSchemePattern = /^[A-Za-z][A-Za-z0-9+.-]*:/;

const stripMarkdownFencedCodeBlocks = (raw) => raw.replace(
  /^ {0,3}(```|~~~)[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$/gm,
  "",
);

const collectMarkdownFiles = (repoRoot, relativeDirectory = ".") => (
  readdirSync(path.join(repoRoot, relativeDirectory), { withFileTypes: true })
    .flatMap((entry) => {
      const relativePath = path.posix.join(relativeDirectory, entry.name);
      if (entry.isDirectory()) {
        if (markdownExcludedScanDirectories.has(entry.name)) return [];
        return collectMarkdownFiles(repoRoot, relativePath);
      }
      return entry.name.endsWith(".md") ? [relativePath] : [];
    })
);

const extractMarkdownLinkDestinations = (text) => {
  const destinations = [];
  for (const match of text.matchAll(/\]\(/g)) {
    let depth = 1;
    let index = match.index + 2;
    for (; index < text.length && depth > 0; index += 1) {
      if (text[index] === "(") depth += 1;
      else if (text[index] === ")") depth -= 1;
    }
    if (depth !== 0) continue;
    let destination = text.slice(match.index + 2, index - 1).trim();
    if (destination.startsWith("<") && destination.endsWith(">")) {
      destination = destination.slice(1, -1).trim();
    }
    const whitespaceIndex = destination.search(/\s/u);
    if (whitespaceIndex !== -1) destination = destination.slice(0, whitespaceIndex);
    destinations.push(destination);
  }
  return destinations;
};

const scanMarkdownPathReferences = ({ repoRoot, relativePaths, exclusions = [], matchedExclusions = new Set() }) => {
  const missing = [];
  const counts = {
    markdownFiles: relativePaths.length,
    relativeLinks: 0,
    inlineCodePaths: 0,
    placeholderExcluded: 0,
    externalLinkExcluded: 0,
    anchorLinkExcluded: 0,
  };
  const recordMissing = (relativePath, kind, destination, resolvedPath) => {
    const exclusionIndex = exclusions.findIndex((exclusion) => (
      (exclusion.file === undefined || exclusion.file === relativePath)
      && (exclusion.filePattern === undefined || exclusion.filePattern.test(relativePath))
      && (exclusion.referencePattern === undefined || exclusion.referencePattern.test(resolvedPath))
    ));
    if (exclusionIndex !== -1) {
      matchedExclusions.add(exclusionIndex);
      return;
    }
    const isOutsideRepository = resolvedPath === ".." || resolvedPath.startsWith("../") || path.posix.isAbsolute(resolvedPath);
    if (isOutsideRepository || !existsSync(path.join(repoRoot, resolvedPath))) {
      missing.push(`${relativePath}: ${kind} ${destination} -> ${resolvedPath}`);
    }
  };

  for (const relativePath of relativePaths) {
    const raw = readFileSync(path.join(repoRoot, relativePath), "utf8");
    const text = stripMarkdownFencedCodeBlocks(raw);
    for (const destination of extractMarkdownLinkDestinations(text)) {
      if (destination === "" || destination.startsWith("#")) {
        if (destination.startsWith("#")) counts.anchorLinkExcluded += 1;
        continue;
      }
      if (markdownExternalSchemePattern.test(destination)) {
        counts.externalLinkExcluded += 1;
        continue;
      }
      if (markdownPlaceholderPattern.test(destination)) {
        counts.placeholderExcluded += 1;
        continue;
      }
      counts.relativeLinks += 1;
      const target = destination.split(/[?#]/u)[0];
      const resolvedPath = target.startsWith("/")
        ? path.posix.normalize(target.slice(1))
        : path.posix.normalize(path.posix.join(path.posix.dirname(relativePath), target));
      recordMissing(relativePath, "link", destination, resolvedPath);
    }
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
      const span = match[1];
      const tokens = [...span.matchAll(markdownRepositoryPathPattern)].map((tokenMatch) => tokenMatch[1]);
      const startsWithRepositoryPrefix = markdownRepositoryPathPrefixes.some((prefix) => span.startsWith(`${prefix}/`));
      if (!startsWithRepositoryPrefix && tokens.length === 0) continue;
      if (markdownPlaceholderPattern.test(span)) {
        counts.placeholderExcluded += 1;
        continue;
      }
      const paths = tokens.length > 0 ? tokens : [span.trim().replace(/\/+$/u, "")];
      for (const candidate of paths) {
        counts.inlineCodePaths += 1;
        recordMissing(relativePath, "inline-code", candidate, path.posix.normalize(candidate));
      }
    }
  }
  return {
    ...counts,
    scannedReferences: counts.relativeLinks + counts.inlineCodePaths,
    missing,
  };
};

const markdownPathReferenceExclusions = [];

test("추적 중인 마크다운 문서의 상대 링크와 인라인 코드 레포 경로는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const relativePaths = collectMarkdownFiles(repoRoot).sort();
  const matchedExclusions = new Set();
  const result = scanMarkdownPathReferences({
    repoRoot,
    relativePaths,
    exclusions: markdownPathReferenceExclusions,
    matchedExclusions,
  });
  assert.equal(result.markdownFiles, relativePaths.length);
  assert.ok(result.scannedReferences > 0, "markdown path references must be scanned");
  assert.deepEqual([...new Set(result.missing)].sort(), []);
  assert.deepEqual(
    markdownPathReferenceExclusions
      .filter((_, index) => !matchedExclusions.has(index))
      .map(({ file, filePattern, reason }) => `${file ?? filePattern}: ${reason}`),
    [],
  );
});

test("마크다운 경로 참조 스캐너는 누락된 상대 링크와 인라인 경로를 잡고 예외를 건너뛴다", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "markdown-path-guard-"));
  try {
    mkdirSync(path.join(directory, "tools"), { recursive: true });
    writeFileSync(path.join(directory, "tools/present.mjs"), "", "utf8");
    writeFileSync(path.join(directory, "README.md"), [
      "[ok](./tools/present.mjs)",
      "[missing](./tools/missing.md)",
      "[external](https://example.invalid/missing.md)",
      "[anchor](#section)",
      "`tools/present.mjs` `tools/missing.mjs` `tools/{a,b}.mjs` `tools/<name>.mjs` `tools/*.mjs`",
      "```",
      "`tools/fenced.mjs` [fenced](./tools/fenced.md)",
      "```",
      "",
    ].join("\n"), "utf8");
    const result = scanMarkdownPathReferences({ repoRoot: directory, relativePaths: ["README.md"] });
    assert.deepEqual(result.missing.sort(), [
      "README.md: inline-code tools/missing.mjs -> tools/missing.mjs",
      "README.md: link ./tools/missing.md -> tools/missing.md",
    ]);
    assert.equal(result.relativeLinks, 2);
    assert.equal(result.inlineCodePaths, 2);
    assert.equal(result.placeholderExcluded, 3);
    assert.equal(result.externalLinkExcluded, 1);
    assert.equal(result.anchorLinkExcluded, 1);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("추적 중인 system-release-governance-inventory.json은 닫힌 Hub 거버넌스 경로 집합과 일치한다", () => {
  const repoRootUrl = new URL("../..", import.meta.url);
  const repoRoot = fileURLToPath(repoRootUrl);
  assert.doesNotThrow(() => execFileSync(
    process.execPath,
    ["tools/release/build-system-release-governance-inventory.mjs", "--check"],
    { cwd: repoRootUrl, stdio: "pipe" },
  ));
  const governanceInventory = JSON.parse(readFileSync(new URL("../../contracts/release/system-release-governance-inventory.json", import.meta.url), "utf8"));
  const governanceInventorySchema = JSON.parse(readFileSync(new URL("../../contracts/release/system-release-governance-inventory.schema.json", import.meta.url), "utf8"));
  const errors = validateGovernanceInventory({
    governanceInventory,
    governanceInventorySchema,
    repoRoot,
    trustedExecutionPaths: Object.fromEntries(
      governedExecutionPaths.map((relativePath) => [relativePath, path.join(repoRoot, relativePath)]),
    ),
  });
  assert.deepEqual(errors, []);
});
