package com.easysubway.journey.bundle;

import com.easysubway.datapack.application.port.out.DatapackReleaseCatalogPort;
import com.easysubway.datapack.application.port.out.DatapackReleaseCatalogPort.CatalogIdentity;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Clock;
import java.time.Instant;
import java.util.Objects;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 공개 {@code catalog/current.json}의 {@code releaseSequence}와 백엔드 활성 서버 경로 번들의
 * {@code bundleReleaseSequence} 간 드리프트를 Prometheus 지표로 노출한다.
 *
 * <p>서명 검증이 통과한 {@code production} 카탈로그만 관측값으로 인정하며, 폴링 실패·미초기화 시
 * 거짓 0 드리프트로 덮지 않고 {@code seconds_since_last_success}(초기 {@code NaN})와 {@code poll_up=0}으로
 * 조용한 실패를 드러낸다.</p>
 */
@Component
@Profile("(prod | staging | release | prod-like) & !capacity-evidence")
class RouteBundleCatalogDriftMonitor {

	static final String PRODUCTION_CHANNEL = "production";
	private static final Logger log = LoggerFactory.getLogger(RouteBundleCatalogDriftMonitor.class);

	private final RouteBundleActivationRegistry registry;
	private final DatapackReleaseCatalogPort catalogPort;
	private final Clock clock;
	private final AtomicReference<CatalogObservation> lastCatalog = new AtomicReference<>();
	private final AtomicBoolean lastPollSucceeded = new AtomicBoolean(false);
	private final AtomicBoolean failureLogged = new AtomicBoolean(false);
	private final AtomicReference<Long> lastLoggedDrift = new AtomicReference<>();

	@Autowired
	RouteBundleCatalogDriftMonitor(
		RouteBundleActivationRegistry registry,
		DatapackReleaseCatalogPort catalogPort,
		MeterRegistry meterRegistry) {
		this(registry, catalogPort, Clock.systemUTC(), meterRegistry);
	}

	RouteBundleCatalogDriftMonitor(
		RouteBundleActivationRegistry registry,
		DatapackReleaseCatalogPort catalogPort,
		Clock clock,
		MeterRegistry meterRegistry) {
		this.registry = Objects.requireNonNull(registry, "registry");
		this.catalogPort = Objects.requireNonNull(catalogPort, "catalogPort");
		this.clock = Objects.requireNonNull(clock, "clock");
		Objects.requireNonNull(meterRegistry, "meterRegistry");

		Gauge.builder(
				"easysubway.route.bundle.release.sequence",
				this,
				RouteBundleCatalogDriftMonitor::activeBundleReleaseSequence)
			.description("Active server route bundle releaseSequence; NaN when no route bundle is active")
			.register(meterRegistry);
		Gauge.builder(
				"easysubway.datapack.catalog.release.sequence",
				this,
				RouteBundleCatalogDriftMonitor::catalogReleaseSequence)
			.description("Latest verified production catalog/current.json releaseSequence; NaN before first success")
			.register(meterRegistry);
		Gauge.builder(
				"easysubway.route.bundle.catalog.sequence.drift",
				this,
				RouteBundleCatalogDriftMonitor::sequenceDrift)
			.description("Signed delta (catalog releaseSequence - active bundleReleaseSequence); "
				+ "0 when aligned, NaN when either side is unavailable")
			.register(meterRegistry);
		Gauge.builder(
				"easysubway.datapack.catalog.poll.seconds.since.last.success",
				this,
				RouteBundleCatalogDriftMonitor::secondsSinceLastSuccess)
			.description("Seconds since the last verified catalog/current.json poll; NaN before first success")
			.register(meterRegistry);
		Gauge.builder(
				"easysubway.datapack.catalog.poll.up",
				this,
				monitor -> monitor.lastPollSucceeded.get() ? 1.0 : 0.0)
			.description("Whether the last catalog/current.json poll succeeded (1) or failed/uninitialized (0)")
			.register(meterRegistry);
	}

	// 임의(휴리스틱) 주기: 기동 15초 후 시작해 60초마다 서명 검증된 catalog/current.json을 폴링한다.
	@Scheduled(
		initialDelayString = "${easysubway.datapack.catalog-drift-initial-delay-ms:15000}",
		fixedDelayString = "${easysubway.datapack.catalog-drift-check-interval-ms:60000}")
	void pollCatalog() {
		try {
			CatalogIdentity identity = catalogPort.fetchCurrent(PRODUCTION_CHANNEL);
			if (!isVerifiedProductionIdentity(identity)) {
				recordPollFailure("unverified or malformed production catalog identity");
				return;
			}
			Instant now = clock.instant();
			lastCatalog.set(new CatalogObservation(identity.releaseSequence(), now));
			lastPollSucceeded.set(true);
			if (failureLogged.getAndSet(false)) {
				log.info("production catalog/current.json polling recovered at releaseSequence={}",
					identity.releaseSequence());
			}
			logDriftTransition(identity.releaseSequence());
		} catch (DatapackReleaseCatalogPort.Unavailable exception) {
			recordPollFailure(exception.getMessage());
		} catch (RuntimeException exception) {
			recordPollFailure(exception.getClass().getSimpleName());
		}
	}

	private static boolean isVerifiedProductionIdentity(CatalogIdentity identity) {
		return identity != null
			&& identity.signatureValid()
			&& PRODUCTION_CHANNEL.equals(identity.channel())
			&& identity.releaseSequence() >= 1;
	}

	private void recordPollFailure(String reason) {
		lastPollSucceeded.set(false);
		if (!failureLogged.getAndSet(true)) {
			log.warn("production catalog/current.json polling failed ({}); drift gauge may become stale", reason);
		}
	}

	private void logDriftTransition(long catalogSequence) {
		Optional<RouteBundleIdentity> active = registry.activeIdentityForFreshnessObservation();
		if (active.isEmpty()) {
			return;
		}
		long activeSequence = active.get().releaseSequence();
		long drift = catalogSequence - activeSequence;
		Long previous = lastLoggedDrift.getAndSet(drift);
		if (drift != 0L && !Objects.equals(previous, drift)) {
			log.warn(
				"catalog/current.json releaseSequence={} drifted from active bundleReleaseSequence={} (delta={})",
				catalogSequence,
				activeSequence,
				drift);
		} else if (drift == 0L && previous != null && previous != 0L) {
			log.info(
				"catalog/current.json releaseSequence={} aligned with active bundleReleaseSequence={}",
				catalogSequence,
				activeSequence);
		}
	}

	private double activeBundleReleaseSequence() {
		return registry.activeIdentityForFreshnessObservation()
			.map(identity -> (double) identity.releaseSequence())
			.orElse(Double.NaN);
	}

	private double catalogReleaseSequence() {
		CatalogObservation observation = lastCatalog.get();
		return observation == null ? Double.NaN : (double) observation.releaseSequence();
	}

	private double sequenceDrift() {
		CatalogObservation observation = lastCatalog.get();
		Optional<RouteBundleIdentity> active = registry.activeIdentityForFreshnessObservation();
		if (observation == null || active.isEmpty()) {
			return Double.NaN;
		}
		return (double) (observation.releaseSequence() - active.get().releaseSequence());
	}

	private double secondsSinceLastSuccess() {
		CatalogObservation observation = lastCatalog.get();
		if (observation == null) {
			return Double.NaN;
		}
		long elapsed = clock.instant().getEpochSecond() - observation.observedAt().getEpochSecond();
		return (double) Math.max(0L, elapsed);
	}

	private record CatalogObservation(long releaseSequence, Instant observedAt) {
	}
}
