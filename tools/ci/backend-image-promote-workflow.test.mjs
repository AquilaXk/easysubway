import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobBlock, runScript, stepBlock } from "./lib/workflow-blocks.mjs";

const workflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/backend-release-artifacts.yml", import.meta.url)),
  "utf8",
);
const promoteJob = jobBlock(workflow, "promote-verified-image");
const waitStepScript = runScript(stepBlock(promoteJob, "Wait for required CI workflows (Backend CI and Security Scan)"));
const headCheckStepScript = runScript(stepBlock(promoteJob, "Check whether commit is still current main HEAD"));

const TARGET_SHA = "ca6c4e1581111111111111111111111111111111";
const NEWER_SHA = "deadbeef22222222222222222222222222222222";
const REPOSITORY = "AquilaXk/easysubway";

const GH_DRIVER_SOURCE = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const stateFile = process.env.GH_MOCK_STATE_FILE;
const callsFile = process.env.GH_MOCK_CALLS_FILE;
const args = process.argv.slice(2);
appendFileSync(callsFile, JSON.stringify(args) + "\\n");

if (args[0] !== "api") {
  process.stderr.write("unexpected gh subcommand: " + args.join(" ") + "\\n");
  process.exit(2);
}

const endpoint = args[1] ?? "";
const state = JSON.parse(readFileSync(stateFile, "utf8"));
let key = "unknown";
if (endpoint.endsWith("/git/ref/heads/main")) {
  key = "main_head";
} else if (endpoint.includes("/workflows/backend-ci.yml/runs")) {
  key = "backend_ci";
} else if (endpoint.includes("/workflows/security-scan.yml/runs")) {
  key = "security_scan";
}

const queue = state.responses[key];
if (!Array.isArray(queue) || queue.length === 0) {
  process.stderr.write("no mock response configured for " + key + "\\n");
  process.exit(2);
}

