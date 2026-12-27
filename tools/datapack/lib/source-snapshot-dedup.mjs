// 원천 스냅샷 수집기용 dedup-on-write 헬퍼.
// 동일 패밀리의 직전 커밋 스냅샷과 페이로드 다이제스트(rowsSha256/rawSha256 등)를 비교해
// 내용이 100% 같으면 수십 MB 중복 파일을 새로 만들지 않고 기존 정본 파일의 검증 시각
// (`lastVerifiedAt`/`freshUntil`)만 원자적으로 갱신한다.
import { randomUUID } from "node:crypto";
import { access, chmod, lstat, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import { canonicalJson } from "./manifest-validation.mjs";

const SHA256_HEX = /^[a-f0-9]{64}$/u;
const VOLATILE_VERIFICATION_FIELDS = new Set([
  "capturedAt",
  "freshUntil",
  "lastVerifiedAt",
  "retrievedAt",
  "verifiedAt",
]);

function normalizeOptionalSha256(value) {
  return typeof value === "string" && SHA256_HEX.test(value) ? value : null;
}

/**
 * 스냅샷 객체에서 검증 시각을 제외한 정준 페이로드 다이제스트를 추출한다.
 * rowsSha256/tripsSha256/recordsSha256/contentSha256·rawSha256가 있으면 우선 결합하고,
 * 없으면 휘발 검증 필드를 제거한 canonical JSON SHA-256을 계산한다.
 */
export function extractSnapshotContentDigest(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
    throw new Error("snapshot must be a JSON object");
  }
  const rowsSha256 = normalizeOptionalSha256(snapshot.rowsSha256)
    ?? normalizeOptionalSha256(snapshot.tripsSha256)
    ?? normalizeOptionalSha256(snapshot.recordsSha256)
    ?? normalizeOptionalSha256(snapshot.contentSha256);
  const rawSha256 = normalizeOptionalSha256(snapshot.rawSha256);
  const scopeSha256 = normalizeOptionalSha256(snapshot.scopeSha256);

  if (rowsSha256 || rawSha256) {
    const contentDigest = sha256(canonicalJson({
      artifactKind: snapshot.artifactKind ?? null,
      sourceId: snapshot.sourceId ?? null,
      rowsSha256,
      rawSha256,
      scopeSha256,
      rowCount: snapshot.rowCount ?? null,
    }));
    return { contentDigest, rowsSha256, rawSha256 };
  }

  const stripped = {};
  for (const [key, value] of Object.entries(snapshot)) {
    if (!VOLATILE_VERIFICATION_FIELDS.has(key)) {
      stripped[key] = value;
    }
  }
  return {
    contentDigest: sha256(canonicalJson(stripped)),
    rowsSha256: null,
    rawSha256: null,
  };
}

/**
 * 디렉터리에서 동일 패밀리 접두사와 확장자를 가진 가장 최신 스냅샷 파일 경로를 결정론적으로 찾는다.
 */
