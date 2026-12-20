import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobBlock } from "./lib/workflow-blocks.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const read = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), "utf8");

const PINNED_SETUP_JAVA = "actions/setup-java@b843ebf9b913146b38da2eaa7aeddf76074ae1ad";
const INIT_SCRIPT_PATH = "tools/ci/gradle/mobile-ci.init.gradle";
const GCS_MAVEN_CENTRAL_MIRROR = "https://maven-central.storage-download.googleapis.com/maven2/";

const EXPECTED_MOBILE_CACHE_PATHS = [
  ".fvmrc",
  "apps/mobile/pubspec.lock",
  "apps/mobile/android/settings.gradle.kts",
  "apps/mobile/android/build.gradle.kts",
  "apps/mobile/android/app/build.gradle.kts",
  "apps/mobile/android/app/gradle.lockfile",
  "apps/mobile/android/gradle.properties",
  "apps/mobile/android/gradle/wrapper/gradle-wrapper.properties",
  "apps/mobile/packages/play_integrity_channel/android/build.gradle",
  INIT_SCRIPT_PATH,
];

const EXPECTED_ANDROID_GRADLE_JOBS = [
  { workflow: ".github/workflows/mobile-ci.yml", jobId: "android-build", readOnlyCache: false },
  { workflow: ".github/workflows/mobile-native-integration.yml", jobId: "android-native", readOnlyCache: true },
  { workflow: ".github/workflows/mobile-release-artifacts.yml", jobId: "android-aab", readOnlyCache: true },
  { workflow: ".github/workflows/mobile-signing-reusable.yml", jobId: "android-sign-ephemeral", readOnlyCache: true },
  { workflow: ".github/workflows/release-artifacts.yml", jobId: "android-release", readOnlyCache: true },
  { workflow: ".github/workflows/release-artifacts.yml", jobId: "android-production-rc-release", readOnlyCache: true },
  { workflow: ".github/workflows/release-artifacts.yml", jobId: "mobile-signing-android-production", readOnlyCache: true },
];

function formatDependencyPathBlock(indent) {
  return [
    `${indent}cache-dependency-path: |`,
    ...EXPECTED_MOBILE_CACHE_PATHS.map((entry) => `${indent}  ${entry}`),
  ].join("\n");
}

