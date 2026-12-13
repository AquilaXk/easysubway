import { createHash } from "node:crypto";
import path from "node:path";

export const DIGEST = /^sha256:[a-f0-9]{64}$/;
export const REVISION = /^[a-f0-9]{40}$/;
export const OPERATION_ID = /^sha256:[a-f0-9]{64}$/;
export const RUN_URL = /^https:\/\/github\.com\/AquilaXk\/easysubway\/actions\/runs\/[1-9][0-9]*$/;
export const FALLBACK_ZERO = Object.freeze({
  legacyGraphSuccessCount: 0,
  localRouteInvocationCount: 0,
  staleJourneyServedCount: 0,
  alternateEndpointSuccessCount: 0,
});
export const RUNTIME_NGINX_CONFIG_PATH = "/etc/nginx/sites-available/easysubway";

const ERROR_MESSAGES = Object.freeze({
  FIXED_HOST_USAGE: "fixed-host activation input is invalid",
  FIXED_HOST_OPERATION_EXISTS: "fixed-host activation operation already exists",
  FIXED_HOST_LOCK_FAILED: "fixed-host deploy lock is unavailable",
  FIXED_HOST_PRECOMMIT_FAILED: "fixed-host activation failed before traffic commit",
  FIXED_HOST_POSTSWITCH_FAILED: "fixed-host activation failed after traffic commit",
  FIXED_HOST_RECEIPT_FAILED: "fixed-host activation receipt could not be stored",
});

export class FixedHostJourneyActivationError extends Error {
  constructor(code, exitCode = 1, options = undefined) {
    super(ERROR_MESSAGES[code] ?? "fixed-host Journey activation failed", options);
    this.name = "FixedHostJourneyActivationError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export function typed(code, cause, exitCode = 1) {
  return new FixedHostJourneyActivationError(
    code,
    exitCode,
    cause === undefined ? undefined : { cause },
  );
}

export function normalizeFailure(error, committed) {
  if (error instanceof FixedHostJourneyActivationError) {
    if (committed && error.code === "FIXED_HOST_PRECOMMIT_FAILED") {
      return typed("FIXED_HOST_POSTSWITCH_FAILED", error);
    }
    return error;
  }
  return typed(
    committed ? "FIXED_HOST_POSTSWITCH_FAILED" : "FIXED_HOST_PRECOMMIT_FAILED",
    error,
  );
}

export function withEvidence(value, privateEvidence = value) {
  const evidence = privateEvidence === value
    ? value
    : { ...value, ...privateEvidence };
  return {
    ...value,
    evidenceDigest: digestBytes(Buffer.from(
      `${JSON.stringify(evidence)}\n`,
      "utf8",
    )),
  };
}

export function digestBytes(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export function validAbsoluteFilePath(value) {
  return typeof value === "string" && path.isAbsolute(value) && value !== "/";
}

export function validTuple(value) {
  return isObject(value) &&
    value.schemaVersion === "JOURNEY_RELEASE_TUPLE_V1" &&
    value.artifactKind === "journey-release-tuple" &&
    [
      value.backendImageDigest,
      value.backendConfigDigest,
      value.journeyContractDigest,
      value.serverRouteBundleDigest,
      value.tupleSha256,
    ].every((entry) => matches(entry, DIGEST)) &&
    matches(value.deploymentRevision, REVISION) &&
    typeof value.environmentIdentity === "string" &&
    /^[A-Za-z0-9._-]{1,255}$/.test(value.environmentIdentity);
}

export function validInstant(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value) &&
    Number.isFinite(Date.parse(value));
}

export function positiveInteger(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

export function matches(value, pattern) {
  return typeof value === "string" && pattern.test(value);
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isExactObject(value, fields) {
  return isObject(value) && Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field));
}

export function isStrictDescendant(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative);
}

