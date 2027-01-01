import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  GITOPS_CONFIGMAP_PATH,
  GITOPS_KUSTOMIZATION_PATH,
  RUNTIME_ARTIFACT_KIND,
  RUNTIME_KEYS,
  canonicalJson,
  renderRuntimeConfigMap,
  updateKustomization,
  validateRuntimePublic,
  writeGitopsRuntime,
} from "./refresh-gitops-journey-runtime.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const NOW = new Date("2027-01-01T12:00:00Z");
const FRESH_UNTIL = "2027-01-03T15:39:42.033+09:00";

function makeRuntime(overrides = {}) {
  const manifest = {
    releaseSequence: 257,
    bundleId: "nationwide-route-bundle-1",
    activeFrom: "2027-01-01T00:00:00.000Z",
    freshUntil: FRESH_UNTIL,
    keyId: "production-v1",
    ...overrides.manifest,
  };
  const receipt = {
    candidate: { signedManifestRawSha256: "a".repeat(64) },
    locator: { publicBaseUrl: "https://datapack.aquilaxk.site" },
    ...overrides.receipt,
  };
  const descriptorPayload = {
    schemaVersion: 2,
    artifactKind: "server-route-bundle-publication-descriptor",
    manifest,
    publicationReceipt: receipt,
  };
  const descriptor = { ...descriptorPayload, descriptorSha256: sha256(canonicalJson(descriptorPayload)) };
  const keys = {
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256: "b".repeat(64),
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST: `sha256:${"c".repeat(64)}`,
    EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION: "d".repeat(40),
    EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256: "e".repeat(64),
    EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION: "51",
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID: manifest.keyId,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM: "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----",
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64: Buffer.from(JSON.stringify(descriptor), "utf8").toString("base64"),
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL: receipt.locator.publicBaseUrl,
    ...overrides.keys,
  };
  const tuple = {
    backendConfigSha256: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256,
    backendImageDigest: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST,
    deploymentRevision: keys.EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION,
    descriptorSha256: descriptor.descriptorSha256,
    journeyContractSha256: keys.EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256,
    routeBundleManifestSha256: receipt.candidate.signedManifestRawSha256,
  };
  const releaseTupleSha256 = sha256(canonicalJson(tuple));
  keys.EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256 = releaseTupleSha256;
  keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY = `sha256:${releaseTupleSha256}`;
  const runtime = {
    schemaVersion: 1,
    artifactKind: RUNTIME_ARTIFACT_KIND,
    releaseSequence: manifest.releaseSequence,
    descriptorSha256: descriptor.descriptorSha256,
    freshUntil: manifest.freshUntil,
    releaseTupleSha256,
    trafficGeneration: 51,
    keys,
    ...overrides.runtime,
  };
  return { runtime, descriptor, keys, tuple };
}

test("검증된 공개 런타임은 디스크립터·릴리스 튜플·활성화 식별자·신선도 창이 모두 맞아야 통과한다", () => {
  const { runtime } = makeRuntime();
  const validated = validateRuntimePublic({ runtime, now: NOW });
  assert.equal(validated.releaseSequence, 257);
  assert.equal(validated.descriptorSha256, runtime.descriptorSha256);
  assert.equal(validated.backendImageDigest, runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST);
  assert.equal(validated.runtimeHash, sha256(canonicalJson(validated.keys)));
});

test("런타임 검증은 어긋난 해시·튜플·식별자·키 집합·기한을 fail-closed로 거부한다", () => {
  const reject = (mutate, pattern) => {
    const { runtime } = makeRuntime();
    const changed = structuredClone(runtime);
    mutate(changed);
    assert.throws(() => validateRuntimePublic({ runtime: changed, now: NOW }), pattern);
  };
  reject((runtime) => { runtime.descriptorSha256 = "f".repeat(64); }, /descriptorSha256 does not match/u);
  reject((runtime) => { runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST = `sha256:${"9".repeat(64)}`; }, /release tuple/u);
  reject((runtime) => { runtime.keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY = `sha256:${"0".repeat(64)}`; }, /activation request identity/u);
  reject((runtime) => { delete runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256; }, /exactly the journey runtime public key set/u);
  reject((runtime) => { runtime.keys.EXTRA = "x"; }, /exactly the journey runtime public key set/u);
  reject((runtime) => { runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION = "52"; }, /trafficGeneration/u);
  reject((runtime) => { runtime.releaseSequence = 258; }, /descriptor manifest does not match/u);
  reject((runtime) => { runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION = "not-a-sha"; }, /deploymentRevision/u);
  reject((runtime) => { runtime.keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_TRUSTED_RAW_DESCRIPTOR_BASE_URL = "http://insecure.example"; }, /trusted raw descriptor base URL/u);
  reject((runtime) => { runtime.freshUntil = "2027-01-04T00:00:00.000Z"; }, /descriptor manifest does not match/u);
  assert.throws(
    () => validateRuntimePublic({ runtime: makeRuntime().runtime, now: new Date("2027-01-04T00:00:00Z") }),
    /GITOPS_RUNTIME_STALE/u,
  );
  const tampered = structuredClone(makeRuntime().runtime);
  const descriptor = JSON.parse(Buffer.from(tampered.keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64, "base64").toString("utf8"));
  descriptor.manifest.releaseSequence = 999;
  tampered.keys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64 = Buffer.from(JSON.stringify(descriptor)).toString("base64");
  assert.throws(() => validateRuntimePublic({ runtime: tampered, now: NOW }), /descriptorSha256 does not match the descriptor payload/u);
});

