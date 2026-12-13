const PUBLIC_API_ORIGINS = new Set([
  "https://api.odcloud.kr",
  "https://apis.data.go.kr",
  "https://openapi.kric.go.kr",
  "https://openapi.seoul.go.kr",
]);
// 아래 host는 공식 catalog 존재 판정 전용이다. HTTP endpoint를 fetch allowlist에 넣지 않는다.
const KNOWN_HTTP_PROVIDER_HOSTS = new Set([
  "swopenapi.seoul.go.kr",
  "openapi.seoul.go.kr:8088",
]);
const DATA_GO_ORGANIZATION_NAMES = new Map([
  ["korail", "한국철도공사"],
]);
// 노선명 별칭 사전: 공공데이터 카탈로그가 실제로 사용하는 발행 노선명(개별 지선·주관기관 명칭)으로 확장한다.
// data.go.kr 검색은 다단어를 AND로 처리해 0건을 양산하므로, 각 별칭을 단일 키워드 질의로 나눠 던지고
// 후처리(matchTermGroups)로 노선·도메인 term을 교차 검증한다.
const LINE_NAME_ALIASES = new Map([
  ["3호선", ["일산선"]],
  ["4호선", ["과천선", "안산선"]],
  ["김포골드라인", ["김포도시철도"]],
  ["동해선", ["부산동해선"]],
]);
// topology/positions 도메인의 실발행처(국가철도공단·국토교통부)를 built-in known-provider 후보로 배선한다.
// source-candidates.json의 해당 도메인 후보는 대부분 allowlist 밖 endpoint라 indexKnownProviderCandidates가
// 걸러내 knownProviderCandidateIds:[]가 되므로, 전국 단위 실발행처를 코드에 고정해 오탐(공식 미지원) 확정을 막는다.
export const BUILTIN_KNOWN_PROVIDER_CANDIDATES = Object.freeze({
  route_graph_topology: [{ id: "kric-nationwide-station-interval-distance" }],
  route_map_positions: [
    { id: "kric-nationwide-station-coordinates" },
    { id: "molit-nationwide-station-standard-data" },
  ],
});
const SOURCE_DOMAIN_SEARCH = Object.freeze({
  station_line_membership: {
    terms: ["역정보", "역명", "역코드", "노선정보", "역사정보"],
    fallback: "STATIC_LOCAL",
    userMessageKo: "공공기관 API에서 역·노선 정보를 제공하지 않습니다.",
  },
  route_graph_topology: {
    terms: ["역간거리", "이동거리", "소요시간", "운행시간", "구간정보", "거리표", "역위치", "좌표", "주소데이터"],
    organizations: ["국가철도공단"],
    fallback: "STATIC_LOCAL",
    userMessageKo: "공공기관 API에서 경로 거리·소요시간 정보를 제공하지 않습니다.",
  },
  accessibility_facilities: {
    terms: ["교통약자", "편의시설", "엘리베이터", "에스컬레이터", "휠체어리프트"],
    fallback: "PLANNED",
    userMessageKo: "공공기관 API에서 교통약자 시설 정보를 제공하지 않습니다.",
  },
  realtime_arrivals: {
    terms: ["실시간도착", "실시간열차", "열차위치", "도착정보", "실제일시"],
    fallback: "UNSUPPORTED_REGION",
    userMessageKo: "이 노선은 실시간 도착 정보를 아직 제공하지 않아요.",
  },
  schedule_timetable: {
    terms: ["열차시각표", "시간표", "운행일정", "도착예정", "출발예정"],
    fallback: "STATIC_LOCAL",
    userMessageKo: "공공기관 API에서 시간표 정보를 제공하지 않습니다.",
  },
  route_map_positions: {
    terms: ["노선도", "노선좌표", "역위치", "위도", "경도", "좌표", "주소데이터"],
    organizations: ["국가철도공단", "국토교통부"],
    fallback: "STATIC_LOCAL",
    userMessageKo: "공공기관 API에서 공식 노선도 좌표를 제공하지 않습니다.",
  },
});

