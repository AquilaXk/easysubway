#!/usr/bin/env node
// 정기 원천 갱신 workflow(원천 재확인·광주 보관 시간표·서울 접근성 갱신)의 로컬 사전 검사.
// - 원천 재확인: 판정 뒤 main 이동 시 새 main으로 재기준·재판정하고, 수집 전 defer가 push·실패 보고를 열지 않는 계약.
//   코레일 계획 시각표의 KASI 일시 장애는 보관 공식 달력으로 대체하되 결과에 격하를 남겨 health 치료와 실패를 가른다.
// - 광주 보관 시간표: KASI 일시 장애 때 보관된 공식 달력 대체와 fail-closed(보관본 미커버·비일시 오류), health 격하와 실패 보고 구분.
// - 서울 접근성: 만료된 갱신이 main 이동으로 건너뛰어지면 최신 main에 후속 실행을 dispatch하고 중복 실행을 피한다.
// - 공용 수집 전송: 기본 fetch의 undici connectTimeout(10초) 대신 정한 타임아웃 예산을 연결·헤더·본문에 그대로 쓴다.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const GUARD_TESTS = Object.freeze([
  "tools/ci/decide-source-reverification.test.mjs",
  "tools/ci/source-reverification-workflow.test.mjs",
  "tools/ci/refresh-stage-contracts.test.mjs",
  "tools/ci/scheduled-automation-health.test.mjs",
  "tools/ci/retained-gwangju-timetable-refresh-workflow.test.mjs",
  "tools/ci/seoul-current-accessibility-refresh-workflow.test.mjs",
  "tools/ci/refresh-workflow-pull-request-lifecycle.test.mjs",
  "tools/datapack/fetch-kasi-public-holiday-calendar.test.mjs",
  "tools/datapack/run-retained-gwangju-timetable-refresh.test.mjs",
  "tools/datapack/prepare-retained-gwangju-contract.test.mjs",
  "tools/datapack/run-source-reverification.test.mjs",
  "tools/datapack/run-source-reverification-steps.test.mjs",
  "tools/datapack/run-source-reverification-replay.test.mjs",
  "tools/datapack/lib/native-http-fetch.test.mjs",
]);

export function runGuardTests({ repositoryRoot = REPOSITORY_ROOT, nodePath = process.execPath } = {}) {
  const result = spawnSync(nodePath, ["--test", ...GUARD_TESTS], {
    cwd: repositoryRoot,
    encoding: "utf8",
    env: process.env,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status === 0;
}

async function main() {
  if (!runGuardTests()) {
    console.error("schedule refresh guard tests failed");
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify({ artifactKind: "schedule-refresh-precheck", guardTests: "passed" }));
}

try {
  if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
