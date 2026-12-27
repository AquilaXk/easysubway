#!/usr/bin/env node
// 데이터팩 발행 체인의 CI 입력을 저장소 파일에서 정한다(#927, #870).
// - candidate-refresh: 전국 후보 갱신 workflow의 dispatch 입력을 검증하고 후보 시계(실행 시각)를 정한다.
//   사람 dispatch(workflow_dispatch)는 2인 역할을 입력으로만 받는다. 이전 후보나 환경 변수에서 채우지 않는다.
//   정기 이벤트(schedule, #929 D3)는 사람 입력 없이 정기 전용 고정 역할과 커밋된 후보 다음 sequence를 쓴다.
//   릴리스 체인 App(SCHEDULER_APP_LOGIN)이 시작한 workflow_dispatch 호환 경로(#1032)도 같다. 행위자는 GitHub 컨텍스트에서만 받고 입력으로 받지 않는다.
// - gate-run: 후보를 만드는 이 run의 기록(release request gateRun)을 Actions 기본 환경 변수로 만든다.
// - release-candidate-mode-args: main에 들어온 후보로 RC를 dispatch할 modeArgs를 만든다.
//   release request가 build spec에 결속되지 않았거나 RC 증거 파일이 없으면 dispatch 전에 실패한다.
import { existsSync } from "node:fs";
import { access, appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  NATIONWIDE_CANDIDATE_INPUT_PATHS,
  readProductionSourceSet,
  validateNationwideCandidateSourceSet,
} from "../datapack/validate-candidate-source-set.mjs";
import {
  CANDIDATE_INPUT_MANIFEST_PATH,
  parseCandidateInputManifest,
} from "../datapack/lib/candidate-input-bundle.mjs";
import { validateLineage } from "../datapack/source-snapshot-policy.mjs";
import { releaseRequestBindingViolations } from "../datapack/verify-release-request-binding.mjs";
import {
  PERSON_ROLE_EVENT,
  SCHEDULED_RELEASE_ROLES,
  SCHEDULED_ROLE_EVENTS,
  SCHEDULER_APP_LOGIN,
  gateRunFromEnvironment,
  gateRunRecordViolations,
  releaseRoleEventViolations,
} from "../datapack/lib/scheduled-release-authority.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const NATIONWIDE_SCOPE_ID = "nationwide_routing_android_v1";
const ROLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const APPROVAL_ID = /^[A-Za-z0-9._-]+$/u;

export const RELEASE_CANDIDATE_PATHS = Object.freeze({
  buildSpecPath: "tools/datapack/release/candidate-build-spec.json",
  releaseRequestPath: "tools/datapack/release/release-request.json",
  androidEvidencePath: "tools/datapack/release/android-evidence-summary.json",
  strictRouteRegressionPath: "tools/datapack/release/strict-route-regression-report.json",
  productionScopePath: "release/product-gates/production-datapack-scope.json",
});

export const CANDIDATE_SOURCE_BINDING_STATES = Object.freeze({
  BOUND: "BOUND",
  AWAITING_CANDIDATE_REFRESH: "AWAITING_CANDIDATE_REFRESH",
  MISMATCH: "MISMATCH",
});

const CANDIDATE_PREPARATION_PATH = "tools/datapack/release/nationwide-candidate-preparation.json";
const UPSTREAM_SOURCE_BINDING_INPUT_KEYS = Object.freeze([
  "targets",
  "tally",
  "ownership",
  "inventory",
  "sourceSnapshots",
]);

function fail(code, detail = "") {
  throw new Error(detail ? `${code}: ${detail}` : code);
}

function hasSourceBindingInputs(root) {
  return existsSync(path.join(root, RELEASE_CANDIDATE_PATHS.productionScopePath))
    && Object.values(NATIONWIDE_CANDIDATE_INPUT_PATHS).every((relative) => existsSync(path.join(root, relative)));
}

function isPlainJsonObject(bytes) {
  const parsed = JSON.parse(bytes.toString("utf8"));
  return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
}

/**
 * 라이브 원천 결속 실패가 "상위 원천 선행 갱신 + 후보 재생성 대기"인지 아니면
 * 후보·매니페스트·원천 자체의 손상/변조인지를 fail-closed로 가른다.
 * 후보 산출물(build spec·release request·preparation·fan-in·production scope·ownership ledger)의
 * 매니페스트 무결성과 갱신된 라이브 원천(inventory·ledger lineage)의 구조 유효성이 모두 참이고,
 * 상위 입력 중 하나 이상이 매니페스트 pin과 실제로 달라졌을 때만 대기 상태로 분류한다.
 */
