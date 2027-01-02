import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CANDIDATE_SOURCE_BINDING_STATES,
  RELEASE_CANDIDATE_PATHS,
  assessCandidateSourceBinding,
  planNationwideCandidateRefresh,
  readProductionPublishModeArgs,
  readReleaseCandidateModeArgs,
  runPlanDatapackReleaseChain,
} from "./plan-datapack-release-chain.mjs";
import { syncCandidateChainTriggerPaths } from "./sync-candidate-chain-trigger-paths.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  CANDIDATE_BOUND_PATHS,
  CANDIDATE_BOUND_TRIGGER_PATTERNS,
  deriveCandidateBoundTriggerPatterns,
  hasVolatileSnapshotToken,
  matchesTriggerPattern,
  validateCandidateBoundTriggerCoverage,
} from "../datapack/lib/candidate-bound-paths.mjs";
import {
  CANDIDATE_INPUT_MANIFEST_PATH,
  buildCandidateInputManifest,
  serializeCandidateInputManifest,
} from "../datapack/lib/candidate-input-bundle.mjs";
import { NATIONWIDE_CANDIDATE_INPUT_PATHS } from "../datapack/validate-candidate-source-set.mjs";
import { fiveRegionCandidateSourceSetInput, fixtureBytes } from "../datapack/test-fixtures/five-region-source-input.mjs";

const committedSpec = { productionScopeId: "nationwide_routing_android_v1", releaseSequence: 126 };
const now = new Date("2026-10-04T04:31:38.280Z");

function workflowText(file) {
  return readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), "utf8");
}

function stepBody(yml, name) {
  const start = yml.indexOf(`      - name: ${name}\n`);
  assert.notEqual(start, -1, `missing workflow step: ${name}`);
  const end = yml.indexOf("\n      - name: ", start + 1);
  return yml.slice(start, end === -1 ? yml.length : end);
}

// workflow run 블록을 그대로 꺼내 실제 bash로 실행한다(문자열 일치가 아니라 동작을 검증).
function stepScript(yml, name) {
  const body = stepBody(yml, name);
  const marker = "\n        run: |\n";
  const begin = body.indexOf(marker);
  assert.notEqual(begin, -1, `step has no run block: ${name}`);
  return body.slice(begin + marker.length).split("\n").map((line) => line.replace(/^ {10}/u, "")).join("\n");
}

function runStep(yml, name, { cwd, env = {} }) {
  return spawnSync("/bin/bash", ["-e", "-c", stepScript(yml, name)], {
    cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  });
}

function git(cwd, ...args) {
  const result = spawnSync("/usr/bin/git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

async function gitRepository() {
  const root = await mkdtemp(path.join(os.tmpdir(), "release-chain-git-"));
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "test");
  git(root, "config", "user.email", "test@example.invalid");
  return root;
}

const CANDIDATE_BOUND_PATH_FILES = [
  "tools/datapack/candidate-bound-paths.mjs",
  "tools/datapack/lib/candidate-bound-paths.mjs",
  "tools/datapack/release/nationwide-candidate-input-manifest.json",
];

async function installCandidateBoundPaths(root) {
  for (const relative of CANDIDATE_BOUND_PATH_FILES) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), readFileSync(relative));
  }
}

function collectLocalModuleGraph(entryRelative) {
  const seen = new Set();
  const stack = [entryRelative];
  while (stack.length > 0) {
    const relative = stack.pop();
    if (seen.has(relative)) continue;
    seen.add(relative);
    const source = readFileSync(relative, "utf8");
    for (const match of source.matchAll(/from\s+"(\.[^"]+)"/gu)) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1]));
      if (!seen.has(next)) stack.push(next);
    }
  }
  return [...seen].sort(codepointCompare);
}

async function installReleaseChainPlannerModules(root) {
  const modules = collectLocalModuleGraph("tools/ci/plan-datapack-release-chain.mjs");
  for (const relative of modules) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), readFileSync(relative));
  }
  return modules;
}

async function boundCandidateRepository({
  candidateId = "nationwide-candidate-20400102-seq301",
  releaseSequence = 301,
  gateRun,
  root: providedRoot,
} = {}) {
  const root = providedRoot ?? await mkdtemp(path.join(os.tmpdir(), "bound-candidate-repo-"));
  const fixture = fiveRegionCandidateSourceSetInput({ runtimeEvidence: true });
  const productionScope = {
    ...fixture.productionScope,
    routingLaunchScope: { ...fixture.productionScope.routingLaunchScope, id: "nationwide_routing_android_v1" },
  };
  const productionScopeBytes = fixtureBytes(productionScope);
  const spec = {
    ...fixture.candidate,
    candidateId,
    releaseSequence,
    builderGitSha: "a".repeat(40),
    approvedAliasLedgerHash: "b".repeat(64),
    productionScope: { path: RELEASE_CANDIDATE_PATHS.productionScopePath, sha256: sha256(productionScopeBytes) },
    productionScopeId: "nationwide_routing_android_v1",
  };
  const specBytes = fixtureBytes(spec);
  const preparationBytes = fixtureBytes({
    schemaVersion: 1,
    releaseIdentity: { candidateId, releaseSequence },
  });
  const request = {
    schemaVersion: 1,
    artifactKind: "datapack-release-request",
    candidateId,
    scopeId: spec.productionScopeId,
    buildSpecSha256: sha256(specBytes),
    sourceSnapshotSetHash: spec.sourceSnapshotSetHash,
    approvedLedgerHash: spec.approvedAliasLedgerHash,
    requestedBy: gateRun ? "datapack-scheduled-refresh" : "data-operator-lead",
    approvedBy: gateRun ? "datapack-release-gates" : "data-release-authority",
    approvalId: `release-request-${candidateId}`,
    targetChannel: "production",
    ...(gateRun ? { gateRun } : {}),
  };
  const manifestInputEntries = [
    ["targets", NATIONWIDE_CANDIDATE_INPUT_PATHS.targets],
    ["tally", NATIONWIDE_CANDIDATE_INPUT_PATHS.tally],
    ["ownership", NATIONWIDE_CANDIDATE_INPUT_PATHS.ownership],
    ["inventory", NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory],
    ["sourceSnapshots", NATIONWIDE_CANDIDATE_INPUT_PATHS.sourceSnapshots],
    ["fanIn", NATIONWIDE_CANDIDATE_INPUT_PATHS.fanIn],
  ].map(([key, relative]) => {
    const bytes = fixture.inputBytes[key];
    return { path: relative, sha256: sha256(bytes), byteSize: bytes.length };
  });
  const manifestBytes = Buffer.from(serializeCandidateInputManifest(buildCandidateInputManifest({
    candidateId,
    candidateBuildSpecSha256: sha256(specBytes),
    preparationSha256: sha256(preparationBytes),
    fanInSha256: sha256(fixture.inputBytes.fanIn),
    entries: manifestInputEntries,
  })));
  const files = {
    [RELEASE_CANDIDATE_PATHS.buildSpecPath]: specBytes,
    [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: fixtureBytes(request),
    [RELEASE_CANDIDATE_PATHS.androidEvidencePath]: Buffer.from("{}\n"),
    [RELEASE_CANDIDATE_PATHS.strictRouteRegressionPath]: Buffer.from("{}\n"),
    [RELEASE_CANDIDATE_PATHS.productionScopePath]: productionScopeBytes,
    "tools/datapack/release/nationwide-candidate-preparation.json": preparationBytes,
    [CANDIDATE_INPUT_MANIFEST_PATH]: manifestBytes,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.targets]: fixture.inputBytes.targets,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.tally]: fixture.inputBytes.tally,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.ownership]: fixture.inputBytes.ownership,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory]: fixture.inputBytes.inventory,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.sourceSnapshots]: fixture.inputBytes.sourceSnapshots,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.fanIn]: fixture.inputBytes.fanIn,
    [NATIONWIDE_CANDIDATE_INPUT_PATHS.ownershipLedger]: fixture.inputBytes.ownershipLedger,
  };
  for (const [relative, bytes] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), bytes);
  }
  return { root, spec, request, fixture, filePaths: Object.keys(files) };
}

async function releaseRepository(mutate = (files) => files, { candidateId = "nationwide-candidate-20261004-seq127", releaseSequence = 127 } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "release-chain-"));
  const spec = {
    candidateId,
    productionScopeId: "nationwide_routing_android_v1",
    releaseSequence,
    publishedAt: "2026-10-04T22:23:31.456Z",
    builderGitSha: "a".repeat(40),
    sourceSnapshotSetHash: "a".repeat(64),
    approvedAliasLedgerHash: "b".repeat(64),
  };
  const specBytes = Buffer.from(`${JSON.stringify(spec, null, 2)}\n`);
  const request = {
    schemaVersion: 1,
    artifactKind: "datapack-release-request",
    candidateId: spec.candidateId,
    scopeId: spec.productionScopeId,
    buildSpecSha256: sha256(specBytes),
    sourceSnapshotSetHash: spec.sourceSnapshotSetHash,
    approvedLedgerHash: spec.approvedAliasLedgerHash,
    requestedBy: "data-operator-lead",
    approvedBy: "data-release-authority",
    approvalId: `release-request-${spec.candidateId}`,
    targetChannel: "production",
  };
  const files = mutate({
    [RELEASE_CANDIDATE_PATHS.buildSpecPath]: specBytes,
    [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(`${JSON.stringify(request, null, 2)}\n`),
    [RELEASE_CANDIDATE_PATHS.androidEvidencePath]: Buffer.from("{}\n"),
    [RELEASE_CANDIDATE_PATHS.strictRouteRegressionPath]: Buffer.from("{}\n"),
  });
  for (const [relative, bytes] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), bytes);
  }
  return { root, spec, request };
}

test("candidate refresh plan uses the run clock and explicit distinct roles (#927)", () => {
  assert.deepEqual(planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "data-operator-lead", approvedBy: "data-release-authority", committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
  }), {
    evaluatedAt: "2026-10-04T04:31:38.280Z",
    releaseSequence: 127,
    requestedBy: "data-operator-lead",
    approvedBy: "data-release-authority",
  });
});

test("candidate refresh plan rejects a sequence that does not advance the committed candidate", () => {
  for (const releaseSequence of ["126", "125", "0", "-1", "127.0", "1e3", "", " 127"]) {
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence, requestedBy: "a", approvedBy: "b", committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
    }), /CANDIDATE_REFRESH_RELEASE_SEQUENCE/u, releaseSequence);
  }
});

test("candidate refresh plan keeps the two-person rule and rejects unsafe role tokens", () => {
  assert.throws(() => planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "Data-Lead", approvedBy: "data-lead", committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
  }), /CANDIDATE_REFRESH_TWO_PERSON_RULE/u);
  for (const role of ["", "a b", "a\nb", "$(id)", "-flag", "x".repeat(65)]) {
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "127", requestedBy: role, approvedBy: "data-release-authority", committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
    }), /CANDIDATE_REFRESH_ROLE/u, JSON.stringify(role));
  }
});

