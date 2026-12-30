package com.easysubway.route.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.JourneyCandidate;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRealtimePort.RealtimeObservation;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.JourneyRequestMeasurement;
import com.easysubway.route.application.port.in.RouteSearchUseCase;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdate;
import com.easysubway.route.application.port.in.RouteSearchUseCase.TimetableRealtimeUpdates;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayEdge;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.PathwayNode;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteEdgeEvidence;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.RouteTimetable;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.ServiceCalendar;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransferRule;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitRoute;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitStopTime;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort.TransitTrip;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("P0-1 네트워크 불변 실시간 스냅샷 및 정류장별 지연 전파")
class NetworkRealtimeSnapshotTest {

	private static final String REQUEST_ID = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
	private static final String ROUTE_BUNDLE_SHA = "a".repeat(64);
	private static final long GENERATION = 11L;
	private static final Instant EFFECTIVE = Instant.parse("2026-06-30T23:55:00Z"); // 2026-07-01 08:55 KST
	private static final Instant NOW = Instant.parse("2026-06-30T23:55:10Z");
	private static final Duration FRESHNESS_TTL = Duration.ofSeconds(90);

	@Test
	@DisplayName("동일 번들·범위·신선 구간에서 단일 비행(single-flight)과 불변 스냅샷 재사용으로 재컴파일을 제거한다")
	void coalescesConcurrentRequestsAndReusesImmutableSnapshotAcrossRequests() throws Exception {
		var runtime = RaptorRouteBundleRuntimeView.compile(ROUTE_BUNDLE_SHA, GENERATION, transferNetworkTimetable());
		var resolverCalls = new AtomicInteger();
		var enteredResolver = new CountDownLatch(1);
		var releaseResolver = new CountDownLatch(1);
		var adapter = new JourneyRealtimeAdapter(queries -> {
			resolverCalls.incrementAndGet();
			enteredResolver.countDown();
			try {
				assertThat(releaseResolver.await(5, TimeUnit.SECONDS)).isTrue();
			} catch (InterruptedException interrupted) {
				Thread.currentThread().interrupt();
				throw new IllegalStateException("interrupted", interrupted);
			}
			return buildTransferUpdates(queries, "snap-net-1", NOW.minusSeconds(5), 60, 180);
		}, Clock.fixed(NOW, ZoneOffset.UTC), FRESHNESS_TTL);

		JourneyRequest req = transferRequest(EFFECTIVE);
		ActiveJourneySnapshot activeSnapshot = snapshot(runtime);

		ExecutorService pool = Executors.newFixedThreadPool(4);
		try {
			Future<RealtimeObservation> first = pool.submit(() -> adapter.requireFresh(req, activeSnapshot, EFFECTIVE));
			assertThat(enteredResolver.await(5, TimeUnit.SECONDS)).isTrue();
			AtomicReference<Thread> secondThread = new AtomicReference<>();
			Future<RealtimeObservation> second = pool.submit(() -> {
				secondThread.set(Thread.currentThread());
				return adapter.requireFresh(req, activeSnapshot, EFFECTIVE);
			});
			AtomicReference<Thread> thirdThread = new AtomicReference<>();
			Future<RealtimeObservation> third = pool.submit(() -> {
				thirdThread.set(Thread.currentThread());
				return adapter.requireFresh(req, activeSnapshot, EFFECTIVE);
			});
			awaitWaitingInSingleFlight(secondThread);
			awaitWaitingInSingleFlight(thirdThread);
			releaseResolver.countDown();

			RealtimeObservation obs1 = first.get(5, TimeUnit.SECONDS);
			RealtimeObservation obs2 = second.get(5, TimeUnit.SECONDS);
			RealtimeObservation obs3 = third.get(5, TimeUnit.SECONDS);
			// Repeated call after completion hits the published immutable snapshot in O(1)
			RealtimeObservation obs4 = adapter.requireFresh(req, activeSnapshot, EFFECTIVE);

			assertThat(resolverCalls).hasValue(1);
			assertThat(obs2.runtimeView()).isSameAs(obs1.runtimeView());
			assertThat(obs3.runtimeView()).isSameAs(obs1.runtimeView());
			assertThat(obs4.runtimeView()).isSameAs(obs1.runtimeView());
		} finally {
			pool.shutdownNow();
		}
	}

