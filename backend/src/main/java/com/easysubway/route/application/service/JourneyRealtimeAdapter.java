package com.easysubway.route.application.service;

import com.easysubway.journey.application.ActiveJourneySnapshotPort.ActiveJourneySnapshot;
import com.easysubway.journey.application.JourneyRealtimePort;
import com.easysubway.journey.application.JourneyRaptorQuery;
import com.easysubway.journey.application.JourneyRequest;
import com.easysubway.journey.application.ServiceDayResolver;
import com.easysubway.route.application.port.out.LoadRouteTimetablePort;
import com.easysubway.route.application.service.RouteTimetableRaptorPlanner.ScanWorkspacePool;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;

public final class JourneyRealtimeAdapter implements JourneyRealtimePort {

	// 임의(휴리스틱) 값: 스냅샷 재사용 주기(신선도 TTL 이하로 클램프).
	static final Duration DEFAULT_SNAPSHOT_REFRESH_INTERVAL = Duration.ofSeconds(10);
	// 임의(휴리스틱) 상한: 환승 가능 요청 시 출발역 외 함께 관측하는 인접 환승역 최대 수.
	static final int MAX_TRANSFER_REALTIME_STATIONS = 16;

	private final JourneyTimetableRealtimeResolver resolver;
	private final Clock clock;
	private final Duration freshnessTtl;
	private final Duration snapshotRefreshInterval;
	private final RouteTimetableRaptorPlanner planner;
	private final NetworkRealtimeSnapshotStore snapshotStore;

	public JourneyRealtimeAdapter(
		JourneyTimetableRealtimeResolver resolver,
		Clock clock,
		Duration freshnessTtl
	) {
		this(resolver, clock, freshnessTtl, ScanWorkspacePool.shared());
	}

	public JourneyRealtimeAdapter(
		JourneyTimetableRealtimeResolver resolver,
		Clock clock,
		Duration freshnessTtl,
		ScanWorkspacePool workspacePool
	) {
		this(resolver, clock, freshnessTtl, DEFAULT_SNAPSHOT_REFRESH_INTERVAL, workspacePool,
			new NetworkRealtimeSnapshotStore());
	}

	JourneyRealtimeAdapter(
		JourneyTimetableRealtimeResolver resolver,
		Clock clock,
		Duration freshnessTtl,
		Duration snapshotRefreshInterval,
		ScanWorkspacePool workspacePool,
		NetworkRealtimeSnapshotStore snapshotStore
	) {
		this.resolver = Objects.requireNonNull(resolver, "resolver");
		this.clock = Objects.requireNonNull(clock, "clock");
		this.freshnessTtl = requirePositive(freshnessTtl);
		Duration requestedRefresh = requirePositive(snapshotRefreshInterval);
		this.snapshotRefreshInterval = requestedRefresh.compareTo(this.freshnessTtl) > 0
			? this.freshnessTtl
			: requestedRefresh;
		this.planner = new RouteTimetableRaptorPlanner(Objects.requireNonNull(workspacePool, "workspacePool"));
		this.snapshotStore = Objects.requireNonNull(snapshotStore, "snapshotStore");
	}

	public NetworkRealtimeSnapshotStore snapshotStore() {
		return snapshotStore;
	}

	@Override
	public RealtimeObservation requireFresh(
		JourneyRequest request,
		ActiveJourneySnapshot snapshot,
		Instant effectiveInstant
	) {
		JourneyRequest requiredRequest = Objects.requireNonNull(request, "request");
		ActiveJourneySnapshot requiredSnapshot = Objects.requireNonNull(snapshot, "snapshot");
		Instant requiredEffectiveInstant = Objects.requireNonNull(effectiveInstant, "effectiveInstant");
		if (requiredRequest.timePolicy() != JourneyRequest.TimePolicy.REALTIME_REQUIRED) {
			throw new IllegalArgumentException("Journey realtime adapter requires REALTIME_REQUIRED");
		}
		requireNotCancelled(requiredRequest);

		RaptorRouteBundleRuntimeView routeRuntime = requireRouteRuntime(requiredSnapshot);
		JourneyRaptorQuery raptorQuery = JourneyRaptorQuery.from(requiredRequest, requiredEffectiveInstant);
		List<String> stationScope = resolveStationScope(requiredRequest, routeRuntime.compiledTimetable());
		List<JourneyTimetableRealtimeResolver.Query> queries = stationScope.size() == 1
			? planner.realtimeQueries(raptorQuery, routeRuntime.compiledTimetable())
			: planner.realtimeQueriesForStations(stationScope, raptorQuery, routeRuntime.compiledTimetable());
		if (queries.isEmpty()) {
			throw new IllegalArgumentException("Journey realtime requires at least one origin query");
		}
		Set<LocalDate> coveredServiceDates = Set.copyOf(planner.realtimeQueryServiceDates(raptorQuery));
		requireNotCancelled(requiredRequest);

		NetworkRealtimeSnapshotStore.SnapshotKey key = new NetworkRealtimeSnapshotStore.SnapshotKey(
			requiredSnapshot.routeBundleSha256(),
			requiredSnapshot.generation(),
			Set.copyOf(stationScope),
			coveredServiceDates
		);
		Instant now = clock.instant();
		NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot loaded = snapshotStore.getOrRefresh(
			key,
			now,
			requiredEffectiveInstant,
			() -> compileSnapshot(
				key, queries, routeRuntime, coveredServiceDates, requiredEffectiveInstant, requiredRequest::isCancelled)
		);
		requireNotCancelled(requiredRequest);
		return loaded.observation();
	}

