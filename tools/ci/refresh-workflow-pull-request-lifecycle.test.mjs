import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createsPullRequest, scanPullRequestCreators } from "./pull-request-creation-scan.mjs";
import { REFRESH_CLAIM_PREFIXES } from "./refresh-open-pr-age.mjs";

// 단독 운영 수명 계약: 자동 갱신·등록·승격·재결속·후보 workflow는 PR·App 토큰·이슈 없이 main에 직접 push한다.
const root = path.resolve(import.meta.dirname, "../..");
const REFRESH_WORKFLOWS = Object.keys(REFRESH_CLAIM_PREFIXES);
const REPORT_FAILURE_SUFFIX = "Report refresh failure summary";
const SEOUL_FOLLOWUP_WORKFLOW = "seoul-current-accessibility-refresh.yml";
const SEOUL_FOLLOWUP_STEP = "Dispatch a follow-up refresh when an expired refresh is skipped by main movement";
const SEOUL_FOLLOWUP_CONDITION = "${{ steps.decision.outputs.state == 'EXPIRED' && (steps.main_guard.outputs.current == 'false' || steps.publish.outputs.published == 'false' || steps.push.outputs.pushed == 'false') }}";

function workflowText(file) {
  return readFileSync(path.join(root, ".github/workflows", file), "utf8");
}

function steps(yml) {
  return yml.split("\n      - name: ").slice(1).map((block) => ({ name: block.split("\n")[0], block }));
}

function ifCondition(block) {
  return /\n        if: (\$\{\{[^\n]*\}\})/u.exec(block)?.[1] ?? null;
}

// 서울 workflow의 EXPIRED 후속 실행 dispatch 1건만 허용한다. 조건과 대상을 좁게 고정하고
// 나머지 갱신 workflow의 dispatch·actions: write 금지는 그대로 둔다.
function assertSeoulFollowupDispatchException(yml) {
  const followup = steps(yml).find(({ name }) => name === SEOUL_FOLLOWUP_STEP);
  assert.ok(followup, `${SEOUL_FOLLOWUP_WORKFLOW}: missing follow-up dispatch step`);
  assert.match(followup.block, /\n        id: followup\n/u);
  assert.equal(ifCondition(followup.block), SEOUL_FOLLOWUP_CONDITION);
  assert.match(followup.block, /\n        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}\n/u);
  assert.equal((yml.match(/gh workflow run\b/gu) ?? []).length, 1, "only one workflow dispatch call in the Seoul workflow");
  assert.match(followup.block, /gh workflow run seoul-current-accessibility-refresh\.yml --repo "\$\{GITHUB_REPOSITORY\}" --ref main\n/u);
  assert.doesNotMatch(followup.block, /gh workflow run[^\n]+\s-f\s/u, "follow-up dispatch takes no inputs");
  assert.match(followup.block, /actions\/workflows\/seoul-current-accessibility-refresh\.yml\/runs/u);
  assert.match(followup.block, /\[\.workflow_runs\[\] \| select\(\.id != \$self and \(\.status != "completed" or \(\.head_sha == \$sha and \.conclusion == "success"\)\)\)\] \| length/u);
  assert.match(followup.block, /if \[\[ "\$\{active_or_succeeded\}" -gt 0 \]\]; then/u);
  assert.match(followup.block, /echo "dispatched=false" >> "\$\{GITHUB_OUTPUT\}"/u);
  assert.match(followup.block, /echo "dispatched=true" >> "\$\{GITHUB_OUTPUT\}"/u);
  assert.doesNotMatch(yml.replace(followup.block, ""), /gh workflow run|\/dispatches|repository_dispatch/u);
  assert.equal((yml.match(/actions:\s*write/gu) ?? []).length, 1, "actions: write is only for the follow-up dispatch");
  assert.match(yml, /\n    permissions:\n      actions: write\n      contents: write\n/u);
}

test("단독 운영 갱신 workflow들은 PR 생성·App 토큰·이슈 쓰기 권한을 갖지 않는다", () => {
  for (const file of REFRESH_WORKFLOWS) {
    const yml = workflowText(file);
    assert.doesNotMatch(yml, /pull-requests:\s*write|issues:\s*write/u, file);
    assert.doesNotMatch(yml, /create-github-app-token|EASYSUBWAY_RELEASE_APP_/u, file);
    assert.doesNotMatch(yml, /gh pr create|gh issue (create|comment|close)/u, file);
    assert.doesNotMatch(yml, /\/dispatches|repository_dispatch/u, file);
    if (file === SEOUL_FOLLOWUP_WORKFLOW) {
      assertSeoulFollowupDispatchException(yml);
      continue;
    }
    assert.doesNotMatch(yml, /gh workflow run/u, file);
    assert.doesNotMatch(yml, /actions:\s*write/u, file);
  }
});

