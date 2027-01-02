#!/usr/bin/env node
// 전국 후보 갱신 판정(#969 P5, #870 전체 자동화 1단계).
//
// 후보 갱신 workflow는 정기(schedule) 폴링과 스케줄러 App의 dispatch(#1032)로 돈다. 정기 역할(datapack-scheduled-refresh)은 schedule 이벤트와
// 그 App의 dispatch에서만 쓸 수 있어서 push·workflow_run으로 같은 역할의 후보를 만들 수 없다(#929 D3). 그래서 2시간마다 이 판정으로
// "지금 후보를 다시 만들어야 하는가"만 본다.
//
// 후보가 읽은 입력은 후보 입력 매니페스트(nationwide-candidate-input-manifest.json)에 sha256으로 고정돼 있다.
// 그 입력이 모두 지금 작업 트리와 같으면 후보는 최신이고(CURRENT), 하나라도 다르면 후보를 다시 만들어야 한다(STALE).
// RC의 후보 currency 검사도 같은 기준으로 후보를 거절하므로, 이 판정이 STALE이 아닌데 RC가 거절하는 일은 없다.
//
//   CURRENT                 입력이 모두 같다. 아무것도 하지 않는다. 사람 dispatch는 명시 요청이라 FORCED로 진행한다.
//                           스케줄러 App의 dispatch(#1032)는 정기 실행의 대체 경로이므로 schedule과 같이 CURRENT에서 아무것도 하지 않는다.
//   STALE                   입력이 바뀌었다. stalePaths가 어느 경로인지 남긴다.
//   OPEN_PR                 후보 갱신 PR이 이미 열려 있다. 새로 만들지 않고 CI·방치 상한만 본다.
//   BLOCKED_BY_PENDING_PR   STALE인데 원장을 쓰는 자동화 PR이 열려 있다. 곧 입력이 또 바뀌므로 기다린다(이상이 아니다).
//                           기다림에는 상한이 있다(LEDGER_WRITER_WAIT_LIMIT, #1032): 브랜치 마지막 커밋이 그보다 오래된 PR·claim은 멈춘 것이라
//                           기다리지 않고 후보를 만든다(STALE). 무시한 대상은 expiredBlockers로 남고 소유 workflow의 실패 보고(#926)가 사람에게 알린다.
//                           그 대상이 나중에 병합돼 입력이 또 바뀌면 다음 판정이 다시 STALE이다. 나이를 알 수 없는 대상은 기다린다.
//   BLOCKED_BY_PENDING_REGISTRATION   STALE이고 기다릴 원장 쓰기 자동화는 없는데, 보호 admission(inventory)의 수도권 topology snapshot이 아직 원장에 등록되지
//                           않았다(#1032). 등록 전에 후보를 만들면 후보의 capitalTopologyAdmission(옛 reverification)이 inventory admission과 어긋나 PR CI의
//                           후보 build 테스트가 실패하고, 그 후보 PR이 열려 있는 동안 후보 갱신이 막힌다. 등록 workflow가 끝나면 다음 판정이 진행한다.
//                           등록이 멈추면 등록 workflow의 실패 보고와 admission 만료 경보가 사람에게 알린다.
//   DEFERRED_RELEASE_IN_PROGRESS   STALE이거나 만료 갱신 시점이지만 릴리즈 체인이 진행 중이다(single-flight). 새 후보를 만들지 않고 다음 tick이 다시 판정한다.
//   RENEWAL_DUE             입력은 CURRENT이지만 운영 매니페스트 또는 번들 데이터팩(apps/mobile/assets/datapacks/index.json)의
//                           freshnessExpiresAt이 신선도 정책 cadence(P1D) 안에 만료된다. 같은 입력·새 후보 시계로 후보를 다시 만들어
//                           다음 sequence를 발행 체인에 넘긴다(만료 전 자동 갱신). 번들도 후보 갱신 산출물이므로 운영 매니페스트가
//                           아직 신선해도 번들 만료가 임박하면 후보를 다시 만들어 번들 index의 만료 시각을 함께 갱신한다.
//   CANDIDATE_AWAITING_PUBLISH  운영 매니페스트 또는 번들 만료가 임박인데 커밋된 후보(committedReleaseSequence)가 이미 운영 sequence보다 앞서 있다.
//                           발행 체인이 그 후보를 처리하는 중이므로 중복 후보를 만들지 않고 기다린다(pnpm·uv 릴리스 plan의 완료분 skip과 같은 멱등 가드).
//
// 운영 매니페스트의 만료·sequence비교는 fail-closed다: 조회 결과가 없거나(404 → missing), 매니페스트가 잘못됐거나,
// 커밋된 후보 sequence가 운영 sequence보다 뒤처지면 추정하지 않고 실패한다. 번들 index도 읽지 못하거나 freshnessExpiresAt이
// 정확한 UTC instant가 아니면 추정하지 않고 실패한다.
// PR 없이 남았거나 닫힌 PR의 후보 브랜치는 이상이 아니라 정리 대상이다(cleanupBranches). 판정 불가 상태(중복 열린 PR, 브랜치 없는 열린 PR,
// 잘못된 매니페스트)는 CANDIDATE_REFRESH_* 이상으로 실패한다.
//
// 사용: node tools/ci/decide-nationwide-candidate-refresh.mjs --event <schedule|workflow_dispatch> [--actor <login>] --repository <owner/repo>
//   --prs <gh pr list JSON> --branches <git ls-remote 출력> --automation-branches <git ls-remote "automation/*" 출력>
//   --production-manifest-state <present|missing> [--production-manifest <path>] --freshness-policy <path>
//   [--manifest <path>] [--github-output <path>]
import { existsSync } from "node:fs";
import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { classifyAdmittedItxTopology } from "../datapack/apply-itx-topology-to-bundled-pack.mjs";
import { CANDIDATE_INPUT_MANIFEST_PATH, assertCandidateInputsCurrent, parseCandidateInputManifest } from "../datapack/lib/candidate-input-bundle.mjs";
import { SCHEDULER_APP_LOGIN } from "../datapack/lib/scheduled-release-authority.mjs";
import { BUNDLED_DATAPACK_INDEX_PATH } from "../datapack/refresh-nationwide-candidate.mjs";
import { capitalTopologyRegistrationState } from "./decide-capital-topology-registration.mjs";
import {
  LEDGER_WRITER_WAIT_LIMIT, branchCommitTimes, ownPullRequestsByBranch, parseAutomationBranches, parsePrefixedBranches, pendingLedgerWriterBranches, pendingLedgerWriters, validRepository,
} from "./automation-pr-state.mjs";
import { REFRESH_CLAIM_PREFIXES, isoDurationMs } from "./refresh-open-pr-age.mjs";

