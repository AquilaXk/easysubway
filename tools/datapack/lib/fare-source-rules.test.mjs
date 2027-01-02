import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  ITX_FARE_SOURCE_ID,
  assertFareCoveredLinesHavePositiveDistances,
  buildItxFareQuotes,
  insertCapitalSubwayFareRows,
  insertItxFareQuotes,
  insertRegionalSubwayFareRows,
  loadCapitalSubwayFareRules,
  loadRegionalSubwayFareRules,
  summarizeFareCoveredLineDistances,
  validateCapitalSubwayFareRules,
  validateRegionalSubwayFareRules,
} from "./fare-source-rules.mjs";
import { admittedItxTimetableSource } from "./datapack-itx-admission.mjs";
import { bindBuildSpecToCurrentItx } from "../test-fixtures/current-itx-bound-build-spec.mjs";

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
  const buildSpec = await bindBuildSpecToCurrentItx(
    JSON.parse(await readFile(path.join(root, "tools/datapack/release/candidate-build-spec.json"), "utf8")),
    root,
  );
  const admitted = await admittedItxTimetableSource({
    buildSpec,
    repositoryRoot: root,
    now: new Date(buildSpec.publishedAt),
  });
  assert.equal(admitted.completeness.serviceId, "ITX_CHEONGCHUN");
  const expectedOdPairs = new Set();
  for (const day of admitted.completeness.serviceDays ?? []) {
    for (const itinerary of day?.roster?.itineraries ?? []) {
      if (itinerary?.departureStationId && itinerary?.arrivalStationId) {
        expectedOdPairs.add(`${itinerary.departureStationId}\0${itinerary.arrivalStationId}`);
      }
    }
  }
  const { quotes } = buildItxFareQuotes(admitted.completeness, { artifactId: admitted.artifactId });
  assert.ok(quotes.length > 0 && quotes.length === expectedOdPairs.size, `expected ${expectedOdPairs.size} ITX fare quotes, got ${quotes.length}`);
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
    snapshotId: admitted.artifactId,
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
    assert.equal(result.fareQuoteCount, quotes.length);
    assert.equal(target.prepare("SELECT count(*) AS count FROM official_od_fare_quotes WHERE source_id = ?").get(ITX_FARE_SOURCE_ID).count, quotes.length);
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

function estimateFromRule(entry, distanceMeters) {
  const { rule, discounts } = entry;
  const youth = discounts.find((d) => d.riderType === "YOUTH");
  const child = discounts.find((d) => d.riderType === "CHILD");
  let adultCard = rule.baseCardFare;
  let adultCash = rule.baseCashFare;
  let youthCard = youth?.cardFare ?? adultCard;
  let youthCash = youth?.cashFare ?? adultCash;
  let childCard = child?.cardFare ?? adultCard;
  let childCash = child?.cashFare ?? adultCash;
  let remaining = Math.max(0, distanceMeters - rule.baseDistanceMeters);
  for (let index = 0; index < rule.additionalSteps.length && remaining > 0; index += 1) {
    const step = rule.additionalSteps[index];
    const lastStep = index === rule.additionalSteps.length - 1;
    const charged = lastStep ? remaining : Math.min(remaining, step.distanceMeters);
    const units = Math.ceil(charged / step.distanceMeters);
    adultCard += units * step.cardFare;
    adultCash += units * step.cashFare;
    youthCard += units * step.youthCardFare;
    youthCash += units * step.youthCashFare;
    childCard += units * step.childCardFare;
    childCash += units * step.childCashFare;
    remaining -= charged;
  }
  return { adultCard, adultCash, youthCard, youthCash, childCard, childCash };
}

