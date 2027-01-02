#!/usr/bin/env node
// Mobile CI 무거운 lane(host tests·Android 빌드) 실행 범위 판정기.
//
// CI는 PR head가 아니라 trusted base commit의 이 파일을 `git show`로 꺼내 단독 실행한다.
// 그래서 node 내장 모듈 외의 import를 두지 않는다(tools/ci/mobile-ci-scope.test.mjs가 고정).
//
// 판정은 보수적이다. pull_request·push에서 base tree와 tested tree 사이에 바뀐 경로가
// 모두 "해당 lane이 읽지 않는다고 증명된 경로"일 때만 건너뛴다. 그 외 이벤트, 빈 diff,
// 분류되지 않은 경로가 하나라도 있으면 전체 실행이다.
import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const HEAVY_LANES = Object.freeze(["Mobile host tests", "Android build"]);

// Flutter host test·analyze 대상이 아닌 다른 workflow, 저장소 메타데이터, 루트 README,
// Node 계약 테스트 파일. 앱 코드·테스트·네이티브 빌드와 무거운 lane 도구가 이 경로를 읽지
// 않는다는 정적 불변식은 tools/ci/mobile-ci-parallel-lanes.test.mjs가 검사한다.
const SKIP_ELIGIBLE_EXACT = new Set([
  ".github/dependabot.yml",
  "README.md",
  "README.ko.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.md",
]);
const OTHER_WORKFLOW = /^\.github\/workflows\/[A-Za-z0-9_.-]+\.ya?ml$/u;
const NODE_CONTRACT_TEST = /^tools\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.test\.mjs$/u;
const NON_MOBILE_MONOREPO_PREFIX = /^(?:backend|infra|release|tools\/(?:datapack|route-map|routes|realtime|platform|deploy|ops|qa|repo|security)|contracts\/(?:api|route|datapack|platform|release|repo|env|workspaces))\//u;
// Mobile contracts lane(ORAS/Journey V3/Flutter analyze/Node mobile tests)이 읽지 않는 순수 타 영역 경로.
// docs/workflows/tools/ci/tools/mobile/tools/release/contracts/mobile/contracts/datapack/release는 보수적으로 실행한다.
const NON_MOBILE_CONTRACTS_PREFIX = /^(?:backend|infra|tools\/(?:datapack|route-map|routes|realtime|platform|deploy|ops|qa|repo|security)|contracts\/(?:api|route|platform|repo|env|workspaces))\//u;
// 번들 데이터팩 자산은 Dart host 테스트가 읽지만 Android 네이티브 빌드·SonarCloud(Dart 소스 전용)·
// OSV lockfile 스캔·Mobile contracts(ORAS/Drift/analyze)는 건너뛸 수 있다(data-ci.yml과 host tests가 검증).
const BUNDLED_DATAPACK_ASSET = /^apps\/mobile\/assets\/datapacks\/.+$/u;
const MOBILE_OSV_REQUIRED_EXACT = new Set([
  "apps/mobile/pubspec.lock",
  "apps/mobile/pubspec.yaml",
  "apps/mobile/android/app/gradle.lockfile",
  "apps/mobile/android/app/osv-scanner.toml",
  "apps/mobile/android/build.gradle.kts",
  "apps/mobile/android/app/build.gradle.kts",
  "apps/mobile/android/settings.gradle.kts",
  ".github/workflows/mobile-ci.yml",
  "tools/ci/mobile-ci-scope.mjs",
]);
const MOBILE_OSV_REQUIRED_PREFIX = /^(?:\.github\/actions\/|apps\/mobile\/packages\/.*\/build\.gradle(?:\.kts)?$|apps\/mobile\/android\/.*\.gradle(?:\.kts)?$)/u;
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/u;
const SHA = /^[0-9a-f]{40}$/u;

function isNormalizedRelativePath(value) {
  if (typeof value !== "string" || value === "") return false;
  const segments = value.split("/");
  return segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== "." && segment !== "..");
}

export function isSkipEligiblePath(value) {
  if (!isNormalizedRelativePath(value)) return false;
  if (value === ".github/workflows/mobile-ci.yml") return false;
  if (SKIP_ELIGIBLE_EXACT.has(value)) return true;
  if (OTHER_WORKFLOW.test(value)) return true;
  if (NON_MOBILE_MONOREPO_PREFIX.test(value)) return true;
  if (NODE_CONTRACT_TEST.test(value)) return !value.split("/").includes("fixtures");
  return false;
}

export function isBundledDatapackAssetPath(value) {
  if (!isNormalizedRelativePath(value)) return false;
  return BUNDLED_DATAPACK_ASSET.test(value);
}

export function isAndroidBuildSkipEligiblePath(value) {
  return isSkipEligiblePath(value) || isBundledDatapackAssetPath(value);
}

export function isSonarcloudSkipEligiblePath(value) {
  return isSkipEligiblePath(value) || isBundledDatapackAssetPath(value);
}

export function isContractsSkipEligiblePath(value) {
  if (!isNormalizedRelativePath(value)) return false;
  return NON_MOBILE_CONTRACTS_PREFIX.test(value) || BUNDLED_DATAPACK_ASSET.test(value);
}

export function isOsvScanRequiredPath(value) {
  if (!isNormalizedRelativePath(value)) return true;
  if (MOBILE_OSV_REQUIRED_EXACT.has(value)) return true;
  return MOBILE_OSV_REQUIRED_PREFIX.test(value);
}

