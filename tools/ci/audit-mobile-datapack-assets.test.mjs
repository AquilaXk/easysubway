import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { afterEach } from "node:test";
import { gzipSync } from "node:zlib";
import { runAudit } from "./audit-mobile-datapack-assets.mjs";

const sandboxes = [];

afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function createValidGzPack(sqlitePath) {
  const db = new DatabaseSync(sqlitePath);
  db.exec(`
    CREATE TABLE catalog_metadata(key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO catalog_metadata(key, value) VALUES ('artifactKind', 'production'), ('schemaVersion', '1');
    CREATE TABLE station_exits(id INTEGER PRIMARY KEY);
    INSERT INTO station_exits(id) VALUES (1);
    CREATE TABLE data_quality_records(id INTEGER PRIMARY KEY);
    INSERT INTO data_quality_records(id) VALUES (1);
    CREATE TABLE facilities(id INTEGER PRIMARY KEY);
    INSERT INTO facilities(id) VALUES (1);
    CREATE TABLE station_facility_evidence(id INTEGER PRIMARY KEY);
    INSERT INTO station_facility_evidence(id) VALUES (1);
  `);
  db.close();
}

test("audit-mobile-datapack-assets rejects gzip bombs exceeding maxOutputBytes", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-"));
  sandboxes.push(dir);
  const assetsDir = path.join(dir, "assets");
  mkdirSync(assetsDir, { recursive: true });
  const bombBytes = gzipSync(Buffer.alloc(2 * 1024 * 1024, 0x41));
  const bombSha = createHash("sha256").update(bombBytes).digest("hex");
  writeFileSync(path.join(assetsDir, "bomb.sqlite.gz"), bombBytes);
  const indexPath = path.join(dir, "index.json");
  writeFileSync(
    indexPath,
    JSON.stringify({
      packs: [{ id: "bomb", asset: "assets/bomb.sqlite.gz", sha256: bombSha }],
    }),
  );

  await assert.rejects(
    () => runAudit({ indexPath, root: dir, maxOutputBytes: 64 * 1024 }),
    /decompressed SQLite size exceeds limit/,
  );
});

test("audit-mobile-datapack-assets rejects symlinks and checksum tampering before decompression", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-sec-"));
  sandboxes.push(dir);
  const outside = path.join(dir, "outside.sqlite.gz");
  const sqliteFile = path.join(dir, "raw.sqlite");
  createValidGzPack(sqliteFile);
  const { readFileSync } = await import("node:fs");
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes);
  writeFileSync(outside, gzBytes);

  const root = path.join(dir, "root");
  mkdirSync(path.join(root, "assets"), { recursive: true });
  symlinkSync(outside, path.join(root, "assets", "link.sqlite.gz"));
  const indexPath = path.join(root, "index.json");
  writeFileSync(
    indexPath,
    JSON.stringify({ packs: [{ id: "link", asset: "assets/link.sqlite.gz" }] }),
  );
  await assert.rejects(() => runAudit({ indexPath, root }), /must not traverse symlinks/);

  writeFileSync(path.join(root, "assets", "real.sqlite.gz"), gzBytes);
  writeFileSync(
    indexPath,
    JSON.stringify({
      packs: [
        {
          id: "real",
          asset: "assets/real.sqlite.gz",
          sha256: "0".repeat(64),
          sqliteSha256: createHash("sha256").update(sqliteBytes).digest("hex"),
        },
      ],
    }),
  );
  await assert.rejects(() => runAudit({ indexPath, root }), /compressed checksum mismatch/);
});
