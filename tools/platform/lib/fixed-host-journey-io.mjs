import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { lstat, link, open, rename, unlink } from "node:fs/promises";
import { request as httpsRequest } from "node:https";
import path from "node:path";

import {
  DIGEST,
  isObject,
  matches,
  positiveInteger,
  typed,
  validInstant,
} from "./fixed-host-journey-validation.mjs";

const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024;

export function renderFixedHostNginxConfig(source, fromPort, toPort) {
  if (
    !Buffer.isBuffer(source) ||
    ![[8080, 8082], [8082, 8080]].some(
      ([expectedFrom, expectedTo]) =>
        fromPort === expectedFrom && toPort === expectedTo,
    )
  ) {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(source);
  const from = `proxy_pass http://127.0.0.1:${fromPort};`;
  const to = `proxy_pass http://127.0.0.1:${toPort};`;
  const directProxyCount = text.split(from).length - 1;
  if (text.includes(to)) {
    throw typed("FIXED_HOST_PRECOMMIT_FAILED");
  }
  const upstreamBackendProxyCount =
    text.split("proxy_pass http://easysubway_backend;").length - 1;
  const upstreamPattern =
    /(upstream\s+easysubway_backend\s*\{[^}]*\bserver\s+127\.0\.0\.1:)(\d{1,5})(;[^}]*\})/g;
  const upstreamMatches = [...text.matchAll(upstreamPattern)];
  if (upstreamMatches.length === 0 && upstreamBackendProxyCount === 0) {
    if (directProxyCount !== 3) {
      throw typed("FIXED_HOST_PRECOMMIT_FAILED");
    }
    return Buffer.from(text.replaceAll(from, to), "utf8");
  }
  if (
    upstreamMatches.length !== 1 ||
    upstreamMatches[0][2] !== String(fromPort) ||
    (upstreamBackendProxyCount !== 4 && upstreamBackendProxyCount !== 8) ||
    (directProxyCount !== 3 && directProxyCount !== 4)
  ) {
    throw typed("FIXED_HOST_PRECOMMIT_FAILED");
  }
  const withUpstream = text.replace(
    upstreamPattern,
    (_match, prefix, _port, suffix) => `${prefix}${toPort}${suffix}`,
  );
  return Buffer.from(withUpstream.replaceAll(from, to), "utf8");
}

export class StableHostInput {
  constructor(handle, pathname, identity, bytes) {
    this.handle = handle;
    this.pathname = pathname;
    this.identity = identity;
    this.bytes = bytes;
  }

  static async open(pathname) {
    const handle = await open(
      pathname,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const descriptor = await handle.stat({ bigint: true });
      const entry = await lstat(pathname, { bigint: true });
      if (!validStableIdentity(descriptor) || entry.isSymbolicLink() ||
        !sameStableIdentity(descriptor, entry)) {
        throw new Error("fixed-host input is not a stable regular file");
      }
      const bytes = await handle.readFile();
      const verified = await handle.stat({ bigint: true });
      if (BigInt(bytes.length) !== descriptor.size ||
        !sameStableIdentity(descriptor, verified)) {
        throw new Error("fixed-host input changed while opening");
      }
      return new StableHostInput(handle, pathname, descriptor, bytes);
    } catch (error) {
      await handle.close().catch(() => {});
      throw error;
    }
  }

  async verify() {
    let descriptor;
    let entry;
    try {
      descriptor = await this.handle.stat({ bigint: true });
      entry = await lstat(this.pathname, { bigint: true });
    } catch {
      throw new Error("fixed-host immutable input changed");
    }
    if (!validStableIdentity(descriptor) || entry.isSymbolicLink() ||
      !sameStableIdentity(this.identity, descriptor, entry)) {
      throw new Error("fixed-host immutable input changed");
    }
  }

  close() {
    return this.handle.close().catch(() => {});
  }
}

function validStableIdentity(identity) {
  return identity.isFile() && identity.size > 0n &&
    identity.size <= 1024n * 1024n;
}

function sameStableIdentity(reference, ...candidates) {
  const fields = ["dev", "ino", "mode", "size", "mtimeNs", "ctimeNs"];
  return candidates.every((candidate) =>
    fields.every((field) => reference[field] === candidate[field]));
}

