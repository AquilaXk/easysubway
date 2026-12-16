package com.easysubway.realtime.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
@DisplayName("실시간 provider mapping seed PostgreSQL 컨테이너 회귀")
class RealtimeMappingSeedPostgresContainerTest {

	@Container
	private static final PostgreSQLContainer<?> POSTGRES =
		new PostgreSQLContainer<>(DockerImageName.parse("postgres:16-alpine"));

	private static JdbcTemplate jdbcTemplate;

	@BeforeAll
	static void migrateSchema() {
		var dataSource = new DriverManagerDataSource(
			POSTGRES.getJdbcUrl(),
			POSTGRES.getUsername(),
			POSTGRES.getPassword()
		);
		Flyway.configure()
			.configuration(Map.of("flyway.postgresql.transactional.lock", "false"))
			.dataSource(dataSource)
			.locations("classpath:db/migration/postgresql")
			.load()
			.migrate();
		jdbcTemplate = new JdbcTemplate(dataSource);
	}

	@Test
	@DisplayName("시드 초기화는 기존 노선·역 행을 보존하고 재실행해도 행 수를 바꾸지 않는다")
	void preservesExistingMappingRowsAndIsIdempotent() {
		jdbcTemplate.update(
			"""
				UPDATE realtime_provider_line_mappings
				SET provider_line_name = '기존 노선명',
					supports_arrivals = FALSE,
					supports_train_positions = FALSE,
					mapping_confidence = 'MANUAL',
					provider_priority = 99,
					coverage_region = 'legacy',
					cache_version = 7
				WHERE provider_id = 'seoul-topis' AND provider_line_id = '1004'
				"""
		);
		jdbcTemplate.update(
			"""
				UPDATE realtime_provider_station_mappings
				SET query_name = '기존조회명',
					supports_arrivals = FALSE,
					supports_train_positions = FALSE,
					mapping_confidence = 'MANUAL',
					cache_version = 7
				WHERE provider_id = 'seoul-topis'
					AND provider_line_id = '1004'
					AND provider_station_id = '1004000448'
				"""
		);

		RealtimeMappingSeedInitializer.seed(jdbcTemplate, RealtimeMappingSeedCatalog.load());

		var line = jdbcTemplate.queryForMap(
			"""
				SELECT provider_line_name, supports_arrivals, supports_train_positions,
					mapping_confidence, provider_priority, coverage_region, cache_version
				FROM realtime_provider_line_mappings
				WHERE provider_id = 'seoul-topis' AND provider_line_id = '1004'
				"""
		);
		assertThat(line)
			.containsEntry("provider_line_name", "기존 노선명")
			.containsEntry("supports_arrivals", false)
			.containsEntry("supports_train_positions", false)
			.containsEntry("mapping_confidence", "MANUAL")
			.containsEntry("provider_priority", 99)
			.containsEntry("coverage_region", "legacy")
			.containsEntry("cache_version", 7L);
		var station = jdbcTemplate.queryForMap(
			"""
				SELECT query_name, supports_arrivals, supports_train_positions,
					mapping_confidence, cache_version
				FROM realtime_provider_station_mappings
				WHERE provider_id = 'seoul-topis'
					AND provider_line_id = '1004'
					AND provider_station_id = '1004000448'
				"""
		);
		assertThat(station)
			.containsEntry("query_name", "기존조회명")
			.containsEntry("supports_arrivals", false)
			.containsEntry("supports_train_positions", false)
			.containsEntry("mapping_confidence", "MANUAL")
			.containsEntry("cache_version", 7L);

		Integer lineCount = countMappings("realtime_provider_line_mappings");
		Integer stationCount = countMappings("realtime_provider_station_mappings");
		assertThat(lineCount).isGreaterThan(1);
		assertThat(stationCount).isGreaterThan(1);

		RealtimeMappingSeedInitializer.seed(jdbcTemplate, RealtimeMappingSeedCatalog.load());

		assertThat(countMappings("realtime_provider_line_mappings")).isEqualTo(lineCount);
		assertThat(countMappings("realtime_provider_station_mappings")).isEqualTo(stationCount);
		assertThat(jdbcTemplate.queryForObject(
			"""
				SELECT provider_line_name
				FROM realtime_provider_line_mappings
				WHERE provider_id = 'seoul-topis' AND provider_line_id = '1004'
				""",
			String.class
		)).isEqualTo("기존 노선명");
		assertThat(jdbcTemplate.queryForObject(
			"""
				SELECT query_name
				FROM realtime_provider_station_mappings
				WHERE provider_id = 'seoul-topis'
					AND provider_line_id = '1004'
					AND provider_station_id = '1004000448'
				""",
			String.class
		)).isEqualTo("기존조회명");
	}

	private static Integer countMappings(String tableName) {
		return jdbcTemplate.queryForObject(
			"SELECT COUNT(*) FROM " + tableName + " WHERE provider_id = 'seoul-topis'",
			Integer.class
		);
	}
}
