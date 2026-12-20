import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { validateSchema } from "./lib/json-schema-lite.mjs";
import { validateOwnerContract } from "../repo/audit-clean-checkout-reproducibility.mjs";

const TOOLCHAIN_DIGEST = "d49fa4d4948f68deb98fcf2cd18a47130ce20b5bb572817f7aeea054c69da6ca";
const ENTRYPOINT = "tools/ci/run-clean-checkout-reproducibility-phase.mjs";
const CONTRACT_PATH = "contracts/documentation/clean-checkout-reproducibility-owner-contract.json";

const expectedContract = {
  schemaVersion: 1,
  repository: "AquilaXk/easysubway",
  variants: [{
    variantId: "hub-documentation-contracts",
    runnerImage: "ubuntu-24.04",
    toolchainDigest: TOOLCHAIN_DIGEST,
    phases: [
      phase("SETUP", ["setup", "24", TOOLCHAIN_DIGEST], "NONE", 60),
      phase("BUILD", ["build"], "NONE", 120),
      phase("TEST", ["test"], "NONE", 300),
      phase("DEBUG", ["debug"], "LOCAL_ONLY", 60),
    ],
  }],
};

const expectedWorkflow = `name: D13 Hub Clean Checkout Owner Receipt

on:
  workflow_dispatch:

permissions: {}

jobs:
  owner-receipt:
    permissions:
      contents: read
    uses: ./.github/workflows/clean-checkout-reproducibility-owner-receipt.yml
    with:
      contract_path: ${CONTRACT_PATH}
`;

test("Hub owner contract pins the exact four reproducibility phases and current toolchain lock", async () => {
  const [contractText, schemaText, lockBytes, entrypointStat] = await Promise.all([
    readFile(new URL(`../../${CONTRACT_PATH}`, import.meta.url), "utf8"),
    readFile(new URL("../../contracts/documentation/clean-checkout-reproducibility-owner-contract.schema.json", import.meta.url), "utf8"),
    readFile(new URL("../../tools/qa/package-lock.json", import.meta.url)),
    stat(new URL(`../../${ENTRYPOINT}`, import.meta.url)),
  ]);
  const contract = JSON.parse(contractText);
  const schema = JSON.parse(schemaText);

  assert.deepEqual(contract, expectedContract);
  assert.equal(validateSchema(schema, contract).ok, true);
  assert.deepEqual(validateOwnerContract(contract), []);
  assert.equal(createHash("sha256").update(lockBytes).digest("hex"), TOOLCHAIN_DIGEST);
  assert.notEqual(entrypointStat.mode & 0o111, 0);
});

test("Hub caller is dispatch-only and invokes the immutable reusable producer without secrets", async () => {
  const text = await readFile(
    new URL("../../.github/workflows/clean-checkout-reproducibility-owner-receipt-caller.yml", import.meta.url),
    "utf8",
  );
  assert.equal(text, expectedWorkflow);
  for (const mutation of [
    expectedWorkflow.replace("workflow_dispatch:", "push:"),
    expectedWorkflow.replace("permissions: {}", "permissions:\n  actions: write"),
    expectedWorkflow.replace("      contents: read", "      contents: write"),
    expectedWorkflow.replace("./.github/workflows/clean-checkout-reproducibility-owner-receipt.yml", "AquilaXk/easysubway/.github/workflows/clean-checkout-reproducibility-owner-receipt.yml@main"),
    expectedWorkflow.replace("./.github/workflows/clean-checkout-reproducibility-owner-receipt.yml", "AquilaXk/easysubway/.github/workflows/clean-checkout-reproducibility-owner-receipt.yml@b89f4ddd50e98b2cff5a2a4cee0e0245a59a383a"),
    expectedWorkflow.replace(`contract_path: ${CONTRACT_PATH}`, "contract_path: contracts/other.json"),
    expectedWorkflow.replace("    with:\n", "    secrets: inherit\n    with:\n"),
    `${expectedWorkflow}  extra:\n    runs-on: ubuntu-latest\n`,
  ]) assert.equal(validateCaller(mutation), false);
});

