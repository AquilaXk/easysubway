package com.easysubway.report.application.service;

import com.easysubway.notification.application.port.in.FacilityStatusAlertUseCase;
import com.easysubway.notification.application.port.in.ReportStatusAlertUseCase;
import com.easysubway.transit.application.port.out.FacilityOperationalStatusStore;
import com.easysubway.report.application.port.out.LoadFacilityReportPhotoPort;
import com.easysubway.report.application.port.out.LoadFacilityReportPort;
import com.easysubway.report.application.port.out.LoadFacilityReportReviewAuditPort;
import com.easysubway.report.application.port.out.SaveFacilityReportPort;
import com.easysubway.report.application.port.out.SaveFacilityReportReviewAuditPort;
import com.easysubway.report.application.port.out.StoreFacilityReportPhotoPort;
import com.easysubway.report.application.port.out.StoreFacilityReportPhotoPort.StoredFacilityReportPhoto;
import com.easysubway.transit.application.port.out.LoadTransitMasterPort;
import com.easysubway.transit.application.port.out.SaveAccessibilityFacilityStatusPort;
import java.time.Clock;
import java.util.List;
import java.util.Optional;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.env.Environment;

public final class FacilityReportTestFactory {

	private static final String LOCAL_DEV_PEPPER = "local-dev-report-receipt-pepper";

	private FacilityReportTestFactory() {
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			command -> { },
			command -> { },
			audit -> audit,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			command -> { },
			audit -> audit,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			Clock.systemUTC(),
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			command -> { },
			audit -> audit,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		FacilityOperationalStatusStore facilityOperationalStatusStore,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			facilityOperationalStatusStore,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			command -> { },
			audit -> audit,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			audit -> audit,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			reportId -> List.of(),
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			defaultPhotoStoragePort(),
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		Clock clock
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			defaultUploadedPhotoLoader(),
			clock,
			LOCAL_DEV_PEPPER
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		Clock clock,
		String receiptTokenPepper
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			defaultUploadedPhotoLoader(),
			clock,
			receiptTokenPepper
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		Clock clock,
		String receiptTokenPepper
	) {
		return create(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			loadFacilityReportPhotoPort,
			clock,
			receiptTokenPepper
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		String receiptTokenPepper,
		Environment environment
	) {
		return new FacilityReportService(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			null,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			loadFacilityReportPhotoPort,
			Clock.systemUTC(),
			receiptTokenPepper,
			environment
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		String receiptTokenPepper,
		Environment environment,
		ObjectProvider<FacilityOperationalStatusStore> provider
	) {
		return new FacilityReportService(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			loadFacilityReportPhotoPort,
			receiptTokenPepper,
			environment,
			provider
		);
	}

	public static FacilityReportService create(
		LoadTransitMasterPort loadTransitMasterPort,
		SaveAccessibilityFacilityStatusPort saveAccessibilityFacilityStatusPort,
		FacilityOperationalStatusStore facilityOperationalStatusStore,
		LoadFacilityReportPort loadFacilityReportPort,
		SaveFacilityReportPort saveFacilityReportPort,
		StoreFacilityReportPhotoPort storeFacilityReportPhotoPort,
		FacilityStatusAlertUseCase facilityStatusAlertUseCase,
		ReportStatusAlertUseCase reportStatusAlertUseCase,
		SaveFacilityReportReviewAuditPort saveFacilityReportReviewAuditPort,
		LoadFacilityReportReviewAuditPort loadFacilityReportReviewAuditPort,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		Clock clock,
		String receiptTokenPepper
	) {
		return new FacilityReportService(
			loadTransitMasterPort,
			saveAccessibilityFacilityStatusPort,
			facilityOperationalStatusStore,
			loadFacilityReportPort,
			saveFacilityReportPort,
			storeFacilityReportPhotoPort,
			facilityStatusAlertUseCase,
			reportStatusAlertUseCase,
			saveFacilityReportReviewAuditPort,
			loadFacilityReportReviewAuditPort,
			loadFacilityReportPhotoPort,
			clock,
			receiptTokenPepper,
			null
		);
	}

	private static StoreFacilityReportPhotoPort defaultPhotoStoragePort() {
		return command -> new StoredFacilityReportPhoto(
			"facility-reports/%s/%s".formatted(command.reportId(), command.sha256()),
			"facility-reports/%s/%s-thumbnail".formatted(command.reportId(), command.sha256())
		);
	}

	private static LoadFacilityReportPhotoPort defaultUploadedPhotoLoader() {
		return objectKey -> Optional.empty();
	}
}
