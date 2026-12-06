import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { validateCleanCheckoutReproducibilityScope as validateCleanCheckoutReproducibilityAuditInventory } from "../../repo/audit-clean-checkout-reproducibility.mjs";
import { validateExternalTerminalLocatorScope as validateExternalTerminalLocatorAuditInventory } from "../../repo/audit-external-terminal-locators.mjs";
import { validatePlanDocExecutionScope as validatePlanDocExecutionAuditInventory } from "../../repo/audit-plan-doc-execution.mjs";

export function validateReferenceAuditScope(scope, errors = [], path = "reference-audit-scope") {
  const expected = ["AquilaXk/easysubway"];
  const repositories = scope?.repositories;
  const actual = Array.isArray(repositories) ? repositories.map((entry) => entry?.repository) : [];
  if (scope?.schemaVersion !== 2) errors.push(`${path}: schemaVersion은 2여야 한다`);
  if (JSON.stringify(scope?.contentClassification?.knownBinaryExtensions) !== JSON.stringify([".gz", ".png"])
    || JSON.stringify(scope?.contentClassification?.bareReferenceExtensions) !== JSON.stringify([".json", ".md", ".yaml", ".yml"])) {
    errors.push(`${path}: contentClassification extension inventory는 exact여야 한다`);
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) errors.push(`${path}: repository inventory는 exact 단일 모노레포여야 한다`);
  for (const entry of Array.isArray(repositories) ? repositories : []) {
    for (const root of entry?.trackedDiscoveryRoots ?? []) {
      if (typeof root !== "string" || root === "" || root.startsWith("/") || root.startsWith("./") || root.includes("\\") || root.split("/").includes("..")) {
        errors.push(`${path}: ${entry?.repository} discovery root는 안전한 repository-relative path여야 한다`);
      }
    }
  }
  return errors;
}

