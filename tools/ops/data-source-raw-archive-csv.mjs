import assert from "node:assert/strict";
import { closeSync, openSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_MAX_CSV_BYTES,
  DEFAULT_MAX_CSV_COLUMNS,
  DEFAULT_MAX_CSV_ROWS,
  parseRfc4180Csv,
} from "../lib/rfc4180-csv.mjs";

const DEFAULT_MAX_STREAM_BYTES = 32 * 1024 * 1024;

export function parseCsv(
  text,
  {
    maxBytes = DEFAULT_MAX_CSV_BYTES,
    maxRows = DEFAULT_MAX_CSV_ROWS,
    maxColumns = DEFAULT_MAX_CSV_COLUMNS,
  } = {},
) {
  return parseRfc4180Csv(text, { maxBytes, maxRows, maxColumns, skipEmptyRows: true });
}

export function splitArchiveStreamText(text, { maxSectionBytes = DEFAULT_MAX_CSV_BYTES } = {}) {
  assert.equal(typeof text, "string", "archive stream must be a string");
  const runsLines = [];
  const archivesLines = [];
  let target = null;
  let sawRuns = false;
  let sawArchives = false;
  let inQuotes = false;

  const lines = text.split(/\n/);
  // Trailing newline creates one terminal empty element after split; skip only that empty sentinel.
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  for (const rawLine of lines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!inQuotes) {
      if (line === "__EASYSUBWAY_COLLECTION_RUNS__") {
        assert.equal(sawRuns, false, "duplicate collection runs section marker");
        sawRuns = true;
        target = runsLines;
        continue;
      }
      if (line === "__EASYSUBWAY_RAW_ARCHIVES__") {
        assert.equal(sawArchives, false, "duplicate raw archives section marker");
        sawArchives = true;
        target = archivesLines;
        continue;
      }
      if (line === "BEGIN" || line === "COMMIT") {
        continue;
      }
    }
    if (target === null) {
      assert.equal(line, "", `unexpected content before archive section marker: ${line}`);
      continue;
    }
    target.push(line);
    for (let index = 0; index < line.length; index += 1) {
      if (line[index] === '"') {
        inQuotes = !inQuotes;
      }
    }
  }

  assert.equal(inQuotes, false, "unterminated quoted CSV field in archive stream");
  assert.equal(sawRuns, true, "archive stream missing __EASYSUBWAY_COLLECTION_RUNS__ marker");
  assert.equal(sawArchives, true, "archive stream missing __EASYSUBWAY_RAW_ARCHIVES__ marker");

  const collectionRunsCsv = runsLines.length > 0 ? `${runsLines.join("\n")}\n` : "";
  const rawArchivesCsv = archivesLines.length > 0 ? `${archivesLines.join("\n")}\n` : "";
  assert.ok(Buffer.byteLength(collectionRunsCsv, "utf8") <= maxSectionBytes, "collection-runs.csv exceeds max bytes");
  assert.ok(Buffer.byteLength(rawArchivesCsv, "utf8") <= maxSectionBytes, "raw-archives.csv exceeds max bytes");
  return { collectionRunsCsv, rawArchivesCsv };
}

function writePrivateExclusive(filePath, content) {
  const fd = openSync(filePath, "wx", 0o600);
  try {
    writeSync(fd, content, 0, "utf8");
  } finally {
    closeSync(fd);
  }
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const [command, streamPath, runsPath, archivesPath] = process.argv.slice(2);
  assert.equal(command, "--split", "usage: data-source-raw-archive-csv.mjs --split <stream> <runs.csv> <raw.csv>");
  assert.ok(streamPath && runsPath && archivesPath, "split arguments are required");
  const stats = statSync(streamPath);
  assert.ok(stats.isFile(), "archive stream must be a regular file");
  assert.ok(stats.size <= DEFAULT_MAX_STREAM_BYTES, `archive stream exceeds max bytes (${DEFAULT_MAX_STREAM_BYTES})`);
  const { collectionRunsCsv, rawArchivesCsv } = splitArchiveStreamText(readFileSync(streamPath, "utf8"));
  writePrivateExclusive(runsPath, collectionRunsCsv);
  writePrivateExclusive(archivesPath, rawArchivesCsv);
}
