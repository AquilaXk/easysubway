import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import {
  RcEvidenceFailureError,
  normalizeEvidenceReferences,
  normalizeReleaseSequence,
  parseArgs,
  parsePairs,
  requirePassingChecks,
  sameRcIdentity,
  writeManifest,
} from "./lib/rc-evidence-common.mjs";
import {
  invalidFinalReasonCodes,
  readFinalDataPackReleaseDecision,
  validatePrePlayUploadReadiness,
  validateProductionDataPackBinding,
} from "./lib/rc-evidence-datapack-binding.mjs";
import {
  buildSourceInventory,
  normalizeCallbackReconciliationResult,
  normalizeDevicePerformanceResult,
  normalizeRollbackRescueResult,
  normalizeSourceGateResult,
  requiredDatapackGates,
} from "./lib/rc-evidence-datapack-gates.mjs";
import {
  normalizeArtifactIdentity,
  projectRcEvidenceContract,
  readIdentityLinkage,
  requiredGateEntries,
  validateCandidateContext,
  validateIssueDag,
} from "./lib/rc-evidence-entries.mjs";
import {
  expectedMismatchBlockers,
  gateStatusBlockers,
  identityBlockers,
  nationwideFinalReceiptBlockers,
  requiredOpenP0Count,
} from "./lib/rc-evidence-blockers.mjs";
import { readNationwideFinalReceipt } from "./lib/rc-evidence-datapack-binding.mjs";
import { canonicalScopeHash } from "../datapack/build-launch-denominator-report.mjs";
import {
  evaluateReleaseDecision,
  verifiedNationwideFinalReceipt,
} from "../datapack/decide-datapack-release.mjs";
import {
  assertComponentCandidateIdentity,
  normalizeCandidateIdentityInteger,
  readSystemReleaseInputs,
} from "./lib/rc-evidence-system-release.mjs";
import { governedExecutionPaths } from "./validate-system-release-manifest.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const cliPath = path.join(repoRoot, "tools/release/generate-rc-evidence-manifest.mjs");
const headSha = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
const sha = (ch) => ch.repeat(64);

