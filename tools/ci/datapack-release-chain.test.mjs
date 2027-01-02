import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  CHAIN_DISPATCH_ACTOR,
  ChainError,
  DEFAULT_PROMOTION_ISSUE_REF,
  PROMOTION_ISSUE_REF,
  CANDIDATE_BOUND_PATHS,
  CANDIDATE_BOUND_PATHSPECS,
  CANDIDATE_BOUND_PREFIXES,
  buildContext,
  deployStage,
  gitopsRefreshStage,
  isCandidateBoundPath,
  hubGatesStage,
  parseChainCliArgs,
  publishStage,
  requireReleaseArtifact,
  resolveBackendImage,
  resolvePromotionIssueRef,
  runChainStage,
  verifyStage,
} from "./datapack-release-chain.mjs";

const HUB = "AquilaXk/easysubway";
const DATA = "AquilaXk/easysubway";
const RC_SHA = "a".repeat(40);
const digest = (char) => `sha256:${char.repeat(64)}`;
const tokens = { hub: "hub-token", data: "data-token" };

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ChainError, `expected ChainError, got ${error}`);
    assert.equal(error.code, code, error.message);
    return true;
  });
}

// ---------- pure decisions ----------

const listing = (artifact, extra = {}) => ({ total_count: 1, artifacts: [artifact], ...extra });
const artifact = (overrides = {}) => ({
  id: 5, name: "easysubway-x", expired: false, digest: digest("c"), workflow_run: { id: 77 }, ...overrides,
});

test("릴리스 artifact는 이름·run·만료·digest가 모두 맞는 정확히 하나만 통과한다", () => {
  assert.deepEqual(
    requireReleaseArtifact(listing(artifact()), { name: "easysubway-x", runId: 77 }),
    { id: 5, name: "easysubway-x", digest: digest("c"), sha256: "c".repeat(64) },
  );
  for (const [label, value] of [
    ["empty", { total_count: 0, artifacts: [] }],
    ["two", { total_count: 2, artifacts: [artifact(), artifact({ id: 6 })] }],
    ["inconsistent count", { total_count: 1, artifacts: [] }],
    ["wrong name", listing(artifact({ name: "other" }))],
    ["expired", listing(artifact({ expired: true }))],
    ["other run", listing(artifact({ workflow_run: { id: 78 } }))],
    ["no digest", listing(artifact({ digest: null }))],
    ["short digest", listing(artifact({ digest: "sha256:abc" }))],
    ["upper digest", listing(artifact({ digest: `sha256:${"C".repeat(64)}` }))],
    ["md5 digest", listing(artifact({ digest: `md5:${"c".repeat(64)}` }))],
    ["string id", listing(artifact({ id: "5" }))],
    ["not object", null],
  ]) {
    assert.throws(() => requireReleaseArtifact(value, { name: "easysubway-x", runId: 77 }),
      (error) => error instanceof ChainError && error.code === "ARTIFACT_INVALID", label);
  }
});

// ---------- fake GitHub ----------

class World {
  constructor() {
    this.clock = Date.parse("2026-10-09T12:00:00Z");
    this.refs = { [HUB]: RC_SHA };
    this.runs = new Map(); // `${repo}|${workflow}` -> run[]
    this.runById = new Map(); // `${repo}|${id}` -> run
    this.artifactsByRun = new Map(); // `${repo}|${runId}` -> artifact[]
    this.artifactsById = new Map(); // `${repo}|${id}` -> artifact
    this.behaviors = new Map();
    this.dispatches = [];
    this.nextId = 9000;
    this.calls = [];
    this.cancelled = [];
    this.trees = new Map();
  }

  setTree(sha, entries = [], { truncated = false } = {}) {
    const normalized = Array.isArray(entries)
      ? entries.map((value) => (typeof value === "string"
        ? { path: value, type: "blob", sha: createHash("sha1").update(value).digest("hex") }
        : value))
      : Object.entries(entries).map(([value, digest]) => ({ path: value, type: "blob", sha: digest }));
    this.trees.set(sha, { tree: normalized, truncated });
  }

  now() { return this.clock; }
  async sleep(ms) { this.clock += Math.max(ms, 1000); }
  seedRuns(repo, workflow, runs) {
    this.runs.set(`${repo}|${workflow}`, runs);
    for (const run of runs) this.runById.set(`${repo}|${run.id}`, run);
  }
  addArtifact(repo, runId, art) {
    const key = `${repo}|${runId}`;
    this.artifactsByRun.set(key, [...(this.artifactsByRun.get(key) ?? []), art]);
    this.artifactsById.set(`${repo}|${art.id}`, art);
  }
  // behavior key: repo|workflow[|mode]
  script(key, fn) { this.behaviors.set(key, fn); }

  async api(endpoint, { token } = {}) {
    this.calls.push({ endpoint, token });
    const [pathPart] = endpoint.split("?");
    let match;
    if ((match = /^repos\/([^/]+\/[^/]+)\/git\/ref\/heads\/main$/u.exec(pathPart))) {
      return { object: { sha: this.refs[match[1]] } };
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/actions\/workflows\/([^/]+)\/runs$/u.exec(pathPart))) {
      return { workflow_runs: [...(this.runs.get(`${match[1]}|${match[2]}`) ?? [])] };
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/git\/trees\/([a-f0-9]+)$/u.exec(pathPart))) {
      return this.trees.get(match[2]) ?? { tree: [], truncated: false };
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)\/artifacts$/u.exec(pathPart))) {
      const name = new URLSearchParams(endpoint.split("?")[1] ?? "").get("name");
      const all = (this.artifactsByRun.get(`${match[1]}|${match[2]}`) ?? []).filter((a) => name === null || a.name === name);
      return { total_count: all.length, artifacts: all };
    }
    if ((match = /^repos\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)$/u.exec(pathPart))) {
      const run = this.runById.get(`${match[1]}|${match[2]}`);
      if (!run) throw new Error(`gh: not found ${endpoint}`);
      if (run.pendingReads > 0) {
        run.pendingReads -= 1;
        return { ...run, status: run.pendingStatus ?? "in_progress", conclusion: null };
      }
      return { ...run };
    }
    throw new Error(`unexpected api call: ${endpoint}`);
  }

  async dispatch({ repo, workflow, ref, inputs = {}, token }) {
    this.dispatches.push({ repo, workflow, ref, inputs, token });
    const key = `${repo}|${workflow}`;
    const behavior = this.behaviors.get(`${key}|${inputs.mode ?? ""}`) ?? this.behaviors.get(key);
    assert.ok(behavior, `no scripted behavior for ${key}|${inputs.mode ?? ""}`);
    const outcome = behavior(inputs, this) ?? {};
    const id = this.nextId++;
    const run = {
      id, status: "completed", conclusion: "success", event: "workflow_dispatch", head_branch: "main",
      head_sha: this.refs[repo] ?? RC_SHA, path: `.github/workflows/${workflow}`, run_attempt: 1,
      created_at: new Date(this.clock).toISOString(), triggering_actor: { login: CHAIN_DISPATCH_ACTOR },
      display_title: workflow, pendingReads: 0, ...outcome,
    };
    this.runs.set(key, [run, ...(this.runs.get(key) ?? [])]);
    this.runById.set(`${repo}|${id}`, run);
    for (const art of outcome.artifacts ?? []) this.addArtifact(repo, id, art);
    return run;
  }

  async cancel({ repo, runId, token }) { this.cancelled.push({ repo, runId, token }); }

  gh() {
    return {
      api: (endpoint, options) => this.api(endpoint, options),
      dispatch: (options) => this.dispatch(options),
      cancel: (options) => this.cancel(options),
    };
  }
  context(extra = {}) {
    return {
      gh: this.gh(), tokens, now: () => this.now(), sleep: (ms) => this.sleep(ms), pollMs: 5000,
      timeouts: { compat: 600_000, promotion: 600_000, publish: 1_200_000, deploy: 900_000, discover: 60_000 },
      ...extra,
    };
  }
}

const initialState = () => ({ schemaVersion: 1, rc: { runId: "7001", sha: RC_SHA } });

function seedHub(world, { compat = () => ({}), promotion = () => ({}) } = {}) {
  world.script(`${HUB}|release-artifacts.yml`, (inputs, w) => {
    const base = { head_sha: w.refs[HUB], artifacts: [] };
    const outcome = compat(inputs, w) ?? {};
    return { ...base, ...outcome };
  });
  world.script(`${HUB}|datapack-promotion.yml`, (inputs, w) => ({ head_sha: w.refs[HUB], artifacts: [], ...(promotion(inputs, w) ?? {}) }));
}

