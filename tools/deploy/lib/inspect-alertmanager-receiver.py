#!/usr/bin/env python3
"""Inspect an Alertmanager YAML file and classify its root receiver status.

Prints "configured" when the top-level route.receiver maps to a receiver with at
least one non-empty external notification integration block, or "null_only"
otherwise. Uses only Python stdlib so it runs cleanly on the homeserver host
without third-party YAML packages.
"""

from pathlib import Path
import re
import sys

INTEGRATION_RE = re.compile(
    r"^(?:email|webhook|slack|pagerduty|opsgenie|wechat|victorops|pushover|"
    r"sns|telegram|discord|webex|msteams|msteamsv2|jira|rocketchat)_configs\s*:(.*)$"
)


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


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        sys.stderr.write("usage: inspect-alertmanager-receiver.py <alertmanager.yml>\n")
        return 2
    print(inspect_alertmanager_receiver(Path(argv[1])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
