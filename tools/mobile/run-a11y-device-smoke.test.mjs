import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const SCRIPT_PATH = path.resolve(import.meta.dirname, "run-a11y-device-smoke.sh");

async function createStubSandbox({
  javaVersion = "21.0.13.1",
  initialFontScale = "1.3",
  failSecondFlutter = false,
} = {}) {
  const sandbox = await mkdtemp(path.join(tmpdir(), "a11y-smoke-test-"));
  const jdkDir = path.join(sandbox, "jdk");
  const jdkBin = path.join(jdkDir, "bin");
  const stubBin = path.join(sandbox, "bin");
  const logPath = path.join(sandbox, "calls.log");
  await mkdir(jdkBin, { recursive: true });
  await mkdir(stubBin, { recursive: true });

  const javaPath = path.join(jdkBin, "java");
  await writeFile(
    javaPath,
    `#!/bin/sh\necho 'openjdk version "${javaVersion}" 2026-10-20' >&2\n`,
  );
  await chmod(javaPath, 0o755);

  const adbPath = path.join(stubBin, "adb");
  await writeFile(
    adbPath,
    `#!/bin/sh
echo "adb $*" >> "${logPath}"
case "$*" in
  *"settings get system font_scale"*)
    printf '%s\\r\\n' "${initialFontScale}"
    ;;
esac
`,
  );
  await chmod(adbPath, 0o755);

  const countPath = path.join(sandbox, "flutter-count");
  const flutterPath = path.join(stubBin, "flutter");
  await writeFile(
    flutterPath,
    `#!/bin/sh
echo "flutter $*" >> "${logPath}"
c=0
if [ -f "${countPath}" ]; then c="$(cat "${countPath}")"; fi
c=$((c + 1))
printf '%s' "$c" > "${countPath}"
if [ "${failSecondFlutter ? "1" : "0"}" = "1" ] && [ "$c" -eq 2 ]; then
  exit 17
fi
`,
  );
  await chmod(flutterPath, 0o755);

  return { sandbox, jdkDir, stubBin, logPath };
}

test("run-a11y-device-smoke.sh는 /bin/bash(3.2 포함)에서 ANDROID_DEVICE_ID 미설정 시에도 font_scale을 1.0→2.0→원래값으로 복원한다", async () => {
  const { sandbox, jdkDir, stubBin, logPath } = await createStubSandbox({
    initialFontScale: "1.3",
  });
  try {
    const res = spawnSync("/bin/bash", [SCRIPT_PATH], {
      encoding: "utf8",
      env: {
        PATH: `${stubBin}:/usr/bin:/bin`,
        JAVA_HOME: jdkDir,
        EASYSUBWAY_DISABLE_MACOS_JAVA_HOME_LOOKUP: "1",
      },
    });
    assert.equal(res.status, 0, res.stderr);
    const lines = (await readFile(logPath, "utf8")).trim().split("\n");
    assert.deepEqual(lines, [
      "adb shell settings get system font_scale",
      "adb shell settings put system font_scale 1.0",
      "flutter test integration_test/core_screen_a11y_smoke_test.dart",
      "adb shell settings put system font_scale 2.0",
      "flutter test integration_test/core_screen_a11y_smoke_test.dart",
      "adb shell settings put system font_scale 1.3",
    ]);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("run-a11y-device-smoke.sh는 flutter test 중 실패해도 EXIT trap으로 font_scale을 원래값으로 복원하고 ANDROID_DEVICE_ID를 전달한다", async () => {
  const { sandbox, jdkDir, stubBin, logPath } = await createStubSandbox({
    initialFontScale: "1.15",
    failSecondFlutter: true,
  });
  try {
    const res = spawnSync("/bin/bash", [SCRIPT_PATH], {
      encoding: "utf8",
      env: {
        PATH: `${stubBin}:/usr/bin:/bin`,
        JAVA_HOME: jdkDir,
        ANDROID_DEVICE_ID: "RFKYA01VMQY",
        EASYSUBWAY_DISABLE_MACOS_JAVA_HOME_LOOKUP: "1",
      },
    });
    assert.equal(res.status, 17);
    const lines = (await readFile(logPath, "utf8")).trim().split("\n");
    assert.deepEqual(lines, [
      "adb -s RFKYA01VMQY shell settings get system font_scale",
      "adb -s RFKYA01VMQY shell settings put system font_scale 1.0",
      "flutter test -d RFKYA01VMQY integration_test/core_screen_a11y_smoke_test.dart",
      "adb -s RFKYA01VMQY shell settings put system font_scale 2.0",
      "flutter test -d RFKYA01VMQY integration_test/core_screen_a11y_smoke_test.dart",
      "adb -s RFKYA01VMQY shell settings put system font_scale 1.15",
    ]);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});

test("run-a11y-device-smoke.sh는 JDK 21이 아니면 즉시 Fail-Fast로 종료한다", async () => {
  const { sandbox, jdkDir, stubBin } = await createStubSandbox({
    javaVersion: "27.0.1",
  });
  try {
    const res = spawnSync("/bin/bash", [SCRIPT_PATH], {
      encoding: "utf8",
      env: {
        PATH: `${stubBin}:/usr/bin:/bin`,
        JAVA_HOME: jdkDir,
        EASYSUBWAY_DISABLE_MACOS_JAVA_HOME_LOOKUP: "1",
      },
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /JDK 21 not found/);
  } finally {
    await rm(sandbox, { recursive: true, force: true });
  }
});