	/**
	 * 지정한 역 집합(예: 네트워크 전체 환승 거점)에 대해 불변 실시간 스냅샷을 비동기 갱신해 원자 게시한다.
	 */
	public CompletableFuture<NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot> refreshNetworkSnapshotAsync(
		ActiveJourneySnapshot snapshot,
		List<String> stationIds,
		Instant referenceInstant,
		List<LocalDate> serviceDates,
		Executor executor
	) {
		ActiveJourneySnapshot requiredSnapshot = Objects.requireNonNull(snapshot, "snapshot");
		List<String> requiredStations = List.copyOf(Objects.requireNonNull(stationIds, "stationIds"));
		Instant requiredReference = Objects.requireNonNull(referenceInstant, "referenceInstant");
		List<LocalDate> requiredDates = List.copyOf(Objects.requireNonNull(serviceDates, "serviceDates"));
		RaptorRouteBundleRuntimeView routeRuntime = requireRouteRuntime(requiredSnapshot);
		List<JourneyTimetableRealtimeResolver.Query> queries = RaptorTimetableCompiler.realtimeQueriesForStations(
			requiredStations, requiredReference, requiredDates, routeRuntime.compiledTimetable(), null, null);
		if (queries.isEmpty()) {
			throw new IllegalArgumentException("Journey realtime requires at least one origin query");
		}
		Set<LocalDate> dateSet = Set.copyOf(requiredDates);
		NetworkRealtimeSnapshotStore.SnapshotKey key = new NetworkRealtimeSnapshotStore.SnapshotKey(
			requiredSnapshot.routeBundleSha256(),
			requiredSnapshot.generation(),
			Set.copyOf(requiredStations),
			dateSet
		);
		return snapshotStore.refreshNetworkAsync(
			key,
			executor,
			() -> compileSnapshot(key, queries, routeRuntime, dateSet, requiredReference, () -> false)
		);
	}

	@Override
	public RealtimeObservation requireFreshProfile(
		JourneyRaptorQuery query,
		ActiveJourneySnapshot snapshot,
		Instant referenceInstant
	) {
		JourneyRaptorQuery requiredQuery = Objects.requireNonNull(query, "query");
		ActiveJourneySnapshot requiredSnapshot = Objects.requireNonNull(snapshot, "snapshot");
		Instant requiredReferenceInstant = Objects.requireNonNull(referenceInstant, "referenceInstant");
		if (requiredQuery.timePolicy() != JourneyRequest.TimePolicy.REALTIME_REQUIRED) {
			throw new IllegalArgumentException("Journey realtime adapter requires REALTIME_REQUIRED");
		}
		if (requiredQuery.isCancelled()) {
			throw new IllegalStateException("Journey realtime resolution was cancelled");
		}
		RaptorRouteBundleRuntimeView routeRuntime = requireRouteRuntime(requiredSnapshot);
		List<LocalDate> coveredDates = profileServiceDates(requiredQuery.temporalQuery());
		List<JourneyTimetableRealtimeResolver.Query> queries = planner.realtimeQueriesForDates(
			requiredQuery.originStationId(), requiredReferenceInstant, coveredDates, routeRuntime.compiledTimetable());
		if (queries.isEmpty()) {
			throw new IllegalArgumentException("Journey realtime requires at least one origin query");
		}
		Set<LocalDate> dateSet = Set.copyOf(coveredDates);
		NetworkRealtimeSnapshotStore.SnapshotKey key = new NetworkRealtimeSnapshotStore.SnapshotKey(
			requiredSnapshot.routeBundleSha256(),
			requiredSnapshot.generation(),
			Set.of(requiredQuery.originStationId()),
			dateSet
		);
		NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot loaded = snapshotStore.getOrRefresh(
			key,
			clock.instant(),
			requiredReferenceInstant,
			() -> compileSnapshot(
				key, queries, routeRuntime, dateSet, requiredReferenceInstant, requiredQuery::isCancelled)
		);
		if (requiredQuery.isCancelled()) {
			throw new IllegalStateException("Journey realtime resolution was cancelled");
		}
		return loaded.observation();
	}

