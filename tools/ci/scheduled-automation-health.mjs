#!/usr/bin/env node
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { downloadArtifactWithGh, readEvidenceFile } from "./collection-run-window.mjs";

export const AUTOMATION_HEALTH_SCHEMA_VERSION = 1;
export const AUTOMATION_HEALTH_ARTIFACT_KIND = "scheduled-automation-health-state";
export const AUTOMATION_HEALTH_ARTIFACT_PREFIX = "scheduled-automation-state";
export const AUTOMATION_HEALTH_FILE = "health-state.json";
export const AUTOMATION_STATES = Object.freeze(["OK", "DEGRADED", "FAILED"]);
export const KNOWN_PROVIDER_DEGRADATION = "provider-no-openapi-service";
export const ITX_TOPOLOGY_EXPIRED_REASON = "itx-topology-expired";
export const PROVIDER_CIRCUIT_POLICY = Object.freeze({
  failureThreshold: 2,
  openDurationMs: 6 * 60 * 60 * 1000,
  trialCalls: 1,
});
export const PROVIDER_CIRCUIT_STATUS = Object.freeze({ CLOSED: "closed", OPEN: "open" });
const HEALTH_READ_LIMIT = 20;
const HEALTH_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MILLIS = 10_000;
const MAX_STATE_FILE_BYTES = 256 * 1024;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nowMillisOf = (value, label) => {
  const millis = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value ?? "");
  if (!Number.isFinite(millis)) throw new Error(`AUTOMATION_HEALTH_INVALID: ${label}`);
  return millis;
};
const isoOrNull = (value, label) => {
  if (value === null || value === undefined) return null;
  return new Date(nowMillisOf(value, label)).toISOString();
};

export function emptyProviderCircuit() {
  return { status: PROVIDER_CIRCUIT_STATUS.CLOSED, consecutiveFailures: 0, openedAt: null, lastTrialAt: null };
}

export function parseProviderCircuit(value) {
  if (!isObject(value)) throw new Error("AUTOMATION_HEALTH_STATE_INVALID: provider circuit must be an object");
  const status = value.status;
  if (status !== PROVIDER_CIRCUIT_STATUS.CLOSED && status !== PROVIDER_CIRCUIT_STATUS.OPEN) {
    throw new Error("AUTOMATION_HEALTH_STATE_INVALID: provider circuit status");
  }
  if (!Number.isSafeInteger(value.consecutiveFailures) || value.consecutiveFailures < 0) {
    throw new Error("AUTOMATION_HEALTH_STATE_INVALID: provider circuit consecutiveFailures");
  }
  const openedAt = isoOrNull(value.openedAt, "provider circuit openedAt");
  const lastTrialAt = isoOrNull(value.lastTrialAt, "provider circuit lastTrialAt");
  if (status === PROVIDER_CIRCUIT_STATUS.OPEN && openedAt === null) {
    throw new Error("AUTOMATION_HEALTH_STATE_INVALID: open provider circuit requires openedAt");
  }
  return { status, consecutiveFailures: value.consecutiveFailures, openedAt, lastTrialAt };
}

export function providerOfRecipe(recipeId) {
  if (typeof recipeId !== "string" || recipeId === "") throw new Error("AUTOMATION_HEALTH_INVALID: recipeId");
  return recipeId.split("-")[0];
}

export function classifyKnownProviderFailure(detail) {
  if (typeof detail !== "string") return null;
  return /(?:classification=no-openapi-service|provider resultCode 12\b|NO[\s_-]*OPENAPI[\s_-]*SERVICE(?:[\s_-]*ERROR)?)/iu.test(detail)
    ? KNOWN_PROVIDER_DEGRADATION
    : null;
}

export function planProviderCircuitAction({ circuit, now = new Date(), policy = PROVIDER_CIRCUIT_POLICY } = {}) {
  const state = circuit === undefined || circuit === null ? emptyProviderCircuit() : parseProviderCircuit(circuit);
  const nowMs = nowMillisOf(now, "now");
  if (state.status === PROVIDER_CIRCUIT_STATUS.CLOSED) return { action: "call", circuit: state };
  const openedAtMs = nowMillisOf(state.openedAt, "openedAt");
  if (nowMs - openedAtMs < policy.openDurationMs) return { action: "skip", circuit: state };
  if (state.lastTrialAt !== null && Date.parse(state.lastTrialAt) >= openedAtMs) return { action: "skip", circuit: state };
  return {
    action: "trial",
    circuit: { ...state, lastTrialAt: new Date(nowMs).toISOString() },
  };
}

