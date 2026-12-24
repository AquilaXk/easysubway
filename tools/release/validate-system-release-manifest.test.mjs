import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  calculateGovernanceRevision,
  calculateProductIdentity,
  governedExecutionPaths,
  selectSystemReleaseDecision,
  validateSystemReleaseManifest,
} from "./validate-system-release-manifest.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const readContract = (file) => JSON.parse(readFileSync(path.join(repoRoot, "contracts/release", file), "utf8"));
const validationContext = () => {
  const governanceInventory = readContract("system-release-governance-inventory.json");
  return {
    componentSchema: readContract("component-manifest.schema.json"),
    systemSchema: readContract("system-release-manifest.schema.json"),
    issueRefSchema: readContract("issue-ref.schema.json"),
    governanceInventory,
    governanceInventorySchema: readContract("system-release-governance-inventory.schema.json"),
    repoRoot,
    trustedExecutionPaths: Object.fromEntries(
      governedExecutionPaths.map((relativePath) => [relativePath, path.join(repoRoot, relativePath)]),
    ),
  };
};

const sha = (char) => char.repeat(64);

function buildManifest({
  repositories = {
    mobile: "AquilaXk/easysubway",
    backend: "AquilaXk/easysubway",
    data: "AquilaXk/easysubway",
    platform: "AquilaXk/easysubway",
  },
  journeyOwnerRepository = repositories.backend,
  includeJourneyV3 = true,
  decision = "GO",
  phase = "FINAL",
  governanceInventory,
}) {
  const gitSha = "a".repeat(40);
  const imageDigest = `sha256:${sha("1")}`;
  const dataManifestSha256 = sha("2");
  const bundledDataManifestSha256 = sha("a");
  const base = {
    schemaVersion: 4,
    productReleaseId: "android-v1.0.0+1",
    phase,
    decision,
    generatedAt: "2026-12-03T00:00:00.000Z",
    issueRefs: ["AquilaXk/easysubway#1"],
    hubObservedRevision: { repository: "AquilaXk/easysubway", gitSha },
    contracts: { version: "1.0.0", sha256: sha("3") },
    ...(includeJourneyV3 ? {
      journeyV3: {
        executionMode: "SERVER_ONLY",
        owner: {
          repository: journeyOwnerRepository,
          gitSha,
          apiContractVersion: "1.0.0",
        },
        evidenceSha256: sha("4"),
        fallbackSuccessCounters: {
          hubSource: 0,
          legacy: 0,
          local: 0,
          routeV1: 0,
          routeV2: 0,
          stale: 0,
          previous: 0,
          alternateProvider: 0,
          bestEffort: 0,
        },
      },
    } : {}),
    mobile: {
      schemaVersion: 1,
      component: "mobile",
      repository: repositories.mobile,
      gitSha,
      artifactIdentity: {
        versionName: "1.0.0",
        versionCode: 1,
        aabSha256: sha("5"),
        bundledDataManifestSha256,
      },
      contractVersion: "1.0.0",
      evidenceSha256: sha("5"),
      issueRefs: ["AquilaXk/easysubway#1"],
    },
    backend: {
      schemaVersion: 1,
      component: "backend",
      repository: repositories.backend,
      gitSha,
      artifactIdentity: {
        imageDigest,
        apiContractVersion: "1.0.0",
      },
      contractVersion: "1.0.0",
      evidenceSha256: sha("6"),
      issueRefs: ["AquilaXk/easysubway#1"],
    },
    data: {
      schemaVersion: 1,
      component: "data",
      repository: repositories.data,
      gitSha,
      artifactIdentity: {
        dataVersion: "2026.12.03",
        releaseSequence: 1,
        manifestSha256: dataManifestSha256,
        sourceSnapshotSetHash: sha("7"),
      },
      contractVersion: "1.0.0",
      evidenceSha256: sha("8"),
      issueRefs: ["AquilaXk/easysubway#1"],
    },
    platform: {
      schemaVersion: 1,
      component: "platform",
      repository: repositories.platform,
      gitSha,
      artifactIdentity: {
        environment: "production",
        deployedImageDigest: imageDigest,
        deploymentEvidenceSha256: sha("9"),
      },
      contractVersion: "1.0.0",
      evidenceSha256: sha("9"),
      issueRefs: ["AquilaXk/easysubway#1"],
    },
  };
  return {
    ...base,
    productIdentitySha256: calculateProductIdentity(base),
    governanceRevisionSha256: calculateGovernanceRevision(governanceInventory),
  };
}

test("모노레포 슬러그로 구성된 FINAL 시스템 릴리스 매니페스트는 GO 검증을 통과한다", () => {
  const context = validationContext();
  const manifest = buildManifest({ governanceInventory: context.governanceInventory });
  assert.deepEqual(validateSystemReleaseManifest({ manifest, ...context }), []);
  assert.equal(selectSystemReleaseDecision({ legacyDecision: "GO", manifest, ...context }), "GO");
});

