import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { jobBlock, runScript, stepBlock } from "./lib/workflow-blocks.mjs";

const releaseWorkflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/backend-release-artifacts.yml", import.meta.url)),
  "utf8",
);
const backendCiWorkflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/backend-ci.yml", import.meta.url)),
  "utf8",
);
const securityScanWorkflow = readFileSync(
  fileURLToPath(new URL("../../.github/workflows/security-scan.yml", import.meta.url)),
  "utf8",
);

const promoteJob = jobBlock(releaseWorkflow, "promote-verified-image");
const waitStepScript = runScript(
  stepBlock(promoteJob, "Wait for required CI workflows (Backend CI and Security Scan)"),
);
const headCheckStepScript = runScript(
  stepBlock(promoteJob, "Check whether commit is still current main HEAD"),
);
const summaryStepScript = runScript(stepBlock(promoteJob, "Write promotion summary"));

const TARGET_SHA = "ca6c4e1581111111111111111111111111111111";
const NEWER_SHA = "deadbeef22222222222222222222222222222222";
const OTHER_SHA = "1111111111111111111111111111111111111111";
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

function extractTimeoutMinutes(block, label) {
  const match = block.match(/^\s+timeout-minutes:\s*(\d+)\s*$/mu);
  assert.ok(match, `missing timeout-minutes in ${label}`);
  return Number.parseInt(match[1], 10);
}

function listJobIds(workflow) {
  const lines = workflow.split("\n");
  const jobsStart = lines.indexOf("jobs:");
  assert.notEqual(jobsStart, -1, "jobs: section is missing");
  const ids = [];
  for (const line of lines.slice(jobsStart + 1)) {
    const match = line.match(/^  ([A-Za-z0-9_-]+):\s*$/u);
    if (match) ids.push(match[1]);
  }
  return ids;
}

function extractJobNeeds(block) {
  const lines = block.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const inline = lines[i].match(/^    needs:\s*(.+?)\s*$/u);
    if (inline) {
      const value = inline[1];
      if (value.startsWith("[")) {
        return value
          .slice(1, -1)
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
      }
      return [value];
    }
    if (/^    needs:\s*$/u.test(lines[i])) {
      const deps = [];
      for (const itemLine of lines.slice(i + 1)) {
        const item = itemLine.match(/^      -\s+([A-Za-z0-9_-]+)\s*$/u);
        if (!item) break;
        deps.push(item[1]);
      }
      return deps;
    }
  }
  return [];
}

