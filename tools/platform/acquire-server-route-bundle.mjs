#!/usr/bin/env node

import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  realpath,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import https from "node:https";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  AcquisitionError,
  OBJECT_PATHS,
  buildObjectUrl,
  compareCodePoint,
  failure,
  formatAcquisitionSuccess,
  inspectServerRouteBundlePublicationDescriptor,
  parseJson,
  sameArray,
  validateContract,
  validateHandoff,
} from "./lib/server-route-bundle-contract.mjs";

export {
  AcquisitionError,
  buildObjectUrl,
  formatAcquisitionSuccess,
  inspectServerRouteBundlePublicationDescriptor,
};

const SECOND_READ_CHUNK_BYTES = 64 * 1024;

export async function acquireServerRouteBundle({
  contractPath,
  handoffPath,
  outputRoot,
  fetchObject = fetchHttpsObject,
  beforeSecondRead,
  openOutputFile = open,
  onSecondReadChunk,
}) {
  let stageRoot;
  try {
    const contractBytes = await readRegularFile(
      contractPath,
      "OUTPUT_POLICY_VIOLATION",
    );
    const handoffBytes = await readRegularFile(
      handoffPath,
      "HANDOFF_SHAPE_INVALID",
    );
    const contract = parseJson(contractBytes, "OUTPUT_POLICY_VIOLATION");
    const handoff = parseJson(handoffBytes, "HANDOFF_SHAPE_INVALID");

    validateRuntimeHooks({ beforeSecondRead, openOutputFile, onSecondReadChunk });
    validateContract(contract);
    validateHandoff(handoff, handoffBytes, contract);
    const safeOutputRoot = await validateEmptyOutputRoot(outputRoot);

    stageRoot = await mkdtemp(
      join(safeOutputRoot, ".server-route-bundle-"),
    ).catch(() => {
      throw failure("OUTPUT_POLICY_VIOLATION");
    });
    const objectRoot = join(stageRoot, "objects");
    await mkdir(objectRoot, { mode: 0o700 }).catch(() => {
      throw failure("OUTPUT_POLICY_VIOLATION");
    });

    for (const entry of handoff.publicationReceipt.objects) {
      const url = buildObjectUrl(
        handoff.publicationReceipt.locator.publicBaseUrl,
        entry.objectKey,
      );
      const target = join(objectRoot, entry.path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 }).catch(() => {
        throw failure("OUTPUT_POLICY_VIOLATION");
      });
      await acquireOneObject({ fetchObject, url, entry, target, openOutputFile });
    }

    if (beforeSecondRead !== undefined) {
      if (typeof beforeSecondRead !== "function") {
        throw failure("OUTPUT_POLICY_VIOLATION", 2);
      }
      await beforeSecondRead({
        stageRoot,
        entries: handoff.publicationReceipt.objects.map((entry) => ({ ...entry })),
      });
    }

    await verifySecondRead(
      objectRoot,
      handoff.publicationReceipt.objects,
      onSecondReadChunk,
    );
    const handoffSecondRead = await readRegularFile(
      handoffPath,
      "OBJECT_READ_UNSTABLE",
    );
    if (!handoffBytes.equals(handoffSecondRead)) {
      throw failure("OBJECT_READ_UNSTABLE");
    }

    await writeNewFile(
      join(stageRoot, "handoff.json"),
      handoffBytes,
      openOutputFile,
    );
    const candidateRoot = join(safeOutputRoot, handoff.handoffSha256);
    await rename(stageRoot, candidateRoot).catch(() => {
      throw failure("OUTPUT_POLICY_VIOLATION");
    });
    stageRoot = undefined;

    return {
      handoffSha256: handoff.handoffSha256,
      serverRouteBundleDigest: handoff.platformRelease.serverRouteBundleDigest,
    };
  } catch (error) {
    if (stageRoot !== undefined) {
      await rm(stageRoot, { recursive: true, force: true }).catch(() => {});
    }
    if (error instanceof AcquisitionError) throw error;
    throw failure("CURRENT_OBJECT_UNAVAILABLE");
  }
}