export const CANDIDATE_REFRESH_WORKFLOW = "nationwide-candidate-refresh.yml";
export const CANDIDATE_REFRESH_CLAIM_PREFIX = REFRESH_CLAIM_PREFIXES[CANDIDATE_REFRESH_WORKFLOW];
export const REGISTRATION_WAIT_LIMIT = LEDGER_WRITER_WAIT_LIMIT;
export const REGISTRATION_WAIT_LIMIT_MS = isoDurationMs(REGISTRATION_WAIT_LIMIT);
export const RELEASE_WORKFLOW_NAMES = Object.freeze([
  "Data Pack Release",
  "Data Pack Release Candidate Chain",
  "Data Pack Release Cross-Repository Chain",
]);
// 환경 승인 대기(waiting)·동시성/러너 대기(queued·pending·requested)까지 진행 중 릴리즈로 본다.
export const RELEASE_ACTIVE_STATUSES = Object.freeze(["in_progress", "queued", "waiting", "pending", "requested"]);
// data-pack-release job 기본 timeout(360분)을 넘긴 run은 멈춘 것으로 보고 정기 갱신을 영구히 막지 않는다.
export const RELEASE_ACTIVE_MAX_AGE_MS = 6 * 60 * 60_000;
export const RELEASE_ACTIVE_MAX_AGE_LABEL = "6h";
const EVENTS = Object.freeze(["schedule", "workflow_dispatch"]);
const ROOT = path.resolve(import.meta.dirname, "../..");
const SOURCE_INVENTORY_PATH = "tools/datapack/source-inventory.json";
const SOURCE_SNAPSHOTS_PATH = "tools/datapack/release/source-snapshots.json";
const CANDIDATE_BUILD_SPEC_PATH = "tools/datapack/release/candidate-build-spec.json";

