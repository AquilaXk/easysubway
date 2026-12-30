package com.easysubway.realtime.application;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("열차 칸별 혼잡도 gateway 경계·캐시·매칭")
class TrainCongestionGatewayServiceTest {

	@Test
	@DisplayName("지원 노선이 아니면 provider를 호출하지 않고 UNSUPPORTED를 반환한다")
	void unsupportedLineDoesNotCallProvider() {
		FakeProvider provider = new FakeProvider();
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);

		RealtimeTrainCongestionResult result = service.trainCongestion(
			new TrainCongestionQuery("line-41a8c75ec9d8", "1003", "3호선", "3123")
		);

		assertThat(result.status()).isEqualTo(RealtimeStatus.UNSUPPORTED);
		assertThat(result.fallbackCode()).isEqualTo("UNSUPPORTED_LINE");
		assertThat(result.cars()).isEmpty();
		assertThat(provider.calls).hasValue(0);
	}

	@Test
	@DisplayName("내부 노선 ID·제공기관 노선 ID·노선명으로 지원 노선을 찾고 열차번호를 정규화해 매칭한다")
	void resolvesLineAndNormalizesTrainNumber() {
		FakeProvider provider = new FakeProvider();
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(train("0416", 10)));
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);

		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, " 416 ")).status())
			.isEqualTo(RealtimeStatus.FRESH);
		assertThat(service.trainCongestion(new TrainCongestionQuery("unknown", "1004", null, "416")).status())
			.isEqualTo(RealtimeStatus.FRESH);
		assertThat(service.trainCongestion(new TrainCongestionQuery("unknown", null, "수도권 4호선", "416")).status())
			.isEqualTo(RealtimeStatus.FRESH);

		RealtimeTrainCongestionResult result = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", "1004", "4호선", "0416")
		);
		assertThat(result.status()).isEqualTo(RealtimeStatus.FRESH);
		assertThat(result.providerId()).isEqualTo("seoul-metro-congestion");
		assertThat(result.lineId()).isEqualTo("seoul-4");
		assertThat(result.trainNo()).isEqualTo("416");
		assertThat(result.direction()).isEqualTo("상행");
		assertThat(result.dataUpdatedAt()).isEqualTo("2026-12-22T12:59:30Z");
		assertThat(result.cars()).hasSize(10);
		assertThat(provider.calls).hasValue(1);
	}

	@Test
	@DisplayName("노선별 캐시는 15초까지 재사용하고 노선마다 독립으로 채워진다")
	void cachesPerLineForShortTtl() {
		FakeProvider provider = new FakeProvider();
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(train("4016", 4)));
		provider.rows.put(TrainCongestionLine.LINE_5, List.of(train("5016", 10)));
		MutableClock clock = new MutableClock(Instant.parse("2026-12-22T13:00:00Z"));
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(provider, clock);

		RealtimeTrainCongestionResult first = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		clock.instant = Instant.parse("2026-12-22T13:00:15Z");
		RealtimeTrainCongestionResult atTtl = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		service.trainCongestion(new TrainCongestionQuery("line-80fc4d5350d4", null, null, "5016"));
		clock.instant = Instant.parse("2026-12-22T13:00:16Z");
		service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016"));

		assertThat(first.status()).isEqualTo(RealtimeStatus.FRESH);
		assertThat(atTtl.receivedAt()).isEqualTo(first.receivedAt());
		assertThat(atTtl.cars()).hasSize(4);
		assertThat(provider.callsByLine.get(TrainCongestionLine.LINE_4)).hasValue(2);
		assertThat(provider.callsByLine.get(TrainCongestionLine.LINE_5)).hasValue(1);
	}

	@Test
	@DisplayName("provider 실패는 캐시하지 않고 혼잡도만 UNAVAILABLE로 닫으며 다음 요청은 재시도한다")
	void failureIsUnavailableAndNotCached() {
		FakeProvider provider = new FakeProvider();
		provider.failure = new RealtimeProviderException("PROVIDER_TIMEOUT");
		MutableClock clock = new MutableClock(Instant.parse("2026-12-22T13:00:00Z"));
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(provider, clock);

		RealtimeTrainCongestionResult failed = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		assertThat(failed.status()).isEqualTo(RealtimeStatus.UNAVAILABLE);
		assertThat(failed.fallbackCode()).isEqualTo("PROVIDER_TIMEOUT");
		assertThat(failed.cars()).isEmpty();

		provider.failure = null;
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(train("4016", 10)));
		RealtimeTrainCongestionResult recovered = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		assertThat(recovered.status()).isEqualTo(RealtimeStatus.FRESH);
		assertThat(provider.callsByLine.get(TrainCongestionLine.LINE_4).get()).isEqualTo(2);
	}

	@Test
	@DisplayName("빈 응답과 없는 열차번호는 데이터를 추정하지 않고 각각 UNAVAILABLE 사유로 닫는다")
	void emptyAndUnmatchedTrainAreUnavailable() {
		FakeProvider provider = new FakeProvider();
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);

		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("EMPTY_PROVIDER_RESULT");

		provider.rows.put(TrainCongestionLine.LINE_4, List.of(train("4016", 10)));
		TrainCongestionGatewayService freshService = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);
		RealtimeTrainCongestionResult missing = freshService.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "9999")
		);
		assertThat(missing.status()).isEqualTo(RealtimeStatus.UNAVAILABLE);
		assertThat(missing.fallbackCode()).isEqualTo("TRAIN_NOT_FOUND");
	}

	@Test
	@DisplayName("동시에 같은 노선을 요청하면 한 번만 조회하고 같은 결과를 돌려준다")
	void coalescesConcurrentLineRequests() throws Exception {
		FakeProvider provider = new FakeProvider();
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(train("4016", 10)));
		provider.onEnter = new CountDownLatch(1);
		provider.onRelease = new CountDownLatch(1);
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);
		List<RealtimeTrainCongestionResult> results = java.util.Collections.synchronizedList(new ArrayList<>());
		Thread leader = new Thread(() -> results.add(service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		)));
		leader.start();
		assertThat(provider.onEnter.await(5, TimeUnit.SECONDS)).isTrue();

		List<Thread> followers = new ArrayList<>();
		List<AtomicReference<Thread>> followerRefs = new ArrayList<>();
		for (int i = 0; i < 3; i++) {
			AtomicReference<Thread> followerRef = new AtomicReference<>();
			followerRefs.add(followerRef);
			Thread follower = new Thread(() -> {
				followerRef.set(Thread.currentThread());
				results.add(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")));
			});
			followers.add(follower);
			follower.start();
		}
		for (AtomicReference<Thread> followerRef : followerRefs) {
			awaitWaitingIn(followerRef, TrainCongestionGatewayService.class);
		}
		provider.onRelease.countDown();

		leader.join(5_000);
		for (Thread follower : followers) {
			follower.join(5_000);
		}
		assertThat(leader.isAlive()).isFalse();
		assertThat(followers).noneMatch(Thread::isAlive);
		assertThat(results).hasSize(4).allMatch(result -> result.status() == RealtimeStatus.FRESH);
		assertThat(provider.callsByLine.get(TrainCongestionLine.LINE_4)).hasValue(1);
	}

	@Test
	@DisplayName("5분 초과 만료 데이터와 미래 시각 dataUpdatedAt은 Fail-Closed로 거부하고 캐시하지 않는다")
	void rejectsStaleOverFiveMinutesAndFutureTimestampsFailClosed() {
		Instant now = Instant.parse("2026-12-22T13:00:00Z");
		MutableClock clock = new MutableClock(now);
		SimpleMeterRegistry registry = new SimpleMeterRegistry();
		FakeProvider provider = new FakeProvider();
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider, clock, new RealtimeProviderControl(), registry
		);

		// 1) 미래 시각 포함 -> 전체 Fail-Closed 거부 & 지표 증가 & 미캐시
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(
			trainAt("4016", 4, now.plusSeconds(1)),
			trainAt("4017", 4, now.minusSeconds(30))
		));
		RealtimeTrainCongestionResult futureResult = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4017")
		);
		assertThat(futureResult.status()).isEqualTo(RealtimeStatus.UNAVAILABLE);
		assertThat(futureResult.fallbackCode()).isEqualTo("PROVIDER_ERROR");
		assertThat(registry.get("easysubway.realtime.congestion.future_timestamp.rejected")
			.tag("provider", "seoul-metro-congestion").counter().count()).isEqualTo(1.0);

		// 2) 5분(300s) 초과 만료 행만 존재 -> Fail-Closed 거부 & 미캐시
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(
			trainAt("4016", 4, now.minusSeconds(301))
		));
		RealtimeTrainCongestionResult staleResult = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		assertThat(staleResult.status()).isEqualTo(RealtimeStatus.UNAVAILABLE);
		assertThat(staleResult.fallbackCode()).isEqualTo("PROVIDER_ERROR");

		// 3) 캐시 히트 시점에 oldestDataUpdatedAt이 5분을 넘기면 캐시를 폐기하고 재조회한다.
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(
			trainAt("4016", 4, now.minusSeconds(295))
		));
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).status())
			.isEqualTo(RealtimeStatus.FRESH);
		int callsAfterCacheFill = provider.calls.get();
		clock.instant = now.plusSeconds(6); // cacheAge=6s(<=15s)이지만 dataUpdatedAt age=301s(>300s)
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(
			trainAt("4016", 4, clock.instant.minusSeconds(10))
		));
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).status())
			.isEqualTo(RealtimeStatus.FRESH);
		assertThat(provider.calls.get()).isEqualTo(callsAfterCacheFill + 1);
	}

	@Test
	@DisplayName("RealtimeProviderControl 킬스위치·429/5xx 서킷 브레이커·HALF-OPEN 단일 프로브·Micrometer 지표를 적용한다")
	void enforcesKillSwitchCircuitBreakerHalfOpenAndMetrics() throws Exception {
		MutableClock clock = new MutableClock(Instant.parse("2026-12-22T13:00:00Z"));
		RealtimeProviderControl control = new RealtimeProviderControl();
		SimpleMeterRegistry registry = new SimpleMeterRegistry();
		FakeProvider provider = new FakeProvider();
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider, clock, control, registry
		);

		// 1) 킬스위치 비활성화 시 provider 호출 없이 UNSUPPORTED(PROVIDER_DISABLED)
		control.disableProvider("seoul-metro-congestion", "MAINTENANCE");
		RealtimeTrainCongestionResult disabled = service.trainCongestion(
			new TrainCongestionQuery("seoul-4", null, null, "4016")
		);
		assertThat(disabled.status()).isEqualTo(RealtimeStatus.UNSUPPORTED);
		assertThat(disabled.fallbackCode()).isEqualTo("PROVIDER_DISABLED");
		assertThat(provider.calls).hasValue(0);
		control.enableProvider("seoul-metro-congestion");

		// 2) 429 quota 초과 -> 60초 서킷 개방
		provider.failure = new RealtimeProviderException("PROVIDER_QUOTA_EXCEEDED");
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_QUOTA_EXCEEDED");
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isEqualTo(1.0);
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_QUOTA_EXCEEDED");
		assertThat(provider.calls).hasValue(1);

		// 60초 경과 후 quota 서킷 닫힘 -> 게이지 0 확인 후 5회 연속 5xx/timeout으로 실패 서킷 개방
		clock.instant = clock.instant.plusSeconds(61);
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isZero();
		provider.failure = new RealtimeProviderException("PROVIDER_UNAVAILABLE");
		for (int i = 0; i < 5; i++) {
			assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
				.isEqualTo("PROVIDER_UNAVAILABLE");
		}
		assertThat(provider.calls).hasValue(6);
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isEqualTo(1.0);
		// 서킷 개방 중 추가 호출 차단
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_UNAVAILABLE");
		assertThat(provider.calls).hasValue(6);

		// 30초 경과 후 HALF-OPEN 프로브가 실패하면 실패 서킷이 즉시 다시 열린다.
		clock.instant = clock.instant.plusSeconds(30);
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isZero();
		provider.failure = new RealtimeProviderException("PROVIDER_TIMEOUT");
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_TIMEOUT");
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isEqualTo(1.0);
		assertThat(provider.calls).hasValue(7);

		// 다시 30초 경과 -> HALF-OPEN 단일 프로브 검증(동시 요청 거부 + 프로브 성공 시 서킷 닫힘)
		clock.instant = clock.instant.plusSeconds(30);
		provider.failure = null;
		provider.rows.put(TrainCongestionLine.LINE_4, List.of(
			trainAt("4016", 4, clock.instant.minusSeconds(10)),
			trainAt("4017", 4, clock.instant.minusSeconds(25)),
			trainAt("4018", 4, clock.instant.minusSeconds(5))
		));
		CountDownLatch probeEntered = new CountDownLatch(1);
		CountDownLatch releaseProbe = new CountDownLatch(1);
		provider.onEnter = probeEntered;
		provider.onRelease = releaseProbe;
		try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
			CompletableFuture<RealtimeTrainCongestionResult> probe = CompletableFuture.supplyAsync(
				() -> service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")), executor);
			assertThat(probeEntered.await(5, TimeUnit.SECONDS)).isTrue();
			RealtimeTrainCongestionResult rejected = service.trainCongestion(
				new TrainCongestionQuery("seoul-4", null, null, "4016"));
			assertThat(rejected.fallbackCode()).isEqualTo("PROVIDER_UNAVAILABLE");
			releaseProbe.countDown();
			assertThat(probe.get(5, TimeUnit.SECONDS).status()).isEqualTo(RealtimeStatus.FRESH);
		}
		assertThat(registry.get("easysubway.realtime.provider.circuit.open")
			.tag("provider", "seoul-metro-congestion").gauge().value()).isZero();
		assertThat(registry.get("easysubway.realtime.provider.calls")
			.tag("provider", "seoul-metro-congestion").counter().count()).isEqualTo(8.0);
		assertThat(registry.get("easysubway.realtime.provider.latency")
			.tag("provider", "seoul-metro-congestion").timer().count()).isEqualTo(8L);
		assertThat(registry.get("easysubway.realtime.provider.results")
			.tags("provider", "seoul-metro-congestion", "status", "fresh").counter().count()).isEqualTo(1.0);
		assertThat(registry.get("easysubway.realtime.provider.results")
			.tags("provider", "seoul-metro-congestion", "status", "unsupported").counter().count()).isEqualTo(1.0);
	}

	@Test
	@DisplayName("null/빈 입력·예기치 않은 런타임 예외·빈 스냅샷 재사용·시계 역행을 Fail-Closed로 처리한다")
	void handlesEdgeInputsUnexpectedExceptionsEmptyCacheAndClockRewind() {
		MutableClock clock = new MutableClock(Instant.parse("2026-12-22T13:00:00Z"));
		FakeProvider provider = new FakeProvider();
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(provider, clock);

		assertThat(service.trainCongestion(null).fallbackCode()).isEqualTo("UNSUPPORTED_LINE");
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "   ")).fallbackCode())
			.isEqualTo("TRAIN_NOT_FOUND");
		assertThat(TrainCongestionGatewayService.normalizeTrainNo(null)).isEmpty();
		assertThat(TrainCongestionGatewayService.normalizeTrainNo("k102")).isEqualTo("K102");

		// 빈 응답 스냅샷은 CACHE_TTL 내 재사용된다(oldestDataUpdatedAt == null).
		provider.rows.put(TrainCongestionLine.LINE_4, List.of());
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("EMPTY_PROVIDER_RESULT");
		clock.instant = clock.instant.plusSeconds(5);
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("EMPTY_PROVIDER_RESULT");
		assertThat(provider.calls).hasValue(1);

		// 시계가 캐시 시각 이전으로 역행하면 캐시를 무효화한다.
		clock.instant = clock.instant.minusSeconds(10);
		provider.runtimeFailure = new IllegalStateException("unexpected bug");
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_ERROR");
		assertThat(provider.calls).hasValue(2);

		// 미등록 providerCause와 null cause는 PROVIDER_ERROR로 닫는다.
		provider.runtimeFailure = null;
		provider.failure = new RealtimeProviderException("UNMAPPED_CAUSE");
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_ERROR");
		provider.failure = new RealtimeProviderException(null);
		assertThat(service.trainCongestion(new TrainCongestionQuery("seoul-4", null, null, "4016")).fallbackCode())
			.isEqualTo("PROVIDER_ERROR");
	}

	private static TrainCongestionTrain train(String trainNo, int carCount) {
		return trainAt(trainNo, carCount, Instant.parse("2026-12-22T12:59:30Z"));
	}

	private static TrainCongestionTrain trainAt(String trainNo, int carCount, Instant dataUpdatedAt) {
		List<TrainCarCongestion> cars = new ArrayList<>();
		String[] grades = {"여유", "보통", "주의", "혼잡"};
		for (int i = 1; i <= carCount; i++) {
			cars.add(new TrainCarCongestion(i, grades[(i - 1) % grades.length], 30.0 + i));
		}
		return new TrainCongestionTrain(
			trainNo,
			"상행",
			"상록수",
			"한대앞",
			dataUpdatedAt,
			cars
		);
	}

	private static void awaitWaitingIn(AtomicReference<Thread> threadRef, Class<?> owner)
		throws InterruptedException {
		long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
		while (System.nanoTime() < deadline) {
			Thread thread = threadRef.get();
			if (thread != null && thread.getState() == Thread.State.WAITING) {
				boolean inOwner = Arrays.stream(thread.getStackTrace())
					.anyMatch(frame -> frame.getClassName().equals(owner.getName()));
				if (inOwner) {
					return;
				}
			}
			Thread.sleep(1);
		}
		Thread thread = threadRef.get();
		throw new AssertionError("caller did not wait in " + owner.getSimpleName()
			+ ": thread=" + thread + " state=" + (thread == null ? "null" : thread.getState())
			+ " stack=" + (thread == null ? "null" : Arrays.toString(thread.getStackTrace())));
	}

	private static final class FakeProvider implements TrainCongestionProvider {
		final Map<TrainCongestionLine, List<TrainCongestionTrain>> rows = new ConcurrentHashMap<>();
		final Map<TrainCongestionLine, AtomicInteger> callsByLine = new ConcurrentHashMap<>();
		final AtomicInteger calls = new AtomicInteger();
		volatile RealtimeProviderException failure;
		volatile RuntimeException runtimeFailure;
		volatile Duration delay = Duration.ZERO;
		volatile CountDownLatch onEnter;
		volatile CountDownLatch onRelease;

		@Override
		public List<TrainCongestionTrain> fetchLine(TrainCongestionLine line) {
			calls.incrementAndGet();
			callsByLine.computeIfAbsent(line, ignored -> new AtomicInteger()).incrementAndGet();
			CountDownLatch enter = onEnter;
			CountDownLatch release = onRelease;
			if (enter != null) {
				enter.countDown();
			}
			if (release != null) {
				try {
					release.await(5, TimeUnit.SECONDS);
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
				}
			}
			if (!delay.isZero()) {
				try {
					Thread.sleep(delay.toMillis());
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
				}
			}
			if (runtimeFailure != null) {
				throw runtimeFailure;
			}
			if (failure != null) {
				throw failure;
			}
			return rows.getOrDefault(line, List.of());
		}
	}

	private static final class MutableClock extends Clock {
		private volatile Instant instant;

		private MutableClock(Instant initial) {
			this.instant = initial;
		}

		@Override
		public java.time.ZoneId getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public Clock withZone(java.time.ZoneId zone) {
			return this;
		}

		@Override
		public Instant instant() {
			return instant;
		}
	}
}
