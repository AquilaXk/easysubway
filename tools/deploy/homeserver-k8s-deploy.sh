#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64) 단일 노드 k3s 불변 다이제스트 배포 스크립트(서버 안에서 sudo 없이 실행).
# - ghcr.io/aquilaxk/easysubway-backend@sha256:<64hex>만 허용한다(태그·latest 거부).
# - env 검증·Journey V3 prod 속성 생성은 homeserver-journey-helper.py를 그대로 쓴다.
# - 백엔드는 새 파드가 Journey V3 active readiness(루프백 활성화 완료)를 통과해야 Ready가 되는 무중단 롤링이다.
#   활성화는 새 파드로 port-forward(127.0.0.1)해서 한다. 실패하면 rollout undo로 직전 리비전으로 되돌린다.
# - 값(Secret)은 argv·로그에 남기지 않는다(kubectl apply -f - 로만 주입).

HOME_APP_DIR="${HOME_APP_DIR:?HOME_APP_DIR is required}"
REPO_DIR="${REPO_DIR:-${HOME_APP_DIR}/repo}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA is required}"
BACKEND_IMAGE="${BACKEND_IMAGE:?BACKEND_IMAGE is required}"
STAGED_ENV_FILE="${STAGED_ENV_FILE:?STAGED_ENV_FILE is required}"
ROUTE_BUNDLE_DESCRIPTOR_FILE="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_FILE:-}"
ROUTE_BUNDLE_DESCRIPTOR_URL="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL:-}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
KUBECONFIG="${KUBECONFIG:-${HOME}/.kube/easysubway.yaml}"
export KUBECONFIG
NS="easysubway"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-600s}"
ACTIVATION_LOCAL_PORT=18080
SMOKE_LOCAL_PORT=18081
BUCKET_LOCAL_PORT=9000

if [[ ! "${DEPLOY_SHA}" =~ ^[a-f0-9]{40}$ ]]; then
	printf 'invalid DEPLOY_SHA\n' >&2
	exit 2
fi
if [[ ! "${BACKEND_IMAGE}" =~ ^ghcr\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$ ]]; then
	printf 'BACKEND_IMAGE must be an immutable ghcr.io/aquilaxk/easysubway-backend@sha256 digest\n' >&2
	exit 2
fi
if [[ ! -f "${STAGED_ENV_FILE}" || -L "${STAGED_ENV_FILE}" ]]; then
	printf 'STAGED_ENV_FILE must be a regular file\n' >&2
	exit 2
fi
chmod 600 "${STAGED_ENV_FILE}"

for req_bin in curl flock python3 "${K3S_BINARY}"; do
	command -v "${req_bin}" >/dev/null 2>&1 || { printf 'required command missing on host: %s\n' "${req_bin}" >&2; exit 2; }
done
[[ -f "${KUBECONFIG}" ]] || { printf 'deployer kubeconfig missing: %s (run tools/platform/bootstrap-homeserver-k3s.sh once as root)\n' "${KUBECONFIG}" >&2; exit 2; }

HELPER_PY="${REPO_DIR}/tools/deploy/homeserver-journey-helper.py"
CONTRACTS_API_DIR="${REPO_DIR}/contracts/api"
K8S_DIR="${REPO_DIR}/infra/homeserver/k3s"
for req in "${HELPER_PY}" "${K8S_DIR}/10-data.yaml" "${K8S_DIR}/20-backend.yaml" "${K8S_DIR}/30-caddy.yaml" "${K8S_DIR}/40-cloudflared.yaml" "${K8S_DIR}/Caddyfile" "${REPO_DIR}/infra/homeserver/journey-profile-resource-policy.json"; do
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
	local url="$1" max_wait="$2" elapsed=0
	while (( elapsed < max_wait )); do
		if curl -fsS -m 3 "${url}" 2>/dev/null | grep -q '"UP"'; then return 0; fi
		sleep 2
		elapsed=$((elapsed + 2))
	done
	printf 'health probe failed for %s within %ss\n' "${url}" "${max_wait}" >&2
	return 1
}

