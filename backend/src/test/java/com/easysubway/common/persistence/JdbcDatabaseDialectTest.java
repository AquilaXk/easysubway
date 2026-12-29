package com.easysubway.common.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;

@DisplayName("공용 JDBC 방언 감지기")
class JdbcDatabaseDialectTest {

	@Test
	@DisplayName("H2와 PostgreSQL 제품명을 대소문자 무관하게 판별한다")
	void detectsH2AndPostgresqlDialects() throws Exception {
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("H2")))
			.isEqualTo(JdbcDatabaseDialect.H2);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("h2")))
			.isEqualTo(JdbcDatabaseDialect.H2);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("PostgreSQL")))
			.isEqualTo(JdbcDatabaseDialect.POSTGRESQL);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("Aurora PostgreSQL")))
			.isEqualTo(JdbcDatabaseDialect.POSTGRESQL);

		assertThat(JdbcDatabaseDialect.H2.isH2()).isTrue();
		assertThat(JdbcDatabaseDialect.H2.isPostgreSql()).isFalse();
		assertThat(JdbcDatabaseDialect.POSTGRESQL.isPostgreSql()).isTrue();
		assertThat(JdbcDatabaseDialect.POSTGRESQL.isH2()).isFalse();
	}

	@Test
	@DisplayName("알 수 없거나 null 제품명은 지정된 기본 방언으로 폴백한다")
	void fallsBackToDefaultWhenProductNameIsUnknownOrNull() throws Exception {
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("SQLite")))
			.isEqualTo(JdbcDatabaseDialect.POSTGRESQL);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName(null)))
			.isEqualTo(JdbcDatabaseDialect.POSTGRESQL);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName("SQLite"), JdbcDatabaseDialect.H2))
			.isEqualTo(JdbcDatabaseDialect.H2);
		assertThat(JdbcDatabaseDialect.detect(templateWithProductName(null), JdbcDatabaseDialect.H2))
			.isEqualTo(JdbcDatabaseDialect.H2);
	}

	@Test
	@DisplayName("JdbcTemplate execute가 null을 반환하면 기본 방언을 반환한다")
	void fallsBackToDefaultWhenExecuteReturnsNull() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		when(mockTemplate.execute(any(ConnectionCallback.class))).thenReturn(null);

		assertThat(JdbcDatabaseDialect.detect(mockTemplate))
			.isEqualTo(JdbcDatabaseDialect.POSTGRESQL);
		assertThat(JdbcDatabaseDialect.detect(mockTemplate, JdbcDatabaseDialect.H2))
			.isEqualTo(JdbcDatabaseDialect.H2);
	}

	@Test
	@DisplayName("null 인자는 거부한다")
	void rejectsNullArguments() throws Exception {
		JdbcTemplate template = templateWithProductName("H2");

		assertThatThrownBy(() -> JdbcDatabaseDialect.detect(null))
			.isInstanceOf(NullPointerException.class)
			.hasMessage("jdbcTemplate");
		assertThatThrownBy(() -> JdbcDatabaseDialect.detect(template, null))
			.isInstanceOf(NullPointerException.class)
			.hasMessage("defaultWhenUnknown");
	}

	@Test
	@DisplayName("deleteInBatches는 배치 크기보다 적게 삭제될 때까지 반복 합산한다")
	void deleteInBatchesLoopsUntilPartialBatch() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		String sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample WHERE cutoff < ? LIMIT ?)";
		when(mockTemplate.update(sql, "2026-07-01", 10)).thenReturn(10, 10, 3);

		int totalDeleted = JdbcDatabaseDialect.deleteInBatches(mockTemplate, sql, 10, 5, "2026-07-01");

		assertThat(totalDeleted).isEqualTo(23);
		verify(mockTemplate, times(3)).update(sql, "2026-07-01", 10);
	}

	@Test
	@DisplayName("deleteInBatches는 삭제 수가 배치 크기의 정확한 배수여도 남은 행이 없을 때까지 확인한다")
	void deleteInBatchesDeletesExactBatchBoundary() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		String sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample LIMIT ?)";
		when(mockTemplate.update(sql, 2)).thenReturn(2, 2, 0);

		int totalDeleted = JdbcDatabaseDialect.deleteInBatches(mockTemplate, sql, 2, 5);

		assertThat(totalDeleted).isEqualTo(4);
		verify(mockTemplate, times(3)).update(sql, 2);
	}

	@Test
	@DisplayName("deleteInBatches는 삭제 대상이 없으면 0을 반환한다")
	void deleteInBatchesReturnsZeroWhenNoRowsMatch() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		String sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample LIMIT ?)";
		when(mockTemplate.update(sql, 5)).thenReturn(0);

		int totalDeleted = JdbcDatabaseDialect.deleteInBatches(mockTemplate, sql, 5, 3);

		assertThat(totalDeleted).isZero();
		verify(mockTemplate, times(1)).update(sql, 5);
	}

	@Test
	@DisplayName("deleteInBatches는 maxBatches 상한에 도달하면 중단한다")
	void deleteInBatchesStopsAtMaxBatches() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		String sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample LIMIT ?)";
		when(mockTemplate.update(sql, 2)).thenReturn(2, 2, 2);

		int totalDeleted = JdbcDatabaseDialect.deleteInBatches(mockTemplate, sql, 2, 2);

		assertThat(totalDeleted).isEqualTo(4);
		verify(mockTemplate, times(2)).update(sql, 2);
	}

	@Test
	@DisplayName("deleteInBatches는 null prefixArgs도 batchSize만 전달해 실행한다")
	void deleteInBatchesHandlesNullPrefixArgs() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		String sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample LIMIT ?)";
		when(mockTemplate.update(sql, 5)).thenReturn(1);

		int totalDeleted = JdbcDatabaseDialect.deleteInBatches(mockTemplate, sql, 5, 3, (Object[]) null);

		assertThat(totalDeleted).isEqualTo(1);
		verify(mockTemplate, times(1)).update(sql, 5);
	}

	@Test
	@DisplayName("deleteInBatches는 잘못된 인자를 거부한다")
	void deleteInBatchesRejectsInvalidArguments() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);

		assertThatThrownBy(() -> JdbcDatabaseDialect.deleteInBatches(null, "DELETE", 10, 1))
			.isInstanceOf(NullPointerException.class)
			.hasMessage("jdbcTemplate");
		assertThatThrownBy(() -> JdbcDatabaseDialect.deleteInBatches(mockTemplate, null, 10, 1))
			.isInstanceOf(NullPointerException.class)
			.hasMessage("sql");
		assertThatThrownBy(() -> JdbcDatabaseDialect.deleteInBatches(mockTemplate, "DELETE", 0, 1))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("batchSize must be positive");
		assertThatThrownBy(() -> JdbcDatabaseDialect.deleteInBatches(mockTemplate, "DELETE", 10, 0))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessage("maxBatches must be positive");
	}

	@Test
	@DisplayName("purgeAdminLoginAuditsBefore는 PostgreSQL에서 FOR UPDATE SKIP LOCKED를, H2에서 표준 LIMIT을 사용한다")
	void purgeAdminLoginAuditsSelectsDialectSpecificSql() {
		JdbcTemplate mockTemplate = mock(JdbcTemplate.class);
		var cutoff = java.time.LocalDateTime.of(2026, 1, 1, 0, 0);
		when(mockTemplate.update(any(String.class), org.mockito.ArgumentMatchers.any(Object[].class))).thenReturn(1);

		assertThat(JdbcDatabaseDialect.purgeAdminLoginAuditsBefore(
			mockTemplate, JdbcDatabaseDialect.POSTGRESQL, null, cutoff, 10, 2
		)).isEqualTo(1);
		assertThat(JdbcDatabaseDialect.purgeAdminLoginAuditsBefore(
			mockTemplate, JdbcDatabaseDialect.H2, null, cutoff, 10, 2
		)).isEqualTo(1);
		assertThat(JdbcDatabaseDialect.perBatchTransactionTemplate(mockTemplate)).isNull();
	}

	@Test
	@DisplayName("deleteInBatchesForDialect는 PostgreSQL·H2 방언별 SQL을 선택하고 배치마다 독립 커밋한다")
	void deleteInBatchesForDialectSelectsSqlAndCommitsEachBatch() {
		String pgSql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample WHERE cutoff < ? LIMIT ? FOR UPDATE SKIP LOCKED)";
		String h2Sql = "DELETE FROM sample WHERE id IN (SELECT id FROM sample WHERE cutoff < ? LIMIT ?)";

		var pgRecorder = RecordingDialectDataSource.of("PostgreSQL", 2, 1);
		int pgDeleted = JdbcDatabaseDialect.deleteInBatchesForDialect(
			new JdbcTemplate(pgRecorder.dataSource()),
			pgSql,
			h2Sql,
			2,
			5,
			"2026-07-01"
		);

		assertThat(pgDeleted).isEqualTo(3);
		assertThat(pgRecorder.commitCount()).isEqualTo(2);
		assertThat(pgRecorder.executedSql()).containsExactly(pgSql, pgSql);

		var h2Recorder = RecordingDialectDataSource.of("H2", 1);
		int h2Deleted = JdbcDatabaseDialect.deleteInBatchesForDialect(
			new JdbcTemplate(h2Recorder.dataSource()),
			pgSql,
			h2Sql,
			2,
			5,
			"2026-07-01"
		);

		assertThat(h2Deleted).isEqualTo(1);
		assertThat(h2Recorder.commitCount()).isEqualTo(1);
		assertThat(h2Recorder.executedSql()).containsExactly(h2Sql);
	}

	private static JdbcTemplate templateWithProductName(String productName) throws Exception {
		DataSource dataSource = mock(DataSource.class);
		Connection connection = mock(Connection.class);
		DatabaseMetaData metadata = mock(DatabaseMetaData.class);
		when(dataSource.getConnection()).thenReturn(connection);
		when(connection.getMetaData()).thenReturn(metadata);
		when(metadata.getDatabaseProductName()).thenReturn(productName);
		return new JdbcTemplate(dataSource);
	}
}
