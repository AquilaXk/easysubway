import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { assertFacilityAbsencesCovered, facilityAbsenceCoverageBySource } from "./facility-evidence-states.mjs";
import { KRIC_REGIONAL_WHEELCHAIR_LIFT_LINE_SCOPES } from "./kric-standard-facilities.mjs";
import {
  coverageKey,
  requiredInteger,
  requiredKnownSource,
  requiredString,
  requiredStringArray,
} from "./official-source-ingest-common.mjs";

export function validateHeader(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("source ingest input must be an object");
  }
  if (input.schemaVersion !== 1) {
    throw new Error("source ingest input schemaVersion must be 1");
  }
  requiredString(input.region, "region");
  if (!input.pack || typeof input.pack !== "object" || Array.isArray(input.pack)) {
    throw new Error("pack must be an object");
  }
  if (!input.manifest || typeof input.manifest !== "object" || Array.isArray(input.manifest)) {
    throw new Error("manifest must be an object");
  }
  if (!Number.isInteger(input.manifest.ttlSeconds) || input.manifest.ttlSeconds <= 0) {
    throw new Error("manifest.ttlSeconds must be a positive integer");
  }
}

export function validateInventoryHeader(inventory, expectedRegion) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    throw new Error("source inventory must be an object");
  }
  if (inventory.schemaVersion !== 1) {
    throw new Error("source inventory schemaVersion must be 1");
  }
  const inventoryRegion = requiredString(inventory.region, "inventory.region");
  if (inventoryRegion !== "nationwide" && inventoryRegion !== expectedRegion) {
    throw new Error(`inventory.region must match input.region: ${inventoryRegion} !== ${expectedRegion}`);
  }
}

export function inventorySourceMap(inventory) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    throw new Error("source inventory must be an object");
  }
  if (!Array.isArray(inventory.sources) || inventory.sources.length === 0) {
    throw new Error("source inventory sources must be a non-empty array");
  }
  const sources = new Map();
  for (const source of inventory.sources) {
    const id = requiredString(source.id, "inventory.sources.id");
    if (typeof source.requiredForProductionPack !== "boolean") {
      throw new TypeError(`${id}.requiredForProductionPack must be boolean`);
    }
    if (!source.license || source.license.redistributionAllowed !== true) {
      throw new Error(`${id}.license.redistributionAllowed must be true`);
    }
    requiredString(source.observedDataUpdatedAt, `${id}.observedDataUpdatedAt`);
    if (sources.has(id)) {
      throw new Error(`duplicate source id: ${id}`);
    }
    sources.set(id, source);
  }
  return sources;
}

export function validateProductionSourceSelection(selectedSources, isProductionPack) {
  if (!isProductionPack) return;
  for (const source of selectedSources) {
    const coversAccessibilityFacilities = source.coverageScope?.sourceDomains
      ?.includes("accessibility_facilities") === true;
    if (source.productionUseAllowed === false
      || (coversAccessibilityFacilities && source.capabilities?.facility?.productionUseAllowed !== true)) {
      throw new Error(`${source.id} source inventory is provenance-only and cannot be selected for production rows`);
    }
  }
}

export function hasTimetableRows(rows) {
  return rows.transitRoutes.length > 0
    && rows.transitTrips.length > 0
    && rows.transitStopTimes.length > 0;
}

export function validateSelectedSourceRows(input, sourceIds, transitSchedule, scheduleProvenance) {
  if ((input.pack.artifactKind ?? "fixture") !== "production") {
    return;
  }
  const counts = new Map(sourceIds.map((sourceId) => [sourceId, 0]));
  const allowedSourceIds = new Set(sourceIds);
  const add = (sourceId) => {
    if (counts.has(sourceId)) {
      counts.set(sourceId, counts.get(sourceId) + 1);
    }
  };
  for (const row of input.stationLineRows ?? []) add(row.sourceId);
  for (const row of input.routeEdges ?? []) add(row.sourceId);
  for (const row of input.facilityRows ?? []) add(row.sourceId ?? row.station?.sourceId);
  for (const row of input.movementPathCandidates ?? []) add(row.sourceId);
  for (const row of input.routeMapPositions ?? []) add(row.sourceId);
  for (const row of input.officialOdFareQuotes ?? []) {
    const sourceId = requiredString(row.sourceId, "officialOdFareQuotes.sourceId");
    if (!allowedSourceIds.has(sourceId)) {
      throw new Error(`officialOdFareQuotes sourceId must be selected: ${sourceId}`);
    }
    add(sourceId);
  }
  if (scheduleProvenance && hasTimetableRows(transitSchedule)) add(scheduleProvenance.sourceId);
  for (const sourceId of sourceIds) {
    if ((counts.get(sourceId) ?? 0) === 0) {
      throw new Error(`selected production source has no row provenance: ${sourceId}`);
    }
  }
}

