import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import { buildStationBindings, normalizeSeoulMetroCongestion } from "../normalize-seoul-metro-congestion.mjs";
import { insertRows } from "./datapack-sqlite-insert.mjs";
import {
  requiredInteger,
  requiredNonNegativeInteger,
  requiredString,
} from "./datapack-value-validators.mjs";

const CONGESTION_CANDIDATE_ID = "seoul-metro-congestion-statistics";
const CONGESTION_PRODUCTION_USE_SCOPE = "SERVER_ROUTE_BUNDLE_STATION_CONGESTION";
const CONGESTION_SNAPSHOT_FILE_PATTERN = /^seoul-metro-congestion-\d{8}T\d{6}Z\.json$/u;
const SEOUL_STATION_MEMBERSHIP_FILE_PATTERN = /^seoul-station-code-membership-\d{8}T\d{6}Z\.json$/u;
// 임의(휴리스틱) 상한: 동일 프로세스 내 반복 빌드·테스트에서 JSON 재파싱을 막되 메모리 상한을 고정한다.
const CANDIDATE_ADMISSION_CACHE_MAX_ENTRIES = 16;
const VERIFIED_CONGESTION_CACHE_MAX_ENTRIES = 8;

const congestionAdmissionCache = new Map();
const verifiedCongestionInputsCache = new Map();

function setBoundedCacheEntry(cache, key, value, maxEntries) {
  if (cache.size >= maxEntries && !cache.has(key)) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, value);
}

/**
 * JSON.parse 산출물 두 값이 동일한 JSON.stringify 직렬화(키 순서·형·값)를 내는지
 * 추가 문자열 할당·재해시 없이 검증한다.
 */
function jsonSerializedValuesIdentical(left, right) {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  const leftIsArray = Array.isArray(left);
  if (leftIsArray !== Array.isArray(right)) return false;
  if (leftIsArray) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) {
      if (!jsonSerializedValuesIdentical(left[i], right[i])) return false;
    }
    return true;
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (let i = 0; i < leftKeys.length; i += 1) {
    const key = leftKeys[i];
    if (key !== rightKeys[i] || !jsonSerializedValuesIdentical(left[key], right[key])) {
      return false;
    }
  }
  return true;
}

function readCongestionProductionUseAdmission(candidatesPath) {
  const rawBytes = readFileSync(candidatesPath);
  const contentSha = sha256(rawBytes);
  const cached = congestionAdmissionCache.get(contentSha);
  if (cached !== undefined) {
    return cached;
  }
  const matches = (JSON.parse(rawBytes.toString("utf8")).candidates ?? [])
    .filter(({ id }) => id === CONGESTION_CANDIDATE_ID);
  const admission = matches[0]?.evidence?.productionUseAdmission;
  const entry = Object.freeze({
    approved: matches.length === 1
      && matches[0].capabilities?.congestion?.productionUseAllowed === true
      && admission?.decision === "APPROVED"
      && admission.productionUseAllowed === true
      && admission.scope === CONGESTION_PRODUCTION_USE_SCOPE,
    rawSha256: admission?.rawSha256 ?? null,
    contentSha256: admission?.contentSha256 ?? null,
  });
  setBoundedCacheEntry(
    congestionAdmissionCache,
    contentSha,
    entry,
    CANDIDATE_ADMISSION_CACHE_MAX_ENTRIES,
  );
  return entry;
}

function assertCongestionProductionUseAdmission(repositoryRoot, snapshot, snapshotFile) {
  const candidatesPath = path.join(repositoryRoot, "tools/datapack/source-candidates.json");
  const notAdmitted = (reason) =>
    new Error(`source is not admitted for station congestion: ${CONGESTION_CANDIDATE_ID} (${reason})`);
  if (!existsSync(candidatesPath)) throw notAdmitted("source-candidates.json is missing");
  const admission = readCongestionProductionUseAdmission(candidatesPath);
  if (!admission.approved) {
    throw notAdmitted("production use is not approved");
  }
  if (admission.rawSha256 !== snapshot.rawSha256 || admission.contentSha256 !== snapshot.contentSha256) {
    throw notAdmitted(`approval does not cover snapshot ${snapshotFile}`);
  }
}

