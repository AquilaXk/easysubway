#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64) k3s 관측성 스택(70-observability.yaml + 6종 ConfigMap) 부트스트랩·비상 수동 복구 스크립트(CI 미연동).
# - 정규 관측 설정 변경은 main 커밋을 통해 Flux GitOps(infra/gitops/base + infra/{loki,grafana,alertmanager})가 조정한다.
# - homeserver-k8s-deploy.sh와 동일한 ${HOME_APP_DIR}/deploy.lock 배타 잠금을 공유한다.
# - ConfigMap 6종 적용 → 5종 SHA-256 해시 주석 치환 → 6종 Deployment 롤아웃 수렴 →
#   루프백 port-forward로 라이브 Prometheus /-/ready · /api/v1/status/config · /api/v1/rules 검증 뒤 JSON 영수증을 stdout으로 출력한다.

HOME_APP_DIR="${HOME_APP_DIR:?HOME_APP_DIR is required}"
REPO_DIR="${REPO_DIR:-${HOME_APP_DIR}/repo}"
DEPLOY_SHA="${DEPLOY_SHA:?DEPLOY_SHA is required}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
KUBECONFIG="${KUBECONFIG:-${HOME:+${HOME}/.kube/easysubway.yaml}}"
export KUBECONFIG
NS="easysubway"
ROLLOUT_TIMEOUT="${ROLLOUT_TIMEOUT:-600s}"
PROMETHEUS_LOCAL_PORT="${PROMETHEUS_LOCAL_PORT:-19090}"

if [[ ! "${DEPLOY_SHA}" =~ ^[a-f0-9]{40}$ ]]; then
	printf 'invalid DEPLOY_SHA\n' >&2
	exit 2
fi
if [[ ! "${HOME_APP_DIR}" =~ ^/[A-Za-z0-9._/-]+$ || "${HOME_APP_DIR}" == *..* ]]; then
	printf 'invalid HOME_APP_DIR\n' >&2
	exit 2
fi
if [[ ! "${PROMETHEUS_LOCAL_PORT}" =~ ^[0-9]+$ ]] || (( PROMETHEUS_LOCAL_PORT < 1 || PROMETHEUS_LOCAL_PORT > 65535 )); then
	printf 'invalid PROMETHEUS_LOCAL_PORT: %s\n' "${PROMETHEUS_LOCAL_PORT}" >&2
	exit 2
fi

for req_bin in curl flock python3 sha256sum "${K3S_BINARY}"; do
	command -v "${req_bin}" >/dev/null 2>&1 || { printf 'required command missing on host: %s\n' "${req_bin}" >&2; exit 2; }
done
[[ -f "${KUBECONFIG}" ]] || { printf 'deployer kubeconfig missing: %s\n' "${KUBECONFIG}" >&2; exit 2; }

K8S_DIR="${REPO_DIR}/infra/homeserver/k3s"
ALERTMANAGER_INSPECTOR_PY="${REPO_DIR}/tools/deploy/lib/inspect-alertmanager-receiver.py"
for req in \
	"${ALERTMANAGER_INSPECTOR_PY}" \
	"${K8S_DIR}/50-network-policy.yaml" \
	"${K8S_DIR}/70-observability.yaml" \
	"${K8S_DIR}/prometheus.yml" \
	"${K8S_DIR}/alerts.yml" \
	"${K8S_DIR}/alloy.river" \
	"${REPO_DIR}/infra/alertmanager/alertmanager.local.yml" \
	"${REPO_DIR}/infra/alertmanager/templates/email.tmpl" \
	"${REPO_DIR}/infra/loki/loki.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/dashboards/dashboards-k3s.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/error-ops.json" \
	"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/homeserver-ops.json" \
	"${REPO_DIR}/infra/grafana/provisioning/dashboards/json/journey-latency-slo.json"; do
	[[ -f "${req}" ]] || { printf 'required observability deploy file not found: %s\n' "${req}" >&2; exit 2; }
done

kc() { "${K3S_BINARY}" kubectl -n "${NS}" "$@"; }

LOCK_FILE="${HOME_APP_DIR}/deploy.lock"
mkdir -p "${HOME_APP_DIR}"
exec 9>"${LOCK_FILE}"
flock -n 9 || { printf 'another homeserver deploy is already running (%s)\n' "${LOCK_FILE}" >&2; exit 1; }

