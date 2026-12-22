import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const FARE_RULES_PATH = "tools/datapack/capital-subway-fare-rules.json";

export async function loadCapitalSubwayFareRules({ repositoryRoot = process.cwd() } = {}) {
  const file = path.resolve(repositoryRoot, FARE_RULES_PATH);
  const rules = JSON.parse(await readFile(file, "utf8"));
  validateCapitalSubwayFareRules(rules);
  return rules;
}

export function validateCapitalSubwayFareRules(rules) {
  if (!rules || typeof rules !== "object" || Array.isArray(rules)
    || rules.schemaVersion !== 1
    || rules.artifactKind !== "capital-subway-fare-rules"
    || typeof rules.snapshotId !== "string" || rules.snapshotId.length === 0) {
    throw new Error("capital subway fare rules identity is invalid");
  }
  const zone = rules.zone;
  if (!zone || typeof zone.id !== "string" || !zone.id
    || typeof zone.nameKo !== "string" || !zone.nameKo
    || typeof zone.region !== "string" || !zone.region
    || typeof zone.sourceId !== "string" || !zone.sourceId) {
    throw new Error("capital subway fare zone is invalid");
  }
  const rule = rules.rule;
  if (!rule || typeof rule.id !== "string" || !rule.id
    || !Number.isSafeInteger(rule.baseCardFare) || rule.baseCardFare < 0
    || !Number.isSafeInteger(rule.baseCashFare) || rule.baseCashFare < 0
    || !Number.isSafeInteger(rule.baseDistanceMeters) || rule.baseDistanceMeters < 0
    || !Array.isArray(rule.additionalSteps) || rule.additionalSteps.length === 0) {
    throw new Error("capital subway fare rule is invalid");
  }
  for (const step of rule.additionalSteps) {
    for (const field of [
      "distanceMeters", "cardFare", "cashFare",
      "youthCardFare", "youthCashFare", "childCardFare", "childCashFare",
    ]) {
      if (!Number.isSafeInteger(step?.[field]) || step[field] < 0) {
        throw new Error(`capital subway fare step is invalid: ${field}`);
      }
    }
    if (step.distanceMeters <= 0) throw new Error("capital subway fare step distance must be positive");
  }
  if (!Array.isArray(rules.discounts) || rules.discounts.length === 0) {
    throw new Error("capital subway fare discounts are required");
  }
  for (const discount of rules.discounts) {
    if (typeof discount?.id !== "string" || !discount.id
      || typeof discount.riderType !== "string" || !discount.riderType
      || (discount.cardFare != null && (!Number.isSafeInteger(discount.cardFare) || discount.cardFare < 0))
      || (discount.cashFare != null && (!Number.isSafeInteger(discount.cashFare) || discount.cashFare < 0))
      || typeof discount.freeRide !== "boolean") {
      throw new Error("capital subway fare discount is invalid");
    }
  }
  if (!Array.isArray(rules.coveredLineIds) || rules.coveredLineIds.length === 0
    || rules.coveredLineIds.some((id) => typeof id !== "string" || !id)
    || new Set(rules.coveredLineIds).size !== rules.coveredLineIds.length) {
    throw new Error("capital subway covered line ids are invalid");
  }
  if (!Array.isArray(rules.excludedLineIds)
    || rules.excludedLineIds.some((id) => typeof id !== "string" || !id)
    || rules.coveredLineIds.some((id) => rules.excludedLineIds.includes(id))) {
    throw new Error("capital subway excluded line ids are invalid");
  }
}

