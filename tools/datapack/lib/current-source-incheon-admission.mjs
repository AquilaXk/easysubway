import path from "node:path";
import { isDeepStrictEqual } from "node:util";

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { sha256 } from "../../lib/hash.mjs";
import { projectIncheonNetworkEdges } from "./datapack-topology-projection.mjs";
import {
  I210_SEOHAE_GU_OFFICE_RENAME,
  requireCurrentIncheonStationCodeDerivations,
  validateIncheonStationInfoSnapshot,
} from "../collect-incheon-station-info.mjs";
import { addCadence } from "../freshness-policy.mjs";
import {
  admittedIncheonAccessibilityEvidence,
  materializeIncheonAccessibility,
} from "../materialize-incheon-accessibility.mjs";
import { materializeIncheonStationInfo } from "../materialize-incheon-station-info.mjs";
import { materializeIncheonTimetable } from "../materialize-incheon-timetable.mjs";
import { requireOne } from "./current-source-static-network.mjs";
import { ROUTE_MAP_REVERIFICATION_CADENCE } from "./route-map-admission-freshness.mjs";
import { requiredUtcInstant } from "./utc-instant.mjs";

function validateCurrentIncheonTopologySnapshotIdentity(snapshot, snapshotBytes, snapshotPath, now) {
  const incheon = validateIncheonStationInfoSnapshot(snapshot);
  requireCurrentIncheonStationCodeDerivations(incheon);
  if (!Buffer.isBuffer(snapshotBytes)
    || !snapshotBytes.equals(Buffer.from(`${JSON.stringify(snapshot)}\n`))
    || !(now instanceof Date)
    || Number.isNaN(now.getTime())) {
    throw new Error("current Incheon topology snapshot byte identity mismatch");
  }
  const pathMatch = /^tools\/datapack\/sources\/(incheon-transit-station-info-([0-9]{8}))\.json$/u
    .exec(snapshotPath ?? "");
  const capturedDate = incheon.capturedAt.slice(0, 10).replaceAll("-", "");
  if (pathMatch == null || pathMatch[2] !== capturedDate) {
    throw new Error("current Incheon topology snapshot path identity mismatch");
  }
  const capturedAt = requiredUtcInstant(incheon.capturedAt, "current Incheon topology capturedAt");
  const freshUntil = requiredUtcInstant(incheon.freshUntil, "current Incheon topology freshUntil");
  if (capturedAt > now.getTime()) throw new Error("current Incheon topology snapshot is future-dated");
  if (freshUntil <= now.getTime()) throw new Error("current Incheon topology snapshot is stale");
  return { incheon, snapshotId: pathMatch[1] };
}

function assertCurrentIncheonTopologyInventoryAdmission({
  sourceInventory,
  incheon,
  snapshotId,
  snapshotPath,
  snapshotBytes,
}) {
  if (sourceInventory?.schemaVersion !== 1
    || sourceInventory.artifactKind !== "production-source-inventory"
    || !Array.isArray(sourceInventory.sources)) {
    throw new Error("current Incheon topology source inventory identity is invalid");
  }
  const source = requireOne(
    sourceInventory.sources,
    ({ id }) => id === "incheon-transit-station-info",
    "current Incheon topology source",
  );
  const accessibilitySource = requireOne(
    sourceInventory.sources,
    ({ id }) => id === "incheon-transit-accessibility",
    "current Incheon accessibility source",
  );
  const timetableSources = ["incheon-line1-train-timetable", "incheon-line2-train-timetable"]
    .map((sourceId) => requireOne(
      sourceInventory.sources,
      ({ id }) => id === sourceId,
      `current ${sourceId} source`,
    ));
  const topology = source.topologyAdmissionEvidence;
  const membership = source.membershipAdmissionEvidence;
  const routeMap = source.routeMapAdmissionEvidence;
  const schedules = timetableSources.map(({ scheduleAdmissionEvidence }) => scheduleAdmissionEvidence);
  if (source.requiredForProductionPack !== false
    || source.productionUseAllowed !== true
    || source.license?.redistributionAllowed !== true
    || topology?.issue !== 2481
    || topology.materializer !== "tools/datapack/materialize-incheon-station-info.mjs"
    || topology.verificationTest !== "tools/datapack/materialize-incheon-station-info.test.mjs"
    || membership?.issue !== 2490
    || membership.materializer !== topology.materializer
    || membership.verificationTest !== topology.verificationTest
    || routeMap?.issue !== 2490
    || routeMap.materializer !== topology.materializer
    || routeMap.verificationTest !== topology.verificationTest) {
    throw new Error("current Incheon topology source contract is invalid");
  }
  const mappingSha256 = sha256(Buffer.from(JSON.stringify(incheon.scope.map((station) => ({
    stationId: station.stationId,
    lineId: station.lineId,
    stationCode: station.stationCode,
    stationName: station.stationName,
  })))));
  const stationCodesSha256 = sha256(Buffer.from(JSON.stringify(
    incheon.scope.map(({ stationCode }) => stationCode),
  )));
  const expectedRouteMapTopologyLineages = incheon.topologyLineIds.map((lineId) => ({
    sourceId: incheon.sourceId,
    snapshotId,
    contentSha256: incheon.contentSha256,
    lineId,
  }));
  const expectedOfficialRenameEvidence = currentIncheonOfficialRenameEvidence();
  if (topology.contentSha256 !== incheon.contentSha256) {
    throw new Error("current Incheon topology content changed; re-admission required");
  }
  if (schedules.some((schedule) => (
    schedule?.topologySourceId !== source.id
      || schedule.topologySnapshotId !== snapshotId
      || schedule.topologyContentSha256 !== incheon.contentSha256
  ))) {
    throw new Error("current Incheon timetable lineage contract is invalid");
  }
  if (topology.snapshotId !== snapshotId || topology.snapshotPath !== snapshotPath
    || topology.capturedAt !== incheon.capturedAt || topology.freshUntil !== incheon.freshUntil
    || topology.stationCount !== incheon.topologyLineIds.reduce((count, lineId) => count
      + incheon.scope.filter((station) => station.lineId === lineId).length, 0)
    || topology.edgeCount !== incheon.edgeCount
    || topology.excludedTransferCount !== incheon.excludedTransferCount
    || topology.rawSha256 !== incheon.rawSha256 || topology.contentSha256 !== incheon.contentSha256
    || membership.snapshotId !== snapshotId || membership.verifiedAt !== incheon.capturedAt
    || membership.stationCount !== incheon.stationCount || membership.membershipSourceId !== incheon.sourceId
    || membership.membershipSourceRawSha256 !== incheon.rawSha256
    || membership.membershipSourceSnapshotSha256 !== incheon.scopeSha256
    || membership.mappingSha256 !== mappingSha256 || membership.stationCodesSha256 !== stationCodesSha256
    || membership.stationCodeSnapshotId !== snapshotId
    || membership.stationCodeContentSha256 !== incheon.contentSha256
    || routeMap.snapshotId !== snapshotId || routeMap.snapshotPath !== snapshotPath
    || routeMap.snapshotSha256 !== sha256(snapshotBytes) || routeMap.capturedAt !== incheon.capturedAt
    || routeMap.stationCount !== incheon.positionCount || routeMap.rawSha256 !== incheon.rawSha256
    || routeMap.positionsSha256 !== incheon.positionsSha256
    || routeMap.topologySnapshotId !== snapshotId || routeMap.topologyContentSha256 !== incheon.contentSha256
    || JSON.stringify(routeMap.topologyLineages) !== JSON.stringify(expectedRouteMapTopologyLineages)
    || JSON.stringify(routeMap.officialRenameEvidence) !== JSON.stringify(expectedOfficialRenameEvidence)) {
    throw new Error("current Incheon topology inventory admission is not exact");
  }
  return accessibilitySource;
}