export function productionMinimumTableRows(input, actualCounts) {
  if ((input.pack.artifactKind ?? "fixture") !== "production") {
    return null;
  }
  const coverage = input.minimumProductionCoverage;
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) {
    throw new Error("minimumProductionCoverage must be an object for production pack");
  }
  return {
    stations: requiredCoverageCount(coverage.stations, "stations", actualCounts.stations),
    station_lines: requiredCoverageCount(coverage.stationLines, "stationLines", actualCounts.stationLines),
    network_edges: requiredCoverageCount(coverage.routeEdges, "routeEdges", actualCounts.routeEdges),
    facilities: requiredCoverageCount(coverage.facilities, "facilities", actualCounts.facilities),
  };
}

function requiredCoverageCount(value, label, actualCount) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`minimumProductionCoverage.${label} must be a positive integer`);
  }
  if (actualCount < value) {
    throw new Error(`production coverage ${label} ${actualCount} is below required minimum ${value}`);
  }
  return value;
}

export function productionCoverageEvidenceSummary(input, selectedSources, allowedSourceIds) {
  if ((input.pack.artifactKind ?? "fixture") !== "production") {
    return null;
  }
  if (!Array.isArray(input.coverageEvidence) || input.coverageEvidence.length === 0) {
    throw new Error("coverageEvidence must be a non-empty array for production pack");
  }
  const sourceCoverage = sourceCoverageIndex(selectedSources, input.supportedV1Scope);
  const evidenceByKey = new Map();
  for (const entry of input.coverageEvidence) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("coverageEvidence entries must be objects");
    }
    const regionId = requiredString(entry.regionId, "coverageEvidence.regionId");
    const operatorId = requiredString(entry.operatorId, "coverageEvidence.operatorId");
    const sourceDomain = requiredString(entry.sourceDomain, "coverageEvidence.sourceDomain");
    requiredString(entry.evidence, "coverageEvidence.evidence");
    const sourceIds = [...new Set(requiredStringArray(entry.sourceIds, "coverageEvidence.sourceIds"))].sort(codepointCompare);
    const key = coverageKey(regionId, operatorId, sourceDomain);
    if (evidenceByKey.has(key)) {
      throw new Error(`duplicate production coverage evidence: ${key}`);
    }
    for (const sourceId of sourceIds) {
      requiredKnownSource(sourceId, allowedSourceIds, "coverageEvidence.sourceIds[]");
      const coveredKeys = sourceCoverage.bySourceId.get(sourceId) ?? new Set();
      if (!coveredKeys.has(key)) {
        throw new Error(`coverage evidence unsupported by source inventory: ${key}`);
      }
    }
    evidenceByKey.set(key, {
      regionId,
      operatorId,
      sourceDomain,
      sourceIds,
    });
  }

  for (const key of sourceCoverage.requiredKeys) {
    if (!evidenceByKey.has(key)) {
      throw new Error(`production coverage evidence missing: ${key}`);
    }
  }

  return [...evidenceByKey.values()].sort((left, right) =>
    codepointCompare(coverageKey(left.regionId, left.operatorId, left.sourceDomain), coverageKey(right.regionId, right.operatorId, right.sourceDomain)),
  );
}

