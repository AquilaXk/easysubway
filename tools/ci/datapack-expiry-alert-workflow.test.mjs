import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { parseWorkflowYaml } from "./refresh-workflow-contract-helpers.mjs";

// #1001: workflow_dispatch로 수동 실행할 때 두 job이 모두 돌지 않도록 dispatch 입력 target으로 job을 고른다. 기본값 all은 두 job을 모두 실행한다.
const yml = readFileSync(path.resolve(import.meta.dirname, "../../.github/workflows/datapack-expiry-alert.yml"), "utf8");
const workflow = parseWorkflowYaml(yml);
const datapackJob = workflow.jobs["datapack-expiry-alert"];
const step = (name) => datapackJob.steps.find((candidate) => candidate.name === name);

test("트리거: 정기 실행 둘과 dispatch, dispatch는 target 입력으로 job을 고르고 기본값은 all이다", () => {
  assert.match(yml, /^on:\n  schedule:\n    - cron: "23 \*\/4 \* \* \*"\n    - cron: "41 0 \* \* \*"\n  workflow_dispatch:\n    inputs:\n      target:\n/mu);
  const inputs = /\n      target:\n((?:        .*\n)+)/u.exec(yml)?.[1] ?? "";
  assert.match(inputs, /\n?        type: choice\n/u);
  assert.match(inputs, /\n        default: all\n/u);
  assert.match(inputs, /\n        required: false\n/u);
  assert.match(inputs, /\n        options:\n          - all\n          - datapack-expiry\n          - provider-approval\n/u);
});

test("provider 승인 만료 job은 dispatch target이 all·provider-approval이거나 전환 변수 활성 상태의 하루 한 번 정기 실행일 때만 돈다", () => {
  assert.match(yml, /\n  provider-approval-expiry:\n    if: \$\{\{ \(github\.event_name == 'workflow_dispatch' && \(inputs\.target == 'all' \|\| inputs\.target == 'provider-approval'\)\) \|\| \(github\.event\.schedule == '41 0 \* \* \*' && vars\.MONOREPO_SCHEDULED_AUTOMATION_ENABLED == 'true'\) \}\}\n/u);
});

test("데이터팩 만료 점검 job은 dispatch target이 all·datapack-expiry이거나 전환 변수 활성 상태의 4시간 정기 실행일 때만 돈다", () => {
  assert.match(yml, /\n  datapack-expiry-alert:\n    if: \$\{\{ \(github\.event_name == 'workflow_dispatch' && \(inputs\.target == 'all' \|\| inputs\.target == 'datapack-expiry'\)\) \|\| \(github\.event\.schedule == '23 \*\/4 \* \* \*' && vars\.MONOREPO_SCHEDULED_AUTOMATION_ENABLED == 'true'\) \}\}\n/u);
});

test("run 이름에 target이 들어가 dispatch 종류를 구분하고, 같은 target의 중복 dispatch는 실행 중인 점검을 취소하지 않는다", () => {
  assert.match(yml, /\nrun-name: \$\{\{ github\.workflow \}\} \(\$\{\{ inputs\.target \|\| github\.event_name \}\}\)\n/u);
  assert.match(yml, /^name: Data Pack Expiry Alert\n/u);
});

test("같은 시각에 target이 다른 dispatch 둘이 서로를 취소하지 않도록 concurrency 그룹에 target을 넣는다", () => {
  assert.match(yml, /\nconcurrency:\n  group: datapack-expiry-alert-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}-\$\{\{ github\.event\.schedule \|\| inputs\.target \|\| github\.event_name \}\}\n  cancel-in-progress: false\n/u);
});

test("dispatch 입력은 job if 조건에서만 쓰고 셸 스크립트에 펼치지 않는다", () => {
  const lines = yml.split("\n").filter((line) => line.includes("inputs.target"));
  const jobConditions = lines.filter((line) => line.startsWith("    if: "));
  assert.equal(jobConditions.length, 2);
  assert.equal(lines.length, 4, "두 job if, concurrency 그룹, run-name 말고는 쓰지 않는다");
});

