import {
  optionalPositiveIntCliArg,
  parseCliArgs,
} from "../../lib/cli-args.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  canonicalCurrentReleaseCandidateAccessibilityAuthorityJson,
} from "../build-current-release-candidate-accessibility-input.mjs";
import {
  canonicalJson,
  findMatchingPackSigningPublicKey,
  requiredSha256,
  requiredString,
  verifyRsaSha256Signature,
} from "./manifest-validation.mjs";

// authority는 파싱에서 후보 id와 무관하게 ENTRY/EXIT를 거부한다(#873, #866 PR-C). 팩 쪽 1:1 결속 대상에는 ENTRY/EXIT를
// 남긴다. 팩에 역 단위 ENTRY/EXIT 간선이 있으면 authority edgeCounts와 분모가 어긋나 coverage gap을 인정하지 않는다.
const SERVER_ROUTE_AUTHORITY_EDGE_TYPES = ["ENTRY", "EXIT", "IN_STATION_TRANSFER", "OUT_OF_STATION_TRANSFER"];
const COVERAGE_KINDS = ["transfer"];

export function stationLineNodeId(stationId, lineId) {
  return `${stationId}:${lineId}`;
}

export function edgePairKey(fromNodeId, toNodeId) {
  return `${fromNodeId}->${toNodeId}`;
}

export function coverageNodeId(nodeId) {
  const parts = String(nodeId ?? "").split(":");
  return parts.length === 2 && parts[0] && parts[1]
    ? stationLineNodeId(parts[0], parts[1])
    : nodeId;
}

export function sourceSupportsDomain(source, domain) {
  return source?.coverageScope?.sourceDomains?.includes(domain) === true;
}

export function sourceSupportsCoverageScope(source, regionId, operatorId, domain) {
  return sourceSupportsDomain(source, domain)
    && source.coverageScope.regionIds?.includes(regionId) === true
    && source.coverageScope.operatorIds?.includes(operatorId) === true;
}

export function isNonStepFreePathwayEdge(edge) {
  return (
    ["STAIR", "STAIRS", "ESCALATOR"].includes(String(edge.edge_type ?? "").toUpperCase()) ||
    edge.includes_stairs === 1 ||
    edge.requires_escalator === 1
  );
}

export function timestampSeconds(value) {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`invalid timestamp: ${value}`);
  }
  return Math.floor(parsed / 1000);
}

export function hasTable(database, tableName) {
  return Boolean(
    database
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
      .get(tableName),
  );
}

export function requiredProductionSha256(value, label) {
  const hash = requiredSha256(value, label);
  if (/^([0-9a-f])\1{63}$/.test(hash)) {
    throw new Error(`${label} is placeholder evidence`);
  }
}

export function packSignature(pack, manifestVersion) {
  if (pack.artifactKind === "production") {
    const canonical = productionSignaturePayload(pack);
    const signature = {
      algorithm: manifestVersion === 2 ? "rsa-sha256-pack-manifest-v2" : "rsa-sha256-pack-manifest-v1",
      value: pack.signature.value,
    };
    const matchedPublicKey = findMatchingPackSigningPublicKey(canonical, pack.signature.value);
    if (!matchedPublicKey) {
      return {
        algorithm: signature.algorithm,
        value: "",
        matchedPublicKey: null,
      };
    }
    return {
      ...signature,
      matchedPublicKey,
    };
  }
  return {
    algorithm: manifestVersion === 2 ? "sha256-pack-manifest-v2" : "sha256-pack-manifest-v1",
    value: sha256(Buffer.from(fixtureSignaturePayload(pack))),
    matchedPublicKey: null,
  };
}

function fixtureSignaturePayload(pack) {
  return `${pack.id}:${pack.version}:${pack.sha256}:${pack.sqliteSha256}:${pack.sizeBytes}`;
}

function productionSignaturePayload(pack) {
  return `${fixtureSignaturePayload(pack)}:${canonicalProductionPackUrl(pack.url)}`;
}

