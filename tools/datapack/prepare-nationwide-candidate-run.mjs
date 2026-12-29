// 전국 후보 데이터팩 준비 파이프라인 오케스트레이터 및 CLI 진입점.

import { execFileSync } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveApprovedItxTopologyEvidencePath } from "./activate-current-source-set.mjs";
import {
  deriveTopology as deriveItxTopology,
  projectItxTopologyIntoCanonicalFixture,
} from "./apply-itx-topology-to-bundled-pack.mjs";
import { OFFICIAL_STOP_TIMES_PATH } from "./lib/external-stop-times.mjs";
import { CAPITAL_TIMETABLE_REPORT_PATH } from "./lib/capital-official-timetable.mjs";
import { sha256 } from "../lib/hash.mjs";
import {
  loadNationwideCandidateInputs,
  verifyCapitalTopologyEvidence,
  verifyOfficialOdFareEvidence,
} from "./lib/nationwide-candidate-snapshots.mjs";
import {
  CAR_DOOR_HINT_QUARANTINE_PATH,
  createRegionalStationIdFinder,
  expandNationwideCarDoorHints,
  integrateRegionalAndCapitalAccessibilityFacilities,
} from "./lib/nationwide-candidate-accessibility.mjs";
import { prepareNationwideTransfersAndEdges } from "./lib/nationwide-candidate-transfers.mjs";
import { integrateDaeguStationExits } from "./lib/nationwide-candidate-station-exits.mjs";
import {
  finalizeNationwidePackAndExternalStopTimes,
  initializeNationwidePackAndOfficialTimetables,
  integrateRegionalAndRetainedGwangjuTimetables,
  OFFICIAL_LINE_TIMETABLE_REPORT_PATH,
  REGIONAL_TIMETABLE_QUARANTINE_PATH,
} from "./lib/nationwide-candidate-timetables.mjs";
import {
  buildNationwideRouteEdgeInput,
  buildNationwideStationLineInput,
} from "./lib/nationwide-candidate-evidence.mjs";
import { resolveOfficialPlatformInfoMap } from "./lib/kric-official-platform-info.mjs";
import { assertValidStationI18nSnapshot, STATION_I18N_SNAPSHOT_PATH } from "./lib/station-i18n-names.mjs";

export { CAPITAL_TIMETABLE_REPORT_PATH, OFFICIAL_STOP_TIMES_PATH };
export {
  assertCandidateClockAfterRawStorage,
  rematerializeIncheonAccessibilityIntoFixture,
  resolveBusanTransferMetrics,
  resolveIncheonAccessibilityRematerialization,
  resolveKricEscalatorSnapshot,
  resolveMolitTransferSnapshot,
  resolveNationwideCandidateInputSnapshots,
  resolveSeoulAccessibilitySnapshot,
  resolveSeoulMeasuredTransferMetrics,
} from "./lib/nationwide-candidate-snapshots.mjs";
export {
  busanFacilityState,
  CAR_DOOR_HINT_QUARANTINE_PATH,
  carDoorHintContractViolations,
  formatPlatformInfo,
  gwangjuFacilityState,
  regionalFacilityTypeCounts,
  withCapitalKricFacilities,
  withSeoulMetroAccessibilityElevators,
} from "./lib/nationwide-candidate-accessibility.mjs";
export {
  admitOutOfStationTransferLinks,
  applyMeasuredTransferTimePrecedence,
  officialTransferEndpointRecords,
  officialTransferMetricsByDirection,
  packOutOfStationTransferLinks,
} from "./lib/nationwide-candidate-transfers.mjs";
export {
  OFFICIAL_LINE_TIMETABLE_REPORT_PATH,
  REGIONAL_TIMETABLE_QUARANTINE_PATH,
} from "./lib/nationwide-candidate-timetables.mjs";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

const jsonBytes = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