test("Audit workflow produces the same-head owner receipt before auditing without weakening the audit", async () => {
  const text = await readFile(
    new URL("../../.github/workflows/clean-checkout-reproducibility-audit.yml", import.meta.url),
    "utf8",
  );
  const receiptStep = text.indexOf("- name: Produce same-head owner receipt");
  const auditStep = text.indexOf("- name: Audit current clean-checkout reproducibility evidence");
  assert.notEqual(receiptStep, -1);
  assert.ok(receiptStep < auditStep, "receipt must be produced before the audit reads it");
  const receiptBlock = text.slice(receiptStep, auditStep);
  assert.match(text, /on:\n  schedule:\n(?:\s+#[^\n]*\n)*    - cron: "\d{1,2} \d{1,2} \* \* \d"\n  workflow_dispatch:/);
  assert.doesNotMatch(text.slice(0, text.indexOf("\njobs:")), /^\s*push:/m);
  assert.match(text, /permissions:\n      contents: read\n      issues: read\n      actions: write\n/);
  assert.match(receiptBlock, /CALLER="clean-checkout-reproducibility-owner-receipt-caller\.yml"/);
  assert.match(receiptBlock, /gh workflow run "\$\{CALLER\}" --ref "\$\{DEFAULT_BRANCH\}"/);
  assert.match(receiptBlock, /gh run watch .* --exit-status/);
  assert.match(receiptBlock, /GITHUB_SHA/);
  assert.match(receiptBlock, /git ls-remote|repos\/\$\{GITHUB_REPOSITORY\}\/commits/);
  assert.match(receiptBlock, /superseded/);
  // the audit itself keeps the strict same-head inputs
  assert.match(text, /--source-sha "\$\{GITHUB_SHA\}"/);
  // the receipt caller stays dispatch-only so the audit's workflow_dispatch run filter still holds
  assert.equal(await readFile(
    new URL("../../.github/workflows/clean-checkout-reproducibility-owner-receipt-caller.yml", import.meta.url),
    "utf8",
  ), expectedWorkflow);
  assert.doesNotMatch(receiptBlock, /STARTED_AT=/, "run lookup must not depend on fragile runner wall-clock comparison");
});

test("Audit receipt step tracks dispatched run ID directly, verifies metadata fail-closed, and falls back to monotonic databaseId", async () => {
  const workflowText = await readFile(
    new URL("../../.github/workflows/clean-checkout-reproducibility-audit.yml", import.meta.url),
    "utf8",
  );
  const script = extractReceiptStepScript(workflowText);
  const targetSha = "74566f88fc4e98309e7bd834e0cbb8b0413a9610";
  const otherSha = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const callerPath = ".github/workflows/clean-checkout-reproducibility-owner-receipt-caller.yml";
  const validRunJson = {
    head_sha: targetSha,
    head_branch: "main",
    event: "workflow_dispatch",
    path: callerPath,
  };
  const priorRuns = [{ databaseId: 46898346221, headSha: otherSha }];

  // 1) gh workflow run이 run URL을 직접 반환하면 실제 --jq 메타데이터 검증 후 폴백 폴링 없이 watch한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: [{ status: 0, json: validRunJson }],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
    assert.equal(result.ghLog.some((line) => line.includes(".databaseId >")), false);
  }

  // 2) 직접 반환된 run의 head_sha·head_branch·event·path 중 하나라도 다르면 Fail-Closed로 거부한다.
  for (const mutated of [
    { ...validRunJson, head_sha: otherSha },
    { ...validRunJson, head_branch: "other-branch" },
    { ...validRunJson, event: "push" },
    { ...validRunJson, path: ".github/workflows/other.yml" },
  ]) {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: [{ status: 0, json: mutated }],
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /mismatch/i);
    assert.equal(result.watchedRunId, "");
  }

  // 3) Runs API가 일시적 404와 null 필드를 반환한 뒤 복구되면 재시도 끝에 정상 검증·watch한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: [
        { status: 1, json: null },
        { status: 0, json: { ...validRunJson, head_branch: null } },
        { status: 0, json: validRunJson },
      ],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
  }

  // 4) 메타데이터 조회가 끝내 실패하거나 필수 필드가 끝까지 비어 있으면(필드 밀림 없이) Fail-Closed로 거부한다.
  for (const responses of [
    [{ status: 1, json: null }],
    [{ status: 0, json: { ...validRunJson, head_branch: null } }],
  ]) {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: responses,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not be verified/);
    assert.equal(result.watchedRunId, "");
  }

  // 5) 동일 저장소 run URL이 서로 다른 ID로 복수 출력되면 모호한 입력으로 Fail-Closed 거부한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: [
        "https://github.com/AquilaXk/easysubway/actions/runs/46933676587",
        "https://github.com/AquilaXk/easysubway/actions/runs/46933676588",
        "",
      ].join("\n"),
      runApiResponses: [{ status: 0, json: validRunJson }],
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /ambiguous/);
    assert.equal(result.watchedRunId, "");
  }

  // 6) 이전 이력이 비어 있고([]) URL 미반환 + 폴백 조회 일시 실패 후 복구돼도 BEFORE_MAX_ID=0 기준 새 run을 추적한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: [],
      dispatchStdout: "",
      pollRunListResponses: [
        { status: 1, json: null },
        { status: 0, json: [{ databaseId: 46933676587, headSha: targetSha }] },
      ],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
    assert.ok(result.ghLog.some((line) => line.includes(".databaseId > 0")));
  }

  // 7) 다른 저장소 URL은 무시하고 monotonic databaseId > BEFORE_MAX_ID 폴백으로 이전 동일 SHA run을 건너뛴다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: [{ databaseId: 46898346221, headSha: targetSha }],
      dispatchStdout: "https://github.com/OtherOwner/other/actions/runs/99999999999\n",
      pollRunListResponses: [
        { status: 0, json: [{ databaseId: 46898346221, headSha: targetSha }] },
        {
          status: 0,
          json: [
            { databaseId: 46898346221, headSha: targetSha },
            { databaseId: 46933676587, headSha: targetSha },
          ],
        },
      ],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
  }

  // 8) URL도 없고 폴백 폴링에서도 새 run을 못 찾으면 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "",
      pollRunListResponses: [
        { status: 0, json: [{ databaseId: 46898346221, headSha: targetSha }] },
      ],
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /was not found/);
    assert.equal(result.watchedRunId, "");
  }

  // 9) BEFORE_MAX_ID가 숫자가 아니면 디스패치 전에 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRunsRawOutput: "not-a-number",
      dispatchStdout: "",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /invalid previous owner receipt max run id/);
    assert.equal(result.ghLog.some((line) => line.startsWith("workflow run ")), false);
  }

  // 10) watch 직후 updated_at 변동·아티팩트 지연 전파를 거쳐 연속 2회 동일 지문이 확인되면 정착 완료로 통과한다.
  {
    const artifactName = `clean-checkout-reproducibility-owner-receipt-${targetSha}`;
    const artifactDigest = "sha256:" + "a".repeat(64);
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: [{ status: 0, json: validRunJson }],
      settleRunsApiResponses: [
        { status: 0, json: { workflow_runs: [] } },
        { status: 0, json: { workflow_runs: [{ id: 46933676587, updated_at: "2026-12-13T13:12:41Z" }] } },
        { status: 0, json: { workflow_runs: [{ id: 46933676587, updated_at: "2026-12-13T13:12:42Z" }] } },
        { status: 0, json: { workflow_runs: [{ id: 46933676587, updated_at: "2026-12-13T13:12:42Z" }] } },
      ],
      settleArtifactsApiResponses: [
        { status: 0, json: { artifacts: [] } },
        { status: 0, json: { artifacts: [{ id: 9001, name: artifactName, expired: false, digest: artifactDigest }] } },
        { status: 0, json: { artifacts: [{ id: 9001, name: artifactName, expired: false, digest: artifactDigest }] } },
        { status: 0, json: { artifacts: [{ id: 9001, name: artifactName, expired: false, digest: artifactDigest }] } },
      ],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
  }

  // 11) watch 후 아티팩트가 끝내 정착하지 않으면 감사 단계 진입 전 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeRuns: priorRuns,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiResponses: [{ status: 0, json: validRunJson }],
      settleRunsApiResponses: [
        { status: 0, json: { workflow_runs: [{ id: 46933676587, updated_at: "2026-12-13T13:12:41Z" }] } },
      ],
      settleArtifactsApiResponses: [
        { status: 0, json: { artifacts: [] } },
      ],
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /did not settle in GitHub API/);
    assert.equal(result.watchedRunId, "46933676587");
  }
});

