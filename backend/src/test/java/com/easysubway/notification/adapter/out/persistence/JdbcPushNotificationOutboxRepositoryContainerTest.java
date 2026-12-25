package com.easysubway.notification.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.notification.domain.DevicePlatform;
import com.easysubway.notification.domain.PushNotification;
import com.easysubway.notification.domain.PushNotificationStatus;
import com.easysubway.notification.domain.PushNotificationType;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.PreparedStatementSetter;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
@DisplayName("PostgreSQL 푸시 알림 outbox 저장소")
class JdbcPushNotificationOutboxRepositoryContainerTest {

	@Container
	private static final PostgreSQLContainer<?> POSTGRES =
		new PostgreSQLContainer<>(DockerImageName.parse("postgres:16-alpine"));

	private static DriverManagerDataSource sharedDataSource;

	@BeforeAll
	static void migrateOnce() {
		sharedDataSource = new DriverManagerDataSource(
			POSTGRES.getJdbcUrl(),
			POSTGRES.getUsername(),
			POSTGRES.getPassword()
		);
		Flyway.configure()
			.configuration(java.util.Map.of("flyway.postgresql.transactional.lock", "false"))
			.dataSource(sharedDataSource)
			.locations("classpath:db/migration/postgresql")
			.load()
			.migrate();
	}

	@BeforeEach
	void cleanOutbox() {
		new JdbcTemplate(sharedDataSource).update("DELETE FROM push_notification_outbox");
	}

	@Test
	@DisplayName("idempotent 대기 알림 저장은 같은 트랜잭션 안에서 중복 키 예외 없이 기존 알림을 반환한다")
	void savePendingPushNotificationIfAbsentDoesNotAbortPostgresqlTransaction() {
		var jdbcTemplate = new JdbcTemplate(sharedDataSource);
		var repository = new JdbcPushNotificationOutboxRepository(jdbcTemplate);
		var transactionTemplate = new TransactionTemplate(new DataSourceTransactionManager(sharedDataSource));
		var pendingNotification = notification("push-postgres-idempotent", PushNotificationStatus.PENDING);
		var sentNotification = notification("push-postgres-idempotent", PushNotificationStatus.SENT);
		repository.savePushNotification(sentNotification);

		PushNotification savedNotification = transactionTemplate.execute(status -> {
			PushNotification existingNotification =
				repository.savePendingPushNotificationIfAbsent(pendingNotification);
			Integer count = jdbcTemplate.queryForObject(
				"SELECT COUNT(*) FROM push_notification_outbox WHERE notification_id = ?",
				Integer.class,
				pendingNotification.notificationId()
			);
			assertThat(count).isEqualTo(1);
			return existingNotification;
		});

		assertThat(savedNotification).isEqualTo(sentNotification);
		assertThat(repository.loadPushNotifications("anonymous-user-postgres"))
			.containsExactly(sentNotification);
	}

