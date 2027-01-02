#!/usr/bin/env python3
"""Homelab secondary HDD CAS sync, standalone SHA-256 verification, and offline restore rehearsal.

Uses Python 3.12+ standard library only plus the system `zstd` binary so it runs directly
on the homeserver without a Node.js runtime or extra packages.

On-disk layout matches `tools/datapack/lib/source-cas.mjs`:
  <target-dir>/source-cas/sha256/<64-hex-sha256>.(json.zst|bin)

Modes:
  - sync: Incrementally copy missing CAS objects from primary S3/MinIO to `<target-dir>`,
          preserving exact stored bytes, refusing extra/orphan files by default (never deleting),
          verifying size and Zstd-decompressed SHA-256 before and after atomic write.
  - verify: Fully offline SHA-256 verification of every object under `<target-dir>`
            (filename digest vs decompressed content), with optional `--manifest` cross-check.
  - restore-rehearsal: Fully offline clean-directory restore from `<target-dir>` using a
                       CAS sync manifest, verifying 100% file count, byte length, and SHA-256.
"""
from __future__ import annotations

import argparse
import base64
import datetime
import hashlib
import hmac
import ipaddress
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

SOURCE_CAS_PREFIX = "source-cas/sha256"
CAS_FILENAME_RE = re.compile(r"^([a-f0-9]{64})\.(json\.zst|bin)$")
CAS_KEY_RE = re.compile(r"^source-cas/sha256/([a-f0-9]{64})\.(json\.zst|bin)$")
SAFE_BUCKET_RE = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
SAFE_REGION_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
SAFE_SECRET_REF_RE = re.compile(r"^([a-z0-9][a-z0-9-]{0,62})/([a-z0-9][a-z0-9.-]{0,252})$")
S3_NS = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}

DEFAULT_MAX_FILES = 100_000
DEFAULT_MAX_STORED_BYTES = 64 * 1024 * 1024
DEFAULT_MAX_PAYLOAD_BYTES = 256 * 1024 * 1024
DEFAULT_MAX_RESTORE_TOTAL_BYTES = 8 * 1024 * 1024 * 1024
DEFAULT_MAX_MANIFEST_BYTES = 64 * 1024 * 1024
DEFAULT_MAX_LIST_XML_BYTES = 16 * 1024 * 1024
DEFAULT_MAX_LIST_PAGES = 1_000
DEFAULT_MAX_DEPTH = 8
DEFAULT_REQUEST_TIMEOUT_SEC = 30
STREAM_CHUNK_BYTES = 64 * 1024


class CasSecondaryError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def fail(code: str, message: str) -> None:
    raise CasSecondaryError(code, message)


def is_path_inside(parent: str, candidate: str) -> bool:
    rel = os.path.relpath(candidate, parent)
    return rel == "." or (rel != ".." and not rel.startswith(".." + os.sep) and not os.path.isabs(rel))


def assert_clean_abs_path(raw: str, label: str) -> str:
    if not isinstance(raw, str) or raw.strip() == "" or "\x00" in raw:
        fail("INVALID_PATH", f"{label} must be a non-empty valid path")
    return os.path.abspath(raw)


def assert_safe_relative_path(raw: str, *, max_depth: int, label: str) -> str:
    if not isinstance(raw, str) or raw == "" or "\x00" in raw or "\\" in raw:
        fail("PATH_TRAVERSAL", f"invalid {label}")
    if raw.startswith("/") or raw.endswith("/"):
        fail("PATH_TRAVERSAL", f"unsafe relative {label}: {raw}")
    segments = raw.split("/")
    if any(seg in ("", ".", "..") for seg in segments):
        fail("PATH_TRAVERSAL", f"path traversal forbidden in {label}: {raw}")
    if len(segments) - 1 > max_depth:
        fail("PATH_TRAVERSAL", f"{label} depth exceeds maxDepth ({max_depth}): {raw}")
    return raw


def check_mountpoint_requirement(target_dir: str, require_mountpoint: str | None) -> None:
    if not require_mountpoint:
        return
    mp = assert_clean_abs_path(require_mountpoint, "--require-mountpoint")
    if os.path.islink(mp):
        fail("SYMLINK_FORBIDDEN", f"mountpoint must not be a symlink: {mp}")
    if not os.path.ismount(mp):
        fail("MOUNTPOINT_MISSING", f"required mountpoint is not mounted: {mp}")
    if not is_path_inside(mp, target_dir):
        fail("INVALID_PATH", f"--target-dir ({target_dir}) must be inside --require-mountpoint ({mp})")


def assert_no_symlink_dirs(base_dir: str, rel_segments: list[str], *, create: bool = False) -> bool:
    def check_one(dir_path: str) -> bool:
        try:
            st = os.lstat(dir_path)
        except FileNotFoundError:
            if not create:
                return False
            os.mkdir(dir_path, 0o755)
            st = os.lstat(dir_path)
            if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
                fail("PATH_TRAVERSAL", f"directory resolved to non-directory after create: {dir_path}")
            return True
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            fail("PATH_TRAVERSAL", f"path must be a regular directory (symlinks forbidden): {dir_path}")
        return True

    if create:
        try:
            os.lstat(base_dir)
        except FileNotFoundError:
            os.makedirs(base_dir, mode=0o755, exist_ok=True)
    if not check_one(base_dir):
        return False
    current = base_dir
    for seg in rel_segments:
        current = os.path.join(current, seg)
        if not check_one(current):
            return False
    return True


