package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.TrainCarCongestion;
import java.util.List;

public record RealtimeTrainCongestionResult(
	RealtimeStatus status,
	String fallbackCode,
	String message,
	String receivedAt,
	String providerId,
	String lineId,
	String trainNo,
	String direction,
	String currentStationName,
	String nextStationName,
	String dataUpdatedAt,
	List<TrainCarCongestion> cars
) {
	private static final String PROVIDER_ID = "seoul-metro-congestion";

	public RealtimeTrainCongestionResult {
		cars = List.copyOf(cars);
	}

	public static RealtimeTrainCongestionResult fresh(
		String receivedAt,
		String lineId,
		String trainNo,
		String direction,
		String currentStationName,
		String nextStationName,
		String dataUpdatedAt,
		List<TrainCarCongestion> cars
	) {
		return new RealtimeTrainCongestionResult(
			RealtimeStatus.FRESH,
			null,
			null,
			receivedAt,
			PROVIDER_ID,
			lineId,
			trainNo,
			direction,
			currentStationName,
			nextStationName,
			dataUpdatedAt,
			cars
		);
	}

	public static RealtimeTrainCongestionResult unsupported(String fallbackCode, String message) {
		return new RealtimeTrainCongestionResult(
			RealtimeStatus.UNSUPPORTED,
			fallbackCode,
			message,
			null,
			PROVIDER_ID,
			null,
			null,
			null,
			null,
			null,
			null,
			List.of()
		);
	}

	public static RealtimeTrainCongestionResult unavailable(String fallbackCode) {
		String cause = switch (fallbackCode == null ? "" : fallbackCode) {
			case "PROVIDER_TIMEOUT" -> "칸별 혼잡도 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.";
			case "PROVIDER_QUOTA_EXCEEDED", "PROVIDER_RATE_LIMITED" -> "칸별 혼잡도 조회가 잠시 제한되었습니다. 잠시 후 다시 시도해 주세요.";
			case "EMPTY_PROVIDER_RESULT" -> "지금 확인되는 칸별 혼잡도가 없습니다.";
			case "TRAIN_NOT_FOUND" -> "이 열차의 칸별 혼잡도가 없습니다.";
			default -> "칸별 혼잡도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
		};
		return new RealtimeTrainCongestionResult(
			RealtimeStatus.UNAVAILABLE,
			fallbackCode,
			cause,
			null,
			PROVIDER_ID,
			null,
			null,
			null,
			null,
			null,
			null,
			List.of()
		);
	}
}
