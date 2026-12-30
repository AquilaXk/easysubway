import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import {
  BUNDLED_SERVICE_CALENDAR_SOURCES,
  assertBundleServiceCalendarRows,
  canonicalBundleServiceCalendarRows,
  readCanonicalBundleServiceCalendarRows,
  replaceServiceCalendarRowsInDatabase,
} from "./apply-service-calendar-to-bundled-pack.mjs";

const OFFICIAL_PACK = {
  serviceCalendars: [
    { serviceId: "kric-capital-weekday", monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
    { serviceId: "kric-capital-weekend-holiday", monday: false, tuesday: false, wednesday: false, thursday: false, friday: false, saturday: true, sunday: true, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
    { serviceId: "incheon-line1-weekday-2026", monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
    { serviceId: "incheon-line1-holiday-2026", monday: false, tuesday: false, wednesday: false, thursday: false, friday: false, saturday: true, sunday: true, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
    { serviceId: "incheon-line2-weekday-2026", monday: true, tuesday: true, wednesday: true, thursday: true, friday: true, saturday: false, sunday: false, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
    { serviceId: "incheon-line2-holiday-2026", monday: false, tuesday: false, wednesday: false, thursday: false, friday: false, saturday: true, sunday: true, startDate: "20260101", endDate: "20271231", provenanceKind: "OFFICIAL_SOURCE" },
  ],
  serviceCalendarDates: [
    { serviceId: "kric-capital-weekday", date: "20270101", exceptionType: 2 },
    { serviceId: "kric-capital-weekend-holiday", date: "20270101", exceptionType: 1 },
    { serviceId: "incheon-line1-weekday-2026", date: "20270101", exceptionType: 2 },
    { serviceId: "incheon-line1-holiday-2026", date: "20270101", exceptionType: 1 },
    { serviceId: "incheon-line2-weekday-2026", date: "20270101", exceptionType: 2 },
    { serviceId: "incheon-line2-holiday-2026", date: "20270101", exceptionType: 1 },
  ],
  transitFeedInfo: [{ id: 1, feedEndDate: "20271231" }],
};

function bundleDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec(`
    PRAGMA user_version = 19;
    CREATE TABLE service_calendars (
      service_id TEXT PRIMARY KEY,
      monday INTEGER NOT NULL,
      tuesday INTEGER NOT NULL,
      wednesday INTEGER NOT NULL,
      thursday INTEGER NOT NULL,
      friday INTEGER NOT NULL,
      saturday INTEGER NOT NULL,
      sunday INTEGER NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'Asia/Seoul'
    );
    CREATE TABLE service_calendar_dates (
      service_id TEXT NOT NULL,
      date TEXT NOT NULL,
      exception_type INTEGER NOT NULL,
      PRIMARY KEY (service_id, date),
      FOREIGN KEY (service_id) REFERENCES service_calendars(service_id)
    );
    CREATE TABLE transit_trips (
      id TEXT PRIMARY KEY,
      service_id TEXT NOT NULL,
      FOREIGN KEY (service_id) REFERENCES service_calendars(service_id)
    );
    CREATE TABLE transit_feed_info (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      feed_end_date TEXT NOT NULL
    );
    INSERT INTO service_calendars VALUES ('weekday-kric', 1, 1, 1, 1, 1, 0, 0, '20260101', '20261231', 'Asia/Seoul');
    INSERT INTO service_calendars VALUES ('holiday-kric', 0, 0, 0, 0, 0, 1, 1, '20260101', '20261231', 'Asia/Seoul');
    INSERT INTO service_calendar_dates VALUES ('weekday-kric', '20260101', 2);
    INSERT INTO service_calendar_dates VALUES ('holiday-kric', '20260101', 1);
    INSERT INTO transit_trips VALUES ('trip-1', 'weekday-kric');
    INSERT INTO transit_trips VALUES ('trip-2', 'holiday-kric');
    INSERT INTO transit_feed_info VALUES (1, '20261231');
  `);
  return database;
}

function bundleRows() {
  return {
    serviceCalendars: [
      { serviceId: "weekday-kric", monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1, saturday: 0, sunday: 0, startDate: "20260101", endDate: "20271231", timezone: "Asia/Seoul" },
      { serviceId: "holiday-kric", monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 1, sunday: 1, startDate: "20260101", endDate: "20271231", timezone: "Asia/Seoul" },
    ],
    serviceCalendarDates: [
      { serviceId: "holiday-kric", date: "20270101", exceptionType: 1 },
      { serviceId: "weekday-kric", date: "20270101", exceptionType: 2 },
    ],
    feedEndDate: "20271231",
  };
}

test("canonicalBundleServiceCalendarRows는 번들 서비스 ID로 공식 달력과 예외·피드 지평을 매핑한다", () => {
  const rows = canonicalBundleServiceCalendarRows(OFFICIAL_PACK);
  assert.deepEqual(rows.serviceCalendars.map(({ serviceId }) => serviceId), Object.keys(BUNDLED_SERVICE_CALENDAR_SOURCES).sort());
  assert.ok(rows.serviceCalendars.every(({ startDate, endDate, timezone }) =>
    startDate === "20260101" && endDate === "20271231" && timezone === "Asia/Seoul"));
  assert.deepEqual(rows.serviceCalendars.find(({ serviceId }) => serviceId === "weekday-kric"), {
    serviceId: "weekday-kric", monday: 1, tuesday: 1, wednesday: 1, thursday: 1, friday: 1,
    saturday: 0, sunday: 0, startDate: "20260101", endDate: "20271231", timezone: "Asia/Seoul",
  });
  assert.deepEqual(rows.serviceCalendarDates.find(({ serviceId, exceptionType }) =>
    serviceId === "holiday-kric" && exceptionType === 1), { serviceId: "holiday-kric", date: "20270101", exceptionType: 1 });
  assert.equal(rows.feedEndDate, "20271231");
  assert.equal(rows.serviceCalendarDates.length, 6);
});

test("canonicalBundleServiceCalendarRows는 비공식·누락·지평 이탈 달력을 거부한다", () => {
  const nonOfficial = structuredClone(OFFICIAL_PACK);
  nonOfficial.serviceCalendars[0].provenanceKind = "DERIVED";
  assert.throws(() => canonicalBundleServiceCalendarRows(nonOfficial), /not official: kric-capital-weekday/);

  const missingCalendar = structuredClone(OFFICIAL_PACK);
  missingCalendar.serviceCalendars = missingCalendar.serviceCalendars.filter(({ serviceId }) => serviceId !== "incheon-line2-holiday-2026");
  assert.throws(() => canonicalBundleServiceCalendarRows(missingCalendar), /missing: incheon-line2-holiday-2026/);

  const pastFeed = structuredClone(OFFICIAL_PACK);
  pastFeed.transitFeedInfo = [{ id: 1, feedEndDate: "20261231" }];
  assert.throws(() => canonicalBundleServiceCalendarRows(pastFeed), /outlives feedEndDate/);

  const outsideWindow = structuredClone(OFFICIAL_PACK);
  outsideWindow.serviceCalendars[0].startDate = "20270102";
  assert.throws(() => canonicalBundleServiceCalendarRows(outsideWindow), /outside its window/);

  const badType = structuredClone(OFFICIAL_PACK);
  badType.serviceCalendarDates[0].exceptionType = 3;
  assert.throws(() => canonicalBundleServiceCalendarRows(badType), /exception_type is invalid/);

  const noFeed = structuredClone(OFFICIAL_PACK);
  noFeed.transitFeedInfo = [];
  assert.throws(() => canonicalBundleServiceCalendarRows(noFeed), /feedEndDate must be a YYYYMMDD date/);
});

test("readCanonicalBundleServiceCalendarRows는 nationwide 팩이 없는 정본을 거부한다", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "service-calendar-source-"));
  try {
    const canonicalPath = path.join(directory, "canonical.json");
    writeFileSync(canonicalPath, JSON.stringify({ packs: [{ id: "capital", ...OFFICIAL_PACK }] }));
    await assert.rejects(
      readCanonicalBundleServiceCalendarRows({ canonicalPath }),
      /nationwide canonical pack is missing/,
    );
    writeFileSync(canonicalPath, JSON.stringify({ packs: [{ id: "nationwide", ...OFFICIAL_PACK }] }));
    const rows = await readCanonicalBundleServiceCalendarRows({ canonicalPath });
    assert.equal(rows.serviceCalendars.length, 6);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("replaceServiceCalendarRowsInDatabase는 달력·예외·피드 지평을 교체하고 검증한다", () => {
  const database = bundleDatabase();
  try {
    const rows = bundleRows();
    assert.deepEqual(replaceServiceCalendarRowsInDatabase(database, rows), {
      serviceCalendars: 2,
      serviceCalendarDates: 2,
      feedEndDate: "20271231",
    });
    assert.equal(database.prepare("SELECT end_date FROM service_calendars WHERE service_id = 'weekday-kric'").get().end_date, "20271231");
    assert.equal(database.prepare("SELECT feed_end_date FROM transit_feed_info WHERE id = 1").get().feed_end_date, "20271231");
    assert.deepEqual(database.prepare("SELECT service_id, date, exception_type FROM service_calendar_dates ORDER BY service_id, date").all()
      .map((row) => ({ ...row })), [
      { service_id: "holiday-kric", date: "20270101", exception_type: 1 },
      { service_id: "weekday-kric", date: "20270101", exception_type: 2 },
    ]);
    assert.doesNotThrow(() => assertBundleServiceCalendarRows(database, rows));
    assert.throws(
      () => assertBundleServiceCalendarRows(database, { ...rows, feedEndDate: "20281231" }),
      /service calendars are stale/,
    );
  } finally {
    database.close();
  }
});

test("replaceServiceCalendarRowsInDatabase는 매핑·요일 구성·피드 행 누락을 거부한다", () => {
  const unmappedTripDatabase = bundleDatabase();
  try {
    unmappedTripDatabase.prepare("INSERT INTO service_calendars VALUES ('other-service', 1, 1, 1, 1, 1, 0, 0, '20260101', '20261231', 'Asia/Seoul')").run();
    unmappedTripDatabase.prepare("INSERT INTO transit_trips VALUES ('trip-3', 'other-service')").run();
    assert.throws(
      () => replaceServiceCalendarRowsInDatabase(unmappedTripDatabase, bundleRows()),
      /unmapped service calendar: other-service/,
    );
  } finally {
    unmappedTripDatabase.close();
  }

  const flagMismatchDatabase = bundleDatabase();
  try {
    flagMismatchDatabase.prepare("UPDATE service_calendars SET saturday = 1 WHERE service_id = 'weekday-kric'").run();
    assert.throws(
      () => replaceServiceCalendarRowsInDatabase(flagMismatchDatabase, bundleRows()),
      /weekday flags mismatch: weekday-kric/,
    );
  } finally {
    flagMismatchDatabase.close();
  }

  const missingFeedDatabase = bundleDatabase();
  try {
    missingFeedDatabase.exec("DELETE FROM transit_feed_info");
    assert.throws(
      () => replaceServiceCalendarRowsInDatabase(missingFeedDatabase, bundleRows()),
      /transit_feed_info row is missing/,
    );
  } finally {
    missingFeedDatabase.close();
  }
});

test("tracked bundled pack service calendars match canonical production pack", () => {
  execFileSync(
    process.execPath,
    [path.resolve(import.meta.dirname, "apply-service-calendar-to-bundled-pack.mjs"), "--check"],
    { stdio: "pipe" },
  );
});
