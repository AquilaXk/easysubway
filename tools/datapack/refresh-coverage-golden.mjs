#!/usr/bin/env node
// 정본 해시 골든 파일을 갱신하거나 검사한다.
//
//   node tools/datapack/refresh-coverage-golden.mjs --update  # 골든 갱신
//   node tools/datapack/refresh-coverage-golden.mjs           # 검사만
//
// 작업 트리의 source-inventory.json과 capital-pilot-production-source-input.json만
// 읽어 buildFixture 출력 SHA-256을 계산하므로 외부 candidate-inputs 버킷이나
// EASYSUBWAY_DATA_PACK_BASE_URL에 의존하지 않는다.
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
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { sha256 } from "../lib/hash.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import { buildFixture } from "./import-official-sources.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const COVERAGE_GOLDEN_RELATIVE_PATH = "tools/datapack/testdata/official-source-coverage.sha256";
export const COVERAGE_INVENTORY_RELATIVE_PATH = "tools/datapack/source-inventory.json";
export const COVERAGE_CAPITAL_INPUT_RELATIVE_PATH = "tools/datapack/inputs/capital-pilot-production-source-input.json";

export function isAllowedBotGoldenUpdate(env = process.env) {
  return (
    env.ALLOW_UPDATE_GOLDEN_IN_BOT === "1" &&
    ["Seoul Current Accessibility Refresh", "Source Reverification"].includes(env.GITHUB_WORKFLOW) &&
    (env.GITHUB_EVENT_NAME === "schedule" || env.GITHUB_EVENT_NAME === "workflow_dispatch") &&
    env.GITHUB_REF === "refs/heads/main"
  );
}

export function computeCoverageGoldenHash(inventory, capitalPilotInput) {
  const capitalFixtureBytes = Buffer.from(
    `${JSON.stringify(buildFixture(inventory, capitalPilotInput), null, 2)}\n`,
  );
  return sha256(capitalFixtureBytes);
}

export function refreshCoverageGolden({ root = DEFAULT_ROOT, update = false, env = process.env } = {}) {
  if (update && env.CI === "true" && !isAllowedBotGoldenUpdate(env)) {
    throw new Error("UPDATE_GOLDEN must not run in CI: refresh the golden in the bot workflow instead.");
  }

  const inventory = JSON.parse(readFileSync(path.join(root, COVERAGE_INVENTORY_RELATIVE_PATH), "utf8"));
  const capitalPilotInput = JSON.parse(readFileSync(path.join(root, COVERAGE_CAPITAL_INPUT_RELATIVE_PATH), "utf8"));
  const actualHash = computeCoverageGoldenHash(inventory, capitalPilotInput);
  const goldenPath = path.join(root, COVERAGE_GOLDEN_RELATIVE_PATH);
  const before = readFileSync(goldenPath, "utf8");
  const expectedHash = before.trim();

  if (update) {
    const next = `${actualHash}\n`;
    if (next !== before) {
      writeFileSync(goldenPath, next);
    }
    return {
      status: next === before ? "unchanged" : "updated",
      actualHash,
      expectedHash,
    };
  }

  return {
    status: actualHash === expectedHash ? "up-to-date" : "stale",
    actualHash,
    expectedHash,
  };
}

function parseArgs(argv) {
  let update = false;
  let root = DEFAULT_ROOT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--update") {
      update = true;
    } else if (arg === "--root") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error("missing value for --root");
      }
      root = path.resolve(value);
      index += 1;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { update, root };
}

function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  let outcome;
  try {
    outcome = refreshCoverageGolden({ ...options, env: process.env });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }

  if (options.update) {
    console.log(outcome.status === "unchanged" ? "coverage golden unchanged" : "coverage golden updated");
    return;
  }

  if (outcome.status !== "up-to-date") {
    console.error(
      `coverage golden is stale (expected ${outcome.expectedHash}, actual ${outcome.actualHash}): run \`node tools/datapack/refresh-coverage-golden.mjs --update\` in the refresh bot workflow, never in CI.`,
    );
    process.exit(1);
  }
  console.log("coverage golden is up to date");
}

if (isMainModule(import.meta.url)) {
  main();
}
