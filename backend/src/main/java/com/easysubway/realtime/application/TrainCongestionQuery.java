package com.easysubway.realtime.application;

public record TrainCongestionQuery(
	String lineId,
	String providerLineId,
	String lineName,
	String trainNo
) {
}
