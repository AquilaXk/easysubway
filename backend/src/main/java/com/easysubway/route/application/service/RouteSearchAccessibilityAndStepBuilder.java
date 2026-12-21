package com.easysubway.route.application.service;

import com.easysubway.common.time.BusinessTime;
import com.easysubway.route.domain.RouteProfileWeight;
import com.easysubway.route.domain.RouteStep;
import com.easysubway.route.domain.RouteWarning;
import com.easysubway.route.domain.RouteWarningCode;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.DataConfidenceLevel;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationExit;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.SubwayLine;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

final class RouteSearchAccessibilityAndStepBuilder {

	private static final int MINUTES_PER_STATION = 2;
	private static final int METERS_PER_STATION = 900;
	private static final int ACCESSIBILITY_DATA_FRESH_DAYS = 30;

	private final LoadTransitMasterPort loadTransitMasterPort;
	private final InternalStationRoutePlanner internalStationRoutePlanner;
	private final Clock clock;

	RouteSearchAccessibilityAndStepBuilder(
		LoadTransitMasterPort loadTransitMasterPort,
		InternalStationRoutePlanner internalStationRoutePlanner,
		Clock clock
	) {
		this.loadTransitMasterPort = loadTransitMasterPort;
		this.internalStationRoutePlanner = internalStationRoutePlanner;
		this.clock = clock;
	}

