import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";

import {
  LINE_ENGLISH_NAME_SOURCES,
  applyLineEnglishNamesToPack,
  resolveLineEnglishName,
} from "./lib/line-i18n-names.mjs";

const root = path.resolve(import.meta.dirname, "../..");

test("노선 영어명 원천은 공식 노선도 정의의 값을 그대로 쓰고 중복·빈 값을 거부한다", () => {
  assert.equal(LINE_ENGLISH_NAME_SOURCES.length, 22);
  assert.equal(new Set(LINE_ENGLISH_NAME_SOURCES.map(({ lineId }) => lineId)).size, 22);
  assert.ok(LINE_ENGLISH_NAME_SOURCES.every(({ nameEn }) => nameEn.trim() !== ""));
  assert.equal(resolveLineEnglishName("line-6e39be0cb6e2"), "Gyeongui–Jungang Line");
  assert.equal(resolveLineEnglishName("line-e9e9a5b520a4"), "Airport Railroad");
  assert.equal(resolveLineEnglishName("shinbundang"), "Shinbundang Line");
  assert.equal(resolveLineEnglishName("seoul-2"), "Seoul Subway Line 2");
  assert.equal(resolveLineEnglishName("line-f0e747248a31"), "Seoul Subway Line 9");
  assert.equal(resolveLineEnglishName("line-7051a9c2525c"), "");
});

test("팩 노선 영어명 채움은 빈 값만 채우고 기존 값과 원천 없는 노선을 보존한다", () => {
  const pack = {
    lines: [
      { id: "line-472a81add377", nameKo: "수도권 1호선", nameEn: "" },
      { id: "seoul-4", nameKo: "수도권 4호선", nameEn: "Existing Official Name" },
      { id: "line-7051a9c2525c", nameKo: "대전 1호선", nameEn: "" },
    ],
  };
  const result = applyLineEnglishNamesToPack(pack);
  assert.deepEqual(result.appliedLineIds, ["line-472a81add377"]);
  assert.deepEqual(result.preservedLineIds, ["seoul-4"]);
  assert.deepEqual(result.unmappedLineIds, ["line-7051a9c2525c"]);
  assert.equal(pack.lines[0].nameEn, "Seoul Subway Line 1");
  assert.equal(pack.lines[1].nameEn, "Existing Official Name");
  assert.equal(pack.lines[2].nameEn, "");
});

test("번들 nationwide 팩의 lines.name_en은 원천 있는 22개만 채워지고 나머지 14개는 빈 값이다", async () => {
  const compressed = await readFile(path.join(root, "apps/mobile/assets/datapacks/nationwide.sqlite.gz"));
  const directory = await mkdtemp(path.join(os.tmpdir(), "line-i18n-names-test-"));
  const sqlitePath = path.join(directory, "nationwide.sqlite");
  await writeFile(sqlitePath, gunzipSync(compressed));
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const rows = database.prepare("SELECT id, name_ko AS nameKo, name_en AS nameEn FROM lines ORDER BY id").all();
    assert.equal(rows.length, 36);
    const filled = rows.filter(({ nameEn }) => nameEn !== "");
    assert.equal(filled.length, 22);
    for (const row of rows) {
      const expected = resolveLineEnglishName(row.id);
      assert.equal(row.nameEn, expected, row.id);
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    assert.equal(byId.get("line-051552e50435").nameEn, "Seohae Line");
    assert.equal(byId.get("line-15b3b8a93259").nameEn, "Seoul Subway Line 7");
    assert.equal(byId.get("line-8604048b6430").nameEn, "GTX-A");
    assert.equal(byId.get("line-7051a9c2525c").nameEn, "");
    assert.equal(byId.get("line-e57a361e8892").nameEn, "");
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
