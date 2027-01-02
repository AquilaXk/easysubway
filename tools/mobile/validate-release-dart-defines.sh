#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${script_dir}/../.." && pwd)"
policy_path="${EASYSUBWAY_DATAPACK_POLICY_PATH:-${repo_root}/apps/mobile/release/datapack-manifest-acceptance-policy.json}"

validate_public_https_url() {
  local name="$1"
  local value="$2"

  if [[ -z "${value}" ]]; then
    printf '%s is required for release.\n' "${name}" >&2
    exit 1
  fi
  if [[ "${value}" != "${value//[[:space:]]/}" ]]; then
    printf '%s must not contain whitespace.\n' "${name}" >&2
    exit 1
  fi
  if [[ "${value}" != https://* ]]; then
    printf '%s must use HTTPS.\n' "${name}" >&2
    exit 1
  fi

  local remainder="${value#https://}"
  local authority="${remainder%%[/?#]*}"
  if [[ -z "${authority}" || "${authority}" == *"@"* || "${authority}" == *"["* || "${authority}" == *"]"* ]]; then
    printf '%s must include a public host.\n' "${name}" >&2
    exit 1
  fi

  local host="${authority%%:*}"
  if [[ "${authority}" == *":"* ]]; then
    local port="${authority#*:}"
    if [[ "${port}" == *":"* || ! "${port}" =~ ^[0-9]+$ ||
      "${port}" == 0* || ${#port} -gt 5 ||
      ( ${#port} -eq 5 && "${port}" > "65535" ) ]]; then
      printf '%s has an invalid port.\n' "${name}" >&2
      exit 1
    fi
  fi
  host="$(printf '%s' "${host}" | tr '[:upper:]' '[:lower:]')"
  if [[ ! "${host}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ || "${host}" != *.* || "${host}" == *".."* ]]; then
    printf '%s must include a valid public host.\n' "${name}" >&2
    exit 1
  fi
  if [[ "${host}" =~ ^[0-9.]+$ ]]; then
    printf '%s must not use an IP literal.\n' "${name}" >&2
    exit 1
  fi

  case "${host}" in
    localhost|*.localhost|127.*|0.0.0.0|*.local|example.com|*.example.com|example.org|*.example.org|example.net|*.example.net|*.example|*.invalid|*.test)
      printf '%s must use a public non-placeholder host.\n' "${name}" >&2
      exit 1
      ;;
    *) ;;
  esac
}

validate_base64url_rsa_modulus() {
  local name="$1"
  local value="$2"
  # 2048-bit RSA modulus is 256 bytes = 342 base64url chars without padding.
  if [[ -z "${value}" || ${#value} -lt 342 || ! "${value}" =~ ^[A-Za-z0-9_-]+={0,2}$ ]]; then
    printf '%s must be a valid >=2048-bit base64url RSA modulus.\n' "${name}" >&2
    exit 1
  fi
}

validate_base64url_rsa_exponent() {
  local name="$1"
  local value="$2"
  if [[ -z "${value}" || ! "${value}" =~ ^[A-Za-z0-9_-]+={0,2}$ ]]; then
    printf '%s must be a valid base64url RSA exponent.\n' "${name}" >&2
    exit 1
  fi
}

read_policy_minimum_release_sequence() {
  if [[ ! -f "${policy_path}" ]]; then
    printf 'Datapack manifest acceptance policy file is missing: %s\n' "${policy_path}" >&2
    exit 1
  fi
  if ! grep -Eq '"rejectLegacyEnvelopeWhenSigningKeyInjected"[[:space:]]*:[[:space:]]*true' "${policy_path}"; then
    printf 'Datapack manifest acceptance policy must enforce rejectLegacyEnvelopeWhenSigningKeyInjected=true.\n' >&2
    exit 1
  fi
  local seq
  seq="$(sed -nE 's/.*"minimumReleaseSequence"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' "${policy_path}" | head -n 1)"
  if [[ -z "${seq}" || ! "${seq}" =~ ^[1-9][0-9]*$ ]]; then
    printf 'Datapack manifest acceptance policy minimumReleaseSequence must be a positive integer.\n' >&2
    exit 1
  fi
  printf '%s' "${seq}"
}

api_base_url=""
api_base_url_seen=false
play_integrity_cloud_project_number=""
play_integrity_cloud_project_number_seen=false
kakao_map_native_app_key=""
kakao_map_native_app_key_seen=false
data_pack_base_url=""
data_pack_base_url_seen=false
datapack_signing_key_n=""
datapack_signing_key_n_seen=false
datapack_signing_key_e=""
datapack_signing_key_e_seen=false
datapack_signing_key_id="production-v1"
datapack_signing_key_id_seen=false
datapack_next_signing_key_n=""
datapack_next_signing_key_n_seen=false
datapack_next_signing_key_e=""
datapack_next_signing_key_e_seen=false
datapack_next_signing_key_id=""
datapack_next_signing_key_id_seen=false
datapack_channel=""
datapack_channel_seen=false
datapack_min_seq=""
datapack_min_seq_seen=false

for arg in "$@"; do
  case "${arg}" in
    --dart-define=EASYSUBWAY_DEMO_HOME_DATA=true|--dart-define=EASYSUBWAY_DEMO_HOME_DATA=True|--dart-define=EASYSUBWAY_DEMO_HOME_DATA=TRUE)
      printf 'EASYSUBWAY_DEMO_HOME_DATA is not allowed in release.\n' >&2
      exit 1
      ;;
    --dart-define=EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED=*)
      printf 'EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED is retired; Journey V3 is the sole routing transport.\n' >&2
      exit 1
      ;;
    --dart-define=EASYSUBWAY_API_BASE_URL=*)
      if [[ "${api_base_url_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_API_BASE_URL must be defined exactly once.\n' >&2
        exit 1
      fi
      api_base_url_seen=true
      api_base_url="${arg#--dart-define=EASYSUBWAY_API_BASE_URL=}"
      ;;
    --dart-define=EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=*)
      if [[ "${play_integrity_cloud_project_number_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER must be defined exactly once.\n' >&2
        exit 1
      fi
      play_integrity_cloud_project_number_seen=true
      play_integrity_cloud_project_number="${arg#--dart-define=EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=}"
      ;;
    --dart-define=EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY=*)
      if [[ "${kakao_map_native_app_key_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY must be defined exactly once.\n' >&2
        exit 1
      fi
      kakao_map_native_app_key_seen=true
      kakao_map_native_app_key="${arg#--dart-define=EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY=}"
      ;;
    --dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=*)
      if [[ "${data_pack_base_url_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATA_PACK_BASE_URL must be defined exactly once.\n' >&2
        exit 1
      fi
      data_pack_base_url_seen=true
      data_pack_base_url="${arg#--dart-define=EASYSUBWAY_DATA_PACK_BASE_URL=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=*)
      if [[ "${datapack_signing_key_n_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_signing_key_n_seen=true
      datapack_signing_key_n="${arg#--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=*)
      if [[ "${datapack_signing_key_e_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_signing_key_e_seen=true
      datapack_signing_key_e="${arg#--dart-define=EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_SIGNING_KEY_ID=*)
      if [[ "${datapack_signing_key_id_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_SIGNING_KEY_ID must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_signing_key_id_seen=true
      datapack_signing_key_id="${arg#--dart-define=EASYSUBWAY_DATAPACK_SIGNING_KEY_ID=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N=*)
      if [[ "${datapack_next_signing_key_n_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_next_signing_key_n_seen=true
      datapack_next_signing_key_n="${arg#--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E=*)
      if [[ "${datapack_next_signing_key_e_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_next_signing_key_e_seen=true
      datapack_next_signing_key_e="${arg#--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID=*)
      if [[ "${datapack_next_signing_key_id_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_next_signing_key_id_seen=true
      datapack_next_signing_key_id="${arg#--dart-define=EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_CHANNEL=*)
      if [[ "${datapack_channel_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_CHANNEL must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_channel_seen=true
      datapack_channel="${arg#--dart-define=EASYSUBWAY_DATAPACK_CHANNEL=}"
      ;;
    --dart-define=EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE=*)
      if [[ "${datapack_min_seq_seen}" == "true" ]]; then
        printf 'EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE must be defined exactly once.\n' >&2
        exit 1
      fi
      datapack_min_seq_seen=true
      datapack_min_seq="${arg#--dart-define=EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE=}"
      ;;
  esac
done

policy_min_seq="$(read_policy_minimum_release_sequence)"

if [[ "${datapack_min_seq_seen}" == "true" ]]; then
  if [[ ! "${datapack_min_seq}" =~ ^[1-9][0-9]*$ || "${datapack_min_seq}" -lt "${policy_min_seq}" ]]; then
    printf 'EASYSUBWAY_DATAPACK_MINIMUM_RELEASE_SEQUENCE must be an integer >= %s.\n' "${policy_min_seq}" >&2
    exit 1
  fi
fi

if [[ "${play_integrity_cloud_project_number_seen}" == "true" &&
  ! "${play_integrity_cloud_project_number}" =~ ^[1-9][0-9]*$ ]]; then
  printf 'EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER must be a positive integer for Journey V3 Play Integrity attestation.\n' >&2
  exit 1
fi

if [[ "${api_base_url_seen}" != "true" || -z "${api_base_url}" ]]; then
  printf 'EASYSUBWAY_API_BASE_URL is required for release.\n' >&2
  exit 1
fi
if [[ "${kakao_map_native_app_key_seen}" != "true" || -z "${kakao_map_native_app_key}" ]]; then
  printf 'EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY is required for release.\n' >&2
  exit 1
fi
if [[ "${kakao_map_native_app_key}" != "${kakao_map_native_app_key//[[:space:]]/}" ]]; then
  printf 'EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY must not contain whitespace.\n' >&2
  exit 1
fi
validate_public_https_url "EASYSUBWAY_API_BASE_URL" "${api_base_url}"

any_datapack_define_seen=false
if [[ "${data_pack_base_url_seen}" == "true" ||
  "${datapack_signing_key_n_seen}" == "true" ||
  "${datapack_signing_key_e_seen}" == "true" ||
  "${datapack_signing_key_id_seen}" == "true" ||
  "${datapack_next_signing_key_n_seen}" == "true" ||
  "${datapack_next_signing_key_e_seen}" == "true" ||
  "${datapack_next_signing_key_id_seen}" == "true" ||
  "${datapack_channel_seen}" == "true" ]]; then
  any_datapack_define_seen=true
fi

if [[ "${any_datapack_define_seen}" == "true" ]]; then
  validate_public_https_url "EASYSUBWAY_DATA_PACK_BASE_URL" "${data_pack_base_url}"
  validate_base64url_rsa_modulus "EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_N" "${datapack_signing_key_n}"
  validate_base64url_rsa_exponent "EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_E" "${datapack_signing_key_e}"

  if [[ "${datapack_signing_key_id_seen}" == "true" ]]; then
    if [[ -z "${datapack_signing_key_id}" || "${datapack_signing_key_id}" != "${datapack_signing_key_id//[[:space:]]/}" ]]; then
      printf 'EASYSUBWAY_DATAPACK_SIGNING_KEY_ID must be non-empty without whitespace.\n' >&2
      exit 1
    fi
  fi

  if [[ "${datapack_channel_seen}" == "true" && "${datapack_channel}" != "production" ]]; then
    printf 'EASYSUBWAY_DATAPACK_CHANNEL must be production in release builds.\n' >&2
    exit 1
  fi

  if [[ -n "${datapack_next_signing_key_n}" || -n "${datapack_next_signing_key_e}" || -n "${datapack_next_signing_key_id}" ]]; then
    validate_base64url_rsa_modulus "EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_N" "${datapack_next_signing_key_n}"
    validate_base64url_rsa_exponent "EASYSUBWAY_DATAPACK_NEXT_SIGNING_PUBLIC_KEY_E" "${datapack_next_signing_key_e}"
    if [[ -z "${datapack_next_signing_key_id}" || "${datapack_next_signing_key_id}" != "${datapack_next_signing_key_id//[[:space:]]/}" ]]; then
      printf 'EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID must be non-empty without whitespace.\n' >&2
      exit 1
    fi
    if [[ "${datapack_next_signing_key_id}" == "${datapack_signing_key_id}" ]]; then
      printf 'EASYSUBWAY_DATAPACK_NEXT_SIGNING_KEY_ID must differ from EASYSUBWAY_DATAPACK_SIGNING_KEY_ID.\n' >&2
      exit 1
    fi
  fi
fi
