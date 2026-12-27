package com.easysubway.report.adapter.out.persistence;

import com.easysubway.common.persistence.JdbcDatabaseDialect;
import com.easysubway.report.application.port.out.DeleteFacilityReportPhotoPort;
import com.easysubway.report.domain.FacilityReport;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDateTime;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;

final class JdbcFacilityReportPrivacyPurger {

	private static final Logger log = LoggerFactory.getLogger(JdbcFacilityReportPrivacyPurger.class);
	private static final int PHOTO_DELETION_RETRY_BATCH_SIZE = 100;
	// 휴리스틱 상수: 일배치 PII 정리 시 단일 트랜잭션 락 보유와 MVCC 팽창을 막는 배치 크기·상한.
	static final int PII_PURGE_BATCH_SIZE = 500;
	private static final int PII_PURGE_MAX_BATCHES = 100;

	private static final String PURGE_PII_SQL_PREFIX = """
		UPDATE facility_reports
		SET user_id = ?,
			description = ?,
			photo_file_name = NULL,
			photo_content_type = NULL,
			photo_sha256 = NULL,
			photo_size_bytes = NULL,
			latitude = NULL,
			longitude = NULL,
			client_submission_id = NULL,
			receipt_token_hash = NULL
		WHERE report_id IN (
			SELECT report_id
			FROM facility_reports
			WHERE created_at < ?
				AND (
					user_id <> ?
					OR description IS NULL
					OR description <> ?
					OR photo_file_name IS NOT NULL
					OR photo_content_type IS NOT NULL
					OR photo_sha256 IS NOT NULL
					OR photo_size_bytes IS NOT NULL
					OR latitude IS NOT NULL
					OR longitude IS NOT NULL
					OR client_submission_id IS NOT NULL
					OR receipt_token_hash IS NOT NULL
				)
			ORDER BY created_at ASC, report_id ASC
			LIMIT ?
		""";
	private static final String POSTGRESQL_PURGE_PII_SQL = PURGE_PII_SQL_PREFIX + "\tFOR UPDATE SKIP LOCKED\n)\n";
	private static final String H2_PURGE_PII_SQL = PURGE_PII_SQL_PREFIX + ")\n";

	private JdbcFacilityReportPrivacyPurger() {
	}

