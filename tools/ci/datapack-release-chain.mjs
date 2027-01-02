#!/usr/bin/env node
// 데이터팩 RC 이후 체인(호환성 → 승격 → 발행 → 홈서버 배포 → GitOps 런타임 갱신 → 검증)의 판정과 실행(data#1084, #870).
// - 판정(artifact digest 검증, 발행 manifest 확인)은 순수 함수다. 배포 실패의 롤백은 홈서버 배포 스크립트(rollout undo)가 한다.
// - GitHub 호출은 주입 가능한 gh 객체({ api, dispatch, cancel, downloadArtifact })로만 한다. 테스트는 가짜 GitHub로 모든 분기를 고정한다.
// - 모든 단계는 fail-closed다: 알 수 없거나 어긋나면 추정하지 않고 ChainError(코드)로 멈춘다. 실패를 성공·옛 값으로 덮지 않는다.
// - 모노레포라 모든 dispatch는 워크플로의 GITHUB_TOKEN(actions: write, 행위자 github-actions[bot])으로 한다. 토큰은 로그·상태 파일에 남기지 않는다.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { readProductionPublishModeArgs } from "./plan-datapack-release-chain.mjs";
import { readResponseJsonWithLimit } from "../lib/bounded-http.mjs";
import {
  CANDIDATE_BOUND_PATHS,
  CANDIDATE_BOUND_PATHSPECS,
  CANDIDATE_BOUND_PREFIXES,
  isCandidateBoundPath,
} from "../datapack/lib/candidate-bound-paths.mjs";

export { CANDIDATE_BOUND_PATHS, CANDIDATE_BOUND_PATHSPECS, CANDIDATE_BOUND_PREFIXES, isCandidateBoundPath };

export const REPOSITORIES = Object.freeze({
  hub: "AquilaXk/easysubway",
  data: "AquilaXk/easysubway",
});
/** 체인이 같은 저장소 안에서 GITHUB_TOKEN으로 dispatch한 run의 행위자. 하위 run은 이 행위자의 것만 인정한다. */
export const CHAIN_DISPATCH_ACTOR = "github-actions[bot]";
export const DEFAULT_PROMOTION_ISSUE_REF = "AquilaXk/easysubway#2705";
export const PROMOTION_ISSUE_REF = DEFAULT_PROMOTION_ISSUE_REF;
export const RC_RUN_NAME = "Data Pack Release (release-candidate)";
export const PUBLISH_RUN_NAME = "Data Pack Release (production-publish)";
export const MIN_MANIFEST_REMAINING_SECONDS = 12 * 3600;
const ISSUE_REF_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9]\d*$/u;
const MAX_HUB_ATTEMPTS = 3;
const HOMESERVER_DEPLOY_WORKFLOW = "homeserver-deploy.yml";
const GITOPS_REFRESH_WORKFLOW = "gitops-runtime-refresh.yml";
const BACKEND_CI_WORKFLOW = "backend-ci.yml";
const SECURITY_SCAN_WORKFLOW = "security-scan.yml";
const BACKEND_PRODUCER_WORKFLOW = "backend-release-artifacts.yml";
const BACKEND_PRODUCER_WORKFLOW_PATH = `.github/workflows/${BACKEND_PRODUCER_WORKFLOW}`;
const BACKEND_IMAGE_PATTERN = /^ghcr\.io\/aquilaxk\/easysubway-backend@sha256:[a-f0-9]{64}$/u;

export class ChainError extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "ChainError";
    this.code = code;
    this.detail = detail;
  }
}

function fail(code, detail = "") {
  throw new ChainError(code, detail);
}

export function resolvePromotionIssueRef({ issueRef, env } = {}) {
  if (issueRef !== undefined) {
    if (typeof issueRef !== "string" || !ISSUE_REF_PATTERN.test(issueRef)) {
      fail("CHAIN_ARGUMENTS", "--issue-ref must match <owner/repo#number>");
    }
    return issueRef;
  }
  if (env?.PROMOTION_ISSUE_REF !== undefined) {
    if (typeof env.PROMOTION_ISSUE_REF !== "string" || !ISSUE_REF_PATTERN.test(env.PROMOTION_ISSUE_REF)) {
      fail("CHAIN_ENV_INVALID", "PROMOTION_ISSUE_REF");
    }
    return env.PROMOTION_ISSUE_REF;
  }
  return DEFAULT_PROMOTION_ISSUE_REF;
}

const NOT_STARTED = new Set(["queued", "waiting", "pending", "requested"]);
const SHA = /^[0-9a-f]{40}$/u;
const DECIMAL = /^[1-9]\d{0,19}$/u;
const DIGEST = /^sha256:([0-9a-f]{64})$/u;

// ---------- 순수 판정 ----------

export function requireReleaseArtifact(listing, { name, runId }) {
  const invalid = (detail) => fail("ARTIFACT_INVALID", `${name}: ${detail}`);
  if (!listing || !Number.isSafeInteger(listing.total_count) || !Array.isArray(listing.artifacts)
    || listing.total_count !== listing.artifacts.length || listing.artifacts.length !== 1) invalid("exactly one artifact is required");
  const [item] = listing.artifacts;
  if (item.name !== name) invalid("name mismatch");
  if (!Number.isSafeInteger(item.id) || item.id < 1) invalid("id is invalid");
  if (item.expired !== false) invalid("artifact is expired");
  if (Number(item.workflow_run?.id) !== Number(runId)) invalid("belongs to another run");
  const match = DIGEST.exec(typeof item.digest === "string" ? item.digest : "");
  if (!match) invalid("digest is missing or malformed");
  return { id: item.id, name: item.name, digest: item.digest, sha256: match[1] };
}

function requireState(state, ...paths) {
  for (const path of paths) {
    const value = path.split(".").reduce((node, key) => (node === null || typeof node !== "object" ? undefined : node[key]), state);
    if (value === undefined || value === null) fail("CHAIN_STATE_INVALID", `missing ${path}`);
  }
}