export async function inspectAcquiredServerRouteBundleCandidate({
  contractPath,
  candidateRoot,
  beforeSecondPass,
  onReadChunk,
}) {
  validateInspectionHooks({ beforeSecondPass, onReadChunk });
  const contractBytes = await readRegularFile(
    contractPath,
    "OUTPUT_POLICY_VIOLATION",
  );
  const contract = parseJson(contractBytes, "OUTPUT_POLICY_VIOLATION");
  validateContract(contract);

  const candidate = await inspectCandidateDirectory(candidateRoot);
  const firstTree = await inspectCandidateTree(candidate, "OUTPUT_POLICY_VIOLATION");
  const handoffSnapshot = await readRegularFileSnapshot(
    join(candidate.absoluteRoot, "handoff.json"),
    "HANDOFF_SHAPE_INVALID",
  );
  const handoffBytes = handoffSnapshot.bytes;
  const handoff = parseJson(handoffBytes, "HANDOFF_SHAPE_INVALID");
  validateHandoff(handoff, handoffBytes, contract);
  if (basename(candidate.absoluteRoot) !== handoff.handoffSha256) {
    throw failure("HANDOFF_SHAPE_INVALID", 2);
  }

  await verifyObjectPass(
    candidate.objectRoot,
    handoff.publicationReceipt.objects,
    1,
    onReadChunk,
    "OBJECT_IDENTITY_MISMATCH",
  );
  if (beforeSecondPass !== undefined) {
    await beforeSecondPass({
      candidateRoot: candidate.absoluteRoot,
      entries: handoff.publicationReceipt.objects.map((entry) => ({ ...entry })),
    });
  }
  const secondPassIdentities = await verifyObjectPass(
    candidate.objectRoot,
    handoff.publicationReceipt.objects,
    2,
    onReadChunk,
    "OBJECT_READ_UNSTABLE",
  );

  const handoffSecondSnapshot = await readRegularFileSnapshot(
    join(candidate.absoluteRoot, "handoff.json"),
    "OBJECT_READ_UNSTABLE",
  );
  if (
    !handoffBytes.equals(handoffSecondSnapshot.bytes) ||
    !sameFileIdentity(handoffSnapshot.identity, handoffSecondSnapshot.identity)
  ) {
    throw failure("OBJECT_READ_UNSTABLE");
  }
  const secondTree = await inspectCandidateTree(
    candidate,
    "OBJECT_READ_UNSTABLE",
  );
  if (
    firstTree.inventory !== secondTree.inventory ||
    !sameDirectoryIdentity(firstTree.candidateIdentity, secondTree.candidateIdentity) ||
    !sameDirectoryIdentity(firstTree.objectIdentity, secondTree.objectIdentity) ||
    !sameDirectoryIdentity(firstTree.payloadIdentity, secondTree.payloadIdentity)
  ) {
    throw failure("OBJECT_READ_UNSTABLE");
  }
  await verifyFinalFileIdentities({
    candidate,
    handoffIdentity: handoffSecondSnapshot.identity,
    objectIdentities: secondPassIdentities,
  });
  const finalTree = await inspectCandidateTree(
    candidate,
    "OBJECT_READ_UNSTABLE",
  );
  if (
    secondTree.inventory !== finalTree.inventory ||
    !sameDirectoryIdentity(secondTree.candidateIdentity, finalTree.candidateIdentity) ||
    !sameDirectoryIdentity(secondTree.objectIdentity, finalTree.objectIdentity) ||
    !sameDirectoryIdentity(secondTree.payloadIdentity, finalTree.payloadIdentity)
  ) {
    throw failure("OBJECT_READ_UNSTABLE");
  }

  return {
    handoffSha256: handoff.handoffSha256,
    serverRouteBundleDigest: handoff.platformRelease.serverRouteBundleDigest,
  };
}

