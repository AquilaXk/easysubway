import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sha256 as digest } from "../../lib/hash.mjs";
import { gunzipWithLimit } from "./bounded-zlib.mjs";

const COVERAGE_REGION_IDS = Object.freeze({
  "수도권": "capital",
  "부산권": "busan",
  "대구권": "daegu",
  "광주권": "gwangju",
  "대전권": "daejeon",
});

export async function loadSelectableAccessibilityArtifacts({
  manifest,
  manifestRoot,
  bundledIndex,
  bundledRoot,
}) {
  const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "easysubway-accessibility-source-report-"));
  try {
    const artifacts = [];
    const seenHashes = new Set();
    for (const [kind, document, root] of [
      ["bundled", bundledIndex, bundledRoot],
      ["manifest", manifest, manifestRoot],
    ]) {
      for (const pack of document?.packs ?? []) {
        const compressedPath = resolvePackPath(root, pack);
        const sqliteBytes = gunzipWithLimit(await readFile(compressedPath), {
          maxOutputLength: 512 * 1024 * 1024,
          label: `${kind}-${pack.id}`,
        });
        const sqliteSha256 = digest(sqliteBytes);
        if (sqliteSha256 !== pack.sqliteSha256) {
          throw new Error(`${kind}-${pack.id}:SQLITE_SHA256_MISMATCH`);
        }
        if (seenHashes.has(sqliteSha256)) continue;
        seenHashes.add(sqliteSha256);
        const sqlitePath = path.join(temporaryDirectory, `${artifacts.length}.sqlite`);
        await writeFile(sqlitePath, sqliteBytes);
        artifacts.push(readAccessibilityArtifact(sqlitePath, `${kind}-${pack.id}`, sqliteSha256));
      }
    }
    return artifacts;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

function readAccessibilityArtifact(sqlitePath, artifactId, sqliteSha256) {
  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const stationNames = tableHasColumns(database, "stations", ["name_ko"])
      ? new Map(database.prepare("SELECT id, name_ko FROM stations").all().map(({ id, name_ko }) => [id, name_ko]))
      : new Map();
    const searchableStationIds = database.prepare(`
      SELECT DISTINCT stations.id
      FROM stations
      JOIN station_lines ON station_lines.station_id = stations.id
      ORDER BY stations.id
    `).all().map(({ id }) => id);
    const stationAliases = tableExists(database, "station_aliases")
      ? database.prepare("SELECT station_id, alias FROM station_aliases ORDER BY station_id, alias").all()
        .reduce((aliases, row) => {
          aliases.set(row.station_id, [...(aliases.get(row.station_id) ?? []), row.alias]);
          return aliases;
        }, new Map())
      : new Map();
    const stationSubNameColumn = tableHasColumns(database, "stations", ["name_sub"])
      ? "stations.name_sub AS station_sub_name"
      : "NULL AS station_sub_name";
    const stationLines = ["operators", "lines", "station_lines", "stations"].every((table) => tableExists(database, table))
      && tableHasColumns(database, "operators", ["id", "name_ko"])
      && tableHasColumns(database, "lines", ["id", "operator_id", "name_ko"])
      && tableHasColumns(database, "station_lines", ["station_id", "line_id"])
      && tableHasColumns(database, "stations", ["id", "name_ko", "region"])
      ? database.prepare(`
          SELECT station_lines.station_id AS station_id, stations.name_ko AS station_name,
                 ${stationSubNameColumn}, stations.region AS region_id,
                 station_lines.line_id AS line_id, lines.name_ko AS line_name,
                 operators.id AS operator_id, operators.name_ko AS operator_name
          FROM station_lines
          JOIN stations ON stations.id = station_lines.station_id
          JOIN lines ON lines.id = station_lines.line_id
          JOIN operators ON operators.id = lines.operator_id
          ORDER BY operators.id, lines.id, stations.id
        `).all().map((row) => ({
          stationId: row.station_id,
          stationName: row.station_name,
          stationSubName: row.station_sub_name ?? "",
          stationAliases: stationAliases.get(row.station_id) ?? [],
          regionId: COVERAGE_REGION_IDS[row.region_id],
          lineId: row.line_id,
          lineName: row.line_name,
          operatorId: row.operator_id,
          operatorName: row.operator_name,
        }))
      : undefined;
    const evidenceStatusMeaningColumn = tableHasColumns(database, "station_facility_evidence", ["status_meaning"])
      ? "status_meaning"
      : "NULL";
    const evidenceClaims = tableExists(database, "station_facility_evidence")
      ? database.prepare(`
          SELECT station_id, line_id, facility_type, evidence_kind, source_id, source_snapshot_id,
                 provider_record_hash, evidence_hash, ${evidenceStatusMeaningColumn} AS status_meaning
          FROM station_facility_evidence
          ORDER BY station_id, line_id, facility_type
        `).all().map((row) => ({
          stationId: row.station_id,
          lineId: row.line_id,
          facilityType: row.facility_type,
          domain: "STATION_FACILITY_EVIDENCE",
          evidenceKind: row.evidence_kind,
          statusMeaning: row.status_meaning,
          sourceId: row.source_id,
          sourceSnapshotId: row.source_snapshot_id,
          providerRecordHash: row.provider_record_hash,
          evidenceHash: row.evidence_hash,
        }))
      : [];
    // 미설치(NOT_INSTALLED) 시설 행은 존재 주장이 아니라 부재 주장이다. 설치 상태 열이 있으면 그대로 claim에 옮긴다.
    const facilityInstallationColumn = tableHasColumns(database, "facilities", ["installation_status"])
      ? "installation_status"
      : "NULL";
    const facilityClaims = tableExists(database, "facilities")
      ? database.prepare(tableHasColumns(database, "facilities", ["source_id", "source_snapshot_id", "provider_record_hash", "evidence_hash"])
        ? `
          SELECT id, station_id, type, source_id, source_snapshot_id,
                 provider_record_hash, evidence_hash, ${facilityInstallationColumn} AS installation_status
          FROM facilities
          ORDER BY station_id, type, id
        `
        : `SELECT id, station_id, type, '' AS source_id, '' AS source_snapshot_id,
                  '' AS provider_record_hash, '' AS evidence_hash
           FROM facilities ORDER BY station_id, type, id`).all().map((row) => ({
          claimId: row.id,
          stationId: row.station_id,
          lineId: "",
          facilityType: row.type,
          domain: "FACILITY",
          evidenceKind: row.installation_status === "NOT_INSTALLED" ? "NOT_EXISTS" : "EXISTS",
          sourceId: row.source_id,
          sourceSnapshotId: row.source_snapshot_id,
          providerRecordHash: row.provider_record_hash,
          evidenceHash: row.evidence_hash,
        }))
      : [];
    const exitClaims = tableExists(database, "station_exits")
      ? database.prepare(tableHasColumns(database, "station_exits", ["source_id", "source_snapshot_id"])
        ? `
          SELECT id, station_id, source_id, source_snapshot_id,
                 '' AS provider_record_hash, '' AS evidence_hash
          FROM station_exits
          WHERE has_elevator_connection = 1
          ORDER BY station_id, id
        `
        : `SELECT id, station_id, '' AS source_id, '' AS source_snapshot_id,
                  '' AS provider_record_hash, '' AS evidence_hash
           FROM station_exits WHERE has_elevator_connection = 1 ORDER BY station_id, id`).all().map((row) => ({
          claimId: row.id,
          stationId: row.station_id,
          lineId: "",
          facilityType: "ELEVATOR_CONNECTION",
          domain: "STATION_EXIT",
          evidenceKind: "EXISTS",
          sourceId: row.source_id,
          sourceSnapshotId: row.source_snapshot_id,
          providerRecordHash: row.provider_record_hash,
          evidenceHash: row.evidence_hash,
        }))
      : [];
    const edgeClaims = tableExists(database, "network_edges")
      ? database.prepare(tableHasColumns(database, "network_edges", ["source_id", "source_snapshot_id", "provider_record_hash", "evidence_hash"])
        ? `
          SELECT id, from_node_id, to_node_id, edge_type, accessibility_status,
                 source_id, source_snapshot_id, provider_record_hash, evidence_hash
          FROM network_edges
          WHERE edge_type <> 'RIDE'
          ORDER BY id
        `
        : `SELECT id, from_node_id, to_node_id, edge_type, accessibility_status,
                  '' AS source_id, '' AS source_snapshot_id, '' AS provider_record_hash,
                  '' AS evidence_hash
           FROM network_edges WHERE edge_type <> 'RIDE' ORDER BY id`).all()
        .map(routeEdgeClaim).filter(Boolean)
      : [];
    const internalEdgeClaims = tableExists(database, "internal_route_edges")
      ? database.prepare(tableHasColumns(database, "internal_route_edges", ["source_id", "source_snapshot_id", "provider_record_hash", "evidence_hash"])
        ? `
          SELECT id, from_node_id, to_node_id, edge_type, accessibility_status,
                 source_id, source_snapshot_id, provider_record_hash, evidence_hash
          FROM internal_route_edges
          WHERE accessibility_status <> 'UNKNOWN'
          ORDER BY id
        `
        : `SELECT id, from_node_id, to_node_id, edge_type, accessibility_status,
                  '' AS source_id, '' AS source_snapshot_id, '' AS provider_record_hash,
                  '' AS evidence_hash
           FROM internal_route_edges WHERE accessibility_status <> 'UNKNOWN' ORDER BY id`).all().map(routeEdgeClaim)
      : [];
    const pathwayEdgeClaims = tableExists(database, "station_pathway_edges")
      && tableExists(database, "station_pathway_nodes")
      ? database.prepare(`
          SELECT edge.id, COALESCE(node.station_id, other.station_id, '') AS station_id,
                 COALESCE(node.line_id, other.line_id, '') AS line_id,
                 edge.edge_type, edge.accessibility_status,
                 ${provenanceColumns(database, "station_pathway_edges", "edge")}
          FROM station_pathway_edges edge
          LEFT JOIN station_pathway_nodes node ON node.id = edge.from_node_id
          LEFT JOIN station_pathway_nodes other ON other.id = edge.to_node_id
          WHERE edge.accessibility_status <> 'UNKNOWN'
          ORDER BY edge.id
        `).all().map((row) => ({
          claimId: row.id,
          stationId: row.station_id,
          lineId: row.line_id,
          facilityType: row.edge_type,
          domain: "NETWORK_EDGE",
          evidenceKind: row.accessibility_status === "NO_OFFICIAL_FEED" ? "NOT_EXISTS" : "EXISTS",
          sourceId: row.source_id,
          sourceSnapshotId: row.source_snapshot_id,
          providerRecordHash: row.provider_record_hash,
          evidenceHash: row.evidence_hash,
        }))
      : [];
    const outsideTransferClaims = tableExists(database, "out_of_station_transfer_links")
      ? database.prepare(`
          SELECT link.id, link.from_station_id AS station_id, link.from_line_id AS line_id,
                 link.accessibility_status,
                 ${provenanceColumns(database, "out_of_station_transfer_links", "link")}
          FROM out_of_station_transfer_links link
          WHERE link.accessibility_status <> 'UNKNOWN'
          ORDER BY link.id
        `).all().map((row) => ({
          claimId: row.id,
          stationId: row.station_id,
          lineId: row.line_id,
          facilityType: "OUT_OF_STATION_TRANSFER",
          domain: "NETWORK_EDGE",
          evidenceKind: row.accessibility_status === "NO_OFFICIAL_FEED" ? "NOT_EXISTS" : "EXISTS",
          sourceId: row.source_id,
          sourceSnapshotId: row.source_snapshot_id,
          providerRecordHash: row.provider_record_hash,
          evidenceHash: row.evidence_hash,
        }))
      : [];
    const claims = [
      ...evidenceClaims,
      ...facilityClaims,
      ...exitClaims,
      ...edgeClaims,
      ...internalEdgeClaims,
      ...pathwayEdgeClaims,
      ...outsideTransferClaims,
    ].map((claim) => {
      const stationName = stationNames.get(claim.stationId);
      return stationName ? { ...claim, stationName } : claim;
    });
    return {
      artifactId,
      sqliteSha256,
      searchableStationIds,
      ...(stationLines ? { stationLines } : {}),
      claims,
    };
  } finally {
    database.close();
  }
}