	private static void awaitWaitingInSingleFlight(AtomicReference<Thread> threadRef)
		throws InterruptedException {
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
		while (System.nanoTime() < deadline) {
			Thread thread = threadRef.get();
			if (thread != null && thread.getState() == Thread.State.WAITING) {
				boolean inSingleFlight = Arrays.stream(thread.getStackTrace())
					.anyMatch(frame -> frame.getClassName().equals(NetworkRealtimeSnapshotStore.class.getName()));
				if (inSingleFlight) {
					return;
				}
			}
			Thread.sleep(1);
		}
		Thread thread = threadRef.get();
		throw new AssertionError("caller did not wait in single-flight: thread=" + thread
			+ " state=" + (thread == null ? "null" : thread.getState())
			+ " stack=" + (thread == null ? "null" : Arrays.toString(thread.getStackTrace())));
	}

	@Test
	@DisplayName("백그라운드 비동기 네트워크 스냅샷 게시 후 요청은 원자 스냅샷을 O(1)로 소비하고 만료 시 Fail-Closed 재조회한다")
	void publishesNetworkSnapshotAtomicallyAsyncAndExpiresFailClosed() throws Exception {
		var runtime = RaptorRouteBundleRuntimeView.compile(ROUTE_BUNDLE_SHA, GENERATION, transferNetworkTimetable());
		var clockRef = new AtomicReference<>(NOW);
		Clock mutableClock = new Clock() {
			@Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
			@Override public Clock withZone(java.time.ZoneId zone) { return this; }
			@Override public Instant instant() { return clockRef.get(); }
		};
		var resolverCalls = new AtomicInteger();
		var adapter = new JourneyRealtimeAdapter(
			queries -> {
				int call = resolverCalls.incrementAndGet();
				return buildTransferUpdates(queries, "snap-bg-" + call, clockRef.get().minusSeconds(2), 60, 120);
			},
			mutableClock,
			FRESHNESS_TTL,
			Duration.ofSeconds(15),
			RouteTimetableRaptorPlanner.ScanWorkspacePool.shared(),
			new NetworkRealtimeSnapshotStore()
		);

		ActiveJourneySnapshot activeSnapshot = snapshot(runtime);
		NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot published = adapter.refreshNetworkSnapshotAsync(
			activeSnapshot,
			List.of("station-a", "station-hub"),
			EFFECTIVE,
			List.of(LocalDate.of(2026, 7, 1)),
			Runnable::run
		).get(5, TimeUnit.SECONDS);

		assertThat(resolverCalls).hasValue(1);
		assertThat(adapter.snapshotStore().latestNetworkSnapshot()).isSameAs(published);
		assertThat(published.queriedStationCount()).isEqualTo(2);
		assertThat(published.observedStationCount()).isEqualTo(2);
		assertThat(published.partialStationCoverage()).isFalse();

		// Request covered by the network-wide snapshot uses it with ZERO additional resolver calls
		RealtimeObservation hit = adapter.requireFresh(transferRequest(EFFECTIVE), activeSnapshot, EFFECTIVE);
		assertThat(resolverCalls).hasValue(1);
		assertThat(hit.identity()).isEqualTo("snap-bg-1");

		// Advance clock past refresh interval (15s) -> triggers single refresh
		clockRef.set(NOW.plusSeconds(20));
		RealtimeObservation refreshed = adapter.requireFresh(transferRequest(EFFECTIVE), activeSnapshot, EFFECTIVE);
		assertThat(resolverCalls).hasValue(2);
		assertThat(refreshed.identity()).isEqualTo("snap-bg-2");

		// Bundle generation change invalidates reuse automatically
		var nextGenRuntime = RaptorRouteBundleRuntimeView.compile(ROUTE_BUNDLE_SHA, GENERATION + 1, transferNetworkTimetable());
		RealtimeObservation nextGenObs = adapter.requireFresh(transferRequest(EFFECTIVE), snapshot(nextGenRuntime), EFFECTIVE);
		assertThat(resolverCalls).hasValue(3);
		assertThat(nextGenObs.identity()).isEqualTo("snap-bg-3");

		adapter.snapshotStore().invalidate();
		assertThat(adapter.snapshotStore().latestNetworkSnapshot()).isNull();
	}

