import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";

import {
  applyStationImportance,
  assertStationImportance,
} from "./apply-station-importance-to-bundled-pack.mjs";
import {
  assertValidStationImportanceSnapshot,
  normalizeStationNameKey,
  resolveStationImportance,
  STATION_IMPORTANCE_SNAPSHOT_KIND,
  stationImportanceSummary,
  stationNameKeys,
} from "./lib/station-importance.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const snapshotPath = path.join(root, "tools/datapack/sources/station-ridership-daily-20261219.json");
const packPath = path.join(root, "apps/mobile/assets/datapacks/nationwide.sqlite.gz");
const indexPath = path.join(root, "apps/mobile/assets/datapacks/index.json");

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function syntheticSnapshot(rows) {
  return {
    schemaVersion: 1,
    artifactKind: STATION_IMPORTANCE_SNAPSHOT_KIND,
    capturedAt: "2026-12-22T14:00:00.000Z",
    periodStart: "2026-12-18",
    periodEnd: "2026-12-19",
    dayCount: 2,
    rowCount: rows.length,
    rows,
  };
}

test("역명 키는 공백·역 접미사·괄호 부역명·가운뎃점 차이를 정규화한다", () => {
  assert.equal(normalizeStationNameKey(" 서울역 "), "서울");
  assert.equal(normalizeStationNameKey("이촌(국립중앙박물관)"), "이촌");
  assert.equal(normalizeStationNameKey("천호(풍납토성)"), "천호");
  assert.equal(normalizeStationNameKey("가정(루원시티)"), "가정");
  assert.equal(normalizeStationNameKey("시청.용인대"), "시청.용인대");
  assert.equal(normalizeStationNameKey("시청ㆍ용인대"), "시청.용인대");
  assert.deepEqual(
    [...stationNameKeys({ nameKo: "총신대입구", nameSub: "이수" })].sort(),
    ["이수", "총신대입구"],
  );
  assert.deepEqual(
    [...stationNameKeys({ nameKo: "이촌(국립중앙박물관)" })].sort(),
    ["국립중앙박물관", "이촌"],
  );
});

test("호선+역명 조인은 통합 역의 호선별 값을 합산하고 미매칭 역은 점수를 만들지 않는다", () => {
  const stations = [
    { id: "station-seoul", nameKo: "서울역", nameSub: "", region: "수도권", lines: ["수도권 1호선", "수도권 4호선"] },
    { id: "station-sau", nameKo: "사우", nameSub: "", region: "수도권", lines: ["수도권 김포골드라인"] },
    { id: "station-sinchon-2", nameKo: "신촌", nameSub: "", region: "수도권", lines: ["수도권 2호선"] },
    { id: "station-sinchon-gj", nameKo: "신촌", nameSub: "", region: "수도권", lines: ["수도권 경의중앙"] },
    { id: "station-oneday", nameKo: "하루역", nameSub: "", region: "수도권", lines: ["수도권 9호선"] },
  ];
  const snapshot = syntheticSnapshot([
    { date: "2026-12-18", line: "1호선", station: "서울역", boarding: 100, alighting: 50 },
    { date: "2026-12-18", line: "경부선", station: "서울역", boarding: 5, alighting: 5 },
    { date: "2026-12-18", line: "4호선", station: "서울역", boarding: 10, alighting: 5 },
    { date: "2026-12-18", line: "2호선", station: "신촌", boarding: 20, alighting: 30 },
    { date: "2026-12-18", line: "경의선", station: "신촌", boarding: 7, alighting: 3 },
    { date: "2026-12-18", line: "9호선2~3단계", station: "하루역", boarding: 4, alighting: 6 },
    { date: "2026-12-19", line: "1호선", station: "서울역", boarding: 50, alighting: 50 },
    { date: "2026-12-19", line: "4호선", station: "서울역", boarding: 10, alighting: 10 },
    { date: "2026-12-19", line: "2호선", station: "신촌", boarding: 30, alighting: 20 },
    { date: "2026-12-19", line: "경의선", station: "신촌", boarding: 3, alighting: 7 },
    { date: "2026-12-19", line: "경의선", station: "검암", boarding: 1, alighting: 0 },
  ]);
  const result = resolveStationImportance({ stations, snapshot });

  assert.deepEqual(stationImportanceSummary(result), {
    matchedStations: 4,
    unmatchedStations: 1,
    unmatchedSourceRows: 1,
  });
  assert.equal(result.stationScores.get("station-seoul").score, 147.5);
  assert.equal(result.stationScores.get("station-seoul").matchedDayCount, 2);
  assert.equal(result.stationScores.get("station-seoul").rowCount, 5);
  assert.equal(result.stationScores.get("station-sinchon-2").score, 50);
  assert.equal(result.stationScores.get("station-sinchon-gj").score, 10);
  assert.equal(result.stationScores.get("station-oneday").score, 10);
  assert.equal(result.stationScores.has("station-sau"), false);
  assert.deepEqual(result.unmatchedStations.map(({ id }) => id), ["station-sau"]);
  assert.deepEqual(result.unmatchedSourceRows, [
    { line: "경의선", station: "검암", reason: "UNMATCHED" },
  ]);
});

