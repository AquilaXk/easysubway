import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  governedExecutionPaths,
  validateGovernanceInventory,
} from "../release/validate-system-release-manifest.mjs";
import { assertTemporaryReleaseDecisionsCurrent } from "./validate-production-readiness-evidence.mjs";

test("production readiness validator module은 argv 없는 ESM import를 허용한다", () => {
  const moduleUrl = new URL("./validate-production-readiness-evidence.mjs", import.meta.url).href;
  assert.doesNotThrow(() => execFileSync(
    process.execPath,
    ["--input-type=module", "-e", `import(${JSON.stringify(moduleUrl)})`],
    { stdio: "pipe" },
  ));
});

function evidenceWithUntilDate(untilDate) {
  const commonDecision = {
    owner: "AquilaXk",
    untilDate,
    risk: "temporary risk",
    mitigation: "temporary mitigation",
    followUpIssue: 1020,
  };
  return {
    backendControlPlane: {
      latestQaEvidenceStatus: {
        status: "SATISFIED",
        temporaryReleaseDecisions: {
          adminAuthTransition: { ...commonDecision },
          operatorTenantScope: { ...commonDecision },
          singleInstanceAbuseControl: {
            backendReplicaCountOneEvidence: "PASS",
            scaleOutProhibitedRunbook: "no scale out",
            owner: "AquilaXk",
            untilDate,
            postLaunchAbuseMonitoringThreshold: "monitor",
            distributedLimiterFollowUpIssue: 1022,
          },
        },
      },
      adminAuthTransition: {
        oidcMfaSsoDeferredExceptionRequired: true,
        temporaryExceptionRequiredFields: ["owner", "untilDate", "risk", "mitigation", "followUpIssue"],
      },
      operatorTenantScope: {
        releaseExceptionRequired: true,
        requiredDecisionFields: ["owner", "untilDate", "risk", "mitigation", "followUpIssue"],
      },
      abuseControlReleaseException: {
        distributedStorePreferred: true,
        singleInstanceExceptionRequiredFields: [
          "backendReplicaCountOneEvidence",
          "scaleOutProhibitedRunbook",
          "owner",
          "untilDate",
          "postLaunchAbuseMonitoringThreshold",
          "distributedLimiterFollowUpIssue",
        ],
      },
    },
  };
}

test("production readiness validator는 유효기간 안의 임시 예외를 허용한다", () => {
  assert.doesNotThrow(() => assertTemporaryReleaseDecisionsCurrent(
    evidenceWithUntilDate("2026-10-13"),
    new Date("2026-10-13T23:59:59.999+09:00"),
  ));
});

test("production readiness validator는 만료된 임시 예외의 SATISFIED 상태를 거부한다", () => {
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(
      evidenceWithUntilDate("2026-10-13"),
      new Date("2026-10-14T00:00:00.000+09:00"),
    ),
    /temporary release decision expired:/,
  );
});

test("production readiness validator는 존재하지 않는 달력 날짜를 거부한다", () => {
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(
      evidenceWithUntilDate("2026-02-31"),
      new Date("2026-02-01T00:00:00.000+09:00"),
    ),
    /\.untilDate must be valid/,
  );
});

test("production readiness validator는 필수 임시 예외 decision 누락을 거부한다", () => {
  const evidence = evidenceWithUntilDate("2026-10-13");
  delete evidence.backendControlPlane.latestQaEvidenceStatus.temporaryReleaseDecisions.adminAuthTransition;
  assert.throws(
    () => assertTemporaryReleaseDecisionsCurrent(evidence, new Date("2026-07-13T00:00:00.000+09:00")),
    /required temporary release decision missing: adminAuthTransition/,
  );
});

test("추적 중인 operations-release-evidence.json은 현재 시점 임시 예외 유효성과 post-launch sha256 결속을 만족한다", () => {
  const evidenceUrl = new URL("../../release/product-gates/operations-release-evidence.json", import.meta.url);
  const postLaunchUrl = new URL("../../release/product-gates/post-launch-operations-review-gate.json", import.meta.url);
  const rawEvidence = readFileSync(evidenceUrl);
  const evidence = JSON.parse(rawEvidence.toString("utf8"));
  assert.doesNotThrow(() => assertTemporaryReleaseDecisionsCurrent(
    evidence,
    new Date("2026-10-14T00:00:00.000+09:00"),
  ));

  const actualSha256 = createHash("sha256").update(rawEvidence).digest("hex");
  const postLaunchGate = JSON.parse(readFileSync(postLaunchUrl, "utf8"));
  const refreshBindings = postLaunchGate.preLaunchReadiness?.finalRcBinding?.refreshBindings ?? [];
  const operationsBinding = refreshBindings
    .find((entry) => entry.refreshOn === "operations-contract-change")
    ?.files?.find((file) => file.path === "release/product-gates/operations-release-evidence.json");
  assert.equal(operationsBinding?.sha256, actualSha256);

  const expectedRefreshOn = postLaunchGate.preLaunchReadiness?.finalRcBinding?.evidenceValidity?.refreshOn ?? [];
  assert.deepEqual(refreshBindings.map((entry) => entry.refreshOn), expectedRefreshOn);
  for (const binding of refreshBindings) {
    assert.ok(Array.isArray(binding.files) && binding.files.length > 0, `${binding.refreshOn}: files must be non-empty`);
    for (const file of binding.files) {
      const fileBytes = readFileSync(new URL(`../../${file.path}`, import.meta.url));
      const fileSha256 = createHash("sha256").update(fileBytes).digest("hex");
      assert.equal(file.sha256, fileSha256, `${binding.refreshOn}: ${file.path}`);
    }
  }
});