export function recordProviderCircuitOutcome({ circuit, outcome, now = new Date(), policy = PROVIDER_CIRCUIT_POLICY } = {}) {
  if (outcome !== "success" && outcome !== "failure") throw new Error("AUTOMATION_HEALTH_INVALID: circuit outcome");
  const state = circuit === undefined || circuit === null ? emptyProviderCircuit() : parseProviderCircuit(circuit);
  const nowMs = nowMillisOf(now, "now");
  if (outcome === "success") return emptyProviderCircuit();
  if (state.status === PROVIDER_CIRCUIT_STATUS.OPEN) {
    return { status: PROVIDER_CIRCUIT_STATUS.OPEN, consecutiveFailures: state.consecutiveFailures + 1, openedAt: new Date(nowMs).toISOString(), lastTrialAt: null };
  }
  const consecutiveFailures = state.consecutiveFailures + 1;
  if (consecutiveFailures >= policy.failureThreshold) {
    return { status: PROVIDER_CIRCUIT_STATUS.OPEN, consecutiveFailures, openedAt: new Date(nowMs).toISOString(), lastTrialAt: null };
  }
  return { status: PROVIDER_CIRCUIT_STATUS.CLOSED, consecutiveFailures, openedAt: null, lastTrialAt: null };
}

export function planHealthStateTransition({ previous = null, outcome, reason = "", now = new Date() } = {}) {
  if (!AUTOMATION_STATES.includes(outcome)) throw new Error("AUTOMATION_HEALTH_INVALID: outcome");
  const previousState = previous?.state ?? "OK";
  const previousReason = previous?.reason ?? "";
  const normalizedReason = outcome === "OK" ? "" : String(reason ?? "");
  const previousKey = previousState === "OK" ? "OK" : `${previousState}:${previousReason}`;
  const nextKey = outcome === "OK" ? "OK" : `${outcome}:${normalizedReason}`;
  const transitioned = previousKey !== nextKey;
  const nowIso = new Date(nowMillisOf(now, "now")).toISOString();
  return {
    state: outcome,
    reason: normalizedReason,
    since: transitioned ? nowIso : (previous?.since ?? nowIso),
    previousState,
    transitioned,
    notify: transitioned && outcome !== "OK",
  };
}

export function buildHealthState({ workflow, previous = null, outcome, reason = "", providers, now = new Date() } = {}) {
  if (typeof workflow !== "string" || workflow === "") throw new Error("AUTOMATION_HEALTH_INVALID: workflow");
  const transition = planHealthStateTransition({ previous, outcome, reason, now });
  const providerEntries = providers === undefined ? (previous?.providers ?? {}) : providers;
  if (!isObject(providerEntries)) throw new Error("AUTOMATION_HEALTH_INVALID: providers");
  const normalizedProviders = Object.fromEntries(
    Object.entries(providerEntries).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([name, circuit]) => [name, parseProviderCircuit(circuit)]),
  );
  return {
    state: {
      schemaVersion: AUTOMATION_HEALTH_SCHEMA_VERSION,
      artifactKind: AUTOMATION_HEALTH_ARTIFACT_KIND,
      workflow,
      state: transition.state,
      reason: transition.reason,
      since: transition.since,
      updatedAt: new Date(nowMillisOf(now, "now")).toISOString(),
      providers: normalizedProviders,
    },
    transition,
  };
}

export function parseHealthState(value, workflow) {
  if (!isObject(value) || value.schemaVersion !== AUTOMATION_HEALTH_SCHEMA_VERSION
    || value.artifactKind !== AUTOMATION_HEALTH_ARTIFACT_KIND || value.workflow !== workflow
    || !AUTOMATION_STATES.includes(value.state) || typeof value.reason !== "string"
    || typeof value.since !== "string" || !Number.isFinite(Date.parse(value.since))
    || typeof value.updatedAt !== "string" || !Number.isFinite(Date.parse(value.updatedAt))
    || !isObject(value.providers)) {
    throw new Error("AUTOMATION_HEALTH_STATE_INVALID: state shape");
  }
  for (const circuit of Object.values(value.providers)) parseProviderCircuit(circuit);
  return value;
}

