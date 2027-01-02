package com.easysubway.realtime.application;

import com.easysubway.realtime.application.port.out.RealtimeArrivalArchivePort;
import com.easysubway.realtime.application.port.out.RealtimeMappingPort;
import com.easysubway.realtime.domain.RealtimeArrival;
import com.easysubway.realtime.domain.RealtimeArrivalObservation;
import com.easysubway.realtime.domain.RealtimeMapping;
import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.RealtimeTrainPosition;
import com.easysubway.realtime.domain.RealtimeTripMapping;
import com.google.common.cache.CacheBuilder;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import java.text.ParsePosition;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoField;
import java.time.temporal.TemporalAccessor;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

@Service
public class RealtimeGatewayService {
	private static final Logger log = LoggerFactory.getLogger(RealtimeGatewayService.class);

	private static final Duration CACHE_TTL = Duration.ofSeconds(20);
	private static final Duration PROVIDER_FRESHNESS_TTL = Duration.ofSeconds(90);
	private static final Duration ARRIVAL_ARCHIVE_RETENTION = Duration.ofDays(30);
	private static final Duration QUOTA_CIRCUIT_OPEN = Duration.ofSeconds(60);
	// 휴리스틱 상수: 연속 timeout/5xx 실패 시 원천 연쇄 지연을 차단하는 서킷 임계값과 개방 쿨다운.
	static final int FAILURE_CIRCUIT_THRESHOLD = 5;
	static final Duration FAILURE_CIRCUIT_OPEN = Duration.ofSeconds(30);
	// 서울 TOPIS 기본 일일 한도(1,000회) 중 노선도 열차 위치가 도착 조회 쿼터를 고갈시키지 않도록
	// KST 일일 공유 호출이 이 상한에 도달하면 열차 위치만 먼저 차단하고 역 도착용 쿼터를 보존한다.
	static final int DEFAULT_TRAIN_POSITION_DAILY_BUDGET = 500;
	private static final int MAX_CACHE_ENTRIES = 4096;
	private static final int MAX_LAST_SERVED_POSITIONS = 5000;
	private static final ZoneId PROVIDER_ZONE = ZoneId.of("Asia/Seoul");
	private static final String PROVIDER_ID = "seoul-topis";
	private static final Set<String> PUBLIC_UNAVAILABLE_CAUSE_ALLOWLIST = Set.of(
		"EMPTY_PROVIDER_RESULT",
		"PROVIDER_ERROR",
		"PROVIDER_QUOTA_EXCEEDED",
		"PROVIDER_RATE_LIMITED",
		"PROVIDER_TIMEOUT",
		"PROVIDER_UNAVAILABLE"
	);

	private final RealtimeProvider provider;
	private final RealtimeMappingPort mappingPort;
	private final RealtimeArrivalArchivePort arrivalArchivePort;
	private final Clock clock;
	private final RealtimeProviderControl providerControl;
	private final Executor archiveExecutor;
	private final ProviderMetrics providerMetrics = new ProviderMetrics();
	private final Map<ArrivalCacheKey, CachedArrival> arrivalCache = CacheBuilder.newBuilder()
		.maximumSize(MAX_CACHE_ENTRIES)
		.<ArrivalCacheKey, CachedArrival>build()
		.asMap();
	private final Map<String, CachedRawStationArrivals> rawStationArrivalCache = CacheBuilder.newBuilder()
		.maximumSize(MAX_CACHE_ENTRIES)
		.<String, CachedRawStationArrivals>build()
		.asMap();
	private final Map<TrainPositionCacheKey, CachedTrainPosition> trainPositionCache = CacheBuilder.newBuilder()
		.maximumSize(MAX_CACHE_ENTRIES)
		.<TrainPositionCacheKey, CachedTrainPosition>build()
		.asMap();
	private final Map<String, CompletableFuture<RawArrivalFetchOutcome>> rawStationArrivalRequests = new ConcurrentHashMap<>();
	private final Map<TrainPositionCacheKey, CompletableFuture<RealtimeTrainPositionResult>> trainPositionRequests = new ConcurrentHashMap<>();
	private final Map<String, Instant> lastServedPositionAt = new ConcurrentHashMap<>();
	private final int trainPositionDailyBudget;
	private final Object dailyQuotaLock = new Object();
	private LocalDate dailyQuotaDate;
	private int dailyProviderCalls;
	private final Counter outOfOrderPositionDropCounter;
	private final Counter futureTimestampRejectedCounter;
	private final Counter providerCallsCounter;
	private final Timer providerLatencyTimer;
	private final Counter freshResultsCounter;
	private final Counter unavailableResultsCounter;
	private final Counter unsupportedResultsCounter;
	private volatile Instant quotaCircuitOpenUntil;
	private volatile Instant failureCircuitOpenUntil;
	private final AtomicInteger consecutiveFailures = new AtomicInteger();
	private final AtomicBoolean halfOpenProbeInFlight = new AtomicBoolean();

	@Autowired
	public RealtimeGatewayService(
		RealtimeProvider provider,
		RealtimeMappingPort mappingPort,
		RealtimeProviderControl providerControl,
		RealtimeArrivalArchivePort arrivalArchivePort,
		@Qualifier("realtimeArchiveExecutor") Executor archiveExecutor,
		MeterRegistry meterRegistry
	) {
		this(
			provider,
			Clock.systemUTC(),
			mappingPort,
			providerControl,
			arrivalArchivePort,
			archiveExecutor,
			meterRegistry
		);
	}

	RealtimeGatewayService(
		RealtimeProvider provider,
		Clock clock,
		RealtimeMappingPort mappingPort,
		RealtimeProviderControl providerControl,
		RealtimeArrivalArchivePort arrivalArchivePort,
		Executor archiveExecutor,
		MeterRegistry meterRegistry
	) {
		this(
			provider,
			clock,
			mappingPort,
			providerControl,
			arrivalArchivePort,
			archiveExecutor,
			meterRegistry,
			DEFAULT_TRAIN_POSITION_DAILY_BUDGET
		);
	}

