#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";

import {
  buildMolitRailwayTransferMovementSnapshot,
  molitRailwayTransferMovementEditionFromSnapshotId,
  MOLIT_RAILWAY_TRANSFER_MOVEMENT_SOURCE_ID,
} from "./collect-molit-railway-transfer-movement.mjs";
import { validateKricProviderCodeCatalogIdentity } from "./build-molit-nationwide-fixture.mjs";
import { normalizeMolitProviderLineName } from "./lib/molit-svg-provider-identity.mjs";
import { loadSelectableAccessibilityArtifacts } from "./lib/accessibility-coverage-sqlite-reader.mjs";
import {
  ABSENCE_EVIDENCE_MODES,
  REGIONAL_ACCESSIBILITY_SNAPSHOTS,
  absenceEvidenceModeFor,
  compactSeoulDate,
  digest,
  isSha256Hex,
  normalizeStationName,
  validateClaim,
  validateSource,
} from "./lib/accessibility-coverage-claim-validation.mjs";

export { loadSelectableAccessibilityArtifacts };

const VIOLATION_KEYS = Object.freeze([
  "freshness",
  "license",
  "provenance",
  "snapshot",
  "absenceEvidence",
  "placeholder",
  "artifactIdentity",
]);

export function buildAccessibilitySourceCoverageReport({
  artifacts,
  inventory,
  snapshots,
  sourceSnapshotPolicies,
  evaluatedAt,
  molitTransferSnapshot,
  providerCodeCatalog,
}) {
  const evaluatedMillis = Date.parse(evaluatedAt);
  if (!Number.isFinite(evaluatedMillis)) throw new TypeError("evaluatedAt must be an ISO instant");
  if (!Array.isArray(artifacts) || !Array.isArray(inventory?.sources) || !Array.isArray(snapshots)
    || !Array.isArray(sourceSnapshotPolicies)) {
    throw new TypeError("artifacts, inventory.sources, snapshots, and sourceSnapshotPolicies must be arrays");
  }

  const violations = Object.fromEntries(VIOLATION_KEYS.map((key) => [key, []]));
  const sources = new Map(inventory.sources.map((source) => [source.id, source]));
  const snapshotsByIdentity = new Map(snapshots.map((snapshot) => [
    `${snapshot.sourceId}\0${snapshot.snapshotId}`,
    snapshot,
  ]));
  const policiesByIdentity = new Map(sourceSnapshotPolicies.map((snapshot) => [
    `${snapshot.sourceId}\0${snapshot.snapshotId}`,
    snapshot,
  ]));
  const artifactIds = new Set();
  const providerDomains = new Map();
  const validClaims = new Set();
  const referencedSourceIds = new Set(
    artifacts.flatMap((artifact) => artifact.claims ?? []).map((claim) => claim.sourceId).filter(Boolean),
  );

  for (const source of inventory.sources) {
    if (referencedSourceIds.has(source.id)) {
      validateSource(source, snapshotsByIdentity, policiesByIdentity, evaluatedMillis, violations);
    }
  }

  for (const artifact of artifacts) {
    if (artifactIds.has(artifact.artifactId)) {
      violations.artifactIdentity.push(`${artifact.artifactId}:DUPLICATE_ARTIFACT_ID`);
    }
    artifactIds.add(artifact.artifactId);
    if (!isSha256Hex(artifact.sqliteSha256)) {
      violations.artifactIdentity.push(`${artifact.artifactId}:SQLITE_SHA256_INVALID`);
    }
    for (const claim of artifact.claims ?? []) {
      if (validateClaim(artifact, claim, sources, snapshotsByIdentity, violations)) validClaims.add(claim);
      if (!claim.sourceId) continue;
      const key = `${claim.sourceId}\0${claim.domain}`;
      const entry = providerDomains.get(key) ?? {
        sourceId: claim.sourceId,
        domain: claim.domain,
        artifactIds: new Set(),
        claimCount: 0,
      };
      entry.artifactIds.add(artifact.artifactId);
      entry.claimCount += 1;
      providerDomains.set(key, entry);
    }
  }

  for (const values of Object.values(violations)) values.sort(compareStrings);
  const blockedSources = new Set(
    [violations.freshness, violations.license, violations.snapshot, violations.provenance]
      .flat()
      .filter((value) => value.split(":").length === 2)
      .map((value) => value.split(":", 1)[0]),
  );
  for (const claim of validClaims) {
    if (blockedSources.has(claim.sourceId)) validClaims.delete(claim);
  }
  const providerDomainMatrix = [...providerDomains.values()]
    .map((entry) => ({
      sourceId: entry.sourceId,
      domain: entry.domain,
      artifactIds: [...entry.artifactIds].sort(compareStrings),
      claimCount: entry.claimCount,
      status: !sources.has(entry.sourceId) || blockedSources.has(entry.sourceId) ? "BLOCKED" : "ADMITTED",
    }))
    .sort((left, right) => compareStrings(`${left.sourceId}\0${left.domain}`, `${right.sourceId}\0${right.domain}`));
  const artifactSummaries = artifacts
    .map((artifact) => ({
      artifactId: artifact.artifactId,
      sqliteSha256: artifact.sqliteSha256,
      searchableStationCount: new Set(artifact.searchableStationIds ?? []).size,
      claimCount: artifact.claims?.length ?? 0,
      ...(Array.isArray(artifact.stationLines) ? {
        stationLineCount: artifact.stationLines.length,
        operatorCount: new Set(artifact.stationLines.map(({ operatorId }) => operatorId)).size,
      } : {}),
    }))
    .sort((left, right) => compareStrings(left.artifactId, right.artifactId));

  if (Boolean(molitTransferSnapshot) !== Boolean(providerCodeCatalog)) {
    throw new TypeError("station domain gate inputs must be provided together");
  }
  const stationDomainSourceGate = molitTransferSnapshot && providerCodeCatalog
    ? buildStationDomainSourceGate({
        artifacts,
        validClaims,
        sources,
        snapshotsByIdentity,
        molitTransferSnapshot,
        providerCodeCatalog,
      })
    : undefined;

  return {
    schemaVersion: 1,
    artifactKind: "accessibility-source-coverage-report",
    evaluatedAt,
    artifacts: artifactSummaries,
    providerDomainMatrix,
    ...(stationDomainSourceGate ? { stationDomainSourceGate } : {}),
    violations,
    decision: Object.values(violations).every((values) => values.length === 0)
      && (!stationDomainSourceGate || stationDomainSourceGate.decision === "GO") ? "GO" : "NO_GO",
  };
}