function findLatestCongestionSourceFiles(sourcesDir) {
  let latestCongestionFile = null;
  let latestMembershipFile = null;
  for (const name of readdirSync(sourcesDir)) {
    if (CONGESTION_SNAPSHOT_FILE_PATTERN.test(name)) {
      if (latestCongestionFile === null || name > latestCongestionFile) {
        latestCongestionFile = name;
      }
    } else if (SEOUL_STATION_MEMBERSHIP_FILE_PATTERN.test(name)) {
      if (latestMembershipFile === null || name > latestMembershipFile) {
        latestMembershipFile = name;
      }
    }
  }
  return { latestCongestionFile, latestMembershipFile };
}

function loadSeoulMetroCongestionForBuild(repositoryRoot, pack) {
  const sourcesDir = path.join(repositoryRoot, "tools/datapack/sources");
  if (!existsSync(sourcesDir)) {
    throw new Error("missing Seoul Metro congestion snapshot in production build: sources directory does not exist");
  }
  const { latestCongestionFile: latestFile, latestMembershipFile } = findLatestCongestionSourceFiles(sourcesDir);
  if (latestFile === null) {
    throw new Error("missing Seoul Metro congestion snapshot in production build");
  }
  const snapshotPath = path.join(sourcesDir, latestFile);
  const rawFile = latestFile.replace(/\.json$/u, ".raw.json");
  const rawPath = path.join(sourcesDir, rawFile);
  const membershipPath = latestMembershipFile === null ? null : path.join(sourcesDir, latestMembershipFile);

  const snapshotBytes = readFileSync(snapshotPath);
  const rawExists = existsSync(rawPath);
  let rawBytes = null;
  let rawSha = null;
  let membershipBytes = null;
  let verifiedContentKey = null;
  if (membershipPath !== null && rawExists) {
    rawBytes = readFileSync(rawPath);
    rawSha = sha256(rawBytes);
    membershipBytes = readFileSync(membershipPath);
    verifiedContentKey = `${sha256(snapshotBytes)}|${rawSha}|${sha256(membershipBytes)}`;
    const cached = verifiedCongestionInputsCache.get(verifiedContentKey);
    if (cached !== undefined) {
      assertCongestionProductionUseAdmission(repositoryRoot, cached.snapshot, latestFile);
      return normalizeSeoulMetroCongestion({
        snapshot: cached.snapshot,
        stationBindings: buildStationBindings({ membership: cached.membership, pack }),
      });
    }
  }

  const snapshot = JSON.parse(snapshotBytes.toString("utf8"));
  assertCongestionProductionUseAdmission(repositoryRoot, snapshot, latestFile);
  if (!Array.isArray(snapshot.rows)) {
    throw new Error(`${latestFile}: rows must be an array`);
  }
  if (snapshot.rowCount !== snapshot.rows.length) {
    throw new Error(`${latestFile}: rowCount ${snapshot.rowCount} does not match rows.length ${snapshot.rows.length}`);
  }
  if (sha256(JSON.stringify(snapshot.rows)) !== snapshot.contentSha256) {
    throw new Error(`${latestFile}: contentSha256 does not match the stored rows`);
  }
  if (!rawExists) {
    throw new Error(`${latestFile}: raw response archive ${rawFile} is missing`);
  }
  if (rawBytes === null) {
    rawBytes = readFileSync(rawPath);
    rawSha = sha256(rawBytes);
  }
  if (rawSha !== snapshot.rawSha256) {
    throw new Error(`${latestFile}: rawSha256 does not match raw response archive ${rawFile}`);
  }
  const rawData = JSON.parse(rawBytes.toString("utf8"))?.data;
  if (!jsonSerializedValuesIdentical(rawData, snapshot.rows)) {
    throw new Error(`${latestFile}: raw response archive data does not match contentSha256`);
  }
  if (membershipPath === null) {
    throw new Error("missing Seoul station code membership artifact for congestion normalization");
  }
  const membership = JSON.parse((membershipBytes ?? readFileSync(membershipPath)).toString("utf8"));

  if (verifiedContentKey !== null) {
    setBoundedCacheEntry(
      verifiedCongestionInputsCache,
      verifiedContentKey,
      { snapshot, membership },
      VERIFIED_CONGESTION_CACHE_MAX_ENTRIES,
    );
  }

  return normalizeSeoulMetroCongestion({
    snapshot,
    stationBindings: buildStationBindings({ membership, pack }),
  });
}

