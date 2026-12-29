import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { canonicalScopeHash } from "../datapack/build-launch-denominator-report.mjs";
import {
  checkMobileReleaseClaims,
  deriveExpectedSupportRegionKo,
} from "./check-mobile-release-claims.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = path.join(REPOSITORY_ROOT, "tools/ci/check-mobile-release-claims.mjs");

async function createFixtureWorkspace(context, {
  scopeOverrides = {},
  playOverrides = {},
  readmeText = "EasySubway public overview.\n",
  dartText = "const label = '장애인 화장실 안내';\n",
} = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "mobile-release-claims-"));
  context.after(() => rm(root, { recursive: true, force: true }));

  const scope = {
    schemaVersion: 2,
    verifiedAccessibilityScope: {
      id: "nationwide_routing_android_v1",
      regionIds: ["busan", "capital", "daegu", "daejeon", "gwangju"],
      supportedClaimKo: "전국 도시철도 지원 범위 — 운영 evidence 검증 전",
      ...scopeOverrides.verifiedAccessibilityScope,
    },
    routingLaunchScope: {
      id: "nationwide_routing_android_v1",
      regionIds: ["busan", "capital", "daegu", "daejeon", "gwangju"],
      ...scopeOverrides.routingLaunchScope,
    },
    nationwideRoadmapScope: {
      id: "nationwide_routing_android_v1",
      launchRequiredCount: 270,
      blocksRoutingLaunch: true,
      ...scopeOverrides.nationwideRoadmapScope,
    },
    identityMatrix: {
      consumers: ["source", "server", "mobile"],
      requiredSharedFields: ["canonicalStationVersion"],
      ...scopeOverrides.identityMatrix,
    },
  };

  const config = {
    schemaVersion: 1,
    releaseGate: "mobile-release-claim-scan",
    scopeSource: "release/product-gates/production-datapack-scope.json",
    scanTargets: [
      { path: "apps/mobile/lib", extensions: [".dart"] },
      {
        path: "apps/mobile/release/play-store-submission-content.json",
        jsonPointers: ["/koreanListing"],
      },
      { path: "README.md" },
    ],
    forbiddenClaimsKo: ["전국 완전 지원", "모든 역", "장애인"],
    allowedPhrasesKo: ["장애인 화장실", "장애인화장실"],
  };

  const play = {
    schemaVersion: 1,
    verifiedAccessibilityScopeId: scope.verifiedAccessibilityScope.id,
    verifiedAccessibilityScopeSha256: canonicalScopeHash(scope.verifiedAccessibilityScope),
    launchScopeId: scope.routingLaunchScope.id,
    launchScopeSha256: canonicalScopeHash(scope.routingLaunchScope),
    nationwideRoadmapScopeId: scope.nationwideRoadmapScope.id,
    nationwideRoadmapScopeSha256: canonicalScopeHash(scope.nationwideRoadmapScope),
    identityLinkageMatrixSha256: canonicalScopeHash(scope.identityMatrix),
    koreanListing: {
      appName: "쉬운 지하철",
      supportRegionKo: "수도권, 부산, 대구, 대전, 광주",
      routingLaunchScopeKo: "수도권, 부산, 대구, 대전, 광주 도시철도 길찾기",
      fullDescriptionKo: "장애인 화장실과 엘리베이터 위치를 안내해요.",
      ...playOverrides.koreanListing,
    },
    ...Object.fromEntries(Object.entries(playOverrides).filter(([key]) => key !== "koreanListing")),
  };

  await mkdir(path.join(root, "release/product-gates"), { recursive: true });
  await mkdir(path.join(root, "apps/mobile/release"), { recursive: true });
  await mkdir(path.join(root, "apps/mobile/lib"), { recursive: true });
  await writeFile(
    path.join(root, "release/product-gates/forbidden-release-claims.json"),
    `${JSON.stringify(config, null, 2)}\n`,
  );
  await writeFile(
    path.join(root, "release/product-gates/production-datapack-scope.json"),
    `${JSON.stringify(scope, null, 2)}\n`,
  );
  await writeFile(
    path.join(root, "apps/mobile/release/play-store-submission-content.json"),
    `${JSON.stringify(play, null, 2)}\n`,
  );
  await writeFile(path.join(root, "README.md"), readmeText);
  await writeFile(path.join(root, "apps/mobile/lib/sample.dart"), dartText);

  return { root, scope, play };
}