function sourceCoverageIndex(selectedSources, supportedV1Scope = {}) {
  const bySourceId = new Map();
  const requiredKeys = new Set();
  const supportedRegionIds = new Set(supportedV1Scope.includedRegionIds ?? []);
  const supportedOperatorIds = new Set(supportedV1Scope.includedOperatorIds ?? []);
  for (const source of selectedSources) {
    const sourceId = requiredString(source.id, "source.id");
    const keys = coverageKeysForSource(source, supportedRegionIds, supportedOperatorIds);
    for (const key of keys) requiredKeys.add(key);
    bySourceId.set(sourceId, keys);
  }
  return {
    bySourceId,
    requiredKeys: [...requiredKeys].sort((left, right) => codepointCompare(left, right)),
  };
}

function coverageKeysForSource(source, supportedRegionIds, supportedOperatorIds) {
  const sourceId = requiredString(source.id, "source.id");
  const coverage = source.coverageScope;
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) {
    throw new Error(`${sourceId}.coverageScope must be an object`);
  }
  const keys = new Set();
  for (const regionId of requiredStringArray(coverage.regionIds, `${sourceId}.coverageScope.regionIds`)) {
    if (supportedRegionIds.size > 0 && !supportedRegionIds.has(regionId)) continue;
    addOperatorCoverageKeys(sourceId, coverage, regionId, supportedOperatorIds, keys);
  }
  return keys;
}

function addOperatorCoverageKeys(sourceId, coverage, regionId, supportedOperatorIds, keys) {
  for (const operatorId of requiredStringArray(coverage.operatorIds, `${sourceId}.coverageScope.operatorIds`)) {
    if (supportedOperatorIds.size > 0 && !supportedOperatorIds.has(operatorId)) continue;
    for (const sourceDomain of requiredStringArray(coverage.sourceDomains, `${sourceId}.coverageScope.sourceDomains`)) {
      keys.add(coverageKey(regionId, operatorId, sourceDomain));
    }
  }
}

export function validateSupportedScopeDenominator(
  input,
  stationRows,
  networkEdges,
  facilities,
  movementCandidates,
  routeMapPositions,
) {
  if ((input.pack.artifactKind ?? "fixture") !== "production") {
    return;
  }
  const supportedV1Scope = input.supportedV1Scope;
  if (!supportedV1Scope || typeof supportedV1Scope !== "object" || Array.isArray(supportedV1Scope)) {
    throw new Error("supportedV1Scope must be an object for production pack");
  }
  const includedStationIds = new Set(
    requiredStringArray(supportedV1Scope.includedStationIds, "supportedV1Scope.includedStationIds"),
  );
  const includedLineIds = new Set(requiredStringArray(supportedV1Scope.includedLineIds, "supportedV1Scope.includedLineIds"));
  const includedOperatorIds = new Set(
    requiredStringArray(supportedV1Scope.includedOperatorIds, "supportedV1Scope.includedOperatorIds"),
  );
  const rowStationIds = new Set(stationRows.map(({ mapping }) => mapping.stationId));
  const rowLineIds = new Set(stationRows.map(({ mapping }) => mapping.lineId));
  const scopedStationIds = new Set(rowStationIds);
  const scopedLineIds = new Set(rowLineIds);
  const lineOperatorIds = new Map();
  const lineReferenceOperatorIds = new Set();
  const operatorMetadataIds = new Set();

  for (const line of input.lines ?? []) {
    const lineId = requiredString(line.id, "lines.id");
    const operatorId = requiredString(line.operatorId, "lines.operatorId");
    scopedLineIds.add(lineId);
    lineReferenceOperatorIds.add(operatorId);
    lineOperatorIds.set(lineId, operatorId);
  }
  for (const operator of input.operators ?? []) {
    operatorMetadataIds.add(requiredString(operator.id, "operators.id"));
  }
  const rowOperatorIds = operatorIdsForLines(rowLineIds, lineOperatorIds);
  addPassThroughScopeIds(input, scopedStationIds, scopedLineIds);
  for (const edge of networkEdges) {
    addNodeScopeIds(edge.fromNodeId, scopedStationIds, scopedLineIds);
    addNodeScopeIds(edge.toNodeId, scopedStationIds, scopedLineIds);
  }
  for (const facility of facilities) {
    scopedStationIds.add(facility.stationId);
  }
  for (const candidate of movementCandidates) {
    scopedStationIds.add(candidate.stationId);
  }
  for (const position of routeMapPositions) {
    scopedStationIds.add(position.stationId);
    scopedLineIds.add(position.lineId);
  }

  assertActualIdsWithinScope(
    scopedStationIds,
    includedStationIds,
    "production scope station outside supportedV1Scope.includedStationIds",
  );
  assertScopeIdsHaveRows(
    includedStationIds,
    rowStationIds,
    "supportedV1Scope.includedStationIds missing production station row",
  );
  assertActualIdsWithinScope(scopedLineIds, includedLineIds, "production scope line outside supportedV1Scope.includedLineIds");
  assertScopeIdsHaveRows(includedLineIds, rowLineIds, "supportedV1Scope.includedLineIds missing production station row");
  assertActualIdsWithinScope(
    new Set([...lineReferenceOperatorIds, ...operatorMetadataIds]),
    includedOperatorIds,
    "production scope operator outside supportedV1Scope.includedOperatorIds",
  );
  assertScopeIdsHaveRows(
    includedOperatorIds,
    operatorMetadataIds,
    "supportedV1Scope.includedOperatorIds missing production operator metadata",
  );
  assertScopeIdsHaveRows(
    includedOperatorIds,
    rowOperatorIds,
    "supportedV1Scope.includedOperatorIds missing production station row",
  );
  const stationLineCount = new Set(stationRows.map(({ mapping }) => `${mapping.stationId}:${mapping.lineId}`)).size;
  validateFacilityCoverageDenominator(supportedV1Scope.facilityCoverageDenominator, stationLineCount, supportedV1Scope);
}

