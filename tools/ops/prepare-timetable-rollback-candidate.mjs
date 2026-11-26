#!/usr/bin/env node
import { isMainModule } from "../lib/is-main-module.mjs";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

export const MAX_SEED_GZIP_BYTES = 64 * 1024 * 1024;
export const MAX_SEED_SQL_BYTES = 512 * 1024 * 1024;

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const repositoryRoot = path.resolve(import.meta.dirname, "../..");
const seedRelativePath = "backend/src/main/resources/timetable/line4-timetable-seed.sql.gz";
const evidenceRelativePath = "backend/src/main/resources/timetable/server-timetable-snapshot-evidence.json";

function resolveBackendRoot(explicitBackendRoot) {
  if (explicitBackendRoot) {
    const resolved = path.resolve(explicitBackendRoot);
    if (!existsSync(path.join(resolved, seedRelativePath))) {
      throw new Error(`backend root is missing ${seedRelativePath}: ${resolved}`);
    }
    return resolved;
  }
  if (process.env.EASYSUBWAY_BACKEND_ROOT) {
    const resolved = path.resolve(process.env.EASYSUBWAY_BACKEND_ROOT);
    if (!existsSync(path.join(resolved, seedRelativePath))) {
      throw new Error(`EASYSUBWAY_BACKEND_ROOT is missing ${seedRelativePath}: ${resolved}`);
    }
    return resolved;
  }
  if (existsSync(path.join(repositoryRoot, seedRelativePath))) {
    return repositoryRoot;
  }
  const sibling = path.resolve(repositoryRoot, "..", "easysubway-backend");
  if (existsSync(path.join(sibling, seedRelativePath))) {
    return sibling;
  }
  throw new Error(
    `backend root not found (missing ${seedRelativePath}); pass --backend-root or set EASYSUBWAY_BACKEND_ROOT`,
  );
}

function resolveWithinRoot(root, candidate, label) {
  const resolved = path.resolve(candidate);
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`${label} path escapes allowed root`);
  }
  return resolved;
}

export function validateRollbackSourceIntegrity(
  seed,
  evidenceBytes,
  { maxCompressedBytes = MAX_SEED_GZIP_BYTES, maxOutputBytes = MAX_SEED_SQL_BYTES } = {},
) {
  if (seed.length > maxCompressedBytes) {
    throw new Error(`seed gzip exceeds max bytes (${maxCompressedBytes})`);
  }
  const evidence = JSON.parse(evidenceBytes);
  if (evidence.artifactKind !== "server-timetable-snapshot-evidence") {
    throw new Error("unexpected timetable snapshot evidence");
  }

  let sourceSql;
  try {
    sourceSql = gunzipSync(seed, { maxOutputLength: maxOutputBytes });
  } catch (error) {
    if (error?.code === "ERR_BUFFER_TOO_LARGE" || /Cannot create a Buffer larger than|maxOutputLength/i.test(error?.message ?? "")) {
      throw new Error(`decompressed seed SQL exceeds max bytes (${maxOutputBytes})`, { cause: error });
    }
    throw error;
  }
  const { evidenceHash: sourceEvidenceHash, ...sourceEvidence } = evidence;
  if (
    evidence.snapshotSha256 !== sha256(sourceSql) ||
    evidence.snapshotGzipSha256 !== sha256(seed) ||
    evidence.snapshotSqlByteSize !== sourceSql.length ||
    evidence.snapshotGzipByteSize !== seed.length ||
    sourceEvidenceHash !== sha256(Buffer.from(JSON.stringify(sourceEvidence)))
  ) {
    throw new Error("seed and evidence integrity check failed");
  }
  return { evidence, sourceSql };
}

