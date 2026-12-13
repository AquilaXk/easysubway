package com.easysubway.common.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class EdgeRateLimitFilterTest {

	private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();
	private static final Instant FIXED_INSTANT = Instant.parse("2026-12-14T00:00:00Z");

	@Test
	void disabledFilterPassesAllRequestsWithoutLimiting() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(false, 16, TrustedClientIpResolver.directOnly(), clock);

		for (int i = 0; i < 40; i++) {
			MockHttpServletRequest request = request("POST", "/api/v1/report-uploads", "203.0.113.10");
			MockHttpServletResponse response = new MockHttpServletResponse();
			filter.doFilter(request, response, new MockFilterChain());
			assertThat(response.getStatus()).isEqualTo(200);
		}
	}

	@Test
	void resolvesExactZonesMatchingLegacyNginxContract() {
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/actuator/health/readiness")).isNull();
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/actuator/health/liveness")).isNull();
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/actuator/prometheus")).isNull();
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v3/journeys/search"))
			.isEqualTo(EdgeRateLimitFilter.Zone.JOURNEY);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v3/journeys/session"))
			.isEqualTo(EdgeRateLimitFilter.Zone.JOURNEY);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v3/station-timetables/search"))
			.isEqualTo(EdgeRateLimitFilter.Zone.JOURNEY);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v1/report-uploads"))
			.isEqualTo(EdgeRateLimitFilter.Zone.UPLOAD);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v1/report-uploads/abc"))
			.isEqualTo(EdgeRateLimitFilter.Zone.UPLOAD);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/api/v1/reports"))
			.isEqualTo(EdgeRateLimitFilter.Zone.UPLOAD);
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/api/v1/reports/123"))
			.isEqualTo(EdgeRateLimitFilter.Zone.UPLOAD);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/admin/login"))
			.isEqualTo(EdgeRateLimitFilter.Zone.LOGIN);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/operator/login"))
			.isEqualTo(EdgeRateLimitFilter.Zone.LOGIN);
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/internal/v1/journey/readiness/active"))
			.isEqualTo(EdgeRateLimitFilter.Zone.READINESS_ACTIVE);
		assertThat(EdgeRateLimitFilter.resolveZone("POST", "/internal/v1/journey/readiness/active"))
			.isEqualTo(EdgeRateLimitFilter.Zone.API);
		assertThat(EdgeRateLimitFilter.resolveZone("GET", "/api/v1/stations"))
			.isEqualTo(EdgeRateLimitFilter.Zone.API);
	}

	@Test
	void enforcesJourneyBurstAndRefillWithJourneyErrorV1Contract() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 128, TrustedClientIpResolver.directOnly(), clock);

		// 5r/s burst=10 -> 11 instantaneous requests allowed, 12th rejected with 429 ROUTE_RATE_LIMITED
		for (int i = 0; i < 11; i++) {
			MockHttpServletResponse response = execute(filter, request("POST", "/api/v3/journeys/search", "198.51.100.7"));
			assertThat(response.getStatus()).isEqualTo(200);
		}

		MockHttpServletResponse rejected = execute(filter, request("POST", "/api/v3/journeys/search", "198.51.100.7"));
		assertThat(rejected.getStatus()).isEqualTo(429);
		assertThat(rejected.getHeader("Retry-After")).isEqualTo("1");
		assertThat(rejected.getHeader("Cache-Control")).isEqualTo("no-store");
		assertThat(rejected.getContentType()).startsWith("application/json");

		JsonNode json = OBJECT_MAPPER.readTree(rejected.getContentAsByteArray());
		assertThat(json.get("contractVersion").asText()).isEqualTo("JOURNEY_ERROR_V1");
		assertThat(json.get("requestId").asText()).isEqualTo("00000000000000000000000000");
		assertThat(json.get("code").asText()).isEqualTo("ROUTE_RATE_LIMITED");
		assertThat(json.get("retryable").asBoolean()).isTrue();
		assertThat(json.get("occurredAt").asText()).isEqualTo("2026-12-14T00:00:00Z");

		// Advancing by one 200ms slot refills 1 request
		clock.advance(Duration.ofMillis(200));
		MockHttpServletResponse recovered = execute(filter, request("POST", "/api/v3/journeys/search", "198.51.100.7"));
		assertThat(recovered.getStatus()).isEqualTo(200);
	}

	@Test
	void enforcesUploadLoginReadinessAndApiZoneCapsSeparately() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 128, TrustedClientIpResolver.directOnly(), clock);

		// UPLOAD: 1r/s burst=5 -> 6 allowed, 7th rejected
		for (int i = 0; i < 6; i++) {
			assertThat(execute(filter, request("POST", "/api/v1/report-uploads", "203.0.113.1")).getStatus()).isEqualTo(200);
		}
		assertThat(execute(filter, request("POST", "/api/v1/report-uploads", "203.0.113.1")).getStatus()).isEqualTo(429);

		// LOGIN: 10r/m burst=5 -> 6 allowed, 7th rejected with Retry-After=6
		for (int i = 0; i < 6; i++) {
			assertThat(execute(filter, request("POST", "/admin/login", "203.0.113.2")).getStatus()).isEqualTo(200);
		}
		MockHttpServletResponse loginRejected = execute(filter, request("POST", "/admin/login", "203.0.113.2"));
		assertThat(loginRejected.getStatus()).isEqualTo(429);
		assertThat(loginRejected.getHeader("Retry-After")).isEqualTo("6");

		// READINESS_ACTIVE GET: 20r/s burst=20 -> 21 allowed, 22nd rejected
		for (int i = 0; i < 21; i++) {
			assertThat(execute(filter, request("GET", "/internal/v1/journey/readiness/active", "203.0.113.3")).getStatus())
				.isEqualTo(200);
		}
		assertThat(execute(filter, request("GET", "/internal/v1/journey/readiness/active", "203.0.113.3")).getStatus())
			.isEqualTo(429);

		// API default: 20r/s burst=30 -> 31 allowed, 32nd rejected
		for (int i = 0; i < 31; i++) {
			assertThat(execute(filter, request("GET", "/api/v1/stations", "203.0.113.4")).getStatus()).isEqualTo(200);
		}
		assertThat(execute(filter, request("GET", "/api/v1/stations", "203.0.113.4")).getStatus()).isEqualTo(429);

		// HEAD returns 429 without body
		MockHttpServletResponse headRejected = execute(filter, request("HEAD", "/api/v1/stations", "203.0.113.4"));
		assertThat(headRejected.getStatus()).isEqualTo(429);
		assertThat(headRejected.getContentAsByteArray()).isEmpty();
	}

	@Test
	void exemptsHealthAndPrometheusEndpointsFromLimiting() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 16, TrustedClientIpResolver.directOnly(), clock);

		for (String path : List.of("/actuator/health/readiness", "/actuator/health/liveness", "/actuator/prometheus")) {
			for (int i = 0; i < 50; i++) {
				assertThat(execute(filter, request("GET", path, "10.42.0.9")).getStatus()).isEqualTo(200);
			}
		}
	}

	@Test
	void isolatesClientsViaTrustedProxyCidrAndIgnoresUntrustedXffSpoofing() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		TrustedClientIpResolver resolver = TrustedClientIpResolver.fromCidrs("10.42.0.0/16");
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 128, resolver, clock);

		// Caddy pod (10.42.0.15) forwards two distinct clients -> independent buckets
		for (int i = 0; i < 6; i++) {
			MockHttpServletRequest req = request("POST", "/api/v1/report-uploads", "10.42.0.15");
			req.addHeader("X-Forwarded-For", "198.51.100.1");
			assertThat(execute(filter, req).getStatus()).isEqualTo(200);
		}
		MockHttpServletRequest clientOneBlocked = request("POST", "/api/v1/report-uploads", "10.42.0.15");
		clientOneBlocked.addHeader("X-Forwarded-For", "198.51.100.1");
		assertThat(execute(filter, clientOneBlocked).getStatus()).isEqualTo(429);

		MockHttpServletRequest clientTwoAllowed = request("POST", "/api/v1/report-uploads", "10.42.0.15");
		clientTwoAllowed.addHeader("X-Forwarded-For", "198.51.100.2");
		assertThat(execute(filter, clientTwoAllowed).getStatus()).isEqualTo(200);

		// Untrusted peer cannot evade limits by spoofing X-Forwarded-For
		for (int i = 0; i < 6; i++) {
			MockHttpServletRequest spoofed = request("POST", "/api/v1/report-uploads", "203.0.113.99");
			spoofed.addHeader("X-Forwarded-For", "198.51.100." + (10 + i));
			assertThat(execute(filter, spoofed).getStatus()).isEqualTo(200);
		}
		MockHttpServletRequest spoofedBlocked = request("POST", "/api/v1/report-uploads", "203.0.113.99");
		spoofedBlocked.addHeader("X-Forwarded-For", "198.51.100.99");
		assertThat(execute(filter, spoofedBlocked).getStatus()).isEqualTo(429);
	}

	@Test
	void enforcesPerClientConcurrentConnectionCapAndReleasesOnException() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 128, TrustedClientIpResolver.directOnly(), clock);

		// Upload zone has maxConnections = 10. Hold 10 concurrent API requests (which share per-client conn cap).
		CountDownLatch allEntered = new CountDownLatch(10);
		CountDownLatch releaseGate = new CountDownLatch(1);
		ExecutorService executor = Executors.newFixedThreadPool(10);
		List<Future<Integer>> futures = new ArrayList<>();
		try {
			FilterChain blockingChain = (req, res) -> {
				allEntered.countDown();
				try {
					assertThat(releaseGate.await(5, TimeUnit.SECONDS)).isTrue();
				} catch (InterruptedException interrupted) {
					Thread.currentThread().interrupt();
				}
			};
			for (int i = 0; i < 10; i++) {
				futures.add(executor.submit(() -> {
					MockHttpServletResponse res = new MockHttpServletResponse();
					filter.doFilter(request("GET", "/api/v1/stations", "198.51.100.55"), res, blockingChain);
					return res.getStatus();
				}));
			}
			assertThat(allEntered.await(5, TimeUnit.SECONDS)).isTrue();

			// 11th concurrent request to upload zone (cap 10) must be rejected immediately with 429
			MockHttpServletResponse rejected = execute(filter, request("POST", "/api/v1/report-uploads", "198.51.100.55"));
			assertThat(rejected.getStatus()).isEqualTo(429);

			releaseGate.countDown();
			for (Future<Integer> future : futures) {
				assertThat(future.get(5, TimeUnit.SECONDS)).isEqualTo(200);
			}
		} finally {
			releaseGate.countDown();
			executor.shutdownNow();
		}

		// Downstream exception still releases connection slot
		AtomicInteger calls = new AtomicInteger();
		FilterChain throwingChain = (req, res) -> {
			calls.incrementAndGet();
			throw new ServletException("boom");
		};
		for (int i = 0; i < 12; i++) {
			clock.advance(Duration.ofSeconds(1));
			assertThatThrownBy(() ->
				filter.doFilter(request("POST", "/api/v1/report-uploads", "198.51.100.77"), new MockHttpServletResponse(), throwingChain)
			).isInstanceOf(ServletException.class);
		}
		assertThat(calls.get()).isEqualTo(12);
	}

	@Test
	void failsClosedWhenConnectionTableIsSaturated() {
		EdgeRateLimitFilter.ConnectionTracker tracker = new EdgeRateLimitFilter.ConnectionTracker(2);
		assertThat(tracker.tryAcquire("ip:1.1.1.1", 5)).isTrue();
		assertThat(tracker.tryAcquire("ip:2.2.2.2", 5)).isTrue();
		assertThat(tracker.tryAcquire("ip:3.3.3.3", 5)).isFalse();
		assertThat(tracker.activeClientCount()).isEqualTo(2);
		tracker.release("ip:1.1.1.1");
		assertThat(tracker.activeClientCount()).isEqualTo(1);
		assertThat(tracker.tryAcquire("ip:3.3.3.3", 5)).isTrue();
	}

	@Test
	void sweepsExpiredEntriesBehindActiveHeadAndFailsClosedWhenZoneTableIsSaturated() throws Exception {
		MutableClock clock = new MutableClock(FIXED_INSTANT);
		EdgeRateLimitFilter filter = new EdgeRateLimitFilter(true, 2, TrustedClientIpResolver.directOnly(), clock);

		// LOGIN zone: interval=6s, burst=5 -> 6 requests by client A sets tat=+36s (active head)
		for (int i = 0; i < 6; i++) {
			assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.1")).getStatus()).isEqualTo(200);
		}
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.1")).getStatus()).isEqualTo(429);

		// Client B sends 1 request at t=+1s -> tat=+7s (expires at t=+7s while client A remains active until +36s)
		clock.advance(Duration.ofSeconds(1));
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.2")).getStatus()).isEqualTo(200);

		// Table is saturated with 2 active clients: new client C must Fail-Closed (429) without evicting active client A
		MockHttpServletResponse saturatedReject = execute(filter, request("POST", "/admin/login", "198.51.100.3"));
		assertThat(saturatedReject.getStatus()).isEqualTo(429);
		assertThat(saturatedReject.getHeader("Retry-After")).isEqualTo("1");
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.1")).getStatus()).isEqualTo(429);

		// Advance to t=+10s: client B (tat=+7s) is expired behind active head client A (tat=+36s)
		clock.advance(Duration.ofSeconds(9));
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.3")).getStatus()).isEqualTo(200);

		// Client A must still retain its active bucket (only 1 refilled slot allowed at t=+10s, 2nd rejected)
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.1")).getStatus()).isEqualTo(200);
		assertThat(execute(filter, request("POST", "/admin/login", "198.51.100.1")).getStatus()).isEqualTo(429);
	}

	@Test
	void rejectsNonPositiveMaxKeys() {
		assertThatThrownBy(() -> new EdgeRateLimitFilter(true, 0, TrustedClientIpResolver.directOnly(), Clock.systemUTC()))
			.isInstanceOf(IllegalArgumentException.class);
	}

	private static MockHttpServletRequest request(String method, String path, String remoteAddr) {
		MockHttpServletRequest req = new MockHttpServletRequest(method, path);
		req.setRemoteAddr(remoteAddr);
		return req;
	}

	private static MockHttpServletResponse execute(EdgeRateLimitFilter filter, MockHttpServletRequest request)
		throws ServletException, IOException {
		MockHttpServletResponse response = new MockHttpServletResponse();
		filter.doFilter(request, response, new MockFilterChain());
		return response;
	}

	private static final class MutableClock extends Clock {
		private Instant current;

		private MutableClock(Instant initial) {
			this.current = initial;
		}

		void advance(Duration delta) {
			current = current.plus(delta);
		}

		@Override
		public ZoneId getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public Clock withZone(ZoneId zone) {
			return this;
		}

		@Override
		public Instant instant() {
			return current;
		}
	}
}