	private List<String> resolveStationScope(JourneyRequest request, RaptorCompiledTimetable timetable) {
		if (request.maxTransfers() <= 0) {
			return List.of(request.originStationId());
		}
		List<String> transferHubs = planner.reachableTransferStations(
			request.originStationId(), timetable, MAX_TRANSFER_REALTIME_STATIONS);
		if (transferHubs.isEmpty()) {
			return List.of(request.originStationId());
		}
		List<String> stations = new ArrayList<>(1 + transferHubs.size());
		stations.add(request.originStationId());
		stations.addAll(transferHubs);
		return List.copyOf(stations);
	}

	private NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot compileSnapshot(
		NetworkRealtimeSnapshotStore.SnapshotKey key,
		List<JourneyTimetableRealtimeResolver.Query> queries,
		RaptorRouteBundleRuntimeView routeRuntime,
		Set<LocalDate> coveredServiceDates,
		Instant effectiveInstant,
		java.util.function.BooleanSupplier cancellationSignal
	) {
		JourneyTimetableRealtimeResolver.Updates updates = resolver.resolve(List.copyOf(queries));
		if (cancellationSignal.getAsBoolean()) {
			throw new IllegalStateException("Journey realtime resolution was cancelled");
		}
		Instant capturedNow = clock.instant();
		ValidatedObservation validated = validateUpdates(updates, capturedNow, effectiveInstant);
		RaptorRealtimeRuntimeView realtimeRuntime = RaptorRealtimeRuntimeView.compile(
			validated.identity(), routeRuntime, updates, coveredServiceDates);
		if (cancellationSignal.getAsBoolean()) {
			throw new IllegalStateException("Journey realtime resolution was cancelled");
		}
		RealtimeObservation observation = new RealtimeObservation(
			validated.identity(),
			routeRuntime.routeBundleSha256(),
			realtimeRuntime,
			validated.validUntil(),
			true
		);
		Set<String> observedStations = new LinkedHashSet<>();
		for (JourneyTimetableRealtimeResolver.Update update : updates.updates()) {
			observedStations.add(update.departure().stationId());
		}
		int queriedStationCount = key.stationScope().size();
		int observedStationCount = Math.min(queriedStationCount, observedStations.size());
		Instant refreshAfter = NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot.computeRefreshAfter(
			capturedNow, validated.validUntil(), snapshotRefreshInterval);
		return new NetworkRealtimeSnapshotStore.NetworkRealtimeSnapshot(
			key,
			observation,
			capturedNow,
			refreshAfter,
			queriedStationCount,
			observedStationCount,
			observedStationCount < queriedStationCount
		);
	}

	private static List<LocalDate> profileServiceDates(JourneyRaptorQuery.TemporalQuery temporalQuery) {
		return switch (temporalQuery) {
			case JourneyRaptorQuery.DepartBetween range -> inclusiveDates(
				range.earliestReadyAt()
					.minusSeconds(LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE)
					.atZone(ServiceDayResolver.ZONE).toLocalDate().plusDays(1),
				range.latestReadyAt().atZone(ServiceDayResolver.ZONE).toLocalDate());
			case JourneyRaptorQuery.ArriveBy arriveBy -> inclusiveDates(
				arriveBy.earliestReadyAt()
					.minusSeconds(LoadRouteTimetablePort.SERVICE_DAY_SECONDS_LIMIT_EXCLUSIVE - 1L)
					.atZone(ServiceDayResolver.ZONE).toLocalDate(),
				arriveBy.arrivalDeadline().atZone(ServiceDayResolver.ZONE).toLocalDate());
			case JourneyRaptorQuery.LastConnection lastConnection -> List.of(lastConnection.serviceDate());
			case JourneyRaptorQuery.DepartAt ignored -> throw new IllegalArgumentException(
				"Journey profile realtime requires a temporal profile query");
		};
	}

