package com.easysubway.usage.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNoException;

import com.easysubway.usage.application.port.out.RecordApiTrafficPort;
import com.easysubway.usage.application.port.out.RecordUserActivityPort;
import jakarta.servlet.FilterChain;
import java.security.Principal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.authority.AuthorityUtils;

@DisplayName("사용자 활동 기록 필터")
class UserActivityTrackingFilterTest {

	private static final Clock FIXED_CLOCK = Clock.fixed(
		Instant.parse("2026-06-17T00:00:00Z"),
		ZoneId.of("Asia/Seoul")
	);

	private final RecordingUserActivityPort port = new RecordingUserActivityPort();
	private final MutableClock clock = new MutableClock(FIXED_CLOCK.instant(), FIXED_CLOCK.getZone());
	private final TestTicker ticker = new TestTicker();
	private final UserActivityTrackingFilter filter = new UserActivityTrackingFilter(port, port, clock, ticker::nanoTime);

	@AfterEach
	void closeFilter() {
		filter.close();
	}

	@Test
	@DisplayName("성공한 인증 사용자 API 요청은 비동기로 활동·트래픽을 기록한다")
	void successfulAuthenticatedApiRequestRecordsActivity() throws Exception {
		MockHttpServletRequest request = apiRequest("/api/v1/reports", "anonymous-user-1");
		MockHttpServletResponse response = new MockHttpServletResponse();

		filter.doFilter(request, response, successfulChain(Duration.ofMillis(125)));
		assertThat(filter.flush(Duration.ofSeconds(5))).isTrue();

		assertThat(port.records)
			.extracting(record -> record.userId() + ":" + record.occurredAt())
			.containsExactly("anonymous-user-1:2026-06-17T09:00");
		assertThat(port.apiTrafficRecords)
			.extracting(record -> record.statusCode() + ":" + record.durationMillis() + ":" + record.occurredAt())
			.containsExactly("200:125:2026-06-17T09:00");
	}

	@Test
	@DisplayName("실패 응답은 API 오류율에 기록하고 활성 사용자 지표에서는 제외한다")
	void failedApiRequestsRecordTrafficAndSkipActiveUserMetric() throws Exception {
		filter.doFilter(
			apiRequest("/api/v1/reports", "anonymous-user-1"),
			new MockHttpServletResponse(),
			failingChain(Duration.ofMillis(480))
		);
		assertThat(filter.flush(Duration.ofSeconds(5))).isTrue();

		assertThat(port.records).isEmpty();
		assertThat(port.apiTrafficRecords)
			.extracting(record -> record.statusCode() + ":" + record.durationMillis() + ":" + record.occurredAt())
			.containsExactly("500:480:2026-06-17T09:00");
	}

	@Test
	@DisplayName("관리자 요청은 제외하고 일반 API 요청은 오류율에 기록한다")
	void adminRequestsAreIgnoredFromTrafficMetric() throws Exception {
		filter.doFilter(apiRequest("/admin/routes/searches/page", "admin-user"), new MockHttpServletResponse(), successfulChain(Duration.ofMillis(95)));
		filter.doFilter(apiRequest("/api/v1/reports", null), new MockHttpServletResponse(), successfulChain(Duration.ofMillis(110)));
		assertThat(filter.flush(Duration.ofSeconds(5))).isTrue();

		assertThat(port.records).isEmpty();
		assertThat(port.apiTrafficRecords)
			.extracting(record -> record.statusCode() + ":" + record.durationMillis() + ":" + record.occurredAt())
			.containsExactly("200:110:2026-06-17T09:00");
	}

	@Test
	@DisplayName("Spring Security anonymous 사용자의 API 요청은 기록하지 않는다")
	void anonymousAuthenticationIsIgnored() throws Exception {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/reports");
		request.setUserPrincipal(new AnonymousAuthenticationToken(
			"anonymous-key",
			"anonymousUser",
			AuthorityUtils.createAuthorityList("ROLE_ANONYMOUS")
		));

		filter.doFilter(request, new MockHttpServletResponse(), successfulChain(Duration.ofMillis(100)));
		assertThat(filter.flush(Duration.ofSeconds(5))).isTrue();

		assertThat(port.records).isEmpty();
	}

	@Test
	@DisplayName("같은 사용자의 같은 한국 날짜 반복 요청은 인메모리에서 중복 제거해 한 번만 DB에 기록하고 날짜가 바뀌면 다시 기록한다")
	void deduplicatesUserActivityPerDayInMemory() throws Exception {
		filter.doFilter(apiRequest("/api/v1/realtime/arrivals", "user-1"), new MockHttpServletResponse(), successfulChain(Duration.ofMillis(20)));
		filter.doFilter(apiRequest("/api/v1/trains/search", "user-1"), new MockHttpServletResponse(), successfulChain(Duration.ofMillis(30)));
		clock.advance(Duration.ofHours(24));
		filter.doFilter(apiRequest("/api/v1/realtime/arrivals", "user-1"), new MockHttpServletResponse(), successfulChain(Duration.ofMillis(25)));
		assertThat(filter.flush(Duration.ofSeconds(5))).isTrue();

		assertThat(port.apiTrafficRecords).hasSize(3);
		assertThat(port.records)
			.extracting(record -> record.userId() + ":" + record.occurredAt().toLocalDate())
			.containsExactly("user-1:2026-06-17", "user-1:2026-06-18");
	}

