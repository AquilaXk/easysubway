import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  ITX_FARE_SOURCE_ID,
  buildItxFareQuotes,
  insertCapitalSubwayFareRows,
  insertItxFareQuotes,
  loadCapitalSubwayFareRules,
  validateCapitalSubwayFareRules,
} from "./fare-source-rules.mjs";
import { admittedItxTimetableSource } from "./datapack-itx-admission.mjs";

const root = path.resolve(import.meta.dirname, "../../..");

function fareSchema(database) {
  database.exec(`
    CREATE TABLE stations (id TEXT PRIMARY KEY, region TEXT NOT NULL);
    CREATE TABLE station_lines (station_id TEXT NOT NULL, line_id TEXT NOT NULL, PRIMARY KEY (station_id, line_id));
    CREATE TABLE fare_zones (id TEXT PRIMARY KEY, name_ko TEXT NOT NULL, region TEXT NOT NULL, currency_code TEXT NOT NULL DEFAULT 'KRW', source_id TEXT NOT NULL DEFAULT '');
    CREATE TABLE fare_rules (id TEXT PRIMARY KEY, zone_id TEXT NOT NULL, base_card_fare INTEGER NOT NULL, base_cash_fare INTEGER NOT NULL, base_distance_meters INTEGER NOT NULL, additional_steps_json TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE fare_discounts (id TEXT PRIMARY KEY, zone_id TEXT NOT NULL, rider_type TEXT NOT NULL, card_fare INTEGER, cash_fare INTEGER, free_ride INTEGER NOT NULL DEFAULT 0, description_ko TEXT NOT NULL DEFAULT '');
    CREATE TABLE station_fare_zones (station_id TEXT NOT NULL, line_id TEXT NOT NULL, zone_id TEXT NOT NULL, PRIMARY KEY (station_id, line_id));
    CREATE TABLE official_od_fare_quotes (origin_station_id TEXT NOT NULL, destination_station_id TEXT NOT NULL, source_id TEXT NOT NULL, snapshot_id TEXT NOT NULL, mapping_ledger_hash TEXT NOT NULL, gnrl_card_fare INTEGER NOT NULL, gnrl_cash_fare INTEGER NOT NULL, yung_card_fare INTEGER NOT NULL, yung_cash_fare INTEGER NOT NULL, child_card_fare INTEGER NOT NULL, child_cash_fare INTEGER NOT NULL);
  `);
}

test("capital subway fare rules source는 거리비례 구간과 제외 노선을 검증한다", async () => {
  const rules = await loadCapitalSubwayFareRules({ repositoryRoot: root });
  assert.equal(rules.rule.baseCardFare, 1550);
  assert.equal(rules.rule.baseCashFare, 1650);
  assert.equal(rules.rule.baseDistanceMeters, 10000);
  assert.equal(rules.rule.additionalSteps.length, 9);
  assert.equal(rules.rule.additionalSteps[0].distanceMeters, 5000);
  assert.equal(rules.rule.additionalSteps.at(-1).distanceMeters, 8000);
  assert.equal(rules.rule.additionalSteps[0].youthCardFare, 80);
  assert.equal(rules.rule.additionalSteps[0].childCardFare, 50);
  assert.equal(rules.coveredLineIds.includes("seoul-2"), true);
  assert.equal(rules.coveredLineIds.includes("line-472a81add377"), true);
  assert.equal(rules.coveredLineIds.includes("line-8604048b6430"), false);
  assert.equal(rules.coveredLineIds.includes("shinbundang"), false);
  assert.throws(() => validateCapitalSubwayFareRules({ ...rules, coveredLineIds: [...rules.coveredLineIds, "shinbundang"] }), /excluded line ids/);
  assert.throws(() => validateCapitalSubwayFareRules({ ...rules, rule: { ...rules.rule, additionalSteps: [] } }), /rule is invalid/);
});