test("candidate refresh plan only advances the nationwide candidate", () => {
  assert.throws(() => planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "a", approvedBy: "b",
    committedBuildSpec: { ...committedSpec, productionScopeId: "capital_pilot_android_v1" }, now, event: "workflow_dispatch",
  }), /CANDIDATE_REFRESH_SCOPE/u);
});

test("release-candidate modeArgs come only from repository files bound to the build spec", async () => {
  const { root, spec } = await releaseRepository();
  try {
    assert.deepEqual(await readReleaseCandidateModeArgs({ repositoryRoot: root }), {
      buildSpecPath: "tools/datapack/release/candidate-build-spec.json",
      releaseRequestId: `release-request-${spec.candidateId}`,
      releaseRequestPath: "tools/datapack/release/release-request.json",
      androidEvidencePath: "tools/datapack/release/android-evidence-summary.json",
      strictRouteRegressionPath: "tools/datapack/release/strict-route-regression-report.json",
      allowGaps: "false",
      sourceGovernanceEvaluationAt: "",
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("release-candidate dispatch is refused when the release request is not bound to the committed spec", async () => {
  const { root } = await releaseRepository((files) => {
    const request = JSON.parse(files[RELEASE_CANDIDATE_PATHS.releaseRequestPath]);
    request.buildSpecSha256 = "c".repeat(64);
    return { ...files, [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(JSON.stringify(request)) };
  });
  try {
    await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root }), /RELEASE_CANDIDATE_BINDING[\s\S]*buildSpecSha256/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("release-candidate dispatch is refused for a stale approval id, a non-nationwide spec, or missing evidence", async () => {
  const cases = [
    [(files) => {
      const request = JSON.parse(files[RELEASE_CANDIDATE_PATHS.releaseRequestPath]);
      request.approvalId = "release-request-nationwide-candidate-20261003-seq126";
      return { ...files, [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(JSON.stringify(request)) };
    }, /RELEASE_CANDIDATE_BINDING[\s\S]*approvalId/u],
    [(files) => {
      const spec = JSON.parse(files[RELEASE_CANDIDATE_PATHS.buildSpecPath]);
      spec.productionScopeId = "capital_pilot_android_v1";
      return { ...files, [RELEASE_CANDIDATE_PATHS.buildSpecPath]: Buffer.from(JSON.stringify(spec)) };
    }, /RELEASE_CANDIDATE_SCOPE/u],
    [(files) => {
      const copy = { ...files };
      delete copy[RELEASE_CANDIDATE_PATHS.strictRouteRegressionPath];
      return copy;
    }, /RELEASE_CANDIDATE_EVIDENCE/u],
  ];
  for (const [mutate, expected] of cases) {
    const { root } = await releaseRepository(mutate);
    try {
      await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root }), expected);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("CLI writes the candidate refresh plan to GitHub output and the modeArgs to an absolute file", async () => {
  const { root, spec } = await releaseRepository();
  try {
    const githubOutput = path.join(root, "github-output.txt");
    await runPlanDatapackReleaseChain({
      argv: ["candidate-refresh", "--release-sequence", "128", "--requested-by", "data-operator-lead",
        "--approved-by", "data-release-authority", "--event", "workflow_dispatch", "--github-output", githubOutput],
      repositoryRoot: root,
      now: () => now,
    });
    assert.equal(await readFile(githubOutput, "utf8"), [
      "evaluated_at=2026-10-04T04:31:38.280Z",
      "release_sequence=128",
      "requested_by=data-operator-lead",
      "approved_by=data-release-authority",
      "",
    ].join("\n"));
    // #1032, #1040: 스케줄러 App의 dispatch는 --actor와 --triggering-actor로 행위자를 받아 입력 없이 정기 역할을 쓴다.
    const appOutput = path.join(root, "github-output-app.txt");
    await runPlanDatapackReleaseChain({
      argv: ["candidate-refresh", "--release-sequence", "", "--requested-by", "", "--approved-by", "", "--event", "workflow_dispatch",
        "--actor", "easysubway-release-chain[bot]", "--triggering-actor", "easysubway-release-chain[bot]", "--github-output", appOutput],
      repositoryRoot: root,
      now: () => now,
    });
    assert.match(await readFile(appOutput, "utf8"), /^evaluated_at=2026-10-04T04:31:38\.280Z\nrelease_sequence=128\nrequested_by=datapack-scheduled-refresh\napproved_by=datapack-release-gates\n$/u);
    await assert.rejects(runPlanDatapackReleaseChain({
      argv: ["candidate-refresh", "--release-sequence", "", "--requested-by", "", "--approved-by", "", "--event", "workflow_dispatch",
        "--actor", "easysubway-release-chain[bot]", "--triggering-actor", "AquilaXk", "--github-output", appOutput],
      repositoryRoot: root,
      now: () => now,
    }), /CANDIDATE_REFRESH_ROLE_EVENT[\s\S]*actor and triggering_actor mismatch/u);
    const modeArgsOutput = path.join(root, "mode-args.json");
    await runPlanDatapackReleaseChain({ argv: ["release-candidate-mode-args", "--output", modeArgsOutput], repositoryRoot: root });
    assert.equal(JSON.parse(await readFile(modeArgsOutput, "utf8")).releaseRequestId, `release-request-${spec.candidateId}`);
    await assert.rejects(runPlanDatapackReleaseChain({ argv: ["release-candidate-mode-args", "--output", "relative.json"], repositoryRoot: root }),
      /PLAN_RELEASE_CHAIN_ARGUMENTS/u);
    await assert.rejects(runPlanDatapackReleaseChain({ argv: ["production-publish"], repositoryRoot: root }),
      /PLAN_RELEASE_CHAIN_ARGUMENTS/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// 마지막 수동 RC run 37109648483의 "Parse modeArgs" 로그에 찍힌 MODE_ARGS_INPUT 원문(2026-10-03T08:26:36Z).
const RUN_37109648483_MODE_ARGS = '{"buildSpecPath":"tools/datapack/release/candidate-build-spec.json","releaseRequestId":"release-request-nationwide-candidate-20261003-seq126","releaseRequestPath":"tools/datapack/release/release-request.json","androidEvidencePath":"tools/datapack/release/android-evidence-summary.json","strictRouteRegressionPath":"tools/datapack/release/strict-route-regression-report.json","allowGaps":"false","sourceGovernanceEvaluationAt":""}';

test("the seq126 candidate produces exactly the modeArgs of the manual RC run 37109648483 (F3)", async () => {
  const { root } = await releaseRepository(undefined, { candidateId: "nationwide-candidate-20261003-seq126", releaseSequence: 126 });
  try {
    assert.equal(JSON.stringify(await readReleaseCandidateModeArgs({ repositoryRoot: root })), RUN_37109648483_MODE_ARGS);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("committed release candidate files produce the fixed RC modeArgs with a nationwide approval id (F3)", async () => {
  const repositoryRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
  // #1069: 정기 역할 후보의 release request는 만든 workflow run(gateRun)을 결속하고, RC 계획은 그 run 기록 없이는 시작하지 않는다.
  // 기록은 커밋된 gateRun과 후보 시계에서 유도한다(run 창이 후보 시계를 덮고 gateRun의 모든 필드가 맞는 성공 기록). 사람 역할 후보는 기록이 필요 없다.
  const request = JSON.parse(readFileSync(path.join(repositoryRoot, RELEASE_CANDIDATE_PATHS.releaseRequestPath), "utf8"));
  const { publishedAt } = JSON.parse(readFileSync(path.join(repositoryRoot, RELEASE_CANDIDATE_PATHS.buildSpecPath), "utf8"));
  const { gateRun } = request;
  const gateRunRecord = gateRun === undefined ? undefined : gateRunRecordFor(gateRun, {
    startedAt: new Date(Date.parse(publishedAt) - 60_000).toISOString(), updatedAt: new Date(Date.parse(publishedAt) + 60_000).toISOString(),
  });

  // 상위 원천이 선행 갱신되어 후보 재생성 대기(AWAITING_CANDIDATE_REFRESH) 상태여도 손상(MISMATCH)은 즉시 실패해야 한다.
  // 대기 상태에서는 기본 RC 계획(라이브 원천 결속 활성화)이 fail-closed로 거부됨을 증명하고,
  // gateRun·고정 modeArgs 계약 검증은 커밋된 후보 자체 경계(verifySourceBinding: false)에서 수행한다.
  const liveBinding = await assessCandidateSourceBinding({ repositoryRoot });
  assert.notEqual(
    liveBinding.state,
    CANDIDATE_SOURCE_BINDING_STATES.MISMATCH,
    `committed candidate source binding is corrupted: ${liveBinding.reason ?? "unknown"}`,
  );
  const awaitingRefresh = liveBinding.state === CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH;
  if (awaitingRefresh) {
    assert.equal(liveBinding.ok, false);
    assert.ok(Array.isArray(liveBinding.stalePaths) && liveBinding.stalePaths.length > 0);
    await assert.rejects(
      readReleaseCandidateModeArgs({ repositoryRoot, ...(gateRunRecord === undefined ? {} : { gateRunRecord }) }),
      /RELEASE_CANDIDATE_SOURCE_BINDING/u,
      "재생성 대기 상태에서는 라이브 원천 결속 검사가 fail-closed로 RC 계획을 거부해야 한다",
    );
  }
  const sourceBindingOption = awaitingRefresh ? { verifySourceBinding: false } : {};
  if (gateRunRecord !== undefined) {
    await assert.rejects(
      readReleaseCandidateModeArgs({ repositoryRoot, ...sourceBindingOption }),
      /RELEASE_CANDIDATE_GATE_RUN[\s\S]*record is required/u,
      "gateRun이 결속된 후보는 기록 없이 시작하지 않는다",
    );
    await assertShiftedGateRunRecordsRejected({ repositoryRoot, gateRun, valid: gateRunRecord, ...sourceBindingOption });
  }
  const { releaseRequestId, ...fixed } = await readReleaseCandidateModeArgs({
    repositoryRoot,
    ...(gateRunRecord === undefined ? {} : { gateRunRecord }),
    ...sourceBindingOption,
  });
  assert.match(releaseRequestId, /^release-request-nationwide-candidate-\d{8}-seq[1-9]\d*$/u);
  const { releaseRequestId: _manual, ...manualFixed } = JSON.parse(RUN_37109648483_MODE_ARGS);
  assert.deepEqual(fixed, manualFixed);
});

test("nationwide candidate refresh workflow runs in CI on main and pushes directly to main without manual RC dispatch", () => {
  const yml = workflowText("nationwide-candidate-refresh.yml");
  assert.match(yml, /\n  workflow_dispatch:\n    inputs:\n/u);
  // 스케줄러 dispatch는 입력 없이 정기 역할을 쓰므로 입력은 선택이다. 사람 dispatch의 입력 검증은 plan 단계가 한다(비면 실패).
  for (const input of ["releaseSequence", "requestedBy", "approvedBy"]) {
    assert.match(yml, new RegExp(`\\n      ${input}:\\n[\\s\\S]*?required: false\\n        type: string\\n`, "u"));
  }
  assert.match(yml, /^on:\n  schedule:\n    - cron: "[^"]+"\n  workflow_dispatch:\n/mu);
  assert.doesNotMatch(yml, /\n  (push|pull_request|workflow_run):/u);
  // 단독 운영: PR·이슈·수동 dispatch 없이 main에 직접 push한다. release-candidate 체인은 그 push 트리거가 시작한다.
  assert.match(yml, /\n    permissions:\n      actions: read\n      contents: write\n/u);
  assert.doesNotMatch(yml, /actions:\s*write|pull-requests:\s*write|issues:\s*write|create-github-app-token|gh pr create|automation\//u);
  assert.match(yml, /if: \$\{\{ github\.ref == 'refs\/heads\/main' && \(\(github\.event_name == 'workflow_dispatch' && github\.event\.sender\.type == 'User'\) \|\| vars\.DATAPACK_SCHEDULED_CANDIDATE_REFRESH == 'true'\) \}\}/u);
  assert.match(yml, /cancel-in-progress: false/u);
  assert.match(yml, /persist-credentials: false/u);
  // dispatch 입력은 env로만 run에 들어간다(셸 주입 차단).
  for (const block of yml.split("\n      - name: ").slice(1)) {
    const run = block.split("\n        run: ")[1] ?? "";
    assert.doesNotMatch(run, /\$\{\{\s*(inputs|github\.event\.inputs)\./u);
  }
  const plan = stepBody(yml, "Validate candidate refresh inputs");
  assert.match(plan, /node tools\/ci\/plan-datapack-release-chain\.mjs candidate-refresh --release-sequence "\$\{RELEASE_SEQUENCE\}" --requested-by "\$\{REQUESTED_BY\}" --approved-by "\$\{APPROVED_BY\}" --event "\$\{EVENT_NAME\}" --actor "\$\{ACTOR\}" --triggering-actor "\$\{TRIGGERING_ACTOR\}" --github-output "\$\{GITHUB_OUTPUT\}"/u);
  assert.match(plan, /EVENT_NAME: \$\{\{ github\.event_name \}\}/u);
  // 행위자는 GitHub 컨텍스트에서만 받는다(입력으로 받지 않는다).
  assert.match(plan, /ACTOR: \$\{\{ github\.actor \}\}/u);
  assert.match(plan, /TRIGGERING_ACTOR: \$\{\{ github\.triggering_actor \}\}/u);
  const gate = stepBody(yml, "Record the candidate gate run");
  assert.match(gate, /node tools\/ci\/plan-datapack-release-chain\.mjs gate-run --output "\$\{RUNNER_TEMP\}\/candidate-gate-run\.json"/u);
  const refresh = stepBody(yml, "Refresh nationwide candidate");
  assert.match(refresh, /node tools\/datapack\/refresh-nationwide-candidate\.mjs --evaluated-at "\$\{EVALUATED_AT\}" --release-sequence "\$\{RELEASE_SEQUENCE\}" --requested-by "\$\{REQUESTED_BY\}" --approved-by "\$\{APPROVED_BY\}" --gate-run "\$\{RUNNER_TEMP\}\/candidate-gate-run\.json"/u);
  assert.match(refresh, /EVALUATED_AT: \$\{\{ steps\.plan\.outputs\.evaluated_at \}\}/u);
  // 후보 입력 매니페스트 바이트를 OCI에 올리는 PAR은 시크릿에서만 받는다.
  assert.match(refresh, /EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL: \$\{\{ secrets\.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL \}\}/u);
  const scope = stepBody(yml, "Verify candidate refresh output scope");
  assert.match(scope, /NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS/u);
  assert.match(scope, /git add -- "\$\{outputs\[@\]\}"/u);
  const push = stepBody(yml, "Commit and push nationwide candidate directly to main");
  assert.match(push, /node tools\/ci\/safe-bot-push\.mjs/u);
  assert.match(push, /--base-sha "\$\{CANDIDATE_BASE_SHA\}"/u);
  assert.match(push, /--bound-paths /u);
  assert.match(push, /--allowed-paths-file /u);
  assert.match(push, /--max-attempts 5/u);
  for (const body of [scope, push]) assert.doesNotMatch(body, /git add (-A|--all|\.)(\s|$)/u);
  assert.doesNotMatch(push, /git add/u);
  assert.doesNotMatch(yml, /Dispatch release candidate chain|datapack-release-candidate-chain\.yml/u);
  assert.ok(yml.indexOf("Validate candidate refresh inputs") < yml.indexOf("Refresh nationwide candidate"));
  assert.ok(yml.indexOf("Refresh nationwide candidate") < yml.indexOf("Verify candidate refresh output scope"));
  assert.ok(yml.indexOf("Verify candidate refresh output scope") < yml.indexOf("Commit and push nationwide candidate directly to main"));
  assert.doesNotMatch(yml, /gh pr merge|automerge|production-publish|datapack-release\.yml/u);
});

test("release candidate chain dispatches RC as workflow_dispatch when a candidate lands on main", () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  assert.match(yml, /^on:\n  push:\n    branches: \[main\]\n    # [^\n]*\n    # [^\n]*\n    paths:\n/mu);
  const triggerBlock = yml.match(/^on:\n  push:\n    branches: \[main\]\n(?:    # [^\n]*\n)+    paths:\n((?:      - [^\n]+\n)+)/mu)?.[1];
  assert.ok(triggerBlock, "on.push.paths block was not found");
  const triggerPaths = triggerBlock.trimEnd().split("\n").map((line) => line.replace(/^      - /u, ""));
  assert.deepEqual(triggerPaths, [...CANDIDATE_BOUND_TRIGGER_PATTERNS]);
  for (const boundPath of CANDIDATE_BOUND_PATHS) {
    assert.ok(triggerPaths.some((pattern) => matchesTriggerPattern(boundPath, pattern)), boundPath);
  }
  const coverage = validateCandidateBoundTriggerCoverage(CANDIDATE_BOUND_PATHS, triggerPaths);
  assert.equal(coverage.ok, true, JSON.stringify(coverage));
  for (const pattern of triggerPaths) {
    assert.equal(hasVolatileSnapshotToken(pattern), false, `volatile snapshot token in trigger pattern: ${pattern}`);
  }
  assert.doesNotMatch(yml, /\n  (schedule|pull_request|workflow_run):/u);
  assert.match(yml, /\npermissions:\n  actions: write\n  contents: read\n/u);
  assert.match(yml, /if: \$\{\{ github\.ref == 'refs\/heads\/main' \}\}/u);
  const supersede = stepBody(yml, "Skip a candidate superseded on main");
  assert.match(supersede, /while IFS= read -r bound_path; do candidate_bound_paths\+=\("\$\{bound_path\}"\); done < <\(node tools\/datapack\/candidate-bound-paths\.mjs\)/u);
  assert.match(supersede, /git diff --quiet "\$\{GITHUB_SHA\}" origin\/main -- "\$\{candidate_bound_paths\[@\]\}"/u);
  assert.match(supersede, /check-source-binding --allow-awaiting-refresh/u);
  assert.match(supersede, /AWAITING_CANDIDATE_REFRESH/u);
  const plan = stepBody(yml, "Build release-candidate modeArgs from repository files");
  assert.match(plan, /args=\(release-candidate-mode-args --output "\$\{RUNNER_TEMP\}\/release-candidate-mode-args\.json" --verify-source-binding\)/u);
  assert.match(plan, /node tools\/ci\/plan-datapack-release-chain\.mjs "\$\{args\[@\]\}"/u);
  assert.match(plan, /steps\.supersede\.outputs\.current == 'true'/u);
  const dispatch = stepBody(yml, "Dispatch release candidate");
  assert.match(dispatch, /steps\.supersede\.outputs\.current == 'true'/u);
  assert.match(dispatch, /gh workflow run datapack-release\.yml --repo "\$\{GITHUB_REPOSITORY\}" --ref main -f mode=release-candidate -f targetChannel=production -f modeArgs="\$\(cat "\$\{RUNNER_TEMP\}\/release-candidate-mode-args\.json"\)"/u);
  assert.doesNotMatch(yml, /production-publish|rollback|rollout-update|candidate-create|gh pr merge|continue-on-error/u);
});

test("candidate trigger path derivation stays stable across snapshot rotations and sync tool detects and repairs drift", async () => {
  const rotatedPaths = [
    ...CANDIDATE_BOUND_PATHS.filter((p) => !p.includes("busan-transportation-accessibility")),
    "tools/datapack/sources/busan-transportation-accessibility-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-20270101.json",
    "tools/datapack/itx-cheongchun-topology-evidence-20270101010101000.json",
  ];
  assert.deepEqual(
    deriveCandidateBoundTriggerPatterns(rotatedPaths),
    [...CANDIDATE_BOUND_TRIGGER_PATTERNS],
  );
  const checkLive = syncCandidateChainTriggerPaths({ check: true });
  assert.equal(checkLive.ok, true, JSON.stringify(checkLive));

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "candidate-trigger-sync-"));
  try {
    const wfRel = ".github/workflows/datapack-release-candidate-chain.yml";
    await mkdir(path.join(tempDir, ".github/workflows"), { recursive: true });
    const driftedWorkflow = workflowText("datapack-release-candidate-chain.yml").replace(
      "      - tools/datapack/sources/**\n",
      "      - tools/datapack/sources/busan-transportation-timetable-20261225.json\n",
    );
    await writeFile(path.join(tempDir, wfRel), driftedWorkflow);
    const drifted = syncCandidateChainTriggerPaths({ repositoryRoot: tempDir, check: true });
    assert.equal(drifted.ok, false);
    assert.ok(drifted.volatilePatterns.length > 0);
    const repaired = syncCandidateChainTriggerPaths({ repositoryRoot: tempDir, check: false });
    assert.equal(repaired.ok, true);
    assert.equal(repaired.updated, true);
    const verified = syncCandidateChainTriggerPaths({ repositoryRoot: tempDir, check: true });
    assert.equal(verified.ok, true);
    assert.equal(verified.updated, false);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("pre-dispatch source binding guard distinguishes awaiting-refresh from corruption and always fails closed on promotion", async () => {
  const repositoryRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
  const live = await assessCandidateSourceBinding({ repositoryRoot });
  assert.ok(
    live.state === CANDIDATE_SOURCE_BINDING_STATES.BOUND
      || live.state === CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH,
    `live repository source binding must be BOUND or AWAITING_CANDIDATE_REFRESH, got ${live.state}: ${live.reason ?? ""}`,
  );
  if (live.state === CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH) {
    assert.equal(live.ok, false);
    assert.ok(Array.isArray(live.stalePaths) && live.stalePaths.length > 0);
  }

  // 1. Clean BOUND fixture succeeds across assessment, CLI, RC modeArgs, and production-publish modeArgs.
  const bound = await boundCandidateRepository();
  try {
    const clean = await assessCandidateSourceBinding({ repositoryRoot: bound.root });
    assert.equal(clean.ok, true, clean.reason);
    assert.equal(clean.state, CANDIDATE_SOURCE_BINDING_STATES.BOUND);
    const cliStrict = await runPlanDatapackReleaseChain({ argv: ["check-source-binding"], repositoryRoot: bound.root });
    assert.equal(cliStrict.state, CANDIDATE_SOURCE_BINDING_STATES.BOUND);
    const cliAllow = await runPlanDatapackReleaseChain({ argv: ["check-source-binding", "--allow-awaiting-refresh"], repositoryRoot: bound.root });
    assert.equal(cliAllow.state, CANDIDATE_SOURCE_BINDING_STATES.BOUND);
    assert.equal((await readReleaseCandidateModeArgs({ repositoryRoot: bound.root, verifySourceBinding: true })).allowGaps, "false");
    assert.equal((await readProductionPublishModeArgs({
      repositoryRoot: bound.root, candidateRunId: "12345", promotionRunId: "67890", verifySourceBinding: true,
    })).candidateRunId, "12345");
  } finally {
    await rm(bound.root, { recursive: true, force: true });
  }

  // 2. Source-inventory advanced ahead of candidate (reproducing source activation commit ahead of refresh):
  //    classified as AWAITING_CANDIDATE_REFRESH, allowed only with --allow-awaiting-refresh,
  //    while strict check-source-binding, RC modeArgs, and production-publish modeArgs ALL fail closed.
  const invAhead = await boundCandidateRepository();
  try {
    const inventoryPath = path.join(invAhead.root, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
    const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
    inventory.sources[0].retrievedAt = "2040-01-02T00:00:00.000Z";
    await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`);

    const drifted = await assessCandidateSourceBinding({ repositoryRoot: invAhead.root });
    assert.equal(drifted.ok, false);
    assert.equal(drifted.state, CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH);
    assert.match(drifted.reason, /candidate source inventory semantic hash mismatch/u);
    assert.deepEqual(drifted.stalePaths, [NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory]);

    await assert.rejects(
      runPlanDatapackReleaseChain({ argv: ["check-source-binding"], repositoryRoot: invAhead.root }),
      /RELEASE_CANDIDATE_SOURCE_BINDING[\s\S]*candidate source inventory semantic hash mismatch/u,
    );
    const allowed = await runPlanDatapackReleaseChain({
      argv: ["check-source-binding", "--allow-awaiting-refresh"],
      repositoryRoot: invAhead.root,
    });
    assert.equal(allowed.ok, false);
    assert.equal(allowed.state, CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH);
    assert.deepEqual(allowed.stalePaths, [NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory]);

    await assert.rejects(
      readReleaseCandidateModeArgs({ repositoryRoot: invAhead.root, verifySourceBinding: true }),
      /RELEASE_CANDIDATE_SOURCE_BINDING[\s\S]*candidate source inventory semantic hash mismatch/u,
    );
    await assert.rejects(
      readProductionPublishModeArgs({
        repositoryRoot: invAhead.root,
        candidateRunId: "12345",
        promotionRunId: "67890",
        verifySourceBinding: true,
      }),
      /RELEASE_CANDIDATE_SOURCE_BINDING[\s\S]*candidate source inventory semantic hash mismatch/u,
    );
  } finally {
    await rm(invAhead.root, { recursive: true, force: true });
  }

  // 3. Source-snapshots ledger head advanced ahead of candidate (reproducing derivative rebinding commit ahead of refresh):
  //    classified as AWAITING_CANDIDATE_REFRESH while promotion paths still fail closed.
  const ledgerAhead = await boundCandidateRepository();
  try {
    const ledgerPath = path.join(ledgerAhead.root, NATIONWIDE_CANDIDATE_INPUT_PATHS.sourceSnapshots);
    const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
    const prev = ledger[0];
    ledger.push({
      ...prev,
      snapshotId: `${prev.sourceId}-snapshot-next`,
      retrievedAt: "2040-01-02T01:00:00.000Z",
      previousSnapshotId: prev.snapshotId,
      diffSummary: {
        status: "NO_CHANGE",
        rawHashChanged: false,
        schemaHashChanged: false,
        requestHashChanged: false,
        sourceUpdatedAtChanged: false,
        rowDelta: 0,
        coverageDelta: 0,
      },
    });
    await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);

    const drifted = await assessCandidateSourceBinding({ repositoryRoot: ledgerAhead.root });
    assert.equal(drifted.ok, false);
    assert.equal(drifted.state, CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH);
    assert.match(drifted.reason, /candidate source (is not the active ledger head|snapshot set hash mismatch)/u);
    assert.deepEqual(drifted.stalePaths, [NATIONWIDE_CANDIDATE_INPUT_PATHS.sourceSnapshots]);

    await assert.rejects(
      readReleaseCandidateModeArgs({ repositoryRoot: ledgerAhead.root }),
      /RELEASE_CANDIDATE_SOURCE_BINDING/u,
    );
    await assert.rejects(
      readProductionPublishModeArgs({ repositoryRoot: ledgerAhead.root, candidateRunId: "12345", promotionRunId: "67890" }),
      /RELEASE_CANDIDATE_SOURCE_BINDING/u,
    );
  } finally {
    await rm(ledgerAhead.root, { recursive: true, force: true });
  }

  // 4. Tampering or corruption MUST NEVER be misclassified as AWAITING_CANDIDATE_REFRESH;
  //    both strict and --allow-awaiting-refresh must fail closed with MISMATCH.
  const corruptionCases = [
    ["tampered candidate-build-spec alongside rotated inventory", async (root) => {
      const invPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
      const inv = JSON.parse(await readFile(invPath, "utf8"));
      inv.sources[0].retrievedAt = "2040-01-02T00:00:00.000Z";
      await writeFile(invPath, `${JSON.stringify(inv, null, 2)}\n`);
      const specPath = path.join(root, RELEASE_CANDIDATE_PATHS.buildSpecPath);
      const spec = JSON.parse(await readFile(specPath, "utf8"));
      spec.sourceSnapshotSetHash = "0".repeat(64);
      await writeFile(specPath, `${JSON.stringify(spec, null, 2)}\n`);
    }],
    ["tampered release-request alongside rotated inventory", async (root) => {
      const invPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
      const inv = JSON.parse(await readFile(invPath, "utf8"));
      inv.sources[0].retrievedAt = "2040-01-02T00:00:00.000Z";
      await writeFile(invPath, `${JSON.stringify(inv, null, 2)}\n`);
      const reqPath = path.join(root, RELEASE_CANDIDATE_PATHS.releaseRequestPath);
      const req = JSON.parse(await readFile(reqPath, "utf8"));
      req.buildSpecSha256 = "f".repeat(64);
      await writeFile(reqPath, `${JSON.stringify(req, null, 2)}\n`);
    }],
    ["tampered production-datapack-scope", async (root) => {
      const scopePath = path.join(root, RELEASE_CANDIDATE_PATHS.productionScopePath);
      const scope = JSON.parse(await readFile(scopePath, "utf8"));
      scope.productionSourceSet.requiredSourceIds = [];
      await writeFile(scopePath, `${JSON.stringify(scope, null, 2)}\n`);
    }],
    ["tampered ownership ledger", async (root) => {
      const ledgerPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.ownershipLedger);
      const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
      ledger.provenance.inputs.fanIn.sha256 = "0".repeat(64);
      await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
    }],
    ["corrupted source-inventory missing required source", async (root) => {
      const invPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
      const inv = JSON.parse(await readFile(invPath, "utf8"));
      inv.sources[0].requiredForProductionPack = false;
      await writeFile(invPath, `${JSON.stringify(inv, null, 2)}\n`);
    }],
    ["corrupted source-snapshots with broken lineage", async (root) => {
      const ledgerPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.sourceSnapshots);
      const ledger = JSON.parse(await readFile(ledgerPath, "utf8"));
      ledger.push({ ...ledger[0], snapshotId: "orphan-head", previousSnapshotId: "does-not-exist" });
      await writeFile(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
    }],
    ["missing candidate input manifest", async (root) => {
      await rm(path.join(root, CANDIDATE_INPUT_MANIFEST_PATH));
      const invPath = path.join(root, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
      const inv = JSON.parse(await readFile(invPath, "utf8"));
      inv.sources[0].retrievedAt = "2040-01-02T00:00:00.000Z";
      await writeFile(invPath, `${JSON.stringify(inv, null, 2)}\n`);
    }],
  ];
  for (const [label, corrupt] of corruptionCases) {
    const repo = await boundCandidateRepository();
    try {
      await corrupt(repo.root);
      const assessment = await assessCandidateSourceBinding({ repositoryRoot: repo.root });
      assert.equal(assessment.ok, false, label);
      assert.equal(assessment.state, CANDIDATE_SOURCE_BINDING_STATES.MISMATCH, label);
      await assert.rejects(
        runPlanDatapackReleaseChain({ argv: ["check-source-binding", "--allow-awaiting-refresh"], repositoryRoot: repo.root }),
        /RELEASE_CANDIDATE_SOURCE_BINDING/u,
        label,
      );
    } finally {
      await rm(repo.root, { recursive: true, force: true });
    }
  }
});

test("candidate chain workflow step skips RC on awaiting-candidate-refresh but fails closed on source corruption", async () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const origin = await gitRepository();
  const clone = path.join(origin, "clone");
  try {
    const plannerFiles = await installReleaseChainPlannerModules(origin);
    await installCandidateBoundPaths(origin);
    const { filePaths } = await boundCandidateRepository({ root: origin });
    git(origin, "add", ...plannerFiles, ...CANDIDATE_BOUND_PATH_FILES, ...filePaths);
    git(origin, "commit", "-q", "-m", "bound candidate");
    const boundSha = git(origin, "rev-parse", "HEAD");

    // Source-only push rotating source-inventory.json ahead of candidate refresh -> awaiting-candidate-refresh skip.
    const inventoryPath = path.join(origin, NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
    const inventory = JSON.parse(await readFile(inventoryPath, "utf8"));
    inventory.sources[0].retrievedAt = "2040-01-02T00:00:00.000Z";
    await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`);
    git(origin, "add", NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
    git(origin, "commit", "-q", "-m", "source-only inventory refresh");
    const awaitingSha = git(origin, "rev-parse", "HEAD");

    git(path.dirname(clone), "clone", "-q", origin, clone);
    const runSupersede = async (sha, beforeSha) => {
      git(clone, "fetch", "-q", "--no-tags", "origin", "main");
      git(clone, "checkout", "-q", sha);
      const output = path.join(clone, `github-output-${Math.random()}`);
      await writeFile(output, "");
      const result = runStep(yml, "Skip a candidate superseded on main", {
        cwd: clone,
        env: { GITHUB_SHA: sha, BEFORE_SHA: beforeSha, GITHUB_OUTPUT: output },
      });
      return { ...result, output: await readFile(output, "utf8") };
    };

    const skipped = await runSupersede(awaitingSha, boundSha);
    assert.equal(skipped.status, 0, skipped.stderr);
    assert.equal(skipped.output, "current=false\n");
    assert.match(skipped.stdout, /후보 재생성\(Nationwide Candidate Refresh\) 대기 상태다/u);

    // Corrupted source push (breaking required source set) must FAIL CLOSED instead of silently skipping.
    inventory.sources[0].requiredForProductionPack = false;
    await writeFile(inventoryPath, `${JSON.stringify(inventory, null, 2)}\n`);
    git(origin, "add", NATIONWIDE_CANDIDATE_INPUT_PATHS.inventory);
    git(origin, "commit", "-q", "-m", "corrupted source inventory");
    const corruptedSha = git(origin, "rev-parse", "HEAD");

    const corrupted = await runSupersede(corruptedSha, awaitingSha);
    assert.notEqual(corrupted.status, 0);
    assert.equal(corrupted.output, "");
    assert.match(corrupted.stderr, /RELEASE_CANDIDATE_SOURCE_BINDING/u);
  } finally {
    await rm(origin, { recursive: true, force: true });
  }
});

test("candidate chain treats only git diff exit 1 as superseded and fails on any other git error (F1)", async () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const origin = await gitRepository();
  const clone = path.join(origin, "clone");
  try {
    await mkdir(path.join(origin, "tools/datapack/release"), { recursive: true });
    await installCandidateBoundPaths(origin);
    await writeFile(path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath), "{\"seq\":1}\n");
    await writeFile(path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath), "{}\n");
    git(origin, "add", RELEASE_CANDIDATE_PATHS.buildSpecPath, RELEASE_CANDIDATE_PATHS.releaseRequestPath, ...CANDIDATE_BOUND_PATH_FILES);
    git(origin, "commit", "-q", "-m", "candidate");
    const pushed = git(origin, "rev-parse", "HEAD");
    git(path.dirname(clone), "clone", "-q", origin, clone);
    const run = async (sha) => {
      const output = path.join(clone, `github-output-${Math.random()}`);
      await writeFile(output, "");
      const result = runStep(yml, "Skip a candidate superseded on main", { cwd: clone, env: { GITHUB_SHA: sha, GITHUB_OUTPUT: output } });
      return { ...result, output: await readFile(output, "utf8") };
    };
    const current = await run(pushed);
    assert.equal(current.status, 0, current.stderr);
    assert.equal(current.output, "current=true\n");
    await writeFile(path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath), "{\"seq\":2}\n");
    git(origin, "commit", "-q", "-am", "newer candidate");
    const superseded = await run(pushed);
    assert.equal(superseded.status, 0, superseded.stderr);
    assert.equal(superseded.output, "current=false\n");
    const broken = await run("0".repeat(40));
    assert.notEqual(broken.status, 0);
    assert.equal(broken.output, "");
    assert.match(broken.stderr, /candidate supersede check failed/u);
  } finally {
    await rm(origin, { recursive: true, force: true });
  }
});

test("candidate chain skips RC only for byte-identical candidate files and reruns when the bound payload changes with the same candidateId and approvalId", async () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const supersede = stepBody(yml, "Skip a candidate superseded on main");
  assert.match(supersede, /BEFORE_SHA:\s*\$\{\{\s*github\.event\.before\s*\}\}/u);
  const origin = await gitRepository();
  const clone = path.join(origin, "clone");
  try {
    await mkdir(path.join(origin, "tools/datapack/release"), { recursive: true });
    await installCandidateBoundPaths(origin);
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      JSON.stringify({ candidateId: "nationwide-candidate-20261109-seq181", productionScopeSha256: "old" }) + "\n",
    );
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      JSON.stringify({
        candidateId: "nationwide-candidate-20261109-seq181",
        approvalId: "release-request-nationwide-candidate-20261109-seq181",
        buildSpecSha256: "old",
      }) + "\n",
    );
    git(origin, "add", RELEASE_CANDIDATE_PATHS.buildSpecPath, RELEASE_CANDIDATE_PATHS.releaseRequestPath, ...CANDIDATE_BOUND_PATH_FILES);
    git(origin, "commit", "-q", "-m", "seq181 initial");
    const commit1 = git(origin, "rev-parse", "HEAD");

    // 951처럼 candidateId·approvalId는 seq181 그대로인데 fixture·ledger가 바뀌고 buildSpecSha256만 다시 묶인 push.
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      JSON.stringify({
        candidateId: "nationwide-candidate-20261109-seq181",
        productionScopeSha256: "rehashed",
        fixtureSha256: "changed-fixture",
        facilityEvidenceLedgerHash: "changed-ledger",
      }) + "\n",
    );
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      JSON.stringify({
        candidateId: "nationwide-candidate-20261109-seq181",
        approvalId: "release-request-nationwide-candidate-20261109-seq181",
        buildSpecSha256: "rehashed",
      }) + "\n",
    );
    git(origin, "commit", "-q", "-am", "seq181 rebind changed fixture and ledger");
    const commit2 = git(origin, "rev-parse", "HEAD");

    git(path.dirname(clone), "clone", "-q", origin, clone);
    const runWithBefore = async (sha, beforeSha) => {
      git(clone, "fetch", "-q", "--no-tags", "origin", "main");
      const output = path.join(clone, `github-output-${Math.random()}`);
      await writeFile(output, "");
      const env = beforeSha === undefined
        ? { GITHUB_SHA: sha, GITHUB_OUTPUT: output }
        : { GITHUB_SHA: sha, BEFORE_SHA: beforeSha, GITHUB_OUTPUT: output };
      const result = runStep(yml, "Skip a candidate superseded on main", { cwd: clone, env });
      return { ...result, output: await readFile(output, "utf8") };
    };

    const rebound = await runWithBefore(commit2, commit1);
    assert.equal(rebound.status, 0, rebound.stderr);
    assert.equal(rebound.output, "current=true\n");

    // 후보 결속 파일이 전혀 바뀌지 않은 push에서만 건너뛴다.
    await mkdir(path.join(origin, "apps/server/src"), { recursive: true });
    await writeFile(path.join(origin, "apps/server/src/index.ts"), "// unrelated\n");
    git(origin, "add", "apps/server/src/index.ts");
    git(origin, "commit", "-q", "-m", "unrelated push after candidate");
    const commit3 = git(origin, "rev-parse", "HEAD");
    const unchanged = await runWithBefore(commit3, commit2);
    assert.equal(unchanged.status, 0, unchanged.stderr);
    assert.equal(unchanged.output, "current=false\n");

    // 데이터-only push라도 결속 입력이 바뀌면 새 push의 실행이 RC를 다시 돌려야 한다.
    await writeFile(path.join(origin, "tools/datapack/release/source-snapshots.json"), "{}\n");
    git(origin, "add", "tools/datapack/release/source-snapshots.json");
    git(origin, "commit", "-q", "-m", "data-only bound input change");
    const commit3b = git(origin, "rev-parse", "HEAD");
    const dataOnly = await runWithBefore(commit3b, commit3);
    assert.equal(dataOnly.status, 0, dataOnly.stderr);
    assert.equal(dataOnly.output, "current=true\n");

    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      JSON.stringify({ candidateId: "nationwide-candidate-20261110-seq182", productionScopeSha256: "new" }) + "\n",
    );
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      JSON.stringify({
        candidateId: "nationwide-candidate-20261110-seq182",
        approvalId: "release-request-nationwide-candidate-20261110-seq182",
        buildSpecSha256: "new",
      }) + "\n",
    );
    git(origin, "commit", "-q", "-am", "seq182");
    const commit4 = git(origin, "rev-parse", "HEAD");

    const advanced = await runWithBefore(commit4, commit3b);
    assert.equal(advanced.status, 0, advanced.stderr);
    assert.equal(advanced.output, "current=true\n");

    const zeroBefore = await runWithBefore(commit4, "0".repeat(40));
    assert.equal(zeroBefore.status, 0, zeroBefore.stderr);
    assert.equal(zeroBefore.output, "current=true\n");
  } finally {
    await rm(origin, { recursive: true, force: true });
  }
});

test("candidate chain skips pre-monorepo gateRun on initial import only and fails closed on gateRun repository mismatch thereafter", async () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const origin = await gitRepository();
  const clone = path.join(origin, "clone");
  try {
    // Real pre-monorepo hub (0be30bb9d) had a legacy candidate-build-spec.json, but neither release-request.json nor this workflow.
    await mkdir(path.join(origin, "tools/datapack/release"), { recursive: true });
    await installCandidateBoundPaths(origin);
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      `${JSON.stringify({ candidateId: "capital-pilot-candidate-20260712" })}\n`,
    );
    git(origin, "add", RELEASE_CANDIDATE_PATHS.buildSpecPath);
    git(origin, "commit", "-q", "-m", "pre-monorepo hub with legacy candidate-build-spec");
    const preMonorepoSha = git(origin, "rev-parse", "HEAD");

    await mkdir(path.join(origin, ".github/workflows"), { recursive: true });
    await writeFile(path.join(origin, ".github/workflows/datapack-release-candidate-chain.yml"), yml);
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      `${JSON.stringify({ candidateId: "nationwide-candidate-20261202-seq195", releaseSequence: 195 })}\n`,
    );
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      `${JSON.stringify({
        candidateId: "nationwide-candidate-20261202-seq195",
        approvalId: "release-request-nationwide-candidate-20261202-seq195",
        gateRun: { repository: "AquilaXk/easysubway-data", runId: 46810647483 },
      })}\n`,
    );
    git(origin, "add", ".github/workflows/datapack-release-candidate-chain.yml", RELEASE_CANDIDATE_PATHS.buildSpecPath, RELEASE_CANDIDATE_PATHS.releaseRequestPath, ...CANDIDATE_BOUND_PATH_FILES);
    git(origin, "commit", "-q", "-m", "monorepo initial import");
    const importSha = git(origin, "rev-parse", "HEAD");

    git(path.dirname(clone), "clone", "-q", origin, clone);
    const runSupersede = async (sha, beforeSha, repo = "AquilaXk/easysubway") => {
      git(clone, "fetch", "-q", "--no-tags", "origin", "main");
      const output = path.join(clone, `github-output-${Math.random()}`);
      await writeFile(output, "");
      const result = runStep(yml, "Skip a candidate superseded on main", {
        cwd: clone,
        env: { GITHUB_SHA: sha, BEFORE_SHA: beforeSha, GITHUB_REPOSITORY: repo, GITHUB_OUTPUT: output },
      });
      return { ...result, output: await readFile(output, "utf8") };
    };

    // 1. Initial monorepo import from pre-monorepo commit (even when legacy candidate-build-spec.json existed) skips cleanly.
    const initialImport = await runSupersede(importSha, preMonorepoSha, "AquilaXk/easysubway");
    assert.equal(initialImport.status, 0, initialImport.stderr);
    assert.equal(initialImport.output, "current=false\n");
    assert.match(initialImport.stdout, /초기 모노레포 이관 push/u);

    // 2. If repository already matches gateRun.repository on initial import, it does NOT skip.
    const sameRepoImport = await runSupersede(importSha, preMonorepoSha, "AquilaXk/easysubway-data");
    assert.equal(sameRepoImport.status, 0, sameRepoImport.stderr);
    assert.equal(sameRepoImport.output, "current=true\n");

    // 3. Subsequent push after workflow & release-request exist on main must NOT skip even if gateRun points to old repo.
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.buildSpecPath),
      `${JSON.stringify({ candidateId: "nationwide-candidate-20261203-seq196", releaseSequence: 196 })}\n`,
    );
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      `${JSON.stringify({
        candidateId: "nationwide-candidate-20261203-seq196",
        approvalId: "release-request-nationwide-candidate-20261203-seq196",
        gateRun: { repository: "AquilaXk/easysubway-data", runId: 46810647483 },
      })}\n`,
    );
    git(origin, "commit", "-q", "-am", "seq196 with stale gateRun repo");
    const followupSha = git(origin, "rev-parse", "HEAD");
    const followup = await runSupersede(followupSha, importSha, "AquilaXk/easysubway");
    assert.equal(followup.status, 0, followup.stderr);
    assert.equal(followup.output, "current=true\n");

    // 4. Even if release-request.json was removed and re-added after workflow already existed on main, it must NOT skip.
    await rm(path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath));
    git(origin, "commit", "-q", "-am", "remove release request");
    const removedReqSha = git(origin, "rev-parse", "HEAD");
    await writeFile(
      path.join(origin, RELEASE_CANDIDATE_PATHS.releaseRequestPath),
      `${JSON.stringify({
        candidateId: "nationwide-candidate-20261203-seq196",
        approvalId: "release-request-nationwide-candidate-20261203-seq196",
        gateRun: { repository: "AquilaXk/easysubway-data", runId: 46810647483 },
      })}\n`,
    );
    git(origin, "add", RELEASE_CANDIDATE_PATHS.releaseRequestPath);
    git(origin, "commit", "-q", "-m", "re-add stale release request");
    const readdedSha = git(origin, "rev-parse", "HEAD");
    const readded = await runSupersede(readdedSha, removedReqSha, "AquilaXk/easysubway");
    assert.equal(readded.status, 0, readded.stderr);
    assert.equal(readded.output, "current=true\n");

    // 5. Fetch step fails closed before calling gh api when gateRun.repository != GITHUB_REPOSITORY.
    const fetchOutput = path.join(clone, "fetch-output");
    await writeFile(fetchOutput, "");
    const fetchMismatch = runStep(yml, "Fetch the candidate gate run record", {
      cwd: clone,
      env: { GITHUB_REPOSITORY: "AquilaXk/easysubway", GITHUB_OUTPUT: fetchOutput, RUNNER_TEMP: clone, GH_TOKEN: "test" },
    });
    assert.notEqual(fetchMismatch.status, 0);
    assert.match(fetchMismatch.stderr, /does not match current repository/u);
    assert.equal(await readFile(fetchOutput, "utf8"), "");
  } finally {
    await rm(origin, { recursive: true, force: true });
  }
});

test("candidate direct push aborts cleanly with pushed=false when bound paths moved on origin/main, and rebases on disjoint moves (F2)", async () => {
  const yml = workflowText("nationwide-candidate-refresh.yml");
  const report = stepBody(yml, "Report refresh failure summary");
  assert.equal(yml.trimEnd().endsWith(report.trimEnd()), true, "the failure report is the last step");

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "candidate-direct-push-"));
  const remote = path.join(tempRoot, "remote.git");
  const seed = path.join(tempRoot, "seed");
  const peer = path.join(tempRoot, "peer");
  const binDir = path.join(tempRoot, "bin");
  try {
    await mkdir(remote, { recursive: true });
    await mkdir(binDir, { recursive: true });
    git(remote, "init", "--bare", "-q", "-b", "main");
    git(tempRoot, "clone", "-q", remote, seed);
    git(seed, "config", "user.name", "test");
    git(seed, "config", "user.email", "test@example.invalid");

    const repoRoot = path.resolve(import.meta.dirname, "../..");
    // Install safe-bot-push and minimal repo files needed by the workflow push step
    for (const rel of [
      "tools/ci/safe-bot-push.mjs",
      "tools/lib/cli-args.mjs",
      "tools/lib/codepoint-compare.mjs",
      "tools/lib/is-main-module.mjs",
    ]) {
      await mkdir(path.dirname(path.join(seed, rel)), { recursive: true });
      await writeFile(path.join(seed, rel), await readFile(path.join(repoRoot, rel)));
    }
    await mkdir(path.join(seed, "tools/datapack/release"), { recursive: true });
    await mkdir(path.join(seed, "infra/gitops/base"), { recursive: true });
    await writeFile(
      path.join(seed, "tools/datapack/refresh-nationwide-candidate.mjs"),
      'export const NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS = Object.freeze(["tools/datapack/release/candidate-build-spec.json"]);\n',
    );
    await writeFile(
      path.join(seed, "tools/ci/automation-pr-evidence.mjs"),
      'process.stdout.write("<!-- evidence -->\\n");\n',
    );
    await writeFile(path.join(seed, "tools/datapack/release/candidate-build-spec.json"), '{"releaseSequence":126}\n');
    await writeFile(path.join(seed, "tools/datapack/release/source-snapshots.json"), "[]\n");
    await writeFile(path.join(seed, "infra/gitops/base/deployment.yaml"), "image: v1\n");
    git(seed, "add", ".");
    git(seed, "commit", "-q", "-m", "base");
    git(seed, "push", "-q", "origin", "HEAD:main");
    const baseSha = git(seed, "rev-parse", "HEAD");

    const ghStub = path.join(binDir, "gh");
    await writeFile(ghStub, "#!/bin/bash\nexit 0\n");
    await chmod(ghStub, 0o755);

    git(tempRoot, "clone", "-q", remote, peer);
    git(peer, "config", "user.name", "peer");
    git(peer, "config", "user.email", "peer@example.invalid");

    const runPushStep = async (cloneDir) => {
      const githubOutput = path.join(cloneDir, ".github-output.txt");
      const githubEnv = path.join(cloneDir, ".github-env.txt");
      const stepSummary = path.join(cloneDir, ".github-summary.md");
      const runnerTemp = path.join(cloneDir, ".runner-temp");
      await mkdir(runnerTemp, { recursive: true });
      await writeFile(githubOutput, "");
      await writeFile(githubEnv, "");
      await writeFile(stepSummary, "");
      const result = spawnSync("/bin/bash", ["-e", "-c", stepScript(yml, "Commit and push nationwide candidate directly to main")], {
        cwd: cloneDir,
        encoding: "utf8",
        env: {
          PATH: `${binDir}:${process.env.PATH}`,
          HOME: process.env.HOME,
          RUNNER_TEMP: runnerTemp,
          GITHUB_ENV: githubEnv,
          GITHUB_STEP_SUMMARY: stepSummary,
          GITHUB_SERVER_URL: "https://github.com",
          GITHUB_REPOSITORY: "AquilaXk/easysubway",
          GITHUB_RUN_ID: "42",
          CANDIDATE_BASE_SHA: baseSha,
          STALE_PATHS: "",
          DECISION_STATE: "FORCED",
          PRODUCTION_EXPIRES_AT: "",
          BUNDLED_EXPIRES_AT: "",
          EVALUATED_AT: "2026-10-04T04:31:38.280Z",
          RELEASE_SEQUENCE: "127",
          REQUESTED_BY: "datapack-scheduled-refresh",
          APPROVED_BY: "datapack-release-gates",
          GH_TOKEN: "test",
          GITHUB_OUTPUT: githubOutput,
        },
      });
      return { ...result, output: await readFile(githubOutput, "utf8") };
    };

    // 1. Disjoint move on origin/main (infra/gitops/base/deployment.yaml) -> rebases and pushes cleanly
    const cloneDisjoint = path.join(tempRoot, "clone-disjoint");
    git(tempRoot, "clone", "-q", remote, cloneDisjoint);
    await writeFile(path.join(cloneDisjoint, "tools/datapack/release/candidate-build-spec.json"), '{"releaseSequence":127}\n');
    git(cloneDisjoint, "add", "tools/datapack/release/candidate-build-spec.json");

    await writeFile(path.join(peer, "infra/gitops/base/deployment.yaml"), "image: v2\n");
    git(peer, "add", "infra/gitops/base/deployment.yaml");
    git(peer, "commit", "-q", "-m", "disjoint gitops move");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const disjointMainSha = git(peer, "rev-parse", "HEAD");

    const disjointResult = await runPushStep(cloneDisjoint);
    assert.equal(disjointResult.status, 0, disjointResult.stderr);
    assert.equal(disjointResult.output, "pushed=true\n");
    const pushedHead = git(remote, "rev-parse", "refs/heads/main");
    assert.notEqual(pushedHead, disjointMainSha);

    // 2. Bound-path move on origin/main (tools/datapack/release/source-snapshots.json) -> aborts cleanly with pushed=false
    const cloneBound = path.join(tempRoot, "clone-bound");
    git(tempRoot, "clone", "-q", remote, cloneBound);
    git(cloneBound, "checkout", "-q", baseSha);
    await writeFile(path.join(cloneBound, "tools/datapack/release/candidate-build-spec.json"), '{"releaseSequence":128}\n');
    git(cloneBound, "add", "tools/datapack/release/candidate-build-spec.json");

    git(peer, "pull", "-q", "--rebase", "origin", "main");
    await writeFile(path.join(peer, "tools/datapack/release/source-snapshots.json"), '[{"id":"newer"}]\n');
    git(peer, "add", "tools/datapack/release/source-snapshots.json");
    git(peer, "commit", "-q", "-m", "bound ledger move");
    git(peer, "push", "-q", "origin", "HEAD:main");
    const boundAdvancedSha = git(peer, "rev-parse", "HEAD");

    const boundResult = await runPushStep(cloneBound);
    assert.equal(boundResult.status, 0, boundResult.stderr);
    assert.equal(boundResult.output, "pushed=false\n");
    assert.equal(git(remote, "rev-parse", "refs/heads/main"), boundAdvancedSha);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("candidate output scope guard runs for real: only declared outputs, something changed, git errors fail (F4)", async () => {
  const yml = workflowText("nationwide-candidate-refresh.yml");
  const scenario = async (mutate) => {
    const root = await gitRepository();
    try {
      await mkdir(path.join(root, "tools/datapack"), { recursive: true });
      await mkdir(path.join(root, "out"));
      await writeFile(path.join(root, "tools/datapack/refresh-nationwide-candidate.mjs"),
        'export const NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS = Object.freeze(["out/a.json", "out/b.json"]);\n');
      for (const name of ["out/a.json", "out/b.json", "other.json"]) await writeFile(path.join(root, name), "{}\n");
      git(root, "add", ".");
      git(root, "commit", "-q", "-m", "base");
      await mutate(root);
      const result = runStep(yml, "Verify candidate refresh output scope", { cwd: root });
      return { ...result, staged: git(root, "diff", "--cached", "--name-only") };
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const ok = await scenario((root) => writeFile(path.join(root, "out/a.json"), "{\"changed\":true}\n"));
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.staged, "out/a.json");
  const extraTracked = await scenario(async (root) => {
    await writeFile(path.join(root, "out/a.json"), "{\"changed\":true}\n");
    await writeFile(path.join(root, "other.json"), "{\"changed\":true}\n");
  });
  assert.notEqual(extraTracked.status, 0);
  assert.match(extraTracked.stderr, /candidate refresh changed a path outside its outputs/u);
  const untracked = await scenario(async (root) => {
    await writeFile(path.join(root, "out/a.json"), "{\"changed\":true}\n");
    await writeFile(path.join(root, "stray.json"), "{}\n");
  });
  assert.notEqual(untracked.status, 0);
  assert.match(untracked.stderr, /candidate refresh changed a path outside its outputs/u);
  const unchanged = await scenario(async () => {});
  assert.notEqual(unchanged.status, 0);
  assert.match(unchanged.stderr, /candidate refresh produced no change/u);
  const missingModule = await scenario((root) => rm(path.join(root, "tools/datapack/refresh-nationwide-candidate.mjs")));
  assert.notEqual(missingModule.status, 0);
});

const GATE_RUN = Object.freeze({
  repository: "AquilaXk/easysubway", workflowPath: ".github/workflows/nationwide-candidate-refresh.yml",
  runId: 37200000001, runAttempt: 1, event: "schedule", headSha: "a".repeat(40),
});

// GitHub run 기록(GET /repos/{repo}/actions/runs/{id})을 gateRun에서 만든다. dispatch run은 처음 시작한 행위자와 지금 실행한 행위자를 모두 gateRun의 actor로 담는다.
function gateRunRecordFor(gateRun, { startedAt = "2026-10-04T22:23:10Z", updatedAt = "2026-10-04T22:41:02Z" } = {}) {
  return {
    id: gateRun.runId, run_attempt: gateRun.runAttempt ?? 1, event: gateRun.event, head_sha: gateRun.headSha, head_branch: "main",
    path: `${gateRun.workflowPath}@refs/heads/main`, conclusion: "success", repository: { full_name: gateRun.repository },
    head_repository: { full_name: gateRun.repository }, run_started_at: startedAt, updated_at: updatedAt,
    ...(gateRun.actor === undefined ? {} : { actor: { login: gateRun.actor }, triggering_actor: { login: gateRun.actor } }),
  };
}

// 유효한 기록에서 필드 하나만 어긋나게 한 기록은 모두 거부돼야 한다. 기대값이 gateRun에서 유도한 기록과 같은 근거에서 나오지 않도록, 어긋남은 독립적으로 만든다
// (다른 head_sha, 다른 run id, 후보 시계를 덮지 않는 run 창, dispatch run이면 다른 행위자).
async function assertShiftedGateRunRecordsRejected({ repositoryRoot, gateRun, valid, verifySourceBinding }) {
  const minute = 60_000;
  const shift = (iso, milliseconds) => new Date(Date.parse(iso) + milliseconds).toISOString();
  const cases = [
    ["head_sha", { head_sha: gateRun.headSha.replace(/^./u, (first) => (first === "f" ? "e" : "f")) }, /head_sha/u],
    ["id", { id: valid.id + 1 }, /gate run id mismatch/u],
    ["후보 시계 뒤에 시작한 run 창", { run_started_at: shift(valid.updated_at, minute), updated_at: shift(valid.updated_at, 2 * minute) }, /candidate clock/u],
    ["후보 시계 전에 끝난 run 창", { run_started_at: shift(valid.run_started_at, -120 * minute), updated_at: shift(valid.run_started_at, -60 * minute) }, /candidate clock/u],
    ...(gateRun.event === "workflow_dispatch" ? [
      ["actor", { actor: { login: "someone-else" } }, /actor/u],
      ["triggering_actor", { triggering_actor: { login: "someone-else" } }, /actor/u],
    ] : []),
  ];
  for (const [label, override, expected] of cases) {
    await assert.rejects(
      readReleaseCandidateModeArgs({
        repositoryRoot,
        gateRunRecord: { ...valid, ...override },
        ...(verifySourceBinding === undefined ? {} : { verifySourceBinding }),
      }),
      new RegExp(`RELEASE_CANDIDATE_GATE_RUN[\\s\\S]*${expected.source}`, "u"),
      label,
    );
  }
}

test("#929 D3 a scheduled run derives the fixed roles and the next sequence and takes no person input", () => {
  assert.throws(() => planNationwideCandidateRefresh({
    releaseSequence: "", requestedBy: "", approvedBy: "", committedBuildSpec: committedSpec, now, event: "workflow_run",
  }), /CANDIDATE_REFRESH_EVENT/u);
  for (const event of ["schedule"]) {
    assert.deepEqual(planNationwideCandidateRefresh({
      releaseSequence: "", requestedBy: "", approvedBy: "", committedBuildSpec: committedSpec, now, event,
    }), {
      evaluatedAt: "2026-10-04T04:31:38.280Z", releaseSequence: 127,
      requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates",
    });
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "127", requestedBy: "", approvedBy: "", committedBuildSpec: committedSpec, now, event,
    }), /CANDIDATE_REFRESH_SCHEDULED_INPUT/u);
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "", requestedBy: "data-operator-lead", approvedBy: "data-release-authority", committedBuildSpec: committedSpec, now, event,
    }), /CANDIDATE_REFRESH_SCHEDULED_INPUT/u);
  }
});