function itxEdgeProjectionSignature(edges) {
  return edges
    .filter(({ serviceClass }) => serviceClass === "ITX_CHEONGCHUN")
    .map(({ id, fromNodeId, toNodeId, durationSeconds, distanceMeters, edgeType, servicePattern, serviceClass }) => (
      `${id}\0${fromNodeId}\0${toNodeId}\0${durationSeconds}\0${distanceMeters}\0${edgeType}\0${servicePattern}\0${serviceClass}`
    ))
    .sort()
    .join("\n");
}

async function readItxSourceBytes({ repositoryRoot, read, artifactId, artifactPath, expectedSha256 }) {
  if (typeof artifactId !== "string"
    || !/^itx-cheongchun-source-timetable-\d{17}$/u.test(artifactId)
    || artifactPath !== `tools/datapack/sources/${artifactId}.json`) {
    throw new Error("nationwide candidate ITX source artifact path is invalid");
  }
  let bytes;
  try {
    bytes = await read(artifactPath);
  } catch (error) {
    // 직전 후보 입력 매니페스트에 ITX 원천 파일이 아직 등재되지 않았더라도
    // 이미 매니페스트에 고정된 coverage contract의 sha256으로 불변 원천 바이트를 대조한다.
    if (!(error instanceof Error) || !error.message.includes("CANDIDATE_INPUT_NOT_PINNED")) throw error;
    const fullPath = path.join(repositoryRoot, artifactPath);
    const stat = await lstat(fullPath);
    if (!stat.isFile()) {
      throw new Error("nationwide candidate ITX source artifact must be a regular file");
    }
    bytes = await readFile(fullPath);
  }
  if (sha256(bytes) !== expectedSha256) {
    throw new Error("nationwide candidate ITX source artifact sha256 mismatch");
  }
  return bytes;
}

export async function projectApprovedItxTopologyIntoBaseFixture({ repositoryRoot, baseFixture, read }) {
  const itxCoverageContractBytes = await read("tools/datapack/itx-cheongchun-coverage-contract.json");
  const itxContract = JSON.parse(itxCoverageContractBytes);
  const reference = itxContract?.sourceTimetableArtifact;
  const itxTopologyEvidencePath = deriveApprovedItxTopologyEvidencePath(reference);
  const itxTopologyEvidenceBytes = await read(itxTopologyEvidencePath);
  const itxTopologyEvidence = JSON.parse(itxTopologyEvidenceBytes);
  if (itxTopologyEvidence?.sourceArtifact?.id !== reference?.artifactId
    || itxTopologyEvidence?.sourceArtifact?.sha256 !== reference?.sha256
    || !reference?.completenessEvidenceSha256
    || itxTopologyEvidence?.sourceArtifact?.completenessEvidenceSha256 !== reference.completenessEvidenceSha256) {
    throw new Error("nationwide candidate ITX topology evidence does not match coverage contract");
  }
  const sourceBytes = await readItxSourceBytes({
    repositoryRoot,
    read,
    artifactId: reference.artifactId,
    artifactPath: reference.artifactPath,
    expectedSha256: reference.sha256,
  });
  const source = JSON.parse(sourceBytes);
  if (source?.artifactId !== reference.artifactId
    || source?.completenessEvidenceSha256 !== reference.completenessEvidenceSha256) {
    throw new Error("nationwide candidate ITX source artifact identity mismatch");
  }
  const topology = deriveItxTopology(source);
  if (topology.sha256 !== itxTopologyEvidence?.topology?.sha256
    || topology.edges.length !== itxTopologyEvidence?.topology?.edgeCount) {
    throw new Error("nationwide candidate ITX topology does not match approved topology evidence");
  }
  const capitalPack = baseFixture?.packs?.find(({ id }) => id === "capital");
  const currentSignature = itxEdgeProjectionSignature(capitalPack?.networkEdges ?? []);
  const targetSignature = itxEdgeProjectionSignature(topology.edges);
  const projected = currentSignature !== targetSignature;
  if (projected) {
    projectItxTopologyIntoCanonicalFixture(baseFixture, topology);
  }
  return { topology, projected };
}

