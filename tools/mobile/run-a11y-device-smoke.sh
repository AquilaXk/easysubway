#!/usr/bin/env bash
# Android 실기기·에뮬레이터 접근성 스모크 진입점.
# JDK 21을 자동 탐색해 AGP jlink 버전 불일치를 막고, 종료 시 font_scale을 원래 값(또는 1.0)으로 항상 복원한다.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
MOBILE_DIR="${REPO_ROOT}/apps/mobile"

resolve_jdk21() {
  if [[ -n "${JAVA_HOME:-}" && -x "${JAVA_HOME}/bin/java" ]]; then
    if "${JAVA_HOME}/bin/java" -version 2>&1 | grep -q 'version "21\.'; then
      printf '%s\n' "${JAVA_HOME}"
      return 0
    fi
  fi
  if [[ -z "${EASYSUBWAY_DISABLE_MACOS_JAVA_HOME_LOOKUP:-}" && -x "/usr/libexec/java_home" ]]; then
    local discovered=""
    if discovered="$(/usr/libexec/java_home -v 21 2>/dev/null)" && [[ -n "${discovered}" ]]; then
      printf '%s\n' "${discovered}"
      return 0
    fi
  fi
  echo "JDK 21 not found. Set JAVA_HOME to JDK 21 matching .tool-versions (temurin-21.0.13.1)." >&2
  return 1
}

JAVA_HOME="$(resolve_jdk21)"
export JAVA_HOME
export PATH="${JAVA_HOME}/bin:${PATH}"

command -v adb >/dev/null 2>&1 || { echo "adb not found in PATH." >&2; exit 1; }
command -v flutter >/dev/null 2>&1 || { echo "flutter not found in PATH." >&2; exit 1; }

DEVICE_ID="${ANDROID_DEVICE_ID:-}"
ADB_ARGS=()
FLUTTER_DEVICE_ARGS=()
if [[ -n "${DEVICE_ID}" ]]; then
  ADB_ARGS=(-s "${DEVICE_ID}")
  FLUTTER_DEVICE_ARGS=(-d "${DEVICE_ID}")
fi

ORIGINAL_FONT_SCALE="$(adb ${ADB_ARGS[@]+"${ADB_ARGS[@]}"} shell settings get system font_scale 2>/dev/null | tr -d '\r\n' || true)"
if [[ ! "${ORIGINAL_FONT_SCALE}" =~ ^[0-9]+(\.[0-9]+)?$ ]]; then
  ORIGINAL_FONT_SCALE="1.0"
fi

restore_font_scale() {
  adb ${ADB_ARGS[@]+"${ADB_ARGS[@]}"} shell settings put system font_scale "${ORIGINAL_FONT_SCALE}" >/dev/null 2>&1 || true
}
trap restore_font_scale EXIT

cd "${MOBILE_DIR}"

echo "[a11y] Running integration_test/core_screen_a11y_smoke_test.dart at font_scale=1.0"
adb ${ADB_ARGS[@]+"${ADB_ARGS[@]}"} shell settings put system font_scale 1.0
flutter test ${FLUTTER_DEVICE_ARGS[@]+"${FLUTTER_DEVICE_ARGS[@]}"} integration_test/core_screen_a11y_smoke_test.dart

echo "[a11y] Running integration_test/core_screen_a11y_smoke_test.dart at font_scale=2.0"
adb ${ADB_ARGS[@]+"${ADB_ARGS[@]}"} shell settings put system font_scale 2.0
flutter test ${FLUTTER_DEVICE_ARGS[@]+"${FLUTTER_DEVICE_ARGS[@]}"} integration_test/core_screen_a11y_smoke_test.dart
