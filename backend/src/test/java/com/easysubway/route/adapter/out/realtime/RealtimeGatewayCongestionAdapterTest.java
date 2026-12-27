package com.easysubway.route.adapter.out.realtime;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.easysubway.realtime.application.RealtimeTrainCongestionResult;
import com.easysubway.realtime.application.TrainCongestionGatewayService;
import com.easysubway.realtime.application.TrainCongestionQuery;
import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import java.util.List;
import org.junit.jupiter.api.Test;

class RealtimeGatewayCongestionAdapterTest {

	@Test
	void computesAverageCongestionPercentWhenFreshCarsAvailable() {
		TrainCongestionGatewayService gateway = mock(TrainCongestionGatewayService.class);
		when(gateway.trainCongestion(new TrainCongestionQuery("line-2", null, null, "2001")))
			.thenReturn(RealtimeTrainCongestionResult.fresh(
				"2026-09-02T00:00:00Z", "line-2", "2001", "내선", "강남", "역삼", "2026-09-02T00:00:00Z",
				List.of(
					new TrainCarCongestion(1, "혼잡", 140.0),
					new TrainCarCongestion(2, "혼잡", 160.0)
				)
			));
		RealtimeGatewayCongestionAdapter adapter = new RealtimeGatewayCongestionAdapter(gateway);

		assertThat(adapter.averageCongestionPercent("line-2", "2001")).hasValue(150);
	}

	@Test
	void failsClosedToEmptyWhenUnavailableOrBlankOrException() {
		TrainCongestionGatewayService gateway = mock(TrainCongestionGatewayService.class);
		when(gateway.trainCongestion(new TrainCongestionQuery("line-2", null, null, "2002")))
			.thenReturn(RealtimeTrainCongestionResult.unavailable("PROVIDER_TIMEOUT"));
		when(gateway.trainCongestion(new TrainCongestionQuery("line-2", null, null, "2003")))
			.thenReturn(RealtimeTrainCongestionResult.fresh(
				"2026-09-02T00:00:00Z", "line-2", "2003", "내선", "강남", "역삼", "2026-09-02T00:00:00Z",
				List.of()));
		when(gateway.trainCongestion(new TrainCongestionQuery("line-2", null, null, "2004")))
			.thenThrow(new IllegalStateException("upstream error"));
		RealtimeGatewayCongestionAdapter adapter = new RealtimeGatewayCongestionAdapter(gateway);

		assertThat(adapter.averageCongestionPercent(null, "2001")).isEmpty();
		assertThat(adapter.averageCongestionPercent("line-2", "  ")).isEmpty();
		assertThat(adapter.averageCongestionPercent("line-2", "2002")).isEmpty();
		assertThat(adapter.averageCongestionPercent("line-2", "2003")).isEmpty();
		assertThat(adapter.averageCongestionPercent("line-2", "2004")).isEmpty();
		assertThat(RouteCongestionPort.unavailable().averageCongestionPercent("line-2", "2001")).isEmpty();
	}
}