	List<RouteWarning> routeWarnings(List<String> stationIds, boolean stairOnlyAccess) {
		// 출구 데이터가 없거나 확인 정도가 낮으면 사용자가 이동 전 확인할 수 있게 경고를 남긴다.
		List<RouteWarning> warnings = new ArrayList<>();
		if (stationIds.stream().anyMatch(this::hasLowAccessibilityData)) {
			warnings.add(new RouteWarning(RouteWarningCode.LOW_DATA_CONFIDENCE));
		}
		if (stairOnlyAccess) {
			warnings.add(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS));
		}
		if (stationIds.stream().anyMatch(this::hasStaleAccessibilityData)) {
			warnings.add(new RouteWarning(RouteWarningCode.STALE_ACCESSIBILITY_DATA));
		}
		return List.copyOf(warnings);
	}

	int routeAccessibilityRank(
		RoutePlan routePlan,
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight
	) {
		return accessibilityRank(routePlan.accessibilityStationIds(originStationId, destinationStationId), profileWeight);
	}

	int accessibilityRank(List<String> stationIds, RouteProfileWeight profileWeight) {
		if (profileWeight.blocksStairOnlyAccess() && hasStairOnlyAccess(stationIds)) {
			return 1;
		}
		return 0;
	}

	int routeCandidateCost(
		RoutePlan routePlan,
		String originStationId,
		String destinationStationId,
		RouteProfileWeight profileWeight
	) {
		return accessibilityAwareCost(
			routePlan.stopCount(),
			routePlan.transferCount(),
			routePlan.accessibilityStationIds(originStationId, destinationStationId),
			profileWeight
		);
	}

	int accessibilityAwareCost(
		int stopCount,
		int transferCount,
		List<String> accessibilityStationIds,
		RouteProfileWeight profileWeight
	) {
		int stairOnlyPenalty = hasStairOnlyAccess(accessibilityStationIds)
			? profileWeight.stairOnlyAccessPenalty()
			: 0;
		int lowDataPenalty = hasLowAccessibilityData(accessibilityStationIds)
			? profileWeight.lowDataConfidencePenalty()
			: 0;
		return stopCount * 3 + transferCount * profileWeight.transferPenalty() + stairOnlyPenalty + lowDataPenalty;
	}

	boolean hasLowAccessibilityData(String stationId) {
		List<StationExit> exits = stationExits(stationId);
		if (exits.isEmpty()) {
			return true;
		}
		boolean hasLowConfidenceExit = exits.stream()
			.anyMatch(exit -> exit.dataConfidence() != DataConfidenceLevel.HIGH);
		boolean hasLowConfidenceStepFreeFacility = stationFacilities(stationId).stream()
			.filter(InternalStationRoutePlanner::isStepFreeFacility)
			.anyMatch(facility -> facility.dataConfidence() != DataConfidenceLevel.HIGH);
		return hasLowConfidenceExit || hasLowConfidenceStepFreeFacility;
	}

	private boolean hasLowAccessibilityData(List<String> stationIds) {
		return stationIds.stream().anyMatch(this::hasLowAccessibilityData);
	}

	private boolean hasStaleAccessibilityData(String stationId) {
		LocalDate staleBefore = BusinessTime.today(clock).minusDays(ACCESSIBILITY_DATA_FRESH_DAYS);
		return stationFacilities(stationId).stream()
			.anyMatch(facility -> facility.lastUpdatedAt().isBefore(staleBefore));
	}

	boolean hasStairOnlyAccess(List<String> stationIds) {
		return stationIds.stream().anyMatch(this::hasStairOnlyAccess);
	}

	boolean hasStairOnlyAccess(String stationId) {
		Optional<Boolean> stairOnlyInternalEdges = internalStationRoutePlanner.hasStairOnlyInternalEdges(stationId);
		if (stairOnlyInternalEdges.isPresent()) {
			return stairOnlyInternalEdges.get();
		}

		List<StationExit> exits = stationExits(stationId);
		if (exits.isEmpty()) {
			return false;
		}
		List<StationExit> highConfidenceExits = exits.stream()
			.filter(exit -> exit.dataConfidence() == DataConfidenceLevel.HIGH)
			.toList();
		if (highConfidenceExits.isEmpty()) {
			return false;
		}
		// 차단 판단은 확인된 실제 무단차 시설만 사용하고, 확인이 더 필요한 데이터는 경고로만 노출한다.
		List<AccessibilityFacility> highConfidenceStepFreeFacilities = stationFacilities(stationId).stream()
			.filter(facility -> facility.dataConfidence() == DataConfidenceLevel.HIGH)
			.filter(InternalStationRoutePlanner::isStepFreeFacility)
			.toList();
		boolean hasUsableStepFreeExit = highConfidenceExits.stream()
			.anyMatch(exit -> isUsableStepFreeExit(exit, highConfidenceStepFreeFacilities));
		return !hasUsableStepFreeExit;
	}

	static int routeScore(RouteProfileWeight profileWeight, RoutePlan routePlan, List<RouteWarning> warnings) {
		// 점수는 시간이 아니라 상대 비용이다. 낮을수록 쉬운 경로에 가깝다.
		int trainTime = routePlan.stopCount() * 3;
		int transferPenalty = routePlan.transferCount() * profileWeight.transferPenalty();
		int lowDataPenalty = warnings.stream()
			.anyMatch(warning -> warning.code() == RouteWarningCode.LOW_DATA_CONFIDENCE)
			? profileWeight.lowDataConfidencePenalty()
			: 0;
		int stairOnlyPenalty = warnings.stream()
			.anyMatch(warning -> warning.code() == RouteWarningCode.STAIR_ONLY_ACCESS)
			? profileWeight.stairOnlyAccessPenalty()
			: 0;
		return trainTime + transferPenalty + profileWeight.baseAccessCost() + lowDataPenalty + stairOnlyPenalty;
	}

	List<RouteStep> routeSteps(
		Station origin,
		Station destination,
		RoutePlan routePlan,
		RouteProfileWeight profileWeight
	) {
		RouteAssembler routeAssembler = new RouteAssembler();
		if (routePlan.multiTransferRoute().isPresent()) {
			return routeAssembler.assemble(
				multiTransferSteps(origin, destination, routePlan.multiTransferRoute().get(), profileWeight));
		}
		if (routePlan.transferRoute().isPresent()) {
			return routeAssembler.assemble(
				transferSteps(origin, destination, routePlan.transferRoute().get(), profileWeight));
		}
		return routeAssembler.assemble(
			directLineSteps(origin, destination, routePlan.directLine().orElseThrow(), profileWeight));
	}

	private String exitGuidance(String stationId, String fallbackGuidance) {
		return recommendedStepFreeExit(stationId)
			.map(exit -> exit.name() + "의 엘리베이터를 먼저 확인하세요.")
			.orElse(fallbackGuidance);
	}

	private Optional<StationExit> recommendedStepFreeExit(String stationId) {
		return stationExits(stationId).stream()
			.filter(exit -> exit.dataConfidence() == DataConfidenceLevel.HIGH)
			.filter(RouteSearchAccessibilityAndStepBuilder::hasStepFreeExitSummary)
			.findFirst();
	}

	private static boolean hasStepFreeExitSummary(StationExit exit) {
		return exit.hasElevatorConnection() && !exit.hasStairOnlyPath();
	}

	private static boolean isUsableStepFreeExit(
		StationExit exit,
		List<AccessibilityFacility> highConfidenceStepFreeFacilities
	) {
		if (!exit.hasElevatorConnection() || exit.hasStairOnlyPath()) {
			return false;
		}
		return highConfidenceStepFreeFacilities.stream()
			.anyMatch(facility -> exit.id().equals(facility.exitId())
				&& InternalStationRoutePlanner.hasUsableStatus(facility));
	}

	private List<StationExit> stationExits(String stationId) {
		return loadTransitMasterPort.loadStationExits()
			.stream()
			.filter(exit -> exit.stationId().equals(stationId))
			.toList();
	}

	private List<AccessibilityFacility> stationFacilities(String stationId) {
		return loadTransitMasterPort.loadAccessibilityFacilities()
			.stream()
			.filter(facility -> facility.stationId().equals(stationId))
			.toList();
	}

	private List<RouteStep> directLineSteps(
		Station origin,
		Station destination,
		DirectLine directLine,
		RouteProfileWeight profileWeight
	) {
		String displayLine = displayLineName(directLine.line());
		boolean originIncludesStairs = hasStairOnlyAccess(origin.id());
		boolean destinationIncludesStairs = hasStairOnlyAccess(destination.id());
		AccessGraphRouter accessGraphRouter = new AccessGraphRouter();
		AccessPath entryAccess = accessGraphRouter.entryAccess(
			origin.id(), directLine.line().id(), originIncludesStairs, profileWeight);
		AccessPath egressAccess = accessGraphRouter.egressAccess(
			destination.id(), directLine.line().id(), destinationIncludesStairs, profileWeight);
		return List.of(
			new RouteStep(
				1,
				"entry",
				origin.nameKo() + "역에서 " + displayLine + " 승강장으로 이동",
				profileWeight.entryGuidance(),
				directLine.line().id(),
				directLine.line().name(),
				origin.id(),
				origin.id(),
				entryAccess.estimatedMinutes(),
				entryAccess.distanceMeters(),
				entryAccess.includesStairs(),
				true
			),
			new RouteStep(
				2,
				"ride",
				directLine.line().name() + "으로 " + destination.nameKo() + "역까지 이동",
				directLine.stopCount() + "개 역을 이동합니다. 환승은 없습니다.",
				directLine.line().id(),
				directLine.line().name(),
				origin.id(),
				destination.id(),
				trainEstimatedMinutes(directLine.stopCount()),
				trainDistanceMeters(directLine.stopCount()),
				false,
				false
			),
			new RouteStep(
				3,
				"exit",
				destination.nameKo() + "역에서 출구 접근성 정보를 확인",
				exitGuidance(destination.id(), profileWeight.exitGuidance()),
				directLine.line().id(),
				directLine.line().name(),
				destination.id(),
				destination.id(),
				egressAccess.estimatedMinutes(),
				egressAccess.distanceMeters(),
				egressAccess.includesStairs(),
				true
			)
		);
	}

	private List<RouteStep> transferSteps(
		Station origin,
		Station destination,
		TransferRoute route,
		RouteProfileWeight profileWeight
	) {
		String firstDisplayLine = displayLineName(route.firstLine());
		String secondDisplayLine = displayLineName(route.secondLine());
		boolean originIncludesStairs = hasStairOnlyAccess(origin.id());
		boolean transferIncludesStairs = hasStairOnlyAccess(route.transferStation().id());
		boolean destinationIncludesStairs = hasStairOnlyAccess(destination.id());
		AccessGraphRouter accessGraphRouter = new AccessGraphRouter();
		StationPathwayRouter stationPathwayRouter = new StationPathwayRouter();
		AccessPath entryAccess = accessGraphRouter.entryAccess(
			origin.id(), route.firstLine().id(), originIncludesStairs, profileWeight);
		AccessPath transferAccess = stationPathwayRouter.transferPath(
			route.transferStation().id(),
			route.firstLine().id(),
			route.secondLine().id(),
			transferIncludesStairs,
			profileWeight
		);
		AccessPath egressAccess = accessGraphRouter.egressAccess(
			destination.id(), route.secondLine().id(), destinationIncludesStairs, profileWeight);
		return List.of(
			new RouteStep(
				1,
				"entry",
				origin.nameKo() + "역에서 " + firstDisplayLine + " 승강장으로 이동",
				profileWeight.entryGuidance(),
				route.firstLine().id(),
				route.firstLine().name(),
				origin.id(),
				origin.id(),
				entryAccess.estimatedMinutes(),
				entryAccess.distanceMeters(),
				entryAccess.includesStairs(),
				true
			),
			new RouteStep(
				2,
				"ride",
				route.firstLine().name() + "으로 " + route.transferStation().nameKo() + "역까지 이동",
				route.firstSegmentStopCount() + "개 역을 이동한 뒤 환승합니다.",
				route.firstLine().id(),
				route.firstLine().name(),
				origin.id(),
				route.transferStation().id(),
				trainEstimatedMinutes(route.firstSegmentStopCount()),
				trainDistanceMeters(route.firstSegmentStopCount()),
				false,
				false
			),
			new RouteStep(
				3,
				"transfer",
				route.transferStation().nameKo() + "역에서 " + secondDisplayLine + " 승강장으로 환승",
				route.transferStation().nameKo() + "의 엘리베이터와 계단 없는 연결 동선을 먼저 확인합니다.",
				route.secondLine().id(),
				route.secondLine().name(),
				route.transferStation().id(),
				route.transferStation().id(),
				transferAccess.estimatedMinutes(),
				transferAccess.distanceMeters(),
				transferAccess.includesStairs(),
				true
			),
			new RouteStep(
				4,
				"ride",
				route.secondLine().name() + "으로 " + destination.nameKo() + "역까지 이동",
				route.secondSegmentStopCount() + "개 역을 이동합니다.",
				route.secondLine().id(),
				route.secondLine().name(),
				route.transferStation().id(),
				destination.id(),
				trainEstimatedMinutes(route.secondSegmentStopCount()),
				trainDistanceMeters(route.secondSegmentStopCount()),
				false,
				false
			),
			new RouteStep(
				5,
				"exit",
				destination.nameKo() + "역에서 출구 접근성 정보를 확인",
				exitGuidance(destination.id(), profileWeight.exitGuidance()),
				route.secondLine().id(),
				route.secondLine().name(),
				destination.id(),
				destination.id(),
				egressAccess.estimatedMinutes(),
				egressAccess.distanceMeters(),
				egressAccess.includesStairs(),
				true
			)
		);
	}

	private List<RouteStep> multiTransferSteps(
		Station origin,
		Station destination,
		MultiTransferRoute route,
		RouteProfileWeight profileWeight
	) {
		List<RouteStep> steps = new ArrayList<>();
		AccessGraphRouter accessGraphRouter = new AccessGraphRouter();
		StationPathwayRouter stationPathwayRouter = new StationPathwayRouter();
		RouteSegment firstSegment = route.segments().getFirst();
		RouteSegment lastSegment = route.segments().getLast();
		SubwayLine firstLine = route.line(firstSegment.lineId());
		SubwayLine lastLine = route.line(lastSegment.lineId());
		AccessPath entryAccess = accessGraphRouter.entryAccess(
			origin.id(),
			firstSegment.lineId(),
			hasStairOnlyAccess(origin.id()),
			profileWeight
		);
		steps.add(new RouteStep(
			1,
			"entry",
			origin.nameKo() + "역에서 " + displayLineName(firstLine) + " 승강장으로 이동",
			profileWeight.entryGuidance(),
			firstLine.id(),
			firstLine.name(),
			origin.id(),
			origin.id(),
			entryAccess.estimatedMinutes(),
			entryAccess.distanceMeters(),
			entryAccess.includesStairs(),
			true
		));
		for (int index = 0; index < route.segments().size(); index++) {
			RouteSegment segment = route.segments().get(index);
			SubwayLine line = route.line(segment.lineId());
			Station fromStation = route.station(segment.fromStationId());
			Station toStation = route.station(segment.toStationId());
			steps.add(new RouteStep(
				steps.size() + 1,
				"ride",
				line.name() + "으로 " + toStation.nameKo() + "역까지 이동",
				segment.stopCount() + "개 역을 이동합니다.",
				line.id(),
				line.name(),
				fromStation.id(),
				toStation.id(),
				trainEstimatedMinutes(segment.stopCount()),
				trainDistanceMeters(segment.stopCount()),
				false,
				false
			));
			if (index == route.segments().size() - 1) {
				continue;
			}
			RouteSegment nextSegment = route.segments().get(index + 1);
			SubwayLine nextLine = route.line(nextSegment.lineId());
			AccessPath transferAccess = stationPathwayRouter.transferPath(
				toStation.id(),
				line.id(),
				nextLine.id(),
				hasStairOnlyAccess(toStation.id()),
				profileWeight
			);
			steps.add(new RouteStep(
				steps.size() + 1,
				"transfer",
				toStation.nameKo() + "역에서 " + displayLineName(nextLine) + " 승강장으로 환승",
				toStation.nameKo() + "의 엘리베이터와 계단 없는 연결 동선을 먼저 확인합니다.",
				nextLine.id(),
				nextLine.name(),
				toStation.id(),
				toStation.id(),
				transferAccess.estimatedMinutes(),
				transferAccess.distanceMeters(),
				transferAccess.includesStairs(),
				true
			));
		}
		AccessPath egressAccess = accessGraphRouter.egressAccess(
			destination.id(),
			lastSegment.lineId(),
			hasStairOnlyAccess(destination.id()),
			profileWeight
		);
		steps.add(new RouteStep(
			steps.size() + 1,
			"exit",
			destination.nameKo() + "역에서 출구 접근성 정보를 확인",
			exitGuidance(destination.id(), profileWeight.exitGuidance()),
			lastLine.id(),
			lastLine.name(),
			destination.id(),
			destination.id(),
			egressAccess.estimatedMinutes(),
			egressAccess.distanceMeters(),
			egressAccess.includesStairs(),
			true
		));
		return List.copyOf(steps);
	}

	private static int trainEstimatedMinutes(int stopCount) {
		return Math.max(1, stopCount) * MINUTES_PER_STATION;
	}

	private static int trainDistanceMeters(int stopCount) {
		return Math.max(1, stopCount) * METERS_PER_STATION;
	}

	private static String displayLineName(SubwayLine line) {
		String lineCode = line.lineCode();
		if (lineCode != null && !lineCode.isBlank() && lineCode.chars().allMatch(Character::isDigit)) {
			return lineCode + "호선";
		}
		return line.name();
	}

	record DirectLine(
		SubwayLine line,
		StationLine origin,
		StationLine destination
	) {

		int stopCount() {
			return Math.abs(origin.sequence() - destination.sequence());
		}
	}

	record RoutePlan(
		Optional<DirectLine> directLine,
		Optional<TransferRoute> transferRoute,
		Optional<MultiTransferRoute> multiTransferRoute
	) {

		static RoutePlan direct(DirectLine directLine) {
			return new RoutePlan(Optional.of(directLine), Optional.empty(), Optional.empty());
		}

		static RoutePlan transfer(TransferRoute transferRoute) {
			return new RoutePlan(Optional.empty(), Optional.of(transferRoute), Optional.empty());
		}

		static RoutePlan multiTransfer(MultiTransferRoute multiTransferRoute) {
			return new RoutePlan(Optional.empty(), Optional.empty(), Optional.of(multiTransferRoute));
		}

		String lineId() {
			return directLine
				.map(direct -> direct.line().id())
				.orElseGet(() -> transferRoute
					.map(route -> route.firstLine().id() + "/" + route.secondLine().id())
					.orElseGet(() -> multiTransferRoute.map(MultiTransferRoute::lineId).orElseThrow()));
		}

		String lineName() {
			return directLine
				.map(direct -> direct.line().name())
				.orElseGet(() -> transferRoute
					.map(route -> route.firstLine().name() + " / " + route.secondLine().name())
					.orElseGet(() -> multiTransferRoute.map(MultiTransferRoute::lineName).orElseThrow()));
		}

		int stopCount() {
			return directLine
				.map(DirectLine::stopCount)
				.orElseGet(() -> transferRoute
					.map(TransferRoute::stopCount)
					.orElseGet(() -> multiTransferRoute.map(MultiTransferRoute::stopCount).orElseThrow()));
		}

		int transferCount() {
			return multiTransferRoute.map(MultiTransferRoute::transferCount)
				.orElseGet(() -> transferRoute.isPresent() ? 1 : 0);
		}

		List<String> accessibilityStationIds(String originStationId, String destinationStationId) {
			return transferRoute
				.map(route -> List.of(originStationId, route.transferStation().id(), destinationStationId))
				.orElseGet(() -> multiTransferRoute
					.map(route -> route.accessibilityStationIds(originStationId, destinationStationId))
					.orElseGet(() -> List.of(originStationId, destinationStationId)));
		}
	}

	record RouteSegment(
		StationLine from,
		StationLine to
	) {

		String lineId() {
			return from.lineId();
		}

		String fromStationId() {
			return from.stationId();
		}

		String toStationId() {
			return to.stationId();
		}

		int stopCount() {
			return Math.abs(from.sequence() - to.sequence());
		}
	}

	record MultiTransferRoute(
		List<RouteSegment> segments,
		Map<String, SubwayLine> linesById,
		Map<String, Station> stationsById
	) {

		MultiTransferRoute {
			segments = List.copyOf(segments);
			linesById = Map.copyOf(linesById);
			stationsById = Map.copyOf(stationsById);
		}

		String lineId() {
			return segments.stream()
				.map(RouteSegment::lineId)
				.collect(Collectors.joining("/"));
		}

		String lineName() {
			return segments.stream()
				.map(segment -> line(segment.lineId()).name())
				.collect(Collectors.joining(" / "));
		}

		int stopCount() {
			return segments.stream()
				.mapToInt(RouteSegment::stopCount)
				.sum();
		}

		int transferCount() {
			return Math.max(0, segments.size() - 1);
		}

		SubwayLine line(String lineId) {
			return linesById.get(lineId);
		}

		Station station(String stationId) {
			return stationsById.get(stationId);
		}

		List<String> accessibilityStationIds(String originStationId, String destinationStationId) {
			List<String> stationIds = new ArrayList<>();
			stationIds.add(originStationId);
			for (int index = 0; index < segments.size() - 1; index++) {
				stationIds.add(segments.get(index).toStationId());
			}
			stationIds.add(destinationStationId);
			return List.copyOf(stationIds);
		}
	}
}

