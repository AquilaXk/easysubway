#!/usr/bin/env python3
"""Home server deployment helper using Python 3 stdlib only.

Responsibilities:
- inject-defaults: mirrors inject-journey-runtime-settings.mjs without requiring Node.js on the host.
- prepare-journey-env: validates and emits all mandatory Journey V3 readiness + route-bundle startup env vars.
- ensure-minio-bucket: idempotently creates the report upload, datapack, and private map catalog buckets on local MinIO via AWS SigV4 and applies the datapack public-read-only bucket policy.
- activate-journey: calls loopback /internal/v1/journey/activation and verifies /internal/v1/journey/readiness/active.
"""

from __future__ import annotations

import base64
import datetime as dt
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import shlex
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_JOURNEY_SEARCH_TIMEOUT = "PT2S"
DEFAULT_JOURNEY_MAX_SEARCHES = "12"
# 실측·안전 상한: env/JSON 메타 파일과 라우트 번들 디스크립터의 비신뢰 입력 크기 상한
MAX_ENV_FILE_BYTES = 256 * 1024
MAX_JSON_FILE_BYTES = 512 * 1024
MAX_DESCRIPTOR_BYTES = 1024 * 1024
MAX_HTTP_RESPONSE_BYTES = 64 * 1024
CERT_SHA256_RE = re.compile(r"^[A-Za-z0-9+/_=-]{43,95}$")
SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
GIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
IMAGE_REF_RE = re.compile(r"^ghcr\.io/aquilaxk/easysubway-backend@(sha256:[0-9a-f]{64})$")
OCI_PUBLIC_BASE_RE = re.compile(
    r"^(?:https://objectstorage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.oraclecloud\.com/"
    r"n/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?/"
    r"b/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?/o"
    r"|https://datapack\.aquilaxk\.site)$"
)
BUCKET_RE = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
DATAPACK_BUCKET = "easysubway-datapacks"
MAP_CATALOG_BUCKET = "easysubway-map-catalog"
DATAPACK_PUBLIC_READ_PREFIXES = (
    "catalog/*",
    "candidate-inputs/sha256/*",
    "server-route-bundles/*",
    "server-route-bundle-publication-descriptors/*",
)
# MinIO/S3 PutBucketPolicy 본문 상한(20 KiB). 정책은 짧은 상수 목록으로만 조립한다.
MAX_BUCKET_POLICY_BYTES = 20 * 1024


def fail(message: str, code: int = 1) -> None:
    sys.stderr.write(f"homeserver-journey-helper: {message}\n")
    raise SystemExit(code)


def resolve_regular_file(raw_path: str | Path, label: str) -> Path:
    raw = str(raw_path)
    if not raw or "\x00" in raw or ".." in Path(raw).parts:
        fail(f"{label} path must not contain traversal or NUL bytes", 2)
    candidate = Path(raw)
    if candidate.is_symlink() or not candidate.is_file():
        fail(f"{label} must be a regular file", 2)
    parent_dir = candidate.parent.resolve(strict=True)
    resolved = candidate.resolve(strict=True)
    if not resolved.is_relative_to(parent_dir) or resolved.parent != parent_dir:
        fail(f"{label} escapes its parent directory", 2)
    return resolved


def resolve_directory(
    raw_path: str | Path,
    label: str,
    *,
    allowed_root: Path | None = None,
    create: bool = False,
) -> Path:
    raw = str(raw_path)
    if not raw or "\x00" in raw or ".." in Path(raw).parts:
        fail(f"{label} path must not contain traversal or NUL bytes", 2)
    if create and allowed_root is None:
        fail(f"{label} requires an allowed output root", 2)
    candidate = Path(raw)
    if allowed_root is not None:
        if allowed_root.is_symlink() or not allowed_root.is_dir():
            fail(f"{label} output root must be a regular directory", 2)
        root = allowed_root.resolve(strict=True)
        target = candidate if candidate.is_absolute() else root / candidate
        if target.is_symlink():
            fail(f"{label} must not be a symlink", 2)
        resolved = target.resolve(strict=False)
        if not resolved.is_relative_to(root):
            fail(f"{label} escapes allowed output root", 2)
    else:
        if candidate.is_symlink():
            fail(f"{label} must not be a symlink", 2)
        resolved = candidate.resolve(strict=False)
    if create:
        resolved.mkdir(parents=True, exist_ok=True)
    if resolved.is_symlink() or not resolved.is_dir():
        fail(f"{label} must be a regular directory", 2)
    return resolved.resolve(strict=True)


def resolve_scoped_child(base_dir: Path, filename: str, label: str) -> Path:
    if not filename or "/" in filename or "\\" in filename or "\x00" in filename or filename in (".", ".."):
        fail(f"{label} filename is invalid", 2)
    target = base_dir / filename
    if target.is_symlink():
        fail(f"{label} must not be a symlink", 2)
    resolved = (base_dir / filename).resolve(strict=False)
    if not resolved.is_relative_to(base_dir) or resolved.parent != base_dir:
        fail(f"{label} escapes its base directory", 2)
    return resolved


def read_regular_bytes(raw_path: str | Path, label: str, max_bytes: int) -> bytes:
    resolved = resolve_regular_file(raw_path, label)
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(resolved, flags)
    except OSError as exc:
        fail(f"cannot open {label}: {exc}")
    with os.fdopen(fd, "rb") as handle:
        data = handle.read(max_bytes + 1)
    if len(data) > max_bytes:
        fail(f"{label} exceeds size limit ({max_bytes} bytes)")
    return data


