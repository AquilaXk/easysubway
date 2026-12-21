#!/usr/bin/env node
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalCallbackMessage } from "./build-release-callback.mjs";
import { readResponseBytesWithLimit } from "./lib/bounded-zlib.mjs";
import { sha256 } from "../lib/hash.mjs";

// 실측·계약 기본값: 백엔드 outage 리허설 계약([60, 480, 3600])과 일치한다.
export const CALLBACK_RETRY_DELAYS_SECONDS = [60, 480, 3600];
// 임의(휴리스틱) 상한: 비신뢰 env 배열 폭주를 막기 위한 재시도 횟수 상한.
const MAX_RETRY_DELAY_COUNT = 10;
// 실측·계약 상한: 리허설 최대 백오프(3600초)를 넘기지 않도록 고정한다.
const MAX_RETRY_DELAY_SECONDS = 3600;

export function parseRetryDelaysSeconds(raw) {
  if (raw === undefined || raw === "") return CALLBACK_RETRY_DELAYS_SECONDS;
  if (typeof raw !== "string") {
    throw new Error("EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS must be a comma-separated list of seconds");
  }
  const parts = raw.split(",");
  if (parts.length > MAX_RETRY_DELAY_COUNT) {
    throw new Error(`EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS exceeds ${MAX_RETRY_DELAY_COUNT} entries`);
  }
  return parts.map((part) => {
    if (!/^\d+$/.test(part)) {
      throw new Error("EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS must contain non-negative integers");
    }
    const seconds = Number(part);
    if (!Number.isSafeInteger(seconds) || seconds > MAX_RETRY_DELAY_SECONDS) {
      throw new Error(`EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS entry exceeds ${MAX_RETRY_DELAY_SECONDS}s`);
    }
    return seconds;
  });
}

const httpClass = (status) => `${Math.floor(status / 100)}XX`;
const retryable = (status) => status === 408 || status === 429 || status >= 500;

function validatedEndpoint(value) {
  const url = new URL(value);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("callback endpoint must use HTTPS except for loopback testing");
  }
  return url.toString();
}

async function currentReleaseState(payload, currentManifestUrl, fetchImpl) {
  const allGatesPassed = [
    payload.publishStatus,
    payload.validatorStatus,
    payload.routeRegressionStatus,
  ].every((status) => status === "PASS");
  if (!allGatesPassed || !currentManifestUrl) return "READY";
  let current;
  try {
    current = await fetchCurrentRelease(currentManifestUrl, fetchImpl);
  } catch {
    return "CURRENT_UNAVAILABLE";
  }
  if (current.releaseSequence > payload.releaseSequence) return "STALE_SUPERSEDED";
  if (current.releaseSequence < payload.releaseSequence) return "CURRENT_UNAVAILABLE";
  if (current.channel !== payload.channel
    || current.manifestSha256 !== payload.manifestSha256) {
    return "IDENTITY_MISMATCH";
  }
  return "READY";
}

async function sendAttempt(endpoint, token, payloadBytes, fetchImpl) {
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: payloadBytes,
      signal: AbortSignal.timeout(15_000),
    });
    return {
      state: response.ok ? "DELIVERED" : retryable(response.status) ? "RETRY" : "STOP",
      httpClass: httpClass(response.status),
      httpStatus: response.status,
    };
  } catch {
    return { state: "RETRY", httpClass: "NETWORK" };
  }
}

export async function sendReleaseCallback({
  payload,
  endpoint,
  token,
  currentManifestUrl,
  retryDelaysSeconds = CALLBACK_RETRY_DELAYS_SECONDS,
  sleep = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000)),
  fetchImpl = fetch,
  onProgress,
}) {
  endpoint = validatedEndpoint(endpoint);
  const payloadBytes = JSON.stringify(payload);
  const artifact = {
    schemaVersion: 1,
    artifactKind: "datapack-release-callback-delivery",
    idempotencyKey: payload.idempotencyKey,
    payloadSha256: sha256(canonicalCallbackMessage(payload)),
    signatureSha256: sha256(payload.callbackVerifier?.value ?? ""),
    attempts: [],
    state: "PENDING",
  };
  const notifyProgress = async (entry) => {
    if (onProgress) await onProgress(artifact, entry);
  };

  for (let index = 0; index <= retryDelaysSeconds.length; index += 1) {
    const currentState = await currentReleaseState(payload, currentManifestUrl, fetchImpl);
    if (currentState === "STALE_SUPERSEDED") {
      artifact.state = currentState;
      artifact.terminalReason = "CURRENT_RELEASE_ADVANCED";
      await notifyProgress(null);
      return artifact;
    }
    if (currentState === "IDENTITY_MISMATCH") {
      artifact.state = "RECONCILIATION_REQUIRED";
      artifact.terminalReason = "CURRENT_RELEASE_IDENTITY_MISMATCH";
      const entry = { attempt: index + 1, httpClass: currentState };
      artifact.attempts.push(entry);
      await notifyProgress(entry);
      return artifact;
    }
    if (currentState === "CURRENT_UNAVAILABLE") {
      const entry = {
        attempt: index + 1,
        httpClass: currentState,
        ...(index < retryDelaysSeconds.length
          ? { nextRetrySeconds: retryDelaysSeconds[index] }
          : {}),
      };
      artifact.attempts.push(entry);
      await notifyProgress(entry);
      if (index < retryDelaysSeconds.length) {
        await sleep(retryDelaysSeconds[index]);
        continue;
      }
      break;
    }

    const attempt = await sendAttempt(endpoint, token, payloadBytes, fetchImpl);
    const entry = {
      attempt: index + 1,
      httpClass: attempt.httpClass,
      ...(attempt.httpStatus === undefined ? {} : { httpStatus: attempt.httpStatus }),
      ...(attempt.state === "RETRY" && index < retryDelaysSeconds.length
        ? { nextRetrySeconds: retryDelaysSeconds[index] }
        : {}),
    };
    artifact.attempts.push(entry);
    if (attempt.state === "DELIVERED") {
      artifact.state = attempt.state;
      await notifyProgress(entry);
      return artifact;
    }
    await notifyProgress(entry);
    if (attempt.state === "STOP") break;
    if (index < retryDelaysSeconds.length) await sleep(retryDelaysSeconds[index]);
  }

  artifact.state = "RECONCILIATION_REQUIRED";
  await notifyProgress(null);
  return artifact;
}