test("CLI CANDIDATE -> FINAL 파이프라인은 후보 컨텍스트를 검증하고 NO_GO 매니페스트와 fail-on-blocked를 결정적으로 생성한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-evidence-cli-"));
  try {
    const candidatePath = path.join(dir, "candidate.json");
    const finalPath = path.join(dir, "final.json");
    const now = "2026-12-06T00:00:00.000Z";

    execFileSync(process.execPath, [
      cliPath,
      "--repo-root", repoRoot,
      "--git-sha", headSha,
      "--now", now,
      "--phase", "CANDIDATE",
      "--output", candidatePath,
    ], { cwd: repoRoot, stdio: "pipe" });

    const candidate = JSON.parse(readFileSync(candidatePath, "utf8"));
    assert.equal(candidate.phase, "CANDIDATE");
    assert.equal(candidate.releaseCandidateIdentity.gitSha, headSha);
    assert.equal(Object.hasOwn(candidate, "decision"), false);
    assert.equal(Object.hasOwn(candidate, "readiness"), false);

    execFileSync(process.execPath, [
      cliPath,
      "--repo-root", repoRoot,
      "--git-sha", headSha,
      "--now", now,
      "--phase", "FINAL",
      "--candidate-context", candidatePath,
      "--output", finalPath,
    ], { cwd: repoRoot, stdio: "pipe" });

    const finalManifest = JSON.parse(readFileSync(finalPath, "utf8"));
    assert.equal(finalManifest.phase, "FINAL");
    assert.equal(finalManifest.decision, "NO_GO");
    assert.equal(finalManifest.readiness.status, "NO_GO");
    assert.equal(finalManifest.readiness.gateStatus, "BLOCKED_RC_EVIDENCE");
    assert.match(finalManifest.summaryArtifactDigest, /^[a-f0-9]{64}$/);
    assert.ok(finalManifest.readiness.blockers.length > 0);

    // --fail-on-blocked는 NO_GO 시 종료 코드 1로 Fail-Closed 실패한다.
    assert.throws(() => execFileSync(process.execPath, [
      cliPath,
      "--repo-root", repoRoot,
      "--git-sha", headSha,
      "--now", now,
      "--phase", "FINAL",
      "--candidate-context", candidatePath,
      "--fail-on-blocked", "true",
      "--output", finalPath,
    ], { cwd: repoRoot, stdio: "pipe" }), /RC evidence manifest is blocked/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CANDIDATE는 모바일 번들 manifest와 production data manifest 해시를 각각 기록한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-evidence-bundled-manifest-"));
  try {
    const candidatePath = path.join(dir, "candidate.json");
    const productionManifestPath = path.join(dir, "current.json");
    const productionBytes = Buffer.from(JSON.stringify({
      manifestVersion: 2,
      channel: "production",
      releaseSequence: 222,
      dataVersion: "2026.12.24",
      packs: [],
    }) + "\n");
    writeFileSync(productionManifestPath, productionBytes);
    const bundledManifestPath = path.join(repoRoot, "apps/mobile/assets/datapacks/index.json");
    const bundledDigest = createHash("sha256").update(readFileSync(bundledManifestPath)).digest("hex");
    const productionDigest = createHash("sha256").update(productionBytes).digest("hex");
    assert.notEqual(bundledDigest, productionDigest);

    execFileSync(process.execPath, [
      cliPath,
      "--repo-root", repoRoot,
      "--git-sha", headSha,
      "--now", "2026-12-06T00:00:00.000Z",
      "--phase", "CANDIDATE",
      "--data-pack-manifest", productionManifestPath,
      "--output", candidatePath,
    ], { cwd: repoRoot, stdio: "pipe" });

    const candidate = JSON.parse(readFileSync(candidatePath, "utf8"));
    assert.equal(candidate.releaseCandidateIdentity.bundledDataManifestSha256, bundledDigest);
    assert.equal(candidate.releaseCandidateIdentity.dataPackManifestSha256, productionDigest);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI는 잘못된 인자·미일치 gitSha·누락된 FINAL candidate-context를 Fail-Closed로 거부한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-evidence-cli-fail-"));
  try {
    const out = path.join(dir, "out.json");
    const cases = [
      [["--phase", "INVALID", "--output", out], /--phase must be CANDIDATE or FINAL/],
      [["--phase", "CANDIDATE"], /--output is required/],
      [["--phase", "CANDIDATE", "--now", "not-a-date", "--output", out], /--now must be a valid timestamp/],
      [["--repo-root", repoRoot, "--git-sha", "0".repeat(40), "--phase", "CANDIDATE", "--output", out], /--git-sha must match the current checkout HEAD/],
      [["--repo-root", repoRoot, "--git-sha", headSha, "--phase", "FINAL", "--output", out], /FINAL phase requires --candidate-context/],
    ];
    for (const [argv, pattern] of cases) {
      assert.throws(
        () => execFileSync(process.execPath, [cliPath, ...argv], { cwd: repoRoot, stdio: "pipe" }),
        pattern,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rc-evidence-common 헬퍼는 인자·쌍·시퀀스·symlink 출력 거부를 검증한다", () => {
  assert.deepEqual(parseArgs(["--phase=FINAL", "--expect", "a=1", "--expect", "b=2"]), {
    phase: "FINAL",
    expect: ["a=1", "b=2"],
  });
  assert.throws(() => parseArgs(["bare-arg"]), RcEvidenceFailureError);
  assert.throws(() => parseArgs(["--phase"]), RcEvidenceFailureError);

  assert.deepEqual(parsePairs(["a=1", "b=2"]), { a: "1", b: "2" });
  assert.throws(() => parsePairs(["a=1", "a=2"]), /Duplicate key=value pair/);
  assert.throws(() => parsePairs(["invalid"]), /Expected key=value pair/);

  assert.equal(normalizeReleaseSequence("42", 10), 42);
  assert.equal(normalizeReleaseSequence(undefined, 10), 10);
  assert.equal(normalizeReleaseSequence(undefined, undefined), null);
  assert.throws(() => normalizeReleaseSequence("-1", undefined), /--release-sequence must be a non-negative safe integer/);

  assert.equal(sameRcIdentity({ a: 1, b: "x" }, { b: "x", a: 1 }), true);
  assert.equal(sameRcIdentity({ a: 1 }, { a: 1, b: 2 }), false);

  assert.deepEqual(requirePassingChecks("g", { b: true, a: true }, ["a", "b"]), { a: true, b: true });
  assert.throws(() => requirePassingChecks("g", { a: true, b: false }, ["a", "b"]), /canonical result check/);

  assert.deepEqual(
    normalizeEvidenceReferences("g", [
      { artifactId: "z", sha256: sha("1") },
      { artifactId: "a", sha256: sha("2") },
    ]),
    [
      { artifactId: "a", sha256: sha("2") },
      { artifactId: "z", sha256: sha("1") },
    ],
  );
  assert.throws(() => normalizeEvidenceReferences("g", []), /machine-readable evidenceReferences/);

  const dir = mkdtempSync(path.join(tmpdir(), "rc-evidence-symlink-"));
  try {
    const target = path.join(dir, "target.json");
    const link = path.join(dir, "link.json");
    writeFileSync(target, "{}\n");
    symlinkSync(target, link);
    assert.throws(() => writeManifest(link, { ok: true }, "--output"), /must not be a symlink/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rc-evidence-datapack-binding·gates·entries·blockers·system-release 분할 모듈의 핵심 불변식을 검증한다", () => {
  assert.equal(invalidFinalReasonCodes([], false), false);
  assert.equal(invalidFinalReasonCodes(["PACK_PUBLISH_FRESHNESS_EXPIRED"], true), false);
  assert.equal(invalidFinalReasonCodes(["PACK_PUBLISH_FRESHNESS_EXPIRED"], false), true);
  assert.equal(invalidFinalReasonCodes(["UNKNOWN"], true), true);

  assert.throws(
    () => readFinalDataPackReleaseDecision(null, true, (value) => value),
    /requires a finalized release decision/,
  );
  assert.throws(
    () => validatePrePlayUploadReadiness({}, {}, false, null),
    /pre-Play upload readiness failed/,
  );

  const sourceResult = normalizeSourceGateResult(
    "source_admission",
    {
      schemaVersion: 1,
      snapshotSetIdentity: sha("a"),
      checks: {
        schemaValidated: true,
        licenseApproved: true,
        redistributionApproved: true,
        credentialRedacted: true,
        snapshotLocked: true,
      },
      evidenceReferences: [{ artifactId: "src-1", sha256: sha("b") }],
    },
    sha("a"),
  );
  assert.equal(sourceResult.snapshotSetIdentity, sha("a"));

  const rollbackResult = normalizeRollbackRescueResult(
    {
      schemaVersion: 1,
      currentReleaseSequence: 5,
      failedReleaseSequence: 5,
      catalogMaxReleaseSequence: 5,
      rescueReleaseSequence: 6,
      knownGoodPackSha256: sha("1"),
      failedPackSha256: sha("2"),
      rescueManifestSha256: sha("3"),
      checks: {
        monotonicSequence: true,
        signatureVerified: true,
        sqliteIntegrityVerified: true,
        immutableCatalogWritten: true,
        channelManifestPublishedLast: true,
        idempotentRetryVerified: true,
        androidReplayRecoveryVerified: true,
        productionPreservedOnFailure: true,
        secretRedactionVerified: true,
      },
      evidenceReferences: [{ artifactId: "rescue-1", sha256: sha("4") }],
    },
    {
      dataPackArtifactSha256: sha("1"),
      dataPackFallbackArtifactSha256: sha("1"),
      releaseSequence: 6,
      dataPackManifestSha256: sha("3"),
    },
  );
  assert.equal(rollbackResult.rescueReleaseSequence, 6);

  const manifestSha = sha("5");
  const deliveryIdempotency = createHash("sha256")
    .update(`req-1:7:${manifestSha}`)
    .digest("hex");
  const callbackResult = normalizeCallbackReconciliationResult(
    {
      schemaVersion: 1,
      deliveryIdentity: {
        releaseRequestId: "req-1",
        releaseSequence: 7,
        manifestSha256: manifestSha,
        idempotencyKeySha256: deliveryIdempotency,
      },
      metrics: {
        controlPlaneConvergenceP95Ms: 1_000,
        terminalDispositionMaxMs: 2_000,
      },
      checks: {
        boundedRetryConverged: true,
        independentReconciliationConverged: true,
        duplicateSingleApply: true,
        concurrentSingleApply: true,
        identityMismatchDeadLetter: true,
        invalidSignatureDeadLetter: true,
        missingRequestDeadLetter: true,
        rolloutCappedUntilConfirmed: true,
        secretRedactionVerified: true,
        manualRepairAudited: true,
      },
      evidenceReferences: [{ artifactId: "cb-1", sha256: sha("6") }],
    },
    { dataPackManifestSha256: manifestSha, releaseSequence: 7 },
  );
  assert.equal(callbackResult.deliveryIdentity.releaseRequestId, "req-1");

  const contract = JSON.parse(
    readFileSync(path.join(repoRoot, "release/product-gates/rc-evidence-manifest-contract.json"), "utf8"),
  );
  const projected = projectRcEvidenceContract(contract);
  assert.ok(Number.isInteger(projected.issue) && projected.issue > 0);
  assert.throws(() => validateIssueDag([10], { "10": "CLOSED" }), /Closed issue is still referenced/);
  assert.throws(
    () => validateCandidateContext({ schemaVersion: 1, phase: "FINAL" }, { producerVersion: 2 }),
    /must be a CANDIDATE artifact/,
  );
  assert.throws(
    () => normalizeArtifactIdentity("mobileTopologyPack", { secretToken: "x" }, ["secretToken"]),
    /unsafe or non-scalar/,
  );

  assert.equal(requiredOpenP0Count("0"), 0);
  assert.throws(() => requiredOpenP0Count("-1"), /non-negative integer/);
  assert.ok(identityBlockers({}).some(({ id }) => id === "missing_backend_identity"));
  assert.deepEqual(expectedMismatchBlockers({ a: "1" }, { a: "2" }).map(({ id }) => id), ["mismatch_a"]);
  assert.deepEqual(gateStatusBlockers({ g1: "SATISFIED", g2: "BLOCKED_EXTERNAL" }).map(({ id }) => id), ["gate_g2_blocked_external"]);

  assert.equal(normalizeCandidateIdentityInteger("12"), 12);
  assert.equal(normalizeCandidateIdentityInteger("012"), null);
  assert.throws(
    () => assertComponentCandidateIdentity(
      { mobile: { artifactIdentity: { versionName: "1.0.0" } }, backend: {}, data: {}, platform: {} },
      { appVersionName: "2.0.0" },
    ),
    /mobile component manifest drifts/,
  );
});

test("분할된 gate·datapack·identityLinkage·system-release 모듈은 SATISFIED 실경로와 Fail-Closed 경계를 함께 검증한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rc-evidence-modules-"));
  try {
    const resolvePath = (value) => path.resolve(dir, value);
    const generatedAt = "2026-12-06T12:00:00.000Z";
    const evaluatedAt = "2026-12-06T10:00:00.000Z";
    const expiresAt = "2026-12-10T10:00:00.000Z";
    const gzipPayload = gzipSync(Buffer.from("easysubway-datapack-payload-fixture"));
    const artifactPath = path.join(dir, "capital.sqlite.gz");
    writeFileSync(artifactPath, gzipPayload);
    const artifactSha256 = createHash("sha256").update(gzipPayload).digest("hex");
    const snapshotSetHash = sha("9");
    const identity = {
      gitSha: headSha,
      dataPackArtifactSha256: artifactSha256,
      sourceSnapshotSetHash: snapshotSetHash,
    };

    // 1. requiredGateEntries SATISFIED 경로
    const gateEvidencePath = path.join(dir, "gate-a.json");
    writeFileSync(gateEvidencePath, JSON.stringify({
      schemaVersion: 1,
      gateId: "gateA",
      status: "SATISFIED",
      reasonCodes: [],
      rcIdentity: identity,
      evidenceValidity: { evaluatedAt, expiresAt },
      result: {
        schemaVersion: 1,
        checks: { checkOne: true },
        evidenceReferences: [{ artifactId: "gate-ref-1", sha256: sha("a") }],
      },
    }));
    const gateEntries = requiredGateEntries(
      ["gateA"],
      { gateA: ["checkOne"] },
      { gateA: "SATISFIED" },
      { gateA: gateEvidencePath },
      identity,
      generatedAt,
      { identity, repoRoot, androidApplicationId: "com.easysubway.app" },
      resolvePath,
    );
    assert.equal(gateEntries.length, 1);
    assert.equal(gateEntries[0].status, "SATISFIED");
    assert.match(gateEntries[0].evidenceSha256, /^[a-f0-9]{64}$/);

    // 2. requiredDatapackGates + buildSourceInventory + normalizeDevicePerformanceResult (gzip 실측 포함)
    const sourceAdmissionPath = path.join(dir, "dp-admission.json");
    const sourceGovernancePath = path.join(dir, "dp-governance.json");
    const freshnessPath = path.join(dir, "dp-freshness.json");
    writeFileSync(sourceAdmissionPath, JSON.stringify({
      schemaVersion: 1,
      gateId: "source_admission",
      sourceIssue: 101,
      status: "SATISFIED",
      reasonCodes: [],
      rcIdentity: identity,
      snapshotSetIdentity: snapshotSetHash,
      evidenceValidity: { evaluatedAt, expiresAt },
      result: {
        schemaVersion: 1,
        snapshotSetIdentity: snapshotSetHash,
        checks: {
          schemaValidated: true,
          licenseApproved: true,
          redistributionApproved: true,
          credentialRedacted: true,
          snapshotLocked: true,
        },
        evidenceReferences: [{ artifactId: "adm-1", sha256: sha("b") }],
      },
    }));
    writeFileSync(sourceGovernancePath, JSON.stringify({
      schemaVersion: 1,
      gateId: "source_governance",
      sourceIssue: 102,
      status: "SATISFIED",
      reasonCodes: [],
      rcIdentity: identity,
      snapshotSetIdentity: snapshotSetHash,
      evidenceValidity: { evaluatedAt, expiresAt },
      sourceInventory: {
        inventoryAsOf: evaluatedAt,
        statusCounts: { APPROVED: 1, REVIEW_REQUIRED: 0, BLOCKED: 0, EXPIRED: 0 },
        entries: [{
          sourceId: "src-1",
          status: "APPROVED",
          producerVersion: 1,
          evidenceSha256: sha("c"),
          evaluatedAt,
          expiresAt,
        }],
      },
      result: {
        schemaVersion: 1,
        snapshotSetIdentity: snapshotSetHash,
        checks: {
          inventoryComplete: true,
          freshnessCurrent: true,
          retentionPolicyCurrent: true,
          rawPurgeAccounted: true,
          credentialsRedacted: true,
        },
        evidenceReferences: [{ artifactId: "gov-1", sha256: sha("d") }],
      },
    }));
    writeFileSync(freshnessPath, JSON.stringify({
      schemaVersion: 1,
      gateId: "freshness_conditional_publish",
      sourceIssue: 103,
      status: "SATISFIED",
      reasonCodes: [],
      rcIdentity: identity,
      snapshotSetIdentity: snapshotSetHash,
      evidenceValidity: { evaluatedAt, expiresAt },
      result: {
        schemaVersion: 1,
        snapshotSetIdentity: snapshotSetHash,
        checks: {
          freshnessValidated: true,
          materialChangeClassified: true,
          approvalPolicyApplied: true,
          monotonicSequenceVerified: true,
          noChangeHandled: true,
        },
        evidenceReferences: [{ artifactId: "fr-1", sha256: sha("e") }],
      },
    }));
    const dpGates = requiredDatapackGates(
      [
        { id: "source_admission", sourceIssue: 101, expiresAfterDays: 14 },
        { id: "source_governance", sourceIssue: 102, expiresAfterDays: 14 },
        { id: "freshness_conditional_publish", sourceIssue: 103, expiresAfterDays: 14 },
      ],
      {
        source_admission: "SATISFIED",
        source_governance: "SATISFIED",
        freshness_conditional_publish: "SATISFIED",
      },
      {
        source_admission: sourceAdmissionPath,
        source_governance: sourceGovernancePath,
        freshness_conditional_publish: freshnessPath,
      },
      identity,
      generatedAt,
      artifactPath,
      gzipPayload.length,
      ["src-1"],
      { resolvePath, repoRoot },
    );
    const inventory = buildSourceInventory(dpGates, generatedAt, 2);
    assert.equal(inventory.snapshotSetIdentity, snapshotSetHash);
    assert.equal(inventory.statusCounts.APPROVED, 1);

    const uncompressedLen = Buffer.from("easysubway-datapack-payload-fixture").length;
    const perfResult = normalizeDevicePerformanceResult(
      {
        schemaVersion: 1,
        deviceProfile: { model: "Pixel 6a", ramBytes: 4 * 1024 * 1024 * 1024, androidApiLevel: 35, osBuild: "AP3A", repetitions: 3 },
        artifact: { sha256: artifactSha256, compressedBytes: gzipPayload.length, uncompressedBytes: uncompressedLen },
        metrics: {
          manifestFetchP95Ms: 100,
          downloadChunkIdleMaxMs: 200,
          decompressP95Ms: 300,
          hashSignatureP95Ms: 100,
          sqliteValidationP95Ms: 100,
          activationP95Ms: 50,
          peakRssIncreaseBytes: 1024 * 1024,
          coldLoadP50Ms: 100,
          coldLoadP95Ms: 200,
          routeSearchP50Ms: 20,
          routeSearchP95Ms: 40,
          temporaryStorageBytes: gzipPayload.length + uncompressedLen,
          temporaryStorageLimitBytes: gzipPayload.length + (2 * uncompressedLen),
        },
        checks: {
          productionTopologyArtifact: true,
          lowestSupportedAndroidProfile: true,
          allStageSlosPassed: true,
          baselineRegressionPassed: true,
          atomicRecoveryPassed: true,
          rolloutBlockerConnected: true,
          zeroCrashAnrOom: true,
          zeroMainThreadStallOver700Ms: true,
          meteredNetworkConsentVerified: true,
          secretRedactionVerified: true,
        },
        evidenceReferences: [{ artifactId: "perf-1", sha256: sha("f") }],
      },
      identity,
      artifactPath,
      gzipPayload.length,
      repoRoot,
    );
    assert.equal(perfResult.artifact.uncompressedBytes, uncompressedLen);

    // 3. readIdentityLinkage SATISFIED 경로 및 위조 거부
    const linkagePath = path.join(dir, "linkage.json");
    writeFileSync(linkagePath, JSON.stringify({
      schemaVersion: 1,
      status: "SATISFIED",
      reasonCodes: [],
      rcIdentity: identity,
      evidenceValidity: { evaluatedAt, expiresAt },
      sourceTimetableArtifact: { artifactId: "src-art", sha256: sha("1"), freshUntil: expiresAt, identity: { schemaVersion: 1, scopeId: "kr-v1" } },
      serverTimetableSnapshot: { artifactId: "srv-art", sha256: sha("2"), freshUntil: expiresAt, identity: { schemaVersion: 1, scopeId: "kr-v1" } },
      mobileTopologyPack: { artifactId: "mob-art", sha256: artifactSha256, freshUntil: expiresAt, identity: { schemaVersion: 1, scopeId: "kr-v1" } },
    }));
    const linkage = readIdentityLinkage(linkagePath, identity, { requiredSharedFields: ["schemaVersion", "scopeId"] }, generatedAt, resolvePath);
    assert.equal(linkage.status, "SATISFIED");
    assert.deepEqual(linkage.sharedIdentity, { schemaVersion: 1, scopeId: "kr-v1" });

    // 4. validateProductionDataPackBinding 누락 아티팩트 거부
    assert.throws(
      () => validateProductionDataPackBinding(null, path.join(dir, "m.json"), null, null, null, null, null, Date.parse(generatedAt)),
      /requires an existing non-empty artifact/,
    );

    // 5. readSystemReleaseInputs 실경로 및 --output 동일 경로 alias 차단
    const contractsPath = path.join(dir, "contracts.json");
    writeFileSync(contractsPath, JSON.stringify({ version: "1.0.0", sha256: sha("7") }));
    const compPaths = {};
    for (const slot of ["mobile", "backend", "data", "platform"]) {
      compPaths[slot] = path.join(dir, `${slot}.json`);
      writeFileSync(compPaths[slot], JSON.stringify({ slot }));
    }
    const outputPath = path.join(dir, "rc-final.json");
    const systemOutputPath = path.join(dir, "system-release.json");
    const trustedGovernanceExecutionPaths = Object.fromEntries(
      governedExecutionPaths.map((entryPath) => [entryPath, path.join(repoRoot, entryPath)]),
    );
    const sysInputs = readSystemReleaseInputs({
      args: {
        "mobile-component-manifest": compPaths.mobile,
        "backend-component-manifest": compPaths.backend,
        "data-component-manifest": compPaths.data,
        "platform-component-manifest": compPaths.platform,
        "contracts-identity": contractsPath,
        "system-release-output": systemOutputPath,
        "product-release-id": "rel-2026-12-07",
      },
      outputPath,
      repoRoot,
      resolvePath,
      trustedGovernanceExecutionPaths,
    });
    assert.equal(sysInputs.productReleaseId, "rel-2026-12-07");
    assert.equal(sysInputs.outputPath, systemOutputPath);

    assert.throws(
      () => readSystemReleaseInputs({
        args: {
          "mobile-component-manifest": compPaths.mobile,
          "backend-component-manifest": compPaths.backend,
          "data-component-manifest": compPaths.data,
          "platform-component-manifest": compPaths.platform,
          "contracts-identity": contractsPath,
          "system-release-output": outputPath,
          "product-release-id": "rel-2026-12-07",
        },
        outputPath,
        repoRoot,
        resolvePath,
        trustedGovernanceExecutionPaths,
      }),
      /--system-release-output must differ from --output/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("decision의 nationwideFinalReceipt를 RC 생성기가 소비하면 receipt·identity blocker가 사라진다", () => {
  const candidateManifest = {
    manifestVersion: 2,
    channel: "production",
    releaseSequence: 11,
    publishedAt: "2026-07-14T00:00:00.000Z",
    expiresAt: "2026-08-14T00:00:00.000Z",
    packs: [{
      id: "capital",
      version: "1",
      sha256: sha("a"),
      sqliteSha256: sha("b"),
      schemaVersion: "1",
      sourceInventory: [{ id: "source-a", updatedAt: "2026-07-14T00:00:00.000Z", fields: ["station"] }],
    }],
  };
  const buildSpec = {
    candidateId: "candidate-10",
    builderGitSha: "1".repeat(40),
    sourceSnapshotSetHash: sha("c"),
    approvedAliasLedgerHash: sha("d"),
  };
  const finalLaunchScope = {
    id: "nationwide_final_launch_v1",
    targets: "tools/datapack/nationwide-coverage-targets.json",
    targetsSha256: sha("8"),
    activeLaunchRequiredDomains: [
      "station_line_membership",
      "route_graph_topology",
      "accessibility_facilities",
      "realtime_arrivals",
      "schedule_timetable",
      "route_map_positions",
    ],
    launchRequiredCount: 270,
    requiredMissingCount: 0,
    blocksRoutingLaunch: true,
  };
  const productionScope = { nationwideFinalLaunchScope: finalLaunchScope };
  const candidateManifestRaw = Buffer.from(JSON.stringify(candidateManifest));
  const buildSpecRaw = Buffer.from(JSON.stringify(buildSpec));
  const buildSpecSha256 = createHash("sha256").update(buildSpecRaw).digest("hex");
  const candidateManifestSha256 = createHash("sha256").update(candidateManifestRaw).digest("hex");
  const finalScopeSha256 = canonicalScopeHash(finalLaunchScope);
  const launchReportRaw = Buffer.from(JSON.stringify({
    decision: "GO",
    scopes: {
      nationwideFinalLaunchScope: {
        id: finalLaunchScope.id,
        sha256: finalScopeSha256,
      },
    },
    evaluatorInput: {
      nationwide: { targetsSha256: finalLaunchScope.targetsSha256 },
      candidateBinding: {
        packCandidateId: "capital@1",
        buildCandidateId: "candidate-10",
        candidateBuilderGitSha: buildSpec.builderGitSha,
        buildSpecSha256,
        manifestSha256: candidateManifestSha256,
        sourceEvidence: { sha256: sha("7") },
      },
    },
  }));
  const releaseEvidenceBundleRaw = Buffer.from(JSON.stringify({
    schemaVersion: 1,
    artifactKind: "datapack-release-evidence-bundle",
    candidateId: "capital@1",
    buildCandidateId: "candidate-10",
    candidateBuilderGitSha: buildSpec.builderGitSha,
    buildSpecSha256,
    manifestSha256: candidateManifestSha256,
    releaseSequence: 11,
    sourceSnapshotSetHash: buildSpec.sourceSnapshotSetHash,
    normalizedSourceInventorySha256: sha("7"),
    nationwideRoadmapScopeId: finalLaunchScope.id,
    nationwideRoadmapScopeSha256: finalScopeSha256,
    nationwideTargetsSha256: finalLaunchScope.targetsSha256,
    launchDenominatorDecision: "GO",
    launchDenominatorReportSha256: createHash("sha256").update(launchReportRaw).digest("hex"),
  }));
  const receipt = verifiedNationwideFinalReceipt({
    candidateManifestRaw,
    buildSpecRaw,
    releaseEvidenceBundleRaw,
    releaseEvidenceBundle: JSON.parse(releaseEvidenceBundleRaw),
    launchReportRaw,
    launchReport: JSON.parse(launchReportRaw),
    productionScope,
  });
  const decision = evaluateReleaseDecision({
    candidateManifest,
    currentManifest: null,
    candidateManifestSha256,
    currentManifestSha256: null,
    buildSpec,
    buildSpecSha256,
    releaseRequest: {
      artifactKind: "datapack-release-request",
      candidateId: "candidate-10",
      buildSpecSha256,
      sourceSnapshotSetHash: buildSpec.sourceSnapshotSetHash,
      approvedLedgerHash: buildSpec.approvedAliasLedgerHash,
      requestedBy: "data-operator",
      approvedBy: "release-approver",
      approvalId: "approval-10",
      targetChannel: "production",
    },
    strictValidationPassed: true,
    publishAttempted: true,
    remoteValidationPassed: true,
    evaluationAt: "2026-07-15T00:00:00.000Z",
    releaseEvidenceBundle: JSON.parse(releaseEvidenceBundleRaw),
    launchDenominatorReport: JSON.parse(launchReportRaw),
    launchDenominatorReportSha256: createHash("sha256").update(launchReportRaw).digest("hex"),
    nationwideFinalReceipt: receipt,
  });

  assert.equal(decision.outcome, "PUBLISHED_AND_VERIFIED");
  assert.deepEqual(readNationwideFinalReceipt(decision), receipt);
  assert.deepEqual(nationwideFinalReceiptBlockers(receipt, finalLaunchScope, decision), []);

  const identity = {
    gitSha: headSha,
    appVersionName: "1.0.9",
    versionCode: "10009",
    aabSha256: sha("1"),
    aabPayloadSha256: sha("2"),
    bundledDataManifestSha256: sha("0"),
    dataPackManifestSha256: sha("3"),
    dataPackArtifactSha256: sha("4"),
    dataPackFallbackArtifactSha256: sha("5"),
    sourceSnapshotSetHash: receipt.sourceSnapshotSetHash,
    supportContactSetSha256: sha("6"),
    releaseSequence: 11,
    routeContractVersion: "route-map-contract-v1",
    realtimeContractVersion: "realtime-contract-v1",
    launchScopeId: "scope",
    launchScopeSha256: sha("a"),
    nationwideRoadmapScopeId: receipt.nationwideRoadmapScopeId,
    nationwideRoadmapScopeSha256: receipt.nationwideRoadmapScopeSha256,
    nationwideTargetsSha256: receipt.nationwideTargetsSha256,
    launchDenominatorDecision: receipt.launchDenominatorDecision,
    launchDenominatorReportSha256: receipt.launchDenominatorReportSha256,
    nationwideFinalEvidenceBundleSha256: receipt.releaseEvidenceBundleSha256,
    identityLinkageMatrixSha256: sha("b"),
  };
  assert.deepEqual(identityBlockers(identity).map(({ id }) => id), ["missing_backend_identity"]);

  const contract = JSON.parse(
    readFileSync(path.join(repoRoot, "release/product-gates/rc-evidence-manifest-contract.json"), "utf8"),
  );
  for (const field of [
    "nationwideRoadmapScopeId",
    "nationwideRoadmapScopeSha256",
    "nationwideTargetsSha256",
    "launchDenominatorDecision",
    "launchDenominatorReportSha256",
    "nationwideFinalEvidenceBundleSha256",
  ]) {
    assert.ok(contract.requiredRcIdentityFields.includes(field), `${field} must be required`);
  }
});
