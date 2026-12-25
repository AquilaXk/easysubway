import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { zstdDecompressSync } from "node:zlib";

import { utf8ByteCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import {
  canonicalJson,
  signingKeyId,
  signingPublicKey,
  validateArtifactComponentManifest,
  verifyRsaSha256Signature,
  withoutSignature,
} from "./manifest-validation.mjs";
import { requiredUtcInstant } from "./utc-instant.mjs";

export const COMPONENTS = ["accessibility", "fare", "timetable", "topology"];
export const E_SERVER_BUNDLE_DECOMPRESSED_BUDGET = "E_SERVER_BUNDLE_DECOMPRESSED_BUDGET";
// 실측·안전 제약 상한: contracts/datapack/server-route-bundle-build-contract.json 및
// RouteBundleSqliteRuntimeCompiler.MAX_TOTAL_DECOMPRESSED_BYTES(192 MiB)와 동일
export const SERVER_ROUTE_BUNDLE_MAX_TOTAL_DECOMPRESSED_BYTES = 201_326_592;

const KEYLESS_ARTIFACT_ROOT_FILES = ["compatibility.json", "manifest.signing-input.json", "payload", "provenance.json"];
const SIGNED_ARTIFACT_ROOT_FILES = ["compatibility.json", "manifest.json", "manifest.signing-input.json", "payload", "provenance.json"];
const SIGNATURE_ALGORITHM = "rsa-sha256-server-route-bundle-v1";
const PAYLOAD_FILES = COMPONENTS.map((component) => `${component}.sqlite.zst`);
const SIGNING_INPUT_KEYS = [
  "manifestVersion", "artifactKind", "bundleId", "releaseSequence", "stationSetSha256", "payloadSha256",
  "topologySha256", "timetableSha256", "accessibilitySha256", "fareSha256", "provenanceSha256",
  "compatibilitySha256", "serviceTimezone", "activeFrom", "freshUntil", "schemaCompatibility", "keyId",
];

export function evaluateDecompressedBudget(payloadBytesByComponent, maxTotalBytes) {
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes <= 0) {
    throw new Error("maxTotalBytes must be a positive integer");
  }
  const components = {};
  let totalBytes = 0;
  for (const component of COMPONENTS) {
    const compressedBytes = payloadBytesByComponent[component];
    if (!compressedBytes || !Buffer.isBuffer(compressedBytes)) {
      throw new Error(`missing or invalid payload bytes for ${component}`);
    }
    const remaining = maxTotalBytes - totalBytes;
    const maxOutputLength = Math.max(1, remaining + 1);
    let decompressed;
    try {
      decompressed = zstdDecompressSync(compressedBytes, { maxOutputLength });
    } catch (cause) {
      if (cause?.code === "ERR_BUFFER_TOO_LARGE") {
        const headroomBytes = maxTotalBytes - totalBytes;
        const error = new Error(
          `${E_SERVER_BUNDLE_DECOMPRESSED_BUDGET}: ${component} payload exceeds remaining budget ${remaining} bytes (limit: ${maxTotalBytes})`,
          { cause },
        );
        error.code = E_SERVER_BUNDLE_DECOMPRESSED_BUDGET;
        error.details = {
          components,
          exceedingComponent: component,
          totalBytesSoFar: totalBytes,
          maxTotalBytes,
          headroomBytes,
          headroomRatio: maxTotalBytes === 0 ? 0 : headroomBytes / maxTotalBytes,
        };
        throw error;
      }
      throw new Error(`failed to decompress ${component} payload`, { cause });
    }
    const byteLength = decompressed.length;
    components[component] = byteLength;
    totalBytes += byteLength;
  }

  const headroomBytes = maxTotalBytes - totalBytes;
  const headroomRatio = maxTotalBytes === 0 ? 0 : headroomBytes / maxTotalBytes;

  if (totalBytes > maxTotalBytes) {
    const error = new Error(
      `${E_SERVER_BUNDLE_DECOMPRESSED_BUDGET}: total decompressed bytes ${totalBytes} exceeds budget ${maxTotalBytes} (headroom: ${headroomBytes} bytes)`,
    );
    error.code = E_SERVER_BUNDLE_DECOMPRESSED_BUDGET;
    error.details = {
      components,
      totalBytes,
      maxTotalBytes,
      headroomBytes,
      headroomRatio,
    };
    throw error;
  }

  return {
    components,
    totalBytes,
    maxTotalBytes,
    headroomBytes,
    headroomRatio,
  };
}

