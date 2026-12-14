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
const ACTIVE_RUN_STATUSES = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);

const LOWER_SHA40_RE = /^[a-f0-9]{40}$/;
const STRICT_TAG_REF_RE = /^refs\/tags\/v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

// 안전 제약: GitHub API 응답 버퍼 상한(비신뢰 대용량 출력으로 인한 메모리 소진 방지).
const MAX_GH_OUTPUT_BYTES = 16 * 1024 * 1024;
// 휴리스틱 기본값: 프리플라이트(진행 중 main CI/이미지 빌드)·홈서버 배포 탐색·완료 대기 및 폴링 간격
// (homeserver-deploy.yml timeout-minutes: 25, homeserver-auto-deploy timeout-minutes: 45 기준).
export const DEFAULT_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_PREFLIGHT_TIMEOUT_MS = 15 * 60_000;
export const DEFAULT_DISCOVER_TIMEOUT_MS = 2 * 60_000;
export const DEFAULT_DEPLOY_TIMEOUT_MS = 28 * 60_000;
// 휴리스틱 상한: 장기 폴링 중 일시적 GitHub API 5xx/네트워크 단절 연속 허용 횟수.
export const DEFAULT_MAX_CONSECUTIVE_POLL_ERRORS = 3;
// 휴리스틱 기본값: GitHub Actions API와 러너 시계 간 최대 허용 오차(60초).
const DISCOVERY_CLOCK_SKEW_MS = 60_000;

