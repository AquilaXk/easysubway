package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyAccessProjection;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.JourneyItinerary;
import com.easysubway.route.application.service.RaptorTimetableModels.ScheduledTrip;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("Bounded McRAPTOR 단일 패턴 다차원 파레토 라벨 백 및 용량 제한 검증")
class RouteTimetableRaptorPlannerMcRaptorTest {

	private static final LocalDate SERVICE_DATE = LocalDate.of(2026, 7, 6);
	private static final String ORIGIN = "origin";
	private static final String DESTINATION = "destination";

	@Test
	@DisplayName("동일 패턴 내에서 계단 환승 최속 열차와 무단차 후행 열차가 모두 보존된다")
	void preservesBothStairAndStepFreeTripsOnSamePattern() {
		var planner = new RouteTimetableRaptorPlanner();
		// #454: 출발은 승강장이라 계단/무단차 선택은 환승에서 생긴다. 계단 환승 180m, 무단차 환승 400m.
		var timetable = transferStepFreeTimetable(List.of(
			new TransferEdge("x-stairs", 240, 180, true), new TransferEdge("x-stepfree", 600, 400, false)));

		var query = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV",
			ORIGIN,
			DESTINATION,
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-05T23:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.SLOW,
			JourneyRequest.MobilityProfile.STEP_FREE,
			JourneyRequest.ConstraintMode.NONE,
			1,
			2,
			() -> false
		);

		List<JourneyItinerary> results = planner.journeyItineraries(query, timetable).itineraries();