def is_allowed_endpoint(endpoint_raw: str) -> tuple[str, str]:
    if not isinstance(endpoint_raw, str) or endpoint_raw.strip() == "":
        fail("INVALID_ENDPOINT", "--endpoint must be a non-empty URL")
    parsed = urllib.parse.urlsplit(endpoint_raw.strip())
    if parsed.scheme not in ("http", "https"):
        fail("INVALID_ENDPOINT", "--endpoint must use http or https")
    if parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ("", "/"):
        fail("INVALID_ENDPOINT", "--endpoint must be a credential-free origin URL without path, query, or fragment")
    hostname = parsed.hostname
    if not hostname or not parsed.netloc:
        fail("INVALID_ENDPOINT", "--endpoint missing valid host")
    if parsed.scheme == "http":
        allowed = False
        if hostname == "localhost" or hostname.endswith(".ts.net") or hostname.endswith(".svc.cluster.local"):
            allowed = True
        else:
            try:
                ip = ipaddress.ip_address(hostname)
                if ip.is_loopback or ip.is_private or (ip.version == 4 and ip in ipaddress.ip_network("100.64.0.0/10")):
                    allowed = True
            except ValueError:
                allowed = False
        if not allowed:
            fail("INVALID_ENDPOINT", "plaintext http endpoint is restricted to loopback, private, cluster, or tailnet hosts")
    origin = f"{parsed.scheme}://{parsed.netloc}"
    return origin, parsed.netloc


def validate_bucket(bucket: str) -> str:
    if not SAFE_BUCKET_RE.match(bucket) or ".." in bucket:
        fail("INVALID_BUCKET", f"invalid bucket name: {bucket}")
    return bucket


def validate_region(region: str) -> str:
    if not SAFE_REGION_RE.match(region):
        fail("INVALID_REGION", f"invalid region name: {region}")
    return region


def resolve_zstd_bin(explicit: str | None) -> str:
    if explicit:
        path = shutil.which(explicit) or (explicit if os.path.isfile(explicit) and os.access(explicit, os.X_OK) else None)
        if not path:
            fail("ZSTD_MISSING", f"zstd binary not executable: {explicit}")
        return path
    found = shutil.which("zstd")
    if not found:
        fail("ZSTD_MISSING", "zstd binary not found in PATH")
    return found


def load_s3_credentials(kubeconfig: str | None, k8s_secret: str | None) -> tuple[str, str]:
    if k8s_secret:
        m = SAFE_SECRET_REF_RE.match(k8s_secret.strip())
        if not m:
            fail("INVALID_ARGS", "--k8s-secret must be in <namespace>/<name> format")
        ns, name = m.group(1), m.group(2)
        kubectl_cmd = None
        if shutil.which("k3s"):
            kubectl_cmd = ["k3s", "kubectl"]
        elif shutil.which("kubectl"):
            kubectl_cmd = ["kubectl"]
        else:
            fail("KUBECTL_MISSING", "neither k3s nor kubectl found to read --k8s-secret")
        cmd = [*kubectl_cmd, "-n", ns, "get", "secret", name, "-o", "json"]
        env = os.environ.copy()
        if kubeconfig:
            env["KUBECONFIG"] = assert_clean_abs_path(kubeconfig, "--kubeconfig")
        try:
            raw = subprocess.check_output(cmd, env=env, stderr=subprocess.DEVNULL, timeout=15)
        except subprocess.SubprocessError:
            fail("CREDENTIALS_UNAVAILABLE", f"failed to read kubernetes secret {ns}/{name}")
        try:
            data = json.loads(raw.decode("utf-8")).get("data", {})
            ak = base64.b64decode(data["MINIO_ROOT_USER"]).decode("utf-8").strip()
            sk = base64.b64decode(data["MINIO_ROOT_PASSWORD"]).decode("utf-8").strip()
        except Exception:
            fail("CREDENTIALS_UNAVAILABLE", f"secret {ns}/{name} missing valid MINIO_ROOT_USER/MINIO_ROOT_PASSWORD")
        if not ak or not sk:
            fail("CREDENTIALS_UNAVAILABLE", f"secret {ns}/{name} contains empty credentials")
        return ak, sk

    ak = os.environ.get("EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY", "").strip()
    sk = os.environ.get("EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY", "").strip()
    if not ak or not sk:
        fail("CREDENTIALS_UNAVAILABLE", "S3 credentials missing (pass --k8s-secret or EASYSUBWAY_OBJECT_STORAGE_* env vars)")
    return ak, sk


