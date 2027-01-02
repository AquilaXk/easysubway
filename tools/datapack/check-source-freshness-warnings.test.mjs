import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const NOW = new Date("2026-12-30T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const ITX_ARTIFACT_ID = "itx-cheongchun-source-timetable-20261229000000000";
const ITX_ARTIFACT = {
  artifactKind: "itx-cheongchun-source-timetable",
  artifactId: ITX_ARTIFACT_ID,
  observedAt: "2026-12-29T00:00:00.000Z",
  freshUntil: "2027-02-05T00:00:00+09:00",
};

function snapshot(sourceId, offsetDays) {
  return {
    sourceId,
    snapshotId: `${sourceId}-20261220`,
    retrievedAt: "2026-12-20T00:00:00.000Z",
    freshnessExpiresAt: new Date(NOW.getTime() + offsetDays * DAY_MS).toISOString(),
  };
}

async function runCli(ledger, extraArgs = [], env = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "source-freshness-warnings-"));
  try {
    const ledgerPath = path.join(dir, "ledger.json");
    const outputPath = path.join(dir, "evidence.json");
    const githubOutputPath = path.join(dir, "github-output.txt");
    await writeFile(ledgerPath, JSON.stringify(ledger));
    let error = null;
    try {
      await execFileAsync(process.execPath, [
        "tools/datapack/check-source-freshness-warnings.mjs",
        "--ledger", ledgerPath,
        "--output", outputPath,
        "--github-output", githubOutputPath,
        "--now", NOW.toISOString(),
        ...extraArgs,
      ], { cwd: root, env: { ...process.env, ...env } });
    } catch (failure) {
      error = failure;
    }
    return {
      error,
      evidence: JSON.parse(await readFile(outputPath, "utf8")),
      githubOutput: await readFile(githubOutputPath, "utf8"),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("critical이면 종료 코드 1로 실패하고 GitHub output에 원천명·만료일·남은 기간을 남긴다", async () => {
  const { error, evidence, githubOutput } = await runCli([
    snapshot("expired-source", -1),
    snapshot("warning-source", 3),
    snapshot("notice-source", 20),
    snapshot("fresh-source", 40),
  ]);
  assert.equal(error?.code, 1);
  assert.equal(evidence.alert.status, "FIRING");
  assert.equal(evidence.alert.severity, "critical");
  assert.deepEqual(evidence.summary, { total: 4, none: 1, notice: 1, warning: 1, critical: 1 });
  assert.match(githubOutput, /^status=FIRING$/mu);
  assert.match(githubOutput, /^severity=critical$/mu);
  assert.match(githubOutput, /^firing=3$/mu);
  assert.match(githubOutput, /^summary=1 notice, 1 warning, 1 critical of 4 sources$/mu);
  assert.match(githubOutput, /^details<<EOF_SOURCE_FRESHNESS_WARNINGS$/mu);
  const details = githubOutput.split("details<<EOF_SOURCE_FRESHNESS_WARNINGS\n")[1];
  assert.match(details, /• \[critical\] expired-source — expires 2026-12-29T00:00:00\.000Z \(remainingDays=-1, tier=EXPIRED\)/u);
  assert.match(details, /• \[warning\] warning-source — expires 2027-01-02T00:00:00\.000Z \(remainingDays=3, tier=T_MINUS_7D\)/u);
  assert.ok(details.indexOf("expired-source") < details.indexOf("warning-source"));
  assert.ok(details.indexOf("warning-source") < details.indexOf("notice-source"));
  assert.doesNotMatch(details, /fresh-source/u);
});

test("critical이 없으면 warning·notice에서도 FIRING으로 알리되 종료 코드는 0이다", async () => {
  const { error, evidence, githubOutput } = await runCli([
    snapshot("warning-source", 3),
    snapshot("notice-source", 20),
  ]);
  assert.equal(error, null);
  assert.equal(evidence.alert.status, "FIRING");
  assert.equal(evidence.alert.severity, "warning");
  assert.match(githubOutput, /^status=FIRING$/mu);
  assert.match(githubOutput, /^severity=warning$/mu);
  assert.match(githubOutput, /• \[warning\] warning-source/u);
});

test("경고 대상이 없으면 status OK와 details none을 남긴다", async () => {
  const { error, evidence, githubOutput } = await runCli([snapshot("fresh-source", 40)]);
  assert.equal(error, null);
  assert.equal(evidence.alert.status, "OK");
  assert.equal(evidence.alert.severity, "none");
  assert.match(githubOutput, /^status=OK$/mu);
  assert.match(githubOutput, /^details<<EOF_SOURCE_FRESHNESS_WARNINGS\n• none\nEOF_SOURCE_FRESHNESS_WARNINGS$/mu);
});

async function writeAdmittedItxRepo({ artifactSha256, approvalUrl } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "source-freshness-contract-"));
  const artifactBytes = Buffer.from(`${JSON.stringify(ITX_ARTIFACT, null, 2)}\n`);
  const actualSha256 = createHash("sha256").update(artifactBytes).digest("hex");
  const admittedSha256 = artifactSha256 ?? actualSha256;
  const artifactRelativePath = `tools/datapack/sources/${ITX_ARTIFACT_ID}.json`;
  await mkdir(path.join(dir, "tools/datapack/sources"), { recursive: true });
  await mkdir(path.join(dir, "tools/datapack/release"), { recursive: true });
  await writeFile(path.join(dir, ...artifactRelativePath.split("/")), artifactBytes);
  await writeFile(path.join(dir, "tools/datapack/itx-cheongchun-coverage-contract.json"), JSON.stringify({
    sourceTimetableArtifact: {
      status: "ADMITTED",
      admissionEligible: true,
      artifactId: ITX_ARTIFACT_ID,
      artifactPath: artifactRelativePath,
      sha256: admittedSha256,
      freshUntil: ITX_ARTIFACT.freshUntil,
      promotion: {
        mode: "CURRENT_CANDIDATE_OWNER_APPROVED",
        previousArtifactPath: "tools/datapack/sources/itx-cheongchun-source-timetable-20261217193012194.json",
        previousArtifactSha256: "a".repeat(64),
        approvalUrl: approvalUrl ?? "https://github.com/AquilaXk/easysubway/issues/3059#issuecomment-8281967097",
        approvedArtifactSha256: admittedSha256,
      },
    },
  }));
  await writeFile(path.join(dir, "tools/datapack/release/source-snapshots.json"), JSON.stringify([
    snapshot("itx-cheongchun-source-timetable", -10),
    snapshot("other-source", 40),
  ]));
  return dir;
}

