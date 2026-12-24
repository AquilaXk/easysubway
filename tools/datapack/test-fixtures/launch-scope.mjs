export function launchScope({
  targets = "tools/datapack/nationwide-coverage-targets.json",
  targetsSha256 = "e".repeat(64),
} = {}) {
  const regions = ["busan", "capital", "daegu", "daejeon", "gwangju"];
  const stations = ["station-a", "station-b"];
  const facilities = ["ELEVATOR", "ESCALATOR", "WHEELCHAIR_LIFT"];
  return {
    verifiedAccessibilityScope: {
      id: "fixture-accessibility-v1",
      requiredRowIds: stations.flatMap((station) => facilities.map((facility) => `${station}|fixture-line|${facility}`)),
      includedStationIds: stations, includedLineIds: ["fixture-line"], requiredFacilityTypes: facilities,
    },
    supportScope: { id: "fixture-routing-v1", regionIds: [...regions] },
    routingLaunchScope: {
      id: "fixture-routing-v1", regionIds: [...regions],
      operatorIds: ["fixture-operator"], lineIds: ["fixture-line"], serviceIds: ["SUBWAY"],
      baseRoutingStationIds: ["station-a"], requiredTransferStationIds: ["station-b"],
      requiredBaseEdgeIds: ["edge-a"], requiredTransferEdgeIds: ["edge-b"],
      admittedStationEvidenceRequired: true, sourceDerivedConnectionEdgeEvidenceRequired: true,
    },
    nationwideRoadmapScope: {
      id: "fixture-nationwide-v1", targets, launchRequiredCount: regions.length, blocksRoutingLaunch: true,
    },
    nationwideFinalLaunchScope: {
      id: "nationwide_final_launch_v1",
      targets,
      targetsSha256,
      activeLaunchRequiredDomains: [
        "station_line_membership",
        "route_graph_topology",
        "accessibility_facilities",
        "realtime_arrivals",
        "schedule_timetable",
        "route_map_positions",
      ],
      launchRequiredCount: regions.length,
      requiredMissingCount: 0,
      blocksRoutingLaunch: true,
    },
    identityMatrix: {
      requiredSharedFields: ["canonicalStationVersion", "corridorId", "serviceId", "lineageId", "schemaVersion"],
      differentArtifactHashesAllowed: true,
    },
  };
}
