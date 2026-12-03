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
  assert.match(text, /on:\n  push:\n    branches: \[main\]/);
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

  // 1) gh workflow run이 run URL을 직접 반환하면 gh run list 폴링 없이 메타데이터 검증 후 watch한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiMeta: `${targetSha}\tmain\tworkflow_dispatch\t.github/workflows/clean-checkout-reproducibility-owner-receipt-caller.yml`,
      pollRunListResult: "",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
  }

  // 2) 직접 반환된 run의 head_sha가 기대 SHA와 다르면 Fail-Closed로 실패하고 watch를 호출하지 않는다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiMeta: `${otherSha}\tmain\tworkflow_dispatch\t.github/workflows/clean-checkout-reproducibility-owner-receipt-caller.yml`,
      pollRunListResult: "",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /mismatch/i);
    assert.equal(result.watchedRunId, "");
  }

  // 3) gh workflow run 출력에 URL이 없어도 monotonic databaseId > BEFORE_MAX_ID 폴백으로 찾는다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "",
      runApiMeta: "",
      pollRunListResult: "46933676587",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
    assert.ok(result.ghLog.some((line) => line.includes(".databaseId > 46898346221")));
  }

  // 4) 다른 저장소 URL이 출력되면 무시하고 안전하게 폴백 경로를 탄다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "https://github.com/OtherOwner/other/actions/runs/99999999999\n",
      runApiMeta: "",
      pollRunListResult: "46933676587",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.watchedRunId, "46933676587");
  }

  // 5) URL도 없고 폴백 폴링에서도 새 run을 못 찾으면 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "",
      runApiMeta: "",
      pollRunListResult: "",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /was not found/);
    assert.equal(result.watchedRunId, "");
  }

  // 6) 직접 반환된 run의 메타데이터 API 조회가 끝내 실패하면 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiMeta: "",
      pollRunListResult: "",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /could not be verified/);
    assert.equal(result.watchedRunId, "");
  }

  // 7) 직접 반환된 run의 workflow path가 다르면 Fail-Closed로 실패한다.
  {
    const result = await executeReceiptStepWithFakeGh(script, {
      targetSha,
      beforeMaxId: 46898346221,
      dispatchStdout: "https://github.com/AquilaXk/easysubway/actions/runs/46933676587\n",
      runApiMeta: `${targetSha}\tmain\tworkflow_dispatch\t.github/workflows/other.yml`,
      pollRunListResult: "",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /mismatch/i);
    assert.equal(result.watchedRunId, "");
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
  const logPath = path.join(workDir, "gh.log");
  const watchedPath = path.join(workDir, "watched.txt");
  const fakeGh = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$*" >> "${logPath}"
if [[ "$1" == "api" && "$2" == repos/*/commits/* ]]; then
  printf '%s\\n' "${config.targetSha}"
  exit 0
fi
if [[ "$1" == "api" && "$2" == repos/*/actions/runs/* ]]; then
  if [[ -z "${config.runApiMeta}" ]]; then
    exit 1
  fi
  printf '%b\\n' "${config.runApiMeta.replaceAll("\t", "\\t")}"
  exit 0
fi
if [[ "$1" == "run" && "$2" == "list" ]]; then
  if [[ "$*" == *"--status success"* ]]; then
    printf '0\\n'
    exit 0
  fi
  if [[ "$*" == *"max // 0"* ]]; then
    printf '%s\\n' "${config.beforeMaxId}"
    exit 0
  fi
  printf '%s\\n' "${config.pollRunListResult}"
  exit 0
fi
if [[ "$1" == "workflow" && "$2" == "run" ]]; then
  printf '%b' "${config.dispatchStdout.replaceAll("\n", "\\n")}"
  exit 0
fi
if [[ "$1" == "run" && "$2" == "watch" ]]; then
  printf '%s' "$3" > "${watchedPath}"
  exit 0
fi
echo "unexpected gh invocation: $*" >&2
exit 99
`;
  try {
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
