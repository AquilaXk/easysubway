package com.easysubway.report.adapter.in.web;

import com.easysubway.common.web.pagination.EgovPaginationView;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.DatePresetLink;
import com.easysubway.report.application.port.in.FacilityReportListQuery;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportType;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.web.util.UriUtils;

final class FacilityReportAdminPageLinks {

	static final String LIST_PATH = "/admin/reports/page";

	private static final Set<String> ALLOWED_SAVED_VIEW_QUERY_KEYS = Set.of(
		"status", "keyword", "station", "type", "hasPhoto", "from", "to", "sort"
	);
	// 프로토콜 규격: HTML date 입력·관리자 필터 계약은 4자리 연도 YYYY-MM-DD만 허용한다(ISO_LOCAL_DATE의 부호·5자리 이상 연도 차단).
	private static final Pattern FOUR_DIGIT_ISO_LOCAL_DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");

	private FacilityReportAdminPageLinks() {
	}

	// 페이지네이션·필터 링크가 현재 검색 상태를 유지하도록 활성 파라미터를 함께 전달한다(널·기본값은 생략).
	static Map<String, Object> queryParams(FacilityReportListQuery query) {
		Map<String, Object> params = new LinkedHashMap<>();
		params.put("status", query.status());
		params.put("keyword", query.keyword());
		params.put("station", query.stationId());
		params.put("type", query.reportType());
		params.put("hasPhoto", query.hasPhoto());
		params.put("from", query.createdFrom());
		params.put("to", query.createdTo());
		if (query.sortField() != FacilityReportListQuery.SortField.CREATED_AT
			|| query.sortDirection() != FacilityReportListQuery.SortDirection.DESC) {
			params.put("sort", query.sortToken());
		}
		return params;
	}

	// 현재 필터·정렬을 인코딩된 질의 문자열로 만든다(page·size 제외). 저장된 뷰의 저장·적용에 쓴다.
	static String buildQueryString(FacilityReportListQuery query) {
		return EgovPaginationView.encodeQueryParams(queryParams(query));
	}

	static String savedViewApplyHref(String queryParams) {
		String sanitized = sanitizeSavedViewQueryParams(queryParams);
		return sanitized == null ? LIST_PATH : LIST_PATH + "?" + sanitized;
	}

	// 저장된 뷰 질의는 허용된 필터·정렬 키만 디코드·검증한 뒤 다시 인코딩한다.
	// 제어문자(CRLF·ISO 제어)·프래그먼트('#')·잘못된 퍼센트 인코딩·미허용/중복 키·형식 위반 값·역전 기간은
	// Fail-Closed로 거부하고, '{...}'·'+'·'&'·'='·'%'는 퍼센트 인코딩해 RedirectView 500과 400 잠금을 막는다.
	static String sanitizeSavedViewQueryParams(String rawQueryParams) {
		if (rawQueryParams == null || rawQueryParams.isBlank()
			|| rawQueryParams.indexOf('#') >= 0
			|| containsControlChar(rawQueryParams)) {
			return null;
		}
		Map<String, String> sanitized = new LinkedHashMap<>();
		LocalDate fromDate = null;
		LocalDate toDate = null;
		for (String segment : rawQueryParams.split("&", -1)) {
			int separator = segment.indexOf('=');
			if (separator <= 0) {
				return null;
			}
			String key = segment.substring(0, separator);
			if (!ALLOWED_SAVED_VIEW_QUERY_KEYS.contains(key)) {
				return null;
			}
			String decodedValue;
			try {
				decodedValue = UriUtils.decode(segment.substring(separator + 1), StandardCharsets.UTF_8);
			} catch (IllegalArgumentException exception) {
				return null;
			}
			if (decodedValue.isBlank()
				|| containsControlChar(decodedValue)
				|| !isValidSavedViewParamValue(key, decodedValue)
				|| sanitized.put(key, decodedValue) != null) {
				return null;
			}
			if ("from".equals(key)) {
				fromDate = LocalDate.parse(decodedValue);
			} else if ("to".equals(key)) {
				toDate = LocalDate.parse(decodedValue);
			}
		}
		if (fromDate != null && toDate != null && fromDate.isAfter(toDate)) {
			return null;
		}
		return EgovPaginationView.encodeQueryParams(sanitized);
	}

	static DatePresetLink datePreset(
		FacilityReportListQuery query,
		String label,
		LocalDate from,
		LocalDate to
	) {
		boolean active = from.equals(query.createdFrom()) && to.equals(query.createdTo());
		return new DatePresetLink(label, hrefWith(query, dateOverride(from, to)), active);
	}

	static String dateRangeLabel(LocalDate from, LocalDate to) {
		if (from != null && to != null) {
			return from.equals(to) ? from.toString() : from + " ~ " + to;
		}
		return from != null ? from + " ~" : "~ " + to;
	}

	// 현재 질의(상태·키워드·역·유형·사진·기간·정렬)를 유지하되 overrides로 특정 파라미터만 덮어쓴 목록 URL을 만든다.
	// override 값이 null이면 그 파라미터를 제거한다(예: 필터 칩의 개별 제거 링크). null·빈 값은 URL에서 생략한다.
	static String hrefWith(FacilityReportListQuery query, Map<String, Object> overrides) {
		Map<String, Object> params = queryParams(query);
		params.putAll(overrides);
		String encoded = EgovPaginationView.encodeQueryParams(params);
		return encoded.isEmpty() ? LIST_PATH : LIST_PATH + "?" + encoded;
	}

