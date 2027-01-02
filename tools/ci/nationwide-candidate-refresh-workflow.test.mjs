import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { assertFailureReportLast, assertNoExpressionInRunScripts, ifCondition, loadWorkflow } from "./refresh-workflow-contract-helpers.mjs";
import { evaluateGithubExpression } from "./github-expression.mjs";

// 전국 후보 갱신 workflow 계약(단독 운영). 입력이 바뀌었을 때(STALE) 또는 사람 명시 요청(FORCED)일 때만 후보를 갱신해 main에 직접 push한다(push 트리거가 RC 체인을 시작한다).
const FILE = "nationwide-candidate-refresh.yml";
const { yml, workflow, job, steps, step } = loadWorkflow(path.resolve(import.meta.dirname, "../.."), FILE);
const PROCEED = "${{ steps.decision.outputs.state == 'STALE' || steps.decision.outputs.state == 'FORCED' || steps.decision.outputs.state == 'RENEWAL_DUE' }}";

function extractStepSecrets(block) {
  const names = new Set();
  for (const match of block.matchAll(/(?<![\w.-])secrets\.([A-Za-z_][A-Za-z0-9_]*)/gu)) {
    names.add(match[1]);
  }
  return [...names].sort();
}

function collectReferencedSecrets(stepList) {
  const entries = [];
  for (const item of stepList) {
    const names = extractStepSecrets(item.block);
    if (names.length > 0) entries.push([item.name, names]);
  }
  return Object.fromEntries(entries);
}

test("트리거: 2시간마다 정기 폴링과 사람 dispatch(2인 역할 입력 유지), push 트리거는 없다", () => {
  assert.deepEqual(Object.keys(workflow.on), ["schedule", "workflow_dispatch"]);
  assert.deepEqual(workflow.on.schedule, [{ cron: "29 */6 * * *" }]);
  assert.deepEqual(Object.keys(workflow.on.workflow_dispatch.inputs), ["releaseSequence", "requestedBy", "approvedBy"]);
});