test("원천 조기 경고는 새 워크플로 없이 같은 4시간 만료 점검 job에서 돌고 CLI 종료 코드 1을 critical 실패로 드러낸다", () => {
  const check = step("Data Pack Expiry Alert / Check source freshness warnings");
  assert.ok(check, "source freshness warning step");
  assert.equal(check.id, "source-warnings");
  assert.match(check.run, /node tools\/datapack\/check-source-freshness-warnings\.mjs/u);
  assert.match(check.run, /--ledger tools\/datapack\/release\/source-snapshots\.json/u);
  assert.match(check.run, /--coverage-contract tools\/datapack\/itx-cheongchun-coverage-contract\.json/u);
  assert.match(check.run, /--output "\$\{EASYSUBWAY_SOURCE_FRESHNESS_WARNINGS_EVIDENCE\}"/u);
  assert.match(check.run, /--prom-output "\$\{EASYSUBWAY_SOURCE_FRESHNESS_WARNINGS_PROM\}"/u);
  assert.match(check.run, /--github-output "\$\{GITHUB_OUTPUT\}" \|\| warning_status=\$\?/u);
  assert.match(check.run, /if \[\[ ! -f "\$\{EASYSUBWAY_SOURCE_FRESHNESS_WARNINGS_EVIDENCE\}" \|\| ! -f "\$\{EASYSUBWAY_SOURCE_FRESHNESS_WARNINGS_PROM\}" \]\]; then[\s\S]*?exit 1/u);
  assert.match(check.run, /if \[\[ "\$\{warning_status\}" -ne 0 && "\$\{warning_status\}" -ne 1 \]\]; then[\s\S]*?exit "\$\{warning_status\}"[\s\S]*?fi/u);
  assert.equal(datapackJob.outputs.source_warning_status, "${{ steps.source-warnings.outputs.status }}");
  assert.equal(datapackJob.outputs.source_warning_severity, "${{ steps.source-warnings.outputs.severity }}");
  const fail = step("Data Pack Expiry Alert / Fail run on critical source freshness");
  assert.ok(fail, "critical source freshness failure step");
  assert.equal(fail.if, "${{ steps.source-warnings.outputs.severity == 'critical' }}");
  assert.match(fail.run, /exit 1/u);
  assert.equal(workflow.jobs["provider-approval-expiry"].steps.some(({ name }) => name === check.name), false);
});

test("원천 조기 경고는 FIRING이면 기존 Slack 채널로 이스케이프된 JSON payload를 보낸다", () => {
  const notify = step("Data Pack Expiry Alert / Notify Slack on source freshness warnings");
  assert.ok(notify, "source freshness Slack step");
  assert.equal(notify.if, "${{ steps.source-warnings.outputs.status == 'FIRING' && env.SLACK_RELEASE_WEBHOOK_URL != '' }}");
  assert.equal(notify.uses, "slackapi/slack-github-action@dcb1066f776dd043e64d0e8ba94ca15cc7e1875d");
  assert.equal(notify.env.SLACK_PAYLOAD, "${{ steps.source-warnings.outputs.payload }}");
  assert.equal(notify.with.webhook, "${{ env.SLACK_RELEASE_WEBHOOK_URL }}");
  assert.equal(notify.with["webhook-type"], "incoming-webhook");
  assert.equal(notify.with.payload, "${{ env.SLACK_PAYLOAD }}");
  assert.doesNotMatch(notify.block, /steps\.source-warnings\.outputs\.(?:severity|summary|details)/u);
  const skip = step("Data Pack Expiry Alert / Skip missing Slack webhook for source warnings");
  assert.ok(skip, "source freshness missing webhook notice step");
  assert.equal(skip.if, "${{ steps.source-warnings.outputs.status == 'FIRING' && env.SLACK_RELEASE_WEBHOOK_URL == '' }}");
});

test("source freshness warning evidence와 Prometheus textfile은 같은 만료 점검 증거 artifact에 함께 올라간다", () => {
  const upload = step("Data Pack Expiry Alert / Upload evidence artifact");
  assert.ok(upload, "expiry evidence upload step");
  assert.match(upload.with.path, /source-freshness-warnings\.json/u);
  assert.match(upload.with.path, /source-freshness-warnings\.prom/u);
});

test("데이터팩 만료 점검은 운영 manifest와 함께 번들 데이터팩 index 만료도 검사한다", () => {
  const check = step("Data Pack Expiry Alert / Check expiry alert");
  assert.ok(check, "expiry alert check step");
  assert.match(check.run, /--manifest "\$\{EASYSUBWAY_DATAPACK_EXPIRY_MANIFEST\}"/u);
  assert.match(check.run, /--bundled-index "apps\/mobile\/assets\/datapacks\/index\.json"/u);
  assert.match(check.run, /--output "\$\{EASYSUBWAY_DATAPACK_EXPIRY_EVIDENCE\}"/u);
  assert.match(check.run, /--policy "\$\{EASYSUBWAY_DATAPACK_FRESHNESS_POLICY\}"/u);
});

test("EASYSUBWAY_ENV 시크릿 또는 BASE_URL 누락 시 조용히 통과하지 않고 fail-closed로 실패한다", () => {
  const restore = step("Data Pack Expiry Alert / Restore GitHub Actions dotenv secret");
  assert.ok(restore, "restore-env step");
  assert.doesNotMatch(restore.run, /enabled=false/u, "시크릿 누락을 enabled=false로 조용히 건너뛰면 안 된다");
  assert.doesNotMatch(restore.run, /exit 0/u, "시크릿 누락 분기에서 exit 0으로 조용히 종료하면 안 된다");
  assert.match(restore.run, /if \[\[ -z "\$\{EASYSUBWAY_ENV_SECRET\}" \]\]; then[\s\S]*?::error[^\n]*[\s\S]*?exit 1/u);
  assert.match(restore.run, /if \[\[ -z "\$\{base_url\}" \]\]; then[\s\S]*?::error[^\n]*[\s\S]*?exit 1/u);

  const download = step("Data Pack Expiry Alert / Download production manifest");
  assert.ok(download, "download manifest step");
  assert.match(download.run, /-H 'Cache-Control: no-cache'/u);
});