enum AccessNoPathReason {
	BLOCKED,
	UNKNOWN,
	UNSUPPORTED,
	NO_DATA
}

record AccessPath(
	int estimatedMinutes,
	int distanceMeters,
	boolean includesStairs,
	String stairAccessState,
	List<String> evidenceSources,
	AccessNoPathReason noPathReason,
	List<String> reasonCodes
) {

	static AccessPath found(
		int estimatedMinutes,
		int distanceMeters,
		boolean includesStairs,
		String stationId,
		String lineId,
		String evidenceKind
	) {
		List<String> evidenceSources = new ArrayList<>();
		evidenceSources.add("station:" + stationId);
		if (lineId != null && !lineId.isBlank()) {
			evidenceSources.add("line:" + lineId);
		}
		evidenceSources.add("access:" + evidenceKind);
		return new AccessPath(
			estimatedMinutes,
			distanceMeters,
			includesStairs,
			includesStairs ? "STAIR_ONLY" : "UNKNOWN",
			List.copyOf(evidenceSources),
			null,
			List.of()
		);
	}

	static AccessPath transfer(
		String stationId,
		String fromLineId,
		String toLineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		return new AccessPath(
			profileWeight.profiledMinutes(360),
			260,
			includesStairs,
			includesStairs ? "STAIR_ONLY" : "UNKNOWN",
			List.of("station:" + stationId, "transfer:" + fromLineId + ":" + toLineId, "access:transfer"),
			null,
			List.of()
		);
	}

	static AccessPath blocked(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.BLOCKED, reasonCodes);
	}

	static AccessPath unknown(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.UNKNOWN, reasonCodes);
	}

	static AccessPath unsupported(List<String> reasonCodes) {
		return noPath(AccessNoPathReason.UNSUPPORTED, reasonCodes);
	}

	static AccessPath noData() {
		return noPath(AccessNoPathReason.NO_DATA, List.of("NO_DATA"));
	}

	private static AccessPath noPath(AccessNoPathReason reason, List<String> reasonCodes) {
		return new AccessPath(0, 0, false, "UNKNOWN", List.of(), reason, List.copyOf(reasonCodes));
	}
}