test("phase entrypoint maps only the four approved commands and fails closed", async () => {
  const { runHubReproducibilityPhase } = await import("./run-clean-checkout-reproducibility-phase.mjs");
  const lockBytes = await readFile(new URL("../../tools/qa/package-lock.json", import.meta.url));
  const calls = [];
  const spawnProcess = (executable, arguments_, options) => {
    calls.push({ executable, arguments_, options });
    return { status: 0, error: undefined };
  };
  const base = {
    nodeVersion: "24.19.0",
    repositoryRoot: "/workspace",
    lockBytes,
    spawnProcess,
  };

  assert.equal(runHubReproducibilityPhase(["setup", "24", TOOLCHAIN_DIGEST], base), 0);
  assert.equal(runHubReproducibilityPhase(["build"], base), 0);
  assert.equal(runHubReproducibilityPhase(["test"], base), 0);
  assert.equal(runHubReproducibilityPhase(["debug"], base), 0);
  assert.deepEqual(calls.map(({ arguments_ }) => arguments_), [
    ["tools/ci/check-contracts.mjs", "--workspace", "contracts/workspaces/hub.json", "--current-only", "--local-contracts-only"],
    ["--test", "tools/repo/audit-clean-checkout-reproducibility.test.mjs", "tools/repo/produce-clean-checkout-reproducibility-owner-receipt.test.mjs"],
    ["tools/ci/api-catalog.mjs", "list"],
  ]);
  assert.equal(calls.every(({ executable, options }) => executable === process.execPath
    && options.cwd === "/workspace"
    && options.shell === false
    && options.stdio === "ignore"), true);

  for (const arguments_ of [[], ["unknown"], ["build", "extra"], ["setup", "23", TOOLCHAIN_DIGEST]]) {
    assert.throws(() => runHubReproducibilityPhase(arguments_, base), /D13_HUB_PHASE_INVALID/);
  }
  assert.throws(() => runHubReproducibilityPhase(["setup", "24", "0".repeat(64)], base), /D13_HUB_TOOLCHAIN_MISMATCH/);
  assert.throws(() => runHubReproducibilityPhase(["setup", "24", TOOLCHAIN_DIGEST], { ...base, nodeVersion: "23.0.0" }), /D13_HUB_NODE_MISMATCH/);
  for (const command of ["build", "test", "debug"]) {
    assert.throws(() => runHubReproducibilityPhase([command], { ...base, nodeVersion: "23.0.0" }), /D13_HUB_NODE_MISMATCH/);
    assert.throws(() => runHubReproducibilityPhase([command], { ...base, lockBytes: Buffer.from("mismatch") }), /D13_HUB_TOOLCHAIN_MISMATCH/);
  }
  assert.equal(calls.length, 3);
  assert.throws(() => runHubReproducibilityPhase(["build"], { ...base, spawnProcess: () => ({ status: 1 }) }), /D13_HUB_PHASE_NONZERO/);
  assert.throws(() => runHubReproducibilityPhase(["build"], { ...base, spawnProcess: () => ({ error: new Error("raw") }) }), /D13_HUB_PHASE_START_FAILED/);
});