test("모바일 번들 manifest와 production data manifest 해시가 달라도 통과하고 변조는 거부한다", () => {
  const context = validationContext();
  const manifest = buildManifest({ governanceInventory: context.governanceInventory });
  assert.notEqual(
    manifest.mobile.artifactIdentity.bundledDataManifestSha256,
    manifest.data.artifactIdentity.manifestSha256,
  );
  assert.deepEqual(validateSystemReleaseManifest({ manifest, ...context }), []);

  const tamperedMobile = {
    ...manifest,
    mobile: {
      ...manifest.mobile,
      artifactIdentity: { ...manifest.mobile.artifactIdentity, bundledDataManifestSha256: sha("b") },
    },
  };
  assert.ok(
    validateSystemReleaseManifest({ manifest: tamperedMobile, ...context })
      .includes("system: product identity SHA-256 mismatch"),
  );

  const tamperedData = {
    ...manifest,
    data: {
      ...manifest.data,
      artifactIdentity: { ...manifest.data.artifactIdentity, manifestSha256: sha("c") },
    },
  };
  assert.ok(
    validateSystemReleaseManifest({ manifest: tamperedData, ...context })
      .includes("system: product identity SHA-256 mismatch"),
  );
});

test("구 분리 저장소 슬러그는 NO_GO에서만 호환되고 GO 승격은 거부한다", () => {
  const context = validationContext();
  const splitRepositories = {
    mobile: "AquilaXk/easysubway-mobile",
    backend: "AquilaXk/easysubway-backend",
    data: "AquilaXk/easysubway-data",
    platform: "AquilaXk/easysubway-platform",
  };
  const noGoManifest = buildManifest({
    repositories: splitRepositories,
    decision: "NO_GO",
    governanceInventory: context.governanceInventory,
  });
  assert.deepEqual(validateSystemReleaseManifest({ manifest: noGoManifest, ...context }), []);

  const goManifest = buildManifest({
    repositories: splitRepositories,
    decision: "GO",
    governanceInventory: context.governanceInventory,
  });
  const errors = validateSystemReleaseManifest({ manifest: goManifest, ...context });
  assert.ok(errors.includes("system: GO requires canonical monorepo repositories"));
  assert.equal(selectSystemReleaseDecision({ legacyDecision: "GO", manifest: noGoManifest, ...context }), "NO_GO");
});

test("journeyV3.owner.repository가 backend 컴포넌트 저장소와 다르거나 미허가 저장소면 거부한다", () => {
  const context = validationContext();
  const mismatched = buildManifest({
    journeyOwnerRepository: "AquilaXk/easysubway-backend",
    decision: "NO_GO",
    governanceInventory: context.governanceInventory,
  });
  assert.ok(
    validateSystemReleaseManifest({ manifest: mismatched, ...context })
      .includes("system: Journey V3 owner repository must match allowed backend repository"),
  );

  const unauthorized = buildManifest({
    repositories: {
      mobile: "AquilaXk/easysubway",
      backend: "AquilaXk/other",
      data: "AquilaXk/easysubway",
      platform: "AquilaXk/easysubway",
    },
    journeyOwnerRepository: "AquilaXk/other",
    decision: "NO_GO",
    governanceInventory: context.governanceInventory,
  });
  const unauthorizedErrors = validateSystemReleaseManifest({ manifest: unauthorized, ...context });
  assert.ok(unauthorizedErrors.includes("backend: repository is not allowed for slot"));
  assert.ok(unauthorizedErrors.includes("system: Journey V3 owner repository must match allowed backend repository"));
});

test("journeyV3가 없는 모노레포 GO 매니페스트는 누락 오류만 내고 저장소 오류를 중복 보고하지 않는다", () => {
  const context = validationContext();
  const manifest = buildManifest({
    includeJourneyV3: false,
    decision: "GO",
    governanceInventory: context.governanceInventory,
  });
  const errors = validateSystemReleaseManifest({ manifest, ...context });
  assert.deepEqual(errors, ["system: GO requires Journey V3 server-only evidence"]);
});

test("일부 슬롯만 구 분리 저장소인 혼합 매니페스트는 GO 승격을 거부한다", () => {
  const context = validationContext();
  const mixed = buildManifest({
    repositories: {
      mobile: "AquilaXk/easysubway",
      backend: "AquilaXk/easysubway",
      data: "AquilaXk/easysubway-data",
      platform: "AquilaXk/easysubway",
    },
    decision: "GO",
    governanceInventory: context.governanceInventory,
  });
  const errors = validateSystemReleaseManifest({ manifest: mixed, ...context });
  assert.deepEqual(errors, ["system: GO requires canonical monorepo repositories"]);
});
