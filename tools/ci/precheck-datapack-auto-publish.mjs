#!/usr/bin/env node
// 데이터팩 자동 발행(정기 후보 갱신·만료 전 자동 갱신·fail-closed 가드) 로컬 사전 검사.
// - 가드 계약 테스트(판정 로직·workflow 계약·release 단계 가드)를 이 프로세스의 node로 실행한다.
// - --manifest <경로>를 주면 운영 매니페스트의 남은 수명과 갱신 시점을 같은 판정 함수로 미리 계산해 보여준다.
//   네트워크 조회는 하지 않는다. 운영 확인이 필요하면 curl로 받은 파일 경로를 넘긴다.
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { evaluateProductionManifestRenewal, parseRenewalLeadMillis } from "./decide-nationwide-candidate-refresh.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const GUARD_TESTS = Object.freeze([
  "tools/ci/decide-nationwide-candidate-refresh.test.mjs",
  "tools/ci/nationwide-candidate-refresh-workflow.test.mjs",
  "tools/ci/datapack-expiry-alert-workflow.test.mjs",
  "tools/datapack/check-datapack-expiry-alert.test.mjs",
  "tools/datapack/check-source-freshness-warnings.test.mjs",
  "tools/datapack/lib/source-freshness-warning.test.mjs",
  "tools/ci/datapack-release-workflow.test.mjs",
  "tools/ci/datapack-release-chain.test.mjs",
  "tools/ci/refresh-gitops-journey-runtime.test.mjs",
  "tools/ci/gitops-runtime-refresh-workflow.test.mjs",
]);
const FRESHNESS_POLICY_PATH = "release/product-gates/datapack-freshness-sla.json";

function argValue(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  if (index + 1 >= args.length) throw new Error(`${name} requires a value`);
  return args[index + 1];
}

export async function forecastRenewal({ manifestPath, now = new Date(), repositoryRoot = REPOSITORY_ROOT } = {}) {
  if (typeof manifestPath !== "string" || manifestPath.length === 0) throw new Error("--manifest is required for a renewal forecast");
  const policy = JSON.parse(await readFile(path.resolve(repositoryRoot, FRESHNESS_POLICY_PATH), "utf8"));
  const renewBeforeMs = parseRenewalLeadMillis(policy?.scheduledPipeline?.cadence);
  const manifest = JSON.parse(await readFile(path.resolve(repositoryRoot, manifestPath), "utf8"));
  return { renewBeforeMs, ...evaluateProductionManifestRenewal({ manifest, now, renewBeforeMs }) };
}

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
  const args = process.argv.slice(2);
  const manifestPath = argValue(args, "--manifest");
  if (!runGuardTests()) {
    console.error("datapack auto-publish guard tests failed");
    process.exitCode = 1;
    return;
  }
  const forecast = manifestPath === undefined ? null : await forecastRenewal({ manifestPath });
  console.log(JSON.stringify({ artifactKind: "datapack-auto-publish-precheck", guardTests: "passed", renewalForecast: forecast }));
}

try {
  if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
