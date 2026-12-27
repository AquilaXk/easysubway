package com.easysubway.common.egov;

import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.Map;
import org.egovframe.rte.fdl.property.EgovPropertyService;
import org.egovframe.rte.fdl.string.EgovStringUtil;
import org.springframework.core.env.Environment;

/**
 * Immutable operational configuration resolved from eGovFrame 5.0.0 {@link EgovPropertyService}
 * with Spring {@link Environment} override precedence.
 *
 * <p>Environment overrides are checked in order: {@code easysubway.egov.<key>}, then {@code <key>},
 * and finally the eGovFrame property service default loaded from
 * {@code classpath*:egovframe/egov-operational-defaults.properties}.
 */
public final class EgovOperationalProperties {

	public static final String ENV_PREFIX = "easysubway.egov.";

	public static final String KEY_ADMIN_DEFAULT_PAGE_SIZE = "admin.defaultPageSize";
	public static final String KEY_ADMIN_MAX_PAGE_SIZE = "admin.maxPageSize";
	public static final String KEY_ADMIN_PAGE_NAVIGATION_WINDOW = "admin.pageNavigationWindow";
	public static final String KEY_EXCEL_MAX_EXPORT_ROWS = "excel.maxExportRows";
	public static final String KEY_RETENTION_BATCH_SIZE = "retention.batchSize";
	public static final String KEY_RETENTION_ERROR_EVENT_DAYS = "retention.errorEventDays";
	public static final String KEY_RETENTION_SEARCH_RECORD_DAYS = "retention.searchRecordDays";
	public static final String KEY_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS =
		"retention.facilityReportPersonalDataDays";
	public static final String KEY_COLLECTION_MAX_RETRY_ATTEMPTS = "collection.maxRetryAttempts";

	// Arbitrary operational defaults aligned with egov-operational-defaults.properties.
	public static final int DEFAULT_ADMIN_PAGE_SIZE = 20;
	public static final int DEFAULT_ADMIN_MAX_PAGE_SIZE = 100;
	public static final int DEFAULT_ADMIN_PAGE_NAVIGATION_WINDOW = 10;
	public static final int DEFAULT_EXCEL_MAX_EXPORT_ROWS = 10_000;
	public static final int DEFAULT_RETENTION_BATCH_SIZE = 500;
	public static final int DEFAULT_RETENTION_ERROR_EVENT_DAYS = 90;
	public static final int DEFAULT_RETENTION_SEARCH_RECORD_DAYS = 90;
	public static final int DEFAULT_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS = 365;
	public static final int DEFAULT_COLLECTION_MAX_RETRY_ATTEMPTS = 3;

	// Safety upper bounds preventing misconfigured operational properties from exhausting JVM/DB memory.
	private static final int HARD_MAX_PAGE_SIZE = 500;
	private static final int HARD_MAX_NAV_WINDOW = 20;
	private static final int HARD_MAX_EXCEL_ROWS = 50_000;
	private static final int HARD_MAX_RETENTION_BATCH_SIZE = 5_000;
	private static final int MIN_FACILITY_REPORT_RETENTION_DAYS = 8;
	private static final int MAX_FACILITY_REPORT_RETENTION_DAYS = 365;
	private static final int HARD_MAX_RETRY_ATTEMPTS = 10;

	private final int adminDefaultPageSize;
	private final int adminMaxPageSize;
	private final int adminPageNavigationWindow;
	private final int excelMaxExportRows;
	private final int retentionBatchSize;
	private final int retentionErrorEventDays;
	private final int retentionSearchRecordDays;
	private final int retentionFacilityReportPersonalDataDays;
	private final int collectionMaxRetryAttempts;
	private final Map<String, String> resolvedProperties;

	private EgovOperationalProperties(
		int adminDefaultPageSize,
		int adminMaxPageSize,
		int adminPageNavigationWindow,
		int excelMaxExportRows,
		int retentionBatchSize,
		int retentionErrorEventDays,
		int retentionSearchRecordDays,
		int retentionFacilityReportPersonalDataDays,
		int collectionMaxRetryAttempts,
		Map<String, String> resolvedProperties
	) {
		this.adminMaxPageSize = clamp(adminMaxPageSize, 1, HARD_MAX_PAGE_SIZE);
		this.adminDefaultPageSize = clamp(adminDefaultPageSize, 1, this.adminMaxPageSize);
		this.adminPageNavigationWindow = clamp(adminPageNavigationWindow, 1, HARD_MAX_NAV_WINDOW);
		this.excelMaxExportRows = clamp(excelMaxExportRows, 1, HARD_MAX_EXCEL_ROWS);
		this.retentionBatchSize = clamp(retentionBatchSize, 1, HARD_MAX_RETENTION_BATCH_SIZE);
		this.retentionErrorEventDays = Math.max(retentionErrorEventDays, 1);
		this.retentionSearchRecordDays = Math.max(retentionSearchRecordDays, 1);
		this.retentionFacilityReportPersonalDataDays = clamp(
			retentionFacilityReportPersonalDataDays,
			MIN_FACILITY_REPORT_RETENTION_DAYS,
			MAX_FACILITY_REPORT_RETENTION_DAYS
		);
		this.collectionMaxRetryAttempts = clamp(collectionMaxRetryAttempts, 1, HARD_MAX_RETRY_ATTEMPTS);
		this.resolvedProperties = Map.copyOf(resolvedProperties);
	}

