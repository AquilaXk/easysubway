import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sha256 } from "../../lib/hash.mjs";
import { isObject } from "../../lib/is-object.mjs";
import {
  DEFAULT_MAX_COMPRESSED_BYTES,
  DEFAULT_MAX_GUNZIP_BYTES,
  gunzipWithLimit,
} from "./bounded-zlib.mjs";
import { canonicalJson } from "./manifest-validation.mjs";

// 안전 제약: bounded-zlib.mjs의 기본 gzip 입력·해제 상한(256 MiB / 512 MiB)과 일치한다.
export const MAX_GUARDRAIL_COMPRESSED_BYTES = DEFAULT_MAX_COMPRESSED_BYTES;
export const MAX_GUARDRAIL_SQLITE_BYTES = DEFAULT_MAX_GUNZIP_BYTES;

// 실측·도메인 제약: 대한민국 국토 영역 좌표 경계(evaluate-artifact-semantic-drift.mjs와 동일).
export const SOUTH_KOREA_BOUNDS = Object.freeze({
  minLat: 33.0,
  maxLat: 38.7,
  minLng: 124.5,
  maxLng: 132.0,
});

// 휴리스틱 값: 행 수 급감 5% 초과 차단, 급증 25% 초과 차단, 소규모 테이블(20행 미만) 비율 오탐 방지.
export const DEFAULT_MAX_ROW_DROP_RATIO = 0.05;
export const DEFAULT_MAX_ROW_SPIKE_RATIO = 0.25;
export const DEFAULT_MIN_BASELINE_ROWS = 20;

// 실측 스키마(catalog-schema-v1): apps/mobile/assets/datapacks/nationwide.sqlite.gz 실테이블 11종.
export const CATALOG_GUARDRAIL_TABLES = Object.freeze([
  "stations",
  "lines",
  "station_lines",
  "network_edges",
  "transfer_rules",
  "transit_trips",
  "transit_stop_times",
  "facilities",
  "station_exits",
  "station_facility_evidence",
  "station_pathway_edges",
]);

// 실측 제약: 전국 경로·역·시설 조회의 최소 필수 비어 있지 않은 테이블 7종.
export const REQUIRED_NON_EMPTY_TABLES = Object.freeze([
  "stations",
  "lines",
  "station_lines",
  "network_edges",
  "transit_trips",
  "transit_stop_times",
  "facilities",
]);

const SQLITE_MAGIC_HEADER = Buffer.from("SQLite format 3\0", "utf8");
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const DECLARATION_KEYS = Object.freeze([
  "schemaVersion",
  "allowViolations",
  "declaredViolationKeys",
  "declaredDiffSha256",
  "reason",
]);

