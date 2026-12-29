import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const readFrom = (rootDir, relativePath) => readFileSync(path.join(rootDir, relativePath), "utf8");
const existsIn = (rootDir, relativePath) => existsSync(path.join(rootDir, relativePath));
const stripDartComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NEXT_TOP_LEVEL_CLASS_PATTERN = /\n(?:(?:sealed|abstract|base|interface|final|mixin)\s+)*class\s/;

const RETIRED_RELEASE_GENERATORS = [
  "tools/release/build-mobile-consumption-evidence.mjs",
  "tools/release/build-mobile-consumption-evidence.test.mjs",
  "tools/release/generate-route-integration-verdict.mjs",
  "tools/release/generate-route-integration-verdict.test.mjs",
];

const LEGACY_ROUTE_PATHS = [
  "apps/mobile/lib/route_search.dart",
  "apps/mobile/test/route_search_request_test.dart",
  "apps/mobile/test/route_search_test.dart",
  "apps/mobile/test/route_v2_ingress_test.dart",
  "apps/mobile/test/core/error/route_search_error_mapping_test.dart",
];

const FORBIDDEN_REQUEST_FIELDS = [
  "servicePattern",
  "serviceClass",
  "expressOnly",
  "localOnly",
  "expressPreference",
  "transportPattern",
  "routePreference",
];

const E8_REQUEST_SOURCES = [
  ["apps/mobile/lib/generated/journey_v3/journey_v3_models.dart", "class JourneySearchRequest {"],
  ["apps/mobile/lib/features/journey/domain/journey_profile_models.dart", "class JourneyProfileRequest {"],
];
const E8_TEST_FILE = "apps/mobile/test/features/journey/data/journey_api_repository_test.dart";
const E8_TEST_NAME = "session과 search는 exact V3 direct JSON으로 각각 한 번만 호출한다";