export function buildStationDomainSourceGate({
  artifacts, validClaims, sources, snapshotsByIdentity, molitTransferSnapshot, providerCodeCatalog,
}) {
  if (artifacts.some((artifact) => !Array.isArray(artifact.stationLines) || artifact.stationLines.length === 0)) {
    throw new Error("station domain gate requires station-lines for every artifact");
  }
  const stationLines = artifacts.flatMap((artifact) => (artifact.stationLines ?? []).map((row) => ({
    ...row,
    artifactId: artifact.artifactId,
  })));
  if (stationLines.length === 0) throw new Error("station domain gate requires artifact station-lines");
  if (!Array.isArray(molitTransferSnapshot?.rows)
    || molitTransferSnapshot.rows.length !== molitTransferSnapshot.rowCount) {
    throw new Error("MOLIT transfer snapshot row count mismatch");
  }

  const evaluated = collectEvaluatedStationDomains(artifacts, validClaims, sources, snapshotsByIdentity);
  const matrix = buildStationDomainMatrix(artifacts, stationLines, evaluated);
  const transferTuplePartition = partitionMolitTransferTuples({
    artifacts,
    rows: molitTransferSnapshot.rows,
    providerCodeCatalog,
  });
  const partitionIsComplete = transferTuplePartition.summary.joinedRowCount
    + transferTuplePartition.summary.unmatchedRowCount
    + transferTuplePartition.summary.ambiguousRowCount === molitTransferSnapshot.rowCount;
  if (!partitionIsComplete) throw new Error("MOLIT transfer tuple row partition mismatch");
  const identity = Object.fromEntries([
    "sourceId", "snapshotId", "rawSha256", "gzipSha256", "metadataFileSha256",
    "sourceInventoryFileSha256", "sourceInventorySha256", "candidateBuildSpecSourceInventorySha256", "rowCount",
  ].map((key) => [key, molitTransferSnapshot[key]]));
  if (typeof identity.sourceId !== "string" || identity.sourceId === ""
    || typeof identity.snapshotId !== "string" || identity.snapshotId === ""
    || !Number.isInteger(identity.rowCount) || identity.rowCount < 0
    || ["rawSha256", "gzipSha256", "metadataFileSha256", "sourceInventoryFileSha256",
      "sourceInventorySha256", "candidateBuildSpecSourceInventorySha256"].some((key) => !isSha256Hex(identity[key]))) {
    throw new Error("MOLIT transfer snapshot identity is invalid");
  }
  transferTuplePartition.identity = identity;
  const decision = matrix.every(({ status }) => status === "ADMITTED")
    && transferTuplePartition.unmatched.length === 0
    && transferTuplePartition.ambiguous.length === 0 ? "GO" : "NO_GO";
  return { matrix, transferTuplePartition, decision };
}

