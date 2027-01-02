#!/usr/bin/env node
// 실제 catalog-schema-v1 SQLite(.sqlite / .sqlite.gz) 기준선 대비 후보 행 수 급감(5%)·급증(25%) 및
// 도메인 불변식(Hard Invariant)을 fail-closed로 검증하는 Diff 가드레일 CLI.
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { isMainModule } from "../lib/is-main-module.mjs";
import {
  DEFAULT_MAX_ROW_DROP_RATIO,
  DEFAULT_MAX_ROW_SPIKE_RATIO,
  DEFAULT_MIN_BASELINE_ROWS,
  evaluateCatalogDiffGuardrail,
  evaluateManifestDiffGuardrail,
  profileCatalogPackFile,
} from "./lib/datapack-diff-guardrail.mjs";

const VALUE_FLAGS = new Set([
  "baseline",
  "candidate",
  "candidate-manifest",
  "candidate-root",
  "previous-base-url",
  "previous-manifest",
  "declaration",
  "max-drop-ratio",
  "max-spike-ratio",
  "min-baseline-rows",
  "output",
  "github-output",
]);

const BOOLEAN_FLAGS = new Set([
  "require-baseline-signature",
]);

function parseCliArgs(argv) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token?.startsWith("--")) {
      throw new Error(`invalid argument near ${String(token)}`);
    }
    const name = token.slice(2);
    if (BOOLEAN_FLAGS.has(name)) {
      if (args.has(name)) {
        throw new Error(`duplicate argument: ${token}`);
      }
      args.set(name, "true");
      continue;
    }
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

function safeGithubOutputLine(key, value) {
  const text = String(value ?? "");
  if (text.includes("\n") || text.includes("\r")) {
    throw new Error(`github-output value for ${key} must not contain newlines`);
  }
  return `${key}=${text}`;
}

export async function runDiffGuardrailCli(argv = process.argv.slice(2), { fetchImpl = fetch, signingEnv = process.env } = {}) {
  const args = parseCliArgs(argv);
  const directFlags = ["baseline", "candidate"].filter((name) => args.has(name));
  const manifestFlags = [
    "candidate-manifest",
    "candidate-root",
    "previous-base-url",
    "previous-manifest",
  ].filter((name) => args.has(name));

  if (directFlags.length > 0 && manifestFlags.length > 0) {
    throw new Error("cannot combine direct pack flags (--baseline/--candidate) with manifest flags");
  }

  const declarationPath = args.get("declaration") ?? null;
  const outputPath = args.get("output") ?? null;
  const githubOutputPath = args.get("github-output") ?? null;
  const maxRowDropRatio = optionalNumberArg(args, "max-drop-ratio", DEFAULT_MAX_ROW_DROP_RATIO);
  const maxRowSpikeRatio = optionalNumberArg(args, "max-spike-ratio", DEFAULT_MAX_ROW_SPIKE_RATIO);
  const minBaselineRows = optionalIntegerArg(args, "min-baseline-rows", DEFAULT_MIN_BASELINE_ROWS);

  const declaration = declarationPath
    ? JSON.parse(await readFile(path.resolve(declarationPath), "utf8"))
    : null;

  let report;
  if (manifestFlags.length > 0) {
    const candidateManifestPath = requiredArg(args, "candidate-manifest");
    const candidateRoot = requiredArg(args, "candidate-root");
    const previousBaseUrl = requiredArg(args, "previous-base-url");
    const previousManifestPath = args.get("previous-manifest") ?? null;
    report = await evaluateManifestDiffGuardrail({
      candidateManifestPath,
      candidateRoot,
      previousBaseUrl,
      previousManifestPath,
      declaration,
      maxRowDropRatio,
      maxRowSpikeRatio,
      minBaselineRows,
      fetchImpl,
      requireBaselineSignature: args.has("require-baseline-signature"),
      signingEnv,
    });
  } else {
    const baselinePath = requiredArg(args, "baseline");
    const candidatePath = requiredArg(args, "candidate");
    const [baselineProfile, candidateProfile] = await Promise.all([
      profileCatalogPackFile(baselinePath),
      profileCatalogPackFile(candidatePath),
    ]);
    report = evaluateCatalogDiffGuardrail({
      baselineProfile,
      candidateProfile,
      declaration,
      maxRowDropRatio,
      maxRowSpikeRatio,
      minBaselineRows,
    });
  }

  if (outputPath) {
    const resolvedOutput = path.resolve(outputPath);
    await mkdir(path.dirname(resolvedOutput), { recursive: true });
    await writeFile(resolvedOutput, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (githubOutputPath) {
    await appendFile(
      githubOutputPath,
      `${[
        safeGithubOutputLine("status", report.status),
        safeGithubOutputLine("mode", report.mode),
        safeGithubOutputLine("blocking", report.blocking),
        safeGithubOutputLine("diffSummarySha256", report.diffSummarySha256),
      ].join("\n")}\n`,
      "utf8",
    );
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
        baselineStatus: report.baselineStatus ?? null,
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
