package com.easysubway.report.adapter.in.web;

import com.easysubway.admin.savedview.application.port.in.AdminSavedViewUseCase;
import com.easysubway.admin.web.AdminMasterLabelResolver;
import com.easysubway.common.domain.PageResult;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.common.web.WebMessageResolver;
import com.easysubway.common.web.pagination.EgovPaginationView;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.DatePresetLink;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.FacilityReportDetailPageView;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.FacilityReportListPageRow;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.FacilityReportReviewAuditPageRow;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.FilterChip;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.FilterSelectOption;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.ReportProcessingTimeView;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.ReportSurgeAlertView;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.ReviewAction;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.ReviewReportForm;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.SavedViewLink;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.SortHeaderLink;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.StatusFilterLink;
import com.easysubway.report.adapter.in.web.FacilityReportAdminPageController.StatusOption;
import com.easysubway.report.application.port.in.FacilityReportListQuery;
import com.easysubway.report.application.port.in.FacilityReportUseCase;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportReviewDecision;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportSummary;
import com.easysubway.report.domain.FacilityReportType;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.springframework.security.core.Authentication;
import org.springframework.ui.Model;

final class FacilityReportAdminPageModelAssembler {

	static final String REPORTS_PROGRAM_ID = "a-reports";
	private static final long REPORT_SURGE_LOOKBACK_HOURS = 24;
	// 사진 endpoint의 @PreAuthorize('admin.report.photo.read')와 같은 권한. 목록 썸네일 노출 게이팅에 쓴다.
	private static final String REPORT_PHOTO_READ_AUTHORITY = "admin.report.photo.read";

	private final FacilityReportUseCase facilityReportUseCase;
	private final WebMessageResolver messages;
	private final AdminMasterLabelResolver labelResolver;
	private final AdminSavedViewUseCase savedViewUseCase;
	private final Clock clock;

	FacilityReportAdminPageModelAssembler(
		FacilityReportUseCase facilityReportUseCase,
		WebMessageResolver messages,
		AdminMasterLabelResolver labelResolver,
		AdminSavedViewUseCase savedViewUseCase,
		Clock clock
	) {
		this.facilityReportUseCase = facilityReportUseCase;
		this.messages = messages;
		this.labelResolver = labelResolver;
		this.savedViewUseCase = savedViewUseCase;
		this.clock = clock;
	}

	static FacilityReportListQuery clampQuery(FacilityReportListQuery query, EgovPaginationView pageView) {
		return new FacilityReportListQuery(
			query.status(),
			query.keyword(),
			query.stationId(),
			query.reportType(),
			query.hasPhoto(),
			query.createdFrom(),
			query.createdTo(),
			query.sortField(),
			query.sortDirection(),
			pageView.page(),
			pageView.size()
		);
	}

