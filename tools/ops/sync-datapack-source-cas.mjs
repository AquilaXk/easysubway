#!/usr/bin/env node
// 홈서버 MinIO CAS(`source-cas/sha256/<digest>.json.zst` | `.bin`) 운영 동기화·복구 리허설 CLI.
// - `--audit-duplicates`: tools/datapack/sources/ 내 100% 동일 페이로드 스냅샷 중복 바이트 절감량을 읽기 전용으로 산출한다(파일 삭제 없음).
// - `--dry-run`: 중복 제거된 정규 페이로드 CAS 업로드 계획을 산출하고 컴팩트 JSON 매니페스트를 출력한다.
// - `--upload [--secondary-upload]`: 중복 제거된 정규 페이로드를 홈서버 MinIO CAS(및 선택적 2차 백업 저장소)로 업로드하고 SHA-256 읽기 재검증 뒤 매니페스트를 출력한다.
// - `--verify [--verify-secondary] --manifest <path>`: 매니페스트의 모든 CAS 객체를 내려받아 크기·Zstd·SHA-256을 100% 재검증한다.
// - `--verify-secondary-dir --secondary-dir <dir> [--manifest <path>]`: 로컬 디렉터리 2차 CAS 사본을 오프라인으로 전수 검증한다(파일명 해시 vs 내용, 매니페스트 선택 대조).
// - `--sync-secondary [--secondary-dir <dir>] [--no-verify-existing] [--allow-extra]`: 1차 MinIO CAS에서 2차 CAS(로컬 디렉터리 또는 S3)로 증분 동기화·누락 보충·해시 검증한다.
// - `--restore-rehearsal [--verify-secondary] --manifest <path> --restore-dir <dir>`: 매니페스트의 모든 canonicalPath + aliasPaths를 클린 디렉터리에 복원하고 파일 수·SHA-256 100% 일치를 검증한다.
// - `--hydrate [--verify-secondary] --manifest <path> [--sources-dir <dir>]`: 작업 트리 내 기존 파일은 SHA-256 검증(불일치 시 Fail-Closed)하고 누락 파일만 CAS에서 복원·재검증한다.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { optionalPositiveIntCliArg, parseCliArgs } from "../lib/cli-args.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import {
  DEFAULT_CAS_COMPRESSION_LEVEL,
  DEFAULT_MAX_CAS_LIST_OBJECTS,
  DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  DEFAULT_MAX_CAS_STORED_BYTES,
  DEFAULT_MAX_RESTORE_TOTAL_BYTES,
  SECONDARY_CAS_DIR_ENV,
  SECONDARY_CAS_ENV_PREFIX,
  SOURCE_CAS_COMPRESSIONS,
  SOURCE_CAS_ERROR_CODES,
  SourceCasError,
  hydrateSourceCasManifest,
  localDirSourceCasClient,
  putSourceCasObject,
  requireCasSha256,
  secondarySourceCasClientFromEnv,
  sourceCasObjectKey,
  syncPrimaryToSecondaryCas,
  verifyAndRestoreSourceCasManifest,
  verifyLocalSourceCasDir,
} from "../datapack/lib/source-cas.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DEFAULT_SOURCES_DIR = path.join(REPO_ROOT, "tools/datapack/sources");

// 휴리스틱 상한: 비정상 디렉터리 폭주·재귀 탈출을 막기 위한 스캔 상한.
export const DEFAULT_MAX_SCAN_FILES = 10_000;
export const DEFAULT_MAX_SCAN_DEPTH = 8;
// 안전 제약: 체크섬·동기화 매니페스트 파일 크기 상한.
export const MAX_CHECKSUMS_FILE_BYTES = 16 * 1024 * 1024;
export const MAX_MANIFEST_FILE_BYTES = 64 * 1024 * 1024;
// 휴리스틱 상한: JSON 스냅샷 메타데이터(sourceId, rawSha256, rowsSha256) 추출용 단일 패스 선두/후미 스니펫 버퍼 크기.
const SNAPSHOT_HEAD_SAMPLE_BYTES = 64 * 1024;
const SNAPSHOT_TAIL_SAMPLE_BYTES = 4 * 1024;
const SNAPSHOT_SOURCE_ID_RE = /"sourceId"\s*:\s*"([^"]+)"/u;
const SNAPSHOT_RAW_SHA_RE = /"rawSha256"\s*:\s*"([a-f0-9]{64})"/u;
const SNAPSHOT_ROWS_SHA_RE = /"rowsSha256"\s*:\s*"([a-f0-9]{64})"/u;

export const SYNC_CAS_ERROR_CODES = Object.freeze({
  INVALID_ARGS: "SYNC_CAS_INVALID_ARGS",
  INVALID_PATH: "SYNC_CAS_INVALID_PATH",
  SYMLINK_FORBIDDEN: "SYNC_CAS_SYMLINK_FORBIDDEN",
  SCAN_LIMIT_EXCEEDED: "SYNC_CAS_SCAN_LIMIT_EXCEEDED",
  FILE_SIZE_INVALID: "SYNC_CAS_FILE_SIZE_INVALID",
  CHECKSUM_MISMATCH: "SYNC_CAS_CHECKSUM_MISMATCH",
});

export class SyncSourceCasError extends Error {
  constructor(code, message, { cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "SyncSourceCasError";
    this.code = code;
  }
}

function assertCleanPathInput(rawPath, label) {
  if (typeof rawPath !== "string" || rawPath.trim() === "" || rawPath.includes("\0")) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_PATH, `${label} must be a non-empty valid path`);
  }
  return path.resolve(rawPath);
}

