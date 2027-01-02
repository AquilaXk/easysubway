#!/usr/bin/env node
// 원장(release/source-snapshots.json)의 모든 원천 head에 대해 만료 전 조기 경고를 계산한다.
// 남은 기간 30일 전(notice) → 7일 전(warning) → 1일 전·만료(critical) 단계로 분류하고,
// evidence JSON과 요약을 남긴다. critical이면 종료 코드 1로 실패해 알림 경로가 발화한다.
// --coverage-contract를 주면 ITX-청춘의 coverage contract가 승인한 ADMITTED 원천 artifact를 원장 head에 합친다.
// 소유자 승인(OWNER_APPROVED) 승격은 게이트 raw capture 원장에 행을 남기지 않으므로, 합치지 않으면 이미 대체된 원장 head로 경고가 발화한다.
//
// 실행: node tools/datapack/check-source-freshness-warnings.mjs \
//   [--ledger tools/datapack/release/source-snapshots.json] \
//   [--coverage-contract tools/datapack/itx-cheongchun-coverage-contract.json] \
//   [--output <evidence.json>] [--github-output <path>] [--now <ISO date-time>] \
//   [--notice-days 30] [--warning-days 7] [--critical-days 1]
// --github-output는 알림 workflow가 읽는 status·severity·firing·summary·details와 유효한 JSON payload를 append한다.
import { createHash, randomUUID } from "node:crypto";
import { appendFile, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  ITX_SOURCE_ID,
  hasCurrentItxPromotionIdentity,
} from "./lib/itx-promotion-authority.mjs";
import {
  buildSourceClassIndex,
  evaluateSourceFreshnessWarnings,
  formatSourceFreshnessPrometheusMetrics,
  tierDefinitionsFromDays,
} from "./lib/source-freshness-warning.mjs";

const DEFAULT_LEDGER = "tools/datapack/release/source-snapshots.json";
const DEFAULT_FRESHNESS_POLICY = path.resolve(
  import.meta.dirname,
  "../../release/product-gates/datapack-freshness-sla.json",
);
const MAX_DETAIL_CHARS = 2_400;

function oneLine(value) {
  return String(value).replace(/[\r\n]+/gu, " ").trim();
}

export function formatSourceFreshnessWarningDetails(evidence) {
  const firing = evidence.sources.filter(({ severity }) => severity !== "none");
  if (firing.length === 0) return "• none";
  const ordered = [
    ...firing.filter(({ severity }) => severity === "critical"),
    ...firing.filter(({ severity }) => severity !== "critical"),
  ];
  const lines = [];
  let chars = 0;
  for (const row of ordered) {
    const line = `• [${oneLine(row.severity)}] ${oneLine(row.sourceId)} — expires ${oneLine(row.freshnessExpiresAt)} ` +
      `(remainingDays=${row.remainingDays}, tier=${oneLine(row.tierId ?? "none")})`;
    if (lines.length > 0 && chars + line.length + 1 > MAX_DETAIL_CHARS) break;
    lines.push(line);
    chars += line.length + 1;
  }
  const omitted = firing.length - lines.length;
  if (omitted > 0) lines.push(`• ... and ${omitted} more source(s); see source freshness warnings evidence`);
  return lines.join("\n");
}

function formatSourceFreshnessWarningSummary(evidence) {
  return `${evidence.summary.notice} notice, ${evidence.summary.warning} warning, ` +
    `${evidence.summary.critical} critical of ${evidence.summary.total} sources`;
}

function githubRunContext(env = process.env) {
  const serverUrl = env.GITHUB_SERVER_URL;
  const repository = env.GITHUB_REPOSITORY ?? "";
  const runId = env.GITHUB_RUN_ID;
  const runUrl = serverUrl && repository && runId
    ? `${serverUrl}/${repository}/actions/runs/${runId}`
    : "";
  return { repository, runUrl };
}

export function buildSourceFreshnessWarningSlackPayload({
  evidence,
  repository = "",
  runUrl = "",
}) {
  const lines = [
    "*EasySubway Source Freshness Warnings*",
    `• status: \`${evidence.alert.status}\``,
    `• severity: \`${evidence.alert.severity}\``,
    `• summary: ${formatSourceFreshnessWarningSummary(evidence)}`,
    formatSourceFreshnessWarningDetails(evidence),
    `• repo: \`${repository}\``,
    `• run: <${runUrl}|GitHub Actions 열기>`,
  ];
  return {
    text: `EasySubway source freshness warning ${evidence.alert.severity}`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: lines.join("\n"),
        },
      },
    ],
  };
}

