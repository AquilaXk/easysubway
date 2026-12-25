#!/usr/bin/env bash
# 고정한 arm64 JDK 아카이브를 내려받아 SHA-256을 확인한 뒤 경로를 출력한다.
set -euo pipefail

archive_name="OpenJDK21U-jdk_aarch64_linux_hotspot_21.0.13.1_2.tar.gz"
archive_sha256="8c72816a6b308842d5ed1f13e5826b69c567da4784f7238d7e800efa71fe54b1"
archive_url="https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/${archive_name}"

output_path="${1:?usage: $0 <output-path>}"
mkdir -p "$(dirname "${output_path}")"
curl --fail --silent --show-error --location \
  --proto '=https' --proto-redir '=https' --tlsv1.2 \
  --retry 3 --retry-delay 2 --retry-all-errors \
  --connect-timeout 10 --max-time 300 \
  --output "${output_path}" \
  "${archive_url}"
if ! printf '%s  %s\n' "${archive_sha256}" "${output_path}" | sha256sum --check --status; then
  echo "pinned JDK archive checksum mismatch" >&2
  exit 1
fi
printf '%s\n' "${output_path}"
