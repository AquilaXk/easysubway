package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 열차 칸별 혼잡도 조회의 지원 노선 경계·노선별 짧은 캐시·신선도 검증·서킷 브레이커·열차번호 정규화 매칭.
 *
 * <p>조회 실패·만료·미래 시각·데이터 없음은 예외로 앱 흐름을 막지 않고 {@code UNAVAILABLE} 결과로 닫는다.
 * 호출자는 이 결과에서 혼잡도 영역만 숨기고 열차 정보는 그대로 표시한다. 지원 노선이 아니거나
 * {@link RealtimeProviderControl}로 비활성화되면 제공기관을 호출하지 않는다.
 */
@Service
public class TrainCongestionGatewayService {

	private static final Logger log = LoggerFactory.getLogger(TrainCongestionGatewayService.class);
	static final String PROVIDER_ID = "seoul-metro-congestion";
	static final Duration CACHE_TTL = Duration.ofSeconds(15);
	// 휴리스틱 상수: 칸별 혼잡도 관측 시각(dataUpdatedAt) 허용 신선도 상한(5분).
	static final Duration DATA_FRESHNESS_TTL = Duration.ofMinutes(5);
	private static final Duration QUOTA_CIRCUIT_OPEN = Duration.ofSeconds(60);
	// 휴리스틱 상수: 연속 timeout/5xx 실패 시 원천 연쇄 지연을 막는 서킷 임계값·쿨다운.
	static final int FAILURE_CIRCUIT_THRESHOLD = 5;
	static final Duration FAILURE_CIRCUIT_OPEN = Duration.ofSeconds(30);
	private static final Set<String> PUBLIC_UNAVAILABLE_CAUSES = Set.of(
		"EMPTY_PROVIDER_RESULT",
		"PROVIDER_ERROR",
		"PROVIDER_QUOTA_EXCEEDED",
		"PROVIDER_RATE_LIMITED",
		"PROVIDER_TIMEOUT",
		"PROVIDER_UNAVAILABLE"
	);

	private final TrainCongestionProvider provider;
	private final Clock clock;
	private final RealtimeProviderControl providerControl;
	private final Map<TrainCongestionLine, LineSnapshot> cache = new ConcurrentHashMap<>();
	private final Map<TrainCongestionLine, CompletableFuture<LineSnapshot>> inFlight = new ConcurrentHashMap<>();
	private final Counter providerCallsCounter;
	private final Timer providerLatencyTimer;
	private final Counter freshResultsCounter;
	private final Counter unavailableResultsCounter;
	private final Counter unsupportedResultsCounter;
	private final Counter futureTimestampRejectedCounter;
	private volatile Instant quotaCircuitOpenUntil;
	private volatile Instant failureCircuitOpenUntil;
	private final AtomicInteger consecutiveFailures = new AtomicInteger();
	private final AtomicBoolean halfOpenProbeInFlight = new AtomicBoolean();

	@Autowired
	public TrainCongestionGatewayService(
		TrainCongestionProvider provider,
		RealtimeProviderControl providerControl,
		MeterRegistry meterRegistry
	) {
		this(provider, Clock.systemUTC(), providerControl, meterRegistry);
	}

	TrainCongestionGatewayService(TrainCongestionProvider provider, Clock clock) {
		this(provider, clock, new RealtimeProviderControl(), new SimpleMeterRegistry());
	}

