package com.easysubway.admin.adapter.in.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

@DisplayName("관리자 개요의 기준 시각 표시")
class AdminOverviewBasisTimeTest {

	@Test
	@DisplayName("기준 시각은 UTC가 아니라 한국 표준시로 표시한다")
	void basisTimeIsShownInKoreanStandardTime() {
		assertThat(AdminOverviewPageController.basisTimeLabel(Instant.parse("2026-10-18T03:04:05Z")))
			.isEqualTo("12:04");
	}

	@Test
	@DisplayName("UTC 전날 오후도 한국 날짜가 넘어간 새벽 시각으로 표시한다")
	void crossesMidnightInKoreanStandardTime() {
		assertThat(AdminOverviewPageController.basisTimeLabel(Instant.parse("2026-10-17T16:00:00Z")))
			.isEqualTo("01:00");
	}

	@Test
	@DisplayName("관리자 개요 추이 차트 직렬화 실패 시 빈 시리즈 fallback 없이 예외를 던진다")
	void overviewTrendsFailsClosedWhenSerializationFails() {
		var metricQueryService = org.mockito.Mockito.mock(
			com.easysubway.admin.metric.application.service.AdminMetricQueryService.class
		);
		org.mockito.Mockito.when(
			metricQueryService.chart(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyInt())
		).thenReturn(
			new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricChart(
				7, java.util.List.of(), java.util.List.of()
			)
		);
		org.mockito.Mockito.when(
			metricQueryService.compare(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyInt())
		).thenReturn(java.util.List.of());
		var failingMapper = new com.fasterxml.jackson.databind.ObjectMapper() {
			@Override
			public String writeValueAsString(Object value) throws com.fasterxml.jackson.core.JsonProcessingException {
				throw new com.fasterxml.jackson.core.JsonGenerationException("boom", (com.fasterxml.jackson.core.JsonGenerator) null);
			}
		};
		var controller = new AdminOverviewPageController(
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			null,
			metricQueryService,
			failingMapper,
			null
		);

		org.assertj.core.api.Assertions.assertThatThrownBy(() ->
			controller.dashboardTrends(7, new org.springframework.ui.ConcurrentModel())
		).isInstanceOf(IllegalStateException.class);
		org.mockito.Mockito.verify(metricQueryService, org.mockito.Mockito.times(1))
			.chart(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(7));
	}