// 서버 경로 번들 fare 구성요소에 수도권 지하철 거리비례 운임 규칙과 역-노선 구역을 적재한다.
export function insertCapitalSubwayFareRows(target, source, rules) {
  validateCapitalSubwayFareRules(rules);
  const placeholders = rules.coveredLineIds.map(() => "?").join(",");
  const stationFareZones = source.prepare(`
    SELECT station_lines.station_id AS stationId, station_lines.line_id AS lineId
      FROM station_lines
      JOIN stations ON stations.id = station_lines.station_id
     WHERE stations.region = '수도권'
       AND station_lines.line_id IN (${placeholders})
       AND station_lines.line_id NOT IN (${rules.excludedLineIds.map(() => "?").join(",") || "''"})
     ORDER BY station_lines.station_id COLLATE BINARY, station_lines.line_id COLLATE BINARY
  `).all(...rules.coveredLineIds, ...rules.excludedLineIds);
  if (stationFareZones.length === 0) return { zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0 };

  const existingZone = target.prepare("SELECT id FROM fare_zones WHERE id = ?").get(rules.zone.id);
  if (existingZone) return { zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0 };

  const insertZone = target.prepare(`
    INSERT INTO fare_zones (id, name_ko, region, currency_code, source_id)
    VALUES (?, ?, ?, 'KRW', ?)
  `);
  const insertRule = target.prepare(`
    INSERT INTO fare_rules (
      id, zone_id, base_card_fare, base_cash_fare, base_distance_meters, additional_steps_json
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertDiscount = target.prepare(`
    INSERT INTO fare_discounts (
      id, zone_id, rider_type, card_fare, cash_fare, free_ride, description_ko
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertStationZone = target.prepare(`
    INSERT INTO station_fare_zones (station_id, line_id, zone_id) VALUES (?, ?, ?)
  `);

  target.exec("BEGIN");
  try {
    insertZone.run(rules.zone.id, rules.zone.nameKo, rules.zone.region, rules.zone.sourceId);
    insertRule.run(
      rules.rule.id,
      rules.zone.id,
      rules.rule.baseCardFare,
      rules.rule.baseCashFare,
      rules.rule.baseDistanceMeters,
      JSON.stringify(rules.rule.additionalSteps),
    );
    for (const discount of rules.discounts) {
      insertDiscount.run(
        discount.id,
        rules.zone.id,
        discount.riderType,
        discount.cardFare ?? null,
        discount.cashFare ?? null,
        discount.freeRide ? 1 : 0,
        discount.descriptionKo ?? "",
      );
    }
    for (const row of stationFareZones) {
      insertStationZone.run(row.stationId, row.lineId, rules.zone.id);
    }
    target.exec("COMMIT");
  } catch (error) {
    target.exec("ROLLBACK");
    throw error;
  }
  return {
    zoneCount: 1,
    ruleCount: 1,
    discountCount: rules.discounts.length,
    stationZoneCount: stationFareZones.length,
  };
}

export const ITX_FARE_SOURCE_ID = "itx-cheongchun-official-od-fares";

export function buildItxFareQuotes(completeness, { artifactId }) {
  if (!completeness || typeof completeness !== "object" || Array.isArray(completeness)
    || completeness.serviceId !== "ITX_CHEONGCHUN"
    || !Array.isArray(completeness.serviceDays)
    || completeness.serviceDays.length === 0) {
    throw new Error("ITX fare completeness evidence is invalid");
  }
  if (typeof artifactId !== "string" || artifactId.length === 0) {
    throw new Error("ITX fare artifact id is required");
  }
  const faresByOd = new Map();
  const stationIds = new Set();
  for (const serviceDay of completeness.serviceDays) {
    const itineraries = serviceDay?.roster?.itineraries;
    if (!Array.isArray(itineraries)) throw new Error("ITX fare completeness roster is invalid");
    for (const itinerary of itineraries) {
      const origin = itinerary?.departureStationId;
      const destination = itinerary?.arrivalStationId;
      const fare = itinerary?.adultFareWon;
      if (typeof origin !== "string" || !origin || typeof destination !== "string" || !destination
        || origin === destination || !Number.isSafeInteger(fare) || fare <= 0) {
        throw new Error("ITX fare itinerary is invalid");
      }
      const key = `${origin}\u0000${destination}`;
      const existing = faresByOd.get(key);
      if (existing != null && existing !== fare) {
        throw new Error(`ITX fare conflict for OD: ${origin}->${destination}`);
      }
      faresByOd.set(key, fare);
      stationIds.add(origin);
      stationIds.add(destination);
    }
  }
  if (faresByOd.size === 0) throw new Error("ITX fare quotes are empty");
  const orderedStationIds = [...stationIds].sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  const mappingLedgerHash = createHash("sha256")
    .update(Buffer.from(JSON.stringify(orderedStationIds)))
    .digest("hex");
  const quotes = [...faresByOd.entries()].map(([key, fare]) => {
    const [originStationId, destinationStationId] = key.split("\u0000");
    const childFare = Math.floor(fare / 2);
    return {
      originStationId,
      destinationStationId,
      sourceId: ITX_FARE_SOURCE_ID,
      snapshotId: artifactId,
      mappingLedgerHash,
      gnrlCardFare: fare,
      gnrlCashFare: fare,
      yungCardFare: fare,
      yungCashFare: fare,
      childCardFare: childFare,
      childCashFare: childFare,
    };
  }).sort((left, right) => (
    left.originStationId < right.originStationId ? -1
      : left.originStationId > right.originStationId ? 1
        : left.destinationStationId < right.destinationStationId ? -1
          : left.destinationStationId > right.destinationStationId ? 1 : 0
  ));
  return { quotes, mappingLedgerHash };
}

export function insertItxFareQuotes(target, source, itxTimetable) {
  if (!itxTimetable?.source || !itxTimetable?.completeness) {
    throw new Error("ITX fare sources are required");
  }
  const { quotes } = buildItxFareQuotes(itxTimetable.completeness, {
    artifactId: itxTimetable.artifactId,
  });
  const stationIds = new Set(source.prepare("SELECT id FROM stations").all().map((row) => row.id));
  const existing = new Map(target.prepare(`
    SELECT origin_station_id AS originStationId, destination_station_id AS destinationStationId
      FROM official_od_fare_quotes
  `).all().map((row) => [`${row.originStationId}\u0000${row.destinationStationId}`, row]));
  const insert = target.prepare(`
    INSERT INTO official_od_fare_quotes (
      origin_station_id, destination_station_id, source_id, snapshot_id, mapping_ledger_hash,
      gnrl_card_fare, gnrl_cash_fare, yung_card_fare, yung_cash_fare, child_card_fare, child_cash_fare
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  target.exec("BEGIN");
  try {
    for (const quote of quotes) {
      if (!stationIds.has(quote.originStationId) || !stationIds.has(quote.destinationStationId)) {
        throw new Error(`ITX fare station is missing: ${quote.originStationId}->${quote.destinationStationId}`);
      }
      if (existing.has(`${quote.originStationId}\u0000${quote.destinationStationId}`)) {
        throw new Error(`ITX fare quote is duplicated: ${quote.originStationId}->${quote.destinationStationId}`);
      }
      insert.run(
        quote.originStationId,
        quote.destinationStationId,
        quote.sourceId,
        quote.snapshotId,
        quote.mappingLedgerHash,
        quote.gnrlCardFare,
        quote.gnrlCashFare,
        quote.yungCardFare,
        quote.yungCashFare,
        quote.childCardFare,
        quote.childCashFare,
      );
    }
    target.exec("COMMIT");
  } catch (error) {
    target.exec("ROLLBACK");
    throw error;
  }
  return { fareQuoteCount: quotes.length };
}
