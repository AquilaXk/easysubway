#!/usr/bin/env bash
# Android 에뮬레이터 lane 어댑터. 공통 흐름(영수증·재시도·단계)은 native-drive-common.sh가 맡고,
# 여기에는 adb로 기기를 다루는 부분만 둔다. 글꼴 배율은 `adb shell settings put system font_scale`로 설정한다.
# apps/mobile을 작업 디렉터리로 호출한다.
# shellcheck disable=SC2034 # lane은 공통 흐름이 영수증에 쓴다.
lane="${NATIVE_LANE:-android-native}"
evidence="${EVIDENCE_DIR:-${RUNNER_TEMP:?RUNNER_TEMP가 필요합니다}/mobile-native-android}"
# shellcheck source=native-drive-common.sh
source "$(dirname "${BASH_SOURCE[0]}")/native-drive-common.sh"

# 첫 drive가 만드는 디버그 APK. 나머지 배율의 drive가 재사용한다.
app_binary="${APP_BINARY:-build/app/outputs/flutter-apk/app-debug.apk}"
device="emulator-5554"
device_wait_seconds="${DEVICE_WAIT_SECONDS:-60}"
failure_wait_seconds="${FAILURE_WAIT_SECONDS:-15}"
boot_poll_limit="${BOOT_POLL_LIMIT:-60}"
boot_poll_interval_seconds="${BOOT_POLL_INTERVAL_SECONDS:-2}"

# API 35(Linux 6.6) 게스트의 virtio-vsock order-5 연속 페이지 할당 실패로 인한 adbd transport 단절을 막기 위한 VM 튜닝.
# 향후 게스트 커널이 paged vsock skb를 포함한 Linux 6.12+로 올라가면 guest-memory.log의 uname -r로 확인 후 제거한다.
vm_tuning_min_sdk=30
vm_tuning_required_sdk=35
vm_compaction_proactiveness=100
vm_min_free_kbytes=131072
guest_vm_tuning_enabled=0
guest_root_mode=""

reason_adb_offline="adb_offline"
reason_device_not_found="device_not_found"
reason_install_failed="install_failed"
reason_guest_vm_tuning_failed="guest_vm_tuning_failed"

# adb 연결과 sys.boot_completed를 함께 확인한다.
platform_await_device() {
  timeout "${device_wait_seconds}" adb -s "${device}" wait-for-device || return 1
  local poll
  for ((poll = 0; poll < boot_poll_limit; poll++)); do
    [ "$(adb -s "${device}" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] && return 0
    sleep "${boot_poll_interval_seconds}"
  done
  return 1
}

guest_root_shell() {
  local cmd="$1"
  case "${guest_root_mode}" in
    direct) adb -s "${device}" shell "${cmd}" ;;
    su0) adb -s "${device}" shell "su 0 sh -c '${cmd}'" ;;
    *) return 1 ;;
  esac
}

fallback_adb_root() {
  local uid attempt
  adb -s "${device}" root >/dev/null 2>&1 || return 1
  for ((attempt = 0; attempt < 5; attempt++)); do
    timeout "${device_wait_seconds}" adb -s "${device}" wait-for-device >/dev/null 2>&1 || return 1
    uid="$(adb -s "${device}" shell 'id -u' 2>/dev/null | tr -d '\r')"
    if [ "${uid}" = "0" ]; then
      guest_root_mode="direct"
      return 0
    fi
    sleep 1
  done
  return 1
}

# 게스트 root 실행 경로를 정한다. adbd 재시작을 피하기 위해 현재 uid=0 → su 0 → adb root 순으로 확인한다.
resolve_guest_root() {
  local uid
  if uid="$(adb -s "${device}" shell 'id -u' 2>/dev/null | tr -d '\r')" && [ "${uid}" = "0" ]; then
    guest_root_mode="direct"
    return 0
  fi
  if uid="$(adb -s "${device}" shell "su 0 sh -c 'id -u'" 2>/dev/null | tr -d '\r')" && [ "${uid}" = "0" ]; then
    guest_root_mode="su0"
    return 0
  fi
  if fallback_adb_root; then
    return 0
  fi
  guest_root_mode=""
  return 1
}

