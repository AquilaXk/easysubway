package com.easysubway.notice.adapter.in.web;

import com.easysubway.admin.audit.application.service.AdminAuditWriter;
import com.easysubway.admin.audit.domain.AdminAuditOutcome;
import com.easysubway.common.egov.EgovOperationalProperties;
import com.easysubway.common.error.InvalidRequestException;
import com.easysubway.common.time.BusinessTime;
import com.easysubway.common.web.pagination.AdminPageRequest;
import com.easysubway.common.web.pagination.EgovPaginationView;
import com.easysubway.notice.application.port.out.ServiceNoticeRepository;
import com.easysubway.notice.application.service.PublishNoticeCommand;
import com.easysubway.notice.application.service.ServiceNoticeService;
import com.easysubway.notice.domain.ServiceNotice;
import com.easysubway.notice.domain.ServiceNoticeScope;
import com.easysubway.notice.domain.ServiceNoticeSeverity;
import jakarta.servlet.http.HttpServletRequest;
import java.time.format.DateTimeParseException;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;

@Controller
class ServiceNoticeAdminPageController {

	private static final String PAGE_PATH = "/admin/notices/page";

	private final ServiceNoticeRepository repository;
	private final ServiceNoticeService service;
	private final AdminAuditWriter auditWriter;
	private final ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider;

	ServiceNoticeAdminPageController(
		ServiceNoticeRepository repository,
		ServiceNoticeService service,
		AdminAuditWriter auditWriter
	) {
		this(repository, service, auditWriter, null);
	}

	@Autowired
	ServiceNoticeAdminPageController(
		ServiceNoticeRepository repository,
		ServiceNoticeService service,
		AdminAuditWriter auditWriter,
		ObjectProvider<EgovOperationalProperties> operationalPropertiesProvider
	) {
		this.repository = repository;
		this.service = service;
		this.auditWriter = auditWriter;
		this.operationalPropertiesProvider = operationalPropertiesProvider;
	}

	private EgovOperationalProperties operationalProperties() {
		return operationalPropertiesProvider == null
			? EgovOperationalProperties.defaults()
			: operationalPropertiesProvider.getIfAvailable(EgovOperationalProperties::defaults);
	}

	@GetMapping(PAGE_PATH)
	@PreAuthorize("hasAuthority('admin.operations.manage')")
	String page(
		@RequestParam(required = false) Integer page,
		@RequestParam(required = false) Integer size,
		Model model
	) {
		EgovOperationalProperties props = operationalProperties();
		AdminPageRequest pageRequest = AdminPageRequest.of(page, size, props);
		List<ServiceNoticeView> allNotices = repository.findRecent(props.adminMaxPageSize()).stream()
			.map(ServiceNoticeView::from)
			.toList();
		EgovPaginationView pageView = EgovPaginationView.from(
			pageRequest.page(),
			pageRequest.size(),
			allNotices.size(),
			props
		);
		model.addAttribute("notices", pageView.pageItems(allNotices));
		model.addAttribute("page", pageView);
		model.addAttribute("paginationLinks", pageView.links(PAGE_PATH, Collections.emptyMap()));
		model.addAttribute("scopes", ServiceNoticeScope.values());
		model.addAttribute("severities", ServiceNoticeSeverity.values());
		return "admin/notices/list";
	}

	@PostMapping("/admin/notices/page")
	@PreAuthorize("hasAuthority('admin.operations.manage')")
	@Transactional
	String publish(
		@ModelAttribute NoticeForm form,
		Authentication authentication,
		HttpServletRequest request
	) {
		ServiceNotice published = service.publish(form.toCommand(), authentication.getName());
		auditWriter.noticeChange(
			authentication, request, published.id(), "PUBLISH_NOTICE",
			AdminAuditOutcome.SUCCESS, "service notice published");
		return "redirect:/admin/notices/page";
	}

	@PostMapping("/admin/notices/{id}/unpublish/page")
	@PreAuthorize("hasAuthority('admin.operations.manage')")
	@Transactional
	String unpublish(
		@PathVariable String id,
		Authentication authentication,
		HttpServletRequest request
	) {
		service.unpublish(id, authentication.getName());
		auditWriter.noticeChange(
			authentication, request, id, "UNPUBLISH_NOTICE",
			AdminAuditOutcome.SUCCESS, "service notice unpublished");
		return "redirect:/admin/notices/page";
	}

	record NoticeForm(
		String scope,
		String scopeValue,
		String title,
		String body,
		String severity,
		String expiresAt
	) {
		PublishNoticeCommand toCommand() {
			ServiceNoticeScope parsedScope = parseEnum(ServiceNoticeScope.class, scope, "scope");
			return new PublishNoticeCommand(
				parsedScope,
				parsedScope == ServiceNoticeScope.ALL ? null : scopeValue,
				title,
				body,
				parseEnum(ServiceNoticeSeverity.class, severity, "severity"),
				parseExpiresAt(expiresAt));
		}

		private static LocalDateTime parseExpiresAt(String value) {
			if (value == null || value.isBlank()) {
				return null;
			}
			try {
				return BusinessTime.toUtcLocal(LocalDateTime.parse(value));
			} catch (DateTimeParseException exception) {
				throw new InvalidRequestException("expiresAt 형식이 올바르지 않습니다.", exception);
			}
		}

		private static <E extends Enum<E>> E parseEnum(Class<E> type, String value, String field) {
			if (value == null || value.isBlank()) {
				throw new InvalidRequestException(field + "은(는) 필수입니다.");
			}
			try {
				return Enum.valueOf(type, value);
			} catch (IllegalArgumentException exception) {
				throw new InvalidRequestException("알 수 없는 " + field + ": " + value, exception);
			}
		}
	}

	record ServiceNoticeView(
		String id,
		String scope,
		String scopeValue,
		String title,
		String body,
		String severity,
		LocalDateTime publishedAt,
		LocalDateTime expiresAt,
		String publishedBy
	) {
		static ServiceNoticeView from(ServiceNotice notice) {
			return new ServiceNoticeView(
				notice.id(),
				notice.scope().name(),
				notice.scopeValue() == null ? "—" : notice.scopeValue(),
				notice.title(),
				notice.body(),
				notice.severity().name(),
				BusinessTime.fromUtcLocal(notice.publishedAt()),
				notice.expiresAt() == null ? null : BusinessTime.fromUtcLocal(notice.expiresAt()),
				notice.publishedBy());
		}
	}
}