	public static EgovOperationalProperties defaults() {
		Map<String, String> defaults = new LinkedHashMap<>();
		defaults.put(KEY_ADMIN_DEFAULT_PAGE_SIZE, Integer.toString(DEFAULT_ADMIN_PAGE_SIZE));
		defaults.put(KEY_ADMIN_MAX_PAGE_SIZE, Integer.toString(DEFAULT_ADMIN_MAX_PAGE_SIZE));
		defaults.put(KEY_ADMIN_PAGE_NAVIGATION_WINDOW, Integer.toString(DEFAULT_ADMIN_PAGE_NAVIGATION_WINDOW));
		defaults.put(KEY_EXCEL_MAX_EXPORT_ROWS, Integer.toString(DEFAULT_EXCEL_MAX_EXPORT_ROWS));
		defaults.put(KEY_RETENTION_BATCH_SIZE, Integer.toString(DEFAULT_RETENTION_BATCH_SIZE));
		defaults.put(KEY_RETENTION_ERROR_EVENT_DAYS, Integer.toString(DEFAULT_RETENTION_ERROR_EVENT_DAYS));
		defaults.put(KEY_RETENTION_SEARCH_RECORD_DAYS, Integer.toString(DEFAULT_RETENTION_SEARCH_RECORD_DAYS));
		defaults.put(
			KEY_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS,
			Integer.toString(DEFAULT_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS)
		);
		defaults.put(KEY_COLLECTION_MAX_RETRY_ATTEMPTS, Integer.toString(DEFAULT_COLLECTION_MAX_RETRY_ATTEMPTS));
		return new EgovOperationalProperties(
			DEFAULT_ADMIN_PAGE_SIZE,
			DEFAULT_ADMIN_MAX_PAGE_SIZE,
			DEFAULT_ADMIN_PAGE_NAVIGATION_WINDOW,
			DEFAULT_EXCEL_MAX_EXPORT_ROWS,
			DEFAULT_RETENTION_BATCH_SIZE,
			DEFAULT_RETENTION_ERROR_EVENT_DAYS,
			DEFAULT_RETENTION_SEARCH_RECORD_DAYS,
			DEFAULT_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS,
			DEFAULT_COLLECTION_MAX_RETRY_ATTEMPTS,
			defaults
		);
	}

