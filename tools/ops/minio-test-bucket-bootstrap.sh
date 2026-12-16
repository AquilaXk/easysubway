#!/usr/bin/env bash
set -Eeuo pipefail

# Phase 1 QA 7: MinIO 412 통합 테스트 전용 비공개 버킷을 멱등 생성한다.
# - 공개 버킷 정책을 설정하지 않는다. 테스트 전용 버킷은 기본 비공개 상태로 둔다.
# - 자격증명 값은 env로만 받고 출력하지 않는다. 운영 버킷(easysubway-datapacks)은 대상으로 삼지 않는다.
# - 실행 전제: Tailscale SSH + kubectl port-forward 릴레이(http://127.0.0.1:19000)와 관리 자격증명.

ENDPOINT="${MINIO_TEST_ENDPOINT:-http://127.0.0.1:19000}"
BUCKET="${MINIO_TEST_BUCKET:-easysubway-datapacks-test}"
ADMIN_ACCESS_KEY="${MINIO_TEST_ADMIN_ACCESS_KEY:-}"
ADMIN_SECRET_KEY="${MINIO_TEST_ADMIN_SECRET_KEY:-}"
REGION="${MINIO_TEST_REGION:-us-east-1}"

if [[ ! "${ENDPOINT}" =~ ^http://127\.0\.0\.1:[0-9]{1,5}$ ]]; then
	printf 'MINIO_TEST_ENDPOINT must be loopback http://127.0.0.1:<port>\n' >&2
	exit 2
fi
if [[ ! "${BUCKET}" =~ ^easysubway-datapacks-test[a-z0-9-]{0,32}$ ]]; then
	printf 'MINIO_TEST_BUCKET must start with easysubway-datapacks-test\n' >&2
	exit 2
fi
if [[ -z "${ADMIN_ACCESS_KEY}" || -z "${ADMIN_SECRET_KEY}" ]]; then
	printf 'MINIO_TEST_ADMIN_ACCESS_KEY and MINIO_TEST_ADMIN_SECRET_KEY are required\n' >&2
	exit 2
fi

tmp_dir="$(mktemp -d)"
chmod 700 "${tmp_dir}"
response_body="${tmp_dir}/response.body"
trap 'rm -rf -- "${tmp_dir}"' EXIT

status="$(curl -sS -m 15 -o "${response_body}" -w '%{http_code}' \
	--aws-sigv4 "aws:amz:${REGION}:s3" \
	--user "${ADMIN_ACCESS_KEY}:${ADMIN_SECRET_KEY}" \
	-X PUT \
	"${ENDPOINT}/${BUCKET}")"
if [[ "${status}" == "200" || "${status}" == "204" ]]; then
	printf 'test bucket created: bucket=%s http=%s public_policy=none\n' "${BUCKET}" "${status}"
	exit 0
fi
if [[ "${status}" == "409" ]] && grep -Eq 'BucketAlreadyOwnedByYou|BucketAlreadyExists' "${response_body}"; then
	printf 'test bucket already exists: bucket=%s http=%s public_policy=none\n' "${BUCKET}" "${status}"
	exit 0
fi
printf 'test bucket bootstrap failed: bucket=%s http=%s\n' "${BUCKET}" "${status}" >&2
exit 1
