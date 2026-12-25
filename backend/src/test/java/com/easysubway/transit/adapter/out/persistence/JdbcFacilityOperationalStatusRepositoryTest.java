package com.easysubway.transit.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore.FeedApplyResult;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore.FeedObservation;
import com.easysubway.transit.domain.FacilityOperationalState;
import com.easysubway.transit.domain.FacilityOperationalStatus;
import com.easysubway.transit.domain.FacilityStatusSource;
import java.sql.Connection;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

@DisplayName("시설 운영 상태 JDBC 저장소")
class JdbcFacilityOperationalStatusRepositoryTest {

	private static final String FEED = "SEOUL_METRO_ELEVATOR";
	private static final String EXIT_1 = "smrt-elev:0201:2:1번 출입구";
	private static final String EXIT_2 = "smrt-elev:0201:2:2번 출입구";
	private static final Instant T0 = Instant.parse("2026-09-30T01:00:00Z");
	private static final Instant ADMIN_AT = Instant.parse("2026-09-30T01:00:30Z");
	private static final Instant T1 = Instant.parse("2026-09-30T01:01:00Z");
	private static final Instant T2 = Instant.parse("2026-09-30T01:02:00Z");

	private JdbcTemplate jdbcTemplate;
	private JdbcFacilityOperationalStatusRepository repository;

