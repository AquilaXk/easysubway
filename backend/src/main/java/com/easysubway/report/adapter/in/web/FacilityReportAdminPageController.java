package com.easysubway.report.adapter.in.web;

import com.easysubway.admin.audit.application.service.AdminAuditWriter;
import com.easysubway.admin.savedview.application.port.in.AdminSavedViewUseCase;
import com.easysubway.admin.savedview.domain.AdminSavedView;
import com.easysubway.admin.web.AdminFormErrorView;
import com.easysubway.admin.web.AdminMasterLabelResolver;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.common.web.WebMessageResolver;
import com.easysubway.common.web.pagination.EgovPaginationView;
import com.easysubway.report.application.port.in.FacilityReportListQuery;
import com.easysubway.report.application.port.in.FacilityReportUseCase;
import com.easysubway.report.application.port.in.ReviewFacilityReportCommand;
import com.easysubway.report.application.port.out.LoadFacilityReportPhotoPort;
import com.easysubway.report.domain.FacilityReport;
import com.easysubway.report.domain.FacilityReportReviewAudit;
import com.easysubway.report.domain.FacilityReportReviewDecision;
import com.easysubway.report.domain.FacilityReportStatus;
import com.easysubway.report.domain.FacilityReportSummary;
import com.easysubway.report.domain.FacilityReportType;
import com.easysubway.report.domain.ReportProcessingTimeSummary;
import com.easysubway.report.domain.ReportSlaBadge;
import com.easysubway.transit.domain.MasterDataWriteNotAllowedException;
import io.github.wimdeblauwe.htmx.spring.boot.mvc.HxRequest;
import io.github.wimdeblauwe.htmx.spring.boot.mvc.HxTrigger;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import java.security.Principal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.validation.BindingResult;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.servlet.mvc.support.RedirectAttributes;
import org.springframework.web.util.UriComponentsBuilder;

@Controller
class FacilityReportAdminPageController {

	private static final int REPORT_SURGE_ALERT_THRESHOLD = 10;

	private final FacilityReportUseCase facilityReportUseCase;
	private final LoadFacilityReportPhotoPort loadFacilityReportPhotoPort;
	private final AdminAuditWriter auditWriter;
	private final AdminSavedViewUseCase savedViewUseCase;
	private final FacilityReportAdminPageModelAssembler modelAssembler;

	@Autowired
	FacilityReportAdminPageController(
		FacilityReportUseCase facilityReportUseCase,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		WebMessageResolver messages,
		AdminAuditWriter auditWriter,
		AdminMasterLabelResolver labelResolver,
		AdminSavedViewUseCase savedViewUseCase,
		ObjectProvider<Clock> clockProvider
	) {
		this(
			facilityReportUseCase,
			loadFacilityReportPhotoPort,
			messages,
			auditWriter,
			labelResolver,
			savedViewUseCase,
			clockProvider.getIfAvailable(Clock::systemUTC)
		);
	}

	FacilityReportAdminPageController(FacilityReportUseCase facilityReportUseCase, Clock clock) {
		this(facilityReportUseCase, objectKey -> java.util.Optional.empty(), WebMessageResolver.defaultMessages(), clock);
	}

	FacilityReportAdminPageController(
		FacilityReportUseCase facilityReportUseCase,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		WebMessageResolver messages,
		Clock clock
	) {
		this(
			facilityReportUseCase,
			loadFacilityReportPhotoPort,
			messages,
			AdminAuditWriter.noop(),
			AdminMasterLabelResolver.empty(),
			AdminSavedViewUseCase.readOnlyEmpty(),
			clock
		);
	}

	FacilityReportAdminPageController(
		FacilityReportUseCase facilityReportUseCase,
		LoadFacilityReportPhotoPort loadFacilityReportPhotoPort,
		WebMessageResolver messages,
		AdminAuditWriter auditWriter,
		AdminMasterLabelResolver labelResolver,
		AdminSavedViewUseCase savedViewUseCase,
		Clock clock
	) {
		this.facilityReportUseCase = facilityReportUseCase;
		this.loadFacilityReportPhotoPort = loadFacilityReportPhotoPort;
		this.auditWriter = auditWriter;
		this.savedViewUseCase = savedViewUseCase;
		this.modelAssembler = new FacilityReportAdminPageModelAssembler(
			facilityReportUseCase,
			messages,
			labelResolver,
			savedViewUseCase,
			clock
		);
	}

