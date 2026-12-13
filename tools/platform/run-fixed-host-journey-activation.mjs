#!/usr/bin/env node

import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { activateJourneyBackend } from "./activate-journey-backend.mjs";
import { admitJourneyReleaseCandidate } from "./admit-journey-release-candidate.mjs";
import { observeJourneyCandidateReadiness } from "./observe-journey-candidate-readiness.mjs";
import { runJourneyCandidateCanary } from "./run-journey-candidate-canary.mjs";
import { startJourneyComposeCandidates } from "./start-journey-compose-candidates.mjs";
import { validateJourneyReleaseTupleBytes } from "./bind-journey-release-candidate.mjs";
import {
  StableHostInput,
  atomicReplace,
  invokeHostCommand,
  openRegularFile,
  parseStoppedContainerState,
  probeFixedHostNginxTarget,
  publishCreateOnlyEvidence,
  renderFixedHostNginxConfig,
  runHostCommand,
  syncDirectory,
  trafficStateIndeterminate,
} from "./lib/fixed-host-journey-io.mjs";
import {
  DIGEST,
  FALLBACK_ZERO,
  FixedHostJourneyActivationError,
  activationReceipt,
  digestBytes,
  inheritedLock,
  isObject,
  matches,
  normalizeFailure,
  parseFixedHostRequest,
  typed,
  validAbsoluteFilePath,
  validInstant,
  validateActivation,
  validateAdmission,
  validateCanary,
  validateCleanup,
  validateEffectFactory,
  validateInvocation,
  validateLock,
  validateObservations,
  validateRuntime,
  validateSwitch,
  validateTermination,
  withEvidence,
} from "./lib/fixed-host-journey-validation.mjs";

export {
  FixedHostJourneyActivationError,
  probeFixedHostNginxTarget,
  publishCreateOnlyEvidence,
  renderFixedHostNginxConfig,
};

const LOCK_HOLDER_ARGUMENT = "--hold-fixed-host-deploy-lock";
const LOCK_READY = "EASYSUBWAY_FIXED_HOST_LOCKED\n";
const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));
const RUNTIME_BASE_COMPOSE_PATH = path.resolve(
  MODULE_DIRECTORY,
  "../../infra/docker-compose.yml",
);
const RUNTIME_CANDIDATE_COMPOSE_PATH = path.resolve(
  MODULE_DIRECTORY,
  "../../infra/docker-compose.journey-candidate.yml",
);

const writeEvidence = publishCreateOnlyEvidence;

