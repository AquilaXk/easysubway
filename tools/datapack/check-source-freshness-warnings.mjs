#!/usr/bin/env node
// 원장(release/source-snapshots.json)의 모든 원천 head에 대해 만료 전 조기 경고를 계산한다.
// 남은 기간 30일 전(notice) → 7일 전(warning) → 1일 전·만료(critical) 단계로 분류하고,
// evidence JSON과 요약을 남긴다. critical이면 종료 코드 1로 실패해 알림 경로가 발화한다.
//
// 실행: node tools/datapack/check-source-freshness-warnings.mjs \
//   [--ledger tools/datapack/release/source-snapshots.json] \
//   [--output <evidence.json>] [--now <ISO date-time>] \
//   [--notice-days 30] [--warning-days 7] [--critical-days 1]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  evaluateSourceFreshnessWarnings,
  tierDefinitionsFromDays,
} from "./lib/source-freshness-warning.mjs";

const DEFAULT_LEDGER = "tools/datapack/release/source-snapshots.json";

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

export async function runSourceFreshnessWarningsCli({
  argv = process.argv.slice(2),
  now = new Date(),
  cwd = process.cwd(),
} = {}) {
  const args = parseWarningArgs(argv);
  const ledgerPath = path.resolve(cwd, typeof args.ledger === "string" ? args.ledger : DEFAULT_LEDGER);
  const snapshots = JSON.parse(await readFile(ledgerPath, "utf8"));
  const tiers = tierDefinitionsFromDays({
    noticeDays: dayOption(args["notice-days"], 30, "--notice-days"),
    warningDays: dayOption(args["warning-days"], 7, "--warning-days"),
    criticalDays: dayOption(args["critical-days"], 1, "--critical-days"),
  });
  const effectiveNow = typeof args.now === "string" ? new Date(Date.parse(args.now)) : now;
  if (!(effectiveNow instanceof Date) || Number.isNaN(effectiveNow.getTime())) {
    throw new Error("--now must be an ISO date-time");
  }
  const evidence = evaluateSourceFreshnessWarnings({ snapshots, now: effectiveNow, tiers });
  const output = { ...evidence, ledger: { path: ledgerPath } };
  if (typeof args.output === "string") {
    await writeFile(path.resolve(cwd, args.output), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o644 });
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
