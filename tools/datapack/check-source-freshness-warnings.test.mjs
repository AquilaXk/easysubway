import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const NOW = new Date("2026-12-30T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;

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
