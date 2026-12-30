#!/usr/bin/env node
// ITX-청춘 주요역 정차 구조 가드(MAJOR_STOP_INTEGRITY)를 수집 직후·정기 검사에서 먼저 계산한다.
// - 승격 게이트(itx-promotion-gate.mjs)의 evaluateItxMajorStopGuard와 같은 순수 함수를 쓴다.
//   판정 기준·한도를 새로 만들지 않는다. 승격 게이트는 그대로 유지되고, 이 검사가 먼저 BLOCK을 알린다.
// - 수집 직후: 후보 artifact 경로를 그대로 넘겨 검사한다.
//   정기 검사: 현재 승인 원천 artifact(예: tools/datapack/sources/itx-cheongchun-source-timetable-<17자리>.json)를 넘긴다.
// - BLOCK이면 종료 코드 1로 실패한다. 근거가 모자라면 PASS가 아니라 오류다.
//
// 실행: node tools/datapack/check-itx-major-stop-integrity.mjs \
//   --artifact <itx-source-artifact.json> --output <evidence.json> [--policy <policy.json>] [--now <ISO>]
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import {
  ITX_MAJOR_STOP_GUARD_CHECK_ID,
  ITX_MAJOR_STOP_GUARD_POLICY_VERSION,
  evaluateItxMajorStopGuard,
  parseItxPromotionGatePolicy,
} from "./itx-promotion-gate.mjs";

const DEFAULT_POLICY = "tools/datapack/itx-promotion-gate-policy.json";

function argValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function parseNow(value) {
  const millis = Date.parse(value ?? "");
  if (!Number.isFinite(millis)) throw new Error("now must be an ISO date-time");
  return new Date(millis);
}

export async function runItxMajorStopIntegrityCheck({
  artifactPath,
  policyPath = DEFAULT_POLICY,
  now = new Date(),
} = {}) {
  if (!artifactPath) throw new Error("--artifact is required");
  const [artifactRaw, policyRaw] = await Promise.all([
    readFile(artifactPath, "utf8"),
    readFile(policyPath, "utf8"),
  ]);
  const candidate = JSON.parse(artifactRaw);
  if (candidate?.artifactKind !== "itx-cheongchun-source-timetable") {
    throw new Error("ITX_MAJOR_STOP_INTEGRITY_INVALID: artifactKind");
  }
  if (typeof candidate.artifactId !== "string" || candidate.artifactId === "") {
    throw new Error("ITX_MAJOR_STOP_INTEGRITY_INVALID: artifactId");
  }
  const policy = parseItxPromotionGatePolicy(JSON.parse(policyRaw));
  const checks = evaluateItxMajorStopGuard({ policy, candidate });
  const dayCds = checks.map(({ dayCd }) => dayCd);
  if (JSON.stringify(dayCds) !== JSON.stringify(policy.dayCds)) {
    throw new Error("ITX_MAJOR_STOP_INTEGRITY_INVALID: dayCd coverage");
  }
  const blockedCheckIds = checks
    .filter(({ status }) => status !== "PASS")
    .map(({ id, dayCd }) => `${id}:${dayCd}`);
  const evaluatedAt = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(evaluatedAt.getTime())) throw new Error("now must be a valid Date");
  return {
    schemaVersion: 1,
    artifactKind: "itx-major-stop-integrity-evidence",
    checkId: ITX_MAJOR_STOP_GUARD_CHECK_ID,
    guardPolicyVersion: ITX_MAJOR_STOP_GUARD_POLICY_VERSION,
    policyId: policy.policyId,
    artifact: {
      artifactId: candidate.artifactId,
      sha256: createHash("sha256").update(artifactRaw).digest("hex"),
    },
    checks,
    status: blockedCheckIds.length > 0 ? "BLOCK" : "PASS",
    blockedCheckIds,
    checkedAt: evaluatedAt.toISOString(),
  };
}

async function main() {
  const args = process.argv.slice(2);
  const artifactPath = argValue(args, "--artifact");
  const outputPath = argValue(args, "--output");
  const policyPath = argValue(args, "--policy") ?? DEFAULT_POLICY;
  const now = parseNow(argValue(args, "--now") ?? new Date().toISOString());
  if (!artifactPath || !outputPath) throw new Error("--artifact and --output are required");
  const evidence = await runItxMajorStopIntegrityCheck({ artifactPath, policyPath, now });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o644 });
  console.log(
    `ITX major stop integrity: status=${evidence.status} artifactId=${evidence.artifact.artifactId} ` +
    `checks=${evidence.checks.map(({ dayCd, status }) => `${dayCd}:${status}`).join(",")}`,
  );
  return { evidence, exitCode: evidence.status === "BLOCK" ? 1 : 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main()
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}