function computeWorkflowCriticalPathMinutes(
  workflow,
  label,
  { failureOnlyJobs = new Set(), nonPushJobs = new Set() } = {},
) {
  const jobIds = listJobIds(workflow);
  assert.ok(jobIds.length > 0, `no jobs found in ${label}`);
  const graph = new Map();
  for (const id of jobIds) {
    const block = jobBlock(workflow, id);
    if (failureOnlyJobs.has(id)) {
      assert.match(block, /contains\(needs\.\*\.result,\s*'failure'\)/u, `${label}.${id} must remain failure-only`);
      continue;
    }
    if (nonPushJobs.has(id)) {
      assert.match(
        block,
        /^\s+if:\s*\$\{\{\s*github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch'\s*\}\}\s*$/mu,
        `${label}.${id} must remain gated off push events`,
      );
      continue;
    }
    graph.set(id, {
      timeoutMin: extractTimeoutMinutes(block, `${label}.${id}`),
      needs: extractJobNeeds(block),
    });
  }

  const memo = new Map();
  const visiting = new Set();
  function longestTo(id) {
    if (memo.has(id)) return memo.get(id);
    assert.ok(!visiting.has(id), `cycle detected at ${label}.${id}`);
    const node = graph.get(id);
    assert.ok(node, `unknown dependency ${label}.${id}`);
    visiting.add(id);
    let bestDep = 0;
    for (const dep of node.needs) {
      bestDep = Math.max(bestDep, longestTo(dep));
    }
    visiting.delete(id);
    const total = bestDep + node.timeoutMin;
    memo.set(id, total);
    return total;
  }

  let criticalPath = 0;
  for (const id of graph.keys()) {
    criticalPath = Math.max(criticalPath, longestTo(id));
  }
  return criticalPath;
}

function extractDefaultInt(script, envName) {
  const match = script.match(new RegExp(`\\$\\{${envName}:-(\\d+)\\}`, "u"));
  assert.ok(match, `missing default for ${envName}`);
  return Number.parseInt(match[1], 10);
}

function runPromoteStep(script, { responses = {}, env = {}, stubSleep = true } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "backend-image-promote-"));
  try {
    const stateFile = path.join(root, "gh-state.json");
    const callsFile = path.join(root, "gh-calls.jsonl");
    const sleepFile = path.join(root, "sleep-calls.log");
    const outputFile = path.join(root, "github-output.txt");
    const summaryFile = path.join(root, "github-summary.md");
    const driverFile = path.join(root, "gh-driver.mjs");

    writeFileSync(stateFile, JSON.stringify({ responses }));
    writeFileSync(callsFile, "");
    writeFileSync(sleepFile, "");
    writeFileSync(outputFile, "");
    writeFileSync(summaryFile, "");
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
      GITHUB_STEP_SUMMARY: summaryFile,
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
    const summary = readFileSync(summaryFile, "utf8");

    return { result, calls, sleeps, outputs, summary };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function workflowRunsPayload(runs) {
  return JSON.stringify({ workflow_runs: runs });
}

test("promote-verified-image wait budget exceeds required CI critical-path timeouts with bounded grace and job margin", () => {
  assert.match(promoteJob, /group: backend-image-promote-main\n\s+cancel-in-progress: false/u);
  assert.match(waitStepScript, /fetch_main_head\(\)/u);
  assert.match(waitStepScript, /check_workflow_status\(\)/u);
  assert.match(waitStepScript, /compute_sleep_seconds\(\)/u);
  assert.match(waitStepScript, /is_active_grace_status\(\)/u);
  assert.match(headCheckStepScript, /HEAD_CHECK_MAX_ATTEMPTS:-4/u);
  assert.match(
    stepBlock(promoteJob, "Promote verified digest to :main alias"),
    /^\s+id:\s*promote_main\s*$/mu,
  );
  assert.match(
    stepBlock(promoteJob, "Write promotion summary"),
    /PROMOTE_MAIN_OUTCOME:\s*\$\{\{\s*steps\.promote_main\.outcome\s*\}\}/u,
  );

  const backendCiCriticalPathMin = computeWorkflowCriticalPathMinutes(backendCiWorkflow, "backend-ci");
  const securityScanCriticalPathMin = computeWorkflowCriticalPathMinutes(securityScanWorkflow, "security-scan", {
    failureOnlyJobs: new Set(["notify-slack-security-failure"]),
    nonPushJobs: new Set(["osv-scan"]),
  });

  const promoteJobTimeoutMin = extractTimeoutMinutes(promoteJob, "promote-verified-image");
  const baseWaitSec = extractDefaultInt(waitStepScript, "CI_WAIT_TIMEOUT_SECONDS");
  const activeGraceSec = extractDefaultInt(waitStepScript, "CI_ACTIVE_GRACE_SECONDS");
  const missingRunTimeoutSec = extractDefaultInt(waitStepScript, "CI_MISSING_RUN_TIMEOUT_SECONDS");
  const pollIntervalSec = extractDefaultInt(waitStepScript, "CI_POLL_INTERVAL_SECONDS");
  const maxPollIntervalSec = extractDefaultInt(waitStepScript, "CI_MAX_POLL_INTERVAL_SECONDS");
  const errorBackoffMaxSec = extractDefaultInt(waitStepScript, "CI_ERROR_BACKOFF_MAX_SECONDS");

  assert.equal(promoteJobTimeoutMin, 85);
  assert.equal(baseWaitSec, 3600);
  assert.equal(activeGraceSec, 900);
  assert.equal(missingRunTimeoutSec, 300);
  assert.equal(pollIntervalSec, 20);
  assert.equal(maxPollIntervalSec, 60);
  assert.equal(errorBackoffMaxSec, 120);

  assert.ok(
    baseWaitSec >= backendCiCriticalPathMin * 60,
    `base wait (${baseWaitSec}s) must cover backend-ci.yml critical-path timeout sum (${backendCiCriticalPathMin * 60}s)`,
  );
  assert.ok(
    baseWaitSec >= securityScanCriticalPathMin * 60,
    `base wait (${baseWaitSec}s) must cover security-scan.yml critical-path timeout (${securityScanCriticalPathMin * 60}s)`,
  );
  assert.ok(
    missingRunTimeoutSec > 0 && missingRunTimeoutSec < baseWaitSec,
    `missing-run discovery timeout (${missingRunTimeoutSec}s) must fail fast well before base wait (${baseWaitSec}s)`,
  );
  const hardWaitMin = Math.ceil((baseWaitSec + activeGraceSec) / 60);
  assert.ok(
    promoteJobTimeoutMin >= hardWaitMin + 10,
    `job timeout-minutes (${promoteJobTimeoutMin}m) must leave >=10m headroom over hard wait cap (${hardWaitMin}m)`,
  );
  assert.ok(
    pollIntervalSec < maxPollIntervalSec && maxPollIntervalSec <= errorBackoffMaxSec,
    `polling progression (${pollIntervalSec}s -> ${maxPollIntervalSec}s -> ${errorBackoffMaxSec}s) must stay strictly bounded`,
  );
});

test("main HEAD 조회의 일시적 네트워크 타임아웃·5xx·빈 응답은 지수 백오프로 재시도 후 정상 통과한다", () => {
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
  assert.deepEqual(sleeps, ["20", "40", "80"]);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "101",
    security_scan_run_id: "202",
    backend_ci_state: "success#101",
    security_scan_state: "success#202",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "false",
  });
  assert.match(result.stdout, /::warning::transient GitHub API error while querying main HEAD/u);
  assert.match(result.stdout, /required CI passed: backend-ci=101 security-scan=202/u);
});

