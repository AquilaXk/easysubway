#!/usr/bin/env bash
set -Eeuo pipefail
exec </dev/null
umask 077

# 홈서버(k3s) homeserver-deployer ServiceAccount 토큰 무-sudo 원자적 로테이션 스크립트.
# - 기존 ~/.kube/easysubway.yaml(homeserver-deployer Role: easysubway secrets get/list/create/delete)만으로 동작한다.
# - 토큰 값은 stdout·stderr·프로세스 argv에 절대 노출하지 않는다.
# - 잠금 순서는 deploy.lock(fd 8, 선택) -> .easysubway-token-rotate.lock(fd 9) 순으로 고정해 교착을 막는다.
# - 신규 Secret 생성·컨트롤러 발급·신규 kubeconfig 실측 검증(auth can-i + get secret) 성공 후에만
#   mv -f로 kubeconfig를 원자적 교체하며, 중간 실패 시 신규 Secret과 임시 파일만 정리해 기존 kubeconfig를 보존한다.

usage() {
	cat >&2 <<'EOF'
usage: rotate-homeserver-deployer-token.sh [--force] [--max-age-days <1..365>] [--kubeconfig <path>] [--deploy-lock-file <path>] [--cron-deploy-lock-file <path>] [--install-user-cron]
EOF
}

validate_safe_path() {
	local label="$1" value="$2"
	if [[ -z "${value}" || "${value}" == *..* || "${value}" == *%* || "${value}" == *[[:cntrl:]]* ]]; then
		printf 'E_TOKEN_ROTATE_ARGS: invalid %s path (empty, traversal, %%, or control character forbidden)\n' "${label}" >&2
		return 1
	fi
}

FORCE=0
MAX_AGE_DAYS=25
KUBECONFIG_ARG=""
DEPLOY_LOCK_FILE=""
CRON_DEPLOY_LOCK_FILE=""
INSTALL_USER_CRON=0