/** 신선도 정책의 고정 day/hour cadence(P1D·PT6H)를 밀리초 양의 정수로 바꾼다. */
export function parseRenewalLeadMillis(cadence) {
  const days = /^P([1-9][0-9]*)D$/u.exec(cadence ?? "");
  if (days) return Number(days[1]) * 86_400_000;
  const hours = /^PT([1-9][0-9]*)H$/u.exec(cadence ?? "");
  if (hours) return Number(hours[1]) * 3_600_000;
  throw new Error("CANDIDATE_REFRESH_FRESHNESS_POLICY_INVALID: scheduledPipeline.cadence must be a fixed day/hour duration");
}

/**
 * 운영 매니페스트의 남은 수명으로 만료 전 자동 갱신 시점인지 판정한다.
 * - null(운영 매니페스트 404)은 게시된 운영 매니페스트가 없다는 뜻이므로 갱신 대상이다.
 * - 형식이 어긋난 매니페스트는 추정하지 않고 실패한다(fail-closed).
 */
export function evaluateProductionManifestRenewal({ manifest, now, renewBeforeMs } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMs)) fail("CANDIDATE_REFRESH_INPUT_INVALID", "now");
  if (!Number.isSafeInteger(renewBeforeMs) || renewBeforeMs <= 0) fail("CANDIDATE_REFRESH_INPUT_INVALID", "renewBeforeMs");
  if (manifest === null) {
    return { missing: true, renewalDue: true, expired: false, releaseSequence: null, expiresAt: null, remainingMs: null };
  }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    fail("CANDIDATE_REFRESH_PRODUCTION_MANIFEST_INVALID", "manifest must be an object");
  }
  if (manifest.channel !== "production") fail("CANDIDATE_REFRESH_PRODUCTION_MANIFEST_INVALID", `channel ${String(manifest.channel)}`);
  if (!Number.isSafeInteger(manifest.releaseSequence) || manifest.releaseSequence < 1) {
    fail("CANDIDATE_REFRESH_PRODUCTION_MANIFEST_INVALID", "releaseSequence must be a positive integer");
  }
  const expiresMs = typeof manifest.expiresAt === "string" ? Date.parse(manifest.expiresAt) : Number.NaN;
  if (!Number.isFinite(expiresMs) || new Date(expiresMs).toISOString() !== manifest.expiresAt) {
    fail("CANDIDATE_REFRESH_PRODUCTION_MANIFEST_INVALID", "expiresAt must be an exact UTC instant");
  }
  const remainingMs = expiresMs - nowMs;
  return {
    missing: false,
    renewalDue: remainingMs <= renewBeforeMs,
    expired: remainingMs <= 0,
    releaseSequence: manifest.releaseSequence,
    expiresAt: manifest.expiresAt,
    remainingMs,
  };
}

/**
 * 번들 데이터팩 index의 freshnessExpiresAt으로 만료 전 자동 갱신 시점인지 판정한다.
 * - 번들은 후보 갱신 산출물이라 운영 매니페스트와 별개로 만료될 수 있으므로 따로 본다.
 * - index를 읽지 못했거나 freshnessExpiresAt이 정확한 UTC instant가 아니면 추정하지 않고 실패한다(fail-closed).
 */
