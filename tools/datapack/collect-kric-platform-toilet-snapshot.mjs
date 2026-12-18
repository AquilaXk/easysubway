#!/usr/bin/env node
// Collects sanitized KRIC station platform and toilet rows for every pack station line.
// The service key is read from KRIC_SERVICE_KEY and is never written to the snapshot.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildStationLineCrosswalk } from "./lib/kric-official-platform-info.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const DEFAULT_PACK = "tools/datapack/release/nationwide-production-canonical-pack.json";
const DEFAULT_ROSTERS = "tools/datapack/sources/kric-nationwide-route-rosters-20261001T050420765Z.json";
const DEFAULT_OUTPUT = "tools/datapack/sources/kric-nationwide-platform-toilet-20261218.json";
const PLATFORM_ENDPOINT = "https://openapi.kric.go.kr/openapi/convenientInfo/stPlf";
const TOILET_ENDPOINT = "https://openapi.kric.go.kr/openapi/convenientInfo/stationToilet";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function integerOption(name, fallback) {
  const raw = option(name);
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function sanitizedPlatformRow(row) {
  return {
    railOprIsttCd: String(row.railOprIsttCd ?? ""),
    lnCd: String(row.lnCd ?? ""),
    stinCd: String(row.stinCd ?? ""),
    plfNo: row.plfNo ?? null,
    updnDvCd: row.updnDvCd ?? null,
    grndDvCd: row.grndDvCd ?? null,
    stinFlor: row.stinFlor ?? null,
    plfTpCd: row.plfTpCd ?? null,
    plfTpNm: row.plfTpNm ?? null,
    plfCplFlg: row.plfCplFlg ?? null,
    scrCharExt: row.scrCharExt ?? null,
    sfFotExt: row.sfFotExt ?? null,
  };
}

function sanitizedToiletRow(row) {
  return {
    railOprIsttCd: String(row.railOprIsttCd ?? ""),
    lnCd: String(row.lnCd ?? ""),
    stinCd: String(row.stinCd ?? ""),
    grndDvNm: row.grndDvNm ?? null,
    stinFlor: row.stinFlor ?? null,
    gateInotDvNm: row.gateInotDvNm ?? null,
    exitNo: row.exitNo ?? null,
    dtlLoc: row.dtlLoc ?? null,
    mlFmlDvNm: row.mlFmlDvNm ?? null,
    toltNum: row.toltNum ?? null,
    diapExchNum: row.diapExchNum ?? null,
  };
}

async function fetchKricRows({ endpoint, params, serviceKey, fetchImpl = fetch }) {
  const url = new URL(endpoint);
  url.searchParams.set("serviceKey", serviceKey);
  url.searchParams.set("format", "json");
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }

  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetchImpl(url);
      if (!response.ok) throw new Error(`KRIC HTTP ${response.status}`);
      const payload = await response.json();
      const resultCode = payload?.header?.resultCode;
      if (resultCode === "00") {
        if (!Array.isArray(payload.body)) throw new Error("KRIC body must be an array");
        return payload.body;
      }
      if (resultCode === "03") return [];
      throw new Error(`KRIC resultCode ${resultCode ?? "unknown"}`);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw new Error(`KRIC request failed for ${endpoint}: ${lastError?.message ?? "unknown"}`, {
    cause: lastError,
  });
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => run()));
  return results;
}

function sortRows(rows, fields) {
  return rows.toSorted((left, right) => {
    for (const field of fields) {
      const a = String(left[field] ?? "");
      const b = String(right[field] ?? "");
      if (a !== b) return a < b ? -1 : 1;
    }
    return 0;
  });
}

export async function collectKricPlatformToiletSnapshot({
  pack,
  rosters,
  serviceKey,
  fetchImpl = fetch,
  platformConcurrency = 4,
  toiletConcurrency = 10,
}) {
  if (typeof serviceKey !== "string" || serviceKey.trim() === "") {
    throw new Error("KRIC_SERVICE_KEY is required");
  }
  const crosswalk = buildStationLineCrosswalk({ pack, rosters });

  const platformQueries = [];
  const platformQuerySeen = new Set();
  const toiletQueries = [];
  const toiletQuerySeen = new Set();
  for (const entry of crosswalk) {
    const lineKey = `${entry.railOprIsttCd}|${entry.lnCd}`;
    if (!platformQuerySeen.has(lineKey)) {
      platformQuerySeen.add(lineKey);
      platformQueries.push({ railOprIsttCd: entry.railOprIsttCd, lnCd: entry.lnCd });
    }
    const stationKey = `${entry.railOprIsttCd}|${entry.lnCd}|${entry.stinCd}`;
    if (!toiletQuerySeen.has(stationKey)) {
      toiletQuerySeen.add(stationKey);
      toiletQueries.push({
        railOprIsttCd: entry.railOprIsttCd,
        lnCd: entry.lnCd,
        stinCd: entry.stinCd,
      });
    }
  }

  const platformResults = await mapWithConcurrency(
    platformQueries,
    platformConcurrency,
    (query) => fetchKricRows({ endpoint: PLATFORM_ENDPOINT, params: query, serviceKey, fetchImpl }),
  );
  const toiletResults = await mapWithConcurrency(
    toiletQueries,
    toiletConcurrency,
    (query) => fetchKricRows({ endpoint: TOILET_ENDPOINT, params: query, serviceKey, fetchImpl }),
  );

  const platformRows = sortRows(
    platformResults.flat().map(sanitizedPlatformRow),
    ["railOprIsttCd", "lnCd", "stinCd", "updnDvCd", "plfNo"],
  );
  const toiletRows = sortRows(
    toiletResults.flat().map(sanitizedToiletRow),
    ["railOprIsttCd", "lnCd", "stinCd", "gateInotDvNm", "stinFlor", "exitNo", "mlFmlDvNm", "dtlLoc"],
  );

  return {
    schemaVersion: 1,
    artifactKind: "kric-nationwide-platform-toilet-snapshot",
    sourceIds: ["kric-station-platform", "kric-station-toilet"],
    capturedAt: new Date().toISOString(),
    credentialRedacted: true,
    requestCount: {
      platform: platformQueries.length,
      toilet: toiletQueries.length,
    },
    platformRows,
    toiletRows,
  };
}

async function main() {
  const packPath = path.resolve(root, option("--pack", DEFAULT_PACK));
  const rostersPath = path.resolve(root, option("--rosters", DEFAULT_ROSTERS));
  const outputPath = path.resolve(root, option("--output", DEFAULT_OUTPUT));
  const [packDocument, rosters] = await Promise.all([
    readFile(packPath, "utf8").then((text) => JSON.parse(text)),
    readFile(rostersPath, "utf8").then((text) => JSON.parse(text)),
  ]);
  const pack = packDocument.packs?.find(({ id }) => id === "nationwide");
  if (!pack) throw new Error("nationwide pack is missing from canonical pack document");
  const snapshot = await collectKricPlatformToiletSnapshot({
    pack,
    rosters,
    serviceKey: process.env.KRIC_SERVICE_KEY,
    platformConcurrency: integerOption("--platform-concurrency", 4),
    toiletConcurrency: integerOption("--toilet-concurrency", 10),
  });
  await writeFile(outputPath, `${JSON.stringify(snapshot, null, 2)}\n`);
  process.stdout.write(
    `platform rows: ${snapshot.platformRows.length}, toilet rows: ${snapshot.toiletRows.length}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
