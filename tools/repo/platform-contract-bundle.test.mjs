import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const resourceKeys = [
  "platform/deployment-contract.json",
  "platform/k3s-activation-contract.json",
  "platform/k3s-runtime-contract.json",
  "platform/k3s-runtime-contract.schema.json",
  "platform/k3s-activation-receipt.schema.json",
];

test("platform contract bundle v1.0.0은 기존 공개 바이트를 변경하지 않는다", async () => {
  const bytes = await readFile("contracts/bundles/platform-contracts-v1.0.0.json");
  const bundle = JSON.parse(bytes);

  assert.equal(sha256(bytes), "a4cc96ac0944ef7cbcba9470a3eb29e473e8f9e6076e729c4b020b1d5428a209");
  assert.equal(bundle.bundleVersion, "1.0.0");
  assert.deepEqual(Object.keys(bundle.resources), ["platform/deployment-contract.json"]);
});

test("platform contract bundle v1.1.0은 Platform #130 merge의 5개 resource 바이트를 고정한다", async () => {
  const bundle = JSON.parse(await readFile("contracts/bundles/platform-contracts-v1.1.0.json", "utf8"));
  const deploymentContract = await readFile("contracts/release/platform-deployment-contract.json", "utf8");
  const componentSchema = await readFile("contracts/release/component-manifest.schema.json");
  const issueRefSchema = await readFile("contracts/release/issue-ref.schema.json");

  assert.deepEqual(Object.keys(bundle), [
    "schemaVersion", "bundleVersion", "componentManifestSchemaSha256", "issueRefSchemaSha256", "resources",
  ]);
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.bundleVersion, "1.1.0");
  assert.equal(bundle.componentManifestSchemaSha256, sha256(componentSchema));
  assert.equal(bundle.issueRefSchemaSha256, sha256(issueRefSchema));
  assert.deepEqual(Object.keys(bundle.resources), resourceKeys);
  assert.equal(bundle.resources["platform/deployment-contract.json"], deploymentContract);
  assert.equal(sha256(bundle.resources["platform/k3s-activation-contract.json"]), "5e5cc0aec2423e5568acc25d92ca47fb81ab314b390372d5b068d8178c4b54e2");
  assert.equal(sha256(bundle.resources["platform/k3s-runtime-contract.json"]), "ce226499224b3a3279d6bf1e41a181fc2a47afe100d9230411e3d782de36220b");
  assert.equal(sha256(bundle.resources["platform/k3s-runtime-contract.schema.json"]), "9b7a6d208d826a7046a80bab99d2c6856f4e59f15b923f9081926c95a8c88bdd");
  assert.equal(sha256(bundle.resources["platform/k3s-activation-receipt.schema.json"]), "bb4d9e3e57e52186f29a651cd514c095790cb10b36ddb60dfa490e80c16fe8b4");

  const activation = JSON.parse(bundle.resources["platform/k3s-activation-contract.json"]);
  const runtime = JSON.parse(bundle.resources["platform/k3s-runtime-contract.json"]);
  const runtimeSchema = JSON.parse(bundle.resources["platform/k3s-runtime-contract.schema.json"]);
  const receiptSchema = JSON.parse(bundle.resources["platform/k3s-activation-receipt.schema.json"]);
  assert.equal(activation.foundation.runtimeContract, "contracts/release/platform-k3s-runtime-contract.json");
  assert.equal(activation.receipt.schema, "contracts/release/platform-k3s-activation-receipt.schema.json");
  assert.equal(activation.trafficCommit.linearizationPoint, "SERVICE_RESOURCE_VERSION_CAS");
  assert.equal(activation.rollback.policy, "FORBIDDEN");
  assert.equal(activation.fallback.policy, "FORBIDDEN");
  assert.deepEqual(runtimeSchema.const, runtime);
  assert.deepEqual(receiptSchema.oneOf, [{ $ref: "#/$defs/success" }, { $ref: "#/$defs/failure" }]);
});