function listJobIds(workflowText) {
  const lines = workflowText.split("\n");
  const jobsStart = lines.indexOf("jobs:");
  if (jobsStart < 0) return [];
  return lines
    .slice(jobsStart + 1)
    .filter((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/u.test(line))
    .map((line) => line.trim().slice(0, -1));
}

test("mobile Gradle cache dependency paths exist, include lockfiles/init script, and exclude backend paths", () => {
  for (const relPath of EXPECTED_MOBILE_CACHE_PATHS) {
    assert.equal(existsSync(path.join(repositoryRoot, relPath)), true, `${relPath} must exist`);
    assert.equal(relPath.startsWith("backend/"), false, `${relPath} must not depend on backend`);
  }
  assert.ok(EXPECTED_MOBILE_CACHE_PATHS.includes("apps/mobile/android/app/gradle.lockfile"));
  assert.ok(EXPECTED_MOBILE_CACHE_PATHS.includes("apps/mobile/pubspec.lock"));
  assert.ok(EXPECTED_MOBILE_CACHE_PATHS.includes(".fvmrc"));
  assert.ok(EXPECTED_MOBILE_CACHE_PATHS.includes(INIT_SCRIPT_PATH));
});

test("mobile-ci.init.gradle configures GCS Maven Central mirror across beforeSettings, buildscript, and projects while excluding third-party groups", () => {
  const initScript = read(INIT_SCRIPT_PATH);
  assert.ok(initScript.includes(GCS_MAVEN_CENTRAL_MIRROR), "must point to official GCS Maven Central mirror");
  assert.match(initScript, /gradle\.beforeSettings\b/u, "must hook beforeSettings for settings plugins and includeBuild");
  assert.match(initScript, /settings\.pluginManagement\.repositories/u);
  assert.match(initScript, /settings\.dependencyResolutionManagement\.repositories/u);
  assert.match(initScript, /gradle\.settingsEvaluated\b/u);
  assert.match(initScript, /RepositoriesMode\.FAIL_ON_PROJECT_REPOS/u, "must guard project repos against FAIL_ON_PROJECT_REPOS in flutter_tools/gradle");
  assert.match(initScript, /gradle\.beforeProject\b/u);
  assert.match(initScript, /gradle\.afterProject\b/u);
  assert.match(initScript, /project\.buildscript\.repositories/u);
  assert.match(initScript, /excludeGroupByRegex\s+'com\\\\\.kakao\\\\\.\.\*'/u, "must exclude Kakao Maven group from mirror");
  assert.match(initScript, /excludeGroup\s+'io\.flutter'/u, "must exclude Flutter engine storage group from mirror");
  assert.match(initScript, /excludeGroup\s+'dev\.flutter'/u, "must exclude local Flutter Gradle plugin group from mirror");
});

test("every workflow job invoking Android Flutter/Gradle builds is covered by the inventory and enforces scoped cache + mirror init script", () => {
  const workflowsDir = path.join(repositoryRoot, ".github/workflows");
  const discovered = [];
  for (const name of readdirSync(workflowsDir).filter((file) => /\.ya?ml$/u.test(file)).sort()) {
    const relPath = `.github/workflows/${name}`;
    const text = read(relPath);
    for (const jobId of listJobIds(text)) {
      const block = jobBlock(text, jobId);
      const runsAndroidFlutterBuild =
        /\bflutter build (?:apk|appbundle)\b/u.test(block) ||
        /\bandroid-native-drive\.sh\b/u.test(block) ||
        /working-directory:\s*apps\/mobile\/android\b/u.test(block);
      if (runsAndroidFlutterBuild) {
        discovered.push(`${relPath}#${jobId}`);
      }
    }
  }
  const expectedKeys = EXPECTED_ANDROID_GRADLE_JOBS.map((item) => `${item.workflow}#${item.jobId}`).sort();
  assert.deepEqual(
    discovered.sort(),
    expectedKeys,
    "every Android Gradle workflow job must be registered in mobile-gradle-ci.test.mjs",
  );

  const expectedDependencyBlock = formatDependencyPathBlock("          ");
  const mirrorInstallSnippet = [
    '          init_dir="${GRADLE_USER_HOME:-$HOME/.gradle}/init.d"',
    '          mkdir -p "${init_dir}"',
    `          cp ${INIT_SCRIPT_PATH} "\${init_dir}/mobile-ci.init.gradle"`,
  ].join("\n");

  for (const { workflow: relPath, jobId, readOnlyCache } of EXPECTED_ANDROID_GRADLE_JOBS) {
    const block = jobBlock(read(relPath), jobId);
    const label = `${relPath}#${jobId}`;
    assert.ok(block.includes(`uses: ${PINNED_SETUP_JAVA}`), `${label} must pin ${PINNED_SETUP_JAVA}`);
    assert.ok(block.includes("          cache: gradle\n"), `${label} must enable Gradle cache`);
    assert.ok(block.includes(expectedDependencyBlock), `${label} must hash only mobile Gradle cache paths`);
    if (readOnlyCache) {
      assert.ok(
        block.includes(`${expectedDependencyBlock}\n          cache-read-only: true\n`),
        `${label} must use cache-read-only: true so partial builds never pollute the shared mobile Gradle cache key`,
      );
    } else {
      assert.doesNotMatch(block, /\bcache-read-only:\s*true\b/u, `${label} is the sole writer for the shared mobile Gradle cache key`);
    }
    assert.ok(block.includes(mirrorInstallSnippet), `${label} must install mobile-ci.init.gradle into GRADLE_USER_HOME/init.d`);

    const mirrorPos = block.indexOf(mirrorInstallSnippet);
    const flutterPos = block.indexOf("flutter ");
    const gradlewPos = block.indexOf("./gradlew");
    const firstBuildPos = [flutterPos, gradlewPos].filter((pos) => pos >= 0).sort((a, b) => a - b)[0];
    assert.ok(firstBuildPos !== undefined && mirrorPos < firstBuildPos, `${label} must install init script before any flutter/gradlew invocation`);
  }
});

test("mobile-native-integration.yml triggers on mobile-ci.init.gradle changes for both pull_request and push", () => {
  const nativeWorkflow = read(".github/workflows/mobile-native-integration.yml");
  assert.equal(
    (nativeWorkflow.match(/"tools\/ci\/gradle\/mobile-ci\.init\.gradle"/gu) ?? []).length,
    2,
    "mobile-ci.init.gradle must be listed in both pull_request.paths and push.paths",
  );
});