async function classifyAwaitingCandidateRefresh({ root, candidate, buildSpecBytes, inputBytes }) {
  try {
    const manifestBytes = await readFile(path.join(root, CANDIDATE_INPUT_MANIFEST_PATH));
    const manifest = parseCandidateInputManifest(manifestBytes);
    const buildSpecSha256 = sha256(buildSpecBytes);
    if (manifest.candidateId !== candidate?.candidateId || manifest.candidateBuildSpecSha256 !== buildSpecSha256) {
      return null;
    }
    const preparationBytes = await readFile(path.join(root, CANDIDATE_PREPARATION_PATH));
    if (manifest.preparationSha256 !== sha256(preparationBytes)) return null;
    const fanInSha256 = sha256(inputBytes.fanIn);
    if (manifest.fanInSha256 !== fanInSha256) return null;
    if (candidate?.productionScope?.path !== RELEASE_CANDIDATE_PATHS.productionScopePath
      || candidate.productionScope.sha256 !== sha256(inputBytes.productionScope)) {
      return null;
    }
    const fanIn = JSON.parse(inputBytes.fanIn.toString("utf8"));
    const ownershipLedger = JSON.parse(inputBytes.ownershipLedger.toString("utf8"));
    if (ownershipLedger?.provenance?.inputs?.fanIn?.sha256 !== manifest.fanInSha256
      || ownershipLedger?.provenance?.inputs?.fanIn?.fanInSha256 !== fanIn?.fanInSha256) {
      return null;
    }
    const releaseRequest = JSON.parse(await readFile(path.join(root, RELEASE_CANDIDATE_PATHS.releaseRequestPath), "utf8"));
    const requestViolations = releaseRequestBindingViolations({
      buildSpec: candidate,
      buildSpecSha256,
      releaseRequest,
      expectedApprovalId: `release-request-${candidate.candidateId}`,
    });
    if (requestViolations.length > 0) return null;

    // 선행 갱신된 라이브 원천 자체도 유효한 스키마·필수 집합·원장 lineage를 유지해야 한다.
    readProductionSourceSet({
      productionScopeBytes: inputBytes.productionScope,
      sourceInventoryBytes: inputBytes.inventory,
    });
    validateLineage(JSON.parse(inputBytes.sourceSnapshots.toString("utf8")));
    for (const key of ["targets", "tally", "ownership"]) {
      if (!isPlainJsonObject(inputBytes[key])) return null;
    }

    const pinnedByPath = new Map(manifest.files.map((entry) => [entry.path, entry]));
    const pinnedFanIn = pinnedByPath.get(NATIONWIDE_CANDIDATE_INPUT_PATHS.fanIn);
    if (!pinnedFanIn || pinnedFanIn.sha256 !== manifest.fanInSha256) return null;

    const stalePaths = [];
    for (const key of UPSTREAM_SOURCE_BINDING_INPUT_KEYS) {
      const relative = NATIONWIDE_CANDIDATE_INPUT_PATHS[key];
      const entry = pinnedByPath.get(relative);
      if (!entry) return null;
      const localBytes = inputBytes[key];
      if (localBytes.length !== entry.byteSize || sha256(localBytes) !== entry.sha256) {
        stalePaths.push(relative);
      }
    }
    if (stalePaths.length === 0) return null;
    stalePaths.sort(codepointCompare);
    return stalePaths;
  } catch {
    return null;
  }
}

/**
 * 후보 build spec이 현재 저장소의 source-inventory.json(semantic·raw 해시),
 * source-snapshots.json(active ledger head), 5권역 fan-in, 소유권 원장과 일치하는지
 * RC dispatch·발행 전에 판정한다.
 * - BOUND: 후보가 현재 저장소 원천과 완전히 결속됨(ok: true)
 * - AWAITING_CANDIDATE_REFRESH: 후보 산출물과 매니페스트·라이브 원천이 모두 유효하나 상위 원천이 선행 갱신되어 재생성 대기 중(ok: false)
 * - MISMATCH: 후보·매니페스트·원천 손상 또는 설명되지 않는 결속 불일치(ok: false)
 */