export function formatSourceFreshnessWarningGithubOutput(evidence, context = githubRunContext()) {
  const payload = buildSourceFreshnessWarningSlackPayload({ evidence, ...context });
  return [
    `status=${evidence.alert.status}`,
    `severity=${evidence.alert.severity}`,
    `firing=${evidence.alert.firingCount}`,
    `summary=${formatSourceFreshnessWarningSummary(evidence)}`,
    "details<<EOF_SOURCE_FRESHNESS_WARNINGS",
    formatSourceFreshnessWarningDetails(evidence),
    "EOF_SOURCE_FRESHNESS_WARNINGS",
    `payload=${JSON.stringify(payload)}`,
  ].join("\n");
}

export function parseWarningArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]?.replace(/^--/, "");
    const next = argv[index + 1];
    if (next === undefined || /^--[a-zA-Z][\w-]*$/.test(next)) result[key] = true;
    else result[key] = argv[index += 1];
  }
  return result;
}

function dayOption(value, fallback, label) {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`${label} must be a non-negative integer`);
  return parsed;
}

const ITX_ARTIFACT_ID = /^itx-cheongchun-source-timetable-\d{17}$/u;
const SHA256 = /^[0-9a-f]{64}$/u;

function invalid(detail) {
  return new Error(`SOURCE_FRESHNESS_WARNING_INVALID: ${detail}`);
}

/**
 * coverage contract가 승인한 ITX-청춘 ADMITTED 원천 artifact를 원장 head로 쓸 행으로 만든다.
 * 계약·artifact 파일·승격 근거가 하나라도 어긋나면 조용히 넘기지 않고 실패한다.
 */
export async function admittedItxSourceHeads({ coverageContractPath, repositoryRoot }) {
  let contract;
  try {
    contract = JSON.parse(await readFile(coverageContractPath, "utf8"));
  } catch (error) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: coverage contract is unreadable", { cause: error });
  }
  const reference = contract?.sourceTimetableArtifact;
  if (reference === null || typeof reference !== "object" || Array.isArray(reference)
    || reference.status !== "ADMITTED" || reference.admissionEligible !== true
    || !hasCurrentItxPromotionIdentity(reference)) {
    throw invalid("coverage contract sourceTimetableArtifact");
  }
  if (typeof reference.artifactId !== "string" || !ITX_ARTIFACT_ID.test(reference.artifactId)
    || typeof reference.sha256 !== "string" || !SHA256.test(reference.sha256)) {
    throw invalid("coverage contract sourceTimetableArtifact identity");
  }
  const artifactRelativePath = `tools/datapack/sources/${reference.artifactId}.json`;
  if (reference.artifactPath !== artifactRelativePath) throw invalid("coverage contract artifactPath");
  let bytes;
  try {
    bytes = await readFile(path.join(repositoryRoot, ...artifactRelativePath.split("/")));
  } catch (error) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: admitted source artifact is unreadable", { cause: error });
  }
  if (createHash("sha256").update(bytes).digest("hex") !== reference.sha256) {
    throw invalid("admitted source artifact sha256");
  }
  let artifact;
  try {
    artifact = JSON.parse(bytes);
  } catch (error) {
    throw new Error("SOURCE_FRESHNESS_WARNING_INVALID: admitted source artifact is malformed", { cause: error });
  }
  if (artifact?.artifactKind !== "itx-cheongchun-source-timetable" || artifact.artifactId !== reference.artifactId
    || artifact.freshUntil !== reference.freshUntil) {
    throw invalid("admitted source artifact identity or freshUntil");
  }
  const retrievedMs = Date.parse(artifact.observedAt ?? "");
  const freshUntilMs = Date.parse(reference.freshUntil ?? "");
  if (!Number.isFinite(retrievedMs) || !Number.isFinite(freshUntilMs)) {
    throw invalid("admitted source artifact observedAt or freshUntil");
  }
  return [{
    sourceId: ITX_SOURCE_ID,
    snapshotId: reference.artifactId,
    retrievedAt: new Date(retrievedMs).toISOString(),
    freshnessExpiresAt: new Date(freshUntilMs).toISOString(),
  }];
}

