#!/usr/bin/env node
import path from "node:path";
import { pathToFileURL } from "node:url";

const WATCHED_WORKFLOWS = new Map([
  ["Mobile Golden", ".github/workflows/mobile-golden.yml"],
  ["Mobile Native Integration", ".github/workflows/mobile-native-integration.yml"],
]);
const NOT_ACQUIRED_BY_RUNNER = /not acquired by runner/iu;
const RERUNNABLE_RUN_CONCLUSIONS = new Set(["cancelled", "failure"]);
const CLEAN_JOB_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);
const MAX_PAGES = 20;
const REQUEST_TIMEOUT_MS = 30000;

const fail = (message, exitCode = 1) => {
  const error = new Error(message);
  error.exitCode = exitCode;
  throw error;
};

export function isRunnerNotAcquiredAnnotation(annotation) {
  return typeof annotation?.message === "string" && NOT_ACQUIRED_BY_RUNNER.test(annotation.message);
}

function validateRun(run, { repository, runId }) {
  if (
    !run ||
    typeof run !== "object" ||
    Array.isArray(run) ||
    !Number.isSafeInteger(run.id) ||
    run.id !== runId ||
    typeof run.name !== "string" ||
    typeof run.path !== "string" ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    typeof run.status !== "string" ||
    (run.conclusion !== null && typeof run.conclusion !== "string") ||
    run.repository?.full_name !== repository ||
    typeof run.head_repository?.full_name !== "string"
  ) {
    fail("workflow run response is invalid");
  }
}

export function evaluateRunGate({ run, repository, runId }) {
  validateRun(run, { repository, runId });
  if (!WATCHED_WORKFLOWS.has(run.name)) return { action: "SKIP", reason: "UNWATCHED_WORKFLOW", jobIds: [] };
  if (run.path !== WATCHED_WORKFLOWS.get(run.name)) return { action: "SKIP", reason: "WORKFLOW_PATH_MISMATCH", jobIds: [] };
  if (run.run_attempt !== 1) return { action: "SKIP", reason: "ALREADY_ATTEMPTED", jobIds: [] };
  if (run.head_repository.full_name !== repository) return { action: "SKIP", reason: "FOREIGN_HEAD_REPOSITORY", jobIds: [] };
  if (run.status !== "completed") return { action: "SKIP", reason: "RUN_NOT_COMPLETED", jobIds: [] };
  if (!RERUNNABLE_RUN_CONCLUSIONS.has(run.conclusion)) return { action: "SKIP", reason: "RUN_CONCLUSION_NOT_RERUNNABLE", jobIds: [] };
  return null;
}

export function decideRerun({ run, repository, runId, jobs, annotationsByJob = new Map() }) {
  const gate = evaluateRunGate({ run, repository, runId });
  if (gate) return gate;
  if (!Array.isArray(jobs) || jobs.length === 0) fail("workflow jobs response is invalid");
  const jobIds = new Set();
  for (const job of jobs) {
    if (
      !job ||
      typeof job !== "object" ||
      Array.isArray(job) ||
      !Number.isSafeInteger(job.id) ||
      job.id <= 0 ||
      jobIds.has(job.id) ||
      typeof job.name !== "string" ||
      typeof job.status !== "string" ||
      (job.conclusion !== null && typeof job.conclusion !== "string") ||
      typeof job.check_run_url !== "string"
    ) {
      fail("workflow job response is invalid");
    }
    jobIds.add(job.id);
  }
  if (jobs.some((job) => job.status !== "completed")) return { action: "SKIP", reason: "JOB_NOT_COMPLETED", jobIds: [] };
  if (jobs.some((job) => job.conclusion !== "cancelled" && !CLEAN_JOB_CONCLUSIONS.has(job.conclusion))) {
    return { action: "SKIP", reason: "ACTUAL_FAILURE_PRESENT", jobIds: [] };
  }
  const cancelled = jobs.filter((job) => job.conclusion === "cancelled");
  if (cancelled.length === 0) return { action: "SKIP", reason: "NO_CANCELLED_JOB", jobIds: [] };
  for (const job of cancelled) {
    const annotations = annotationsByJob.get(job.id);
    if (!Array.isArray(annotations) || !annotations.some(isRunnerNotAcquiredAnnotation)) {
      return { action: "SKIP", reason: "MISSING_RUNNER_ACQUISITION_ANNOTATION", jobIds: [] };
    }
  }
  return {
    action: "RERUN",
    reason: "JOB_NOT_ACQUIRED_BY_RUNNER",
    jobIds: cancelled.map((job) => job.id).sort((left, right) => left - right),
  };
}

