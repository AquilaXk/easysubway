package com.easysubway.common.egov;

import static org.assertj.core.api.Assertions.assertThat;

import com.easysubway.admin.audit.application.service.AdminAuditWriter;
import com.easysubway.admin.batch.application.service.AdminBatchOperationService;
import com.easysubway.collection.application.service.DataCollectionRunRecorder;
import com.easysubway.collection.application.service.DataCollectionService;
import com.easysubway.common.error.CorrelationId;
import com.easysubway.common.error.TraceContext;
import com.easysubway.common.web.export.EgovExcelExportSupport;
import com.easysubway.common.web.pagination.AdminPageRequest;
import com.easysubway.common.web.pagination.EgovPaginationView;
import com.easysubway.notice.application.service.ServiceNoticeService;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.egovframe.rte.fdl.cmmn.EgovAbstractServiceImpl;
import org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace;
import org.egovframe.rte.fdl.cmmn.trace.handler.TraceHandler;
import org.egovframe.rte.fdl.cmmn.trace.manager.DefaultTraceHandleManager;
import org.egovframe.rte.fdl.idgnr.EgovIdGnrService;
import org.egovframe.rte.fdl.property.EgovPropertyService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.util.AntPathMatcher;
import org.springframework.util.PathMatcher;

@SpringBootTest
@DisplayName("eGovFrame 5.1.0 공용 런타임 기반 구성")
class EgovStandardFrameworkConfigurationTest {

	@Autowired
	private LeaveaTrace leaveaTrace;

	@Autowired
	private DefaultTraceHandleManager defaultTraceHandleManager;

	@Autowired
	@Qualifier("egovTracePathMatcher")
	private PathMatcher tracePathMatcher;

	@Autowired
	private EgovStructuredTraceHandler structuredTraceHandler;

	@Autowired
	private EgovPropertyService primaryPropertyService;

	@Autowired
	@Qualifier("collectionControlPlanePropertyService")
	private EgovPropertyService collectionPropertyService;

	@Autowired
	private EgovOperationalProperties operationalProperties;

	@Autowired
	@Qualifier("egovUuidGnrService")
	private EgovIdGnrService uuidGnrService;

	@Autowired
	@Qualifier("collectionRunIdGnrService")
	private EgovIdGnrService collectionRunIdGnrService;

	@Autowired
	private EgovExcelExportSupport excelExportSupport;

	@Autowired
	private ServiceNoticeService serviceNoticeService;

	@Autowired
	private DataCollectionService dataCollectionService;

	@Autowired
	private DataCollectionRunRecorder dataCollectionRunRecorder;

	@Autowired
	private AdminBatchOperationService adminBatchOperationService;

	@Autowired
	private AdminAuditWriter adminAuditWriter;

	@AfterEach
	void clearMdc() {
		TraceContext.clearMdc();
		CorrelationId.clearMdc();
	}

	@Test
	@DisplayName("LeaveaTrace·DefaultTraceHandleManager·AntPathMatcher·구조화 TraceHandler 빈이 표준 배선된다")
	void wiresLeaveaTraceAndStructuredHandler() {
		assertThat(leaveaTrace.countOfTheTraceHandlerService()).isEqualTo(1);
		assertThat(tracePathMatcher).isInstanceOf(AntPathMatcher.class);
		assertThat(defaultTraceHandleManager.hasReqExpMatcher()).isTrue();

		TraceContext.putMdc(new TraceContext.SpanContext(
			"0123456789abcdef0123456789abcdef",
			"0123456789abcdef",
			"01"
		));
		CorrelationId.putMdc("corr-egov-123");

		String formatted = EgovStructuredTraceHandler.formatStructuredTrace(
			ServiceNoticeService.class,
			"line1\r\nline2\tvalue"
		);
		assertThat(formatted)
			.contains("source=ServiceNoticeService")
			.contains("message=line1  line2 value")
			.contains("traceId=0123456789abcdef0123456789abcdef")
			.contains("spanId=0123456789abcdef")
			.contains("correlationId=corr-egov-123")
			.doesNotContain("\r")
			.doesNotContain("\n");

		leaveaTrace.trace(
			"egov.trace.notice.published",
			new String[] { "notice-1", "ALL", "INFO" },
			ServiceNoticeService.class
		);
		assertThat(structuredTraceHandler).isNotNull();
	}

	@Test
	@DisplayName("DefaultTraceHandleManager는 com.easysubway.* 패키지만 추적하고 외부 패키지는 무시한다")
	void traceHandleManagerMatchesOnlyEasySubwayPackages() {
		List<String> captured = new ArrayList<>();
		var manager = new DefaultTraceHandleManager();
		manager.setReqExpMatcher(new AntPathMatcher());
		manager.setPatterns(new String[] { EgovStandardFrameworkConfiguration.TRACE_PACKAGE_PATTERN });
		manager.setHandlers(new TraceHandler[] { (clazz, message) -> captured.add(clazz.getName() + ":" + message) });

		manager.setPackageName(ServiceNoticeService.class.getCanonicalName());
		manager.trace(ServiceNoticeService.class, "matched-event");

		manager.setPackageName(String.class.getCanonicalName());
		manager.trace(String.class, "ignored-event");

		assertThat(captured)
			.containsExactly(ServiceNoticeService.class.getName() + ":matched-event");
	}