test("#1032 a dispatch started by the scheduler App derives the scheduled roles and takes no person input", () => {
  const app = { committedBuildSpec: committedSpec, now, event: "workflow_dispatch", actor: "easysubway-release-chain[bot]", triggeringActor: "easysubway-release-chain[bot]" };
  assert.deepEqual(planNationwideCandidateRefresh({ releaseSequence: "", requestedBy: "", approvedBy: "", ...app }), {
    evaluatedAt: "2026-10-04T04:31:38.280Z", releaseSequence: 127,
    requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates",
  });
  // 입력이 비어 있는 dispatch(GitHub는 선택 입력을 빈 문자열로 넘긴다)와 입력을 아예 주지 않은 경우가 같다.
  assert.equal(planNationwideCandidateRefresh({ ...app }).releaseSequence, 127);
  // App은 사람 승인을 입력으로 가져올 수 없다. 사람 역할도 정기 역할도 입력이 섞이면 실패한다.
  for (const input of [{ releaseSequence: "128" }, { requestedBy: "data-operator-lead", approvedBy: "data-release-authority" }, { requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates" }]) {
    assert.throws(() => planNationwideCandidateRefresh({ ...app, ...input }), /CANDIDATE_REFRESH_SCHEDULED_INPUT/u, JSON.stringify(input));
  }
  // #1040: App이 시작한 run을 사람이 재실행(triggering_actor != actor)하면 정기 경로로도 사람 경로로도 받지 않는다.
  for (const pair of [
    { actor: "easysubway-release-chain[bot]", triggeringActor: "AquilaXk" },
    { actor: "AquilaXk", triggeringActor: "easysubway-release-chain[bot]" },
  ]) {
    assert.throws(() => planNationwideCandidateRefresh({ ...app, ...pair }), /CANDIDATE_REFRESH_ROLE_EVENT[\s\S]*actor and triggering_actor mismatch/u, JSON.stringify(pair));
  }
});

test("#1032 a person dispatch (any other actor) keeps the explicit two-person roles and cannot use the scheduled roles", () => {
  for (const actor of ["AquilaXk", "github-actions[bot]", undefined]) {
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "127", requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates",
      committedBuildSpec: committedSpec, now, event: "workflow_dispatch", actor,
    }), /CANDIDATE_REFRESH_ROLE_EVENT[\s\S]*scheduler App/u, String(actor));
    // 입력을 비운 사람 dispatch는 정기 경로로 바뀌지 않고 명시 입력 부족으로 실패한다.
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "", requestedBy: "", approvedBy: "", committedBuildSpec: committedSpec, now, event: "workflow_dispatch", actor,
    }), /CANDIDATE_REFRESH_RELEASE_SEQUENCE/u, String(actor));
  }
  assert.equal(planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "data-operator-lead", approvedBy: "data-release-authority",
    committedBuildSpec: committedSpec, now, event: "workflow_dispatch", actor: "AquilaXk",
  }).releaseSequence, 127);
});

