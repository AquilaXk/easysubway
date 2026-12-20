import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { afterEach } from "node:test";
import { promisify } from "node:util";
import { constants as zlibConstants, gzipSync } from "node:zlib";
import { runAudit as runAuditDirect } from "./audit-mobile-datapack-assets.mjs";

const execFileAsync = promisify(execFile);
const script = path.resolve(import.meta.dirname, "audit-mobile-datapack-assets.mjs");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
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

const validPlatformInfo = JSON.stringify({
  oppositeCrossing: "Y",
  platformType: "섬식",
  screenDoor: "10",
  safetyGap: "200",
  unloadDoor: "LEFT",
});

async function buildSqlitePack(directory, { platformInfo = validPlatformInfo } = {}) {
  const sqlitePath = path.join(directory, "source.sqlite");
  const database = new DatabaseSync(sqlitePath);
  try {
    database.exec(`
      CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO catalog_metadata VALUES ('artifactKind', 'production'), ('schemaVersion', '1');
      CREATE TABLE station_exits (id TEXT PRIMARY KEY, station_id TEXT NOT NULL, label TEXT NOT NULL);
      CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL, station_code TEXT NOT NULL, line_sequence INTEGER NOT NULL, platform_info TEXT NOT NULL);
      CREATE TABLE data_quality_records (id TEXT PRIMARY KEY, target_id TEXT NOT NULL, quality_level TEXT NOT NULL);
      CREATE TABLE facilities (id TEXT PRIMARY KEY, station_id TEXT NOT NULL, kind TEXT NOT NULL);
      CREATE TABLE station_facility_evidence (id TEXT PRIMARY KEY, station_id TEXT NOT NULL, facility_id TEXT NOT NULL);
      CREATE INDEX station_exits_by_station ON station_exits (station_id, label);
      CREATE INDEX facilities_by_station ON facilities (station_id, kind);
    `);
    const insertExit = database.prepare("INSERT INTO station_exits VALUES (?, ?, ?)");
    const insertFacility = database.prepare("INSERT INTO facilities VALUES (?, ?, ?)");
    database.exec("BEGIN");
    for (let index = 0; index < 20000; index += 1) {
      const station = `station-${String(index % 700).padStart(4, "0")}`;
      insertExit.run(`exit-${index}`, station, `${index % 9 + 1}번 출구`);
      insertFacility.run(`facility-${index}`, station, index % 3 === 0 ? "ELEVATOR" : "ESCALATOR");
    }
    database.prepare("INSERT INTO station_lines VALUES (?, ?, ?, ?, ?)").run("station-0001", "seoul-2", "226", 19, platformInfo);
    database.exec(`
      INSERT INTO data_quality_records VALUES ('quality-1', 'station-0001', 'LEVEL_1');
      INSERT INTO station_facility_evidence VALUES ('evidence-1', 'station-0001', 'facility-1');
      COMMIT;
    `);
  } finally {
    database.close();
  }
  return readFile(sqlitePath);
}

async function stageAudit(compress, options = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "easysubway-mobile-datapack-audit-test-"));
  const sqliteBytes = await buildSqlitePack(root, options);
  const gzipBytes = compress(sqliteBytes);
  await mkdir(path.join(root, "assets/datapacks"), { recursive: true });
  await writeFile(path.join(root, "assets/datapacks/test.sqlite.gz"), gzipBytes);
  const indexPath = path.join(root, "assets/datapacks/index.json");
  await writeFile(indexPath, `${JSON.stringify({
    schemaVersion: 1,
    packs: [{
      id: "test",
      asset: "assets/datapacks/test.sqlite.gz",
      sha256: sha256(gzipBytes),
      sqliteSha256: sha256(sqliteBytes),
      byteSize: gzipBytes.length,
    }],
  }, null, 2)}\n`);
  return { root, indexPath, gzipBytes, sqliteBytes };
}

function runAuditCli({ root, indexPath, extraArgs = [] }) {
  return execFileAsync(process.execPath, [script, "--index", indexPath, "--root", root, ...extraArgs]);
}

const acceptedCases = [
  ["기본 deflate level 9", { level: 9 }],
  ["level 6(약 1.013배)", { level: 6 }],
];
const rejectedCases = [
  ["level 4(약 1.084배)", { level: 4 }],
  ["level 1(약 1.155배)", { level: 1 }],
  ["Z_RLE(3배 이상)", { level: 9, strategy: zlibConstants.Z_RLE }],
];

for (const [name, options] of acceptedCases) {
  test(`감사는 ${name}로 압축된 번들 팩을 통과시킨다`, async () => {
    const staged = await stageAudit((bytes) => gzipSync(bytes, { ...options, mtime: 0 }));
    try {
      const baseline = gzipSync(staged.sqliteBytes, { level: 9, mtime: 0 });
      assert.ok(staged.gzipBytes.length <= baseline.length * 1.05, "fixture must be within the tolerance");
      const { stdout } = await runAuditCli(staged);
      assert.equal(JSON.parse(stdout).packs[0].id, "test");
    } finally {
      await rm(staged.root, { recursive: true, force: true });
    }
  });
}