	private static List<LocalDate> inclusiveDates(LocalDate first, LocalDate last) {
		List<LocalDate> dates = new ArrayList<>();
		for (LocalDate date = first; !date.isAfter(last); date = date.plusDays(1)) {
			dates.add(date);
		}
		return List.copyOf(dates);
	}

	private ValidatedObservation validateUpdates(
		JourneyTimetableRealtimeResolver.Updates updates,
		Instant capturedNow,
		Instant effectiveInstant
	) {
		if (updates == null) {
			throw new IllegalArgumentException("realtime updates are required");
		}
		if (!updates.available() || updates.updates().isEmpty()) {
			throw new IllegalArgumentException("realtime updates are unavailable");
		}
		String identity = updates.version();
		Set<String> declaredIdentities = parseDeclaredIdentities(identity);
		Set<String> observedIdentities = new LinkedHashSet<>();
		Instant validUntil = null;
		for (JourneyTimetableRealtimeResolver.Update update : updates.updates()) {
			if (update == null || !declaredIdentities.contains(update.providerSnapshotId())) {
				throw new IllegalArgumentException("realtime update identity is mixed");
			}
			observedIdentities.add(update.providerSnapshotId());
			Instant observedAt = update.providerObservedAt();
			Duration age = Duration.between(observedAt, capturedNow);
			if (age.isNegative()) {
				throw new IllegalArgumentException("realtime observation time is in the future");
			}
			Instant expiresAt;
			try {
				expiresAt = observedAt.plus(freshnessTtl);
			} catch (DateTimeException | ArithmeticException exception) {
				throw new IllegalArgumentException("realtime observation expiry is invalid", exception);
			}
			if (age.compareTo(freshnessTtl) >= 0 || !expiresAt.isAfter(capturedNow)) {
				throw new IllegalArgumentException("realtime observation is expired");
			}
			if (validUntil == null || expiresAt.isBefore(validUntil)) {
				validUntil = expiresAt;
			}
		}
		if (!observedIdentities.equals(declaredIdentities)) {
			throw new IllegalArgumentException("realtime update identity is mixed");
		}
		if (validUntil == null || !validUntil.isAfter(effectiveInstant)) {
			throw new IllegalArgumentException("realtime observation is invalid for the effective instant");
		}
		return new ValidatedObservation(identity, validUntil);
	}

	private static RaptorRouteBundleRuntimeView requireRouteRuntime(ActiveJourneySnapshot snapshot) {
		if (!(snapshot.runtimeView() instanceof RaptorRouteBundleRuntimeView runtime)) {
			throw new IllegalArgumentException("unsupported Journey realtime runtime view");
		}
		if (!snapshot.routeBundleSha256().equals(runtime.routeBundleSha256())
			|| snapshot.generation() != runtime.generation()) {
			throw new IllegalArgumentException("Journey realtime runtime view does not match snapshot");
		}
		return runtime;
	}

	private static Set<String> parseDeclaredIdentities(String identity) {
		if (identity == null || identity.isBlank() || identity.indexOf('+') >= 0) {
			throw new IllegalArgumentException("realtime updates require a single provider identity");
		}
		if (identity.indexOf('|') < 0) {
			return Set.of(identity);
		}
		String[] parts = identity.split("\\|", -1);
		if (parts.length < 2) {
			throw new IllegalArgumentException("realtime updates require a single provider identity");
		}
		Set<String> parsed = new LinkedHashSet<>(parts.length);
		for (String part : parts) {
			if (part.isBlank() || !parsed.add(part)) {
				throw new IllegalArgumentException("realtime update identity is mixed");
			}
		}
		return Set.copyOf(parsed);
	}

	private static Duration requirePositive(Duration value) {
		Objects.requireNonNull(value, "freshnessTtl");
		if (value.isZero() || value.isNegative()) {
			throw new IllegalArgumentException("freshnessTtl must be positive");
		}
		return value;
	}

	private static void requireNotCancelled(JourneyRequest request) {
		if (request.isCancelled()) {
			throw new IllegalStateException("Journey realtime resolution was cancelled");
		}
	}

	private record ValidatedObservation(String identity, Instant validUntil) {
	}
}
