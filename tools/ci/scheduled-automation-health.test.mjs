import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  AUTOMATION_HEALTH_ARTIFACT_KIND, AUTOMATION_HEALTH_ARTIFACT_PREFIX, AUTOMATION_HEALTH_FILE,
  buildHealthState, classifyKnownProviderFailure, emptyProviderCircuit, parseHealthState,
  planHealthStateTransition, planProviderCircuitAction, providerOfRecipe, readPreviousHealthState,
  recordProviderCircuitOutcome, runHealthCli,
} from "./scheduled-automation-health.mjs";

const WORKFLOW = "source-reverification.yml";
const NOW = new Date("2026-12-30T00:00:00.000Z");

test("provider no-openapi-service 응답만 기지 격하로 분류하고 나머지 실패는 null이다", () => {
  assert.equal(classifyKnownProviderFailure("Busan route topology provider resultCode 12; classification=no-openapi-service; rawBytes=166"), "provider-no-openapi-service");
  assert.equal(classifyKnownProviderFailure("NO OPENAPI SERVICE ERROR."), "provider-no-openapi-service");
  assert.equal(classifyKnownProviderFailure("Busan route topology provider resultCode 30; classification=authorization"), null);
  assert.equal(classifyKnownProviderFailure("Busan timetable HTTP 503"), null);
  assert.equal(classifyKnownProviderFailure(undefined), null);
  assert.equal(providerOfRecipe("busan-topology"), "busan");
  assert.equal(providerOfRecipe("kric-capital-timetable"), "kric");
});

test("provider circuit breaker는 연속 실패 후 열리고, 열린 동안 호출을 건너뛰며, 간격이 지나면 trial 1회만 허용한다", () => {
  const policy = { failureThreshold: 2, openDurationMs: 6 * 60 * 60 * 1000, trialCalls: 1 };
  let circuit = emptyProviderCircuit();
  assert.equal(planProviderCircuitAction({ circuit, now: NOW, policy }).action, "call");
  circuit = recordProviderCircuitOutcome({ circuit, outcome: "failure", now: NOW, policy });
  assert.equal(circuit.status, "closed");
  assert.equal(circuit.consecutiveFailures, 1);
  circuit = recordProviderCircuitOutcome({ circuit, outcome: "failure", now: NOW, policy });
  assert.equal(circuit.status, "open");
  assert.equal(circuit.openedAt, NOW.toISOString());
  assert.equal(planProviderCircuitAction({ circuit, now: new Date(NOW.getTime() + 1_000), policy }).action, "skip");
  const trial = planProviderCircuitAction({ circuit, now: new Date(NOW.getTime() + 6 * 60 * 60 * 1000), policy });
  assert.equal(trial.action, "trial");
  assert.equal(trial.circuit.lastTrialAt, new Date(NOW.getTime() + 6 * 60 * 60 * 1000).toISOString());
  assert.equal(planProviderCircuitAction({ circuit: trial.circuit, now: new Date(NOW.getTime() + 6 * 60 * 60 * 1000 + 1_000), policy }).action, "skip");
  const reopened = recordProviderCircuitOutcome({ circuit: trial.circuit, outcome: "failure", now: new Date(NOW.getTime() + 6 * 60 * 60 * 1000 + 1_000), policy });
  assert.equal(reopened.status, "open");
  assert.equal(reopened.lastTrialAt, null);
  const recovered = recordProviderCircuitOutcome({ circuit: trial.circuit, outcome: "success", now: new Date(NOW.getTime() + 6 * 60 * 60 * 1000 + 1_000), policy });
  assert.deepEqual(recovered, emptyProviderCircuit());
});

test("상태 전이는 같은 degraded가 반복되면 알림을 내지 않고, 새 degraded·실패 진입 때만 1회 알린다", () => {
  const first = buildHealthState({ workflow: WORKFLOW, outcome: "DEGRADED", reason: "provider-no-openapi-service", now: NOW });
  assert.equal(first.transition.notify, true);
  assert.equal(first.transition.transitioned, true);
  assert.equal(first.state.since, NOW.toISOString());
  const repeated = buildHealthState({ workflow: WORKFLOW, previous: first.state, outcome: "DEGRADED", reason: "provider-no-openapi-service", now: new Date(NOW.getTime() + 1_000) });
  assert.equal(repeated.transition.notify, false);
  assert.equal(repeated.state.since, NOW.toISOString());
  const otherReason = buildHealthState({ workflow: WORKFLOW, previous: first.state, outcome: "DEGRADED", reason: "itx-topology-expired", now: new Date(NOW.getTime() + 2_000) });
  assert.equal(otherReason.transition.notify, true);
  const recovered = buildHealthState({ workflow: WORKFLOW, previous: otherReason.state, outcome: "OK", now: new Date(NOW.getTime() + 3_000) });
  assert.equal(recovered.transition.notify, false);
  assert.equal(recovered.transition.transitioned, true);
  const failed = buildHealthState({ workflow: WORKFLOW, previous: recovered.state, outcome: "FAILED", reason: "busan-topology:SOURCE_FETCH_FAILED", now: new Date(NOW.getTime() + 4_000) });
  assert.equal(failed.transition.notify, true);
  assert.equal(parseHealthState(failed.state, WORKFLOW).state, "FAILED");
  assert.equal(planHealthStateTransition({ previous: null, outcome: "OK", now: NOW }).notify, false);
});

