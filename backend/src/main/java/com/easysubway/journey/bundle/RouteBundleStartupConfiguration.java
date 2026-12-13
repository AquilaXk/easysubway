package com.easysubway.journey.bundle;

import java.time.Clock;
import org.springframework.beans.factory.SmartInitializingSingleton;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;

@Configuration(proxyBeanMethods = false)
@Profile("(prod | staging | release | prod-like) & !capacity-evidence")
@EnableConfigurationProperties(RouteBundleStartupProperties.class)
class RouteBundleStartupConfiguration {

	@Bean
	RouteBundlePublicationObjectFetcher routeBundlePublicationObjectFetcher(
		RouteBundleStartupProperties properties) {
		return new RouteBundlePublicationObjectFetcher(properties.trustedRawDescriptorBaseUrl());
	}

	@Bean
	RouteBundleCandidateAssembler routeBundleCandidateAssembler() {
		return new RouteBundleCandidateAssembler();
	}

	@Bean
	RouteBundleStartupCandidateLoader routeBundleStartupCandidateLoader(
		RouteBundleStartupProperties properties,
		RouteBundlePublicationObjectFetcher fetcher,
		RouteBundleCandidateAssembler assembler,
		RouteBundleActivationRegistry registry) {
		return new RouteBundleStartupCandidateLoader(
			properties,
			fetcher,
			RouteBundleObjectAdmission::admitPublicationDescriptor,
			assembler,
			registry,
			Clock.systemUTC());
	}

	SmartInitializingSingleton routeBundleStartupCandidateStager(
		RouteBundleStartupCandidateLoader loader) {
		return loader::loadAndStage;
	}

	@Bean
	SmartInitializingSingleton routeBundleStartupCandidateStager(
		RouteBundleStartupCandidateLoader loader,
		RouteBundleStartupProperties properties) {
		if (!properties.autoActivateOnStartup() && !properties.allowDegradedStartup()) {
			return routeBundleStartupCandidateStager(loader);
		}
		return loader::bootstrapOnStartup;
	}

	@Bean
	RouteBundleStartupRecoveryScheduler routeBundleStartupRecoveryScheduler(
		RouteBundleStartupCandidateLoader loader) {
		return new RouteBundleStartupRecoveryScheduler(loader);
	}

	static final class RouteBundleStartupRecoveryScheduler {
		private final RouteBundleStartupCandidateLoader loader;

		RouteBundleStartupRecoveryScheduler(RouteBundleStartupCandidateLoader loader) {
			this.loader = loader;
		}

		// 임의(휴리스틱) 복구 재시도 간격: 일시적 OCI 장애 뒤 기동 지연 복구를 60초 주기로 재시도한다.
		@Scheduled(fixedDelayString = "${easysubway.journey-v3.route-bundle-startup-retry-interval-ms:60000}")
		void retryPendingBootstrap() {
			loader.retryBootstrapIfPending();
		}
	}
}