test("regional subway fare rules는 검증된 부산·대전 공식 운임 원천과 정확히 일치하고 미검증 지역(대구·광주)은 방출하지 않는다", async () => {
  const rules = await loadRegionalSubwayFareRules({ repositoryRoot: root });
  assert.deepEqual(rules.regions.map(({ zone }) => zone.id), ["busan-metro", "daejeon-metro"]);
  assert.deepEqual(rules.unverifiedRegions.map(({ regionId }) => regionId), ["daegu", "gwangju"]);
  assert.ok(rules.unverifiedRegions.every((entry) => entry.status === "UNVERIFIED_NOT_EMITTED"));

  // 부산 1구간/2구간 검증: 커밋된 official-od-fare-quotes.json의 부산 공식 인용과 일치해야 한다.
  const busan = rules.regions.find(({ zone }) => zone.id === "busan-metro");
  const odQuotes = JSON.parse(await readFile(path.join(root, "tools/datapack/official-od-fare-quotes.json"), "utf8"));
  const busanQuotes = odQuotes.quotes.filter(({ sourceId }) => sourceId === "busan-transportation-official-od-fares");
  const busanSec1Quote = busanQuotes.find(({ gnrlCardFare }) => gnrlCardFare === 1600);
  const busanSec2Quote = busanQuotes.find(({ gnrlCardFare }) => gnrlCardFare === 1800);
  assert.ok(busanSec1Quote && busanSec2Quote);
  assert.deepEqual(estimateFromRule(busan, 10_000), {
    adultCard: busanSec1Quote.gnrlCardFare,
    adultCash: busanSec1Quote.gnrlCashFare,
    youthCard: busanSec1Quote.yungCardFare,
    youthCash: busanSec1Quote.yungCashFare,
    childCard: busanSec1Quote.childCardFare,
    childCash: busanSec1Quote.childCashFare,
  });
  for (const dist of [10_001, 45_000]) {
    assert.deepEqual(estimateFromRule(busan, dist), {
      adultCard: busanSec2Quote.gnrlCardFare,
      adultCash: busanSec2Quote.gnrlCashFare,
      youthCard: busanSec2Quote.yungCardFare,
      youthCash: busanSec2Quote.yungCashFare,
      childCard: busanSec2Quote.childCardFare,
      childCash: busanSec2Quote.childCashFare,
    });
  }

  // 대전 1구간/2구간 검증: 커밋된 djtc-cyberstation-20260623.html 원문과 일치해야 한다.
  const daejeon = rules.regions.find(({ zone }) => zone.id === "daejeon-metro");
  const djtcHtml = await readFile(path.join(root, daejeon.evidence.sourceSnapshotPath), "utf8");
  assert.match(djtcHtml, /성인 : 교통카드 1,550원\(2구간 1,650원\) \/ 보통권 1,700원\(2구간 1,800원\)/);
  assert.match(djtcHtml, /청소년 : 교통카드 880원\(2구간 960원\) \/ 보통권 1,700원\(2구간 1,800원\)/);
  assert.match(djtcHtml, /어린이 : 교통카드 550원\(2구간 600원\) \/ 할인권 600원\(2구간 650원\)/);
  assert.deepEqual(estimateFromRule(daejeon, 10_000), {
    adultCard: 1550, adultCash: 1700, youthCard: 880, youthCash: 1700, childCard: 550, childCash: 600,
  });
  for (const dist of [10_001, 22_600]) {
    assert.deepEqual(estimateFromRule(daejeon, dist), {
      adultCard: 1650, adultCash: 1800, youthCard: 960, youthCash: 1800, childCard: 600, childCash: 650,
    });
  }

  // Fail-Closed validation checks
  assert.throws(() => validateRegionalSubwayFareRules({
    ...rules,
    regions: [busan, { ...daejeon, coveredLineIds: [busan.coveredLineIds[0]] }],
  }), /duplicate covered line id/);
  assert.throws(() => validateRegionalSubwayFareRules({
    ...rules,
    unverifiedRegions: [{ ...rules.unverifiedRegions[0], lineIds: [busan.coveredLineIds[0]] }],
  }), /overlaps covered lines/);
});