test("서울 workflow의 후속 dispatch 예외는 EXPIRED·--ref main·자기 workflow·중복 방지 조건을 벗어나면 거부된다", () => {
  const yml = workflowText(SEOUL_FOLLOWUP_WORKFLOW);
  assertSeoulFollowupDispatchException(yml);
  assert.throws(() => assertSeoulFollowupDispatchException(yml.replace(SEOUL_FOLLOWUP_CONDITION, "${{ steps.decision.outputs.state == 'DUE' }}")), "EXPIRED가 아니면 dispatch하지 않는다");
  assert.throws(() => assertSeoulFollowupDispatchException(yml.replace("--ref main", "--ref feature")), "최신 main에서만 후속 실행한다");
  assert.throws(() => assertSeoulFollowupDispatchException(yml.replace("gh workflow run seoul-current-accessibility-refresh.yml", "gh workflow run other-workflow.yml")), "자기 workflow만 dispatch한다");
  assert.throws(() => assertSeoulFollowupDispatchException(yml.replace('if [[ "${active_or_succeeded}" -gt 0 ]]; then', "if false; then")), "진행 중·성공 실행이 있으면 중복 dispatch하지 않는다");
  assert.throws(() => assertSeoulFollowupDispatchException(yml.replace("actions: write", "actions: read")), "dispatch 권한은 이 예외에만 있다");
  assert.throws(() => assertSeoulFollowupDispatchException(`${yml}\n# gh workflow run other.yml\n`), "예외 밖 dispatch가 추가되면 거부한다");
});

test("PR을 만드는 파일은 .github/workflows와 .github/actions 전체에 존재하지 않는다", () => {
  assert.deepEqual(scanPullRequestCreators(root), []);
});

test("composite action과 그 스크립트의 PR 생성도 목록 밖이면 잡는다", () => {
  const fixture = mkdtempSync(path.join(os.tmpdir(), "pr-creation-scan-"));
  try {
    const write = (relative, text) => { const file = path.join(fixture, relative); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
    write(".github/workflows/ok.yml", "run: gh pr create\n");
    write(".github/workflows/quiet.yml", "run: gh pr view 1\n");
    write(".github/actions/zz/action.yml", "runs:\n  using: composite\n  steps:\n    - run: gh  pr create\n      shell: bash\n");
    write(".github/actions/zz/open.sh", "gh api repos/x/y/pulls -X POST -f title=t\n");
    write(".github/actions/zz/note.md", "gh pr view 1\n");
    write(".github/workflows/nested/deep.yml", "run: gh pr create\n");
    assert.deepEqual(scanPullRequestCreators(fixture), [
      ".github/actions/zz/action.yml", ".github/actions/zz/open.sh", ".github/workflows/nested/deep.yml", ".github/workflows/ok.yml",
    ]);
    assert.deepEqual(scanPullRequestCreators(path.join(fixture, "missing")), []);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

// 탐지는 철자가 아니라 동작을 본다. 공백·탭·줄 이음(\)으로 갈라 쓴 gh pr create와 gh api로 pulls를 만드는 호출도 PR 생성이다.
test("PR 생성 탐지는 공백·줄 이음·gh api POST 우회를 잡고 읽기 호출은 잡지 않는다", () => {
  const creates = [
    "gh pr create --draft",
    "gh  pr create --draft",
    "gh\tpr\tcreate",
    "gh pr \\\n  create --draft",
    "gh \\\n  pr \\\n  create",
    'GH_TOKEN="${T}" gh pr create --repo x',
    'gh api repos/x/y/pulls -X POST -f title=t',
    'gh api --method POST repos/x/y/pulls',
    'gh api -X=POST "repos/${GITHUB_REPOSITORY}/pulls"',
    'gh api repos/x/y/pulls -f title=t -f head=h -f base=main',
    'gh api repos/x/y/pulls \\\n  --method POST \\\n  --input body.json',
    'gh api "repos/$REPO/pulls" --field title=t',
  ];
  for (const text of creates) assert.equal(createsPullRequest(text), true, JSON.stringify(text));
  const reads = [
    "gh pr view 12 --json state",
    "gh pr list --state open",
    "gh pr close 12 --comment x",
    'gh api "repos/AquilaXk/easysubway-backend/pulls/${BACKEND_PR}"',
    "gh api repos/x/y/pulls --method GET -f state=open",
    "gh api repos/x/y/pulls?state=open",
    "gh api repos/x/y/pulls/12/comments",
    "echo gh pr",
    "",
  ];
  for (const text of reads) assert.equal(createsPullRequest(text), false, JSON.stringify(text));
});

test("모든 갱신 workflow의 마지막 step은 Report refresh failure summary다", () => {
  for (const file of REFRESH_WORKFLOWS) {
    const all = steps(workflowText(file));
    const report = all.findIndex(({ name }) => name.endsWith(REPORT_FAILURE_SUFFIX));
    assert.equal(report, all.length - 1, `${file}: failure summary must be last`);
    const singleFailedOrCancelled = ["current-capital-topology-registration.yml", "source-derivative-rebinding.yml", "itx-current-promotion.yml", "nationwide-candidate-refresh.yml"];
    const failedOrCancelled = singleFailedOrCancelled.includes(file) ? "${{ failure() || cancelled() }}" : "${{ failure() }}";
    const reportCondition = { "source-reverification.yml": "${{ failure() || cancelled() || steps.decision.outputs.overdue_recipes != '' }}" }[file] ?? failedOrCancelled;
    assert.equal(ifCondition(all[report].block), reportCondition, file);
  }
});