export function formatHomeserverDeployRunName({ action = "deploy", imageRef }) {
  return `Home Server Deploy (${action} ${imageRef})`;
}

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
  if (
    datapackCandidateRunId !== undefined &&
    datapackCandidateRunId !== null &&
    String(datapackCandidateRunId).trim() !== ""
  ) {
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

function classifyMainRunsForSha(payload, sha) {
  const runs = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
  const matching = runs.filter(
    (run) =>
      Number.isSafeInteger(run?.id) &&
      run.id > 0 &&
      run.head_sha === sha &&
      run.head_branch === "main",
  );
  const succeeded = matching.find(
    (run) =>
      run.conclusion === "success" &&
      (run.status === undefined || run.status === null || run.status === "completed"),
  );
  const active = matching.find((run) => ACTIVE_RUN_STATUSES.has(run.status));
  return { succeeded: succeeded ?? null, active: active ?? null };
}

export async function requirePrebuiltBackendRelease({
  repository = DEFAULT_REPOSITORY,
  sha,
  ghApi = defaultGhApi,
  sleep = defaultSleep,
  now = () => Date.now(),
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  preflightTimeoutMs = DEFAULT_PREFLIGHT_TIMEOUT_MS,
  maxConsecutivePollErrors = DEFAULT_MAX_CONSECUTIVE_POLL_ERRORS,
}) {
  const deadline = now() + preflightTimeoutMs;
  let consecutiveErrors = 0;

  while (true) {
    let backendCiPayload;
    let producerPayload;
    try {
      [backendCiPayload, producerPayload] = await Promise.all([
        ghApi(`repos/${repository}/actions/workflows/${BACKEND_CI_WORKFLOW}/runs?branch=main&head_sha=${sha}&per_page=10`),
        ghApi(`repos/${repository}/actions/workflows/${BACKEND_PRODUCER_WORKFLOW}/runs?branch=main&head_sha=${sha}&per_page=10`),
      ]);
      consecutiveErrors = 0;
    } catch (error) {
      consecutiveErrors += 1;
      if (consecutiveErrors > maxConsecutivePollErrors || now() >= deadline) {
        throw error;
      }
      await sleep(pollIntervalMs);
      continue;
    }

    const ciState = classifyMainRunsForSha(backendCiPayload, sha);
    const producerState = classifyMainRunsForSha(producerPayload, sha);

    if (ciState.succeeded && producerState.succeeded) {
      return {
        backendCiRunId: ciState.succeeded.id,
        backendProducerRunId: producerState.succeeded.id,
      };
    }

    if (!ciState.succeeded && !ciState.active) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${BACKEND_CI_WORKFLOW} run on main for ${sha}`,
      );
    }
    if (!producerState.succeeded && !producerState.active) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${BACKEND_PRODUCER_WORKFLOW} run on main for ${sha}`,
      );
    }

    if (now() >= deadline) {
      const pending = [
        !ciState.succeeded ? `${BACKEND_CI_WORKFLOW}#${ciState.active.id}` : null,
        !producerState.succeeded ? `${BACKEND_PRODUCER_WORKFLOW}#${producerState.active.id}` : null,
      ].filter(Boolean);
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_TIMEOUT: preflight runs (${pending.join(", ")}) for ${sha} did not succeed within ${preflightTimeoutMs}ms`,
      );
    }
    await sleep(pollIntervalMs);
  }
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
  maxConsecutivePollErrors = DEFAULT_MAX_CONSECUTIVE_POLL_ERRORS,
}) {
  const imageRef = `sha-${sha}`;
  const expectedDisplayTitle = formatHomeserverDeployRunName({ action: "deploy", imageRef });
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
  let discoverConsecutiveErrors = 0;
  while (true) {
    let payload;
    try {
      payload = await ghApi(runsEndpoint);
      discoverConsecutiveErrors = 0;
    } catch (error) {
      discoverConsecutiveErrors += 1;
      if (discoverConsecutiveErrors > maxConsecutivePollErrors || now() >= discoverDeadline) {
        throw error;
      }
      await sleep(pollIntervalMs);
      continue;
    }

    const candidates = (Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [])
      .filter((run) => {
        if (!Number.isSafeInteger(run?.id) || beforeIds.has(run.id)) return false;
        const actor = run?.triggering_actor?.login ?? "";
        if (!ALLOWED_DISPATCH_ACTORS.has(actor)) return false;
        if (run?.head_branch !== undefined && run.head_branch !== "main") return false;
        if (run?.display_title !== expectedDisplayTitle) return false;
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
        `E_RELEASE_DEPLOY_DISPATCH_NOT_FOUND: dispatched ${HOMESERVER_DEPLOY_WORKFLOW} (${expectedDisplayTitle}) did not appear within ${discoverTimeoutMs}ms`,
      );
    }
    await sleep(pollIntervalMs);
  }

  const deployDeadline = now() + deployTimeoutMs;
  let deployConsecutiveErrors = 0;
  while (true) {
    let record;
    try {
      record = await ghApi(`repos/${repository}/actions/runs/${targetRun.id}`);
      deployConsecutiveErrors = 0;
    } catch (error) {
      deployConsecutiveErrors += 1;
      if (deployConsecutiveErrors > maxConsecutivePollErrors || now() >= deployDeadline) {
        throw error;
      }
      await sleep(pollIntervalMs);
      continue;
    }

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
        displayTitle: record.display_title ?? targetRun.display_title ?? expectedDisplayTitle,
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

function sanitizeInlineMarkdown(value) {
  return String(value ?? "").replace(/[\r\n`]+/g, " ").trim();
}

export function renderAutoDeploySummaryMarkdown(receipt) {
  const lines = [
    `### Release -> Home Server Auto-Deploy (${receipt.status})`,
    "",
  ];
  if (receipt.triggerMode) {
    lines.push(`- Trigger Mode: \`${receipt.triggerMode}\` (\`${receipt.eventName}\` on \`${receipt.ref}\`)`);
  }
  if (receipt.imageRef) {
    lines.push(`- Image Ref: \`${receipt.imageRef}\``);
  }
  if (receipt.preflight) {
    lines.push(
      `- Preflight: \`backend-ci.yml\` (#${receipt.preflight.backendCiRunId}), \`backend-release-artifacts.yml\` (#${receipt.preflight.backendProducerRunId})`,
    );
  }
  if (receipt.deploy) {
    lines.push(
      `- Home Server Deploy Run: #${receipt.deploy.runId} (\`${receipt.deploy.conclusion}\`)${receipt.deploy.htmlUrl ? ` — ${receipt.deploy.htmlUrl}` : ""}`,
    );
  }
  if (receipt.failedStage) {
    lines.push(`- Failed Stage: \`${sanitizeInlineMarkdown(receipt.failedStage)}\``);
  }
  if (receipt.errorMessage) {
    lines.push(`- Error: \`${sanitizeInlineMarkdown(receipt.errorMessage)}\``);
  }
  if (receipt.postReleaseCheck) {
    lines.push("", renderProbeSummaryMarkdown(receipt.postReleaseCheck).trimEnd());
  }
  return `${lines.join("\n")}\n`;
}

