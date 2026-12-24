import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  selectEffectiveDataPack,
  selectPackWithoutEmergencyOverride,
  validateManifest,
} from "../../datapack/lib/manifest-validation.mjs";
import { fail, readJsonIfExists, sha256FileIfExists } from "./rc-evidence-common.mjs";

const SUCCESSFUL_FRESHNESS_REASON_CODES = new Set([
  "PACK_PUBLISH_FRESHNESS_EXPIRED",
  "PACK_PUBLISH_FRESHNESS_EXPIRING",
]);

export function validateProductionDataPackBinding(
  manifest,
  manifestPath,
  artifactPath,
  artifactBytes,
  fallbackArtifactPath,
  fallbackArtifactBytes,
  releaseDecision,
  evaluatedAtMillis,
) {
  if (!artifactPath || !existsSync(artifactPath) || !Number.isSafeInteger(artifactBytes) || artifactBytes <= 0) {
    fail("production data pack binding requires an existing non-empty artifact");
  }
  try {
    validateManifest(manifest, { requireProduction: true });
  } catch (error) {
    fail(`production data pack manifest schema validation failed: ${error.message}`);
  }
  if (manifest.manifestVersion !== 2 || manifest.channel !== "production") {
    fail("production data pack manifest must be manifestVersion 2 on the production channel");
  }
  if (Date.parse(manifest.expiresAt) <= evaluatedAtMillis) {
    fail("production data pack manifest is expired");
  }
  const activePack = selectEffectiveDataPack(manifest);
  const fallbackPack = selectPackWithoutEmergencyOverride(manifest);
  if (!activePack) {
    fail("production data pack manifest must identify exactly one active pack");
  }
  const artifactSha256 = createHash("sha256").update(readFileSync(artifactPath)).digest("hex");
  if (activePack.sha256 !== artifactSha256) {
    fail("production data pack manifest sha256 does not match the supplied artifact");
  }
  if (activePack.sizeBytes !== artifactBytes) {
    fail("production data pack manifest sizeBytes does not match the supplied artifact");
  }
  if (!fallbackPack || !fallbackArtifactPath || !existsSync(fallbackArtifactPath)) {
    fail("production data pack binding requires an existing fallback artifact");
  }
  const fallbackArtifactSha256 = createHash("sha256").update(readFileSync(fallbackArtifactPath)).digest("hex");
  if (fallbackPack.sha256 !== fallbackArtifactSha256 || fallbackPack.sizeBytes !== fallbackArtifactBytes) {
    fail("production data pack fallback does not match the selected manifest");
  }
  const manifestSha256 = createHash("sha256").update(readFileSync(manifestPath)).digest("hex");
  if (
    releaseDecision?.selectedManifestSha256 !== manifestSha256
    || releaseDecision?.selectedReleaseSequence !== manifest.releaseSequence
  ) {
    fail("production data pack manifest does not match the finalized release decision");
  }
}

export function readFinalDataPackReleaseDecision(filePath, required, resolvePath) {
  if (!filePath) {
    if (required) fail("production data pack binding requires a finalized release decision");
    return null;
  }
  const decision = readJsonIfExists(resolvePath(filePath));
  const published = decision?.outcome === "PUBLISHED_AND_VERIFIED";
  const noChange = decision?.outcome === "NO_CHANGE_VALID";
  if (
    decision?.schemaVersion !== 1
    || decision.artifactKind !== "datapack-release-decision"
    || (!published && !noChange)
    || decision.productionWriteAllowed !== published
    || decision.strictValidationPassed !== true
    || decision.publishAttempted !== published
    || decision.remoteValidationPassed !== true
    || invalidFinalReasonCodes(decision.reasonCodes, published)
    || !/^[a-f0-9]{64}$/.test(decision.sourceSnapshotSetHash ?? "")
    || !/^[a-f0-9]{64}$/.test(decision.selectedManifestSha256 ?? "")
    || !Number.isSafeInteger(decision.selectedReleaseSequence)
    || decision.selectedReleaseSequence < 1
  ) {
    fail("data pack release decision is not finalized or has invalid sourceSnapshotSetHash");
  }
  return decision;
}

