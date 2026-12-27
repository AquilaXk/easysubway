#!/usr/bin/env python3
"""Inspect an Alertmanager YAML file and synthesize Slack receiver Secrets.

Default mode prints "configured" when the top-level route.receiver maps to a
receiver with at least one non-empty external notification integration block,
or "null_only" otherwise.

With `--render-slack-secret`, validates an HTTPS Slack webhook URL from a
mode-0600 regular file (never echoing the secret), synthesizes a severity-routed
Alertmanager YAML config (`send_resolved: true`) and an Opaque Kubernetes Secret
JSON manifest (`alertmanager-receiver-config`), and verifies the synthesized
config evaluates to "configured". Uses only Python stdlib so it runs cleanly on
the homeserver host without third-party YAML packages.
"""

import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

INTEGRATION_RE = re.compile(
    r"^(?:email|webhook|slack|pagerduty|opsgenie|wechat|victorops|pushover|"
    r"sns|telegram|discord|webex|msteams|msteamsv2|jira|rocketchat)_configs\s*:(.*)$"
)
# Safety limit: incoming webhook URLs are short (<512B); cap file read to fail closed.
MAX_WEBHOOK_FILE_BYTES = 4096
HOSTNAME_RE = re.compile(
    r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)
K8S_SECRET_NAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$")
K8S_NAMESPACE_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")
FORBIDDEN_URL_CHARS_RE = re.compile(r'[\s\x00-\x1f\x7f"\'\\<>`]')


def strip_comment(line: str) -> str:
    quote = None
    escaped = False
    for i, ch in enumerate(line):
        if quote == '"':
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                quote = None
        elif quote == "'":
            if ch == "'":
                quote = None
        else:
            if ch in ("'", '"'):
                quote = ch
            elif ch == "#" and (i == 0 or line[i - 1].isspace()):
                return line[:i].rstrip()
    return line.rstrip()


def unquote(val: str) -> str:
    val = val.strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
        return val[1:-1]
    return val


def non_empty_flow_list(rest: str) -> bool:
    val = rest.strip()
    if not val or val in ("[]", "null", "~"):
        return False
    if val.startswith("[") and val.endswith("]"):
        return bool(re.sub(r"[\s,{}\[\]]+", "", val[1:-1]))
    return True


def inspect_alertmanager_receiver(config_path: Path) -> str:
    raw = config_path.read_text(encoding="utf-8")
    lines = []
    for raw_line in raw.splitlines():
        cleaned = strip_comment(raw_line)
        if cleaned.strip():
            lines.append((len(cleaned) - len(cleaned.lstrip(" ")), cleaned.strip()))

    section = None
    route_child_indent = None
    route_skip_indent = None
    root_receiver = ""
    recv_list_indent = None
    receivers: dict[str, bool] = {}
    item_name = None
    item_has_cfg = False
    item_field_indent = None

    def flush_item() -> None:
        nonlocal item_name, item_has_cfg, item_field_indent
        if item_name is not None:
            receivers[item_name] = receivers.get(item_name, False) or item_has_cfg
        item_name = None
        item_has_cfg = False
        item_field_indent = None

    def handle_receiver_kv(kv_text: str, kv_indent: int, idx: int) -> None:
        nonlocal item_name, item_has_cfg, item_field_indent
        if item_field_indent is None:
            item_field_indent = kv_indent
        elif kv_indent != item_field_indent:
            return
        m_name = re.match(r"^name\s*:\s*(.+)$", kv_text)
        if m_name:
            item_name = unquote(m_name.group(1))
            return
        m_cfg = INTEGRATION_RE.match(kv_text)
        if not m_cfg:
            return
        rest = m_cfg.group(1).strip()
        if rest:
            if non_empty_flow_list(rest):
                item_has_cfg = True
        elif idx + 1 < len(lines):
            next_indent, next_text = lines[idx + 1]
            is_top_level = next_indent == 0 and not next_text.startswith("-")
            is_next_recv = (
                recv_list_indent is not None
                and next_indent == recv_list_indent
                and bool(re.match(r"^-(?:\s|$)", next_text))
            )
            if (
                not is_top_level
                and not is_next_recv
                and next_indent >= kv_indent
                and re.match(r"^-(?:\s|$)", next_text)
            ):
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
                if indent > route_skip_indent or (
                    indent == route_skip_indent and re.match(r"^-(?:\s|$)", text)
                ):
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
    return "configured" if configured else "null_only"


