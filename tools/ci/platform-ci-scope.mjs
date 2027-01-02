#!/usr/bin/env node
// Platform CI PR scope classifier.
//
// Executed from the trusted PR base commit via `git show` so PR head cannot weaken
// the filter. Uses Node built-in modules only.
//
// Conservative fail-closed default:
// - Non-pull_request events (push, workflow_dispatch) ALWAYS run all platform checks.
// - Empty diff or any unclassified/unsafe path ALWAYS runs all platform checks.
// - pull_request skips heavy Docker/lint/promtool/alloy/blackbox/platform-contract steps
//   ONLY when every changed path is strictly outside Platform CI's surface (mobile,
//   backend, datapack, route-map, non-platform contracts, root docs). The repo hygiene
//   guard still runs unconditionally on every PR.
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
  /^apps\/mobile\/.+$/u,
  /^backend\/.+$/u,
  /^tools\/(?:datapack|route-map|routes|realtime|mobile|design|qa)\/.+$/u,
  /^contracts\/(?:api|mobile|datapack|route|documentation|bundles)\/.+$/u,
];
const SAFE_SEGMENT = /^[A-Za-z0-9_.-]+$/u;
const SHA = /^[0-9a-f]{40}$/u;

function isNormalizedRelativePath(value) {
  if (typeof value !== "string" || value === "") return false;
  const segments = value.split("/");
  return segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== "." && segment !== "..");
}

export function isPlatformCiSkipEligiblePath(value) {
  if (!isNormalizedRelativePath(value)) return false;
  if (SKIP_ELIGIBLE_EXACT.has(value)) return true;
  return SKIP_ELIGIBLE_PATTERNS.some((pattern) => pattern.test(value));
}

export function decidePlatformCiScope({ event, changedPaths }) {
  if (event !== "pull_request") {
    return { runPlatformChecks: true, reason: "EVENT_NOT_PULL_REQUEST", blockingPaths: [] };
  }
  if (!Array.isArray(changedPaths) || changedPaths.length === 0) {
    return { runPlatformChecks: true, reason: "EMPTY_DIFF", blockingPaths: [] };
  }
  const blockingPaths = changedPaths.filter((changed) => !isPlatformCiSkipEligiblePath(changed));
  if (blockingPaths.length > 0) {
    return { runPlatformChecks: true, reason: "PLATFORM_CHECK_REQUIRED", blockingPaths };
  }
  return { runPlatformChecks: false, reason: "SKIP_ELIGIBLE_PATHS_ONLY", blockingPaths: [] };
}

class UsageError extends Error {}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command !== "decide") {
    throw new UsageError("usage: platform-ci-scope.mjs decide --event <name> --base-sha <sha> --tested-sha <sha>");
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
  if (options.event === "pull_request" && (!SHA.test(options.baseSha) || !SHA.test(options.testedSha))) {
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
    "### Platform CI scope",
    "",
    `- decision: ${decision.runPlatformChecks ? "run platform checks" : "skip heavy platform checks (hygiene still ran)"} (\`${decision.reason}\`)`,
    `- changed paths: ${changedPaths.length}`,
  ];
  for (const changed of changedPaths) {
    lines.push(`  - \`${changed}\` — ${isPlatformCiSkipEligiblePath(changed) ? "skip-eligible" : "platform-check-required"}`);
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
  const changedPaths = options.event === "pull_request"
    ? changedPathsBetween(options.baseSha, options.testedSha)
    : [];
  const decision = decidePlatformCiScope({ event: options.event, changedPaths });
  appendFileSync(summaryPath, renderSummary(decision, changedPaths));
  appendFileSync(outputPath, `run-platform-checks=${decision.runPlatformChecks}\nreason=${decision.reason}\n`);
  return decision;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    runCli(process.argv.slice(2));
  } catch (error) {
    console.error(`platform-ci-scope: ${error.message}`);
    process.exit(error instanceof UsageError ? 2 : 1);
  }
}