export function readNationwideFinalReceipt(decision) {
  if (!decision) return null;
  return decision.nationwideFinalReceipt ?? null;
}

export function readDataPackRehearsalBinding(filePath, manifestPath, manifest, artifactPath, resolvePath) {
  if (!filePath) return null;
  const binding = readJsonIfExists(resolvePath(filePath));
  const manifestSha256 = sha256FileIfExists(manifestPath, resolvePath);
  const artifactSha256 = sha256FileIfExists(artifactPath, resolvePath);
  if (
    binding?.schemaVersion !== 1
    || binding.artifactKind !== "datapack-prelaunch-rehearsal-binding"
    || binding.executionEnvironment !== "ISOLATED_PRELAUNCH"
    || binding.productionExecuted !== false
    || !/^[a-f0-9]{64}$/.test(binding.sourceSnapshotSetHash ?? "")
    || binding.selectedManifestSha256 !== manifestSha256
    || binding.selectedArtifactSha256 !== artifactSha256
    || !Number.isSafeInteger(binding.selectedReleaseSequence)
    || binding.selectedReleaseSequence < 1
    || binding.selectedReleaseSequence !== manifest?.releaseSequence
  ) {
    fail("data pack prelaunch rehearsal binding is invalid");
  }
  return binding;
}

export function validatePrePlayUploadReadiness(identity, metadata, productionBindingRequested, releaseDecision) {
  const requiredIdentityFields = [
    "gitSha",
    "appVersionName",
    "versionCode",
    "aabSha256",
    "aabPayloadSha256",
    "bundledDataManifestSha256",
    "dataPackManifestSha256",
    "dataPackArtifactSha256",
    "dataPackFallbackArtifactSha256",
    "sourceSnapshotSetHash",
    "supportContactSetSha256",
    "releaseSequence",
  ];
  const expectedMetadata = {
    gitSha: identity.gitSha,
    storeReadyCandidate: "true",
    signingKeyType: "production-upload-key",
    packageId: "com.easysubway.app",
    versionName: String(identity.appVersionName),
    versionCode: String(identity.versionCode),
    aabSha256: identity.aabSha256,
    aabPayloadSha256: identity.aabPayloadSha256,
    supportContactSetSha256: identity.supportContactSetSha256,
  };
  const missingIdentity = requiredIdentityFields.filter((field) => !identity[field]);
  const invalidMetadata = Object.entries(expectedMetadata)
    .filter(([field, expected]) => String(metadata[field] ?? "") !== String(expected))
    .map(([field]) => field);
  const missingSigningIdentity = ["uploadKeySha256Fingerprint", "appSigningKeySha256Fingerprint"]
    .filter((field) => typeof metadata[field] !== "string" || metadata[field].trim().length === 0);
  if (
    !productionBindingRequested
    || !releaseDecision
    || missingIdentity.length > 0
    || invalidMetadata.length > 0
    || missingSigningIdentity.length > 0
  ) {
    fail(`pre-Play upload readiness failed: ${[
      ...missingIdentity.map((field) => `identity.${field}`),
      ...invalidMetadata.map((field) => `metadata.${field}`),
      ...missingSigningIdentity.map((field) => `metadata.${field}`),
      ...(!productionBindingRequested || !releaseDecision ? ["productionDataPackBinding"] : []),
    ].join(", ")}`);
  }
}

export function invalidFinalReasonCodes(reasonCodes, published) {
  if (!Array.isArray(reasonCodes) || new Set(reasonCodes).size !== reasonCodes.length) return true;
  const allowed = published ? SUCCESSFUL_FRESHNESS_REASON_CODES : new Set();
  return reasonCodes.some((reasonCode) => !allowed.has(reasonCode));
}