cleanup_and_rollback() {
	local exit_code=$?
	stop_port_forward
	if [[ "${DEPLOY_SUCCEEDED}" -ne 1 && "${BACKEND_APPLIED}" -eq 1 ]]; then
		printf 'deploy failed; rolling back backend to the previous revision\n' >&2
		kc rollout undo deployment/backend >/dev/null 2>&1 || true
		kc rollout status deployment/backend --timeout=300s >&2 || true
	fi
	rm -rf "${WORKDIR}"
	exit "${exit_code}"
}
trap cleanup_and_rollback EXIT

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

JOURNEY_ARGS=(
	--deployment-env "${WORKDIR}/deployment.env"
	--backend-env "${BACKEND_ENV}"
	--contracts-dir "${CONTRACTS_API_DIR}"
	--backend-image "${BACKEND_IMAGE}"
	--deploy-sha "${DEPLOY_SHA}"
	--shared-dir "${SHARED_DIR}"
	--out-dir "${WORKDIR}/journey"
)
[[ -n "${ROUTE_BUNDLE_DESCRIPTOR_FILE}" ]] && JOURNEY_ARGS+=(--descriptor-file "${ROUTE_BUNDLE_DESCRIPTOR_FILE}")
[[ -n "${ROUTE_BUNDLE_DESCRIPTOR_URL}" ]] && JOURNEY_ARGS+=(--descriptor-url "${ROUTE_BUNDLE_DESCRIPTOR_URL}")
python3 "${HELPER_PY}" prepare-journey-env "${JOURNEY_ARGS[@]}"

# 2. 임시 Compose 스택 정리(볼륨은 보존). k3s가 같은 터널·역할을 이어받는다.
if command -v docker >/dev/null 2>&1; then
	for legacy in easysubway-cloudflared easysubway-caddy easysubway-backend easysubway-backend-standby easysubway-postgres easysubway-object-storage easysubway-backend-logs-init; do
		docker rm -f "${legacy}" >/dev/null 2>&1 || true
	done
fi

# 3. 공통 객체: Secret(stdin 주입)·ConfigMap·데이터 계층
python3 "${HELPER_PY}" render-k8s-secrets "${COMPOSE_ENV}" "${BACKEND_ENV}" "${WORKDIR}/journey/journey-runtime-env.json" \
	> "${WORKDIR}/secrets.json" 2> "${WORKDIR}/secrets.meta"
chmod 600 "${WORKDIR}/secrets.json"
BACKEND_ENV_SHA256="$(sed -nE 's/^backend-env-sha256=([a-f0-9]{64})$/\1/p' "${WORKDIR}/secrets.meta")"
[[ "${BACKEND_ENV_SHA256}" =~ ^[a-f0-9]{64}$ ]] || { printf 'backend env checksum missing\n' >&2; exit 1; }
# apply는 stringData에서 사라진 키를 data에서 지우지 못한다(폐기 키가 남아 백엔드가 기동을 거부한 사례).
# 삭제 후 생성으로 키 집합을 정확히 맞춘다. 실행 중인 파드는 이미 읽은 env를 그대로 쓴다.
kc delete -f "${WORKDIR}/secrets.json" --ignore-not-found >/dev/null
kc create -f "${WORKDIR}/secrets.json" >/dev/null
rm -f "${WORKDIR}/secrets.json"

kc create configmap journey-profile-resource-policy --from-file=journey-profile-resource-policy.json="${REPO_DIR}/infra/homeserver/journey-profile-resource-policy.json" --dry-run=client -o yaml | kc apply -f - >/dev/null
kc create configmap caddy-config --from-file=Caddyfile="${K8S_DIR}/Caddyfile" --dry-run=client -o yaml | kc apply -f - >/dev/null

kc apply -f "${K8S_DIR}/10-data.yaml" >/dev/null
kc rollout status statefulset/postgres --timeout="${ROLLOUT_TIMEOUT}"
kc rollout status deployment/object-storage --timeout="${ROLLOUT_TIMEOUT}"

# 4. 초기 MinIO 버킷 보장(loopback port-forward)
start_port_forward svc/object-storage "${BUCKET_LOCAL_PORT}" 9000
python3 "${HELPER_PY}" ensure-minio-bucket "${COMPOSE_ENV}" "${BACKEND_ENV}"
stop_port_forward

