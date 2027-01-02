import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BACKEND_IMAGE_REPOSITORY,
  GITOPS_BACKEND_ENV_SOPS_PATH,
  GITOPS_CONFIGMAP_PATH,
  GITOPS_KUSTOMIZATION_PATH,
  JOURNEY_CONTRACT_FILES,
  RUNTIME_ARTIFACT_KIND,
  RUNTIME_KEYS,
  applyGitopsDeploy,
  canonicalJson,
  computeGitopsBackendConfigSha256,
  computeJourneyContractSha256,
  extractPinnedBackendDigest,
  parseRuntimeConfigMap,
  renderRuntimeConfigMap,
  resolvePreviousBackendDigest,
  updateKustomization,
  validateRuntimePublic,
  writeGitopsRuntime,
} from "./refresh-gitops-journey-runtime.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const NOW = new Date("2027-01-01T12:00:00Z");
const FRESH_UNTIL = "2027-01-03T15:39:42.033+09:00";

function makeDescriptor(overrides = {}) {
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
  return { ...descriptorPayload, descriptorSha256: sha256(canonicalJson(descriptorPayload)) };
}

function makeRuntime(overrides = {}) {
  const descriptor = makeDescriptor(overrides);
  const { manifest, publicationReceipt: receipt } = descriptor;
  const keys = {
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256: "b".repeat(64),
    EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST: `sha256:${"c".repeat(64)}`,
    EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION: "d".repeat(40),
    EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256: "e".repeat(64),
    EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION: "51",
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_KEY_ID: manifest.keyId,
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_CURRENT_PUBLIC_KEY_PEM: "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----",
    EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64: Buffer.from(canonicalJson(descriptor), "utf8").toString("base64"),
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

test("ConfigMap 렌더링과 파싱은 공개 키 11개를 정렬·따옴표 이스케이프해 왕복 일치한다", () => {
  const { keys } = makeRuntime();
  const rendered = renderRuntimeConfigMap(keys);
  assert.match(rendered, /^kind: ConfigMap$/mu);
  assert.match(rendered, /^  name: journey-runtime$/mu);
  assert.equal((rendered.match(/^  [A-Z0-9_]+: /gmu) ?? []).length, RUNTIME_KEYS.length);
  assert.match(rendered, /-----BEGIN PUBLIC KEY-----\\nAAAA\\n-----END PUBLIC KEY-----/u);
  assert.equal(rendered, renderRuntimeConfigMap(keys));
  assert.deepEqual(parseRuntimeConfigMap(rendered), keys);
  assert.throws(() => parseRuntimeConfigMap("apiVersion: v1\nkind: ConfigMap\n"), /GITOPS_CONFIGMAP_INVALID/u);
});

test("kustomization은 backend 이미지 digest·롤아웃 해시 주석만 바꾸고 journey-runtime envFrom configMapRef를 유지한다", () => {
  const { keys } = makeRuntime();
  const runtimeHash = sha256(canonicalJson(keys));
  const template = `images:\n  - name: __BACKEND_IMAGE__\n    newName: ghcr.io/aquilaxk/easysubway-backend\n    digest: sha256:74a27c7be5583a68670836cb2990aa9a0499fd73fed4024927264b24719373e6\npatches:\n  - patch: |-\n      - op: add\n        path: /spec/template/metadata/annotations\n        value:\n          easysubway.io/journey-runtime-sha256: "${"0".repeat(64)}"\n      - op: add\n        path: /spec/template/spec/containers/0/envFrom/-\n        value:\n          configMapRef:\n            name: journey-runtime\n`;
  assert.equal(
    extractPinnedBackendDigest(template),
    "sha256:74a27c7be5583a68670836cb2990aa9a0499fd73fed4024927264b24719373e6",
  );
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

async function copyGitopsWorkspace(dir) {
  const files = [
    GITOPS_CONFIGMAP_PATH,
    GITOPS_KUSTOMIZATION_PATH,
    GITOPS_BACKEND_ENV_SOPS_PATH,
    ...JOURNEY_CONTRACT_FILES.map((file) => `contracts/api/${file}`),
  ];
  for (const relative of files) {
    await mkdir(path.dirname(path.join(dir, relative)), { recursive: true });
    await cp(path.join(repoRoot, relative), path.join(dir, relative));
  }
}

test("writeGitopsRuntime은 ConfigMap과 kustomization을 갱신하고 같은 입력의 재실행은 변경 없음으로 끝난다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-runtime-"));
  try {
    await copyGitopsWorkspace(dir);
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

test("직접 GitOps 배포 모드는 워크플로 입력과 디스크립터 URL로 11개 키를 결정적으로 산출·검증하고 재실행 시 멱등이다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-direct-deploy-"));
  try {
    await copyGitopsWorkspace(dir);
    const initial = makeRuntime();
    await writeGitopsRuntime({ repoRoot: dir, runtime: initial.runtime, now: NOW });

    const freshDescriptor = makeDescriptor({
      manifest: {
        releaseSequence: 259,
        activeFrom: "2027-01-01T06:00:00.000Z",
        freshUntil: "2027-01-04T00:00:00.000Z",
      },
      receipt: {
        candidate: { signedManifestRawSha256: "7".repeat(64) },
        locator: { publicBaseUrl: "https://datapack.aquilaxk.site" },
      },
    });
    const descriptorUrl = `https://datapack.aquilaxk.site/server-route-bundle-publication-descriptors/v2/${freshDescriptor.descriptorSha256}.json`;
    const nextDigest = `sha256:${"4".repeat(64)}`;
    const nextImage = `${BACKEND_IMAGE_REPOSITORY}@${nextDigest}`;
    const deployRev = "f".repeat(40);
    const fakeFetch = async (url) => {
      assert.equal(url, descriptorUrl);
      return new Response(canonicalJson(freshDescriptor), { status: 200, headers: { "content-type": "application/json" } });
    };

    const deployed = await applyGitopsDeploy({
      repoRoot: dir,
      action: "deploy",
      backendImage: nextImage,
      deploymentRevision: deployRev,
      descriptorUrl,
      now: NOW,
      fetchImpl: fakeFetch,
    });
    assert.equal(deployed.action, "deploy");
    assert.equal(deployed.releaseSequence, 259);
    assert.equal(deployed.backendImageDigest, nextDigest);
    assert.equal(deployed.trafficGeneration, 52);
    assert.deepEqual(
      [...deployed.changedPaths].sort(),
      [GITOPS_CONFIGMAP_PATH, GITOPS_KUSTOMIZATION_PATH].sort(),
    );

    const parsedKeys = parseRuntimeConfigMap(await readFile(path.join(dir, GITOPS_CONFIGMAP_PATH), "utf8"));
    assert.equal(parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST, nextDigest);
    assert.equal(parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_DEPLOYMENT_REVISION, deployRev);
    assert.equal(parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_TRAFFIC_GENERATION, "52");
    assert.equal(parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_JOURNEY_CONTRACT_SHA256, await computeJourneyContractSha256(dir));
    assert.equal(parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_CONFIG_SHA256, await computeGitopsBackendConfigSha256(dir));
    assert.equal(
      parsedKeys.EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ACTIVATION_REQUEST_IDENTITY,
      `sha256:${parsedKeys.EASYSUBWAY_JOURNEY_V3_READINESS_RELEASE_TUPLE_SHA256}`,
    );

    // 같은 입력 재실행은 trafficGeneration을 올리지 않고 변경 없음으로 끝난다.
    const repeat = await applyGitopsDeploy({
      repoRoot: dir,
      action: "deploy",
      backendImage: nextImage,
      deploymentRevision: deployRev,
      descriptorUrl,
      now: NOW,
      fetchImpl: fakeFetch,
    });
    assert.equal(repeat.trafficGeneration, 52);
    assert.deepEqual(repeat.changedPaths, []);

    // 디스크립터 URL 없이 백엔드 이미지만 갱신하면 기존 유효 디스크립터를 재사용하고 trafficGeneration을 증가시킨다.
    const nextDigest2 = `sha256:${"5".repeat(64)}`;
    const backendOnly = await applyGitopsDeploy({
      repoRoot: dir,
      action: "deploy",
      backendImage: `${BACKEND_IMAGE_REPOSITORY}@${nextDigest2}`,
      deploymentRevision: "e".repeat(40),
      now: NOW,
    });
    assert.equal(backendOnly.releaseSequence, 259);
    assert.equal(backendOnly.backendImageDigest, nextDigest2);
    assert.equal(backendOnly.trafficGeneration, 53);

    // 만료 시각이 지난 뒤 디스크립터 없이 재배포하면 fail-closed로 거부한다.
    await assert.rejects(
      () => applyGitopsDeploy({
        repoRoot: dir,
        action: "deploy",
        backendImage: `${BACKEND_IMAGE_REPOSITORY}@sha256:${"6".repeat(64)}`,
        deploymentRevision: "e".repeat(40),
        now: new Date("2027-01-05T00:00:00Z"),
      }),
      /GITOPS_RUNTIME_STALE/u,
    );

    // 비신뢰 디스크립터 URL·URL 해시 불일치·과대 응답·rollback+descriptor 조합은 모두 fail-closed 거부.
    await assert.rejects(
      () => applyGitopsDeploy({
        repoRoot: dir,
        action: "deploy",
        backendImage: nextImage,
        deploymentRevision: deployRev,
        descriptorUrl: `https://evil.example/server-route-bundle-publication-descriptors/v2/${freshDescriptor.descriptorSha256}.json`,
        now: NOW,
      }),
      /GITOPS_RUNTIME_INVALID/u,
    );
    await assert.rejects(
      () => applyGitopsDeploy({
        repoRoot: dir,
        action: "deploy",
        backendImage: nextImage,
        deploymentRevision: deployRev,
        descriptorUrl: `https://datapack.aquilaxk.site/server-route-bundle-publication-descriptors/v2/${"0".repeat(64)}.json`,
        now: NOW,
        fetchImpl: async () => new Response(canonicalJson(freshDescriptor), { status: 200 }),
      }),
      /does not match the descriptor URL hash/u,
    );
    await assert.rejects(
      () => applyGitopsDeploy({
        repoRoot: dir,
        action: "deploy",
        backendImage: nextImage,
        deploymentRevision: deployRev,
        descriptorUrl,
        now: NOW,
        fetchImpl: async () => new Response("x".repeat(1024 * 1024 + 64), { status: 200 }),
      }),
      /exceeds size limit/u,
    );
    await assert.rejects(
      () => applyGitopsDeploy({
        repoRoot: dir,
        action: "rollback",
        backendImage: nextImage,
        deploymentRevision: deployRev,
        descriptorUrl,
        now: NOW,
      }),
      /cannot be combined with action=rollback/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("GitOps rollback은 git 이력에서 직전 불변 다이제스트를 찾아 재고정하고 이전 이력이 없으면 fail-closed로 거부한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-rollback-history-"));
  try {
    await copyGitopsWorkspace(dir);
    const git = (...args) => {
      const res = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      assert.equal(res.status, 0, `git ${args.join(" ")}: ${res.stderr}`);
      return res.stdout.trim();
    };
    git("init", "-q", "-b", "main");
    git("config", "user.name", "tester");
    git("config", "user.email", "tester@example.invalid");

    const digestV1 = `sha256:${"1".repeat(64)}`;
    const digestV2 = `sha256:${"2".repeat(64)}`;
    const v1 = makeRuntime({ keys: { EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST: digestV1 } });
    await writeGitopsRuntime({ repoRoot: dir, runtime: v1.runtime, now: NOW });
    git("add", ".");
    git("commit", "-q", "-m", "v1");
    const v1Commit = git("rev-parse", "HEAD");

    // 직전 다이제스트가 하나뿐이면 rollback 대상 부재로 fail-closed.
    assert.throws(
      () => resolvePreviousBackendDigest({ repoRoot: dir, currentDigest: digestV1 }),
      /GITOPS_ROLLBACK_TARGET_MISSING/u,
    );

    const v2 = makeRuntime({ keys: { EASYSUBWAY_JOURNEY_V3_READINESS_BACKEND_IMAGE_DIGEST: digestV2 } });
    await writeGitopsRuntime({ repoRoot: dir, runtime: v2.runtime, now: NOW });
    git("add", GITOPS_CONFIGMAP_PATH, GITOPS_KUSTOMIZATION_PATH);
    git("commit", "-q", "-m", "v2");

    // CLI --resolve-previous-digest가 정확히 v1 다이제스트를 반환한다.
    const resolveCli = spawnSync(process.execPath, [
      "tools/ci/refresh-gitops-journey-runtime.mjs",
      "--resolve-previous-digest",
      "--repo-root", dir,
    ], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(resolveCli.status, 0, resolveCli.stderr);
    const resolved = JSON.parse(resolveCli.stdout);
    assert.equal(resolved.currentDigest, digestV2);
    assert.equal(resolved.digest, digestV1);
    assert.equal(resolved.backendImage, `${BACKEND_IMAGE_REPOSITORY}@${digestV1}`);
    assert.equal(resolved.sourceCommit, v1Commit);

    // action=rollback(backendImage 생략)이 자동으로 v1 다이제스트를 고정하고 trafficGeneration을 증가시킨다.
    const rolledBack = await applyGitopsDeploy({
      repoRoot: dir,
      action: "rollback",
      deploymentRevision: "9".repeat(40),
      now: NOW,
    });
    assert.equal(rolledBack.action, "rollback");
    assert.equal(rolledBack.backendImageDigest, digestV1);
    assert.equal(rolledBack.previousBackendImageDigest, digestV2);
    assert.equal(rolledBack.rollbackSourceCommit, v1Commit);
    assert.equal(rolledBack.trafficGeneration, 52);
    assert.equal(
      extractPinnedBackendDigest(await readFile(path.join(dir, GITOPS_KUSTOMIZATION_PATH), "utf8")),
      digestV1,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI는 검증된 artifact 파일·직접 배포 모드 모두 지원하고 잘못된 입력이면 non-zero로 끝난다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "gitops-runtime-cli-"));
  try {
    await copyGitopsWorkspace(dir);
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

    const directOk = spawnSync(process.execPath, [
      "tools/ci/refresh-gitops-journey-runtime.mjs",
      "--action", "deploy",
      "--backend-image", `${BACKEND_IMAGE_REPOSITORY}@sha256:${"8".repeat(64)}`,
      "--deployment-revision", "a".repeat(40),
      "--repo-root", dir,
      "--now", NOW.toISOString(),
    ], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(directOk.status, 0, directOk.stderr);
    const directSummary = JSON.parse(directOk.stdout);
    assert.equal(directSummary.action, "deploy");
    assert.equal(directSummary.backendImageDigest, `sha256:${"8".repeat(64)}`);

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
