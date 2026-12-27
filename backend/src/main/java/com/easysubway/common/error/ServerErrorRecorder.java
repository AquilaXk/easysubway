package com.easysubway.common.error;

import jakarta.servlet.http.HttpServletRequest;

/**
 * Port for recording server-side error events from common HTTP error handling without coupling
 * {@code com.easysubway.common} to {@code com.easysubway.admin}.
 */
@FunctionalInterface
public interface ServerErrorRecorder {

	void recordIfNeeded(
		HttpServletRequest request,
		ErrorCode errorCode,
		Throwable exception,
		String correlationId
	);
}