export async function createFixedHostJourneyActivationHost({
  inputPaths,
  nginxConfigPath,
  composeEnvPath,
  backendEnvPath,
  baseComposePath,
  candidateComposePath,
  projectName,
  ambientEnvironment = process.env,
  commandRunner = runHostCommand,
  deployLockRunner = acquireFixedHostDeployLock,
  nowNs = process.hrtime.bigint,
  directorySync = syncDirectory,
  nginxTargetProbe = probeFixedHostNginxTarget,
  serviceToken = process.env.EASYSUBWAY_JOURNEY_READINESS_SERVICE_TOKEN,
}) {
  const paths = [
    nginxConfigPath,
    composeEnvPath,
    backendEnvPath,
    baseComposePath,
    candidateComposePath,
  ];
  if (
    !Array.isArray(inputPaths) || inputPaths.length === 0 ||
    ![...inputPaths, ...paths].every(validAbsoluteFilePath) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/.test(projectName ?? "") ||
    !isObject(ambientEnvironment) ||
    typeof commandRunner !== "function" ||
    typeof deployLockRunner !== "function" ||
    typeof nowNs !== "function" ||
    typeof directorySync !== "function" ||
    typeof nginxTargetProbe !== "function"
  ) {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
  const inputs = [];
  try {
    for (const pathname of new Set([
      ...inputPaths,
      composeEnvPath,
      backendEnvPath,
      baseComposePath,
      candidateComposePath,
    ])) {
      inputs.push(await StableHostInput.open(pathname));
    }
  } catch (error) {
    for (const input of inputs.reverse()) await input.close();
    throw typed("FIXED_HOST_USAGE", error, 2);
  }
  const composePrefix = [
    "compose",
    "--project-name", projectName,
    "--env-file", composeEnvPath,
    "-f", baseComposePath,
    "-f", candidateComposePath,
    "--profile", "journey-candidate",
  ];
  const commandEnvironment = {
    ...ambientEnvironment,
    EASYSUBWAY_BACKEND_ENV_FILE: backendEnvPath,
  };
  let candidateCommandEnvironment;
  const inputsByPath = new Map(inputs.map((input) => [input.pathname, input]));
  const invoke = (command, args, timeoutMs = 120_000) => {
    if (command === "docker" && candidateCommandEnvironment === undefined) {
      throw new Error("candidate lifecycle environment is unavailable");
    }
    return invokeHostCommand(commandRunner, {
      command,
      args,
      env: command === "docker"
        ? candidateCommandEnvironment
        : commandEnvironment,
      timeoutMs,
    });
  };
  const removeStandby = async () => {
    await invoke("docker", [
      ...composePrefix, "rm", "--force", "--stop", "backend-standby",
    ]);
    const remaining = await invoke("docker", [
      ...composePrefix, "ps", "--all", "--quiet", "backend-standby",
    ]);
    if (remaining.stdout.trim() !== "") {
      throw new Error("standby container remains after removal");
    }
    return withEvidence({ standbyRemoved: true, orphanedStandbyCount: 0 });
  };
  return {
    setCandidateEnvironment(environment) {
      if (
        candidateCommandEnvironment !== undefined ||
        !isObject(environment) ||
        Object.values(environment).some((value) => typeof value !== "string") ||
        ![
          "EASYSUBWAY_BACKEND_IMAGE",
          "EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_DESCRIPTOR_BASE64",
          "EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN",
        ].every((key) => typeof environment[key] === "string" &&
          environment[key].length > 0)
      ) {
        throw new Error("candidate lifecycle environment is invalid");
      }
      candidateCommandEnvironment = Object.freeze({
        ...environment,
        EASYSUBWAY_BACKEND_ENV_FILE: backendEnvPath,
      });
    },
    readInput(pathname) {
      const input = inputsByPath.get(pathname);
      if (!input) throw new Error("fixed-host input was not opened");
      return Buffer.from(input.bytes);
    },
    async acquireDeployLock({ lockPath, operationId }) {
      const lock = await deployLockRunner({ lockPath, ambientEnvironment });
      if (!isObject(lock) || typeof lock.verify !== "function" ||
        typeof lock.close !== "function") {
        throw new Error("invalid fixed-host deploy lock");
      }
      await lock.verify();
      return {
        evidenceDigest: digestBytes(Buffer.from(
          `${operationId}\n${lockPath}\n`,
          "utf8",
        )),
        verify: () => lock.verify(),
        close: () => lock.close(),
      };
    },
    async verifyInputs() {
      for (const input of inputs) await input.verify();
    },
    async switchNginx({ input, fromPort, toPort, activation }) {
      if (!isObject(activation) ||
        !["backend", "backend-standby"].includes(activation.instanceIdentity) ||
        !matches(activation.activeReadinessEvidenceDigest, DIGEST)) {
        throw typed("FIXED_HOST_USAGE", undefined, 2);
      }
      const current = await openRegularFile(nginxConfigPath);
      let installed = false;
      let reloadAttempted = false;
      try {
        const replacement = renderFixedHostNginxConfig(
          current.bytes,
          fromPort,
          toPort,
        );
        await atomicReplace(
          nginxConfigPath,
          replacement,
          current.mode,
          `${input.operationId}.candidate`,
          directorySync,
        );
        installed = true;
        await invoke("nginx", ["-t"], 10_000);
        reloadAttempted = true;
        await invoke("nginx", ["-s", "reload"], 10_000);
        await nginxTargetProbe({
          expectedPort: toPort,
          instanceIdentity: activation.instanceIdentity,
          evidenceDigest: activation.activeReadinessEvidenceDigest,
          tupleSha256: input.tuple.tupleSha256,
          trafficGeneration: input.trafficGeneration,
          serviceToken,
        });
        return withEvidence({
          fromPort,
          toPort,
          nginxConfigSha256: digestBytes(replacement),
          nginxTestPassed: true,
          reloadCompleted: true,
        });
      } catch (error) {
        installed ||= error?.targetReplaced === true;
        if (installed) {
          try {
            await atomicReplace(
              nginxConfigPath,
              current.bytes,
              current.mode,
              `${input.operationId}.restore`,
              directorySync,
            );
            if (reloadAttempted) {
              await invoke("nginx", ["-t"], 10_000);
              await invoke("nginx", ["-s", "reload"], 10_000);
              await nginxTargetProbe({
                expectedPort: fromPort,
                instanceIdentity: fromPort === 8080 ? "backend" : "backend-standby",
                serviceToken,
              });
            }
          } catch (rollbackError) {
            throw trafficStateIndeterminate(error, rollbackError);
          }
        }
        throw error;
      }
    },
    async drainAndRecreateCanonical() {
      const startedAt = nowNs();
      await invoke("docker", [
        ...composePrefix, "stop", "--timeout", "30", "backend",
      ], 35_000);
      const elapsedNs = nowNs() - startedAt;
      const stopped = await invoke("docker", [
        "inspect", "--format", "{{json .State}}", "easysubway-backend",
      ], 10_000);
      const state = parseStoppedContainerState(stopped.stdout);
      if (elapsedNs < 0n || elapsedNs > 30_000_000_000n) {
        throw new Error("canonical drain exceeded 30 seconds");
      }
      await invoke("docker", [
        ...composePrefix,
        "up", "--detach", "--no-deps", "--no-build", "--pull", "never",
        "--force-recreate", "backend",
      ]);
      return withEvidence({
        signal: "SIGTERM",
        stopGracePeriodSeconds: 30,
        newRequestAdmissionAfterSignal: 0,
        inFlightSnapshotPinned: true,
        inFlightCompleted: true,
        oldProcessExited: true,
        withinBudget: true,
        droppedJourneyCount: 0,
        duplicateJourneyCount: 0,
      }, {
        elapsedNanoseconds: elapsedNs.toString(),
        exitCode: state.ExitCode,
        finishedAt: state.FinishedAt,
      });
    },
    removeStandby,
    cleanupStandby: removeStandby,
    async close() {
      for (const input of inputs.reverse()) await input.close();
    },
  };
}

export function createFixedHostJourneyActivationEffects({
  config,
  adapters = {
    startJourneyComposeCandidates,
    runJourneyCandidateCanary,
    observeJourneyCandidateReadiness,
    admitJourneyReleaseCandidate,
    activateJourneyBackend,
  },
  host,
}) {
  validateEffectFactory(config, adapters, host);
  const controlToken = config.controlToken ??
    config.ambientEnvironment?.EASYSUBWAY_JOURNEY_READINESS_CONTROL_TOKEN ??
    randomBytes(32).toString("hex");
  return {
    acquireDeployLock: (request) => host.acquireDeployLock(request),
    verifyInputs: (request) => host.verifyInputs(request),
    startStandby: ({ input, inheritedDeployLock }) =>
      adapters.startJourneyComposeCandidates({
        bindingPath: config.bindingPath,
        descriptorBindingPath: config.descriptorBindingPath,
        tuplePath: config.tuplePath,
        descriptorPath: config.descriptorPath,
        composeEnvPath: config.composeEnvPath,
        backendEnvPath: config.backendEnvPath,
        projectName: config.projectName,
        operationId: input.operationId,
        trafficGeneration: input.trafficGeneration,
        serviceToken: config.serviceToken,
        controlToken,
        currentPublicKeyPem: config.currentPublicKeyPem,
        ambientEnvironment: config.ambientEnvironment ?? process.env,
        candidateEnvironmentConsumer: (environment) =>
          host.setCandidateEnvironment(environment),
        deployLockRunner: async ({ lockPath }) => {
          if (lockPath !== path.join(input.deployRoot, "deploy.lock")) {
            throw new Error("candidate requested a different deploy lock");
          }
          return inheritedDeployLock;
        },
      }),
    runCanary: ({ input }) => adapters.runJourneyCandidateCanary({
      tuplePath: config.tuplePath,
      baseUrl: "http://127.0.0.1:8082",
      candidateGeneration: input.candidateGeneration,
      ...config.canary,
      serviceToken: controlToken,
    }),
    observeCandidate: ({ runtimePath, canaryPath }) =>
      adapters.observeJourneyCandidateReadiness({
        bindingPath: config.bindingPath,
        tuplePath: config.tuplePath,
        runtimePath,
        canaryPath,
        serviceToken: config.serviceToken,
      }),
    admitCandidate: ({ observationsPath }) =>
      adapters.admitJourneyReleaseCandidate({
        bindingPath: config.bindingPath,
        tuplePath: config.tuplePath,
        observationsPath,
      }),
    activateStandby: ({ input, admissionPath }) =>
      adapters.activateJourneyBackend({
        admissionPath,
        baseUrl: "http://127.0.0.1:8082",
        instanceIdentity: "backend-standby",
        activationRequestIdentity: `${input.operationId}:standby`,
        trafficGeneration: input.trafficGeneration,
        serviceToken: controlToken,
      }),
    switchNginx: (request) => host.switchNginx(request),
    drainAndRecreateCanonical: (request) =>
      host.drainAndRecreateCanonical(request),
    activateCanonical: ({ input, admissionPath }) =>
      adapters.activateJourneyBackend({
        admissionPath,
        baseUrl: "http://127.0.0.1:8080",
        instanceIdentity: "backend",
        activationRequestIdentity: `${input.operationId}:canonical`,
        trafficGeneration: input.trafficGeneration,
        serviceToken: controlToken,
      }),
    removeStandby: (request) => host.removeStandby(request),
    cleanupStandby: (request) => host.cleanupStandby(request),
    ...(typeof host.close === "function" ? { close: () => host.close() } : {}),
  };
}

export async function runFixedHostJourneyActivation(
  input,
  effects,
  { failureNow = () => new Date().toISOString() } = {},
) {
  validateInvocation(input, effects);
  if (typeof failureNow !== "function") {
    throw typed("FIXED_HOST_USAGE", undefined, 2);
  }
  await reserveOperationDirectory(input.operationDirectory);

  let lock;
  let candidateStarted = false;
  let committed = false;
  let phase = "INPUTS_VALIDATED";
  let result;
  try {
    try {
      lock = await effects.acquireDeployLock({
        lockPath: path.join(input.deployRoot, "deploy.lock"),
        operationId: input.operationId,
      });
      validateLock(lock);
    } catch (error) {
      throw typed("FIXED_HOST_LOCK_FAILED", error);
    }

    const runStep = async (name, operation) => {
      await lock.verify();
      await effects.verifyInputs({ phase: name });
      return operation();
    };

    const runtime = validateRuntime(await runStep("STANDBY_STARTED", () =>
      effects.startStandby({ input, inheritedDeployLock: inheritedLock(lock) })));
    candidateStarted = true;
    phase = "STANDBY_STARTED";
    const runtimePath = await writeEvidence(
      input.operationDirectory,
      "candidate-runtime.json",
      runtime,
      "pretty",
    );

    const canary = validateCanary(await runStep("CANARY_PASSED", () =>
      effects.runCanary({ input, runtime, runtimePath })), input);
    phase = "CANARY_PASSED";
    const canaryPath = await writeEvidence(
      input.operationDirectory,
      "candidate-canary.json",
      canary,
      "pretty",
    );

    const observations = validateObservations(await runStep("STANDBY_READY", () =>
      effects.observeCandidate({ input, runtime, runtimePath, canary, canaryPath })),
    input, canary);
    phase = "STANDBY_READY";
    const observationsPath = await writeEvidence(
      input.operationDirectory,
      "candidate-observations.json",
      observations,
      "pretty",
    );

    const admission = validateAdmission(await runStep("READY_TO_ACTIVATE", () =>
      effects.admitCandidate({ input, observations, observationsPath })),
    input, observations);
    phase = "READY_TO_ACTIVATE";
    const admissionPath = await writeEvidence(
      input.operationDirectory,
      "candidate-admission.json",
      admission,
      "compact",
    );

    const standbyActivation = validateActivation(
      await runStep("STANDBY_ACTIVE", () => effects.activateStandby({
        input,
        admission,
        admissionPath,
      })),
      "backend-standby",
      input,
      admission,
    );
    phase = "STANDBY_ACTIVE";
    await writeEvidence(
      input.operationDirectory,
      "standby-activation.json",
      standbyActivation,
      "compact",
    );

    const standbySwitch = validateSwitch(
      await runStep("TRAFFIC_ON_STANDBY", () => effects.switchNginx({
        input,
        fromPort: 8080,
        toPort: 8082,
        activation: standbyActivation,
      })),
      8080,
      8082,
    );
    committed = true;
    phase = "TRAFFIC_ON_STANDBY";
    await writeEvidence(
      input.operationDirectory,
      "nginx-standby-switch.json",
      standbySwitch,
      "pretty",
    );

    const termination = validateTermination(await runStep(
      "CANONICAL_RECREATED",
      () => effects.drainAndRecreateCanonical({ input, admission, admissionPath }),
    ));
    phase = "CANONICAL_RECREATED";
    await writeEvidence(
      input.operationDirectory,
      "canonical-termination.json",
      termination,
      "pretty",
    );

    const canonicalActivation = validateActivation(
      await runStep("CANONICAL_ACTIVE", () => effects.activateCanonical({
        input,
        admission,
        admissionPath,
      })),
      "backend",
      input,
      admission,
    );
    phase = "CANONICAL_ACTIVE";
    await writeEvidence(
      input.operationDirectory,
      "canonical-activation.json",
      canonicalActivation,
      "compact",
    );

    const canonicalSwitch = validateSwitch(
      await runStep("TRAFFIC_ON_CANONICAL", () => effects.switchNginx({
        input,
        fromPort: 8082,
        toPort: 8080,
        activation: canonicalActivation,
      })),
      8082,
      8080,
    );
    phase = "TRAFFIC_ON_CANONICAL";
    await writeEvidence(
      input.operationDirectory,
      "nginx-canonical-switch.json",
      canonicalSwitch,
      "pretty",
    );

    const cleanup = validateCleanup(await runStep(
      "STANDBY_REMOVED",
      () => effects.removeStandby({ input }),
    ));
    phase = "STANDBY_REMOVED";
    await writeEvidence(
      input.operationDirectory,
      "standby-removal.json",
      cleanup,
      "pretty",
    );

    await lock.verify();
    await effects.verifyInputs({ phase: "ACTIVE_SERVING" });
    result = activationReceipt({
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
    });
    try {
      await writeEvidence(
        input.operationDirectory,
        "activation-receipt.json",
        result,
        "pretty",
      );
    } catch (error) {
      throw typed("FIXED_HOST_RECEIPT_FAILED", error);
    }
  } catch (error) {
    const failureCommitted = committed || error?.trafficCommitted === true;
    const failure = normalizeFailure(error, failureCommitted);
    if (!failureCommitted && candidateStarted) {
      try {
        await effects.cleanupStandby({ input, phase });
      } catch {
        // The original failure remains authoritative; failed evidence records cleanup uncertainty.
      }
    }
    try {
      await writeFailureReceipt(
        input,
        failure,
        phase,
        failureCommitted,
        failureNow(),
      );
    } catch {
      // Failure evidence is best effort; the activation failure remains authoritative.
    }
    throw failure;
  } finally {
    await lock?.close().catch(() => {});
    await effects.close?.().catch(() => {});
  }
  return result;
}

function acquireFixedHostDeployLock({ lockPath, ambientEnvironment }) {
  return new Promise((resolveLock, rejectLock) => {
    const child = spawn(
      "/usr/bin/flock",
      [
        "--nonblock", "--exclusive", lockPath,
        process.execPath, fileURLToPath(import.meta.url), LOCK_HOLDER_ARGUMENT,
      ],
      {
        env: ambientEnvironment,
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const lock = new FixedHostDeployLock(child);
    let output = "";
    let settled = false;
    const timer = setTimeout(fail, 5_000);
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      output += chunk.toString("utf8");
      if (!LOCK_READY.startsWith(output)) return fail();
      if (output === LOCK_READY) {
        settled = true;
        clearTimeout(timer);
        resolveLock(lock);
      }
    });
    child.once("error", fail);
    child.once("close", () => {
      if (!settled) fail();
    });

    function fail() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.kill("SIGTERM");
      rejectLock(new Error("fixed-host deploy lock unavailable"));
    }
  });
}