	// reportResults fragment에 담기는 속성만 채운다(검색·필터 툴바·표·페이지네이션·저장된 뷰).
	void addReportResultsAttributes(
		FacilityReportListQuery query,
		EgovPaginationView pageView,
		Authentication authentication,
		Model model
	) {
		PageResult<FacilityReportSummary> reportPage = facilityReportUseCase.searchReportSummaries(query);
		List<FacilityReportSummary> items = reportPage.items();
		// 원시 ID 단독 노출 금지(#1737): 페이지의 역·시설 ID를 모아 한 번에 "이름(코드)"로 해석한다.
		Map<String, String> stationLabels = labelResolver.stationLabels(
			items.stream().map(FacilityReportSummary::stationId).toList());
		Map<String, String> facilityLabels = labelResolver.facilityLabels(
			items.stream().map(FacilityReportSummary::facilityId).toList());
		LocalDateTime now = LocalDateTime.now(clock);
		List<FacilityReportListPageRow> reports = items.stream()
			.map(report -> FacilityReportListPageRow.from(report, messages, stationLabels, facilityLabels, now))
			.toList();

		Map<String, Object> activeQueryParams = FacilityReportAdminPageLinks.queryParams(query);
		List<StatusOption> statusOptions = statusOptions();

		model.addAttribute("reports", reports);
		model.addAttribute("page", pageView);
		// 사진 열람 권한(REPORT_PHOTO_READ·V15)이 있는 계정에만 썸네일을 노출한다. 권한이 없으면
		// 썸네일 endpoint 자체가 403이므로 깨진 이미지를 막고 '있음' 텍스트만 보여준다.
		model.addAttribute("canReadPhoto", hasReportPhotoReadAuthority(authentication));
		model.addAttribute("paginationLinks", pageView.links(FacilityReportAdminPageLinks.LIST_PATH, activeQueryParams));
		model.addAttribute("selectedStatus", query.status());
		model.addAttribute("statusOptions", statusOptions);
		model.addAttribute("searchKeyword", query.keyword());
		model.addAttribute("selectedStation", query.stationId());
		model.addAttribute("selectedType", query.reportType());
		model.addAttribute("selectedHasPhoto", query.hasPhoto());
		model.addAttribute("createdFrom", query.createdFrom());
		model.addAttribute("createdTo", query.createdTo());
		model.addAttribute("reportQuery", query);
		// 기본 정렬(최신순)일 때는 URL을 깨끗이 두기 위해 sort 파라미터를 생략한다.
		model.addAttribute("sortParam", activeQueryParams.get("sort"));

		// 링크는 컨트롤러에서 조립한다: Thymeleaf @{...(p=${null})}은 null도 빈 파라미터로 렌더해 URL을 오염시킨다.
		model.addAttribute("allFilter", new StatusFilterLink(
			"전체",
			FacilityReportAdminPageLinks.hrefWith(query, FacilityReportAdminPageLinks.override("status", null)),
			query.status() == null
		));
		model.addAttribute("statusFilters", statusOptions.stream()
			.map(option -> new StatusFilterLink(
				option.label(),
				FacilityReportAdminPageLinks.hrefWith(
					query, FacilityReportAdminPageLinks.override("status", option.value())),
				query.status() == option.value()))
			.toList());
		// 일괄 처리·저장된 뷰 변경 후 현재 필터·정렬 컨텍스트로 되돌아갈 returnTo.
		model.addAttribute("currentListHref", FacilityReportAdminPageLinks.hrefWith(query, Map.of()));
		model.addAttribute("statusSort", new SortHeaderLink(
			FacilityReportAdminPageLinks.hrefWith(
				query, FacilityReportAdminPageLinks.override("sort", query.nextSortFor("status"))),
			query.ariaSortFor("status")));
		model.addAttribute("createdSort", new SortHeaderLink(
			FacilityReportAdminPageLinks.hrefWith(
				query, FacilityReportAdminPageLinks.override("sort", query.nextSortFor("created_at"))),
			query.ariaSortFor("created_at")));

		// 유형 필터(툴바 select): 전체 유형 + 신고 유형별. no-JS는 select 변경 후 검색 버튼, JS는 change 즉시.
		model.addAttribute("typeFilters", typeFilterOptions(query));
		// 사진 유무 필터(툴바 select): 전체 / 사진 있음 / 사진 없음.
		model.addAttribute("photoFilters", photoFilterOptions(query));

		// 기간 프리셋(오늘·최근 7일·최근 30일·전체 기간). 접수일 기준.
		// 접수일 필터는 한국 날짜 하루를 UTC 범위로 바꿔 저장된 UTC 접수 시각과 비교하므로 "오늘"도 한국 날짜다.
		LocalDate today = BusinessTime.today(clock);
		LocalDate createdFromDate = query.createdFrom();
		LocalDate createdToDate = query.createdTo();
		model.addAttribute("datePresets", List.of(
			FacilityReportAdminPageLinks.datePreset(query, "오늘", today, today),
			FacilityReportAdminPageLinks.datePreset(query, "최근 7일", today.minusDays(6), today),
			FacilityReportAdminPageLinks.datePreset(query, "최근 30일", today.minusDays(29), today),
			new DatePresetLink(
				"전체 기간",
				FacilityReportAdminPageLinks.hrefWith(query, FacilityReportAdminPageLinks.dateOverride(null, null)),
				createdFromDate == null && createdToDate == null)
		));

		// 활성 필터 칩(개별 제거). 상태·유형·사진은 상단 필터·툴바로 표현하므로 칩은 키워드·역·기간만 담는다.
		List<FilterChip> chips = new ArrayList<>();
		if (query.hasKeyword()) {
			chips.add(new FilterChip(
				"검색: " + query.keyword(),
				FacilityReportAdminPageLinks.hrefWith(query, FacilityReportAdminPageLinks.override("keyword", null))));
		}
		if (query.hasStation()) {
			String stationLabel = stationLabels.getOrDefault(query.stationId(), query.stationId());
			chips.add(new FilterChip(
				"역: " + stationLabel,
				FacilityReportAdminPageLinks.hrefWith(query, FacilityReportAdminPageLinks.override("station", null))));
		}
		if (createdFromDate != null || createdToDate != null) {
			chips.add(new FilterChip(
				"기간: " + FacilityReportAdminPageLinks.dateRangeLabel(createdFromDate, createdToDate),
				FacilityReportAdminPageLinks.hrefWith(query, FacilityReportAdminPageLinks.dateOverride(null, null))));
		}
		model.addAttribute("filterChips", chips);

		// 저장된 뷰(#1737): 계정별 목록 + 현재 검색을 저장할 질의 문자열. 목록 진입 시 적용/기본/삭제 링크.
		String loginId = authentication == null ? null : authentication.getName();
		model.addAttribute("currentQueryString", FacilityReportAdminPageLinks.buildQueryString(query));
		model.addAttribute("savedViews", savedViewUseCase.listViews(loginId, REPORTS_PROGRAM_ID).stream()
			.map(view -> new SavedViewLink(
				view.name(),
				FacilityReportAdminPageLinks.savedViewApplyHref(view.queryParams()),
				view.viewId(),
				view.isDefault()))
			.toList());
	}