	TrainCongestionGatewayService(
		TrainCongestionProvider provider,
		Clock clock,
		RealtimeProviderControl providerControl,
		MeterRegistry meterRegistry
	) {
		this.provider = Objects.requireNonNull(provider, "provider");
		this.clock = Objects.requireNonNull(clock, "clock");
		this.providerControl = Objects.requireNonNull(providerControl, "providerControl");
		MeterRegistry requiredRegistry = Objects.requireNonNull(meterRegistry, "meterRegistry");
		this.providerCallsCounter = Counter.builder("easysubway.realtime.provider.calls")
			.description("Total upstream realtime provider calls")
			.tag("provider", PROVIDER_ID)
			.register(requiredRegistry);
		this.providerLatencyTimer = Timer.builder("easysubway.realtime.provider.latency")
			.description("Upstream realtime provider call latency")
			.tag("provider", PROVIDER_ID)
			.register(requiredRegistry);
		this.freshResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "fresh")
			.register(requiredRegistry);
		this.unavailableResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "unavailable")
			.register(requiredRegistry);
		this.unsupportedResultsCounter = Counter.builder("easysubway.realtime.provider.results")
			.description("Realtime gateway responses by status")
			.tags("provider", PROVIDER_ID, "status", "unsupported")
			.register(requiredRegistry);
		this.futureTimestampRejectedCounter = Counter.builder("easysubway.realtime.congestion.future_timestamp.rejected")
			.description("Congestion line responses rejected for future dataUpdatedAt timestamps")
			.tag("provider", PROVIDER_ID)
			.register(requiredRegistry);
		Gauge.builder("easysubway.realtime.provider.circuit.open", this, service -> service.isAnyCircuitOpen() ? 1.0 : 0.0)
			.description("Whether the realtime provider circuit breaker is currently open (1=open, 0=closed)")
			.tag("provider", PROVIDER_ID)
			.register(requiredRegistry);
	}

	public RealtimeTrainCongestionResult trainCongestion(TrainCongestionQuery query) {
		if (query == null) {
			return recordResult(RealtimeTrainCongestionResult.unsupported(
				"UNSUPPORTED_LINE", "이 노선은 칸별 혼잡도를 제공하지 않습니다."));
		}
		TrainCongestionLine line = TrainCongestionLine.resolve(
			query.lineId(),
			query.providerLineId(),
			query.lineName()
		);
		if (line == null) {
			return recordResult(RealtimeTrainCongestionResult.unsupported(
				"UNSUPPORTED_LINE", "이 노선은 칸별 혼잡도를 제공하지 않습니다."));
		}
		if (!providerControl.providerEnabled(PROVIDER_ID)) {
			return recordResult(RealtimeTrainCongestionResult.unsupported(
				"PROVIDER_DISABLED", "실시간 칸별 혼잡도 정보를 일시적으로 제공하지 않습니다."));
		}
		String trainNo = normalizeTrainNo(query.trainNo());
		if (trainNo.isEmpty()) {
			return recordResult(RealtimeTrainCongestionResult.unavailable("TRAIN_NOT_FOUND"));
		}
		LineSnapshot snapshot;
		try {
			snapshot = lineSnapshot(line);
		} catch (RealtimeProviderException exception) {
			return recordResult(RealtimeTrainCongestionResult.unavailable(publicCause(exception.providerCause())));
		} catch (RuntimeException exception) {
			return recordResult(RealtimeTrainCongestionResult.unavailable("PROVIDER_ERROR"));
		}
		if (snapshot.trains().isEmpty()) {
			return recordResult(RealtimeTrainCongestionResult.unavailable("EMPTY_PROVIDER_RESULT"));
		}
		Instant now = clock.instant();
		Optional<TrainCongestionTrain> matched = snapshot.trains().stream()
			.filter(train -> normalizeTrainNo(train.trainNo()).equals(trainNo))
			.filter(train -> isFreshTimestamp(train.dataUpdatedAt(), now))
			.max((a, b) -> a.dataUpdatedAt().compareTo(b.dataUpdatedAt()));
		if (matched.isEmpty()) {
			return recordResult(RealtimeTrainCongestionResult.unavailable("TRAIN_NOT_FOUND"));
		}
		TrainCongestionTrain train = matched.get();
		return recordResult(RealtimeTrainCongestionResult.fresh(
			snapshot.fetchedAt().toString(),
			line.lineId(),
			trainNo,
			train.direction(),
			train.currentStationName(),
			train.nextStationName(),
			train.dataUpdatedAt().toString(),
			train.cars()
		));
	}

	private LineSnapshot lineSnapshot(TrainCongestionLine line) {
		Instant now = clock.instant();
		LineSnapshot cached = cache.get(line);
		if (cached != null) {
			if (canReuseSnapshot(cached, now)) {
				return cached;
			}
			cache.remove(line, cached);
		}
		CircuitPermit permit = acquireCircuitPermit(now);
		if (permit == CircuitPermit.REJECTED_QUOTA) {
			throw new RealtimeProviderException("PROVIDER_QUOTA_EXCEEDED");
		}
		if (permit == CircuitPermit.REJECTED_FAILURE) {
			throw new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		}
		boolean halfOpenProbe = permit == CircuitPermit.HALF_OPEN_PROBE;
		CompletableFuture<LineSnapshot> request = new CompletableFuture<>();
		CompletableFuture<LineSnapshot> existing = inFlight.putIfAbsent(line, request);
		if (existing != null) {
			releaseHalfOpenProbe(halfOpenProbe);
			return join(existing);
		}
		Instant callStartedAt = clock.instant();
		try {
			List<TrainCongestionTrain> trains = provider.fetchLine(line);
			recordCircuitSuccess(halfOpenProbe);
			Instant fetchedAt = clock.instant();
			LineSnapshot snapshot = buildValidatedSnapshot(line, trains, fetchedAt);
			cache.put(line, snapshot);
			request.complete(snapshot);
			return snapshot;
		} catch (RealtimeProviderException exception) {
			recordCircuitFailure(exception.providerCause(), halfOpenProbe);
			request.completeExceptionally(exception);
			throw exception;
		} catch (RuntimeException exception) {
			releaseHalfOpenProbe(halfOpenProbe);
			request.completeExceptionally(exception);
			throw exception;
		} finally {
			recordProviderCallMetrics(Duration.between(callStartedAt, clock.instant()));
			inFlight.remove(line, request);
		}
	}

	private LineSnapshot buildValidatedSnapshot(
		TrainCongestionLine line,
		List<TrainCongestionTrain> rawTrains,
		Instant fetchedAt
	) {
		if (rawTrains.isEmpty()) {
			return new LineSnapshot(fetchedAt, null, List.of());
		}
		List<TrainCongestionTrain> fresh = new ArrayList<>(rawTrains.size());
		Instant oldestDataUpdatedAt = null;
		int futureCount = 0;
		for (TrainCongestionTrain train : rawTrains) {
			Duration age = Duration.between(train.dataUpdatedAt(), fetchedAt);
			if (age.isNegative()) {
				futureCount++;
				continue;
			}
			if (age.compareTo(DATA_FRESHNESS_TTL) > 0) {
				continue;
			}
			if (oldestDataUpdatedAt == null || train.dataUpdatedAt().isBefore(oldestDataUpdatedAt)) {
				oldestDataUpdatedAt = train.dataUpdatedAt();
			}
			fresh.add(train);
		}
		if (futureCount > 0) {
			futureTimestampRejectedCounter.increment();
			log.warn(
				"Train congestion response rejected for future dataUpdatedAt. line={}, total={}, futureCount={}",
				line.lineId(), rawTrains.size(), futureCount
			);
			throw new RealtimeProviderException("PROVIDER_ERROR");
		}
		if (fresh.isEmpty()) {
			throw new RealtimeProviderException("PROVIDER_ERROR");
		}
		return new LineSnapshot(fetchedAt, oldestDataUpdatedAt, List.copyOf(fresh));
	}

	private static boolean canReuseSnapshot(LineSnapshot cached, Instant now) {
		Duration cacheAge = Duration.between(cached.fetchedAt(), now);
		if (cacheAge.isNegative() || cacheAge.compareTo(CACHE_TTL) > 0) {
			return false;
		}
		if (cached.oldestDataUpdatedAt() != null && !isFreshTimestamp(cached.oldestDataUpdatedAt(), now)) {
			return false;
		}
		return true;
	}

	private static boolean isFreshTimestamp(Instant dataUpdatedAt, Instant now) {
		Duration age = Duration.between(dataUpdatedAt, now);
		return !age.isNegative() && age.compareTo(DATA_FRESHNESS_TTL) <= 0;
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
		} else if ("PROVIDER_TIMEOUT".equals(providerCause) || "PROVIDER_UNAVAILABLE".equals(providerCause)) {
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

	private void recordProviderCallMetrics(Duration latency) {
		Duration nonNegative = Duration.ofNanos(Math.max(0L, latency.toNanos()));
		providerCallsCounter.increment();
		providerLatencyTimer.record(nonNegative);
	}

	private RealtimeTrainCongestionResult recordResult(RealtimeTrainCongestionResult result) {
		if (result.status() == RealtimeStatus.FRESH) {
			freshResultsCounter.increment();
		} else if (result.status() == RealtimeStatus.UNAVAILABLE) {
			unavailableResultsCounter.increment();
		} else {
			unsupportedResultsCounter.increment();
		}
		return result;
	}

	private enum CircuitPermit {
		ALLOWED,
		HALF_OPEN_PROBE,
		REJECTED_QUOTA,
		REJECTED_FAILURE
	}

	private static LineSnapshot join(CompletableFuture<LineSnapshot> request) {
		try {
			return request.join();
		} catch (CompletionException exception) {
			Throwable cause = exception.getCause();
			if (cause instanceof RuntimeException runtimeException) {
				throw runtimeException;
			}
			throw exception;
		}
	}

	private static String publicCause(String providerCause) {
		return providerCause != null && PUBLIC_UNAVAILABLE_CAUSES.contains(providerCause)
			? providerCause
			: "PROVIDER_ERROR";
	}

	static String normalizeTrainNo(String raw) {
		if (raw == null) {
			return "";
		}
		String value = raw.trim().replaceAll("\\s+", "");
		if (value.isEmpty()) {
			return "";
		}
		if (value.chars().allMatch(ch -> ch >= '0' && ch <= '9')) {
			int firstNonZero = 0;
			while (firstNonZero < value.length() - 1 && value.charAt(firstNonZero) == '0') {
				firstNonZero++;
			}
			return value.substring(firstNonZero);
		}
		return value.toUpperCase(Locale.ROOT);
	}

	private record LineSnapshot(
		Instant fetchedAt,
		Instant oldestDataUpdatedAt,
		List<TrainCongestionTrain> trains
	) {
	}
}