	@Test
	@DisplayName("PostgreSQL reWriteBatchedInserts=true 환경에서 배치 저장은 unnest CTE 단일 왕복으로 처리해 불필요한 IN 재조회를 없앤다")
	void savePendingPushNotificationsIfAbsentUsesSingleRoundTripUnnestUnderReWriteBatchedInserts() {
		var dataSource = new DriverManagerDataSource(
			POSTGRES.getJdbcUrl(),
			POSTGRES.getUsername(),
			POSTGRES.getPassword()
		);
		var properties = new Properties();
		properties.setProperty("reWriteBatchedInserts", "true");
		dataSource.setConnectionProperties(properties);

		AtomicInteger unnestChunkQueries = new AtomicInteger();
		List<Integer> observedInPlaceholderCounts = new ArrayList<>();
		var recordingJdbcTemplate = new JdbcTemplate(dataSource) {
			@Override
			public <T> List<T> query(String sql, PreparedStatementSetter pss, RowMapper<T> rowMapper) {
				if (sql.contains("FROM unnest(")) {
					unnestChunkQueries.incrementAndGet();
				}
				return super.query(sql, pss, rowMapper);
			}

			@Override
			public <T> List<T> query(String sql, RowMapper<T> rowMapper, Object... args) {
				if (sql.contains("WHERE notification_id IN (")) {
					observedInPlaceholderCounts.add(args.length);
				}
				return super.query(sql, rowMapper, args);
			}
		};
		var repository = new JdbcPushNotificationOutboxRepository(recordingJdbcTemplate);

		var alreadySent = notification("push-pg-batch-0", PushNotificationStatus.SENT);
		repository.savePushNotification(alreadySent);

		List<PushNotification> batch = new ArrayList<>(505);
		for (int index = 0; index < 505; index++) {
			batch.add(notification("push-pg-batch-" + index, PushNotificationStatus.PENDING));
		}

		List<PushNotification> resolved = repository.savePendingPushNotificationsIfAbsent(batch);

		// 505건은 500 + 5 = 2회 unnest CTE로 끝나며 기존 reWriteBatchedInserts(-2)로 인한 전량 IN 재조회가 0건이다.
		assertThat(unnestChunkQueries.get()).isEqualTo(2);
		assertThat(observedInPlaceholderCounts).isEmpty();
		assertThat(resolved).hasSize(505);
		assertThat(resolved.getFirst()).isEqualTo(alreadySent);
		assertThat(resolved.get(503).notificationId()).isEqualTo("push-pg-batch-503");
		assertThat(resolved.get(503).status()).isEqualTo(PushNotificationStatus.PENDING);
		assertThat(resolved.getLast().notificationId()).isEqualTo("push-pg-batch-504");
		assertThat(resolved.getLast().status()).isEqualTo(PushNotificationStatus.PENDING);

		observedInPlaceholderCounts.clear();
		assertThat(repository.loadPushNotificationsByIds(Arrays.asList(null, "push-pg-batch-0", "push-pg-batch-0", null)))
			.containsExactly(alreadySent);
		assertThat(observedInPlaceholderCounts).containsExactly(1);
	}

	@Test
	@DisplayName("PostgreSQL 동시 배치 클레임은 트랜잭션 잠금 중인 행을 건너뛰어 같은 행을 두 번 잡지 않는다")
	void concurrentClaimBatchesOnPostgreSqlDoNotClaimSameRows() throws Exception {
		var jdbcTemplate = new JdbcTemplate(sharedDataSource);
		var repository = new JdbcPushNotificationOutboxRepository(jdbcTemplate);
		var transactionTemplate = new TransactionTemplate(new DataSourceTransactionManager(sharedDataSource));
		for (int index = 0; index < 4; index++) {
			repository.savePushNotification(new PushNotification(
				"push-pg-concurrent-" + index,
				"anonymous-user-postgres",
				DevicePlatform.ANDROID,
				"device-token-push-pg-concurrent-" + index,
				PushNotificationType.REPORT_STATUS,
				"신고 처리 결과",
				"제보해 주신 신고가 확인되어 시설 정보에 반영되었습니다.",
				PushNotificationStatus.PENDING,
				LocalDateTime.of(2026, 6, 1, 0, index)
			));
		}
		var firstClaimed = new CountDownLatch(1);
		var releaseFirst = new CountDownLatch(1);
		var secondFinished = new CountDownLatch(1);
		ExecutorService executor = Executors.newFixedThreadPool(2);
		try {
			Future<List<PushNotification>> first = executor.submit(() -> transactionTemplate.execute(status -> {
				List<PushNotification> claimed = repository.claimPendingPushNotificationsBatch(2).orElseThrow();
				firstClaimed.countDown();
				try {
					if (!releaseFirst.await(10, TimeUnit.SECONDS)) {
						throw new IllegalStateException("first claim transaction was not released");
					}
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
					throw new IllegalStateException(exception);
				}
				return claimed;
			}));
			Future<List<PushNotification>> second = executor.submit(() -> {
				try {
					if (!firstClaimed.await(10, TimeUnit.SECONDS)) {
						throw new IllegalStateException("first claim did not start");
					}
				} catch (InterruptedException exception) {
					Thread.currentThread().interrupt();
					throw new IllegalStateException(exception);
				}
				List<PushNotification> claimed = transactionTemplate.execute(
					status -> repository.claimPendingPushNotificationsBatch(2).orElseThrow());
				secondFinished.countDown();
				return claimed;
			});

			assertThat(secondFinished.await(10, TimeUnit.SECONDS)).isTrue();
			releaseFirst.countDown();
			List<PushNotification> firstBatch = first.get(10, TimeUnit.SECONDS);
			List<PushNotification> secondBatch = second.get(10, TimeUnit.SECONDS);

			assertThat(firstBatch).hasSize(2);
			assertThat(secondBatch).hasSize(2);
			assertThat(firstBatch)
				.extracting(PushNotification::notificationId)
				.doesNotContainAnyElementsOf(secondBatch.stream()
					.map(PushNotification::notificationId)
					.toList());
			assertThat(repository.loadPushNotifications("anonymous-user-postgres"))
				.filteredOn(item -> item.notificationId().startsWith("push-pg-concurrent-"))
				.hasSize(4)
				.allMatch(item -> item.status() == PushNotificationStatus.PROCESSING);
		} finally {
			releaseFirst.countDown();
			executor.shutdownNow();
		}
	}

