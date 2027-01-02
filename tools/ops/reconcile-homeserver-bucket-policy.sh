#!/usr/bin/env bash
set -euo pipefail

# 홈서버 MinIO datapack 버킷 공개 읽기 정책(read-only anonymous download)을 수렴·검증한다.
# - 허용 공개 prefix: catalog/*, candidate-inputs/sha256/*, server-route-bundles/*, server-route-bundle-publication-descriptors/*
# - 차단 대상: s3:ListBucket, source-raw/*, candidates/*, 쓰기/삭제 권한, 비공개 버킷(easysubway-map-catalog·리포트 업로드 버킷)
# - EASYSUBWAY_RUNTIME=k3s(기본): 운영자 kubeconfig로 deployment/object-storage 내부에서 실행한다.
# - EASYSUBWAY_RUNTIME=direct: 로컬/포트포워드 MinIO 엔드포인트에 mc로 직접 적용한다.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "${ROOT_DIR}/tools/ops/backup-path-guard.sh"

RUNTIME="${EASYSUBWAY_RUNTIME:-k3s}"
K3S_BINARY="${K3S_BINARY:-/usr/local/bin/k3s}"
KUBECONFIG="${KUBECONFIG:-/etc/rancher/k3s/k3s.yaml}"
K8S_NAMESPACE="${EASYSUBWAY_K8S_NAMESPACE:-easysubway}"
DATAPACK_BUCKET="${EASYSUBWAY_DATAPACK_BUCKET:-easysubway-datapacks}"
MAP_CATALOG_BUCKET="${EASYSUBWAY_MAP_CATALOG_BUCKET:-easysubway-map-catalog}"
MINIO_ENDPOINT="${EASYSUBWAY_OBJECT_STORAGE_ENDPOINT:-http://127.0.0.1:9000}"

if [[ "${RUNTIME}" != "k3s" && "${RUNTIME}" != "direct" ]]; then
	printf 'unsupported EASYSUBWAY_RUNTIME: %s (expected k3s|direct)\n' "${RUNTIME}" >&2
	exit 2
fi

for bucket_var in DATAPACK_BUCKET MAP_CATALOG_BUCKET; do
	bucket_val="${!bucket_var}"
	if [[ ! "${bucket_val}" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ || "${bucket_val}" == *".."* ]]; then
		printf 'invalid %s: %s\n' "${bucket_var}" "${bucket_val}" >&2
		exit 2
	fi
done

if [[ "${DATAPACK_BUCKET}" == "${MAP_CATALOG_BUCKET}" ]]; then
	printf 'DATAPACK_BUCKET and MAP_CATALOG_BUCKET must be distinct\n' >&2
	exit 2
fi

read -r -d '' RECONCILE_SCRIPT <<'SH' || true
set -eu
umask 077
datapack_bucket="$1"
map_catalog_bucket="$2"
endpoint="$3"

mc_cfg="$(mktemp -d "${TMPDIR:-/tmp}/mc-policy-reconcile.XXXXXX")"
policy_file="${mc_cfg}/datapack-policy.json"
cleanup() { rm -rf "${mc_cfg}"; }
trap cleanup EXIT
export MC_CONFIG_DIR="${mc_cfg}"

test -n "${MINIO_ROOT_USER:-}" && test -n "${MINIO_ROOT_PASSWORD:-}" || {
	echo "object storage credentials missing" >&2
	exit 1
}

uri_encode() {
	str="$1"
	out=""
	while [ -n "${str}" ]; do
		rest="${str#?}"
		ch="${str%"${rest}"}"
		case "${ch}" in
			[A-Za-z0-9._~-]) out="${out}${ch}" ;;
			*) out="${out}%$(printf '%02X' "'${ch}")" ;;
		esac
		str="${rest}"
	done
	printf '%s' "${out}"
}

ep_scheme="${endpoint%%://*}"
ep_host_path="${endpoint#*://}"
export MC_HOST_target="${ep_scheme}://$(uri_encode "${MINIO_ROOT_USER}"):$(uri_encode "${MINIO_ROOT_PASSWORD}")@${ep_host_path}"
mc mb --ignore-existing "target/${datapack_bucket}" >/dev/null
mc mb --ignore-existing "target/${map_catalog_bucket}" >/dev/null

cat <<JSON > "${policy_file}"
{"Statement":[{"Action":["s3:ListBucket"],"Effect":"Deny","Principal":{"AWS":["*"]},"Resource":["arn:aws:s3:::${datapack_bucket}"],"Sid":"DenyAnonymousListBucket"},{"Action":["s3:GetObject"],"Effect":"Allow","Principal":{"AWS":["*"]},"Resource":["arn:aws:s3:::${datapack_bucket}/catalog/*","arn:aws:s3:::${datapack_bucket}/candidate-inputs/sha256/*","arn:aws:s3:::${datapack_bucket}/server-route-bundles/*","arn:aws:s3:::${datapack_bucket}/server-route-bundle-publication-descriptors/*"],"Sid":"AllowAnonymousPublicDatapackRead"}],"Version":"2012-10-17"}
JSON

mc anonymous set-json "${policy_file}" "target/${datapack_bucket}" >/dev/null
applied="$(mc anonymous get-json "target/${datapack_bucket}")"
for required_prefix in \
	"arn:aws:s3:::${datapack_bucket}/catalog/*" \
	"arn:aws:s3:::${datapack_bucket}/candidate-inputs/sha256/*" \
	"arn:aws:s3:::${datapack_bucket}/server-route-bundles/*" \
	"arn:aws:s3:::${datapack_bucket}/server-route-bundle-publication-descriptors/*"; do
	case "${applied}" in
		*"${required_prefix}"*) ;;
		*)
			printf 'bucket policy read-back missing required resource: %s\n' "${required_prefix}" >&2
			exit 1
			;;
	esac
done
case "${applied}" in
	*"s3:ListBucket"*) ;;
	*)
		echo "bucket policy read-back missing s3:ListBucket deny statement" >&2
		exit 1
		;;
esac
case "${applied}" in
	*"source-raw"*|*"s3:PutObject"*|*"s3:DeleteObject"*|*"s3:*"*|*"${datapack_bucket}/candidate-inputs/*"*)
		echo "bucket policy read-back exposed forbidden prefix or write permission" >&2
		exit 1
		;;
esac
printf 'homeserver datapack bucket policy reconciled: bucket=%s private_map_catalog=%s\n' "${datapack_bucket}" "${map_catalog_bucket}"
SH

if [[ "${RUNTIME}" == "k3s" ]]; then
	easysubway_init_k3s_exec_runtime "rollout deployment/object-storage to apply lifecycle.postStart"
	"${K3S_BINARY}" kubectl -n "${K8S_NAMESPACE}" exec deployment/object-storage -- sh -c \
		"${RECONCILE_SCRIPT}" sh "${DATAPACK_BUCKET}" "${MAP_CATALOG_BUCKET}" "http://127.0.0.1:9000"
else
	if [[ ! "${MINIO_ENDPOINT}" =~ ^https?://[A-Za-z0-9._:-]+$ ]]; then
		printf 'invalid EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: %s\n' "${MINIO_ENDPOINT}" >&2
		exit 2
	fi
	sh -c "${RECONCILE_SCRIPT}" sh "${DATAPACK_BUCKET}" "${MAP_CATALOG_BUCKET}" "${MINIO_ENDPOINT}"
fi
