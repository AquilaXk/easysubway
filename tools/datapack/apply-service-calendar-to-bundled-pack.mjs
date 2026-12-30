#!/usr/bin/env node
// 번들 nationwide 팩의 service_calendars·service_calendar_dates·transit_feed_info를
// 전국 정본 팩의 공식 달력으로 맞춘다. 정본 팩 행은 후보 생성기가 승인 원천과
// KASI 공휴일 스냅샷에서 만든 값이므로 원천을 다시 수집하지 않는다.
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { gzipBundledPack } from "./apply-accessibility-evidence-to-bundled-pack.mjs";
import { boolFlag, requiredString } from "./lib/datapack-value-validators.mjs";
import { gunzipWithLimit } from "./lib/bounded-zlib.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";

const defaultRoot = path.resolve(import.meta.dirname, "../..");
const BUNDLED_CATALOG_USER_VERSION = 19;
const DEFAULT_CANONICAL_PACK = "tools/datapack/release/nationwide-production-canonical-pack.json";
const DEFAULT_PACK = "apps/mobile/assets/datapacks/nationwide.sqlite.gz";
const DEFAULT_INDEX = "apps/mobile/assets/datapacks/index.json";
// 번들 trip이 참조하는 서비스 ID → 정본 팩의 공식 달력 서비스 ID.
// weekday-kric/holiday-kric은 정본 수도권 달력과 같은 요일 구성(평일/주말·공휴일)이다.
export const BUNDLED_SERVICE_CALENDAR_SOURCES = Object.freeze({
  "weekday-kric": "kric-capital-weekday",
  "holiday-kric": "kric-capital-weekend-holiday",
  "incheon-line1-weekday-2026": "incheon-line1-weekday-2026",
  "incheon-line1-holiday-2026": "incheon-line1-holiday-2026",
  "incheon-line2-weekday-2026": "incheon-line2-weekday-2026",
  "incheon-line2-holiday-2026": "incheon-line2-holiday-2026",
});
const DAY_FLAGS = Object.freeze([
  "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
]);
const DATE_PATTERN = /^[0-9]{8}$/u;

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function requiredDate(value, label) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new Error(`${label} must be a YYYYMMDD date`);
  }
  return value;
}

function compareCalendars(left, right) {
  return codepointCompare(left.serviceId, right.serviceId);
}

function compareDates(left, right) {
  return codepointCompare(left.serviceId, right.serviceId) || codepointCompare(left.date, right.date);
}

