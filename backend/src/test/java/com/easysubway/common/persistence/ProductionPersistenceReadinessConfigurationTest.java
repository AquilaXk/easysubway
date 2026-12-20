package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.common.error.TransitDataAccessException;
import com.easysubway.journey.bundle.LoadScenarioBundles;
import com.easysubway.journey.bundle.RouteBundleActivationException;
import com.easysubway.journey.bundle.RouteBundleActivationRegistry;
import com.easysubway.journey.bundle.RouteBundleRuntimeView;
import com.easysubway.transit.adapter.out.persistence.JdbcTransitMasterOverrideRepository;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.application.port.out.MasterDataCapability;
import com.easysubway.transit.application.port.out.MasterDataCapabilityPort;
import com.easysubway.transit.application.port.out.MasterDataCapabilityStatus;
import com.easysubway.transit.domain.AccessibilityFacility;
import com.easysubway.transit.domain.DataQualityLevel;
import com.easysubway.transit.domain.DataSourceType;
import com.easysubway.transit.domain.RouteEdge;
import com.easysubway.transit.domain.RouteNode;
import com.easysubway.transit.domain.SimplifiedStationLayout;
import com.easysubway.transit.domain.Station;
import com.easysubway.transit.domain.StationExit;
import com.easysubway.transit.domain.StationLayoutSource;
import com.easysubway.transit.domain.StationLine;
import com.easysubway.transit.domain.SubwayLine;
import com.easysubway.transit.domain.TransitOperator;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.boot.actuate.health.Health;
import org.springframework.boot.actuate.health.HealthIndicator;
import org.springframework.boot.actuate.health.Status;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("운영 영속 저장소 준비 상태")
class ProductionPersistenceReadinessConfigurationTest {

	@Test
	@DisplayName("운영 프로필은 기동을 막지 않고 readiness 상태를 노출한다")
	void prodProfileStartsAndPublishesReadinessHealthIndicator() {
		productionContext(ReadyDependencyTestConfiguration.class)
			.withPropertyValues(
				"spring.profiles.active=prod"
			)
			.run(context -> {
				assertThat(context).hasNotFailed();
				assertThat(context).hasSingleBean(HealthIndicator.class);

				Health health = context.getBean(HealthIndicator.class).health();

				assertThat(health.getStatus()).isEqualTo(Status.UP);
				assertThat(health.getDetails()).containsEntry("database", "ready");
				assertThat(health.getDetails()).containsEntry("masterData", "ready");
				assertThat(health.getDetails()).doesNotContainKey("redis");
				assertThat(health.getDetails()).doesNotContainKey("push");
			});
	}

