package com.easysubway.report.adapter.out.persistence;

import com.easysubway.common.domain.PageResult;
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
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
@Profile("prod | staging | release | prod-like")
public class JdbcFacilityReportRepository implements
	LoadFacilityReportPort,
	SaveFacilityReportPort,
	AnonymizeUserFacilityReportPort,
	PurgeFacilityReportPersonalDataPort {

	private final JdbcTemplate jdbcTemplate;
	private final DatabaseDialect databaseDialect;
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
		this.databaseDialect = detectDatabaseDialect(jdbcTemplate);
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

	static String processingTimeSummarySql(DatabaseDialect dialect) {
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
		upsertReport(report);
		return loadReport(report.id())
			.orElseThrow(() -> new IllegalStateException("Saved facility report is missing: " + report.id()));
	}

	@Override
	public Optional<FacilityReport> saveReviewedReportIfStatus(
		FacilityReport report,
		FacilityReportStatus expectedStatus
	) {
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

	private void upsertReport(FacilityReport report) {
		if (updateAnonymizedReportOperationalFields(report) > 0) {
			return;
		}
		if (databaseDialect == DatabaseDialect.H2) {
			if (updateReportPreservingCreatedAt(report) == 0 && updateAnonymizedReportOperationalFields(report) == 0) {
				insertReport(report);
			}
			return;
		}
		upsertReportWithPostgresql(report);
	}

	private void upsertReportWithPostgresql(FacilityReport report) {
		// 확인 상태 갱신과 재저장을 같은 SQL 경로로 처리해 운영 저장소의 행 단위 일관성을 유지한다.
		int updatedCount = jdbcTemplate.update(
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
				ON CONFLICT (report_id) DO UPDATE
				SET public_receipt_code = EXCLUDED.public_receipt_code,
					user_id = EXCLUDED.user_id,
					station_id = EXCLUDED.station_id,
					facility_id = EXCLUDED.facility_id,
					report_type = EXCLUDED.report_type,
					description = EXCLUDED.description,
					photo_file_name = EXCLUDED.photo_file_name,
					photo_content_type = EXCLUDED.photo_content_type,
					photo_object_key = EXCLUDED.photo_object_key,
					photo_thumbnail_object_key = EXCLUDED.photo_thumbnail_object_key,
					photo_sha256 = EXCLUDED.photo_sha256,
					photo_size_bytes = EXCLUDED.photo_size_bytes,
					latitude = EXCLUDED.latitude,
					longitude = EXCLUDED.longitude,
					duplicate_of_report_id = EXCLUDED.duplicate_of_report_id,
					status = EXCLUDED.status,
					reviewed_at = EXCLUDED.reviewed_at,
					reviewed_by = EXCLUDED.reviewed_by,
					client_submission_id = EXCLUDED.client_submission_id,
					receipt_token_hash = EXCLUDED.receipt_token_hash
				WHERE facility_reports.user_id <> ?
				""",
			JdbcFacilityReportSqlSupport.append(JdbcFacilityReportSqlSupport.reportParameters(report), FacilityReport.ANONYMIZED_USER_ID)
		);
		if (updatedCount == 0) {
			updateAnonymizedReportOperationalFields(report);
		}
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

	private DatabaseDialect detectDatabaseDialect(JdbcTemplate jdbcTemplate) {
		DatabaseDialect dialect = jdbcTemplate.execute((ConnectionCallback<DatabaseDialect>) connection -> {
			String productName = connection.getMetaData().getDatabaseProductName();
			return "H2".equalsIgnoreCase(productName) ? DatabaseDialect.H2 : DatabaseDialect.POSTGRESQL;
		});
		return dialect == null ? DatabaseDialect.POSTGRESQL : dialect;
	}

	enum DatabaseDialect {
		POSTGRESQL,
		H2
	}
}