kc get deployments >/dev/null 2>&1 || { printf 'cannot reach the k3s API with %s\n' "${KUBECONFIG}" >&2; exit 1; }

WORKDIR="$(mktemp -d "${TMPDIR:-/tmp}/easysubway-obs.XXXXXX")"
chmod 700 "${WORKDIR}"
PF_PID=""

stop_port_forward() {
	if [[ -n "${PF_PID}" ]]; then
		kill "${PF_PID}" >/dev/null 2>&1 || true
		wait "${PF_PID}" 2>/dev/null || true
		PF_PID=""
	fi
}

cleanup() {
	stop_port_forward
	rm -rf "${WORKDIR}"
}
trap cleanup EXIT

start_port_forward() {
	local target="$1" local_port="$2" remote_port="$3"
	stop_port_forward
	if (exec 3<>"/dev/tcp/127.0.0.1/${local_port}") 2>/dev/null; then
		printf 'local port %s is already in use by a stale listener\n' "${local_port}" >&2
		return 1
	fi
	for _ in $(seq 1 30); do
		"${K3S_BINARY}" kubectl -n "${NS}" port-forward --address 127.0.0.1 "${target}" "${local_port}:${remote_port}" >/dev/null 2>&1 9>&- &
		PF_PID=$!
		for _ in 1 2 3 4 5; do
			if (exec 3<>"/dev/tcp/127.0.0.1/${local_port}") 2>/dev/null; then return 0; fi
			kill -0 "${PF_PID}" 2>/dev/null || break
			sleep 1
		done
		stop_port_forward
		sleep 2
	done
	printf 'port-forward to %s did not open\n' "${target}" >&2
	return 1
}

dump_workload_diagnostics() {
	local app_name="$1"
	printf 'rollout failed for app=%s; dumping workload conditions, pod status, events, and container logs\n' "${app_name}" >&2
	kc get deployments,replicasets -l "app.kubernetes.io/name=${app_name}" -o wide >&2 || true
	kc get pods -l "app.kubernetes.io/name=${app_name}" -o wide >&2 || true
	kc get events --field-selector "involvedObject.name=${app_name}" --sort-by=.lastTimestamp >&2 || true
	local pod_name
	while IFS= read -r pod_name; do
		[[ -n "${pod_name}" ]] || continue
		kc get events --field-selector "involvedObject.kind=Pod,involvedObject.name=${pod_name}" --sort-by=.lastTimestamp >&2 || true
		kc logs "${pod_name}" --all-containers --prefix=true --tail=80 --previous >&2 2>/dev/null || true
		kc logs "${pod_name}" --all-containers --prefix=true --tail=80 >&2 || true
	done < <(kc get pods -l "app.kubernetes.io/name=${app_name}" -o 'jsonpath={range .items[*]}{.metadata.name}{"\n"}{end}' 2>/dev/null || true)
}

# 1. NetworkPolicy 및 관측 ConfigMap 적용
# 선택적 Slack webhook이 전달되면 alertmanager-receiver-config Secret을 원자적으로 생성·갱신한다(값은 로그/stdout에 출력 금지).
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

# 우선순위: EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET > ${HOME_APP_DIR}/alertmanager.yml > 기본 K8s Secret(alertmanager-receiver-config) > 저장소 기본(alertmanager.local.yml).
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

kc apply -f "${K8S_DIR}/50-network-policy.yaml" >/dev/null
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

# 2. 6종 설정 해시 주석 치환 및 70-observability.yaml 적용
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

# 3. 6종 관측 Deployment 롤아웃 수렴 검증
for app in public-edge-probe alertmanager prometheus loki grafana alloy; do
	kc rollout status "deployment/${app}" --timeout="${ROLLOUT_TIMEOUT}" >&2 || { dump_workload_diagnostics "${app}"; exit 1; }
done

# 4. 루프백 port-forward로 라이브 Prometheus ready · config · rules 검증
start_port_forward svc/prometheus "${PROMETHEUS_LOCAL_PORT}" 9090
prom_ready=0
for _ in $(seq 1 30); do
	if curl -fsS -m 5 "http://127.0.0.1:${PROMETHEUS_LOCAL_PORT}/-/ready" >/dev/null 2>&1; then
		prom_ready=1
		break
	fi
	sleep 2