function persistAutoDeployOutputs(receipt, { outputPath, summaryPath }) {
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
  preflightTimeoutMs = DEFAULT_PREFLIGHT_TIMEOUT_MS,
  discoverTimeoutMs = DEFAULT_DISCOVER_TIMEOUT_MS,
  deployTimeoutMs = DEFAULT_DEPLOY_TIMEOUT_MS,
  maxConsecutivePollErrors = DEFAULT_MAX_CONSECUTIVE_POLL_ERRORS,
  probeRetries = 6,
  probeRetryDelayMs = 5_000,
}) {
  let stage = "validate";
  let ctx = null;
  let preflight = null;
  let deploy = null;
  let postReleaseCheck = null;

  try {
    ctx = validateReleaseDeployContext({
      eventName,
      ref,
      sha,
      rehearsal,
      datapackCandidateRunId,
      androidRcSigningMode,
      playUpload,
      repository,
    });

    stage = "preflight";
    preflight = await requirePrebuiltBackendRelease({
      repository: ctx.repository,
      sha: ctx.sha,
      ghApi,
      sleep,
      now,
      pollIntervalMs,
      preflightTimeoutMs,
      maxConsecutivePollErrors,
    });

    stage = "deploy";
    deploy = await dispatchAndWaitHomeserverDeploy({
      repository: ctx.repository,
      sha: ctx.sha,
      ghApi,
      ghDispatch,
      sleep,
      now,
      pollIntervalMs,
      discoverTimeoutMs,
      deployTimeoutMs,
      maxConsecutivePollErrors,
    });

    stage = "post-release-check";
    postReleaseCheck = await runProductionUptimeProbe({
      baseUrl,
      retries: probeRetries,
      retryDelayMs: probeRetryDelayMs,
      fetchImpl,
      sleepImpl: sleep,
      now: () => new Date(now()).toISOString(),
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const failureReceipt = {
      schemaVersion: 1,
      artifactKind: "release-homeserver-autodeploy-receipt",
      completedAt: new Date(now()).toISOString(),
      status: "FAIL",
      failedStage: stage,
      errorMessage,
      repository: ctx?.repository ?? repository,
      eventName: ctx?.eventName ?? eventName,
      ref: ctx?.ref ?? ref,
      sha: ctx?.sha ?? sha,
      triggerMode: ctx?.triggerMode ?? null,
      imageRef: ctx?.imageRef ?? null,
      preflight,
      deploy,
      postReleaseCheck,
    };
    persistAutoDeployOutputs(failureReceipt, { outputPath, summaryPath });
    throw error;
  }

  const probePassed = postReleaseCheck.status === "PASS";
  const failureMessage = probePassed
    ? null
    : `E_POST_RELEASE_CHECK_FAILED: post-release probe failed after homeserver deploy run ${deploy.runId}`;
  const receipt = {
    schemaVersion: 1,
    artifactKind: "release-homeserver-autodeploy-receipt",
    completedAt: new Date(now()).toISOString(),
    status: probePassed ? "PASS" : "FAIL",
    failedStage: probePassed ? null : "post-release-check",
    errorMessage: failureMessage,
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

  persistAutoDeployOutputs(receipt, { outputPath, summaryPath });

  if (!probePassed) {
    throw new Error(failureMessage);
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
