#!/usr/bin/env node
// GitOps 단일 배포 경로에서 Journey V3 공개 런타임(라우트 번들 디스크립터·릴리스 튜플·백엔드 이미지 다이제스트)을
// 산출·검증하고 infra/gitops/base 매니페스트(ConfigMap + kustomization)에 반영한다.
// Secret(sops backend-env)에는 자격증명만 남기고 공개 런타임 값 11개는 평문 ConfigMap(journey-runtime)으로 관리하며,
// Deployment가 envFrom configMapRef로 뒤에서 덮어쓴다.
//
// 두 가지 입력 모드를 지원한다:
// 1. 직접 GitOps 배포/롤백 모드(--action deploy|rollback): 워크플로 입력(backend_image, deployment_revision,
//    descriptor_url/file)과 저장소 추적 파일(contracts/api, infra/gitops/secrets/backend-env.sops.yaml,
//    기존 journey-runtime-configmap.yaml)만으로 공개 런타임 11개 키를 결정적으로 산출·검증한다.
// 2. 공개 런타임 스냅샷 파일 모드(--runtime-file <path>): 검증된 JSON 스냅샷으로 매니페스트를 갱신한다.
// 모든 검증은 fail-closed다: 디스크립터 sha256·릴리스 튜플·활성화 요청 식별자·신선도 창·크기 상한이
// 하나라도 어긋나면 파일을 쓰지 않고 실패한다.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { isMainModule } from "../lib/is-main-module.mjs";

export const RUNTIME_ARTIFACT_KIND = "homeserver-journey-runtime-public";
export const GITOPS_CONFIGMAP_PATH = "infra/gitops/base/journey-runtime-configmap.yaml";
export const GITOPS_KUSTOMIZATION_PATH = "infra/gitops/base/kustomization.yaml";
export const GITOPS_BACKEND_ENV_SOPS_PATH = "infra/gitops/secrets/backend-env.sops.yaml";
export const BACKEND_IMAGE_REPOSITORY = "ghcr.io/aquilaxk/easysubway-backend";
export const JOURNEY_CONTRACT_FILES = Object.freeze([
  "journey-v3-error-catalog.json",
  "journey-v3-error-disposition.json",
  "journey-v3-session-integrity.json",
  "journey-v3.openapi.yaml",
]);
export const RUNTIME_KEYS = Object.freeze([
  "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256",
  "EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST",
  "EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION",
  "EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256",
  "EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256",
  "EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION",
  "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY",
  "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID",
  "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM",
  "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64",
  "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL",
]);

const SHA256_HEX = /^[a-f0-9]{64}$/u;
const IMAGE_DIGEST = /^sha256:[a-f0-9]{64}$/u;
const FULL_BACKEND_IMAGE = /^ghcr\.io\/aquilaxk\/easysubway-backend@(sha256:[a-f0-9]{64})$/u;
const GIT_SHA = /^[a-f0-9]{40}$/u;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const POSITIVE_DECIMAL = /^[1-9][0-9]{0,8}$/u;
const HTTPS_URL = /^https:\/\/[^\s]+$/u;
const TRUSTED_DESCRIPTOR_BASE_URL = /^(?:https:\/\/objectstorage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.oraclecloud\.com\/n\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/b\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/o|https:\/\/datapack\.aquilaxk\.site)$/u;
const TRUSTED_DESCRIPTOR_URL = /^https:\/\/(?:objectstorage\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.oraclecloud\.com\/n\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/b\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\/o|datapack\.aquilaxk\.site)\/server-route-bundle-publication-descriptors\/v2\/([a-f0-9]{64})\.json$/u;
const MAX_DESCRIPTOR_BYTES = 1024 * 1024;
const MAX_CONFIG_FILE_BYTES = 256 * 1024;
const DESCRIPTOR_FETCH_TIMEOUT_MS = 20_000;
const RUNTIME_HASH_ANNOTATION = /(\n          easysubway\.io\/journey-runtime-sha256: )"[a-f0-9]{64}"/u;
const BACKEND_IMAGE_DIGEST_LINE = /(  - name: __BACKEND_IMAGE__\n    newName: ghcr\.io\/aquilaxk\/easysubway-backend\n    digest: )sha256:[a-f0-9]{64}/u;
const BACKEND_IMAGE_DIGEST_EXTRACT = /  - name: __BACKEND_IMAGE__\n    newName: ghcr\.io\/aquilaxk\/easysubway-backend\n    digest: (sha256:[a-f0-9]{64})/u;
const RUNTIME_ENV_FROM_PATCH = /- op: add\n\s+path: \/spec\/template\/spec\/containers\/0\/envFrom\/-\n\s+value:\n\s+configMapRef:\n\s+name: journey-runtime/u;

