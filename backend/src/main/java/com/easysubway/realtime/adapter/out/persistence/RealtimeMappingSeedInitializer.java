package com.easysubway.realtime.adapter.out.persistence;

import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 운영 계열 프로필에서 수도권 실시간 provider 매핑 시드를 DB에 반영한다.
 *
 * <p>PostgreSQL과 H2 PostgreSQL 모드 모두 {@code ON CONFLICT DO NOTHING}으로 신규 행만 추가한다. 기존 행은
 * 덮어쓰지 않아 운영 중 수동 보정이나 외부 변경을 보존하고, 앱 재기동이 반복돼도 같은 결과로 수렴하게 한다.
 * H2 2.3.232 PostgreSQL 모드는 충돌 대상 컬럼을 나열하는 {@code ON CONFLICT (...)} 문법을 지원하지 않아
 * bare 문법을 쓰며, 숨겨지는 유니크 제약 표면은 회귀 테스트로 고정한다.
 */
@Component
@Profile("prod | staging | release | prod-like")
final class RealtimeMappingSeedInitializer implements ApplicationRunner {

	private final JdbcTemplate jdbcTemplate;

	RealtimeMappingSeedInitializer(DataSource dataSource) {
		this.jdbcTemplate = new JdbcTemplate(dataSource);
	}

	@Override
	public void run(ApplicationArguments args) {
		seed(jdbcTemplate, RealtimeMappingSeedCatalog.load());
	}

	static void seed(JdbcTemplate jdbcTemplate, RealtimeMappingSeedCatalog catalog) {
		insertLines(jdbcTemplate, catalog.lines());
		insertStations(jdbcTemplate, catalog.stations());
	}

	private static void insertLines(
		JdbcTemplate jdbcTemplate,
		List<RealtimeMappingSeedCatalog.LineSeed> lines
	) {
		String sql = """
			INSERT INTO realtime_provider_line_mappings (
				provider_id, provider_line_id, line_id, provider_line_name,
				supports_arrivals, supports_train_positions, mapping_confidence,
				provider_priority, coverage_region, cache_version
			) VALUES (?, ?, ?, ?, ?, ?, 'OFFICIAL', 10, 'capital', 1)
			ON CONFLICT DO NOTHING
			""";
		List<Object[]> args = new ArrayList<>(lines.size());
		for (RealtimeMappingSeedCatalog.LineSeed line : lines) {
			args.add(new Object[] {
				RealtimeMappingSeedCatalog.PROVIDER_ID,
				line.providerLineId(),
				line.lineId(),
				line.providerLineName(),
				line.supportsArrivals(),
				line.supportsTrainPositions()
			});
		}
		jdbcTemplate.batchUpdate(sql, args);
	}

	private static void insertStations(
		JdbcTemplate jdbcTemplate,
		List<RealtimeMappingSeedCatalog.StationSeed> stations
	) {
		String sql = """
			INSERT INTO realtime_provider_station_mappings (
				provider_id, provider_line_id, provider_station_id, station_id, line_id,
				query_name, supports_arrivals, supports_train_positions, mapping_confidence, cache_version
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'OFFICIAL', 1)
			ON CONFLICT DO NOTHING
			""";
		List<Object[]> args = new ArrayList<>(stations.size());
		for (RealtimeMappingSeedCatalog.StationSeed station : stations) {
			args.add(new Object[] {
				RealtimeMappingSeedCatalog.PROVIDER_ID,
				station.providerLineId(),
				station.providerStationId(),
				station.stationId(),
				station.lineId(),
				station.queryName(),
				station.supportsArrivals(),
				station.supportsTrainPositions()
			});
		}
		jdbcTemplate.batchUpdate(sql, args);
	}
}