async function acquireOneObject({
  fetchObject,
  url,
  entry,
  target,
  openOutputFile,
}) {
  const response = await requestCurrentObject(fetchObject, url, entry);
  validateObjectResponse(response, entry);
  const { size, sha256: actualSha256 } = await streamObjectToFile(
    response.body,
    target,
    entry.sizeBytes,
    openOutputFile,
  );
  if (size === 0 || size !== entry.sizeBytes || actualSha256 !== entry.sha256) {
    throw failure("OBJECT_IDENTITY_MISMATCH");
  }
}

async function requestCurrentObject(fetchObject, url, entry) {
  try {
    return await fetchObject(url, entry);
  } catch {
    throw failure("CURRENT_OBJECT_UNAVAILABLE");
  }
}

function validateObjectResponse(response, entry) {
  if (response?.statusCode !== 200) {
    destroyBody(response?.body);
    throw failure("CURRENT_OBJECT_UNAVAILABLE");
  }
  const headers = normalizeHeaders(response.headers);
  if (
    headers["content-encoding"] !== undefined &&
    headers["content-encoding"].toLowerCase() !== "identity"
  ) {
    destroyBody(response.body);
    throw failure("LOCATOR_POLICY_VIOLATION");
  }
  if (headers["content-length"] !== undefined) {
    const length = headers["content-length"];
    if (!/^(?:0|[1-9]\d*)$/.test(length) || Number(length) !== entry.sizeBytes) {
      destroyBody(response.body);
      throw failure("CURRENT_OBJECT_UNAVAILABLE");
    }
  }
}

async function streamObjectToFile(body, target, expectedSize, openOutputFile) {
  let handle;
  try {
    handle = await openOutputFile(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
      0o600,
    );
  } catch {
    destroyBody(body);
    throw failure("OUTPUT_POLICY_VIOLATION");
  }
  let size = 0;
  const digest = createHash("sha256");
  let streamError;
  try {
    for await (const rawChunk of bodyChunks(body)) {
      const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      size += chunk.length;
      if (size > expectedSize) throw failure("OBJECT_IDENTITY_MISMATCH");
      digest.update(chunk);
      try {
        await writeAll(handle, chunk);
      } catch {
        throw failure("OUTPUT_POLICY_VIOLATION");
      }
    }
  } catch (error) {
    streamError = error instanceof AcquisitionError
      ? error
      : failure("CURRENT_OBJECT_UNAVAILABLE");
  }
  try {
    await handle.close();
  } catch {
    streamError ??= failure("OUTPUT_POLICY_VIOLATION");
  }
  if (streamError !== undefined) {
    destroyBody(body);
    throw streamError;
  }
  return { size, sha256: digest.digest("hex") };
}

async function verifySecondRead(objectRoot, entries, onSecondReadChunk) {
  for (const entry of entries) {
    const identity = await hashRegularFile(
      join(objectRoot, entry.path),
      "OBJECT_READ_UNSTABLE",
      (bytesRead) => onSecondReadChunk?.({ path: entry.path, bytesRead }),
      entry.sizeBytes,
    );
    if (identity.size !== entry.sizeBytes || identity.sha256 !== entry.sha256) {
      throw failure("OBJECT_READ_UNSTABLE");
    }
  }
}

async function verifyObjectPass(
  objectRoot,
  entries,
  pass,
  onReadChunk,
  code,
) {
  const identities = new Map();
  for (const entry of entries) {
    const identity = await hashRegularFile(
      join(objectRoot, entry.path),
      code,
      (bytesRead) => onReadChunk?.({ pass, path: entry.path, bytesRead }),
      entry.sizeBytes,
    );
    if (identity.size !== entry.sizeBytes || identity.sha256 !== entry.sha256) {
      throw failure(code);
    }
    identities.set(entry.path, identity.fileIdentity);
  }
  return identities;
}

