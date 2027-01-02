import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

const FARE_RULES_PATH = "tools/datapack/capital-subway-fare-rules.json";
const REGIONAL_FARE_RULES_PATH = "tools/datapack/regional-subway-fare-rules.json";

export async function loadCapitalSubwayFareRules({ repositoryRoot = process.cwd() } = {}) {
  const file = path.resolve(repositoryRoot, FARE_RULES_PATH);
  const rules = JSON.parse(await readFile(file, "utf8"));
  validateCapitalSubwayFareRules(rules);
  return rules;
}

export async function loadRegionalSubwayFareRules({ repositoryRoot = process.cwd() } = {}) {
  const file = path.resolve(repositoryRoot, REGIONAL_FARE_RULES_PATH);
  const rules = JSON.parse(await readFile(file, "utf8"));
  validateRegionalSubwayFareRules(rules);
  return rules;
}

function validateSubwayFareZoneEntry(entry, label) {
  const zone = entry?.zone;
  if (!zone || typeof zone.id !== "string" || !zone.id
    || typeof zone.nameKo !== "string" || !zone.nameKo
    || typeof zone.region !== "string" || !zone.region
    || typeof zone.sourceId !== "string" || !zone.sourceId) {
    throw new Error(`${label} fare zone is invalid`);
  }
  const rule = entry.rule;
  if (!rule || typeof rule.id !== "string" || !rule.id
    || !Number.isSafeInteger(rule.baseCardFare) || rule.baseCardFare < 0
    || !Number.isSafeInteger(rule.baseCashFare) || rule.baseCashFare < 0
    || !Number.isSafeInteger(rule.baseDistanceMeters) || rule.baseDistanceMeters < 0
    || !Array.isArray(rule.additionalSteps) || rule.additionalSteps.length === 0) {
    throw new Error(`${label} fare rule is invalid`);
  }
  for (const step of rule.additionalSteps) {
    for (const field of [
      "distanceMeters", "cardFare", "cashFare",
      "youthCardFare", "youthCashFare", "childCardFare", "childCashFare",
    ]) {
      if (!Number.isSafeInteger(step?.[field]) || step[field] < 0) {
        throw new Error(`${label} fare step is invalid: ${field}`);
      }
    }
    if (step.distanceMeters <= 0) throw new Error(`${label} fare step distance must be positive`);
  }
  if (!Array.isArray(entry.discounts) || entry.discounts.length === 0) {
    throw new Error(`${label} fare discounts are required`);
  }
  for (const discount of entry.discounts) {
    if (typeof discount?.id !== "string" || !discount.id
      || typeof discount.riderType !== "string" || !discount.riderType
      || (discount.cardFare != null && (!Number.isSafeInteger(discount.cardFare) || discount.cardFare < 0))
      || (discount.cashFare != null && (!Number.isSafeInteger(discount.cashFare) || discount.cashFare < 0))
      || typeof discount.freeRide !== "boolean") {
      throw new Error(`${label} fare discount is invalid`);
    }
  }
  if (!Array.isArray(entry.coveredLineIds) || entry.coveredLineIds.length === 0
    || entry.coveredLineIds.some((id) => typeof id !== "string" || !id)
    || new Set(entry.coveredLineIds).size !== entry.coveredLineIds.length) {
    throw new Error(`${label} covered line ids are invalid`);
  }
  if (!Array.isArray(entry.excludedLineIds)
    || entry.excludedLineIds.some((id) => typeof id !== "string" || !id)
    || entry.coveredLineIds.some((id) => entry.excludedLineIds.includes(id))) {
    throw new Error(`${label} excluded line ids are invalid`);
  }
}

export function validateCapitalSubwayFareRules(rules) {
  if (!rules || typeof rules !== "object" || Array.isArray(rules)
    || rules.schemaVersion !== 1
    || rules.artifactKind !== "capital-subway-fare-rules"
    || typeof rules.snapshotId !== "string" || rules.snapshotId.length === 0) {
    throw new Error("capital subway fare rules identity is invalid");
  }
  validateSubwayFareZoneEntry(rules, "capital subway");
}

