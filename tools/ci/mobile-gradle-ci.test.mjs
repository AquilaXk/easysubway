import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobBlock } from "./lib/workflow-blocks.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const read = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), "utf8");

const PINNED_SETUP_JAVA = "actions/setup-java@b843ebf9b913146b38da2eaa7aeddf76074ae1ad";
const INIT_SCRIPT_PATH = "tools/ci/gradle/mobile-ci.init.gradle";
const MAVEN_PREFLIGHT_SCRIPT_PATH = "tools/ci/check-android-external-maven-preflight.sh";
const LOCAL_MAVEN_MIRROR_MANIFEST_PATH = "apps/mobile/android/local-maven-manifest.json";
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

test("mobile local Maven mirror contains the locked external Android artifact with verified provenance and digests", () => {
  const manifest = JSON.parse(read(LOCAL_MAVEN_MIRROR_MANIFEST_PATH));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.mirrorRoot, "apps/mobile/android/local-maven");
  assert.equal(manifest.provenance.repository, "https://devrepo.kakao.com/nexus/repository/kakaomap-releases");
  const lockfile = read("apps/mobile/android/app/gradle.lockfile");
  const locked = [...lockfile.matchAll(/^com\.kakao\.maps\.open:android:([^=]+)=/gmu)].map((match) => match[1]);
  assert.deepEqual(locked, ["2.15.2"], "exactly one locked Kakao Maps Android version is expected");
  assert.equal(manifest.artifacts.length, 2);
  for (const artifact of manifest.artifacts) {
    assert.equal(artifact.coordinate, `com.kakao.maps.open:android:${locked[0]}`);
    const absolute = path.join(repositoryRoot, manifest.mirrorRoot, artifact.path);
    const bytes = readFileSync(absolute);
    assert.equal(bytes.length, artifact.size, `${artifact.path} size must match manifest`);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), artifact.sha256, `${artifact.path} digest must match manifest`);
    assert.ok(statSync(absolute).isFile());
    if (artifact.path.endsWith(".pom")) {
      const pom = bytes.toString("utf8");
      assert.match(pom, /<groupId>com\.kakao\.maps\.open<\/groupId>/u);
      assert.match(pom, /<artifactId>android<\/artifactId>/u);
      assert.match(pom, new RegExp(`<version>${locked[0]}</version>`, "u"));
      assert.match(pom, /<dependencies\/>/u);
    } else {
      assert.equal(bytes.subarray(0, 2).toString("ascii"), "PK", "AAR must be a ZIP archive");
    }
  }
  assert.deepEqual(
    manifest.artifacts.map((artifact) => artifact.path).sort(),
    [
      "com/kakao/maps/open/android/2.15.2/android-2.15.2.aar",
      "com/kakao/maps/open/android/2.15.2/android-2.15.2.pom",
    ],
  );
});

test("mobile-ci.init.gradle prepends the vendored local Maven repository for the locked Kakao Maps group", () => {
  const initScript = read(INIT_SCRIPT_PATH);
  assert.match(initScript, /LocalKakaoMapsMaven/u);
  assert.match(initScript, /new File\(settings\.rootDir, 'local-maven'\)/u);
  assert.match(initScript, /new File\(project\.rootDir, 'local-maven'\)/u);
  assert.match(initScript, /includeGroup localKakaoMapsGroup/u);
  assert.match(initScript, /repos\.add\(0, localRepo\)/u);
  assert.ok((initScript.match(/ensureLocalKakaoMapsRepo\(/gu) ?? []).length >= 5);
});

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
  assert.equal(
    (nativeWorkflow.match(/"tools\/ci\/check-android-external-maven-preflight\.sh"/gu) ?? []).length,
    2,
    "check-android-external-maven-preflight.sh must be listed in both pull_request.paths and push.paths",
  );
});