	@Test
	@DisplayName("환승역 2구간 열차에도 정류장별 지연 전파가 반영되어 2구간 실시간 시각과 환승 연결이 정확히 갱신된다")
	void propagatesPerStopDelaysToSecondLegTransferConnection() {
		var runtime = RaptorRouteBundleRuntimeView.compile(ROUTE_BUNDLE_SHA, GENERATION, transferNetworkTimetable());
		var capturedStations = new AtomicReference<Set<String>>();
		var adapter = new JourneyRealtimeAdapter(queries -> {
			Set<String> stations = queries.stream()
				.map(JourneyTimetableRealtimeResolver.Query::stationId)
				.collect(java.util.stream.Collectors.toSet());
			capturedStations.set(stations);
			return buildTransferUpdates(queries, "snap-transfer", NOW.minusSeconds(5), 60, 180);
		}, Clock.fixed(NOW, ZoneOffset.UTC), FRESHNESS_TTL);

		JourneyRequest request = transferRequest(EFFECTIVE);
		ActiveJourneySnapshot activeSnapshot = snapshot(runtime);
		RealtimeObservation observation = adapter.requireFresh(request, activeSnapshot, EFFECTIVE);

		assertThat(capturedStations.get()).containsExactlyInAnyOrder("station-a", "station-hub");

		JourneyCandidate candidate = new JourneyRaptorAdapter().plan(
			request, activeSnapshot, EFFECTIVE, observation, new JourneyRequestMeasurement(REQUEST_ID)
		).candidates().getFirst();

		List<JourneyCandidate.Ride> rides = candidate.legs().stream()
			.filter(JourneyCandidate.Ride.class::isInstance)
			.map(JourneyCandidate.Ride.class::cast)
			.toList();
		assertThat(rides).hasSize(2);
		// Leg 1 observed at station-a (+60s)
		assertThat(rides.get(0).realtimeDepartureTime()).isEqualTo(rides.get(0).plannedDepartureTime().plusSeconds(60));
		assertThat(rides.get(0).realtimeArrivalTime()).isEqualTo(rides.get(0).plannedArrivalTime().plusSeconds(60));
		// Leg 2 observed at transfer hub station-hub (+180s) -> propagated to station-hub and station-dest!
		assertThat(rides.get(1).realtimeDepartureTime()).isEqualTo(rides.get(1).plannedDepartureTime().plusSeconds(180));
		assertThat(rides.get(1).realtimeArrivalTime()).isEqualTo(rides.get(1).plannedArrivalTime().plusSeconds(180));
		assertThat(candidate.realtimeArrivalTime()).isEqualTo(rides.get(1).plannedArrivalTime().plusSeconds(180));
	}