export function requireCurrentIncheonTopologyAdmission({
  sourceInventory,
  snapshot,
  snapshotBytes,
  snapshotPath,
  accessibilitySnapshot,
  accessibilitySnapshotBytes,
  accessibilitySnapshotPath,
  now,
}) {
  const { incheon, snapshotId } = validateCurrentIncheonTopologySnapshotIdentity(
    snapshot,
    snapshotBytes,
    snapshotPath,
    now,
  );
  const accessibilitySource = assertCurrentIncheonTopologyInventoryAdmission({
    sourceInventory,
    incheon,
    snapshotId,
    snapshotPath,
    snapshotBytes,
  });
  requireRegisteredIncheonAccessibilitySnapshotInput(
    accessibilitySnapshot,
    accessibilitySnapshotBytes,
    accessibilitySnapshotPath,
  );
  const accessibilityAdmission = admittedIncheonAccessibilityEvidence({
    sourceInventory,
    snapshot: accessibilitySnapshot,
    snapshotBytes: accessibilitySnapshotBytes,
    topologySnapshot: incheon,
    topologyMode: "registered-topology-successor",
    now,
  });
  if (accessibilityAdmission.source.id !== accessibilitySource.id
    || accessibilityAdmission.snapshotPath !== accessibilitySnapshotPath) {
    throw new Error("current Incheon accessibility receipt-bound admission is invalid");
  }
  return sourceInventory;
}

function currentIncheonOfficialRenameEvidence() {
  const rename = I210_SEOHAE_GU_OFFICE_RENAME;
  return [{
    lineId: rename.lineId,
    stationCode: rename.stationCode,
    stationId: rename.stationId,
    previousNameKo: rename.previousNameKo,
    currentNameKo: rename.currentNameKo,
    renamedAt: rename.renamedAt,
    officialNoticeUrl: rename.officialNoticeUrl,
  }];
}

function seoulCompactDate(value) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(value)).map(({ type, value: part }) => [type, part]));
  return `${parts.year}${parts.month}${parts.day}`;
}

function requireCurrentIncheonSnapshotBytes(snapshot, snapshotBytes, snapshotPath, prefix, dateOf) {
  if (!Buffer.isBuffer(snapshotBytes)
    || !snapshotBytes.equals(Buffer.from(`${JSON.stringify(snapshot)}\n`))) {
    throw new Error(`current ${prefix} snapshot byte identity mismatch`);
  }
  const date = dateOf(snapshot?.capturedAt);
  const expectedId = `${prefix}-${date}`;
  if (!/^\d{8}$/u.test(date ?? "")
    || snapshotPath !== `tools/datapack/sources/${expectedId}.json`) {
    throw new Error(`current ${prefix} snapshot path identity mismatch`);
  }
  return expectedId;
}

function requireRegisteredIncheonAccessibilitySnapshotInput(snapshot, snapshotBytes, snapshotPath) {
  if (!Buffer.isBuffer(snapshotBytes)
    || !/^incheon-transit-accessibility-\d{8}T\d{9}Z$/u.test(snapshot?.snapshotId ?? "")
    || snapshotPath !== `tools/datapack/sources/${snapshot.snapshotId}.json`) {
    throw new Error("current Incheon accessibility snapshot path identity mismatch");
  }
  let bytesSnapshot;
  try {
    bytesSnapshot = JSON.parse(snapshotBytes.toString("utf8"));
  } catch {
    throw new Error("current Incheon accessibility snapshot byte identity mismatch");
  }
  if (!isDeepStrictEqual(bytesSnapshot, snapshot)) {
    throw new Error("current Incheon accessibility snapshot byte identity mismatch");
  }
  return snapshot.snapshotId;
}