export function buildNationwidePublicApiSearchPlan({
  targets,
  fixture,
  sourceCandidates,
  inventory,
  credentialEnv,
} = {}) {
  const pack = fixture?.packs?.[0];
  if (!pack || !Array.isArray(pack.operators) || !Array.isArray(pack.lines)) {
    throw new Error("nationwide fixture operators and lines are required");
  }
  const operators = new Map(pack.operators.map((operator) => [operator.id, requiredString(operator.nameKo, "operator.nameKo")]));
  const lines = new Map(pack.lines.map((line) => [line.id, requiredString(line.nameKo, "line.nameKo")]));
  const launchDomains = (targets?.requiredSourceDomains ?? [])
    .filter(({ releaseTier }) => releaseTier === "LAUNCH_REQUIRED");
  const domains = launchDomains.map(({ id }) => id);
  if (!Array.isArray(targets?.activeLineScopes) || domains.length === 0) {
    throw new Error("nationwide targets active scopes and launch domains are required");
  }
  // inventory를 주면 이미 admission된 requirement는 재크롤 대상에서 뺀다(생략하면 전량 감사 plan).
  const admitted = inventory === undefined
    ? new Set()
    : admittedRequirementKeys(targets, launchDomains, inventory);
  const knownProviderCandidatesByDomain = mergeBuiltinProviderCandidates(indexKnownProviderCandidates(sourceCandidates));
  const entries = targets.activeLineScopes.flatMap((scope) => domains
    .filter((sourceDomain) => !admitted.has(requirementKey(scope, sourceDomain)))
    .map((sourceDomain) => {
      const domain = SOURCE_DOMAIN_SEARCH[sourceDomain];
      if (!domain) throw new Error(`unsupported launch source domain: ${sourceDomain}`);
      const fixtureOperatorName = requiredString(operators.get(scope.operatorId), `operator ${scope.operatorId}`);
      const operatorName = DATA_GO_ORGANIZATION_NAMES.get(scope.operatorId) ?? fixtureOperatorName;
      const organizations = [...new Set([operatorName, ...(domain.organizations ?? [])])];
      const lineName = requiredString(lines.get(scope.lineId), `line ${scope.lineId}`);
      const lineTerms = lineSearchTerms(lineName);
      return {
        ...scope,
        sourceDomain,
        fallback: domain.fallback,
        userMessageKo: domain.userMessageKo,
        knownProviderCandidateIds: (knownProviderCandidatesByDomain.get(sourceDomain) ?? [])
          .filter((candidate) => candidateAppliesToScope(candidate.coverageScope, scope))
          .map(({ id }) => id),
        queries: [
          ...lineTerms.map((keyword) => publicApiSearchQuery({
            organizations,
            keyword,
            coverageScope: "LINE_EVIDENCE",
            matchTermGroups: [domain.terms, lineTerms],
            credentialEnv,
          })),
          ...domain.terms.map((keyword) => publicApiSearchQuery({
            organizations,
            keyword,
            coverageScope: "OPERATOR_DISCOVERY",
            matchTermGroups: [domain.terms],
            credentialEnv,
          })),
        ],
      };
    }));
  return {
    schemaVersion: 1,
    artifactKind: "nationwide-public-api-coverage-search-plan",
    targetVersion: requiredString(targets.targetVersion, "targets.targetVersion"),
    entries,
  };
}

// admission 판정 규칙은 게이트 report-coverage-gaps.mjs coveredField(strictLineScope=true,
// requireProvenance=false)·tally ledger build-nationwide-coverage-tally.mjs의 INVENTORY_ADMITTED와 같다.
// 빈 lineIds는 와일드카드가 아니다. 두 축이 어긋나지 않는지는 evidence 테스트가 tracked ledger와 대조한다.
// 입력 검증도 tally normalizeSource와 같은 수준(schemaVersion·빈 배열·미등록 id fail closed)으로 맞춘다 —
// 오타를 조용한 미매칭(=재크롤 과다)으로 흘리면 두 도구의 admitted 판정이 갈린 채로 진행된다.
function admittedRequirementKeys(targets, launchDomains, inventory) {
  if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) {
    throw new Error("source inventory must be an object");
  }
  if (inventory.schemaVersion !== 1) throw new Error("source inventory schemaVersion must be 1");
  if (!Array.isArray(inventory.sources) || inventory.sources.length === 0) {
    throw new Error("source inventory sources must be a non-empty array");
  }
  const targetIndex = coverageTargetIndex(targets);
  const sources = inventory.sources.filter((source) => source.rawSnapshotAdmission == null).map((source, index) => {
    const label = `source inventory sources[${index}]`;
    const coverage = source?.coverageScope;
    if (!coverage || typeof coverage !== "object" || Array.isArray(coverage)) {
      throw new Error(`${label}.coverageScope must be an object`);
    }
    const normalized = {
      regionIds: requiredIds(coverage.regionIds, `${label}.coverageScope.regionIds`),
      operatorIds: requiredIds(coverage.operatorIds, `${label}.coverageScope.operatorIds`),
      lineIds: optionalIds(coverage.lineIds, `${label}.coverageScope.lineIds`),
      sourceDomains: requiredIds(coverage.sourceDomains, `${label}.coverageScope.sourceDomains`),
      fields: requiredIds(source.fieldsProvided ?? source.fields, `${label}.fieldsProvided`),
    };
    validateKnownIds(normalized.regionIds, targetIndex.regionIds, `${label}.coverageScope.regionIds`, "region");
    validateKnownIds(normalized.operatorIds, targetIndex.operatorIds, `${label}.coverageScope.operatorIds`, "operator");
    validateKnownIds(normalized.lineIds, targetIndex.lineIds, `${label}.coverageScope.lineIds`, "line");
    validateKnownIds(
      normalized.sourceDomains,
      targetIndex.sourceDomains,
      `${label}.coverageScope.sourceDomains`,
      "source domain",
    );
    return normalized;
  });
  const admitted = new Set();
  for (const scope of targets.activeLineScopes) {
    for (const domain of launchDomains) {
      const requiredFields = requiredIds(domain.requiredFields, `${domain.id}.requiredFields`);
      const threshold = domain.blockingThreshold?.minimumOfficialFieldCoverageRatio ?? 1;
      const coveredFields = requiredFields.filter((field) => sources.some((source) => (
        source.regionIds.includes(scope.regionId)
        && source.operatorIds.includes(scope.operatorId)
        && source.lineIds.includes(scope.lineId)
        && source.sourceDomains.includes(domain.id)
        && source.fields.includes(field)
      ))).length;
      if (Number((coveredFields / requiredFields.length).toFixed(4)) >= threshold) {
        admitted.add(requirementKey(scope, domain.id));
      }
    }
  }
  return admitted;
}