export async function prepareRollbackCandidate(seedPath, evidencePath, outputDirectory, { backendRoot } = {}) {
  const resolvedBackendRoot = resolveBackendRoot(backendRoot);
  const allowedSeedPath = path.join(resolvedBackendRoot, seedRelativePath);
  const allowedEvidencePath = path.join(resolvedBackendRoot, evidenceRelativePath);
  const resolvedSeedPath = resolveWithinRoot(resolvedBackendRoot, seedPath, "seed");
  const resolvedEvidencePath = resolveWithinRoot(resolvedBackendRoot, evidencePath, "evidence");
  if (resolvedSeedPath !== allowedSeedPath || resolvedEvidencePath !== allowedEvidencePath) {
    throw new Error("rollback candidate inputs must use the checked-in timetable snapshot");
  }
  const [canonicalSeedPath, canonicalEvidencePath, canonicalAllowedSeed, canonicalAllowedEvidence] = await Promise.all([
    realpath(resolvedSeedPath),
    realpath(resolvedEvidencePath),
    realpath(allowedSeedPath),
    realpath(allowedEvidencePath),
  ]);
  if (canonicalSeedPath !== canonicalAllowedSeed || canonicalEvidencePath !== canonicalAllowedEvidence) {
    throw new Error("rollback candidate inputs must not use symbolic links");
  }
  const seedStat = await stat(canonicalSeedPath);
  if (!seedStat.isFile() || seedStat.size > MAX_SEED_GZIP_BYTES) {
    throw new Error(`seed gzip exceeds max bytes (${MAX_SEED_GZIP_BYTES})`);
  }
  const outputRoot = path.resolve(process.env.RUNNER_TEMP ?? tmpdir());
  const resolvedOutputDirectory = resolveWithinRoot(outputRoot, outputDirectory, "output");
  await mkdir(resolvedOutputDirectory, { recursive: true });
  const [canonicalOutputRoot, canonicalOutputDirectory] = await Promise.all([
    realpath(outputRoot),
    realpath(resolvedOutputDirectory),
  ]);
  resolveWithinRoot(canonicalOutputRoot, canonicalOutputDirectory, "output");

  const [seed, evidenceBytes] = await Promise.all([
    readFile(canonicalSeedPath),
    readFile(canonicalEvidencePath),
  ]);
  const { evidence, sourceSql } = validateRollbackSourceIntegrity(seed, evidenceBytes);

  const sql = Buffer.concat([sourceSql, Buffer.from("SELECT 1;\n")]);
  const compressed = gzipSync(sql, { level: 9, mtime: 0 });
  evidence.snapshotSha256 = sha256(sql);
  evidence.snapshotId = `server-timetable-snapshot-${evidence.snapshotSha256.slice(0, 16)}`;
  evidence.snapshotSqlByteSize = sql.length;
  evidence.snapshotGzipSha256 = sha256(compressed);
  evidence.snapshotGzipByteSize = compressed.length;
  delete evidence.evidenceHash;
  evidence.evidenceHash = sha256(Buffer.from(JSON.stringify(evidence)));

  await Promise.all([
    writeFile(path.join(canonicalOutputDirectory, "candidate.sql.gz"), compressed, { flag: "wx" }),
    writeFile(path.join(canonicalOutputDirectory, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`, { flag: "wx" }),
  ]);
}

if (isMainModule(import.meta.url)) {
  const rawArgs = process.argv.slice(2);
  const positional = [];
  let backendRoot;
  for (let i = 0; i < rawArgs.length; i += 1) {
    if (rawArgs[i] === "--backend-root") {
      if (i + 1 >= rawArgs.length || rawArgs[i + 1].startsWith("--")) {
        throw new Error("--backend-root requires a directory path");
      }
      backendRoot = rawArgs[i + 1];
      i += 1;
      continue;
    }
    positional.push(rawArgs[i]);
  }
  const [seedPath, evidencePath, outputDirectory] = positional;
  if (!seedPath || !evidencePath || !outputDirectory || positional.length !== 3) {
    throw new Error("usage: prepare-timetable-rollback-candidate.mjs [--backend-root <dir>] <seed.gz> <evidence.json> <output-dir>");
  }
  await prepareRollbackCandidate(seedPath, evidencePath, outputDirectory, { backendRoot });
}
