package com.easysubway.journey.bundle;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.journey.application.JourneyRequestMeasurement;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.context.properties.bind.UnboundConfigurationPropertiesException;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Configuration;

class RouteBundleServingPolicyBoundaryTest {

	private static final Instant ACTIVE_FROM = Instant.parse("2026-10-01T00:00:00Z");
	private static final Instant FRESH_UNTIL = Instant.parse("2026-10-08T00:00:00Z");
	private static final Duration DEFAULT_GRACE = Duration.ofHours(48);
	private static final String MANIFEST_SHA = "a".repeat(64);

	@Test
	void constantsFixAccessibilityStrictAndRealtimeElevatorGraceWindowsToZero() {
		assertThat(RouteBundleServingPolicy.DEFAULT_GENERAL_GRACE_WINDOW).isEqualTo(Duration.ofHours(48));
		assertThat(RouteBundleServingPolicy.ACCESSIBILITY_STRICT_GRACE_WINDOW).isEqualTo(Duration.ZERO);
		assertThat(RouteBundleServingPolicy.REALTIME_ELEVATOR_GRACE_WINDOW).isEqualTo(Duration.ZERO);

		var policy = RouteBundleServingPolicy.ofGeneralGraceWindow(Duration.ofHours(72));
		assertThat(policy.generalGraceWindow()).isEqualTo(Duration.ofHours(72));
		assertThat(policy.graceWindowFor(RouteBundleServingTier.GENERAL_PACK)).isEqualTo(Duration.ofHours(72));
		assertThat(policy.graceWindowFor(RouteBundleServingTier.ACCESSIBILITY_STRICT)).isEqualTo(Duration.ZERO);
		assertThat(policy.graceWindowFor(RouteBundleServingTier.REALTIME_ELEVATOR)).isEqualTo(Duration.ZERO);
	}

	@Test
	void rejectsNegativeGeneralGraceWindowFailClosed() {
		assertThatThrownBy(() -> RouteBundleServingPolicy.ofGeneralGraceWindow(Duration.ofSeconds(-1)))
			.isInstanceOf(IllegalArgumentException.class);
		assertThatThrownBy(() -> new RouteBundleServingPolicyProperties(Duration.ofMinutes(-1)))
			.isInstanceOf(IllegalArgumentException.class);
	}

	@Test
	void evaluatesExactFreshSoftStaleAndHardExpiredBoundariesForGeneralPack() {
		var policy = RouteBundleServingPolicy.defaultPolicy();
		var id = identity(ACTIVE_FROM, FRESH_UNTIL);

		assertThatThrownBy(() -> policy.evaluate(id, ACTIVE_FROM.minusNanos(1), RouteBundleServingTier.GENERAL_PACK))
			.isInstanceOf(RouteBundleActivationException.class)
			.extracting(error -> ((RouteBundleActivationException) error).reason())
			.isEqualTo(RouteBundleActivationException.Reason.BUNDLE_FUTURE);

		var atActiveFrom = policy.evaluate(id, ACTIVE_FROM, RouteBundleServingTier.GENERAL_PACK);
		assertThat(atActiveFrom.state()).isEqualTo(RouteBundleFreshnessState.FRESH);
		assertThat(atActiveFrom.freshUntil()).isEqualTo(FRESH_UNTIL);
		assertThat(atActiveFrom.graceUntil()).isEqualTo(FRESH_UNTIL);
		assertThat(atActiveFrom.staleAgeSeconds()).isZero();

		var justBeforeExpiry = policy.evaluate(id, FRESH_UNTIL.minusNanos(1), RouteBundleServingTier.GENERAL_PACK);
		assertThat(justBeforeExpiry.state()).isEqualTo(RouteBundleFreshnessState.FRESH);
		assertThat(justBeforeExpiry.staleAgeSeconds()).isZero();

		var atExpiry = policy.evaluate(id, FRESH_UNTIL, RouteBundleServingTier.GENERAL_PACK);
		assertThat(atExpiry.state()).isEqualTo(RouteBundleFreshnessState.SOFT_STALE);
		assertThat(atExpiry.freshUntil()).isEqualTo(FRESH_UNTIL);
		assertThat(atExpiry.graceUntil()).isEqualTo(FRESH_UNTIL.plus(DEFAULT_GRACE));
		assertThat(atExpiry.staleAgeSeconds()).isZero();

		var midGrace = policy.evaluate(id, FRESH_UNTIL.plusSeconds(3_600), RouteBundleServingTier.GENERAL_PACK);
		assertThat(midGrace.state()).isEqualTo(RouteBundleFreshnessState.SOFT_STALE);
		assertThat(midGrace.staleAgeSeconds()).isEqualTo(3_600L);

		var lastNanoOfGrace = policy.evaluate(
			id, FRESH_UNTIL.plus(DEFAULT_GRACE).minusNanos(1), RouteBundleServingTier.GENERAL_PACK);
		assertThat(lastNanoOfGrace.state()).isEqualTo(RouteBundleFreshnessState.SOFT_STALE);
		assertThat(lastNanoOfGrace.staleAgeSeconds()).isEqualTo(DEFAULT_GRACE.toSeconds() - 1);

		var atHardExpiry = policy.evaluate(id, FRESH_UNTIL.plus(DEFAULT_GRACE), RouteBundleServingTier.GENERAL_PACK);
		assertThat(atHardExpiry.state()).isEqualTo(RouteBundleFreshnessState.HARD_EXPIRED);
		assertThat(atHardExpiry.graceUntil()).isEqualTo(FRESH_UNTIL.plus(DEFAULT_GRACE));
	}

