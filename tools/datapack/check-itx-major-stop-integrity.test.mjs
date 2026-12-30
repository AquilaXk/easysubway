import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  ITX_MAJOR_STOP_GUARD_CHECK_ID,
  ITX_MAJOR_STOP_GUARD_RULES,
} from "./itx-promotion-gate.mjs";
import { runItxMajorStopIntegrityCheck } from "./check-itx-major-stop-integrity.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const POLICY_PATH = path.join(root, "tools/datapack/itx-promotion-gate-policy.json");

function candidateFromStopSequences(byDay) {
  return {
    artifactKind: "itx-cheongchun-source-timetable",
    artifactId: "itx-cheongchun-source-timetable-20261230120000000",
    normalizedSnapshotSets: Object.entries(byDay).map(([dayCd, sequences]) => ({
      dayCd,
      sets: { stopSequenceSet: sequences.map(([trainNumber, directionId, stationIds]) => [dayCd, trainNumber, directionId, stationIds]) },
    })),
  };
}

test("주요역 가드 규칙대로 백양리 뒤 필수역이 빠지면 BLOCK과 사유를 남긴다", async () => {
  const [upRule, downRule] = ITX_MAJOR_STOP_GUARD_RULES;
  const clean = [["1001", upRule.directionId, [upRule.triggerStationId, upRule.requiredStationId]]];
  const blocked = [["1001", upRule.directionId, [upRule.triggerStationId]]];
  const dir = await mkdtemp(path.join(tmpdirRoot(), "itx-major-stop-"));
  try {
    const cleanPath = path.join(dir, "clean.json");
    const blockedPath = path.join(dir, "blocked.json");
    await writeFile(cleanPath, JSON.stringify(candidateFromStopSequences({ 8: clean, 7: clean, 9: clean })));
    await writeFile(blockedPath, JSON.stringify(candidateFromStopSequences({ 8: blocked, 7: clean, 9: clean })));
    const pass = await runItxMajorStopIntegrityCheck({ artifactPath: cleanPath, policyPath: POLICY_PATH, now: new Date("2026-12-30T00:00:00.000Z") });
    assert.equal(pass.status, "PASS");
    assert.deepEqual(pass.blockedCheckIds, []);
    assert.equal(pass.checks.length, 3);
    assert.equal(pass.checkId, ITX_MAJOR_STOP_GUARD_CHECK_ID);
    const fail = await runItxMajorStopIntegrityCheck({ artifactPath: blockedPath, policyPath: POLICY_PATH, now: new Date("2026-12-30T00:00:00.000Z") });
    assert.equal(fail.status, "BLOCK");
    assert.deepEqual(fail.blockedCheckIds, [`${ITX_MAJOR_STOP_GUARD_CHECK_ID}:8`]);
    assert.ok(fail.checks.find(({ dayCd }) => dayCd === "8").observed.reasonCodes.includes(upRule.reasonCode));
    assert.ok(downRule.reasonCode);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI는 BLOCK이면 종료 코드 1로 실패하고 근거 JSON을 남긴다", async () => {
  const [upRule] = ITX_MAJOR_STOP_GUARD_RULES;
  const blocked = [["1001", upRule.directionId, [upRule.triggerStationId]]];
  const dir = await mkdtemp(path.join(tmpdirRoot(), "itx-major-stop-cli-"));
  try {
    const blockedPath = path.join(dir, "blocked.json");
    const outputPath = path.join(dir, "evidence.json");
    await writeFile(blockedPath, JSON.stringify(candidateFromStopSequences({ 8: blocked, 7: blocked, 9: blocked })));
    await assert.rejects(execFileAsync(process.execPath, [
      "tools/datapack/check-itx-major-stop-integrity.mjs",
      "--artifact", blockedPath,
      "--output", outputPath,
      "--now", "2026-12-30T00:00:00.000Z",
    ], { cwd: root }), (error) => error.code === 1);
    const evidence = JSON.parse(await readFile(outputPath, "utf8"));
    assert.equal(evidence.status, "BLOCK");
    assert.equal(evidence.artifact.artifactId, "itx-cheongchun-source-timetable-20261230120000000");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("현재 승인 원천 artifact는 주요역 무결성 검사를 통과한다", async () => {
  const evidence = await runItxMajorStopIntegrityCheck({
    artifactPath: path.join(root, "tools/datapack/sources/itx-cheongchun-source-timetable-20261217193012194.json"),
    policyPath: POLICY_PATH,
    now: new Date("2026-12-30T00:00:00.000Z"),
  });
  assert.equal(evidence.status, "PASS");
  assert.deepEqual(evidence.checks.map(({ dayCd }) => dayCd), ["8", "7", "9"]);
});

test("허용되지 않은 원천 종류는 PASS 없이 거부한다", async () => {
  const dir = await mkdtemp(path.join(tmpdirRoot(), "itx-major-stop-invalid-"));
  try {
    const invalidPath = path.join(dir, "invalid.json");
    await writeFile(invalidPath, JSON.stringify({ artifactKind: "other" }));
    await assert.rejects(
      runItxMajorStopIntegrityCheck({ artifactPath: invalidPath, policyPath: POLICY_PATH }),
      /ITX_MAJOR_STOP_INTEGRITY_INVALID/u,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function tmpdirRoot() {
  return os.tmpdir();
}