export async function assessCandidateSourceBinding({ repositoryRoot = ROOT } = {}) {
  const root = path.resolve(repositoryRoot);
  let buildSpecBytes;
  let candidate;
  let inputBytes;
  try {
    buildSpecBytes = await readFile(path.join(root, RELEASE_CANDIDATE_PATHS.buildSpecPath));
    candidate = JSON.parse(buildSpecBytes.toString("utf8"));
    const inputEntries = await Promise.all(
      Object.entries(NATIONWIDE_CANDIDATE_INPUT_PATHS).map(async ([name, relative]) => [
        name,
        await readFile(path.join(root, relative)),
      ]),
    );
    inputBytes = Object.fromEntries(inputEntries);
    inputBytes.productionScope = await readFile(path.join(root, RELEASE_CANDIDATE_PATHS.productionScopePath));
    const proof = validateNationwideCandidateSourceSet({ candidate, inputBytes });
    return { ok: true, state: CANDIDATE_SOURCE_BINDING_STATES.BOUND, proof };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (buildSpecBytes && candidate && inputBytes) {
      const stalePaths = await classifyAwaitingCandidateRefresh({ root, candidate, buildSpecBytes, inputBytes });
      if (stalePaths !== null) {
        return {
          ok: false,
          state: CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH,
          reason,
          stalePaths,
        };
      }
    }
    return {
      ok: false,
      state: CANDIDATE_SOURCE_BINDING_STATES.MISMATCH,
      reason,
    };
  }
}

function requireNationwide(buildSpec, code) {
  if (buildSpec?.productionScopeId !== NATIONWIDE_SCOPE_ID) fail(code, String(buildSpec?.productionScopeId));
}

export function planNationwideCandidateRefresh({ releaseSequence, requestedBy, approvedBy, committedBuildSpec, now, event, actor, triggeringActor }) {
  requireNationwide(committedBuildSpec, "CANDIDATE_REFRESH_SCOPE");
  const committed = committedBuildSpec.releaseSequence;
  if (!Number.isSafeInteger(committed) || committed < 1) fail("CANDIDATE_REFRESH_RELEASE_SEQUENCE", "committed sequence is invalid");
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail("CANDIDATE_REFRESH_CLOCK");
  if (event === PERSON_ROLE_EVENT && triggeringActor !== undefined && triggeringActor !== "" && actor !== triggeringActor) {
    fail("CANDIDATE_REFRESH_ROLE_EVENT", `actor and triggering_actor mismatch (actor: ${String(actor)}, triggering_actor: ${String(triggeringActor)})`);
  }
  if (SCHEDULED_ROLE_EVENTS.includes(event) || (event === PERSON_ROLE_EVENT && actor === SCHEDULER_APP_LOGIN && (triggeringActor === undefined || triggeringActor === "" || triggeringActor === SCHEDULER_APP_LOGIN))) {
    // 정기 실행과 스케줄러 App의 dispatch는 사람 입력을 받지 않는다. 입력이 섞이면 누가 무엇을 정했는지 흐려지므로 실패한다.
    if ([releaseSequence, requestedBy, approvedBy].some((value) => value !== undefined && value !== "")) {
      fail("CANDIDATE_REFRESH_SCHEDULED_INPUT", `${event} run takes no release sequence or role input`);
    }
    return { evaluatedAt: now.toISOString(), releaseSequence: committed + 1, ...SCHEDULED_RELEASE_ROLES };
  }
  if (event !== PERSON_ROLE_EVENT) fail("CANDIDATE_REFRESH_EVENT", String(event));
  if (typeof releaseSequence !== "string" || !/^[1-9][0-9]*$/u.test(releaseSequence)
    || !Number.isSafeInteger(Number(releaseSequence)) || Number(releaseSequence) <= committed) {
    fail("CANDIDATE_REFRESH_RELEASE_SEQUENCE", `must be an integer greater than committed ${committed}`);
  }
  for (const role of [requestedBy, approvedBy]) {
    if (typeof role !== "string" || !ROLE.test(role)) fail("CANDIDATE_REFRESH_ROLE", JSON.stringify(role));
  }
  if (requestedBy.toLowerCase() === approvedBy.toLowerCase()) fail("CANDIDATE_REFRESH_TWO_PERSON_RULE", requestedBy);
  const roleViolations = releaseRoleEventViolations({ requestedBy, approvedBy, event, actor, triggeringActor });
  if (roleViolations.length > 0) fail("CANDIDATE_REFRESH_ROLE_EVENT", roleViolations.join("; "));
  return { evaluatedAt: now.toISOString(), releaseSequence: Number(releaseSequence), requestedBy, approvedBy };
}