export function representativeRouteRegressionSignature(pack, matchedPublicKey = null) {
  if (pack.artifactKind === "production") {
    const signature = {
      algorithm: "rsa-sha256-route-regression-v1",
      value: pack.representativeRouteRegressionSignature.value,
    };
    const payload = representativeRouteRegressionSignaturePayload(pack);
    const verified = matchedPublicKey
      ? verifyRsaSha256Signature(matchedPublicKey, payload, pack.representativeRouteRegressionSignature.value)
      : Boolean(findMatchingPackSigningPublicKey(payload, pack.representativeRouteRegressionSignature.value));
    if (!verified) {
      return {
        algorithm: signature.algorithm,
        value: "",
      };
    }
    return signature;
  }
  return {
    algorithm: "sha256-route-regression-v1",
    value: sha256(Buffer.from(representativeRouteRegressionSignaturePayload(pack))),
  };
}

function representativeRouteRegressionSignaturePayload(pack) {
  const basePayload = `${fixtureSignaturePayload(pack)}:${representativeRouteRegressionPayload(pack.representativeRouteRegressions)}`;
  if (pack.artifactKind === "production") {
    return `${basePayload}:${canonicalProductionPackUrl(pack.url)}`;
  }
  return basePayload;
}

function representativeRouteRegressionPayload(routes) {
  return JSON.stringify(canonicalRepresentativeRouteRegressions(routes));
}

function canonicalRepresentativeRouteRegressions(routes) {
  return routes.map((route) => ({
    id: requiredString(route.id, "representativeRouteRegressions.id"),
    pattern: requiredString(route.pattern, "representativeRouteRegressions.pattern"),
    fromNodeId: requiredString(route.fromNodeId, "representativeRouteRegressions.fromNodeId"),
    toNodeId: requiredString(route.toNodeId, "representativeRouteRegressions.toNodeId"),
    requiredEdgeIds: route.requiredEdgeIds.map((edgeId) =>
      requiredString(edgeId, "representativeRouteRegressions.requiredEdgeIds"),
    ),
  }));
}

function canonicalProductionPackUrl(packUrl) {
  return new URL(packUrl).toString();
}

export function parseServerRouteCoverageEvidence(bytes) {
  let report;
  try {
    report = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new Error("server route coverage authority must be valid JSON");
  }
  if (Buffer.compare(Buffer.from(canonicalJson(report)), Buffer.from(bytes)) !== 0) {
    throw new Error("server route coverage authority must be canonical");
  }
  canonicalCurrentReleaseCandidateAccessibilityAuthorityJson(report);
  return report;
}

// #866 PR-B: 분모를 active pack의 비RIDE 간선에서 유도하고, authority edgeCounts와 정확히 같아야 한다.
// - pack의 비RIDE 간선은 authority 간선과 id·끝점·type·시간·거리가 1:1로 같고 모두 UNKNOWN이어야 한다.
// - coverage 필수 쌍(환승)은 모두 미검증이어야 하고, 각 쌍은 환승 authority 간선으로 뒷받침돼야 한다.
// - 환승(역 안·역 밖) 양끝 TRANSFER cell이 닫혀 있는지는 authority 파싱(parseServerRouteCoverageEvidence)이 확인한다.
// - #873: 경로는 승강장(역-노선)에서 시작해 승강장에서 끝나므로 ENTRY/EXIT는 coverage 필수 쌍이 아니다.
export function isAuthorizedServerRouteCoverageGap({
  pack,
  report,
  provenance,
  coverage,
  requiredPairs,
  edgeRows,
  unverifiedAccessibilityCoverageEdges,
}) {
  if (String(pack.version) !== "1" || pack.artifactKind !== "production"
    || report.candidate.candidateId !== provenance.candidateId || report.candidate.sourceSetSha256 !== provenance.sourceSetSha256
    || report.buildInput.buildSpecSha256 !== provenance.buildSpecSha256
    || report.buildInput.sourceFixtureSha256 !== provenance.sourceFixtureSha256
    || report.buildInput.candidateFixtureSha256 !== provenance.candidateFixtureSha256
    || report.authoritySha256 !== provenance.serverRouteCoverageAuthoritySha256
    || unverifiedAccessibilityCoverageEdges.length !== 0) {
    return false;
  }
  if (COVERAGE_KINDS.some((kind) => !coverage?.[kind] || !(requiredPairs?.[kind] instanceof Set)
    || coverage[kind].denominator !== requiredPairs[kind].size
    || coverage[kind].missingCount !== coverage[kind].denominator)) {
    return false;
  }
  const authorityRows = edgeRows.filter((edge) => SERVER_ROUTE_AUTHORITY_EDGE_TYPES.includes(edge.edge_type));
  const packCounts = { total: authorityRows.length };
  for (const edge of authorityRows) packCounts[edge.edge_type] = (packCounts[edge.edge_type] ?? 0) + 1;
  if (canonicalJson(packCounts) !== canonicalJson(report.edgeCounts)) {
    return false;
  }
  const rowsById = new Map();
  for (const edge of authorityRows) {
    if (rowsById.has(edge.id)) return false;
    rowsById.set(edge.id, edge);
  }
  if (rowsById.size !== report.edges.length) {
    return false;
  }
  const authorityPairs = { transfer: new Set() };
  for (const authorityEdge of report.edges) {
    const edge = rowsById.get(authorityEdge.edgeId);
    if (!edge
      || edge.from_node_id !== authorityEdge.fromNodeId
      || edge.to_node_id !== authorityEdge.toNodeId
      || edge.edge_type !== authorityEdge.edgeType
      || edge.duration_seconds !== authorityEdge.durationSeconds
      || edge.distance_meters !== authorityEdge.distanceMeters
      || edge.verification_status !== "UNKNOWN"
      || edge.stair_access_state !== "UNKNOWN"
      || edge.accessibility_status !== "UNKNOWN") {
      return false;
    }
    const fromNodeId = coverageNodeId(authorityEdge.fromNodeId);
    const toNodeId = coverageNodeId(authorityEdge.toNodeId);
    if (authorityEdge.edgeType !== "ENTRY" && authorityEdge.edgeType !== "EXIT") {
      authorityPairs.transfer.add(edgePairKey(fromNodeId, toNodeId));
      authorityPairs.transfer.add(edgePairKey(toNodeId, fromNodeId));
    }
  }
  return COVERAGE_KINDS.every((kind) => [...requiredPairs[kind]].every((pair) => authorityPairs[kind].has(pair)));
}

