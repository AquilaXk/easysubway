package com.easysubway.datapack.adapter.out.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.DatapackReleaseBlockerSummary;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.ReleaseReadinessRow;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.StationReleaseBlockerRow;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.StationReleaseBlockerSummary;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

@DisplayName("JDBC 데이터팩 릴리스 차단 요인 요약 저장소")
class JdbcDatapackReleaseBlockerSummaryRepositoryTest {

	private static final Instant FIXED_NOW = Instant.parse("2026-07-15T12:00:00Z");
	private static final LocalDateTime NOW_UTC = LocalDateTime.ofInstant(FIXED_NOW, ZoneOffset.UTC);

	private JdbcTemplate setupJdbc;
	private AtomicInteger queryCount;
	private JdbcDatapackReleaseBlockerSummaryRepository repository;

	@BeforeEach
	void setUp() {
		var rawDataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:datapack-blocker-summary-" + UUID.randomUUID()
				+ ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		setupJdbc = new JdbcTemplate(rawDataSource);
		setupJdbc.execute("""
			CREATE TABLE facility_evidence (
				id VARCHAR(120) NOT NULL PRIMARY KEY,
				station_id VARCHAR(120) NOT NULL,
				evidence_kind VARCHAR(40) NOT NULL,
				operational_status VARCHAR(40) NOT NULL,
				freshness_expires_at TIMESTAMP NOT NULL,
				strict_route_eligible BOOLEAN NOT NULL,
				conflict_status VARCHAR(30) NOT NULL
			)
			""");
		setupJdbc.execute("""
			CREATE TABLE route_edge_evidence (
				id VARCHAR(120) NOT NULL PRIMARY KEY,
				station_id VARCHAR(120) NOT NULL,
				edge_type VARCHAR(40) NOT NULL,
				provenance_kind VARCHAR(40) NOT NULL,
				verification_status VARCHAR(30) NOT NULL,
				strict_route_eligible BOOLEAN NOT NULL
			)
			""");
		queryCount = new AtomicInteger();
		DataSource counting = countingDataSource(rawDataSource, queryCount);
		var beanFactory = new StaticListableBeanFactory();
		beanFactory.addBean("clock", Clock.fixed(FIXED_NOW, ZoneOffset.UTC));
		repository = new JdbcDatapackReleaseBlockerSummaryRepository(
			counting,
			beanFactory.getBeanProvider(Clock.class)
		);
	}

	@Test
	@DisplayName("근거 행이 없는 역은 1회 통합 집계 쿼리로 집계 전 상태를 반환한다")
	void summarizeStationWithoutEvidenceExecutesOneQuery() {
		queryCount.set(0);

		StationReleaseBlockerSummary summary = repository.summarizeStation("station-empty");

		assertThat(queryCount.get()).isEqualTo(1);
		assertThat(summary.stationId()).isEqualTo("station-empty");
		assertThat(summary.status()).isEqualTo("확인 필요");
		assertThat(summary.totalBlockers()).isZero();
		assertThat(summary.rows())
			.extracting(StationReleaseBlockerRow::label, StationReleaseBlockerRow::blockerCount, StationReleaseBlockerRow::status)
			.containsExactly(
				tuple("시설 근거", 0L, "집계 전"),
				tuple("경로 게이트", 0L, "집계 전")
			);
	}

	@Test
	@DisplayName("모든 근거가 정상인 역은 1회 통합 집계 쿼리로 PASS를 반환한다")
	void summarizeStationWithHealthyEvidenceReturnsPassInOneQuery() {
		insertFacility("f-ok-1", "station-ok", "EXISTS", "AVAILABLE", NOW_UTC.plusHours(1), true, "NONE");
		insertRouteEdge("r-ok-1", "station-ok", "ENTRY", "OFFICIAL_SOURCE", "VERIFIED", true);
		// 다른 역의 차단 행은 집계에 섞이지 않아야 한다.
		insertFacility("f-other", "station-other", "UNKNOWN_PENDING_REVIEW", "UNKNOWN", NOW_UTC.minusHours(1), false, "UNRESOLVED");
		insertRouteEdge("r-other", "station-other", "GENERATED_CONNECTOR", "GENERATED", "GENERATED", false);
		queryCount.set(0);

		StationReleaseBlockerSummary summary = repository.summarizeStation("station-ok");

		assertThat(queryCount.get()).isEqualTo(1);
		assertThat(summary.status()).isEqualTo("PASS");
		assertThat(summary.totalBlockers()).isZero();
		assertThat(summary.rows())
			.extracting(StationReleaseBlockerRow::label, StationReleaseBlockerRow::blockerCount, StationReleaseBlockerRow::status)
			.containsExactly(
				tuple("시설 근거", 0L, "PASS"),
				tuple("경로 게이트", 0L, "PASS")
			);
	}