export async function runSourceFreshnessWarningsCli({
  argv = process.argv.slice(2),
  now = new Date(),
  cwd = process.cwd(),
} = {}) {
  const args = parseWarningArgs(argv);
  const ledgerPath = path.resolve(cwd, typeof args.ledger === "string" ? args.ledger : DEFAULT_LEDGER);
  const ledgerSnapshots = JSON.parse(await readFile(ledgerPath, "utf8"));
  if (!Array.isArray(ledgerSnapshots) || ledgerSnapshots.length === 0) {
    throw invalid("ledger snapshots must be a non-empty array");
  }
  if (Object.hasOwn(args, "coverage-contract") && typeof args["coverage-contract"] !== "string") {
    throw new Error("--coverage-contract must be a path");
  }
  if (Object.hasOwn(args, "freshness-policy") && typeof args["freshness-policy"] !== "string") {
    throw new Error("--freshness-policy must be a path");
  }
  if (Object.hasOwn(args, "prom-output") && typeof args["prom-output"] !== "string") {
    throw new Error("--prom-output must be a path");
  }
  const coverageContractPath = typeof args["coverage-contract"] === "string"
    ? path.resolve(cwd, args["coverage-contract"])
    : null;
  const freshnessPolicyPath = typeof args["freshness-policy"] === "string"
    ? path.resolve(cwd, args["freshness-policy"])
    : DEFAULT_FRESHNESS_POLICY;
  const freshnessPolicy = JSON.parse(await readFile(freshnessPolicyPath, "utf8"));
  const sourceClassIndex = buildSourceClassIndex(freshnessPolicy);
  const snapshots = coverageContractPath === null
    ? ledgerSnapshots
    : [...ledgerSnapshots, ...(await admittedItxSourceHeads({ coverageContractPath, repositoryRoot: cwd }))];
  const tiers = tierDefinitionsFromDays({
    noticeDays: dayOption(args["notice-days"], 30, "--notice-days"),
    warningDays: dayOption(args["warning-days"], 7, "--warning-days"),
    criticalDays: dayOption(args["critical-days"], 1, "--critical-days"),
  });
  const effectiveNow = typeof args.now === "string" ? new Date(Date.parse(args.now)) : now;
  if (!(effectiveNow instanceof Date) || Number.isNaN(effectiveNow.getTime())) {
    throw new Error("--now must be an ISO date-time");
  }
  const evidence = evaluateSourceFreshnessWarnings({
    snapshots,
    now: effectiveNow,
    tiers,
    sourceClassIndex,
  });
  const output = {
    ...evidence,
    ledger: { path: ledgerPath },
    ...(coverageContractPath === null ? {} : { coverageContract: { path: coverageContractPath } }),
  };
  if (typeof args.output === "string") {
    await writeFile(path.resolve(cwd, args.output), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o644 });
  }
  if (typeof args["prom-output"] === "string") {
    const promOutputPath = path.resolve(cwd, args["prom-output"]);
    const promTmpPath = `${promOutputPath}.tmp.${process.pid}.${randomUUID()}`;
    try {
      await writeFile(promTmpPath, formatSourceFreshnessPrometheusMetrics(evidence), { mode: 0o644 });
      await rename(promTmpPath, promOutputPath);
    } catch (error) {
      await unlink(promTmpPath).catch(() => {});
      throw error;
    }
  }
  if (typeof args["github-output"] === "string") {
    await appendFile(
      path.resolve(cwd, args["github-output"]),
      `${formatSourceFreshnessWarningGithubOutput(evidence)}\n`,
      { mode: 0o644 },
    );
  }
  console.log(
    `source freshness warnings: status=${evidence.alert.status} severity=${evidence.alert.severity} ` +
    `firing=${evidence.alert.firingCount}/${evidence.summary.total} ` +
    `notice=${evidence.summary.notice} warning=${evidence.summary.warning} critical=${evidence.summary.critical}`,
  );
  return { evidence, exitCode: evidence.alert.severity === "critical" ? 1 : 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runSourceFreshnessWarningsCli()
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
