#!/usr/bin/env node
// 직전 게시 팩과 현재 후보 팩 사이의 결정론적 Zstd 델타 패치를 생성·자가검증하고
// catalog/current.json의 선택적 `deltas[]`에 부착한다.
// 직전 팩이 없거나 패치가 비효율적이면 기존 전체 팩 다운로드를 유지한다(Fail-Closed 폴백).
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

import { parseCliArgs, requireCliArg } from "../lib/cli-args.mjs";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { sha256 } from "../lib/hash.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";
import { gunzipWithLimit, readResponseBytesWithLimit } from "./lib/bounded-zlib.mjs";
import { manifestSignatureValue } from "./lib/manifest-signing.mjs";
import {
  canonicalJson,
  contentAddressedDeltaPath,
  selectEffectiveDataPack,
  stagedPackPath,
  validateManifest,
  withoutSignature,
} from "./lib/manifest-validation.mjs";
import {
  DEFAULT_COMPRESSION_LEVEL,
  DEFAULT_MAX_OUTPUT_LENGTH,
  DEFAULT_MAX_PATCH_BYTES,
  DEFAULT_MAX_PATCH_RATIO,
  PACK_DELTA_CODEC_ZSTD_DICTIONARY,
  PACK_DELTA_REASON_CODES,
  PACK_DELTA_SCHEMA_VERSION,
  applyPackDelta,
  createPackDelta,
  tryApplyPackDelta,
} from "./lib/pack-delta.mjs";

// 안전 제약: bounded-zlib.mjs 및 object-storage-publish.mjs의 최대 팩 크기와 동일하다.
const MAX_PACK_COMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_PACK_SQLITE_BYTES = 512 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;
// 휴리스틱 값: catalog/current.json에 유지할 최대 델타 항목 수.
export const MAX_PUBLISHED_DELTAS = 7;

const CLI_OPTIONS = Object.freeze({
  manifest: { type: "string" },
  root: { type: "string" },
  provenance: { type: "string" },
  "previous-manifest": { type: "string" },
  "previous-pack": { type: "string" },
  "previous-release-sequence": { type: "string" },
  "previous-base-url": { type: "string" },
  "resign-manifest": { type: "boolean" },
  "optional-previous": { type: "boolean" },
});

