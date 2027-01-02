package com.easysubway.journey.readiness;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.journey.bundle.RouteBundleActivationRegistry;
import com.easysubway.journey.bundle.RouteBundleServingTier;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class JourneyReadinessRegistryConfigurationTest {

	@Test
	void wiresDefault48hGraceWindowAndKillSwitchIntoRegistryBean() {
		var runner = new ApplicationContextRunner()
			.withUserConfiguration(JourneyReadinessRegistryConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod");

		runner.run(context -> {
			assertThat(context).hasNotFailed();
			var registry = context.getBean(RouteBundleActivationRegistry.class);
			assertThat(registry.servingPolicy().generalGraceWindow()).isEqualTo(Duration.ofHours(48));
			assertThat(registry.servingPolicy().graceWindowFor(RouteBundleServingTier.ACCESSIBILITY_STRICT))
				.isEqualTo(Duration.ZERO);
			assertThat(registry.servingPolicy().graceWindowFor(RouteBundleServingTier.REALTIME_ELEVATOR))
				.isEqualTo(Duration.ZERO);
		});

		runner.withPropertyValues("easysubway.journey.bundle.soft-stale-grace-window=0s")
			.run(context -> {
				assertThat(context).hasNotFailed();
				var registry = context.getBean(RouteBundleActivationRegistry.class);
				assertThat(registry.servingPolicy().generalGraceWindow()).isEqualTo(Duration.ZERO);
			});
	}
}