async function fetchCurrentRelease(url, fetchImpl) {
  const response = await fetchImpl(validatedEndpoint(url), {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("current release unavailable");
  const bytes = await readResponseBytesWithLimit(response, { label: "current release manifest" });
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (!Number.isSafeInteger(manifest.releaseSequence) || manifest.releaseSequence < 1
    || typeof manifest.channel !== "string") {
    throw new Error("current release identity invalid");
  }
  return {
    releaseSequence: manifest.releaseSequence,
    channel: manifest.channel,
    manifestSha256: sha256(bytes),
  };
}

function formatProgressLine(artifact, entry) {
  const parts = [`[release-callback]`, `state=${artifact.state}`];
  if (entry) {
    parts.push(`attempt=${entry.attempt}`, `httpClass=${entry.httpClass}`);
    if (entry.httpStatus !== undefined) parts.push(`httpStatus=${entry.httpStatus}`);
    if (entry.nextRetrySeconds !== undefined) parts.push(`nextRetrySeconds=${entry.nextRetrySeconds}`);
  } else if (artifact.terminalReason) {
    parts.push(`terminalReason=${artifact.terminalReason}`);
  }
  return `${parts.join(" ")}\n`;
}

async function main() {
  const { payloadPath, outputPath, githubOutputPath } = runnerPaths(process.env);
  const endpoint = process.env.EASYSUBWAY_DATAPACK_CALLBACK_URL;
  const token = process.env.EASYSUBWAY_DATAPACK_WORKFLOW_TOKEN;
  const dataPackBaseUrl = process.env.EASYSUBWAY_DATA_PACK_BASE_URL;
  if (!endpoint || !token || !dataPackBaseUrl) {
    throw new Error("callback endpoint/token and data pack base URL env are required");
  }
  const retryDelaysSeconds = parseRetryDelaysSeconds(
    process.env.EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS,
  );
  const artifact = await sendReleaseCallback({
    payload: JSON.parse(await readFile(payloadPath, "utf8")),
    endpoint,
    token,
    currentManifestUrl: `${dataPackBaseUrl.replace(/\/$/, "")}/catalog/current.json`,
    retryDelaysSeconds,
    onProgress: async (snapshot, entry) => {
      await writeFile(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);
      process.stderr.write(formatProgressLine(snapshot, entry));
    },
  });
  await writeFile(outputPath, `${JSON.stringify(artifact, null, 2)}\n`);
  await appendFile(githubOutputPath, `state=${artifact.state}\n`);
  if (artifact.state !== "DELIVERED") process.exitCode = 2;
}

function runnerPaths(env) {
  if (!env.RUNNER_TEMP || !env.GITHUB_OUTPUT) {
    throw new Error("RUNNER_TEMP and GITHUB_OUTPUT are required");
  }
  const runnerTemp = path.resolve(env.RUNNER_TEMP);
  const githubOutputPath = path.resolve(env.GITHUB_OUTPUT);
  const relativeGithubOutput = path.relative(runnerTemp, githubOutputPath);
  if (relativeGithubOutput === "" || relativeGithubOutput === ".."
    || relativeGithubOutput.startsWith(`..${path.sep}`) || path.isAbsolute(relativeGithubOutput)) {
    throw new Error("GITHUB_OUTPUT must be inside RUNNER_TEMP");
  }
  const stage = path.join(runnerTemp, "easysubway-datapack-stage");
  return {
    payloadPath: path.join(stage, "release-callback.json"),
    outputPath: path.join(stage, "release-callback-delivery.json"),
    githubOutputPath,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