export function validateEffectFactory(config, adapters, host) {
  if (
    !isObject(config) ||
    ![
      config.bindingPath,
      config.descriptorBindingPath,
      config.tuplePath,
      config.descriptorPath,
      config.composeEnvPath,
      config.backendEnvPath,
      config.projectName,
      config.serviceToken,
      config.currentPublicKeyPem,
    ].every((value) => typeof value === "string" && value.length > 0) ||
    !isObject(config.canary) ||
    !isObject(adapters) ||
    [
      "startJourneyComposeCandidates",
      "runJourneyCandidateCanary",
      "observeJourneyCandidateReadiness",
      "admitJourneyReleaseCandidate",
      "activateJourneyBackend",
    ].some((name) => typeof adapters[name] !== "function") ||
    !isObject(host) ||
    [
      "acquireDeployLock",
      "verifyInputs",
      "switchNginx",
      "drainAndRecreateCanonical",
      "removeStandby",
      "cleanupStandby",
      "setCandidateEnvironment",
    ].some((name) => typeof host[name] !== "function")
  ) {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
}

export function validateInvocation(input, effects) {
  if (
    !isObject(input) ||
    !path.isAbsolute(input.operationDirectory ?? "") ||
    !path.isAbsolute(input.deployRoot ?? "") ||
    input.deployRoot === "/" ||
    !matches(input.operationId, OPERATION_ID) ||
    !matches(input.runUrl, RUN_URL) ||
    !validInstant(input.generatedAt) ||
    !validTuple(input.tuple) ||
    ![
      input.dataDescriptorSha256,
      input.candidateBindingSha256,
      input.descriptorBindingSha256,
    ].every((value) => matches(value, DIGEST)) ||
    !positiveInteger(input.candidateGeneration) ||
    !positiveInteger(input.trafficGeneration) ||
    !isObject(effects) ||
    [
      "acquireDeployLock",
      "verifyInputs",
      "startStandby",
      "runCanary",
      "observeCandidate",
      "admitCandidate",
      "activateStandby",
      "switchNginx",
      "drainAndRecreateCanonical",
      "activateCanonical",
      "removeStandby",
      "cleanupStandby",
    ].some((name) => typeof effects[name] !== "function")
  ) {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
}

export function validateLock(lock) {
  if (
    !isObject(lock) ||
    !matches(lock.evidenceDigest, DIGEST) ||
    typeof lock.verify !== "function" ||
    typeof lock.close !== "function"
  ) {
    throw typed("FIXED_HOST_LOCK_FAILED");
  }
}

export function inheritedLock(lock) {
  return Object.freeze({
    verify: () => lock.verify(),
    close: async () => {},
  });
}

export function validateRuntime(value) {
  if (
    !isObject(value) ||
    value.schemaVersion !== "PLATFORM_JOURNEY_COMPOSE_CANDIDATE_RUNTIME_V1" ||
    value.artifactKind !== "journey-compose-candidate-runtime" ||
    value.orchestrator !== "COMPOSE" ||
    !Array.isArray(value.instances) ||
    value.instances.length !== 1 ||
    !isObject(value.instances[0]) ||
    value.instances[0].instanceIdentity !== "backend-standby" ||
    value.instances[0].failureDomainIdentity !== "oci-host-easysubway-a1" ||
    value.instances[0].baseUrl !== "http://127.0.0.1:8082"
  ) {
    throw new Error("invalid standby runtime evidence");
  }
  return value;
}

export function validateCanary(value, input) {
  if (
    !isObject(value) ||
    value.schemaVersion !== "PLATFORM_JOURNEY_CANDIDATE_CANARY_V1" ||
    value.artifactKind !== "journey-candidate-canary" ||
    value.passed !== true ||
    value.tupleSha256 !== input.tuple.tupleSha256 ||
    !matches(value.evidenceDigest, DIGEST) ||
    Object.keys(FALLBACK_ZERO).some((field) => value[field] !== 0)
  ) {
    throw new Error("invalid canary evidence");
  }
  return value;
}

export function validateObservations(value, input, canary) {
  const instance = value?.instances?.[0];
  if (
    !isObject(value) ||
    value.schemaVersion !== "PLATFORM_JOURNEY_CANDIDATE_OBSERVATIONS_V1" ||
    value.artifactKind !== "journey-candidate-observations" ||
    value.orchestrator !== "COMPOSE" ||
    value.tupleSha256 !== input.tuple.tupleSha256 ||
    value.bindingSha256 !== input.candidateBindingSha256 ||
    !Array.isArray(value.instances) ||
    value.instances.length !== 1 ||
    !isObject(instance) ||
    instance.instanceIdentity !== "backend-standby" ||
    instance.failureDomainIdentity !== "oci-host-easysubway-a1" ||
    instance.candidateGeneration !== input.candidateGeneration ||
    !sameTupleIdentity(instance, input.tuple) ||
    instance.warmed !== true ||
    instance.ready !== true ||
    !matches(instance.readinessEvidenceDigest, DIGEST) ||
    !isObject(value.canary) ||
    value.canary.passed !== true ||
    value.canary.evidenceDigest !== canary.evidenceDigest ||
    Object.keys(FALLBACK_ZERO).some((field) => value.canary[field] !== 0)
  ) {
    throw new Error("invalid candidate observation evidence");
  }
  return value;
}

export function validateAdmission(value, input, observations) {
  if (
    !isObject(value) ||
    value.schemaVersion !== "PLATFORM_JOURNEY_CANDIDATE_ADMISSION_V1" ||
    value.artifactKind !== "journey-candidate-admission" ||
    value.orchestrator !== "COMPOSE" ||
    value.tupleSha256 !== input.tuple.tupleSha256 ||
    value.bindingSha256 !== input.candidateBindingSha256 ||
    value.candidateGeneration !== input.candidateGeneration ||
    value.canaryEvidenceDigest !== observations.canary.evidenceDigest ||
    !sameTupleIdentity(value, input.tuple) ||
    !matches(value.candidateAdmissionSha256, DIGEST)
  ) {
    throw new Error("invalid candidate admission evidence");
  }
  return value;
}

function sameTupleIdentity(value, tuple) {
  return [
    "tupleSha256",
    "backendImageDigest",
    "backendConfigDigest",
    "journeyContractDigest",
    "serverRouteBundleDigest",
    "deploymentRevision",
    "environmentIdentity",
  ].every((field) => value[field] === tuple[field]);
}

export function validateActivation(value, instanceIdentity, input, admission) {
  if (
    !isObject(value) ||
    value.instanceIdentity !== instanceIdentity ||
    value.candidateAdmissionSha256 !== admission.candidateAdmissionSha256 ||
    value.candidateGeneration !== input.candidateGeneration ||
    value.trafficGeneration !== input.trafficGeneration ||
    !matches(value.activeReadinessEvidenceDigest, DIGEST)
  ) {
    throw new Error("invalid Backend activation evidence");
  }
  return value;
}

export function validateSwitch(value, fromPort, toPort) {
  if (
    !isObject(value) ||
    value.fromPort !== fromPort ||
    value.toPort !== toPort ||
    !matches(value.nginxConfigSha256, DIGEST) ||
    value.nginxTestPassed !== true ||
    value.reloadCompleted !== true ||
    !matches(value.evidenceDigest, DIGEST)
  ) {
    throw new Error("invalid Nginx switch evidence");
  }
  return value;
}

export function validateTermination(value) {
  if (
    !isObject(value) ||
    value.signal !== "SIGTERM" ||
    value.stopGracePeriodSeconds !== 30 ||
    value.newRequestAdmissionAfterSignal !== 0 ||
    value.inFlightSnapshotPinned !== true ||
    value.inFlightCompleted !== true ||
    value.oldProcessExited !== true ||
    value.withinBudget !== true ||
    value.droppedJourneyCount !== 0 ||
    value.duplicateJourneyCount !== 0 ||
    !matches(value.evidenceDigest, DIGEST)
  ) {
    throw new Error("invalid canonical termination evidence");
  }
  return value;
}

export function validateCleanup(value) {
  if (
    !isObject(value) ||
    value.standbyRemoved !== true ||
    value.orphanedStandbyCount !== 0 ||
    !matches(value.evidenceDigest, DIGEST)
  ) {
    throw new Error("invalid standby cleanup evidence");
  }
  return value;
}

export function activationReceipt({
  input,
  lock,
  canary,
  observations,
  admission,
  standbyActivation,
  standbySwitch,
  termination,
  canonicalActivation,
  canonicalSwitch,
  cleanup,
}) {
  const { tupleSha256, ...schemaTuple } = input.tuple;
  return {
    schemaVersion: "PLATFORM_ACTIVATION_RECEIPT_V2",
    artifactKind: "platform-activation-receipt",
    orchestrator: "COMPOSE",
    operation: {
      operationId: input.operationId,
      hostIdentity: "oci-host-easysubway-a1",
      deployLockPath: "${DEPLOY_ROOT}/deploy.lock",
      deployLockEvidenceDigest: lock.evidenceDigest,
    },
    tuple: schemaTuple,
    bindings: {
      dataDescriptorSha256: input.dataDescriptorSha256,
      tupleSha256,
      candidateBindingSha256: input.candidateBindingSha256,
      descriptorBindingSha256: input.descriptorBindingSha256,
      candidateAdmissionSha256: admission.candidateAdmissionSha256,
    },
    candidate: {
      instanceCount: 1,
      failureDomainCount: 1,
      instanceIdentity: "backend-standby",
      failureDomainIdentity: "oci-host-easysubway-a1",
      baseUrl: "http://127.0.0.1:8082",
      candidateGeneration: input.candidateGeneration,
      allReady: true,
      allInstancesMatchTuple: true,
      canaryPassed: true,
      canaryEvidenceDigest: canary.evidenceDigest,
      standbyActiveReadinessEvidenceDigest:
        standbyActivation.activeReadinessEvidenceDigest,
    },
    activation: {
      trafficGeneration: input.trafficGeneration,
      standbySwitch,
      canonicalActiveReadinessEvidenceDigest:
        canonicalActivation.activeReadinessEvidenceDigest,
      canonicalSwitch,
    },
    termination,
    cleanup,
    outcome: "ACTIVE_SERVING",
    fallbackZero: { ...FALLBACK_ZERO },
    evidence: {
      generatedAt: input.generatedAt,
      runUrl: input.runUrl,
    },
  };
}

export function parseFixedHostRequest(bytes) {
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
  const fields = [
    "schemaVersion", "artifactKind", "operationDirectory", "operationId",
    "deployRoot", "runUrl", "generatedAt", "bindingPath",
    "descriptorBindingPath", "tuplePath", "descriptorPath", "composeEnvPath",
    "backendEnvPath", "projectName", "nginxConfigPath", "baseComposePath",
    "candidateComposePath", "candidateGeneration", "trafficGeneration", "canary",
  ];
  const canaryFields = [
    "canaryRequestIdentity", "requestId", "originStationId",
    "destinationStationId", "mobilityProfile", "constraintMode",
    "maxTransfers", "alternativeCount",
  ];
  if (
    !isExactObject(value, fields) ||
    value.schemaVersion !== "PLATFORM_FIXED_HOST_ACTIVATION_REQUEST_V1" ||
    value.artifactKind !== "platform-fixed-host-activation-request" ||
    ![
      value.operationDirectory, value.deployRoot, value.bindingPath,
      value.descriptorBindingPath, value.tuplePath, value.descriptorPath,
      value.composeEnvPath, value.backendEnvPath, value.nginxConfigPath,
      value.baseComposePath, value.candidateComposePath,
    ].every(validAbsoluteFilePath) ||
    value.nginxConfigPath !== RUNTIME_NGINX_CONFIG_PATH ||
    ![
      value.operationDirectory, value.bindingPath, value.descriptorBindingPath,
      value.tuplePath, value.descriptorPath, value.composeEnvPath,
      value.backendEnvPath, value.baseComposePath, value.candidateComposePath,
    ].every((pathname) => isStrictDescendant(value.deployRoot, pathname)) ||
    !matches(value.operationId, OPERATION_ID) ||
    !matches(value.runUrl, RUN_URL) ||
    !validInstant(value.generatedAt) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(value.projectName ?? "") ||
    !positiveInteger(value.candidateGeneration) ||
    !positiveInteger(value.trafficGeneration) ||
    !(Array.isArray(value.canary?.probes)
      ? isExactObject(value.canary, ["canaryRequestIdentity", "probes"])
      : isExactObject(value.canary, canaryFields)) ||
    !validCanaryRequest(value.canary)
  ) {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
  return value;
}

function validCanaryRequest(value) {
  const rawText = (entry, maximum) => typeof entry === "string" &&
    entry.length >= 1 && entry.length <= maximum && entry === entry.trim() &&
    entry.isWellFormed() &&
    [...entry].every((character) => {
      const codePoint = character.codePointAt(0);
      return codePoint >= 0x20 && codePoint !== 0x7f;
    });
  if (value && Array.isArray(value.probes)) {
    return rawText(value.canaryRequestIdentity, 512) &&
      value.probes.length > 0 &&
      value.probes.every((probe) =>
        isExactObject(probe, [
          "regionId", "requestId", "originStationId",
          "destinationStationId", "mobilityProfile", "constraintMode",
          "maxTransfers", "alternativeCount",
        ]) &&
        /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(probe.requestId ?? "") &&
        rawText(probe.originStationId, 255) &&
        rawText(probe.destinationStationId, 255) &&
        probe.originStationId !== probe.destinationStationId &&
        ["STANDARD", "SLOW", "NO_STAIRS", "STEP_FREE"].includes(probe.mobilityProfile) &&
        ["NONE", "REQUIRE_STEP_FREE"].includes(probe.constraintMode) &&
        !(probe.mobilityProfile === "NO_STAIRS" && probe.constraintMode === "NONE") &&
        Number.isSafeInteger(probe.maxTransfers) && probe.maxTransfers >= 0 && probe.maxTransfers <= 3 &&
        Number.isSafeInteger(probe.alternativeCount) && probe.alternativeCount >= 1 &&
        probe.alternativeCount <= 3
      );
  }
  return rawText(value.canaryRequestIdentity, 512) &&
    /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value.requestId ?? "") &&
    rawText(value.originStationId, 255) &&
    rawText(value.destinationStationId, 255) &&
    value.originStationId !== value.destinationStationId &&
    ["STANDARD", "SLOW", "NO_STAIRS", "STEP_FREE"].includes(
      value.mobilityProfile,
    ) &&
    ["NONE", "REQUIRE_STEP_FREE"].includes(value.constraintMode) &&
    !(value.mobilityProfile === "NO_STAIRS" && value.constraintMode === "NONE") &&
    Number.isSafeInteger(value.maxTransfers) && value.maxTransfers >= 0 &&
    value.maxTransfers <= 3 &&
    Number.isSafeInteger(value.alternativeCount) && value.alternativeCount >= 1 &&
    value.alternativeCount <= 3;
}
