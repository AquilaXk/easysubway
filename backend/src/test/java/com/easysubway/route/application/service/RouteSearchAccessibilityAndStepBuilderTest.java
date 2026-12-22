package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.DirectLine;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.MultiTransferRoute;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.RoutePlan;
import com.easysubway.route.application.service.RouteSearchAccessibilityAndStepBuilder.RouteSegment;
import com.easysubway.route.domain.RouteProfileWeight;
import com.easysubway.route.domain.RouteStep;
import com.easysubway.route.domain.RouteWarning;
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
import com.easysubway.transit.domain.SubwayLine;
import com.easysubway.transit.domain.TransitOperator;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("경로 검색 접근성·단계 조립기")
class RouteSearchAccessibilityAndStepBuilderTest {

	private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-06-13T09:00:00Z"), ZoneId.of("Asia/Seoul"));
	private static final String A = "station-a";
	private static final String B = "station-b";
	private static final String T = "station-t";
	private static final String OTHER = "station-other";

	@Test
	@DisplayName("경고는 출구·시설 신뢰도와 30일 신선도·계단 플래그를 조합해 만든다")
	void routeWarningsCombineConfidenceFreshnessAndStairFlag() {
		var builder = builder(basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-low", OTHER, "1", false, true, DataConfidenceLevel.LOW))
			.withFacility(facility("facility-stale", OTHER, "exit-low", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 5, 1))));

		assertThat(builder.routeWarnings(List.of(OTHER), false))
			.extracting(RouteWarning::code)
			.containsExactly(RouteWarningCode.LOW_DATA_CONFIDENCE, RouteWarningCode.STALE_ACCESSIBILITY_DATA);
		assertThat(builder.routeWarnings(List.of(OTHER), true))
			.extracting(RouteWarning::code)
			.containsExactly(RouteWarningCode.LOW_DATA_CONFIDENCE, RouteWarningCode.STAIR_ONLY_ACCESS, RouteWarningCode.STALE_ACCESSIBILITY_DATA);

		var cleanPort = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-other", OTHER, "exit-other", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)));
		var clean = builder(cleanPort);
		assertThat(clean.routeWarnings(List.of(OTHER), false)).isEmpty();
		assertThat(clean.hasLowAccessibilityData(OTHER)).isFalse();

		var lowFacilityPort = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-low", OTHER, "exit-other", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.LOW, LocalDate.of(2026, 6, 13)))
			.withFacility(facility("facility-toilet", OTHER, "exit-other", AccessibilityFacilityType.TOILET,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.LOW, LocalDate.of(2026, 6, 13)));
		assertThat(builder(lowFacilityPort).hasLowAccessibilityData(OTHER)).isTrue();

		var toiletOnlyPort = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-toilet", OTHER, "exit-other", AccessibilityFacilityType.TOILET,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.LOW, LocalDate.of(2026, 6, 13)));
		assertThat(builder(toiletOnlyPort).hasLowAccessibilityData(OTHER)).isFalse();
		assertThat(builder(toiletOnlyPort).routeWarnings(List.of(OTHER), false)).isEmpty();