test("#929 D3 a person dispatch cannot use the scheduled roles, and other events are refused", () => {
  assert.throws(() => planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates",
    committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
  }), /CANDIDATE_REFRESH_ROLE_EVENT[\s\S]*scheduler App/u);
  assert.throws(() => planNationwideCandidateRefresh({
    releaseSequence: "127", requestedBy: "data-operator-lead", approvedBy: "datapack-release-gates",
    committedBuildSpec: committedSpec, now, event: "workflow_dispatch",
  }), /CANDIDATE_REFRESH_ROLE_EVENT[\s\S]*exact pair/u);
  for (const event of ["push", "pull_request", "", undefined]) {
    assert.throws(() => planNationwideCandidateRefresh({
      releaseSequence: "127", requestedBy: "a", approvedBy: "b", committedBuildSpec: committedSpec, now, event,
    }), /CANDIDATE_REFRESH_EVENT/u, String(event));
  }
});

test("#929 D3 the gate-run subcommand records only the refresh workflow run on main from the Actions environment", async () => {
  const { root } = await releaseRepository();
  try {
    const output = path.join(root, "gate-run.json");
    const env = {
      GITHUB_REPOSITORY: GATE_RUN.repository,
      GITHUB_WORKFLOW_REF: `${GATE_RUN.repository}/${GATE_RUN.workflowPath}@refs/heads/main`,
      GITHUB_RUN_ID: String(GATE_RUN.runId), GITHUB_RUN_ATTEMPT: "1", GITHUB_EVENT_NAME: "schedule", GITHUB_SHA: GATE_RUN.headSha,
    };
    await runPlanDatapackReleaseChain({ argv: ["gate-run", "--output", output], repositoryRoot: root, env });
    assert.deepEqual(JSON.parse(await readFile(output, "utf8")), GATE_RUN);
    // #1032: 스케줄러 App의 dispatch run은 시작한 행위자를 함께 기록한다.
    const dispatched = path.join(root, "gate-run-dispatch.json");
    await runPlanDatapackReleaseChain({
      argv: ["gate-run", "--output", dispatched], repositoryRoot: root,
      env: { ...env, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_TRIGGERING_ACTOR: "easysubway-release-chain[bot]" },
    });
    assert.deepEqual(JSON.parse(await readFile(dispatched, "utf8")), { ...GATE_RUN, event: "workflow_dispatch", actor: "easysubway-release-chain[bot]" });
    await assert.rejects(runPlanDatapackReleaseChain({
      argv: ["gate-run", "--output", path.join(root, "other.json")], repositoryRoot: root,
      env: { ...env, GITHUB_WORKFLOW_REF: `${GATE_RUN.repository}/${GATE_RUN.workflowPath}@refs/heads/feature` },
    }), /SCHEDULED_AUTHORITY_GATE_RUN/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("#929 D3 a scheduled-role candidate is dispatched to RC only after its gate run record matches", async () => {
  const scheduled = (files) => {
    const request = JSON.parse(files[RELEASE_CANDIDATE_PATHS.releaseRequestPath]);
    Object.assign(request, { requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates", gateRun: GATE_RUN });
    return { ...files, [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(JSON.stringify(request)) };
  };
  const { root } = await releaseRepository(scheduled);
  try {
    const record = gateRunRecordFor(GATE_RUN);
    await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root, gateRunRecord: { ...record, updated_at: "2026-10-04T22:23:20Z" } }),
      /RELEASE_CANDIDATE_GATE_RUN[\s\S]*candidate clock/u);
    await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root }), /RELEASE_CANDIDATE_GATE_RUN[\s\S]*record is required/u);
    await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root, gateRunRecord: { ...record, conclusion: "failure" } }),
      /RELEASE_CANDIDATE_GATE_RUN[\s\S]*conclusion/u);
    assert.equal((await readReleaseCandidateModeArgs({ repositoryRoot: root, gateRunRecord: record })).allowGaps, "false");
    await assertShiftedGateRunRecordsRejected({ repositoryRoot: root, gateRun: GATE_RUN, valid: record });
    const recordPath = path.join(root, "record.json");
    await writeFile(recordPath, JSON.stringify(record));
    const output = path.join(root, "mode-args.json");
    await runPlanDatapackReleaseChain({ argv: ["release-candidate-mode-args", "--output", output, "--gate-run-record", recordPath], repositoryRoot: root });
    assert.equal(JSON.parse(await readFile(output, "utf8")).buildSpecPath, RELEASE_CANDIDATE_PATHS.buildSpecPath);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  const person = await releaseRepository();
  try {
    await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: person.root, gateRunRecord: {} }),
      /RELEASE_CANDIDATE_GATE_RUN[\s\S]*no gateRun/u);
  } finally {
    await rm(person.root, { recursive: true, force: true });
  }
});