export async function readReleaseCandidateModeArgs({
  repositoryRoot = ROOT,
  gateRunRecord,
  verifySourceBinding,
} = {}) {
  const root = path.resolve(repositoryRoot);
  const buildSpecBytes = await readFile(path.join(root, RELEASE_CANDIDATE_PATHS.buildSpecPath));
  const buildSpec = JSON.parse(buildSpecBytes);
  const releaseRequest = JSON.parse(await readFile(path.join(root, RELEASE_CANDIDATE_PATHS.releaseRequestPath), "utf8"));
  requireNationwide(buildSpec, "RELEASE_CANDIDATE_SCOPE");
  const violations = releaseRequestBindingViolations({
    buildSpec,
    buildSpecSha256: sha256(buildSpecBytes),
    releaseRequest,
    expectedApprovalId: `release-request-${buildSpec.candidateId}`,
  });
  if (typeof releaseRequest.approvalId !== "string" || !APPROVAL_ID.test(releaseRequest.approvalId)) {
    violations.push("approvalId must be a single [A-Za-z0-9._-] token");
  }
  if (violations.length > 0) fail("RELEASE_CANDIDATE_BINDING", violations.join("; "));
  const shouldVerifySourceBinding = verifySourceBinding === undefined
    ? hasSourceBindingInputs(root)
    : Boolean(verifySourceBinding);
  if (shouldVerifySourceBinding) {
    const binding = await assessCandidateSourceBinding({ repositoryRoot: root });
    if (!binding.ok) fail("RELEASE_CANDIDATE_SOURCE_BINDING", binding.reason);
  }
  // #929 D3: gateRun을 결속한 후보는 GitHub run 기록과 대조해 main에서 성공한 그 run일 때만 RC로 보낸다.
  if (releaseRequest.gateRun !== undefined) {
    if (gateRunRecord === undefined) fail("RELEASE_CANDIDATE_GATE_RUN", "record is required for a request with gateRun");
    const recordViolations = gateRunRecordViolations({
      gateRun: releaseRequest.gateRun, run: gateRunRecord, candidateClock: buildSpec.publishedAt,
    });
    if (recordViolations.length > 0) fail("RELEASE_CANDIDATE_GATE_RUN", recordViolations.join("; "));
  } else if (gateRunRecord !== undefined) {
    fail("RELEASE_CANDIDATE_GATE_RUN", "a record was given for a request with no gateRun");
  }
  for (const evidence of [RELEASE_CANDIDATE_PATHS.androidEvidencePath, RELEASE_CANDIDATE_PATHS.strictRouteRegressionPath]) {
    try {
      await access(path.join(root, evidence));
    } catch {
      fail("RELEASE_CANDIDATE_EVIDENCE", evidence);
    }
  }
  return {
    buildSpecPath: RELEASE_CANDIDATE_PATHS.buildSpecPath,
    releaseRequestId: releaseRequest.approvalId,
    releaseRequestPath: RELEASE_CANDIDATE_PATHS.releaseRequestPath,
    androidEvidencePath: RELEASE_CANDIDATE_PATHS.androidEvidencePath,
    strictRouteRegressionPath: RELEASE_CANDIDATE_PATHS.strictRouteRegressionPath,
    allowGaps: "false",
    sourceGovernanceEvaluationAt: "",
  };
}

// data#1084: 승격까지 끝난 후보를 production-publish로 보낼 modeArgs. RC와 같은 저장소 파일·같은 결속 검증을 거치고,
// 후보 RC run과 hub 승격 run의 정확한 id만 더한다. 파일에 없는 값은 입력으로 받지 않는다.
export async function readProductionPublishModeArgs({
  repositoryRoot = ROOT,
  gateRunRecord,
  candidateRunId,
  promotionRunId,
  verifySourceBinding,
} = {}) {
  for (const value of [candidateRunId, promotionRunId]) {
    if (typeof value !== "string" || !/^[1-9]\d*$/u.test(value)) fail("PRODUCTION_PUBLISH_RUN_ID", String(value));
  }
  const modeArgs = await readReleaseCandidateModeArgs({ repositoryRoot, gateRunRecord, verifySourceBinding });
  return { ...modeArgs, candidateRunId, promotionRunId };
}

function options(argv, names, optionalNames = []) {
  const values = {};
  if (argv.length % 2 !== 0 || argv.length < names.length * 2 || argv.length > (names.length + optionalNames.length) * 2) {
    fail("PLAN_RELEASE_CHAIN_ARGUMENTS");
  }
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index]?.startsWith("--") ? argv[index].slice(2) : null;
    if ((!names.includes(name) && !optionalNames.includes(name)) || Object.hasOwn(values, name) || typeof argv[index + 1] !== "string") {
      fail("PLAN_RELEASE_CHAIN_ARGUMENTS");
    }
    values[name] = argv[index + 1];
  }
  if (names.some((name) => !Object.hasOwn(values, name))) fail("PLAN_RELEASE_CHAIN_ARGUMENTS");
  return values;
}

