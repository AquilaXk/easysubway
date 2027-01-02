import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createSign, generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";

import { sha256 } from "../lib/hash.mjs";
import { runDiffGuardrailCli } from "./check-datapack-diff-guardrail.mjs";
import { canonicalJson, withoutSignature } from "./lib/manifest-validation.mjs";
import {
  CATALOG_GUARDRAIL_TABLES,
  DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH,
  evaluateCatalogDiffGuardrail,
  evaluateManifestDiffGuardrail,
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
  assert.equal(emptiedReport.reasonCode, "UNWAIVABLE_INVARIANT");
  assert.deepEqual(emptiedReport.violationKeys, ["REQUIRED_TABLE_EMPTY:station_exits"]);

  // transfer_rules·station_exits·station_facility_evidence·station_pathway_edges 4종 모두 0행 시
  // 선언(waiver)으로도 우회할 수 없는 Hard Invariant(UNWAIVABLE_INVARIANT)로 차단한다.
  for (const tableName of [
    "transfer_rules",
    "station_exits",
    "station_facility_evidence",
    "station_pathway_edges",
  ]) {
    const zeroTablePath = path.join(dir, `zero-${tableName}.sqlite`);
    createSyntheticCatalogDb(zeroTablePath, { [tableName]: 0 });
    const zeroProfile = profileFromFileSync(zeroTablePath);
    const initialZero = evaluateCatalogDiffGuardrail({ baselineProfile, candidateProfile: zeroProfile });
    assert.equal(initialZero.status, "FAIL", tableName);
    assert.equal(initialZero.reasonCode, "UNWAIVABLE_INVARIANT", tableName);
    assert.deepEqual(initialZero.violationKeys, [`REQUIRED_TABLE_EMPTY:${tableName}`], tableName);
    const waiveAttempt = evaluateCatalogDiffGuardrail({
      baselineProfile,
      candidateProfile: zeroProfile,
      declaration: {
        schemaVersion: 1,
        allowViolations: true,
        declaredViolationKeys: initialZero.violationKeys,
        declaredDiffSha256: initialZero.diffSummarySha256,
        reason: `attempt to waive empty ${tableName}`,
      },
    });
    assert.equal(waiveAttempt.status, "FAIL", `${tableName} waiver must fail`);
    assert.equal(waiveAttempt.reasonCode, "UNWAIVABLE_INVARIANT", `${tableName} waiver must stay unwaivable`);
  }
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

async function buildGzipPackArtifact(dir, name, counts = {}, mutate = null) {
  const sqlitePath = path.join(dir, `${name}.sqlite`);
  createSyntheticCatalogDb(sqlitePath, counts, mutate);
  const sqliteBytes = await readFile(sqlitePath);
  const gzBytes = gzipSync(sqliteBytes);
  return {
    sqliteBytes,
    gzBytes,
    sha256: sha256(gzBytes),
    sqliteSha256: sha256(sqliteBytes),
  };
}

function makeManifestForPack({ pack, releaseSequence = 258, packPath = "catalog/nationwide-v1.sqlite.gz", baseUrl = null }) {
  return {
    manifestVersion: 2,
    channel: "production",
    releaseSequence,
    activePack: { id: "nationwide", version: "1" },
    packs: [
      {
        id: "nationwide",
        version: "1",
        url: baseUrl ? `${baseUrl}/${packPath}` : packPath,
        sha256: pack.sha256,
        sqliteSha256: pack.sqliteSha256,
      },
    ],
  };
}

function mockResponse(status, body) {
  const buffer = body == null
    ? Buffer.alloc(0)
    : Buffer.isBuffer(body)
      ? body
      : Buffer.from(typeof body === "string" ? body : JSON.stringify(body), "utf8");
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers({ "content-length": String(buffer.byteLength) }),
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
    body: new ReadableStream({
      start(controller) {
        if (buffer.byteLength > 0) controller.enqueue(new Uint8Array(buffer));
        controller.close();
      },
    }),
  };
}