export async function openRegularFile(pathname) {
  const handle = await open(
    pathname,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const identity = await handle.stat({ bigint: true });
    const entry = await lstat(pathname, { bigint: true });
    if (!validStableIdentity(identity) || entry.isSymbolicLink() ||
      !sameStableIdentity(identity, entry)) {
      throw new Error("Nginx target is not a regular file");
    }
    const bytes = await handle.readFile();
    const verified = await handle.stat({ bigint: true });
    if (BigInt(bytes.length) !== identity.size ||
      !sameStableIdentity(identity, verified)) {
      throw new Error("Nginx target changed while opening");
    }
    return {
      bytes,
      mode: Number(identity.mode & 0o777n),
    };
  } finally {
    await handle.close().catch(() => {});
  }
}

export async function atomicReplace(
  target,
  bytes,
  mode,
  suffix,
  syncDirectoryImpl = syncDirectory,
) {
  const candidate = `${target}.${createHash("sha256")
    .update(suffix, "utf8")
    .digest("hex")}.tmp`;
  let handle;
  let targetReplaced = false;
  try {
    handle = await open(
      candidate,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      mode,
    );
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(candidate, target);
    targetReplaced = true;
    await syncDirectoryImpl(path.dirname(target));
  } catch (error) {
    await handle?.close().catch(() => {});
    await unlink(candidate).catch(() => {});
    if (isObject(error)) error.targetReplaced = targetReplaced;
    throw error;
  }
}

export async function syncDirectory(directoryPath) {
  const directory = await open(directoryPath, constants.O_RDONLY);
  try {
    await directory.sync();
  } finally {
    await directory.close().catch(() => {});
  }
}

export function trafficStateIndeterminate(cause, rollbackError) {
  const error = new Error("Nginx traffic target could not be verified", {
    cause: new AggregateError([cause, rollbackError]),
  });
  error.trafficCommitted = true;
  return error;
}

export function parseStoppedContainerState(stdout) {
  let state;
  try {
    state = JSON.parse(stdout);
  } catch {
    throw new Error("canonical stop state is invalid");
  }
  if (
    !isObject(state) ||
    state.Running !== false ||
    state.OOMKilled !== false ||
    ![0, 143].includes(state.ExitCode) ||
    state.Error !== "" ||
    typeof state.FinishedAt !== "string" ||
    !validInstant(state.FinishedAt)
  ) {
    throw new Error("canonical process did not exit through graceful SIGTERM");
  }
  return state;
}

export function probeFixedHostNginxTarget({
  expectedPort,
  instanceIdentity,
  evidenceDigest,
  tupleSha256,
  trafficGeneration,
  serviceToken,
  requestImpl = httpsRequest,
}) {
  if (
    ![[8080, "backend"], [8082, "backend-standby"]].some(
      ([port, identity]) => port === expectedPort && identity === instanceIdentity,
    ) ||
    (evidenceDigest !== undefined && !matches(evidenceDigest, DIGEST)) ||
    (tupleSha256 !== undefined && !matches(tupleSha256, DIGEST)) ||
    (trafficGeneration !== undefined && !positiveInteger(trafficGeneration)) ||
    typeof serviceToken !== "string" || serviceToken.length < 32 ||
    serviceToken.length > 512 ||
    [...serviceToken].some((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint < 0x21 || codePoint >= 0x7f;
    }) ||
    typeof requestImpl !== "function"
  ) {
    return Promise.reject(new Error("Nginx target probe input is invalid"));
  }
  return new Promise((resolveProbe, rejectProbe) => {
    const request = requestImpl({
      host: "127.0.0.1",
      port: 443,
      servername: "easysubway-api.aquilaxk.site",
      agent: false,
      method: "GET",
      path: "/internal/v1/journey/readiness/active",
      headers: {
        Host: "easysubway-api.aquilaxk.site",
        Accept: "application/json",
        Authorization: `Bearer ${serviceToken}`,
      },
    });
    let settled = false;
    const fail = () => {
      if (settled) return;
      settled = true;
      request.destroy();
      rejectProbe(new Error("Nginx active target verification failed"));
    };
    request.setTimeout(5_000, fail);
    request.once("error", fail);
    request.once("response", (response) => {
      const chunks = [];
      let length = 0;
      response.on("data", (chunk) => {
        length += chunk.length;
        if (length > MAX_COMMAND_OUTPUT_BYTES) {
          response.destroy();
          fail();
          return;
        }
        chunks.push(chunk);
      });
      response.once("error", fail);
      response.once("end", () => {
        if (settled) return;
        let value;
        try {
          value = JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
        } catch {
          fail();
          return;
        }
        const contentType = String(response.headers["content-type"] ?? "")
          .toLowerCase()
          .split(";", 1)[0]
          .trim();
        const cacheDirectives = new Set(
          String(response.headers["cache-control"] ?? "")
            .toLowerCase()
            .split(",")
            .map((entry) => entry.trim()),
        );
        if (
          response.statusCode !== 200 ||
          contentType !== "application/json" ||
          !cacheDirectives.has("no-store") ||
          !isObject(value) ||
          value.instanceId !== instanceIdentity ||
          value.servingReady !== true ||
          value.draining !== false ||
          (evidenceDigest !== undefined &&
            value.evidenceSha256 !== evidenceDigest.slice("sha256:".length)) ||
          (tupleSha256 !== undefined &&
            value.releaseTupleSha256 !== tupleSha256.slice("sha256:".length)) ||
          (trafficGeneration !== undefined &&
            value.trafficGeneration !== trafficGeneration)
        ) {
          fail();
          return;
        }
        settled = true;
        resolveProbe();
      });
    });
    request.end();
  });
}

