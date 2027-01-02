package com.easysubway.journey.readiness;

import com.easysubway.journey.bundle.RouteBundleActivationRegistry;
import com.easysubway.journey.bundle.RouteBundleServingPolicyProperties;
import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

@Configuration(proxyBeanMethods = false)
@Profile("(prod | staging | release | prod-like) & !capacity-evidence")
@EnableConfigurationProperties(RouteBundleServingPolicyProperties.class)
class JourneyReadinessRegistryConfiguration {

	@Bean
	@ConditionalOnMissingBean(RouteBundleActivationRegistry.class)
	RouteBundleActivationRegistry routeBundleActivationRegistry(
		RouteBundleServingPolicyProperties servingPolicyProperties) {
		return new RouteBundleActivationRegistry(Clock.systemUTC(), servingPolicyProperties.toPolicy());
	}
}
