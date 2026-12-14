import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_REPOSITORY,
  HOMESERVER_DEPLOY_WORKFLOW,
  dispatchAndWaitHomeserverDeploy,
  formatHomeserverDeployRunName,
  parseCliArgs,
  renderAutoDeploySummaryMarkdown,
  requirePrebuiltBackendRelease,
  runReleaseHomeserverAutoDeploy,
  validateReleaseDeployContext,
} from "./dispatch-homeserver-deploy.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const VALID_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const EXPECTED_TITLE = formatHomeserverDeployRunName({ action: "deploy", imageRef: `sha-${VALID_SHA}` });

function readRepo(relPath) {
  return readFileSync(path.join(REPO_ROOT, relPath), "utf8");
}

function makeProbeResponse(status, body, headers = {}) {
  return new Response(body, { status, headers });
}

function createPassingProbeFetch() {
  return async (url) => {
    if (url.endsWith("/actuator/health/readiness")) {
      return makeProbeResponse(200, JSON.stringify({ status: "UP" }), {
        "cache-control": "public, max-age=1",
      });
    }
    return makeProbeResponse(404, "not found");
  };
}

test("validateReleaseDeployContext blocks rehearsal mode fail-closed across all trigger combinations", () => {
  for (const rehearsal of [true, "true", "TRUE", "1"]) {
    assert.throws(
      () =>
        validateReleaseDeployContext({
          eventName: "workflow_dispatch",
          ref: "refs/heads/main",
          sha: VALID_SHA,
          rehearsal,
          datapackCandidateRunId: "",
          playUpload: "internal",
        }),
      /E_RELEASE_DEPLOY_BLOCKED_REHEARSAL/,
    );
    assert.throws(
      () =>
        validateReleaseDeployContext({
          eventName: "push",
          ref: "refs/tags/v1.0.0",
          sha: VALID_SHA,
          rehearsal,
          datapackCandidateRunId: "",
          playUpload: "none",
        }),
      /E_RELEASE_DEPLOY_BLOCKED_REHEARSAL/,
    );
  }
});

test("validateReleaseDeployContext blocks datapack compatibility dispatch for both string and numeric run IDs", () => {
  for (const candidateRunId of ["49183902145", 49183902145]) {
    assert.throws(
      () =>
        validateReleaseDeployContext({
          eventName: "workflow_dispatch",
          ref: "refs/heads/main",
          sha: VALID_SHA,
          rehearsal: false,
          datapackCandidateRunId: candidateRunId,
          androidRcSigningMode: "production-upload-key",
          playUpload: "internal",
        }),
      /E_RELEASE_DEPLOY_BLOCKED_DATAPACK_CHAIN/,
    );
  }
});