function validateIncheonSourceActivationSnapshots({
  topology,
  topologySnapshotBytes,
  topologySnapshotPath,
  accessibilitySnapshot,
  accessibilitySnapshotBytes,
  accessibilitySnapshotPath,
  timetableSnapshots,
  timetableSnapshotBytes,
  timetableSnapshotPaths,
  now,
}) {
  const topologySnapshotId = requireCurrentIncheonSnapshotBytes(
    topology, topologySnapshotBytes, topologySnapshotPath, "incheon-transit-station-info",
    (value) => value?.slice(0, 10).replaceAll("-", ""),
  );
  requireRegisteredIncheonAccessibilitySnapshotInput(
    accessibilitySnapshot, accessibilitySnapshotBytes, accessibilitySnapshotPath,
  );
  const timetableSnapshotIds = [1, 2].map((lineNumber) => requireCurrentIncheonSnapshotBytes(
    timetableSnapshots[lineNumber], timetableSnapshotBytes[lineNumber],
    timetableSnapshotPaths[lineNumber], `incheon-line${lineNumber}-train-timetable`, seoulCompactDate,
  ));
  const nowMillis = requiredUtcInstant(now, "current Incheon activation buildNow");
  for (const snapshot of [topology, accessibilitySnapshot, ...Object.values(timetableSnapshots)]) {
    const capturedAt = requiredUtcInstant(snapshot.capturedAt, "current Incheon snapshot capturedAt");
    const freshUntil = requiredUtcInstant(snapshot.freshUntil, "current Incheon snapshot freshUntil");
    if (snapshot === topology && freshUntil <= nowMillis) {
      throw new Error("current Incheon topology snapshot is stale");
    }
    if (capturedAt > nowMillis || freshUntil <= nowMillis) {
      throw new Error("current Incheon snapshot is not active at buildNow");
    }
  }
  if ([1, 2].some((lineNumber) => {
    const timetable = timetableSnapshots[lineNumber];
    return timetable?.topologySourceId !== topology.sourceId
      || timetable.topologySnapshotId !== topologySnapshotId
      || timetable.topologyContentSha256 !== topology.contentSha256
      || timetable.topologyLineages?.some((lineage) => (
        lineage.sourceId !== topology.sourceId
          || lineage.snapshotId !== topologySnapshotId
          || lineage.contentSha256 !== topology.contentSha256
      ));
  })) {
    throw new Error("current Incheon dependent snapshot lineage mismatch");
  }
  return { topologySnapshotId, timetableSnapshotIds, nowMillis };
}

function rebindIncheonTopologyInventoryAdmissions({
  topologySource,
  topology,
  topologySnapshotId,
  topologySnapshotPath,
  topologySnapshotBytes,
}) {
  const topologyAdmission = topologySource.topologyAdmissionEvidence;
  const membershipAdmission = topologySource.membershipAdmissionEvidence;
  const routeMapAdmission = topologySource.routeMapAdmissionEvidence;
  if (!topologyAdmission || !membershipAdmission || !routeMapAdmission) {
    throw new Error("current Incheon topology source contract is invalid");
  }
  const routeMapTopologyLineages = topology.topologyLineIds.map((lineId) => ({
    sourceId: topology.sourceId,
    snapshotId: topologySnapshotId,
    contentSha256: topology.contentSha256,
    lineId,
  }));
  const officialRenameEvidence = currentIncheonOfficialRenameEvidence();
  topologySource.observedDataUpdatedAt = topology.observedDataUpdatedAt;
  topologySource.retrievedAt = topology.capturedAt.slice(0, 10);
  Object.assign(topologyAdmission, {
    snapshotId: topologySnapshotId, snapshotPath: topologySnapshotPath,
    capturedAt: topology.capturedAt, freshUntil: topology.freshUntil,
    stationCount: topology.topologyLineIds.reduce((count, lineId) => count
      + topology.scope.filter((station) => station.lineId === lineId).length, 0),
    edgeCount: topology.edgeCount,
    excludedTransferCount: topology.excludedTransferCount,
    rawSha256: topology.rawSha256, contentSha256: topology.contentSha256,
  });
  Object.assign(membershipAdmission, {
    snapshotId: topologySnapshotId, lineIds: [...topology.lineIds],
    verifiedAt: topology.capturedAt, stationCount: topology.stationCount,
    membershipSourceId: topology.sourceId, membershipSourceRawSha256: topology.rawSha256,
    membershipSourceSnapshotSha256: topology.scopeSha256,
    mappingSha256: sha256(Buffer.from(JSON.stringify(topology.scope.map((station) => ({
      stationId: station.stationId, lineId: station.lineId,
      stationCode: station.stationCode, stationName: station.stationName,
    }))))),
    stationCodesSha256: sha256(Buffer.from(JSON.stringify(topology.scope.map(
      ({ stationCode }) => stationCode,
    )))),
    stationCodeSourceId: topology.sourceId, stationCodeSnapshotId: topologySnapshotId,
    stationCodeContentSha256: topology.contentSha256,
  });
  Object.assign(routeMapAdmission, {
    snapshotId: topologySnapshotId, snapshotPath: topologySnapshotPath,
    snapshotSha256: sha256(topologySnapshotBytes), capturedAt: topology.capturedAt,
    stationCount: topology.positionCount, datasetId: topology.datasetId,
    rawSha256: topology.rawSha256, positionsSha256: topology.positionsSha256,
    lineIds: [...topology.lineIds], lineStationCounts: structuredClone(topology.lineStationCounts),
    observedDataUpdatedAt: topology.observedDataUpdatedAt,
    topologySourceId: topology.sourceId, topologySnapshotId,
    topologyContentSha256: topology.contentSha256,
    topologyLineages: routeMapTopologyLineages,
    officialRenameEvidence,
    freshUntil: new Date(addCadence(requiredUtcInstant(topology.capturedAt,
      "current Incheon topology capturedAt"), ROUTE_MAP_REVERIFICATION_CADENCE)).toISOString(),
  });
}

function rebindIncheonScheduleInventoryAdmissions({
  scheduleSources,
  timetableSnapshots,
  timetableSnapshotIds,
  timetableSnapshotPaths,
  topology,
  topologySnapshotId,
}) {
  scheduleSources.forEach((source, index) => {
    const lineNumber = index + 1;
    const snapshot = timetableSnapshots[lineNumber];
    const admission = source.scheduleAdmissionEvidence;
    if (!admission) throw new Error("current Incheon timetable source contract is invalid");
    source.observedDataUpdatedAt = snapshot.observedDataUpdatedAt;
    source.retrievedAt = snapshot.capturedAt.slice(0, 10);
    Object.assign(admission, {
      snapshotId: timetableSnapshotIds[index], snapshotPath: timetableSnapshotPaths[lineNumber],
      capturedAt: snapshot.capturedAt, freshUntil: snapshot.freshUntil,
      rowCount: snapshot.rowCount, departureCount: snapshot.stopTimeCount,
      tripCount: snapshot.tripCount, stopTimeCount: snapshot.stopTimeCount,
      rawSha256: snapshot.rawSha256, rowsSha256: snapshot.rowsSha256,
      rawUpSha256: snapshot.rawUpSha256, rawDownSha256: snapshot.rawDownSha256,
      tripsSha256: snapshot.tripsSha256, rolloverTripCount: snapshot.rolloverTripCount,
      contentSha256: snapshot.contentSha256,
      destinationLabelNormalizedCount: snapshot.destinationLabelNormalizedCount,
      topologySourceId: topology.sourceId, topologySnapshotId,
      topologyContentSha256: topology.contentSha256,
    });
  });
}