test("ConfigMap 렌더링은 공개 키 11개를 정렬·따옴표 이스케이프해 결정적으로 만든다", () => {
  const { keys } = makeRuntime();
  const rendered = renderRuntimeConfigMap(keys);
  assert.match(rendered, /^kind: ConfigMap$/mu);
  assert.match(rendered, /^  name: journey-runtime$/mu);
  assert.equal((rendered.match(/^  [A-Z0-9_]+: /gmu) ?? []).length, RUNTIME_KEYS.length);
  assert.match(rendered, /-----BEGIN PUBLIC KEY-----\\nAAAA\\n-----END PUBLIC KEY-----/u);
  assert.equal(rendered, renderRuntimeConfigMap(keys));
});

test("kustomization은 backend 이미지 digest·롤아웃 해시 주석만 바꾸고 journey-runtime envFrom configMapRef를 유지한다", () => {
  const { keys } = makeRuntime();
  const runtimeHash = sha256(canonicalJson(keys));
  const template = `images:\n  - name: __BACKEND_IMAGE__\n    newName: ghcr.io/aquilaxk/easysubway-backend\n    digest: sha256:74a27c7be5583a68670836cb2990aa9a0499fd73fed4024927264b24719373e6\npatches:\n  - patch: |-\n      - op: add\n        path: /spec/template/metadata/annotations\n        value:\n          easysubway.io/journey-runtime-sha256: "${"0".repeat(64)}"\n      - op: add\n        path: /spec/template/spec/containers/0/envFrom/-\n        value:\n          configMapRef:\n            name: journey-runtime\n`;
  const kustomization = updateKustomization(template, {
    backendImageDigest: keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST,
    runtimeHash,
  });
  assert.match(kustomization, /digest: sha256:c{64}/u);
  assert.match(kustomization, new RegExp(`easysubway\\.io/journey-runtime-sha256: "${runtimeHash}"`, "u"));
  assert.match(kustomization, /path: \/spec\/template\/spec\/containers\/0\/envFrom\/-\n\s+value:\n\s+configMapRef:\n\s+name: journey-runtime/u);
  assert.throws(
    () => updateKustomization("no digest pin here\n", { backendImageDigest: `sha256:${"c".repeat(64)}`, runtimeHash }),
    /GITOPS_KUSTOMIZATION_SHAPE_INVALID/u,
  );
  assert.throws(
    () => updateKustomization(template.replace("path: /spec/template/spec/containers/0/envFrom/-", "path: /spec/template/spec/containers/0/env/-"), {
      backendImageDigest: `sha256:${"c".repeat(64)}`,
      runtimeHash,
    }),
    /GITOPS_KUSTOMIZATION_SHAPE_INVALID/u,
  );
});

async function copyGitopsFiles(dir) {
  for (const relative of [GITOPS_CONFIGMAP_PATH, GITOPS_KUSTOMIZATION_PATH]) {
    await mkdir(path.dirname(path.join(dir, relative)), { recursive: true });
    await cp(path.join(repoRoot, relative), path.join(dir, relative));
  }
}

test("writeGitopsRuntime은 ConfigMap과 kustomization을 갱신하고 같은 입력의 재실행은 변경 없음으로 끝난다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-runtime-"));
  try {
    await copyGitopsFiles(dir);
    const { runtime } = makeRuntime();
    const first = await writeGitopsRuntime({ repoRoot: dir, runtime, now: NOW });
    assert.deepEqual(
      [...first.changedPaths].sort(),
      [GITOPS_CONFIGMAP_PATH, GITOPS_KUSTOMIZATION_PATH].sort(),
    );
    const configMap = await readFile(path.join(dir, GITOPS_CONFIGMAP_PATH), "utf8");
    assert.equal(configMap, renderRuntimeConfigMap(runtime.keys));
    const kustomization = await readFile(path.join(dir, GITOPS_KUSTOMIZATION_PATH), "utf8");
    assert.match(kustomization, new RegExp(`digest: ${runtime.keys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST}`, "u"));
    assert.match(kustomization, new RegExp(`journey-runtime-sha256: "${first.runtimeHash}"`, "u"));
    const second = await writeGitopsRuntime({ repoRoot: dir, runtime, now: NOW });
    assert.deepEqual(second.changedPaths, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI는 검증된 artifact 파일로 GitOps를 갱신하고 잘못된 입력이면 non-zero로 끝난다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-runtime-cli-"));
  try {
    await copyGitopsFiles(dir);
    const runtimeFile = path.join(dir, "journey-runtime-public.json");
    await writeFile(runtimeFile, JSON.stringify(makeRuntime().runtime), "utf8");
    const ok = spawnSync(process.execPath, [
      "tools/ci/refresh-gitops-journey-runtime.mjs",
      "--runtime-file", runtimeFile,
      "--repo-root", dir,
      "--now", NOW.toISOString(),
    ], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stderr);
    const summary = JSON.parse(ok.stdout);
    assert.equal(summary.artifactKind, "gitops-journey-runtime-refresh");
    assert.equal(summary.releaseSequence, 257);
    assert.equal(summary.changedPaths.length, 2);

    const expired = structuredClone(makeRuntime().runtime);
    expired.freshUntil = "2027-01-01T00:00:00.000Z";
    await writeFile(runtimeFile, JSON.stringify(expired), "utf8");
    const bad = spawnSync(process.execPath, [
      "tools/ci/refresh-gitops-journey-runtime.mjs",
      "--runtime-file", runtimeFile,
      "--repo-root", dir,
      "--now", NOW.toISOString(),
    ], { cwd: repoRoot, encoding: "utf8" });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /GITOPS_RUNTIME_STALE/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
