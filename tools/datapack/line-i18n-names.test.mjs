import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";

import {
  LINE_ENGLISH_NAME_SOURCES,
  assertValidRegionalLineI18nSnapshot,
  applyLineEnglishNamesToPack,
  resolveLineEnglishName,
} from "./lib/line-i18n-names.mjs";

const root = path.resolve(import.meta.dirname, "../..");

const REGIONAL_LINE_NAMES = Object.freeze({
  "line-98718184f016": "Incheon Subway Line 1",
  "line-42b5805f3b5a": "Incheon Subway Line 2",
  "line-ab1a041f6266": "Busan Subway Line 1",
  "line-eb7b47920390": "Busan Subway Line 2",
  "line-d74614a04530": "Busan Subway Line 3",
  "line-d812a5bc1e5f": "Busan Subway Line 4",
  "line-f52eb59d8497": "Donghae Line",
  "line-e4cce88f0d7f": "Busan-Gimhae Light Rail Transit",
  "line-5b8d9b05e7e6": "Daegu Subway Line 1",
  "line-e2938a4cc492": "Daegu Subway Line 2",
  "line-0ffaa95b1b5d": "Daegu Subway Line 3",
  "line-8f7ed01f290a": "Daegyeong Line",
  "line-7051a9c2525c": "Daejeon Subway Line 1",
  "line-e57a361e8892": "Gwangju Subway Line 1",
});

test("노선 영어명 원천은 공식 노선도 정의와 지역 공식 snapshot 값을 그대로 쓰고 중복·빈 값을 거부한다", () => {
  assert.equal(LINE_ENGLISH_NAME_SOURCES.length, 36);
  assert.equal(new Set(LINE_ENGLISH_NAME_SOURCES.map(({ lineId }) => lineId)).size, 36);
  assert.ok(LINE_ENGLISH_NAME_SOURCES.every(({ nameEn }) => nameEn.trim() !== ""));
  assert.equal(resolveLineEnglishName("line-6e39be0cb6e2"), "Gyeongui–Jungang Line");
  assert.equal(resolveLineEnglishName("line-e9e9a5b520a4"), "Airport Railroad");
  assert.equal(resolveLineEnglishName("shinbundang"), "Shinbundang Line");
  assert.equal(resolveLineEnglishName("seoul-2"), "Seoul Subway Line 2");
  assert.equal(resolveLineEnglishName("line-f0e747248a31"), "Seoul Subway Line 9");
  for (const [lineId, expected] of Object.entries(REGIONAL_LINE_NAMES)) {
    assert.equal(resolveLineEnglishName(lineId), expected, lineId);
  }
});

test("지역 노선 영문명 공식 원천 snapshot은 노선별 출처·관찰 시각과 레코드 해시를 검증한다", async () => {
  const snapshot = assertValidRegionalLineI18nSnapshot(JSON.parse(
    await readFile(path.join(root, "tools/datapack/sources/regional-line-i18n-names-20261224.json"), "utf8"),
  ));
  assert.equal(snapshot.records.length, 14);
  assert.deepEqual(
    Object.fromEntries(snapshot.records.map(({ lineId, nameEn }) => [lineId, nameEn])),
    REGIONAL_LINE_NAMES,
  );
  assert.ok(snapshot.records.every(({ sourceUrl }) => sourceUrl.startsWith("https://")));
  const tampered = structuredClone(snapshot);
  tampered.records[0].nameEn = "Changed Name";
  assert.throws(() => assertValidRegionalLineI18nSnapshot(tampered), /REGIONAL_LINE_I18N_SNAPSHOT_RECORDS_DRIFT/);
});

test("팩 노선 영어명 채움은 빈 값만 채우고 기존 값과 원천 없는 노선을 보존한다", () => {
  const pack = {
    lines: [
      { id: "line-472a81add377", nameKo: "수도권 1호선", nameEn: "" },
      { id: "seoul-4", nameKo: "수도권 4호선", nameEn: "Existing Official Name" },
      { id: "line-unmapped", nameKo: "미매핑 노선", nameEn: "" },
    ],
  };
  const result = applyLineEnglishNamesToPack(pack);
  assert.deepEqual(result.appliedLineIds, ["line-472a81add377"]);
  assert.deepEqual(result.preservedLineIds, ["seoul-4"]);
  assert.deepEqual(result.unmappedLineIds, ["line-unmapped"]);
  assert.equal(pack.lines[0].nameEn, "Seoul Subway Line 1");
  assert.equal(pack.lines[1].nameEn, "Existing Official Name");
  assert.equal(pack.lines[2].nameEn, "");
});

test("번들 nationwide 팩의 lines.name_en은 공식 원천 36개 모두 채워진다", async () => {
  const compressed = await readFile(path.join(root, "apps/mobile/assets/datapacks/nationwide.sqlite.gz"));
  const directory = await mkdtemp(path.join(os.tmpdir(), "line-i18n-names-test-"));
  const sqlitePath = path.join(directory, "nationwide.sqlite");
  await writeFile(sqlitePath, gunzipSync(compressed));
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const rows = database.prepare("SELECT id, name_ko AS nameKo, name_en AS nameEn FROM lines ORDER BY id").all();
    assert.equal(rows.length, 36);
    const filled = rows.filter(({ nameEn }) => nameEn !== "");
    assert.equal(filled.length, 36);
    for (const row of rows) {
      const expected = resolveLineEnglishName(row.id);
      assert.equal(row.nameEn, expected, row.id);
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get("line-051552e50435").nameEn, "Seohae Line");
    assert.equal(byId.get("line-15b3b8a93259").nameEn, "Seoul Subway Line 7");
    assert.equal(byId.get("line-8604048b6430").nameEn, "GTX-A");
    for (const [lineId, expected] of Object.entries(REGIONAL_LINE_NAMES)) {
      assert.equal(byId.get(lineId).nameEn, expected, lineId);
    }
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
