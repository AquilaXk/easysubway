package com.easysubway.common.persistence;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * Shared singleton PostgreSQL 16 Testcontainers instance reused across all backend container
 * tests in a JVM run, eliminating repeated container boots and redundant 96-migration Flyway runs.
 *
 * <p>Tests that share the default migrated {@code public} schema call {@link #migratedDataSource()}
 * and clean the tables they touch; tests that drop/recreate {@code public} or mutate seeded master
 * rows request an isolated database via {@link #isolatedDatabaseUrl(String)}.
 */
public final class SharedPostgresTestContainer {

	private static final DockerImageName IMAGE = DockerImageName.parse("postgres:16-alpine");
	private static final ReentrantLock START_LOCK = new ReentrantLock();
	private static final ReentrantLock MIGRATION_LOCK = new ReentrantLock();
	private static final ReentrantLock DATABASE_LOCK = new ReentrantLock();
	private static final Set<String> CREATED_DATABASES = ConcurrentHashMap.newKeySet();
	private static volatile PostgreSQLContainer<?> container;
	private static volatile boolean defaultSchemaMigrated;

	private SharedPostgresTestContainer() {
	}

	public static PostgreSQLContainer<?> container() {
		PostgreSQLContainer<?> started = container;
		if (started != null) {
			return started;
		}
		START_LOCK.lock();
		try {
			started = container;
			if (started == null) {
				PostgreSQLContainer<?> created = new PostgreSQLContainer<>(IMAGE);
				created.start();
				container = created;
				started = created;
			}
			return started;
		} finally {
			START_LOCK.unlock();
		}
	}

	public static DriverManagerDataSource migratedDataSource() {
		PostgreSQLContainer<?> pg = container();
		ensureDefaultSchemaMigrated();
		return new DriverManagerDataSource(
			pg.getJdbcUrl(),
			pg.getUsername(),
			pg.getPassword()
		);
	}

	public static void ensureDefaultSchemaMigrated() {
		if (defaultSchemaMigrated) {
			return;
		}
		PostgreSQLContainer<?> pg = container();
		MIGRATION_LOCK.lock();
		try {
			if (defaultSchemaMigrated) {
				return;
			}
			Flyway.configure()
				.configuration(Map.of("flyway.postgresql.transactional.lock", "false"))
				.dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
				.locations("classpath:db/migration/postgresql")
				.load()
				.migrate();
			defaultSchemaMigrated = true;
		} finally {
			MIGRATION_LOCK.unlock();
		}
	}

	/**
	 * Creates (once per JVM) and returns the JDBC URL for an isolated database inside the shared
	 * PostgreSQL container so schema-destructive tests cannot interfere with the migrated default DB.
	 */
	public static String isolatedDatabaseUrl(String databaseName) {
		if (databaseName == null || !databaseName.matches("[a-z][a-z0-9_]{1,62}")) {
			throw new IllegalArgumentException("invalid PostgreSQL test database name: " + databaseName);
		}
		PostgreSQLContainer<?> pg = container();
		if (!CREATED_DATABASES.contains(databaseName)) {
			DATABASE_LOCK.lock();
			try {
				if (!CREATED_DATABASES.contains(databaseName)) {
					try (Connection connection = DriverManager.getConnection(
						pg.getJdbcUrl(),
						pg.getUsername(),
						pg.getPassword()
					); var statement = connection.createStatement()) {
						statement.execute("CREATE DATABASE " + databaseName);
					} catch (SQLException exception) {
						throw new IllegalStateException("failed to create isolated test database " + databaseName, exception);
					}
					CREATED_DATABASES.add(databaseName);
				}
			} finally {
				DATABASE_LOCK.unlock();
			}
		}
		return replaceDatabaseName(pg.getJdbcUrl(), pg.getDatabaseName(), databaseName);
	}

	static String replaceDatabaseName(String baseUrl, String currentDatabaseName, String targetDatabaseName) {
		int queryIndex = baseUrl.indexOf('?');
		String withoutQuery = queryIndex >= 0 ? baseUrl.substring(0, queryIndex) : baseUrl;
		String query = queryIndex >= 0 ? baseUrl.substring(queryIndex) : "";
		String suffix = "/" + currentDatabaseName;
		if (!withoutQuery.endsWith(suffix)) {
			throw new IllegalStateException("unexpected PostgreSQL JDBC URL format: " + baseUrl);
		}
		return withoutQuery.substring(0, withoutQuery.length() - suffix.length()) + "/" + targetDatabaseName + query;
	}
}