probe_guest_vm_compaction_support() {
  local out
  out="$(guest_root_shell 'if [ -e /proc/sys/vm/compaction_proactiveness ]; then echo supported; else echo unsupported; fi' 2>/dev/null)" || return 1
  printf '%s\n' "${out}" | tr -d '\r'
}

apply_guest_vm_tuning_values() {
  guest_root_shell "echo ${vm_compaction_proactiveness} > /proc/sys/vm/compaction_proactiveness && echo ${vm_min_free_kbytes} > /proc/sys/vm/min_free_kbytes && echo 1 > /proc/sys/vm/compact_memory" >/dev/null 2>&1
}

verify_guest_vm_tuning() {
  local raw observed expected
  expected="${vm_compaction_proactiveness} ${vm_min_free_kbytes}"
  raw="$(guest_root_shell 'cat /proc/sys/vm/compaction_proactiveness /proc/sys/vm/min_free_kbytes' 2>/dev/null)" || {
    echo "게스트 VM 튜닝 read-back 명령 실행 실패" >&2
    return 1
  }
  observed="$(printf '%s\n' "${raw}" | tr -d '\r' | paste -sd ' ' -)"
  if [ "${observed}" != "${expected}" ]; then
    echo "게스트 VM 튜닝 read-back 불일치: expected='${expected}', observed='${observed}'" >&2
    return 1
  fi
  return 0
}

guest_compact_memory() {
  [ "${guest_vm_tuning_enabled}" -eq 1 ] || return 0
  guest_root_shell 'echo 1 > /proc/sys/vm/compact_memory' >/dev/null 2>&1
}

collect_guest_memory_snapshot() {
  local phase="$1"
  {
    printf '=== %s (%s) ===\n' "${phase}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    printf '%s\n' "--- uname -r ---"
    adb -s "${device}" shell uname -r 2>&1 | tr -d '\r' || true
    printf '%s\n' "--- /proc/buddyinfo ---"
    if [ -n "${guest_root_mode}" ]; then
      guest_root_shell 'cat /proc/buddyinfo' 2>&1 | tr -d '\r' || true
    else
      adb -s "${device}" shell cat /proc/buddyinfo 2>&1 | tr -d '\r' || true
    fi
    printf '%s\n' "--- /proc/meminfo ---"
    adb -s "${device}" shell cat /proc/meminfo 2>&1 | tr -d '\r' || true
    printf '\n'
  } >> "${evidence}/guest-memory.log" || true
}

