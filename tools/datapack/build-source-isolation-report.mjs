#!/usr/bin/env node
// 원천 만료·격리 상태를 한 장의 보고서(JSON)로 만든다.
// - 원장의 head가 만료됐으면 어떤 원천이 언제부터 막혀 있는지, 한시 유예 정책(itx-freshness-grace-policy.json)이
//   활성/만료/해제 중 어느 상태인지, 승격 게이트가 왜 막는지(coverage contract의 freshness·claimGate)를 모은다.
// - 이 보고서는 읽기 전용이다. 격리 해제·승격·정책 변경을 하지 않는다. 유예가 끝난 격리는 fail-closed로 남는다.
//
// 실행: node tools/datapack/build-source-isolation-report.mjs \
//   [--ledger ...] [--grace-policy tools/datapack/itx-freshness-grace-policy.json] \
//   [--coverage-contract tools/datapack/itx-cheongchun-coverage-contract.json] \
//   [--output <report.json>] [--now <ISO date-time>]
import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  evaluateSourceFreshnessWarnings,
} from "./lib/source-freshness-warning.mjs";
import {
  ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH,
  parseItxFreshnessGracePolicy,
} from "./lib/itx-freshness-grace.mjs";

const DEFAULT_LEDGER = "tools/datapack/release/source-snapshots.json";
const DEFAULT_CONTRACT = "tools/datapack/itx-cheongchun-coverage-contract.json";

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]?.replace(/^--/, "");
    const next = argv[index + 1];
    if (next === undefined || /^--[a-zA-Z][\w-]*$/.test(next)) result[key] = true;
    else result[key] = argv[index += 1];
  }
  return result;
}

async function readJsonIfExists(resolvedPath) {
  try {
    await lstat(resolvedPath);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  return JSON.parse(await readFile(resolvedPath, "utf8"));
}

function graceStateOf(policy, nowMillis) {
  const isolation = policy?.activeIsolation ?? null;
  if (!isolation) return { state: "NONE", activeIsolation: null };
  const effectiveFrom = Date.parse(isolation.effectiveFrom);
  const graceUntil = Date.parse(isolation.graceUntil);
  let state = "EXPIRED";
  if (nowMillis >= effectiveFrom && nowMillis < graceUntil) state = "ACTIVE";
  else if (nowMillis < effectiveFrom) state = "NOT_YET_EFFECTIVE";
  return {
    state,
    activeIsolation: {
      incidentId: isolation.incidentId,
      decisionRef: isolation.decisionRef,
      reason: isolation.reason,
      isolatedArtifactId: isolation.isolatedArtifactId,
      isolatedArtifactSha256: isolation.isolatedArtifactSha256,
      isolatedSourceFreshUntil: isolation.isolatedSourceFreshUntil,
      effectiveFrom: isolation.effectiveFrom,
      graceUntil: isolation.graceUntil,
      graceUntilEpochSeconds: Math.floor(graceUntil / 1_000),
      recheckScheduledAt: isolation.recheckScheduledAt,
      quarantinedArtifactIds: isolation.quarantinedArtifactIds,
      manualCleanupProcedure: isolation.manualCleanupProcedure,
    },
  };
}

export async function buildSourceIsolationReport({
  cwd = process.cwd(),
  ledgerPath = DEFAULT_LEDGER,
  gracePolicyPath = ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH,
  coverageContractPath = DEFAULT_CONTRACT,
  now = new Date(),
} = {}) {
  const nowMillis = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMillis)) throw new Error("now must be a valid Date");
  const resolvedLedger = path.resolve(cwd, ledgerPath);
  const ledgerRaw = await readFile(resolvedLedger, "utf8");
  const snapshots = JSON.parse(ledgerRaw);
  const warnings = evaluateSourceFreshnessWarnings({ snapshots, now: nowMillis });
  const gracePolicyRaw = await readJsonIfExists(path.resolve(cwd, gracePolicyPath));
  const gracePolicy = gracePolicyRaw == null ? null : parseItxFreshnessGracePolicy(gracePolicyRaw);
  const contract = await readJsonIfExists(path.resolve(cwd, coverageContractPath));
  const expiredSources = warnings.sources
    .filter(({ expired }) => expired)
    .map(({ sourceId, snapshotId, freshnessExpiresAt, remainingSeconds }) => ({
      sourceId,
      snapshotId,
      freshnessExpiresAt,
      remainingSeconds,
    }));
  const blockingPoints = [];
  if (contract != null) {
    blockingPoints.push({
      consumer: "itx-cheongchun-coverage-contract",
      artifactId: contract.sourceTimetableArtifact?.artifactId ?? null,
      freshness: contract.freshness ?? null,
      claimGate: contract.claimGate ?? null,
    });
  }
  return {
    schemaVersion: 1,
    artifactKind: "source-isolation-report",
    generatedAt: new Date(nowMillis).toISOString(),
    ledger: { path: ledgerPath, sha256: createHash("sha256").update(ledgerRaw).digest("hex") },
    grace: graceStateOf(gracePolicy, nowMillis),
    expiredSources,
    blockingPoints,
    warnings: {
      alert: warnings.alert,
      summary: warnings.summary,
      firing: warnings.sources.filter(({ severity }) => severity !== "none"),
    },
    readOnly: true,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const now = new Date(args.now === undefined ? Date.now() : Date.parse(args.now));
  if (Number.isNaN(now.getTime())) throw new Error("--now must be an ISO date-time");
  const report = await buildSourceIsolationReport({
    cwd: process.cwd(),
    ledgerPath: typeof args.ledger === "string" ? args.ledger : DEFAULT_LEDGER,
    gracePolicyPath: typeof args["grace-policy"] === "string" ? args["grace-policy"] : ITX_FRESHNESS_GRACE_POLICY_RELATIVE_PATH,
    coverageContractPath: typeof args["coverage-contract"] === "string" ? args["coverage-contract"] : DEFAULT_CONTRACT,
    now,
  });
  if (typeof args.output === "string") {
    await writeFile(path.resolve(process.cwd(), args.output), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o644 });
  }
  console.log(
    `source isolation report: grace=${report.grace.state} expiredSources=${report.expiredSources.length} ` +
    `firing=${report.warnings.alert.firingCount}/${report.warnings.summary.total}`,
  );
  return { report, exitCode: 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