test("권한은 job에만 주고(actions: read, contents: write), PR·이슈·워크플로 쓰기 권한은 없다", () => {
  assert.deepEqual(workflow.permissions, {});
  assert.equal(Object.keys(workflow.jobs).length, 1);
  assert.deepEqual(job.permissions, {
    actions: "read",
    contents: "write",
  });
  assert.doesNotMatch(yml, /actions:\s*write|pull-requests:\s*write|issues:\s*write|gh pr create|create-github-app-token|automation\//u);
});

test("정기 실행과 스케줄러 dispatch는 저장소 변수가 true일 때만 돌고, 사람 dispatch는 항상 돈다", () => {
  const condition = "${{ github.ref == 'refs/heads/main' && ((github.event_name == 'workflow_dispatch' && github.event.sender.type == 'User') || vars.DATAPACK_SCHEDULED_CANDIDATE_REFRESH == 'true') }}";
  assert.equal(job.if, condition);
  const main = { ref: "refs/heads/main" };
  for (const vars of [{}, { DATAPACK_SCHEDULED_CANDIDATE_REFRESH: "false" }, { DATAPACK_SCHEDULED_CANDIDATE_REFRESH: "true" }]) {
    assert.equal(
      evaluateGithubExpression(condition, { github: { ...main, event_name: "workflow_dispatch", event: { sender: { type: "User" } } }, vars }),
      true,
      `사람 dispatch ${JSON.stringify(vars)}`,
    );
  }
  for (const [event_name, senderType] of [["schedule", undefined], ["workflow_dispatch", "Bot"]]) {
    const github = { ...main, event_name, event: senderType === undefined ? {} : { sender: { type: senderType } } };
    assert.equal(evaluateGithubExpression(condition, { github, vars: {} }), false, `${event_name} 변수 없음`);
    assert.equal(evaluateGithubExpression(condition, { github, vars: { DATAPACK_SCHEDULED_CANDIDATE_REFRESH: "false" } }), false, `${event_name} 변수 false`);
    assert.equal(evaluateGithubExpression(condition, { github, vars: { DATAPACK_SCHEDULED_CANDIDATE_REFRESH: "true" } }), true, `${event_name} 변수 true`);
  }
  assert.equal(
    evaluateGithubExpression(condition, { github: { ref: "refs/heads/feature", event_name: "workflow_dispatch", event: { sender: { type: "User" } } }, vars: {} }),
    false,
    "main이 아닌 ref",
  );
});

test("dispatch 입력은 선택이다: 스케줄러는 입력 없이 깨우고 사람 입력 검증은 plan 단계가 한다", () => {
  for (const input of ["releaseSequence", "requestedBy", "approvedBy"]) {
    assert.equal(workflow.on.workflow_dispatch.inputs[input].required, false, input);
  }
  const validate = step("Validate candidate refresh inputs");
  assert.equal(validate.env.ACTOR, "${{ github.actor }}");
  assert.equal(validate.env.TRIGGERING_ACTOR, "${{ github.triggering_actor }}");
  assert.match(validate.run, /--event "\$\{EVENT_NAME\}" --actor "\$\{ACTOR\}" --triggering-actor "\$\{TRIGGERING_ACTOR\}" --github-output/u);
});

test("판정 step이 입력 검증·후보 생성보다 먼저 돌고 빈 PR·브랜치 입력으로 단독 판정을 수행한다", () => {
  const all = steps();
  const decisionIndex = all.findIndex(({ name }) => name === "Decide whether the nationwide candidate must be refreshed");
  const planIndex = all.findIndex(({ name }) => name === "Validate candidate refresh inputs");
  assert.ok(decisionIndex !== -1 && decisionIndex < planIndex);
  const decision = all[decisionIndex];
  assert.equal(decision.id, "decision");
  assert.equal(decision.env.GH_TOKEN, "${{ github.token }}");
  assert.equal(decision.env.EVENT_NAME, "${{ github.event_name }}");
  assert.equal(decision.env.ACTOR, "${{ github.actor }}");
  assert.equal(decision.env.TRIGGERING_ACTOR, "${{ github.triggering_actor }}");
  assert.match(decision.run, /: > "\$\{decision_root\}\/branches\.txt"/u);
  assert.match(decision.run, /: > "\$\{decision_root\}\/automation-branches\.txt"/u);
  assert.match(decision.run, /printf '\[\]\\n' > "\$\{decision_root\}\/prs\.json"/u);
  assert.match(decision.run, /printf 'CANDIDATE_BASE_SHA=%s\\n' "\$\(git rev-parse HEAD\)" >> "\$\{GITHUB_ENV\}"/u);
  assert.equal(decision.env.SENDER_TYPE, "${{ github.event.sender.type }}");
  assert.equal(decision.env.PRODUCTION_MANIFEST_STATE, "${{ steps.production-manifest.outputs.state }}");
  assert.equal(decision.env.PRODUCTION_MANIFEST_PATH, "${{ steps.production-manifest.outputs.path }}");
  assert.match(decision.run, /node tools\/ci\/decide-nationwide-candidate-refresh\.mjs --event "\$\{EVENT_NAME\}" --actor "\$\{ACTOR\}" --triggering-actor "\$\{TRIGGERING_ACTOR\}" --sender-type "\$\{SENDER_TYPE\}" --repository "\$\{GITHUB_REPOSITORY\}" --prs "[^"]+" --branches "[^"]+" --automation-branches "[^"]+" --active-release-runs "[^"]+" --production-manifest-state "\$\{PRODUCTION_MANIFEST_STATE\}" --production-manifest "\$\{PRODUCTION_MANIFEST_PATH\}" --freshness-policy release\/product-gates\/datapack-freshness-sla\.json --github-output "\$\{GITHUB_OUTPUT\}"/u);
  // single-flight: 진행 중인 릴리즈 workflow(run)가 있으면 정기 갱신을 다음 tick으로 미룬다.
  // 단, push/schedule/exploratory Data Pack Release run은 RC·발행 single-flight 차단 대상에서 제외한다.
  assert.match(decision.run, /for status in in_progress queued waiting pending requested; do/u);
  assert.match(decision.run, /gh api --paginate "repos\/\$\{GITHUB_REPOSITORY\}\/actions\/runs\?branch=main&status=\$\{status\}&per_page=100"/u);
  assert.match(decision.run, /\.name == "Data Pack Release" and \.event == "workflow_dispatch" and \.display_title != "Data Pack Release \(exploratory\)"/u);
  assert.match(decision.run, /Data Pack Release Cross-Repository Chain/u);
  assert.match(decision.run, /jq -s 'add \/\/ \[\]' > "\$\{active_runs_file\}"/u);
  assert.match(all.find(({ name }) => name === "Note ignored stale release runs").run, /ignoring release runs older than 6h/u);
});

test("운영 매니페스트 조회는 판정 전에 돌고 실패를 재시도로 덮지 않는다(fail-closed)", () => {
  const all = steps();
  const fetchIndex = all.findIndex(({ name }) => name === "Fetch production manifest for expiry renewal");
  const decisionIndex = all.findIndex(({ name }) => name === "Decide whether the nationwide candidate must be refreshed");
  assert.ok(fetchIndex !== -1 && fetchIndex < decisionIndex, "매니페스트 조회는 판정보다 먼저여야 한다");
  const fetch = all[fetchIndex];
  assert.equal(fetch.id, "production-manifest");
  assert.equal(fetch.env.DATA_PACK_BASE_URL, "${{ vars.OCI_SERVER_ROUTE_PUBLIC_BASE_URL }}");
  assert.match(fetch.run, /\[\[ ! "\$\{DATA_PACK_BASE_URL\}" =~ \^https:\/\/\[\^\[:space:\]\]\+\$ \]\][\s\S]*?exit 1/u);
  assert.match(fetch.run, /curl -sS --connect-timeout 10 --max-time 30 --write-out '%\{http_code\}' --output "\$\{manifest_path\}" "\$\{DATA_PACK_BASE_URL%\/\}\/catalog\/current\.json"/u);
  assert.match(fetch.run, /200\)[\s\S]*?\[\[ -s "\$\{manifest_path\}" \]\][\s\S]*?state=present/u);
  assert.match(fetch.run, /404\)[\s\S]*?rm -f "\$\{manifest_path\}"[\s\S]*?state=missing/u);
  assert.match(fetch.run, /\*\)[\s\S]*?rm -f "\$\{manifest_path\}"[\s\S]*?exit 1/u);
  assert.equal(fetch["continue-on-error"], undefined);
  assert.doesNotMatch(yml, /continue-on-error/u, "후보 갱신 workflow는 실패를 continue-on-error로 덮지 않는다");
  assert.doesNotMatch(fetch.run, /retry|for attempt|sleep/u, "매니페스트 조회 실패는 재시도로 숨기지 않는다");
});

