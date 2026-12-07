import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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
} from "./lib/rc-evidence-datapack-binding.mjs";
import {
  normalizeCallbackReconciliationResult,
  normalizeRollbackRescueResult,
  normalizeSourceGateResult,
} from "./lib/rc-evidence-datapack-gates.mjs";
import {
  normalizeArtifactIdentity,
  projectRcEvidenceContract,
  validateCandidateContext,
  validateIssueDag,
} from "./lib/rc-evidence-entries.mjs";
import {
  expectedMismatchBlockers,
  gateStatusBlockers,
  identityBlockers,
  requiredOpenP0Count,
} from "./lib/rc-evidence-blockers.mjs";
import {
  assertComponentCandidateIdentity,
  normalizeCandidateIdentityInteger,
} from "./lib/rc-evidence-system-release.mjs";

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
