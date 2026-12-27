#!/usr/bin/env node
// .github/workflows/datapack-release-candidate-chain.yml의 on.push.paths 블록을
// tools/datapack/lib/candidate-bound-paths.mjs 단일 원천과 동기화·검증한다.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  CANDIDATE_BOUND_PATHS,
  CANDIDATE_BOUND_PREFIXES,
  CANDIDATE_BOUND_TRIGGER_PATTERNS,
  validateCandidateBoundTriggerCoverage,
} from "../datapack/lib/candidate-bound-paths.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const CANDIDATE_CHAIN_WORKFLOW_RELATIVE_PATH = ".github/workflows/datapack-release-candidate-chain.yml";

const TRIGGER_BLOCK_PATTERN = /^(on:\n  push:\n    branches: \[main\]\n(?:    # [^\n]*\n)+    paths:\n)((?:      - [^\n]+\n)+)/mu;

export function extractWorkflowTriggerPaths(workflowText) {
  const match = TRIGGER_BLOCK_PATTERN.exec(workflowText);
  if (!match) {
    throw new Error("CANDIDATE_TRIGGER_PATHS_BLOCK_MISSING: on.push.paths block was not found");
  }
  const paths = match[2].trimEnd().split("\n").map((line) => line.replace(/^      - /u, ""));
  return { match, paths };
}

export function renderWorkflowWithTriggerPaths(workflowText, expectedPatterns = CANDIDATE_BOUND_TRIGGER_PATTERNS) {
  const { match } = extractWorkflowTriggerPaths(workflowText);
  const renderedList = `${expectedPatterns.map((pattern) => `      - ${pattern}`).join("\n")}\n`;
  return workflowText.replace(TRIGGER_BLOCK_PATTERN, `${match[1]}${renderedList}`);
}

export function syncCandidateChainTriggerPaths({
  repositoryRoot = REPOSITORY_ROOT,
  workflowRelativePath = CANDIDATE_CHAIN_WORKFLOW_RELATIVE_PATH,
  boundPaths = CANDIDATE_BOUND_PATHS,
  prefixes = CANDIDATE_BOUND_PREFIXES,
  expectedPatterns = CANDIDATE_BOUND_TRIGGER_PATTERNS,
  check = false,
} = {}) {
  const coverage = validateCandidateBoundTriggerCoverage(boundPaths, expectedPatterns, prefixes);
  if (!coverage.ok) {
    throw new Error(
      `CANDIDATE_TRIGGER_COVERAGE_INVALID: volatile=${coverage.volatilePatterns.join(",") || "none"} uncovered=${coverage.uncoveredPaths.join(",") || "none"} missingPrefixes=${coverage.missingPrefixes.join(",") || "none"}`,
    );
  }
  const workflowPath = path.resolve(repositoryRoot, workflowRelativePath);
  const currentText = readFileSync(workflowPath, "utf8");
  const { paths: actualPatterns } = extractWorkflowTriggerPaths(currentText);
  const actualCoverage = validateCandidateBoundTriggerCoverage(boundPaths, actualPatterns, prefixes);
  const inSync =
    actualCoverage.ok
    && actualPatterns.length === expectedPatterns.length
    && actualPatterns.every((value, index) => value === expectedPatterns[index]);

  if (inSync) {
    return { ok: true, updated: false, workflowPath, actualPatterns, expectedPatterns: [...expectedPatterns] };
  }

  if (check) {
    const missing = expectedPatterns.filter((pattern) => !actualPatterns.includes(pattern));
    const extra = actualPatterns.filter((pattern) => !expectedPatterns.includes(pattern));
    return {
      ok: false,
      updated: false,
      workflowPath,
      actualPatterns,
      expectedPatterns: [...expectedPatterns],
      missing,
      extra,
      volatilePatterns: actualCoverage.volatilePatterns,
      uncoveredPaths: actualCoverage.uncoveredPaths,
    };
  }

  const nextText = renderWorkflowWithTriggerPaths(currentText, expectedPatterns);
  writeFileSync(workflowPath, nextText, "utf8");
  return {
    ok: true,
    updated: true,
    workflowPath,
    actualPatterns: [...expectedPatterns],
    expectedPatterns: [...expectedPatterns],
  };
}

export function runCli(argv = process.argv.slice(2)) {
  let check = false;
  let quiet = false;
  for (const arg of argv) {
    if (arg === "--check") check = true;
    else if (arg === "--quiet") quiet = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write("Usage: node tools/ci/sync-candidate-chain-trigger-paths.mjs [--check] [--quiet]\n");
      return 0;
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      return 2;
    }
  }
  try {
    const result = syncCandidateChainTriggerPaths({ check });
    if (!result.ok) {
      if (!quiet) {
        process.stderr.write(
          `FAIL candidate-chain-trigger-paths: ${CANDIDATE_CHAIN_WORKFLOW_RELATIVE_PATH} on.push.paths drifted from tools/datapack/lib/candidate-bound-paths.mjs\n`,
        );
        if (result.volatilePatterns?.length > 0) {
          process.stderr.write(`  volatile snapshot patterns: ${result.volatilePatterns.join(", ")}\n`);
        }
        if (result.missing?.length > 0) {
          process.stderr.write(`  missing: ${result.missing.join(", ")}\n`);
        }
        if (result.extra?.length > 0) {
          process.stderr.write(`  extra: ${result.extra.join(", ")}\n`);
        }
        process.stderr.write("  remediation: run `node tools/ci/sync-candidate-chain-trigger-paths.mjs`\n");
      }
      return 1;
    }
    if (!quiet) {
      process.stdout.write(
        result.updated
          ? `SYNCED ${CANDIDATE_CHAIN_WORKFLOW_RELATIVE_PATH} (${result.expectedPatterns.length} trigger patterns)\n`
          : `OK ${CANDIDATE_CHAIN_WORKFLOW_RELATIVE_PATH} (${result.expectedPatterns.length} trigger patterns in sync)\n`,
      );
    }
    return 0;
  } catch (error) {
    if (!quiet) process.stderr.write(`ERROR candidate-chain-trigger-paths: ${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = runCli();
}
