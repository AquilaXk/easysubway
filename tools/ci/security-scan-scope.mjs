#!/usr/bin/env node
// Security Scan (Trivy + Semgrep) PR scope classifier.
//
// Executed from the trusted PR base commit via `git show` so PR head cannot weaken
// the filter. Uses Node built-in modules only.
//
// Conservative fail-closed default:
// - Non-pull_request events (push, schedule, workflow_dispatch) ALWAYS scan.
// - Empty diff or any unclassified/unsafe path ALWAYS scans.
// - pull_request skips Trivy + Semgrep ONLY when every changed path is a root
//   documentation file or a data-pack source/release directory that Trivy already
//   excludes via `skip-dirs` and Semgrep does not analyze.
import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SKIP_ELIGIBLE_EXACT = new Set([
  "README.md",
  "README.ko.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.md",
  "LICENSE",
]);
const SKIP_ELIGIBLE_PATTERNS = [
  /^LICENSE\.[A-Za-z0-9_.-]+$/u,
  /^tools\/datapack\/sources\/.+$/u,
  /^tools\/datapack\/release\/.+$/u,
  /^tools\/datapack\/reports\/.+$/u,
  /^apps\/mobile\/assets\/datapacks\/(?:index\.json|[a-z0-9_-]+\.sqlite\.gz)$/u,
];
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/u;
const SHA = /^[0-9a-f]{40}$/u;

function isNormalizedRelativePath(value) {
  if (typeof value !== "string" || value === "") return false;
  const segments = value.split("/");
  return segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== "." && segment !== "..");
}

export function isSecurityScanSkipEligiblePath(value) {
  if (!isNormalizedRelativePath(value)) return false;
  if (SKIP_ELIGIBLE_EXACT.has(value)) return true;
  return SKIP_ELIGIBLE_PATTERNS.some((pattern) => pattern.test(value));
}

export function decideSecurityScanScope({ event, changedPaths }) {
  if (event !== "pull_request" && event !== "push") {
    return { scan: true, reason: "EVENT_FULL_SCAN", blockingPaths: [] };
  }
  if (!Array.isArray(changedPaths) || changedPaths.length === 0) {
    return { scan: true, reason: "EMPTY_DIFF", blockingPaths: [] };
  }
  const blockingPaths = changedPaths.filter((changed) => !isSecurityScanSkipEligiblePath(changed));
  if (blockingPaths.length > 0) {
    return { scan: true, reason: "SCAN_REQUIRED_PATH", blockingPaths };
  }
  return { scan: false, reason: "SKIP_ELIGIBLE_PATHS_ONLY", blockingPaths: [] };
}

class UsageError extends Error {}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command !== "decide") {
    throw new UsageError("usage: security-scan-scope.mjs decide --event <name> --base-sha <sha> --tested-sha <sha>");
  }
  const allowed = new Set(["--event", "--base-sha", "--tested-sha"]);
  const values = new Map();
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if (!allowed.has(flag)) throw new UsageError(`unknown argument: ${flag}`);
    if (values.has(flag)) throw new UsageError(`duplicate argument: ${flag}`);
    if (value === undefined) throw new UsageError(`missing value: ${flag}`);
    values.set(flag, value);
  }
  for (const flag of allowed) {
    if (!values.has(flag)) throw new UsageError(`missing argument: ${flag}`);
  }
  const options = {
    event: values.get("--event"),
    baseSha: values.get("--base-sha"),
    testedSha: values.get("--tested-sha"),
  };
  if ((options.event === "pull_request" || options.event === "push") && (!SHA.test(options.baseSha) || !SHA.test(options.testedSha))) {
    throw new UsageError("base and tested SHA must be 40 lowercase hex characters");
  }
  return options;
}

function git(args) {
  return execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

function changedPathsBetween(baseSha, testedSha) {
  git(["cat-file", "-e", `${baseSha}^{commit}`]);
  git(["cat-file", "-e", `${testedSha}^{commit}`]);
  const output = git([
    "-c", "core.quotepath=false",
    "diff", "--name-only", "-z", "--no-renames", "--no-ext-diff",
    baseSha, testedSha, "--",
  ]);
  return output.split("\0").filter((entry) => entry !== "");
}

function renderSummary(decision, changedPaths) {
  const lines = [
    "### Security Scan scope",
    "",
    `- decision: ${decision.scan ? "run Trivy & Semgrep" : "skip Trivy & Semgrep"} (\`${decision.reason}\`)`,
    `- changed paths: ${changedPaths.length}`,
  ];
  for (const changed of changedPaths) {
    lines.push(`  - \`${changed}\` — ${isSecurityScanSkipEligiblePath(changed) ? "skip-eligible" : "scan-required"}`);
  }
  return `${lines.join("\n")}\n`;
}

export function runCli(argv, environment = process.env) {
  const options = parseArguments(argv);
  const outputPath = environment.GITHUB_OUTPUT;
  const summaryPath = environment.GITHUB_STEP_SUMMARY;
  if (!outputPath || !summaryPath) {
    throw new UsageError("GITHUB_OUTPUT and GITHUB_STEP_SUMMARY are required");
  }
  const changedPaths = (options.event === "pull_request" || options.event === "push")
    ? changedPathsBetween(options.baseSha, options.testedSha)
    : [];
  const decision = decideSecurityScanScope({ event: options.event, changedPaths });
  appendFileSync(summaryPath, renderSummary(decision, changedPaths));
  appendFileSync(outputPath, `scan=${decision.scan}\nreason=${decision.reason}\n`);
  return decision;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`security-scan-scope: ${error.message}`);
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}
