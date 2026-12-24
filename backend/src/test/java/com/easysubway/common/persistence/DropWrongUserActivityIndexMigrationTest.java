package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V92 잘못된 user_activity 인덱스 제거 migration")
class DropWrongUserActivityIndexMigrationTest {

	@Test
	@DisplayName("H2 migration은 V92에서 user_id 선행 인덱스만 제거하고 기준선 인덱스를 유지한다")
	void h2MigrationDropsWrongUserActivityIndex() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:drop-wrong-user-activity-index-v92;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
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
			SELECT COUNT(*) FROM "flyway_schema_history" WHERE "version" = '92' AND "success" = TRUE
			""", Integer.class)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) = 'user_activity_events'
			""", String.class))
			.contains("idx_user_activity_events_occurred")
			.doesNotContain("idx_user_activity_events_user_occurred");
	}
}