test("만료 갱신(RENEWAL_DUE)과 앞선 후보 대기(CANDIDATE_AWAITING_PUBLISH)가 summary에 드러난다", () => {
  const renewalNote = step("Note candidate refresh due to expiry renewal");
  assert.equal(ifCondition(renewalNote), "${{ steps.decision.outputs.state == 'RENEWAL_DUE' }}");
  assert.match(renewalNote.run, /PRODUCTION_EXPIRES_AT/u);
  const awaitingNote = step("Note candidate refresh awaiting publish of an already-refreshed candidate");
  assert.equal(ifCondition(awaitingNote), "${{ steps.decision.outputs.state == 'CANDIDATE_AWAITING_PUBLISH' }}");
  assert.match(awaitingNote.run, /PRODUCTION_RELEASE_SEQUENCE[\s\S]*?CANDIDATE_RELEASE_SEQUENCE/u);
  const push = step("Commit and push nationwide candidate directly to main");
  assert.equal(push.env.DECISION_STATE, "${{ steps.decision.outputs.state }}");
  assert.equal(push.env.PRODUCTION_EXPIRES_AT, "${{ steps.decision.outputs.production_expires_at }}");
  assert.match(push.run, /\[\[ "\$\{DECISION_STATE\}" == "RENEWAL_DUE" \]\][\s\S]*?운영 manifest 만료 임박 자동 갱신/u);
});

test("후보 생성·범위 검증·main 직접 push는 STALE 또는 FORCED 또는 RENEWAL_DUE일 때만 돈다", () => {
  for (const name of [
    "Validate candidate refresh inputs",
    "Record the candidate gate run",
    "Refresh nationwide candidate",
    "Verify candidate refresh output scope",
    "Commit and push nationwide candidate directly to main",
  ]) {
    assert.equal(ifCondition(step(name)), PROCEED, name);
  }
});

test("job은 datapack-release-check environment에 묶이고 후보 갱신 step과 홈 저장소 relay만 저장소 자격증명을 읽는다", () => {
  assert.equal(job.environment, "datapack-release-check");
  assert.equal(step("Refresh nationwide candidate").env.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL, "${{ secrets.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL }}");
  const referenced = collectReferencedSecrets(steps());
  assert.deepEqual(referenced, {
    "Open home object storage relay": [
      "HOME_KNOWN_HOSTS", "HOME_MINIO_ACCESS_KEY", "HOME_MINIO_SECRET_KEY",
      "HOME_SSH_KEY", "HOME_SSH_PORT", "HOME_SSH_USER", "TS_OAUTH_CLIENT_ID", "TS_OAUTH_SECRET",
    ],
    "Refresh nationwide candidate": ["EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL"],
    "Commit and push nationwide candidate directly to main": ["AUTOMATION_PUSH_TOKEN"],
  });
  assert.equal(/secrets\./u.test(yml.slice(0, yml.indexOf("\njobs:"))), false);
});