export function canonicalBundleServiceCalendarRows(pack) {
  if (!pack || !Array.isArray(pack.serviceCalendars) || !Array.isArray(pack.serviceCalendarDates)) {
    throw new Error("canonical service calendar rows are missing");
  }
  const feed = Array.isArray(pack.transitFeedInfo)
    ? pack.transitFeedInfo.find(({ id }) => id === 1) ?? pack.transitFeedInfo[0]
    : null;
  const feedEndDate = requiredDate(feed?.feedEndDate, "canonical transitFeedInfo.feedEndDate");
  const sourceCalendars = new Map(pack.serviceCalendars.map((row) => [row.serviceId, row]));
  const sourceDates = new Map();
  for (const row of pack.serviceCalendarDates) {
    const serviceId = requiredString(row.serviceId, "serviceCalendarDates.serviceId");
    const bucket = sourceDates.get(serviceId);
    if (bucket) bucket.push(row);
    else sourceDates.set(serviceId, [row]);
  }
  const serviceCalendars = [];
  const serviceCalendarDates = [];
  for (const [serviceId, sourceId] of Object.entries(BUNDLED_SERVICE_CALENDAR_SOURCES).sort(([left], [right]) =>
    codepointCompare(left, right))) {
    const calendar = sourceCalendars.get(sourceId);
    if (!calendar) throw new Error(`canonical service calendar is missing: ${sourceId}`);
    if (calendar.provenanceKind !== "OFFICIAL_SOURCE") {
      throw new Error(`canonical service calendar is not official: ${sourceId}`);
    }
    const startDate = requiredDate(calendar.startDate, `serviceCalendars.startDate (${sourceId})`);
    const endDate = requiredDate(calendar.endDate, `serviceCalendars.endDate (${sourceId})`);
    if (startDate > endDate) throw new Error(`canonical service calendar start_date exceeds end_date: ${sourceId}`);
    if (endDate > feedEndDate) throw new Error(`canonical service calendar outlives feedEndDate: ${sourceId}`);
    const row = {
      serviceId,
      ...Object.fromEntries(DAY_FLAGS.map((day) => [day, boolFlag(calendar[day], `serviceCalendars.${day} (${sourceId})`)])),
      startDate,
      endDate,
      timezone: typeof calendar.timezone === "string" && calendar.timezone.trim() !== ""
        ? calendar.timezone.trim()
        : "Asia/Seoul",
    };
    if (!DAY_FLAGS.some((day) => row[day] === 1)) {
      throw new Error(`canonical service calendar runs on no weekday: ${sourceId}`);
    }
    serviceCalendars.push(row);
    const seenDates = new Set();
    for (const exception of sourceDates.get(sourceId) ?? []) {
      const date = requiredDate(exception.date, `serviceCalendarDates.date (${sourceId})`);
      if (date < startDate || date > endDate) {
        throw new Error(`canonical service calendar exception is outside its window: ${sourceId}:${date}`);
      }
      if (![1, 2].includes(exception.exceptionType)) {
        throw new Error(`canonical service calendar exception_type is invalid: ${sourceId}:${date}`);
      }
      if (seenDates.has(date)) throw new Error(`duplicate canonical service calendar date: ${sourceId}:${date}`);
      seenDates.add(date);
      serviceCalendarDates.push({ serviceId, date, exceptionType: exception.exceptionType });
    }
  }
  serviceCalendars.sort(compareCalendars);
  serviceCalendarDates.sort(compareDates);
  return { serviceCalendars, serviceCalendarDates, feedEndDate };
}

export async function readCanonicalBundleServiceCalendarRows({ canonicalPath }) {
  const document = JSON.parse(await readFile(canonicalPath, "utf8"));
  const pack = Array.isArray(document?.packs)
    ? document.packs.find(({ id }) => id === "nationwide")
    : null;
  if (!pack) throw new Error("nationwide canonical pack is missing");
  return canonicalBundleServiceCalendarRows(pack);
}

function requireBundledCatalogVersion(database) {
  const current = database.prepare("PRAGMA user_version").get().user_version;
  if (current !== BUNDLED_CATALOG_USER_VERSION) {
    throw new Error(
      `service calendar postprocessor requires catalog user_version ${BUNDLED_CATALOG_USER_VERSION}, got ${current}`,
    );
  }
}

function assertIntegrity(database) {
  const integrity = database.prepare("PRAGMA integrity_check").get();
  if (integrity.integrity_check !== "ok") throw new Error("bundled datapack integrity_check failed");
  const foreignKeyViolations = database.prepare("PRAGMA foreign_key_check").all();
  if (foreignKeyViolations.length > 0) throw new Error("bundled datapack foreign_key_check failed");
}

