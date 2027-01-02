#!/usr/bin/env node
// 실제 catalog-schema-v1 SQLite(.sqlite / .sqlite.gz) 기준선 대비 후보 행 수 급감(5%)·급증(25%) 및
// 도메인 불변식(Hard Invariant)을 fail-closed로 검증하는 Diff 가드레일 CLI.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { isMainModule } from "../lib/is-main-module.mjs";
import {
  DEFAULT_MAX_ROW_DROP_RATIO,
  DEFAULT_MAX_ROW_SPIKE_RATIO,
  DEFAULT_MIN_BASELINE_ROWS,
  evaluateCatalogDiffGuardrail,
  profileCatalogPackFile,
} from "./lib/datapack-diff-guardrail.mjs";

const VALUE_FLAGS = new Set([
  "baseline",
  "candidate",
  "declaration",
  "max-drop-ratio",
  "max-spike-ratio",
  "min-baseline-rows",
  "output",
]);

function parseCliArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token?.startsWith("--")) {
      throw new Error(`invalid argument near ${String(token)}`);
    }
    const name = token.slice(2);
    if (!VALUE_FLAGS.has(name)) {
      throw new Error(`unknown argument: ${token}`);
    }
    if (args.has(name)) {
      throw new Error(`duplicate argument: ${token}`);
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`missing value for argument: ${token}`);
    }
    args.set(name, value);
    index += 1;
  }
  return args;
}

function requiredArg(args, name) {
  const value = args.get(name);
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`missing required argument: --${name}`);
  }
  return value.trim();
}

function optionalNumberArg(args, name, fallback) {
  if (!args.has(name)) return fallback;
  const parsed = Number(args.get(name));
  if (!Number.isFinite(parsed)) {
    throw new Error(`argument --${name} must be a finite number`);
  }
  return parsed;
}

function optionalIntegerArg(args, name, fallback) {
  if (!args.has(name)) return fallback;
  const parsed = Number(args.get(name));
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`argument --${name} must be an integer`);
  }
  return parsed;
}

export async function runDiffGuardrailCli(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const baselinePath = requiredArg(args, "baseline");
  const candidatePath = requiredArg(args, "candidate");
  const declarationPath = args.get("declaration") ?? null;
  const outputPath = args.get("output") ?? null;
  const maxRowDropRatio = optionalNumberArg(args, "max-drop-ratio", DEFAULT_MAX_ROW_DROP_RATIO);
  const maxRowSpikeRatio = optionalNumberArg(args, "max-spike-ratio", DEFAULT_MAX_ROW_SPIKE_RATIO);
  const minBaselineRows = optionalIntegerArg(args, "min-baseline-rows", DEFAULT_MIN_BASELINE_ROWS);

  const [baselineProfile, candidateProfile] = await Promise.all([
    profileCatalogPackFile(baselinePath),
    profileCatalogPackFile(candidatePath),
  ]);
  const declaration = declarationPath
    ? JSON.parse(await readFile(path.resolve(declarationPath), "utf8"))
    : null;

  const report = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile,
    declaration,
    maxRowDropRatio,
    maxRowSpikeRatio,
    minBaselineRows,
  });

  if (outputPath) {
    const resolvedOutput = path.resolve(outputPath);
    await mkdir(path.dirname(resolvedOutput), { recursive: true });
    await writeFile(resolvedOutput, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

if (isMainModule(import.meta.url)) {
  runDiffGuardrailCli()
    .then((report) => {
      process.stdout.write(`${JSON.stringify({
        status: report.status,
        mode: report.mode,
        blocking: report.blocking,
        reasonCode: report.reasonCode,
        violationCount: report.violations.length,
        diffSummarySha256: report.diffSummarySha256,
        message: report.message,
      })}\n`);
      if (report.blocking) {
        process.stderr.write(`diff guardrail blocked: ${report.message}\n`);
        process.exitCode = 1;
      }
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