function collectEvaluatedStationDomains(artifacts, validClaims, sources, snapshotsByIdentity) {
  const evaluated = new Map();
  for (const artifact of artifacts) {
    const stationLineByKey = new Map((artifact.stationLines ?? []).map((row) => [
      `${row.stationId}\0${row.lineId}`,
      row,
    ]));
    for (const claim of artifact.claims ?? []) {
      const domain = stationDomainForClaim(claim);
      const stationLine = domain && claim.lineId
        ? stationLineByKey.get(`${claim.stationId}\0${claim.lineId}`)
        : undefined;
      const source = sources.get(claim.sourceId);
      if (!stationLine || !validClaims.has(claim)
        || !sourceCoversStationDomain(
          source,
          stationLine,
          domain,
          snapshotsByIdentity.get(`${claim.sourceId}\0${claim.sourceSnapshotId}`),
        )) continue;
      const key = `${artifact.artifactId}\0${stationLine.operatorId}\0${domain}`;
      const entry = evaluated.get(key) ?? { stationLines: new Set(), sourceIds: new Set() };
      entry.stationLines.add(`${claim.stationId}\0${claim.lineId}`);
      entry.sourceIds.add(claim.sourceId);
      evaluated.set(key, entry);
    }
  }
  return evaluated;
}

function sourceCoversStationDomain(source, stationLine, domain, snapshot) {
  const sourceDomain = {
    FACILITY: "accessibility_facilities",
    EXIT: "indoor_movement_paths",
    TRANSFER: "indoor_movement_paths",
  }[domain];
  const scope = source?.coverageScope;
  return ABSENCE_EVIDENCE_MODES.has(absenceEvidenceModeFor(source, snapshot))
    && scope?.regionIds?.includes(stationLine.regionId)
    && scope?.operatorIds?.includes(stationLine.operatorId)
    && (!scope.lineIds || scope.lineIds.includes(stationLine.lineId))
    && scope?.sourceDomains?.includes(sourceDomain);
}

function buildStationDomainMatrix(artifacts, stationLines, evaluated) {
  const operators = new Map();
  const stationLineCountsByOperator = new Map();
  const artifactStationLineCounts = new Map();
  for (const { operatorId, operatorName } of stationLines) {
    if (operators.has(operatorId) && operators.get(operatorId) !== operatorName) {
      throw new Error(`operator identity mismatch: ${operatorId}`);
    }
    operators.set(operatorId, operatorName);
    stationLineCountsByOperator.set(operatorId, (stationLineCountsByOperator.get(operatorId) ?? 0) + 1);
  }
  for (const artifact of artifacts) {
    for (const { operatorId } of artifact.stationLines ?? []) {
      const key = `${artifact.artifactId}\0${operatorId}`;
      artifactStationLineCounts.set(key, (artifactStationLineCounts.get(key) ?? 0) + 1);
    }
  }
  return [...operators].flatMap(([operatorId, operatorName]) =>
    ["FACILITY", "EXIT", "TRANSFER"].map((domain) => buildStationDomainCell({
      artifacts,
      evaluated,
      stationLineCountsByOperator,
      artifactStationLineCounts,
      operatorId,
      operatorName,
      domain,
    })))
    .sort((left, right) => compareStrings(`${left.operatorId}\0${left.domain}`, `${right.operatorId}\0${right.domain}`));
}