		var staleBoundaryPort = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-old", OTHER, "exit-other", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 5, 13)));
		assertThat(builder(staleBoundaryPort).routeWarnings(List.of(OTHER), false))
			.extracting(RouteWarning::code)
			.containsExactly(RouteWarningCode.STALE_ACCESSIBILITY_DATA);
	}

	@Test
	@DisplayName("역 접근 계단 여부는 내부 간선·고신뢰 출구 요약·시설 상태를 우선순위대로 판정한다")
	void stairOnlyDetectionPrioritizesInternalEdgesThenExitsAndFacilities() {
		var internalStairs = basePort()
			.withNode(node("from", A, null, "출발"))
			.withNode(node("to", A, null, "도착"))
			.withEdge(edge("stairs", A, "from", "to", RouteEdgeType.STAIR, true, false, false));
		assertThat(builder(internalStairs).hasStairOnlyAccess(A)).isTrue();

		var internalWalk = basePort()
			.withNode(node("from", A, null, "출발"))
			.withNode(node("to", A, null, "도착"))
			.withEdge(edge("walk", A, "from", "to", RouteEdgeType.WALK, false, false, false));
		assertThat(builder(internalWalk).hasStairOnlyAccess(A)).isFalse();

		assertThat(builder(withoutExitsFor(basePort(), OTHER).withStation(station(OTHER, "기타역")))
			.hasStairOnlyAccess(OTHER)).isFalse();

		var lowExits = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-low", OTHER, "1", true, false, DataConfidenceLevel.LOW));
		assertThat(builder(lowExits).hasStairOnlyAccess(OTHER)).isFalse();

		var usableExit = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-other", OTHER, "exit-other", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)));
		assertThat(builder(usableExit).hasStairOnlyAccess(OTHER)).isFalse();

		var brokenFacility = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-broken", OTHER, "exit-other", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.BROKEN, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)));
		assertThat(builder(brokenFacility).hasStairOnlyAccess(OTHER)).isTrue();

		var unlinkedFacility = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-other", OTHER, "exit-different", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)));
		assertThat(builder(unlinkedFacility).hasStairOnlyAccess(OTHER)).isTrue();

		var noElevatorExit = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", false, false, DataConfidenceLevel.HIGH));
		assertThat(builder(noElevatorExit).hasStairOnlyAccess(OTHER)).isTrue();

		var stairOnlyExit = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-other", OTHER, "1", true, true, DataConfidenceLevel.HIGH));
		assertThat(builder(stairOnlyExit).hasStairOnlyAccess(OTHER)).isTrue();
	}

	@Test
	@DisplayName("접근성 순위·비용·점수는 프로필 차단과 경고 가중치를 합산한다")
	void rankCostAndScoreApplyProfileAndWarningWeights() {
		var builder = builder(basePort());
		var wheelchair = RouteProfileWeight.from(MobilityType.WHEELCHAIR);
		var senior = RouteProfileWeight.from(MobilityType.SENIOR);
		var direct = RoutePlan.direct(directLine(A, B, 2));

		assertThat(builder.accessibilityRank(List.of(A, B), wheelchair)).isZero();
		assertThat(builder.accessibilityRank(List.of(A, B), senior)).isZero();
		var stairBuilder = builder(basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-stair", OTHER, "1", false, true, DataConfidenceLevel.HIGH)));
		assertThat(stairBuilder.accessibilityRank(List.of(OTHER), wheelchair)).isEqualTo(1);
		assertThat(stairBuilder.accessibilityRank(List.of(OTHER), senior)).isZero();
		assertThat(stairBuilder.routeAccessibilityRank(
			RoutePlan.direct(new DirectLine(line("line-4", "4", "수도권 4호선"), stationLine(OTHER, "line-4", 1), stationLine(OTHER, "line-4", 3))),
			OTHER, OTHER, wheelchair)).isEqualTo(1);

		assertThat(builder.accessibilityAwareCost(2, 1, List.of(A), senior))
			.isEqualTo(2 * 3 + senior.transferPenalty());
		assertThat(stairBuilder.accessibilityAwareCost(2, 1, List.of(OTHER), wheelchair))
			.isEqualTo(2 * 3 + wheelchair.transferPenalty() + wheelchair.stairOnlyAccessPenalty());
		assertThat(builder.routeCandidateCost(direct, A, B, senior))
			.isEqualTo(2 * 3 + senior.lowDataConfidencePenalty());

		var baseScore = RouteSearchAccessibilityAndStepBuilder.routeScore(senior, direct, List.of());
		assertThat(baseScore).isEqualTo(2 * 3 + senior.baseAccessCost());
		assertThat(RouteSearchAccessibilityAndStepBuilder.routeScore(
			senior, direct, List.of(new RouteWarning(RouteWarningCode.LOW_DATA_CONFIDENCE))))
			.isEqualTo(baseScore + senior.lowDataConfidencePenalty());
		assertThat(RouteSearchAccessibilityAndStepBuilder.routeScore(
			senior, direct, List.of(new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS))))
			.isEqualTo(baseScore + senior.stairOnlyAccessPenalty());
		assertThat(RouteSearchAccessibilityAndStepBuilder.routeScore(
			senior, direct, List.of(
				new RouteWarning(RouteWarningCode.LOW_DATA_CONFIDENCE),
				new RouteWarning(RouteWarningCode.STAIR_ONLY_ACCESS))))
			.isEqualTo(baseScore + senior.lowDataConfidencePenalty() + senior.stairOnlyAccessPenalty());
	}

	@Test
	@DisplayName("직행·한 번 환승·다중 환승 경로의 단계와 안내 문구를 조립한다")
	void routeStepsAssembleDirectTransferAndMultiTransferRoutes() {
		var port = basePort();
		var builder = builder(port);
		var senior = RouteProfileWeight.from(MobilityType.SENIOR);
		var line4 = line("line-4", "4", "수도권 4호선");
		var lineB = line("line-b", null, "B 노선");
		var origin = station(A, "출발역");
		var destination = station(B, "도착역");
		var transferStation = station(T, "환승역");

		var direct = RoutePlan.direct(new DirectLine(
			line4, stationLine(A, "line-4", 1), stationLine(B, "line-4", 3)));
		var directSteps = builder.routeSteps(origin, destination, direct, senior);
		assertThat(directSteps).hasSize(3);
		assertThat(directSteps.get(0).title()).isEqualTo("출발역역에서 4호선 승강장으로 이동");
		assertThat(directSteps.get(1).title()).isEqualTo("수도권 4호선으로 도착역역까지 이동");
		assertThat(directSteps.get(1).estimatedMinutes()).isEqualTo(4);
		assertThat(directSteps.get(1).distanceMeters()).isEqualTo(1800);
		assertThat(directSteps.get(2).description()).isEqualTo(senior.exitGuidance());

		var zeroStopDirect = RoutePlan.direct(new DirectLine(
			line4, stationLine(A, "line-4", 1), stationLine(A, "line-4", 1)));
		var zeroStopSteps = builder.routeSteps(origin, origin, zeroStopDirect, senior);
		assertThat(zeroStopSteps.get(1).estimatedMinutes()).isEqualTo(2);
		assertThat(zeroStopSteps.get(1).distanceMeters()).isEqualTo(900);
		assertThat(zeroStopSteps.get(2).description()).isEqualTo("1의 엘리베이터를 먼저 확인하세요.");

		var numericCode = builder.routeSteps(origin, destination, RoutePlan.direct(new DirectLine(
			line("line-blank", " ", "공백 노선"), stationLine(A, "line-blank", 1), stationLine(B, "line-blank", 3))), senior);
		assertThat(numericCode.get(0).title()).contains("공백 노선");
		var nonNumericCode = builder.routeSteps(origin, destination, RoutePlan.direct(new DirectLine(
			line("line-k", "K1", "경춘선"), stationLine(A, "line-k", 1), stationLine(B, "line-k", 3))), senior);
		assertThat(nonNumericCode.get(0).title()).contains("경춘선");
		var nullCode = builder.routeSteps(origin, destination, RoutePlan.direct(new DirectLine(
			lineB, stationLine(A, "line-b", 1), stationLine(B, "line-b", 3))), senior);
		assertThat(nullCode.get(0).title()).contains("B 노선");

		var transfer = RoutePlan.transfer(new TransferRoute(
			line4,
			stationLine(A, "line-4", 1),
			stationLine(T, "line-4", 2),
			lineB,
			stationLine(T, "line-b", 1),
			stationLine(B, "line-b", 2),
			transferStation
		));
		var transferSteps = builder.routeSteps(origin, destination, transfer, senior);
		assertThat(transferSteps).hasSize(5);
		assertThat(transferSteps.get(2).stepType()).isEqualTo("transfer");
		assertThat(transferSteps.get(3).title()).isEqualTo("B 노선으로 도착역역까지 이동");

		var segments = List.of(
			new RouteSegment(stationLine(A, "line-4", 1), stationLine(T, "line-4", 2)),
			new RouteSegment(stationLine(T, "line-b", 1), stationLine(B, "line-b", 2))
		);
		var multi = RoutePlan.multiTransfer(new MultiTransferRoute(
			segments,
			Map.of("line-4", line4, "line-b", lineB),
			Map.of(A, origin, T, transferStation, B, destination)
		));
		var multiSteps = builder.routeSteps(origin, destination, multi, senior);
		assertThat(multiSteps).hasSize(5);
		assertThat(multiSteps.get(0).title()).isEqualTo("출발역역에서 4호선 승강장으로 이동");
		assertThat(multiSteps.get(2).description()).contains("엘리베이터와 계단 없는 연결 동선");
		assertThat(multiSteps.get(4).description()).isEqualTo(senior.exitGuidance());

		assertThatThrownBy(() -> builder.routeSteps(origin, destination,
			new RoutePlan(java.util.Optional.empty(), java.util.Optional.empty(), java.util.Optional.empty()), senior))
			.isInstanceOf(java.util.NoSuchElementException.class);
	}

	@Test
	@DisplayName("추천 출구 안내는 고신뢰 엘리베이터·무계단 출구만 선택하고 없으면 기본 문구를 쓴다")
	void exitGuidanceSelectsOnlyHighConfidenceStepFreeExit() {
		var selected = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-low", OTHER, "1", true, false, DataConfidenceLevel.LOW))
			.withExit(exit("exit-step-free", OTHER, "2번 출구", true, false, DataConfidenceLevel.HIGH));
		var selectedSteps = builder(selected).routeSteps(
			station(OTHER, "기타역"),
			station(OTHER, "기타역"),
			RoutePlan.direct(new DirectLine(
				line("line-4", "4", "수도권 4호선"),
				stationLine(OTHER, "line-4", 1),
				stationLine(OTHER, "line-4", 3))),
			RouteProfileWeight.from(MobilityType.SENIOR)
		);
		assertThat(selectedSteps.get(2).description()).isEqualTo("2번 출구의 엘리베이터를 먼저 확인하세요.");

		var stairOnly = basePort()
			.withStation(station(OTHER, "기타역"))
			.withExit(exit("exit-stair", OTHER, "1", true, true, DataConfidenceLevel.HIGH));
		var stairOnlySteps = builder(stairOnly).routeSteps(
			station(OTHER, "기타역"),
			station(OTHER, "기타역"),
			RoutePlan.direct(new DirectLine(
				line("line-4", "4", "수도권 4호선"),
				stationLine(OTHER, "line-4", 1),
				stationLine(OTHER, "line-4", 3))),
			RouteProfileWeight.from(MobilityType.SENIOR)
		);
		assertThat(stairOnlySteps.get(2).description()).isEqualTo(RouteProfileWeight.from(MobilityType.SENIOR).exitGuidance());
	}

	@Test
	@DisplayName("접근 경로 라우터와 경로 record는 차단·미확인·기본 경로를 구분한다")
	void accessRoutersAndRecordsClassifyBlockedUnknownAndFoundPaths() {
		var wheelchair = RouteProfileWeight.from(MobilityType.WHEELCHAIR);
		var senior = RouteProfileWeight.from(MobilityType.SENIOR);
		var access = new AccessGraphRouter();
		var blockedEntry = access.entryAccess(A, "line-4", true, wheelchair);
		assertThat(blockedEntry.noPathReason()).isEqualTo(AccessNoPathReason.BLOCKED);
		assertThat(blockedEntry.reasonCodes()).containsExactly("STAIR_ONLY_ACCESS");
		assertThat(blockedEntry.estimatedMinutes()).isZero();
		assertThat(blockedEntry.includesStairs()).isFalse();
		assertThat(blockedEntry.stairAccessState()).isEqualTo("UNKNOWN");

		var foundEntry = access.entryAccess(A, "line-4", false, wheelchair);
		assertThat(foundEntry.estimatedMinutes()).isEqualTo(wheelchair.profiledMinutes(240));
		assertThat(foundEntry.distanceMeters()).isEqualTo(180);
		assertThat(foundEntry.evidenceSources()).containsExactly("station:station-a", "line:line-4", "access:entry");
		assertThat(foundEntry.stairAccessState()).isEqualTo("UNKNOWN");
		var seniorEntry = access.entryAccess(A, "line-4", true, senior);
		assertThat(seniorEntry.includesStairs()).isTrue();
		assertThat(seniorEntry.stairAccessState()).isEqualTo("STAIR_ONLY");

		assertThat(access.egressAccess(A, "line-4", true, wheelchair).noPathReason())
			.isEqualTo(AccessNoPathReason.BLOCKED);
		var foundEgress = access.egressAccess(A, "line-4", false, wheelchair);
		assertThat(foundEgress.estimatedMinutes()).isEqualTo(wheelchair.profiledMinutes(180));
		assertThat(foundEgress.distanceMeters()).isEqualTo(120);
		assertThat(foundEgress.evidenceSources()).containsExactly("station:station-a", "line:line-4", "access:egress");
		assertThat(access.egressAccess(A, "line-4", true, senior).includesStairs()).isTrue();

		var connectorUnknown = access.generatedConnector("edge-1", wheelchair);
		assertThat(connectorUnknown.noPathReason()).isEqualTo(AccessNoPathReason.UNKNOWN);
		assertThat(connectorUnknown.reasonCodes()).containsExactly("GENERATED_CONNECTOR_UNVERIFIED");
		var connectorFound = access.generatedConnector("edge-1", senior);
		assertThat(connectorFound.evidenceSources()).containsExactly("station:edge-1", "access:generated");
		assertThat(connectorFound.estimatedMinutes()).isZero();

		var pathway = new StationPathwayRouter();
		assertThat(pathway.transferPath(T, "line-4", "line-b", true, wheelchair).noPathReason())
			.isEqualTo(AccessNoPathReason.BLOCKED);
		var transfer = pathway.transferPath(T, "line-4", "line-b", false, wheelchair);
		assertThat(transfer.estimatedMinutes()).isEqualTo(wheelchair.profiledMinutes(360));
		assertThat(transfer.distanceMeters()).isEqualTo(260);
		assertThat(transfer.evidenceSources()).containsExactly(
			"station:station-t", "transfer:line-4:line-b", "access:transfer");
		assertThat(pathway.transferPath(T, "line-4", "line-b", true, senior).includesStairs()).isTrue();
		assertThat(pathway.transferPath(T, "line-4", "line-b", true, senior).stairAccessState())
			.isEqualTo("STAIR_ONLY");

		var foundWithNullLine = AccessPath.found(3, 100, true, A, null, "custom");
		assertThat(foundWithNullLine.evidenceSources()).containsExactly("station:station-a", "access:custom");
		assertThat(foundWithNullLine.stairAccessState()).isEqualTo("STAIR_ONLY");
		assertThat(AccessPath.found(3, 100, false, A, " ", "custom").stairAccessState()).isEqualTo("UNKNOWN");
		var directTransfer = AccessPath.transfer(T, "line-4", "line-b", true, senior);
		assertThat(directTransfer.includesStairs()).isTrue();
		assertThat(AccessPath.blocked(List.of("R1")).noPathReason()).isEqualTo(AccessNoPathReason.BLOCKED);
		assertThat(AccessPath.unknown(List.of("R2")).noPathReason()).isEqualTo(AccessNoPathReason.UNKNOWN);
		assertThat(AccessPath.unsupported(List.of("R3")).noPathReason()).isEqualTo(AccessNoPathReason.UNSUPPORTED);
		var noData = AccessPath.noData();
		assertThat(noData.noPathReason()).isEqualTo(AccessNoPathReason.NO_DATA);
		assertThat(noData.reasonCodes()).containsExactly("NO_DATA");
		assertThat(AccessNoPathReason.values()).containsExactly(
			AccessNoPathReason.BLOCKED, AccessNoPathReason.UNKNOWN,
			AccessNoPathReason.UNSUPPORTED, AccessNoPathReason.NO_DATA);

		var assembler = new RouteAssembler();
		var step = new RouteStep(1, "entry", "t", "d", "line-4", "4호선", A, A, 1, 10, false, false);
		assertThat(assembler.assemble(List.of(step))).containsExactly(step);
	}

	@Test
	@DisplayName("경로 계획 record는 직행·환승·다중 환승 메타데이터와 방어적 복사를 제공한다")
	void routePlanAndMultiTransferRecordsExposeMetadataAndDefensiveCopies() {
		var line4 = line("line-4", "4", "수도권 4호선");
		var lineB = line("line-b", null, "B 노선");
		var lineC = line("line-c", "C", "C 노선");
		var origin = station(A, "출발역");
		var transfer1 = station(T, "첫환승역");
		var transfer2 = station("station-t2", "둘째환승역");
		var destination = station(B, "도착역");
		var slA4 = stationLine(A, "line-4", 3);
		var slT4 = stationLine(T, "line-4", 1);
		var slTb = stationLine(T, "line-b", 1);
		var slB = stationLine(B, "line-b", 4);
		var direct = new DirectLine(line4, slA4, slT4);
		assertThat(direct.stopCount()).isEqualTo(2);

		var directPlan = RoutePlan.direct(direct);
		assertThat(directPlan.lineId()).isEqualTo("line-4");
		assertThat(directPlan.lineName()).isEqualTo("수도권 4호선");
		assertThat(directPlan.stopCount()).isEqualTo(2);
		assertThat(directPlan.transferCount()).isZero();
		assertThat(directPlan.accessibilityStationIds(A, B)).containsExactly(A, B);

		var transferRoute = new TransferRoute(
			line4, slA4, slT4, lineB, slTb, slB, transfer1);
		var transferPlan = RoutePlan.transfer(transferRoute);
		assertThat(transferPlan.lineId()).isEqualTo("line-4/line-b");
		assertThat(transferPlan.lineName()).isEqualTo("수도권 4호선 / B 노선");
		assertThat(transferPlan.stopCount()).isEqualTo(transferRoute.stopCount());
		assertThat(transferPlan.transferCount()).isEqualTo(1);
		assertThat(transferPlan.accessibilityStationIds(A, B)).containsExactly(A, T, B);

		var segment1 = new RouteSegment(slA4, slT4);
		assertThat(segment1.lineId()).isEqualTo("line-4");
		assertThat(segment1.fromStationId()).isEqualTo(A);
		assertThat(segment1.toStationId()).isEqualTo(T);
		assertThat(segment1.stopCount()).isEqualTo(2);
		var segments = new ArrayList<>(List.of(
			segment1,
			new RouteSegment(slTb, stationLine("station-t2", "line-b", 2)),
			new RouteSegment(stationLine("station-t2", "line-b", 2), slB)
		));
		var linesById = new LinkedHashMap<>(Map.of("line-4", line4, "line-b", lineB, "line-c", lineC));
		var stationsById = new LinkedHashMap<>(Map.of(A, origin, T, transfer1, "station-t2", transfer2, B, destination));
		var multi = new MultiTransferRoute(segments, linesById, stationsById);
		segments.clear();
		linesById.clear();
		stationsById.clear();
		assertThat(multi.segments()).hasSize(3);
		assertThat(multi.lineId()).isEqualTo("line-4/line-b/line-b");
		assertThat(multi.lineName()).isEqualTo("수도권 4호선 / B 노선 / B 노선");
		assertThat(multi.stopCount()).isEqualTo(2 + 1 + 2);
		assertThat(multi.transferCount()).isEqualTo(2);
		assertThat(multi.line("line-4")).isEqualTo(line4);
		assertThat(multi.station(A)).isEqualTo(origin);
		assertThat(multi.accessibilityStationIds(A, B)).containsExactly(A, T, "station-t2", B);
		var multiPlan = RoutePlan.multiTransfer(multi);
		assertThat(multiPlan.lineId()).isEqualTo("line-4/line-b/line-b");
		assertThat(multiPlan.lineName()).isEqualTo("수도권 4호선 / B 노선 / B 노선");
		assertThat(multiPlan.stopCount()).isEqualTo(5);
		assertThat(multiPlan.transferCount()).isEqualTo(2);
		assertThat(multiPlan.accessibilityStationIds(A, B)).containsExactly(A, T, "station-t2", B);

		var emptyPlan = new RoutePlan(java.util.Optional.empty(), java.util.Optional.empty(), java.util.Optional.empty());
		assertThatThrownBy(emptyPlan::lineId).isInstanceOf(java.util.NoSuchElementException.class);
		assertThatThrownBy(emptyPlan::lineName).isInstanceOf(java.util.NoSuchElementException.class);
		assertThatThrownBy(emptyPlan::stopCount).isInstanceOf(java.util.NoSuchElementException.class);
		assertThat(emptyPlan.transferCount()).isZero();
		assertThat(emptyPlan.accessibilityStationIds(A, B)).containsExactly(A, B);
	}

	private static RouteSearchAccessibilityAndStepBuilder builder(TestPort port) {
		return new RouteSearchAccessibilityAndStepBuilder(
			port,
			new InternalStationRoutePlanner(port),
			CLOCK
		);
	}

	private static TestPort basePort() {
		return new TestPort()
			.withStation(station(A, "출발역"))
			.withStation(station(B, "도착역"))
			.withStation(station(T, "환승역"))
			.withLine(line("line-4", "4", "수도권 4호선"))
			.withLine(line("line-b", null, "B 노선"))
			.withLine(line("line-k", "K1", "경춘선"))
			.withLine(line("line-blank", " ", "공백 노선"))
			.withStationLine(stationLine(A, "line-4", 1))
			.withStationLine(stationLine(A, "line-b", 1))
			.withStationLine(stationLine(B, "line-4", 3))
			.withStationLine(stationLine(B, "line-b", 3))
			.withStationLine(stationLine(T, "line-4", 2))
			.withStationLine(stationLine(T, "line-b", 1))
			.withExit(exit("exit-a", A, "1", true, false, DataConfidenceLevel.HIGH))
			.withExit(exit("exit-t", T, "1", true, false, DataConfidenceLevel.HIGH))
			.withFacility(facility("facility-a", A, "exit-a", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)))
			.withFacility(facility("facility-t", T, "exit-t", AccessibilityFacilityType.ELEVATOR,
				AccessibilityFacilityStatus.NORMAL, DataConfidenceLevel.HIGH, LocalDate.of(2026, 6, 13)));
	}

	private static TestPort withoutExitsFor(TestPort port, String stationId) {
		port.exits = port.exits.stream().filter(exit -> !exit.stationId().equals(stationId)).toList();
		return port;
	}

	private static DirectLine directLine(String origin, String destination, int difference) {
		var line = line("line-4", "4", "수도권 4호선");
		return new DirectLine(
			line,
			stationLine(origin, "line-4", 1),
			stationLine(destination, "line-4", 1 + difference));
	}

	private static SubwayLine line(String id, String lineCode, String name) {
		return new SubwayLine(id, "operator", name, "#000000", "수도권", lineCode, true);
	}

	private static Station station(String id, String name) {
		return new Station(
			id, name, name, "수도권",
			BigDecimal.ONE, BigDecimal.ONE, DataQualityLevel.LEVEL_1,
			DataSourceType.OFFICIAL_FILE, LocalDate.of(2026, 6, 13), true);
	}

	private static StationLine stationLine(String stationId, String lineId, int sequence) {
		return new StationLine(stationId, lineId, stationId + "-" + lineId, sequence, "상행");
	}

	private static StationExit exit(
		String id,
		String stationId,
		String name,
		boolean elevator,
		boolean stairOnly,
		DataConfidenceLevel confidence
	) {
		return new StationExit(
			id, stationId, "1", name, BigDecimal.ONE, BigDecimal.ONE,
			elevator, stairOnly, confidence, DataSourceType.OFFICIAL_FILE);
	}

	private static AccessibilityFacility facility(
		String id,
		String stationId,
		String exitId,
		AccessibilityFacilityType type,
		AccessibilityFacilityStatus status,
		DataConfidenceLevel confidence,
		LocalDate updatedAt
	) {
		return new AccessibilityFacility(
			id, stationId, exitId, type, "시설", "지상", "대합실",
			BigDecimal.ONE, BigDecimal.ONE, "설명", status, confidence,
			DataSourceType.OFFICIAL_FILE, updatedAt);
	}

	private static RouteNode node(String id, String stationId, String facilityId, String label) {
		return new RouteNode(
			id, stationId, RouteNodeType.CONCOURSE, label, "B1",
			null, null, facilityId, "layout-" + stationId, 1, 1, label, null);
	}

	private static RouteEdge edge(
		String id,
		String stationId,
		String fromNodeId,
		String toNodeId,
		RouteEdgeType type,
		boolean hasStairs,
		boolean requiresElevator,
		boolean requiresEscalator
	) {
		return new RouteEdge(
			id, stationId, fromNodeId, toNodeId, type, 10, 15,
			hasStairs, requiresElevator, requiresEscalator, 1, 5, 95, true);
	}

	private static final class TestPort implements LoadTransitMasterPort {

		private List<Station> stations = List.of();
		private List<SubwayLine> lines = List.of();
		private List<StationLine> stationLines = List.of();
		private List<StationExit> exits = List.of();
		private List<AccessibilityFacility> facilities = List.of();
		private List<RouteNode> nodes = List.of();
		private List<RouteEdge> edges = List.of();

		TestPort withStation(Station station) {
			stations = append(stations, station);
			return this;
		}

		TestPort withLine(SubwayLine line) {
			lines = append(lines, line);
			return this;
		}

		TestPort withStationLine(StationLine stationLine) {
			stationLines = append(stationLines, stationLine);
			return this;
		}

		TestPort withExit(StationExit exit) {
			exits = append(exits, exit);
			return this;
		}

		TestPort withFacility(AccessibilityFacility facility) {
			facilities = append(facilities, facility);
			return this;
		}

		TestPort withNode(RouteNode node) {
			nodes = append(nodes, node);
			return this;
		}

		TestPort withEdge(RouteEdge edge) {
			edges = append(edges, edge);
			return this;
		}

		private static <T> List<T> append(List<T> values, T value) {
			var result = new ArrayList<>(values);
			result.add(value);
			return List.copyOf(result);
		}

		@Override
		public List<TransitOperator> loadOperators() {
			return List.of();
		}

		@Override
		public List<SubwayLine> loadLines() {
			return lines;
		}

		@Override
		public List<Station> loadStations() {
			return stations;
		}

		@Override
		public List<StationLine> loadStationLines() {
			return stationLines;
		}

		@Override
		public List<StationExit> loadStationExits() {
			return exits;
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return facilities;
		}

		@Override
		public List<RouteNode> loadRouteNodes() {
			return nodes;
		}

		@Override
		public List<RouteEdge> loadRouteEdges() {
			return edges;
		}
	}
}
