import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { afterEach } from "node:test";
import { gzipSync } from "node:zlib";
import {
  prepareRollbackCandidate,
  validateRollbackSourceIntegrity,
} from "./prepare-timetable-rollback-candidate.mjs";

const sandboxes = [];

afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function buildEvidenceBytes(seedSql, seedGzip) {
  const base = {
    artifactKind: "server-timetable-snapshot-evidence",
    snapshotId: "snap-1",
    snapshotSha256: sha256(seedSql),
    snapshotGzipSha256: sha256(seedGzip),
    snapshotSqlByteSize: seedSql.length,
    snapshotGzipByteSize: seedGzip.length,
  };
  return Buffer.from(
    JSON.stringify({
      ...base,
      evidenceHash: sha256(Buffer.from(JSON.stringify(base))),
    }),
  );
}

test("validateRollbackSourceIntegrity rejects gzip bombs exceeding maxOutputBytes", () => {
  const bombSql = Buffer.alloc(128 * 1024, 0x20);
  const bombGz = gzipSync(bombSql);
  const evidence = buildEvidenceBytes(bombSql, bombGz);
  assert.throws(
    () => validateRollbackSourceIntegrity(bombGz, evidence, { maxOutputBytes: 16 * 1024 }),
    /decompressed seed SQL exceeds max bytes/,
  );
});

test("prepareRollbackCandidate supports explicit backendRoot and fails closed when missing", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-rollback-test-"));
  sandboxes.push(dir);
  const backendRoot = path.join(dir, "backend-repo");
  const timetableDir = path.join(backendRoot, "backend/src/main/resources/timetable");
  mkdirSync(timetableDir, { recursive: true });
  const sql = Buffer.from("-- seed\n");
  const seedGz = gzipSync(sql, { level: 9, mtime: 0 });
  const evidence = buildEvidenceBytes(sql, seedGz);
  const seedPath = path.join(timetableDir, "line4-timetable-seed.sql.gz");
  const evidencePath = path.join(timetableDir, "server-timetable-snapshot-evidence.json");
  writeFileSync(seedPath, seedGz);
  writeFileSync(evidencePath, evidence);

  const prevTemp = process.env.RUNNER_TEMP;
  process.env.RUNNER_TEMP = dir;
  const outputDir = path.join(dir, "out");
  try {
    await prepareRollbackCandidate(seedPath, evidencePath, outputDir, { backendRoot });
    const generated = JSON.parse(readFileSync(path.join(outputDir, "evidence.json"), "utf8"));
    assert.equal(generated.snapshotSqlByteSize, sql.length + Buffer.from("SELECT 1;\n").length);

    await assert.rejects(
      () => prepareRollbackCandidate(seedPath, evidencePath, outputDir, { backendRoot: path.join(dir, "missing") }),
      /backend root is missing/,
    );
  } finally {
    if (prevTemp === undefined) delete process.env.RUNNER_TEMP;
    else process.env.RUNNER_TEMP = prevTemp;
  }
});

test("prepareRollbackCandidate fails closed without falling back to legacy sibling backend checkout", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-rollback-no-sibling-"));
  sandboxes.push(dir);
  const prevBackendRoot = process.env.EASYSUBWAY_BACKEND_ROOT;
  delete process.env.EASYSUBWAY_BACKEND_ROOT;
  try {
    await assert.rejects(
      () => prepareRollbackCandidate(
        path.join(dir, "line4-timetable-seed.sql.gz"),
        path.join(dir, "server-timetable-snapshot-evidence.json"),
        path.join(dir, "out"),
      ),
      /backend root not found/,
    );
  } finally {
    if (prevBackendRoot !== undefined) process.env.EASYSUBWAY_BACKEND_ROOT = prevBackendRoot;
  }
});