// compat artifact needs the dispatched run id, which is assigned inside dispatch(); patch dispatch to register artifacts by run.
function installCompatArtifacts(world) {
  const dispatch = world.dispatch.bind(world);
  world.dispatch = async (options) => {
    const run = await dispatch(options);
    if (options.repo === HUB && options.workflow === "release-artifacts.yml" && run.conclusion === "success") {
      world.addArtifact(HUB, run.id, { id: run.id * 10, name: `easysubway-datapack-compatibility-${run.id}`, expired: false, digest: digest("d"), workflow_run: { id: run.id } });
    }
    if (options.repo === HUB && options.workflow === "datapack-promotion.yml" && run.conclusion === "success") {
      world.addArtifact(HUB, run.id, { id: run.id * 10, name: `easysubway-datapack-promotion-${run.id}`, expired: false, digest: digest("e"), workflow_run: { id: run.id } });
    }
    return run;
  };
}

// ---------- hub gates ----------

test("hub 게이트: 호환성 run 성공 뒤 hub main이 그대로일 때만 승격을 dispatch하고 같은 SHA의 증거로 결속한다", async () => {
  const world = new World();
  seedHub(world);
  installCompatArtifacts(world);
  const state = await hubGatesStage(world.context(), initialState());
  assert.equal(world.dispatches.length, 2);
  const [compat, promotion] = world.dispatches;
  assert.deepEqual(compat, {
    repo: HUB, workflow: "release-artifacts.yml", ref: "main", token: "hub-token",
    inputs: { android_rc_signing_mode: "ci-self-signed", play_upload: "none", datapack_candidate_run_id: "7001" },
  });
  assert.equal(promotion.workflow, "datapack-promotion.yml");
  assert.deepEqual(promotion.inputs, {
    candidateRunId: "7001",
    compatibilityEvidenceRunId: String(state.hub.compatRunId),
    compatibilityEvidenceArtifactName: `easysubway-datapack-compatibility-${state.hub.compatRunId}`,
    issueRef: "AquilaXk/easysubway#2705",
  });
  assert.equal(state.hub.hubSha, RC_SHA);
  assert.equal(state.hub.attempts, 1);
  assert.ok(Number.isSafeInteger(state.hub.promotionRunId));
});

test("hub 게이트: 호환성 취소·hub 이동은 한정 횟수만 처음부터 재시도하고 소진하면 명시적으로 실패한다", async () => {
  const world = new World();
  let compatCalls = 0;
  seedHub(world, {
    compat: (_inputs, w) => {
      compatCalls += 1;
      if (compatCalls === 1) return { conclusion: "cancelled" };
      if (compatCalls === 2) { const sha = w.refs[HUB]; w.refs[HUB] = "c".repeat(40); return { head_sha: sha }; }
      return {};
    },
  });
  installCompatArtifacts(world);
  const state = await hubGatesStage(world.context(), initialState());
  assert.equal(compatCalls, 3);
  assert.equal(state.hub.attempts, 3);
  assert.equal(state.hub.hubSha, "c".repeat(40));
  assert.equal(world.dispatches.filter((d) => d.workflow === "datapack-promotion.yml").length, 1);

  const exhausted = new World();
  seedHub(exhausted, { compat: () => ({ conclusion: "cancelled" }) });
  installCompatArtifacts(exhausted);
  await rejectsWith(hubGatesStage(exhausted.context(), initialState()), "HUB_GATES_RETRY_EXHAUSTED");
  assert.equal(exhausted.dispatches.length, 3);
  assert.equal(exhausted.dispatches.some((d) => d.workflow === "datapack-promotion.yml"), false);
});

test("hub 게이트: 호환성 실패는 재시도 없이, 승격 실패는 같은 SHA면 재시도 없이 실패한다", async () => {
  const failing = new World();
  seedHub(failing, { compat: () => ({ conclusion: "failure" }) });
  installCompatArtifacts(failing);
  await rejectsWith(hubGatesStage(failing.context(), initialState()), "COMPAT_FAILED");
  assert.equal(failing.dispatches.length, 1);

  const rejected = new World();
  seedHub(rejected, { promotion: () => ({ conclusion: "failure" }) });
  installCompatArtifacts(rejected);
  await rejectsWith(hubGatesStage(rejected.context(), initialState()), "PROMOTION_FAILED");
  assert.equal(rejected.dispatches.length, 2);
});

test("hub 게이트: 호환성 artifact가 없거나 두 번째 dispatch 후보가 모호하면 승격을 시작하지 않는다", async () => {
  const world = new World();
  seedHub(world);
  // 호환성 artifact를 등록하지 않는다.
  await rejectsWith(hubGatesStage(world.context(), initialState()), "ARTIFACT_INVALID");
  assert.equal(world.dispatches.some((d) => d.workflow === "datapack-promotion.yml"), false);

  const ambiguous = new World();
  seedHub(ambiguous);
  installCompatArtifacts(ambiguous);
  const dispatch = ambiguous.dispatch.bind(ambiguous);
  ambiguous.dispatch = async (options) => {
    const run = await dispatch(options);
    // 같은 시각에 다른 run이 하나 더 생겼다.
    const twin = { ...run, id: run.id + 500 };
    ambiguous.runs.set(`${options.repo}|${options.workflow}`, [twin, ...ambiguous.runs.get(`${options.repo}|${options.workflow}`)]);
    ambiguous.runById.set(`${options.repo}|${twin.id}`, twin);
    return run;
  };
  await rejectsWith(hubGatesStage(ambiguous.context(), initialState()), "RUN_AMBIGUOUS");
});

test("hub 게이트: dispatch한 run이 제한 시간 안에 끝나지 않으면 RUN_TIMEOUT으로 실패한다", async () => {
  const world = new World();
  seedHub(world, { compat: () => ({ pendingReads: 100000 }) });
  installCompatArtifacts(world);
  await rejectsWith(hubGatesStage(world.context(), initialState()), "RUN_TIMEOUT");
});

test("제한 시간을 넘긴 run은 아직 시작하지 않았을 때만 취소하고, 이미 실행 중이면 건드리지 않는다", async () => {
  // 러너가 없어 queued로 남은 DEPLOY가 나중에 갑자기 실행되는 일이 없도록 시작 전 run은 취소한다.
  const queued = new World();
  seedHub(queued, { compat: () => ({ pendingReads: 100000, pendingStatus: "queued" }) });
  installCompatArtifacts(queued);
  await rejectsWith(hubGatesStage(queued.context(), initialState()), "RUN_TIMEOUT");
  assert.equal(queued.cancelled.length, 1);
  assert.equal(queued.cancelled[0].repo, HUB);
  assert.equal(queued.cancelled[0].token, "hub-token");

  // 이미 실행 중인 run(예: 트래픽 전환 중인 DEPLOY)은 취소하지 않는다.
  const running = new World();
  seedHub(running, { compat: () => ({ pendingReads: 100000 }) });
  installCompatArtifacts(running);
  await rejectsWith(hubGatesStage(running.context(), initialState()), "RUN_TIMEOUT");
  assert.equal(running.cancelled.length, 0);
});

test("dispatch한 run이 목록에 나타나지 않으면 RUN_NOT_FOUND로 실패한다", async () => {
  const world = new World();
  seedHub(world);
  installCompatArtifacts(world);
  const context = world.context();
  context.gh.dispatch = async (options) => { world.dispatches.push(options); };
  await rejectsWith(hubGatesStage(context, initialState()), "RUN_NOT_FOUND");
});

// ---------- publish ----------

const modeArgsFor = (extra) => async ({ candidateRunId, promotionRunId }) => ({
  buildSpecPath: "tools/datapack/release/candidate-build-spec.json",
  releaseRequestId: "release-request-x",
  releaseRequestPath: "tools/datapack/release/release-request.json",
  androidEvidencePath: "tools/datapack/release/android-evidence-summary.json",
  strictRouteRegressionPath: "tools/datapack/release/strict-route-regression-report.json",
  allowGaps: "false",
  sourceGovernanceEvaluationAt: "",
  candidateRunId,
  promotionRunId,
  ...extra,
});