export function activateCurrentIncheonSourceAdmissions({
  sourceInventory,
  topologySnapshot,
  topologySnapshotBytes,
  topologySnapshotPath,
  accessibilitySnapshot,
  accessibilitySnapshotBytes,
  accessibilitySnapshotPath,
  timetableSnapshots,
  timetableSnapshotBytes,
  timetableSnapshotPaths,
  now,
}) {
  const topology = validateIncheonStationInfoSnapshot(topologySnapshot);
  requireCurrentIncheonStationCodeDerivations(topology);
  const { topologySnapshotId, timetableSnapshotIds, nowMillis } =
    validateIncheonSourceActivationSnapshots({
      topology,
      topologySnapshotBytes,
      topologySnapshotPath,
      accessibilitySnapshot,
      accessibilitySnapshotBytes,
      accessibilitySnapshotPath,
      timetableSnapshots,
      timetableSnapshotBytes,
      timetableSnapshotPaths,
      now,
    });
  const next = structuredClone(sourceInventory);
  const topologySource = requireOne(next.sources, ({ id }) => id === topology.sourceId,
    "current Incheon topology source");
  const accessibilitySource = requireOne(next.sources, ({ id }) => id === accessibilitySnapshot.sourceId,
    "current Incheon accessibility source");
  const originalAccessibilitySource = structuredClone(accessibilitySource);
  const scheduleSources = [1, 2].map((lineNumber) => requireOne(next.sources,
    ({ id }) => id === timetableSnapshots[lineNumber].sourceId,
    `current Incheon line ${lineNumber} timetable source`));

  rebindIncheonTopologyInventoryAdmissions({
    topologySource,
    topology,
    topologySnapshotId,
    topologySnapshotPath,
    topologySnapshotBytes,
  });
  rebindIncheonScheduleInventoryAdmissions({
    scheduleSources,
    timetableSnapshots,
    timetableSnapshotIds,
    timetableSnapshotPaths,
    topology,
    topologySnapshotId,
  });
  requireCurrentIncheonTopologyAdmission({
    sourceInventory: next,
    snapshot: topology,
    snapshotBytes: topologySnapshotBytes,
    snapshotPath: topologySnapshotPath,
    accessibilitySnapshot,
    accessibilitySnapshotBytes,
    accessibilitySnapshotPath,
    now: new Date(nowMillis),
  });
  if (!isDeepStrictEqual(accessibilitySource, originalAccessibilitySource)) {
    throw new Error("current Incheon accessibility source evidence must remain immutable");
  }
  return next;
}

function validateIncheonCanonicalSourceSuccessors(sourceSuccessors) {
  const successorIds = [
    "incheon-transit-station-info",
    "incheon-transit-accessibility",
    "incheon-line1-train-timetable",
    "incheon-line2-train-timetable",
  ];
  if (!Array.isArray(sourceSuccessors) || sourceSuccessors.length !== successorIds.length
    || new Set(sourceSuccessors.map(({ id }) => id)).size !== successorIds.length
    || sourceSuccessors.some(({ id }) => !successorIds.includes(id))) {
    throw new Error("Incheon canonical source successor transaction is invalid");
  }
  const successorById = new Map(sourceSuccessors.map((binding) => [binding.id, binding]));
  const sourceSnapshotId = (binding) => binding.id === "incheon-transit-station-info"
    ? binding.topologyAdmission?.snapshotId
    : binding.id === "incheon-transit-accessibility"
      ? binding.snapshot?.snapshotId
      : binding.source?.scheduleAdmissionEvidence?.snapshotId;
  const sourceCapturedAt = (binding) => binding.snapshot?.capturedAt;
  const allowedReplaySnapshotIds = (binding) => {
    const exactSnapshotId = sourceSnapshotId(binding);
    if (binding.id !== "incheon-transit-accessibility") return new Set([exactSnapshotId]);
    const registeredSnapshot = /^incheon-transit-accessibility-(\d{8})T\d{9}Z$/u
      .exec(exactSnapshotId);
    if (registeredSnapshot == null) return new Set([exactSnapshotId]);
    return new Set([exactSnapshotId, `${binding.id}-${registeredSnapshot[1]}`]);
  };
  const expectedProjectedSource = (binding) => ({
    id: binding.id,
    owner: binding.source?.owner,
    url: binding.source?.datasetUrl,
    ...(binding.id === "incheon-transit-station-info" ? { sourceSha256: binding.snapshot?.rawSha256 } : {}),
    license: binding.source?.license?.name,
    licenseStatus: "redistributable",
    redistributionAllowed: true,
    updateFrequency: binding.source?.updateFrequency,
    updatedAt: sourceCapturedAt(binding),
    fields: [...(binding.source?.fieldsProvided ?? [])],
    coverageScope: structuredClone(binding.source?.coverageScope),
  });
  for (const binding of sourceSuccessors) {
    if (!binding?.source || !binding?.snapshot
      || binding.source.id !== binding.id
      || binding.snapshot.sourceId !== binding.id
      || typeof sourceSnapshotId(binding) !== "string"
      || sourceSnapshotId(binding) === ""
      || typeof sourceCapturedAt(binding) !== "string"
      || sourceCapturedAt(binding) !== binding.snapshot.capturedAt
      || (binding.id === "incheon-transit-station-info"
        && binding.source.topologyAdmissionEvidence?.rawSha256 !== binding.snapshot.rawSha256)) {
      throw new Error("Incheon canonical source successor binding is invalid");
    }
  }
  return {
    successorIds,
    successorById,
    sourceSnapshotId,
    allowedReplaySnapshotIds,
    expectedProjectedSource,
  };
}