async function writeNewFile(path, bytes, openOutputFile) {
  const handle = await openOutputFile(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL,
    0o600,
  ).catch(() => {
    throw failure("OUTPUT_POLICY_VIOLATION");
  });
  let writeError;
  try {
    await handle.writeFile(bytes);
  } catch {
    writeError = failure("OUTPUT_POLICY_VIOLATION");
  }
  try {
    await handle.close();
  } catch {
    writeError ??= failure("OUTPUT_POLICY_VIOLATION");
  }
  if (writeError !== undefined) throw writeError;
}

async function writeAll(handle, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(
      bytes,
      offset,
      bytes.length - offset,
    );
    if (bytesWritten <= 0) throw failure("CURRENT_OBJECT_UNAVAILABLE");
    offset += bytesWritten;
  }
}

async function readRegularFile(path, code) {
  return (await readRegularFileSnapshot(path, code)).bytes;
}

async function readRegularFileSnapshot(path, code) {
  if (typeof path !== "string" || path.length === 0) throw failure(code, 2);
  let handle;
  try {
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const initialStat = await handle.stat({ bigint: true });
    if (!initialStat.isFile()) throw failure(code, 2);
    const bytes = await handle.readFile();
    const finalStat = await handle.stat({ bigint: true });
    const initialIdentity = fileIdentity(initialStat);
    const finalIdentity = fileIdentity(finalStat);
    if (!sameFileIdentity(initialIdentity, finalIdentity)) throw failure(code);
    return { bytes, identity: finalIdentity };
  } catch (error) {
    if (error instanceof AcquisitionError) throw error;
    throw failure(code, 2);
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function hashRegularFile(path, code, onChunk, expectedSize) {
  let handle;
  let initialIdentity;
  try {
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw failure(code, 2);
    initialIdentity = fileIdentity(stat);
    if (
      expectedSize !== undefined &&
      initialIdentity.size !== BigInt(expectedSize)
    ) throw failure(code);
  } catch (error) {
    await handle?.close().catch(() => {});
    if (error instanceof AcquisitionError) throw error;
    throw failure(code, 2);
  }

  const digest = createHash("sha256");
  const buffer = Buffer.allocUnsafe(SECOND_READ_CHUNK_BYTES);
  let size = 0;
  let readError;
  try {
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      size += bytesRead;
      if (expectedSize !== undefined && size > expectedSize) {
        throw failure(code);
      }
      digest.update(buffer.subarray(0, bytesRead));
      onChunk?.(bytesRead);
    }
  } catch {
    readError = failure(code);
  }
  let finalIdentity;
  try {
    finalIdentity = fileIdentity(await handle.stat({ bigint: true }));
    await handle.close();
  } catch {
    readError ??= failure(code);
  }
  if (readError !== undefined) throw readError;
  if (!sameFileIdentity(initialIdentity, finalIdentity)) throw failure(code);
  return { size, sha256: digest.digest("hex"), fileIdentity: finalIdentity };
}

function validateRuntimeHooks({ beforeSecondRead, openOutputFile, onSecondReadChunk }) {
  if (
    (beforeSecondRead !== undefined && typeof beforeSecondRead !== "function") ||
    typeof openOutputFile !== "function" ||
    (onSecondReadChunk !== undefined && typeof onSecondReadChunk !== "function")
  ) throw failure("OUTPUT_POLICY_VIOLATION", 2);
}

function validateInspectionHooks({ beforeSecondPass, onReadChunk }) {
  if (
    (beforeSecondPass !== undefined && typeof beforeSecondPass !== "function") ||
    (onReadChunk !== undefined && typeof onReadChunk !== "function")
  ) throw failure("OUTPUT_POLICY_VIOLATION", 2);
}

async function inspectCandidateDirectory(candidateRoot) {
  if (typeof candidateRoot !== "string" || candidateRoot.length === 0) {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  }
  const absoluteRoot = resolve(candidateRoot);
  const physicalRoot = await realpath(absoluteRoot).catch(() => {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  });
  if (physicalRoot !== absoluteRoot) {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  }
  for (let current = absoluteRoot; ; current = dirname(current)) {
    await readDirectoryIdentity(current, "OUTPUT_POLICY_VIOLATION");
    if (dirname(current) === current) break;
  }
  return {
    absoluteRoot,
    objectRoot: join(absoluteRoot, "objects"),
    payloadRoot: join(absoluteRoot, "objects", "payload"),
  };
}

async function inspectCandidateTree(candidate, code) {
  const candidateIdentity = await readDirectoryIdentity(
    candidate.absoluteRoot,
    code,
  );
  const objectIdentity = await readDirectoryIdentity(candidate.objectRoot, code);
  const payloadIdentity = await readDirectoryIdentity(candidate.payloadRoot, code);
  const candidateChildren = await readExactChildren(candidate.absoluteRoot, code);
  const objectChildren = await readExactChildren(candidate.objectRoot, code);
  const payloadChildren = await readExactChildren(candidate.payloadRoot, code);
  if (
    !sameArray(candidateChildren, ["handoff.json", "objects"]) ||
    !sameArray(objectChildren, [
      "compatibility.json",
      "manifest.json",
      "manifest.signing-input.json",
      "payload",
      "provenance.json",
    ]) ||
    !sameArray(payloadChildren, [
      "accessibility.sqlite.zst",
      "fare.sqlite.zst",
      "timetable.sqlite.zst",
      "topology.sqlite.zst",
    ])
  ) {
    throw failure(code, code === "OUTPUT_POLICY_VIOLATION" ? 2 : 1);
  }
  for (const relativePath of ["handoff.json", ...OBJECT_PATHS.map((path) => join("objects", path))]) {
    await requireRegularNonSymlink(join(candidate.absoluteRoot, relativePath), code);
  }
  return {
    candidateIdentity,
    objectIdentity,
    payloadIdentity,
    inventory: JSON.stringify({ candidateChildren, objectChildren, payloadChildren }),
  };
}

async function readDirectoryIdentity(path, code) {
  try {
    const stat = await lstat(path, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw failure(code, 2);
    return { dev: stat.dev, ino: stat.ino };
  } catch (error) {
    if (error instanceof AcquisitionError) throw error;
    throw failure(code, code === "OUTPUT_POLICY_VIOLATION" ? 2 : 1);
  }
}

async function readExactChildren(path, code) {
  try {
    return (await readdir(path)).sort(compareCodePoint);
  } catch {
    throw failure(code, code === "OUTPUT_POLICY_VIOLATION" ? 2 : 1);
  }
}

async function requireRegularNonSymlink(path, code) {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile()) throw failure(code, 2);
  } catch (error) {
    if (error instanceof AcquisitionError) throw error;
    throw failure(code, code === "OUTPUT_POLICY_VIOLATION" ? 2 : 1);
  }
}