function fail(code, detail = "") {
  throw new Error(detail ? `${code}: ${detail}` : code);
}

const codeUnitOrder = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.keys(value).sort(codeUnitOrder)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const sha256Bytes = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function readRegularBoundedBytes(filePath, label, maxBytes) {
  if (typeof filePath !== "string" || filePath.length === 0 || filePath.includes("\0")) {
    fail("GITOPS_RUNTIME_INVALID", `${label} path is invalid`);
  }
  let stat;
  try {
    stat = await lstat(filePath);
  } catch {
    fail("GITOPS_RUNTIME_INVALID", `${label} is missing: ${filePath}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    fail("GITOPS_RUNTIME_INVALID", `${label} must be a regular file`);
  }
  if (stat.size <= 0 || stat.size > maxBytes) {
    fail("GITOPS_RUNTIME_INVALID", `${label} size out of bounds (1..${maxBytes} bytes)`);
  }
  const bytes = await readFile(filePath);
  if (bytes.length === 0 || bytes.length > maxBytes) {
    fail("GITOPS_RUNTIME_INVALID", `${label} size out of bounds (1..${maxBytes} bytes)`);
  }
  return bytes;
}

function parseInstant(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) {
    fail("GITOPS_RUNTIME_INVALID", `${label} must be an ISO-8601 instant`);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) fail("GITOPS_RUNTIME_INVALID", `${label} is invalid`);
  return parsed;
}

function parseAndVerifyDescriptorObject(descriptor) {
  if (!descriptor || typeof descriptor !== "object" || Array.isArray(descriptor)
    || descriptor.schemaVersion !== 2
    || descriptor.artifactKind !== "server-route-bundle-publication-descriptor"
    || !SHA256_HEX.test(descriptor.descriptorSha256 ?? "")) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor identity is invalid");
  }
  const payload = { ...descriptor };
  delete payload.descriptorSha256;
  if (sha256(canonicalJson(payload)) !== descriptor.descriptorSha256) {
    fail("GITOPS_RUNTIME_INVALID", "descriptorSha256 does not match the descriptor payload");
  }
  return descriptor;
}

function decodeDescriptor(base64) {
  if (typeof base64 !== "string" || base64.length === 0 || base64.length > Math.ceil(MAX_DESCRIPTOR_BYTES / 3) * 4) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor base64 is missing or too large");
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0 || bytes.length > MAX_DESCRIPTOR_BYTES || bytes.toString("base64") !== base64) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor base64 is not canonical");
  }
  let descriptor;
  try {
    descriptor = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("GITOPS_RUNTIME_INVALID", "descriptor is not valid JSON");
  }
  return parseAndVerifyDescriptorObject(descriptor);
}

function parseDescriptorJsonBytes(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_DESCRIPTOR_BYTES) {
    fail("GITOPS_RUNTIME_INVALID", `descriptor size out of bounds (1..${MAX_DESCRIPTOR_BYTES} bytes)`);
  }
  let descriptor;
  try {
    descriptor = JSON.parse(bytes.toString("utf8"));
  } catch {
    fail("GITOPS_RUNTIME_INVALID", "descriptor is not valid JSON");
  }
  return parseAndVerifyDescriptorObject(descriptor);
}

function normalizePublicKeyPem(rawPem) {
  if (typeof rawPem !== "string") {
    fail("GITOPS_RUNTIME_INVALID", "current public key PEM is invalid");
  }
  const normalized = rawPem.replaceAll("\\n", "\n").trim();
  if (normalized.length > 16 * 1024
    || !normalized.startsWith("-----BEGIN PUBLIC KEY-----")
    || !normalized.endsWith("-----END PUBLIC KEY-----")
    || normalized.includes("\0")) {
    fail("GITOPS_RUNTIME_INVALID", "current public key PEM is invalid");
  }
  return normalized;
}

/** 기존 infra/gitops/base/journey-runtime-configmap.yaml의 data 키 11개를 fail-closed로 파싱한다. */
export function parseRuntimeConfigMap(yamlText) {
  if (typeof yamlText !== "string" || yamlText.length === 0) {
    fail("GITOPS_CONFIGMAP_INVALID", "journey-runtime-configmap.yaml is empty");
  }
  const dataIndex = yamlText.indexOf("\ndata:\n");
  if (dataIndex === -1) {
    fail("GITOPS_CONFIGMAP_INVALID", "journey-runtime-configmap.yaml is missing data block");
  }
  const keys = {};
  for (const line of yamlText.slice(dataIndex + "\ndata:\n".length).split("\n")) {
    if (line.trim() === "") continue;
    const match = /^  ([A-Z0-9_]+): ("(?:[^"\\]|\\.)*")$/u.exec(line);
    if (!match) {
      fail("GITOPS_CONFIGMAP_INVALID", `unexpected line in journey-runtime-configmap.yaml data block: ${line.slice(0, 48)}`);
    }
    const [, name, encoded] = match;
    if (Object.hasOwn(keys, name)) {
      fail("GITOPS_CONFIGMAP_INVALID", `duplicate key in journey-runtime-configmap.yaml: ${name}`);
    }
    let decoded;
    try {
      decoded = JSON.parse(encoded);
    } catch {
      fail("GITOPS_CONFIGMAP_INVALID", `invalid JSON string value for ${name}`);
    }
    if (typeof decoded !== "string" || decoded.length === 0 || decoded.includes("\0")) {
      fail("GITOPS_CONFIGMAP_INVALID", `key ${name} must decode to a non-empty string`);
    }
    keys[name] = decoded;
  }
  const names = Object.keys(keys).sort(codeUnitOrder);
  if (names.length !== RUNTIME_KEYS.length || names.some((name, index) => name !== RUNTIME_KEYS[index])) {
    fail("GITOPS_CONFIGMAP_INVALID", "journey-runtime-configmap.yaml keys do not match RUNTIME_KEYS");
  }
  return keys;
}

/** kustomization.yaml에서 고정된 백엔드 이미지 다이제스트(sha256:...)를 추출한다. */
export function extractPinnedBackendDigest(kustomizationText) {
  const matches = [...String(kustomizationText ?? "").matchAll(new RegExp(BACKEND_IMAGE_DIGEST_EXTRACT.source, "gu"))];
  if (matches.length !== 1) {
    fail("GITOPS_KUSTOMIZATION_SHAPE_INVALID", "expected exactly one backend image digest pin");
  }
  return matches[0][1];
}

/** git 이력에서 현재 kustomization 다이제스트와 다른 직전 불변 백엔드 다이제스트를 fail-closed로 찾는다. */
export function resolvePreviousBackendDigest({ repoRoot, currentDigest, gitExec = execFileSync } = {}) {
  const root = path.resolve(repoRoot ?? ".");
  const activeDigest = currentDigest;
  if (!IMAGE_DIGEST.test(activeDigest ?? "")) {
    fail("GITOPS_RUNTIME_INVALID", "current backend digest is invalid");
  }
  let logOutput;
  try {
    logOutput = gitExec("git", ["-C", root, "log", "--format=%H", "--", GITOPS_KUSTOMIZATION_PATH], {
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (error) {
    fail("GITOPS_ROLLBACK_TARGET_MISSING", `failed to inspect git history of ${GITOPS_KUSTOMIZATION_PATH}: ${error.message}`);
  }
  const commits = logOutput.split("\n").map((line) => line.trim()).filter((line) => GIT_SHA.test(line));
  for (const commit of commits) {
    let content;
    try {
      content = gitExec("git", ["-C", root, "show", `${commit}:${GITOPS_KUSTOMIZATION_PATH}`], {
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
      });
    } catch {
      continue;
    }
    const match = BACKEND_IMAGE_DIGEST_EXTRACT.exec(content);
    if (!match) continue;
    const candidateDigest = match[1];
    if (candidateDigest !== activeDigest) {
      return {
        digest: candidateDigest,
        backendImage: `${BACKEND_IMAGE_REPOSITORY}@${candidateDigest}`,
        sourceCommit: commit,
      };
    }
  }
  fail("GITOPS_ROLLBACK_TARGET_MISSING", `no prior distinct backend image digest found in git history of ${GITOPS_KUSTOMIZATION_PATH}`);
}

/** contracts/api의 4개 정본 계약 파일로 journeyContractSha256을 계산한다(homeserver-journey-helper.py와 동일). */
export async function computeJourneyContractSha256(repoRoot) {
  const contractsDir = path.join(path.resolve(repoRoot ?? "."), "contracts/api");
  const digests = {};
  for (const fileName of JOURNEY_CONTRACT_FILES) {
    const bytes = await readRegularBoundedBytes(path.join(contractsDir, fileName), `contract ${fileName}`, MAX_DESCRIPTOR_BYTES);
    digests[fileName] = sha256Bytes(bytes);
  }
  return sha256(canonicalJson(digests));
}

/** GitOps 백엔드 시크릿 매니페스트(infra/gitops/secrets/backend-env.sops.yaml)의 SHA-256을 계산한다. */
export async function computeGitopsBackendConfigSha256(repoRoot) {
  const sopsPath = path.join(path.resolve(repoRoot ?? "."), GITOPS_BACKEND_ENV_SOPS_PATH);
  const bytes = await readRegularBoundedBytes(sopsPath, GITOPS_BACKEND_ENV_SOPS_PATH, MAX_CONFIG_FILE_BYTES);
  return sha256Bytes(bytes);
}

async function fetchDescriptorFromUrl(url, fetchImpl = fetch) {
  const match = TRUSTED_DESCRIPTOR_URL.exec(url ?? "");
  if (!match) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor URL must be a trusted v2 publication descriptor HTTPS URL");
  }
  const expectedUrlSha = match[1];
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(DESCRIPTOR_FETCH_TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": "easysubway-gitops-deploy/1" },
  });
  if (!response || response.status !== 200) {
    fail("GITOPS_RUNTIME_INVALID", `descriptor download returned HTTP ${response?.status ?? "unknown"}`);
  }
  let bytes;
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      total += buf.length;
      if (total > MAX_DESCRIPTOR_BYTES) {
        await reader.cancel().catch(() => {});
        fail("GITOPS_RUNTIME_INVALID", `descriptor download exceeds size limit (${MAX_DESCRIPTOR_BYTES} bytes)`);
      }
      chunks.push(buf);
    }
    bytes = Buffer.concat(chunks);
  } else {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > MAX_DESCRIPTOR_BYTES) {
      fail("GITOPS_RUNTIME_INVALID", `descriptor download exceeds size limit (${MAX_DESCRIPTOR_BYTES} bytes)`);
    }
    bytes = buf;
  }
  const descriptor = parseDescriptorJsonBytes(bytes);
  if (descriptor.descriptorSha256 !== expectedUrlSha) {
    fail("GITOPS_RUNTIME_INVALID", "descriptorSha256 does not match the descriptor URL hash");
  }
  return descriptor;
}

/** 공개 런타임 값의 형식·디스크립터·릴리스 튜플을 검증한다. 하나라도 어긋나면 던진다(fail-closed). */
export function validateRuntimePublic({ runtime, now = new Date() } = {}) {
  if (!runtime || typeof runtime !== "object" || Array.isArray(runtime)) {
    fail("GITOPS_RUNTIME_INVALID", "runtime must be an object");
  }
  if (runtime.schemaVersion !== 1 || runtime.artifactKind !== RUNTIME_ARTIFACT_KIND) {
    fail("GITOPS_RUNTIME_INVALID", "runtime artifact identity is invalid");
  }
  if (!Number.isSafeInteger(runtime.releaseSequence) || runtime.releaseSequence < 1) {
    fail("GITOPS_RUNTIME_INVALID", "releaseSequence must be a positive integer");
  }
  if (!Number.isSafeInteger(runtime.trafficGeneration) || runtime.trafficGeneration < 1) {
    fail("GITOPS_RUNTIME_INVALID", "trafficGeneration must be a positive integer");
  }
  if (!SHA256_HEX.test(runtime.descriptorSha256 ?? "") || !SHA256_HEX.test(runtime.releaseTupleSha256 ?? "")) {
    fail("GITOPS_RUNTIME_INVALID", "runtime hashes must be sha256");
  }
  const freshUntilMs = parseInstant(runtime.freshUntil, "freshUntil");
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMs)) fail("GITOPS_RUNTIME_INVALID", "now is invalid");
  if (nowMs >= freshUntilMs) fail("GITOPS_RUNTIME_STALE", `runtime freshUntil ${runtime.freshUntil} is not in the future`);
  const keys = runtime.keys;
  if (!keys || typeof keys !== "object" || Array.isArray(keys)) {
    fail("GITOPS_RUNTIME_INVALID", "runtime keys must be an object");
  }
  const names = Object.keys(keys).sort(codeUnitOrder);
  if (names.length !== RUNTIME_KEYS.length || names.some((name, index) => name !== RUNTIME_KEYS[index])) {
    fail("GITOPS_RUNTIME_INVALID", "runtime keys must be exactly the journey runtime public key set");
  }
  for (const name of RUNTIME_KEYS) {
    if (typeof keys[name] !== "string" || keys[name].length === 0 || keys[name].includes("\0")) {
      fail("GITOPS_RUNTIME_INVALID", `runtime key ${name} must be a non-empty string`);
    }
  }
  if (!SHA256_HEX.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256)) {
    fail("GITOPS_RUNTIME_INVALID", "backendConfigSha256 is invalid");
  }
  if (!IMAGE_DIGEST.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST)) {
    fail("GITOPS_RUNTIME_INVALID", "backend image digest is invalid");
  }
  if (!GIT_SHA.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION)) {
    fail("GITOPS_RUNTIME_INVALID", "deploymentRevision is invalid");
  }
  if (!SHA256_HEX.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256)) {
    fail("GITOPS_RUNTIME_INVALID", "journeyContractSha256 is invalid");
  }
  if (!SHA256_HEX.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256)) {
    fail("GITOPS_RUNTIME_INVALID", "releaseTupleSha256 key is invalid");
  }
  if (!POSITIVE_DECIMAL.test(keys.EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION)
    || Number(keys.EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION) !== runtime.trafficGeneration) {
    fail("GITOPS_RUNTIME_INVALID", "trafficGeneration key does not match the runtime");
  }
  if (keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY
    !== `sha256:${keys.EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256}`) {
    fail("GITOPS_RUNTIME_INVALID", "activation request identity does not match the release tuple");
  }
  if (!KEY_ID.test(keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID)) {
    fail("GITOPS_RUNTIME_INVALID", "current key id is invalid");
  }
  const publicKey = keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM;
  if (publicKey.length > 16 * 1024 || publicKey !== publicKey.trim()
    || !publicKey.startsWith("-----BEGIN PUBLIC KEY-----") || !publicKey.endsWith("-----END PUBLIC KEY-----")) {
    fail("GITOPS_RUNTIME_INVALID", "current public key PEM is invalid");
  }
  if (!HTTPS_URL.test(keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL)) {
    fail("GITOPS_RUNTIME_INVALID", "trusted raw descriptor base URL is invalid");
  }
  const descriptor = decodeDescriptor(keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64);
  if (descriptor.descriptorSha256 !== runtime.descriptorSha256) {
    fail("GITOPS_RUNTIME_INVALID", "runtime descriptorSha256 does not match the descriptor");
  }
  const manifest = descriptor.manifest;
  const receipt = descriptor.publicationReceipt;
  if (!manifest || typeof manifest !== "object" || !receipt || typeof receipt !== "object"
    || manifest.releaseSequence !== runtime.releaseSequence
    || manifest.freshUntil !== runtime.freshUntil
    || manifest.keyId !== keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor manifest does not match the runtime metadata");
  }
  if (parseInstant(manifest.activeFrom, "manifest.activeFrom") > nowMs) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor manifest is not active yet");
  }
  const signedManifestRawSha256 = receipt.candidate?.signedManifestRawSha256;
  const locatorBaseUrl = receipt.locator?.publicBaseUrl;
  if (!SHA256_HEX.test(signedManifestRawSha256 ?? "")) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor signedManifestRawSha256 is invalid");
  }
  if (locatorBaseUrl !== keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor locator base URL does not match the runtime");
  }
  const tuple = {
    backendConfigSha256: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256,
    backendImageDigest: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST,
    deploymentRevision: keys.EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION,
    descriptorSha256: runtime.descriptorSha256,
    journeyContractSha256: keys.EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256,
    routeBundleManifestSha256: signedManifestRawSha256,
  };
  if (sha256(canonicalJson(tuple)) !== runtime.releaseTupleSha256
    || keys.EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256 !== runtime.releaseTupleSha256) {
    fail("GITOPS_RUNTIME_INVALID", "release tuple does not match the runtime fields");
  }
  return {
    descriptor,
    keys,
    releaseSequence: runtime.releaseSequence,
    descriptorSha256: runtime.descriptorSha256,
    backendImageDigest: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST,
    runtimeHash: sha256(canonicalJson(keys)),
  };
}

export function renderRuntimeConfigMap(keys) {
  const lines = [
    "apiVersion: v1",
    "kind: ConfigMap",
    "metadata:",
    "  name: journey-runtime",
    "  namespace: easysubway",
    "  labels:",
    "    app.kubernetes.io/part-of: easysubway",
    "    app.kubernetes.io/component: journey-runtime",
    "data:",
  ];
  for (const name of [...RUNTIME_KEYS].sort(codeUnitOrder)) {
    lines.push(`  ${name}: ${JSON.stringify(keys[name])}`);
  }
  return `${lines.join("\n")}\n`;
}

export function updateKustomization(text, { backendImageDigest, runtimeHash }) {
  if (!IMAGE_DIGEST.test(backendImageDigest ?? "")) fail("GITOPS_RUNTIME_INVALID", "backendImageDigest is invalid");
  if (!SHA256_HEX.test(runtimeHash ?? "")) fail("GITOPS_RUNTIME_INVALID", "runtimeHash is invalid");
  const digestMatches = text.match(new RegExp(BACKEND_IMAGE_DIGEST_LINE.source, "gu")) ?? [];
  if (digestMatches.length !== 1) fail("GITOPS_KUSTOMIZATION_SHAPE_INVALID", "expected exactly one backend image digest pin");
  const hashMatches = text.match(new RegExp(RUNTIME_HASH_ANNOTATION.source, "gu")) ?? [];
  if (hashMatches.length !== 1) fail("GITOPS_KUSTOMIZATION_SHAPE_INVALID", "expected exactly one journey runtime hash annotation");
  const envFromMatches = text.match(new RegExp(RUNTIME_ENV_FROM_PATCH.source, "gu")) ?? [];
  if (envFromMatches.length !== 1) {
    fail("GITOPS_KUSTOMIZATION_SHAPE_INVALID", "expected exactly one journey-runtime envFrom configMapRef patch");
  }
  return text
    .replace(BACKEND_IMAGE_DIGEST_LINE, `$1${backendImageDigest}`)
    .replace(RUNTIME_HASH_ANNOTATION, `$1"${runtimeHash}"`);
}

/** 검증된 런타임 값으로 GitOps ConfigMap과 kustomization(이미지 digest·롤아웃 해시·envFrom 패치)을 갱신한다. */
export async function writeGitopsRuntime({ repoRoot, runtime, now = new Date() } = {}) {
  const root = path.resolve(repoRoot ?? ".");
  const validated = validateRuntimePublic({ runtime, now });
  const outputs = [
    [GITOPS_CONFIGMAP_PATH, renderRuntimeConfigMap(validated.keys)],
    [GITOPS_KUSTOMIZATION_PATH, updateKustomization(
      await readFile(path.join(root, GITOPS_KUSTOMIZATION_PATH), "utf8"),
      { backendImageDigest: validated.backendImageDigest, runtimeHash: validated.runtimeHash },
    )],
  ];
  const changed = [];
  for (const [relative, content] of outputs) {
    const file = path.join(root, relative);
    const current = await readFile(file, "utf8");
    if (current !== content) {
      await writeFile(file, content, "utf8");
      changed.push(relative);
    }
  }
  return {
    releaseSequence: validated.releaseSequence,
    descriptorSha256: validated.descriptorSha256,
    backendImageDigest: validated.backendImageDigest,
    runtimeHash: validated.runtimeHash,
    changedPaths: changed,
  };
}

/**
 * 워크플로 입력(backend_image, deployment_revision, descriptor_url/file)과 저장소 정본 파일로
 * 공개 Journey V3 런타임 스냅샷을 직접 산출하고 GitOps 매니페스트(ConfigMap + kustomization)에 반영한다.
 */
export async function applyGitopsDeploy({
  repoRoot,
  action = "deploy",
  backendImage = "",
  deploymentRevision,
  descriptorUrl = "",
  descriptorFile = "",
  signingKeyId = "",
  signingPublicKeyPem = "",
  now = new Date(),
  fetchImpl = fetch,
  gitExec = execFileSync,
} = {}) {
  const root = path.resolve(repoRoot ?? ".");
  if (action !== "deploy" && action !== "rollback") {
    fail("GITOPS_RUNTIME_ARGS", `action must be deploy or rollback: ${String(action)}`);
  }
  if (!GIT_SHA.test(deploymentRevision ?? "")) {
    fail("GITOPS_RUNTIME_ARGS", "deploymentRevision must be a 40-hex commit SHA");
  }
  if (descriptorUrl && descriptorFile) {
    fail("GITOPS_RUNTIME_ARGS", "specify either --descriptor-url or --descriptor-file, not both");
  }
  if (action === "rollback" && (descriptorUrl || descriptorFile)) {
    fail("GITOPS_RUNTIME_ARGS", "route_bundle_descriptor_url cannot be combined with action=rollback");
  }
  if ((signingKeyId && !signingPublicKeyPem) || (!signingKeyId && signingPublicKeyPem)) {
    fail("GITOPS_RUNTIME_ARGS", "signingKeyId and signingPublicKeyPem must be provided together");
  }

  const currentConfigMapText = await readFile(path.join(root, GITOPS_CONFIGMAP_PATH), "utf8");
  const currentKeys = parseRuntimeConfigMap(currentConfigMapText);
  const currentKustomizationText = await readFile(path.join(root, GITOPS_KUSTOMIZATION_PATH), "utf8");
  const currentPinnedDigest = extractPinnedBackendDigest(currentKustomizationText);

  let backendImageDigest;
  let rollbackSourceCommit = null;
  if (backendImage) {
    const match = FULL_BACKEND_IMAGE.exec(backendImage);
    if (!match) {
      fail("GITOPS_RUNTIME_INVALID", "backend_image must be an immutable ghcr.io/aquilaxk/easysubway-backend@sha256 digest");
    }
    backendImageDigest = match[1];
  } else if (action === "rollback") {
    const resolved = resolvePreviousBackendDigest({ repoRoot: root, currentDigest: currentPinnedDigest, gitExec });
    backendImageDigest = resolved.digest;
    rollbackSourceCommit = resolved.sourceCommit;
  } else {
    fail("GITOPS_RUNTIME_ARGS", "backend_image is required for action=deploy");
  }

  const currentKeyId = signingKeyId
    ? signingKeyId.trim()
    : currentKeys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID;
  const currentPublicKeyPem = signingPublicKeyPem
    ? normalizePublicKeyPem(signingPublicKeyPem)
    : normalizePublicKeyPem(currentKeys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM);
  if (!KEY_ID.test(currentKeyId)) {
    fail("GITOPS_RUNTIME_INVALID", "current key id is invalid");
  }

  let descriptor;
  if (descriptorFile) {
    const bytes = await readRegularBoundedBytes(descriptorFile, "descriptor file", MAX_DESCRIPTOR_BYTES);
    descriptor = parseDescriptorJsonBytes(bytes);
  } else if (descriptorUrl) {
    descriptor = await fetchDescriptorFromUrl(descriptorUrl, fetchImpl);
  } else {
    descriptor = decodeDescriptor(currentKeys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64);
  }

  const trustedBaseUrl = descriptor.publicationReceipt?.locator?.publicBaseUrl ?? "";
  if (!TRUSTED_DESCRIPTOR_BASE_URL.test(trustedBaseUrl)) {
    fail("GITOPS_RUNTIME_INVALID", `descriptor locator.publicBaseUrl is not trusted: ${trustedBaseUrl}`);
  }
  const signedManifestRawSha256 = descriptor.publicationReceipt?.candidate?.signedManifestRawSha256 ?? "";
  if (!SHA256_HEX.test(signedManifestRawSha256)) {
    fail("GITOPS_RUNTIME_INVALID", "descriptor signedManifestRawSha256 is invalid");
  }

  const [backendConfigSha256, journeyContractSha256] = await Promise.all([
    computeGitopsBackendConfigSha256(root),
    computeJourneyContractSha256(root),
  ]);

  const canonicalDescriptorBase64 = Buffer.from(canonicalJson(descriptor), "utf8").toString("base64");
  const tuple = {
    backendConfigSha256,
    backendImageDigest,
    deploymentRevision,
    descriptorSha256: descriptor.descriptorSha256,
    journeyContractSha256,
    routeBundleManifestSha256: signedManifestRawSha256,
  };
  const releaseTupleSha256 = sha256(canonicalJson(tuple));
  const activationRequestIdentity = `sha256:${releaseTupleSha256}`;

  const currentTrafficGenRaw = currentKeys.EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION;
  if (!POSITIVE_DECIMAL.test(currentTrafficGenRaw)) {
    fail("GITOPS_CONFIGMAP_INVALID", "existing trafficGeneration is invalid");
  }
  const currentTrafficGeneration = Number(currentTrafficGenRaw);

  const nextKeysWithoutGen = {
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256: backendConfigSha256,
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST: backendImageDigest,
    EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION: deploymentRevision,
    EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256: journeyContractSha256,
    EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256: releaseTupleSha256,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY: activationRequestIdentity,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID: currentKeyId,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM: currentPublicKeyPem,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64: canonicalDescriptorBase64,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL: trustedBaseUrl,
  };

  const keysUnchanged = Object.entries(nextKeysWithoutGen).every(([key, value]) => currentKeys[key] === value);
  const kustomizationAlreadyAligned = currentPinnedDigest === backendImageDigest
    && currentKustomizationText.includes(`easysubway.io/journey-runtime-sha256: "${sha256(canonicalJson(currentKeys))}"`);
  const trafficGeneration = keysUnchanged && kustomizationAlreadyAligned
    ? currentTrafficGeneration
    : currentTrafficGeneration + 1;

  const keys = {
    ...nextKeysWithoutGen,
    EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION: String(trafficGeneration),
  };

  const runtime = {
    schemaVersion: 1,
    artifactKind: RUNTIME_ARTIFACT_KIND,
    releaseSequence: descriptor.manifest?.releaseSequence,
    descriptorSha256: descriptor.descriptorSha256,
    freshUntil: descriptor.manifest?.freshUntil,
    releaseTupleSha256,
    trafficGeneration,
    keys,
  };

  const written = await writeGitopsRuntime({ repoRoot: root, runtime, now });
  return {
    action,
    ...written,
    previousBackendImageDigest: currentPinnedDigest,
    rollbackSourceCommit,
    deploymentRevision,
    trafficGeneration,
  };
}

const VALUE_FLAGS = new Set([
  "--runtime-file",
  "--repo-root",
  "--now",
  "--action",
  "--backend-image",
  "--deployment-revision",
  "--descriptor-url",
  "--descriptor-file",
  "--signing-key-id",
  "--signing-public-key-pem",
]);

function parseArgs(argv) {
  const values = new Map();
  let resolvePreviousDigest = false;
  for (let index = 0; index < argv.length;) {
    const flag = argv[index];
    if (flag === "--resolve-previous-digest") {
      if (resolvePreviousDigest) fail("GITOPS_RUNTIME_ARGS", "duplicate --resolve-previous-digest");
      resolvePreviousDigest = true;
      index += 1;
      continue;
    }
    const value = argv[index + 1];
    if (!VALUE_FLAGS.has(flag) || typeof value !== "string" || values.has(flag)) {
      fail("GITOPS_RUNTIME_ARGS", "invalid arguments for refresh-gitops-journey-runtime.mjs");
    }
    if (value === "" && !["--backend-image", "--descriptor-url", "--descriptor-file", "--signing-key-id", "--signing-public-key-pem"].includes(flag)) {
      fail("GITOPS_RUNTIME_ARGS", `${flag} must not be empty`);
    }
    values.set(flag, value);
    index += 2;
  }
  if (!values.has("--repo-root")) {
    fail("GITOPS_RUNTIME_ARGS", "--repo-root is required");
  }
  if (resolvePreviousDigest) {
    if (values.size !== 1) {
      fail("GITOPS_RUNTIME_ARGS", "--resolve-previous-digest only accepts --repo-root");
    }
    return { mode: "resolve-previous-digest", values };
  }
  if (values.has("--runtime-file")) {
    for (const key of values.keys()) {
      if (!["--runtime-file", "--repo-root", "--now"].includes(key)) {
        fail("GITOPS_RUNTIME_ARGS", "--runtime-file cannot be combined with direct deploy flags");
      }
    }
    return { mode: "runtime-file", values };
  }
  if (!values.has("--action") || !values.has("--deployment-revision")) {
    fail("GITOPS_RUNTIME_ARGS", "direct mode requires --action, --deployment-revision, and --repo-root");
  }
  return { mode: "direct", values };
}

async function main() {
  const { mode, values } = parseArgs(process.argv.slice(2));
  const repoRoot = values.get("--repo-root");
  if (mode === "resolve-previous-digest") {
    const kustomizationText = await readFile(path.join(path.resolve(repoRoot), GITOPS_KUSTOMIZATION_PATH), "utf8");
    const currentDigest = extractPinnedBackendDigest(kustomizationText);
    const previous = resolvePreviousBackendDigest({ repoRoot, currentDigest });
    process.stdout.write(`${JSON.stringify({ artifactKind: "gitops-previous-backend-digest", currentDigest, ...previous })}\n`);
    return;
  }
  const now = values.has("--now") ? new Date(values.get("--now")) : new Date();
  if (mode === "runtime-file") {
    const runtime = JSON.parse(await readFile(values.get("--runtime-file"), "utf8"));
    const summary = await writeGitopsRuntime({ repoRoot, runtime, now });
    process.stdout.write(`${JSON.stringify({ artifactKind: "gitops-journey-runtime-refresh", ...summary })}\n`);
    return;
  }
  const summary = await applyGitopsDeploy({
    repoRoot,
    action: values.get("--action"),
    backendImage: values.get("--backend-image") ?? "",
    deploymentRevision: values.get("--deployment-revision"),
    descriptorUrl: values.get("--descriptor-url") ?? "",
    descriptorFile: values.get("--descriptor-file") ?? "",
    signingKeyId: values.get("--signing-key-id") || process.env.SIGNING_KEY_ID || "",
    signingPublicKeyPem: values.get("--signing-public-key-pem") || process.env.SIGNING_PUBLIC_KEY_PEM || "",
    now,
  });
  process.stdout.write(`${JSON.stringify({ artifactKind: "gitops-journey-runtime-refresh", ...summary })}\n`);
}

if (isMainModule(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
