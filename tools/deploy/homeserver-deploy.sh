#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64 Docker Compose) 불변 다이제스트 기반 무중단 블루/그린 배포 스크립트.
# - 태그 단독/latest 이미지를 거부하고 ghcr.io/aquilaxk/easysubway-backend@sha256:<64hex>만 허용한다.
# - Journey V3 prod 부팅 필수 속성(readiness + route-bundle-startup)을 검증·주입하고,
#   backend-standby(127.0.0.1:8082) 기동 -> readiness/Journey 활성화 -> Caddy 임시 전환 ->
#   본편 backend(127.0.0.1:8080) 교체 -> readiness/Journey 활성화 -> Caddy 본편 복귀 ->
#   standby 제거 순으로 무중단 승격한다.
# - 승격 중 실패하면 직전 active 다이제스트와 직전 env로 자동 롤백한다.

HOME_APP_DIR="${HOME_APP_DIR:?HOME_APP_DIR is required}"
REPO_DIR="${REPO_DIR:-${HOME_APP_DIR}/repo}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA is required}"
BACKEND_IMAGE="${BACKEND_IMAGE:?BACKEND_IMAGE is required}"
STAGED_ENV_FILE="${STAGED_ENV_FILE:?STAGED_ENV_FILE is required}"
DEPLOY_COMPOSE_PROJECT="${DEPLOY_COMPOSE_PROJECT:-easysubway}"
CADDY_HTTP_PORT="${EASYSUBWAY_CADDY_HTTP_PORT:-80}"
ROUTE_BUNDLE_DESCRIPTOR_FILE="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_FILE:-}"
ROUTE_BUNDLE_DESCRIPTOR_URL="${EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL:-}"

if [[ ! "${DEPLOY_SHA}" =~ ^[a-f0-9]{40}$ ]]; then
	printf 'invalid DEPLOY_SHA\n' >&2
	exit 2
fi
if [[ ! "${BACKEND_IMAGE}" =~ ^ghcr\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$ ]]; then
	printf 'BACKEND_IMAGE must be an immutable ghcr.io/aquilaxk/easysubway-backend@sha256 digest\n' >&2
	exit 2
fi
if [[ ! "${DEPLOY_COMPOSE_PROJECT}" =~ ^[A-Za-z0-9][A-Za-z0-9_-]*$ ]]; then
	printf 'invalid DEPLOY_COMPOSE_PROJECT\n' >&2
	exit 2
fi
if [[ ! "${CADDY_HTTP_PORT}" =~ ^[0-9]+$ ]] || (( CADDY_HTTP_PORT < 1 || CADDY_HTTP_PORT > 65535 )); then
	printf 'invalid EASYSUBWAY_CADDY_HTTP_PORT\n' >&2
	exit 2
fi
if [[ ! -f "${STAGED_ENV_FILE}" || -L "${STAGED_ENV_FILE}" ]]; then
	printf 'STAGED_ENV_FILE must be a regular file\n' >&2
	exit 2
fi
chmod 600 "${STAGED_ENV_FILE}"

for req_bin in docker curl flock python3; do
	if ! command -v "${req_bin}" >/dev/null 2>&1; then
		printf 'required command missing on host: %s\n' "${req_bin}" >&2
		exit 2
	fi
done

HELPER_PY="${REPO_DIR}/tools/deploy/homeserver-journey-helper.py"
CONTRACTS_API_DIR="${REPO_DIR}/contracts/api"
BASE_COMPOSE="${REPO_DIR}/infra/docker-compose.yml"
HS_COMPOSE="${REPO_DIR}/infra/homeserver/docker-compose.homeserver.yml"
for req_file in "${HELPER_PY}" "${BASE_COMPOSE}" "${HS_COMPOSE}"; do
	if [[ ! -f "${req_file}" ]]; then
		printf 'required deploy file not found: %s\n' "${req_file}" >&2
		exit 2
	fi
done
if [[ ! -d "${CONTRACTS_API_DIR}" ]]; then
	printf 'required contracts directory not found: %s\n' "${CONTRACTS_API_DIR}" >&2
	exit 2
fi

