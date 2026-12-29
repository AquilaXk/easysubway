import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { jobBlock } from "./lib/workflow-blocks.mjs";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const read = (relativePath) => readFileSync(path.join(repositoryRoot, relativePath), "utf8");
const gateScriptPath = "tools/mobile/run-home-widget-regression-gate.sh";

const widgetTestFiles = [
  "apps/mobile/test/guards/home_widget_contract_guard_test.dart",
  "apps/mobile/test/features/home_widget/next_train_widget_channel_contract_test.dart",
  "apps/mobile/test/features/home_widget/next_train_widget_service_test.dart",
  "apps/mobile/test/features/home_widget/next_train_widget_repository_test.dart",
  "apps/mobile/test/features/home_widget/next_train_widget_clear_test.dart",
  "apps/mobile/test/features/home_widget/next_train_widget_ui_test.dart",
  "apps/mobile/test/app/next_train_widget_timetable_composition_test.dart",
];

const releaseBuildJobs = [
  [".github/workflows/release-artifacts.yml", "android-release"],
  [".github/workflows/release-artifacts.yml", "android-production-rc-release"],
  [".github/workflows/release-artifacts.yml", "mobile-signing-android-production"],
  [".github/workflows/mobile-release-artifacts.yml", "android-aab"],
  [".github/workflows/mobile-signing-reusable.yml", "android-sign-ephemeral"],
];

function jobIds(workflow) {
  const lines = workflow.split("\n");
  const jobsStart = lines.indexOf("jobs:");
  assert.notEqual(jobsStart, -1, "jobs: section is missing");
  return lines
    .slice(jobsStart + 1)
    .filter((line) => /^ {2}[A-Za-z0-9_-]+:\s*$/u.test(line))
    .map((line) => line.trim().slice(0, -1));
}

test("home widget release gate runs existing widget contract tests and Android unit tests", () => {
  assert.equal(existsSync(path.join(repositoryRoot, gateScriptPath)), true);
  const script = read(gateScriptPath);
  assert.match(script, /^set -euo pipefail$/mu);
  assert.match(script, /^flutter test --no-pub \\$/mu);
  for (const file of widgetTestFiles) {
    assert.equal(existsSync(path.join(repositoryRoot, file)), true, file);
    assert.ok(script.includes(file.slice("apps/mobile/".length)), file);
  }
  assert.match(script, /^\.\/gradlew :app:testDebugUnitTest$/mu);
});

test("every release Android app bundle build runs the home widget regression gate before artifact upload", () => {
  const seen = new Set();
  for (const workflowPath of new Set(releaseBuildJobs.map(([workflow]) => workflow))) {
    const workflow = read(workflowPath);
    for (const jobId of jobIds(workflow)) {
      const job = jobBlock(workflow, jobId);
      const buildCommand = "flutter build appbundle --release";
      if (!job.includes(buildCommand)) continue;
      const key = `${workflowPath}#${jobId}`;
      seen.add(key);
      assert.equal(
        job.split(gateScriptPath).length - 1,
        1,
        `${key} must run ${gateScriptPath} exactly once`,
      );
      const gateIndex = job.indexOf(gateScriptPath);
      assert.ok(
        gateIndex > job.indexOf(buildCommand),
        `${key} must run the home widget gate after Flutter injects the Gradle wrapper`,
      );
      const uploadIndex = job.indexOf("actions/upload-artifact");
      if (uploadIndex !== -1) {
        assert.ok(gateIndex < uploadIndex, `${key} must run the home widget gate before uploading artifacts`);
      }
    }
  }
  for (const [workflowPath, jobId] of releaseBuildJobs) {
    assert.ok(seen.has(`${workflowPath}#${jobId}`), `${workflowPath}#${jobId} must still build an Android app bundle`);
  }
});

test("mobile CI keeps executing the widget contract guards and Android widget unit tests", () => {
  const workflow = read(".github/workflows/mobile-ci.yml");
  const hostTests = jobBlock(workflow, "mobile-host-tests");
  assert.match(hostTests, /flutter test --coverage/u);
  const androidBuild = jobBlock(workflow, "android-build");
  assert.match(androidBuild, /\.\/gradlew :app:testDebugUnitTest/u);
  const nodeChecks = jobBlock(workflow, "mobile-contracts");
  assert.equal(
    nodeChecks.split("            tools/ci/mobile-home-widget-release-gate.test.mjs \\\n").length - 1,
    1,
  );
});

test("widget contract guard still pins next-train display fields and the refresh path", () => {
  const guard = read("apps/mobile/test/guards/home_widget_contract_guard_test.dart");
  for (const field of ["direction_1", "departure_1", "direction_2", "departure_2", "status", "status_label", "updated_at"]) {
    assert.ok(guard.includes(`'${field}'`), `guard must pin ${field}`);
  }
  for (const refreshToken of [
    "nextTrainWidgetRefreshTask",
    "nextTrainWidgetRefreshUniqueName",
    "registerPeriodicTask(",
    "ExistingPeriodicWorkPolicy.update",
  ]) {
    assert.ok(guard.includes(refreshToken), `guard must pin ${refreshToken}`);
  }
  const channelContract = read("apps/mobile/test/features/home_widget/next_train_widget_channel_contract_test.dart");
  assert.ok(channelContract.includes("nextTrainWidgetRefreshUniqueName"));
  assert.ok(channelContract.includes("nextTrainWidgetRefreshTask"));

  for (const fallbackToken of [
    "resolveRenderState(",
    "readSafeString",
    "SNAPSHOT_MAX_AGE_MINUTES",
    "ClassCastException",
    "isSnapshotExpired(",
  ]) {
    assert.ok(guard.includes(fallbackToken), `guard must pin ${fallbackToken}`);
  }
});

test("native Android widget unit tests cover no-data, expired, corrupt, and unavailable fallbacks", () => {
  const testPath =
    "apps/mobile/android/app/src/test/kotlin/com/easysubway/easysubway_mobile/NextTrainWidgetIntentFactoryTest.kt";
  assert.equal(existsSync(path.join(repositoryRoot, testPath)), true);
  const nativeTest = read(testPath);
  for (const requiredTest of [
    "readSafeStringRecoversFromClassCastExceptionWithoutCrashing",
    "resolvesFreshAvailableTwoDirectionAndSingleDirectionRenderStates",
    "fallsBackWithoutBlankScreenWhenDataMissingOrIdsCorrupted",
    "failsClosedOnExpiredMissingOrFutureSkewedSnapshots",
    "failsClosedOnUnavailableUnknownStatusOrEmptyDepartures",
  ]) {
    assert.ok(nativeTest.includes(`fun ${requiredTest}(`), `missing native widget fallback test: ${requiredTest}`);
  }
});

test("local precheck and release checklist keep the home widget gate wired", () => {
  const precheck = read("tools/ci/precheck.mjs");
  assert.ok(
    precheck.includes("tools/ci/mobile-home-widget-release-gate.test.mjs"),
    "precheck.mjs must execute mobile-home-widget-release-gate.test.mjs",
  );
  assert.ok(
    precheck.includes("tools/mobile/run-home-widget-regression-gate.sh"),
    "precheck.mjs must watch run-home-widget-regression-gate.sh",
  );
  const checklist = read("RELEASE_CHECKLIST.md");
  assert.ok(
    checklist.includes(gateScriptPath),
    "RELEASE_CHECKLIST.md must list the home widget regression gate",
  );
});
