import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  assertBundleFacilityRows,
  canonicalFacilityRows,
  readCanonicalFacilityRows,
  replaceFacilityEvidenceInDatabase,
} from "./apply-facility-evidence-to-bundled-pack.mjs";

function facility(overrides = {}) {
  return {
    id: "facility-sangnoksu-elevator-1",
    stationId: "station-sangnoksu",
    exitId: null,
    type: "ELEVATOR",
    name: "상록수역 ELEVATOR 1",
    status: "UNKNOWN",
    floorFrom: "1F",
    floorTo: "",
    description: "대합실",
    sourceId: "kric-station-convenience-standard",
    sourceSnapshotId: "kric-station-convenience-standard-20261221T085009770Z",
    providerFacilityRef: "KR:4:448:EV:0f3d",
    providerRecordHash: "a".repeat(64),
    provenanceKind: "OFFICIAL_SOURCE",
    verifiedAt: "2026-12-21T08:50:09.770Z",
    retrievedAt: "2026-12-21T08:50:09.770Z",
    evidenceHash: "b".repeat(64),
    statusMeaning: "STATIC_LOCATION",
    operationalStatus: "UNKNOWN",
    installationStatus: "INSTALLED",
    confidence: 100,
    ...overrides,
  };
}

function evidence(overrides = {}) {
  return {
    stationId: "station-sangnoksu",
    lineId: "seoul-4",
    facilityType: "ELEVATOR",
    evidenceKind: "EXISTS",
    sourceId: "kric-station-convenience-standard",
    sourceSnapshotId: "kric-station-convenience-standard-20261221T085009770Z",
    providerRecordHash: "a".repeat(64),
    evidenceHash: "b".repeat(64),
    provenanceKind: "OFFICIAL_SOURCE",
    installationStatus: "INSTALLED",
    operationalStatus: "UNKNOWN",
    statusMeaning: "STATIC_LOCATION",
    confidence: 100,
    verifiedAt: "2026-12-21T08:50:09.770Z",
    retrievedAt: "2026-12-21T08:50:09.770Z",
    strictRouteEligible: false,
    strictRouteEligibleReason: "",
    ...overrides,
  };
}

function bundleDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    PRAGMA user_version = 19;
    CREATE TABLE facilities (
      id TEXT PRIMARY KEY, station_id TEXT NOT NULL, exit_id TEXT, type TEXT NOT NULL,
      name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'UNKNOWN', floor_from TEXT NOT NULL DEFAULT '',
      floor_to TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', source_id TEXT NOT NULL DEFAULT '',
      source_snapshot_id TEXT NOT NULL DEFAULT '', provider_facility_ref TEXT NOT NULL DEFAULT '',
      provider_record_hash TEXT NOT NULL DEFAULT '', provenance_kind TEXT NOT NULL DEFAULT 'UNKNOWN',
      verified_at INTEGER NOT NULL DEFAULT 0, retrieved_at INTEGER NOT NULL DEFAULT 0,
      evidence_hash TEXT NOT NULL DEFAULT '', status_meaning TEXT NOT NULL DEFAULT '',
      operational_status TEXT NOT NULL DEFAULT 'UNKNOWN', installation_status TEXT NOT NULL DEFAULT 'UNKNOWN',
      confidence INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE station_facility_evidence (
      station_id TEXT NOT NULL, line_id TEXT NOT NULL, facility_type TEXT NOT NULL,
      evidence_kind TEXT NOT NULL, source_id TEXT NOT NULL, source_snapshot_id TEXT NOT NULL,
      provider_record_hash TEXT NOT NULL, evidence_hash TEXT NOT NULL, provenance_kind TEXT NOT NULL,
      installation_status TEXT NOT NULL DEFAULT 'UNKNOWN', operational_status TEXT NOT NULL DEFAULT 'UNKNOWN',
      status_meaning TEXT NOT NULL DEFAULT '', confidence INTEGER NOT NULL DEFAULT 0,
      verified_at INTEGER NOT NULL DEFAULT 0, retrieved_at INTEGER NOT NULL DEFAULT 0,
      strict_route_eligible INTEGER NOT NULL DEFAULT 0, strict_route_eligible_reason TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (station_id, line_id, facility_type)
    );
    CREATE TABLE facility_status_snapshots (id TEXT PRIMARY KEY, facility_id TEXT NOT NULL);
    CREATE TABLE network_edges (id TEXT PRIMARY KEY, facility_id TEXT);
    CREATE TABLE data_quality_records (
      id TEXT PRIMARY KEY, target_type TEXT NOT NULL, target_id TEXT NOT NULL
    );
  `);
  return database;
}

test("canonicalFacilityRows normalizes canonical rows to SQLite-ready values and sorts keys", () => {
  const rows = canonicalFacilityRows({
    facilities: [facility({ id: "facility-z" }), facility()],
    stationFacilityEvidence: [evidence({ facilityType: "WHEELCHAIR_LIFT" }), evidence()],
  });
  assert.deepEqual(rows.facilities.map(({ id }) => id), ["facility-sangnoksu-elevator-1", "facility-z"]);
  assert.equal(rows.facilities[0].verifiedAt, Math.floor(Date.parse("2026-12-21T08:50:09.770Z") / 1000));
  assert.deepEqual(rows.evidence.map(({ facilityType }) => facilityType), ["ELEVATOR", "WHEELCHAIR_LIFT"]);
  assert.equal(rows.evidence[0].strictRouteEligible, 0);
});

test("canonicalFacilityRows accepts approved convenience facility types", () => {
  for (const type of ["CUSTOMER_CENTER", "NURSING_ROOM", "WHEELCHAIR_CHARGER", "TOILET", "ACCESSIBLE_TOILET"]) {
    const rows = canonicalFacilityRows({
      facilities: [facility({ type })],
      stationFacilityEvidence: [evidence({ facilityType: type })],
    });
    assert.equal(rows.facilities[0].type, type);
    assert.equal(rows.evidence[0].facilityType, type);
  }
});

test("canonicalFacilityRows rejects missing, unsupported, and duplicate rows", () => {
  assert.throws(() => canonicalFacilityRows({ facilities: [], stationFacilityEvidence: [evidence()] }), /missing/);
  assert.throws(
    () => canonicalFacilityRows({ facilities: [facility({ type: "RAMP" })], stationFacilityEvidence: [evidence()] }),
    /unsupported canonical facility type/,
  );
  assert.throws(
    () => canonicalFacilityRows({
      facilities: [facility(), facility()],
      stationFacilityEvidence: [evidence()],
    }),
    /duplicate canonical facility id/,
  );
  assert.throws(
    () => canonicalFacilityRows({
      facilities: [facility()],
      stationFacilityEvidence: [evidence(), evidence()],
    }),
    /duplicate canonical facility evidence/,
  );
});

test("readCanonicalFacilityRows rejects facility sources without production approval", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "facility-evidence-source-"));
  try {
    const canonicalPath = path.join(directory, "canonical.json");
    const inventoryPath = path.join(directory, "inventory.json");
    writeFileSync(canonicalPath, JSON.stringify({
      packs: [{ id: "nationwide", facilities: [facility()], stationFacilityEvidence: [evidence()] }],
    }));
    writeFileSync(inventoryPath, JSON.stringify({
      sources: [{
        id: "kric-station-convenience-standard",
        productionUseAllowed: false,
        capabilities: { facility: { productionUseAllowed: true } },
      }],
    }));
    await assert.rejects(
      readCanonicalFacilityRows({ canonicalPath, inventoryPath }),
      /not approved for production/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("replaceFacilityEvidenceInDatabase swaps facility rows, cleans orphan quality records, and verifies", () => {
  const database = bundleDatabase();
  try {
    database.exec(`
      INSERT INTO facilities (id, station_id, type, name) VALUES ('legacy-facility', 'station-sangnoksu', 'ELEVATOR', 'old');
      INSERT INTO station_facility_evidence (station_id, line_id, facility_type, evidence_kind, source_id, source_snapshot_id, provider_record_hash, evidence_hash, provenance_kind)
      VALUES ('station-sangnoksu', 'seoul-4', 'ELEVATOR', 'EXISTS', 'old', 'old', 'x', 'y', 'OFFICIAL_SOURCE');
      INSERT INTO data_quality_records VALUES ('quality-legacy', 'facility', 'legacy-facility');
      INSERT INTO data_quality_records VALUES ('quality-exit', 'station_exit', 'exit-1');
    `);
    const rows = canonicalFacilityRows({ facilities: [facility()], stationFacilityEvidence: [evidence()] });
    assert.deepEqual(replaceFacilityEvidenceInDatabase(database, rows), { facilities: 1, evidence: 1 });
    assert.deepEqual(database.prepare("SELECT id FROM facilities").all().map(({ id }) => id), ["facility-sangnoksu-elevator-1"]);
    assert.deepEqual(database.prepare("SELECT id FROM data_quality_records").all().map(({ id }) => id), ["quality-exit"]);
    assert.doesNotThrow(() => assertBundleFacilityRows(database, rows));
    assert.throws(
      () => assertBundleFacilityRows(database, canonicalFacilityRows({
        facilities: [facility({ name: "different" })],
        stationFacilityEvidence: [evidence()],
      })),
      /facility evidence is stale/,
    );
  } finally {
    database.close();
  }
});

test("replaceFacilityEvidenceInDatabase refuses when another table references bundled facilities", () => {
  const database = bundleDatabase();
  try {
    database.exec("INSERT INTO network_edges (id, facility_id) VALUES ('edge-1', 'legacy-facility')");
    const rows = canonicalFacilityRows({ facilities: [facility()], stationFacilityEvidence: [evidence()] });
    assert.throws(
      () => replaceFacilityEvidenceInDatabase(database, rows),
      /network_edges references facilities/,
    );
  } finally {
    database.close();
  }
});

test("tracked bundled pack facility evidence matches the canonical production pack", () => {
  execFileSync(
    process.execPath,
    [path.resolve(import.meta.dirname, "apply-facility-evidence-to-bundled-pack.mjs"), "--check"],
    { stdio: "pipe" },
  );
});
