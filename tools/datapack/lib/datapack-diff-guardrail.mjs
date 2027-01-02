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
  readResponseBytesWithLimit,
} from "./bounded-zlib.mjs";
import {
  canonicalJson,
  selectEffectiveDataPack,
  signingPublicKeyForKeyId,
  stagedPackPath,
  verifyRsaSha256Signature,
  withoutSignature,
} from "./manifest-validation.mjs";

// 안전 제약: bounded-zlib.mjs의 기본 gzip 입력·해제 상한(256 MiB / 512 MiB)과 일치한다.
export const MAX_GUARDRAIL_COMPRESSED_BYTES = DEFAULT_MAX_COMPRESSED_BYTES;
export const MAX_GUARDRAIL_SQLITE_BYTES = DEFAULT_MAX_GUNZIP_BYTES;
// 안전 제약: emit-pack-deltas.mjs의 최대 매니페스트 크기(8 MiB)와 일치한다.
export const MAX_GUARDRAIL_MANIFEST_BYTES = 8 * 1024 * 1024;
// 안전 제약: emit-pack-deltas.mjs / validate-remote-datapack-artifact.mjs와 동일한 30초 매니페스트 조회 상한.
export const DEFAULT_MANIFEST_FETCH_TIMEOUT_MS = 30_000;
// 임의(휴리스틱) 값: 압축 카탈로그 SQLite 팩(7~20 MiB) 원격 조회 타임아웃.
export const DEFAULT_PACK_FETCH_TIMEOUT_MS = 60_000;
export const DEFAULT_DIFF_GUARDRAIL_DECLARATION_PATH =
  "tools/datapack/release/candidate-diff-guardrail-declaration.json";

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

// 실측 제약: 전국 경로·역·환승·출구·시설·동선 조회의 필수 비어 있지 않은 실테이블 11종 전체.
export const REQUIRED_NON_EMPTY_TABLES = Object.freeze([
  ...CATALOG_GUARDRAIL_TABLES,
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

function isGzipMagic(bytes) {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function isLocalHost(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  return (
    normalized === "localhost"
    || normalized === "::1"
    || normalized === "0.0.0.0"
    || normalized.startsWith("127.")
    || normalized.endsWith(".localhost")
  );
}

export function normalizeHttpsPublicBaseUrl(value, label = "previousBaseUrl") {
  if (!nonEmptyString(value)) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `${label} must be a non-empty HTTPS URL`);
  }
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    fail("DIFF_GUARDRAIL_INVALID_URL", `${label} is not a valid URL: ${value}`);
  }
  if (url.protocol !== "https:" || url.username || url.password || isLocalHost(url.hostname)) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `${label} must be a credential-free public HTTPS URL`);
  }
  if (url.search || url.hash) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `${label} must not contain query or fragment`);
  }
  return url.toString().replace(/\/+$/u, "");
}

function resolveRemotePackUrl(packUrl, normalizedBaseUrl) {
  if (!nonEmptyString(packUrl)) {
    fail("DIFF_GUARDRAIL_INVALID_URL", "baseline pack url is required");
  }
  const trimmed = packUrl.trim();
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/u.test(trimmed)) {
    let absolute;
    try {
      absolute = new URL(trimmed);
    } catch {
      fail("DIFF_GUARDRAIL_INVALID_URL", `baseline pack url is invalid: ${trimmed}`);
    }
    if (
      absolute.protocol !== "https:"
      || absolute.username
      || absolute.password
      || isLocalHost(absolute.hostname)
    ) {
      fail("DIFF_GUARDRAIL_INVALID_URL", `baseline pack url must be a public HTTPS URL: ${trimmed}`);
    }
    return absolute.toString();
  }
  if (trimmed.includes("\\") || /[\u0000-\u001f\u007f]/u.test(trimmed)) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `baseline pack relative url is unsafe: ${trimmed}`);
  }
  const segments = trimmed.replace(/^\/+/u, "").split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `baseline pack relative url contains unsafe segments: ${trimmed}`);
  }
  const baseOrigin = new URL(normalizedBaseUrl).origin;
  const resolved = new URL(segments.join("/"), `${normalizedBaseUrl}/`);
  if (resolved.protocol !== "https:" || resolved.origin !== baseOrigin) {
    fail("DIFF_GUARDRAIL_INVALID_URL", `baseline pack url escaped base origin: ${trimmed}`);
  }
  return resolved.toString();
}

