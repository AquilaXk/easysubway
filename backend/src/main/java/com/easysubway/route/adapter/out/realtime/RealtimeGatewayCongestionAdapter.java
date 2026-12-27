/*
 * Copyright (c) 2026 EasySubway. All rights reserved.
 *
 * Adapter bridging TrainCongestionGatewayService (SeoulMetroTrainCongestionProvider)
 * into RouteCongestionPort with strict Fail-Closed semantics.
 */
package com.easysubway.route.adapter.out.realtime;

import com.easysubway.realtime.application.RealtimeTrainCongestionResult;
import com.easysubway.realtime.application.TrainCongestionGatewayService;
import com.easysubway.realtime.application.TrainCongestionQuery;
import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.TrainCarCongestion;
import com.easysubway.route.application.port.out.RouteCongestionPort;
import java.util.List;
import java.util.Objects;
import java.util.OptionalInt;
import org.springframework.stereotype.Component;

@Component
final class RealtimeGatewayCongestionAdapter implements RouteCongestionPort {

	private final TrainCongestionGatewayService congestionGatewayService;

	RealtimeGatewayCongestionAdapter(TrainCongestionGatewayService congestionGatewayService) {
		this.congestionGatewayService = Objects.requireNonNull(
			congestionGatewayService, "congestionGatewayService");
	}

	@Override
	public OptionalInt averageCongestionPercent(String lineId, String trainNo) {
		if (lineId == null || lineId.isBlank() || trainNo == null || trainNo.isBlank()) {
			return OptionalInt.empty();
		}
		RealtimeTrainCongestionResult result;
		try {
			result = congestionGatewayService.trainCongestion(
				new TrainCongestionQuery(lineId, null, null, trainNo));
		} catch (RuntimeException exception) {
			return OptionalInt.empty();
		}
		if (result == null || result.status() != RealtimeStatus.FRESH) {
			return OptionalInt.empty();
		}
		List<TrainCarCongestion> cars = result.cars();
		if (cars == null || cars.isEmpty()) {
			return OptionalInt.empty();
		}
		double sum = 0.0;
		int count = 0;
		for (TrainCarCongestion car : cars) {
			if (car != null && Double.isFinite(car.ratePercent()) && car.ratePercent() >= 0.0) {
				sum += car.ratePercent();
				count += 1;
			}
		}
		return count == 0 ? OptionalInt.empty() : OptionalInt.of((int) Math.round(sum / count));
	}
}