	@BeforeEach
	void setUp() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:facility-status-" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		new ResourceDatabasePopulator(
			new ClassPathResource("db/migration/h2/V76__facility_operational_status.sql"),
			new ClassPathResource("db/migration/h2/V94__facility_operational_status_expires_at.sql")
		).execute(dataSource);
		jdbcTemplate = new JdbcTemplate(dataSource);
		repository = new JdbcFacilityOperationalStatusRepository(dataSource);
	}

	@Test
	@DisplayName("첫 수집은 원천 상태를 쓰고 심장박동을 기록한다")
	void firstCollectionWritesFeedStatusesAndHeartbeat() {
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).isEmpty();

		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T0);

		assertThat(result).isEqualTo(new FeedApplyResult(2, 0, 0, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OPERATING, FacilityStatusSource.SEOUL_METRO_FEED, "M", T0, T0),
			new FacilityOperationalStatus(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.SEOUL_METRO_FEED, "S", T0, T0)
		);
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T0);
		assertThat(repository.lastSuccessfulCollectionAt("OTHER_FEED")).isEmpty();
	}

	@Test
	@DisplayName("다음 수집은 원천 상태를 새 관측으로 갱신하고 심장박동을 앞으로만 옮긴다")
	void laterCollectionOverwritesFeedStatusAndAdvancesHeartbeat() {
		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")), T0);

		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "T")
		), T1);
		FeedApplyResult stale = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")
		), T0);

		assertThat(result).isEqualTo(new FeedApplyResult(1, 0, 0, 0, List.of(EXIT_1)));
		assertThat(stale).isEqualTo(new FeedApplyResult(0, 0, 0, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.SEOUL_METRO_FEED, "T", T1, T1)
		);
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T1);
	}

	@Test
	@DisplayName("관리자 고장 확인은 원천이 같은 '사용가능'을 계속 보내도 유지된다")
	void adminVerifiedOutageSurvivesUnchangedFeed() {
		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")), T0);

		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT).recorded()).isTrue();
		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")
		), T1);

		assertThat(result).isEqualTo(new FeedApplyResult(0, 1, 0, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.ADMIN_VERIFIED, "M", ADMIN_AT, ADMIN_AT)
		);
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T1);
	}

	@Test
	@DisplayName("반대 방향: 관리자 확인 뒤 원천 값이 바뀌면 원천 관측이 더 최근이라 원천 값으로 바뀐다")
	void feedChangeAfterAdminVerificationOverwrites() {
		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "S")), T0);
		repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT);

		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")
		), T1);

		assertThat(result).isEqualTo(new FeedApplyResult(1, 0, 0, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OPERATING, FacilityStatusSource.SEOUL_METRO_FEED, "M", T1, T1)
		);
	}

	@Test
	@DisplayName("원천 관측 전에 관리자 확인만 있던 시설은 첫 원천 코드를 기준값으로만 기록한다")
	void adminOnlyStatusRecordsFirstFeedCodeAsBaseline() {
		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT).recorded()).isTrue();
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.ADMIN_VERIFIED, null, ADMIN_AT, ADMIN_AT)
		);

		FeedApplyResult baseline = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")
		), T1);
		FeedApplyResult changed = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T2);

		assertThat(baseline).isEqualTo(new FeedApplyResult(0, 1, 0, 0));
		assertThat(changed).isEqualTo(new FeedApplyResult(1, 0, 0, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.SEOUL_METRO_FEED, "S", T2, T2)
		);
	}

	@Test
	@DisplayName("관리자 확인 시각보다 새 관측이 이미 있으면 관리자 기록을 쓰지 않는다")
	void adminRecordOlderThanExistingObservationIsRejected() {
		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")), T1);

		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT).recorded()).isFalse();
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OPERATING, FacilityStatusSource.SEOUL_METRO_FEED, "M", T1, T1)
		);
	}

	@Test
	@DisplayName("관리자 확인 기록 시 이전 행이 있으면 이전 상태와 출처를 돌려주고 없으면 빈 값을 돌려준다")
	void recordAdminVerifiedReturnsPreviousStateAndSource() {
		var firstResult = repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OPERATING, ADMIN_AT);
		assertThat(firstResult.recorded()).isTrue();
		assertThat(firstResult.previousState()).isEmpty();
		assertThat(firstResult.previousSource()).isEmpty();

		repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T1);

		var secondResult = repository.recordAdminVerified(EXIT_2, FacilityOperationalState.OPERATING, T1.plusSeconds(30));
		assertThat(secondResult.recorded()).isTrue();
		assertThat(secondResult.previousState()).contains(FacilityOperationalState.OUT_OF_SERVICE);
		assertThat(secondResult.previousSource()).contains(FacilityStatusSource.SEOUL_METRO_FEED);
	}

	@Test
	@DisplayName("행이 없는 시설에 다른 트랜잭션이 먼저 INSERT하면 recorded=false를 돌려주고 예외가 발생하지 않는다")
	void concurrentInsertConflictYieldsRecordedFalseWithoutException() {
		var dataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:facility-status-conflict-" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		new ResourceDatabasePopulator(
			new ClassPathResource("db/migration/h2/V76__facility_operational_status.sql"),
			new ClassPathResource("db/migration/h2/V94__facility_operational_status_expires_at.sql")
		).execute(dataSource);
		var directJdbc = new JdbcTemplate(dataSource);
		var spyJdbc = org.mockito.Mockito.spy(new JdbcTemplate(dataSource));
		var customRepo = new JdbcFacilityOperationalStatusRepository(
			spyJdbc,
			new org.springframework.transaction.support.TransactionTemplate(
				new org.springframework.jdbc.datasource.DataSourceTransactionManager(dataSource)
			)
		);

		org.mockito.Mockito.doAnswer(invocation -> {
			Object res = invocation.callRealMethod();
			directJdbc.update(
				"INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
				EXIT_1, FacilityOperationalState.OPERATING.name(), FacilityStatusSource.SEOUL_METRO_FEED.name(), "M",
				OffsetDateTime.ofInstant(ADMIN_AT, ZoneOffset.UTC), OffsetDateTime.ofInstant(ADMIN_AT, ZoneOffset.UTC)
			);
			return res;
		}).when(spyJdbc).query(
			org.mockito.ArgumentMatchers.contains("SELECT status, source FROM facility_operational_status"),
			org.mockito.ArgumentMatchers.<org.springframework.jdbc.core.RowMapper<?>>any(),
			org.mockito.ArgumentMatchers.eq(EXIT_1)
		);

		var result = customRepo.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT);
		assertThat(result.recorded()).isFalse();
	}

	@Test
	@DisplayName("빈 수집 결과도 원천 호출이 성공했다면 심장박동만 기록한다")
	void emptyObservationListOnlyAdvancesHeartbeat() {
		assertThat(repository.applyFeedCollection(FEED, List.of(), T0)).isEqualTo(new FeedApplyResult(0, 0, 0, 0));

		assertThat(repository.loadStatuses()).isEmpty();
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T0);
	}

	@Test
	@DisplayName("쓰기 도중 실패하면 상태와 심장박동을 함께 되돌리고, 그 회차에 없던 원천 행도 지우지 않는다")
	void failedCollectionRollsBackStatusesAndHeartbeat() {
		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")), T0);

		assertThatThrownBy(() -> repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OPERATING, "M")
		), T1)).isInstanceOf(DuplicateKeyException.class);

		assertThat(repository.loadStatuses()).extracting(FacilityOperationalStatus::facilityId).containsExactly(EXIT_1);
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T0);
	}

	@Test
	@DisplayName("전체 수집 성공 회차에 없는 시설의 원천 행은 지운다")
	void feedRowAbsentFromSuccessfulCollectionIsRemoved() {
		repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T0);

		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M")
		), T1);

		assertThat(result).isEqualTo(new FeedApplyResult(1, 0, 1, 0));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OPERATING, FacilityStatusSource.SEOUL_METRO_FEED, "M", T1, T1)
		);
		assertThat(repository.lastSuccessfulCollectionAt(FEED)).contains(T1);
	}

	@Test
	@DisplayName("원천에서 빠진 시설의 관리자 확인 행은 지우지 않고 수만 센다")
	void adminVerifiedRowAbsentFromCollectionIsKeptAndCounted() {
		repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "S"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OPERATING, "M")
		), T0);
		repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT);

		FeedApplyResult result = repository.applyFeedCollection(FEED, List.of(), T1);

		assertThat(result).isEqualTo(new FeedApplyResult(0, 0, 1, 1));
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, FacilityStatusSource.ADMIN_VERIFIED, "S", ADMIN_AT, ADMIN_AT)
		);
	}

	@Test
	@DisplayName("스키마는 운영 상태·출처를 정해진 값으로만 받는다")
	void schemaRejectsUnknownStatusOrSource() {
		OffsetDateTime at = OffsetDateTime.ofInstant(T0, ZoneOffset.UTC);
		assertThatThrownBy(() -> jdbcTemplate.update(
			"INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
			EXIT_1, "UNKNOWN", "SEOUL_METRO_FEED", "M", at, at
		)).isInstanceOf(DataIntegrityViolationException.class);
		assertThatThrownBy(() -> jdbcTemplate.update(
			"INSERT INTO facility_operational_status (facility_id, status, source, source_code, observed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
			EXIT_1, "OPERATING", "USER_REPORTED", "M", at, at
		)).isInstanceOf(DataIntegrityViolationException.class);
		assertThatThrownBy(() -> jdbcTemplate.update(
			"INSERT INTO facility_status_feed_heartbeat (feed, last_success_at) VALUES (?, ?)",
			FEED, null
		)).isInstanceOf(DataIntegrityViolationException.class);
	}

	@Test
	@DisplayName("반복 관리자 확인 삽입 시 방언 감지는 최초 1회만 메타데이터를 조회한다")
	void cachesDatabaseDialectAcrossRepeatedAdminVerifiedInserts() {
		var rawDataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:facility-status-cache-" + UUID.randomUUID() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		new ResourceDatabasePopulator(
			new ClassPathResource("db/migration/h2/V76__facility_operational_status.sql"),
			new ClassPathResource("db/migration/h2/V94__facility_operational_status_expires_at.sql")
		).execute(rawDataSource);
		AtomicInteger metaDataCalls = new AtomicInteger();
		DataSource countingDataSource = (DataSource) java.lang.reflect.Proxy.newProxyInstance(
			DataSource.class.getClassLoader(),
			new Class<?>[] { DataSource.class },
			(proxy, method, args) -> {
				Object result = method.invoke(rawDataSource, args);
				if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
					return java.lang.reflect.Proxy.newProxyInstance(
						Connection.class.getClassLoader(),
						new Class<?>[] { Connection.class },
						(cProxy, cMethod, cArgs) -> {
							if ("getMetaData".equals(cMethod.getName())) {
								metaDataCalls.incrementAndGet();
							}
							return cMethod.invoke(conn, cArgs);
						}
					);
				}
				return result;
			}
		);
		var cachingRepository = new JdbcFacilityOperationalStatusRepository(countingDataSource);

		assertThat(cachingRepository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT).recorded())
			.isTrue();
		assertThat(cachingRepository.recordAdminVerified(EXIT_2, FacilityOperationalState.OPERATING, T1).recorded())
			.isTrue();

		assertThat(metaDataCalls.get()).isEqualTo(1);
	}

	@Test
	@DisplayName("PostgreSQL 심장박동 갱신은 단일 ON CONFLICT DO UPDATE upsert를 실행한다")
	void postgresqlAdvanceHeartbeatUsesSingleOnConflictUpsert() {
		java.util.List<String> executedSql = new java.util.ArrayList<>();
		var pgJdbc = new JdbcTemplate() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> T execute(org.springframework.jdbc.core.ConnectionCallback<T> action) {
				return (T) com.easysubway.common.persistence.JdbcDatabaseDialect.POSTGRESQL;
			}

			@Override
			public <T> List<T> query(String sql, org.springframework.jdbc.core.RowMapper<T> rowMapper) {
				return List.of();
			}

			@Override
			public int[] batchUpdate(String sql, List<Object[]> batchArgs) {
				return new int[batchArgs.size()];
			}

			@Override
			public int update(String sql, Object... args) {
				executedSql.add(sql);
				return 1;
			}
		};
		var noOpTx = new org.springframework.transaction.support.TransactionTemplate(
			new org.springframework.transaction.support.AbstractPlatformTransactionManager() {
				@Override
				protected Object doGetTransaction() {
					return new Object();
				}

				@Override
				protected void doBegin(Object transaction, org.springframework.transaction.TransactionDefinition definition) {
				}

				@Override
				protected void doCommit(org.springframework.transaction.support.DefaultTransactionStatus status) {
				}

				@Override
				protected void doRollback(org.springframework.transaction.support.DefaultTransactionStatus status) {
				}
			});
		var pgRepo = new JdbcFacilityOperationalStatusRepository(pgJdbc, noOpTx);

		pgRepo.applyFeedCollection(FEED, List.of(), T0);

		assertThat(executedSql).hasSize(1);
		assertThat(executedSql.getFirst())
			.contains("INSERT INTO facility_status_feed_heartbeat")
			.contains("ON CONFLICT (feed) DO UPDATE")
			.contains("WHERE facility_status_feed_heartbeat.last_success_at <= EXCLUDED.last_success_at");
	}

	@Test
	@DisplayName("loadOutOfServiceStatuses는 OUT_OF_SERVICE 상태만 조회하고 쓰기 시 리비전·리스너를 갱신한다")
	void loadOutOfServiceStatusesFiltersAndNotifiesMutationListeners() {
		AtomicInteger listenerCalls = new AtomicInteger();
		repository.registerInvalidationListener(listenerCalls::incrementAndGet);
		long initialRevision = repository.mutationRevision();

		repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T0);
		assertThat(repository.mutationRevision()).isEqualTo(initialRevision + 1);
		assertThat(listenerCalls.get()).isEqualTo(1);
		assertThat(repository.loadOutOfServiceStatuses())
			.extracting(FacilityOperationalStatus::facilityId)
			.containsExactly(EXIT_2);

		// 관리자 확인이 거부(older)되면 리비전·리스너가 증가하지 않는다.
		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, T0.minusSeconds(10)).recorded())
			.isFalse();
		assertThat(repository.mutationRevision()).isEqualTo(initialRevision + 1);
		assertThat(listenerCalls.get()).isEqualTo(1);

		// 관리자 확인이 기록되면 리비전·리스너가 즉시 증가한다.
		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT).recorded())
			.isTrue();
		assertThat(repository.mutationRevision()).isEqualTo(initialRevision + 2);
		assertThat(listenerCalls.get()).isEqualTo(2);
		assertThat(repository.loadOutOfServiceStatuses())
			.extracting(FacilityOperationalStatus::facilityId)
			.containsExactly(EXIT_1, EXIT_2);
	}

	@Test
	@DisplayName("applyFeedCollection은 실제 커밋된 OPERATING->OUT_OF_SERVICE 전이만 반환하고 삭제·동시경합 미갱신은 제외한다")
	void applyFeedCollectionReportsOnlyCommittedOperatingToOutOfServiceTransitions() {
		// 첫 수집(INSERT)은 이전 상태가 없으므로 전이에 포함하지 않는다.
		FeedApplyResult initial = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OPERATING, "M"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T0);
		assertThat(initial.newlyOutOfServiceFacilityIds()).isEmpty();

		// EXIT_1: OPERATING -> OUT_OF_SERVICE (포함), EXIT_2: OUT_OF_SERVICE -> OUT_OF_SERVICE (제외)
		FeedApplyResult second = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "T"),
			new FeedObservation(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, "I")
		), T1);
		assertThat(second.newlyOutOfServiceFacilityIds()).containsExactly(EXIT_1);

		// absent-row 삭제는 전이에 포함하지 않는다.
		FeedApplyResult absent = repository.applyFeedCollection(FEED, List.of(), T2);
		assertThat(absent.removed()).isEqualTo(2);
		assertThat(absent.newlyOutOfServiceFacilityIds()).isEmpty();

		// 동시 갱신 경합으로 batchUpdate 결과 카운트가 0인 행은 전이에 포함하지 않는다.
		var zeroUpdateJdbc = new JdbcTemplate() {
			@Override
			@SuppressWarnings("unchecked")
			public <T> T execute(org.springframework.jdbc.core.ConnectionCallback<T> action) {
				return (T) com.easysubway.common.persistence.JdbcDatabaseDialect.POSTGRESQL;
			}

			@Override
			public <T> List<T> query(String sql, org.springframework.jdbc.core.RowMapper<T> rowMapper) {
				return List.of((T) new FacilityOperationalStatus(
					EXIT_1, FacilityOperationalState.OPERATING, FacilityStatusSource.SEOUL_METRO_FEED, "M", T0, T0));
			}

			@Override
			public int[] batchUpdate(String sql, List<Object[]> batchArgs) {
				return new int[batchArgs.size()]; // all 0
			}

			@Override
			public int update(String sql, Object... args) {
				return 1;
			}
		};
		var noOpTx = new org.springframework.transaction.support.TransactionTemplate(
			new org.springframework.transaction.support.AbstractPlatformTransactionManager() {
				@Override
				protected Object doGetTransaction() {
					return new Object();
				}

				@Override
				protected void doBegin(Object transaction, org.springframework.transaction.TransactionDefinition definition) {
				}

				@Override
				protected void doCommit(org.springframework.transaction.support.DefaultTransactionStatus status) {
				}

				@Override
				protected void doRollback(org.springframework.transaction.support.DefaultTransactionStatus status) {
				}
			});
		var contestedRepo = new JdbcFacilityOperationalStatusRepository(zeroUpdateJdbc, noOpTx);
		FeedApplyResult contested = contestedRepo.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, "S")
		), T1);
		assertThat(contested.newlyOutOfServiceFacilityIds()).isEmpty();
	}

	@Test
	@DisplayName("만료 시각이 지난 ADMIN_VERIFIED 행은 원천 관측으로 복원되거나 원천 미관측 시 자동 제거된다")
	void expiredAdminVerifiedRevertsOnFeedOverwriteOrAbsentRemoval() {
		assertThatThrownBy(() -> repository.recordAdminVerified(
			EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT, ADMIN_AT))
			.isInstanceOf(IllegalArgumentException.class)
			.hasMessageContaining("expiresAt");

		// 1) 신규 INSERT with expiresAt + 기존 행 UPDATE with expiresAt
		assertThat(repository.recordAdminVerified(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT, T1).recorded())
			.isTrue();
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_1, FacilityOperationalState.OUT_OF_SERVICE,
				FacilityStatusSource.ADMIN_VERIFIED, null, ADMIN_AT, ADMIN_AT, T1));

		repository.applyFeedCollection(FEED, List.of(new FeedObservation(EXIT_2, FacilityOperationalState.OPERATING, "M")), T0);
		assertThat(repository.recordAdminVerified(EXIT_2, FacilityOperationalState.OUT_OF_SERVICE, ADMIN_AT, T1).recorded())
			.isTrue();

		// 2) 만료 시각 T1에 원천 수집: EXIT_2는 원천 코드 "M"이 같아도 만료되어 원천 값으로 복원(expires_at=NULL),
		// EXIT_1은 원천에서 빠져 만료된 ADMIN_VERIFIED이므로 제거된다.
		FeedApplyResult applied = repository.applyFeedCollection(FEED, List.of(
			new FeedObservation(EXIT_2, FacilityOperationalState.OPERATING, "M")
		), T1);
		assertThat(applied.written()).isEqualTo(1);
		assertThat(applied.removed()).isEqualTo(1);
		assertThat(applied.adminVerifiedAbsent()).isZero();
		assertThat(repository.loadStatuses()).containsExactly(
			new FacilityOperationalStatus(EXIT_2, FacilityOperationalState.OPERATING,
				FacilityStatusSource.SEOUL_METRO_FEED, "M", T1, T1, null));
	}
}
