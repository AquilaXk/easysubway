#!/usr/bin/env bash
# Android 외부 Maven 레지스트리(devrepo.kakao.com) 아티팩트 사전 점검.
# - 잠긴 아티팩트(.pom 및 .aar)가 저장소 로컬 Maven 미러에 vendoring되어 있으면 원격 프로브를 건너뛴다.
# - 로컬 미러가 없고 Gradle 모듈 캐시에도 있으면 원격 프로브를 건너뛴다.
# - 둘 다 없을 때만 잠긴 버전의 POM HEAD 요청으로 빠르게 도달성을 확인하고,
#   도달 불가 시 NDK 설치·에뮬레이터 기동·Gradle 타임아웃 전에 즉시 실패 원인을 드러낸다.
set -euo pipefail

lockfile="${ANDROID_GRADLE_LOCKFILE:-apps/mobile/android/app/gradle.lockfile}"
local_maven_root="${ANDROID_LOCAL_MAVEN_ROOT:-apps/mobile/android/local-maven}"
gradle_user_home="${GRADLE_USER_HOME:-${HOME}/.gradle}"
registry_base_url="${ANDROID_EXTERNAL_MAVEN_BASE_URL:-https://devrepo.kakao.com/nexus/repository/kakaomap-releases}"
# 임의(휴리스틱) 실패 조기 차단 상한: Gradle 기본 타임아웃(~6분) 대신 15초 내 외부 연결 불가 판정.
connect_timeout_seconds="${MAVEN_PREFLIGHT_CONNECT_TIMEOUT_SECONDS:-10}"
max_time_seconds="${MAVEN_PREFLIGHT_MAX_TIME_SECONDS:-15}"
receipt_path="${EVIDENCE_RECEIPT_PATH:-}"
lane="${NATIVE_LANE:-android-native}"

record_preflight_receipt() {
  local reason="$1"
  if [ -n "${receipt_path}" ] && [ -f "${receipt_path}" ] && grep -q '"status":"PENDING"' "${receipt_path}"; then
    printf '{"schemaVersion":1,"lane":"%s","status":"FAIL","target":"gradle","step":"preflight","reason":"%s"}\n' "${lane}" "${reason}" > "${receipt_path}"
  fi
}

fail_preflight() {
  local reason="$1" message="$2"
  record_preflight_receipt "${reason}"
  echo "::error::${message}" >&2
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    echo "- Android external Maven preflight: FAIL (${reason}) — ${message}" >> "${GITHUB_STEP_SUMMARY}"
  fi
  exit 1
}

if [ ! -f "${lockfile}" ]; then
  fail_preflight "lockfile_missing" "Android Gradle lockfile not found: ${lockfile}"
fi

locked_versions=()
while IFS= read -r ver; do
  [ -n "${ver}" ] && locked_versions+=("${ver}")
done < <(
  awk -F'=' '/^com\.kakao\.maps\.open:android:/ { sub(/^com\.kakao\.maps\.open:android:/, "", $1); print $1 }' "${lockfile}" | sort -u
)

if [ "${#locked_versions[@]}" -ne 1 ]; then
  fail_preflight "lockfile_invalid" "Expected exactly 1 locked com.kakao.maps.open:android version in ${lockfile}, found ${#locked_versions[@]}."
fi

version="${locked_versions[0]}"
if ! [[ "${version}" =~ ^[0-9A-Za-z._-]+$ ]]; then
  fail_preflight "lockfile_invalid" "Invalid locked com.kakao.maps.open:android version: ${version}"
fi

local_artifact_dir="${local_maven_root}/com/kakao/maps/open/android/${version}"
if [ -s "${local_artifact_dir}/android-${version}.pom" ] && [ -s "${local_artifact_dir}/android-${version}.aar" ]; then
  echo "::notice::com.kakao.maps.open:android:${version} is vendored in ${local_maven_root}; skipping remote devrepo.kakao.com probe."
  exit 0
fi

cache_dir="${gradle_user_home}/caches/modules-2/files-2.1/com.kakao.maps.open/android/${version}"
pom_cached=""
aar_cached=""
if [ -d "${cache_dir}" ]; then
  pom_cached="$(find "${cache_dir}" -maxdepth 3 -type f -name "android-${version}.pom" 2>/dev/null || true)"
  aar_cached="$(find "${cache_dir}" -maxdepth 3 -type f -name "android-${version}.aar" 2>/dev/null || true)"
fi

if [ -n "${pom_cached}" ] && [ -n "${aar_cached}" ]; then
  echo "::notice::com.kakao.maps.open:android:${version} already cached in ${cache_dir}; skipping remote devrepo.kakao.com probe."
  exit 0
fi

pom_url="${registry_base_url%/}/com/kakao/maps/open/android/${version}/android-${version}.pom"
curl_err="$(mktemp)"
trap 'rm -f "${curl_err}"' EXIT

if curl --fail --silent --show-error --head \
  --connect-timeout "${connect_timeout_seconds}" \
  --max-time "${max_time_seconds}" \
  "${pom_url}" > /dev/null 2>"${curl_err}"; then
  echo "::notice::External Android Maven registry reachable (${pom_url}) on cold Gradle cache."
  exit 0
fi

err_detail="$(tr '\r\n' ' ' < "${curl_err}" | sed -E 's/[[:space:]]+/ /g; s/^ //; s/ $//')"
fail_preflight \
  "external_maven_unreachable" \
  "External Android Maven registry unreachable (devrepo.kakao.com:443) for uncached com.kakao.maps.open:android:${version} (${pom_url}). Gradle cache miss forced remote fetch and this runner could not connect: ${err_detail:-curl failed}"
