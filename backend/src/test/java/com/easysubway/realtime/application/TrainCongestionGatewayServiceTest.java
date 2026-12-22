package com.easysubway.realtime.application;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.realtime.domain.TrainCongestionLine;
import com.easysubway.realtime.domain.TrainCongestionTrain;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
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
		provider.delay = Duration.ofMillis(50);
		TrainCongestionGatewayService service = new TrainCongestionGatewayService(
			provider,
			Clock.fixed(Instant.parse("2026-12-22T13:00:00Z"), ZoneOffset.UTC)
		);
		List<Thread> threads = new ArrayList<>();
		List<RealtimeTrainCongestionResult> results = java.util.Collections.synchronizedList(new ArrayList<>());
		for (int i = 0; i < 4; i++) {
			Thread thread = new Thread(() -> results.add(service.trainCongestion(
				new TrainCongestionQuery("seoul-4", null, null, "4016")
			)));
			threads.add(thread);
			thread.start();
		}
		for (Thread thread : threads) {
			thread.join();
		}

		assertThat(results).hasSize(4).allMatch(result -> result.status() == RealtimeStatus.FRESH);
		assertThat(provider.callsByLine.get(TrainCongestionLine.LINE_4)).hasValue(1);
	}

	private static TrainCongestionTrain train(String trainNo, int carCount) {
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
			Instant.parse("2026-12-22T12:59:30Z"),
			cars
		);
	}

	private static final class FakeProvider implements TrainCongestionProvider {
		final Map<TrainCongestionLine, List<TrainCongestionTrain>> rows = new ConcurrentHashMap<>();
		final Map<TrainCongestionLine, AtomicInteger> callsByLine = new ConcurrentHashMap<>();
		final AtomicInteger calls = new AtomicInteger();
		volatile RealtimeProviderException failure;
		volatile Duration delay = Duration.ZERO;

		@Override
		public List<TrainCongestionTrain> fetchLine(TrainCongestionLine line) {
			calls.incrementAndGet();
			callsByLine.computeIfAbsent(line, ignored -> new AtomicInteger()).incrementAndGet();
			if (!delay.isZero()) {
				try {
					Thread.sleep(delay.toMillis());
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
				}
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