test("Mobile CI and Mobile Native Integration wire external Android Maven preflight after Java cache restore and before heavy build/emulator work", () => {
  const mobileCiAndroid = jobBlock(read(".github/workflows/mobile-ci.yml"), "android-build");
  const nativeAndroid = jobBlock(read(".github/workflows/mobile-native-integration.yml"), "android-native");
  const preflightCall = `bash ${MAVEN_PREFLIGHT_SCRIPT_PATH}`;

  assert.ok(mobileCiAndroid.includes(preflightCall), "mobile-ci.yml#android-build must run external Maven preflight");
  assert.ok(
    mobileCiAndroid.indexOf("Configure Gradle Maven Central mirror") < mobileCiAndroid.indexOf("Verify external Android Maven reachability"),
    "mobile-ci preflight must run after Set up Java / mirror setup",
  );
  assert.ok(
    mobileCiAndroid.indexOf("Verify external Android Maven reachability") < mobileCiAndroid.indexOf("Build debug APK"),
    "mobile-ci preflight must run before Build debug APK",
  );

  assert.ok(nativeAndroid.includes(preflightCall), "mobile-native-integration.yml#android-native must run external Maven preflight");
  assert.ok(
    nativeAndroid.includes("EVIDENCE_RECEIPT_PATH: ${{ runner.temp }}/mobile-native-android/receipt.json"),
    "native preflight must receive EVIDENCE_RECEIPT_PATH to record preflight failure in receipt.json",
  );
  assert.ok(
    nativeAndroid.indexOf("Prepare Android native evidence") < nativeAndroid.indexOf("Verify external Android Maven reachability"),
    "native preflight must run after Prepare Android native evidence so receipt.json exists",
  );
  assert.ok(
    nativeAndroid.indexOf("Verify external Android Maven reachability") < nativeAndroid.indexOf("Enable KVM"),
    "native preflight must fail fast before KVM setup and emulator boot",
  );
});

