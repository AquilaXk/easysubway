package com.easysubway.common.persistence;

import java.util.Objects;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * Shared JDBC dialect detector used by persistence adapters to select
 * PostgreSQL-specific SQL paths while preserving H2 test compatibility.
 */
public enum JdbcDatabaseDialect {
	POSTGRESQL,
	H2;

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
			int deleted = jdbcTemplate.update(sql, args);
			totalDeleted += deleted;
			if (deleted < batchSize) {
				break;
			}
		}
		return totalDeleted;
	}
}