export function evaluateBundledDatapackRenewal({ index, now, renewBeforeMs } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMs)) fail("CANDIDATE_REFRESH_INPUT_INVALID", "now");
  if (!Number.isSafeInteger(renewBeforeMs) || renewBeforeMs <= 0) fail("CANDIDATE_REFRESH_INPUT_INVALID", "renewBeforeMs");
  if (!index || typeof index !== "object" || Array.isArray(index)) {
    fail("CANDIDATE_REFRESH_BUNDLED_INDEX_INVALID", "bundled datapack index must be an object");
  }
  const expiresMs = typeof index.freshnessExpiresAt === "string" ? Date.parse(index.freshnessExpiresAt) : Number.NaN;
  if (!Number.isFinite(expiresMs) || new Date(expiresMs).toISOString() !== index.freshnessExpiresAt) {
    fail("CANDIDATE_REFRESH_BUNDLED_INDEX_INVALID", "freshnessExpiresAt must be an exact UTC instant");
  }
  const remainingMs = expiresMs - nowMs;
  return {
    renewalDue: remainingMs <= renewBeforeMs,
    expired: remainingMs <= 0,
    freshnessExpiresAt: index.freshnessExpiresAt,
    remainingMs,
  };
}

function fail(code, detail = "") {
  throw new Error(detail ? `${code}: ${detail}` : code);
}

/** git ls-remote --heads 출력에서 후보 갱신 브랜치만 읽는다. 다른 형식이 섞이면 실패한다. */
export function parseCandidateRefreshBranches(text) {
  return parsePrefixedBranches(text, CANDIDATE_REFRESH_CLAIM_PREFIX, (detail) => fail("CANDIDATE_REFRESH_BRANCH_INVALID", detail));
}

function isExploratoryDataPackReleaseRun(run) {
  if (run.name !== "Data Pack Release") return false;
  if (run.event !== undefined && run.event !== "workflow_dispatch") return true;
  if (
    run.display_title === "Data Pack Release (exploratory)"
    || run.display_title === "Data Pack Release (push)"
    || run.display_title === "Data Pack Release (schedule)"
  ) {
    return true;
  }
  return false;
}

/** 진행 중 릴리즈 run 목록을 활성/오래된(stuck)으로 나눈다. exploratory/push/schedule run은 single-flight에서 제외한다. */
export function summarizeActiveReleaseRuns(runs, { now = new Date(), maxAgeMs = RELEASE_ACTIVE_MAX_AGE_MS } = {}) {
  if (!Array.isArray(runs)) fail("CANDIDATE_REFRESH_INPUT_INVALID", "active release runs must be an array");
  const nowMs = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(nowMs)) fail("CANDIDATE_REFRESH_INPUT_INVALID", "now is invalid");
  const active = [];
  const stale = [];
  for (const run of runs) {
    if (!run || typeof run !== "object" || Array.isArray(run)
      || !RELEASE_WORKFLOW_NAMES.includes(run.name) || !RELEASE_ACTIVE_STATUSES.includes(run.status)) {
      fail("CANDIDATE_REFRESH_INPUT_INVALID", "active release run is invalid");
    }
    const createdAt = Date.parse(run.created_at ?? "");
    if (!Number.isFinite(createdAt)) fail("CANDIDATE_REFRESH_INPUT_INVALID", "active release run created_at is invalid");
    if (isExploratoryDataPackReleaseRun(run)) continue;
    const item = { id: run.id, name: run.name, status: run.status, created_at: run.created_at };
    if (nowMs - createdAt > maxAgeMs) stale.push(item);
    else active.push(item);
  }
  return { active, stale };
}

