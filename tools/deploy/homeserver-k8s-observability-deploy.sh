#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null

# 홈서버(x86_64) k3s 관측성 스택(70-observability.yaml + 6종 ConfigMap) 전용 배포·검증 스크립트.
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
for req in \
	"${K8S_DIR}/50-network-policy.yaml" \
	"${K8S_DIR}/70-observability.yaml" \
	"${K8S_DIR}/prometheus.yml" \
	"${K8S_DIR}/alerts.yml" \
	"${K8S_DIR}/alloy.river" \
	"${REPO_DIR}/infra/alertmanager/alertmanager.local.yml" \
	"${REPO_DIR}/infra/alertmanager/templates/email.tmpl" \
	"${REPO_DIR}/infra/loki/loki.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" \
	"${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml"; do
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

# 1. NetworkPolicy 및 6종 관측 ConfigMap 적용
# 호스트에 운영용 ${HOME_APP_DIR}/alertmanager.yml이 있으면 우선 사용하고, 없으면 저장소 기본(alertmanager.local.yml)을 사용한다.
ALERTMANAGER_CONFIG_SRC="${REPO_DIR}/infra/alertmanager/alertmanager.local.yml"
ALERTMANAGER_CONFIG_ORIGIN="repo-local-default"
if [[ -f "${HOME_APP_DIR}/alertmanager.yml" ]]; then
	ALERTMANAGER_CONFIG_SRC="${HOME_APP_DIR}/alertmanager.yml"
	ALERTMANAGER_CONFIG_ORIGIN="host-override"
fi

inspect_alertmanager_receiver_status() {
	python3 -c '
import re, sys
from pathlib import Path

def strip_comment(line):
    quote = None
    escaped = False
    for i, ch in enumerate(line):
        if quote == "\"":
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == "\"":
                quote = None
        elif quote == "\x27":
            if ch == "\x27":
                quote = None
        else:
            if ch in ("\x27", "\""):
                quote = ch
            elif ch == "#" and (i == 0 or line[i - 1].isspace()):
                return line[:i].rstrip()
    return line.rstrip()

def unquote(val):
    val = val.strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("\x27", "\""):
        return val[1:-1]
    return val

def non_empty_flow_list(rest):
    val = rest.strip()
    if not val or val in ("[]", "null", "~"):
        return False
    if val.startswith("[") and val.endswith("]"):
        return bool(re.sub(r"[\s,{}\[\]]+", "", val[1:-1]))
    return True

raw = Path(sys.argv[1]).read_text(encoding="utf-8")
lines = []
for raw_line in raw.splitlines():
    cleaned = strip_comment(raw_line)
    if cleaned.strip():
        lines.append((len(cleaned) - len(cleaned.lstrip(" ")), cleaned.strip()))

integration_re = re.compile(
    r"^(?:email|webhook|slack|pagerduty|opsgenie|wechat|victorops|pushover|sns|telegram|discord|webex|msteams|msteamsv2|jira|rocketchat)_configs\s*:(.*)$"
)
section = None
route_child_indent = None
route_skip_indent = None
root_receiver = ""
recv_list_indent = None
receivers = {}
item_name = None
item_has_cfg = False
item_field_indent = None

def flush_item():
    global item_name, item_has_cfg, item_field_indent
    if item_name is not None:
        receivers[item_name] = receivers.get(item_name, False) or item_has_cfg
    item_name = None
    item_has_cfg = False
    item_field_indent = None

def handle_receiver_kv(kv_text, kv_indent, idx):
    global item_name, item_has_cfg, item_field_indent
    if item_field_indent is None:
        item_field_indent = kv_indent
    elif kv_indent != item_field_indent:
        return
    m_name = re.match(r"^name\s*:\s*(.+)$", kv_text)
    if m_name:
        item_name = unquote(m_name.group(1))
        return
    m_cfg = integration_re.match(kv_text)
    if not m_cfg:
        return
    rest = m_cfg.group(1).strip()
    if rest:
        if non_empty_flow_list(rest):
            item_has_cfg = True
    elif idx + 1 < len(lines):
        next_indent, next_text = lines[idx + 1]
        is_top_level = next_indent == 0 and not next_text.startswith("-")
        is_next_recv = recv_list_indent is not None and next_indent == recv_list_indent and bool(re.match(r"^-(?:\s|$)", next_text))
        if not is_top_level and not is_next_recv and next_indent >= kv_indent and re.match(r"^-(?:\s|$)", next_text):
            if next_text[1:].strip() != "{}":
                item_has_cfg = True

for idx, (indent, text) in enumerate(lines):
    if indent == 0 and not (section == "receivers" and re.match(r"^-(?:\s|$)", text)):
        flush_item()
        route_child_indent = None
        route_skip_indent = None
        recv_list_indent = None
        if re.match(r"^route\s*:$", text):
            section = "route"
        elif re.match(r"^receivers\s*:$", text):
            section = "receivers"
        else:
            section = None
        continue
    if section == "route":
        if route_child_indent is None:
            route_child_indent = indent
        if route_skip_indent is not None:
            if indent > route_skip_indent or (indent == route_skip_indent and re.match(r"^-(?:\s|$)", text)):
                continue
            route_skip_indent = None
        if indent == route_child_indent:
            if re.match(r"^routes\s*:", text):
                route_skip_indent = indent
            elif re.match(r"^receiver\s*:", text):
                root_receiver = unquote(text.split(":", 1)[1])
    elif section == "receivers":
        if (recv_list_indent is None or indent == recv_list_indent) and re.match(r"^-(?:\s|$)", text):
            flush_item()
            recv_list_indent = indent
            after_dash = text[1:].lstrip(" ")
            if after_dash:
                kv_indent = indent + (len(text) - len(after_dash))
                handle_receiver_kv(after_dash, kv_indent, idx)
        elif recv_list_indent is not None and indent > recv_list_indent:
            handle_receiver_kv(text, indent, idx)

flush_item()
configured = bool(root_receiver) and receivers.get(root_receiver, False)
print("configured" if configured else "null_only")
' "$1"
}

