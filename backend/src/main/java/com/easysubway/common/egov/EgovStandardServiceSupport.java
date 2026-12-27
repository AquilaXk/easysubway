package com.easysubway.common.egov;

import java.util.Arrays;
import java.util.Locale;
import org.egovframe.rte.fdl.cmmn.EgovAbstractServiceImpl;
import org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * Shared base class extending eGovFrame 5.0.0 {@link EgovAbstractServiceImpl}.
 *
 * <p>In a Spring Boot runtime, {@link EgovAbstractServiceImpl} receives {@code leaveaTrace} and
 * {@code messageSource} via {@code @Resource} and delegates {@link #leaveaTrace} to the standard
 * eGovFrame trace handler chain. In standalone unit tests instantiated with {@code new} outside
 * Spring, calls fall back to {@code egovLogger.debug} without throwing {@link NullPointerException}.
 */
public abstract class EgovStandardServiceSupport extends EgovAbstractServiceImpl {

	private volatile boolean leaveaTraceWired;

	@Autowired(required = false)
	final void markLeaveaTraceWired(LeaveaTrace leaveaTrace) {
		this.leaveaTraceWired = leaveaTrace != null;
	}

	@Override
	protected void leaveaTrace(String msgKey, String[] msgArgs, Locale locale) {
		if (leaveaTraceWired) {
			super.leaveaTrace(msgKey, msgArgs, locale);
			return;
		}
		if (egovLogger.isDebugEnabled()) {
			egovLogger.debug("egov.trace.standalone key={} args={}", msgKey, Arrays.toString(msgArgs));
		}
	}

	protected final void recordTrace(String msgKey, String... msgArgs) {
		leaveaTrace(msgKey, msgArgs == null ? new String[0] : msgArgs);
	}
}