export async function decideNationwideCandidateRefresh({ manifest, readLocal, pullRequests, branches, automationBranches, repository, event, actor, triggeringActor, ledgerWriterWait, registration, releaseActive = false, releaseRuns, now, releaseMaxAgeMs, senderType, itxTopologyExpired = false, productionManifest, bundledIndex, renewBeforeMs, committedReleaseSequence } = {}) {
  if (!Array.isArray(pullRequests) || !Array.isArray(branches) || !Array.isArray(automationBranches) || typeof readLocal !== "function"
    || !validRepository(repository) || !EVENTS.includes(event)) fail("CANDIDATE_REFRESH_INPUT_INVALID");
  if (event === "workflow_dispatch" && triggeringActor !== undefined && triggeringActor !== "" && actor !== triggeringActor) {
    fail("CANDIDATE_REFRESH_ACTOR_MISMATCH", `actor=${String(actor)} triggering_actor=${String(triggeringActor)}`);
  }
  const evaluationNow = now ?? new Date();
  let production = null;
  if (productionManifest !== undefined) {
    if (!Number.isSafeInteger(committedReleaseSequence) || committedReleaseSequence < 1) {
      fail("CANDIDATE_REFRESH_INPUT_INVALID", "committedReleaseSequence");
    }
    production = evaluateProductionManifestRenewal({ manifest: productionManifest, now: evaluationNow, renewBeforeMs });
    if (production.releaseSequence !== null && committedReleaseSequence < production.releaseSequence) {
      fail("CANDIDATE_REFRESH_SEQUENCE_BEHIND", `committed candidate ${committedReleaseSequence} is behind production ${production.releaseSequence}`);
    }
  }
  const bundled = bundledIndex === undefined ? null : evaluateBundledDatapackRenewal({ index: bundledIndex, now: evaluationNow, renewBeforeMs });
  const renewalDue = production?.renewalDue === true || bundled?.renewalDue === true;
  const renewalFields = {
    ...(production === null && bundled === null ? {} : { renewalDue }),
    ...(production === null ? {} : {
      productionManifest: {
        missing: production.missing,
        releaseSequence: production.releaseSequence,
        expiresAt: production.expiresAt,
        remainingMs: production.remainingMs,
        expired: production.expired,
      },
    }),
    ...(bundled === null ? {} : {
      bundledIndex: {
        freshnessExpiresAt: bundled.freshnessExpiresAt,
        remainingMs: bundled.remainingMs,
        renewalDue: bundled.renewalDue,
        expired: bundled.expired,
      },
    }),
  };
  let activeRelease = releaseActive === true;
  let ignoredStaleReleaseRuns = [];
  if (releaseRuns !== undefined) {
    const summary = summarizeActiveReleaseRuns(releaseRuns, { now: evaluationNow, maxAgeMs: releaseMaxAgeMs ?? RELEASE_ACTIVE_MAX_AGE_MS });
    activeRelease = summary.active.length > 0;
    ignoredStaleReleaseRuns = summary.stale;
  }
  const finish = (result) => (ignoredStaleReleaseRuns.length > 0 ? { ...result, ignoredStaleReleaseRuns } : result);

  const own = ownPullRequestsByBranch(pullRequests, CANDIDATE_REFRESH_CLAIM_PREFIX, repository, (branch) => fail("CANDIDATE_REFRESH_PR_DUPLICATE", branch));
  const open = [...own.values()].filter(({ state }) => state === "OPEN");
  if (open.length > 1) fail("CANDIDATE_REFRESH_PR_DUPLICATE", open.map(({ number }) => `#${number}`).join(", "));
  // 병합된 이전 후보 PR의 브랜치는 남아 있어도 된다. PR이 없거나 닫힌 브랜치는 이전 실행이 남긴 흔적이다. 사람이 지울 일이 아니라
  // 정리 대상으로 알리고(cleanupBranches) 이번 실행이 지운다(이슈 #973). 열린 PR의 브랜치는 건드리지 않는다.
  const cleanupBranches = branches.filter((branch) => !["OPEN", "MERGED"].includes(own.get(branch)?.state));
  if (open.length === 1) {
    const [pullRequest] = open;
    if (!branches.includes(pullRequest.headRefName)) fail("CANDIDATE_REFRESH_BRANCH_MISSING", `#${pullRequest.number} has no remote branch`);
    return finish({ state: "OPEN_PR", branch: pullRequest.headRefName, cleanupBranches });
  }

  let stalePaths = [];
  try {
    await assertCandidateInputsCurrent({ manifest, readLocal });
  } catch (error) {
    const stale = /^CANDIDATE_INPUT_STALE: (.+)$/u.exec(error?.message ?? "");
    if (!stale) fail("CANDIDATE_REFRESH_MANIFEST_INVALID", String(error?.message ?? error));
    stalePaths = stale[1].split(", ");
  }
  // 사람(sender.type == User) dispatch만 명시 요청이다. 스케줄러 App·봇 dispatch는 정기 실행이라 입력이 같으면 후보를 만들지 않는다.
  const explicitRequest = event === "workflow_dispatch" && senderType === "User" && actor !== SCHEDULER_APP_LOGIN;
  if (itxTopologyExpired === true) {
    return finish({ state: "DEGRADED_ITX_TOPOLOGY_EXPIRED", stalePaths, reason: "itx-topology-expired", cleanupBranches, ...renewalFields });
  }
  if (stalePaths.length === 0) {
    if (!renewalDue) {
      return finish(explicitRequest ? { state: "FORCED", cleanupBranches, ...renewalFields } : { state: "CURRENT", cleanupBranches, ...renewalFields });
    }
    // 만료 임박인데 커밋된 후보가 이미 운영 sequence보다 앞서 있으면 발행 체인이 그 후보를 처리 중이다. 중복 후보를 만들지 않는다.
    if (!explicitRequest && production !== null && production.releaseSequence !== null && committedReleaseSequence > production.releaseSequence) {
      return finish({ state: "CANDIDATE_AWAITING_PUBLISH", stalePaths, candidateReleaseSequence: committedReleaseSequence, cleanupBranches, ...renewalFields });
    }
  }
  // 릴리즈 체인이 진행 중이면 정기 갱신은 새 후보를 만들지 않고 다음 tick으로 미룬다(single-flight).
  // 사람 명시 요청만 예외로 진행한다.
  if (activeRelease && !explicitRequest) {
    return finish({ state: "DEFERRED_RELEASE_IN_PROGRESS", stalePaths, cleanupBranches, ...renewalFields });
  }
  // 열린 PR뿐 아니라 PR 전의 claim 브랜치도 원장을 쓰는 중이다(#974 리뷰 F2).
  const pending = pendingLedgerWriters({ pullRequests, automationBranches, repository, ...(ledgerWriterWait ?? {}) });
  const blockedBy = [...pending.pullRequests, ...pending.branches];
  const dueState = stalePaths.length > 0 ? "STALE" : "RENEWAL_DUE";
  let decision = blockedBy.length > 0 ? { state: "BLOCKED_BY_PENDING_PR", stalePaths, blockedBy, cleanupBranches } : { state: dueState, stalePaths, cleanupBranches };
  // 기다릴 원장 쓰기 자동화가 없어도 보호 admission의 topology가 아직 등록되지 않았으면 후보를 만들지 않는다. registration을 주지 않으면 보지 않는다.
  if (decision.state === "STALE" && registration !== undefined) {
    const { registered, snapshotId, reviewedAt } = capitalTopologyRegistrationState(registration);
    if (!registered) {
      const waitNow = registration.now ?? ledgerWriterWait?.now;
      const maxAgeMs = registration.maxAgeMs ?? ledgerWriterWait?.maxAgeMs ?? REGISTRATION_WAIT_LIMIT_MS;
      if (reviewedAt !== undefined && waitNow instanceof Date && Number.isFinite(waitNow.getTime())) {
        if (waitNow.getTime() - Date.parse(reviewedAt) > maxAgeMs) {
          fail("CANDIDATE_REFRESH_REGISTRATION_STUCK", `${snapshotId} admitted at ${reviewedAt} is still unregistered after ${REGISTRATION_WAIT_LIMIT}`);
        }
      }
      decision = { state: "BLOCKED_BY_PENDING_REGISTRATION", stalePaths, registrationSnapshotId: snapshotId, cleanupBranches };
    }
  }
  return finish({ ...decision, ...renewalFields, ...(pending.expired?.length > 0 ? { expiredBlockers: pending.expired } : {}) });
}