function resolveTwoPersonAuthority(requestedByOption, approvedByOption) {
  const requestedBy = requestedByOption
    || process.env.DATAPACK_REQUESTED_BY
    || (process.argv.find((a) => a.startsWith("--requested-by="))?.split("=")[1]);
  const approvedBy = approvedByOption
    || process.env.DATAPACK_APPROVED_BY
    || (process.argv.find((a) => a.startsWith("--approved-by="))?.split("=")[1]);

  if (!requestedBy || typeof requestedBy !== "string" || requestedBy.trim() === "") {
    throw new Error("DATAPACK_REQUESTED_BY (--requested-by) is required");
  }
  if (!approvedBy || typeof approvedBy !== "string" || approvedBy.trim() === "") {
    throw new Error("DATAPACK_APPROVED_BY (--approved-by) is required");
  }
  if (requestedBy.trim().toLowerCase() === approvedBy.trim().toLowerCase()) {
    throw new Error(`Two-person rule violation: requester and approver cannot be the same person (${requestedBy.trim()})`);
  }
  return { requestedBy, approvedBy };
}

function resolveGitHeadSha(repositoryRoot) {
  const gitBin = process.env.GIT_BIN || "git";
  let gitSha;
  try {
    gitSha = execFileSync(gitBin, ["rev-parse", "HEAD"], { cwd: repositoryRoot }).toString().trim();
  } catch (err) {
    throw new Error(`Failed to resolve git HEAD commit in ${repositoryRoot}: ${err.message}`);
  }
  if (!/^[0-9a-f]{40}$/.test(gitSha)) {
    throw new Error(`Invalid git HEAD commit sha: "${gitSha}"`);
  }
  return gitSha;
}