// 게이트·tally의 coverageTargetIndex와 같은 known id 집합.
function coverageTargetIndex(targets) {
  if (!Array.isArray(targets.regions) || targets.regions.length === 0) {
    throw new Error("coverage targets regions must be a non-empty array");
  }
  return {
    regionIds: new Set([
      ...targets.regions.map((region) => region.id),
      ...optionalIds(targets.knownRegionIds, "targets.knownRegionIds"),
    ]),
    operatorIds: new Set([
      ...targets.regions.flatMap((region) => region.operatorIds ?? []),
      ...targets.activeLineScopes.map((scope) => scope.operatorId),
      ...optionalIds(targets.knownOperatorIds, "targets.knownOperatorIds"),
    ]),
    lineIds: new Set([
      ...targets.activeLineScopes.map((scope) => scope.lineId),
      ...(targets.inactiveLineExclusions ?? []).map((exclusion) => exclusion.lineId),
    ]),
    sourceDomains: new Set([
      ...targets.requiredSourceDomains.map((domain) => domain.id),
      ...optionalIds(targets.knownSourceDomains, "targets.knownSourceDomains"),
    ]),
  };
}

function validateKnownIds(values, knownValues, label, valueLabel) {
  for (const value of values) {
    if (!knownValues.has(value)) throw new Error(`${label} contains undefined ${valueLabel}: ${value}`);
  }
}

function requiredIds(value, label) {
  if (optionalIds(value, label).length === 0) throw new Error(`${label} must be a non-empty string array`);
  return value;
}

function optionalIds(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string" || id.trim() === "")) {
    throw new Error(`${label} must be a string array`);
  }
  return value;
}

function requirementKey({ regionId, operatorId, lineId }, sourceDomain) {
  return `${regionId}:${operatorId}:${lineId}:${sourceDomain}`;
}

function publicApiSearchQuery({ organizations, keyword, coverageScope, matchTermGroups, credentialEnv }) {
  return {
    providerId: "data-go-search",
    endpoint: "https://api.odcloud.kr/api/GetSearchDataList/v1/searchData",
    operation: "searchData",
    credentialEnv: requiredString(credentialEnv, "credentialEnv"),
    credentialParam: "Authorization",
    credentialPlacement: "header",
    method: "POST",
    format: "json",
    coverageScope,
    matchTermGroups,
    query: { page: 0, size: 10_000, dataType: ["API", "FILE"], organizations, keyword },
  };
}

function mergeBuiltinProviderCandidates(indexed) {
  for (const [domain, builtins] of Object.entries(BUILTIN_KNOWN_PROVIDER_CANDIDATES)) {
    const merged = [...builtins, ...(indexed.get(domain) ?? [])];
    indexed.set(domain, [...new Map(merged.map((candidate) => [candidate.id, candidate])).values()]
      .sort((a, b) => alphabeticalCompare(a.id, b.id)));
  }
  return indexed;
}