test("매니페스트 모드: 직전 운영 팩 정상 통과·5% 급감 차단·선언 승인·GITHUB_OUTPUT 기록을 검증한다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-manifest-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const baseUrl = "https://datapack.example.test";
  const baselinePack = await buildGzipPackArtifact(dir, "baseline");
  const okCandidatePack = await buildGzipPackArtifact(dir, "ok-candidate", { stations: 96 });
  const dropCandidatePack = await buildGzipPackArtifact(dir, "drop-candidate", { stations: 90 });

  const prevPackRelPath = "catalog/nationwide-v1-prev.sqlite.gz";
  const prevManifest = makeManifestForPack({
    pack: baselinePack,
    releaseSequence: 257,
    packPath: prevPackRelPath,
  });

  const stageOk = path.join(dir, "stage-ok");
  await mkdir(path.join(stageOk, "catalog"), { recursive: true });
  const okPackName = `nationwide-v1-${okCandidatePack.sha256.slice(0, 16)}.sqlite.gz`;
  await writeFile(path.join(stageOk, "catalog", okPackName), okCandidatePack.gzBytes);
  const okManifestPath = path.join(stageOk, "catalog/current.json");
  await writeFile(
    okManifestPath,
    JSON.stringify(makeManifestForPack({
      pack: okCandidatePack,
      releaseSequence: 258,
      packPath: `catalog/${okPackName}`,
      baseUrl,
    })),
  );

  const fetchCalls = [];
  const fetchImpl = async (url) => {
    fetchCalls.push(url);
    if (url === `${baseUrl}/catalog/current.json`) return mockResponse(200, prevManifest);
    if (url === `${baseUrl}/${prevPackRelPath}`) return mockResponse(200, baselinePack.gzBytes);
    return mockResponse(404, "not found");
  };

  const reportOut = path.join(dir, "report-ok.json");
  const githubOut = path.join(dir, "github-output-ok.txt");
  await writeFile(githubOut, "");

  const passReport = await runDiffGuardrailCli([
    "--candidate-manifest", okManifestPath,
    "--candidate-root", stageOk,
    "--previous-base-url", baseUrl,
    "--declaration", path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH),
    "--output", reportOut,
    "--github-output", githubOut,
  ], { fetchImpl });

  assert.equal(passReport.status, "PASS");
  assert.equal(passReport.mode, "WITHIN_THRESHOLD");
  assert.equal(passReport.blocking, false);
  assert.equal(passReport.baselineStatus, "LIVE_PRODUCTION_MANIFEST");
  assert.equal(passReport.baselineReleaseSequence, 257);
  assert.equal(passReport.candidateReleaseSequence, 258);
  assert.deepEqual(fetchCalls, [`${baseUrl}/catalog/current.json`, `${baseUrl}/${prevPackRelPath}`]);
  const outLines = await readFile(githubOut, "utf8");
  assert.match(outLines, /^status=PASS$/m);
  assert.match(outLines, /^blocking=false$/m);
  assert.equal(JSON.parse(await readFile(reportOut, "utf8")).status, "PASS");

  // --previous-manifest 제공 시 current.json 원격 재조회 없이 팩만 다운로드한다(production-publish 경로).
  const prevManifestFile = path.join(dir, "current-production.json");
  await writeFile(prevManifestFile, JSON.stringify(prevManifest));
  fetchCalls.length = 0;
  const providedReport = await runDiffGuardrailCli([
    "--candidate-manifest", okManifestPath,
    "--candidate-root", stageOk,
    "--previous-base-url", baseUrl,
    "--previous-manifest", prevManifestFile,
    "--declaration", path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH),
  ], { fetchImpl });
  assert.equal(providedReport.status, "PASS");
  assert.equal(providedReport.baselineStatus, "PROVIDED_MANIFEST_FILE");
  assert.deepEqual(fetchCalls, [`${baseUrl}/${prevPackRelPath}`]);

  // 10% 급감 후보는 차단되고 GITHUB_OUTPUT에 status=FAIL이 기록된다.
  const stageDrop = path.join(dir, "stage-drop");
  await mkdir(path.join(stageDrop, "catalog"), { recursive: true });
  await writeFile(path.join(stageDrop, "catalog/nationwide-v1.sqlite.gz"), dropCandidatePack.gzBytes);
  const dropManifestPath = path.join(stageDrop, "catalog/current.json");
  await writeFile(
    dropManifestPath,
    JSON.stringify(makeManifestForPack({ pack: dropCandidatePack, releaseSequence: 258 })),
  );
  const githubOutFail = path.join(dir, "github-output-fail.txt");
  await writeFile(githubOutFail, "");
  const blockedReport = await runDiffGuardrailCli([
    "--candidate-manifest", dropManifestPath,
    "--candidate-root", stageDrop,
    "--previous-base-url", baseUrl,
    "--declaration", path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH),
    "--github-output", githubOutFail,
  ], { fetchImpl });
  assert.equal(blockedReport.status, "FAIL");
  assert.equal(blockedReport.blocking, true);
  assert.equal(blockedReport.reasonCode, "UNDECLARED_VIOLATIONS");
  assert.deepEqual(blockedReport.violationKeys, ["TABLE_ROW_DROP_EXCEEDED:stations"]);
  assert.match(await readFile(githubOutFail, "utf8"), /^status=FAIL$/m);

  // 명시적 선언(declaredDiffSha256 일치) 시에만 비율 위반을 통과시킨다.
  const approvedDeclPath = path.join(dir, "approved-declaration.json");
  await writeFile(approvedDeclPath, JSON.stringify({
    schemaVersion: 1,
    allowViolations: true,
    declaredViolationKeys: blockedReport.violationKeys,
    declaredDiffSha256: blockedReport.diffSummarySha256,
    reason: "QA approved line consolidation",
  }));
  const waivedReport = await runDiffGuardrailCli([
    "--candidate-manifest", dropManifestPath,
    "--candidate-root", stageDrop,
    "--previous-base-url", baseUrl,
    "--declaration", approvedDeclPath,
  ], { fetchImpl });
  assert.equal(waivedReport.status, "PASS");
  assert.equal(waivedReport.mode, "WAIVED_BY_DECLARATION");
  assert.equal(waivedReport.blocking, false);
});

