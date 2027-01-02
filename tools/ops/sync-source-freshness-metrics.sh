#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 원천 신선도 경고 CLI(check-source-freshness-warnings.mjs --prom-output) 결과를 검증해
# k3s ConfigMap(source-freshness-metrics) 또는 지정 textfile 디렉터리로 원자적 반영한다.
# - critical 원천 만료(종료 코드 1) 시에도 유효한 .prom 출력은 수집 경로로 전달해 Prometheus 경보가 발화하게 한다.
# - 파싱·입력 오류(종료 코드 2+ 또는 필수 메트릭/크기 상한 위반)는 Fail-Closed로 중단하고 기존 메트릭을 덮어쓰지 않는다.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="${REPO_DIR:-$(cd "${SCRIPT_DIR}/../.." && pwd)}"
NODE_BIN="${NODE_BIN:-node}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
KUBECONFIG="${KUBECONFIG:-${HOME:+${HOME}/.kube/easysubway.yaml}}"
NS="${EASYSUBWAY_K8S_NAMESPACE:-easysubway}"
CONFIGMAP_NAME="${EASYSUBWAY_SOURCE_FRESHNESS_CONFIGMAP:-source-freshness-metrics}"
LEDGER_PATH=""
COVERAGE_CONTRACT_PATH=""
FRESHNESS_POLICY_PATH=""
TEXTFILE_DIR=""
NOW_ARG=""
DRY_RUN=0
# 안전 제약: 원천 신선도 Prometheus textfile 상한(64 KiB, ConfigMap 1 MiB 한도 내 비정상 출력 차단).
MAX_PROM_BYTES=65536

usage() {
	cat <<'EOF'
Usage: sync-source-freshness-metrics.sh [options]
  --repo-dir <path>            Repository root (default: inferred from script path)
  --ledger <path>              Source snapshots ledger JSON (default: tools/datapack/release/source-snapshots.json)
  --coverage-contract <path>   ITX coverage contract JSON (default: tools/datapack/itx-cheongchun-coverage-contract.json)
  --freshness-policy <path>    Freshness SLA JSON (default: release/product-gates/datapack-freshness-sla.json)
  --now <ISO-8601>             Optional fixed evaluation timestamp
  --textfile-dir <path>        Write source-freshness.prom atomically into a local textfile directory instead of k3s ConfigMap
  --dry-run                    Validate and print generated Prometheus textfile without applying to k3s or writing textfile-dir
EOF
}

