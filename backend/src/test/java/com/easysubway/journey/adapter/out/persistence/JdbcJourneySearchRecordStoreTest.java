package com.easysubway.journey.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import com.easysubway.common.persistence.RecordingDialectDataSource;
import com.easysubway.journey.analytics.JourneySearchAggregateRow;
import com.easysubway.journey.analytics.JourneySearchKind;
import com.easysubway.journey.analytics.JourneySearchOutcome;
import com.easysubway.journey.analytics.JourneySearchRecord;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@DisplayName("JDBC Journey V3 검색 기록 저장소")
class JdbcJourneySearchRecordStoreTest {

	private DataSource dataSource;
	private JdbcJourneySearchRecordStore store;
	private JdbcTemplate jdbc;

	@BeforeEach
	void setUp() throws Exception {
		dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "sa", "");
		jdbc = new JdbcTemplate(dataSource);
		try (var connection = dataSource.getConnection()) {
			ScriptUtils.executeSqlScript(connection,
				new ClassPathResource("db/migration/h2/V78__journey_v3_search_records.sql"));
		}
		store = new JdbcJourneySearchRecordStore(dataSource);
	}

	private static JourneySearchRecord record(String day, JourneySearchKind kind, JourneySearchOutcome outcome,
		String engine, String stairFree, List<String> categories) {
		LocalDate date = LocalDate.parse(day);
		return new JourneySearchRecord(UUID.randomUUID().toString(), date, kind,
			outcome, outcome == JourneySearchOutcome.FOUND ? 200 : 422, outcome == JourneySearchOutcome.FOUND ? null : "ROUTE_NOT_FOUND",
			engine, "STEP_FREE", categories, stairFree);
	}

	@Test
	@DisplayName("기록을 저장하고 기간 안의 건수를 모든 구분 기준으로 묶어 돌려준다")
	void savesAndAggregatesWithinRange() {
		store.save(record("2026-10-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND,
			"UNKNOWN", "UNDETERMINED", List.of("FASTEST", "STAIR_FREE")));
		store.save(record("2026-10-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND,
			"UNKNOWN", "UNDETERMINED", List.of("FASTEST", "STAIR_FREE")));
		store.save(record("2026-10-02", JourneySearchKind.ARRIVE_BY, JourneySearchOutcome.NO_ROUTE,
			"suite/q/1", "NOT_APPLICABLE", List.of()));
		store.save(record("2026-09-01", JourneySearchKind.LAST_CONNECTION, JourneySearchOutcome.FOUND,
			"UNKNOWN", "UNKNOWN", List.of()));

		List<JourneySearchAggregateRow> rows = store.aggregate(LocalDate.parse("2026-10-01"), LocalDate.parse("2026-10-02"));

		assertThat(rows).extracting(JourneySearchAggregateRow::day, JourneySearchAggregateRow::kind,
				JourneySearchAggregateRow::outcome, JourneySearchAggregateRow::engineVersion,
				JourneySearchAggregateRow::stairFreeStatus, JourneySearchAggregateRow::alternativeCategories,
				JourneySearchAggregateRow::count)
			.containsExactlyInAnyOrder(
				tuple(LocalDate.parse("2026-10-01"), JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND,
					"UNKNOWN", "UNDETERMINED", "FASTEST,STAIR_FREE", 2L),
				tuple(LocalDate.parse("2026-10-02"), JourneySearchKind.ARRIVE_BY, JourneySearchOutcome.NO_ROUTE,
					"suite/q/1", "NOT_APPLICABLE", "", 1L));
	}

	@Test
	@DisplayName("개인정보가 될 수 있는 출발·도착역 열을 두지 않는다")
	void storesNoStationColumns() {
		List<String> columns = jdbc.queryForList(
			"SELECT LOWER(column_name) FROM information_schema.columns WHERE LOWER(table_name) = 'journey_v3_search_records'",
			String.class);

		assertThat(columns).isNotEmpty()
			.noneMatch(name -> name.contains("station") || name.contains("origin") || name.contains("destination")
				|| name.contains("user") || name.contains("session") || name.contains("request_id"));
	}

	@Test
	@DisplayName("정확한 검색 시각은 저장하지 않고 날짜(recorded_on)만 둔다")
	void storesOnlyRecordedDate() {
		List<String> columns = jdbc.queryForList(
			"SELECT LOWER(column_name) FROM information_schema.columns WHERE LOWER(table_name) = 'journey_v3_search_records'",
			String.class);

		assertThat(columns).contains("recorded_on").doesNotContain("recorded_at");
	}

	@Test
	@DisplayName("정의되지 않은 결과 분류·탐색 종류 값은 저장하지 못한다")
	void rejectsUnknownEnumValues() {
		assertThatThrownBy(() -> jdbc.update("""
			INSERT INTO journey_v3_search_records (record_id, recorded_on, search_kind, outcome,
				http_status, machine_code, engine_version, mobility_profile, alternative_categories, stair_free_status)
			VALUES ('x', CURRENT_DATE, 'DEPART_AT', 'SUCCESS_MAYBE', 200, NULL, 'UNKNOWN', 'STEP_FREE', '', 'UNKNOWN')
			""")).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
	}

	@Test
	@DisplayName("기준일보다 이전 날짜의 기록만 지우고 기준일 이후 기록은 남긴다")
	void deletesOnlyRecordsBeforeCutoff() {
		store.save(record("2026-07-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		store.save(record("2026-07-02", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		store.save(record("2026-07-03", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));

		int deleted = store.purgeRecordedBefore(LocalDate.parse("2026-07-02"));

		assertThat(deleted).isEqualTo(1);
		assertThat(store.aggregate(LocalDate.parse("2026-01-01"), LocalDate.parse("2026-12-31")))
			.extracting(JourneySearchAggregateRow::day)
			.containsExactlyInAnyOrder(LocalDate.parse("2026-07-02"), LocalDate.parse("2026-07-03"));
	}

	@Test
	@DisplayName("만료 기록이 배치 크기를 넘어도 여러 배치로 모두 삭제하고 기준일 이후 기록은 보존한다")
	void purgesExpiredRecordsAcrossMultipleBatches() {
		int expiredCount = JdbcJourneySearchRecordStore.DELETE_BATCH_SIZE + 15;
		LocalDate expiredDay = LocalDate.parse("2026-07-01");
		List<Object[]> expiredRows = IntStream.range(0, expiredCount)
			.mapToObj(i -> new Object[] {
				UUID.randomUUID().toString(), expiredDay, "DEPART_AT", "FOUND", 200, null,
				"UNKNOWN", "STEP_FREE", "", "UNKNOWN"
			})
			.toList();
		jdbc.batchUpdate(
			"""
				INSERT INTO journey_v3_search_records (record_id, recorded_on, search_kind, outcome,
					http_status, machine_code, engine_version, mobility_profile, alternative_categories, stair_free_status)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				""",
			expiredRows
		);
		store.save(record("2026-07-02", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		store.save(record("2026-07-03", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));

		int deleted = store.purgeRecordedBefore(LocalDate.parse("2026-07-02"));

		assertThat(deleted).isEqualTo(expiredCount);
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM journey_v3_search_records", Integer.class))
			.isEqualTo(2);
	}

	@Test
	@DisplayName("만료 기록 수가 배치 크기의 정확한 배수여도 청크 경계까지 모두 삭제한다")
	void purgesExpiredRecordsAtExactBatchBoundary() {
		for (int i = 0; i < 4; i++) {
			store.save(record("2026-07-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		}
		store.save(record("2026-07-02", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));

		int deleted = store.purgeRecordedBefore(LocalDate.parse("2026-07-02"), 2, 5);

		assertThat(deleted).isEqualTo(4);
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM journey_v3_search_records", Integer.class))
			.isEqualTo(1);
	}

	@Test
	@DisplayName("배치 상한에 도달하면 지정 배치 수만큼만 삭제하고 멈춘다")
	void stopsPurgeAtMaxBatchesCap() {
		for (int i = 0; i < 5; i++) {
			store.save(record("2026-07-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		}

		int deleted = store.purgeRecordedBefore(LocalDate.parse("2026-07-02"), 2, 2);

		assertThat(deleted).isEqualTo(4);
		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM journey_v3_search_records", Integer.class))
			.isEqualTo(1);
	}

	@Test
	@DisplayName("purgeRecordedBefore는 메서드 전체 @Transactional 없이 PostgreSQL에서 FOR UPDATE SKIP LOCKED와 배치별 REQUIRES_NEW 커밋을 쓴다")
	void purgeRecordedBeforeUsesPerBatchTransactionsAndSkipLockedOnPostgresql() throws NoSuchMethodException {
		assertThat(JdbcJourneySearchRecordStore.class
			.getMethod("purgeRecordedBefore", LocalDate.class)
			.getAnnotation(Transactional.class))
			.isNull();

		LocalDate cutoff = LocalDate.parse("2026-07-02");
		var pgRecorder = RecordingDialectDataSource.of("PostgreSQL", 2, 1);
		var pgStore = new JdbcJourneySearchRecordStore(pgRecorder.dataSource());

		int pgDeleted = pgStore.purgeRecordedBefore(cutoff, 2, 5);

		assertThat(pgDeleted).isEqualTo(3);
		assertThat(pgRecorder.commitCount()).isEqualTo(2);
		assertThat(pgRecorder.executedSql())
			.hasSize(2)
			.allSatisfy(sql -> assertThat(sql).contains("FOR UPDATE SKIP LOCKED").contains("LIMIT ?"));

		for (int i = 0; i < 3; i++) {
			store.save(record("2026-07-01", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));
		}
		store.save(record("2026-07-02", JourneySearchKind.DEPART_AT, JourneySearchOutcome.FOUND, "UNKNOWN", "UNKNOWN", List.of()));

		var outerTx = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		outerTx.executeWithoutResult(status -> {
			int deleted = store.purgeRecordedBefore(cutoff, 2, 5);
			assertThat(deleted).isEqualTo(3);
			status.setRollbackOnly();
		});

		assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM journey_v3_search_records", Integer.class))
			.isEqualTo(1);
	}
}
