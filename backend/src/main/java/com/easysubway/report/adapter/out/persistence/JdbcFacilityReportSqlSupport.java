package com.easysubway.report.adapter.out.persistence;

import com.easysubway.common.domain.PageResult;
import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.report.application.port.in.FacilityReportListQuery;
import com.easysubway.report.application.port.in.FacilityReportPageRequest;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportSummary;
import com.easysubway.report.domain.FacilityReportType;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

final class JdbcFacilityReportSqlSupport {

	static final String DELETED_DESCRIPTION = "사용자 데이터 삭제로 신고 내용이 삭제되었습니다.";
	static final String SELECT_FACILITY_REPORT = """
		SELECT report_id,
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
		FROM facility_reports
		""";
	static final String SELECT_FACILITY_REPORT_SUMMARY = """
		SELECT report_id,
			public_receipt_code,
			user_id,
			station_id,
			facility_id,
			report_type,
			description,
			CASE
				WHEN photo_file_name IS NOT NULL
					AND photo_content_type IS NOT NULL
					AND photo_object_key IS NOT NULL
				THEN TRUE
				ELSE FALSE
			END AS has_photo,
			latitude,
			longitude,
			duplicate_of_report_id,
			status,
			created_at,
			reviewed_at,
			reviewed_by
		FROM facility_reports
		""";
	static final String SELECT_PHOTO_OBJECTS = """
		SELECT report_id,
			created_at,
			photo_object_key,
			photo_thumbnail_object_key
		FROM facility_reports
		WHERE user_id = ?
			AND (photo_object_key IS NOT NULL OR photo_thumbnail_object_key IS NOT NULL)
		""";
	// 사진 첨부 판정: 파일명·MIME·오브젝트 키가 모두 있어야 첨부로 본다(요약 has_photo 표현식과 동일).
	private static final String HAS_PHOTO_PREDICATE =
		"(photo_file_name IS NOT NULL AND photo_content_type IS NOT NULL AND photo_object_key IS NOT NULL)";

	private JdbcFacilityReportSqlSupport() {
	}

	// 상태·키워드(신고 내용 부분일치)·역·유형·사진 유무·접수 기간을 동적 WHERE로 조립하고 바인딩 값을 args에 채운다.
	static String buildReportSearchWhere(FacilityReportListQuery query, List<Object> args) {
		List<String> clauses = new ArrayList<>();
		if (query.status() != null) {
			clauses.add("status = ?");
			args.add(query.status().name());
		}
		if (query.hasKeyword()) {
			// LIKE 메타문자(%,_,\)를 이스케이프해 부분일치를 리터럴로 맞춘다(InMemory .contains()와 시맨틱 일치).
			clauses.add("LOWER(description) LIKE ? ESCAPE '\\'");
			args.add("%" + escapeLike(query.keyword().toLowerCase(Locale.ROOT)) + "%");
		}
		if (query.hasStation()) {
			clauses.add("station_id = ?");
			args.add(query.stationId());
		}
		if (query.hasReportType()) {
			clauses.add("report_type = ?");
			args.add(query.reportType().name());
		}
		if (query.hasPhotoFilter()) {
			// 첨부 유무 필터: 참이면 첨부된 신고, 거짓이면 첨부 없는 신고만. 바인딩 값이 없는 리터럴 술어다.
			clauses.add(query.hasPhoto() ? HAS_PHOTO_PREDICATE : "NOT " + HAS_PHOTO_PREDICATE);
		}
		query.createdFromUtc().ifPresent(from -> {
			clauses.add("created_at >= ?");
			args.add(from);
		});
		query.createdBeforeUtc().ifPresent(before -> {
			clauses.add("created_at < ?");
			args.add(before);
		});
		if (clauses.isEmpty()) {
			return "";
		}
		return "WHERE " + String.join(" AND ", clauses);
	}

	private static String escapeLike(String value) {
		return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
	}

