export function validateSourceInventory(inventory, valuePath, errors) {
  if (inventory == null || typeof inventory !== "object" || Array.isArray(inventory)
    || !Array.isArray(inventory.sources)) return;
  for (const [index, source] of inventory.sources.entries()) {
    if (source == null || typeof source !== "object" || Array.isArray(source)) continue;
    const path = `${valuePath}: $.sources.${index}`;
    const sourceDomains = new Set(Array.isArray(source.coverageScope?.sourceDomains)
      ? source.coverageScope.sourceDomains : []);
    const requiresTopology = sourceDomains.has("route_graph_topology");
    const requiresSchedule = sourceDomains.has("schedule_timetable");
    const requiresMembership = sourceDomains.has("station_line_membership");
    const requiresRouteMap = sourceDomains.has("route_map_positions");
    const requiresStationExits = sourceDomains.has("station_exits");
    const requiresAccessibility = sourceDomains.has("accessibility_facilities");
    const legacyAccessibilityEvidence = source.accessibilityAdmissionEvidence != null;
    const registeredAccessibilityEvidence = source.registrationEvidence != null;
    const approvedPipelineAdmissionEvidence = source.admissionEvidence?.artifactKind === "source-admission-pipeline-evidence-summary"
      && source.admissionEvidence?.decision === "APPROVED"
      && source.admissionEvidence?.quotaEvidence?.productionUseAllowed === true;
    if (registeredAccessibilityEvidence) {
      const admission = source.admissionEvidence;
      const registration = source.registrationEvidence;
      const sameSnapshot = admission?.snapshotId === registration?.snapshotId;
      const snapshotMatches = sameSnapshot
        ? (admission.sampleEvidenceHash === registration.contentSha256
          && admission.rawSha256 === registration.snapshotRawSha256)
        : (typeof registration?.snapshotId === "string"
          && typeof admission?.snapshotId === "string"
          && registration.snapshotId.startsWith(`${source.id}-`)
          && registration.snapshotId > admission.snapshotId
          && /^[0-9a-f]{64}$/.test(registration.contentSha256 ?? "")
          && /^[0-9a-f]{64}$/.test(registration.snapshotRawSha256 ?? ""));
      if (source.id !== "incheon-transit-accessibility"
        || admission?.artifactKind !== "source-admission-pipeline-evidence-summary"
        || admission.issue !== 622
        || admission.candidateId !== source.id
        || admission.sourceId !== source.id
        || admission.decision !== "APPROVED"
        || admission.approvedBy !== "AquilaXk"
        || !snapshotMatches
        || admission.adminReviewRecordHash !== registration.adminReviewRecordHash
        || registration.sourceId !== source.id
        || !registration.rawObjectUri?.startsWith("oci://")) {
        errors.push(`${path}.registrationEvidence: receipt-bound accessibility identity가 admission과 일치해야 한다`);
      }
      if (legacyAccessibilityEvidence) {
        errors.push(`${path}.accessibilityAdmissionEvidence: receipt-bound registration과 legacy evidence는 공존할 수 없다`);
      }
    }
    if (source.productionUseAllowed === true && requiresTopology
      && source.topologyAdmissionEvidence == null && source.capitalTopologyAdmissionEvidence == null) {
      errors.push(`${path}.topologyAdmissionEvidence: route_graph_topology production 승인은 topologyAdmissionEvidence가 필요하다`);
    }
    if (source.productionUseAllowed === true && requiresSchedule
      && source.scheduleAdmissionEvidence == null && source.retainedScheduleAdmissionEvidence == null) {
      errors.push(`${path}.scheduleAdmissionEvidence: schedule_timetable production 승인은 scheduleAdmissionEvidence가 필요하다`);
    }
    if (source.productionUseAllowed === true && requiresMembership
      && source.membershipAdmissionEvidence == null && source.membershipCoverageEvidence == null) {
      errors.push(`${path}.membershipAdmissionEvidence: station_line_membership production 승인은 membershipAdmissionEvidence가 필요하다`);
    }
    if (source.productionUseAllowed === true && requiresRouteMap && source.routeMapAdmissionEvidence == null) {
      errors.push(`${path}.routeMapAdmissionEvidence: route_map_positions production 승인은 routeMapAdmissionEvidence가 필요하다`);
    }
    if (source.productionUseAllowed === true && requiresStationExits && source.stationExitAdmissionEvidence == null) {
      errors.push(`${path}.stationExitAdmissionEvidence: station_exits production 승인은 stationExitAdmissionEvidence가 필요하다`);
    }
    const approvedPipelineAccessibilitySourceIds = new Set([
      "kric-station-platform",
      "kric-station-toilet",
    ]);
    if (source.productionUseAllowed === true && requiresAccessibility
      && !legacyAccessibilityEvidence && !registeredAccessibilityEvidence
      && !(approvedPipelineAdmissionEvidence && approvedPipelineAccessibilitySourceIds.has(source.id))) {
      errors.push(`${path}.accessibilityAdmissionEvidence: accessibility_facilities production 승인은 admission evidence가 필요하다`);
    }
    if (source.productionUseAllowed === true && !requiresTopology && !requiresSchedule && !requiresMembership
      && !requiresRouteMap && !requiresStationExits && !requiresAccessibility
      && source.topologyAdmissionEvidence == null && source.scheduleAdmissionEvidence == null
      && source.membershipAdmissionEvidence == null && source.routeMapAdmissionEvidence == null
      && source.stationExitAdmissionEvidence == null
      && !legacyAccessibilityEvidence && !registeredAccessibilityEvidence
      && !approvedPipelineAdmissionEvidence
      && source.capitalTopologyAdmissionEvidence == null
      && source.retainedScheduleAdmissionEvidence == null
      && source.membershipCoverageEvidence == null
      && source.transferAdmissionEvidence == null) {
      errors.push(`${path}.productionUseAllowed: true는 production admission evidence가 필요하다`);
    }
    if (source.topologyAdmissionEvidence != null && !requiresTopology) {
      errors.push(`${path}.topologyAdmissionEvidence: route_graph_topology source domain이 필요하다`);
    }
    if (source.scheduleAdmissionEvidence != null && !requiresSchedule) {
      errors.push(`${path}.scheduleAdmissionEvidence: schedule_timetable source domain이 필요하다`);
    }
    if (source.membershipAdmissionEvidence != null && !requiresMembership) {
      errors.push(`${path}.membershipAdmissionEvidence: station_line_membership source domain이 필요하다`);
    }
    if (source.routeMapAdmissionEvidence != null && !requiresRouteMap) {
      errors.push(`${path}.routeMapAdmissionEvidence: route_map_positions source domain이 필요하다`);
    }
    if (source.stationExitAdmissionEvidence != null && !requiresStationExits) {
      errors.push(`${path}.stationExitAdmissionEvidence: station_exits source domain이 필요하다`);
    }
    if (source.accessibilityAdmissionEvidence != null && !requiresAccessibility) {
      errors.push(`${path}.accessibilityAdmissionEvidence: accessibility_facilities source domain이 필요하다`);
    }
    if (registeredAccessibilityEvidence && !requiresAccessibility) {
      errors.push(`${path}.registrationEvidence: accessibility_facilities source domain이 필요하다`);
    }
    if (source.topologyAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.topologyAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (source.scheduleAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.scheduleAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (source.membershipAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.membershipAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (source.routeMapAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.routeMapAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (source.stationExitAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.stationExitAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (source.accessibilityAdmissionEvidence != null && source.productionUseAllowed !== true) {
      errors.push(`${path}.accessibilityAdmissionEvidence: productionUseAllowed true가 필요하다`);
    }
    if (registeredAccessibilityEvidence && source.productionUseAllowed !== true) {
      errors.push(`${path}.registrationEvidence: productionUseAllowed true가 필요하다`);
    }
  }
}

export function validateDatapackIndex(index, valuePath, errors) {
  if (index == null || typeof index !== "object" || Array.isArray(index)) return;
  for (const field of ["builtAt", "qualityAsOf", "freshnessExpiresAt"]) {
    const value = index[field];
    const millis = typeof value === "string" ? Date.parse(value) : Number.NaN;
    if (!Number.isFinite(millis) || new Date(millis).toISOString() !== value) {
      errors.push(`${valuePath}: ${field}은 유효한 UTC 시각이어야 한다`);
    }
  }
  const hasBundledReleaseSequence = index.bundledReleaseSequence !== undefined;
  const hasBundledManifestSha256 = index.bundledManifestSha256 !== undefined;
  if (hasBundledReleaseSequence !== hasBundledManifestSha256) {
    errors.push(`${valuePath}: bundledReleaseSequence와 bundledManifestSha256은 함께 있어야 한다`);
  }
  if (
    hasBundledReleaseSequence &&
    (!Number.isSafeInteger(index.bundledReleaseSequence) || index.bundledReleaseSequence < 1)
  ) {
    errors.push(`${valuePath}: bundledReleaseSequence는 양의 정수여야 한다`);
  }
  if (
    hasBundledManifestSha256 &&
    !/^[0-9a-f]{64}$/.test(String(index.bundledManifestSha256))
  ) {
    errors.push(`${valuePath}: bundledManifestSha256은 64자 소문자 sha256이어야 한다`);
  }
}

export function validateDatapackManifest(manifest, valuePath, errors) {
  if ((manifest.manifestVersion ?? 1) === 1 && manifest.activePack === undefined) {
    errors.push(`${valuePath}: manifestVersion 1은 activePack이 필요하다`);
  }
  if (manifest.manifestVersion === 2) {
    for (const key of ["signature", "keyId", "channel", "releaseSequence", "publishedAt", "expiresAt"]) {
      if (!(key in manifest)) errors.push(`${valuePath}: manifestVersion 2는 ${key}이 필요하다`);
    }
  }
  const rolloutPercentage = manifest.rollout?.percentage;
  if (rolloutPercentage !== undefined && rolloutPercentage > 100) {
    errors.push(`${valuePath}: rollout.percentage는 100 이하여야 한다`);
  }
}