async function runCliInRepo(dir, extraArgs) {
  try {
    await execFileAsync(process.execPath, [
      path.join(root, "tools/datapack/check-source-freshness-warnings.mjs"),
      "--ledger", "tools/datapack/release/source-snapshots.json",
      "--output", "evidence.json",
      "--now", NOW.toISOString(),
      ...extraArgs,
    ], { cwd: dir });
    return { error: null };
  } catch (error) {
    return { error };
  }
}

test("coverage contract가 승인한 ADMITTED ITX artifact를 합치면 만료된 원장 head 대신 artifact freshUntil로 판정한다", async () => {
  const dir = await writeAdmittedItxRepo();
  try {
    const withoutContract = await runCliInRepo(dir, []);
    assert.equal(withoutContract.error?.code, 1);
    const oldEvidence = JSON.parse(await readFile(path.join(dir, "evidence.json"), "utf8"));
    assert.equal(oldEvidence.alert.severity, "critical");
    assert.equal(oldEvidence.sources.find(({ sourceId }) => sourceId === "itx-cheongchun-source-timetable").snapshotId,
      "itx-cheongchun-source-timetable-20261220");

    const withContract = await runCliInRepo(dir, ["--coverage-contract", "tools/datapack/itx-cheongchun-coverage-contract.json"]);
    assert.equal(withContract.error, null);
    const evidence = JSON.parse(await readFile(path.join(dir, "evidence.json"), "utf8"));
    assert.equal(evidence.alert.status, "OK");
    assert.equal(evidence.alert.severity, "none");
    assert.deepEqual(evidence.summary, { total: 2, none: 2, notice: 0, warning: 0, critical: 0 });
    const itx = evidence.sources.find(({ sourceId }) => sourceId === "itx-cheongchun-source-timetable");
    assert.equal(itx.snapshotId, ITX_ARTIFACT_ID);
    assert.equal(itx.freshnessExpiresAt, "2027-02-04T15:00:00.000Z");
    assert.equal(itx.severity, "none");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("승인된 coverage contract artifact의 해시·승인 근거가 어긋나면 경고를 낮추지 않고 실패한다", async () => {
  for (const [label, options, pattern] of [
    ["artifact sha256 mismatch", { artifactSha256: "b".repeat(64) }, /SOURCE_FRESHNESS_WARNING_INVALID: admitted source artifact sha256/u],
    ["approval identity invalid", { approvalUrl: "https://example.com/not-an-approval" }, /SOURCE_FRESHNESS_WARNING_INVALID: coverage contract sourceTimetableArtifact/u],
  ]) {
    const dir = await writeAdmittedItxRepo(options);
    try {
      const { error } = await runCliInRepo(dir, ["--coverage-contract", "tools/datapack/itx-cheongchun-coverage-contract.json"]);
      assert.equal(error?.code, 1, label);
      assert.match(String(error?.stderr), pattern, label);
      await assert.rejects(() => readFile(path.join(dir, "evidence.json")), { code: "ENOENT" }, label);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("GitHub output payload는 줄바꿈과 특수문자를 JSON 문자열로 이스케이프한다", async () => {
  const sourceId = 'quoted-"source"\\path';
  const { githubOutput } = await runCli([
    snapshot(sourceId, 3),
    snapshot("notice-source", 20),
  ], [], {
    GITHUB_REPOSITORY: "AquilaXk/easysubway",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "52789358694",
  });
  const payloadLine = githubOutput.split("\n").find((line) => line.startsWith("payload="));
  assert.ok(payloadLine, "payload github output line");
  assert.doesNotMatch(payloadLine, /\r|\n/u);
  assert.match(payloadLine, /quoted-\\"source\\"\\\\path/u);
  const payload = JSON.parse(payloadLine.slice("payload=".length));
  assert.equal(payload.text, "EasySubway source freshness warning warning");
  assert.equal(payload.blocks.length, 1);
  assert.equal(payload.blocks[0].type, "section");
  assert.equal(payload.blocks[0].text.type, "mrkdwn");
  const body = payload.blocks[0].text.text;
  assert.match(body, /• \[warning\] quoted-"source"\\path — expires /u);
  assert.match(body, /• repo: `AquilaXk\/easysubway`/u);
  assert.match(body, /• run: <https:\/\/github\.com\/AquilaXk\/easysubway\/actions\/runs\/52789358694\|GitHub Actions 열기>/u);
  assert.equal(body.split("\n").filter((line) => line.startsWith("• [")).length, 2);
});

test("--prom-output은 4계층 최소 잔여 시간과 3단계 Soft TTL Prometheus 메트릭을 기록하고 잘못된 정책 경로는 거부한다", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "source-freshness-prom-"));
  try {
    const ledgerPath = path.join(dir, "ledger.json");
    const outputPath = path.join(dir, "evidence.json");
    const promPath = path.join(dir, "freshness.prom");
    await writeFile(ledgerPath, JSON.stringify([
      snapshot("capital-route-topology", 2),
      snapshot("kric-station-convenience-standard", 50),
      snapshot("daejeon-train-timetable", 10),
    ]));
    await execFileAsync(process.execPath, [
      "tools/datapack/check-source-freshness-warnings.mjs",
      "--ledger", ledgerPath,
      "--output", outputPath,
      "--prom-output", promPath,
      "--now", NOW.toISOString(),
    ], { cwd: root });
    const evidence = JSON.parse(await readFile(outputPath, "utf8"));
    assert.equal(evidence.layers.L1_TOPOLOGY_MAP.softTtlStage, "SOFT_EXPIRED");
    assert.equal(evidence.layers.L2_TIMETABLE_CALENDAR.softTtlStage, "FRESH");
    assert.equal(evidence.layers.L3_ACCESSIBILITY_FACILITY.softTtlStage, "FRESH");
    assert.deepEqual(evidence.softTtlSummary, {
      fresh: 2,
      softExpired: 1,
      hardExpired: 0,
      refreshRecommendedCount: 1,
    });
    const promText = await readFile(promPath, "utf8");
    assert.match(
      promText,
      new RegExp(`easysubway_source_freshness_last_evaluated_timestamp_seconds ${Math.floor(NOW.getTime() / 1_000)}`, "u"),
    );
    assert.match(promText, /easysubway_source_layer_min_remaining_seconds\{layer="L1_TOPOLOGY_MAP"\} 172800/u);
    assert.match(promText, /easysubway_source_layer_min_remaining_seconds\{layer="L3_ACCESSIBILITY_FACILITY"\} 4320000/u);
    assert.match(promText, /easysubway_source_soft_ttl_count\{stage="FRESH"\} 2/u);
    assert.match(promText, /easysubway_source_soft_ttl_count\{stage="SOFT_EXPIRED"\} 1/u);
    assert.match(promText, /easysubway_source_soft_ttl_count\{stage="HARD_EXPIRED"\} 0/u);
    const remainingFiles = await readdir(dir);
    assert.equal(remainingFiles.some((name) => name.includes(".tmp.")), false, "atomic prom write must leave no temp files");

    const badPolicy = await execFileAsync(process.execPath, [
      "tools/datapack/check-source-freshness-warnings.mjs",
      "--ledger", ledgerPath,
      "--output", path.join(dir, "bad.json"),
      "--freshness-policy", path.join(dir, "missing-policy.json"),
      "--now", NOW.toISOString(),
    ], { cwd: root }).then(() => null, (err) => err);
    assert.equal(badPolicy?.code, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
