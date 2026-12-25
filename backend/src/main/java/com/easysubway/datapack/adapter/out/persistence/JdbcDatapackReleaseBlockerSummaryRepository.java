package com.easysubway.datapack.adapter.out.persistence;

import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.DatapackReleaseBlockerSummary;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.ReleaseReadinessRow;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.StationReleaseBlockerRow;
import com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.StationReleaseBlockerSummary;
import com.easysubway.datapack.domain.DatapackFreshness;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcDatapackReleaseBlockerSummaryRepository implements DatapackReleaseBlockerSummaryUseCase, InitializingBean {

	private final JdbcTemplate jdbcTemplate;
	private final Supplier<Clock> clockSupplier;
	private volatile Clock clock;

	@Autowired
	public JdbcDatapackReleaseBlockerSummaryRepository(DataSource dataSource, ObjectProvider<Clock> clockProvider) {
		this.jdbcTemplate = new JdbcTemplate(dataSource);
		this.clockSupplier = () -> clockProvider.getIfAvailable(Clock::systemUTC);
	}

	@Override
	public void afterPropertiesSet() {
		clock();
	}

	private Clock clock() {
		Clock resolved = clock;
		if (resolved == null) {
			resolved = clockSupplier.get();
			clock = resolved;
		}
		return resolved;
	}

	public DatapackReleaseBlockerSummary summarize() {
		LocalDateTime evaluationAt = LocalDateTime.now(clock());
		Optional<LatestCandidateBundle> latest = latestCandidateBundle();
		Optional<CandidateGateSummary> candidate = latest.map(LatestCandidateBundle::candidate);
		long candidateGateBlockers = candidate.map(CandidateGateSummary::blockerCount).orElse(0L);
		GlobalBlockerCounts counts = loadGlobalBlockerCounts(evaluationAt);
		long aliasBlockers = counts.aliasBlockers();
		long quarantineBlockers = counts.quarantineBlockers();
		long sourceFreshnessBlockers = countSourceFreshnessBlockers(latest, evaluationAt);
		long manualOverrideBlockers = counts.manualOverrideBlockers();
		long facilityBlockers = counts.facilityBlockers();
		long routeGateBlockers = counts.routeGateBlockers();
		long callbackReconciliationBlockers = counts.callbackReconciliationBlockers();
		EvidenceBundleSummary evidenceBundle = latest
			.map(LatestCandidateBundle::evidenceBundle)
			.orElseGet(EvidenceBundleSummary::empty);
		ManifestSignatureSummary manifestSignature = evidenceBundle.manifestSignature();
		ReleaseChannelSummary productionChannel = counts.productionChannel();
		long totalBlockers = candidateGateBlockers
			+ aliasBlockers
			+ quarantineBlockers
			+ sourceFreshnessBlockers
			+ manualOverrideBlockers
			+ facilityBlockers
			+ routeGateBlockers
			+ callbackReconciliationBlockers
			+ evidenceBundle.blockerCount();
		return new DatapackReleaseBlockerSummary(
			candidate.map(CandidateGateSummary::candidateId).orElse("-"),
			candidate.map(CandidateGateSummary::scopeId).orElse("-"),
			candidate.map(CandidateGateSummary::sourceSnapshotSetHash).orElse("-"),
			candidate.map(CandidateGateSummary::manifestSha256).orElse("-"),
			evidenceBundle.evidenceBundleSha256(),
			evidenceBundle.workflowRunUrl(),
			productionChannel.candidateId(),
			productionChannel.rollbackCandidateId(),
			releaseStatus(candidate, totalBlockers),
			totalBlockers,
			candidateGateBlockers,
			aliasBlockers,
			quarantineBlockers,
			sourceFreshnessBlockers,
			manualOverrideBlockers,
			facilityBlockers,
			routeGateBlockers,
			callbackReconciliationBlockers,
			evidenceBundle.otherBlockerCount(),
			manifestSignature.blockerCount(),
			readinessRows(
				candidate,
				aliasBlockers,
				quarantineBlockers,
				sourceFreshnessBlockers,
				manualOverrideBlockers,
				facilityBlockers,
				routeGateBlockers,
				callbackReconciliationBlockers,
				evidenceBundle,
				manifestSignature
			),
			candidate.map(CandidateGateSummary::createdAt).orElse(null)
		);
	}

	public StationReleaseBlockerSummary summarizeStation(String stationId) {
		LocalDateTime evaluationAt = LocalDateTime.now(clock());
		CombinedStationBlockerCounts combined = countStationBlockers(stationId, evaluationAt);
		StationBlockerCounts facilityCounts = combined.facility();
		StationBlockerCounts routeCounts = combined.route();
		long totalBlockers = facilityCounts.blockerCount() + routeCounts.blockerCount();
		boolean hasAnyEvidence = facilityCounts.evidenceRowCount() > 0 || routeCounts.evidenceRowCount() > 0;
		return new StationReleaseBlockerSummary(
			stationId,
			hasAnyEvidence && totalBlockers == 0 ? "PASS" : "확인 필요",
			totalBlockers,
			List.of(
				new StationReleaseBlockerRow(
					"시설 근거",
					facilityCounts.blockerCount(),
					stationRowStatus(facilityCounts.blockerCount(), facilityCounts.evidenceRowCount())
				),
				new StationReleaseBlockerRow(
					"경로 게이트",
					routeCounts.blockerCount(),
					stationRowStatus(routeCounts.blockerCount(), routeCounts.evidenceRowCount())
				)
			)
		);
	}

	private Optional<LatestCandidateBundle> latestCandidateBundle() {
		return jdbcTemplate.query("""
			SELECT c.id, c.scope_id, c.source_snapshot_set_hash, c.manifest_sha256,
				c.coverage_status, c.validator_status,
				c.route_regression_status, c.android_evidence_status, c.created_at,
				e.candidate_id AS evidence_candidate_id,
				e.evidence_bundle_sha256, e.workflow_run_url,
				e.validator_status AS evidence_validator_status,
				e.route_regression_status AS evidence_route_regression_status,
				e.manifest_signature_status AS evidence_manifest_signature_status,
				e.android_evidence_status AS evidence_android_evidence_status,
				i.source_snapshot_ids
			FROM datapack_candidates c
			LEFT JOIN datapack_release_evidence_bundles e ON e.candidate_id = c.id
			LEFT JOIN datapack_candidate_inputs i ON i.candidate_id = c.id
			ORDER BY c.created_at DESC, c.id ASC
			LIMIT 1
			""", this::mapLatestCandidateBundle).stream().findFirst();
	}

	private LatestCandidateBundle mapLatestCandidateBundle(ResultSet resultSet, int rowNumber) throws SQLException {
		CandidateGateSummary candidate = new CandidateGateSummary(
			resultSet.getString("id"),
			resultSet.getString("scope_id"),
			resultSet.getString("source_snapshot_set_hash"),
			valueOrDash(resultSet.getString("manifest_sha256")),
			resultSet.getString("coverage_status"),
			resultSet.getString("validator_status"),
			resultSet.getString("route_regression_status"),
			resultSet.getString("android_evidence_status"),
			resultSet.getObject("created_at", LocalDateTime.class)
		);
		EvidenceBundleSummary evidenceBundle = resultSet.getString("evidence_candidate_id") == null
			? EvidenceBundleSummary.empty()
			: new EvidenceBundleSummary(
				true,
				resultSet.getString("evidence_bundle_sha256"),
				redactedUrl(resultSet.getString("workflow_run_url")),
				resultSet.getString("evidence_validator_status"),
				resultSet.getString("evidence_route_regression_status"),
				resultSet.getString("evidence_manifest_signature_status"),
				resultSet.getString("evidence_android_evidence_status")
			);
		return new LatestCandidateBundle(candidate, evidenceBundle, resultSet.getString("source_snapshot_ids"));
	}

	private GlobalBlockerCounts loadGlobalBlockerCounts(LocalDateTime evaluationAt) {
		return Objects.requireNonNull(jdbcTemplate.queryForObject("""
			SELECT
				(SELECT COUNT(*)
					FROM external_alias_approvals
					WHERE approval_status <> 'APPROVED'
						AND superseded_by IS NULL) AS alias_blockers,
				(SELECT COUNT(*)
					FROM source_quarantine_records
					WHERE resolution_status = 'OPEN') AS quarantine_blockers,
				(SELECT COUNT(*)
					FROM manual_overrides
					WHERE superseded_by IS NULL
						AND (
							approval_status <> 'APPROVED'
							OR conflict_status = 'UNRESOLVED'
							OR approved_by IS NULL
							OR approved_at IS NULL
							OR approved_by = requested_by
							OR (strict_route_eligible = TRUE AND route_safety_approved_by IS NULL)
						)) AS manual_override_blockers,
				(SELECT COUNT(*)
					FROM facility_evidence
					WHERE (
						strict_route_eligible = FALSE
						OR evidence_kind = 'UNKNOWN_PENDING_REVIEW'
						OR operational_status IN ('UNKNOWN', 'CHECK_REQUIRED')
						OR conflict_status = 'UNRESOLVED'
						OR freshness_expires_at <= ?
					)) AS facility_blockers,
				(SELECT COUNT(*)
					FROM route_edge_evidence
					WHERE (
						strict_route_eligible = FALSE
						OR edge_type = 'GENERATED_CONNECTOR'
						OR provenance_kind IN ('GENERATED', 'UNKNOWN')
						OR verification_status IN ('UNKNOWN', 'GENERATED', 'STALE', 'MISSING')
					)) AS route_gate_blockers,
				(SELECT COUNT(*)
					FROM datapack_release_deliveries
					WHERE channel = 'production' AND state <> 'DELIVERED'
						AND NOT (state = 'DEAD_LETTER'
							AND http_class = 'STALE'
							AND sanitized_detail = 'CURRENT_RELEASE_ADVANCED')) AS delivery_blockers,
				(SELECT COUNT(*)
					FROM datapack_release_request request
					WHERE request.target_channel = 'production'
						AND request.status IN ('APPROVED', 'DISPATCHED')
						AND request.updated_at <= ?
						AND NOT EXISTS (
							SELECT 1 FROM datapack_release_deliveries delivery
							WHERE delivery.release_request_id = request.approval_id
						)) AS request_blockers,
				(SELECT candidate_id
					FROM datapack_release_channels
					WHERE channel = 'production') AS prod_candidate_id,
				(SELECT previous_stable_candidate_id
					FROM datapack_release_channels
					WHERE channel = 'production') AS prod_rollback_candidate_id
			""", (resultSet, rowNumber) -> {
			String prodCandidateId = resultSet.getString("prod_candidate_id");
			ReleaseChannelSummary channel = prodCandidateId == null
				? ReleaseChannelSummary.empty()
				: new ReleaseChannelSummary(
					prodCandidateId,
					valueOrDash(resultSet.getString("prod_rollback_candidate_id")));
			return new GlobalBlockerCounts(
				resultSet.getLong("alias_blockers"),
				resultSet.getLong("quarantine_blockers"),
				resultSet.getLong("manual_override_blockers"),
				resultSet.getLong("facility_blockers"),
				resultSet.getLong("route_gate_blockers"),
				resultSet.getLong("delivery_blockers") + resultSet.getLong("request_blockers"),
				channel
			);
		}, evaluationAt, evaluationAt.minusMinutes(10)), "global datapack blocker counts");
	}

	private List<ReleaseReadinessRow> readinessRows(
		Optional<CandidateGateSummary> candidate,
		long aliasBlockers,
		long quarantineBlockers,
		long sourceFreshnessBlockers,
		long manualOverrideBlockers,
		long facilityBlockers,
		long routeGateBlockers,
		long callbackReconciliationBlockers,
		EvidenceBundleSummary evidenceBundle,
		ManifestSignatureSummary manifestSignature
	) {
		long sourceBlockers = candidate.map(row -> "PASS".equals(row.coverageStatus()) ? 0L : 1L).orElse(1L)
			+ aliasBlockers
			+ quarantineBlockers;
		long validatorBlockers = candidate.map(row -> "PASS".equals(row.validatorStatus()) ? 0L : 1L).orElse(1L)
			+ evidenceBundle.validatorBlocker();
		long routeBlockers = candidate.map(row -> "PASS".equals(row.routeRegressionStatus()) ? 0L : 1L).orElse(1L)
			+ routeGateBlockers
			+ evidenceBundle.routeRegressionBlocker();
		long androidBlockers = candidate.map(row -> "PASS".equals(row.androidEvidenceStatus()) ? 0L : 1L).orElse(1L)
			+ evidenceBundle.androidBlocker();
		return List.of(
			new ReleaseReadinessRow("소스 커버리지", statusFor(sourceBlockers), sourceBlockers, sourceNote(aliasBlockers, quarantineBlockers)),
			new ReleaseReadinessRow(
				"소스 최신성",
				candidate.isEmpty() ? "확인 필요" : statusFor(sourceFreshnessBlockers),
				sourceFreshnessBlockers,
				candidate.isEmpty()
					? "source snapshot 없음"
					: sourceFreshnessBlockers > 0 ? "SOURCE_SNAPSHOT_EXPIRED" : "최신 원천 스냅샷"
			),
			new ReleaseReadinessRow("검증기", statusFor(validatorBlockers), validatorBlockers, "SQLite 무결성 / 검증기 게이트"),
			new ReleaseReadinessRow("시설 근거", statusFor(facilityBlockers), facilityBlockers, "엄격 경로 대상 시설 근거"),
			new ReleaseReadinessRow("경로 게이트", statusFor(routeBlockers), routeBlockers, "ENTRY/EXIT/TRANSFER 및 생성된 커넥터 게이트"),
			new ReleaseReadinessRow("Android 증거", statusFor(androidBlockers), androidBlockers, "Android 데이터팩 도입 증거"),
			new ReleaseReadinessRow("매니페스트 서명", manifestSignature.status(), manifestSignature.blockerCount(), "릴리스 증거 번들 / 서명"),
			new ReleaseReadinessRow(
				"콜백 정합성 확인",
				candidate.isEmpty() && callbackReconciliationBlockers == 0
					? "확인 필요" : statusFor(callbackReconciliationBlockers),
				callbackReconciliationBlockers,
				callbackReconciliationBlockers > 0
					? "CALLBACK_RECONCILIATION_REQUIRED" : "발송 확인됨"),
			new ReleaseReadinessRow("수동 오버라이드", statusFor(manualOverrideBlockers), manualOverrideBlockers, "승인 / 만료 / 충돌 게이트")
		);
	}

	private long countSourceFreshnessBlockers(Optional<LatestCandidateBundle> latest, LocalDateTime evaluationAt) {
		if (latest.isEmpty()) {
			return 0L;
		}
		String rawSnapshotIds = latest.get().sourceSnapshotIds();
		List<String> snapshotIds = rawSnapshotIds == null
			? List.of()
			: Arrays.stream(rawSnapshotIds.split(","))
				.map(String::trim)
				.filter(value -> !value.isEmpty())
				.distinct()
				.toList();
		if (snapshotIds.isEmpty()) {
			return 1L;
		}
		String placeholders = String.join(", ", snapshotIds.stream().map(ignored -> "?").toList());
		List<LocalDateTime> expiresAtValues = jdbcTemplate.query(
			"SELECT freshness_expires_at FROM data_source_snapshots WHERE snapshot_id IN (" + placeholders + ")",
			(resultSet, rowNumber) -> resultSet.getObject("freshness_expires_at", LocalDateTime.class),
			snapshotIds.toArray()
		);
		long missingSnapshotBlockers = (long) snapshotIds.size() - expiresAtValues.size();
		return missingSnapshotBlockers + expiresAtValues.stream()
			.filter(expiresAt -> DatapackFreshness.isStale(evaluationAt, expiresAt))
			.count();
	}

	private CombinedStationBlockerCounts countStationBlockers(String stationId, LocalDateTime evaluationAt) {
		return Objects.requireNonNull(jdbcTemplate.queryForObject("""
			SELECT
				f.evidence_rows AS facility_rows,
				f.blocker_count AS facility_blockers,
				r.evidence_rows AS route_rows,
				r.blocker_count AS route_blockers
			FROM (
				SELECT COUNT(*) AS evidence_rows,
					COALESCE(SUM(CASE WHEN (
						strict_route_eligible = FALSE
						OR evidence_kind = 'UNKNOWN_PENDING_REVIEW'
						OR operational_status IN ('UNKNOWN', 'CHECK_REQUIRED')
						OR conflict_status = 'UNRESOLVED'
						OR freshness_expires_at <= ?
					) THEN 1 ELSE 0 END), 0) AS blocker_count
				FROM facility_evidence
				WHERE station_id = ?
			) f
			CROSS JOIN (
				SELECT COUNT(*) AS evidence_rows,
					COALESCE(SUM(CASE WHEN (
						strict_route_eligible = FALSE
						OR edge_type = 'GENERATED_CONNECTOR'
						OR provenance_kind IN ('GENERATED', 'UNKNOWN')
						OR verification_status IN ('UNKNOWN', 'GENERATED', 'STALE', 'MISSING')
					) THEN 1 ELSE 0 END), 0) AS blocker_count
				FROM route_edge_evidence
				WHERE station_id = ?
			) r
			""", (resultSet, rowNumber) -> new CombinedStationBlockerCounts(
			new StationBlockerCounts(
				resultSet.getLong("facility_rows"),
				resultSet.getLong("facility_blockers")
			),
			new StationBlockerCounts(
				resultSet.getLong("route_rows"),
				resultSet.getLong("route_blockers")
			)
		), evaluationAt, stationId, stationId), "station blocker counts");
	}

	private static String releaseStatus(Optional<CandidateGateSummary> candidate, long totalBlockers) {
		if (candidate.isEmpty()) {
			return "확인 필요";
		}
		return totalBlockers == 0 ? "READY" : "FAIL";
	}

	private static String statusFor(long blockerCount) {
		return blockerCount == 0 ? "PASS" : "FAIL";
	}

	private static String rowStatus(long blockerCount) {
		return blockerCount == 0 ? "PASS" : "확인 필요";
	}

	private static String stationRowStatus(long blockerCount, long evidenceRows) {
		if (evidenceRows == 0) {
			return "집계 전";
		}
		return rowStatus(blockerCount);
	}

	private static String sourceNote(long aliasBlockers, long quarantineBlockers) {
		return "alias " + aliasBlockers + " / quarantine " + quarantineBlockers;
	}

	private static String valueOrDash(String value) {
		if (value == null || value.isBlank()) {
			return "-";
		}
		return value;
	}

	private static String redactedUrl(String value) {
		String text = valueOrDash(value);
		int query = text.indexOf('?');
		int fragment = text.indexOf('#');
		int cut = query < 0 ? fragment : (fragment < 0 ? query : Math.min(query, fragment));
		return cut < 0 ? text : text.substring(0, cut) + "?redacted";
	}

	private record CandidateGateSummary(
		String candidateId,
		String scopeId,
		String sourceSnapshotSetHash,
		String manifestSha256,
		String coverageStatus,
		String validatorStatus,
		String routeRegressionStatus,
		String androidEvidenceStatus,
		LocalDateTime createdAt
	) {

		long blockerCount() {
			return List.of(coverageStatus, validatorStatus, routeRegressionStatus, androidEvidenceStatus)
				.stream()
				.filter(status -> !"PASS".equals(status))
				.count();
		}
	}

	private record ManifestSignatureSummary(String status, long blockerCount) {
	}

	private record EvidenceBundleSummary(
		boolean exists,
		String evidenceBundleSha256,
		String workflowRunUrl,
		String validatorStatus,
		String routeRegressionStatus,
		String manifestSignatureStatus,
		String androidEvidenceStatus
	) {

		long blockerCount() {
			if (!exists) {
				return 1;
			}
			return validatorBlocker() + routeRegressionBlocker() + manifestSignature().blockerCount() + androidBlocker();
		}

		long validatorBlocker() {
			return statusBlocker(validatorStatus);
		}

		long routeRegressionBlocker() {
			return statusBlocker(routeRegressionStatus);
		}

		long androidBlocker() {
			return statusBlocker(androidEvidenceStatus);
		}

		// blockerCount() 중 매니페스트 서명(manifestSignature)을 제외한 나머지 증거 번들 차단 요인.
		// 대시보드 상세 표의 "매니페스트 서명" 행과 중복 집계하지 않기 위해 분리한다(#2352 리뷰).
		long otherBlockerCount() {
			return validatorBlocker() + routeRegressionBlocker() + androidBlocker();
		}

		ManifestSignatureSummary manifestSignature() {
			return new ManifestSignatureSummary(statusOrNeed(manifestSignatureStatus), statusBlocker(manifestSignatureStatus));
		}

		static EvidenceBundleSummary empty() {
			return new EvidenceBundleSummary(false, "-", "-", "PASS", "PASS", "확인 필요", "PASS");
		}

		private static long statusBlocker(String status) {
			return "PASS".equals(status) ? 0 : 1;
		}

		private static String statusOrNeed(String status) {
			return status == null || status.isBlank() ? "확인 필요" : status;
		}
	}

	private record LatestCandidateBundle(
		CandidateGateSummary candidate,
		EvidenceBundleSummary evidenceBundle,
		String sourceSnapshotIds
	) {
	}

	private record GlobalBlockerCounts(
		long aliasBlockers,
		long quarantineBlockers,
		long manualOverrideBlockers,
		long facilityBlockers,
		long routeGateBlockers,
		long callbackReconciliationBlockers,
		ReleaseChannelSummary productionChannel
	) {
	}

	private record CombinedStationBlockerCounts(
		StationBlockerCounts facility,
		StationBlockerCounts route
	) {
	}

	private record StationBlockerCounts(long evidenceRowCount, long blockerCount) {
	}

	private record ReleaseChannelSummary(String candidateId, String rollbackCandidateId) {

		static ReleaseChannelSummary empty() {
			return new ReleaseChannelSummary("-", "-");
		}
	}
}