done
if [[ "${prom_ready}" -ne 1 ]]; then
	dump_workload_diagnostics prometheus
	printf 'prometheus /-/ready did not return 200\n' >&2
	exit 1
fi

curl -fsS -m 10 "http://127.0.0.1:${PROMETHEUS_LOCAL_PORT}/api/v1/status/config" > "${WORKDIR}/prom-config.json"
curl -fsS -m 10 "http://127.0.0.1:${PROMETHEUS_LOCAL_PORT}/api/v1/rules" > "${WORKDIR}/prom-rules.json"
stop_port_forward

python3 - "${DEPLOY_SHA}" \
	"${PROMETHEUS_CONFIG_SHA256}" \
	"${ALERTMANAGER_CONFIG_SHA256}" \
	"${LOKI_CONFIG_SHA256}" \
	"${GRAFANA_DATASOURCES_SHA256}" \
	"${ALLOY_CONFIG_SHA256}" \
	"${WORKDIR}/prom-config.json" \
	"${WORKDIR}/prom-rules.json" \
	"${ALERTMANAGER_CONFIG_ORIGIN}" \
	"${ALERTMANAGER_RECEIVER_STATUS}" \
	"${GRAFANA_DASHBOARDS_SHA256}" <<'PY'
import json
import sys
from pathlib import Path

(
    deploy_sha,
    prom_sha,
    am_sha,
    loki_sha,
    grafana_sha,
    alloy_sha,
    config_path,
    rules_path,
) = sys.argv[1:9]
am_origin = sys.argv[9] if len(sys.argv) > 9 else "repo-local-default"
am_receiver_status = sys.argv[10] if len(sys.argv) > 10 else "null_only"
grafana_dashboards_sha = sys.argv[11] if len(sys.argv) > 11 else ""

config_payload = json.loads(Path(config_path).read_text(encoding="utf-8"))
rules_payload = json.loads(Path(rules_path).read_text(encoding="utf-8"))
if config_payload.get("status") != "success":
    raise SystemExit(f"prometheus /api/v1/status/config status={config_payload.get('status')}")
if rules_payload.get("status") != "success":
    raise SystemExit(f"prometheus /api/v1/rules status={rules_payload.get('status')}")

config_yaml = (config_payload.get("data") or {}).get("yaml") or ""
expected_jobs = [
    "easysubway-backend",
    "backend_app_metrics",
    "public_edge_probe",
    "cloudflared_metrics",
    "minio_cluster_metrics",
    "minio_bucket_metrics",
    "loki_metrics",
    "alertmanager_metrics",
    "alloy_metrics",
    "homeserver_backup_metrics",
    "source_freshness_metrics",
]
missing_jobs = [job for job in expected_jobs if f"job_name: {job}" not in config_yaml and f'job_name: "{job}"' not in config_yaml]
if missing_jobs:
    raise SystemExit(f"live prometheus config missing expected jobs: {missing_jobs}")

groups = (rules_payload.get("data") or {}).get("groups") or []
rule_count = sum(len(group.get("rules") or []) for group in groups)
bad_rules = [
    rule.get("name")
    for group in groups
    for rule in (group.get("rules") or [])
    if rule.get("health") == "err"
]
if rule_count == 0 or bad_rules:
    raise SystemExit(f"live prometheus rules invalid: rule_count={rule_count} bad_rules={bad_rules}")

receipt = {
    "schemaVersion": "HOMESERVER_K3S_OBSERVABILITY_DEPLOY_RECEIPT_V1",
    "runtime": "homeserver-k3s",
    "commit": deploy_sha,
    "digests": {
        "prometheusConfigSha256": prom_sha,
        "alertmanagerConfigSha256": am_sha,
        "lokiConfigSha256": loki_sha,
        "grafanaDatasourcesSha256": grafana_sha,
        "grafanaDashboardsSha256": grafana_dashboards_sha,
        "alloyConfigSha256": alloy_sha,
    },
    "deployments": [
        "public-edge-probe",
        "alertmanager",
        "prometheus",
        "loki",
        "grafana",
        "alloy",
    ],
    "prometheusVerification": {
        "ready": True,
        "verifiedJobs": expected_jobs,
        "ruleGroups": len(groups),
        "rules": rule_count,
    },
    "alertmanagerVerification": {
        "configOrigin": am_origin,
        "receiverStatus": am_receiver_status,
    },
}
print(json.dumps(receipt, indent=2))
PY