	static Map<String, Object> override(String key, Object value) {
		Map<String, Object> overrides = new HashMap<>();
		overrides.put(key, value);
		return overrides;
	}

	static Map<String, Object> dateOverride(LocalDate from, LocalDate to) {
		Map<String, Object> overrides = new HashMap<>();
		overrides.put("from", from);
		overrides.put("to", to);
		return overrides;
	}

	// 리다이렉트 쿼리 값은 URI 템플릿 변수로 바인딩해 encode().buildAndExpand()로 인코딩한다.
	// 리터럴 queryParam + encode().build()는 '+', '&', '=', '{...}'를 인코딩하지 않아
	// 공백 오해석·쿼리 주입·RedirectView 템플릿 확장 예외가 발생한다.
	static String redirectToReportList(FacilityReportListQuery query, EgovPaginationView pageView) {
		UriComponentsBuilder builder = UriComponentsBuilder.fromPath(LIST_PATH);
		Map<String, Object> variables = new LinkedHashMap<>();
		queryParams(query).forEach((key, value) -> {
			if (value != null && !value.toString().isBlank()) {
				builder.queryParam(key, "{" + key + "}");
				variables.put(key, value);
			}
		});
		builder.queryParam("page", "{page}");
		variables.put("page", pageView.page());
		builder.queryParam("size", "{size}");
		variables.put("size", pageView.size());
		return "redirect:" + builder.encode().buildAndExpand(variables).toUriString();
	}

	static String safeReportListReturnTo(String returnTo) {
		if (returnTo != null
			&& returnTo.startsWith(LIST_PATH)
			&& !returnTo.contains("://")
			&& !returnTo.contains("\n")
			&& !returnTo.contains("\r")
			&& !returnTo.contains("\\")
			&& !returnTo.contains("{")
			&& !returnTo.contains("}")) {
			return returnTo;
		}
		return LIST_PATH;
	}

	static String bulkReviewMessage(int total, int processed, int failed) {
		if (total == 0) {
			return "선택한 신고가 없습니다.";
		}
		if (failed == 0) {
			return "선택한 신고 %d건을 처리했습니다.".formatted(processed);
		}
		return "선택한 %d건 중 %d건 처리, %d건은 처리하지 못했습니다.".formatted(total, processed, failed);
	}

	static String coordinateLabel(BigDecimal latitude, BigDecimal longitude) {
		if (latitude == null || longitude == null) {
			return "위치 없음";
		}
		return "%s, %s".formatted(latitude.toPlainString(), longitude.toPlainString());
	}

	static boolean hasText(String value) {
		return value != null && !value.isBlank();
	}

	static String correctionOverrideHref(FacilityReport report) {
		if (!isFacilityStatusEvidence(report)) {
			return null;
		}
		return UriComponentsBuilder.fromPath("/admin/datapack/manual-overrides/page")
			.queryParam("id", "override-" + report.id())
			.queryParam("entityType", "FACILITY")
			.queryParam("entityId", report.facilityId())
			.queryParam("fieldName", "operational_status")
			.queryParam("reasonCode", "FIELD_REPORT")
			.queryParam("reason", "신고 검수 후 임시 override")
			.queryParam("evidenceUri", "/admin/reports/%s/page".formatted(report.id()))
			.queryParam("idempotencyKey", "override-" + report.id())
			.build()
			.encode()
			.toUriString();
	}

	private static boolean isFacilityStatusEvidence(FacilityReport report) {
		return switch (report.reportType()) {
			case BROKEN, ELEVATOR_UNAVAILABLE, UNDER_CONSTRUCTION, CLOSED, RECOVERED -> true;
			case ROUTE_BLOCKED, STAIRS_PRESENT, ETA_INACCURATE, TRANSFER_IMPOSSIBLE, LOCATION_WRONG, INFORMATION_WRONG -> false;
		};
	}

	private static boolean isValidSavedViewParamValue(String key, String value) {
		return switch (key) {
			case "status" -> parseEnumValue(FacilityReportStatus.class, value);
			case "type" -> parseEnumValue(FacilityReportType.class, value);
			case "hasPhoto" -> "true".equals(value) || "false".equals(value);
			case "from", "to" -> isIsoLocalDate(value);
			default -> true;
		};
	}

	private static <E extends Enum<E>> boolean parseEnumValue(Class<E> enumType, String value) {
		try {
			Enum.valueOf(enumType, value);
			return true;
		} catch (IllegalArgumentException exception) {
			return false;
		}
	}

	private static boolean isIsoLocalDate(String value) {
		if (!FOUR_DIGIT_ISO_LOCAL_DATE.matcher(value).matches()) {
			return false;
		}
		try {
			LocalDate.parse(value);
			return true;
		} catch (DateTimeParseException exception) {
			return false;
		}
	}

	private static boolean containsControlChar(String value) {
		for (int i = 0; i < value.length(); i++) {
			if (Character.isISOControl(value.charAt(i))) {
				return true;
			}
		}
		return false;
	}
}