ALERTMANAGER_RECEIVER_STATUS="$(inspect_alertmanager_receiver_status "${ALERTMANAGER_CONFIG_SRC}")"
if [[ "${ALERTMANAGER_RECEIVER_STATUS}" != "configured" ]]; then
	printf 'WARNING: alertmanager config (%s) has no external notification receiver (%s); Prometheus alerts will be dropped\n' \
		"${ALERTMANAGER_CONFIG_ORIGIN}" "${ALERTMANAGER_RECEIVER_STATUS}" >&2
	if [[ "${EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER:-false}" == "true" ]]; then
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

# 2. 5종 설정 해시 주석 치환 및 70-observability.yaml 적용
PROMETHEUS_CONFIG_SHA256="$(sha256sum "${K8S_DIR}/prometheus.yml" "${K8S_DIR}/alerts.yml" | awk '{print $1}' | sha256sum | awk '{print $1}')"
ALERTMANAGER_CONFIG_SHA256="$(sha256sum "${ALERTMANAGER_CONFIG_SRC}" "${REPO_DIR}/infra/alertmanager/templates/email.tmpl" | awk '{print $1}' | sha256sum | awk '{print $1}')"
LOKI_CONFIG_SHA256="$(sha256sum "${REPO_DIR}/infra/loki/loki.yml" | awk '{print $1}')"
GRAFANA_DATASOURCES_SHA256="$(sha256sum "${REPO_DIR}/infra/grafana/provisioning/datasources/prometheus.yml" "${REPO_DIR}/infra/grafana/provisioning/datasources/loki.yml" | awk '{print $1}' | sha256sum | awk '{print $1}')"
ALLOY_CONFIG_SHA256="$(sha256sum "${K8S_DIR}/alloy.river" | awk '{print $1}')"

sed \
	-e "s#__PROMETHEUS_CONFIG_SHA256__#${PROMETHEUS_CONFIG_SHA256}#g" \
	-e "s#__ALERTMANAGER_CONFIG_SHA256__#${ALERTMANAGER_CONFIG_SHA256}#g" \
	-e "s#__LOKI_CONFIG_SHA256__#${LOKI_CONFIG_SHA256}#g" \
	-e "s#__GRAFANA_DATASOURCES_SHA256__#${GRAFANA_DATASOURCES_SHA256}#g" \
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
	"${ALERTMANAGER_RECEIVER_STATUS}" <<'PY'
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