	@Test
	@DisplayName("PostgreSQL purgeCompletedBefore는 90일 지난 SENT·FAILED 행만 배치·SKIP LOCKED로 삭제하고 PENDING 및 최근 행은 보존한다")
	void purgeCompletedBeforeDeletesOnlyExpiredSentAndFailedRowsOnPostgresql() {
		var jdbcTemplate = new JdbcTemplate(sharedDataSource);
		var repository = new JdbcPushNotificationOutboxRepository(jdbcTemplate);
		LocalDateTime cutoff = LocalDateTime.of(2026, 6, 1, 0, 0);

		repository.savePushNotification(notificationAt("old-sent-1", PushNotificationStatus.SENT, cutoff.minusDays(5)));
		repository.savePushNotification(notificationAt("old-sent-2", PushNotificationStatus.SENT, cutoff.minusDays(3)));
		repository.savePushNotification(notificationAt("old-failed-1", PushNotificationStatus.FAILED, cutoff.minusDays(1), "TEMP"));
		repository.savePushNotification(notificationAt("old-pending", PushNotificationStatus.PENDING, cutoff.minusDays(10)));
		repository.savePushNotification(notificationAt("recent-sent", PushNotificationStatus.SENT, cutoff.plusDays(1)));

		int deleted = repository.purgeCompletedBefore(cutoff, 2, 10);

		assertThat(deleted).isEqualTo(3);
		assertThat(repository.loadPushNotifications("anonymous-user-postgres"))
			.extracting(PushNotification::notificationId)
			.containsExactlyInAnyOrder("old-pending", "recent-sent");
	}

	private PushNotification notificationAt(
		String notificationId,
		PushNotificationStatus status,
		LocalDateTime createdAt
	) {
		return notificationAt(notificationId, status, createdAt, null);
	}

	private PushNotification notificationAt(
		String notificationId,
		PushNotificationStatus status,
		LocalDateTime createdAt,
		String failureReason
	) {
		return new PushNotification(
			notificationId,
			"anonymous-user-postgres",
			DevicePlatform.ANDROID,
			"device-token-" + notificationId,
			PushNotificationType.REPORT_STATUS,
			"신고 처리 결과",
			"제보해 주신 신고가 확인되어 시설 정보에 반영되었습니다.",
			status,
			failureReason,
			createdAt
		);
	}

	private PushNotification notification(String notificationId, PushNotificationStatus status) {
		return new PushNotification(
			notificationId,
			"anonymous-user-postgres",
			DevicePlatform.ANDROID,
			"device-token-" + notificationId,
			PushNotificationType.REPORT_STATUS,
			"신고 처리 결과",
			"제보해 주신 신고가 확인되어 시설 정보에 반영되었습니다.",
			status,
			LocalDateTime.of(2026, 6, 19, 19, 40)
		);
	}
}
