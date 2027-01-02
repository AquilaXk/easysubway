#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64) 단일 노드 k3s 부트스트랩·비상 수동 복구 스크립트(서버 안에서 sudo 없이 실행, CI 미연동).
# - 정규 배포·롤백은 GitOps 단일 경로(.github/workflows/homeserver-deploy.yml -> infra/gitops/base -> Flux)를 사용한다.
# - Flux Kustomization(easysubway-workloads)이 워크로드를 능동 조정 중이면 guard_flux_ownership이
#   모든 변이 전에 E_FLUX_OWNERSHIP_CONFLICT로 fail-closed 차단한다.
# - --print-staged-sha256 / --check-staged <sha256> 모드로 스테이징 파일 무결성을 Fail-Closed 검증한다.
# - DEPLOY_ACTION=deploy: ghcr.io/aquilaxk/easysubway-backend@sha256:<64hex>만 허용한다(태그·latest 거부).
# - DEPLOY_ACTION=rollback: 직전 리비전으로 안전 롤백 후 루프백 readiness·차단 경로 404를 검증한다.
# - env 검증·Journey V3 prod 속성 생성은 homeserver-journey-helper.py를 그대로 쓴다.
# - 백엔드 환경 Secret은 불변 content-addressed Secret(backend-env-<12hex>)으로 생성해
#   rollout undo 시 이전 리비전이 자신의 Secret을 그대로 유지하고 기동 자동 활성화로 복구된다.
# - 가변 Secret(data-credentials·object-storage-credentials·edge-secrets·ghcr-pull-secret)은
#   삭제 공백 없이 server-side apply로 갱신한다(값은 argv·로그에 남기지 않는다).

STAGED_MANIFEST_RELPATHS=(
	"contracts/api/journey-v3-error-catalog.json"
	"contracts/api/journey-v3-error-disposition.json"
	"contracts/api/journey-v3-session-integrity.json"
	"contracts/api/journey-v3.openapi.yaml"
	"infra/alertmanager/alertmanager.local.yml"
	"infra/alertmanager/templates/email.tmpl"
	"infra/grafana/provisioning/dashboards/dashboards-k3s.yml"
	"infra/grafana/provisioning/dashboards/json/error-ops.json"
	"infra/grafana/provisioning/dashboards/json/homeserver-ops.json"
	"infra/grafana/provisioning/dashboards/json/journey-latency-slo.json"
	"infra/grafana/provisioning/datasources/loki.yml"
	"infra/grafana/provisioning/datasources/prometheus.yml"
	"infra/homeserver/journey-profile-resource-policy.json"
	"infra/homeserver/k3s/10-data.yaml"
	"infra/homeserver/k3s/20-backend.yaml"
	"infra/homeserver/k3s/30-caddy.yaml"
	"infra/homeserver/k3s/40-cloudflared.yaml"
	"infra/homeserver/k3s/50-network-policy.yaml"
	"infra/homeserver/k3s/60-backup-cronjobs.yaml"
	"infra/homeserver/k3s/70-observability.yaml"
	"infra/homeserver/k3s/Caddyfile"
	"infra/homeserver/k3s/alerts.yml"
	"infra/homeserver/k3s/alloy.river"
	"infra/homeserver/k3s/prometheus.yml"
	"infra/loki/loki.yml"
	"tools/deploy/backend-app-env.allowlist"
	"tools/deploy/compose-server-env.allowlist"
	"tools/deploy/homeserver-journey-helper.py"
	"tools/deploy/homeserver-k8s-deploy.sh"
	"tools/deploy/lib/inspect-alertmanager-receiver.py"
	"tools/deploy/prepare-deployment-env.sh"
	"tools/deploy/rotate-homeserver-deployer-token.sh"
)

sha256_file() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print $1}'
	else
		shasum -a 256 "$1" | awk '{print $1}'
	fi
}

sha256_stdin() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum | awk '{print $1}'
	else
		shasum -a 256 | awk '{print $1}'
	fi
}

compute_staged_sha256() {
	local repo_root="$1"
	local rel abs file_sha
	{
		for rel in "${STAGED_MANIFEST_RELPATHS[@]}"; do
			abs="${repo_root}/${rel}"
			if [[ ! -f "${abs}" || -L "${abs}" ]]; then
				printf 'E_STAGED_MISSING_FILE: required regular file missing: %s\n' "${rel}" >&2
				return 2
			fi
			file_sha="$(sha256_file "${abs}")"
			printf '%s  %s\n' "${file_sha}" "${rel}"
		done
	} | sha256_stdin
}

check_staged_consistency() {
	local repo_root="$1" expected_sha="$2" expected_head="${3:-}"
	if [[ ! "${expected_sha}" =~ ^[a-f0-9]{64}$ ]]; then
		printf 'E_STAGED_INVALID_DIGEST: expected 64-hex sha256\n' >&2
		return 2
	fi
	if [[ -n "${expected_head}" ]]; then
		if [[ ! "${expected_head}" =~ ^[a-f0-9]{40}$ ]]; then
			printf 'E_STAGED_INVALID_HEAD: expected 40-hex commit sha\n' >&2
			return 2
		fi
		local actual_head
		actual_head="$(git -C "${repo_root}" rev-parse HEAD 2>/dev/null || true)"
		if [[ "${actual_head}" != "${expected_head}" ]]; then
			printf 'E_STAGED_HEAD_MISMATCH: expected %s got %s\n' "${expected_head}" "${actual_head:-<unknown>}" >&2
			return 2
		fi
	fi
	if git -C "${repo_root}" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
		local dirty
		dirty="$(git -C "${repo_root}" status --porcelain --untracked-files=all 2>/dev/null || true)"
		if [[ -n "${dirty}" ]]; then
			printf 'E_STAGED_DIRTY_WORKTREE: staged repository has local modifications\n' >&2
			return 2
		fi
	fi
	local actual_sha
	actual_sha="$(compute_staged_sha256 "${repo_root}")"
	if [[ "${actual_sha}" != "${expected_sha}" ]]; then
		printf 'E_STAGED_MISMATCH: expected %s got %s\n' "${expected_sha}" "${actual_sha}" >&2
		return 2
	fi
	return 0
}

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

if [[ "${1:-}" == "--print-staged-sha256" ]]; then
	compute_staged_sha256 "${REPO_DIR:-${DEFAULT_REPO_ROOT}}"
	exit 0
fi
if [[ "${1:-}" == "--check-staged" ]]; then
	check_staged_consistency "${REPO_DIR:-${DEFAULT_REPO_ROOT}}" "${2:-}" "${DEPLOY_SHA:-}"
	printf 'staged consistency verified: sha256=%s\n' "${2}"
	exit 0
fi

HOME_APP_DIR="${HOME_APP_DIR:?HOME_APP_DIR is required}"
REPO_DIR="${REPO_DIR:-${HOME_APP_DIR}/repo}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA is required}"
DEPLOY_ACTION="${DEPLOY_ACTION:-deploy}"
SKIP_DEPLOYER_TOKEN_ROTATE="${SKIP_DEPLOYER_TOKEN_ROTATE:-false}"
ALLOW_FLUX_OVERRIDE="${EASYSUBWAY_ALLOW_FLUX_OVERRIDE:-false}"
EXPECTED_STAGED_SHA256="${EXPECTED_STAGED_SHA256:-}"
BACKEND_IMAGE="${BACKEND_IMAGE:-}"
STAGED_ENV_FILE="${STAGED_ENV_FILE:-}"
ROUTE_BUNDLE_DESCRIPTOR_FILE="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_FILE:-}"
ROUTE_BUNDLE_DESCRIPTOR_URL="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL:-}"
GHCR_USERNAME="${GHCR_USERNAME:-}"
GHCR_TOKEN_FILE="${GHCR_TOKEN_FILE:-}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
KUBECONFIG="${KUBECONFIG:-${HOME}/.kube/easysubway.yaml}"
export KUBECONFIG
NS="easysubway"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-600s}"
ACTIVATION_LOCAL_PORT="${ACTIVATION_LOCAL_PORT:-18080}"
SMOKE_LOCAL_PORT="${SMOKE_LOCAL_PORT:-18081}"
ROLLBACK_JOURNEY_WAIT_SECONDS="${ROLLBACK_JOURNEY_WAIT_SECONDS:-30}"
# 20-backend.yaml startupProbe 최대 예산(5s * 72 = 360s)보다 30s 여유를 둔다.
STARTUP_WAIT_TIMEOUT="390s"