test("backend-ci·security-scan 상태 조회의 일시적 API 오류·기형 JSON(id:null 포함)은 재시도 후 통과하며 정상 폴링 시 백오프가 초기화된다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 1, stderr: "gh: API rate limit exceeded (HTTP 403)\n" },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([{ id: null, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([{ id: 301, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([{ id: 301, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]),
        },
      ],
      security_scan: [
        { exitCode: 0, stdout: '{"message":"secondary rate limit"}' },
        { exitCode: 0, stdout: "<html>502 Bad Gateway</html>" },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([{ id: 402, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([{ id: 402, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]),
        },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20", "40", "20"]);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "301",
    security_scan_run_id: "402",
    backend_ci_state: "success#301",
    security_scan_state: "success#402",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "false",
  });
  assert.match(result.stdout, /::warning::transient GitHub API error while querying backend-ci\.yml/u);
  assert.match(result.stdout, /::warning::transient GitHub API error while querying security-scan\.yml/u);
});

test("backend-ci.yml 실제 실패 결론은 재시도 없이 즉시 promotion blocked로 종료하고 부분 상태를 출력한다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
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
  assert.match(result.stderr, new RegExp(`promotion blocked: backend-ci\\.yml failed for ${TARGET_SHA} \\(failure\\) \\[run=501\\]`));
  assert.deepEqual(outputs, {
    backend_ci_run_id: "",
    security_scan_run_id: "",
    backend_ci_state: "failed(failure)#501",
    security_scan_state: "pending",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "blocked",
    active_grace_granted: "false",
  });
});

test("security-scan.yml 실제 실패 결론은 앞선 backend-ci 일시 오류와 무관하게 즉시 promotion blocked로 종료한다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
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
  assert.match(result.stderr, new RegExp(`promotion blocked: security-scan\\.yml failed for ${TARGET_SHA} \\(cancelled\\) \\[run=701\\]`));
  assert.equal(outputs.wait_outcome, "blocked");
  assert.equal(outputs.security_scan_state, "failed(cancelled)#701");
  assert.equal(outputs.main_head, TARGET_SHA);
});

test("superseded 판정은 main HEAD가 다른 유효 40-hex SHA로 이동한 경우에만 동작하며 부분 검증 결과를 보존한다", () => {
  const { result, calls, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [
        { exitCode: 0, stdout: "" },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 0, stdout: `${NEWER_SHA}\n` },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 505, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 606, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20", "20"]);
  assert.equal(calls.length, 5, "workflow status must not be queried after superseded");
  assert.deepEqual(outputs, {
    backend_ci_run_id: "",
    security_scan_run_id: "606",
    backend_ci_state: "in_progress#505",
    security_scan_state: "success#606",
    superseded: "true",
    main_head: NEWER_SHA,
    wait_outcome: "superseded",
    active_grace_granted: "false",
  });
  assert.match(result.stdout, new RegExp(`Skip :main promotion::main HEAD moved to ${NEWER_SHA}; preserving immutable sha-${TARGET_SHA}`));
});

test("run 50604104356 재현: 기본 deadline 도달 시 security-scan 통과·backend-ci in_progress 상태면 유예 기간 동안 완료를 기다려 승격 통과한다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_MISSING_RUN_TIMEOUT_SECONDS: "1",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 50604104505, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 50604104505, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 50604104505, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 50604104380, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::notice title=Extend CI wait for active run::.*backend-ci\.yml=in_progress#50604104505, security-scan\.yml=success#50604104380/u);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "50604104505",
    security_scan_run_id: "50604104380",
    backend_ci_state: "success#50604104505",
    security_scan_state: "success#50604104380",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "true",
  });
});