export function renderHealthAlert({ workflow, state, reason }) {
  return `Scheduled automation state transition for ${workflow}: ${state}${reason ? ` (${reason})` : ""}`;
}

async function readGithubJson(url, token, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MILLIS),
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "x-github-api-version": "2026-03-10",
      },
    });
  } catch {
    throw new Error("AUTOMATION_HEALTH_STATE_READ_FAILED: request failed");
  }
  if (!response || response.ok !== true || response.status !== 200) {
    throw new Error(`AUTOMATION_HEALTH_STATE_READ_FAILED: http ${Number.isSafeInteger(response?.status) ? response.status : "unknown"}`);
  }
  const text = await response.text();
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > HEALTH_RESPONSE_BYTES) {
    throw new Error("AUTOMATION_HEALTH_STATE_READ_FAILED: response body");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("AUTOMATION_HEALTH_STATE_READ_FAILED: response JSON");
  }
}

export async function readPreviousHealthState({
  workflowFile, repository, currentRunId, token, fetchImpl = globalThis.fetch, downloadArtifact = downloadArtifactWithGh,
} = {}) {
  if (typeof workflowFile !== "string" || workflowFile === "" || typeof repository !== "string" || !/^[^/\s]+\/[^/\s]+$/u.test(repository)
    || typeof token !== "string" || token === "" || typeof fetchImpl !== "function") {
    throw new Error("AUTOMATION_HEALTH_INVALID: read arguments");
  }
  const url = new URL(`https://api.github.com/repos/${repository}/actions/workflows/${workflowFile}/runs`);
  url.searchParams.set("branch", "main");
  url.searchParams.set("per_page", String(HEALTH_READ_LIMIT));
  const body = await readGithubJson(url, token, fetchImpl);
  if (!isObject(body) || !Array.isArray(body.workflow_runs)) {
    throw new Error("AUTOMATION_HEALTH_STATE_READ_FAILED: run list shape");
  }
  const runs = body.workflow_runs
    .filter((run) => isObject(run) && Number.isSafeInteger(run.id) && run.id > 0 && run.status === "completed"
      && String(run.id) !== String(currentRunId ?? ""))
    .sort((left, right) => (Date.parse(right.created_at) - Date.parse(left.created_at)) || (right.id - left.id));
  for (const run of runs) {
    const directory = await mkdtemp(path.join(tmpdir(), "automation-health-state-"));
    try {
      await downloadArtifact({ repository, runId: run.id, artifactName: `${AUTOMATION_HEALTH_ARTIFACT_PREFIX}-${run.id}`, directory, token });
      const bytes = await readEvidenceFile(directory, AUTOMATION_HEALTH_FILE, MAX_STATE_FILE_BYTES);
      if (bytes === null) continue;
      let parsed;
      try {
        parsed = JSON.parse(bytes.toString("utf8"));
      } catch {
        throw new Error("AUTOMATION_HEALTH_STATE_INVALID: previous state JSON");
      }
      return parseHealthState(parsed, workflowFile);
    } catch (error) {
      if (error?.message?.startsWith("AUTOMATION_HEALTH_STATE_INVALID")) throw error;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  return null;
}

function parseArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0) throw new Error("AUTOMATION_HEALTH_ARGUMENTS: missing command");
  const [command, ...rest] = argv;
  if (rest.length % 2 !== 0) throw new Error("AUTOMATION_HEALTH_ARGUMENTS: malformed arguments");
  const values = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    if (typeof key !== "string" || !key.startsWith("--") || Object.hasOwn(values, key)) {
      throw new Error("AUTOMATION_HEALTH_ARGUMENTS: malformed arguments");
    }
    values[key] = rest[index + 1];
  }
  return { command, values };
}

