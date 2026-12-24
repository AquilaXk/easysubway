import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  decideRerun,
  evaluateRunGate,
  isRunnerNotAcquiredAnnotation,
  runAutoRerun,
} from "./rerun-unacquired-runner-jobs.mjs";

const repository = "owner/repo";
const runId = 42;
const notAcquiredAnnotation = {
  message: "The job was not acquired by Runner of type hosted even after multiple attempts",
};

function workflowRun(overrides = {}) {
  return {
    id: runId,
    name: "Mobile Golden",
    path: ".github/workflows/mobile-golden.yml",
    run_attempt: 1,
    status: "completed",
    conclusion: "cancelled",
    repository: { full_name: repository },
    head_repository: { full_name: repository },
    ...overrides,
  };
}

function workflowJob(id, conclusion, overrides = {}) {
  return {
    id,
    name: `job-${id}`,
    status: "completed",
    conclusion,
    check_run_url: `https://api.github.com/repos/${repository}/check-runs/${1000 + id}`,
    ...overrides,
  };
}

function response(status, payload) {
  return {
    status,
    text: async () => (payload === undefined ? "" : JSON.stringify(payload)),
  };
}

test("rerun decision selects cancelled jobs annotated as not acquired by a runner", () => {
  const decision = decideRerun({
    run: workflowRun(),
    repository,
    runId,
    jobs: [workflowJob(7, "cancelled"), workflowJob(8, "success"), workflowJob(9, "skipped")],
    annotationsByJob: new Map([[7, [notAcquiredAnnotation]]]),
  });
  assert.deepEqual(decision, {
    action: "RERUN",
    reason: "JOB_NOT_ACQUIRED_BY_RUNNER",
    jobIds: [7],
  });
});

test("rerun decision refuses a mixed run containing an actual failure", () => {
  const decision = decideRerun({
    run: workflowRun(),
    repository,
    runId,
    jobs: [workflowJob(7, "cancelled"), workflowJob(8, "failure")],
    annotationsByJob: new Map([[7, [notAcquiredAnnotation]]]),
  });
  assert.deepEqual(decision, { action: "SKIP", reason: "ACTUAL_FAILURE_PRESENT", jobIds: [] });
});

test("rerun decision refuses cancelled jobs without the runner acquisition annotation", () => {
  for (const annotations of [[], [{ message: "Workflow cancelled by a newer commit" }], undefined]) {
    const annotationsByJob = annotations === undefined ? new Map() : new Map([[7, annotations]]);
    const decision = decideRerun({
      run: workflowRun(),
      repository,
      runId,
      jobs: [workflowJob(7, "cancelled"), workflowJob(8, "success")],
      annotationsByJob,
    });
    assert.deepEqual(decision, {
      action: "SKIP",
      reason: "MISSING_RUNNER_ACQUISITION_ANNOTATION",
      jobIds: [],
    });
  }
  assert.equal(isRunnerNotAcquiredAnnotation(notAcquiredAnnotation), true);
  assert.equal(isRunnerNotAcquiredAnnotation({ message: "Runner acquisition succeeded" }), false);
  assert.equal(isRunnerNotAcquiredAnnotation(undefined), false);
});

test("rerun decision runs again on attempt two when the runner was not acquired", () => {
  const run = workflowRun({ run_attempt: 2 });
  assert.deepEqual(
    decideRerun({
      run,
      repository,
      runId,
      jobs: [workflowJob(7, "cancelled"), workflowJob(8, "success")],
      annotationsByJob: new Map([[7, [notAcquiredAnnotation]]]),
    }),
    { action: "RERUN", reason: "JOB_NOT_ACQUIRED_BY_RUNNER", jobIds: [7] },
  );
});

test("rerun decision never runs again from attempt three", () => {
  const run = workflowRun({ run_attempt: 3 });
  assert.deepEqual(evaluateRunGate({ run, repository, runId }), {
    action: "SKIP",
    reason: "ALREADY_ATTEMPTED",
    jobIds: [],
  });
  assert.deepEqual(
    decideRerun({
      run,
      repository,
      runId,
      jobs: [workflowJob(7, "cancelled")],
      annotationsByJob: new Map([[7, [notAcquiredAnnotation]]]),
    }),
    { action: "SKIP", reason: "ALREADY_ATTEMPTED", jobIds: [] },
  );
});

