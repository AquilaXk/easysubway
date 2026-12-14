import { compareStrings } from "./ledger-admission-cli.mjs";
import {
  PLACEHOLDER_EVIDENCE_CATEGORY,
  coverageKey,
  domainEvidenceModel,
  matchesInventoryLineOperatorScope,
  requiredString,
  requiredStringArray,
  validateTargets,
} from "./coverage-gap-contracts.mjs";

export function applyReleaseScopeToReport({
  report,
  releaseScope,
  releaseScopeTargets,
  targets,
  sources,
  provenanceIndex,
  placeholderSourceIds,
}) {
  const scopeFilter = resolveReleaseScope(releaseScope);
  const pilotTargets = releaseScopeTargets ?? targets;
  validateTargets(pilotTargets);
  const releaseScopes = releaseCoverageScopes(targets, pilotTargets, scopeFilter);
  if (targets.schemaVersion === 2 && releaseScopes.length > 0) {
    validateReleaseScopeParticipation(scopeFilter, releaseScopes);
  }
  const scopeRequirements = evaluateRequirements(pilotTargets, sources, provenanceIndex, {
    scopes: releaseScopes,
    includeLineId: true,
    strictLineScope: pilotTargets.schemaVersion === 2,
  });
  assertNoPlaceholderSupport(scopeRequirements, placeholderSourceIds, "release scope");
  for (const entry of scopeRequirements) {
    entry.inReleaseScope = true;
  }
  const blockingScopeRequirements = pilotTargets.schemaVersion === 2
    ? scopeRequirements.filter((entry) => entry.releaseTier === "LAUNCH_REQUIRED")
    : scopeRequirements;
  const inScopeCovered = blockingScopeRequirements.filter(
    (entry) => entry.status === "covered" || entry.status === "SUPPORTED",
  ).length;
  const inScopeTotal = blockingScopeRequirements.length;
  const inScopeMissing = inScopeTotal - inScopeCovered;

  const summary = report.summary;
  summary.nationwide = {
    totalRequirements: summary.totalRequirements,
    coveredRequirements: summary.coveredRequirements,
    missingRequirements: summary.missingRequirements,
  };
  summary.releaseScope = {
    scopeId: scopeFilter.scopeId,
    targetVersion: pilotTargets.targetVersion,
    regionIds: [...scopeFilter.regionIds].sort(compareStrings),
    operatorIds: [...scopeFilter.operatorIds].sort(compareStrings),
    sourceDomains: [...new Set(blockingScopeRequirements.map((entry) => entry.sourceDomain))].sort(compareStrings),
    totalRequirements: inScopeTotal,
    coveredRequirements: inScopeCovered,
    missingRequirements: inScopeMissing,
    coverageRatio: inScopeTotal === 0 ? 0 : Number((inScopeCovered / inScopeTotal).toFixed(4)),
    coverageComplete: inScopeMissing === 0,
    ...(isCandidatePreparationScope(releaseScope) ? { candidatePreparation: true } : {}),
  };
  report.releaseScopeRequirements = scopeRequirements;
}

export function buildLegacySummary(requirements) {
  const coveredRequirements = requirements.filter((entry) => entry.status === "covered").length;
  const totalRequirements = requirements.length;
  const missingRequirements = totalRequirements - coveredRequirements;
  return {
    totalRequirements,
    coveredRequirements,
    missingRequirements,
    coverageRatio: totalRequirements === 0 ? 0 : Number((coveredRequirements / totalRequirements).toFixed(4)),
    coverageComplete: missingRequirements === 0,
  };
}

export function buildTierSummary(targets, requirements) {
  const launchRequired = summarizeTier(requirements, "LAUNCH_REQUIRED");
  const enhancement = summarizeTier(requirements, "ENHANCEMENT");
  launchRequired.completionReady = launchRequired.missingCount === 0;
  enhancement.progressRatio = enhancement.supportedRatio;
  return {
    totalRequirements: launchRequired.totalCount,
    coveredRequirements: launchRequired.supportedCount,
    missingRequirements: launchRequired.missingCount,
    coverageRatio: launchRequired.supportedRatio,
    coverageComplete: launchRequired.completionReady,
    launchRequiredCompletionRatio: launchRequired.terminalResolutionRatio,
    enhancementProgressRatio: enhancement.supportedRatio,
    activeScopeCount: targets.activeLineScopes.length,
    plannedScopeCount: targets.plannedLineScopes?.length ?? 0,
    launchRequired,
    enhancement,
    scope: {
      activeLineCount: new Set(targets.activeLineScopes.map(({ lineId }) => lineId)).size,
      activeLineOperatorScopeCount: targets.activeLineScopes.length,
    },
  };
}

