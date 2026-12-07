import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, open, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { sha256 } from "../../lib/hash.mjs";
import { CAPITAL_TOPOLOGY_REVERIFICATION_PATH_PATTERN } from "./capital-route-topology-snapshot-id.mjs";

const SHA256 = /^[0-9a-f]{64}$/u;
const execFileAsync = promisify(execFile);
const defaultRepoRoot = path.resolve(import.meta.dirname, "../../..");
// 실측·보안 예산 상한: 하위 Node 검증 프로세스 출력 64 MiB
const MAX_BUFFER = 64 * 1024 * 1024;

export const CURRENT_SOURCE_ACTIVATION_OUTPUTS = Object.freeze([
  "tools/datapack/release/source-snapshots.json", "tools/datapack/source-inventory.json", "tools/datapack/inputs/capital-pilot-production-source-input.json",
  "tools/datapack/release/capital-production-reviewed-pack.json", "tools/datapack/release/capital-production-canonical-pack.json",
  "tools/datapack/release/candidate-build-spec.json", "tools/datapack/release/release-request.json", "tools/datapack/release/hash-evidence.json",
]);

export const CURRENT_TOPOLOGY_REFRESH_OUTPUTS = Object.freeze([
  "tools/datapack/source-inventory.json",
  "tools/datapack/release/capital-production-reviewed-pack.json",
  "tools/datapack/release/capital-production-canonical-pack.json",
  "tools/datapack/release/candidate-build-spec.json",
  "tools/datapack/release/release-request.json",
  "tools/datapack/release/hash-evidence.json",
]);

// #862 결정 C: topology 원천 갱신은 원천 admission까지만 쓴다. 후보 spec·request·hash는 전국 후보 갱신이 만든다.
export const CURRENT_TOPOLOGY_SOURCE_ADMISSION_OUTPUTS = Object.freeze([
  "tools/datapack/source-inventory.json",
  "tools/datapack/release/capital-production-reviewed-pack.json",
  "tools/datapack/release/capital-production-canonical-pack.json",
]);

const allowedOutputPaths = new Set(CURRENT_SOURCE_ACTIVATION_OUTPUTS);

export function isAllowedActivationOutput(relativePath) {
  return allowedOutputPaths.has(relativePath)
    || CAPITAL_TOPOLOGY_REVERIFICATION_PATH_PATTERN.test(relativePath ?? "");
}

export async function readRegularBytes(repositoryRoot, relativePath, label = relativePath) {
  const absolutePath = contained(repositoryRoot, relativePath);
  const metadata = await lstat(absolutePath);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  return await readFile(absolutePath);
}

export async function readOptionalCurrentItxAdmissionBytes(repositoryRoot, relativePath) {
  return relativePath == null
    ? null
    : readRegularBytes(repositoryRoot, relativePath, "current ITX topology admission");
}

export function parseJson(bytes, label) {
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new Error(`${label} must be valid JSON`);
  }
}

export async function writeTempFile(temporaryRoot, relativePath, bytes) {
  const absolutePath = contained(temporaryRoot, relativePath);
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, bytes, { flag: "wx", mode: 0o600 });
  return absolutePath;
}

export async function runNode(script, args, options = {}) {
  const repositoryRoot = path.resolve(options.repositoryRoot ?? defaultRepoRoot);
  return await execFileAsync(
    process.execPath,
    [path.join(repositoryRoot, script), ...args],
    {
      cwd: repositoryRoot,
      env: { ...process.env, ...(options.env ?? {}) },
      maxBuffer: MAX_BUFFER,
    },
  );
}

export function contained(repositoryRoot, relativePath) {
  if (typeof relativePath !== "string" || path.isAbsolute(relativePath)) {
    throw new Error("activation output path must be repository-relative");
  }
  const root = path.resolve(repositoryRoot);
  const target = path.resolve(root, relativePath);
  if (target === root || !target.startsWith(`${root}${path.sep}`)) {
    throw new Error("activation output path escapes repository root");
  }
  return target;
}

