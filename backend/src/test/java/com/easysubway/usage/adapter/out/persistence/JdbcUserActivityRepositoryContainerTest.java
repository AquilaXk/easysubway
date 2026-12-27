package com.easysubway.usage.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.admin.errors.adapter.out.persistence.JdbcErrorEventRepository;
import com.easysubway.admin.errors.domain.ErrorEvent;
import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.common.persistence.SharedPostgresTestContainer;
import com.easysubway.journey.adapter.out.persistence.JdbcJourneySearchRecordStore;
import com.easysubway.journey.analytics.JourneySearchKind;
import com.easysubway.journey.analytics.JourneySearchOutcome;
import com.easysubway.journey.analytics.JourneySearchRecord;
import com.easysubway.realtime.adapter.out.persistence.JdbcRealtimeArrivalArchiveRepository;
import com.easysubway.realtime.domain.RealtimeArrivalObservation;
import com.easysubway.report.adapter.out.persistence.JdbcFacilityReportRepository;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportType;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

@DisplayName("PostgreSQL 사용자 활동 저장소")
class JdbcUserActivityRepositoryContainerTest {

	@Test
	@DisplayName("UTC로 저장된 활동은 한국 날짜로 묶고 한국 자정 경계로 기간을 자른다")
	void summarizeUserActivityGroupsByKoreanDate() {
		var dataSource = SharedPostgresTestContainer.migratedDataSource();
		var jdbcTemplate = new JdbcTemplate(dataSource);
		jdbcTemplate.update("DELETE FROM api_traffic_events");
		jdbcTemplate.update("DELETE FROM user_activity_events");
		jdbcTemplate.update("DELETE FROM admin_login_audits");
		jdbcTemplate.update("DELETE FROM realtime_arrival_observations");
		jdbcTemplate.update("DELETE FROM error_events");
		jdbcTemplate.update("DELETE FROM journey_v3_search_records");
		jdbcTemplate.update("DELETE FROM facility_reports WHERE report_id LIKE 'pg-purge-%'");
		var repository = new JdbcUserActivityRepository(jdbcTemplate);

		var summary = KoreanDateActivityScenario.seedAndSummarize(repository);

		KoreanDateActivityScenario.assertGroupedByKoreanDate(summary);

		// PostgreSQL 배치별 SKIP LOCKED 보관 기한 정리(api_traffic_events·user_activity_events·admin_login_audits·realtime_arrival_observations·error_events·journey_v3_search_records·facility_reports)
		LocalDateTime cutoff = LocalDateTime.of(2026, 6, 1, 0, 0);
		jdbcTemplate.update("DELETE FROM api_traffic_events");
		jdbcTemplate.update("DELETE FROM user_activity_events");
		jdbcTemplate.update("DELETE FROM admin_login_audits");

		repository.recordApiTraffic(200, 10, cutoff.minusDays(95));
		repository.recordApiTraffic(200, 15, cutoff.minusDays(91));
		repository.recordApiTraffic(200, 20, cutoff.minusDays(10));
		assertThat(repository.purgeApiTrafficBefore(cutoff.minusDays(90), 1, 10)).isEqualTo(2);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM api_traffic_events", Integer.class)).isEqualTo(1);

		repository.recordUserActivity("u-old-1", cutoff.minusDays(100));
		repository.recordUserActivity("u-old-2", cutoff.minusDays(92));
		repository.recordUserActivity("u-keep", cutoff.minusDays(5));
		assertThat(repository.purgeUserActivityBefore(cutoff.minusDays(90), 1, 10)).isEqualTo(2);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM user_activity_events", Integer.class)).isEqualTo(1);

		jdbcTemplate.update(
			"INSERT INTO admin_login_audits (login_id, auth_method, outcome, reason, occurred_at) VALUES (?, 'LOCAL', 'SUCCESS', NULL, ?)",
			"admin", cutoff.minusDays(200));
		jdbcTemplate.update(
			"INSERT INTO admin_login_audits (login_id, auth_method, outcome, reason, occurred_at) VALUES (?, 'LOCAL', 'SUCCESS', NULL, ?)",
			"admin", cutoff.minusDays(10));
		int purgedAudits = JdbcDatabaseDialect.purgeAdminLoginAuditsBefore(
			jdbcTemplate,
			JdbcDatabaseDialect.POSTGRESQL,
			JdbcDatabaseDialect.perBatchTransactionTemplate(jdbcTemplate),
			cutoff.minusDays(180),
			1,
			10
		);
		assertThat(purgedAudits).isEqualTo(1);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM admin_login_audits", Integer.class)).isEqualTo(1);

		var archiveRepo = new JdbcRealtimeArrivalArchiveRepository(dataSource);
		Instant archiveCutoff = Instant.parse("2026-07-13T00:00:00Z");
		archiveRepo.saveAll(List.of(
			new RealtimeArrivalObservation("seoul-topis", "st-1", "l-1", "1001", "1001001", "1001",
				Instant.parse("2026-06-01T00:00:00Z"), Instant.parse("2026-06-01T00:00:10Z"),
				60, 50, "상행", "소요산", Instant.parse("2026-07-01T00:00:10Z")),
			new RealtimeArrivalObservation("seoul-topis", "st-1", "l-1", "1001", "1001001", "1002",
				Instant.parse("2026-06-20T00:00:00Z"), Instant.parse("2026-06-20T00:00:10Z"),
				60, 50, "상행", "소요산", Instant.parse("2026-07-20T00:00:10Z"))
		));
		assertThat(archiveRepo.deleteExpired(archiveCutoff)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM realtime_arrival_observations", Integer.class))
			.isEqualTo(1);

		var errorRepo = new JdbcErrorEventRepository(dataSource);
		Instant errorCutoff = Instant.parse("2026-06-01T00:00:00Z");
		errorRepo.upsertOccurrence(new ErrorEvent(null, errorCutoff.minusSeconds(7200), errorCutoff.minusSeconds(3600),
			"INTERNAL_ERROR", "SYSTEM", 500, "GET", "/api/v3/journeys", "IllegalStateException",
			"a".repeat(64), "corr-old", 1));
		errorRepo.upsertOccurrence(new ErrorEvent(null, errorCutoff.plusSeconds(60), errorCutoff.plusSeconds(120),
			"INTERNAL_ERROR", "SYSTEM", 500, "GET", "/api/v3/journeys", "IllegalStateException",
			"b".repeat(64), "corr-new", 1));
		assertThat(errorRepo.deleteOlderThan(errorCutoff)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM error_events", Integer.class)).isEqualTo(1);

		var journeyStore = new JdbcJourneySearchRecordStore(dataSource);
		LocalDate journeyCutoff = LocalDate.of(2026, 6, 1);
		journeyStore.save(new JourneySearchRecord("rec-old", journeyCutoff.minusDays(5), JourneySearchKind.DEPART_AT,
			JourneySearchOutcome.FOUND, 200, null, "v3", "WHEELCHAIR", List.of("FASTEST"), "VERIFIED"));
		journeyStore.save(new JourneySearchRecord("rec-new", journeyCutoff.plusDays(1), JourneySearchKind.DEPART_AT,
			JourneySearchOutcome.FOUND, 200, null, "v3", "WHEELCHAIR", List.of("FASTEST"), "VERIFIED"));
		assertThat(journeyStore.purgeRecordedBefore(journeyCutoff)).isEqualTo(1);
		assertThat(jdbcTemplate.queryForObject("SELECT COUNT(*) FROM journey_v3_search_records", Integer.class))
			.isEqualTo(1);

		String v96IndexDef = jdbcTemplate.queryForObject("""
			SELECT indexdef
			FROM pg_indexes
			WHERE schemaname = 'public'
				AND tablename = 'facility_reports'
				AND indexname = 'idx_facility_reports_privacy_purge'
			""", String.class);
		assertThat(v96IndexDef)
			.contains("created_at")
			.contains("deleted-user");

		var reportRepo = new JdbcFacilityReportRepository(dataSource, objectKey -> { });
		reportRepo.saveReport(new FacilityReport(
			"pg-purge-old", "user-old", "station-1", "facility-1",
			FacilityReportType.BROKEN, "오래된 신고", "photo.jpg", "image/jpeg", null,
			new BigDecimal("37.5000000"), new BigDecimal("127.0000000"), null,
			FacilityReportStatus.SUBMITTED, cutoff.minusDays(400), null, null
		));
		reportRepo.saveReport(new FacilityReport(
			"pg-purge-new", "user-new", "station-1", "facility-1",
			FacilityReportType.BROKEN, "최근 신고", "photo2.jpg", "image/jpeg", null,
			new BigDecimal("37.5000000"), new BigDecimal("127.0000000"), null,
			FacilityReportStatus.SUBMITTED, cutoff.minusDays(10), null, null
		));
		assertThat(reportRepo.purgePersonalDataCreatedBefore(cutoff.minusDays(365))).isEqualTo(1);
		assertThat(reportRepo.loadReport("pg-purge-old").orElseThrow().userId())
			.isEqualTo(FacilityReport.ANONYMIZED_USER_ID);
		assertThat(reportRepo.loadReport("pg-purge-new").orElseThrow().userId())
			.isEqualTo("user-new");
		jdbcTemplate.update("DELETE FROM facility_reports WHERE report_id LIKE 'pg-purge-%'");
	}
}