	@Test
	@DisplayName("차단 요인이 섞인 역은 시설과 경로 게이트 차단 건수를 단일 통합 쿼리로 정확히 합산한다")
	void summarizeStationCountsConditionalFacilityAndRouteBlockersInOneQuery() {
		// 통과 1건 + 차단 5건(strict=false, unknown_pending, check_required, unresolved, expired)
		insertFacility("f-pass", "station-mix", "EXISTS", "AVAILABLE", NOW_UTC.plusDays(1), true, "NONE");
		insertFacility("f-strict", "station-mix", "EXISTS", "AVAILABLE", NOW_UTC.plusDays(1), false, "NONE");
		insertFacility("f-kind", "station-mix", "UNKNOWN_PENDING_REVIEW", "AVAILABLE", NOW_UTC.plusDays(1), true, "NONE");
		insertFacility("f-op", "station-mix", "EXISTS", "CHECK_REQUIRED", NOW_UTC.plusDays(1), true, "NONE");
		insertFacility("f-conflict", "station-mix", "EXISTS", "AVAILABLE", NOW_UTC.plusDays(1), true, "UNRESOLVED");
		insertFacility("f-stale", "station-mix", "EXISTS", "AVAILABLE", NOW_UTC, true, "NONE");

		// 통과 1건 + 차단 3건(generated connector, unknown provenance, stale verification)
		insertRouteEdge("r-pass", "station-mix", "TRANSFER", "FIELD_VERIFIED", "VERIFIED", true);
		insertRouteEdge("r-gen", "station-mix", "GENERATED_CONNECTOR", "OFFICIAL_SOURCE", "VERIFIED", true);
		insertRouteEdge("r-prov", "station-mix", "EXIT", "UNKNOWN", "VERIFIED", true);
		insertRouteEdge("r-ver", "station-mix", "ENTRY", "OPERATOR_CONFIRMED", "STALE", true);
		queryCount.set(0);

		StationReleaseBlockerSummary summary = repository.summarizeStation("station-mix");

		assertThat(queryCount.get()).isEqualTo(1);
		assertThat(summary.status()).isEqualTo("확인 필요");
		assertThat(summary.totalBlockers()).isEqualTo(8L);
		assertThat(summary.rows())
			.extracting(StationReleaseBlockerRow::label, StationReleaseBlockerRow::blockerCount, StationReleaseBlockerRow::status)
			.containsExactly(
				tuple("시설 근거", 5L, "확인 필요"),
				tuple("경로 게이트", 3L, "확인 필요")
			);
	}

	@Test
	@DisplayName("후보가 없는 저장소에서는 릴리스 요약 상태를 확인 필요로 반환한다")
	void summarizeReturnsCheckRequiredWhenNoCandidateExists() {
		var emptyDataSource = new DriverManagerDataSource(
			"jdbc:h2:mem:datapack-blocker-summary-empty-" + UUID.randomUUID()
				+ ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
			"sa",
			""
		);
		Flyway.configure()
			.dataSource(emptyDataSource)
			.locations("classpath:db/migration/h2")
			.load()
			.migrate();
		var beanFactory = new StaticListableBeanFactory();
		beanFactory.addBean("clock", Clock.fixed(FIXED_NOW, ZoneOffset.UTC));
		AtomicInteger summaryQueries = new AtomicInteger();
		var emptyRepository = new JdbcDatapackReleaseBlockerSummaryRepository(
			countingDataSource(emptyDataSource, summaryQueries),
			beanFactory.getBeanProvider(Clock.class)
		);

		DatapackReleaseBlockerSummary summary = emptyRepository.summarize();

		assertThat(summaryQueries.get()).isEqualTo(2);
		assertThat(summary.candidateId()).isEqualTo("-");
		assertThat(summary.productionCandidateId()).isEqualTo("-");
		assertThat(summary.status()).isEqualTo("확인 필요");
		assertThat(summary.readinessRows())
			.extracting(ReleaseReadinessRow::label, ReleaseReadinessRow::status, ReleaseReadinessRow::note)
			.contains(tuple("소스 최신성", "확인 필요", "source snapshot 없음"));

		// manifest_sha256이 null인 후보와 previous_stable_candidate_id가 null인 채널은 "-"로 정규화된다.
		String hash = "a".repeat(64);
		new JdbcTemplate(emptyDataSource).update("""
			INSERT INTO datapack_candidates (
				id, scope_id, artifact_kind, version, source_snapshot_set_hash, override_set_hash,
				build_spec_sha256, source_inventory_sha256, sqlite_sha256, gzip_sha256, manifest_sha256,
				coverage_status, validator_status, route_regression_status, android_evidence_status,
				approval_status, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'PASS', 'PASS', 'PASS', 'PASS', 'DRAFT', ?)
			""", "cand-null-manifest", "kr-metro", "catalog", "1.0.0", hash, hash, hash, hash, NOW_UTC);
		summaryQueries.set(0);
		DatapackReleaseBlockerSummary withCandidate = emptyRepository.summarize();
		assertThat(summaryQueries.get()).isEqualTo(2);
		assertThat(withCandidate.candidateId()).isEqualTo("cand-null-manifest");
		assertThat(withCandidate.manifestSha256()).isEqualTo("-");

		// evidence bundle·candidate input·production channel이 모두 있을 때도 3회 쿼리 이내로 집계된다.
		var rawJdbc = new JdbcTemplate(emptyDataSource);
		rawJdbc.update("""
			INSERT INTO datapack_release_evidence_bundles (
				id, candidate_id, evidence_bundle_sha256, workflow_run_url,
				validator_status, route_regression_status, manifest_signature_status,
				android_evidence_status, created_at
			) VALUES ('ev-1', 'cand-null-manifest', ?, 'https://ci.example/runs/1?token=secret',
				'PASS', 'PASS', 'PASS', 'PASS', ?)
			""", hash, NOW_UTC);
		rawJdbc.update("""
			INSERT INTO datapack_candidate_inputs (
				id, candidate_id, source_snapshot_ids, approved_alias_ledger_hash,
				facility_evidence_ledger_hash, route_evidence_ledger_hash,
				approved_override_set_hash, created_at
			) VALUES ('in-1', 'cand-null-manifest', 'snap-1, snap-2', ?, ?, ?, ?, ?)
			""", hash, hash, hash, hash, NOW_UTC);
		rawJdbc.update("""
			INSERT INTO datapack_release_channels (
				channel, candidate_id, manifest_url, manifest_sha256,
				previous_stable_candidate_id, previous_manifest_sha256, rollback_available,
				last_operation_type, last_operation_status, requested_by, approved_by,
				reason, idempotency_key, updated_at
			) VALUES ('production', 'cand-null-manifest', 'https://cdn.example/m.json', ?,
				NULL, NULL, FALSE, 'PROMOTE', 'PASS', 'ops', 'lead', 'ok', 'idem-1', ?)
			""", hash, NOW_UTC);
		summaryQueries.set(0);
		DatapackReleaseBlockerSummary fullSummary = emptyRepository.summarize();
		assertThat(summaryQueries.get()).isEqualTo(3);
		assertThat(fullSummary.productionCandidateId()).isEqualTo("cand-null-manifest");
		assertThat(fullSummary.rollbackCandidateId()).isEqualTo("-");
		assertThat(fullSummary.sourceFreshnessBlockers()).isEqualTo(2L);
	}