function operatorIdsForLines(lineIds, lineOperatorIds) {
  const operatorIds = new Set();
  for (const lineId of lineIds) {
    const operatorId = lineOperatorIds.get(lineId);
    if (!operatorId) {
      throw new Error(`production scope line metadata missing: ${lineId}`);
    }
    operatorIds.add(operatorId);
  }
  return operatorIds;
}

function addPassThroughScopeIds(input, stationIds, lineIds) {
  for (const mapping of input.stationMappings ?? []) {
    stationIds.add(requiredString(mapping.stationId, "stationMappings.stationId"));
    lineIds.add(requiredString(mapping.lineId, "stationMappings.lineId"));
  }
  for (const exit of input.stationExits ?? []) {
    stationIds.add(requiredString(exit.stationId, "stationExits.stationId"));
  }
  for (const summary of input.stationAccessibilitySummaries ?? []) {
    stationIds.add(requiredString(summary.stationId, "stationAccessibilitySummaries.stationId"));
  }
  for (const route of input.transitRoutes ?? []) {
    lineIds.add(requiredString(route.lineId, "transitRoutes.lineId"));
  }
  for (const stopTime of input.transitStopTimes ?? []) {
    stationIds.add(requiredString(stopTime.stationId, "transitStopTimes.stationId"));
    lineIds.add(requiredString(stopTime.lineId, "transitStopTimes.lineId"));
  }
  for (const route of input.representativeRouteRegressions ?? []) {
    addNodeScopeIds(route.fromNodeId, stationIds, lineIds, "representativeRouteRegressions.fromNodeId");
    addNodeScopeIds(route.toNodeId, stationIds, lineIds, "representativeRouteRegressions.toNodeId");
  }
}

function addNodeScopeIds(nodeId, stationIds, lineIds, label = "networkEdges.nodeId") {
  const [stationId, lineId] = requiredString(nodeId, label).split(":");
  stationIds.add(stationId);
  if (lineId) {
    lineIds.add(lineId);
  }
}

