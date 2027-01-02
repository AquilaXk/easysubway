import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { findAffectedTests } from "./run-affected-tests.mjs";
import { jobBlock, step, steps, withoutComments } from "./workflow-structure.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const detectScript = path.join(root, "tools/ci/detect-changed-paths.sh");
const ciWorkflow = withoutComments(readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8"));
const platformWorkflow = withoutComments(readFileSync(path.join(root, ".github/workflows/platform-ci.yml"), "utf8"));

const OFF_OUTPUTS = Object.freeze({
  android: "false",
  backend: "false",
  mobile: "false",
  ios: "false",
  repository: "false",
  docs_only: "false",
  ci: "false",
  deploy: "false",
  datapack: "false",
  route_map: "false",
  realtime: "false",
  release: "false",
  contracts: "false",
  admin_qa: "false",
  release_gates: "false",
});
const DOCS_OUTPUTS = Object.freeze({ ...OFF_OUTPUTS, docs_only: "true", release_gates: "true" });
const PLATFORM_OUTPUTS = Object.freeze({ ...OFF_OUTPUTS, repository: "true", release_gates: "true" });

function classify(paths) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "changed-paths-"));
  try {
    const changedFile = path.join(directory, "changed-files.txt");
    writeFileSync(changedFile, `${paths.join("\n")}\n`);
    const env = { ...process.env };
    delete env.GITHUB_OUTPUT;
    delete env.GITHUB_STEP_SUMMARY;
    const result = spawnSync("bash", [detectScript, changedFile], {
      cwd: root,
      encoding: "utf8",
      env,
    });
    assert.equal(result.status, 0, result.stderr);
    return Object.fromEntries(
      result.stdout
        .trim()
        .split("\n")
        .map((line) => {
          const separator = line.indexOf("=");
          return [line.slice(0, separator), line.slice(separator + 1)];
        }),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function tokenizeCondition(source) {
  const tokens = [];
  let index = 0;
  while (index < source.length) {
    const rest = source.slice(index);
    const whitespace = /^\s+/u.exec(rest);
    if (whitespace) {
      index += whitespace[0].length;
      continue;
    }
    const operator = /^(?:&&|\|\||==|!=)/u.exec(rest);
    if (operator) {
      tokens.push({ type: "operator", value: operator[0] });
      index += operator[0].length;
      continue;
    }
    if (rest[0] === "(" || rest[0] === ")") {
      tokens.push({ type: "paren", value: rest[0] });
      index += 1;
      continue;
    }
    if (rest[0] === "'" || rest[0] === '"') {
      const end = rest.indexOf(rest[0], 1);
      assert.notEqual(end, -1, `unterminated string in condition: ${source}`);
      tokens.push({ type: "value", value: rest.slice(1, end) });
      index += end + 1;
      continue;
    }
    const word = /^[A-Za-z_][A-Za-z0-9_.-]*/u.exec(rest);
    if (word) {
      tokens.push({ type: "value", value: word[0] });
      index += word[0].length;
      continue;
    }
    throw new Error(`unsupported condition token near: ${rest}`);
  }
  return tokens;
}

function evaluateCondition(rawCondition, outputs, eventName) {
  let expression = rawCondition.trim();
  const wrapped = /^\$\{\{\s*([\s\S]*?)\s*\}\}$/u.exec(expression);
  if (wrapped) expression = wrapped[1];
  expression = expression.replace(/needs\.changes\.outputs\.([a-z_]+)/gu, (_, key) => {
    assert.ok(Object.hasOwn(outputs, key), `unknown classification output: ${key}`);
    return JSON.stringify(outputs[key]);
  });
  expression = expression.replace(/github\.event_name/gu, JSON.stringify(eventName));
  const tokens = tokenizeCondition(expression);
  let position = 0;
  const peek = () => tokens[position];
  const take = () => tokens[position++];

  const parsePrimary = () => {
    const token = take();
    assert.ok(token, `unexpected end of condition: ${rawCondition}`);
    if (token.type === "paren" && token.value === "(") {
      const value = parseOr();
      assert.equal(take()?.value, ")", `missing closing parenthesis in condition: ${rawCondition}`);
      return value;
    }
    assert.equal(token.type, "value", `unexpected token ${token.value} in condition: ${rawCondition}`);
    return token.value;
  };
  const parseComparison = () => {
    const left = parsePrimary();
    const next = peek();
    if (next?.type === "operator" && (next.value === "==" || next.value === "!=")) {
      const operator = take().value;
      const right = parsePrimary();
      return operator === "==" ? left === right : left !== right;
    }
    return typeof left === "boolean" ? left : left === "true";
  };
  const parseAnd = () => {
    let value = parseComparison();
    while (peek()?.type === "operator" && peek().value === "&&") {
      take();
      const right = parseComparison();
      value = value && right;
    }
    return value;
  };
  const parseOr = () => {
    let value = parseAnd();
    while (peek()?.type === "operator" && peek().value === "||") {
      take();
      const right = parseAnd();
      value = value || right;
    }
    return value;
  };

  const result = parseOr();
  assert.equal(position, tokens.length, `unparsed condition tokens in: ${rawCondition}`);
  return result;
}

const jobCondition = (job) => /^    if: (.+)$/mu.exec(job)?.[1] ?? null;
const stepCondition = (jobStep) => /^        if: (.+)$/mu.exec(jobStep)?.[1] ?? null;

function jobRuns(workflow, jobId, outputs, eventName) {
  const condition = jobCondition(jobBlock(workflow, jobId));
  return condition === null || evaluateCondition(condition, outputs, eventName);
}

function activeSteps(workflow, jobId, outputs, eventName) {
  return steps(jobBlock(workflow, jobId))
    .filter(({ text }) => {
      const condition = stepCondition(text);
      return condition === null || evaluateCondition(condition, outputs, eventName);
    })
    .map(({ name }) => name);
}

const PATH_CLASSIFIED_CI_JOBS = [
  "changes",
  "pr-title",
  "release-gate-consistency",
  "admin-qa-gates",
  "repository-contracts",
];

test("문서 전용 경로는 docs_only로만 분류한다", () => {
  for (const changedPath of ["README.md", "README.ko.md", "SECURITY.md", "THIRD_PARTY_NOTICES.md", "LICENSE"]) {
    assert.deepEqual(classify([changedPath]), DOCS_OUTPUTS, changedPath);
  }
  assert.deepEqual(classify(["README.ko.md", "tools/platform/deploy-observability-config.mjs"]), PLATFORM_OUTPUTS);
});

test("tools/platform 경로는 repository 변경으로 분류한다", () => {
  assert.deepEqual(classify(["tools/platform/deploy-observability-config.mjs"]), PLATFORM_OUTPUTS);
});

test("문서 분류는 계약 테스트와 정책 검사를 실행하고 무거운 QA 잡은 건너뛴다", () => {
  const jobs = PATH_CLASSIFIED_CI_JOBS.filter((jobId) => jobRuns(ciWorkflow, jobId, DOCS_OUTPUTS, "push"));
  assert.deepEqual(jobs, ["changes", "release-gate-consistency", "repository-contracts"]);
  assert.deepEqual(activeSteps(ciWorkflow, "repository-contracts", DOCS_OUTPUTS, "push"), [
    "Repository CI / Checkout repository",
    "Repository CI / Set up Node.js",
    "Repository CI / Validate whitespace",
    "Repository CI / Run contract tests",
    "Repository CI / Validate tracked Markdown policy",
  ]);

  const repositoryJob = jobBlock(ciWorkflow, "repository-contracts");
  const contractStep = step(repositoryJob, "Repository CI / Run contract tests");
  for (const testFile of [
    "tools/ci/check-boundaries.test.mjs",
    "tools/ci/documentation-inventory.test.mjs",
    "tools/ci/precheck.test.mjs",
  ]) {
    assert.ok(contractStep.includes(testFile), testFile);
  }
  const releaseGateJob = jobBlock(ciWorkflow, "release-gate-consistency");
  for (const testFile of [
    "tools/ci/check-contracts.test.mjs",
    "tools/ci/check-documentation-fragment-sync.test.mjs",
    "tools/ci/guard-anti-cheat.test.mjs",
  ]) {
    assert.ok(releaseGateJob.includes(testFile), testFile);
  }

  for (const [changedPath, expectedTests] of [
    [
      "README.ko.md",
      ["tools/ci/backend-ci-scope.test.mjs", "tools/ci/check-contracts.test.mjs", "tools/ci/mobile-ci-scope.test.mjs"],
    ],
    [
      "SECURITY.md",
      ["tools/ci/mobile-ci-scope.test.mjs", "tools/ci/production-deploy-actor-gates.test.mjs"],
    ],
    [
      "THIRD_PARTY_NOTICES.md",
      ["tools/ci/mobile-ci-scope.test.mjs", "tools/release/mobile-release-standard.test.mjs"],
    ],
  ]) {
    const affected = findAffectedTests([changedPath], root);
    for (const testFile of expectedTests) {
      assert.ok(affected.includes(testFile), `${changedPath} must affect ${testFile}`);
    }
  }
});

test("tools/platform 분류는 저장소 계약 검사와 Platform CI 계약 테스트를 실행하고 Admin QA Gates는 건너뛴다", () => {
  const jobs = PATH_CLASSIFIED_CI_JOBS.filter((jobId) => jobRuns(ciWorkflow, jobId, PLATFORM_OUTPUTS, "push"));
  assert.deepEqual(jobs, [
    "changes",
    "release-gate-consistency",
    "repository-contracts",
  ]);

  // 순수 데이터팩 원천·릴리스·리포트 산출물 봇 push는 datapack=true로만 분류해
  // release-gate-consistency·admin-qa-gates·전체 계약 테스트는 건너뛰고 경계·봇 골든 가드만 유지한다.
  const datapackSnapshotOutputs = classify([
    "tools/datapack/sources/seoul-metro-accessibility-20270101T000000000Z.json",
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/reports/nationwide-requirement-ownership-ledger.json",
  ]);
  assert.deepEqual(datapackSnapshotOutputs, { ...OFF_OUTPUTS, datapack: "true" });
  assert.deepEqual(
    PATH_CLASSIFIED_CI_JOBS.filter((jobId) => jobRuns(ciWorkflow, jobId, datapackSnapshotOutputs, "push")),
    ["changes", "repository-contracts"],
  );
  assert.deepEqual(activeSteps(ciWorkflow, "repository-contracts", datapackSnapshotOutputs, "push"), [
    "Repository CI / Skip unchanged area",
    "Repository CI / Checkout repository",
    "Repository CI / Set up Node.js",
    "Repository CI / Check directory boundaries",
    "Repository CI / Guard bot data golden sync",
  ]);

  // tools/datapack 코드(*.mjs 등) 변경은 repository·datapack·mobile·android·ios·deploy·release_gates를 모두 켠다.
  for (const datapackCodePath of ["tools/datapack/build-datapack.mjs", "tools/datapack/lib/source-ledger.mjs"]) {
    const codeOutputs = classify([datapackCodePath]);
    assert.deepEqual(
      codeOutputs,
      {
        ...OFF_OUTPUTS,
        repository: "true",
        datapack: "true",
        mobile: "true",
        android: "true",
        ios: "true",
        deploy: "true",
        release_gates: "true",
      },
      datapackCodePath,
    );
    assert.ok(
      activeSteps(ciWorkflow, "repository-contracts", codeOutputs, "push").includes("Repository CI / Run contract tests"),
      datapackCodePath,
    );
  }

  // backend 또는 tools/qa 변경은 Admin QA Gates와 Release Gate Consistency를 모두 실행한다.
  for (const adminPath of ["backend/src/main/resources/templates/admin/dashboard.html", "tools/qa/admin-accessibility-qa.mjs"]) {
    const outputs = classify([adminPath]);
    assert.equal(outputs.admin_qa, "true", adminPath);
    assert.equal(outputs.release_gates, "true", adminPath);
    assert.equal(jobRuns(ciWorkflow, "admin-qa-gates", outputs, "pull_request"), true, adminPath);
    assert.equal(jobRuns(ciWorkflow, "release-gate-consistency", outputs, "pull_request"), true, adminPath);
  }

  // tools/qa/*.test.mjs는 Admin QA Gates에서 npm ci 이전에 1회 실행되고 Repository CI에서 중복 실행하지 않는다.
  const adminQaJob = jobBlock(ciWorkflow, "admin-qa-gates");
  assert.ok(
    adminQaJob.indexOf("Admin QA Gates / Run static QA gates") < adminQaJob.indexOf("Admin QA Gates / Install pinned QA tools"),
    "static QA gates must run before npm ci",
  );
  assert.equal(
    step(jobBlock(ciWorkflow, "repository-contracts"), "Repository CI / Run contract tests").includes("tools/qa/*.test.mjs"),
    false,
    "repository-contracts must not duplicate tools/qa/*.test.mjs",
  );
  assert.deepEqual(activeSteps(ciWorkflow, "repository-contracts", PLATFORM_OUTPUTS, "push"), [
    "Repository CI / Checkout repository",
    "Repository CI / Set up Node.js",
    "Repository CI / Validate whitespace",
    "Repository CI / Run contract tests",
    "Repository CI / Check directory boundaries",
    "Repository CI / Guard bot data golden sync",
    "Repository CI / Run security tool tests",
    "Repository CI / Validate tracked Markdown policy",
  ]);

  const repositoryJob = jobBlock(ciWorkflow, "repository-contracts");
  const contractStep = step(repositoryJob, "Repository CI / Run contract tests");
  for (const testFile of [
    "tools/ci/check-boundaries.test.mjs",
    "tools/ci/precheck.test.mjs",
    "tools/ci/guard-bot-golden-sync.test.mjs",
  ]) {
    assert.ok(contractStep.includes(testFile), testFile);
  }

  const platformJob = jobBlock(platformWorkflow, "platform");
  assert.equal(jobCondition(platformJob), null);
  const platformTestStep = step(platformJob, "Test platform contracts");
  for (const testFile of [
    "tools/platform/no-mutable-contract-source.test.mjs",
    "tools/platform/prepare-deployment-env.test.mjs",
    "tools/platform/deploy-observability-config.test.mjs",
    "tools/platform/homeserver-k3s.test.mjs",
  ]) {
    assert.ok(platformTestStep.includes(testFile), testFile);
  }

  const affected = findAffectedTests(["tools/platform/deploy-observability-config.mjs"], root);
  for (const testFile of [
    "tools/platform/deploy-observability-config.test.mjs",
    "tools/ci/observability-config-deploy-workflow.test.mjs",
  ]) {
    assert.ok(affected.includes(testFile), `platform change must affect ${testFile}`);
  }
});