final class AccessGraphRouter {

	AccessPath entryAccess(
		String stationId,
		String lineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.found(profileWeight.profiledMinutes(240), 180, includesStairs, stationId, lineId, "entry");
	}

	AccessPath egressAccess(
		String stationId,
		String lineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.found(profileWeight.profiledMinutes(180), 120, includesStairs, stationId, lineId, "egress");
	}

	AccessPath generatedConnector(String edgeId, RouteProfileWeight profileWeight) {
		if (profileWeight.blocksStairOnlyAccess()) {
			return AccessPath.unknown(List.of("GENERATED_CONNECTOR_UNVERIFIED"));
		}
		return AccessPath.found(0, 0, false, edgeId, "", "generated");
	}
}

final class StationPathwayRouter {

	AccessPath transferPath(
		String stationId,
		String fromLineId,
		String toLineId,
		boolean includesStairs,
		RouteProfileWeight profileWeight
	) {
		if (profileWeight.blocksStairOnlyAccess() && includesStairs) {
			return AccessPath.blocked(List.of("STAIR_ONLY_ACCESS"));
		}
		return AccessPath.transfer(stationId, fromLineId, toLineId, includesStairs, profileWeight);
	}
}

final class RouteAssembler {

	List<RouteStep> assemble(List<RouteStep> steps) {
		// ponytail: keep this boundary thin until E/F add schedule and realtime inputs.
		return List.copyOf(steps);
	}
}