async function verifyFinalFileIdentities({
  candidate,
  handoffIdentity,
  objectIdentities,
}) {
  const reversedObjects = [...objectIdentities.entries()].toReversed();
  for (const [relativePath, expectedIdentity] of reversedObjects) {
    const currentIdentity = await readRegularFileIdentity(
      join(candidate.objectRoot, relativePath),
      "OBJECT_READ_UNSTABLE",
    );
    if (!sameFileIdentity(expectedIdentity, currentIdentity)) {
      throw failure("OBJECT_READ_UNSTABLE");
    }
  }
  const currentHandoffIdentity = await readRegularFileIdentity(
    join(candidate.absoluteRoot, "handoff.json"),
    "OBJECT_READ_UNSTABLE",
  );
  if (!sameFileIdentity(handoffIdentity, currentHandoffIdentity)) {
    throw failure("OBJECT_READ_UNSTABLE");
  }
}

async function readRegularFileIdentity(path, code) {
  let handle;
  try {
    handle = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await handle.stat({ bigint: true });
    if (!stat.isFile()) throw failure(code);
    return fileIdentity(stat);
  } catch (error) {
    if (error instanceof AcquisitionError) throw error;
    throw failure(code);
  } finally {
    await handle?.close().catch(() => {});
  }
}

function fileIdentity(stat) {
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeNs: stat.mtimeNs,
    ctimeNs: stat.ctimeNs,
  };
}