function buildStationDomainCell({
  artifacts, evaluated, stationLineCountsByOperator, artifactStationLineCounts,
  operatorId, operatorName, domain,
}) {
  const stationLineCount = stationLineCountsByOperator.get(operatorId) ?? 0;
  const evaluatedKeys = new Set();
  const sourceIds = new Set();
  const artifactScopes = [];
  for (const artifact of artifacts) {
    const entry = evaluated.get(`${artifact.artifactId}\0${operatorId}\0${domain}`);
    const artifactStationLineCount = artifactStationLineCounts.get(`${artifact.artifactId}\0${operatorId}`) ?? 0;
    if (artifactStationLineCount === 0) continue;
    for (const stationLine of entry?.stationLines ?? []) {
      evaluatedKeys.add(`${artifact.artifactId}\0${stationLine}`);
    }
    for (const sourceId of entry?.sourceIds ?? []) sourceIds.add(sourceId);
    artifactScopes.push({
      artifactId: artifact.artifactId,
      stationLineCount: artifactStationLineCount,
      evaluatedStationLineCount: entry?.stationLines.size ?? 0,
      missingStationLineCount: artifactStationLineCount - (entry?.stationLines.size ?? 0),
    });
  }
  artifactScopes.sort((left, right) => compareStrings(left.artifactId, right.artifactId));
  const missingStationLineCount = stationLineCount - evaluatedKeys.size;
  const blockingReasons = [];
  if (sourceIds.size === 0) blockingReasons.push("NO_ADMITTED_SOURCE");
  if (missingStationLineCount > 0) blockingReasons.push("STATION_LINE_COVERAGE_INCOMPLETE");
  return {
    operatorId,
    operatorName,
    domain,
    stationLineCount,
    evaluatedStationLineCount: evaluatedKeys.size,
    missingStationLineCount,
    artifacts: artifactScopes,
    sourceIds: [...sourceIds].sort(compareStrings),
    blockingReasons,
    requiredEvidence: requiredEvidenceFor(domain),
    status: blockingReasons.length === 0 ? "ADMITTED" : "BLOCKED",
  };
}

export function partitionMolitTransferTuples({ artifacts, rows, providerCodeCatalog }) {
  if (!Array.isArray(rows) || !Array.isArray(providerCodeCatalog?.providerLines)) {
    throw new TypeError("MOLIT rows and provider code catalog are required");
  }
  const { canonical, artifactsByProviderLine } = indexCanonicalStationLines(artifacts);
  const tuples = groupMolitTransferTuples(rows);
  const partition = { joined: [], unmatched: [], ambiguous: [] };
  for (const [, tuple] of [...tuples].sort(([left], [right]) => compareStrings(left, right))) {
    const classified = classifyMolitTransferTuple({
      ...tuple,
      providerCodeCatalog,
      canonical,
      artifactsByProviderLine,
    });
    partition[classified.kind].push(classified.entry);
  }
  const sumRows = (entries) => entries.reduce((total, entry) => total + entry.rowCount, 0);
  return {
    summary: {
      rowCount: rows.length,
      tupleCount: tuples.size,
      joinedTupleCount: partition.joined.length,
      joinedRowCount: sumRows(partition.joined),
      unmatchedTupleCount: partition.unmatched.length,
      unmatchedRowCount: sumRows(partition.unmatched),
      ambiguousTupleCount: partition.ambiguous.length,
      ambiguousRowCount: sumRows(partition.ambiguous),
    },
    ...partition,
  };
}

function indexCanonicalStationLines(artifacts) {
  const canonical = new Map();
  const artifactsByProviderLine = new Map();
  for (const artifact of artifacts) {
    for (const stationLine of artifact.stationLines ?? []) {
      const providerLineKey = `${stationLine.operatorName}\0${normalizeMolitProviderLineName(stationLine.lineName)}`;
      const artifactIds = artifactsByProviderLine.get(providerLineKey) ?? new Set();
      artifactIds.add(artifact.artifactId);
      artifactsByProviderLine.set(providerLineKey, artifactIds);
      const entry = { ...stationLine, artifactId: artifact.artifactId };
      for (const name of [stationLine.stationName, ...(stationLine.stationAliases ?? [])]) {
        const nameKey = `${artifact.artifactId}\0${providerLineKey}\0${normalizeStationName(name)}`;
        const byIdentity = canonical.get(nameKey) ?? new Map();
        const identity = `${stationLine.operatorId}\0${stationLine.lineId}\0${stationLine.stationId}`;
        byIdentity.set(identity, entry);
        canonical.set(nameKey, byIdentity);
      }
    }
  }
  return { canonical, artifactsByProviderLine };
}

