package com.easysubway.datapack.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.datapack.domain.DatapackReleaseRequest;
import java.sql.Statement;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;

@DisplayName("JdbcDatapackReleaseRequestRepository claim")
class JdbcDatapackReleaseRequestRepositoryClaimTest {

	private static final String SHA = "a".repeat(64);
	private static final LocalDateTime T0 = LocalDateTime.parse("2026-07-06T00:00:00");

	@Test
	@DisplayName("select 뒤 다른 worker가 먼저 claim하면 loser는 request를 반환하지 않는다")
	void skipsCandidateWhenAnotherWorkerWinsAfterSelection() {
		var candidate = DatapackReleaseRequest.requested(
			"appr-1", "cand-1", "scope-1", "production",
			SHA, SHA, SHA, "alice", T0).approve("bob", T0);
		var losingJdbc = new JdbcTemplate() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> T execute(ConnectionCallback<T> action) {
				return (T) JdbcDatabaseDialect.H2;
			}

			@Override
			@SuppressWarnings("unchecked")
			public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
				return List.of((T) candidate);
			}

			@Override
			public int update(String sql, Object... args) {
				return 0;
			}
		};
		var repository = new JdbcDatapackReleaseRequestRepository(losingJdbc);

		assertThat(repository.claimReconciliationDue(
			T0.plusMinutes(10), T0.plusMinutes(10), T0.plusMinutes(20), 100)).isEmpty();
	}

	@Test
	@DisplayName("다건 후보 배치 선점 시 갱신 성공(1)만 반환하고 경합 패배(0)와 SUCCESS_NO_INFO(-2)는 제외한다")
	void claimsMultiCandidateBatchPreservingExactWinnerOnly() {
		var first = DatapackReleaseRequest.requested(
			"appr-1", "cand-1", "scope-1", "production", SHA, SHA, SHA, "alice", T0).approve("bob", T0);
		var second = DatapackReleaseRequest.requested(
			"appr-2", "cand-2", "scope-1", "production", SHA, SHA, SHA, "alice", T0).approve("bob", T0);
		var third = DatapackReleaseRequest.requested(
			"appr-3", "cand-3", "scope-1", "production", SHA, SHA, SHA, "alice", T0).approve("bob", T0);
		var batchJdbc = new JdbcTemplate() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> T execute(ConnectionCallback<T> action) {
				return (T) JdbcDatabaseDialect.H2;
			}

			@Override
			@SuppressWarnings("unchecked")
			public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
				return List.of((T) first, (T) second, (T) third);
			}

			@Override
			public int[] batchUpdate(String sql, List<Object[]> batchArgs) {
				assertThat(batchArgs).hasSize(3);
				return new int[] { 1, 0, Statement.SUCCESS_NO_INFO };
			}
		};
		var repository = new JdbcDatapackReleaseRequestRepository(batchJdbc);

		assertThat(repository.claimReconciliationDue(
			T0.plusMinutes(10), T0.plusMinutes(10), T0.plusMinutes(20), 100))
			.containsExactly(first);
	}

	@Test
	@DisplayName("PostgreSQL claimReconciliationDue는 FOR UPDATE SKIP LOCKED와 RETURNING * 단일 쿼리로 선점한다")
	void claimsReconciliationDueWithSingleReturningQueryOnPostgreSql() {
		var candidate = DatapackReleaseRequest.requested(
			"appr-pg", "cand-pg", "scope-1", "production", SHA, SHA, SHA, "alice", T0).approve("bob", T0);
		List<String> executedSql = new ArrayList<>();
		List<Object[]> executedArgs = new ArrayList<>();
		var pgJdbc = new JdbcTemplate() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> T execute(ConnectionCallback<T> action) {
				return (T) JdbcDatabaseDialect.POSTGRESQL;
			}

			@Override
			@SuppressWarnings("unchecked")
			public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
				executedSql.add(sql);
				executedArgs.add(args);
				return List.of((T) candidate);
			}
		};
		var repository = new JdbcDatapackReleaseRequestRepository(pgJdbc);
		var cutoff = T0.plusMinutes(10);
		var now = T0.plusMinutes(11);
		var leaseUntil = T0.plusMinutes(20);

		assertThat(repository.claimReconciliationDue(cutoff, now, leaseUntil, 50))
			.containsExactly(candidate);
		assertThat(executedSql).hasSize(1);
		assertThat(executedSql.getFirst())
			.contains("UPDATE datapack_release_request")
			.contains("FOR UPDATE SKIP LOCKED")
			.contains("RETURNING *");
		assertThat(executedArgs.getFirst()).containsExactly(leaseUntil, cutoff, now, 50);
	}
}