function resolveLocalCandidatePackPath(candidateRoot, pack) {
  if (!nonEmptyString(pack?.url)) {
    fail("DIFF_GUARDRAIL_INVALID_MANIFEST", "candidate pack url is required");
  }
  const resolvedRoot = path.resolve(candidateRoot);
  const relativeTarget = /^https:\/\//u.test(pack.url)
    ? stagedPackPath(pack)
    : pack.url;
  const resolvedTarget = path.resolve(resolvedRoot, relativeTarget);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith(`..${path.sep}`) || rel === ".." || path.isAbsolute(rel)) {
    fail("DIFF_GUARDRAIL_INVALID_PATH", `candidate pack path escapes candidate root: ${pack.url}`);
  }
  return resolvedTarget;
}

/**
 * `.sqlite` 또는 `.sqlite.gz` 버퍼를 바이트·해제 상한(Fail-Closed) 검증 후 프로파일링한다.
 */
export async function profileCatalogPackBytes(rawBytes, {
  label = "catalog-pack",
  isGzip = isGzipMagic(rawBytes),
  maxCompressedBytes = MAX_GUARDRAIL_COMPRESSED_BYTES,
  maxOutputLength = MAX_GUARDRAIL_SQLITE_BYTES,
} = {}) {
  const buffer = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
  const sizeLimit = isGzip ? maxCompressedBytes : maxOutputLength;
  if (buffer.byteLength === 0 || buffer.byteLength > sizeLimit) {
    fail(
      "DIFF_GUARDRAIL_SIZE_LIMIT_EXCEEDED",
      `${label} size (${buffer.byteLength}) is empty or exceeds limit (${sizeLimit} bytes)`,
    );
  }
  const fileSha256 = sha256(buffer);
  const sqliteBytes = isGzip
    ? gunzipWithLimit(buffer, {
        maxCompressedBytes,
        maxOutputLength,
        label,
      })
    : buffer;
  assertSqliteMagic(sqliteBytes, label);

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
  return profileCatalogPackBytes(rawBytes, {
    label: path.basename(resolvedPath),
    isGzip,
    maxCompressedBytes,
    maxOutputLength,
  });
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
          waivable: false,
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

async function fetchBoundedRemoteBytes(url, {
  maxBytes,
  timeoutMs,
  label,
  allowNotFound = false,
  revalidate = false,
  errorCode = "DIFF_GUARDRAIL_BASELINE_FETCH_FAILED",
  fetchImpl = fetch,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      signal: controller.signal,
      headers: revalidate ? { "cache-control": "no-cache", pragma: "no-cache" } : undefined,
    });
  } catch (error) {
    const reason = error?.name === "AbortError"
      ? `timed out after ${timeoutMs}ms`
      : (error instanceof Error ? error.message : String(error));
    fail(errorCode, `failed fetching ${label} (${url}): ${reason}`);
  } finally {
    clearTimeout(timer);
  }
  if (allowNotFound && response.status === 404) {
    return { status: 404, bytes: null };
  }
  if (response.status !== 200) {
    fail(errorCode, `unexpected HTTP ${response.status} fetching ${label} (${url})`);
  }
  try {
    const bytes = await readResponseBytesWithLimit(response, { maxBytes, label });
    return { status: 200, bytes };
  } catch (error) {
    fail(errorCode, error instanceof Error ? error.message : String(error));
  }
}

