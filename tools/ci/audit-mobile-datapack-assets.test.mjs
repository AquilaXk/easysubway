import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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

const approvedKoglToiletInventory = {
  sources: [
    {
      id: "kric-station-toilet",
      productionUseAllowed: true,
      capabilities: { facility: { productionUseAllowed: true } },
      admissionEvidence: { decision: "APPROVED" },
      license: {
        type: "KOGL-1",
        name: "공공누리 1유형",
        attribution: "국가철도공단 철도산업정보센터, 공공누리 제1유형(출처표시)",
        commercialUseAllowed: true,
        redistributionAllowed: true,
      },
    },
  ],
};

function createToiletAuditPack(dir, {
  platformInfo = '{"platformType":"섬식","toiletGate":"INSIDE"}',
  facilityType = "ELEVATOR",
  evidenceType = "ELEVATOR",
  sourceInventory = null,
} = {}) {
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
    CREATE TABLE data_quality_records(id TEXT PRIMARY KEY);
    INSERT INTO data_quality_records VALUES ('q-1');
    CREATE TABLE facilities(id TEXT PRIMARY KEY, station_id TEXT, type TEXT);
    CREATE TABLE station_facility_evidence(station_id TEXT, line_id TEXT, facility_type TEXT);
  `);
  db.prepare("INSERT INTO station_lines VALUES (?, ?, ?)").run("station-1", "seoul-2", platformInfo);
  db.prepare("INSERT INTO facilities VALUES (?, ?, ?)").run("f-1", "station-1", facilityType);
  db.prepare("INSERT INTO station_facility_evidence VALUES (?, ?, ?)").run("station-1", "seoul-2", evidenceType);
  db.close();
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  writeFileSync(path.join(assetsDir, "toilet.sqlite.gz"), gzBytes);
  const indexPath = path.join(assetsDir, "index.json");
  writeFileSync(indexPath, JSON.stringify({
    schemaVersion: 1,
    freshnessExpiresAt: "2027-01-01T00:00:00.000Z",
    packs: [{
      id: "toilet",
      asset: "assets/datapacks/toilet.sqlite.gz",
      sha256: sha256(gzBytes),
      sqliteSha256: sha256(sqliteBytes),
    }],
  }));
  if (sourceInventory !== null) {
    writeFileSync(path.join(assetsDir, "source-inventory.json"), JSON.stringify(sourceInventory));
  }
  return { root: dir, indexPath, now: new Date("2026-12-30T00:00:00.000Z") };
}

test("감사는 공공누리 1유형 승인 화장실 데이터(정규화 toiletGate·TOILET·ACCESSIBLE_TOILET)를 통과시킨다", async () => {
  for (const gate of ["INSIDE", "OUTSIDE", "BOTH"]) {
    const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-ok-"));
    sandboxes.push(dir);
    const { root, indexPath, now } = createToiletAuditPack(dir, {
      platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: gate }),
      facilityType: "ACCESSIBLE_TOILET",
      evidenceType: "TOILET",
      sourceInventory: approvedKoglToiletInventory,
    });
    const report = await runAuditDirect({ indexPath, root, now });
    assert.equal(report.isExpired, false);
    assert.equal(report.toiletApproval.hasApprovedKoglToiletGate, true);
    assert.equal(report.toiletApproval.hasApprovedToiletFacility, true);
  }
});

test("감사는 미승인·출처 누락·비정규화 화장실 데이터(toiletGate·facilities·evidence)를 거부한다", async () => {
  // 1) source-inventory 누락 시 toiletGate 및 화장실 시설 행 거부 (fail-closed)
  const missingInvDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-noinv-"));
  sandboxes.push(missingInvDir);
  const missingInv = createToiletAuditPack(missingInvDir, {
    platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: "OUTSIDE" }),
  });
  await assert.rejects(
    () => runAuditDirect(missingInv),
    /unapproved toilet.*KOGL-1/i,
  );

  // 2) productionUseAllowed=false 시 거부
  const unapprovedInv = structuredClone(approvedKoglToiletInventory);
  unapprovedInv.sources[0].productionUseAllowed = false;
  const unapprovedDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-unapp-"));
  sandboxes.push(unapprovedDir);
  const unapprovedPack = createToiletAuditPack(unapprovedDir, {
    platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: "INSIDE" }),
    sourceInventory: unapprovedInv,
  });
  await assert.rejects(
    () => runAuditDirect(unapprovedPack),
    /unapproved toilet.*KOGL-1/i,
  );

  // 3) 공공누리 1유형 출처 표기 누락 시 거부
  const missingKoglInv = structuredClone(approvedKoglToiletInventory);
  missingKoglInv.sources[0].license.attribution = "저작권표시";
  const missingKoglDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-nokogl-"));
  sandboxes.push(missingKoglDir);
  const missingKoglPack = createToiletAuditPack(missingKoglDir, {
    platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: "BOTH" }),
    sourceInventory: missingKoglInv,
  });
  await assert.rejects(
    () => runAuditDirect(missingKoglPack),
    /unapproved toilet.*KOGL-1/i,
  );

  // 4) 승인 상태여도 비정규화 toiletGate 값('내')이나 미허용 키('disabledToilet')는 거부
  const rawGateDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-raw-"));
  sandboxes.push(rawGateDir);
  const rawGatePack = createToiletAuditPack(rawGateDir, {
    platformInfo: JSON.stringify({ platformType: "섬식", toiletGate: "내" }),
    sourceInventory: approvedKoglToiletInventory,
  });
  await assert.rejects(
    () => runAuditDirect(rawGatePack),
    /invalid toiletGate/i,
  );

  const extraKeyDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-key-"));
  sandboxes.push(extraKeyDir);
  const extraKeyPack = createToiletAuditPack(extraKeyDir, {
    platformInfo: JSON.stringify({ platformType: "섬식", disabledToilet: "Y" }),
    sourceInventory: approvedKoglToiletInventory,
  });
  await assert.rejects(
    () => runAuditDirect(extraKeyPack),
    /unapproved toilet field 'disabledToilet'/i,
  );

  // 5) 승인 상태여도 비표준 시설 코드(RESTROOM·DISABLED_TOILET) 거부
  for (const badKind of ["RESTROOM", "DISABLED_TOILET"]) {
    const badFacDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-badkind-"));
    sandboxes.push(badFacDir);
    const badFacPack = createToiletAuditPack(badFacDir, {
      platformInfo: JSON.stringify({ platformType: "섬식" }),
      facilityType: badKind,
      sourceInventory: approvedKoglToiletInventory,
    });
    await assert.rejects(
      () => runAuditDirect(badFacPack),
      /non-canonical toilet facility type/i,
    );
  }

  // 6) 미승인 상태에서 facilities / station_facility_evidence 화장실 행 거부
  const unappEvDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-toilet-ev-"));
  sandboxes.push(unappEvDir);
  const unappEvPack = createToiletAuditPack(unappEvDir, {
    platformInfo: JSON.stringify({ platformType: "섬식" }),
    evidenceType: "ACCESSIBLE_TOILET",
  });
  await assert.rejects(
    () => runAuditDirect(unappEvPack),
    /unapproved toilet data/i,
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

  // CLI --now 고정 시계로 만료 전·경계·만료 후를 일관되게 판정한다.
  const { stdout: beforeExpiryStdout } = await runAuditCli({
    root: dir,
    indexPath,
    extraArgs: ["--fail-on-expired", "--now", "2026-10-09T03:16:08.097Z"],
  });
  assert.equal(JSON.parse(beforeExpiryStdout).isExpired, false);

  await assert.rejects(
    runAuditCli({
      root: dir,
      indexPath,
      extraArgs: ["--fail-on-expired", "--now", "2026-10-09T03:16:08.098Z"],
    }),
    (error) => {
      assert.match(error.stderr, /bundled datapack freshness expired at 2026-10-09T03:16:08\.098Z/);
      return true;
    },
  );

  for (const invalidNow of ["2026-12-20", "2026-12-20T00:00:00+09:00", "not-a-date"]) {
    await assert.rejects(
      runAuditCli({
        root: dir,
        indexPath,
        extraArgs: ["--now", invalidNow],
      }),
      (error) => {
        assert.match(error.stderr, /--now must be an ISO-8601 UTC timestamp/);
        return true;
      },
    );
  }

  for (const invalidDate of [new Date("invalid"), "2026-12-20T00:00:00.000Z", null]) {
    await assert.rejects(
      () => runAuditDirect({ indexPath, root: dir, now: invalidDate }),
      /now must be a valid Date/,
    );
  }

  await assert.rejects(
    runAuditCli({
      root: dir,
      indexPath,
      extraArgs: ["--now", "2026-10-09T03:16:08.097Z", "--now", "2026-10-09T03:16:08.097Z"],
    }),
    (error) => {
      assert.match(error.stderr, /duplicate argument: --now/);
      return true;
    },
  );
  await assert.rejects(
    runAuditCli({
      root: dir,
      indexPath,
      extraArgs: ["--unknown-flag", "1"],
    }),
    (error) => {
      assert.match(error.stderr, /unknown argument: --unknown-flag/);
      return true;
    },
  );
});

test("감사는 transit_feed_info·service_calendars 유효기간을 KST 기준으로 보고하고 failOnFeedExpired 옵션 시 거부한다", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-feed-expiry-"));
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
    CREATE TABLE transit_feed_info(id INTEGER PRIMARY KEY, feed_end_date TEXT NOT NULL);
    INSERT INTO transit_feed_info VALUES (1, '20261231');
    CREATE TABLE service_calendars(service_id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL);
    INSERT INTO service_calendars VALUES ('weekday-kric', '20260101', '20261231');
  `);
  db.close();
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  writeFileSync(path.join(assetsDir, "pack.sqlite.gz"), gzBytes);
  const indexPath = path.join(assetsDir, "index.json");
  writeFileSync(indexPath, JSON.stringify({
    schemaVersion: 1,
    freshnessExpiresAt: "2027-01-01T21:39:41.662Z",
    packs: [{
      id: "pack",
      asset: "assets/datapacks/pack.sqlite.gz",
      sha256: sha256(gzBytes),
      sqliteSha256: sha256(sqliteBytes),
    }],
  }));

  // 2026-12-31 23:59:59 KST (= 2026-12-31T14:59:59Z) -> 유효
  const beforeRollover = await runAuditDirect({
    indexPath,
    root: dir,
    now: new Date("2026-12-31T14:59:59.000Z"),
    failOnFeedExpired: true,
  });
  assert.deepEqual(beforeRollover.packs[0].timetableCoverage, {
    seoulDate: "20261231",
    freshnessSeoulDate: "20270102",
    feedEndDate: "20261231",
    isFeedExpired: false,
    isFeedExpiredBeforeFreshness: true,
    serviceCalendarCount: 1,
    serviceCalendarMinStartDate: "20260101",
    serviceCalendarMaxEndDate: "20261231",
    isCalendarExpired: false,
    isCalendarExpiredBeforeFreshness: true,
  });

  // 2027-01-01 00:00:00 KST (= 2026-12-31T15:00:00Z) -> feed/calendar 만료 보고
  const afterRollover = await runAuditDirect({
    indexPath,
    root: dir,
    now: new Date("2026-12-31T15:00:00.000Z"),
  });
  assert.equal(afterRollover.packs[0].timetableCoverage.seoulDate, "20270101");
  assert.equal(afterRollover.packs[0].timetableCoverage.isFeedExpired, true);
  assert.equal(afterRollover.packs[0].timetableCoverage.isCalendarExpired, true);

  await assert.rejects(
    () => runAuditDirect({
      indexPath,
      root: dir,
      now: new Date("2026-12-31T15:00:00.000Z"),
      failOnFeedExpired: true,
    }),
    /transit_feed_info\.feed_end_date expired/i,
  );
});