test("활성 in_progress 유예도 하드 상한을 초과하면 결정적으로 실패하고 부분 검증 상태를 보존한다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "1",
      CI_MISSING_RUN_TIMEOUT_SECONDS: "1",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 901, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 902, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::notice title=Extend CI wait for active run::/u);
  assert.match(
    result.stderr,
    new RegExp(`timed out waiting for required CI after active-run grace \\(1s \\+ 1s\\) \\(backend-ci\\.yml=in_progress#901, security-scan\\.yml=success#902\\) for ${TARGET_SHA}`),
  );
  assert.deepEqual(outputs, {
    backend_ci_run_id: "",
    security_scan_run_id: "902",
    backend_ci_state: "in_progress#901",
    security_scan_state: "success#902",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "deadline_timeout",
    active_grace_granted: "true",
  });
});

test("queued 상태로 시작조차 못한 워크플로는 in_progress 유예를 받지 않고 기본 deadline에서 즉시 실패한다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_MISSING_RUN_TIMEOUT_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 911, head_sha: TARGET_SHA, status: "queued", conclusion: null }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 912, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /Extend CI wait for active run/u);
  assert.match(
    result.stderr,
    new RegExp(`timed out waiting for required CI \\(backend-ci\\.yml=queued#911, security-scan\\.yml=success#912\\) for ${TARGET_SHA}`),
  );
  assert.equal(outputs.active_grace_granted, "false");
  assert.equal(outputs.wait_outcome, "deadline_timeout");
  assert.equal(outputs.backend_ci_state, "queued#911");
  assert.equal(outputs.security_scan_run_id, "912");
});

test("대상 SHA의 필수 워크플로 실행 자체가 생성되지 않으면 전체 deadline을 기다리지 않고 missing_run_timeout으로 조기 실패한다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "60",
      CI_ACTIVE_GRACE_SECONDS: "60",
      CI_MISSING_RUN_TIMEOUT_SECONDS: "1",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 999, head_sha: OTHER_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 922, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.notEqual(result.status, 0);
  assert.match(
    result.stderr,
    new RegExp(`timed out discovering required CI workflow run \\(missing for >=1s: backend-ci\\.yml; backend-ci\\.yml=missing, security-scan\\.yml=success#922\\) for ${TARGET_SHA}`),
  );
  assert.deepEqual(outputs, {
    backend_ci_run_id: "",
    security_scan_run_id: "922",
    backend_ci_state: "missing",
    security_scan_state: "success#922",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "missing_run_timeout",
    active_grace_granted: "false",
  });
});

test("초기 MISSING 이후 실행이 생성되거나 과거 실패 뒤 in_progress 재실행이 존재하면 조기 차단 없이 완료를 기다린다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([]) },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 930, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 931, head_sha: TARGET_SHA, status: "in_progress", conclusion: "success" },
          ]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 930, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 931, head_sha: TARGET_SHA, status: "completed", conclusion: null },
          ]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 930, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 931, head_sha: TARGET_SHA, status: "completed", conclusion: "success" },
          ]),
        },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 932, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "931",
    security_scan_run_id: "932",
    backend_ci_state: "success#931",
    security_scan_state: "success#932",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "false",
  });
});