if [[ "${DEPLOY_ACTION}" != "deploy" && "${DEPLOY_ACTION}" != "rollback" ]]; then
	printf 'invalid DEPLOY_ACTION: %s (expected deploy or rollback)\n' "${DEPLOY_ACTION}" >&2
	exit 2
fi
if [[ "${SKIP_DEPLOYER_TOKEN_ROTATE}" != "true" && "${SKIP_DEPLOYER_TOKEN_ROTATE}" != "false" ]]; then
	printf 'invalid SKIP_DEPLOYER_TOKEN_ROTATE: %s (expected true or false)\n' "${SKIP_DEPLOYER_TOKEN_ROTATE}" >&2
	exit 2
fi
if [[ "${ALLOW_FLUX_OVERRIDE}" != "true" && "${ALLOW_FLUX_OVERRIDE}" != "false" ]]; then
	printf 'invalid EASYSUBWAY_ALLOW_FLUX_OVERRIDE: %s (expected true or false)\n' "${ALLOW_FLUX_OVERRIDE}" >&2
	exit 2
fi
if [[ ! "${DEPLOY_SHA}" =~ ^[a-f0-9]{40}$ ]]; then
	printf 'invalid DEPLOY_SHA\n' >&2
	exit 2
fi
if [[ -n "${EXPECTED_STAGED_SHA256}" ]]; then
	check_staged_consistency "${REPO_DIR}" "${EXPECTED_STAGED_SHA256}" "${DEPLOY_SHA}"
fi
if [[ "${DEPLOY_ACTION}" == "deploy" ]]; then
	if [[ ! "${BACKEND_IMAGE}" =~ ^ghcr\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$ ]]; then
		printf 'BACKEND_IMAGE must be an immutable ghcr.io/aquilaxk/easysubway-backend@sha256 digest\n' >&2
		exit 2
	fi
	if [[ -z "${STAGED_ENV_FILE}" || ! -f "${STAGED_ENV_FILE}" || -L "${STAGED_ENV_FILE}" ]]; then
		printf 'STAGED_ENV_FILE must be a regular file\n' >&2
		exit 2
	fi
	chmod 600 "${STAGED_ENV_FILE}"
fi

for req_bin in curl flock python3 "${K3S_BINARY}"; do
	command -v "${req_bin}" >/dev/null 2>&1 || { printf 'required command missing on host: %s\n' "${req_bin}" >&2; exit 2; }
done
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
	printf 'required command missing on host: sha256sum\n' >&2
	exit 2
fi
[[ -f "${KUBECONFIG}" ]] || { printf 'deployer kubeconfig missing: %s (run tools/platform/bootstrap-homeserver-k3s.sh once as root)\n' "${KUBECONFIG}" >&2; exit 2; }

HELPER_PY="${REPO_DIR}/tools/deploy/homeserver-journey-helper.py"
ALERTMANAGER_INSPECTOR_PY="${REPO_DIR}/tools/deploy/lib/inspect-alertmanager-receiver.py"
CONTRACTS_API_DIR="${REPO_DIR}/contracts/api"
K8S_DIR="${REPO_DIR}/infra/homeserver/k3s"
for req in "${HELPER_PY}" "${ALERTMANAGER_INSPECTOR_PY}" "${K8S_DIR}/10-data.yaml" "${K8S_DIR}/20-backend.yaml" "${K8S_DIR}/30-caddy.yaml" "${K8S_DIR}/40-cloudflared.yaml" "${K8S_DIR}/50-network-policy.yaml" "${K8S_DIR}/60-backup-cronjobs.yaml" "${K8S_DIR}/70-observability.yaml" "${K8S_DIR}/prometheus.yml" "${K8S_DIR}/alerts.yml" "${K8S_DIR}/alloy.river" "${K8S_DIR}/Caddyfile" "${REPO_DIR}/infra/homeserver/journey-profile-resource-policy.json" "${REPO_DIR}/infra/alertmanager/alertmanager.local.yml" "${REPO_DIR}/infra/alertmanager/templates/email.tmpl" "${REPO_DIR}/infra/loki/loki.yml" "${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" "${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml" "${REPO_DIR}/infra/grafana/provisioning/dashboards/dashboards-k3s.yml" "${REPO_DIR}/infra/grafana/provisioning/dashboards/json/error-ops.json" "${REPO_DIR}/infra/grafana/provisioning/dashboards/json/homeserver-ops.json" "${REPO_DIR}/infra/grafana/provisioning/dashboards/json/journey-latency-slo.json"; do
	[[ -f "${req}" ]] || { printf 'required deploy file not found: %s\n' "${req}" >&2; exit 2; }
done
[[ -d "${CONTRACTS_API_DIR}" ]] || { printf 'required contracts directory not found: %s\n' "${CONTRACTS_API_DIR}" >&2; exit 2; }

kc() { "${K3S_BINARY}" kubectl -n "${NS}" "$@"; }

SHARED_DIR="${HOME_APP_DIR}/shared"
ENV_DIR="${SHARED_DIR}/env"
STATE_FILE="${SHARED_DIR}/active-release.env"
LOCK_FILE="${HOME_APP_DIR}/deploy.lock"
mkdir -p "${ENV_DIR}"
chmod 700 "${SHARED_DIR}" "${ENV_DIR}"

exec 9>"${LOCK_FILE}"
flock -n 9 || { printf 'another homeserver deploy is already running (%s)\n' "${LOCK_FILE}" >&2; exit 1; }

kc get deployments >/dev/null 2>&1 || { printf 'cannot reach the k3s API with %s\n' "${KUBECONFIG}" >&2; exit 1; }

guard_flux_ownership() {
	# Flux GitOps(kustomize-controller)가 워크로드를 능동 관리 중이면 어떤 Secret·ConfigMap·워크로드 변경이나
	# rollout undo도 수행하기 전에 Fail-Closed로 차단해 Push 배포와 GitOps 간 덮어쓰기·드리프트를 막는다.
	if [[ "${ALLOW_FLUX_OVERRIDE}" == "true" ]]; then
		return 0
	fi
	local resources=("deployment/backend")
	if [[ "${DEPLOY_ACTION}" == "deploy" ]]; then
		resources+=(
			"deployment/caddy"
			"deployment/cloudflared"
			"deployment/object-storage"
			"statefulset/postgres"
			"cronjob/object-storage-backup"
			"cronjob/object-storage-restore-rehearsal"
			"cronjob/postgres-backup"
			"cronjob/postgres-restore-rehearsal"
		)
	fi
	local resource owner reconcile
	for resource in "${resources[@]}"; do
		owner="$(kc get "${resource}" -o 'jsonpath={.metadata.labels.kustomize\.toolkit\.fluxcd\.io/name}' 2>/dev/null || true)"
		[[ -n "${owner}" ]] || continue
		reconcile="$(kc get "${resource}" -o 'jsonpath={.metadata.annotations.kustomize\.toolkit\.fluxcd\.io/reconcile}' 2>/dev/null || true)"
		if [[ "${reconcile}" != "disabled" ]]; then
			printf 'E_FLUX_OWNERSHIP_CONFLICT: %s is actively reconciled by Flux Kustomization %s; deploy via GitOps or suspend reconciliation before push %s\n' "${resource}" "${owner}" "${DEPLOY_ACTION}" >&2
			exit 1
		fi
	done
}
guard_flux_ownership