	private void insertFacility(
		String id,
		String stationId,
		String evidenceKind,
		String operationalStatus,
		LocalDateTime freshnessExpiresAt,
		boolean strictRouteEligible,
		String conflictStatus
	) {
		setupJdbc.update("""
			INSERT INTO facility_evidence (
				id, station_id, evidence_kind, operational_status,
				freshness_expires_at, strict_route_eligible, conflict_status
			) VALUES (?, ?, ?, ?, ?, ?, ?)
			""", id, stationId, evidenceKind, operationalStatus, freshnessExpiresAt, strictRouteEligible, conflictStatus);
	}

	private void insertRouteEdge(
		String id,
		String stationId,
		String edgeType,
		String provenanceKind,
		String verificationStatus,
		boolean strictRouteEligible
	) {
		setupJdbc.update("""
			INSERT INTO route_edge_evidence (
				id, station_id, edge_type, provenance_kind, verification_status, strict_route_eligible
			) VALUES (?, ?, ?, ?, ?, ?)
			""", id, stationId, edgeType, provenanceKind, verificationStatus, strictRouteEligible);
	}

	private static DataSource countingDataSource(DataSource delegate, AtomicInteger counter) {
		return (DataSource) Proxy.newProxyInstance(
			DataSource.class.getClassLoader(),
			new Class<?>[] { DataSource.class },
			(proxy, method, args) -> {
				if ("getConnection".equals(method.getName())) {
					Connection conn = (Connection) method.invoke(delegate, args);
					return wrapConnection(conn, counter);
				}
				return method.invoke(delegate, args);
			}
		);
	}

	private static Connection wrapConnection(Connection delegate, AtomicInteger counter) {
		return (Connection) Proxy.newProxyInstance(
			Connection.class.getClassLoader(),
			new Class<?>[] { Connection.class },
			(proxy, method, args) -> {
				Object result = method.invoke(delegate, args);
				if (("prepareStatement".equals(method.getName()) || "createStatement".equals(method.getName()))
					&& result != null) {
					return Proxy.newProxyInstance(
						JdbcDatapackReleaseBlockerSummaryRepositoryTest.class.getClassLoader(),
						result.getClass().getInterfaces().length > 0
							? result.getClass().getInterfaces()
							: new Class<?>[] { PreparedStatement.class },
						(sProxy, sMethod, sArgs) -> {
							if (sMethod.getName().startsWith("execute")) {
								counter.incrementAndGet();
							}
							return sMethod.invoke(result, sArgs);
						}
					);
				}
				return result;
			}
		);
	}
}
