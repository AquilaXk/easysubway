package com.easysubway.usage.adapter.in.web;

import com.easysubway.common.time.BusinessTime;
import com.easysubway.usage.application.port.out.RecordApiTrafficPort;
import com.easysubway.usage.application.port.out.RecordUserActivityPort;
import com.google.common.cache.Cache;
import com.google.common.cache.CacheBuilder;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.security.Principal;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.authentication.AuthenticationTrustResolver;
import org.springframework.security.authentication.AuthenticationTrustResolverImpl;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * API 트래픽·일별 활성 사용자 이벤트를 비동기 유한 큐로 버퍼링해 기록한다.
 *
 * <p>서블릿 핫패스({@code /api/v1/realtime/**}, {@code /api/v1/trains/**} 등)에서 동기 DB INSERT를 수행하지
 * 않으며, 큐가 가득 차거나 DB 쓰기가 실패해도 요청 응답을 지연시키거나 실패시키지 않는다.
 * 동일 {@code (userId, activityDate)} 활성 사용자 기록은 유한 LRU 집합으로 중복 제거 후 비동기 저장한다.
 */
@Component
class UserActivityTrackingFilter extends OncePerRequestFilter implements AutoCloseable {

	private static final Logger log = LoggerFactory.getLogger(UserActivityTrackingFilter.class);
	private static final String API_PREFIX = "/api/v1/";
	// 휴리스틱 상수: 단기 트래픽 급증 흡수용 유한 이벤트 큐 용량(초과 시 드롭).
	static final int DEFAULT_QUEUE_CAPACITY = 4_096;
	// 휴리스틱 상수: 일별 (userId, activityDate) 중복 INSERT 방지용 유한 LRU 집합 크기.
	static final int DEFAULT_DEDUP_CAPACITY = 16_384;

	private final RecordUserActivityPort recordUserActivityPort;
	private final RecordApiTrafficPort recordApiTrafficPort;
	private final Clock clock;
	private final LongSupplier nanoTimeSupplier;
	private final AuthenticationTrustResolver authenticationTrustResolver;
	private final BlockingQueue<TrackingEvent> eventQueue;
	private final Cache<UserActivityDayKey, Boolean> seenUserActivityDays;
	private final AtomicBoolean running = new AtomicBoolean(true);
	private final AtomicLong droppedEventCount = new AtomicLong();
	private final Thread workerThread;

	@Autowired
	UserActivityTrackingFilter(
		RecordUserActivityPort recordUserActivityPort,
		RecordApiTrafficPort recordApiTrafficPort,
		ObjectProvider<Clock> clockProvider
	) {
		this(
			recordUserActivityPort,
			recordApiTrafficPort,
			clockProvider.getIfAvailable(Clock::systemUTC),
			System::nanoTime,
			DEFAULT_QUEUE_CAPACITY,
			DEFAULT_DEDUP_CAPACITY,
			true
		);
	}

	UserActivityTrackingFilter(
		RecordUserActivityPort recordUserActivityPort,
		RecordApiTrafficPort recordApiTrafficPort,
		Clock clock
	) {
		this(recordUserActivityPort, recordApiTrafficPort, clock, System::nanoTime);
	}

	UserActivityTrackingFilter(
		RecordUserActivityPort recordUserActivityPort,
		RecordApiTrafficPort recordApiTrafficPort,
		Clock clock,
		LongSupplier nanoTimeSupplier
	) {
		this(
			recordUserActivityPort,
			recordApiTrafficPort,
			clock,
			nanoTimeSupplier,
			DEFAULT_QUEUE_CAPACITY,
			DEFAULT_DEDUP_CAPACITY,
			true
		);
	}

	UserActivityTrackingFilter(
		RecordUserActivityPort recordUserActivityPort,
		RecordApiTrafficPort recordApiTrafficPort,
		Clock clock,
		LongSupplier nanoTimeSupplier,
		int queueCapacity,
		int dedupCapacity,
		boolean startWorker
	) {
		this.recordUserActivityPort = recordUserActivityPort;
		this.recordApiTrafficPort = recordApiTrafficPort;
		this.clock = clock;
		this.nanoTimeSupplier = nanoTimeSupplier;
		this.authenticationTrustResolver = new AuthenticationTrustResolverImpl();
		this.eventQueue = new ArrayBlockingQueue<>(Math.max(1, queueCapacity));
		this.seenUserActivityDays = CacheBuilder.newBuilder()
			.maximumSize(Math.max(1, dedupCapacity))
			.build();
		if (startWorker) {
			this.workerThread = Thread.ofPlatform()
				.daemon(true)
				.name("usage-activity-writer")
				.start(this::drainLoop);
		} else {
			this.workerThread = null;
		}
	}

	@Override
	protected void doFilterInternal(
		HttpServletRequest request,
		HttpServletResponse response,
		FilterChain filterChain
	) throws ServletException, IOException {
		long startedAtNanos = nanoTimeSupplier.getAsLong();
		LocalDateTime requestedAt = LocalDateTime.now(clock);
		LocalDate activityDate = BusinessTime.today(clock);
		filterChain.doFilter(request, response);
		try {
			long durationMillis = Duration.ofNanos(Math.max(0, nanoTimeSupplier.getAsLong() - startedAtNanos)).toMillis();
			if (shouldRecordApiTraffic(request)) {
				enqueueOrDrop(new ApiTrafficEvent(response.getStatus(), durationMillis, LocalDateTime.now(clock)));
			}
			if (shouldRecord(request, response)) {
				String userId = request.getUserPrincipal().getName();
				UserActivityDayKey dedupKey = new UserActivityDayKey(userId, activityDate);
				if (seenUserActivityDays.asMap().putIfAbsent(dedupKey, Boolean.TRUE) == null) {
					if (!enqueueOrDrop(new UserActivityEvent(dedupKey, requestedAt))) {
						seenUserActivityDays.invalidate(dedupKey);
					}
				}
			}
		} catch (RuntimeException exception) {
			log.warn("Failed to enqueue usage tracking event: cause={}", exception.getClass().getSimpleName());
		}
	}

	long droppedEventCount() {
		return droppedEventCount.get();
	}

	boolean flush(Duration timeout) throws InterruptedException {
		if (workerThread == null) {
			drainAvailable();
			return true;
		}
		if (!running.get()) {
			return true;
		}
		CountDownLatch latch = new CountDownLatch(1);
		if (!eventQueue.offer(new FlushBarrier(latch), timeout.toMillis(), TimeUnit.MILLISECONDS)) {
			return false;
		}
		return latch.await(timeout.toMillis(), TimeUnit.MILLISECONDS);
	}

	@Override
	@PreDestroy
	public void close() {
		if (!running.compareAndSet(true, false)) {
			return;
		}
		if (workerThread != null) {
			workerThread.interrupt();
			try {
				workerThread.join(1_000L);
			} catch (InterruptedException exception) {
				Thread.currentThread().interrupt();
			}
		}
	}

	private boolean enqueueOrDrop(TrackingEvent event) {
		if (eventQueue.offer(event)) {
			return true;
		}
		droppedEventCount.incrementAndGet();
		return false;
	}

	private void drainLoop() {
		while (running.get() || !eventQueue.isEmpty()) {
			try {
				TrackingEvent event = eventQueue.poll(200, TimeUnit.MILLISECONDS);
				if (event != null) {
					processEvent(event);
				}
			} catch (InterruptedException exception) {
				if (!running.get()) {
					drainAvailable();
					Thread.currentThread().interrupt();
					return;
				}
			}
		}
	}

	void drainAvailable() {
		TrackingEvent event;
		while ((event = eventQueue.poll()) != null) {
			processEvent(event);
		}
	}

	private void processEvent(TrackingEvent event) {
		switch (event) {
			case ApiTrafficEvent traffic -> {
				try {
					recordApiTrafficPort.recordApiTraffic(
						traffic.statusCode(),
						traffic.durationMillis(),
						traffic.occurredAt()
					);
				} catch (RuntimeException exception) {
					log.warn("Async API traffic recording failed: status={}, cause={}",
						traffic.statusCode(), exception.getClass().getSimpleName());
				}
			}
			case UserActivityEvent activity -> {
				try {
					recordUserActivityPort.recordUserActivity(activity.key().userId(), activity.occurredAt());
				} catch (RuntimeException exception) {
					seenUserActivityDays.invalidate(activity.key());
					log.warn("Async user activity recording failed: cause={}", exception.getClass().getSimpleName());
				}
			}
			case FlushBarrier barrier -> barrier.latch().countDown();
		}
	}

	private boolean shouldRecordApiTraffic(HttpServletRequest request) {
		String path = request.getRequestURI();
		return path.startsWith(API_PREFIX);
	}

	private boolean shouldRecord(HttpServletRequest request, HttpServletResponse response) {
		Principal principal = request.getUserPrincipal();
		String path = request.getRequestURI();
		return principal != null
			&& isAuthenticatedUser(principal)
			&& response.getStatus() < 400
			&& path.startsWith(API_PREFIX);
	}

	private boolean isAuthenticatedUser(Principal principal) {
		return !(principal instanceof Authentication authentication
			&& authenticationTrustResolver.isAnonymous(authentication));
	}

	private record UserActivityDayKey(String userId, LocalDate activityDate) {
	}

	private sealed interface TrackingEvent permits ApiTrafficEvent, UserActivityEvent, FlushBarrier {
	}

	private record ApiTrafficEvent(int statusCode, long durationMillis, LocalDateTime occurredAt) implements TrackingEvent {
	}

	private record UserActivityEvent(UserActivityDayKey key, LocalDateTime occurredAt) implements TrackingEvent {
	}

	private record FlushBarrier(CountDownLatch latch) implements TrackingEvent {
	}
}