test("매니페스트 모드 Fail-Closed: 최초 발행 404 규칙·비초기 404 차단·조회 실패·해시 변조·URL 위반을 거부한다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-manifest-fc-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const baseUrl = "https://datapack.example.test";
  const goodPack = await buildGzipPackArtifact(dir, "good");
  const badInvPack = await buildGzipPackArtifact(dir, "bad-inv", {}, (db) => {
    db.exec("UPDATE network_edges SET duration_seconds = -1 WHERE id = 'ed-0'");
  });

  const writeStage = async (name, pack, releaseSequence) => {
    const stageDir = path.join(dir, name);
    await mkdir(path.join(stageDir, "catalog"), { recursive: true });
    await writeFile(path.join(stageDir, "catalog/nationwide-v1.sqlite.gz"), pack.gzBytes);
    const manifestPath = path.join(stageDir, "catalog/current.json");
    await writeFile(manifestPath, JSON.stringify(makeManifestForPack({ pack, releaseSequence })));
    return { stageDir, manifestPath };
  };

  const seq1Good = await writeStage("seq1-good", goodPack, 1);
  const seq1BadInv = await writeStage("seq1-bad-inv", badInvPack, 1);
  const seq258Good = await writeStage("seq258-good", goodPack, 258);
  const defaultDecl = JSON.parse(await readFile(path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH), "utf8"));
  const fetch404 = async () => mockResponse(404, "not found");

  // 최초 발행(releaseSequence === 1) + 404 -> 후보 Hard Invariant 검증으로 통과.
  const initialPass = await evaluateManifestDiffGuardrail({
    candidateManifestPath: seq1Good.manifestPath,
    candidateRoot: seq1Good.stageDir,
    previousBaseUrl: baseUrl,
    declaration: defaultDecl,
    fetchImpl: fetch404,
  });
  assert.equal(initialPass.status, "PASS");
  assert.equal(initialPass.mode, "INITIAL_RELEASE_INVARIANT_ONLY");
  assert.equal(initialPass.baselineStatus, "INITIAL_RELEASE_404");

  // 최초 발행이어도 Hard Invariant 위반은 차단한다.
  const initialBadInv = await evaluateManifestDiffGuardrail({
    candidateManifestPath: seq1BadInv.manifestPath,
    candidateRoot: seq1BadInv.stageDir,
    previousBaseUrl: baseUrl,
    declaration: defaultDecl,
    fetchImpl: fetch404,
  });
  assert.equal(initialBadInv.status, "FAIL");
  assert.equal(initialBadInv.reasonCode, "UNWAIVABLE_INVARIANT");

  // 비초기 릴리스(releaseSequence > 1)에서 404는 조용히 우회하지 않고 Fail-Closed 차단한다.
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq258Good.manifestPath,
      candidateRoot: seq258Good.stageDir,
      previousBaseUrl: baseUrl,
      declaration: defaultDecl,
      fetchImpl: fetch404,
    }),
    /DIFF_GUARDRAIL_BASELINE_NOT_FOUND/u,
  );

  // current.json 503/네트워크 오류는 Fail-Closed 차단한다.
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq1Good.manifestPath,
      candidateRoot: seq1Good.stageDir,
      previousBaseUrl: baseUrl,
      fetchImpl: async () => mockResponse(503, "unavailable"),
    }),
    /DIFF_GUARDRAIL_BASELINE_FETCH_FAILED/u,
  );
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq1Good.manifestPath,
      candidateRoot: seq1Good.stageDir,
      previousBaseUrl: baseUrl,
      fetchImpl: async () => { throw new Error("ECONNRESET"); },
    }),
    /DIFF_GUARDRAIL_BASELINE_FETCH_FAILED/u,
  );

  // current.json은 200이지만 팩이 404이거나 SHA-256이 불일치하면 Fail-Closed 차단한다.
  const prevManifest = makeManifestForPack({ pack: goodPack, releaseSequence: 257 });
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq258Good.manifestPath,
      candidateRoot: seq258Good.stageDir,
      previousBaseUrl: baseUrl,
      fetchImpl: async (url) => (
        url.endsWith("/catalog/current.json")
          ? mockResponse(200, prevManifest)
          : mockResponse(404, "missing pack")
      ),
    }),
    /DIFF_GUARDRAIL_BASELINE_PACK_FETCH_FAILED/u,
  );

  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq258Good.manifestPath,
      candidateRoot: seq258Good.stageDir,
      previousBaseUrl: baseUrl,
      fetchImpl: async (url) => (
        url.endsWith("/catalog/current.json")
          ? mockResponse(200, prevManifest)
          : mockResponse(200, Buffer.from("tampered-bytes"))
      ),
    }),
    /DIFF_GUARDRAIL_BASELINE_SHA256_MISMATCH/u,
  );

  // 비-HTTPS·로컬 URL 및 플래그 혼합은 Fail-Closed 차단한다.
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath: seq258Good.manifestPath,
      candidateRoot: seq258Good.stageDir,
      previousBaseUrl: "http://datapack.example.test",
      fetchImpl: fetch404,
    }),
    /DIFF_GUARDRAIL_INVALID_URL/u,
  );
  await assert.rejects(
    () => runDiffGuardrailCli([
      "--baseline", REAL_NATIONWIDE_PACK,
      "--candidate-manifest", seq258Good.manifestPath,
      "--candidate-root", seq258Good.stageDir,
      "--previous-base-url", baseUrl,
    ], { fetchImpl: fetch404 }),
    /cannot combine direct pack flags/u,
  );
});