test("활성 release gate가 가리키는 레포 내 파일 경로는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const gateIndex = JSON.parse(readFileSync(path.join(repoRoot, "contracts/release/gate-index.json"), "utf8"));
  const workspace = JSON.parse(readFileSync(path.join(repoRoot, "contracts/workspaces/hub.json"), "utf8"));
  const workspaceDirectory = path.join(repoRoot, "contracts", "workspaces");
  const directoryByOwner = Object.fromEntries(
    Object.entries(workspace.gateDirectories).map(([owner, relativePath]) => (
      [owner, path.resolve(workspaceDirectory, relativePath)]
    )),
  );
  const repositoryFilePattern = /(?<![A-Za-z0-9_./-])((?:\.github|tools|backend|apps|contracts|release|infra|scripts)\/[A-Za-z0-9_./-]+\.(?:json|mjs|cjs|js|sh|bash|yml|yaml|dart|kt|java|sql|gz|txt|md))(?![A-Za-z0-9_])/g;
  const missing = [];
  for (const gate of gateIndex.gates) {
    const directory = directoryByOwner[gate.ownerComponent] ?? directoryByOwner[gate.scope];
    assert.ok(directory, `${gate.file}: owner component gate directory missing`);
    const gatePath = path.join(directory, gate.file);
    assert.ok(existsSync(gatePath), `${gate.file}: gate file missing`);
    const gateText = readFileSync(gatePath, "utf8");
    for (const match of gateText.matchAll(repositoryFilePattern)) {
      const candidate = match[1];
      if (candidate.includes("<") || candidate.includes("{") || candidate.includes("*")) continue;
      if (!existsSync(path.join(repoRoot, candidate))) {
        missing.push(`${gate.file}: ${candidate}`);
      }
    }
  }
  assert.deepEqual([...new Set(missing)].sort(), []);
});

const contractReferenceExclusions = [
  {
    file: "contracts/documentation/plan-doc-execution-audit-scope.json",
    pointerPattern: /^\/historical\/\d+\/allowedChangedFiles\/\d+$/,
    reason: "과거 PR 변경 파일 기록은 현재 체크아웃에 존재하는 경로가 아니다",
  },
  {
    file: "contracts/release/platform-deployment-runtime-input-inventory.json",
    pointerPattern: /^\/entries\/\d+\/evidenceTokens\/\d+$/,
    reason: "소스 토큰 문자열은 리터럴 증거로 보존하는 값이며 독립 파일 포인터가 아니다",
  },
  {
    file: "contracts/api/legacy-android-public-operation-inventory.json",
    pointerPattern: /^\/entries\/\d+\/mobileMessageSource$/,
    reason: "evidence.mobileBaseSha 시점의 이동 전 모바일 소스 스냅샷 기록이다",
  },
  {
    file: "contracts/mobile/crashlytics-secret-injection.json",
    pointerPattern: /^\/(?:android|ios)\/localPath$/,
    reason: "커밋 금지 시크릿 파일의 CI 주입 대상 경로라 저장소에 존재하지 않는다",
  },
  {
    file: "contracts/release/server-route-bundle-object-acquisition-contract.json",
    pointerPattern: /^\/producer\/schemas\/\d+\/path$/,
    reason: "producer gitSha에 고정된 스키마 identity이며 계약 테스트가 현재 경로 부재를 고정한다",
  },
  {
    file: "contracts/release/server-route-bundle-object-acquisition-contract.schema.json",
    pointerPattern: /^\/properties\/producer\/properties\/schemas\/const\/\d+\/path$/,
    reason: "producer gitSha에 고정된 스키마 identity 상수이며 계약 테스트가 현재 경로 부재를 고정한다",
  },
  {
    file: "contracts/release/platform-k3s-activation-contract.json",
    pointerPattern: /^\/foundation\/candidateRenderer$/,
    reason: "퇴역한 OCI K3s 렌더러 참조이며 동결 번들 v1.3.0 resource identity와 얽혀 결정이 필요하다",
  },
  {
    file: "contracts/documentation/clean-checkout-reproducibility-audit-scope.json",
    pointerPattern: /^\/slots\/0\/evidenceSource\/workflowPath$/,
    reason: "은퇴한 owner-receipt workflow 참조이며 대체 workflow와 스키마 변경 결정이 필요하다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.1.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.1.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 digest 고정 바이트로 보존한다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.2.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.2.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 digest 고정 바이트로 보존한다",
  },
  {
    file: "contracts/bundles/platform-contracts-v1.3.0.json",
    pointerPattern: /^\/resources\/platform~1k3s-activation-contract\.json$/,
    reason: "동결 플랫폼 번들 v1.3.0의 활성화 계약 resource 스냅샷이며 퇴역 렌더러 참조를 배포 번들 digest 고정 바이트로 보존한다",
  },
];