	@GetMapping("/admin/reports/page")
	String reportListPage(
		@RequestParam(required = false) FacilityReportStatus status,
		@RequestParam(required = false) String keyword,
		@RequestParam(required = false) String station,
		@RequestParam(required = false) FacilityReportType type,
		@RequestParam(required = false) Boolean hasPhoto,
		@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
		@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
		@RequestParam(required = false) String sort,
		@RequestParam(required = false) Integer page,
		@RequestParam(required = false) Integer size,
		Authentication authentication,
		Model model
	) {
		// 기본 저장 뷰 자동 적용: 필터 없이 목록에 진입하면 사용자의 기본 뷰 질의로 리다이렉트한다.
		String defaultViewUrl = defaultViewRedirect(
			status, keyword, station, type, hasPhoto, from, to, sort, page, size, authentication);
		if (defaultViewUrl != null) {
			return "redirect:" + defaultViewUrl;
		}
		FacilityReportListQuery query = FacilityReportListQuery.of(
			status, keyword, station, type, hasPhoto, from, to, sort, page, size);
		EgovPaginationView pageView = reportListPageView(query);
		if (pageView.page() != query.page() || pageView.size() != query.size()) {
			return FacilityReportAdminPageLinks.redirectToReportList(query, pageView);
		}
		modelAssembler.addReportResultsAttributes(query, pageView, authentication, model);
		modelAssembler.addReportSummaryAttributes(model);
		return "admin/reports/list";
	}

	// 파라미터 없는 fresh 진입 + 기본 뷰(비어있지 않은 질의) 존재 시 그 질의 URL을 반환한다.
	// 리다이렉트 후에는 파라미터가 붙어 fresh가 아니므로 재리다이렉트 루프가 없다.
	private String defaultViewRedirect(
		FacilityReportStatus status,
		String keyword,
		String station,
		FacilityReportType type,
		Boolean hasPhoto,
		LocalDate from,
		LocalDate to,
		String sort,
		Integer page,
		Integer size,
		Authentication authentication
	) {
		boolean freshEntry = status == null && keyword == null && station == null && type == null
			&& hasPhoto == null && from == null && to == null
			&& sort == null && page == null && size == null;
		if (!freshEntry || authentication == null) {
			return null;
		}
		return savedViewUseCase
			.findDefaultView(authentication.getName(), FacilityReportAdminPageModelAssembler.REPORTS_PROGRAM_ID)
			.map(AdminSavedView::queryParams)
			.map(FacilityReportAdminPageLinks::sanitizeSavedViewQueryParams)
			.map(queryParams -> FacilityReportAdminPageLinks.LIST_PATH + "?" + queryParams)
			.orElse(null);
	}

	// 진화형 향상 파일럿(#1736): 같은 URL·같은 모델을 htmx 부분 응답으로 반환한다.
	// HX-Request 헤더가 있으면 검색·필터 툴바·표·페이지네이션만 담은 reportResults fragment만 렌더한다.
	// 부분 응답은 전체 새로고침 리다이렉트 대신 클램프된 페이지로 즉시 렌더해 htmx swap이 끊기지 않게 한다.
	// 단, htmx 히스토리 복원 요청(스냅샷 캐시 부재)은 fragment가 아니라 셸까지 포함한 풀페이지를 돌려줘야
	// body에 부분 응답만 스왑돼 화면이 깨지는 것을 막는다.
	@HxRequest
	@GetMapping("/admin/reports/page")
	String reportListFragment(
		@RequestParam(required = false) FacilityReportStatus status,
		@RequestParam(required = false) String keyword,
		@RequestParam(required = false) String station,
		@RequestParam(required = false) FacilityReportType type,
		@RequestParam(required = false) Boolean hasPhoto,
		@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
		@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
		@RequestParam(required = false) String sort,
		@RequestParam(required = false) Integer page,
		@RequestParam(required = false) Integer size,
		@RequestHeader(value = "HX-History-Restore-Request", required = false) boolean historyRestore,
		Authentication authentication,
		Model model
	) {
		if (historyRestore) {
			return reportListPage(
				status, keyword, station, type, hasPhoto, from, to, sort, page, size, authentication, model);
		}
		FacilityReportListQuery query = FacilityReportListQuery.of(
			status, keyword, station, type, hasPhoto, from, to, sort, page, size);
		EgovPaginationView pageView = reportListPageView(query);
		modelAssembler.addReportResultsAttributes(
			FacilityReportAdminPageModelAssembler.clampQuery(query, pageView), pageView, authentication, model
		);
		return "admin/reports/list :: reportResults";
	}

