import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { DAEGU_LINES } from "./collect-daegu-datapack-sources.mjs";
import { buildDaeguTopologyDependents } from "./lib/daegu-topology-dependents.mjs";
import {
  DAEGU_STATION_EXIT_LEDGER_PATH,
  DAEGU_STATION_EXIT_SOURCE_ID,
  buildDaeguStationExitMappingLedger,
} from "./lib/daegu-station-exit-mapping-ledger.mjs";
import { integrateDaeguStationExits } from "./lib/nationwide-candidate-station-exits.mjs";
import { applyDaeguStationExitsToPack, materializeDaeguStationExits } from "./materialize-daegu-station-exits.mjs";
import { sha256 } from "../lib/hash.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const NOW = new Date("2026-12-24T15:00:00.000Z");

async function readJson(relative) {
  return JSON.parse(await readFile(path.join(root, relative), "utf8"));
}

async function loadCurrent() {
  const [inventory, snapshotBytes, baseFixture, ledgerArtifact] = await Promise.all([
    readJson("tools/datapack/source-inventory.json"),
    loadSnapshotBytes(),
    readJson("tools/datapack/release/capital-production-canonical-pack.json"),
    readJson(DAEGU_STATION_EXIT_LEDGER_PATH),
  ]);
  const source = inventory.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  return {
    inventory,
    source,
    snapshotBytes,
    snapshot: JSON.parse(snapshotBytes),
    baseFixture,
    ledgerArtifact,
  };
}

async function loadSnapshotBytes() {
  const inventory = await readJson("tools/datapack/source-inventory.json");
  const source = inventory.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  return readFile(path.join(root, source.routeMapAdmissionEvidence.snapshotPath));
}

test("대구 출구 CSV 429행을 canonical station 기준 390개 고유 station_exits 행으로 materialize한다", async () => {
  const { inventory, snapshot, snapshotBytes, baseFixture } = await loadCurrent();
  const { fixture, rows, ledger, hashes } = materializeDaeguStationExits({
    baseFixture,
    snapshot,
    snapshotSha256: sha256(snapshotBytes),
    inventory,
    now: NOW,
  });
  const pack = fixture.packs[0];
  const daeguRows = pack.stationExits.filter(({ sourceId }) => sourceId === DAEGU_STATION_EXIT_SOURCE_ID);
  assert.equal(rows.length, 390);
  assert.equal(daeguRows.length, 390);
  assert.equal(pack.stationExits.length, 391);
  assert.equal(pack.minimumTableRows.station_exits, 391);
  assert.equal(pack.requiredTables.includes("station_exits"), true);
  assert.equal(new Set(pack.stationExits.map(({ id }) => id)).size, 391);
  assert.equal(new Set(daeguRows.map(({ stationId, exitNumber }) => `${stationId}:${exitNumber}`)).size, 390);
  assert.equal(new Set(daeguRows.map(({ stationId }) => stationId)).size, 88);
  const stationIds = new Set(pack.stations.map(({ id }) => id));
  assert.ok(daeguRows.every(({ stationId }) => stationIds.has(stationId)));
  assert.ok(daeguRows.every(({ description, hasElevatorConnection, dataSourceType }) =>
    description === "" && hasElevatorConnection === false && dataSourceType === "OFFICIAL_FILE"));
  assert.ok(daeguRows.every(({ latitude, longitude }) =>
    Number.isFinite(latitude) && latitude >= 35.7 && latitude < 36.1
    && Number.isFinite(longitude) && longitude >= 128.3 && longitude < 128.9));
  assert.ok(daeguRows.every(({ sourceSnapshotId }) => sourceSnapshotId === inventory.sources
    .find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID).routeMapAdmissionEvidence.snapshotId));
  const source = pack.sourceInventory.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  assert.deepEqual(source.coverageScope.sourceDomains, ["route_map_positions", "station_exits"]);
  assert.deepEqual(source.fields, [
    "route_map_position", "route_map_label_polygon",
    "exit_number", "station_exit_latitude", "station_exit_longitude",
  ]);
  assert.equal(source.license, "공공데이터포털 이용허락범위 제한 없음");
  assert.equal(ledger.summary.lineStationCount, 91);
  assert.equal(ledger.summary.canonicalStationCount, 88);
  assert.equal(ledger.summary.topologyGapCount, 3);
  assert.equal(ledger.summary.transferDuplicatePairCount, 39);
  assert.equal(ledger.summary.excludedStationLineCount, 0);
  assert.equal(ledger.summary.excludedExitRowCount, 0);
  assert.deepEqual(ledger.topologyGaps.map(({ stationName }) => stationName), ["대구한의대병원", "부호", "하양"]);
  // stationCode 불일치는 이름 기반 원장이 흡수한다. stationCode로 추정한 매핑은 없다.
  assert.ok(ledger.stations.every(({ providerStationCode, canonicalStationCode }) =>
    providerStationCode !== canonicalStationCode));
  assert.equal(hashes.mappingLedgerSha256, inventory.sources
    .find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID).stationExitAdmissionEvidence.mappingLedgerSha256);
});

