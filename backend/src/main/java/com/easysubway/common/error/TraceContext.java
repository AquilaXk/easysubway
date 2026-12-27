package com.easysubway.common.error;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.MDC;

/**
 * W3C Trace Context ({@code traceparent}) parser/generator and SLF4J MDC binder.
 *
 * <p>Format: {@code 00-<32-lower-hex-traceId>-<16-lower-hex-spanId>-<2-lower-hex-flags>}.
 * Preserves a valid inbound {@code traceId} and {@code traceFlags} while allocating a fresh
 * per-request {@code spanId}, rejecting all-zero IDs and malformed headers fail-closed.
 */
public final class TraceContext {

	public static final String HEADER = "traceparent";
	public static final String ATTRIBUTE = TraceContext.class.getName();
	public static final String TRACE_ID_MDC_KEY = "traceId";
	public static final String SPAN_ID_MDC_KEY = "spanId";

	private static final String DEFAULT_VERSION = "00";
	private static final String DEFAULT_FLAGS = "01";
	private static final String ZERO_TRACE_ID = "0".repeat(32);
	private static final String ZERO_SPAN_ID = "0".repeat(16);
	private static final Pattern TRACEPARENT_PATTERN =
		Pattern.compile("^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$");
	private static final SecureRandom RANDOM = new SecureRandom();
	private static final HexFormat HEX = HexFormat.of();

	public record SpanContext(String traceId, String spanId, String traceFlags) {
		public String toTraceparent() {
			return DEFAULT_VERSION + "-" + traceId + "-" + spanId + "-" + traceFlags;
		}
	}

	private TraceContext() {
	}

	public static SpanContext bind(HttpServletRequest request, HttpServletResponse response) {
		SpanContext context = resolveOrCreate(request);
		response.setHeader(HEADER, context.toTraceparent());
		return context;
	}

	public static SpanContext resolveOrCreate(HttpServletRequest request) {
		Object existing = request.getAttribute(ATTRIBUTE);
		if (existing instanceof SpanContext spanContext) {
			return spanContext;
		}
		SpanContext resolved = fromHeaderOrCreate(request.getHeader(HEADER));
		request.setAttribute(ATTRIBUTE, resolved);
		return resolved;
	}

	public static SpanContext fromHeaderOrCreate(String headerValue) {
		if (headerValue != null) {
			String normalized = headerValue.trim().toLowerCase(Locale.ROOT);
			Matcher matcher = TRACEPARENT_PATTERN.matcher(normalized);
			if (matcher.matches()) {
				String version = matcher.group(1);
				String traceId = matcher.group(2);
				String parentSpanId = matcher.group(3);
				String flags = matcher.group(4);
				if (!"ff".equals(version) && !ZERO_TRACE_ID.equals(traceId) && !ZERO_SPAN_ID.equals(parentSpanId)) {
					return new SpanContext(traceId, nextNonZeroHex(8, ZERO_SPAN_ID), flags);
				}
			}
		}
		return new SpanContext(
			nextNonZeroHex(16, ZERO_TRACE_ID),
			nextNonZeroHex(8, ZERO_SPAN_ID),
			DEFAULT_FLAGS
		);
	}

	public static void putMdc(SpanContext context) {
		MDC.put(TRACE_ID_MDC_KEY, context.traceId());
		MDC.put(SPAN_ID_MDC_KEY, context.spanId());
	}

	public static void clearMdc() {
		MDC.remove(TRACE_ID_MDC_KEY);
		MDC.remove(SPAN_ID_MDC_KEY);
	}

	private static String nextNonZeroHex(int byteLength, String allZero) {
		byte[] bytes = new byte[byteLength];
		String candidate;
		do {
			RANDOM.nextBytes(bytes);
			candidate = HEX.formatHex(bytes);
		} while (allZero.equals(candidate));
		return candidate;
	}
}
