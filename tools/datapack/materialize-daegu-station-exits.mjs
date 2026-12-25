#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { DAEGU_LINES } from "./collect-daegu-datapack-sources.mjs";
import { validateDaeguRouteMapPositionsSnapshot } from "./collect-daegu-route-map-positions.mjs";
import {
  DAEGU_STATION_EXIT_DOMAIN,
  DAEGU_STATION_EXIT_FIELDS_PROVIDED,
  DAEGU_STATION_EXIT_SOURCE_ID,
  buildDaeguStationExitMappingLedger,
} from "./lib/daegu-station-exit-mapping-ledger.mjs";
import { assertRouteMapAdmissionFreshness } from "./lib/route-map-admission-freshness.mjs";
import { sha256 } from "../lib/hash.mjs";

const SOURCE_ID = DAEGU_STATION_EXIT_SOURCE_ID;
const PACK_ID = "nationwide-daegu-station-exits";
const OPERATOR_ID = "daegu-transportation";
const LINE_IDS = Object.freeze(DAEGU_LINES.map(({ lineId }) => lineId));
const EXPECTED_RAW_EXIT_ROW_COUNT = 429;
const EXPECTED_UNIQUE_EXIT_ROW_COUNT = 390;
const EXPECTED_LINE_STATION_COUNT = 91;
const EXPECTED_CANONICAL_STATION_COUNT = 88;
const EXPECTED_TOPOLOGY_GAP_COUNT = 3;
const EXPECTED_TRANSFER_DUPLICATE_PAIR_COUNT = 39;
const EXPECTED_COVERAGE_SCOPE = Object.freeze({
  regionIds: ["daegu"],
  operatorIds: [OPERATOR_ID],
  lineIds: [...LINE_IDS],
  sourceDomains: ["route_map_positions", DAEGU_STATION_EXIT_DOMAIN],
});
const STATION_EXIT_EVIDENCE_KEYS = Object.freeze([
  "issue",
  "admissionKind",
  "materializer",
  "verificationTest",
  "snapshotId",
  "snapshotPath",
  "snapshotSha256",
  "exitRowsSha256",
  "capturedAt",
  "freshUntil",
  "observedDataUpdatedAt",
  "rawExitRowCount",
  "uniqueExitRowCount",
  "lineStationCount",
  "canonicalStationCount",
  "excludedStationLineCount",
  "excludedExitRowCount",
  "topologyGapCount",
  "transferDuplicatePairCount",
  "mappingLedgerSha256",
  "aliasLedgerSha256",
  "dedupeLedgerSha256",
  "licenseType",
  "attribution",
]);