const E9_BADGE_FILE = "apps/mobile/lib/features/stations/presentation/service_pattern_badge.dart";
const E9_BADGE_MARKERS = [
  /const\s+ServicePatternBadge\.itxCheongchun\(/,
  /Key\(\s*'servicePatternItxCheongchunBadge'/,
];
const E9_STEP_FILE = "apps/mobile/lib/features/journey/presentation/result/journey_timeline.dart";
const E9_STEP_MARKERS = [
  /isItxCheongchun/,
  /_itxCheongchunBadge\(/,
  /Key\(\s*'servicePatternItxCheongchunBadge'/,
  /serviceClassItxCheongchun/,
];
const E9_ARB_EXPECTATIONS = [
  ["apps/mobile/lib/l10n/app_ko.arb", "ITX-청춘"],
  ["apps/mobile/lib/l10n/app_en.arb", "ITX-Cheongchun"],
  ["apps/mobile/lib/l10n/app_ja.arb", "ITX-青春"],
  ["apps/mobile/lib/l10n/app_zh.arb", "ITX-青春"],
];
const E9_TEST_FILE = "apps/mobile/test/features/journey/presentation/result/journey_itx_badge_test.dart";
const E9_TEST_NAMES = [
  "경춘선 EXPRESS 승차는 급행 대신 ITX-청춘 배지와 낭독 문구로 표시한다",
  "ITX-청춘 배지와 낭독 문구가 4개 로케일로 번역된다",
];

function assertRequiredFileExists(rootDir, relativePath) {
  assert.equal(existsIn(rootDir, relativePath), true, `${relativePath} must exist`);
}

function assertDartTestDeclared(rootDir, testFile, testName) {
  assertRequiredFileExists(rootDir, testFile);
  const pattern = new RegExp(`\\btest(Widgets)?\\(\\s*'${escapeRegExp(testName)}'`);
  assert.equal(
    pattern.test(stripDartComments(readFrom(rootDir, testFile))),
    true,
    `${testFile}: ${testName}`,
  );
}

function assertRetiredMobileEvidence(rootDir) {
  for (const retiredPath of RETIRED_RELEASE_GENERATORS) {
    assert.equal(existsIn(rootDir, retiredPath), false, `${retiredPath} is retired`);
  }
  for (const legacyPath of LEGACY_ROUTE_PATHS) {
    assert.equal(existsIn(rootDir, legacyPath), false, `${legacyPath} is deleted`);
  }
  assertRequiredFileExists(rootDir, "tools/release");
  const forbiddenReferences = [...LEGACY_ROUTE_PATHS, ...RETIRED_RELEASE_GENERATORS];
  for (const name of readdirSync(path.join(rootDir, "tools/release"))) {
    if (!name.endsWith(".mjs") || name.endsWith(".test.mjs")) continue;
    const source = readFileSync(path.join(rootDir, "tools/release", name), "utf8");
    for (const forbiddenRef of forbiddenReferences) {
      assert.equal(source.includes(forbiddenRef), false, `tools/release/${name} references retired ${forbiddenRef}`);
    }
  }
  assertRequiredFileExists(rootDir, "RELEASE_CHECKLIST.md");
  const checklist = readFrom(rootDir, "RELEASE_CHECKLIST.md");
  for (const forbiddenRef of forbiddenReferences) {
    assert.equal(checklist.includes(forbiddenRef), false, `RELEASE_CHECKLIST.md references retired ${forbiddenRef}`);
  }
}

function assertJourneyV3E8Evidence(rootDir) {
  for (const [file, classMarker] of E8_REQUEST_SOURCES) {
    assertRequiredFileExists(rootDir, file);
    const source = stripDartComments(readFrom(rootDir, file));
    const start = source.indexOf(classMarker);
    assert.notEqual(start, -1, `${file}: ${classMarker}`);
    const bodyStart = start + classMarker.length;
    const nextClassMatch = NEXT_TOP_LEVEL_CLASS_PATTERN.exec(source.slice(bodyStart));
    const body = nextClassMatch === null ? source.slice(start) : source.slice(start, bodyStart + nextClassMatch.index);
    for (const field of FORBIDDEN_REQUEST_FIELDS) {
      assert.equal(body.includes(field), false, `${file}: forbidden request field ${field}`);
    }
  }
  assertDartTestDeclared(rootDir, E8_TEST_FILE, E8_TEST_NAME);
}

function assertJourneyV3E9Evidence(rootDir) {
  assertRequiredFileExists(rootDir, E9_BADGE_FILE);
  const badgeSource = stripDartComments(readFrom(rootDir, E9_BADGE_FILE));
  for (const marker of E9_BADGE_MARKERS) {
    assert.equal(marker.test(badgeSource), true, `${E9_BADGE_FILE}: ${marker.source}`);
  }

  assertRequiredFileExists(rootDir, E9_STEP_FILE);
  const stepSource = stripDartComments(readFrom(rootDir, E9_STEP_FILE));
  for (const marker of E9_STEP_MARKERS) {
    assert.equal(marker.test(stepSource), true, `${E9_STEP_FILE}: ${marker.source}`);
  }

  for (const [arbFile, expectedLabel] of E9_ARB_EXPECTATIONS) {
    assertRequiredFileExists(rootDir, arbFile);
    const arb = JSON.parse(readFrom(rootDir, arbFile));
    assert.equal(arb.serviceClassItxCheongchun, expectedLabel, `${arbFile}: serviceClassItxCheongchun`);
  }

  for (const testName of E9_TEST_NAMES) {
    assertDartTestDeclared(rootDir, E9_TEST_FILE, testName);
  }
}

function withTempFixture(files, callback) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "mobile-evidence-guard-"));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = path.join(tmpDir, relativePath);
      mkdirSync(path.dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, "utf8");
    }
    callback(tmpDir);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function writeFixtureFile(rootDir, relativePath, content) {
  const fullPath = path.join(rootDir, relativePath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf8");
}

test("폐기한 모바일 소비 증거 생산기와 route 통합 판정 생산기는 되살아나지 않는다", () => {
  assertRetiredMobileEvidence(repoRoot);
});

test("현행 Journey V3 요청 모델과 테스트가 E8 근거를 유지한다", () => {
  assertJourneyV3E8Evidence(repoRoot);
});

test("현행 Journey V3 타임라인과 테스트가 E9 ITX-청춘 배지 근거를 유지한다", () => {
  assertJourneyV3E9Evidence(repoRoot);
});

test("E8 검증은 파일 부재·금지 필드·주석 위장을 fail-closed로 거부하고 인접 sealed class 경계를 존중한다", () => {
  const validSearchModels = [
    "class JourneySearchRequest {",
    "  final String requestId;",
    "  Map<String, Object?> toJson() => {'requestId': requestId};",
    "}",
    "",
    "sealed class JourneyLeg {",
    "  final String servicePattern = 'EXPRESS';",
    "  final String serviceClass = 'ITX_CHEONGCHUN';",
    "}",
  ].join("\n");
  const validProfileModels = [
    "class JourneyProfileRequest {",
    "  final String requestId;",
    "  Map<String, Object?> toJson() => {'requestId': requestId};",
    "}",
    "",
    "final class JourneyProfileResponse {",
    "  final String servicePattern = 'LOCAL';",
    "}",
  ].join("\n");
  const validApiTest = `void main() { test('${E8_TEST_NAME}', () async {}); }\n`;

  withTempFixture(
    {
      [E8_REQUEST_SOURCES[0][0]]: validSearchModels,
      [E8_REQUEST_SOURCES[1][0]]: validProfileModels,
      [E8_TEST_FILE]: validApiTest,
    },
    (tmpDir) => {
      assert.doesNotThrow(() => assertJourneyV3E8Evidence(tmpDir));

      rmSync(path.join(tmpDir, E8_REQUEST_SOURCES[0][0]));
      assert.throws(() => assertJourneyV3E8Evidence(tmpDir), /journey_v3_models\.dart must exist/);
      writeFixtureFile(tmpDir, E8_REQUEST_SOURCES[0][0], validSearchModels);

      rmSync(path.join(tmpDir, E8_REQUEST_SOURCES[1][0]));
      assert.throws(() => assertJourneyV3E8Evidence(tmpDir), /journey_profile_models\.dart must exist/);
      writeFixtureFile(tmpDir, E8_REQUEST_SOURCES[1][0], validProfileModels);

      writeFixtureFile(
        tmpDir,
        E8_REQUEST_SOURCES[0][0],
        validSearchModels.replace("final String requestId;", "final String requestId;\n  final bool expressOnly = false;"),
      );
      assert.throws(() => assertJourneyV3E8Evidence(tmpDir), /forbidden request field expressOnly/);
      writeFixtureFile(tmpDir, E8_REQUEST_SOURCES[0][0], validSearchModels);

      rmSync(path.join(tmpDir, E8_TEST_FILE));
      assert.throws(() => assertJourneyV3E8Evidence(tmpDir), /journey_api_repository_test\.dart must exist/);

      writeFixtureFile(tmpDir, E8_TEST_FILE, `// test('${E8_TEST_NAME}', () async {});\n`);
      assert.throws(() => assertJourneyV3E8Evidence(tmpDir), /journey_api_repository_test\.dart/);
    },
  );
});

test("E9 검증은 소스·ARB·위젯 테스트 부재와 마커 누락을 fail-closed로 거부한다", () => {
  const validBadge = [
    "class ServicePatternBadge {",
    "  const ServicePatternBadge.itxCheongchun();",
    "  static const key = Key('servicePatternItxCheongchunBadge');",
    "}",
  ].join("\n");
  const validTimeline = [
    "class JourneyTimeline {",
    "  void render(bool isItxCheongchun) {",
    "    if (isItxCheongchun) _itxCheongchunBadge();",
    "  }",
    "  void _itxCheongchunBadge() {",
    "    const key = Key('servicePatternItxCheongchunBadge');",
    "    final label = l10n.serviceClassItxCheongchun;",
    "  }",
    "}",
  ].join("\n");
  const validTest = E9_TEST_NAMES.map((name) => `testWidgets('${name}', (tester) async {});`).join("\n");
  const validFiles = {
    [E9_BADGE_FILE]: validBadge,
    [E9_STEP_FILE]: validTimeline,
    [E9_TEST_FILE]: validTest,
    ...Object.fromEntries(
      E9_ARB_EXPECTATIONS.map(([file, label]) => [file, JSON.stringify({ serviceClassItxCheongchun: label })]),
    ),
  };

  withTempFixture(validFiles, (tmpDir) => {
    assert.doesNotThrow(() => assertJourneyV3E9Evidence(tmpDir));

    rmSync(path.join(tmpDir, E9_BADGE_FILE));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /service_pattern_badge\.dart must exist/);
    writeFixtureFile(tmpDir, E9_BADGE_FILE, validBadge);

    rmSync(path.join(tmpDir, E9_STEP_FILE));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /journey_timeline\.dart must exist/);
    writeFixtureFile(tmpDir, E9_STEP_FILE, `// ${validTimeline.replace(/\n/g, "\n// ")}`);
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /journey_timeline\.dart/);
    writeFixtureFile(tmpDir, E9_STEP_FILE, validTimeline);

    rmSync(path.join(tmpDir, E9_ARB_EXPECTATIONS[0][0]));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /app_ko\.arb must exist/);
    writeFixtureFile(tmpDir, E9_ARB_EXPECTATIONS[0][0], JSON.stringify({ serviceClassItxCheongchun: "급행" }));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /app_ko\.arb: serviceClassItxCheongchun/);
    writeFixtureFile(tmpDir, E9_ARB_EXPECTATIONS[0][0], validFiles[E9_ARB_EXPECTATIONS[0][0]]);

    rmSync(path.join(tmpDir, E9_ARB_EXPECTATIONS[1][0]));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /app_en\.arb must exist/);
    writeFixtureFile(tmpDir, E9_ARB_EXPECTATIONS[1][0], validFiles[E9_ARB_EXPECTATIONS[1][0]]);

    rmSync(path.join(tmpDir, E9_TEST_FILE));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /journey_itx_badge_test\.dart must exist/);
  });
});

