package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("V1·V14·V49·V68·V78·V85·V91–V93·V97 운영 조회·정리 인덱스 계약")
class AdminMissingIndexesMigrationTest {

	@Test
	@DisplayName("H2 전체 migration 적용 후 대상 인덱스 존재·컬럼 순서·정렬 방향과 폐기 인덱스 제거 상태를 유지한다")
	void h2MigrationPinsTargetIndexesAndColumnOrder() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:admin-missing-indexes-audit;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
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
			SELECT COUNT(*)
			FROM "flyway_schema_history"
			WHERE "version" IN ('1', '14', '49', '68', '78', '85', '91', '92', '93', '97')
				AND "success" = TRUE
			""", Integer.class)).isEqualTo(10);

		Map<String, List<String>> indexColumns = loadIndexColumns(jdbcTemplate);

		assertThat(indexColumns)
			.containsEntry(
				"idx_facility_reports_user_created",
				List.of("user_id ASC", "created_at DESC", "report_id ASC")
			)
			.containsEntry(
				"idx_push_notification_outbox_created",
				List.of("created_at DESC", "notification_id DESC")
			)
			.containsEntry(
				"idx_push_notification_outbox_failed_created",
				List.of("status ASC", "created_at DESC", "notification_id DESC")
			)
			.containsEntry(
				"idx_route_feedbacks_rating_created",
				List.of("rating ASC", "created_at DESC", "feedback_id ASC")
			)
			.containsEntry(
				"idx_admin_incidents_opened",
				List.of("opened_at DESC", "incident_id DESC")
			)
			.containsEntry(
				"idx_data_collection_runs_completed",
				List.of("source ASC", "status ASC", "completed_at DESC", "run_id DESC")
			)
			.containsEntry(
				"idx_data_collection_runs_completed_partial",
				List.of("status ASC", "source ASC", "completed_at DESC")
			)
			.containsEntry(
				"idx_user_activity_events_occurred",
				List.of("occurred_at DESC", "user_id ASC")
			)
			.containsEntry(
				"idx_error_events_category_occurred",
				List.of("category ASC", "last_occurred_at DESC", "id DESC")
			)
			.containsEntry(
				"idx_service_notice_unpublished_published_partial",
				List.of("unpublished_at ASC", "published_at DESC", "expires_at ASC")
			)
			.containsEntry(
				"idx_transit_master_override_audits_target",
				List.of("entity_type ASC", "entity_id ASC", "audit_id DESC")
			)
			.containsEntry(
				"idx_realtime_arrival_retained_until",
				List.of("retained_until ASC")
			)
			.containsEntry(
				"idx_error_events_last_occurred_at",
				List.of("last_occurred_at DESC")
			)
			.containsEntry(
				"idx_journey_v3_search_records_recorded_on",
				List.of("recorded_on ASC")
			)
			.doesNotContainKeys(
				"idx_user_activity_events_user_occurred",
				"idx_service_notice_unpublished_published"
			);
	}

	private static Map<String, List<String>> loadIndexColumns(JdbcTemplate jdbcTemplate) {
		Map<String, List<String>> result = new TreeMap<>();
		jdbcTemplate.query("""
			SELECT LOWER(index_name) AS index_name,
				LOWER(column_name) AS column_name,
				UPPER(ordering_specification) AS ordering_specification
			FROM information_schema.index_columns
			WHERE LOWER(table_name) IN (
				'facility_reports',
				'push_notification_outbox',
				'route_feedbacks',
				'admin_incidents',
				'data_collection_runs',
				'user_activity_events',
				'error_events',
				'service_notice',
				'transit_master_override_audits',
				'realtime_arrival_observations',
				'journey_v3_search_records'
			)
			ORDER BY LOWER(index_name), ordinal_position
			""", rs -> {
				String indexName = rs.getString("index_name");
				String columnSpec = rs.getString("column_name") + " " + rs.getString("ordering_specification");
				result.computeIfAbsent(indexName, ignored -> new java.util.ArrayList<>()).add(columnSpec);
			});
		return result;
	}
}