export async function invokeHostCommand(runner, request) {
  const result = await runner(request);
  if (
    !isObject(result) ||
    !(result.status === null || Number.isInteger(result.status)) ||
    !(result.signal === null || typeof result.signal === "string") ||
    typeof result.timedOut !== "boolean" ||
    typeof result.stdout !== "string" ||
    typeof result.stderr !== "string" ||
    result.timedOut || result.status !== 0 || result.signal !== null
  ) {
    throw new Error("fixed-host command failed");
  }
  return result;
}

export function runHostCommand({ command, args, env, timeoutMs }) {
  return new Promise((resolveResult) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const child = spawn(command, args, {
      env,
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      timedOut = true;
      terminateProcessGroup(child, "SIGTERM");
      setTimeout(() => terminateProcessGroup(child, "SIGKILL"), 1_000).unref();
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout = boundedOutput(stdout, chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = boundedOutput(stderr, chunk);
    });
    child.once("error", () => finish(null, null));
    child.once("close", finish);

    function finish(status, signal) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveResult({ status, signal, timedOut, stdout, stderr });
    }
  });
}

function boundedOutput(current, chunk) {
  if (current.length >= MAX_COMMAND_OUTPUT_BYTES) return current;
  return `${current}${chunk.toString("utf8")}`.slice(0, MAX_COMMAND_OUTPUT_BYTES);
}

function terminateProcessGroup(child, signal) {
  try {
    if (process.platform !== "win32" && Number.isInteger(child.pid)) {
      process.kill(-child.pid, signal);
      return;
    }
  } catch {
    // The process may have exited between the timeout and the signal.
  }
  try {
    child.kill(signal);
  } catch {
    // The process may have exited between the timeout and the signal.
  }
}

export async function publishCreateOnlyEvidence(
  directory,
  filename,
  value,
  style,
  {
    openFile = open,
    linkFile = link,
    unlinkFile = unlink,
    syncDirectoryImpl = syncDirectory,
  } = {},
) {
  const target = path.join(directory, filename);
  const bytes = Buffer.from(style === "compact"
    ? `${JSON.stringify(value)}\n`
    : `${JSON.stringify(value, null, 2)}\n`);
  const candidate = path.join(
    directory,
    `.${filename}.${createHash("sha256").update(bytes).digest("hex")}.tmp`,
  );
  let handle;
  let candidateOwned = false;
  let published = false;
  try {
    handle = await openFile(
      candidate,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    candidateOwned = true;
    await handle.writeFile(bytes);
    await handle.sync();
    const identity = await handle.stat();
    if (!identity.isFile() || identity.size !== bytes.length) {
      throw new Error("evidence identity mismatch");
    }
    await handle.close();
    handle = undefined;
    await linkFile(candidate, target);
    published = true;
    await syncDirectoryImpl(directory);
    await unlinkFile(candidate).catch(() => {});
    return target;
  } catch (error) {
    await handle?.close().catch(() => {});
    if (published) {
      try {
        await unlinkFile(target);
        published = false;
        await syncDirectoryImpl(directory);
      } catch {
        if (published) return target;
      }
    }
    if (candidateOwned) await unlinkFile(candidate).catch(() => {});
    throw error;
  }
}