for (const [name, options] of rejectedCases) {
  test(`감사는 내용·해시가 맞아도 ${name}로 비효율 압축된 번들 팩을 거부한다`, async () => {
    const staged = await stageAudit((bytes) => gzipSync(bytes, { ...options, mtime: 0 }));
    try {
      const baseline = gzipSync(staged.sqliteBytes, { level: 9, mtime: 0 });
      assert.ok(staged.gzipBytes.length > baseline.length * 1.05, "fixture must be inefficiently compressed");
      await assert.rejects(runAuditCli(staged), (error) => {
        assert.match(error.stderr, /compression/);
        return true;
      });
    } finally {
      await rm(staged.root, { recursive: true, force: true });
    }
  });
}

for (const [name, platformInfo] of [
  ["빈 문자열", ""],
  ["공백", "   "],
  ["JSON 객체가 아닌 값", "[]"],
  ["깨진 JSON", "{bad json"],
]) {
  test(`감사는 station_lines.platform_info가 ${name}인 번들 팩을 거부한다`, async () => {
    const staged = await stageAudit((bytes) => gzipSync(bytes, { level: 9, mtime: 0 }), { platformInfo });
    try {
      await assert.rejects(runAuditCli(staged), (error) => {
        assert.match(error.stderr, /station_lines\.platform_info/);
        return true;
      });
    } finally {
      await rm(staged.root, { recursive: true, force: true });
    }
  });
}

test("audit-mobile-datapack-assets rejects gzip bombs exceeding maxOutputBytes", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-"));
  sandboxes.push(dir);
  const assetsDir = path.join(dir, "assets");
  mkdirSync(assetsDir, { recursive: true });
  const bombBytes = gzipSync(Buffer.alloc(2 * 1024 * 1024, 0x41));
  const bombSha = sha256(bombBytes);
  writeFileSync(path.join(assetsDir, "bomb.sqlite.gz"), bombBytes);
  const indexPath = path.join(dir, "index.json");
  writeFileSync(
    indexPath,
    JSON.stringify({
      packs: [{ id: "bomb", asset: "assets/bomb.sqlite.gz", sha256: bombSha }],
    }),
  );

  await assert.rejects(
    () => runAuditDirect({ indexPath, root: dir, maxOutputBytes: 64 * 1024 }),
    /decompressed SQLite size exceeds limit/,
  );
  await assert.rejects(
    runAuditCli({ root: dir, indexPath, extraArgs: ["--max-output-bytes", "65536"] }),
    (error) => {
      assert.match(error.stderr, /maxOutputLength/);
      return true;
    },
  );
});

test("audit-mobile-datapack-assets rejects symlinks and checksum tampering before decompression", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-sec-"));
  sandboxes.push(dir);
  const outside = path.join(dir, "outside.sqlite.gz");
  const sqliteFile = path.join(dir, "raw.sqlite");
  createValidGzPack(sqliteFile);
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
  await assert.rejects(() => runAuditDirect({ indexPath, root }), /must not traverse symlinks/);

  writeFileSync(path.join(root, "assets", "real.sqlite.gz"), gzBytes);
  writeFileSync(
    indexPath,
    JSON.stringify({
      packs: [
        {
          id: "real",
          asset: "assets/real.sqlite.gz",
          sha256: "0".repeat(64),
          sqliteSha256: sha256(sqliteBytes),
        },
      ],
    }),
  );
  await assert.rejects(() => runAuditDirect({ indexPath, root }), /compressed checksum mismatch/);
});

test("mobile-ci.yml과 ci.yml은 floating Node 버전 대신 .nvmrc를 쓴다", async () => {
  for (const wf of [".github/workflows/ci.yml", ".github/workflows/mobile-ci.yml"]) {
    const workflow = await readFile(path.resolve(import.meta.dirname, "../..", wf), "utf8");
    assert.doesNotMatch(workflow, /^\s*node-version:/mu, `${wf} must not hardcode node-version`);
    assert.match(workflow, /^\s*node-version-file: \.nvmrc$/mu, `${wf} must use .nvmrc`);
  }
});