test("platform contract bundle v1.2.0은 canary 대표 출발 시각 기준을 additive로 명시하고 나머지 resource는 v1.1.0과 같다", async () => {
  const v110 = JSON.parse(await readFile("contracts/bundles/platform-contracts-v1.1.0.json", "utf8"));
  const bytes = await readFile("contracts/bundles/platform-contracts-v1.2.0.json");
  const bundle = JSON.parse(bytes);

  assert.equal(sha256(bytes), "539229491d8cf072118c8a5d658459ce51d993daac099ee6f00afd019f9059fa");
  assert.equal(sha256(bundle.resources["platform/k3s-activation-contract.json"]), "dc89f0fdacbc1116dbc8341d62338c3dd38b0b15cb3150234ccb367ec4631d02");
  assert.deepEqual(Object.keys(bundle), Object.keys(v110));
  assert.equal(bundle.bundleVersion, "1.2.0");
  assert.equal(bundle.componentManifestSchemaSha256, v110.componentManifestSchemaSha256);
  assert.equal(bundle.issueRefSchemaSha256, v110.issueRefSchemaSha256);
  assert.deepEqual(Object.keys(bundle.resources), resourceKeys);
  for (const key of resourceKeys.filter((name) => name !== "platform/k3s-activation-contract.json")) {
    assert.equal(bundle.resources[key], v110.resources[key], `${key} 바이트는 바뀌지 않는다`);
  }

  const before = JSON.parse(v110.resources["platform/k3s-activation-contract.json"]);
  const after = JSON.parse(bundle.resources["platform/k3s-activation-contract.json"]);
  const { canary, ...candidateWithoutCanary } = after.candidate;
  assert.deepEqual({ ...after, candidate: candidateWithoutCanary }, before, "canary 항목 외 기존 계약 필드와 순서는 그대로다");
  assert.deepEqual(Object.keys(after), Object.keys(before));
  assert.deepEqual(after.candidate.requiredOrder, before.candidate.requiredOrder);
  assert.equal(after.fallback.policy, "FORBIDDEN");
  assert.equal(after.rollback.policy, "FORBIDDEN");

  assert.deepEqual(canary.representativeDeparture, {
    rule: "FIRST_1000_KST_IN_BUNDLE_VALIDITY_WINDOW",
    localTime: "10:00",
    timeZone: "Asia/Seoul",
    window: "[activeFrom, freshUntil)",
    noMatchFailureReason: "WINDOW_MISMATCH",
    departureIndependentOfWallClock: true,
    coverage: "SINGLE_REPRESENTATIVE_TIME_SMOKE",
    coverageLimit: "TIMETABLE_DEFECTS_AT_OTHER_TIMES_ARE_NOT_DETECTED",
  });
  assert.deepEqual(canary.executionWindowCheck, {
    rule: "EXECUTION_INSTANT_MUST_BE_INSIDE_BUNDLE_VALIDITY_WINDOW",
    window: "[activeFrom, freshUntil)",
    outsideWindowFailureReason: "WINDOW_MISMATCH",
    staleOrFutureBundleLookupFailureReason: "WINDOW_MISMATCH",
  });
  assert.deepEqual(canary.failure, {
    artifactKind: "journey-v3-candidate-canary-failure",
    reasons: ["SNAPSHOT_ERROR", "WINDOW_MISMATCH", "PLAN_ERROR", "NO_CANDIDATES"],
    probeIdField: "probeId",
    reasonField: "failureReason",
    reasonPresence: "UNAVAILABLE_RESPONSE_ONLY",
  });
});

test("platform contract bundle v1.3.0은 K3s 활성화 영수증 runUrl을 모노레포 슬러그로 전환하고 나머지 resource는 v1.2.0과 같다", async () => {
  const v120 = JSON.parse(await readFile("contracts/bundles/platform-contracts-v1.2.0.json", "utf8"));
  const bytes = await readFile("contracts/bundles/platform-contracts-v1.3.0.json");
  const bundle = JSON.parse(bytes);
  const liveReceiptSchema = await readFile("contracts/release/platform-k3s-activation-receipt.schema.json", "utf8");

  assert.equal(sha256(bytes), "b93f2bfd82337acab79111f29952ee100fb4c716f5f3276f6c4af0df4424aa31");
  assert.equal(sha256(bundle.resources["platform/k3s-activation-receipt.schema.json"]), "f743eb8ff47d75e0bffa0854ec499283454b487dd6c4533ee383930b03877353");
  assert.equal(bundle.resources["platform/k3s-activation-receipt.schema.json"], liveReceiptSchema);
  assert.deepEqual(Object.keys(bundle), Object.keys(v120));
  assert.equal(bundle.bundleVersion, "1.3.0");
  assert.equal(bundle.componentManifestSchemaSha256, v120.componentManifestSchemaSha256);
  assert.equal(bundle.issueRefSchemaSha256, v120.issueRefSchemaSha256);
  assert.deepEqual(Object.keys(bundle.resources), resourceKeys);
  for (const key of resourceKeys.filter((name) => name !== "platform/k3s-activation-receipt.schema.json")) {
    assert.equal(bundle.resources[key], v120.resources[key], `${key} 바이트는 바뀌지 않는다`);
  }

  const before = JSON.parse(v120.resources["platform/k3s-activation-receipt.schema.json"]);
  const after = JSON.parse(bundle.resources["platform/k3s-activation-receipt.schema.json"]);
  assert.equal(
    after.$defs.success.properties.operation.properties.runUrl.pattern,
    "^https://github\\.com/AquilaXk/easysubway/actions/runs/[1-9][0-9]*$",
  );
  assert.equal(
    after.$defs.failure.properties.runUrl.pattern,
    "^https://github\\.com/AquilaXk/easysubway/actions/runs/[1-9][0-9]*$",
  );
  const normalizedBefore = structuredClone(before);
  normalizedBefore.$defs.success.properties.operation.properties.runUrl.pattern =
    after.$defs.success.properties.operation.properties.runUrl.pattern;
  normalizedBefore.$defs.failure.properties.runUrl.pattern =
    after.$defs.failure.properties.runUrl.pattern;
  assert.deepEqual(after, normalizedBefore, "runUrl 패턴 외 기존 K3s 활성화 영수증 스키마는 그대로다");
});