SHARED_DIR="${HOME_APP_DIR}/shared"
ENV_DIR="${SHARED_DIR}/env"
STATE_FILE="${SHARED_DIR}/active-release.env"
LOCK_FILE="${HOME_APP_DIR}/deploy.lock"
mkdir -p "${ENV_DIR}"
chmod 700 "${SHARED_DIR}" "${ENV_DIR}"

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
	printf 'another homeserver deploy is already running (%s)\n' "${LOCK_FILE}" >&2
	exit 1
fi

PREVIOUS_IMAGE=""
if [[ -f "${STATE_FILE}" ]]; then
	PREVIOUS_IMAGE="$(sed -nE 's/^EASYSUBWAY_BACKEND_IMAGE=(ghcr\.io\/aquilaxk\/easysubway-backend@sha256:[a-f0-9]{64})$/\1/p' "${STATE_FILE}" | head -n 1 || true)"
fi

WORKDIR="$(mktemp -d "${ENV_DIR}/run.XXXXXX")"
chmod 700 "${WORKDIR}"
ENV_SWAPPED=0
CADDY_SWITCHED=0
BACKEND_REPLACED=0
DEPLOY_SUCCEEDED=0
ACTIVE_BACKEND_TARGET="backend:8080"
CANDIDATE_COMPOSE_ENV=""
CANDIDATE_BACKEND_ENV=""
CURRENT_COMPOSE_ENV=""
CURRENT_BACKEND_ENV=""

wait_http_up() {
	local url="$1"
	local max_wait="$2"
	local elapsed=0
	while (( elapsed < max_wait )); do
		if curl -fsS -m 3 "${url}" 2>/dev/null | grep -q '"UP"'; then
			return 0
		fi
		sleep 2
		elapsed=$((elapsed + 2))
	done
	printf 'health probe failed for %s within %ss\n' "${url}" "${max_wait}" >&2
	return 1
}

compose_cmd() {
	local image_ref="$1"
	local compose_env_file="$2"
	local backend_env_file="$3"
	local active_backend="$4"
	shift 4
	env \
		EASYSUBWAY_BACKEND_IMAGE="${image_ref}" \
		EASYSUBWAY_BACKEND_ENV_FILE="${backend_env_file}" \
		EASYSUBWAY_CADDY_HTTP_PORT="${CADDY_HTTP_PORT}" \
		EASYSUBWAY_ACTIVE_BACKEND="${active_backend}" \
		docker compose \
			--project-name "${DEPLOY_COMPOSE_PROJECT}" \
			--env-file "${compose_env_file}" \
			-f "${BASE_COMPOSE}" \
			-f "${HS_COMPOSE}" \
			"$@"
}

cleanup_and_rollback() {
	local exit_code=$?
	if [[ "${DEPLOY_SUCCEEDED}" -ne 1 ]]; then
		local cleanup_compose_env="${CURRENT_COMPOSE_ENV:-${CANDIDATE_COMPOSE_ENV}}"
		local cleanup_backend_env="${CURRENT_BACKEND_ENV:-${CANDIDATE_BACKEND_ENV}}"
		if [[ "${ENV_SWAPPED}" -eq 1 && -f "${ENV_DIR}/compose.env.prev" && -f "${ENV_DIR}/backend.env.prev" && -f "${ENV_DIR}/journey-runtime.sh.prev" ]]; then
			mv -f "${ENV_DIR}/compose.env.prev" "${ENV_DIR}/compose.env"
			mv -f "${ENV_DIR}/backend.env.prev" "${ENV_DIR}/backend.env"
			mv -f "${ENV_DIR}/journey-runtime.sh.prev" "${ENV_DIR}/journey-runtime.sh"
			if [[ -f "${ENV_DIR}/journey-runtime.json.prev" ]]; then
				mv -f "${ENV_DIR}/journey-runtime.json.prev" "${ENV_DIR}/journey-runtime.json"
			fi
			# shellcheck disable=SC1091
			source "${ENV_DIR}/journey-runtime.sh"
			if [[ "${BACKEND_REPLACED}" -eq 1 && -n "${PREVIOUS_IMAGE}" ]]; then
				printf 'promotion failed after backend replacement; rolling back backend to %s\n' "${PREVIOUS_IMAGE}" >&2
				compose_cmd "${PREVIOUS_IMAGE}" "${ENV_DIR}/compose.env" "${ENV_DIR}/backend.env" "backend-standby:8080" up -d --force-recreate --no-deps backend || true
				if wait_http_up "http://127.0.0.1:8080/actuator/health/readiness" 120; then
					if [[ -f "${ENV_DIR}/journey-runtime.json" ]]; then
						python3 "${HELPER_PY}" activate-journey "http://127.0.0.1:8080" "${ENV_DIR}/journey-runtime.json" >&2 || true
					fi
				fi
				compose_cmd "${PREVIOUS_IMAGE}" "${ENV_DIR}/compose.env" "${ENV_DIR}/backend.env" "backend:8080" up -d --force-recreate --no-deps caddy || true
			elif [[ "${CADDY_SWITCHED}" -eq 1 && -n "${PREVIOUS_IMAGE}" ]]; then
				printf 'promotion failed before backend replacement; restoring caddy to previous backend\n' >&2
				compose_cmd "${PREVIOUS_IMAGE}" "${ENV_DIR}/compose.env" "${ENV_DIR}/backend.env" "backend:8080" up -d --force-recreate --no-deps caddy || true
			fi
		fi
		if [[ -n "${cleanup_compose_env}" && -f "${cleanup_compose_env}" && -n "${cleanup_backend_env}" && -f "${cleanup_backend_env}" ]]; then
			compose_cmd "${BACKEND_IMAGE}" "${cleanup_compose_env}" "${cleanup_backend_env}" "backend:8080" rm -sf backend-standby >/dev/null 2>&1 || true
		else
			docker rm -f easysubway-backend-standby >/dev/null 2>&1 || true
		fi
	fi
	rm -rf "${WORKDIR}"
	exit "${exit_code}"
}
trap cleanup_and_rollback EXIT

