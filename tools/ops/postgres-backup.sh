#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "${ROOT_DIR}/tools/ops/backup-path-guard.sh"

ENV_FILE="${EASYSUBWAY_ENV_FILE:-${ROOT_DIR}/.env}"
COMPOSE_FILE="${EASYSUBWAY_COMPOSE_FILE:-${ROOT_DIR}/infra/docker-compose.yml}"
COMPOSE_PROJECT="${EASYSUBWAY_COMPOSE_PROJECT:-}"
RUNTIME="${EASYSUBWAY_RUNTIME:-compose}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
# homeserver-deployer(~/.kube/easysubway.yaml)는 최소 권한 원칙으로 pods/exec를 부여하지 않는다.
# k3s 온디맨드 호스트 백업은 운영자 kubeconfig(/etc/rancher/k3s/k3s.yaml 또는 명시적 KUBECONFIG)로 실행하며,
# 정기 자동 백업은 클러스터 내부 CronJob(infra/homeserver/k3s/60-backup-cronjobs.yaml)이 담당한다.
KUBECONFIG="${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}"
K8S_NAMESPACE="${EASYSUBWAY_K8S_NAMESPACE:-easysubway}"
BACKUP_DIR="${1:-${EASYSUBWAY_BACKUP_DIR:-${ROOT_DIR}/.evidence/backups}}"

if [[ "${RUNTIME}" == "compose" ]]; then
	ENV_FILE="$(easysubway_resolve_safe_file "${ENV_FILE}" "required environment file")"
	COMPOSE_FILE="$(easysubway_resolve_safe_file "${COMPOSE_FILE}" "compose file")"
	easysubway_export_compose_parse_env
elif [[ "${RUNTIME}" == "k3s" ]]; then
	KUBECONFIG="$(easysubway_resolve_safe_file "${KUBECONFIG}" "k3s operator kubeconfig")"
	export KUBECONFIG
	can_exec="$("${K3S_BINARY}" kubectl auth can-i create pods/exec -n "${K8S_NAMESPACE}" 2>/dev/null || true)"
	if [[ "${can_exec}" != "yes" ]]; then
		printf 'k3s kubeconfig lacks pods/exec permission in namespace %s (use operator kubeconfig or run CronJob postgres-backup)\n' "${K8S_NAMESPACE}" >&2
		exit 1
	fi
else
	printf 'unsupported EASYSUBWAY_RUNTIME: %s (expected compose|k3s)\n' "${RUNTIME}" >&2
	exit 2
fi

umask 077
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"

BACKUP_DIR="$(easysubway_prepare_safe_dir "${BACKUP_DIR}" "backup directory")"

temp_file="$(mktemp "${BACKUP_DIR}/easysubway-postgres-${timestamp}.XXXXXX")"
backup_file="${temp_file}.dump"
if [[ -L "${temp_file}" || -L "${backup_file}" || -e "${backup_file}" ]]; then
	printf 'unsafe backup target path: %s\n' "${backup_file}" >&2
	exit 1
fi

cleanup() {
	rm -f "${temp_file}"
}
trap cleanup EXIT

if [[ "${RUNTIME}" == "k3s" ]]; then
	"${K3S_BINARY}" kubectl -n "${K8S_NAMESPACE}" exec statefulset/postgres -- sh -lc \
		'pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"' \
		> "${temp_file}"
	test -s "${temp_file}"
	"${K3S_BINARY}" kubectl -n "${K8S_NAMESPACE}" exec -i statefulset/postgres -- sh -lc \
		'pg_restore --list >/dev/null' < "${temp_file}"
else
	compose_args=()
	if [[ -n "${COMPOSE_PROJECT}" ]]; then
		compose_args+=(--project-name "${COMPOSE_PROJECT}")
	fi
	compose_args+=(--env-file "${ENV_FILE}" -f "${COMPOSE_FILE}")

	docker compose "${compose_args[@]}" exec -T postgres sh -lc \
		'pg_dump --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" "$POSTGRES_DB"' \
		> "${temp_file}"

	test -s "${temp_file}"
	docker compose "${compose_args[@]}" exec -T postgres sh -lc 'pg_restore --list >/dev/null' < "${temp_file}"
fi
mv "${temp_file}" "${backup_file}"
if command -v sha256sum >/dev/null 2>&1; then
	sha256sum "${backup_file}" > "${backup_file}.sha256"
else
	shasum -a 256 "${backup_file}" > "${backup_file}.sha256"
fi
chmod 600 "${backup_file}" "${backup_file}.sha256"
trap - EXIT
node "${ROOT_DIR}/tools/ops/prune-sensitive-backups.mjs" \
	--root "${BACKUP_DIR}" \
	--retention-days "30"
printf '%s\n' "${backup_file}"