function groupMolitTransferTuples(rows) {
  const tuples = new Map();
  for (const row of rows) {
    const values = [row.RAIL_OPR_ISTT_CD, row.LN_NM, row.STIN_NM];
    if (values.some((value) => typeof value !== "string" || value.trim() === "")) {
      throw new Error("MOLIT transfer tuple identity is blank");
    }
    const key = values.join("\0");
    const tuple = tuples.get(key) ?? { row, rowCount: 0 };
    tuple.rowCount += 1;
    tuples.set(key, tuple);
  }
  return tuples;
}

function classifyMolitTransferTuple({
  row, rowCount, providerCodeCatalog, canonical, artifactsByProviderLine,
}) {
  const provider = parseMolitOperator(row.RAIL_OPR_ISTT_CD);
  const lineName = normalizeMolitProviderLineName(row.LN_NM);
  const providerLines = providerCodeCatalog.providerLines.filter((line) =>
    line.railOprIsttCd === provider.code && normalizeMolitProviderLineName(line.lineName) === lineName);
  const base = {
    providerOperatorCode: provider.code,
    providerOperatorName: provider.name,
    providerLineName: row.LN_NM,
    providerStationName: row.STIN_NM,
    rowCount,
  };
  if (providerLines.length === 0) {
    return { kind: "unmatched", entry: { ...base, reason: "PROVIDER_LINE_SCOPE_UNMAPPED" } };
  }
  if (providerLines.length > 1) {
    return { kind: "ambiguous", entry: { ...base, reason: "PROVIDER_LINE_SCOPE_AMBIGUOUS" } };
  }
  const [providerLine] = providerLines;
  if (provider.name !== providerLine.operatorName) {
    return {
      kind: "unmatched",
      entry: {
        ...base,
        reason: "PROVIDER_OPERATOR_IDENTITY_MISMATCH",
        catalogOperatorName: providerLine.operatorName,
      },
    };
  }
  const providerLineKey = `${providerLine.operatorName}\0${lineName}`;
  const artifactIds = [...(artifactsByProviderLine.get(providerLineKey) ?? [])].sort(compareStrings);
  if (artifactIds.length === 0) {
    return { kind: "unmatched", entry: { ...base, reason: "CANONICAL_LINE_SCOPE_UNMATCHED" } };
  }
  const matchesByArtifact = canonicalMatchesByArtifact({
    artifactIds,
    canonical,
    providerLineKey,
    stationName: row.STIN_NM,
  });
  const ambiguous = matchesByArtifact.filter(({ matches }) => matches.length > 1);
  const unmatched = matchesByArtifact.filter(({ matches }) => matches.length === 0);
  if (ambiguous.length > 0) {
    return {
      kind: "ambiguous",
      entry: {
        ...base,
        reason: "CANONICAL_STATION_AMBIGUOUS",
        candidates: ambiguous.flatMap(({ matches }) => matches),
      },
    };
  }
  if (unmatched.length > 0) {
    return {
      kind: "unmatched",
      entry: {
        ...base,
        reason: "CANONICAL_STATION_UNMATCHED",
        unmatchedArtifactIds: unmatched.map(({ artifactId }) => artifactId),
      },
    };
  }
  return {
    kind: "joined",
    entry: {
      ...base,
      mappings: matchesByArtifact.map(({ matches: [match] }) => {
        const mapping = { ...match };
        delete mapping.stationAliases;
        return mapping;
      }),
    },
  };
}

function canonicalMatchesByArtifact({ artifactIds, canonical, providerLineKey, stationName }) {
  return artifactIds.map((artifactId) => ({
    artifactId,
    matches: [...(canonical.get(
      `${artifactId}\0${providerLineKey}\0${normalizeStationName(stationName)}`,
    )?.values() ?? [])].sort((left, right) => compareStrings(
      `${left.operatorId}\0${left.lineId}\0${left.stationId}`,
      `${right.operatorId}\0${right.lineId}\0${right.stationId}`,
    )),
  }));
}

function stationDomainForClaim(claim) {
  if (["STATION_FACILITY_EVIDENCE", "FACILITY"].includes(claim.domain)) return "FACILITY";
  if (claim.domain === "STATION_EXIT") return "EXIT";
  if (claim.domain === "NETWORK_EDGE" && claim.facilityType === "OUT_OF_STATION_TRANSFER") return "TRANSFER";
  return undefined;
}

