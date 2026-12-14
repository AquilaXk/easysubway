import { SEOUL_ROUTE_MAP_SOURCE_OPERATOR_IDS } from "../materialize-seoul-route-map-positions.mjs";
import { compareStrings } from "./ledger-admission-cli.mjs";

export const DEFAULT_DOMAIN_EVIDENCE_MODEL = "official-source";
export const DOMAIN_EVIDENCE_MODELS = new Set([DEFAULT_DOMAIN_EVIDENCE_MODEL, "owner-authored-canonical"]);
// #2138이 production 유입을 거부하는 범주. 소스가 스스로 선언하며, 선언한 소스가 requirement를 하나라도
// 뒷받침하면 판정을 내지 않고 그 자리에서 멈춘다(임시값이 완료로 집계되는 경로를 없앤다).
// 선언하지 않은 소스는 기존 판정을 그대로 유지한다(하위 호환).
export const PLACEHOLDER_EVIDENCE_CATEGORY = "placeholder-fixture";
export const SOURCE_EVIDENCE_CATEGORIES = new Set([PLACEHOLDER_EVIDENCE_CATEGORY]);
const SEOUL_PUBLIC_ROUTE_MAP_SOURCE_ID = "seoul-metro-route-map-positions";
const SEOUL_PUBLIC_ROUTE_MAP_FIELDS = Object.freeze([
  "route_map_position",
  "route_map_label_polygon",
  "route_map_line_track",
]);
const SEOUL_PUBLIC_PROVIDER_FIELDS = Object.freeze([
  "line", "station_code", "station_name", "latitude", "longitude", "basis_date",
]);
const SEOUL_PUBLIC_LINE_IDS = Object.freeze([
  "line-472a81add377", "seoul-2", "line-41a8c75ec9d8", "seoul-4",
  "line-80fc4d5350d4", "line-3f41718e0833", "line-15b3b8a93259", "line-2b2d9eaa53d0",
]);

export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort(compareStrings).map((key) => [key, canonicalValue(value[key])]));
}

export function requirementKey({ regionId, operatorId, lineId, sourceDomain }) {
  return `${regionId}:${operatorId}:${lineId}:${sourceDomain}`;
}

export function requiredDate(value, label) {
  const text = requiredString(value, label);
  const date = new Date(text);
  if (Number.isNaN(date.getTime()) || date.toISOString() !== text) {
    throw new Error(`${label} must be an ISO timestamp`);
  }
  return date;
}

export function coverageKey(sourceId, regionId, operatorId, lineId, sourceDomain, field) {
  return `${sourceId}:${regionId}:${operatorId}:${lineId}:${sourceDomain}:${field}`;
}

export function validateKnownValues(values, knownValues, label, valueLabel) {
  for (const value of values) {
    if (!knownValues.has(value)) {
      throw new Error(`${label} contains undefined ${valueLabel}: ${value}`);
    }
  }
}

