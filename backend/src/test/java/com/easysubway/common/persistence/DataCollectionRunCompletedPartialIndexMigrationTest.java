package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V97 data_collection_runs 완료 실행 부분 인덱스 migration")
class DataCollectionRunCompletedPartialIndexMigrationTest {

	@Test
	@DisplayName("H2 migration은 V97과 COMPLETED 조회 보조 인덱스를 만들고 V85 인덱스를 유지한다")
	void h2MigrationCreatesCompletedPartialIndex() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:data-collection-run-completed-index-v97;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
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
			SELECT COUNT(*) FROM "flyway_schema_history" WHERE "version" = '97' AND "success" = TRUE
			""", Integer.class)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForList("""
			SELECT LOWER(index_name)
			FROM information_schema.indexes
			WHERE LOWER(table_name) = 'data_collection_runs'
			""", String.class))
			.contains(
				"idx_data_collection_runs_completed",
				"idx_data_collection_runs_completed_partial"
			);
		assertThat(jdbcTemplate.query("""
			SELECT LOWER(column_name) || ' ' || UPPER(ordering_specification)
			FROM information_schema.index_columns
			WHERE LOWER(index_name) = 'idx_data_collection_runs_completed_partial'
			ORDER BY ordinal_position
			""", (rs, rowNum) -> rs.getString(1)))
			.isEqualTo(List.of("status ASC", "source ASC", "completed_at DESC"));
	}
}
