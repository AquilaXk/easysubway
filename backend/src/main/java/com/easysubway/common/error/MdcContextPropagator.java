package com.easysubway.common.error;

import java.util.Map;
import java.util.Objects;
import java.util.concurrent.Callable;
import org.slf4j.MDC;
import org.springframework.core.task.TaskDecorator;

/**
 * Captures the calling thread's SLF4J MDC (including {@code correlationId}, {@code traceId},
 * and {@code spanId}) and restores it safely around async or virtual-thread task execution.
 */
public final class MdcContextPropagator {

	private static final TaskDecorator TASK_DECORATOR = MdcContextPropagator::wrap;

	private MdcContextPropagator() {
	}

	public static TaskDecorator taskDecorator() {
		return TASK_DECORATOR;
	}

	public static Runnable wrap(Runnable task) {
		Objects.requireNonNull(task, "task");
		Map<String, String> captured = MDC.getCopyOfContextMap();
		return () -> {
			Map<String, String> previous = MDC.getCopyOfContextMap();
			applyMdc(captured);
			try {
				task.run();
			} finally {
				applyMdc(previous);
			}
		};
	}

	public static <T> Callable<T> wrap(Callable<T> task) {
		Objects.requireNonNull(task, "task");
		Map<String, String> captured = MDC.getCopyOfContextMap();
		return () -> {
			Map<String, String> previous = MDC.getCopyOfContextMap();
			applyMdc(captured);
			try {
				return task.call();
			} finally {
				applyMdc(previous);
			}
		};
	}

	private static void applyMdc(Map<String, String> contextMap) {
		if (contextMap == null || contextMap.isEmpty()) {
			MDC.clear();
		} else {
			MDC.setContextMap(contextMap);
		}
	}
}