test("이전 상태 artifact를 workflow run 목록에서 찾아 읽고 없으면 null이다", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "health-state-")); t.after(() => rm(root, { recursive: true, force: true }));
  const state = buildHealthState({ workflow: WORKFLOW, outcome: "DEGRADED", reason: "provider-no-openapi-service", now: NOW }).state;
  const fetchImpl = async () => ({
    ok: true, status: 200,
    text: async () => JSON.stringify({ workflow_runs: [
      { id: 300, status: "completed", created_at: "2026-12-30T01:00:00Z" },
      { id: 200, status: "completed", created_at: "2026-12-29T19:00:00Z" },
    ] }),
  });
  const downloadArtifact = async ({ runId, artifactName, directory }) => {
    assert.equal(artifactName, `${AUTOMATION_HEALTH_ARTIFACT_PREFIX}-${runId}`);
    if (runId === 300) throw new Error("no artifact");
    await writeFile(path.join(directory, AUTOMATION_HEALTH_FILE), JSON.stringify(state));
  };
  const previous = await readPreviousHealthState({ workflowFile: WORKFLOW, repository: "AquilaXk/easysubway", currentRunId: 400, token: "t", fetchImpl, downloadArtifact });
  assert.deepEqual(previous, state);
  const none = await readPreviousHealthState({
    workflowFile: WORKFLOW, repository: "AquilaXk/easysubway", currentRunId: 200, token: "t", fetchImpl,
    downloadArtifact: async () => { throw new Error("missing"); },
  });
  assert.equal(none, null);
  await assert.rejects(readPreviousHealthState({ workflowFile: WORKFLOW, repository: "bad", currentRunId: 1, token: "t", fetchImpl }), /AUTOMATION_HEALTH_INVALID/u);
});

test("CLI record는 결과에서 상태를 정하고 전이 알림 출력을 남기며 다음 record는 같은 degraded를 반복 알리지 않는다", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "health-cli-")); t.after(() => rm(root, { recursive: true, force: true }));
  const previous = path.join(root, "previous.json");
  const result = path.join(root, "result.json");
  const stateOut = path.join(root, "state.json");
  const ghOut = path.join(root, "out.txt");
  await writeFile(previous, "null\n");
  await writeFile(result, JSON.stringify({
    steps: [], evidenceSources: [], failures: [],
    degraded: [{ recipeId: "busan-topology", code: "SOURCE_FETCH_FAILED", detail: "provider resultCode 12", reason: "provider-no-openapi-service" }],
  }));
  await runHealthCli({ argv: ["record", "--workflow", WORKFLOW, "--previous", previous, "--result", result, "--state-output", stateOut, "--github-output", ghOut], now: NOW });
  const first = JSON.parse(await readFile(stateOut, "utf8"));
  assert.equal(first.state, "DEGRADED");
  assert.equal(first.reason, "provider-no-openapi-service");
  assert.match(await readFile(ghOut, "utf8"), /notify=true/u);
  await writeFile(ghOut, "");
  await writeFile(previous, JSON.stringify(first));
  await runHealthCli({ argv: ["record", "--workflow", WORKFLOW, "--previous", previous, "--result", result, "--state-output", stateOut, "--github-output", ghOut], now: new Date(NOW.getTime() + 1_000) });
  assert.match(await readFile(ghOut, "utf8"), /notify=false/u);
  assert.equal(JSON.parse(await readFile(stateOut, "utf8")).since, NOW.toISOString());
  await writeFile(previous, "null\n");
  await runHealthCli({ argv: ["record", "--workflow", WORKFLOW, "--previous", previous, "--decision-state", "DEGRADED_ITX_TOPOLOGY_EXPIRED", "--degradation-reason", "itx-topology-expired", "--job-status", "success", "--state-output", stateOut], now: NOW });
  const degraded = JSON.parse(await readFile(stateOut, "utf8"));
  assert.equal(degraded.state, "DEGRADED");
  assert.equal(degraded.reason, "itx-topology-expired");
  assert.equal(degraded.artifactKind, AUTOMATION_HEALTH_ARTIFACT_KIND);
  await writeFile(previous, "null\n");
  await runHealthCli({ argv: ["record", "--workflow", "retained-gwangju-timetable-refresh.yml", "--previous", previous, "--decision-state", "DEGRADED_KASI_RETAINED_HOLIDAY_FALLBACK", "--degradation-reason", "kasi-holiday-retained-archive-fallback", "--job-status", "success", "--state-output", stateOut], now: NOW });
  const fallback = JSON.parse(await readFile(stateOut, "utf8"));
  assert.equal(fallback.state, "DEGRADED");
  assert.equal(fallback.reason, "kasi-holiday-retained-archive-fallback");
});
