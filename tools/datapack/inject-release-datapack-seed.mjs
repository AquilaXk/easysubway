#!/usr/bin/env node
// 릴리즈 빌드용 번들 데이터팩 시드 주입.
//
// 빌드 시점의 최신 매니페스트(current.json)와 그 활성 팩을 번들 자산으로 심고,
// index.json에 시드 정체성(bundledReleaseSequence·bundledManifestSha256)을 기록한다.
// 앱은 첫 실행에서 원격 매니페스트와 시드를 대조해 같은 내용이면 다운로드를 건너뛴다.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { isMainModule } from "../lib/is-main-module.mjs";
import {
  canonicalJson,
  validateManifest,
  validateManifestSignature,
  withoutSignature,
} from "./lib/manifest-validation.mjs";

export const DEFAULT_INDEX_PATH = "apps/mobile/assets/datapacks/index.json";
export const DEFAULT_ROOT = "apps/mobile";
export const SEED_PACK_ID = "nationwide";
export const MAX_DECOMPRESSED_BYTES = 512 * 1024 * 1024;

function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

function writeFileAtomic(filePath, bytes) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, bytes);
    renameSync(temporary, filePath);
  } finally {
    if (existsSync(temporary)) {
      rmSync(temporary, { force: true });
    }
  }
}

export function selectSeedPack(manifest) {
  const activePack = manifest.activePack;
  if (activePack && activePack.id !== SEED_PACK_ID) {
    throw new Error(
      `activePack must be ${SEED_PACK_ID} for the mobile bundle (got ${activePack.id})`,
    );
  }
  const matches = manifest.packs.filter((pack) => pack.id === SEED_PACK_ID);
  if (matches.length !== 1) {
    throw new Error(`manifest must contain exactly one ${SEED_PACK_ID} pack`);
  }
  const pack = matches[0];
  if (activePack && pack.version !== activePack.version) {
    throw new Error("activePack version does not match the bundled pack entry");
  }
  return pack;
}

