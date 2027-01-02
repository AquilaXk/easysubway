import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { sha256 } from "../lib/hash.mjs";
import {
  COVERAGE_GOLDEN_PATH,
  COVERAGE_INPUT_PATHS,
  GOLDEN_RULES,
  ITX_ALIGNMENT_FIXTURE_PATHS,
  ITX_CONTRACT_PATH,
  ITX_TOPOLOGY_EVIDENCE_PATH,
  MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH,
  computeCoverageGoldenHash,
  evaluateBotCommitScope,
  evaluateGoldenSync,
  isAllowedBotDataPath,
  isBotAuthor,
} from "./guard-bot-golden-sync.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GUARD_SCRIPT = path.join(REPO_ROOT, "tools/ci/guard-bot-golden-sync.mjs");
const GIT = "/usr/bin/git";

function readRepoJson(relativePath) {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, relativePath), "utf8"));
}

function readRepoText(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
}

function makeFixtureState() {
  const inventory = readRepoJson("tools/datapack/source-inventory.json");
  const capitalInput = readRepoJson("tools/datapack/inputs/capital-pilot-production-source-input.json");
  const coverageGolden = readRepoText(COVERAGE_GOLDEN_PATH);
  const itxContract = readRepoJson(ITX_CONTRACT_PATH);
  const itxEvidence = readRepoJson(ITX_TOPOLOGY_EVIDENCE_PATH);
  const stamp = itxContract.sourceTimetableArtifact.artifactId.replace("itx-cheongchun-source-timetable-", "");
  const versionedItxEvidencePath = `tools/datapack/itx-cheongchun-topology-evidence-${stamp}.json`;
  const versionedItxEvidence = readRepoJson(versionedItxEvidencePath);
  const consumerSnapshotsText = readRepoText(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH);

  const files = new Map([
    ["tools/datapack/source-inventory.json", `${JSON.stringify(inventory, null, 2)}\n`],
    ["tools/datapack/inputs/capital-pilot-production-source-input.json", `${JSON.stringify(capitalInput, null, 2)}\n`],
    [COVERAGE_GOLDEN_PATH, coverageGolden],
    [ITX_CONTRACT_PATH, `${JSON.stringify(itxContract, null, 2)}\n`],
    [ITX_TOPOLOGY_EVIDENCE_PATH, `${JSON.stringify(itxEvidence, null, 2)}\n`],
    [versionedItxEvidencePath, `${JSON.stringify(versionedItxEvidence, null, 2)}\n`],
    [MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH, consumerSnapshotsText],
  ]);
  for (const fixturePath of ITX_ALIGNMENT_FIXTURE_PATHS) {
    files.set(fixturePath, readRepoText(fixturePath));
  }
  for (const line of consumerSnapshotsText.trim().split("\n")) {
    const [, , rel] = /^([0-9a-f]{64})  (.+)$/u.exec(line);
    files.set(rel, readFileSync(path.join(REPO_ROOT, rel)));
  }
  return {
    files,
    inventory,
    capitalInput,
    itxContract,
    itxEvidence,
    stamp,
    versionedItxEvidencePath,
  };
}

function makeReader(map) {
  return {
    readText(relativePath) {
      if (!map.has(relativePath)) return null;
      const value = map.get(relativePath);
      return Buffer.isBuffer(value) ? value.toString("utf8") : value;
    },
    readBytes(relativePath) {
      if (!map.has(relativePath)) return null;
      const value = map.get(relativePath);
      return Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
    },
  };
}

function writeFilesToDir(dir, fileMap) {
  for (const [relativePath, content] of fileMap.entries()) {
    const fullPath = path.join(dir, relativePath);
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content);
  }
}

function git(cwd, args, envOverrides = {}) {
  return execFileSync(GIT, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Developer",
      GIT_AUTHOR_EMAIL: "dev@example.invalid",
      GIT_COMMITTER_NAME: "Developer",
      GIT_COMMITTER_EMAIL: "dev@example.invalid",
      ...envOverrides,
    },
  }).trim();
}