test("contracts 전체 계약이 가리키는 레포 내 파일 경로는 실제로 존재한다", () => {
  const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
  const repositoryFilePattern = /(?<![A-Za-z0-9_./-])((?:\.github|tools|backend|apps|contracts|release|infra|scripts)\/[A-Za-z0-9_./-]+\.(?:json|mjs|cjs|js|sh|bash|yml|yaml|dart|kt|java|sql|gz|txt|md|plist))(?![A-Za-z0-9_])/g;
  const missing = [];
  const matchedExclusions = new Set();
  const collectJsonStrings = (value, pointer, strings) => {
    if (typeof value === "string") {
      strings.push({ pointer, value });
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => collectJsonStrings(item, `${pointer}/${index}`, strings));
    } else if (value != null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        collectJsonStrings(item, `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`, strings);
      }
    }
  };
  const collectFiles = (relativeDirectory) => readdirSync(path.join(repoRoot, relativeDirectory), { withFileTypes: true })
    .flatMap((entry) => {
      const relativePath = path.posix.join(relativeDirectory, entry.name);
      return entry.isDirectory() ? collectFiles(relativePath) : [relativePath];
    });
  for (const relativePath of collectFiles("contracts").sort()) {
    if (!/\.(?:json|ya?ml)$/.test(relativePath)) continue;
    const texts = relativePath.endsWith(".json")
      ? (() => {
          const strings = [];
          collectJsonStrings(JSON.parse(readFileSync(path.join(repoRoot, relativePath), "utf8")), "", strings);
          return strings;
        })()
      : [{ pointer: "", value: readFileSync(path.join(repoRoot, relativePath), "utf8") }];
    for (const { pointer, value } of texts) {
      const exclusionIndex = contractReferenceExclusions.findIndex(({ file, pointerPattern }) => (
        file === relativePath && pointerPattern.test(pointer)
      ));
      if (exclusionIndex !== -1) {
        matchedExclusions.add(exclusionIndex);
        continue;
      }
      for (const match of value.matchAll(repositoryFilePattern)) {
        const candidate = match[1];
        if (candidate.includes("<") || candidate.includes("{") || candidate.includes("*")) continue;
        if (!existsSync(path.join(repoRoot, candidate))) {
          missing.push(`${relativePath}#${pointer}: ${candidate}`);
        }
      }
    }
  }
  assert.deepEqual([...new Set(missing)].sort(), []);
  assert.deepEqual(
    contractReferenceExclusions.filter((_, index) => !matchedExclusions.has(index)).map(({ file, reason }) => `${file}: ${reason}`),
    [],
  );
});

test("추적 중인 system-release-governance-inventory.json은 닫힌 Hub 거버넌스 경로 집합과 일치한다", () => {
  const repoRootUrl = new URL("../..", import.meta.url);
  const repoRoot = fileURLToPath(repoRootUrl);
  assert.doesNotThrow(() => execFileSync(
    process.execPath,
    ["tools/release/build-system-release-governance-inventory.mjs", "--check"],
    { cwd: repoRootUrl, stdio: "pipe" },
  ));
  const governanceInventory = JSON.parse(readFileSync(new URL("../../contracts/release/system-release-governance-inventory.json", import.meta.url), "utf8"));
  const governanceInventorySchema = JSON.parse(readFileSync(new URL("../../contracts/release/system-release-governance-inventory.schema.json", import.meta.url), "utf8"));
  const errors = validateGovernanceInventory({
    governanceInventory,
    governanceInventorySchema,
    repoRoot,
    trustedExecutionPaths: Object.fromEntries(
      governedExecutionPaths.map((relativePath) => [relativePath, path.join(repoRoot, relativePath)]),
    ),
  });
  assert.deepEqual(errors, []);
});
