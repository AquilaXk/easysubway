package com.easysubway.notification.adapter.out.persistence;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.notification.application.port.in.PushNotificationHistoryQuery;
import com.easysubway.notification.application.port.out.LoadPendingPushNotificationOutboxPort;
import com.easysubway.notification.application.port.out.LoadPushNotificationOutboxPort;
import com.easysubway.notification.application.port.out.SavePushNotificationOutboxPort;
import com.easysubway.notification.application.port.out.SearchPushNotificationOutboxPort;
import com.easysubway.notification.application.port.out.SummarizePushNotificationOutboxPort;
import com.easysubway.notification.domain.DevicePlatform;
import com.easysubway.notification.domain.PushNotification;
import com.easysubway.notification.domain.PushNotificationDashboardSummary;
import com.easysubway.notification.domain.PushNotificationFailureReasonCount;
import com.easysubway.notification.domain.PushNotificationStatus;
import com.easysubway.notification.domain.PushNotificationType;
import com.easysubway.user.application.port.out.DeleteUserPushNotificationPort;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@Profile("prod | staging | release | prod-like")
public class JdbcPushNotificationOutboxRepository implements
	LoadPushNotificationOutboxPort,
	LoadPendingPushNotificationOutboxPort,
	SavePushNotificationOutboxPort,
	SearchPushNotificationOutboxPort,
	SummarizePushNotificationOutboxPort,
	DeleteUserPushNotificationPort {

	private static final Duration PROCESSING_CLAIM_TIMEOUT = Duration.ofMinutes(5);
	private static final int MAX_CLAIM_BATCH_SIZE = 1000;
	public static final Duration COMPLETED_RETENTION = Duration.ofDays(90);
	static final int RETENTION_DELETE_BATCH_SIZE = 1_000;
	private static final int MAX_RETENTION_DELETE_BATCHES = 100;
	private static final String POSTGRESQL_PURGE_COMPLETED_SQL = """
		DELETE FROM push_notification_outbox
		WHERE notification_id IN (
			SELECT notification_id
			FROM push_notification_outbox
			WHERE status IN ('SENT', 'FAILED')
				AND created_at < ?
			LIMIT ?
			FOR UPDATE SKIP LOCKED
		)
		""";
	private static final String H2_PURGE_COMPLETED_SQL = """
		DELETE FROM push_notification_outbox
		WHERE notification_id IN (
			SELECT notification_id
			FROM push_notification_outbox
			WHERE status IN ('SENT', 'FAILED')
				AND created_at < ?
			LIMIT ?
		)
		""";

	private final JdbcTemplate jdbcTemplate;
	private final JdbcDatabaseDialect databaseDialect;

	@Autowired
	public JdbcPushNotificationOutboxRepository(DataSource dataSource) {
		this(new JdbcTemplate(dataSource));
	}

	JdbcPushNotificationOutboxRepository(JdbcTemplate jdbcTemplate) {
		this.jdbcTemplate = jdbcTemplate;
		this.databaseDialect = JdbcDatabaseDialect.detect(jdbcTemplate);
	}

	@Override
	public List<PushNotification> loadPushNotifications(String userId) {
		return jdbcTemplate.query(
			"""
				SELECT notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					created_at
				FROM push_notification_outbox
				WHERE user_id = ?
				ORDER BY created_at ASC, notification_id ASC
				""",
			this::mapPushNotification,
			userId
		);
	}

	@Override
	public List<PushNotification> loadPendingPushNotifications(String userId) {
		return jdbcTemplate.query(
			"""
				SELECT notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					created_at
				FROM push_notification_outbox
				WHERE user_id = ?
					AND (
						status = ?
						OR (
							status = ?
							AND processing_claimed_at < ?
						)
					)
				ORDER BY created_at ASC, notification_id ASC
				""",
			this::mapPushNotification,
			userId,
			PushNotificationStatus.PENDING.name(),
			PushNotificationStatus.PROCESSING.name(),
			processingClaimExpiresBefore()
		);
	}

	@Override
	public Optional<List<PushNotification>> claimPendingPushNotificationsBatch(int limit) {
		if (limit < 1 || limit > MAX_CLAIM_BATCH_SIZE) {
			throw new IllegalArgumentException("limit must be between 1 and " + MAX_CLAIM_BATCH_SIZE);
		}
		LocalDateTime claimedAt = LocalDateTime.now(ZoneOffset.UTC);
		LocalDateTime staleBefore = claimedAt.minus(PROCESSING_CLAIM_TIMEOUT);
		if (databaseDialect == JdbcDatabaseDialect.POSTGRESQL) {
			List<PushNotification> claimed = jdbcTemplate.query(
				"""
					UPDATE push_notification_outbox
					SET status = ?,
						failure_reason = NULL,
						processing_claimed_at = ?
					WHERE notification_id IN (
						SELECT notification_id
						FROM (
							SELECT notification_id, created_at
							FROM (
								SELECT notification_id, created_at
								FROM push_notification_outbox
								WHERE status = ?
								ORDER BY created_at ASC, notification_id ASC
								LIMIT ?
								FOR UPDATE SKIP LOCKED
							) pending_candidates
							UNION ALL
							SELECT notification_id, created_at
							FROM (
								SELECT notification_id, created_at
								FROM push_notification_outbox
								WHERE status = ?
									AND processing_claimed_at < ?
								ORDER BY processing_claimed_at ASC, created_at ASC, notification_id ASC
								LIMIT ?
								FOR UPDATE SKIP LOCKED
							) stale_candidates
						) candidates
						ORDER BY created_at ASC, notification_id ASC
						LIMIT ?
					)
					RETURNING notification_id,
						user_id,
						platform,
						device_token,
						notification_type,
						title,
						body,
						status,
						failure_reason,
						created_at
					""",
				this::mapPushNotification,
				PushNotificationStatus.PROCESSING.name(),
				claimedAt,
				PushNotificationStatus.PENDING.name(),
				limit,
				PushNotificationStatus.PROCESSING.name(),
				staleBefore,
				limit,
				limit
			);
			return Optional.of(claimed);
		}
		List<String> candidateIds = jdbcTemplate.queryForList(
			"""
				SELECT notification_id
				FROM (
					SELECT notification_id, created_at FROM (
						SELECT notification_id, created_at
						FROM push_notification_outbox
						WHERE status = ?
						ORDER BY created_at ASC
						LIMIT ?
					) pending_candidates
					UNION ALL
					SELECT notification_id, created_at FROM (
						SELECT notification_id, created_at
						FROM push_notification_outbox
						WHERE status = ?
							AND processing_claimed_at < ?
						ORDER BY processing_claimed_at ASC, created_at ASC
						LIMIT ?
					) stale_candidates
				) candidates
				ORDER BY created_at ASC, notification_id ASC
				LIMIT ?
				""",
			String.class,
			PushNotificationStatus.PENDING.name(),
			limit,
			PushNotificationStatus.PROCESSING.name(),
			staleBefore,
			limit,
			limit
		);
		if (candidateIds.isEmpty()) {
			return Optional.of(List.of());
		}
		List<String> claimedIds = new ArrayList<>(candidateIds.size());
		for (String notificationId : candidateIds) {
			if (claimPendingPushNotificationById(notificationId, claimedAt, staleBefore) == 1) {
				claimedIds.add(notificationId);
			}
		}
		if (claimedIds.isEmpty()) {
			return Optional.of(List.of());
		}
		Map<String, PushNotification> loadedById = new LinkedHashMap<>(claimedIds.size());
		for (PushNotification loaded : loadPushNotificationsByIds(claimedIds)) {
			loadedById.put(loaded.notificationId(), loaded);
		}
		List<PushNotification> claimed = new ArrayList<>(claimedIds.size());
		for (String notificationId : claimedIds) {
			PushNotification notification = loadedById.get(notificationId);
			if (notification != null) {
				claimed.add(notification);
			}
		}
		return Optional.of(claimed);
	}

	@Override
	public List<String> loadPendingPushNotificationUserIds() {
		return jdbcTemplate.query(
			"""
				SELECT user_id
				FROM push_notification_outbox
				WHERE status = ?
					OR (
						status = ?
						AND processing_claimed_at < ?
					)
				GROUP BY user_id
				ORDER BY MIN(created_at) ASC, user_id ASC
				""",
			(resultSet, rowNumber) -> resultSet.getString("user_id"),
			PushNotificationStatus.PENDING.name(),
			PushNotificationStatus.PROCESSING.name(),
			processingClaimExpiresBefore()
		);
	}

	@Override
	public PushNotification savePushNotification(PushNotification notification) {
		if (databaseDialect == JdbcDatabaseDialect.POSTGRESQL) {
			upsertPushNotificationWithPostgresql(notification);
			return notification;
		}
		if (updatePushNotification(notification) == 0) {
			try {
				insertPushNotification(notification);
			} catch (DuplicateKeyException exception) {
				updatePushNotification(notification);
			}
		}
		return notification;
	}

	private void upsertPushNotificationWithPostgresql(PushNotification notification) {
		jdbcTemplate.update(
			"""
				INSERT INTO push_notification_outbox (
					notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					processing_claimed_at,
					created_at
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT (notification_id) DO UPDATE SET
					user_id = EXCLUDED.user_id,
					platform = EXCLUDED.platform,
					device_token = EXCLUDED.device_token,
					notification_type = EXCLUDED.notification_type,
					title = EXCLUDED.title,
					body = EXCLUDED.body,
					status = EXCLUDED.status,
					failure_reason = EXCLUDED.failure_reason,
					processing_claimed_at = EXCLUDED.processing_claimed_at,
					created_at = EXCLUDED.created_at
				""",
			pushNotificationParameters(notification)
		);
	}

	private static final int BULK_BATCH_CHUNK_SIZE = 500;

	@Override
	public PushNotification savePendingPushNotificationIfAbsent(PushNotification notification) {
		if (insertPendingPushNotificationIfAbsent(notification) > 0) {
			return notification;
		}
		return loadPushNotification(notification.notificationId())
			.orElse(notification);
	}

	@Override
	public List<PushNotification> savePendingPushNotificationsIfAbsent(List<PushNotification> notifications) {
		if (notifications == null || notifications.isEmpty()) {
			return List.of();
		}
		if (notifications.size() == 1) {
			return List.of(savePendingPushNotificationIfAbsent(notifications.getFirst()));
		}
		if (databaseDialect == JdbcDatabaseDialect.POSTGRESQL) {
			return savePendingPushNotificationsIfAbsentWithPostgresql(notifications);
		}
		String insertSql = """
			INSERT INTO push_notification_outbox (
				notification_id, user_id, platform, device_token, notification_type,
				title, body, status, failure_reason, processing_claimed_at, created_at
			)
			SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
			WHERE NOT EXISTS (
				SELECT 1 FROM push_notification_outbox WHERE notification_id = ?
			)
			""";
		List<String> conflictedIds = new ArrayList<>();
		for (int start = 0; start < notifications.size(); start += BULK_BATCH_CHUNK_SIZE) {
			List<PushNotification> chunk = notifications.subList(
				start, Math.min(start + BULK_BATCH_CHUNK_SIZE, notifications.size()));
			List<Object[]> batchArgs = new ArrayList<>(chunk.size());
			for (PushNotification notification : chunk) {
				batchArgs.add(new Object[] {
					notification.notificationId(),
					notification.userId(),
					notification.platform().name(),
					notification.deviceToken(),
					notification.type().name(),
					notification.title(),
					notification.body(),
					notification.status().name(),
					notification.failureReason(),
					null,
					notification.createdAt(),
					notification.notificationId()
				});
			}
			int[] counts = jdbcTemplate.batchUpdate(insertSql, batchArgs);
			for (int index = 0; index < chunk.size(); index++) {
				if (counts[index] <= 0) {
					conflictedIds.add(chunk.get(index).notificationId());
				}
			}
		}
		if (conflictedIds.isEmpty()) {
			return List.copyOf(notifications);
		}
		Map<String, PushNotification> existingById = new LinkedHashMap<>(conflictedIds.size());
		for (PushNotification existing : loadPushNotificationsByIds(conflictedIds)) {
			existingById.put(existing.notificationId(), existing);
		}
		List<PushNotification> resolved = new ArrayList<>(notifications.size());
		for (PushNotification notification : notifications) {
			resolved.add(existingById.getOrDefault(notification.notificationId(), notification));
		}
		return resolved;
	}

	private static final String POSTGRESQL_UNNEST_INSERT_IF_ABSENT_SQL = """
		WITH input(
			notification_id,
			user_id,
			platform,
			device_token,
			notification_type,
			title,
			body,
			status,
			failure_reason,
			created_at_text
		) AS (
			SELECT *
			FROM unnest(
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[],
				?::varchar[]
			)
		),
		inserted AS (
			INSERT INTO push_notification_outbox (
				notification_id,
				user_id,
				platform,
				device_token,
				notification_type,
				title,
				body,
				status,
				failure_reason,
				processing_claimed_at,
				created_at
			)
			SELECT notification_id,
				user_id,
				platform,
				device_token,
				notification_type,
				title,
				body,
				status,
				failure_reason,
				NULL,
				created_at_text::timestamp
			FROM input
			ON CONFLICT (notification_id) DO NOTHING
			RETURNING notification_id
		)
		SELECT o.notification_id,
			o.user_id,
			o.platform,
			o.device_token,
			o.notification_type,
			o.title,
			o.body,
			o.status,
			o.failure_reason,
			o.created_at
		FROM push_notification_outbox o
		WHERE o.notification_id IN (SELECT notification_id FROM input)
			AND NOT EXISTS (
				SELECT 1
				FROM inserted ins
				WHERE ins.notification_id = o.notification_id
			)
		""";

	private List<PushNotification> savePendingPushNotificationsIfAbsentWithPostgresql(
		List<PushNotification> notifications
	) {
		Map<String, PushNotification> existingById = null;
		for (int start = 0; start < notifications.size(); start += BULK_BATCH_CHUNK_SIZE) {
			List<PushNotification> chunk = notifications.subList(
				start, Math.min(start + BULK_BATCH_CHUNK_SIZE, notifications.size()));
			int size = chunk.size();
			String[] notificationIds = new String[size];
			String[] userIds = new String[size];
			String[] platforms = new String[size];
			String[] deviceTokens = new String[size];
			String[] types = new String[size];
			String[] titles = new String[size];
			String[] bodies = new String[size];
			String[] statuses = new String[size];
			String[] failureReasons = new String[size];
			String[] createdAts = new String[size];
			for (int i = 0; i < size; i++) {
				PushNotification item = chunk.get(i);
				notificationIds[i] = item.notificationId();
				userIds[i] = item.userId();
				platforms[i] = item.platform().name();
				deviceTokens[i] = item.deviceToken();
				types[i] = item.type().name();
				titles[i] = item.title();
				bodies[i] = item.body();
				statuses[i] = item.status().name();
				failureReasons[i] = item.failureReason();
				createdAts[i] = item.createdAt().toString();
			}
			List<PushNotification> conflicts = jdbcTemplate.query(
				POSTGRESQL_UNNEST_INSERT_IF_ABSENT_SQL,
				ps -> {
					Connection connection = ps.getConnection();
					ps.setArray(1, connection.createArrayOf("varchar", notificationIds));
					ps.setArray(2, connection.createArrayOf("varchar", userIds));
					ps.setArray(3, connection.createArrayOf("varchar", platforms));
					ps.setArray(4, connection.createArrayOf("varchar", deviceTokens));
					ps.setArray(5, connection.createArrayOf("varchar", types));
					ps.setArray(6, connection.createArrayOf("varchar", titles));
					ps.setArray(7, connection.createArrayOf("varchar", bodies));
					ps.setArray(8, connection.createArrayOf("varchar", statuses));
					ps.setArray(9, connection.createArrayOf("varchar", failureReasons));
					ps.setArray(10, connection.createArrayOf("varchar", createdAts));
				},
				this::mapPushNotification
			);
			if (!conflicts.isEmpty()) {
				if (existingById == null) {
					existingById = new LinkedHashMap<>(conflicts.size());
				}
				for (PushNotification conflict : conflicts) {
					existingById.put(conflict.notificationId(), conflict);
				}
			}
		}
		if (existingById == null) {
			return List.copyOf(notifications);
		}
		List<PushNotification> resolved = new ArrayList<>(notifications.size());
		for (PushNotification notification : notifications) {
			resolved.add(existingById.getOrDefault(notification.notificationId(), notification));
		}
		return resolved;
	}

	@Override
	public int resetFailedPushNotificationsToPending(List<PushNotification> failedNotifications) {
		if (failedNotifications == null || failedNotifications.isEmpty()) {
			return 0;
		}
		List<String> ids = new ArrayList<>(failedNotifications.size());
		for (PushNotification notification : failedNotifications) {
			if (notification != null && notification.status() == PushNotificationStatus.FAILED) {
				ids.add(notification.notificationId());
			}
		}
		if (ids.isEmpty()) {
			return 0;
		}
		int totalUpdated = 0;
		for (int start = 0; start < ids.size(); start += BULK_BATCH_CHUNK_SIZE) {
			List<String> chunk = ids.subList(start, Math.min(start + BULK_BATCH_CHUNK_SIZE, ids.size()));
			String placeholders = String.join(", ", Collections.nCopies(chunk.size(), "?"));
			List<Object> params = new ArrayList<>(chunk.size() + 2);
			params.add(PushNotificationStatus.PENDING.name());
			params.add(PushNotificationStatus.FAILED.name());
			params.addAll(chunk);
			totalUpdated += jdbcTemplate.update(
				"UPDATE push_notification_outbox SET status = ?, failure_reason = NULL, "
					+ "processing_claimed_at = NULL WHERE status = ? AND notification_id IN (" + placeholders + ")",
				params.toArray()
			);
		}
		return totalUpdated;
	}

	@Override
	public boolean claimPendingPushNotification(PushNotification notification) {
		LocalDateTime claimedAt = LocalDateTime.now(ZoneOffset.UTC);
		return claimPendingPushNotificationById(
			notification.notificationId(),
			claimedAt,
			claimedAt.minus(PROCESSING_CLAIM_TIMEOUT)
		) == 1;
	}

	private int claimPendingPushNotificationById(
		String notificationId,
		LocalDateTime claimedAt,
		LocalDateTime staleBefore
	) {
		return jdbcTemplate.update(
			"""
				UPDATE push_notification_outbox
				SET status = ?,
					failure_reason = NULL,
					processing_claimed_at = ?
				WHERE notification_id = ?
					AND (
						status = ?
						OR (
							status = ?
							AND processing_claimed_at < ?
						)
					)
				""",
			PushNotificationStatus.PROCESSING.name(),
			claimedAt,
			notificationId,
			PushNotificationStatus.PENDING.name(),
			PushNotificationStatus.PROCESSING.name(),
			staleBefore
		);
	}

	@Override
	public PushNotificationDashboardSummary summarizePushNotificationOutbox() {
		List<StatusCountRow> statusCounts = jdbcTemplate.query(
			"""
				SELECT status,
					COUNT(*) AS count
				FROM push_notification_outbox
				GROUP BY status
				""",
			(resultSet, rowNumber) -> new StatusCountRow(
				PushNotificationStatus.valueOf(resultSet.getString("status")),
				resultSet.getLong("count")
			)
		);
		long pendingCount = countByStatus(statusCounts, PushNotificationStatus.PENDING) +
			countByStatus(statusCounts, PushNotificationStatus.PROCESSING);
		long sentCount = countByStatus(statusCounts, PushNotificationStatus.SENT);
		long failedCount = countByStatus(statusCounts, PushNotificationStatus.FAILED);
		String latestFailureReason = latestFailureReason();
		return new PushNotificationDashboardSummary(
			pendingCount + sentCount + failedCount,
			pendingCount,
			sentCount,
			failedCount,
			latestFailureReason
		);
	}

	@Override
	public List<PushNotification> searchPushNotifications(PushNotificationHistoryQuery query) {
		List<Object> arguments = new ArrayList<>();
		String whereClause = buildHistoryWhere(query, arguments);
		arguments.add(query.size());
		arguments.add(query.offset());
		return jdbcTemplate.query(
			"""
				SELECT notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					created_at
				FROM push_notification_outbox
				"""
				+ whereClause
				+ " ORDER BY created_at DESC, notification_id DESC LIMIT ? OFFSET ?",
			this::mapPushNotification,
			arguments.toArray()
		);
	}

	@Override
	public long countPushNotifications(PushNotificationHistoryQuery query) {
		List<Object> arguments = new ArrayList<>();
		String whereClause = buildHistoryWhere(query, arguments);
		Long count = jdbcTemplate.queryForObject(
			"SELECT COUNT(*) FROM push_notification_outbox" + whereClause,
			Long.class,
			arguments.toArray()
		);
		return count == null ? 0L : count;
	}

	@Override
	public List<PushNotification> loadPushNotificationsByIds(List<String> notificationIds) {
		if (notificationIds == null || notificationIds.isEmpty()) {
			return List.of();
		}
		LinkedHashSet<String> distinctSet = new LinkedHashSet<>(notificationIds.size());
		for (String notificationId : notificationIds) {
			if (notificationId != null) {
				distinctSet.add(notificationId);
			}
		}
		if (distinctSet.isEmpty()) {
			return List.of();
		}
		List<String> distinctIds = new ArrayList<>(distinctSet);
		List<PushNotification> results = new ArrayList<>(distinctIds.size());
		for (int start = 0; start < distinctIds.size(); start += BULK_BATCH_CHUNK_SIZE) {
			List<String> chunk = distinctIds.subList(
				start, Math.min(start + BULK_BATCH_CHUNK_SIZE, distinctIds.size()));
			String placeholders = String.join(", ", Collections.nCopies(chunk.size(), "?"));
			results.addAll(jdbcTemplate.query(
				"""
					SELECT notification_id,
						user_id,
						platform,
						device_token,
						notification_type,
						title,
						body,
						status,
						failure_reason,
						created_at
					FROM push_notification_outbox
					WHERE notification_id IN (""" + placeholders + ")",
				this::mapPushNotification,
				chunk.toArray()
			));
		}
		return results;
	}

	// 이력 필터를 화이트리스트 컬럼으로만 조립한다. 키워드는 제목·본문만 매칭하고(수신자 식별자는 제외)
	// LIKE 메타문자를 이스케이프한다. 기간은 created_at 기준(종료일 포함).
	private String buildHistoryWhere(PushNotificationHistoryQuery query, List<Object> arguments) {
		List<String> conditions = new ArrayList<>();
		if (query.hasStatus()) {
			// V91 부분 인덱스(WHERE status = 'FAILED')가 PostgreSQL generic plan에서도 매칭되도록 리터럴로 고정한다.
			if (query.status() == PushNotificationStatus.FAILED) {
				conditions.add("status = 'FAILED'");
			} else {
				conditions.add("status = ?");
				arguments.add(query.status().name());
			}
		}
		if (query.hasType()) {
			conditions.add("notification_type = ?");
			arguments.add(query.type().name());
		}
		if (query.hasKeyword()) {
			conditions.add("(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(body) LIKE ? ESCAPE '\\')");
			String pattern = "%" + escapeLike(query.keyword().toLowerCase(java.util.Locale.ROOT)) + "%";
			arguments.add(pattern);
			arguments.add(pattern);
		}
		if (query.hasFailureReason()) {
			conditions.add("failure_reason = ?");
			arguments.add(query.failureReason());
		}
		if (query.createdFrom() != null) {
			conditions.add("created_at >= ?");
			arguments.add(BusinessTime.startOfDayUtcLocal(query.createdFrom()));
		}
		if (query.createdTo() != null) {
			conditions.add("created_at < ?");
			arguments.add(BusinessTime.startOfNextDayUtcLocal(query.createdTo()));
		}
		if (conditions.isEmpty()) {
			return "";
		}
		return " WHERE " + String.join(" AND ", conditions);
	}

	@Override
	public List<PushNotificationFailureReasonCount> countFailureReasons(PushNotificationHistoryQuery query) {
		// 분해는 항상 실패 전체를 사유별로 본다: status=FAILED 강제, 사유 드릴다운은 제외하고 기간·유형·검색만 반영.
		List<Object> arguments = new ArrayList<>();
		String whereClause = buildFailureBreakdownWhere(query, arguments);
		return jdbcTemplate.query(
			"SELECT failure_reason, COUNT(*) AS count FROM push_notification_outbox"
				+ whereClause
				+ " GROUP BY failure_reason ORDER BY count DESC, failure_reason ASC",
			(resultSet, rowNumber) -> new PushNotificationFailureReasonCount(
				resultSet.getString("failure_reason"),
				resultSet.getLong("count")
			),
			arguments.toArray()
		);
	}

	// 실패 분해 WHERE: status=FAILED 고정 + 유형·검색·기간(사유 드릴다운·상태 필터는 무시).
	private String buildFailureBreakdownWhere(PushNotificationHistoryQuery query, List<Object> arguments) {
		List<String> conditions = new ArrayList<>();
		conditions.add("status = 'FAILED'");
		conditions.add("failure_reason IS NOT NULL");
		if (query.hasType()) {
			conditions.add("notification_type = ?");
			arguments.add(query.type().name());
		}
		if (query.hasKeyword()) {
			conditions.add("(LOWER(title) LIKE ? ESCAPE '\\' OR LOWER(body) LIKE ? ESCAPE '\\')");
			String pattern = "%" + escapeLike(query.keyword().toLowerCase(java.util.Locale.ROOT)) + "%";
			arguments.add(pattern);
			arguments.add(pattern);
		}
		if (query.createdFrom() != null) {
			conditions.add("created_at >= ?");
			arguments.add(BusinessTime.startOfDayUtcLocal(query.createdFrom()));
		}
		if (query.createdTo() != null) {
			conditions.add("created_at < ?");
			arguments.add(BusinessTime.startOfNextDayUtcLocal(query.createdTo()));
		}
		return " WHERE " + String.join(" AND ", conditions);
	}

	private static String escapeLike(String value) {
		return value
			.replace("\\", "\\\\")
			.replace("%", "\\%")
			.replace("_", "\\_");
	}

	@Override
	public int deletePushNotifications(String userId) {
		return jdbcTemplate.update(
			"""
				DELETE FROM push_notification_outbox
				WHERE user_id = ?
				""",
			userId
		);
	}

	/** 완료(SENT·FAILED) 상태이면서 보관 기한({@link #COMPLETED_RETENTION})이 지난 알림을 배치별 트랜잭션으로 정리한다. */
	public int purgeCompletedBefore(LocalDateTime cutoff) {
		return purgeCompletedBefore(cutoff, RETENTION_DELETE_BATCH_SIZE, MAX_RETENTION_DELETE_BATCHES);
	}

	int purgeCompletedBefore(LocalDateTime cutoff, int batchSize, int maxBatches) {
		String sql = databaseDialect == JdbcDatabaseDialect.POSTGRESQL
			? POSTGRESQL_PURGE_COMPLETED_SQL
			: H2_PURGE_COMPLETED_SQL;
		return JdbcDatabaseDialect.deleteInBatchTransactions(
			jdbcTemplate,
			JdbcDatabaseDialect.perBatchTransactionTemplate(jdbcTemplate),
			sql,
			batchSize,
			maxBatches,
			cutoff
		);
	}

	private long countByStatus(List<StatusCountRow> rows, PushNotificationStatus status) {
		return rows.stream()
			.filter(row -> row.status() == status)
			.mapToLong(StatusCountRow::count)
			.sum();
	}

	private int updatePushNotification(PushNotification notification) {
		return jdbcTemplate.update(
			"""
				UPDATE push_notification_outbox
				SET user_id = ?,
					platform = ?,
					device_token = ?,
					notification_type = ?,
					title = ?,
					body = ?,
					status = ?,
					failure_reason = ?,
					processing_claimed_at = ?,
					created_at = ?
				WHERE notification_id = ?
				""",
			notification.userId(),
			notification.platform().name(),
			notification.deviceToken(),
			notification.type().name(),
			notification.title(),
			notification.body(),
			notification.status().name(),
			notification.failureReason(),
			null,
			notification.createdAt(),
			notification.notificationId()
		);
	}

	private void insertPushNotification(PushNotification notification) {
		jdbcTemplate.update(
			"""
				INSERT INTO push_notification_outbox (
					notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					processing_claimed_at,
					created_at
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				""",
			notification.notificationId(),
			notification.userId(),
			notification.platform().name(),
			notification.deviceToken(),
			notification.type().name(),
			notification.title(),
			notification.body(),
			notification.status().name(),
			notification.failureReason(),
			null,
			notification.createdAt()
		);
	}

	private int insertPendingPushNotificationIfAbsent(PushNotification notification) {
		if (databaseDialect == JdbcDatabaseDialect.H2) {
			return insertPendingPushNotificationIfAbsentWithH2(notification);
		}
		return jdbcTemplate.update(
			"""
				INSERT INTO push_notification_outbox (
					notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					processing_claimed_at,
					created_at
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT (notification_id) DO NOTHING
				""",
			pushNotificationParameters(notification)
		);
	}

	private int insertPendingPushNotificationIfAbsentWithH2(PushNotification notification) {
		return jdbcTemplate.update(
			"""
				INSERT INTO push_notification_outbox (
					notification_id,
					user_id,
					platform,
					device_token,
					notification_type,
					title,
					body,
					status,
					failure_reason,
					processing_claimed_at,
					created_at
				)
				SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
				WHERE NOT EXISTS (
					SELECT 1
					FROM push_notification_outbox
					WHERE notification_id = ?
				)
				""",
			notification.notificationId(),
			notification.userId(),
			notification.platform().name(),
			notification.deviceToken(),
			notification.type().name(),
			notification.title(),
			notification.body(),
			notification.status().name(),
			notification.failureReason(),
			null,
			notification.createdAt(),
			notification.notificationId()
		);
	}

	private Object[] pushNotificationParameters(PushNotification notification) {
		return new Object[] {
			notification.notificationId(),
			notification.userId(),
			notification.platform().name(),
			notification.deviceToken(),
			notification.type().name(),
			notification.title(),
			notification.body(),
			notification.status().name(),
			notification.failureReason(),
			null,
			notification.createdAt()
		};
	}

	private LocalDateTime processingClaimExpiresBefore() {
		return LocalDateTime.now(ZoneOffset.UTC).minus(PROCESSING_CLAIM_TIMEOUT);
	}

	private PushNotification mapPushNotification(ResultSet resultSet, int rowNumber) throws SQLException {
		return new PushNotification(
			resultSet.getString("notification_id"),
			resultSet.getString("user_id"),
			DevicePlatform.valueOf(resultSet.getString("platform")),
			resultSet.getString("device_token"),
			PushNotificationType.valueOf(resultSet.getString("notification_type")),
			resultSet.getString("title"),
			resultSet.getString("body"),
			PushNotificationStatus.valueOf(resultSet.getString("status")),
			resultSet.getString("failure_reason"),
			resultSet.getObject("created_at", LocalDateTime.class)
		);
	}

	private Optional<PushNotification> loadPushNotification(String notificationId) {
		return jdbcTemplate.query(
				"""
					SELECT notification_id,
						user_id,
						platform,
						device_token,
						notification_type,
						title,
						body,
						status,
						failure_reason,
						created_at
					FROM push_notification_outbox
					WHERE notification_id = ?
					""",
				this::mapPushNotification,
				notificationId
			)
			.stream()
			.findFirst();
	}

	private String latestFailureReason() {
		// V91 부분 인덱스(WHERE status = 'FAILED')가 PostgreSQL generic plan에서도 매칭되도록 상태 리터럴을 명시한다.
		return jdbcTemplate.query(
				"""
					SELECT failure_reason
					FROM push_notification_outbox
					WHERE status = 'FAILED'
						AND failure_reason IS NOT NULL
					ORDER BY created_at DESC, notification_id DESC
					LIMIT 1
					""",
				(resultSet, rowNumber) -> resultSet.getString("failure_reason")
			)
			.stream()
			.findFirst()
			.orElse(null);
	}

	private record StatusCountRow(PushNotificationStatus status, long count) {
	}
}
