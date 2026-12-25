#!/usr/bin/env node
// 코레일 ITX-청춘 시간표·완전성·승격 CLI 진입점.

import {
  lstat,
  link,
  mkdtemp,
  readFile,
  realpath,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";
import { repoRoot } from "../route-map/pack-io.mjs";
import { validateItxServiceDates } from "./collect-tago-itx-cheongchun-od.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  completenessCatalogSnapshots,
  snapshotStationCatalog,
  requiredString,
  canonicalJsonBytes,
} from "./lib/korail-itx-common.mjs";
import {
  buildItxSourceCandidate,
  validateCoverageContractPath,
  validateCoverageContractAuthority,
  loadAdmittedSourceReference,
} from "./lib/korail-itx-candidate-validation.mjs";
import {
  collectKorailItxCheongchunCompleteness,
  completenessFailureReason,
} from "./lib/korail-itx-collect.mjs";
import { promoteItxSourceCandidate } from "./lib/korail-itx-promotion.mjs";
import { homeObjectStorageClientFromEnv } from "./publish-object-storage.mjs";

export {
  materializeKorailItxRows,
  validateKorailItxPlans,
} from "./lib/korail-itx-materialize.mjs";
export {
  buildItxSourceCandidate,
  evaluateItxSnapshotAnomaly,
  validateSourceCandidateSchema,
  validateSourceFreshness,
  verifyOwnerApproval,
} from "./lib/korail-itx-candidate-validation.mjs";
export {
  collectKorailItxCheongchunCompleteness,
  collectKorailItxCheongchunPlan,
  collectKorailItxCheongchunTimetable,
} from "./lib/korail-itx-collect.mjs";
export { promoteItxSourceCandidate } from "./lib/korail-itx-promotion.mjs";

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index]?.replace(/^--/, "");
    if (!key) continue;
    if (argv[index + 1]?.startsWith("--") || argv[index + 1] === undefined) result[key] = true;
    else result[key] = argv[index += 1];
  }
  return result;
}

