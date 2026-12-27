package com.easysubway.common.egov;

import com.easysubway.common.error.CorrelationId;
import com.easysubway.common.error.TraceContext;
import org.egovframe.rte.fdl.cmmn.trace.handler.TraceHandler;
import org.egovframe.rte.fdl.string.EgovStringUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

/**
 * Structured SLF4J {@link TraceHandler} for eGovFrame 5.0.0 {@code LeaveaTrace}.
 *
 * <p>Enriches every trace event with Wave 1 {@link TraceContext} ({@code traceId}, {@code spanId})
 * and {@link CorrelationId} ({@code correlationId}) MDC values while neutralizing control characters
 * to prevent log forging.
 */
public class EgovStructuredTraceHandler implements TraceHandler {

	private static final Logger FALLBACK_LOGGER = LoggerFactory.getLogger(EgovStructuredTraceHandler.class);
	private static final String MISSING_MDC_VALUE = "-";

	@Override
	public void todo(Class<?> clazz, String message) {
		Logger targetLogger = clazz != null ? LoggerFactory.getLogger(clazz) : FALLBACK_LOGGER;
		String source = clazz != null ? clazz.getSimpleName() : "unknown";
		String traceId = mdcOrDash(TraceContext.TRACE_ID_MDC_KEY);
		String spanId = mdcOrDash(TraceContext.SPAN_ID_MDC_KEY);
		String correlationId = mdcOrDash(CorrelationId.MDC_KEY);
		targetLogger.info(
			"egov.trace source={} message={} traceId={} spanId={} correlationId={}",
			source,
			sanitizeMessage(message),
			traceId,
			spanId,
			correlationId
		);
	}

	/**
	 * Formats the structured trace payload deterministically for diagnostics and verification.
	 */
	public static String formatStructuredTrace(Class<?> clazz, String message) {
		String source = clazz != null ? clazz.getSimpleName() : "unknown";
		return "egov.trace source=%s message=%s traceId=%s spanId=%s correlationId=%s".formatted(
			source,
			sanitizeMessage(message),
			mdcOrDash(TraceContext.TRACE_ID_MDC_KEY),
			mdcOrDash(TraceContext.SPAN_ID_MDC_KEY),
			mdcOrDash(CorrelationId.MDC_KEY)
		);
	}

	static String sanitizeMessage(String raw) {
		String nonNull = EgovStringUtil.null2void(raw);
		if (nonNull.isEmpty()) {
			return "-";
		}
		StringBuilder sanitized = new StringBuilder(nonNull.length());
		for (int i = 0; i < nonNull.length(); i++) {
			char ch = nonNull.charAt(i);
			if (ch == '\r' || ch == '\n' || ch == '\t' || Character.isISOControl(ch)) {
				sanitized.append(' ');
			} else {
				sanitized.append(ch);
			}
		}
		String normalized = sanitized.toString().trim();
		return normalized.isEmpty() ? "-" : normalized;
	}

	private static String mdcOrDash(String key) {
		String value = MDC.get(key);
		if (value == null || value.isBlank()) {
			return MISSING_MDC_VALUE;
		}
		return sanitizeMessage(value);
	}
}