export function replaceServiceCalendarRowsInDatabase(database, rows) {
  requireBundledCatalogVersion(database);
  database.exec("PRAGMA foreign_keys = ON");
  const expected = new Map(rows.serviceCalendars.map((row) => [row.serviceId, row]));
  for (const { serviceId } of database.prepare("SELECT DISTINCT service_id AS serviceId FROM transit_trips").all()) {
    if (!expected.has(serviceId)) {
      throw new Error(`bundled transit trips reference an unmapped service calendar: ${serviceId}`);
    }
  }
  for (const current of database.prepare(
    `SELECT service_id AS serviceId, ${DAY_FLAGS.join(", ")} FROM service_calendars ORDER BY service_id COLLATE BINARY`,
  ).all()) {
    const target = expected.get(current.serviceId);
    if (!target) throw new Error(`bundled service calendar has no canonical mapping: ${current.serviceId}`);
    if (DAY_FLAGS.some((day) => current[day] !== target[day])) {
      throw new Error(`bundled service calendar weekday flags mismatch: ${current.serviceId}`);
    }
  }
  const insertCalendar = database.prepare(`
    INSERT INTO service_calendars (
      service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
      start_date, end_date, timezone
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);
  const insertDate = database.prepare(
    "INSERT INTO service_calendar_dates (service_id, date, exception_type) VALUES (?,?,?)",
  );
  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec("PRAGMA defer_foreign_keys = ON");
    database.exec("DELETE FROM service_calendar_dates");
    database.exec("DELETE FROM service_calendars");
    for (const row of rows.serviceCalendars) {
      insertCalendar.run(
        row.serviceId,
        ...DAY_FLAGS.map((day) => row[day]),
        row.startDate, row.endDate, row.timezone,
      );
    }
    for (const row of rows.serviceCalendarDates) {
      insertDate.run(row.serviceId, row.date, row.exceptionType);
    }
    const updated = database.prepare("UPDATE transit_feed_info SET feed_end_date = ? WHERE id = 1").run(rows.feedEndDate);
    if (updated.changes !== 1) throw new Error("bundled transit_feed_info row is missing");
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  assertIntegrity(database);
  return {
    serviceCalendars: rows.serviceCalendars.length,
    serviceCalendarDates: rows.serviceCalendarDates.length,
    feedEndDate: rows.feedEndDate,
  };
}

function storedServiceCalendarRows(database) {
  return {
    serviceCalendars: database.prepare(
      `SELECT service_id AS serviceId, ${DAY_FLAGS.join(", ")}, start_date AS startDate, end_date AS endDate, timezone
       FROM service_calendars ORDER BY service_id COLLATE BINARY`,
    ).all().map((row) => ({ ...row })),
    serviceCalendarDates: database.prepare(
      `SELECT service_id AS serviceId, date, exception_type AS exceptionType
       FROM service_calendar_dates ORDER BY service_id COLLATE BINARY, date COLLATE BINARY`,
    ).all().map((row) => ({ ...row })),
    feedEndDate: database.prepare("SELECT feed_end_date AS feedEndDate FROM transit_feed_info WHERE id = 1").get()?.feedEndDate ?? null,
  };
}

export function assertBundleServiceCalendarRows(database, rows) {
  requireBundledCatalogVersion(database);
  assertIntegrity(database);
  const stored = storedServiceCalendarRows(database);
  const expected = {
    serviceCalendars: [...rows.serviceCalendars].sort(compareCalendars),
    serviceCalendarDates: [...rows.serviceCalendarDates].sort(compareDates),
    feedEndDate: rows.feedEndDate,
  };
  if (JSON.stringify(stored) !== JSON.stringify(expected)) {
    throw new Error("bundled nationwide service calendars are stale");
  }
}

function assertBundleIdentity(index, gzipBytes, sqliteBytes) {
  const pack = index.packs?.find(({ id }) => id === "nationwide");
  if (!pack || pack.sha256 !== sha256(gzipBytes)
    || pack.sqliteSha256 !== sha256(sqliteBytes)
    || pack.byteSize !== gzipBytes.length) {
    throw new Error("bundled nationwide service calendar pack index is stale");
  }
}

async function main() {
  const root = path.resolve(option("--root", defaultRoot));
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const indexPath = path.resolve(root, option("--index", DEFAULT_INDEX));
  const canonicalPath = path.resolve(root, option("--canonical", DEFAULT_CANONICAL_PACK));
  const check = process.argv.includes("--check");
  const rows = await readCanonicalBundleServiceCalendarRows({ canonicalPath });
  const directory = await mkdtemp(path.join(os.tmpdir(), `service-calendar-pack-${randomUUID()}-`));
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
        assertBundleServiceCalendarRows(database, rows);
      } finally {
        database.close();
      }
      assertBundleIdentity(JSON.parse(await readFile(indexPath, "utf8")), currentGzipBytes, await readFile(sqlitePath));
      return;
    }
    const database = new DatabaseSync(sqlitePath);
    try {
      replaceServiceCalendarRowsInDatabase(database, rows);
      assertBundleServiceCalendarRows(database, rows);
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
    process.stdout.write(
      `service calendars synced: ${rows.serviceCalendars.length}, calendar dates synced: ${rows.serviceCalendarDates.length}, feed_end_date: ${rows.feedEndDate}\n`,
    );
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
