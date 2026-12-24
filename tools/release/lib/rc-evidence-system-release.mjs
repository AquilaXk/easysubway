import path from "node:path";
import { isSemVer } from "./semver.mjs";
import {
  calculateGovernanceRevision,
  calculateProductIdentity,
  selectSystemReleaseDecision,
  validateGovernanceInventory,
  validateSystemReleaseManifest,
} from "../validate-system-release-manifest.mjs";
import {
  argFrom,
  fail,
  isDigits,
  outputDestination,
  readRequiredJson,
} from "./rc-evidence-common.mjs";

export function readSystemReleaseInputs({
  args,
  outputPath,
  repoRoot,
  resolvePath,
  trustedGovernanceExecutionPaths,
}) {
  const required = [
    ["mobile", "mobileComponentManifest", "mobile-component-manifest"],
    ["backend", "backendComponentManifest", "backend-component-manifest"],
    ["data", "dataComponentManifest", "data-component-manifest"],
    ["platform", "platformComponentManifest", "platform-component-manifest"],
  ];
  const components = Object.fromEntries(required.map(([slot, camelName, kebabName]) => {
    const rawPath = argFrom(args, camelName, kebabName);
    if (!rawPath) fail(`FINAL phase requires --${kebabName}`);
    return [slot, readRequiredJson(resolvePath(rawPath), `${slot} component manifest`)];
  }));
  const contractsPath = argFrom(args, "contractsIdentity", "contracts-identity");
  if (!contractsPath) fail("FINAL phase requires --contracts-identity");
  const contracts = readRequiredJson(resolvePath(contractsPath), "contracts identity");
  if (
    !contracts || typeof contracts !== "object" || Array.isArray(contracts)
    || Object.keys(contracts).length !== 2
    || !Object.hasOwn(contracts, "version") || !Object.hasOwn(contracts, "sha256")
    || !isSemVer(contracts.version) || !/^[a-f0-9]{64}$/.test(contracts.sha256)
  ) {
    fail("contracts identity must be exactly {version,sha256}");
  }
  const output = argFrom(args, "systemReleaseOutput", "system-release-output");
  if (!output) fail("FINAL phase requires --system-release-output");
  const systemReleaseOutputPath = resolvePath(output);
  const legacyOutput = outputDestination(outputPath, "--output");
  const systemOutput = outputDestination(systemReleaseOutputPath, "--system-release-output");
  if (legacyOutput.canonicalPath.toLowerCase() === systemOutput.canonicalPath.toLowerCase()) {
    fail("--system-release-output must differ from --output");
  }
  if (
    legacyOutput.existing?.isFile() && systemOutput.existing?.isFile()
    && legacyOutput.existing.dev === systemOutput.existing.dev
    && legacyOutput.existing.ino === systemOutput.existing.ino
  ) {
    fail("--system-release-output must not alias --output");
  }
  const productReleaseId = argFrom(args, "productReleaseId", "product-release-id");
  if (!productReleaseId) fail("FINAL phase requires --product-release-id");
  const schemas = Object.fromEntries([
    ["componentSchema", "component-manifest.schema.json"],
    ["systemSchema", "system-release-manifest.schema.json"],
    ["issueRefSchema", "issue-ref.schema.json"],
    ["governanceInventorySchema", "system-release-governance-inventory.schema.json"],
    ["governanceInventory", "system-release-governance-inventory.json"],
  ].map(([key, file]) => [key, readRequiredJson(path.join(repoRoot, "contracts/release", file), `release contract ${file}`)]));
  const governanceErrors = validateGovernanceInventory({
    governanceInventory: schemas.governanceInventory,
    governanceInventorySchema: schemas.governanceInventorySchema,
    repoRoot,
    trustedExecutionPaths: trustedGovernanceExecutionPaths,
  });
  if (governanceErrors.length > 0) fail(`closed release governance inventory is invalid: ${governanceErrors.join(", ")}`);
  return {
    components, contracts, outputPath: systemReleaseOutputPath, productReleaseId, schemas,
    trustedExecutionPaths: trustedGovernanceExecutionPaths,
  };
}

export function buildSystemReleaseManifest(legacyManifest, inputs, generatedAt) {
  assertComponentCandidateIdentity(inputs.components, legacyManifest.releaseCandidateIdentity);
  const issueRefs = [];
  for (const component of [inputs.components.mobile, inputs.components.backend, inputs.components.data, inputs.components.platform]) {
    for (const issueRef of component.issueRefs ?? []) if (!issueRefs.includes(issueRef)) issueRefs.push(issueRef);
  }
  const base = {
    schemaVersion: 4,
    productReleaseId: inputs.productReleaseId,
    phase: "FINAL",
    decision: "NO_GO",
    generatedAt,
    issueRefs,
    hubObservedRevision: {
      repository: "AquilaXk/easysubway",
      gitSha: legacyManifest.releaseCandidateIdentity.gitSha,
    },
    contracts: inputs.contracts,
    ...inputs.components,
  };
  const identified = {
    ...base,
    productIdentitySha256: calculateProductIdentity(base),
    governanceRevisionSha256: calculateGovernanceRevision(inputs.schemas.governanceInventory),
  };
  const manifest = {
    ...identified,
    decision: selectSystemReleaseDecision({
      legacyDecision: legacyManifest.decision,
      manifest: identified,
      ...inputs.schemas,
      trustedExecutionPaths: inputs.trustedExecutionPaths,
    }),
  };
  const errors = validateSystemReleaseManifest({
    manifest,
    ...inputs.schemas,
    trustedExecutionPaths: inputs.trustedExecutionPaths,
  });
  if (errors.length > 0) fail(`system release manifest validation failed: ${errors.join(", ")}`);
  return manifest;
}

export function assertComponentCandidateIdentity(components, candidate) {
  const comparisons = [
    ["mobile", "appVersionName", components.mobile?.artifactIdentity?.versionName],
    ["mobile", "versionCode", components.mobile?.artifactIdentity?.versionCode],
    ["mobile", "aabSha256", components.mobile?.artifactIdentity?.aabSha256],
    ["mobile", "bundledDataManifestSha256", components.mobile?.artifactIdentity?.bundledDataManifestSha256],
    ["backend", "backendImageDigest", components.backend?.artifactIdentity?.imageDigest],
    ["data", "dataPackManifestSha256", components.data?.artifactIdentity?.manifestSha256],
    ["data", "sourceSnapshotSetHash", components.data?.artifactIdentity?.sourceSnapshotSetHash],
    ["data", "releaseSequence", components.data?.artifactIdentity?.releaseSequence],
    ["platform", "backendImageDigest", components.platform?.artifactIdentity?.deployedImageDigest],
  ];
  const integerFields = new Set(["versionCode", "releaseSequence"]);
  for (const [component, field, value] of comparisons) {
    const candidateValue = candidate?.[field];
    const matches = integerFields.has(field)
      ? Number.isSafeInteger(value) && value >= 0 && normalizeCandidateIdentityInteger(candidateValue) === value
      : candidateValue === value;
    if (
      !candidate || typeof candidate !== "object" || Array.isArray(candidate)
      || !Object.hasOwn(candidate, field) || candidateValue === null || value === undefined || value === null || !matches
    ) {
      fail(`${component} component manifest drifts from candidate context`);
    }
  }
}

export function normalizeCandidateIdentityInteger(value) {
  if (typeof value === "string") {
    if (!isDigits(value) || (value !== "0" && value[0] === "0")) return null;
    value = Number(value);
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