	@Test
	void killSwitchZeroGraceWindowTransitionsImmediatelyFromFreshToHardExpired() {
		var killSwitch = RouteBundleServingPolicy.strictFailClosed();
		var id = identity(ACTIVE_FROM, FRESH_UNTIL);

		assertThat(killSwitch.evaluate(id, FRESH_UNTIL.minusNanos(1), RouteBundleServingTier.GENERAL_PACK).state())
			.isEqualTo(RouteBundleFreshnessState.FRESH);
		assertThat(killSwitch.evaluate(id, FRESH_UNTIL, RouteBundleServingTier.GENERAL_PACK).state())
			.isEqualTo(RouteBundleFreshnessState.HARD_EXPIRED);
	}

	@Test
	void accessibilityStrictAndRealtimeElevatorAreHardExpiredAtFreshUntilEvenWhenGeneralGraceIsConfigured() {
		var policy = RouteBundleServingPolicy.ofGeneralGraceWindow(Duration.ofHours(48));
		var id = identity(ACTIVE_FROM, FRESH_UNTIL);

		for (RouteBundleServingTier strictTier : new RouteBundleServingTier[] {
			RouteBundleServingTier.ACCESSIBILITY_STRICT,
			RouteBundleServingTier.REALTIME_ELEVATOR
		}) {
			assertThat(policy.evaluate(id, FRESH_UNTIL.minusNanos(1), strictTier).state())
				.isEqualTo(RouteBundleFreshnessState.FRESH);
			var atExpiry = policy.evaluate(id, FRESH_UNTIL, strictTier);
			assertThat(atExpiry.state()).isEqualTo(RouteBundleFreshnessState.HARD_EXPIRED);
			assertThat(atExpiry.graceUntil()).isEqualTo(FRESH_UNTIL);
		}
	}