const BOT_GIT_ENV = {
  GIT_AUTHOR_NAME: "github-actions[bot]",
  GIT_AUTHOR_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
  GIT_COMMITTER_NAME: "github-actions[bot]",
  GIT_COMMITTER_EMAIL: "41898282+github-actions[bot]@users.noreply.github.com",
};

function distinctIsoDates(currentDate, count = 1) {
  const parsed = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(String(currentDate ?? ""));
  const baseMs = parsed
    ? Date.UTC(Number(parsed[1]), Number(parsed[2]) - 1, Number(parsed[3]))
    : Date.UTC(2026, 0, 1);
  const dates = [];
  for (let offset = 1; dates.length < count; offset += 1) {
    const candidate = new Date(baseMs + offset * 86_400_000).toISOString().slice(0, 10);
    if (candidate !== currentDate) dates.push(candidate);
  }
  return dates;
}

test("GOLDEN_RULES covers coverage, ITX topology evidence, and mobile consumer snapshots", () => {
  assert.deepEqual(
    GOLDEN_RULES.map((rule) => rule.id),
    ["official-source-coverage", "itx-topology-evidence", "mobile-consumer-snapshots"],
  );
  assert.deepEqual([...COVERAGE_INPUT_PATHS], [
    "tools/datapack/source-inventory.json",
    "tools/datapack/inputs/capital-pilot-production-source-input.json",
  ]);
  assert.equal(COVERAGE_GOLDEN_PATH, "tools/datapack/testdata/official-source-coverage.sha256");
  assert.equal(ITX_CONTRACT_PATH, "tools/datapack/itx-cheongchun-coverage-contract.json");
  assert.equal(ITX_TOPOLOGY_EVIDENCE_PATH, "tools/datapack/itx-cheongchun-topology-evidence.json");
  assert.equal(ITX_ALIGNMENT_FIXTURE_PATHS.length, 5);
  assert.equal(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH, "contracts/mobile/consumer-snapshots.sha256");
});