async function buildNationwideCandidatePreparation({
  repositoryRoot, fanIn, sourceInventory, inputSnapshots, finalPack, read,
  scopeId, nationwidePackRelPath, candidateId, releaseSequence,
  requestedBy, approvedBy, routeInputRelPath, routeInputBytes,
  stationLineInputRelPath, stationLineInputBytes,
  derivedDistanceDirections, unavailableMeasuredTransferDirections,
}) {
  const gitSha = resolveGitHeadSha(repositoryRoot);
  const {
    capitalHead, capitalCandidatePath, capitalCandidateBytes, capitalCandidate,
    capitalReverificationPath, capitalReverificationBytes, capitalReverification,
    capitalBaselinePath, capitalBaselineBytes,
  } = await verifyCapitalTopologyEvidence({ fanIn, sourceInventory, read });

  const itxCoverageContractPath = "tools/datapack/itx-cheongchun-coverage-contract.json";
  const itxCoverageContractBytes = await read(itxCoverageContractPath);
  const itxTopologyEvidencePath = deriveApprovedItxTopologyEvidencePath(
    JSON.parse(itxCoverageContractBytes).sourceTimetableArtifact,
  );
  const itxTopologyEvidenceBytes = await read(itxTopologyEvidencePath);

  const {
    odFareSourceId, odFareAdmission, odFareAdmissionBytes, odFareQuotes,
  } = await verifyOfficialOdFareEvidence({ finalPack, read });

  const preparation = {
    schemaVersion: 1,
    artifactKind: "nationwide-candidate-preparation",
    scopeId,
    materialization: {
      fixturePath: nationwidePackRelPath,
      overridesPath: "tools/datapack/fixtures/admin-review-overrides.json",
      assemblySourceIds: fanIn.selectedSources.map((s) => s.sourceId),
      networkEdgeEvidence: {
        capitalTopology: {
          path: capitalBaselinePath,
          sha256: sha256(capitalBaselineBytes),
          snapshotId: capitalReverification.baseline.snapshotId,
        },
        capitalTopologyCandidate: {
          path: capitalCandidatePath,
          sha256: sha256(capitalCandidateBytes),
          snapshotId: capitalHead.snapshotId,
        },
        capitalTopologyReverification: {
          path: capitalReverificationPath,
          sha256: sha256(capitalReverificationBytes),
        },
        capitalTopologyAdmission: {
          schemaVersion: 1,
          artifactKind: "capital-network-edge-admission",
          issue: capitalReverification.admissionIssue,
          status: "ADMITTED",
          snapshotId: capitalHead.snapshotId,
          contentSha256: capitalHead.contentSha256,
          reviewedAt: capitalCandidate.capturedAt,
          reverifiedAt: capitalCandidate.capturedAt,
          freshUntil: capitalCandidate.freshUntil,
        },
        itxCoverageContract: {
          path: itxCoverageContractPath,
          sha256: sha256(itxCoverageContractBytes),
        },
        incheonTimetables: Object.fromEntries([["line1", "incheonLine1"], ["line2", "incheonLine2"]].map(([line, key]) => [line, {
          path: inputSnapshots[key].path,
          sha256: sha256(inputSnapshots[key].bytes),
          snapshotId: inputSnapshots[key].snapshotId,
        }])),
      },
      officialOdFareEvidence: {
        sourceId: odFareSourceId,
        snapshotId: odFareAdmission.snapshotId,
        evidenceHash: odFareAdmission.evidenceHash,
        admissionHash: sha256(odFareAdmissionBytes),
        quoteSetHash: odFareAdmission.quoteSetHash,
        mappingLedgerHash: odFareAdmission.fareStationLineMappingLedgerHash,
        quotes: odFareQuotes,
      },
      itxTopologyEvidencePath,
      itxTopologyEvidenceSha256: sha256(itxTopologyEvidenceBytes),
      derivedDistanceDirections,
      unavailableMeasuredTransferDirections,
    },
    releaseIdentity: {
      candidateId,
      publishedAt: fanIn.evaluatedAt,
      releaseSequence,
    },
    builderIdentity: {
      gitSha,
      version: "build-datapack.mjs@26",
    },
    authority: {
      candidateId,
      scopeId,
      approvalId: `release-request-${candidateId}`,
      requestedBy,
      approvedBy,
    },
    routeEdgeInput: {
      path: routeInputRelPath,
      sha256: sha256(routeInputBytes),
    },
    stationLineInput: {
      path: stationLineInputRelPath,
      sha256: sha256(stationLineInputBytes),
    },
  };

  const preparationRelPath = "tools/datapack/release/nationwide-candidate-preparation.json";
  return { preparation, preparationRelPath };
}