function isPathInside(parentDir, candidatePath) {
  const rel = path.relative(parentDir, candidatePath);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function toPosixRelative(rootDir, fullPath) {
  return path.relative(rootDir, fullPath).split(path.sep).join("/");
}

/**
 * CLI 인자를 Fail-Closed로 파싱한다.
 */
export function parseSyncCliArgs(argv) {
  let parsed;
  try {
    parsed = parseCliArgs(argv, {
      options: {
        "dry-run": { type: "boolean", default: false },
        "audit-duplicates": { type: "boolean", default: false },
        upload: { type: "boolean", default: false },
        "secondary-upload": { type: "boolean", default: false },
        "sync-secondary": { type: "boolean", default: false },
        verify: { type: "boolean", default: false },
        "verify-secondary": { type: "boolean", default: false },
        "verify-secondary-dir": { type: "boolean", default: false },
        "secondary-dir": { type: "string" },
        "no-verify-existing": { type: "boolean", default: false },
        "allow-extra": { type: "boolean", default: false },
        "restore-rehearsal": { type: "boolean", default: false },
        hydrate: { type: "boolean", default: false },
        "sources-dir": { type: "string" },
        manifest: { type: "string" },
        "restore-dir": { type: "string" },
        "manifest-out": { type: "string" },
        "checksums-file": { type: "string" },
        compression: { type: "string" },
        "compression-level": { type: "string" },
        "max-files": { type: "string" },
        "max-depth": { type: "string" },
        "max-file-bytes": { type: "string" },
        "max-total-restore-bytes": { type: "string" },
        limit: { type: "string" },
      },
      allowPositionals: false,
    });
  } catch (error) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }

  const { values } = parsed;
  const secondaryUpload = Boolean(values["secondary-upload"]);
  const verifySecondary = Boolean(values["verify-secondary"]);
  const noVerifyExisting = Boolean(values["no-verify-existing"]);
  const allowExtra = Boolean(values["allow-extra"]);

  const primaryModes = [];
  if (values["audit-duplicates"]) primaryModes.push("audit-duplicates");
  if (values["dry-run"]) primaryModes.push("dry-run");
  if (values.upload) primaryModes.push("upload");
  if (values["sync-secondary"]) primaryModes.push("sync-secondary");
  if (values.verify) primaryModes.push("verify");
  if (values["verify-secondary-dir"]) primaryModes.push("verify-secondary-dir");
  if (values["restore-rehearsal"]) primaryModes.push("restore-rehearsal");
  if (values.hydrate) primaryModes.push("hydrate");

  let mode;
  if (primaryModes.length === 0 && verifySecondary) {
    mode = "verify-secondary";
  } else if (primaryModes.length === 1) {
    mode = primaryModes[0];
  } else {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "exactly one mode flag is required: --audit-duplicates, --dry-run, --upload, --sync-secondary, --verify, --verify-secondary, --verify-secondary-dir, --restore-rehearsal, or --hydrate",
    );
  }

  if (secondaryUpload && mode !== "upload") {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--secondary-upload can only be used together with --upload",
    );
  }
  if (verifySecondary && !["verify", "verify-secondary", "restore-rehearsal", "hydrate"].includes(mode)) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--verify-secondary can only be used alone or with --verify / --restore-rehearsal / --hydrate",
    );
  }
  if ((noVerifyExisting || allowExtra) && mode !== "sync-secondary") {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--no-verify-existing and --allow-extra are only valid with --sync-secondary",
    );
  }

  const secondaryAllowed =
    (mode === "upload" && secondaryUpload)
    || mode === "sync-secondary"
    || mode === "verify-secondary-dir"
    || mode === "verify-secondary"
    || (["verify", "restore-rehearsal", "hydrate"].includes(mode) && verifySecondary);
  if (values["secondary-dir"] !== undefined && !secondaryAllowed) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--secondary-dir can only be used with a secondary CAS operation (--secondary-upload, --sync-secondary, --verify-secondary, --verify-secondary-dir, or --verify/--restore-rehearsal/--hydrate with --verify-secondary)",
    );
  }

  const isManifestRequiredMode = ["verify", "verify-secondary", "restore-rehearsal", "hydrate"].includes(mode);
  const isManifestAllowedMode = isManifestRequiredMode || mode === "verify-secondary-dir";
  if (isManifestRequiredMode && !values.manifest) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      `--manifest <path> is required for --${mode}`,
    );
  }
  if (mode === "restore-rehearsal" && !values["restore-dir"]) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--restore-dir <dir> is required for --restore-rehearsal",
    );
  }
  if (mode !== "restore-rehearsal" && values["restore-dir"] !== undefined) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--restore-dir is only valid with --restore-rehearsal",
    );
  }
  if (!isManifestAllowedMode && values.manifest !== undefined) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      "--manifest is only valid with --verify, --verify-secondary, --verify-secondary-dir, --restore-rehearsal, or --hydrate",
    );
  }

  const compression = values.compression ?? "zst";
  if (!SOURCE_CAS_COMPRESSIONS.includes(compression)) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      `unsupported --compression value: ${compression} (expected one of ${SOURCE_CAS_COMPRESSIONS.join(", ")})`,
    );
  }

  let compressionLevel = DEFAULT_CAS_COMPRESSION_LEVEL;
  let maxFiles = DEFAULT_MAX_SCAN_FILES;
  let maxDepth = DEFAULT_MAX_SCAN_DEPTH;
  let maxFileBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES;
  let maxTotalRestoreBytes = DEFAULT_MAX_RESTORE_TOTAL_BYTES;
  let limit = null;
  try {
    const parsedLevel = optionalPositiveIntCliArg(values["compression-level"], "--compression-level");
    if (parsedLevel !== null) {
      if (parsedLevel > 19) {
        throw new Error("--compression-level must be between 1 and 19");
      }
      compressionLevel = parsedLevel;
    }
    maxFiles = optionalPositiveIntCliArg(values["max-files"], "--max-files") ?? DEFAULT_MAX_SCAN_FILES;
    maxDepth = optionalPositiveIntCliArg(values["max-depth"], "--max-depth") ?? DEFAULT_MAX_SCAN_DEPTH;
    maxFileBytes = optionalPositiveIntCliArg(values["max-file-bytes"], "--max-file-bytes") ?? DEFAULT_MAX_CAS_PAYLOAD_BYTES;
    maxTotalRestoreBytes = optionalPositiveIntCliArg(values["max-total-restore-bytes"], "--max-total-restore-bytes")
      ?? DEFAULT_MAX_RESTORE_TOTAL_BYTES;
    limit = optionalPositiveIntCliArg(values.limit, "--limit");
  } catch (error) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      error instanceof Error ? error.message : String(error),
      { cause: error },
    );
  }

  if (maxFileBytes > DEFAULT_MAX_CAS_PAYLOAD_BYTES) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_ARGS,
      `--max-file-bytes (${maxFileBytes}) cannot exceed CAS payload limit (${DEFAULT_MAX_CAS_PAYLOAD_BYTES})`,
    );
  }

  const sourcesDir = assertCleanPathInput(values["sources-dir"] ?? DEFAULT_SOURCES_DIR, "--sources-dir");
  const secondaryDir = values["secondary-dir"] !== undefined
    ? assertCleanPathInput(values["secondary-dir"], "--secondary-dir")
    : null;
  const manifestPath = values.manifest !== undefined
    ? assertCleanPathInput(values.manifest, "--manifest")
    : null;
  const restoreDir = values["restore-dir"] !== undefined
    ? assertCleanPathInput(values["restore-dir"], "--restore-dir")
    : null;
  const manifestOut = values["manifest-out"] !== undefined
    ? assertCleanPathInput(values["manifest-out"], "--manifest-out")
    : null;
  const checksumsFile = values["checksums-file"] !== undefined
    ? assertCleanPathInput(values["checksums-file"], "--checksums-file")
    : null;

  return Object.freeze({
    mode,
    secondaryUpload,
    verifySecondary: verifySecondary || mode === "verify-secondary",
    secondaryDir,
    verifyExisting: !noVerifyExisting,
    allowExtra,
    sourcesDir,
    manifestPath,
    restoreDir,
    manifestOut,
    checksumsFile,
    compression,
    compressionLevel,
    maxFiles,
    maxDepth,
    maxFileBytes,
    maxTotalRestoreBytes,
    limit,
  });
}