export function resolveSeedPackUrl(manifest, baseUrl) {
  const pack = selectSeedPack(manifest);
  const base = new URL(baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  const resolved = new URL(pack.url, base);
  if (resolved.origin !== base.origin) {
    throw new Error("pack url origin must match the data pack base url");
  }
  return resolved.toString();
}

export function verifySeedPackBytes(pack, packBytes) {
  const compressed = Buffer.isBuffer(packBytes) ? packBytes : Buffer.from(packBytes);
  if (compressed.length !== pack.sizeBytes) {
    throw new Error(
      `pack byte size mismatch: expected ${pack.sizeBytes}, got ${compressed.length}`,
    );
  }
  if (sha256Hex(compressed) !== pack.sha256) {
    throw new Error("pack compressed sha256 mismatch");
  }
  const sqlite = gunzipSync(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  if (sha256Hex(sqlite) !== pack.sqliteSha256) {
    throw new Error("pack sqlite sha256 mismatch");
  }
  return { byteSize: compressed.length };
}

export function bundledManifestSha256(manifest) {
  return sha256Hex(Buffer.from(canonicalJson(withoutSignature(manifest))));
}

export function buildInjectedIndex({ index, manifest, pack }) {
  if (index == null || typeof index !== "object" || Array.isArray(index)) {
    throw new Error("bundled datapack index is missing");
  }
  if (index.schemaVersion !== 1) {
    throw new Error("bundled datapack index schemaVersion must be 1");
  }
  if (index.schemaIdentity !== "catalog-schema-v1") {
    throw new Error("bundled datapack index schemaIdentity must be catalog-schema-v1");
  }
  if (typeof index.sourceSnapshotSetHash !== "string" || !/^[a-f0-9]{64}$/.test(index.sourceSnapshotSetHash)) {
    throw new Error("bundled datapack index sourceSnapshotSetHash is invalid");
  }
  const qualityAsOf = new Date(index.qualityAsOf);
  if (Number.isNaN(qualityAsOf.getTime())) {
    throw new Error("bundled datapack index qualityAsOf is invalid");
  }
  const publishedAt = new Date(manifest.publishedAt);
  const expiresAt = new Date(manifest.expiresAt);
  if (Number.isNaN(publishedAt.getTime()) || Number.isNaN(expiresAt.getTime())) {
    throw new Error("manifest timestamps are invalid");
  }
  if (publishedAt < qualityAsOf) {
    throw new Error("manifest publishedAt must not precede bundled qualityAsOf");
  }
  if (expiresAt <= qualityAsOf) {
    throw new Error("manifest expiresAt must be after bundled qualityAsOf");
  }
  const asset = `assets/datapacks/${pack.id}.sqlite.gz`;
  return {
    schemaVersion: 1,
    builtAt: publishedAt.toISOString(),
    qualityAsOf: qualityAsOf.toISOString(),
    freshnessExpiresAt: expiresAt.toISOString(),
    sourceSnapshotSetHash: index.sourceSnapshotSetHash,
    schemaIdentity: "catalog-schema-v1",
    bundledReleaseSequence: manifest.releaseSequence,
    bundledManifestSha256: bundledManifestSha256(manifest),
    packs: [
      {
        id: pack.id,
        asset,
        sha256: pack.sha256,
        sqliteSha256: pack.sqliteSha256,
        byteSize: pack.sizeBytes,
      },
    ],
  };
}

export function injectReleaseDatapackSeed({
  manifestPath,
  packPath,
  indexPath = DEFAULT_INDEX_PATH,
  rootDir = DEFAULT_ROOT,
  requireProduction = true,
}) {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  validateManifest(manifest, { requireProduction });
  if (manifest.manifestVersion !== 2) {
    throw new Error("release seed manifest must be manifestVersion 2");
  }
  if (requireProduction && manifest.channel !== "production") {
    throw new Error("release seed manifest channel must be production");
  }
  validateManifestSignature(manifest);
  const pack = selectSeedPack(manifest);
  const packBytes = readFileSync(packPath);
  verifySeedPackBytes(pack, packBytes);

  const indexBytes = readFileSync(indexPath);
  const currentIndex = JSON.parse(indexBytes.toString("utf8"));
  const nextIndex = buildInjectedIndex({ index: currentIndex, manifest, pack });
  const nextIndexBytes = Buffer.from(`${JSON.stringify(nextIndex, null, 2)}\n`);

  const assetPath = path.join(rootDir, "assets", "datapacks", `${pack.id}.sqlite.gz`);
  const packChanged = !existsSync(assetPath)
    || statSync(assetPath).size !== packBytes.length
    || sha256Hex(readFileSync(assetPath)) !== pack.sha256;
  if (packChanged) {
    writeFileAtomic(assetPath, packBytes);
  }
  const indexChanged = !nextIndexBytes.equals(indexBytes);
  if (indexChanged) {
    writeFileAtomic(indexPath, nextIndexBytes);
  }

  return {
    schemaVersion: 1,
    artifactKind: "release-datapack-seed-injection",
    packId: pack.id,
    packVersion: pack.version,
    releaseSequence: manifest.releaseSequence,
    manifestSha256: nextIndex.bundledManifestSha256,
    freshnessExpiresAt: nextIndex.freshnessExpiresAt,
    packSha256: pack.sha256,
    sqliteSha256: pack.sqliteSha256,
    byteSize: pack.sizeBytes,
    packChanged,
    indexChanged,
  };
}

function parseArgs(argv) {
  const options = {
    manifestPath: null,
    packPath: null,
    indexPath: DEFAULT_INDEX_PATH,
    rootDir: DEFAULT_ROOT,
    printPackUrl: false,
    baseUrl: null,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--manifest") {
      options.manifestPath = argv[index + 1];
      index += 1;
    } else if (arg === "--pack") {
      options.packPath = argv[index + 1];
      index += 1;
    } else if (arg === "--index") {
      options.indexPath = argv[index + 1];
      index += 1;
    } else if (arg === "--root") {
      options.rootDir = argv[index + 1];
      index += 1;
    } else if (arg === "--print-pack-url") {
      options.printPackUrl = true;
    } else if (arg === "--base-url") {
      options.baseUrl = argv[index + 1];
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  const usage =
    "usage: node tools/datapack/inject-release-datapack-seed.mjs --manifest <path> --pack <path> [--index <path>] [--root <dir>]\n" +
    "       node tools/datapack/inject-release-datapack-seed.mjs --print-pack-url --manifest <path> --base-url <url>";
  if (options.printPackUrl) {
    if (!options.manifestPath || !options.baseUrl) {
      throw new Error(usage);
    }
  } else if (!options.manifestPath || !options.packPath) {
    throw new Error(usage);
  }
  return options;
}

if (isMainModule(import.meta.url)) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.printPackUrl) {
      const manifest = JSON.parse(readFileSync(options.manifestPath, "utf8"));
      process.stdout.write(resolveSeedPackUrl(manifest, options.baseUrl));
      process.exit(0);
    }
    const summary = injectReleaseDatapackSeed(options);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
