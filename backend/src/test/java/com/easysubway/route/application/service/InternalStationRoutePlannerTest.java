package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.in.SearchInternalRouteCommand;
import com.easysubway.route.domain.InvalidRouteSearchException;
import com.easysubway.route.domain.RouteNotFoundException;
import com.easysubway.route.domain.RouteSearchStatus;
import com.easysubway.route.domain.RouteWarningCode;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.AccessibilityFacilityStatus;
import com.easysubway.transit.domain.AccessibilityFacilityType;
import com.easysubway.transit.domain.DataConfidenceLevel;
import com.easysubway.transit.domain.DataQualityLevel;
import com.easysubway.transit.domain.DataSourceType;
import com.easysubway.transit.domain.RouteEdge;
import com.easysubway.transit.domain.RouteEdgeType;
import com.easysubway.transit.domain.RouteNode;
import com.easysubway.transit.domain.RouteNodeType;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationExit;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.StationNotFoundException;
import com.easysubway.transit.domain.SubwayLine;
import com.easysubway.transit.domain.TransitOperator;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("역 내부 경로 planner")
class InternalStationRoutePlannerTest {

	private static final String STATION_ID = "station-a";

	@Test
	@DisplayName("명령 필수값과 역·노드 존재를 검증한다")
	void rejectsInvalidCommandsAndMissingStationsOrNodes() {
		var port = new TestPort().withStation(station(STATION_ID, "출발역", true));
		var planner = new InternalStationRoutePlanner(port);

		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(null, "from", "to", MobilityType.SENIOR)))
			.isInstanceOf(InvalidRouteSearchException.class)
			.hasMessage("역을 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(" ", "from", "to", MobilityType.SENIOR)))
			.hasMessage("역을 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, null, "to", MobilityType.SENIOR)))
			.hasMessage("출발 노드를 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, " ", "to", MobilityType.SENIOR)))
			.hasMessage("출발 노드를 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", null, MobilityType.SENIOR)))
			.hasMessage("도착 노드를 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", " ", MobilityType.SENIOR)))
			.hasMessage("도착 노드를 선택해야 합니다.");
		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", null)))
			.hasMessage("이동 유형을 선택해야 합니다.");

		assertThatThrownBy(() -> planner.searchInternalRoute(
			new SearchInternalRouteCommand("missing", "from", "to", MobilityType.SENIOR)))
			.isInstanceOf(StationNotFoundException.class);
		var inactiveOnly = new InternalStationRoutePlanner(
			new TestPort().withStation(station(STATION_ID, "출발역", false)));
		assertThatThrownBy(() -> inactiveOnly.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.SENIOR)))
			.isInstanceOf(StationNotFoundException.class);

		var withNodes = new TestPort()
			.withStation(station(STATION_ID, "출발역", true))
			.withNode(node("from", STATION_ID, null, "출발"))
			.withNode(node("to", STATION_ID, null, "도착"));
		var nodePlanner = new InternalStationRoutePlanner(withNodes);
		assertThatThrownBy(() -> nodePlanner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "missing", "to", MobilityType.SENIOR)))
			.isInstanceOf(RouteNotFoundException.class);
		assertThatThrownBy(() -> nodePlanner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "missing", MobilityType.SENIOR)))
			.isInstanceOf(RouteNotFoundException.class);
		assertThatThrownBy(() -> nodePlanner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "from", MobilityType.SENIOR)))
			.isInstanceOf(InvalidRouteSearchException.class)
			.hasMessage("출발 노드와 도착 노드가 달라야 합니다.");
		assertThatThrownBy(() -> nodePlanner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.SENIOR)))
			.isInstanceOf(RouteNotFoundException.class);
		assertThatThrownBy(() -> nodePlanner.searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR)))
			.isInstanceOf(RouteNotFoundException.class);
	}

	@Test
	@DisplayName("계단·엘리베이터·에스컬레이터·일반 동선을 각 안내 문구와 경고로 반환한다")
	void returnsFoundPathsWithGuidanceTypesAndWarnings() {
		var port = basePort()
			.withoutFacilities()
			.withEdge(edge("plain", "from", "to", RouteEdgeType.WALK, 10, 15,
				false, false, false, 1, 5, 95, true));
		var result = new InternalStationRoutePlanner(port).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.SENIOR));
		assertThat(result.status()).isEqualTo(RouteSearchStatus.FOUND);
		assertThat(result.totalDistanceMeters()).isEqualTo(10);
		assertThat(result.totalEstimatedSeconds()).isEqualTo(15);
		assertThat(result.steps()).singleElement().satisfies(step -> {
			assertThat(step.guidance()).isEqualTo("출발에서 도착까지 이동합니다.");
			assertThat(step.includesStairs()).isFalse();
		});
		assertThat(result.warnings()).isEmpty();

		var stairPort = basePort()
			.withoutFacilities()
			.withEdge(edge("stair", "from", "to", RouteEdgeType.STAIR, 20, 30,
				true, false, false, 3, 2, 70, true));
		var stairResult = new InternalStationRoutePlanner(stairPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.STROLLER));
		assertThat(stairResult.warnings()).extracting("code")
			.containsExactly(RouteWarningCode.STAIR_ONLY_ACCESS, RouteWarningCode.LOW_DATA_CONFIDENCE);
		assertThat(stairResult.steps().getFirst().guidance())
			.isEqualTo("출발에서 도착까지 계단 포함 구간입니다.");
		assertThat(stairResult.steps().getFirst().slopeLevel()).isEqualTo(3);
		assertThat(stairResult.steps().getFirst().widthLevel()).isEqualTo(2);
		assertThat(stairResult.steps().getFirst().reliabilityScore()).isEqualTo(70);

		var escalatorPort = basePort()
			.withoutFacilities()
			.withEdge(edge("escalator", "from", "to", RouteEdgeType.ESCALATOR, 25, 35,
				false, false, true, 1, 4, 90, true));
		var escalatorResult = new InternalStationRoutePlanner(escalatorPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.PREGNANT));
		assertThat(escalatorResult.steps().getFirst().guidance())
			.isEqualTo("출발에서 도착까지 에스컬레이터 연결을 확인합니다.");
		assertThat(escalatorResult.warnings()).isEmpty();

		var elevatorPort = basePort()
			.withFacility(facility("facility-to", STATION_ID, "to",
				AccessibilityFacilityType.ELEVATOR, AccessibilityFacilityStatus.NORMAL,
				DataConfidenceLevel.HIGH))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 88, true));
		var elevatorResult = new InternalStationRoutePlanner(elevatorPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR));
		assertThat(elevatorResult.status()).isEqualTo(RouteSearchStatus.FOUND);
		assertThat(elevatorResult.steps().getFirst().guidance())
			.isEqualTo("출발에서 도착까지 엘리베이터 연결을 이용합니다.");
		assertThat(elevatorResult.steps().getFirst().requiresElevator()).isTrue();
	}

	@Test
	@DisplayName("휠체어는 계단·에스컬레이터·사용 불가 엘리베이터 동선을 차단하거나 거부한다")
	void wheelchairBlocksOrRejectsUnusableStairFreePaths() {
		var stairPort = basePort()
			.withoutFacilities()
			.withEdge(edge("stair", "from", "to", RouteEdgeType.STAIR, 20, 30,
				true, false, false, 1, 5, 95, true));
		var blocked = new InternalStationRoutePlanner(stairPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR));
		assertThat(blocked.status()).isEqualTo(RouteSearchStatus.BLOCKED);
		assertThat(blocked.steps()).isEmpty();
		assertThat(blocked.totalDistanceMeters()).isZero();
		assertThat(blocked.totalEstimatedSeconds()).isZero();
		assertThat(blocked.warnings()).extracting("code").containsExactly(RouteWarningCode.STAIR_ONLY_ACCESS);
		assertThat(blocked.blockedReasons()).containsExactly("계단 없는 내부 이동 경로를 찾을 수 없습니다.");

		var escalatorPort = basePort()
			.withoutFacilities()
			.withEdge(edge("escalator", "from", "to", RouteEdgeType.ESCALATOR, 20, 30,
				false, false, true, 1, 5, 95, true));
		var escalatorBlocked = new InternalStationRoutePlanner(escalatorPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR));
		assertThat(escalatorBlocked.status()).isEqualTo(RouteSearchStatus.BLOCKED);

		var brokenElevatorPort = basePort()
			.withFacility(facility("facility-to", STATION_ID, "to",
				AccessibilityFacilityType.ELEVATOR, AccessibilityFacilityStatus.BROKEN,
				DataConfidenceLevel.HIGH))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(brokenElevatorPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR))
			.status()).isEqualTo(RouteSearchStatus.BLOCKED);

		var noFacilityPort = basePort()
			.withoutFacilities()
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(noFacilityPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR))
			.status()).isEqualTo(RouteSearchStatus.BLOCKED);

		var lowConfidencePort = basePort()
			.withFacility(facility("facility-from", STATION_ID, "from",
				AccessibilityFacilityType.ELEVATOR, AccessibilityFacilityStatus.NORMAL,
				DataConfidenceLevel.LOW))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(lowConfidencePort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR))
			.status()).isEqualTo(RouteSearchStatus.BLOCKED);

		var nonStepFreePort = basePort()
			.withFacility(facility("facility-from", STATION_ID, "from",
				AccessibilityFacilityType.TOILET, AccessibilityFacilityStatus.NORMAL,
				DataConfidenceLevel.HIGH))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(nonStepFreePort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR))
			.status()).isEqualTo(RouteSearchStatus.BLOCKED);

		var nonMatchingPort = basePort()
			.withFacility(facility("facility-from", STATION_ID, "from",
				AccessibilityFacilityType.RAMP, AccessibilityFacilityStatus.ADMIN_VERIFIED,
				DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-other", STATION_ID, "other",
				AccessibilityFacilityType.TOILET, AccessibilityFacilityStatus.NORMAL,
				DataConfidenceLevel.HIGH))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 30, 40,
				false, true, false, 2, 5, 95, true));
		var rampResult = new InternalStationRoutePlanner(nonMatchingPort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.WHEELCHAIR));
		assertThat(rampResult.status()).isEqualTo(RouteSearchStatus.FOUND);
	}

	@Test
	@DisplayName("비활성·타 역·비내부 간선은 경로 후보에서 제외하고 더 저렴한 경로를 고른다")
	void filtersEdgesByActivityStationTypeAndCost() {
		var port = basePort()
			.withoutFacilities()
			.withNode(node("other", "station-b", null, "타역노드"))
			.withEdge(edge("inactive", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, false))
			.withEdge(edge("train", "from", "to", RouteEdgeType.TRAIN, 1, 1,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("other-station", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true).withStation("station-b"))
			.withEdge(edge("unknown-node", "from", "other", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("slow", "from", "to", RouteEdgeType.WALK, 500, 50,
				false, false, false, 5, 1, 95, true))
			.withEdge(edge("fast", "from", "to", RouteEdgeType.WALK, 10, 5,
				false, false, false, 1, 5, 95, true));
		var result = new InternalStationRoutePlanner(port).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.LUGGAGE));
		assertThat(result.steps()).singleElement().extracting("edgeId").isEqualTo("fast");

		var multiNodePort = basePort()
			.withoutFacilities()
			.withNode(node("middle", STATION_ID, null, "중간"))
			.withNode(node("finish", STATION_ID, null, "경유"))
			.withEdge(edge("from-finish-slow", "from", "finish", RouteEdgeType.WALK, 1, 5,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("from-middle", "from", "middle", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("middle-finish", "middle", "finish", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("finish-to", "finish", "to", RouteEdgeType.WALK, 1, 100,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("back-to-start", "middle", "from", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true));
		var multiResult = new InternalStationRoutePlanner(multiNodePort).searchInternalRoute(
			new SearchInternalRouteCommand(STATION_ID, "from", "to", MobilityType.SENIOR));
		assertThat(multiResult.steps()).hasSize(3);
	}

	@Test
	@DisplayName("내부 간선 계단 여부와 미지원 노드 포트를 Optional로 구분한다")
	void reportsStairOnlyInternalEdgeSignalAndHandlesUnsupportedPort() {
		var noEdges = new InternalStationRoutePlanner(basePort().withoutFacilities());
		assertThat(noEdges.hasStairOnlyInternalEdges(STATION_ID)).isEmpty();

		var inactiveAndTrain = basePort()
			.withoutFacilities()
			.withEdge(edge("inactive", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, false))
			.withEdge(edge("train", "from", "to", RouteEdgeType.TRAIN, 1, 1,
				false, false, false, 1, 5, 95, true))
			.withEdge(edge("other-station", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true).withStation("station-b"));
		assertThat(new InternalStationRoutePlanner(inactiveAndTrain).hasStairOnlyInternalEdges(STATION_ID)).isEmpty();

		var unsupported = basePort()
			.withoutFacilities()
			.withUnsupportedNodes()
			.withEdge(edge("walk", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(unsupported).hasStairOnlyInternalEdges(STATION_ID)).isEmpty();

		var missingNodes = basePort()
			.withoutFacilities()
			.withEdge(edge("walk", "from", "missing", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(missingNodes).hasStairOnlyInternalEdges(STATION_ID)).isEmpty();

		var stepFree = basePort()
			.withoutFacilities()
			.withEdge(edge("walk", "from", "to", RouteEdgeType.WALK, 1, 1,
				false, false, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(stepFree).hasStairOnlyInternalEdges(STATION_ID))
			.contains(false);

		var stairs = basePort()
			.withoutFacilities()
			.withEdge(edge("stairs", "from", "to", RouteEdgeType.STAIR, 1, 1,
				true, false, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(stairs).hasStairOnlyInternalEdges(STATION_ID))
			.contains(true);

		var escalator = basePort()
			.withoutFacilities()
			.withEdge(edge("escalator", "from", "to", RouteEdgeType.ESCALATOR, 1, 1,
				false, false, true, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(escalator).hasStairOnlyInternalEdges(STATION_ID))
			.contains(true);

		var elevatorNoFacility = basePort()
			.withoutFacilities()
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 1, 1,
				false, true, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(elevatorNoFacility).hasStairOnlyInternalEdges(STATION_ID))
			.contains(true);

		var elevatorUsable = basePort()
			.withFacility(facility("facility-from", STATION_ID, "from",
				AccessibilityFacilityType.WHEELCHAIR_LIFT, AccessibilityFacilityStatus.NORMAL,
				DataConfidenceLevel.HIGH))
			.withEdge(edge("elevator", "from", "to", RouteEdgeType.ELEVATOR, 1, 1,
				false, true, false, 1, 5, 95, true));
		assertThat(new InternalStationRoutePlanner(elevatorUsable).hasStairOnlyInternalEdges(STATION_ID))
			.contains(false);
	}

	@Test
	@DisplayName("모든 간선 유형 중 내부 이동 간선만 판정하고 시설 분류·상태를 구분한다")
	void classifiesInternalEdgeTypesFacilitiesAndStatuses() {
		var port = basePort().withoutFacilities();
		var index = 0;
		for (RouteEdgeType type : RouteEdgeType.values()) {
			index += 1;
			port.withEdge(edge("edge-" + index, "from", "to", type, 1, 1,
				false, false, false, 1, 5, 95, true));
		}
		assertThat(new InternalStationRoutePlanner(port).hasStairOnlyInternalEdges(STATION_ID)).isPresent();

		for (AccessibilityFacilityType type : AccessibilityFacilityType.values()) {
			var facility = facility("facility-" + type, STATION_ID, null, type,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH);
			boolean expected = type == AccessibilityFacilityType.ELEVATOR
				|| type == AccessibilityFacilityType.WHEELCHAIR_LIFT
				|| type == AccessibilityFacilityType.RAMP;
			assertThat(InternalStationRoutePlanner.isStepFreeFacility(facility)).isEqualTo(expected);
		}
		for (AccessibilityFacilityStatus status : AccessibilityFacilityStatus.values()) {
			var facility = facility("facility-" + status, STATION_ID, null,
				AccessibilityFacilityType.ELEVATOR, status, DataConfidenceLevel.HIGH);
			boolean expected = status == AccessibilityFacilityStatus.NORMAL
				|| status == AccessibilityFacilityStatus.ADMIN_VERIFIED;
			assertThat(InternalStationRoutePlanner.hasUsableStatus(facility)).isEqualTo(expected);
		}
	}

	@Test
	@DisplayName("내부 경로 비용은 시간 우선·부담 차순으로 비교하고 합산한다")
	void comparesAndAddsInternalRouteCosts() {
		var low = new InternalStationRoutePlanner.InternalRouteCost(10, 20);
		var sameTimeLowerBurden = new InternalStationRoutePlanner.InternalRouteCost(10, 10);
		var sameTimeHigherBurden = new InternalStationRoutePlanner.InternalRouteCost(10, 30);
		assertThat(low.plus(new InternalStationRoutePlanner.InternalRouteCost(5, 7)))
			.isEqualTo(new InternalStationRoutePlanner.InternalRouteCost(15, 27));
		assertThat(low.compareTo(sameTimeLowerBurden)).isPositive();
		assertThat(low.compareTo(sameTimeHigherBurden)).isNegative();
		assertThat(low.compareTo(new InternalStationRoutePlanner.InternalRouteCost(10, 20))).isZero();
		assertThat(low.compareTo(new InternalStationRoutePlanner.InternalRouteCost(11, 1))).isNegative();
		assertThat(low.compareTo(new InternalStationRoutePlanner.InternalRouteCost(9, 999))).isPositive();
		assertThat(InternalStationRoutePlanner.InternalRouteCost.ZERO)
			.isEqualTo(new InternalStationRoutePlanner.InternalRouteCost(0, 0));
		assertThat(InternalStationRoutePlanner.InternalRouteCost.MAX.timeSeconds()).isEqualTo(Integer.MAX_VALUE);
	}

	private static TestPort basePort() {
		return new TestPort()
			.withStation(station(STATION_ID, "출발역", true))
			.withNode(node("from", STATION_ID, "facility-from", "출발"))
			.withNode(node("to", STATION_ID, "facility-to", "도착"))
			.withNode(node("other", "station-b", null, "타역노드"));
	}

	private static Station station(String id, String name, boolean active) {
		return new Station(
			id, name, name, "수도권",
			BigDecimal.ONE, BigDecimal.ONE, DataQualityLevel.LEVEL_1,
			DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 7, 1), active);
	}

	private static RouteNode node(String id, String stationId, String facilityId, String label) {
		return new RouteNode(
			id, stationId, RouteNodeType.CONCOURSE, label, "B1",
			null, null, facilityId, "layout-" + stationId, 1, 1, label, null);
	}

	private static MutableRouteEdge edge(
		String id,
		String fromNodeId,
		String toNodeId,
		RouteEdgeType type,
		int distanceMeters,
		int estimatedSeconds,
		boolean hasStairs,
		boolean requiresElevator,
		boolean requiresEscalator,
		int slopeLevel,
		int widthLevel,
		int reliabilityScore,
		boolean active
	) {
		return new MutableRouteEdge(new RouteEdge(
			id, STATION_ID, fromNodeId, toNodeId, type, distanceMeters, estimatedSeconds,
			hasStairs, requiresElevator, requiresEscalator, slopeLevel, widthLevel,
			reliabilityScore, active));
	}

	private static AccessibilityFacility facility(
		String id,
		String stationId,
		String exitId,
		AccessibilityFacilityType type,
		AccessibilityFacilityStatus status,
		DataConfidenceLevel confidence
	) {
		return new AccessibilityFacility(
			id, stationId, exitId, type, "시설", "지상", "대합실",
			BigDecimal.ONE, BigDecimal.ONE, "설명", status, confidence,
			DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 7, 1));
	}

	private static final class TestPort implements LoadTransitMasterPort {

		private List<Station> stations = List.of();
		private List<RouteNode> nodes = List.of();
		private List<RouteEdge> edges = List.of();
		private List<AccessibilityFacility> facilities = List.of();
		private boolean unsupportedNodes;

		TestPort withStation(Station station) {
			this.stations = List.of(station);
			return this;
		}

		TestPort withNode(RouteNode node) {
			this.nodes = append(nodes, node);
			return this;
		}

		TestPort withEdge(MutableRouteEdge edge) {
			this.edges = append(edges, edge.toRouteEdge());
			return this;
		}

		TestPort withFacility(AccessibilityFacility facility) {
			this.facilities = append(facilities, facility);
			return this;
		}

		TestPort withoutFacilities() {
			this.facilities = List.of();
			return this;
		}

		TestPort withUnsupportedNodes() {
			this.unsupportedNodes = true;
			return this;
		}

		private static <T> List<T> append(List<T> values, T value) {
			var result = new java.util.ArrayList<>(values);
			result.add(value);
			return List.copyOf(result);
		}

		@Override
		public List<TransitOperator> loadOperators() {
			return List.of();
		}

		@Override
		public List<SubwayLine> loadLines() {
			return List.of();
		}

		@Override
		public List<Station> loadStations() {
			return stations;
		}

		@Override
		public List<StationLine> loadStationLines() {
			return List.of();
		}

		@Override
		public List<StationExit> loadStationExits() {
			return List.of();
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return facilities;
		}

		@Override
		public List<RouteNode> loadRouteNodes() {
			if (unsupportedNodes) {
				throw new UnsupportedOperationException("nodes not supported");
			}
			return nodes;
		}

		@Override
		public List<RouteEdge> loadRouteEdges() {
			return edges;
		}
	}

	private static final class MutableRouteEdge {

		private final RouteEdge edge;

		MutableRouteEdge(RouteEdge edge) {
			this.edge = edge;
		}

		MutableRouteEdge withStation(String stationId) {
			return new MutableRouteEdge(new RouteEdge(
				edge.id(), stationId, edge.fromNodeId(), edge.toNodeId(), edge.type(),
				edge.distanceMeters(), edge.estimatedSeconds(), edge.hasStairs(),
				edge.requiresElevator(), edge.requiresEscalator(), edge.slopeLevel(),
				edge.widthLevel(), edge.reliabilityScore(), edge.active()));
		}

		RouteEdge toRouteEdge() {
			return edge;
		}
	}
}