function compareCodepoint(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

function hasExactKeys(value, keys) {
  return (
    isObject(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.hasOwn(value, key))
  );
}

function isSortedUniqueStringArray(values) {
  if (!Array.isArray(values)) return false;
  for (let index = 0; index < values.length; index += 1) {
    if (!nonEmptyString(values[index])) return false;
    if (index > 0 && !(values[index - 1] < values[index])) return false;
  }
  return true;
}

function fail(code, message) {
  const error = new Error(message ? `${code}: ${message}` : code);
  error.code = code;
  throw error;
}

function validatePolicyOptions({
  maxRowDropRatio = DEFAULT_MAX_ROW_DROP_RATIO,
  maxRowSpikeRatio = DEFAULT_MAX_ROW_SPIKE_RATIO,
  minBaselineRows = DEFAULT_MIN_BASELINE_ROWS,
} = {}) {
  if (typeof maxRowDropRatio !== "number" || !Number.isFinite(maxRowDropRatio) || maxRowDropRatio < 0 || maxRowDropRatio > 1) {
    fail("DIFF_GUARDRAIL_INVALID_POLICY", "maxRowDropRatio must be a number in [0, 1]");
  }
  if (typeof maxRowSpikeRatio !== "number" || !Number.isFinite(maxRowSpikeRatio) || maxRowSpikeRatio < 0) {
    fail("DIFF_GUARDRAIL_INVALID_POLICY", "maxRowSpikeRatio must be a non-negative finite number");
  }
  if (!Number.isSafeInteger(minBaselineRows) || minBaselineRows < 0) {
    fail("DIFF_GUARDRAIL_INVALID_POLICY", "minBaselineRows must be a non-negative integer");
  }
  return { maxRowDropRatio, maxRowSpikeRatio, minBaselineRows };
}

function violationKey(violation) {
  return `${violation.ruleId}:${violation.target}`;
}

function sortViolations(violations) {
  return [...violations].sort((left, right) => compareCodepoint(violationKey(left), violationKey(right)));
}

export function computeDiffViolationsSha256(violations) {
  return sha256(canonicalJson(sortViolations(violations)));
}

/**
 * 실제 catalog-schema-v1 SQLite 핸들에서 11개 실테이블 행 수와 Hard Invariant 카운트를 추출한다.
 */
export function profileCatalogSqliteDatabase(database) {
  if (!database || typeof database.prepare !== "function") {
    fail("DIFF_GUARDRAIL_INVALID_DATABASE", "SQLite DatabaseSync handle is required");
  }
  const existingTables = new Set(
    database
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .all()
      .map((row) => row.name),
  );

  const tableCounts = {};
  const missingTables = [];
  for (const tableName of CATALOG_GUARDRAIL_TABLES) {
    if (!existingTables.has(tableName)) {
      tableCounts[tableName] = null;
      missingTables.push(tableName);
      continue;
    }
    tableCounts[tableName] = Number(database.prepare(`SELECT COUNT(*) AS count FROM "${tableName}"`).get().count);
  }

  const stationNullIdentityCount = existingTables.has("stations")
    ? Number(database.prepare(`
        SELECT COUNT(*) AS count
        FROM stations
        WHERE id IS NULL OR trim(id) = '' OR name_ko IS NULL OR trim(name_ko) = ''
      `).get().count)
    : 0;

  // 실측 참고: nationwide.sqlite.gz 내 일부 역(701/943)은 좌표가 NULL이므로 NOT NULL 좌표만 경계 검사한다.
  const stationCoordOutOfBoundsCount = existingTables.has("stations")
    ? Number(database.prepare(`
        SELECT COUNT(*) AS count
        FROM stations
        WHERE latitude IS NOT NULL
          AND longitude IS NOT NULL
          AND (
            latitude < ${SOUTH_KOREA_BOUNDS.minLat}
            OR latitude > ${SOUTH_KOREA_BOUNDS.maxLat}
            OR longitude < ${SOUTH_KOREA_BOUNDS.minLng}
            OR longitude > ${SOUTH_KOREA_BOUNDS.maxLng}
          )
      `).get().count)
    : 0;

  const edgeNegativeMetricCount = existingTables.has("network_edges")
    ? Number(database.prepare(`
        SELECT COUNT(*) AS count
        FROM network_edges
        WHERE duration_seconds < 0 OR distance_meters < 0
      `).get().count)
    : 0;

  const stopTimeInvalidOrderCount = existingTables.has("transit_stop_times")
    ? Number(database.prepare(`
        SELECT COUNT(*) AS count
        FROM transit_stop_times
        WHERE departure_seconds < arrival_seconds
          OR arrival_seconds < 0
          OR departure_seconds < 0
      `).get().count)
    : 0;

  return {
    schemaVersion: 1,
    artifactKind: "catalog-sqlite-guardrail-profile",
    tableCounts,
    missingTables,
    invariants: {
      stationNullIdentityCount,
      stationCoordOutOfBoundsCount,
      edgeNegativeMetricCount,
      stopTimeInvalidOrderCount,
    },
  };
}

function assertSqliteMagic(bytes, label) {
  if (bytes.length < SQLITE_MAGIC_HEADER.length || !bytes.subarray(0, SQLITE_MAGIC_HEADER.length).equals(SQLITE_MAGIC_HEADER)) {
    fail("DIFF_GUARDRAIL_INVALID_SQLITE", `${label} does not start with SQLite format 3 header`);
  }
}

/**
 * `.sqlite` 또는 `.sqlite.gz` 파일을 바이트·해제 상한(Fail-Closed) 검증 후 프로파일링한다.
 */
export async function profileCatalogPackFile(filePath, {
  maxCompressedBytes = MAX_GUARDRAIL_COMPRESSED_BYTES,
  maxOutputLength = MAX_GUARDRAIL_SQLITE_BYTES,
} = {}) {
  const resolvedPath = path.resolve(filePath);
  const info = await stat(resolvedPath);
  if (!info.isFile()) {
    fail("DIFF_GUARDRAIL_INVALID_FILE", `${resolvedPath} must be a regular file`);
  }
  const isGzip = resolvedPath.endsWith(".gz");
  const sizeLimit = isGzip ? maxCompressedBytes : maxOutputLength;
  if (info.size === 0 || info.size > sizeLimit) {
    fail("DIFF_GUARDRAIL_SIZE_LIMIT_EXCEEDED", `${resolvedPath} size (${info.size}) is empty or exceeds limit (${sizeLimit} bytes)`);
  }
  const rawBytes = await readFile(resolvedPath);
  const fileSha256 = sha256(rawBytes);
  const sqliteBytes = isGzip
    ? gunzipWithLimit(rawBytes, {
        maxCompressedBytes,
        maxOutputLength,
        label: path.basename(resolvedPath),
      })
    : rawBytes;
  assertSqliteMagic(sqliteBytes, path.basename(resolvedPath));

  const tempDir = await mkdtemp(path.join(os.tmpdir(), "easysubway-diff-guardrail-"));
  const tempSqlitePath = path.join(tempDir, "pack.sqlite");
  try {
    await writeFile(tempSqlitePath, sqliteBytes, { flag: "wx", mode: 0o600 });
    const database = new DatabaseSync(tempSqlitePath, { readOnly: true });
    try {
      const profile = profileCatalogSqliteDatabase(database);
      return {
        ...profile,
        fileSha256,
        sqliteSha256: sha256(sqliteBytes),
        sqliteByteLength: sqliteBytes.byteLength,
      };
    } finally {
      database.close();
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

function collectHardInvariantViolations(candidateProfile) {
  const violations = [];
  for (const tableName of candidateProfile.missingTables) {
    violations.push({
      ruleId: "REQUIRED_TABLE_MISSING",
      target: tableName,
      waivable: false,
      baselineValue: null,
      candidateValue: null,
      message: `table ${tableName} is missing from candidate SQLite`,
    });
  }
  for (const tableName of REQUIRED_NON_EMPTY_TABLES) {
    const count = candidateProfile.tableCounts[tableName];
    if (count === 0) {
      violations.push({
        ruleId: "REQUIRED_TABLE_EMPTY",
        target: tableName,
        waivable: false,
        baselineValue: null,
        candidateValue: 0,
        message: `required table ${tableName} is empty`,
      });
    }
  }
  const invariantSpecs = [
    ["STATION_NULL_IDENTITY", "stations", "stationNullIdentityCount", "stations has null/blank id or name_ko"],
    ["STATION_COORD_OUT_OF_BOUNDS", "stations", "stationCoordOutOfBoundsCount", "stations has coordinates outside South Korea bounds"],
    ["EDGE_NEGATIVE_METRIC", "network_edges", "edgeNegativeMetricCount", "network_edges has negative duration_seconds or distance_meters"],
    ["STOP_TIME_INVALID_ORDER", "transit_stop_times", "stopTimeInvalidOrderCount", "transit_stop_times has negative or inverted arrival/departure seconds"],
  ];
  for (const [ruleId, target, field, detail] of invariantSpecs) {
    const count = candidateProfile.invariants[field] ?? 0;
    if (count > 0) {
      violations.push({
        ruleId,
        target,
        waivable: false,
        baselineValue: 0,
        candidateValue: count,
        message: `${detail}: ${count}`,
      });
    }
  }
  return violations;
}

function collectTableDiffViolations(baselineProfile, candidateProfile, policy) {
  const tableDiffs = {};
  const violations = [];
  const requiredNonEmptySet = new Set(REQUIRED_NON_EMPTY_TABLES);

  for (const tableName of CATALOG_GUARDRAIL_TABLES) {
    const baselineRowCount = baselineProfile.tableCounts[tableName];
    const candidateRowCount = candidateProfile.tableCounts[tableName];
    if (baselineRowCount === null || candidateRowCount === null) {
      tableDiffs[tableName] = {
        baselineRowCount,
        candidateRowCount,
        rowDelta: null,
        rowChangeRatio: null,
      };
      continue;
    }

    const rowDelta = candidateRowCount - baselineRowCount;
    const rowChangeRatio = baselineRowCount > 0 ? Number((rowDelta / baselineRowCount).toFixed(6)) : null;
    tableDiffs[tableName] = {
      baselineRowCount,
      candidateRowCount,
      rowDelta,
      rowChangeRatio,
    };

    if (baselineRowCount > 0 && candidateRowCount === 0) {
      if (!requiredNonEmptySet.has(tableName)) {
        violations.push({
          ruleId: "REQUIRED_TABLE_EMPTIED",
          target: tableName,
          waivable: true,
          baselineValue: baselineRowCount,
          candidateValue: 0,
          observedRatio: 1,
          thresholdRatio: policy.maxRowDropRatio,
          message: `table ${tableName} dropped from ${baselineRowCount} rows to 0`,
        });
      }
      continue;
    }

    if (baselineRowCount < policy.minBaselineRows) continue;

    if (candidateRowCount < baselineRowCount) {
      const dropRatio = (baselineRowCount - candidateRowCount) / baselineRowCount;
      if (dropRatio > policy.maxRowDropRatio) {
        violations.push({
          ruleId: "TABLE_ROW_DROP_EXCEEDED",
          target: tableName,
          waivable: true,
          baselineValue: baselineRowCount,
          candidateValue: candidateRowCount,
          observedRatio: Number(dropRatio.toFixed(6)),
          thresholdRatio: policy.maxRowDropRatio,
          message: `table ${tableName} dropped by ${(dropRatio * 100).toFixed(2)}% (limit ${(policy.maxRowDropRatio * 100).toFixed(2)}%)`,
        });
      }
    } else if (candidateRowCount > baselineRowCount) {
      const spikeRatio = (candidateRowCount - baselineRowCount) / baselineRowCount;
      if (spikeRatio > policy.maxRowSpikeRatio) {
        violations.push({
          ruleId: "TABLE_ROW_SPIKE_EXCEEDED",
          target: tableName,
          waivable: true,
          baselineValue: baselineRowCount,
          candidateValue: candidateRowCount,
          observedRatio: Number(spikeRatio.toFixed(6)),
          thresholdRatio: policy.maxRowSpikeRatio,
          message: `table ${tableName} spiked by ${(spikeRatio * 100).toFixed(2)}% (limit ${(policy.maxRowSpikeRatio * 100).toFixed(2)}%)`,
        });
      }
    }
  }

  return { tableDiffs, violations };
}

function validateDeclarationShape(declaration) {
  if (!hasExactKeys(declaration, DECLARATION_KEYS) || declaration.schemaVersion !== 1) {
    fail("DIFF_GUARDRAIL_INVALID_DECLARATION", "declaration must have exact v1 schema keys");
  }
  if (typeof declaration.allowViolations !== "boolean") {
    fail("DIFF_GUARDRAIL_INVALID_DECLARATION", "allowViolations must be a boolean");
  }
  if (!isSortedUniqueStringArray(declaration.declaredViolationKeys)) {
    fail("DIFF_GUARDRAIL_INVALID_DECLARATION", "declaredViolationKeys must be a sorted unique string array");
  }
}

function resolveVerdict(violations, diffSummarySha256, declaration) {
  const unwaivable = violations.filter((item) => !item.waivable);
  const actualKeys = violations.map(violationKey);

  if (declaration !== null && declaration !== undefined) {
    validateDeclarationShape(declaration);
  }

  if (violations.length === 0) {
    if (declaration?.allowViolations === true) {
      return {
        status: "FAIL",
        mode: "STALE_DECLARATION",
        blocking: true,
        reasonCode: "STALE_DECLARATION",
        message: "violations count is 0 but declaration sets allowViolations=true",
      };
    }
    if (
      declaration != null
      && (declaration.declaredViolationKeys.length !== 0
        || declaration.declaredDiffSha256 !== null
        || declaration.reason !== null)
    ) {
      return {
        status: "FAIL",
        mode: "INVALID_DECLARATION",
        blocking: true,
        reasonCode: "INVALID_DECLARATION",
        message: "zero-violation declaration must have empty declaredViolationKeys and null digest/reason",
      };
    }
    return {
      status: "PASS",
      mode: "WITHIN_THRESHOLD",
      blocking: false,
      reasonCode: null,
      message: "all catalog table diffs and invariants are within guardrail limits",
    };
  }

  if (unwaivable.length > 0) {
    return {
      status: "FAIL",
      mode: "UNWAIVABLE_INVARIANT",
      blocking: true,
      reasonCode: "UNWAIVABLE_INVARIANT",
      message: `unwaivable hard invariant violation(s): ${unwaivable.map(violationKey).join(", ")}`,
    };
  }

  if (!declaration || declaration.allowViolations !== true) {
    return {
      status: "FAIL",
      mode: "UNDECLARED_VIOLATIONS",
      blocking: true,
      reasonCode: "UNDECLARED_VIOLATIONS",
      message: `diff guardrail violated without approval declaration: ${actualKeys.join(", ")}`,
    };
  }

  if (!nonEmptyString(declaration.reason)) {
    return {
      status: "FAIL",
      mode: "DECLARATION_REASON_REQUIRED",
      blocking: true,
      reasonCode: "DECLARATION_REASON_REQUIRED",
      message: "reason must be a non-empty string when allowViolations=true",
    };
  }

  if (JSON.stringify(declaration.declaredViolationKeys) !== JSON.stringify(actualKeys)) {
    return {
      status: "FAIL",
      mode: "DECLARATION_KEYS_MISMATCH",
      blocking: true,
      reasonCode: "DECLARATION_KEYS_MISMATCH",
      message: `declaredViolationKeys (${declaration.declaredViolationKeys.join(", ")}) != actual (${actualKeys.join(", ")})`,
    };
  }

  if (
    typeof declaration.declaredDiffSha256 !== "string"
    || !SHA256_PATTERN.test(declaration.declaredDiffSha256)
    || declaration.declaredDiffSha256 !== diffSummarySha256
  ) {
    return {
      status: "FAIL",
      mode: "DECLARATION_SHA256_MISMATCH",
      blocking: true,
      reasonCode: "DECLARATION_SHA256_MISMATCH",
      message: `declaredDiffSha256 (${String(declaration.declaredDiffSha256)}) != actual (${diffSummarySha256})`,
    };
  }

  return {
    status: "PASS",
    mode: "WAIVED_BY_DECLARATION",
    blocking: false,
    reasonCode: null,
    message: `approved ratio violation(s): ${actualKeys.join(", ")}`,
  };
}

/**
 * 기준(baseline)과 후보(candidate) 카탈로그 프로파일을 비교해 Diff 가드레일 판정 결과를 만든다.
 */
export function evaluateCatalogDiffGuardrail({
  baselineProfile,
  candidateProfile,
  declaration = null,
  maxRowDropRatio = DEFAULT_MAX_ROW_DROP_RATIO,
  maxRowSpikeRatio = DEFAULT_MAX_ROW_SPIKE_RATIO,
  minBaselineRows = DEFAULT_MIN_BASELINE_ROWS,
} = {}) {
  if (!baselineProfile?.tableCounts || !candidateProfile?.tableCounts) {
    fail("DIFF_GUARDRAIL_INVALID_PROFILE", "baselineProfile and candidateProfile are required");
  }
  const policy = validatePolicyOptions({ maxRowDropRatio, maxRowSpikeRatio, minBaselineRows });
  const hardViolations = collectHardInvariantViolations(candidateProfile);
  const { tableDiffs, violations: diffViolations } = collectTableDiffViolations(
    baselineProfile,
    candidateProfile,
    policy,
  );
  const violations = sortViolations([...hardViolations, ...diffViolations]);
  const diffSummarySha256 = computeDiffViolationsSha256(violations);
  const verdict = resolveVerdict(violations, diffSummarySha256, declaration);

  return {
    schemaVersion: 1,
    artifactKind: "datapack-diff-guardrail-report",
    policy,
    status: verdict.status,
    mode: verdict.mode,
    blocking: verdict.blocking,
    reasonCode: verdict.reasonCode,
    message: verdict.message,
    baseline: {
      sqliteSha256: baselineProfile.sqliteSha256 ?? null,
      fileSha256: baselineProfile.fileSha256 ?? null,
    },
    candidate: {
      sqliteSha256: candidateProfile.sqliteSha256 ?? null,
      fileSha256: candidateProfile.fileSha256 ?? null,
      invariants: candidateProfile.invariants,
    },
    tables: tableDiffs,
    violations,
    violationKeys: violations.map(violationKey),
    diffSummarySha256,
  };
}
