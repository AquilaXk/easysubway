import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const read = (relativePath) => readFileSync(path.join(repoRoot, relativePath), "utf8");
const exists = (relativePath) => existsSync(path.join(repoRoot, relativePath));
const stripDartComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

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

test("폐기한 모바일 소비 증거 생산기와 route 통합 판정 생산기는 되살아나지 않는다", () => {
  for (const retiredPath of RETIRED_RELEASE_GENERATORS) {
    assert.equal(exists(retiredPath), false, `${retiredPath} is retired`);
  }
  for (const legacyPath of LEGACY_ROUTE_PATHS) {
    assert.equal(exists(legacyPath), false, `${legacyPath} is deleted`);
  }
  for (const name of readdirSync(path.join(repoRoot, "tools/release"))) {
    if (!name.endsWith(".mjs") || name.endsWith(".test.mjs")) continue;
    const source = readFileSync(path.join(repoRoot, "tools/release", name), "utf8");
    for (const legacyPath of LEGACY_ROUTE_PATHS) {
      assert.equal(source.includes(legacyPath), false, `tools/release/${name} references deleted ${legacyPath}`);
    }
  }
  const checklist = read("RELEASE_CHECKLIST.md");
  for (const legacyPath of LEGACY_ROUTE_PATHS) {
    assert.equal(checklist.includes(legacyPath), false, `RELEASE_CHECKLIST.md references deleted ${legacyPath}`);
  }
});

test("현행 Journey V3 요청 모델과 테스트가 E8 근거를 유지한다", () => {
  const requestSources = [
    ["apps/mobile/lib/generated/journey_v3/journey_v3_models.dart", "class JourneySearchRequest {"],
    ["apps/mobile/lib/features/journey/domain/journey_profile_models.dart", "class JourneyProfileRequest {"],
  ];
  for (const [file, classMarker] of requestSources) {
    assert.equal(exists(file), true, file);
    const source = stripDartComments(read(file));
    const start = source.indexOf(classMarker);
    assert.notEqual(start, -1, `${file}: ${classMarker}`);
    const nextClass = source.indexOf("\nclass ", start + classMarker.length);
    const body = source.slice(start, nextClass === -1 ? undefined : nextClass);
    for (const field of FORBIDDEN_REQUEST_FIELDS) {
      assert.equal(body.includes(field), false, `${file}: forbidden request field ${field}`);
    }
  }

  const testFile = "apps/mobile/test/features/journey/data/journey_api_repository_test.dart";
  const testName = "session과 search는 exact V3 direct JSON으로 각각 한 번만 호출한다";
  assert.equal(
    new RegExp(`\\btest(Widgets)?\\(\\s*'${escapeRegExp(testName)}'`).test(stripDartComments(read(testFile))),
    true,
    `${testFile}: ${testName}`,
  );
});

test("현행 Journey V3 타임라인과 테스트가 E9 ITX-청춘 배지 근거를 유지한다", () => {
  const badgeFile = "apps/mobile/lib/features/stations/presentation/service_pattern_badge.dart";
  const stepFile = "apps/mobile/lib/features/journey/presentation/result/journey_timeline.dart";
  const testFile = "apps/mobile/test/features/journey/presentation/result/journey_itx_badge_test.dart";
  const testName = "경춘선 EXPRESS 승차는 급행 대신 ITX-청춘 배지와 낭독 문구로 표시한다";

  const badgeSource = stripDartComments(read(badgeFile));
  for (const marker of [
    /const\s+ServicePatternBadge\.itxCheongchun\(/,
    /Key\(\s*'servicePatternItxCheongchunBadge'/,
  ]) {
    assert.equal(marker.test(badgeSource), true, `${badgeFile}: ${marker.source}`);
  }

  const stepSource = stripDartComments(read(stepFile));
  for (const marker of [
    /isItxCheongchun/,
    /_itxCheongchunBadge\(/,
    /Key\(\s*'servicePatternItxCheongchunBadge'/,
    /serviceClassItxCheongchun/,
  ]) {
    assert.equal(marker.test(stepSource), true, `${stepFile}: ${marker.source}`);
  }

  const koArb = JSON.parse(read("apps/mobile/lib/l10n/app_ko.arb"));
  assert.equal(koArb.serviceClassItxCheongchun, "ITX-청춘");

  assert.equal(
    new RegExp(`\\btest(Widgets)?\\(\\s*'${escapeRegExp(testName)}'`).test(stripDartComments(read(testFile))),
    true,
    `${testFile}: ${testName}`,
  );
});