function replaceIncheonCanonicalEntitiesAndTopology({
  next,
  projected,
  pack,
  projectedPack,
  before,
  topologySnapshot,
  topologyAdmission,
}) {
  const promotedRows = [];
  const replace = (property, owns, key) => {
    const owned = projectedPack[property].filter(owns);
    const retained = pack[property].filter((row) => !owns(row));
    const keys = owned.map(key);
    const retainedKeys = retained.map(key);
    const preexistingRetained = before[property].filter((row) => !owns(row));
    if (new Set(keys).size !== keys.length
      || retained.some((row) => keys.includes(key(row)))
      || !isDeepStrictEqual(retained, preexistingRetained)
      || !isDeepStrictEqual(retainedKeys.filter((value, index) => retainedKeys.indexOf(value) !== index),
        preexistingRetained.map(key).filter((value, index, values) => values.indexOf(value) !== index))) {
      throw new Error(`Incheon canonical ${property} replacement identity is invalid`);
    }
    pack[property] = [...retained, ...owned];
    promotedRows.push(...owned);
  };
  replace("operators", ({ id }) => id === "incheon-transit", ({ id }) => id);
  replace("lines", ({ id }) => ["line-98718184f016", "line-42b5805f3b5a"].includes(id), ({ id }) => id);
  const topologyOwnedLineIds = new Set(topologySnapshot.topologyLineIds);
  const topologyScope = new Set(topologySnapshot.scope.map(({ stationId, lineId }) => `${stationId}:${lineId}`));
  const topologyStationLines = projectedPack.stationLines.filter(({ sourceId, stationId, lineId }) => (
    sourceId === "incheon-transit-station-info" && topologyScope.has(`${stationId}:${lineId}`)
  ));
  const projectedTopologyScope = new Set(topologyStationLines.map(({ stationId, lineId }) => `${stationId}:${lineId}`));
  if (topologyOwnedLineIds.size === 0 || topologyScope.size === 0
    || projectedTopologyScope.size !== topologyStationLines.length
    || !isDeepStrictEqual(
      [...projectedTopologyScope].sort(codepointCompare),
      [...topologyScope].sort(codepointCompare),
    )) {
    throw new Error("Incheon canonical topology stationLines identity is invalid");
  }
  replace("stationLines", ({ stationId, lineId }) => (
    topologyOwnedLineIds.has(lineId) || topologyScope.has(`${stationId}:${lineId}`)
  ),
    ({ stationId, lineId }) => `${stationId}:${lineId}`);
  const topologyStationIds = new Set([...topologyScope].map((scope) => scope.split(":")[0]));
  const canonicalStationsById = new Map(pack.stations.map((station) => [station.id, station]));
  if (canonicalStationsById.size !== pack.stations.length) {
    throw new Error("Incheon canonical station identity is invalid");
  }
  for (const stationId of topologyStationIds) {
    const projectedStation = requireOne(projectedPack.stations, ({ id }) => id === stationId,
      "projected Incheon topology station");
    if (!canonicalStationsById.has(stationId)) {
      pack.stations.push(projectedStation);
      canonicalStationsById.set(stationId, projectedStation);
      promotedRows.push(projectedStation);
    }
  }
  for (const stationId of topologyStationIds) {
    const projectedStation = requireOne(projectedPack.stations, ({ id }) => id === stationId,
      "projected Incheon topology station");
    const canonicalStation = requireOne(pack.stations, ({ id }) => id === stationId,
      "canonical Incheon topology station");
    if (typeof projectedStation.nameKo !== "string" || typeof projectedStation.nameEn !== "string"
      || projectedStation.normalizedName !== projectedStation.nameKo.normalize("NFKC")) {
      throw new Error("projected Incheon topology station identity is invalid");
    }
    if (canonicalStation.sourceId === "incheon-transit-station-info") {
      const stationIndex = pack.stations.indexOf(canonicalStation);
      pack.stations[stationIndex] = structuredClone(projectedStation);
      canonicalStationsById.set(stationId, pack.stations[stationIndex]);
      continue;
    }
    canonicalStation.nameKo = projectedStation.nameKo;
    canonicalStation.nameEn = projectedStation.nameEn;
    canonicalStation.normalizedName = projectedStation.normalizedName;
  }
  const expectedIncheonEdges = projectIncheonNetworkEdges(pack, topologySnapshot, topologyAdmission);
  const expectedIncheonEdgeIds = new Set(expectedIncheonEdges.map(({ id }) => id));
  const incheonTopologyLineIds = new Set(expectedIncheonEdges.map(({ fromNodeId }) =>
    fromNodeId.split(":").at(-1)));
  const ownsIncheonTopologyEdge = (edge) => {
    const fromLineId = String(edge.fromNodeId ?? "").split(":").at(-1);
    const toLineId = String(edge.toNodeId ?? "").split(":").at(-1);
    return edge.edgeType === "RIDE"
      && edge.servicePattern === "LOCAL"
      && (edge.serviceClass ?? "SUBWAY") === "SUBWAY"
      && fromLineId === toLineId
      && incheonTopologyLineIds.has(fromLineId);
  };
  const retainedNetworkEdges = pack.networkEdges.filter((edge) => !ownsIncheonTopologyEdge(edge));
  if (new Set(retainedNetworkEdges.map(({ id }) => id)).size !== retainedNetworkEdges.length
    || retainedNetworkEdges.some(({ id }) => expectedIncheonEdgeIds.has(id))) {
    throw new Error("Incheon canonical networkEdges replacement identity is invalid");
  }
  const nextNetworkEdges = [...retainedNetworkEdges, ...expectedIncheonEdges]
    .sort((left, right) => codepointCompare(left.id, right.id));
  if (new Set(nextNetworkEdges.map(({ id }) => id)).size !== nextNetworkEdges.length
    || nextNetworkEdges.some((edge, index) => index > 0
      && codepointCompare(nextNetworkEdges[index - 1].id, edge.id) >= 0)) {
    throw new Error("Incheon canonical networkEdges ordering identity is invalid");
  }
  pack.networkEdges = nextNetworkEdges;
  promotedRows.push(...expectedIncheonEdges);
  replace("routeMapPositions", ({ lineId }) => topologyOwnedLineIds.has(lineId),
    ({ stationId, lineId }) => `${stationId}:${lineId}`);
  replace("facilities", ({ id }) => id.startsWith("facility-incheon-"), ({ id }) => id);
  replace("stationFacilityEvidence", ({ sourceId }) => sourceId === "incheon-transit-accessibility",
    ({ stationId, lineId, facilityType }) => `${stationId}:${lineId}:${facilityType}`);
  replace("serviceCalendars", ({ serviceId }) => serviceId.startsWith("incheon-line"), ({ serviceId }) => serviceId);
  replace("serviceCalendarDates", ({ serviceId, date, exceptionType }) => serviceId.startsWith("incheon-line"),
    ({ serviceId, date, exceptionType }) => `${serviceId}:${date}:${exceptionType}`);
  replace("transitRoutes", ({ id }) => id.startsWith("route-incheon-"), ({ id }) => id);
  replace("transitTrips", ({ id }) => id.startsWith("trip-incheon-"), ({ id }) => id);
  replace("transitStopTimes", ({ tripId }) => tripId.startsWith("trip-incheon-"),
    ({ tripId, stopSequence }) => `${tripId}:${stopSequence}`);
  const mapping = I210_SEOHAE_GU_OFFICE_RENAME;
  const projectedI210 = requireOne(projectedPack.stations, ({ id }) => id === mapping.stationId,
    "projected I210 station");
  const canonicalI210 = requireOne(pack.stations, ({ id }) => id === mapping.stationId,
    "canonical I210 station");
  if (projectedI210.nameKo !== mapping.currentNameKo || projectedI210.nameEn !== mapping.currentNameEn
    || projectedI210.normalizedName !== mapping.currentNameKo.normalize("NFKC")) {
    throw new Error("projected I210 station identity is invalid");
  }
  canonicalI210.nameKo = projectedI210.nameKo;
  canonicalI210.nameEn = projectedI210.nameEn;
  canonicalI210.normalizedName = projectedI210.normalizedName;
  const aliases = (pack.stationAliases ?? []).filter(({ stationId, alias }) => (
    !topologyStationIds.has(alias) || stationId === alias
  ));
  const projectedAlias = requireOne(projectedPack.stationAliases ?? [], ({ stationId, alias }) =>
    stationId === mapping.stationId && alias === mapping.previousNameKo, "projected I210 alias");
  promotedRows.push(projectedI210, projectedAlias);
  const withoutOldAlias = aliases.filter(({ stationId, alias }) => (
    stationId !== mapping.stationId || alias !== mapping.previousNameKo
  ));
  pack.stationAliases = [...withoutOldAlias, projectedAlias];
  const replaceIncheonCoverageScopes = (target, projection, label) => {
    const existing = target.coverageLineOperatorScopes;
    const incoming = projection.coverageLineOperatorScopes;
    if (!Array.isArray(existing) || !Array.isArray(incoming)) {
      throw new Error(`Incheon canonical ${label} coverage scopes are invalid`);
    }
    const incheonScopes = incoming.filter(({ operatorId }) => operatorId === "incheon-transit");
    const retainedScopes = existing.filter(({ operatorId }) => operatorId !== "incheon-transit");
    const scopeKey = ({ regionId, operatorId, lineId }) => `${regionId}:${operatorId}:${lineId}`;
    const all = [...retainedScopes, ...incheonScopes];
    if (incheonScopes.length === 0 || new Set(all.map(scopeKey)).size !== all.length
      || !isDeepStrictEqual(retainedScopes, existing.filter(({ operatorId }) => operatorId !== "incheon-transit"))) {
      throw new Error(`Incheon canonical ${label} coverage scope replacement is invalid`);
    }
    target.coverageLineOperatorScopes = all.sort((left, right) => scopeKey(left).localeCompare(scopeKey(right), "en"));
  };
  replaceIncheonCoverageScopes(next, projected, "document");
  replaceIncheonCoverageScopes(pack, projectedPack, "pack");
  if (next.coverageLineOperatorScopeSemantics !== "UNION_OF_PACK_SCOPES") {
    throw new Error("Incheon canonical coverage scope semantics are invalid");
  }
  const beforeById = new Map(before.stations.map((row) => [row.id, row]));
  const projectedStationsById = new Map(projectedPack.stations.map((row) => [row.id, row]));
  if (pack.stations.some((row) => (
    beforeById.has(row.id)
    && !isDeepStrictEqual(row, {
      ...beforeById.get(row.id),
      ...(topologyStationIds.has(row.id) ? {
        ...(beforeById.get(row.id).sourceId === "incheon-transit-station-info"
          ? projectedStationsById.get(row.id)
          : {
            nameKo: projectedStationsById.get(row.id)?.nameKo,
            nameEn: projectedStationsById.get(row.id)?.nameEn,
            normalizedName: projectedStationsById.get(row.id)?.normalizedName,
          }),
      } : {}),
    })
  )) || pack.stations.some((row) => (
    !beforeById.has(row.id)
    && (!topologyStationIds.has(row.id)
      || !isDeepStrictEqual(row, requireOne(projectedPack.stations,
        ({ id }) => id === row.id, "projected appended Incheon topology station")))
  ))) {
    throw new Error("Incheon canonical station complement changed");
  }
  return { topologyOwnedLineIds, topologyScope, ownsIncheonTopologyEdge };
}

