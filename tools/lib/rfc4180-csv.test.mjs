import assert from "node:assert/strict";
import test from "node:test";
import { parseRfc4180Csv } from "./rfc4180-csv.mjs";

test("parseRfc4180Csv는 따옴표·이스케이프·개행·CRLF·빈 필드를 RFC 4180 규칙대로 파싱한다", () => {
  const input = 'a,b,c\r\n"hello, world","say ""hi""",123\r\n"line1\r\nline2",val,\r\n';
  assert.deepEqual(parseRfc4180Csv(input), [
    ["a", "b", "c"],
    ["hello, world", 'say "hi"', "123"],
    ["line1\r\nline2", "val", ""],
  ]);

  // 닫는 따옴표 안의 후행 CR은 보존하고, 비따옴표 필드의 후행 CR은 제거한다
  assert.deepEqual(parseRfc4180Csv('a,b\r\n"keep\r",2\r'), [
    ["a", "b"],
    ["keep\r", "2"],
  ]);

  // 빈 문자열 및 마지막 빈 따옴표 필드
  assert.deepEqual(parseRfc4180Csv(""), []);
  assert.deepEqual(parseRfc4180Csv('a,""', { skipEmptyRows: false }), [["a", ""]]);
  assert.deepEqual(parseRfc4180Csv('""', { skipEmptyRows: false }), [[""]]);
  assert.deepEqual(parseRfc4180Csv('""', { skipEmptyRows: true }), []);
});

test("parseRfc4180Csv는 잘못된 따옴표와 maxBytes·maxRows·maxColumns 초과를 Fail-Closed로 거부한다", () => {
  assert.throws(() => parseRfc4180Csv(null), /must be a string/);
  assert.throws(() => parseRfc4180Csv('a,b\n"unterminated,2'), /unterminated CSV quote/);
  assert.throws(() => parseRfc4180Csv('a,b\nfoo"bar,2'), /unexpected quote/);
  assert.throws(() => parseRfc4180Csv('a,b\n"foo"bar,2'), /unexpected character after closing quote/);

  // 멀티바이트 UTF-8 바이트 상한 검증
  assert.throws(() => parseRfc4180Csv("가나다", { maxBytes: 8 }), /CSV input size exceeds limit/);
  assert.deepEqual(parseRfc4180Csv("가나다", { maxBytes: 9 }), [["가나다"]]);

  // maxRows 경계 검증
  assert.deepEqual(parseRfc4180Csv("1\n2\n", { maxRows: 2 }), [["1"], ["2"]]);
  assert.throws(() => parseRfc4180Csv("1\n2\n3\n", { maxRows: 2 }), /CSV row count exceeds limit/);

  // maxColumns 경계 검증
  assert.deepEqual(parseRfc4180Csv("1,2,3\n", { maxColumns: 3 }), [["1", "2", "3"]]);
  assert.throws(() => parseRfc4180Csv("1,2,3,4\n", { maxColumns: 3 }), /CSV column count exceeds limit/);

  // 비양수·비정수 상한 옵션 Fail-Closed 거부
  assert.throws(() => parseRfc4180Csv("a,b\n", { maxBytes: 0 }), /maxBytes must be a positive safe integer/);
  assert.throws(() => parseRfc4180Csv("a,b\n", { maxRows: -1 }), /maxRows must be a positive safe integer/);
  assert.throws(() => parseRfc4180Csv("a,b\n", { maxColumns: Number.NaN }), /maxColumns must be a positive safe integer/);

  // 다중 이스케이프 따옴표 + 멀티바이트 + 빈 셀 조합
  assert.deepEqual(
    parseRfc4180Csv(',"a""""b","한글""따옴표""",\r\n"",x,"y\r\nz"'),
    [
      ["", 'a""b', '한글"따옴표"', ""],
      ["", "x", "y\r\nz"],
    ],
  );
});
