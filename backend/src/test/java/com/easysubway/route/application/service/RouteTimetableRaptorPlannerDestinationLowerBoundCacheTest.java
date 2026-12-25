package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.profile.domain.MobilityType;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.service.JourneyEngineDifferentialHarness.Mobility;
import com.easysubway.route.domain.ConstraintMode;
import com.easysubway.route.domain.ProfileWalkTimeCalculator.MobilityPreset;
import java.lang.ref.WeakReference;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * #492: 도착역별 하한 배열 캐시의 계약. 캐시는 결과를 바꾸면 안 되므로 모든 도착역에서 새로 계산한 하한과 비트 단위로
 * 같아야 한다. 하한은 컴파일된 시간표와 도착역만의 함수라 캐시 수명은 시간표(런타임 세대) 수명과 같다.
 */
@DisplayName("#492 도착역별 하한 배열 캐시")
class RouteTimetableRaptorPlannerDestinationLowerBoundCacheTest {

	private final RouteTimetableRaptorPlanner planner = new RouteTimetableRaptorPlanner();

	@Test
	@DisplayName("합성 번들의 모든 도착역에서 캐시한 하한이 새로 계산한 하한과 같다")
	void cachedBoundsEqualFreshBoundsForEveryDestinationOnSyntheticBundles() {
		for (long seed = 1; seed <= 40; seed += 1) {
			RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(seed).timetable());
			assertCachedEqualsFresh(compiled, "seed " + seed);
		}
	}

	@Test
	@DisplayName("수도권 실데이터 fixture의 모든 도착역에서 캐시한 하한이 새로 계산한 하한과 같다")
	void cachedBoundsEqualFreshBoundsForEveryDestinationOnCapitalFixture() {
		RaptorCompiledTimetable compiled = planner.compile(CapitalRealDerivedFixture.load());
		assertThat(compiled.stationCount()).isGreaterThan(600);
		assertCachedEqualsFresh(compiled, "capital");
	}

	@Test
	@DisplayName("같은 도착역을 다시 물으면 같은 배열을 돌려주고, 도착역마다 다른 배열이다")
	void returnsTheSameRowForTheSameDestination() {
		RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(7).timetable());
		int[] first = compiled.destinationLowerBounds(0);
		assertThat(compiled.destinationLowerBounds(0)).isSameAs(first);
		assertThat(compiled.destinationLowerBounds(1)).isNotSameAs(first);
		assertThat(compiled.destinationLowerBounds(0)).isSameAs(first);
	}

	@Test
	@DisplayName("출발 시각 고정 질의를 여러 번(캐시 적중 포함) 돌려도 캐시한 행이 새로 계산한 행과 같다")
	void scansDoNotModifyCachedRows() {
		RaptorCompiledTimetable compiled = planner.compile(CapitalRealDerivedFixture.load());
		List<String> stations = CapitalRealDerivedFixture.stations();
		Instant day = CapitalRealDerivedFixture.SERVICE_DATE.atStartOfDay(ServiceDayResolver.ZONE).toInstant();
		Random random = new Random(492L);
		// 앞쪽 도착역은 질의 전에 행을 미리 채워 처음부터 적중하게 하고, 나머지는 첫 질의가 행을 만든다.
		java.util.Set<Integer> destinations = new java.util.TreeSet<>();
		for (int index = 0; index < 60; index += 1) {
			String origin = stations.get(random.nextInt(stations.size()));
			String destination;
			do destination = stations.get(random.nextInt(stations.size())); while (destination.equals(origin));
			int destinationIndex = compiled.stationIndex(destination);
			if (index % 2 == 0) compiled.destinationLowerBounds(destinationIndex);
			destinations.add(destinationIndex);
			var temporal = new JourneyRaptorQuery.DepartAt(day.plusSeconds(23_400 + random.nextInt(55_800)));
			Mobility mobility = Mobility.ALL.get(index % Mobility.ALL.size());
			JourneyRaptorQuery query = new JourneyRaptorQuery(
				JourneyProfileFullCorpusRunner.requestId("cache-" + index, origin, destination, temporal), origin, destination,
				temporal, JourneyRequest.TimePolicy.TIMETABLE_REQUIRED, JourneyRequest.WalkingPace.STANDARD,
				mobility.profile(), mobility.constraint(), 3, 3, () -> false);
			planner.journeyItineraries(query, compiled);
			planner.journeyItineraries(query, compiled);
		}
		assertThat(destinations).hasSizeGreaterThan(30);
		for (int destination : destinations) {
			assertThat(compiled.destinationLowerBounds(destination))
				.as("질의 뒤 destination %d", destination)
				.containsExactly(RaptorLowerBoundCalculator.computeStationLowerBounds(compiled, destination));
		}
	}

	@Test
	@DisplayName("범위를 벗어난 도착역은 캐시 행을 만들지 않고 명시적으로 실패한다")
	void rejectsOutOfRangeDestination() {
		RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(3).timetable());
		assertThatThrownBy(() -> compiled.destinationLowerBounds(-1)).isInstanceOf(IndexOutOfBoundsException.class);
		assertThatThrownBy(() -> compiled.destinationLowerBounds(compiled.stationCount()))
			.isInstanceOf(IndexOutOfBoundsException.class);
	}

	@Test
	@DisplayName("가상 스레드가 같은 도착역을 동시에 처음 물어도 모두 같은 행을 받고 값이 같다")
	void concurrentFirstAccessPublishesOneRow() throws Exception {
		RaptorCompiledTimetable compiled = planner.compile(CapitalRealDerivedFixture.load());
		int threads = 64;
		for (int destination : new int[] {0, compiled.stationCount() / 2, compiled.stationCount() - 1}) {
			CountDownLatch start = new CountDownLatch(1);
			try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
				List<Future<int[]>> rows = new ArrayList<>();
				for (int index = 0; index < threads; index += 1) {
					int target = destination;
					rows.add(executor.submit(() -> {
						start.await();
						return compiled.destinationLowerBounds(target);
					}));
				}
				start.countDown();
				int[] winner = rows.getFirst().get();
				for (Future<int[]> row : rows) {
					assertThat(row.get()).isSameAs(winner);
				}
				assertThat(winner).containsExactly(RaptorLowerBoundCalculator.computeStationLowerBounds(compiled, destination));
			}
		}
	}

	@Test
	@DisplayName("시간표(세대)를 놓으면 캐시한 행도 함께 회수된다")
	void rowsAreReleasedWithTheirCompiledTimetable() throws Exception {
		List<WeakReference<?>> references = cacheOneRowAndDropTimetable();
		for (int attempt = 0; attempt < 50 && references.stream().anyMatch(reference -> reference.get() != null);
			attempt += 1) {
			System.gc();
			Thread.sleep(20);
		}
		assertThat(references).allSatisfy(reference -> assertThat(reference.get()).isNull());
	}

	private List<WeakReference<?>> cacheOneRowAndDropTimetable() {
		RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(11).timetable());
		int[] row = compiled.destinationLowerBounds(0);
		assertThat(row).isNotEmpty();
		return List.of(new WeakReference<>(row), new WeakReference<>(compiled));
	}

	@Test
	@DisplayName("정적 프로필 하한 캐시는 양방향 모두 새 계산과 같고 동시 첫 접근 시 한 행만 게시한다")
	void staticProfileLowerBoundsCacheMatchesFreshAndIsThreadSafe() throws Exception {
		RaptorCompiledTimetable compiled = planner.compile(CapitalRealDerivedFixture.load());
		for (boolean towardAnchor : new boolean[] {true, false}) {
			int anchor = compiled.stationCount() / 2;
			int[] first = compiled.staticProfileLowerBounds(anchor, towardAnchor);
			assertThat(compiled.staticProfileLowerBounds(anchor, towardAnchor)).isSameAs(first);
			assertThat(compiled.staticProfileLowerBounds(anchor, !towardAnchor)).isNotSameAs(first);
			assertThat(first)
				.containsExactly(RaptorLowerBoundCalculator.computeStaticProfileLowerBounds(
					compiled, anchor, towardAnchor));
			List<RaptorRealtimeOverlay> emptyOverlays = List.of(RaptorRealtimeOverlay.empty());
			int[] viaCalculator = towardAnchor
				? RaptorLowerBoundCalculator.computeProfileLowerBounds(compiled, anchor, emptyOverlays)
				: RaptorLowerBoundCalculator.computeProfileLowerBoundsFrom(compiled, anchor, emptyOverlays);
			assertThat(viaCalculator).isSameAs(first);

			int[] outOfRange = towardAnchor
				? RaptorLowerBoundCalculator.computeProfileLowerBounds(compiled, compiled.stationCount(), emptyOverlays)
				: RaptorLowerBoundCalculator.computeProfileLowerBoundsFrom(compiled, -1, emptyOverlays);
			assertThat(outOfRange).hasSize(compiled.stationCount()).containsOnly(Integer.MAX_VALUE / 2);
			assertThatThrownBy(() -> compiled.staticProfileLowerBounds(-1, towardAnchor))
				.isInstanceOf(IndexOutOfBoundsException.class);
			assertThatThrownBy(() -> compiled.staticProfileLowerBounds(compiled.stationCount(), towardAnchor))
				.isInstanceOf(IndexOutOfBoundsException.class);

			int concurrentAnchor = towardAnchor ? 0 : compiled.stationCount() - 1;
			CountDownLatch start = new CountDownLatch(1);
			try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
				List<Future<int[]>> rows = new ArrayList<>();
				for (int i = 0; i < 32; i += 1) {
					rows.add(executor.submit(() -> {
						start.await();
						return compiled.staticProfileLowerBounds(concurrentAnchor, towardAnchor);
					}));
				}
				start.countDown();
				int[] winner = rows.getFirst().get();
				for (Future<int[]> row : rows) {
					assertThat(row.get()).isSameAs(winner);
				}
				assertThat(winner)
					.containsExactly(RaptorLowerBoundCalculator.computeStaticProfileLowerBounds(
						compiled, concurrentAnchor, towardAnchor));
			}
		}

		for (int pattern = 0; pattern < compiled.routePatternCount(); pattern += 1) {
			int stopCount = compiled.patternStopCount(pattern);
			int firstLine = compiled.patternLine(pattern, 0);
			boolean expected = firstLine >= 0;
			for (int pos = 1; expected && pos < stopCount; pos += 1) {
				if (compiled.patternLine(pattern, pos) != firstLine) {
					expected = false;
				}
			}
			assertThat(compiled.isSingleLinePattern(pattern)).isEqualTo(expected);
		}
	}

	@Test
	@DisplayName("ridesBeforeBoarding 캐시는 날짜·시각·보행속도·도착역 차이를 무시하고 적격성 키별로 단일 행을 게시한다")
	void ridesBeforeBoardingCacheMatchesFreshAndIsThreadSafe() throws Exception {
		RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(7).timetable());
		int origin = 0;
		String originId = compiled.stationId(origin);
		String destA = compiled.stationId(1);
		String destB = compiled.stationId(Math.min(2, compiled.stationCount() - 1));
		if (destB.equals(originId)) {
			destB = destA;
		}
		int profileStd = RouteTimetableRaptorPlanner.profileBit(
			MobilityType.LUGGAGE, ConstraintMode.ALLOW_WITH_WARNINGS);
		int profileStrict = RouteTimetableRaptorPlanner.profileBit(
			MobilityType.WHEELCHAIR, ConstraintMode.STRICT_STEP_FREE);

		var q1 = new ReverseTimetableRaptorPlanner.Query(
			originId, destA, LocalDate.of(2026, 7, 1), 0, 50_000, 2,
			profileStd, 30, MobilityPreset.STANDARD, 4_000, false, () -> false);
		var q2SameKey = new ReverseTimetableRaptorPlanner.Query(
			originId, destB, LocalDate.of(2026, 7, 2), 1_000, 60_000, 2,
			profileStd, 90, MobilityPreset.SLOW, 3_500, false, () -> false);
		var qDiffVerified = new ReverseTimetableRaptorPlanner.Query(
			originId, destA, LocalDate.of(2026, 7, 1), 0, 50_000, 2,
			profileStd, 30, MobilityPreset.STANDARD, 4_000, true, () -> false);
		var qDiffProfile = new ReverseTimetableRaptorPlanner.Query(
			originId, destA, LocalDate.of(2026, 7, 1), 0, 50_000, 2,
			profileStrict, 30, MobilityPreset.STEP_FREE, 3_500, false, () -> false);
		var qDiffTransfers = new ReverseTimetableRaptorPlanner.Query(
			originId, destA, LocalDate.of(2026, 7, 1), 0, 50_000, 3,
			profileStd, 30, MobilityPreset.STANDARD, 4_000, false, () -> false);

		int[] r1 = ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, q1, origin, 2);
		assertThat(ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, q2SameKey, origin, 2))
			.isSameAs(r1);
		assertThat(r1).containsExactly(
			ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(compiled, q1, origin, 2));
		assertThat(ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, qDiffVerified, origin, 2))
			.isNotSameAs(r1)
			.containsExactly(ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(
				compiled, qDiffVerified, origin, 2));
		assertThat(ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, qDiffProfile, origin, 2))
			.isNotSameAs(r1)
			.containsExactly(ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(
				compiled, qDiffProfile, origin, 2));
		assertThat(ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, qDiffTransfers, origin, 3))
			.isNotSameAs(r1)
			.containsExactly(ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(
				compiled, qDiffTransfers, origin, 3));

		int[] invalid = ReverseRaptorWindowedSearch.ridesBeforeBoarding(compiled, q1, -1, 2);
		assertThat(invalid).containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);
		int[] outOfBounds = ReverseRaptorWindowedSearch.ridesBeforeBoarding(
			compiled, q1, compiled.stationCount(), 2);
		assertThat(outOfBounds).containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);

		int concurrentOrigin = compiled.stationCount() - 1;
		CountDownLatch start = new CountDownLatch(1);
		try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
			List<Future<int[]>> rows = new ArrayList<>();
			for (int i = 0; i < 32; i += 1) {
				rows.add(executor.submit(() -> {
					start.await();
					return compiled.ridesBeforeBoarding(q1, concurrentOrigin, 2);
				}));
			}
			start.countDown();
			int[] winner = rows.getFirst().get();
			for (Future<int[]> row : rows) {
				assertThat(row.get()).isSameAs(winner);
			}
			assertThat(winner).containsExactly(
				ReverseRaptorWindowedSearch.computeRidesBeforeBoarding(compiled, q1, concurrentOrigin, 2));
		}
	}

	@Test
	@DisplayName("승차 불가 정차역·범위 밖 역 색인·null 연단 간격·슬롯 오프셋 방어 복사 계약을 지킨다")
	void compiledTimetableHandlesNoPickupDeparturesOutOfRangePatternsAndNullPlatformGaps() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		var timetable = new LoadRouteTimetablePort.RouteTimetable(
			List.of(new LoadRouteTimetablePort.ServiceCalendar(
				"svc", true, true, true, true, true, true, true, day, day.plusDays(7), "Asia/Seoul")),
			List.of(),
			List.of(new LoadRouteTimetablePort.TransitRoute("r1", "l1", "1", "Line 1", "up", "Asia/Seoul")),
			List.of(new LoadRouteTimetablePort.TransitTrip(
				"t-no-pickup", "r1", "svc", "s2", "up", "SUBWAY", "LOCAL", "K101", 0)),
			List.of(
				new LoadRouteTimetablePort.TransitStopTime("t-no-pickup", 1, "s1", "l1", 28_800, 28_800, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t-no-pickup", 2, "s2", "l1", 29_100, 29_100, 1, 0)),
			List.of(),
			List.of(),
			null,
			LoadRouteTimetablePort.RouteAccessData.empty());
		RaptorCompiledTimetable compiled = planner.compile(timetable);

		assertThat(compiled.stationDepartures("s1"))
			.singleElement()
			.satisfies(dep -> {
				assertThat(dep.trainNo()).isEqualTo("K101");
				assertThat(dep.stopIndex()).isZero();
			});
		assertThat(compiled.stationDepartures("s2")).isEmpty();

		int[] slotOffsetsCopy = compiled.stationSlotOffsets();
		int[] directSlotOffsets = compiled.stationSlotOffsetsDirect();
		assertThat(slotOffsetsCopy).containsExactly(directSlotOffsets);
		int originalFirst = directSlotOffsets[0];
		slotOffsetsCopy[0] = -99;
		assertThat(compiled.stationSlotOffsetsDirect()[0]).isEqualTo(originalFirst);

		assertThat(compiled.platformGaps(null, "l1", "up")).isEmpty();
		assertThat(compiled.platformGaps("s1", null, "up")).isEmpty();
		assertThat(compiled.platformGaps("s1", "l1", "invalid")).isEmpty();

		assertThat(compiled.packedFirstPatternPosByStop(-1)).isEmpty();
		assertThat(compiled.packedFirstPatternPosByStop(compiled.stationCount())).isEmpty();
	}

	@Test
	@DisplayName("forwardRemainingBoardings 캐시는 무차단 키별로 단일 행을 게시하고 차단 오버레이·범위 밖은 직접 계산한다")
	void forwardRemainingBoardingsCacheMatchesFreshAndHandlesBlockedOverlay() throws Exception {
		RaptorCompiledTimetable compiled = planner.compile(JourneyEngineSyntheticBundles.generate(7).timetable());
		int dest = 0;
		String destId = compiled.stationId(dest);
		String originId = compiled.stationId(1);
		Instant readyAt = LocalDate.of(2026, 7, 1).atStartOfDay(ServiceDayResolver.ZONE).plusSeconds(28_800).toInstant();
		var q1 = new JourneyRaptorQuery(
			"01ARZ3NDEKTSV4RRFFQ69G5FAV", originId, destId,
			new JourneyRaptorQuery.DepartAt(readyAt),
			JourneyRequest.TimePolicy.TIMETABLE_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 3, () -> false);
		var input = RouteTimetableRaptorPlanner.scanInput(q1);
		int[] cached = compiled.forwardRemainingBoardings(input, RaptorRealtimeOverlay.empty(), dest, 3);
		assertThat(compiled.forwardRemainingBoardings(input, RaptorRealtimeOverlay.empty(), dest, 3))
			.isSameAs(cached)
			.containsExactly(RaptorLowerBoundCalculator.forwardRemainingBoardings(
				compiled, input, RaptorRealtimeOverlay.empty(), dest, 3));

		java.util.BitSet blocked = new java.util.BitSet();
		blocked.set(1);
		RaptorRealtimeOverlay blockedOverlay = RaptorRealtimeOverlay.blockedOnly(blocked);
		int[] withBlocked = compiled.forwardRemainingBoardings(input, blockedOverlay, dest, 3);
		assertThat(withBlocked)
			.isNotSameAs(cached)
			.containsExactly(RaptorLowerBoundCalculator.forwardRemainingBoardings(
				compiled, input, blockedOverlay, dest, 3));

		assertThat(compiled.forwardRemainingBoardings(input, RaptorRealtimeOverlay.empty(), -1, 3))
			.containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);
		assertThat(compiled.forwardRemainingBoardings(input, null, dest, 3))
			.isSameAs(cached);
		assertThat(compiled.forwardRemainingBoardings(input, RaptorRealtimeOverlay.empty(), compiled.stationCount(), 3))
			.containsOnly(RouteTimetableRaptorPlanner.UNREACHABLE_BOARDINGS);

		int concurrentDest = compiled.stationCount() - 1;
		CountDownLatch start = new CountDownLatch(1);
		try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
			List<Future<int[]>> rows = new ArrayList<>();
			for (int i = 0; i < 32; i += 1) {
				rows.add(executor.submit(() -> {
					start.await();
					return compiled.forwardRemainingBoardings(input, RaptorRealtimeOverlay.empty(), concurrentDest, 3);
				}));
			}
			start.countDown();
			int[] winner = rows.getFirst().get();
			for (Future<int[]> row : rows) {
				assertThat(row.get()).isSameAs(winner);
			}
		}
	}

	@Test
	@DisplayName("nextHeadwaySeconds는 순환 노선(종점이 출발역 앞에도 등장)·승하차 제한·이분 탐색·실시간 취소를 정확히 처리한다")
	void nextHeadwaySecondsHandlesCircularLinePickupDropOffBinarySearchAndRealtime() {
		LocalDate day = LocalDate.of(2026, 7, 1);
		// 순환 패턴: s1(0) -> s2(1) -> s3(2) -> s1(3). s2 -> s1은 toStation(s1)이 fromPos(1) 앞(0)에도 존재한다.
		var timetable = new LoadRouteTimetablePort.RouteTimetable(
			List.of(new LoadRouteTimetablePort.ServiceCalendar(
				"svc", true, true, true, true, true, true, true, day, day.plusDays(7), "Asia/Seoul")),
			List.of(),
			List.of(new LoadRouteTimetablePort.TransitRoute("r-loop", "line-2", "2", "2호선", "circle", "Asia/Seoul")),
			List.of(
				new LoadRouteTimetablePort.TransitTrip("t1", "r-loop", "svc", "s1", "circle", "SUBWAY", "LOCAL", "2001", 0),
				new LoadRouteTimetablePort.TransitTrip("t2", "r-loop", "svc", "s1", "circle", "SUBWAY", "LOCAL", "2002", 0),
				new LoadRouteTimetablePort.TransitTrip("t3", "r-loop", "svc", "s1", "circle", "SUBWAY", "LOCAL", "2003", 0),
				new LoadRouteTimetablePort.TransitTrip("t-nopick", "r-loop", "svc", "s1", "circle", "SUBWAY", "LOCAL", "2004", 0)),
			List.of(
				new LoadRouteTimetablePort.TransitStopTime("t1", 1, "s1", "line-2", 28_800, 28_800, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t1", 2, "s2", "line-2", 29_000, 29_000, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t1", 3, "s3", "line-2", 29_200, 29_200, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t1", 4, "s1", "line-2", 29_400, 29_400, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t2", 1, "s1", "line-2", 29_100, 29_100, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t2", 2, "s2", "line-2", 29_300, 29_300, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t2", 3, "s3", "line-2", 29_500, 29_500, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t2", 4, "s1", "line-2", 29_700, 29_700, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t3", 1, "s1", "line-2", 29_500, 29_500, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t3", 2, "s2", "line-2", 29_700, 29_700, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t3", 3, "s3", "line-2", 29_900, 29_900, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t3", 4, "s1", "line-2", 30_100, 30_100, 0, 0),
				// t-nopick은 s2 승차 금지(pickup=1)라 t1(29000) 직후 29100이어도 후속 배차에서 제외되어야 한다.
				new LoadRouteTimetablePort.TransitStopTime("t-nopick", 1, "s1", "line-2", 28_900, 28_900, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t-nopick", 2, "s2", "line-2", 29_100, 29_100, 1, 0),
				new LoadRouteTimetablePort.TransitStopTime("t-nopick", 3, "s3", "line-2", 29_300, 29_300, 0, 0),
				new LoadRouteTimetablePort.TransitStopTime("t-nopick", 4, "s1", "line-2", 29_500, 29_500, 0, 0)),
			List.of(),
			List.of(),
			null,
			LoadRouteTimetablePort.RouteAccessData.empty());
		RaptorCompiledTimetable compiled = planner.compile(timetable);

		// 정적 이분 탐색 경로: s2(29_000) -> s1의 다음 열차는 t2(29_300)이므로 배차 간격 300초
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "s1", "line-2", 29_000, RaptorRealtimeOverlay.empty()))
			.isEqualTo(300);
		// 막차 t3(29_700) 이후는 null
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "s1", "line-2", 29_700, RaptorRealtimeOverlay.empty()))
			.isNull();
		// 존재하지 않는 역/노선·Integer.MAX_VALUE·미운행일·다른 노선은 null
		assertThat(compiled.nextHeadwaySeconds(day, "missing", "s1", "line-2", 29_000, RaptorRealtimeOverlay.empty()))
			.isNull();
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "missing", "line-2", 29_000, RaptorRealtimeOverlay.empty()))
			.isNull();
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "s1", "missing-line", 29_000, RaptorRealtimeOverlay.empty()))
			.isNull();
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "s1", "line-2", Integer.MAX_VALUE, RaptorRealtimeOverlay.empty()))
			.isNull();
		assertThat(compiled.nextHeadwaySeconds(day.plusDays(30), "s2", "s1", "line-2", 29_000, RaptorRealtimeOverlay.empty()))
			.isNull();

		// 실시간 오버레이 경로: t2가 취소되면 다음 열차는 t3(29_700)이므로 700초
		var updates = new com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates(
			"snap-1", true,
			List.of(new com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate(
				"t2", 0, 0, true, "snap-1", Instant.parse("2026-07-01T00:00:00Z"))),
			List.of(), null);
		RaptorRealtimeOverlay cancelledOverlay = planner.compileRealtimeOverlay(compiled, updates);
		assertThat(compiled.nextHeadwaySeconds(day, "s2", "s1", "line-2", 29_000, cancelledOverlay))
			.isEqualTo(700);
	}

	private static void assertCachedEqualsFresh(RaptorCompiledTimetable compiled, String label) {
		for (int destination = 0; destination < compiled.stationCount(); destination += 1) {
			int[] fresh = RaptorLowerBoundCalculator.computeStationLowerBounds(compiled, destination);
			assertThat(compiled.destinationLowerBounds(destination))
				.as("%s destination %d", label, destination)
				.containsExactly(fresh);
		}
	}
}
