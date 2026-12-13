import { DatabaseSync } from "node:sqlite";

import { requiredUtcInstant } from "./utc-instant.mjs";

const CATALOG_VERSION = 19;
const ROUTE_SERVICE_ARTIFACT_EVIDENCE_COLUMNS = `
  service_class TEXT NOT NULL PRIMARY KEY,
  timetable_artifact_id TEXT NOT NULL,
  timetable_artifact_sha256 TEXT NOT NULL,
  canonical_pack_id TEXT NOT NULL,
  canonical_pack_sha256 TEXT NOT NULL,
  canonical_pack_sqlite_sha256 TEXT NOT NULL,
  admission_status TEXT NOT NULL,
  admission_eligible INTEGER NOT NULL,
  fresh_until TEXT,
  source_issue INTEGER NOT NULL,
  CHECK (service_class = 'ITX_CHEONGCHUN'),
  CHECK (length(timetable_artifact_sha256) = 64 AND timetable_artifact_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (length(canonical_pack_id) > 0),
  CHECK (length(canonical_pack_sha256) = 64 AND canonical_pack_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (length(canonical_pack_sqlite_sha256) = 64 AND canonical_pack_sqlite_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (admission_status = 'ADMITTED'),
  CHECK (admission_eligible = 1),
  CHECK (fresh_until IS NOT NULL),
  CHECK (source_issue IN (2116, 2135))
`;
const ROUTE_SERVICE_STATION_CATALOG_EVIDENCE_COLUMNS = `
  service_class TEXT NOT NULL PRIMARY KEY,
  station_catalog_artifact_kind TEXT NOT NULL,
  station_catalog_manifest_version INTEGER NOT NULL,
  station_catalog_pack_id TEXT NOT NULL,
  station_catalog_station_set_sha256 TEXT NOT NULL,
  station_catalog_payload_sha256 TEXT NOT NULL,
  station_catalog_manifest_sha256 TEXT NOT NULL,
  admission_status TEXT NOT NULL,
  admission_eligible INTEGER NOT NULL,
  fresh_until TEXT NOT NULL,
  source_issue INTEGER NOT NULL,
  CHECK (service_class = 'ITX_CHEONGCHUN'),
  CHECK (station_catalog_artifact_kind = 'station-catalog-pack'),
  CHECK (station_catalog_manifest_version = 1),
  CHECK (length(station_catalog_pack_id) > 0),
  CHECK (length(station_catalog_station_set_sha256) = 64 AND station_catalog_station_set_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (length(station_catalog_payload_sha256) = 64 AND station_catalog_payload_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (length(station_catalog_manifest_sha256) = 64 AND station_catalog_manifest_sha256 NOT GLOB '*[^0-9a-f]*'),
  CHECK (admission_status = 'ADMITTED'),
  CHECK (admission_eligible = 1),
  CHECK (fresh_until IS NOT NULL),
  CHECK (source_issue = 2649)
`;
const ROUTE_SERVICE_ARTIFACT_EVIDENCE_LAYOUT = Object.freeze([
  ["service_class", "TEXT", 1, 1], ["timetable_artifact_id", "TEXT", 1, 0],
  ["timetable_artifact_sha256", "TEXT", 1, 0], ["canonical_pack_id", "TEXT", 1, 0],
  ["canonical_pack_sha256", "TEXT", 1, 0], ["canonical_pack_sqlite_sha256", "TEXT", 1, 0],
  ["admission_status", "TEXT", 1, 0], ["admission_eligible", "INTEGER", 1, 0],
  ["fresh_until", "TEXT", 0, 0], ["source_issue", "INTEGER", 1, 0],
]);
const ROUTE_SERVICE_STATION_CATALOG_EVIDENCE_LAYOUT = Object.freeze([
  ["service_class", "TEXT", 1, 1], ["station_catalog_artifact_kind", "TEXT", 1, 0],
  ["station_catalog_manifest_version", "INTEGER", 1, 0], ["station_catalog_pack_id", "TEXT", 1, 0],
  ["station_catalog_station_set_sha256", "TEXT", 1, 0], ["station_catalog_payload_sha256", "TEXT", 1, 0],
  ["station_catalog_manifest_sha256", "TEXT", 1, 0], ["admission_status", "TEXT", 1, 0],
  ["admission_eligible", "INTEGER", 1, 0], ["fresh_until", "TEXT", 1, 0],
  ["source_issue", "INTEGER", 1, 0],
]);
const ROUTE_SERVICE_V18_MIXED_EVIDENCE_LAYOUT = Object.freeze([
  ["service_class", "TEXT", 1, 1], ["timetable_artifact_id", "TEXT", 1, 0],
  ["timetable_artifact_sha256", "TEXT", 1, 0], ["station_catalog_artifact_kind", "TEXT", 1, 0],
  ["station_catalog_manifest_version", "INTEGER", 1, 0], ["station_catalog_pack_id", "TEXT", 1, 0],
  ["station_catalog_station_set_sha256", "TEXT", 1, 0], ["station_catalog_payload_sha256", "TEXT", 1, 0],
  ["station_catalog_manifest_sha256", "TEXT", 1, 0], ["admission_status", "TEXT", 1, 0],
  ["admission_eligible", "INTEGER", 1, 0], ["fresh_until", "TEXT", 0, 0],
  ["source_issue", "INTEGER", 1, 0],
]);