WORKDIR="$(mktemp -d "${ENV_DIR}/run.XXXXXX")"
chmod 700 "${WORKDIR}"
PF_PID=""
BACKEND_APPLIED=0
DEPLOY_SUCCEEDED=0

stop_port_forward() {
	if [[ -n "${PF_PID}" ]]; then
		kill "${PF_PID}" >/dev/null 2>&1 || true
		wait "${PF_PID}" 2>/dev/null || true
		PF_PID=""
	fi
}

start_port_forward() {
	# $1 target (pod/<name> | svc/<name>) $2 local port $3 remote port
	# 컨테이너가 아직 뜨지 않은 파드로는 port-forward가 바로 종료되므로 열릴 때까지 다시 시도한다.
	stop_port_forward
	if (exec 3<>"/dev/tcp/127.0.0.1/$2") 2>/dev/null; then
		printf 'local port %s is already in use by a stale listener\n' "$2" >&2
		return 1
	fi
	for _ in $(seq 1 60); do
		# 배포 락(fd 9)을 자식이 물고 남지 않도록 닫는다. 스크립트가 비정상 종료돼도 락이 풀린다.
		# 함수가 아니라 바이너리를 직접 실행해 $!가 kubectl PID가 되게 한다(함수를 백그라운드로 돌리면 서브셸만 죽고 kubectl이 남는다).
		"${K3S_BINARY}" kubectl -n "${NS}" port-forward --address 127.0.0.1 "$1" "$2:$3" >/dev/null 2>&1 9>&- &
		PF_PID=$!
		for _ in 1 2 3 4 5; do
			if (exec 3<>"/dev/tcp/127.0.0.1/$2") 2>/dev/null; then return 0; fi
			kill -0 "${PF_PID}" 2>/dev/null || break
			sleep 1
		done
		stop_port_forward
		sleep 2
	done
	printf 'port-forward to %s did not open\n' "$1" >&2
	return 1
}

wait_http_up() {
	local url="$1" max_wait="$2" elapsed=0 body=""
	while (( elapsed < max_wait )); do
		body="$(curl -fsS -m 3 "${url}" 2>/dev/null || true)"
		if [[ "${body}" =~ \"status\"[[:space:]]*:[[:space:]]*\"UP\" ]]; then return 0; fi
		sleep 2
		elapsed=$((elapsed + 2))
	done
	printf 'health probe failed for %s within %ss\n' "${url}" "${max_wait}" >&2
	return 1
}

dump_workload_diagnostics() {
	local app_name="$1"
	printf 'rollout failed for app=%s; dumping workload conditions, pod status, events, and container logs\n' "${app_name}" >&2
	kc get deployments,statefulsets,replicasets -l "app.kubernetes.io/name=${app_name}" -o wide >&2 || true
	kc get replicasets -l "app.kubernetes.io/name=${app_name}" \
		-o 'jsonpath={range .items[*]}{.metadata.name}{"\treplicas="}{.spec.replicas}{"/"}{.status.readyReplicas}{"\tconditions="}{range .status.conditions[*]}{.type}:{.status}:{.reason}({.message}){" "}{end}{"\n"}{end}' >&2 || true
	kc get pods -l "app.kubernetes.io/name=${app_name}" -o wide >&2 || true
	kc get pods -l "app.kubernetes.io/name=${app_name}" \
		-o 'jsonpath={range .items[*]}{.metadata.name}{"\tphase="}{.status.phase}{"\tinit="}{range .status.initContainerStatuses[*]}{.name}:{.ready}:{.restartCount}:curr={.state.waiting.reason}/{.state.terminated.reason}({.state.terminated.exitCode}):last={.lastState.terminated.reason}({.lastState.terminated.exitCode}){" "}{end}{"\tcontainers="}{range .status.containerStatuses[*]}{.name}:{.ready}:{.restartCount}:curr={.state.waiting.reason}/{.state.terminated.reason}({.state.terminated.exitCode}):last={.lastState.terminated.reason}({.lastState.terminated.exitCode}){" "}{end}{"\n"}{end}' >&2 || true
	kc get events --field-selector "involvedObject.name=${app_name}" --sort-by=.lastTimestamp >&2 || true
	local pod_name
	while IFS= read -r pod_name; do
		[[ -n "${pod_name}" ]] || continue
		kc get events --field-selector "involvedObject.kind=Pod,involvedObject.name=${pod_name}" --sort-by=.lastTimestamp >&2 || true
		printf -- '=== previous logs (%s) ===\n' "${pod_name}" >&2
		kc logs "${pod_name}" --all-containers --prefix=true --tail=80 --previous >&2 2>/dev/null || true
		printf -- '=== current logs (%s) ===\n' "${pod_name}" >&2
		kc logs "${pod_name}" --all-containers --prefix=true --tail=80 >&2 || true
	done < <(kc get pods -l "app.kubernetes.io/name=${app_name}" -o 'jsonpath={range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null || true)
}

cleanup_and_rollback() {
	local exit_code=$?
	stop_port_forward
	if [[ "${DEPLOY_SUCCEEDED}" -ne 1 && "${BACKEND_APPLIED}" -eq 1 ]]; then
		printf 'deploy failed; rolling back backend to the previous revision\n' >&2
		kc rollout undo deployment/backend >/dev/null 2>&1 || true
		kc rollout status deployment/backend --timeout="${ROLLOUT_TIMEOUT}" >&2 || true
	fi
	rm -rf "${WORKDIR}"
	exit "${exit_code}"
}
trap cleanup_and_rollback EXIT

if [[ "${DEPLOY_ACTION}" == "rollback" ]]; then
	revision_count="$(kc rollout history deployment/backend | awk '/^[0-9]+[[:space:]]/ { c++ } END { print c + 0 }')"
	if (( revision_count < 2 )); then
		printf 'E_ROLLBACK_NO_PREVIOUS_REVISION: deployment/backend has only %s revision(s)\n' "${revision_count}" >&2
		exit 1
	fi
	kc rollout undo deployment/backend >/dev/null
	kc rollout status deployment/backend --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics backend; exit 1; }
	rolled_back_image="$(kc get deployment backend -o 'jsonpath={.spec.template.spec.containers[0].image}')"
	if [[ ! "${rolled_back_image}" =~ ^ghcr\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$ ]]; then
		printf 'E_ROLLBACK_IMAGE_UNEXPECTED: rolled back image is not an immutable digest\n' >&2
		exit 1
	fi
	rolled_back_secret="$(kc get deployment backend -o 'jsonpath={.spec.template.spec.containers[0].envFrom[0].secretRef.name}')"
	if [[ ! "${rolled_back_secret}" =~ ^backend-env(-[a-f0-9]{12})?$ ]]; then
		printf 'E_ROLLBACK_SECRET_UNEXPECTED: rolled back backend env secret is invalid\n' >&2
		exit 1
	fi
	rollback_token_file="${WORKDIR}/rollback-service.token"
	(
		umask 077
		kc get secret "${rolled_back_secret}" -o 'jsonpath={.data.EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN}' | base64 -d > "${rollback_token_file}"
	)
	chmod 600 "${rollback_token_file}"
	if [[ ! -s "${rollback_token_file}" ]]; then
		rm -f "${rollback_token_file}"
		printf 'E_ROLLBACK_SERVICE_TOKEN_MISSING: readiness service token missing in secret %s\n' "${rolled_back_secret}" >&2
		exit 1
	fi
	start_port_forward svc/backend "${ACTIVATION_LOCAL_PORT}" 8080
	rollback_journey_summary="$(python3 "${HELPER_PY}" verify-active-journey "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}" "${rollback_token_file}" --max-wait "${ROLLBACK_JOURNEY_WAIT_SECONDS}")" || {
		rm -f "${rollback_token_file}"
		dump_workload_diagnostics backend
		exit 1
	}
	rm -f "${rollback_token_file}"
	printf 'backend Journey V3 active after rollback: %s\n' "${rollback_journey_summary}"
	stop_port_forward
	start_port_forward svc/caddy "${SMOKE_LOCAL_PORT}" 80
	wait_http_up "http://127.0.0.1:${SMOKE_LOCAL_PORT}/actuator/health/readiness" 60
	for blocked_path in "/actuator/prometheus" "/actuator" "/internal/probe"; do
		code="$(curl -sS -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${SMOKE_LOCAL_PORT}${blocked_path}")"
		if [[ "${code}" != "404" ]]; then
			printf 'edge security check failed after rollback: %s returned HTTP %s (expected 404)\n' "${blocked_path}" "${code}" >&2
			exit 1
		fi
	done
	stop_port_forward
	prev_generation=""
	if [[ -f "${STATE_FILE}" && ! -L "${STATE_FILE}" ]]; then
		prev_generation="$(awk -F= '/^EASYSUBWAY_TRAFFIC_GENERATION=/{sub(/^EASYSUBWAY_TRAFFIC_GENERATION=/,""); print; exit}' "${STATE_FILE}" || true)"
	fi
	tmp_state="$(mktemp "${SHARED_DIR}/active-release.XXXXXX")"
	chmod 600 "${tmp_state}"
	{
		printf 'EASYSUBWAY_DEPLOY_SHA=%s\n' "${DEPLOY_SHA}"
		printf 'EASYSUBWAY_BACKEND_IMAGE=%s\n' "${rolled_back_image}"
		if [[ -n "${prev_generation}" ]]; then
			printf 'EASYSUBWAY_TRAFFIC_GENERATION=%s\n' "${prev_generation}"
		fi
		printf 'EASYSUBWAY_DEPLOY_ACTION=rollback\n'
		printf 'EASYSUBWAY_DEPLOYED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
	} > "${tmp_state}"
	mv "${tmp_state}" "${STATE_FILE}"
	DEPLOY_SUCCEEDED=1
	printf 'homeserver k3s rollback complete: sha=%s image=%s\n' "${DEPLOY_SHA}" "${rolled_back_image}"
	exit 0
