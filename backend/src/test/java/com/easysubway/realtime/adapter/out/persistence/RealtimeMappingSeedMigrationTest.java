package com.easysubway.realtime.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.realtime.application.RealtimeQuery;
import com.easysubway.realtime.domain.RealtimeMapping;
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