export function hasExactKeys(value, keys) {
  return value != null
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).sort((left, right) => left.localeCompare(right)).join(",")
      === [...keys].sort((left, right) => left.localeCompare(right)).join(",");
}

export function stationCatalogIdentity(value, label) {
  const keys = ["artifactKind", "manifestVersion", "catalogPackId", "stationSetSha256", "payloadSha256", "manifestSha256"];
  if (value == null
    || Object.keys(value).sort((left, right) => left.localeCompare(right)).join(",")
      !== [...keys].sort((left, right) => left.localeCompare(right)).join(",")
    || value.artifactKind !== "station-catalog-pack"
    || value.manifestVersion !== 1
    || typeof value.catalogPackId !== "string" || value.catalogPackId.length === 0
    || ![value.stationSetSha256, value.payloadSha256, value.manifestSha256]
      .every((digest) => /^[a-f0-9]{64}$/.test(digest ?? ""))) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

export function topologyInputPackIdentity(value, label) {
  const keys = ["id", "sha256", "sqliteSha256", "byteSize"];
  if (!hasExactKeys(value, keys)
    || value.id !== "capital"
    || ![value.sha256, value.sqliteSha256]
      .every((digest) => /^[a-f0-9]{64}$/.test(digest ?? ""))
    || !Number.isSafeInteger(value.byteSize)
    || value.byteSize <= 0) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

export function routeServiceEvidence(contract, reference, source, canonicalPackIdentity, currentProjection) {
  const identity = stationCatalogIdentity(
    contract?.officialEvidence?.korailCompletenessAdmission?.stationCatalogPackIdentity,
    "ITX coverage station catalog identity",
  );
  if (JSON.stringify(identity) !== JSON.stringify(source?.stationCatalogPackIdentity)) {
    throw new Error("ITX coverage and source station catalog identity mismatch");
  }
  return {
    artifactEvidence: {
      serviceClass: "ITX_CHEONGCHUN",
      timetableArtifactId: reference.artifactId,
      timetableArtifactSha256: reference.sha256,
      canonicalPackId: canonicalPackIdentity.id,
      canonicalPackSha256: canonicalPackIdentity.sha256,
      canonicalPackSqliteSha256: canonicalPackIdentity.sqliteSha256,
      admissionStatus: "ADMITTED",
      admissionEligible: 1,
      freshUntil: currentProjection.freshUntil,
      sourceIssue: 2135,
    },
    stationCatalogEvidence: {
      serviceClass: "ITX_CHEONGCHUN",
      stationCatalogArtifactKind: identity.artifactKind,
      stationCatalogManifestVersion: identity.manifestVersion,
      stationCatalogPackId: identity.catalogPackId,
      stationCatalogStationSetSha256: identity.stationSetSha256,
      stationCatalogPayloadSha256: identity.payloadSha256,
      stationCatalogManifestSha256: identity.manifestSha256,
      admissionStatus: "ADMITTED",
      admissionEligible: 1,
      freshUntil: currentProjection.freshUntil,
      sourceIssue: 2649,
    },
  };
}

function hasColumn(database, table, column) {
  return database.prepare(`PRAGMA table_info(${table})`).all().some(({ name }) => name === column);
}

function writeRouteServiceEvidence(database, admissionEvidence) {
  const { artifactEvidence, stationCatalogEvidence } = admissionEvidence;
  database.prepare("DELETE FROM route_service_artifact_evidence WHERE service_class = 'ITX_CHEONGCHUN'").run();
  database.prepare("DELETE FROM route_service_station_catalog_evidence WHERE service_class = 'ITX_CHEONGCHUN'").run();
  database.prepare(`
    INSERT INTO route_service_artifact_evidence (
      service_class, timetable_artifact_id, timetable_artifact_sha256,
      canonical_pack_id, canonical_pack_sha256, canonical_pack_sqlite_sha256,
      admission_status, admission_eligible, fresh_until, source_issue
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    artifactEvidence.serviceClass,
    artifactEvidence.timetableArtifactId,
    artifactEvidence.timetableArtifactSha256,
    artifactEvidence.canonicalPackId,
    artifactEvidence.canonicalPackSha256,
    artifactEvidence.canonicalPackSqliteSha256,
    artifactEvidence.admissionStatus,
    artifactEvidence.admissionEligible,
    artifactEvidence.freshUntil,
    artifactEvidence.sourceIssue,
  );
  database.prepare(`
    INSERT INTO route_service_station_catalog_evidence (
      service_class, station_catalog_artifact_kind, station_catalog_manifest_version,
      station_catalog_pack_id, station_catalog_station_set_sha256,
      station_catalog_payload_sha256, station_catalog_manifest_sha256,
      admission_status, admission_eligible, fresh_until, source_issue
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    stationCatalogEvidence.serviceClass,
    stationCatalogEvidence.stationCatalogArtifactKind,
    stationCatalogEvidence.stationCatalogManifestVersion,
    stationCatalogEvidence.stationCatalogPackId,
    stationCatalogEvidence.stationCatalogStationSetSha256,
    stationCatalogEvidence.stationCatalogPayloadSha256,
    stationCatalogEvidence.stationCatalogManifestSha256,
    stationCatalogEvidence.admissionStatus,
    stationCatalogEvidence.admissionEligible,
    stationCatalogEvidence.freshUntil,
    stationCatalogEvidence.sourceIssue,
  );
}

function normalizedSql(value) {
  return value.replace(/\s+/g, " ").trim();
}

function tableHasExactLayout(database, table, expectedLayout, requiredConstraints) {
  const tableRow = database.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table);
  if (tableRow == null) return false;
  const columns = database.prepare(`PRAGMA table_info(${table})`).all()
    .map(({ name, type, notnull, pk }) => [name, type, notnull, pk]);
  const schema = normalizedSql(tableRow.sql);
  return JSON.stringify(columns) === JSON.stringify(expectedLayout)
    && requiredConstraints.every((constraint) => schema.includes(normalizedSql(constraint)));
}

function tableExists(database, table) {
  return database.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table) != null;
}

function routeServiceEvidenceLayout(database) {
  const artifactExists = tableExists(database, "route_service_artifact_evidence");
  const stationExists = tableExists(database, "route_service_station_catalog_evidence");
  const artifactCurrent = tableHasExactLayout(database, "route_service_artifact_evidence", ROUTE_SERVICE_ARTIFACT_EVIDENCE_LAYOUT, [
    "CHECK (service_class = 'ITX_CHEONGCHUN')",
    "CHECK (length(timetable_artifact_sha256) = 64 AND timetable_artifact_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(canonical_pack_id) > 0)",
    "CHECK (length(canonical_pack_sha256) = 64 AND canonical_pack_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(canonical_pack_sqlite_sha256) = 64 AND canonical_pack_sqlite_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (admission_status = 'ADMITTED')", "CHECK (admission_eligible = 1)",
    "CHECK (fresh_until IS NOT NULL)", "CHECK (source_issue IN (2116, 2135))",
  ]);
  const stationCurrent = tableHasExactLayout(database, "route_service_station_catalog_evidence", ROUTE_SERVICE_STATION_CATALOG_EVIDENCE_LAYOUT, [
    "CHECK (service_class = 'ITX_CHEONGCHUN')", "CHECK (station_catalog_artifact_kind = 'station-catalog-pack')",
    "CHECK (station_catalog_manifest_version = 1)", "CHECK (length(station_catalog_pack_id) > 0)",
    "CHECK (length(station_catalog_station_set_sha256) = 64 AND station_catalog_station_set_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(station_catalog_payload_sha256) = 64 AND station_catalog_payload_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(station_catalog_manifest_sha256) = 64 AND station_catalog_manifest_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (admission_status = 'ADMITTED')", "CHECK (admission_eligible = 1)",
    "CHECK (fresh_until IS NOT NULL)", "CHECK (source_issue = 2649)",
  ]);
  const legacyV18 = !stationExists && tableHasExactLayout(database, "route_service_artifact_evidence", ROUTE_SERVICE_V18_MIXED_EVIDENCE_LAYOUT, [
    "CHECK (service_class = 'ITX_CHEONGCHUN')",
    "CHECK (length(timetable_artifact_sha256) = 64 AND timetable_artifact_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (station_catalog_artifact_kind = 'station-catalog-pack')", "CHECK (station_catalog_manifest_version = 1)",
    "CHECK (length(station_catalog_pack_id) > 0)",
    "CHECK (length(station_catalog_station_set_sha256) = 64 AND station_catalog_station_set_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(station_catalog_payload_sha256) = 64 AND station_catalog_payload_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (length(station_catalog_manifest_sha256) = 64 AND station_catalog_manifest_sha256 NOT GLOB '*[^0-9a-f]*')",
    "CHECK (admission_status = 'ADMITTED')", "CHECK (admission_eligible = 1)", "CHECK (fresh_until IS NOT NULL)",
    "CHECK (source_issue IN (2116, 2135))",
  ]);
  const legacyV18Artifact = !artifactCurrent && !stationExists && tableHasExactLayout(database,
    "route_service_artifact_evidence", ROUTE_SERVICE_ARTIFACT_EVIDENCE_LAYOUT, [
      "CHECK (service_class = 'ITX_CHEONGCHUN')",
      "CHECK (length(timetable_artifact_sha256) = 64 AND timetable_artifact_sha256 NOT GLOB '*[^0-9a-f]*')",
      "CHECK (length(canonical_pack_sha256) = 64 AND canonical_pack_sha256 NOT GLOB '*[^0-9a-f]*')",
      "CHECK (length(canonical_pack_sqlite_sha256) = 64 AND canonical_pack_sqlite_sha256 NOT GLOB '*[^0-9a-f]*')",
      "CHECK (admission_status IN ('MISSING', 'ADMITTED'))", "CHECK (admission_eligible IN (0, 1))",
      "CHECK (source_issue IN (2116, 2135))",
    ]);
  return { artifactExists, stationExists, artifactCurrent, stationCurrent, legacyV18: legacyV18 || legacyV18Artifact };
}

function requireExactRouteServiceEvidenceLayout(database, currentVersion) {
  const layout = routeServiceEvidenceLayout(database);
  if (currentVersion === 19) {
    if (!layout.artifactCurrent || !layout.stationCurrent) {
      throw new Error("v19 route service evidence schema is malformed or partial");
    }
    const artifactCount = database.prepare("SELECT count(*) AS count FROM route_service_artifact_evidence").get().count;
    const stationCount = database.prepare("SELECT count(*) AS count FROM route_service_station_catalog_evidence").get().count;
    if (artifactCount !== 1 || stationCount !== 1) {
      throw new Error("v19 route service evidence requires exactly one row in each domain");
    }
    return "v19";
  }
  if (currentVersion === 18) {
    if (!layout.legacyV18) throw new Error("v18 route service evidence schema is malformed or partial");
    return "v18";
  }
  if ((currentVersion === 16 || currentVersion === 17)
    && !layout.artifactExists && !layout.stationExists
    && tableExists(database, "transit_trips") && tableExists(database, "network_edges")) {
    return "legacy";
  }
  throw new Error(`ITX topology does not support route service evidence layout at user_version ${currentVersion}`);
}

function validateRouteServiceEvidence(admissionEvidence) {
  const artifact = admissionEvidence?.artifactEvidence;
  const station = admissionEvidence?.stationCatalogEvidence;
  const artifactKeys = [
    "serviceClass", "timetableArtifactId", "timetableArtifactSha256", "canonicalPackId",
    "canonicalPackSha256", "canonicalPackSqliteSha256", "admissionStatus", "admissionEligible",
    "freshUntil", "sourceIssue",
  ];
  const stationKeys = [
    "serviceClass", "stationCatalogArtifactKind", "stationCatalogManifestVersion", "stationCatalogPackId",
    "stationCatalogStationSetSha256", "stationCatalogPayloadSha256", "stationCatalogManifestSha256",
    "admissionStatus", "admissionEligible", "freshUntil", "sourceIssue",
  ];
  if (!hasExactKeys(admissionEvidence, ["artifactEvidence", "stationCatalogEvidence"])
    || !hasExactKeys(artifact, artifactKeys) || !hasExactKeys(station, stationKeys)
    || artifact.serviceClass !== "ITX_CHEONGCHUN" || station.serviceClass !== "ITX_CHEONGCHUN"
    || artifact.admissionStatus !== "ADMITTED" || station.admissionStatus !== "ADMITTED"
    || artifact.admissionEligible !== 1 || station.admissionEligible !== 1
    || artifact.sourceIssue !== 2135 || station.sourceIssue !== 2649
    || typeof artifact.timetableArtifactId !== "string" || artifact.timetableArtifactId.length === 0
    || typeof artifact.canonicalPackId !== "string" || artifact.canonicalPackId.length === 0
    || typeof station.stationCatalogPackId !== "string" || station.stationCatalogPackId.length === 0
    || station.stationCatalogArtifactKind !== "station-catalog-pack"
    || station.stationCatalogManifestVersion !== 1
    || artifact.freshUntil !== station.freshUntil || Number.isNaN(Date.parse(artifact.freshUntil ?? ""))
    || ![
      artifact.timetableArtifactSha256, artifact.canonicalPackSha256, artifact.canonicalPackSqliteSha256,
      station.stationCatalogStationSetSha256, station.stationCatalogPayloadSha256,
      station.stationCatalogManifestSha256,
    ].every((digest) => /^[a-f0-9]{64}$/.test(digest ?? ""))) {
    throw new Error("ITX topology requires independent current route service evidence");
  }
}

function ensureRouteServiceEvidenceSchemas(database, admissionEvidence, layout) {
  if (layout === "v18") database.exec("ALTER TABLE route_service_artifact_evidence RENAME TO route_service_artifact_evidence_v18");
  if (layout !== "v19") {
    database.exec(`CREATE TABLE route_service_artifact_evidence (${ROUTE_SERVICE_ARTIFACT_EVIDENCE_COLUMNS})`);
    database.exec(`CREATE TABLE route_service_station_catalog_evidence (${ROUTE_SERVICE_STATION_CATALOG_EVIDENCE_COLUMNS})`);
  }
  writeRouteServiceEvidence(database, admissionEvidence);
  assertStoredRouteServiceEvidence(database, admissionEvidence);
  if (layout === "v18") database.exec("DROP TABLE route_service_artifact_evidence_v18");
}

function assertStoredRouteServiceEvidence(database, admissionEvidence) {
  const artifactEvidence = database.prepare(`
    SELECT service_class AS serviceClass, timetable_artifact_id AS timetableArtifactId,
           timetable_artifact_sha256 AS timetableArtifactSha256,
           canonical_pack_id AS canonicalPackId, canonical_pack_sha256 AS canonicalPackSha256,
           canonical_pack_sqlite_sha256 AS canonicalPackSqliteSha256,
           admission_status AS admissionStatus, admission_eligible AS admissionEligible,
           fresh_until AS freshUntil, source_issue AS sourceIssue
    FROM route_service_artifact_evidence WHERE service_class = 'ITX_CHEONGCHUN'
  `).get();
  const stationCatalogEvidence = database.prepare(`
    SELECT service_class AS serviceClass,
           station_catalog_artifact_kind AS stationCatalogArtifactKind,
           station_catalog_manifest_version AS stationCatalogManifestVersion,
           station_catalog_pack_id AS stationCatalogPackId,
           station_catalog_station_set_sha256 AS stationCatalogStationSetSha256,
           station_catalog_payload_sha256 AS stationCatalogPayloadSha256,
           station_catalog_manifest_sha256 AS stationCatalogManifestSha256,
           admission_status AS admissionStatus, admission_eligible AS admissionEligible,
           fresh_until AS freshUntil, source_issue AS sourceIssue
    FROM route_service_station_catalog_evidence WHERE service_class = 'ITX_CHEONGCHUN'
  `).get();
  const artifactCount = database.prepare("SELECT count(*) AS count FROM route_service_artifact_evidence").get().count;
  const stationCount = database.prepare("SELECT count(*) AS count FROM route_service_station_catalog_evidence").get().count;
  if (artifactCount !== 1 || stationCount !== 1
    || JSON.stringify({ artifactEvidence, stationCatalogEvidence }) !== JSON.stringify(admissionEvidence)) {
    throw new Error("current route service evidence replacement is incomplete");
  }
}

function ensureVersion19(database, admissionEvidence) {
  const currentVersion = database.prepare("PRAGMA user_version").get().user_version;
  if (currentVersion !== CATALOG_VERSION) {
    throw new Error(`ITX topology requires current catalog user_version ${CATALOG_VERSION}; found ${currentVersion}`);
  }
  const evidenceLayout = requireExactRouteServiceEvidenceLayout(database, currentVersion);
  ensureRouteServiceEvidenceSchemas(database, admissionEvidence, evidenceLayout);
}

export function bindItxTopologyEdgeProvenance(topology, edgeAdmission) {
  const sourceId = edgeAdmission?.sourceId;
  const sourceSnapshotId = edgeAdmission?.sourceSnapshotId;
  const evidenceHash = edgeAdmission?.evidenceHash;
  const pairHashes = edgeAdmission?.pairHashes;
  const lastVerifiedAt = Math.floor(requiredUtcInstant(
    edgeAdmission?.verifiedAt,
    "ITX topology edge verifiedAt",
  ) / 1000);
  if (typeof sourceId !== "string" || sourceId.length === 0
    || typeof sourceSnapshotId !== "string" || sourceSnapshotId.length === 0
    || !/^[a-f0-9]{64}$/u.test(evidenceHash ?? "")
    || !(pairHashes instanceof Map)
    || topology?.edges?.length !== pairHashes.size) {
    throw new Error("ITX topology edge provenance admission is incomplete");
  }
  const projectedPairIds = new Set();
  const edges = topology.edges.map((edge) => {
    const [fromStationId] = String(edge.fromNodeId).split(":");
    const [toStationId] = String(edge.toNodeId).split(":");
    const pairId = `${fromStationId}\0${toStationId}`;
    if (projectedPairIds.has(pairId)) {
      throw new Error("ITX topology edge provenance contains a duplicate directional pair");
    }
    projectedPairIds.add(pairId);
    const providerRecordHash = pairHashes.get(pairId);
    if (!/^[a-f0-9]{64}$/u.test(providerRecordHash ?? "")) {
      throw new Error(`ITX topology edge provenance is missing: ${edge.id}`);
    }
    return {
      ...edge,
      includesStairs: 0,
      stairAccessState: "UNKNOWN",
      accessibilityStatus: "UNKNOWN",
      reliabilityScore: 100,
      sourceId,
      sourceSnapshotId,
      providerRecordHash,
      provenanceKind: "OFFICIAL_SOURCE",
      verificationStatus: "VERIFIED",
      facilityId: null,
      lastVerifiedAt,
      evidenceHash,
    };
  });
  if (projectedPairIds.size !== pairHashes.size
    || [...pairHashes.keys()].some((pairId) => !projectedPairIds.has(pairId))) {
    throw new Error("ITX topology edge provenance contains an extra directional pair");
  }
  return edges;
}

export function applyTopology(sqlitePath, topology, admissionEvidence, edgeAdmission) {
  const database = new DatabaseSync(sqlitePath);
  try {
    database.exec("PRAGMA foreign_keys = ON");
    database.exec("BEGIN IMMEDIATE");
    try {
      validateRouteServiceEvidence(admissionEvidence);
      ensureVersion19(database, admissionEvidence);
      for (const station of topology.stations) {
        const exists = database.prepare(`
          SELECT EXISTS(
            SELECT 1 FROM station_lines sl
            JOIN route_map_positions rm
              ON rm.station_id = sl.station_id AND rm.line_id = sl.line_id
            WHERE sl.station_id = ? AND sl.line_id = ?
          ) AS present
        `).get(station.stationId, station.lineId).present;
        if (exists !== 1) {
          throw new Error(`ITX topology canonical station membership is missing: ${station.stationId}:${station.lineId}`);
        }
      }
      const boundEdges = bindItxTopologyEdgeProvenance(topology, edgeAdmission);
      database.exec("DELETE FROM network_edges WHERE service_class = 'ITX_CHEONGCHUN'");
      const insert = database.prepare(`
        INSERT INTO network_edges (
          id, from_node_id, to_node_id, duration_seconds, distance_meters,
          edge_type, service_pattern, service_class, includes_stairs,
          stair_access_state, accessibility_status, reliability_score,
          source_id, source_snapshot_id, provider_record_hash, provenance_kind,
          verification_status, facility_id, last_verified_at, evidence_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const edge of boundEdges) {
        insert.run(edge.id, edge.fromNodeId, edge.toNodeId, edge.durationSeconds,
          edge.distanceMeters, edge.edgeType, edge.servicePattern, edge.serviceClass,
          edge.includesStairs, edge.stairAccessState, edge.accessibilityStatus,
          edge.reliabilityScore, edge.sourceId, edge.sourceSnapshotId,
          edge.providerRecordHash, edge.provenanceKind, edge.verificationStatus,
          edge.facilityId, edge.lastVerifiedAt, edge.evidenceHash);
      }
      writeRouteServiceEvidence(database, admissionEvidence);
      const foreignKeys = database.prepare("PRAGMA foreign_key_check").all();
      if (foreignKeys.length !== 0) throw new Error("ITX topology foreign_key_check failed");
      const integrity = database.prepare("PRAGMA integrity_check").get();
      if (integrity.integrity_check !== "ok") throw new Error("ITX topology integrity_check failed");
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  } finally {
    database.close();
  }
}

export function assertStoredTopology(sqlitePath, topology, admissionEvidence, edgeAdmission) {
  const expectedEdges = bindItxTopologyEdgeProvenance(topology, edgeAdmission);
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const foreignKeys = database.prepare("PRAGMA foreign_key_check").all();
    if (foreignKeys.length !== 0) throw new Error("ITX topology foreign_key_check failed");
    const integrity = database.prepare("PRAGMA integrity_check").get();
    if (integrity.integrity_check !== "ok") throw new Error("ITX topology integrity_check failed");
    if (database.prepare("PRAGMA user_version").get().user_version !== CATALOG_VERSION
      || !hasColumn(database, "network_edges", "service_class")) {
      throw new Error("ITX topology bundled schema is stale");
    }
    const stored = database.prepare(`
      SELECT id, from_node_id AS fromNodeId, to_node_id AS toNodeId,
             duration_seconds AS durationSeconds, distance_meters AS distanceMeters,
             edge_type AS edgeType, service_pattern AS servicePattern,
             service_class AS serviceClass, includes_stairs AS includesStairs,
             stair_access_state AS stairAccessState,
             accessibility_status AS accessibilityStatus,
             reliability_score AS reliabilityScore, source_id AS sourceId,
             source_snapshot_id AS sourceSnapshotId,
             provider_record_hash AS providerRecordHash,
             provenance_kind AS provenanceKind,
             verification_status AS verificationStatus, facility_id AS facilityId,
             last_verified_at AS lastVerifiedAt, evidence_hash AS evidenceHash
      FROM network_edges
      WHERE service_class = 'ITX_CHEONGCHUN'
      ORDER BY id
    `).all().map((row) => ({ ...row }));
    if (JSON.stringify(stored) !== JSON.stringify(expectedEdges)) {
      throw new Error("ITX topology bundled edges are stale");
    }
    const timetableRows = database.prepare(`
      SELECT COUNT(*) AS count FROM transit_trips WHERE service_class = 'ITX_CHEONGCHUN'
    `).get().count;
    if (timetableRows !== 0) throw new Error("Mobile pack must not contain ITX timetable rows");
    const storedArtifactEvidence = database.prepare(`
      SELECT service_class AS serviceClass, timetable_artifact_id AS timetableArtifactId,
             timetable_artifact_sha256 AS timetableArtifactSha256,
             canonical_pack_id AS canonicalPackId, canonical_pack_sha256 AS canonicalPackSha256,
             canonical_pack_sqlite_sha256 AS canonicalPackSqliteSha256,
             admission_status AS admissionStatus, admission_eligible AS admissionEligible,
             fresh_until AS freshUntil, source_issue AS sourceIssue
      FROM route_service_artifact_evidence
      WHERE service_class = 'ITX_CHEONGCHUN'
    `).get();
    const storedStationCatalogEvidence = database.prepare(`
      SELECT service_class AS serviceClass,
             station_catalog_artifact_kind AS stationCatalogArtifactKind,
             station_catalog_manifest_version AS stationCatalogManifestVersion,
             station_catalog_pack_id AS stationCatalogPackId,
             station_catalog_station_set_sha256 AS stationCatalogStationSetSha256,
             station_catalog_payload_sha256 AS stationCatalogPayloadSha256,
             station_catalog_manifest_sha256 AS stationCatalogManifestSha256,
             admission_status AS admissionStatus, admission_eligible AS admissionEligible,
             fresh_until AS freshUntil, source_issue AS sourceIssue
      FROM route_service_station_catalog_evidence
      WHERE service_class = 'ITX_CHEONGCHUN'
    `).get();
    if (JSON.stringify({ artifactEvidence: storedArtifactEvidence, stationCatalogEvidence: storedStationCatalogEvidence })
      !== JSON.stringify(admissionEvidence)) {
      throw new Error("ITX topology route service admission evidence is stale");
    }
  } finally {
    database.close();
  }
}
