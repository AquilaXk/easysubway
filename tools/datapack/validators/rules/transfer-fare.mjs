import { LINE_I18N_CATALOG_METADATA_KEY } from "../../lib/line-i18n-names.mjs";
import { officialOdFareQuoteSetHash } from "../../lib/official-od-fare-evidence.mjs";
import { hasTable } from "../../lib/validate-datapack-signatures.mjs";

export function validateFareTables(database, pack) {
  if (!hasTable(database, "fare_zones")) {
    return;
  }
  const fareZoneCount = database.prepare("SELECT COUNT(*) AS count FROM fare_zones").get().count;
  const fareRuleCount = database.prepare("SELECT COUNT(*) AS count FROM fare_rules").get().count;
  const stationFareZoneCount = database.prepare("SELECT COUNT(*) AS count FROM station_fare_zones").get().count;
  if (fareZoneCount === 0 && fareRuleCount === 0 && stationFareZoneCount === 0) {
    return;
  }
  if (fareZoneCount === 0) {
    throw new Error(`${pack.id}@${pack.version} fare rules require at least one fare_zones row`);
  }
  if (fareRuleCount === 0) {
    throw new Error(`${pack.id}@${pack.version} fare zones require at least one fare_rules row`);
  }

  const zonesWithoutRules = database
    .prepare(
      `
      SELECT z.id
      FROM fare_zones z
      LEFT JOIN fare_rules r ON r.zone_id = z.id
      WHERE r.id IS NULL
      ORDER BY z.id
    `,
    )
    .all();
  if (zonesWithoutRules.length > 0) {
    throw new Error(`${pack.id}@${pack.version} fare zone has no rule: ${zonesWithoutRules[0].id}`);
  }

  const unmapped = database
    .prepare(
      `
      SELECT sl.station_id, sl.line_id
      FROM station_lines sl
      LEFT JOIN station_fare_zones sfz
        ON sfz.station_id = sl.station_id AND sfz.line_id = sl.line_id
      WHERE sfz.zone_id IS NULL
      ORDER BY sl.station_id, sl.line_id
    `,
    )
    .all();
  if (unmapped.length > 0) {
    const first = unmapped[0];
    throw new Error(`${pack.id}@${pack.version} fare zone mapping missing: ${first.station_id}/${first.line_id}`);
  }
}

export function validateOfficialOdFareQuotes(database, pack, admissions) {
  if (!hasTable(database, "official_od_fare_quotes")) return;
  const rows = database.prepare("SELECT * FROM official_od_fare_quotes").all();
  if (rows.length === 0) return;
  const sourceIds = new Set(pack.sourceInventory.map((source) => source.id));
  validateOfficialOdFareQuoteRows(rows, sourceIds, admissions, pack);
  validateOfficialOdFareQuoteSets(rows, admissions, pack);
}

function validateOfficialOdFareQuoteRows(rows, sourceIds, admissions, pack) {
  for (const row of rows) {
    const admission = admissions?.get(row.source_id);
    if (admission?.decision !== "APPROVED") {
      throw new Error(`${pack.id}@${pack.version} official OD fare admission is not approved`);
    }
    if (row.origin_station_id === row.destination_station_id) {
      throw new Error(`${pack.id}@${pack.version} official OD fare endpoints must be distinct`);
    }
    if (!sourceIds.has(row.source_id)) {
      throw new Error(`${pack.id}@${pack.version} official OD fare source_id is not in sourceInventory`);
    }
    if (row.snapshot_id !== admission.snapshotId) {
      throw new Error(`${pack.id}@${pack.version} official OD fare snapshot_id must match admission`);
    }
    if (row.mapping_ledger_hash !== admission.fareStationLineMappingLedgerHash) {
      throw new Error(`${pack.id}@${pack.version} official OD fare mapping_ledger_hash must match admission`);
    }
    for (const field of [
      "gnrl_card_fare",
      "gnrl_cash_fare",
      "yung_card_fare",
      "yung_cash_fare",
      "child_card_fare",
      "child_cash_fare",
    ]) {
      if (!Number.isSafeInteger(row[field]) || row[field] < 0) {
        throw new Error(`${pack.id}@${pack.version} official OD fare ${field} must be a non-negative integer`);
      }
    }
  }
}

function validateOfficialOdFareQuoteSets(rows, admissions, pack) {
  const rowsBySourceId = new Map();
  for (const row of rows) {
    let sourceRows = rowsBySourceId.get(row.source_id);
    if (!sourceRows) {
      sourceRows = [];
      rowsBySourceId.set(row.source_id, sourceRows);
    }
    sourceRows.push(row);
  }
  for (const [sourceId, sourceRows] of rowsBySourceId) {
    const admission = admissions.get(sourceId);
    if (sourceRows.length !== admission.quoteCount) {
      throw new Error(`${pack.id}@${pack.version} official OD fare quote count must match admission`);
    }
    const quoteSetHash = officialOdFareQuoteSetHash(sourceRows.map((row) => ({
      originStationId: row.origin_station_id,
      destinationStationId: row.destination_station_id,
      gnrlCardFare: row.gnrl_card_fare,
      gnrlCashFare: row.gnrl_cash_fare,
      yungCardFare: row.yung_card_fare,
      yungCashFare: row.yung_cash_fare,
      childCardFare: row.child_card_fare,
      childCashFare: row.child_cash_fare,
    })));
    if (quoteSetHash !== admission.quoteSetHash) {
      throw new Error(`${pack.id}@${pack.version} official OD fare quote set hash must match admission`);
    }
  }
}

/**
 * catalog_metadata에 선택적 line_i18n_names_v1 항목이 실린 경우 구조를 fail-closed 검증한다.
 */
export function validateCatalogLineI18nMetadataIfPresent(database, pack) {
  if (!hasTable(database, "catalog_metadata")) return;
  const row = database
    .prepare("SELECT value FROM catalog_metadata WHERE key = ?")
    .get(LINE_I18N_CATALOG_METADATA_KEY);
  if (!row) return;
  let parsed;
  try {
    parsed = JSON.parse(row.value);
  } catch {
    throw new Error(`${pack.id}@${pack.version} catalog_metadata.${LINE_I18N_CATALOG_METADATA_KEY} must be valid JSON`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
    || parsed.schemaVersion !== 1 || !parsed.lines || typeof parsed.lines !== "object" || Array.isArray(parsed.lines)) {
    throw new Error(`${pack.id}@${pack.version} catalog_metadata.${LINE_I18N_CATALOG_METADATA_KEY} schema is invalid`);
  }
  for (const [lineId, names] of Object.entries(parsed.lines)) {
    if (!names || typeof names !== "object" || Array.isArray(names)
      || typeof names.name_en !== "string" || names.name_en.trim() === ""
      || typeof names.name_ja !== "string" || names.name_ja.trim() === ""
      || typeof names.name_zh_hans !== "string" || names.name_zh_hans.trim() === "") {
      throw new Error(`${pack.id}@${pack.version} catalog_metadata.${LINE_I18N_CATALOG_METADATA_KEY} entry invalid for ${lineId}`);
    }
  }
}