function parseArgs(argv) {
  const keys = new Map([
    ["--event", "event"], ["--actor", "actor"], ["--triggering-actor", "triggeringActor"], ["--sender-type", "senderType"],
    ["--repository", "repository"], ["--prs", "prs"], ["--branches", "branches"], ["--automation-branches", "automationBranches"],
    ["--manifest", "manifest"], ["--release-active", "releaseActive"], ["--active-release-runs", "activeReleaseRuns"],
    ["--production-manifest-state", "productionManifestState"], ["--production-manifest", "productionManifest"],
    ["--freshness-policy", "freshnessPolicy"], ["--github-output", "githubOutput"],
  ]);
  const values = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = keys.get(argv[index]);
    if (!key || Object.hasOwn(values, key) || typeof argv[index + 1] !== "string") fail("CANDIDATE_REFRESH_INPUT_INVALID", `argument ${String(argv[index])}`);
    values[key] = argv[index + 1];
  }
  for (const key of ["event", "repository", "prs", "branches", "automationBranches", "productionManifestState", "freshnessPolicy"]) {
    if (!Object.hasOwn(values, key)) fail("CANDIDATE_REFRESH_INPUT_INVALID", `missing --${key}`);
  }
  if (!["present", "missing"].includes(values.productionManifestState)) {
    fail("CANDIDATE_REFRESH_INPUT_INVALID", "--production-manifest-state must be present or missing");
  }
  if (values.productionManifestState === "present" && !Object.hasOwn(values, "productionManifest")) {
    fail("CANDIDATE_REFRESH_INPUT_INVALID", "--production-manifest is required when state is present");
  }
  return values;
}