export function requiredString(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} is required`);
  }
  return value;
}

export function requiredStringArray(value, label) {
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    throw new Error(`${label} must be a non-empty string array`);
  }
  return value;
}

export function optionalStringArray(value, label) {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    throw new Error(`${label} must be a string array`);
  }
  return value;
}

export function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--allow-gaps") {
      args.allowGaps = true;
      continue;
    }
    if (!arg.startsWith("--")) {
      throw new Error(`unexpected argument: ${arg}`);
    }
    const key = arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`missing value for --${arg.slice(2)}`);
    }
    args[key] = value;
    index += 1;
  }
  return args;
}

export function requireArg(args, key) {
  const value = args[key];
  if (!value) {
    throw new Error(`--${key} is required`);
  }
  return value;
}

function sameStrings(actual, expected) {
  return Array.isArray(actual)
    && actual.length === expected.length
    && JSON.stringify([...actual].sort(compareStrings)) === JSON.stringify([...expected].sort(compareStrings));
}

// domain 증거 모델 선언 검사. 값은 열거형 allowlist로 고정하고 한국어 사유를 함께 요구한다 —
// 사유가 없으면 "왜 이 도메인의 정본이 오너 제작물인가"가 계약에서 사라지고 선언만 남는다.
// 반대로 사유만 있고 모델 선언이 없으면 아무것도 하지 않는 죽은 서술이므로 그것도 거부한다.
export function validateDomainEvidenceModel(domain, id) {
  if (domain.evidenceModel === undefined) {
    if (domain.evidenceModelReasonKo !== undefined) {
      throw new Error(`${id}.evidenceModelReasonKo requires evidenceModel`);
    }
    return DEFAULT_DOMAIN_EVIDENCE_MODEL;
  }
  const evidenceModel = requiredString(domain.evidenceModel, `${id}.evidenceModel`);
  if (!DOMAIN_EVIDENCE_MODELS.has(evidenceModel)) {
    throw new Error(
      `${id}.evidenceModel must be one of ${[...DOMAIN_EVIDENCE_MODELS].join(",")}: ${evidenceModel}`,
    );
  }
  requiredString(domain.evidenceModelReasonKo, `${id}.evidenceModelReasonKo`);
  return evidenceModel;
}

export function domainEvidenceModel(domain) {
  return domain.evidenceModel ?? DEFAULT_DOMAIN_EVIDENCE_MODEL;
}

export function coverageTargetIndex(targets) {
  return {
    regionIds: new Set([
      ...targets.regions.map((region) => region.id),
      ...optionalStringArray(targets.knownRegionIds, "knownRegionIds"),
    ]),
    operatorIds: new Set([
      ...targets.regions.flatMap((region) => region.operatorIds),
      ...(targets.activeLineScopes ?? []).map((scope) => scope.operatorId),
      ...(targets.inactiveLineExclusions ?? []).flatMap((scope) => scope.operatorIds ?? []),
      ...optionalStringArray(targets.knownOperatorIds, "knownOperatorIds"),
    ]),
    lineIds: new Set([
      ...(targets.activeLineScopes ?? []).map((scope) => scope.lineId),
      ...(targets.inactiveLineExclusions ?? []).map((exclusion) => exclusion.lineId),
    ]),
    sourceDomains: new Set([
      ...targets.requiredSourceDomains.map((domain) => domain.id),
      ...optionalStringArray(targets.knownSourceDomains, "knownSourceDomains"),
    ]),
  };
}

export function validateTargets(targets) {
  if (!targets || typeof targets !== "object" || Array.isArray(targets)) {
    throw new Error("coverage targets must be an object");
  }
  if (![1, 2].includes(targets.schemaVersion)) {
    throw new Error("coverage targets schemaVersion must be 1 or 2");
  }
  if (targets.artifactKind !== "nationwide-datapack-coverage-targets") {
    throw new Error("coverage targets artifactKind must be nationwide-datapack-coverage-targets");
  }
  requiredString(targets.targetVersion, "targetVersion");
  if (!Array.isArray(targets.requiredSourceDomains) || targets.requiredSourceDomains.length === 0) {
    throw new Error("requiredSourceDomains must be a non-empty array");
  }
  optionalStringArray(targets.knownRegionIds, "knownRegionIds");
  optionalStringArray(targets.knownOperatorIds, "knownOperatorIds");
  optionalStringArray(targets.knownSourceDomains, "knownSourceDomains");
  const domainIds = new Set();
  for (const domain of targets.requiredSourceDomains) {
    const id = requiredString(domain.id, "requiredSourceDomains.id");
    if (domainIds.has(id)) {
      throw new Error(`duplicate source domain id: ${id}`);
    }
    domainIds.add(id);
    requiredString(domain.displayName, `${id}.displayName`);
    requiredStringArray(domain.requiredFields, `${id}.requiredFields`);
    if (targets.schemaVersion === 2 && !["LAUNCH_REQUIRED", "ENHANCEMENT"].includes(domain.releaseTier)) {
      throw new Error(`${id}.releaseTier must be LAUNCH_REQUIRED or ENHANCEMENT`);
    }
    const threshold = domain.blockingThreshold?.minimumOfficialFieldCoverageRatio ?? 1;
    if (typeof threshold !== "number" || threshold <= 0 || threshold > 1) {
      throw new Error(`${id}.blockingThreshold.minimumOfficialFieldCoverageRatio must be between 0 and 1`);
    }
    validateDomainEvidenceModel(domain, id);
  }
  if (
    targets.schemaVersion === 2 &&
    !targets.requiredSourceDomains.some(({ releaseTier }) => releaseTier === "LAUNCH_REQUIRED")
  ) {
    throw new Error("schemaVersion 2 targets must include at least one LAUNCH_REQUIRED domain");
  }
  if (!Array.isArray(targets.regions) || targets.regions.length === 0) {
    throw new Error("regions must be a non-empty array");
  }
  const regionIds = new Set();
  for (const region of targets.regions) {
    const id = requiredString(region.id, "regions.id");
    if (regionIds.has(id)) {
      throw new Error(`duplicate region id: ${id}`);
    }
    regionIds.add(id);
    requiredString(region.displayName, `${id}.displayName`);
    requiredStringArray(region.operatorIds, `${id}.operatorIds`);
  }
  if (targets.schemaVersion === 2) {
    validateV2ActiveAndRailScopes(targets, regionIds);
  }
}

function validateV2ActiveAndRailScopes(targets, regionIds) {
  if (!Array.isArray(targets.activeLineScopes) || targets.activeLineScopes.length === 0) {
    throw new Error("activeLineScopes must be a non-empty array");
  }
  const evidence = targets.activeLineScopeEvidence;
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    throw new Error("activeLineScopeEvidence must be an object");
  }
  if (evidence.serviceLifecycle !== "ACTIVE") {
    throw new Error("activeLineScopeEvidence.serviceLifecycle must be ACTIVE");
  }
  requiredString(evidence.effectiveFrom, "activeLineScopeEvidence.effectiveFrom");
  requiredString(evidence.verifiedAt, "activeLineScopeEvidence.verifiedAt");
  evidenceSourceId(evidence.evidenceRef, "activeLineScopeEvidence.evidenceRef");
  if (!Array.isArray(targets.evidenceSources)) {
    throw new Error("evidenceSources must be an array");
  }
  const evidenceSourceIds = new Set();
  for (const source of targets.evidenceSources) {
    const id = requiredString(source.id, "evidenceSources.id");
    if (evidenceSourceIds.has(id)) {
      throw new Error(`duplicate evidence source id: ${id}`);
    }
    evidenceSourceIds.add(id);
    requiredString(source.publisher, `${id}.publisher`);
    requiredString(source.title, `${id}.title`);
    requiredString(source.publishedAt, `${id}.publishedAt`);
    const url = requiredString(source.url, `${id}.url`);
    if (!url.startsWith("https://")) {
      throw new Error(`${id}.url must use https`);
    }
  }
  if (!Array.isArray(targets.inactiveLineExclusions)) {
    throw new Error("inactiveLineExclusions must be an array");
  }
  const inactiveLineIds = new Set();
  for (const exclusion of targets.inactiveLineExclusions) {
    const lineId = requiredString(exclusion.lineId, "inactiveLineExclusions.lineId");
    if (inactiveLineIds.has(lineId)) {
      throw new Error(`duplicate inactive line exclusion: ${lineId}`);
    }
    inactiveLineIds.add(lineId);
    if (exclusion.status !== "OUT_OF_ACTIVE_SCOPE") {
      throw new Error(`${lineId}.status must be OUT_OF_ACTIVE_SCOPE`);
    }
    if (!["SUSPENDED", "RETIRED"].includes(exclusion.serviceLifecycle)) {
      throw new Error(`${lineId}.serviceLifecycle must be SUSPENDED or RETIRED`);
    }
    requiredString(exclusion.effectiveFrom, `${lineId}.effectiveFrom`);
    requiredString(exclusion.verifiedAt, `${lineId}.verifiedAt`);
    requiredString(exclusion.reasonKo, `${lineId}.reasonKo`);
    const sourceId = evidenceSourceId(exclusion.evidenceRef, "inactiveLineExclusions.evidenceRef");
    if (!evidenceSourceIds.has(sourceId)) {
      throw new Error(`${lineId}.evidenceRef contains undefined evidence source: ${sourceId}`);
    }
  }
  const lineScopeKeys = new Set();
  for (const scope of targets.activeLineScopes) {
    const lineId = requiredString(scope.lineId, "activeLineScopes.lineId");
    const regionId = requiredString(scope.regionId, `${lineId}.regionId`);
    const operatorId = requiredString(scope.operatorId, `${lineId}.operatorId`);
    if (!regionIds.has(regionId)) {
      throw new Error(`${lineId}.regionId contains undefined region: ${regionId}`);
    }
    const key = `${regionId}:${operatorId}:${lineId}`;
    if (lineScopeKeys.has(key)) {
      throw new Error(`duplicate active line scope: ${key}`);
    }
    if (inactiveLineIds.has(lineId)) {
      throw new Error(`inactive line appears in activeLineScopes: ${lineId}`);
    }
    lineScopeKeys.add(key);
  }
  validateRailProductScope(targets.railProductScope, lineScopeKeys);
}

function validateRailProductScope(scope, activeLineScopeKeys) {
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) {
    throw new Error("railProductScope must be an object");
  }
  if (!Array.isArray(scope.routeMapAndRouting) || scope.routeMapAndRouting.length !== 2) {
    throw new Error("railProductScope.routeMapAndRouting must contain GTX-A and ITX-청춘 only");
  }
  const routeServices = new Map();
  for (const entry of scope.routeMapAndRouting) {
    const serviceId = requiredString(entry.serviceId, "railProductScope.routeMapAndRouting.serviceId");
    if (routeServices.has(serviceId)) throw new Error(`duplicate route rail service: ${serviceId}`);
    routeServices.set(serviceId, entry);
    const lineId = requiredString(entry.lineId, `${serviceId}.lineId`);
    if (![...activeLineScopeKeys].some((key) => key.endsWith(`:${lineId}`))) {
      throw new Error(`${serviceId}.lineId must be an active line scope`);
    }
  }
  const expected = {
    GTX_A: ["line-8604048b6430", "LOCAL", "ACTIVE_CAPITAL_LINE"],
    ITX_CHEONGCHUN: ["line-54a7b980b7c3", "EXPRESS", "SERVICE_PATTERN_ON_EXISTING_LINE"],
  };
  for (const [serviceId, [lineId, servicePattern, representation]] of Object.entries(expected)) {
    const entry = routeServices.get(serviceId);
    if (!entry || entry.lineId !== lineId || entry.servicePattern !== servicePattern
      || entry.representation !== representation) {
      throw new Error(`railProductScope route contract is invalid for ${serviceId}`);
    }
  }
  const itx = routeServices.get("ITX_CHEONGCHUN");
  const itxStates = itx.coverageStates;
  const allowedStates = new Set(["SUPPORTED", "EXPLICITLY_UNSUPPORTED_WITH_EVIDENCE", "MISSING"]);
  if (itx.operatingRoute !== "GYEONGCHUN_LINE_ONLY"
    || itx.legacyDaejeonData !== "REJECT"
    || itx.metropolitanRouteSearchCoverage !== "CANONICAL_OD_STATIONS_IN_CAPITAL_METROPOLITAN_NETWORK"
    || itx.coverageContract !== "tools/datapack/itx-cheongchun-coverage-contract.json"
    || !itxStates || ["station_line_membership", "route_graph_topology", "schedule_timetable"]
      .some((domain) => !allowedStates.has(itxStates[domain]))
    || itx.supportClaimAllowed !== Object.values(itxStates).every((state) => state === "SUPPORTED")) {
    throw new Error("ITX_CHEONGCHUN missing timetable must fail closed for route support claims");
  }
  const searchOnly = scope.trainSearchOnly;
  if (!searchOnly || searchOnly.routeMapProvided !== false || searchOnly.trackingIssue !== 2094) {
    throw new Error("railProductScope.trainSearchOnly contract is invalid");
  }
  const services = requiredStringArray(searchOnly.services, "railProductScope.trainSearchOnly.services");
  if (new Set(services).size !== services.length) {
    throw new Error("railProductScope.trainSearchOnly.services must not contain duplicates");
  }
  for (const serviceId of services) {
    if (routeServices.has(serviceId)) {
      throw new Error(`train-search-only service must not appear in route scope: ${serviceId}`);
    }
  }
}

function evidenceSourceId(value, label) {
  const evidenceRef = requiredString(value, label);
  const match = /^source:([a-z0-9][a-z0-9-]*)$/.exec(evidenceRef);
  if (!match) {
    throw new Error(`${label} must use source:<id>`);
  }
  return match[1];
}

export function validateInventory(inventory) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    throw new Error("source inventory must be an object");
  }
  if (inventory.schemaVersion !== 1) {
    throw new Error("source inventory schemaVersion must be 1");
  }
  if (!Array.isArray(inventory.sources) || inventory.sources.length === 0) {
    throw new Error("source inventory sources must be a non-empty array");
  }
  requiredString(inventory.retrievedAt, "inventory.retrievedAt");
}

export function normalizeSource(source, targetIndex) {
  const id = requiredString(source.id, "source.id");
  const coverage = inventoryCoverageScope(source);
  if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) {
    throw new Error(`${id}.coverageScope must be an object`);
  }
  const regionIds = requiredStringArray(coverage.regionIds, `${id}.coverageScope.regionIds`);
  const operatorIds = requiredStringArray(coverage.operatorIds, `${id}.coverageScope.operatorIds`);
  const sourceDomains = requiredStringArray(coverage.sourceDomains, `${id}.coverageScope.sourceDomains`);
  const lineIds = optionalStringArray(coverage.lineIds, `${id}.coverageScope.lineIds`);
  const fields = requiredStringArray(source.fieldsProvided ?? source.fields, `${id}.fieldsProvided`);
  // 소스 증거 범주 선언(#2138). 선언하지 않으면 undefined로 남아 기존 판정이 그대로 유지된다.
  if (source.evidenceCategory !== undefined) {
    const evidenceCategory = requiredString(source.evidenceCategory, `${id}.evidenceCategory`);
    if (!SOURCE_EVIDENCE_CATEGORIES.has(evidenceCategory)) {
      throw new Error(
        `${id}.evidenceCategory must be one of ${[...SOURCE_EVIDENCE_CATEGORIES].join(",")}: ${evidenceCategory}`,
      );
    }
    requiredString(source.evidenceCategoryReasonKo, `${id}.evidenceCategoryReasonKo`);
  } else if (source.evidenceCategoryReasonKo !== undefined) {
    throw new Error(`${id}.evidenceCategoryReasonKo requires evidenceCategory`);
  }
  validateKnownValues(regionIds, targetIndex.regionIds, `${id}.coverageScope.regionIds`, "region");
  validateKnownValues(operatorIds, targetIndex.operatorIds, `${id}.coverageScope.operatorIds`, "operator");
  validateKnownValues(sourceDomains, targetIndex.sourceDomains, `${id}.coverageScope.sourceDomains`, "source domain");
  if (targetIndex.lineIds.size > 0) {
    validateKnownValues(lineIds, targetIndex.lineIds, `${id}.coverageScope.lineIds`, "line");
  }
  return {
    id,
    regionIds,
    operatorIds,
    sourceDomains,
    lineIds,
    lineOperatorScopes: coverage.lineOperatorScopes,
    fields,
    coverageFields: inventoryCoverageFields(source),
    productDerivedFields: optionalStringArray(source.productDerivedFields, `${id}.productDerivedFields`),
    routeMapAdmissionEvidence: source.routeMapAdmissionEvidence,
    evidenceCategory: source.evidenceCategory,
  };
}

export function provenanceFieldIndex(provenance, candidateManifest, sources) {
  if (!provenance || typeof provenance !== "object" || Array.isArray(provenance)) {
    throw new Error("field provenance must be an object");
  }
  if (provenance.schemaVersion !== 1) {
    throw new Error("field provenance schemaVersion must be 1");
  }
  if (provenance.artifactKind !== "datapack-field-provenance") {
    throw new Error("field provenance artifactKind must be datapack-field-provenance");
  }
  const manifestSha256 = requiredString(provenance.manifestSha256, "field provenance manifestSha256");
  if (manifestSha256 !== candidateManifest.sha256) {
    throw new Error("field provenance manifestSha256 does not match --manifest");
  }
  if (!Array.isArray(provenance.packs) || provenance.packs.length === 0) {
    throw new Error("field provenance packs must be a non-empty array");
  }

  const officialFieldScopesByPack = new Map(
    [...candidateManifest.requiredPacks.keys()].map((identity) => [identity, new Set()]),
  );
  const sourcesById = new Map(sources.map((source) => [source.id, source]));
  const packs = [];
  const packIdentities = new Set();
  for (const pack of provenance.packs) {
    const id = requiredString(pack.id, "field provenance pack.id");
    const version = requiredString(pack.version, "field provenance pack.version");
    const sqliteSha256 = requiredString(pack.sqliteSha256, "field provenance pack.sqliteSha256");
    const artifactKind = requiredString(pack.artifactKind, "field provenance pack.artifactKind");
    const identity = `${id}@${version}`;
    if (packIdentities.has(identity)) {
      throw new Error(`duplicate field provenance pack: ${identity}`);
    }
    packIdentities.add(identity);
    const manifestPack = candidateManifest.requiredPacks.get(identity);
    if (!manifestPack) {
      continue;
    }
    if (artifactKind !== manifestPack.artifactKind) {
      throw new Error(`${identity} field provenance artifactKind does not match --manifest`);
    }
    if (artifactKind !== "production") {
      throw new Error(`${identity} active field provenance pack must be production`);
    }
    if (sqliteSha256 !== manifestPack.sqliteSha256) {
      throw new Error(`${identity} field provenance sqliteSha256 does not match --manifest`);
    }
    const officialFieldScopes = officialFieldScopesByPack.get(identity);
    packs.push({ id, version, artifactKind, sqliteSha256 });
    if (!Array.isArray(pack.records)) {
      throw new Error(`${id}@${version} field provenance records must be an array`);
    }
    for (const record of pack.records) {
      const normalizedRecord = validateProvenanceRecord(record, `${id}@${version}`);
      const admittedGeneratedRouteMap = isAdmittedGeneratedRouteMapGeometry(
        record,
        normalizedRecord,
        sourcesById.get(record.sourceId),
      );
      if (!["OFFICIAL", "FIELD_VERIFIED"].includes(record.derivationKind)
        && !admittedGeneratedRouteMap) {
        continue;
      }
      const sourceHasExplicitLines = (sourcesById.get(record.sourceId)?.lineIds.length ?? 0) > 0;
      const indexedLineIds = record.entityType === "source-field" && !sourceHasExplicitLines
        ? [""]
        : normalizedRecord.coverageScope.lineIds;
      for (const regionId of normalizedRecord.coverageScope.regionIds) {
        for (const operatorId of normalizedRecord.coverageScope.operatorIds) {
          for (const lineId of indexedLineIds) {
            for (const sourceDomain of normalizedRecord.coverageScope.sourceDomains) {
              officialFieldScopes.add(
                coverageKey(record.sourceId, regionId, operatorId, lineId, sourceDomain, record.field),
              );
              officialFieldScopes.add(
                coverageKey(record.sourceId, regionId, operatorId, "", sourceDomain, record.field),
              );
            }
          }
        }
      }
    }
  }

  return {
    officialFieldScopesByPack,
    candidate: {
      manifestSha256,
      packs,
    },
  };
}

export function admittedSeoulRouteMapCoverageFields(source) {
  if (source?.id !== SEOUL_PUBLIC_ROUTE_MAP_SOURCE_ID
    || !sameStrings(source.regionIds, ["capital"])
    || !sameStrings(source.operatorIds, SEOUL_ROUTE_MAP_SOURCE_OPERATOR_IDS)
    || !sameStrings(source.lineIds, SEOUL_PUBLIC_LINE_IDS)
    || !sameStrings(source.sourceDomains, ["route_map_positions"])
    || !sameStrings(source.fields, SEOUL_PUBLIC_PROVIDER_FIELDS)
    || !sameStrings(source.productDerivedFields, SEOUL_PUBLIC_ROUTE_MAP_FIELDS)) {
    return [];
  }
  const evidence = source.routeMapAdmissionEvidence;
  const admission = evidence?.currentLayoutAdmission;
  if (admission?.schemaVersion !== 2
    || admission.artifactKind !== "seoul-public-route-map-layout-admission"
    || admission.status !== "ADMITTED"
    || typeof admission.positionSnapshotId !== "string"
    || admission.positionSnapshotId.length === 0
    || !/^[a-f0-9]{64}$/u.test(admission.layoutArtifactSha256 ?? "")) {
    return [];
  }
  return ["route_map_position", "route_map_label_polygon"];
}

// 소속 매핑은 원본을 해석하는 근거이지 별도의 OCI 원본이 아니다.
export function isInventoryCoverageSource(source) {
  return source.rawSnapshotAdmission == null
    && !(source.datasetKind === "reviewed-admission-slice"
      && source.requiredForProductionPack === false
      && source.membershipAdmissionEvidence?.membershipSourceId === "molit-urban-rail-full-route");
}

export function inventoryCoverageScope(source) {
  const evidence = source.membershipCoverageEvidence;
  if (evidence === undefined) return source.coverageScope;
  const admission = source.admissionEvidence;
  if (source.id !== "molit-urban-rail-full-route"
    || admission?.sourceId !== source.id || admission.decision !== "APPROVED"
    || evidence.snapshotId !== admission.snapshotId || evidence.rawSha256 !== admission.rawSha256
    || !/^[a-f0-9]{64}$/u.test(evidence.rawSha256 ?? "")
    || !/^[a-f0-9]{64}$/u.test(evidence.normalizedObservationSha256 ?? "")
    || !Array.isArray(evidence.lineOperatorScopes) || evidence.lineOperatorScopes.length === 0) {
    throw new Error("MOLIT membership coverage binding mismatch");
  }
  const keys = new Set();
  for (const scope of evidence.lineOperatorScopes) {
    if (!scope || Object.keys(scope).sort((a, b) => a.localeCompare(b)).join(":") !== "lineId:operatorId:regionId"
      || [scope.regionId, scope.operatorId, scope.lineId].some((value) => typeof value !== "string" || value.length === 0)) {
      throw new Error("MOLIT membership coverage scope mismatch");
    }
    const key = `${scope.regionId}:${scope.operatorId}:${scope.lineId}`;
    if (keys.has(key)) throw new Error("MOLIT membership coverage scope duplicate");
    keys.add(key);
  }
  const values = (key) => [...new Set(evidence.lineOperatorScopes.map((scope) => scope[key]))].sort((a, b) => a.localeCompare(b));
  return { regionIds: values("regionId"), operatorIds: values("operatorId"), lineIds: values("lineId"),
    sourceDomains: ["station_line_membership"], lineOperatorScopes: evidence.lineOperatorScopes };
}

export function matchesInventoryLineOperatorScope(source, scope, { ignoreOperator = false } = {}) {
  return source.lineOperatorScopes === undefined || source.lineOperatorScopes.some((pair) =>
    pair.regionId === scope.regionId && (ignoreOperator || pair.operatorId === scope.operatorId)
    && (scope.lineId === "" || pair.lineId === scope.lineId));
}

export function inventoryCoverageFields(source) {
  const fields = requiredStringArray(source.fieldsProvided ?? source.fields, `${source.id}.fieldsProvided`);
  if (source.membershipCoverageEvidence !== undefined) {
    inventoryCoverageScope(source);
    if (!fields.includes("line_name") || !fields.includes("station_name")) {
      throw new Error("MOLIT membership coverage fields mismatch");
    }
    return [...new Set([...fields, "line"])];
  }
  const coverage = source.coverageScope;
  return [...fields, ...admittedSeoulRouteMapCoverageFields({
    id: source.id,
    regionIds: coverage?.regionIds,
    operatorIds: coverage?.operatorIds,
    lineIds: coverage?.lineIds,
    sourceDomains: coverage?.sourceDomains,
    fields,
    productDerivedFields: source.productDerivedFields,
    routeMapAdmissionEvidence: source.routeMapAdmissionEvidence,
  })];
}

function isAdmittedGeneratedRouteMapGeometry(record, normalizedRecord, source) {
  const admittedFields = admittedSeoulRouteMapCoverageFields(source);
  const evidence = source?.routeMapAdmissionEvidence;
  const admission = evidence?.currentLayoutAdmission;
  return record.derivationKind === "GENERATED"
    && record.entityType === "route_map_position"
    && admittedFields.includes(record.field)
    && normalizedRecord.coverageScope != null
    && record.sourceSnapshotId === admission?.positionSnapshotId
    && record.evidenceHash === admission?.layoutArtifactSha256
    && /^[a-f0-9]{64}$/u.test(record.providerRecordHash ?? "")
    && record.verifiedAt === evidence?.capturedAt;
}

export function coverageManifestIndex(manifest, manifestSha256) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("coverage manifest must be an object");
  }
  if (Object.hasOwn(manifest, "emergencyOverride")) {
    throw new Error("coverage manifest emergencyOverride is forbidden");
  }
  if (manifest.activePack === undefined) {
    throw new Error("coverage manifest activePack is required");
  }
  if (!Array.isArray(manifest.packs) || manifest.packs.length === 0) {
    throw new Error("coverage manifest packs must be a non-empty array");
  }
  const packsByIdentity = new Map();
  for (const pack of manifest.packs) {
    const identity = packIdentity(pack, "coverage manifest pack");
    if (packsByIdentity.has(identity)) {
      throw new Error(`duplicate coverage manifest pack: ${identity}`);
    }
    requiredString(pack.artifactKind, `${identity}.artifactKind`);
    requiredString(pack.sqliteSha256, `${identity}.sqliteSha256`);
    packsByIdentity.set(identity, pack);
  }

  const activePackIdentity = packIdentity(manifest.activePack, "coverage manifest activePack");
  if (!packsByIdentity.has(activePackIdentity)) {
    throw new Error(`coverage manifest active pack is missing: ${activePackIdentity}`);
  }
  const requiredPacks = new Map(
    [[activePackIdentity, packsByIdentity.get(activePackIdentity)]],
  );
  return { sha256: manifestSha256, requiredPacks };
}

function packIdentity(pack, label) {
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) {
    throw new Error(`${label} must be an object`);
  }
  return `${requiredString(pack.id, `${label}.id`)}@${requiredString(pack.version, `${label}.version`)}`;
}

function validateProvenanceRecord(record, label) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error(`${label} field provenance record must be an object`);
  }
  requiredString(record.entityType, `${label}.entityType`);
  requiredString(record.entityId, `${label}.entityId`);
  requiredString(record.field, `${label}.field`);
  requiredString(record.sourceId, `${label}.sourceId`);
  requiredString(record.verifiedAt, `${label}.verifiedAt`);
  const derivationKind = requiredString(record.derivationKind, `${label}.derivationKind`);
  if (!["OFFICIAL", "FIELD_VERIFIED", "MANUAL_OVERRIDE", "GENERATED", "FIXTURE"].includes(derivationKind)) {
    throw new Error(`${label}.derivationKind is invalid: ${derivationKind}`);
  }
  const requiresCoverageScope = ["OFFICIAL", "FIELD_VERIFIED"].includes(derivationKind);
  if (record.coverageScope == null && !requiresCoverageScope) {
    return { derivationKind, coverageScope: null };
  }
  if (!record.coverageScope || typeof record.coverageScope !== "object" || Array.isArray(record.coverageScope)) {
    throw new Error(`${label}.coverageScope must be an object for official field provenance`);
  }
  const operatorIds = requiredStringArray(record.coverageScope.operatorIds, `${label}.coverageScope.operatorIds`);
  const lineIds = record.coverageScope.lineIds === undefined
    ? [""]
    : requiredStringArray(record.coverageScope.lineIds, `${label}.coverageScope.lineIds`);
  if (record.coverageScope.lineIds !== undefined && (operatorIds.length !== 1 || lineIds.length !== 1)) {
    throw new Error(`${label} line-scoped field provenance must identify exactly one operator-line pair`);
  }
  return {
    derivationKind,
    coverageScope: {
      regionIds: requiredStringArray(record.coverageScope.regionIds, `${label}.coverageScope.regionIds`),
      operatorIds,
      lineIds,
      sourceDomains: requiredStringArray(record.coverageScope.sourceDomains, `${label}.coverageScope.sourceDomains`),
    },
  };
}
