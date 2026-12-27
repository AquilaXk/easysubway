package com.easysubway.common.persistence;

import java.time.LocalDateTime;
import java.util.Objects;
import javax.sql.DataSource;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Shared JDBC dialect detector used by persistence adapters to select
 * PostgreSQL-specific SQL paths while preserving H2 test compatibility.
 */
public enum JdbcDatabaseDialect {
	POSTGRESQL,
	H2;

	private static final String POSTGRESQL_DELETE_ADMIN_LOGIN_AUDITS_SQL = """
		DELETE FROM admin_login_audits
		WHERE audit_id IN (
			SELECT audit_id
			FROM admin_login_audits
			WHERE occurred_at < ?
			LIMIT ?
			FOR UPDATE SKIP LOCKED
		)
		""";

	private static final String H2_DELETE_ADMIN_LOGIN_AUDITS_SQL = """
		DELETE FROM admin_login_audits
		WHERE audit_id IN (
			SELECT audit_id
			FROM admin_login_audits
			WHERE occurred_at < ?
			LIMIT ?
		)
		""";

	public boolean isPostgreSql() {
		return this == POSTGRESQL;
	}

	public boolean isH2() {
		return this == H2;
	}

	public static JdbcDatabaseDialect detect(JdbcTemplate jdbcTemplate) {
		return detect(jdbcTemplate, POSTGRESQL);
	}

	public static JdbcDatabaseDialect detect(JdbcTemplate jdbcTemplate, JdbcDatabaseDialect defaultWhenUnknown) {
		Objects.requireNonNull(jdbcTemplate, "jdbcTemplate");
		Objects.requireNonNull(defaultWhenUnknown, "defaultWhenUnknown");
		JdbcDatabaseDialect dialect = jdbcTemplate.execute((ConnectionCallback<JdbcDatabaseDialect>) connection -> {
			String productName = connection.getMetaData().getDatabaseProductName();
			if ("H2".equalsIgnoreCase(productName)) {
				return H2;
			}
			if (productName != null && productName.toLowerCase(java.util.Locale.ROOT).contains("postgres")) {
				return POSTGRESQL;
			}
			return defaultWhenUnknown;
		});
		return dialect == null ? defaultWhenUnknown : dialect;
	}

	public static int deleteInBatches(
		JdbcTemplate jdbcTemplate,
		String sql,
		int batchSize,
		int maxBatches,
		Object... prefixArgs
	) {
		return deleteInBatchTransactions(jdbcTemplate, null, sql, batchSize, maxBatches, prefixArgs);
	}

	/**
	 * Selects PostgreSQL or H2 SQL for the current connection dialect and runs batched updates/deletes
	 * in independent per-batch transactions ({@code REQUIRES_NEW}).
	 */
	public static int deleteInBatchesForDialect(
		JdbcTemplate jdbcTemplate,
		String postgresqlSql,
		String h2Sql,
		int batchSize,
		int maxBatches,
		Object... prefixArgs
	) {
		JdbcDatabaseDialect dialect = detect(jdbcTemplate);
		String sql = dialect == POSTGRESQL ? postgresqlSql : h2Sql;
		TransactionTemplate batchTx = perBatchTransactionTemplate(jdbcTemplate);
		return deleteInBatchTransactions(jdbcTemplate, batchTx, sql, batchSize, maxBatches, prefixArgs);
	}

	/**
	 * 각 삭제 배치를 독립 트랜잭션({@code REQUIRES_NEW} 또는 제공된 {@link TransactionTemplate})으로 커밋해
	 * 대량 보관 기한 정리 중 긴 락 보유와 MVCC 팽창을 피한다.
	 */
	public static int deleteInBatchTransactions(
		JdbcTemplate jdbcTemplate,
		TransactionTemplate transactionTemplate,
		String sql,
		int batchSize,
		int maxBatches,
		Object... prefixArgs
	) {
		Objects.requireNonNull(jdbcTemplate, "jdbcTemplate");
		Objects.requireNonNull(sql, "sql");
		if (batchSize <= 0) {
			throw new IllegalArgumentException("batchSize must be positive");
		}
		if (maxBatches <= 0) {
			throw new IllegalArgumentException("maxBatches must be positive");
		}
		int prefixCount = prefixArgs == null ? 0 : prefixArgs.length;
		Object[] args = new Object[prefixCount + 1];
		if (prefixCount > 0) {
			System.arraycopy(prefixArgs, 0, args, 0, prefixCount);
		}
		args[prefixCount] = batchSize;
		int totalDeleted = 0;
		for (int batch = 0; batch < maxBatches; batch++) {
			int deleted;
			if (transactionTemplate != null) {
				Integer count = transactionTemplate.execute(status -> jdbcTemplate.update(sql, args));
				deleted = count == null ? 0 : count;
			} else {
				deleted = jdbcTemplate.update(sql, args);
			}
			totalDeleted += deleted;
			if (deleted < batchSize) {
				break;
			}
		}
		return totalDeleted;
	}

	/** {@link JdbcTemplate}의 {@link DataSource}로 배치별 독립 트랜잭션({@code REQUIRES_NEW}) 템플릿을 생성한다. */
	public static TransactionTemplate perBatchTransactionTemplate(JdbcTemplate jdbcTemplate) {
		Objects.requireNonNull(jdbcTemplate, "jdbcTemplate");
		DataSource dataSource = jdbcTemplate.getDataSource();
		if (dataSource == null) {
			return null;
		}
		TransactionTemplate template = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
		template.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
		return template;
	}

	/**
	 * {@code admin_login_audits}의 보관 기간(180일) 만료 행을 배치별 트랜잭션과 PostgreSQL
	 * {@code FOR UPDATE SKIP LOCKED}로 안전하게 삭제한다.
	 */
	public static int purgeAdminLoginAuditsBefore(
		JdbcTemplate jdbcTemplate,
		JdbcDatabaseDialect dialect,
		TransactionTemplate transactionTemplate,
		LocalDateTime cutoff,
		int batchSize,
		int maxBatches
	) {
		Objects.requireNonNull(cutoff, "cutoff");
		String sql = dialect == POSTGRESQL
			? POSTGRESQL_DELETE_ADMIN_LOGIN_AUDITS_SQL
			: H2_DELETE_ADMIN_LOGIN_AUDITS_SQL;
		return deleteInBatchTransactions(jdbcTemplate, transactionTemplate, sql, batchSize, maxBatches, cutoff);
	}
}
