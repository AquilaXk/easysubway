const STATION_NAME_ALIASES = new Map([
  // KRIC route roster uses the renamed station name; the bundled pack keeps the old name.
  ["신길온천", "능길"],
]);

export const KRIC_OFFICIAL_PLATFORM_ROSTERS_PATH =
  "tools/datapack/sources/kric-nationwide-route-rosters-20261001T050420765Z.json";
export const KRIC_OFFICIAL_PLATFORM_SNAPSHOT_PATH =
  "tools/datapack/sources/kric-nationwide-platform-toilet-20261218.json";

const PLATFORM_INFO_KEY_ORDER = [
  "oppositeCrossing",
  "platformType",
  "screenDoor",
  "safetyGap",
  "unloadDoor",
  "toiletGate",
];

export function assertOfficialPlatformSourceAdmitted(sourceInventory) {
  const matches = (sourceInventory?.sources ?? []).filter(
    ({ id }) => id === "kric-station-platform",
  );
  const source = matches.length === 1 ? matches[0] : null;
  if (!source
    || source.productionUseAllowed !== true
    || source.capabilities?.facility?.productionUseAllowed !== true
    || source.admissionEvidence?.decision !== "APPROVED") {
    throw new Error("kric-station-platform is not admitted for production platform_info");
  }
}

export function normalizeKricStationName(value) {
  return String(value ?? "")
    .replace(/\(.*?\)/g, "")
    .replace(/\s+/g, "")
    .replace(/역$/, "")
    .trim();
}

function canonicalStationName(value) {
  const normalized = normalizeKricStationName(value);
  return STATION_NAME_ALIASES.get(normalized) ?? normalized;
}

export function buildStationLineCrosswalk({ pack, rosters }) {
  const stationMap = new Map((pack.stations ?? []).map((station) => [station.id, station]));
  const rosterByKey = new Map(
    (rosters.rosters ?? []).map((roster) => [`${roster.mreaWideCd}/${roster.lnCd}`, roster]),
  );
  const scopesByLine = new Map();
  for (const scope of rosters.providerScopes ?? []) {
    if (!scopesByLine.has(scope.lineId)) scopesByLine.set(scope.lineId, []);
    scopesByLine.get(scope.lineId).push(scope);
  }

  const seen = new Set();
  const crosswalk = [];
  for (const stationLine of pack.stationLines ?? []) {
    const stationId = stationLine.stationId;
    const lineId = stationLine.lineId;
    const key = `${stationId}:${lineId}`;
    if (seen.has(key)) throw new Error(`duplicate station line in pack: ${key}`);
    seen.add(key);

    const station = stationMap.get(stationId);
    if (!station) throw new Error(`pack station is missing: ${stationId}`);
    const targetName = canonicalStationName(station.nameKo);

    let matched = null;
    for (const scope of scopesByLine.get(lineId) ?? []) {
      const roster = rosterByKey.get(`${scope.mreaWideCd}/${scope.lnCd}`);
      if (!roster) continue;
      const row = (roster.stations ?? []).find(
        (entry) => canonicalStationName(entry.stinNm) === targetName,
      );
      if (row) {
        matched = row;
        break;
      }
    }
    if (!matched) {
      throw new Error(
        `KRIC route roster has no station for pack station line: ${key} (${station.nameKo})`,
      );
    }
    crosswalk.push({
      stationId,
      lineId,
      railOprIsttCd: matched.railOprIsttCd,
      lnCd: matched.lnCd,
      stinCd: String(matched.stinCd),
    });
  }
  return crosswalk;
}

function rowKey(railOprIsttCd, lnCd, stinCd) {
  return `${railOprIsttCd}|${lnCd}|${stinCd}`;
}

function indexRowsByStation(rows) {
  const index = new Map();
  for (const row of rows ?? []) {
    const key = rowKey(row.railOprIsttCd, row.lnCd, String(row.stinCd));
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(row);
  }
  return index;
}

function uniqueNonEmpty(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim() !== "")
    .map((value) => value.trim()))];
}

export function buildOfficialPlatformInfoMap({ pack, rosters, snapshot }) {
  const crosswalk = buildStationLineCrosswalk({ pack, rosters });
  const platformIndex = indexRowsByStation(snapshot.platformRows);
  const result = new Map();

  for (const entry of crosswalk) {
    const key = rowKey(entry.railOprIsttCd, entry.lnCd, entry.stinCd);
    const platformRows = platformIndex.get(key) ?? [];
    const info = {};

    const crossings = uniqueNonEmpty(platformRows.map((row) => row.plfCplFlg));
    if (crossings.length === 1) info.oppositeCrossing = crossings[0];

    const platformTypes = uniqueNonEmpty(platformRows.map((row) => row.plfTpNm));
    if (platformTypes.length === 1) info.platformType = platformTypes[0];

    const screenDoors = uniqueNonEmpty(platformRows.map((row) => row.scrCharExt));
    if (screenDoors.length === 1) info.screenDoor = screenDoors[0];

    const safetyGaps = uniqueNonEmpty(platformRows.map((row) => row.sfFotExt));
    if (safetyGaps.length === 1) info.safetyGap = safetyGaps[0];

    // KRIC does not publish a door-side field. Only infer it for the two
    // unambiguous single-platform geometries; mixed/complex layouts stay hidden.
    // Composite layouts (for example 1섬 1상대식, 쌍섬식, 2폼3선식) keep their raw
    // platformType in platform_info; the app's display mapping must not simplify
    // them into a single side/island tag until an explicit policy exists.
    if (info.platformType === "섬식") info.unloadDoor = "LEFT";
    else if (info.platformType === "상대식") info.unloadDoor = "RIGHT";

    // kric-station-toilet is still preflight_only and not admitted to the mobile
    // source inventory, so toiletRows stay unused and toiletGate is omitted.
    result.set(`${entry.stationId}:${entry.lineId}`, info);
  }
  return result;
}

export async function resolveOfficialPlatformInfoMap({ pack, sourceInventory, read }) {
  assertOfficialPlatformSourceAdmitted(sourceInventory);
  const [rostersBytes, snapshotBytes] = await Promise.all([
    read(KRIC_OFFICIAL_PLATFORM_ROSTERS_PATH),
    read(KRIC_OFFICIAL_PLATFORM_SNAPSHOT_PATH),
  ]);
  const rosters = JSON.parse(rostersBytes.toString("utf8"));
  const snapshot = JSON.parse(snapshotBytes.toString("utf8"));
  if (rosters?.artifactKind !== "kric-nationwide-route-rosters"
    || snapshot?.artifactKind !== "kric-nationwide-platform-toilet-snapshot"
    || !Array.isArray(snapshot.platformRows)
    || !snapshot.sourceIds?.includes("kric-station-platform")) {
    throw new Error("official KRIC platform_info snapshot identity is invalid");
  }
  const official = buildOfficialPlatformInfoMap({ pack, rosters, snapshot });
  return new Map(
    [...official].map(([key, info]) => [key, formatOfficialPlatformInfo(info)]),
  );
}

export function formatOfficialPlatformInfo(info) {
  const ordered = {};
  for (const key of PLATFORM_INFO_KEY_ORDER) {
    if (info && info[key] !== undefined && info[key] !== null && info[key] !== "") {
      ordered[key] = String(info[key]);
    }
  }
  return JSON.stringify(ordered);
}
