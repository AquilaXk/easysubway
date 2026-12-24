import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { buildRouteMapIntegrationEvidence } from "./build-route-map-integration-evidence.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const candidate = {
  phase: "CANDIDATE",
  issue: 2056,
  releaseCandidateIdentity: {
    gitSha: "a".repeat(40),
    appVersionName: "1.0.9",
    versionCode: "10009",
    aabSha256: "b".repeat(64),
    aabPayloadSha256: "c".repeat(64),
    backendArtifactSha256: "d".repeat(64),
    dataPackArtifactSha256: "e".repeat(64),
    routeContractVersion: "route-map-contract-v1",
    realtimeContractVersion: "seoul-topis-schema-v1",
  },
};

test("buildRouteMapIntegrationEvidence는 현재 노선도 소스와 테스트로 E1 PASS를 산출한다", () => {
  const evidence = buildRouteMapIntegrationEvidence({
    candidate,
    repoRoot,
    generatedAt: "2026-12-24T00:00:00.000Z",
  });

  assert.deepEqual(evidence.integrationScenarios, { E1: "PASS" });
  assert.equal(evidence.status, "SATISFIED");
  assert.equal(evidence.checks.E1.pass, true);
  assert.equal(evidence.checks.E1.tests.pass, true);
  assert.ok(evidence.checks.E1.tests.files.length > 0);
  assert.ok(
    evidence.scenarioEvidence.E1.testNames.includes(
      "노선도는 일반 급행 선택 없이 모든 노선을 함께 표시한다",
    ),
  );
  assert.equal(evidence.checks.E1.sourceChecks.every((check) => check.pass), true);
  assert.equal(existsSync(path.join(repoRoot, "apps/mobile/lib/app/network_map_screen.dart")), true);
});

test("buildRouteMapIntegrationEvidence는 노선도 선택 control 토큰이 있으면 fail closed한다", () => {
  const root = mkdtempSync(path.join(tmpdir(), "easysubway-route-map-evidence-"));
  mkdirSync(path.join(root, "apps/mobile/lib/app"), { recursive: true });
  mkdirSync(path.join(root, "apps/mobile/test/support"), { recursive: true });
  writeFileSync(
    path.join(root, "apps/mobile/lib/app/network_map_screen.dart"),
    "NetworkMapCanvas(\nNetworkMapBottomAdBanner(\nfinal expressOnly = true;\n",
  );
  writeFileSync(
    path.join(root, "apps/mobile/test/widget_test.dart"),
    "part 'support/widget_test_network_map.dart';\n"
      + "testWidgets('노선도 첫 화면은 하단 광고 위에 지도 조작을 유지한다', (tester) async {});\n",
  );
  writeFileSync(
    path.join(root, "apps/mobile/test/support/widget_test_network_map.dart"),
    "testWidgets('노선도는 일반 급행 선택 없이 모든 노선을 함께 표시한다', (tester) async {});\n",
  );

  const evidence = buildRouteMapIntegrationEvidence({ candidate, repoRoot: root });

  assert.deepEqual(evidence.integrationScenarios, { E1: "FAIL" });
  assert.equal(evidence.status, "BLOCKED_ROUTE_MAP_SCENARIO_EVIDENCE");
  assert.equal(evidence.checks.E1.pass, false);
  assert.deepEqual(evidence.checks.E1.sourceChecks[0].forbiddenFound, ["expressOnly"]);
});

test("buildRouteMapIntegrationEvidence는 테스트 선언이 사라지면 fail closed한다", () => {
  const root = mkdtempSync(path.join(tmpdir(), "easysubway-route-map-tests-"));
  mkdirSync(path.join(root, "apps/mobile/lib/app"), { recursive: true });
  mkdirSync(path.join(root, "apps/mobile/test"), { recursive: true });
  writeFileSync(
    path.join(root, "apps/mobile/lib/app/network_map_screen.dart"),
    "NetworkMapCanvas(\nNetworkMapBottomAdBanner(\n",
  );
  writeFileSync(path.join(root, "apps/mobile/test/widget_test.dart"), "\n");

  const evidence = buildRouteMapIntegrationEvidence({ candidate, repoRoot: root });

  assert.deepEqual(evidence.integrationScenarios, { E1: "FAIL" });
  assert.equal(evidence.checks.E1.tests.pass, false);
  assert.ok(evidence.checks.E1.tests.missing.length > 0);
});

test("route map evidence producer는 삭제된 legacy route 경로를 참조하지 않는다", () => {
  const producerSource = readFileSync(
    new URL("./build-route-map-integration-evidence.mjs", import.meta.url),
    "utf8",
  );
  for (const legacyPath of [
    "apps/mobile/lib/route_search.dart",
    "apps/mobile/test/route_search_test.dart",
  ]) {
    assert.equal(existsSync(path.join(repoRoot, legacyPath)), false);
    assert.equal(producerSource.includes(legacyPath), false);
  }
});