function publishWorld({ behavior = () => ({}), manifest = { releaseSequence: 130, expiresAt: "2026-10-12T00:00:00.000Z" }, finalArtifact = true } = {}) {
  const world = new World();
  world.script(`${DATA}|datapack-release.yml|production-publish`, (inputs, w) => {
    const outcome = behavior(inputs, w) ?? {};
    return { head_sha: w.refs[DATA], display_title: "Data Pack Release (production-publish)", triggering_actor: { login: "github-actions[bot]" }, ...outcome };
  });
  const dispatch = world.dispatch.bind(world);
  world.dispatch = async (options) => {
    const run = await dispatch(options);
    if (finalArtifact && run.conclusion === "success") {
      world.addArtifact(DATA, run.id, { id: run.id * 10, name: `easysubway-datapacks-${run.head_sha}`, expired: false, digest: digest("f"), workflow_run: { id: run.id } });
    }
    return run;
  };
  const publishContext = (extra = {}) => world.context({
    readModeArgs: modeArgsFor({}), expectedSequence: 130, fetchJson: async () => manifest, ...extra,
  });
  return { world, publishContext };
}

const afterHub = () => ({ ...initialState(), hub: { compatRunId: 8001, promotionRunId: 8002, hubSha: "b".repeat(40), attempts: 1 } });

test("발행: main이 RC 커밋 그대로일 때 저장소 파일 기반 modeArgs로 production-publish를 dispatch하고 FINAL artifact를 확인한다", async () => {
  const { world, publishContext } = publishWorld();
  const state = await publishStage(publishContext(), afterHub());
  const [dispatched] = world.dispatches;
  assert.equal(dispatched.repo, DATA);
  assert.equal(dispatched.workflow, "datapack-release.yml");
  assert.equal(dispatched.ref, "main");
  assert.equal(dispatched.token, "data-token");
  assert.equal(dispatched.inputs.mode, "production-publish");
  assert.equal(dispatched.inputs.targetChannel, "production");
  assert.deepEqual(Object.keys(JSON.parse(dispatched.inputs.modeArgs)).sort(), [
    "allowGaps", "androidEvidencePath", "buildSpecPath", "candidateRunId", "promotionRunId",
    "releaseRequestId", "releaseRequestPath", "sourceGovernanceEvaluationAt", "strictRouteRegressionPath",
  ]);
  assert.equal(JSON.parse(dispatched.inputs.modeArgs).candidateRunId, "7001");
  assert.equal(JSON.parse(dispatched.inputs.modeArgs).promotionRunId, "8002");
  assert.equal(state.publish.releaseSequence, 130);
  assert.deepEqual(state.publish.finalArtifact, { id: state.publish.runId * 10, name: `easysubway-datapacks-${RC_SHA}`, digest: digest("f"), sha256: "f".repeat(64) });
});

test("발행: data main이 RC 이후 후보 결속 파일을 바꾸면 dispatch 없이 CHAIN_MAIN_MOVED로 실패한다", async () => {
  const { world, publishContext } = publishWorld();
  const movedSha = "9".repeat(40);
  world.refs[DATA] = movedSha;
  world.setTree(RC_SHA, []);
  world.setTree(movedSha, ["tools/datapack/release/candidate-build-spec.json"]);
  await assert.rejects(publishStage(publishContext(), afterHub()), (error) => {
    assert.ok(error instanceof ChainError);
    assert.equal(error.code, "CHAIN_MAIN_MOVED");
    assert.match(error.detail, new RegExp(`main=${movedSha}`, "u"));
    assert.match(error.detail, /candidate files changed/u);
    return true;
  });
  assert.equal(world.dispatches.length, 0);
});

test("발행: data main이 RC 이후 움직여도 후보 결속 파일이 그대로면 같은 후보 artifact를 발행한다", async () => {
  const { world, publishContext } = publishWorld();
  const movedSha = "9".repeat(40);
  world.refs[DATA] = movedSha;
  world.setTree(RC_SHA, []);
  world.setTree(movedSha, ["apps/server/src/index.ts", "docs/notes.md"]);
  const state = await publishStage(publishContext(), afterHub());
  assert.equal(state.publish.sha, movedSha);
  assert.equal(world.dispatches.length, 1);
  assert.ok(world.calls.some((call) => call.endpoint.startsWith(`repos/${DATA}/git/trees/${RC_SHA}?recursive=1`)));
  assert.ok(world.calls.some((call) => call.endpoint.startsWith(`repos/${DATA}/git/trees/${movedSha}?recursive=1`)));
  assert.equal(world.calls.some((call) => call.endpoint.includes("/compare/")), false);
});

test("발행: 후보 결속 경로의 rename·다른 blob·추가/누락은 main 이동으로 거부하고, 트리 절단은 fail-closed다", async () => {
  const movedSha = "9".repeat(40);
  for (const [label, from, to] of [
    ["rename out of bound paths", ["tools/datapack/release/hash-evidence.json"], ["tools/datapack/release/hash-evidence-renamed.json"]],
    ["rename into bound path", ["docs/notes.md"], ["tools/datapack/release/nationwide-candidate-preparation.json"]],
    ["bound path blob changed", { "tools/datapack/source-inventory.json": "1".repeat(40) }, { "tools/datapack/source-inventory.json": "2".repeat(40) }],
    ["bound path added", [], ["release/product-gates/route-edge-evaluation-policy.json"]],
  ]) {
    const { world, publishContext } = publishWorld();
    world.refs[DATA] = movedSha;
    world.setTree(RC_SHA, from);
    world.setTree(movedSha, to);
    await rejectsWith(publishStage(publishContext(), afterHub()), "CHAIN_MAIN_MOVED");
    assert.equal(world.dispatches.length, 0, label);
  }
  const truncated = publishWorld();
  truncated.world.refs[DATA] = movedSha;
  truncated.world.setTree(RC_SHA, []);
  truncated.world.setTree(movedSha, ["apps/server/src/index.ts"], { truncated: true });
  await rejectsWith(publishStage(truncated.publishContext(), afterHub()), "GITHUB_RESPONSE_INVALID");
  assert.equal(truncated.world.dispatches.length, 0);
});

test("발행: modeArgs 사용자 지정 build spec·release request 경로도 후보 결속 비교에 포함한다", async () => {
  const movedSha = "9".repeat(40);
  const { world, publishContext } = publishWorld();
  world.refs[DATA] = movedSha;
  world.setTree(RC_SHA, []);
  world.setTree(movedSha, ["tools/datapack/release/custom-build-spec.json"]);
  const custom = modeArgsFor({ buildSpecPath: "tools/datapack/release/custom-build-spec.json" });
  await rejectsWith(publishStage(publishContext({ readModeArgs: custom }), afterHub()), "CHAIN_MAIN_MOVED");
  assert.equal(world.dispatches.length, 0);
});

test("발행: 발행 run 실패·FINAL artifact 없음·공개 manifest 불일치·만료 임박은 모두 명시적으로 실패한다", async () => {
  let publish = publishWorld({ behavior: () => ({ conclusion: "failure" }) });
  await rejectsWith(publishStage(publish.publishContext(), afterHub()), "PUBLISH_FAILED");

  publish = publishWorld({ finalArtifact: false });
  await rejectsWith(publishStage(publish.publishContext(), afterHub()), "ARTIFACT_INVALID");

  publish = publishWorld({ manifest: { releaseSequence: 129, expiresAt: "2026-10-12T00:00:00.000Z" } });
  await rejectsWith(publishStage(publish.publishContext(), afterHub()), "PUBLISH_MANIFEST_MISMATCH");

  publish = publishWorld({ manifest: { releaseSequence: 130, expiresAt: "2026-10-09T12:30:00.000Z" } });
  await rejectsWith(publishStage(publish.publishContext(), afterHub()), "PUBLISH_MANIFEST_EXPIRING");

  // 검증한 RC 커밋이 아닌 main으로 시작됐고 그 사이 후보 결속 파일이 바뀐 발행 run은 취소하고 실패한다.
  publish = publishWorld({ behavior: () => ({ head_sha: "9".repeat(40) }) });
  publish.world.setTree(RC_SHA, []);
  publish.world.setTree("9".repeat(40), ["build/contracts/datapack/candidate-input-manifest.json"]);
  await rejectsWith(publishStage(publish.publishContext(), afterHub()), "CHAIN_MAIN_MOVED");
  assert.equal(publish.world.cancelled.length, 1);
  assert.equal(publish.world.cancelled[0].repo, DATA);

  // 검증한 RC 커밋이 아닌 main으로 시작됐어도 후보 결속 파일이 그대로면 같은 후보 artifact를 발행한다.
  publish = publishWorld({ behavior: () => ({ head_sha: "9".repeat(40) }) });
  publish.world.setTree(RC_SHA, []);
  publish.world.setTree("9".repeat(40), ["apps/server/src/index.ts"]);
  const movedState = await publishStage(publish.publishContext(), afterHub());
  assert.equal(movedState.publish.sha, "9".repeat(40));
  assert.equal(publish.world.cancelled.length, 0);

  const missingPromotion = publishWorld();
  await rejectsWith(publishStage(missingPromotion.publishContext(), { ...afterHub(), hub: undefined }), "CHAIN_STATE_INVALID");
  assert.equal(missingPromotion.world.dispatches.length, 0);
});

