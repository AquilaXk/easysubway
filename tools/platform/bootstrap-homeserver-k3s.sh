#!/usr/bin/env bash
set -Eeuo pipefail

# 홈서버(x86_64) 단일 노드 k3s 1회 부트스트랩. root로 한 번만 실행한다.
#   sudo bash tools/platform/bootstrap-homeserver-k3s.sh --mode INSTALL --user aquila
# 이후 배포·토큰 로테이션은 sudo 없이 --user 계정이 ~/.kube/easysubway.yaml과
# tools/deploy/rotate-homeserver-deployer-token.sh(동적 Secret homeserver-deployer-token-YYYYMMDD-6hex)로 수행한다.
# 바이너리는 고정 버전·SHA-256으로만 설치하고, 불일치하면 설치하지 않는다(Fail-Closed).

usage() {
	printf 'usage: %s --mode INSTALL|VERIFY|ROTATE --user <login>\n' "$0" >&2
	exit 2
}

[[ $# -eq 4 && "$1" == "--mode" && "$3" == "--user" ]] || usage
mode="$2"
target_user="$4"
[[ "${mode}" == "INSTALL" || "${mode}" == "VERIFY" || "${mode}" == "ROTATE" ]] || usage
[[ "${target_user}" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || usage
[[ "${EUID}" -eq 0 ]] || { printf 'E_K3S_ROOT root is required\n' >&2; exit 2; }
[[ "$(uname -m)" == "x86_64" ]] || { printf 'E_K3S_ARCH expected x86_64\n' >&2; exit 2; }
id "${target_user}" >/dev/null 2>&1 || { printf 'E_K3S_USER unknown user %s\n' "${target_user}" >&2; exit 2; }

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
K3S_VERSION="v1.36.3+k3s1"
K3S_BINARY_URL="https://github.com/k3s-io/k3s/releases/download/v1.36.3%2Bk3s1/k3s"
K3S_BINARY_SHA256="2f98a9f8fe5782479ee2d54e70a1b10a7f6fd4cae8d38ed3098452dc6eed76b5"
K3S_BINARY="/usr/local/bin/k3s"
K3S_CONFIG_SOURCE="${ROOT_DIR}/infra/homeserver/k3s/config.yaml"
K3S_CONFIG="/etc/rancher/k3s/config.yaml"
K3S_SERVICE_SOURCE="${ROOT_DIR}/infra/homeserver/k3s/easysubway-k3s.service"
K3S_SERVICE="/etc/systemd/system/easysubway-k3s.service"
K3S_RBAC="${ROOT_DIR}/infra/homeserver/k3s/00-namespace-rbac.yaml"
K3S_STORAGE_CLASS="${ROOT_DIR}/infra/homeserver/k3s/01-storage-class-retain.yaml"
K3S_INSTALLED_BOOTSTRAP="/usr/local/sbin/easysubway-k3s-bootstrap"
K3S_ROOT_ASSET_DIR="/etc/easysubway/k3s"
if [[ -n "${EASYSUBWAY_K3S_ASSET_DIR:-}" ]]; then
	if [[ "${mode}" == "INSTALL" ]]; then
		printf 'E_K3S_ASSET_DIR_INSTALL_FORBIDDEN %s\n' "${EASYSUBWAY_K3S_ASSET_DIR}" >&2
		exit 2
	fi
	if [[ "${EASYSUBWAY_K3S_ASSET_DIR}" != "${K3S_ROOT_ASSET_DIR}" || -L "${EASYSUBWAY_K3S_ASSET_DIR}" || ! -d "${EASYSUBWAY_K3S_ASSET_DIR}" || "$(stat -c '%u' "${EASYSUBWAY_K3S_ASSET_DIR}")" != "0" ]]; then
		printf 'E_K3S_ASSET_DIR invalid %s\n' "${EASYSUBWAY_K3S_ASSET_DIR}" >&2
		exit 2
	fi
	K3S_CONFIG_SOURCE="${EASYSUBWAY_K3S_ASSET_DIR}/config.yaml"
	K3S_SERVICE_SOURCE="${EASYSUBWAY_K3S_ASSET_DIR}/easysubway-k3s.service"
	K3S_RBAC="${EASYSUBWAY_K3S_ASSET_DIR}/00-namespace-rbac.yaml"
	K3S_STORAGE_CLASS="${EASYSUBWAY_K3S_ASSET_DIR}/01-storage-class-retain.yaml"
fi
K3S_CA="/var/lib/rancher/k3s/server/tls/server-ca.crt"
K3S_LOCAL_STORAGE_ROOT="${K3S_LOCAL_STORAGE_ROOT:-/var/lib/rancher/k3s/storage}"
NAMESPACE="easysubway"
user_home="$(getent passwd "${target_user}" | cut -d: -f6)"
KUBECONFIG_TARGET="${user_home}/.kube/easysubway.yaml"
DEPLOY_LOCK_FILE="${EASYSUBWAY_DEPLOY_LOCK:-${user_home}/easysubway/deploy.lock}"

CREATED_DYNAMIC_SECRET=""
ROTATION_COMMITTED=0
DOWNLOAD_TEMP=""

cleanup_bootstrap() {
	if [[ -n "${DOWNLOAD_TEMP}" ]]; then
		rm -f "${DOWNLOAD_TEMP}" >/dev/null 2>&1 || true
	fi
	if [[ "${ROTATION_COMMITTED}" -ne 1 && -n "${CREATED_DYNAMIC_SECRET}" ]]; then
		"${K3S_BINARY}" kubectl -n "${NAMESPACE}" delete secret "${CREATED_DYNAMIC_SECRET}" --ignore-not-found >/dev/null 2>&1 8>&- 9>&- || true
	fi
}
trap cleanup_bootstrap EXIT

verify_file() {
	cmp --silent "$1" "$2" || { printf 'E_K3S_FILE_DRIFT %s\n' "$2" >&2; exit 1; }
}

verify_binary() {
	[[ -x "${K3S_BINARY}" ]] || { printf 'E_K3S_BINARY_MISSING\n' >&2; exit 1; }
	printf '%s  %s\n' "${K3S_BINARY_SHA256}" "${K3S_BINARY}" | sha256sum --check --status || {
		printf 'E_K3S_BINARY_DIGEST\n' >&2
		exit 1
	}
	local version_line
	version_line="$("${K3S_BINARY}" --version | head -n 1)"
	[[ "${version_line}" == "k3s version ${K3S_VERSION} ("* ]] || { printf 'E_K3S_VERSION\n' >&2; exit 1; }
}

wait_ready() {
	for _ in $(seq 1 90); do
		if "${K3S_BINARY}" kubectl get --raw=/readyz >/dev/null 2>&1 8>&- 9>&-; then
			return
		fi
		sleep 2
	done
	printf 'E_K3S_READINESS_TIMEOUT\n' >&2
	exit 1
}

acquire_rotation_locks() {
	local kube_dir rotate_lock old_umask
	kube_dir="$(dirname "${KUBECONFIG_TARGET}")"
	if [[ -L "${kube_dir}" ]]; then
		printf 'E_K3S_KUBE_DIR_SYMLINK %s\n' "${kube_dir}" >&2
		exit 1
	fi
	install -d -m 0700 -o "${target_user}" -g "${target_user}" "${kube_dir}"

	# 무-sudo 로테이터와 동일한 잠금 순서(deploy.lock fd 8 -> .easysubway-token-rotate.lock fd 9)로 직렬화한다.
	if [[ -e "${DEPLOY_LOCK_FILE}" ]]; then
		if [[ -L "${DEPLOY_LOCK_FILE}" || ! -f "${DEPLOY_LOCK_FILE}" ]]; then
			printf 'E_K3S_DEPLOY_LOCK_PATH %s\n' "${DEPLOY_LOCK_FILE}" >&2
			exit 1
		fi
		exec 8>>"${DEPLOY_LOCK_FILE}"
		flock -w 120 8 || { printf 'E_K3S_DEPLOY_LOCKED\n' >&2; exit 1; }
	fi

	rotate_lock="${kube_dir}/.easysubway-token-rotate.lock"
	if [[ -L "${rotate_lock}" ]]; then
		printf 'E_K3S_ROTATE_LOCK_PATH %s\n' "${rotate_lock}" >&2
		exit 1
	fi
	if [[ ! -e "${rotate_lock}" ]]; then
		install -m 0600 -o "${target_user}" -g "${target_user}" /dev/null "${rotate_lock}"
	else
		chown "${target_user}:${target_user}" "${rotate_lock}"
		chmod 0600 "${rotate_lock}"
	fi
	old_umask="$(umask)"
	umask 077
	exec 9>>"${rotate_lock}"
	umask "${old_umask}"
	flock -w 30 9 || { printf 'E_K3S_ROTATE_LOCKED\n' >&2; exit 1; }
}

create_dynamic_sa_secret() {
	local hex_suffix secret_name
	hex_suffix="$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
	secret_name="homeserver-deployer-token-$(date -u +%Y%m%d)-${hex_suffix}"
	"${K3S_BINARY}" kubectl -n "${NAMESPACE}" create -f - >/dev/null 8>&- 9>&- <<EOF
apiVersion: v1
kind: Secret
metadata:
  name: ${secret_name}
  namespace: ${NAMESPACE}
  annotations:
    kubernetes.io/service-account.name: homeserver-deployer
  labels:
    app.kubernetes.io/part-of: easysubway
    app.kubernetes.io/managed-by: easysubway-token-rotate
type: kubernetes.io/service-account-token
EOF
	printf '%s\n' "${secret_name}"
}

find_active_sa_secret() {
	"${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secrets \
		-o 'jsonpath={range .items[*]}{.metadata.name}{"\t"}{.type}{"\t"}{.metadata.annotations.kubernetes\.io/service-account\.name}{"\t"}{.data.token}{"\n"}{end}' 2>/dev/null 8>&- 9>&- \
		| awk -F '\t' '($1 == "homeserver-deployer-token" || $1 ~ /^homeserver-deployer-token-/) && $2 == "kubernetes.io/service-account-token" && $3 == "homeserver-deployer" && $4 != "" { print $1; exit }' || true
}

delete_stale_sa_secrets() {
	local active_secret="$1" stale_name
	while IFS= read -r stale_name; do
		[[ -n "${stale_name}" ]] || continue
		"${K3S_BINARY}" kubectl -n "${NAMESPACE}" delete secret "${stale_name}" --ignore-not-found >/dev/null 2>&- 8>&- 9>&- || true
	done < <(
		"${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secrets \
			-o 'jsonpath={range .items[*]}{.metadata.name}{"\t"}{.type}{"\t"}{.metadata.annotations.kubernetes\.io/service-account\.name}{"\n"}{end}' 2>/dev/null 8>&- 9>&- \
			| awk -F '\t' -v active="${active_secret}" '($1 == "homeserver-deployer-token" || $1 ~ /^homeserver-deployer-token-/) && $1 != active && $2 == "kubernetes.io/service-account-token" && $3 == "homeserver-deployer" { print $1 }' || true
	)
}

write_deployer_kubeconfig() {
	local secret_name="${1:?secret_name is required}"
	local previous_token="${2:-}"
	local token="" ca_b64 kube_dir temporary can_i_answer
	for _ in $(seq 1 30); do
		token="$("${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret "${secret_name}" -o 'jsonpath={.data.token}' 2>/dev/null 8>&- 9>&- | base64 -d || true)"
		if [[ -n "${token}" && ( -z "${previous_token}" || "${token}" != "${previous_token}" ) ]]; then
			break
		fi
		sleep 1
	done
	if [[ -z "${token}" ]]; then
		printf 'E_K3S_DEPLOYER_TOKEN\n' >&2
		exit 1
	fi
	if [[ -n "${previous_token}" && "${token}" == "${previous_token}" ]]; then
		printf 'E_K3S_TOKEN_ROTATE_UNCHANGED\n' >&2
		exit 1
	fi
	ca_b64="$(base64 -w0 "${K3S_CA}")"
	kube_dir="$(dirname "${KUBECONFIG_TARGET}")"
	install -d -m 0700 -o "${target_user}" -g "${target_user}" "${kube_dir}"
	temporary="$(mktemp "${kube_dir}/.easysubway.yaml.XXXXXX")"
	chmod 0600 "${temporary}"
	chown "${target_user}:${target_user}" "${temporary}"
	if ! cat > "${temporary}" <<EOF
apiVersion: v1
kind: Config
clusters:
  - name: easysubway
    cluster:
      server: https://127.0.0.1:6443
      certificate-authority-data: ${ca_b64}
users:
  - name: homeserver-deployer
    user:
      token: ${token}
contexts:
  - name: easysubway
    context: {cluster: easysubway, user: homeserver-deployer, namespace: ${NAMESPACE}}
current-context: easysubway
EOF
	then
		rm -f "${temporary}"
		exit 1
	fi
	can_i_answer="$(KUBECONFIG="${temporary}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" auth can-i get deployments 2>/dev/null 8>&- 9>&- || true)"
	if [[ "${can_i_answer}" != "yes" ]] || ! KUBECONFIG="${temporary}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret "${secret_name}" >/dev/null 2>&1 8>&- 9>&-; then
		rm -f "${temporary}"
		printf 'E_K3S_TOKEN_ROTATE_VERIFY\n' >&2
		exit 1
	fi
	# 동일 파일시스템(${kube_dir}) 내 rename(2)으로 kubeconfig를 원자적으로 교체한다.
	if ! mv -f "${temporary}" "${KUBECONFIG_TARGET}"; then
		rm -f "${temporary}"
		exit 1
	fi
}

configure_firewall() {
	# ufw가 켜져 있으면 파드(10.42.0.0/16)·서비스(10.43.0.0/16) 대역만 호스트로 들어오게 허용한다. 6443 등은 외부에 열지 않는다.
	if command -v ufw >/dev/null 2>&1 && systemctl is-active --quiet ufw; then
		ufw allow from 10.42.0.0/16 to any comment 'k3s pods' >/dev/null
		ufw allow from 10.43.0.0/16 to any comment 'k3s services' >/dev/null
	fi
}

resolve_object_storage_pv_path() {
	local pv_name pv_paths pv_path stripped_path pv_parent pv_base storage_root resolved_parent resolved_path
	if ! pv_name="$("${K3S_BINARY}" kubectl -n "${NAMESPACE}" get pvc object-storage-data --ignore-not-found -o 'jsonpath={.spec.volumeName}' 8>&- 9>&-)"; then
		printf 'E_K3S_OBJECT_STORAGE_PV_LOOKUP pvc/object-storage-data\n' >&2
		return 1
	fi
	[[ -n "${pv_name}" ]] || return 0
	if [[ ! "${pv_name}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
		printf 'E_K3S_OBJECT_STORAGE_PV_PATH %s\n' "${pv_name}" >&2
		return 1
	fi
	if ! pv_paths="$("${K3S_BINARY}" kubectl get pv "${pv_name}" -o 'jsonpath={.spec.hostPath.path}{"\t"}{.spec.local.path}' 8>&- 9>&-)"; then
		printf 'E_K3S_OBJECT_STORAGE_PV_LOOKUP pv/%s\n' "${pv_name}" >&2
		return 1
	fi
	pv_path="$(printf '%s\n' "${pv_paths}" | awk -F '\t' '{ print ($1 != "" ? $1 : $2) }')"
	[[ -n "${pv_path}" ]] || return 0
	stripped_path="${pv_path}"
	while [[ "${stripped_path}" == */ && "${stripped_path}" != "/" ]]; do
		stripped_path="${stripped_path%/}"
	done
	pv_parent="$(dirname "${stripped_path}")"
	pv_base="$(basename "${stripped_path}")"
	storage_root="$(readlink -f "${K3S_LOCAL_STORAGE_ROOT}" 2>/dev/null || true)"
	resolved_parent="$(readlink -f "${pv_parent}" 2>/dev/null || true)"
	resolved_path="$(readlink -f "${stripped_path}" 2>/dev/null || true)"
	if [[ -z "${storage_root}" || -z "${resolved_parent}" || -z "${resolved_path}" || -z "${pv_base}" || "${pv_base}" == "." || "${pv_base}" == ".." || "${resolved_parent}" != "${storage_root}" || -L "${stripped_path}" || -L "${storage_root}/${pv_base}" || ! -d "${resolved_path}" || "${resolved_path}" != "${storage_root}/${pv_base}" ]]; then
		printf 'E_K3S_OBJECT_STORAGE_PV_PATH %s\n' "${pv_path}" >&2
		return 1
	fi
	printf '%s\n' "${resolved_path}"
}

# k3s local-path(hostPath) PV는 kubelet이 fsGroup을 적용하지 않는다.
# 구 루트(0:0) MinIO가 만든 object-storage-data PV가 있으면 비루트(1000:1000) 전환이
# permission denied로 막히지 않도록 k3s storage 하위 실제 디렉터리 소유권을 1000:1000으로 맞춘다.
migrate_object_storage_pv_ownership() {
	local resolved_path
	resolved_path="$(resolve_object_storage_pv_path)"
	[[ -n "${resolved_path}" ]] || return 0
	chown -RhP -- 1000:1000 "${resolved_path}"
}

verify_object_storage_pv_ownership() {
	local resolved_path owner mismatched_entry
	resolved_path="$(resolve_object_storage_pv_path)"
	[[ -n "${resolved_path}" ]] || return 0
	owner="$(stat -c '%u:%g' "${resolved_path}")"
	[[ "${owner}" == "1000:1000" ]] || { printf 'E_K3S_OBJECT_STORAGE_PV_OWNER %s=%s\n' "${resolved_path}" "${owner}" >&2; return 1; }
	# -P로 심볼릭 링크를 따라가지 않고 PV 트리 전체에서 1000:1000이 아닌 항목이 하나라도 있으면 Fail-Closed로 거부한다.
	mismatched_entry="$(find -P "${resolved_path}" \( ! -uid 1000 -o ! -gid 1000 \) -print -quit)"
	if [[ -n "${mismatched_entry}" ]]; then
		owner="$(stat -c '%u:%g' "${mismatched_entry}")"
		printf 'E_K3S_OBJECT_STORAGE_PV_OWNER %s=%s\n' "${mismatched_entry}" "${owner}" >&2
		return 1
	fi
}

verify_runtime() {
	verify_binary
	verify_file "${K3S_CONFIG_SOURCE}" "${K3S_CONFIG}"
	verify_file "${K3S_SERVICE_SOURCE}" "${K3S_SERVICE}"
	verify_file "${BASH_SOURCE[0]}" "${K3S_INSTALLED_BOOTSTRAP}"
	verify_file "${K3S_RBAC}" "${K3S_ROOT_ASSET_DIR}/00-namespace-rbac.yaml"
	verify_file "${K3S_STORAGE_CLASS}" "${K3S_ROOT_ASSET_DIR}/01-storage-class-retain.yaml"
	systemctl is-active --quiet easysubway-k3s.service || { printf 'E_K3S_SERVICE_INACTIVE\n' >&2; exit 1; }
	wait_ready
	"${K3S_BINARY}" kubectl diff --server-side=true --field-manager=easysubway-platform -f "${K3S_RBAC}" >/dev/null 8>&- 9>&- || {
		printf 'E_K3S_RBAC_DRIFT\n' >&2
		exit 1
	}
	"${K3S_BINARY}" kubectl diff --server-side=true --field-manager=easysubway-platform -f "${K3S_STORAGE_CLASS}" >/dev/null 8>&- 9>&- || {
		printf 'E_K3S_STORAGE_CLASS_DRIFT\n' >&2
		exit 1
	}
	verify_object_storage_pv_ownership
	local namespaced_answer cluster_answer
	namespaced_answer="$(KUBECONFIG="${KUBECONFIG_TARGET}" "${K3S_BINARY}" kubectl auth can-i get deployments -n "${NAMESPACE}" 2>/dev/null 8>&- 9>&- || true)"
	[[ "${namespaced_answer}" == "yes" ]] || { printf 'E_K3S_RBAC_NAMESPACE_SCOPE\n' >&2; exit 1; }
	cluster_answer="$(KUBECONFIG="${KUBECONFIG_TARGET}" "${K3S_BINARY}" kubectl auth can-i get nodes 2>/dev/null 8>&- 9>&- || true)"
	[[ "${cluster_answer}" == "no" ]] || { printf 'E_K3S_RBAC_CLUSTER_SCOPE\n' >&2; exit 1; }
}

if [[ "${mode}" == "INSTALL" ]]; then
	DOWNLOAD_TEMP="$(mktemp)"
	curl --proto '=https' --tlsv1.2 --fail --location --silent --show-error "${K3S_BINARY_URL}" --output "${DOWNLOAD_TEMP}"
	printf '%s  %s\n' "${K3S_BINARY_SHA256}" "${DOWNLOAD_TEMP}" | sha256sum --check --status || {
		printf 'E_K3S_DOWNLOAD_DIGEST\n' >&2
		exit 1
	}
	if systemctl is-active --quiet easysubway-k3s.service; then
		systemctl stop easysubway-k3s.service
	fi
	install -D -m 0755 "${DOWNLOAD_TEMP}" "${K3S_BINARY}"
	rm -f "${DOWNLOAD_TEMP}"
	DOWNLOAD_TEMP=""
	install -D -m 0600 "${K3S_CONFIG_SOURCE}" "${K3S_CONFIG}"
	install -D -m 0644 "${K3S_SERVICE_SOURCE}" "${K3S_SERVICE}"
	install -d -m 0700 -o root -g root "${K3S_ROOT_ASSET_DIR}"
	install -D -m 0700 -o root -g root "${BASH_SOURCE[0]}" "${K3S_INSTALLED_BOOTSTRAP}"
	install -D -m 0600 -o root -g root "${K3S_CONFIG_SOURCE}" "${K3S_ROOT_ASSET_DIR}/config.yaml"
	install -D -m 0644 -o root -g root "${K3S_SERVICE_SOURCE}" "${K3S_ROOT_ASSET_DIR}/easysubway-k3s.service"
	install -D -m 0600 -o root -g root "${K3S_RBAC}" "${K3S_ROOT_ASSET_DIR}/00-namespace-rbac.yaml"
	install -D -m 0600 -o root -g root "${K3S_STORAGE_CLASS}" "${K3S_ROOT_ASSET_DIR}/01-storage-class-retain.yaml"
	# 구 루트 systemd 월간 토큰 로테이션 타이머/서비스 잔존 시 비활성화·정리해 무-sudo 단일 로테이션 체계로 통일한다.
	systemctl disable --now "easysubway-k3s-token-rotate@${target_user}.timer" >/dev/null 2>&1 || true
	rm -f \
		"/etc/systemd/system/easysubway-k3s-token-rotate@.service" \
		"/etc/systemd/system/easysubway-k3s-token-rotate@.timer" \
		"${K3S_ROOT_ASSET_DIR}/easysubway-k3s-token-rotate@.service" \
		"${K3S_ROOT_ASSET_DIR}/easysubway-k3s-token-rotate@.timer"
	configure_firewall
	systemctl daemon-reload
	systemctl enable easysubway-k3s.service
	systemctl restart easysubway-k3s.service
	wait_ready
	"${K3S_BINARY}" kubectl apply --server-side=true --field-manager=easysubway-platform -f "${K3S_RBAC}"
	"${K3S_BINARY}" kubectl apply --server-side=true --field-manager=easysubway-platform -f "${K3S_STORAGE_CLASS}"
	# 기존 local-path 바인딩 PV가 있으면 Retain 정책으로 보호해 실수 PVC 삭제 시 데이터 유실을 막는다.
	while IFS= read -r pv_name; do
		[[ -n "${pv_name}" ]] || continue
		"${K3S_BINARY}" kubectl patch pv "${pv_name}" -p '{"spec":{"persistentVolumeReclaimPolicy":"Retain"}}' >/dev/null
	done < <("${K3S_BINARY}" kubectl get pv -o 'jsonpath={range .items[?(@.spec.claimRef.namespace=="easysubway")]}{.metadata.name}{"\n"}{end}' 2>/dev/null || true)
	migrate_object_storage_pv_ownership
	acquire_rotation_locks
	active_secret="$(find_active_sa_secret)"
	if [[ -z "${active_secret}" ]]; then
		active_secret="$(create_dynamic_sa_secret)"
		CREATED_DYNAMIC_SECRET="${active_secret}"
	fi
	write_deployer_kubeconfig "${active_secret}"
	ROTATION_COMMITTED=1
	CREATED_DYNAMIC_SECRET=""
elif [[ "${mode}" == "ROTATE" ]]; then
	# 비상 루트 복구 경로도 무-sudo 로테이터와 동일한 동적 Secret 생성·검증·원자적 교체·구 Secret 정리 흐름을 따른다.
	acquire_rotation_locks
	verify_binary
	systemctl is-active --quiet easysubway-k3s.service || { printf 'E_K3S_SERVICE_INACTIVE\n' >&2; exit 1; }
	wait_ready
	previous_token=""
	if [[ -f "${KUBECONFIG_TARGET}" && ! -L "${KUBECONFIG_TARGET}" ]]; then
		previous_token="$(awk '/^[[:space:]]*token:[[:space:]]*/ { sub(/^[[:space:]]*token:[[:space:]]*/, ""); gsub(/^["'\'']|["'\'']$/, ""); print; exit }' "${KUBECONFIG_TARGET}" || true)"
	fi
	if [[ -z "${previous_token}" ]]; then
		prev_secret="$(find_active_sa_secret)"
		if [[ -n "${prev_secret}" ]]; then
			previous_token="$("${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret "${prev_secret}" -o 'jsonpath={.data.token}' 2>/dev/null 8>&- 9>&- | base64 -d || true)"
		fi
	fi
	new_secret="$(create_dynamic_sa_secret)"
	CREATED_DYNAMIC_SECRET="${new_secret}"
	write_deployer_kubeconfig "${new_secret}" "${previous_token}"
	ROTATION_COMMITTED=1
	CREATED_DYNAMIC_SECRET=""
	delete_stale_sa_secrets "${new_secret}"
fi

verify_runtime
printf 'OK k3s %s ready, deployer kubeconfig %s (mode=%s)\n' "${K3S_VERSION}" "${KUBECONFIG_TARGET}" "${mode}"
