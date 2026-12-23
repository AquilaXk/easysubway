#!/usr/bin/env node
// 번들 nationwide 팩의 facilities·station_facility_evidence를 전국 정본 팩의
// 승인된 접근성 시설 근거로 맞춘다. 정본 팩은 후보 생성기가 이미 승인 원천에서
// 만든 값이므로, 이 스크립트는 원천을 다시 수집하지 않고 행과 색인 해시만 옮긴다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { boolFlag, requiredString, timestamp } from "./lib/datapack-value-validators.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";

const defaultRoot = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_CANONICAL_PACK = "tools/datapack/release/nationwide-production-canonical-pack.json";
const DEFAULT_INVENTORY = "tools/datapack/source-inventory.json";
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";
const FACILITY_TYPES = new Set([
  "ELEVATOR", "ESCALATOR", "WHEELCHAIR_LIFT", "ACCESSIBILITY_STATUS_PROBE",
  "CUSTOMER_CENTER", "NURSING_ROOM", "WHEELCHAIR_CHARGER", "TOILET", "ACCESSIBLE_TOILET",
]);

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer`);
  return value;
}

export function canonicalFacilityRows(pack) {
  if (!pack || !Array.isArray(pack.facilities) || pack.facilities.length === 0
    || !Array.isArray(pack.stationFacilityEvidence) || pack.stationFacilityEvidence.length === 0) {
    throw new Error("nationwide canonical pack facility rows are missing");
  }
  const facilityIds = new Set();
  const facilities = pack.facilities.map((row) => {
    const id = requiredString(row.id, "facility.id");
    if (facilityIds.has(id)) throw new Error(`duplicate canonical facility id: ${id}`);
    facilityIds.add(id);
    const type = requiredString(row.type, `facility.type (${id})`);
    if (!FACILITY_TYPES.has(type)) throw new Error(`unsupported canonical facility type: ${type}`);
    return {
      id,
      stationId: requiredString(row.stationId, `facility.stationId (${id})`),
      exitId: row.exitId ?? null,
      type,
      name: requiredString(row.name, `facility.name (${id})`),
      status: row.status ?? "UNKNOWN",
      floorFrom: row.floorFrom ?? "",
      floorTo: row.floorTo ?? "",
      description: row.description ?? "",
      sourceId: requiredString(row.sourceId, `facility.sourceId (${id})`),
      sourceSnapshotId: requiredString(row.sourceSnapshotId, `facility.sourceSnapshotId (${id})`),
      providerFacilityRef: requiredString(row.providerFacilityRef ?? id, `facility.providerFacilityRef (${id})`),
      providerRecordHash: requiredString(row.providerRecordHash, `facility.providerRecordHash (${id})`),
      provenanceKind: requiredString(row.provenanceKind, `facility.provenanceKind (${id})`),
      verifiedAt: timestamp(row.verifiedAt ?? row.lastVerifiedAt) ?? 0,
      retrievedAt: timestamp(row.retrievedAt) ?? 0,
      evidenceHash: requiredString(row.evidenceHash, `facility.evidenceHash (${id})`),
      statusMeaning: row.statusMeaning ?? "",
      operationalStatus: row.operationalStatus ?? "UNKNOWN",
      installationStatus: row.installationStatus ?? "UNKNOWN",
      confidence: positiveInteger(row.confidence, `facility.confidence (${id})`),
    };
  }).sort((left, right) => codepointCompare(left.id, right.id));
  const evidenceKeys = new Set();
  const evidence = pack.stationFacilityEvidence.map((row) => {
    const stationId = requiredString(row.stationId, "stationFacilityEvidence.stationId");
    const lineId = requiredString(row.lineId, "stationFacilityEvidence.lineId");
    const facilityType = requiredString(row.facilityType, `stationFacilityEvidence.facilityType (${stationId}:${lineId})`);
    if (!FACILITY_TYPES.has(facilityType)) {
      throw new Error(`unsupported canonical facility evidence type: ${facilityType}`);
    }
    const key = `${stationId}:${lineId}:${facilityType}`;
    if (evidenceKeys.has(key)) throw new Error(`duplicate canonical facility evidence: ${key}`);
    evidenceKeys.add(key);
    return {
      stationId,
      lineId,
      facilityType,
      evidenceKind: requiredString(row.evidenceKind, `stationFacilityEvidence.evidenceKind (${key})`),
      sourceId: requiredString(row.sourceId, `stationFacilityEvidence.sourceId (${key})`),
      sourceSnapshotId: requiredString(row.sourceSnapshotId, `stationFacilityEvidence.sourceSnapshotId (${key})`),
      providerRecordHash: requiredString(row.providerRecordHash, `stationFacilityEvidence.providerRecordHash (${key})`),
      evidenceHash: requiredString(row.evidenceHash, `stationFacilityEvidence.evidenceHash (${key})`),
      provenanceKind: requiredString(row.provenanceKind, `stationFacilityEvidence.provenanceKind (${key})`),
      installationStatus: row.installationStatus ?? "UNKNOWN",
      operationalStatus: row.operationalStatus ?? "UNKNOWN",
      statusMeaning: row.statusMeaning ?? "",
      confidence: positiveInteger(row.confidence, `stationFacilityEvidence.confidence (${key})`),
      verifiedAt: timestamp(row.verifiedAt) ?? 0,
      retrievedAt: timestamp(row.retrievedAt) ?? 0,
      strictRouteEligible: boolFlag(row.strictRouteEligible, `stationFacilityEvidence.strictRouteEligible (${key})`),
      strictRouteEligibleReason: row.strictRouteEligibleReason ?? "",
    };
  }).sort((left, right) => codepointCompare(
    `${left.stationId}\0${left.lineId}\0${left.facilityType}`,
    `${right.stationId}\0${right.lineId}\0${right.facilityType}`,
  ));
  return { facilities, evidence };
}

function assertApprovedFacilitySources(rows, sourceInventory) {
  const sources = new Map((sourceInventory?.sources ?? []).map((source) => [source.id, source]));
  for (const sourceId of new Set([
    ...rows.facilities.map(({ sourceId }) => sourceId),
    ...rows.evidence.map(({ sourceId }) => sourceId),
  ])) {
    const source = sources.get(sourceId);
    if (!source || source.productionUseAllowed !== true
      || source.capabilities?.facility?.productionUseAllowed !== true) {
      throw new Error(`facility source is not approved for production: ${sourceId}`);
    }
  }
}

export async function readCanonicalFacilityRows({ canonicalPath, inventoryPath }) {
  const [document, sourceInventory] = await Promise.all([
    readFile(canonicalPath, "utf8").then((text) => JSON.parse(text)),
    readFile(inventoryPath, "utf8").then((text) => JSON.parse(text)),
  ]);
  const pack = Array.isArray(document?.packs)
    ? document.packs.find(({ id }) => id === "nationwide")
    : null;
  if (!pack) throw new Error("nationwide canonical pack is missing");
  const rows = canonicalFacilityRows(pack);
  assertApprovedFacilitySources(rows, sourceInventory);
  return rows;
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(
      `facility evidence postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`,
    );
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
  const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length > 0) throw new Error("bundled datapack foreign_key_check failed");
}

function assertReplaceable(database) {
  const snapshots = database.prepare("SELECT count(*) AS count FROM facility_status_snapshots").get().count;
  if (snapshots > 0) throw new Error("bundled facility_status_snapshots references facilities; refusing replacement");
  const edges = database.prepare("SELECT count(*) AS count FROM network_edges WHERE facility_id IS NOT NULL").get().count;
  if (edges > 0) throw new Error("bundled network_edges references facilities; refusing replacement");
}

export function replaceFacilityEvidenceInDatabase(database, rows) {
  requireBundledCatalogVersion(database);
  assertReplaceable(database);
  database.exec("PRAGMA foreign_keys = ON");
  const insertFacility = database.prepare(`
    INSERT INTO facilities (
      id, station_id, exit_id, type, name, status, floor_from, floor_to, description,
      source_id, source_snapshot_id, provider_facility_ref, provider_record_hash,
      provenance_kind, verified_at, retrieved_at, evidence_hash, status_meaning,
      operational_status, installation_status, confidence
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  const insertEvidence = database.prepare(`
    INSERT INTO station_facility_evidence (
      station_id, line_id, facility_type, evidence_kind, source_id, source_snapshot_id,
      provider_record_hash, evidence_hash, provenance_kind, installation_status,
      operational_status, status_meaning, confidence, verified_at, retrieved_at,
      strict_route_eligible, strict_route_eligible_reason
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `);
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec("DELETE FROM station_facility_evidence; DELETE FROM facilities;");
    for (const row of rows.facilities) {
      insertFacility.run(
        row.id, row.stationId, row.exitId, row.type, row.name, row.status, row.floorFrom,
        row.floorTo, row.description, row.sourceId, row.sourceSnapshotId, row.providerFacilityRef,
        row.providerRecordHash, row.provenanceKind, row.verifiedAt, row.retrievedAt, row.evidenceHash,
        row.statusMeaning, row.operationalStatus, row.installationStatus, row.confidence,
      );
    }
    for (const row of rows.evidence) {
      insertEvidence.run(
        row.stationId, row.lineId, row.facilityType, row.evidenceKind, row.sourceId, row.sourceSnapshotId,
        row.providerRecordHash, row.evidenceHash, row.provenanceKind, row.installationStatus,
        row.operationalStatus, row.statusMeaning, row.confidence, row.verifiedAt, row.retrievedAt,
        row.strictRouteEligible, row.strictRouteEligibleReason,
      );
    }
    database.prepare(`
      DELETE FROM data_quality_records
      WHERE LOWER(target_type) = 'facility'
        AND target_id NOT IN (SELECT id FROM facilities)
    `).run();
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return { facilities: rows.facilities.length, evidence: rows.evidence.length };
}