	static String processingTimeSummarySql(JdbcDatabaseDialect dialect) {
		return dialect == JdbcDatabaseDialect.H2
			? """
				SELECT COUNT(*) AS reviewed_count,
					COALESCE(SUM(CAST(DATEDIFF('MICROSECOND', created_at, reviewed_at) / 60000000 AS BIGINT)), 0) AS total_minutes
				FROM facility_reports
				WHERE reviewed_at IS NOT NULL
					AND reviewed_at >= created_at
				"""
			: """
				SELECT COUNT(*) AS reviewed_count,
					COALESCE(SUM(CAST(FLOOR(EXTRACT(EPOCH FROM (reviewed_at - created_at)) / 60.0) AS BIGINT)), 0) AS total_minutes
				FROM facility_reports
				WHERE reviewed_at IS NOT NULL
					AND reviewed_at >= created_at
				""";
	}

	static PageResult<FacilityReportSummary> page(
		List<FacilityReportSummary> summaries,
		FacilityReportPageRequest pageRequest
	) {
		boolean hasNext = summaries.size() > pageRequest.size();
		List<FacilityReportSummary> items = hasNext
			? summaries.subList(0, pageRequest.size())
			: summaries;
		return new PageResult<>(items, pageRequest.page(), pageRequest.size(), hasNext);
	}

	static Object[] reportParameters(FacilityReport report) {
		return new Object[] {
			report.id(),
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
			report.createdAt(),
			report.reviewedAt(),
			report.reviewedBy(),
			report.clientSubmissionId(),
			report.receiptTokenHash()
		};
	}

	static Object[] appendRepeated(Object[] parameters, Object value, int count) {
		Object[] appended = Arrays.copyOf(parameters, parameters.length + count);
		Arrays.fill(appended, parameters.length, appended.length, value);
		return appended;
	}

	static FacilityReportSummary mapFacilityReportSummary(ResultSet resultSet, int rowNumber) throws SQLException {
		return new FacilityReportSummary(
			resultSet.getString("report_id"),
			resultSet.getString("public_receipt_code"),
			resultSet.getString("user_id"),
			resultSet.getString("station_id"),
			resultSet.getString("facility_id"),
			FacilityReportType.valueOf(resultSet.getString("report_type")),
			resultSet.getString("description"),
			resultSet.getBoolean("has_photo"),
			resultSet.getBigDecimal("latitude"),
			resultSet.getBigDecimal("longitude"),
			resultSet.getString("duplicate_of_report_id"),
			FacilityReportStatus.valueOf(resultSet.getString("status")),
			resultSet.getObject("created_at", LocalDateTime.class),
			resultSet.getObject("reviewed_at", LocalDateTime.class),
			resultSet.getString("reviewed_by")
		);
	}

	static FacilityReport mapFacilityReport(ResultSet resultSet, int rowNumber) throws SQLException {
		return new FacilityReport(
			resultSet.getString("report_id"),
			resultSet.getString("public_receipt_code"),
			resultSet.getString("user_id"),
			resultSet.getString("station_id"),
			resultSet.getString("facility_id"),
			FacilityReportType.valueOf(resultSet.getString("report_type")),
			resultSet.getString("description"),
			resultSet.getString("photo_file_name"),
			resultSet.getString("photo_content_type"),
			resultSet.getString("photo_object_key"),
			resultSet.getString("photo_thumbnail_object_key"),
			resultSet.getString("photo_sha256"),
			photoSizeBytes(resultSet),
			resultSet.getBigDecimal("latitude"),
			resultSet.getBigDecimal("longitude"),
			resultSet.getString("duplicate_of_report_id"),
			FacilityReportStatus.valueOf(resultSet.getString("status")),
			resultSet.getObject("created_at", LocalDateTime.class),
			resultSet.getObject("reviewed_at", LocalDateTime.class),
			resultSet.getString("reviewed_by"),
			resultSet.getString("client_submission_id"),
			resultSet.getString("receipt_token_hash")
		);
	}

	private static Long photoSizeBytes(ResultSet resultSet) throws SQLException {
		Number sizeBytes = (Number) resultSet.getObject("photo_size_bytes");
		return sizeBytes == null ? null : sizeBytes.longValue();
	}
}
