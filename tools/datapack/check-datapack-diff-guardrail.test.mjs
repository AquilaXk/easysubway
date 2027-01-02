import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import {
  CATALOG_GUARDRAIL_TABLES,
  evaluateCatalogDiffGuardrail,
  profileCatalogPackFile,
  profileCatalogSqliteDatabase,
} from "./lib/datapack-diff-guardrail.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const CLI_PATH = path.join(REPO_ROOT, "tools/datapack/check-datapack-diff-guardrail.mjs");
const REAL_NATIONWIDE_PACK = path.join(REPO_ROOT, "apps/mobile/assets/datapacks/nationwide.sqlite.gz");

function createSyntheticCatalogDb(filePath, counts = {}, mutate = null) {
  const defaultCounts = {
    stations: 100,
    lines: 20,
    station_lines: 100,
    network_edges: 100,
    transfer_rules: 40,
    transit_trips: 100,
    transit_stop_times: 200,
    facilities: 100,
    station_exits: 10,
    station_facility_evidence: 100,
    station_pathway_edges: 50,
    ...counts,
  };

  const db = new DatabaseSync(filePath);
  try {
    db.exec(`
      CREATE TABLE stations (id TEXT, name_ko TEXT, latitude REAL, longitude REAL);
      CREATE TABLE lines (id TEXT);
      CREATE TABLE station_lines (station_id TEXT, line_id TEXT);
      CREATE TABLE network_edges (id TEXT, duration_seconds INTEGER, distance_meters INTEGER);
      CREATE TABLE transfer_rules (id TEXT);
      CREATE TABLE transit_trips (id TEXT);
      CREATE TABLE transit_stop_times (trip_id TEXT, stop_sequence INTEGER, arrival_seconds INTEGER, departure_seconds INTEGER);
      CREATE TABLE facilities (id TEXT);
      CREATE TABLE station_exits (id TEXT);
      CREATE TABLE station_facility_evidence (id TEXT);
      CREATE TABLE station_pathway_edges (id TEXT);
    `);
    const insertRows = (sql, count, makeParams) => {
      const stmt = db.prepare(sql);
      for (let i = 0; i < count; i += 1) stmt.run(...makeParams(i));
    };
    insertRows("INSERT INTO stations VALUES (?, ?, ?, ?)", defaultCounts.stations, (i) => [
      `st-${i}`, `역${i}`, i % 3 === 0 ? null : 37.5, i % 3 === 0 ? null : 127.0,
    ]);
    insertRows("INSERT INTO lines VALUES (?)", defaultCounts.lines, (i) => [`ln-${i}`]);
    insertRows("INSERT INTO station_lines VALUES (?, ?)", defaultCounts.station_lines, (i) => [`st-${i}`, `ln-0`]);
    insertRows("INSERT INTO network_edges VALUES (?, ?, ?)", defaultCounts.network_edges, (i) => [`ed-${i}`, 120, 900]);
    insertRows("INSERT INTO transfer_rules VALUES (?)", defaultCounts.transfer_rules, (i) => [`tr-${i}`]);
    insertRows("INSERT INTO transit_trips VALUES (?)", defaultCounts.transit_trips, (i) => [`tp-${i}`]);
    insertRows("INSERT INTO transit_stop_times VALUES (?, ?, ?, ?)", defaultCounts.transit_stop_times, (i) => [`tp-0`, i, 1000 + i * 60, 1020 + i * 60]);
    insertRows("INSERT INTO facilities VALUES (?)", defaultCounts.facilities, (i) => [`fa-${i}`]);
    insertRows("INSERT INTO station_exits VALUES (?)", defaultCounts.station_exits, (i) => [`ex-${i}`]);
    insertRows("INSERT INTO station_facility_evidence VALUES (?)", defaultCounts.station_facility_evidence, (i) => [`fe-${i}`]);
    insertRows("INSERT INTO station_pathway_edges VALUES (?)", defaultCounts.station_pathway_edges, (i) => [`pe-${i}`]);
    if (mutate) mutate(db);
  } finally {
    db.close();
  }
}

function profileFromFileSync(filePath) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    return profileCatalogSqliteDatabase(db);
  } finally {
    db.close();
  }
}