// ---------- 홈서버 배포 ----------

const DESCRIPTOR_SHA = "c".repeat(64);
const SERVER_ROUTE_BASE = "https://objects.example.invalid/n/ns/b/bucket/o";

const afterPublish = () => ({
  ...afterHub(),
  publish: {
    runId: 7100, sha: RC_SHA, releaseSequence: 130,
    finalArtifact: { id: 71001, name: `easysubway-datapacks-${RC_SHA}`, digest: digest("f"), sha256: "f".repeat(64) },
  },
});

function deployWorld(behavior = () => ({})) {
  const world = new World();
  world.script(`${DATA}|homeserver-deploy.yml`, (inputs, w) => behavior(inputs, w) ?? {});
  return world;
}

const deployContext = (world, extra = {}) => world.context({
  serverRoutePublicBaseUrl: SERVER_ROUTE_BASE, readPublishedDescriptorSha: async () => DESCRIPTOR_SHA, ...extra,
});

test("배포: 방금 발행한 디스크립터 URL과 후보 커밋 backend 이미지를 입력으로 홈서버 배포를 dispatch하고 성공을 확인한다", async () => {
  const world = deployWorld();
  const state = await deployStage(deployContext(world), afterPublish());
  assert.equal(world.dispatches.length, 1);
  const [dispatched] = world.dispatches;
  assert.equal(dispatched.repo, DATA);
  assert.equal(dispatched.workflow, "homeserver-deploy.yml");
  assert.equal(dispatched.ref, "main");
  assert.equal(dispatched.token, "data-token");
  assert.deepEqual(dispatched.inputs, {
    image_ref: `sha-${RC_SHA}`,
    route_bundle_descriptor_url: `${SERVER_ROUTE_BASE}/server-route-bundle-publication-descriptors/v2/${DESCRIPTOR_SHA}.json`,
  });
  assert.equal(state.deploy.deployed, true);
  assert.equal(state.deploy.descriptorSha256, DESCRIPTOR_SHA);
  assert.equal(state.deploy.persistedDescriptorReused, false);
  assert.ok(Number.isSafeInteger(state.deploy.runId));
});

test("배포: NO_CHANGE_VALID 발행은 디스크립터 URL 없이 후보 커밋 backend 이미지만 고정해 홈서버 활성 디스크립터를 재사용한다", async () => {
  const world = deployWorld();
  const state = await deployStage(deployContext(world, { readPublishedDescriptorSha: async () => null }), afterPublish());
  assert.equal(world.dispatches.length, 1);
  const [dispatched] = world.dispatches;
  assert.equal(dispatched.workflow, "homeserver-deploy.yml");
  assert.deepEqual(dispatched.inputs, { image_ref: `sha-${RC_SHA}` });
  assert.equal(state.deploy.deployed, true);
  assert.equal(state.deploy.descriptorSha256, null);
  assert.equal(state.deploy.descriptorUrl, null);
  assert.equal(state.deploy.persistedDescriptorReused, true);
});

test("배포: 배포 run 실패·허용 밖 행위자의 run·불량 디스크립터 sha·발행 상태 없음은 모두 명시적으로 실패한다", async () => {
  const failed = deployWorld(() => ({ conclusion: "failure" }));
  await rejectsWith(deployStage(deployContext(failed), afterPublish()), "DEPLOY_FAILED");

  const foreign = deployWorld(() => ({ triggering_actor: { login: "write-collaborator" } }));
  await rejectsWith(deployStage(deployContext(foreign), afterPublish()), "RUN_NOT_FOUND");

  for (const bad of ["", "abc", "C".repeat(64), undefined, `${"c".repeat(63)}g`]) {
    const world = deployWorld();
    await rejectsWith(deployStage(deployContext(world, { readPublishedDescriptorSha: async () => bad }), afterPublish()), "CHAIN_STATE_INVALID");
    assert.equal(world.dispatches.length, 0, JSON.stringify(bad));
  }

  const unpublished = deployWorld();
  await rejectsWith(deployStage(deployContext(unpublished), afterHub()), "CHAIN_STATE_INVALID");
  assert.equal(unpublished.dispatches.length, 0);
});