function requirePositive(value, label) {
  if (typeof value !== "string" && typeof value !== "number") fail("CHAIN_STATE_INVALID", label);
  if (!DECIMAL.test(String(value))) fail("CHAIN_STATE_INVALID", label);
  return String(value);
}

// ---------- GitHub 호출 ----------

// gh는 고정 경로의 실행 파일만 쓴다(PATH 탐색 없음). 토큰은 호출마다 명시적으로 넘기고 환경에는 HOME 외에 아무것도 상속하지 않는다.
const GH_EXECUTABLES = Object.freeze(["/usr/bin/gh", "/usr/local/bin/gh", "/opt/homebrew/bin/gh"]);

function ghExecutable() {
  const found = GH_EXECUTABLES.find((candidate) => existsSync(candidate));
  if (found === undefined) throw new ChainError("GH_NOT_FOUND", GH_EXECUTABLES.join(", "));
  return found;
}

function withoutTrailingSlashes(url) {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

function execGh(args, token) {
  if (typeof token !== "string" || token === "") return Promise.reject(new ChainError("TOKEN_MISSING", "a repository token is required"));
  return new Promise((resolve, reject) => {
    const child = spawn(ghExecutable(), args, {
      env: { HOME: process.env.HOME, GH_TOKEN: token, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new ChainError("GITHUB_CALL_FAILED", `gh ${args[0]} exited ${code}: ${Buffer.concat(err).toString("utf8").slice(0, 300)}`));
    });
  });
}

export function createGh() {
  return {
    async api(endpoint, { token }) {
      return JSON.parse(await execGh(["api", "--method", "GET", endpoint], token));
    },
    async dispatch({ repo, workflow, ref, inputs, token }) {
      const fields = Object.entries(inputs).flatMap(([key, value]) => ["-f", `${key}=${value}`]);
      await execGh(["workflow", "run", workflow, "--repo", repo, "--ref", ref, ...fields], token);
    },
    async cancel({ repo, runId, token }) {
      await execGh(["api", "--method", "POST", `repos/${repo}/actions/runs/${runId}/cancel`], token);
    },
    async downloadArtifact({ repo, runId, name, dir, token }) {
      await execGh(["run", "download", String(runId), "--repo", repo, "--name", name, "--dir", dir], token);
    },
  };
}

async function mainSha(ctx, repo, token) {
  const ref = await ctx.gh.api(`repos/${repo}/git/ref/heads/main`, { token });
  const sha = ref?.object?.sha;
  if (!SHA.test(sha ?? "")) fail("GITHUB_RESPONSE_INVALID", `main ref of ${repo}`);
  return sha;
}

function clockOf(ctx) {
  return { now: ctx.now, sleep: ctx.sleep };
}

const TREE_ENTRY_TYPES = new Set(["blob", "tree", "commit"]);

function normalizeExtraPaths(extraPaths) {
  if (extraPaths === undefined) return [];
  if (!Array.isArray(extraPaths)) fail("CHAIN_ARGUMENTS", "candidate bound extra paths must be an array");
  return extraPaths.map((value) => {
    if (typeof value !== "string" || value.length === 0 || path.isAbsolute(value) || value.includes("\\")
      || path.posix.normalize(value) !== value || value.split("/").includes("..")) {
      fail("CHAIN_ARGUMENTS", `invalid candidate bound path ${String(value)}`);
    }
    return value;
  });
}

// compare API의 files(최대 300개·rename·three-dot merge-base)에 의존하지 않고 두 커밋 트리의 경로 blob을 직접 비교한다.
// 트리가 잘렸으면(truncated) 추정하지 않고 실패한다.
async function treeEntries(ctx, sha, keep) {
  const tree = await ctx.gh.api(`repos/${REPOSITORIES.data}/git/trees/${sha}?recursive=1`, { token: ctx.tokens.data });
  if (!Array.isArray(tree?.tree) || tree.truncated !== false) fail("GITHUB_RESPONSE_INVALID", `tree ${sha}`);
  const entries = [];
  for (const entry of tree.tree) {
    if (!entry || typeof entry.path !== "string" || !SHA.test(entry.sha ?? "") || !TREE_ENTRY_TYPES.has(entry.type)) {
      fail("GITHUB_RESPONSE_INVALID", `tree ${sha}`);
    }
    if (keep(entry.path)) entries.push(`${entry.path}\0${entry.type}\0${entry.sha}`);
  }
  return entries.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

async function candidateBoundTree(ctx, sha, isBound) {
  return treeEntries(ctx, sha, isBound);
}

// ---------- 배포 backend 이미지 해석 ----------

// 순수 데이터 후보 커밋은 backend-release-artifacts의 push path에 걸리지 않아 같은 커밋의 소비자 run이 없다.
// 그때는 후보 커밋의 backend 빌드 입력 트리와 blob이 똑같은 가장 가까운 조상 커밋의 성공 producer artifact digest를
// 명시 backend_image로 고정한다. 같은 커밋의 producer가 있으면 기존처럼 image_ref=sha-<후보>를 쓴다.
async function listSuccessfulProducerRuns(ctx, query) {
  const response = await ctx.gh.api(
    `repos/${REPOSITORIES.data}/actions/workflows/${BACKEND_PRODUCER_WORKFLOW}/runs?branch=main&status=success&${query}`,
    { token: ctx.tokens.data },
  );
  if (!response || !Array.isArray(response.workflow_runs)) fail("GITHUB_RESPONSE_INVALID", "backend producer runs");
  return response.workflow_runs.map((run) => {
    if (!run || !Number.isSafeInteger(run.id) || run.id < 1 || !SHA.test(run.head_sha ?? "")
      || (run.status !== undefined && run.status !== null && run.status !== "completed")
      || run.conclusion !== "success" || run.head_branch !== "main") {
      fail("GITHUB_RESPONSE_INVALID", "backend producer run");
    }
    return run;
  });
}

async function hasSuccessfulMainWorkflowRun(ctx, workflow, sha, label) {
  const response = await ctx.gh.api(
    `repos/${REPOSITORIES.data}/actions/workflows/${workflow}/runs?branch=main&status=success&head_sha=${sha}&per_page=10`,
    { token: ctx.tokens.data },
  );
  if (!response || !Array.isArray(response.workflow_runs)) fail("GITHUB_RESPONSE_INVALID", label);
  return response.workflow_runs.some((run) => (
    run && Number.isSafeInteger(run.id) && run.id >= 1
    && run.head_sha === sha
    && run.head_branch === "main"
    && (run.status === undefined || run.status === null || run.status === "completed")
    && run.conclusion === "success"
  ));
}

async function requireVerifiedProducerCommit(ctx, sha, scopeLabel) {
  if (!(await hasSuccessfulMainWorkflowRun(ctx, BACKEND_CI_WORKFLOW, sha, "backend ci runs"))) {
    fail("BACKEND_CI_UNVERIFIED", `backend-ci.yml has not completed with success on main for ${scopeLabel} ${sha}`);
  }
  if (!(await hasSuccessfulMainWorkflowRun(ctx, SECURITY_SCAN_WORKFLOW, sha, "security scan runs"))) {
    fail("SECURITY_SCAN_UNVERIFIED", `security-scan.yml has not completed with success on main for ${scopeLabel} ${sha}`);
  }
}

// producer workflow의 push.paths를 단일 정본으로 읽어 빌드 입력 경로 matcher를 만든다(경로 목록을 코드에 중복하지 않는다).
function compileProducerPathPattern(pattern) {
  if (typeof pattern !== "string" || pattern.length === 0 || pattern.startsWith("/")
    || pattern.includes("\\") || pattern.split("/").includes("..") || /[!{}\[\]]/u.test(pattern)) {
    fail("GITHUB_RESPONSE_INVALID", `backend producer path pattern ${String(pattern)}`);
  }
  let source = "^";
  for (let index = 0; index < pattern.length;) {
    if (pattern.startsWith("**/", index)) {
      source += "(?:.*/)?";
      index += 3;
    } else if (pattern.startsWith("**", index)) {
      source += ".*";
      index += 2;
    } else if (pattern[index] === "*") {
      source += "[^/]*";
      index += 1;
    } else if (pattern[index] === "?") {
      source += "[^/]";
      index += 1;
    } else {
      source += pattern[index].replace(/[.+^${}()|[\]\\]/gu, "\\$&");
      index += 1;
    }
  }
  return new RegExp(`${source}$`, "u");
}

export function parseProducerPushPaths(source) {
  if (typeof source !== "string") fail("GITHUB_RESPONSE_INVALID", "backend producer workflow source");
  const lines = source.replace(/^[ \t]*#.*$/gmu, "").split("\n");
  const onIndex = lines.findIndex((line) => line.trimEnd() === "on:");
  if (onIndex === -1) fail("GITHUB_RESPONSE_INVALID", "backend producer workflow on:");
  let pushIndex = -1;
  for (let index = onIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^[A-Za-z0-9_-]+:/u.test(line)) break;
    if (line.trimEnd() === "  push:") {
      pushIndex = index;
      break;
    }
  }
  if (pushIndex === -1) fail("GITHUB_RESPONSE_INVALID", "backend producer workflow push trigger");
  let pathsIndex = -1;
  for (let index = pushIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^  [A-Za-z0-9_-]+:/u.test(line)) break;
    if (line.trimEnd() === "    paths:") {
      pathsIndex = index;
      break;
    }
  }
  if (pathsIndex === -1) fail("GITHUB_RESPONSE_INVALID", "backend producer workflow push paths");
  const patterns = [];
  for (let index = pathsIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === "") continue;
    if (/^ {0,4}[A-Za-z0-9_-]+:/u.test(line)) break;
    const match = /^      -\s+(.+)$/u.exec(line);
    if (!match) fail("GITHUB_RESPONSE_INVALID", `backend producer push path line: ${line.trim()}`);
    let value = match[1].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    patterns.push(value);
  }
  if (patterns.length === 0) fail("GITHUB_RESPONSE_INVALID", "backend producer workflow push paths are empty");
  return patterns;
}