function sameFileIdentity(left, right) {
  return left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs;
}

function sameDirectoryIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

async function validateEmptyOutputRoot(outputRoot) {
  if (typeof outputRoot !== "string" || outputRoot.length === 0) {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  }
  const absoluteRoot = resolve(outputRoot);
  const physicalRoot = await realpath(absoluteRoot).catch(() => {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  });
  if (physicalRoot !== absoluteRoot) {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  }
  const ancestors = [];
  for (let current = absoluteRoot; ; current = dirname(current)) {
    ancestors.push(current);
    if (dirname(current) === current) break;
  }
  for (const current of ancestors.toReversed()) {
    let stat;
    try {
      stat = await lstat(current);
    } catch {
      throw failure("OUTPUT_POLICY_VIOLATION", 2);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw failure("OUTPUT_POLICY_VIOLATION", 2);
    }
  }
  const children = await readdir(absoluteRoot).catch(() => {
    throw failure("OUTPUT_POLICY_VIOLATION", 2);
  });
  if (children.length !== 0) throw failure("OUTPUT_POLICY_VIOLATION", 2);
  return absoluteRoot;
}

function normalizeHeaders(headers = {}) {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => {
      const normalizedValue = Array.isArray(value) ? value.join(",") : String(value);
      return [key.toLowerCase(), normalizedValue];
    }),
  );
}

function bodyChunks(body) {
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return [body];
  if (body && typeof body[Symbol.asyncIterator] === "function") return body;
  throw failure("CURRENT_OBJECT_UNAVAILABLE");
}

function destroyBody(body) {
  if (body && typeof body.destroy === "function") {
    try {
      body.destroy();
    } catch {
      // The typed acquisition error remains authoritative.
    }
  }
}

function fetchHttpsObject(url) {
  return new Promise((resolvePromise, rejectPromise) => {
    const request = https.get(
      url,
      { headers: { "Accept-Encoding": "identity" } },
      (response) => resolvePromise({
        statusCode: response.statusCode,
        headers: response.headers,
        body: response,
      }),
    );
    request.setTimeout(30_000, () => request.destroy());
    request.once("error", rejectPromise);
  });
}

function parseCliArguments(args) {
  if (args.length !== 6) throw failure("OUTPUT_POLICY_VIOLATION", 2);
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index];
    const value = args[index + 1];
    if (
      !["--contract", "--handoff", "--output-root"].includes(name) ||
      Object.hasOwn(values, name) ||
      typeof value !== "string" ||
      value.length === 0
    ) throw failure("OUTPUT_POLICY_VIOLATION", 2);
    values[name] = value;
  }
  if (Object.keys(values).length !== 3) throw failure("OUTPUT_POLICY_VIOLATION", 2);
  return {
    contractPath: values["--contract"],
    handoffPath: values["--handoff"],
    outputRoot: values["--output-root"],
  };
}

async function main() {
  try {
    const result = await acquireServerRouteBundle(parseCliArguments(process.argv.slice(2)));
    process.stdout.write(formatAcquisitionSuccess(result));
  } catch (error) {
    const safeError = error instanceof AcquisitionError
      ? error
      : failure("CURRENT_OBJECT_UNAVAILABLE");
    process.stderr.write(`${safeError.code} ${safeError.message}\n`);
    process.exitCode = safeError.exitCode;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