test("committed 매핑 원장 산출물은 정본 pack과 admitted snapshot에서 다시 계산한 값과 같다", async () => {
  const { inventory, snapshot, snapshotBytes, baseFixture, ledgerArtifact } = await loadCurrent();
  const source = inventory.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  const { ledger, hashes } = buildDaeguStationExitMappingLedger({
    snapshot,
    pack: baseFixture.packs[0],
    snapshotId: source.routeMapAdmissionEvidence.snapshotId,
  });
  assert.deepEqual(ledgerArtifact, ledger);
  const evidence = source.stationExitAdmissionEvidence;
  assert.equal(evidence.snapshotSha256, sha256(snapshotBytes));
  assert.equal(evidence.exitRowsSha256, snapshot.exitRowsSha256);
  assert.equal(evidence.mappingLedgerSha256, hashes.mappingLedgerSha256);
  assert.equal(evidence.aliasLedgerSha256, hashes.aliasLedgerSha256);
  assert.equal(evidence.dedupeLedgerSha256, hashes.dedupeLedgerSha256);
});

test("이름이 결속되지 않는 역은 추정 매핑하지 않고 제외한다", async () => {
  const { snapshot, baseFixture } = await loadCurrent();
  const pack = structuredClone(baseFixture.packs[0]);
  const targetStation = pack.stations.find(({ nameKo }) => nameKo === "설화명곡");
  pack.stations = pack.stations.filter(({ id }) => id !== targetStation.id);
  pack.stationLines = pack.stationLines.filter(({ stationId }) => stationId !== targetStation.id);
  const { ledger, rows } = buildDaeguStationExitMappingLedger({ snapshot, pack });
  assert.equal(ledger.summary.excludedStationLineCount, 1);
  assert.deepEqual(ledger.excludedStations.map(({ providerStationName, reasonCode }) => ({
    providerStationName,
    reasonCode,
  })), [{ providerStationName: "설화명곡", reasonCode: "CANONICAL_STATION_UNMATCHED" }]);
  assert.equal(ledger.summary.excludedExitRowCount, 8);
  assert.equal(rows.length, 382);
  assert.equal(rows.some(({ stationId }) => stationId === targetStation.id), false);
});

test("snapshot·evidence·좌표가 어긋나면 station_exits materialization을 거부한다", async () => {
  const { inventory, snapshot, snapshotBytes, baseFixture } = await loadCurrent();
  const snapshotSha256 = sha256(snapshotBytes);
  const stripped = structuredClone(snapshot);
  delete stripped.exitRows;
  delete stripped.exitRowsSha256;
  assert.throws(() => materializeDaeguStationExits({
    baseFixture, snapshot: stripped, snapshotSha256, inventory, now: NOW,
  }), /preserved exitRows/);

  const tampered = structuredClone(snapshot);
  tampered.exitRows[0].latitude += 0.00001;
  assert.throws(() => materializeDaeguStationExits({
    baseFixture, snapshot: tampered, snapshotSha256, inventory, now: NOW,
  }), /invalid Daegu route map positions snapshot/);

  const wrongEvidence = structuredClone(inventory);
  wrongEvidence.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID)
    .stationExitAdmissionEvidence.uniqueExitRowCount = 429;
  assert.throws(() => materializeDaeguStationExits({
    baseFixture, snapshot, snapshotSha256, inventory: wrongEvidence, now: NOW,
  }), /station exit admission evidence/);

  const badLedgerHash = structuredClone(inventory);
  badLedgerHash.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID)
    .stationExitAdmissionEvidence.mappingLedgerSha256 = "0".repeat(64);
  assert.throws(() => materializeDaeguStationExits({
    baseFixture, snapshot, snapshotSha256, inventory: badLedgerHash, now: NOW,
  }), /mapping ledger/);

  const expired = new Date(inventory.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID)
    .routeMapAdmissionEvidence.freshUntil);
  assert.throws(() => materializeDaeguStationExits({
    baseFixture, snapshot, snapshotSha256, inventory, now: expired,
  }), /stale or future-dated/);
});