# 1. 외부 Docker 네트워크 보장 및 서브넷 검증 (contracts/release/platform-k3s-observability-contract.json)
if ! docker network inspect easysubway_default >/dev/null 2>&1; then
	docker network create --driver bridge --subnet 172.18.0.0/16 easysubway_default >/dev/null
else
	net_subnet="$(docker network inspect --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}' easysubway_default 2>/dev/null || true)"
	if [[ "${net_subnet}" != "172.18.0.0/16" ]]; then
		printf 'easysubway_default subnet mismatch: got %s (expected 172.18.0.0/16)\n' "${net_subnet}" >&2
		exit 1
	fi
fi

# 2. 환경 변수 분리 (compose.env / backend.env) + Journey 기본 설정 및 prod 필수 속성 검증·주입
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

CANDIDATE_COMPOSE_ENV="${WORKDIR}/prepared/compose.env"
CANDIDATE_BACKEND_ENV="${WORKDIR}/prepared/backend.env"
chmod 600 "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}"

# 선택적 Cloudflare Tunnel 토큰(값 출력 금지)
CF_TUNNEL_TOKEN="$(awk -F= '/^EASYSUBWAY_CF_TUNNEL_TOKEN=/{sub(/^EASYSUBWAY_CF_TUNNEL_TOKEN=/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${WORKDIR}/deployment.env" || true)"
if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	printf 'EASYSUBWAY_CF_TUNNEL_TOKEN=%s\n' "${CF_TUNNEL_TOKEN}" >> "${CANDIDATE_COMPOSE_ENV}"
fi

# Journey V3 prod 부팅 필수 속성(readiness + route-bundle-startup) 검증·생성
JOURNEY_HELPER_ARGS=(
	--deployment-env "${WORKDIR}/deployment.env"
	--backend-env "${CANDIDATE_BACKEND_ENV}"
	--contracts-dir "${CONTRACTS_API_DIR}"
	--backend-image "${BACKEND_IMAGE}"
	--deploy-sha "${DEPLOY_SHA}"
	--shared-dir "${SHARED_DIR}"
	--out-dir "${WORKDIR}/journey"
)
if [[ -n "${ROUTE_BUNDLE_DESCRIPTOR_FILE}" ]]; then
	JOURNEY_HELPER_ARGS+=(--descriptor-file "${ROUTE_BUNDLE_DESCRIPTOR_FILE}")
fi
if [[ -n "${ROUTE_BUNDLE_DESCRIPTOR_URL}" ]]; then
	JOURNEY_HELPER_ARGS+=(--descriptor-url "${ROUTE_BUNDLE_DESCRIPTOR_URL}")
fi
python3 "${HELPER_PY}" prepare-journey-env "${JOURNEY_HELPER_ARGS[@]}"
# shellcheck disable=SC1091
source "${WORKDIR}/journey/journey-runtime.sh"

