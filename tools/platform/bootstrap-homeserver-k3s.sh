#!/usr/bin/env bash
set -Eeuo pipefail

# 홈서버(x86_64) 단일 노드 k3s 1회 부트스트랩. root로 한 번만 실행한다.
#   sudo bash tools/platform/bootstrap-homeserver-k3s.sh --mode INSTALL --user aquila
# 이후 배포는 sudo 없이 --user 계정이 ~/.kube/easysubway.yaml(전용 ServiceAccount 토큰)로 kubectl을 쓴다.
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
K3S_CA="/var/lib/rancher/k3s/server/tls/server-ca.crt"
NAMESPACE="easysubway"
user_home="$(getent passwd "${target_user}" | cut -d: -f6)"
KUBECONFIG_TARGET="${user_home}/.kube/easysubway.yaml"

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
		if "${K3S_BINARY}" kubectl get --raw=/readyz >/dev/null 2>&1; then
			return
		fi
		sleep 2
	done
	printf 'E_K3S_READINESS_TIMEOUT\n' >&2
	exit 1
}

write_deployer_kubeconfig() {
	local previous_token="${1:-}"
	local token="" ca_b64 kube_dir temporary
	for _ in $(seq 1 30); do
		token="$("${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret homeserver-deployer-token -o 'jsonpath={.data.token}' 2>/dev/null | base64 -d || true)"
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

verify_runtime() {
	verify_binary
	verify_file "${K3S_CONFIG_SOURCE}" "${K3S_CONFIG}"
	verify_file "${K3S_SERVICE_SOURCE}" "${K3S_SERVICE}"
	systemctl is-active --quiet easysubway-k3s.service || { printf 'E_K3S_SERVICE_INACTIVE\n' >&2; exit 1; }
	wait_ready
	"${K3S_BINARY}" kubectl diff --server-side=true --field-manager=easysubway-platform -f "${K3S_RBAC}" >/dev/null || {
		printf 'E_K3S_RBAC_DRIFT\n' >&2
		exit 1
	}
	"${K3S_BINARY}" kubectl diff --server-side=true --field-manager=easysubway-platform -f "${K3S_STORAGE_CLASS}" >/dev/null || {
		printf 'E_K3S_STORAGE_CLASS_DRIFT\n' >&2
		exit 1
	}
	local namespaced_answer cluster_answer
	namespaced_answer="$(KUBECONFIG="${KUBECONFIG_TARGET}" "${K3S_BINARY}" kubectl auth can-i get deployments -n "${NAMESPACE}" 2>/dev/null || true)"
	[[ "${namespaced_answer}" == "yes" ]] || { printf 'E_K3S_RBAC_NAMESPACE_SCOPE\n' >&2; exit 1; }
	cluster_answer="$(KUBECONFIG="${KUBECONFIG_TARGET}" "${K3S_BINARY}" kubectl auth can-i get nodes 2>/dev/null || true)"
	[[ "${cluster_answer}" == "no" ]] || { printf 'E_K3S_RBAC_CLUSTER_SCOPE\n' >&2; exit 1; }
}

if [[ "${mode}" == "INSTALL" ]]; then
	temporary="$(mktemp)"
	trap 'rm -f "${temporary}"' EXIT
	curl --proto '=https' --tlsv1.2 --fail --location --silent --show-error "${K3S_BINARY_URL}" --output "${temporary}"
	printf '%s  %s\n' "${K3S_BINARY_SHA256}" "${temporary}" | sha256sum --check --status || {
		printf 'E_K3S_DOWNLOAD_DIGEST\n' >&2
		exit 1
	}
	if systemctl is-active --quiet easysubway-k3s.service; then
		systemctl stop easysubway-k3s.service
	fi
	install -D -m 0755 "${temporary}" "${K3S_BINARY}"
	install -D -m 0600 "${K3S_CONFIG_SOURCE}" "${K3S_CONFIG}"
	install -D -m 0644 "${K3S_SERVICE_SOURCE}" "${K3S_SERVICE}"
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
	write_deployer_kubeconfig
elif [[ "${mode}" == "ROTATE" ]]; then
	# 영구 SA 토큰 Secret(homeserver-deployer-token)을 완전히 폐기·재발급하고 이전 토큰과 다른 새 토큰으로 kubeconfig를 원자적 교체한다.
	verify_binary
	systemctl is-active --quiet easysubway-k3s.service || { printf 'E_K3S_SERVICE_INACTIVE\n' >&2; exit 1; }
	wait_ready
	previous_token="$("${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret homeserver-deployer-token -o 'jsonpath={.data.token}' 2>/dev/null | base64 -d || true)"
	"${K3S_BINARY}" kubectl -n "${NAMESPACE}" delete secret homeserver-deployer-token --ignore-not-found --wait=true >/dev/null
	"${K3S_BINARY}" kubectl apply --server-side=true --field-manager=easysubway-platform -f "${K3S_RBAC}" >/dev/null
	write_deployer_kubeconfig "${previous_token}"
fi

verify_runtime
printf 'OK k3s %s ready, deployer kubeconfig %s (mode=%s)\n' "${K3S_VERSION}" "${KUBECONFIG_TARGET}" "${mode}"