test("정상 대기 폴링 간격 단계 상향(20->40->60s)과 연속 API 오류 백오프 상한(20->40->80->120->120s)이 동작한다", () => {
  const step1 = runPromoteStep(waitStepScript, {
    env: { CI_POLL_STEP1_AFTER_SECONDS: "0", CI_POLL_STEP2_AFTER_SECONDS: "9999" },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 941, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 941, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 942, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.equal(step1.result.status, 0, step1.result.stderr);
  assert.deepEqual(step1.sleeps, ["40"]);

  const step2 = runPromoteStep(waitStepScript, {
    env: { CI_POLL_STEP1_AFTER_SECONDS: "0", CI_POLL_STEP2_AFTER_SECONDS: "0" },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 943, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 943, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 944, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.equal(step2.result.status, 0, step2.result.stderr);
  assert.deepEqual(step2.sleeps, ["60"]);

  const apiBackoffCap = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [
        { exitCode: 1, stderr: "HTTP 502\n" },
        { exitCode: 1, stderr: "HTTP 502\n" },
        { exitCode: 1, stderr: "HTTP 502\n" },
        { exitCode: 1, stderr: "HTTP 502\n" },
        { exitCode: 1, stderr: "HTTP 502\n" },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 945, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 946, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.equal(apiBackoffCap.result.status, 0, apiBackoffCap.result.stderr);
  assert.deepEqual(apiBackoffCap.sleeps, ["20", "40", "80", "120", "120"]);
});

test("연속 API 실패가 deadline까지 이어지면 in_progress 유예 없이 명확한 오류 메시지로 실패한다", () => {
  const mainHeadTimeout = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
      CI_ERROR_BACKOFF_MAX_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 1, stderr: "dial tcp 48.202.248.39:443: i/o timeout\n" }],
    },
  });

  assert.notEqual(mainHeadTimeout.result.status, 0);
  assert.match(
    mainHeadTimeout.result.stderr,
    new RegExp(`timed out waiting for required CI after \\d+ consecutive GitHub API error\\(s\\).*main HEAD lookup failed.*for ${TARGET_SHA}`),
  );
  assert.equal(mainHeadTimeout.outputs.active_grace_granted, "false");
  assert.equal(mainHeadTimeout.outputs.wait_outcome, "deadline_timeout");

  const workflowApiTimeout = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "3",
      CI_ACTIVE_GRACE_SECONDS: "5",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
      CI_ERROR_BACKOFF_MAX_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 800, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 1, stderr: "HTTP 503 Service Unavailable\n" },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 801, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.notEqual(workflowApiTimeout.result.status, 0);
  assert.match(
    workflowApiTimeout.result.stderr,
    new RegExp(`timed out waiting for required CI after \\d+ consecutive GitHub API error\\(s\\).*backend-ci\\.yml=in_progress#800, security-scan\\.yml=success#801.*backend-ci\\.yml status query failed.*for ${TARGET_SHA}`),
  );
  assert.equal(workflowApiTimeout.outputs.active_grace_granted, "false");
  assert.equal(workflowApiTimeout.outputs.security_scan_run_id, "801");
});

test("잘못된 숫자 환경 변수 설정은 fail-closed로 즉시 거부한다", () => {
  for (const badEnv of [
    { CI_WAIT_TIMEOUT_SECONDS: "0" },
    { CI_ACTIVE_GRACE_SECONDS: "-1" },
    { CI_MISSING_RUN_TIMEOUT_SECONDS: "0" },
    { CI_POLL_INTERVAL_SECONDS: "abc" },
  ]) {
    const { result } = runPromoteStep(waitStepScript, { env: badEnv });
    assert.notEqual(result.status, 0, JSON.stringify(badEnv));
    assert.match(result.stderr, /invalid CI_/u);
  }

  const badHeadCheck = runPromoteStep(headCheckStepScript, {
    env: { SUPERSEDED: "false", HEAD_CHECK_MAX_ATTEMPTS: "0" },
  });
  assert.notEqual(badHeadCheck.result.status, 0);
  assert.match(badHeadCheck.result.stderr, /invalid HEAD_CHECK_MAX_ATTEMPTS/u);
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
  assert.match(moved.result.stderr, /unexpected main HEAD response during final check: not-a-sha/u);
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

test("Write promotion summary 스텝은 실패·부분 검증 상태에서도 워크플로 상태와 main HEAD를 누락 없이 기록하고 승격 실패를 성공으로 오표시하지 않는다", () => {
  const baseEnv = {
    IMAGE_SUBJECT: `ghcr.io/aquilaxk/easysubway-backend@sha256:${"a".repeat(64)}`,
    SHA_TAG: `ghcr.io/aquilaxk/easysubway-backend:sha-${TARGET_SHA}`,
    MAIN_HEAD: TARGET_SHA,
    BACKEND_CI_RUN_ID: "",
    SECURITY_SCAN_RUN_ID: "50604104380",
    BACKEND_CI_STATE: "in_progress#50604104505",
    SECURITY_SCAN_STATE: "success#50604104380",
    WAIT_OUTCOME: "deadline_timeout",
    ACTIVE_GRACE_GRANTED: "true",
  };

  const timedOut = runPromoteStep(summaryStepScript, {
    env: { ...baseEnv, SHOULD_PROMOTE: "", PROMOTE_MAIN_OUTCOME: "skipped" },
  });
  assert.equal(timedOut.result.status, 0, timedOut.result.stderr);
  assert.match(timedOut.summary, /`backend-ci\.yml` \(in_progress#50604104505\), `security-scan\.yml` \(success#50604104380\)/u);
  assert.match(timedOut.summary, /CI gate outcome: `deadline_timeout` \(active grace used: `true`\)/u);
  assert.match(timedOut.summary, new RegExp(`Promoted \`:main\`: \`false\` \\(current main HEAD: \`${TARGET_SHA}\`\\)`));

  const promoted = runPromoteStep(summaryStepScript, {
    env: { ...baseEnv, SHOULD_PROMOTE: "true", PROMOTE_MAIN_OUTCOME: "success", WAIT_OUTCOME: "passed" },
  });
  assert.equal(promoted.result.status, 0, promoted.result.stderr);
  assert.match(promoted.summary, new RegExp(`Promoted \`:main\`: \`true\` \\(current main HEAD: \`${TARGET_SHA}\`\\)`));

  const promoteFailed = runPromoteStep(summaryStepScript, {
    env: { ...baseEnv, SHOULD_PROMOTE: "true", PROMOTE_MAIN_OUTCOME: "failure", WAIT_OUTCOME: "passed" },
  });
  assert.equal(promoteFailed.result.status, 0, promoteFailed.result.stderr);
  assert.match(promoteFailed.summary, new RegExp(`Promoted \`:main\`: \`failed\\(failure\\)\` \\(current main HEAD: \`${TARGET_SHA}\`\\)`));

  const loginFailed = runPromoteStep(summaryStepScript, {
    env: { ...baseEnv, SHOULD_PROMOTE: "true", PROMOTE_MAIN_OUTCOME: "skipped", WAIT_OUTCOME: "passed" },
  });
  assert.equal(loginFailed.result.status, 0, loginFailed.result.stderr);
  assert.match(loginFailed.summary, new RegExp(`Promoted \`:main\`: \`failed\\(skipped\\)\` \\(current main HEAD: \`${TARGET_SHA}\`\\)`));
});

test("기본 deadline 시점에 completing 상태인 워크플로도 활성 유예를 받아 완료까지 기다린다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_MISSING_RUN_TIMEOUT_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1001, head_sha: TARGET_SHA, status: "completed", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1001, head_sha: TARGET_SHA, status: "completed", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1001, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1002, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::notice title=Extend CI wait for active run::.*backend-ci\.yml=completing#1001, security-scan\.yml=success#1002/u);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "1001",
    security_scan_run_id: "1002",
    backend_ci_state: "success#1001",
    security_scan_state: "success#1002",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "true",
  });
});

test("기형 run ID(빈 문자열·개행 주입·id:null+과거 실패)와 비문자열 conclusion은 오판·GITHUB_OUTPUT 오염 없이 API_ERROR로 재시도한다", () => {
  const { result, sleeps, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: "", head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: "123\nsuperseded=true", head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: null, head_sha: TARGET_SHA, status: "completed", conclusion: "success" },
            { id: 501, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
          ]),
        },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 501, head_sha: TARGET_SHA, status: "completed", conclusion: false }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 502, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 602, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(sleeps, ["20", "40", "80", "120"]);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "502",
    security_scan_run_id: "602",
    backend_ci_state: "success#502",
    security_scan_state: "success#602",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "false",
  });
});