while [[ $# -gt 0 ]]; do
	case "$1" in
		--repo-dir)
			[[ $# -ge 2 ]] || { printf 'missing value for --repo-dir\n' >&2; exit 2; }
			REPO_DIR="$2"; shift 2 ;;
		--ledger)
			[[ $# -ge 2 ]] || { printf 'missing value for --ledger\n' >&2; exit 2; }
			LEDGER_PATH="$2"; shift 2 ;;
		--coverage-contract)
			[[ $# -ge 2 ]] || { printf 'missing value for --coverage-contract\n' >&2; exit 2; }
			COVERAGE_CONTRACT_PATH="$2"; shift 2 ;;
		--freshness-policy)
			[[ $# -ge 2 ]] || { printf 'missing value for --freshness-policy\n' >&2; exit 2; }
			FRESHNESS_POLICY_PATH="$2"; shift 2 ;;
		--now)
			[[ $# -ge 2 ]] || { printf 'missing value for --now\n' >&2; exit 2; }
			NOW_ARG="$2"; shift 2 ;;
		--textfile-dir)
			[[ $# -ge 2 ]] || { printf 'missing value for --textfile-dir\n' >&2; exit 2; }
			TEXTFILE_DIR="$2"; shift 2 ;;
		--dry-run)
			DRY_RUN=1; shift ;;
		-h|--help)
			usage; exit 0 ;;
		*)
			printf 'unknown argument: %s\n' "$1" >&2
			exit 2 ;;
	esac
done

LEDGER_PATH="${LEDGER_PATH:-${REPO_DIR}/tools/datapack/release/source-snapshots.json}"
COVERAGE_CONTRACT_PATH="${COVERAGE_CONTRACT_PATH:-${REPO_DIR}/tools/datapack/itx-cheongchun-coverage-contract.json}"
FRESHNESS_POLICY_PATH="${FRESHNESS_POLICY_PATH:-${REPO_DIR}/release/product-gates/datapack-freshness-sla.json}"
CHECK_CLI="${REPO_DIR}/tools/datapack/check-source-freshness-warnings.mjs"

command -v "${NODE_BIN}" >/dev/null 2>&1 || { printf 'required command missing: %s\n' "${NODE_BIN}" >&2; exit 2; }
for req in "${CHECK_CLI}" "${LEDGER_PATH}" "${FRESHNESS_POLICY_PATH}"; do
	[[ -f "${req}" ]] || { printf 'required file missing: %s\n' "${req}" >&2; exit 2; }
done

WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/easysubway-source-freshness.XXXXXX")"
chmod 700 "${WORKDIR}"
cleanup() { rm -rf "${WORKDIR}"; }
trap cleanup EXIT

PROM_FILE="${WORKDIR}/source-freshness.prom"
EVIDENCE_FILE="${WORKDIR}/source-freshness-warnings.json"
CLI_ARGS=(
	"${CHECK_CLI}"
	--ledger "${LEDGER_PATH}"
	--freshness-policy "${FRESHNESS_POLICY_PATH}"
	--output "${EVIDENCE_FILE}"
	--prom-output "${PROM_FILE}"
)
if [[ -n "${COVERAGE_CONTRACT_PATH}" && -f "${COVERAGE_CONTRACT_PATH}" ]]; then
	CLI_ARGS+=(--coverage-contract "${COVERAGE_CONTRACT_PATH}")
fi
if [[ -n "${NOW_ARG}" ]]; then
	CLI_ARGS+=(--now "${NOW_ARG}")
fi

cli_status=0
(cd "${REPO_DIR}" && "${NODE_BIN}" "${CLI_ARGS[@]}") >/dev/null || cli_status=$?
if [[ "${cli_status}" -ne 0 && "${cli_status}" -ne 1 ]]; then
	printf 'check-source-freshness-warnings.mjs failed unexpectedly (exit=%s)\n' "${cli_status}" >&2
	exit 1
fi
if [[ ! -s "${PROM_FILE}" || ! -s "${EVIDENCE_FILE}" ]]; then
	printf 'source freshness metrics or evidence file was not produced (exit=%s)\n' "${cli_status}" >&2
	exit 1
fi

prom_bytes="$(wc -c < "${PROM_FILE}" | tr -d '[:space:]')"
if [[ ! "${prom_bytes}" =~ ^[0-9]+$ ]] || (( prom_bytes == 0 || prom_bytes > MAX_PROM_BYTES )); then
	printf 'source freshness prom output size out of bounds: %s bytes (max %s)\n' "${prom_bytes}" "${MAX_PROM_BYTES}" >&2
	exit 1
fi

for required_metric in \
	"easysubway_source_freshness_last_evaluated_timestamp_seconds " \
	"easysubway_source_layer_min_remaining_seconds{" \
	"easysubway_source_soft_ttl_count{stage=\"HARD_EXPIRED\"} "; do
	if ! grep -Fq "${required_metric}" "${PROM_FILE}"; then
		printf 'source freshness prom output missing required metric: %s\n' "${required_metric}" >&2
		exit 1
	fi
done

if [[ "${DRY_RUN}" -eq 1 ]]; then
	cat "${PROM_FILE}"
	exit 0
fi

if [[ -n "${TEXTFILE_DIR}" ]]; then
	[[ -d "${TEXTFILE_DIR}" && ! -L "${TEXTFILE_DIR}" ]] || { printf 'invalid --textfile-dir: %s\n' "${TEXTFILE_DIR}" >&2; exit 2; }
	target_file="${TEXTFILE_DIR}/source-freshness.prom"
	tmp_target="${target_file}.tmp.$$"
	cp "${PROM_FILE}" "${tmp_target}"
	chmod 644 "${tmp_target}"
	mv -f "${tmp_target}" "${target_file}"
	printf 'synced source freshness metrics to %s (%s bytes, warning_exit=%s)\n' "${target_file}" "${prom_bytes}" "${cli_status}"
	exit 0
fi

command -v "${K3S_BINARY}" >/dev/null 2>&1 || { printf 'required command missing on host: %s\n' "${K3S_BINARY}" >&2; exit 2; }
[[ -f "${KUBECONFIG}" ]] || { printf 'deployer kubeconfig missing: %s\n' "${KUBECONFIG}" >&2; exit 2; }
export KUBECONFIG

"${K3S_BINARY}" kubectl -n "${NS}" create configmap "${CONFIGMAP_NAME}" \
	--from-file=source-freshness.prom="${PROM_FILE}" \
	--dry-run=client -o yaml | "${K3S_BINARY}" kubectl -n "${NS}" apply -f - >/dev/null

printf 'synced source freshness metrics to configmap/%s in namespace %s (%s bytes, warning_exit=%s)\n' \
	"${CONFIGMAP_NAME}" "${NS}" "${prom_bytes}" "${cli_status}"