	@Test
	@DisplayName("대시보드 페이지는 지표 시계열을 단일 배치로 조회하고 사전 집계 요약을 알림 서비스에 넘긴다")
	void dashboardPageBatchesMetricQueryAndReusesAlertSummaries() {
		var qualityUseCase = org.mockito.Mockito.mock(
			com.easysubway.quality.application.port.in.DataQualityUseCase.class);
		var reportUseCase = org.mockito.Mockito.mock(
			com.easysubway.report.application.port.in.FacilityReportUseCase.class);
		var routeUseCase = org.mockito.Mockito.mock(
			com.easysubway.route.application.port.in.RouteSearchDashboardUseCase.class);
		var pushUseCase = org.mockito.Mockito.mock(
			com.easysubway.notification.application.port.in.PushNotificationDashboardUseCase.class);
		var usageUseCase = org.mockito.Mockito.mock(
			com.easysubway.usage.application.port.in.UserActivityDashboardUseCase.class);
		var healthUseCase = org.mockito.Mockito.mock(
			com.easysubway.health.application.port.in.CheckHealthUseCase.class);
		var datapackUseCase = org.mockito.Mockito.mock(
			com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.class);
		var alertService = org.mockito.Mockito.mock(
			com.easysubway.admin.alert.AdminAlertService.class);
		var metricQueryService = org.mockito.Mockito.mock(
			com.easysubway.admin.metric.application.service.AdminMetricQueryService.class);
		var snapshotHolder = new com.easysubway.admin.metric.application.service.AdminMetricSnapshotStatusHolder();
		@SuppressWarnings("unchecked")
		org.springframework.beans.factory.ObjectProvider<java.time.Clock> clockProvider =
			org.mockito.Mockito.mock(org.springframework.beans.factory.ObjectProvider.class);

		var pushSummary = new com.easysubway.notification.domain.PushNotificationDashboardSummary(10, 1, 7, 2);
		var datapackSummary = new com.easysubway.datapack.application.port.in.DatapackReleaseBlockerSummaryUseCase.DatapackReleaseBlockerSummary(
			"cand", "scope", "src", "man", "ev", "url", "prod", "roll", "ok",
			1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, java.util.List.of(), java.time.LocalDateTime.of(2026, 10, 18, 0, 0));
		var auth = new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(
			"admin", "n/a", java.util.List.of(
				new org.springframework.security.core.authority.SimpleGrantedAuthority(
					com.easysubway.admin.authorization.AdminPermission.ADMIN_VIEW.authority()),
				new org.springframework.security.core.authority.SimpleGrantedAuthority(
					com.easysubway.admin.authorization.AdminPermission.REPORT_REVIEW.authority()),
				new org.springframework.security.core.authority.SimpleGrantedAuthority(
					com.easysubway.admin.authorization.AdminPermission.DATA_OPERATE.authority()),
				new org.springframework.security.core.authority.SimpleGrantedAuthority(
					com.easysubway.admin.authorization.AdminPermission.DATAPACK_READ.authority())));

		org.mockito.Mockito.when(clockProvider.getIfAvailable(org.mockito.ArgumentMatchers.any()))
			.thenReturn(java.time.Clock.fixed(Instant.parse("2026-10-18T03:00:00Z"), java.time.ZoneOffset.UTC));
		org.mockito.Mockito.when(qualityUseCase.summarizeDataQuality())
			.thenReturn(new com.easysubway.quality.domain.DataQualitySummary(
				10, 5, 2, java.util.Map.of(), java.util.List.of(),
				java.util.Map.of(), java.util.Map.of(), 1L, 2L,
				java.util.Map.of(), 0L, java.util.List.of(), java.util.List.of()));
		org.mockito.Mockito.when(reportUseCase.countReportsByStatus()).thenReturn(java.util.Map.of());
		org.mockito.Mockito.when(reportUseCase.countReportsCreatedSince(org.mockito.ArgumentMatchers.any()))
			.thenReturn(12L);
		org.mockito.Mockito.when(routeUseCase.summarizeRouteSearchCounts())
			.thenReturn(new com.easysubway.route.domain.RouteSearchDashboardSummary(0, 0, 0, java.util.List.of()));
		org.mockito.Mockito.when(pushUseCase.summarizePushNotifications()).thenReturn(pushSummary);
		org.mockito.Mockito.when(usageUseCase.summarizeUserActivity())
			.thenReturn(new com.easysubway.usage.domain.UserActivityDashboardSummary(
				10, 100, 1, 500, java.util.List.of()));
		org.mockito.Mockito.when(healthUseCase.checkHealth())
			.thenReturn(new com.easysubway.health.domain.HealthStatus("UP", "api", java.util.List.of()));
		org.mockito.Mockito.when(datapackUseCase.summarize()).thenReturn(datapackSummary);
		org.mockito.Mockito.when(alertService.summarize(auth, pushSummary, 12L, datapackSummary))
			.thenReturn(new com.easysubway.admin.alert.AdminAlertSummary(java.util.List.of()));
		var labels = java.util.List.of(
			"2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15",
			"2026-10-16", "2026-10-17", "2026-10-18");
		var vals = java.util.List.of(1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0);
		var chart = new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricChart(
			7,
			labels,
			java.util.List.of(
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.REPORTS_RECENT_24H, "r", vals),
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.REPORTS_PENDING, "p", vals),
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.FACILITIES_NEEDS_VERIFICATION, "f", vals),
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.ROUTE_BLOCKED_RATE, "b", vals),
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.PUSH_FAILED, "pf", vals),
				new com.easysubway.admin.metric.application.service.AdminMetricQueryService.AdminMetricSeries(
					com.easysubway.admin.metric.domain.AdminMetricKeys.API_ERROR_RATE, "e", vals)));
		org.mockito.Mockito.when(
			metricQueryService.chart(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(7)))
			.thenReturn(chart);

		var controller = new AdminOverviewPageController(
			qualityUseCase,
			reportUseCase,
			routeUseCase,
			pushUseCase,
			usageUseCase,
			null,
			healthUseCase,
			datapackUseCase,
			null,
			alertService,
			null,
			snapshotHolder,
			metricQueryService,
			new com.fasterxml.jackson.databind.ObjectMapper(),
			clockProvider
		);

		var model = new org.springframework.ui.ConcurrentModel();
		assertThat(controller.dashboardPage(7, model, auth)).isEqualTo("admin/dashboard");
		org.mockito.Mockito.verify(metricQueryService, org.mockito.Mockito.times(1))
			.chart(org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.eq(7));
		org.mockito.Mockito.verify(alertService, org.mockito.Mockito.times(1))
			.summarize(auth, pushSummary, 12L, datapackSummary);
		org.mockito.Mockito.verify(pushUseCase, org.mockito.Mockito.times(1)).summarizePushNotifications();
		org.mockito.Mockito.verify(reportUseCase, org.mockito.Mockito.times(1))
			.countReportsCreatedSince(org.mockito.ArgumentMatchers.any());
		org.mockito.Mockito.verify(datapackUseCase, org.mockito.Mockito.times(1)).summarize();
		org.mockito.Mockito.verify(routeUseCase, org.mockito.Mockito.times(1)).summarizeRouteSearchCounts();
		org.mockito.Mockito.verify(routeUseCase, org.mockito.Mockito.never()).summarizeRouteSearches();
	}
}
