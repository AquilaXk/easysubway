#!/usr/bin/env node
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { extractOnPushConfig, matchesPushPaths } from "../ci/lib/workflow-blocks.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import {
  DEFAULT_PUBLIC_API_BASE_URL,
  renderProbeSummaryMarkdown,
  runProductionUptimeProbe,
} from "../ops/production-uptime-probe.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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
// GitHub REST Compare API의 files 배열 상한(300개 이상이면 잘림으로 간주해 Fail-Closed).
const COMPARE_API_MAX_FILES = 300;
// push.paths 스킵 시 직전 실행 조상 탐색을 위한 main 워크플로 실행 조회 상한.
const ANCESTOR_RUNS_PER_PAGE = 50;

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

function loadWorkflowPushConfig(workflowFileName, repoRoot = REPO_ROOT) {
  const workflowPath = path.join(repoRoot, ".github/workflows", workflowFileName);
  const workflow = readFileSync(workflowPath, "utf8");
  return extractOnPushConfig(workflow, workflowFileName);
}

function isSafePushPathConfig(pushConfig) {
  return (
    pushConfig !== null &&
    typeof pushConfig === "object" &&
    Array.isArray(pushConfig.paths) &&
    pushConfig.paths.length > 0 &&
    pushConfig.pathsIgnore === null &&
    pushConfig.paths.every((pattern) => typeof pattern === "string" && pattern.length > 0 && !pattern.startsWith("!"))
  );
}

function collectMatchingRunsForSha(payload, sha) {
  const runs = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
  return runs.filter(
    (run) =>
      Number.isSafeInteger(run?.id) &&
      run.id > 0 &&
      run.head_sha === sha &&
      run.head_branch === "main",
  );
}

function classifyMainRunsForSha(payload, sha) {
  const matching = collectMatchingRunsForSha(payload, sha);
  const succeeded = matching.find(
    (run) =>
      run.conclusion === "success" &&
      (run.status === undefined || run.status === null || run.status === "completed"),
  );
  const active = matching.find((run) => ACTIVE_RUN_STATUSES.has(run.status));
  return {
    hasRuns: matching.length > 0,
    succeeded: succeeded ?? null,
    active: active ?? null,
  };
}

async function hasLocalCommit(repoRoot, sha) {
  try {
    await execFileAsync("git", ["-C", repoRoot, "cat-file", "-e", `${sha}^{commit}`], {
      maxBuffer: MAX_GH_OUTPUT_BYTES,
    });
    return true;
  } catch {
    return false;
  }
}

async function isLocalAncestor(repoRoot, baseSha, headSha) {
  try {
    await execFileAsync("git", ["-C", repoRoot, "merge-base", "--is-ancestor", baseSha, headSha], {
      maxBuffer: MAX_GH_OUTPUT_BYTES,
    });
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 1) {
      return false;
    }
    throw error;
  }
}