async function existingMetadata(target) {
  try {
    return await lstat(target);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function requireSafeTarget(repositoryRoot, relativePath) {
  const root = path.resolve(repositoryRoot);
  const target = contained(root, relativePath);
  const relativeParent = path.relative(root, path.dirname(target));
  let current = root;
  for (const segment of relativeParent.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const metadata = await existingMetadata(current);
    if (!metadata?.isDirectory() || metadata.isSymbolicLink()) {
      throw new Error(`activation output parent must be a real directory: ${relativePath}`);
    }
  }
  const metadata = await existingMetadata(target);
  if (metadata && (!metadata.isFile() || metadata.isSymbolicLink())) {
    throw new Error(`activation output must be a regular non-symlink file: ${relativePath}`);
  }
  return { target, existed: metadata != null };
}

async function syncDirectory(directoryPath) {
  const handle = await open(directoryPath, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function writeDurably(file, bytes, flag = "wx") {
  const handle = await open(file, flag, 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function replaceAtomically(target, bytes) {
  const temporaryPath = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  try {
    await writeDurably(temporaryPath, bytes);
    await rename(temporaryPath, target);
    await syncDirectory(path.dirname(target));
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function acquireActivationLock(repositoryRoot) {
  const lockDirectory = path.join(repositoryRoot, "tools/datapack/.current-source-activation.lock");
  try {
    await mkdir(lockDirectory);
  } catch (error) {
    if (error?.code === "EEXIST") throw new Error("current source activation is already in progress");
    throw error;
  }
  return async () => {
    await rmdir(lockDirectory);
    await syncDirectory(path.dirname(lockDirectory));
  };
}

function validateOutputs(outputs, approvedItxTopologyEvidencePath = null) {
  if (!Array.isArray(outputs) || outputs.length === 0) {
    throw new Error("activation outputs are required");
  }
  if (approvedItxTopologyEvidencePath != null
    && !/^tools\/datapack\/itx-cheongchun-topology-evidence-[0-9]{17}\.json$/u
      .test(approvedItxTopologyEvidencePath)) {
    throw new Error("approved ITX topology evidence output path is invalid");
  }
  const seen = new Set();
  return outputs.map((output) => {
    if (!output
      || (!isAllowedActivationOutput(output.relativePath)
        && output.relativePath !== approvedItxTopologyEvidencePath)
      || seen.has(output.relativePath)) {
      throw new Error(`activation output is not allowed or is duplicated: ${output?.relativePath ?? ""}`);
    }
    if (!Buffer.isBuffer(output.bytes)) {
      throw new TypeError(`activation output bytes must be a Buffer: ${output.relativePath}`);
    }
    seen.add(output.relativePath);
    return output;
  });
}

async function stageOutputs(repositoryRoot, transactionDirectory, outputs) {
  const records = [];
  for (const [index, output] of outputs.entries()) {
    const { target, existed } = await requireSafeTarget(repositoryRoot, output.relativePath);
    const backupPath = path.join(transactionDirectory, `backup-${index}`);
    const stagedPath = path.join(transactionDirectory, `staged-${index}`);
    let originalSha256 = null;
    if (existed) {
      const originalBytes = await readFile(target);
      originalSha256 = sha256(originalBytes);
      await writeDurably(backupPath, originalBytes);
    }
    await writeDurably(stagedPath, output.bytes);
    records.push({
      relativePath: output.relativePath,
      existed,
      backupPath: existed ? path.relative(repositoryRoot, backupPath) : null,
      originalSha256,
      expectedSha256: sha256(output.bytes),
    });
  }
  await syncDirectory(transactionDirectory);
  return records;
}

function validateJournal(journal, outputCount, approvedItxTopologyEvidencePath = null) {
  if (!journal || journal.schemaVersion !== 1 || journal.state !== "PREPARED"
    || !Array.isArray(journal.records) || journal.records.length !== outputCount) {
    throw new Error("current source activation journal is invalid");
  }
  for (const record of journal.records) {
    if ((!isAllowedActivationOutput(record.relativePath)
      && record.relativePath !== approvedItxTopologyEvidencePath)
      || typeof record.existed !== "boolean"
      || !SHA256.test(record.expectedSha256 ?? "")
      || (record.existed && (!SHA256.test(record.originalSha256 ?? "") || typeof record.backupPath !== "string"))
      || (!record.existed && (record.originalSha256 !== null || record.backupPath !== null))) {
      throw new Error("current source activation journal record is invalid");
    }
  }
}

async function restorePreparedTransaction(repositoryRoot, journal) {
  for (const record of journal.records) {
    const target = contained(repositoryRoot, record.relativePath);
    if (record.existed) {
      const backupPath = contained(repositoryRoot, record.backupPath);
      const backupBytes = await readFile(backupPath);
      if (sha256(backupBytes) !== record.originalSha256) {
        throw new Error(`activation backup identity mismatch: ${record.relativePath}`);
      }
      await replaceAtomically(target, backupBytes);
    } else {
      await rm(target, { force: true });
      await syncDirectory(path.dirname(target));
    }
  }
}

export async function commitCurrentSourceActivation({
  repositoryRoot,
  outputs,
  validate,
  replace = replaceAtomically,
  approvedItxTopologyEvidencePath = null,
}) {
  const root = path.resolve(repositoryRoot);
  const checkedOutputs = validateOutputs(outputs, approvedItxTopologyEvidencePath);
  if (typeof validate !== "function") throw new TypeError("activation validation callback is required");
  const releaseLock = await acquireActivationLock(root);
  const journalPath = path.join(root, "tools/datapack/.current-source-activation-transaction.json");
  const transactionDirectory = await mkdtemp(path.join(root, "tools/datapack/.current-source-activation-"));
  let journal;
  try {
    if (await existingMetadata(journalPath)) {
      throw new Error("current source activation RECOVERY_REQUIRED");
    }
    const records = await stageOutputs(root, transactionDirectory, checkedOutputs);
    journal = {
      schemaVersion: 1,
      state: "PREPARED",
      transactionDirectory: path.relative(root, transactionDirectory),
      records,
    };
    validateJournal(journal, checkedOutputs.length, approvedItxTopologyEvidencePath);
    await writeDurably(journalPath, Buffer.from(`${JSON.stringify(journal)}\n`));
    await syncDirectory(path.dirname(journalPath));
    for (const output of checkedOutputs) {
      await replace(contained(root, output.relativePath), output.bytes);
    }
    await validate();
    const committed = Buffer.from(`${JSON.stringify({ ...journal, state: "COMMITTED" })}\n`);
    await replaceAtomically(journalPath, committed);
    await rm(journalPath);
    await syncDirectory(path.dirname(journalPath));
    await rm(transactionDirectory, { recursive: true });
  } catch (error) {
    if (journal) {
      try {
        await restorePreparedTransaction(root, journal);
        await rm(journalPath, { force: true });
        await syncDirectory(path.dirname(journalPath));
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "current source activation rollback failed");
      }
    }
    await rm(transactionDirectory, { recursive: true, force: true });
    throw error;
  } finally {
    await releaseLock();
  }
}