def validate_slack_webhook_url(raw_value: str) -> str:
    """Validate an HTTPS Slack webhook URL fail-closed without echoing it."""
    url = raw_value.rstrip("\r\n")
    if not url:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL is empty")
    if len(url) > MAX_WEBHOOK_FILE_BYTES:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL exceeds size limit")
    if FORBIDDEN_URL_CHARS_RE.search(url):
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL contains whitespace, control, or quote characters")
    parsed = urlsplit(url)
    if parsed.scheme != "https":
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must use https scheme")
    if parsed.username is not None or parsed.password is not None:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must not embed userinfo credentials")
    if parsed.fragment:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must not contain a fragment")
    hostname = (parsed.hostname or "").lower()
    if not hostname or not HOSTNAME_RE.match(hostname):
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL hostname must be a public multi-label DNS name")
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must not target an IP literal")
    if hostname.endswith((".local", ".internal", ".localhost")):
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must not target a local/internal domain")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL port is invalid") from exc
    if port is not None and port != 443:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL port must be 443 when specified")
    if not parsed.path or parsed.path == "/" or ".." in parsed.path.split("/"):
        raise ValueError("E_ALERTMANAGER_WEBHOOK_INVALID: webhook URL must include a non-root path without traversal")
    return url


def read_regular_webhook_file(webhook_path: Path) -> str:
    if webhook_path.is_symlink() or not webhook_path.is_file():
        raise ValueError("E_ALERTMANAGER_WEBHOOK_FILE: webhook file must be a regular non-symlink file")
    st = webhook_path.lstat()
    if st.st_size == 0 or st.st_size > MAX_WEBHOOK_FILE_BYTES:
        raise ValueError("E_ALERTMANAGER_WEBHOOK_FILE: webhook file is empty or exceeds size limit")
    raw = webhook_path.read_text(encoding="utf-8")
    return validate_slack_webhook_url(raw)


def render_slack_alertmanager_yaml(webhook_url: str) -> str:
    valid_url = validate_slack_webhook_url(webhook_url)
    quoted_url = json.dumps(valid_url)
    return (
        "templates:\n"
        "  - /etc/alertmanager/templates/*.tmpl\n"
        "\n"
        "route:\n"
        "  receiver: operations-slack\n"
        '  group_by: ["alertname", "service", "job"]\n'
        "  group_wait: 30s\n"
        "  group_interval: 5m\n"
        "  repeat_interval: 3h\n"
        "  routes:\n"
        "    - receiver: operations-slack-critical\n"
        "      matchers:\n"
        "        - severity = critical\n"
        "      group_wait: 10s\n"
        "      group_interval: 2m\n"
        "      repeat_interval: 1h\n"
        "    - receiver: operations-slack\n"
        "      matchers:\n"
        "        - severity = warning\n"
        "      group_wait: 30s\n"
        "      group_interval: 5m\n"
        "      repeat_interval: 3h\n"
        "\n"
        "inhibit_rules:\n"
        "  - source_matchers:\n"
        "      - severity = critical\n"
        "    target_matchers:\n"
        "      - severity = warning\n"
        '    equal: ["alertname", "service", "job"]\n'
        "\n"
        "receivers:\n"
        "  - name: operations-slack\n"
        "    slack_configs:\n"
        f"      - api_url: {quoted_url}\n"
        "        send_resolved: true\n"
        "        title: '[{{ .Status | toUpper }}] {{ .CommonLabels.alertname }} ({{ .CommonLabels.severity | default \"warning\" }})'\n"
        "        text: |-\n"
        "          {{ range .Alerts }}*{{ .Labels.alertname }}* [{{ .Labels.severity | default \"warning\" }}]\n"
        "          {{ .Annotations.summary }}{{ if .Annotations.description }}\n"
        "          {{ .Annotations.description }}{{ end }}{{ if .Annotations.runbook_url }}\n"
        "          Runbook: {{ .Annotations.runbook_url }}{{ end }}\n"
        "          {{ end }}\n"
        "  - name: operations-slack-critical\n"
        "    slack_configs:\n"
        f"      - api_url: {quoted_url}\n"
        "        send_resolved: true\n"
        "        title: '[CRITICAL {{ .Status | toUpper }}] {{ .CommonLabels.alertname }}'\n"
        "        text: |-\n"
        "          {{ range .Alerts }}*{{ .Labels.alertname }}* [critical]\n"
        "          {{ .Annotations.summary }}{{ if .Annotations.description }}\n"
        "          {{ .Annotations.description }}{{ end }}{{ if .Annotations.runbook_url }}\n"
        "          Runbook: {{ .Annotations.runbook_url }}{{ end }}\n"
        "          {{ end }}\n"
    )