function storedFacilityRows(database) {
  return {
    facilities: database.prepare(`
      SELECT id, station_id AS stationId, exit_id AS exitId, type, name, status,
        floor_from AS floorFrom, floor_to AS floorTo, description, source_id AS sourceId,
        source_snapshot_id AS sourceSnapshotId, provider_facility_ref AS providerFacilityRef,
        provider_record_hash AS providerRecordHash, provenance_kind AS provenanceKind,
        verified_at AS verifiedAt, retrieved_at AS retrievedAt, evidence_hash AS evidenceHash,
        status_meaning AS statusMeaning, operational_status AS operationalStatus,
        installation_status AS installationStatus, confidence
      FROM facilities ORDER BY id
    `).all().map((row) => ({ ...row })),
    evidence: database.prepare(`
      SELECT station_id AS stationId, line_id AS lineId, facility_type AS facilityType,
        evidence_kind AS evidenceKind, source_id AS sourceId, source_snapshot_id AS sourceSnapshotId,
        provider_record_hash AS providerRecordHash, evidence_hash AS evidenceHash,
        provenance_kind AS provenanceKind, installation_status AS installationStatus,
        operational_status AS operationalStatus, status_meaning AS statusMeaning, confidence,
        verified_at AS verifiedAt, retrieved_at AS retrievedAt,
        strict_route_eligible AS strictRouteEligible,
        strict_route_eligible_reason AS strictRouteEligibleReason
      FROM station_facility_evidence ORDER BY station_id, line_id, facility_type
    `).all().map((row) => ({ ...row })),
  };
}