test("승하차 snapshot 검증은 날짜 범위·음수·행 수를 거부한다", () => {
  const base = syntheticSnapshot([
    { date: "2026-12-18", line: "1호선", station: "서울역", boarding: 1, alighting: 2 },
    { date: "2026-12-19", line: "1호선", station: "서울역", boarding: 1, alighting: 2 },
  ]);
  assert.doesNotThrow(() => assertValidStationImportanceSnapshot(base));
  assert.throws(() => assertValidStationImportanceSnapshot({ ...base, rowCount: 3 }), /rowCount/);
  assert.throws(
    () => assertValidStationImportanceSnapshot({
      ...base,
      rows: base.rows.map((row, index) => (index === 0 ? { ...row, date: "2026-12-20" } : row)),
    }),
    /outside the snapshot period/,
  );
  assert.throws(
    () => assertValidStationImportanceSnapshot({
      ...base,
      rows: base.rows.map((row, index) => (index === 0 ? { ...row, boarding: -1 } : row)),
    }),
    /non-negative/,
  );
});

test("번들 nationwide 팩은 snapshot에서 계산한 중요도 점수와 인덱스 해시를 유지한다", async () => {
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  const gzipBytes = await readFile(packPath);
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  const sqliteBytes = gunzipSync(gzipBytes);
  const pack = index.packs.find(({ id }) => id === "nationwide");
  assert.equal(pack.sha256, sha256(gzipBytes));
  assert.equal(pack.sqliteSha256, sha256(sqliteBytes));
  assert.equal(pack.byteSize, gzipBytes.length);

  const directory = await mkdtemp(path.join(os.tmpdir(), "station-importance-test-"));
  try {
    const sqlitePath = path.join(directory, "nationwide.sqlite");
    await writeFile(sqlitePath, sqliteBytes);
    const database = new DatabaseSync(sqlitePath, { readOnly: true });
    try {
      const result = assertStationImportance(database, snapshot);
      assert.deepEqual(stationImportanceSummary(result), {
        matchedStations: 530,
        unmatchedStations: 413,
        unmatchedSourceRows: 2,
      });
      assert.equal(database.prepare("PRAGMA user_version").get().user_version, 19);
      assert.equal(
        database.prepare("SELECT value FROM catalog_metadata WHERE key = 'schemaVersion'").get().value,
        "1",
      );
      const score = (id) => database.prepare(
        "SELECT importance_score AS score FROM stations WHERE id = ?",
      ).get(id).score;
      assert.equal(score("station-2af75c3d707b"), 255914.286);
      assert.equal(score("station-0cce8d2bc412"), 5056.786);
      assert.equal(score("station-ee9d893df118"), 0);
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("중요도 컬럼이 없는 번들 팩에 열을 추가해 점수를 채우고 재실행은 변경이 없다", async () => {
  const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
  const directory = await mkdtemp(path.join(os.tmpdir(), "station-importance-legacy-"));
  try {
    const sqlitePath = path.join(directory, "legacy.sqlite");
    await writeFile(sqlitePath, gunzipSync(await readFile(packPath)));
    let database = new DatabaseSync(sqlitePath);
    database.exec("ALTER TABLE stations DROP COLUMN importance_score");
    const columnsBefore = database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name);
    assert.equal(columnsBefore.includes("importance_score"), false);
    database.close();

    database = new DatabaseSync(sqlitePath);
    try {
      const first = applyStationImportance(database, snapshot);
      assert.equal(first.changed, 530);
      assert.equal(first.stationScores.get("station-2af75c3d707b").score, 255914.286);
      const second = applyStationImportance(database, snapshot);
      assert.equal(second.changed, 0);
      assert.doesNotThrow(() => assertStationImportance(database, snapshot));
    } finally {
      database.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
