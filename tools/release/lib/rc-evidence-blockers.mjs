import { canonicalScopeHash } from "../../datapack/build-launch-denominator-report.mjs";
import { fail } from "./rc-evidence-common.mjs";

export function identityBlockers(values) {
  const required = [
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
    "routeContractVersion",
    "realtimeContractVersion",
    "launchScopeId",
    "launchScopeSha256",
    "nationwideRoadmapScopeId",
    "nationwideRoadmapScopeSha256",
    "nationwideTargetsSha256",
    "launchDenominatorDecision",
    "launchDenominatorReportSha256",
    "nationwideFinalEvidenceBundleSha256",
    "identityLinkageMatrixSha256",
  ];
  const blockers = required
    .filter((field) => !values[field])
    .map((field) => ({ id: `missing_${field}`, severity: "P0", reason: `${field} is required for RC identity` }));
  if (!values.backendImageDigest && !values.backendArtifactSha256) {
    blockers.push({
      id: "missing_backend_identity",
      severity: "P0",
      reason: "backendImageDigest or backendArtifactSha256 is required for RC identity",
    });
  }
  return blockers;
}

export function nationwideFinalReceiptBlockers(receipt, scope, decision) {
  if (!receipt) {
    return [{
      id: "missing_nationwide_final_data_receipt",
      severity: "P0",
      reason: "A finalized Data nationwide launch receipt is required for final GO",
    }];
  }
  const expectedScopeHash = canonicalScopeHash(scope);
  const blockers = [];
  if (receipt.schemaVersion !== 1 || receipt.artifactKind !== "nationwide-final-launch-receipt") {
    blockers.push({ id: "nationwide_final_receipt_identity_invalid", severity: "P0", reason: "Data nationwide receipt identity is invalid" });
  }
  if (scope?.blocksRoutingLaunch !== true) {
    blockers.push({ id: "nationwide_final_scope_not_blocking", severity: "P0", reason: "Nationwide final scope must block routing launch" });
  }
  if (receipt.nationwideRoadmapScopeId !== scope?.id) {
    blockers.push({ id: "nationwide_final_receipt_scope_id_mismatch", severity: "P0", reason: "Data nationwide scope ID does not match the canonical final scope" });
  }
  if (receipt.nationwideRoadmapScopeSha256 !== expectedScopeHash) {
    blockers.push({ id: "nationwide_final_receipt_scope_hash_mismatch", severity: "P0", reason: "Data nationwide scope hash does not match the canonical final scope" });
  }
  if (receipt.launchDenominatorDecision !== "GO") {
    blockers.push({ id: "nationwide_final_receipt_not_go", severity: "P0", reason: "Data launch denominator decision is not GO" });
  }
  if (!/^[a-f0-9]{64}$/.test(receipt.launchDenominatorReportSha256 ?? "")) {
    blockers.push({ id: "nationwide_final_receipt_report_hash_invalid", severity: "P0", reason: "Data launch denominator report hash is invalid" });
  }
  for (const field of [
    "releaseEvidenceBundleSha256",
    "buildSpecSha256",
    "candidateManifestSha256",
    "sourceSnapshotSetHash",
    "sourceEvidenceSha256",
    "nationwideTargetsSha256",
  ]) {
    if (!/^[a-f0-9]{64}$/.test(receipt[field] ?? "")) {
      blockers.push({ id: `nationwide_final_receipt_${field}_invalid`, severity: "P0", reason: `Data nationwide receipt ${field} is invalid` });
    }
  }
  if (receipt.nationwideTargetsSha256 !== scope?.targetsSha256) {
    blockers.push({ id: "nationwide_final_receipt_targets_hash_mismatch", severity: "P0", reason: "Data nationwide targets hash does not match the canonical final scope" });
  }
  if (receipt.sourceSnapshotSetHash !== decision?.sourceSnapshotSetHash) {
    blockers.push({ id: "nationwide_final_receipt_source_snapshot_mismatch", severity: "P0", reason: "Data nationwide receipt source snapshot set does not match the final decision" });
  }
  return blockers;
}

export function expectedMismatchBlockers(values, expected) {
  return Object.entries(expected)
    .filter(([key, expectedValue]) => `${values[key] ?? ""}` !== expectedValue)
    .map(([key, expectedValue]) => ({
      id: `mismatch_${key}`,
      severity: "P0",
      reason: `${key} expected ${expectedValue} but got ${values[key] ?? "missing"}`,
    }));
}

export function androidReleaseMetadataMismatchBlockers(values, metadata) {
  if (!metadata.aabPayloadSha256 || metadata.aabPayloadSha256 === values.aabPayloadSha256) return [];
  return [{
    id: "mismatch_android_release_metadata_aabPayloadSha256",
    severity: "P0",
    reason: "aabPayloadSha256 in release metadata does not match the supplied AAB payload",
  }];
}

export function gateStatusBlockers(statuses) {
  return Object.entries(statuses)
    .filter(([, status]) => status !== "SATISFIED" && status !== "DEFERRED_OUT_OF_SCOPE")
    .map(([gate, status]) => ({
      id: `gate_${gate}_${status}`.toLowerCase(),
      severity: "P0",
      reason: `${gate} gate status is ${status}`,
    }));
}

export function requiredOpenP0Count(raw = "0") {
  const count = Number(raw);
  if (!/^(?:0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(count)) {
    fail("--open-android-p0-count must be a non-negative integer");
  }
  return count;
}

export function openP0Blockers(count) {
  return count > 0
    ? [{ id: "open_android_p0", severity: "P0", reason: `${count} Android P0 issue(s) are open` }]
    : [];
}

export function activeIssueBlockers(issues) {
  return issues.map((issue) => ({
    id: `active_blocker_issue_${issue}`,
    severity: "P0",
    reason: `Issue #${issue} is declared as an active release blocker`,
  }));
}

export function evidenceBlockers(entries) {
  return entries
    .filter((entry) => entry.status !== "SATISFIED")
    .map((entry) => ({
      id: `pending_${entry.id}`,
      severity: "P0",
      reason: `Evidence entry ${entry.id} from #${entry.sourceIssue} is not satisfied`,
    }));
}

export function datapackGateBlockers(gates) {
  return gates
    .filter(({ status }) => status !== "SATISFIED")
    .map(({ id, sourceIssue, status }) => ({
      id: `datapack_gate_${id}_${status}`.toLowerCase(),
      severity: "P0",
      reason: `Datapack gate ${id} from #${sourceIssue} is ${status}`,
    }));
}

export function identityLinkageBlockers(linkage) {
  return linkage.status === "SATISFIED"
    ? []
    : [{
        id: "identity_linkage_blocked_external",
        severity: "P0",
        reason: "Source, server, and mobile artifact identity linkage evidence is not satisfied",
      }];
}
