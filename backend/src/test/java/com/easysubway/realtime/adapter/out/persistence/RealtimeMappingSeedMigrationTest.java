package com.easysubway.realtime.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.realtime.application.RealtimeQuery;
import com.easysubway.realtime.domain.RealtimeMapping;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("실시간 provider mapping seed migration")
class RealtimeMappingSeedMigrationTest {

	private static JdbcRealtimeMappingRepository repository;
	private static JdbcTemplate jdbcTemplate;

	@BeforeAll
	static void migrate() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:realtime-seed-migration;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		Flyway.configure()
			.dataSource(dataSource)
			.locations("classpath:db/migration/h2")
			.load()
			.migrate();
		jdbcTemplate = new JdbcTemplate(dataSource);
		RealtimeMappingSeedInitializer.seed(jdbcTemplate, RealtimeMappingSeedCatalog.load());
		RealtimeMappingSeedInitializer.seed(jdbcTemplate, RealtimeMappingSeedCatalog.load());
		repository = new JdbcRealtimeMappingRepository(jdbcTemplate);
	}

	@Test
	@DisplayName("실패 재현 역 5곳의 수도권 노선 매핑이 시드된다")
	void seedsMappingsForReportedCapitalStations() {
		assertMapping("station-2af75c3d707b", "seoul-4", "1004", "서울", "1004000426");
		assertMapping("station-gangnam", "seoul-2", "1002", "강남", "1002000222");
		assertMapping("station-cb4c8948c9f2", "seoul-4", "1004", "명동", "1004000424");
		assertMapping("station-sadang", "seoul-2", "1002", "사당", "1002000226");
		assertMapping("station-sadang", "seoul-4", "1004", "사당", "1004000433");
		assertMapping("station-sangnoksu", "seoul-4", "1004", "상록수", "1004000448");
	}

	@Test
	@DisplayName("수도권 실시간 지원 노선과 역 매핑이 전역으로 채워진다")
	void seedsSupportedCapitalLineAndStationCoverage() {
		Integer lineCount = jdbcTemplate.queryForObject(
			"SELECT COUNT(*) FROM realtime_provider_line_mappings WHERE provider_id = 'seoul-topis' AND supports_arrivals = TRUE",
			Integer.class
		);
		Integer stationCount = jdbcTemplate.queryForObject(
			"SELECT COUNT(*) FROM realtime_provider_station_mappings WHERE provider_id = 'seoul-topis' AND supports_arrivals = TRUE",
			Integer.class
		);

		assertThat(lineCount).isGreaterThanOrEqualTo(19);
		assertThat(stationCount).isGreaterThanOrEqualTo(680);
		assertMapping("station-2a2d0080fa4a", "seoul-4", "1004", "총신대입구(이수)", "432");
		assertMapping("station-de6fe37e2345", "line-30886152e4f8", "1092", "4.19 민주묘지", "943");
		assertMapping("station-8a417b330697", "line-80fc4d5350d4", "1005", "하남검단산", "558");
	}

	@Test
	@DisplayName("초기화는 기존 노선·역 매핑 행을 시드 값으로 덮어쓰지 않는다")
	void preservesExistingMappingRows() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:realtime-seed-preserve-" + UUID.randomUUID()
				+ ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		Flyway.configure()
			.dataSource(dataSource)
			.locations("classpath:db/migration/h2")
			.load()
			.migrate();
		var template = new JdbcTemplate(dataSource);
		template.update(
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
		template.update(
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

		RealtimeMappingSeedInitializer.seed(template, RealtimeMappingSeedCatalog.load());

		var line = template.queryForMap(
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
		var station = template.queryForMap(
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
		assertThat(template.queryForObject(
			"SELECT COUNT(*) FROM realtime_provider_station_mappings WHERE provider_id = 'seoul-topis'",
			Integer.class
		)).isGreaterThan(1);
	}

	@Test
	@DisplayName("bare ON CONFLICT가 의존하는 매핑 테이블의 유니크 제약 표면을 고정한다")
	void fixesUniqueConstraintsRelevantToBareOnConflict() {
		assertThat(uniqueConstraints(jdbcTemplate, "realtime_provider_line_mappings"))
			.containsExactlyInAnyOrder(
				List.of("provider_id", "provider_line_id"),
				List.of("provider_id", "line_id")
			);
		assertThat(uniqueConstraints(jdbcTemplate, "realtime_provider_station_mappings"))
			.containsExactlyInAnyOrder(
				List.of("provider_id", "provider_line_id", "provider_station_id"),
				List.of("provider_id", "line_id", "station_id")
			);
	}

	@Test
	@DisplayName("서울역 4호선은 제공기관 조회명 서울로 매핑된다")
	void mapsSeoulStationProviderQueryName() {
		var mapping = repository.findArrivalMapping(
			"seoul-topis",
			new RealtimeQuery("station-2af75c3d707b", "seoul-4", null, "서울역", null)
		);

		assertThat(mapping).containsInstanceOf(RealtimeMapping.class);
		RealtimeMapping value = mapping.orElseThrow();
		assertThat(value.queryName()).isEqualTo("서울");
		assertThat(value.providerStationId()).isEqualTo("1004000426");
		assertThat(value.liveEligible()).isTrue();
		assertThat(value.supportsArrivals()).isTrue();
	}

	private static List<List<String>> uniqueConstraints(JdbcTemplate template, String tableName) {
		List<Map<String, Object>> rows = template.queryForList(
			"""
				SELECT tc.constraint_name, kcu.column_name
				FROM information_schema.table_constraints tc
				JOIN information_schema.key_column_usage kcu
					ON tc.constraint_name = kcu.constraint_name
					AND tc.table_schema = kcu.table_schema
					AND tc.table_name = kcu.table_name
				WHERE LOWER(tc.table_schema) = 'public'
					AND LOWER(tc.table_name) = ?
					AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE')
				ORDER BY tc.constraint_name, kcu.ordinal_position
				""",
			tableName
		);
		Map<String, List<String>> columnsByConstraint = new LinkedHashMap<>();
		for (Map<String, Object> row : rows) {
			String constraintName = String.valueOf(row.get("CONSTRAINT_NAME"));
			String columnName = String.valueOf(row.get("COLUMN_NAME")).toLowerCase();
			columnsByConstraint.computeIfAbsent(constraintName, ignored -> new ArrayList<>())
				.add(columnName);
		}
		return List.copyOf(columnsByConstraint.values());
	}

	private static void assertMapping(
		String stationId,
		String lineId,
		String providerLineId,
		String queryName,
		String providerStationId
	) {
		var mapping = repository.findArrivalMapping(
			"seoul-topis",
			new RealtimeQuery(stationId, lineId, null, "요청역명", null)
		);

		assertThat(mapping)
			.as("mapping %s/%s", stationId, lineId)
			.isPresent();
		RealtimeMapping value = mapping.orElseThrow();
		assertThat(value.providerLineId()).isEqualTo(providerLineId);
		assertThat(value.queryName()).isEqualTo(queryName);
		assertThat(value.providerStationId()).isEqualTo(providerStationId);
		assertThat(value.supportsArrivals()).isTrue();
		assertThat(value.liveEligible()).isTrue();
	}
}
