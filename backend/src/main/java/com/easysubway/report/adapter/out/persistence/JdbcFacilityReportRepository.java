package com.easysubway.report.adapter.out.persistence;

import com.easysubway.common.domain.PageResult;
import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.report.application.port.in.FacilityReportListQuery;
import com.easysubway.report.application.port.in.FacilityReportPageRequest;
import com.easysubway.report.application.port.out.DeleteFacilityReportPhotoPort;
import com.easysubway.report.application.port.out.LoadFacilityReportPort;
import com.easysubway.report.application.port.out.PurgeFacilityReportPersonalDataPort;
import com.easysubway.report.application.port.out.SaveFacilityReportPort;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportSummary;
import com.easysubway.report.domain.FacilityReportType;
import com.easysubway.report.domain.RepeatedBrokenFacilityReportSummary;
import com.easysubway.report.domain.ReportProcessingTimeSummary;
import com.easysubway.user.application.port.out.AnonymizeUserFacilityReportPort;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@Profile("prod | staging | release | prod-like")
public class JdbcFacilityReportRepository implements
	LoadFacilityReportPort,
	SaveFacilityReportPort,
	AnonymizeUserFacilityReportPort,
	PurgeFacilityReportPersonalDataPort {

	private static final int POSTGRESQL_ANONYMIZED_GUARD_COLUMN_COUNT = 16;
	private static final String POSTGRESQL_UPSERT_REPORT_SQL = """
		INSERT INTO facility_reports (
			report_id,
			public_receipt_code,
			user_id,
			station_id,
			facility_id,
			report_type,
			description,
			photo_file_name,
			photo_content_type,
			photo_object_key,
			photo_thumbnail_object_key,
			photo_sha256,
			photo_size_bytes,
			latitude,
			longitude,
			duplicate_of_report_id,
			status,
			created_at,
			reviewed_at,
			reviewed_by,
			client_submission_id,
			receipt_token_hash
		)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (report_id) DO UPDATE
		SET public_receipt_code = CASE WHEN facility_reports.user_id = ? THEN facility_reports.public_receipt_code ELSE EXCLUDED.public_receipt_code END,
			user_id = CASE WHEN facility_reports.user_id = ? THEN facility_reports.user_id ELSE EXCLUDED.user_id END,
			station_id = CASE WHEN facility_reports.user_id = ? THEN facility_reports.station_id ELSE EXCLUDED.station_id END,
			facility_id = CASE WHEN facility_reports.user_id = ? THEN facility_reports.facility_id ELSE EXCLUDED.facility_id END,
			report_type = CASE WHEN facility_reports.user_id = ? THEN facility_reports.report_type ELSE EXCLUDED.report_type END,
			description = CASE WHEN facility_reports.user_id = ? THEN facility_reports.description ELSE EXCLUDED.description END,
			photo_file_name = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_file_name ELSE EXCLUDED.photo_file_name END,
			photo_content_type = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_content_type ELSE EXCLUDED.photo_content_type END,
			photo_object_key = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_object_key ELSE EXCLUDED.photo_object_key END,
			photo_thumbnail_object_key = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_thumbnail_object_key ELSE EXCLUDED.photo_thumbnail_object_key END,
			photo_sha256 = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_sha256 ELSE EXCLUDED.photo_sha256 END,
			photo_size_bytes = CASE WHEN facility_reports.user_id = ? THEN facility_reports.photo_size_bytes ELSE EXCLUDED.photo_size_bytes END,
			latitude = CASE WHEN facility_reports.user_id = ? THEN facility_reports.latitude ELSE EXCLUDED.latitude END,
			longitude = CASE WHEN facility_reports.user_id = ? THEN facility_reports.longitude ELSE EXCLUDED.longitude END,
			duplicate_of_report_id = EXCLUDED.duplicate_of_report_id,
			status = EXCLUDED.status,
			reviewed_at = EXCLUDED.reviewed_at,
			reviewed_by = EXCLUDED.reviewed_by,
			client_submission_id = CASE WHEN facility_reports.user_id = ? THEN facility_reports.client_submission_id ELSE EXCLUDED.client_submission_id END,
			receipt_token_hash = CASE WHEN facility_reports.user_id = ? THEN facility_reports.receipt_token_hash ELSE EXCLUDED.receipt_token_hash END
		RETURNING report_id,
			public_receipt_code,
			user_id,
			station_id,
			facility_id,
			report_type,
			description,
			photo_file_name,
			photo_content_type,
			photo_object_key,
			photo_thumbnail_object_key,
			photo_sha256,
			photo_size_bytes,
			latitude,
			longitude,
			duplicate_of_report_id,
			status,
			created_at,
			reviewed_at,
			reviewed_by,
			client_submission_id,
			receipt_token_hash
		""";

	private static final String POSTGRESQL_UPDATE_REVIEWED_REPORT_SQL = """
		UPDATE facility_reports
		SET public_receipt_code = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.public_receipt_code ELSE ? END,
			user_id = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.user_id ELSE ? END,
			station_id = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.station_id ELSE ? END,
			facility_id = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.facility_id ELSE ? END,
			report_type = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.report_type ELSE ? END,
			description = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.description ELSE ? END,
			photo_file_name = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_file_name ELSE ? END,
			photo_content_type = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_content_type ELSE ? END,
			photo_object_key = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_object_key ELSE ? END,
			photo_thumbnail_object_key = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_thumbnail_object_key ELSE ? END,
			photo_sha256 = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_sha256 ELSE ? END,
			photo_size_bytes = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.photo_size_bytes ELSE ? END,
			latitude = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.latitude ELSE ? END,
			longitude = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.longitude ELSE ? END,
			duplicate_of_report_id = ?,
			status = ?,
			reviewed_at = ?,
			reviewed_by = ?,
			client_submission_id = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.client_submission_id ELSE ? END,
			receipt_token_hash = CASE WHEN facility_reports.user_id = guard.anon_id THEN facility_reports.receipt_token_hash ELSE ? END
		FROM (SELECT ?::varchar AS anon_id) guard
		WHERE facility_reports.report_id = ?
			AND facility_reports.status = ?
		RETURNING facility_reports.report_id,
			facility_reports.public_receipt_code,
			facility_reports.user_id,
			facility_reports.station_id,
			facility_reports.facility_id,
			facility_reports.report_type,
			facility_reports.description,
			facility_reports.photo_file_name,
			facility_reports.photo_content_type,
			facility_reports.photo_object_key,
			facility_reports.photo_thumbnail_object_key,
			facility_reports.photo_sha256,
			facility_reports.photo_size_bytes,
			facility_reports.latitude,
			facility_reports.longitude,
			facility_reports.duplicate_of_report_id,
			facility_reports.status,
			facility_reports.created_at,
			facility_reports.reviewed_at,
			facility_reports.reviewed_by,
			facility_reports.client_submission_id,
			facility_reports.receipt_token_hash
		""";

	private final JdbcTemplate jdbcTemplate;
	private final JdbcDatabaseDialect databaseDialect;
	private final DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort;

	@Autowired
	public JdbcFacilityReportRepository(
		DataSource dataSource,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort
	) {
		this(new JdbcTemplate(dataSource), deleteFacilityReportPhotoPort);
	}

	JdbcFacilityReportRepository(JdbcTemplate jdbcTemplate) {
		this(jdbcTemplate, objectKey -> {
		});
	}

	JdbcFacilityReportRepository(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort
	) {
		this.jdbcTemplate = jdbcTemplate;
		this.databaseDialect = JdbcDatabaseDialect.detect(jdbcTemplate);
		this.deleteFacilityReportPhotoPort = deleteFacilityReportPhotoPort;
	}

	@Override
	public Optional<FacilityReport> loadReport(String reportId) {
		try {
			return Optional.ofNullable(jdbcTemplate.queryForObject(
				JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + "WHERE report_id = ?\n",
				JdbcFacilityReportSqlSupport::mapFacilityReport,
				reportId
			));
		} catch (EmptyResultDataAccessException exception) {
			return Optional.empty();
		}
	}

	@Override
	public Optional<FacilityReport> loadReportByClientSubmissionId(String clientSubmissionId) {
		if (clientSubmissionId == null || clientSubmissionId.isBlank()) {
			return Optional.empty();
		}
		try {
			return Optional.ofNullable(jdbcTemplate.queryForObject(
				JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + "WHERE client_submission_id = ?\n",
				JdbcFacilityReportSqlSupport::mapFacilityReport,
				clientSubmissionId.trim()
			));
		} catch (EmptyResultDataAccessException exception) {
			return Optional.empty();
		}
	}

	@Override
	public List<FacilityReport> loadReports() {
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + "ORDER BY created_at DESC, report_id ASC\nLIMIT 5000\n",
			JdbcFacilityReportSqlSupport::mapFacilityReport
		);
	}

	@Override
	public List<FacilityReport> loadUserReports(String userId, int limit) {
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + """
				WHERE user_id = ?
					AND user_id <> ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReport,
			userId,
			FacilityReport.ANONYMIZED_USER_ID,
			limit
		);
	}

	@Override
	public List<FacilityReport> loadReportsByStatus(FacilityReportStatus status, int limit) {
		if (status == null) {
			return jdbcTemplate.query(
				JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + """
					ORDER BY created_at DESC, report_id ASC
					LIMIT ?
					""",
				JdbcFacilityReportSqlSupport::mapFacilityReport,
				limit
			);
		}
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + """
				WHERE status = ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReport,
			status.name(),
			limit
		);
	}

	@Override
	public List<FacilityReport> loadOpenReportsCreatedSince(LocalDateTime cutoff, int limit) {
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT + """
				WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')
					AND created_at >= ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReport,
			cutoff,
			limit
		);
	}

	@Override
	public PageResult<FacilityReportSummary> loadUserReportSummaries(
		String userId,
		FacilityReportPageRequest pageRequest
	) {
		List<FacilityReportSummary> summaries = jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT_SUMMARY + """
				WHERE user_id = ?
					AND user_id <> ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ? OFFSET ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReportSummary,
			userId,
			FacilityReport.ANONYMIZED_USER_ID,
			pageRequest.limitForHasNext(),
			pageRequest.offset()
		);
		return JdbcFacilityReportSqlSupport.page(summaries, pageRequest);
	}

	@Override
	public PageResult<FacilityReportSummary> loadReportSummaries(
		FacilityReportStatus status,
		FacilityReportPageRequest pageRequest
	) {
		if (status == null) {
			return loadAllReportSummaries(pageRequest);
		}
		List<FacilityReportSummary> summaries = jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT_SUMMARY + """
				WHERE status = ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ? OFFSET ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReportSummary,
			status.name(),
			pageRequest.limitForHasNext(),
			pageRequest.offset()
		);
		return JdbcFacilityReportSqlSupport.page(summaries, pageRequest);
	}

	@Override
	public PageResult<FacilityReportSummary> loadReportSummaries(FacilityReportListQuery query) {
		List<Object> args = new ArrayList<>();
		String where = JdbcFacilityReportSqlSupport.buildReportSearchWhere(query, args);
		// 정렬 컬럼·방향은 화이트리스트 enum(created_at|status, ASC|DESC)이라 SQL 주입 위험이 없다.
		String orderBy = "ORDER BY " + query.sortField().column() + " " + query.sortDirection().sql()
			+ ", report_id ASC";
		args.add(query.limitForHasNext());
		args.add(query.offset());
		List<FacilityReportSummary> summaries = jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT_SUMMARY + where + "\n" + orderBy + "\nLIMIT ? OFFSET ?",
			JdbcFacilityReportSqlSupport::mapFacilityReportSummary,
			args.toArray()
		);
		return JdbcFacilityReportSqlSupport.page(summaries, query.toPageRequest());
	}

	@Override
	public long countReports(FacilityReportListQuery query) {
		List<Object> args = new ArrayList<>();
		String where = JdbcFacilityReportSqlSupport.buildReportSearchWhere(query, args);
		Long count = jdbcTemplate.queryForObject(
			"SELECT COUNT(*) FROM facility_reports\n" + where,
			Long.class,
			args.toArray()
		);
		return count == null ? 0L : count;
	}

	@Override
	public Map<FacilityReportStatus, Long> loadReportStatusCounts() {
		return jdbcTemplate.query(
			"""
				SELECT status,
					COUNT(*) AS report_count
				FROM facility_reports
				GROUP BY status
				""",
			resultSet -> {
				Map<FacilityReportStatus, Long> counts = new EnumMap<>(FacilityReportStatus.class);
				while (resultSet.next()) {
					counts.put(
						FacilityReportStatus.valueOf(resultSet.getString("status")),
						resultSet.getLong("report_count")
					);
				}
				return Map.copyOf(counts);
			}
		);
	}

	@Override
	public Map<String, Long> countPendingReportsByStation() {
		return jdbcTemplate.query(
			"""
				SELECT station_id,
					COUNT(*) AS report_count
				FROM facility_reports
				WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')
				GROUP BY station_id
				""",
			resultSet -> {
				Map<String, Long> counts = new HashMap<>();
				while (resultSet.next()) {
					counts.put(resultSet.getString("station_id"), resultSet.getLong("report_count"));
				}
				return Map.copyOf(counts);
			}
		);
	}

	@Override
	public long countReportsCreatedSince(LocalDateTime cutoff) {
		Long count = jdbcTemplate.queryForObject(
			"""
				SELECT COUNT(*)
				FROM facility_reports
				WHERE created_at >= ?
				""",
			Long.class,
			cutoff
		);
		return count == null ? 0 : count;
	}

	@Override
	public ReportProcessingTimeSummary loadReportProcessingTimeSummary() {
		return Objects.requireNonNull(jdbcTemplate.queryForObject(
			processingTimeSummarySql(databaseDialect),
			(resultSet, rowNumber) -> {
				long reviewedCount = resultSet.getLong("reviewed_count");
				if (reviewedCount == 0L) {
					return ReportProcessingTimeSummary.empty();
				}
				long totalMinutes = resultSet.getLong("total_minutes");
				return new ReportProcessingTimeSummary(reviewedCount, totalMinutes / reviewedCount);
			}
		));
	}

	static String processingTimeSummarySql(JdbcDatabaseDialect dialect) {
		return JdbcFacilityReportSqlSupport.processingTimeSummarySql(dialect);
	}

	@Override
	public List<RepeatedBrokenFacilityReportSummary> loadRepeatedBrokenReportFacilities() {
		return jdbcTemplate.query(
			"""
				SELECT station_id,
					facility_id,
					COUNT(*) AS report_count
				FROM facility_reports
				WHERE report_type = ?
				GROUP BY station_id, facility_id
				HAVING COUNT(*) >= 2
				ORDER BY report_count DESC, station_id ASC, facility_id ASC
				""",
			(resultSet, rowNumber) -> new RepeatedBrokenFacilityReportSummary(
				resultSet.getString("station_id"),
				resultSet.getString("facility_id"),
				resultSet.getLong("report_count")
			),
			FacilityReportType.BROKEN.name()
		);
	}

	@Override
	public List<FacilityReportSummary> loadReportsForFacility(String stationId, String facilityId, int limit) {
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT_SUMMARY + """
				WHERE station_id = ?
					AND facility_id = ?
				ORDER BY created_at DESC, report_id ASC
				LIMIT ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReportSummary,
			stationId,
			facilityId,
			limit
		);
	}

	@Override
	public FacilityReport saveReport(FacilityReport report) {
		if (databaseDialect == JdbcDatabaseDialect.POSTGRESQL) {
			return upsertReportWithPostgresql(report);
		}
		upsertReportWithH2(report);
		return loadReport(report.id())
			.orElseThrow(() -> new IllegalStateException("Saved facility report is missing: " + report.id()));
	}

	@Override
	public Optional<FacilityReport> saveReviewedReportIfStatus(
		FacilityReport report,
		FacilityReportStatus expectedStatus
	) {
		if (databaseDialect == JdbcDatabaseDialect.POSTGRESQL) {
			return updateReviewedReportIfStatusWithPostgresql(report, expectedStatus);
		}
		int anonymizedUpdatedCount = updateAnonymizedReportOperationalFields(report, expectedStatus);
		if (anonymizedUpdatedCount > 0) {
			return loadReport(report.id());
		}
		int updatedCount = jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET public_receipt_code = ?,
					user_id = ?,
					station_id = ?,
					facility_id = ?,
					report_type = ?,
					description = ?,
					photo_file_name = ?,
					photo_content_type = ?,
					photo_object_key = ?,
					photo_thumbnail_object_key = ?,
					photo_sha256 = ?,
					photo_size_bytes = ?,
					latitude = ?,
					longitude = ?,
					duplicate_of_report_id = ?,
					status = ?,
					reviewed_at = ?,
					reviewed_by = ?,
					client_submission_id = ?,
					receipt_token_hash = ?
				WHERE report_id = ?
					AND status = ?
					AND user_id <> ?
				""",
			report.publicReceiptCode(),
			report.userId(),
			report.stationId(),
			report.facilityId(),
			report.reportType().name(),
			report.description(),
			report.photoFileName(),
			report.photoContentType(),
			report.photoObjectKey(),
			report.photoThumbnailObjectKey(),
			report.photoSha256(),
			report.photoSizeBytes(),
			report.latitude(),
			report.longitude(),
			report.duplicateOfReportId(),
			report.status().name(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.clientSubmissionId(),
			report.receiptTokenHash(),
			report.id(),
			expectedStatus.name(),
			FacilityReport.ANONYMIZED_USER_ID
		);
		if (updatedCount == 0) {
			updatedCount = updateAnonymizedReportOperationalFields(report, expectedStatus);
		}
		if (updatedCount == 0) {
			return Optional.empty();
		}
		return loadReport(report.id());
	}

	private Optional<FacilityReport> updateReviewedReportIfStatusWithPostgresql(
		FacilityReport report,
		FacilityReportStatus expectedStatus
	) {
		return jdbcTemplate.query(
			POSTGRESQL_UPDATE_REVIEWED_REPORT_SQL,
			JdbcFacilityReportSqlSupport::mapFacilityReport,
			report.publicReceiptCode(),
			report.userId(),
			report.stationId(),
			report.facilityId(),
			report.reportType().name(),
			report.description(),
			report.photoFileName(),
			report.photoContentType(),
			report.photoObjectKey(),
			report.photoThumbnailObjectKey(),
			report.photoSha256(),
			report.photoSizeBytes(),
			report.latitude(),
			report.longitude(),
			report.duplicateOfReportId(),
			report.status().name(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.clientSubmissionId(),
			report.receiptTokenHash(),
			FacilityReport.ANONYMIZED_USER_ID,
			report.id(),
			expectedStatus.name()
		).stream().findFirst();
	}

	@Override
	public int anonymizeFacilityReportsByUserId(String userId) {
		return JdbcFacilityReportPrivacyPurger.anonymizeFacilityReportsByUserId(
			jdbcTemplate, deleteFacilityReportPhotoPort, userId);
	}

	@Override
	public int purgePersonalDataCreatedBefore(LocalDateTime cutoff) {
		return JdbcFacilityReportPrivacyPurger.purgePersonalDataCreatedBefore(
			jdbcTemplate, deleteFacilityReportPhotoPort, cutoff);
	}

	private void upsertReportWithH2(FacilityReport report) {
		if (updateAnonymizedReportOperationalFields(report) > 0) {
			return;
		}
		if (updateReportPreservingCreatedAt(report) == 0 && updateAnonymizedReportOperationalFields(report) == 0) {
			insertReport(report);
		}
	}

	private FacilityReport upsertReportWithPostgresql(FacilityReport report) {
		// 익명화 행의 개인정보 보호와 운영 필드 갱신·결과 조회를 단일 왕복으로 원자 처리한다.
		return Optional.ofNullable(jdbcTemplate.queryForObject(
			POSTGRESQL_UPSERT_REPORT_SQL,
			JdbcFacilityReportSqlSupport::mapFacilityReport,
			JdbcFacilityReportSqlSupport.appendRepeated(
				JdbcFacilityReportSqlSupport.reportParameters(report),
				FacilityReport.ANONYMIZED_USER_ID,
				POSTGRESQL_ANONYMIZED_GUARD_COLUMN_COUNT
			)
		)).orElseThrow(() -> new IllegalStateException("Saved facility report is missing"));
	}

	private int updateReportPreservingCreatedAt(FacilityReport report) {
		return jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET public_receipt_code = ?,
					user_id = ?,
					station_id = ?,
					facility_id = ?,
					report_type = ?,
					description = ?,
					photo_file_name = ?,
					photo_content_type = ?,
					photo_object_key = ?,
					photo_thumbnail_object_key = ?,
					photo_sha256 = ?,
					photo_size_bytes = ?,
					latitude = ?,
					longitude = ?,
					duplicate_of_report_id = ?,
					status = ?,
					reviewed_at = ?,
					reviewed_by = ?,
					client_submission_id = ?,
					receipt_token_hash = ?
				WHERE report_id = ?
					AND user_id <> ?
				""",
			report.publicReceiptCode(),
			report.userId(),
			report.stationId(),
			report.facilityId(),
			report.reportType().name(),
			report.description(),
			report.photoFileName(),
			report.photoContentType(),
			report.photoObjectKey(),
			report.photoThumbnailObjectKey(),
			report.photoSha256(),
			report.photoSizeBytes(),
			report.latitude(),
			report.longitude(),
			report.duplicateOfReportId(),
			report.status().name(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.clientSubmissionId(),
			report.receiptTokenHash(),
			report.id(),
			FacilityReport.ANONYMIZED_USER_ID
		);
	}

	private int updateAnonymizedReportOperationalFields(FacilityReport report) {
		return jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET duplicate_of_report_id = ?,
					status = ?,
					reviewed_at = ?,
					reviewed_by = ?
				WHERE report_id = ?
					AND user_id = ?
				""",
			report.duplicateOfReportId(),
			report.status().name(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.id(),
			FacilityReport.ANONYMIZED_USER_ID
		);
	}

	private int updateAnonymizedReportOperationalFields(
		FacilityReport report,
		FacilityReportStatus expectedStatus
	) {
		return jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET duplicate_of_report_id = ?,
					status = ?,
					reviewed_at = ?,
					reviewed_by = ?
				WHERE report_id = ?
					AND status = ?
					AND user_id = ?
				""",
			report.duplicateOfReportId(),
			report.status().name(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.id(),
			expectedStatus.name(),
			FacilityReport.ANONYMIZED_USER_ID
		);
	}

	private void insertReport(FacilityReport report) {
		jdbcTemplate.update(
			"""
				INSERT INTO facility_reports (
					report_id,
					public_receipt_code,
					user_id,
					station_id,
					facility_id,
					report_type,
					description,
					photo_file_name,
					photo_content_type,
					photo_object_key,
					photo_thumbnail_object_key,
					photo_sha256,
					photo_size_bytes,
					latitude,
					longitude,
					duplicate_of_report_id,
					status,
					created_at,
					reviewed_at,
					reviewed_by,
					client_submission_id,
					receipt_token_hash
				)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				""",
			JdbcFacilityReportSqlSupport.reportParameters(report)
		);
	}

	private PageResult<FacilityReportSummary> loadAllReportSummaries(FacilityReportPageRequest pageRequest) {
		List<FacilityReportSummary> summaries = jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_FACILITY_REPORT_SUMMARY + """
				ORDER BY created_at DESC, report_id ASC
				LIMIT ? OFFSET ?
				""",
			JdbcFacilityReportSqlSupport::mapFacilityReportSummary,
			pageRequest.limitForHasNext(),
			pageRequest.offset()
		);
		return JdbcFacilityReportSqlSupport.page(summaries, pageRequest);
	}
}