test("감사는 미승인 화장실 데이터(toiletGate·facilities·evidence)가 섞인 번들 팩을 거부한다", async () => {
  const withToiletGate = await stageAudit((bytes) => gzipSync(bytes, { level: 9, mtime: 0 }), {
    platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: "내" }),
  });
  try {
    await assert.rejects(
      () => runAuditDirect({ indexPath: withToiletGate.indexPath, root: withToiletGate.root }),
      /unapproved toilet/i,
    );
  } finally {
    await rm(withToiletGate.root, { recursive: true, force: true });
  }

  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-"));
  sandboxes.push(dir);
  const assetsDir = path.join(dir, "assets/datapacks");
  mkdirSync(assetsDir, { recursive: true });
  const sqliteFile = path.join(dir, "toilet.sqlite");
  const db = new DatabaseSync(sqliteFile);
  db.exec(`
    CREATE TABLE catalog_metadata(key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO catalog_metadata VALUES ('artifactKind', 'production'), ('schemaVersion', '1');
    CREATE TABLE station_exits(id TEXT PRIMARY KEY);
    INSERT INTO station_exits VALUES ('exit-1');
    CREATE TABLE station_lines(station_id TEXT, line_id TEXT, platform_info TEXT);
    INSERT INTO station_lines VALUES ('station-1', 'seoul-2', '{"platformType":"섬식"}');
    CREATE TABLE data_quality_records(id TEXT PRIMARY KEY);
    INSERT INTO data_quality_records VALUES ('q-1');
    CREATE TABLE facilities(id TEXT PRIMARY KEY, station_id TEXT, type TEXT);
    INSERT INTO facilities VALUES ('f-1', 'station-1', 'ACCESSIBLE_TOILET');
    CREATE TABLE station_facility_evidence(station_id TEXT, line_id TEXT, facility_type TEXT);
    INSERT INTO station_facility_evidence VALUES ('station-1', 'seoul-2', 'ELEVATOR');
  `);
  db.close();
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  writeFileSync(path.join(assetsDir, "toilet.sqlite.gz"), gzBytes);
  const indexPath = path.join(assetsDir, "index.json");
  writeFileSync(indexPath, JSON.stringify({
    schemaVersion: 1,
    freshnessExpiresAt: "2026-10-09T03:16:08.098Z",
    packs: [{
      id: "toilet",
      asset: "assets/datapacks/toilet.sqlite.gz",
      sha256: sha256(gzBytes),
      sqliteSha256: sha256(sqliteBytes),
    }],
  }));

  await assert.rejects(
    () => runAuditDirect({ indexPath, root: dir }),
    /unapproved toilet/i,
  );
});

test("감사는 index.json freshnessExpiresAt 만료 상태를 보고하고 failOnExpired 옵션 시 거부한다", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-expiry-"));
  sandboxes.push(dir);
  const assetsDir = path.join(dir, "assets/datapacks");
  mkdirSync(assetsDir, { recursive: true });
  const sqliteFile = path.join(dir, "pack.sqlite");
  const db = new DatabaseSync(sqliteFile);
  db.exec(`
    CREATE TABLE catalog_metadata(key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO catalog_metadata VALUES ('artifactKind', 'production'), ('schemaVersion', '1');
    CREATE TABLE station_exits(id TEXT PRIMARY KEY);
    INSERT INTO station_exits VALUES ('exit-1');
    CREATE TABLE station_lines(station_id TEXT, line_id TEXT, platform_info TEXT);
    INSERT INTO station_lines VALUES ('station-1', 'seoul-2', '{"platformType":"섬식"}');
    CREATE TABLE data_quality_records(id TEXT PRIMARY KEY);
    INSERT INTO data_quality_records VALUES ('q-1');
    CREATE TABLE facilities(id TEXT PRIMARY KEY, station_id TEXT, type TEXT);
    INSERT INTO facilities VALUES ('f-1', 'station-1', 'ELEVATOR');
    CREATE TABLE station_facility_evidence(station_id TEXT, line_id TEXT, facility_type TEXT);
    INSERT INTO station_facility_evidence VALUES ('station-1', 'seoul-2', 'ELEVATOR');
  `);
  db.close();
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  writeFileSync(path.join(assetsDir, "pack.sqlite.gz"), gzBytes);
  const indexPath = path.join(assetsDir, "index.json");
  writeFileSync(indexPath, JSON.stringify({
    schemaVersion: 1,
    freshnessExpiresAt: "2026-10-09T03:16:08.098Z",
    packs: [{
      id: "pack",
      asset: "assets/datapacks/pack.sqlite.gz",
      sha256: sha256(gzBytes),
      sqliteSha256: sha256(sqliteBytes),
    }],
  }));

  const report = await runAuditDirect({
    indexPath,
    root: dir,
    now: new Date("2026-12-20T00:00:00.000Z"),
  });
  assert.equal(report.freshnessExpiresAt, "2026-10-09T03:16:08.098Z");
  assert.equal(report.isExpired, true);

  await assert.rejects(
    () => runAuditDirect({
      indexPath,
      root: dir,
      now: new Date("2026-12-20T00:00:00.000Z"),
      failOnExpired: true,
    }),
    /expired/i,
  );
});