async function backendBuildMatcher(ctx) {
  const repositoryRoot = ctx.repositoryRoot ?? process.cwd();
  let source;
  try {
    source = await readFile(path.join(repositoryRoot, BACKEND_PRODUCER_WORKFLOW_PATH), "utf8");
  } catch {
    fail("CHAIN_ENV_INVALID", `cannot read ${BACKEND_PRODUCER_WORKFLOW_PATH}`);
  }
  const matchers = parseProducerPushPaths(source).map(compileProducerPathPattern);
  return (filePath) => matchers.some((matcher) => matcher.test(filePath));
}

async function findUniqueFile(root, fileName) {
  const found = [];
  const visit = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(target);
      else if (entry.isFile() && entry.name === fileName) found.push(target);
    }
  };
  await visit(root);
  if (found.length !== 1) fail("ARTIFACT_INVALID", `expected exactly one ${fileName} in the backend producer artifact`);
  return found[0];
}

async function producerImageDigest(ctx, runId) {
  const listing = await ctx.gh.api(`repos/${REPOSITORIES.data}/actions/runs/${runId}/artifacts?per_page=100`, { token: ctx.tokens.data });
  if (!listing || !Number.isSafeInteger(listing.total_count) || !Array.isArray(listing.artifacts)
    || listing.total_count !== listing.artifacts.length) {
    fail("ARTIFACT_INVALID", `backend producer run ${runId} artifact listing`);
  }
  const matches = listing.artifacts.filter((art) => art && art.expired === false
    && typeof art.name === "string" && art.name.startsWith("easysubway-backend-release-"));
  if (matches.length !== 1) fail("ARTIFACT_INVALID", `backend producer run ${runId} must have exactly one release artifact`);
  const [artifact] = matches;
  if (artifact.workflow_run && Number(artifact.workflow_run.id) !== Number(runId)) {
    fail("ARTIFACT_INVALID", "backend release artifact belongs to another run");
  }
  const dir = await mkdtemp(path.join(tmpdir(), "chain-backend-release-"));
  try {
    await ctx.gh.downloadArtifact({ repo: REPOSITORIES.data, runId, name: artifact.name, dir, token: ctx.tokens.data });
    const metadataPath = await findUniqueFile(dir, "release-metadata.txt");
    const metadata = await readFile(metadataPath, "utf8");
    const images = [...metadata.matchAll(/^image=(ghcr\.io\/aquilaxk\/easysubway-backend@sha256:[a-f0-9]{64})$/gmu)].map((match) => match[1]);
    if (images.length !== 1) fail("ARTIFACT_INVALID", "backend release metadata must contain exactly one image digest");
    return images[0];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function resolveBackendImage(ctx, rcSha) {
  if (!SHA.test(rcSha ?? "")) fail("CHAIN_STATE_INVALID", "release candidate sha is invalid");
  const exactRuns = await listSuccessfulProducerRuns(ctx, `head_sha=${rcSha}&per_page=5`);
  const exact = exactRuns.find((run) => run.head_sha === rcSha);
  if (exact) {
    await requireVerifiedProducerCommit(ctx, rcSha, "candidate");
    return { kind: "commit", imageRef: `sha-${rcSha}`, producerRunId: exact.id };
  }
  const recent = await listSuccessfulProducerRuns(ctx, "per_page=30");
  const seen = new Set();
  let rcTree;
  let isBackendBuildPath;
  for (const run of recent) {
    const producerSha = run.head_sha;
    if (seen.has(producerSha)) continue;
    seen.add(producerSha);
    if (producerSha === rcSha) {
      await requireVerifiedProducerCommit(ctx, rcSha, "candidate");
      return { kind: "commit", imageRef: `sha-${rcSha}`, producerRunId: run.id };
    }
    const compare = await ctx.gh.api(`repos/${REPOSITORIES.data}/compare/${producerSha}...${rcSha}`, { token: ctx.tokens.data });
    if (!compare || compare.base_commit?.sha !== producerSha) {
      fail("GITHUB_RESPONSE_INVALID", `compare ${producerSha}...${rcSha}`);
    }
    if (compare.status !== "ahead" && compare.status !== "identical") continue;
    isBackendBuildPath ??= await backendBuildMatcher(ctx);
    rcTree ??= await treeEntries(ctx, rcSha, isBackendBuildPath);
    const producerTree = await treeEntries(ctx, producerSha, isBackendBuildPath);
    if (producerTree.length !== rcTree.length || producerTree.some((entry, index) => entry !== rcTree[index])) continue;
    await requireVerifiedProducerCommit(ctx, producerSha, "matching producer");
    const image = await producerImageDigest(ctx, run.id);
    return { kind: "digest", image, producerRunId: run.id };
  }
  fail("BACKEND_IMAGE_UNAVAILABLE", `no successful backend image producer run matches candidate ${rcSha}`);
}

export async function candidateFilesUnchanged(ctx, { from, to, extraPaths } = {}) {
  if (!SHA.test(from ?? "") || !SHA.test(to ?? "")) fail("CHAIN_STATE_INVALID", "candidate compare shas are invalid");
  if (from === to) return true;
  const extras = new Set(normalizeExtraPaths(extraPaths));
  const isBound = (filename) => isCandidateBoundPath(filename) || extras.has(filename);
  const [left, right] = await Promise.all([candidateBoundTree(ctx, from, isBound), candidateBoundTree(ctx, to, isBound)]);
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

// 같은 workflow의 기존 run id를 기준선으로 잡고, dispatch 뒤에 새로 생긴 run 중 조건에 맞는 것이 정확히 하나일 때만 그 run으로 본다.
async function dispatchAndFind(ctx, { repo, workflow, inputs, token, match }) {
  const listPath = `repos/${repo}/actions/workflows/${workflow}/runs?event=workflow_dispatch&branch=main&per_page=50`;
  const before = new Set(((await ctx.gh.api(listPath, { token })).workflow_runs ?? []).map((run) => run.id));
  await ctx.gh.dispatch({ repo, workflow, ref: "main", inputs, token });
  const clock = clockOf(ctx);
  const deadline = clock.now() + ctx.timeouts.discover;
  for (;;) {
    const created = ((await ctx.gh.api(listPath, { token })).workflow_runs ?? [])
      .filter((run) => !before.has(run.id) && run.event === "workflow_dispatch" && run.head_branch === "main" && match(run));
    if (created.length === 1) return created[0];
    if (created.length > 1) fail("RUN_AMBIGUOUS", `${workflow}: ${created.map((run) => run.id).join(",")}`);
    if (clock.now() >= deadline) fail("RUN_NOT_FOUND", `${repo} ${workflow}`);
    await clock.sleep(ctx.pollMs);
  }
}

async function waitForRun(ctx, { repo, runId, token, timeoutMs }) {
  const clock = clockOf(ctx);
  const deadline = clock.now() + timeoutMs;
  for (;;) {
    const run = await ctx.gh.api(`repos/${repo}/actions/runs/${runId}`, { token });
    if (run?.status === "completed") return run;
    if (clock.now() >= deadline) {
      const detail = `${repo} run ${runId} did not finish in ${Math.round(timeoutMs / 1000)}s`;
      // 시작하지 못한 run(러너 없음 등)은 나중에 갑자기 실행되지 않도록 취소한다. 이미 실행 중인 run(트래픽 전환 중인 DEPLOY 등)은 건드리지 않는다.
      if (NOT_STARTED.has(run?.status)) {
        await ctx.gh.cancel({ repo, runId, token });
        fail("RUN_TIMEOUT", `${detail}; it never started (${run.status}) and was cancelled`);
      }
      fail("RUN_TIMEOUT", `${detail}; it is still running and was left as is`);
    }
    await clock.sleep(ctx.pollMs);
  }
}

const dispatchedByChain = (run) => run.triggering_actor?.login === CHAIN_DISPATCH_ACTOR;

// ---------- 단계: hub 호환성 → 승격 ----------

export async function hubGatesStage(ctx, state) {
  requireState(state, "rc.runId", "rc.sha");
  const candidateRunId = requirePositive(state.rc.runId, "rc.runId");
  const issueRef = resolvePromotionIssueRef({ issueRef: ctx.promotionIssueRef });
  const token = ctx.tokens.hub;
  for (let attempt = 1; attempt <= MAX_HUB_ATTEMPTS; attempt += 1) {
    const compatRun = await dispatchAndFind(ctx, {
      repo: REPOSITORIES.hub, workflow: "release-artifacts.yml", token,
      inputs: { android_rc_signing_mode: "ci-self-signed", play_upload: "none", datapack_candidate_run_id: candidateRunId },
      match: dispatchedByChain,
    });
    const compat = await waitForRun(ctx, { repo: REPOSITORIES.hub, runId: compatRun.id, token, timeoutMs: ctx.timeouts.compat });
    // 취소(다른 dispatch·수동 취소)는 재시도하고, 실제 실패는 재시도하지 않는다.
    if (compat.conclusion === "cancelled") continue;
    if (compat.conclusion !== "success") fail("COMPAT_FAILED", `hub compatibility run ${compat.id} concluded ${String(compat.conclusion)}`);
    const compatName = `easysubway-datapack-compatibility-${compat.id}`;
    requireReleaseArtifact(
      await ctx.gh.api(`repos/${REPOSITORIES.hub}/actions/runs/${compat.id}/artifacts?name=${compatName}&per_page=100`, { token }),
      { name: compatName, runId: compat.id },
    );
    // 승격 run의 GITHUB_SHA는 dispatch 시점의 hub main이다. 호환성 증거와 같은 SHA여야 하므로 이동했으면 처음부터 다시 한다.
    if (compat.head_sha !== await mainSha(ctx, REPOSITORIES.hub, token)) continue;
    const promotionRun = await dispatchAndFind(ctx, {
      repo: REPOSITORIES.hub, workflow: "datapack-promotion.yml", token,
      inputs: {
        candidateRunId,
        compatibilityEvidenceRunId: String(compat.id),
        compatibilityEvidenceArtifactName: compatName,
        issueRef,
      },
      match: dispatchedByChain,
    });
    const promotion = await waitForRun(ctx, { repo: REPOSITORIES.hub, runId: promotionRun.id, token, timeoutMs: ctx.timeouts.promotion });
    if (promotion.conclusion === "success") {
      const promotionName = `easysubway-datapack-promotion-${promotion.id}`;
      requireReleaseArtifact(
        await ctx.gh.api(`repos/${REPOSITORIES.hub}/actions/runs/${promotion.id}/artifacts?name=${promotionName}&per_page=100`, { token }),
        { name: promotionName, runId: promotion.id },
      );
      return {
        ...state,
        hub: { compatRunId: compat.id, promotionRunId: promotion.id, hubSha: compat.head_sha, attempts: attempt },
      };
    }
    if (promotion.head_sha !== compat.head_sha) continue;
    fail("PROMOTION_FAILED", `hub promotion run ${promotion.id} concluded ${String(promotion.conclusion)}`);
  }
  return fail("HUB_GATES_RETRY_EXHAUSTED", `hub gates did not settle in ${MAX_HUB_ATTEMPTS} attempts`);
}

// ---------- 단계: data production 발행 ----------

export async function publishStage(ctx, state) {
  requireState(state, "rc.runId", "rc.sha", "hub.promotionRunId");
  const token = ctx.tokens.data;
  const candidateRunId = requirePositive(state.rc.runId, "rc.runId");
  const promotionRunId = requirePositive(state.hub.promotionRunId, "hub.promotionRunId");
  const modeArgs = await ctx.readModeArgs({ candidateRunId, promotionRunId });
  if (modeArgs?.candidateRunId !== candidateRunId || modeArgs?.promotionRunId !== promotionRunId) {
    fail("CHAIN_STATE_INVALID", "modeArgs do not carry the candidate and promotion run ids");
  }
  const extraPaths = [modeArgs.buildSpecPath, modeArgs.releaseRequestPath, modeArgs.androidEvidencePath, modeArgs.strictRouteRegressionPath]
    .filter((value) => typeof value === "string" && value.length > 0);
  const currentMainSha = await mainSha(ctx, REPOSITORIES.data, token);
  if (currentMainSha !== state.rc.sha
    && !(await candidateFilesUnchanged(ctx, { from: state.rc.sha, to: currentMainSha, extraPaths }))) {
    fail("CHAIN_MAIN_MOVED", `data main is no longer the release candidate commit ${state.rc.sha} and candidate files changed (main=${currentMainSha})`);
  }
  const publishRun = await dispatchAndFind(ctx, {
    repo: REPOSITORIES.data, workflow: "datapack-release.yml", token,
    inputs: { mode: "production-publish", targetChannel: "production", modeArgs: JSON.stringify(modeArgs) },
    match: (run) => run.display_title === PUBLISH_RUN_NAME && dispatchedByChain(run),
  });
  if (publishRun.head_sha !== state.rc.sha
    && !(await candidateFilesUnchanged(ctx, { from: state.rc.sha, to: publishRun.head_sha, extraPaths }))) {
    // 후보 파일이 바뀐 main으로 발행되려는 run은 즉시 취소한다.
    await ctx.gh.cancel({ repo: REPOSITORIES.data, runId: publishRun.id, token });
    fail("CHAIN_MAIN_MOVED", `publish run ${publishRun.id} built ${publishRun.head_sha}, not the verified ${state.rc.sha} and candidate files changed; the run was cancelled`);
  }
  const done = await waitForRun(ctx, { repo: REPOSITORIES.data, runId: publishRun.id, token, timeoutMs: ctx.timeouts.publish });
  if (done.conclusion !== "success") fail("PUBLISH_FAILED", `production-publish run ${done.id} concluded ${String(done.conclusion)}`);
  const finalName = `easysubway-datapacks-${done.head_sha}`;
  const finalArtifact = requireReleaseArtifact(
    await ctx.gh.api(`repos/${REPOSITORIES.data}/actions/runs/${done.id}/artifacts?name=${finalName}&per_page=100`, { token }),
    { name: finalName, runId: done.id },
  );
  const manifest = await checkPublishedManifest(ctx, ctx.expectedSequence);
  return {
    ...state,
    publish: { runId: done.id, sha: done.head_sha, releaseSequence: manifest.releaseSequence, expiresAt: manifest.expiresAt, finalArtifact },
  };
}

async function checkPublishedManifest(ctx, expectedSequence) {
  let manifest;
  try {
    manifest = await ctx.fetchJson(ctx.manifestUrl);
  } catch (error) {
    fail("PUBLISH_MANIFEST_MISMATCH", `the public manifest could not be read: ${error.message}`);
  }
  if (!Number.isSafeInteger(manifest?.releaseSequence) || manifest.releaseSequence !== expectedSequence) {
    fail("PUBLISH_MANIFEST_MISMATCH", `public releaseSequence ${String(manifest?.releaseSequence)} is not the published ${String(expectedSequence)}`);
  }
  const expiresAt = Date.parse(manifest.expiresAt);
  if (!Number.isFinite(expiresAt)) fail("PUBLISH_MANIFEST_MISMATCH", "public manifest has no valid expiresAt");
  const minimum = (ctx.minManifestRemainingSeconds ?? MIN_MANIFEST_REMAINING_SECONDS) * 1000;
  if (expiresAt - ctx.now() < minimum) {
    fail("PUBLISH_MANIFEST_EXPIRING", `public manifest expires at ${manifest.expiresAt}, less than ${minimum / 3_600_000}h from now`);
  }
  return { releaseSequence: manifest.releaseSequence, expiresAt: manifest.expiresAt };
}

// ---------- 단계: 홈서버 배포 ----------

const DESCRIPTOR_SHA256 = /^[0-9a-f]{64}$/u;

// 배포는 방금 발행한 라우트 번들 디스크립터를 명시적으로 고정해 넘긴다. backend 이미지는 홈서버 배포 워크플로가 같은 main 커밋의
// 생산자 run에서 digest로 해석한다(비어 있으면 fail-closed). 실패하면 배포 스크립트가 직전 리비전으로 되돌린다.
// NO_CHANGE_VALID 발행은 새 디스크립터를 만들지 않으므로, 이때는 디스크립터 URL 없이 배포해 홈서버의 활성 디스크립터를 재사용한다.
export async function deployStage(ctx, state) {
  requireState(state, "rc.sha", "publish.runId", "publish.releaseSequence");
  if (!SHA.test(state.rc.sha)) fail("CHAIN_STATE_INVALID", "release candidate sha is invalid");
  const backendImage = ctx.resolveBackendImage
    ? await ctx.resolveBackendImage(state.rc.sha)
    : { kind: "commit", imageRef: `sha-${state.rc.sha}` };
  // 배포 backend 이미지도 발행한 후보 커밋(또는 backend 입력이 같은 조상 커밋)의 불변 digest로 고정한다.
  // main이 발행 뒤 움직여도 다른 커밋의 이미지를 배포하지 않는다.
  const inputs = {};
  if (backendImage?.kind === "commit") {
    if (backendImage.imageRef !== `sha-${state.rc.sha}`) fail("CHAIN_STATE_INVALID", "backend image ref is invalid");
    inputs.image_ref = backendImage.imageRef;
  } else if (backendImage?.kind === "digest") {
    if (!BACKEND_IMAGE_PATTERN.test(backendImage.image ?? "")) fail("CHAIN_STATE_INVALID", "backend image digest is invalid");
    inputs.backend_image = backendImage.image;
  } else {
    fail("CHAIN_STATE_INVALID", "backend image resolution is invalid");
  }
  const descriptorSha256 = await ctx.readPublishedDescriptorSha();
  const noChange = descriptorSha256 === null;
  let descriptorUrl = null;
  if (!noChange) {
    if (!DESCRIPTOR_SHA256.test(descriptorSha256 ?? "")) fail("CHAIN_STATE_INVALID", "published descriptor sha256 is invalid");
    descriptorUrl = `${ctx.serverRoutePublicBaseUrl}/server-route-bundle-publication-descriptors/v2/${descriptorSha256}.json`;
    inputs.route_bundle_descriptor_url = descriptorUrl;
  }
  const token = ctx.tokens.data;
  const run = await dispatchAndFind(ctx, {
    repo: REPOSITORIES.data, workflow: HOMESERVER_DEPLOY_WORKFLOW, token,
    inputs,
    match: dispatchedByChain,
  });
  const finished = await waitForRun(ctx, { repo: REPOSITORIES.data, runId: run.id, token, timeoutMs: ctx.timeouts.deploy });
  if (finished.conclusion !== "success") fail("DEPLOY_FAILED", `home server deploy run ${finished.id} concluded ${String(finished.conclusion)}`);
  return {
    ...state,
    deploy: { runId: finished.id, descriptorSha256, descriptorUrl, persistedDescriptorReused: noChange, backendImage, deployed: true },
  };
}

// ---------- 단계: GitOps 런타임 갱신 ----------

// 성공한 홈서버 배포가 올린 공개 런타임 artifact를 GitOps 매니페스트에 반영한다.
// 별도 workflow(자체 contents 권한 없음)가 검증·커밋·push를 맡고, 이 단계는 그 run이 성공했는지만 확인한다.
export async function gitopsRefreshStage(ctx, state) {
  requireState(state, "deploy.runId");
  if (state.deploy.deployed !== true) fail("CHAIN_STATE_INVALID", "deploy stage is not complete");
  const deployRunId = requirePositive(state.deploy.runId, "deploy.runId");
  const token = ctx.tokens.hub;
  const run = await dispatchAndFind(ctx, {
    repo: REPOSITORIES.hub, workflow: GITOPS_REFRESH_WORKFLOW, token,
    inputs: { deploy_run_id: deployRunId },
    match: dispatchedByChain,
  });
  const finished = await waitForRun(ctx, {
    repo: REPOSITORIES.hub, runId: run.id, token, timeoutMs: ctx.timeouts.gitops ?? 15 * 60_000,
  });
  if (finished.conclusion !== "success") {
    fail("GITOPS_REFRESH_FAILED", `GitOps runtime refresh run ${finished.id} concluded ${String(finished.conclusion)}`);
  }
  return { ...state, gitops: { runId: finished.id, refreshed: true } };
}

// ---------- 단계: 검증 ----------

async function checkReadiness(ctx, { code }) {
  const url = `${ctx.apiBaseUrl}/actuator/health/readiness`;
  for (let check = 1; check <= ctx.readinessChecks; check += 1) {
    let status;
    try {
      status = (await ctx.fetchStatus(url)).status;
    } catch (error) {
      fail(code, `readiness request ${check} failed: ${error.message}`);
    }
    if (status !== 200) fail(code, `readiness request ${check} returned ${String(status)}`);
    if (check < ctx.readinessChecks) await ctx.sleep(ctx.readinessIntervalMs);
  }
}

export async function verifyStage(ctx, state) {
  requireState(state, "publish.releaseSequence");
  await checkReadiness(ctx, { code: "VERIFY_READINESS_FAILED" });
  let manifest;
  try {
    manifest = await ctx.fetchJson(ctx.manifestUrl);
  } catch (error) {
    fail("VERIFY_MANIFEST_MISMATCH", `the public manifest could not be read: ${error.message}`);
  }
  if (!Number.isSafeInteger(manifest?.releaseSequence) || manifest.releaseSequence !== state.publish.releaseSequence) {
    fail("VERIFY_MANIFEST_MISMATCH", `public releaseSequence ${String(manifest?.releaseSequence)} is not the published ${state.publish.releaseSequence}`);
  }
  const expiresAt = Date.parse(manifest.expiresAt);
  if (!Number.isFinite(expiresAt)) fail("VERIFY_MANIFEST_MISMATCH", "public manifest has no valid expiresAt");
  const minimum = (ctx.minManifestRemainingSeconds ?? MIN_MANIFEST_REMAINING_SECONDS) * 1000;
  if (expiresAt - ctx.now() < minimum) fail("VERIFY_MANIFEST_EXPIRING", `public manifest expires at ${manifest.expiresAt}`);
  return {
    ...state,
    verify: { ok: true, releaseSequence: manifest.releaseSequence, expiresAt: manifest.expiresAt, checkedAt: new Date(ctx.now()).toISOString() },
  };
}

// ---------- CLI ----------

function requiredEnv(env, name, pattern) {
  const value = env[name];
  if (typeof value !== "string" || (pattern && !pattern.test(value))) fail("CHAIN_ENV_INVALID", name);
  return value;
}

async function fetchJsonOrThrow(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return readResponseJsonWithLimit(response, { label: "datapack release chain response" });
}

async function fetchStatusOnly(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  return { status: response.status };
}

export async function buildContext(env, { repositoryRoot, gh = createGh(), issueRef } = {}) {
  const tokens = {
    data: env.GH_TOKEN, hub: env.GH_TOKEN,
  };
  const publicBase = (name) => withoutTrailingSlashes(requiredEnv(env, name, /^https:\/\/[^\s/]+(\/[^\s?#]*)?$/u));
  const promotionIssueRef = resolvePromotionIssueRef({ issueRef, env });
  const context = {
    gh, tokens, now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), pollMs: 10_000,
    timeouts: { compat: 30 * 60_000, promotion: 30 * 60_000, publish: 30 * 60_000, deploy: 30 * 60_000, gitops: 15 * 60_000, discover: 120_000 },
    readinessChecks: 3, readinessIntervalMs: 30_000,
    fetchJson: fetchJsonOrThrow, fetchStatus: fetchStatusOnly,
    apiBaseUrl: env.CHAIN_API_BASE_URL ? publicBase("CHAIN_API_BASE_URL") : undefined,
    manifestUrl: env.CHAIN_DATAPACK_BASE_URL ? `${publicBase("CHAIN_DATAPACK_BASE_URL")}/catalog/current.json` : undefined,
    serverRoutePublicBaseUrl: env.CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL ? publicBase("CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL") : undefined,
    promotionIssueRef,
    repositoryRoot,
  };
  // 발행 run의 FINAL artifact에 담긴 디스크립터에서 sha256을 읽는다(워크플로가 PUBLISHED_DESCRIPTOR_FILE로 내려받아 둔다).
  // NO_CHANGE_VALID 발행은 새 디스크립터가 없으므로 null을 반환해 배포가 홈서버의 활성 디스크립터를 재사용하게 한다.
  const noChangeRelease = env.PUBLISHED_RELEASE_NO_CHANGE === "true";
  context.readPublishedDescriptorSha = async () => {
    if (noChangeRelease) {
      if (env.PUBLISHED_DESCRIPTOR_FILE) fail("CHAIN_ENV_INVALID", "PUBLISHED_RELEASE_NO_CHANGE and PUBLISHED_DESCRIPTOR_FILE");
      return null;
    }
    if (!env.PUBLISHED_DESCRIPTOR_FILE) fail("CHAIN_ENV_INVALID", "PUBLISHED_DESCRIPTOR_FILE");
    const descriptor = JSON.parse(await readFile(env.PUBLISHED_DESCRIPTOR_FILE, "utf8"));
    return descriptor?.descriptorSha256;
  };
  context.resolveBackendImage = (rcSha) => resolveBackendImage(context, rcSha);
  context.readModeArgs = async ({ candidateRunId, promotionRunId }) => {
    const request = JSON.parse(await readFile(`${repositoryRoot}/tools/datapack/release/release-request.json`, "utf8"));
    let gateRunRecord;
    if (request.gateRun !== undefined) {
      if (request.gateRun?.repository !== REPOSITORIES.data) {
        fail("CHAIN_STATE_INVALID", `release request gateRun repository ${String(request.gateRun?.repository)} does not match ${REPOSITORIES.data}`);
      }
      const gateRunId = String(request.gateRun?.runId);
      if (!DECIMAL.test(gateRunId)) fail("CHAIN_STATE_INVALID", "release request gateRun runId is invalid");
      gateRunRecord = await gh.api(`repos/${REPOSITORIES.data}/actions/runs/${gateRunId}`, { token: tokens.data });
    }
    return readProductionPublishModeArgs({ repositoryRoot, gateRunRecord, candidateRunId, promotionRunId });
  };
  const buildSpec = JSON.parse(await readFile(`${repositoryRoot}/tools/datapack/release/candidate-build-spec.json`, "utf8"));
  context.expectedSequence = buildSpec.releaseSequence;
  return context;
}

async function summary(env, lines) {
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

const STAGES = Object.freeze({
  "hub-gates": hubGatesStage,
  publish: publishStage,
  deploy: deployStage,
  "gitops-refresh": gitopsRefreshStage,
  verify: verifyStage,
});

// 단계별로 꼭 필요한 공개 URL. 비어 있으면 검증을 건너뛰지 않고 환경 오류로 멈춘다.
const REQUIRED_CONTEXT = Object.freeze({ publish: ["manifestUrl"], deploy: ["serverRoutePublicBaseUrl"], verify: ["apiBaseUrl", "manifestUrl"] });

// 배포·검증에 필요한 공개 URL은 발행 전에 확인한다. 발행 뒤에야 설정 오류를 알면 배포도 검증도 못 한 채 새 release가 남는다.
function requirePlanContext(context) {
  for (const key of ["apiBaseUrl", "manifestUrl", "serverRoutePublicBaseUrl"]) {
    if (!context[key]) fail("CHAIN_ENV_INVALID", `plan requires ${key} (CHAIN_API_BASE_URL, CHAIN_DATAPACK_BASE_URL and CHAIN_SERVER_ROUTE_PUBLIC_BASE_URL) before any publish`);
  }
}

export function parseChainCliArgs(argv) {
  const [stage, ...rest] = argv;
  if (typeof stage !== "string" || stage === "" || rest.length === 0 || rest.length % 2 !== 0) {
    fail("CHAIN_ARGUMENTS", "usage: datapack-release-chain.mjs <stage> --state <file> [--issue-ref <owner/repo#number>]");
  }
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const value = rest[index + 1];
    if ((flag !== "--state" && flag !== "--issue-ref") || options[flag] !== undefined || typeof value !== "string" || value === "") {
      fail("CHAIN_ARGUMENTS", "usage: datapack-release-chain.mjs <stage> --state <file> [--issue-ref <owner/repo#number>]");
    }
    options[flag] = value;
  }
  if (!options["--state"]) {
    fail("CHAIN_ARGUMENTS", "usage: datapack-release-chain.mjs <stage> --state <file> [--issue-ref <owner/repo#number>]");
  }
  if (options["--issue-ref"] !== undefined) {
    resolvePromotionIssueRef({ issueRef: options["--issue-ref"] });
  }
  return { stage, statePath: options["--state"], issueRef: options["--issue-ref"] };
}

async function persistPlanAnomaly(statePath, env, { runId, sha, code, detail }) {
  const failedState = {
    schemaVersion: 1,
    rc: { runId, sha },
    startedAt: new Date().toISOString(),
    anomaly: { stage: "plan", code, detail },
  };
  await writeFile(statePath, `${JSON.stringify(failedState, null, 2)}\n`);
  await summary(env, [`- plan: 실패 \`${code}\` ${detail}`]);
}

export async function runChainStage({ stage, statePath, issueRef, env = process.env, repositoryRoot = process.cwd(), gh } = {}) {
  if (stage === "plan") {
    const runId = requiredEnv(env, "RC_RUN_ID", DECIMAL);
    const sha = requiredEnv(env, "RC_RUN_SHA", SHA);
    const context = await buildContext(env, { repositoryRoot, gh, issueRef });
    // 체크아웃과 원격 main은 RC 커밋이거나, RC 커밋과 후보 결속 파일이 같아야 한다.
    // main이 원천 커밋으로 움직여도 후보 파일이 그대로면 같은 artifact를 발행한다.
    const checkoutSha = requiredEnv(env, "GITHUB_SHA", SHA);
    let remoteMainSha;
    try {
      remoteMainSha = await mainSha(context, REPOSITORIES.data, context.tokens.data);
    } catch (error) {
      if (error instanceof ChainError) {
        await persistPlanAnomaly(statePath, env, { runId, sha, code: error.code, detail: error.detail });
      }
      throw error;
    }
    const checkoutUnchanged = checkoutSha === sha
      || await candidateFilesUnchanged(context, { from: sha, to: checkoutSha });
    const remoteUnchanged = remoteMainSha === sha
      || await candidateFilesUnchanged(context, { from: sha, to: remoteMainSha });
    if (!checkoutUnchanged || !remoteUnchanged) {
      const actual = checkoutSha !== sha ? `checkout=${checkoutSha}` : `main=${remoteMainSha}`;
      const detail = `data main is not the release candidate commit ${sha} and candidate files changed (${actual})`;
      await persistPlanAnomaly(statePath, env, { runId, sha, code: "CHAIN_MAIN_MOVED", detail });
      fail("CHAIN_MAIN_MOVED", detail);
    }
    requirePlanContext(context);
    const state = { schemaVersion: 1, rc: { runId, sha }, startedAt: new Date().toISOString() };
    await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
    await summary(env, [`체인 시작: RC run ${runId} (${sha})`]);
    return state;
  }
  const run = STAGES[stage];
  if (!run) fail("CHAIN_ARGUMENTS", `unknown stage ${String(stage)}`);
  const state = JSON.parse(await readFile(statePath, "utf8"));
  try {
    const context = await buildContext(env, { repositoryRoot, gh, issueRef });
    for (const key of REQUIRED_CONTEXT[stage] ?? []) {
      if (!context[key]) fail("CHAIN_ENV_INVALID", `${stage} requires ${key}`);
    }
    const next = await run(context, state);
    await writeFile(statePath, `${JSON.stringify(next, null, 2)}\n`);
    await summary(env, [`- ${stage}: 통과`]);
    return next;
  } catch (error) {
    if (error instanceof ChainError) {
      await writeFile(statePath, `${JSON.stringify({ ...state, anomaly: { stage, code: error.code, detail: error.detail } }, null, 2)}\n`);
      await summary(env, [`- ${stage}: 실패 \`${error.code}\` ${error.detail}`]);
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const parsed = parseChainCliArgs(process.argv.slice(2));
    await runChainStage(parsed);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