async function verifySignedArtifactManifest(artifactRoot, signingInputBytes) {
  const manifestBytes = await readNonEmptyRegular(path.join(artifactRoot, "manifest.json"), "signed manifest");
  const signedManifest = parseCanonicalJson(manifestBytes, "signed manifest");
  validateArtifactComponentManifest(signedManifest);
  if (!Buffer.from(canonicalJson(withoutSignature(signedManifest))).equals(signingInputBytes)) {
    throw new Error("signed manifest does not match signing input");
  }
  if (signedManifest.keyId !== signingKeyId()) throw new Error("signed manifest keyId mismatch");
  if (signedManifest.signature.algorithm !== SIGNATURE_ALGORITHM
    || !verifyRsaSha256Signature(signingPublicKey(), signingInputBytes, signedManifest.signature.value)) {
    throw new Error("signed manifest signature mismatch");
  }
  return { manifestBytes, signedManifestRawSha256: sha256(manifestBytes) };
}

export async function inspectArtifact(artifactRoot, fixed, maxTotalDecompressedBytes = fixed.buildContract.value.maxTotalDecompressedBytes) {
  const rootEntries = (await readdir(artifactRoot)).sort(bytewise);
  const signed = canonicalJson(rootEntries) === canonicalJson([...SIGNED_ARTIFACT_ROOT_FILES].sort(bytewise));
  if (!signed && canonicalJson(rootEntries) !== canonicalJson([...KEYLESS_ARTIFACT_ROOT_FILES].sort(bytewise))) {
    throw new Error("artifact file set mismatch");
  }
  const payloadRoot = await realDirectory(path.join(artifactRoot, "payload"), "artifact payload root");
  await assertDirectoryEntries(payloadRoot, PAYLOAD_FILES, "artifact payload file set");
  const [signingInputBytes, provenanceBytes, compatibilityBytes, ...payloadBytes] = await Promise.all([
    readNonEmptyRegular(path.join(artifactRoot, "manifest.signing-input.json"), "manifest signing input"),
    readNonEmptyRegular(path.join(artifactRoot, "provenance.json"), "provenance"),
    readNonEmptyRegular(path.join(artifactRoot, "compatibility.json"), "compatibility"),
    ...COMPONENTS.map((component) => readNonEmptyRegular(
      path.join(payloadRoot, `${component}.sqlite.zst`),
      `${component} artifact file`,
    )),
  ]);
  const manifest = parseCanonicalJson(signingInputBytes, "manifest signing input");
  assertKeys(manifest, SIGNING_INPUT_KEYS, "manifest signing input keys");
  validateArtifactComponentManifest({
    ...manifest,
    signature: { algorithm: SIGNATURE_ALGORITHM, value: "AA" },
  });
  const { manifestBytes, signedManifestRawSha256 } = signed
    ? await verifySignedArtifactManifest(artifactRoot, signingInputBytes)
    : { manifestBytes: null, signedManifestRawSha256: null };
  const provenance = parseCanonicalJson(provenanceBytes, "provenance");
  const compatibility = parseCanonicalJson(compatibilityBytes, "compatibility");
  validateMetadata({ manifest, provenance, compatibility, fixed });

  const payloadBytesByComponent = Object.fromEntries(
    COMPONENTS.map((component, index) => [component, payloadBytes[index]]),
  );
  const decompressedBudget = evaluateDecompressedBudget(payloadBytesByComponent, maxTotalDecompressedBytes);

  const entries = COMPONENTS.map((component, index) => ({
    path: `payload/${component}.sqlite.zst`,
    sizeBytes: payloadBytes[index].length,
    sha256: sha256(payloadBytes[index]),
  })).sort((left, right) => bytewise(left.path, right.path));
  const componentInventorySha256 = sha256(Buffer.from(canonicalJson(entries)));
  if (manifest.payloadSha256 !== componentInventorySha256) throw new Error("payload inventory digest mismatch");
  for (const entry of entries) {
    const component = entry.path.slice("payload/".length, -".sqlite.zst".length);
    if (manifest[`${component}Sha256`] !== entry.sha256) {
      throw new Error(`${component} payload digest mismatch`);
    }
  }
  if (manifest.provenanceSha256 !== sha256(provenanceBytes)) throw new Error("provenance digest mismatch");
  if (manifest.compatibilitySha256 !== sha256(compatibilityBytes)) throw new Error("compatibility digest mismatch");

  const signingInputSha256 = sha256(signingInputBytes);
  const publicationObjects = [
    ["compatibility.json", compatibilityBytes],
    ["manifest.signing-input.json", signingInputBytes],
    ...COMPONENTS.map((component, index) => [
      `payload/${component}.sqlite.zst`,
      payloadBytes[index],
    ]),
    ["provenance.json", provenanceBytes],
    ...(manifestBytes === null ? [] : [["manifest.json", manifestBytes]]),
  ].map(([objectPath, bytes]) => ({
    path: objectPath,
    sizeBytes: bytes.length,
    sha256: sha256(bytes),
  })).sort((left, right) => bytewise(left.path, right.path));
  return {
    manifest,
    provenance,
    compatibility,
    signingInputSha256,
    signedManifestRawSha256,
    componentInventorySha256,
    publicationObjects,
    accessibilityPayloadBytes: payloadBytes[COMPONENTS.indexOf("accessibility")],
    topologyPayloadBytes: payloadBytes[COMPONENTS.indexOf("topology")],
    decompressedBudget,
    evidence: canonicalObject({
      schemaVersion: 1,
      artifactKind: "server-route-bundle-artifact-inventory",
      bundleId: manifest.bundleId,
      releaseSequence: manifest.releaseSequence,
      stationSetSha256: manifest.stationSetSha256,
      signingInputSha256,
      signedManifestRawSha256,
      provenanceSha256: sha256(provenanceBytes),
      compatibilitySha256: sha256(compatibilityBytes),
      componentInventorySha256,
      decompressedBudget,
      entries,
    }),
  };
}