fi

# 1. 환경 변수 분리·검증 + Journey V3 prod 필수 속성
cp "${STAGED_ENV_FILE}" "${WORKDIR}/deployment.env"
chmod 600 "${WORKDIR}/deployment.env"
python3 "${HELPER_PY}" inject-defaults "${WORKDIR}/deployment.env"
mkdir -p "${WORKDIR}/prepared"
chmod 700 "${WORKDIR}/prepared"
bash "${REPO_DIR}/tools/deploy/prepare-deployment-env.sh" \
	"${WORKDIR}/deployment.env" \
	"${REPO_DIR}/tools/deploy/compose-server-env.allowlist" \
	"${REPO_DIR}/tools/deploy/backend-app-env.allowlist" \
	"${WORKDIR}/prepared"
COMPOSE_ENV="${WORKDIR}/prepared/compose.env"
BACKEND_ENV="${WORKDIR}/prepared/backend.env"
chmod 600 "${COMPOSE_ENV}" "${BACKEND_ENV}"

CF_TUNNEL_TOKEN="$(awk -F= '/^EASYSUBWAY_CF_TUNNEL_TOKEN=/{sub(/^EASYSUBWAY_CF_TUNNEL_TOKEN=/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${WORKDIR}/deployment.env" || true)"
if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	printf 'EASYSUBWAY_CF_TUNNEL_TOKEN=%s\n' "${CF_TUNNEL_TOKEN}" >> "${COMPOSE_ENV}"
fi

BUCKET_LOCAL_PORT="$(awk -F= '/^EASYSUBWAY_OBJECT_STORAGE_PORT=/{sub(/^EASYSUBWAY_OBJECT_STORAGE_PORT=/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${COMPOSE_ENV}" || true)"
BUCKET_LOCAL_PORT="${BUCKET_LOCAL_PORT:-9000}"
if [[ ! "${BUCKET_LOCAL_PORT}" =~ ^[0-9]+$ ]] || (( BUCKET_LOCAL_PORT < 1 || BUCKET_LOCAL_PORT > 65535 )); then
	printf 'invalid EASYSUBWAY_OBJECT_STORAGE_PORT: %s\n' "${BUCKET_LOCAL_PORT}" >&2
	exit 2
fi

OBSERVABILITY_ENABLED="${EASYSUBWAY_K3S_OBSERVABILITY_ENABLED:-}"
if [[ -z "${OBSERVABILITY_ENABLED}" ]]; then
	OBSERVABILITY_ENABLED="$(awk -F= '/^EASYSUBWAY_K3S_OBSERVABILITY_ENABLED=/{sub(/^EASYSUBWAY_K3S_OBSERVABILITY_ENABLED=/,""); sub(/\r$/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${WORKDIR}/deployment.env" || true)"
fi
OBSERVABILITY_ENABLED="${OBSERVABILITY_ENABLED:-false}"
if [[ "${OBSERVABILITY_ENABLED}" != "true" && "${OBSERVABILITY_ENABLED}" != "false" ]]; then
	printf 'invalid EASYSUBWAY_K3S_OBSERVABILITY_ENABLED: %s (expected true or false)\n' "${OBSERVABILITY_ENABLED}" >&2
	exit 2
fi

# MinIO 증분 미러 백업은 온노드 PVC(object-storage-backups) 대상을 기본 활성화한다.
# EASYSUBWAY_MINIO_BACKUP_TARGET은 `pvc:<이름>` 또는 `hostpath:<절대 마운트 경로>` 모드다.
# 형식이 다르거나 PVC 이름·절대경로가 잘못되면 Fail-Closed exit 2로 막는다.
MINIO_BACKUP_ENABLED="${EASYSUBWAY_MINIO_BACKUP_ENABLED:-}"
if [[ -z "${MINIO_BACKUP_ENABLED}" ]]; then
	MINIO_BACKUP_ENABLED="$(awk -F= '/^EASYSUBWAY_MINIO_BACKUP_ENABLED=/{sub(/^EASYSUBWAY_MINIO_BACKUP_ENABLED=/,""); sub(/\r$/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${WORKDIR}/deployment.env" || true)"
fi
MINIO_BACKUP_ENABLED="${MINIO_BACKUP_ENABLED:-true}"
if [[ "${MINIO_BACKUP_ENABLED}" != "true" && "${MINIO_BACKUP_ENABLED}" != "false" ]]; then
	printf 'invalid EASYSUBWAY_MINIO_BACKUP_ENABLED: %s (expected true or false)\n' "${MINIO_BACKUP_ENABLED}" >&2
	exit 2
fi
if [[ -n "${EASYSUBWAY_MINIO_BACKUP_TARGET+x}" ]]; then
	MINIO_BACKUP_TARGET_MODE="${EASYSUBWAY_MINIO_BACKUP_TARGET}"