	@Test
	@DisplayName("DB 쓰기가 지연되거나 예외를 던져도 /api/v1/realtime·/api/v1/trains 요청은 블로킹되거나 실패하지 않는다")
	void hotPathNeverBlocksOrFailsWhenAnalyticsDbStallsOrThrows() throws Exception {
		CountDownLatch dbStarted = new CountDownLatch(1);
		CountDownLatch releaseDb = new CountDownLatch(1);
		AtomicBoolean shouldFail = new AtomicBoolean(true);
		RecordUserActivityPort failingActivityPort = (userId, occurredAt) -> {
			if (shouldFail.get()) {
				throw new IllegalStateException("analytics db down");
			}
		};
		RecordApiTrafficPort slowThenFailingTrafficPort = (statusCode, durationMillis, occurredAt) -> {
			dbStarted.countDown();
			try {
				releaseDb.await(5, TimeUnit.SECONDS);
			} catch (InterruptedException exception) {
				Thread.currentThread().interrupt();
			}
			if (shouldFail.get()) {
				throw new IllegalStateException("analytics db write failed");
			}
		};
		try (var asyncFilter = new UserActivityTrackingFilter(
			failingActivityPort, slowThenFailingTrafficPort, clock, ticker::nanoTime, 4, 16, true
		)) {
			// 요청은 DB 래치가 풀리기 전에 즉시 완료되어야 한다.
			assertThatNoException().isThrownBy(() -> asyncFilter.doFilter(
				apiRequest("/api/v1/realtime/arrivals", "user-1"),
				new MockHttpServletResponse(),
				successfulChain(Duration.ofMillis(12))
			));
			assertThat(dbStarted.await(5, TimeUnit.SECONDS)).isTrue();
			releaseDb.countDown();
			assertThat(asyncFilter.flush(Duration.ofSeconds(5))).isTrue();

			// 실패 후에도 워커 스레드는 살아 있고 다음 요청을 정상 처리한다.
			shouldFail.set(false);
			assertThatNoException().isThrownBy(() -> asyncFilter.doFilter(
				apiRequest("/api/v1/trains/search", "user-1"),
				new MockHttpServletResponse(),
				successfulChain(Duration.ofMillis(15))
			));
			assertThat(asyncFilter.flush(Duration.ofSeconds(5))).isTrue();
		}
	}

	@Test
	@DisplayName("유한 큐가 가득 차면 요청을 막지 않고 초과 이벤트를 드롭한다")
	void dropsEventsWhenBoundedQueueIsFull() throws Exception {
		try (var boundedFilter = new UserActivityTrackingFilter(
			port, port, clock, ticker::nanoTime, 1, 16, false
		)) {
			boundedFilter.doFilter(
				apiRequest("/api/v1/realtime/arrivals", "user-1"),
				new MockHttpServletResponse(),
				successfulChain(Duration.ofMillis(10))
			);
			// 큐 용량이 1이므로 apiTraffic 1건이 큐에 들어가고 userActivity 1건은 드롭된다.
			assertThat(boundedFilter.droppedEventCount()).isEqualTo(1L);
			boundedFilter.drainAvailable();
			assertThat(port.apiTrafficRecords).hasSize(1);
			assertThat(port.records).isEmpty();

			// 드롭된 userActivity는 중복 캐시에서 해제되었으므로 큐가 빈 뒤 다음 요청에서 기록된다.
			boundedFilter.doFilter(
				apiRequest("/api/v1/realtime/arrivals", "user-1"),
				new MockHttpServletResponse(),
				successfulChain(Duration.ofMillis(15))
			);
			assertThat(boundedFilter.droppedEventCount()).isEqualTo(2L);
		}
	}

	private static MockHttpServletRequest apiRequest(String path, String userId) {
		MockHttpServletRequest request = new MockHttpServletRequest("GET", path);
		if (userId != null) {
			request.setUserPrincipal((Principal) () -> userId);
		}
		return request;
	}

	private FilterChain successfulChain(Duration duration) {
		return (request, response) -> ticker.advance(duration);
	}

	private FilterChain failingChain(Duration duration) {
		return (request, response) -> {
			ticker.advance(duration);
			((MockHttpServletResponse) response).setStatus(500);
		};
	}

	private static final class RecordingUserActivityPort implements RecordUserActivityPort, RecordApiTrafficPort {

		private final List<Record> records = new CopyOnWriteArrayList<>();
		private final List<ApiTrafficRecord> apiTrafficRecords = new CopyOnWriteArrayList<>();

		@Override
		public void recordUserActivity(String userId, LocalDateTime occurredAt) {
			records.add(new Record(userId, occurredAt));
		}

		@Override
		public void recordApiTraffic(int statusCode, long durationMillis, LocalDateTime occurredAt) {
			apiTrafficRecords.add(new ApiTrafficRecord(statusCode, durationMillis, occurredAt));
		}
	}

	private static final class MutableClock extends Clock {

		private Instant instant;
		private final ZoneId zone;

		private MutableClock(Instant instant, ZoneId zone) {
			this.instant = instant;
			this.zone = zone;
		}

		@Override
		public ZoneId getZone() {
			return zone;
		}

		@Override
		public Clock withZone(ZoneId zone) {
			return new MutableClock(instant, zone);
		}

		@Override
		public Instant instant() {
			return instant;
		}

		private void advance(Duration duration) {
			instant = instant.plus(duration);
		}
	}

	private static final class TestTicker {

		private long nanos;

		private long nanoTime() {
			return nanos;
		}

		private void advance(Duration duration) {
			nanos += duration.toNanos();
		}
	}

	private record Record(String userId, LocalDateTime occurredAt) {
	}

	private record ApiTrafficRecord(int statusCode, long durationMillis, LocalDateTime occurredAt) {
	}
}