async function prepareOutputPublication({ output, completenessOutput = null, stationCatalogPackPath }) {
  const targets = [output, ...(completenessOutput ? [completenessOutput] : [])];
  if (targets.some((target) => !path.isAbsolute(target))) throw new Error("OUTPUT_PATH_INVALID");
  try {
    const parents = await Promise.all(targets.map(async (target) => {
      const parent = path.dirname(target);
      const stat = await lstat(parent);
      const real = await realpath(parent);
      if (!stat.isDirectory() || stat.isSymbolicLink() || real !== parent) throw new Error();
      return { real, identity: stat };
    }));
    if (new Set(parents.map(({ real }) => real)).size !== 1
      || !parents.every(({ identity }) => hasSameFileIdentity(identity, parents[0].identity))) throw new Error();
    await Promise.all(targets.map(async (target) => {
      try { await lstat(target); throw new Error(); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    }));
    const catalogRoot = await realpath(stationCatalogPackPath);
    if (targets.some((target) => target === catalogRoot || target.startsWith(`${catalogRoot}${path.sep}`))) throw new Error();
    return { parent: parents[0].real, parentIdentity: parents[0].identity };
  } catch (error) {
    if (error instanceof Error && error.message === "OUTPUT_PATH_INVALID") throw error;
    throw new Error("OUTPUT_PATH_INVALID", { cause: error });
  }
}

function hasSameFileIdentity(left, right) { return left.dev === right.dev && left.ino === right.ino; }

async function assertPublicationParent(publication) {
  try {
    const stat = await lstat(publication.parent);
    if (!stat.isDirectory() || stat.isSymbolicLink()
      || !hasSameFileIdentity(stat, publication.parentIdentity)
      || await realpath(publication.parent) !== publication.parent) throw new Error();
  } catch {
    throw new Error("OUTPUT_PUBLICATION_PARENT_REPLACED");
  }
}

async function removeOwnedStage(stage, stageIdentity) {
  try {
    if (hasSameFileIdentity(await lstat(stage), stageIdentity)) await rm(stage, { recursive: true, force: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function removeOwnedCompleteness(completenessOutput, completenessIdentity) {
  try {
    if (hasSameFileIdentity(await lstat(completenessOutput), completenessIdentity)) await unlink(completenessOutput);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function publishOutputs({ publication, output, outputBytes, completenessOutput = null, completenessBytes = null, onPublicationEvent = null }) {
  await onPublicationEvent?.({ event: "before-stage-created", parent: publication.parent });
  await assertPublicationParent(publication);
  const stage = await mkdtemp(path.join(publication.parent, ".itx-cheongchun-"));
  const stageIdentity = await lstat(stage);
  const candidateStage = path.join(stage, "candidate.json");
  const completenessStage = path.join(stage, "completeness.json");
  let completenessIdentity = null;
  try {
    await onPublicationEvent?.({ event: "stage-created", stage });
    if (!hasSameFileIdentity(await lstat(stage), stageIdentity)) throw new Error("OUTPUT_PUBLICATION_STAGE_REPLACED");
    await assertPublicationParent(publication);
    if (completenessOutput) await writeFile(completenessStage, completenessBytes, { flag: "wx", mode: 0o600 });
    await writeFile(candidateStage, outputBytes, { flag: "wx", mode: 0o600 });
    const candidateIdentity = await lstat(candidateStage);
    if (completenessOutput) {
      completenessIdentity = await lstat(completenessStage);
      await onPublicationEvent?.({ event: "before-completeness-link", stage });
      await assertPublicationParent(publication);
      await link(completenessStage, completenessOutput);
      await onPublicationEvent?.({ event: "completeness-published", stage });
    }
    if (!hasSameFileIdentity(await lstat(candidateStage), candidateIdentity)
      || !Buffer.from(await readFile(candidateStage)).equals(outputBytes)
      || (completenessOutput && (!hasSameFileIdentity(await lstat(completenessStage), completenessIdentity)
        || !hasSameFileIdentity(await lstat(completenessOutput), completenessIdentity)
        || !Buffer.from(await readFile(completenessStage)).equals(completenessBytes)
        || !Buffer.from(await readFile(completenessOutput)).equals(completenessBytes)))) {
      throw new Error("OUTPUT_PUBLICATION_STAGE_REPLACED");
    }
    await onPublicationEvent?.({ event: "before-candidate-link", stage });
    await assertPublicationParent(publication);
    await link(candidateStage, output);
  } catch (error) {
    if (completenessOutput && completenessIdentity) {
      await removeOwnedCompleteness(completenessOutput, completenessIdentity);
    }
    throw error;
  } finally {
    await removeOwnedStage(stage, stageIdentity);
  }
}

async function runPromoteCandidateCli({ args, env, now, promoteImpl, rebindImpl, repositoryRoot }) {
  const coverageContractPath = validateCoverageContractPath(
    args["coverage-contract"],
    repositoryRoot,
  );
  const stationCatalogPackPath = requiredString(
    args["station-catalog-pack"],
    "--station-catalog-pack",
  );
  const autoGate = args["auto-gate"] === true;
  if (autoGate && (args["approval-url"] !== undefined || args["approved-sha256"] !== undefined)) {
    throw new Error("ITX_PROMOTION_AUTHORITY_AMBIGUOUS");
  }
  const rawStorageBaseUrl = args["raw-storage-base-url"] ?? env.EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL;
  const rawStorageClient = homeObjectStorageClientFromEnv(env, { includeErrorBody: false });
  const promotion = await promoteImpl({
    candidatePath: requiredString(args["promote-candidate"], "--promote-candidate"),
    completenessPath: requiredString(args["completeness-evidence"], "--completeness-evidence"),
    ...(autoGate ? {
      gate: {
        capturePath: requiredString(args["provider-capture"], "--provider-capture"),
        replayEvidencePath: requiredString(args["replay-evidence"], "--replay-evidence"),
        ...(rawStorageClient !== null
          ? { rawStorageClient }
          : typeof rawStorageBaseUrl === "string" && rawStorageBaseUrl.trim() !== ""
            ? { rawStorageBaseUrl: rawStorageBaseUrl.trim() }
            : {}),
      },
    } : {
      approvedSha256: args["approved-sha256"],
      approvalUrl: args["approval-url"],
    }),
    sourceOutputDir: requiredString(args["source-output-dir"], "--source-output-dir"),
    coverageContractPath,
    now,
    githubToken: env.GITHUB_TOKEN,
    repositoryRoot,
    stationCatalogPackPath,
  });
  if (args.rebind === true) {
    // 승격이 성공했을 때만 돈다. 승격이 던지면 위에서 끝난다.
    await rebindImpl({ repositoryRoot, buildNow: now.toISOString() });
  }
  return { promotion, exitCode: 0 };
}

function buildCliFallbackCompletenessArtifact({ now, replay, serviceDates, error }) {
  const artifact = {
    schemaVersion: 2,
    artifactKind: "korail-itx-cheongchun-completeness-evidence",
    serviceId: "ITX_CHEONGCHUN",
    observedAt: now.toISOString(),
    timezone: "Asia/Seoul",
    validationMode: replay ? "REPLAY" : "ADMISSION",
    selectedServiceDates: serviceDates,
    validationStatus: "MISSING",
    admissionStatus: "MISSING",
    admissionEligible: false,
    failureReasonCode: completenessFailureReason(error),
    allowedConsumerIssues: ["#2145", "#1400", "#2098", "#2099", "#2058", "#2137"],
    legacyDaejeonRowCount: 0,
    legacyYongsanDaejeonTripCount: 0,
    serviceDays: [],
    materialization: { status: "MISSING" },
    credentialRedacted: true,
  };
  artifact.evidenceHash = sha256(JSON.stringify(artifact));
  return artifact;
}

export async function runKorailItxCompletenessCli({
  argv = process.argv.slice(2),
  env = process.env,
  now = new Date(),
  fetchImpl = fetch,
  providerServiceKey = null,
  collectImpl = collectKorailItxCheongchunCompleteness,
  promoteImpl = promoteItxSourceCandidate,
  // --rebind: 승격 직후 같은 재결속(topology 증거·버전 증거·alignment fixture)을 만든다. 게이트 승격과 사람 승인 승격이 같은 경로를 탄다(#979).
  // rebind 도구가 이 모듈을 간접으로 불러 순환하므로 필요할 때만 불러온다.
  rebindImpl = async (options) => (await import("./rebind-itx-promotion.mjs")).rebindItxPromotion(options),
  repositoryRoot = repoRoot,
  onPublicationEvent = null,
} = {}) {
  const args = parseArgs(argv);
  if (args["promote-candidate"]) {
    return runPromoteCandidateCli({ args, env, now, promoteImpl, rebindImpl, repositoryRoot });
  }
  if (args.rebind !== undefined) throw new Error("--rebind requires --promote-candidate");
  const serviceKey = normalizeDataGoKrServiceKey(providerServiceKey ?? env.DATA_GO_KR_SERVICE_KEY);
  const output = requiredString(args.output, "--output");
  if (!path.isAbsolute(output)) throw new Error("--output must be absolute");
  const completenessOutputArg = args["completeness-output"];
  if (completenessOutputArg !== undefined && (typeof completenessOutputArg !== "string" || !path.isAbsolute(completenessOutputArg))) {
    throw new Error("OUTPUT_PATH_INVALID");
  }
  if (completenessOutputArg !== undefined
    && path.resolve(completenessOutputArg) === path.resolve(output)) {
    throw new Error("candidate and completeness output paths must differ");
  }
  if (Object.hasOwn(args, "canonical-pack")) throw new Error("--canonical-pack is not supported");
  const stationCatalogPackPath = requiredString(args["station-catalog-pack"], "--station-catalog-pack");
  const stationCatalogSnapshot = snapshotStationCatalog(stationCatalogPackPath);
  const publication = await prepareOutputPublication({
    output, completenessOutput: completenessOutputArg ?? null, stationCatalogPackPath,
  });
  const replay = args.replay === true;
  if (Object.hasOwn(args, "previous-admitted")) throw new Error("--previous-admitted is not supported");
  const contractPath = validateCoverageContractPath(
    args["coverage-contract"]
      ?? path.join(repositoryRoot, "tools/datapack/itx-cheongchun-coverage-contract.json"),
    repositoryRoot,
  );
  const previousAdmittedArtifact = await loadPromotedSourceArtifact(
    contractPath,
    repositoryRoot,
    stationCatalogSnapshot,
  );
  const serviceDates = {
    "8": args["day8-date"],
    "7": args["day7-date"],
    "9": args["day9-date"],
  };
  validateItxServiceDates(serviceDates, { now, replay });
  let artifact;
  try {
    artifact = await collectImpl({
      serviceKey, serviceDates, stationCatalogPackPath, stationCatalogSnapshot, fetchImpl, now, replay,
      previousAdmittedArtifact,
    });
    completenessCatalogSnapshots.set(artifact, stationCatalogSnapshot);
  } catch (error) {
    artifact = buildCliFallbackCompletenessArtifact({ now, replay, serviceDates, error });
  }
  const candidate = artifact.validationStatus === "SUPPORTED" && !replay
    ? await buildItxSourceCandidate({ completeness: artifact, stationCatalogPackPath, now, repositoryRoot })
    : null;
  let completenessEvidenceSha256 = null;
  if (candidate) {
    const completenessOutput = requiredString(completenessOutputArg, "--completeness-output");
    if (!path.isAbsolute(completenessOutput)) throw new Error("--completeness-output must be absolute");
    const completenessBytes = canonicalJsonBytes(artifact);
    completenessEvidenceSha256 = sha256(completenessBytes);
    if (completenessEvidenceSha256 !== candidate.completenessEvidenceSha256) {
      throw new Error("SOURCE_COMPLETENESS_EVIDENCE_MISMATCH");
    }
  }
  const outputValue = candidate ?? artifact;
  const outputBytes = canonicalJsonBytes(outputValue);
  await publishOutputs({
    publication, output, outputBytes,
    ...(candidate ? { completenessOutput: completenessOutputArg, completenessBytes: canonicalJsonBytes(artifact) } : {}),
    onPublicationEvent,
  });
  return {
    artifact,
    candidate,
    outputSha256: sha256(outputBytes),
    completenessEvidenceSha256,
    exitCode: artifact.validationStatus === "SUPPORTED" ? 0 : 1,
  };
}

async function loadPromotedSourceArtifact(contractPath, repositoryRoot = repoRoot, stationCatalogSnapshot) {
  let contract;
  try {
    contract = JSON.parse(await readFile(contractPath, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
  return loadAdmittedSourceReference(
    validateCoverageContractAuthority(contract),
    repositoryRoot,
    stationCatalogSnapshot,
  );
}

async function main() {
  const result = await runKorailItxCompletenessCli();
  if (result.promotion) {
    console.log(
      `sanitized ITX source promotion ready: status=ADMITTED, artifactPath=${result.promotion.artifactPath},` +
      ` sha256=${result.promotion.candidateSha256}`,
    );
    process.exitCode = result.exitCode;
    return;
  }
  const { artifact, candidate, outputSha256, exitCode } = result;
  const totalExpectedOdCount = artifact.serviceDays.reduce((total, day) => total + (day.expectedOdCount ?? 0), 0);
  const totalCompletedOdCount = artifact.serviceDays.reduce((total, day) => total + (day.completedOdCount ?? 0), 0);
  const totalFailedOdCount = artifact.serviceDays.reduce((total, day) => total + (day.failedOdCount ?? 0), 0);
  const failureCodes = artifact.serviceDays
    .filter(({ status }) => status !== "SUPPORTED")
    .map(({ dayCd, failureStage, failureReasonCode, failureContext }) => (
      `${dayCd}:${failureStage}:${failureReasonCode}${failureContext ? `(${failureContext})` : ""}`
    ))
    .join(",");
  console.log(
    `sanitized Korail ITX-청춘 completeness evidence ready: status=${artifact.admissionStatus},` +
    ` serviceDays=${artifact.serviceDays.length}, expectedOd=${totalExpectedOdCount},` +
    ` completedOd=${totalCompletedOdCount}, failedOd=${totalFailedOdCount},` +
    ` failures=${failureCodes}, observedAt=${artifact.observedAt}, evidenceHash=${artifact.evidenceHash},` +
    ` candidateStatus=${candidate?.promotionStatus ?? "NONE"}, candidateSha256=${candidate ? outputSha256 : "NONE"}`,
  );
  process.exitCode = exitCode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Korail ITX-청춘 collector failed");
    process.exitCode = 1;
  });
}