else
	MINIO_BACKUP_TARGET_MODE="$(awk -F= '/^EASYSUBWAY_MINIO_BACKUP_TARGET=/{sub(/^EASYSUBWAY_MINIO_BACKUP_TARGET=/,""); sub(/\r$/,""); gsub(/^["'\'']|["'\'']$/,""); print; found=1; exit} END { if (!found) print "__EASYSUBWAY_UNSET__" }' "${WORKDIR}/deployment.env" || true)"
	if [[ "${MINIO_BACKUP_TARGET_MODE}" == "__EASYSUBWAY_UNSET__" ]]; then
		MINIO_BACKUP_TARGET_MODE="pvc:object-storage-backups"
	fi
fi
if [[ "${MINIO_BACKUP_ENABLED}" == "true" ]]; then
	case "${MINIO_BACKUP_TARGET_MODE}" in
		pvc:*)
			MINIO_BACKUP_PVC_NAME="${MINIO_BACKUP_TARGET_MODE#pvc:}"
			if [[ -z "${MINIO_BACKUP_PVC_NAME}" || ! "${MINIO_BACKUP_PVC_NAME}" =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]]; then
				printf 'EASYSUBWAY_MINIO_BACKUP_TARGET must be pvc:<valid-name> or hostpath:<absolute-path> when backup is enabled\n' >&2
				exit 2
			fi
			MINIO_BACKUP_TARGET="${MINIO_BACKUP_PVC_NAME}"
			MINIO_BACKUP_VOLUME_SPEC="persistentVolumeClaim: {claimName: ${MINIO_BACKUP_PVC_NAME}}"
			;;
		hostpath:*)
			MINIO_BACKUP_HOSTPATH="${MINIO_BACKUP_TARGET_MODE#hostpath:}"
			if [[ -z "${MINIO_BACKUP_HOSTPATH}" || ! "${MINIO_BACKUP_HOSTPATH}" =~ ^/[A-Za-z0-9._/-]+$ || "${MINIO_BACKUP_HOSTPATH}" =~ (^|/)\.\.(/|$) ]]; then
				printf 'EASYSUBWAY_MINIO_BACKUP_TARGET hostpath target must be an absolute mount path (got hostpath:%s)\n' "${MINIO_BACKUP_HOSTPATH}" >&2
				exit 2
			fi
			MINIO_BACKUP_TARGET="object-storage-backups"
			MINIO_BACKUP_VOLUME_SPEC="hostPath: {path: ${MINIO_BACKUP_HOSTPATH}, type: Directory}"
			;;
		*)
			printf 'EASYSUBWAY_MINIO_BACKUP_TARGET must be pvc:<valid-name> or hostpath:<absolute-path> when backup is enabled\n' >&2
			exit 2
			;;
	esac
	MINIO_BACKUP_SUSPEND="false"
else
	MINIO_BACKUP_TARGET=""
	MINIO_BACKUP_SUSPEND="true"
	MINIO_BACKUP_VOLUME_SPEC="persistentVolumeClaim: {claimName: object-storage-backups}"
fi

JOURNEY_ARGS=(
	--deployment-env "${WORKDIR}/deployment.env"
	--backend-env "${BACKEND_ENV}"
	--contracts-dir "${CONTRACTS_API_DIR}"
	--backend-image "${BACKEND_IMAGE}"
	--deploy-sha "${DEPLOY_SHA}"
	--shared-dir "${SHARED_DIR}"
	--output-root "${WORKDIR}"
	--out-dir "${WORKDIR}/journey"
)
[[ -n "${ROUTE_BUNDLE_DESCRIPTOR_FILE}" ]] && JOURNEY_ARGS+=(--descriptor-file "${ROUTE_BUNDLE_DESCRIPTOR_FILE}")
[[ -n "${ROUTE_BUNDLE_DESCRIPTOR_URL}" ]] && JOURNEY_ARGS+=(--descriptor-url "${ROUTE_BUNDLE_DESCRIPTOR_URL}")
python3 "${HELPER_PY}" prepare-journey-env "${JOURNEY_ARGS[@]}"

# GitOps 자동 갱신용 공개 런타임 스냅샷. 토큰·자격증명은 넣지 않고 공개 값(디스크립터·해시·이미지 다이제스트·리비전)만 남긴다.
python3 - "${WORKDIR}/journey/journey-runtime.json" "${WORKDIR}/journey/journey-runtime-env.json" "${SHARED_DIR}/journey-runtime-public.json" <<'PY'
import json, os, sys

meta_path, env_path, out_path = sys.argv[1:4]
public_keys = [
    "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256",
    "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST",
    "EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION",
    "EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256",
    "EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256",
    "EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION",
    "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY",
    "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID",
    "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM",
    "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64",
    "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL",
]
with open(meta_path, encoding="utf-8") as handle:
    meta = json.load(handle)
with open(env_path, encoding="utf-8") as handle:
    runtime_env = json.load(handle)
keys = {}
for key in public_keys:
    value = runtime_env.get(key)
    if not isinstance(value, str) or not value:
        raise SystemExit(f"journey runtime public key missing: {key}")
    keys[key] = value
document = {
    "schemaVersion": 1,
    "artifactKind": "homeserver-journey-runtime-public",
    "releaseSequence": meta["releaseSequence"],
    "descriptorSha256": meta["descriptorSha256"],
    "freshUntil": meta["freshUntil"],
    "releaseTupleSha256": meta["releaseTupleSha256"],
    "trafficGeneration": meta["trafficGeneration"],
    "keys": keys,
}
tmp_path = out_path + ".tmp"
with open(tmp_path, "w", encoding="utf-8") as handle:
    json.dump(document, handle, ensure_ascii=False, sort_keys=True, indent=2)
    handle.write("\n")
os.chmod(tmp_path, 0o600)
os.replace(tmp_path, out_path)
PY

# 2. 임시 Compose 스택 정리(볼륨은 보존). k3s가 같은 터널·역할을 이어받는다.
if command -v docker >/dev/null 2>&1; then
	for legacy in easysubway-cloudflared easysubway-caddy easysubway-backend easysubway-backend-standby easysubway-postgres easysubway-object-storage easysubway-backend-logs-init; do
		docker rm -f "${legacy}" >/dev/null 2>&1 || true
	done
fi

# 3. 공통 객체: Secret(공백 없는 SSA + 불변 content-addressed backend-env)·ConfigMap·NetworkPolicy·데이터 계층
SECRET_RENDER_ARGS=(
	"${COMPOSE_ENV}"
	"${BACKEND_ENV}"
	"${WORKDIR}/journey/journey-runtime-env.json"
	--output-root "${WORKDIR}"
	--mutable-out "${WORKDIR}/mutable-secrets.json"
	--immutable-out "${WORKDIR}/immutable-backend-secret.json"
)
if [[ -n "${GHCR_USERNAME}" && -n "${GHCR_TOKEN_FILE}" && -f "${GHCR_TOKEN_FILE}" && ! -L "${GHCR_TOKEN_FILE}" ]]; then
	SECRET_RENDER_ARGS+=(--ghcr-username "${GHCR_USERNAME}" --ghcr-token-file "${GHCR_TOKEN_FILE}")
fi
python3 "${HELPER_PY}" render-k8s-secrets "${SECRET_RENDER_ARGS[@]}" 2> "${WORKDIR}/secrets.meta"
chmod 600 "${WORKDIR}/mutable-secrets.json" "${WORKDIR}/immutable-backend-secret.json"
BACKEND_ENV_SHA256="$(sed -nE 's/^backend-env-sha256=([a-f0-9]{64})$/\1/p' "${WORKDIR}/secrets.meta")"
BACKEND_ENV_SECRET_NAME="$(sed -nE 's/^backend-env-secret-name=(backend-env-[a-f0-9]{12})$/\1/p' "${WORKDIR}/secrets.meta")"
GHCR_PULL_SECRET_PRESENT="$(sed -nE 's/^ghcr-pull-secret-present=(true|false)$/\1/p' "${WORKDIR}/secrets.meta")"
EDGE_SECRETS_SHA256="$(sed -nE 's/^edge-secrets-sha256=([a-f0-9]{64})$/\1/p' "${WORKDIR}/secrets.meta")"
[[ "${BACKEND_ENV_SHA256}" =~ ^[a-f0-9]{64}$ ]] || { printf 'backend env checksum missing\n' >&2; exit 1; }
[[ "${BACKEND_ENV_SECRET_NAME}" =~ ^backend-env-[a-f0-9]{12}$ ]] || { printf 'backend env secret name missing\n' >&2; exit 1; }
[[ "${GHCR_PULL_SECRET_PRESENT}" == "true" || "${GHCR_PULL_SECRET_PRESENT}" == "false" ]] || { printf 'ghcr pull secret state missing\n' >&2; exit 1; }

# 가변 Secret은 삭제 공백 없이 server-side apply로 원자적 갱신한다.
kc apply --server-side=true --field-manager=easysubway-deploy --force-conflicts -f "${WORKDIR}/mutable-secrets.json" >/dev/null
# 불변 content-addressed backend-env Secret은 없을 때만 생성해 이전 리비전 롤백 시 기존 Secret을 보존한다.
if ! kc get secret "${BACKEND_ENV_SECRET_NAME}" >/dev/null 2>&1; then
	kc create -f "${WORKDIR}/immutable-backend-secret.json" >/dev/null
