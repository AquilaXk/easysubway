#!/usr/bin/env node
import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync, gzipSync } from "node:zlib";

export const DEFAULT_MAX_COMPRESSED_BYTES = 128 * 1024 * 1024;
export const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

const minimumRows = {
  station_lines: 1,
  station_exits: 1,
  data_quality_records: 1,
};
const bundledAccessibilityTables = ["facilities", "station_facility_evidence"];
const approvedToiletGateValues = new Set(["INSIDE", "OUTSIDE", "BOTH"]);
const approvedToiletFacilityTypes = new Set(["TOILET", "ACCESSIBLE_TOILET"]);
const disallowedToiletFacilityTypes = new Set(["DISABLED_TOILET", "RESTROOM"]);
// 번들 gz는 APK와 최초 설치 자산 읽기량을 정한다. Z_RLE 같은 전략은 SQLite에서 약 6배 커진다(#453).
const maxCompressedRatioVsDefaultLevel9 = 1.05;

function parseIsoNowOption(value, flagName) {
  if (value === undefined) return new Date();
  const text = requiredString(value, flagName);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== text) {
    throw new Error(`${flagName} must be an ISO-8601 UTC timestamp (YYYY-MM-DDTHH:mm:ss.sssZ)`);
  }
  return parsed;
}

const booleanCliFlags = new Set(["--fail-on-expired", "--fail-on-feed-expired"]);
const valueCliFlags = new Set([
  "--index",
  "--root",
  "--source-inventory",
  "--max-compressed-bytes",
  "--max-output-bytes",
  "--now",
]);