test("다중 run 조합에서 이전 실패 옆 queued 재실행은 차단하지 않고 대기하며 completing이 queued보다 우선 판정된다", () => {
  const { result, outputs } = runPromoteStep(waitStepScript, {
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 1101, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 1102, head_sha: TARGET_SHA, status: "queued", conclusion: null },
          ]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 1101, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 1102, head_sha: TARGET_SHA, status: "queued", conclusion: null },
            { id: 1103, head_sha: TARGET_SHA, status: "completed", conclusion: null },
          ]),
        },
        {
          exitCode: 0,
          stdout: workflowRunsPayload([
            { id: 1101, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" },
            { id: 1103, head_sha: TARGET_SHA, status: "completed", conclusion: "success" },
          ]),
        },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1104, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(outputs, {
    backend_ci_run_id: "1103",
    security_scan_run_id: "1104",
    backend_ci_state: "success#1103",
    security_scan_state: "success#1104",
    superseded: "false",
    main_head: TARGET_SHA,
    wait_outcome: "passed",
    active_grace_granted: "false",
  });
});

test("활성 유예 구간에서 superseded 이동·실제 실패·일시 API 오류 복구 및 하드 상한 API 타임아웃이 정확히 동작한다", () => {
  const graceSuperseded = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 0, stdout: `${NEWER_SHA}\n` },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1201, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1202, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.equal(graceSuperseded.result.status, 0, graceSuperseded.result.stderr);
  assert.equal(graceSuperseded.outputs.wait_outcome, "superseded");
  assert.equal(graceSuperseded.outputs.superseded, "true");
  assert.equal(graceSuperseded.outputs.active_grace_granted, "true");
  assert.equal(graceSuperseded.outputs.main_head, NEWER_SHA);
  assert.equal(graceSuperseded.outputs.security_scan_run_id, "1202");

  const graceBlocked = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
    },
    responses: {
      main_head: [{ exitCode: 0, stdout: `${TARGET_SHA}\n` }],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1211, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1211, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1211, head_sha: TARGET_SHA, status: "completed", conclusion: "failure" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1212, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.notEqual(graceBlocked.result.status, 0);
  assert.equal(graceBlocked.outputs.wait_outcome, "blocked");
  assert.equal(graceBlocked.outputs.active_grace_granted, "true");
  assert.equal(graceBlocked.outputs.backend_ci_state, "failed(failure)#1211");
  assert.equal(graceBlocked.outputs.security_scan_run_id, "1212");

  const graceApiRecovery = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "10",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
      CI_ERROR_BACKOFF_MAX_SECONDS: "1",
    },
    responses: {
      main_head: [
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 1, stderr: "HTTP 502 Bad Gateway\n" },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1221, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1221, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1221, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1222, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.equal(graceApiRecovery.result.status, 0, graceApiRecovery.result.stderr);
  assert.equal(graceApiRecovery.outputs.wait_outcome, "passed");
  assert.equal(graceApiRecovery.outputs.active_grace_granted, "true");
  assert.equal(graceApiRecovery.outputs.backend_ci_run_id, "1221");

  const graceApiTimeout = runPromoteStep(waitStepScript, {
    stubSleep: false,
    env: {
      CI_WAIT_TIMEOUT_SECONDS: "1",
      CI_ACTIVE_GRACE_SECONDS: "2",
      CI_POLL_INTERVAL_SECONDS: "1",
      CI_MAX_POLL_INTERVAL_SECONDS: "1",
      CI_ERROR_BACKOFF_MAX_SECONDS: "1",
    },
    responses: {
      main_head: [
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 0, stdout: `${TARGET_SHA}\n` },
        { exitCode: 1, stderr: "HTTP 503 Service Unavailable\n" },
      ],
      backend_ci: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1231, head_sha: TARGET_SHA, status: "in_progress", conclusion: null }]) },
      ],
      security_scan: [
        { exitCode: 0, stdout: workflowRunsPayload([{ id: 1232, head_sha: TARGET_SHA, status: "completed", conclusion: "success" }]) },
      ],
    },
  });
  assert.notEqual(graceApiTimeout.result.status, 0);
  assert.match(
    graceApiTimeout.result.stderr,
    new RegExp(`timed out waiting for required CI after \\d+ consecutive GitHub API error\\(s\\).*main HEAD lookup failed.*for ${TARGET_SHA}`),
  );
  assert.equal(graceApiTimeout.outputs.wait_outcome, "deadline_timeout");
  assert.equal(graceApiTimeout.outputs.active_grace_granted, "true");
  assert.equal(graceApiTimeout.outputs.security_scan_run_id, "1232");
});