fi
rm -f "${WORKDIR}/mutable-secrets.json" "${WORKDIR}/immutable-backend-secret.json"

kc create configmap journey-profile-resource-policy --from-file=journey-profile-resource-policy.json="${REPO_DIR}/infra/homeserver/journey-profile-resource-policy.json" --dry-run=client -o yaml | kc apply -f - >/dev/null
kc create configmap caddy-config --from-file=Caddyfile="${K8S_DIR}/Caddyfile" --dry-run=client -o yaml | kc apply -f - >/dev/null

kc apply -f "${K8S_DIR}/50-network-policy.yaml" >/dev/null
# Kubernetes StatefulSet.spec.serviceName과 spec.volumeClaimTemplates는 불변 필드다.
# 기존 클러스터의 StatefulSet이 구 serviceName(postgres)이거나 storageClassName이 easysubway-local-retain과
# 다르면(예: 미설정 "" 또는 local-path) --cascade=orphan으로 파드·기존 바인딩 PVC를 보존한 채 컨트롤러만
# 재생성해 무중단 전환한다(기존 PV의 reclaimPolicy는 bootstrap-homeserver-k3s.sh가 Retain으로 패치한다).
existing_pg_sts="$(kc get statefulset postgres -o 'jsonpath={.metadata.name}' 2>/dev/null || true)"
if [[ -n "${existing_pg_sts}" ]]; then
	current_pg_svc="$(kc get statefulset postgres -o 'jsonpath={.spec.serviceName}' 2>/dev/null || true)"
	current_pg_vct_sc="$(kc get statefulset postgres -o 'jsonpath={.spec.volumeClaimTemplates[0].spec.storageClassName}' 2>/dev/null || true)"
	if [[ "${current_pg_svc}" != "postgres-headless" || "${current_pg_vct_sc}" != "easysubway-local-retain" ]]; then
		printf 'migrating StatefulSet/postgres (serviceName=%s, storageClassName=%s -> postgres-headless/easysubway-local-retain, cascade=orphan, pod/PVC preserved)\n' "${current_pg_svc}" "${current_pg_vct_sc:-<default>}" >&2
		kc delete statefulset/postgres --cascade=orphan >/dev/null
	fi
fi
cp "${K8S_DIR}/10-data.yaml" "${WORKDIR}/10-data.yaml"
# 기존 클러스터에 이미 바인딩된 독립 PVC(object-storage-data)는 spec.storageClassName이 불변이므로
# 기존 값(예: local-path 또는 빈 문자열 "")을 보존해 무중단 전환한다.
existing_minio_pvc="$(kc get pvc object-storage-data -o 'jsonpath={.metadata.name}' 2>/dev/null || true)"
if [[ -n "${existing_minio_pvc}" ]]; then
	existing_minio_sc="$(kc get pvc object-storage-data -o 'jsonpath={.spec.storageClassName}' 2>/dev/null || true)"
	if [[ "${existing_minio_sc}" != "easysubway-local-retain" ]]; then
		if [[ -n "${existing_minio_sc}" && ! "${existing_minio_sc}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
			printf 'invalid existing object-storage-data storageClassName: %s\n' "${existing_minio_sc}" >&2
			exit 1
		fi
		python3 -c '
import pathlib, sys
p = pathlib.Path(sys.argv[1])
sc = sys.argv[2]
text = p.read_text(encoding="utf-8")
target = "  name: object-storage-data\n  namespace: easysubway\nspec:\n  storageClassName: easysubway-local-retain\n"
assert target in text, "object-storage-data storageClassName block missing"
if sc:
    repl = f"  name: object-storage-data\n  namespace: easysubway\nspec:\n  storageClassName: {sc}\n"
else:
    repl = "  name: object-storage-data\n  namespace: easysubway\nspec:\n"
p.write_text(text.replace(target, repl, 1), encoding="utf-8")
' "${WORKDIR}/10-data.yaml" "${existing_minio_sc}"
	fi
fi
kc apply -f "${WORKDIR}/10-data.yaml" >/dev/null
kc rollout status statefulset/postgres --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics postgres; exit 1; }
kc rollout status deployment/object-storage --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics object-storage; exit 1; }
sed \
	-e "s#__MINIO_BACKUP_SUSPEND__#${MINIO_BACKUP_SUSPEND}#g" \
	-e "s#__MINIO_BACKUP_TARGET__#${MINIO_BACKUP_TARGET}#g" \
	-e "s#__MINIO_BACKUP_VOLUME_SPEC__: {}#${MINIO_BACKUP_VOLUME_SPEC}#g" \
	"${K8S_DIR}/60-backup-cronjobs.yaml" > "${WORKDIR}/60-backup-cronjobs.yaml"
kc apply -f "${WORKDIR}/60-backup-cronjobs.yaml" >/dev/null