test("insertRegionalSubwayFareRows는 부산 1~4호선·대전 1호선만 결속하고 제외 노선·미검증 지역은 건너뛰며 멱등하다", async () => {
  const rules = await loadRegionalSubwayFareRules({ repositoryRoot: root });
  const source = new DatabaseSync(":memory:");
  const target = new DatabaseSync(":memory:");
  try {
    fareSchema(source);
    fareSchema(target);
    source.exec(`
      INSERT INTO stations VALUES
        ('st-busan-1', '부산권'),
        ('st-busan-lrt', '부산권'),
        ('st-daejeon-1', '대전권'),
        ('st-daegu-1', '대구권'),
        ('st-gwangju-1', '광주권');
      INSERT INTO station_lines VALUES
        ('st-busan-1', 'line-ab1a041f6266'),
        ('st-busan-lrt', 'line-e4cce88f0d7f'),
        ('st-daejeon-1', 'line-7051a9c2525c'),
        ('st-daegu-1', 'line-5b8d9b05e7e6'),
        ('st-gwangju-1', 'line-e57a361e8892');
    `);
    const first = insertRegionalSubwayFareRows(target, source, rules);
    assert.deepEqual(first, { zoneCount: 2, ruleCount: 2, discountCount: 4, stationZoneCount: 2 });
    assert.deepEqual(
      target.prepare("SELECT station_id, line_id, zone_id FROM station_fare_zones ORDER BY station_id").all().map((row) => ({ ...row })),
      [
        { station_id: "st-busan-1", line_id: "line-ab1a041f6266", zone_id: "busan-metro" },
        { station_id: "st-daejeon-1", line_id: "line-7051a9c2525c", zone_id: "daejeon-metro" },
      ],
    );
    assert.deepEqual(insertRegionalSubwayFareRows(target, source, rules), {
      zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0,
    });
  } finally {
    source.close();
    target.close();
  }
});

test("summarizeFareCoveredLineDistances와 거리 회귀 가드는 운임 구역 노선의 0m 거리 누락을 탐지해 차단한다", async () => {
  const capitalRules = await loadCapitalSubwayFareRules({ repositoryRoot: root });
  const regionalRules = await loadRegionalSubwayFareRules({ repositoryRoot: root });
  const source = new DatabaseSync(":memory:");
  try {
    source.exec(`
      CREATE TABLE network_edges (
        id TEXT PRIMARY KEY,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL,
        distance_meters INTEGER NOT NULL DEFAULT 0,
        edge_type TEXT NOT NULL,
        service_class TEXT NOT NULL DEFAULT 'SUBWAY'
      );
      INSERT INTO network_edges VALUES
        ('e-l2-1', 's1:seoul-2', 's2:seoul-2', 1200, 'RIDE', 'SUBWAY'),
        ('e-l9-1', 's3:line-f0e747248a31', 's4:line-f0e747248a31', 800, 'RIDE', 'SUBWAY'),
        ('e-bs-1', 'b1:line-ab1a041f6266', 'b2:line-ab1a041f6266', 0, 'RIDE', 'SUBWAY'),
        ('e-dj-1', 'd1:line-7051a9c2525c', 'd2:line-7051a9c2525c', 0, 'RIDE', 'SUBWAY'),
        ('e-tr-1', 's1:seoul-2', 's1:line-f0e747248a31', 0, 'IN_STATION_TRANSFER', 'SUBWAY');
    `);
    const capitalSummary = summarizeFareCoveredLineDistances(source, capitalRules);
    assert.deepEqual(capitalSummary.get("seoul-2"), { totalRideEdges: 1, positiveDistanceEdges: 1 });
    assert.deepEqual(capitalSummary.get("line-f0e747248a31"), { totalRideEdges: 1, positiveDistanceEdges: 1 });

    // 양수 공식 거리가 있는 필수 노선은 통과한다.
    assert.doesNotThrow(() => assertFareCoveredLinesHavePositiveDistances(source, capitalRules, {
      requiredLineIds: ["seoul-2", "line-f0e747248a31"],
    }));

    // 운임 구역에 등록된 노선의 RIDE 간선이 전부 0m이면 회귀 가드가 즉시 실패한다.
    const regionalSummary = summarizeFareCoveredLineDistances(source, regionalRules);
    assert.deepEqual(regionalSummary.get("line-ab1a041f6266"), { totalRideEdges: 1, positiveDistanceEdges: 0 });
    assert.deepEqual(regionalSummary.get("line-7051a9c2525c"), { totalRideEdges: 1, positiveDistanceEdges: 0 });
    assert.throws(
      () => assertFareCoveredLinesHavePositiveDistances(source, regionalRules, {
        requiredLineIds: ["line-ab1a041f6266", "line-7051a9c2525c"],
      }),
      /fare covered lines have no positive RIDE distance_meters: line-7051a9c2525c, line-ab1a041f6266/,
    );
  } finally {
    source.close();
  }
});