function verifyAndReplaceIncheonCanonicalSourceInventory({
  pack,
  projectedPack,
  before,
  topologyOwnedLineIds,
  topologyScope,
  ownsIncheonTopologyEdge,
  successorIds,
  successorById,
  sourceSnapshotId,
  allowedReplaySnapshotIds,
  expectedProjectedSource,
}) {
  if (!Array.isArray(pack.sourceInventory) || !Array.isArray(projectedPack.sourceInventory)) {
    throw new Error("Incheon canonical source inventory is invalid");
  }
  const existingSourceIds = pack.sourceInventory.map(({ id }) => id);
  const projectedSourcesById = new Map(projectedPack.sourceInventory.map((source) => [source.id, source]));
  if (new Set(existingSourceIds).size !== existingSourceIds.length
    || projectedSourcesById.size !== projectedPack.sourceInventory.length) {
    throw new Error("Incheon canonical source inventory identity is invalid");
  }
  const ownedBySource = new Map([
    ["incheon-transit-station-info", new Map([
      ["stationLines", ({ stationId, lineId }) => (
        topologyOwnedLineIds.has(lineId) || topologyScope.has(`${stationId}:${lineId}`)
      )],
      ["networkEdges", ownsIncheonTopologyEdge],
      ["routeMapPositions", ({ lineId }) => topologyOwnedLineIds.has(lineId)],
    ])],
    ["incheon-transit-accessibility", new Map([
      ["facilities", ({ id }) => id.startsWith("facility-incheon-")],
      ["stationFacilityEvidence", ({ sourceId }) => sourceId === "incheon-transit-accessibility"],
    ])],
    ["incheon-line1-train-timetable", new Map([
      ["serviceCalendars", ({ serviceId }) => serviceId.startsWith("incheon-line1-")],
      ["serviceCalendarDates", ({ serviceId }) => serviceId.startsWith("incheon-line1-")],
      ["transitRoutes", ({ id }) => id.startsWith("route-incheon-1-")],
      ["transitTrips", ({ id }) => id.startsWith("trip-incheon-1-")],
      ["transitStopTimes", ({ tripId }) => tripId.startsWith("trip-incheon-1-")],
    ])],
    ["incheon-line2-train-timetable", new Map([
      ["serviceCalendars", ({ serviceId }) => serviceId.startsWith("incheon-line2-")],
      ["serviceCalendarDates", ({ serviceId }) => serviceId.startsWith("incheon-line2-")],
      ["transitRoutes", ({ id }) => id.startsWith("route-incheon-2-")],
      ["transitTrips", ({ id }) => id.startsWith("trip-incheon-2-")],
      ["transitStopTimes", ({ tripId }) => tripId.startsWith("trip-incheon-2-")],
    ])],
  ]);
  const rowsForSource = (document, id) => [...ownedBySource.get(id)].flatMap(([property, owns]) =>
    (document[property] ?? []).filter((row) => row.sourceId === id).map((row) => ({ property, owns, row })));
  const allSourceRows = (document, id) => Object.entries(document).flatMap(([property, rows]) =>
    Array.isArray(rows) && !(id === "incheon-transit-station-info" && property === "stations")
      ? rows.filter((row) => row?.sourceId === id).map((row) => ({ property, row }))
      : []);
  for (const id of successorIds) {
    const binding = successorById.get(id);
    const projectedSource = projectedSourcesById.get(id);
    const expectedSource = expectedProjectedSource(binding);
    if (!projectedSource || !isDeepStrictEqual(projectedSource, expectedSource)) {
      throw new Error(`Incheon canonical projected successor source is invalid: ${id}`);
    }
    const oldRows = rowsForSource(before, id);
    const allOldRows = allSourceRows(before, id);
    if (allOldRows.length !== oldRows.length || oldRows.some(({ owns, row }) => !owns(row))) {
      throw new Error(`Incheon canonical old successor rows are invalid: ${id}`);
    }
    const existing = pack.sourceInventory.find((source) => source.id === id);
    if (existing) {
      const isReplay = isDeepStrictEqual(existing, expectedSource);
      if (isReplay) {
        const allowedSnapshotIds = allowedReplaySnapshotIds(binding);
        if (oldRows.some(({ row }) => !allowedSnapshotIds.has(row.sourceSnapshotId))) {
          throw new Error(`Incheon canonical successor replay rows are invalid: ${id}`);
        }
        continue;
      }
      const immutableExisting = { ...existing };
      const immutableExpected = { ...expectedSource };
      delete immutableExisting.updatedAt;
      delete immutableExpected.updatedAt;
      if (id === "incheon-transit-station-info") {
        delete immutableExisting.sourceSha256;
        delete immutableExpected.sourceSha256;
      }
      const existingMs = typeof existing.updatedAt === "string" ? Date.parse(existing.updatedAt) : Number.NaN;
      const expectedMs = typeof expectedSource.updatedAt === "string" ? Date.parse(expectedSource.updatedAt) : Number.NaN;
      if (!isDeepStrictEqual(immutableExisting, immutableExpected)
        || !Number.isFinite(existingMs)
        || !Number.isFinite(expectedMs)
        || existingMs >= expectedMs) {
        throw new Error(`Incheon canonical successor immutable metadata drifted: ${id}`);
      }
      let oldSnapshotId;
      if (id === "incheon-transit-accessibility") {
        const isExactUtcMillis = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(existing.updatedAt)
          && new Date(existingMs).toISOString() === existing.updatedAt;
        const compactUtc = isExactUtcMillis ? existing.updatedAt.replace(/[-:.]/gu, "") : "";
        if (!/^\d{8}T\d{9}Z$/u.test(compactUtc)) {
          throw new Error(`Incheon canonical old successor snapshot is not exact: ${id}`);
        }
        oldSnapshotId = `${id}-${compactUtc}`;
      } else {
        const oldDate = id === "incheon-transit-station-info"
          ? existing.updatedAt.slice(0, 10).replaceAll("-", "")
          : seoulCompactDate(existing.updatedAt);
        if (!/^\d{8}$/u.test(oldDate)) {
          throw new Error(`Incheon canonical old successor snapshot is not exact: ${id}`);
        }
        oldSnapshotId = `${id}-${oldDate}`;
      }
      if (oldRows.length === 0
        || oldRows.some(({ row }) => row.sourceSnapshotId !== oldSnapshotId)) {
        throw new Error(`Incheon canonical old successor snapshot is not exact: ${id}`);
      }
    } else if (allOldRows.length !== 0) {
      throw new Error(`Incheon canonical successor source record is missing: ${id}`);
    }
  }
  const replacedIds = new Set();
  pack.sourceInventory = pack.sourceInventory.map((source) => {
    const replacement = successorById.get(source.id);
    if (replacement == null) return source;
    replacedIds.add(source.id);
    return expectedProjectedSource(replacement);
  });
  for (const id of successorIds) {
    if (!replacedIds.has(id)) pack.sourceInventory.push(expectedProjectedSource(successorById.get(id)));
  }
  if (new Set(pack.sourceInventory.map(({ id }) => id)).size !== pack.sourceInventory.length) {
    throw new Error("Incheon canonical source inventory replacement is invalid");
  }
  for (const id of successorIds) {
    const binding = successorById.get(id);
    const newRows = rowsForSource(pack, id);
    const allNewRows = allSourceRows(pack, id);
    if (allNewRows.length !== newRows.length
      || newRows.some(({ owns, row }) => !owns(row) || row.sourceSnapshotId !== sourceSnapshotId(binding))) {
      throw new Error(`Incheon canonical successor rows are not fully replaced: ${id}`);
    }
  }
}

