#!/usr/bin/env node

// #1414 route/datapack 통합 판정의 #2068 fragment. 현재 노선도가 일반/급행 선택 control 없이
// 전체 topology를 표시하는지 tracked source와 test 선언으로 확인해 같은 RC identity에 결속한다.
// 노선도 UI를 재구현하지 않고, 기존에 추적된 소스·테스트의 존재와 내용만 검증한다.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { runCandidateContextEvidenceCli } from "./lib/candidate-context-evidence-cli.mjs";
import { ROUTE_INTEGRATION_SCENARIOS } from "./generate-route-integration-verdict.mjs";

const API_CATALOG_ID = "internal:POST:/api/v2/routes/search:com.easysubway.route.adapter.in.web.RouteSearchController#searchRouteV2";
const ROUTE_MAP_SCENARIO_ID = "E1";

// E1: 노선도에는 일반/급행 선택 control이 없고, 지도 canvas와 하단 광고 chrome이 함께 렌더된다.
const ROUTE_MAP_SOURCE_CHECKS = [
  {
    sourceFile: "apps/mobile/lib/app/network_map_screen.dart",
    required: ["NetworkMapCanvas(", "NetworkMapBottomAdBanner("],
    forbidden: [
      "expressOnly",
      "localOnly",
      "expressPreference",
      "servicePattern",
      "selectedServicePattern",
    ],
  },
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripDartComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function readDartSourceWithParts(repoRoot, file, visited = new Set()) {
  const normalized = path.posix.normalize(file);
  if (visited.has(normalized)) return null;
  const filePath = path.join(repoRoot, normalized);
  if (!existsSync(filePath)) return null;
  visited.add(normalized);
  const source = stripDartComments(readFileSync(filePath, "utf8"));
  let combined = source;
  const partPattern = /^\s*part\s+'([^']+)'\s*;/gm;
  for (const match of source.matchAll(partPattern)) {
    const partFile = path.posix.normalize(
      path.posix.join(path.posix.dirname(normalized), match[1]),
    );
    const partSource = readDartSourceWithParts(repoRoot, partFile, visited);
    if (partSource !== null) combined += `\n${partSource}`;
  }
  return combined;
}

function checkTestNamesExist(repoRoot, testFile, testNames) {
  const source = readDartSourceWithParts(repoRoot, testFile);
  if (source === null) {
    return { pass: false, missing: testNames, filePath: testFile };
  }
  const missing = testNames.filter((name) => {
    const pattern = new RegExp(`\\btest(Widgets)?\\(\\s*'${escapeRegExp(name)}'`);
    return !pattern.test(source);
  });
  return { pass: missing.length === 0, missing, filePath: testFile };
}

function checkSourceMarkers(repoRoot, check) {
  const filePath = path.join(repoRoot, check.sourceFile);
  if (!existsSync(filePath)) {
    return {
      pass: false,
      filePath: check.sourceFile,
      missing: [...check.required],
      forbiddenFound: [],
    };
  }
  const source = stripDartComments(readFileSync(filePath, "utf8"));
  const missing = check.required.filter((marker) => !source.includes(marker));
  const forbiddenFound = check.forbidden.filter((token) => source.includes(token));
  return {
    pass: missing.length === 0 && forbiddenFound.length === 0,
    filePath: check.sourceFile,
    missing,
    forbiddenFound,
  };
}

function scenarioEvidenceTests() {
  const scenario = ROUTE_INTEGRATION_SCENARIOS.find(({ id }) => id === ROUTE_MAP_SCENARIO_ID);
  if (!scenario) throw new Error("E1 route map scenario is missing from the verdict catalog");
  const manual = scenario.evidenceTests.filter((evidenceTest) => evidenceTest.startsWith("docs/"));
  const executable = scenario.evidenceTests.filter((evidenceTest) => !evidenceTest.startsWith("docs/"));
  const groups = new Map();
  for (const evidenceTest of executable) {
    const separator = evidenceTest.indexOf("::");
    if (separator <= 0) {
      groups.set(evidenceTest, [...(groups.get(evidenceTest) ?? []), ""]);
      continue;
    }
    const testFile = evidenceTest.slice(0, separator);
    const testName = evidenceTest.slice(separator + 2);
    groups.set(testFile, [...(groups.get(testFile) ?? []), testName]);
  }
  return {
    tests: [...groups.entries()].map(([testFile, testNames]) => ({ testFile, testNames })),
    localEvidencePaths: manual,
  };
}

export function buildRouteMapIntegrationEvidence({
  candidate,
  repoRoot = process.cwd(),
  generatedAt = new Date().toISOString(),
  provenance = "final-candidate",
}) {
  const identity = candidate?.releaseCandidateIdentity;
  if (candidate?.phase !== "CANDIDATE" || candidate?.issue !== 2056 || !identity) {
    throw new Error("route map integration evidence requires the #2056 CANDIDATE context");
  }

  const evidenceTests = scenarioEvidenceTests();
  const testResults = evidenceTests.tests.map(({ testFile, testNames }) => {
    const invalid = testNames.some((testName) => !testName);
    if (invalid) {
      return { pass: false, missing: ["<invalid-test-reference>"], filePath: testFile, testNames };
    }
    return { ...checkTestNamesExist(repoRoot, testFile, testNames), testNames };
  });
  const tests = {
    pass: testResults.every((result) => result.pass),
    missing: testResults.flatMap((result) => result.missing),
    files: testResults,
  };
  const sourceChecks = ROUTE_MAP_SOURCE_CHECKS.map((check) => checkSourceMarkers(repoRoot, check));
  const pass = tests.pass && sourceChecks.every((check) => check.pass);
  const result = pass ? "PASS" : "FAIL";

  return {
    schemaVersion: 1,
    artifactKind: "route-v2-route-map-integration-evidence",
    sourceIssue: 2068,
    consumerIssue: 2056,
    generatedAt,
    provenance,
    status: pass ? "SATISFIED" : "BLOCKED_ROUTE_MAP_SCENARIO_EVIDENCE",
    releaseCandidateIdentity: identity,
    apiContract: { catalogId: API_CATALOG_ID, contractVersion: "ROUTE_SEARCH_V2" },
    integrationScenarios: { [ROUTE_MAP_SCENARIO_ID]: result },
    scenarioEvidence: {
      [ROUTE_MAP_SCENARIO_ID]: {
        testFiles: evidenceTests.tests,
        testNames: evidenceTests.tests.flatMap(({ testNames }) => testNames),
        localEvidencePaths: evidenceTests.localEvidencePaths,
        sourceFiles: ROUTE_MAP_SOURCE_CHECKS.map(({ sourceFile }) => sourceFile),
        result,
      },
    },
    checks: {
      [ROUTE_MAP_SCENARIO_ID]: {
        pass,
        tests,
        sourceChecks,
      },
    },
  };
}

runCandidateContextEvidenceCli(import.meta.url, buildRouteMapIntegrationEvidence);