export function validateDaeguStationExitSource({ inventory, snapshot, snapshotSha256, now = new Date() } = {}) {
  validateDaeguRouteMapPositionsSnapshot(snapshot);
  if (!Array.isArray(snapshot.exitRows) || !/^[a-f0-9]{64}$/.test(snapshot.exitRowsSha256 ?? "")) {
    throw new Error("Daegu station exit snapshot requires preserved exitRows and exitRowsSha256");
  }
  const source = inventory?.sources?.find(({ id }) => id === SOURCE_ID);
  if (!source) throw new Error(`${SOURCE_ID} inventory source is missing`);
  const routeMap = source.routeMapAdmissionEvidence;
  const exitEvidence = source.stationExitAdmissionEvidence;
  if (!/^[a-f0-9]{64}$/.test(snapshotSha256 ?? "") || routeMap?.snapshotSha256 !== snapshotSha256
    || snapshot.exitRowsSha256 !== sha256(JSON.stringify(snapshot.exitRows))) {
    throw new Error("Daegu station exit snapshot byte identity mismatch");
  }
  const observedNow = assertRouteMapAdmissionFreshness(routeMap, now, SOURCE_ID);
  const snapshotId = `${SOURCE_ID}-${snapshotSha256}`;
  if (source.productionUseAllowed !== true
    || source.license?.type !== "PUBLIC_DATA_FREE_USE"
    || source.license?.name !== "공공데이터포털 이용허락범위 제한 없음"
    || source.license?.attribution !== "대구교통공사 · 공공데이터포털 이용허락범위 제한 없음"
    || source.license?.commercialUseAllowed !== true
    || source.license?.derivativeWorkAllowed !== true
    || source.license?.redistributionAllowed !== true
    || JSON.stringify(source.coverageScope) !== JSON.stringify(EXPECTED_COVERAGE_SCOPE)
    || JSON.stringify(source.fieldsProvided) !== JSON.stringify(DAEGU_STATION_EXIT_FIELDS_PROVIDED)
    || routeMap?.issue !== 2473
    || routeMap?.admissionKind !== "official-file-latlon"
    || routeMap?.materializer !== "tools/datapack/materialize-daegu-route-map-positions.mjs"
    || routeMap?.verificationTest !== "tools/datapack/materialize-daegu-route-map-positions.test.mjs"
    || routeMap?.snapshotId !== snapshotId
    || routeMap?.snapshotPath !== `tools/datapack/sources/${snapshotId}.json`
    || routeMap?.capturedAt !== snapshot.capturedAt
    || routeMap?.stationCount !== snapshot.stationCount
    || routeMap?.rawStationCount !== snapshot.rawStationCount
    || routeMap?.quarantinedCount !== snapshot.quarantinedCount
    || routeMap?.exitRowCount !== snapshot.exitRowCount
    || JSON.stringify(routeMap?.datasetIds) !== JSON.stringify(snapshot.datasetIds)
    || routeMap?.rawSha256 !== snapshot.rawSha256
    || routeMap?.positionsSha256 !== snapshot.positionsSha256
    || routeMap?.observedDataUpdatedAt !== snapshot.observedDataUpdatedAt
    || JSON.stringify(routeMap?.lineIds) !== JSON.stringify(snapshot.lineIds)
    || JSON.stringify(routeMap?.lineStationCounts) !== JSON.stringify(snapshot.lineStationCounts)
    || routeMap?.topologySourceId !== "daegu-transportation-route-map-topology-lineage"
    || JSON.stringify(routeMap?.topologyLineages) !== JSON.stringify(snapshot.topologyLineages)
    || routeMap?.topologyContentSha256 !== sha256(JSON.stringify(routeMap.topologyLineages))) {
    throw new Error(`${SOURCE_ID} route map inventory evidence does not match snapshot for station exits`);
  }
  if (!exitEvidence || typeof exitEvidence !== "object" || Array.isArray(exitEvidence)
    || Object.keys(exitEvidence).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\0")
      !== [...STATION_EXIT_EVIDENCE_KEYS].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).join("\0")
    || exitEvidence.issue !== 2473
    || exitEvidence.admissionKind !== "official-file-station-exits"
    || exitEvidence.materializer !== "tools/datapack/materialize-daegu-station-exits.mjs"
    || exitEvidence.verificationTest !== "tools/datapack/materialize-daegu-station-exits.test.mjs"
    || exitEvidence.snapshotId !== snapshotId
    || exitEvidence.snapshotPath !== `tools/datapack/sources/${snapshotId}.json`
    || exitEvidence.snapshotSha256 !== snapshotSha256
    || exitEvidence.exitRowsSha256 !== snapshot.exitRowsSha256
    || exitEvidence.capturedAt !== snapshot.capturedAt
    || exitEvidence.freshUntil !== routeMap.freshUntil
    || exitEvidence.observedDataUpdatedAt !== snapshot.observedDataUpdatedAt
    || exitEvidence.rawExitRowCount !== EXPECTED_RAW_EXIT_ROW_COUNT
    || exitEvidence.uniqueExitRowCount !== EXPECTED_UNIQUE_EXIT_ROW_COUNT
    || exitEvidence.lineStationCount !== EXPECTED_LINE_STATION_COUNT
    || exitEvidence.canonicalStationCount !== EXPECTED_CANONICAL_STATION_COUNT
    || exitEvidence.excludedStationLineCount !== 0
    || exitEvidence.excludedExitRowCount !== 0
    || exitEvidence.topologyGapCount !== EXPECTED_TOPOLOGY_GAP_COUNT
    || exitEvidence.transferDuplicatePairCount !== EXPECTED_TRANSFER_DUPLICATE_PAIR_COUNT
    || exitEvidence.licenseType !== source.license.type
    || exitEvidence.attribution !== source.license.attribution
    || !/^[a-f0-9]{64}$/.test(exitEvidence.mappingLedgerSha256 ?? "")
    || !/^[a-f0-9]{64}$/.test(exitEvidence.aliasLedgerSha256 ?? "")
    || !/^[a-f0-9]{64}$/.test(exitEvidence.dedupeLedgerSha256 ?? "")
    || !Number.isFinite(observedNow) || observedNow < Date.parse(snapshot.capturedAt)) {
    throw new Error(`${SOURCE_ID} station exit admission evidence does not match snapshot`);
  }
  return { source, routeMapEvidence: routeMap, stationExitEvidence: exitEvidence };
}