export async function findLatestFamilySnapshot(directory, familyPrefix, {
  extension = ".json",
  excludePath = null,
} = {}) {
  if (typeof directory !== "string" || directory.length === 0) {
    throw new Error("familyDir is required");
  }
  if (typeof familyPrefix !== "string" || familyPrefix.length === 0) {
    throw new Error("familyPrefix is required");
  }
  const resolvedDir = path.resolve(directory);
  const resolvedExclude = excludePath ? path.resolve(excludePath) : null;
  let entries;
  try {
    entries = await readdir(resolvedDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  const matches = [];
  for (const entry of entries) {
    if (!entry.isFile() || entry.isSymbolicLink()) continue;
    if (!entry.name.startsWith(familyPrefix) || !entry.name.endsWith(extension)) continue;
    const fullPath = path.join(resolvedDir, entry.name);
    if (resolvedExclude && fullPath === resolvedExclude) continue;
    matches.push({ name: entry.name, fullPath });
  }
  if (matches.length === 0) return null;
  matches.sort((left, right) => codepointCompare(right.name, left.name));
  return matches[0].fullPath;
}

async function writeAtomicFile(targetPath, contents, { mode = 0o600 } = {}) {
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, contents, { flag: "wx", mode });
    await chmod(tempPath, mode);
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

/**
 * JSON 스냅샷을 dedup-on-write로 기록한다.
 * 최신 패밀리 스냅샷과 페이로드 다이제스트가 100% 동일하면 신규 파일 생성 대신
 * 기존 정본 파일의 `lastVerifiedAt`과 `freshUntil`만 원자적으로 갱신한다.
 */
export async function writeSnapshotWithDedup({
  snapshot,
  outputPath,
  familyDir = path.dirname(outputPath),
  familyPrefix,
  serialize = (value) => `${JSON.stringify(value)}\n`,
  mode = 0o600,
  allowOverwriteTarget = false,
} = {}) {
  if (typeof outputPath !== "string" || !path.isAbsolute(outputPath)) {
    throw new Error("outputPath must be an absolute path");
  }
  const nextDigest = extractSnapshotContentDigest(snapshot);
  const latestPath = familyPrefix
    ? await findLatestFamilySnapshot(familyDir, familyPrefix, { extension: ".json", excludePath: outputPath })
    : null;

  if (latestPath) {
    const latestStat = await lstat(latestPath);
    if (latestStat.isFile() && !latestStat.isSymbolicLink()) {
      const existing = JSON.parse(await readFile(latestPath, "utf8"));
      const existingDigest = extractSnapshotContentDigest(existing);
      if (existingDigest.contentDigest === nextDigest.contentDigest) {
        const previousLastVerifiedAt = existing.lastVerifiedAt ?? existing.capturedAt ?? null;
        const nextLastVerifiedAt = snapshot.lastVerifiedAt ?? snapshot.capturedAt ?? null;
        const updated = {
          ...existing,
          ...(nextLastVerifiedAt ? { lastVerifiedAt: nextLastVerifiedAt } : {}),
          ...(snapshot.freshUntil ? { freshUntil: snapshot.freshUntil } : {}),
        };
        await writeAtomicFile(latestPath, serialize(updated), { mode });
        return {
          deduplicated: true,
          action: "reused-in-place",
          snapshotPath: latestPath,
          skippedOutputPath: outputPath,
          contentDigest: nextDigest.contentDigest,
          previousLastVerifiedAt,
          lastVerifiedAt: updated.lastVerifiedAt ?? null,
          freshUntil: updated.freshUntil ?? null,
        };
      }
    }
  }

  if (!allowOverwriteTarget) {
    try {
      await access(outputPath);
      throw new Error(`refusing to overwrite existing output: ${outputPath}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
  await writeAtomicFile(outputPath, serialize(snapshot), { mode });
  return {
    deduplicated: false,
    action: "wrote-new",
    snapshotPath: outputPath,
    skippedOutputPath: null,
    contentDigest: nextDigest.contentDigest,
    lastVerifiedAt: snapshot.lastVerifiedAt ?? snapshot.capturedAt ?? null,
    freshUntil: snapshot.freshUntil ?? null,
  };
}

/**
 * 바이너리 원본 파일(예: KRIC .xlsx)에 대한 dedup-on-write 판정.
 * 최신 패밀리 파일의 SHA-256과 바이트가 완전히 같으면 중복 쓰기를 건너뛰고 기존 파일 경로를 반환한다.
 */
export async function findIdenticalBinarySnapshot({
  bytes,
  familyDir,
  familyPrefix,
  extension = ".xlsx",
  excludePath = null,
} = {}) {
  const digest = sha256(Buffer.from(bytes));
  const latestPath = await findLatestFamilySnapshot(familyDir, familyPrefix, { extension, excludePath });
  if (!latestPath) {
    return { matched: false, sha256: digest, existingPath: null };
  }
  const existingBytes = await readFile(latestPath);
  if (existingBytes.byteLength === bytes.byteLength && sha256(existingBytes) === digest) {
    return { matched: true, sha256: digest, existingPath: latestPath };
  }
  return { matched: false, sha256: digest, existingPath: null };
}
