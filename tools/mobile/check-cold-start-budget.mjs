#!/usr/bin/env node
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const STARTUP_LINE_RE =
  /easySubwayStartup\s+phase=([A-Za-z0-9_.-]+)\s+elapsedMs=([\d.]+)\s+sinceMainMs=([\d.]+)(.*)$/u;
const DETAIL_TOKEN_RE = /([A-Za-z0-9_.-]+)=([A-Za-z0-9_./:-]+)/gu;

function usage() {
  return `Usage:
  node tools/mobile/check-cold-start-budget.mjs verify-policy --policy <path>
  node tools/mobile/check-cold-start-budget.mjs evaluate --policy <path> --csv <path> [--metric <column>] [--output <path>]
  node tools/mobile/check-cold-start-budget.mjs parse-logcat --input <path> [--output <path>]
`;
}

function isPositiveFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

export function validateBudgetPolicy(policy) {
  if (!policy || typeof policy !== "object") {
    throw new Error("Cold-start budget policy must be a JSON object.");
  }
  if (policy.schemaVersion !== 1) {
    throw new Error(`Unsupported schemaVersion: ${policy.schemaVersion}`);
  }
  if (policy.artifactKind !== "mobile-cold-start-budget-v1") {
    throw new Error(`Unexpected artifactKind: ${policy.artifactKind}`);
  }
  const host = policy.hostPipeline;
  if (!host || typeof host !== "object") {
    throw new Error("Missing hostPipeline budget section.");
  }
  if (!Number.isInteger(host.warmupRuns) || host.warmupRuns < 0) {
    throw new Error(`Invalid hostPipeline.warmupRuns: ${host.warmupRuns}`);
  }
  if (!isPositiveInteger(host.sampleCount) || host.sampleCount < 5) {
    throw new Error(`hostPipeline.sampleCount must be an integer >= 5, got ${host.sampleCount}`);
  }
  if (host.aggregation !== "median") {
    throw new Error(`Unsupported hostPipeline.aggregation: ${host.aggregation}`);
  }
  for (const envName of ["local", "ci"]) {
    const envBudget = host[envName];
    if (!envBudget || typeof envBudget !== "object") {
      throw new Error(`Missing hostPipeline.${envName} budget.`);
    }
    if (!isPositiveFiniteNumber(envBudget.totalMedianMaxMs)) {
      throw new Error(`Invalid hostPipeline.${envName}.totalMedianMaxMs`);
    }
    if (!isPositiveFiniteNumber(envBudget.catalogDbMedianMaxMs)) {
      throw new Error(`Invalid hostPipeline.${envName}.catalogDbMedianMaxMs`);
    }
    if (envBudget.catalogDbMedianMaxMs > envBudget.totalMedianMaxMs) {
      throw new Error(`hostPipeline.${envName}.catalogDbMedianMaxMs cannot exceed totalMedianMaxMs`);
    }
  }
  if (host.ci.totalMedianMaxMs < host.local.totalMedianMaxMs) {
    throw new Error("hostPipeline.ci.totalMedianMaxMs must be >= local.totalMedianMaxMs");
  }
  if (host.ci.catalogDbMedianMaxMs < host.local.catalogDbMedianMaxMs) {
    throw new Error("hostPipeline.ci.catalogDbMedianMaxMs must be >= local.catalogDbMedianMaxMs");
  }

  const device = policy.androidDevice;
  if (!device || typeof device !== "object") {
    throw new Error("Missing androidDevice budget section.");
  }
  if (!isPositiveInteger(device.minSamples) || device.minSamples < 5) {
    throw new Error(`androidDevice.minSamples must be an integer >= 5, got ${device.minSamples}`);
  }
  if (!isPositiveInteger(device.defaultIterations) || device.defaultIterations < device.minSamples) {
    throw new Error("androidDevice.defaultIterations must be >= minSamples");
  }
  if (device.aggregation !== "median_and_p95") {
    throw new Error(`Unsupported androidDevice.aggregation: ${device.aggregation}`);
  }
  if (typeof device.metric !== "string" || device.metric.length === 0) {
    throw new Error("androidDevice.metric must be a non-empty column name.");
  }
  if (!isPositiveFiniteNumber(device.firstInfoMedianMaxMs)) {
    throw new Error("Invalid androidDevice.firstInfoMedianMaxMs");
  }
  if (!isPositiveFiniteNumber(device.firstInfoP95MaxMs)) {
    throw new Error("Invalid androidDevice.firstInfoP95MaxMs");
  }
  if (device.firstInfoP95MaxMs < device.firstInfoMedianMaxMs) {
    throw new Error("androidDevice.firstInfoP95MaxMs must be >= firstInfoMedianMaxMs");
  }
  return policy;
}