async function loadSyncManifestFile(manifestPath) {
  let fileStat;
  try {
    fileStat = await lstat(manifestPath);
  } catch (error) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_PATH,
      `manifest file not accessible: ${manifestPath}`,
      { cause: error },
    );
  }
  if (fileStat.isSymbolicLink()) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN, `manifest file must not be a symlink: ${manifestPath}`);
  }
  if (!fileStat.isFile() || fileStat.size === 0 || fileStat.size > MAX_MANIFEST_FILE_BYTES) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
      `manifest file must be a non-empty regular file <= ${MAX_MANIFEST_FILE_BYTES} bytes`,
    );
  }
  const raw = await readFile(manifestPath, "utf8");
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, "manifest file must be valid JSON", { cause: error });
  }
}

async function loadExpectedChecksums(checksumsFile) {
  if (!checksumsFile) return null;
  let fileStat;
  try {
    fileStat = await lstat(checksumsFile);
  } catch (error) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_PATH,
      `checksums file not accessible: ${checksumsFile}`,
      { cause: error },
    );
  }
  if (fileStat.isSymbolicLink()) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN, `checksums file must not be a symlink: ${checksumsFile}`);
  }
  if (!fileStat.isFile() || fileStat.size === 0 || fileStat.size > MAX_CHECKSUMS_FILE_BYTES) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
      `checksums file must be a non-empty regular file <= ${MAX_CHECKSUMS_FILE_BYTES} bytes`,
    );
  }
  const raw = await readFile(checksumsFile, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, "checksums file must be valid JSON object", { cause: error });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, "checksums file must map relative paths to 64-hex SHA-256 strings");
  }
  const map = new Map();
  for (const [relPath, digest] of Object.entries(parsed)) {
    if (!relPath || relPath.startsWith("/") || relPath.split("/").includes("..") || relPath.includes("\\")) {
      throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_PATH, `invalid relative path in checksums file: ${relPath}`);
    }
    try {
      map.set(relPath, requireCasSha256(digest, `checksums[${relPath}]`));
    } catch (error) {
      throw new SyncSourceCasError(
        SYNC_CAS_ERROR_CODES.INVALID_ARGS,
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
  }
  return map;
}

/**
 * 상한(maxDepth, maxFiles, maxFileBytes)과 심볼릭 링크 차단을 적용해 스냅샷 파일 목록을 결정적으로 수집한다.
 */