test("capital subway fare rows는 수도권 역-노선만 구역에 결속하고 재적재를 건너뛴다", async () => {
  const rules = await loadCapitalSubwayFareRules({ repositoryRoot: root });
  const source = new DatabaseSync(":memory:");
  const target = new DatabaseSync(":memory:");
  try {
    fareSchema(source);
    fareSchema(target);
    source.exec(`
      INSERT INTO stations VALUES ('station-gangnam','수도권'),('station-0f50a307ac33','수도권'),('station-2af75c3d707b','수도권'),('station-8aa315864466','수도권'),('busan-station','부산권');
      INSERT INTO station_lines VALUES ('station-gangnam','seoul-2'),('station-0f50a307ac33','seoul-2'),('station-2af75c3d707b','line-472a81add377'),('station-8aa315864466','line-472a81add377'),('station-gangnam','line-8604048b6430'),('busan-station','seoul-2');
    `);
    const first = insertCapitalSubwayFareRows(target, source, rules);
    assert.deepEqual(first, { zoneCount: 1, ruleCount: 1, discountCount: 2, stationZoneCount: 4 });
    assert.equal(target.prepare("SELECT source_id FROM fare_zones WHERE id='capital-integrated'").get().source_id, "capital-subway-official-fare-rules-2026-12");
    assert.equal(target.prepare("SELECT base_card_fare FROM fare_rules WHERE id='capital-integrated-standard'").get().base_card_fare, 1550);
    assert.equal(target.prepare("SELECT count(*) AS count FROM fare_discounts WHERE zone_id='capital-integrated'").get().count, 2);
    assert.deepEqual(target.prepare("SELECT station_id, line_id FROM station_fare_zones ORDER BY station_id, line_id").all().map((row) => ({ ...row })), [
      { station_id: "station-0f50a307ac33", line_id: "seoul-2" },
      { station_id: "station-2af75c3d707b", line_id: "line-472a81add377" },
      { station_id: "station-8aa315864466", line_id: "line-472a81add377" },
      { station_id: "station-gangnam", line_id: "seoul-2" },
    ]);
    assert.deepEqual(insertCapitalSubwayFareRows(target, source, rules), { zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0 });
  } finally {
    source.close();
    target.close();
  }
});

test("ITX fare quotes는 admitted completeness evidence의 OD 성인 운임과 어린이 50%를 만든다", async () => {
  const buildSpec = JSON.parse(await readFile(path.join(root, "tools/datapack/release/candidate-build-spec.json"), "utf8"));
  const admitted = await admittedItxTimetableSource({
    buildSpec,
    repositoryRoot: root,
    now: new Date(buildSpec.publishedAt),
  });
  assert.equal(admitted.completeness.serviceId, "ITX_CHEONGCHUN");
  const { quotes } = buildItxFareQuotes(admitted.completeness, { artifactId: admitted.artifactId });
  assert.equal(quotes.length, 178);
  const yongsanChuncheon = quotes.find((quote) => (
    quote.originStationId === "station-8aa315864466" && quote.destinationStationId === "station-dd14cfb89cbc"
  ));
  assert.deepEqual({
    sourceId: yongsanChuncheon.sourceId,
    snapshotId: yongsanChuncheon.snapshotId,
    gnrlCardFare: yongsanChuncheon.gnrlCardFare,
    gnrlCashFare: yongsanChuncheon.gnrlCashFare,
    childCardFare: yongsanChuncheon.childCardFare,
  }, {
    sourceId: ITX_FARE_SOURCE_ID,
    snapshotId: "itx-cheongchun-source-timetable-20261220184248623",
    gnrlCardFare: 9800,
    gnrlCashFare: 9800,
    childCardFare: 4900,
  });

  const source = new DatabaseSync(":memory:");
  const target = new DatabaseSync(":memory:");
  try {
    fareSchema(source);
    fareSchema(target);
    const stationIds = new Set(quotes.flatMap((quote) => [quote.originStationId, quote.destinationStationId]));
    const insertStation = source.prepare("INSERT INTO stations VALUES (?, '수도권')");
    for (const stationId of stationIds) insertStation.run(stationId);
    const result = insertItxFareQuotes(target, source, admitted);
    assert.equal(result.fareQuoteCount, 178);
    assert.equal(target.prepare("SELECT count(*) AS count FROM official_od_fare_quotes WHERE source_id = ?").get(ITX_FARE_SOURCE_ID).count, 178);
    assert.throws(() => insertItxFareQuotes(target, source, admitted), /ITX fare quote is duplicated/);
  } finally {
    source.close();
    target.close();
  }
});

test("ITX fare completeness OD 운임이 충돌하면 인용을 만들지 않는다", () => {
  const completeness = {
    serviceId: "ITX_CHEONGCHUN",
    serviceDays: [
      { roster: { itineraries: [{ departureStationId: "s1", arrivalStationId: "s2", adultFareWon: 3000 }] } },
      { roster: { itineraries: [{ departureStationId: "s1", arrivalStationId: "s2", adultFareWon: 3200 }] } },
    ],
  };
  assert.throws(() => buildItxFareQuotes(completeness, { artifactId: "itx-test" }), /ITX fare conflict/);
});