function validateFacilityCoverageDenominator(value, stationLineCount, supportedV1Scope) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("supportedV1Scope.facilityCoverageDenominator must be an object for production pack");
  }
  if (value.kind !== "station_line_x_required_facility_type") {
    throw new Error("supportedV1Scope.facilityCoverageDenominator.kind must be station_line_x_required_facility_type");
  }
  const requiredFacilityTypes = requiredStringArray(
    supportedV1Scope.requiredFacilityTypes,
    "supportedV1Scope.requiredFacilityTypes",
  );
  const expectedRows = requiredInteger(
    value.expectedRows,
    "supportedV1Scope.facilityCoverageDenominator.expectedRows",
  );
  const computedRows = stationLineCount * requiredFacilityTypes.length;
  if (expectedRows !== computedRows) {
    throw new Error(
      `supportedV1Scope.facilityCoverageDenominator.expectedRows must equal stationLines x requiredFacilityTypes: ${computedRows}`,
    );
  }
  const minimumVerifiedRows = requiredInteger(
    value.minimumVerifiedRows,
    "supportedV1Scope.facilityCoverageDenominator.minimumVerifiedRows",
  );
  if (minimumVerifiedRows < 0 || minimumVerifiedRows > expectedRows) {
    throw new Error("supportedV1Scope.facilityCoverageDenominator.minimumVerifiedRows must be between 0 and expectedRows");
  }
}

function assertActualIdsWithinScope(actualIds, allowedIds, message) {
  for (const id of [...actualIds].sort((left, right) => codepointCompare(left, right))) {
    if (!allowedIds.has(id)) {
      throw new Error(`${message}: ${id}`);
    }
  }
}

function assertScopeIdsHaveRows(allowedIds, actualIds, message) {
  for (const id of [...allowedIds].sort((left, right) => codepointCompare(left, right))) {
    if (!actualIds.has(id)) {
      throw new Error(`${message}: ${id}`);
    }
  }
}

// #3036 QA 승인 2026-10-23: 지원 역-노선의 필수 시설 유형마다 EXISTS, 그 유형을 다루는 원천(scope facilityAbsenceCoverage)의
// NOT_EXISTS, 또는 명시적 UNKNOWN 증거가 있어야 한다. 다루지 않는 유형의 부재는 거짓 단정이므로 실패한다.
export function validateSupportedFacilityCoverage(input, stationRows, stationFacilityEvidence) {
  if ((input.pack.artifactKind ?? "fixture") !== "production") {
    return;
  }
  const requiredFacilityTypes = input.supportedV1Scope?.requiredFacilityTypes;
  if (!Array.isArray(requiredFacilityTypes) || requiredFacilityTypes.length === 0) {
    throw new Error("supportedV1Scope.requiredFacilityTypes must be a non-empty array for production pack");
  }
  assertFacilityAbsencesCovered(
    stationFacilityEvidence,
    facilityAbsenceCoverageBySource(input.supportedV1Scope, requiredStringArray(input.sourceIds, "sourceIds")),
  );
  const stationLineKeys = new Set(stationRows.map(({ mapping }) => `${mapping.stationId}:${mapping.lineId}`));
  const evidenceKindsByKey = new Map();
  for (const evidence of stationFacilityEvidence) {
    const lineId = requiredString(evidence.lineId, "stationFacilityEvidence.lineId");
    const facilityType = requiredString(evidence.facilityType, "stationFacilityEvidence.facilityType");
    const key = `${evidence.stationId}:${lineId}:${facilityType}`;
    if (!evidenceKindsByKey.has(key)) evidenceKindsByKey.set(key, new Set());
    evidenceKindsByKey.get(key).add(evidence.evidenceKind);
  }
  let verifiedRows = 0;
  for (const stationLineKey of [...stationLineKeys].sort((left, right) => codepointCompare(left, right))) {
    for (const facilityType of requiredStringArray(requiredFacilityTypes, "supportedV1Scope.requiredFacilityTypes")) {
      const key = `${stationLineKey}:${facilityType}`;
      const kinds = evidenceKindsByKey.get(key);
      if (!kinds) {
        throw new Error(`production facility evidence missing: ${key}`);
      }
      if (kinds.has("EXISTS") || kinds.has("NOT_EXISTS")) verifiedRows += 1;
    }
  }
  const { minimumVerifiedRows } = input.supportedV1Scope.facilityCoverageDenominator;
  if (verifiedRows < minimumVerifiedRows) {
    throw new Error(`FACILITY_VERIFIED_ROWS_BELOW_MINIMUM: ${verifiedRows}/${minimumVerifiedRows}`);
  }
}