test("rerun decision skips unwatched workflows, mismatched paths, forks, and successes", () => {
  const cases = [
    [workflowRun({ name: "CI" }), "UNWATCHED_WORKFLOW"],
    [workflowRun({ path: ".github/workflows/other.yml" }), "WORKFLOW_PATH_MISMATCH"],
    [workflowRun({ head_repository: { full_name: "fork/repo" } }), "FOREIGN_HEAD_REPOSITORY"],
    [workflowRun({ conclusion: "success" }), "RUN_CONCLUSION_NOT_RERUNNABLE"],
  ];
  for (const [run, reason] of cases) {
    assert.deepEqual(evaluateRunGate({ run, repository, runId }), {
      action: "SKIP",
      reason,
      jobIds: [],
    });
  }
});

test("auto rerun reruns only annotated cancelled jobs through the API", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    if (url === `https://api.github.test/repos/${repository}/actions/runs/${runId}` && init.method === "GET") {
      return response(200, workflowRun());
    }
    if (url.includes("/actions/runs/42/jobs?")) {
      return response(200, {
        total_count: 2,
        jobs: [workflowJob(7, "cancelled"), workflowJob(8, "success")],
      });
    }
    if (url.includes("/check-runs/1007/annotations?")) return response(200, [notAcquiredAnnotation]);
    if (url === `https://api.github.test/repos/${repository}/actions/jobs/7/rerun` && init.method === "POST") {
      return response(201);
    }
    throw new Error(`unexpected request: ${init.method} ${url}`);
  };
  const logs = [];
  const decision = await runAutoRerun({
    environment: {
      GITHUB_REPOSITORY: repository,
      RERUN_RUN_ID: String(runId),
      GH_TOKEN: "test-token",
      GITHUB_API_URL: "https://api.github.test",
    },
    fetchImpl,
    log: (line) => logs.push(line),
  });
  assert.equal(decision.action, "RERUN");
  assert.deepEqual(decision.jobIds, [7]);
  const posts = calls.filter((call) => call.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, `https://api.github.test/repos/${repository}/actions/jobs/7/rerun`);
  assert.equal(posts[0].headers.Authorization, "Bearer test-token");
  assert.match(logs.join("\n"), /rerun job_id=7 run_id=42/);
});

test("auto rerun makes no rerun request when a real failure is mixed in", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method });
    if (url.endsWith(`/actions/runs/${runId}`)) return response(200, workflowRun());
    if (url.includes(`/actions/runs/${runId}/jobs?`)) {
      return response(200, {
        total_count: 2,
        jobs: [workflowJob(7, "cancelled"), workflowJob(8, "failure")],
      });
    }
    if (url.includes("/check-runs/1007/annotations?")) return response(200, [notAcquiredAnnotation]);
    throw new Error(`unexpected request: ${init.method} ${url}`);
  };
  const logs = [];
  const decision = await runAutoRerun({
    environment: {
      GITHUB_REPOSITORY: repository,
      RERUN_RUN_ID: String(runId),
      GH_TOKEN: "test-token",
      GITHUB_API_URL: "https://api.github.test",
    },
    fetchImpl,
    log: (line) => logs.push(line),
  });
  assert.equal(decision.action, "SKIP");
  assert.equal(decision.reason, "ACTUAL_FAILURE_PRESENT");
  assert.equal(calls.some((call) => call.method === "POST"), false);
  assert.match(logs.join("\n"), /skip reason=ACTUAL_FAILURE_PRESENT run_id=42/);
});

test("auto rerun rejects invalid environment identity before any request", async () => {
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    throw new Error("request must not be sent");
  };
  await assert.rejects(
    runAutoRerun({
      environment: {
        GITHUB_REPOSITORY: repository,
        RERUN_RUN_ID: "../escape",
        GH_TOKEN: "test-token",
      },
      fetchImpl,
    }),
    /RERUN_RUN_ID is invalid/,
  );
  assert.equal(requests, 0);
});

test("workflow watches mobile macOS workflows with minimal permissions on the default branch", async () => {
  const workflow = await readFile(
    new URL("../../.github/workflows/rerun-unacquired-runner-jobs.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    workflow,
    /on:\n  workflow_run:\n    workflows: \["Mobile Golden", "Mobile Native Integration"\]\n    types: \[completed\]/,
  );
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.match(
    workflow,
    /    permissions:\n      actions: write\n      checks: read\n      contents: read\n    steps:/,
  );
  assert.match(
    workflow,
    /uses: actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1\n        with:\n          ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n          persist-credentials: false/,
  );
  assert.doesNotMatch(workflow, /contents: write|pull-requests: write|issues: write|secrets: inherit/);
  assert.match(workflow, /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/);
  assert.match(
    workflow,
    /\(github\.event\.workflow_run\.run_attempt == 1 \|\| github\.event\.workflow_run\.run_attempt == 2\)/,
  );
  assert.match(workflow, /run: node tools\/ci\/rerun-unacquired-runner-jobs\.mjs/);
});