test("배포: PUBLISHED_DESCRIPTOR_FILE의 디스크립터에서만 sha를 읽고 파일이 없으면 CHAIN_ENV_INVALID다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "chain-descriptor-"));
  try {
    const file = path.join(dir, "descriptor.json");
    await writeFile(file, JSON.stringify({ descriptorSha256: DESCRIPTOR_SHA }));
    const ctx = await buildContext({ PUBLISHED_DESCRIPTOR_FILE: file, CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: `${SERVER_ROUTE_BASE}/` }, { repositoryRoot: process.cwd() });
    assert.equal(await ctx.readPublishedDescriptorSha(), DESCRIPTOR_SHA);
    assert.equal(ctx.serverRoutePublicBaseUrl, SERVER_ROUTE_BASE);
    const bare = await buildContext({}, { repositoryRoot: process.cwd() });
    await rejectsWith(bare.readPublishedDescriptorSha(), "CHAIN_ENV_INVALID");
    assert.equal(bare.serverRoutePublicBaseUrl, undefined);
    const noChange = await buildContext({ PUBLISHED_RELEASE_NO_CHANGE: "true", CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: `${SERVER_ROUTE_BASE}/` }, { repositoryRoot: process.cwd() });
    assert.equal(await noChange.readPublishedDescriptorSha(), null);
    const conflicting = await buildContext({ PUBLISHED_RELEASE_NO_CHANGE: "true", PUBLISHED_DESCRIPTOR_FILE: file, CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: `${SERVER_ROUTE_BASE}/` }, { repositoryRoot: process.cwd() });
    await rejectsWith(conflicting.readPublishedDescriptorSha(), "CHAIN_ENV_INVALID");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("배포 단계는 라우트 번들 공개 URL이 없으면 dispatch 전에 CHAIN_ENV_INVALID로 멈춘다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "chain-deploy-env-"));
  try {
    const statePath = path.join(dir, "state.json");
    await writeFile(statePath, JSON.stringify(afterPublish()));
    const gh = { api: async () => { throw new Error("no api call expected"); }, dispatch: async () => { throw new Error("no dispatch expected"); }, cancel: async () => {} };
    await rejectsWith(runChainStage({ stage: "deploy", statePath, env: { GH_TOKEN: "t" }, repositoryRoot: process.cwd(), gh }), "CHAIN_ENV_INVALID");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- verify ----------

function verifyContext(overrides = {}) {
  const world = new World();
  const requests = [];
  return {
    world, requests,
    context: world.context({
      apiBaseUrl: "https://api.example.invalid",
      expectedSequence: 130,
      readinessChecks: 3, readinessIntervalMs: 30_000,
      minManifestRemainingSeconds: 12 * 3600,
      fetchStatus: async (url) => { requests.push(url); return { status: 200 }; },
      fetchJson: async () => ({ releaseSequence: 130, expiresAt: "2026-10-12T00:00:00.000Z" }),
      ...overrides,
    }),
  };
}

test("검증: readiness 200 연속 3회와 발행 sequence·충분한 잔여 만료 시간이 모두 맞아야 통과한다", async () => {
  const { context, requests } = verifyContext();
  const state = await verifyStage(context, afterPublish());
  assert.deepEqual(requests, Array(3).fill("https://api.example.invalid/actuator/health/readiness"));
  assert.equal(state.verify.ok, true);
  assert.equal(state.verify.releaseSequence, 130);
});

test("검증: readiness 비200·sequence 불일치·만료 임박은 각각 다른 코드로 실패하고 한 번이라도 실패하면 통과가 아니다", async () => {
  let calls = 0;
  await rejectsWith(verifyStage(verifyContext({ fetchStatus: async () => ({ status: ++calls === 2 ? 503 : 200 }) }).context, afterPublish()), "VERIFY_READINESS_FAILED");
  await rejectsWith(verifyStage(verifyContext({ fetchStatus: async () => { throw new Error("network"); } }).context, afterPublish()), "VERIFY_READINESS_FAILED");
  await rejectsWith(verifyStage(verifyContext({ fetchJson: async () => ({ releaseSequence: 129, expiresAt: "2026-10-12T00:00:00.000Z" }) }).context, afterPublish()), "VERIFY_MANIFEST_MISMATCH");
  await rejectsWith(verifyStage(verifyContext({ fetchJson: async () => ({ releaseSequence: 130, expiresAt: "2026-10-09T20:00:00.000Z" }) }).context, afterPublish()), "VERIFY_MANIFEST_EXPIRING");
  await rejectsWith(verifyStage(verifyContext({ fetchJson: async () => ({ releaseSequence: 130 }) }).context, afterPublish()), "VERIFY_MANIFEST_MISMATCH");
});

// ---------- 리뷰 반영 (data#1084 F2·F4·F5·F7, platform#242 F3) ----------

test("발행: github-actions[bot]이 dispatch한 production-publish run만 인정하고 다른 행위자의 같은 제목 run은 찾지 못한다", async () => {
  assert.equal(CHAIN_DISPATCH_ACTOR, "github-actions[bot]");
  const { world, publishContext } = publishWorld({ behavior: () => ({ triggering_actor: { login: "write-collaborator" } }) });
  await rejectsWith(publishStage(publishContext(), afterHub()), "RUN_NOT_FOUND");
  assert.equal(world.dispatches.length, 1);
});

test("발행: modeArgs가 후보 run id 또는 승격 run id 중 하나라도 어긋나면 dispatch하지 않는다", async () => {
  for (const [label, override] of [["candidate only wrong", { candidateRunId: "9999" }], ["promotion only wrong", { promotionRunId: "9999" }], ["both wrong", { candidateRunId: "1", promotionRunId: "2" }], ["missing", { candidateRunId: undefined }]]) {
    const { world, publishContext } = publishWorld();
    const base = modeArgsFor({});
    await rejectsWith(publishStage(publishContext({ readModeArgs: async (ids) => ({ ...(await base(ids)), ...override }) }), afterHub()), "CHAIN_STATE_INVALID");
    assert.equal(world.dispatches.length, 0, label);
  }
});

async function planOnce(env, { mainSha = RC_SHA, trees = {} } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "chain-plan-"));
  const statePath = path.join(dir, "state.json");
  const requested = [];
  const gh = {
    api: async (endpoint) => {
      requested.push(endpoint);
      const treeMatch = /\/git\/trees\/([a-f0-9]+)\?recursive=1$/u.exec(endpoint);
      if (treeMatch) {
        return {
          tree: (trees[treeMatch[1]] ?? []).map((value) => (typeof value === "string"
            ? { path: value, type: "blob", sha: createHash("sha1").update(value).digest("hex") }
            : value)),
          truncated: false,
        };
      }
      return { object: { sha: mainSha } };
    },
    dispatch: async () => { throw new Error("plan must not dispatch"); }, cancel: async () => {},
  };
  const base = { RC_RUN_ID: "7001", RC_RUN_SHA: RC_SHA, GITHUB_SHA: RC_SHA, GH_TOKEN: "t", CHAIN_API_BASE_URL: "https://api.example.invalid", CHAIN_DATAPACK_BASE_URL: "https://packs.example.invalid", CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: "https://objects.example.invalid/n/ns/b/bucket/o" };
  return { statePath, requested, run: () => runChainStage({ stage: "plan", statePath, env: { ...base, ...env }, repositoryRoot: process.cwd(), gh }) };
}

test("계획: 배포·검증에 필요한 공개 URL이 없거나 형식이 틀리면 발행 전에 CHAIN_ENV_INVALID로 멈추고 state를 쓰지 않는다", async () => {
  const ok = await planOnce({});
  assert.equal((await ok.run()).rc.runId, "7001");
  for (const [label, env] of [
    ["api url unset", { CHAIN_API_BASE_URL: undefined }], ["api url empty", { CHAIN_API_BASE_URL: "" }], ["api url malformed", { CHAIN_API_BASE_URL: "http://insecure.example.invalid" }],
    ["datapack url unset", { CHAIN_DATAPACK_BASE_URL: undefined }], ["datapack url empty", { CHAIN_DATAPACK_BASE_URL: "" }], ["datapack url malformed", { CHAIN_DATAPACK_BASE_URL: "not a url" }],
    ["server route url unset", { CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: undefined }], ["server route url malformed", { CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: "http://insecure.example.invalid" }],
  ]) {
    const planned = await planOnce(env);
    await rejectsWith(planned.run(), "CHAIN_ENV_INVALID");
    await assert.rejects(readFile(planned.statePath, "utf8"), { code: "ENOENT" }, label);
  }
});

test("계획: main 이동(CHAIN_MAIN_MOVED)으로 실패하면 publish 없는 anomaly 상태와 실제 불일치 SHA를 기록해 보고·자동 재큐잉이 구분할 수 있다", async () => {
  for (const [label, env, options, expectedActual] of [
    ["remote main moved", {}, { mainSha: "9".repeat(40), trees: { [RC_SHA]: [], ["9".repeat(40)]: ["tools/datapack/release/candidate-build-spec.json"] } }, `main=${"9".repeat(40)}`],
    ["checkout GITHUB_SHA moved", { GITHUB_SHA: "8".repeat(40) }, { mainSha: RC_SHA, trees: { [RC_SHA]: [], ["8".repeat(40)]: ["build/contracts/datapack/example.json"] } }, `checkout=${"8".repeat(40)}`],
  ]) {
    const planned = await planOnce(env, options);
    await rejectsWith(planned.run(), "CHAIN_MAIN_MOVED");
    const saved = JSON.parse(await readFile(planned.statePath, "utf8"));
    assert.equal(saved.schemaVersion, 1, label);
    assert.deepEqual(saved.rc, { runId: "7001", sha: RC_SHA }, label);
    assert.equal(saved.publish, undefined, label);
    assert.equal(saved.anomaly.stage, "plan", label);
    assert.equal(saved.anomaly.code, "CHAIN_MAIN_MOVED", label);
    assert.match(saved.anomaly.detail, new RegExp(RC_SHA, "u"), label);
    assert.ok(saved.anomaly.detail.includes(expectedActual), label);
  }
});

test("계획: main이 움직여도 후보 결속 파일이 그대로면 같은 RC를 발행하고, 후보 결속 파일이 바뀌었을 때만 CHAIN_MAIN_MOVED로 실패한다", async () => {
  const movedSha = "9".repeat(40);
  const allowed = await planOnce({}, { mainSha: movedSha, trees: { [RC_SHA]: [], [movedSha]: ["apps/server/src/index.ts"] } });
  const state = await allowed.run();
  assert.deepEqual(state.rc, { runId: "7001", sha: RC_SHA });
  assert.ok(allowed.requested.some((endpoint) => endpoint.startsWith(`repos/${DATA}/git/trees/${RC_SHA}?recursive=1`)));
  assert.equal(allowed.requested.some((endpoint) => endpoint.includes("/compare/")), false);

  const blocked = await planOnce({}, { mainSha: movedSha, trees: { [RC_SHA]: [], [movedSha]: ["tools/datapack/release/candidate-build-spec.json"] } });
  await rejectsWith(blocked.run(), "CHAIN_MAIN_MOVED");
});

test("후보 결속 경로 목록은 리뷰가 지적한 후보 입력을 모두 포함하고 build/contracts/datapack prefix를 포함한다", () => {
  for (const pathName of [
    "tools/datapack/release/hash-evidence.json",
    "tools/datapack/release/nationwide-candidate-preparation.json",
    "tools/datapack/release/nationwide-station-line-input.json",
    "tools/datapack/release/nationwide-route-edge-input.json",
    "tools/datapack/release/source-snapshots.json",
    "tools/datapack/release/nationwide-public-api-coverage-search-plan-20260725.json",
    "tools/datapack/release/nationwide-public-api-coverage-resolutions-20260725.json",
    "release/product-gates/route-edge-evaluation-policy.json",
    "tools/datapack/source-inventory.json",
    "tools/datapack/source-governance-policy.json",
  ]) assert.ok(CANDIDATE_BOUND_PATHS.includes(pathName), pathName);
  assert.equal(isCandidateBoundPath("build/contracts/datapack/candidate-input-manifest.json"), true);
  assert.equal(isCandidateBoundPath("build/contracts/datapack"), true);
  assert.equal(isCandidateBoundPath("build/contracts/datapack-other/x.json"), false);
});

test("후보 결속 목록은 입력 매니페스트 전수와 prefix pathspec을 CLI·JS·git diff에서 일치시킨다", async () => {
  const manifest = JSON.parse(readFileSync(
    path.resolve("tools/datapack/release/nationwide-candidate-input-manifest.json"), "utf8",
  ));
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0);
  for (const entry of manifest.files) {
    assert.ok(CANDIDATE_BOUND_PATHS.includes(entry.path), entry.path);
    assert.equal(isCandidateBoundPath(entry.path), true, entry.path);
  }
  assert.equal(new Set(CANDIDATE_BOUND_PATHS).size, CANDIDATE_BOUND_PATHS.length);
  const cli = spawnSync(process.execPath, [path.resolve("tools/datapack/candidate-bound-paths.mjs")], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  const pathspecs = cli.stdout.trimEnd().split("\n");
  assert.deepEqual(pathspecs, [...CANDIDATE_BOUND_PATHSPECS]);
  for (const prefix of CANDIDATE_BOUND_PREFIXES) assert.ok(pathspecs.includes(`${prefix}/`), prefix);

  const dir = await mkdtemp(path.join(tmpdir(), "candidate-bound-pathspec-"));
  try {
    const git = (...args) => spawnSync("/usr/bin/git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(git("init", "-q", "-b", "main").status, 0);
    assert.equal(git("config", "user.name", "test").status, 0);
    assert.equal(git("config", "user.email", "test@example.invalid").status, 0);
    await mkdir(path.join(dir, "build/contracts/datapack"), { recursive: true });
    await mkdir(path.join(dir, "build/contracts/datapack-other"), { recursive: true });
    await writeFile(path.join(dir, "build/contracts/datapack/example.json"), "{}\n");
    await writeFile(path.join(dir, "build/contracts/datapack-other/other.json"), "{}\n");
    assert.equal(git("add", ".").status, 0);
    assert.equal(git("commit", "-q", "-m", "base").status, 0);
    await writeFile(path.join(dir, "build/contracts/datapack-other/other.json"), "{\"changed\":true}\n");
    assert.equal(git("diff", "--quiet", "HEAD", "--", ...pathspecs).status, 0);
    await writeFile(path.join(dir, "build/contracts/datapack/example.json"), "{\"changed\":true}\n");
    assert.equal(git("diff", "--quiet", "HEAD", "--", ...pathspecs).status, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("계획: 원격 main 조회(mainSha)가 ChainError로 실패해도 plan anomaly 상태를 기록해 보고가 rollback.manifestMismatch로 오분류하지 않게 한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "chain-plan-api-fail-"));
  try {
    const statePath = path.join(dir, "chain-state.json");
    const env = {
      RC_RUN_ID: "7001",
      RC_RUN_SHA: RC_SHA,
      GITHUB_SHA: RC_SHA,
      GH_TOKEN: "t",
      CHAIN_API_BASE_URL: "https://api.example.invalid",
      CHAIN_DATAPACK_BASE_URL: "https://packs.example.invalid",
      CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL: "https://objects.example.invalid/n/ns/b/bucket/o",
    };
    const failingGh = {
      api: async () => { throw new ChainError("GITHUB_CALL_FAILED", "gh api exited 1: HTTP 502"); },
      dispatch: async () => { throw new Error("plan must not dispatch"); },
      cancel: async () => {},
    };
    await rejectsWith(runChainStage({ stage: "plan", statePath, env, repositoryRoot: process.cwd(), gh: failingGh }), "GITHUB_CALL_FAILED");
    const saved = JSON.parse(await readFile(statePath, "utf8"));
    assert.equal(saved.publish, undefined);
    assert.equal(saved.anomaly.stage, "plan");
    assert.equal(saved.anomaly.code, "GITHUB_CALL_FAILED");
    assert.match(saved.anomaly.detail, /HTTP 502/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("승격 이슈 참조: 기본값(AquilaXk/easysubway#2705)을 유지하고 --issue-ref 또는 PROMOTION_ISSUE_REF로 재정의하며 잘못된 형식은 거부한다", async () => {
  assert.equal(DEFAULT_PROMOTION_ISSUE_REF, "AquilaXk/easysubway#2705");
  assert.equal(PROMOTION_ISSUE_REF, DEFAULT_PROMOTION_ISSUE_REF);
  assert.equal(resolvePromotionIssueRef(), "AquilaXk/easysubway#2705");
  assert.equal(resolvePromotionIssueRef({ env: { PROMOTION_ISSUE_REF: "AquilaXk/easysubway#3100" } }), "AquilaXk/easysubway#3100");
  assert.equal(
    resolvePromotionIssueRef({ issueRef: "AquilaXk/easysubway#3200", env: { PROMOTION_ISSUE_REF: "AquilaXk/easysubway#3100" } }),
    "AquilaXk/easysubway#3200",
  );
  assert.deepEqual(parseChainCliArgs(["hub-gates", "--state", "/tmp/state.json"]), {
    stage: "hub-gates",
    statePath: "/tmp/state.json",
    issueRef: undefined,
  });
  assert.deepEqual(parseChainCliArgs(["hub-gates", "--state", "/tmp/state.json", "--issue-ref", "AquilaXk/easysubway#3300"]), {
    stage: "hub-gates",
    statePath: "/tmp/state.json",
    issueRef: "AquilaXk/easysubway#3300",
  });

  const envCtx = await buildContext({ PROMOTION_ISSUE_REF: "AquilaXk/easysubway#3400" }, { repositoryRoot: process.cwd() });
  assert.equal(envCtx.promotionIssueRef, "AquilaXk/easysubway#3400");
  const cliCtx = await buildContext({ PROMOTION_ISSUE_REF: "AquilaXk/easysubway#3400" }, { repositoryRoot: process.cwd(), issueRef: "AquilaXk/easysubway#3500" });
  assert.equal(cliCtx.promotionIssueRef, "AquilaXk/easysubway#3500");

  const world = new World();
  seedHub(world);
  installCompatArtifacts(world);
  await hubGatesStage(world.context({ promotionIssueRef: "AquilaXk/easysubway#3600" }), initialState());
  assert.equal(world.dispatches[1].inputs.issueRef, "AquilaXk/easysubway#3600");

  for (const invalid of ["", "#2705", "AquilaXk#2705", "AquilaXk/easysubway", "AquilaXk/easysubway#0", "AquilaXk/easysubway#-1", "AquilaXk/easysubway#2705 ", "owner/repo/extra#1"]) {
    assert.throws(() => resolvePromotionIssueRef({ issueRef: invalid }), (error) => error instanceof ChainError && error.code === "CHAIN_ARGUMENTS", invalid);
    assert.throws(() => resolvePromotionIssueRef({ env: { PROMOTION_ISSUE_REF: invalid } }), (error) => error instanceof ChainError && error.code === "CHAIN_ENV_INVALID", invalid);
    assert.throws(() => parseChainCliArgs(["hub-gates", "--state", "/tmp/state.json", "--issue-ref", invalid]), (error) => error instanceof ChainError && error.code === "CHAIN_ARGUMENTS", invalid);
    await rejectsWith(hubGatesStage(world.context({ promotionIssueRef: invalid }), initialState()), "CHAIN_ARGUMENTS");
  }
});

test("buildContext readModeArgs는 gateRun.repository가 현재 모노레포(AquilaXk/easysubway)가 아니면 API 호출 전에 CHAIN_STATE_INVALID로 거부한다", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "chain-gate-repo-"));
  try {
    await mkdir(path.join(dir, "tools/datapack/release"), { recursive: true });
    await writeFile(path.join(dir, "tools/datapack/release/candidate-build-spec.json"), JSON.stringify({ releaseSequence: 195 }));
    await writeFile(path.join(dir, "tools/datapack/release/release-request.json"), JSON.stringify({
      gateRun: { repository: "AquilaXk/easysubway-data", runId: 46810647483 },
    }));
    let called = 0;
    const gh = {
      api: async () => { called += 1; return {}; },
      dispatch: async () => {},
      cancel: async () => {},
    };
    const ctx = await buildContext({ GH_TOKEN: "t" }, { repositoryRoot: dir, gh });
    await rejectsWith(ctx.readModeArgs({ candidateRunId: "7001", promotionRunId: "8002" }), "CHAIN_STATE_INVALID");
    assert.equal(called, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------- 배포 backend 이미지 해석·GitOps 런타임 갱신 ----------

const PRODUCER_IMAGE = (char) => `ghcr.io/aquilaxk/easysubway-backend@sha256:${char.repeat(64)}`;

function producerRun(id, sha) {
  return { id, head_sha: sha, head_branch: "main", status: "completed", conclusion: "success", event: "push", path: ".github/workflows/backend-release-artifacts.yml" };
}

function backendCiRun(id, sha, { status = "completed", conclusion = "success" } = {}) {
  return { id, head_sha: sha, head_branch: "main", status, conclusion, event: "push", path: ".github/workflows/backend-ci.yml" };
}

function securityScanRun(id, sha, { status = "completed", conclusion = "success" } = {}) {
  return { id, head_sha: sha, head_branch: "main", status, conclusion, event: "push", path: ".github/workflows/security-scan.yml" };
}

function resolverWorld({
  exactRuns = [], recentRuns = [], backendCiRuns = null, securityScanRuns = null, compares = {}, trees = {}, artifacts = {}, images = {}, truncated = new Set(),
} = {}) {
  const calls = [];
  const downloads = [];
  const gh = {
    async api(endpoint) {
      calls.push(endpoint);
      const [pathPart, query = ""] = endpoint.split("?");
      if (pathPart.endsWith("/actions/workflows/backend-release-artifacts.yml/runs")) {
        return { workflow_runs: query.includes("head_sha=") ? exactRuns : recentRuns };
      }
      if (pathPart.endsWith("/actions/workflows/backend-ci.yml/runs")) {
        const shaMatch = /head_sha=([a-f0-9]{40})/u.exec(query);
        const sha = shaMatch ? shaMatch[1] : "";
        if (backendCiRuns !== null) {
          return { workflow_runs: backendCiRuns[sha] ?? [] };
        }
        return { workflow_runs: sha ? [backendCiRun(900, sha)] : [] };
      }
      if (pathPart.endsWith("/actions/workflows/security-scan.yml/runs")) {
        const shaMatch = /head_sha=([a-f0-9]{40})/u.exec(query);
        const sha = shaMatch ? shaMatch[1] : "";
        if (securityScanRuns !== null) {
          return { workflow_runs: securityScanRuns[sha] ?? [] };
        }
        return { workflow_runs: sha ? [securityScanRun(950, sha)] : [] };
      }
      let match;
      if ((match = /^repos\/[^/]+\/[^/]+\/git\/trees\/([a-f0-9]+)$/u.exec(pathPart))) {
        return { tree: trees[match[1]] ?? [], truncated: truncated.has(match[1]) };
      }
      if ((match = /^repos\/[^/]+\/[^/]+\/compare\/([a-f0-9]+)\.\.\.([a-f0-9]+)$/u.exec(pathPart))) {
        return compares[`${match[1]}...${match[2]}`];
      }
      if ((match = /^repos\/[^/]+\/[^/]+\/actions\/runs\/(\d+)\/artifacts$/u.exec(pathPart))) {
        return artifacts[match[1]] ?? { total_count: 0, artifacts: [] };
      }
      throw new Error(`unexpected resolver api call: ${endpoint}`);
    },
    async downloadArtifact({ runId, name, dir }) {
      downloads.push({ runId, name });
      await writeFile(path.join(dir, "release-metadata.txt"), `image=${images[runId]}\n`, "utf8");
    },
  };
  const ctx = {
    gh,
    tokens: { data: "data-token", hub: "hub-token" },
    repositoryRoot: path.resolve(import.meta.dirname, "../.."),
  };
  return { ctx, calls, downloads };
}

function treeEntry(filePath, content) {
  return { path: filePath, type: "blob", sha: createHash("sha1").update(content).digest("hex") };
}

test("backend 이미지 해석: 같은 후보 커밋의 성공 producer가 있으면 기존 image_ref=sha-<후보> 경로를 쓴다", async () => {
  const { ctx, calls, downloads } = resolverWorld({ exactRuns: [producerRun(41, RC_SHA)] });
  const resolved = await resolveBackendImage(ctx, RC_SHA);
  assert.deepEqual(resolved, { kind: "commit", imageRef: `sha-${RC_SHA}`, producerRunId: 41 });
  assert.equal(downloads.length, 0);
  assert.ok(calls[0].includes(`head_sha=${RC_SHA}`));
});

test("backend 이미지 해석: 데이터 후보 커밋은 backend 빌드 입력이 같은 조상 producer의 artifact digest를 backend_image로 고정한다", async () => {
  const producerSha = "1".repeat(40);
  const backendTree = [treeEntry("backend/src/App.java", "app"), treeEntry("contracts/api/openapi.yaml", "api")];
  const artifact = (runId) => ({
    id: 9, name: `easysubway-backend-release-${runId}`, expired: false, workflow_run: { id: runId },
  });
  const { ctx, calls, downloads } = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(52, producerSha)],
    compares: { [`${producerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: producerSha } } },
    trees: { [producerSha]: backendTree, [RC_SHA]: [...backendTree, treeEntry("docs/notes.md", "ignore")] },
    artifacts: { 52: { total_count: 1, artifacts: [artifact(52)] } },
    images: { 52: PRODUCER_IMAGE("e") },
  });
  const resolved = await resolveBackendImage(ctx, RC_SHA);
  assert.deepEqual(resolved, { kind: "digest", image: PRODUCER_IMAGE("e"), producerRunId: 52 });
  assert.deepEqual(downloads, [{ runId: 52, name: "easysubway-backend-release-52" }]);
  assert.ok(calls.some((call) => call.includes(`/compare/${producerSha}...${RC_SHA}`)));
  assert.ok(calls.some((call) => call.includes(`/git/trees/${producerSha}?recursive=1`)));
  assert.ok(calls.some((call) => call.includes(`/git/trees/${RC_SHA}?recursive=1`)));
});

test("backend 이미지 해석: backend 트리가 다르거나 조상이 아닌 producer는 건너뛰고, 맞는 조상이 없거나 응답이 불량하면 fail-closed다", async () => {
  const newerSha = "2".repeat(40);
  const olderSha = "3".repeat(40);
  const rcTree = [treeEntry("backend/src/App.java", "current")];
  const artifact = (runId) => ({ id: 9, name: `easysubway-backend-release-${runId}`, expired: false, workflow_run: { id: runId } });
  const world = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(61, newerSha), producerRun(62, olderSha)],
    compares: {
      [`${newerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: newerSha } },
      [`${olderSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: olderSha } },
    },
    trees: {
      [RC_SHA]: rcTree,
      [newerSha]: [treeEntry("backend/src/App.java", "changed")],
      [olderSha]: rcTree,
    },
    artifacts: { 62: { total_count: 1, artifacts: [artifact(62)] } },
    images: { 62: PRODUCER_IMAGE("7") },
  });
  assert.deepEqual(await resolveBackendImage(world.ctx, RC_SHA), { kind: "digest", image: PRODUCER_IMAGE("7"), producerRunId: 62 });
  assert.ok(!world.calls.some((call) => call.includes("/actions/runs/61/artifacts")));

  const diverged = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(63, newerSha)],
    compares: { [`${newerSha}...${RC_SHA}`]: { status: "diverged", base_commit: { sha: newerSha } } },
  });
  await rejectsWith(resolveBackendImage(diverged.ctx, RC_SHA), "BACKEND_IMAGE_UNAVAILABLE");

  const noProducer = resolverWorld({ exactRuns: [], recentRuns: [] });
  await rejectsWith(resolveBackendImage(noProducer.ctx, RC_SHA), "BACKEND_IMAGE_UNAVAILABLE");

  const badCompare = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(64, newerSha)],
    compares: { [`${newerSha}...${RC_SHA}`]: { status: "ahead" } },
  });
  await rejectsWith(resolveBackendImage(badCompare.ctx, RC_SHA), "GITHUB_RESPONSE_INVALID");

  const truncated = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(65, newerSha)],
    compares: { [`${newerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: newerSha } } },
    trees: { [RC_SHA]: rcTree },
    truncated: new Set([newerSha]),
  });
  await rejectsWith(resolveBackendImage(truncated.ctx, RC_SHA), "GITHUB_RESPONSE_INVALID");

  const missingArtifact = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(66, newerSha)],
    compares: { [`${newerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: newerSha } } },
    trees: { [RC_SHA]: rcTree, [newerSha]: rcTree },
    artifacts: { 66: { total_count: 0, artifacts: [] } },
  });
  await rejectsWith(resolveBackendImage(missingArtifact.ctx, RC_SHA), "ARTIFACT_INVALID");

  const ambiguousArtifact = resolverWorld({
    exactRuns: [],
    recentRuns: [producerRun(67, newerSha)],
    compares: { [`${newerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: newerSha } } },
    trees: { [RC_SHA]: rcTree, [newerSha]: rcTree },
    artifacts: {
      67: {
        total_count: 2,
        artifacts: [
          { id: 1, name: "easysubway-backend-release-67", expired: false, workflow_run: { id: 67 } },
          { id: 2, name: "easysubway-backend-release-extra", expired: false, workflow_run: { id: 67 } },
        ],
      },
    },
  });
  await rejectsWith(resolveBackendImage(ambiguousArtifact.ctx, RC_SHA), "ARTIFACT_INVALID");
});

test("backend 이미지 해석: backend-ci.yml이 미통과·진행중·부재인 커밋은 exact·조상 producer 모두 fail-closed 거부한다", async () => {
  const producerSha = "1".repeat(40);
  const rcTree = [treeEntry("backend/src/App.java", "current")];
  const artifact = (runId) => ({ id: 9, name: `easysubway-backend-release-${runId}`, expired: false, workflow_run: { id: runId } });

  for (const [label, runs] of [
    ["missing", []],
    ["failed", [backendCiRun(91, RC_SHA, { status: "completed", conclusion: "failure" })]],
    ["in_progress", [backendCiRun(92, RC_SHA, { status: "in_progress", conclusion: null })]],
  ]) {
    const exactWorld = resolverWorld({
      exactRuns: [producerRun(41, RC_SHA)],
      backendCiRuns: { [RC_SHA]: runs },
    });
    await rejectsWith(resolveBackendImage(exactWorld.ctx, RC_SHA), "BACKEND_CI_UNVERIFIED", `exact ${label}`);
  }

  for (const [label, runs] of [
    ["missing", []],
    ["failed", [backendCiRun(93, producerSha, { status: "completed", conclusion: "failure" })]],
    ["in_progress", [backendCiRun(94, producerSha, { status: "in_progress", conclusion: null })]],
  ]) {
    const ancestorWorld = resolverWorld({
      exactRuns: [],
      recentRuns: [producerRun(52, producerSha)],
      backendCiRuns: { [producerSha]: runs },
      compares: { [`${producerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: producerSha } } },
      trees: { [producerSha]: rcTree, [RC_SHA]: rcTree },
      artifacts: { 52: { total_count: 1, artifacts: [artifact(52)] } },
      images: { 52: PRODUCER_IMAGE("e") },
    });
    await rejectsWith(resolveBackendImage(ancestorWorld.ctx, RC_SHA), "BACKEND_CI_UNVERIFIED", `ancestor ${label}`);
    assert.equal(ancestorWorld.downloads.length, 0, `ancestor ${label} must not download unverified artifact`);
  }
});

test("backend 이미지 해석: security-scan.yml이 미통과·진행중·부재인 커밋은 exact·조상 producer 모두 fail-closed 거부한다", async () => {
  const producerSha = "1".repeat(40);
  const rcTree = [treeEntry("backend/src/App.java", "current")];
  const artifact = (runId) => ({ id: 9, name: `easysubway-backend-release-${runId}`, expired: false, workflow_run: { id: runId } });

  for (const [label, runs] of [
    ["missing", []],
    ["failed", [securityScanRun(95, RC_SHA, { status: "completed", conclusion: "failure" })]],
    ["in_progress", [securityScanRun(96, RC_SHA, { status: "in_progress", conclusion: null })]],
  ]) {
    const exactWorld = resolverWorld({
      exactRuns: [producerRun(41, RC_SHA)],
      securityScanRuns: { [RC_SHA]: runs },
    });
    await rejectsWith(resolveBackendImage(exactWorld.ctx, RC_SHA), "SECURITY_SCAN_UNVERIFIED", `exact ${label}`);
  }

  for (const [label, runs] of [
    ["missing", []],
    ["failed", [securityScanRun(97, producerSha, { status: "completed", conclusion: "failure" })]],
    ["in_progress", [securityScanRun(98, producerSha, { status: "in_progress", conclusion: null })]],
  ]) {
    const ancestorWorld = resolverWorld({
      exactRuns: [],
      recentRuns: [producerRun(52, producerSha)],
      securityScanRuns: { [producerSha]: runs },
      compares: { [`${producerSha}...${RC_SHA}`]: { status: "ahead", base_commit: { sha: producerSha } } },
      trees: { [producerSha]: rcTree, [RC_SHA]: rcTree },
      artifacts: { 52: { total_count: 1, artifacts: [artifact(52)] } },
      images: { 52: PRODUCER_IMAGE("e") },
    });
    await rejectsWith(resolveBackendImage(ancestorWorld.ctx, RC_SHA), "SECURITY_SCAN_UNVERIFIED", `ancestor ${label}`);
    assert.equal(ancestorWorld.downloads.length, 0, `ancestor ${label} must not download unverified artifact`);
  }
});

test("배포: 데이터 후보의 조상 producer digest가 있으면 backend_image로 고정해 dispatch하고 불량 digest는 거부한다", async () => {
  const digestImage = PRODUCER_IMAGE("a");
  const world = deployWorld();
  const state = await deployStage(deployContext(world, {
    resolveBackendImage: async () => ({ kind: "digest", image: digestImage, producerRunId: 52 }),
  }), afterPublish());
  assert.equal(world.dispatches.length, 1);
  const [dispatched] = world.dispatches;
  assert.deepEqual(dispatched.inputs, {
    backend_image: digestImage,
    route_bundle_descriptor_url: `${SERVER_ROUTE_BASE}/server-route-bundle-publication-descriptors/v2/${DESCRIPTOR_SHA}.json`,
  });
  assert.equal(state.deploy.backendImage.kind, "digest");

  for (const bad of [null, {}, { kind: "digest", image: "ghcr.io/aquilaxk/easysubway-backend:main" }, { kind: "commit", imageRef: `sha-${"9".repeat(40)}` }]) {
    const invalid = deployWorld();
    await rejectsWith(deployStage(deployContext(invalid, { resolveBackendImage: async () => bad }), afterPublish()), "CHAIN_STATE_INVALID");
    assert.equal(invalid.dispatches.length, 0);
  }
});

test("GitOps 런타임 갱신: 배포 성공 뒤 gitops-runtime-refresh를 deploy_run_id로 dispatch하고 성공을 확인한다", async () => {
  const world = deployWorld();
  world.script(`${HUB}|gitops-runtime-refresh.yml`, () => ({}));
  const deployed = await deployStage(deployContext(world), afterPublish());
  const refreshed = await gitopsRefreshStage(world.context({}), deployed);
  const refreshDispatch = world.dispatches.find((dispatch) => dispatch.workflow === "gitops-runtime-refresh.yml");
  assert.ok(refreshDispatch, "GitOps refresh workflow was not dispatched");
  assert.deepEqual(refreshDispatch.inputs, { deploy_run_id: String(deployed.deploy.runId) });
  assert.equal(refreshDispatch.token, "hub-token");
  assert.equal(refreshed.gitops.refreshed, true);
  assert.ok(Number.isSafeInteger(refreshed.gitops.runId));

  const failedWorld = deployWorld();
  failedWorld.script(`${HUB}|gitops-runtime-refresh.yml`, () => ({ conclusion: "failure" }));
  await rejectsWith(gitopsRefreshStage(failedWorld.context({}), deployed), "GITOPS_REFRESH_FAILED");

  const missing = deployWorld();
  missing.script(`${HUB}|gitops-runtime-refresh.yml`, () => ({}));
  await rejectsWith(gitopsRefreshStage(missing.context({}), afterPublish()), "CHAIN_STATE_INVALID");
  assert.equal(missing.dispatches.length, 0);
});