test("validateReleaseDeployContext accepts real tag push or main play_upload=internal and rejects non-release triggers", () => {
  const tagCtx = validateReleaseDeployContext({
    eventName: "push",
    ref: "refs/tags/v1.2.3",
    sha: VALID_SHA,
    rehearsal: false,
    datapackCandidateRunId: "",
    playUpload: "",
  });
  assert.equal(tagCtx.triggerMode, "tag-release");
  assert.equal(tagCtx.imageRef, `sha-${VALID_SHA}`);
  assert.equal(tagCtx.repository, DEFAULT_REPOSITORY);

  const dispatchCtx = validateReleaseDeployContext({
    eventName: "workflow_dispatch",
    ref: "refs/heads/main",
    sha: VALID_SHA,
    rehearsal: "false",
    datapackCandidateRunId: "",
    androidRcSigningMode: "production-upload-key",
    playUpload: "internal",
  });
  assert.equal(dispatchCtx.triggerMode, "play-internal-release");
  assert.equal(dispatchCtx.imageRef, `sha-${VALID_SHA}`);

  // Build-only workflow_dispatch (play_upload=none) or non-production signing must not deploy production backend.
  assert.throws(
    () =>
      validateReleaseDeployContext({
        eventName: "workflow_dispatch",
        ref: "refs/heads/main",
        sha: VALID_SHA,
        rehearsal: false,
        datapackCandidateRunId: "",
        androidRcSigningMode: "production-upload-key",
        playUpload: "none",
      }),
    /E_RELEASE_DEPLOY_TRIGGER_NOT_ELIGIBLE/,
  );
  assert.throws(
    () =>
      validateReleaseDeployContext({
        eventName: "workflow_dispatch",
        ref: "refs/heads/main",
        sha: VALID_SHA,
        rehearsal: false,
        datapackCandidateRunId: "",
        androidRcSigningMode: "ci-self-signed",
        playUpload: "internal",
      }),
    /E_RELEASE_DEPLOY_TRIGGER_NOT_ELIGIBLE/,
  );

  // Non-main workflow_dispatch, non-semver tag, or branch push must fail closed.
  for (const invalid of [
    { eventName: "workflow_dispatch", ref: "refs/heads/feat/test", androidRcSigningMode: "production-upload-key", playUpload: "internal" },
    { eventName: "push", ref: "refs/heads/main", playUpload: "none" },
    { eventName: "push", ref: "refs/tags/v1.0.0-rc1", playUpload: "none" },
    { eventName: "pull_request", ref: "refs/pull/1/merge", playUpload: "none" },
  ]) {
    assert.throws(
      () =>
        validateReleaseDeployContext({
          ...invalid,
          sha: VALID_SHA,
          rehearsal: false,
          datapackCandidateRunId: "",
        }),
      /E_RELEASE_DEPLOY_TRIGGER_NOT_ELIGIBLE/,
    );
  }

  // Malformed SHA or foreign repository must fail closed.
  assert.throws(
    () =>
      validateReleaseDeployContext({
        eventName: "push",
        ref: "refs/tags/v1.0.0",
        sha: "ABCDEF",
        rehearsal: false,
      }),
    /E_RELEASE_DEPLOY_INVALID_SHA/,
  );
  assert.throws(
    () =>
      validateReleaseDeployContext({
        eventName: "push",
        ref: "refs/tags/v1.0.0",
        sha: VALID_SHA,
        rehearsal: false,
        repository: "evil/easysubway",
      }),
    /E_RELEASE_DEPLOY_INVALID_REPOSITORY/,
  );
});