	@Test
	void registryServesSoftStaleForGeneralPackOnlyAndFailsClosedForStrictTiersAndHardExpiry() {
		var clock = new MutableClock(ACTIVE_FROM.plusSeconds(60));
		var registry = new RouteBundleActivationRegistry(clock, RouteBundleServingPolicy.defaultPolicy());
		var candidate = candidate(ACTIVE_FROM, FRESH_UNTIL, clock.instant().minusSeconds(1));
		registry.stage(candidate, 0);
		registry.activate(MANIFEST_SHA, 0);

		// 1) Fresh 구간: 모든 티어 정상
		assertThat(registry.activeSnapshotForServing(RouteBundleServingTier.GENERAL_PACK).freshnessState())
			.isEqualTo(RouteBundleFreshnessState.FRESH);
		assertThat(registry.activeSnapshotForServing(RouteBundleServingTier.ACCESSIBILITY_STRICT).freshnessState())
			.isEqualTo(RouteBundleFreshnessState.FRESH);
		assertThat(registry.activeSnapshotForServing(RouteBundleServingTier.REALTIME_ELEVATOR).freshnessState())
			.isEqualTo(RouteBundleFreshnessState.FRESH);

		// 2) Soft-Stale 구간: 일반 팩만 허용, STRICT·실시간 엘리베이터·무인자 activeSnapshot()은 즉시 BUNDLE_STALE
		clock.set(FRESH_UNTIL.plusSeconds(7_200));
		var generalSoftStale = registry.activeSnapshotForServing(RouteBundleServingTier.GENERAL_PACK);
		assertThat(generalSoftStale.freshnessState()).isEqualTo(RouteBundleFreshnessState.SOFT_STALE);
		assertThat(generalSoftStale.freshUntil()).isEqualTo(FRESH_UNTIL);
		assertThat(generalSoftStale.graceUntil()).isEqualTo(FRESH_UNTIL.plus(DEFAULT_GRACE));
		assertThat(generalSoftStale.staleAgeSeconds()).isEqualTo(7_200L);

		assertBundleStale(() -> registry.activeSnapshotForServing(RouteBundleServingTier.ACCESSIBILITY_STRICT));
		assertBundleStale(() -> registry.activeSnapshotForServing(RouteBundleServingTier.REALTIME_ELEVATOR));
		assertBundleStale(registry::activeSnapshot);

		// 신규 후보 stage는 만료 번들을 절대 허용하지 않음
		assertBundleStale(() -> registry.stage(candidate(ACTIVE_FROM, FRESH_UNTIL, clock.instant()), 1));

		// 3) Hard-Expired 경계(정확히 freshUntil + 48h): 일반 팩도 BUNDLE_STALE
		clock.set(FRESH_UNTIL.plus(DEFAULT_GRACE));
		assertBundleStale(() -> registry.activeSnapshotForServing(RouteBundleServingTier.GENERAL_PACK));
	}

	@Test
	void registryKillSwitchRejectsGeneralPackImmediatelyAtFreshUntil() {
		var clock = new MutableClock(ACTIVE_FROM.plusSeconds(60));
		var registry = new RouteBundleActivationRegistry(clock, RouteBundleServingPolicy.strictFailClosed());
		registry.stage(candidate(ACTIVE_FROM, FRESH_UNTIL, clock.instant().minusSeconds(1)), 0);
		registry.activate(MANIFEST_SHA, 0);

		clock.set(FRESH_UNTIL);
		assertBundleStale(() -> registry.activeSnapshotForServing(RouteBundleServingTier.GENERAL_PACK));
	}

	@Test
	void propertiesDefaultTo48HoursSupportOverrideAndKillSwitchAndRejectStrictOverrides() {
		var runner = new ApplicationContextRunner().withUserConfiguration(PolicyPropertiesConfig.class);

		runner.run(context -> {
			assertThat(context).hasNotFailed();
			var props = context.getBean(RouteBundleServingPolicyProperties.class);
			assertThat(props.softStaleGraceWindow()).isEqualTo(Duration.ofHours(48));
			assertThat(props.toPolicy().generalGraceWindow()).isEqualTo(Duration.ofHours(48));
		});

		runner.withPropertyValues("easysubway.journey.bundle.soft-stale-grace-window=12h")
			.run(context -> {
				assertThat(context).hasNotFailed();
				assertThat(context.getBean(RouteBundleServingPolicyProperties.class).softStaleGraceWindow())
					.isEqualTo(Duration.ofHours(12));
			});

		runner.withPropertyValues("easysubway.journey.bundle.soft-stale-grace-window=0s")
			.run(context -> {
				assertThat(context).hasNotFailed();
				assertThat(context.getBean(RouteBundleServingPolicyProperties.class).softStaleGraceWindow())
					.isEqualTo(Duration.ZERO);
			});

		runner.withPropertyValues("easysubway.journey.bundle.soft-stale-grace-window=-1h")
			.run(context -> assertThat(context).hasFailed());

		// 교통약자 STRICT / 실시간 엘리베이터 grace 설정은 스키마에 존재하지 않아 설정으로 켤 수 없다.
		runner.withPropertyValues("easysubway.journey.bundle.accessibility-strict-grace-window=24h")
			.run(context -> {
				assertThat(context).hasFailed();
				assertThat(context.getStartupFailure())
					.hasRootCauseInstanceOf(UnboundConfigurationPropertiesException.class);
			});
		runner.withPropertyValues("easysubway.journey.bundle.realtime-elevator-grace-window=24h")
			.run(context -> {
				assertThat(context).hasFailed();
				assertThat(context.getStartupFailure())
					.hasRootCauseInstanceOf(UnboundConfigurationPropertiesException.class);
			});
	}