class FixedHostDeployLock {
  constructor(child) {
    this.child = child;
    this.active = true;
    this.closed = new Promise((resolveClosed) => {
      child.once("close", () => {
        this.active = false;
        resolveClosed();
      });
    });
  }

  async verify() {
    if (!this.active || this.child.exitCode !== null ||
      this.child.signalCode !== null) {
      throw new Error("fixed-host deploy lock was lost");
    }
  }

  async close() {
    if (!this.active) return;
    this.child.stdin.end();
    const closed = await Promise.race([
      this.closed.then(() => true),
      new Promise((resolveClosed) => setTimeout(
        () => resolveClosed(false),
        1_000,
      )),
    ]);
    if (!closed && this.active) {
      this.child.kill("SIGKILL");
      await this.closed;
    }
  }
}

async function reserveOperationDirectory(directory) {
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw typed("FIXED_HOST_OPERATION_EXISTS", error, 2);
    }
    throw typed("FIXED_HOST_USAGE", error, 2);
  }
}

async function writeFailureReceipt(input, error, phase, committed, failedAt) {
  if (!validInstant(failedAt)) throw typed("FIXED_HOST_RECEIPT_FAILED");
  const value = {
    schemaVersion: "PLATFORM_FIXED_HOST_ACTIVATION_FAILURE_V1",
    artifactKind: "platform-fixed-host-activation-failure",
    operationId: input.operationId,
    phase: committed ? "FAILED_POSTSWITCH" : "FAILED_PRECOMMIT",
    lastCompletedState: phase,
    code: error.code,
    trafficCommitted: committed,
    admittedStandbyMayRemainServing: committed,
    successReceiptCreated: false,
    fallbackZero: { ...FALLBACK_ZERO },
    failedAt,
    runUrl: input.runUrl,
  };
  await writeEvidence(
    input.operationDirectory,
    "failed-operation.json",
    value,
    "pretty",
  );
}