function lineSearchTerms(lineName) {
  const base = lineName.replace(/^(수도권|부산|대구|대전|광주)\s+/, "").replace(/\s+/g, "");
  if (base === "GTX-A") return ["GTXA"];
  const aliases = [base];
  if (!base.endsWith("선") && !base.endsWith("호선")) aliases.push(`${base}선`);
  if (base === "공항") aliases.push("공항철도");
  if (base === "의정부") aliases.push("의정부경전철");
  aliases.push(...(LINE_NAME_ALIASES.get(base) ?? []));
  return [...new Set(aliases)];
}

function indexKnownProviderCandidates(sourceCandidates) {
  const indexed = new Map();
  for (const [index, candidate] of (sourceCandidates?.candidates ?? []).entries()) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    if (candidate.rawSnapshotAdmission !== undefined) continue;
    const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
    const domain = typeof candidate.domain === "string" ? candidate.domain.trim() : "";
    const endpointValue = candidate.operation?.endpoint ?? candidate.requestUrl;
    if (!id || !domain || typeof endpointValue !== "string") continue;
    validateCoverageScope(candidate.coverageScope, `source candidates[${index}].coverageScope`, domain);
    let endpoint;
    try {
      endpoint = new URL(endpointValue);
    } catch {
      continue;
    }
    if (!isKnownProviderApiEndpoint(endpoint) || domain === "provider_discovery") continue;
    const candidates = indexed.get(domain) ?? [];
    candidates.push({ id, coverageScope: candidate.coverageScope });
    indexed.set(domain, candidates);
  }
  for (const [domain, candidates] of indexed) {
    indexed.set(domain, [...new Map(candidates.map((candidate) => [candidate.id, candidate])).values()]
      .sort((a, b) => alphabeticalCompare(a.id, b.id)));
  }
  return indexed;
}

function isKnownProviderApiEndpoint(endpoint) {
  return PUBLIC_API_ORIGINS.has(endpoint.origin)
    || (endpoint.protocol === "http:" && KNOWN_HTTP_PROVIDER_HOSTS.has(endpoint.host));
}

function validateCoverageScope(scope, label, candidateDomain) {
  if (scope === undefined) return;
  if (!scope || typeof scope !== "object" || Array.isArray(scope)) throw new Error(`${label} is invalid`);
  // sourceDomains는 source-inventory와 같은 coverageScope 형식을 쓰는 후보 문서를 받기 위한 허용 필드다.
  // 도메인 색인의 정본은 candidate.domain이며 이 필드는 scope 매칭에 쓰지 않는다 — 대신 두 값의 정합을
  // fail closed로 강제한다. 불일치를 허용하면 해당 도메인을 제공하지 않는 후보가 requirement를
  // KNOWN_PROVIDER_REQUIRES_LINE_VALIDATION으로 무기한 붙잡아 미해결로 남긴다.
  const allowedFields = new Set(["regionIds", "operatorIds", "lineIds", "sourceDomains"]);
  if (Object.keys(scope).some((field) => !allowedFields.has(field))) throw new Error(`${label} is invalid`);
  for (const field of allowedFields) {
    if (scope[field] !== undefined && (
      !Array.isArray(scope[field])
      || scope[field].length === 0
      || scope[field].some((id) => typeof id !== "string" || id.trim() === "")
      || new Set(scope[field]).size !== scope[field].length
    )) throw new Error(`${label}.${field} is invalid`);
  }
  if (scope.sourceDomains !== undefined && !scope.sourceDomains.includes(candidateDomain)) {
    throw new Error(`${label}.sourceDomains must include the candidate domain: ${candidateDomain}`);
  }
}

function candidateAppliesToScope(coverageScope, targetScope) {
  return coverageScope === undefined || [
    ["regionIds", "regionId"],
    ["operatorIds", "operatorId"],
    ["lineIds", "lineId"],
  ].every(([ids, id]) => coverageScope[ids] === undefined || coverageScope[ids].includes(targetScope[id]));
}

export function validatePlan(plan, allowedCredentialEnvs) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) throw new Error("search plan must be an object");
  if (plan.schemaVersion !== 1) throw new Error("search plan schemaVersion must be 1");
  if (plan.artifactKind !== "nationwide-public-api-coverage-search-plan") {
    throw new Error("search plan artifactKind is invalid");
  }
  requiredString(plan.targetVersion, "search plan targetVersion");
  if (!Array.isArray(plan.entries) || plan.entries.length === 0) {
    throw new Error("search plan entries must be a non-empty array");
  }
  for (const [index, entry] of plan.entries.entries()) {
    const label = `search plan entries[${index}]`;
    for (const field of ["regionId", "operatorId", "lineId", "sourceDomain", "fallback", "userMessageKo"]) {
      requiredString(entry[field], `${label}.${field}`);
    }
    if (entry.knownProviderCandidateIds !== undefined && (
      !Array.isArray(entry.knownProviderCandidateIds)
      || entry.knownProviderCandidateIds.some((id) => typeof id !== "string" || id.trim() === "")
      || new Set(entry.knownProviderCandidateIds).size !== entry.knownProviderCandidateIds.length
    )) {
      throw new Error(`${label}.knownProviderCandidateIds is invalid`);
    }
    if (!Array.isArray(entry.queries) || entry.queries.length === 0) throw new Error(`${label}.queries is required`);
    for (const [queryIndex, query] of entry.queries.entries()) {
      validateQuery(query, `${label}.queries[${queryIndex}]`, allowedCredentialEnvs);
    }
  }
}