	static int anonymizeFacilityReportsByUserId(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		String userId
	) {
		List<AnonymizedPhotoObjects> targetPhotoObjects = loadPhotoObjectsByUserId(jdbcTemplate, userId);
		int anonymizedCount = jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET user_id = ?,
					description = ?,
					photo_file_name = NULL,
					photo_content_type = NULL,
					photo_sha256 = NULL,
					photo_size_bytes = NULL,
					latitude = NULL,
					longitude = NULL,
					client_submission_id = NULL,
					receipt_token_hash = NULL
				WHERE user_id = ?
				""",
			FacilityReport.ANONYMIZED_USER_ID,
			JdbcFacilityReportSqlSupport.DELETED_DESCRIPTION,
			userId
		);
		deleteUserRequestedPhotoObjects(jdbcTemplate, deleteFacilityReportPhotoPort, targetPhotoObjects);
		return anonymizedCount;
	}

	static int purgePersonalDataCreatedBefore(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		LocalDateTime cutoff
	) {
		return purgePersonalDataCreatedBefore(
			jdbcTemplate,
			deleteFacilityReportPhotoPort,
			cutoff,
			PII_PURGE_BATCH_SIZE,
			PII_PURGE_MAX_BATCHES
		);
	}

	static int purgePersonalDataCreatedBefore(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		LocalDateTime cutoff,
		int batchSize,
		int maxBatches
	) {
		int purgedCount = JdbcDatabaseDialect.deleteInBatchesForDialect(
			jdbcTemplate,
			POSTGRESQL_PURGE_PII_SQL,
			H2_PURGE_PII_SQL,
			batchSize,
			maxBatches,
			FacilityReport.ANONYMIZED_USER_ID,
			JdbcFacilityReportSqlSupport.DELETED_DESCRIPTION,
			cutoff,
			FacilityReport.ANONYMIZED_USER_ID,
			JdbcFacilityReportSqlSupport.DELETED_DESCRIPTION
		);
		deletePendingAnonymizedPhotoObjects(jdbcTemplate, deleteFacilityReportPhotoPort);
		return purgedCount;
	}

	private static void deleteUserRequestedPhotoObjects(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		List<AnonymizedPhotoObjects> targetPhotoObjects
	) {
		for (AnonymizedPhotoObjects objects : targetPhotoObjects) {
			deletePrimaryPhotoObject(jdbcTemplate, deleteFacilityReportPhotoPort, objects.reportId(), objects.primaryObjectKey());
			deleteThumbnailPhotoObject(jdbcTemplate, deleteFacilityReportPhotoPort, objects.reportId(), objects.thumbnailObjectKey());
		}
	}

	private static void deletePendingAnonymizedPhotoObjects(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort
	) {
		AnonymizedPhotoObjects cursor = null;
		while (true) {
			List<AnonymizedPhotoObjects> pendingObjects = loadPendingAnonymizedPhotoObjectsAfter(jdbcTemplate, cursor);
			if (pendingObjects.isEmpty()) {
				return;
			}
			deletePendingPhotoObjects(jdbcTemplate, deleteFacilityReportPhotoPort, pendingObjects);
			cursor = pendingObjects.get(pendingObjects.size() - 1);
			if (pendingObjects.size() < PHOTO_DELETION_RETRY_BATCH_SIZE) {
				return;
			}
		}
	}

	private static List<AnonymizedPhotoObjects> loadPendingAnonymizedPhotoObjectsAfter(
		JdbcTemplate jdbcTemplate,
		AnonymizedPhotoObjects cursor
	) {
		if (cursor == null) {
			return jdbcTemplate.query(
				JdbcFacilityReportSqlSupport.SELECT_PHOTO_OBJECTS + """
					ORDER BY created_at ASC, report_id ASC
					LIMIT ?
					""",
				JdbcFacilityReportPrivacyPurger::mapAnonymizedPhotoObjects,
				FacilityReport.ANONYMIZED_USER_ID,
				PHOTO_DELETION_RETRY_BATCH_SIZE
			);
		}
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_PHOTO_OBJECTS + """
				AND (created_at > ? OR (created_at = ? AND report_id > ?))
				ORDER BY created_at ASC, report_id ASC
				LIMIT ?
				""",
			JdbcFacilityReportPrivacyPurger::mapAnonymizedPhotoObjects,
			FacilityReport.ANONYMIZED_USER_ID,
			cursor.createdAt(),
			cursor.createdAt(),
			cursor.reportId(),
			PHOTO_DELETION_RETRY_BATCH_SIZE
		);
	}

	private static List<AnonymizedPhotoObjects> loadPhotoObjectsByUserId(JdbcTemplate jdbcTemplate, String userId) {
		return jdbcTemplate.query(
			JdbcFacilityReportSqlSupport.SELECT_PHOTO_OBJECTS + "ORDER BY created_at ASC, report_id ASC\n",
			JdbcFacilityReportPrivacyPurger::mapAnonymizedPhotoObjects,
			userId
		);
	}

	private static AnonymizedPhotoObjects mapAnonymizedPhotoObjects(ResultSet resultSet, int rowNumber)
		throws SQLException {
		return new AnonymizedPhotoObjects(
			resultSet.getString("report_id"),
			resultSet.getObject("created_at", LocalDateTime.class),
			resultSet.getString("photo_object_key"),
			resultSet.getString("photo_thumbnail_object_key")
		);
	}

	private static void deletePendingPhotoObjects(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		List<AnonymizedPhotoObjects> pendingObjects
	) {
		for (AnonymizedPhotoObjects objects : pendingObjects) {
			tryDeletePendingPhotoObject(
				() -> deletePrimaryPhotoObject(
					jdbcTemplate, deleteFacilityReportPhotoPort, objects.reportId(), objects.primaryObjectKey()),
				"primary"
			);
			tryDeletePendingPhotoObject(
				() -> deleteThumbnailPhotoObject(
					jdbcTemplate, deleteFacilityReportPhotoPort, objects.reportId(), objects.thumbnailObjectKey()),
				"thumbnail"
			);
		}
	}

	private static void tryDeletePendingPhotoObject(Runnable deletion, String kind) {
		try {
			deletion.run();
		} catch (RuntimeException exception) {
			log.warn(
				"Failed to delete anonymized facility report {} photo; it remains queued for retry",
				kind,
				exception
			);
		}
	}

	private static void deletePrimaryPhotoObject(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		String reportId,
		String objectKey
	) {
		if (objectKey == null || objectKey.isBlank()) {
			return;
		}
		deleteFacilityReportPhotoPort.deleteFacilityReportPhoto(objectKey);
		jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET photo_object_key = NULL
				WHERE report_id = ?
					AND user_id = ?
					AND photo_object_key = ?
				""",
			reportId,
			FacilityReport.ANONYMIZED_USER_ID,
			objectKey
		);
	}

	private static void deleteThumbnailPhotoObject(
		JdbcTemplate jdbcTemplate,
		DeleteFacilityReportPhotoPort deleteFacilityReportPhotoPort,
		String reportId,
		String objectKey
	) {
		if (objectKey == null || objectKey.isBlank()) {
			return;
		}
		deleteFacilityReportPhotoPort.deleteFacilityReportPhoto(objectKey);
		jdbcTemplate.update(
			"""
				UPDATE facility_reports
				SET photo_thumbnail_object_key = NULL
				WHERE report_id = ?
					AND user_id = ?
					AND photo_thumbnail_object_key = ?
				""",
			reportId,
			FacilityReport.ANONYMIZED_USER_ID,
			objectKey
		);
	}

	private record AnonymizedPhotoObjects(
		String reportId,
		LocalDateTime createdAt,
		String primaryObjectKey,
		String thumbnailObjectKey
	) {
	}
}