function validateMetadata({ manifest, provenance, compatibility, fixed }) {
  const build = fixed.buildContract.value;
  const layout = fixed.tableLayout.value;
  assertKeys(provenance, build?.metadata?.provenance?.exactFields, "provenance keys");
  assertKeys(compatibility, build?.metadata?.compatibility?.exactFields, "compatibility keys");
  for (const value of [provenance, compatibility]) {
    if (value.bundleId !== manifest.bundleId) throw new Error("bundle identity mismatch");
    if (value.releaseSequence !== manifest.releaseSequence) throw new Error("release sequence identity mismatch");
    if (value.stationSetSha256 !== manifest.stationSetSha256) throw new Error("station set identity mismatch");
    if (value.serviceTimezone !== manifest.serviceTimezone) throw new Error("service timezone identity mismatch");
  }
  for (const field of ["activeFrom", "freshUntil"]) {
    if (provenance[field] !== manifest[field]) throw new Error(`${field} identity mismatch`);
  }
  if (provenance.schemaVersion !== 1 || provenance.artifactKind !== "server-route-bundle-provenance") {
    throw new Error("provenance contract mismatch");
  }
  if (provenance.builtAt !== new Date(requiredUtcInstant(provenance.builtAt, "provenance builtAt")).toISOString()) {
    throw new Error("provenance builtAt must be canonical UTC");
  }
  if (provenance.buildSpecSha256 !== fixed.buildSpec.sha256) throw new Error("build spec identity mismatch");
  if (provenance.sourceSnapshotSetHash !== fixed.buildSpec.value.sourceSnapshotSetHash) {
    throw new Error("source set identity mismatch");
  }
  if (provenance.sourceInventorySha256 !== fixed.buildSpec.value.sourceInventorySha256) {
    throw new Error("source inventory identity mismatch");
  }
  const expectedSnapshotIds = [...new Set(fixed.buildSpec.value.sourceSnapshotIds)].sort(bytewise);
  if (canonicalJson(provenance.sourceSnapshotIds) !== canonicalJson(expectedSnapshotIds)) {
    throw new Error("source snapshot identity mismatch");
  }
  if (compatibility.schemaVersion !== 1 || compatibility.artifactKind !== "server-route-bundle-compatibility"
    || compatibility.manifestVersion !== 1 || compatibility.tableLayoutSchemaVersion !== layout.schemaVersion) {
    throw new Error("compatibility contract mismatch");
  }
  const sourceSchema = layout?.serverRouteBundle?.sourceSchema;
  if (compatibility.sourceSchemaPath !== sourceSchema?.path
    || compatibility.sourceSqliteUserVersion !== sourceSchema?.sqliteUserVersion
    || compatibility.sourceSchemaSha256 !== sourceSchema?.sha256
    || fixed.sourceSchema.sha256 !== sourceSchema?.sha256) {
    throw new Error("source schema identity mismatch");
  }
  if (canonicalJson(compatibility.schemaCompatibility) !== canonicalJson(manifest.schemaCompatibility)
    || canonicalJson(compatibility.schemaCompatibility) !== canonicalJson(build.manifestLifecycle.schemaCompatibility)) {
    throw new Error("schema compatibility identity mismatch");
  }
  if (canonicalJson(compatibility.compressionProfile) !== canonicalJson(build.compressionProfile)) {
    throw new Error("compression profile identity mismatch");
  }
  assertKeys(compatibility.encoderRuntime, ["node", "zstd"], "encoder runtime keys");
  if (!/^24\./.test(requiredRaw(compatibility.encoderRuntime.node, "encoder runtime node"))) {
    throw new Error("encoder runtime Node 24 is required");
  }
  requiredRaw(compatibility.encoderRuntime.zstd, "encoder runtime zstd");
}

