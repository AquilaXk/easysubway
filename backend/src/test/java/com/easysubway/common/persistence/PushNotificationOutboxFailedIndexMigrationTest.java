package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V91 FAILED 푸시 outbox 인덱스 migration")
class PushNotificationOutboxFailedIndexMigrationTest {

	@Test
	@DisplayName("H2 migration은 V91과 FAILED 푸시 outbox 보조 인덱스를 만든다")
	void h2MigrationCreatesFailedPushOutboxIndex() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:push-outbox-failed-index-v91;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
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
			SELECT COUNT(*) FROM "flyway_schema_history" WHERE "version" = '91' AND "success" = TRUE
			""", Integer.class)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) = 'push_notification_outbox'
			""", String.class))
			.contains(
				"idx_push_notification_outbox_created",
				"idx_push_notification_outbox_failed_created"
			);
	}
}
