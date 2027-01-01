#!/usr/bin/env node
// 발행 체인이 홈서버에 배포한 Journey V3 런타임(라우트 번들 디스크립터·릴리스 튜플·이미지 다이제스트)을
// GitOps 매니페스트에 자동 반영한다. Flux가 관리하는 backend-env Secret의 baked startup descriptor는 정적이라
// 발행마다 수동으로 sops를 갱신해야 했고, 갱신을 잊으면 파드 재시작 뒤 만료된 번들로 degraded가 됐다.
// 지금은 공개 값(디스크립터·해시·이미지 다이제스트·배포 리비전)만 평문 ConfigMap(journey-runtime)으로 두고
// Deployment가 envFrom configMapRef로 뒤에서 덮어쓴다. Secret에는 자격증명만 남는다.
//
// 입력은 Home Server Deploy run이 올리는 homeserver-journey-runtime-public artifact다. 토큰은 담지 않는다.
// 검증은 fail-closed다: 디스크립터 sha256·릴리스 튜플·활성화 요청 식별자·신선도 창이 하나라도 어긋나면 쓰지 않고 실패한다.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { isMainModule } from "../lib/is-main-module.mjs";

export const RUNTIME_ARTIFACT_KIND = "homeserver-journey-runtime-public";
export const GITOPS_CONFIGMAP_PATH = "infra/gitops/base/journey-runtime-configmap.yaml";
export const GITOPS_KUSTOMIZATION_PATH = "infra/gitops/base/kustomization.yaml";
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
const GIT_SHA = /^[a-f0-9]{40}$/u;
const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const POSITIVE_DECIMAL = /^[1-9][0-9]{0,8}$/u;
const HTTPS_URL = /^https:\/\/[^\s]+$/u;
const MAX_DESCRIPTOR_BYTES = 1024 * 1024;
const RUNTIME_HASH_ANNOTATION = /(\n          easysubway\.io\/journey-runtime-sha256: )"[a-f0-9]{64}"/u;
const BACKEND_IMAGE_DIGEST_LINE = /(  - name: __BACKEND_IMAGE__\n    newName: ghcr\.io\/aquilaxk\/easysubway-backend\n    digest: )sha256:[a-f0-9]{64}/u;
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

function parseInstant(value, label) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)) {
    fail("GITOPS_RUNTIME_INVALID", `${label} must be an ISO-8601 instant`);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) fail("GITOPS_RUNTIME_INVALID", `${label} is invalid`);
  return parsed;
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

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!["--runtime-file", "--repo-root", "--now"].includes(flag) || typeof value !== "string" || value === ""
      || values.has(flag)) {
      fail("GITOPS_RUNTIME_ARGS", "usage: refresh-gitops-journey-runtime.mjs --runtime-file <path> --repo-root <path> [--now <iso>]");
    }
    values.set(flag, value);
  }
  if (!values.has("--runtime-file") || !values.has("--repo-root")) {
    fail("GITOPS_RUNTIME_ARGS", "usage: refresh-gitops-journey-runtime.mjs --runtime-file <path> --repo-root <path> [--now <iso>]");
  }
  return values;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runtime = JSON.parse(await readFile(args.get("--runtime-file"), "utf8"));
  const now = args.has("--now") ? new Date(args.get("--now")) : new Date();
  const summary = await writeGitopsRuntime({ repoRoot: args.get("--repo-root"), runtime, now });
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
