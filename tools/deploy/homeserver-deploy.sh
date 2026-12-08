#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64 Docker Compose) 불변 다이제스트 기반 블루/그린 배포 스크립트.
# - 태그 단독/latest 이미지를 거부하고 ghcr.io/aquilaxk/easysubway-backend@sha256:<64hex>만 허용한다.
# - backend-standby(127.0.0.1:8082)로 기동·liveness 검증 후 본편 backend(127.0.0.1:8080) + caddy(127.0.0.1:80)로 승격한다.
# - 승격 중 실패하면 직전 active 다이제스트로 자동 롤백한다.

HOME_APP_DIR="${HOME_APP_DIR:?HOME_APP_DIR is required}"
REPO_DIR="${REPO_DIR:-${HOME_APP_DIR}/repo}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA is required}"
BACKEND_IMAGE="${BACKEND_IMAGE:?BACKEND_IMAGE is required}"
STAGED_ENV_FILE="${STAGED_ENV_FILE:?STAGED_ENV_FILE is required}"
DEPLOY_COMPOSE_PROJECT="${DEPLOY_COMPOSE_PROJECT:-easysubway}"
CADDY_HTTP_PORT="${EASYSUBWAY_CADDY_HTTP_PORT:-80}"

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
if [[ ! -f "${STAGED_ENV_FILE}" || -L "${STAGED_ENV_FILE}" ]]; then
	printf 'STAGED_ENV_FILE must be a regular file\n' >&2
	exit 2
fi
chmod 600 "${STAGED_ENV_FILE}"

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

BASE_COMPOSE="${REPO_DIR}/infra/docker-compose.yml"
HS_COMPOSE="${REPO_DIR}/infra/homeserver/docker-compose.homeserver.yml"
if [[ ! -f "${BASE_COMPOSE}" || ! -f "${HS_COMPOSE}" ]]; then
	printf 'compose files not found under %s\n' "${REPO_DIR}" >&2
	exit 2
fi

WORKDIR="$(mktemp -d "${ENV_DIR}/run.XXXXXX")"
chmod 700 "${WORKDIR}"
PROMOTING=0
DEPLOY_SUCCEEDED=0

compose_cmd() {
	local image_ref="$1"
	local compose_env_file="$2"
	local backend_env_file="$3"
	shift 3
	env \
		EASYSUBWAY_BACKEND_IMAGE="${image_ref}" \
		EASYSUBWAY_BACKEND_ENV_FILE="${backend_env_file}" \
		EASYSUBWAY_CADDY_HTTP_PORT="${CADDY_HTTP_PORT}" \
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
		compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV:-${WORKDIR}/compose.env}" "${CURRENT_BACKEND_ENV:-${WORKDIR}/backend.env}" rm -sf backend-standby >/dev/null 2>&1 || true
		if [[ "${PROMOTING}" -eq 1 && -n "${PREVIOUS_IMAGE}" && -f "${ENV_DIR}/compose.env" && -f "${ENV_DIR}/backend.env" ]]; then
			printf 'promotion failed; rolling back backend to %s\n' "${PREVIOUS_IMAGE}" >&2
			compose_cmd "${PREVIOUS_IMAGE}" "${ENV_DIR}/compose.env" "${ENV_DIR}/backend.env" up -d --force-recreate --no-deps backend caddy || true
		fi
	fi
	rm -rf "${WORKDIR}"
	exit "${exit_code}"
}
trap cleanup_and_rollback EXIT

# 1. 외부 Docker 네트워크 보장 (contracts/release/platform-k3s-observability-contract.json)
if ! docker network inspect easysubway_default >/dev/null 2>&1; then
	docker network create --driver bridge --subnet 172.18.0.0/16 easysubway_default >/dev/null
fi

# 2. 환경 변수 분리 (compose.env / backend.env) + Journey 기본 설정 주입
cp "${STAGED_ENV_FILE}" "${WORKDIR}/deployment.env"
chmod 600 "${WORKDIR}/deployment.env"
if command -v node >/dev/null 2>&1; then
	RUNNER_TEMP="${WORKDIR}" node "${REPO_DIR}/tools/platform/inject-journey-runtime-settings.mjs"
fi
mkdir -p "${WORKDIR}/prepared"
chmod 700 "${WORKDIR}/prepared"
bash "${REPO_DIR}/tools/deploy/prepare-deployment-env.sh" \
	"${WORKDIR}/deployment.env" \
	"${REPO_DIR}/tools/deploy/compose-server-env.allowlist" \
	"${REPO_DIR}/tools/deploy/backend-app-env.allowlist" \
	"${WORKDIR}/prepared"