test("매니페스트 모드 보안 강화: baseline current.json 조회 시 Cache-Control: no-cache를 보내고 서명을 fail-closed로 검증한다", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "diff-guardrail-sig-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const signingEnv = {
    EASYSUBWAY_DATAPACK_SIGNING_KEY_ID: "production-v1",
    EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM: publicKeyPem,
  };

  const baseUrl = "https://datapack.example.test";
  const baselinePack = await buildGzipPackArtifact(dir, "baseline");
  const candidatePack = await buildGzipPackArtifact(dir, "candidate", { stations: 98 });

  const stageDir = path.join(dir, "stage");
  await mkdir(path.join(stageDir, "catalog"), { recursive: true });
  await writeFile(path.join(stageDir, "catalog/nationwide-v1.sqlite.gz"), candidatePack.gzBytes);
  const candidateManifestPath = path.join(stageDir, "catalog/current.json");
  await writeFile(
    candidateManifestPath,
    JSON.stringify(makeManifestForPack({ pack: candidatePack, releaseSequence: 258 })),
  );

  const signedBaseline = {
    ...makeManifestForPack({
      pack: baselinePack,
      releaseSequence: 257,
      packPath: "catalog/nationwide-v1-prev.sqlite.gz",
    }),
    keyId: "production-v1",
  };
  signedBaseline.packs[0].artifactKind = "production";
  signedBaseline.signature = {
    algorithm: "rsa-sha256-manifest-v2",
    value: createSign("RSA-SHA256")
      .update(canonicalJson(withoutSignature(signedBaseline)))
      .sign(privateKeyPem)
      .toString("base64url"),
  };

  const observedHeaders = [];
  const makeFetch = (manifestPayload) => async (url, init = {}) => {
    observedHeaders.push({ url, headers: init?.headers ?? null });
    if (url === `${baseUrl}/catalog/current.json`) return mockResponse(200, manifestPayload);
    if (url === `${baseUrl}/catalog/nationwide-v1-prev.sqlite.gz`) return mockResponse(200, baselinePack.gzBytes);
    return mockResponse(404, "not found");
  };

  // (1) 정상 RSA 서명 baseline + --require-baseline-signature 통과 & no-cache 헤더 전송 확인
  const passReport = await runDiffGuardrailCli([
    "--candidate-manifest", candidateManifestPath,
    "--candidate-root", stageDir,
    "--previous-base-url", baseUrl,
    "--declaration", path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH),
    "--require-baseline-signature",
  ], { fetchImpl: makeFetch(signedBaseline), signingEnv });

  assert.equal(passReport.status, "PASS");
  assert.equal(observedHeaders[0].url, `${baseUrl}/catalog/current.json`);
  assert.equal(observedHeaders[0].headers?.["cache-control"], "no-cache");
  assert.equal(observedHeaders[0].headers?.pragma, "no-cache");

  // (2) 서명 변조 baseline -> fail-closed 거부
  const tamperedBaseline = structuredClone(signedBaseline);
  tamperedBaseline.releaseSequence = 256;
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath,
      candidateRoot: stageDir,
      previousBaseUrl: baseUrl,
      requireBaselineSignature: true,
      signingEnv,
      fetchImpl: makeFetch(tamperedBaseline),
    }),
    /DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE/u,
  );

  // (3) 서명 필드 제거(unsigned) baseline -> --require-baseline-signature 시 fail-closed 거부
  const unsignedBaseline = withoutSignature(signedBaseline);
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath,
      candidateRoot: stageDir,
      previousBaseUrl: baseUrl,
      requireBaselineSignature: true,
      signingEnv,
      fetchImpl: makeFetch(unsignedBaseline),
    }),
    /DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE/u,
  );

  // (4) 공개키 누락 -> fail-closed 거부
  await assert.rejects(
    () => evaluateManifestDiffGuardrail({
      candidateManifestPath,
      candidateRoot: stageDir,
      previousBaseUrl: baseUrl,
      requireBaselineSignature: true,
      signingEnv: {},
      fetchImpl: makeFetch(signedBaseline),
    }),
    /DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE/u,
  );

  // (5) --previous-manifest 경로(production-publish)에서도 RSA 서명·채널 다운그레이드를 fail-closed 거부한다.
  const validPrevFile = path.join(dir, "valid-prev-manifest.json");
  await writeFile(validPrevFile, JSON.stringify(signedBaseline));
  const prevFilePass = await runDiffGuardrailCli([
    "--candidate-manifest", candidateManifestPath,
    "--candidate-root", stageDir,
    "--previous-base-url", baseUrl,
    "--previous-manifest", validPrevFile,
    "--declaration", path.join(REPO_ROOT, DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH),
    "--require-baseline-signature",
  ], { fetchImpl: makeFetch(signedBaseline), signingEnv });
  assert.equal(prevFilePass.status, "PASS");
  assert.equal(prevFilePass.baselineStatus, "PROVIDED_MANIFEST_FILE");

  const tamperedPrevFile = path.join(dir, "tampered-prev-manifest.json");
  await writeFile(tamperedPrevFile, JSON.stringify(tamperedBaseline));
  await assert.rejects(
    () => runDiffGuardrailCli([
      "--candidate-manifest", candidateManifestPath,
      "--candidate-root", stageDir,
      "--previous-base-url", baseUrl,
      "--previous-manifest", tamperedPrevFile,
      "--require-baseline-signature",
    ], { fetchImpl: makeFetch(signedBaseline), signingEnv }),
    /DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE/u,
  );

  // (6) channel: "dev" + artifactKind 제거 + 자체 계산 sha256-manifest-v2 다운그레이드 공격 -> fail-closed 거부
  const downgradeUnsigned = {
    ...makeManifestForPack({
      pack: baselinePack,
      releaseSequence: 257,
      packPath: "catalog/nationwide-v1-prev.sqlite.gz",
    }),
    channel: "dev",
  };
  const downgradeManifest = {
    ...downgradeUnsigned,
    signature: {
      algorithm: "sha256-manifest-v2",
      value: sha256(Buffer.from(canonicalJson(downgradeUnsigned))),
    },
  };
  const downgradePrevFile = path.join(dir, "downgrade-prev-manifest.json");
  await writeFile(downgradePrevFile, JSON.stringify(downgradeManifest));
  await assert.rejects(
    () => runDiffGuardrailCli([
      "--candidate-manifest", candidateManifestPath,
      "--candidate-root", stageDir,
      "--previous-base-url", baseUrl,
      "--previous-manifest", downgradePrevFile,
      "--require-baseline-signature",
    ], { fetchImpl: makeFetch(downgradeManifest), signingEnv }),
    /DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE/u,
  );
});