test("push 요약은 STALE 사유를 남기고 실패 요약 보고가 마지막 step이다", () => {
  assert.equal(step("Commit and push nationwide candidate directly to main").env.STALE_PATHS, "${{ steps.decision.outputs.stale_paths }}");
  assert.match(step("Commit and push nationwide candidate directly to main").run, /if \[\[ -n "\$\{STALE_PATHS\}" \]\]; then[\s\S]*?reason="후보 입력 변경/u);
  assertFailureReportLast({ yml, step, file: FILE, condition: "${{ failure() || cancelled() }}" });
});

test("run 스크립트에는 표현식을 직접 넣지 않는다", () => {
  assertNoExpressionInRunScripts({ steps, file: FILE });
});

test("main push step은 safe-bot-push 분리 경로 rebase·출력 허용 목록 검증 후 HEAD:main으로 push하고 head/base에 결속된 증거 블록을 Step Summary에 남긴다", () => {
  const pushStep = step("Commit and push nationwide candidate directly to main");
  assert.equal(pushStep.id, "push");
  const run = pushStep.run;
  assert.match(run, /git commit -m/u);
  assert.match(run, /NATIONWIDE_CANDIDATE_REFRESH_OUTPUTS/u);
  assert.match(run, /node tools\/ci\/safe-bot-push\.mjs/u);
  assert.match(run, /--base-sha "\$\{CANDIDATE_BASE_SHA\}"/u);
  assert.match(run, /--bound-paths "tools\/datapack\/release,tools\/datapack\/sources,tools\/datapack\/source-inventory\.json,tools\/datapack\/fixtures,apps\/mobile\/assets\/datapacks"/u);
  assert.match(run, /--allowed-paths-file "\$\{allowed_paths\}"/u);
  assert.match(run, /--max-attempts 5/u);
  assert.match(run, /echo "pushed=false" >> "\$\{GITHUB_OUTPUT\}"\n\s*exit 0/u);
  assert.match(run, /git diff --name-only "\$\{final_base_sha\}" "\$\{CANDIDATE_HEAD_SHA\}" > "\$\{changed_paths\}"/u);
  assert.match(run, /node tools\/ci\/automation-pr-evidence\.mjs candidate-refresh-block --build-spec tools\/datapack\/release\/candidate-build-spec\.json --changed-paths "\$\{changed_paths\}" --base-sha "\$\{final_base_sha\}" --head-sha "\$\{CANDIDATE_HEAD_SHA\}" --run-url "\$\{GITHUB_SERVER_URL\}\/\$\{GITHUB_REPOSITORY\}\/actions\/runs\/\$\{GITHUB_RUN_ID\}"/u);
  assert.match(run, />> "\$\{GITHUB_STEP_SUMMARY\}"/u);
  assert.match(run, /echo "pushed=true" >> "\$\{GITHUB_OUTPUT\}"/u);
  // 관리자 PAT push가 release-candidate 체인의 push 트리거를 시작하므로 따로 dispatch하지 않는다(RC·체인 중복 시작 방지).
  assert.equal(steps().some(({ name }) => /Dispatch release candidate chain/u.test(name)), false);
  assert.doesNotMatch(JSON.stringify(steps()), /datapack-release-candidate-chain/u);
});

test("등록 대기로 후보를 만들지 않는 실행은 이유를 notice로 남기고 아무것도 쓰지 않는다", () => {
  const waitingReg = step("Note candidate refresh waiting on capital topology registration");
  assert.equal(ifCondition(waitingReg), "${{ steps.decision.outputs.state == 'BLOCKED_BY_PENDING_REGISTRATION' }}");
  assert.match(waitingReg.run, /::notice title=Nationwide candidate refresh::/u);
  assert.equal(waitingReg.env.REGISTRATION_SNAPSHOT, "${{ steps.decision.outputs.registration_snapshot }}");
  assert.doesNotMatch(waitingReg.run, /exit 1/u);
  assert.notEqual(ifCondition(step("Validate candidate refresh inputs")).includes("BLOCKED_BY_PENDING_REGISTRATION"), true);
});

test("ITX 만료는 기지 격하로 건너뛰고 상태 전이 알림만 1회 남긴다", () => {
  const note = step("Note candidate refresh degraded by expired ITX topology source");
  assert.equal(ifCondition(note), "${{ steps.decision.outputs.state == 'DEGRADED_ITX_TOPOLOGY_EXPIRED' }}");
  const finalize = step("Finalize scheduled automation health state");
  assert.equal(ifCondition(finalize), "${{ always() }}");
  assert.equal(finalize.uses, "./.github/actions/scheduled-automation-health-finalize");
  assert.equal(finalize.with.workflow, "nationwide-candidate-refresh.yml");
  assert.equal(finalize.with["job-status"], "${{ job.status }}");
  assert.equal(finalize.with["decision-state"], "${{ steps.decision.outputs.state }}");
  assert.equal(finalize.with["degradation-reason"], "${{ steps.decision.outputs.degradation_reason }}");
  assert.ok(steps().indexOf(finalize) < steps().indexOf(step("Report refresh failure summary")));
});