	@Test
	@DisplayName("정류장별 다중 관측은 상류 미관측 구간 0 지연 유지, 각 관측점부터 하류로 구간 전파하며 충돌·범위초과는 Fail-Closed 거부한다")
	void perStopPropagationPreservesUpstreamZeroAndRejectsConflictsOrInvalidBounds() {
		var planner = new RouteTimetableRaptorPlanner();
		var compiled = planner.compile(threeStopTimetable());
		var trip = compiled.scheduledTrip(compiled.uniqueScheduledTripIndex("trip-3stop"));

		// Single observation at intermediate stop (stopSequence=2): stop 0 stays 0 delay, stops 1..2 get +120s
		RaptorRealtimeOverlay midOverlay = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-mid", true,
			List.of(new TimetableRealtimeUpdate("trip-3stop", 120, 120, false, "snap-mid", NOW, 2)),
			null));
		assertThat(midOverlay.hasPerStopDeltas(trip)).isTrue();
		assertThat(midOverlay.arrivalSeconds(trip, 0)).isEqualTo(trip.arrivalSeconds(0));
		assertThat(midOverlay.departureSeconds(trip, 0)).isEqualTo(trip.departureSeconds(0));
		assertThat(midOverlay.arrivalSeconds(trip, 1)).isEqualTo(trip.arrivalSeconds(1) + 120);
		assertThat(midOverlay.departureSeconds(trip, 2)).isEqualTo(trip.departureSeconds(2) + 120);

		// Multi-stop piecewise propagation: stop 1 (+30s), stop 2 (+150s) -> stop 0 gets +30s, stops 1..2 get +150s
		RaptorRealtimeOverlay piecewise = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-piece", true,
			List.of(
				new TimetableRealtimeUpdate("trip-3stop", 150, 150, false, "snap-piece", NOW.plusSeconds(1), 2),
				new TimetableRealtimeUpdate("trip-3stop", 30, 30, false, "snap-piece", NOW, 1)),
			null));
		assertThat(piecewise.hasPerStopDeltas(trip)).isTrue();
		assertThat(piecewise.departureSeconds(trip, 0)).isEqualTo(trip.departureSeconds(0) + 30);
		assertThat(piecewise.arrivalSeconds(trip, 1)).isEqualTo(trip.arrivalSeconds(1) + 150);
		assertThat(piecewise.arrivalSeconds(trip, 2)).isEqualTo(trip.arrivalSeconds(2) + 150);

		// Negative duration delta across stops marks hasNegativeDurationDelta = true
		RaptorRealtimeOverlay speedUp = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-fast", true,
			List.of(
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-fast", NOW, 1),
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, false, "snap-fast", NOW, 2)),
			null));
		assertThat(speedUp.hasNegativeDurationDelta()).isTrue();

		// Fail-Closed: mixing scalar (seq 0) and stop-scoped (seq 2) rejects overlay
		assertThat(planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-mix", true,
			List.of(
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-mix", NOW, 0),
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-mix", NOW, 2)),
			null)).isEmpty()).isTrue();

		// Fail-Closed: mixing cancelled and active updates for same trip rejects overlay
		assertThat(planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-cancel-mix", true,
			List.of(
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, true, "snap-cancel-mix", NOW, 1),
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-cancel-mix", NOW, 2)),
			null)).isEmpty()).isTrue();

		// Multiple cancelled stop updates for same trip cleanly cancel the trip
		RaptorRealtimeOverlay multiCancel = planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-cancel-2", true,
			List.of(
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, true, "snap-cancel-2", NOW, 1),
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, true, "snap-cancel-2", NOW.plusSeconds(1), 2)),
			null));
		assertThat(multiCancel.cancelled(trip)).isTrue();

		// Non-existent stop sequence or monotonicity violation is rejected
		assertThat(planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-missing-seq", true,
			List.of(new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-missing-seq", NOW, 99)),
			null)).isEmpty()).isTrue();
		assertThat(planner.compileRealtimeOverlay(compiled, new TimetableRealtimeUpdates(
			"snap-monotonic-fail", true,
			List.of(new TimetableRealtimeUpdate("trip-3stop", -500, -500, false, "snap-monotonic-fail", NOW, 2)),
			null)).isEmpty()).isTrue();

		assertThatThrownBy(() -> new TimetableRealtimeUpdate("trip-3stop", 0, 0, false, "snap", NOW, -1))
			.isInstanceOf(IllegalArgumentException.class);
	}

	private static JourneyTimetableRealtimeResolver.Updates buildTransferUpdates(
		List<JourneyTimetableRealtimeResolver.Query> queries,
		String snapshotId,
		Instant observedAt,
		int leg1Delta,
		int leg2Delta
	) {
		var updates = queries.stream()
			.flatMap(q -> q.departures().stream())
			.map(dep -> new JourneyTimetableRealtimeResolver.Update(
				dep,
				"trip-leg1".equals(dep.tripId()) ? leg1Delta : leg2Delta,
				"trip-leg1".equals(dep.tripId()) ? leg1Delta : leg2Delta,
				false,
				snapshotId,
				observedAt))
			.toList();
		return new JourneyTimetableRealtimeResolver.Updates(snapshotId, true, updates, null);
	}

	private static JourneyRequest transferRequest(Instant effective) {
		return new JourneyRequest(
			REQUEST_ID, "station-a", "station-dest",
			new JourneyRequest.Departure.Scheduled(effective),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 1, () -> false);
	}

	private static ActiveJourneySnapshot snapshot(RaptorRouteBundleRuntimeView runtime) {
		return new ActiveJourneySnapshot(
			"snapshot-1", "bundle-1", runtime.routeBundleSha256(), "timetable-1", "accessibility-1",
			runtime.generation(), runtime, NOW.plusSeconds(3_600), true,
			com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveServingEvidence.unobservable(),
			com.easysubway.journey.application.ActiveJourneySnapshotPort.SnapshotBoundaryReceipt.observed(0, 0));
	}

	private static RouteTimetable transferNetworkTimetable() {
		var calendar = new ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
		var routes = List.of(
			new TransitRoute("route-1", "line-1", "1", "Line 1", "station-hub", "Asia/Seoul"),
			new TransitRoute("route-2", "line-2", "2", "Line 2", "station-dest", "Asia/Seoul"));
		var trips = List.of(
			new TransitTrip("trip-leg1", "route-1", "daily", "station-hub", "down", "SUBWAY", "LOCAL", "1001", 0),
			new TransitTrip("trip-leg2", "route-2", "daily", "station-dest", "down", "SUBWAY", "LOCAL", "2001", 0));
		// 09:00 KST = 32400s
		var stopTimes = List.of(
			new TransitStopTime("trip-leg1", 1, "station-a", "line-1", 32_400, 32_400, 0, 0),
			new TransitStopTime("trip-leg1", 2, "station-hub", "line-1", 33_000, 33_000, 0, 0),
			new TransitStopTime("trip-leg2", 1, "station-prev", "line-2", 33_100, 33_100, 0, 0),
			new TransitStopTime("trip-leg2", 2, "station-hub", "line-2", 33_400, 33_400, 0, 0),
			new TransitStopTime("trip-leg2", 3, "station-dest", "line-2", 34_000, 34_000, 0, 0));
		var transferEdge = new PathwayEdge(
			"transfer-hub", "platform-hub-1", "platform-hub-2", 120, 80, false, false, 100,
			"AVAILABLE", "OFFICIAL_SOURCE", "VERIFIED").withStairAccessState("STEP_FREE");
		var access = new LoadRouteTimetablePort.RouteAccessData(
			List.of(
				new PathwayNode("platform-hub-1", "station-hub", "line-1", "PLATFORM"),
				new PathwayNode("platform-hub-2", "station-hub", "line-2", "PLATFORM")),
			List.of(transferEdge),
			List.of(new TransferRule("rule-hub", "station-hub", "line-1", "station-hub", "line-2", "IN_STATION",
				120, "transfer-hub", "transfer-hub", "VERIFIED")),
			List.of(new RouteEdgeEvidence("ev-transfer", "station-hub", "line-2", "transfer-hub", "TRANSFER",
				"OFFICIAL_SOURCE", "VERIFIED", true, null)));
		return new RouteTimetable(List.of(calendar), List.of(), routes, trips, stopTimes, List.of(), List.of(), null, access);
	}

	private static RouteTimetable threeStopTimetable() {
		var calendar = new ServiceCalendar(
			"daily", true, true, true, true, true, true, true,
			LocalDate.of(2026, 1, 1), LocalDate.of(2026, 12, 31), "Asia/Seoul");
		var route = new TransitRoute("route-1", "line-1", "1", "Line 1", "station-c", "Asia/Seoul");
		var trip = new TransitTrip("trip-3stop", "route-1", "daily", "station-c", "down", "SUBWAY", "LOCAL", "1001", 0);
		var stopTimes = List.of(
			new TransitStopTime("trip-3stop", 1, "station-a", "line-1", 32_400, 32_400, 0, 0),
			new TransitStopTime("trip-3stop", 2, "station-b", "line-1", 32_700, 32_700, 0, 0),
			new TransitStopTime("trip-3stop", 3, "station-c", "line-1", 33_000, 33_000, 0, 0));
		return new RouteTimetable(List.of(calendar), List.of(), List.of(route), List.of(trip), stopTimes,
			List.of(), List.of(), null, LoadRouteTimetablePort.RouteAccessData.empty());
	}

	@Test
	void coversRealtimeCompilerOverlayAndAdapterEdgeBranches() {
		// 1. RaptorTimetableCompiler.reachableTransferStations edge branches (null, <=0, unknown, no-hub, footpath, cap)
		RaptorCompiledTimetable threeStop = new RouteTimetableRaptorPlanner().compile(threeStopTimetable());
		assertThat(RaptorTimetableCompiler.reachableTransferStations(null, threeStop, 4)).isEmpty();
		assertThat(RaptorTimetableCompiler.reachableTransferStations("station-a", threeStop, 0)).isEmpty();
		assertThat(RaptorTimetableCompiler.reachableTransferStations("station-unknown", threeStop, 4)).isEmpty();
		assertThat(RaptorTimetableCompiler.reachableTransferStations("station-a", threeStop, 4)).isEmpty();

		RaptorCompiledTimetable metro = new RouteTimetableRaptorPlanner().compile(
			JourneyEngineBenchmarkBundle.build(JourneyEngineBenchmarkBundle.DISTRICT));
		assertThat(RaptorTimetableCompiler.reachableTransferStations(
			JourneyEngineBenchmarkBundle.station(0, 0), metro, 2)).hasSize(2);

		// 2. RaptorTimetableCompiler.realtimeQueriesForStations: null/duplicate station, inactive date, midnight boundary
		LocalDate serviceDate = LocalDate.of(2026, 9, 2);
		Instant midnightCutoff = ZonedDateTime.of(2026, 9, 2, 3, 20, 0, 0, RouteTimetableRaptorPlanner.SERVICE_ZONE)
			.toInstant();
		List<String> stationsWithDup = new java.util.ArrayList<>();
		stationsWithDup.add(null);
		stationsWithDup.add("station-a");
		stationsWithDup.add("station-a");
		stationsWithDup.add("station-nonexistent");
		var boundaryQueries = RaptorTimetableCompiler.realtimeQueriesForStations(
			stationsWithDup, midnightCutoff, List.of(serviceDate.minusDays(1), serviceDate, LocalDate.of(2025, 1, 1)),
			threeStop, serviceDate, midnightCutoff.minusSeconds(3_600));
		assertThat(boundaryQueries).hasSize(1);

		// 3. compileRealtimeOverlay & RaptorRealtimeOverlay: per-stop negative duration, mixed scalar/stop conflict,
		//    cancelled/active conflict, out-of-bounds arrival/departure, ArithmeticException overflow, hasPerStopDeltas
		var planner = new RouteTimetableRaptorPlanner();
		var trip = threeStop.scheduledTrip(threeStop.uniqueScheduledTripIndex("trip-3stop"));
		var stopScopedNegative = new TimetableRealtimeUpdates(
			"snap-neg", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", -30, -30, false, "snap-neg", NOW, 2)
			), null);
		RaptorRealtimeOverlay negOverlay = planner.compileRealtimeOverlay(threeStop, stopScopedNegative);
		assertThat(negOverlay.hasPerStopDeltas(trip)).isTrue();
		assertThat(negOverlay.hasNegativeDurationDelta()).isTrue();
		assertThat(RaptorRealtimeOverlay.empty().hasPerStopDeltas(trip)).isFalse();

		var scalarValid = new TimetableRealtimeUpdates(
			"snap-scalar", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-scalar", NOW)
			), null);
		RaptorRealtimeOverlay scalarOverlay = planner.compileRealtimeOverlay(threeStop, scalarValid);
		assertThat(scalarOverlay.hasPerStopDeltas(trip)).isFalse();

		// Mixed scalar + per-stop -> Fail-Closed rejected
		var mixedScalarStop = new TimetableRealtimeUpdates(
			"snap-mix", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-mix", NOW, 0),
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-mix", NOW, 2)
			), null);
		assertThat(planner.compileRealtimeOverlay(threeStop, mixedScalarStop).available()).isFalse();

		// Mixed cancelled + active -> Fail-Closed rejected
		var mixedCancelActive = new TimetableRealtimeUpdates(
			"snap-ca", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, true, "snap-ca", NOW, 1),
				new TimetableRealtimeUpdate("trip-3stop", 60, 60, false, "snap-ca", NOW, 2)
			), null);
		assertThat(planner.compileRealtimeOverlay(threeStop, mixedCancelActive).available()).isFalse();

		// Stop-scoped & scalar out-of-range (negative arrival, departure < arrival, overflow) -> Fail-Closed
		for (var badUpdate : List.of(
			new TimetableRealtimeUpdate("trip-3stop", -40_000, -40_000, false, "snap-b1", NOW, 2),
			new TimetableRealtimeUpdate("trip-3stop", 120, 60, false, "snap-b2", NOW, 2),
			new TimetableRealtimeUpdate("trip-3stop", 90_000, 90_000, false, "snap-b3", NOW, 2),
			new TimetableRealtimeUpdate("trip-3stop", Integer.MAX_VALUE, Integer.MAX_VALUE, false, "snap-b4", NOW, 2),
			new TimetableRealtimeUpdate("trip-3stop", Integer.MAX_VALUE, Integer.MAX_VALUE, false, "snap-b5", NOW, 0),
			new TimetableRealtimeUpdate("trip-3stop", -40_000, -40_000, false, "snap-b6", NOW, 0),
			new TimetableRealtimeUpdate("trip-3stop", 120, 60, false, "snap-b7", NOW, 0),
			new TimetableRealtimeUpdate("trip-3stop", 90_000, 90_000, false, "snap-b8", NOW, 0)
		)) {
			var bad = new TimetableRealtimeUpdates("snap-bad", true, List.of(badUpdate), null);
			assertThat(planner.compileRealtimeOverlay(threeStop, bad).available()).isFalse();
		}

		// Cancelled update via scalar path
		var cancelledUpdate = new TimetableRealtimeUpdates(
			"snap-can", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", 0, 0, true, "snap-can", NOW, 0)
			), null);
		assertThat(planner.compileRealtimeOverlay(threeStop, cancelledUpdate).cancelled(trip)).isTrue();

		// 4. JourneyRealtimeAdapter edge branches: refreshInterval > freshnessTtl, maxTransfers==0, no hubs, cancelled, empty async refresh
		RaptorRouteBundleRuntimeView threeStopRuntime = RaptorRouteBundleRuntimeView.compile(
			ROUTE_BUNDLE_SHA, 1L, threeStopTimetable());
		JourneyTimetableRealtimeResolver resolver = queries -> buildTransferUpdates(queries, "snap-e", NOW, 30, 30);
		JourneyRealtimeAdapter clampedAdapter = new JourneyRealtimeAdapter(
			resolver,
			Clock.fixed(NOW, ZoneOffset.UTC),
			Duration.ofSeconds(30),
			Duration.ofSeconds(120),
			new RouteTimetableRaptorPlanner.ScanWorkspacePool(2),
			new NetworkRealtimeSnapshotStore());
		var directReq = new JourneyRequest(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRequest.Departure.Scheduled(EFFECTIVE),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 1, () -> false);
		assertThat(clampedAdapter.requireFresh(directReq, snapshot(threeStopRuntime), EFFECTIVE)).isNotNull();

		var noHubTransferReq = new JourneyRequest(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRequest.Departure.Scheduled(EFFECTIVE),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			2, 1, () -> false);
		assertThat(clampedAdapter.requireFresh(noHubTransferReq, snapshot(threeStopRuntime), EFFECTIVE)).isNotNull();

		var cancelledReq = new JourneyRequest(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRequest.Departure.Scheduled(EFFECTIVE),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			1, 1, () -> true);
		assertThatThrownBy(() -> clampedAdapter.requireFresh(cancelledReq, snapshot(threeStopRuntime), EFFECTIVE))
			.isInstanceOf(IllegalStateException.class);

		var cancelledProfileQuery = new JourneyRaptorQuery(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRaptorQuery.DepartBetween(EFFECTIVE, EFFECTIVE.plusSeconds(300)),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			1, 1, () -> true);
		assertThatThrownBy(() -> clampedAdapter.requireFreshProfile(cancelledProfileQuery, snapshot(threeStopRuntime), EFFECTIVE))
			.isInstanceOf(IllegalStateException.class);

		var stopScopedArrEarlierThanDep = new TimetableRealtimeUpdates(
			"snap-neg-dwell", true, List.of(
				new TimetableRealtimeUpdate("trip-3stop", 30, 60, false, "snap-neg-dwell", NOW, 2)
			), null);
		RaptorRealtimeOverlay negDwellOverlay = planner.compileRealtimeOverlay(threeStop, stopScopedArrEarlierThanDep);
		assertThat(negDwellOverlay.hasPerStopDeltas(trip)).isTrue();
		assertThat(negDwellOverlay.hasNegativeDurationDelta()).isTrue();

		// Overlay containing both a per-stop trip and a scalar trip covers mixed stopArrivalDeltas[entry] null/non-null
		RaptorCompiledTimetable transferCompiled = planner.compile(transferNetworkTimetable());
		var transferTrip1 = transferCompiled.scheduledTrip(transferCompiled.uniqueScheduledTripIndex("trip-leg1"));
		var transferTrip2 = transferCompiled.scheduledTrip(transferCompiled.uniqueScheduledTripIndex("trip-leg2"));
		var mixedTripOverlay = planner.compileRealtimeOverlay(transferCompiled, new TimetableRealtimeUpdates(
			"snap-mixed-trips", true, List.of(
				new TimetableRealtimeUpdate("trip-leg1", 30, 30, false, "snap-mixed-trips", NOW, 0),
				new TimetableRealtimeUpdate("trip-leg2", 30, 30, false, "snap-mixed-trips", NOW, 2)
			), null));
		assertThat(mixedTripOverlay.hasPerStopDeltas(transferTrip1)).isFalse();
		assertThat(mixedTripOverlay.hasPerStopDeltas(transferTrip2)).isTrue();

		// Async refresh with station having no departures rejects Fail-Closed
		assertThatThrownBy(() -> clampedAdapter.refreshNetworkSnapshotAsync(
			snapshot(threeStopRuntime), List.of("station-nonexistent"), EFFECTIVE,
			List.of(LocalDate.of(2026, 7, 1)), Runnable::run))
			.isInstanceOf(IllegalArgumentException.class);

		// Partial observation (queried 2 stations, observed 1) marks snapshot partial
		JourneyTimetableRealtimeResolver firstOnlyResolver = queries -> buildTransferUpdates(
			List.of(queries.getFirst()), "snap-partial", NOW, 30, 30);
		JourneyRealtimeAdapter partialAdapter = new JourneyRealtimeAdapter(
			firstOnlyResolver, Clock.fixed(NOW, ZoneOffset.UTC), Duration.ofSeconds(120), Duration.ofSeconds(30),
			new RouteTimetableRaptorPlanner.ScanWorkspacePool(2), new NetworkRealtimeSnapshotStore());
		var partialSnap = partialAdapter.refreshNetworkSnapshotAsync(
			snapshot(threeStopRuntime), List.of("station-a", "station-b"), EFFECTIVE,
			List.of(LocalDate.of(2026, 7, 1)), Runnable::run).join();
		assertThat(partialSnap.partialStationCoverage()).isTrue();

		// Cancellation after runtime compile inside compileSnapshot and after getOrRefresh in requireFreshProfile
		var compileCancelChecks = new AtomicInteger();
		JourneyRealtimeAdapter freshCancelAdapter = new JourneyRealtimeAdapter(
			resolver, Clock.fixed(NOW, ZoneOffset.UTC), Duration.ofSeconds(120), Duration.ofSeconds(30),
			new RouteTimetableRaptorPlanner.ScanWorkspacePool(2), new NetworkRealtimeSnapshotStore());
		var cancelAfterCompileReq = new JourneyRequest(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRequest.Departure.Scheduled(EFFECTIVE),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 1, () -> compileCancelChecks.incrementAndGet() >= 3);
		assertThatThrownBy(() -> freshCancelAdapter.requireFresh(cancelAfterCompileReq, snapshot(threeStopRuntime), EFFECTIVE))
			.isInstanceOf(IllegalStateException.class);

		var profileWarmQuery = new JourneyRaptorQuery(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRaptorQuery.DepartBetween(EFFECTIVE, EFFECTIVE.plusSeconds(300)),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 1, () -> false);
		assertThat(clampedAdapter.requireFreshProfile(profileWarmQuery, snapshot(threeStopRuntime), EFFECTIVE)).isNotNull();
		var profilePostLoadChecks = new AtomicInteger();
		var cancelAfterProfileLoadQuery = new JourneyRaptorQuery(
			REQUEST_ID, "station-a", "station-c",
			new JourneyRaptorQuery.DepartBetween(EFFECTIVE, EFFECTIVE.plusSeconds(300)),
			JourneyRequest.TimePolicy.REALTIME_REQUIRED,
			JourneyRequest.WalkingPace.STANDARD,
			JourneyRequest.MobilityProfile.STANDARD,
			JourneyRequest.ConstraintMode.NONE,
			0, 1, () -> profilePostLoadChecks.incrementAndGet() >= 2);
		assertThatThrownBy(() -> clampedAdapter.requireFreshProfile(
			cancelAfterProfileLoadQuery, snapshot(threeStopRuntime), EFFECTIVE))
			.isInstanceOf(IllegalStateException.class);
	}
}