def write_private_text(path: Path, content: str) -> None:
    if path.is_symlink():
        raise ValueError(f"E_ALERTMANAGER_OUTPUT_PATH: refusing to write through symlink: {path.name}")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    fd = os.open(str(path), flags, 0o600)
    try:
        os.fchmod(fd, 0o600)
        handle = os.fdopen(fd, "w", encoding="utf-8")
    except Exception:
        os.close(fd)
        raise
    with handle:
        handle.write(content)


def handle_render_slack_secret(args: argparse.Namespace) -> int:
    if not K8S_SECRET_NAME_RE.match(args.secret_name):
        sys.stderr.write("E_ALERTMANAGER_SECRET_NAME: invalid Kubernetes Secret name\n")
        return 2
    if not K8S_NAMESPACE_RE.match(args.namespace):
        sys.stderr.write("E_ALERTMANAGER_NAMESPACE: invalid Kubernetes namespace\n")
        return 2
    try:
        webhook_url = read_regular_webhook_file(Path(args.webhook_file))
        am_yaml = render_slack_alertmanager_yaml(webhook_url)
        am_out = Path(args.alertmanager_out)
        write_private_text(am_out, am_yaml)
        status = inspect_alertmanager_receiver(am_out)
        if status != "configured":
            sys.stderr.write(f"E_ALERTMANAGER_SYNTHESIS_INVALID: expected configured, got {status}\n")
            return 1
        secret_obj = {
            "apiVersion": "v1",
            "kind": "Secret",
            "metadata": {
                "name": args.secret_name,
                "namespace": args.namespace,
                "labels": {
                    "app.kubernetes.io/name": "alertmanager",
                    "app.kubernetes.io/component": "monitoring",
                    "app.kubernetes.io/part-of": "easysubway",
                },
            },
            "type": "Opaque",
            "stringData": {
                "alertmanager.yml": am_yaml,
            },
        }
        write_private_text(Path(args.secret_out), json.dumps(secret_obj, indent=2) + "\n")
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    print("configured")
    return 0


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[1] == "--render-slack-secret":
        parser = argparse.ArgumentParser(prog="inspect-alertmanager-receiver.py --render-slack-secret")
        parser.add_argument("--webhook-file", required=True)
        parser.add_argument("--alertmanager-out", required=True)
        parser.add_argument("--secret-out", required=True)
        parser.add_argument("--secret-name", default="alertmanager-receiver-config")
        parser.add_argument("--namespace", default="easysubway")
        parsed = parser.parse_args(argv[2:])
        return handle_render_slack_secret(parsed)
    if len(argv) != 2:
        sys.stderr.write("usage: inspect-alertmanager-receiver.py <alertmanager.yml>\n")
        return 2
    print(inspect_alertmanager_receiver(Path(argv[1])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