if [[ "${OBSERVABILITY_ENABLED}" == "true" ]]; then
	ALERTMANAGER_SLACK_PROVISIONED="false"
	AM_WEBHOOK_SRC=""
	if [[ -n "${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE:-}" ]]; then
		if [[ ! -f "${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE}" || -L "${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE}" ]]; then
			printf 'ERROR: EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE must be a regular file\n' >&2
			exit 2
		fi
		AM_WEBHOOK_SRC="${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_FILE}"
	elif [[ -n "${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_URL:-}" ]]; then
		(
			umask 077
			printf '%s\n' "${EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_URL}" > "${WORKDIR}/alertmanager-slack-webhook.url"
		)
		chmod 600 "${WORKDIR}/alertmanager-slack-webhook.url"
		unset EASYSUBWAY_ALERTMANAGER_SLACK_WEBHOOK_URL
		AM_WEBHOOK_SRC="${WORKDIR}/alertmanager-slack-webhook.url"
	fi
	if [[ -n "${AM_WEBHOOK_SRC}" ]]; then
		python3 "${ALERTMANAGER_INSPECTOR_PY}" \
			--render-slack-secret \
			--webhook-file "${AM_WEBHOOK_SRC}" \
			--output-root "${WORKDIR}" \
			--alertmanager-out "${WORKDIR}/alertmanager-slack.yml" \
			--secret-out "${WORKDIR}/alertmanager-receiver-secret.json" \
			--secret-name alertmanager-receiver-config \
			--namespace "${NS}" >/dev/null
		chmod 600 "${WORKDIR}/alertmanager-slack.yml" "${WORKDIR}/alertmanager-receiver-secret.json"
		kc apply --server-side=true --field-manager=easysubway-deploy --force-conflicts -f "${WORKDIR}/alertmanager-receiver-secret.json" >/dev/null
		rm -f "${WORKDIR}/alertmanager-receiver-secret.json" "${WORKDIR}/alertmanager-slack-webhook.url"
		ALERTMANAGER_SLACK_PROVISIONED="true"
	fi

	ALERTMANAGER_CONFIG_SRC="${REPO_DIR}/infra/alertmanager/alertmanager.local.yml"
	ALERTMANAGER_CONFIG_ORIGIN="repo-local-default"
	REQUIRE_ALERTMANAGER_RECEIVER="${EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER:-false}"
	if [[ -n "${EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET:-}" ]]; then
		if [[ ! "${EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
			printf 'invalid EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET name\n' >&2
			exit 2
		fi
		am_secret_b64="$(kc get secret "${EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET}" -o 'jsonpath={.data.alertmanager\.yml}' 2>/dev/null || true)"
		if [[ -z "${am_secret_b64}" ]]; then
			printf 'ERROR: EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET=%s missing key alertmanager.yml\n' "${EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET}" >&2
			exit 1
		fi
		printf '%s' "${am_secret_b64}" | base64 -d > "${WORKDIR}/alertmanager-secret.yml"
		chmod 600 "${WORKDIR}/alertmanager-secret.yml"
		ALERTMANAGER_CONFIG_SRC="${WORKDIR}/alertmanager-secret.yml"
		ALERTMANAGER_CONFIG_ORIGIN="k8s-secret:${EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET}"
		REQUIRE_ALERTMANAGER_RECEIVER="true"
	elif [[ -f "${HOME_APP_DIR}/alertmanager.yml" ]]; then
		ALERTMANAGER_CONFIG_SRC="${HOME_APP_DIR}/alertmanager.yml"
		ALERTMANAGER_CONFIG_ORIGIN="host-override"
	elif [[ "${ALERTMANAGER_SLACK_PROVISIONED}" == "true" ]]; then
		ALERTMANAGER_CONFIG_SRC="${WORKDIR}/alertmanager-slack.yml"
		ALERTMANAGER_CONFIG_ORIGIN="k8s-secret:alertmanager-receiver-config"
		REQUIRE_ALERTMANAGER_RECEIVER="true"
	else
		default_am_secret_b64="$(kc get secret alertmanager-receiver-config -o 'jsonpath={.data.alertmanager\.yml}' 2>/dev/null || true)"
		if [[ -n "${default_am_secret_b64}" ]]; then
			printf '%s' "${default_am_secret_b64}" | base64 -d > "${WORKDIR}/alertmanager-secret.yml"
			chmod 600 "${WORKDIR}/alertmanager-secret.yml"
			ALERTMANAGER_CONFIG_SRC="${WORKDIR}/alertmanager-secret.yml"
			ALERTMANAGER_CONFIG_ORIGIN="k8s-secret:alertmanager-receiver-config"
			REQUIRE_ALERTMANAGER_RECEIVER="true"
		fi
	fi
	ALERTMANAGER_RECEIVER_STATUS="$(python3 "${ALERTMANAGER_INSPECTOR_PY}" "${ALERTMANAGER_CONFIG_SRC}")"
	if [[ "${ALERTMANAGER_RECEIVER_STATUS}" != "configured" ]]; then
		printf 'WARNING: alertmanager config (%s) has no external notification receiver (%s); Prometheus alerts will be dropped\n' \
			"${ALERTMANAGER_CONFIG_ORIGIN}" "${ALERTMANAGER_RECEIVER_STATUS}" >&2
		if [[ "${REQUIRE_ALERTMANAGER_RECEIVER}" == "true" ]]; then
			printf 'ERROR: EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER=true blocks deploying a null-only Alertmanager config\n' >&2
			exit 1
		fi
	fi
	kc create configmap prometheus-config \
		--from-file=prometheus.yml="${K8S_DIR}/prometheus.yml" \
		--from-file=alerts.yml="${K8S_DIR}/alerts.yml" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap alertmanager-config \
		--from-file=alertmanager.yml="${ALERTMANAGER_CONFIG_SRC}" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap alertmanager-templates \
		--from-file=email.tmpl="${REPO_DIR}/infra/alertmanager/templates/email.tmpl" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap loki-config \
		--from-file=loki-config.yml="${REPO_DIR}/infra/loki/loki.yml" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap alloy-config \
		--from-file=config.alloy="${K8S_DIR}/alloy.river" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap grafana-datasources \
		--from-file=prometheus.yml="${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" \
		--from-file=loki.yml="${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap grafana-dashboards-provider \
		--from-file=dashboards.yml="${REPO_DIR}/infra/grafana/provisioning/dashboards/dashboards-k3s.yml" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	kc create configmap grafana-dashboards-json \
		--from-file=error-ops.json="${REPO_DIR}/infra/grafana/provisioning/dashboards/json/error-ops.json" \
		--from-file=homeserver-ops.json="${REPO_DIR}/infra/grafana/provisioning/dashboards/json/homeserver-ops.json" \
		--from-file=journey-latency-slo.json="${REPO_DIR}/infra/grafana/provisioning/dashboards/json/journey-latency-slo.json" \
		--dry-run=client -o yaml | kc apply -f - >/dev/null
	PROMETHEUS_CONFIG_SHA256="$(sha256sum "${K8S_DIR}/prometheus.yml" "${K8S_DIR}/alerts.yml" | awk '{print $1}' | sha256sum | awk '{print $1}')"
	ALERTMANAGER_CONFIG_SHA256="$(sha256sum "${ALERTMANAGER_CONFIG_SRC}" "${REPO_DIR}/infra/alertmanager/templates/email.tmpl" | awk '{print $1}' | sha256sum | awk '{print $1}')"
	LOKI_CONFIG_SHA256="$(sha256sum "${REPO_DIR}/infra/loki/loki.yml" | awk '{print $1}')"
	GRAFANA_DATASOURCES_SHA256="$(sha256sum "${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" "${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml" | awk '{print $1}' | sha256sum | awk '{print $1}')"
	GRAFANA_DASHBOARDS_SHA256="$(sha256sum \
		"${REPO_DIR}/infra/grafana/provisioning/dashboards/dashboards-k3s.yml" \
		"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/error-ops.json" \
		"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/homeserver-ops.json" \
		"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/journey-latency-slo.json" \
		| awk '{print $1}' | sha256sum | awk '{print $1}')"
	ALLOY_CONFIG_SHA256="$(sha256sum "${K8S_DIR}/alloy.river" | awk '{print $1}')"
	sed \
		-e "s#__PROMETHEUS_CONFIG_SHA256__#${PROMETHEUS_CONFIG_SHA256}#g" \
		-e "s#__ALERTMANAGER_CONFIG_SHA256__#${ALERTMANAGER_CONFIG_SHA256}#g" \
		-e "s#__LOKI_CONFIG_SHA256__#${LOKI_CONFIG_SHA256}#g" \
		-e "s#__GRAFANA_DATASOURCES_SHA256__#${GRAFANA_DATASOURCES_SHA256}#g" \
		-e "s#__GRAFANA_DASHBOARDS_SHA256__#${GRAFANA_DASHBOARDS_SHA256}#g" \
		-e "s#__ALLOY_CONFIG_SHA256__#${ALLOY_CONFIG_SHA256}#g" \
		"${K8S_DIR}/70-observability.yaml" > "${WORKDIR}/70-observability.yaml"
	kc apply -f "${WORKDIR}/70-observability.yaml" >/dev/null
	kc rollout status deployment/public-edge-probe --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics public-edge-probe; exit 1; }
	kc rollout status deployment/alertmanager --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics alertmanager; exit 1; }
	kc rollout status deployment/prometheus --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics prometheus; exit 1; }
	kc rollout status deployment/loki --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics loki; exit 1; }
	kc rollout status deployment/grafana --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics grafana; exit 1; }
	kc rollout status deployment/alloy --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics alloy; exit 1; }
fi

# 4. 초기 MinIO 버킷 보장(loopback port-forward, 포트 일치)
start_port_forward svc/object-storage "${BUCKET_LOCAL_PORT}" 9000
python3 "${HELPER_PY}" ensure-minio-bucket "${COMPOSE_ENV}" "${BACKEND_ENV}" --port "${BUCKET_LOCAL_PORT}"
stop_port_forward

# 5. 백엔드 롤링 배포 + 새 파드 Journey V3 활성화/검증
sed \
	-e "s#__BACKEND_IMAGE__#${BACKEND_IMAGE}#g" \
	-e "s#__BACKEND_ENV_SHA256__#${BACKEND_ENV_SHA256}#g" \
	-e "s#__BACKEND_ENV_SECRET_NAME__#${BACKEND_ENV_SECRET_NAME}#g" \
	"${K8S_DIR}/20-backend.yaml" > "${WORKDIR}/20-backend.yaml"