function runExternalMavenPreflight({
  lockfileContent = "com.kakao.maps.open:android:2.15.2=debugRuntimeClasspath\n",
  cachedPom = false,
  cachedAar = false,
  localPom = false,
  localAar = false,
  curlExit = 0,
  curlStderr = "",
  withPendingReceipt = false,
} = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "android-maven-preflight-"));
  try {
    const binDir = path.join(root, "bin");
    const gradleHome = path.join(root, "gradle-home");
    const localMavenRoot = path.join(root, "local-maven");
    const lockfilePath = path.join(root, "gradle.lockfile");
    const curlCallsPath = path.join(root, "curl-calls.log");
    const summaryPath = path.join(root, "summary.md");
    const receiptPath = path.join(root, "receipt.json");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(gradleHome, { recursive: true });
    mkdirSync(localMavenRoot, { recursive: true });
    writeFileSync(summaryPath, "");
    if (lockfileContent !== null) writeFileSync(lockfilePath, lockfileContent);
    if (withPendingReceipt) {
      writeFileSync(receiptPath, '{"schemaVersion":1,"lane":"android-native","status":"PENDING"}\n');
    }
    if (cachedPom) {
      const pomDir = path.join(gradleHome, "caches/modules-2/files-2.1/com.kakao.maps.open/android/2.15.2/hash-pom");
      mkdirSync(pomDir, { recursive: true });
      writeFileSync(path.join(pomDir, "android-2.15.2.pom"), "<project/>\n");
    }
    if (cachedAar) {
      const aarDir = path.join(gradleHome, "caches/modules-2/files-2.1/com.kakao.maps.open/android/2.15.2/hash-aar");
      mkdirSync(aarDir, { recursive: true });
      writeFileSync(path.join(aarDir, "android-2.15.2.aar"), "ZIP");
    }
    const localDir = path.join(localMavenRoot, "com/kakao/maps/open/android/2.15.2");
    mkdirSync(localDir, { recursive: true });
    if (localPom) writeFileSync(path.join(localDir, "android-2.15.2.pom"), "<project/>\n");
    if (localAar) writeFileSync(path.join(localDir, "android-2.15.2.aar"), "ZIP");
    const curlStub = path.join(binDir, "curl");
    writeFileSync(
      curlStub,
      [
        "#!/usr/bin/env bash",
        `printf '%s\\n' "$*" >> "${curlCallsPath}"`,
        curlStderr ? `printf '%s\\n' ${JSON.stringify(curlStderr)} >&2` : ":",
        `exit ${curlExit}`,
      ].join("\n"),
    );
    chmodSync(curlStub, 0o755);

    const result = spawnSync("bash", [path.join(repositoryRoot, MAVEN_PREFLIGHT_SCRIPT_PATH)], {
      encoding: "utf8",
      env: {
        PATH: `${binDir}:${process.env.PATH}`,
        GRADLE_USER_HOME: gradleHome,
        ANDROID_LOCAL_MAVEN_ROOT: localMavenRoot,
        ANDROID_GRADLE_LOCKFILE: lockfilePath,
        GITHUB_STEP_SUMMARY: summaryPath,
        ...(withPendingReceipt ? { EVIDENCE_RECEIPT_PATH: receiptPath } : {}),
      },
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      curlCalls: existsSync(curlCallsPath) ? readFileSync(curlCallsPath, "utf8").trim().split("\n").filter(Boolean) : [],
      summary: readFileSync(summaryPath, "utf8"),
      receipt: withPendingReceipt ? JSON.parse(readFileSync(receiptPath, "utf8")) : null,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("external Android Maven preflight skips remote probe when the locked artifact is present in the vendored local Maven mirror even with a cold Gradle cache", () => {
  const run = runExternalMavenPreflight({
    localPom: true,
    localAar: true,
    curlExit: 28,
    curlStderr: "Connection timed out",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.curlCalls, [], "vendored local mirror must never call remote curl");
  assert.match(run.stdout, /com\.kakao\.maps\.open:android:2\.15\.2 is vendored in .*local-maven/u);
});

test("external Android Maven preflight still probes remote registry when the local mirror is incomplete", () => {
  const run = runExternalMavenPreflight({ localPom: true, localAar: false, curlExit: 28, curlStderr: "Connection timed out" });
  assert.equal(run.status, 1);
  assert.equal(run.curlCalls.length, 1, "partial local mirror must not be treated as complete");
});

test("external Android Maven preflight skips remote probe when both locked pom and aar exist in local Gradle cache", () => {
  const run = runExternalMavenPreflight({ cachedPom: true, cachedAar: true, curlExit: 28, curlStderr: "Connection timed out" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(run.curlCalls, [], "warm cache must never call remote curl");
  assert.match(run.stdout, /com\.kakao\.maps\.open:android:2\.15\.2 already cached/u);
});

test("external Android Maven preflight probes remote registry on cold or partial cache and fails closed with receipt on timeout", () => {
  const reachable = runExternalMavenPreflight({ cachedPom: true, cachedAar: false, curlExit: 0 });
  assert.equal(reachable.status, 0, reachable.stderr);
  assert.equal(reachable.curlCalls.length, 1, "partial cache (pom without aar) must still verify remote registry");
  assert.match(
    reachable.curlCalls[0],
    /https:\/\/devrepo\.kakao\.com\/nexus\/repository\/kakaomap-releases\/com\/kakao\/maps\/open\/android\/2\.15\.2\/android-2\.15\.2\.pom/u,
  );

  const unreachable = runExternalMavenPreflight({
    cachedPom: false,
    cachedAar: false,
    curlExit: 28,
    curlStderr: "curl: (28) Failed to connect to devrepo.kakao.com port 443 after 10001 ms: Timeout was reached",
    withPendingReceipt: true,
  });
  assert.equal(unreachable.status, 1);
  assert.equal(unreachable.curlCalls.length, 1);
  assert.match(unreachable.stderr, /::error::External Android Maven registry unreachable \(devrepo\.kakao\.com:443\) for uncached com\.kakao\.maps\.open:android:2\.15\.2/u);
  assert.match(unreachable.stderr, /Timeout was reached/u);
  assert.match(unreachable.summary, /external_maven_unreachable/u);
  assert.deepEqual(unreachable.receipt, {
    schemaVersion: 1,
    lane: "android-native",
    status: "FAIL",
    target: "gradle",
    step: "preflight",
    reason: "external_maven_unreachable",
  });
});

test("external Android Maven preflight fails closed when lockfile is missing or lacks a unique locked version", () => {
  const missingLock = runExternalMavenPreflight({ lockfileContent: null });
  assert.equal(missingLock.status, 1);
  assert.deepEqual(missingLock.curlCalls, []);

  const missingEntry = runExternalMavenPreflight({ lockfileContent: "junit:junit:4.13.2=testRuntimeClasspath\n" });
  assert.equal(missingEntry.status, 1);
  assert.deepEqual(missingEntry.curlCalls, []);

  const duplicateVersions = runExternalMavenPreflight({
    lockfileContent: "com.kakao.maps.open:android:2.15.2=debugRuntimeClasspath\ncom.kakao.maps.open:android:2.15.3=releaseRuntimeClasspath\n",
  });
  assert.equal(duplicateVersions.status, 1);
  assert.deepEqual(duplicateVersions.curlCalls, []);
});
