import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { buildMobileConsumptionEvidence } from "./build-mobile-consumption-evidence.mjs";
import { ROUTE_INTEGRATION_SCENARIOS } from "./generate-route-integration-verdict.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const candidate = {
  phase: "CANDIDATE",
  issue: 2056,
  releaseCandidateIdentity: {
    gitSha: "a".repeat(40),
    appVersionName: "1.0.7",
    versionCode: "10007",
    aabSha256: "b".repeat(64),
    aabPayloadSha256: "c".repeat(64),
    backendArtifactSha256: "d".repeat(64),
    dataPackArtifactSha256: "e".repeat(64),
    routeContractVersion: "route-map-contract-v1",
    realtimeContractVersion: "seoul-topis-schema-v1",
  },
};

const GATE_JSON_FILES = [
  "apps/mobile/release/store-submission-readiness.json",
  "apps/mobile/release/store-privacy-inventory.json",
  "release/product-gates/release-security-gate.json",
  "release/product-gates/server-minimized-qa-gate.json",
  "contracts/api/outbound-integrations.json",
];
const REPO_PATH = /^(apps|backend|contracts|release|tools|scripts|infra|docs|\.github|\.env\.example|\.gitignore)(\/|$)/;
const MOBILE_SCENARIO_IDS = new Set(["E1", "E7", "E8", "E9"]);

function readDartTestSource(relativePath, visited = new Set()) {
  const normalized = path.posix.normalize(relativePath);
  if (visited.has(normalized)) return null;
  const filePath = path.join(repoRoot, normalized);
  if (!existsSync(filePath)) return null;
  visited.add(normalized);
  const source = readFileSync(filePath, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  let combined = source;
  for (const match of source.matchAll(/^\s*part\s+'([^']+)'\s*;/gm)) {
    const partFile = path.posix.join(path.posix.dirname(normalized), match[1]);
    const partSource = readDartTestSource(partFile, visited);
    if (partSource !== null) combined += `\n${partSource}`;
  }
  return combined;
}

function hasDartTestDeclaration(relativePath, testName) {
  const source = readDartTestSource(relativePath);
  if (source === null) return false;
  const escaped = testName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\btest(Widgets)?\\(\\s*'${escaped}'`).test(source);
}

function collectStrings(value, output = []) {
  if (typeof value === "string") {
    output.push(value);
  } else if (Array.isArray(value)) {
    value.forEach((item) => collectStrings(item, output));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collectStrings(item, output));
  }
  return output;
}

test("buildMobileConsumptionEvidence는 현재 Journey V3·features 파일만 검사하고 E1·E7·E8을 통과시킨다", () => {
  const evidence = buildMobileConsumptionEvidence({
    candidate,
    repoRoot,
    generatedAt: "2026-12-22T00:00:00.000Z",
  });

  assert.deepEqual(evidence.integrationScenarios, {
    E1: "PASS",
    E7: "PASS",
    E8: "PASS",
    E9: "FAIL",
  });
  assert.equal(evidence.status, "SATISFIED");
  assert.equal(evidence.checks.E1.pass, true);
  assert.equal(evidence.checks.E7.pass, true);
  assert.equal(evidence.checks.E8.tests.pass, true);
  assert.equal(evidence.checks.E8.requestFields.pass, true);
  assert.deepEqual(evidence.checks.E8.requestFields.found, []);
  assert.ok(evidence.checks.E8.requestFields.checks.length > 0);
  for (const check of evidence.checks.E8.requestFields.checks) {
    assert.equal(existsSync(path.join(repoRoot, check.filePath)), true, check.filePath);
  }

  // E9는 현재 Journey V3 승차 leg 렌더에 ITX 서비스 식별이 연결되지 않아 fail-closed FAIL이어야 한다.
  // 다만 검사 대상 파일 자체는 모두 현재 저장소에 실재해야 한다.
  const e9 = evidence.checks.E9;
  assert.equal(e9.result, "FAIL");
  assert.equal(e9.badgeSource.pass, true);
  for (const checkedFile of e9.checkedFiles) {
    assert.equal(existsSync(path.join(repoRoot, checkedFile)), true, checkedFile);
  }
  assert.doesNotMatch(e9.reasonKo, /<file-not-found>|<class-not-found>/);
  assert.equal(e9.stepSource.filePath, "apps/mobile/lib/features/journey/presentation/result/journey_timeline.dart");
  assert.equal(e9.widgetTest.filePath, "apps/mobile/test/features/journey/presentation/journey_search_screen_test.dart");
});

test("모바일 통합 시나리오 근거는 part 파일과 test 선언까지 실제로 존재한다", () => {
  let checked = 0;
  let scenarios = 0;
  for (const scenario of ROUTE_INTEGRATION_SCENARIOS.filter((item) => MOBILE_SCENARIO_IDS.has(item.id))) {
    scenarios += 1;
    assert.ok(scenario.evidenceTests.length > 0, scenario.id);
    for (const evidenceTest of scenario.evidenceTests) {
      if (evidenceTest.startsWith("docs/")) continue;
      const [testFile, testName] = evidenceTest.split("::");
      assert.equal(existsSync(path.join(repoRoot, testFile)), true, `${scenario.id}: ${testFile}`);
      checked += 1;
      if (testName === undefined) continue;
      assert.equal(hasDartTestDeclaration(testFile, testName), true, `${scenario.id}: ${evidenceTest}`);
    }
  }
  assert.equal(scenarios, MOBILE_SCENARIO_IDS.size);
  assert.ok(checked > 0);
});

test("릴리스·스토어 게이트 JSON의 저장소 경로 참조는 모두 실재한다", () => {
  let checked = 0;
  for (const file of GATE_JSON_FILES) {
    const absolutePath = path.join(repoRoot, file);
    assert.equal(existsSync(absolutePath), true, file);
    const json = JSON.parse(readFileSync(absolutePath, "utf8"));
    const references = collectStrings(json).filter(
      (value) => REPO_PATH.test(value) && !value.includes("*") && !value.includes(" "),
    );
    assert.ok(references.length > 0, `${file} has repository path references`);
    for (const reference of references) {
      const basePath = reference.split("#")[0].split("::")[0];
      checked += 1;
      assert.equal(existsSync(path.join(repoRoot, basePath)), true, `${file}: ${reference}`);
    }
  }
  assert.ok(checked > 0);
});