async function getJson(fetchImpl, url, token) {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== 200) fail(`GitHub API request failed with status ${response.status}`);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    fail("GitHub API response is not valid JSON");
  }
}

async function postRerun(fetchImpl, url, token) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: "{}",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status !== 201) fail(`rerun request failed with status ${response.status}`);
}

async function listJobs({ fetchImpl, baseUrl, repository, runId, token }) {
  const jobs = [];
  let totalCount = null;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await getJson(
      fetchImpl,
      `${baseUrl}/repos/${repository}/actions/runs/${runId}/jobs?filter=latest&per_page=100&page=${page}`,
      token,
    );
    if (
      !payload ||
      typeof payload !== "object" ||
      !Number.isSafeInteger(payload.total_count) ||
      payload.total_count < 0 ||
      !Array.isArray(payload.jobs) ||
      payload.jobs.length > 100
    ) {
      fail("workflow jobs response is invalid");
    }
    if (totalCount === null) totalCount = payload.total_count;
    if (payload.total_count !== totalCount) fail("workflow jobs pagination is inconsistent");
    jobs.push(...payload.jobs);
    if (jobs.length === totalCount) return jobs;
    if (jobs.length > totalCount || payload.jobs.length === 0) fail("workflow jobs pagination is inconsistent");
  }
  fail("workflow jobs pagination exceeds the page limit");
}

async function listAnnotations({ fetchImpl, baseUrl, repository, job, token }) {
  const match = /\/check-runs\/([1-9][0-9]*)$/u.exec(job.check_run_url);
  if (!match) fail("workflow job check run URL is invalid");
  const checkRunId = match[1];
  const annotations = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await getJson(
      fetchImpl,
      `${baseUrl}/repos/${repository}/check-runs/${checkRunId}/annotations?per_page=100&page=${page}`,
      token,
    );
    if (!Array.isArray(payload)) fail("check run annotations response is invalid");
    annotations.push(...payload);
    if (payload.length < 100) return annotations;
  }
  fail("check run annotations pagination exceeds the page limit");
}

export async function runAutoRerun({
  environment = process.env,
  fetchImpl = fetch,
  log = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  const repository = environment.GITHUB_REPOSITORY;
  if (typeof repository !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repository)) {
    fail("GITHUB_REPOSITORY is invalid");
  }
  const rawRunId = environment.RERUN_RUN_ID;
  if (typeof rawRunId !== "string" || !/^[1-9][0-9]*$/u.test(rawRunId)) fail("RERUN_RUN_ID is invalid");
  const runId = Number(rawRunId);
  if (!Number.isSafeInteger(runId)) fail("RERUN_RUN_ID is invalid");
  const token = environment.GH_TOKEN ?? environment.GITHUB_TOKEN;
  if (typeof token !== "string" || !token) fail("GH_TOKEN is required");
  let apiUrl;
  try {
    apiUrl = new URL(environment.GITHUB_API_URL || "https://api.github.com");
  } catch {
    fail("GITHUB_API_URL is invalid");
  }
  if (apiUrl.protocol !== "https:" || apiUrl.username || apiUrl.password || apiUrl.search || apiUrl.hash) {
    fail("GITHUB_API_URL is invalid");
  }
  const baseUrl = apiUrl.toString().replace(/\/+$/u, "");
  const run = await getJson(fetchImpl, `${baseUrl}/repos/${repository}/actions/runs/${runId}`, token);
  const gate = evaluateRunGate({ run, repository, runId });
  if (gate) {
    log(`skip reason=${gate.reason} run_id=${runId}`);
    return gate;
  }
  const jobs = await listJobs({ fetchImpl, baseUrl, repository, runId, token });
  const annotationsByJob = new Map();
  for (const job of jobs.filter((entry) => entry.conclusion === "cancelled")) {
    annotationsByJob.set(job.id, await listAnnotations({ fetchImpl, baseUrl, repository, job, token }));
  }
  const decision = decideRerun({ run, repository, runId, jobs, annotationsByJob });
  if (decision.action === "SKIP") {
    log(`skip reason=${decision.reason} run_id=${runId}`);
    return decision;
  }
  for (const jobId of decision.jobIds) {
    await postRerun(fetchImpl, `${baseUrl}/repos/${repository}/actions/jobs/${jobId}/rerun`, token);
    log(`rerun job_id=${jobId} run_id=${runId}`);
  }
  return decision;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runAutoRerun().catch((error) => {
    process.stderr.write(`rerun-unacquired-runner-jobs: ${error.message}\n`);
    process.exitCode = error.exitCode ?? 1;
  });
}