async function readProductionManifestForRenewal({ repositoryRoot, values }) {
  if (values.productionManifestState === "missing") return null;
  try {
    return JSON.parse(await readFile(path.resolve(repositoryRoot, values.productionManifest), "utf8"));
  } catch (error) {
    fail("CANDIDATE_REFRESH_PRODUCTION_MANIFEST_INVALID", String(error?.message ?? error));
  }
}

async function readBundledIndexForRenewal(repositoryRoot) {
  try {
    return JSON.parse(await readFile(path.resolve(repositoryRoot, BUNDLED_DATAPACK_INDEX_PATH), "utf8"));
  } catch (error) {
    fail("CANDIDATE_REFRESH_BUNDLED_INDEX_INVALID", String(error?.message ?? error));
  }
}

async function readCommittedCandidateSequence(repositoryRoot) {
  let buildSpec;
  try {
    buildSpec = JSON.parse(await readFile(path.resolve(repositoryRoot, CANDIDATE_BUILD_SPEC_PATH), "utf8"));
  } catch (error) {
    fail("CANDIDATE_REFRESH_BUILD_SPEC_INVALID", String(error?.message ?? error));
  }
  if (!Number.isSafeInteger(buildSpec?.releaseSequence) || buildSpec.releaseSequence < 1) {
    fail("CANDIDATE_REFRESH_BUILD_SPEC_INVALID", "releaseSequence must be a positive integer");
  }
  return buildSpec.releaseSequence;
}

