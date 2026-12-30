import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  assertBundleStationExitRows,
  canonicalStationExitRows,
  readCanonicalStationExitRows,
  replaceStationExitRowsInDatabase,
} from "./apply-station-exits-to-bundled-pack.mjs";

function exitRow(overrides = {}) {
  return {
    id: "exit-daegu-station-a-1",
    stationId: "station-a",
    exitNumber: "1",
    description: "",
    latitude: 35.8,
    longitude: 128.5,
    hasElevatorConnection: false,
    sourceId: "daegu-transportation-route-map-positions",
    sourceSnapshotId: "daegu-transportation-route-map-positions-snapshot",
    dataSourceType: "OFFICIAL_FILE",
    lastVerifiedAt: "2026-07-24T03:00:00.000Z",
    ...overrides,
  };
}

function bundleDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    PRAGMA user_version = 19;
    CREATE TABLE stations (id TEXT PRIMARY KEY);
    INSERT INTO stations VALUES ('station-a'), ('station-b');
    CREATE TABLE station_exits (
      id TEXT PRIMARY KEY,
      station_id TEXT NOT NULL,
      exit_number TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      latitude REAL,
      longitude REAL,
      has_elevator_connection INTEGER NOT NULL DEFAULT 0,
      source_id TEXT NOT NULL DEFAULT '',
      source_snapshot_id TEXT NOT NULL DEFAULT '',
      data_source_type TEXT NOT NULL DEFAULT 'OFFICIAL_FILE',
      last_verified_at INTEGER,
      FOREIGN KEY (station_id) REFERENCES stations(id)
    );
    CREATE TABLE data_quality_records (
      id TEXT PRIMARY KEY, target_type TEXT NOT NULL, target_id TEXT NOT NULL
    );
  `);
  return database;
}

test("canonicalStationExitRows는 정본 행을 SQLite 값으로 정규화하고 출구 id·역/번호 중복을 거부한다", () => {
  const rows = canonicalStationExitRows({
    stationExits: [
      exitRow({ id: "exit-z", stationId: "station-b" }),
      exitRow({ id: "exit-a", stationId: "station-a", hasElevatorConnection: true }),
    ],
  });
  assert.deepEqual(rows.map(({ id }) => id), ["exit-a", "exit-z"]);
  assert.equal(rows[0].hasElevatorConnection, 1);
  assert.equal(rows[0].lastVerifiedAt, Math.floor(Date.parse("2026-07-24T03:00:00.000Z") / 1000));
  assert.throws(() => canonicalStationExitRows({ stationExits: [exitRow(), exitRow()] }), /duplicate canonical station exit id/);
  assert.throws(
    () => canonicalStationExitRows({
      stationExits: [exitRow(), exitRow({ id: "exit-other" })],
    }),
    /duplicate canonical station exit station\/number/,
  );
  assert.throws(() => canonicalStationExitRows({}), /missing/);
});

test("replaceStationExitRowsInDatabase는 출구 행과 고아 품질 기록만 교체하고 검증한다", () => {
  const database = bundleDatabase();
  try {
    database.exec(`
      INSERT INTO station_exits VALUES ('old-exit', 'station-a', '9', 'old', 35.8, 128.5, 0, 'old', 'old', 'OFFICIAL_FILE', 1);
      INSERT INTO data_quality_records VALUES ('quality-old-exit', 'station_exit', 'old-exit');
      INSERT INTO data_quality_records VALUES ('quality-facility', 'facility', 'facility-a');
    `);
    const rows = canonicalStationExitRows({
      stationExits: [exitRow(), exitRow({ id: "exit-daegu-station-b-2", stationId: "station-b", exitNumber: "2" })],
    });
    assert.deepEqual(replaceStationExitRowsInDatabase(database, rows), { stationExits: 2 });
    assert.deepEqual(database.prepare("SELECT id FROM station_exits ORDER BY id").all().map(({ id }) => id),
      ["exit-daegu-station-a-1", "exit-daegu-station-b-2"]);
    assert.deepEqual(database.prepare("SELECT id FROM data_quality_records").all().map(({ id }) => id),
      ["quality-facility"]);
    assert.doesNotThrow(() => assertBundleStationExitRows(database, rows));
    assert.throws(
      () => assertBundleStationExitRows(database, canonicalStationExitRows({
        stationExits: [exitRow({ latitude: 35.81 })],
      })),
      /station exits are stale/,
    );
  } finally {
    database.close();
  }
});

test("readCanonicalStationExitRows는 production 승인 없는 station_exits 원천을 거부한다", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "station-exit-source-"));
  try {
    const canonicalPath = path.join(directory, "canonical.json");
    const inventoryPath = path.join(directory, "inventory.json");
    writeFileSync(canonicalPath, JSON.stringify({
      packs: [{ id: "nationwide", stationExits: [exitRow()] }],
    }));
    writeFileSync(inventoryPath, JSON.stringify({
      sources: [{
        id: "daegu-transportation-route-map-positions",
        productionUseAllowed: false,
        coverageScope: { sourceDomains: ["station_exits"] },
        stationExitAdmissionEvidence: {},
      }],
    }));
    await assert.rejects(
      readCanonicalStationExitRows({ canonicalPath, inventoryPath }),
      /not approved for production/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("readCanonicalStationExitRows는 미등록 station_exits 원천을 거부하고 내부 baseline만 허용한다", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "station-exit-source-unknown-"));
  try {
    const canonicalPath = path.join(directory, "canonical.json");
    const inventoryPath = path.join(directory, "inventory.json");
    writeFileSync(inventoryPath, JSON.stringify({ sources: [] }));
    writeFileSync(canonicalPath, JSON.stringify({
      packs: [{ id: "nationwide", stationExits: [exitRow({ sourceId: "unknown-exit-source" })] }],
    }));
    await assert.rejects(
      readCanonicalStationExitRows({ canonicalPath, inventoryPath }),
      /not in the source inventory/,
    );
    writeFileSync(canonicalPath, JSON.stringify({
      packs: [{
        id: "nationwide",
        stationExits: [exitRow({
          sourceId: "baseline-exit-source-capital",
          sourceSnapshotId: "baseline-exit-source-capital-20260619",
        })],
      }],
    }));
    await assert.doesNotReject(readCanonicalStationExitRows({ canonicalPath, inventoryPath }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("tracked bundled pack station_exits는 canonical production pack과 같다", () => {
  execFileSync(
    process.execPath,
    [path.resolve(import.meta.dirname, "apply-station-exits-to-bundled-pack.mjs"), "--check"],
    { stdio: "pipe" },
  );
});