		assertThat(results)
			.hasSize(2)
			.extracting(
				RouteTimetableRaptorPlannerMcRaptorTest::durationMinutes,
				itinerary -> transferStep(itinerary).includesStairs()
			)
			.containsExactly(
				tuple(23L, true),
				tuple(27L, false)
			);
	}

	@Test
	@DisplayName("동일 패턴 내에서 선행 무단차 열차가 후행 계단 열차를 지배하여 축출한다")
	void supersetWarningTripDominatedAndPruned() {
		var planner = new RouteTimetableRaptorPlanner();
		// 무단차 환승이 더 짧다(180m). 계단 환승(400m)으로 타는 후행 열차는 지배된다.
		var timetable = transferStepFreeTimetable(List.of(
			new TransferEdge("x-stepfree", 240, 180, false), new TransferEdge("x-stairs", 600, 400, true)));

		var query = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV",
			ORIGIN,
			DESTINATION,
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-05T23:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.SLOW,
			JourneyRequest.MobilityProfile.STEP_FREE,
			JourneyRequest.ConstraintMode.NONE,
			1,
			2,
			() -> false
		);

		List<JourneyItinerary> results = planner.journeyItineraries(query, timetable).itineraries();

		assertThat(results)
			.hasSize(1)
			.extracting(
				RouteTimetableRaptorPlannerMcRaptorTest::durationMinutes,
				itinerary -> transferStep(itinerary).includesStairs()
			)
			.containsExactly(
				tuple(23L, false)
			);
	}

	@Test
	@DisplayName("ScanWorkspace 파레토 프런티어 용량 상한 초과 시 최악 라벨 축출 검증")
	void testFrontierCapacityEviction() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(3, 1, 1);
		for (int w = 0; w < 6; w += 1) {
			int slot = workspace.slot(1, 1, 0, w);
			workspace.setArrivalSeconds(slot, 1000 + w * 10);
			workspace.warningBits[slot] = (byte) w;
		}
		workspace.enforceStationFrontierCapacity(1, 1, 0, 4);

		int active = 0;
		for (int w = 0; w < 8; w += 1) {
			if (workspace.arrivalSeconds[workspace.slot(1, 1, 0, w)] != RouteTimetableRaptorPlanner.UNREACHED) {
				active += 1;
			}
		}
		assertThat(active).isEqualTo(4);
	}

	@Test
	@DisplayName("enforceBagTableCapacityMasked 용량 초과 시 최악 열차 축출 검증")
	void testEnforceBagCapacityEviction() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);
		var table = compiled.activeServiceDay(SERVICE_DATE).patternTripTable(0, 2);

		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		for (int w = 0; w < 6; w += 1) {
			workspace.bagTripSlots[w] = 0;
			workspace.bagActiveMask |= (1 << w);
			workspace.bagWarningBits[w] = (byte) w;
		}
		RaptorForwardRoundScanner.enforceBagTableCapacityMasked(workspace, table, 0, 4);

		assertThat(Integer.bitCount(workspace.bagActiveMask)).isEqualTo(4);
		int count = 0;
		for (int w = 0; w < 8; w += 1) {
			if (workspace.bagTripSlots[w] >= 0) count += 1;
		}
		assertThat(count).isEqualTo(4);
	}

	@Test
	@DisplayName("enforceRealtimeBagCapacity 및 enforceReadyCapacity 용량 초과 시 축출 검증")
	void testRealtimeAndReadyCapacityEviction() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		for (int w = 0; w < 6; w += 1) {
			workspace.setRtActive(w, true);
			workspace.rtEarliestDepartureSeconds[w] = 1000 + w * 10;
			workspace.rtWarningBits[w] = (byte) w;

			workspace.setReadyActive(w, true);
			workspace.readyEarliestDepartureSeconds[w] = 1000 + w * 10;
			workspace.readyWarningBits[w] = (byte) w;
		}

		RaptorForwardRoundScanner.enforceRealtimeBagCapacity(workspace, 4);
		RaptorForwardRoundScanner.enforceReadyCapacity(workspace, 4);

		int rtCount = 0;
		int readyCount = 0;
		for (int w = 0; w < 8; w += 1) {
			if (workspace.isRtActive(w)) rtCount += 1;
			if (workspace.isReadyActive(w)) readyCount += 1;
		}
		assertThat(rtCount).isEqualTo(4);
		assertThat(readyCount).isEqualTo(4);
	}

	@Test
	@DisplayName("updateBagWithTableCandidateMasked 부분집합 지배 및 상위집합 축출 검증")
	void testUpdateBagWithCandidateDominance() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);
		var table = compiled.activeServiceDay(SERVICE_DATE).patternTripTable(0, 2);

		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		seedReady(workspace, 0, 29000, 0, 0, (byte) 0);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 0, 0, 0);
		assertThat(workspace.bagTripSlots[0]).isZero();

		seedReady(workspace, 1, 29000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 1, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(-1);

		workspace.clearBag();
		workspace.bagTripSlots[3] = 1;
		workspace.bagActiveMask |= (1 << 3);
		workspace.bagWarningBits[3] = (byte) 3;
		seedReady(workspace, 1, 29000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();
		assertThat(workspace.bagTripSlots[3]).isEqualTo(-1);

		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();
	}

	@Test
	@DisplayName("updateBagWithTableCandidateMasked 동률 도착·출발 및 기존 슬롯 교체 경계 분기 검증")
	void testUpdateBagWithCandidateTieBreakBranches() {
		var routes = List.of(new LoadRouteTimetablePort.TransitRoute("r1", "l1", "r1", "l1", "Line 1", "Asia/Seoul"));
		var trips = List.of(
			new LoadRouteTimetablePort.TransitTrip("t0", "r1", "daily", "t0", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t1", "r1", "daily", "t1", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t2", "r1", "daily", "t2", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t3", "r1", "daily", "t3", "0", "LOCAL", 0));
		var stops = List.of(
			new LoadRouteTimetablePort.TransitStopTime("t0", 1, ORIGIN, "l1", 29_000, 29_010, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t0", 2, DESTINATION, "l1", 29_600, 29_600, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t1", 1, ORIGIN, "l1", 29_000, 29_020, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t1", 2, DESTINATION, "l1", 29_610, 29_610, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 1, ORIGIN, "l1", 29_005, 29_020, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 2, DESTINATION, "l1", 29_620, 29_620, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t3", 1, ORIGIN, "l1", 29_010, 29_030, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t3", 2, DESTINATION, "l1", 29_630, 29_630, 0, 0));
		var daily = new LoadRouteTimetablePort.ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			SERVICE_DATE, SERVICE_DATE.plusDays(7), "Asia/Seoul");
		var timetable = new RouteTimetable(
			List.of(daily), List.of(), routes, trips, stops,
			List.of(), List.of(), null, LoadRouteTimetablePort.RouteAccessData.empty());
		var compiled = new RouteTimetableRaptorPlanner().compile(timetable);
		assertThat(compiled.routePatternCount()).isEqualTo(1);
		var table = compiled.activeServiceDay(SERVICE_DATE).patternTripTable(0, 2);

		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		// 부분집합 동률 도착(arr=29000): subDep(29010) <= candDep(29020)이면 지배되어 거절.
		seedReady(workspace, 0, 29_000, 0, 0, (byte) 0);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 0, 0, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 1, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(-1);

		// 부분집합 동률 도착(arr=29000)이지만 subDep(29020) > candDep(29010)이면 지배되지 않아 채택.
		workspace.clearBag();
		seedReady(workspace, 0, 29_000, 0, 0, (byte) 0);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 0, 1, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();

		// 부분집합이 더 늦은 도착(arr=29010 > candArr=29000)이면 지배되지 않는다.
		workspace.clearBag();
		seedReady(workspace, 0, 29_000, 0, 0, (byte) 0);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 0, 3, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();

		// 상위집합 동률 도착(arr=29000): candDep(29010) <= supDep(29020)이면 상위집합 축출.
		workspace.clearBag();
		seedReady(workspace, 3, 29_000, 0, 0, (byte) 3);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 3, 1, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();
		assertThat(workspace.bagTripSlots[3]).isEqualTo(-1);

		// 상위집합 동률 도착(arr=29000)이나 candDep(29020) > supDep(29010)이면 상위집합 유지.
		workspace.clearBag();
		seedReady(workspace, 3, 29_000, 0, 0, (byte) 3);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 3, 0, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 1, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(1);
		assertThat(workspace.bagTripSlots[3]).isZero();

		// 상위집합이 더 이른 도착(supArr=29000 < candArr=29010)이면 상위집합 유지.
		workspace.clearBag();
		seedReady(workspace, 3, 29_000, 0, 0, (byte) 3);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 3, 0, 0);
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 3, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(3);
		assertThat(workspace.bagTripSlots[3]).isZero();

		// 동일 경고 상태 기존 슬롯과 출발 동률(dep=29020): 도착이 더 이른 t1(29000)이 t2(29005)를 교체하고 역순은 유지.
		workspace.clearBag();
		seedReady(workspace, 1, 29_000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 2, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(2);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 1, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 2, 0);
		assertThat(workspace.bagTripSlots[1]).isEqualTo(1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();
	}

	@Test
	@DisplayName("ScanWorkspace 활성 플래그 해제·UNREACHED 초기화·범위 초과 슬롯 무시·미설정 부모 동률 처리 검증")
	void testWorkspaceMaskResetAndRelaxEdgeGuards() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(3, 1, 1);

		workspace.setReadyActive(2, true);
		assertThat(workspace.isReadyActive(2)).isTrue();
		workspace.setReadyActive(2, false);
		assertThat(workspace.isReadyActive(2)).isFalse();

		int base = workspace.stationSlotBase(1, 1, 0);
		int slot = base + 1;
		workspace.setArrivalSeconds(slot, 900);
		assertThat(workspace.reachedMaskAtBase(base) & (1 << 1)).isNotZero();
		workspace.setArrivalSeconds(slot, RouteTimetableRaptorPlanner.UNREACHED);
		assertThat(workspace.arrivalSeconds[slot]).isEqualTo(RouteTimetableRaptorPlanner.UNREACHED);
		assertThat(workspace.reachedMaskAtBase(base) & (1 << 1)).isZero();

		// totalSlots 경계 이상 stationSlot은 예외 없이 무시한다.
		workspace.relaxAtStationSlot(1, workspace.totalSlots(), 0, 500, 0, 0, 1, 0, 0, (byte) 0);
		assertThat(workspace.nextMarkedStopCount).isZero();

		// parentTripAndStops가 미설정(-1L, existingBoard=0xFFFF -> -1)인 슬롯에 동일 도착 시각 relax 시 기존 라벨을 유지한다.
		int tieSlot = workspace.slot(1, 1, 0, 0);
		workspace.setArrivalSeconds(tieSlot, 1_000);
		workspace.relax(1, 1, 0, 1_000, 0, 0, 1, 0, 0, (byte) 0);
		assertThat(workspace.parentTrip(tieSlot)).isEqualTo(-1);
		assertThat(workspace.parentBoardStop(tieSlot)).isEqualTo(-1);
	}

	private static void seedReady(
		RaptorScanWorkspace workspace,
		int warningState,
		int earliestDepartureSeconds,
		int accessTransition,
		int readySlot,
		byte warningBits
	) {
		workspace.readyEarliestDepartureSeconds[warningState] = earliestDepartureSeconds;
		workspace.readyAccessTransitions[warningState] = accessTransition;
		workspace.readySlots[warningState] = readySlot;
		workspace.readyWarningBits[warningState] = warningBits;
	}

	@Test
	@DisplayName("updateReadyBoarding 부분집합 지배, 상위집합 축출 및 갱신 검증")
	void testUpdateReadyBoardingBranches() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 0, 0, 0, 1000, (byte) 0, false);
		assertThat(workspace.isReadyActive(0)).isTrue();

		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 1, 1, 0, 1100, (byte) 1, false);
		assertThat(workspace.isReadyActive(1)).isFalse();

		workspace.clearReady();
		workspace.setReadyActive(3, true);
		workspace.readyEarliestDepartureSeconds[3] = 1200;
		workspace.readyWarningBits[3] = (byte) 3;
		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 1, 1, 0, 1050, (byte) 1, false);
		assertThat(workspace.isReadyActive(1)).isTrue();
		assertThat(workspace.isReadyActive(3)).isFalse();

		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 1, 1, 0, 1020, (byte) 1, false);
		assertThat(workspace.readyEarliestDepartureSeconds[1]).isEqualTo(1020);

		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 1, 1, 0, 1080, (byte) 1, false);
		assertThat(workspace.readyEarliestDepartureSeconds[1]).isEqualTo(1020);
	}

	@Test
	@DisplayName("isTransitionEligible 및 transferTransitions 분기 검증")
	void testIsTransitionEligibleAndTransferTransitions() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);

		assertThat(compiled.isTransitionEligible(-1, 0, false, false, false)).isFalse();
		assertThat(compiled.isTransitionEligible(9999, 0, false, false, false)).isFalse();

		boolean el0 = compiled.isTransitionEligible(0, 0, false, false, false);
		assertThat(el0).isTrue();
		assertThat(compiled.isTransitionEligible(0, 0, true, false, false)).isTrue();
		assertThat(compiled.isTransitionEligible(0, 0, false, true, true)).isFalse();
		assertThat(compiled.isTransitionEligible(0, 0, false, true, false)).isFalse();

		assertThat(compiled.transferTransitions(0, 0, 0)).isNotNull();
	}

	@Test
	@DisplayName("relax 지배, 축출 및 목표역 상위집합 갱신 검증")
	void testRelaxBranches() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(3, 1, 1);
		workspace.setTargetStation(2);

		workspace.relax(2, 1, 0, 1000, 0, 0, 1, 0, 0, (byte) 0);
		assertThat(workspace.bestTargetArrivalSeconds[0]).isEqualTo(1000);
		assertThat(workspace.bestTargetArrivalSeconds[1]).isEqualTo(1000);

		workspace.relax(2, 1, 0, 1200, 0, 0, 1, 0, 0, (byte) 0);
		assertThat(workspace.bestTargetArrivalSeconds[0]).isEqualTo(1000);

		workspace.relax(1, 1, 0, 500, 0, 0, 1, 0, 0, (byte) 0);

		workspace.relax(1, 1, 0, 600, 0, 0, 1, 0, 0, (byte) 1);
		assertThat(workspace.arrivalSeconds[workspace.slot(1, 1, 0, 1)]).isEqualTo(RouteTimetableRaptorPlanner.UNREACHED);

		workspace.relax(1, 2, 0, 600, 0, 0, 1, 0, 0, (byte) 0);
		assertThat(workspace.arrivalSeconds[workspace.slot(2, 1, 0, 0)]).isEqualTo(RouteTimetableRaptorPlanner.UNREACHED);

		workspace.setArrivalSeconds(workspace.slot(1, 1, 0, 3), 800);
		workspace.relax(1, 1, 0, 400, 0, 0, 1, 0, 0, (byte) 1);
		assertThat(workspace.arrivalSeconds[workspace.slot(1, 1, 0, 3)]).isEqualTo(RouteTimetableRaptorPlanner.UNREACHED);

		workspace.relax(1, 1, 0, 400, 0, 0, 1, 0, 0, (byte) 1);
	}

	@Test
	@DisplayName("relaxAtStationSlot 비트마스크 지배·축출은 무작위 동률·부분집합·상위집합 시퀀스에서 비마스크 참조와 동일하다")
	void relaxAtStationSlotMatchesUnmaskedReference() {
		int maxBoardings = 4;
		int wCount = RouteTimetableRaptorPlanner.WARNING_STATE_COUNT;
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(3, 1, 1);
		int[] refArr = new int[maxBoardings * wCount];
		int[] refTrip = new int[maxBoardings * wCount];
		int[] refBoard = new int[maxBoardings * wCount];
		byte[] refWarn = new byte[maxBoardings * wCount];
		java.util.Arrays.fill(refArr, RouteTimetableRaptorPlanner.UNREACHED);
		java.util.Arrays.fill(refTrip, -1);
		java.util.Arrays.fill(refBoard, -1);

		var rng = new java.util.Random(20261221L);
		int station = 1;
		int stationSlot = workspace.findStationSlot(station, 0);
		for (int step = 0; step < 2_000; step += 1) {
			int boardings = rng.nextInt(maxBoardings);
			int arrival = 500 + rng.nextInt(10) * 10;
			int trip = rng.nextInt(5);
			int boardStop = rng.nextInt(4);
			byte warn = (byte) rng.nextInt(wCount);
			int w = Byte.toUnsignedInt(warn);

			workspace.relaxAtStationSlot(station, stationSlot, boardings, arrival, trip, boardStop, boardStop + 1, 0, 0, warn);

			int idx = boardings * wCount + w;
			boolean dominated = false;
			if (refArr[idx] < arrival) {
				dominated = true;
			} else if (refArr[idx] == arrival && (refTrip[idx] < trip || (refTrip[idx] == trip && refBoard[idx] <= boardStop))) {
				dominated = true;
			}
			for (int sub = 0; !dominated && sub < wCount; sub += 1) {
				if ((sub & w) != sub) {
					continue;
				}
				if (sub != w && refArr[boardings * wCount + sub] <= arrival) {
					dominated = true;
					break;
				}
				for (int fb = 0; fb < boardings; fb += 1) {
					if (refArr[fb * wCount + sub] <= arrival) {
						dominated = true;
						break;
					}
				}
			}
			if (!dominated) {
				for (int sup = 0; sup < wCount; sup += 1) {
					if (sup != w && (w & sup) == w && arrival <= refArr[boardings * wCount + sup]) {
						int sIdx = boardings * wCount + sup;
						refArr[sIdx] = RouteTimetableRaptorPlanner.UNREACHED;
						refTrip[sIdx] = -1;
						refBoard[sIdx] = -1;
						refWarn[sIdx] = 0;
					}
				}
				refArr[idx] = arrival;
				refTrip[idx] = trip;
				refBoard[idx] = boardStop;
				refWarn[idx] = warn;
				int active = 0;
				for (int k = 0; k < wCount; k += 1) {
					if (refArr[boardings * wCount + k] != RouteTimetableRaptorPlanner.UNREACHED) active += 1;
				}
				while (active > RouteTimetableRaptorPlanner.PARETO_LIMIT) {
					int worstW = -1;
					int worstA = -1;
					int worstWc = -1;
					for (int k = 0; k < wCount; k += 1) {
						int kIdx = boardings * wCount + k;
						if (refArr[kIdx] == RouteTimetableRaptorPlanner.UNREACHED) continue;
						int wc = RaptorDestinationComposition.warningCount(refWarn[kIdx]);
						if (worstW < 0 || refArr[kIdx] > worstA
							|| (refArr[kIdx] == worstA && (wc > worstWc || (wc == worstWc && k > worstW)))) {
							worstW = k;
							worstA = refArr[kIdx];
							worstWc = wc;
						}
					}
					int wIdx = boardings * wCount + worstW;
					refArr[wIdx] = RouteTimetableRaptorPlanner.UNREACHED;
					refTrip[wIdx] = -1;
					refBoard[wIdx] = -1;
					refWarn[wIdx] = 0;
					active -= 1;
				}
			}

			int base = workspace.stationSlotBase(boardings, station, 0);
			int expectedMask = 0;
			for (int k = 0; k < wCount; k += 1) {
				int kIdx = boardings * wCount + k;
				int slot = base + k;
				if (refArr[kIdx] != RouteTimetableRaptorPlanner.UNREACHED) {
					expectedMask |= (1 << k);
				}
				assertThat(workspace.arrivalSeconds[slot]).as("step=%d b=%d w=%d", step, boardings, k).isEqualTo(refArr[kIdx]);
				assertThat(workspace.parentTrip(slot)).isEqualTo(refTrip[kIdx]);
				assertThat(workspace.parentBoardStop(slot)).isEqualTo(refBoard[kIdx]);
				assertThat(workspace.warningBits[slot]).isEqualTo(refWarn[kIdx]);
			}
			assertThat(workspace.reachedMaskAtBase(base)).isEqualTo(expectedMask);
		}
	}

	@Test
	@DisplayName("clearBag·clearReady·clearRealtimeBag는 마스크를 비워 남은 슬롯 값을 무시한다")
	void clearHelpersResetMasksAndIgnoreStaleData() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		workspace.bagTripSlots[2] = 7;
		workspace.bagEarliestDepartureSeconds[2] = 100;
		workspace.bagWarningBits[2] = (byte) 2;
		workspace.bagActiveMask = 1 << 2;
		workspace.clearBag();
		assertThat(workspace.bagActiveMask).isZero();
		assertThat(workspace.bagTripSlots[2]).isEqualTo(7);

		workspace.setReadyActive(2, true);
		workspace.readyEarliestDepartureSeconds[2] = 100;
		workspace.readyWarningBits[2] = (byte) 2;
		workspace.clearReady();
		assertThat(workspace.readyActiveMask).isZero();
		RaptorForwardRoundScanner.updateReadyBoarding(workspace, 3, 1, 0, 500, (byte) 3, false);
		assertThat(workspace.isReadyActive(3)).isTrue();

		workspace.setRtActive(2, true);
		workspace.rtEarliestDepartureSeconds[2] = 100;
		workspace.rtWarningBits[2] = (byte) 2;
		workspace.clearRealtimeBag();
		assertThat(workspace.rtActiveMask).isZero();
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 3, 0, 500, 0, 1, (byte) 3);
		assertThat(workspace.isRtActive(3)).isTrue();
	}

	@Test
	@DisplayName("updateRealtimeBagWithCandidate 부분집합 지배, 상위집합 축출 및 갱신 분기 검증")
	void testUpdateRealtimeBagWithCandidate() {
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		// 1. Initial insert
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 0, 0, 1000, 0, 0, (byte) 0);
		assertThat(workspace.isRtActive(0)).isTrue();

		// 2. Dominated by subset (sub=0 dominates w=1)
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 1, 0, 1100, 0, 1, (byte) 1);
		assertThat(workspace.isRtActive(1)).isFalse();

		// 3. Superset eviction (w=1 evicts sup=3)
		workspace.setRtActive(0, false);
		workspace.setRtActive(3, true);
		workspace.rtEarliestDepartureSeconds[3] = 1200;
		workspace.rtWarningBits[3] = (byte) 3;
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 1, 0, 1050, 0, 1, (byte) 1);
		assertThat(workspace.isRtActive(1)).isTrue();
		assertThat(workspace.isRtActive(3)).isFalse();

		// 4. Incumbent replacement (earlier departure)
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 1, 0, 1020, 0, 1, (byte) 1);
		assertThat(workspace.rtEarliestDepartureSeconds[1]).isEqualTo(1020);

		// 5. Inferior candidate (later departure, no replacement)
		RaptorForwardRoundScanner.updateRealtimeBagWithCandidate(workspace, 1, 0, 1080, 0, 1, (byte) 1);
		assertThat(workspace.rtEarliestDepartureSeconds[1]).isEqualTo(1020);
	}

	@Test
	@DisplayName("updateBagWithTableCandidateMasked sup 동일 도착/출발 및 incumbent 동일 출발/도착 분기 검증")
	void testUpdateBagWithCandidateAdditionalBranches() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);
		var table = compiled.activeServiceDay(SERVICE_DATE).patternTripTable(0, 2);

		var workspace = new RaptorScanWorkspace();
		workspace.prepare(2, 1, 1);

		// 1. candidateArr == supArr && candidateDep <= supDep -> evicts sup
		workspace.bagTripSlots[3] = 0;
		workspace.bagActiveMask |= (1 << 3);
		workspace.bagWarningBits[3] = (byte) 3;
		seedReady(workspace, 1, 29000, 0, 0, (byte) 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[3]).isEqualTo(-1);
		assertThat(workspace.bagTripSlots[1]).isZero();

		// 2. candidate == incumbent (same trip)
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0);
		assertThat(workspace.bagTripSlots[1]).isZero();

		// 3. candidateDep > incumbent.departureSeconds -> no update
		workspace.clearBag();
		workspace.bagTripSlots[1] = 1; // slot 1 departs 29800
		workspace.bagActiveMask |= (1 << 1);
		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 0, 0); // slot 0 departs 29400 < 29800 -> replaces!
		assertThat(workspace.bagTripSlots[1]).isZero();

		RaptorForwardRoundScanner.updateBagWithTableCandidateMasked(workspace, table, 1, 1, 0); // slot 1 departs 29800 > 29400 -> rejected!
		assertThat(workspace.bagTripSlots[1]).isZero();
	}

	@Test
	@DisplayName("용량 초과 시 동일 출발 시각에 대한 경고 수 및 인덱스 타이 브레이킹 분기 검증")
	void testCapacityTieBreakingBranches() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);
		var table = compiled.activeServiceDay(SERVICE_DATE).patternTripTable(0, 2); // slot 0 dep 29400, slot 1 dep 29800

		var workspace = new RaptorScanWorkspace();
		workspace.prepare(3, 1, 1);

		// StationFrontier
		int[] frontierArr = {1000, 1200, 1200, 1200, 800, 1200, 1200};
		byte[] frontierWarn = {0, 1, 3, 3, 0, 1, 3};
		for (int w = 0; w < 7; w += 1) {
			int s = workspace.slot(1, 1, 0, w);
			workspace.setArrivalSeconds(s, frontierArr[w]);
			workspace.warningBits[s] = frontierWarn[w];
		}
		workspace.enforceStationFrontierCapacity(1, 1, 0, 2);

		// Bag
		int[] bagSlots = {0, 1, 1, 1, 0, 1, 1};
		byte[] bagWarn = {0, 1, 3, 3, 0, 1, 3};
		for (int w = 0; w < 7; w += 1) {
			workspace.bagTripSlots[w] = bagSlots[w];
			workspace.bagActiveMask |= (1 << w);
			workspace.bagWarningBits[w] = bagWarn[w];
		}
		RaptorForwardRoundScanner.enforceBagTableCapacityMasked(workspace, table, 0, 2);
		assertThat(Integer.bitCount(workspace.bagActiveMask)).isEqualTo(2);

		// Realtime
		for (int w = 0; w < 7; w += 1) {
			workspace.setRtActive(w, true);
			workspace.rtEarliestDepartureSeconds[w] = frontierArr[w];
			workspace.rtWarningBits[w] = frontierWarn[w];
		}
		RaptorForwardRoundScanner.enforceRealtimeBagCapacity(workspace, 2);

		// Ready
		for (int w = 0; w < 7; w += 1) {
			workspace.setReadyActive(w, true);
			workspace.readyEarliestDepartureSeconds[w] = frontierArr[w];
			workspace.readyWarningBits[w] = frontierWarn[w];
		}
		RaptorForwardRoundScanner.enforceReadyCapacity(workspace, 2);
	}

	@Test
	@DisplayName("collectReadyBoardings 다중 alternative 전이(시간 단축 및 연장) 평가 분기 검증")
	void testCollectReadyBoardingsAlternativeTransitions() {
		var planner = new RouteTimetableRaptorPlanner();
		// 정규 무단차 환승(400m)과 계단 대체 환승 3개(200m·100m·250m). 대체는 가장 짧은 계단 환승 하나만 평가한다.
		var timetable = transferStepFreeTimetable(List.of(
			new TransferEdge("x-canonical", 600, 400, false), new TransferEdge("x-alt1", 300, 200, true),
			new TransferEdge("x-alt2", 150, 100, true), new TransferEdge("x-alt3", 400, 250, true)));
		var compiled = planner.compile(timetable);

		var query = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV",
			ORIGIN,
			DESTINATION,
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-05T23:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.SLOW,
			JourneyRequest.MobilityProfile.STEP_FREE,
			JourneyRequest.ConstraintMode.NONE,
			0,
			2,
			() -> false
		);
		var input = RouteTimetableRaptorPlanner.scanInput(query);
		var workspace = new RaptorScanWorkspace();
		workspace.prepare(compiled.stationCount(), compiled.lineCount(), 1);

		int stationTransfer = compiled.stationIndex("x");
		int line0 = compiled.lineIndex("l0");
		int line1 = compiled.lineIndex("l1");
		int slot = workspace.slot(1, stationTransfer, line0, 0);
		workspace.setArrivalSeconds(slot, 28800);

		RaptorForwardRoundScanner.collectReadyBoardings(
			new RaptorForwardRoundScanner.RoundScanContext(
				compiled, workspace, 1, input, false, null,
				new RaptorForwardRoundScanner.RoundOverrides(90, input.accessProfileBit())),
			stationTransfer, line1, RouteTimetableRaptorPlanner.UNREACHED);

		// 무단차 정규 환승(경고 없음)과 계단 대체 환승(계단 경고)이 서로 다른 경고 상태로 준비된다.
		assertThat(workspace.isReadyActive(0)).isTrue();
		assertThat(workspace.isReadyActive(2)).isTrue();
	}

	@Test
	@DisplayName("CompiledTimetable 커버리지 보강 검증")
	void testCompiledTimetableCoverage() {
		var planner = new RouteTimetableRaptorPlanner();
		var timetable = samePatternStepFreeTimetable();
		var compiled = planner.compile(timetable);

		assertThat(compiled.coveredStationIds()).isNotEmpty();
		assertThat(compiled.routeCount()).isGreaterThan(0);
		assertThat(compiled.unsupportedTransferCount()).isGreaterThanOrEqualTo(0);
		assertThat(compiled.transferTransitions(0, 0, 0)).isNotNull();
	}

	@Test
	@DisplayName("updateBestReadyBoarding 갱신 분기 검증")
	void testUpdateBestReadyBoardingBranches() {
		var first = RaptorForwardRoundScanner.updateBestReadyBoarding(null, 1, 0, 1000, (byte) 0, false);
		assertThat(first).isNotNull();

		// candidate is better (900 < 1000) -> replaces
		var better = RaptorForwardRoundScanner.updateBestReadyBoarding(first, 2, 0, 900, (byte) 0, false);
		assertThat(better.earliestDepartureSeconds()).isEqualTo(900);

		// candidate is worse (1100 > 900) -> rejected
		var worse = RaptorForwardRoundScanner.updateBestReadyBoarding(better, 3, 0, 1100, (byte) 0, false);
		assertThat(worse.earliestDepartureSeconds()).isEqualTo(900);
	}

	@Test
	@DisplayName("compareReadyBoardingKeys 및 compareDestinationLabelKeys 분기 검증")
	void testComparisonKeysBranches() {
		// preferWarnings = true
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1000, (byte) 1, 1, 1000, (byte) 0, 2, true)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1100, (byte) 1, 1, 1000, (byte) 1, 2, true)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1000, (byte) 1, 2, 1000, (byte) 1, 1, true)).isGreaterThan(0);

		// preferWarnings = false
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1100, (byte) 0, 1, 1000, (byte) 0, 2, false)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1000, (byte) 1, 1, 1000, (byte) 0, 2, false)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareReadyBoardingKeys(1000, (byte) 1, 2, 1000, (byte) 1, 1, false)).isGreaterThan(0);

		// compareDestinationLabelKeys
		assertThat(RaptorDestinationComposition.compareDestinationLabelKeys(1100, (byte) 0, 1, 2, 1000, (byte) 0, 1, 2)).isGreaterThan(0);
		assertThat(RaptorDestinationComposition.compareDestinationLabelKeys(1000, (byte) 0, 1, 3, 1000, (byte) 0, 1, 2)).isGreaterThan(0);
	}

	@Test
	@DisplayName("dominates Label 분기 검증")
	void testDominatesLabelBranches() {
		var l1 = new RaptorTimetableModels.Label("s", 1000, 900, 1, List.of(), null, 0, (byte) 0, 0);
		var l2 = new RaptorTimetableModels.Label("s", 1000, 900, 2, List.of(), null, 0, (byte) 0, 0);
		var l3 = new RaptorTimetableModels.Label("s", 1100, 900, 1, List.of(), null, 0, (byte) 0, 0);
		var lWarn = new RaptorTimetableModels.Label("s", 1000, 900, 1, List.of(), null, 0, (byte) 1, 0);

		// other.boardings > candidate.boardings -> false
		assertThat(RaptorDestinationComposition.dominates(l2, l1, true, false)).isFalse();
		// other.virtualCost > candidate.virtualCost -> false
		assertThat(RaptorDestinationComposition.dominates(l3, l1, true, false)).isFalse();

		// !warningDimension -> true
		assertThat(RaptorDestinationComposition.dominates(l1, lWarn, false, false)).isTrue();

		// warningBits subset mismatch -> false
		assertThat(RaptorDestinationComposition.dominates(lWarn, l1, true, false)).isFalse();

		// warningBits subset match -> true
		assertThat(RaptorDestinationComposition.dominates(l1, lWarn, true, false)).isTrue();

		// exact same vector, earlier = true / false
		assertThat(RaptorDestinationComposition.dominates(l1, l1, true, true)).isTrue();
		assertThat(RaptorDestinationComposition.dominates(l1, l1, true, false)).isFalse();
	}

	@Test
	@DisplayName("#469 composeAlternatives 결과 구성 분기 검증")
	void testComposeAlternativesBranches() {
		var standardTwo = composeInput(JourneyRequest.MobilityProfile.SLOW, 2);
		var standardThree = composeInput(JourneyRequest.MobilityProfile.SLOW, 3);
		var preferTwo = composeInput(JourneyRequest.MobilityProfile.STEP_FREE, 2);
		byte stairs = (byte) 2;
		var fast = new RaptorTimetableModels.Label("s", 1000, 900, 3, List.of(), null, 0, stairs, 0);
		var mid = new RaptorTimetableModels.Label("s", 1100, 900, 2, List.of(), null, 0, stairs, 0);
		var slowStairFree = new RaptorTimetableModels.Label("s", 1300, 900, 2, List.of(), null, 0, (byte) 0, 0);
		var direct = new RaptorTimetableModels.Label("s", 1500, 900, 1, List.of(), null, 0, (byte) 0, 0);

		// 1. 상한 안이면 도착 순으로만 정렬한다.
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(mid, fast), standardTwo).items())
			.containsExactly(fast, mid);
		// 2. 표준: 빠른 → 환승 적은.
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(fast, mid, slowStairFree, direct), standardTwo).items())
			.containsExactly(fast, direct);
		// 3. 무단차 선호: 빠른 → 계단 없는.
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(fast, mid, slowStairFree, direct), preferTwo).items())
			.containsExactly(fast, slowStairFree);
		// 4. 세 묶음을 모두 담고 도착 순으로 낸다.
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(direct, mid, fast, slowStairFree), standardThree).items())
			.containsExactly(fast, slowStairFree, direct);
		// 5. 계단 없는 라벨이 없으면 그 묶음은 비우고 남은 자리를 도착 순으로 채운다.
		var stairsDirect = new RaptorTimetableModels.Label("s", 1500, 900, 1, List.of(), null, 0, stairs, 0);
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(fast, mid, stairsDirect), preferTwo).items())
			.containsExactly(fast, stairsDirect);
		// 6. 빠른 경로가 환승도 가장 적으면 둘째 자리는 계단 없는 경로다.
		var fastFew = new RaptorTimetableModels.Label("s", 1000, 900, 1, List.of(), null, 0, stairs, 0);
		var lateStairFree = new RaptorTimetableModels.Label("s", 1200, 900, 2, List.of(), null, 0, (byte) 0, 0);
		var lateStairs = new RaptorTimetableModels.Label("s", 1100, 900, 3, List.of(), null, 0, stairs, 0);
		assertThat(RaptorDestinationComposition.composeAlternatives(List.of(lateStairs, lateStairFree, fastFew), standardTwo).items())
			.containsExactly(fastFew, lateStairFree);
	}

	private static RaptorTimetableModels.ScanInput composeInput(
		JourneyRequest.MobilityProfile profile, int alternativeCount
	) {
		return RouteTimetableRaptorPlanner.scanInput(new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", ORIGIN, DESTINATION,
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-05T23:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.SLOW, profile,
			JourneyRequest.ConstraintMode.NONE, 3, alternativeCount, () -> false
		));
	}

	@Test
	@DisplayName("journeyTransferSeconds 분기 검증")
	void testJourneyTransferSecondsBranches() {
		var query = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", ORIGIN, DESTINATION,
			new JourneyRaptorQuery.DepartAt(Instant.parse("2026-07-05T23:00:00Z")),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.SLOW, JourneyRequest.MobilityProfile.STEP_FREE,
			JourneyRequest.ConstraintMode.NONE, 0, 2, () -> false
		);
		var inVerified = RouteTimetableRaptorPlanner.scanInput(query);
		var inUnverified = new RaptorTimetableModels.ScanInput(
			inVerified.originStationId(), inVerified.destinationStationId(), inVerified.serviceDay(),
			inVerified.readyAtSeconds(), inVerified.accessProfileBit(), inVerified.mobilityPreset(),
			inVerified.constraintMode(), inVerified.walkingSpeedMetersPerHour(), inVerified.boardingSlackSeconds(),
			false, inVerified.realtimeRequired(), inVerified.maxTransfers(), inVerified.alternativeCount(),
			inVerified.cancellationSignal()
		);

		// 검증 거리 환승: 100m × 3,600 / 3,500 m/h = 103초(올림) + 무단차 시설 대기 60초.
		assertThat(RouteTimetableRaptorPlanner.journeyTransferSeconds(inVerified, 60, 100)).isEqualTo(163);

		// 거리 없는 시간 전용 검증 환승(#454): 60초 × 4,320 / 3,500 = 75초(올림) + 시설 대기 60초.
		assertThat(RouteTimetableRaptorPlanner.journeyTransferSeconds(inVerified, 60, 0)).isEqualTo(135);

		// 검증 거리를 요구하지 않는 입력은 기준 시간 배율을 쓴다.
		assertThat(RouteTimetableRaptorPlanner.journeyTransferSeconds(inUnverified, 60, 100)).isGreaterThan(0);

		var request = new JourneyRequest(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", ORIGIN, DESTINATION, new JourneyRequest.Departure.Now(),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED, JourneyRequest.WalkingPace.SLOW,
			JourneyRequest.MobilityProfile.STEP_FREE, JourneyRequest.ConstraintMode.NONE,
			1, 2, () -> false);
		// 기존 요청 기반 3인자 오버로드와 프로필 기반 4인자 오버로드는 비실측 환승 규칙으로 위임한다.
		assertThat(RouteTimetableRaptorPlanner.verifiedTransferSeconds(request, 60, 100)).isEqualTo(163);
		assertThat(RouteTimetableRaptorPlanner.verifiedTransferSeconds(
			60, 100, 3_500, com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset.STEP_FREE))
			.isEqualTo(163);
	}

	private static long durationMinutes(JourneyItinerary itinerary) {
		return Math.round(Duration.between(itinerary.plannedDepartureTime(), itinerary.plannedArrivalTime()).toSeconds() / 60.0);
	}

	private static JourneyAccessProjection transferStep(JourneyItinerary itinerary) {
		return itinerary.legs().stream().filter(JourneyAccessProjection.class::isInstance)
			.map(JourneyAccessProjection.class::cast).findFirst().orElseThrow();
	}

	private static RouteTimetable samePatternStepFreeTimetable() {
		List<LoadRouteTimetablePort.PathwayNode> nodes = new ArrayList<>();
		List<LoadRouteTimetablePort.PathwayEdge> edges = new ArrayList<>();
		List<LoadRouteTimetablePort.RouteEdgeEvidence> evidence = new ArrayList<>();

		// #454 이후 ENTRY/EXIT evidence는 planner가 무시한다. 이 픽스처는 패턴·작업공간 단위 테스트(t1/t2 한 패턴)에만 쓴다.
		String entStairs = "ent-stairs";
		String entStepFree = "ent-stepfree";
		String platOrigin = "plat-origin";
		nodes.add(new LoadRouteTimetablePort.PathwayNode(entStairs, ORIGIN, null, "ENTRANCE"));
		nodes.add(new LoadRouteTimetablePort.PathwayNode(entStepFree, ORIGIN, null, "ENTRANCE"));
		nodes.add(new LoadRouteTimetablePort.PathwayNode(platOrigin, ORIGIN, "l1", "PLATFORM"));

		edges.add(new LoadRouteTimetablePort.PathwayEdge("e-stairs", entStairs, platOrigin, 240, 180, false, true, 100, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STAIR_ONLY"));
		edges.add(new LoadRouteTimetablePort.PathwayEdge("e-stepfree", entStepFree, platOrigin, 600, 400, false, false, 100, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"));
		evidence.add(new LoadRouteTimetablePort.RouteEdgeEvidence("ev-stairs", ORIGIN, "l1", "e-stairs", "ENTRY", "OFFICIAL_SOURCE", "VERIFIED", true, null));
		evidence.add(new LoadRouteTimetablePort.RouteEdgeEvidence("ev-stepfree", ORIGIN, "l1", "e-stepfree", "ENTRY", "OFFICIAL_SOURCE", "VERIFIED", true, null));

		// Exit nodes & edges for DESTINATION (step-free)
		String exitDest = "exit-dest";
		String platDest = "plat-dest";
		nodes.add(new LoadRouteTimetablePort.PathwayNode(exitDest, DESTINATION, null, "EXIT"));
		nodes.add(new LoadRouteTimetablePort.PathwayNode(platDest, DESTINATION, "l1", "PLATFORM"));
		edges.add(new LoadRouteTimetablePort.PathwayEdge("e-exit", platDest, exitDest, 180, 120, false, false, 100, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE"));
		evidence.add(new LoadRouteTimetablePort.RouteEdgeEvidence("ev-exit", DESTINATION, "l1", "e-exit", "EXIT", "OFFICIAL_SOURCE", "VERIFIED", true, null));

		// 1 Route (r1 on l1), 2 Trips (t1 earlier with stairs, t2 later step-free)
		var routes = List.of(new LoadRouteTimetablePort.TransitRoute("r1", "l1", "r1", "l1", "Line 1", "Asia/Seoul"));
		var trips = List.of(
			new LoadRouteTimetablePort.TransitTrip("t1", "r1", "daily", "t1", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t2", "r1", "daily", "t2", "0", "LOCAL", 0)
		);
		var stops = List.of(
			new LoadRouteTimetablePort.TransitStopTime("t1", 1, ORIGIN, "l1", 29400, 29400, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t1", 2, DESTINATION, "l1", 30000, 30000, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 1, ORIGIN, "l1", 29800, 29800, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 2, DESTINATION, "l1", 30400, 30400, 0, 0)
		);

		var daily = new LoadRouteTimetablePort.ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			SERVICE_DATE, SERVICE_DATE.plusDays(7), "Asia/Seoul");

		return new RouteTimetable(
			List.of(daily), List.of(), routes, trips, stops,
			List.of(), List.of(), null,
			new LoadRouteTimetablePort.RouteAccessData(nodes, edges, List.of(), evidence));
	}

	private record TransferEdge(String id, int seconds, int distanceMeters, boolean includesStairs) {
	}

	/**
	 * 출발역 l0 승강장에서 바로 탄 뒤 환승역 x에서 l0→l1 검증 환승(여러 대안)을 하고, 같은 l1 패턴의
	 * t1(29,600 출발)·t2(29,800 출발)로 도착역 승강장에 간다(#454: 진입·하차 간선 없음).
	 */
	private static RouteTimetable transferStepFreeTimetable(List<TransferEdge> transfers) {
		List<LoadRouteTimetablePort.PathwayNode> nodes = List.of(
			new LoadRouteTimetablePort.PathwayNode("x-l0", "x", "l0", "PLATFORM"),
			new LoadRouteTimetablePort.PathwayNode("x-l1", "x", "l1", "PLATFORM"));
		List<LoadRouteTimetablePort.PathwayEdge> edges = new ArrayList<>();
		List<LoadRouteTimetablePort.TransferRule> rules = new ArrayList<>();
		List<LoadRouteTimetablePort.RouteEdgeEvidence> evidence = new ArrayList<>();
		for (TransferEdge transfer : transfers) {
			edges.add(new LoadRouteTimetablePort.PathwayEdge(transfer.id(), "x-l0", "x-l1", transfer.seconds(),
				transfer.distanceMeters(), false, transfer.includesStairs(), 100, "AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState((transfer.includesStairs()) ? "STAIR_ONLY" : "STEP_FREE"));
			rules.add(new LoadRouteTimetablePort.TransferRule(transfer.id() + "-rule", "x", "l0", "x", "l1", "IN_STATION",
				transfer.seconds(), transfer.id(), transfer.includesStairs() ? null : transfer.id(), "VERIFIED"));
			evidence.add(new LoadRouteTimetablePort.RouteEdgeEvidence(transfer.id() + "-evidence", "x", "l1", transfer.id(),
				"TRANSFER", "OFFICIAL_SOURCE", "VERIFIED", true, null));
		}
		var routes = List.of(
			new LoadRouteTimetablePort.TransitRoute("r0", "l0", "r0", "l0", "Line 0", "Asia/Seoul"),
			new LoadRouteTimetablePort.TransitRoute("r1", "l1", "r1", "l1", "Line 1", "Asia/Seoul"));
		var trips = List.of(
			new LoadRouteTimetablePort.TransitTrip("feeder", "r0", "daily", "feeder", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t1", "r1", "daily", "t1", "0", "LOCAL", 0),
			new LoadRouteTimetablePort.TransitTrip("t2", "r1", "daily", "t2", "0", "LOCAL", 0));
		// 출발 08:00(28,800) + 무단차 승차 여유 180초 = 28,980 → feeder(29,000) 탑승, x 도착 29,100.
		// SLOW 3,500 m/h·무단차 대기 60초: 180m=186+60=246초, 400m=412+60=472초.
		var stops = List.of(
			new LoadRouteTimetablePort.TransitStopTime("feeder", 1, ORIGIN, "l0", 29000, 29000, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("feeder", 2, "x", "l0", 29100, 29100, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t1", 1, "x", "l1", 29600, 29600, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t1", 2, DESTINATION, "l1", 30200, 30200, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 1, "x", "l1", 29800, 29800, 0, 0),
			new LoadRouteTimetablePort.TransitStopTime("t2", 2, DESTINATION, "l1", 30400, 30400, 0, 0));
		var daily = new LoadRouteTimetablePort.ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			SERVICE_DATE, SERVICE_DATE.plusDays(7), "Asia/Seoul");
		return new RouteTimetable(
			List.of(daily), List.of(), routes, trips, stops,
			List.of(), List.of(), null,
			new LoadRouteTimetablePort.RouteAccessData(nodes, edges, rules, evidence));
	}
}