function absoluteOutput(value) {
  if (!path.isAbsolute(value ?? "")) fail("PLAN_RELEASE_CHAIN_ARGUMENTS", "output must be absolute");
  return value;
}

export async function runPlanDatapackReleaseChain({ argv = process.argv.slice(2), repositoryRoot = ROOT, now = () => new Date(), env = process.env } = {}) {
  const [command, ...rest] = argv;
  if (command === "candidate-refresh") {
    const values = options(rest, ["release-sequence", "requested-by", "approved-by", "event", "github-output"], ["actor", "triggering-actor"]);
    const output = absoluteOutput(values["github-output"]);
    const committedBuildSpec = JSON.parse(await readFile(path.join(repositoryRoot, RELEASE_CANDIDATE_PATHS.buildSpecPath), "utf8"));
    const plan = planNationwideCandidateRefresh({
      releaseSequence: values["release-sequence"], requestedBy: values["requested-by"], approvedBy: values["approved-by"],
      committedBuildSpec, now: now(), event: values.event, actor: values.actor, triggeringActor: values["triggering-actor"],
    });
    await appendFile(output, [
      `evaluated_at=${plan.evaluatedAt}`,
      `release_sequence=${plan.releaseSequence}`,
      `requested_by=${plan.requestedBy}`,
      `approved_by=${plan.approvedBy}`,
      "",
    ].join("\n"));
    return plan;
  }
  if (command === "gate-run") {
    const values = options(rest, ["output"]);
    const gateRun = gateRunFromEnvironment(env);
    await writeFile(absoluteOutput(values.output), `${JSON.stringify(gateRun, null, 2)}\n`, { flag: "wx" });
    return gateRun;
  }
  if (command === "check-source-binding") {
    const allowAwaitingRefresh = rest.length === 1 && rest[0] === "--allow-awaiting-refresh";
    if (rest.length > 0 && !allowAwaitingRefresh) fail("PLAN_RELEASE_CHAIN_ARGUMENTS");
    const binding = await assessCandidateSourceBinding({ repositoryRoot });
    if (binding.ok) return binding;
    if (allowAwaitingRefresh && binding.state === CANDIDATE_SOURCE_BINDING_STATES.AWAITING_CANDIDATE_REFRESH) {
      return binding;
    }
    fail("RELEASE_CANDIDATE_SOURCE_BINDING", binding.reason);
  }
  if (command === "release-candidate-mode-args") {
    const verifySourceBindingFlag = rest.includes("--verify-source-binding");
    const filtered = rest.filter((arg) => arg !== "--verify-source-binding");
    const values = options(filtered, ["output"], ["gate-run-record"]);
    const gateRunRecord = values["gate-run-record"] === undefined
      ? undefined
      : JSON.parse(await readFile(absoluteOutput(values["gate-run-record"]), "utf8"));
    const modeArgs = await readReleaseCandidateModeArgs({
      repositoryRoot,
      gateRunRecord,
      ...(verifySourceBindingFlag ? { verifySourceBinding: true } : {}),
    });
    await writeFile(absoluteOutput(values.output), `${JSON.stringify(modeArgs)}\n`, { flag: "wx" });
    return modeArgs;
  }
  if (command === "production-publish-mode-args") {
    const verifySourceBindingFlag = rest.includes("--verify-source-binding");
    const filtered = rest.filter((arg) => arg !== "--verify-source-binding");
    const values = options(filtered, ["output", "candidate-run-id", "promotion-run-id"], ["gate-run-record"]);
    const gateRunRecord = values["gate-run-record"] === undefined
      ? undefined
      : JSON.parse(await readFile(absoluteOutput(values["gate-run-record"]), "utf8"));
    const modeArgs = await readProductionPublishModeArgs({
      repositoryRoot,
      gateRunRecord,
      candidateRunId: values["candidate-run-id"],
      promotionRunId: values["promotion-run-id"],
      ...(verifySourceBindingFlag ? { verifySourceBinding: true } : {}),
    });
    await writeFile(absoluteOutput(values.output), `${JSON.stringify(modeArgs)}\n`, { flag: "wx" });
    return modeArgs;
  }
  return fail("PLAN_RELEASE_CHAIN_ARGUMENTS", `unknown command ${String(command)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.stdout.write(`${JSON.stringify(await runPlanDatapackReleaseChain())}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
