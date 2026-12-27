import { codepointCompare, utf8ByteCompare } from "../../../lib/codepoint-compare.mjs";
import { SERVICE_DAY_BOUNDARY_SECONDS } from "../../lib/service-day-seconds.mjs";
import { hasTable } from "../../lib/validate-datapack-signatures.mjs";

// 실측·프로토콜 제약 값: 도시철도·광역철도 구간 최고 영업속도 상한(130 km/h)과
// 고속 광역철도(GTX-A, ITX-청춘) 최고 영업속도 상한(200 km/h).
export const DEFAULT_MAX_SUBWAY_SPEED_KMH = 130;
export const DEFAULT_MAX_HIGH_SPEED_RAIL_KMH = 200;
const HIGH_SPEED_LINE_IDS = new Set(["line-8604048b6430"]); // 수도권 GTX-A

// 운영 안전 제약 값: 연말·개정기 달력 만료 최소 D-30(30일) 전에 조기 감지한다.
export const DEFAULT_CALENDAR_HORIZON_DAYS = 30;
const YYYYMMDD_RE = /^(\d{4})(\d{2})(\d{2})$/u;

function haversineMeters(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function loadSemanticDistanceLookups(database) {
  const rideDistanceMeters = new Map();
  if (hasTable(database, "network_edges")) {
    const edgeCols = new Set(database.prepare("PRAGMA table_info(network_edges)").all().map((c) => c.name));
    if (edgeCols.has("from_node_id") && edgeCols.has("to_node_id") && edgeCols.has("distance_meters") && edgeCols.has("edge_type")) {
      for (const edge of database
        .prepare("SELECT from_node_id, to_node_id, distance_meters FROM network_edges WHERE edge_type = 'RIDE' AND distance_meters > 0")
        .all()) {
        const fromParts = String(edge.from_node_id).split(":");
        const toParts = String(edge.to_node_id).split(":");
        if (fromParts.length >= 2 && toParts.length >= 2 && fromParts[1] === toParts[1]) {
          const key = `${fromParts[0]}\0${toParts[0]}\0${fromParts[1]}`;
          const prev = rideDistanceMeters.get(key);
          if (prev === undefined || edge.distance_meters < prev) {
            rideDistanceMeters.set(key, edge.distance_meters);
          }
        }
      }
    }
  }
  const stationCoords = new Map();
  if (hasTable(database, "stations")) {
    const stationCols = new Set(database.prepare("PRAGMA table_info(stations)").all().map((c) => c.name));
    if (stationCols.has("latitude") && stationCols.has("longitude")) {
      for (const row of database
        .prepare("SELECT id, latitude, longitude FROM stations WHERE latitude IS NOT NULL AND longitude IS NOT NULL")
        .all()) {
        if (Number.isFinite(row.latitude) && Number.isFinite(row.longitude)) {
          stationCoords.set(row.id, { lat: row.latitude, lon: row.longitude });
        }
      }
    }
  }
  return { rideDistanceMeters, stationCoords };
}

function resolveInterStopDistanceMeters(fromStationId, toStationId, lineId, lookups) {
  const direct = lookups.rideDistanceMeters.get(`${fromStationId}\0${toStationId}\0${lineId}`);
  if (direct !== undefined) return direct;
  const reverse = lookups.rideDistanceMeters.get(`${toStationId}\0${fromStationId}\0${lineId}`);
  if (reverse !== undefined) return reverse;
  const fromCoord = lookups.stationCoords.get(fromStationId);
  const toCoord = lookups.stationCoords.get(toStationId);
  if (fromCoord && toCoord) {
    return haversineMeters(fromCoord.lat, fromCoord.lon, toCoord.lat, toCoord.lon);
  }
  return null;
}

export function validateTransitSchedule(
  database,
  pack,
  routePresence = null,
  {
    mode: semanticMode = "off",
    maxSpeedKmh = DEFAULT_MAX_SUBWAY_SPEED_KMH,
    maxHighSpeedKmh = DEFAULT_MAX_HIGH_SPEED_RAIL_KMH,
    warnings = null,
    emitStderr = false,
  } = {},
) {
  if (!["off", "warn", "error"].includes(semanticMode)) {
    throw new Error(`semanticValidation mode must be off, warn, or error: ${semanticMode}`);
  }
  if (!hasTable(database, "transit_trips")) {
    return { semanticIssues: [] };
  }
  const runSemantics = semanticMode !== "off";
  const semanticIssues = [];
  const distanceLookups = runSemantics ? loadSemanticDistanceLookups(database) : null;
  const tripCols = new Set(database.prepare("PRAGMA table_info(transit_trips)").all().map((c) => c.name));
  const hasTrainNoCol = tripCols.has("train_no");
  const hasServiceClassCol = tripCols.has("service_class");

  const calendars = new Map(
    database
      .prepare(
        `
        SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
               start_date, end_date
        FROM service_calendars
      `,
      )
      .all()
      .map((row) => [row.service_id, row]),
  );
  const calendarDateAddsByService = new Map();
  if (hasTable(database, "service_calendar_dates")) {
    for (const row of database
      .prepare("SELECT service_id, date FROM service_calendar_dates WHERE exception_type = 1")
      .all()) {
      const dates = calendarDateAddsByService.get(row.service_id) ?? [];
      dates.push(row.date);
      calendarDateAddsByService.set(row.service_id, dates);
    }
  }
  const routes = new Map(
    database
      .prepare("SELECT id, line_id FROM transit_routes")
      .all()
      .map((row) => [row.id, row]),
  );
  const tripSelect = [
    "id",
    "route_id",
    "service_id",
    ...(hasTrainNoCol ? ["train_no"] : []),
    ...(hasServiceClassCol ? ["service_class"] : []),
  ].join(", ");
  const trips = database
    .prepare(`SELECT ${tripSelect} FROM transit_trips ORDER BY id`)
    .all();
  // PRIMARY KEY (trip_id, stop_sequence) B-tree 순서대로 단일 스트리밍 패스 병합 조인해
  // trip별 N+1 쿼리·statement 재컴파일과 assertLaunchScopeLinesHaveTimetableTrips 중복 스캔을 제거한다.
  // MobilityData 의미 검증(구간 속도 상한, 0초 역간 이동, 열차번호 시간 겹침)도 같은 단일 패스에 얹는다.
  const stopTimesIter = database
    .prepare(
      `
      SELECT trip_id, stop_sequence, station_id, line_id, arrival_seconds, departure_seconds
      FROM transit_stop_times
      ORDER BY trip_id, stop_sequence
    `,
    )
    .iterate();
  let currentStop = stopTimesIter.next();
  const tripCountByLine = new Map();
  const stopTimeCountByLine = new Map();
  const trainIntervalsByKey = runSemantics && hasTrainNoCol ? new Map() : null;
  try {
    for (const trip of trips) {
      const calendar = calendars.get(trip.service_id);
      if (!calendar || !serviceCalendarHasActiveDate(calendar, calendarDateAddsByService.get(trip.service_id) ?? [])) {
        throw new Error(`${pack.id}@${pack.version} transit_trips service_id is not active: ${trip.id}`);
      }
      const route = routes.get(trip.route_id);
      if (!route) {
        throw new Error(`${pack.id}@${pack.version} transit_trips route_id is missing: ${trip.id}`);
      }
      tripCountByLine.set(route.line_id, (tripCountByLine.get(route.line_id) ?? 0) + 1);
      while (!currentStop.done && utf8ByteCompare(currentStop.value.trip_id, trip.id) < 0) {
        const orphanLineId = currentStop.value.line_id;
        stopTimeCountByLine.set(orphanLineId, (stopTimeCountByLine.get(orphanLineId) ?? 0) + 1);
        currentStop = stopTimesIter.next();
      }
      let stopCount = 0;
      let previousSequence = 0;
      let previousDeparture = -1;
      let previousStationId = null;
      let firstStopSeconds = null;
      let lastStopSeconds = null;
      let firstViolation = null;
      const speedLimitKmh =
        (hasServiceClassCol && trip.service_class === "ITX_CHEONGCHUN") || HIGH_SPEED_LINE_IDS.has(route.line_id)
          ? maxHighSpeedKmh
          : maxSpeedKmh;
      while (!currentStop.done && currentStop.value.trip_id === trip.id) {
        const stopTime = currentStop.value;
        stopCount += 1;
        stopTimeCountByLine.set(stopTime.line_id, (stopTimeCountByLine.get(stopTime.line_id) ?? 0) + 1);
        if (firstStopSeconds === null) firstStopSeconds = stopTime.arrival_seconds;
        lastStopSeconds = stopTime.departure_seconds;
        if (firstViolation === null) {
          if (stopTime.stop_sequence <= previousSequence) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times stop_sequence must be strictly increasing: ${trip.id}`;
          } else if (stopTime.arrival_seconds > stopTime.departure_seconds) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times arrival_seconds must be <= departure_seconds: ${trip.id}`;
          } else if (stopTime.arrival_seconds < previousDeparture) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times must be monotonic: ${trip.id}`;
          } else if (stopTime.arrival_seconds < SERVICE_DAY_BOUNDARY_SECONDS || stopTime.departure_seconds < SERVICE_DAY_BOUNDARY_SECONDS) {
            // #918: 03:00(운행일 경계) 전 시각은 전날 운행일의 24시 이후 초로 실어야 한다. 0시대 값이 남으면 기관과 상관없이 거부한다.
            firstViolation = `${pack.id}@${pack.version} transit_stop_times must not precede the 03:00 service-day boundary: ${trip.id}`;
          } else if (stopTime.line_id !== route.line_id) {
            firstViolation = `${pack.id}@${pack.version} transit_stop_times line_id must match route line_id: ${trip.id}`;
          } else if (runSemantics && previousStationId !== null && stopTime.station_id !== previousStationId) {
            const hopSeconds = stopTime.arrival_seconds - previousDeparture;
            if (hopSeconds <= 0) {
              semanticIssues.push({
                code: "TRANSIT_ZERO_DURATION_HOP",
                detail: `${pack.id}@${pack.version} transit_stop_times has 0s non-same-station hop: ${trip.id} (${previousStationId} -> ${stopTime.station_id})`,
              });
            } else {
              const distMeters = resolveInterStopDistanceMeters(
                previousStationId,
                stopTime.station_id,
                route.line_id,
                distanceLookups,
              );
              if (distMeters !== null && distMeters > 0) {
                const speedKmh = (distMeters / 1000) / (hopSeconds / 3600);
                if (speedKmh > speedLimitKmh) {
                  semanticIssues.push({
                    code: "TRANSIT_SPEED_EXCEEDS_BOUND",
                    detail: `${pack.id}@${pack.version} transit_stop_times speed ${speedKmh.toFixed(1)} km/h exceeds ${speedLimitKmh} km/h: ${trip.id} (${previousStationId} -> ${stopTime.station_id}, ${Math.round(distMeters)}m/${hopSeconds}s)`,
                  });
                }
              }
            }
          }
          previousSequence = stopTime.stop_sequence;
          previousDeparture = stopTime.departure_seconds;
          previousStationId = stopTime.station_id;
        }
        currentStop = stopTimesIter.next();
      }
      if (stopCount < 2) {
        throw new Error(`${pack.id}@${pack.version} transit_trips must have at least 2 stop_times: ${trip.id}`);
      }
      if (firstViolation !== null) {
        throw new Error(firstViolation);
      }
      if (trainIntervalsByKey !== null && typeof trip.train_no === "string" && trip.train_no.trim() !== "") {
        const trainKey = `${trip.service_id}\0${route.line_id}\0${trip.train_no.trim()}`;
        let list = trainIntervalsByKey.get(trainKey);
        if (!list) {
          list = [];
          trainIntervalsByKey.set(trainKey, list);
        }
        list.push({ tripId: trip.id, start: firstStopSeconds, end: lastStopSeconds });
      }
    }
    while (!currentStop.done) {
      const remainingLineId = currentStop.value.line_id;
      stopTimeCountByLine.set(remainingLineId, (stopTimeCountByLine.get(remainingLineId) ?? 0) + 1);
      currentStop = stopTimesIter.next();
    }
  } finally {
    stopTimesIter.return?.();
  }

  if (trainIntervalsByKey !== null) {
    for (const [trainKey, intervals] of trainIntervalsByKey) {
      if (intervals.length < 2) continue;
      intervals.sort((a, b) => a.start - b.start || a.end - b.end || codepointCompare(a.tripId, b.tripId));
      let active = intervals[0];
      for (let i = 1; i < intervals.length; i += 1) {
        const curr = intervals[i];
        if (curr.start < active.end) {
          const [serviceId, lineId, trainNo] = trainKey.split("\0");
          semanticIssues.push({
            code: "TRANSIT_TRAIN_INTERVAL_OVERLAP",
            detail: `${pack.id}@${pack.version} overlapping train_no interval (${serviceId}/${lineId}/${trainNo}): ${active.tripId}[${active.start}..${active.end}] overlaps ${curr.tripId}[${curr.start}..${curr.end}]`,
          });
        }
        if (curr.end > active.end) {
          active = curr;
        }
      }
    }
  }

  if (semanticIssues.length > 0) {
    if (semanticMode === "error") {
      throw new Error(semanticIssues[0].detail);
    }
    for (const issue of semanticIssues) {
      warnings?.push(issue);
      if (emitStderr) {
        process.stderr.write(`WARN [${issue.code}] ${issue.detail}\n`);
      }
    }
  }

  if (hasTable(database, "transit_frequencies")) {
    const frequencies = database
      .prepare("SELECT trip_id, start_time_seconds, end_time_seconds, headway_seconds FROM transit_frequencies")
      .all();
    const tripIds = new Set(trips.map((trip) => trip.id));
    for (const frequency of frequencies) {
      if (!tripIds.has(frequency.trip_id)) {
        throw new Error(`${pack.id}@${pack.version} transit_frequencies trip_id is missing: ${frequency.trip_id}`);
      }
      if (frequency.end_time_seconds <= frequency.start_time_seconds || frequency.headway_seconds <= 0) {
        throw new Error(`${pack.id}@${pack.version} transit_frequencies time range is invalid: ${frequency.trip_id}`);
      }
    }
  }

  if (routePresence !== null) {
    assertLaunchScopeLinesHaveTimetableTrips({
      database,
      pack,
      nationwide: routePresence.nationwide,
      tripCountByLine,
      stopTimeCountByLine,
    });
  }
  return { semanticIssues };
}

export function assertLaunchScopeLinesHaveTimetableTrips({
  database,
  pack,
  nationwide,
  tripCountByLine = null,
  stopTimeCountByLine = null,
}) {
  if (typeof nationwide !== "boolean") {
    throw new Error("launch-scope line timetable presence nationwide flag is required");
  }
  if (!nationwide) return;
  const launchScopeLineIds = [
    ...new Set([
      ...(hasTable(database, "lines")
        ? database.prepare("SELECT id FROM lines ORDER BY id").all().map((row) => row.id)
        : []),
      ...(pack.lines ?? []).map((line) => line.id),
      ...(pack.verifiedAccessibilityScope?.includedLineIds ?? []),
    ]),
  ].sort(codepointCompare);
  const resolvedTripCounts = tripCountByLine ?? new Map(
    database
      .prepare(
        `
        SELECT r.line_id AS line_id, COUNT(t.id) AS trip_count
        FROM transit_routes r
        JOIN transit_trips t ON t.route_id = r.id
        GROUP BY r.line_id
      `,
      )
      .all()
      .map((row) => [row.line_id, Number(row.trip_count)]),
  );
  const resolvedStopTimeCounts = stopTimeCountByLine ?? new Map(
    database
      .prepare(
        `
        SELECT line_id, COUNT(*) AS stop_time_count
        FROM transit_stop_times
        GROUP BY line_id
      `,
      )
      .all()
      .map((row) => [row.line_id, Number(row.stop_time_count)]),
  );
  const missingLineIds = launchScopeLineIds.filter(
    (lineId) => (resolvedTripCounts.get(lineId) ?? 0) === 0 || (resolvedStopTimeCounts.get(lineId) ?? 0) === 0,
  );
  if (missingLineIds.length > 0) {
    throw new Error(
      `${pack.id}@${pack.version} launch-scope line has 0 transit_trips: ${missingLineIds.length} (${missingLineIds.join(", ")})`,
    );
  }
}

function parseYyyymmddUtc(value, label) {
  const match = typeof value === "string" ? YYYYMMDD_RE.exec(value) : null;
  if (!match) {
    throw new Error(`${label} must be YYYYMMDD: ${value}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const millis = Date.UTC(year, month - 1, day);
  const date = new Date(millis);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`${label} is not a valid calendar date: ${value}`);
  }
  return millis;
}

function addCalendarDaysYyyymmdd(yyyymmdd, days) {
  const millis = parseYyyymmddUtc(yyyymmdd, "asOfDate");
  const shifted = new Date(millis + days * 86_400_000);
  return [
    String(shifted.getUTCFullYear()).padStart(4, "0"),
    String(shifted.getUTCMonth() + 1).padStart(2, "0"),
    String(shifted.getUTCDate()).padStart(2, "0"),
  ].join("");
}

export function validateCalendarHorizon(
  database,
  pack,
  {
    asOfDate,
    minHorizonDays = DEFAULT_CALENDAR_HORIZON_DAYS,
    mode = "error",
    warnings = null,
    emitStderr = false,
  } = {},
) {
  if (!["off", "warn", "error"].includes(mode)) {
    throw new Error(`calendarHorizon mode must be off, warn, or error: ${mode}`);
  }
  if (mode === "off" || !hasTable(database, "service_calendars")) {
    return {
      ok: true,
      asOfDate: asOfDate ?? null,
      minHorizonDays,
      requiredEndDate: null,
      maxCalendarEndDate: null,
      feedEndDate: null,
      issues: [],
    };
  }
  if (!Number.isSafeInteger(minHorizonDays) || minHorizonDays < 0) {
    throw new Error(`calendarHorizon minHorizonDays must be a non-negative integer: ${minHorizonDays}`);
  }
  const requiredEndDate = addCalendarDaysYyyymmdd(asOfDate, minHorizonDays);
  const calendarDateAddsByService = new Map();
  if (hasTable(database, "service_calendar_dates")) {
    for (const row of database
      .prepare("SELECT service_id, date FROM service_calendar_dates WHERE exception_type = 1")
      .all()) {
      const dates = calendarDateAddsByService.get(row.service_id) ?? [];
      dates.push(row.date);
      calendarDateAddsByService.set(row.service_id, dates);
    }
  }
  let maxCalendarEndDate = null;
  for (const calendar of database
    .prepare(
      `
      SELECT service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday,
             start_date, end_date
      FROM service_calendars
      ORDER BY service_id
    `,
    )
    .all()) {
    if (!serviceCalendarHasActiveDate(calendar, calendarDateAddsByService.get(calendar.service_id) ?? [])) {
      continue;
    }
    if (maxCalendarEndDate === null || calendar.end_date > maxCalendarEndDate) {
      maxCalendarEndDate = calendar.end_date;
    }
  }

  let feedEndDate = null;
  if (hasTable(database, "transit_feed_info")) {
    const feedRow = database.prepare("SELECT feed_end_date FROM transit_feed_info WHERE id = 1").get();
    if (feedRow?.feed_end_date) {
      feedEndDate = feedRow.feed_end_date;
    }
  }

  const issues = [];
  if (maxCalendarEndDate === null || maxCalendarEndDate < requiredEndDate) {
    issues.push({
      code: "CALENDAR_HORIZON_SHORT",
      detail: `${pack.id}@${pack.version} service_calendars active horizon expires within ${minHorizonDays} days: max_end_date=${maxCalendarEndDate ?? "NONE"} < required=${requiredEndDate} (as_of=${asOfDate})`,
    });
  }
  if (feedEndDate !== null && feedEndDate < requiredEndDate) {
    issues.push({
      code: "FEED_INFO_HORIZON_SHORT",
      detail: `${pack.id}@${pack.version} transit_feed_info.feed_end_date expires within ${minHorizonDays} days: feed_end_date=${feedEndDate} < required=${requiredEndDate} (as_of=${asOfDate})`,
    });
  }

  if (issues.length > 0) {
    if (mode === "error") {
      throw new Error(issues[0].detail);
    }
    for (const issue of issues) {
      warnings?.push(issue);
      if (emitStderr) {
        process.stderr.write(`WARN [${issue.code}] ${issue.detail}\n`);
      }
    }
  }

  return {
    ok: issues.length === 0,
    asOfDate,
    minHorizonDays,
    requiredEndDate,
    maxCalendarEndDate,
    feedEndDate,
    issues,
  };
}

function serviceCalendarHasActiveDate(calendar, addedDates) {
  if (calendar.start_date > calendar.end_date) {
    return false;
  }
  if (addedDates.some((date) => calendar.start_date <= date && date <= calendar.end_date)) {
    return true;
  }
  return [
    calendar.monday,
    calendar.tuesday,
    calendar.wednesday,
    calendar.thursday,
    calendar.friday,
    calendar.saturday,
    calendar.sunday,
  ].some((value) => value === 1);
}