export function parseCanonicalOrFormattedJson(bytes, label) {
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new Error(`${label} must be JSON`);
  }
}

export function parseCanonicalJson(bytes, label) {
  const value = parseCanonicalOrFormattedJson(bytes, label);
  if (!Buffer.from(bytes).equals(Buffer.from(canonicalJson(value)))) {
    throw new Error(`${label} must be canonical JSON`);
  }
  return value;
}

export async function readNonEmptyRegular(target, label) {
  let stat;
  try {
    stat = await lstat(target);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`${label} is missing`);
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`${label} must be a regular non-symlink`);
  if (stat.size === 0) throw new Error(`${label} must be non-empty`);
  return readFile(target);
}

export async function realDirectory(target, label) {
  const resolved = path.resolve(requiredRaw(target, label));
  let stat;
  try {
    stat = await lstat(resolved);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`${label} is missing`);
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} must be a real directory`);
  return resolved;
}

export async function assertDirectoryEntries(root, expected, label) {
  const actual = (await readdir(root)).sort(bytewise);
  if (canonicalJson(actual) !== canonicalJson([...expected].sort(bytewise))) {
    throw new Error(`${label} mismatch`);
  }
}

export function assertKeys(value, expected, label) {
  if (!Array.isArray(expected) || !value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} mismatch`);
  }
  const actual = Object.keys(value).sort(bytewise);
  if (canonicalJson(actual) !== canonicalJson([...expected].sort(bytewise))) throw new Error(`${label} mismatch`);
}

export function requiredRaw(value, label) {
  if (typeof value !== "string" || value === "" || value.trim() !== value) {
    throw new Error(`${label} must be a non-empty raw string`);
  }
  return value;
}

export function canonicalObject(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => canonicalObject(entry));
  return Object.fromEntries(Object.keys(value).sort(bytewise).map((key) => [key, canonicalObject(value[key])]));
}

export function bytewise(left, right) {
  return utf8ByteCompare(left, right);
}