while (($# > 0)); do
	case "$1" in
		--force)
			FORCE=1
			shift
			;;
		--max-age-days)
			if (($# < 2)) || [[ -z "$2" || ! "$2" =~ ^[0-9]+$ ]] || (( 10#$2 < 1 || 10#$2 > 365 )); then
				printf 'E_TOKEN_ROTATE_ARGS: --max-age-days must be an integer between 1 and 365\n' >&2
				exit 2
			fi
			MAX_AGE_DAYS=$((10#$2))
			shift 2
			;;
		--kubeconfig)
			if (($# < 2)) || ! validate_safe_path "--kubeconfig" "$2"; then
				exit 2
			fi
			KUBECONFIG_ARG="$2"
			shift 2
			;;
		--deploy-lock-file)
			if (($# < 2)) || ! validate_safe_path "--deploy-lock-file" "$2"; then
				exit 2
			fi
			DEPLOY_LOCK_FILE="$2"
			shift 2
			;;
		--cron-deploy-lock-file)
			if (($# < 2)) || ! validate_safe_path "--cron-deploy-lock-file" "$2"; then
				exit 2
			fi
			CRON_DEPLOY_LOCK_FILE="$2"
			shift 2
			;;
		--install-user-cron)
			INSTALL_USER_CRON=1
			shift
			;;
		-h|--help)
			usage
			exit 0
			;;
		*)
			printf 'E_TOKEN_ROTATE_ARGS: unknown argument: %s\n' "$1" >&2
			usage
			exit 2
			;;
	esac
done

K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
NAMESPACE="${NAMESPACE:-easysubway}"
SERVICE_ACCOUNT="${SERVICE_ACCOUNT:-homeserver-deployer}"
TOKEN_WAIT_SECONDS="${TOKEN_WAIT_SECONDS:-30}"

if [[ ! "${NAMESPACE}" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
	printf 'E_TOKEN_ROTATE_ENV: invalid NAMESPACE: %s\n' "${NAMESPACE}" >&2
	exit 2
fi
if [[ ! "${SERVICE_ACCOUNT}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]]; then
	printf 'E_TOKEN_ROTATE_ENV: invalid SERVICE_ACCOUNT: %s\n' "${SERVICE_ACCOUNT}" >&2
	exit 2
fi
if [[ ! "${TOKEN_WAIT_SECONDS}" =~ ^[0-9]+$ ]] || (( 10#${TOKEN_WAIT_SECONDS} < 1 || 10#${TOKEN_WAIT_SECONDS} > 600 )); then
	printf 'E_TOKEN_ROTATE_ENV: TOKEN_WAIT_SECONDS must be an integer between 1 and 600\n' >&2
	exit 2
fi
TOKEN_WAIT_SECONDS=$((10#${TOKEN_WAIT_SECONDS}))

if [[ -z "${HOME:-}" ]] || ! validate_safe_path "HOME" "${HOME}"; then
	exit 2
fi

KUBECONFIG_PATH="${KUBECONFIG_ARG:-${KUBECONFIG:-${HOME%/}/.kube/easysubway.yaml}}"
if ! validate_safe_path "KUBECONFIG" "${KUBECONFIG_PATH}"; then
	exit 2
fi
if [[ -L "${KUBECONFIG_PATH}" || ! -f "${KUBECONFIG_PATH}" || ! -r "${KUBECONFIG_PATH}" ]]; then
	printf 'E_TOKEN_ROTATE_KUBECONFIG: kubeconfig must be a readable regular non-symlink file: %s\n' "${KUBECONFIG_PATH}" >&2
	exit 2
fi

KUBE_DIR="$(dirname "${KUBECONFIG_PATH}")"
if [[ -L "${KUBE_DIR}" || ! -d "${KUBE_DIR}" ]]; then
	printf 'E_TOKEN_ROTATE_KUBECONFIG: kubeconfig parent directory must be a non-symlink directory: %s\n' "${KUBE_DIR}" >&2
	exit 2
fi

if [[ -z "${CRON_DEPLOY_LOCK_FILE}" && -n "${DEPLOY_LOCK_FILE}" ]]; then
	CRON_DEPLOY_LOCK_FILE="${DEPLOY_LOCK_FILE}"
fi

for req_bin in python3 flock "${K3S_BINARY}"; do
	if ! command -v "${req_bin}" >/dev/null 2>&1; then
		printf 'E_TOKEN_ROTATE_DEPENDENCY: required command missing: %s\n' "${req_bin}" >&2
		exit 2
	fi
done
if (( INSTALL_USER_CRON == 1 )) && ! command -v crontab >/dev/null 2>&1; then
	printf 'E_TOKEN_ROTATE_DEPENDENCY: crontab command missing for --install-user-cron\n' >&2
	exit 2
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_ABS_PATH="${SCRIPT_DIR}/$(basename "${BASH_SOURCE[0]}")"
KUBE_DIR_ABS="$(cd "${KUBE_DIR}" && pwd)"
KUBECONFIG_ABS="${KUBE_DIR_ABS}/$(basename "${KUBECONFIG_PATH}")"
validate_safe_path "resolved KUBECONFIG" "${KUBECONFIG_ABS}" || exit 2

# 0. 고정 잠금 순서: deploy.lock(fd 8, 선택) -> .easysubway-token-rotate.lock(fd 9)
if [[ -n "${DEPLOY_LOCK_FILE}" ]]; then
	deploy_lock_dir="$(dirname "${DEPLOY_LOCK_FILE}")"
	if [[ -L "${deploy_lock_dir}" || ! -d "${deploy_lock_dir}" ]]; then
		printf 'E_TOKEN_ROTATE_DEPLOY_LOCKED: deploy lock directory invalid: %s\n' "${deploy_lock_dir}" >&2
		exit 2
	fi
	if [[ -L "${DEPLOY_LOCK_FILE}" ]]; then
		printf 'E_TOKEN_ROTATE_DEPLOY_LOCKED: deploy lock path must not be a symlink: %s\n' "${DEPLOY_LOCK_FILE}" >&2
		exit 2
	fi
	exec 8>"${DEPLOY_LOCK_FILE}"
	flock -w 120 8 || { printf 'E_TOKEN_ROTATE_DEPLOY_LOCKED: another homeserver deploy or rotation holds %s\n' "${DEPLOY_LOCK_FILE}" >&2; exit 1; }
fi

LOCK_FILE="${KUBE_DIR_ABS}/.easysubway-token-rotate.lock"
if [[ -L "${LOCK_FILE}" ]]; then
	printf 'E_TOKEN_ROTATE_LOCKED: lock path must not be a symlink: %s\n' "${LOCK_FILE}" >&2
	exit 2
fi
exec 9>"${LOCK_FILE}"
flock -w 30 9 || { printf 'E_TOKEN_ROTATE_LOCKED: another token rotation is running (%s)\n' "${LOCK_FILE}" >&2; exit 1; }

TMP_DIR="$(mktemp -d "${KUBE_DIR_ABS}/.easysubway-token-rotate.XXXXXX")"
chmod 700 "${TMP_DIR}"
TMP_KUBECONFIG=""
CREATED_NEW_SECRET=""
ROTATION_COMMITTED=0

cleanup() {
	if [[ -n "${TMP_KUBECONFIG}" ]]; then
		rm -f -- "${TMP_KUBECONFIG}" >/dev/null 2>&1 || true
	fi
	if (( ROTATION_COMMITTED == 0 )) && [[ -n "${CREATED_NEW_SECRET}" ]]; then
		KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" delete secret "${CREATED_NEW_SECRET}" --ignore-not-found >/dev/null 2>&1 8>&- 9>&- || true
	fi
	if [[ -n "${TMP_DIR}" ]]; then
		rm -rf -- "${TMP_DIR}" >/dev/null 2>&1 || true
	fi
}
trap cleanup EXIT

rotate_py() {
	python3 - "$@" <<'PY'
import base64
import datetime
import hmac
import json
import os
import pathlib
import re
import secrets
import shlex
import sys

# 실측/안전 상한: kubeconfig 1 MiB, k8s Secret 목록 JSON 16 MiB (단일 네임스페이스 DoS 방지)
MAX_KUBECONFIG_BYTES = 1024 * 1024
MAX_SECRETS_BYTES = 16 * 1024 * 1024


def strip_yaml_scalar(val: str) -> str:
    val = val.strip()
    if len(val) >= 2 and ((val[0] == '"' and val[-1] == '"') or (val[0] == "'" and val[-1] == "'")):
        return val[1:-1]
    return val.split(" #", 1)[0].strip()


def read_kubeconfig_info(kc_path: pathlib.Path) -> tuple[str, str]:
    if kc_path.stat().st_size > MAX_KUBECONFIG_BYTES:
        raise SystemExit("E_TOKEN_ROTATE_KUBECONFIG: kubeconfig exceeds size limit")
    raw = kc_path.read_text(encoding="utf-8")
    server = "https://127.0.0.1:6443"
    token = ""
    if raw.lstrip().startswith("{"):
        doc = json.loads(raw)
        for cl in (doc.get("clusters") or []):
            srv = ((cl or {}).get("cluster") or {}).get("server")
            if isinstance(srv, str) and srv.strip():
                server = srv.strip()
                break
        for entry in (doc.get("users") or []):
            tok = ((entry or {}).get("user") or {}).get("token")
            if isinstance(tok, str) and tok.strip():
                token = tok.strip()
                break
        return server, token

    section = ""
    for line in raw.splitlines():
        if re.match(r"^[A-Za-z0-9_-]+:\s*$", line):
            section = line.split(":", 1)[0]
            continue
        if section == "clusters" and server == "https://127.0.0.1:6443":
            m_srv = re.match(r"^\s+server:\s*(.+?)\s*$", line)
            if m_srv:
                cand = strip_yaml_scalar(m_srv.group(1))
                if cand:
                    server = cand
        if section == "users" and not token:
            m_tok = re.match(r"^\s+token:\s*(.+?)\s*$", line)
            if m_tok:
                cand = strip_yaml_scalar(m_tok.group(1))
                if cand:
                    token = cand
    if not token:
        for line in raw.splitlines():
            m_tok = re.match(r"^\s+token:\s*(.+?)\s*$", line)
            if m_tok:
                cand = strip_yaml_scalar(m_tok.group(1))
                if cand:
                    token = cand
                    break
    return server, token


def is_sa_token_secret(item: dict, sa_name: str) -> bool:
    meta = item.get("metadata") or {}
    name = meta.get("name") or ""
    if not (name == f"{sa_name}-token" or name.startswith(f"{sa_name}-token-")):
        return False
    if item.get("type") != "kubernetes.io/service-account-token":
        return False
    annotated_sa = (meta.get("annotations") or {}).get("kubernetes.io/service-account.name")
    if annotated_sa != sa_name:
        return False
    return True


def read_secrets_list(secrets_path: pathlib.Path) -> list[dict]:
    if secrets_path.stat().st_size > MAX_SECRETS_BYTES:
        raise SystemExit("E_TOKEN_ROTATE_API: secrets list exceeds size limit")
    doc = json.loads(secrets_path.read_text(encoding="utf-8"))
    items = doc.get("items") or []
    return [item for item in items if isinstance(item, dict)]


def validate_cron_field(value: str, label: str) -> None:
    if "%" in value or any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise SystemExit(f"E_TOKEN_ROTATE_CRON: unsafe character in {label}")


cmd = sys.argv[1]

if cmd == "inspect":
    kc_path = pathlib.Path(sys.argv[2])
    secrets_path = pathlib.Path(sys.argv[3])
    sa_name = sys.argv[4]
    _, current_token = read_kubeconfig_info(kc_path)
    if not current_token:
        raise SystemExit("E_TOKEN_ROTATE_KUBECONFIG: bearer token missing in kubeconfig")
    now = datetime.datetime.now(datetime.timezone.utc)
    for item in read_secrets_list(secrets_path):
        if not is_sa_token_secret(item, sa_name):
            continue
        b64_tok = (item.get("data") or {}).get("token") or ""
        if not b64_tok:
            continue
        try:
            candidate = base64.b64decode(b64_tok, validate=True).decode("utf-8")
        except Exception:
            continue
        if hmac.compare_digest(candidate, current_token):
            meta = item.get("metadata") or {}
            name = meta.get("name") or ""
            ts_raw = meta.get("creationTimestamp") or ""
            if not ts_raw:
                raise SystemExit(f"E_TOKEN_ROTATE_TIMESTAMP: missing creationTimestamp on {name}")
            ts_norm = ts_raw[:-1] + "+00:00" if ts_raw.endswith("Z") else ts_raw
            try:
                created = datetime.datetime.fromisoformat(ts_norm)
            except ValueError:
                raise SystemExit(f"E_TOKEN_ROTATE_TIMESTAMP: invalid creationTimestamp on {name}")
            if created.tzinfo is None:
                created = created.replace(tzinfo=datetime.timezone.utc)
            age_sec = (now - created).total_seconds()
            if age_sec < -300:
                raise SystemExit(f"E_TOKEN_ROTATE_TIMESTAMP: future creationTimestamp on {name}")
            print(f"MATCH\t{name}\t{max(0, int(age_sec // 86400))}")
            raise SystemExit(0)
    print("NONE\t\t-1")

elif cmd == "new-secret":
    out_path, namespace, sa_name = sys.argv[2:5]
    date_tag = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d")
    name = f"{sa_name}-token-{date_tag}-{secrets.token_hex(3)}"
    manifest = {
        "apiVersion": "v1",
        "kind": "Secret",
        "metadata": {
            "name": name,
            "namespace": namespace,
            "annotations": {"kubernetes.io/service-account.name": sa_name},
            "labels": {
                "app.kubernetes.io/part-of": "easysubway",
                "app.kubernetes.io/managed-by": "easysubway-token-rotate",
            },
        },
        "type": "kubernetes.io/service-account-token",
    }
    pathlib.Path(out_path).write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(name)

elif cmd == "check-secret":
    _, old_token = read_kubeconfig_info(pathlib.Path(sys.argv[2]))
    doc = json.loads(pathlib.Path(sys.argv[3]).read_text(encoding="utf-8"))
    data = doc.get("data") or {}
    tok_b64 = data.get("token") or ""
    ca_b64 = data.get("ca.crt") or ""
    if not tok_b64 or not ca_b64:
        print("PENDING")
        raise SystemExit(0)
    try:
        new_token = base64.b64decode(tok_b64, validate=True).decode("utf-8")
        ca_bytes = base64.b64decode(ca_b64, validate=True)
    except Exception:
        print("INVALID")
        raise SystemExit(0)
    if not new_token or not ca_bytes:
        print("PENDING")
    elif old_token and hmac.compare_digest(new_token, old_token):
        print("UNCHANGED")
    else:
        print("READY")

elif cmd == "render-kubeconfig":
    kc_path, secret_path, out_path, namespace, sa_name = sys.argv[2:7]
    server, _ = read_kubeconfig_info(pathlib.Path(kc_path))
    data = json.loads(pathlib.Path(secret_path).read_text(encoding="utf-8")).get("data") or {}
    token = base64.b64decode(data["token"], validate=True).decode("utf-8")
    ca_b64 = "".join(data["ca.crt"].split())
    content = (
        "apiVersion: v1\n"
        "kind: Config\n"
        "clusters:\n"
        "  - name: easysubway\n"
        "    cluster:\n"
        f"      server: {server}\n"
        f"      certificate-authority-data: {ca_b64}\n"
        "users:\n"
        f"  - name: {sa_name}\n"
        "    user:\n"
        f"      token: {token}\n"
        "contexts:\n"
        "  - name: easysubway\n"
        f"    context: {{cluster: easysubway, user: {sa_name}, namespace: {namespace}}}\n"
        "current-context: easysubway\n"
    )
    pathlib.Path(out_path).write_text(content, encoding="utf-8")
    os.chmod(out_path, 0o600)

elif cmd == "list-stale":
    secrets_path, active_name, sa_name = pathlib.Path(sys.argv[2]), sys.argv[3], sys.argv[4]
    for item in read_secrets_list(secrets_path):
        if not is_sa_token_secret(item, sa_name):
            continue
        name = (item.get("metadata") or {}).get("name") or ""
        if name and name != active_name:
            print(name)

elif cmd == "sync-cron":
    current_path, next_path, script_path, max_age_days, kubeconfig_path, log_path, cron_deploy_lock = sys.argv[2:9]
    for label, val in (
        ("script_path", script_path),
        ("kubeconfig_path", kubeconfig_path),
        ("log_path", log_path),
        ("cron_deploy_lock", cron_deploy_lock),
    ):
        if val:
            validate_cron_field(val, label)
    marker = "# easysubway-deployer-token-rotate"
    lock_opt = f" --deploy-lock-file {shlex.quote(cron_deploy_lock)}" if cron_deploy_lock else ""
    entry = (
        f"23 4 1,15 * * PATH=/usr/local/bin:/usr/bin:/bin /bin/bash "
        f"{shlex.quote(script_path)} --max-age-days {int(max_age_days)} "
        f"--kubeconfig {shlex.quote(kubeconfig_path)}{lock_opt} >> {shlex.quote(log_path)} 2>&1 {marker}"
    )
    existing = pathlib.Path(current_path).read_text(encoding="utf-8").splitlines()
    kept = [line for line in existing if marker not in line]
    if kept and kept[-1].strip() == "":
        kept.pop()
    kept.append(entry)
    pathlib.Path(next_path).write_text("\n".join(kept) + "\n", encoding="utf-8")

else:
    raise SystemExit(f"unknown subcommand: {cmd}")
PY
}

install_user_cron() {
	local home_clean local_dir bin_dir state_dir stable_script tmp_script cron_log cron_out cron_err cron_next cron_rc cron_lock_abs cron_lock_dir
	home_clean="${HOME%/}"
	local_dir="${home_clean}/.local"
	bin_dir="${local_dir}/bin"
	state_dir="${local_dir}/state"
	stable_script="${bin_dir}/easysubway-rotate-deployer-token.sh"
	cron_log="${state_dir}/easysubway-deployer-token-rotate.log"

	for p in "${local_dir}" "${bin_dir}" "${state_dir}" "${stable_script}" "${cron_log}"; do
		if [[ -L "${p}" ]]; then
			printf 'E_TOKEN_ROTATE_CRON: cron path must not be a symlink: %s\n' "${p}" >&2
			return 1
		fi
		validate_safe_path "cron" "${p}" || return 1
	done

	cron_lock_abs=""
	if [[ -n "${CRON_DEPLOY_LOCK_FILE}" ]]; then
		cron_lock_dir="$(dirname "${CRON_DEPLOY_LOCK_FILE}")"
		if [[ -L "${cron_lock_dir}" || ! -d "${cron_lock_dir}" ]]; then
			printf 'E_TOKEN_ROTATE_CRON: cron deploy lock directory invalid: %s\n' "${cron_lock_dir}" >&2
			return 1
		fi
		cron_lock_abs="$(cd "${cron_lock_dir}" && pwd)/$(basename "${CRON_DEPLOY_LOCK_FILE}")"
		validate_safe_path "cron deploy lock" "${cron_lock_abs}" || return 1
	fi

	mkdir -p "${bin_dir}" "${state_dir}"
	chmod 700 "${bin_dir}" "${state_dir}"

	# 워크트리/임시 git-show 스테이징 경로와 독립적으로 실행되도록 ~/.local/bin 사본을 0700으로 원자적 설치한다.
	tmp_script="$(mktemp "${bin_dir}/.easysubway-rotate-deployer-token.XXXXXX")"
	if ! cp "${SCRIPT_ABS_PATH}" "${tmp_script}" || ! chmod 700 "${tmp_script}" || ! mv -f "${tmp_script}" "${stable_script}"; then
		rm -f -- "${tmp_script}" >/dev/null 2>&1 || true
		printf 'E_TOKEN_ROTATE_CRON: failed to install stable cron script: %s\n' "${stable_script}" >&2
		return 1
	fi

	cron_out="${TMP_DIR}/crontab.current"
	cron_err="${TMP_DIR}/crontab.err"
	cron_next="${TMP_DIR}/crontab.next"

	if LC_ALL=C crontab -l >"${cron_out}" 2>"${cron_err}" 8>&- 9>&-; then
		:
	else
		cron_rc=$?
		if ! grep -qi 'no crontab for' "${cron_err}"; then
			printf 'E_TOKEN_ROTATE_CRON: crontab -l failed (rc=%s)\n' "${cron_rc}" >&2
			return 1
		fi
		: >"${cron_out}"
	fi

	rotate_py sync-cron "${cron_out}" "${cron_next}" "${stable_script}" "${MAX_AGE_DAYS}" "${KUBECONFIG_ABS}" "${cron_log}" "${cron_lock_abs}"
	if ! cmp -s "${cron_out}" "${cron_next}"; then
		LC_ALL=C crontab - < "${cron_next}" 8>&- 9>&-
	fi
}

# 1. 기존 kubeconfig에서 bearer 토큰 추출(파일 경로만 전달) 및 활성 Secret 경과일 계산
SECRETS_JSON="${TMP_DIR}/secrets.json"
if ! KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secrets -o json > "${SECRETS_JSON}" 8>&- 9>&-; then
	printf 'E_TOKEN_ROTATE_API: failed to list secrets in namespace %s\n' "${NAMESPACE}" >&2
	exit 1
fi

inspect_out=""
if ! inspect_out="$(rotate_py inspect "${KUBECONFIG_PATH}" "${SECRETS_JSON}" "${SERVICE_ACCOUNT}")"; then
	exit 1
fi

IFS=$'\t' read -r match_status matched_secret matched_age_days <<< "${inspect_out}"

if (( FORCE == 0 )); then
	if [[ "${match_status}" != "MATCH" ]]; then
		printf 'E_TOKEN_ROTATE_ACTIVE_SECRET_NOT_FOUND: no %s-token* secret matches current kubeconfig in namespace %s\n' "${SERVICE_ACCOUNT}" "${NAMESPACE}" >&2
		exit 1
	fi
	if (( matched_age_days < MAX_AGE_DAYS )); then
		if (( INSTALL_USER_CRON == 1 )); then
			install_user_cron
		fi
		printf 'homeserver deployer token rotation skipped: secret=%s age_days=%s threshold=%s\n' "${matched_secret}" "${matched_age_days}" "${MAX_AGE_DAYS}"
		exit 0
	fi
fi

# 3. 신규 ServiceAccount 토큰 Secret 생성
NEW_SECRET_MANIFEST="${TMP_DIR}/new-secret.json"
new_secret=""
new_secret="$(rotate_py new-secret "${NEW_SECRET_MANIFEST}" "${NAMESPACE}" "${SERVICE_ACCOUNT}")"

CREATED_NEW_SECRET="${new_secret}"
if ! KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" create -f "${NEW_SECRET_MANIFEST}" >/dev/null 8>&- 9>&-; then
	printf 'E_TOKEN_ROTATE_CREATE_SECRET: failed to create secret %s\n' "${new_secret}" >&2
	exit 1
fi

# 4. TOKEN_WAIT_SECONDS 내 .data.token 및 .data["ca.crt"] 채움 폴링 및 기존 토큰과 다름 검증
NEW_SECRET_JSON="${TMP_DIR}/new-secret-populated.json"
poll_state="PENDING"
for ((attempt = 1; attempt <= TOKEN_WAIT_SECONDS; attempt++)); do
	if KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret "${new_secret}" -o json > "${NEW_SECRET_JSON}" 2>/dev/null 8>&- 9>&-; then
		poll_state="$(rotate_py check-secret "${KUBECONFIG_PATH}" "${NEW_SECRET_JSON}")"
		if [[ "${poll_state}" == "READY" ]]; then
			break
		fi
		if [[ "${poll_state}" == "UNCHANGED" ]]; then
			printf 'E_TOKEN_ROTATE_UNCHANGED: tokens-controller issued the same token for %s\n' "${new_secret}" >&2
			exit 1
		fi
		if [[ "${poll_state}" == "INVALID" ]]; then
			printf 'E_TOKEN_ROTATE_INVALID_SECRET_DATA: invalid base64 payload in %s\n' "${new_secret}" >&2
			exit 1
		fi
	fi
	if (( attempt < TOKEN_WAIT_SECONDS )); then
		sleep 1
	fi
done

if [[ "${poll_state}" != "READY" ]]; then
	printf 'E_TOKEN_ROTATE_TIMEOUT: secret %s token/ca.crt not populated within %ss\n' "${new_secret}" "${TOKEN_WAIT_SECONDS}" >&2
	exit 1
fi

# 5. ~/.kube 아래 0600 임시 kubeconfig 생성 -> 신규 kubeconfig 실측 검증 -> mv -f 원자적 교체
TMP_KUBECONFIG="$(mktemp "${KUBE_DIR_ABS}/.$(basename "${KUBECONFIG_PATH}").XXXXXX")"
chmod 600 "${TMP_KUBECONFIG}"

if ! rotate_py render-kubeconfig "${KUBECONFIG_PATH}" "${NEW_SECRET_JSON}" "${TMP_KUBECONFIG}" "${NAMESPACE}" "${SERVICE_ACCOUNT}"; then
	printf 'E_TOKEN_ROTATE_RENDER_KUBECONFIG: failed to render temporary kubeconfig\n' >&2
	exit 1
fi

can_i_answer="$(KUBECONFIG="${TMP_KUBECONFIG}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" auth can-i get deployments 2>/dev/null 8>&- 9>&- || true)"
if [[ "${can_i_answer}" != "yes" ]]; then
	printf 'E_TOKEN_ROTATE_VERIFY_CAN_I: new kubeconfig failed auth can-i get deployments (got=%s)\n' "${can_i_answer:-<empty>}" >&2
	exit 1
fi
if ! KUBECONFIG="${TMP_KUBECONFIG}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secret "${new_secret}" >/dev/null 2>&1 8>&- 9>&-; then
	printf 'E_TOKEN_ROTATE_VERIFY_GET_SECRET: new kubeconfig failed get secret %s\n' "${new_secret}" >&2
	exit 1
fi

if ! mv -f "${TMP_KUBECONFIG}" "${KUBECONFIG_PATH}"; then
	printf 'E_TOKEN_ROTATE_ATOMIC_MOVE: failed to replace %s\n' "${KUBECONFIG_PATH}" >&2
	exit 1
fi
TMP_KUBECONFIG=""
ROTATION_COMMITTED=1
CREATED_NEW_SECRET=""

# 6. 신규 활성 Secret을 제외한 구 homeserver-deployer-token* Secret 정리
POST_SECRETS_JSON="${TMP_DIR}/post-secrets.json"
deleted_count=0
if KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" get secrets -o json > "${POST_SECRETS_JSON}" 2>/dev/null 8>&- 9>&-; then
	old_secrets_list=""
	old_secrets_list="$(rotate_py list-stale "${POST_SECRETS_JSON}" "${new_secret}" "${SERVICE_ACCOUNT}")"
	while IFS= read -r stale_secret; do
		[[ -n "${stale_secret}" ]] || continue
		if KUBECONFIG="${KUBECONFIG_PATH}" "${K3S_BINARY}" kubectl -n "${NAMESPACE}" delete secret "${stale_secret}" --ignore-not-found >/dev/null 2>&1 8>&- 9>&-; then
			deleted_count=$((deleted_count + 1))
		else
			printf 'W_TOKEN_ROTATE_DELETE_OLD: failed to delete stale secret %s\n' "${stale_secret}" >&2
		fi
	done <<< "${old_secrets_list}"
fi

if (( INSTALL_USER_CRON == 1 )); then
	install_user_cron
fi

printf 'homeserver deployer token rotated: secret=%s deleted=%s\n' "${new_secret}" "${deleted_count}"