	// 급증 경고·처리 시간 카드는 fragment 밖 풀페이지 전용이라 부분 응답에서는 조회하지 않는다.
	void addReportSummaryAttributes(Model model) {
		LocalDateTime surgeCutoff = LocalDateTime.now(clock).minusHours(REPORT_SURGE_LOOKBACK_HOURS);
		model.addAttribute("reportSurgeAlert", ReportSurgeAlertView.from(
			facilityReportUseCase.countReportsCreatedSince(surgeCutoff)
		));
		model.addAttribute("processingTime", ReportProcessingTimeView.from(
			facilityReportUseCase.summarizeReportProcessingTime()
		));
	}

	void populateReportDetailModel(
		String reportId,
		Model model,
		ReviewReportForm submittedForm,
		Authentication authentication
	) {
		FacilityReport report = facilityReportUseCase.getReport(reportId);
		model.addAttribute("report", FacilityReportDetailPageView.from(report, messages));
		// 원시 ID 단독 노출 금지(#1740): 역·시설을 "이름(코드)"로 해석한다. 같은 시설 신고 행에도 재사용한다.
		Map<String, String> stationLabels = labelResolver.stationLabels(List.of(report.stationId()));
		Map<String, String> facilityLabels = labelResolver.facilityLabels(List.of(report.facilityId()));
		model.addAttribute("stationLabel", stationLabels.getOrDefault(report.stationId(), report.stationId()));
		model.addAttribute("facilityLabel", facilityLabels.getOrDefault(report.facilityId(), report.facilityId()));
		model.addAttribute("canReadPhoto", hasReportPhotoReadAuthority(authentication));
		// 같은 시설 신고 목록(#1740): 현재 신고는 제외하고 최신순으로 보여준다. 판정 전 반복 신고 맥락을 준다.
		// #1163 중복 병합 기능과 독립적인 읽기 전용 목록이라 회귀 위험이 없다.
		LocalDateTime now = LocalDateTime.now(clock);
		List<FacilityReportListPageRow> sameFacilityReports = facilityReportUseCase
			.listReportsForFacility(report.stationId(), report.facilityId())
			.stream()
			.filter(summary -> !summary.id().equals(reportId))
			.map(summary -> FacilityReportListPageRow.from(summary, messages, stationLabels, facilityLabels, now))
			.toList();
		model.addAttribute("sameFacilityReports", sameFacilityReports);
		model.addAttribute(
			"reviewAudits",
			facilityReportUseCase.listReviewAudits(reportId)
				.stream()
				.map(audit -> FacilityReportReviewAuditPageRow.from(audit, messages))
				.toList()
		);
		model.addAttribute("reviewActions", reviewActions());
		model.addAttribute("reviewForm", submittedForm == null ? new ReviewReportForm(null, "") : submittedForm);
	}

	private List<FilterSelectOption> typeFilterOptions(FacilityReportListQuery query) {
		List<FilterSelectOption> options = new ArrayList<>();
		options.add(new FilterSelectOption("", "전체 유형", query.reportType() == null));
		for (FacilityReportType type : FacilityReportType.values()) {
			options.add(new FilterSelectOption(
				type.name(),
				messages.enumLabel("admin.report.type", type),
				query.reportType() == type));
		}
		return options;
	}

	private static List<FilterSelectOption> photoFilterOptions(FacilityReportListQuery query) {
		Boolean hasPhoto = query.hasPhoto();
		return List.of(
			new FilterSelectOption("", "사진 전체", hasPhoto == null),
			new FilterSelectOption("true", "사진 있음", Boolean.TRUE.equals(hasPhoto)),
			new FilterSelectOption("false", "사진 없음", Boolean.FALSE.equals(hasPhoto))
		);
	}

	private List<ReviewAction> reviewActions() {
		return List.of(
			new ReviewAction(
				FacilityReportReviewDecision.ACCEPT,
				messages.enumLabel("admin.report.review-decision", FacilityReportReviewDecision.ACCEPT)
			),
			new ReviewAction(
				FacilityReportReviewDecision.REJECT,
				messages.enumLabel("admin.report.review-decision", FacilityReportReviewDecision.REJECT)
			),
			new ReviewAction(
				FacilityReportReviewDecision.MARK_DUPLICATE,
				messages.enumLabel("admin.report.review-decision", FacilityReportReviewDecision.MARK_DUPLICATE)
			)
		);
	}

	private List<StatusOption> statusOptions() {
		return Arrays.stream(FacilityReportStatus.values())
			.map(status -> new StatusOption(status, messages.enumLabel("admin.report.status", status)))
			.toList();
	}

	private static boolean hasReportPhotoReadAuthority(Authentication authentication) {
		return authentication != null && authentication.getAuthorities().stream()
			.anyMatch(authority -> REPORT_PHOTO_READ_AUTHORITY.equals(authority.getAuthority()));
	}
}