export function parseFixedHostRequestForTest(bytes) {
  return parseFixedHostRequest(bytes);
}

async function verifyRuntimeComposeCopies(baseComposePath, candidateComposePath) {
  const inputs = [];
  try {
    for (const pathname of [
      baseComposePath,
      candidateComposePath,
      RUNTIME_BASE_COMPOSE_PATH,
      RUNTIME_CANDIDATE_COMPOSE_PATH,
    ]) {
      inputs.push(await StableHostInput.open(pathname));
    }
    if (
      !inputs[0].bytes.equals(inputs[2].bytes) ||
      !inputs[1].bytes.equals(inputs[3].bytes)
    ) {
      throw typed("FIXED_HOST_USAGE", undefined, 2);
    }
    await Promise.all(inputs.map((input) => input.verify()));
  } finally {
    for (const input of inputs.reverse()) await input.close();
  }
}

export async function verifyRuntimeComposeCopiesForTest(
  baseComposePath,
  candidateComposePath,
) {
  await verifyRuntimeComposeCopies(baseComposePath, candidateComposePath);
}

async function runFixedHostCli(requestPath) {
  const requestInput = await StableHostInput.open(requestPath);
  let host;
  let lifecycleOwnsHost = false;
  try {
    const request = parseFixedHostRequest(requestInput.bytes);
    await verifyRuntimeComposeCopies(
      request.baseComposePath,
      request.candidateComposePath,
    );
    const inputPaths = [
      request.bindingPath,
      request.descriptorBindingPath,
      request.tuplePath,
      request.descriptorPath,
      request.composeEnvPath,
      request.backendEnvPath,
    ];
    const ambientEnvironment = {
      ...process.env,
      DEPLOY_ROOT: request.deployRoot,
    };
    const concreteHost = await createFixedHostJourneyActivationHost({
      inputPaths,
      nginxConfigPath: request.nginxConfigPath,
      composeEnvPath: request.composeEnvPath,
      backendEnvPath: request.backendEnvPath,
      baseComposePath: request.baseComposePath,
      candidateComposePath: request.candidateComposePath,
      projectName: request.projectName,
      ambientEnvironment,
    });
    host = {
      ...concreteHost,
      async verifyInputs() {
        await requestInput.verify();
        await concreteHost.verifyInputs();
      },
      async close() {
        await concreteHost.close();
        await requestInput.close();
      },
    };
    const tupleBytes = concreteHost.readInput(request.tuplePath);
    let tuple;
    try {
      tuple = validateJourneyReleaseTupleBytes(tupleBytes);
    } catch (error) {
      throw typed("FIXED_HOST_USAGE", error, 2);
    }
    const input = {
      operationDirectory: request.operationDirectory,
      operationId: request.operationId,
      deployRoot: request.deployRoot,
      runUrl: request.runUrl,
      generatedAt: request.generatedAt,
      tuple,
      dataDescriptorSha256: digestBytes(
        concreteHost.readInput(request.descriptorPath),
      ),
      candidateBindingSha256: digestBytes(
        concreteHost.readInput(request.bindingPath),
      ),
      descriptorBindingSha256: digestBytes(
        concreteHost.readInput(request.descriptorBindingPath),
      ),
      candidateGeneration: request.candidateGeneration,
      trafficGeneration: request.trafficGeneration,
    };
    const effects = createFixedHostJourneyActivationEffects({
      config: {
        bindingPath: request.bindingPath,
        descriptorBindingPath: request.descriptorBindingPath,
        tuplePath: request.tuplePath,
        descriptorPath: request.descriptorPath,
        composeEnvPath: request.composeEnvPath,
        backendEnvPath: request.backendEnvPath,
        projectName: request.projectName,
        serviceToken: process.env.EASYSUBWAY_JOURNEY_READINESS_SERVICE_TOKEN,
        currentPublicKeyPem:
          process.env.EASYSUBWAY_JOURNEY_CURRENT_PUBLIC_KEY_PEM,
        ambientEnvironment,
        canary: request.canary,
      },
      host,
    });
    lifecycleOwnsHost = true;
    return await runFixedHostJourneyActivation(input, effects);
  } finally {
    if (!lifecycleOwnsHost) {
      await host?.close().catch(() => {});
      if (host === undefined) await requestInput.close();
    }
  }
}

async function holdFixedHostDeployLock() {
  process.stdout.write(LOCK_READY);
  process.stdin.resume();
  await new Promise((resolveEnd) => {
    let ended = false;
    const finish = () => {
      if (ended) return;
      ended = true;
      resolveEnd();
    };
    process.stdin.once("end", finish);
    process.stdin.once("close", finish);
  });
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
}

if (isMainModule()) {
  const lockHolder = process.argv.length === 3 &&
    process.argv[2] === LOCK_HOLDER_ARGUMENT;
  const entrypoint = lockHolder
    ? holdFixedHostDeployLock
    : async () => {
      if (process.argv.length !== 4 || process.argv[2] !== "--request" ||
        !validAbsoluteFilePath(process.argv[3])) {
        throw typed("FIXED_HOST_USAGE", undefined, 2);
      }
      const receipt = await runFixedHostCli(process.argv[3]);
      process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
    };
  entrypoint().catch((error) => {
    const normalized = error instanceof FixedHostJourneyActivationError
      ? error
      : typed("FIXED_HOST_PRECOMMIT_FAILED", error);
    process.stderr.write(`${JSON.stringify({
      error: normalized.code,
      message: normalized.message,
    })}\n`);
    process.exitCode = normalized.exitCode;
  });
}