function requiredEvidenceFor(domain) {
  return {
    FACILITY: "OFFICIAL_EXHAUSTIVE_FACILITY_SNAPSHOT_OR_EXPLICIT_ZERO",
    EXIT: "OFFICIAL_EXHAUSTIVE_EXIT_PATH_SNAPSHOT_OR_EXPLICIT_ZERO",
    TRANSFER: "OFFICIAL_TRANSFER_TOPOLOGY_AND_ACCESSIBILITY_SNAPSHOT",
  }[domain];
}

function parseMolitOperator(value) {
  const match = /^([A-Z0-9]+)\(([^()]+)\)$/.exec(value);
  if (!match) throw new Error(`MOLIT provider operator identity is invalid: ${value}`);
  return { code: match[1], name: match[2].trim() };
}

const SNAPSHOT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]*$/u;

function snapshotIdentity(snapshot) {
  // 지역 원천 snapshot 파일에는 id가 없다. 등록 도구와 같은 규칙(내용 hash + 관측일)으로 유도해야
  // inventory·policy의 snapshot id가 이 파일 내용에 결속된다.
  return snapshot.snapshotId ?? (REGIONAL_ACCESSIBILITY_SNAPSHOTS.has(snapshot.artifactKind)
    ? `${snapshot.sourceId}-${digest(JSON.stringify(snapshot))}-${compactSeoulDate(snapshot.capturedAt)}`
    : undefined);
}