function validateManifestPackRecord(pack, roleLabel) {
  if (!isObject(pack) || !nonEmptyString(pack.id) || !nonEmptyString(pack.url)) {
    fail("DIFF_GUARDRAIL_INVALID_MANIFEST", `${roleLabel} manifest does not declare a valid active pack`);
  }
  if (typeof pack.sha256 !== "string" || !SHA256_PATTERN.test(pack.sha256)) {
    fail("DIFF_GUARDRAIL_INVALID_MANIFEST", `${roleLabel} pack.sha256 must be a 64-char lowercase sha256`);
  }
  if (typeof pack.sqliteSha256 !== "string" || !SHA256_PATTERN.test(pack.sqliteSha256)) {
    fail("DIFF_GUARDRAIL_INVALID_MANIFEST", `${roleLabel} pack.sqliteSha256 must be a 64-char lowercase sha256`);
  }
  return pack;
}

function parseJsonObject(rawBytes, label, code) {
  let parsed;
  try {
    parsed = JSON.parse(Buffer.isBuffer(rawBytes) ? rawBytes.toString("utf8") : String(rawBytes));
  } catch (error) {
    fail(code, `${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(parsed)) {
    fail(code, `${label} must be a JSON object`);
  }
  return parsed;
}

function verifyBaselineManifestSignature(
  previousManifest,
  { requireBaselineSignature = false, signingEnv = process.env } = {},
) {
  const hasProductionPack = Array.isArray(previousManifest.packs)
    && previousManifest.packs.some((pack) => pack?.artifactKind === "production");
  const hasSignature = previousManifest.signature !== undefined;
  if (!requireBaselineSignature && !hasProductionPack && !hasSignature) {
    return;
  }
  const signature = previousManifest.signature;
  if (!isObject(signature) || !nonEmptyString(signature.algorithm) || !nonEmptyString(signature.value)) {
    fail(
      "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
      "baseline manifest is missing a valid signature object",
    );
  }
  const canonical = canonicalJson(withoutSignature(previousManifest));
  if (requireBaselineSignature && previousManifest.channel !== "production") {
    fail(
      "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
      `baseline manifest channel must be production when baseline signature is required (got ${String(previousManifest.channel ?? "<missing>")})`,
    );
  }
  const expectRsa = hasProductionPack || requireBaselineSignature;
  if (expectRsa) {
    if (signature.algorithm !== "rsa-sha256-manifest-v2") {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        `baseline production manifest signature algorithm must be rsa-sha256-manifest-v2 (got ${signature.algorithm})`,
      );
    }
    let publicKey;
    try {
      publicKey = signingPublicKeyForKeyId(previousManifest.keyId, signingEnv);
    } catch (error) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        `baseline manifest signing public key unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!publicKey) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        `baseline manifest keyId is unknown: ${String(previousManifest.keyId ?? "<missing>")}`,
      );
    }
    if (!verifyRsaSha256Signature(publicKey, canonical, signature.value)) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        "baseline manifest RSA signature verification failed",
      );
    }
    return;
  }
  if (signature.algorithm === "sha256-manifest-v2") {
    if (signature.value !== sha256(Buffer.from(canonical))) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        "baseline manifest sha256 signature verification failed",
      );
    }
    return;
  }
  if (signature.algorithm === "rsa-sha256-manifest-v2") {
    let publicKey;
    try {
      publicKey = signingPublicKeyForKeyId(previousManifest.keyId, signingEnv);
    } catch (error) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        `baseline manifest signing public key unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!publicKey || !verifyRsaSha256Signature(publicKey, canonical, signature.value)) {
      fail(
        "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
        "baseline manifest RSA signature verification failed",
      );
    }
    return;
  }
  fail(
    "DIFF_GUARDRAIL_INVALID_BASELINE_SIGNATURE",
    `baseline manifest signature algorithm is unsupported: ${signature.algorithm}`,
  );
}

/**
 * 후보 매니페스트와 직전 운영 매니페스트/원격 공개 경로를 기준으로 Diff 가드레일을 평가한다.
 * - 직전 운영 매니페스트가 HTTP 200(또는 --previous-manifest 제공)이면 원격 팩을 다운로드해
 *   압축 SHA-256과 SQLite SHA-256을 모두 검증한 뒤 11개 테이블 diff 및 Hard Invariant를 평가한다.
 * - 직전 운영 매니페스트가 HTTP 404이면 releaseSequence === 1인 최초 발행일 때만 후보 단독
 *   Hard Invariant·선언 검증으로 통과를 허용하고, releaseSequence > 1이면 Fail-Closed로 차단한다.
 * - 그 밖의 네트워크 오류·HTTP 비정상 응답·팩 누락·해시 불일치는 모두 Fail-Closed로 차단한다.
 */
export async function evaluateManifestDiffGuardrail({
  candidateManifestPath,
  candidateRoot,
  previousBaseUrl,
  previousManifestPath = null,
  declaration = null,
  maxRowDropRatio = DEFAULT_MAX_ROW_DROP_RATIO,
  maxRowSpikeRatio = DEFAULT_MAX_ROW_SPIKE_RATIO,
  minBaselineRows = DEFAULT_MIN_BASELINE_ROWS,
  fetchImpl = fetch,
  manifestTimeoutMs = DEFAULT_MANIFEST_FETCH_TIMEOUT_MS,
  packTimeoutMs = DEFAULT_PACK_FETCH_TIMEOUT_MS,
  requireBaselineSignature = false,
  signingEnv = process.env,
} = {}) {
  const normalizedBaseUrl = normalizeHttpsPublicBaseUrl(previousBaseUrl, "previousBaseUrl");
  const candidateManifestBytes = await readFile(path.resolve(candidateManifestPath));
  const candidateManifest = parseJsonObject(
    candidateManifestBytes,
    "candidate manifest",
    "DIFF_GUARDRAIL_INVALID_MANIFEST",
  );
  if (!Array.isArray(candidateManifest.packs) || candidateManifest.packs.length === 0) {
    fail("DIFF_GUARDRAIL_INVALID_MANIFEST", "candidate manifest must contain a non-empty packs array");
  }
  const candidatePack = validateManifestPackRecord(
    selectEffectiveDataPack(candidateManifest) ?? candidateManifest.packs[0],
    "candidate",
  );
  const candidatePackPath = resolveLocalCandidatePackPath(candidateRoot, candidatePack);
  const candidateProfile = await profileCatalogPackFile(candidatePackPath);
  if (candidateProfile.fileSha256 !== candidatePack.sha256) {
    fail(
      "DIFF_GUARDRAIL_CANDIDATE_SHA256_MISMATCH",
      `candidate pack sha256 mismatch: expected ${candidatePack.sha256}, got ${candidateProfile.fileSha256}`,
    );
  }
  if (candidateProfile.sqliteSha256 !== candidatePack.sqliteSha256) {
    fail(
      "DIFF_GUARDRAIL_CANDIDATE_SHA256_MISMATCH",
      `candidate pack sqliteSha256 mismatch: expected ${candidatePack.sqliteSha256}, got ${candidateProfile.sqliteSha256}`,
    );
  }

  let previousManifest = null;
  let baselineStatus = "LIVE_PRODUCTION_MANIFEST";
  if (previousManifestPath) {
    baselineStatus = "PROVIDED_MANIFEST_FILE";
    const previousBytes = await readFile(path.resolve(previousManifestPath));
    previousManifest = parseJsonObject(
      previousBytes,
      "previous manifest",
      "DIFF_GUARDRAIL_INVALID_BASELINE_MANIFEST",
    );
  } else {
    const manifestUrl = `${normalizedBaseUrl}/catalog/current.json`;
    const fetched = await fetchBoundedRemoteBytes(manifestUrl, {
      maxBytes: MAX_GUARDRAIL_MANIFEST_BYTES,
      timeoutMs: manifestTimeoutMs,
      label: "previous catalog/current.json",
      allowNotFound: true,
      revalidate: true,
      errorCode: "DIFF_GUARDRAIL_BASELINE_FETCH_FAILED",
      fetchImpl,
    });
    if (fetched.status === 404) {
      if (candidateManifest.releaseSequence !== 1) {
        fail(
          "DIFF_GUARDRAIL_BASELINE_NOT_FOUND",
          `live catalog/current.json returned HTTP 404 for non-initial candidate releaseSequence=${String(candidateManifest.releaseSequence)}`,
        );
      }
      const initialReport = evaluateCatalogDiffGuardrail({
        baselineProfile: candidateProfile,
        candidateProfile,
        declaration,
        maxRowDropRatio,
        maxRowSpikeRatio,
        minBaselineRows,
      });
      return {
        ...initialReport,
        mode: initialReport.blocking ? initialReport.mode : "INITIAL_RELEASE_INVARIANT_ONLY",
        message: initialReport.blocking
          ? initialReport.message
          : "initial release (releaseSequence=1, live catalog/current.json returned 404); candidate hard invariants passed",
        baselineStatus: "INITIAL_RELEASE_404",
        baselineReleaseSequence: null,
        candidateReleaseSequence: candidateManifest.releaseSequence,
        baselinePackId: null,
        candidatePackId: candidatePack.id,
      };
    }
    previousManifest = parseJsonObject(
      fetched.bytes,
      "previous catalog/current.json",
      "DIFF_GUARDRAIL_INVALID_BASELINE_MANIFEST",
    );
  }

  verifyBaselineManifestSignature(previousManifest, {
    requireBaselineSignature,
    signingEnv,
  });

  if (!Array.isArray(previousManifest.packs) || previousManifest.packs.length === 0) {
    fail("DIFF_GUARDRAIL_BASELINE_PACK_MISSING", "previous production manifest must contain a non-empty packs array");
  }
  const previousPack = validateManifestPackRecord(
    previousManifest.packs.find((pack) => pack.id === candidatePack.id)
      ?? selectEffectiveDataPack(previousManifest),
    "baseline",
  );
  const previousPackUrl = resolveRemotePackUrl(previousPack.url, normalizedBaseUrl);
  const fetchedPack = await fetchBoundedRemoteBytes(previousPackUrl, {
    maxBytes: MAX_GUARDRAIL_COMPRESSED_BYTES,
    timeoutMs: packTimeoutMs,
    label: `previous pack ${previousPack.id}@${String(previousPack.version ?? "unknown")}`,
    allowNotFound: false,
    revalidate: false,
    errorCode: "DIFF_GUARDRAIL_BASELINE_PACK_FETCH_FAILED",
    fetchImpl,
  });
  const actualPrevFileSha256 = sha256(fetchedPack.bytes);
  if (actualPrevFileSha256 !== previousPack.sha256) {
    fail(
      "DIFF_GUARDRAIL_BASELINE_SHA256_MISMATCH",
      `baseline pack sha256 mismatch: expected ${previousPack.sha256}, got ${actualPrevFileSha256}`,
    );
  }
  const baselineProfile = await profileCatalogPackBytes(fetchedPack.bytes, {
    label: `${previousPack.id}@${String(previousPack.version ?? "baseline")}`,
    isGzip: isGzipMagic(fetchedPack.bytes) || previousPackUrl.endsWith(".gz"),
  });
  if (baselineProfile.sqliteSha256 !== previousPack.sqliteSha256) {
    fail(
      "DIFF_GUARDRAIL_BASELINE_SQLITE_SHA256_MISMATCH",
      `baseline pack sqliteSha256 mismatch: expected ${previousPack.sqliteSha256}, got ${baselineProfile.sqliteSha256}`,
    );
  }

  const report = evaluateCatalogDiffGuardrail({
    baselineProfile,
    candidateProfile,
    declaration,
    maxRowDropRatio,
    maxRowSpikeRatio,
    minBaselineRows,
  });

  return {
    ...report,
    baselineStatus,
    baselineReleaseSequence: previousManifest.releaseSequence ?? null,
    candidateReleaseSequence: candidateManifest.releaseSequence ?? null,
    baselinePackId: previousPack.id,
    candidatePackId: candidatePack.id,
  };
}
