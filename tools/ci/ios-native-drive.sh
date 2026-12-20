#!/usr/bin/env bash
# iOS 시뮬레이터 lane 어댑터. 공통 흐름(영수증·재시도·단계)은 native-drive-common.sh가 맡고,
# 여기에는 simctl로 시뮬레이터를 다루는 부분만 둔다. 글꼴 배율은 iOS 동적 글꼴 크기를
# `xcrun simctl ui <기기> content_size <범주>`로 설정하고, 설정값을 다시 읽어 확인한다.
# 배율은 Flutter가 iOS에서 읽는 본문 스타일 배율이다: large 1.0, 최대 접근성 크기 AX5 53/17=3.1176.
# apps/mobile을 작업 디렉터리로 호출한다.
# shellcheck disable=SC2034 # lane은 공통 흐름이 영수증에 쓴다.
lane="${NATIVE_LANE:-ios-native}"
evidence="${EVIDENCE_DIR:-${RUNNER_TEMP:?RUNNER_TEMP가 필요합니다}/mobile-native-ios}"
# shellcheck source=native-drive-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/native-drive-common.sh"

# 첫 drive가 만드는 시뮬레이터용 앱. 나머지 배율이나 구버전 런타임의 drive가 재사용한다.
app_binary="${APP_BINARY:-build/ios/iphonesimulator/Runner.app}"
simulator="${IOS_SIMULATOR:-}"
simulator_runtime_major="${IOS_SIMULATOR_RUNTIME_MAJOR:-}"
simulator_device_name="${IOS_SIMULATOR_DEVICE_NAME:-iPhone 16 Pro}"
shutdown_before_boot="${IOS_SHUTDOWN_SIMULATOR:-}"
diagnostic_reports_dir="${IOS_DIAGNOSTIC_REPORTS_DIR:-${HOME}/Library/Logs/DiagnosticReports}"
if [ -z "${simulator}" ] && [ -z "${simulator_runtime_major}" ]; then
  simulator="iPhone 17 Pro"
fi
simulator_boot_timeout_seconds="${SIMULATOR_BOOT_TIMEOUT_SECONDS:-300}"

reason_simulator_unavailable="simulator_unavailable"
reason_runtime_not_found="runtime_not_found"

# perl alarm은 macOS 러너에 기본으로 있는 timeout 대용이다. 시간이 지나면 SIGALRM(종료 코드 142)으로 끝난다.
with_timeout() { perl -e 'alarm shift; exec @ARGV' "$@"; }

# 배율 → iOS 동적 글꼴 크기 범주. 표에 없는 배율은 설정하지 않고 실패한다.
# 3.12는 AX5 배율 53/17=3.1176을 소수 둘째 자리로 줄인 값이며 스모크 테스트의 허용 오차(0.01) 안이다.
# 정본은 apps/mobile/test/support/ios_text_scale.dart의 iosAx5TextScale이고, 계약 테스트가 둘의 일치를 확인한다.
content_size_for_scale() {
  case "$1" in
    1.0) echo "large" ;;
    3.12) echo "accessibility-extra-extra-extra-large" ;;
  esac
}

# 지정한 iOS 메이저 버전(예: 18)에 해당하는 사용 가능 런타임 중 가장 낮은 마이너 버전(예: 18.5)에서
# 대상 기기(우선 simulator_device_name, 없으면 첫 iPhone)의 UDID를 찾는다.
resolve_simulator_for_runtime() {
  local resolved runtime name udid
  resolved="$(
    xcrun simctl list devices available --json 2>/dev/null | jq -r \
      --arg major "${simulator_runtime_major}" \
      --arg name "${simulator_device_name}" '
      .devices
      | to_entries
      | map(select(.key | test("^com\\.apple\\.CoreSimulator\\.SimRuntime\\.iOS-" + $major + "-[0-9]+$")))
      | sort_by(.key | capture("iOS-(?<maj>[0-9]+)-(?<min>[0-9]+)$") | [(.maj | tonumber), (.min | tonumber)])
      | first
      | select(. != null)
      | . as $rt
      | (($rt.value | map(select(.isAvailable == true and .name == $name)) | first)
         // ($rt.value | map(select(.isAvailable == true and (.name | startswith("iPhone")))) | first))
      | select(. != null)
      | "\($rt.key)|\(.name)|\(.udid)"
    '
  )" || return 1
  [ -n "${resolved}" ] || return 1
  IFS='|' read -r runtime name udid <<< "${resolved}"
  [ -n "${udid}" ] || return 1
  simulator="${udid}"
  echo "::notice::iOS 구버전 시뮬레이터 선택: ${runtime} / ${name} (${udid})"
}

