package com.easysubway.common.persistence;

import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;

/**
 * JDBC dialect and per-batch transaction verification helper for persistence unit tests.
 */
public final class RecordingDialectDataSource {

	private final DataSource dataSource;
	private final List<String> executedSql = new ArrayList<>();
	private final AtomicInteger commitCount = new AtomicInteger();

	private RecordingDialectDataSource(DataSource dataSource) {
		this.dataSource = dataSource;
	}

	public static RecordingDialectDataSource of(String databaseProductName, int... updateCounts) {
		try {
			DataSource dataSource = mock(DataSource.class);
			var recorder = new RecordingDialectDataSource(dataSource);
			var updateIndex = new AtomicInteger();

			when(dataSource.getConnection()).thenAnswer(invocation -> {
				Connection connection = mock(Connection.class);
				DatabaseMetaData metaData = mock(DatabaseMetaData.class);
				var autoCommit = new AtomicBoolean(true);

				when(connection.getMetaData()).thenReturn(metaData);
				when(metaData.getDatabaseProductName()).thenReturn(databaseProductName);
				when(connection.getAutoCommit()).thenAnswer(ignored -> autoCommit.get());
				doAnswer(arg -> {
					autoCommit.set(arg.getArgument(0));
					return null;
				}).when(connection).setAutoCommit(anyBoolean());
				doAnswer(ignored -> {
					recorder.commitCount.incrementAndGet();
					return null;
				}).when(connection).commit();
				when(connection.prepareStatement(anyString())).thenAnswer(arg -> {
					String sql = arg.getArgument(0);
					recorder.executedSql.add(sql);
					PreparedStatement statement = mock(PreparedStatement.class);
					when(statement.executeUpdate()).thenAnswer(ignored -> {
						int idx = updateIndex.getAndIncrement();
						return idx < updateCounts.length ? updateCounts[idx] : 0;
					});
					return statement;
				});
				return connection;
			});
			return recorder;
		} catch (SQLException exception) {
			throw new IllegalStateException("failed to create recording dialect DataSource", exception);
		}
	}

	public DataSource dataSource() {
		return dataSource;
	}

	public List<String> executedSql() {
		return List.copyOf(executedSql);
	}

	public int commitCount() {
		return commitCount.get();
	}
}