function phase(name, arguments_, networkPolicy, timeoutSeconds) {
  return {
    phase: name,
    entrypoint: ENTRYPOINT,
    arguments: arguments_,
    workingDirectory: ".",
    requiredEnvironment: [],
    networkPolicy,
    timeoutSeconds,
    expectedExitCode: 0,
  };
}

function validateCaller(value) {
  return value === expectedWorkflow;
}

function extractReceiptStepScript(workflowText) {
  const receiptMarker = "- name: Produce same-head owner receipt";
  const auditMarker = "- name: Audit current clean-checkout reproducibility evidence";
  const start = workflowText.indexOf(receiptMarker);
  const end = workflowText.indexOf(auditMarker);
  assert.notEqual(start, -1);
  assert.ok(start < end);
  const stepBlock = workflowText.slice(start, end);
  const runIdx = stepBlock.indexOf("run: |\n");
  assert.notEqual(runIdx, -1);
  return stepBlock
    .slice(runIdx + "run: |\n".length)
    .split("\n")
    .map((line) => (line.startsWith("          ") ? line.slice(10) : line))
    .join("\n");
}

async function executeReceiptStepWithFakeGh(script, config) {
  const workDir = await mkdtemp(path.join(tmpdir(), "receipt-step-test-"));
  const ghPath = path.join(workDir, "gh");
  const statePath = path.join(workDir, "state.json");
  const logPath = path.join(workDir, "gh.log");
  const watchedPath = path.join(workDir, "watched.txt");
  const defaultArtifactName = `clean-checkout-reproducibility-owner-receipt-${config.targetSha}`;
  const defaultArtifactDigest = "sha256:" + "0".repeat(64);
  const initialState = {
    targetSha: config.targetSha,
    beforeRuns: config.beforeRuns ?? [],
    beforeRunsRawOutput: config.beforeRunsRawOutput ?? null,
    dispatchStdout: config.dispatchStdout ?? "",
    runApiResponses: config.runApiResponses ?? [],
    runApiCalls: 0,
    pollRunListResponses: config.pollRunListResponses ?? [],
    pollRunListCalls: 0,
    settleRunsApiResponses: config.settleRunsApiResponses ?? [
      { status: 0, json: { workflow_runs: [{ id: 46933676587, updated_at: "2026-12-13T13:12:42Z" }] } },
    ],
    settleRunsApiCalls: 0,
    settleArtifactsApiResponses: config.settleArtifactsApiResponses ?? [
      { status: 0, json: { artifacts: [{ id: 9001, name: defaultArtifactName, expired: false, digest: defaultArtifactDigest }] } },
    ],
    settleArtifactsApiCalls: 0,
  };
  // Node 기반 스텁 gh는 워크플로가 넘긴 실제 --jq 표현식을 진짜 jq 바이너리로 평가한다.
  const fakeGh = `#!${process.execPath}
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(logPath)}, args.join(" ") + "\\n");
const state = JSON.parse(readFileSync(${JSON.stringify(statePath)}, "utf8"));
const jqIdx = args.indexOf("--jq");
const jqExpr = jqIdx >= 0 ? args[jqIdx + 1] : null;

function emitJson(value) {
  if (!jqExpr) {
    process.stdout.write(JSON.stringify(value) + "\\n");
    return;
  }
  const jq = spawnSync("jq", ["-r", jqExpr], { input: JSON.stringify(value), encoding: "utf8" });
  if (jq.error) throw jq.error;
  if (jq.status !== 0) {
    process.stderr.write(jq.stderr || "jq failed\\n");
    process.exit(jq.status ?? 1);
  }
  process.stdout.write(jq.stdout);
}

function nextResponse(list, counterKey) {
  const idx = state[counterKey];
  state[counterKey] = idx + 1;
  writeFileSync(${JSON.stringify(statePath)}, JSON.stringify(state));
  if (list.length === 0) return { status: 1, json: null };
  return list[Math.min(idx, list.length - 1)];
}

if (args[0] === "api" && /^repos\\/.+\\/commits\\//.test(args[1] ?? "")) {
  emitJson({ sha: state.targetSha });
  process.exit(0);
}
if (args[0] === "api" && /^repos\\/.+\\/actions\\/workflows\\/.+\\/runs\\?/.test(args[1] ?? "")) {
  const res = nextResponse(state.settleRunsApiResponses, "settleRunsApiCalls");
  if (res.status !== 0) process.exit(res.status);
  emitJson(res.json);
  process.exit(0);
}
if (args[0] === "api" && /^repos\\/.+\\/actions\\/runs\\/[0-9]+\\/artifacts\\?/.test(args[1] ?? "")) {
  const res = nextResponse(state.settleArtifactsApiResponses, "settleArtifactsApiCalls");
  if (res.status !== 0) process.exit(res.status);
  emitJson(res.json);
  process.exit(0);
}
if (args[0] === "api" && /^repos\\/.+\\/actions\\/runs\\/[0-9]+$/.test(args[1] ?? "")) {
  const res = nextResponse(state.runApiResponses, "runApiCalls");
  if (res.status !== 0) process.exit(res.status);
  emitJson(res.json);
  process.exit(0);
}
if (args[0] === "run" && args[1] === "list") {
  if (args.includes("--status") && args[args.indexOf("--status") + 1] === "success") {
    emitJson([]);
    process.exit(0);
  }
  if (jqExpr && jqExpr.includes("max // 0")) {
    if (state.beforeRunsRawOutput !== null) {
      process.stdout.write(state.beforeRunsRawOutput + "\\n");
      process.exit(0);
    }
    emitJson(state.beforeRuns);
    process.exit(0);
  }
  const res = nextResponse(state.pollRunListResponses, "pollRunListCalls");
  if (res.status !== 0) process.exit(res.status);
  emitJson(res.json);
  process.exit(0);
}
if (args[0] === "workflow" && args[1] === "run") {
  process.stdout.write(state.dispatchStdout);
  process.exit(0);
}
if (args[0] === "run" && args[1] === "watch") {
  writeFileSync(${JSON.stringify(watchedPath)}, String(args[2] ?? ""));
  process.exit(0);
}
process.stderr.write("unexpected gh invocation: " + args.join(" ") + "\\n");
process.exit(99);
`;
  try {
    await writeFile(statePath, JSON.stringify(initialState), "utf8");
    await writeFile(ghPath, fakeGh, "utf8");
    await chmod(ghPath, 0o755);
    const sleepPath = path.join(workDir, "sleep");
    await writeFile(sleepPath, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    await chmod(sleepPath, 0o755);
    const result = spawnSync("bash", ["-euo", "pipefail", "-c", script], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${workDir}:${process.env.PATH ?? ""}`,
        GITHUB_REPOSITORY: "AquilaXk/easysubway",
        GITHUB_SHA: config.targetSha,
        DEFAULT_BRANCH: "main",
      },
    });
    const ghLog = (await readFile(logPath, "utf8").catch(() => "")).trim().split("\n").filter(Boolean);
    const watchedRunId = (await readFile(watchedPath, "utf8").catch(() => "")).trim();
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, ghLog, watchedRunId };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