	@Test
	@DisplayName("운영 readiness는 마스터 데이터가 읽기 전용이면 read_only 상태를 노출한다")
	void prodReadinessReportsReadOnlyMasterDataCapability() {
		productionContext(ReadOnlyDependencyTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod")
			.run(context -> {
				assertThat(context).hasNotFailed();

				Health health = context.getBean(HealthIndicator.class).health();

				assertThat(health.getStatus()).isEqualTo(Status.UP);
				assertThat(health.getDetails()).containsEntry("database", "ready");
				assertThat(health.getDetails()).containsEntry("masterData", "read_only");
			});
	}

	@Test
	@DisplayName("운영 프로필은 준비되지 않은 의존성을 readiness DOWN으로 보고한다")
	void prodReadinessReportsDownWhenDependenciesAreNotReady() {
		productionContext(UnreadyDependencyTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod")
			.run(context -> {
				assertThat(context).hasNotFailed();

				Health health = context.getBean(HealthIndicator.class).health();

				assertThat(health.getStatus()).isEqualTo(Status.DOWN);
				assertThat(health.getDetails()).containsEntry("database", "down");
				assertThat(health.getDetails()).containsEntry("masterData", "empty");
				assertThat(health.getDetails()).doesNotContainKey("redis");
				assertThat(health.getDetails()).doesNotContainKey("push");
			});
	}

	@Test
	@DisplayName("개발 프로필은 운영 readiness indicator를 만들지 않는다")
	void devProfileDoesNotCreateProductionReadinessIndicator() {
		productionContext(ReadyDependencyTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=dev")
			.run(context -> {
				assertThat(context).hasNotFailed();
				assertThat(context).doesNotHaveBean(HealthIndicator.class);
			});
	}

	@Test
	@DisplayName("masterDataCapability가 RuntimeException을 던져도 readiness indicator는 예외를 누출하지 않는다")
	void prodReadinessNeverLeaksRuntimeExceptionFromCapabilityOrDataSource() {
		productionContext(ThrowingCapabilityDependencyTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod")
			.run(context -> {
				assertThat(context).hasNotFailed();

				Health health = context.getBean(HealthIndicator.class).health();

				assertThat(health.getStatus()).isEqualTo(Status.UP);
				assertThat(health.getDetails()).containsEntry("database", "ready");
				assertThat(health.getDetails()).containsEntry("masterData", "read_only");
			});

		productionContext(ThrowingAllDependenciesTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod")
			.run(context -> {
				assertThat(context).hasNotFailed();

				Health health = context.getBean(HealthIndicator.class).health();

				assertThat(health.getStatus()).isEqualTo(Status.DOWN);
				assertThat(health.getDetails()).containsEntry("database", "down");
				assertThat(health.getDetails()).containsEntry("masterData", "empty");
			});
	}

	@Test
	@DisplayName("활성 경로 번들이 만료(BUNDLE_STALE)되어도 DB가 정상이면 readiness는 UP을 유지한다")
	void prodReadinessStaysUpWhenActiveRouteBundleIsStale() {
		productionContext(StaleBundleDependencyTestConfiguration.class)
			.withPropertyValues("spring.profiles.active=prod")
			.run(context -> {
				assertThat(context).hasNotFailed();

				Health health = context.getBean(HealthIndicator.class).health();
				RouteBundleActivationRegistry registry = context.getBean(RouteBundleActivationRegistry.class);

				assertThat(health.getStatus()).isEqualTo(Status.UP);
				assertThat(health.getDetails()).containsEntry("database", "ready");
				assertThat(health.getDetails()).containsEntry("masterData", "ready");
				assertThatThrownBy(registry::activeSnapshot)
					.isInstanceOf(RouteBundleActivationException.class)
					.extracting(ex -> ((RouteBundleActivationException) ex).reason())
					.isEqualTo(RouteBundleActivationException.Reason.BUNDLE_STALE);
			});
	}

	private ApplicationContextRunner productionContext(Class<?> testConfiguration) {
		return new ApplicationContextRunner()
			.withUserConfiguration(ProductionPersistenceReadinessConfiguration.class, testConfiguration);
	}

	@TestConfiguration
	static class ReadyDependencyTestConfiguration {

		@Bean
		DataSource dataSource() {
			return new DriverManagerDataSource(
				"jdbc:h2:mem:production-readiness;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
				"sa",
				""
			);
		}

		@Bean
		LoadTransitMasterPort loadTransitMasterPort() {
			return new StaticTransitMasterPort(
				List.of(new TransitOperator(
					"seoul-metro",
					"서울교통공사",
					"수도권",
					"https://www.seoulmetro.co.kr",
					"https://www.seoulmetro.co.kr",
					DataSourceType.OFFICIAL_API,
					true
				)),
				List.of(new SubwayLine("line-1", "seoul-metro", "1호선", "#0052A4", "수도권", "1", true)),
				List.of(new Station(
					"station-1",
					"서울역",
					"Seoul Station",
					"수도권",
					BigDecimal.valueOf(37.5547),
					BigDecimal.valueOf(126.9706),
					DataQualityLevel.LEVEL_1,
					DataSourceType.OFFICIAL_API,
					LocalDate.of(2026, 1, 1),
					true
				))
			);
		}
	}

	@TestConfiguration
	static class UnreadyDependencyTestConfiguration {

		@Bean
		DataSource dataSource() {
			return new DriverManagerDataSource(
				"jdbc:h2:tcp://127.0.0.1:1/missing-production-readiness",
				"sa",
				""
			);
		}

		@Bean
		LoadTransitMasterPort loadTransitMasterPort() {
			return new StaticTransitMasterPort(List.of(), List.of(), List.of());
		}
	}

	@TestConfiguration
	static class ReadOnlyDependencyTestConfiguration extends ReadyDependencyTestConfiguration {

		@Bean
		@Override
		LoadTransitMasterPort loadTransitMasterPort() {
			return new ReadOnlyStaticTransitMasterPort(
				List.of(new TransitOperator(
					"seoul-metro",
					"서울교통공사",
					"수도권",
					"https://www.seoulmetro.co.kr",
					"https://www.seoulmetro.co.kr",
					DataSourceType.OFFICIAL_API,
					true
				)),
				List.of(new SubwayLine("line-1", "seoul-metro", "1호선", "#0052A4", "수도권", "1", true)),
				List.of(new Station(
					"station-1",
					"서울역",
					"Seoul Station",
					"수도권",
					BigDecimal.valueOf(37.5547),
					BigDecimal.valueOf(126.9706),
					DataQualityLevel.LEVEL_1,
					DataSourceType.OFFICIAL_API,
					LocalDate.of(2026, 1, 1),
					true
				))
			);
		}
	}

	private record StaticTransitMasterPort(
		List<TransitOperator> operators,
		List<SubwayLine> lines,
		List<Station> stations
	) implements LoadTransitMasterPort {

		@Override
		public List<TransitOperator> loadOperators() {
			return operators;
		}

		@Override
		public List<SubwayLine> loadLines() {
			return lines;
		}

		@Override
		public List<Station> loadStations() {
			return stations;
		}

		@Override
		public List<StationLine> loadStationLines() {
			return List.of();
		}

		@Override
		public List<StationExit> loadStationExits() {
			return List.of();
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return List.of();
		}

		@Override
		public List<StationLayoutSource> loadStationLayoutSources() {
			return List.of();
		}

		@Override
		public List<SimplifiedStationLayout> loadSimplifiedStationLayouts() {
			return List.of();
		}

		@Override
		public List<RouteNode> loadRouteNodes() {
			return List.of();
		}

		@Override
		public List<RouteEdge> loadRouteEdges() {
			return List.of();
		}
	}

	private record ReadOnlyStaticTransitMasterPort(
		List<TransitOperator> operators,
		List<SubwayLine> lines,
		List<Station> stations
	) implements LoadTransitMasterPort, MasterDataCapabilityPort {

		@Override
		public MasterDataCapability masterDataCapability() {
			return new MasterDataCapability(
				MasterDataCapabilityStatus.READ_ONLY,
				true,
				false,
				"fixture",
				"sha256",
				null
			);
		}

		@Override
		public List<TransitOperator> loadOperators() {
			return operators;
		}

		@Override
		public List<SubwayLine> loadLines() {
			return lines;
		}

		@Override
		public List<Station> loadStations() {
			return stations;
		}

		@Override
		public List<StationLine> loadStationLines() {
			return List.of();
		}

		@Override
		public List<StationExit> loadStationExits() {
			return List.of();
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return List.of();
		}
	}

	@TestConfiguration
	static class ThrowingCapabilityDependencyTestConfiguration extends ReadyDependencyTestConfiguration {

		@Bean
		@Override
		LoadTransitMasterPort loadTransitMasterPort() {
			return new ThrowingCapabilityTransitMasterPort(
				List.of(new TransitOperator(
					"seoul-metro",
					"서울교통공사",
					"수도권",
					"https://www.seoulmetro.co.kr",
					"https://www.seoulmetro.co.kr",
					DataSourceType.OFFICIAL_API,
					true
				)),
				List.of(new SubwayLine("line-1", "seoul-metro", "1호선", "#0052A4", "수도권", "1", true)),
				List.of(new Station(
					"station-1",
					"서울역",
					"Seoul Station",
					"수도권",
					BigDecimal.valueOf(37.5547),
					BigDecimal.valueOf(126.9706),
					DataQualityLevel.LEVEL_1,
					DataSourceType.OFFICIAL_API,
					LocalDate.of(2026, 1, 1),
					true
				))
			);
		}
	}

	@TestConfiguration
	static class ThrowingAllDependenciesTestConfiguration {

		@Bean
		DataSource dataSource() {
			return new DriverManagerDataSource() {
				@Override
				public java.sql.Connection getConnection() {
					throw new IllegalStateException("pool closed");
				}
			};
		}

		@Bean
		LoadTransitMasterPort loadTransitMasterPort() {
			return new ThrowingCapabilityTransitMasterPort(
				List.of(new TransitOperator(
					"seoul-metro",
					"서울교통공사",
					"수도권",
					"https://www.seoulmetro.co.kr",
					"https://www.seoulmetro.co.kr",
					DataSourceType.OFFICIAL_API,
					true
				)),
				List.of(new SubwayLine("line-1", "seoul-metro", "1호선", "#0052A4", "수도권", "1", true)),
				List.of()
			) {
				@Override
				public List<Station> loadStations() {
					throw new TransitDataAccessException("master store unavailable");
				}
			};
		}
	}

	@TestConfiguration
	static class StaleBundleDependencyTestConfiguration {

		@Bean
		DataSource dataSource() {
			var ds = new DriverManagerDataSource(
				"jdbc:h2:mem:production-readiness-stale;MODE=PostgreSQL;DB_CLOSE_DELAY=-1",
				"sa",
				""
			);
			var jdbc = new JdbcTemplate(ds);
			jdbc.execute("""
				CREATE TABLE IF NOT EXISTS transit_master_overrides (
					entity_type VARCHAR(64) NOT NULL,
					entity_id VARCHAR(128) NOT NULL,
					payload_json TEXT NOT NULL,
					updated_by VARCHAR(128) NOT NULL,
					updated_at TIMESTAMP NOT NULL,
					PRIMARY KEY (entity_type, entity_id)
				)
				""");
			jdbc.execute("""
				CREATE TABLE IF NOT EXISTS transit_master_override_audits (
					audit_id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
					entity_type VARCHAR(64) NOT NULL,
					entity_id VARCHAR(128) NOT NULL,
					action VARCHAR(32) NOT NULL,
					updated_by VARCHAR(128) NOT NULL,
					previous_payload_json TEXT,
					payload_json TEXT,
					updated_at TIMESTAMP NOT NULL
				)
				""");
			jdbc.execute("""
				CREATE TABLE IF NOT EXISTS transit_master_override_locks (
					entity_type VARCHAR(64) NOT NULL,
					entity_id VARCHAR(128) NOT NULL,
					PRIMARY KEY (entity_type, entity_id)
				)
				""");
			return ds;
		}

		@Bean
		RouteBundleActivationRegistry routeBundleActivationRegistry() {
			Instant t0 = Instant.parse("2026-08-12T00:00:00Z");
			var clock = new MutableClock(t0);
			var registry = new RouteBundleActivationRegistry(clock);
			String manifestSha = LoadScenarioBundles.manifestSha256("a");
			registry.stage(LoadScenarioBundles.candidate("a", new RouteBundleRuntimeView() {}, t0), 0);
			registry.activate(manifestSha, 0);
			clock.set(t0.plus(Duration.ofDays(30)));
			return registry;
		}

		@Bean
		LoadTransitMasterPort loadTransitMasterPort(
			DataSource dataSource,
			RouteBundleActivationRegistry registry
		) {
			var beanFactory = new StaticListableBeanFactory();
			beanFactory.addBean("meterRegistry", new SimpleMeterRegistry());
			beanFactory.addBean("routeBundleActivationRegistry", registry);
			return new JdbcTransitMasterOverrideRepository(
				dataSource,
				new ObjectMapper().findAndRegisterModules(),
				beanFactory.getBeanProvider(MeterRegistry.class),
				beanFactory.getBeanProvider(RouteBundleActivationRegistry.class)
			);
		}
	}

	private static class ThrowingCapabilityTransitMasterPort implements LoadTransitMasterPort, MasterDataCapabilityPort {

		private final List<TransitOperator> operators;
		private final List<SubwayLine> lines;
		private final List<Station> stations;

		ThrowingCapabilityTransitMasterPort(
			List<TransitOperator> operators,
			List<SubwayLine> lines,
			List<Station> stations
		) {
			this.operators = operators;
			this.lines = lines;
			this.stations = stations;
		}

		@Override
		public MasterDataCapability masterDataCapability() {
			throw new TransitDataAccessException("capability failed");
		}

		@Override
		public List<TransitOperator> loadOperators() {
			return operators;
		}

		@Override
		public List<SubwayLine> loadLines() {
			return lines;
		}

		@Override
		public List<Station> loadStations() {
			return stations;
		}

		@Override
		public List<StationLine> loadStationLines() {
			return List.of();
		}

		@Override
		public List<StationExit> loadStationExits() {
			return List.of();
		}

		@Override
		public List<AccessibilityFacility> loadAccessibilityFacilities() {
			return List.of();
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
		public ZoneOffset getZone() {
			return ZoneOffset.UTC;
		}

		@Override
		public Clock withZone(java.time.ZoneId zone) {
			return this;
		}

		@Override
		public Instant instant() {
			return instant;
		}
	}
}