	@Test
	@DisplayName("Primary EgovPropertyService가 운영 기본값을 제공하고 collection property 빈과 공존한다")
	void providesOperationalDefaultsAlongsideCollectionProperties() {
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_ADMIN_DEFAULT_PAGE_SIZE))
			.isEqualTo(20);
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_ADMIN_MAX_PAGE_SIZE))
			.isEqualTo(100);
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_ADMIN_PAGE_NAVIGATION_WINDOW))
			.isEqualTo(10);
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_EXCEL_MAX_EXPORT_ROWS))
			.isEqualTo(10_000);
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_RETENTION_BATCH_SIZE))
			.isEqualTo(500);
		assertThat(primaryPropertyService.getInt(EgovOperationalProperties.KEY_COLLECTION_MAX_RETRY_ATTEMPTS))
			.isEqualTo(3);

		assertThat(operationalProperties.adminDefaultPageSize()).isEqualTo(20);
		assertThat(operationalProperties.adminMaxPageSize()).isEqualTo(100);
		assertThat(operationalProperties.adminPageNavigationWindow()).isEqualTo(10);
		assertThat(operationalProperties.excelMaxExportRows()).isEqualTo(10_000);
		assertThat(operationalProperties.retentionBatchSize()).isEqualTo(500);
		assertThat(operationalProperties.collectionMaxRetryAttempts()).isEqualTo(3);

		assertThat(collectionPropertyService.getString("collection.run.id.prefix"))
			.isEqualTo("collection-");
	}

	@Test
	@DisplayName("EgovOperationalProperties는 Spring Environment 오버라이드 우선순위와 안전 상한을 적용한다")
	void respectsSpringEnvironmentOverridesAndClampsBounds() {
		var env = new MockEnvironment()
			.withProperty("easysubway.egov.admin.defaultPageSize", "30")
			.withProperty("admin.maxPageSize", "80")
			.withProperty("easysubway.egov.excel.maxExportRows", "999999")
			.withProperty("easysubway.egov.retention.batchSize", "0");

		EgovOperationalProperties resolved = EgovOperationalProperties.from(primaryPropertyService, env);

		assertThat(resolved.adminDefaultPageSize()).isEqualTo(30);
		assertThat(resolved.adminMaxPageSize()).isEqualTo(80);
		assertThat(resolved.excelMaxExportRows()).isEqualTo(EgovExcelExportSupport.MAX_EXPORT_ROWS);
		assertThat(resolved.retentionBatchSize()).isEqualTo(1);
		assertThat(resolved.getInt("nonexistent.key", 42)).isEqualTo(42);
	}

	@Test
	@DisplayName("egovUuidGnrService는 표준 UUID를 생성하고 Table 전략 collectionRunIdGnrService와 공존한다")
	void uuidAndTableIdGeneratorsCoexist() throws Exception {
		String firstUuid = uuidGnrService.getNextStringId();
		String secondUuid = uuidGnrService.getNextStringId();

		assertThat(UUID.fromString(firstUuid)).isNotNull();
		assertThat(UUID.fromString(secondUuid)).isNotNull();
		assertThat(firstUuid).isNotEqualTo(secondUuid);

		long tableId = collectionRunIdGnrService.getNextLongId();
		assertThat(tableId).isPositive();
	}

	@Test
	@DisplayName("핵심 운영 서비스들이 EgovAbstractServiceImpl 기반 표준 추적을 상속한다")
	void operationalServicesExtendEgovAbstractServiceImpl() {
		assertThat(serviceNoticeService).isInstanceOf(EgovAbstractServiceImpl.class);
		assertThat(dataCollectionService).isInstanceOf(EgovAbstractServiceImpl.class);
		assertThat(dataCollectionRunRecorder).isInstanceOf(EgovAbstractServiceImpl.class);
		assertThat(adminBatchOperationService).isInstanceOf(EgovAbstractServiceImpl.class);
		assertThat(adminAuditWriter).isInstanceOf(EgovAbstractServiceImpl.class);

		var standalone = new EgovStandardServiceSupport() {
			void emit() {
				recordTrace("egov.trace.notice.published", "standalone-1", "ALL", "INFO");
			}
		};
		standalone.emit();
	}

	@Test
	@DisplayName("Spring 컨텍스트의 Excel 내보내기와 Pagination이 EgovOperationalProperties 기본값을 사용한다")
	void excelAndPaginationHonorOperationalProperties() {
		assertThat(excelExportSupport.maxExportRows()).isEqualTo(10_000);

		AdminPageRequest defaultRequest = AdminPageRequest.of(null, null, operationalProperties);
		assertThat(defaultRequest.page()).isZero();
		assertThat(defaultRequest.size()).isEqualTo(20);

		AdminPageRequest cappedRequest = AdminPageRequest.of(0, 500, operationalProperties);
		assertThat(cappedRequest.size()).isEqualTo(100);

		EgovPaginationView paginationView = EgovPaginationView.from(0, 10, 250, operationalProperties);
		assertThat(paginationView.pageLinks()).hasSize(10);
	}
}
