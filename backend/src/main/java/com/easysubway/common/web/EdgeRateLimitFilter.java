package com.easysubway.common.web;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.EnumMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.util.UrlPathHelper;

/**
 * Enforces the per-path rate limit, per-client concurrent connection limit, and
 * {@code 429 ROUTE_RATE_LIMITED} ({@code JOURNEY_ERROR_V1}) JSON response contract
 * originally defined in {@code infra/nginx/host-easysubway.conf.template} for k3s
 * deployments where the edge proxy (vanilla Caddy behind Cloudflare Tunnel) delegates
 * rate/connection enforcement after verifying {@code CF-Connecting-IP}.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
final class EdgeRateLimitFilter extends OncePerRequestFilter {

	// 실측·안전 상한: 호스트 메모리 고갈(IP 스프레이 OOM) 방지를 위해 클라이언트 키 테이블 상한을 65,536으로 고정한다.
	static final int MAX_ALLOWED_KEYS = 65_536;
	static final int DEFAULT_MAX_KEYS = 16_384;
	private static final String ZERO_REQUEST_ID = "00000000000000000000000000";
	private static final int EXPIRY_SWEEP_BUDGET = 4;

	private final boolean enabled;
	private final TrustedClientIpResolver clientIpResolver;
	private final Clock clock;
	private final ConnectionTracker connectionTracker;
	private final Map<Zone, GcraZoneLimiter> zoneLimiters;

	@Autowired
	EdgeRateLimitFilter(
		@Value("${easysubway.edge-rate-limit.enabled:false}") boolean enabled,
		@Value("${easysubway.edge-rate-limit.max-keys:16384}") int maxKeys,
		@Value("${easysubway.auth.client-ip.trusted-proxies:}") String trustedProxies,
		ObjectProvider<Clock> clockProvider
	) {
		this(
			enabled,
			maxKeys,
			TrustedClientIpResolver.fromCidrs(trustedProxies),
			clockProvider.getIfAvailable(Clock::systemUTC)
		);
	}

	EdgeRateLimitFilter(
		boolean enabled,
		int maxKeys,
		TrustedClientIpResolver clientIpResolver,
		Clock clock
	) {
		if (maxKeys < 1) {
			throw new IllegalArgumentException("maxKeys must be positive");
		}
		int boundedMaxKeys = Math.min(maxKeys, MAX_ALLOWED_KEYS);
		this.enabled = enabled;
		this.clientIpResolver = clientIpResolver == null ? TrustedClientIpResolver.directOnly() : clientIpResolver;
		this.clock = clock == null ? Clock.systemUTC() : clock;
		this.connectionTracker = new ConnectionTracker(boundedMaxKeys);
		EnumMap<Zone, GcraZoneLimiter> map = new EnumMap<>(Zone.class);
		for (Zone zone : Zone.values()) {
			map.put(zone, new GcraZoneLimiter(zone.intervalNanos, zone.burst, boundedMaxKeys));
		}
		this.zoneLimiters = map;
	}

	@Override
	protected void doFilterInternal(
		HttpServletRequest request,
		HttpServletResponse response,
		FilterChain filterChain
	) throws ServletException, IOException {
		if (!enabled) {
			filterChain.doFilter(request, response);
			return;
		}

		String path = UrlPathHelper.defaultInstance.getPathWithinApplication(request);
		Zone zone = resolveZone(request.getMethod(), path);
		if (zone == null) {
			filterChain.doFilter(request, response);
			return;
		}

		String clientIp = clientIpResolver.resolve(request);
		String clientKey = TrustedClientIpResolver.UNKNOWN.equals(clientIp) ? "unknown" : "ip:" + clientIp;

		if (!connectionTracker.tryAcquire(clientKey, zone.maxConnections)) {
			rejectRateLimited(request, response, 1L, clock.instant());
			return;
		}

		try {
			Instant now = clock.instant();
			long retryAfterSeconds = zoneLimiters.get(zone).tryAcquire(clientKey, toEpochNanos(now));
			if (retryAfterSeconds > 0L) {
				rejectRateLimited(request, response, retryAfterSeconds, now);
				return;
			}
			filterChain.doFilter(request, response);
		} finally {
			connectionTracker.release(clientKey);
		}
	}

	static Zone resolveZone(String method, String path) {
		if (path == null || path.isEmpty()) {
			return Zone.API;
		}
		if ("/actuator/health/readiness".equals(path)
			|| "/actuator/health/liveness".equals(path)
			|| "/actuator/prometheus".equals(path)) {
			return null;
		}
		if ("/api/v3/station-timetables/search".equals(path) || path.startsWith("/api/v3/journeys/")) {
			return Zone.JOURNEY;
		}
		if ("/api/v1/report-uploads".equals(path)
			|| path.startsWith("/api/v1/report-uploads/")
			|| "/api/v1/reports".equals(path)
			|| path.startsWith("/api/v1/reports/")) {
			return Zone.UPLOAD;
		}
		if ("/admin/login".equals(path) || "/operator/login".equals(path)) {
			return Zone.LOGIN;
		}
		if ("/internal/v1/journey/readiness/active".equals(path) && HttpMethod.GET.matches(method)) {
			return Zone.READINESS_ACTIVE;
		}
		return Zone.API;
	}

	private static long toEpochNanos(Instant instant) {
		return instant.getEpochSecond() * 1_000_000_000L + instant.getNano();
	}

	private static void rejectRateLimited(
		HttpServletRequest request,
		HttpServletResponse response,
		long retryAfterSeconds,
		Instant now
	) throws IOException {
		response.setStatus(HttpStatus.TOO_MANY_REQUESTS.value());
		response.setHeader(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1L, retryAfterSeconds)));
		response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
		response.setContentType(MediaType.APPLICATION_JSON_VALUE);
		response.setCharacterEncoding(StandardCharsets.UTF_8.name());
		if (HttpMethod.HEAD.matches(request.getMethod())) {
			return;
		}
		String occurredAt = DateTimeFormatter.ISO_INSTANT.format(now.truncatedTo(ChronoUnit.SECONDS));
		String body = "{\"contractVersion\":\"JOURNEY_ERROR_V1\","
			+ "\"requestId\":\"" + ZERO_REQUEST_ID + "\","
			+ "\"code\":\"ROUTE_RATE_LIMITED\","
			+ "\"retryable\":true,"
			+ "\"occurredAt\":\"" + occurredAt + "\"}";
		response.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
	}

	/**
	 * Matches {@code infra/nginx/host-easysubway.conf.template} zone rates, bursts, and connection caps.
	 */
	enum Zone {
		// 실측·계약 상수: infra/nginx/host-easysubway.conf.template (5r/s burst=10 conn=25)
		JOURNEY(200_000_000L, 10, 25),
		// 실측·계약 상수: infra/nginx/host-easysubway.conf.template (1r/s burst=5 conn=10)
		UPLOAD(1_000_000_000L, 5, 10),
		// 실측·계약 상수: infra/nginx/host-easysubway.conf.template (10r/m burst=5 conn=10)
		LOGIN(6_000_000_000L, 5, 10),
		// 실측·계약 상수: infra/nginx/host-easysubway.conf.template (20r/s burst=20 conn=25)
		READINESS_ACTIVE(50_000_000L, 20, 25),
		// 실측·계약 상수: infra/nginx/host-easysubway.conf.template (20r/s burst=30 conn=25)
		API(50_000_000L, 30, 25);

		final long intervalNanos;
		final int burst;
		final int maxConnections;

		Zone(long intervalNanos, int burst, int maxConnections) {
			this.intervalNanos = intervalNanos;
			this.burst = burst;
			this.maxConnections = maxConnections;
		}
	}

	/**
	 * O(1) GCRA (leaky-bucket nodelay) per-zone rate limiter with bounded LRU storage.
	 */
	static final class GcraZoneLimiter {

		private final long intervalNanos;
		private final long burstAllowanceNanos;
		private final int maxKeys;
		private final LinkedHashMap<String, Long> tatByClient;

		GcraZoneLimiter(long intervalNanos, int burst, int maxKeys) {
			this.intervalNanos = intervalNanos;
			this.burstAllowanceNanos = (long) burst * intervalNanos;
			this.maxKeys = maxKeys;
			this.tatByClient = new LinkedHashMap<>(Math.min(maxKeys, 256), 0.75f, true);
		}

		synchronized long tryAcquire(String clientKey, long nowNanos) {
			evictExpiredHead(nowNanos, EXPIRY_SWEEP_BUDGET);
			Long existingTat = tatByClient.get(clientKey);
			long tat = existingTat == null ? nowNanos : existingTat;
			long allowAt = tat - burstAllowanceNanos;
			if (nowNanos < allowAt) {
				long retryNanos = allowAt - nowNanos;
				return Math.max(1L, (retryNanos + 999_999_999L) / 1_000_000_000L);
			}
			if (existingTat == null && tatByClient.size() >= maxKeys) {
				evictExpiredHead(nowNanos, maxKeys);
				if (tatByClient.size() >= maxKeys) {
					Iterator<Map.Entry<String, Long>> iterator = tatByClient.entrySet().iterator();
					if (iterator.hasNext()) {
						iterator.next();
						iterator.remove();
					}
				}
			}
			long nextTat = Math.max(tat, nowNanos) + intervalNanos;
			tatByClient.put(clientKey, nextTat);
			return 0L;
		}

		private void evictExpiredHead(long nowNanos, int budget) {
			int removed = 0;
			Iterator<Map.Entry<String, Long>> iterator = tatByClient.entrySet().iterator();
			while (iterator.hasNext() && removed < budget) {
				if (iterator.next().getValue() > nowNanos) {
					break;
				}
				iterator.remove();
				removed++;
			}
		}
	}

	/**
	 * Per-client concurrent in-flight connection limiter with Fail-Closed table saturation guard.
	 */
	static final class ConnectionTracker {

		private final int maxKeys;
		private final Map<String, Integer> activeByClient;

		ConnectionTracker(int maxKeys) {
			this.maxKeys = maxKeys;
			this.activeByClient = new LinkedHashMap<>(Math.min(maxKeys, 256), 0.75f);
		}

		synchronized boolean tryAcquire(String clientKey, int maxConnections) {
			Integer current = activeByClient.get(clientKey);
			if (current == null) {
				if (activeByClient.size() >= maxKeys) {
					return false;
				}
				activeByClient.put(clientKey, 1);
				return true;
			}
			if (current >= maxConnections) {
				return false;
			}
			activeByClient.put(clientKey, current + 1);
			return true;
		}

		synchronized void release(String clientKey) {
			Integer current = activeByClient.get(clientKey);
			if (current == null) {
				return;
			}
			if (current <= 1) {
				activeByClient.remove(clientKey);
			} else {
				activeByClient.put(clientKey, current - 1);
			}
		}

		synchronized int activeClientCount() {
			return activeByClient.size();
		}
	}
}