test("실제 저장소의 Play 등록정보 스코프 ID·해시·지원 권역이 production scope 및 앱 UI와 일치한다", async () => {
  const scope = JSON.parse(
    await readFile(path.join(REPOSITORY_ROOT, "release/product-gates/production-datapack-scope.json"), "utf8"),
  );
  const play = JSON.parse(
    await readFile(path.join(REPOSITORY_ROOT, "apps/mobile/release/play-store-submission-content.json"), "utf8"),
  );
  const regionMenuSource = await readFile(
    path.join(REPOSITORY_ROOT, "apps/mobile/lib/core/ui/region_menu.dart"),
    "utf8",
  );

  assert.equal(play.verifiedAccessibilityScopeId, scope.verifiedAccessibilityScope.id);
  assert.equal(play.verifiedAccessibilityScopeSha256, canonicalScopeHash(scope.verifiedAccessibilityScope));
  assert.equal(play.launchScopeId, scope.routingLaunchScope.id);
  assert.equal(play.launchScopeSha256, canonicalScopeHash(scope.routingLaunchScope));
  assert.equal(play.nationwideRoadmapScopeId, scope.nationwideRoadmapScope.id);
  assert.equal(play.nationwideRoadmapScopeSha256, canonicalScopeHash(scope.nationwideRoadmapScope));
  assert.equal(play.identityLinkageMatrixSha256, canonicalScopeHash(scope.identityMatrix));

  const expectedSupportRegionKo = deriveExpectedSupportRegionKo(scope);
  assert.equal(play.koreanListing.supportRegionKo, expectedSupportRegionKo);
  assert.equal(play.koreanListing.routingLaunchScopeKo, `${expectedSupportRegionKo} 도시철도 길찾기`);

  // 앱 UI 권역 메뉴 기본 목록과 Play 등록정보 지원 권역이 같은 5개 권역 집합을 유지한다.
  const uiRegions = [...regionMenuSource.matchAll(/EasySubwayRegionMenuItem\(id:\s*'([^']+)'/g)]
    .map((match) => match[1])
    .sort();
  const playRegions = play.koreanListing.supportRegionKo.split(", ").sort();
  assert.deepEqual(playRegions, uiRegions);

  const cli = spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: REPOSITORY_ROOT,
    encoding: "utf8",
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /mobile release claim scan passed: 수도권, 부산, 대구, 대전, 광주 \(nationwide_routing_android_v1\)/);
});

test("스코프 ID 또는 SHA-256 해시가 하나라도 어긋나면 Fail-Closed로 거부한다", async (context) => {
  const tamperedHash = "0".repeat(64);
  const cases = [
    ["verifiedAccessibilityScopeId", { verifiedAccessibilityScopeId: "capital_pilot_android_v1" }, /verifiedAccessibilityScopeId/],
    ["verifiedAccessibilityScopeSha256", { verifiedAccessibilityScopeSha256: tamperedHash }, /verifiedAccessibilityScopeSha256/],
    ["launchScopeId", { launchScopeId: "capital_routing_android_v1" }, /launchScopeId/],
    ["launchScopeSha256", { launchScopeSha256: tamperedHash }, /launchScopeSha256/],
    ["nationwideRoadmapScopeId", { nationwideRoadmapScopeId: "nationwide_roadmap_v1" }, /nationwideRoadmapScopeId/],
    ["nationwideRoadmapScopeSha256", { nationwideRoadmapScopeSha256: tamperedHash }, /nationwideRoadmapScopeSha256/],
    ["identityLinkageMatrixSha256", { identityLinkageMatrixSha256: tamperedHash }, /identityLinkageMatrixSha256/],
  ];

  for (const [label, playOverrides, expectedPattern] of cases) {
    const { root } = await createFixtureWorkspace(context, { playOverrides });
    await assert.rejects(
      () => checkMobileReleaseClaims({ root }),
      expectedPattern,
      `${label} mismatch must fail`,
    );
  }
});

