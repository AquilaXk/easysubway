package com.easysubway.common.egov;

import java.util.Set;
import org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace;
import org.egovframe.rte.fdl.cmmn.trace.handler.TraceHandler;
import org.egovframe.rte.fdl.cmmn.trace.manager.DefaultTraceHandleManager;
import org.egovframe.rte.fdl.cmmn.trace.manager.TraceHandlerService;
import org.egovframe.rte.fdl.idgnr.EgovIdGnrService;
import org.egovframe.rte.fdl.idgnr.impl.EgovUUIdGnrServiceImpl;
import org.egovframe.rte.fdl.property.EgovPropertyService;
import org.egovframe.rte.fdl.property.impl.EgovPropertyServiceImpl;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.core.env.Environment;
import org.springframework.util.AntPathMatcher;
import org.springframework.util.PathMatcher;

/**
 * Shared eGovFrame 5.1.0 runtime foundation exposing official public-standard framework beans.
 *
 * <p>Registers:
 * <ul>
 *   <li>{@link LeaveaTrace} + {@link DefaultTraceHandleManager} + {@link AntPathMatcher} +
 *       {@link EgovStructuredTraceHandler} for {@code EgovAbstractServiceImpl} service tracing.</li>
 *   <li>{@link EgovPropertyService} ({@code egovOperationalPropertyService}, {@code @Primary}) and
 *       {@link EgovOperationalProperties} backed by {@code egov-operational-defaults.properties}
 *       with Spring {@link Environment} override precedence.</li>
 *   <li>{@link EgovIdGnrService} ({@code egovUuidGnrService}, {@link EgovUUIdGnrServiceImpl}) for
 *       standardized non-DB UUID generation alongside {@code collectionRunIdGnrService}.</li>
 * </ul>
 */
@Configuration
public class EgovStandardFrameworkConfiguration {

	public static final String OPERATIONAL_PROPERTIES_LOCATION =
		"classpath*:egovframe/egov-operational-defaults.properties";
	public static final String TRACE_PACKAGE_PATTERN = "com.easysubway.*";

	@Bean
	public EgovStructuredTraceHandler egovStructuredTraceHandler() {
		return new EgovStructuredTraceHandler();
	}

	@Bean
	public PathMatcher egovTracePathMatcher() {
		return new AntPathMatcher();
	}

	@Bean
	public DefaultTraceHandleManager egovDefaultTraceHandleManager(
		@Qualifier("egovTracePathMatcher") PathMatcher egovTracePathMatcher,
		EgovStructuredTraceHandler egovStructuredTraceHandler
	) {
		var manager = new DefaultTraceHandleManager();
		manager.setReqExpMatcher(egovTracePathMatcher);
		manager.setPatterns(new String[] { TRACE_PACKAGE_PATTERN });
		manager.setHandlers(new TraceHandler[] { egovStructuredTraceHandler });
		return manager;
	}

	/**
	 * Named {@code leaveaTrace} to satisfy {@code @Resource(name = "leaveaTrace")} on
	 * {@link org.egovframe.rte.fdl.cmmn.EgovAbstractServiceImpl}.
	 */
	@Bean(name = "leaveaTrace")
	public LeaveaTrace leaveaTrace(DefaultTraceHandleManager egovDefaultTraceHandleManager) {
		var leaveaTrace = new LeaveaTrace();
		leaveaTrace.setTraceHandlerServices(new TraceHandlerService[] { egovDefaultTraceHandleManager });
		return leaveaTrace;
	}

	@Bean(name = "egovOperationalPropertyService")
	@Primary
	public EgovPropertyService egovOperationalPropertyService() {
		var propertyService = new EgovPropertyServiceImpl();
		propertyService.setExtFileName(Set.of(OPERATIONAL_PROPERTIES_LOCATION));
		return propertyService;
	}

	@Bean
	public EgovOperationalProperties egovOperationalProperties(
		@Qualifier("egovOperationalPropertyService") EgovPropertyService egovOperationalPropertyService,
		Environment environment
	) {
		return EgovOperationalProperties.from(egovOperationalPropertyService, environment);
	}

	/**
	 * Standardized non-DB UUID generator via eGovFrame {@link EgovUUIdGnrServiceImpl}.
	 * Leaves {@code address} unset so RFC 4122 random UUIDs are produced without host MAC exposure.
	 */
	@Bean(name = "egovUuidGnrService")
	public EgovIdGnrService egovUuidGnrService() {
		return new EgovUUIdGnrServiceImpl();
	}
}
