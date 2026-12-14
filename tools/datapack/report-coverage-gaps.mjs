#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { isMainModule } from "../lib/is-main-module.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  PLACEHOLDER_EVIDENCE_CATEGORY,
  admittedSeoulRouteMapCoverageFields,
  coverageManifestIndex,
  coverageTargetIndex,
  inventoryCoverageFields,
  inventoryCoverageScope,
  isInventoryCoverageSource,
  matchesInventoryLineOperatorScope,
  normalizeSource,
  parseArgs,
  provenanceFieldIndex,
  requireArg,
  requiredDate,
  validateInventory,
  validateTargets,
} from "./lib/coverage-gap-contracts.mjs";
import {
  applyReleaseScopeToReport,
  assertNoPlaceholderSupport,
  buildLegacySummary,
  buildTierSummary,
  evaluateRequirements,
  isCandidatePreparationScope,
} from "./lib/coverage-gap-evaluation.mjs";
import { applyCoverageResolutions } from "./lib/coverage-gap-resolutions.mjs";

export {
  admittedSeoulRouteMapCoverageFields,
  inventoryCoverageFields,
  inventoryCoverageScope,
  isCandidatePreparationScope,
  isInventoryCoverageSource,
  matchesInventoryLineOperatorScope,
};

// 게시 범위(capital pilot)의 domain/field 계약 정본. --release-scope 평가는 이 targets로 in-scope gap을 판정한다.
const DEFAULT_RELEASE_SCOPE_TARGETS = "tools/datapack/capital-pilot-coverage-targets.json";

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const targets = JSON.parse(await readFile(requireArg(args, "targets"), "utf8"));
  const inventory = JSON.parse(await readFile(requireArg(args, "inventory"), "utf8"));
  const provenance = args.provenance ? JSON.parse(await readFile(args.provenance, "utf8")) : null;
  if (provenance && !args.manifest) {
    throw new Error("--manifest is required with --provenance");
  }
  const manifestBytes = args.manifest ? await readFile(args.manifest) : null;
  const candidateManifest = manifestBytes
    ? coverageManifestIndex(JSON.parse(manifestBytes), sha256(manifestBytes))
    : null;
  const releaseScope = args.releaseScope ? JSON.parse(await readFile(args.releaseScope, "utf8")) : null;
  // 게시 범위 domain/field 계약은 capital pilot targets가 정본이다. --release-scope가 켜지면 pilot targets를 로드해
  // scope 내 gap을 pilot field 계약으로 평가한다(전국 계약보다 좁은 pilot deferred domain·field가 반영됨).
  const releaseScopeTargets = args.releaseScope
    ? JSON.parse(await readFile(args.releaseTargets ?? DEFAULT_RELEASE_SCOPE_TARGETS, "utf8"))
    : null;
  const resolutionBytes = args.resolutions ? await readFile(args.resolutions) : null;
  if (args.resolutions && !args.resolutionPlan) {
    throw new Error("--resolution-plan is required with --resolutions");
  }
  if (args.resolutionPlan && !args.resolutions) {
    throw new Error("--resolutions is required with --resolution-plan");
  }
  const resolutionPlan = args.resolutionPlan
    ? JSON.parse(await readFile(args.resolutionPlan, "utf8"))
    : null;
  const resolutions = resolutionBytes
    ? { document: JSON.parse(resolutionBytes), sha256: sha256(resolutionBytes), searchPlan: resolutionPlan }
    : null;
  if (args.now !== undefined && !args.resolutions) {
    throw new Error("--resolutions is required with --now");
  }
  const outputPath = requireArg(args, "output");
  // nextReviewAt 만료 판정의 평가 시각. 생략하면 실행 시각(게이트의 실제 판정)이고, 테스트는 고정 시각을 넘겨 wall-clock 결합을 없앤다.
  const now = args.now === undefined ? new Date() : requiredDate(args.now, "--now");
  const report = buildCoverageGapReport({
    targets,
    inventory,
    provenance,
    candidateManifest,
    releaseScope,
    releaseScopeTargets,
    resolutions,
    now,
  });

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);

  // release-scope 평가: 전국 gap은 전량 산출·기록하되 게시 차단 판정은 게시 범위(pilot region/operator ×
  // capitalPilotTargets.requiredSourceDomains) 내 gap만 대상으로 한다. 전국 gap 은폐 금지 — summary에 양쪽 수치를 남긴다.
  if (releaseScope) {
    // scope의 region/operator id가 pilot targets와 하나도 매칭되지 않으면 in-scope requirement가 0개가 되어
    // missingRequirements === 0으로 공허 통과(게이트 무력화)한다. fail closed — 0 매칭은 scope/targets id 불일치로 본다.
    if (report.summary.releaseScope.totalRequirements === 0) {
      throw new Error(
        "release scope matched zero coverage requirements — scope/targets id 불일치 의심 " +
          `(scopeId: ${report.summary.releaseScope.scopeId}, ` +
          `regionIds: ${report.summary.releaseScope.regionIds.join(",") || "-"}, ` +
          `operatorIds: ${report.summary.releaseScope.operatorIds.join(",") || "-"})`,
      );
    }
    const isCandidatePreparation = isCandidatePreparationScope(releaseScope);
    if (!isCandidatePreparation && !args.allowGaps && report.summary.releaseScope.missingRequirements > 0) {
      throw new Error(
        `in-scope coverage gaps remain: ${report.summary.releaseScope.missingRequirements} missing requirements ` +
          `(nationwide gaps recorded: ${report.summary.missingRequirements})`,
      );
    }
    // 출시 범위 노선의 시간표 존재 차단은 validate-datapack의 assertLaunchScopeLinesHaveTimetableTrips가
    // 후보 sqlite의 trip·stop_time을 직접 세어 맡는다. schedule_timetable field provenance 공백은 위 report에
    // 그대로 남기며(은폐 금지) 이 도구에서는 던지지 않는다. provenance 기준 차단의 재도입은 data#1262 후속 체크리스트.
    return;
  }

  if (!args.allowGaps && !report.summary.coverageComplete) {
    throw new Error(`nationwide coverage gaps remain: ${report.summary.missingRequirements} missing requirements`);
  }
}