export function validateRegionalSubwayFareRules(rules) {
  if (!rules || typeof rules !== "object" || Array.isArray(rules)
    || rules.schemaVersion !== 1
    || rules.artifactKind !== "regional-subway-fare-rules"
    || typeof rules.snapshotId !== "string" || rules.snapshotId.length === 0
    || !Array.isArray(rules.regions) || rules.regions.length === 0) {
    throw new Error("regional subway fare rules identity is invalid");
  }
  const seenZoneIds = new Set();
  const seenRuleIds = new Set();
  const seenDiscountIds = new Set();
  const seenCoveredLines = new Set();
  for (const entry of rules.regions) {
    validateSubwayFareZoneEntry(entry, "regional subway");
    if (!entry.evidence || typeof entry.evidence !== "object" || Array.isArray(entry.evidence)) {
      throw new Error("regional subway fare evidence is required");
    }
    if (seenZoneIds.has(entry.zone.id)) throw new Error(`regional subway duplicate zone id: ${entry.zone.id}`);
    seenZoneIds.add(entry.zone.id);
    if (seenRuleIds.has(entry.rule.id)) throw new Error(`regional subway duplicate rule id: ${entry.rule.id}`);
    seenRuleIds.add(entry.rule.id);
    for (const discount of entry.discounts) {
      if (seenDiscountIds.has(discount.id)) throw new Error(`regional subway duplicate discount id: ${discount.id}`);
      seenDiscountIds.add(discount.id);
    }
    for (const lineId of entry.coveredLineIds) {
      if (seenCoveredLines.has(lineId)) throw new Error(`regional subway duplicate covered line id: ${lineId}`);
      seenCoveredLines.add(lineId);
    }
  }
  if (rules.unverifiedRegions !== undefined) {
    if (!Array.isArray(rules.unverifiedRegions)) {
      throw new Error("regional subway unverifiedRegions must be an array");
    }
    for (const unverified of rules.unverifiedRegions) {
      if (!unverified || typeof unverified.regionId !== "string" || !unverified.regionId
        || typeof unverified.region !== "string" || !unverified.region
        || unverified.status !== "UNVERIFIED_NOT_EMITTED"
        || typeof unverified.reason !== "string" || !unverified.reason
        || !Array.isArray(unverified.lineIds) || unverified.lineIds.length === 0) {
        throw new Error("regional subway unverifiedRegion entry is invalid");
      }
      for (const lineId of unverified.lineIds) {
        if (seenCoveredLines.has(lineId)) {
          throw new Error(`regional subway unverified line overlaps covered lines: ${lineId}`);
        }
      }
    }
  }
}

function insertSubwayFareZoneRows(target, source, entry) {
  const placeholders = entry.coveredLineIds.map(() => "?").join(",");
  const excludedClause = entry.excludedLineIds.length > 0
    ? `AND station_lines.line_id NOT IN (${entry.excludedLineIds.map(() => "?").join(",")})`
    : "";
  const stationFareZones = source.prepare(`
    SELECT station_lines.station_id AS stationId, station_lines.line_id AS lineId
      FROM station_lines
      JOIN stations ON stations.id = station_lines.station_id
     WHERE stations.region = ?
       AND station_lines.line_id IN (${placeholders})
       ${excludedClause}
     ORDER BY station_lines.station_id COLLATE BINARY, station_lines.line_id COLLATE BINARY
  `).all(entry.zone.region, ...entry.coveredLineIds, ...entry.excludedLineIds);
  if (stationFareZones.length === 0) return { zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0 };

  const existingZone = target.prepare("SELECT id FROM fare_zones WHERE id = ?").get(entry.zone.id);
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
    insertZone.run(entry.zone.id, entry.zone.nameKo, entry.zone.region, entry.zone.sourceId);
    insertRule.run(
      entry.rule.id,
      entry.zone.id,
      entry.rule.baseCardFare,
      entry.rule.baseCashFare,
      entry.rule.baseDistanceMeters,
      JSON.stringify(entry.rule.additionalSteps),
    );
    for (const discount of entry.discounts) {
      insertDiscount.run(
        discount.id,
        entry.zone.id,
        discount.riderType,
        discount.cardFare ?? null,
        discount.cashFare ?? null,
        discount.freeRide ? 1 : 0,
        discount.descriptionKo ?? "",
      );
    }
    for (const row of stationFareZones) {
      insertStationZone.run(row.stationId, row.lineId, entry.zone.id);
    }
    target.exec("COMMIT");
  } catch (error) {
    target.exec("ROLLBACK");
    throw error;
  }
  return {
    zoneCount: 1,
    ruleCount: 1,
    discountCount: entry.discounts.length,
    stationZoneCount: stationFareZones.length,
  };
}