test("#1032 a candidate made by a scheduler App dispatch is sent to RC only when the run record shows the App as actor", async () => {
  const dispatchedRun = { ...GATE_RUN, event: "workflow_dispatch", actor: "easysubway-release-chain[bot]" };
  const scheduled = (files) => {
    const request = JSON.parse(files[RELEASE_CANDIDATE_PATHS.releaseRequestPath]);
    Object.assign(request, { requestedBy: "datapack-scheduled-refresh", approvedBy: "datapack-release-gates", gateRun: dispatchedRun });
    return { ...files, [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(JSON.stringify(request)) };
  };
  const { root } = await releaseRepository(scheduled);
  try {
    const record = gateRunRecordFor(dispatchedRun);
    assert.equal((await readReleaseCandidateModeArgs({ repositoryRoot: root, gateRunRecord: record })).allowGaps, "false");
    await assertShiftedGateRunRecordsRejected({ repositoryRoot: root, gateRun: dispatchedRun, valid: record });
    for (const override of [{ triggering_actor: { login: "AquilaXk" } }, { actor: { login: "AquilaXk" } }]) {
      await assert.rejects(readReleaseCandidateModeArgs({ repositoryRoot: root, gateRunRecord: { ...record, ...override } }), /RELEASE_CANDIDATE_GATE_RUN[\s\S]*actor/u, JSON.stringify(override));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("#929 D3 the RC chain fetches the gate run record only for a bound request and passes it to the planner", () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const fetch = stepBody(yml, "Fetch the candidate gate run record");
  assert.match(fetch, /steps\.supersede\.outputs\.current == 'true'/u);
  assert.match(fetch, /\[\[ "\$\{run_id\}" =~ \^\[1-9\]\[0-9\]\*\$ \]\]/u);
  assert.match(fetch, /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/actions\/runs\/\$\{run_id\}" > "\$\{RUNNER_TEMP\}\/candidate-gate-run-record\.json"/u);
  const plan = stepBody(yml, "Build release-candidate modeArgs from repository files");
  assert.match(plan, /--gate-run-record "\$\{GATE_RUN_RECORD\}"/u);
  assert.ok(yml.indexOf("Fetch the candidate gate run record") < yml.indexOf("Build release-candidate modeArgs from repository files"));
});

test("#931 F1 the chain dispatches RC only for the verified commit and fails when the dispatched run built another commit", async () => {
  const yml = workflowText("datapack-release-candidate-chain.yml");
  const verified = "a".repeat(40);
  const otherSha = "c".repeat(40);
  const run = async ({ mainSha, beforeRuns = [], afterRuns = [] }) => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "rc-dispatch-"));
    try {
      const log = path.join(directory, "gh.log");
      const output = path.join(directory, "github-output");
      await writeFile(log, "");
      await writeFile(output, "");
      await writeFile(path.join(directory, "release-candidate-mode-args.json"), "{}\n");
      await writeFile(path.join(directory, "before-runs.json"), JSON.stringify({ workflow_runs: beforeRuns }));
      await writeFile(path.join(directory, "after-runs.json"), JSON.stringify({ workflow_runs: afterRuns }));
      await writeFile(path.join(directory, "sleep"), "#!/bin/sh\nexit 0\n");
      await writeFile(path.join(directory, "gh"), [
        "#!/bin/sh",
        'case "$*" in',
        '  *"git/ref/heads/main"*) echo "$MAIN_SHA" ;;',
        '  "workflow run "*) echo "dispatch $*" >> "$LOG" ;;',
        '  *"actions/workflows/datapack-release.yml/runs"*"created="*) cat "$AFTER_RUNS_FILE" ;;',
        '  *"actions/workflows/datapack-release.yml/runs"*) cat "$BEFORE_RUNS_FILE" ;;',
        '  "run cancel "*) echo "cancel $3" >> "$LOG" ;;',
        '  *) echo "unexpected gh $*" >&2; exit 9 ;;',
        "esac",
        "",
      ].join("\n"));
      spawnSync("/bin/chmod", ["755", path.join(directory, "gh"), path.join(directory, "sleep")]);
      const result = runStep(yml, "Dispatch release candidate", { cwd: directory, env: {
        PATH: `${directory}:${process.env.PATH}`, GITHUB_SHA: verified, GITHUB_REPOSITORY: "AquilaXk/easysubway",
        GH_TOKEN: "test", RUNNER_TEMP: directory, GITHUB_OUTPUT: output, MAIN_SHA: mainSha,
        BEFORE_RUNS_FILE: path.join(directory, "before-runs.json"),
        AFTER_RUNS_FILE: path.join(directory, "after-runs.json"),
        LOG: log,
      } });
      return { ...result, log: await readFile(log, "utf8"), output: await readFile(output, "utf8") };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
  const rcRun = (id, sha, title = "Data Pack Release (release-candidate)") => ({
    id, head_sha: sha, display_title: title, triggering_actor: { login: "github-actions[bot]" },
  });

  // Ignores pre-existing RC runs (id <= before_max_id) and concurrent production-publish runs (different display_title).
  const matched = await run({
    mainSha: verified,
    beforeRuns: [rcRun(100, otherSha)],
    afterRuns: [
      rcRun(100, otherSha),
      rcRun(110, otherSha, "Data Pack Release (production-publish)"),
      rcRun(111, verified),
    ],
  });
  assert.equal(matched.status, 0, matched.stderr);
  assert.match(matched.log, /^dispatch workflow run datapack-release\.yml/mu);
  assert.doesNotMatch(matched.log, /cancel/u);
  assert.equal(matched.output, "rc_run_id=111\n");

  // Concurrent production-publish alone must NEVER be misidentified or cancelled as an RC run.
  const publishOnly = await run({
    mainSha: verified,
    beforeRuns: [rcRun(100, verified)],
    afterRuns: [
      rcRun(100, verified),
      rcRun(115, otherSha, "Data Pack Release (production-publish)"),
    ],
  });
  assert.notEqual(publishOnly.status, 0);
  assert.match(publishOnly.stderr, /dispatched RC run was not found/u);
  assert.doesNotMatch(publishOnly.log, /cancel/u);

  const moved = await run({ mainSha: "b".repeat(40), afterRuns: [rcRun(111, verified)] });
  assert.notEqual(moved.status, 0);
  assert.match(moved.stderr, /main moved/u);
  assert.equal(moved.log, "");

  const otherCommit = await run({ mainSha: verified, beforeRuns: [rcRun(100, verified)], afterRuns: [rcRun(222, otherSha)] });
  assert.notEqual(otherCommit.status, 0);
  assert.match(otherCommit.stderr, /not the verified/u);
  assert.match(otherCommit.log, /^cancel 222$/mu);
  assert.doesNotMatch(stepBody(yml, "Dispatch release candidate"), /\|\| true/u);
});

// ---------- data#1084: production-publish modeArgs ----------

test("production-publish modeArgs are the bound release-candidate modeArgs plus the exact candidate and promotion run ids", async () => {
  const { root, spec } = await releaseRepository();
  try {
    assert.deepEqual(await readProductionPublishModeArgs({ repositoryRoot: root, candidateRunId: "7001", promotionRunId: "8002" }), {
      buildSpecPath: "tools/datapack/release/candidate-build-spec.json",
      releaseRequestId: `release-request-${spec.candidateId}`,
      releaseRequestPath: "tools/datapack/release/release-request.json",
      androidEvidencePath: "tools/datapack/release/android-evidence-summary.json",
      strictRouteRegressionPath: "tools/datapack/release/strict-route-regression-report.json",
      allowGaps: "false",
      sourceGovernanceEvaluationAt: "",
      candidateRunId: "7001",
      promotionRunId: "8002",
    });
    for (const [candidateRunId, promotionRunId] of [["0", "1"], ["1", "0"], ["01", "2"], ["1", "-2"], ["1", "2;rm"], [undefined, "2"], ["1", 2], ["", "2"]]) {
      await assert.rejects(readProductionPublishModeArgs({ repositoryRoot: root, candidateRunId, promotionRunId }),
        /PRODUCTION_PUBLISH_RUN_ID/u, JSON.stringify([candidateRunId, promotionRunId]));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("production-publish modeArgs are refused when the release request is not bound to the committed spec (same gate as the RC)", async () => {
  const { root } = await releaseRepository((files) => {
    const request = JSON.parse(files[RELEASE_CANDIDATE_PATHS.releaseRequestPath]);
    request.buildSpecSha256 = "0".repeat(64);
    return { ...files, [RELEASE_CANDIDATE_PATHS.releaseRequestPath]: Buffer.from(`${JSON.stringify(request)}\n`) };
  });
  try {
    await assert.rejects(readProductionPublishModeArgs({ repositoryRoot: root, candidateRunId: "7001", promotionRunId: "8002" }),
      /RELEASE_CANDIDATE_BINDING[\s\S]*buildSpecSha256/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("CLI writes the production-publish modeArgs to an absolute file and rejects relative output or missing ids", async () => {
  const { root, spec } = await releaseRepository();
  try {
    const output = path.join(root, "publish-mode-args.json");
    await runPlanDatapackReleaseChain({
      argv: ["production-publish-mode-args", "--output", output, "--candidate-run-id", "7001", "--promotion-run-id", "8002"],
      repositoryRoot: root,
    });
    const written = JSON.parse(await readFile(output, "utf8"));
    assert.equal(written.releaseRequestId, `release-request-${spec.candidateId}`);
    assert.equal(written.candidateRunId, "7001");
    assert.equal(written.promotionRunId, "8002");
    await assert.rejects(runPlanDatapackReleaseChain({
      argv: ["production-publish-mode-args", "--output", "relative.json", "--candidate-run-id", "1", "--promotion-run-id", "2"], repositoryRoot: root,
    }), /PLAN_RELEASE_CHAIN_ARGUMENTS/u);
    await assert.rejects(runPlanDatapackReleaseChain({
      argv: ["production-publish-mode-args", "--output", path.join(root, "other.json"), "--candidate-run-id", "1"], repositoryRoot: root,
    }), /PLAN_RELEASE_CHAIN_ARGUMENTS/u);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