export function validateReferenceAuditReportSchema(schema, errors = [], path = "reference-audit-report.schema") {
  const report = schema?.properties;
  const inputs = report?.inputs?.properties;
  const finding = report?.findings?.items;
  if (schema?.type !== "object" || schema?.additionalProperties !== false || !Array.isArray(schema?.required)) errors.push(`${path}: strict report object schema가 필요하다`);
  if (report?.schemaVersion?.const !== 2) errors.push(`${path}: schemaVersion 2 contract가 필요하다`);
  if (!Array.isArray(report?.observedAt?.type) && report?.observedAt?.format !== "date-time") errors.push(`${path}: observedAt canonical timestamp contract가 필요하다`);
  if (!Array.isArray(report?.inputs?.required) || !report.inputs.required.includes("sourceSha") || (inputs?.sourceSha?.pattern !== "^[0-9a-f]{40}$" && inputs?.sourceSha?.$ref !== "#/$defs/sha")) errors.push(`${path}: sourceSha input identity가 필요하다`);
  if (finding?.additionalProperties !== false || !["code", "referenceClass", "source", "target", "reason"].every((key) => finding?.required?.includes(key))) errors.push(`${path}: strict finding shape가 필요하다`);
  if (JSON.stringify(finding?.properties?.referenceClass?.enum) !== JSON.stringify(["ARTIFACT_IMMUTABLE_REFERENCE", "EXTERNAL_INPUT_PENDING_REFERENCE", "ISSUE_CURRENT_OWNER", "ISSUE_NONCLOSING_DEPENDENCY", "ISSUE_PARENT_OR_COORDINATOR", "ISSUE_TERMINAL_IMPLEMENTATION", "PATH_CANONICAL_CURRENT", "PATH_HISTORICAL_OR_SUPERSEDED", "PR_EVIDENCE_ONLY", "PR_IMPLEMENTATION"])) errors.push(`${path}: referenceClass exact enum schema가 필요하다`);
  for (const field of ["source", "target"]) {
    const property = finding?.properties?.[field];
    const variants = property?.oneOf;
    if (property?.$ref !== `#/$defs/${field}` && (!Array.isArray(variants) || variants.length < 2 || variants.some((variant) => variant.type !== "object" || variant.additionalProperties !== false))) errors.push(`${path}: ${field} strict object schema가 필요하다`);
  }
  for (const field of ["referenced", "latestEffective"]) {
    const branches = finding?.properties?.[field]?.oneOf;
    if (!Array.isArray(branches) || !branches.some((branch) => branch.type === "null")
      || !branches.some((branch) => branch.type === "object" && branch.additionalProperties === false)) errors.push(`${path}: ${field} strict nullable object schema가 필요하다`);
  }
  const expectedOwners = ["AquilaXk/easysubway", "AquilaXk/easysubway-backend", "AquilaXk/easysubway-data", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-platform", null];
  if (JSON.stringify(finding?.properties?.directOwner?.enum) !== JSON.stringify(expectedOwners)) errors.push(`${path}: directOwner enum schema가 필요하다`);
  if (JSON.stringify(finding?.properties?.consumerRoute?.enum) !== JSON.stringify(["PLAN-DOC", "PLAN-REPO", "PLAN-JOURNEY", null])) errors.push(`${path}: consumerRoute enum schema가 필요하다`);
  const selected = inputs?.repositories?.items?.properties?.selected?.items;
  if (!Array.isArray(selected?.required) || !selected.required.includes("contentClass")
    || JSON.stringify(selected?.properties?.contentClass?.enum) !== JSON.stringify(["AUDITABLE_TEXT", "NON_REFERENCE_BINARY"])) errors.push(`${path}: selected contentClass schema가 필요하다`);
  return errors;
}

export function validatePublicSensitivityAuditScope(scope, errors = [], path = "public-sensitivity-audit-scope") {
  const repositories = ["AquilaXk/easysubway"];
  const surfaces = ["REPOSITORY_SECURITY_RECEIPT", "ISSUE_TITLE", "ISSUE_BODY", "ISSUE_COMMENT", "PR_TITLE", "PR_BODY", "PR_COMMENT", "PR_REVIEW_BODY", "PR_REVIEW_COMMENT", "COMMIT_COMMENT", "RELEASE_METADATA", "PUBLIC_ARTIFACT"];
  const detectors = ["PRIVATE_KEY_BLOCK", "KNOWN_TOKEN_FORMAT", "AUTHORIZATION_VALUE", "SIGNED_URL_QUERY", "PRIVATE_ABSOLUTE_PATH", "RAW_PROVIDER_PAYLOAD", "RAW_USER_PAYLOAD"];
  if (scope?.schemaVersion !== 1) errors.push(`${path}: schemaVersion은 1이어야 한다`);
  if (JSON.stringify(scope?.repositories?.map(({ repository }) => repository)) !== JSON.stringify(repositories)) errors.push(`${path}: repository inventory는 exact 단일 모노레포여야 한다`);
  if (JSON.stringify(scope?.surfaces) !== JSON.stringify(surfaces)) errors.push(`${path}: surface inventory는 exact여야 한다`);
  if (JSON.stringify(scope?.detectors) !== JSON.stringify(detectors)) errors.push(`${path}: detector inventory는 exact여야 한다`);
  const expectedDispositionKeys = JSON.stringify(["detectorId", "expiresAt", "locationFingerprint", "owner", "reason", "verifiedAt"]);
  let previous = "";
  for (const disposition of scope?.falsePositiveDispositions ?? []) {
    if (JSON.stringify(Object.keys(disposition ?? {}).sort(codepointCompare)) !== expectedDispositionKeys) errors.push(`${path}: falsePositiveDisposition shape는 exact여야 한다`);
    const identity = `${disposition?.locationFingerprint}\u0000${disposition?.detectorId}`;
    if (identity <= previous) errors.push(`${path}: falsePositiveDisposition은 codepoint sorted-unique여야 한다`);
    previous = identity;
    const verifiedAt = Date.parse(disposition?.verifiedAt); const expiresAt = Date.parse(disposition?.expiresAt);
    if (!Number.isFinite(verifiedAt) || !Number.isFinite(expiresAt) || verifiedAt >= expiresAt) errors.push(`${path}: falsePositiveDisposition current revalidation/expiry가 필요하다`);
  }
  return errors;
}

export function validatePublicSensitivityOwnerReceiptSchema(schema, errors = [], path = "public-sensitivity-owner-receipt.schema") {
  const required = ["schemaVersion", "repository", "gitSha", "observedAt", "secretScanningEnabled", "pushProtectionEnabled", "reachableRefAuditComplete", "alertEnumerationComplete", "locationEnumerationComplete", "openAlertCount", "unresolvedAlertCount", "detectorPolicyVersion", "evidenceLocator", "publicArtifactEnumerationComplete", "publicArtifacts"];
  if (schema?.type !== "object" || schema?.additionalProperties !== false || JSON.stringify(schema?.required) !== JSON.stringify(required)) errors.push(`${path}: strict owner receipt top-level schema가 필요하다`);
  const artifact = schema?.properties?.publicArtifacts?.items;
  const artifactRequired = ["artifactId", "artifactName", "workflowPath", "runId", "archiveDigest", "createdAt", "expiresAt", "detectorPolicyVersion", "scanStatus", "scanReceiptLocator"];
  if (artifact?.additionalProperties !== false || JSON.stringify(artifact?.required) !== JSON.stringify(artifactRequired) || JSON.stringify(artifact?.properties?.scanStatus?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"])) errors.push(`${path}: corrected publicArtifacts exact schema가 필요하다`);
  if (schema?.properties?.openAlertCount?.type !== "integer" || schema?.properties?.unresolvedAlertCount?.type !== "integer" || schema?.properties?.publicArtifacts?.uniqueItems !== true) errors.push(`${path}: receipt count와 artifact uniqueness 계약이 필요하다`);
  if (artifact?.properties?.artifactId?.pattern !== "^[0-9]+$" || artifact?.properties?.runId?.pattern !== "^[0-9]+$" || artifact?.properties?.createdAt?.format !== "date-time" || !artifact?.properties?.workflowPath?.pattern?.includes("github/workflows") || !artifact?.properties?.scanReceiptLocator?.pattern?.includes("actions/runs")) errors.push(`${path}: artifact identity/locator closed grammar가 필요하다`);
  return errors;
}

export function validatePublicSensitivityAuditReportSchema(schema, errors = [], path = "public-sensitivity-audit-report.schema") {
  const repositories = ["AquilaXk/easysubway"];
  const surfaces = ["REPOSITORY_SECURITY_RECEIPT", "ISSUE_TITLE", "ISSUE_BODY", "ISSUE_COMMENT", "PR_TITLE", "PR_BODY", "PR_COMMENT", "PR_REVIEW_BODY", "PR_REVIEW_COMMENT", "COMMIT_COMMENT", "RELEASE_METADATA", "PUBLIC_ARTIFACT"];
  const detectors = ["PRIVATE_KEY_BLOCK", "KNOWN_TOKEN_FORMAT", "AUTHORIZATION_VALUE", "SIGNED_URL_QUERY", "PRIVATE_ABSOLUTE_PATH", "RAW_PROVIDER_PAYLOAD", "RAW_USER_PAYLOAD"];
  const report = schema?.properties;
  const required = ["schemaVersion", "status", "observedAt", "inputs", "summary", "findings", "incomplete"];
  if (schema?.type !== "object" || schema?.additionalProperties !== false || JSON.stringify(schema?.required) !== JSON.stringify(required)) errors.push(`${path}: strict public sensitivity report schema가 필요하다`);
  if (report?.schemaVersion?.const !== 1 || JSON.stringify(report?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"])) errors.push(`${path}: report status contract가 필요하다`);
  const finding = report?.findings?.items;
  if (finding?.additionalProperties !== false || JSON.stringify(finding?.required) !== JSON.stringify(["code", "detectorId", "repository", "surface", "immutableSourceIdentity", "locationFingerprint"]) || finding?.properties?.code?.const !== "SENSITIVE_RAW_EVIDENCE") errors.push(`${path}: sanitized finding schema가 필요하다`);
  const incomplete = report?.incomplete?.items;
  if (incomplete?.additionalProperties !== false || JSON.stringify(incomplete?.required) !== JSON.stringify(["stage", "code", "affectedIdentity"])) errors.push(`${path}: incomplete shape가 필요하다`);
  const repositoryList = report?.inputs?.properties?.repositories;
  if (repositoryList?.minItems !== 1 || repositoryList?.maxItems !== 1 || repositoryList?.uniqueItems !== true || JSON.stringify(repositoryList?.items?.properties?.repository?.enum) !== JSON.stringify(repositories)) errors.push(`${path}: exact single-repository schema가 필요하다`);
  if (report?.findings?.uniqueItems !== true || report?.incomplete?.uniqueItems !== true || JSON.stringify(finding?.properties?.detectorId?.enum) !== JSON.stringify(detectors) || JSON.stringify(finding?.properties?.repository?.enum) !== JSON.stringify(repositories) || JSON.stringify(finding?.properties?.surface?.enum) !== JSON.stringify(surfaces)) errors.push(`${path}: finding enum/uniqueness schema가 필요하다`);
  if (!["scannedSurfaces", "scannedArtifacts", "detectors", "findings", "incomplete"].every((key) => report?.summary?.properties?.[key]?.type === "integer")) errors.push(`${path}: integer summary schema가 필요하다`);
  const parity = schema?.oneOf;
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.status?.const !== "COMPLETE" || parity[0]?.properties?.incomplete?.maxItems !== 0 || parity[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || parity[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: status/incomplete oneOf parity가 필요하다`);
  const inputRequired = repositoryList?.items?.required;
  if (!Array.isArray(inputRequired) || !inputRequired.includes("artifactBeginWatermark") || !inputRequired.includes("artifactEndWatermark") || repositoryList?.items?.properties?.artifactBeginWatermark?.pattern !== "^[0-9a-f]{64}$" || repositoryList?.items?.properties?.artifactEndWatermark?.pattern !== "^[0-9a-f]{64}$") errors.push(`${path}: artifact snapshot watermark input이 필요하다`);
  return errors;
}

export function validatePlanDocExecutionAuditScope(scope, errors = [], path = "plan-doc-execution-audit-scope") {
  const repositories = ["AquilaXk/easysubway", "AquilaXk/easysubway-backend", "AquilaXk/easysubway-data", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-platform"];
  if (scope?.schemaVersion !== 2 || scope?.planOwner !== "PLAN-DOC" || scope?.self?.repository !== "AquilaXk/easysubway" || scope?.self?.issueNumber !== 2967 || scope?.self?.planOwner !== "PLAN-DOC" || JSON.stringify(scope?.repositories) !== JSON.stringify(repositories)) errors.push(`${path}: exact federated PLAN-DOC self binding이 필요하다`);
  const records = scope?.historical;
  if (!Array.isArray(records) || records.length !== 122 || new Set(records.map((record) => `${record?.repository}:${record?.prNumber}`)).size !== 122 || new Set(records.map((record) => `${record?.repository}:${record?.mergeSha}`)).size !== 122 || records.some((record) => record?.planOwner !== "PLAN-DOC" || !Array.isArray(record?.allowedChangedFiles))) errors.push(`${path}: exact federated historical PLAN-DOC inventory가 필요하다`);
  errors.push(...validatePlanDocExecutionAuditInventory(scope).map((error) => `${path}: ${error}`));
  return errors;
}

export function validatePlanDocExecutionAuditReportSchema(schema, errors = [], path = "plan-doc-execution-audit-report.schema") {
  const report = schema?.properties;
  const record = report?.records?.items;
  const finding = report?.findings?.items;
  const incomplete = report?.incomplete?.items;
  const inputRepositories = report?.inputs?.properties?.repositories;
  if (schema?.type !== "object" || schema?.additionalProperties !== false || JSON.stringify(schema?.required) !== JSON.stringify(["schemaVersion", "status", "observedAt", "inputs", "summary", "records", "findings", "incomplete"])) errors.push(`${path}: strict report schema가 필요하다`);
  const repositories = ["AquilaXk/easysubway", "AquilaXk/easysubway-backend", "AquilaXk/easysubway-data", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-platform"];
  if (report?.schemaVersion?.const !== 2 || JSON.stringify(report?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"]) || report?.inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || report?.inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || inputRepositories?.type !== "array" || inputRepositories?.minItems !== 5 || inputRepositories?.maxItems !== 5 || inputRepositories?.uniqueItems !== true || JSON.stringify(inputRepositories?.items?.enum) !== JSON.stringify(repositories)) errors.push(`${path}: federated source/repository status contract가 필요하다`);
  if (JSON.stringify(record?.properties?.repository?.enum) !== JSON.stringify(repositories) || record?.properties?.mergeSha?.pattern !== "^[0-9a-f]{40}$" || record?.properties?.changedFiles?.uniqueItems !== true) errors.push(`${path}: strict federated execution record contract가 필요하다`);
  if (record?.additionalProperties !== false || finding?.additionalProperties !== false || incomplete?.additionalProperties !== false || report?.findings?.uniqueItems !== true || report?.incomplete?.uniqueItems !== true) errors.push(`${path}: strict finding/incomplete records가 필요하다`);
  if (JSON.stringify(record?.required) !== JSON.stringify(["kind", "repository", "issueNumber", "prNumber", "mergeSha", "changedFiles"]) || JSON.stringify(finding?.required) !== JSON.stringify(["code", "identity"]) || JSON.stringify(incomplete?.required) !== JSON.stringify(["stage", "code", "affectedIdentity"])) errors.push(`${path}: records/findings/incomplete exact required lists가 필요하다`);
  const parity = schema?.oneOf;
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.status?.const !== "COMPLETE" || parity[0]?.properties?.incomplete?.maxItems !== 0 || parity[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || parity[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: incomplete fail-closed parity가 필요하다`);
  return errors;
}

export function validateDocumentationInventoryAuditReportSchema(schema, errors = [], path = "documentation-inventory-audit-report.schema") {
  const repositories = ["AquilaXk/easysubway"];
  const dods = ["D01", "D02", "D03", "D04", "D05"];
  const p = schema?.properties;
  const strictObject = (value, required) => value?.type === "object" && value?.additionalProperties === false && JSON.stringify(value?.required) === JSON.stringify(required);
  const inputRequired = ["sourceSha", "scopeSha256", "stateBeginSha256", "stateEndSha256"];
  const summaryRequired = ["pending", "ready", "activeResources", "findings", "incomplete"];
  const repositoryRequired = ["repository", "headSha", "state", "fragmentStatus", "fragmentBlobSha", "resourceCount", "activeResourceCount"];
  if (!strictObject(schema, ["schemaVersion", "status", "observedAt", "inputs", "summary", "repositories", "dods", "findings", "incomplete"]) || p?.schemaVersion?.const !== 1 || JSON.stringify(p?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"])) errors.push(`${path}: strict report root가 필요하다`);
  if (!strictObject(p?.inputs, inputRequired) || p?.inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || p?.inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || !["stateBeginSha256", "stateEndSha256"].every((key) => JSON.stringify(p?.inputs?.properties?.[key]?.type) === JSON.stringify(["string", "null"]) && p.inputs.properties[key]?.pattern === "^[0-9a-f]{64}$")) errors.push(`${path}: immutable input watermark schema가 필요하다`);
  if (!strictObject(p?.summary, summaryRequired) || !summaryRequired.every((key) => p?.summary?.properties?.[key]?.type === "integer" && p.summary.properties[key]?.minimum === 0)) errors.push(`${path}: strict summary schema가 필요하다`);
  const repository = p?.repositories?.items;
  if (p?.repositories?.type !== "array" || p?.repositories?.minItems !== 1 || p?.repositories?.maxItems !== 1 || p?.repositories?.uniqueItems !== true || !strictObject(repository, repositoryRequired) || JSON.stringify(repository?.properties?.repository?.enum) !== JSON.stringify(repositories) || JSON.stringify(repository?.properties?.state?.enum) !== JSON.stringify(["PENDING", "READY", "UNAVAILABLE"]) || !["resourceCount", "activeResourceCount"].every((key) => repository?.properties?.[key]?.type === "integer" && repository.properties[key]?.minimum === 0)) errors.push(`${path}: strict single-repository result schema가 필요하다`);
  const dod = p?.dods?.items;
  if (p?.dods?.minItems !== 5 || p?.dods?.maxItems !== 5 || p?.dods?.uniqueItems !== true || !strictObject(dod, ["id", "status", "findings"]) || JSON.stringify(dod?.properties?.id?.enum) !== JSON.stringify(dods) || JSON.stringify(dod?.properties?.status?.enum) !== JSON.stringify(["PENDING", "PROVEN", "CONTRADICTED", "INCOMPLETE"])) errors.push(`${path}: strict D01-D05 result schema가 필요하다`);
  if (p?.findings?.uniqueItems !== true || !strictObject(p?.findings?.items, ["dod", "code", "identity"]) || p?.incomplete?.uniqueItems !== true || !strictObject(p?.incomplete?.items, ["stage", "code", "affectedIdentity"])) errors.push(`${path}: strict finding/incomplete schema가 필요하다`);
  const parity = schema?.oneOf;
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.status?.const !== "COMPLETE" || parity[0]?.properties?.inputs?.properties?.stateBeginSha256?.type !== "string" || parity[0]?.properties?.inputs?.properties?.stateEndSha256?.type !== "string" || parity[0]?.properties?.incomplete?.maxItems !== 0 || parity[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || parity[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: fail-closed status parity가 필요하다`);
  return errors;
}

export function validateExternalTerminalLocatorAuditScope(scope, errors = [], path = "external-terminal-locator-audit-scope") {
  errors.push(...validateExternalTerminalLocatorAuditInventory(scope).map((error) => `${path}: ${error}`));
  return errors;
}

function strictExternalTerminalLocator(locator) {
  const [nil, git, oci, artifact] = locator?.oneOf ?? [];
  const exact = (value, required) => value?.type === "object" && value?.additionalProperties === false && JSON.stringify(value?.required) === JSON.stringify(required);
  return nil?.type === "null"
    && exact(git, ["kind", "repository", "commitSha", "path", "blobSha"])
    && git?.properties?.kind?.const === "GIT_BLOB" && JSON.stringify(git?.properties?.repository?.enum) === JSON.stringify(["AquilaXk/easysubway", "AquilaXk/easysubway-platform", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-data"]) && git?.properties?.commitSha?.pattern === "^[0-9a-f]{40}$" && git?.properties?.path?.pattern === "^(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])[A-Za-z0-9][A-Za-z0-9._/-]*$" && git?.properties?.blobSha?.pattern === "^[0-9a-f]{40}$"
    && exact(oci, ["kind", "registry", "repositoryPath", "digest"])
    && oci?.properties?.kind?.const === "OCI_DIGEST" && oci?.properties?.registry?.const === "ghcr.io" && oci?.properties?.repositoryPath?.pattern === "^[a-z0-9][a-z0-9._-]*(?:/[a-z0-9][a-z0-9._-]*)*$" && oci?.properties?.digest?.pattern === "^sha256:[0-9a-f]{64}$"
    && exact(artifact, ["kind", "repository", "runId", "artifactId", "artifactName", "archiveDigest", "workflowPath", "headSha", "createdAt", "expiresAt"])
    && artifact?.properties?.kind?.const === "ACTIONS_ARTIFACT" && JSON.stringify(artifact?.properties?.repository?.enum) === JSON.stringify(["AquilaXk/easysubway", "AquilaXk/easysubway-platform", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-data"]) && artifact?.properties?.runId?.type === "integer" && artifact?.properties?.runId?.minimum === 1 && artifact?.properties?.artifactId?.type === "integer" && artifact?.properties?.artifactId?.minimum === 1 && artifact?.properties?.artifactName?.type === "string" && artifact?.properties?.artifactName?.minLength === 1 && artifact?.properties?.archiveDigest?.pattern === "^sha256:[0-9a-f]{64}$" && artifact?.properties?.workflowPath?.pattern === "^(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])\\.github/workflows/[A-Za-z0-9][A-Za-z0-9._/-]*\\.ya?ml$" && artifact?.properties?.headSha?.pattern === "^[0-9a-f]{40}$" && artifact?.properties?.createdAt?.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$" && artifact?.properties?.expiresAt?.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$";
}

export function validateExternalTerminalLocatorAuditReportSchema(schema, errors = [], path = "external-terminal-locator-audit-report.schema") {
  const p = schema?.properties;
  const strictObject = (value, required) => value?.type === "object" && value?.additionalProperties === false && JSON.stringify(value?.required) === JSON.stringify(required);
  if (schema?.type !== "object" || schema?.additionalProperties !== false || JSON.stringify(schema?.required) !== JSON.stringify(["schemaVersion", "status", "observedAt", "inputs", "summary", "slots", "findings", "incomplete"])) errors.push(`${path}: strict report schema가 필요하다`);
  if (p?.schemaVersion?.const !== 1 || JSON.stringify(p?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"]) || JSON.stringify(p?.inputs?.required) !== JSON.stringify(["sourceSha", "scopeSha256", "stateBeginSha256", "stateEndSha256"]) || p?.inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || p?.inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || !["stateBeginSha256", "stateEndSha256"].every((key) => JSON.stringify(p?.inputs?.properties?.[key]?.type) === JSON.stringify(["string", "null"]) && p.inputs.properties[key]?.pattern === "^[0-9a-f]{64}$")) errors.push(`${path}: source/status contract가 필요하다`);
  const slot = p?.slots?.items; const locator = slot?.properties?.terminalLocator;
  if (p?.slots?.minItems !== 8 || p?.slots?.maxItems !== 8 || JSON.stringify(p?.summary?.required) !== JSON.stringify(["pending", "ready", "findings", "incomplete"]) || JSON.stringify(slot?.required) !== JSON.stringify(["ownerRepository", "ownerIssue", "accountablePlan", "state", "terminalLocator", "issueState"]) || JSON.stringify(slot?.properties?.issueState?.enum) !== JSON.stringify(["OPEN", "CLOSED", "UNAVAILABLE"]) || !Array.isArray(locator?.oneOf) || locator.oneOf.length !== 4 || locator.oneOf[0]?.type !== "null" || locator.oneOf[1]?.properties?.path?.pattern !== "^(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])[A-Za-z0-9][A-Za-z0-9._/-]*$" || locator.oneOf[2]?.properties?.repositoryPath?.pattern !== "^[a-z0-9][a-z0-9._-]*(?:/[a-z0-9][a-z0-9._-]*)*$" || locator.oneOf[3]?.properties?.workflowPath?.pattern !== "^(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])\\.github/workflows/[A-Za-z0-9][A-Za-z0-9._/-]*\\.ya?ml$" || locator.oneOf[3]?.properties?.createdAt?.pattern !== "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$" || locator.oneOf[3]?.properties?.expiresAt?.pattern !== "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$" || p?.findings?.uniqueItems !== true || p?.incomplete?.uniqueItems !== true || p?.findings?.items?.additionalProperties !== false || p?.incomplete?.items?.additionalProperties !== false) errors.push(`${path}: exact slot and sanitized result contract가 필요하다`);
  const parity = schema?.oneOf;
  const inputs = p?.inputs; const summary = p?.summary;
  if (!strictObject(inputs, ["sourceSha", "scopeSha256", "stateBeginSha256", "stateEndSha256"]) || inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || !["stateBeginSha256", "stateEndSha256"].every((key) => JSON.stringify(inputs?.properties?.[key]?.type) === JSON.stringify(["string", "null"]) && inputs?.properties?.[key]?.pattern === "^[0-9a-f]{64}$") || !strictObject(summary, ["pending", "ready", "findings", "incomplete"]) || !["pending", "ready", "findings", "incomplete"].every((key) => summary?.properties?.[key]?.type === "integer" && summary?.properties?.[key]?.minimum === 0)) errors.push(`${path}: strict inputs/summary schema가 필요하다`);
  if (p?.slots?.type !== "array" || p?.slots?.minItems !== 8 || p?.slots?.maxItems !== 8 || slot?.type !== "object" || slot?.additionalProperties !== false || !Array.isArray(slot?.required)) errors.push(`${path}: strict eight-slot array schema가 필요하다`);
  if (slot?.additionalProperties !== false || JSON.stringify(slot?.properties?.ownerRepository?.enum) !== JSON.stringify(["AquilaXk/easysubway", "AquilaXk/easysubway-platform", "AquilaXk/easysubway-mobile", "AquilaXk/easysubway-data"]) || slot?.properties?.ownerIssue?.type !== "integer" || slot?.properties?.ownerIssue?.minimum !== 1 || JSON.stringify(slot?.properties?.accountablePlan?.enum) !== JSON.stringify(["PLAN-REPO", "PLAN-JOURNEY"]) || JSON.stringify(slot?.properties?.state?.enum) !== JSON.stringify(["PENDING", "READY"]) || !strictExternalTerminalLocator(locator)) errors.push(`${path}: exact eight-slot locator schema가 필요하다`);
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.status?.const !== "COMPLETE" || parity[0]?.properties?.inputs?.properties?.stateBeginSha256?.type !== "string" || parity[0]?.properties?.inputs?.properties?.stateEndSha256?.type !== "string" || parity[0]?.properties?.incomplete?.maxItems !== 0 || parity[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || parity[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: incomplete fail-closed parity가 필요하다`);
  return errors;
}

const REPRODUCIBILITY_REPOSITORIES = ["AquilaXk/easysubway"];
const REPRODUCIBILITY_PHASES = ["SETUP", "BUILD", "TEST", "DEBUG"];
const REPRODUCIBILITY_TOP_REQUIRED = ["schemaVersion", "repository", "variants"];
const REPRODUCIBILITY_VARIANT_REQUIRED = ["variantId", "runnerImage", "toolchainDigest", "phases"];
const REPRODUCIBILITY_PHASE_REQUIRED = ["phase", "entrypoint", "arguments", "workingDirectory", "requiredEnvironment", "networkPolicy", "timeoutSeconds", "expectedExitCode"];
const REPRODUCIBILITY_RESULT_REQUIRED = ["phase", "commandSha256", "startedAt", "completedAt", "exitCode", "timedOut", "unexpectedProcessCount"];
const REPRODUCIBILITY_PATH_PATTERN = "^(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])[A-Za-z0-9][A-Za-z0-9._/-]*$";
const REPRODUCIBILITY_WORKFLOW_PATTERN = "^\\.github/workflows/[A-Za-z0-9][A-Za-z0-9._-]*\\.ya?ml$";
const REPRODUCIBILITY_ARTIFACT_PREFIX_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._-]{0,86}-$";
const strictSchemaObject = (value, required) => value?.type === "object" && value?.additionalProperties === false && JSON.stringify(value?.required) === JSON.stringify(required);

function strictReproducibilityGitLocator(schema) {
  const [nil, locator] = schema?.oneOf ?? [];
  return nil?.type === "null" && strictSchemaObject(locator, ["kind", "repository", "commitSha", "path", "blobSha"])
    && locator?.properties?.kind?.const === "GIT_BLOB" && JSON.stringify(locator?.properties?.repository?.enum) === JSON.stringify(REPRODUCIBILITY_REPOSITORIES)
    && locator?.properties?.commitSha?.pattern === "^[0-9a-f]{40}$" && locator?.properties?.path?.pattern === REPRODUCIBILITY_PATH_PATTERN && locator?.properties?.blobSha?.pattern === "^[0-9a-f]{40}$";
}

function strictReproducibilityArtifactLocator(schema) {
  const [nil, locator] = schema?.oneOf ?? [];
  return nil?.type === "null" && strictSchemaObject(locator, ["kind", "repository", "runId", "artifactId", "artifactName", "archiveDigest", "workflowPath", "headSha", "createdAt", "expiresAt"])
    && locator?.properties?.kind?.const === "ACTIONS_ARTIFACT" && JSON.stringify(locator?.properties?.repository?.enum) === JSON.stringify(REPRODUCIBILITY_REPOSITORIES)
    && locator?.properties?.runId?.type === "integer" && locator?.properties?.runId?.minimum === 1 && locator?.properties?.artifactId?.type === "integer" && locator?.properties?.artifactId?.minimum === 1
    && locator?.properties?.artifactName?.pattern === "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" && locator?.properties?.archiveDigest?.pattern === "^sha256:[0-9a-f]{64}$"
    && locator?.properties?.workflowPath?.pattern === REPRODUCIBILITY_WORKFLOW_PATTERN && locator?.properties?.headSha?.pattern === "^[0-9a-f]{40}$"
    && locator?.properties?.createdAt?.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$" && locator?.properties?.expiresAt?.pattern === "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{3})?Z$";
}

function strictReproducibilityEvidenceSource(schema) {
  if (!Array.isArray(schema?.oneOf) || schema.oneOf.length !== 2) return false;
  const [nil, source] = schema?.oneOf ?? [];
  return nil?.type === "null" && strictSchemaObject(source, ["contractPath", "workflowPath", "artifactNamePrefix"])
    && source?.properties?.contractPath?.type === "string" && source?.properties?.contractPath?.pattern === REPRODUCIBILITY_PATH_PATTERN
    && source?.properties?.workflowPath?.type === "string" && source?.properties?.workflowPath?.pattern === REPRODUCIBILITY_WORKFLOW_PATTERN
    && source?.properties?.artifactNamePrefix?.type === "string" && source?.properties?.artifactNamePrefix?.pattern === REPRODUCIBILITY_ARTIFACT_PREFIX_PATTERN;
}

export function validateCleanCheckoutReproducibilityAuditScope(scope, errors = [], path = "clean-checkout-reproducibility-audit-scope") {
  errors.push(...validateCleanCheckoutReproducibilityAuditInventory(scope).map((error) => `${path}: ${error}`));
  return errors;
}

export function validateCleanCheckoutReproducibilityAuditScopeSchema(schema, errors = [], path = "clean-checkout-reproducibility-audit-scope.schema") {
  const p = schema?.properties; const slot = p?.slots?.items;
  if (!strictSchemaObject(schema, ["schemaVersion", "slots"]) || p?.schemaVersion?.const !== 2 || p?.slots?.type !== "array" || p?.slots?.minItems !== 1 || p?.slots?.maxItems !== 1 || !strictSchemaObject(slot, ["repository", "state", "ownerIssue", "evidenceSource"])) errors.push(`${path}: strict single-slot scope schema가 필요하다`);
  if (JSON.stringify(slot?.properties?.repository?.enum) !== JSON.stringify(REPRODUCIBILITY_REPOSITORIES) || JSON.stringify(slot?.properties?.state?.enum) !== JSON.stringify(["PENDING", "READY"]) || JSON.stringify(slot?.properties?.ownerIssue?.type) !== JSON.stringify(["integer", "null"]) || slot?.properties?.ownerIssue?.minimum !== 1 || !strictReproducibilityEvidenceSource(slot?.properties?.evidenceSource)) errors.push(`${path}: exact PENDING/READY evidence source schema가 필요하다`);
  const parity = slot?.oneOf;
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.state?.const !== "PENDING" || parity[0]?.properties?.ownerIssue?.type !== "null" || parity[0]?.properties?.evidenceSource?.type !== "null" || parity[1]?.properties?.state?.const !== "READY" || parity[1]?.properties?.ownerIssue?.type !== "integer" || parity[1]?.properties?.evidenceSource?.type !== "object") errors.push(`${path}: state/null parity가 필요하다`);
  return errors;
}

export function validateCleanCheckoutReproducibilityOwnerContractSchema(schema, errors = [], path = "clean-checkout-reproducibility-owner-contract.schema") {
  const p = schema?.properties; const variant = p?.variants?.items; const phase = variant?.properties?.phases?.items;
  if (!strictSchemaObject(schema, REPRODUCIBILITY_TOP_REQUIRED) || Object.keys(p ?? {}).length !== REPRODUCIBILITY_TOP_REQUIRED.length || !REPRODUCIBILITY_TOP_REQUIRED.every((key) => Object.hasOwn(p ?? {}, key)) || p?.schemaVersion?.const !== 1 || JSON.stringify(p?.repository?.enum) !== JSON.stringify(REPRODUCIBILITY_REPOSITORIES) || p?.variants?.type !== "array" || p?.variants?.minItems !== 1 || p?.variants?.maxItems !== 16) errors.push(`${path}: strict owner contract root가 필요하다`);
  if (!strictSchemaObject(variant, REPRODUCIBILITY_VARIANT_REQUIRED) || variant?.properties?.variantId?.pattern !== "^[a-z0-9][a-z0-9._-]{0,63}$" || variant?.properties?.runnerImage?.pattern !== "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" || variant?.properties?.toolchainDigest?.pattern !== "^[0-9a-f]{64}$" || variant?.properties?.phases?.minItems !== 4 || variant?.properties?.phases?.maxItems !== 4) errors.push(`${path}: strict variant schema가 필요하다`);
  if (!strictSchemaObject(phase, REPRODUCIBILITY_PHASE_REQUIRED) || JSON.stringify(phase?.properties?.phase?.enum) !== JSON.stringify(REPRODUCIBILITY_PHASES) || phase?.properties?.entrypoint?.pattern !== REPRODUCIBILITY_PATH_PATTERN || phase?.properties?.arguments?.maxItems !== 32 || phase?.properties?.arguments?.items?.pattern !== "^(?!.*[?#])(?!.*(?:^|/)\\.\\.(?:/|$))[A-Za-z0-9._/@:+-]{1,256}$" || phase?.properties?.workingDirectory?.pattern !== "^(?:\\.|(?!/)(?!.*(?:^|/)\\.{1,2}(?:/|$))(?!.*[?#])[A-Za-z0-9][A-Za-z0-9._/-]*)$" || phase?.properties?.requiredEnvironment?.maxItems !== 32 || phase?.properties?.requiredEnvironment?.items?.pattern !== "^[A-Z][A-Z0-9_]{0,127}$" || JSON.stringify(phase?.properties?.networkPolicy?.enum) !== JSON.stringify(["NONE", "DEPENDENCY_FETCH", "LOCAL_ONLY"]) || phase?.properties?.timeoutSeconds?.minimum !== 1 || phase?.properties?.timeoutSeconds?.maximum !== 3600 || phase?.properties?.expectedExitCode?.const !== 0) errors.push(`${path}: strict four-phase command schema가 필요하다`);
  return errors;
}

export function validateCleanCheckoutReproducibilityOwnerReceiptSchema(schema, errors = [], path = "clean-checkout-reproducibility-owner-receipt.schema") {
  const p = schema?.properties; const checkout = p?.cleanCheckout; const variant = p?.variants?.items; const result = variant?.properties?.phases?.items;
  const rootRequired = ["schemaVersion", "repository", "sourceSha", "contractSha256", "observedAt", "cleanCheckout", "variants"];
  if (!strictSchemaObject(schema, rootRequired) || p?.schemaVersion?.const !== 1 || JSON.stringify(p?.repository?.enum) !== JSON.stringify(REPRODUCIBILITY_REPOSITORIES) || p?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || p?.contractSha256?.pattern !== "^[0-9a-f]{64}$" || p?.observedAt?.pattern !== "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$") errors.push(`${path}: strict owner receipt root가 필요하다`);
  if (!strictSchemaObject(checkout, ["repository", "sourceSha", "initialTrackedDiffCount", "initialUntrackedCount"]) || JSON.stringify(checkout?.properties?.repository?.enum) !== JSON.stringify(REPRODUCIBILITY_REPOSITORIES) || checkout?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || !["initialTrackedDiffCount", "initialUntrackedCount"].every((key) => checkout?.properties?.[key]?.type === "integer" && checkout?.properties?.[key]?.minimum === 0)) errors.push(`${path}: clean checkout identity가 필요하다`);
  if (p?.variants?.minItems !== 1 || p?.variants?.maxItems !== 16 || !strictSchemaObject(variant, REPRODUCIBILITY_VARIANT_REQUIRED) || variant?.properties?.variantId?.pattern !== "^[a-z0-9][a-z0-9._-]{0,63}$" || variant?.properties?.runnerImage?.pattern !== "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$" || variant?.properties?.toolchainDigest?.pattern !== "^[0-9a-f]{64}$" || variant?.properties?.phases?.minItems !== 4 || variant?.properties?.phases?.maxItems !== 4 || !strictSchemaObject(result, REPRODUCIBILITY_RESULT_REQUIRED) || JSON.stringify(result?.properties?.phase?.enum) !== JSON.stringify(REPRODUCIBILITY_PHASES) || result?.properties?.commandSha256?.pattern !== "^[0-9a-f]{64}$" || result?.properties?.startedAt?.pattern !== "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" || result?.properties?.completedAt?.pattern !== "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" || result?.properties?.exitCode?.type !== "integer" || result?.properties?.timedOut?.type !== "boolean" || result?.properties?.unexpectedProcessCount?.type !== "integer" || result?.properties?.unexpectedProcessCount?.minimum !== 0) errors.push(`${path}: strict result matrix가 필요하다`);
  return errors;
}

export function validateCleanCheckoutReproducibilityAuditReportSchema(schema, errors = [], path = "clean-checkout-reproducibility-audit-report.schema") {
  const p = schema?.properties; const inputs = p?.inputs; const summary = p?.summary; const slot = p?.slots?.items;
  if (!strictSchemaObject(schema, ["schemaVersion", "status", "observedAt", "inputs", "summary", "slots", "findings", "incomplete"]) || p?.schemaVersion?.const !== 2 || JSON.stringify(p?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"])) errors.push(`${path}: strict report root가 필요하다`);
  if (!strictSchemaObject(inputs, ["sourceSha", "scopeSha256", "stateBeginSha256", "stateEndSha256"]) || inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || !["stateBeginSha256", "stateEndSha256"].every((key) => JSON.stringify(inputs?.properties?.[key]?.type) === JSON.stringify(["string", "null"]) && inputs?.properties?.[key]?.pattern === "^[0-9a-f]{64}$")) errors.push(`${path}: immutable input watermark schema가 필요하다`);
  if (!strictSchemaObject(summary, ["pending", "ready", "findings", "incomplete"]) || !["pending", "ready", "findings", "incomplete"].every((key) => summary?.properties?.[key]?.type === "integer" && summary?.properties?.[key]?.minimum === 0)) errors.push(`${path}: strict summary schema가 필요하다`);
  if (p?.slots?.type !== "array" || p?.slots?.minItems !== 1 || p?.slots?.maxItems !== 1 || !strictSchemaObject(slot, ["repository", "state", "currentHead", "ownerIssue", "evidenceSource", "contractLocator", "receiptLocator", "evidenceState"]) || JSON.stringify(slot?.properties?.repository?.enum) !== JSON.stringify(REPRODUCIBILITY_REPOSITORIES) || JSON.stringify(slot?.properties?.state?.enum) !== JSON.stringify(["PENDING", "READY"]) || JSON.stringify(slot?.properties?.currentHead?.type) !== JSON.stringify(["string", "null"]) || slot?.properties?.currentHead?.pattern !== "^[0-9a-f]{40}$" || JSON.stringify(slot?.properties?.ownerIssue?.type) !== JSON.stringify(["integer", "null"]) || slot?.properties?.ownerIssue?.minimum !== 1 || !strictReproducibilityEvidenceSource(slot?.properties?.evidenceSource) || !strictReproducibilityGitLocator(slot?.properties?.contractLocator) || !strictReproducibilityArtifactLocator(slot?.properties?.receiptLocator) || JSON.stringify(slot?.properties?.evidenceState?.enum) !== JSON.stringify(["PENDING", "VERIFIED", "FINDING", "UNAVAILABLE"])) errors.push(`${path}: strict single-slot result schema가 필요하다`);
  const slotParity = slot?.oneOf;
  if (!Array.isArray(slotParity) || slotParity.length !== 3 || slotParity[0]?.properties?.state?.const !== "PENDING" || slotParity[0]?.properties?.ownerIssue?.type !== "null" || slotParity[0]?.properties?.evidenceSource?.type !== "null" || slotParity[0]?.properties?.contractLocator?.type !== "null" || slotParity[0]?.properties?.receiptLocator?.type !== "null" || JSON.stringify(slotParity[0]?.properties?.evidenceState?.enum) !== JSON.stringify(["PENDING", "UNAVAILABLE"]) || slotParity[1]?.properties?.state?.const !== "READY" || slotParity[1]?.properties?.ownerIssue?.type !== "integer" || slotParity[1]?.properties?.evidenceSource?.type !== "object" || slotParity[1]?.properties?.contractLocator?.type !== "object" || slotParity[1]?.properties?.receiptLocator?.type !== "object" || slotParity[1]?.properties?.evidenceState?.const !== "VERIFIED" || slotParity[2]?.properties?.state?.const !== "READY" || slotParity[2]?.properties?.ownerIssue?.type !== "integer" || slotParity[2]?.properties?.evidenceSource?.type !== "object" || JSON.stringify(slotParity[2]?.properties?.evidenceState?.enum) !== JSON.stringify(["FINDING", "UNAVAILABLE"])) errors.push(`${path}: slot state/evidence parity가 필요하다`);
  if (p?.findings?.uniqueItems !== true || p?.findings?.items?.additionalProperties !== false || JSON.stringify(p?.findings?.items?.required) !== JSON.stringify(["code", "repository"]) || p?.incomplete?.uniqueItems !== true || p?.incomplete?.items?.additionalProperties !== false || JSON.stringify(p?.incomplete?.items?.required) !== JSON.stringify(["stage", "code", "affectedIdentity"])) errors.push(`${path}: strict sanitized finding/incomplete schema가 필요하다`);
  const parity = schema?.oneOf;
  if (!Array.isArray(parity) || parity.length !== 2 || parity[0]?.properties?.status?.const !== "COMPLETE" || parity[0]?.properties?.inputs?.properties?.stateBeginSha256?.type !== "string" || parity[0]?.properties?.inputs?.properties?.stateEndSha256?.type !== "string" || parity[0]?.properties?.incomplete?.maxItems !== 0 || parity[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || parity[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: fail-closed status parity가 필요하다`);
  return errors;
}

export function validatePostGoBoundaryAuditScope(scope, errors = [], path = "post-go-boundary-audit-scope") {
  if (scope?.schemaVersion !== 1 || scope?.repository !== "AquilaXk/easysubway" || scope?.releaseDecision?.number !== 1020 || scope?.mobilePrivacyGate?.repository !== "AquilaXk/easysubway-mobile" || scope?.mobilePrivacyGate?.number !== 36) errors.push(`${path}: exact prerequisite binding이 필요하다`);
  if (scope?.parents?.fieldResearch?.number !== 2766 || scope?.parents?.fieldResearch?.activationMarker !== "activation      Hub #1020 GO + stable public release scope" || scope?.parents?.privacyMetrics?.number !== 2768 || scope?.parents?.privacyMetrics?.activationMarker !== "activation      Mobile #36 terminal + public release + exact product question" || JSON.stringify(scope?.parents?.fieldResearch?.blockedMarkers) !== JSON.stringify(["stable public release      NOT_PROVEN", "activation                 NOT_PROVEN"]) || JSON.stringify(scope?.parents?.privacyMetrics?.blockedMarkers) !== JSON.stringify(["Mobile #36 terminal        NOT_PROVEN", "stable public release      NOT_PROVEN", "exact product question     NOT_PROVEN", "activation                 NOT_PROVEN"]) || !Array.isArray(scope?.declaredJitChildren) || scope.declaredJitChildren.length !== 0) errors.push(`${path}: exact parent/JIT inventory가 필요하다`);
  return errors;
}

export function validatePostGoBoundaryAuditReportSchema(schema, errors = [], path = "post-go-boundary-audit-report.schema") {
  const p = schema?.properties;
  if (schema?.type !== "object" || schema?.additionalProperties !== false || JSON.stringify(schema?.required) !== JSON.stringify(["schemaVersion", "status", "observedAt", "inputs", "summary", "lanes", "findings", "incomplete"])) errors.push(`${path}: strict report schema가 필요하다`);
  if (JSON.stringify(p?.inputs?.required) !== JSON.stringify(["sourceSha", "scopeSha256", "repository", "stateBeginSha256", "stateEndSha256"]) || p?.inputs?.properties?.sourceSha?.pattern !== "^[0-9a-f]{40}$" || p?.inputs?.properties?.scopeSha256?.pattern !== "^[0-9a-f]{64}$" || !["stateBeginSha256", "stateEndSha256"].every((key) => JSON.stringify(p?.inputs?.properties?.[key]?.type) === JSON.stringify(["string", "null"]) && p.inputs.properties[key]?.pattern === "^[0-9a-f]{64}$") || p?.findings?.items?.properties?.code?.const !== "JIT_CHILD_CREATED_BEFORE_ACTIVATION") errors.push(`${path}: immutable source/finding contract가 필요하다`);
  if (JSON.stringify(p?.status?.enum) !== JSON.stringify(["COMPLETE", "AUDIT_INCOMPLETE"]) || p?.lanes?.minItems !== 2 || p?.lanes?.maxItems !== 2 || JSON.stringify(p?.lanes?.items?.required) !== JSON.stringify(["parent", "status", "declaredJitChildren"]) || JSON.stringify(p?.lanes?.items?.properties?.status?.enum) !== JSON.stringify(["START_BLOCKED", "NOT_PROVEN"]) || p?.findings?.uniqueItems !== true || p?.incomplete?.uniqueItems !== true || !Array.isArray(schema?.oneOf) || schema.oneOf.length !== 2 || schema.oneOf[0]?.properties?.status?.const !== "COMPLETE" || schema.oneOf[0]?.properties?.incomplete?.maxItems !== 0 || schema.oneOf[1]?.properties?.status?.const !== "AUDIT_INCOMPLETE" || schema.oneOf[1]?.properties?.incomplete?.minItems !== 1) errors.push(`${path}: fail-closed report parity가 필요하다`);
  return errors;
}
