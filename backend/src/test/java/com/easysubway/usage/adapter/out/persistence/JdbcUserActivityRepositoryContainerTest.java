package com.easysubway.usage.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.realtime.adapter.out.persistence.JdbcRealtimeArrivalArchiveRepository;
import com.easysubway.realtime.domain.RealtimeArrivalObservation;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
@DisplayName("PostgreSQL 사용자 활동 저장소")
class JdbcUserActivityRepositoryContainerTest {

	@Container
	private static final PostgreSQLContainer<?> POSTGRES =
		new PostgreSQLContainer<>(DockerImageName.parse("postgres:16-alpine"));

	@Test
	@DisplayName("UTC로 저장된 활동은 한국 날짜로 묶고 한국 자정 경계로 기간을 자른다")
	void summarizeUserActivityGroupsByKoreanDate() {
		var dataSource = new DriverManagerDataSource(
			POSTGRES.getJdbcUrl(),
			POSTGRES.getUsername(),
			POSTGRES.getPassword()
		);
		Flyway.configure()
			.configuration(java.util.Map.of("flyway.postgresql.transactional.lock", "false"))
			.dataSource(dataSource)
			.locations("classpath:db/migration/postgresql")
			.load()
			.migrate();
		var jdbcTemplate = new JdbcTemplate(dataSource);
		var repository = new JdbcUserActivityRepository(jdbcTemplate);

		var summary = KoreanDateActivityScenario.seedAndSummarize(repository);

		KoreanDateActivityScenario.assertGroupedByKoreanDate(summary);

		// PostgreSQL 배치별 SKIP LOCKED 보관 기한 정리(api_traffic_events·user_activity_events·admin_login_audits·realtime_arrival_observations)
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
	}
}