export function loadBudgetPolicy(policyPath) {
  const raw = readFileSync(policyPath, "utf8");
  const parsed = JSON.parse(raw);
  return validateBudgetPolicy(parsed);
}

export function median(values) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values, q) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((q / 100) * sorted.length) - 1);
  return sorted[index];
}

export function parseColdStartCsv(csvText, columnName) {
  const lines = csvText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) {
    throw new Error("Cold-start CSV must include a header and at least one sample row.");
  }
  const headers = lines[0].split(",").map((cell) => cell.trim());
  const colIndex = headers.indexOf(columnName);
  if (colIndex === -1) {
    throw new Error(`Cold-start CSV missing required column '${columnName}'. Found: ${headers.join(", ")}`);
  }
  const samples = [];
  for (let rowIndex = 1; rowIndex < lines.length; rowIndex += 1) {
    const cells = lines[rowIndex].split(",");
    const raw = (cells[colIndex] ?? "").trim();
    if (raw.length === 0) {
      throw new Error(`Row ${rowIndex} has empty '${columnName}' value.`);
    }
    const numeric = Number(raw);
    if (!Number.isFinite(numeric) || numeric < 0) {
      throw new Error(`Row ${rowIndex} has invalid '${columnName}' value: '${raw}'`);
    }
    samples.push(numeric);
  }
  return samples;
}

export function evaluateColdStartSamples({ policy, samples, metric }) {
  validateBudgetPolicy(policy);
  const device = policy.androidDevice;
  const resolvedMetric = metric || device.metric;
  const violations = [];

  if (!Array.isArray(samples) || samples.length < device.minSamples) {
    violations.push(
      `insufficient_samples: got ${Array.isArray(samples) ? samples.length : 0}, required >= ${device.minSamples}`,
    );
  }
  if (Array.isArray(samples) && samples.some((value) => !Number.isFinite(value) || value < 0)) {
    violations.push("invalid_sample_value: all samples must be finite non-negative numbers");
  }

  const validSamples =
    Array.isArray(samples) && samples.every((value) => Number.isFinite(value) && value >= 0) ? samples : [];
  const p50 = median(validSamples);
  const p95 = percentile(validSamples, 95);
  const min = validSamples.length > 0 ? Math.min(...validSamples) : null;
  const max = validSamples.length > 0 ? Math.max(...validSamples) : null;
  const mean =
    validSamples.length > 0 ? validSamples.reduce((sum, value) => sum + value, 0) / validSamples.length : null;

  if (p50 != null && p50 > device.firstInfoMedianMaxMs) {
    violations.push(
      `median_exceeded: ${resolvedMetric} p50=${p50.toFixed(2)}ms > budget ${device.firstInfoMedianMaxMs}ms`,
    );
  }
  if (p95 != null && p95 > device.firstInfoP95MaxMs) {
    violations.push(
      `p95_exceeded: ${resolvedMetric} p95=${p95.toFixed(2)}ms > budget ${device.firstInfoP95MaxMs}ms`,
    );
  }

  return {
    schemaVersion: 1,
    status: violations.length === 0 ? "PASS" : "FAIL",
    metric: resolvedMetric,
    sampleCount: validSamples.length,
    minRequiredSamples: device.minSamples,
    budget: {
      medianMaxMs: device.firstInfoMedianMaxMs,
      p95MaxMs: device.firstInfoP95MaxMs,
    },
    stats: {
      medianMs: p50 == null ? null : Math.round(p50 * 100) / 100,
      p95Ms: p95 == null ? null : Math.round(p95 * 100) / 100,
      minMs: min == null ? null : Math.round(min * 100) / 100,
      maxMs: max == null ? null : Math.round(max * 100) / 100,
      meanMs: mean == null ? null : Math.round(mean * 100) / 100,
    },
    samples: validSamples,
    violations,
  };
}

