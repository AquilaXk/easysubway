package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.service.RaptorProfileForwardScan.OptionalIntValue;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileLimitTracker;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.AlightingCarDoor;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.CompiledTimetable;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessKind;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyRideProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.Label;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ProfilePlanningLimit;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ProfilePlanningLimitException;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ReadyBoarding;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.RealtimeOverlay;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("RAPTOR 분할 모듈 경계·Fail-Closed 검증")
class RaptorPlannerExtractedModulesTest {

	@Test
	@DisplayName("stairAccess는 원천 STEP_FREE만 무단차 확정으로 보고 계단·미확정을 구분한다")
	void stairAccessClassifiesStepFreeStairsAndUnconfirmed() {
		PathwayEdge stepFree = new PathwayEdge(
			"e-free", "n1", "n2", 60, 40, true, false, 100,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", null, "STEP_FREE");
		PathwayEdge stairsFlag = new PathwayEdge(
			"e-flag", "n1", "n2", 60, 40, true, true, 100,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", null, "STEP_FREE");
		PathwayEdge stairOnly = new PathwayEdge(
			"e-stair", "n1", "n2", 60, 40, true, false, 100,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", null, "STAIR_ONLY");
		PathwayEdge unknown = new PathwayEdge(
			"e-unk", "n1", "n2", 60, 40, true, false, 100,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", null, "UNKNOWN");

		assertThat(RouteTimetableRaptorPlanner.stairAccess(stepFree))
			.isEqualTo(RouteTimetableRaptorPlanner.STAIR_ACCESS_STEP_FREE);
		assertThat(RouteTimetableRaptorPlanner.stairAccess(stairsFlag))
			.isEqualTo(RouteTimetableRaptorPlanner.STAIR_ACCESS_STAIRS);
		assertThat(RouteTimetableRaptorPlanner.stairAccess(stairOnly))
			.isEqualTo(RouteTimetableRaptorPlanner.STAIR_ACCESS_STAIRS);
		assertThat(RouteTimetableRaptorPlanner.stairAccess(unknown))
			.isEqualTo(RouteTimetableRaptorPlanner.STAIR_ACCESS_UNCONFIRMED);
	}

	@Test
	@DisplayName("RaptorLowerBoundCalculator는 범위 밖 역 색인에서 안전하게 무한 하한 배열을 반환한다")
	void lowerBoundCalculatorHandlesOutOfRangeStation() {
		CompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(RouteTimetable.empty());

		assertThat(RaptorLowerBoundCalculator.computeStationLowerBounds(compiled, -1)).isEmpty();
		assertThat(RaptorLowerBoundCalculator.computeProfileLowerBounds(compiled, 0, List.of(RealtimeOverlay.empty())))
			.isEmpty();
		assertThat(RaptorLowerBoundCalculator.computeProfileLowerBoundsFrom(compiled, -1, List.of()))
			.isEmpty();
	}

	@Test
	@DisplayName("ProfileLimitTracker와 JourneyProfilePruningObservationAccumulator는 상한 초과와 비활성 규칙을 Fail-Closed로 거부한다")
	void limitTrackerAndAccumulatorFailClosedOnBudgetAndInactiveRule() {
		var algorithm = JourneyRaptorPruningInventoryV1.FORWARD_RANGE_RAPTOR;
		var accumulator = new JourneyProfilePruningObservationAccumulator("req-split-test", algorithm);
		// 임의(휴리스틱) 단위 테스트 경계 예산: 작업량 2, 브레이크포인트 1로 즉시 초과 경로를 검증한다.
		var limits = new JourneyProfileResourcePolicy.ProfilePlanningLimits(2L, 4, 4, 1);
		var tracker = new ProfileLimitTracker(limits, accumulator);

		tracker.reserveBreakpoints(1);
		assertThatThrownBy(() -> tracker.reserveBreakpoints(1))
			.isInstanceOf(ProfilePlanningLimitException.class)
			.satisfies(ex -> {
				ProfilePlanningLimitException limitEx = (ProfilePlanningLimitException) ex;
				assertThat(limitEx.limit()).isEqualTo(ProfilePlanningLimit.MAX_PROFILE_BREAKPOINTS);
				assertThat(limitEx.observed()).isEqualTo(2L);
				assertThat(limitEx.max()).isEqualTo(1L);
			});

		tracker.consumeWork();
		tracker.consumeWork();
		assertThatThrownBy(tracker::consumeWork)
			.isInstanceOf(ProfilePlanningLimitException.class)
			.satisfies(ex -> assertThat(((ProfilePlanningLimitException) ex).limit())
				.isEqualTo(ProfilePlanningLimit.MAX_ESTIMATED_WORK));

		tracker.observeStateLabels(3);
		tracker.observeStateLabels(1);
		tracker.observeDestinationLabels(2);
		assertThat(accumulator.planningMetrics().peakStateLabels()).isEqualTo(3L);
		assertThat(accumulator.planningMetrics().peakDestinationLabels()).isEqualTo(2L);

		assertThatThrownBy(() -> accumulator.increment("UNKNOWN_RULE_V99"))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("inactive pruning rule");
	}

	@Test
	@DisplayName("OptionalIntValue는 빈 값과 보유 값을 정확히 구분한다")
	void optionalIntValueDistinguishesEmptyAndPresent() {
		OptionalIntValue empty = OptionalIntValue.empty();
		OptionalIntValue present = OptionalIntValue.of(42);
		assertThat(empty.present()).isFalse();
		assertThat(empty.value()).isZero();
		assertThat(present.present()).isTrue();
		assertThat(present.value()).isEqualTo(42);
	}

	@Test
	@DisplayName("RaptorTimetableCompiler는 다이제스트·실시간 오버레이 Fail-Closed·심야 운행일 경계를 검증한다")
	void timetableCompilerValidatesDigestRealtimeOverlayAndServiceDateBoundaries() {
		CompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(RouteTimetable.empty());
		String digest = RaptorTimetableCompiler.computeTimetableDigest(RouteTimetable.empty());
		assertThat(digest).matches("^[a-f0-9]{64}$");
		assertThat(RaptorTimetableCompiler.computeTimetableDigest(RouteTimetable.empty())).isEqualTo(digest);
		assertThatThrownBy(() -> RaptorTimetableCompiler.computeTimetableDigest(null))
			.isInstanceOf(NullPointerException.class);

		assertThat(RaptorTimetableCompiler.compileRealtimeOverlay(compiled, null).available()).isFalse();
		TimetableRealtimeUpdates unknownTripUpdates = new TimetableRealtimeUpdates(
			"v1", true,
			List.of(new TimetableRealtimeUpdate("missing-trip", 10, 10, false, "snap-1", Instant.parse("2026-07-01T00:00:00Z"))),
			List.of(),
			null);
		assertThat(RaptorTimetableCompiler.compileRealtimeOverlay(compiled, unknownTripUpdates).available()).isFalse();

		LocalDate serviceDate = LocalDate.of(2026, 7, 1);
		// 00:30 KST(1800초)는 03:00 경계 이전이므로 다음 운행일 포함
		assertThat(RaptorTimetableCompiler.realtimeQueryServiceDates(serviceDate, 1_800))
			.containsExactly(serviceDate, serviceDate.plusDays(1));
		// 03:30 KST(12600초)는 03:00~03:59 구간이므로 직전 운행일 포함
		assertThat(RaptorTimetableCompiler.realtimeQueryServiceDates(serviceDate, 12_600))
			.containsExactly(serviceDate, serviceDate.minusDays(1));
		// 12:00 KST(43200초)는 당일만 조회
		assertThat(RaptorTimetableCompiler.realtimeQueryServiceDates(serviceDate, 43_200))
			.containsExactly(serviceDate);

		assertThat(RaptorTimetableCompiler.selectAlightingCarDoors(Map.of(), null, "l1", "up", false, false)).isEmpty();
		assertThatThrownBy(() -> RaptorTimetableCompiler.departureEvents(
			compiled.activeServiceDay(serviceDate), "st-1", 200, 100, RealtimeOverlay.empty()))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("earliestDepartureSeconds");
	}

	@Test
	@DisplayName("RaptorItineraryProjector는 음수 여유·빈 구간·환승 누락·실현 불가 환승을 Fail-Closed로 거부한다")
	void itineraryProjectorFailsClosedOnInvalidMetricsAndFiltersTransferDoors() {
		assertThatThrownBy(() -> RaptorItineraryProjector.itineraryMetrics(List.of(), -1))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("boardingSlackSeconds");
		assertThatThrownBy(() -> RaptorItineraryProjector.itineraryMetrics(List.of(), 60))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("at least one ride");

		Instant t0 = Instant.parse("2026-07-01T00:00:00Z");
		Instant t1 = Instant.parse("2026-07-01T00:05:00Z");
		Instant t2 = Instant.parse("2026-07-01T00:06:00Z");
		Instant t3 = Instant.parse("2026-07-01T00:10:00Z");
		var ride1 = new JourneyRideProjection("l1", "tr1", "s2", "s1", "s2", "LOCAL", t0, t1, null, null, List.of(), List.of(), List.of(), List.of());
		var ride2 = new JourneyRideProjection("l2", "tr2", "s3", "s2", "s3", "LOCAL", t2, t3, null, null, List.of(), List.of(), List.of(), List.of());
		assertThatThrownBy(() -> RaptorItineraryProjector.itineraryMetrics(List.of(ride1, ride2), 60))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("consecutive rides require a verified transfer");

		var infeasibleTransfer = new JourneyAccessProjection(
			JourneyAccessKind.TRANSFER, "s2", "s2", 120, 80, false, true, "VERIFIED");
		assertThatThrownBy(() -> RaptorItineraryProjector.itineraryMetrics(List.of(ride1, infeasibleTransfer, ride2), 60))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("feasible");

		var transferDoor = new AlightingCarDoor(3, 2, "TRANSFER");
		var elevatorDoor = new AlightingCarDoor(5, 1, "ELEVATOR");
		assertThat(RaptorItineraryProjector.fastTransferCarDoorsOnly(null)).isEmpty();
		assertThat(RaptorItineraryProjector.fastTransferCarDoorsOnly(List.of(transferDoor, elevatorDoor)))
			.containsExactly(transferDoor);
	}

	@Test
	@DisplayName("RaptorDestinationComposition과 RaptorForwardRoundScanner는 지배·정렬·빈 입력 경계를 결정론적으로 처리한다")
	void destinationCompositionAndForwardScannerHandleDominanceAndBoundaryKeys() {
		assertThat(RaptorDestinationComposition.classifyPersonas(null)).isEmpty();
		assertThat(RaptorDestinationComposition.assignPersonas(List.of())).isEmpty();

		Label cleanFast = new Label("dst", 500, 0, 1, List.of(), new int[0], 0, (byte) 0, 0);
		Label stairSlow = new Label("dst", 600, 0, 1, List.of(), new int[0], 0, RouteTimetableRaptorPlanner.WARNING_STAIRS, 0);
		Label staleFast = new Label("dst", 450, 0, 1, List.of(), new int[0], 0, RouteTimetableRaptorPlanner.WARNING_STALE, 0);
		assertThat(RaptorDestinationComposition.dominates(cleanFast, stairSlow, true, true)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(staleFast, cleanFast, true, true)).isFalse();
		assertThat(RaptorDestinationComposition.dominates(staleFast, cleanFast, false, true)).isTrue();

		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(
			100, RouteTimetableRaptorPlanner.WARNING_STAIRS, 1,
			120, (byte) 0, 2, true)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(
			100, RouteTimetableRaptorPlanner.WARNING_STAIRS, 1,
			120, (byte) 0, 2, false)).isLessThan(0);

		ReadyBoarding first = RaptorForwardRoundScanner.updateBestReadyBoarding(null, 10, 1, 300, (byte) 0, false);
		ReadyBoarding better = RaptorForwardRoundScanner.updateBestReadyBoarding(first, 11, 2, 250, (byte) 0, false);
		ReadyBoarding worse = RaptorForwardRoundScanner.updateBestReadyBoarding(better, 12, 3, 400, (byte) 0, false);
		assertThat(better.earliestDepartureSeconds()).isEqualTo(250);
		assertThat(worse).isSameAs(better);
	}
}
