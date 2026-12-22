package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

/**
 * 열차 칸별 혼잡도 조회의 지원 노선 경계·노선별 짧은 캐시·열차번호 정규화 매칭.
 *
 * <p>조회 실패나 데이터 없음은 예외로 앱 흐름을 막지 않고 {@code UNAVAILABLE} 결과로 닫는다. 호출자는
 * 이 결과에서 혼잡도 영역만 숨기고 열차 정보는 그대로 표시한다. 지원 노선이 아니면 제공기관을
 * 호출하지 않는다.
 */
@Service
public class TrainCongestionGatewayService {

	static final Duration CACHE_TTL = Duration.ofSeconds(15);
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
	private final Map<TrainCongestionLine, LineSnapshot> cache = new ConcurrentHashMap<>();
	private final Map<TrainCongestionLine, CompletableFuture<LineSnapshot>> inFlight = new ConcurrentHashMap<>();

	@Autowired
	public TrainCongestionGatewayService(TrainCongestionProvider provider) {
		this(provider, Clock.systemUTC());
	}

	TrainCongestionGatewayService(TrainCongestionProvider provider, Clock clock) {
		this.provider = provider;
		this.clock = clock;
	}

	public RealtimeTrainCongestionResult trainCongestion(TrainCongestionQuery query) {
		if (query == null) {
			return RealtimeTrainCongestionResult.unsupported("UNSUPPORTED_LINE", "이 노선은 칸별 혼잡도를 제공하지 않습니다.");
		}
		TrainCongestionLine line = TrainCongestionLine.resolve(
			query.lineId(),
			query.providerLineId(),
			query.lineName()
		);
		if (line == null) {
			return RealtimeTrainCongestionResult.unsupported("UNSUPPORTED_LINE", "이 노선은 칸별 혼잡도를 제공하지 않습니다.");
		}
		String trainNo = normalizeTrainNo(query.trainNo());
		if (trainNo.isEmpty()) {
			return RealtimeTrainCongestionResult.unavailable("TRAIN_NOT_FOUND");
		}
		LineSnapshot snapshot;
		try {
			snapshot = lineSnapshot(line);
		} catch (RealtimeProviderException exception) {
			return RealtimeTrainCongestionResult.unavailable(publicCause(exception.providerCause()));
		} catch (RuntimeException exception) {
			return RealtimeTrainCongestionResult.unavailable("PROVIDER_ERROR");
		}
		if (snapshot.trains().isEmpty()) {
			return RealtimeTrainCongestionResult.unavailable("EMPTY_PROVIDER_RESULT");
		}
		Optional<TrainCongestionTrain> matched = snapshot.trains().stream()
			.filter(train -> normalizeTrainNo(train.trainNo()).equals(trainNo))
			.max((a, b) -> a.dataUpdatedAt().compareTo(b.dataUpdatedAt()));
		if (matched.isEmpty()) {
			return RealtimeTrainCongestionResult.unavailable("TRAIN_NOT_FOUND");
		}
		TrainCongestionTrain train = matched.get();
		return RealtimeTrainCongestionResult.fresh(
			snapshot.fetchedAt().toString(),
			line.lineId(),
			trainNo,
			train.direction(),
			train.currentStationName(),
			train.nextStationName(),
			train.dataUpdatedAt().toString(),
			train.cars()
		);
	}

	private LineSnapshot lineSnapshot(TrainCongestionLine line) {
		Instant now = clock.instant();
		LineSnapshot cached = cache.get(line);
		if (cached != null) {
			Duration age = Duration.between(cached.fetchedAt(), now);
			if (!age.isNegative() && age.compareTo(CACHE_TTL) <= 0) {
				return cached;
			}
			cache.remove(line, cached);
		}
		CompletableFuture<LineSnapshot> request = new CompletableFuture<>();
		CompletableFuture<LineSnapshot> existing = inFlight.putIfAbsent(line, request);
		if (existing != null) {
			return join(existing);
		}
		try {
			List<TrainCongestionTrain> trains = provider.fetchLine(line);
			LineSnapshot snapshot = new LineSnapshot(clock.instant(), List.copyOf(trains));
			cache.put(line, snapshot);
			request.complete(snapshot);
			return snapshot;
		} catch (RuntimeException exception) {
			request.completeExceptionally(exception);
			throw exception;
		} finally {
			inFlight.remove(line, request);
		}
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

	private record LineSnapshot(Instant fetchedAt, List<TrainCongestionTrain> trains) {
	}
}
