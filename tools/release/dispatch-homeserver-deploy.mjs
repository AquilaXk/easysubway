#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { isMainModule } from "../lib/is-main-module.mjs";
import {
  DEFAULT_PUBLIC_API_BASE_URL,
  renderProbeSummaryMarkdown,
  runProductionUptimeProbe,
} from "../ops/production-uptime-probe.mjs";

const execFileAsync = promisify(execFile);

export const DEFAULT_REPOSITORY = "AquilaXk/easysubway";
export const HOMESERVER_DEPLOY_WORKFLOW = "homeserver-deploy.yml";
const BACKEND_CI_WORKFLOW = "backend-ci.yml";
const BACKEND_PRODUCER_WORKFLOW = "backend-release-artifacts.yml";
const ALLOWED_DISPATCH_ACTORS = new Set(["github-actions[bot]", "AquilaXk"]);

const LOWER_SHA40_RE = /^[a-f0-9]{40}$/;
const STRICT_TAG_REF_RE = /^refs\/tags\/v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// 안전 제약: GitHub API 응답 버퍼 상한(비신뢰 대용량 출력으로 인한 메모리 소진 방지).
const MAX_GH_OUTPUT_BYTES = 16 * 1024 * 1024;
// 휴리스틱 기본값: 홈서버 배포 워크플로 탐색·완료 대기 및 폴링 간격(homeserver-deploy.yml timeout-minutes: 25 기준).
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_DISCOVER_TIMEOUT_MS = 2 * 60_000;
export const DEFAULT_DEPLOY_TIMEOUT_MS = 28 * 60_000;
// 휴리스틱 기본값: GitHub Actions API와 러너 시계 간 최대 허용 오차(60초).
const DISCOVERY_CLOCK_SKEW_MS = 60_000;

function isRehearsalEnabled(value) {
  if (value === undefined || value === null || value === "" || value === false) {
    return false;
  }
  if (value === true) {
    return true;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "" || normalized === "false" || normalized === "0") {
      return false;
    }
    if (normalized === "true" || normalized === "1") {
      return true;
    }
  }
  throw new Error(`E_RELEASE_DEPLOY_BLOCKED_REHEARSAL: ambiguous rehearsal flag (${String(value)})`);
}

export function validateReleaseDeployContext({
  eventName,
  ref,
  sha,
  rehearsal = false,
  datapackCandidateRunId = "",
  androidRcSigningMode = "",
  playUpload = "",
  repository = DEFAULT_REPOSITORY,
}) {
  if (isRehearsalEnabled(rehearsal)) {
    throw new Error(
      "E_RELEASE_DEPLOY_BLOCKED_REHEARSAL: rehearsal=true must never dispatch homeserver-deploy.yml",
    );
  }
  if (typeof datapackCandidateRunId === "string" && datapackCandidateRunId.trim() !== "") {
    throw new Error(
      "E_RELEASE_DEPLOY_BLOCKED_DATAPACK_CHAIN: datapack compatibility runs are deployed exclusively by datapack-release-cross-repo-chain.yml",
    );
  }
  if (repository !== DEFAULT_REPOSITORY) {
    throw new Error(
      `E_RELEASE_DEPLOY_INVALID_REPOSITORY: expected ${DEFAULT_REPOSITORY}, got ${String(repository)}`,
    );
  }
  if (typeof sha !== "string" || !LOWER_SHA40_RE.test(sha)) {
    throw new Error(`E_RELEASE_DEPLOY_INVALID_SHA: expected lowercase 40-hex commit SHA, got ${String(sha)}`);
  }

  let triggerMode;
  if (eventName === "push" && typeof ref === "string" && STRICT_TAG_REF_RE.test(ref)) {
    triggerMode = "tag-release";
  } else if (
    eventName === "workflow_dispatch" &&
    ref === "refs/heads/main" &&
    androidRcSigningMode === "production-upload-key" &&
    playUpload === "internal"
  ) {
    triggerMode = "play-internal-release";
  } else {
    throw new Error(
      `E_RELEASE_DEPLOY_TRIGGER_NOT_ELIGIBLE: event=${String(eventName)} ref=${String(ref)} signingMode=${String(androidRcSigningMode)} playUpload=${String(playUpload)} is not an eligible production release trigger`,
    );
  }

  return {
    repository,
    eventName,
    ref,
    sha,
    triggerMode,
    imageRef: `sha-${sha}`,
  };
}