class S3SigV4Client:
    def __init__(self, endpoint: str, host_header: str, bucket: str, region: str, access_key: str, secret_key: str):
        self.endpoint = endpoint
        self.host_header = host_header
        self.bucket = bucket
        self.region = region
        self.access_key = access_key
        self.secret_key = secret_key

    def _signed_get(self, req_path: str, query_items: list[tuple[str, str]], max_bytes: int) -> bytes:
        now = datetime.datetime.now(datetime.timezone.utc)
        amz_date = now.strftime("%Y%m%dT%H%M%SZ")
        date_stamp = now.strftime("%Y%m%d")
        safe = "-_.~"
        canonical_qs = "&".join(
            f"{urllib.parse.quote(k, safe=safe)}={urllib.parse.quote(v, safe=safe)}"
            for k, v in sorted(query_items)
        )
        encoded_path = urllib.parse.quote(req_path, safe="/-_.~")
        payload_hash = hashlib.sha256(b"").hexdigest()
        canonical_headers = (
            f"host:{self.host_header}\n"
            f"x-amz-content-sha256:{payload_hash}\n"
            f"x-amz-date:{amz_date}\n"
        )
        signed_headers = "host;x-amz-content-sha256;x-amz-date"
        canonical_request = f"GET\n{encoded_path}\n{canonical_qs}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
        scope = f"{date_stamp}/{self.region}/s3/aws4_request"
        string_to_sign = (
            f"AWS4-HMAC-SHA256\n{amz_date}\n{scope}\n"
            f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
        )

        def hmac_sha256(key: bytes, msg: str) -> bytes:
            return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()

        k_date = hmac_sha256(("AWS4" + self.secret_key).encode("utf-8"), date_stamp)
        k_region = hmac_sha256(k_date, self.region)
        k_service = hmac_sha256(k_region, "s3")
        k_signing = hmac_sha256(k_service, "aws4_request")
        signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()
        auth = f"AWS4-HMAC-SHA256 Credential={self.access_key}/{scope}, SignedHeaders={signed_headers}, Signature={signature}"

        url = f"{self.endpoint}{encoded_path}" + (f"?{canonical_qs}" if canonical_qs else "")
        req = urllib.request.Request(
            url,
            method="GET",
            headers={
                "Host": self.host_header,
                "x-amz-date": amz_date,
                "x-amz-content-sha256": payload_hash,
                "Authorization": auth,
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=DEFAULT_REQUEST_TIMEOUT_SEC) as resp:
                if resp.status != 200:
                    fail("S3_HTTP_ERROR", f"S3 GET {req_path} returned HTTP {resp.status}")
                chunks = []
                total = 0
                while True:
                    chunk = resp.read(STREAM_CHUNK_BYTES)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > max_bytes:
                        fail("STORED_LIMIT_EXCEEDED", f"S3 GET {req_path} exceeded limit ({max_bytes}B)")
                    chunks.append(chunk)
                return b"".join(chunks)
        except urllib.error.HTTPError as exc:
            fail("S3_HTTP_ERROR", f"S3 GET {req_path} returned HTTP {exc.code}")
        except urllib.error.URLError as exc:
            fail("S3_NETWORK_ERROR", f"S3 GET {req_path} failed: {exc.reason}")

    def list_objects(self, prefix: str, max_files: int) -> dict[str, int]:
        objects: dict[str, int] = {}
        seen_tokens: set[str] = set()
        token: str | None = None
        for _ in range(DEFAULT_MAX_LIST_PAGES):
            qs = [("list-type", "2"), ("max-keys", "1000"), ("prefix", prefix)]
            if token is not None:
                qs.append(("continuation-token", token))
            xml_bytes = self._signed_get(f"/{self.bucket}", qs, DEFAULT_MAX_LIST_XML_BYTES)
            try:
                root = ET.fromstring(xml_bytes)
            except ET.ParseError as exc:
                fail("S3_XML_ERROR", f"malformed ListObjectsV2 XML: {exc}")
            for node in root.findall("s3:Contents", S3_NS):
                key_el = node.find("s3:Key", S3_NS)
                size_el = node.find("s3:Size", S3_NS)
                if key_el is None or key_el.text is None or size_el is None or size_el.text is None:
                    fail("S3_XML_ERROR", "ListObjectsV2 entry missing Key or Size")
                key = key_el.text
                if not re.fullmatch(r"0|[1-9][0-9]*", size_el.text.strip()):
                    fail("S3_XML_ERROR", f"invalid Size for key {key}")
                size_bytes = int(size_el.text.strip())
                if len(objects) + 1 > max_files:
                    fail("SCAN_LIMIT_EXCEEDED", f"primary object count exceeds --max-files ({max_files})")
                objects[key] = size_bytes
            trunc_el = root.find("s3:IsTruncated", S3_NS)
            if trunc_el is not None and trunc_el.text == "true":
                next_el = root.find("s3:NextContinuationToken", S3_NS)
                if next_el is None or not next_el.text:
                    fail("S3_XML_ERROR", "ListObjectsV2 IsTruncated=true without NextContinuationToken")
                if next_el.text in seen_tokens:
                    fail("S3_XML_ERROR", "ListObjectsV2 continuation token did not advance")
                seen_tokens.add(next_el.text)
                token = next_el.text
            else:
                return objects
        fail("SCAN_LIMIT_EXCEEDED", f"ListObjectsV2 pagination exceeded {DEFAULT_MAX_LIST_PAGES} pages")

    def get_object(self, key: str, max_bytes: int) -> bytes:
        return self._signed_get(f"/{self.bucket}/{key}", [], max_bytes)


def parse_cas_filename(filename: str) -> tuple[str, str]:
    m = CAS_FILENAME_RE.match(filename)
    if not m:
        fail("INVALID_FILENAME", f"unexpected filename in CAS directory: {filename}")
    digest, ext = m.group(1), m.group(2)
    return digest, ("zst" if ext == "json.zst" else "bin")


def parse_cas_key(key: str) -> tuple[str, str, str]:
    m = CAS_KEY_RE.match(key)
    if not m:
        fail("INVALID_KEY", f"unexpected CAS object key: {key}")
    digest, ext = m.group(1), m.group(2)
    return digest, ("zst" if ext == "json.zst" else "bin"), f"{digest}.{ext}"


def stream_verify_and_optionally_decode(
    stored_bytes: bytes,
    compression: str,
    expected_digest: str,
    *,
    zstd_bin: str,
    max_payload_bytes: int,
    max_stored_bytes: int,
    label: str,
    collect_bytes: bool = False,
) -> tuple[str, int, bytes | None]:
    if len(stored_bytes) == 0 or len(stored_bytes) > max_stored_bytes:
        fail("STORED_LIMIT_EXCEEDED", f"{label} stored size ({len(stored_bytes)}B) invalid or exceeds limit ({max_stored_bytes}B)")
    if compression == "bin":
        if len(stored_bytes) > max_payload_bytes:
            fail("PAYLOAD_LIMIT_EXCEEDED", f"{label} payload size ({len(stored_bytes)}B) exceeds limit ({max_payload_bytes}B)")
        digest = hashlib.sha256(stored_bytes).hexdigest()
        if digest != expected_digest:
            fail("DIGEST_MISMATCH", f"{label} SHA-256 mismatch: expected {expected_digest}, got {digest}")
        return digest, len(stored_bytes), (stored_bytes if collect_bytes else None)

    proc = subprocess.Popen(
        [zstd_bin, "-dc", "--no-progress"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None

    hasher = hashlib.sha256()
    payload_bytes = 0
    collected: list[bytes] = []
    writer_error: list[BaseException] = []

    import threading

    def feed_stdin() -> None:
        try:
            view = memoryview(stored_bytes)
            for offset in range(0, len(stored_bytes), STREAM_CHUNK_BYTES):
                proc.stdin.write(view[offset : offset + STREAM_CHUNK_BYTES])
            proc.stdin.close()
        except BrokenPipeError:
            pass
        except BaseException as exc:
            writer_error.append(exc)
            try:
                proc.stdin.close()
            except OSError:
                pass

    feeder = threading.Thread(target=feed_stdin, daemon=True)
    feeder.start()
    try:
        while True:
            chunk = proc.stdout.read(STREAM_CHUNK_BYTES)
            if not chunk:
                break
            payload_bytes += len(chunk)
            if payload_bytes > max_payload_bytes:
                proc.kill()
                proc.wait(timeout=5)
                fail("PAYLOAD_LIMIT_EXCEEDED", f"{label} decompressed payload exceeds limit ({max_payload_bytes}B)")
            hasher.update(chunk)
            if collect_bytes:
                collected.append(chunk)
        stderr_data = proc.stderr.read()
        rc = proc.wait(timeout=15)
    finally:
        feeder.join(timeout=5)
        proc.stdout.close()
        proc.stderr.close()

    if writer_error:
        fail("ZSTD_FAILED", f"{label} stdin write failed: {writer_error[0]}")
    if rc != 0:
        err_msg = stderr_data.decode("utf-8", errors="replace").strip()[:200]
        fail("ZSTD_FAILED", f"{label} zstd decompression failed (exit {rc}): {err_msg}")
    if payload_bytes == 0:
        fail("DIGEST_MISMATCH", f"{label} decompressed to empty payload")
    actual_digest = hasher.hexdigest()
    if actual_digest != expected_digest:
        fail("DIGEST_MISMATCH", f"{label} payload SHA-256 mismatch: expected {expected_digest}, got {actual_digest}")
    return actual_digest, payload_bytes, (b"".join(collected) if collect_bytes else None)


def read_local_file_bounded(file_path: str, max_bytes: int, label: str) -> bytes:
    st = os.lstat(file_path)
    if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
        fail("SYMLINK_FORBIDDEN", f"non-regular file or symlink forbidden: {label}")
    if st.st_size == 0 or st.st_size > max_bytes:
        fail("STORED_LIMIT_EXCEEDED", f"{label} size ({st.st_size}B) invalid or exceeds limit ({max_bytes}B)")
    with open(file_path, "rb") as fh:
        data = fh.read(max_bytes + 1)
    if len(data) != st.st_size or len(data) > max_bytes:
        fail("VERIFY_FAILED", f"{label} size changed during read")
    return data


def list_local_cas_dir(target_dir: str, max_files: int) -> dict[str, int]:
    prefix_segments = SOURCE_CAS_PREFIX.split("/")
    exists = assert_no_symlink_dirs(target_dir, prefix_segments, create=False)
    if not exists:
        return {}
    cas_dir = os.path.join(target_dir, *prefix_segments)
    entries = sorted(os.scandir(cas_dir), key=lambda e: e.name)
    if len(entries) > max_files:
        fail("SCAN_LIMIT_EXCEEDED", f"local CAS entry count ({len(entries)}) exceeds --max-files ({max_files})")
    found: dict[str, int] = {}
    for entry in entries:
        st = os.lstat(entry.path)
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            fail("SYMLINK_FORBIDDEN", f"unexpected symlink or non-regular entry in local CAS dir: {entry.name}")
        found[f"{SOURCE_CAS_PREFIX}/{entry.name}"] = st.st_size
    return found


def write_atomic_create_if_absent(cas_dir: str, filename: str, data: bytes) -> bool:
    target_path = os.path.join(cas_dir, filename)
    try:
        st = os.lstat(target_path)
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
            fail("SYMLINK_FORBIDDEN", f"existing CAS path is symlink or non-regular file: {filename}")
        return False
    except FileNotFoundError:
        pass

    tmp_path = os.path.join(cas_dir, f".{filename}.tmp-{os.getpid()}-{uuid.uuid4().hex}")
    created = False
    try:
        fd = os.open(tmp_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            view = memoryview(data)
            written = 0
            while written < len(data):
                n = os.write(fd, view[written:])
                if n <= 0:
                    fail("WRITE_FAILED", f"short write while saving {filename}")
                written += n
            os.fsync(fd)
        finally:
            os.close(fd)
        try:
            os.link(tmp_path, target_path)
            created = True
        except FileExistsError:
            st = os.lstat(target_path)
            if stat.S_ISLNK(st.st_mode) or not stat.S_ISREG(st.st_mode):
                fail("SYMLINK_FORBIDDEN", f"existing CAS path is symlink or non-regular file: {filename}")
            created = False
    finally:
        try:
            os.unlink(tmp_path)
        except FileNotFoundError:
            pass
    return created


def load_manifest(manifest_arg: str) -> dict:
    if manifest_arg == "-":
        raw = sys.stdin.buffer.read(DEFAULT_MAX_MANIFEST_BYTES + 1)
        if len(raw) == 0 or len(raw) > DEFAULT_MAX_MANIFEST_BYTES:
            fail("INVALID_MANIFEST", f"manifest stdin size must be 1..{DEFAULT_MAX_MANIFEST_BYTES} bytes")
    else:
        mp = assert_clean_abs_path(manifest_arg, "--manifest")
        raw = read_local_file_bounded(mp, DEFAULT_MAX_MANIFEST_BYTES, mp)
    try:
        manifest = json.loads(raw.decode("utf-8"))
    except Exception as exc:
        fail("INVALID_MANIFEST", f"manifest must be valid JSON: {exc}")
    if (
        not isinstance(manifest, dict)
        or manifest.get("schemaVersion") != 1
        or manifest.get("artifactKind") != "datapack-source-cas-sync-manifest"
        or not isinstance(manifest.get("objects"), list)
    ):
        fail("INVALID_MANIFEST", "manifest schema mismatch (expected datapack-source-cas-sync-manifest v1)")
    return manifest


def validate_manifest_entries(
    manifest: dict,
    *,
    max_files: int,
    max_depth: int,
    max_payload_bytes: int,
    max_total_restore_bytes: int,
) -> tuple[list[dict], dict[str, tuple[str, int]]]:
    default_compression = manifest.get("compression", "zst")
    expected_files: dict[str, tuple[str, int]] = {}
    entries: list[dict] = []
    total_restore_bytes = 0

    for idx, raw_entry in enumerate(manifest["objects"]):
        if not isinstance(raw_entry, dict):
            fail("INVALID_MANIFEST", f"manifest.objects[{idx}] must be an object")
        key = raw_entry.get("casObjectKey", "")
        digest, compression, filename = parse_cas_key(key)
        payload_sha = raw_entry.get("payloadSha256")
        entry_comp = raw_entry.get("compression", default_compression)
        if payload_sha != digest or entry_comp != compression:
            fail("INVALID_MANIFEST", f"manifest.objects[{idx}] key/digest/compression mismatch")
        payload_len = raw_entry.get("payloadByteLength")
        if not isinstance(payload_len, int) or isinstance(payload_len, bool) or payload_len < 1 or payload_len > max_payload_bytes:
            fail("INVALID_MANIFEST", f"manifest.objects[{idx}].payloadByteLength invalid")
        canonical = assert_safe_relative_path(raw_entry.get("canonicalPath", ""), max_depth=max_depth, label=f"objects[{idx}].canonicalPath")
        aliases_raw = raw_entry.get("aliasPaths")
        if not isinstance(aliases_raw, list):
            fail("INVALID_MANIFEST", f"manifest.objects[{idx}].aliasPaths must be an array")
        aliases = [
            assert_safe_relative_path(a, max_depth=max_depth, label=f"objects[{idx}].aliasPaths[{j}]")
            for j, a in enumerate(aliases_raw)
        ]
        all_paths = [canonical, *aliases]
        for rel in all_paths:
            if rel in expected_files:
                fail("INVALID_MANIFEST", f"duplicate target path in manifest: {rel}")
            expected_files[rel] = (digest, payload_len)
            if len(expected_files) > max_files:
                fail("PAYLOAD_LIMIT_EXCEEDED", f"manifest target file count exceeds {max_files}")
            total_restore_bytes += payload_len
            if total_restore_bytes > max_total_restore_bytes:
                fail("PAYLOAD_LIMIT_EXCEEDED", f"manifest total restore bytes exceeds {max_total_restore_bytes}B")
        entries.append({
            "key": key,
            "filename": filename,
            "digest": digest,
            "compression": compression,
            "payloadByteLength": payload_len,
            "allPaths": all_paths,
        })

    summary = manifest.get("summary")
    if isinstance(summary, dict):
        if "uniquePayloads" in summary and summary["uniquePayloads"] != len(entries):
            fail("RESTORE_VERIFY_FAILED", "manifest summary.uniquePayloads mismatch")
        if "scannedFiles" in summary and summary["scannedFiles"] != len(expected_files):
            fail("RESTORE_VERIFY_FAILED", "manifest summary.scannedFiles mismatch")
    return entries, expected_files


def run_sync(args: argparse.Namespace, target_dir: str, zstd_bin: str) -> dict:
    endpoint, host_header = is_allowed_endpoint(args.endpoint)
    bucket = validate_bucket(args.bucket)
    region = validate_region(args.region)
    ak, sk = load_s3_credentials(args.kubeconfig, args.k8s_secret)
    s3 = S3SigV4Client(endpoint, host_header, bucket, region, ak, sk)

    primary_map = s3.list_objects(f"{SOURCE_CAS_PREFIX}/", args.max_files)
    for key, size_bytes in primary_map.items():
        parse_cas_key(key)
        if size_bytes <= 0 or size_bytes > args.max_stored_bytes:
            fail("STORED_LIMIT_EXCEEDED", f"primary object {key} size ({size_bytes}B) invalid")

    local_map = list_local_cas_dir(target_dir, args.max_files)
    extra_keys = sorted(k for k in local_map if k not in primary_map)
    if extra_keys and not args.allow_extra:
        fail("EXTRA_OBJECTS", f"secondary dir contains {len(extra_keys)} unexpected extra object(s): first={extra_keys[0]}")

    prefix_segments = SOURCE_CAS_PREFIX.split("/")
    assert_no_symlink_dirs(target_dir, prefix_segments, create=True)
    cas_dir = os.path.join(target_dir, *prefix_segments)

    copied = 0
    reused = 0
    verified_existing = 0
    total_primary_bytes = 0
    total_secondary_bytes = 0

    for key in sorted(primary_map):
        digest, compression, filename = parse_cas_key(key)
        primary_size = primary_map[key]
        total_primary_bytes += primary_size
        local_path = os.path.join(cas_dir, filename)

        if key in local_map:
            local_size = local_map[key]
            if local_size != primary_size:
                fail("IMMUTABLE_COLLISION", f"size mismatch for {key}: primary={primary_size}B secondary={local_size}B")
            if not args.no_verify_existing:
                stored_bytes = read_local_file_bounded(local_path, args.max_stored_bytes, key)
                stream_verify_and_optionally_decode(
                    stored_bytes,
                    compression,
                    digest,
                    zstd_bin=zstd_bin,
                    max_payload_bytes=args.max_payload_bytes,
                    max_stored_bytes=args.max_stored_bytes,
                    label=key,
                )
                verified_existing += 1
                total_secondary_bytes += len(stored_bytes)
            else:
                total_secondary_bytes += local_size
            reused += 1
            continue

        stored_bytes = s3.get_object(key, args.max_stored_bytes)
        if len(stored_bytes) != primary_size:
            fail("VERIFY_FAILED", f"primary size changed during download for {key}")
        expected_stored_sha = hashlib.sha256(stored_bytes).hexdigest()
        stream_verify_and_optionally_decode(
            stored_bytes,
            compression,
            digest,
            zstd_bin=zstd_bin,
            max_payload_bytes=args.max_payload_bytes,
            max_stored_bytes=args.max_stored_bytes,
            label=f"primary:{key}",
        )
        created = write_atomic_create_if_absent(cas_dir, filename, stored_bytes)
        readback = read_local_file_bounded(local_path, args.max_stored_bytes, f"secondary:{key}")
        if len(readback) != primary_size or hashlib.sha256(readback).hexdigest() != expected_stored_sha:
            fail("VERIFY_FAILED", f"secondary readback stored bytes mismatch for {key}")
        stream_verify_and_optionally_decode(
            readback,
            compression,
            digest,
            zstd_bin=zstd_bin,
            max_payload_bytes=args.max_payload_bytes,
            max_stored_bytes=args.max_stored_bytes,
            label=f"secondary:{key}",
        )
        if created:
            copied += 1
        else:
            reused += 1
        total_secondary_bytes += len(readback)

    return {
        "schemaVersion": 1,
        "artifactKind": "datapack-source-cas-hdd-sync-report",
        "mode": "sync",
        "targetDir": target_dir,
        "summary": {
            "primaryObjects": len(primary_map),
            "copiedObjects": copied,
            "reusedObjects": reused,
            "verifiedExistingObjects": verified_existing,
            "missingObjects": 0,
            "extraObjects": len(extra_keys),
            "totalPrimaryBytes": total_primary_bytes,
            "totalSecondaryBytes": total_secondary_bytes,
            "allSha256Matched": True,
        },
    }


def run_verify(args: argparse.Namespace, target_dir: str, zstd_bin: str) -> dict:
    local_map = list_local_cas_dir(target_dir, args.max_files)
    parsed_by_key: dict[str, tuple[str, str, str]] = {}
    for key in sorted(local_map):
        parsed_by_key[key] = parse_cas_key(key)

    manifest_by_key: dict[str, dict] | None = None
    if args.manifest:
        manifest = load_manifest(args.manifest)
        entries, _ = validate_manifest_entries(
            manifest,
            max_files=args.max_files,
            max_depth=DEFAULT_MAX_DEPTH,
            max_payload_bytes=args.max_payload_bytes,
            max_total_restore_bytes=args.max_total_restore_bytes,
        )
        manifest_by_key = {e["key"]: e for e in entries}
        missing = sorted(k for k in manifest_by_key if k not in parsed_by_key)
        if missing:
            fail("MISSING_OBJECT", f"secondary dir missing {len(missing)} manifest object(s): first={missing[0]}")
        extra = sorted(k for k in parsed_by_key if k not in manifest_by_key)
        if extra:
            fail("EXTRA_OBJECTS", f"secondary dir contains {len(extra)} unexpected extra object(s): first={extra[0]}")

    cas_dir = os.path.join(target_dir, *SOURCE_CAS_PREFIX.split("/"))
    total_stored = 0
    total_payload = 0
    verified = 0
    for key in sorted(parsed_by_key):
        digest, compression, filename = parsed_by_key[key]
        stored = read_local_file_bounded(os.path.join(cas_dir, filename), args.max_stored_bytes, key)
        _, payload_len, _ = stream_verify_and_optionally_decode(
            stored,
            compression,
            digest,
            zstd_bin=zstd_bin,
            max_payload_bytes=args.max_payload_bytes,
            max_stored_bytes=args.max_stored_bytes,
            label=key,
        )
        if manifest_by_key is not None and payload_len != manifest_by_key[key]["payloadByteLength"]:
            fail("DIGEST_MISMATCH", f"payloadByteLength mismatch for {key}: expected {manifest_by_key[key]['payloadByteLength']}, got {payload_len}")
        total_stored += len(stored)
        total_payload += payload_len
        verified += 1

    return {
        "schemaVersion": 1,
        "artifactKind": "datapack-source-cas-hdd-verify-report",
        "mode": "verify",
        "targetDir": target_dir,
        "manifestChecked": manifest_by_key is not None,
        "summary": {
            "verifiedObjects": verified,
            "totalStoredBytes": total_stored,
            "totalPayloadBytes": total_payload,
            "missingObjects": 0,
            "extraObjects": 0,
            "mismatchedObjects": 0,
            "allSha256Matched": True,
        },
    }


def write_restored_file_safe(restore_dir: str, rel_path: str, payload: bytes) -> None:
    target_path = os.path.abspath(os.path.join(restore_dir, rel_path))
    if not is_path_inside(restore_dir, target_path) or target_path == restore_dir:
        fail("PATH_TRAVERSAL", f"restored path escapes restore dir: {rel_path}")
    segments = rel_path.split("/")
    current = restore_dir
    for seg in segments[:-1]:
        current = os.path.join(current, seg)
        try:
            st = os.lstat(current)
            if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
                fail("PATH_TRAVERSAL", f"non-directory or symlink in restore path: {rel_path}")
        except FileNotFoundError:
            os.mkdir(current, 0o755)
    fd = os.open(target_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        view = memoryview(payload)
        written = 0
        while written < len(payload):
            n = os.write(fd, view[written:])
            if n <= 0:
                fail("WRITE_FAILED", f"short write restoring {rel_path}")
            written += n
    finally:
        os.close(fd)


def run_restore_rehearsal(args: argparse.Namespace, target_dir: str, zstd_bin: str) -> dict:
    if not args.manifest:
        fail("INVALID_ARGS", "--manifest is required for --mode restore-rehearsal")
    if not args.restore_dir:
        fail("INVALID_ARGS", "--restore-dir is required for --mode restore-rehearsal")
    restore_dir = assert_clean_abs_path(args.restore_dir, "--restore-dir")
    if is_path_inside(target_dir, restore_dir) or is_path_inside(restore_dir, target_dir):
        fail("PATH_TRAVERSAL", "--restore-dir must not overlap --target-dir")

    manifest = load_manifest(args.manifest)
    entries, expected_files = validate_manifest_entries(
        manifest,
        max_files=args.max_files,
        max_depth=DEFAULT_MAX_DEPTH,
        max_payload_bytes=args.max_payload_bytes,
        max_total_restore_bytes=args.max_total_restore_bytes,
    )

    try:
        st = os.lstat(restore_dir)
        if stat.S_ISLNK(st.st_mode) or not stat.S_ISDIR(st.st_mode):
            fail("PATH_TRAVERSAL", f"--restore-dir must be an empty directory: {restore_dir}")
        if os.listdir(restore_dir):
            fail("INVALID_ARGS", f"--restore-dir must be empty: {restore_dir}")
    except FileNotFoundError:
        os.makedirs(restore_dir, mode=0o755, exist_ok=True)

    cas_dir = os.path.join(target_dir, *SOURCE_CAS_PREFIX.split("/"))
    assert_no_symlink_dirs(target_dir, SOURCE_CAS_PREFIX.split("/"), create=False)

    total_stored = 0
    for entry in entries:
        local_path = os.path.join(cas_dir, entry["filename"])
        if not os.path.lexists(local_path):
            fail("MISSING_OBJECT", f"secondary CAS object missing during restore rehearsal: {entry['key']}")
        stored = read_local_file_bounded(local_path, args.max_stored_bytes, entry["key"])
        _, payload_len, payload = stream_verify_and_optionally_decode(
            stored,
            entry["compression"],
            entry["digest"],
            zstd_bin=zstd_bin,
            max_payload_bytes=args.max_payload_bytes,
            max_stored_bytes=args.max_stored_bytes,
            label=entry["key"],
            collect_bytes=True,
        )
        assert payload is not None
        if payload_len != entry["payloadByteLength"]:
            fail("DIGEST_MISMATCH", f"payloadByteLength mismatch for {entry['key']}")
        for rel in entry["allPaths"]:
            write_restored_file_safe(restore_dir, rel, payload)
        total_stored += len(stored)

    # Independently walk restore_dir and verify every file count, path, byte length, and SHA-256.
    discovered: dict[str, str] = {}
    stack = [(restore_dir, 0)]
    while stack:
        cur_dir, depth = stack.pop()
        for ent in sorted(os.scandir(cur_dir), key=lambda e: e.name):
            st = os.lstat(ent.path)
            rel = os.path.relpath(ent.path, restore_dir).replace(os.sep, "/")
            if stat.S_ISLNK(st.st_mode):
                fail("PATH_TRAVERSAL", f"unexpected symlink in restore dir: {rel}")
            if stat.S_ISDIR(st.st_mode):
                if depth + 1 > DEFAULT_MAX_DEPTH:
                    fail("RESTORE_VERIFY_FAILED", f"restored dir depth exceeded: {rel}")
                stack.append((ent.path, depth + 1))
                continue
            if not stat.S_ISREG(st.st_mode):
                fail("RESTORE_VERIFY_FAILED", f"unexpected non-regular entry in restore dir: {rel}")
            discovered[rel] = ent.path

    if len(discovered) != len(expected_files):
        fail("RESTORE_VERIFY_FAILED", f"restored file count mismatch: expected {len(expected_files)}, found {len(discovered)}")

    total_restored = 0
    for rel in sorted(expected_files):
        if rel not in discovered:
            fail("RESTORE_VERIFY_FAILED", f"missing restored file: {rel}")
        exp_digest, exp_len = expected_files[rel]
        h = hashlib.sha256()
        nbytes = 0
        with open(discovered[rel], "rb") as fh:
            while True:
                chunk = fh.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                nbytes += len(chunk)
                if nbytes > args.max_payload_bytes:
                    fail("PAYLOAD_LIMIT_EXCEEDED", f"restored file exceeds max payload bytes: {rel}")
                h.update(chunk)
        actual_digest = h.hexdigest()
        if nbytes != exp_len or actual_digest != exp_digest:
            fail("RESTORE_VERIFY_FAILED", f"restored file mismatch for {rel}")
        total_restored += nbytes

    return {
        "schemaVersion": 1,
        "artifactKind": "datapack-source-cas-hdd-restore-rehearsal-report",
        "mode": "restore-rehearsal",
        "targetDir": target_dir,
        "restoreDir": restore_dir,
        "summary": {
            "verifiedObjects": len(entries),
            "expectedFiles": len(expected_files),
            "restoredFiles": len(discovered),
            "totalStoredBytes": total_stored,
            "totalRestoredBytes": total_restored,
            "allSha256Matched": True,
        },
    }


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Homelab secondary HDD CAS sync and verification tool")
    parser.add_argument("--mode", required=True, choices=("sync", "verify", "restore-rehearsal"))
    parser.add_argument("--target-dir", required=True)
    parser.add_argument("--require-mountpoint", default=None)
    parser.add_argument("--endpoint", default="http://10.43.205.209:9000")
    parser.add_argument("--bucket", default="easysubway-datapacks")
    parser.add_argument("--region", default="us-east-1")
    parser.add_argument("--kubeconfig", default=None)
    parser.add_argument("--k8s-secret", default=None)
    parser.add_argument("--manifest", default=None)
    parser.add_argument("--restore-dir", default=None)
    parser.add_argument("--no-verify-existing", action="store_true")
    parser.add_argument("--allow-extra", action="store_true")
    parser.add_argument("--max-files", type=int, default=DEFAULT_MAX_FILES)
    parser.add_argument("--max-stored-bytes", type=int, default=DEFAULT_MAX_STORED_BYTES)
    parser.add_argument("--max-payload-bytes", type=int, default=DEFAULT_MAX_PAYLOAD_BYTES)
    parser.add_argument("--max-total-restore-bytes", type=int, default=DEFAULT_MAX_RESTORE_TOTAL_BYTES)
    parser.add_argument("--zstd-bin", default=None)
    args = parser.parse_args(argv)
    for name in ("max_files", "max_stored_bytes", "max_payload_bytes", "max_total_restore_bytes"):
        if getattr(args, name) < 1:
            fail("INVALID_ARGS", f"--{name.replace('_', '-')} must be >= 1")
    return args


def main(argv: list[str] | None = None) -> int:
    try:
        args = parse_args(sys.argv[1:] if argv is None else argv)
        target_dir = assert_clean_abs_path(args.target_dir, "--target-dir")
        check_mountpoint_requirement(target_dir, args.require_mountpoint)
        zstd_bin = resolve_zstd_bin(args.zstd_bin)
        if args.mode == "sync":
            report = run_sync(args, target_dir, zstd_bin)
        elif args.mode == "verify":
            report = run_verify(args, target_dir, zstd_bin)
        else:
            report = run_restore_rehearsal(args, target_dir, zstd_bin)
        sys.stdout.write(json.dumps(report, indent=2) + "\n")
        return 0
    except CasSecondaryError as exc:
        sys.stderr.write(f"[{exc.code}] {exc}\n")
        return 1
    except Exception as exc:
        sys.stderr.write(f"[UNEXPECTED] {exc}\n")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