export async function prepareNationwideCandidate({
  repositoryRoot = root,
  releaseSequence = 122,
  candidateId: candidateIdOverride = null,
  requestedBy: requestedByOption = null,
  approvedBy: approvedByOption = null,
  platformInfoMap = null,
  writeFiles = false,
  // #942: 후보 입력 매니페스트를 기록하거나 후보가 고정한 입력으로 재현할 때 저장소 읽기를 바꿔 끼운다.
  readRepositoryFile = null,
} = {}) {
  const { requestedBy, approvedBy } = resolveTwoPersonAuthority(requestedByOption, approvedByOption);
  const inputs = await loadNationwideCandidateInputs({ repositoryRoot, readRepositoryFile });
  const {
    read, targets, fanIn, snapshots, basePackBytes, overridesBytes, baseFixture, pack,
    sourceInventory, freshnessPolicy, molitAdmission, molitTransferMeta, molitTransferFreshUntil,
    molitRows, seoulTransferHead, seoulTransferCapturedAt, inputSnapshots,
    incheonTopology, incheonLine1, incheonLine2, incheonAccessibility, seoulAccessibility, busanAccessibility, daeguAccessibility,
    daejeonAccessibility, gwangjuAccessibility, transferMetrics, busanTransfer, kricConvenience,
    busanTimetable, daeguTimetable1, daeguTimetable2, daeguTimetable3, daejeonTimetable, daejeonRetainedRecords,
    gwangjuTimetable, gwangjuRetainedRecords, capitalTimetable, korailTimetable,
    daegyeongTimetable, stationLinesTimetable,
  } = inputs;

  await projectApprovedItxTopologyIntoBaseFixture({ repositoryRoot, baseFixture, read });

  const {
    pairs, stationToLines, measuredTransfer, derivedDistanceDirections,
    unavailableMeasuredTransferDirections, kricEscalator, stationPathwayNodes,
    stationPathwayEdges, transferEdges, transferRules, officialEndpointRecords,
    officialEndpointSources, outOfStationTransferCandidates, outOfStationTransferLinks,
    excludedOutOfStationTransferLinks, rides, rideEdges,
  } = await prepareNationwideTransfersAndEdges({
    pack, targets, seoulTransferHead, seoulTransferCapturedAt, transferMetrics, busanTransfer,
    sourceInventory, snapshots, freshnessPolicy, evaluatedAt: fanIn.evaluatedAt, read,
  });

  const stationI18nSnapshot = assertValidStationI18nSnapshot(
    JSON.parse(await readFile(path.join(repositoryRoot, STATION_I18N_SNAPSHOT_PATH), "utf8")),
  );
  const {
    materializedFixture, finalPack, outOfStationEdges, capitalSchedule, officialLineTimetableReport,
  } = initializeNationwidePackAndOfficialTimetables({
    baseFixture, targets, stationPathwayNodes, stationPathwayEdges, transferRules,
    outOfStationTransferLinks, rides, incheonTopology,
    incheonTopologySnapshotId: inputSnapshots.incheonTopology.snapshotId,
    incheonLine1, incheonLine2, incheonAccessibility, capitalTimetable, korailTimetable, stationLinesTimetable,
    daegyeongTimetable, sourceInventory, snapshots, evaluatedAt: fanIn.evaluatedAt, stationI18nSnapshot,
  });

  const findRegionalStationId = createRegionalStationIdFinder(finalPack);
  integrateRegionalAndCapitalAccessibilityFacilities({
    finalPack, inputSnapshots, busanAccessibility, daeguAccessibility, daejeonAccessibility,
    gwangjuAccessibility, kricConvenience, kricEscalator, seoulAccessibility, findRegionalStationId,
  });
  await integrateDaeguStationExits({
    finalPack, sourceInventory, read, evaluatedAt: fanIn.evaluatedAt,
  });

  const regionalTimetableQuarantine = await integrateRegionalAndRetainedGwangjuTimetables({
    finalPack, sourceInventory, fanIn, read, busanTimetable, busanAccessibility,
    daeguTimetable1, daeguTimetable2, daeguTimetable3, daeguAccessibility,
    daejeonTimetable, daejeonRetainedRecords, daejeonAccessibility, gwangjuAccessibility,
    gwangjuTimetable, gwangjuRetainedRecords,
  });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, REGIONAL_TIMETABLE_QUARANTINE_PATH), jsonBytes(regionalTimetableQuarantine));
    await writeFile(path.join(repositoryRoot, CAPITAL_TIMETABLE_REPORT_PATH), jsonBytes(capitalSchedule.report));
    await writeFile(path.join(repositoryRoot, OFFICIAL_LINE_TIMETABLE_REPORT_PATH), jsonBytes(officialLineTimetableReport));
  }

  const carDoorHintQuarantine = expandNationwideCarDoorHints({ finalPack, kricConvenience });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, CAR_DOOR_HINT_QUARANTINE_PATH), jsonBytes(carDoorHintQuarantine));
  }

  const officialPlatformInfoMap = await resolveOfficialPlatformInfoMap({
    pack: finalPack, sourceInventory, read,
  });

  const {
    nationwidePackRelPath, officialStopTimes, nationwidePackBytes,
  } = finalizeNationwidePackAndExternalStopTimes({
    materializedFixture, finalPack, sourceInventory, freshnessPolicy,
    busanAccessibility, busanTimetable, daeguAccessibility, daeguTimetable1, daeguTimetable2, daeguTimetable3,
    daejeonAccessibility, gwangjuAccessibility, molitTransferMeta,
    busanTransfer, measuredTransfer, kricEscalator, stationPathwayNodes, stationPathwayEdges,
    transferRules, outOfStationTransferLinks, rides, outOfStationEdges, platformInfoMap,
    officialPlatformInfoMap, basePackBytes, fanIn, overridesBytes,
  });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, OFFICIAL_STOP_TIMES_PATH), officialStopTimes.bytes);
    await writeFile(path.join(repositoryRoot, nationwidePackRelPath), nationwidePackBytes);
  }

  const {
    candidateId, scopeId, sourceSetSha256, stationSetSha256, lineOperatorMap,
    routeInput, routeInputRelPath, routeInputBytes,
  } = buildNationwideRouteEdgeInput({
    transferEdges, outOfStationEdges, rideEdges, fanIn, snapshots, finalPack,
    candidateIdOverride, releaseSequence, pairs, molitAdmission,
  });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, routeInputRelPath), routeInputBytes);
  }

  const {
    stationLineInput, stationLineInputRelPath, stationLineInputBytes,
  } = buildNationwideStationLineInput({
    pairs, lineOperatorMap, candidateId, sourceSetSha256, stationSetSha256,
    fanIn, inputSnapshots, kricConvenience, seoulTransferHead, seoulTransferCapturedAt,
    molitAdmission, molitTransferMeta, molitTransferFreshUntil, molitRows,
    busanAccessibility, daeguAccessibility, daejeonAccessibility, gwangjuAccessibility,
    findRegionalStationId, outOfStationTransferCandidates, stationToLines,
    transferMetrics, officialEndpointRecords, officialEndpointSources,
  });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, stationLineInputRelPath), stationLineInputBytes);
  }

  const { preparation, preparationRelPath } = await buildNationwideCandidatePreparation({
    repositoryRoot, fanIn, sourceInventory, inputSnapshots, finalPack, read,
    scopeId, nationwidePackRelPath, candidateId, releaseSequence,
    requestedBy, approvedBy, routeInputRelPath, routeInputBytes,
    stationLineInputRelPath, stationLineInputBytes,
    derivedDistanceDirections, unavailableMeasuredTransferDirections,
  });
  if (writeFiles) {
    await writeFile(path.join(repositoryRoot, preparationRelPath), jsonBytes(preparation));
  }

  // 후보 spec·production scope·release request·hash evidence는 build-nationwide-candidate.mjs --preparation 한 경로로만 만든다(#862).
  // 이전처럼 커밋된 spec 일부 필드만 고치면 sourceSnapshotIds·sourceSnapshotSetHash·publishedAt·ledger 해시가 fan-in head와 어긋난다.

  return {
    candidateId,
    releaseSequence,
    materializedFixture,
    finalPack,
    routeInput,
    stationLineInput,
    derivedDistanceDirections,
    unavailableMeasuredTransferDirections,
    excludedOutOfStationTransferLinks,
    preparation,
    preparationRelPath,
    routeInputRelPath,
    stationLineInputRelPath,
    nationwidePackRelPath,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  let releaseSequence = 122;
  const seqArg = args.find((a) => a.startsWith("--sequence="));
  if (seqArg) releaseSequence = Number(seqArg.split("=")[1]);
  prepareNationwideCandidate({ releaseSequence, writeFiles: true }).then((res) => {
    console.log("Prepared:", res);
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
