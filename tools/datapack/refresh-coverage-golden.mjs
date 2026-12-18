#!/usr/bin/env node
// 정본 해시 골든 파일을 갱신하거나 검사한다.
//
//   node tools/datapack/refresh-coverage-golden.mjs --update  # 골든 갱신
//   node tools/datapack/refresh-coverage-golden.mjs           # 검사만
//
// 서울 접근성 스냅샷 갱신 봇과 원천 재확인 중 정본 fixture 입력을 바꾸는 recipe
// (KRIC 4호선 시간표·공공 정적 노선망 v2)가 자기 커밋에 골든 diff를 포함시키는 절차다.
// CI에서 --update를 켜는 것은 금지한다. CI=true 환경에서는 거부하되,
// 갱신 봇 워크플로 문맥(schedule/workflow_dispatch, main, 명시적 허용
// 신호)일 때만 예외로 허용한다. GitHub Actions의 GITHUB_WORKFLOW는 워크플로
// 파일명이 아니라 워크플로 name 값이다.
// 다른 갱신 봇(KRIC 시설·광주·전국 후보·수도권 토폴로지)과 선택 원천의
// observedDataUpdatedAt을 바꾸지 않는 재확인 recipe는 buildFixture 출력을
// 바꾸지 않으므로 이 스크립트를 부르지 않는다. 반면 수동 등록 도구
// (register-kric-subway-timetable.mjs 등)는 capital-pilot 입력의
// scheduleProvenance와 인벤토리 스냅샷 id를 바꿔 출력이 달라진다. 그 [Data]
// 커밋을 만들 때는 같은 커밋에서 로컬에서 --update를 실행해 골든 diff를 넣는다.
// 빠뜨리면 Data CI의 골든 테스트가 오래된 해시를 실패로 잡아낸다.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const goldenPath = path.join(root, "tools/datapack/testdata/official-source-coverage.sha256");
const testPath = "tools/datapack/lib/official-source-coverage-modules.test.mjs";
const testNamePattern = "분할 전 정본 SHA-256";

function isAllowedBotGoldenUpdate(env) {
  return (
    env.ALLOW_UPDATE_GOLDEN_IN_BOT === "1" &&
    ["Seoul Current Accessibility Refresh", "Source Reverification"].includes(env.GITHUB_WORKFLOW) &&
    (env.GITHUB_EVENT_NAME === "schedule" || env.GITHUB_EVENT_NAME === "workflow_dispatch") &&
    env.GITHUB_REF === "refs/heads/main"
  );
}

const update = process.argv.includes("--update");
if (update && process.env.CI === "true" && !isAllowedBotGoldenUpdate(process.env)) {
  console.error("UPDATE_GOLDEN must not run in CI: refresh the golden in the bot workflow instead.");
  process.exit(1);
}
if (!process.env.EASYSUBWAY_DATA_PACK_BASE_URL) {
  console.error("EASYSUBWAY_DATA_PACK_BASE_URL is required (pinned candidate inputs live in the public data-pack bucket).");
  process.exit(1);
}

const before = update ? readFileSync(goldenPath, "utf8") : null;
const result = spawnSync(
  process.execPath,
  ["--test", `--test-name-pattern=${testNamePattern}`, testPath],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...(update ? { UPDATE_GOLDEN: "1" } : {}) },
  },
);
if (result.error) {
  console.error(`failed to run the coverage golden test: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  if (!update) {
    console.error("coverage golden is stale: run `node tools/datapack/refresh-coverage-golden.mjs --update` in the refresh bot workflow, never in CI.");
  }
  process.exit(result.status);
}
if (update) {
  const after = readFileSync(goldenPath, "utf8");
  console.log(after === before ? "coverage golden unchanged" : "coverage golden updated");
} else {
  console.log("coverage golden is up to date");
}