function assertCongestionRowsExistInPack(pack, stats) {
  const stationIds = new Set((pack.stations ?? []).map(({ id }) => id));
  const lineIds = new Set((pack.lines ?? []).map(({ id }) => id));
  const memberships = new Set((pack.stationLines ?? []).map(({ stationId, lineId }) => `${stationId}|${lineId}`));
  const missing = new Set();
  for (const row of stats) {
    const stationId = row.station_id ?? row.stationId;
    const lineId = row.line_id ?? row.lineId;
    if (!stationIds.has(stationId)) missing.add(`station ${stationId}`);
    else if (!lineIds.has(lineId)) missing.add(`line ${lineId}`);
    else if (!memberships.has(`${stationId}|${lineId}`)) missing.add(`station_lines ${stationId}|${lineId}`);
  }
  if (missing.size > 0) {
    throw new Error(`station_congestion_stats references ids missing from the pack: ${[...missing].sort(codepointCompare).join(", ")}`);
  }
}

export function insertCongestionTables(database, pack, isProductionPack, repositoryRoot) {
  let congestionStats = pack.stationCongestionStats ?? [];
  let congestionSources = pack.stationCongestionSources ?? [];

  if (isProductionPack) {
    const { stats, sources } = loadSeoulMetroCongestionForBuild(repositoryRoot, pack);
    congestionStats = stats;
    congestionSources = sources;
  }

  assertCongestionRowsExistInPack(pack, congestionStats);

  insertRows(
    database,
    "station_congestion_sources",
    ["source_snapshot_id", "dataset_label", "captured_at", "attribution"],
    congestionSources,
    (row) => [
      requiredString(row.source_snapshot_id ?? row.sourceSnapshotId, "station_congestion_sources.source_snapshot_id"),
      requiredString(row.dataset_label ?? row.datasetLabel, "station_congestion_sources.dataset_label"),
      requiredString(row.captured_at ?? row.capturedAt, "station_congestion_sources.captured_at"),
      requiredString(row.attribution, "station_congestion_sources.attribution"),
    ],
  );

  insertRows(
    database,
    "station_congestion_stats",
    [
      "station_id",
      "line_id",
      "direction",
      "day_type",
      "slot_start_minute",
      "congestion_permille",
      "source_snapshot_id",
    ],
    congestionStats,
    (row) => [
      requiredString(row.station_id ?? row.stationId, "station_congestion_stats.station_id"),
      requiredString(row.line_id ?? row.lineId, "station_congestion_stats.line_id"),
      requiredString(row.direction, "station_congestion_stats.direction"),
      requiredString(row.day_type ?? row.dayType, "station_congestion_stats.day_type"),
      requiredInteger(row.slot_start_minute ?? row.slotStartMinute, "station_congestion_stats.slot_start_minute"),
      requiredNonNegativeInteger(row.congestion_permille ?? row.congestionPermille, "station_congestion_stats.congestion_permille"),
      requiredString(row.source_snapshot_id ?? row.sourceSnapshotId, "station_congestion_stats.source_snapshot_id"),
    ],
  );
}