const next = queue.length > 1 ? queue.shift() : queue[0];
writeFileSync(stateFile, JSON.stringify(state));
if (next.stderr) process.stderr.write(next.stderr);
if (next.stdout) process.stdout.write(next.stdout);
process.exit(next.exitCode ?? 0);
`;

function parseGithubOutput(text) {
  const entries = text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf("=");
      return [line.slice(0, idx), line.slice(idx + 1)];
    });
  return Object.fromEntries(entries);
}

function runPromoteStep(script, { responses, env = {}, stubSleep = true }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "backend-image-promote-"));
  try {
    const stateFile = path.join(root, "gh-state.json");
    const callsFile = path.join(root, "gh-calls.jsonl");
    const sleepFile = path.join(root, "sleep-calls.log");
    const outputFile = path.join(root, "github-output.txt");
    const driverFile = path.join(root, "gh-driver.mjs");

    writeFileSync(stateFile, JSON.stringify({ responses }));
    writeFileSync(callsFile, "");
    writeFileSync(sleepFile, "");
    writeFileSync(outputFile, "");
    writeFileSync(driverFile, GH_DRIVER_SOURCE);

    const ghPath = path.join(root, "gh");
    writeFileSync(ghPath, `#!/bin/sh\nexec "${process.execPath}" "${driverFile}" "$@"\n`);
    chmodSync(ghPath, 0o755);

    if (stubSleep) {
      const sleepPath = path.join(root, "sleep");
      writeFileSync(sleepPath, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${sleepFile}"\n`);
      chmodSync(sleepPath, 0o755);
    }

    const stepEnv = {
      ...process.env,
      PATH: `${root}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_SHA: TARGET_SHA,
      GITHUB_OUTPUT: outputFile,
      GH_MOCK_STATE_FILE: stateFile,
      GH_MOCK_CALLS_FILE: callsFile,
      ...env,
    };

    const result = spawnSync("bash", ["-c", script], {
      cwd: root,
      env: stepEnv,
      encoding: "utf8",
    });

    const calls = readFileSync(callsFile, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const sleeps = readFileSync(sleepFile, "utf8")
      .split("\n")
      .filter(Boolean);
    const outputs = parseGithubOutput(readFileSync(outputFile, "utf8"));

    return { result, calls, sleeps, outputs };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function workflowRunsPayload(runs) {
  return JSON.stringify({ workflow_runs: runs });
}

test("promote-verified-image wait step preserves deadline, concurrency, and retry contracts", () => {
  assert.match(promoteJob, /timeout-minutes:\s*55/u);
  assert.match(promoteJob, /group: backend-image-promote-main\n\s+cancel-in-progress: false/u);
  assert.match(waitStepScript, /CI_WAIT_TIMEOUT_SECONDS:-2700/u);
  assert.match(waitStepScript, /CI_POLL_INTERVAL_SECONDS:-20/u);
  assert.match(waitStepScript, /fetch_main_head\(\)/u);
  assert.match(waitStepScript, /check_workflow_status\(\)/u);
  assert.match(headCheckStepScript, /HEAD_CHECK_MAX_ATTEMPTS:-4/u);
});

test("main HEAD 조회의 일시적 네트워크 타임아웃·5xx·빈 응답은 기존 sleep 주기로 재시도 후 정상 통과한다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [
        {
          exitCode: 1,
          stderr: 'Get "https://api.github.com/repos/AquilaXk/easysubway/git/ref/heads/main": dial tcp 48.202.248.39:443: i/o timeout\n',
        },
        { exitCode: 1, stderr: "gh: HTTP 502 Bad Gateway\n" },
        { exitCode: 0, stdout: "\n" },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 101, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 202, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20", "20", "20"]);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "101",
    security_scan_run_id: "202",
    superseded: "false",
    main_head: TARGET_SHA,
  });
  assert.match(result.stdout, /::warning::transient GitHub API error while querying main HEAD/u);
  assert.match(result.stdout, /required CI passed: backend-ci=101 security-scan=202/u);
});

test("backend-ci·security-scan 상태 조회의 일시적 API 오류·비정상 JSON은 재시도 후 통과한다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 1, stderr: "gh: API rate limit exceeded (HTTP 403)\n" },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 301, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 301, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: '{"message":"secondary rate limit"}' },
        { exitCode: 0, stdout: "<html>502 Bad Gateway</html>" },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 402, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20", "20"]);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "301",
    security_scan_run_id: "402",
    superseded: "false",
    main_head: TARGET_SHA,
  });
  assert.match(result.stdout, /::warning::transient GitHub API error while querying backend-ci\.yml/u);
  assert.match(result.stdout, /::warning::transient GitHub API error while querying security-scan\.yml/u);
});

test("backend-ci.yml 실제 실패 결론은 재시도 없이 즉시 promotion blocked로 종료한다", () => {
  const { result, sleeps } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 501, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 601, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
      ],
    },
  });

  assert.notEqual(result.status, 0);
  assert.deepEqual(sleeps, []);
  assert.match(result.stderr, new RegExp(`promotion blocked: backend-ci\\.yml failed for ${TARGET_SHA} \\(failure\\)`));
});

test("security-scan.yml 실제 실패 결론은 앞선 backend-ci 일시 오류와 무관하게 즉시 promotion blocked로 종료한다", () => {
  const { result, sleeps } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [{ exitCode: 1, stderr: "dial tcp: i/o timeout\n" }],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 701, head_sha: TARGET_SHA, status: "completed", conclusion: "cancelled" }]) },
      ],
    },
  });

  assert.notEqual(result.status, 0);
  assert.deepEqual(sleeps, []);
  assert.match(result.stderr, new RegExp(`promotion blocked: security-scan\\.yml failed for ${TARGET_SHA} \\(cancelled\\)`));
});

test("superseded 판정은 main HEAD가 다른 유효 40-hex SHA로 이동한 경우에만 동작하며 빈 응답에 오동작하지 않는다", () => {
  const { result, calls, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [
        { exitCode: 0, stdout: "" },
        { exitCode: 0, stdout: `${NEWER_SHA}\n` },
      ],
      backend_ci: [],
      security_scan: [],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20"]);
  assert.equal(calls.length, 2, "workflow status must not be queried after superseded");
  assert.deepEqual(outputs, {
    backend_ci_run_id: "",
    security_scan_run_id: "",
    superseded: "true",
    main_head: NEWER_SHA,
  });
  assert.match(result.stdout, new RegExp(`Skip :main promotion::main HEAD moved to ${NEWER_SHA}; preserving immutable sha-${TARGET_SHA}`));
});

test("연속 API 실패가 deadline까지 이어지면 명확한 오류 메시지로 실패한다", () => {
  const mainHeadTimeout = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: { CI_WAIT_TIMEOUT_SECONDS: "1", CI_POLL_INTERVAL_SECONDS: "1" },
    responses: {
      main_head: [{ exitCode: 1, stderr: "dial tcp 48.202.248.39:443: i/o timeout\n" }],
    },
  });

  assert.notEqual(mainHeadTimeout.result.status, 0);
  assert.match(
    mainHeadTimeout.result.stderr,
    new RegExp(`timed out waiting for required CI after \\d+ consecutive GitHub API error\\(s\\).*main HEAD lookup failed.*for ${TARGET_SHA}`),
  );

  const workflowApiTimeout = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: { CI_WAIT_TIMEOUT_SECONDS: "1", CI_POLL_INTERVAL_SECONDS: "1" },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [{ exitCode: 1, stderr: "HTTP 503 Service Unavailable\n" }],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 801, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.notEqual(workflowApiTimeout.result.status, 0);
  assert.match(
    workflowApiTimeout.result.stderr,
    new RegExp(`timed out waiting for required CI after \\d+ consecutive GitHub API error\\(s\\).*backend-ci\\.yml=pending, security-scan\\.yml=801.*backend-ci\\.yml status query failed.*for ${TARGET_SHA}`),
  );
});

test("head_check 스텝은 superseded를 그대로 넘기고 일시적 API 오류는 재시도하며 소진 시 fail-closed한다", () => {
  const skipped = runPromoteStep(headCheckStepScript, {
    env: { SUPERSEDED: "true", PREV_MAIN_HEAD: NEWER_SHA },
    responses: {},
  });
  assert.equal(skipped.result.status, 0, skipped.result.stderr);
  assert.equal(skipped.calls.length, 0);
  assert.deepEqual(skipped.outputs, { should_promote: "false", main_head: NEWER_SHA });

  const recovered = runPromoteStep(headCheckStepScript, {
    env: { SUPERSEDED: "false", PREV_MAIN_HEAD: TARGET_SHA },
    responses: {
      main_head: [
        { exitCode: 1, stderr: "dial tcp: i/o timeout\n" },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
      ],
    },
  });
  assert.equal(recovered.result.status, 0, recovered.result.stderr);
  assert.deepEqual(recovered.sleeps, ["20"]);
  assert.deepEqual(recovered.outputs, { should_promote: "true", main_head: TARGET_SHA });

  const moved = runPromoteStep(headCheckStepScript, {
    env: { SUPERSEDED: "false", PREV_MAIN_HEAD: TARGET_SHA },
    responses: {
      main_head: [
        { exitCode: 0, stdout: "not-a-sha\n" },
        { exitCode: 0, stdout: `${NEWER_SHA}\n` },
      ],
    },
  });
  assert.equal(moved.result.status, 0, moved.result.stderr);
  assert.deepEqual(moved.sleeps, ["20"]);
  assert.deepEqual(moved.outputs, { should_promote: "false", main_head: NEWER_SHA });

  const exhausted = runPromoteStep(headCheckStepScript, {
    env: { SUPERSEDED: "false", PREV_MAIN_HEAD: TARGET_SHA, HEAD_CHECK_MAX_ATTEMPTS: "3" },
    responses: {
      main_head: [{ exitCode: 1, stderr: "HTTP 502 Bad Gateway\n" }],
    },
  });
  assert.notEqual(exhausted.result.status, 0);
  assert.deepEqual(exhausted.sleeps, ["20", "20"]);
  assert.match(exhausted.result.stderr, new RegExp(`failed to query main HEAD after 3 attempt\\(s\\) for ${TARGET_SHA}`));
});
