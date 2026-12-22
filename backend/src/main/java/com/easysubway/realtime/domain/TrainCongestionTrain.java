package com.easysubway.realtime.domain;

import java.time.Instant;
import java.util.List;

/** 제공기관이 보고한 열차 한 대의 칸별 혼잡도 스냅샷. */
public record TrainCongestionTrain(
	String trainNo,
	String direction,
	String currentStationName,
	String nextStationName,
	Instant dataUpdatedAt,
	List<TrainCarCongestion> cars
) {
	public TrainCongestionTrain {
		cars = List.copyOf(cars);
	}
}
