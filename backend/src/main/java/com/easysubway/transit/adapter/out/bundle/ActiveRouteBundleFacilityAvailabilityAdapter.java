package com.easysubway.transit.adapter.out.bundle;

import com.easysubway.journey.application.FacilityAvailabilityPort;
import com.easysubway.journey.application.FacilityAvailabilityView;
import com.easysubway.journey.bundle.RouteBundleActivationException;
import com.easysubway.journey.bundle.RouteBundleActivationRegistry;
import com.easysubway.journey.bundle.RouteBundleFacilityCatalog;
import com.easysubway.transit.adapter.out.persistence.JdbcFacilityOperationalStatusRepository;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.FacilityOperationalStatus;
import com.easysubway.transit.domain.FacilityStatusSource;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 활성 또는 후보 경로 번들의 시설-전환간선 색인과 실시간 시설 가동 상태 저장소를 결합해 차단 간선을 계산한다.
 *
 * <p>활성 번들 조회는 짧은 TTL({@value #DEFAULT_CACHE_TTL_SECONDS}s) 인메모리 스냅샷 캐시를 두어 경로 탐색
 * 핫패스의 반복 DB 전체 스캔을 없애고, {@link JdbcFacilityOperationalStatusRepository} 쓰기 커밋 시 즉시
 * 무효화한다. 만료된 캐시 상태에서 DB 조회가 실패하면 이전 캐시를 재사용하지 않고 Fail-Closed
 * {@link FacilityAvailabilityView#unavailable()}로 닫는다.
 */
public final class ActiveRouteBundleFacilityAvailabilityAdapter implements FacilityAvailabilityPort {

	// 휴리스틱 상수: 핫패스 DB 조회 절감과 실시간 반영 지연(<=5s)의 균형값.
	static final long DEFAULT_CACHE_TTL_SECONDS = 5L;
	static final Duration DEFAULT_CACHE_TTL = Duration.ofSeconds(DEFAULT_CACHE_TTL_SECONDS);

	private static final Logger log = LoggerFactory.getLogger(ActiveRouteBundleFacilityAvailabilityAdapter.class);

	private final Supplier<Object> runtimeViewSupplier;
	private final String bundleScope;
	private final FacilityOperationalStatusStore statusStore;
	private final Clock clock;
	private final Duration cacheTtl;
	private final AtomicReference<CachedFacilityAvailability> cachedSnapshot = new AtomicReference<>();

	public ActiveRouteBundleFacilityAvailabilityAdapter(
		RouteBundleActivationRegistry registry,
		FacilityOperationalStatusStore statusStore
	) {
		this(registry, statusStore, Clock.systemUTC(), DEFAULT_CACHE_TTL);
	}

	ActiveRouteBundleFacilityAvailabilityAdapter(
		RouteBundleActivationRegistry registry,
		FacilityOperationalStatusStore statusStore,
		Clock clock,
		Duration cacheTtl
	) {
		this(
			() -> Objects.requireNonNull(registry, "registry").activeSnapshot().runtimeView(),
			"Active",
			statusStore,
			clock,
			cacheTtl
		);
	}

	/** 후보(staged) 번들 카나리 검증을 위해 활성 번들과 독립적으로 후보 런타임 뷰를 캐시 없이 조회한다. */
	public static ActiveRouteBundleFacilityAvailabilityAdapter forCandidate(
		RouteBundleActivationRegistry registry,
		FacilityOperationalStatusStore statusStore
	) {
		RouteBundleActivationRegistry requiredRegistry = Objects.requireNonNull(registry, "registry");
		return new ActiveRouteBundleFacilityAvailabilityAdapter(
			() -> requiredRegistry.candidateExecutionSnapshot().runtimeView(),
			"Candidate",
			statusStore,
			Clock.systemUTC(),
			Duration.ZERO
		);
	}

	private ActiveRouteBundleFacilityAvailabilityAdapter(
		Supplier<Object> runtimeViewSupplier,
		String bundleScope,
		FacilityOperationalStatusStore statusStore,
		Clock clock,
		Duration cacheTtl
	) {
		this.runtimeViewSupplier = Objects.requireNonNull(runtimeViewSupplier, "runtimeViewSupplier");
		this.bundleScope = Objects.requireNonNull(bundleScope, "bundleScope");
		this.statusStore = Objects.requireNonNull(statusStore, "statusStore");
		this.clock = Objects.requireNonNull(clock, "clock");
		this.cacheTtl = Objects.requireNonNull(cacheTtl, "cacheTtl");
		if (!cacheTtl.isZero() && statusStore instanceof JdbcFacilityOperationalStatusRepository jdbcRepo) {
			jdbcRepo.registerInvalidationListener(this::invalidateCache);
		}
	}

	/** 쓰기(피드 수집·관리자 확인·제보 승인) 직후 캐시된 가용성 스냅샷을 즉시 폐기한다. */
	public void invalidateCache() {
		cachedSnapshot.set(null);
	}

	@Override
	public FacilityAvailabilityView currentView() {
		Object runtimeView;
		try {
			runtimeView = runtimeViewSupplier.get();
		} catch (RouteBundleActivationException exception) {
			cachedSnapshot.set(null);
			log.warn("{} route bundle unavailable for facility availability lookup: reason={}",
				bundleScope, exception.reason(), exception);
			return FacilityAvailabilityView.unavailable();
		} catch (RuntimeException exception) {
			cachedSnapshot.set(null);
			log.warn("Unexpected failure loading {} route bundle for facility availability lookup",
				bundleScope, exception);
			return FacilityAvailabilityView.unavailable();
		}
		if (!(runtimeView instanceof RouteBundleFacilityCatalog catalog)) {
			cachedSnapshot.set(null);
			log.warn("{} route bundle runtimeView does not implement RouteBundleFacilityCatalog: {}",
				bundleScope, runtimeView == null ? "null" : runtimeView.getClass().getName());
			return FacilityAvailabilityView.unavailable();
		}

		boolean cachingEnabled = !cacheTtl.isZero();
		Instant now = clock.instant();
		long revisionBeforeLoad = currentStoreRevision();
		if (cachingEnabled) {
			CachedFacilityAvailability cached = cachedSnapshot.get();
			if (cached != null && cached.isReusable(runtimeView, revisionBeforeLoad, now, cacheTtl)) {
				return cached.view();
			}
		}

		Optional<Instant> observed;
		List<FacilityOperationalStatus> statuses;
		try {
			observed = statusStore.lastSuccessfulCollectionAt(
				FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED);
			statuses = loadCandidateStatuses();
		} catch (RuntimeException exception) {
			cachedSnapshot.set(null);
			log.warn("Failed to query facility operational statuses — returning unavailable facility view", exception);
			return FacilityAvailabilityView.unavailable();
		}
		if (statuses == null) {
			cachedSnapshot.set(null);
			log.warn("FacilityOperationalStatusStore returned null status list — returning unavailable facility view");
			return FacilityAvailabilityView.unavailable();
		}

		FacilityAvailabilityView view = buildView(catalog, observed, statuses, now);
		if (cachingEnabled && currentStoreRevision() == revisionBeforeLoad) {
			cachedSnapshot.set(new CachedFacilityAvailability(runtimeView, revisionBeforeLoad, now, view));
		}
		return view;
	}

	private List<FacilityOperationalStatus> loadCandidateStatuses() {
		if (statusStore instanceof JdbcFacilityOperationalStatusRepository jdbcRepo) {
			return jdbcRepo.loadOutOfServiceStatuses();
		}
		return statusStore.loadStatuses();
	}

	private long currentStoreRevision() {
		if (statusStore instanceof JdbcFacilityOperationalStatusRepository jdbcRepo) {
			return jdbcRepo.mutationRevision();
		}
		return 0L;
	}

	private static FacilityAvailabilityView buildView(
		RouteBundleFacilityCatalog catalog,
		Optional<Instant> observed,
		List<FacilityOperationalStatus> statuses,
		Instant now
	) {
		Set<String> blockedEdgeIds = new LinkedHashSet<>();
		Set<String> internalBlockedEdgeIds = new LinkedHashSet<>();
		Set<String> outOfServiceFacilityIds = new LinkedHashSet<>();
		Set<String> internalOutOfServiceFacilityIds = new LinkedHashSet<>();
		for (FacilityOperationalStatus status : statuses) {
			if (status.status() != FacilityOperationalState.OUT_OF_SERVICE || status.isExpiredAt(now)) {
				continue;
			}
			boolean adminVerified = status.source() == FacilityStatusSource.ADMIN_VERIFIED;
			if (observed.isPresent()) {
				outOfServiceFacilityIds.add(status.facilityId());
			}
			if (adminVerified) {
				internalOutOfServiceFacilityIds.add(status.facilityId());
			}
			Set<String> edgeIds = catalog.transitionEdgeIdsForFacility(status.facilityId());
			if (!edgeIds.isEmpty()) {
				if (observed.isPresent()) {
					blockedEdgeIds.addAll(edgeIds);
				}
				if (adminVerified) {
					internalBlockedEdgeIds.addAll(edgeIds);
				}
			}
		}
		if (observed.isEmpty()) {
			log.warn(
				"Missing successful collection heartbeat for feed={} — external feed unavailable (internalBlocked={}, internalOutOfService={})",
				FacilityOperationalStatusStore.SEOUL_METRO_ELEVATOR_FEED,
				internalBlockedEdgeIds.size(),
				internalOutOfServiceFacilityIds.size());
			return internalBlockedEdgeIds.isEmpty() && internalOutOfServiceFacilityIds.isEmpty()
				? FacilityAvailabilityView.unavailable()
				: FacilityAvailabilityView.unavailable(
					Set.copyOf(internalBlockedEdgeIds), Set.copyOf(internalOutOfServiceFacilityIds));
		}
		Instant heartbeatAt = observed.get();
		if (blockedEdgeIds.isEmpty() && internalBlockedEdgeIds.isEmpty()
			&& outOfServiceFacilityIds.isEmpty() && internalOutOfServiceFacilityIds.isEmpty()) {
			return FacilityAvailabilityView.empty(heartbeatAt);
		}
		return FacilityAvailabilityView.of(
			heartbeatAt,
			Set.copyOf(blockedEdgeIds),
			Set.copyOf(internalBlockedEdgeIds),
			Set.copyOf(outOfServiceFacilityIds),
			Set.copyOf(internalOutOfServiceFacilityIds));
	}

	record CachedFacilityAvailability(
		Object runtimeView,
		long storeRevision,
		Instant loadedAt,
		FacilityAvailabilityView view
	) {
		boolean isReusable(Object currentRuntimeView, long currentRevision, Instant now, Duration ttl) {
			if (runtimeView != currentRuntimeView || storeRevision != currentRevision) {
				return false;
			}
			Duration age = Duration.between(loadedAt, now);
			return !age.isNegative() && age.compareTo(ttl) <= 0;
		}
	}
}
