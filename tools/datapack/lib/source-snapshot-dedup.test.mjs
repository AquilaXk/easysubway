import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { sha256 } from "../../lib/hash.mjs";
import {
  extractSnapshotContentDigest,
  findIdenticalBinarySnapshot,
  findLatestFamilySnapshot,
  writeSnapshotWithDedup,
} from "./source-snapshot-dedup.mjs";

test("writeSnapshotWithDedup updates lastVerifiedAt/freshUntil in place when payload digest is identical", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "snapshot-dedup-same-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const rows = [{ scode: "101", trainno: "1001", hour: "06", time: "10" }];
  const rowsSha256 = sha256(JSON.stringify(rows));
  const rawSha256 = sha256("raw-xml-v1");

  const firstPath = path.join(dir, "busan-transportation-timetable-20261226.json");
  const firstSnapshot = {
    schemaVersion: 1,
    artifactKind: "busan-timetable-snapshot",
    sourceId: "busan-transportation-timetable",
    capturedAt: "2026-12-26T00:00:00.000Z",
    freshUntil: "2026-12-27T00:00:00.000Z",
    rowCount: 1,
    rawSha256,
    rowsSha256,
    rows,
  };
  const firstResult = await writeSnapshotWithDedup({
    snapshot: firstSnapshot,
    outputPath: firstPath,
    familyDir: dir,
    familyPrefix: "busan-transportation-timetable-",
  });
  assert.equal(firstResult.deduplicated, false);
  assert.equal(firstResult.action, "wrote-new");
  assert.equal(firstResult.snapshotPath, firstPath);

  // Next day capture with identical payload -> must NOT create a duplicate file
  const secondPath = path.join(dir, "busan-transportation-timetable-20261227.json");
  const secondSnapshot = {
    ...firstSnapshot,
    capturedAt: "2026-12-27T00:00:00.000Z",
    freshUntil: "2026-12-28T00:00:00.000Z",
  };
  const secondResult = await writeSnapshotWithDedup({
    snapshot: secondSnapshot,
    outputPath: secondPath,
    familyDir: dir,
    familyPrefix: "busan-transportation-timetable-",
  });
  assert.equal(secondResult.deduplicated, true);
  assert.equal(secondResult.action, "reused-in-place");
  assert.equal(secondResult.snapshotPath, firstPath);
  assert.equal(secondResult.skippedOutputPath, secondPath);
  assert.equal(secondResult.lastVerifiedAt, "2026-12-27T00:00:00.000Z");
  assert.equal(secondResult.freshUntil, "2026-12-28T00:00:00.000Z");

  const files = (await readdir(dir)).sort();
  assert.deepEqual(files, ["busan-transportation-timetable-20261226.json"]);
  const persisted = JSON.parse(await readFile(firstPath, "utf8"));
  assert.equal(persisted.capturedAt, "2026-12-26T00:00:00.000Z", "original capturedAt is preserved");
  assert.equal(persisted.lastVerifiedAt, "2026-12-27T00:00:00.000Z");
  assert.equal(persisted.freshUntil, "2026-12-28T00:00:00.000Z");
  assert.equal(persisted.rowsSha256, rowsSha256);
});