// 서버 경로 번들 fare 구성요소에 수도권 지하철 거리비례 운임 규칙과 역-노선 구역을 적재한다.
export function insertCapitalSubwayFareRows(target, source, rules) {
  validateCapitalSubwayFareRules(rules);
  return insertSubwayFareZoneRows(target, source, rules);
}

// 서버 경로 번들 fare 구성요소에 검증된 공식 지역(부산·대전) 도시철도 운임 규칙과 역-노선 구역을 적재한다.
export function insertRegionalSubwayFareRows(target, source, rules) {
  validateRegionalSubwayFareRules(rules);
  const totals = { zoneCount: 0, ruleCount: 0, discountCount: 0, stationZoneCount: 0 };
  for (const entry of rules.regions) {
    const inserted = insertSubwayFareZoneRows(target, source, entry);
    totals.zoneCount += inserted.zoneCount;
    totals.ruleCount += inserted.ruleCount;
    totals.discountCount += inserted.discountCount;
    totals.stationZoneCount += inserted.stationZoneCount;
  }
  return totals;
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

function coveredLineIdsFromRules(rules) {
  if (Array.isArray(rules?.coveredLineIds)) {
    validateCapitalSubwayFareRules(rules);
    return rules.coveredLineIds;
  }
  if (Array.isArray(rules?.regions)) {
    validateRegionalSubwayFareRules(rules);
    return rules.regions.flatMap((entry) => entry.coveredLineIds);
  }
  throw new Error("fare rules object must provide coveredLineIds or regions");
}

// 운임 구역에 등록된 노선별 SUBWAY RIDE 간선의 공식 거리(distance_meters > 0) 커버리지를 단일 패스로 집계한다.
export function summarizeFareCoveredLineDistances(source, rules) {
  const coveredLineIds = coveredLineIdsFromRules(rules);
  const summary = new Map(coveredLineIds.map((lineId) => [lineId, { totalRideEdges: 0, positiveDistanceEdges: 0 }]));
  const rows = source.prepare(`
    SELECT substr(from_node_id, instr(from_node_id, ':') + 1) AS lineId,
           COUNT(*) AS totalRideEdges,
           SUM(CASE WHEN distance_meters > 0 THEN 1 ELSE 0 END) AS positiveDistanceEdges
      FROM network_edges
     WHERE edge_type = 'RIDE'
       AND service_class = 'SUBWAY'
     GROUP BY lineId
  `).all();
  for (const row of rows) {
    if (summary.has(row.lineId)) {
      summary.set(row.lineId, {
        totalRideEdges: Number(row.totalRideEdges),
        positiveDistanceEdges: Number(row.positiveDistanceEdges),
      });
    }
  }
  return summary;
}

// 운임 구역에 등록된 필수 노선의 공식 거리 간선이 0건으로 회귀하면 번들 방출 전에 Fail-Closed로 차단한다.
export function assertFareCoveredLinesHavePositiveDistances(source, rules, { requiredLineIds = null } = {}) {
  const summary = summarizeFareCoveredLineDistances(source, rules);
  const targets = requiredLineIds ?? [...summary.keys()];
  const missing = [];
  for (const lineId of targets) {
    const stat = summary.get(lineId);
    if (!stat || stat.positiveDistanceEdges <= 0) {
      missing.push(lineId);
    }
  }
  if (missing.length > 0) {
    missing.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    throw new Error(`fare covered lines have no positive RIDE distance_meters: ${missing.join(", ")}`);
  }
  return summary;
}
