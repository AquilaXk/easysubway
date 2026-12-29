import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

const FORBIDDEN_CHECKLIST_PATTERNS = [
  /\bRoute\s+V2\b/i,
  /route-v2-contract-report/i,
];

const RESIDUAL_ROUTE_V2_GUARD_TARGETS = [
  [
    "apps/mobile/release/store-privacy-inventory.json",
    [/routeV2/i, /route_v2/i, /\bRoute\s+V2\b/i],
  ],
  [
    ".github/workflows/release-artifacts.yml",
    [/EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED/],
  ],
  [
    "tools/ops/post-deploy-smoke-contract.json",
    [/acceptedStatusesByIngress/, /expectedJsonFieldsByIngress/],
  ],
  [
    "tools/ops/post-deploy-smoke.mjs",
    [/routeV2IngressEnabled/],
  ],
  [
    "tools/ops/verify-production-timetable-snapshot.sh",
    [
      /route_v2_sessions/,
      /route_v2_states/,
      /EASYSUBWAY_ROUTE_V2_ORIGIN_SECRET/,
      /\/api\/v2\/routes\/search/,
      /route V2 timetable cache/i,
    ],
  ],
];

const E1_NETWORK_MAP_SOURCES = [
  "apps/mobile/lib/app/network_map_screen.dart",
  "apps/mobile/lib/features/network_map/presentation/network_map_chrome_controls.dart",
];
const E1_FORBIDDEN_TOGGLE_MARKER = "networkMapServicePatternToggle";
const E1_TEST_FILE = "apps/mobile/test/widget_test.dart";
const E1_TEST_NAMES = [
  "노선도 첫 화면은 하단 광고 위에 지도 조작을 유지한다",
  "노선도는 일반 급행 선택 없이 모든 노선을 함께 표시한다",
];

const SERVICE_PATTERN_BADGE_FILE = "apps/mobile/lib/features/stations/presentation/service_pattern_badge.dart";