test("writeSnapshotWithDedup writes a new file when payload rowsSha256 or rawSha256 changes", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "snapshot-dedup-diff-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const firstPath = path.join(dir, "incheon-line1-train-timetable-20261226.json");
  await writeFile(firstPath, JSON.stringify({
    sourceId: "incheon-line1-train-timetable",
    capturedAt: "2026-12-26T00:00:00.000Z",
    freshUntil: "2026-12-27T00:00:00.000Z",
    rawSha256: sha256("csv-v1"),
    rowsSha256: sha256("trips-v1"),
    rowCount: 100,
  }));

  const secondPath = path.join(dir, "incheon-line1-train-timetable-20261227.json");
  const result = await writeSnapshotWithDedup({
    snapshot: {
      sourceId: "incheon-line1-train-timetable",
      capturedAt: "2026-12-27T00:00:00.000Z",
      freshUntil: "2026-12-28T00:00:00.000Z",
      rawSha256: sha256("csv-v2"),
      rowsSha256: sha256("trips-v2"),
      rowCount: 101,
    },
    outputPath: secondPath,
    familyDir: dir,
    familyPrefix: "incheon-line1-train-timetable-",
  });
  assert.equal(result.deduplicated, false);
  assert.equal(result.action, "wrote-new");
  assert.equal(result.snapshotPath, secondPath);
  assert.equal(
    await findLatestFamilySnapshot(dir, "incheon-line1-train-timetable-"),
    secondPath,
  );
  assert.notEqual(
    extractSnapshotContentDigest({ rawSha256: sha256("csv-v1"), rowsSha256: sha256("trips-v1") }).contentDigest,
    extractSnapshotContentDigest({ rawSha256: sha256("csv-v2"), rowsSha256: sha256("trips-v2") }).contentDigest,
  );
});

test("findIdenticalBinarySnapshot detects byte-identical retained binary files", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "snapshot-dedup-bin-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const bytes = Buffer.from("PK\x03\x04fake-kric-xlsx-payload");
  const existing = path.join(dir, "kric-nationwide-timetable-file-20261226.xlsx");
  await writeFile(existing, bytes);

  const hit = await findIdenticalBinarySnapshot({
    bytes,
    familyDir: dir,
    familyPrefix: "kric-nationwide-timetable-file-",
    extension: ".xlsx",
  });
  assert.equal(hit.matched, true);
  assert.equal(hit.existingPath, existing);
  assert.equal(hit.sha256, sha256(bytes));

  const miss = await findIdenticalBinarySnapshot({
    bytes: Buffer.from("PK\x03\x04different-kric-xlsx-payload"),
    familyDir: dir,
    familyPrefix: "kric-nationwide-timetable-file-",
    extension: ".xlsx",
  });
  assert.equal(miss.matched, false);
  assert.equal(miss.existingPath, null);
});

function minimalValidXlsxBytes() {
  const names = ["[Content_Types].xml", "xl/workbook.xml"];
  let offset = 0;
  const locals = names.map((name) => {
    const filename = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(filename.length, 26);
    const entry = Buffer.concat([header, filename]);
    const item = { filename, offset, entry };
    offset += entry.length;
    return item;
  });
  const central = locals.map(({ filename, offset: localOffset }) => {
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(filename.length, 28);
    header.writeUInt32LE(localOffset, 42);
    return Buffer.concat([header, filename]);
  });
  const centralBytes = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals.map(({ entry }) => entry), centralBytes, eocd]);
}

test("collectKricNationwideTimetableFile skips writing duplicate xlsx when dedupFamilyDir has identical sha256", async (t) => {
  const { collectKricNationwideTimetableFile } = await import("../collect-kric-nationwide-timetable-file.mjs");
  const dir = await mkdtemp(path.join(tmpdir(), "kric-dedup-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const xlsxBytes = minimalValidXlsxBytes();
  const existingPath = path.join(dir, "kric-nationwide-timetable-file-20261226.xlsx");
  await writeFile(existingPath, xlsxBytes);

  const nextOutput = path.join(dir, "kric-nationwide-timetable-file-20261227.xlsx");
  const receipt = await collectKricNationwideTimetableFile({
    outputFile: nextOutput,
    dedupFamilyDir: dir,
    now: new Date("2026-12-27T00:00:00.000Z"),
    fetchImpl: async () => new Response(xlsxBytes, {
      status: 200,
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-length": String(xlsxBytes.byteLength),
      },
    }),
  });
  assert.equal(receipt.deduplicated, true);
  assert.equal(receipt.reusedFile, "kric-nationwide-timetable-file-20261226.xlsx");
  assert.equal(receipt.rawFile, "kric-nationwide-timetable-file-20261226.xlsx");
  assert.equal(receipt.sha256, sha256(xlsxBytes));
  assert.deepEqual((await readdir(dir)).sort(), ["kric-nationwide-timetable-file-20261226.xlsx"]);
});