test("topology dependent rebind는 보존된 exitRows를 유지하고 stationExit evidence의 snapshot 결속을 갱신한다", async () => {
  const { inventory, source, snapshotBytes } = await loadCurrent();
  const topologySnapshots = {};
  const topologyInputs = [];
  for (const line of DAEGU_LINES) {
    const topologySource = inventory.sources.find(({ id }) => id === `daegu-line${line.lineNumber}-route-topology`);
    const absolute = path.join(root, topologySource.topologyAdmissionEvidence.snapshotPath);
    const bytes = await readFile(absolute);
    const snapshot = JSON.parse(bytes);
    topologySnapshots[line.lineNumber] = snapshot;
    topologyInputs.push({ sourceId: topologySource.id, absolute, bytes, snapshot });
  }
  const csvInputs = await Promise.all(source.routeMapAdmissionEvidence.datasetIds.map(async (datasetId) => {
    const absolute = path.join(root, "tools/datapack/fixtures/daegu-route-map-positions-raw", `data-go-${datasetId}.csv`);
    return { datasetId, absolute, bytes: await readFile(absolute) };
  }));
  const dependents = buildDaeguTopologyDependents({
    inventory,
    topologySnapshots,
    topologyInputs,
    mapSnapshotAbsolute: path.join(root, source.routeMapAdmissionEvidence.snapshotPath),
    mapSnapshotBytes: snapshotBytes,
    csvInputs,
  });
  const reboundSource = dependents.inventory.sources.find(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  const reboundSnapshot = JSON.parse(dependents.snapshot.bytes);
  assert.equal(reboundSnapshot.exitRows.length, 429);
  assert.equal(reboundSnapshot.exitRowsSha256, JSON.parse(snapshotBytes).exitRowsSha256);
  assert.deepEqual(reboundSnapshot.exitRows, JSON.parse(snapshotBytes).exitRows);
  assert.equal(reboundSource.routeMapAdmissionEvidence.snapshotId, dependents.snapshot.snapshotId);
  assert.equal(reboundSource.stationExitAdmissionEvidence.snapshotId, dependents.snapshot.snapshotId);
  assert.equal(reboundSource.stationExitAdmissionEvidence.snapshotSha256, dependents.snapshot.snapshotSha256);
  assert.equal(reboundSource.stationExitAdmissionEvidence.snapshotPath, dependents.snapshot.relative);
});

test("후보 prepare 통합은 승인 snapshot을 읽어 finalPack에 station_exits를 추가한다", async () => {
  const { inventory, snapshotBytes, baseFixture } = await loadCurrent();
  const pack = structuredClone(baseFixture.packs[0]);
  const result = await integrateDaeguStationExits({
    finalPack: pack,
    sourceInventory: inventory,
    read: (relative) => readFile(path.join(root, relative)),
    evaluatedAt: NOW.toISOString(),
  });
  assert.equal(result.exitRows, 390);
  assert.equal(pack.stationExits.filter(({ sourceId }) => sourceId === DAEGU_STATION_EXIT_SOURCE_ID).length, 390);
  assert.equal(pack.minimumTableRows.station_exits, 391);
  assert.equal(pack.sourceInventory.some(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID), true);
  assert.equal(JSON.parse(snapshotBytes).exitRows.length, 429);
  const duplicatePack = structuredClone(pack);
  assert.throws(() => applyDaeguStationExitsToPack({
    pack: duplicatePack,
    snapshot: JSON.parse(snapshotBytes),
    snapshotSha256: sha256(snapshotBytes),
    inventory,
    now: NOW,
  }), /already exists/);
});