# bootstatus -b는 꺼진 시뮬레이터를 부팅하고 부팅이 끝날 때까지 기다린다.
# pre-boot 단계와 부팅 경합이 겹치면 CoreSimulator가 이미 Booted 상태라는 405 오류로 종료할 수 있어,
# 타임아웃이 아닌 "already Booted" 오류에 한해 -b 없이 부팅 완료 상태만 fail-closed로 다시 확인한다.
platform_await_device() {
  if [ -n "${shutdown_before_boot}" ]; then
    xcrun simctl shutdown "${shutdown_before_boot}" > /dev/null 2>&1 || true
    shutdown_before_boot=""
  fi
  if [ -z "${simulator}" ] && [ -n "${simulator_runtime_major}" ]; then
    if ! resolve_simulator_for_runtime; then
      echo "iOS ${simulator_runtime_major}.x 시뮬레이터 런타임을 찾지 못했습니다." >&2
      fail "${NATIVE_TARGETS}" boot "${reason_runtime_not_found}"
    fi
  fi
  local boot_output status=0
  boot_output="$(with_timeout "${simulator_boot_timeout_seconds}" xcrun simctl bootstatus "${simulator}" -b 2>&1 >/dev/null)" || status=$?
  [ "${status}" -eq 0 ] && return 0
  [ -n "${boot_output}" ] && printf '%s\n' "${boot_output}" >&2
  if ! is_timeout_exit "${status}" && printf '%s\n' "${boot_output}" | grep -Fq 'Unable to boot device in current state: Booted'; then
    with_timeout "${simulator_boot_timeout_seconds}" xcrun simctl bootstatus "${simulator}" > /dev/null
    return $?
  fi
  return "${status}"
}

platform_set_font_scale() {
  local category
  category="$(content_size_for_scale "$1")"
  if [ -z "${category}" ]; then
    echo "지원하지 않는 iOS 글꼴 배율: $1"
    return 1
  fi
  xcrun simctl ui "${simulator}" content_size "${category}" || return 1
  [ "$(xcrun simctl ui "${simulator}" content_size)" = "${category}" ]
}

platform_drive() {
  with_timeout "${drive_timeout_seconds}" flutter drive "--driver=${driver}" "--target=${entrypoint}" ${drive_reuse_args[@]+"${drive_reuse_args[@]}"} -d "${simulator}" --no-dds
}

collect_ios_crash_reports() {
  : > "${evidence}/ios-crash.log"
  [ -d "${diagnostic_reports_dir}" ] || return 0
  local report count=0
  while IFS= read -r report; do
    [ -f "${report}" ] || continue
    count=$((count + 1))
    [ "${count}" -le 3 ] || break
    printf '=== %s ===\n' "$(basename "${report}")" >> "${evidence}/ios-crash.log"
    tail -n 200 "${report}" >> "${evidence}/ios-crash.log" 2>&1 || true
    printf '\n' >> "${evidence}/ios-crash.log"
  done < <(find "${diagnostic_reports_dir}" -maxdepth 1 -type f \( -name 'Runner*.ips' -o -name 'Runner*.crash' \) -mmin -60 2>/dev/null | sort -r)
}

platform_collect_failure_log() {
  if [ -n "${simulator}" ]; then
    xcrun simctl spawn "${simulator}" log show --last 5m --style compact > "${evidence}/simulator.log" 2>&1 || true
    xcrun simctl io "${simulator}" screenshot "${evidence}/failure-screen.png" >/dev/null 2>&1 || true
    [ -s "${evidence}/failure-screen.png" ] || rm -f "${evidence}/failure-screen.png"
  else
    xcrun simctl list runtimes > "${evidence}/simulator.log" 2>&1 || true
  fi
  collect_ios_crash_reports
}

# 시뮬레이터를 끄면 다음 platform_await_device가 다시 부팅한다.
platform_recover() {
  xcrun simctl shutdown "${simulator}" || true
}

platform_infra_reason() {
  if grep -Eq 'CoreSimulatorService connection (became invalid|interrupted)|Unable to boot device|Unable to lookup in current state' "$1"; then
    echo "${reason_simulator_unavailable}"
  fi
}

run_native_drive
