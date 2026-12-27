package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V94 expires_at 및 V95·V96 운영 성능 인덱스 migration")
class PerformanceOperationalIndexesMigrationTest {

	@Test
	@DisplayName("H2 migration은 V94 expires_at 컬럼과 V95·V96 성능 인덱스 5종을 만든다")
	void h2MigrationCreatesExpiresAtColumnAndOperationalIndexes() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:perf-operational-indexes-v94-v96;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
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
			SELECT COUNT(*) FROM "flyway_schema_history" WHERE "version" IN ('94', '95', '96') AND "success" = TRUE
			""", Integer.class)).isEqualTo(3);
		assertThat(jdbcTemplate.queryForObject("""
			SELECT COUNT(*)
			FROM information_schema.columns
			WHERE LOWER(table_name) = 'facility_operational_status'
				AND LOWER(column_name) = 'expires_at'
				AND is_nullable = 'YES'
			""", Integer.class)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) IN (
				'push_notification_outbox',
				'facility_operational_status',
				'admin_login_audits',
				'facility_reports'
			)
			""", String.class))
			.contains(
				"idx_push_notification_outbox_pending_claim",
				"idx_push_notification_outbox_completed_created",
				"idx_facility_operational_status_out_of_service",
				"idx_admin_login_audits_occurred_at",
				"idx_facility_reports_privacy_purge"
			);
	}
}