export function assertBundleFacilityRows(database, rows) {
  requireBundledCatalogVersion(database);
  assertIntegrity(database);
  const stored = storedFacilityRows(database);
  if (JSON.stringify(stored.facilities) !== JSON.stringify(rows.facilities)
    || JSON.stringify(stored.evidence) !== JSON.stringify(rows.evidence)) {
    throw new Error("bundled nationwide facility evidence is stale");
  }
}

function assertBundleIdentity(index, gzipBytes, sqliteBytes) {
  const pack = index.packs?.find(({ id }) => id === "nationwide");
  if (!pack || pack.sha256 !== sha256(gzipBytes)
    || pack.sqliteSha256 !== sha256(sqliteBytes)
    || pack.byteSize !== gzipBytes.length) {
    throw new Error("bundled nationwide facility evidence pack index is stale");
  }
}

async function main() {
  const root = path.resolve(option("--root", defaultRoot));
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const canonicalPath = path.resolve(root, option("--canonical", DEFAULT_CANONICAL_PACK));
  const inventoryPath = path.resolve(root, option("--inventory", DEFAULT_INVENTORY));
  const check = process.argv.includes("--check");
  const rows = await readCanonicalFacilityRows({ canonicalPath, inventoryPath });
  const directory = await mkdtemp(path.join(os.tmpdir(), `facility-evidence-pack-${randomUUID()}-`));
  try {
    const sqlitePath = path.join(directory, "nationwide.sqlite");
    const currentGzipBytes = await readFile(packPath);
    await writeFile(sqlitePath, gunzipWithLimit(currentGzipBytes, {
      maxOutputLength: 512 * 1024 * 1024,
      label: "nationwide bundled pack",
    }));
    if (check) {
      const database = new DatabaseSync(sqlitePath, { readOnly: true });
      try {
        assertBundleFacilityRows(database, rows);
      } finally {
        database.close();
      }
      const sqliteBytes = await readFile(sqlitePath);
      assertBundleIdentity(JSON.parse(await readFile(indexPath, "utf8")), currentGzipBytes, sqliteBytes);
      return;
    }
    const database = new DatabaseSync(sqlitePath);
    try {
      replaceFacilityEvidenceInDatabase(database, rows);
      assertBundleFacilityRows(database, rows);
    } finally {
      database.close();
    }
    const sqliteBytes = await readFile(sqlitePath);
    const gzipBytes = gzipBundledPack(sqliteBytes);
    const index = JSON.parse(await readFile(indexPath, "utf8"));
    const pack = index.packs?.find(({ id }) => id === "nationwide");
    if (!pack) throw new Error("nationwide pack index entry is missing");
    Object.assign(pack, {
      sha256: sha256(gzipBytes),
      sqliteSha256: sha256(sqliteBytes),
      byteSize: gzipBytes.length,
    });
    await writeFile(packPath, gzipBytes);
    await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    process.stdout.write(`facility rows synced: ${rows.facilities.length}, evidence rows synced: ${rows.evidence.length}\n`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