function validateQuery(query, label, allowedCredentialEnvs) {
  const endpoint = new URL(requiredString(query.endpoint, `${label}.endpoint`));
  if (!PUBLIC_API_ORIGINS.has(endpoint.origin)) throw new Error(`${label} public API origin is not allowed`);
  if (endpoint.username || endpoint.password || endpoint.hash
    || [...endpoint.searchParams.keys()].some(isCredentialName)) {
    throw new Error(`${label}.endpoint must not contain credentials`);
  }
  requiredString(query.providerId, `${label}.providerId`);
  requiredString(query.operation, `${label}.operation`);
  if (!allowedCredentialEnvs.has(query.credentialEnv)) throw new Error(`${label}.credentialEnv is not allowed`);
  requiredString(query.credentialParam, `${label}.credentialParam`);
  if (query.credentialPlacement !== undefined && !new Set(["header", "query"]).has(query.credentialPlacement)) {
    throw new Error(`${label}.credentialPlacement is invalid`);
  }
  if (query.credentialPlacement === "header" && query.credentialParam !== "Authorization") {
    throw new Error(`${label}.credentialParam must be Authorization for header authentication`);
  }
  if (query.coverageScope !== undefined
    && !new Set(["LINE_EVIDENCE", "OPERATOR_DISCOVERY"]).has(query.coverageScope)) {
    throw new Error(`${label}.coverageScope is invalid`);
  }
  if (!new Set(["json", "xml"]).has(query.format)) throw new Error(`${label}.format is invalid`);
  if (query.format === "json" && query.method !== "POST") throw new Error(`${label}.json search must use POST`);
  if (query.format === "xml" && query.method !== undefined && query.method !== "GET") {
    throw new Error(`${label}.xml query must use GET`);
  }
  if (query.captureFields !== undefined && (
    query.format !== "xml" ||
    !Array.isArray(query.captureFields) ||
    query.captureFields.length === 0 ||
    query.captureFields.some((field) => typeof field !== "string" || !/^[A-Za-z_][A-Za-z0-9_.-]{0,39}$/.test(field))
  )) {
    throw new Error(`${label}.captureFields is invalid`);
  }
  if (query.matchAnyTerms !== undefined && (
    query.format !== "json" ||
    !Array.isArray(query.matchAnyTerms) ||
    query.matchAnyTerms.length === 0 ||
    query.matchAnyTerms.length > 20 ||
    query.matchAnyTerms.some((term) => typeof term !== "string" || term.trim() === "" || term.length > 80)
  )) {
    throw new Error(`${label}.matchAnyTerms is invalid`);
  }
  if (query.matchTermGroups !== undefined && (
    query.format !== "json" ||
    !Array.isArray(query.matchTermGroups) ||
    query.matchTermGroups.length === 0 ||
    query.matchTermGroups.length > 5 ||
    query.matchTermGroups.some((group) => (
      !Array.isArray(group) || group.length === 0 || group.length > 20 ||
      group.some((term) => typeof term !== "string" || term.trim() === "" || term.length > 80)
    ))
  )) {
    throw new Error(`${label}.matchTermGroups is invalid`);
  }
  if (!query.query || typeof query.query !== "object" || Array.isArray(query.query)) {
    throw new Error(`${label}.query must be an object`);
  }
  for (const [name, value] of Object.entries(query.query)) {
    if (isCredentialName(name)) throw new Error(`${label}.query must not contain credentials`);
    requiredString(String(value), `${label}.query.${name}`);
  }
}

function isCredentialName(name) {
  return new Set(["apikey", "apitoken", "credential", "key", "secret", "servicekey", "token"])
    .has(name.replace(/[^a-z]/gi, "").toLowerCase());
}

export function requiredString(value, label) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} is required`);
  return value;
}

export function alphabeticalCompare(left, right) {
  return left.localeCompare(right, "en");
}