// #1007: 원천 행의 updatedAt은 inventory 관측일이다. 정기 갱신이 inventory를 앞으로 옮겼는데(재확인) 이 pack이 싣는 증거 행(시설·증거)은
// 이전 snapshot에 묶여 있으면, 증거보다 늦은 날짜를 원천이 갱신된 날로 적게 된다(증거 행이 가리키는 관측일을 새 날짜로 relabel).
// 증거를 새 snapshot에 재결속하면 그 snapshot의 내용으로 행을 다시 만들어야 하는데 이 단계는 그렇게 하지 않는다(후보 갱신의 몫).
// 그래서 증거 행을 싣는 원천의 updatedAt은 inventory 관측일을 넘지 않는 범위에서 싣고 있는 증거의 가장 늦은 관측일로 남긴다.
// 증거 행이 없는 원천(시간표·노선도 등)과 증거가 inventory와 같은 날 관측된 원천은 그대로다.
export function latestEvidenceObservedDates(rows) {
  const dates = new Map();
  for (const { sourceId, retrievedAt } of rows) {
    if (typeof sourceId !== "string" || typeof retrievedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/u.test(retrievedAt)) continue;
    const date = retrievedAt.slice(0, 10);
    if (date > (dates.get(sourceId) ?? "")) dates.set(sourceId, date);
  }
  return dates;
}

export function packSourceInventoryEntry(source, evidenceObservedDate, supportedV1Scope) {
  const sourceDomains = requiredStringArray(
    source.coverageScope?.sourceDomains,
    `${source.id}.coverageScope.sourceDomains`,
  );
  const projectRegionalAccessibilityScope = sourceDomains.includes("accessibility_facilities");
  const supportedRegionIds = projectRegionalAccessibilityScope
    ? new Set(supportedV1Scope?.includedRegionIds ?? [])
    : new Set();
  const rawRegionIds = requiredStringArray(source.coverageScope?.regionIds, `${source.id}.coverageScope.regionIds`);
  const rawOperatorIds = requiredStringArray(source.coverageScope?.operatorIds, `${source.id}.coverageScope.operatorIds`);
  const regionIds = supportedRegionIds.size > 0
    ? rawRegionIds.filter((regionId) => supportedRegionIds.has(regionId))
    : rawRegionIds;
  const excludedRegionOperatorIds = supportedRegionIds.size > 0
    ? new Set(
      [...KRIC_REGIONAL_WHEELCHAIR_LIFT_LINE_SCOPES.values()]
        .filter(({ regionId }) => !supportedRegionIds.has(regionId))
        .map(({ operatorId }) => operatorId),
    )
    : new Set();
  const operatorIds = excludedRegionOperatorIds.size > 0
    ? rawOperatorIds.filter((operatorId) => !excludedRegionOperatorIds.has(operatorId))
    : rawOperatorIds;
  return {
    id: requiredString(source.id, "source.id"),
    owner: requiredString(source.owner, `${source.id}.owner`),
    url: requiredString(source.datasetUrl, `${source.id}.datasetUrl`),
    license: requiredString(source.license?.name, `${source.id}.license.name`),
    licenseStatus: "redistributable",
    redistributionAllowed: true,
    updateFrequency: requiredString(source.updateFrequency, `${source.id}.updateFrequency`),
    updatedAt: `${evidenceObservedDate !== undefined && evidenceObservedDate < source.observedDataUpdatedAt
      ? evidenceObservedDate
      : requiredString(source.observedDataUpdatedAt, `${source.id}.observedDataUpdatedAt`)}T00:00:00.000Z`,
    fields: requiredStringArray(source.fieldsProvided, `${source.id}.fieldsProvided`),
    coverageScope: {
      regionIds: requiredStringArray(regionIds, `${source.id}.coverageScope.regionIds`),
      operatorIds: requiredStringArray(operatorIds, `${source.id}.coverageScope.operatorIds`),
      ...(source.coverageScope?.lineIds === undefined
        ? {}
        : { lineIds: requiredStringArray(source.coverageScope.lineIds, `${source.id}.coverageScope.lineIds`) }),
      sourceDomains,
    },
  };
}