const E7_BADGE_MARKERS = [
  /const\s+ServicePatternBadge\.express\(/,
  /Key\(\s*'servicePatternExpressBadge'/,
];
const E7_TIMETABLE_FILE =
  "apps/mobile/lib/features/stations/presentation/station_timetable_departure_list.dart";
const E7_TIMETABLE_MARKERS = [
  /departure\.isExpress/,
  /Key\(\s*'servicePatternExpressBadge'/,
];
const E7_TEST_GROUPS = [
  [
    "apps/mobile/test/widget_test.dart",
    [
      "급행 운행 정보는 선택 UI 없이 시간표에 표시된다",
      "역 시간표 화면은 일반·급행을 한 목록에 시각순으로 표시하고 급행 행에만 배지를 단다",
    ],
  ],
  [
    "apps/mobile/test/features/journey/presentation/journey_search_screen_test.dart",
    ["(9) 경로 탭: 첫 후보를 기본 선택하고 탭을 바꾸면 상세가 바뀐다"],
  ],
];

const E8_REQUEST_SOURCES = [
  ["apps/mobile/lib/generated/journey_v3/journey_v3_models.dart", "class JourneySearchRequest {"],
  ["apps/mobile/lib/features/journey/domain/journey_profile_models.dart", "class JourneyProfileRequest {"],
];
const E8_TEST_FILE = "apps/mobile/test/features/journey/data/journey_api_repository_test.dart";
const E8_TEST_NAME = "session과 search는 exact V3 direct JSON으로 각각 한 번만 호출한다";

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

function readDartSourceWithParts(rootDir, relativePath, visited = new Set()) {
  const normalized = path.posix.normalize(relativePath);
  assert.equal(
    normalized.startsWith("..") || path.posix.isAbsolute(normalized),
    false,
    `unsafe Dart part path: ${relativePath}`,
  );
  if (visited.has(normalized)) return "";
  assertRequiredFileExists(rootDir, normalized);
  visited.add(normalized);
  const source = stripDartComments(readFrom(rootDir, normalized));
  let combined = source;
  const partPattern = /^\s*part\s+(['"])([^'"]+)\1\s*;/gm;
  for (const match of source.matchAll(partPattern)) {
    const partPath = path.posix.join(path.posix.dirname(normalized), match[2]);
    combined += `\n${readDartSourceWithParts(rootDir, partPath, visited)}`;
  }
  return combined;
}

function assertDartTestsDeclared(rootDir, testFile, testNames) {
  const source = readDartSourceWithParts(rootDir, testFile);
  for (const testName of testNames) {
    const pattern = new RegExp(`\\btest(Widgets)?\\(\\s*'${escapeRegExp(testName)}'`);
    assert.equal(pattern.test(source), true, `${testFile}: ${testName}`);
  }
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
  for (const pattern of FORBIDDEN_CHECKLIST_PATTERNS) {
    assert.equal(
      pattern.test(checklist),
      false,
      `RELEASE_CHECKLIST.md references retired pattern ${pattern.source}`,
    );
  }
}

function assertJourneyV3E1Evidence(rootDir) {
  for (const file of E1_NETWORK_MAP_SOURCES) {
    assertRequiredFileExists(rootDir, file);
    const source = stripDartComments(readFrom(rootDir, file));
    assert.equal(
      source.includes(E1_FORBIDDEN_TOGGLE_MARKER),
      false,
      `${file}: forbidden route-map toggle ${E1_FORBIDDEN_TOGGLE_MARKER}`,
    );
  }
  assertDartTestsDeclared(rootDir, E1_TEST_FILE, E1_TEST_NAMES);
}

function assertJourneyV3E7Evidence(rootDir) {
  assertRequiredFileExists(rootDir, SERVICE_PATTERN_BADGE_FILE);
  const badgeSource = stripDartComments(readFrom(rootDir, SERVICE_PATTERN_BADGE_FILE));
  for (const marker of E7_BADGE_MARKERS) {
    assert.equal(marker.test(badgeSource), true, `${SERVICE_PATTERN_BADGE_FILE}: ${marker.source}`);
  }

  assertRequiredFileExists(rootDir, E7_TIMETABLE_FILE);
  const timetableSource = stripDartComments(readFrom(rootDir, E7_TIMETABLE_FILE));
  for (const marker of E7_TIMETABLE_MARKERS) {
    assert.equal(marker.test(timetableSource), true, `${E7_TIMETABLE_FILE}: ${marker.source}`);
  }

  for (const [testFile, testNames] of E7_TEST_GROUPS) {
    assertDartTestsDeclared(rootDir, testFile, testNames);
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
  assertDartTestsDeclared(rootDir, E8_TEST_FILE, [E8_TEST_NAME]);
}

function assertJourneyV3E9Evidence(rootDir) {
  assertRequiredFileExists(rootDir, SERVICE_PATTERN_BADGE_FILE);
  const badgeSource = stripDartComments(readFrom(rootDir, SERVICE_PATTERN_BADGE_FILE));
  for (const marker of E9_BADGE_MARKERS) {
    assert.equal(marker.test(badgeSource), true, `${SERVICE_PATTERN_BADGE_FILE}: ${marker.source}`);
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

  assertDartTestsDeclared(rootDir, E9_TEST_FILE, E9_TEST_NAMES);
}

function assertNoResidualRouteV2References(rootDir) {
  for (const [relativePath, patterns] of RESIDUAL_ROUTE_V2_GUARD_TARGETS) {
    assertRequiredFileExists(rootDir, relativePath);
    const content = readFrom(rootDir, relativePath);
    for (const pattern of patterns) {
      assert.equal(
        pattern.test(content),
        false,
        `${relativePath} references retired Route V2 pattern ${pattern.source}`,
      );
    }
  }

  const submissionPath = "apps/mobile/release/play-store-submission-content.json";
  assertRequiredFileExists(rootDir, submissionPath);
  const submission = JSON.parse(readFrom(rootDir, submissionPath));
  const declarations = submission?.dataSafetyDeclarations ?? {};
  assert.equal("routeV2Itx" in declarations, false, `${submissionPath} references retired dataSafetyDeclarations.routeV2Itx`);
  assert.ok(declarations.journeyV3Session, `${submissionPath} must declare dataSafetyDeclarations.journeyV3Session`);
  for (const key of Object.keys(declarations)) {
    assert.equal(/routeV2|route_v2/i.test(key), false, `${submissionPath} has retired dataSafetyDeclarations key ${key}`);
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

test("정합된 스토어·릴리스·운영 파일에 폐기된 Route V2 참조가 재유입되지 않는다", () => {
  assertNoResidualRouteV2References(repoRoot);
});

test("validate-release-dart-defines.sh는 폐기된 Route V2 플래그를 거부하고 Journey V3 Play Integrity 번호를 검증한다", () => {
  const scriptPath = path.join(repoRoot, "tools/mobile/validate-release-dart-defines.sh");
  const baseDefines = [
    "--dart-define=EASYSUBWAY_API_BASE_URL=https://easysubway-api.aquilaxk.site",
    "--dart-define=EASYSUBWAY_KAKAO_MAP_NATIVE_APP_KEY=ci-preflight",
  ];

  const preflight = spawnSync("bash", [scriptPath, ...baseDefines], { encoding: "utf8" });
  assert.equal(preflight.status, 0, preflight.stderr);

  const withIntegrity = spawnSync(
    "bash",
    [scriptPath, ...baseDefines, "--dart-define=EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER=123456789012"],
    { encoding: "utf8" },
  );
  assert.equal(withIntegrity.status, 0, withIntegrity.stderr);

  const emptyIntegrity = spawnSync(
    "bash",
    [scriptPath, ...baseDefines, "--dart-define=EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER="],
    { encoding: "utf8" },
  );
  assert.notEqual(emptyIntegrity.status, 0);
  assert.match(emptyIntegrity.stderr, /EASYSUBWAY_PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER must be a positive integer/);

  const retiredFlag = spawnSync(
    "bash",
    [scriptPath, ...baseDefines, "--dart-define=EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED=true"],
    { encoding: "utf8" },
  );
  assert.notEqual(retiredFlag.status, 0);
  assert.match(retiredFlag.stderr, /EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED is retired/);
});

test("현행 노선도 소스와 위젯 테스트가 E1 근거를 유지한다", () => {
  assertJourneyV3E1Evidence(repoRoot);
});

test("현행 시간표·경로 소스와 위젯 테스트가 E7 근거를 유지한다", () => {
  assertJourneyV3E7Evidence(repoRoot);
});

test("현행 Journey V3 요청 모델과 테스트가 E8 근거를 유지한다", () => {
  assertJourneyV3E8Evidence(repoRoot);
});

test("현행 Journey V3 타임라인과 테스트가 E9 ITX-청춘 배지 근거를 유지한다", () => {
  assertJourneyV3E9Evidence(repoRoot);
});

test("E1 검증은 소스 부재·운행종별 토글 재유입·part 누락·주석 위장을 fail-closed로 거부한다", () => {
  const validScreen = "class NetworkMapScreen {}\n";
  const validChrome = "class NetworkMapChromeControls {}\n";
  const validWidgetEntry = [
    "part 'support/widget_test_app_shell.dart';",
    "part 'support/widget_test_network_map.dart';",
  ].join("\n");
  const validAppShellPart = `void _register() { testWidgets('${E1_TEST_NAMES[0]}', (tester) async {}); }\n`;
  const validMapPart = `void _register() { testWidgets('${E1_TEST_NAMES[1]}', (tester) async {}); }\n`;

  withTempFixture(
    {
      [E1_NETWORK_MAP_SOURCES[0]]: validScreen,
      [E1_NETWORK_MAP_SOURCES[1]]: validChrome,
      [E1_TEST_FILE]: validWidgetEntry,
      "apps/mobile/test/support/widget_test_app_shell.dart": validAppShellPart,
      "apps/mobile/test/support/widget_test_network_map.dart": validMapPart,
    },
    (tmpDir) => {
      assert.doesNotThrow(() => assertJourneyV3E1Evidence(tmpDir));

      rmSync(path.join(tmpDir, E1_NETWORK_MAP_SOURCES[0]));
      assert.throws(() => assertJourneyV3E1Evidence(tmpDir), /network_map_screen\.dart must exist/);
      writeFixtureFile(tmpDir, E1_NETWORK_MAP_SOURCES[0], validScreen);

      writeFixtureFile(
        tmpDir,
        E1_NETWORK_MAP_SOURCES[1],
        `class NetworkMapChromeControls { static const key = Key('${E1_FORBIDDEN_TOGGLE_MARKER}'); }\n`,
      );
      assert.throws(
        () => assertJourneyV3E1Evidence(tmpDir),
        /forbidden route-map toggle networkMapServicePatternToggle/,
      );
      writeFixtureFile(tmpDir, E1_NETWORK_MAP_SOURCES[1], validChrome);

      rmSync(path.join(tmpDir, "apps/mobile/test/support/widget_test_network_map.dart"));
      assert.throws(() => assertJourneyV3E1Evidence(tmpDir), /widget_test_network_map\.dart must exist/);
      writeFixtureFile(tmpDir, "apps/mobile/test/support/widget_test_network_map.dart", `// ${validMapPart}`);
      assert.throws(() => assertJourneyV3E1Evidence(tmpDir), /widget_test\.dart/);
      writeFixtureFile(tmpDir, "apps/mobile/test/support/widget_test_network_map.dart", validMapPart);

      writeFixtureFile(tmpDir, E1_TEST_FILE, "part 'support/widget_test_app_shell.dart';\n");
      assert.throws(() => assertJourneyV3E1Evidence(tmpDir), /widget_test\.dart/);
    },
  );
});

test("E7 검증은 배지·시간표 소스·위젯 테스트 부재와 주석 위장을 fail-closed로 거부한다", () => {
  const validBadge = [
    "class ServicePatternBadge {",
    "  const ServicePatternBadge.express();",
    "  static const key = Key('servicePatternExpressBadge');",
    "}",
  ].join("\n");
  const validTimetable = [
    "class StationTimetableDepartureList {",
    "  void render(dynamic departure) {",
    "    if (departure.isExpress) { const k = Key('servicePatternExpressBadge'); }",
    "  }",
    "}",
  ].join("\n");
  const validWidgetEntry = [
    "part 'support/widget_test_gps_realtime.dart';",
    "part 'support/widget_test_station_detail.dart';",
  ].join("\n");
  const validGpsPart = `void _register() { testWidgets('${E7_TEST_GROUPS[0][1][0]}', (tester) async {}); }\n`;
  const validDetailPart = `void _register() { testWidgets('${E7_TEST_GROUPS[0][1][1]}', (tester) async {}); }\n`;
  const validSearchTest = `void main() { testWidgets('${E7_TEST_GROUPS[1][1][0]}', (tester) async {}); }\n`;

  withTempFixture(
    {
      [SERVICE_PATTERN_BADGE_FILE]: validBadge,
      [E7_TIMETABLE_FILE]: validTimetable,
      [E7_TEST_GROUPS[0][0]]: validWidgetEntry,
      "apps/mobile/test/support/widget_test_gps_realtime.dart": validGpsPart,
      "apps/mobile/test/support/widget_test_station_detail.dart": validDetailPart,
      [E7_TEST_GROUPS[1][0]]: validSearchTest,
    },
    (tmpDir) => {
      assert.doesNotThrow(() => assertJourneyV3E7Evidence(tmpDir));

      rmSync(path.join(tmpDir, SERVICE_PATTERN_BADGE_FILE));
      assert.throws(() => assertJourneyV3E7Evidence(tmpDir), /service_pattern_badge\.dart must exist/);
      writeFixtureFile(tmpDir, SERVICE_PATTERN_BADGE_FILE, validBadge);

      rmSync(path.join(tmpDir, E7_TIMETABLE_FILE));
      assert.throws(() => assertJourneyV3E7Evidence(tmpDir), /station_timetable_departure_list\.dart must exist/);
      writeFixtureFile(tmpDir, E7_TIMETABLE_FILE, `// ${validTimetable.replace(/\n/g, "\n// ")}`);
      assert.throws(() => assertJourneyV3E7Evidence(tmpDir), /station_timetable_departure_list\.dart/);
      writeFixtureFile(tmpDir, E7_TIMETABLE_FILE, validTimetable);

      writeFixtureFile(tmpDir, "apps/mobile/test/support/widget_test_station_detail.dart", `// ${validDetailPart}`);
      assert.throws(() => assertJourneyV3E7Evidence(tmpDir), /widget_test\.dart/);
      writeFixtureFile(tmpDir, "apps/mobile/test/support/widget_test_station_detail.dart", validDetailPart);

      rmSync(path.join(tmpDir, E7_TEST_GROUPS[1][0]));
      assert.throws(() => assertJourneyV3E7Evidence(tmpDir), /journey_search_screen_test\.dart must exist/);
    },
  );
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
    [SERVICE_PATTERN_BADGE_FILE]: validBadge,
    [E9_STEP_FILE]: validTimeline,
    [E9_TEST_FILE]: validTest,
    ...Object.fromEntries(
      E9_ARB_EXPECTATIONS.map(([file, label]) => [file, JSON.stringify({ serviceClassItxCheongchun: label })]),
    ),
  };

  withTempFixture(validFiles, (tmpDir) => {
    assert.doesNotThrow(() => assertJourneyV3E9Evidence(tmpDir));

    rmSync(path.join(tmpDir, SERVICE_PATTERN_BADGE_FILE));
    assert.throws(() => assertJourneyV3E9Evidence(tmpDir), /service_pattern_badge\.dart must exist/);
    writeFixtureFile(tmpDir, SERVICE_PATTERN_BADGE_FILE, validBadge);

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
    writeFixtureFile(tmpDir, "RELEASE_CHECKLIST.md", "- [ ] Route V2 계약 보고서 확인\n");
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /RELEASE_CHECKLIST\.md references retired pattern/);
    rmSync(path.join(tmpDir, "RELEASE_CHECKLIST.md"));
    assert.throws(() => assertRetiredMobileEvidence(tmpDir), /RELEASE_CHECKLIST\.md must exist/);
  });
});

test("잔여 Route V2 재유입 가드는 스토어·릴리스·운영 파일의 파일 누락과 폐기 패턴을 fail-closed로 거부한다", () => {
  const validFiles = {
    "apps/mobile/release/store-privacy-inventory.json": JSON.stringify({
      googlePlayDataSafetyPolicy: { journeyV3StoredDataIsEphemeral: false },
      edgeGatewayRateLimit: {},
      dataTypes: [{ id: "edge_gateway_abuse_rate_limit_state" }, { id: "journey_v3_session_integrity" }],
    }),
    "apps/mobile/release/play-store-submission-content.json": JSON.stringify({
      dataSafetyDeclarations: { journeyV3Session: { optionalUserTriggered: true } },
    }),
    ".github/workflows/release-artifacts.yml": "run: flutter build appbundle --release\n",
    "tools/ops/post-deploy-smoke-contract.json": JSON.stringify({ axes: { routeApiClosure: { endpoints: [] } } }),
    "tools/ops/post-deploy-smoke.mjs": "export const smoke = true;\n",
    "tools/ops/verify-production-timetable-snapshot.sh": "#!/usr/bin/env bash\nexit 0\n",
  };

  withTempFixture(validFiles, (tmpDir) => {
    assert.doesNotThrow(() => assertNoResidualRouteV2References(tmpDir));

    writeFixtureFile(
      tmpDir,
      "apps/mobile/release/store-privacy-inventory.json",
      JSON.stringify({ routeV2GatewayRateLimit: {} }),
    );
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /store-privacy-inventory\.json references retired Route V2/);
    writeFixtureFile(tmpDir, "apps/mobile/release/store-privacy-inventory.json", validFiles["apps/mobile/release/store-privacy-inventory.json"]);

    writeFixtureFile(
      tmpDir,
      "apps/mobile/release/play-store-submission-content.json",
      JSON.stringify({ dataSafetyDeclarations: { routeV2Itx: {} } }),
    );
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /dataSafetyDeclarations\.routeV2Itx/);
    writeFixtureFile(tmpDir, "apps/mobile/release/play-store-submission-content.json", validFiles["apps/mobile/release/play-store-submission-content.json"]);

    writeFixtureFile(
      tmpDir,
      ".github/workflows/release-artifacts.yml",
      "--dart-define=EASYSUBWAY_ROUTE_V2_ONLINE_FIRST_ENABLED=true\n",
    );
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /release-artifacts\.yml references retired Route V2/);
    writeFixtureFile(tmpDir, ".github/workflows/release-artifacts.yml", validFiles[".github/workflows/release-artifacts.yml"]);

    writeFixtureFile(
      tmpDir,
      "tools/ops/post-deploy-smoke.mjs",
      "const routeV2IngressEnabled = true;\n",
    );
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /post-deploy-smoke\.mjs references retired Route V2/);
    writeFixtureFile(tmpDir, "tools/ops/post-deploy-smoke.mjs", validFiles["tools/ops/post-deploy-smoke.mjs"]);

    writeFixtureFile(
      tmpDir,
      "tools/ops/verify-production-timetable-snapshot.sh",
      "DELETE FROM route_v2_sessions;\n",
    );
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /verify-production-timetable-snapshot\.sh references retired Route V2/);
    rmSync(path.join(tmpDir, "tools/ops/verify-production-timetable-snapshot.sh"));
    assert.throws(() => assertNoResidualRouteV2References(tmpDir), /verify-production-timetable-snapshot\.sh must exist/);
  });
});