function summarizeTier(requirements, releaseTier) {
  const tier = requirements.filter((entry) => entry.releaseTier === releaseTier);
  const supportedCount = tier.filter((entry) => entry.status === "SUPPORTED").length;
  const explicitlyUnsupportedCount = tier.filter(
    (entry) => entry.status === "EXPLICITLY_UNSUPPORTED_WITH_EVIDENCE",
  ).length;
  const missingCount = tier.length - supportedCount - explicitlyUnsupportedCount;
  return {
    totalCount: tier.length,
    supportedCount,
    explicitlyUnsupportedCount,
    missingCount,
    supportedRatio: tier.length === 0 ? 0 : Number((supportedCount / tier.length).toFixed(4)),
    terminalResolutionRatio: tier.length === 0
      ? 0
      : Number(((supportedCount + explicitlyUnsupportedCount) / tier.length).toFixed(4)),
  };
}

export function evaluateRequirements(targets, sources, provenanceIndex, options = {}) {
  const requirements = [];
  const regionNames = new Map(targets.regions.map((region) => [region.id, region.displayName]));
  const scopes = options.scopes ?? (targets.schemaVersion === 2
    ? targets.activeLineScopes
    : targets.regions.flatMap((region) =>
        region.operatorIds.map((operatorId) => ({
          regionId: region.id,
          regionName: region.displayName,
          operatorId,
          lineId: "",
        })),
      ));
  const strictLineScope = options.strictLineScope ?? targets.schemaVersion === 2;
  // O(1) domain 버킷 인덱싱: 매 (scope, domain, field)마다 전체 source 배열을 반복 스캔하지 않는다.
  const sourcesByDomain = new Map();
  for (const source of sources) {
    for (const domainId of source.sourceDomains) {
      let bucket = sourcesByDomain.get(domainId);
      if (!bucket) {
        bucket = [];
        sourcesByDomain.set(domainId, bucket);
      }
      bucket.push(source);
    }
  }

  for (const scope of scopes) {
    for (const domain of targets.requiredSourceDomains) {
      const domainSources = sourcesByDomain.get(domain.id) ?? [];
      const fieldCoverage = domain.requiredFields.map((field) =>
        coveredField(
          domainSources,
          provenanceIndex,
          scope.regionId,
          scope.operatorId,
          scope.lineId ?? "",
          domain.id,
          field,
          { strictLineScope, requireProvenance: targets.schemaVersion === 2 },
        ),
      );
      const coveredFields = fieldCoverage.filter((entry) => entry.status === "covered").length;
      const denominator = fieldCoverage.length;
      const threshold = domain.blockingThreshold?.minimumOfficialFieldCoverageRatio ?? 1;
      const coverageRatio = denominator === 0 ? 0 : Number((coveredFields / denominator).toFixed(4));
      const sourceIds = [...new Set(fieldCoverage.flatMap((entry) => entry.sourceIds))].sort((a, b) => {
        if (a < b) return -1;
        if (a > b) return 1;
        return 0;
      });
      requirements.push({
        regionId: scope.regionId,
        regionName: scope.regionName ?? regionNames.get(scope.regionId),
        operatorId: scope.operatorId,
        ...(targets.schemaVersion === 2 || options.includeLineId ? { lineId: scope.lineId } : {}),
        ...(targets.schemaVersion === 2
          ? {
              serviceLifecycle: targets.activeLineScopeEvidence.serviceLifecycle,
              releaseTier: domain.releaseTier,
              effectiveFrom: targets.activeLineScopeEvidence.effectiveFrom,
              verifiedAt: targets.activeLineScopeEvidence.verifiedAt,
              evidenceRef: targets.activeLineScopeEvidence.evidenceRef,
            }
          : {}),
        sourceDomain: domain.id,
        // 근거 성격 선언(#2138). 판정에는 관여하지 않고 requirement마다 실려 범주별 집계의 축이 된다 —
        // 선언하지 않은 도메인은 official-source로 기록돼 기존 판정·기록이 그대로 유지된다.
        evidenceModel: domainEvidenceModel(domain),
        status: targets.schemaVersion === 2
          ? (coverageRatio >= threshold ? "SUPPORTED" : "MISSING")
          : (coverageRatio >= threshold ? "covered" : "missing"),
        denominator,
        coveredFields,
        coverageRatio,
        blockingThreshold: threshold,
        sourceIds,
        missingFields: fieldCoverage.filter((entry) => entry.status === "missing").map((entry) => entry.field),
        fieldCoverage,
      });
    }
  }
  return requirements;
}

function releaseCoverageScopes(targets, pilotTargets, scopeFilter) {
  const regionNames = new Map([
    ...targets.regions.map((region) => [region.id, region.displayName]),
    ...pilotTargets.regions.map((region) => [region.id, region.displayName]),
  ]);
  if (targets.schemaVersion === 2) {
    return targets.activeLineScopes
      .filter(
        ({ regionId, operatorId, lineId }) =>
          scopeFilter.regionIds.has(regionId) &&
          scopeFilter.operatorIds.has(operatorId) &&
          scopeFilter.lineIds.has(lineId),
      )
      .map(({ regionId, operatorId, lineId }) => ({
        regionId,
        regionName: regionNames.get(regionId),
        operatorId,
        lineId,
      }));
  }
  return pilotTargets.regions.flatMap((region) => {
    if (!scopeFilter.regionIds.has(region.id)) {
      return [];
    }
    return region.operatorIds
      .filter((operatorId) => scopeFilter.operatorIds.has(operatorId))
      .flatMap((operatorId) =>
        [...scopeFilter.lineIds].map((lineId) => ({
          regionId: region.id,
          regionName: region.displayName,
          operatorId,
          lineId,
        })),
      );
  });
}