test("실제 nationwide.sqlite.gz를 self-diff로 검증하면 11개 실테이블 모두 PASS하고 행 수가 정확하다", async () => {
  const profile = await profileCatalogPackFile(REAL_NATIONWIDE_PACK);
  assert.deepEqual(profile.missingTables, []);
  assert.deepEqual(Object.keys(profile.tableCounts), [...CATALOG_GUARDRAIL_TABLES]);
  assert.equal(profile.tableCounts.stations, 943);
  assert.equal(profile.tableCounts.lines, 36);
  assert.equal(profile.tableCounts.station_lines, 1102);
  assert.equal(profile.tableCounts.network_edges, 2212);
  assert.equal(profile.tableCounts.transfer_rules, 388);
  assert.equal(profile.tableCounts.transit_trips, 7926);
  assert.equal(profile.tableCounts.transit_stop_times, 215834);
  assert.equal(profile.tableCounts.facilities, 5221);
  assert.equal(profile.tableCounts.station_exits, 391);
  assert.equal(profile.tableCounts.station_facility_evidence, 2838);
  assert.equal(profile.tableCounts.station_pathway_edges, 776);
  assert.deepEqual(profile.invariants, {
    stationNullIdentityCount: 0,
    stationCoordOutOfBoundsCount: 0,
    edgeNegativeMetricCount: 0,
    stopTimeInvalidOrderCount: 0,
  });

  const report = evaluateCatalogDiffGuardrail({ baselineProfile: profile, candidateProfile: profile });
  assert.equal(report.status, "PASS");
  assert.equal(report.mode, "WITHIN_THRESHOLD");
  assert.equal(report.blocking, false);
  assert.equal(report.violations.length, 0);
});

test("행 급감 5% 초과·급증 25% 초과·0행 전멸은 차단하고 4% 감소와 최소 모수 미만 변화는 통과시킨다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-ratios-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const basePath = path.join(dir, "base.sqlite");
  const okDropPath = path.join(dir, "ok-drop.sqlite");
  const badDropPath = path.join(dir, "bad-drop.sqlite");
  const badSpikePath = path.join(dir, "bad-spike.sqlite");
  const emptiedPath = path.join(dir, "emptied.sqlite");

  createSyntheticCatalogDb(basePath);
  // stations 4% 감소(96), 소규모 station_exits 10->9(10% 감소, 최소 모수 20 미만) -> PASS
  createSyntheticCatalogDb(okDropPath, { stations: 96, station_exits: 9 });
  // transit_trips 6% 감소(94) -> FAIL
  createSyntheticCatalogDb(badDropPath, { transit_trips: 94 });
  // facilities 30% 급증(130) -> FAIL
  createSyntheticCatalogDb(badSpikePath, { facilities: 130 });
  // station_exits 10 -> 0 (0행 전멸은 모수 무관 차단) -> FAIL
  createSyntheticCatalogDb(emptiedPath, { station_exits: 0 });

  const baselineProfile = profileFromFileSync(basePath);

  const okReport = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: profileFromFileSync(okDropPath) });
  assert.equal(okReport.status, "PASS");
  assert.equal(okReport.blocking, false);

  const dropReport = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: profileFromFileSync(badDropPath) });
  assert.equal(dropReport.status, "FAIL");
  assert.equal(dropReport.reasonCode, "UNDECLARED_VIOLATIONS");
  assert.deepEqual(dropReport.violationKeys, ["TABLE_ROW_DROP_EXCEEDED:transit_trips"]);

  const spikeReport = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: profileFromFileSync(badSpikePath) });
  assert.equal(spikeReport.status, "FAIL");
  assert.deepEqual(spikeReport.violationKeys, ["TABLE_ROW_SPIKE_EXCEEDED:facilities"]);

  const emptiedReport = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: profileFromFileSync(emptiedPath) });
  assert.equal(emptiedReport.status, "FAIL");
  assert.deepEqual(emptiedReport.violationKeys, ["REQUIRED_TABLE_EMPTIED:station_exits"]);
});