	public static EgovOperationalProperties from(EgovPropertyService propertyService, Environment environment) {
		Map<String, String> snapshot = new LinkedHashMap<>();
		if (propertyService != null) {
			Iterator<?> keys = propertyService.getKeys();
			while (keys != null && keys.hasNext()) {
				Object rawKey = keys.next();
				if (rawKey instanceof String key) {
					String resolved = resolveString(key, propertyService, environment, null);
					if (resolved != null) {
						snapshot.put(key, resolved);
					}
				}
			}
		}
		int defaultPageSize = resolveInt(KEY_ADMIN_DEFAULT_PAGE_SIZE, propertyService, environment, DEFAULT_ADMIN_PAGE_SIZE);
		int maxPageSize = resolveInt(KEY_ADMIN_MAX_PAGE_SIZE, propertyService, environment, DEFAULT_ADMIN_MAX_PAGE_SIZE);
		int navWindow = resolveInt(
			KEY_ADMIN_PAGE_NAVIGATION_WINDOW,
			propertyService,
			environment,
			DEFAULT_ADMIN_PAGE_NAVIGATION_WINDOW
		);
		int maxExportRows = resolveInt(KEY_EXCEL_MAX_EXPORT_ROWS, propertyService, environment, DEFAULT_EXCEL_MAX_EXPORT_ROWS);
		int retentionBatchSize = resolveInt(KEY_RETENTION_BATCH_SIZE, propertyService, environment, DEFAULT_RETENTION_BATCH_SIZE);
		int errorEventDays = resolveInt(
			KEY_RETENTION_ERROR_EVENT_DAYS,
			propertyService,
			environment,
			DEFAULT_RETENTION_ERROR_EVENT_DAYS
		);
		int searchRecordDays = resolveInt(
			KEY_RETENTION_SEARCH_RECORD_DAYS,
			propertyService,
			environment,
			DEFAULT_RETENTION_SEARCH_RECORD_DAYS
		);
		int facilityReportDays = resolveInt(
			KEY_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS,
			propertyService,
			environment,
			DEFAULT_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS
		);
		int maxRetryAttempts = resolveInt(
			KEY_COLLECTION_MAX_RETRY_ATTEMPTS,
			propertyService,
			environment,
			DEFAULT_COLLECTION_MAX_RETRY_ATTEMPTS
		);

		snapshot.put(KEY_ADMIN_DEFAULT_PAGE_SIZE, Integer.toString(defaultPageSize));
		snapshot.put(KEY_ADMIN_MAX_PAGE_SIZE, Integer.toString(maxPageSize));
		snapshot.put(KEY_ADMIN_PAGE_NAVIGATION_WINDOW, Integer.toString(navWindow));
		snapshot.put(KEY_EXCEL_MAX_EXPORT_ROWS, Integer.toString(maxExportRows));
		snapshot.put(KEY_RETENTION_BATCH_SIZE, Integer.toString(retentionBatchSize));
		snapshot.put(KEY_RETENTION_ERROR_EVENT_DAYS, Integer.toString(errorEventDays));
		snapshot.put(KEY_RETENTION_SEARCH_RECORD_DAYS, Integer.toString(searchRecordDays));
		snapshot.put(KEY_RETENTION_FACILITY_REPORT_PERSONAL_DATA_DAYS, Integer.toString(facilityReportDays));
		snapshot.put(KEY_COLLECTION_MAX_RETRY_ATTEMPTS, Integer.toString(maxRetryAttempts));

		return new EgovOperationalProperties(
			defaultPageSize,
			maxPageSize,
			navWindow,
			maxExportRows,
			retentionBatchSize,
			errorEventDays,
			searchRecordDays,
			facilityReportDays,
			maxRetryAttempts,
			snapshot
		);
	}

	public int adminDefaultPageSize() {
		return adminDefaultPageSize;
	}

	public int adminMaxPageSize() {
		return adminMaxPageSize;
	}

	public int adminPageNavigationWindow() {
		return adminPageNavigationWindow;
	}

	public int excelMaxExportRows() {
		return excelMaxExportRows;
	}

	public int retentionBatchSize() {
		return retentionBatchSize;
	}

	public int retentionErrorEventDays() {
		return retentionErrorEventDays;
	}

	public int retentionSearchRecordDays() {
		return retentionSearchRecordDays;
	}

	public int retentionFacilityReportPersonalDataDays() {
		return retentionFacilityReportPersonalDataDays;
	}

	public int collectionMaxRetryAttempts() {
		return collectionMaxRetryAttempts;
	}

	public String getString(String key, String fallback) {
		if (EgovStringUtil.isEmptyTrimmed(key)) {
			return fallback;
		}
		return resolvedProperties.getOrDefault(key, fallback);
	}

	public int getInt(String key, int fallback) {
		String raw = getString(key, null);
		if (EgovStringUtil.isEmptyTrimmed(raw)) {
			return fallback;
		}
		try {
			return Integer.parseInt(raw.trim());
		} catch (NumberFormatException ignored) {
			return fallback;
		}
	}

	public Map<String, String> snapshot() {
		return resolvedProperties;
	}

	private static String resolveString(
		String key,
		EgovPropertyService propertyService,
		Environment environment,
		String fallback
	) {
		if (environment != null) {
			String prefixed = environment.getProperty(ENV_PREFIX + key);
			if (!EgovStringUtil.isEmptyTrimmed(prefixed)) {
				return prefixed.trim();
			}
			String direct = environment.getProperty(key);
			if (!EgovStringUtil.isEmptyTrimmed(direct)) {
				return direct.trim();
			}
		}
		if (propertyService != null) {
			String configured = propertyService.getString(key, null);
			if (!EgovStringUtil.isEmptyTrimmed(configured)) {
				return configured.trim();
			}
		}
		return fallback;
	}

	private static int resolveInt(
		String key,
		EgovPropertyService propertyService,
		Environment environment,
		int fallback
	) {
		String raw = resolveString(key, propertyService, environment, null);
		if (EgovStringUtil.isEmptyTrimmed(raw)) {
			return fallback;
		}
		try {
			return Integer.parseInt(raw.trim());
		} catch (NumberFormatException ignored) {
			return fallback;
		}
	}

	private static int clamp(int value, int min, int max) {
		return Math.min(Math.max(value, min), max);
	}
}