def read_regular_text(raw_path: str | Path, label: str, max_bytes: int) -> str:
    try:
        return read_regular_bytes(raw_path, label, max_bytes).decode("utf-8")
    except UnicodeDecodeError as exc:
        fail(f"{label} is not valid UTF-8: {exc}")


def write_regular_text(raw_path: str | Path, label: str, content: str) -> None:
    resolved = resolve_regular_file(raw_path, label)
    flags = os.O_WRONLY | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(resolved, flags, 0o600)
    except OSError as exc:
        fail(f"cannot write {label}: {exc}")
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write(content)


def write_scoped_bytes(base_dir: Path, filename: str, label: str, data: bytes) -> None:
    target = resolve_scoped_child(base_dir, filename, label)
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(target, flags, 0o600)
    except OSError as exc:
        fail(f"cannot write {label}: {exc}")
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)


def write_scoped_text(base_dir: Path, filename: str, label: str, content: str) -> None:
    write_scoped_bytes(base_dir, filename, label, content.encode("utf-8"))


def parse_env_text(raw: str) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in raw.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export "):
            stripped = stripped[7:].strip()
        if "=" not in stripped:
            continue
        key, value = stripped.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        values[key] = value
    return values


def parse_env_file(path: Path) -> dict[str, str]:
    raw = read_regular_text(path, path.name or "env file", MAX_ENV_FILE_BYTES)
    return parse_env_text(raw)


def require_token(value: str | None, name: str) -> str:
    if not value or not (32 <= len(value) <= 512):
        fail(f"{name} must be 32..512 printable ASCII characters")
    if any(ord(ch) < 0x21 or ord(ch) >= 0x7F for ch in value):
        fail(f"{name} contains non-printable or whitespace characters")
    return value


def normalize_pem(raw_pem: str, name: str) -> str:
    pem = raw_pem.replace("\\n", "\n").strip()
    if (
        not pem.startswith("-----BEGIN PUBLIC KEY-----")
        or not pem.endswith("-----END PUBLIC KEY-----")
        or "\x00" in pem
        or len(pem) > 16 * 1024
    ):
        fail(f"{name} must be a valid RSA public key PEM")
    return pem


def canonical_json_bytes(obj: object) -> bytes:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def parse_iso_instant(raw: str, label: str) -> dt.datetime:
    if not isinstance(raw, str) or not raw:
        fail(f"missing {label}")
    normalized = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
    try:
        parsed = dt.datetime.fromisoformat(normalized)
    except ValueError as exc:
        fail(f"invalid ISO-8601 timestamp for {label}: {exc}")
    if parsed.tzinfo is None:
        fail(f"timestamp for {label} must include timezone offset")
    return parsed.astimezone(dt.timezone.utc)


# 백엔드 AdminPlatformTransitionLegacyConfigurationGuard가 존재만으로 기동을 거부하는 폐기 키.
# 출처: backend/src/main/java/com/easysubway/admin/transition/AdminPlatformTransitionLegacyConfigurationGuard.java
DEPRECATED_ADMIN_KEYS = frozenset({
    "EASYSUBWAY_ADMIN_PLATFORM_TRANSITION_STAGE",
    "EASYSUBWAY_ADMIN_IDENTITY_STORE_ENABLED",
    "EASYSUBWAY_ADMIN_RBAC_SHADOW_ENABLED",
    "EASYSUBWAY_ADMIN_RBAC_ENFORCEMENT_ENABLED",
    "EASYSUBWAY_ADMIN_AUDIT_SHADOW_ENABLED",
    "EASYSUBWAY_ADMIN_AUDIT_ENFORCEMENT_ENABLED",
    "EASYSUBWAY_ADMIN_LEGACY_ENV_FALLBACK_ENABLED",
    "EASYSUBWAY_ADMIN_BREAK_GLASS_BOOTSTRAP_ENABLED",
    "EASYSUBWAY_ADMIN_ROLE_SEED_REQUIRED",
    "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_RBAC_ENFORCEMENT",
    "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_AUDIT_ENFORCEMENT",
    "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_LEGACY_ENV_ADMIN_FALLBACK",
    "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_BREAK_GLASS_BOOTSTRAP",
    "EASYSUBWAY_ADMIN_PLATFORM_RELEASE_BLOCKER_MODE",
    "EASYSUBWAY_ADMIN_BREAK_GLASS_USERNAME",
    "EASYSUBWAY_ADMIN_BREAK_GLASS_PASSWORD",
    "EASYSUBWAY_ADMIN_BREAK_GLASS_REASON",
})


def cmd_inject_defaults(args: list[str]) -> None:
    if len(args) != 1:
        fail("usage: inject-defaults <deployment.env>", 2)
    env_path = Path(args[0])
    original = read_regular_text(env_path, "deployment.env", MAX_ENV_FILE_BYTES)
    original_lines = original.splitlines(keepends=True)
    kept_lines = [
        line for line in original_lines
        if line.split("=", 1)[0].strip() not in DEPRECATED_ADMIN_KEYS
    ]
    cleaned = "".join(kept_lines)
    modified = len(kept_lines) != len(original_lines)
    values = parse_env_text(cleaned)
    additions: list[str] = []

    if not values.get("EASYSUBWAY_JOURNEY_SEARCH_TIMEOUT"):
        additions.append(f"EASYSUBWAY_JOURNEY_SEARCH_TIMEOUT={DEFAULT_JOURNEY_SEARCH_TIMEOUT}")
    if not values.get("EASYSUBWAY_JOURNEY_MAX_SEARCHES_PER_SESSION"):
        additions.append(f"EASYSUBWAY_JOURNEY_MAX_SEARCHES_PER_SESSION={DEFAULT_JOURNEY_MAX_SEARCHES}")

    cert = values.get("EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256", "")
    if not cert:
        fallback_cert = values.get("EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256", "")
        if not fallback_cert:
            fail(
                "missing EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256 and "
                "EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256"
            )
        if not CERT_SHA256_RE.match(fallback_cert):
            fail("invalid EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256 format")
        additions.append(f"EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256={fallback_cert}")
    elif not CERT_SHA256_RE.match(cert):
        fail("invalid EASYSUBWAY_JOURNEY_SESSION_CERTIFICATE_SHA256 format")

    if additions:
        prefix = "" if (not cleaned or cleaned.endswith("\n")) else "\n"
        updated = cleaned + prefix + "\n".join(additions) + "\n"
        modified = True
    else:
        updated = cleaned

    if modified:
        write_regular_text(env_path, "deployment.env", updated)


