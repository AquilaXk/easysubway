package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.datapack.application.port.out.DatapackReleaseCatalogPort;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class RouteBundleCatalogDriftMonitorTest {

	private static final Instant START = Instant.parse("2027-01-02T00:00:00Z");
	private static final String MANIFEST_SHA = "a".repeat(64);
	private static final String BUNDLE_SEQ = "easysubway.route.bundle.release.sequence";
	private static final String CATALOG_SEQ = "easysubway.datapack.catalog.release.sequence";
	private static final String DRIFT = "easysubway.route.bundle.catalog.sequence.drift";
	private static final String POLL_AGE = "easysubway.datapack.catalog.poll.seconds.since.last.success";
	private static final String POLL_UP = "easysubway.datapack.catalog.poll.up";

	@Test
	void exposesNaNBeforeFirstPollAndZeroDriftWhenCatalogMatchesActiveBundle() {
		var clock = new MutableClock(START);
		var registry = activeRegistry(clock, 258L);
		var port = new StubCatalogPort(verifiedIdentity(258L));
		PrometheusMeterRegistry meterRegistry = new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
		var monitor = new RouteBundleCatalogDriftMonitor(registry, port, clock, meterRegistry);

		// 첫 폴링 전: 활성 번들 시퀀스만 보이고 카탈로그·드리프트·폴링 경과시간은 NaN, poll_up은 0.
		assertThat(meterRegistry.get(BUNDLE_SEQ).gauge().value()).isEqualTo(258.0);
		assertThat(meterRegistry.get(CATALOG_SEQ).gauge().value()).isNaN();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isNaN();
		assertThat(meterRegistry.get(POLL_AGE).gauge().value()).isNaN();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(0.0);

		monitor.pollCatalog();
		clock.set(START.plusSeconds(45));

		assertThat(meterRegistry.get(CATALOG_SEQ).gauge().value()).isEqualTo(258.0);
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(0.0);
		assertThat(meterRegistry.get(POLL_AGE).gauge().value()).isEqualTo(45.0);
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(1.0);

		// alerts.yml이 참조하는 Prometheus 시계열 이름을 정확히 렌더링해야 한다.
		String scraped = meterRegistry.scrape();
		assertThat(scraped)
			.contains("easysubway_route_bundle_release_sequence 258.0")
			.contains("easysubway_datapack_catalog_release_sequence 258.0")
			.contains("easysubway_route_bundle_catalog_sequence_drift 0.0")
			.contains("easysubway_datapack_catalog_poll_seconds_since_last_success 45.0")
			.contains("easysubway_datapack_catalog_poll_up 1.0");
	}

	@Test
	void exposesPositiveAndNegativeSignedDriftAndRecoversWhenAligned() {
		var clock = new MutableClock(START);
		var registry = activeRegistry(clock, 258L);
		var port = new StubCatalogPort(verifiedIdentity(260L));
		MeterRegistry meterRegistry = new SimpleMeterRegistry();
		var monitor = new RouteBundleCatalogDriftMonitor(registry, port, clock, meterRegistry);

		// 카탈로그가 앞섬(백엔드 지연): +2
		monitor.pollCatalog();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(2.0);

		// 같은 드리프트가 반복돼도 값은 유지되고 중복 경고 전이를 만들지 않는다.
		monitor.pollCatalog();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(2.0);

		// 카탈로그가 뒤처짐(단독 롤백·불일치): -1
		port.set(verifiedIdentity(257L));
		monitor.pollCatalog();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(-1.0);

		// 재정렬 시 0으로 복귀하고 정렬 상태가 반복돼도 0을 유지한다.
		port.set(verifiedIdentity(258L));
		monitor.pollCatalog();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(0.0);
		monitor.pollCatalog();
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(0.0);
	}

	@Test
	void autowiredConstructorRegistersGaugesAndUsesSystemClock() {
		var clock = Clock.systemUTC();
		var registry = activeRegistry(clock, 258L);
		var port = new StubCatalogPort(verifiedIdentity(258L));
		MeterRegistry meterRegistry = new SimpleMeterRegistry();

		var monitor = new RouteBundleCatalogDriftMonitor(registry, port, meterRegistry);
		monitor.pollCatalog();

		assertThat(meterRegistry.get(BUNDLE_SEQ).gauge().value()).isEqualTo(258.0);
		assertThat(meterRegistry.get(CATALOG_SEQ).gauge().value()).isEqualTo(258.0);
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(0.0);
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(1.0);
		assertThat(meterRegistry.get(POLL_AGE).gauge().value()).isGreaterThanOrEqualTo(0.0);
	}

	@Test
	void failsClosedOnCatalogUnavailableOrInvalidIdentityWithoutMaskingStalePollAge() {
		var clock = new MutableClock(START);
		var registry = activeRegistry(clock, 258L);
		var port = new StubCatalogPort(verifiedIdentity(258L));
		MeterRegistry meterRegistry = new SimpleMeterRegistry();
		var monitor = new RouteBundleCatalogDriftMonitor(registry, port, clock, meterRegistry);

		monitor.pollCatalog();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(1.0);

		// 1000초 경과 후 폴링 실패: poll_up=0, 경과 시간은 이전 성공 시각 기준으로 계속 증가한다.
		clock.set(START.plusSeconds(1000));
		port.failWith(new DatapackReleaseCatalogPort.Unavailable());
		monitor.pollCatalog();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(0.0);
		assertThat(meterRegistry.get(POLL_AGE).gauge().value()).isEqualTo(1000.0);

		// 서명 무효·채널 불일치·0 시퀀스·예상치 못한 예외 모두 거부한다.
		for (var bad : new DatapackReleaseCatalogPort.CatalogIdentity[] {
			new DatapackReleaseCatalogPort.CatalogIdentity(259L, "b".repeat(64), "production", "", false, "c".repeat(64)),
			new DatapackReleaseCatalogPort.CatalogIdentity(259L, "b".repeat(64), "staging", "", true, "c".repeat(64)),
			new DatapackReleaseCatalogPort.CatalogIdentity(0L, "b".repeat(64), "production", "", true, "c".repeat(64)),
			null
		}) {
			port.set(bad);
			monitor.pollCatalog();
			assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(0.0);
			assertThat(meterRegistry.get(CATALOG_SEQ).gauge().value()).isEqualTo(258.0);
		}

		port.failWith(new IllegalStateException("unexpected parse error"));
		monitor.pollCatalog();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(0.0);

		// 복구 시 poll_up=1, 경과 시간 0으로 초기화된다.
		port.set(verifiedIdentity(259L));
		monitor.pollCatalog();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(1.0);
		assertThat(meterRegistry.get(POLL_AGE).gauge().value()).isEqualTo(0.0);
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isEqualTo(1.0);
	}

	@Test
	void exposesNaNBundleSequenceAndDriftWhenNoActiveBundleExists() {
		var clock = new MutableClock(START);
		var emptyRegistry = new RouteBundleActivationRegistry(clock);
		var port = new StubCatalogPort(verifiedIdentity(258L));
		MeterRegistry meterRegistry = new SimpleMeterRegistry();
		var monitor = new RouteBundleCatalogDriftMonitor(emptyRegistry, port, clock, meterRegistry);

		monitor.pollCatalog();
		assertThat(meterRegistry.get(BUNDLE_SEQ).gauge().value()).isNaN();
		assertThat(meterRegistry.get(CATALOG_SEQ).gauge().value()).isEqualTo(258.0);
		assertThat(meterRegistry.get(DRIFT).gauge().value()).isNaN();
		assertThat(meterRegistry.get(POLL_UP).gauge().value()).isEqualTo(1.0);
	}

	private static DatapackReleaseCatalogPort.CatalogIdentity verifiedIdentity(long releaseSequence) {
		return new DatapackReleaseCatalogPort.CatalogIdentity(
			releaseSequence,
			"b".repeat(64),
			"production",
			"",
			true,
			"c".repeat(64));
	}

	private static RouteBundleActivationRegistry activeRegistry(Clock clock, long releaseSequence) {
		var registry = new RouteBundleActivationRegistry(clock);
		registry.stage(candidate(releaseSequence), 0);
		registry.activate(MANIFEST_SHA, 0);
		return registry;
	}

	private static VerifiedRouteBundleCandidate candidate(long releaseSequence) {
		return new VerifiedRouteBundleCandidate(
			new RouteBundleIdentity(
				1,
				"server-route-bundle",
				"nationwide-route-bundle-1",
				releaseSequence,
				"0".repeat(64),
				"1".repeat(64),
				"2".repeat(64),
				"b".repeat(64),
				"c".repeat(64),
				"3".repeat(64),
				"4".repeat(64),
				"5".repeat(64),
				"Asia/Seoul",
				"2027-01-01T00:00:00.000+09:00",
				"2027-01-10T00:00:00.000+09:00",
				new RouteBundleIdentity.SchemaCompatibility(3, 3),
				"production-v1",
				new RouteBundleIdentity.Signature("rsa-sha256-server-route-bundle-v1", "AQID")),
			new RouteBundleAdmissionEvidence(
				MANIFEST_SHA, "final-evidence", "promotion-evidence", "publication-receipt", "activation-request"),
			RouteBundleServingEvidence.unobservable(),
			new RouteBundleRuntimeView() {
			},
			START.minusSeconds(1));
	}

	private static final class StubCatalogPort implements DatapackReleaseCatalogPort {
		private final AtomicReference<CatalogIdentity> nextIdentity = new AtomicReference<>();
		private final AtomicReference<RuntimeException> nextFailure = new AtomicReference<>();

		private StubCatalogPort(CatalogIdentity initial) {
			nextIdentity.set(initial);
		}

		void set(CatalogIdentity identity) {
			nextFailure.set(null);
			nextIdentity.set(identity);
		}

		void failWith(RuntimeException failure) {
			nextFailure.set(failure);
		}

		@Override
		public CatalogIdentity fetch(String channel, long releaseSequence) {
			throw new UnsupportedOperationException();
		}

		@Override
		public CatalogIdentity fetchCurrent(String channel) {
			RuntimeException failure = nextFailure.get();
			if (failure != null) {
				throw failure;
			}
			return nextIdentity.get();
		}

		@Override
		public Optional<CatalogIdentity> findByRequest(String channel, String releaseRequestId) {
			throw new UnsupportedOperationException();
		}
	}

	private static final class MutableClock extends Clock {
		private Instant instant;

		private MutableClock(Instant instant) {
			this.instant = instant;
		}

		void set(Instant instant) {
			this.instant = instant;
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
			return instant;
		}
	}
}