# prepare-deployment-env.sh가 생성한 파일의 소유권/권한 고정
CANDIDATE_COMPOSE_ENV="${WORKDIR}/prepared/compose.env"
CANDIDATE_BACKEND_ENV="${WORKDIR}/prepared/backend.env"
chmod 600 "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}"

# 선택적 Cloudflare Tunnel 토큰(값 출력 금지)
CF_TUNNEL_TOKEN="$(awk -F= '/^EASYSUBWAY_CF_TUNNEL_TOKEN=/{sub(/^EASYSUBWAY_CF_TUNNEL_TOKEN=/,""); gsub(/^["'\'']|["'\'']$/,""); print; exit}' "${WORKDIR}/deployment.env" || true)"
if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	printf 'EASYSUBWAY_CF_TUNNEL_TOKEN=%s\n' "${CF_TUNNEL_TOKEN}" >> "${CANDIDATE_COMPOSE_ENV}"
fi

# compose config 사전 검증
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" config --quiet

# 3. 불변 후보 이미지 pull
docker pull "${BACKEND_IMAGE}"

# 4. 인프라 의존 서비스(postgres, object-storage, backend-logs-init) 기동
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" up -d postgres object-storage backend-logs-init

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

# 5. 블루/그린 standby 사전 검증 (127.0.0.1:8082)
compose_cmd "${BACKEND_IMAGE}" "${CANDIDATE_COMPOSE_ENV}" "${CANDIDATE_BACKEND_ENV}" up -d --force-recreate --no-deps backend-standby

wait_http_liveness() {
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
	printf 'liveness probe failed for %s within %ss\n' "${url}" "${max_wait}" >&2
	return 1
}

if ! wait_http_liveness "http://127.0.0.1:8082/actuator/health/liveness" 120; then
	docker logs --tail 80 easysubway-backend-standby >&2 || true
	exit 1
fi
printf 'standby liveness OK; readiness snapshot: %s\n' "$(curl -sS -m 5 http://127.0.0.1:8082/actuator/health/readiness || echo unreachable)"

# 6. 활성 env 승격 및 본편 backend + caddy 전환
PROMOTING=1
install -m 600 "${CANDIDATE_COMPOSE_ENV}" "${ENV_DIR}/compose.env.next"
install -m 600 "${CANDIDATE_BACKEND_ENV}" "${ENV_DIR}/backend.env.next"
mv "${ENV_DIR}/compose.env.next" "${ENV_DIR}/compose.env"
mv "${ENV_DIR}/backend.env.next" "${ENV_DIR}/backend.env"
CURRENT_COMPOSE_ENV="${ENV_DIR}/compose.env"
CURRENT_BACKEND_ENV="${ENV_DIR}/backend.env"

compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" up -d --force-recreate --no-deps backend caddy

if ! wait_http_liveness "http://127.0.0.1:8080/actuator/health/liveness" 120; then
	docker logs --tail 80 easysubway-backend >&2 || true
	exit 1
fi
if ! wait_http_liveness "http://127.0.0.1:${CADDY_HTTP_PORT}/actuator/health/liveness" 30; then
	docker logs --tail 40 easysubway-caddy >&2 || true
	exit 1
fi

# 공개 에지 차단 검증 (/actuator/prometheus, /internal/probe -> 404)
for blocked_path in "/actuator/prometheus" "/actuator" "/internal/probe"; do
	code="$(curl -sS -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${CADDY_HTTP_PORT}${blocked_path}")"
	if [[ "${code}" != "404" ]]; then
		printf 'edge security check failed: %s returned HTTP %s (expected 404)\n' "${blocked_path}" "${code}" >&2
		exit 1
	fi
done

# 7. standby 제거 및 선택적 Cloudflare Tunnel 기동
compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" rm -sf backend-standby
if [[ -n "${CF_TUNNEL_TOKEN}" ]]; then
	compose_cmd "${BACKEND_IMAGE}" "${CURRENT_COMPOSE_ENV}" "${CURRENT_BACKEND_ENV}" --profile tunnel up -d --no-deps cloudflared
fi

# 8. 활성 릴리스 상태 기록
tmp_state="$(mktemp "${SHARED_DIR}/active-release.XXXXXX")"
chmod 600 "${tmp_state}"
{
	printf 'EASYSUBWAY_DEPLOY_SHA=%s\n' "${DEPLOY_SHA}"
	printf 'EASYSUBWAY_BACKEND_IMAGE=%s\n' "${BACKEND_IMAGE}"
	printf 'EASYSUBWAY_DEPLOYED_AT=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
} > "${tmp_state}"
mv "${tmp_state}" "${STATE_FILE}"

DEPLOY_SUCCEEDED=1
printf 'homeserver deploy complete: sha=%s image=%s\n' "${DEPLOY_SHA}" "${BACKEND_IMAGE}"