def load_descriptor_bytes(
    deployment_env: dict[str, str],
    descriptor_file: str | None,
    descriptor_url: str | None,
    persisted_descriptor_path: Path,
) -> bytes:
    if descriptor_file:
        data = read_regular_bytes(descriptor_file, "descriptor file", MAX_DESCRIPTOR_BYTES)
    elif descriptor_url:
        parsed = urllib.parse.urlparse(descriptor_url)
        if parsed.scheme != "https" or not parsed.netloc:
            fail("EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL must be an https URL")
        req = urllib.request.Request(
            descriptor_url,
            method="GET",
            headers={"User-Agent": "easysubway-homeserver-helper/1", "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                if resp.status != 200:
                    fail(f"descriptor download returned HTTP {resp.status}")
                data = resp.read(MAX_DESCRIPTOR_BYTES + 1)
        except urllib.error.URLError as exc:
            fail(f"descriptor download failed: {exc}")
    elif deployment_env.get("EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64"):
        raw_b64 = deployment_env["EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64"]
        try:
            data = base64.b64decode(raw_b64, validate=True)
        except Exception as exc:
            fail(f"invalid EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64: {exc}")
    elif persisted_descriptor_path.is_file() and not persisted_descriptor_path.is_symlink():
        data = read_regular_bytes(persisted_descriptor_path, "persisted descriptor", MAX_DESCRIPTOR_BYTES)
    else:
        fail(
            "no route-bundle publication descriptor found; supply "
            "EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_FILE, EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL, "
            "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64, or "
            f"{persisted_descriptor_path}"
        )

    if not data or len(data) > MAX_DESCRIPTOR_BYTES:
        fail(f"descriptor size out of bounds (1..{MAX_DESCRIPTOR_BYTES} bytes)")
    return data


def cmd_prepare_journey_env(args: list[str]) -> None:
    opts: dict[str, str] = {}
    idx = 0
    while idx < len(args):
        if not args[idx].startswith("--") or idx + 1 >= len(args):
            fail(f"invalid option near {args[idx]}", 2)
        opts[args[idx][2:]] = args[idx + 1]
        idx += 2

    required_opts = [
        "deployment-env",
        "backend-env",
        "contracts-dir",
        "backend-image",
        "deploy-sha",
        "shared-dir",
        "output-root",
        "out-dir",
    ]
    for key in required_opts:
        if not opts.get(key):
            fail(f"missing --{key}", 2)

    deploy_sha = opts["deploy-sha"]
    if not GIT_SHA_RE.match(deploy_sha):
        fail("invalid --deploy-sha", 2)
    image_match = IMAGE_REF_RE.match(opts["backend-image"])
    if not image_match:
        fail("invalid --backend-image digest", 2)
    backend_image_digest = image_match.group(1)

    deployment_env = parse_env_file(Path(opts["deployment-env"]))
    backend_env_bytes = read_regular_bytes(opts["backend-env"], "backend.env", MAX_ENV_FILE_BYTES)
    backend_config_sha256 = hashlib.sha256(backend_env_bytes).hexdigest()

    contracts_dir = resolve_directory(opts["contracts-dir"], "contracts-dir")
    contract_files = [
        "journey-v3-error-catalog.json",
        "journey-v3-error-disposition.json",
        "journey-v3-session-integrity.json",
        "journey-v3.openapi.yaml",
    ]
    contract_digests: dict[str, str] = {}
    for name in contract_files:
        contract_path = resolve_scoped_child(contracts_dir, name, f"contract {name}")
        if not contract_path.is_file():
            fail(f"missing required Journey V3 contract file: {contract_path}")
        contract_digests[name] = hashlib.sha256(
            read_regular_bytes(contract_path, f"contract {name}", MAX_DESCRIPTOR_BYTES)
        ).hexdigest()
    journey_contract_sha256 = hashlib.sha256(canonical_json_bytes(contract_digests)).hexdigest()

    service_token = require_token(
        deployment_env.get("EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN")
        or deployment_env.get("EASYSUBWAY_JOURNEY_READINESS_SERVICE_TOKEN"),
        "EASYSUBWAY_JOURNEY_READINESS_SERVICE_TOKEN",
    )

    shared_dir = resolve_directory(opts["shared-dir"], "shared-dir")
    control_token_path = resolve_scoped_child(shared_dir, "readiness-control.token", "readiness-control.token")
    control_token = deployment_env.get("EASYSUBWAY_JOURNEY_V3_READINESS_CONTROL_TOKEN", "")
    if not control_token:
        if control_token_path.is_file():
            control_token = read_regular_text(control_token_path, "readiness-control.token", MAX_ENV_FILE_BYTES).strip()
        else:
            control_token = secrets.token_hex(32)
            write_scoped_text(shared_dir, "readiness-control.token", "readiness-control.token", control_token + "\n")
    control_token = require_token(control_token, "EASYSUBWAY_JOURNEY_V3_READINESS_CONTROL_TOKEN")
    if hmac.compare_digest(service_token, control_token):
        fail("readiness controlToken must differ from serviceToken")

    current_key_id = deployment_env.get("EASYSUBWAY_DATAPACK_SIGNING_KEY_ID", "").strip()
    if not current_key_id:
        fail("EASYSUBWAY_DATAPACK_SIGNING_KEY_ID is required")
    current_public_key_pem = normalize_pem(
        deployment_env.get("EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM", ""),
        "EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM",
    )

    descriptor_bytes = load_descriptor_bytes(
        deployment_env,
        opts.get("descriptor-file") or deployment_env.get("EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_FILE"),
        opts.get("descriptor-url") or deployment_env.get("EASYSUBWAY_ROUTE_BUNDLE_DESCRIPTOR_URL"),
        shared_dir / "route-bundle-descriptor.json",
    )
    try:
        descriptor = json.loads(descriptor_bytes.decode("utf-8"))
    except Exception as exc:
        fail(f"descriptor is not valid UTF-8 JSON: {exc}")

    if (
        not isinstance(descriptor, dict)
        or descriptor.get("schemaVersion") != 2
        or descriptor.get("artifactKind") != "server-route-bundle-publication-descriptor"
    ):
        fail("descriptor must be a schemaVersion 2 server-route-bundle-publication-descriptor")

    descriptor_sha256 = descriptor.get("descriptorSha256", "")
    if not SHA256_HEX_RE.match(descriptor_sha256):
        fail("descriptor missing valid descriptorSha256")
    payload_copy = dict(descriptor)
    payload_copy.pop("descriptorSha256", None)
    computed_descriptor_sha = hashlib.sha256(canonical_json_bytes(payload_copy)).hexdigest()
    if computed_descriptor_sha != descriptor_sha256:
        fail(f"descriptorSha256 mismatch: expected {descriptor_sha256}, got {computed_descriptor_sha}")
    # RouteBundleConsumerHandoffParser requires exact canonical JSON bytes without trailing newline.
    descriptor_bytes = canonical_json_bytes(descriptor)

    manifest = descriptor.get("manifest") or {}
    receipt = descriptor.get("publicationReceipt") or {}
    locator = receipt.get("locator") or {}
    candidate = receipt.get("candidate") or {}

    public_base_url = locator.get("publicBaseUrl", "")
    if not OCI_PUBLIC_BASE_RE.match(public_base_url):
        fail(f"descriptor locator.publicBaseUrl is not a trusted OCI URL: {public_base_url}")

    manifest_key_id = manifest.get("keyId", "")
    if manifest_key_id != current_key_id:
        fail(f"descriptor keyId ({manifest_key_id}) does not match EASYSUBWAY_DATAPACK_SIGNING_KEY_ID ({current_key_id})")

    signed_manifest_sha256 = candidate.get("signedManifestRawSha256", "")
    if not SHA256_HEX_RE.match(signed_manifest_sha256):
        fail("descriptor missing valid publicationReceipt.candidate.signedManifestRawSha256")

    active_from = parse_iso_instant(manifest.get("activeFrom", ""), "manifest.activeFrom")
    fresh_until = parse_iso_instant(manifest.get("freshUntil", ""), "manifest.freshUntil")
    now_override = opts.get("now")
    now = parse_iso_instant(now_override, "--now") if now_override else dt.datetime.now(dt.timezone.utc)
    if now < active_from or now >= fresh_until:
        fail(
            f"route-bundle descriptor is outside validity window "
            f"(now={now.isoformat()}, activeFrom={active_from.isoformat()}, freshUntil={fresh_until.isoformat()})"
        )

    # Monotonic trafficGeneration from active-release.env
    traffic_generation = 1
    state_file = shared_dir / "active-release.env"
    if state_file.is_file() and not state_file.is_symlink():
        state_values = parse_env_file(state_file)
        prev_gen = state_values.get("EASYSUBWAY_TRAFFIC_GENERATION", "")
        if prev_gen.isdigit() and int(prev_gen) >= 1:
            traffic_generation = int(prev_gen) + 1

    tuple_obj = {
        "backendConfigSha256": backend_config_sha256,
        "backendImageDigest": backend_image_digest,
        "deploymentRevision": deploy_sha,
        "descriptorSha256": descriptor_sha256,
        "journeyContractSha256": journey_contract_sha256,
        "routeBundleManifestSha256": signed_manifest_sha256,
    }
    release_tuple_sha256 = hashlib.sha256(canonical_json_bytes(tuple_obj)).hexdigest()
    activation_request_identity = f"sha256:{release_tuple_sha256}"

    descriptor_b64 = base64.b64encode(descriptor_bytes).decode("ascii")

    runtime_env = {
        "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64": descriptor_b64,
        "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY": activation_request_identity,
        "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL": public_base_url,
        "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID": current_key_id,
        "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM": current_public_key_pem,
        "EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN": service_token,
        "EASYSUBWAY_JOURNEY_V3_READINESS_CONTROL_TOKEN": control_token,
        "EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256": release_tuple_sha256,
        "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST": backend_image_digest,
        "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256": backend_config_sha256,
        "EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256": journey_contract_sha256,
        "EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION": deploy_sha,
        "EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION": str(traffic_generation),
    }

    output_root = resolve_directory(opts["output-root"], "output-root")
    out_dir = resolve_directory(opts["out-dir"], "out-dir", allowed_root=output_root, create=True)

    write_scoped_bytes(out_dir, "route-bundle-descriptor.json", "route-bundle-descriptor.json", descriptor_bytes)

    runtime_meta = {
        "activationRequestIdentity": activation_request_identity,
        "candidateManifestSha256": signed_manifest_sha256,
        "controlToken": control_token,
        "descriptorSha256": descriptor_sha256,
        "freshUntil": manifest.get("freshUntil"),
        "releaseSequence": manifest.get("releaseSequence"),
        "releaseTupleSha256": release_tuple_sha256,
        "serviceToken": service_token,
        "trafficGeneration": traffic_generation,
    }
    write_scoped_text(out_dir, "journey-runtime.json", "journey-runtime.json", json.dumps(runtime_meta, indent=2) + "\n")
    write_scoped_text(out_dir, "journey-runtime-env.json", "journey-runtime-env.json", json.dumps(runtime_env))

    sh_lines = [f"export {key}={shlex.quote(value)}\n" for key, value in runtime_env.items()]
    sh_lines.append(f"export EASYSUBWAY_TRAFFIC_GENERATION={shlex.quote(str(traffic_generation))}\n")
    write_scoped_text(out_dir, "journey-runtime.sh", "journey-runtime.sh", "".join(sh_lines))


def sigv4_sign(key: bytes, message: str) -> bytes:
    return hmac.new(key, message.encode("utf-8"), hashlib.sha256).digest()


def build_datapack_bucket_policy(bucket: str = DATAPACK_BUCKET) -> bytes:
    """익명 공개 읽기만 허용하고 쓰기·목록·비공개 prefix는 bucket policy로 닫는다."""
    if not BUCKET_RE.match(bucket):
        fail(f"invalid datapack bucket name: {bucket}")
    policy = {
        "Version": "2012-10-17",
        "Statement": [
            {
                "Sid": "DenyAnonymousListBucket",
                "Effect": "Deny",
                "Principal": {"AWS": ["*"]},
                "Action": ["s3:ListBucket"],
                "Resource": [f"arn:aws:s3:::{bucket}"],
            },
            {
                "Sid": "AllowAnonymousPublicDatapackRead",
                "Effect": "Allow",
                "Principal": {"AWS": ["*"]},
                "Action": ["s3:GetObject"],
                "Resource": [f"arn:aws:s3:::{bucket}/{prefix}" for prefix in DATAPACK_PUBLIC_READ_PREFIXES],
            },
        ],
    }
    encoded = json.dumps(policy, separators=(",", ":"), sort_keys=True).encode("utf-8")
    if len(encoded) > MAX_BUCKET_POLICY_BYTES:
        fail(f"datapack bucket policy exceeds {MAX_BUCKET_POLICY_BYTES} bytes")
    return encoded


def canonical_query_string(query_params: list[tuple[str, str]]) -> str:
    return "&".join(
        f"{urllib.parse.quote(key, safe='-_.~')}={urllib.parse.quote(value, safe='-_.~')}"
        for key, value in sorted(query_params)
    )


def signed_minio_request(
    *,
    port_num: int,
    method: str,
    path: str,
    query_params: list[tuple[str, str]],
    payload: bytes,
    access_key: str,
    secret_key: str,
    region: str,
    content_type: str | None = None,
) -> tuple[int, str]:
    now = dt.datetime.now(dt.timezone.utc)
    amz_date = now.strftime("%Y%m%dT%H%M%SZ")
    date_stamp = now.strftime("%Y%m%d")
    host = f"127.0.0.1:{port_num}"
    canonical_query = canonical_query_string(query_params)
    payload_hash = hashlib.sha256(payload).hexdigest()
    canonical_headers = f"host:{host}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    signed_headers = "host;x-amz-content-sha256;x-amz-date"
    canonical_request = "\n".join(
        [method, path, canonical_query, canonical_headers, signed_headers, payload_hash]
    )
    scope = f"{date_stamp}/{region}/s3/aws4_request"
    string_to_sign = "\n".join(
        [
            "AWS4-HMAC-SHA256",
            amz_date,
            scope,
            hashlib.sha256(canonical_request.encode("utf-8")).hexdigest(),
        ]
    )
    k_date = sigv4_sign(("AWS4" + secret_key).encode("utf-8"), date_stamp)
    k_region = sigv4_sign(k_date, region)
    k_service = sigv4_sign(k_region, "s3")
    k_signing = sigv4_sign(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
    auth_header = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    request_target = f"{path}?{canonical_query}" if canonical_query else path
    headers = {
        "Host": host,
        "x-amz-content-sha256": payload_hash,
        "x-amz-date": amz_date,
        "Authorization": auth_header,
    }
    if content_type:
        headers["Content-Type"] = content_type

    conn = http.client.HTTPConnection("127.0.0.1", port_num, timeout=10)  # NOSONAR(S5332) loopback-only MinIO port-forward
    try:
        conn.request(method, request_target, body=payload, headers=headers)
        resp = conn.getresponse()
        body = resp.read(4096).decode("utf-8", errors="replace")
        return resp.status, body
    except OSError as exc:
        fail(f"MinIO {method} {path} request failed: {exc}")
    finally:
        conn.close()
    raise AssertionError("unreachable")


def ensure_minio_bucket(*, port_num: int, bucket: str, access_key: str, secret_key: str, region: str) -> None:
    status, body = signed_minio_request(
        port_num=port_num,
        method="PUT",
        path=f"/{bucket}",
        query_params=[],
        payload=b"",
        access_key=access_key,
        secret_key=secret_key,
        region=region,
    )
    if status in (200, 204):
        return
    if status == 409 and ("BucketAlreadyOwnedByYou" in body or "BucketAlreadyExists" in body):
        return
    fail(f"MinIO bucket creation failed for {bucket} (HTTP {status}): {body[:300]}")


def ensure_datapack_bucket_policy(*, port_num: int, bucket: str, access_key: str, secret_key: str, region: str) -> None:
    policy = build_datapack_bucket_policy(bucket)
    status, body = signed_minio_request(
        port_num=port_num,
        method="PUT",
        path=f"/{bucket}",
        query_params=[("policy", "")],
        payload=policy,
        access_key=access_key,
        secret_key=secret_key,
        region=region,
        content_type="application/json",
    )
    if status in (200, 204):
        return
    fail(f"MinIO bucket policy apply failed for {bucket} (HTTP {status}): {body[:300]}")


def cmd_ensure_minio_bucket(args: list[str]) -> None:
    port_override: str | None = None
    positional: list[str] = []
    idx = 0
    while idx < len(args):
        if args[idx] == "--port" and idx + 1 < len(args):
            port_override = args[idx + 1]
            idx += 2
        else:
            positional.append(args[idx])
            idx += 1
    if len(positional) != 2:
        fail("usage: ensure-minio-bucket <compose.env> <backend.env> [--port PORT]", 2)
    compose_env = parse_env_file(Path(positional[0]))
    backend_env = parse_env_file(Path(positional[1]))

    report_bucket = backend_env.get("EASYSUBWAY_REPORT_UPLOAD_BUCKET", "").strip()
    if not BUCKET_RE.match(report_bucket):
        fail(f"invalid EASYSUBWAY_REPORT_UPLOAD_BUCKET: {report_bucket}")
    access_key = backend_env.get("EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY", "")
    secret_key = backend_env.get("EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY", "")
    region = backend_env.get("EASYSUBWAY_OBJECT_STORAGE_REGION") or "us-east-1"
    port = port_override or compose_env.get("EASYSUBWAY_OBJECT_STORAGE_PORT") or "9000"
    if not access_key or not secret_key:
        fail("object storage credentials missing in backend.env")
    if not port.isdigit() or not (1 <= int(port) <= 65535):
        fail(f"invalid object storage port: {port}")
    port_num = int(port)

    # 기존 리포트 업로드 버킷은 공개 정책 없이 그대로 유지한다.
    ensure_minio_bucket(
        port_num=port_num,
        bucket=report_bucket,
        access_key=access_key,
        secret_key=secret_key,
        region=region,
    )
    # 데이터팩 버킷은 공개 GET 전용 prefix만 허용하고 매 배포마다 정책을 수렴시킨다.
    ensure_minio_bucket(
        port_num=port_num,
        bucket=DATAPACK_BUCKET,
        access_key=access_key,
        secret_key=secret_key,
        region=region,
    )
    ensure_datapack_bucket_policy(
        port_num=port_num,
        bucket=DATAPACK_BUCKET,
        access_key=access_key,
        secret_key=secret_key,
        region=region,
    )
    # 지도 카탈로그 버킷은 비공개로 생성하고 공개 버킷 정책을 적용하지 않는다.
    ensure_minio_bucket(
        port_num=port_num,
        bucket=MAP_CATALOG_BUCKET,
        access_key=access_key,
        secret_key=secret_key,
        region=region,
    )


def _fetch_active_readiness(base_url: str, service_token: str) -> dict | None:
    active_req = urllib.request.Request(
        f"{base_url}/internal/v1/journey/readiness/active",
        method="GET",
        headers={
            "Authorization": f"Bearer {service_token}",
            "Accept": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(active_req, timeout=10) as resp:
            if resp.status != 200:
                return None
            return json.loads(resp.read(MAX_HTTP_RESPONSE_BYTES).decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 503:
            return None
        err_body = exc.read(4096).decode("utf-8", errors="replace")
        fail(f"active readiness returned HTTP {exc.code}: {err_body[:300]}")
    except Exception as exc:
        fail(f"active readiness verification failed: {exc}")


def _format_active_summary(active: dict) -> str:
    return json.dumps(
        {
            "instanceId": active.get("instanceId"),
            "bundleId": active.get("bundleId"),
            "bundleReleaseSequence": active.get("bundleReleaseSequence"),
            "generation": active.get("generation"),
            "trafficGeneration": active.get("trafficGeneration"),
            "servingReady": active.get("servingReady"),
            "freshUntil": active.get("freshUntil"),
        }
    )


def cmd_activate_journey(args: list[str]) -> None:
    if len(args) != 2:
        fail("usage: activate-journey <http://127.0.0.1:PORT> <journey-runtime.json>", 2)
    base_url = args[0].rstrip("/")
    parsed = urllib.parse.urlparse(base_url)
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1":
        fail("activate-journey only permits direct loopback http://127.0.0.1:<port>")

    meta = json.loads(read_regular_text(args[1], "journey-runtime.json", MAX_JSON_FILE_BYTES))
    # k3s 파드가 기동 시 autoActivateOnStartup=true로 이미 활성화한 경우 중복 POST(409 CONFLICT) 대신
    # 현재 active readiness 신원을 직접 대조하고, 비활성(503)이면 기존 POST 활성화 경로를 수행한다.
    active = _fetch_active_readiness(base_url, meta["serviceToken"])
    if active is None:
        payload = json.dumps(
            {
                "schemaVersion": 1,
                "artifactKind": "journey-v3-activation-command",
                "activationRequestIdentity": meta["activationRequestIdentity"],
                "candidateManifestSha256": meta["candidateManifestSha256"],
                "candidateGeneration": 1,
                "expectedActiveGeneration": 0,
                "trafficGeneration": int(meta["trafficGeneration"]),
            },
            separators=(",", ":"),
        ).encode("utf-8")

        activate_req = urllib.request.Request(
            f"{base_url}/internal/v1/journey/activation",
            data=payload,
            method="POST",
            headers={
                "Authorization": f"Bearer {meta['controlToken']}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with urllib.request.urlopen(activate_req, timeout=15) as resp:
                if resp.status != 200:
                    fail(f"activation returned HTTP {resp.status}")
                body = json.loads(resp.read(MAX_HTTP_RESPONSE_BYTES).decode("utf-8"))
        except urllib.error.HTTPError as exc:
            err_body = exc.read(4096).decode("utf-8", errors="replace")
            fail(f"activation failed (HTTP {exc.code}): {err_body[:300]}")
        except Exception as exc:
            fail(f"activation request error: {exc}")

        if not body.get("servingReady"):
            fail(f"activation response servingReady is not true: {body}")

        active = _fetch_active_readiness(base_url, meta["serviceToken"])
        if active is None:
            fail("active readiness returned HTTP 503 after activation")

    if (
        active.get("servingReady") is not True
        or active.get("routeBundleManifestSha256") != meta["candidateManifestSha256"]
        or active.get("releaseTupleSha256") != meta["releaseTupleSha256"]
    ):
        fail(f"active readiness identity mismatch: {active}")

    sys.stdout.write(_format_active_summary(active) + "\n")


def cmd_verify_active_journey(args: list[str]) -> None:
    max_wait = 30
    positional: list[str] = []
    idx = 0
    while idx < len(args):
        if args[idx] == "--max-wait" and idx + 1 < len(args):
            raw_wait = args[idx + 1]
            if not raw_wait.isdigit() or not (0 <= int(raw_wait) <= 120):
                fail(f"invalid --max-wait: {raw_wait} (expected 0..120)", 2)
            max_wait = int(raw_wait)
            idx += 2
        else:
            positional.append(args[idx])
            idx += 1
    if len(positional) != 2:
        fail("usage: verify-active-journey <http://127.0.0.1:PORT> <service-token-file> [--max-wait SECONDS]", 2)
    base_url = positional[0].rstrip("/")
    parsed = urllib.parse.urlparse(base_url)
    if parsed.scheme != "http" or parsed.hostname != "127.0.0.1":
        fail("verify-active-journey only permits direct loopback http://127.0.0.1:<port>")

    service_token = require_token(
        read_regular_text(positional[1], "service-token-file", MAX_ENV_FILE_BYTES).strip(),
        "EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN",
    )
    deadline = time.monotonic() + max_wait
    active = _fetch_active_readiness(base_url, service_token)
    while active is None and time.monotonic() < deadline:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(2.0, remaining))
        active = _fetch_active_readiness(base_url, service_token)

    if active is None:
        fail("E_ROLLBACK_JOURNEY_NOT_READY: active readiness returned HTTP 503 (degraded or unactivated)")
    if active.get("servingReady") is not True:
        fail(f"E_ROLLBACK_JOURNEY_NOT_READY: active readiness servingReady is not true: {active}")

    sys.stdout.write(_format_active_summary(active) + "\n")


K8S_TRUSTED_PROXY_CIDRS = "10.42.0.0/16"


def build_k8s_manifest(
    name: str,
    data: dict[str, str],
    *,
    manifest_type: str = "Opaque",
    immutable: bool = False,
    extra_labels: dict[str, str] | None = None,
) -> dict:
    labels = {"app.kubernetes.io/part-of": "easysubway"}
    if extra_labels:
        labels.update(extra_labels)
    obj: dict = {
        "apiVersion": "v1",
        "kind": "Secret",
        "metadata": {"name": name, "namespace": "easysubway", "labels": labels},
        "type": manifest_type,
        "stringData": data,
    }
    if immutable:
        obj["immutable"] = True
    return obj


def cmd_render_k8s_secrets(args: list[str]) -> None:
    """Write kubectl-appliable JSON Secret List(s) to 0600 files. Values never touch argv, stdout, or logs.

    Every output path must resolve inside the directory declared by --output-root; absolute
    paths outside that root, traversal segments, NUL bytes, and symlink escapes are rejected.
    """
    opts: dict[str, str] = {}
    positional: list[str] = []
    idx = 0
    while idx < len(args):
        if args[idx].startswith("--") and idx + 1 < len(args):
            opts[args[idx][2:]] = args[idx + 1]
            idx += 2
        else:
            positional.append(args[idx])
            idx += 1
    if (
        len(positional) != 3
        or not opts.get("output-root")
        or not (opts.get("out") or opts.get("mutable-out") or opts.get("immutable-out"))
    ):
        fail(
            "usage: render-k8s-secrets <compose.env> <backend.env> <journey-runtime-env.json> "
            "[--ghcr-username USER --ghcr-token-file PATH] --output-root DIR "
            "(--out PATH | --mutable-out PATH | --immutable-out PATH)",
            2,
        )
    output_root = resolve_directory(opts["output-root"], "output-root")
    compose_env = parse_env_file(Path(positional[0]))
    backend_env = parse_env_file(Path(positional[1]))
    journey_env = json.loads(read_regular_text(positional[2], "journey-runtime-env.json", MAX_JSON_FILE_BYTES))

    db = compose_env.get("EASYSUBWAY_POSTGRES_DB") or "easysubway"
    db_user = compose_env.get("EASYSUBWAY_POSTGRES_USER") or "easysubway"
    db_password = compose_env.get("EASYSUBWAY_POSTGRES_PASSWORD", "")
    access_key = compose_env.get("EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY", "")
    secret_key = compose_env.get("EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY", "")
    if not db_password or not access_key or not secret_key:
        fail("postgres password and object storage credentials are required")

    merged = dict(backend_env)
    merged.update(journey_env)
    merged["EASYSUBWAY_DATASOURCE_URL"] = f"jdbc:postgresql://postgres:5432/{db}"
    merged["EASYSUBWAY_REPORT_OBJECT_STORAGE_INTERNAL_ENDPOINT"] = "http://object-storage:9000"
    merged["EASYSUBWAY_TRUSTED_PROXY_CIDRS"] = K8S_TRUSTED_PROXY_CIDRS
    merged["EASYSUBWAY_JOURNEY_V3_READINESS_INSTANCE_ID"] = "backend"

    checksum = hashlib.sha256(canonical_json_bytes(merged)).hexdigest()
    backend_env_ref = f"backend-env-{checksum[:12]}"

    mutable_items = [
        build_k8s_manifest("data-credentials", {"POSTGRES_DB": db, "POSTGRES_USER": db_user, "POSTGRES_PASSWORD": db_password}),
        build_k8s_manifest("object-storage-credentials", {"MINIO_ROOT_USER": access_key, "MINIO_ROOT_PASSWORD": secret_key}),
    ]
    immutable_backend = build_k8s_manifest(
        backend_env_ref,
        merged,
        immutable=True,
        extra_labels={"app.kubernetes.io/component": "backend-env"},
    )
    tunnel_token = compose_env.get("EASYSUBWAY_CF_TUNNEL_TOKEN", "")
    edge_sha = ""
    if tunnel_token:
        mutable_items.append(build_k8s_manifest("edge-secrets", {"tunnel-token": tunnel_token}))
        edge_sha = hashlib.sha256(tunnel_token.encode("utf-8")).hexdigest()

    ghcr_user = opts.get("ghcr-username", "").strip()
    ghcr_token_file = opts.get("ghcr-token-file", "").strip()
    ghcr_pull_present = False
    if ghcr_user and ghcr_token_file:
        ghcr_token = read_regular_text(ghcr_token_file, "ghcr.token", MAX_ENV_FILE_BYTES).strip()
        if ghcr_token:
            auth_b64 = base64.b64encode(f"{ghcr_user}:{ghcr_token}".encode("utf-8")).decode("ascii")
            dockerconfig = json.dumps(
                {"auths": {"ghcr.io": {"username": ghcr_user, "password": ghcr_token, "auth": auth_b64}}},
                separators=(",", ":"),
            )
            mutable_items.append(
                build_k8s_manifest(
                    "ghcr-pull-secret",
                    {".dockerconfigjson": dockerconfig},
                    manifest_type="kubernetes.io/dockerconfigjson",
                )
            )
            ghcr_pull_present = True

    if opts.get("mutable-out"):
        mutable_target = Path(opts["mutable-out"])
        mutable_dir = resolve_directory(mutable_target.parent, "mutable-out directory", allowed_root=output_root)
        write_scoped_text(mutable_dir, mutable_target.name, "mutable-secrets.json", json.dumps({"apiVersion": "v1", "kind": "List", "items": mutable_items}))
    if opts.get("immutable-out"):
        immutable_target = Path(opts["immutable-out"])
        immutable_dir = resolve_directory(immutable_target.parent, "immutable-out directory", allowed_root=output_root)
        write_scoped_text(immutable_dir, immutable_target.name, "immutable-backend-secret.json", json.dumps(immutable_backend))
    if opts.get("out"):
        combined_target = Path(opts["out"])
        combined_dir = resolve_directory(combined_target.parent, "out directory", allowed_root=output_root)
        write_scoped_text(
            combined_dir,
            combined_target.name,
            "k8s-secrets.json",
            json.dumps({"apiVersion": "v1", "kind": "List", "items": [*mutable_items, immutable_backend]}),
        )

    sys.stderr.write(f"backend-env-sha256={checksum}\n")
    sys.stderr.write(f"backend-env-secret-name={backend_env_ref}\n")
    sys.stderr.write(f"ghcr-pull-secret-present={'true' if ghcr_pull_present else 'false'}\n")
    if edge_sha:
        sys.stderr.write(f"edge-secrets-sha256={edge_sha}\n")


def main() -> None:
    if len(sys.argv) < 2:
        fail("subcommand required: inject-defaults | prepare-journey-env | ensure-minio-bucket | activate-journey | verify-active-journey | render-k8s-secrets", 2)
    cmd = sys.argv[1]
    rest = sys.argv[2:]
    if cmd == "inject-defaults":
        cmd_inject_defaults(rest)
    elif cmd == "prepare-journey-env":
        cmd_prepare_journey_env(rest)
    elif cmd == "ensure-minio-bucket":
        cmd_ensure_minio_bucket(rest)
    elif cmd == "activate-journey":
        cmd_activate_journey(rest)
    elif cmd == "verify-active-journey":
        cmd_verify_active_journey(rest)
    elif cmd == "render-k8s-secrets":
        cmd_render_k8s_secrets(rest)
    else:
        fail(f"unknown subcommand: {cmd}", 2)


if __name__ == "__main__":
    main()