export async function defaultInspectCommitRelation({
  repository = DEFAULT_REPOSITORY,
  baseSha,
  headSha,
  ghApi = defaultGhApi,
  repoRoot = REPO_ROOT,
}) {
  if (!LOWER_SHA40_RE.test(baseSha) || !LOWER_SHA40_RE.test(headSha)) {
    throw new Error(`E_RELEASE_DEPLOY_INVALID_SHA: invalid commit SHA pair (${String(baseSha)}, ${String(headSha)})`);
  }

  const [hasBase, hasHead] = await Promise.all([
    hasLocalCommit(repoRoot, baseSha),
    hasLocalCommit(repoRoot, headSha),
  ]);
  if (hasBase && hasHead) {
    const ancestor = await isLocalAncestor(repoRoot, baseSha, headSha);
    if (!ancestor) {
      return { isAncestor: false, aheadBy: null, changedFiles: [], truncated: false, source: "git" };
    }
    const [countResult, diffResult] = await Promise.all([
      execFileAsync("git", ["-C", repoRoot, "rev-list", "--count", `${baseSha}..${headSha}`], {
        maxBuffer: MAX_GH_OUTPUT_BYTES,
      }),
      execFileAsync("git", ["-C", repoRoot, "diff", "--no-renames", "--name-only", "-z", baseSha, headSha], {
        maxBuffer: MAX_GH_OUTPUT_BYTES,
      }),
    ]);
    const aheadBy = Number.parseInt(countResult.stdout.trim(), 10);
    if (!Number.isSafeInteger(aheadBy) || aheadBy < 0) {
      throw new Error(`E_RELEASE_DEPLOY_PREFLIGHT_MISSING: invalid commit distance between ${baseSha} and ${headSha}`);
    }
    const changedFiles = diffResult.stdout.split("\0").filter((entry) => entry.length > 0);
    return { isAncestor: true, aheadBy, changedFiles, truncated: false, source: "git" };
  }

  const payload = await ghApi(`repos/${repository}/compare/${baseSha}...${headSha}`);
  if (payload?.status !== "ahead") {
    return { isAncestor: false, aheadBy: null, changedFiles: [], truncated: false, source: "github-compare" };
  }
  const aheadBy = payload?.ahead_by;
  if (!Number.isSafeInteger(aheadBy) || aheadBy < 0) {
    return { isAncestor: true, aheadBy: null, changedFiles: [], truncated: true, source: "github-compare" };
  }
  if (!Array.isArray(payload?.files)) {
    return { isAncestor: true, aheadBy, changedFiles: [], truncated: true, source: "github-compare" };
  }
  const changedFiles = [];
  for (const file of payload.files) {
    if (typeof file?.filename === "string" && file.filename.length > 0) {
      changedFiles.push(file.filename);
    }
    if (typeof file?.previous_filename === "string" && file.previous_filename.length > 0) {
      changedFiles.push(file.previous_filename);
    }
  }
  return {
    isAncestor: true,
    aheadBy,
    changedFiles,
    truncated: payload.files.length >= COMPARE_API_MAX_FILES,
    source: "github-compare",
  };
}

async function selectAncestorFrontier({ ancestors, repository, ghApi, inspectCommitRelation, repoRoot }) {
  const sorted = [...ancestors].sort((a, b) => a.aheadBy - b.aheadBy || b.sha.localeCompare(a.sha));
  if (sorted.length <= 1) {
    return sorted;
  }
  if (sorted.every((entry) => entry.source === "git")) {
    const frontier = [];
    for (const candidate of sorted) {
      let superseded = false;
      for (const newer of frontier) {
        const rel = await inspectCommitRelation({
          repository,
          baseSha: candidate.sha,
          headSha: newer.sha,
          ghApi,
          repoRoot,
        });
        if (rel?.isAncestor === true) {
          superseded = true;
          break;
        }
      }
      if (!superseded) {
        frontier.push(candidate);
      }
    }
    return frontier;
  }
  const minAheadBy = sorted[0].aheadBy;
  return sorted.filter((entry) => entry.aheadBy === minAheadBy);
}