function replaceIncheonCanonicalSlice(canonical, projected, {
  topologySnapshot,
  topologyAdmission,
  sourceSuccessors,
}) {
  const next = structuredClone(canonical);
  const pack = requireOne(next.packs ?? [], ({ id }) => id === "capital", "canonical capital pack");
  const projectedPack = requireOne(
    projected.packs ?? [],
    ({ id }) => /^nationwide-incheon-schedule-[a-f0-9]{64}$/u.test(id ?? ""),
    "projected Incheon pack",
  );
  const before = structuredClone(pack);
  const {
    successorIds,
    successorById,
    sourceSnapshotId,
    allowedReplaySnapshotIds,
    expectedProjectedSource,
  } = validateIncheonCanonicalSourceSuccessors(sourceSuccessors);
  const { topologyOwnedLineIds, topologyScope, ownsIncheonTopologyEdge } =
    replaceIncheonCanonicalEntitiesAndTopology({
      next,
      projected,
      pack,
      projectedPack,
      before,
      topologySnapshot,
      topologyAdmission,
    });
  verifyAndReplaceIncheonCanonicalSourceInventory({
    pack,
    projectedPack,
    before,
    topologyOwnedLineIds,
    topologyScope,
    ownsIncheonTopologyEdge,
    successorIds,
    successorById,
    sourceSnapshotId,
    allowedReplaySnapshotIds,
    expectedProjectedSource,
  });
  for (const property of ["facilities", "stationFacilityEvidence", "networkEdges", "routeMapPositions",
    "serviceCalendars", "serviceCalendarDates", "transitRoutes", "transitTrips", "transitStopTimes"]) {
    if (!Array.isArray(pack[property])) throw new Error(`Incheon canonical ${property} is invalid`);
  }
  Object.assign(pack.minimumTableRows, {
    stations: pack.stations.length, station_lines: pack.stationLines.length,
    network_edges: pack.networkEdges.length, route_map_positions: pack.routeMapPositions.length,
    facilities: pack.facilities.length, station_facility_evidence: pack.stationFacilityEvidence.length,
    service_calendars: pack.serviceCalendars.length,
    service_calendar_dates: pack.serviceCalendarDates.length,
    transit_routes: pack.transitRoutes.length, transit_trips: pack.transitTrips.length,
    transit_stop_times: pack.transitStopTimes.length,
  });
  return next;
}