if [[ "${GHCR_PULL_SECRET_PRESENT}" == "false" ]]; then
	awk '
		/^[[:space:]]*imagePullSecrets:[[:space:]]*$/ { skip_next = 1; next }
		skip_next && /^[[:space:]]*-[[:space:]]+name:[[:space:]]+ghcr-pull-secret[[:space:]]*$/ { skip_next = 0; next }
		{ skip_next = 0; print }
	' "${WORKDIR}/20-backend.yaml" > "${WORKDIR}/20-backend.yaml.tmp"
	mv "${WORKDIR}/20-backend.yaml.tmp" "${WORKDIR}/20-backend.yaml"
fi
kc apply -f "${WORKDIR}/20-backend.yaml" >/dev/null
BACKEND_APPLIED=1

new_pod=""
for _ in $(seq 1 120); do
	# 이번 배포의 env 해시 주석을 가진 활성(비종료·비실패) 파드만 고른다.
	# 탭 구분자를 사용해 빈 필드(Pending 상태 등)가 열 위치를 밀어내지 않도록 고정한다.
	new_pod="$(kc get pods -l app.kubernetes.io/name=backend \
		-o 'jsonpath={range .items[*]}{.metadata.name}{"\t"}{.spec.containers[0].image}{"\t"}{.metadata.annotations.easysubway\.io/backend-env-sha256}{"\t"}{.metadata.deletionTimestamp}{"\t"}{.status.phase}{"\n"}{end}' \
		| awk -F '\t' -v image="${BACKEND_IMAGE}" -v sha="${BACKEND_ENV_SHA256}" '$2 == image && $3 == sha && $4 == "" && $5 != "Failed" && $5 != "Succeeded" { print $1; exit }' || true)"
	[[ -n "${new_pod}" ]] && break
	sleep 3
done
if [[ -z "${new_pod}" ]]; then
	printf 'new backend pod did not start\n' >&2
	dump_workload_diagnostics backend
	exit 1
fi

# 시작 프로브(liveness 경로, 최대 360s)가 통과해 컨테이너가 started가 된 뒤에 포워딩한다.
if ! kc wait --for=jsonpath='{.status.containerStatuses[0].started}'=true "pod/${new_pod}" --timeout="${STARTUP_WAIT_TIMEOUT}" >/dev/null; then
	dump_workload_diagnostics backend
	printf 'new backend pod %s did not pass its startup probe\n' "${new_pod}" >&2
	exit 1
fi
start_port_forward "pod/${new_pod}" "${ACTIVATION_LOCAL_PORT}" 8080
wait_http_up "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}/actuator/health/liveness" 180 || { dump_workload_diagnostics backend; exit 1; }
wait_http_up "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}/actuator/health/readiness" 90 || { dump_workload_diagnostics backend; exit 1; }
journey_summary="$(python3 "${HELPER_PY}" activate-journey "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}" "${WORKDIR}/journey/journey-runtime.json")"
printf 'backend Journey V3 active: %s\n' "${journey_summary}"
stop_port_forward
kc rollout status deployment/backend --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics backend; exit 1; }

# 6. 에지(Caddy + 선택 cloudflared): 설정/시크릿 해시가 바뀔 때만 롤링(무조건 rollout restart 제거)
CADDYFILE_SHA256="$(sha256sum "${K8S_DIR}/Caddyfile" | awk '{print $1}')"
sed -e "s#__CADDYFILE_SHA256__#${CADDYFILE_SHA256}#g" "${K8S_DIR}/30-caddy.yaml" > "${WORKDIR}/30-caddy.yaml"
kc apply -f "${WORKDIR}/30-caddy.yaml" >/dev/null
kc rollout status deployment/caddy --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics caddy; exit 1; }

start_port_forward svc/caddy "${SMOKE_LOCAL_PORT}" 80
wait_http_up "http://127.0.0.1:${SMOKE_LOCAL_PORT}/actuator/health/readiness" 60
for blocked_path in "/actuator/prometheus" "/actuator" "/internal/probe"; do
	code="$(curl -sS -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${SMOKE_LOCAL_PORT}${blocked_path}")"
	if [[ "${code}" != "404" ]]; then
		printf 'edge security check failed: %s returned HTTP %s (expected 404)\n' "${blocked_path}" "${code}" >&2
		exit 1
	fi
done
stop_port_forward

if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	sed -e "s#__EDGE_SECRETS_SHA256__#${EDGE_SECRETS_SHA256}#g" "${K8S_DIR}/40-cloudflared.yaml" > "${WORKDIR}/40-cloudflared.yaml"
	kc apply -f "${WORKDIR}/40-cloudflared.yaml" >/dev/null
	kc rollout status deployment/cloudflared --timeout="${ROLLOUT_TIMEOUT}" || { dump_workload_diagnostics cloudflared; exit 1; }
else
	# 터널 토큰이 제거된 경우 잔존 cloudflared·edge-secrets를 정리한다.
	kc delete deployment/cloudflared secret/edge-secrets --ignore-not-found >/dev/null
fi

# 7. 활성 릴리스 상태 기록 + 오래된 불변 backend-env Secret 정리(최근 4개 보존)
install -m 600 "${WORKDIR}/journey/route-bundle-descriptor.json" "${SHARED_DIR}/route-bundle-descriptor.json.next"
mv "${SHARED_DIR}/route-bundle-descriptor.json.next" "${SHARED_DIR}/route-bundle-descriptor.json"
tmp_state="$(mktemp "${SHARED_DIR}/active-release.XXXXXX")"
chmod 600 "${tmp_state}"
{
	printf 'EASYSUBWAY_DEPLOY_SHA=%s\n' "${DEPLOY_SHA}"
	printf 'EASYSUBWAY_BACKEND_IMAGE=%s\n' "${BACKEND_IMAGE}"
	journey_generation="$(sed -nE 's/^export EASYSUBWAY_TRAFFIC_GENERATION=(.*)$/\1/p' "${WORKDIR}/journey/journey-runtime.sh" | tr -d "'")"
	printf 'EASYSUBWAY_TRAFFIC_GENERATION=%s\n' "${journey_generation}"
	printf 'EASYSUBWAY_DEPLOYED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "${tmp_state}"
mv "${tmp_state}" "${STATE_FILE}"

DEPLOY_SUCCEEDED=1
if [[ "${GHCR_PULL_SECRET_PRESENT}" == "false" ]]; then
	# 새 리비전(imagePullSecrets 제거본) 롤아웃이 확정된 뒤 잔존 ghcr-pull-secret을 정리해 롤백 시 기존 리비전 시크릿 유실을 막는다.
	kc delete secret ghcr-pull-secret --ignore-not-found >/dev/null 2>&1 || true
fi
# Flux가 관리하는 정적 Secret(backend-env)은 보존하고, Push 배포가 생성한 content-addressed Secret(backend-env-<12hex>)만 정리한다.
old_secrets="$(kc get secrets -l app.kubernetes.io/component=backend-env --sort-by=.metadata.creationTimestamp -o 'jsonpath={range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null \
	| awk -v active="${BACKEND_ENV_SECRET_NAME}" '$0 ~ /^backend-env-[a-f0-9]{12}$/ && $0 != active { items[++n] = $0 } END { for (i = 1; i <= n - 3; i++) print items[i] }' || true)"
while IFS= read -r stale_secret; do
	[[ -n "${stale_secret}" ]] || continue
	kc delete secret "${stale_secret}" --ignore-not-found >/dev/null 2>&1 || true
done <<< "${old_secrets}"
if [[ "${SKIP_DEPLOYER_TOKEN_ROTATE}" != "true" ]]; then
	rotate_args=(--max-age-days 25)
	if command -v crontab >/dev/null 2>&1; then
		rotate_args+=(--install-user-cron --cron-deploy-lock-file "${LOCK_FILE}")
	fi
	K3S_BINARY="${K3S_BINARY}" KUBECONFIG="${KUBECONFIG}" \
		bash "${REPO_DIR}/tools/deploy/rotate-homeserver-deployer-token.sh" "${rotate_args[@]}" 9>&-
fi
printf 'homeserver k3s deploy complete: sha=%s image=%s\n' "${DEPLOY_SHA}" "${BACKEND_IMAGE}"