	private EgovPaginationView reportListPageView(FacilityReportListQuery query) {
		return EgovPaginationView.from(query.page(), query.size(), facilityReportUseCase.countReports(query));
	}

	static String sanitizeSavedViewQueryParams(String rawQueryParams) {
		return FacilityReportAdminPageLinks.sanitizeSavedViewQueryParams(rawQueryParams);
	}

	@GetMapping("/admin/reports/{reportId}/page")
	String reportDetailPage(
		@PathVariable String reportId,
		Model model,
		Authentication authentication,
		HttpServletRequest request
	) {
		modelAssembler.populateReportDetailModel(reportId, model, null, authentication);
		auditReportDetailRead(authentication, request, reportId);
		return "admin/reports/detail";
	}

	// 드로어(사이드 패널) 파일럿(#1737): 같은 URL을 htmx로 열면 상세 본문 fragment만 반환하고
	// HX-Trigger로 admin-drawer-open 이벤트를 쏴 패널을 연다. no-JS에서는 상세 링크가 상세 페이지로 이동한다.
	@HxRequest
	@GetMapping("/admin/reports/{reportId}/page")
	@HxTrigger("admin-drawer-open")
	String reportDetailDrawer(
		@PathVariable String reportId,
		Model model,
		Authentication authentication,
		HttpServletRequest request
	) {
		modelAssembler.populateReportDetailModel(reportId, model, null, authentication);
		auditReportDetailRead(authentication, request, reportId);
		return "admin/reports/detail :: detailBody";
	}

	@GetMapping("/admin/reports/{reportId}/photo/thumbnail")
	@PreAuthorize("hasAuthority('admin.report.photo.read')")
	ResponseEntity<byte[]> reportPhotoThumbnail(
		@PathVariable String reportId,
		Authentication authentication,
		HttpServletRequest request
	) {
		return reportPhoto(
			reportId,
			FacilityReport::photoThumbnailObjectKey,
			"VIEW_REPORT_PHOTO_THUMBNAIL",
			"업무 맥락: 신고 사진 미리보기 조회",
			authentication,
			request
		);
	}

	@GetMapping("/admin/reports/{reportId}/photo/original")
	@PreAuthorize("hasAuthority('admin.report.photo.read')")
	ResponseEntity<byte[]> reportPhotoOriginal(
		@PathVariable String reportId,
		Authentication authentication,
		HttpServletRequest request
	) {
		return reportPhoto(
			reportId,
			FacilityReport::photoObjectKey,
			"VIEW_REPORT_PHOTO_ORIGINAL",
			"업무 맥락: 신고 원본 사진 조회",
			authentication,
			request
		);
	}

