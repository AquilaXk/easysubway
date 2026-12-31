import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";

import {
  applyStationI18nNamesToPack,
  assertValidStationI18nSnapshot,
  cleanLocalizedStationName,
  normalizeStationNameKey,
  resolveStationLocalizedNames,
} from "./lib/station-i18n-names.mjs";
import { candidatePinnedJson, candidatePinnedReader } from "./test-fixtures/candidate-pinned-inputs.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const STATION_I18N_SNAPSHOT_PATH = "tools/datapack/sources/kric-station-i18n-names-20261222.json";
let pinnedReaderPromise;
const readPinned = (relative) => (pinnedReaderPromise ??= candidatePinnedReader({ root })).then((read) => read(relative));

test("역명 키는 괄호 부역명·역 접미사·공백·가운뎃점 차이를 정규화한다", () => {
  assert.equal(normalizeStationNameKey("경성대ㆍ부경대(동명대학교)"), "경성대.부경대");
  assert.equal(normalizeStationNameKey("경성대.부경대"), "경성대.부경대");
  assert.equal(normalizeStationNameKey("남춘천역((강원대)"), "남춘천");
  assert.equal(normalizeStationNameKey("서울역"), "서울");
  assert.equal(normalizeStationNameKey("이촌 "), "이촌");
});

test("다국어 역명 정제는 자리표시자·한글 혼입·주석을 빈 값으로 두고 원문 표기만 유지한다", () => {
  assert.equal(cleanLocalizedStationName("없음", "ja"), "");
  assert.equal(cleanLocalizedStationName("해당없음", "zhHans"), "");
  assert.equal(cleanLocalizedStationName("삭제요청", "zhHans"), "");
  assert.equal(cleanLocalizedStationName("-", "zhHant"), "");
  assert.equal(cleanLocalizedStationName("板岩(大田大) / 한자", "zhHans"), "");
  assert.equal(cleanLocalizedStationName("西大田네거리 / 한자", "zhHans"), "");
  assert.equal(cleanLocalizedStationName("인천空港1터미널", "zhHans"), "");
  assert.equal(cleanLocalizedStationName("Yuseong Spa\n(Chungnam Nat'l Univ.)", "en"), "Yuseong Spa (Chungnam Nat'l Univ.)");
  assert.equal(cleanLocalizedStationName(" ソウル駅 ", "ja"), "ソウル駅");
  assert.equal(cleanLocalizedStationName("ソヅョソニ", "ja"), "");
  assert.equal(cleanLocalizedStationName("カンナム", "ja"), "カンナム");
  assert.equal(cleanLocalizedStationName("서울역", "ja"), "");
  assert.equal(cleanLocalizedStationName("鹤洞ㆍ证心寺", "zhHans"), "鹤洞·证心寺");
  assert.equal(cleanLocalizedStationName("KyungsungUnivㆍ·PukyongNat'lUniv.", "en"), "KyungsungUniv·PukyongNat'lUniv.");
  assert.equal(cleanLocalizedStationName("kwangwoon Univ.", "en"), "Kwangwoon Univ.");
  assert.equal(cleanLocalizedStationName("dong cheon Station", "en"), "Dong cheon Station");
});