export async function loadAccessibilityAdmissionSnapshots({
  sources, referencedSourceIds, repositoryRoot, referencedSnapshots = [],
}) {
  const loaded = await Promise.all(sources.filter(({ id }) => referencedSourceIds.has(id)).map(async (source) => {
    const reference = source.accessibilityAdmissionEvidence?.snapshotPath
      ? source.accessibilityAdmissionEvidence
      : source.registrationEvidence?.snapshotId && source.registrationEvidence?.snapshotFileSha256
        ? {
            snapshotId: source.registrationEvidence.snapshotId,
            snapshotPath: `tools/datapack/sources/${source.registrationEvidence.snapshotId}.json`,
            snapshotFileSha256: source.registrationEvidence.snapshotFileSha256,
          }
        : undefined;
    if (!reference) return { sourceId: source.id };
    const bytes = await readFile(path.resolve(repositoryRoot, reference.snapshotPath));
    const snapshot = JSON.parse(bytes);
    const regionalSnapshotId = snapshot.snapshotId === undefined && REGIONAL_ACCESSIBILITY_SNAPSHOTS.has(snapshot.artifactKind)
      ? snapshotIdentity(snapshot)
      : undefined;
    return {
      ...snapshot,
      ...(regionalSnapshotId ? { snapshotId: regionalSnapshotId } : {}),
      sourceId: snapshot.sourceId,
      snapshotPath: reference.snapshotPath,
      snapshotFileSha256: digest(bytes),
    };
  }));
  const byIdentity = new Map(loaded.filter(({ snapshotId }) => snapshotId)
    .map((snapshot) => [`${snapshot.sourceId}\0${snapshot.snapshotId}`, snapshot]));
  const sourceIds = new Set(sources.map(({ id }) => id));
  // 팩의 claim이 현재 승인 head가 아닌 잠긴 과거 snapshot을 인용할 수 있다(서울 승강기 이전 probe 행 등).
  // 그 파일은 같은 source의 저장소 snapshot 경로에만 있고, 파일 내용의 snapshotId가 claim과 정확히 같을 때만 쓴다.
  for (const { sourceId, snapshotId } of referencedSnapshots) {
    const key = `${sourceId}\0${snapshotId}`;
    if (byIdentity.has(key) || !sourceIds.has(sourceId) || !SNAPSHOT_ID_PATTERN.test(snapshotId ?? "")) continue;
    const relative = `tools/datapack/sources/${snapshotId}.json`;
    let bytes;
    try {
      bytes = await readFile(path.resolve(repositoryRoot, relative));
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
    const snapshot = JSON.parse(bytes);
    if (snapshot.sourceId !== sourceId) continue;
    const regionalSnapshotId = snapshot.snapshotId === undefined && REGIONAL_ACCESSIBILITY_SNAPSHOTS.has(snapshot.artifactKind)
      ? snapshotIdentity(snapshot)
      : undefined;
    if ((snapshot.snapshotId ?? regionalSnapshotId) !== snapshotId) continue;
    const entry = {
      ...snapshot,
      ...(regionalSnapshotId ? { snapshotId: regionalSnapshotId } : {}),
      sourceId: snapshot.sourceId,
      snapshotPath: relative,
      snapshotFileSha256: digest(bytes),
    };
    byIdentity.set(key, entry);
    loaded.push(entry);
  }
  return loaded;
}

export async function loadMolitTransferSnapshot({
  metadataPath, inventory, inventoryBytes, candidateBuildSpec, repositoryRoot, evaluatedAt,
}) {
  const source = inventory?.sources?.find(({ id }) => id === MOLIT_RAILWAY_TRANSFER_MOVEMENT_SOURCE_ID);
  const admission = source?.rawSnapshotAdmission;
  const expectedMetadataPath = path.resolve(repositoryRoot, admission?.metadataPath ?? "");
  if (admission?.status !== "LOCKED"
    || !expectedMetadataPath.endsWith(".csv.gz.json")
    || path.resolve(metadataPath) !== expectedMetadataPath) {
    throw new Error("MOLIT transfer metadata path is not inventory-bound");
  }
  const [metadataBytes, gzipBytes] = await Promise.all([
    readFile(expectedMetadataPath),
    readFile(expectedMetadataPath.replace(/\.json$/, "")),
  ]);
  const metadataFileSha256 = digest(metadataBytes);
  const sourceInventoryFileSha256 = digest(inventoryBytes);
  const sourceInventorySha256 = digest(JSON.stringify(inventory));
  const metadata = JSON.parse(metadataBytes);
  if (metadataFileSha256 !== admission.metadataFileSha256
    || digest(gzipBytes) !== admission.gzipSha256
    || metadata.sourceId !== source.id
    || metadata.snapshotId !== admission.snapshotId
    || metadata.gzipSha256 !== admission.gzipSha256
    || metadata.rawSha256 !== admission.rawSha256
    || metadata.rowCount !== admission.rowCount
    || candidateBuildSpec?.sourceInventorySha256 !== sourceInventorySha256) {
    throw new Error("MOLIT transfer snapshot binding mismatch");
  }
  const evaluatedMillis = Date.parse(evaluatedAt);
  const capturedMillis = Date.parse(metadata.capturedAt);
  const observedMillis = Date.parse(metadata.observedAt);
  const freshUntilMillis = Date.parse(metadata.freshUntil);
  if (![evaluatedMillis, capturedMillis, observedMillis, freshUntilMillis].every(Number.isFinite)) {
    throw new TypeError("MOLIT transfer snapshot freshness is invalid");
  }
  if (capturedMillis > evaluatedMillis || observedMillis > evaluatedMillis) {
    throw new Error("MOLIT transfer snapshot is future-dated");
  }
  if (freshUntilMillis <= evaluatedMillis) throw new Error("MOLIT transfer snapshot is stale");
  const rebuilt = buildMolitRailwayTransferMovementSnapshot({
    bytes: gunzipWithLimit(gzipBytes, {
      maxOutputLength: 128 * 1024 * 1024,
      label: `${MOLIT_RAILWAY_TRANSFER_MOVEMENT_SOURCE_ID} snapshot`,
    }),
    capturedAt: metadata.capturedAt,
    editionDate: molitRailwayTransferMovementEditionFromSnapshotId(admission.snapshotId),
    freshnessPolicy: JSON.parse(await readFile(path.resolve(repositoryRoot, "release/product-gates/datapack-freshness-sla.json"), "utf8")),
    expectedRowCount: admission.rowCount,
    expectedRawSha256: admission.rawSha256,
  });
  const rows = rebuilt.rows;
  const rebuiltMetadata = { ...rebuilt };
  delete rebuiltMetadata.gzipBytes;
  delete rebuiltMetadata.rows;
  delete rebuiltMetadata.gzipSha256;
  const logicalMetadata = { ...metadata };
  delete logicalMetadata.gzipSha256;
  if (canonicalJson({ ...rebuiltMetadata, gzipPath: metadata.gzipPath }) !== canonicalJson(logicalMetadata)) {
    throw new Error("MOLIT transfer logical metadata mismatch");
  }
  return {
    ...metadata,
    metadataFileSha256,
    sourceInventoryFileSha256,
    sourceInventorySha256,
    candidateBuildSpecSourceInventorySha256: candidateBuildSpec.sourceInventorySha256,
    rows,
  };
}

function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function canonicalJson(value) {
  return JSON.stringify(value, (_key, inner) => inner && typeof inner === "object" && !Array.isArray(inner)
    ? Object.fromEntries(Object.entries(inner).sort(([left], [right]) => compareStrings(left, right)))
    : inner);
}

async function main(argv) {
  const args = parseArgs(argv);
  for (const name of ["manifest", "bundled-index", "inventory", "source-snapshots", "evaluation-at", "output"]) {
    if (!args[name]) throw new Error(`missing --${name}`);
  }
  if (args["station-domain-gate"] !== undefined && args["station-domain-gate"] !== "true") {
    throw new Error("--station-domain-gate must be true");
  }
  const gateEnabled = args["station-domain-gate"] === "true";
  if (gateEnabled && ["molit-transfer-metadata", "kric-provider-code-catalog", "candidate-build-spec"]
    .some((name) => !args[name])) {
    throw new Error("station domain gate inputs are required");
  }
  if (args["expected-station-domain-decision"]
    && (!gateEnabled || !new Set(["GO", "NO_GO"]).has(args["expected-station-domain-decision"]))) {
    throw new Error("--expected-station-domain-decision requires the gate and must be GO or NO_GO");
  }
  const inventoryBytes = await readFile(args.inventory);
  const [manifest, bundledIndex, sourceSnapshotPolicies] = await Promise.all([
    readJson(args.manifest),
    readJson(args["bundled-index"]),
    readJson(args["source-snapshots"]),
  ]);
  const inventory = JSON.parse(inventoryBytes);
  const artifacts = await loadSelectableAccessibilityArtifacts({
    manifest,
    manifestRoot: args["manifest-root"] ?? manifestAssetRoot(args.manifest),
    bundledIndex,
    bundledRoot: args["bundled-root"] ?? packAssetRoot(args["bundled-index"]),
  });
  const referencedSourceIds = new Set(
    artifacts.flatMap(({ claims }) => claims).map(({ sourceId }) => sourceId).filter(Boolean),
  );
  const referencedSnapshots = [...new Map(artifacts.flatMap(({ claims }) => claims ?? [])
    .filter(({ sourceId, sourceSnapshotId }) => sourceId && sourceSnapshotId)
    .map(({ sourceId, sourceSnapshotId }) => [`${sourceId}\0${sourceSnapshotId}`, { sourceId, snapshotId: sourceSnapshotId }])).values()];
  const snapshots = await loadAccessibilityAdmissionSnapshots({
    sources: inventory.sources,
    referencedSourceIds,
    referencedSnapshots,
    repositoryRoot: path.resolve(path.dirname(args.inventory), "../.."),
  });
  let molitTransferSnapshot;
  let providerCodeCatalog;
  if (gateEnabled) {
    [providerCodeCatalog, molitTransferSnapshot] = await Promise.all([
      readJson(args["kric-provider-code-catalog"]),
      loadMolitTransferSnapshot({
        metadataPath: args["molit-transfer-metadata"],
        inventory,
        inventoryBytes,
        candidateBuildSpec: await readJson(args["candidate-build-spec"]),
        repositoryRoot: path.resolve(path.dirname(args.inventory), "../.."),
        evaluatedAt: args["evaluation-at"],
      }),
    ]);
    validateKricProviderCodeCatalogIdentity(providerCodeCatalog);
  }
  const report = buildAccessibilitySourceCoverageReport({
    artifacts,
    inventory,
    snapshots,
    sourceSnapshotPolicies,
    evaluatedAt: args["evaluation-at"],
    molitTransferSnapshot,
    providerCodeCatalog,
  });
  await mkdir(path.dirname(args.output), { recursive: true });
  await writeFile(args.output, `${JSON.stringify(report, null, 2)}\n`);
  if (args["expected-station-domain-decision"]
    ? Object.values(report.violations).some((values) => values.length > 0)
      || report.stationDomainSourceGate.decision !== args["expected-station-domain-decision"]
    : report.decision !== "GO") process.exitCode = 1;
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 2) {
    const name = argv[index];
    if (!name?.startsWith("--") || argv[index + 1] === undefined) throw new Error("invalid arguments");
    args[name.slice(2)] = argv[index + 1];
  }
  return args;
}

async function readJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

function packAssetRoot(indexPath) {
  return path.resolve(path.dirname(indexPath), "../..");
}

export function manifestAssetRoot(manifestPath) {
  return path.dirname(manifestPath);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