export function projectIncheonCanonicalReplacementSlice({
  reviewedPack,
  currentIncheonTopology,
  currentIncheonTopologyBytes,
  currentIncheonTopologyPath,
  currentIncheonAccessibility,
  currentIncheonAccessibilityBytes,
  currentIncheonTimetables,
  nextInventory,
  activationNow,
  incheonTopologyAdmission,
  nextCanonical,
}) {
  const incheonStationProjection = materializeIncheonStationInfo({
    baseFixture: reviewedPack,
    snapshot: currentIncheonTopology,
    snapshotSha256: sha256(currentIncheonTopologyBytes),
    inventory: nextInventory,
    now: activationNow,
  });
  const incheonAccessibilityProjection = materializeIncheonAccessibility({
    baseFixture: incheonStationProjection,
    accessibilitySnapshot: currentIncheonAccessibility,
    accessibilitySnapshotBytes: currentIncheonAccessibilityBytes,
    topologySnapshot: currentIncheonTopology,
    inventory: nextInventory,
    topologyMode: "registered-topology-successor",
    now: activationNow,
  });
  const incheonProjection = materializeIncheonTimetable({
    baseFixture: incheonAccessibilityProjection,
    topologySnapshot: {
      ...currentIncheonTopology,
      snapshotId: path.basename(currentIncheonTopologyPath, ".json"),
    },
    timetableSnapshots: currentIncheonTimetables,
    inventory: nextInventory,
    now: activationNow,
  });
  const incheonSourceSuccessors = [
    {
      id: "incheon-transit-station-info",
      source: requireOne(nextInventory.sources, ({ id }) => id === "incheon-transit-station-info",
        "admitted Incheon topology source"),
      snapshot: currentIncheonTopology,
      topologyAdmission: incheonTopologyAdmission,
    },
    {
      id: "incheon-transit-accessibility",
      source: requireOne(nextInventory.sources, ({ id }) => id === "incheon-transit-accessibility",
        "admitted Incheon accessibility source"),
      snapshot: currentIncheonAccessibility,
    },
    ...[1, 2].map((lineNumber) => ({
      id: `incheon-line${lineNumber}-train-timetable`,
      source: requireOne(nextInventory.sources,
        ({ id }) => id === `incheon-line${lineNumber}-train-timetable`,
        `admitted Incheon line ${lineNumber} timetable source`),
      snapshot: currentIncheonTimetables[lineNumber],
    })),
  ];
  const canonicalWithIncheon = replaceIncheonCanonicalSlice(nextCanonical, incheonProjection, {
    topologySnapshot: currentIncheonTopology,
    topologyAdmission: incheonTopologyAdmission,
    sourceSuccessors: incheonSourceSuccessors,
  });
  return { incheonProjection, canonicalWithIncheon };
}
