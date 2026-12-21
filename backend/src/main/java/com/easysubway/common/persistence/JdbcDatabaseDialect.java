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
}