function routeEdgeClaim(row) {
  if (typeof row.accessibility_status !== "string" || row.accessibility_status.trim() === "") {
    throw new Error(`network edge ${row.id ?? "<unknown>"} has invalid accessibility status`);
  }
  if (row.accessibility_status === "UNKNOWN") return undefined;
  const nodeId = [row.from_node_id, row.to_node_id].find((value) => String(value).includes(":"))
    ?? row.from_node_id;
  return {
    claimId: row.id,
    stationId: String(nodeId).split(":")[0],
    lineId: String(nodeId).split(":")[1] ?? "",
    facilityType: row.edge_type,
    domain: "NETWORK_EDGE",
    evidenceKind: row.accessibility_status === "NO_OFFICIAL_FEED" ? "NOT_EXISTS" : "EXISTS",
    sourceId: row.source_id,
    sourceSnapshotId: row.source_snapshot_id,
    providerRecordHash: row.provider_record_hash,
    evidenceHash: row.evidence_hash,
  };
}

function tableExists(database, table) {
  return Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
}

function tableHasColumns(database, table, columns) {
  const available = new Set(database.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name));
  return columns.every((column) => available.has(column));
}

function provenanceColumns(database, table, alias) {
  return tableHasColumns(database, table, [
    "source_id", "source_snapshot_id", "provider_record_hash", "evidence_hash",
  ])
    ? `${alias}.source_id, ${alias}.source_snapshot_id,
       ${alias}.provider_record_hash, ${alias}.evidence_hash`
    : "'' AS source_id, '' AS source_snapshot_id, '' AS provider_record_hash, '' AS evidence_hash";
}

function resolvePackPath(root, pack) {
  const relativePath = pack.asset ?? pack.path ?? localManifestAsset(pack.url);
  if (typeof relativePath !== "string" || relativePath === "") {
    throw new Error(`pack ${pack.id ?? "<unknown>"} has no local asset`);
  }
  return path.resolve(root, relativePath);
}

function localManifestAsset(url) {
  try {
    const name = path.basename(new URL(url).pathname);
    return name ? path.join("catalog", name) : undefined;
  } catch {
    return undefined;
  }
}