export function applyDaeguStationExitsToPack({ pack, snapshot, snapshotSha256, inventory, now = new Date() } = {}) {
  if (!pack || !Array.isArray(pack.sourceInventory) || !Array.isArray(pack.stations) || !Array.isArray(pack.stationLines)) {
    throw new Error("Daegu station exits require a production catalog pack");
  }
  const { source, routeMapEvidence, stationExitEvidence } = validateDaeguStationExitSource({
    inventory, snapshot, snapshotSha256, now,
  });
  if (!pack.operators?.some(({ id }) => id === OPERATOR_ID)) {
    throw new Error("Daegu station exits require daegu-transportation operator pack");
  }
  if (pack.sourceInventory.some(({ id }) => id === SOURCE_ID)) {
    throw new Error(`${SOURCE_ID} already exists`);
  }
  const { ledger, rows: exitRows, hashes } = buildDaeguStationExitMappingLedger({ snapshot, pack });
  const summary = ledger.summary;
  if (summary.rawExitRowCount !== EXPECTED_RAW_EXIT_ROW_COUNT
    || summary.uniqueExitRowCount !== EXPECTED_UNIQUE_EXIT_ROW_COUNT
    || summary.lineStationCount !== EXPECTED_LINE_STATION_COUNT
    || summary.canonicalStationCount !== EXPECTED_CANONICAL_STATION_COUNT
    || summary.excludedStationLineCount !== 0
    || summary.excludedExitRowCount !== 0
    || summary.topologyGapCount !== EXPECTED_TOPOLOGY_GAP_COUNT
    || summary.transferDuplicatePairCount !== EXPECTED_TRANSFER_DUPLICATE_PAIR_COUNT
    || stationExitEvidence.rawExitRowCount !== summary.rawExitRowCount
    || stationExitEvidence.uniqueExitRowCount !== summary.uniqueExitRowCount
    || stationExitEvidence.lineStationCount !== summary.lineStationCount
    || stationExitEvidence.canonicalStationCount !== summary.canonicalStationCount
    || stationExitEvidence.excludedStationLineCount !== summary.excludedStationLineCount
    || stationExitEvidence.excludedExitRowCount !== summary.excludedExitRowCount
    || stationExitEvidence.topologyGapCount !== summary.topologyGapCount
    || stationExitEvidence.transferDuplicatePairCount !== summary.transferDuplicatePairCount
    || stationExitEvidence.mappingLedgerSha256 !== hashes.mappingLedgerSha256
    || stationExitEvidence.aliasLedgerSha256 !== hashes.aliasLedgerSha256
    || stationExitEvidence.dedupeLedgerSha256 !== hashes.dedupeLedgerSha256) {
    throw new Error("Daegu station exit mapping ledger does not match admission evidence");
  }
  const coveredLineIds = new Set(ledger.stations.map(({ lineId }) => lineId));
  if (LINE_IDS.some((lineId) => !coveredLineIds.has(lineId))) {
    throw new Error("Daegu station exit mapping ledger is missing line coverage");
  }
  const existingExits = pack.stationExits ?? [];
  const ids = new Set(existingExits.map(({ id }) => id));
  const stationExitKeys = new Set(existingExits.map(({ stationId, exitNumber }) => `${stationId}\0${exitNumber}`));
  const rows = exitRows.map(({ stationId, exitNumber, latitude, longitude }) => {
    const id = `exit-daegu-${stationId}-${exitNumber}`;
    const key = `${stationId}\0${exitNumber}`;
    if (ids.has(id)) throw new Error(`Daegu station exit id collision: ${id}`);
    if (stationExitKeys.has(key)) throw new Error(`Daegu station exit station/number collision: ${stationId}:${exitNumber}`);
    ids.add(id);
    stationExitKeys.add(key);
    return {
      id,
      stationId,
      exitNumber,
      description: "",
      latitude,
      longitude,
      hasElevatorConnection: false,
      sourceId: SOURCE_ID,
      sourceSnapshotId: routeMapEvidence.snapshotId,
      dataSourceType: "OFFICIAL_FILE",
      lastVerifiedAt: snapshot.capturedAt,
    };
  });
  if (rows.length !== EXPECTED_UNIQUE_EXIT_ROW_COUNT) {
    throw new Error(`Daegu station exit materialized row count mismatch: ${rows.length}`);
  }
  pack.sourceInventory.push(packSource(source, snapshot));
  pack.stationExits = [...existingExits, ...rows];
  pack.requiredTables = [...new Set([...(pack.requiredTables ?? []), "station_exits"])];
  pack.minimumTableRows = {
    ...pack.minimumTableRows,
    station_exits: pack.stationExits.length,
  };
  return { rows, ledger, hashes };
}