# compose config 사전 검증 (비활성 tunnel 프로필 포함)
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" "${ACTIVE_BACKEND_TARGET}" config --quiet

# 3. 불변 후보 이미지 pull
docker pull "${BACKEND_IMAGE}"

# 4. 인프라 의존 서비스(postgres, object-storage, backend-logs-init) 기동 및 초기 버킷 보장
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" "${ACTIVE_BACKEND_TARGET}" up -d postgres object-storage backend-logs-init

wait_healthy() {
	local container="$1"
	local max_wait="$2"
	local elapsed=0
	while (( elapsed < max_wait )); do
		local status
		status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "${container}" 2>/dev/null || echo missing)"
		if [[ "${status}" == "healthy" ]]; then
			return 0
		fi
		sleep 2
		elapsed=$((elapsed + 2))
	done
	printf 'container %s did not become healthy within %ss\n' "${container}" "${max_wait}" >&2
	docker logs --tail 40 "${container}" >&2 || true
	return 1
}

wait_healthy "easysubway-postgres" 90
wait_healthy "easysubway-object-storage" 60

logs_init_rc="$(docker wait easysubway-backend-logs-init 2>/dev/null || echo 1)"
if [[ "${logs_init_rc}" != "0" ]]; then
	printf 'backend-logs-init exited with status %s\n' "${logs_init_rc}" >&2
	docker logs --tail 20 easysubway-backend-logs-init >&2 || true
	exit 1
fi

python3 "${HELPER_PY}" ensure-minio-bucket "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}"

# 5. 블루/그린 standby 사전 검증 (127.0.0.1:8082: liveness + readiness + Journey V3 활성화)
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" "${ACTIVE_BACKEND_TARGET}" up -d --force-recreate --no-deps backend-standby

if ! wait_http_up "http://127.0.0.1:8082/actuator/health/liveness" 120; then
	docker logs --tail 80 easysubway-backend-standby >&2 || true
	exit 1
fi
if ! wait_http_up "http://127.0.0.1:8082/actuator/health/readiness" 60; then
	printf 'standby readiness body: %s\n' "$(curl -sS -m 5 http://127.0.0.1:8082/actuator/health/readiness || echo unreachable)" >&2
	docker logs --tail 80 easysubway-backend-standby >&2 || true
	exit 1
fi
standby_journey_summary="$(python3 "${HELPER_PY}" activate-journey "http://127.0.0.1:8082" "${WORKDIR}/journey/journey-runtime.json")"
printf 'standby Journey V3 active: %s\n' "${standby_journey_summary}"

# 6. 직전 활성 env 백업 후 무중단 승격 (Caddy -> standby -> backend 교체 -> 활성화 -> Caddy -> backend)
if [[ -f "${ENV_DIR}/compose.env" ]]; then cp -p "${ENV_DIR}/compose.env" "${ENV_DIR}/compose.env.prev"; fi
if [[ -f "${ENV_DIR}/backend.env" ]]; then cp -p "${ENV_DIR}/backend.env" "${ENV_DIR}/backend.env.prev"; fi
if [[ -f "${ENV_DIR}/journey-runtime.sh" ]]; then cp -p "${ENV_DIR}/journey-runtime.sh" "${ENV_DIR}/journey-runtime.sh.prev"; fi
if [[ -f "${ENV_DIR}/journey-runtime.json" ]]; then cp -p "${ENV_DIR}/journey-runtime.json" "${ENV_DIR}/journey-runtime.json.prev"; fi

ENV_SWAPPED=1
install -m 600 "${CANDIDATE_COMPOSE_ENV}" "${ENV_DIR}/compose.env.next"
install -m 600 "${CANDIDATE_BACKEND_ENV}" "${ENV_DIR}/backend.env.next"
install -m 600 "${WORKDIR}/journey/journey-runtime.sh" "${ENV_DIR}/journey-runtime.sh.next"
install -m 600 "${WORKDIR}/journey/journey-runtime.json" "${ENV_DIR}/journey-runtime.json.next"
mv "${ENV_DIR}/compose.env.next" "${ENV_DIR}/compose.env"
mv "${ENV_DIR}/backend.env.next" "${ENV_DIR}/backend.env"
mv "${ENV_DIR}/journey-runtime.sh.next" "${ENV_DIR}/journey-runtime.sh"
mv "${ENV_DIR}/journey-runtime.json.next" "${ENV_DIR}/journey-runtime.json"
CURRENT_COMPOSE_ENV="${ENV_DIR}/compose.env"
CURRENT_BACKEND_ENV="${ENV_DIR}/backend.env"

