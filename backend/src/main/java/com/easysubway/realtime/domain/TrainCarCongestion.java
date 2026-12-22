package com.easysubway.realtime.domain;

/** 실시간 열차 한 칸의 혼잡도. 등급은 여유·보통·주의·혼잡 중 하나이며 혼잡률은 퍼센트 값이다. */
public record TrainCarCongestion(
	int carNumber,
	String grade,
	double ratePercent
) {
}