test("requirePrebuiltBackendRelease enforces successful main runs, waits for in-flight runs, and fails closed on failure or timeout", async () => {
  const ok = await requirePrebuiltBackendRelease({
    repository: DEFAULT_REPOSITORY,
    sha: VALID_SHA,
    ghApi: async (endpoint) => {
      if (endpoint.includes("backend-ci.yml")) {
        return {
          workflow_runs: [
            { id: 101, head_sha: OTHER_SHA, head_branch: "main", status: "completed", conclusion: "success" },
            { id: 102, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" },
          ],
        };
      }
      if (endpoint.includes("backend-release-artifacts.yml")) {
        return {
          workflow_runs: [{ id: 202, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }],
        };
      }
      throw new Error(`unexpected endpoint: ${endpoint}`);
    },
  });
  assert.deepEqual(ok, { backendCiRunId: 102, backendProducerRunId: 202 });

  // Waits while Backend CI / Backend Producer are queued/in_progress on main for exact SHA.
  let clock = Date.parse("2026-12-14T02:00:00Z");
  let ciPoll = 0;
  let producerPoll = 0;
  const waited = await requirePrebuiltBackendRelease({
    repository: DEFAULT_REPOSITORY,
    sha: VALID_SHA,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    pollIntervalMs: 1_000,
    preflightTimeoutMs: 10_000,
    ghApi: async (endpoint) => {
      if (endpoint.includes("backend-ci.yml")) {
        ciPoll += 1;
        return {
          workflow_runs: [
            {
              id: 103,
              head_sha: VALID_SHA,
              head_branch: "main",
              status: ciPoll < 2 ? "in_progress" : "completed",
              conclusion: ciPoll < 2 ? null : "success",
            },
          ],
        };
      }
      producerPoll += 1;
      return {
        workflow_runs: [
          {
            id: 203,
            head_sha: VALID_SHA,
            head_branch: "main",
            status: producerPoll < 3 ? "queued" : "completed",
            conclusion: producerPoll < 3 ? null : "success",
          },
        ],
      };
    },
  });
  assert.deepEqual(waited, { backendCiRunId: 103, backendProducerRunId: 203 });
  assert.equal(producerPoll, 3);

  // Terminal failure fails closed immediately without waiting for timeout.
  let failedCalls = 0;
  await assert.rejects(
    requirePrebuiltBackendRelease({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      ghApi: async (endpoint) => {
        if (endpoint.includes("backend-ci.yml")) {
          failedCalls += 1;
          return { workflow_runs: [{ id: 101, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "failure" }] };
        }
        return { workflow_runs: [{ id: 202, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }] };
      },
    }),
    /E_RELEASE_DEPLOY_PREFLIGHT_MISSING:.*backend-ci\.yml/,
  );
  assert.equal(failedCalls, 1);

  // Missing Backend Immutable Image Producer fails closed immediately.
  await assert.rejects(
    requirePrebuiltBackendRelease({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      ghApi: async (endpoint) => {
        if (endpoint.includes("backend-ci.yml")) {
          return { workflow_runs: [{ id: 102, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }] };
        }
        return { workflow_runs: [] };
      },
    }),
    /E_RELEASE_DEPLOY_PREFLIGHT_MISSING:.*backend-release-artifacts\.yml/,
  );

  // Stuck in-progress run fails closed with timeout.
  clock = Date.parse("2026-12-14T02:00:00Z");
  await assert.rejects(
    requirePrebuiltBackendRelease({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 1_000,
      preflightTimeoutMs: 2_000,
      ghApi: async (endpoint) => {
        if (endpoint.includes("backend-ci.yml")) {
          return { workflow_runs: [{ id: 105, head_sha: VALID_SHA, head_branch: "main", status: "in_progress", conclusion: null }] };
        }
        return { workflow_runs: [{ id: 205, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }] };
      },
    }),
    /E_RELEASE_DEPLOY_PREFLIGHT_TIMEOUT:.*backend-ci\.yml#105/,
  );
});

test("dispatchAndWaitHomeserverDeploy correlates exact display_title, ignores concurrent datapack deploys, and survives bounded transient API errors", async () => {
  const dispatched = [];
  let clock = Date.parse("2026-12-14T02:00:00Z");
  let listCalls = 0;
  let viewCalls = 0;

  const result = await dispatchAndWaitHomeserverDeploy({
    repository: DEFAULT_REPOSITORY,
    sha: VALID_SHA,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    pollIntervalMs: 1_000,
    discoverTimeoutMs: 10_000,
    deployTimeoutMs: 10_000,
    ghDispatch: async (payload) => {
      dispatched.push(payload);
    },
    ghApi: async (endpoint) => {
      if (endpoint.includes(`/workflows/${HOMESERVER_DEPLOY_WORKFLOW}/runs`)) {
        listCalls += 1;
        if (listCalls === 1) {
          return {
            workflow_runs: [
              {
                id: 500,
                created_at: "2026-12-14T01:59:50Z",
                head_branch: "main",
                display_title: EXPECTED_TITLE,
                triggering_actor: { login: "github-actions[bot]" },
              },
            ],
          };
        }
        if (listCalls === 2) {
          // Concurrent datapack chain run (display_title = deploy main) and foreign actor run must both be ignored.
          return {
            workflow_runs: [
              {
                id: 501,
                created_at: "2026-12-14T02:00:01Z",
                head_branch: "main",
                display_title: formatHomeserverDeployRunName({ action: "deploy", imageRef: "main" }),
                triggering_actor: { login: "github-actions[bot]" },
              },
              {
                id: 502,
                created_at: "2026-12-14T02:00:01Z",
                head_branch: "main",
                display_title: EXPECTED_TITLE,
                triggering_actor: { login: "stranger" },
              },
              {
                id: 500,
                created_at: "2026-12-14T01:59:50Z",
                head_branch: "main",
                display_title: EXPECTED_TITLE,
                triggering_actor: { login: "github-actions[bot]" },
              },
            ],
          };
        }
        if (listCalls === 3) {
          throw new Error("HTTP 502 Bad Gateway (transient)");
        }
        return {
          workflow_runs: [
            {
              id: 503,
              created_at: "2026-12-14T02:00:02Z",
              head_branch: "main",
              head_sha: VALID_SHA,
              display_title: EXPECTED_TITLE,
              html_url: "https://github.com/AquilaXk/easysubway/actions/runs/503",
              triggering_actor: { login: "github-actions[bot]" },
            },
            {
              id: 501,
              created_at: "2026-12-14T02:00:01Z",
              head_branch: "main",
              display_title: formatHomeserverDeployRunName({ action: "deploy", imageRef: "main" }),
              triggering_actor: { login: "github-actions[bot]" },
            },
          ],
        };
      }
      if (endpoint === `repos/${DEFAULT_REPOSITORY}/actions/runs/503`) {
        viewCalls += 1;
        if (viewCalls === 1) {
          throw new Error("HTTP 503 Service Unavailable (transient)");
        }
        return {
          id: 503,
          status: viewCalls < 3 ? "in_progress" : "completed",
          conclusion: viewCalls < 3 ? null : "success",
          head_sha: VALID_SHA,
          display_title: EXPECTED_TITLE,
          html_url: "https://github.com/AquilaXk/easysubway/actions/runs/503",
        };
      }
      throw new Error(`unexpected endpoint: ${endpoint}`);
    },
  });

  assert.deepEqual(dispatched, [
    {
      repository: DEFAULT_REPOSITORY,
      workflow: HOMESERVER_DEPLOY_WORKFLOW,
      ref: "main",
      inputs: {
        action: "deploy",
        image_ref: `sha-${VALID_SHA}`,
      },
    },
  ]);
  assert.equal(result.runId, 503);
  assert.equal(result.conclusion, "success");
  assert.equal(result.imageRef, `sha-${VALID_SHA}`);
  assert.equal(result.displayTitle, EXPECTED_TITLE);
});

test("dispatchAndWaitHomeserverDeploy fails closed on failed conclusion, discovery timeout, deploy timeout, and persistent API errors", async () => {
  // Failed deploy conclusion.
  let clock = Date.parse("2026-12-14T02:00:00Z");
  let listCalls = 0;
  await assert.rejects(
    dispatchAndWaitHomeserverDeploy({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 1_000,
      discoverTimeoutMs: 5_000,
      deployTimeoutMs: 5_000,
      ghDispatch: async () => {},
      ghApi: async (endpoint) => {
        if (endpoint.includes("/runs?")) {
          listCalls += 1;
          return {
            workflow_runs:
              listCalls === 1
                ? []
                : [
                    {
                      id: 600,
                      created_at: "2026-12-14T02:00:01Z",
                      head_branch: "main",
                      display_title: EXPECTED_TITLE,
                      triggering_actor: { login: "github-actions[bot]" },
                    },
                  ],
          };
        }
        return {
          id: 600,
          status: "completed",
          conclusion: "failure",
          html_url: "https://github.com/AquilaXk/easysubway/actions/runs/600",
        };
      },
    }),
    /E_RELEASE_DEPLOY_FAILED:.*600.*failure/,
  );

  // Discovery timeout.
  clock = Date.parse("2026-12-14T02:00:00Z");
  await assert.rejects(
    dispatchAndWaitHomeserverDeploy({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 1_000,
      discoverTimeoutMs: 2_000,
      deployTimeoutMs: 5_000,
      ghDispatch: async () => {},
      ghApi: async () => ({ workflow_runs: [] }),
    }),
    /E_RELEASE_DEPLOY_DISPATCH_NOT_FOUND/,
  );

  // Deploy completion timeout.
  clock = Date.parse("2026-12-14T02:00:00Z");
  listCalls = 0;
  await assert.rejects(
    dispatchAndWaitHomeserverDeploy({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 1_000,
      discoverTimeoutMs: 5_000,
      deployTimeoutMs: 2_000,
      ghDispatch: async () => {},
      ghApi: async (endpoint) => {
        if (endpoint.includes("/runs?")) {
          listCalls += 1;
          return {
            workflow_runs:
              listCalls === 1
                ? []
                : [
                    {
                      id: 700,
                      created_at: "2026-12-14T02:00:01Z",
                      head_branch: "main",
                      display_title: EXPECTED_TITLE,
                      triggering_actor: { login: "github-actions[bot]" },
                    },
                  ],
          };
        }
        return { id: 700, status: "in_progress", conclusion: null };
      },
    }),
    /E_RELEASE_DEPLOY_TIMEOUT:.*700/,
  );

  // Persistent consecutive API errors exceed maxConsecutivePollErrors and fail closed.
  clock = Date.parse("2026-12-14T02:00:00Z");
  listCalls = 0;
  await assert.rejects(
    dispatchAndWaitHomeserverDeploy({
      repository: DEFAULT_REPOSITORY,
      sha: VALID_SHA,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      pollIntervalMs: 1_000,
      discoverTimeoutMs: 30_000,
      deployTimeoutMs: 30_000,
      maxConsecutivePollErrors: 2,
      ghDispatch: async () => {},
      ghApi: async (endpoint) => {
        if (endpoint.includes("/runs?")) {
          listCalls += 1;
          if (listCalls === 1) return { workflow_runs: [] };
          throw new Error("HTTP 500 Internal Server Error");
        }
        throw new Error(`unexpected endpoint: ${endpoint}`);
      },
    }),
    /HTTP 500 Internal Server Error/,
  );
  assert.equal(listCalls, 4); // 1 beforePayload + 3 consecutive failures (>2)
});

test("runReleaseHomeserverAutoDeploy persists PASS receipts and also persists FAIL receipts and summaries on preflight, deploy, and probe failures", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "release-autodeploy-test-"));
  try {
    const outPath = path.join(dir, "receipt.json");
    const summaryPath = path.join(dir, "summary.md");
    let clock = Date.parse("2026-12-14T02:10:00Z");
    let listCalls = 0;

    const ghApi = async (endpoint) => {
      if (endpoint.includes("backend-ci.yml")) {
        return { workflow_runs: [{ id: 1001, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }] };
      }
      if (endpoint.includes("backend-release-artifacts.yml")) {
        return { workflow_runs: [{ id: 1002, head_sha: VALID_SHA, head_branch: "main", status: "completed", conclusion: "success" }] };
      }
      if (endpoint.includes(`/workflows/${HOMESERVER_DEPLOY_WORKFLOW}/runs`)) {
        listCalls += 1;
        return {
          workflow_runs:
            listCalls === 1
              ? []
              : [
                  {
                    id: 2001,
                    created_at: "2026-12-14T02:10:01Z",
                    head_branch: "main",
                    head_sha: VALID_SHA,
                    display_title: EXPECTED_TITLE,
                    html_url: "https://github.com/AquilaXk/easysubway/actions/runs/2001",
                    triggering_actor: { login: "github-actions[bot]" },
                  },
                ],
        };
      }
      if (endpoint === `repos/${DEFAULT_REPOSITORY}/actions/runs/2001`) {
        return {
          id: 2001,
          status: "completed",
          conclusion: "success",
          head_sha: VALID_SHA,
          display_title: EXPECTED_TITLE,
          html_url: "https://github.com/AquilaXk/easysubway/actions/runs/2001",
        };
      }
      throw new Error(`unexpected endpoint: ${endpoint}`);
    };

    const receipt = await runReleaseHomeserverAutoDeploy({
      eventName: "push",
      ref: "refs/tags/v1.0.0",
      sha: VALID_SHA,
      rehearsal: false,
      datapackCandidateRunId: "",
      playUpload: "",
      baseUrl: "https://easysubway-api.aquilaxk.site",
      outputPath: outPath,
      summaryPath,
      ghApi,
      ghDispatch: async () => {},
      fetchImpl: createPassingProbeFetch(),
      sleep: async (ms) => {
        clock += ms;
      },
      now: () => clock,
      probeRetries: 1,
      probeRetryDelayMs: 0,
    });

    assert.equal(receipt.status, "PASS");
    assert.equal(receipt.failedStage, null);
    assert.equal(receipt.triggerMode, "tag-release");
    assert.equal(receipt.imageRef, `sha-${VALID_SHA}`);
    assert.equal(receipt.deploy.runId, 2001);
    assert.equal(receipt.postReleaseCheck.status, "PASS");
    assert.deepEqual(JSON.parse(readFileSync(outPath, "utf8")), receipt);
    assert.match(readFileSync(summaryPath, "utf8"), /Release -> Home Server Auto-Deploy \(PASS\)/);
    assert.match(renderAutoDeploySummaryMarkdown(receipt), /sha-aaaaaaaa/);

    // Preflight failure must still write structured FAIL receipt JSON and failure Markdown summary.
    const preflightFailOut = path.join(dir, "preflight-fail.json");
    const preflightFailSummary = path.join(dir, "preflight-fail.md");
    await assert.rejects(
      runReleaseHomeserverAutoDeploy({
        eventName: "push",
        ref: "refs/tags/v1.0.0",
        sha: VALID_SHA,
        rehearsal: false,
        outputPath: preflightFailOut,
        summaryPath: preflightFailSummary,
        ghApi: async () => ({ workflow_runs: [] }),
        ghDispatch: async () => {},
        fetchImpl: createPassingProbeFetch(),
        sleep: async (ms) => {
          clock += ms;
        },
        now: () => clock,
      }),
      /E_RELEASE_DEPLOY_PREFLIGHT_MISSING/,
    );
    const preflightReceipt = JSON.parse(readFileSync(preflightFailOut, "utf8"));
    assert.equal(preflightReceipt.status, "FAIL");
    assert.equal(preflightReceipt.failedStage, "preflight");
    assert.match(preflightReceipt.errorMessage, /E_RELEASE_DEPLOY_PREFLIGHT_MISSING/);
    assert.equal(preflightReceipt.preflight, null);
    assert.equal(preflightReceipt.deploy, null);
    assert.match(readFileSync(preflightFailSummary, "utf8"), /Failed Stage: `preflight`/);

    // Deploy failure must preserve preflight details in FAIL receipt JSON and summary.
    const deployFailOut = path.join(dir, "deploy-fail.json");
    const deployFailSummary = path.join(dir, "deploy-fail.md");
    listCalls = 0;
    await assert.rejects(
      runReleaseHomeserverAutoDeploy({
        eventName: "push",
        ref: "refs/tags/v1.0.0",
        sha: VALID_SHA,
        rehearsal: false,
        outputPath: deployFailOut,
        summaryPath: deployFailSummary,
        ghApi: async (endpoint) => {
          if (endpoint === `repos/${DEFAULT_REPOSITORY}/actions/runs/2001`) {
            return { id: 2001, status: "completed", conclusion: "failure", html_url: "https://github.com/AquilaXk/easysubway/actions/runs/2001" };
          }
          return ghApi(endpoint);
        },
        ghDispatch: async () => {},
        fetchImpl: createPassingProbeFetch(),
        sleep: async (ms) => {
          clock += ms;
        },
        now: () => clock,
      }),
      /E_RELEASE_DEPLOY_FAILED/,
    );
    const deployFailReceipt = JSON.parse(readFileSync(deployFailOut, "utf8"));
    assert.equal(deployFailReceipt.status, "FAIL");
    assert.equal(deployFailReceipt.failedStage, "deploy");
    assert.deepEqual(deployFailReceipt.preflight, { backendCiRunId: 1001, backendProducerRunId: 1002 });
    assert.equal(deployFailReceipt.deploy, null);
    assert.match(readFileSync(deployFailSummary, "utf8"), /Failed Stage: `deploy`/);

    // Post-release check failure (e.g. exposed blocked path) must persist FAIL receipt and fail closed.
    const probeFailOut = path.join(dir, "probe-fail.json");
    listCalls = 0;
    await assert.rejects(
      runReleaseHomeserverAutoDeploy({
        eventName: "push",
        ref: "refs/tags/v1.0.0",
        sha: VALID_SHA,
        rehearsal: false,
        baseUrl: "https://easysubway-api.aquilaxk.site",
        outputPath: probeFailOut,
        ghApi,
        ghDispatch: async () => {},
        fetchImpl: async (url) => {
          if (url.endsWith("/actuator/health/readiness")) {
            return makeProbeResponse(200, JSON.stringify({ status: "UP" }), {
              "cache-control": "public, max-age=1",
            });
          }
          if (url.endsWith("/actuator/prometheus")) {
            return makeProbeResponse(200, "leaked metrics");
          }
          return makeProbeResponse(404, "not found");
        },
        sleep: async (ms) => {
          clock += ms;
        },
        now: () => clock,
        probeRetries: 1,
        probeRetryDelayMs: 0,
      }),
      /E_POST_RELEASE_CHECK_FAILED/,
    );
    const probeFailReceipt = JSON.parse(readFileSync(probeFailOut, "utf8"));
    assert.equal(probeFailReceipt.status, "FAIL");
    assert.equal(probeFailReceipt.failedStage, "post-release-check");
    assert.equal(probeFailReceipt.deploy.runId, 2001);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parseCliArgs rejects unknown flags and missing flag values", () => {
  assert.throws(() => parseCliArgs(["--bogus"]), /E_RELEASE_DEPLOY_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--output"]), /E_RELEASE_DEPLOY_INVALID_ARG/);
  assert.deepEqual(parseCliArgs(["--output", "/tmp/a.json", "--summary", "/tmp/s.md", "--base-url", "https://easysubway-api.aquilaxk.site"]), {
    outputPath: "/tmp/a.json",
    summaryPath: "/tmp/s.md",
    baseUrl: "https://easysubway-api.aquilaxk.site",
  });
});