function createCalendarShortfallAuditPack(dir, {
  freshnessExpiresAt = "2027-01-01T21:39:41.662Z",
  feedEndDate = "20261231",
  calendarEndDate = "20261231",
} = {}) {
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
    CREATE TABLE transit_feed_info(id INTEGER PRIMARY KEY, feed_end_date TEXT NOT NULL);
    CREATE TABLE service_calendars(service_id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL);
  `);
  db.prepare("INSERT INTO transit_feed_info VALUES (1, ?)").run(feedEndDate);
  db.prepare("INSERT INTO service_calendars VALUES ('weekday-kric', '20260101', ?)").run(calendarEndDate);
  db.close();
  const sqliteBytes = readFileSync(sqliteFile);
  const gzBytes = gzipSync(sqliteBytes, { level: 9, mtime: 0 });
  writeFileSync(path.join(assetsDir, "pack.sqlite.gz"), gzBytes);
  const indexPath = path.join(assetsDir, "index.json");
  writeFileSync(indexPath, JSON.stringify({
    schemaVersion: 1,
    freshnessExpiresAt,
    packs: [{
      id: "pack",
      asset: "assets/datapacks/pack.sqlite.gz",
      sha256: sha256(gzBytes),
      sqliteSha256: sha256(sqliteBytes),
    }],
  }));
  return { root: dir, indexPath };
}

test("감사는 달력·feed 만료일이 freshnessExpiresAt보다 이르면 failOnExpired로 거부한다", async () => {
  const shortfallDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-shortfall-"));
  sandboxes.push(shortfallDir);
  const shortfall = createCalendarShortfallAuditPack(shortfallDir);

  // 2026-12-30: 시계 기준으로는 아직 유효하지만 freshnessExpiresAt(2027-01-02 KST)보다 달력이 먼저 끝난다.
  const report = await runAuditDirect({
    indexPath: shortfall.indexPath,
    root: shortfall.root,
    now: new Date("2026-12-30T00:00:00.000Z"),
  });
  assert.equal(report.isExpired, false);
  assert.equal(report.packs[0].timetableCoverage.freshnessSeoulDate, "20270102");
  assert.equal(report.packs[0].timetableCoverage.isFeedExpiredBeforeFreshness, true);
  assert.equal(report.packs[0].timetableCoverage.isCalendarExpiredBeforeFreshness, true);

  await assert.rejects(
    () => runAuditDirect({
      indexPath: shortfall.indexPath,
      root: shortfall.root,
      now: new Date("2026-12-30T00:00:00.000Z"),
      failOnExpired: true,
    }),
    /transit_feed_info\.feed_end_date 20261231 precedes freshnessExpiresAt/i,
  );
  await assert.rejects(
    runAuditCli({
      root: shortfall.root,
      indexPath: shortfall.indexPath,
      extraArgs: ["--fail-on-expired", "--now", "2026-12-30T00:00:00.000Z"],
    }),
    (error) => {
      assert.match(error.stderr, /transit_feed_info\.feed_end_date 20261231 precedes freshnessExpiresAt/i);
      return true;
    },
  );
  // freshnessExpiresAt 시점에 도달하면 달력 불일치보다 먼저 신선도 만료로 fail-fast 거부한다.
  await assert.rejects(
    runAuditCli({
      root: shortfall.root,
      indexPath: shortfall.indexPath,
      extraArgs: ["--fail-on-expired", "--now", "2027-01-01T21:39:41.662Z"],
    }),
    (error) => {
      assert.match(error.stderr, /bundled datapack freshness expired at 2027-01-01T21:39:41\.662Z/);
      return true;
    },
  );

  // feed는 충족하지만 service_calendars만 먼저 끝나는 경우도 거부한다.
  const calendarDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-calendar-shortfall-"));
  sandboxes.push(calendarDir);
  const calendarShortfall = createCalendarShortfallAuditPack(calendarDir, {
    feedEndDate: "20270102",
    calendarEndDate: "20261231",
  });
  await assert.rejects(
    () => runAuditDirect({
      indexPath: calendarShortfall.indexPath,
      root: calendarShortfall.root,
      now: new Date("2026-12-30T00:00:00.000Z"),
      failOnExpired: true,
    }),
    /service_calendars max end_date 20261231 precedes freshnessExpiresAt/i,
  );

  // 달력·feed가 freshnessExpiresAt의 KST 날짜 이상이면 통과한다.
  const alignedDir = mkdtempSync(path.join(tmpdir(), "hub-datapack-audit-aligned-"));
  sandboxes.push(alignedDir);
  const aligned = createCalendarShortfallAuditPack(alignedDir, {
    freshnessExpiresAt: "2026-12-31T14:59:59.000Z",
    feedEndDate: "20261231",
    calendarEndDate: "20261231",
  });
  const alignedReport = await runAuditDirect({
    indexPath: aligned.indexPath,
    root: aligned.root,
    now: new Date("2026-12-30T00:00:00.000Z"),
    failOnExpired: true,
  });
  assert.equal(alignedReport.packs[0].timetableCoverage.freshnessSeoulDate, "20261231");
  assert.equal(alignedReport.packs[0].timetableCoverage.isFeedExpiredBeforeFreshness, false);
  assert.equal(alignedReport.packs[0].timetableCoverage.isCalendarExpiredBeforeFreshness, false);
});

// 재발 방지 가드 1: 워크플로의 번들 데이터팩 감사는 항상 --fail-on-expired를 강제하고 --now 고정 시각 주입을 금지한다.
test("워크플로의 audit-mobile-datapack-assets 호출은 --fail-on-expired를 켜고 --now를 넘기지 않는다", async () => {
  const workflowsDir = path.resolve(import.meta.dirname, "../../.github/workflows");
  const workflowFiles = (await readdir(workflowsDir)).filter((name) => name.endsWith(".yml")).sort();
  const invocations = [];
  for (const file of workflowFiles) {
    const raw = await readFile(path.join(workflowsDir, file), "utf8");
    const joined = raw.replace(/\\\r?\n\s*/gu, " ");
    for (const line of joined.split(/\r?\n/u)) {
      if (!line.includes("tools/ci/audit-mobile-datapack-assets.mjs")) continue;
      if (/^\s*#/u.test(line)) continue;
      invocations.push({ file, command: line.trim() });
    }
  }
  assert.ok(invocations.length >= 4, `expected workflow audit invocations in mobile-ci and release-artifacts, found ${invocations.length}`);
  const filesSeen = new Set(invocations.map(({ file }) => file));
  assert.ok(filesSeen.has("mobile-ci.yml"), "mobile-ci.yml must run audit-mobile-datapack-assets.mjs");
  assert.ok(filesSeen.has("release-artifacts.yml"), "release-artifacts.yml must run audit-mobile-datapack-assets.mjs");
  for (const { file, command } of invocations) {
    assert.match(command, /--fail-on-expired\b/u, `${file} audit invocation must pass --fail-on-expired: ${command}`);
    assert.doesNotMatch(command, /(?:^|\s)--now(?:=|\s|$)/u, `${file} audit invocation must not pin --now: ${command}`);
  }
});

// 재발 방지 가드 2: 만료 게이트를 검증하는 테스트 호출은 모두 고정 시각(now/--now)을 주입해 시간 경과로 깨지지 않게 한다.
test("만료 플래그를 쓰는 audit-mobile-datapack-assets 테스트 호출은 모두 고정 시계를 주입한다", async () => {
  const source = await readFile(import.meta.filename, "utf8");
  const cliExpiryCalls = [];
  const unpinnedCliCalls = [];
  for (const match of source.matchAll(/runAuditCli\(\{[\s\S]*?\}\)/gu)) {
    const call = match[0];
    if (!/--fail-on-(?:feed-)?expired/u.test(call)) continue;
    cliExpiryCalls.push(call);
    if (!/"--now"/u.test(call)) unpinnedCliCalls.push(call.replace(/\s+/gu, " "));
  }
  const directExpiryCalls = [];
  const unpinnedDirectCalls = [];
  for (const match of source.matchAll(/runAuditDirect\(\{[\s\S]*?\}\)/gu)) {
    const call = match[0];
    if (!/failOn(?:Feed)?Expired\s*:\s*true/u.test(call)) continue;
    directExpiryCalls.push(call);
    if (!/\bnow\s*:/u.test(call)) unpinnedDirectCalls.push(call.replace(/\s+/gu, " "));
  }
  assert.ok(cliExpiryCalls.length >= 4, `expected CLI expiry calls to be checked, found ${cliExpiryCalls.length}`);
  assert.ok(directExpiryCalls.length >= 6, `expected direct expiry calls to be checked, found ${directExpiryCalls.length}`);
  assert.deepEqual(unpinnedCliCalls, []);
  assert.deepEqual(unpinnedDirectCalls, []);
});