	RealtimeGatewayService(
		RealtimeProvider provider,
		Clock clock,
		RealtimeMappingPort mappingPort,
		RealtimeProviderControl providerControl,
		RealtimeArrivalArchivePort arrivalArchivePort,
		Executor archiveExecutor,
		MeterRegistry meterRegistry,
		int trainPositionDailyBudget
	) {
		this.trainPositionDailyBudget = Math.max(1, trainPositionDailyBudget);
		this.outOfOrderPositionDropCounter = Counter.builder("easysubway.realtime.positions.out_of_order.dropped")
			.description("Train positions dropped because they are older than a position already served")
			.register(Objects.requireNonNull(meterRegistry, "meterRegistry must not be null"));
		this.futureTimestampRejectedCounter = Counter.builder("easysubway.realtime.provider.future_timestamp.rejected")
			.description("Realtime provider responses rejected because provider timestamps are ahead of gateway clock")
			.register(meterRegistry);
		this.providerCallsCounter = Counter.builder("easysubway.realtime.provider.calls")
			.description("Total upstream realtime provider calls")
			.tag("provider", PROVIDER_ID)
			.register(meterRegistry);
		this.providerLatencyTimer = Timer.builder("easysubway.realtime.provider.latency")
			.description("Upstream realtime provider call latency")
			.tag("provider", PROVIDER_ID)
			.register(meterRegistry);
		this.freshResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "fresh")
			.register(meterRegistry);
		this.unavailableResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "unavailable")
			.register(meterRegistry);
		this.unsupportedResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "unsupported")
			.register(meterRegistry);
		Gauge.builder("easysubway.realtime.provider.circuit.open", this, service -> service.isAnyCircuitOpen() ? 1.0 : 0.0)
			.description("Whether the realtime provider circuit breaker is currently open (1=open, 0=closed)")
			.tag("provider", PROVIDER_ID)
			.register(meterRegistry);
		this.provider = provider;
		this.clock = clock;
		this.mappingPort = mappingPort;
		this.providerControl = providerControl;
		this.arrivalArchivePort = arrivalArchivePort;
		this.archiveExecutor = Objects.requireNonNull(archiveExecutor, "archiveExecutor must not be null");
	}

	public RealtimeArrivalResult arrivals(RealtimeQuery query) {
		NormalizedRealtimeQuery normalizedQuery = normalizeArrivalQuery(query);
		if (normalizedQuery.rejected()) {
			return recordArrivalResult(RealtimeArrivalResult.unsupported(
				normalizedQuery.fallbackCode(),
				"이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요."
			));
		}
		if (!providerControl.providerEnabled(PROVIDER_ID)) {
			return recordArrivalResult(RealtimeArrivalResult.unsupported(
				"PROVIDER_DISABLED",
				"실시간 정보를 일시적으로 제공하지 않습니다. 잠시 후 다시 시도해 주세요."
			));
		}
		ArrivalCacheKey cacheKey = new ArrivalCacheKey(
			normalizedQuery.query().providerLineId(),
			normalizedQuery.query().stationId(),
			normalizedQuery.query().stationQueryName(),
			normalizedQuery.cacheVersion()
		);
		Instant now = clock.instant();
		CachedArrival cached = arrivalCache.get(cacheKey);
		if (cached != null
			&& canReuseCache(arrivalCache, cacheKey, cached, cached.providerFetchedAt(), cached.oldestProviderReceivedAt(), now)) {
			return recordArrivalResult(adjustCachedArrivalResult(cached, now));
		}
		String stationQueryName = normalizedQuery.query().stationQueryName();
		CachedRawStationArrivals rawCached = usableRawStationArrivals(
			stationQueryName,
			normalizedQuery.query().providerLineId(),
			now
		);
		if (rawCached != null) {
			return recordArrivalResult(processRawArrivals(
				rawCached.arrivals(),
				rawCached.fetchedAt(),
				now,
				normalizedQuery,
				cacheKey
			));
		}
		CircuitPermit permit = acquireCircuitPermit(now);
		if (permit == CircuitPermit.REJECTED_QUOTA) {
			return recordArrivalResult(RealtimeArrivalResult.unavailable("PROVIDER_QUOTA_EXCEEDED"));
		}
		if (permit == CircuitPermit.REJECTED_FAILURE) {
			return recordArrivalResult(RealtimeArrivalResult.unavailable("PROVIDER_UNAVAILABLE"));
		}
		boolean halfOpenProbe = permit == CircuitPermit.HALF_OPEN_PROBE;
		CompletableFuture<RawArrivalFetchOutcome> request = new CompletableFuture<>();
		CompletableFuture<RawArrivalFetchOutcome> existing = rawStationArrivalRequests.putIfAbsent(stationQueryName, request);
		if (existing != null) {
			releaseHalfOpenProbe(halfOpenProbe);
			RawArrivalFetchOutcome outcome = joinRawArrivalFetch(existing);
			return recordArrivalResult(finishArrivalOutcome(outcome, normalizedQuery, cacheKey));
		}
		try {
			RawArrivalFetchOutcome outcome = fetchRawStationArrivals(normalizedQuery.query(), stationQueryName, halfOpenProbe);
			request.complete(outcome);
			return recordArrivalResult(finishArrivalOutcome(outcome, normalizedQuery, cacheKey));
		} catch (RuntimeException exception) {
			releaseHalfOpenProbe(halfOpenProbe);
			request.completeExceptionally(exception);
			throw exception;
		} finally {
			rawStationArrivalRequests.remove(stationQueryName, request);
		}
	}

	private RawArrivalFetchOutcome fetchRawStationArrivals(
		RealtimeQuery providerQuery,
		String stationQueryName,
		boolean halfOpenProbe
	) {
		Instant providerCallStartedAt = clock.instant();
		recordDailyProviderCall(providerCallStartedAt);
		try {
			List<RealtimeArrival> arrivals = provider.arrivals(providerQuery);
			recordCircuitSuccess(halfOpenProbe);
			if (arrivals.isEmpty()) {
				providerMetrics.recordEmptyResult();
				return RawArrivalFetchOutcome.unavailable("EMPTY_PROVIDER_RESULT");
			}
			Instant receivedAt = clock.instant();
			List<RealtimeArrival> immutableArrivals = List.copyOf(arrivals);
			if (hasAnyFreshArrival(immutableArrivals, receivedAt)) {
				rawStationArrivalCache.put(stationQueryName, new CachedRawStationArrivals(immutableArrivals, receivedAt));
			}
			return RawArrivalFetchOutcome.fetched(immutableArrivals, receivedAt);
		} catch (RealtimeProviderException exception) {
			String providerCause = exception.providerCause();
			String publicUnavailableCause = publicUnavailableCause(providerCause);
			providerMetrics.recordProviderException(publicUnavailableCause);
			providerMetrics.recordProviderCause(providerCause);
			if ("PROVIDER_REQUEST_REJECTED".equals(providerCause)) {
				log.error("TOPIS request rejected: code={} capability={}", providerCause, "arrivals");
			} else if ("PROVIDER_QUOTA_EXCEEDED".equals(providerCause)) {
				log.warn(
					"TOPIS provider quota exceeded: capability={}, circuitOpenSeconds={}",
					"arrivals",
					QUOTA_CIRCUIT_OPEN.toSeconds()
				);
			}
			recordCircuitFailure(providerCause, halfOpenProbe);
			return RawArrivalFetchOutcome.unavailable(publicUnavailableCause);
		} finally {
			recordProviderCallMetrics(Duration.between(providerCallStartedAt, clock.instant()));
		}
	}

	private RealtimeArrivalResult finishArrivalOutcome(
		RawArrivalFetchOutcome outcome,
		NormalizedRealtimeQuery normalizedQuery,
		ArrivalCacheKey cacheKey
	) {
		if (outcome.unavailableCause() != null) {
			return RealtimeArrivalResult.unavailable(outcome.unavailableCause());
		}
		return processRawArrivals(
			outcome.arrivals(),
			outcome.fetchedAt(),
			outcome.fetchedAt(),
			normalizedQuery,
			cacheKey
		);
	}

	private RealtimeArrivalResult processRawArrivals(
		List<RealtimeArrival> rawArrivals,
		Instant providerFetchedAt,
		Instant receivedAt,
		NormalizedRealtimeQuery normalizedQuery,
		ArrivalCacheKey cacheKey
	) {
		ProcessedArrivals processed = freshArrivals(rawArrivals, receivedAt, normalizedQuery);
		if (processed.arrivals().isEmpty()) {
			if (processed.futureItemCount() > 0) {
				recordFutureTimestampRejection(
					"arrivals",
					normalizedQuery.query().providerLineId(),
					processed.matchedLineItemCount(),
					processed.futureItemCount(),
					processed.maxFutureSkewSeconds()
				);
			} else if (processed.sawStaleMatchedLineItem()) {
				providerMetrics.recordStaleResult();
			}
			return RealtimeArrivalResult.unavailable("PROVIDER_ERROR");
		}
		RealtimeArrivalResult result = RealtimeArrivalResult.fresh(
			receivedAt.toString(),
			processed.arrivals()
		);
		CachedArrival previous = arrivalCache.put(
			cacheKey,
			new CachedArrival(result, receivedAt, providerFetchedAt, processed.oldestProviderReceivedAt())
		);
		boolean duplicateProviderFetch = Optional.ofNullable(previous)
			.map(CachedArrival::providerFetchedAt)
			.filter(providerFetchedAt::equals)
			.isPresent();
		if (!duplicateProviderFetch) {
			dispatchArchiveArrivals(processed.observations());
		}
		return result;
	}

	private CachedRawStationArrivals usableRawStationArrivals(
		String stationQueryName,
		String providerLineId,
		Instant now
	) {
		CachedRawStationArrivals rawCached = rawStationArrivalCache.get(stationQueryName);
		if (rawCached == null) {
			return null;
		}
		Duration cacheAge = Duration.between(rawCached.fetchedAt(), now);
		if (cacheAge.isNegative() || cacheAge.compareTo(CACHE_TTL) > 0) {
			rawStationArrivalCache.remove(stationQueryName, rawCached);
			return null;
		}
		for (RealtimeArrival arrival : rawCached.arrivals()) {
			if (!providerLineId.equals(arrival.lineId())) {
				continue;
			}
			Instant providerReceivedAt = parseProviderReceivedAt(arrival.providerReceivedAt());
			if (providerReceivedAt != null) {
				Duration age = Duration.between(providerReceivedAt, now);
				if (age.isNegative() || age.compareTo(PROVIDER_FRESHNESS_TTL) > 0) {
					return null;
				}
			}
		}
		return rawCached;
	}

	private static boolean hasAnyFreshArrival(List<RealtimeArrival> arrivals, Instant receivedAt) {
		for (RealtimeArrival arrival : arrivals) {
			Instant providerReceivedAt = parseProviderReceivedAt(arrival.providerReceivedAt());
			if (providerReceivedAt == null) {
				continue;
			}
			Duration age = Duration.between(providerReceivedAt, receivedAt);
			if (!age.isNegative() && age.compareTo(PROVIDER_FRESHNESS_TTL) <= 0) {
				return true;
			}
		}
		return false;
	}

	public RealtimeTrainPositionResult trainPositions(RealtimeQuery query) {
		NormalizedRealtimeQuery normalizedQuery = normalizeTrainPositionQuery(query);
		if (normalizedQuery.rejected()) {
			return recordTrainPositionResult(RealtimeTrainPositionResult.unsupported(
				normalizedQuery.fallbackCode(),
				"이 노선은 실시간 열차 위치를 지원하지 않습니다."
			));
		}
		if (!providerControl.providerEnabled(PROVIDER_ID)) {
			return recordTrainPositionResult(RealtimeTrainPositionResult.unsupported(
				"PROVIDER_DISABLED",
				"실시간 정보를 일시적으로 제공하지 않습니다. 잠시 후 다시 시도해 주세요."
			));
		}
		TrainPositionCacheKey cacheKey = new TrainPositionCacheKey(
			normalizedQuery.query().providerLineId(),
			normalizedQuery.query().lineName(),
			normalizedQuery.cacheVersion()
		);
		Instant now = clock.instant();
		CachedTrainPosition cached = trainPositionCache.get(cacheKey);
		if (cached != null
			&& canReuseCache(trainPositionCache, cacheKey, cached, cached.cachedAt(), cached.oldestProviderReceivedAt(), now)) {
			return recordTrainPositionResult(cached.result());
		}
		CircuitPermit permit = acquireCircuitPermit(now);
		if (permit == CircuitPermit.REJECTED_QUOTA) {
			return recordTrainPositionResult(RealtimeTrainPositionResult.unavailable("PROVIDER_QUOTA_EXCEEDED"));
		}
		if (permit == CircuitPermit.REJECTED_FAILURE) {
			return recordTrainPositionResult(RealtimeTrainPositionResult.unavailable("PROVIDER_UNAVAILABLE"));
		}
		boolean halfOpenProbe = permit == CircuitPermit.HALF_OPEN_PROBE;
		if (isTrainPositionDailyBudgetExhausted(now)) {
			releaseHalfOpenProbe(halfOpenProbe);
			return recordTrainPositionResult(RealtimeTrainPositionResult.unavailable("PROVIDER_QUOTA_EXCEEDED"));
		}
		CompletableFuture<RealtimeTrainPositionResult> request = new CompletableFuture<>();
		CompletableFuture<RealtimeTrainPositionResult> existing = trainPositionRequests.putIfAbsent(cacheKey, request);
		if (existing != null) {
			releaseHalfOpenProbe(halfOpenProbe);
			return recordTrainPositionResult(joinTrainPosition(existing));
		}
		try {
			RealtimeTrainPositionResult result = fetchTrainPositions(normalizedQuery.query(), cacheKey, halfOpenProbe);
			request.complete(result);
			return recordTrainPositionResult(result);
		} catch (RuntimeException exception) {
			releaseHalfOpenProbe(halfOpenProbe);
			request.completeExceptionally(exception);
			throw exception;
		} finally {
			trainPositionRequests.remove(cacheKey, request);
		}
	}

	private RealtimeTrainPositionResult fetchTrainPositions(
		RealtimeQuery normalizedQuery,
		TrainPositionCacheKey cacheKey,
		boolean halfOpenProbe
	) {
		Instant providerCallStartedAt = clock.instant();
		recordDailyProviderCall(providerCallStartedAt);
		try {
			List<RealtimeTrainPosition> trainPositions = provider.trainPositions(normalizedQuery);
			recordCircuitSuccess(halfOpenProbe);
			if (trainPositions.isEmpty()) {
				providerMetrics.recordEmptyResult();
				return RealtimeTrainPositionResult.unavailable("EMPTY_PROVIDER_RESULT");
			}
			Instant receivedAt = clock.instant();
			ProcessedTrainPositions processedPositions = freshTrainPositions(trainPositions, receivedAt);
			OrderedTrainPositions ordered = orderedTrainPositions(processedPositions.positions(), receivedAt);
			if (ordered.positions().isEmpty()) {
				if (processedPositions.futureItemCount() > 0) {
					recordFutureTimestampRejection(
						"trainPositions",
						normalizedQuery.providerLineId(),
						processedPositions.matchedItemCount(),
						processedPositions.futureItemCount(),
						processedPositions.maxFutureSkewSeconds()
					);
				} else if (processedPositions.sawStaleItem()) {
					providerMetrics.recordStaleResult();
				}
				return RealtimeTrainPositionResult.unavailable("PROVIDER_ERROR");
			}
			RealtimeTrainPositionResult result = RealtimeTrainPositionResult.fresh(
				receivedAt.toString(),
				ordered.positions()
			);
			trainPositionCache.put(
				cacheKey,
				new CachedTrainPosition(result, receivedAt, ordered.oldestProviderReceivedAt())
			);
			return result;
		} catch (RealtimeProviderException exception) {
			String providerCause = exception.providerCause();
			String publicUnavailableCause = publicUnavailableCause(providerCause);
			providerMetrics.recordProviderException(publicUnavailableCause);
			providerMetrics.recordProviderCause(providerCause);
			if ("PROVIDER_REQUEST_REJECTED".equals(providerCause)) {
				log.error("TOPIS request rejected: code={} capability={}", providerCause, "trainPositions");
			} else if ("PROVIDER_QUOTA_EXCEEDED".equals(providerCause)) {
				log.warn(
					"TOPIS provider quota exceeded: capability={}, circuitOpenSeconds={}",
					"trainPositions",
					QUOTA_CIRCUIT_OPEN.toSeconds()
				);
			}
			recordCircuitFailure(providerCause, halfOpenProbe);
			return RealtimeTrainPositionResult.unavailable(publicUnavailableCause);
		} finally {
			recordProviderCallMetrics(Duration.between(providerCallStartedAt, clock.instant()));
		}
	}

	public RealtimeProviderHealthSnapshot providerHealthSnapshot() {
		RealtimeProviderControl.RealtimeProviderSwitchState switchState = providerControl.switchState(PROVIDER_ID);
		return providerMetrics.snapshot(
			PROVIDER_ID,
			switchState.enabled(),
			switchState.disabledReason()
		);
	}

	private RealtimeArrivalResult recordArrivalResult(RealtimeArrivalResult result) {
		recordResultMetrics(result.status());
		return result;
	}

	private RealtimeTrainPositionResult recordTrainPositionResult(RealtimeTrainPositionResult result) {
		recordResultMetrics(result.status());
		return result;
	}

	private void recordProviderCallMetrics(Duration latency) {
		Duration nonNegative = Duration.ofNanos(Math.max(0L, latency.toNanos()));
		providerMetrics.recordProviderCall(nonNegative);
		providerCallsCounter.increment();
		providerLatencyTimer.record(nonNegative);
	}

	private void recordResultMetrics(RealtimeStatus status) {
		providerMetrics.recordResult(status);
		if (status == RealtimeStatus.FRESH) {
			freshResultsCounter.increment();
		} else if (status == RealtimeStatus.UNAVAILABLE) {
			unavailableResultsCounter.increment();
		} else {
			unsupportedResultsCounter.increment();
		}
	}

	private void recordFutureTimestampRejection(
		String capability,
		String providerLineId,
		int matchedItemCount,
		int futureItemCount,
		long maxFutureSkewSeconds
	) {
		providerMetrics.recordFutureTimestampRejected();
		futureTimestampRejectedCounter.increment();
		log.warn(
			"TOPIS realtime response rejected for future provider timestamp. capability={}, providerLineId={}, matchedItemCount={}, futureItemCount={}, maxFutureSkewSeconds={}",
			capability,
			providerLineId,
			matchedItemCount,
			futureItemCount,
			maxFutureSkewSeconds
		);
	}

	private ProcessedArrivals freshArrivals(
		List<RealtimeArrival> arrivals,
		Instant receivedAt,
		NormalizedRealtimeQuery normalizedQuery
	) {
		List<TimestampedArrival> candidates = new ArrayList<>();
		boolean sawStaleMatchedLineItem = false;
		int matchedLineItemCount = 0;
		int futureItemCount = 0;
		long maxFutureSkewSeconds = 0;
		for (RealtimeArrival arrival : arrivals) {
			// TOPIS 도착은 역 단위라 환승역 응답에 다른 노선 열차도 섞인다. arrival.lineId()는 원천 subwayId이고
			// normalized query의 providerLineId는 mapping의 provider_line_id(같은 TOPIS subwayId)다.
			// 조회 노선이 아닌 열차는 조회 노선의 trip mapping·결과·archive로 귀속하지 않는다.
			if (!normalizedQuery.query().providerLineId().equals(arrival.lineId())) {
				continue;
			}
			matchedLineItemCount++;
			Instant providerReceivedAt = parseProviderReceivedAt(arrival.providerReceivedAt());
			if (providerReceivedAt == null) {
				continue;
			}
			Duration age = Duration.between(providerReceivedAt, receivedAt);
			if (age.isNegative()) {
				futureItemCount++;
				maxFutureSkewSeconds = Math.max(maxFutureSkewSeconds, age.negated().toSeconds());
				continue;
			}
			if (age.compareTo(PROVIDER_FRESHNESS_TTL) > 0) {
				sawStaleMatchedLineItem = true;
				continue;
			}
			candidates.add(new TimestampedArrival(arrival, providerReceivedAt));
		}
		if (futureItemCount > 0) {
			// 같은 노선 응답에 미래 시각이 섞이면 해당 노선 원천 시계가 앞으로 어긋난 상태다.
			// 창 안으로 흘러든 오래된 행을 FRESH로 승격하지 않도록 조회 노선 배치 전체를 Fail-Closed로 닫는다.
			return new ProcessedArrivals(
				List.of(),
				List.of(),
				null,
				false,
				matchedLineItemCount,
				futureItemCount,
				maxFutureSkewSeconds
			);
		}
		List<RealtimeArrival> freshArrivals = new ArrayList<>(candidates.size());
		List<RealtimeArrivalObservation> observations = new ArrayList<>(candidates.size());
		Instant oldestProviderReceivedAt = null;
		for (TimestampedArrival candidate : candidates) {
			RealtimeArrival arrival = candidate.arrival();
			Instant providerReceivedAt = candidate.providerReceivedAt();
			if (oldestProviderReceivedAt == null || providerReceivedAt.isBefore(oldestProviderReceivedAt)) {
				oldestProviderReceivedAt = providerReceivedAt;
			}
			// provider 로컬(예: TOPIS KST "yyyy-MM-dd HH:mm:ss") timestamp를 경계에서 ISO(Instant)로
			// 정규화해 하류 소비처(route resolver의 Instant.parse)가 파싱 가능하게 한다. 원문 포맷 누출 차단.
			RealtimeArrival normalized = arrival.withProviderReceivedAt(providerReceivedAt.toString());
			RealtimeArrival adjusted = adjustArrivalEta(normalized, providerReceivedAt, receivedAt);
			RealtimeArrival canonical = canonicalizeArrival(adjusted, normalizedQuery.query());
			freshArrivals.add(canonical);
			try {
				observations.add(new RealtimeArrivalObservation(
					PROVIDER_ID,
					normalizedQuery.query().stationId(),
					normalizedQuery.query().lineId(),
					normalizedQuery.query().providerLineId(),
					normalizedQuery.providerStationId(),
					arrival.trainNo(),
					providerReceivedAt,
					receivedAt,
					arrival.etaSeconds(),
					canonical.etaSeconds(),
					arrival.rawDirection(),
					arrival.rawDestination(),
					receivedAt.plus(ARRIVAL_ARCHIVE_RETENTION)
				));
			} catch (RuntimeException exception) {
				providerMetrics.recordArchiveFailure();
				log.warn(
					"Realtime arrival observation rejected. providerId={}, stationId={}",
					PROVIDER_ID,
					normalizedQuery.query().stationId(),
					exception
				);
			}
		}
		return new ProcessedArrivals(
			List.copyOf(freshArrivals),
			List.copyOf(observations),
			oldestProviderReceivedAt,
			sawStaleMatchedLineItem,
			matchedLineItemCount,
			0,
			0
		);
	}

	private void archiveArrivals(List<RealtimeArrivalObservation> observations) {
		if (observations.isEmpty()) {
			return;
		}
		try {
			arrivalArchivePort.saveAll(observations);
		} catch (RuntimeException exception) {
			providerMetrics.recordArchiveFailure();
			log.warn(
				"Realtime arrival archive failed. providerId={}, observationCount={}",
				PROVIDER_ID,
				observations.size(),
				exception
			);
		}
	}

	private void dispatchArchiveArrivals(List<RealtimeArrivalObservation> observations) {
		if (observations.isEmpty()) {
			return;
		}
		try {
			archiveExecutor.execute(() -> archiveArrivals(observations));
		} catch (RuntimeException exception) {
			providerMetrics.recordArchiveFailure();
			log.warn(
				"Realtime arrival archive dispatch failed. providerId={}, observationCount={}",
				PROVIDER_ID,
				observations.size(),
				exception
			);
		}
	}

	private ProcessedTrainPositions freshTrainPositions(
		List<RealtimeTrainPosition> trainPositions,
		Instant receivedAt
	) {
		List<TimestampedTrainPosition> freshTrainPositions = new ArrayList<>(trainPositions.size());
		boolean sawStaleItem = false;
		int futureItemCount = 0;
		long maxFutureSkewSeconds = 0;
		for (RealtimeTrainPosition trainPosition : trainPositions) {
			Instant providerReceivedAt = parseProviderReceivedAt(trainPosition.providerReceivedAt());
			if (providerReceivedAt == null) {
				continue;
			}
			Duration age = Duration.between(providerReceivedAt, receivedAt);
			if (age.isNegative()) {
				futureItemCount++;
				maxFutureSkewSeconds = Math.max(maxFutureSkewSeconds, age.negated().toSeconds());
				continue;
			}
			if (age.compareTo(PROVIDER_FRESHNESS_TTL) > 0) {
				sawStaleItem = true;
				continue;
			}
			freshTrainPositions.add(new TimestampedTrainPosition(
				trainPosition.withProviderReceivedAt(providerReceivedAt.toString()),
				providerReceivedAt
			));
		}
		if (futureItemCount > 0) {
			return new ProcessedTrainPositions(
				List.of(),
				false,
				trainPositions.size(),
				futureItemCount,
				maxFutureSkewSeconds
			);
		}
		return new ProcessedTrainPositions(
			List.copyOf(freshTrainPositions),
			sawStaleItem,
			trainPositions.size(),
			0,
			0
		);
	}

	private OrderedTrainPositions orderedTrainPositions(
		List<TimestampedTrainPosition> trainPositions,
		Instant receivedAt
	) {
		if (trainPositions.isEmpty()) {
			return new OrderedTrainPositions(List.of(), null);
		}
		Map<String, TimestampedTrainPosition> deduplicated = LinkedHashMap.newLinkedHashMap(trainPositions.size());
		for (TimestampedTrainPosition item : trainPositions) {
			String key = trainPositionKey(item.position());
			TimestampedTrainPosition existing = deduplicated.get(key);
			if (existing == null || item.providerReceivedAt().isAfter(existing.providerReceivedAt())) {
				deduplicated.put(key, item);
			}
		}

		List<RealtimeTrainPosition> kept = new ArrayList<>(deduplicated.size());
		Instant oldestProviderReceivedAt = null;
		for (Map.Entry<String, TimestampedTrainPosition> entry : deduplicated.entrySet()) {
			String key = entry.getKey();
			TimestampedTrainPosition item = entry.getValue();
			Instant parsed = item.providerReceivedAt();
			boolean[] dropped = {false};
			lastServedPositionAt.compute(key, (ignored, lastServed) -> {
				if (lastServed != null && parsed.isBefore(lastServed)) {
					dropped[0] = true;
					return lastServed;
				}
				return (lastServed == null || parsed.isAfter(lastServed)) ? parsed : lastServed;
			});
			if (dropped[0]) {
				providerMetrics.recordOutOfOrderDrop();
				outOfOrderPositionDropCounter.increment();
				continue;
			}
			if (oldestProviderReceivedAt == null || parsed.isBefore(oldestProviderReceivedAt)) {
				oldestProviderReceivedAt = parsed;
			}
			kept.add(item.position());
		}

		cleanExpiredLastServedPositions(receivedAt);
		return new OrderedTrainPositions(List.copyOf(kept), oldestProviderReceivedAt);
	}

	private String trainPositionKey(RealtimeTrainPosition position) {
		String lineId = position.lineId() == null ? "" : position.lineId();
		String trainNo = position.trainNo() == null ? "" : position.trainNo();
		String direction = position.direction() == null ? "" : position.direction();
		return lineId + "|" + trainNo + "|" + direction;
	}

	private void cleanExpiredLastServedPositions(Instant now) {
		if (lastServedPositionAt.size() <= MAX_LAST_SERVED_POSITIONS) {
			return;
		}
		Instant cutoff = now.minus(PROVIDER_FRESHNESS_TTL.multipliedBy(2));
		lastServedPositionAt.entrySet().removeIf(entry -> entry.getValue().isBefore(cutoff));
		if (lastServedPositionAt.size() > MAX_LAST_SERVED_POSITIONS) {
			List<Map.Entry<String, Instant>> sorted = new ArrayList<>(lastServedPositionAt.entrySet());
			sorted.sort(Map.Entry.comparingByValue());
			int excess = sorted.size() - MAX_LAST_SERVED_POSITIONS;
			for (int i = 0; i < excess; i++) {
				lastServedPositionAt.remove(sorted.get(i).getKey());
			}
		}
	}

	private RealtimeArrival adjustArrivalEta(RealtimeArrival arrival, Instant providerReceivedAt, Instant receivedAt) {
		Integer etaSeconds = arrival.etaSeconds();
		if (etaSeconds == null) {
			return arrival;
		}
		long delaySeconds = Math.max(0, Duration.between(providerReceivedAt, receivedAt).toSeconds());
		int adjustedEtaSeconds = (int) Math.max(0, etaSeconds - delaySeconds);
		return arrival.withEtaAndMessage(adjustedEtaSeconds, arrivalMessage(adjustedEtaSeconds));
	}

	private RealtimeArrival canonicalizeArrival(RealtimeArrival arrival, RealtimeQuery normalizedQuery) {
		return mappingPort.findTripMapping(
			PROVIDER_ID,
			normalizedQuery.lineId(),
			normalizedQuery.providerLineId(),
			arrival.rawDirection(),
			arrival.rawDestination(),
			arrival.rawServicePattern()
		).map((mapping) -> mappedArrival(arrival, mapping))
			.orElseGet(() -> {
				providerMetrics.recordTripMappingFailure();
				return arrival;
			});
	}

	private RealtimeArrival mappedArrival(RealtimeArrival arrival, RealtimeTripMapping mapping) {
		return arrival.withCanonical(
			mapping.canonicalDestination(arrival.destination()),
			mapping.canonicalDirection(arrival.direction()),
			mapping.canonicalServicePattern(arrival.servicePattern())
		);
	}

	private String arrivalMessage(int etaSeconds) {
		if (etaSeconds <= 0) {
			return "곧 도착";
		}
		if (etaSeconds < 60) {
			return "1분 이내";
		}
		return "%d분 후".formatted((etaSeconds + 59) / 60);
	}

	static Instant parseProviderReceivedAt(String providerReceivedAt) {
		if (providerReceivedAt == null || providerReceivedAt.isBlank()) {
			return null;
		}
		if (providerReceivedAt.length() == 19
			&& providerReceivedAt.charAt(4) == '-'
			&& providerReceivedAt.charAt(7) == '-'
			&& providerReceivedAt.charAt(10) == ' '
			&& providerReceivedAt.charAt(13) == ':'
			&& providerReceivedAt.charAt(16) == ':') {
			return parseProviderLocalTimestamp(providerReceivedAt);
		}
		if (providerReceivedAt.indexOf('T') >= 0) {
			return parseIsoInstant(providerReceivedAt);
		}
		return null;
	}

	private static Instant parseProviderLocalTimestamp(String text) {
		int year = parseDigits(text, 0, 4);
		int month = parseDigits(text, 5, 2);
		int day = parseDigits(text, 8, 2);
		int hour = parseDigits(text, 11, 2);
		int minute = parseDigits(text, 14, 2);
		int second = parseDigits(text, 17, 2);
		if (year < 0 || month < 1 || month > 12 || hour < 0 || hour > 23
			|| minute < 0 || minute > 59 || second < 0 || second > 59) {
			return null;
		}
		int maxDay = switch (month) {
			case 2 -> isLeapYear(year) ? 29 : 28;
			case 4, 6, 9, 11 -> 30;
			default -> 31;
		};
		if (day < 1 || day > maxDay) {
			return null;
		}
		return LocalDateTime.of(year, month, day, hour, minute, second)
			.atZone(PROVIDER_ZONE)
			.toInstant();
	}

	private static int parseDigits(String text, int start, int length) {
		int value = 0;
		for (int i = start; i < start + length; i += 1) {
			char digit = text.charAt(i);
			if (digit < '0' || digit > '9') {
				return -1;
			}
			value = value * 10 + (digit - '0');
		}
		return value;
	}

	private static boolean isLeapYear(int year) {
		return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
	}

	private static Instant parseIsoInstant(String text) {
		ParsePosition position = new ParsePosition(0);
		TemporalAccessor parsed = DateTimeFormatter.ISO_INSTANT.parseUnresolved(text, position);
		if (parsed == null || position.getIndex() != text.length()) {
			return null;
		}
		return Instant.ofEpochSecond(
			parsed.getLong(ChronoField.INSTANT_SECONDS),
			parsed.getLong(ChronoField.NANO_OF_SECOND)
		);
	}

	private RawArrivalFetchOutcome joinRawArrivalFetch(CompletableFuture<RawArrivalFetchOutcome> request) {
		try {
			return request.join();
		} catch (CompletionException exception) {
			throw unwrapCompletionException(exception);
		}
	}

	private RealtimeTrainPositionResult joinTrainPosition(CompletableFuture<RealtimeTrainPositionResult> request) {
		try {
			return request.join();
		} catch (CompletionException exception) {
			throw unwrapCompletionException(exception);
		}
	}

	private RuntimeException unwrapCompletionException(CompletionException exception) {
		Throwable cause = exception.getCause();
		if (cause instanceof RuntimeException runtimeException) {
			return runtimeException;
		}
		return exception;
	}

	private NormalizedRealtimeQuery normalizeArrivalQuery(RealtimeQuery query) {
		return mappingPort.findArrivalMapping(PROVIDER_ID, query)
			.map((mapping) -> normalizeArrivalMapping(query, mapping))
			.orElseGet(() -> NormalizedRealtimeQuery.rejected("MAPPING_MISSING"));
	}

	private NormalizedRealtimeQuery normalizeArrivalMapping(RealtimeQuery query, RealtimeMapping mapping) {
		if (!providerLineMatches(query, mapping)) {
			return NormalizedRealtimeQuery.rejected("MAPPING_MISSING");
		}
		if (!mapping.supportsArrivals()) {
			return NormalizedRealtimeQuery.rejected("UNSUPPORTED_CAPABILITY");
		}
		if (!mapping.liveEligible()) {
			return NormalizedRealtimeQuery.rejected(mapping.ineligibleReason());
		}
		return NormalizedRealtimeQuery.mapped(new RealtimeQuery(
			mapping.stationId(),
			mapping.lineId(),
			mapping.providerLineId(),
			mapping.effectiveQueryName(query.stationQueryName()),
			mapping.effectiveProviderLineName(query.lineName())
		), mapping.cacheVersion(), mapping.providerStationId());
	}

	private NormalizedRealtimeQuery normalizeTrainPositionQuery(RealtimeQuery query) {
		return mappingPort.findTrainPositionMapping(PROVIDER_ID, query)
			.map((mapping) -> normalizeTrainPositionMapping(query, mapping))
			.orElseGet(() -> NormalizedRealtimeQuery.rejected("MAPPING_MISSING"));
	}

	private NormalizedRealtimeQuery normalizeTrainPositionMapping(RealtimeQuery query, RealtimeMapping mapping) {
		if (!providerLineMatches(query, mapping)) {
			return NormalizedRealtimeQuery.rejected("MAPPING_MISSING");
		}
		if (!mapping.supportsTrainPositions()) {
			return NormalizedRealtimeQuery.rejected("UNSUPPORTED_CAPABILITY");
		}
		if (!mapping.liveEligible()) {
			return NormalizedRealtimeQuery.rejected(mapping.ineligibleReason());
		}
		return NormalizedRealtimeQuery.mapped(new RealtimeQuery(
			mapping.stationId(),
			mapping.lineId(),
			mapping.providerLineId(),
			mapping.effectiveQueryName(query.stationQueryName()),
			mapping.effectiveProviderLineName(query.lineName())
		), mapping.cacheVersion(), mapping.providerStationId());
	}

	private boolean providerLineMatches(RealtimeQuery query, RealtimeMapping mapping) {
		return mapping.matchesProviderLine(query.providerLineId());
	}

	private RealtimeArrivalResult adjustCachedArrivalResult(CachedArrival cached, Instant now) {
		RealtimeArrivalResult result = cached.result();
		long elapsedSeconds = Math.max(0L, Duration.between(cached.cachedAt(), now).toSeconds());
		if (elapsedSeconds == 0L || result.status() != RealtimeStatus.FRESH) {
			return result;
		}
		List<RealtimeArrival> originalArrivals = result.arrivals();
		List<RealtimeArrival> adjustedArrivals = new ArrayList<>(originalArrivals.size());
		for (RealtimeArrival arrival : originalArrivals) {
			Integer etaSeconds = arrival.etaSeconds();
			if (etaSeconds == null) {
				adjustedArrivals.add(arrival);
			} else {
				int adjustedEtaSeconds = (int) Math.max(0L, etaSeconds - elapsedSeconds);
				adjustedArrivals.add(arrival.withEtaAndMessage(adjustedEtaSeconds, arrivalMessage(adjustedEtaSeconds)));
			}
		}
		return new RealtimeArrivalResult(
			RealtimeStatus.FRESH,
			result.fallbackCode(),
			result.message(),
			cached.cachedAt().plusSeconds(elapsedSeconds).toString(),
			result.providerId(),
			adjustedArrivals
		);
	}

	private <K, T> boolean canReuseCache(
		Map<K, T> cache,
		K cacheKey,
		T cached,
		Instant cachedAt,
		Instant oldestProviderReceivedAt,
		Instant now
	) {
		Duration cacheAge = Duration.between(cachedAt, now);
		Duration providerAge = Duration.between(oldestProviderReceivedAt, now);
		if (cacheAge.isNegative()
			|| providerAge.isNegative()
			|| cacheAge.compareTo(CACHE_TTL) > 0
			|| providerAge.compareTo(PROVIDER_FRESHNESS_TTL) > 0) {
			cache.remove(cacheKey, cached);
			return false;
		}
		return true;
	}

	private record ArrivalCacheKey(
		String providerLineId,
		String stationId,
		String stationQueryName,
		long cacheVersion
	) {
	}

	private record TrainPositionCacheKey(
		String providerLineId,
		String lineName,
		long cacheVersion
	) {
	}

	private boolean isQuotaCircuitOpen(Instant now) {
		Instant openUntil = quotaCircuitOpenUntil;
		return openUntil != null && now.isBefore(openUntil);
	}

	private boolean isFailureCircuitOpen(Instant now) {
		Instant openUntil = failureCircuitOpenUntil;
		return openUntil != null && now.isBefore(openUntil);
	}

	boolean isAnyCircuitOpen() {
		Instant now = clock.instant();
		return isQuotaCircuitOpen(now) || isFailureCircuitOpen(now);
	}

	private CircuitPermit acquireCircuitPermit(Instant now) {
		if (isQuotaCircuitOpen(now)) {
			return CircuitPermit.REJECTED_QUOTA;
		}
		Instant failureOpenUntil = this.failureCircuitOpenUntil;
		if (failureOpenUntil == null) {
			return CircuitPermit.ALLOWED;
		}
		if (now.isBefore(failureOpenUntil)) {
			return CircuitPermit.REJECTED_FAILURE;
		}
		return halfOpenProbeInFlight.compareAndSet(false, true)
			? CircuitPermit.HALF_OPEN_PROBE
			: CircuitPermit.REJECTED_FAILURE;
	}

	private void recordCircuitSuccess(boolean halfOpenProbe) {
		consecutiveFailures.set(0);
		failureCircuitOpenUntil = null;
		releaseHalfOpenProbe(halfOpenProbe);
	}

	private void recordCircuitFailure(String providerCause, boolean halfOpenProbe) {
		Instant now = clock.instant();
		if ("PROVIDER_QUOTA_EXCEEDED".equals(providerCause)) {
			quotaCircuitOpenUntil = now.plus(QUOTA_CIRCUIT_OPEN);
		} else if (isCircuitBreakingFailure(providerCause)) {
			if (halfOpenProbe || consecutiveFailures.incrementAndGet() >= FAILURE_CIRCUIT_THRESHOLD) {
				failureCircuitOpenUntil = now.plus(FAILURE_CIRCUIT_OPEN);
			}
		}
		releaseHalfOpenProbe(halfOpenProbe);
	}

	private void releaseHalfOpenProbe(boolean halfOpenProbe) {
		if (halfOpenProbe) {
			halfOpenProbeInFlight.set(false);
		}
	}

	private static boolean isCircuitBreakingFailure(String providerCause) {
		return "PROVIDER_TIMEOUT".equals(providerCause) || "PROVIDER_UNAVAILABLE".equals(providerCause);
	}

	private enum CircuitPermit {
		ALLOWED,
		HALF_OPEN_PROBE,
		REJECTED_QUOTA,
		REJECTED_FAILURE
	}

	private String publicUnavailableCause(String providerCause) {
		return providerCause != null && PUBLIC_UNAVAILABLE_CAUSE_ALLOWLIST.contains(providerCause)
			? providerCause
			: "PROVIDER_ERROR";
	}

	private void recordDailyProviderCall(Instant now) {
		LocalDate kstDate = LocalDate.ofInstant(now, PROVIDER_ZONE);
		synchronized (dailyQuotaLock) {
			if (!kstDate.equals(dailyQuotaDate)) {
				dailyQuotaDate = kstDate;
				dailyProviderCalls = 0;
			}
			dailyProviderCalls++;
		}
	}

	private boolean isTrainPositionDailyBudgetExhausted(Instant now) {
		LocalDate kstDate = LocalDate.ofInstant(now, PROVIDER_ZONE);
		synchronized (dailyQuotaLock) {
			if (!kstDate.equals(dailyQuotaDate)) {
				dailyQuotaDate = kstDate;
				dailyProviderCalls = 0;
				return false;
			}
			return dailyProviderCalls >= trainPositionDailyBudget;
		}
	}

	private record CachedArrival(
		RealtimeArrivalResult result,
		Instant cachedAt,
		Instant providerFetchedAt,
		Instant oldestProviderReceivedAt
	) {
	}

	private record CachedRawStationArrivals(
		List<RealtimeArrival> arrivals,
		Instant fetchedAt
	) {
	}

	private record RawArrivalFetchOutcome(
		List<RealtimeArrival> arrivals,
		Instant fetchedAt,
		String unavailableCause
	) {
		static RawArrivalFetchOutcome fetched(List<RealtimeArrival> arrivals, Instant fetchedAt) {
			return new RawArrivalFetchOutcome(arrivals, fetchedAt, null);
		}

		static RawArrivalFetchOutcome unavailable(String cause) {
			return new RawArrivalFetchOutcome(List.of(), null, cause);
		}
	}

	private record CachedTrainPosition(
		RealtimeTrainPositionResult result,
		Instant cachedAt,
		Instant oldestProviderReceivedAt
	) {
	}

	private static final class ProviderMetrics {
		private final AtomicLong providerCallCount = new AtomicLong();
		private final AtomicLong providerTimeoutCount = new AtomicLong();
		private final AtomicLong providerQuotaExceededCount = new AtomicLong();
		private final AtomicLong providerEmptyResultCount = new AtomicLong();
		private final AtomicLong tripMappingFailureCount = new AtomicLong();
		private final AtomicLong archiveFailureCount = new AtomicLong();
		private final AtomicLong providerLatencyMsTotal = new AtomicLong();
		private final AtomicLong resultCount = new AtomicLong();
		private final AtomicLong freshResultCount = new AtomicLong();
		private final AtomicLong staleResultCount = new AtomicLong();
		private final AtomicLong unsupportedResultCount = new AtomicLong();
		private final AtomicLong providerAuthRejectedCount = new AtomicLong();
		private final AtomicLong providerRequestRejectedCount = new AtomicLong();
		private final AtomicLong outOfOrderPositionDropCount = new AtomicLong();
		private final AtomicLong providerFutureTimestampCount = new AtomicLong();

		private void recordProviderCall(Duration latency) {
			providerCallCount.incrementAndGet();
			providerLatencyMsTotal.addAndGet(Math.max(0, latency.toMillis()));
		}

		private void recordProviderException(String publicUnavailableCause) {
			if ("PROVIDER_TIMEOUT".equals(publicUnavailableCause)) {
				providerTimeoutCount.incrementAndGet();
			}
			if ("PROVIDER_QUOTA_EXCEEDED".equals(publicUnavailableCause)) {
				providerQuotaExceededCount.incrementAndGet();
			}
		}

		private void recordProviderCause(String providerCause) {
			if ("PROVIDER_AUTH_REJECTED".equals(providerCause)) {
				providerAuthRejectedCount.incrementAndGet();
			}
			if ("PROVIDER_REQUEST_REJECTED".equals(providerCause)) {
				providerRequestRejectedCount.incrementAndGet();
			}
		}

		private void recordOutOfOrderDrop() {
			outOfOrderPositionDropCount.incrementAndGet();
		}

		private void recordFutureTimestampRejected() {
			providerFutureTimestampCount.incrementAndGet();
		}

		private void recordEmptyResult() {
			providerEmptyResultCount.incrementAndGet();
		}

		private void recordTripMappingFailure() {
			tripMappingFailureCount.incrementAndGet();
		}

		private void recordArchiveFailure() {
			archiveFailureCount.incrementAndGet();
		}

		private void recordStaleResult() {
			staleResultCount.incrementAndGet();
		}

		private void recordResult(RealtimeStatus status) {
			resultCount.incrementAndGet();
			if (status == RealtimeStatus.FRESH) {
				freshResultCount.incrementAndGet();
			}
			if (status == RealtimeStatus.UNSUPPORTED) {
				unsupportedResultCount.incrementAndGet();
			}
		}

		private RealtimeProviderHealthSnapshot snapshot(
			String providerId,
			boolean providerEnabled,
			String disabledReason
		) {
			long calls = providerCallCount.get();
			long results = resultCount.get();
			return new RealtimeProviderHealthSnapshot(
				providerId,
				providerEnabled,
				disabledReason,
				calls,
				providerTimeoutCount.get(),
				providerQuotaExceededCount.get(),
				providerEmptyResultCount.get(),
				tripMappingFailureCount.get(),
				archiveFailureCount.get(),
				ratio(freshResultCount.get(), results),
				ratio(staleResultCount.get(), results),
				ratio(unsupportedResultCount.get(), results),
				calls == 0 ? 0 : providerLatencyMsTotal.get() / calls,
				providerAuthRejectedCount.get(),
				providerRequestRejectedCount.get(),
				outOfOrderPositionDropCount.get(),
				providerFutureTimestampCount.get()
			);
		}

		private double ratio(long count, long total) {
			return total == 0 ? 0.0 : (double) count / total;
		}
	}

	private record TimestampedArrival(
		RealtimeArrival arrival,
		Instant providerReceivedAt
	) {
	}

	private record ProcessedArrivals(
		List<RealtimeArrival> arrivals,
		List<RealtimeArrivalObservation> observations,
		Instant oldestProviderReceivedAt,
		boolean sawStaleMatchedLineItem,
		int matchedLineItemCount,
		int futureItemCount,
		long maxFutureSkewSeconds
	) {
	}

	private record OrderedTrainPositions(
		List<RealtimeTrainPosition> positions,
		Instant oldestProviderReceivedAt
	) {
	}

	private record TimestampedTrainPosition(
		RealtimeTrainPosition position,
		Instant providerReceivedAt
	) {
	}

	private record ProcessedTrainPositions(
		List<TimestampedTrainPosition> positions,
		boolean sawStaleItem,
		int matchedItemCount,
		int futureItemCount,
		long maxFutureSkewSeconds
	) {
	}

	private record NormalizedRealtimeQuery(
		RealtimeQuery query,
		long cacheVersion,
		String providerStationId,
		String fallbackCode
	) {
		static NormalizedRealtimeQuery mapped(RealtimeQuery query, long cacheVersion, String providerStationId) {
			return new NormalizedRealtimeQuery(query, cacheVersion, providerStationId, null);
		}

		static NormalizedRealtimeQuery rejected(String fallbackCode) {
			return new NormalizedRealtimeQuery(null, 0, null, fallbackCode);
		}

		boolean rejected() {
			return fallbackCode != null;
		}
	}
}