function buildCoverageGapReport({
  targets,
  inventory,
  provenance = null,
  candidateManifest = null,
  releaseScope = null,
  releaseScopeTargets = null,
  resolutions = null,
  now,
}) {
  validateTargets(targets);
  const targetIndex = coverageTargetIndex(targets);
  validateInventory(inventory);
  // Inventory-only 집계는 별도 OCI head가 아닌 reviewed mapping slice를 제외한다. 반면 실제
  // packaged provenance가 주어지면 해당 slice는 그 field record의 유효한 dependency이므로,
  // raw snapshot admission이 없는 모든 source를 provenance 평가에 남긴다.
  const provenanceEligibleSources = inventory.sources
    .filter((source) => source.rawSnapshotAdmission == null);
  const sources = (provenance ? provenanceEligibleSources : provenanceEligibleSources.filter(isInventoryCoverageSource))
    .map((source) => normalizeSource(source, targetIndex));
  const provenanceIndex = provenance ? provenanceFieldIndex(provenance, candidateManifest, sources) : null;

  // 임시값(placeholder-fixture)으로 선언된 소스는 어떤 requirement도 뒷받침할 수 없다(#2138).
  const placeholderSourceIds = new Set(
    sources.filter(({ evidenceCategory }) => evidenceCategory === PLACEHOLDER_EVIDENCE_CATEGORY)
      .map(({ id }) => id),
  );

  // 전국 requirement는 nationwide targets 전량으로 산출한다(은폐 금지 — 전국 gap은 그대로 기록).
  const requirements = evaluateRequirements(targets, sources, provenanceIndex);
  assertNoPlaceholderSupport(requirements, placeholderSourceIds, "nationwide");
  const transitions = applyCoverageResolutions(
    targets,
    requirements,
    resolutions ? resolutions.document : undefined,
    resolutions?.searchPlan,
    now,
  );
  const summary = targets.schemaVersion === 2
    ? buildTierSummary(targets, requirements)
    : buildLegacySummary(requirements);

  const report = {
    schemaVersion: targets.schemaVersion,
    artifactKind: "nationwide-coverage-gap-report",
    targetVersion: targets.targetVersion,
    inventoryRetrievedAt: inventory.retrievedAt,
    candidate: provenanceIndex?.candidate ?? null,
    resolutions: resolutions ? {
      sha256: resolutions.sha256,
      searchPlanSha256: resolutions.document.searchPlanSha256,
    } : null,
    summary,
    requirements,
    transitions,
  };

  if (releaseScope) {
    applyReleaseScopeToReport({
      report,
      releaseScope,
      releaseScopeTargets,
      targets,
      sources,
      provenanceIndex,
      placeholderSourceIds,
    });
  }

  return report;
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