function extractOnPushConfig(workflow, label) {
  const onMatch = workflow.match(/^on:\n([\s\S]*?)(?=^[a-zA-Z0-9_-]+:)/mu);
  assert.ok(onMatch, `missing on: section in ${label}`);
  const onLines = onMatch[1].split("\n").filter((line) => !/^\s*#/u.test(line));
  const pushStart = onLines.findIndex((line) => /^  push:\s*$/u.test(line));
  assert.notEqual(pushStart, -1, `missing on.push in ${label}`);

  const pushLines = [];
  for (const line of onLines.slice(pushStart + 1)) {
    if (/^  [a-zA-Z0-9_-]+:/u.test(line)) break;
    pushLines.push(line);
  }

  const readList = (key) => {
    const idx = pushLines.findIndex((line) => new RegExp(`^    ${key}:\\s*$`, "u").test(line));
    if (idx === -1) return null;
    const items = [];
    for (const line of pushLines.slice(idx + 1)) {
      if (/^    [a-zA-Z0-9_-]+:/u.test(line)) break;
      const item = line.match(/^      -\s+["']?([^"'\n]+?)["']?\s*$/u);
      if (item) items.push(item[1]);
    }
    return items;
  };

  return {
    branches: readList("branches") ?? [],
    paths: readList("paths"),
    pathsIgnore: readList("paths-ignore"),
  };
}

function globToRegExp(pattern) {
  const regexBody = pattern.replace(
    /\*\*\/|\/\*\*|\*\*|\*|[.+^${}()|[\]\\]/gu,
    (token) => {
      if (token === "**/") return "(?:.*/)?";
      if (token === "/**") return "(?:/.*)?";
      if (token === "**") return ".*";
      if (token === "*") return "[^/]*";
      return `\\${token}`;
    },
  );
  return new RegExp(`^${regexBody}$`, "u");
}

function matchesPushPaths(pushConfig, changedPath) {
  if (pushConfig.paths === null) return true;
  return pushConfig.paths.some((pattern) => globToRegExp(pattern).test(changedPath));
}

function patternCoveredBy(producerPattern, requiredPatterns) {
  if (requiredPatterns === null) return true;
  return requiredPatterns.some((requiredPattern) => {
    if (requiredPattern === producerPattern) return true;
    if (requiredPattern.endsWith("/**")) {
      const prefix = requiredPattern.slice(0, -2); // includes trailing '/'
      return producerPattern.startsWith(prefix);
    }
    return false;
  });
}

test("backend-release-artifacts push.paths는 backend-ci·security-scan 트리거의 부분집합이며 데이터 전용 push에서 건너뛴다", () => {
  const producerPush = extractOnPushConfig(releaseWorkflow, "backend-release-artifacts.yml");
  const backendCiPush = extractOnPushConfig(backendCiWorkflow, "backend-ci.yml");
  const securityScanPush = extractOnPushConfig(securityScanWorkflow, "security-scan.yml");

  assert.deepEqual(producerPush.branches, ["main"]);
  assert.deepEqual(backendCiPush.branches, ["main"]);
  assert.deepEqual(securityScanPush.branches, ["main"]);

  assert.ok(Array.isArray(producerPush.paths) && producerPush.paths.length > 0, "producer push must declare paths");
  assert.equal(producerPush.pathsIgnore, null, "producer push must not mix paths and paths-ignore");
  assert.equal(backendCiPush.pathsIgnore, null, "backend-ci push must not use paths-ignore");
  assert.equal(securityScanPush.pathsIgnore, null, "security-scan push must not use paths-ignore");

  for (const pattern of producerPush.paths) {
    assert.ok(!pattern.startsWith("!"), `producer push path must not negate: ${pattern}`);
    assert.ok(
      patternCoveredBy(pattern, backendCiPush.paths),
      `producer push path ${pattern} must also trigger backend-ci.yml on main push to prevent promote 300s missing_run_timeout`,
    );
    assert.ok(
      patternCoveredBy(pattern, securityScanPush.paths),
      `producer push path ${pattern} must also trigger security-scan.yml on main push`,
    );
  }
  if (backendCiPush.paths !== null) {
    for (const pattern of backendCiPush.paths) {
      assert.ok(!pattern.startsWith("!"), `backend-ci push path must not negate: ${pattern}`);
    }
  }

  const dataAndNonBackendPaths = [
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/source-inventory.json",
    "tools/datapack/sources/seoul-metro-accessibility-20261227T181352684Z.json",
    "tools/datapack/release/capital-pilot-production-source-input.json",
    "tools/datapack/testdata/official-source-coverage.sha256",
    "apps/mobile/assets/datapacks/index.json",
    "apps/mobile/lib/main.dart",
    "README.md",
  ];
  for (const filePath of dataAndNonBackendPaths) {
    assert.equal(
      matchesPushPaths(producerPush, filePath),
      false,
      `non-backend path ${filePath} must not trigger backend-release-artifacts.yml on push`,
    );
  }

  const backendProducerInputs = [
    "backend/src/main/java/com/easysubway/Application.java",
    "backend/Dockerfile",
    "backend/gradle.lockfile",
    "backend/tools/build-journey-contract-bundle.mjs",
    "contracts/api/journey-v3.openapi.yaml",
    ".trivyignore.yaml",
    ".nvmrc",
    "tools/ci/fetch-pinned-jdk.sh",
    "tools/ci/gradle/backend-ci.init.gradle",
    ".github/workflows/backend-release-artifacts.yml",
  ];
  for (const filePath of backendProducerInputs) {
    assert.equal(matchesPushPaths(producerPush, filePath), true, `producer push must trigger on ${filePath}`);
    assert.equal(matchesPushPaths(backendCiPush, filePath), true, `backend-ci push must trigger on ${filePath}`);
    assert.equal(matchesPushPaths(securityScanPush, filePath), true, `security-scan push must trigger on ${filePath}`);
  }

  assert.match(
    releaseWorkflow,
    /^  workflow_dispatch:\n    inputs:\n      promote_main:\n[\s\S]*?        default: true\n        type: boolean$/mu,
  );
  assert.match(
    jobBlock(releaseWorkflow, "backend-release"),
    /github\.event_name == 'workflow_dispatch'.*github\.ref == 'refs\/heads\/main'/u,
  );
});
