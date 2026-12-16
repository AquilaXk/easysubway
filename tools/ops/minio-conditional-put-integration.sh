#!/usr/bin/env bash
set -Eeuo pipefail

# Phase 1 QA 7 / Q3: MinIO 단일 드라이브에서 If-None-Match:* PUT의 412 불변성을 검증한다.
# 합격 기준: 최초 PUT 2xx, 동일 키 재PUT 412, GET 200과 본문·sha256 일치, 이후 테스트 객체 정리.
# - 라이브 실행은 자격증명과 port-forward 릴레이가 필요하므로 Phase 1 게이트 항목으로 남긴다.
# - 계약 versionId 제거(Phase 2)는 이 테스트 통과 전에는 머지하지 않는다.
# - 자격증명 값은 env로만 받고 출력하지 않는다. 테스트 객체는 종료 시 같은 키만 삭제한다.

ENDPOINT="${MINIO_TEST_ENDPOINT:-http://127.0.0.1:19000}"
BUCKET="${MINIO_TEST_BUCKET:-easysubway-datapacks-test}"
ACCESS_KEY="${MINIO_TEST_ACCESS_KEY:-}"
SECRET_KEY="${MINIO_TEST_SECRET_KEY:-}"
REGION="${MINIO_TEST_REGION:-us-east-1}"

if [[ ! "${ENDPOINT}" =~ ^http://127\.0\.0\.1:[0-9]{1,5}$ ]]; then
	printf 'MINIO_TEST_ENDPOINT must be loopback http://127.0.0.1:<port>\n' >&2
	exit 2
fi
if [[ ! "${BUCKET}" =~ ^easysubway-datapacks-test[a-z0-9-]{0,32}$ ]]; then
	printf 'MINIO_TEST_BUCKET must start with easysubway-datapacks-test\n' >&2
	exit 2
fi
if [[ -z "${ACCESS_KEY}" || -z "${SECRET_KEY}" ]]; then
	printf 'MINIO_TEST_ACCESS_KEY and MINIO_TEST_SECRET_KEY are required\n' >&2
	exit 2
fi
for required in curl sha256sum; do
	if [[ "${required}" == "sha256sum" ]] && ! command -v sha256sum >/dev/null 2>&1 && command -v shasum >/dev/null 2>&1; then
		continue
	fi
	command -v "${required}" >/dev/null 2>&1 || { printf 'required command missing: %s\n' "${required}" >&2; exit 2; }
done

sha256_file() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | awk '{print $1}'
	else
		shasum -a 256 "$1" | awk '{print $1}'
	fi
}

tmp_dir="$(mktemp -d)"
chmod 700 "${tmp_dir}"
upload_body="${tmp_dir}/upload.body"
get_body="${tmp_dir}/get.body"
response_body="${tmp_dir}/response.body"
key="phase1-probe-$(date -u +%Y%m%dT%H%M%SZ)-$$-${RANDOM}.txt"
object_path="/${BUCKET}/${key}"
object_created=0

signed_request() {
	local method="$1" path="$2" output="$3"
	shift 3
	curl -sS -m 30 -o "${output}" -w '%{http_code}' \
		--aws-sigv4 "aws:amz:${REGION}:s3" \
		--user "${ACCESS_KEY}:${SECRET_KEY}" \
		-X "${method}" "$@" "${ENDPOINT}${path}"
}

cleanup() {
	if [[ "${object_created}" == "1" ]]; then
		signed_request DELETE "${object_path}" "${response_body}" >/dev/null 2>&1 || true
	fi
	rm -rf -- "${tmp_dir}"
}
trap cleanup EXIT

printf 'phase1 conditional-put probe %s\n' "${key}" > "${upload_body}"
expected_sha="$(sha256_file "${upload_body}")"

first_status="$(signed_request PUT "${object_path}" "${response_body}" \
	--data-binary "@${upload_body}" -H 'If-None-Match: *' -H 'Content-Type: text/plain')"
if [[ ! "${first_status}" =~ ^2[0-9][0-9]$ ]]; then
	printf 'FAIL: first conditional PUT expected 2xx, got HTTP %s\n' "${first_status}" >&2
	exit 1
fi
object_created=1

second_status="$(signed_request PUT "${object_path}" "${response_body}" \
	--data-binary "@${upload_body}" -H 'If-None-Match: *' -H 'Content-Type: text/plain')"
if [[ "${second_status}" != "412" ]]; then
	printf 'FAIL: duplicate conditional PUT expected 412, got HTTP %s\n' "${second_status}" >&2
	exit 1
fi

get_status="$(signed_request GET "${object_path}" "${get_body}")"
if [[ "${get_status}" != "200" ]]; then
	printf 'FAIL: GET expected 200, got HTTP %s\n' "${get_status}" >&2
	exit 1
fi
actual_sha="$(sha256_file "${get_body}")"
if [[ "${actual_sha}" != "${expected_sha}" ]]; then
	printf 'FAIL: GET sha256 mismatch\n' >&2
	exit 1
fi

delete_status="$(signed_request DELETE "${object_path}" "${response_body}")"
if [[ "${delete_status}" != "200" && "${delete_status}" != "204" && "${delete_status}" != "404" ]]; then
	printf 'FAIL: cleanup DELETE expected 2xx/404, got HTTP %s\n' "${delete_status}" >&2
	exit 1
fi
object_created=0
printf 'PASS: first_put=%s duplicate_put=%s get=%s sha256=%s cleanup=%s bucket=%s\n' \
	"${first_status}" "${second_status}" "${get_status}" "${actual_sha}" "${delete_status}" "${BUCKET}"
