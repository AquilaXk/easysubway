package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V93 service_notice 부분 인덱스 migration")
class ServiceNoticePartialIndexMigrationTest {

	@Test
	@DisplayName("H2 migration은 V93에서 service_notice 인덱스를 대체하고 기준선 인덱스를 유지한다")
	void h2MigrationReplacesServiceNoticeIndex() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:service-notice-partial-index-v93;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		Flyway.configure()
			.dataSource(dataSource)
			.locations("classpath:db/migration/h2")
			.load()
			.migrate();
		var jdbcTemplate = new JdbcTemplate(dataSource);

		assertThat(jdbcTemplate.queryForObject("""
			SELECT COUNT(*) FROM "flyway_schema_history" WHERE "version" = '93' AND "success" = TRUE
			""", Integer.class)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) = 'service_notice'
			""", String.class))
			.contains(
				"idx_service_notice_active",
				"idx_service_notice_unpublished_published_partial"
			)
			.doesNotContain("idx_service_notice_unpublished_published");
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) = 'data_collection_runs'
			""", String.class))
			.contains("idx_data_collection_runs_completed");
	}
}