async function resolveWorkflowPreflightState({
  workflow,
  repository,
  sha,
  trackedSha,
  pushConfig,
  ghApi,
  inspectCommitRelation,
  repoRoot,
}) {
  const querySha = trackedSha ?? sha;
  const exactPayload = await ghApi(
    `repos/${repository}/actions/workflows/${workflow}/runs?branch=main&head_sha=${querySha}&per_page=10`,
  );
  const exactState = classifyMainRunsForSha(exactPayload, querySha);

  if (exactState.hasRuns || trackedSha !== null) {
    if (!exactState.succeeded && !exactState.active) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${workflow} run on main for ${querySha}`,
      );
    }
    return {
      resolvedSha: querySha,
      trackSha: querySha,
      succeeded: exactState.succeeded,
      active: exactState.active,
    };
  }

  if (!isSafePushPathConfig(pushConfig)) {
    const reason =
      pushConfig?.paths === null ? "workflow push trigger is unfiltered" : "workflow push.paths cannot be evaluated safely";
    throw new Error(
      `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${workflow} run on main for ${sha} (${reason})`,
    );
  }

  const recentPayload = await ghApi(
    `repos/${repository}/actions/workflows/${workflow}/runs?branch=main&per_page=${ANCESTOR_RUNS_PER_PAGE}`,
  );
  const recentExact = classifyMainRunsForSha(recentPayload, sha);
  if (recentExact.hasRuns) {
    if (!recentExact.succeeded && !recentExact.active) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${workflow} run on main for ${sha}`,
      );
    }
    return {
      resolvedSha: sha,
      trackSha: sha,
      succeeded: recentExact.succeeded,
      active: recentExact.active,
    };
  }

  const candidateShas = [];
  const seen = new Set();
  for (const run of Array.isArray(recentPayload?.workflow_runs) ? recentPayload.workflow_runs : []) {
    if (
      !Number.isSafeInteger(run?.id) ||
      run.id <= 0 ||
      run.head_branch !== "main" ||
      typeof run.head_sha !== "string" ||
      !LOWER_SHA40_RE.test(run.head_sha) ||
      run.head_sha === sha ||
      seen.has(run.head_sha)
    ) {
      continue;
    }
    seen.add(run.head_sha);
    candidateShas.push(run.head_sha);
  }

  const ancestors = [];
  for (const candidateSha of candidateShas) {
    const relation = await inspectCommitRelation({
      repository,
      baseSha: candidateSha,
      headSha: sha,
      ghApi,
      repoRoot,
    });
    if (relation?.isAncestor !== true) {
      continue;
    }
    if (!Number.isSafeInteger(relation.aheadBy) || relation.aheadBy <= 0) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: invalid ancestor distance for ${workflow} run ${candidateSha} relative to ${sha}`,
      );
    }
    ancestors.push({
      sha: candidateSha,
      aheadBy: relation.aheadBy,
      changedFiles: Array.isArray(relation.changedFiles) ? relation.changedFiles : [],
      truncated: relation.truncated === true,
      source: relation.source ?? "unknown",
    });
  }

  if (ancestors.length === 0) {
    throw new Error(
      `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${workflow} run on main for ${sha} or any matching ancestor`,
    );
  }

  const frontier = await selectAncestorFrontier({
    ancestors,
    repository,
    ghApi,
    inspectCommitRelation,
    repoRoot,
  });

  const evaluated = [];
  for (const candidate of frontier) {
    if (candidate.truncated) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: cannot verify changed files between ${candidate.sha} and ${sha} for ${workflow} (diff truncated)`,
      );
    }
    const matchingPath = candidate.changedFiles.find((filePath) => matchesPushPaths(pushConfig, filePath));
    if (matchingPath) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: no successful or in-flight ${workflow} run on main for ${sha} (${matchingPath} changed since latest ${workflow} run ${candidate.sha})`,
      );
    }
    const state = classifyMainRunsForSha(recentPayload, candidate.sha);
    if (!state.succeeded && !state.active) {
      throw new Error(
        `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: latest ancestor ${workflow} run on main (${candidate.sha}) for ${sha} did not succeed`,
      );
    }
    evaluated.push({ sha: candidate.sha, state });
  }

  const activeEntry = evaluated.find((entry) => !entry.state.succeeded && entry.state.active);
  if (activeEntry) {
    return {
      resolvedSha: activeEntry.sha,
      trackSha: evaluated.length === 1 ? activeEntry.sha : null,
      succeeded: null,
      active: activeEntry.state.active,
    };
  }

  evaluated.sort((a, b) => b.state.succeeded.id - a.state.succeeded.id);
  const best = evaluated[0];
  return {
    resolvedSha: best.sha,
    trackSha: evaluated.length === 1 ? best.sha : null,
    succeeded: best.state.succeeded,
    active: null,
  };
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
  repoRoot = REPO_ROOT,
  workflowPushConfigs = null,
  inspectCommitRelation = defaultInspectCommitRelation,
}) {
  const pushConfigs = workflowPushConfigs ?? {
    backendCi: loadWorkflowPushConfig(BACKEND_CI_WORKFLOW, repoRoot),
    backendProducer: loadWorkflowPushConfig(BACKEND_PRODUCER_WORKFLOW, repoRoot),
  };
  const deadline = now() + preflightTimeoutMs;
  let consecutiveErrors = 0;
  let trackedCiSha = null;
  let trackedProducerSha = null;

  while (true) {
    let ciState;
    let producerState;
    try {
      [ciState, producerState] = await Promise.all([
        resolveWorkflowPreflightState({
          workflow: BACKEND_CI_WORKFLOW,
          repository,
          sha,
          trackedSha: trackedCiSha,
          pushConfig: pushConfigs.backendCi,
          ghApi,
          inspectCommitRelation,
          repoRoot,
        }),
        resolveWorkflowPreflightState({
          workflow: BACKEND_PRODUCER_WORKFLOW,
          repository,
          sha,
          trackedSha: trackedProducerSha,
          pushConfig: pushConfigs.backendProducer,
          ghApi,
          inspectCommitRelation,
          repoRoot,
        }),
      ]);
      consecutiveErrors = 0;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("E_RELEASE_DEPLOY_")) {
        throw error;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors > maxConsecutivePollErrors || now() >= deadline) {
        throw error;
      }
      await sleep(pollIntervalMs);
      continue;
    }

    trackedCiSha = ciState.trackSha;
    trackedProducerSha = producerState.trackSha;

    if (ciState.succeeded && producerState.succeeded) {
      if (producerState.resolvedSha !== ciState.resolvedSha) {
        let producerCiPayload;
        try {
          producerCiPayload = await ghApi(
            `repos/${repository}/actions/workflows/${BACKEND_CI_WORKFLOW}/runs?branch=main&head_sha=${producerState.resolvedSha}&per_page=10`,
          );
          consecutiveErrors = 0;
        } catch (error) {
          consecutiveErrors += 1;
          if (consecutiveErrors > maxConsecutivePollErrors || now() >= deadline) {
            throw error;
          }
          await sleep(pollIntervalMs);
          continue;
        }
        const producerCiState = classifyMainRunsForSha(producerCiPayload, producerState.resolvedSha);
        if (producerCiState.hasRuns && !producerCiState.succeeded) {
          if (producerCiState.active) {
            if (now() >= deadline) {
              throw new Error(
                `E_RELEASE_DEPLOY_PREFLIGHT_TIMEOUT: preflight runs (${BACKEND_CI_WORKFLOW}#${producerCiState.active.id}) for producer ${producerState.resolvedSha} did not succeed within ${preflightTimeoutMs}ms`,
              );
            }
            await sleep(pollIntervalMs);
            continue;
          }
          throw new Error(
            `E_RELEASE_DEPLOY_PREFLIGHT_MISSING: ${BACKEND_CI_WORKFLOW} did not succeed on main for producer commit ${producerState.resolvedSha}`,
          );
        }
      }
      return {
        backendCiRunId: ciState.succeeded.id,
        backendCiSha: ciState.resolvedSha,
        backendProducerRunId: producerState.succeeded.id,
        backendProducerSha: producerState.resolvedSha,
      };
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
    const ciShaSuffix = receipt.preflight.backendCiSha ? `@${receipt.preflight.backendCiSha.slice(0, 12)}` : "";
    const producerShaSuffix = receipt.preflight.backendProducerSha ? `@${receipt.preflight.backendProducerSha.slice(0, 12)}` : "";
    lines.push(
      `- Preflight: \`backend-ci.yml\` (#${receipt.preflight.backendCiRunId}${ciShaSuffix}), \`backend-release-artifacts.yml\` (#${receipt.preflight.backendProducerRunId}${producerShaSuffix})`,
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
  repoRoot = REPO_ROOT,
  workflowPushConfigs = null,
  inspectCommitRelation = defaultInspectCommitRelation,
}) {
  let stage = "validate";
  let ctx = null;
  let preflight = null;
  let deployImageRef = null;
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
      repoRoot,
      workflowPushConfigs,
      inspectCommitRelation,
    });

    const deploySha = preflight.backendProducerSha ?? ctx.sha;
    deployImageRef = `sha-${deploySha}`;

    stage = "deploy";
    deploy = await dispatchAndWaitHomeserverDeploy({
      repository: ctx.repository,
      sha: deploySha,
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
      imageRef: deployImageRef ?? ctx?.imageRef ?? null,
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
    imageRef: deployImageRef,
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