async function collectSourceFiles(sourcesDir, { maxFiles, maxDepth, maxFileBytes, limit }) {
  let rootStat;
  try {
    rootStat = await lstat(sourcesDir);
  } catch (error) {
    throw new SyncSourceCasError(
      SYNC_CAS_ERROR_CODES.INVALID_PATH,
      `sources directory does not exist: ${sourcesDir}`,
      { cause: error },
    );
  }
  if (rootStat.isSymbolicLink()) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN, `sources directory must not be a symlink: ${sourcesDir}`);
  }
  if (!rootStat.isDirectory()) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_PATH, `sources path is not a directory: ${sourcesDir}`);
  }

  const discovered = [];
  const stack = [{ dir: sourcesDir, depth: 0 }];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = await readdir(current.dir, { withFileTypes: true });
    entries.sort((a, b) => codepointCompare(a.name, b.name));
    for (const entry of entries) {
      const fullPath = path.join(current.dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN,
          `symlink entry forbidden under sources dir: ${toPosixRelative(sourcesDir, fullPath)}`,
        );
      }
      if (entry.isDirectory()) {
        const nextDepth = current.depth + 1;
        if (nextDepth > maxDepth) {
          throw new SyncSourceCasError(
            SYNC_CAS_ERROR_CODES.SCAN_LIMIT_EXCEEDED,
            `sources directory depth exceeds --max-depth (${maxDepth}): ${toPosixRelative(sourcesDir, fullPath)}`,
          );
        }
        stack.push({ dir: fullPath, depth: nextDepth });
        continue;
      }
      if (!entry.isFile()) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.INVALID_PATH,
          `non-regular file forbidden under sources dir: ${toPosixRelative(sourcesDir, fullPath)}`,
        );
      }
      const relPath = toPosixRelative(sourcesDir, fullPath);
      const fileStat = await lstat(fullPath);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
        throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN, `file changed to non-regular entry: ${relPath}`);
      }
      if (fileStat.size <= 0 || fileStat.size > maxFileBytes) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
          `source snapshot size invalid (${fileStat.size}B, allowed 1..${maxFileBytes}B): ${relPath}`,
        );
      }
      discovered.push({ fullPath, relPath, byteLength: fileStat.size });
      if (discovered.length > maxFiles) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.SCAN_LIMIT_EXCEEDED,
          `discovered file count exceeds --max-files (${maxFiles})`,
        );
      }
    }
  }

  discovered.sort((a, b) => codepointCompare(a.relPath, b.relPath));
  return limit !== null ? discovered.slice(0, limit) : discovered;
}

/**
 * JSON 스냅샷의 선두/후미 스니펫에서 캡처 시각 메타데이터를 제외한 정규 페이로드 식별키(`sourceId` + `rawSha256`/`rowsSha256`)를 추출한다.
 */
function extractSnapshotPayloadIdentity(relPath, headBuf, tailBuf) {
  if (!relPath.endsWith(".json")) return null;
  const snippet = `${headBuf.toString("utf8")}\n${tailBuf.toString("utf8")}`;
  const sourceId = SNAPSHOT_SOURCE_ID_RE.exec(snippet)?.[1] ?? "";
  const rawDigest = SNAPSHOT_RAW_SHA_RE.exec(snippet)?.[1] ?? null;
  if (rawDigest) {
    return { kind: "rawSha256", sourceId, digest: rawDigest, key: `raw:${sourceId}:${rawDigest}` };
  }
  const rowsDigest = SNAPSHOT_ROWS_SHA_RE.exec(snippet)?.[1] ?? null;
  if (rowsDigest) {
    return { kind: "rowsSha256", sourceId, digest: rowsDigest, key: `rows:${sourceId}:${rowsDigest}` };
  }
  return null;
}

/**
 * 대용량 디렉터리(수 GiB)를 일정 메모리로 스캔하기 위해 단일 패스 스트리밍으로
 * 파일 SHA-256과 JSON 스냅샷 페이로드 식별키를 동시에 계산한다.
 */
async function hashRegularFileBounded(fullPath, relPath, expectedMaxBytes) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    let totalBytes = 0;
    const headChunks = [];
    let headCollected = 0;
    let tailBuffer = Buffer.alloc(0);
    const stream = createReadStream(fullPath, { highWaterMark: 64 * 1024 });
    stream.on("data", (chunk) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > expectedMaxBytes) {
        stream.destroy(
          new SyncSourceCasError(
            SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID,
            `source file grew beyond maxFileBytes (${expectedMaxBytes}B) during read: ${fullPath}`,
          ),
        );
        return;
      }
      hash.update(chunk);
      if (relPath.endsWith(".json")) {
        if (headCollected < SNAPSHOT_HEAD_SAMPLE_BYTES) {
          const remaining = SNAPSHOT_HEAD_SAMPLE_BYTES - headCollected;
          const slice = chunk.byteLength <= remaining ? chunk : chunk.subarray(0, remaining);
          headChunks.push(Buffer.from(slice));
          headCollected += slice.byteLength;
        }
        if (chunk.byteLength >= SNAPSHOT_TAIL_SAMPLE_BYTES) {
          tailBuffer = Buffer.from(chunk.subarray(chunk.byteLength - SNAPSHOT_TAIL_SAMPLE_BYTES));
        } else {
          const combined = Buffer.concat([tailBuffer, chunk]);
          tailBuffer = combined.byteLength > SNAPSHOT_TAIL_SAMPLE_BYTES
            ? combined.subarray(combined.byteLength - SNAPSHOT_TAIL_SAMPLE_BYTES)
            : combined;
        }
      }
    });
    stream.on("error", reject);
    stream.on("end", () => {
      if (totalBytes === 0) {
        reject(new SyncSourceCasError(SYNC_CAS_ERROR_CODES.FILE_SIZE_INVALID, `source file is empty: ${fullPath}`));
        return;
      }
      const headBuffer = headChunks.length > 0 ? Buffer.concat(headChunks) : Buffer.alloc(0);
      resolve({
        sha256: hash.digest("hex"),
        byteLength: totalBytes,
        payloadIdentity: extractSnapshotPayloadIdentity(relPath, headBuffer, tailBuffer),
      });
    });
  });
}

async function writeManifestAtomically(manifestOut, protectedDirs, manifest) {
  for (const protectedDir of protectedDirs) {
    if (protectedDir && isPathInside(protectedDir, manifestOut)) {
      throw new SyncSourceCasError(
        SYNC_CAS_ERROR_CODES.INVALID_PATH,
        `--manifest-out must not be inside protected directory (${protectedDir}): ${manifestOut}`,
      );
    }
  }
  const parentDir = path.dirname(manifestOut);
  await mkdir(parentDir, { recursive: true });
  try {
    const existing = await lstat(manifestOut);
    if (existing.isSymbolicLink() || !existing.isFile()) {
      throw new SyncSourceCasError(
        SYNC_CAS_ERROR_CODES.SYMLINK_FORBIDDEN,
        `--manifest-out target must not be a symlink or directory: ${manifestOut}`,
      );
    }
  } catch (error) {
    if (error instanceof SyncSourceCasError) throw error;
    if (error?.code !== "ENOENT") throw error;
  }
  const tmpPath = `${manifestOut}.tmp-${process.pid}-${Date.now()}`;
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  try {
    await writeFile(tmpPath, serialized, { encoding: "utf8", mode: 0o600 });
    await rename(tmpPath, manifestOut);
  } catch (error) {
    await unlink(tmpPath).catch(() => {});
    throw error;
  }
}