function validateReleaseScopeParticipation(scopeFilter, releaseScopes) {
  for (const [field, values] of [
    ["regionId", scopeFilter.regionIds],
    ["operatorId", scopeFilter.operatorIds],
    ["lineId", scopeFilter.lineIds],
  ]) {
    for (const value of values) {
      if (!releaseScopes.some((scope) => scope[field] === value)) {
        throw new Error(`release scope ${field} has no matching active coverage pair: ${value}`);
      }
    }
  }
}

export function resolveReleaseScope(releaseScope) {
  if (!releaseScope || typeof releaseScope !== "object" || Array.isArray(releaseScope)) {
    throw new Error("release scope must be an object");
  }
  const supportScope = releaseScope.verifiedAccessibilityScope;
  if (!supportScope || typeof supportScope !== "object" || Array.isArray(supportScope)) {
    throw new Error("release scope verifiedAccessibilityScope must be an object");
  }
  const scopeId = requiredString(supportScope.id, "release scope verifiedAccessibilityScope.id");
  const regionIds = requiredStringArray(
    supportScope.regionIds,
    "release scope verifiedAccessibilityScope.regionIds",
  );
  const operatorIds = requiredStringArray(
    supportScope.includedOperatorIds,
    "release scope verifiedAccessibilityScope.includedOperatorIds",
  );
  const lineIds = requiredStringArray(
    supportScope.includedLineIds,
    "release scope verifiedAccessibilityScope.includedLineIds",
  );
  return {
    scopeId,
    regionIds: new Set(regionIds),
    operatorIds: new Set(operatorIds),
    lineIds: new Set(lineIds),
  };
}

export function isCandidatePreparationScope(releaseScope) {
  return releaseScope?.decision?.currentLaunchDecision === "NO_GO"
    && releaseScope?.decision?.blocker === "RELEASE_EVIDENCE_PENDING";
}

// placeholder-fixture로 선언된 소스가 requirement를 하나라도 뒷받침하면 판정을 내지 않는다.
// #2138은 임시값이 완료로 집계되는 것을 막는데, 그 경계를 서술이 아니라 판정 경로에서 강제한다.
export function assertNoPlaceholderSupport(requirements, placeholderSourceIds, label) {
  if (placeholderSourceIds.size === 0) return;
  for (const requirement of requirements) {
    const offending = (requirement.sourceIds ?? []).filter((id) => placeholderSourceIds.has(id));
    if (offending.length > 0) {
      throw new Error(
        `${label} requirement ${requirement.regionId}:${requirement.operatorId}:`
          + `${requirement.lineId ?? ""}:${requirement.sourceDomain} is supported by `
          + `${PLACEHOLDER_EVIDENCE_CATEGORY} sources: ${offending.join(",")}`,
      );
    }
  }
}

export function coveredField(
  sources,
  provenanceIndex,
  regionId,
  operatorId,
  lineId,
  sourceDomain,
  field,
  { strictLineScope, requireProvenance },
) {
  const candidateSources = sources.filter(
    (source) =>
      source.regionIds.includes(regionId) &&
      source.operatorIds.includes(operatorId) &&
      matchesInventoryLineOperatorScope(source, { regionId, operatorId, lineId }) &&
      (lineId === "" || source.lineIds.includes(lineId) || ((Boolean(provenanceIndex) || !strictLineScope) && source.lineIds.length === 0)) &&
      source.sourceDomains.includes(sourceDomain),
  );
  let sourceIds = [];
  if (provenanceIndex) {
    const sourceIdsByPack = [...provenanceIndex.officialFieldScopesByPack.values()].map((officialFieldScopes) =>
      candidateSources
        .filter(
          (source) =>
            officialFieldScopes.has(coverageKey(
              source.id,
              regionId,
              operatorId,
              lineId,
              sourceDomain,
              field,
            )) || (!strictLineScope && source.lineIds.length === 0 && officialFieldScopes.has(coverageKey(
              source.id,
              regionId,
              operatorId,
              "",
              sourceDomain,
              field,
            ))),
        )
        .map((source) => source.id),
    );
    if (sourceIdsByPack.length > 0 && sourceIdsByPack.every((ids) => ids.length > 0)) {
      sourceIds = [...new Set(sourceIdsByPack.flat())].sort(compareStrings);
    }
  } else if (!requireProvenance) {
    sourceIds = candidateSources.filter((source) => source.coverageFields.includes(field)).map((source) => source.id).sort();
  }
  return {
    field,
    status: sourceIds.length > 0 ? "covered" : "missing",
    sourceIds,
  };
}