export function decideScope({ event, changedPaths }) {
  if (event !== "pull_request" && event !== "push") {
    return {
      runHeavyLanes: true,
      runAndroidBuild: true,
      runContracts: true,
      runSonarcloud: true,
      runOsvScan: true,
      reason: "EVENT_NOT_SCOPED",
      blockingPaths: [],
    };
  }
  if (!Array.isArray(changedPaths) || changedPaths.length === 0) {
    return {
      runHeavyLanes: true,
      runAndroidBuild: true,
      runContracts: true,
      runSonarcloud: true,
      runOsvScan: true,
      reason: "EMPTY_DIFF",
      blockingPaths: [],
    };
  }
  const blockingPaths = changedPaths.filter((changed) => !isSkipEligiblePath(changed));
  const runHeavyLanes = blockingPaths.length > 0;
  const runAndroidBuild = changedPaths.some((changed) => !isAndroidBuildSkipEligiblePath(changed));
  const runContracts = changedPaths.some((changed) => !isContractsSkipEligiblePath(changed));
  const runSonarcloud = runHeavyLanes && changedPaths.some((changed) => !isSonarcloudSkipEligiblePath(changed));
  const runOsvScan = changedPaths.some((changed) => isOsvScanRequiredPath(changed));
  if (runHeavyLanes) {
    const bundledDatapackOnly = !runAndroidBuild && !runContracts && !runSonarcloud && !runOsvScan;
    return {
      runHeavyLanes: true,
      runAndroidBuild,
      runContracts,
      runSonarcloud,
      runOsvScan,
      reason: bundledDatapackOnly ? "BUNDLED_DATAPACK_ASSETS_ONLY" : "RUN_REQUIRED_PATH",
      blockingPaths,
    };
  }
  return {
    runHeavyLanes: false,
    runAndroidBuild: false,
    runContracts,
    runSonarcloud: false,
    runOsvScan,
    reason: "SKIP_ELIGIBLE_PATHS_ONLY",
    blockingPaths: [],
  };
}

class UsageError extends Error {}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command !== "decide") throw new UsageError("usage: mobile-ci-scope.mjs decide --event <name> --base-sha <sha> --tested-sha <sha>");
  const allowed = new Set(["--event", "--base-sha", "--tested-sha"]);
  const values = new Map();
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (!allowed.has(flag)) throw new UsageError(`unknown argument: ${flag}`);
    if (values.has(flag)) throw new UsageError(`duplicate argument: ${flag}`);
    if (value === undefined) throw new UsageError(`missing value: ${flag}`);
    values.set(flag, value);
  }
  for (const flag of allowed) {
    if (!values.has(flag)) throw new UsageError(`missing argument: ${flag}`);
  }
  const options = { event: values.get("--event"), baseSha: values.get("--base-sha"), testedSha: values.get("--tested-sha") };
  if (!SHA.test(options.baseSha) || !SHA.test(options.testedSha)) throw new UsageError("base and tested SHA must be 40 lowercase hex characters");
  return options;
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
}

function changedPathsBetween(baseSha, testedSha) {
  git(["cat-file", "-e", `${baseSha}^{commit}`]);
  git(["cat-file", "-e", `${testedSha}^{commit}`]);
  const output = git(["-c", "core.quotepath=false", "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", baseSha, testedSha, "--"]);
  return output.split("\0").filter((entry) => entry !== "");
}

function renderSummary(decision, changedPaths) {
  const skippedLanes = [];
  if (!decision.runHeavyLanes) skippedLanes.push("Mobile host tests");
  if (!decision.runAndroidBuild) skippedLanes.push("Android build");
  if (!decision.runContracts) skippedLanes.push("Mobile contracts");
  if (!decision.runSonarcloud) skippedLanes.push("SonarCloud");
  if (!decision.runOsvScan) skippedLanes.push("Mobile Dependency Vulnerability Scan / osv-scan");
  const modeLabel = decision.runHeavyLanes && decision.runAndroidBuild
    ? "전체 실행"
    : decision.runHeavyLanes
      ? "번들 데이터팩 최소 실행 (host tests)"
      : "무거운 lane 건너뜀";
  const lines = [
    "### Mobile CI 실행 범위",
    "",
    `- 판정: ${modeLabel} (\`${decision.reason}\`)`,
    `- 바뀐 경로 ${changedPaths.length}개`,
  ];
  for (const changed of changedPaths) {
    lines.push(`  - \`${changed}\` — ${isSkipEligiblePath(changed) ? "skip 가능" : "실행 필요"}`);
  }
  if (skippedLanes.length > 0 && (!decision.runHeavyLanes || !decision.runAndroidBuild)) {
    lines.push("", "#### 건너뛴 lane");
    for (const lane of skippedLanes) lines.push(`- ${lane} — 건너뜀`);
  }
  return `${lines.join("\n")}\n`;
}

export function runCli(argv, environment = process.env) {
  const options = parseArguments(argv);
  const outputPath = environment.GITHUB_OUTPUT;
  const summaryPath = environment.GITHUB_STEP_SUMMARY;
  if (!outputPath || !summaryPath) throw new UsageError("GITHUB_OUTPUT and GITHUB_STEP_SUMMARY are required");
  const changedPaths = (options.event === "pull_request" || options.event === "push")
    ? changedPathsBetween(options.baseSha, options.testedSha)
    : [];
  const decision = decideScope({ event: options.event, changedPaths });
  appendFileSync(summaryPath, renderSummary(decision, changedPaths));
  appendFileSync(
    outputPath,
    `run-heavy-lanes=${decision.runHeavyLanes}\nrun-android-build=${decision.runAndroidBuild}\nrun-contracts=${decision.runContracts}\nrun-sonarcloud=${decision.runSonarcloud}\nrun-osv-scan=${decision.runOsvScan}\nreason=${decision.reason}\n`,
  );
  return decision;
}

// 임시 디렉터리가 symlink(macOS /var -> /private/var)여도 직접 실행을 놓치지 않도록 실경로로 비교한다.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`mobile-ci-scope: ${error.message}`);
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}