test("역명 조인은 지역·노선으로 같은 이름 충돌을 가르고 노선별 번역 충돌은 결정론적으로 고른다", () => {
  const records = [
    { operatorName: "서울교통공사", lineName: "2호선", stationNumber: "226", stationNameKo: "신촌(지하)", nameEn: "Sinchon", nameJa: "シンチョン(新村)", nameZhHans: "新村", nameZhHant: "" },
    { operatorName: "코레일", lineName: "경의중앙선", stationNumber: "1251", stationNameKo: "신촌", nameEn: "Sinchon", nameJa: "シンチョン", nameZhHans: "新村", nameZhHant: "新村" },
    { operatorName: "대구교통공사", lineName: "1호선", stationNumber: "0132", stationNameKo: "대구역", nameEn: "Daegu Station", nameJa: "없음", nameZhHans: "없음", nameZhHant: "大邱驛" },
    { operatorName: "코레일", lineName: "대경선", stationNumber: "K117", stationNameKo: "대구", nameEn: "Daegu", nameJa: "テグ", nameZhHans: "大邱", nameZhHant: "大邱" },
    { operatorName: "서울교통공사", lineName: "3호선", stationNumber: "152", stationNameKo: "교대", nameEn: "Seoul Nat'l Univ. of Education", nameJa: "キョデ", nameZhHans: "首尔教育大学", nameZhHant: "敎大" },
    { operatorName: "서울교통공사", lineName: "2호선", stationNumber: "221", stationNameKo: "교대", nameEn: "Seoul Nat'l Univ. of Education (Court)", nameJa: "キョデ(裁判所)", nameZhHans: "首尔教育大学(法院)", nameZhHant: "敎大(法院)" },
    { operatorName: "서울교통공사", lineName: "2호선", stationNumber: "999", stationNameKo: "상록수", nameEn: "Sangnoksu", nameJa: "サンノクス", nameZhHans: "常绿树", nameZhHant: "常綠樹" },
  ];
  const stations = [
    { id: "sinchon-2", nameKo: "신촌", nameEn: "", region: "수도권", lines: ["수도권 2호선"] },
    { id: "sinchon-gj", nameKo: "신촌", nameEn: "", region: "수도권", lines: ["수도권 경의중앙"] },
    { id: "daegu-station", nameKo: "대구역", nameEn: "", region: "대구권", lines: ["대구 1호선", "대구 대경선"] },
    { id: "gyodae", nameKo: "교대", nameEn: "Existing English", region: "수도권", lines: ["수도권 2호선", "수도권 3호선"] },
    { id: "sangnoksu", nameKo: "상록수", nameEn: "", region: "수도권", lines: ["수도권 4호선"] },
    { id: "unmatched", nameKo: "없는역", nameEn: "", region: "수도권", lines: ["수도권 1호선"] },
  ];

  const first = resolveStationLocalizedNames({ stations, records });
  const second = resolveStationLocalizedNames({ stations, records: [...records].reverse() });
  assert.deepEqual(second.byStationId, first.byStationId);
  assert.equal(first.byStationId.get("sinchon-2").nameJa, "シンチョン(新村)");
  assert.equal(first.byStationId.get("sinchon-gj").nameJa, "シンチョン");
  assert.equal(first.byStationId.get("sinchon-gj").nameZhHant, "新村");
  assert.equal(first.byStationId.get("daegu-station").nameEn, "Daegu Station");
  assert.equal(first.byStationId.get("daegu-station").nameJa, "テグ");
  assert.equal(first.byStationId.get("gyodae").nameEn, "Existing English");
  assert.equal(first.byStationId.get("gyodae").nameJa, "キョデ");
  assert.equal(first.byStationId.get("sangnoksu").nameEn, "Sangnoksu");
  assert.equal(first.byStationId.has("unmatched"), false);
  assert.deepEqual(first.unmatchedStationIds, ["unmatched"]);
  assert.ok(first.conflicts.some((entry) => entry.stationId === "gyodae" && entry.language === "ja"));
});

test("서정리 ja 역명은 원천 스냅샷을 건드리지 않고 공용 정제 단계에서 빈 값으로 차단한다", async () => {
  const snapshot = assertValidStationI18nSnapshot(await candidatePinnedJson(readPinned, STATION_I18N_SNAPSHOT_PATH));
  const rawRecord = snapshot.records.find((record) => record.stationNameKo === "서정리역");
  assert.equal(rawRecord.nameJa, "ソヅョソニ");
  const stations = [
    { id: "station-3ba24e8cc5d1", nameKo: "서정리", nameEn: "Seojeong-ri", region: "수도권", lines: ["수도권 1호선"] },
    { id: "seoul", nameKo: "서울역", nameEn: "", region: "수도권", lines: ["수도권 1호선"] },
    { id: "sinchon", nameKo: "신촌", nameEn: "", region: "수도권", lines: ["수도권 2호선"] },
  ];
  const resolved = resolveStationLocalizedNames({ stations, records: snapshot.records });
  const seojeongni = resolved.byStationId.get("station-3ba24e8cc5d1");
  assert.equal(seojeongni.nameJa, "");
  assert.equal(seojeongni.nameEn, "Seojeong-ri");
  assert.equal(seojeongni.nameZhHant, "西井里");
  assert.equal(resolved.byStationId.get("seoul").nameJa, "ソウル駅");
  assert.equal(resolved.byStationId.get("sinchon").nameJa, "シンチョン(新村)");
  assert.equal(resolved.coverage.ja, 2);
});

test("역명 다국어 팩 적용은 빈 영어명만 채우고 기존 값과 미매칭 역을 보존한다", async () => {
  const snapshot = assertValidStationI18nSnapshot(await candidatePinnedJson(readPinned, STATION_I18N_SNAPSHOT_PATH));
  const pack = {
    lines: [
      { id: "line-1", nameKo: "수도권 1호선", nameEn: "" },
      { id: "line-2", nameKo: "수도권 2호선", nameEn: "" },
    ],
    stations: [
      { id: "seoul", nameKo: "서울역", nameEn: "Existing English", region: "수도권" },
      { id: "unknown", nameKo: "없는역", nameEn: "Keep English", region: "수도권" },
    ],
    stationLines: [
      { stationId: "seoul", lineId: "line-1" },
      { stationId: "unknown", lineId: "line-2" },
    ],
  };

  const result = applyStationI18nNamesToPack(pack, snapshot);

  assert.deepEqual(result.appliedStationIds, ["seoul"]);
  assert.equal(pack.stations[0].nameEn, "Existing English");
  assert.equal(pack.stations[0].nameJa, "ソウル駅");
  assert.equal(pack.stations[0].nameZhHans, "首尔站");
  assert.equal(pack.stations[0].nameZhHant, "");
  assert.equal(pack.stations[1].nameEn, "Keep English");
  assert.equal(Object.hasOwn(pack.stations[1], "nameJa"), false);
});