async function defaultGhApi(endpoint) {
  const { stdout } = await execFileAsync("gh", ["api", endpoint], {
    maxBuffer: MAX_GH_OUTPUT_BYTES,
  });
  return JSON.parse(stdout);
}

async function defaultGhDispatch({ repository, workflow, ref, inputs }) {
  const args = [
    "api",
    "--method",
    "POST",
    `repos/${repository}/actions/workflows/${workflow}/dispatches`,
    "-f",
    `ref=${ref}`,
  ];
  for (const [key, value] of Object.entries(inputs)) {
    args.push("-f", `inputs[${key}]=${value}`);
  }
  await execFileAsync("gh", args, { maxBuffer: MAX_GH_OUTPUT_BYTES });
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findSuccessfulMainRun(payload, sha) {
  const runs = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
  return runs.find(
    (run) =>
      Number.isSafeInteger(run?.id) &&
      run.id > 0 &&
      run.head_sha === sha &&
      run.head_branch === "main" &&
      run.conclusion === "success",
  );
}

export async function requirePrebuiltBackendRelease({
  repository = DEFAULT_REPOSITORY,
  sha,
  ghApi = defaultGhApi,
}) {
  const [backendCiPayload, producerPayload] = await Promise.all([
    ghApi(`repos/${repository}/actions/workflows/${BACKEND_CI_WORKFLOW}/runs?branch=main&status=success&head_sha=${sha}&per_page=10`),
    ghApi(`repos/${repository}/actions/workflows/${BACKEND_PRODUCER_WORKFLOW}/runs?branch=main&status=success&head_sha=${sha}&per_page=10`),
  ]);

  const backendCiRun = findSuccessfulMainRun(backendCiPayload, sha);
  if (!backendCiRun) {
    throw new Error(
      `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful ${BACKEND_CI_WORKFLOW} run on main for ${sha}`,
    );
  }
  const producerRun = findSuccessfulMainRun(producerPayload, sha);
  if (!producerRun) {
    throw new Error(
      `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful ${BACKEND_PRODUCER_WORKFLOW} run on main for ${sha}`,
    );
  }

  return {
    backendCiRunId: backendCiRun.id,
    backendProducerRunId: producerRun.id,
  };
}

export async function dispatchAndWaitHomeserverDeploy({
  repository = DEFAULT_REPOSITORY,
  sha,
  ghApi = defaultGhApi,
  ghDispatch = defaultGhDispatch,
  sleep = defaultSleep,
  now = () => Date.now(),
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  discoverTimeoutMs = DEFAULT_DISCOVER_TIMEOUT_MS,
  deployTimeoutMs = DEFAULT_DEPLOY_TIMEOUT_MS,
}) {
  const imageRef = `sha-${sha}`;
  const runsEndpoint = `repos/${repository}/actions/workflows/${HOMESERVER_DEPLOY_WORKFLOW}/runs?branch=main&event=workflow_dispatch&per_page=20`;

  const beforePayload = await ghApi(runsEndpoint);
  const beforeIds = new Set(
    (Array.isArray(beforePayload?.workflow_runs) ? beforePayload.workflow_runs : [])
      .map((run) => run?.id)
      .filter((id) => Number.isSafeInteger(id)),
  );
  const dispatchedAt = now();

  await ghDispatch({
    repository,
    workflow: HOMESERVER_DEPLOY_WORKFLOW,
    ref: "main",
    inputs: {
      action: "deploy",
      image_ref: imageRef,
    },
  });

  const discoverDeadline = now() + discoverTimeoutMs;
  let targetRun = null;
  while (true) {
    const payload = await ghApi(runsEndpoint);
    const candidates = (Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [])
      .filter((run) => {
        if (!Number.isSafeInteger(run?.id) || beforeIds.has(run.id)) return false;
        const actor = run?.triggering_actor?.login ?? "";
        if (!ALLOWED_DISPATCH_ACTORS.has(actor)) return false;
        const createdMs = Date.parse(run?.created_at ?? "");
        return Number.isFinite(createdMs) && createdMs >= dispatchedAt - DISCOVERY_CLOCK_SKEW_MS;
      })
      .sort((a, b) => a.id - b.id);

    if (candidates.length > 0) {
      targetRun = candidates[0];
      break;
    }
    if (now() >= discoverDeadline) {
      throw new Error(
        `E_RELEASE_DEPLOY_DISPATCH_NOT_FOUND: dispatched ${HOMESERVER_DEPLOY_WORKFLOW} (${imageRef}) did not appear within ${discoverTimeoutMs}ms`,
      );
    }
    await sleep(pollIntervalMs);
  }

  const deployDeadline = now() + deployTimeoutMs;
  while (true) {
    const record = await ghApi(`repos/${repository}/actions/runs/${targetRun.id}`);
    if (record?.status === "completed") {
      if (record.conclusion !== "success") {
        throw new Error(
          `E_RELEASE_DEPLOY_FAILED: ${HOMESERVER_DEPLOY_WORKFLOW} run ${targetRun.id} concluded ${String(record.conclusion)} (${record.html_url ?? "no-url"})`,
        );
      }
      return {
        runId: record.id,
        htmlUrl: record.html_url ?? targetRun.html_url ?? "",
        headSha: record.head_sha ?? targetRun.head_sha ?? "",
        imageRef,
        conclusion: record.conclusion,
      };
    }
    if (now() >= deployDeadline) {
      throw new Error(
        `E_RELEASE_DEPLOY_TIMEOUT: ${HOMESERVER_DEPLOY_WORKFLOW} run ${targetRun.id} did not complete within ${deployTimeoutMs}ms`,
      );
    }
    await sleep(pollIntervalMs);
  }
}

function assertNotSymlinkIfExists(targetPath) {
  try {
    const stat = lstatSync(targetPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`E_RELEASE_DEPLOY_UNSAFE_OUTPUT: output path must not be a symlink or non-file: ${targetPath}`);
    }
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

export function renderAutoDeploySummaryMarkdown(receipt) {
  const lines = [
    `### Release -> Home Server Auto-Deploy (${receipt.status})`,
    "",
    `- Trigger Mode: \`${receipt.triggerMode}\` (\`${receipt.eventName}\` on \`${receipt.ref}\`)`,
    `- Image Ref: \`${receipt.imageRef}\``,
    `- Preflight: \`backend-ci.yml\` (#${receipt.preflight.backendCiRunId}), \`backend-release-artifacts.yml\` (#${receipt.preflight.backendProducerRunId})`,
    `- Home Server Deploy Run: #${receipt.deploy.runId} (\`${receipt.deploy.conclusion}\`)${receipt.deploy.htmlUrl ? ` — ${receipt.deploy.htmlUrl}` : ""}`,
    "",
    renderProbeSummaryMarkdown(receipt.postReleaseCheck).trimEnd(),
  ];
  return `${lines.join("\n")}\n`;
}

export async function runReleaseHomeserverAutoDeploy({
  eventName,
  ref,
  sha,
  rehearsal = false,
  datapackCandidateRunId = "",
  androidRcSigningMode = "",
  playUpload = "",
  repository = DEFAULT_REPOSITORY,
  baseUrl = DEFAULT_PUBLIC_API_BASE_URL,
  outputPath = null,
  summaryPath = null,
  ghApi = defaultGhApi,
  ghDispatch = defaultGhDispatch,
  fetchImpl = fetch,
  sleep = defaultSleep,
  now = () => Date.now(),
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  discoverTimeoutMs = DEFAULT_DISCOVER_TIMEOUT_MS,
  deployTimeoutMs = DEFAULT_DEPLOY_TIMEOUT_MS,
  probeRetries = 6,
  probeRetryDelayMs = 5_000,
}) {
  const ctx = validateReleaseDeployContext({
    eventName,
    ref,
    sha,
    rehearsal,
    datapackCandidateRunId,
    androidRcSigningMode,
    playUpload,
    repository,
  });

  const preflight = await requirePrebuiltBackendRelease({
    repository: ctx.repository,
    sha: ctx.sha,
    ghApi,
  });

  const deploy = await dispatchAndWaitHomeserverDeploy({
    repository: ctx.repository,
    sha: ctx.sha,
    ghApi,
    ghDispatch,
    sleep,
    now,
    pollIntervalMs,
    discoverTimeoutMs,
    deployTimeoutMs,
  });

  const postReleaseCheck = await runProductionUptimeProbe({
    baseUrl,
    retries: probeRetries,
    retryDelayMs: probeRetryDelayMs,
    fetchImpl,
    sleepImpl: sleep,
    now: () => new Date(now()).toISOString(),
  });

  const receipt = {
    schemaVersion: 1,
    artifactKind: "release-homeserver-autodeploy-receipt",
    completedAt: new Date(now()).toISOString(),
    status: postReleaseCheck.status === "PASS" ? "PASS" : "FAIL",
    repository: ctx.repository,
    eventName: ctx.eventName,
    ref: ctx.ref,
    sha: ctx.sha,
    triggerMode: ctx.triggerMode,
    imageRef: ctx.imageRef,
    preflight,
    deploy,
    postReleaseCheck,
  };

  if (outputPath) {
    const resolved = path.resolve(outputPath);
    assertNotSymlinkIfExists(resolved);
    mkdirSync(path.dirname(resolved), { recursive: true });
    writeFileSync(resolved, `${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  }
  if (summaryPath) {
    const resolved = path.resolve(summaryPath);
    assertNotSymlinkIfExists(resolved);
    mkdirSync(path.dirname(resolved), { recursive: true });
    writeFileSync(resolved, renderAutoDeploySummaryMarkdown(receipt), { encoding: "utf8", flag: "a" });
  }

  if (postReleaseCheck.status !== "PASS") {
    throw new Error(
      `E_POST_RELEASE_CHECK_FAILED: post-release probe failed after homeserver deploy run ${deploy.runId}`,
    );
  }

  return receipt;
}

function parseFlagValue(flag, value) {
  if (typeof value !== "string" || value.trim() === "" || value.startsWith("--")) {
    throw new Error(`E_RELEASE_DEPLOY_INVALID_ARG: ${flag} requires a value`);
  }
  return value;
}

export function parseCliArgs(argv) {
  const options = {
    outputPath: null,
    summaryPath: null,
    baseUrl: process.env.PUBLIC_API_BASE_URL || DEFAULT_PUBLIC_API_BASE_URL,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--output":
        options.outputPath = parseFlagValue("--output", argv[++i]);
        break;
      case "--summary":
        options.summaryPath = parseFlagValue("--summary", argv[++i]);
        break;
      case "--base-url":
        options.baseUrl = parseFlagValue("--base-url", argv[++i]);
        break;
      default:
        throw new Error(`E_RELEASE_DEPLOY_INVALID_ARG: unknown argument ${arg}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const receipt = await runReleaseHomeserverAutoDeploy({
    eventName: process.env.RELEASE_EVENT_NAME ?? "",
    ref: process.env.RELEASE_REF ?? "",
    sha: process.env.RELEASE_SHA ?? "",
    rehearsal: process.env.RELEASE_REHEARSAL ?? "false",
    datapackCandidateRunId: process.env.RELEASE_DATAPACK_CANDIDATE_RUN_ID ?? "",
    androidRcSigningMode: process.env.RELEASE_ANDROID_RC_SIGNING_MODE ?? "",
    playUpload: process.env.RELEASE_PLAY_UPLOAD ?? "",
    repository: process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY,
    baseUrl: options.baseUrl,
    outputPath: options.outputPath,
    summaryPath: options.summaryPath,
  });
  process.stdout.write(`${JSON.stringify(receipt)}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