export async function main(argv, { repositoryRoot = ROOT, log = console.log, runGit, now = () => new Date() } = {}) {
  const values = parseArgs(argv);
  let manifest;
  try {
    manifest = parseCandidateInputManifest(await readFile(path.resolve(repositoryRoot, values.manifest ?? CANDIDATE_INPUT_MANIFEST_PATH)));
  } catch (error) {
    fail("CANDIDATE_REFRESH_MANIFEST_INVALID", String(error?.message ?? error));
  }
  const pullRequests = JSON.parse(await readFile(values.prs, "utf8"));
  const automationBranches = parseAutomationBranches(await readFile(values.automationBranches, "utf8"));
  // 멈춘 원장 쓰기 자동화를 기다리지 않도록 기다릴 후보의 마지막 커밋 시각을 로컬 checkout에서 읽는다(#1032).
  const ledgerWriterWait = {
    maxAgeMs: isoDurationMs(LEDGER_WRITER_WAIT_LIMIT), now: now(),
    branchTimes: await branchCommitTimes({ branches: pendingLedgerWriterBranches({ pullRequests, automationBranches, repository: values.repository }), ...(runGit ? { runGit } : {}) }),
  };
  // 보호 admission의 topology가 원장에 등록됐는지 보려고 inventory와 원장을 읽는다(#1032). 읽지 못하거나 이상하면 판정하지 않고 실패한다.
  const readJson = async (relative) => JSON.parse(await readFile(path.resolve(repositoryRoot, relative), "utf8"));
  const registration = { inventory: await readJson(SOURCE_INVENTORY_PATH), ledger: await readJson(SOURCE_SNAPSHOTS_PATH) };
  if (values.releaseActive !== undefined && values.releaseActive !== "true" && values.releaseActive !== "false") {
    fail("CANDIDATE_REFRESH_INPUT_INVALID", "--release-active must be true or false");
  }
  let releaseRuns;
  if (values.activeReleaseRuns !== undefined) {
    try {
      releaseRuns = JSON.parse(await readFile(values.activeReleaseRuns, "utf8"));
    } catch (error) {
      fail("CANDIDATE_REFRESH_INPUT_INVALID", `--active-release-runs: ${String(error?.message ?? error)}`);
    }
  }
  let itxTopologyExpired = false;
  if (existsSync(path.resolve(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"))) {
    itxTopologyExpired = (await classifyAdmittedItxTopology(repositoryRoot, { buildNow: now() })).status === "EXPIRED";
  }
  const freshnessPolicy = await readJson(values.freshnessPolicy);
  const renewBeforeMs = parseRenewalLeadMillis(freshnessPolicy?.scheduledPipeline?.cadence);
  const [productionManifest, bundledIndex, committedReleaseSequence] = await Promise.all([
    readProductionManifestForRenewal({ repositoryRoot, values }),
    readBundledIndexForRenewal(repositoryRoot),
    readCommittedCandidateSequence(repositoryRoot),
  ]);
  const result = await decideNationwideCandidateRefresh({
    manifest, readLocal: (relative) => readFile(path.resolve(repositoryRoot, relative)),
    pullRequests, branches: parseCandidateRefreshBranches(await readFile(values.branches, "utf8")), automationBranches,
    repository: values.repository, event: values.event, actor: values.actor, triggeringActor: values.triggeringActor, senderType: values.senderType,
    ledgerWriterWait, registration, releaseActive: values.releaseActive === "true", releaseRuns, now: now(), itxTopologyExpired,
    productionManifest, bundledIndex, renewBeforeMs, committedReleaseSequence,
  });
  log(JSON.stringify(result));
  if (values.githubOutput) {
    const productionManifestResult = result.productionManifest;
    const bundledIndexResult = result.bundledIndex;
    const lines = [
      `state=${result.state}`, `branch=${result.branch ?? ""}`, `stale_paths=${(result.stalePaths ?? []).join(",")}`, `cleanup_branches=${(result.cleanupBranches ?? []).join(",")}`, `blocked_by=${(result.blockedBy ?? []).join(",")}`,
      `expired_blockers=${(result.expiredBlockers ?? []).map(({ blocker }) => blocker).join(",")}`, `registration_snapshot=${result.registrationSnapshotId ?? ""}`,
      `renewal_due=${result.renewalDue === true ? "true" : "false"}`,
      `production_release_sequence=${productionManifestResult?.releaseSequence ?? ""}`,
      `production_expires_at=${productionManifestResult?.expiresAt ?? ""}`,
      `production_remaining_seconds=${productionManifestResult?.remainingMs == null ? "" : Math.floor(productionManifestResult.remainingMs / 1_000)}`,
      `bundled_expires_at=${bundledIndexResult?.freshnessExpiresAt ?? ""}`,
      `bundled_remaining_seconds=${bundledIndexResult?.remainingMs == null ? "" : Math.floor(bundledIndexResult.remainingMs / 1_000)}`,
      `bundled_renewal_due=${bundledIndexResult?.renewalDue === true ? "true" : "false"}`,
      `candidate_release_sequence=${result.candidateReleaseSequence ?? ""}`,
    ];
    if (typeof result.reason === "string" && result.reason !== "") {
      lines.push(`degradation_reason=${result.reason}`);
    }
    if ((result.ignoredStaleReleaseRuns ?? []).length > 0) {
      lines.push(`ignored_stale_release_runs=${result.ignoredStaleReleaseRuns.map((run) => `${run.id}:${run.name}:${run.status}:${run.created_at}`).join(",")}`);
    }
    await appendFile(values.githubOutput, [...lines, ""].join("\n"));
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
