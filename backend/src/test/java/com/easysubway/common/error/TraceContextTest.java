package com.easysubway.common.error;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

@DisplayName("W3C TraceContext and virtual-thread MDC propagation")
class TraceContextTest {

	@AfterEach
	void clearMdc() {
		MDC.clear();
	}

	@Test
	@DisplayName("valid inbound traceparent preserves traceId and flags while generating a fresh spanId")
	void validInboundTraceparentPreservesTraceId() {
		String incomingTraceId = "4bf92f3577b34da6a3ce929d0e0e4736";
		String incomingParentSpan = "00f067aa0ba902b7";
		var request = new MockHttpServletRequest();
		request.addHeader(TraceContext.HEADER, "00-" + incomingTraceId + "-" + incomingParentSpan + "-01");
		var response = new MockHttpServletResponse();

		TraceContext.SpanContext bound = TraceContext.bind(request, response);

		assertThat(bound.traceId()).isEqualTo(incomingTraceId);
		assertThat(bound.spanId()).matches("[0-9a-f]{16}").isNotEqualTo(incomingParentSpan);
		assertThat(bound.traceFlags()).isEqualTo("01");
		assertThat(response.getHeader(TraceContext.HEADER)).isEqualTo(bound.toTraceparent());
		assertThat(TraceContext.resolveOrCreate(request)).isSameAs(bound);
	}

	@Test
	@DisplayName("invalid or all-zero traceparent is rejected fail-closed and replaced with fresh IDs")
	void invalidOrZeroTraceparentGeneratesFreshContext() {
		for (String invalid : new String[] {
			null,
			"",
			"malformed",
			"ff-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
			"00-" + "0".repeat(32) + "-00f067aa0ba902b7-01",
			"00-4bf92f3577b34da6a3ce929d0e0e4736-" + "0".repeat(16) + "-01"
		}) {
			TraceContext.SpanContext generated = TraceContext.fromHeaderOrCreate(invalid);
			assertThat(generated.traceId()).matches("[0-9a-f]{32}").isNotEqualTo("0".repeat(32));
			assertThat(generated.spanId()).matches("[0-9a-f]{16}").isNotEqualTo("0".repeat(16));
			assertThat(generated.traceFlags()).isEqualTo("01");
		}
	}

	@Test
	@DisplayName("MdcContextPropagator carries correlationId, traceId, and spanId across virtual threads without leaking")
	void mdcContextPropagatorWorksAcrossVirtualThreads() throws Exception {
		CorrelationId.putMdc("corr-vt-1");
		TraceContext.putMdc(new TraceContext.SpanContext(
			"4bf92f3577b34da6a3ce929d0e0e4736",
			"1122334455667788",
			"01"
		));

		try (ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor()) {
			Callable<String> task = MdcContextPropagator.wrap(() ->
				MDC.get(CorrelationId.MDC_KEY) + "|" + MDC.get(TraceContext.TRACE_ID_MDC_KEY)
					+ "|" + MDC.get(TraceContext.SPAN_ID_MDC_KEY) + "|" + Thread.currentThread().isVirtual()
			);
			Future<String> future = executor.submit(task);
			assertThat(future.get()).isEqualTo("corr-vt-1|4bf92f3577b34da6a3ce929d0e0e4736|1122334455667788|true");
		}

		// Verify decorator restores prior thread MDC cleanly on pooled threads.
		Runnable decorated = MdcContextPropagator.taskDecorator().decorate(() ->
			assertThat(MDC.get(TraceContext.TRACE_ID_MDC_KEY)).isEqualTo("4bf92f3577b34da6a3ce929d0e0e4736")
		);
		MDC.clear();
		MDC.put("existing", "keep-me");
		decorated.run();
		assertThat(MDC.get("existing")).isEqualTo("keep-me");
		assertThat(MDC.get(TraceContext.TRACE_ID_MDC_KEY)).isNull();
	}
}