function isGzipBytes(bytes) {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function toSqliteBytes(rawBytes, label) {
  if (isGzipBytes(rawBytes)) {
    return gunzipWithLimit(rawBytes, {
      maxOutputLength: MAX_PACK_SQLITE_BYTES,
      maxCompressedBytes: MAX_PACK_COMPRESSED_BYTES,
      label,
    });
  }
  if (rawBytes.byteLength > MAX_PACK_SQLITE_BYTES) {
    throw new Error(`${label} exceeds max SQLite size (${MAX_PACK_SQLITE_BYTES} bytes)`);
  }
  return rawBytes;
}

function localPackPathForManifest(root, pack) {
  if (/^https:\/\//u.test(pack.url)) {
    return path.join(root, stagedPackPath(pack));
  }
  return path.join(root, pack.url);
}

async function writeAtomicFile(targetPath, contents) {
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tempPath, contents, { flag: "wx", mode: 0o600 });
    await rename(tempPath, targetPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function fetchBoundedBytes(url, { maxBytes, label, fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      headers: { "cache-control": "no-cache" },
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching ${label}`);
    }
    return await readResponseBytesWithLimit(response, { maxBytes, label });
  } finally {
    clearTimeout(timer);
  }
}

function reSignManifestV2(manifest) {
  const unsigned = withoutSignature(manifest);
  const hasProductionPack = (manifest.packs ?? []).some((pack) => pack.artifactKind === "production");
  if (hasProductionPack) {
    return {
      ...unsigned,
      signature: {
        algorithm: "rsa-sha256-manifest-v2",
        value: manifestSignatureValue(unsigned),
      },
    };
  }
  return {
    ...unsigned,
    signature: {
      algorithm: "sha256-manifest-v2",
      value: sha256(Buffer.from(canonicalJson(unsigned))),
    },
  };
}

/**
 * 직전 팩 대비 델타 패치를 생성·자가검증하고 staged root/catalog/deltas/ 및 current.json에 기록한다.
 */
export async function emitPackDeltas({
  manifestPath,
  root,
  provenancePath = null,
  previousManifest = null,
  previousSqliteBytes = null,
  previousPackPath = null,
  previousReleaseSequence = null,
  previousBaseUrl = null,
  reSignManifest = true,
  validateAfterEmit = true,
  codec = PACK_DELTA_CODEC_ZSTD_DICTIONARY,
  compressionLevel = DEFAULT_COMPRESSION_LEVEL,
  maxPatchRatio = DEFAULT_MAX_PATCH_RATIO,
  maxDeltas = MAX_PUBLISHED_DELTAS,
  fetchImpl = fetch,
} = {}) {
  const resolvedRoot = path.resolve(root);
  const resolvedManifestPath = path.resolve(manifestPath);
  const manifest = JSON.parse(await readFile(resolvedManifestPath, "utf8"));
  const targetPack = selectEffectiveDataPack(manifest) ?? manifest.packs?.[0];
  if (!targetPack) {
    throw new Error("manifest does not contain an active pack");
  }
  const targetRawBytes = await readFile(localPackPathForManifest(resolvedRoot, targetPack));
  const targetSqliteBytes = toSqliteBytes(targetRawBytes, `${targetPack.id}@${targetPack.version}`);
  const targetSqliteSha256 = sha256(targetSqliteBytes);
  if (targetSqliteSha256 !== targetPack.sqliteSha256) {
    throw new Error(`target pack sqliteSha256 mismatch: expected ${targetPack.sqliteSha256}, got ${targetSqliteSha256}`);
  }

  let fromManifest = previousManifest;
  let fromSqlite = previousSqliteBytes;
  let fromSeq = previousReleaseSequence;

  if (!fromSqlite && previousPackPath) {
    const rawPrev = await readFile(path.resolve(previousPackPath));
    fromSqlite = toSqliteBytes(rawPrev, "previous pack");
  }

  if (!fromSqlite && previousBaseUrl) {
    const base = previousBaseUrl.replace(/\/+$/u, "");
    const manifestBytes = await fetchBoundedBytes(`${base}/catalog/current.json`, {
      maxBytes: MAX_MANIFEST_BYTES,
      label: "previous catalog/current.json",
      fetchImpl,
    });
    if (!manifestBytes) {
      return { emitted: false, reason: "PREVIOUS_MANIFEST_NOT_FOUND", deltas: manifest.deltas ?? [] };
    }
    fromManifest = JSON.parse(manifestBytes.toString("utf8"));
    const prevPack = (fromManifest.packs ?? []).find((pack) => pack.id === targetPack.id)
      ?? selectEffectiveDataPack(fromManifest)
      ?? fromManifest.packs?.[0];
    if (!prevPack) {
      return { emitted: false, reason: "PREVIOUS_PACK_NOT_FOUND", deltas: manifest.deltas ?? [] };
    }
    if (prevPack.sqliteSha256 === targetSqliteSha256) {
      return { emitted: false, reason: "IDENTICAL_PACK", deltas: manifest.deltas ?? [] };
    }
    const prevPackUrl = /^https?:\/\//u.test(prevPack.url)
      ? prevPack.url
      : `${base}/${prevPack.url.replace(/^\/+/u, "")}`;
    const prevRawBytes = await fetchBoundedBytes(prevPackUrl, {
      maxBytes: MAX_PACK_COMPRESSED_BYTES,
      label: `previous pack ${prevPack.id}@${prevPack.version}`,
      fetchImpl,
    });
    if (!prevRawBytes) {
      return { emitted: false, reason: "PREVIOUS_PACK_NOT_FOUND", deltas: manifest.deltas ?? [] };
    }
    if (sha256(prevRawBytes) !== prevPack.sha256) {
      throw new Error("previous remote pack compressed sha256 mismatch");
    }
    fromSqlite = toSqliteBytes(prevRawBytes, `previous pack ${prevPack.id}@${prevPack.version}`);
    if (sha256(fromSqlite) !== prevPack.sqliteSha256) {
      throw new Error("previous remote pack sqliteSha256 mismatch");
    }
    fromSeq = fromSeq ?? fromManifest.releaseSequence;
  }

  if (!fromSqlite) {
    return { emitted: false, reason: "PREVIOUS_PACK_UNAVAILABLE", deltas: manifest.deltas ?? [] };
  }

  const fromSqliteSha256 = sha256(fromSqlite);
  if (fromManifest) {
    const prevPack = (fromManifest.packs ?? []).find((pack) => pack.id === targetPack.id)
      ?? selectEffectiveDataPack(fromManifest);
    if (prevPack && prevPack.sqliteSha256 !== fromSqliteSha256) {
      throw new Error(`previous pack sqliteSha256 mismatch: expected ${prevPack.sqliteSha256}, got ${fromSqliteSha256}`);
    }
    fromSeq = fromSeq ?? fromManifest.releaseSequence;
  }

  if (!Number.isSafeInteger(fromSeq) || fromSeq < 1) {
    throw new Error("previousReleaseSequence must be a positive safe integer");
  }
  if (Number.isInteger(manifest.releaseSequence) && fromSeq >= manifest.releaseSequence) {
    return { emitted: false, reason: "NON_MONOTONIC_SEQUENCE", deltas: manifest.deltas ?? [] };
  }
  if (fromSqliteSha256 === targetSqliteSha256) {
    return { emitted: false, reason: "IDENTICAL_PACK", deltas: manifest.deltas ?? [] };
  }

  const created = await createPackDelta(fromSqlite, targetSqliteBytes, {
    codec,
    compressionLevel,
    maxPatchRatio,
  });
  if (created.recommendFullDownload) {
    return {
      emitted: false,
      reason: "NOT_BENEFICIAL",
      savingsRatio: created.savingsRatio,
      deltas: manifest.deltas ?? [],
    };
  }

  // 게시 전 자가 왕복 검증: 직전 SQLite + 생성 패치가 바이트 단위로 목표 SQLite를 복원해야만 게시한다.
  const verified = await applyPackDelta(fromSqlite, created.patchBytes, created.metadata, {
    maxOutputLength: targetSqliteBytes.byteLength,
  });
  if (verified.targetSha256 !== targetSqliteSha256 || !verified.targetBytes.equals(targetSqliteBytes)) {
    throw new Error("delta patch round-trip verification failed");
  }

  const patchPath = contentAddressedDeltaPath(
    targetPack.id,
    fromSeq,
    fromSqliteSha256,
    targetSqliteSha256,
  );
  const fullPatchPath = path.join(resolvedRoot, patchPath);
  await writeAtomicFile(fullPatchPath, created.patchBytes);

  const deltaEntry = {
    fromReleaseSequence: fromSeq,
    fromPackSha256: fromSqliteSha256,
    patchPath,
    patchSha256: created.metadata.patchSha256,
    patchSizeBytes: created.metadata.patchByteLength,
    targetPackSha256: targetSqliteSha256,
    codec: created.metadata.codec,
  };

  const existingDeltas = Array.isArray(manifest.deltas) ? manifest.deltas : [];
  const merged = [
    ...existingDeltas.filter((entry) =>
      !(entry.fromPackSha256 === deltaEntry.fromPackSha256 && entry.targetPackSha256 === deltaEntry.targetPackSha256)),
    deltaEntry,
  ]
    .sort((left, right) =>
      right.fromReleaseSequence - left.fromReleaseSequence
      || codepointCompare(left.fromPackSha256, right.fromPackSha256))
    .slice(0, maxDeltas);

  let nextManifest = { ...manifest, deltas: merged };
  if (reSignManifest && (nextManifest.manifestVersion ?? 1) === 2) {
    nextManifest = reSignManifestV2(nextManifest);
  }
  if (validateAfterEmit) {
    validateManifest(nextManifest);
  }

  const nextManifestJson = `${JSON.stringify(nextManifest, null, 2)}\n`;
  await writeAtomicFile(resolvedManifestPath, nextManifestJson);
  const nextManifestSha256 = sha256(Buffer.from(nextManifestJson));

  if (provenancePath) {
    const resolvedProv = path.resolve(provenancePath);
    const provenance = JSON.parse(await readFile(resolvedProv, "utf8"));
    provenance.manifestSha256 = nextManifestSha256;
    await writeAtomicFile(resolvedProv, `${JSON.stringify(provenance, null, 2)}\n`);
  }

  return {
    emitted: true,
    reason: "EMITTED",
    deltaEntry,
    patchFullPath: fullPatchPath,
    savingsRatio: created.savingsRatio,
    manifestSha256: nextManifestSha256,
    deltas: merged,
  };
}

/**
 * 매니페스트의 `deltas[]` 항목을 사용해 로컬 SQLite 바이트에 델타 패치를 적용한다.
 * 불일치·손상·상한 초과 시 Fail-Closed(`fallbackToFullDownload: true`) 결과를 반환한다.
 */
export async function applyManifestDelta({
  manifest,
  fromSqliteBytes,
  patchBytes,
  expectedTargetByteLength = null,
  maxOutputLength = DEFAULT_MAX_OUTPUT_LENGTH,
  maxPatchBytes = DEFAULT_MAX_PATCH_BYTES,
} = {}) {
  const fromBuffer = Buffer.from(fromSqliteBytes);
  const patchBuffer = Buffer.from(patchBytes);
  const fromSha = sha256(fromBuffer);
  const deltas = Array.isArray(manifest?.deltas) ? manifest.deltas : [];
  const entry = deltas.find((candidate) => candidate.fromPackSha256 === fromSha);
  if (!entry) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: "NO_MATCHING_DELTA",
      message: `no delta entry matches base pack sha256 ${fromSha}`,
    };
  }
  const targetPack = (manifest.packs ?? []).find((pack) => pack.sqliteSha256 === entry.targetPackSha256);
  if (!targetPack) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: "TARGET_PACK_NOT_FOUND",
      message: `delta targetPackSha256 ${entry.targetPackSha256} does not match any pack`,
    };
  }
  const codec = entry.codec ?? PACK_DELTA_CODEC_ZSTD_DICTIONARY;
  if (expectedTargetByteLength !== null) {
    return tryApplyPackDelta(fromBuffer, patchBuffer, {
      schemaVersion: PACK_DELTA_SCHEMA_VERSION,
      codec,
      fromSha256: entry.fromPackSha256,
      fromByteLength: fromBuffer.byteLength,
      patchSha256: entry.patchSha256,
      patchByteLength: entry.patchSizeBytes,
      targetSha256: entry.targetPackSha256,
      targetByteLength: expectedTargetByteLength,
    }, {
      maxOutputLength,
      maxPatchBytes,
    });
  }

  if (patchBuffer.byteLength === 0 || patchBuffer.byteLength > maxPatchBytes) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: PACK_DELTA_REASON_CODES.PATCH_LIMIT_EXCEEDED,
      message: `patchBytes (${patchBuffer.byteLength}) is empty or exceeds maxPatchBytes (${maxPatchBytes})`,
    };
  }
  const actualPatchSha = sha256(patchBuffer);
  if (patchBuffer.byteLength !== entry.patchSizeBytes || actualPatchSha !== entry.patchSha256) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: PACK_DELTA_REASON_CODES.PATCH_SHA256_MISMATCH,
      message: `delta patch mismatch: expected ${entry.patchSha256} (${entry.patchSizeBytes}B), got ${actualPatchSha} (${patchBuffer.byteLength}B)`,
    };
  }
  if (codec !== PACK_DELTA_CODEC_ZSTD_DICTIONARY) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: PACK_DELTA_REASON_CODES.INVALID_METADATA,
      message: `unsupported manifest delta codec without expectedTargetByteLength: ${codec}`,
    };
  }
  let targetBytes;
  try {
    targetBytes = zstdDecompressSync(patchBuffer, {
      dictionary: fromBuffer,
      maxOutputLength,
    });
  } catch (error) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: error?.code === "ERR_BUFFER_TOO_LARGE"
        ? PACK_DELTA_REASON_CODES.OUTPUT_LIMIT_EXCEEDED
        : PACK_DELTA_REASON_CODES.DECOMPRESS_FAILED,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const actualTargetSha = sha256(targetBytes);
  if (actualTargetSha !== entry.targetPackSha256) {
    return {
      ok: false,
      fallbackToFullDownload: true,
      reasonCode: PACK_DELTA_REASON_CODES.TARGET_SHA256_MISMATCH,
      message: `reconstructed target SHA-256 mismatch: expected ${entry.targetPackSha256}, got ${actualTargetSha}`,
    };
  }
  return {
    ok: true,
    fallbackToFullDownload: false,
    targetBytes,
    targetSha256: actualTargetSha,
    targetByteLength: targetBytes.byteLength,
  };
}

async function main(argv = process.argv.slice(2)) {
  const { values } = parseCliArgs(argv, { options: CLI_OPTIONS });
  const manifestPath = requireCliArg(values, "manifest");
  const root = requireCliArg(values, "root");
  const provenancePath = values.provenance ?? null;
  const previousManifest = values["previous-manifest"]
    ? JSON.parse(await readFile(path.resolve(values["previous-manifest"]), "utf8"))
    : null;
  const previousReleaseSequence = values["previous-release-sequence"] !== undefined
    ? Number(values["previous-release-sequence"])
    : null;
  const optionalPrevious = values["optional-previous"] === true;

  try {
    const result = await emitPackDeltas({
      manifestPath,
      root,
      provenancePath,
      previousManifest,
      previousPackPath: values["previous-pack"] ?? null,
      previousReleaseSequence,
      previousBaseUrl: values["previous-base-url"] ?? null,
      reSignManifest: values["resign-manifest"] === true,
    });
    console.log(JSON.stringify({
      emitted: result.emitted,
      reason: result.reason,
      patchPath: result.deltaEntry?.patchPath ?? null,
      patchSizeBytes: result.deltaEntry?.patchSizeBytes ?? null,
      savingsRatio: result.savingsRatio ?? null,
    }));
  } catch (error) {
    if (optionalPrevious) {
      console.warn(`optional pack delta skipped (fallback to full pack): ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    throw error;
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`emit-pack-deltas: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