# Caddy를 standby로 전환해 본편 backend 재생성 중 502 다운타임을 차단한다.
CADDY_SWITCHED=1
compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" "backend-standby:8080" up -d --force-recreate --no-deps caddy
if ! wait_http_up "http://127.0.0.1:${CADDY_HTTP_PORT}/actuator/health/readiness" 30; then
	docker logs --tail 40 easysubway-caddy >&2 || true
	exit 1
fi

# 본편 backend 교체 및 readiness + Journey V3 활성화
BACKEND_REPLACED=1
compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" "backend-standby:8080" up -d --force-recreate --no-deps backend
if ! wait_http_up "http://127.0.0.1:8080/actuator/health/liveness" 120; then
	docker logs --tail 80 easysubway-backend >&2 || true
	exit 1
fi
if ! wait_http_up "http://127.0.0.1:8080/actuator/health/readiness" 60; then
	printf 'backend readiness body: %s\n' "$(curl -sS -m 5 http://127.0.0.1:8080/actuator/health/readiness || echo unreachable)" >&2
	docker logs --tail 80 easysubway-backend >&2 || true
	exit 1
fi
backend_journey_summary="$(python3 "${HELPER_PY}" activate-journey "http://127.0.0.1:8080" "${ENV_DIR}/journey-runtime.json")"
printf 'backend Journey V3 active: %s\n' "${backend_journey_summary}"

# Caddy를 본편 backend로 복귀시키고 공개 에지 계약을 검증한다.
compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" "backend:8080" up -d --force-recreate --no-deps caddy
if ! wait_http_up "http://127.0.0.1:${CADDY_HTTP_PORT}/actuator/health/readiness" 30; then
	docker logs --tail 40 easysubway-caddy >&2 || true
	exit 1
fi

# 공개 에지 차단 검증 (/actuator/prometheus, /actuator, /internal/probe -> 404)
for blocked_path in "/actuator/prometheus" "/actuator" "/internal/probe"; do
	code="$(curl -sS -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${CADDY_HTTP_PORT}${blocked_path}")"
	if [[ "${code}" != "404" ]]; then
		printf 'edge security check failed: %s returned HTTP %s (expected 404)\n' "${blocked_path}" "${code}" >&2
		exit 1
	fi
done

# 7. standby 제거 및 선택적 Cloudflare Tunnel 기동 (토큰 비어 있음 fail-closed 확인)
compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" "backend:8080" rm -sf backend-standby
if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" "backend:8080" --profile tunnel up -d --no-deps cloudflared
fi

# 8. 검증된 descriptor 및 활성 릴리스 상태 기록, .prev 백업 정리
install -m 600 "${WORKDIR}/journey/route-bundle-descriptor.json" "${SHARED_DIR}/route-bundle-descriptor.json.next"
mv "${SHARED_DIR}/route-bundle-descriptor.json.next" "${SHARED_DIR}/route-bundle-descriptor.json"
tmp_state="$(mktemp "${SHARED_DIR}/active-release.XXXXXX")"
chmod 600 "${tmp_state}"
{
	printf 'EASYSUBWAY_DEPLOY_SHA=%s\n' "${DEPLOY_SHA}"
	printf 'EASYSUBWAY_BACKEND_IMAGE=%s\n' "${BACKEND_IMAGE}"
	printf 'EASYSUBWAY_TRAFFIC_GENERATION=%s\n' "${EASYSUBWAY_TRAFFIC_GENERATION}"
	printf 'EASYSUBWAY_DEPLOYED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "${tmp_state}"
mv "${tmp_state}" "${STATE_FILE}"
rm -f "${ENV_DIR}/compose.env.prev" "${ENV_DIR}/backend.env.prev" "${ENV_DIR}/journey-runtime.sh.prev" "${ENV_DIR}/journey-runtime.json.prev"

DEPLOY_SUCCEEDED=1
printf 'homeserver deploy complete: sha=%s image=%s trafficGeneration=%s\n' "${DEPLOY_SHA}" "${BACKEND_IMAGE}" "${EASYSUBWAY_TRAFFIC_GENERATION}"