export function materializeDaeguStationExits({
  baseFixture,
  snapshot,
  snapshotSha256,
  inventory,
  now = new Date(),
} = {}) {
  const fixture = structuredClone(baseFixture);
  const pack = fixture.packs?.[0];
  if (!pack || fixture.packs.length !== 1 || pack.artifactKind !== "production") {
    throw new Error("Daegu station exits require one cumulative production pack");
  }
  const { rows, ledger, hashes } = applyDaeguStationExitsToPack({
    pack, snapshot, snapshotSha256, inventory, now,
  });
  const source = inventory.sources.find(({ id }) => id === SOURCE_ID);
  const version = compactSeoulDate(snapshot.capturedAt);
  const composition = sha256(JSON.stringify({
    previousPackId: pack.id,
    snapshotId: `${SOURCE_ID}-${snapshotSha256}`,
    exitRowsSha256: snapshot.exitRowsSha256,
    mappingLedgerSha256: hashes.mappingLedgerSha256,
    materializedCount: rows.length,
    source,
    contentSha256: materializedDaeguStationExitPackContentHash(pack, version),
  }));
  pack.id = `${PACK_ID}-${composition}`;
  pack.version = version;
  pack.url = `https://objectstorage.ap-seoul-1.oraclecloud.com/n/axvym6vk8g7i/b/easysubway-datapacks/o/catalog/${pack.id}-v${version}.sqlite.gz`;
  fixture.manifest.activePack = { id: pack.id, version };
  return { fixture, rows, ledger, hashes };
}

export function materializedDaeguStationExitPackContentHash(pack, version) {
  const content = { ...pack };
  delete content.id;
  delete content.version;
  delete content.url;
  return sha256(JSON.stringify({ version, content }));
}

function packSource(source, snapshot) {
  return {
    id: source.id,
    owner: source.owner,
    url: source.datasetUrl,
    license: source.license.name,
    licenseStatus: "redistributable",
    redistributionAllowed: true,
    updateFrequency: source.updateFrequency,
    updatedAt: snapshot.capturedAt,
    fields: [...source.fieldsProvided],
    coverageScope: structuredClone(source.coverageScope),
  };
}

function compactSeoulDate(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}${parts.month}${parts.day}`;
}

function parseArgs(argv) {
  const expected = ["--base-fixture", "--snapshot", "--inventory", "--output"];
  if (argv.length !== expected.length * 2 || expected.some((flag, index) => argv[index * 2] !== flag)
    || !path.isAbsolute(argv.at(-1))) {
    throw new Error("usage: materialize-daegu-station-exits.mjs --base-fixture <json> --snapshot <json> --inventory <json> --output <absolute.json>");
  }
  return Object.fromEntries(expected.map((flag, index) => [flag.slice(2), argv[index * 2 + 1]]));
}

async function main(argv) {
  const args = parseArgs(argv);
  const [baseFixture, snapshotBytes, inventory] = await Promise.all([
    readFile(args["base-fixture"], "utf8").then(JSON.parse),
    readFile(args.snapshot),
    readFile(args.inventory, "utf8").then(JSON.parse),
  ]);
  const snapshot = JSON.parse(snapshotBytes);
  const result = materializeDaeguStationExits({
    baseFixture,
    snapshot,
    snapshotSha256: sha256(snapshotBytes),
    inventory,
  });
  await writeFile(args.output, `${JSON.stringify(result.fixture, null, 2)}\n`);
  console.log(`Daegu station exits materialized: rows=${result.rows.length} canonicalStations=${result.ledger.summary.canonicalStationCount}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Daegu station exit materialization failed");
    process.exitCode = 1;
  }
}