export function parseServerRouteCoverageProvenance(bytes) {
  let value;
  try { value = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch { throw new Error("server route coverage provenance must be valid JSON"); }
  const candidate = value?.candidateBuild;
  if (!candidate || typeof candidate.candidateId !== "string" || candidate.candidateId.length === 0
    || [
      candidate.sourceSnapshotSetHash,
      candidate.buildSpecSha256,
      candidate.sourceFixtureSha256,
      candidate.candidateFixtureSha256,
      candidate.serverRouteCoverageAuthoritySha256,
    ].some((hash) => !/^[a-f0-9]{64}$/.test(hash ?? ""))) {
    throw new Error("server route coverage provenance candidate is invalid");
  }
  return {
    candidateId: candidate.candidateId,
    sourceSetSha256: candidate.sourceSnapshotSetHash,
    buildSpecSha256: candidate.buildSpecSha256,
    sourceFixtureSha256: candidate.sourceFixtureSha256,
    candidateFixtureSha256: candidate.candidateFixtureSha256,
    serverRouteCoverageAuthoritySha256: candidate.serverRouteCoverageAuthoritySha256,
  };
}

export function assertServerRouteCoverageConsumed(value) {
  if (value && value.consumptionCount !== 1) {
    throw new Error("server route coverage authority was not consumed exactly once");
  }
}

const VALIDATE_DATAPACK_CLI_OPTIONS = Object.freeze({
  manifest: { type: "string" },
  root: { type: "string" },
  "require-production": { type: "boolean" },
  "releases-target": { type: "boolean" },
  "server-route-coverage-evidence": { type: "string" },
  "server-route-coverage-provenance": { type: "string" },
  "max-public-catalog-user-version": { type: "string" },
  "calendar-horizon-as-of": { type: "string" },
  "calendar-horizon-days": { type: "string" },
  "calendar-horizon-mode": { type: "string" },
  "semantic-mode": { type: "string" },
});

export function parseArgs(argv) {
  const { values } = parseCliArgs(argv, { options: VALIDATE_DATAPACK_CLI_OPTIONS });
  const args = { ...values };
  const evidence = args["server-route-coverage-evidence"];
  const provenance = args["server-route-coverage-provenance"];
  if ((evidence || provenance) && (!evidence || !provenance || args["require-production"] !== true)) {
    throw new Error("server route coverage evidence and provenance require --require-production");
  }
  return args;
}

export function requireArg(args, name) {
  if (!args[name]) {
    throw new Error(`--${name} is required`);
  }
  return args[name];
}

export function optionalPositiveIntegerArgument(value, label) {
  return optionalPositiveIntCliArg(value, label);
}
