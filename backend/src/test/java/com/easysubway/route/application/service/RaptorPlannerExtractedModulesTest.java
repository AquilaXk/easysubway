package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.ActiveJourneySnapshotPort;
import com.easysubway.journey.application.JourneyAlternatives;
import com.easysubway.journey.application.JourneyExecutionResult;
import com.easysubway.journey.application.JourneyProfileResourcePolicy;
import com.easysubway.journey.application.JourneyRaptorPort.ScanMetrics;
import com.easysubway.journey.application.JourneyRaptorPruningInventoryV1;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteAccessData;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import com.easysubway.route.application.service.RaptorProfileTripIndex.ProfileLimitTracker;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.AlightingCarDoor;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessKind;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyPlan;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyRideProjection;
import com.easysubway.route.application.service.RaptorTimetableModels.Label;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimit;
import com.easysubway.route.application.service.RaptorTimetableModels.ProfilePlanningLimitException;
import com.easysubway.route.application.service.RaptorTimetableModels.ReadyBoarding;
import com.easysubway.route.application.service.RaptorTimetableModels.ScanResult;
import com.easysubway.route.application.service.RaptorTimetableModels.ServiceDay;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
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
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(RouteTimetable.empty());

		assertThat(RaptorLowerBoundCalculator.computeStationLowerBounds(compiled, -1)).isEmpty();
		assertThat(RaptorLowerBoundCalculator.computeProfileLowerBounds(compiled, 0, List.of(RaptorRealtimeOverlay.empty())))
			.isEmpty();
		assertThat(RaptorLowerBoundCalculator.computeProfileLowerBoundsFrom(compiled, -1, List.of()))
			.isEmpty();

		var input = RouteTimetableRaptorPlanner.scanInput(new JourneyRaptorQuery(
			"01K1Y000000000000000000008", "s1", "s2",
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-01T00:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 2, () -> false));
		assertThat(RaptorLowerBoundCalculator.forwardRemainingBoardings(
			compiled, input, RaptorRealtimeOverlay.empty(), 0, 2)).isEmpty();

		LocalDate day = LocalDate.of(2026, 7, 1);
		RouteTimetable oneLine = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul")),
			List.of(new TransitTrip("t1", "r1", "svc", "s2", "up", "LOCAL", 0)),
			List.of(
				new TransitStopTime("t1", 1, "s1", "l1", 100, 100, 0, 0),
				new TransitStopTime("t1", 2, "s2", "l1", 200, 200, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty());
		RaptorCompiledTimetable compiledOneLine = new RouteTimetableRaptorPlanner().compile(oneLine);
		assertThat(RaptorLowerBoundCalculator.forwardRemainingBoardings(
			compiledOneLine, input, RaptorRealtimeOverlay.empty(), -1, 2))
			.hasSize(compiledOneLine.stationCount() * compiledOneLine.lineCount())
			.containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);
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
	@DisplayName("RaptorTimetableCompiler는 다이제스트·실시간 오버레이 Fail-Closed·심야 운행일 경계를 검증한다")
	void timetableCompilerValidatesDigestRealtimeOverlayAndServiceDateBoundaries() {
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(RouteTimetable.empty());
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
			compiled.activeServiceDay(serviceDate), "st-1", 200, 100, RaptorRealtimeOverlay.empty()))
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
		var ride1 = new JourneyRideProjection("l1", "tr1", "s2", "s1", "s2", "LOCAL", t0, t1, null, null, List.of(), List.of(), List.of(), List.of(), "SUBWAY");
		var ride2 = new JourneyRideProjection("l2", "tr2", "s3", "s2", "s3", "LOCAL", t2, t3, null, null, List.of(), List.of(), List.of(), List.of(), "SUBWAY");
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

		// 용량 축출(evictWorstActiveSlots)이 출발시각 -> 경고 수 -> 슬롯 번호 순으로 최악 슬롯을 제거하는지 검증한다.
		RaptorScanWorkspace ws = new RaptorScanWorkspace();
		ws.setRtActive(0, true);
		ws.rtEarliestDepartureSeconds[0] = 300;
		ws.rtWarningBits[0] = 0;
		ws.setRtActive(1, true);
		ws.rtEarliestDepartureSeconds[1] = 300;
		ws.rtWarningBits[1] = RouteTimetableRaptorPlanner.WARNING_STAIRS;
		ws.setRtActive(3, true);
		ws.rtEarliestDepartureSeconds[3] = 300;
		ws.rtWarningBits[3] = (byte) (RouteTimetableRaptorPlanner.WARNING_STAIRS | RouteTimetableRaptorPlanner.WARNING_STALE);
		RaptorForwardRoundScanner.enforceRealtimeBagCapacity(ws, 2);
		assertThat(ws.isRtActive(3)).isFalse();
		assertThat(ws.isRtActive(0)).isTrue();
		assertThat(ws.isRtActive(1)).isTrue();

		ws.setReadyActive(0, true);
		ws.readyEarliestDepartureSeconds[0] = 500;
		ws.readyWarningBits[0] = 0;
		ws.setReadyActive(2, true);
		ws.readyEarliestDepartureSeconds[2] = 600;
		ws.readyWarningBits[2] = 0;
		RaptorForwardRoundScanner.enforceReadyCapacity(ws, 1);
		assertThat(ws.isReadyActive(2)).isFalse();
		assertThat(ws.isReadyActive(0)).isTrue();

		// buildJourneyPlan은 빈 결과일 때 stairFreeStatus=null과 바인딩된 측정 관측값을 일관되게 기록한다.
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(RouteTimetable.empty());
		String sha = compiled.routeBundleSha256();
		String reqId = "01K1Y000000000000000000007";
		var serving = new JourneyExecutionResult.ActiveServingIdentity(
			JourneyExecutionResult.ActiveServingIdentity.Status.OBSERVED,
			"b".repeat(64), "c".repeat(64), "sha256:" + "d".repeat(64), "e".repeat(40), "03:00");
		var readiness = new JourneyExecutionResult.ActiveReadinessIdentity(
			1, "journey-v3-active-readiness", "backend-a", "d".repeat(64),
			"sha256:" + "f".repeat(64), "1".repeat(64), "2".repeat(64), sha,
			"bundle-1", 1, 7L, "Asia/Seoul", "03:00", 1, true, false,
			Instant.parse("2026-08-11T00:10:00Z"), Instant.parse("2026-08-10T23:59:00Z"), "3".repeat(64));
		var reqIdentity = new ActiveJourneySnapshotPort.RequestExecutionIdentity(reqId, sha, 7L, readiness, serving);
		var measurement = new JourneyRequestMeasurement(reqId);
		measurement.observeActiveRegistryRead(reqId, sha, 7L);
		measurement.bindActiveIdentity(reqIdentity);
		JourneyPlan emptyPlan = RaptorItineraryProjector.buildJourneyPlan(
			null,
			compiled,
			RaptorRealtimeOverlay.empty(),
			new ScanResult(new ServiceDay(LocalDate.of(2026, 7, 1), 0), JourneyAlternatives.Selection.empty(), new ScanMetrics(1, 2, 3)),
			measurement,
			reqId,
			sha,
			7L
		);
		assertThat(emptyPlan.itineraries()).isEmpty();
		assertThat(emptyPlan.stairFreeStatus()).isNull();
		assertThat(emptyPlan.scanMetrics()).isEqualTo(new ScanMetrics(1, 2, 3));
		assertThat(emptyPlan.measurementObservation()).isNotNull();
		assertThat(emptyPlan.measurementObservation().identity().generation()).isEqualTo(7L);

		// compileRealtimeOverlay는 중복 trip 업데이트와 음수 시각 전이를 Fail-Closed(빈 오버레이)로 거부한다.
		LocalDate day = LocalDate.of(2026, 7, 1);
		RouteTimetable oneTrip = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul")),
			List.of(new TransitTrip("t1", "r1", "svc", "s2", "up", "LOCAL", 0)),
			List.of(
				new TransitStopTime("t1", 1, "s1", "l1", 100, 100, 0, 0),
				new TransitStopTime("t1", 2, "s2", "l1", 200, 200, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		RaptorCompiledTimetable compiledOne = new RouteTimetableRaptorPlanner().compile(oneTrip);
		Instant obsAt = Instant.parse("2026-07-01T00:00:00Z");
		TimetableRealtimeUpdate validUpdate = new TimetableRealtimeUpdate("t1", 30, 30, false, "snap-1", obsAt);
		assertThat(RaptorTimetableCompiler.compileRealtimeOverlay(
			compiledOne, new TimetableRealtimeUpdates("v1", true, List.of(validUpdate), List.of(), null)).available())
			.isTrue();
		assertThat(RaptorTimetableCompiler.compileRealtimeOverlay(
			compiledOne, new TimetableRealtimeUpdates("v1", true, List.of(validUpdate, validUpdate), List.of(), null)).available())
			.isFalse();
		TimetableRealtimeUpdate negativeArrival = new TimetableRealtimeUpdate("t1", -200, -200, false, "snap-1", obsAt);
		assertThat(RaptorTimetableCompiler.compileRealtimeOverlay(
			compiledOne, new TimetableRealtimeUpdates("v1", true, List.of(negativeArrival), List.of(), null)).available())
			.isFalse();
	}

	@Test
	@DisplayName("4-ary LongMinHeap과 역방향 무할당 십진 문자열 비교기가 기준 순서와 정확히 일치한다")
	void fourAryHeapAndZeroAllocDecimalCompareMatchReferenceOrder() {
		var heap = new RaptorProfileForwardScan.LongMinHeap(4);
		assertThat(heap.isEmpty()).isTrue();
		assertThatThrownBy(heap::poll).isInstanceOf(IllegalStateException.class);

		var random = new java.util.Random(42L);
		long[] values = new long[500];
		for (int i = 0; i < values.length; i += 1) {
			values[i] = random.nextLong();
			heap.add(values[i]);
		}
		long[] expected = values.clone();
		java.util.Arrays.sort(expected);
		for (long value : expected) {
			assertThat(heap.poll()).isEqualTo(value);
		}
		assertThat(heap.isEmpty()).isTrue();

		int[] samples = {-100, -10, -2, -1, 0, 1, 2, 9, 10, 11, 19, 20, 99, 100, 999, 1000, Integer.MAX_VALUE};
		char[] suffixes = {'\0', '/', ':'};
		byte[] digitsA = new byte[12];
		byte[] digitsB = new byte[12];
		for (int a : samples) {
			for (char nextA : suffixes) {
				String strA = nextA == '\0' ? Integer.toString(a) : Integer.toString(a) + nextA;
				for (int b : samples) {
					for (char nextB : suffixes) {
						String strB = nextB == '\0' ? Integer.toString(b) : Integer.toString(b) + nextB;
						int actual = ReverseTimetableRaptorPlanner.compareIntWithNextChar(
							a, nextA, b, nextB, digitsA, digitsB);
						int expectedCmp = strA.compareTo(strB);
						assertThat(Integer.signum(actual))
							.as("compare(%s, %s)", strA, strB)
							.isEqualTo(Integer.signum(expectedCmp));
					}
				}
			}
		}
	}

	@Test
	@DisplayName("PatternTripTable SoA는 64셀 초과 다중 워드 승·하차 비트마스크와 무승차 열차 건너뛰기를 정확히 보존한다")
	void patternTripTablePreservesMultiWordPickupDropOffBitmasks() {
		LocalDate serviceDate = LocalDate.of(2026, 5, 1);
		List<TransitTrip> trips = new java.util.ArrayList<>();
		List<TransitStopTime> stopTimes = new java.util.ArrayList<>();
		// 3 stops × 30 trips = 90 cells (> 64-bit word boundary)
		for (int t = 0; t < 30; t += 1) {
			String tripId = String.format("trip-%02d", t);
			trips.add(new TransitTrip(tripId, "r1", "cal-1", "st-2", "up", "LOCAL", 0));
			int baseSec = 28_800 + t * 300;
			int pickupAtStop1 = (t == 20) ? 1 : 0; // trip 20 disallows pickup at stop 1 (cell 50)
			int dropOffAtStop2 = (t == 25) ? 1 : 0; // trip 25 disallows drop-off at stop 2 (cell 85, word 1)
			stopTimes.add(new TransitStopTime(tripId, 1, "st-0", "line-1", baseSec, baseSec, 0, 1));
			stopTimes.add(new TransitStopTime(tripId, 2, "st-1", "line-1", baseSec + 120, baseSec + 120, pickupAtStop1, 0));
			stopTimes.add(new TransitStopTime(tripId, 3, "st-2", "line-1", baseSec + 240, baseSec + 240, 1, dropOffAtStop2));
		}
		RouteTimetable timetable = new RouteTimetable(
			List.of(new ServiceCalendar("cal-1", true, true, true, true, true, true, true, serviceDate, serviceDate, "Asia/Seoul")),
			List.of(),
			List.of(new TransitRoute("r1", "line-1", "1", "1호선", "up", "Asia/Seoul")),
			trips,
			stopTimes,
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(timetable);
		var day = compiled.activeServiceDay(serviceDate);
		// 모든 30개 열차(90셀, 64-bit 워드 경계 초과)를 단일 PatternTripTable로 구성해 다중 워드 비트마스크와 건너뛰기를 검증한다.
		var table = RaptorActiveServiceDay.PatternTripTable.from(day.trips(), 3);
		assertThat(table.isEmpty()).isFalse();
		assertThat(table.allowsPickup(1, 20)).isFalse();
		assertThat(table.allowsPickup(1, 21)).isTrue();
		assertThat(table.allowsDropOff(2, 25)).isFalse();
		assertThat(table.allowsDropOff(2, 24)).isTrue();
		// Earliest boardable at stop 1 for trip 20's departure time must skip trip 20 and return trip 21.
		int trip20Dep = table.departureSeconds(1, 20);
		assertThat(table.earliestBoardableTripSlot(1, trip20Dep)).isEqualTo(21);
		assertThat(day.patternTripTable(-1, 3).isEmpty()).isTrue();
		assertThat(day.patternTripTable(999, 3).isEmpty()).isTrue();
		assertThat(RaptorActiveServiceDay.PatternTripTable.from(List.of(), 3).isEmpty()).isTrue();
		assertThat(RaptorActiveServiceDay.PatternTripTable.from(day.trips(), 0).isEmpty()).isTrue();
	}

	@Test
	@DisplayName("PrimitiveProfileLabelPool 무할당 ASCII·ISO 날짜 비교기가 String.compareTo와 부호 동치이다")
	void profileLabelPoolZeroAllocComparatorsMatchStringCompareTo() {
		int[] samples = {Integer.MIN_VALUE, -100, -10, -2, -1, 0, 1, 2, 9, 10, 11, 19, 20, 99, 100, Integer.MAX_VALUE};
		int[] terminators = {-1, ':', '/'};
		byte[] bufA = new byte[16];
		byte[] bufB = new byte[16];
		for (int a : samples) {
			for (int termA : terminators) {
				String sA = termA < 0 ? Integer.toString(a) : (a + String.valueOf((char) termA));
				for (int b : samples) {
					for (int termB : terminators) {
						String sB = termB < 0 ? Integer.toString(b) : (b + String.valueOf((char) termB));
						int actual = RaptorProfileLabelPool.compareDecimalAscii(
							a, b, termA, termB, bufA, bufB);
						assertThat(Integer.signum(actual))
							.as("compareDecimalAscii(%s, %s)", sA, sB)
							.isEqualTo(Integer.signum(sA.compareTo(sB)));
					}
				}
			}
		}
		LocalDate[] dates = {null, LocalDate.of(2026, 5, 1), LocalDate.of(2026, 5, 2), LocalDate.of(2027, 1, 1)};
		for (LocalDate left : dates) {
			for (LocalDate right : dates) {
				int actual = RaptorProfileLabelPool.compareIsoDate(left, right);
				int expected = String.valueOf(left).compareTo(String.valueOf(right));
				assertThat(Integer.signum(actual))
					.as("compareIsoDate(%s, %s)", left, right)
					.isEqualTo(Integer.signum(expected));
			}
		}
	}

	@Test
	@DisplayName("상태 키 패킹 범위 가드, PrimitiveProfileLabelPool 자기 비교·캐시 경로 및 JourneyPlan 불변식을 검증한다")
	void stateKeyPackingGuardsProfileLabelPoolAndJourneyPlanInvariants() {
		assertThat(ReverseTimetableRaptorPlanner.packReverseStateKey(0, 0, 0, 0)).isZero();
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(-1, 0, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(64, 0, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, -1, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, 1 << 23, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, 0, -1, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, 0, 1 << 22, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, 0, 0, -1))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> ReverseTimetableRaptorPlanner.packReverseStateKey(0, 0, 0, 1 << 12))
			.isInstanceOf(IllegalArgumentException.class);

		assertThat(RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(0, 0, -1)).isZero();
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(-1, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(128, 0, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(0, -1, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(0, 1 << 28, 0))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(0, 0, -2))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> RaptorProfileForwardScan.ProfileMultiLabelForwardScan.packProfileStateKey(0, 0, 1 << 27))
			.isInstanceOf(IllegalArgumentException.class);

		var pool = new RaptorProfileLabelPool(4);
		int root = pool.allocate(100, 100, 0, 0, -1, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK, -1, -1, -1, -1, -1, null, null, null);
		int child = pool.allocate(100, 200, 1, 1, 0, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK, root, 7, 0, 1, -1, LocalDate.of(2026, 7, 1), null, null);
		assertThat(RaptorProfileLabelPool.sameVector(pool, root, root)).isTrue();
		assertThat(RaptorProfileLabelPool.compareTrace(pool, child, child)).isZero();
		assertThat(RaptorProfileLabelPool.traceKey(pool, -1)).isEmpty();
		String firstKey = RaptorProfileLabelPool.traceKey(pool, child);
		assertThat(firstKey).isEqualTo("/2026-07-01:7:0:1:-1");
		assertThat(RaptorProfileLabelPool.traceKey(pool, child)).isEqualTo(firstKey);
		int grandChild = pool.allocate(100, 300, 2, 2, 1, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK, child, 8, 1, 2, 5, LocalDate.of(2026, 7, 1), null, null);
		assertThat(RaptorProfileLabelPool.traceKey(pool, grandChild))
			.isEqualTo("/2026-07-01:7:0:1:-1/2026-07-01:8:1:2:5");
		assertThat(RaptorProfileLabelPool.compareTrace(pool, child, grandChild)).isLessThan(0);

		assertThatThrownBy(() -> new JourneyPlan(
			List.of(), new ScanMetrics(0, 0, 0), null, JourneyAlternatives.StairFreeStatus.INCLUDED))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	@DisplayName("RaptorForwardRoundScanner.sameTripPassThroughItineraries는 미존재 역·노선·비일치·취소·하차불가 경계를 안전하게 처리한다")
	void scanFromSameTripHandlesMissingEntitiesCancellationAndDropOffRestrictions() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		RouteTimetable timetable = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(
				new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul"),
				new TransitRoute("r2", "l2", "2", "2호선", "up", "Asia/Seoul")),
			List.of(
				new TransitTrip("t-other", "r1", "svc", "s3", "up", "LOCAL", 0),
				new TransitTrip("t-same", "r1", "svc", "s3", "up", "LOCAL", 0)),
			List.of(
				new TransitStopTime("t-other", 1, "s0", "l1", 28_800, 28_800, 0, 0),
				new TransitStopTime("t-other", 2, "s1", "l1", 29_100, 29_100, 0, 0),
				new TransitStopTime("t-other", 3, "s2", "l1", 29_400, 29_400, 0, 0),
				new TransitStopTime("t-other", 4, "s3", "l1", 29_700, 29_700, 0, 0),
				new TransitStopTime("t-same", 1, "s0", "l1", 28_800, 28_800, 0, 0),
				new TransitStopTime("t-same", 2, "s1", "l1", 29_100, 29_100, 0, 0),
				new TransitStopTime("t-same", 3, "s2", "l1", 29_400, 29_400, 0, 1),
				new TransitStopTime("t-same", 4, "s3", "l1", 29_700, 29_700, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		var planner = new RouteTimetableRaptorPlanner();
		RaptorCompiledTimetable compiled = planner.compile(timetable);
		Instant viaArrival = day.atStartOfDay(java.time.ZoneId.of("Asia/Seoul")).toInstant().plusSeconds(29_100);
		String reqId = "01K1Y000000000000000000009";
		var baseQuery = new JourneyRaptorQuery(
			reqId, "s1", "s3",
			new JourneyRaptorQuery.DepartAt(viaArrival),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 2, () -> false
		);
		var pool = new RouteTimetableRaptorPlanner.ScanWorkspacePool();

		var missingLinePlan = RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			pool, baseQuery, compiled, day, "t-same", "missing-line", viaArrival,
			RaptorRealtimeOverlay.empty(), new JourneyRequestMeasurement(reqId), reqId, compiled.routeBundleSha256(), 1L);
		assertThat(missingLinePlan.itineraries()).isEmpty();

		var missingDestQuery = new JourneyRaptorQuery(
			reqId, "s1", "missing-dst",
			new JourneyRaptorQuery.DepartAt(viaArrival),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 2, () -> false
		);
		var missingDestPlan = RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			pool, missingDestQuery, compiled, day, "t-same", "l1", viaArrival,
			RaptorRealtimeOverlay.empty(), new JourneyRequestMeasurement(reqId), reqId, compiled.routeBundleSha256(), 1L);
		assertThat(missingDestPlan.itineraries()).isEmpty();

		var emptyDayPlan = RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			pool, baseQuery, compiled, day.plusDays(1), "t-same", "l1", viaArrival,
			RaptorRealtimeOverlay.empty(), new JourneyRequestMeasurement(reqId), reqId, compiled.routeBundleSha256(), 1L);
		assertThat(emptyDayPlan.itineraries()).isEmpty();

		var cancelledOverlay = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"v1", true,
			List.of(new TimetableRealtimeUpdate("t-same", 0, 0, true, "snap-cancel", viaArrival)),
			List.of(), null));
		var cancelledPlan = RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			pool, baseQuery, compiled, day, "t-same", "l1", viaArrival,
			cancelledOverlay, new JourneyRequestMeasurement(reqId), reqId, compiled.routeBundleSha256(), 1L);
		assertThat(cancelledPlan.itineraries()).isEmpty();

		var okPlan = RaptorForwardRoundScanner.sameTripPassThroughItineraries(
			pool, baseQuery, compiled, day, "t-same", "l1", viaArrival,
			RaptorRealtimeOverlay.empty(), new JourneyRequestMeasurement(reqId), reqId, compiled.routeBundleSha256(), 1L);
		assertThat(okPlan.itineraries()).hasSize(1);
	}

	@Test
	@DisplayName("RaptorProfileForwardScan은 직결(혼합 노선) 패턴의 remainingAfterBoarding 폴백과 하차 제한을 정확히 계산한다")
	void profileForwardScanHandlesMixedLineThroughRunningPattern() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		RouteTimetable mixedLineTimetable = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(
				new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul"),
				new TransitRoute("r2", "l2", "2", "2호선", "up", "Asia/Seoul")),
			List.of(new TransitTrip("t-through", "r1", "svc", "s3", "up", "LOCAL", 0)),
			List.of(
				new TransitStopTime("t-through", 1, "s0", "l1", 28_800, 28_800, 0, 0),
				new TransitStopTime("t-through", 2, "s1", "l2", 29_100, 29_100, 0, 1),
				new TransitStopTime("t-through", 3, "s2", "l2", 29_400, 29_400, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		var planner = new RouteTimetableRaptorPlanner();
		RaptorCompiledTimetable compiled = planner.compile(mixedLineTimetable);
		Instant windowStart = day.atStartOfDay(java.time.ZoneId.of("Asia/Seoul")).toInstant().plusSeconds(28_600);
		var query = new JourneyRaptorQuery(
			"01K1Y000000000000000000010", "s0", "s2",
			new JourneyRaptorQuery.DepartBetween(windowStart, windowStart.plusSeconds(600)),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 2, () -> false
		);
		var limits = new JourneyProfileResourcePolicy.ProfilePlanningLimits(100_000L, 32, 32, 64);
		var points = planner.departureProfile(query, compiled, RaptorRealtimeOverlay.empty(), limits, null);
		assertThat(points).isNotEmpty();
		assertThat(points.stream().flatMap(p -> p.itineraries().stream()).toList()).isNotEmpty();
	}

	@Test
	@DisplayName("PrimitiveLongObjectMap clear·재사용·가드와 PrimitiveProfileLabelPool·RaptorRealtimeOverlay 경계 분기를 검증한다")
	void primitiveLongObjectMapClearAndProfilePoolOverlayBoundaries() {
		assertThatThrownBy(() -> new PrimitiveLongObjectMap<String>(-1))
			.isInstanceOf(IllegalArgumentException.class);
		var map = new PrimitiveLongObjectMap<String>(4);
		assertThatThrownBy(() -> map.get(PrimitiveLongObjectMap.EMPTY_KEY))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> map.put(PrimitiveLongObjectMap.EMPTY_KEY, "x"))
			.isInstanceOf(IllegalArgumentException.class);
		for (long k = 0; k < 20; k += 1) {
			map.put(k, "v" + k);
		}
		assertThat(map.touchedCount()).isEqualTo(20);
		assertThat(map.get(19L)).isEqualTo("v19");
		map.clear();
		assertThat(map.touchedCount()).isZero();
		assertThat(map.get(0L)).isNull();
		assertThat(map.get(19L)).isNull();
		map.put(7L, "reused");
		assertThat(map.get(7L)).isEqualTo("reused");

		// compareIsoDate: 음수·5자리 연도 폴백 분기 및 encodeSlack 경계
		LocalDate[] extremeDates = {
			null,
			LocalDate.of(-1, 12, 31),
			LocalDate.of(2026, 7, 1),
			LocalDate.of(10_000, 1, 1)
		};
		for (LocalDate left : extremeDates) {
			for (LocalDate right : extremeDates) {
				int actual = RaptorProfileLabelPool.compareIsoDate(left, right);
				int expected = String.valueOf(left).compareTo(String.valueOf(right));
				assertThat(Integer.signum(actual)).isEqualTo(Integer.signum(expected));
			}
		}
		assertThat(RaptorProfileLabelPool.encodeSlack(null))
			.isEqualTo(RaptorProfileLabelPool.NO_TRANSFER_SLACK);
		assertThat(RaptorProfileLabelPool.encodeSlack(
			new com.easysubway.journey.application.JourneyProfileRaptorPort.NoTransfer()))
			.isEqualTo(RaptorProfileLabelPool.NO_TRANSFER_SLACK);
		assertThatThrownBy(() -> RaptorProfileLabelPool.encodeSlack(
			new com.easysubway.journey.application.JourneyProfileRaptorPort.MinimumTransferSeconds(Integer.MAX_VALUE)))
			.isInstanceOf(IllegalStateException.class);

		// PrimitiveProfileLabelPool: 9단계 체인(scratchLeft/Right 확장), discard 불일치, 빈 루트 compareTrace
		var pool = new RaptorProfileLabelPool(4);
		int root = pool.allocate(100, 100, 0, 0, -1, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK, -1, -1, -1, -1, -1, null, null, null);
		int prevA = root;
		int prevB = root;
		for (int i = 0; i < 10; i += 1) {
			prevA = pool.allocate(100, 100 + i * 10, i + 1, i + 1, 0, (byte) 0, 0, 0, 0,
				RaptorProfileLabelPool.NO_TRANSFER_SLACK,
				prevA, i, 0, 1, -1, LocalDate.of(2026, 7, 1), null, null);
			prevB = pool.allocate(100, 100 + i * 10, i + 1, i + 1, 0, (byte) 0, 0, 0, 0,
				RaptorProfileLabelPool.NO_TRANSFER_SLACK,
				prevB, i, 0, 1, -1, LocalDate.of(2026, 7, 1), null, null);
		}
		int root2 = pool.allocate(100, 100, 0, 0, -1, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK, -1, -1, -1, -1, -1, null, null, null);
		assertThat(RaptorProfileLabelPool.compareTrace(pool, prevA, prevB)).isZero();
		assertThat(RaptorProfileLabelPool.compareTrace(pool, root, root2)).isZero();
		assertThat(RaptorProfileLabelPool.compareTrace(pool, root, prevA)).isLessThan(0);

		// traceKeys 초기화 후 ensureCapacity 확장 및 compareTraceToCandidate 전 분기
		RaptorProfileLabelPool.traceKey(pool, prevA);
		for (int i = 0; i < 40; i += 1) {
			pool.allocate(100, 200 + i, 1, 1, 0, (byte) 0, 0, 0, 0,
				RaptorProfileLabelPool.NO_TRANSFER_SLACK,
				root, i, 0, 1, -1, LocalDate.of(2026, 7, 1), null, null);
		}
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, prevA, root, LocalDate.of(2026, 7, 1), 0, 0, 1, -1)).isGreaterThan(0);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, root, root, LocalDate.of(2026, 7, 1), -1, -1, -1, -1)).isZero();
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, root, root, LocalDate.of(2026, 7, 1), 5, 0, 1, -1)).isLessThan(0);
		assertThat(pool.fromStopIndex(root)).isEqualTo(-1);
		assertThat(pool.toStopIndex(root)).isEqualTo(-1);
		var wsPool = new RouteTimetableRaptorPlanner.ScanWorkspacePool(2);
		wsPool.release(null);
		assertThat(wsPool.idleCount()).isZero();
		int singleSeg = pool.allocate(100, 120, 1, 1, 0, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK,
			root, 5, 0, 2, 1, LocalDate.of(2026, 7, 1), null, null);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, singleSeg, root, LocalDate.of(2026, 7, 1), 5, 0, 2, 1)).isZero();
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, singleSeg, root, LocalDate.of(2026, 7, 1), 6, 0, 2, 1)).isLessThan(0);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, singleSeg, root, LocalDate.of(2026, 7, 1), 5, 1, 2, 1)).isLessThan(0);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, singleSeg, root, LocalDate.of(2026, 7, 1), 5, 0, 2, 2)).isLessThan(0);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, singleSeg, root, LocalDate.of(2026, 7, 2), 5, 0, 2, 1)).isLessThan(0);
		int twoSeg = pool.allocate(100, 150, 2, 2, 0, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK,
			singleSeg, 9, 1, 2, -1, LocalDate.of(2026, 7, 1), null, null);
		int altSingle = pool.allocate(100, 120, 1, 1, 0, (byte) 0, 0, 0, 0,
			RaptorProfileLabelPool.NO_TRANSFER_SLACK,
			root, 4, 0, 2, 1, LocalDate.of(2026, 7, 1), null, null);
		assertThat(RaptorProfileLabelPool.compareTraceToCandidate(
			pool, twoSeg, altSingle, LocalDate.of(2026, 7, 1), 9, 1, 2, -1)).isGreaterThan(0);

		// RoutePatternKey.equals/hashCode 전 분기
		var k1 = new RaptorTimetableModels.RoutePatternKey("r1", new int[]{0, 1}, new int[]{0, 0}, new int[]{0, 0});
		var kSame = new RaptorTimetableModels.RoutePatternKey("r1", new int[]{0, 1}, new int[]{0, 0}, new int[]{0, 0});
		var kDiffRoute = new RaptorTimetableModels.RoutePatternKey("r2", new int[]{0, 1}, new int[]{0, 0}, new int[]{0, 0});
		var kDiffStation = new RaptorTimetableModels.RoutePatternKey("r1", new int[]{0, 2}, new int[]{0, 0}, new int[]{0, 0});
		var kDiffLine = new RaptorTimetableModels.RoutePatternKey("r1", new int[]{0, 1}, new int[]{0, 1}, new int[]{0, 0});
		var kDiffAccess = new RaptorTimetableModels.RoutePatternKey("r1", new int[]{0, 1}, new int[]{0, 0}, new int[]{0, 1});
		assertThat(k1.equals(k1)).isTrue();
		assertThat(k1.equals("not-a-key")).isFalse();
		assertThat(k1.equals(kSame)).isTrue();
		assertThat(k1.hashCode()).isEqualTo(kSame.hashCode());
		assertThat(k1.equals(kDiffRoute)).isFalse();
		assertThat(k1.equals(kDiffStation)).isFalse();
		assertThat(k1.equals(kDiffLine)).isFalse();
		assertThat(k1.equals(kDiffAccess)).isFalse();

		// 비정렬 stopTimes 컴파일 + DEPART_BETWEEN 외 거부·미등록 역 프로필 빈 결과
		LocalDate profileDay = LocalDate.of(2026, 7, 1);
		var unsortedTimetable = new RouteTimetable(
			List.of(new ServiceCalendar(
				"svc", true, true, true, true, true, true, true, profileDay, profileDay.plusDays(1), "Asia/Seoul")),
			List.of(),
			List.of(new TransitRoute("r1", "l1", "1", "1호선", "main", "Asia/Seoul")),
			List.of(
				new TransitTrip("t1", "r1", "svc", "s2", "up", "SUBWAY", "LOCAL", "101", 0)),
			List.of(
				new TransitStopTime("t1", 2, "s2", "l1", 29_100, 29_100, 0, 0),
				new TransitStopTime("t1", 1, "s1", "l1", 28_800, 28_800, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty());
		RaptorCompiledTimetable compiledUnsorted = new RouteTimetableRaptorPlanner().compile(unsortedTimetable);
		assertThat(compiledUnsorted.stationDepartures("s1")).hasSize(1);
		assertThat(compiledUnsorted.stationDepartures("s1")).hasSize(1);
		Instant windowStart = profileDay.atStartOfDay(com.easysubway.journey.application.ServiceDayResolver.ZONE)
			.plusSeconds(28_500).toInstant();
		Instant windowEnd = profileDay.atStartOfDay(com.easysubway.journey.application.ServiceDayResolver.ZONE)
			.plusSeconds(29_000).toInstant();
		var departAtQuery = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "s1", "s2",
			new JourneyRaptorQuery.DepartAt(windowStart),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false);
		var profileLimits = new JourneyProfileResourcePolicy.ProfilePlanningLimits(
			64, 64, 64, 100_000);
		assertThatThrownBy(() -> RaptorDepartureProfilePlanner.departureProfile(
			departAtQuery, compiledUnsorted, d -> RaptorRealtimeOverlay.empty(),
			RaptorRealtimeOverlay.empty(), profileLimits, null))
			.isInstanceOf(IllegalArgumentException.class);
		var missingOriginQuery = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "missing", "s2",
			new JourneyRaptorQuery.DepartBetween(windowStart, windowEnd),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false);
		assertThat(RaptorDepartureProfilePlanner.departureProfile(
			missingOriginQuery, compiledUnsorted, d -> RaptorRealtimeOverlay.empty(),
			RaptorRealtimeOverlay.empty(), profileLimits, null)).isEmpty();
		var validBetweenQuery = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", "s1", "s2",
			new JourneyRaptorQuery.DepartBetween(windowStart, windowEnd),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false);
		assertThat(RaptorDepartureProfilePlanner.departureProfile(
			validBetweenQuery, compiledUnsorted, d -> RaptorRealtimeOverlay.empty(),
			RaptorRealtimeOverlay.empty(), profileLimits, null)).isNotEmpty();

		// RaptorRealtimeOverlay 경계: 음수/범위 초과 패턴
		RaptorRealtimeOverlay emptyOverlay = RaptorRealtimeOverlay.empty();
		assertThat(emptyOverlay.affectsPattern(-1)).isFalse();
		assertThat(emptyOverlay.affectsPattern(0)).isFalse();
		assertThat(emptyOverlay.affectsPattern(999)).isFalse();
	}

	@Test
	@DisplayName("RaptorLowerBoundCalculator.forwardRemainingBoardings는 음수 도착역·미도달·혼합 노선 승차금지·역외 보행 경계를 처리한다")
	void lowerBoundForwardRemainingBoardingsCoversMixedLineUnreachableAndFootpaths() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		var nodes = List.of(
			new com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode("p-o1", "s-out1", "l1", "PLATFORM"),
			new com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode("p-o2", "s-out2", "l2", "PLATFORM"));
		var walkEdge = new PathwayEdge(
			"e-walk", "p-o1", "p-o2", 120, 100, true, false, 0,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED", null, "STEP_FREE");
		var rules = List.of(
			new com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule(
				"r-out", "s-out1", "l1", "s-out2", "l2", "OUT_OF_STATION", 120, "e-walk", "e-walk", "VERIFIED"));
		var evidence = List.of(
			new com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence(
				"ev-out", "s-out1", "l1", "e-walk", "TRANSFER", "OFFICIAL_SOURCE", "VERIFIED", true, null));
		RouteTimetable tt = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(
				new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul"),
				new TransitRoute("r2", "l2", "2", "2호선", "up", "Asia/Seoul")),
			List.of(
				new TransitTrip("t-mixed", "r1", "svc", "s-dst", "up", "LOCAL", 0),
				new TransitTrip("t-isolated", "r2", "svc", "s-iso2", "up", "LOCAL", 0)),
			List.of(
				new TransitStopTime("t-mixed", 1, "s-nopickup", "l1", 28_500, 28_500, 1, 0),
				new TransitStopTime("t-mixed", 2, "s-mid", "l1", 28_800, 28_800, 0, 1),
				new TransitStopTime("t-mixed", 3, "s-dst", "l2", 29_100, 29_100, 0, 0),
				new TransitStopTime("t-isolated", 1, "s-out1", "l1", 28_800, 28_800, 0, 0),
				new TransitStopTime("t-isolated", 2, "s-out2", "l2", 29_100, 29_100, 0, 0),
				new TransitStopTime("t-isolated", 3, "s-iso2", "l2", 29_400, 29_400, 0, 0)),
			List.of(),
			List.of(),
			null,
			new RouteAccessData(nodes, List.of(walkEdge), rules, evidence)
		);
		var planner = new RouteTimetableRaptorPlanner();
		RaptorCompiledTimetable compiled = planner.compile(tt);
		var input = new RaptorTimetableModels.ScanInput(
			"s-mid", "s-dst", new ServiceDay(day, 0), 28_000,
			1,
			com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset.STANDARD,
			com.easysubway.route.domain.ConstraintMode.ALLOW_WITH_WARNINGS, 4_000, 30, false, false, 2, 1, () -> false);

		int[] invalidDest = RaptorLowerBoundCalculator.forwardRemainingBoardings(
			compiled, input, RaptorRealtimeOverlay.empty(), -1, 2);
		assertThat(invalidDest).containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);

		int[] unreachableDest = RaptorLowerBoundCalculator.forwardRemainingBoardings(
			compiled, input, RaptorRealtimeOverlay.empty(), compiled.stationIndex("s-nopickup"), 2);
		assertThat(unreachableDest[compiled.stationIndex("s-nopickup") * compiled.lineCount()]).isZero();

		int[] mixedDest = RaptorLowerBoundCalculator.forwardRemainingBoardings(
			compiled, input, RaptorRealtimeOverlay.empty(), compiled.stationIndex("s-dst"), 2);
		assertThat(mixedDest[compiled.stationIndex("s-dst") * compiled.lineCount()]).isZero();

		// ActiveServiceDay.hasTrip 범위 밖 색인
		var activeDay = compiled.activeServiceDay(day);
		assertThat(activeDay.hasTrip(-1)).isFalse();
		assertThat(activeDay.hasTrip(99_999)).isFalse();
	}

	@Test
	@DisplayName("RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture는 null·중복 tripId 폴백·속성 불일치를 정확히 판별한다")
	void timetableCompilerRealtimeDepartureMatchingCoversNullDuplicateAndMismatches() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		RouteTimetable tt = new RouteTimetable(
			List.of(new ServiceCalendar("svc", true, true, true, true, true, true, true, day, day, "Asia/Seoul")),
			List.of(),
			List.of(new TransitRoute("r1", "l1", "1", "1호선", "up", "Asia/Seoul")),
			List.of(
				new TransitTrip("dup-trip", "r1", "svc", "s2", "up", "SUBWAY", "LOCAL", "1001", 0),
				new TransitTrip("dup-trip", "r1", "svc", "s2", "up", "SUBWAY", "EXPRESS", "1002", 0),
				new TransitTrip("uniq-trip", "r1", "svc", "s2", "up", "SUBWAY", "LOCAL", "2001", 0)),
			List.of(
				new TransitStopTime("dup-trip", 1, "s1", "l1", 28_800, 28_800, 0, 0),
				new TransitStopTime("dup-trip", 2, "s2", "l1", 29_100, 29_100, 0, 0),
				new TransitStopTime("uniq-trip", 1, "s1", "l1", 30_000, 30_000, 0, 0),
				new TransitStopTime("uniq-trip", 2, "s2", "l1", 30_300, 30_300, 0, 0)),
			List.of(),
			List.of(),
			null,
			RouteAccessData.empty()
		);
		RaptorCompiledTimetable compiled = new RouteTimetableRaptorPlanner().compile(tt);
		Instant tDup = day.atStartOfDay(java.time.ZoneId.of("Asia/Seoul")).toInstant().plusSeconds(28_800);
		Instant tUniq = day.atStartOfDay(java.time.ZoneId.of("Asia/Seoul")).toInstant().plusSeconds(30_000);

		var validUniq = new JourneyTimetableRealtimeResolver.Departure(
			"s1", "l1", "uniq-trip", "2001", "LOCAL", day, 1, tUniq, tUniq);
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(null, validUniq)).isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled, null)).isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "uniq-trip", "2001", "LOCAL", null, 1, tUniq, tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled, validUniq)).isTrue();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "uniq-trip", "9999", "LOCAL", day, 1, tUniq, tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "uniq-trip", "2001", "EXPRESS", day, 1, tUniq, tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s2", "l1", "uniq-trip", "2001", "LOCAL", day, 1, tUniq, tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l2", "uniq-trip", "2001", "LOCAL", day, 1, tUniq, tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "uniq-trip", "2001", "LOCAL", day, 1, tUniq.plusSeconds(1), tUniq)))
			.isFalse();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "uniq-trip", "2001", "LOCAL", day, 1, tUniq, tUniq.plusSeconds(1))))
			.isFalse();

		// 중복 tripId(lookup == -2) 폴백 루프: 단건 일치(true)와 미일치(false)
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "dup-trip", "1001", "LOCAL", day, 1, tDup, tDup)))
			.isTrue();
		assertThat(RaptorTimetableCompiler.matchesActiveJourneyRealtimeDeparture(compiled,
			new JourneyTimetableRealtimeResolver.Departure("s1", "l1", "dup-trip", "missing", "LOCAL", day, 1, tDup, tDup)))
			.isFalse();
	}

	@Test
	@DisplayName("JourneyAccessProjection은 미확인 계단 접근 시 includesStairs 불변식을 강제한다")
	void journeyAccessProjectionEnforcesStairAccessUnconfirmedInvariant() {
		JourneyAccessProjection unconfirmedWithStairs = new JourneyAccessProjection(
			JourneyAccessKind.TRANSFER,
			"s1",
			"s2",
			90,
			120,
			true,
			false,
			"UNVERIFIED",
			"IN_STATION",
			Boolean.FALSE,
			null,
			true,
			null,
			List.of()
		);
		assertThat(unconfirmedWithStairs.stairAccessUnconfirmed()).isTrue();
		assertThat(unconfirmedWithStairs.includesStairs()).isTrue();

		JourneyAccessProjection confirmedStepFree = new JourneyAccessProjection(
			JourneyAccessKind.TRANSFER,
			"s1",
			"s2",
			90,
			120,
			false,
			true,
			"VERIFIED",
			"IN_STATION",
			Boolean.FALSE,
			null,
			false,
			null,
			List.of()
		);
		assertThat(confirmedStepFree.stairAccessUnconfirmed()).isFalse();
		assertThat(confirmedStepFree.includesStairs()).isFalse();

		assertThatThrownBy(() -> new JourneyAccessProjection(
			JourneyAccessKind.TRANSFER,
			"s1",
			"s2",
			90,
			120,
			false,
			false,
			"UNVERIFIED",
			"IN_STATION",
			Boolean.FALSE,
			null,
			true,
			null,
			List.of()
		))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("unconfirmed stair access");
	}

	@Test
	@DisplayName("patternStops·patternStopCount와 selectTransition(null overlay)은 NPE 없이 유효 패턴과 전환 후보를 반환한다")
	void patternStopsAndSelectTransitionWithNullOverlayHandleNullSafely() {
		var compiled = new RouteTimetableRaptorPlanner()
			.compile(RouteTimetableRaptorPlannerOutOfStationTransferGoldenTest.timetable());

		assertThat(compiled.patternStops(0)).containsExactly(compiled.stopsByPattern(0));
		assertThat(compiled.patternStopCount(0)).isEqualTo(compiled.patternStops(0).length);
		assertThat(compiled.stopsByPattern(-1)).isNull();
		assertThat(compiled.stopsByPattern(compiled.routePatternCount())).isNull();
		assertThatThrownBy(() -> compiled.patternStops(-1))
			.isInstanceOf(ArrayIndexOutOfBoundsException.class);
		assertThatThrownBy(() -> compiled.patternStops(compiled.routePatternCount()))
			.isInstanceOf(ArrayIndexOutOfBoundsException.class);

		var footpaths = compiled.footpathsFromStation(compiled.stationIndex("station-b"));
		assertThat(footpaths).isNotNull().hasSize(2);
		int[] verifiedCandidates = footpaths[0].candidateTransitions();
		assertThat(verifiedCandidates).isNotEmpty();
		int verifiedTransition = verifiedCandidates[0];
		assertThat(compiled.selectTransition(verifiedCandidates, 0, false, false, null)).isEqualTo(verifiedTransition);
		assertThat(compiled.selectTransition(verifiedCandidates, 0, false, true, null)).isEqualTo(verifiedTransition);

		java.util.BitSet blocked = new java.util.BitSet();
		blocked.set(verifiedTransition);
		RaptorRealtimeOverlay blockedOverlay = RaptorRealtimeOverlay.blockedOnly(blocked);
		assertThat(compiled.selectTransition(verifiedCandidates, 0, false, false, blockedOverlay)).isEqualTo(-1);
		assertThat(compiled.selectTransition(verifiedCandidates, 0, false, true, blockedOverlay)).isEqualTo(-1);
	}

	@Test
	@DisplayName("PrimitiveLongObjectMap은 HashMap 동치·음수/패킹 키·덮어쓰기·다중 재해시·반복 clear 불변식을 보장한다")
	void primitiveLongObjectMapMatchesHashMapAcrossSpecialKeysRehashAndClearCycles() {
		assertThatThrownBy(() -> new PrimitiveLongObjectMap<String>(-1))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new PrimitiveLongObjectMap<String>(Integer.MIN_VALUE))
			.isInstanceOf(IllegalArgumentException.class);

		PrimitiveLongObjectMap<String> defaultMap = new PrimitiveLongObjectMap<>();
		assertThat(defaultMap.capacity()).isEqualTo(32);
		assertThat(defaultMap.touchedCount()).isZero();
		assertThatThrownBy(() -> defaultMap.get(PrimitiveLongObjectMap.EMPTY_KEY))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> defaultMap.put(PrimitiveLongObjectMap.EMPTY_KEY, "x"))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> defaultMap.put(0L, null))
			.isInstanceOf(NullPointerException.class);

		PrimitiveLongObjectMap<String> zeroHintMap = new PrimitiveLongObjectMap<>(0);
		assertThat(zeroHintMap.capacity()).isEqualTo(16);
		assertThat(zeroHintMap.touchedCount()).isZero();

		// Cycle 1: 음수·경계·순차 키 삽입 -> 다중 rehash(16 -> 32 -> 64 -> 128 -> 256 -> 512) 및 덮어쓰기 검증
		Map<Long, String> ref = new HashMap<>();
		long[] boundaryKeys = {Long.MIN_VALUE, Long.MIN_VALUE + 1L, -2L, 0L, 1L, Long.MAX_VALUE};
		for (long k : boundaryKeys) {
			defaultMap.put(k, "boundary:" + k);
			ref.put(k, "boundary:" + k);
		}
		assertPrimitiveMapMatchesReference(defaultMap, ref);

		for (long k = 2L; k <= 250L; k += 1) {
			String value = "seq:" + k;
			defaultMap.put(k, value);
			ref.put(k, value);
		}
		assertThat(defaultMap.capacity()).isGreaterThanOrEqualTo(512);
		assertPrimitiveMapMatchesReference(defaultMap, ref);

		int touchedBeforeOverwrite = defaultMap.touchedCount();
		for (long k : boundaryKeys) {
			defaultMap.put(k, "updated:" + k);
			ref.put(k, "updated:" + k);
		}
		for (long k = 2L; k <= 250L; k += 3) {
			String value = "seq-v2:" + k;
			defaultMap.put(k, value);
			ref.put(k, value);
		}
		assertThat(defaultMap.touchedCount()).isEqualTo(touchedBeforeOverwrite);
		assertPrimitiveMapMatchesReference(defaultMap, ref);
		assertThat(defaultMap.get(-3L)).isNull();
		assertThat(defaultMap.get(10_000L)).isNull();

		// clear #1: 모든 슬롯이 EMPTY_KEY·null로 복원되고 용량은 유지된다.
		int capacityAfterGrowth = defaultMap.capacity();
		defaultMap.clear();
		ref.clear();
		assertThat(defaultMap.capacity()).isEqualTo(capacityAfterGrowth);
		assertPrimitiveMapCleared(defaultMap);
		for (long k : boundaryKeys) {
			assertThat(defaultMap.get(k)).isNull();
		}

		// Cycle 2: 클러스터·비트 시프트 패킹 키 삽입/덮어쓰기 후 clear #2
		for (int round = 0; round < 4; round += 1) {
			for (int station = 0; station < 16; station += 1) {
				for (int line = 0; line < 4; line += 1) {
					long packedKey = ((long) round << 55) | ((long) station << 28) | line;
					String value = "packed:" + round + ":" + station + ":" + line;
					defaultMap.put(packedKey, value);
					ref.put(packedKey, value);
				}
			}
		}
		for (int i = 1; i <= 64; i += 1) {
			long highShiftKey = ((long) i) << 32;
			defaultMap.put(highShiftKey, "hi32:" + i);
			ref.put(highShiftKey, "hi32:" + i);
		}
		assertPrimitiveMapMatchesReference(defaultMap, ref);

		int touchedBeforePackedOverwrite = defaultMap.touchedCount();
		for (int i = 1; i <= 64; i += 2) {
			long highShiftKey = ((long) i) << 32;
			defaultMap.put(highShiftKey, "hi32-v2:" + i);
			ref.put(highShiftKey, "hi32-v2:" + i);
		}
		assertThat(defaultMap.touchedCount()).isEqualTo(touchedBeforePackedOverwrite);
		assertPrimitiveMapMatchesReference(defaultMap, ref);

		defaultMap.clear();
		ref.clear();
		assertPrimitiveMapCleared(defaultMap);

		// Cycle 3: 소용량 맵에서 패킹 키 다중 rehash -> clear -> 음수·패킹 키 재삽입 -> clear
		PrimitiveLongObjectMap<String> smallMap = new PrimitiveLongObjectMap<>(4);
		for (int i = 0; i < 180; i += 1) {
			long key = ((long) (i & 7) << 55) | ((long) (i >>> 3) << 28) | (i * 3L);
			smallMap.put(key, "s1:" + i);
			ref.put(key, "s1:" + i);
		}
		assertThat(smallMap.capacity()).isGreaterThanOrEqualTo(512);
		assertPrimitiveMapMatchesReference(smallMap, ref);

		smallMap.clear();
		ref.clear();
		assertPrimitiveMapCleared(smallMap);

		long[] cycle3Keys = {Long.MIN_VALUE, -2L, 0L, 1L << 48, (3L << 55) | (12L << 28) | 7L};
		for (long k : cycle3Keys) {
			smallMap.put(k, "c3:" + k);
			ref.put(k, "c3:" + k);
		}
		assertPrimitiveMapMatchesReference(smallMap, ref);
		smallMap.clear();
		assertPrimitiveMapCleared(smallMap);
	}

	@Test
	@DisplayName("PrimitiveLongObjectMap은 비트 시프트·패킹 키에서 퇴화 충돌 없이 슬롯을 고르게 분산한다")
	void primitiveLongObjectMapDistributesPackedKeysWithoutDegenerateClustering() {
		long[] highShiftKeys = new long[512];
		for (int i = 0; i < highShiftKeys.length; i += 1) {
			highShiftKeys[i] = ((long) i) << 32;
		}
		assertWellDistributedInTable(highShiftKeys);

		long[] packedStateKeys = new long[512];
		int idx = 0;
		for (int round = 0; round < 4; round += 1) {
			for (int station = 0; station < 16; station += 1) {
				for (int line = 0; line < 8; line += 1) {
					packedStateKeys[idx++] = ((long) round << 55) | ((long) station << 28) | line;
				}
			}
		}
		assertWellDistributedInTable(packedStateKeys);
	}

	private static void assertPrimitiveMapMatchesReference(
		PrimitiveLongObjectMap<String> actual,
		Map<Long, String> expected
	) {
		assertThat(actual.touchedCount()).isEqualTo(expected.size());
		int cap = actual.capacity();
		boolean[] touched = new boolean[cap];
		for (int i = 0; i < actual.touchedCount(); i += 1) {
			int slot = actual.touchedSlotAt(i);
			assertThat(slot).isBetween(0, cap - 1);
			assertThat(touched[slot]).as("duplicate touched slot %d", slot).isFalse();
			touched[slot] = true;
			long key = actual.keyAt(slot);
			assertThat(key).isNotEqualTo(PrimitiveLongObjectMap.EMPTY_KEY);
			assertThat(expected).containsKey(key);
			assertThat(actual.valueAt(slot)).isEqualTo(expected.get(key));
		}
		for (int slot = 0; slot < cap; slot += 1) {
			if (!touched[slot]) {
				assertThat(actual.keyAt(slot)).isEqualTo(PrimitiveLongObjectMap.EMPTY_KEY);
				assertThat(actual.valueAt(slot)).isNull();
			}
		}
		for (Map.Entry<Long, String> entry : expected.entrySet()) {
			assertThat(actual.get(entry.getKey())).isEqualTo(entry.getValue());
		}
	}

	private static void assertPrimitiveMapCleared(PrimitiveLongObjectMap<String> map) {
		assertThat(map.touchedCount()).isZero();
		for (int slot = 0; slot < map.capacity(); slot += 1) {
			assertThat(map.keyAt(slot)).isEqualTo(PrimitiveLongObjectMap.EMPTY_KEY);
			assertThat(map.valueAt(slot)).isNull();
		}
	}

	private static void assertWellDistributedInTable(long[] keys) {
		PrimitiveLongObjectMap<String> map = new PrimitiveLongObjectMap<>(keys.length);
		for (int i = 0; i < keys.length; i += 1) {
			map.put(keys[i], "v:" + i);
		}
		int cap = map.capacity();
		assertThat(cap).isEqualTo(1024);
		assertThat(map.touchedCount()).isEqualTo(keys.length);

		boolean[] occupied = new boolean[cap];
		int[] quarters = new int[4];
		int quarterSize = cap / 4;
		for (int i = 0; i < map.touchedCount(); i += 1) {
			int slot = map.touchedSlotAt(i);
			occupied[slot] = true;
			quarters[slot / quarterSize] += 1;
		}
		for (int q = 0; q < quarters.length; q += 1) {
			assertThat(quarters[q])
				.as("quarter %d occupancy", q)
				.isGreaterThanOrEqualTo(64);
		}

		int maxRun = 0;
		int currentRun = 0;
		for (int i = 0; i < cap * 2; i += 1) {
			if (occupied[i % cap]) {
				currentRun += 1;
				if (currentRun > maxRun) {
					maxRun = currentRun;
				}
			} else {
				currentRun = 0;
			}
		}
		assertThat(maxRun).isLessThan(64);

		for (int i = 0; i < keys.length; i += 1) {
			assertThat(map.get(keys[i])).isEqualTo("v:" + i);
		}
	}
}