test("전국 후보 기준 팩 JSON에 다국어 역명을 적용하면 번들 asset과 같은 채움 수가 된다", async () => {
  const snapshot = assertValidStationI18nSnapshot(await candidatePinnedJson(readPinned, STATION_I18N_SNAPSHOT_PATH));
  const fixture = JSON.parse(await readFile(path.join(root, "tools/datapack/release/nationwide-production-canonical-pack.json"), "utf8"));
  const pack = fixture.packs[0];
  const countNames = (stations) => ({
    total: stations.length,
    en: stations.filter(({ nameEn }) => nameEn).length,
    ja: stations.filter(({ nameJa }) => nameJa).length,
    zhHans: stations.filter(({ nameZhHans }) => nameZhHans).length,
    zhHant: stations.filter(({ nameZhHant }) => nameZhHant).length,
  });

  // seq253 후보 생성부터 정본 팩 JSON도 공용 정제를 거쳐 저장되므로 기준선과 적용 결과가 모두 825다.
  assert.deepEqual(countNames(pack.stations), { total: 943, en: 943, ja: 825, zhHans: 820, zhHant: 498 });
  applyStationI18nNamesToPack(pack, snapshot);
  assert.deepEqual(countNames(pack.stations), { total: 943, en: 943, ja: 825, zhHans: 820, zhHant: 498 });
  const seoul = pack.stations.find(({ id }) => id === "station-2af75c3d707b");
  assert.deepEqual({ nameEn: seoul.nameEn, nameJa: seoul.nameJa, nameZhHans: seoul.nameZhHans }, {
    nameEn: "Seoul Station", nameJa: "ソウル駅", nameZhHans: "首尔站",
  });
});

test("공식 KRIC 다국어 snapshot과 번들 nationwide 팩의 커버리지·정제 상태를 검증한다", async () => {
  const snapshot = assertValidStationI18nSnapshot(await candidatePinnedJson(readPinned, STATION_I18N_SNAPSHOT_PATH));
  assert.equal(snapshot.rowCount, 1_108);
  assert.equal(snapshot.rawSha256, "39578ae9ffda7598766c05f7f13dc95f21f62755d1357e079cac1879e285c7fb");

  const compressed = await readFile(path.join(root, "apps/mobile/assets/datapacks/nationwide.sqlite.gz"));
  const directory = await mkdtemp(path.join(os.tmpdir(), "station-i18n-names-test-"));
  const sqlitePath = path.join(directory, "nationwide.sqlite");
  await writeFile(sqlitePath, gunzipSync(compressed));
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const columns = database.prepare("PRAGMA table_info(stations)").all().map(({ name }) => name);
    for (const column of ["name_ja", "name_zh_hans", "name_zh_hant"]) assert.ok(columns.includes(column), column);
    const counts = database.prepare(`
      SELECT count(*) AS total,
             sum(name_en <> '') AS en,
             sum(name_ja <> '') AS ja,
             sum(name_zh_hans <> '') AS zhHans,
             sum(name_zh_hant <> '') AS zhHant
      FROM stations
    `).get();
    assert.deepEqual({ ...counts }, { total: 943, en: 943, ja: 825, zhHans: 820, zhHant: 498 });
    for (const column of ["name_ja", "name_zh_hans", "name_zh_hant"]) {
      const bad = database.prepare(`
        SELECT count(*) AS count FROM stations
        WHERE ${column} IN ('없음', '해당없음', '삭제요청', '-')
           OR ${column} GLOB '*[가-힣]*'
           OR (${column} LIKE '%/ 한자%' OR ${column} LIKE '%한자%')
      `).get().count;
      assert.equal(bad, 0, column);
    }
    const seoul = database.prepare("SELECT name_en, name_ja, name_zh_hans FROM stations WHERE id = 'station-2af75c3d707b'").get();
    assert.deepEqual({ ...seoul }, { name_en: "Seoul Station", name_ja: "ソウル駅", name_zh_hans: "首尔站" });
    const gangnam = database.prepare("SELECT name_en, name_ja, name_zh_hans FROM stations WHERE id = 'station-gangnam'").get();
    assert.deepEqual({ ...gangnam }, { name_en: "Gangnam", name_ja: "カンナム", name_zh_hans: "江南" });
    const unmatched = database.prepare("SELECT name_en, name_ja, name_zh_hans FROM stations WHERE name_ko = '서해구청'").get();
    assert.deepEqual({ ...unmatched }, { name_en: "Seohae-gu Office", name_ja: "", name_zh_hans: "" });
    const lowercaseEn = database.prepare("SELECT id, name_en FROM stations WHERE name_en GLOB '[a-z]*' ORDER BY id").all();
    assert.deepEqual(lowercaseEn, []);
    const kwangwoon = database.prepare("SELECT name_en FROM stations WHERE id = 'station-b42d22b753ca'").get();
    assert.equal(kwangwoon.name_en, "Kwangwoon Univ.");
    const seojeongni = database.prepare("SELECT name_en, name_ja, name_zh_hans, name_zh_hant FROM stations WHERE id = 'station-3ba24e8cc5d1'").get();
    assert.deepEqual({ ...seojeongni }, { name_en: "Seojeong-ri", name_ja: "", name_zh_hans: "", name_zh_hant: "西井里" });
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
