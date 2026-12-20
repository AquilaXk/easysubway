import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { extractAsciiLiteralNeedle, findViolations } from "./check-boundaries.mjs";

test("금지 패턴이 있는 파일을 위반으로 보고한다", () => {
  const violations = findViolations(
    [{ from: "fixtures-root/a", pattern: "apps/mobile", reason: "테스트" }],
    { root: "tools/ci/fixtures/boundary-check", allowlist: [] },
  );

  assert.equal(violations.length, 1);
  assert.match(violations[0].file, /bad\.txt$/);
});

test("allowlist 항목은 만료일이 지나면 위반으로 되돌린다", () => {
  const violations = findViolations(
    [{ from: "fixtures-root/a", pattern: "apps/mobile", reason: "테스트" }],
    {
      root: "tools/ci/fixtures/boundary-check",
      allowlist: [{ file: "fixtures-root/a/bad.txt", reason: "이관 중", expires: "2000-01-01" }],
    },
  );

  assert.equal(violations.length, 1);
  assert.match(violations[0].why, /만료/);
});

test("allowlist 항목은 만료일을 파싱할 수 없으면 위반으로 되돌린다", () => {
  const violations = findViolations(
    [{ from: "fixtures-root/a", pattern: "apps/mobile", reason: "테스트" }],
    {
      root: "tools/ci/fixtures/boundary-check",
      allowlist: [{ file: "fixtures-root/a/bad.txt", reason: "이관 중", expires: "not-a-date" }],
    },
  );

  assert.equal(violations.length, 1);
  assert.match(violations[0].why, /만료일 불량/);
});

test("다중·중첩 규칙 검사 시 단일 패스 읽기와 maxFileBytes 상한(Fail-Closed)이 동작한다", () => {
  const multiViolations = findViolations(
    [
      { from: "fixtures-root", pattern: "apps/mobile", reason: "상위규칙" },
      { from: "fixtures-root/a", pattern: "apps/mobile", reason: "규칙1" },
      { from: "fixtures-root/a", pattern: "apps/mobile", reason: "규칙2" },
    ],
    { root: "tools/ci/fixtures/boundary-check", allowlist: [] },
  );
  assert.equal(multiViolations.length, 3);
  assert.deepEqual(
    multiViolations.map((v) => v.why),
    ["상위규칙", "규칙1", "규칙2"],
  );

  assert.throws(
    () =>
      findViolations(
        [{ from: "fixtures-root/a", pattern: "apps/mobile", reason: "상한 테스트" }],
        { root: "tools/ci/fixtures/boundary-check", allowlist: [], maxFileBytes: 1 },
      ),
    /exceeds maxFileBytes/,
  );
});

test("extractAsciiLiteralNeedle은 이스케이프된 순수 ASCII 리터럴만 Buffer로 변환하고 정규식 메타문자는 null을 반환한다", () => {
  assert.deepEqual(extractAsciiLiteralNeedle("\\.\\./backend"), Buffer.from("../backend", "utf8"));
  assert.deepEqual(extractAsciiLiteralNeedle("apps/mobile/lib"), Buffer.from("apps/mobile/lib", "utf8"));
  assert.deepEqual(extractAsciiLiteralNeedle("a\\+b\\?c\\(d\\)"), Buffer.from("a+b?c(d)", "utf8"));

  // 정규식 메타문자·문자클래스·비ASCII·빈 패턴은 RegExp 경로로 폴백해야 한다.
  assert.equal(extractAsciiLiteralNeedle("apps/(mobile|web)"), null);
  assert.equal(extractAsciiLiteralNeedle("^apps/mobile"), null);
  assert.equal(extractAsciiLiteralNeedle("apps/\\w+"), null);
  assert.equal(extractAsciiLiteralNeedle("apps.mobile"), null);
  assert.equal(extractAsciiLiteralNeedle("한글패턴"), null);
  assert.equal(extractAsciiLiteralNeedle(""), null);
});

test("리터럴 빠른 경로와 복합 정규식 폴백은 비유효 UTF-8 바이너리 파일에서도 동일하게 동작한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "check-boundaries-bin-"));
  try {
    // 앞뒤에 invalid UTF-8 바이트(0xff, 0xfe)를 끼워 넣고 중간에 금지 토큰을 배치한다.
    const binWithLiteral = Buffer.concat([
      Buffer.from([0xff, 0xfe, 0x00, 0x80]),
      Buffer.from("import '../backend/foo';", "utf8"),
      Buffer.from([0xc0, 0xaf]),
    ]);
    const binClean = Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x90, 0xa0]);
    writeFileSync(path.join(dir, "has-ref.bin"), binWithLiteral);
    writeFileSync(path.join(dir, "clean.bin"), binClean);

    const literalViolations = findViolations(
      [{ from: ".", pattern: "\\.\\./backend", reason: "리터럴 규칙" }],
      { root: dir, allowlist: [] },
    );
    assert.deepEqual(
      literalViolations.map((v) => ({ file: v.file, why: v.why })),
      [{ file: "has-ref.bin", why: "리터럴 규칙" }],
    );

    const regexViolations = findViolations(
      [{ from: ".", pattern: "\\.\\./(backend|infra)", reason: "정규식 규칙" }],
      { root: dir, allowlist: [] },
    );
    assert.deepEqual(
      regexViolations.map((v) => ({ file: v.file, why: v.why })),
      [{ file: "has-ref.bin", why: "정규식 규칙" }],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