export function parseStartupLogcat(logText) {
  const spans = [];
  for (const line of logText.split(/\r?\n/u)) {
    const match = line.match(STARTUP_LINE_RE);
    if (!match) {
      continue;
    }
    const details = {};
    for (const token of match[4].matchAll(DETAIL_TOKEN_RE)) {
      details[token[1]] = token[2];
    }
    spans.push({
      phase: match[1],
      elapsedMs: Number.parseFloat(match[2]),
      sinceMainMs: Number.parseFloat(match[3]),
      details,
    });
  }
  const byPhase = {};
  for (const span of spans) {
    byPhase[span.phase] = span;
  }
  return { spanCount: spans.length, spans, byPhase };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "-h" || command === "--help") {
    return { command: "help", flags: {} };
  }
  const flags = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    const value = rest[index + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new Error(`Invalid flag near '${key ?? ""}'`);
    }
    flags[key.slice(2)] = value;
  }
  return { command, flags };
}

export function runCli(argv) {
  const { command, flags } = parseCliArgs(argv);
  if (command === "help") {
    process.stdout.write(usage());
    return 0;
  }
  if (command === "verify-policy") {
    if (!flags.policy) {
      throw new Error("--policy is required for verify-policy.");
    }
    const policy = loadBudgetPolicy(flags.policy);
    process.stdout.write(
      `PASS cold-start budget policy (${flags.policy}): host local<=${policy.hostPipeline.local.totalMedianMaxMs}ms ci<=${policy.hostPipeline.ci.totalMedianMaxMs}ms, androidDevice median<=${policy.androidDevice.firstInfoMedianMaxMs}ms p95<=${policy.androidDevice.firstInfoP95MaxMs}ms (minSamples=${policy.androidDevice.minSamples})\n`,
    );
    return 0;
  }
  if (command === "evaluate") {
    if (!flags.policy || !flags.csv) {
      throw new Error("--policy and --csv are required for evaluate.");
    }
    const policy = loadBudgetPolicy(flags.policy);
    const metric = flags.metric || policy.androidDevice.metric;
    const csvText = readFileSync(flags.csv, "utf8");
    const samples = parseColdStartCsv(csvText, metric);
    const verdict = evaluateColdStartSamples({ policy, samples, metric });
    const serialized = `${JSON.stringify(verdict, null, 2)}\n`;
    if (flags.output) {
      writeFileSync(flags.output, serialized, "utf8");
    }
    process.stdout.write(
      `${verdict.status} cold-start gate (${verdict.metric}, n=${verdict.sampleCount}): ` +
        `median=${verdict.stats.medianMs}ms (budget<=${verdict.budget.medianMaxMs}ms), ` +
        `p95=${verdict.stats.p95Ms}ms (budget<=${verdict.budget.p95MaxMs}ms)\n`,
    );
    if (verdict.status !== "PASS") {
      for (const violation of verdict.violations) {
        process.stderr.write(`cold-start budget violation: ${violation}\n`);
      }
      return 1;
    }
    return 0;
  }
  if (command === "parse-logcat") {
    if (!flags.input) {
      throw new Error("--input is required for parse-logcat.");
    }
    const parsed = parseStartupLogcat(readFileSync(flags.input, "utf8"));
    const serialized = `${JSON.stringify(parsed, null, 2)}\n`;
    if (flags.output) {
      writeFileSync(flags.output, serialized, "utf8");
    } else {
      process.stdout.write(serialized);
    }
    return 0;
  }
  throw new Error(`Unknown command: ${command}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`check-cold-start-budget: ${error.message}`);
    process.exitCode = 1;
  }
}