test("isBotAuthor detects GitHub Actions bot commits and excludes humans", () => {
  assert.equal(
    isBotAuthor({ name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" }),
    true,
  );
  assert.equal(isBotAuthor({ name: "easysubway-release-chain[bot]", email: "bot@example.invalid" }), true);
  assert.equal(isBotAuthor({ name: "Developer", email: "dev@example.invalid" }), false);
  assert.equal(isBotAuthor({ name: "아퀼라", email: "aquila@example.invalid" }), false);
});

test("isAllowedBotDataPath allows only data/golden outputs and rejects code, workflows, tests, and traversal", () => {
  const allowed = [
    "tools/datapack/source-inventory.json",
    "tools/datapack/source-governance-policy.json",
    "tools/datapack/inputs/capital-pilot-production-source-input.json",
    "tools/datapack/testdata/official-source-coverage.sha256",
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/release/capital-production-canonical-pack.json",
    "tools/datapack/release/capital-production-reviewed-pack.json",
    "tools/datapack/release/capital-topology-reverification-20261219.json",
    "tools/datapack/release/current-busan-transfer-metrics.json",
    "tools/datapack/release/candidate-build-spec.json",
    "tools/datapack/release/nationwide-official-stop-times.json.gz",
    "tools/datapack/reports/nationwide-requirement-ownership-ledger.json",
    "tools/datapack/sources/seoul-metro-accessibility-20261219T082332844Z.json",
    "tools/datapack/itx-cheongchun-coverage-contract.json",
    "tools/datapack/itx-cheongchun-topology-evidence.json",
    "tools/datapack/itx-cheongchun-topology-evidence-20261217193012194.json",
    "tools/route-map/route-map-defs/seoul-alignment-fixture.json",
    "release/product-gates/production-datapack-scope.json",
    "release/product-gates/route-edge-evaluation-policy.json",
    "infra/gitops/base/journey-runtime-configmap.yaml",
    "infra/gitops/base/kustomization.yaml",
  ];
  for (const relativePath of allowed) {
    assert.equal(isAllowedBotDataPath(relativePath), true, `expected allowed: ${relativePath}`);
  }

  const forbidden = [
    ".github/workflows/ci.yml",
    "tools/ci/guard-bot-golden-sync.mjs",
    "tools/datapack/lib/official-source-coverage-modules.test.mjs",
    "tools/datapack/refresh-coverage-golden.mjs",
    "tools/datapack/testdata/other.sha256",
    "tools/datapack/release/candidate-diff-guardrail-declaration.json",
    "tools/datapack/release/candidate-journey-golden-diff-declaration.json",
    "release/product-gates/datapack-freshness-sla.json",
    "tools/datapack/sources/nested/file.json",
    "tools/datapack/sources/../source-inventory.json",
    "tools/datapack/sources/script.mjs",
    "apps/mobile/lib/main.dart",
    "backend/build.gradle",
    "infra/gitops/base/deployment.yaml",
    "infra/gitops/overlays/secret.yaml",
    "/etc/passwd",
    "",
  ];
  for (const relativePath of forbidden) {
    assert.equal(isAllowedBotDataPath(relativePath), false, `expected forbidden: ${relativePath}`);
  }
});

test("coverage golden co-update passes when pilot data and golden both update", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextInventory = structuredClone(base.inventory);
  const molit = nextInventory.sources.find((s) => s.id === "molit-urban-rail-full-route");
  [molit.observedDataUpdatedAt] = distinctIsoDates(molit.observedDataUpdatedAt, 1);
  const nextDigest = computeCoverageGoldenHash(nextInventory, base.capitalInput);
  headFiles.set("tools/datapack/source-inventory.json", `${JSON.stringify(nextInventory, null, 2)}\n`);
  headFiles.set(COVERAGE_GOLDEN_PATH, `${nextDigest}\n`);

  const violations = evaluateGoldenSync({
    changedPaths: ["tools/datapack/source-inventory.json", COVERAGE_GOLDEN_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.deepEqual(violations, []);
});

test("coverage golden fails with GOLDEN_MISSING_COUPDATE when pilot data changes without golden update", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextInventory = structuredClone(base.inventory);
  const molit = nextInventory.sources.find((s) => s.id === "molit-urban-rail-full-route");
  [molit.observedDataUpdatedAt] = distinctIsoDates(molit.observedDataUpdatedAt, 1);
  headFiles.set("tools/datapack/source-inventory.json", `${JSON.stringify(nextInventory, null, 2)}\n`);

  const violations = evaluateGoldenSync({
    changedPaths: ["tools/datapack/source-inventory.json"],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, "GOLDEN_MISSING_COUPDATE");
  assert.equal(violations[0].rule, "official-source-coverage");
  assert.equal(violations[0].goldenPath, COVERAGE_GOLDEN_PATH);
});

test("coverage golden fails with GOLDEN_STALE when golden is touched with wrong digest", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextInventory = structuredClone(base.inventory);
  const molit = nextInventory.sources.find((s) => s.id === "molit-urban-rail-full-route");
  [molit.observedDataUpdatedAt] = distinctIsoDates(molit.observedDataUpdatedAt, 1);
  headFiles.set("tools/datapack/source-inventory.json", `${JSON.stringify(nextInventory, null, 2)}\n`);
  headFiles.set(COVERAGE_GOLDEN_PATH, `${"0".repeat(64)}\n`);

  const violations = evaluateGoldenSync({
    changedPaths: ["tools/datapack/source-inventory.json", COVERAGE_GOLDEN_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, "GOLDEN_STALE");
  assert.equal(violations[0].goldenPath, COVERAGE_GOLDEN_PATH);
});

test("coverage golden passes when unrelated source-inventory entry changes without affecting fixture hash", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextInventory = structuredClone(base.inventory);
  const busan = nextInventory.sources.find((s) => s.id === "busan-transportation-route-topology");
  [busan.observedDataUpdatedAt] = distinctIsoDates(busan.observedDataUpdatedAt, 1);
  headFiles.set("tools/datapack/source-inventory.json", `${JSON.stringify(nextInventory, null, 2)}\n`);

  const violations = evaluateGoldenSync({
    changedPaths: ["tools/datapack/source-inventory.json"],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.deepEqual(violations, []);
});

test("coverage golden fails with GOLDEN_INVALID on malformed digest file", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  headFiles.set(COVERAGE_GOLDEN_PATH, "not-a-sha256\n");

  const violations = evaluateGoldenSync({
    changedPaths: [COVERAGE_GOLDEN_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: false,
    isBotCommit: false,
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, "GOLDEN_INVALID");
});

test("ITX topology evidence co-update passes when contract, evidence, versioned evidence, and alignment fixtures update together", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextStamp = "20261220120000000";
  const nextArtifactId = `itx-cheongchun-source-timetable-${nextStamp}`;
  const nextSha = "a".repeat(64);
  const nextCompletenessSha = "b".repeat(64);
  const nextFreshUntil = "2026-12-24T00:00:00+09:00";

  const nextContract = structuredClone(base.itxContract);
  nextContract.sourceTimetableArtifact.artifactId = nextArtifactId;
  nextContract.sourceTimetableArtifact.sha256 = nextSha;
  nextContract.sourceTimetableArtifact.completenessEvidenceSha256 = nextCompletenessSha;
  nextContract.sourceTimetableArtifact.freshUntil = nextFreshUntil;

  const nextEvidence = structuredClone(base.itxEvidence);
  nextEvidence.sourceArtifact.id = nextArtifactId;
  nextEvidence.sourceArtifact.sha256 = nextSha;
  nextEvidence.sourceArtifact.completenessEvidenceSha256 = nextCompletenessSha;
  nextEvidence.sourceArtifact.freshUntil = nextFreshUntil;

  const nextVersionedPath = `tools/datapack/itx-cheongchun-topology-evidence-${nextStamp}.json`;
  headFiles.set(ITX_CONTRACT_PATH, `${JSON.stringify(nextContract, null, 2)}\n`);
  headFiles.set(ITX_TOPOLOGY_EVIDENCE_PATH, `${JSON.stringify(nextEvidence, null, 2)}\n`);
  headFiles.set(nextVersionedPath, `${JSON.stringify(nextEvidence, null, 2)}\n`);

  const changedPaths = [
    ITX_CONTRACT_PATH,
    ITX_TOPOLOGY_EVIDENCE_PATH,
    nextVersionedPath,
    ...ITX_ALIGNMENT_FIXTURE_PATHS,
  ];
  const violations = evaluateGoldenSync({
    changedPaths,
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.deepEqual(violations, []);
});

test("ITX topology evidence fails with GOLDEN_MISSING_COUPDATE when contract changes without evidence update", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const nextStamp = "20261220120000000";
  const nextContract = structuredClone(base.itxContract);
  nextContract.sourceTimetableArtifact.artifactId = `itx-cheongchun-source-timetable-${nextStamp}`;
  nextContract.sourceTimetableArtifact.sha256 = "a".repeat(64);
  headFiles.set(ITX_CONTRACT_PATH, `${JSON.stringify(nextContract, null, 2)}\n`);

  const violations = evaluateGoldenSync({
    changedPaths: [ITX_CONTRACT_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  const missingGoldens = violations
    .filter((v) => v.code === "GOLDEN_MISSING_COUPDATE" && v.rule === "itx-topology-evidence")
    .map((v) => v.goldenPath);
  assert.ok(missingGoldens.includes(ITX_TOPOLOGY_EVIDENCE_PATH));
  assert.ok(missingGoldens.includes(`tools/datapack/itx-cheongchun-topology-evidence-${nextStamp}.json`));
  for (const alignmentPath of ITX_ALIGNMENT_FIXTURE_PATHS) {
    assert.ok(missingGoldens.includes(alignmentPath), `expected missing: ${alignmentPath}`);
  }
});

test("ITX topology evidence rollback to an already-committed immutable versioned evidence file passes when evidence and alignment fixtures co-update", () => {
  const base = makeFixtureState();
  const priorStamp = "20261213110952305";
  const priorArtifactId = `itx-cheongchun-source-timetable-${priorStamp}`;
  const priorSha = "c".repeat(64);
  const priorCompletenessSha = "d".repeat(64);
  const priorFreshUntil = "2026-12-20T00:00:00+09:00";
  const priorVersionedPath = `tools/datapack/itx-cheongchun-topology-evidence-${priorStamp}.json`;

  const priorEvidence = structuredClone(base.itxEvidence);
  priorEvidence.sourceArtifact.id = priorArtifactId;
  priorEvidence.sourceArtifact.sha256 = priorSha;
  priorEvidence.sourceArtifact.completenessEvidenceSha256 = priorCompletenessSha;
  priorEvidence.sourceArtifact.freshUntil = priorFreshUntil;
  const priorEvidenceText = `${JSON.stringify(priorEvidence, null, 2)}\n`;
  base.files.set(priorVersionedPath, priorEvidenceText);

  const headFiles = new Map(base.files);
  const rolledBackContract = structuredClone(base.itxContract);
  rolledBackContract.sourceTimetableArtifact.artifactId = priorArtifactId;
  rolledBackContract.sourceTimetableArtifact.sha256 = priorSha;
  rolledBackContract.sourceTimetableArtifact.completenessEvidenceSha256 = priorCompletenessSha;
  rolledBackContract.sourceTimetableArtifact.freshUntil = priorFreshUntil;
  headFiles.set(ITX_CONTRACT_PATH, `${JSON.stringify(rolledBackContract, null, 2)}\n`);
  headFiles.set(ITX_TOPOLOGY_EVIDENCE_PATH, priorEvidenceText);

  const changedPaths = [
    ITX_CONTRACT_PATH,
    ITX_TOPOLOGY_EVIDENCE_PATH,
    ...ITX_ALIGNMENT_FIXTURE_PATHS,
  ];
  const violations = evaluateGoldenSync({
    changedPaths,
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: false,
  });
  assert.deepEqual(violations, []);

  // Even on rollback, omitting ITX_TOPOLOGY_EVIDENCE_PATH still fails fail-closed.
  const withoutEvidence = evaluateGoldenSync({
    changedPaths: [ITX_CONTRACT_PATH, ...ITX_ALIGNMENT_FIXTURE_PATHS],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: false,
  });
  assert.ok(withoutEvidence.some((v) => v.code === "GOLDEN_MISSING_COUPDATE" && v.goldenPath === ITX_TOPOLOGY_EVIDENCE_PATH));
});

test("mobile consumer snapshots golden fails when a fixture changes without updating consumer-snapshots.sha256", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const targetFixture = "apps/mobile/test/fixtures/contracts/api/report-status.ok.json";
  headFiles.set(targetFixture, Buffer.from(`${base.files.get(targetFixture).toString("utf8")}\n`));

  const violations = evaluateGoldenSync({
    changedPaths: [targetFixture],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: false,
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, "GOLDEN_MISSING_COUPDATE");
  assert.equal(violations[0].rule, "mobile-consumer-snapshots");
  assert.equal(violations[0].goldenPath, MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH);

  // Co-updating the golden with the new sha256 makes it pass.
  const nextBytes = headFiles.get(targetFixture);
  const nextHash = sha256(nextBytes);
  const updatedManifest = base.files
    .get(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH)
    .split("\n")
    .map((line) => (line.endsWith(`  ${targetFixture}`) ? `${nextHash}  ${targetFixture}` : line))
    .join("\n");
  headFiles.set(MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH, updatedManifest);

  const afterCoUpdate = evaluateGoldenSync({
    changedPaths: [targetFixture, MOBILE_CONSUMER_SNAPSHOTS_GOLDEN_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: false,
  });
  assert.deepEqual(afterCoUpdate, []);
});

test("evaluateBotCommitScope rejects out-of-scope paths for bot commits but allows human commits", () => {
  const botViolations = evaluateBotCommitScope({
    author: { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" },
    changedPaths: [
      "tools/datapack/source-inventory.json",
      COVERAGE_GOLDEN_PATH,
      "tools/datapack/lib/official-source-coverage-modules.test.mjs",
    ],
  });
  assert.equal(botViolations.length, 1);
  assert.equal(botViolations[0].code, "BOT_OUTSIDE_ALLOWED_PATHS");
  assert.deepEqual(botViolations[0].paths, ["tools/datapack/lib/official-source-coverage-modules.test.mjs"]);

  const humanViolations = evaluateBotCommitScope({
    author: { name: "Developer", email: "dev@example.invalid" },
    changedPaths: [
      "tools/datapack/source-inventory.json",
      COVERAGE_GOLDEN_PATH,
      "tools/datapack/lib/official-source-coverage-modules.test.mjs",
    ],
  });
  assert.deepEqual(humanViolations, []);
});

test("bot commit modifying coverage golden without digest change fails with BOT_UNEXPECTED_GOLDEN_CHANGE", () => {
  const base = makeFixtureState();
  const headFiles = new Map(base.files);
  const violations = evaluateGoldenSync({
    changedPaths: [COVERAGE_GOLDEN_PATH],
    baseReader: makeReader(base.files),
    headReader: makeReader(headFiles),
    hasBase: true,
    isBotCommit: true,
  });
  assert.equal(violations.length, 1);
  assert.equal(violations[0].code, "BOT_UNEXPECTED_GOLDEN_CHANGE");
});

test("CLI rejects unsafe git refs starting with hyphen (fail-closed)", () => {
  const rejected = spawnSync(
    process.execPath,
    [GUARD_SCRIPT, "--base-ref", "--upload-pack=evil", "--head-ref", "HEAD"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /Missing value for --base-ref|INVALID_GIT_REF/);
});

test("distinctIsoDates produces distinct valid dates regardless of current observedDataUpdatedAt", () => {
  const liveInventory = readRepoJson("tools/datapack/source-inventory.json");
  const liveMolitDate = liveInventory.sources.find((s) => s.id === "molit-urban-rail-full-route")?.observedDataUpdatedAt;
  for (const current of ["2026-12-25", "2026-12-26", "2026-12-31", liveMolitDate]) {
    const [first, second] = distinctIsoDates(current, 2);
    assert.match(first, /^\d{4}-\d{2}-\d{2}$/u);
    assert.match(second, /^\d{4}-\d{2}-\d{2}$/u);
    assert.notEqual(first, current);
    assert.notEqual(second, current);
    assert.notEqual(first, second);
  }
});

test("CLI enforces golden co-update, bot scope, and per-commit bot checks on a real git repository", () => {
  const tempRepo = mkdtempSync(path.join(os.tmpdir(), "guard-bot-golden-sync-"));
  try {
    const fixture = makeFixtureState();
    writeFilesToDir(tempRepo, fixture.files);
    git(tempRepo, ["init", "-q"]);
    git(tempRepo, ["add", "."]);
    git(tempRepo, ["commit", "-q", "-m", "chore: initial data snapshot"]);
    const baseSha = git(tempRepo, ["rev-parse", "HEAD"]);

    // 1. Valid bot commit: pilot data + golden co-updated
    const inv1 = structuredClone(fixture.inventory);
    const molit1 = inv1.sources.find((s) => s.id === "molit-urban-rail-full-route");
    const [nextDate1, nextDate2] = distinctIsoDates(molit1.observedDataUpdatedAt, 2);
    molit1.observedDataUpdatedAt = nextDate1;
    const hash1 = computeCoverageGoldenHash(inv1, fixture.capitalInput);
    writeFileSync(path.join(tempRepo, "tools/datapack/source-inventory.json"), `${JSON.stringify(inv1, null, 2)}\n`);
    writeFileSync(path.join(tempRepo, COVERAGE_GOLDEN_PATH), `${hash1}\n`);
    git(tempRepo, ["add", "tools/datapack/source-inventory.json", COVERAGE_GOLDEN_PATH]);
    git(tempRepo, ["commit", "-q", "-m", "chore(data): update molit and golden"], BOT_GIT_ENV);
    const goodBotSha = git(tempRepo, ["rev-parse", "HEAD"]);

    const passRun = spawnSync(
      process.execPath,
      [GUARD_SCRIPT, "--repo-root", tempRepo, "--base-ref", baseSha, "--head-ref", goodBotSha],
      { encoding: "utf8" },
    );
    assert.equal(passRun.status, 0, `${passRun.stdout}\n${passRun.stderr}`);

    // 2. Bad bot commit: pilot data changes WITHOUT golden update
    const inv2 = structuredClone(inv1);
    inv2.sources.find((s) => s.id === "molit-urban-rail-full-route").observedDataUpdatedAt = nextDate2;
    writeFileSync(path.join(tempRepo, "tools/datapack/source-inventory.json"), `${JSON.stringify(inv2, null, 2)}\n`);
    git(tempRepo, ["add", "tools/datapack/source-inventory.json"]);
    git(tempRepo, ["commit", "-q", "-m", "chore(data): update molit without golden"], BOT_GIT_ENV);
    const missingGoldenSha = git(tempRepo, ["rev-parse", "HEAD"]);

    const failMissing = spawnSync(
      process.execPath,
      [GUARD_SCRIPT, "--repo-root", tempRepo, "--base-ref", goodBotSha, "--head-ref", missingGoldenSha],
      { encoding: "utf8" },
    );
    assert.equal(failMissing.status, 1);
    assert.match(failMissing.stderr, /GOLDEN_MISSING_COUPDATE/);

    // 3. Even if a second bot commit fixes the golden in the same push range, per-commit guard still catches commit 2
    const hash2 = computeCoverageGoldenHash(inv2, fixture.capitalInput);
    writeFileSync(path.join(tempRepo, COVERAGE_GOLDEN_PATH), `${hash2}\n`);
    git(tempRepo, ["add", COVERAGE_GOLDEN_PATH]);
    git(tempRepo, ["commit", "-q", "-m", "chore(data): belated golden update"], BOT_GIT_ENV);
    const belatedFixSha = git(tempRepo, ["rev-parse", "HEAD"]);

    const failMultiCommit = spawnSync(
      process.execPath,
      [GUARD_SCRIPT, "--repo-root", tempRepo, "--base-ref", goodBotSha, "--head-ref", belatedFixSha],
      { encoding: "utf8" },
    );
    assert.equal(failMultiCommit.status, 1);
    assert.match(failMultiCommit.stderr, /GOLDEN_MISSING_COUPDATE/);

    // 4. Bot commit modifying a forbidden code path outside data/golden scope
    mkdirSync(path.join(tempRepo, ".github/workflows"), { recursive: true });
    writeFileSync(path.join(tempRepo, ".github/workflows/ci.yml"), "name: tampered\n");
    git(tempRepo, ["add", ".github/workflows/ci.yml"]);
    git(tempRepo, ["commit", "-q", "-m", "chore(data): bot touches workflow"], BOT_GIT_ENV);
    const forbiddenPathSha = git(tempRepo, ["rev-parse", "HEAD"]);

    const failScope = spawnSync(
      process.execPath,
      [GUARD_SCRIPT, "--repo-root", tempRepo, "--base-ref", belatedFixSha, "--head-ref", forbiddenPathSha],
      { encoding: "utf8" },
    );
    assert.equal(failScope.status, 1);
    assert.match(failScope.stderr, /BOT_OUTSIDE_ALLOWED_PATHS/);
    assert.match(failScope.stderr, /\.github\/workflows\/ci\.yml/);
  } finally {
    rmSync(tempRepo, { recursive: true, force: true });
  }
});

test("CLI --current-only passes on the current repository checkout", () => {
  const result = spawnSync(process.execPath, [GUARD_SCRIPT, "--current-only"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /bot golden sync guard passed/i);
});

test("ci.yml wires guard-bot-golden-sync.mjs and its test into Repository CI", () => {
  const workflow = readRepoText(".github/workflows/ci.yml");
  assert.match(workflow, /tools\/ci\/guard-bot-golden-sync\.test\.mjs/);
  assert.match(
    workflow,
    /Repository CI \/ Guard bot data golden sync[\s\S]{0,1200}node tools\/ci\/guard-bot-golden-sync\.mjs --base-ref "\$\{PR_BASE_SHA\}" --head-ref HEAD[\s\S]{0,600}node tools\/ci\/guard-bot-golden-sync\.mjs --base-ref "\$\{BEFORE_SHA\}" --head-ref HEAD[\s\S]{0,400}node tools\/ci\/guard-bot-golden-sync\.mjs --current-only/,
  );
});

test("ci.yml uses ref-scoped concurrency with cancel-in-progress to prevent runner contention", () => {
  const workflow = readRepoText(".github/workflows/ci.yml");
  assert.match(
    workflow,
    /^concurrency:\n  group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n  cancel-in-progress: true$/m,
  );
});