	private ResponseEntity<byte[]> reportPhoto(
		String reportId,
		Function<FacilityReport, String> objectKey,
		String action,
		String reason,
		Authentication authentication,
		HttpServletRequest request
	) {
		String key = objectKey.apply(facilityReportUseCase.getReport(reportId));
		if (!FacilityReportAdminPageLinks.hasText(key)) {
			return ResponseEntity.notFound().build();
		}
		return loadFacilityReportPhotoPort.loadFacilityReportPhoto(key)
			.map(photo -> {
				auditWriter.privacyRead(
					authentication,
					request,
					"FACILITY_REPORT_PHOTO",
					reportId,
					action,
					reason
				);
				return ResponseEntity.ok()
					.cacheControl(CacheControl.noStore().cachePrivate())
					.header("X-Content-Type-Options", "nosniff")
					.header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().build().toString())
					.contentType(MediaType.parseMediaType(photo.contentType()))
					.body(photo.bytes());
			})
			.orElseGet(() -> ResponseEntity.notFound().build());
	}

	@PostMapping("/admin/reports/{reportId}/page/review")
	@PreAuthorize("hasAuthority('admin.report.review')")
	String reviewReportFromPage(
		@PathVariable String reportId,
		@Valid @ModelAttribute("reviewForm") ReviewReportForm form,
		BindingResult bindingResult,
		Principal principal,
		RedirectAttributes redirectAttributes,
		Model model,
		HttpServletResponse response,
		Authentication authentication,
		HttpServletRequest request
	) {
		if (bindingResult.hasErrors()) {
			response.setStatus(HttpServletResponse.SC_BAD_REQUEST);
			modelAssembler.populateReportDetailModel(reportId, model, form, authentication);
			auditReportDetailRead(authentication, request, reportId);
			AdminFormErrorView.expose(model, bindingResult);
			return "admin/reports/detail";
		}
		try {
			facilityReportUseCase.reviewReport(
				new ReviewFacilityReportCommand(reportId, form.decision(), principal.getName(), form.duplicateOfReportId())
			);
		} catch (MasterDataWriteNotAllowedException exception) {
			redirectAttributes.addFlashAttribute("masterDataError", exception.getMessage());
		}
		return "redirect:" + UriComponentsBuilder.fromPath("/admin/reports/{reportId}/page")
			.encode()
			.buildAndExpand(reportId)
			.toUriString();
	}

	// 일괄 검수(#1737): 선택한 신고들을 한 번에 승인/반려한다. no-JS 폼으로 동작하며 개별 실패는
	// 집계해 안내한다(이미 처리됨·읽기 전용 마스터·낙관적 락 충돌 등은 실패로 센다).
	@PostMapping("/admin/reports/bulk-review")
	@PreAuthorize("hasAuthority('admin.report.review')")
	String bulkReviewReports(
		@RequestParam(name = "reportIds", required = false) List<String> reportIds,
		@RequestParam FacilityReportReviewDecision decision,
		@RequestParam(required = false) String returnTo,
		Principal principal,
		RedirectAttributes redirectAttributes
	) {
		List<String> ids = reportIds == null ? List.of() : reportIds;
		int processed = 0;
		int failed = 0;
		for (String reportId : ids) {
			try {
				facilityReportUseCase.reviewReport(
					new ReviewFacilityReportCommand(reportId, decision, principal.getName(), null));
				processed++;
			} catch (RuntimeException exception) {
				failed++;
			}
		}
		redirectAttributes.addFlashAttribute(
			"flashMessage", FacilityReportAdminPageLinks.bulkReviewMessage(ids.size(), processed, failed));
		redirectAttributes.addFlashAttribute("flashTone", failed == 0 ? "good" : "warning");
		// 처리 후 현재 필터·정렬 컨텍스트로 되돌아간다(open redirect 방지: 목록 경로만 허용).
		return "redirect:" + FacilityReportAdminPageLinks.safeReportListReturnTo(returnTo);
	}

	private void auditReportDetailRead(Authentication authentication, HttpServletRequest request, String reportId) {
		auditWriter.privacyRead(
			authentication,
			request,
			"FACILITY_REPORT",
			reportId,
			"VIEW_REPORT_DETAIL",
			"업무 맥락: 신고 상세 조회"
		);
	}

	record StatusFilterLink(String label, String href, boolean current) {
	}

	record FilterSelectOption(String value, String label, boolean selected) {
	}

	record SortHeaderLink(String href, String ariaSort) {
	}

	record DatePresetLink(String label, String href, boolean active) {
	}

	record FilterChip(String label, String removeHref) {
	}

	record SavedViewLink(String name, String applyHref, String viewId, boolean isDefault) {
	}

	record FacilityReportListPageRow(
		String id,
		String stationId,
		String facilityId,
		String stationLabel,
		String facilityLabel,
		String reportTypeLabel,
		String description,
		String statusLabel,
		LocalDateTime createdAt,
		boolean hasPhoto,
		String coordinateLabel,
		String slaLabel,
		String slaTone
	) {

		static FacilityReportListPageRow from(
			FacilityReportSummary report,
			WebMessageResolver messages,
			Map<String, String> stationLabels,
			Map<String, String> facilityLabels,
			LocalDateTime now
		) {
			ReportSlaBadge sla = ReportSlaBadge.of(report.status(), report.createdAt(), now);
			return new FacilityReportListPageRow(
				report.id(),
				report.stationId(),
				report.facilityId(),
				stationLabels.getOrDefault(report.stationId(), report.stationId()),
				facilityLabels.getOrDefault(report.facilityId(), report.facilityId()),
				messages.enumLabel("admin.report.type", report.reportType()),
				report.description(),
				messages.enumLabel("admin.report.status", report.status()),
				BusinessTime.fromUtcLocal(report.createdAt()),
				report.hasPhoto(),
				FacilityReportAdminPageLinks.coordinateLabel(report.latitude(), report.longitude()),
				sla.label(),
				sla.tone()
			);
		}
	}

	record FacilityReportDetailPageView(
		String id,
		String userId,
		String stationId,
		String facilityId,
		String reportTypeLabel,
		String description,
		String statusLabel,
		LocalDateTime createdAt,
		LocalDateTime reviewedAt,
		String reviewedBy,
		String photoFileName,
		String photoContentType,
		String photoObjectKey,
		String photoThumbnailObjectKey,
		String photoSha256,
		Long photoSizeBytes,
		String duplicateOfReportId,
		String coordinateLabel,
		String correctionOverrideHref
	) {

		static FacilityReportDetailPageView from(FacilityReport report, WebMessageResolver messages) {
			return new FacilityReportDetailPageView(
				report.id(),
				report.userId(),
				report.stationId(),
				report.facilityId(),
				messages.enumLabel("admin.report.type", report.reportType()),
				report.description(),
				messages.enumLabel("admin.report.status", report.status()),
				BusinessTime.fromUtcLocal(report.createdAt()),
				report.reviewedAt() == null ? null : BusinessTime.fromUtcLocal(report.reviewedAt()),
				report.reviewedBy(),
				report.photoFileName(),
				report.photoContentType(),
				report.photoObjectKey(),
				report.photoThumbnailObjectKey(),
				report.photoSha256(),
				report.photoSizeBytes(),
				report.duplicateOfReportId(),
				FacilityReportAdminPageLinks.coordinateLabel(report.latitude(), report.longitude()),
				FacilityReportAdminPageLinks.correctionOverrideHref(report)
			);
		}

		public boolean hasPhoto() {
			return FacilityReportAdminPageLinks.hasText(photoFileName)
				&& FacilityReportAdminPageLinks.hasText(photoContentType)
				&& FacilityReportAdminPageLinks.hasText(photoObjectKey);
		}
	}

	record StatusOption(FacilityReportStatus value, String label) {
	}

	record ReportSurgeAlertView(
		String title,
		String label,
		String description,
		String alertClass
	) {

		static ReportSurgeAlertView from(long recentReportCount) {
			if (recentReportCount >= REPORT_SURGE_ALERT_THRESHOLD) {
				return new ReportSurgeAlertView(
					"신고 급증",
					"점검 필요",
					"최근 24시간 신고 %d건입니다. 신고가 평소보다 많습니다.".formatted(recentReportCount),
					"warning"
				);
			}
			return new ReportSurgeAlertView(
				"신고 급증",
				"정상",
				"최근 24시간 신고 %d건입니다. 접수량은 정상 범위입니다.".formatted(recentReportCount),
				"normal"
			);
		}
	}

	record ReportProcessingTimeView(
		String title,
		String label,
		String description,
		String metricClass
	) {

		static ReportProcessingTimeView from(ReportProcessingTimeSummary summary) {
			if (summary.reviewedReportCount() == 0) {
				return new ReportProcessingTimeView(
					"신고 처리 시간",
					"처리 완료 신고 없음",
					"처리 완료 후 평균 시간을 표시합니다.",
					"empty"
				);
			}

			return new ReportProcessingTimeView(
				"신고 처리 시간",
				"평균 " + durationLabel(summary.averageProcessingMinutes()),
				"처리 완료 신고 %d건 기준입니다.".formatted(summary.reviewedReportCount()),
				"ok"
			);
		}

		private static String durationLabel(long minutes) {
			if (minutes < 60) {
				return minutes + "분";
			}
			long hours = minutes / 60;
			long remainingMinutes = minutes % 60;
			if (remainingMinutes == 0) {
				return hours + "시간";
			}
			return "%d시간 %d분".formatted(hours, remainingMinutes);
		}
	}

	record ReviewAction(FacilityReportReviewDecision value, String label) {
	}

	record ReviewReportForm(
		@NotNull(message = "{validation.report.review-decision.required}")
		FacilityReportReviewDecision decision,
		String duplicateOfReportId
	) {
	}

	record FacilityReportReviewAuditPageRow(
		String reviewerId,
		String decisionLabel,
		String previousStatusLabel,
		String nextStatusLabel,
		LocalDateTime createdAt
	) {

		static FacilityReportReviewAuditPageRow from(FacilityReportReviewAudit audit, WebMessageResolver messages) {
			return new FacilityReportReviewAuditPageRow(
				audit.reviewerId(),
				messages.enumLabel("admin.report.review-decision", audit.decision()),
				messages.enumLabel("admin.report.status", audit.previousStatus()),
				messages.enumLabel("admin.report.status", audit.nextStatus()),
				BusinessTime.fromUtcLocal(audit.createdAt())
			);
		}
	}
}