test("release-artifacts.yml wires homeserver-auto-deploy strictly for non-cancelled non-rehearsal real releases and homeserver-deploy.yml pins deterministic run-name", () => {
  const releaseWorkflow = readRepo(".github/workflows/release-artifacts.yml");
  const homeserverDeploy = readRepo(".github/workflows/homeserver-deploy.yml");
  const datapackChain = readRepo(".github/workflows/datapack-release-cross-repo-chain.yml");

  const autoDeployStart = releaseWorkflow.indexOf("\n  homeserver-auto-deploy:\n");
  assert.notEqual(autoDeployStart, -1, "homeserver-auto-deploy job must exist in release-artifacts.yml");
  const nextJobOffset = releaseWorkflow.slice(autoDeployStart + 1).search(/\n  [A-Za-z0-9_-]+:\n/u);
  const autoDeployBlock =
    nextJobOffset === -1
      ? releaseWorkflow.slice(autoDeployStart)
      : releaseWorkflow.slice(autoDeployStart, autoDeployStart + 1 + nextJobOffset);

  assert.match(autoDeployBlock, /always\(\)\s*&&\s*!cancelled\(\)/);
  assert.match(autoDeployBlock, /inputs\.rehearsal != true/);
  assert.match(autoDeployBlock, /inputs\.datapack_candidate_run_id == ''/);
  assert.match(autoDeployBlock, /github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\) && needs\.github-release-draft\.result == 'success'/);
  assert.match(autoDeployBlock, /inputs\.play_upload == 'internal' && needs\.rc-evidence-manifest\.result == 'success' && needs\.play-internal-upload\.result == 'success'/);
  assert.match(autoDeployBlock, /permissions:\n\s+contents:\s*read\n\s+actions:\s*write/);
  assert.doesNotMatch(autoDeployBlock, /environment:\s*production-deploy/);
  assert.match(autoDeployBlock, /node tools\/release\/dispatch-homeserver-deploy\.mjs/);
  assert.match(autoDeployBlock, /RELEASE_REHEARSAL:\s*\$\{\{\s*inputs\.rehearsal\s*\}\}/);
  assert.match(autoDeployBlock, /RELEASE_SHA:\s*\$\{\{\s*github\.sha\s*\}\}/);

  // Slack notification must observe homeserver-auto-deploy outcomes too.
  const slackBlock = releaseWorkflow.slice(releaseWorkflow.indexOf("\n  notify-slack-release-result:\n"));
  assert.match(slackBlock, /-\s*homeserver-auto-deploy/);

  // Emergency manual deploy/rollback path and deterministic run-name in homeserver-deploy.yml.
  assert.match(homeserverDeploy, /^run-name:\s*\$\{\{\s*format\('Home Server Deploy \(\{0\} \{1\}\)',\s*inputs\.action \|\| 'deploy',\s*inputs\.image_ref \|\| 'main'\)\s*\}\}$/m);
  assert.match(homeserverDeploy, /\non:\n\s+workflow_dispatch:/);
  assert.match(homeserverDeploy, /- "deploy"\n\s+- "rollback"/);
  assert.match(homeserverDeploy, /image_ref:/);

  // Datapack cross-repo chain remains intact for datapack releases.
  assert.match(datapackChain, /node tools\/ci\/datapack-release-chain\.mjs deploy/);
});