test("supportRegionKo·routingLaunchScopeKo 불일치 및 내부 거버넌스 문구 유입을 거부한다", async (context) => {
  const governanceLeak = await createFixtureWorkspace(context, {
    playOverrides: {
      koreanListing: {
        supportRegionKo: "전국 도시철도 지원 범위 — 운영 evidence 검증 전",
      },
    },
  });
  await assert.rejects(
    () => checkMobileReleaseClaims({ root: governanceLeak.root }),
    /play-store supportRegionKo must match production scope regions: 수도권, 부산, 대구, 대전, 광주/,
  );

  const narrowRegion = await createFixtureWorkspace(context, {
    playOverrides: {
      koreanListing: {
        supportRegionKo: "수도권",
      },
    },
  });
  await assert.rejects(
    () => checkMobileReleaseClaims({ root: narrowRegion.root }),
    /play-store supportRegionKo must match production scope regions/,
  );

  const routingMismatch = await createFixtureWorkspace(context, {
    playOverrides: {
      koreanListing: {
        routingLaunchScopeKo: "수도권 도시철도 길찾기",
      },
    },
  });
  await assert.rejects(
    () => checkMobileReleaseClaims({ root: routingMismatch.root }),
    /play-store routingLaunchScopeKo must match production scope regions/,
  );
});

test("production scope의 regionIds 불일치나 미지 권역은 Fail-Closed로 거부한다", () => {
  assert.throws(
    () => deriveExpectedSupportRegionKo({
      verifiedAccessibilityScope: { regionIds: ["capital", "busan"] },
      routingLaunchScope: { regionIds: ["capital"] },
    }),
    /must match routingLaunchScope\.regionIds/,
  );
  assert.throws(
    () => deriveExpectedSupportRegionKo({
      verifiedAccessibilityScope: { regionIds: ["capital", "jeju"] },
      routingLaunchScope: { regionIds: ["capital", "jeju"] },
    }),
    /unsupported regionId in production scope: jeju/,
  );
});

test("금지 문구 스캔은 허용 구절을 제외하고 금지 표현을 차단한다", async (context) => {
  const allowed = await createFixtureWorkspace(context, {
    dartText: "const ok = '장애인 화장실과 장애인화장실';\n",
  });
  const result = await checkMobileReleaseClaims({ root: allowed.root });
  assert.equal(result.expectedSupportRegionKo, "수도권, 부산, 대구, 대전, 광주");

  const forbidden = await createFixtureWorkspace(context, {
    playOverrides: {
      koreanListing: {
        fullDescriptionKo: "전국 완전 지원 지하철 앱입니다.",
      },
    },
  });
  await assert.rejects(
    () => checkMobileReleaseClaims({ root: forbidden.root }),
    /contains forbidden release claim: 전국 완전 지원/,
  );
});

test("CI 워크플로가 check-mobile-release-claims와 계약 테스트를 차단 게이트로 실행한다", async () => {
  const ciWorkflow = await readFile(path.join(REPOSITORY_ROOT, ".github/workflows/ci.yml"), "utf8");
  const mobileWorkflow = await readFile(path.join(REPOSITORY_ROOT, ".github/workflows/mobile-ci.yml"), "utf8");

  assert.match(ciWorkflow, /tools\/ci\/check-mobile-release-claims\.test\.mjs/);
  assert.match(ciWorkflow, /node tools\/ci\/check-mobile-release-claims\.mjs/);
  assert.match(mobileWorkflow, /tools\/ci\/check-mobile-release-claims\.test\.mjs/);
  assert.match(mobileWorkflow, /node tools\/ci\/check-mobile-release-claims\.mjs/);
  assert.doesNotMatch(ciWorkflow, /check-mobile-release-claims[\s\S]{0,120}continue-on-error/);
  assert.doesNotMatch(mobileWorkflow, /check-mobile-release-claims[\s\S]{0,120}continue-on-error/);
});