function assertSecondaryDirNoOverlap(secondaryDir, forbiddenDirs) {
  for (const forbidden of forbiddenDirs) {
    if (!forbidden) continue;
    const resolvedForbidden = path.resolve(forbidden);
    if (isPathInside(resolvedForbidden, secondaryDir) || isPathInside(secondaryDir, resolvedForbidden)) {
      throw new SyncSourceCasError(
        SYNC_CAS_ERROR_CODES.INVALID_PATH,
        `--secondary-dir (${secondaryDir}) must not overlap protected directory (${resolvedForbidden})`,
      );
    }
  }
}

/**
 * 스냅샷 디렉터리를 스캔·중복 분석·업로드하거나(`audit-duplicates` | `dry-run` | `upload`),
 * 1차->2차 증분 동기화(`sync-secondary`), 로컬 2차 디렉터리 오프라인 검증(`verify-secondary-dir`),
 * 또는 기존 매니페스트 기반으로 CAS 객체 검증·클린 디렉터리 복구 리허설(`verify` | `verify-secondary` | `restore-rehearsal`)을 수행한다.
 */
export async function runSyncDatapackSourceCas({
  mode,
  secondaryUpload = false,
  verifySecondary = false,
  secondaryDir = null,
  verifyExisting = true,
  allowExtra = false,
  sourcesDir = DEFAULT_SOURCES_DIR,
  manifestPath = null,
  restoreDir = null,
  manifestOut = null,
  checksumsFile = null,
  compression = "zst",
  compressionLevel = DEFAULT_CAS_COMPRESSION_LEVEL,
  maxFiles = DEFAULT_MAX_SCAN_FILES,
  maxDepth = DEFAULT_MAX_SCAN_DEPTH,
  maxFileBytes = DEFAULT_MAX_CAS_PAYLOAD_BYTES,
  maxStoredBytes = DEFAULT_MAX_CAS_STORED_BYTES,
  maxTotalRestoreBytes = DEFAULT_MAX_RESTORE_TOTAL_BYTES,
  limit = null,
  client = null,
  secondaryClient = null,
  env = process.env,
} = {}) {
  const validModes = [
    "audit-duplicates",
    "dry-run",
    "upload",
    "sync-secondary",
    "verify",
    "verify-secondary",
    "verify-secondary-dir",
    "restore-rehearsal",
    "hydrate",
  ];
  if (!validModes.includes(mode)) {
    throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, `invalid mode: ${String(mode)}`);
  }

  const resolvedSourcesDir = assertCleanPathInput(sourcesDir, "sourcesDir");
  const envSecondaryDirRaw = typeof env?.[SECONDARY_CAS_DIR_ENV] === "string"
    ? env[SECONDARY_CAS_DIR_ENV].trim()
    : "";
  const resolvedSecondaryDir = secondaryDir !== null
    ? assertCleanPathInput(secondaryDir, "secondaryDir")
    : (envSecondaryDirRaw !== "" ? assertCleanPathInput(envSecondaryDirRaw, SECONDARY_CAS_DIR_ENV) : null);

  if (resolvedSecondaryDir !== null) {
    assertSecondaryDirNoOverlap(resolvedSecondaryDir, [DEFAULT_SOURCES_DIR, resolvedSourcesDir, restoreDir]);
  }

  const buildSecondaryClient = (targetClient, targetEnv) => {
    if (targetClient) return targetClient;
    if (secondaryDir !== null) {
      return localDirSourceCasClient(resolvedSecondaryDir, {
        maxFiles: Math.max(maxFiles, DEFAULT_MAX_CAS_LIST_OBJECTS),
        maxStoredBytes,
      });
    }
    return secondarySourceCasClientFromEnv(targetEnv, {
      maxFiles: Math.max(maxFiles, DEFAULT_MAX_CAS_LIST_OBJECTS),
      maxStoredBytes,
    });
  };

  if (mode === "verify-secondary-dir") {
    if (!resolvedSecondaryDir) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.SECONDARY_NOT_CONFIGURED,
        `--secondary-dir or ${SECONDARY_CAS_DIR_ENV} is required for --verify-secondary-dir`,
      );
    }
    const resolvedManifestPath = manifestPath ? assertCleanPathInput(manifestPath, "manifestPath") : null;
    const expectedManifest = resolvedManifestPath ? await loadSyncManifestFile(resolvedManifestPath) : null;
    const verified = await verifyLocalSourceCasDir({
      rootDir: resolvedSecondaryDir,
      expectedManifest,
      maxFiles: Math.max(maxFiles, DEFAULT_MAX_CAS_LIST_OBJECTS),
      maxPayloadBytes: maxFileBytes,
      maxStoredBytes,
      maxTotalRestoreBytes,
    });
    const report = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-secondary-dir-verify-report",
      mode,
      secondaryDir: verified.rootDir,
      manifestPath: resolvedManifestPath
        ? (isPathInside(REPO_ROOT, resolvedManifestPath) ? toPosixRelative(REPO_ROOT, resolvedManifestPath) : resolvedManifestPath)
        : null,
      summary: {
        verifiedObjects: verified.verifiedObjects,
        totalStoredBytes: verified.totalStoredBytes,
        totalPayloadBytes: verified.totalPayloadBytes,
        missingObjects: verified.missingObjects,
        extraObjects: verified.extraObjects,
        allSha256Matched: verified.allSha256Matched,
      },
    };
    if (manifestOut) {
      await writeManifestAtomically(
        assertCleanPathInput(manifestOut, "manifestOut"),
        [DEFAULT_SOURCES_DIR, resolvedSourcesDir, verified.rootDir],
        report,
      );
    }
    return report;
  }

  if (mode === "sync-secondary") {
    const resolvedSecondaryClient = buildSecondaryClient(secondaryClient, env);
    if (!resolvedSecondaryClient) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.SECONDARY_NOT_CONFIGURED,
        `--secondary-dir, ${SECONDARY_CAS_DIR_ENV}, or ${SECONDARY_CAS_ENV_PREFIX}_* environment variables are required for --sync-secondary`,
      );
    }
    const synced = await syncPrimaryToSecondaryCas({
      primaryClient: client,
      secondaryClient: resolvedSecondaryClient,
      env,
      verifyExisting,
      allowExtra,
      maxFiles: Math.max(maxFiles, DEFAULT_MAX_CAS_LIST_OBJECTS),
      maxPayloadBytes: maxFileBytes,
      maxStoredBytes,
    });
    const report = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-secondary-sync-report",
      mode,
      secondaryTarget: resolvedSecondaryClient.kind === "local-dir" ? "dir" : "s3",
      summary: {
        primaryObjects: synced.primaryObjects,
        copiedObjects: synced.copiedObjects,
        reusedObjects: synced.reusedObjects,
        verifiedExistingObjects: synced.verifiedExistingObjects,
        missingObjects: synced.missingObjects,
        extraObjects: synced.extraObjects,
        totalPrimaryBytes: synced.totalPrimaryBytes,
        totalSecondaryBytes: synced.totalSecondaryBytes,
        allSha256Matched: synced.allSha256Matched,
      },
    };
    if (manifestOut) {
      await writeManifestAtomically(
        assertCleanPathInput(manifestOut, "manifestOut"),
        [DEFAULT_SOURCES_DIR, resolvedSourcesDir, resolvedSecondaryDir],
        report,
      );
    }
    return report;
  }

  if (mode === "hydrate") {
    if (!manifestPath) {
      throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, "manifestPath is required for hydrate");
    }
    const resolvedManifestPath = assertCleanPathInput(manifestPath, "manifestPath");
    const loadedManifest = await loadSyncManifestFile(resolvedManifestPath);
    const useSecondary = Boolean(verifySecondary);
    const targetClient = useSecondary ? buildSecondaryClient(secondaryClient, env) : client;
    const targetEnvPrefix = useSecondary ? SECONDARY_CAS_ENV_PREFIX : null;

    const hydrated = await hydrateSourceCasManifest({
      manifest: loadedManifest,
      targetDir: resolvedSourcesDir,
      client: targetClient,
      env,
      envPrefix: targetEnvPrefix,
      maxFiles,
      maxDepth,
      maxPayloadBytes: maxFileBytes,
      maxStoredBytes,
      maxTotalRestoreBytes,
    });

    const report = {
      schemaVersion: 1,
      artifactKind: "datapack-source-cas-hydrate-report",
      mode,
      target: useSecondary ? "secondary" : "primary",
      manifestPath: isPathInside(REPO_ROOT, resolvedManifestPath)
        ? toPosixRelative(REPO_ROOT, resolvedManifestPath)
        : resolvedManifestPath,
      sourcesDir: isPathInside(REPO_ROOT, hydrated.targetDir)
        ? toPosixRelative(REPO_ROOT, hydrated.targetDir) || "."
        : hydrated.targetDir,
      summary: {
        totalObjects: hydrated.totalObjects,
        expectedFiles: hydrated.expectedFiles,
        verifiedExistingFiles: hydrated.verifiedExistingFiles,
        hydratedObjects: hydrated.hydratedObjects,
        hydratedFiles: hydrated.hydratedFiles,
        totalPayloadBytes: hydrated.totalPayloadBytes,
        totalHydratedStoredBytes: hydrated.totalHydratedStoredBytes,
        allSha256Matched: hydrated.allSha256Matched,
      },
    };

    if (manifestOut) {
      await writeManifestAtomically(
        assertCleanPathInput(manifestOut, "manifestOut"),
        [DEFAULT_SOURCES_DIR, resolvedSourcesDir, resolvedSecondaryDir],
        report,
      );
    }
    return report;
  }

  if (["verify", "verify-secondary", "restore-rehearsal"].includes(mode)) {
    if (!manifestPath) {
      throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, `manifestPath is required for ${mode}`);
    }
    if (mode === "restore-rehearsal" && !restoreDir) {
      throw new SyncSourceCasError(SYNC_CAS_ERROR_CODES.INVALID_ARGS, "restoreDir is required for restore-rehearsal");
    }
    const resolvedManifestPath = assertCleanPathInput(manifestPath, "manifestPath");
    const loadedManifest = await loadSyncManifestFile(resolvedManifestPath);
    const useSecondary = mode === "verify-secondary" || verifySecondary;
    const targetClient = useSecondary ? buildSecondaryClient(secondaryClient, env) : client;
    const targetEnvPrefix = useSecondary ? SECONDARY_CAS_ENV_PREFIX : null;

    const rehearsal = await verifyAndRestoreSourceCasManifest({
      manifest: loadedManifest,
      client: targetClient,
      env,
      envPrefix: targetEnvPrefix,
      restoreDir,
      maxFiles,
      maxDepth,
      maxPayloadBytes: maxFileBytes,
      maxStoredBytes,
      maxTotalRestoreBytes,
      forbiddenRestoreRoots: [DEFAULT_SOURCES_DIR, resolvedSourcesDir, ...(resolvedSecondaryDir ? [resolvedSecondaryDir] : [])],
    });

    const report = {
      schemaVersion: 1,
      artifactKind: restoreDir !== null
        ? "datapack-source-cas-restore-rehearsal-report"
        : "datapack-source-cas-verify-report",
      mode,
      target: useSecondary ? "secondary" : "primary",
      manifestPath: isPathInside(REPO_ROOT, resolvedManifestPath)
        ? toPosixRelative(REPO_ROOT, resolvedManifestPath)
        : resolvedManifestPath,
      restoreDir: rehearsal.restoreDir,
      summary: {
        verifiedObjects: rehearsal.verifiedObjects,
        expectedFiles: rehearsal.expectedFiles,
        restoredFiles: rehearsal.restoredFiles,
        totalUniquePayloadBytes: rehearsal.totalUniquePayloadBytes,
        totalStoredBytes: rehearsal.totalStoredBytes,
        totalRestoredBytes: rehearsal.totalRestoredBytes,
        allSha256Matched: rehearsal.allSha256Matched,
      },
      objects: rehearsal.objects,
    };

    if (manifestOut) {
      await writeManifestAtomically(
        assertCleanPathInput(manifestOut, "manifestOut"),
        [DEFAULT_SOURCES_DIR, resolvedSourcesDir, rehearsal.restoreDir, resolvedSecondaryDir],
        report,
      );
    }
    return report;
  }

  const expectedChecksums = await loadExpectedChecksums(checksumsFile);
  let resolvedSecondaryClient = null;
  if (mode === "upload" && secondaryUpload) {
    resolvedSecondaryClient = buildSecondaryClient(secondaryClient, env);
    if (!resolvedSecondaryClient) {
      throw new SourceCasError(
        SOURCE_CAS_ERROR_CODES.SECONDARY_NOT_CONFIGURED,
        `--secondary-dir, ${SECONDARY_CAS_DIR_ENV}, or ${SECONDARY_CAS_ENV_PREFIX}_* environment variables are required for --secondary-upload`,
      );
    }
  }
  const files = await collectSourceFiles(resolvedSourcesDir, {
    maxFiles,
    maxDepth,
    maxFileBytes,
    limit,
  });

  const groupsByDigest = new Map();
  const groupsByPayloadIdentity = new Map();
  let totalBytes = 0;

  for (const file of files) {
    const hashed = await hashRegularFileBounded(file.fullPath, file.relPath, maxFileBytes);
    if (expectedChecksums && expectedChecksums.has(file.relPath)) {
      const expectedDigest = expectedChecksums.get(file.relPath);
      if (hashed.sha256 !== expectedDigest) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.CHECKSUM_MISMATCH,
          `checksum mismatch for ${file.relPath}: expected ${expectedDigest}, got ${hashed.sha256}`,
        );
      }
    }
    totalBytes += hashed.byteLength;
    let group = groupsByDigest.get(hashed.sha256);
    if (!group) {
      group = {
        payloadSha256: hashed.sha256,
        byteLength: hashed.byteLength,
        canonicalFullPath: file.fullPath,
        paths: [],
      };
      groupsByDigest.set(hashed.sha256, group);
    }
    group.paths.push(file.relPath);

    if (hashed.payloadIdentity) {
      let payloadGroup = groupsByPayloadIdentity.get(hashed.payloadIdentity.key);
      if (!payloadGroup) {
        payloadGroup = {
          identityKind: hashed.payloadIdentity.kind,
          sourceId: hashed.payloadIdentity.sourceId,
          payloadDigest: hashed.payloadIdentity.digest,
          totalBytes: 0,
          canonicalByteLength: hashed.byteLength,
          paths: [],
        };
        groupsByPayloadIdentity.set(hashed.payloadIdentity.key, payloadGroup);
      }
      payloadGroup.totalBytes += hashed.byteLength;
      if (hashed.byteLength < payloadGroup.canonicalByteLength) {
        payloadGroup.canonicalByteLength = hashed.byteLength;
      }
      payloadGroup.paths.push(file.relPath);
    }
  }

  if (expectedChecksums) {
    const scannedSet = new Set(files.map((f) => f.relPath));
    for (const expectedPath of expectedChecksums.keys()) {
      if (!scannedSet.has(expectedPath)) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.CHECKSUM_MISMATCH,
          `checksums entry missing from scanned files: ${expectedPath}`,
        );
      }
    }
  }

  const orderedGroups = [...groupsByDigest.values()].sort((a, b) =>
    codepointCompare(a.payloadSha256, b.payloadSha256),
  );

  let uniqueBytes = 0;
  let duplicateFiles = 0;
  let reclaimableDuplicateBytes = 0;
  const duplicateGroups = [];

  for (const group of orderedGroups) {
    uniqueBytes += group.byteLength;
    if (group.paths.length > 1) {
      const dupCount = group.paths.length - 1;
      const savings = dupCount * group.byteLength;
      duplicateFiles += dupCount;
      reclaimableDuplicateBytes += savings;
      duplicateGroups.push({
        payloadSha256: group.payloadSha256,
        byteLength: group.byteLength,
        count: group.paths.length,
        reclaimableBytes: savings,
        canonicalPath: group.paths[0],
        paths: [...group.paths],
      });
    }
  }

  duplicateGroups.sort(
    (a, b) =>
      b.reclaimableBytes - a.reclaimableBytes
      || codepointCompare(a.payloadSha256, b.payloadSha256),
  );

  let payloadDuplicateFiles = 0;
  let reclaimablePayloadDuplicateBytes = 0;
  const payloadDuplicateGroups = [];
  for (const pGroup of groupsByPayloadIdentity.values()) {
    if (pGroup.paths.length > 1) {
      const savings = pGroup.totalBytes - pGroup.canonicalByteLength;
      payloadDuplicateFiles += pGroup.paths.length - 1;
      reclaimablePayloadDuplicateBytes += savings;
      payloadDuplicateGroups.push({
        sourceId: pGroup.sourceId,
        identityKind: pGroup.identityKind,
        payloadDigest: pGroup.payloadDigest,
        count: pGroup.paths.length,
        canonicalByteLength: pGroup.canonicalByteLength,
        reclaimableBytes: savings,
        canonicalPath: pGroup.paths[0],
        paths: [...pGroup.paths],
      });
    }
  }
  payloadDuplicateGroups.sort(
    (a, b) =>
      b.reclaimableBytes - a.reclaimableBytes
      || codepointCompare(a.payloadDigest, b.payloadDigest),
  );

  let uploadedObjects = 0;
  let reusedObjects = 0;
  let totalStoredBytes = 0;
  let secondaryUploadedObjects = 0;
  let secondaryReusedObjects = 0;
  let secondaryTotalStoredBytes = 0;
  const objects = [];

  for (const group of orderedGroups) {
    const casObjectKey = sourceCasObjectKey(group.payloadSha256, { compression });
    const entry = {
      payloadSha256: group.payloadSha256,
      casObjectKey,
      compression,
      payloadByteLength: group.byteLength,
      canonicalPath: group.paths[0],
      aliasPaths: group.paths.slice(1),
      status: mode === "upload" ? "pending" : "planned",
    };

    if (mode === "upload") {
      const payloadBytes = await readFile(group.canonicalFullPath);
      if (payloadBytes.byteLength !== group.byteLength) {
        throw new SyncSourceCasError(
          SYNC_CAS_ERROR_CODES.CHECKSUM_MISMATCH,
          `canonical snapshot size changed before upload: ${group.paths[0]}`,
        );
      }
      const descriptor = await putSourceCasObject({
        client,
        env,
        payloadBytes,
        compression,
        compressionLevel,
        maxPayloadBytes: maxFileBytes,
        maxStoredBytes,
      });
      if (descriptor.payloadSha256 !== group.payloadSha256) {
        throw new SourceCasError(
          SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
          `uploaded payload digest drifted for ${group.paths[0]}: expected ${group.payloadSha256}, got ${descriptor.payloadSha256}`,
        );
      }
      entry.status = descriptor.created ? "uploaded" : "reused";
      entry.storedSha256 = descriptor.storedSha256;
      entry.storedByteLength = descriptor.storedByteLength;
      if (descriptor.created) uploadedObjects += 1;
      else reusedObjects += 1;
      totalStoredBytes += descriptor.storedByteLength;

      if (resolvedSecondaryClient) {
        const secondaryDesc = await putSourceCasObject({
          client: resolvedSecondaryClient,
          payloadBytes,
          compression,
          compressionLevel,
          maxPayloadBytes: maxFileBytes,
          maxStoredBytes,
        });
        if (secondaryDesc.payloadSha256 !== group.payloadSha256) {
          throw new SourceCasError(
            SOURCE_CAS_ERROR_CODES.DIGEST_MISMATCH,
            `secondary uploaded payload digest drifted for ${group.paths[0]}: expected ${group.payloadSha256}, got ${secondaryDesc.payloadSha256}`,
          );
        }
        entry.secondaryStatus = secondaryDesc.created ? "uploaded" : "reused";
        entry.secondaryStoredSha256 = secondaryDesc.storedSha256;
        entry.secondaryStoredByteLength = secondaryDesc.storedByteLength;
        if (secondaryDesc.created) secondaryUploadedObjects += 1;
        else secondaryReusedObjects += 1;
        secondaryTotalStoredBytes += secondaryDesc.storedByteLength;
      }
    }

    if (mode !== "audit-duplicates") {
      objects.push(entry);
    }
  }

  const deduplicationSavingsRatio = totalBytes > 0
    ? Number((reclaimableDuplicateBytes / totalBytes).toFixed(6))
    : 0;
  const payloadDeduplicationSavingsRatio = totalBytes > 0
    ? Number((reclaimablePayloadDuplicateBytes / totalBytes).toFixed(6))
    : 0;

  const displaySourcesDir = isPathInside(REPO_ROOT, resolvedSourcesDir)
    ? toPosixRelative(REPO_ROOT, resolvedSourcesDir) || "."
    : resolvedSourcesDir;

  const manifest = {
    schemaVersion: 1,
    artifactKind: "datapack-source-cas-sync-manifest",
    mode,
    compression,
    sourcesDir: displaySourcesDir,
    summary: {
      scannedFiles: files.length,
      uniquePayloads: orderedGroups.length,
      duplicateGroups: duplicateGroups.length,
      duplicateFiles,
      totalBytes,
      uniqueBytes,
      reclaimableDuplicateBytes,
      deduplicationSavingsRatio,
      payloadDuplicateGroups: payloadDuplicateGroups.length,
      payloadDuplicateFiles,
      reclaimablePayloadDuplicateBytes,
      payloadDeduplicationSavingsRatio,
      ...(mode === "upload"
        ? {
          uploadedObjects,
          reusedObjects,
          totalStoredBytes,
          ...(resolvedSecondaryClient
            ? {
              secondaryUploadedObjects,
              secondaryReusedObjects,
              secondaryTotalStoredBytes,
            }
            : {}),
        }
        : {}),
    },
    duplicateGroups,
    payloadDuplicateGroups,
    ...(mode !== "audit-duplicates" ? { objects } : {}),
  };

  if (manifestOut) {
    await writeManifestAtomically(manifestOut, [resolvedSourcesDir], manifest);
  }

  return manifest;
}

async function main() {
  const options = parseSyncCliArgs(process.argv.slice(2));
  const manifest = await runSyncDatapackSourceCas(options);
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    const code = error?.code ? `[${error.code}] ` : "";
    process.stderr.write(`${code}${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = error instanceof SyncSourceCasError && error.code === SYNC_CAS_ERROR_CODES.INVALID_ARGS ? 2 : 1;
  });
}