async function readJsonFile(file, label) {
  let text;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new Error(`AUTOMATION_HEALTH_INVALID: ${label}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`AUTOMATION_HEALTH_INVALID: ${label}`);
  }
}

async function deriveOutcome({ resultPath, jobStatus, decisionState, degradationReason }) {
  if (typeof resultPath === "string" && resultPath !== "") {
    let result = null;
    try {
      result = JSON.parse(await readFile(resultPath, "utf8"));
    } catch {
      result = null;
    }
    if (isObject(result) && Array.isArray(result.steps) && Array.isArray(result.failures)) {
      if (result.failures.length > 0) {
        const first = result.failures[0];
        return { outcome: "FAILED", reason: `${first?.recipeId ?? "unknown"}:${first?.code ?? "UNKNOWN"}` };
      }
      if (Array.isArray(result.degraded) && result.degraded.length > 0) {
        const first = result.degraded[0];
        return { outcome: "DEGRADED", reason: typeof first?.reason === "string" && first.reason !== "" ? first.reason : "degraded" };
      }
      return { outcome: "OK", reason: "" };
    }
  }
  if (typeof jobStatus === "string" && jobStatus !== "" && jobStatus !== "success") {
    return { outcome: "FAILED", reason: `workflow-${jobStatus}` };
  }
  if (decisionState === "DEGRADED_ITX_TOPOLOGY_EXPIRED") {
    return { outcome: "DEGRADED", reason: degradationReason || ITX_TOPOLOGY_EXPIRED_REASON };
  }
  // 거절된 작업 없이 기록된 기지 격하(예: DEGRADED_KASI_RETAINED_HOLIDAY_FALLBACK). 상태 이름에서 소문자 사유를 파생한다.
  if (typeof decisionState === "string" && decisionState.startsWith("DEGRADED_") && decisionState.length > "DEGRADED_".length) {
    const derived = decisionState.slice("DEGRADED_".length).toLowerCase().replaceAll("_", "-");
    return { outcome: "DEGRADED", reason: degradationReason || derived || "degraded" };
  }
  return { outcome: "OK", reason: "" };
}

export async function runHealthCli({ argv = process.argv.slice(2), env = process.env, now = new Date(), fetchImpl = globalThis.fetch, downloadArtifact = downloadArtifactWithGh } = {}) {
  const { command, values } = parseArgv(argv);
  if (command === "read") {
    const workflow = values["--workflow"];
    const output = values["--output"];
    if (typeof workflow !== "string" || workflow === "" || typeof output !== "string" || output === "") {
      throw new Error("AUTOMATION_HEALTH_ARGUMENTS: read requires --workflow and --output");
    }
    let previous = null;
    try {
      previous = await readPreviousHealthState({
        workflowFile: workflow, repository: env.GITHUB_REPOSITORY, currentRunId: env.GITHUB_RUN_ID, token: env.GITHUB_TOKEN, fetchImpl, downloadArtifact,
      });
    } catch (error) {
      console.log(`::notice title=Scheduled automation health::${error instanceof Error ? error.message : String(error)}`);
    }
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(previous, null, 2)}\n`, { mode: 0o644 });
    return { previous };
  }
  if (command === "record") {
    const workflow = values["--workflow"];
    const output = values["--state-output"];
    if (typeof workflow !== "string" || workflow === "" || typeof output !== "string" || output === "") {
      throw new Error("AUTOMATION_HEALTH_ARGUMENTS: record requires --workflow and --state-output");
    }
    const previousFile = values["--previous"];
    const previous = typeof previousFile === "string" && previousFile !== "" && previousFile !== "none"
      ? await readJsonFile(previousFile, "previous")
      : null;
    const parsedPrevious = previous === null ? null : parseHealthState(previous, workflow);
    const providers = typeof values["--providers"] === "string" && values["--providers"] !== ""
      ? await readJsonFile(values["--providers"], "providers")
      : undefined;
    const derived = await deriveOutcome({
      resultPath: values["--result"], jobStatus: values["--job-status"],
      decisionState: values["--decision-state"], degradationReason: values["--degradation-reason"],
    });
    const { state, transition } = buildHealthState({
      workflow, previous: parsedPrevious, outcome: derived.outcome, reason: derived.reason, providers: providers ?? undefined, now,
    });
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o644 });
    if (typeof values["--github-output"] === "string" && values["--github-output"] !== "") {
      await appendFile(values["--github-output"], [
        `state=${transition.state}`,
        `previous_state=${transition.previousState}`,
        `reason=${transition.reason}`,
        `notify=${transition.notify}`,
        `transitioned=${transition.transitioned}`,
        "",
      ].join("\n"));
    }
    console.log(JSON.stringify({ workflow, ...transition }));
    return { state, transition };
  }
  throw new Error("AUTOMATION_HEALTH_ARGUMENTS: unknown command");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runHealthCli().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