# 5. 백엔드 롤링 배포 + 새 파드 Journey V3 활성화
sed -e "s#__BACKEND_IMAGE__#${BACKEND_IMAGE}#g" -e "s#__BACKEND_ENV_SHA256__#${BACKEND_ENV_SHA256}#g" "${K8S_DIR}/20-backend.yaml" > "${WORKDIR}/20-backend.yaml"
kc apply -f "${WORKDIR}/20-backend.yaml" >/dev/null
BACKEND_APPLIED=1

new_pod=""
for _ in $(seq 1 120); do
	# 이번 배포의 env 해시 주석을 가진 파드만 고른다. 직전 실패 배포가 남긴 같은 이미지의 파드는 요청 신원이 달라 활성화가 CONFLICT로 거부된다.
	new_pod="$(kc get pods -l app.kubernetes.io/name=backend \
		-o 'jsonpath={range .items[*]}{.metadata.name} {.spec.containers[0].image} {.status.containerStatuses[0].ready} {.metadata.annotations.easysubway\.io/backend-env-sha256}{"\n"}{end}' \
		| awk -v image="${BACKEND_IMAGE}" -v sha="${BACKEND_ENV_SHA256}" '$2 == image && $3 != "true" && $4 == sha { print $1; exit }' || true)"
	[[ -n "${new_pod}" ]] && break
	sleep 3
done
if [[ -z "${new_pod}" ]]; then
	# 이미 Ready인 동일 파드(변경 없는 재배포)면 활성화를 건너뛴다.
	if kc rollout status deployment/backend --timeout=30s >/dev/null 2>&1; then
		printf 'backend already ready on %s; skipping activation\n' "${BACKEND_IMAGE}"
	else
		printf 'new backend pod did not start\n' >&2
		kc get pods -l app.kubernetes.io/name=backend >&2 || true
		exit 1
	fi
else
	# 시작 프로브(liveness 경로)가 통과해 컨테이너가 started가 된 뒤에 포워딩한다. 앱이 뜨기 전에 열어 둔 포워딩은 끊긴 채 남을 수 있다.
	if ! kc wait --for=jsonpath='{.status.containerStatuses[0].started}'=true "pod/${new_pod}" --timeout=300s >/dev/null; then
		kc logs "${new_pod}" --tail=80 >&2 || true
		printf 'new backend pod %s did not pass its startup probe\n' "${new_pod}" >&2
		exit 1
	fi
	start_port_forward "pod/${new_pod}" "${ACTIVATION_LOCAL_PORT}" 8080
	wait_http_up "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}/actuator/health/liveness" 180 || { kc logs "${new_pod}" --tail=80 >&2 || true; exit 1; }
	wait_http_up "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}/actuator/health/readiness" 90 || { kc logs "${new_pod}" --tail=80 >&2 || true; exit 1; }
	journey_summary="$(python3 "${HELPER_PY}" activate-journey "http://127.0.0.1:${ACTIVATION_LOCAL_PORT}" "${WORKDIR}/journey/journey-runtime.json")"
	printf 'backend Journey V3 active: %s\n' "${journey_summary}"
	stop_port_forward
fi
kc rollout status deployment/backend --timeout="${ROLLOUT_TIMEOUT}"

# 6. 에지(Caddy + 선택 cloudflared)
kc apply -f "${K8S_DIR}/30-caddy.yaml" >/dev/null
kc rollout restart deployment/caddy >/dev/null
kc rollout status deployment/caddy --timeout="${ROLLOUT_TIMEOUT}"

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
	kc apply -f "${K8S_DIR}/40-cloudflared.yaml" >/dev/null
	kc rollout restart deployment/cloudflared >/dev/null
	kc rollout status deployment/cloudflared --timeout="${ROLLOUT_TIMEOUT}"
fi

# 7. 활성 릴리스 상태 기록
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
printf 'homeserver k3s deploy complete: sha=%s image=%s\n' "${DEPLOY_SHA}" "${BACKEND_IMAGE}"