test("폐기 가드는 폐기 생산기 부활과 삭제된 route_search 참조 재유입을 fail-closed로 거부한다", () => {
  const baseFiles = {
    "tools/release/active-helper.mjs": "export const ok = true;\n",
    "RELEASE_CHECKLIST.md": "# Checklist\n- Journey V3\n",
  };

  withTempFixture(baseFiles, (tmpDir) => {
    assert.doesNotThrow(() => assertRetiredMobileEvidence(tmpDir));

    writeFixtureFile(tmpDir, RETIRED_RELEASE_GENERATORS[0], "export {};\n");
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /build-mobile-consumption-evidence\.mjs is retired/);
    rmSync(path.join(tmpDir, RETIRED_RELEASE_GENERATORS[0]));

    writeFixtureFile(tmpDir, LEGACY_ROUTE_PATHS[0], "// legacy\n");
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /route_search\.dart is deleted/);
    rmSync(path.join(tmpDir, LEGACY_ROUTE_PATHS[0]));

    writeFixtureFile(tmpDir, "tools/release/active-helper.mjs", `const legacy = "${LEGACY_ROUTE_PATHS[0]}";\n`);
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /references retired apps\/mobile\/lib\/route_search\.dart/);
    writeFixtureFile(tmpDir, "tools/release/active-helper.mjs", baseFiles["tools/release/active-helper.mjs"]);

    writeFixtureFile(tmpDir, "RELEASE_CHECKLIST.md", `Check ${LEGACY_ROUTE_PATHS[1]}\n`);
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /RELEASE_CHECKLIST\.md references retired/);
    rmSync(path.join(tmpDir, "RELEASE_CHECKLIST.md"));
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /RELEASE_CHECKLIST\.md must exist/);
  });
});
