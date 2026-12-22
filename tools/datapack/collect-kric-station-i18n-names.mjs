#!/usr/bin/env node
// 공식 KRIC 역사정보(1294) 원문 XLSX에서 영어·일본어·중국어 간체·번체 역명을
// 그대로 보존한 결정론적 snapshot JSON을 만든다. 정제·조인은 적용 단계에서
// 별도 규칙으로 수행하며 이 파일은 원천 값만 기록한다.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildKricStationI18nSnapshot } from "./lib/station-i18n-names.mjs";

function option(name, fallback) {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
}

function parseArgs(argv) {
  const input = option("--input");
  const output = option("--output");
  if (!input || !output) throw new Error("--input and --output are required");
  const capturedAt = option("--captured-at", new Date().toISOString());
  return { input, output, capturedAt };
}

export async function collectKricStationI18nNames({ input, output, capturedAt = new Date().toISOString() } = {}) {
  if (!input || !output) throw new Error("--input and --output are required");
  const workbookBytes = await readFile(path.resolve(input));
  const snapshot = buildKricStationI18nSnapshot({
    workbookBytes,
    capturedAt,
    rawFile: path.basename(output).replace(/\.json$/u, ".xlsx"),
  });
  await writeFile(path.resolve(output), `${JSON.stringify(snapshot, null, 2)}\n`);
  return snapshot;
}

if (import.meta.url === pathToFileURL(path.resolve(process.argv[1] ?? "")).href) {
  collectKricStationI18nNames(parseArgs(process.argv.slice(2)))
    .then((snapshot) => {
      process.stdout.write(`kric station i18n snapshot: ${snapshot.rowCount} rows, rawSha256=${snapshot.rawSha256}\n`);
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