test("명시적 declaration은 비율 위반만 정확 일치 시 통과시키고 해시 불일치·STALE·Hard Invariant는 차단한다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-decl-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const basePath = path.join(dir, "base.sqlite");
  const dropPath = path.join(dir, "drop.sqlite");
  const badInvariantPath = path.join(dir, "bad-invariant.sqlite");
  createSyntheticCatalogDb(basePath);
  createSyntheticCatalogDb(dropPath, { stations: 92 });
  createSyntheticCatalogDb(badInvariantPath, {}, (db) => {
    db.exec("UPDATE network_edges SET duration_seconds = -5 WHERE id = 'ed-0'");
    db.exec("UPDATE stations SET latitude = 50.0, longitude = 127.0 WHERE id = 'st-1'");
    db.exec("UPDATE transit_stop_times SET departure_seconds = arrival_seconds - 10 WHERE stop_sequence = 0");
  });

  const baselineProfile = profileFromFileSync(basePath);
  const dropProfile = profileFromFileSync(dropPath);
  const initial = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: dropProfile });
  assert.equal(initial.status, "FAIL");

  const validDeclaration = {
    schemaVersion: 1,
    allowViolations: true,
    declaredViolationKeys: initial.violationKeys,
    declaredDiffSha256: initial.diffSummarySha256,
    reason: "QA approved station consolidation",
  };
  const waived = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: dropProfile, declaration: validDeclaration });
  assert.equal(waived.status, "PASS");
  assert.equal(waived.mode, "WAIVED_BY_DECLARATION");
  assert.equal(waived.blocking, false);

  const wrongHash = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile: dropProfile,
    declaration: { ...validDeclaration, declaredDiffSha256: "0".repeat(64) },
  });
  assert.equal(wrongHash.reasonCode, "DECLARATION_SHA256_MISMATCH");

  const wrongKeys = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile: dropProfile,
    declaration: { ...validDeclaration, declaredViolationKeys: ["TABLE_ROW_DROP_EXCEEDED:facilities"] },
  });
  assert.equal(wrongKeys.reasonCode, "DECLARATION_KEYS_MISMATCH");

  const emptyReason = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile: dropProfile,
    declaration: { ...validDeclaration, reason: "   " },
  });
  assert.equal(emptyReason.reasonCode, "DECLARATION_REASON_REQUIRED");

  const stale = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile: baselineProfile,
    declaration: validDeclaration,
  });
  assert.equal(stale.reasonCode, "STALE_DECLARATION");

  const badInvProfile = profileFromFileSync(badInvariantPath);
  const invInitial = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: badInvProfile });
  assert.deepEqual(invInitial.violationKeys, [
    "EDGE_NEGATIVE_METRIC:network_edges",
    "STATION_COORD_OUT_OF_BOUNDS:stations",
    "STOP_TIME_INVALID_ORDER:transit_stop_times",
  ]);
  const invWaiveAttempt = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile: badInvProfile,
    declaration: {
      schemaVersion: 1,
      allowViolations: true,
      declaredViolationKeys: invInitial.violationKeys,
      declaredDiffSha256: invInitial.diffSummarySha256,
      reason: "attempt to bypass hard invariant",
    },
  });
  assert.equal(invWaiveAttempt.status, "FAIL");
  assert.equal(invWaiveAttempt.reasonCode, "UNWAIVABLE_INVARIANT");
});

test("손상 gzip·크기 상한 초과·잘못된 CLI 인자는 fail-closed로 거부한다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-failclosed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const corruptGz = path.join(dir, "corrupt.sqlite.gz");
  await writeFile(corruptGz, Buffer.from("not-a-valid-gzip"));
  await assert.rejects(() => profileCatalogPackFile(corruptGz));

  const fakeSqliteGz = path.join(dir, "fake.sqlite.gz");
  await writeFile(fakeSqliteGz, gzipSync(Buffer.from("not-a-sqlite-file")));
  await assert.rejects(() => profileCatalogPackFile(fakeSqliteGz), /SQLite format 3 header/u);

  const validSqlite = path.join(dir, "valid.sqlite");
  createSyntheticCatalogDb(validSqlite);
  await assert.rejects(
    () => profileCatalogPackFile(validSqlite, { maxOutputLength: 64 }),
    /DIFF_GUARDRAIL_SIZE_LIMIT_EXCEEDED/u,
  );

  const cliPass = await execFileAsync(process.execPath, [
    CLI_PATH,
    "--baseline", REAL_NATIONWIDE_PACK,
    "--candidate", REAL_NATIONWIDE_PACK,
  ]);
  assert.equal(JSON.parse(cliPass.stdout).status, "PASS");

  const badDropPath = path.join(dir, "cli-drop.sqlite");
  createSyntheticCatalogDb(badDropPath, { stations: 90 });
  const cliFail = await execFileAsync(process.execPath, [
    CLI_PATH,
    "--baseline", validSqlite,
    "--candidate", badDropPath,
  ]).then(() => null, (err) => err);
  assert.equal(cliFail?.code, 1);
  assert.match(String(cliFail?.stderr), /diff guardrail blocked/u);
});
