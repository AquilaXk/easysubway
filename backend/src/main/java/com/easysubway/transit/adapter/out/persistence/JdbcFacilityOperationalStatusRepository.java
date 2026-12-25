package com.easysubway.transit.adapter.out.persistence;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.FacilityOperationalStatus;
import com.easysubway.transit.domain.FacilityOperationalStatusPriority;
import com.easysubway.transit.domain.FacilityOperationalStatusPriority.FeedAction;
import com.easysubway.transit.domain.FacilityStatusSource;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicLong;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * {@code facility_operational_status}·{@code facility_status_feed_heartbeat} JDBC 저장소(#419).
 *
 * <p>한 회차 반영은 하나의 트랜잭션이다. 현재 행을 읽어 {@link FacilityOperationalStatusPriority}로 행마다 동작을 정하고,
 * 갱신은 읽은 출처·관측 시각이 그대로일 때만 적용되게 조건을 건다(그 사이 관리자 기록이 끼어들면 그 행은 이번 회차에 건너뛴다).
 * 새 행 삽입이 동시에 겹치면 트랜잭션 전체가 실패해 심장박동도 옮기지 않는다.
 *
 * <p>이번 회차 관측에 없는 시설(원천에서 빠졌거나 {@code D}, 식별 불가·알 수 없는 코드가 된 시설)의 {@code SEOUL_METRO_FEED}
 * 행은 같은 트랜잭션에서 지운다. 지우기도 읽은 출처·관측 시각이 그대로일 때만 적용한다. {@code ADMIN_VERIFIED} 행은 지우지 않고
 * 수만 센다.
 */
@Repository
public class JdbcFacilityOperationalStatusRepository implements FacilityOperationalStatusStore {

	private static final String SELECT_COLUMNS =
		"SELECT facility_id, status, source, source_code, observed_at, updated_at, expires_at FROM facility_operational_status";

	private final JdbcTemplate jdbcTemplate;
	private final TransactionTemplate transactions;
	private final AtomicLong mutationRevision = new AtomicLong();
	private final CopyOnWriteArrayList<Runnable> invalidationListeners = new CopyOnWriteArrayList<>();
	private volatile JdbcDatabaseDialect databaseDialect;

	@Autowired
	public JdbcFacilityOperationalStatusRepository(DataSource dataSource, PlatformTransactionManager transactionManager) {
		this.jdbcTemplate = new JdbcTemplate(dataSource);
		this.transactions = new TransactionTemplate(transactionManager);
	}

	JdbcFacilityOperationalStatusRepository(DataSource dataSource) {
		this(dataSource, new DataSourceTransactionManager(dataSource));
	}

	JdbcFacilityOperationalStatusRepository(JdbcTemplate jdbcTemplate, TransactionTemplate transactions) {
		this.jdbcTemplate = jdbcTemplate;
		this.transactions = transactions;
	}

	@Override
	public List<FacilityOperationalStatus> loadStatuses() {
		return jdbcTemplate.query(SELECT_COLUMNS + " ORDER BY facility_id", JdbcFacilityOperationalStatusRepository::mapStatus);
	}

	/** 경로 탐색 차단 간선 계산용으로 {@code OUT_OF_SERVICE} 상태인 시설 행만 조회한다. */
	public List<FacilityOperationalStatus> loadOutOfServiceStatuses() {
		return jdbcTemplate.query(
			SELECT_COLUMNS + " WHERE status = 'OUT_OF_SERVICE' ORDER BY facility_id",
			JdbcFacilityOperationalStatusRepository::mapStatus
		);
	}

	/** 쓰기(수집 반영·관리자 확인)가 커밋될 때마다 단조 증가하는 리비전 번호. */
	public long mutationRevision() {
		return mutationRevision.get();
	}

	/** 쓰기 커밋 직후 호출될 캐시 무효화 리스너를 등록한다. */
	public void registerInvalidationListener(Runnable listener) {
		invalidationListeners.add(Objects.requireNonNull(listener, "listener"));
	}

	private void notifyMutated() {
		mutationRevision.incrementAndGet();
		for (Runnable listener : invalidationListeners) {
			listener.run();
		}
	}

	@Override
	public Optional<Instant> lastSuccessfulCollectionAt(String feed) {
		return jdbcTemplate.query(
			"SELECT last_success_at FROM facility_status_feed_heartbeat WHERE feed = ?",
			(resultSet, rowNumber) -> instant(resultSet, "last_success_at"),
			feed
		).stream().findFirst();
	}

	@Override
	public FeedApplyResult applyFeedCollection(String feed, List<FeedObservation> observations, Instant observedAt) {
		FeedApplyResult result = transactions.execute(status -> {
			Map<String, FacilityOperationalStatus> existing = new HashMap<>();
			for (FacilityOperationalStatus row : loadStatuses()) {
				existing.put(row.facilityId(), row);
			}
			List<Object[]> inserts = new ArrayList<>();
			List<Object[]> overwrites = new ArrayList<>();
			List<String> overwriteOutOfServiceCandidates = new ArrayList<>();
			List<Object[]> sourceCodes = new ArrayList<>();
			int keptAdminVerified = 0;
			OffsetDateTime at = timestamp(observedAt);
			Set<String> observedFacilities = new HashSet<>();
			for (FeedObservation observation : observations) {
				observedFacilities.add(observation.facilityId());
				FacilityOperationalStatus current = existing.get(observation.facilityId());
				FeedAction action = FacilityOperationalStatusPriority.resolveFeed(current, observation.sourceCode(), observedAt);
				if (action == FeedAction.INSERT) {
					inserts.add(new Object[] {
						observation.facilityId(), observation.state().name(), FacilityStatusSource.SEOUL_METRO_FEED.name(),
						observation.sourceCode(), at, at
					});
				} else if (action == FeedAction.OVERWRITE) {
					overwrites.add(new Object[] {
						observation.state().name(), FacilityStatusSource.SEOUL_METRO_FEED.name(), observation.sourceCode(), at, at,
						observation.facilityId(), current.source().name(), timestamp(current.observedAt())
					});
					overwriteOutOfServiceCandidates.add(
						current.status() == FacilityOperationalState.OPERATING
							&& observation.state() == FacilityOperationalState.OUT_OF_SERVICE
							? observation.facilityId()
							: null
					);
				} else if (action == FeedAction.RECORD_SOURCE_CODE) {
					keptAdminVerified++;
					sourceCodes.add(new Object[] {
						observation.sourceCode(), at, observation.facilityId(), timestamp(current.observedAt())
					});
				} else if (current.source() == FacilityStatusSource.ADMIN_VERIFIED) {
					keptAdminVerified++;
				}
			}
			int written = sum(jdbcTemplate.batchUpdate(
				"""
					INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at)
					VALUES (?, ?, ?, ?, ?, ?)
					""",
				inserts
			));
			int[] overwriteCounts = jdbcTemplate.batchUpdate(
				"""
					UPDATE facility_operational_status
					SET status = ?, source = ?, source_code = ?, observed_at = ?, updated_at = ?, expires_at = NULL
					WHERE facility_id = ? AND source = ? AND observed_at = ?
					""",
				overwrites
			);
			written += sum(overwriteCounts);
			List<String> newlyOutOfServiceFacilityIds = new ArrayList<>();
			for (int i = 0; i < overwriteCounts.length; i++) {
				String transitionedFacilityId = overwriteOutOfServiceCandidates.get(i);
				if (overwriteCounts[i] > 0 && transitionedFacilityId != null) {
					newlyOutOfServiceFacilityIds.add(transitionedFacilityId);
				}
			}
			jdbcTemplate.batchUpdate(
				"""
					UPDATE facility_operational_status
					SET source_code = ?, updated_at = ?
					WHERE facility_id = ? AND source = 'ADMIN_VERIFIED' AND observed_at = ?
					""",
				sourceCodes
			);
			List<Object[]> absentFeedRows = new ArrayList<>();
			int adminVerifiedAbsent = 0;
			for (FacilityOperationalStatus row : existing.values()) {
				if (observedFacilities.contains(row.facilityId())) {
					continue;
				}
				if (row.source() == FacilityStatusSource.SEOUL_METRO_FEED
					|| FacilityOperationalStatusPriority.isExpiredAt(row, observedAt)) {
					absentFeedRows.add(new Object[] {row.facilityId(), row.source().name(), timestamp(row.observedAt())});
				} else {
					adminVerifiedAbsent++;
				}
			}
			int removed = sum(jdbcTemplate.batchUpdate(
				"""
					DELETE FROM facility_operational_status
					WHERE facility_id = ? AND source = ? AND observed_at = ?
					""",
				absentFeedRows
			));
			advanceHeartbeat(feed, at);
			return new FeedApplyResult(written, keptAdminVerified, removed, adminVerifiedAbsent, newlyOutOfServiceFacilityIds);
		});
		notifyMutated();
		return result;
	}

	@Override
	public AdminVerifiedResult recordAdminVerified(String facilityId, FacilityOperationalState state, Instant verifiedAt) {
		return recordAdminVerified(facilityId, state, verifiedAt, null);
	}

	@Override
	public AdminVerifiedResult recordAdminVerified(
		String facilityId,
		FacilityOperationalState state,
		Instant verifiedAt,
		Instant expiresAt
	) {
		if (expiresAt != null && !expiresAt.isAfter(verifiedAt)) {
			throw new IllegalArgumentException("expiresAt must be after verifiedAt");
		}
		AdminVerifiedResult result = Objects.requireNonNull(transactions.execute(status -> {
			OffsetDateTime at = timestamp(verifiedAt);
			OffsetDateTime expires = expiresAt == null ? null : timestamp(expiresAt);
			List<PreviousStatus> previousRows = jdbcTemplate.query(
				"SELECT status, source FROM facility_operational_status WHERE facility_id = ? FOR UPDATE",
				(rs, rowNum) -> new PreviousStatus(
					FacilityOperationalState.valueOf(rs.getString("status")),
					FacilityStatusSource.valueOf(rs.getString("source"))
				),
				facilityId
			);
			if (!previousRows.isEmpty()) {
				PreviousStatus previous = previousRows.get(0);
				int updated = jdbcTemplate.update(
					"""
						UPDATE facility_operational_status
						SET status = ?, source = ?, observed_at = ?, updated_at = ?, expires_at = ?
						WHERE facility_id = ? AND observed_at <= ?
						""",
					state.name(), FacilityStatusSource.ADMIN_VERIFIED.name(), at, at, expires, facilityId, at
				);
				return new AdminVerifiedResult(
					updated == 1,
					Optional.of(previous.state()),
					Optional.of(previous.source())
				);
			}
			int inserted = insertAdminVerifiedIfAbsent(facilityId, state, at, expires);
			return new AdminVerifiedResult(inserted == 1, Optional.empty(), Optional.empty());
		}), "recordAdminVerified result");
		if (result.recorded()) {
			notifyMutated();
		}
		return result;
	}

	/**
	 * 행이 없을 때만 넣고 넣은 행 수를 돌려준다. 다른 트랜잭션이 같은 시설을 먼저 넣었으면 0이다. 중복 키 예외를 잡지 않는다:
	 * PostgreSQL은 문장이 실패하면 바깥 트랜잭션 전체를 중단(25P02)시켜, 뒤이은 감사 기록까지 실패한다(#442).
	 */
	private int insertAdminVerifiedIfAbsent(
		String facilityId,
		FacilityOperationalState state,
		OffsetDateTime at,
		OffsetDateTime expires
	) {
		if (databaseDialect() == JdbcDatabaseDialect.H2) {
			return jdbcTemplate.update(
				"""
					INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at, expires_at)
					SELECT ?, ?, ?, NULL, ?, ?, ?
					WHERE NOT EXISTS (SELECT 1 FROM facility_operational_status WHERE facility_id = ?)
					""",
				facilityId, state.name(), FacilityStatusSource.ADMIN_VERIFIED.name(), at, at, expires, facilityId
			);
		}
		return jdbcTemplate.update(
			"""
				INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at, expires_at)
				VALUES (?, ?, ?, NULL, ?, ?, ?)
				ON CONFLICT (facility_id) DO NOTHING
				""",
			facilityId, state.name(), FacilityStatusSource.ADMIN_VERIFIED.name(), at, at, expires
		);
	}

	private record PreviousStatus(FacilityOperationalState state, FacilityStatusSource source) {
	}

	private void advanceHeartbeat(String feed, OffsetDateTime at) {
		if (databaseDialect() == JdbcDatabaseDialect.POSTGRESQL) {
			jdbcTemplate.update(
				"""
					INSERT INTO facility_status_feed_heartbeat (feed, last_success_at)
					VALUES (?, ?)
					ON CONFLICT (feed) DO UPDATE
					SET last_success_at = EXCLUDED.last_success_at
					WHERE facility_status_feed_heartbeat.last_success_at <= EXCLUDED.last_success_at
					""",
				feed, at
			);
			return;
		}
		int updated = jdbcTemplate.update(
			"UPDATE facility_status_feed_heartbeat SET last_success_at = ? WHERE feed = ? AND last_success_at <= ?",
			at, feed, at
		);
		if (updated == 0 && lastSuccessfulCollectionAt(feed).isEmpty()) {
			jdbcTemplate.update(
				"INSERT INTO facility_status_feed_heartbeat (feed, last_success_at) VALUES (?, ?)",
				feed, at
			);
		}
	}

	private static int sum(int[] counts) {
		return Arrays.stream(counts).sum();
	}

	private static FacilityOperationalStatus mapStatus(ResultSet resultSet, int rowNumber) throws SQLException {
		return new FacilityOperationalStatus(
			resultSet.getString("facility_id"),
			FacilityOperationalState.valueOf(resultSet.getString("status")),
			FacilityStatusSource.valueOf(resultSet.getString("source")),
			resultSet.getString("source_code"),
			instant(resultSet, "observed_at"),
			instant(resultSet, "updated_at"),
			nullableInstant(resultSet, "expires_at")
		);
	}

	private static Instant instant(ResultSet resultSet, String column) throws SQLException {
		return resultSet.getObject(column, OffsetDateTime.class).toInstant();
	}

	private static Instant nullableInstant(ResultSet resultSet, String column) throws SQLException {
		OffsetDateTime value = resultSet.getObject(column, OffsetDateTime.class);
		return value == null ? null : value.toInstant();
	}

	private static OffsetDateTime timestamp(Instant instant) {
		return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
	}

	private JdbcDatabaseDialect databaseDialect() {
		JdbcDatabaseDialect cached = this.databaseDialect;
		if (cached != null) {
			return cached;
		}
		JdbcDatabaseDialect resolved = JdbcDatabaseDialect.detect(jdbcTemplate);
		this.databaseDialect = resolved;
		return resolved;
	}
}