	@Test
	void rejectsInvalidFreshnessAssessmentAndServingSnapshotAndDefaultsNullGraceProperty() {
		assertThat(new RouteBundleServingPolicyProperties(null).softStaleGraceWindow())
			.isEqualTo(RouteBundleServingPolicy.DEFAULT_GENERAL_GRACE_WINDOW);

		assertThatThrownBy(() -> new RouteBundleServingPolicy.FreshnessAssessment(
			RouteBundleFreshnessState.FRESH, FRESH_UNTIL, FRESH_UNTIL.minusSeconds(1), 0L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("graceUntil");
		assertThatThrownBy(() -> new RouteBundleServingPolicy.FreshnessAssessment(
			RouteBundleFreshnessState.SOFT_STALE, FRESH_UNTIL, FRESH_UNTIL.plusSeconds(60), -1L))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("staleAgeSeconds");

		var clock = new MutableClock(ACTIVE_FROM.plusSeconds(60));
		var registry = new RouteBundleActivationRegistry(clock, RouteBundleServingPolicy.defaultPolicy());
		registry.stage(candidate(ACTIVE_FROM, FRESH_UNTIL, clock.instant().minusSeconds(1)), 0);
		registry.activate(MANIFEST_SHA, 0);

		var measurement = new JourneyRequestMeasurement("01K1Y000000000000000000000");
		var active = registry.activeSnapshot("01K1Y000000000000000000000", measurement);
		assertThat(active.admissionEvidence().manifestSha256()).isEqualTo(MANIFEST_SHA);

		assertThatThrownBy(() -> new RouteBundleActivationRegistry.ServingSnapshot(
			active, RouteBundleFreshnessState.HARD_EXPIRED, FRESH_UNTIL, FRESH_UNTIL, 0L, clock.instant()))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("HARD_EXPIRED");
		assertThatThrownBy(() -> new RouteBundleActivationRegistry.ServingSnapshot(
			active, RouteBundleFreshnessState.SOFT_STALE, FRESH_UNTIL, FRESH_UNTIL.plusSeconds(60), -1L, clock.instant()))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("staleAgeSeconds");
	}

	@Configuration(proxyBeanMethods = false)
	@EnableConfigurationProperties(RouteBundleServingPolicyProperties.class)
	static class PolicyPropertiesConfig {
	}

	private static void assertBundleStale(Runnable action) {
		assertThatThrownBy(action::run)
			.isInstanceOf(RouteBundleActivationException.class)
			.extracting(error -> ((RouteBundleActivationException) error).reason())
			.isEqualTo(RouteBundleActivationException.Reason.BUNDLE_STALE);
	}

	private static VerifiedRouteBundleCandidate candidate(Instant activeFrom, Instant freshUntil, Instant verifiedAt) {
		return new VerifiedRouteBundleCandidate(
			identity(activeFrom, freshUntil),
			new RouteBundleAdmissionEvidence(
				MANIFEST_SHA, "final-ref", "promotion-ref", "publication-ref", "activation-ref"),
			RouteBundleServingEvidence.unobservable(),
			new RouteBundleRuntimeView() {
			},
			verifiedAt);
	}

	private static RouteBundleIdentity identity(Instant activeFrom, Instant freshUntil) {
		return new RouteBundleIdentity(
			1, "server-route-bundle", "nationwide-test", 1,
			"0".repeat(64), "1".repeat(64), "2".repeat(64), "3".repeat(64),
			"4".repeat(64), "5".repeat(64), "6".repeat(64), "7".repeat(64),
			"Asia/Seoul", kstMillis(activeFrom), kstMillis(freshUntil),
			new RouteBundleIdentity.SchemaCompatibility(3, 3),
			"launch-key",
			new RouteBundleIdentity.Signature("rsa-sha256-server-route-bundle-v1", "AQID"));
	}

	private static String kstMillis(Instant instant) {
		return DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss.SSSXXX")
			.format(instant.atOffset(ZoneOffset.ofHours(9)));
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