# API 30 미만(예: API 28, Linux 4.x)이나 compaction_proactiveness 미지원 구형 커널은 건너뛴다.
# API 35 및 지원 게스트에서는 튜닝 적용과 read-back 일치까지 fail-closed로 검증한다.
platform_prepare_device() {
  local sdk probe
  sdk="$(adb -s "${device}" shell getprop ro.build.version.sdk 2>/dev/null | tr -d '\r')"
  if ! [[ "${sdk}" =~ ^[0-9]+$ ]]; then
    echo "게스트 Android SDK 버전을 확인하지 못했습니다: '${sdk}'" >&2
    fail "${NATIVE_TARGETS}" boot "${reason_guest_vm_tuning_failed}"
  fi
  if [ "${sdk}" -lt "${vm_tuning_min_sdk}" ]; then
    echo "::notice::Android API ${sdk} 게스트는 VM 압축 튜닝 대상(API ${vm_tuning_min_sdk}+)이 아니므로 건너뜁니다."
    guest_vm_tuning_enabled=0
    collect_guest_memory_snapshot "post-boot"
    return 0
  fi
  if ! resolve_guest_root; then
    echo "Android API ${sdk} 게스트에서 root 권한(su 0 / adb root)을 확보하지 못했습니다." >&2
    fail "${NATIVE_TARGETS}" boot "${reason_guest_vm_tuning_failed}"
  fi
  probe="$(probe_guest_vm_compaction_support)" || probe=""
  if [ "${probe}" != "supported" ] && [ "${guest_root_mode}" = "su0" ]; then
    if fallback_adb_root; then
      probe="$(probe_guest_vm_compaction_support)" || probe=""
    fi
  fi
  if [ "${probe}" = "unsupported" ] && [ "${sdk}" -lt "${vm_tuning_required_sdk}" ]; then
    echo "::notice::Android API ${sdk} 게스트에 /proc/sys/vm/compaction_proactiveness가 없어 VM 튜닝을 건너뜁니다."
    guest_vm_tuning_enabled=0
    collect_guest_memory_snapshot "post-boot"
    return 0
  fi
  if [ "${probe}" != "supported" ]; then
    echo "Android API ${sdk} 게스트의 VM 튜닝 경로(/proc/sys/vm/compaction_proactiveness) 확인 실패: '${probe}'" >&2
    fail "${NATIVE_TARGETS}" boot "${reason_guest_vm_tuning_failed}"
  fi
  if ! apply_guest_vm_tuning_values; then
    if [ "${guest_root_mode}" != "su0" ] || ! fallback_adb_root || ! apply_guest_vm_tuning_values; then
      echo "Android API ${sdk} 게스트 VM 튜닝 적용에 실패했습니다." >&2
      fail "${NATIVE_TARGETS}" boot "${reason_guest_vm_tuning_failed}"
    fi
  fi
  if ! verify_guest_vm_tuning; then
    fail "${NATIVE_TARGETS}" boot "${reason_guest_vm_tuning_failed}"
  fi
  guest_vm_tuning_enabled=1
  echo "::notice::Android API ${sdk} 게스트 VM 튜닝 적용 완료 (${guest_root_mode}): compaction_proactiveness=${vm_compaction_proactiveness}, min_free_kbytes=${vm_min_free_kbytes}"
  collect_guest_memory_snapshot "post-boot"
}

platform_before_scale_drive() {
  local scale="$1" label="$2"
  [ "${guest_vm_tuning_enabled}" -eq 1 ] || return 0
  if ! guest_compact_memory; then
    echo "배율 ${scale} 전환 전 게스트 메모리 재압축에 실패했습니다." >&2
    fail "${label}" boot "${reason_guest_vm_tuning_failed}"
  fi
}

platform_verify_after_drives() {
  [ "${guest_vm_tuning_enabled}" -eq 1 ] || return 0
  if ! verify_guest_vm_tuning; then
    fail "${NATIVE_TARGETS}" drive "${reason_guest_vm_tuning_failed}"
  fi
}

platform_set_font_scale() {
  adb -s "${device}" shell settings put system font_scale "$1"
}

platform_drive() {
  timeout "${drive_timeout_seconds}s" flutter drive "--driver=${driver}" "--target=${entrypoint}" ${drive_reuse_args[@]+"${drive_reuse_args[@]}"} -d "${device}" --no-dds
}

platform_collect_failure_log() {
  timeout "${failure_wait_seconds}" adb -s "${device}" wait-for-device >/dev/null 2>&1 || true
  adb -s "${device}" logcat -d -b crash > "${evidence}/adb-crash.log" 2>&1 || true
  adb -s "${device}" logcat -d -t 500 > "${evidence}/adb-logcat.log" 2>&1 || true
  collect_guest_memory_snapshot "failure"
  adb -s "${device}" exec-out screencap -p > "${evidence}/failure-screen.png" 2>/dev/null || rm -f "${evidence}/failure-screen.png"
  [ -s "${evidence}/failure-screen.png" ] || rm -f "${evidence}/failure-screen.png"
}

platform_recover() {
  adb reconnect offline || true
  if [ "${guest_vm_tuning_enabled}" -eq 1 ]; then
    if timeout "${device_wait_seconds}" adb -s "${device}" wait-for-device >/dev/null 2>&1; then
      guest_compact_memory || true
    fi
  fi
}

platform_infra_reason() {
  local log="$1"
  if grep -Eq 'device offline' "${log}"; then
    echo "${reason_adb_offline}"
  elif grep -Eq "device '[^']*' not found|no devices/emulators found|device not found" "${log}"; then
    echo "${reason_device_not_found}"
  elif grep -Eq 'INSTALL_FAILED' "${log}"; then
    echo "${reason_install_failed}"
  fi
}

run_native_drive