function parsePositiveIntOption(value, flagName, fallback) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(String(value))) {
    throw new Error(`${flagName} must be a positive integer byte limit`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${flagName} must be a safe positive integer`);
  }
  return parsed;
}

async function resolveSafeAssetPath(root, assetRelPath, packId) {
  if (path.isAbsolute(assetRelPath) || assetRelPath.includes("\\")) {
    throw new Error(`${packId} pack.asset must be a relative POSIX path`);
  }
  const segments = assetRelPath.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`${packId} pack.asset contains unsafe segment: ${assetRelPath}`);
  }
  const canonicalRoot = await realpath(root);
  let cursor = canonicalRoot;
  for (const segment of segments) {
    cursor = path.join(cursor, segment);
    const entry = await lstat(cursor);
    if (entry.isSymbolicLink()) {
      throw new Error(`${packId} pack.asset must not traverse symlinks: ${assetRelPath}`);
    }
  }
  const resolved = await realpath(cursor);
  if (!resolved.startsWith(`${canonicalRoot}${path.sep}`)) {
    throw new Error(`${packId} pack.asset escapes root: ${assetRelPath}`);
  }
  return resolved;
}

function hasKoglType1Attribution(license) {
  return license?.type === "KOGL-1"
    && license.commercialUseAllowed === true
    && license.redistributionAllowed === true
    && typeof license.name === "string"
    && license.name.includes("공공누리")
    && typeof license.attribution === "string"
    && license.attribution.includes("공공누리")
    && license.attribution.includes("출처");
}

function resolveToiletSourceApproval(sourceInventory) {
  const sources = Array.isArray(sourceInventory?.sources) ? sourceInventory.sources : [];
  const stationToiletMatches = sources.filter(({ id }) => id === "kric-station-toilet");
  const stationToilet = stationToiletMatches.length === 1 ? stationToiletMatches[0] : null;
  const hasApprovedKoglToiletGate = Boolean(
    stationToilet
    && stationToilet.productionUseAllowed === true
    && stationToilet.capabilities?.facility?.productionUseAllowed === true
    && stationToilet.admissionEvidence?.decision === "APPROVED"
    && hasKoglType1Attribution(stationToilet.license),
  );
  const disabledToiletMatches = sources.filter(({ id }) => id === "kric-disabled-toilet");
  const disabledToilet = disabledToiletMatches.length === 1 ? disabledToiletMatches[0] : null;
  const hasApprovedDisabledToilet = Boolean(
    disabledToilet
    && disabledToilet.productionUseAllowed !== false
    && disabledToilet.capabilities?.facility?.productionUseAllowed === true
    && disabledToilet.license?.commercialUseAllowed === true
    && disabledToilet.license?.redistributionAllowed === true
    && typeof disabledToilet.license?.attribution === "string"
    && disabledToilet.license.attribution.trim() !== "",
  );
  return {
    hasApprovedKoglToiletGate,
    hasApprovedToiletFacility: hasApprovedKoglToiletGate || hasApprovedDisabledToilet,
  };
}

async function loadOptionalSourceInventory(indexPath, sourceInventoryPath) {
  const explicit = sourceInventoryPath !== undefined && sourceInventoryPath !== null;
  const targetPath = explicit
    ? sourceInventoryPath
    : path.join(path.dirname(indexPath), "source-inventory.json");
  let entry;
  try {
    entry = await lstat(targetPath);
  } catch (error) {
    if (!explicit && error?.code === "ENOENT") return null;
    throw error;
  }
  if (entry.isSymbolicLink() || !entry.isFile()) {
    throw new Error(`source inventory must be a regular file without symlinks: ${targetPath}`);
  }
  return JSON.parse(await readFile(targetPath, "utf8"));
}

export async function runAudit({
  indexPath,
  root,
  sourceInventoryPath = null,
  maxCompressedBytes = DEFAULT_MAX_COMPRESSED_BYTES,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  failOnExpired = false,
  failOnFeedExpired = false,
  now = new Date(),
}) {
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new Error("now must be a valid Date");
  }
  const index = JSON.parse(await readFile(indexPath, "utf8"));
  const sourceInventory = await loadOptionalSourceInventory(indexPath, sourceInventoryPath);
  const toiletApproval = resolveToiletSourceApproval(sourceInventory);
  const freshnessExpiresAt =
    typeof index.freshnessExpiresAt === "string" && index.freshnessExpiresAt.trim() !== ""
      ? index.freshnessExpiresAt.trim()
      : null;
  const expiresAtMs = freshnessExpiresAt ? Date.parse(freshnessExpiresAt) : Number.NaN;
  const isExpired = Number.isFinite(expiresAtMs) ? expiresAtMs <= now.getTime() : null;
  const freshnessSeoulDate = Number.isFinite(expiresAtMs)
    ? formatSeoulYyyyMmDd(new Date(expiresAtMs))
    : null;
  if (failOnExpired) {
    if (!freshnessExpiresAt || !Number.isFinite(expiresAtMs)) {
      throw new Error("bundled datapack index is missing a valid freshnessExpiresAt");
    }
    if (isExpired) {
      throw new Error(`bundled datapack freshness expired at ${freshnessExpiresAt}`);
    }
  }
  const temporaryDir = await mkdtemp(path.join(tmpdir(), "easysubway-mobile-datapack-audit-"));

  try {
    const packs = [];
    for (const pack of index.packs ?? []) {
      const id = requiredString(pack.id, "pack.id");
      assertNoFixtureManifestMetadata(pack, id);
      const compressedPath = await resolveSafeAssetPath(root, requiredString(pack.asset, "pack.asset"), id);
      const compressedStat = await stat(compressedPath);
      if (!compressedStat.isFile()) {
        throw new Error(`${id} pack.asset is not a regular file`);
      }
      if (compressedStat.size > maxCompressedBytes) {
        throw new Error(`${id} compressed archive size ${compressedStat.size} exceeds limit ${maxCompressedBytes}`);
      }
      const compressedBytes = await readFile(compressedPath);
      if (compressedBytes.length > maxCompressedBytes) {
        throw new Error(`${id} compressed archive exceeds limit ${maxCompressedBytes}`);
      }
      if (pack.sha256 && pack.sha256 !== sha256(compressedBytes)) {
        throw new Error(`${id} compressed checksum mismatch`);
      }
      let sqliteBytes;
      try {
        sqliteBytes = gunzipSync(compressedBytes, { maxOutputLength: maxOutputBytes });
      } catch (error) {
        if (error?.code === "ERR_BUFFER_TOO_LARGE" || /Cannot create a Buffer larger than|maxOutputLength/i.test(error?.message ?? "")) {
          throw new Error(`${id} decompressed SQLite size exceeds limit ${maxOutputBytes} (maxOutputLength)`, { cause: error });
        }
        throw error;
      }
      if (pack.sqliteSha256 && pack.sqliteSha256 !== sha256(sqliteBytes)) {
        throw new Error(`${id} sqlite checksum mismatch`);
      }
      const sqlitePath = path.join(temporaryDir, `${id}.sqlite`);
      await writeFile(sqlitePath, sqliteBytes);
      const packReport = auditPack(
        sqlitePath,
        pack,
        compressedBytes,
        sqliteBytes,
        toiletApproval,
        now,
        freshnessSeoulDate,
      );
      if (failOnExpired) {
        const cov = packReport.timetableCoverage;
        if (cov.isFeedExpiredBeforeFreshness === true) {
          throw new Error(
            `${id} transit_feed_info.feed_end_date ${cov.feedEndDate} precedes freshnessExpiresAt KST date ${cov.freshnessSeoulDate}`,
          );
        }
        if (cov.isCalendarExpiredBeforeFreshness === true) {
          throw new Error(
            `${id} service_calendars max end_date ${cov.serviceCalendarMaxEndDate} precedes freshnessExpiresAt KST date ${cov.freshnessSeoulDate}`,
          );
        }
      }
      if (failOnFeedExpired) {
        const cov = packReport.timetableCoverage;
        if (cov.isFeedExpired === true) {
          throw new Error(`${id} transit_feed_info.feed_end_date expired (${cov.feedEndDate} < ${cov.seoulDate})`);
        }
        if (cov.isCalendarExpired === true) {
          throw new Error(`${id} service_calendars max end_date expired (${cov.serviceCalendarMaxEndDate} < ${cov.seoulDate})`);
        }
      }
      packs.push(packReport);
    }
    for (const tableName of bundledAccessibilityTables) {
      const count = packs.reduce((sum, pack) => sum + pack.rowCounts[tableName], 0);
      if (count < 1) throw new Error(`bundled ${tableName} row count ${count} is below 1`);
    }
    return {
      artifactKind: "mobile-datapack-asset-audit",
      auditedAt: now.toISOString(),
      freshnessExpiresAt,
      isExpired,
      toiletApproval,
      packs,
    };
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}

function assertNoFixtureManifestMetadata(pack, packId) {
  if (String(pack.artifactKind ?? "").toLowerCase() === "fixture") {
    throw new Error(`${packId} manifest artifactKind must not be fixture`);
  }
  for (const source of pack.sourceInventory ?? []) {
    const sourceText = [
      source.id,
      source.license,
      source.licenseStatus,
      source.license_status,
    ]
      .filter((value) => typeof value === "string")
      .join(" ")
      .toLowerCase();
    if (sourceText.includes("fixture") || sourceText.includes("review-required")) {
      throw new Error(`${packId} sourceInventory contains review-only source: ${source.id ?? "unknown"}`);
    }
  }
}

function formatSeoulYyyyMmDd(now) {
  const seoul = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const year = String(seoul.getUTCFullYear()).padStart(4, "0");
  const month = String(seoul.getUTCMonth() + 1).padStart(2, "0");
  const day = String(seoul.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function inspectTimetableCoverage(database, now, freshnessSeoulDate = null) {
  const seoulDate = formatSeoulYyyyMmDd(now);
  let feedEndDate = null;
  const hasFeedInfo = Boolean(
    database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'transit_feed_info'").get(),
  );
  if (hasFeedInfo && tableHasColumn(database, "transit_feed_info", "feed_end_date")) {
    const row = database.prepare("SELECT feed_end_date AS feedEndDate FROM transit_feed_info LIMIT 1").get();
    if (typeof row?.feedEndDate === "string" && /^\d{8}$/.test(row.feedEndDate.trim())) {
      feedEndDate = row.feedEndDate.trim();
    }
  }
  let serviceCalendarCount = 0;
  let serviceCalendarMinStartDate = null;
  let serviceCalendarMaxEndDate = null;
  const hasCalendars = Boolean(
    database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'service_calendars'").get(),
  );
  if (hasCalendars && tableHasColumn(database, "service_calendars", "start_date") && tableHasColumn(database, "service_calendars", "end_date")) {
    const row = database.prepare(
      "SELECT COUNT(*) AS count, MIN(start_date) AS minStartDate, MAX(end_date) AS maxEndDate FROM service_calendars",
    ).get();
    serviceCalendarCount = Number(row?.count ?? 0);
    if (typeof row?.minStartDate === "string" && /^\d{8}$/.test(row.minStartDate.trim())) {
      serviceCalendarMinStartDate = row.minStartDate.trim();
    }
    if (typeof row?.maxEndDate === "string" && /^\d{8}$/.test(row.maxEndDate.trim())) {
      serviceCalendarMaxEndDate = row.maxEndDate.trim();
    }
  }
  return {
    seoulDate,
    freshnessSeoulDate,
    feedEndDate,
    isFeedExpired: feedEndDate !== null ? feedEndDate < seoulDate : null,
    isFeedExpiredBeforeFreshness: feedEndDate !== null && freshnessSeoulDate !== null
      ? feedEndDate < freshnessSeoulDate
      : null,
    serviceCalendarCount,
    serviceCalendarMinStartDate,
    serviceCalendarMaxEndDate,
    isCalendarExpired: serviceCalendarMaxEndDate !== null ? serviceCalendarMaxEndDate < seoulDate : null,
    isCalendarExpiredBeforeFreshness: serviceCalendarMaxEndDate !== null && freshnessSeoulDate !== null
      ? serviceCalendarMaxEndDate < freshnessSeoulDate
      : null,
  };
}

function auditPack(sqlitePath, pack, compressedBytes, sqliteBytes, toiletApproval, now, freshnessSeoulDate) {
  const id = requiredString(pack.id, "pack.id");
  if (pack.sha256 && pack.sha256 !== sha256(compressedBytes)) {
    throw new Error(`${id} compressed checksum mismatch`);
  }
  if (pack.sqliteSha256 && pack.sqliteSha256 !== sha256(sqliteBytes)) {
    throw new Error(`${id} sqlite checksum mismatch`);
  }
  const baselineSize = gzipSync(sqliteBytes, { level: 9, mtime: 0 }).length;
  if (compressedBytes.length > baselineSize * maxCompressedRatioVsDefaultLevel9) {
    throw new Error(
      `${id} compression is inefficient: ${compressedBytes.length} B exceeds ${maxCompressedRatioVsDefaultLevel9}x of default deflate level 9 (${baselineSize} B)`,
    );
  }

  const database = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const metadata = Object.fromEntries(
      database.prepare("SELECT key, value FROM catalog_metadata").all().map((row) => [row.key, row.value]),
    );
    if (String(metadata.artifactKind ?? "").toLowerCase() === "fixture") {
      throw new Error(`${id} artifactKind must not be fixture`);
    }

    const rowCounts = {};
    for (const [tableName, minimum] of Object.entries(minimumRows)) {
      rowCounts[tableName] = tableCount(database, tableName);
      if (rowCounts[tableName] < minimum) {
        throw new Error(`${id} ${tableName} row count ${rowCounts[tableName]} is below ${minimum}`);
      }
    }
    for (const tableName of bundledAccessibilityTables) rowCounts[tableName] = tableCount(database, tableName);
    assertPlatformInfoCompleteness(database, id, toiletApproval);
    assertToiletFacilityDataApproved(database, id, toiletApproval);
    assertNoFixtureSourceInventory(database, id);
    const timetableCoverage = inspectTimetableCoverage(database, now, freshnessSeoulDate);
    return {
      id,
      artifactKind: metadata.artifactKind ?? "unspecified",
      schemaVersion: metadata.schemaVersion ?? "unknown",
      rowCounts,
      timetableCoverage,
    };
  } finally {
    database.close();
  }
}

function assertPlatformInfoCompleteness(database, packId, toiletApproval) {
  const rows = database
    .prepare(`
      SELECT station_id AS stationId, line_id AS lineId, platform_info AS platformInfo
      FROM station_lines
      ORDER BY station_id, line_id
    `)
    .all();
  if (rows.length === 0) {
    throw new Error(`${packId} station_lines.platform_info has no rows`);
  }
  for (const row of rows) {
    const raw = typeof row.platformInfo === "string" ? row.platformInfo.trim() : "";
    if (raw === "") {
      throw new Error(
        `${packId} station_lines.platform_info is empty: ${row.stationId}:${row.lineId}`,
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(
        `${packId} station_lines.platform_info is not valid JSON: ${row.stationId}:${row.lineId}`,
        { cause: error },
      );
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new Error(
        `${packId} station_lines.platform_info must be a JSON object: ${row.stationId}:${row.lineId}`,
      );
    }
    for (const key of Object.keys(parsed)) {
      if (!/toilet/i.test(key)) continue;
      if (key !== "toiletGate") {
        throw new Error(
          `${packId} station_lines.platform_info contains unapproved toilet field '${key}': ${row.stationId}:${row.lineId}`,
        );
      }
      if (typeof parsed[key] !== "string" || !approvedToiletGateValues.has(parsed[key])) {
        throw new Error(
          `${packId} station_lines.platform_info contains invalid toiletGate value '${String(parsed[key])}': ${row.stationId}:${row.lineId}`,
        );
      }
      if (!toiletApproval.hasApprovedKoglToiletGate) {
        throw new Error(
          `${packId} station_lines.platform_info contains unapproved toilet field 'toiletGate' without KOGL-1 production approval: ${row.stationId}:${row.lineId}`,
        );
      }
    }
  }
}

function tableHasColumn(database, tableName, columnName) {
  const table = database
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
    .get(tableName);
  if (!table) return false;
  return database
    .prepare(`PRAGMA table_info(${tableName})`)
    .all()
    .some((column) => column.name === columnName);
}

function assertToiletFacilityDataApproved(database, packId, toiletApproval) {
  for (const [tableName, columnName] of [
    ["facilities", "type"],
    ["station_facility_evidence", "facility_type"],
  ]) {
    if (!tableHasColumn(database, tableName, columnName)) continue;
    const rows = database
      .prepare(`SELECT DISTINCT UPPER(TRIM(COALESCE(${columnName}, ''))) AS kind FROM ${tableName}`)
      .all();
    for (const row of rows) {
      if (disallowedToiletFacilityTypes.has(row.kind)) {
        throw new Error(
          `${packId} ${tableName} contains non-canonical toilet facility type: ${row.kind}`,
        );
      }
      if (approvedToiletFacilityTypes.has(row.kind) && !toiletApproval.hasApprovedToiletFacility) {
        throw new Error(
          `${packId} ${tableName} contains unapproved toilet data without production approval: ${row.kind}`,
        );
      }
    }
  }
}

function tableCount(database, tableName) {
  const table = database
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
    .get(tableName);
  if (!table) {
    return 0;
  }
  return database.prepare(`SELECT COUNT(*) AS count FROM ${tableName}`).get().count;
}

function assertNoFixtureSourceInventory(database, packId) {
  const table = database
    .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'source_inventory'")
    .get();
  if (!table) {
    return;
  }
  const source = database
    .prepare(`
      SELECT id
      FROM source_inventory
      WHERE LOWER(COALESCE(id, '')) LIKE '%fixture%'
         OR LOWER(COALESCE(license, '')) LIKE '%fixture%'
         OR LOWER(COALESCE(license_status, '')) LIKE '%fixture%'
      LIMIT 1
    `)
    .get();
  if (source) {
    throw new Error(`${packId} sourceInventory contains fixture source: ${source.id}`);
  }
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) {
      throw new Error(`unexpected argument: ${value}`);
    }
    const key = value.slice(2);
    if (Object.hasOwn(parsed, key)) {
      throw new Error(`duplicate argument: ${value}`);
    }
    if (booleanCliFlags.has(value)) {
      parsed[key] = true;
      continue;
    }
    if (!valueCliFlags.has(value)) {
      throw new Error(`unknown argument: ${value}`);
    }
    if (index + 1 >= values.length || values[index + 1].startsWith("--")) {
      throw new Error(`${value} requires a value`);
    }
    parsed[key] = values[index + 1];
    index += 1;
  }
  return parsed;
}

function requiredArg(args, name) {
  return requiredString(args[name], `--${name}`);
}

function requiredString(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} is required`);
  }
  return value.trim();
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

if (path.resolve(process.argv[1] ?? "") === path.resolve(import.meta.filename)) {
  const args = parseArgs(process.argv.slice(2));
  const report = await runAudit({
    indexPath: path.resolve(requiredArg(args, "index")),
    root: path.resolve(requiredArg(args, "root")),
    sourceInventoryPath: args["source-inventory"] ? path.resolve(args["source-inventory"]) : null,
    maxCompressedBytes: parsePositiveIntOption(
      args["max-compressed-bytes"],
      "--max-compressed-bytes",
      DEFAULT_MAX_COMPRESSED_BYTES,
    ),
    maxOutputBytes: parsePositiveIntOption(
      args["max-output-bytes"],
      "--max-output-bytes",
      DEFAULT_MAX_OUTPUT_BYTES,
    ),
    failOnExpired: Boolean(args["fail-on-expired"]),
    failOnFeedExpired: Boolean(args["fail-on-feed-expired"]),
    // --now는 테스트 전용 고정 시각 주입이다. 워크플로에서는 생략해 실행 시각으로 만료를 판정한다.
    now: parseIsoNowOption(args.now, "--now"),
  });
  console.log(JSON.stringify(report, null, 2));
}
