package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.RealtimeStatus;
import com.easysubway.realtime.domain.RealtimeTrainPosition;
import java.util.List;

public record RealtimeTrainPositionResult(
	RealtimeStatus status,
	String fallbackCode,
	String message,
	String receivedAt,
	String providerId,
	String sourceNotice,
	List<RealtimeTrainPosition> trainPositions
) {
	public RealtimeTrainPositionResult {
		trainPositions = List.copyOf(trainPositions);
	}

	public static RealtimeTrainPositionResult fresh(String receivedAt, List<RealtimeTrainPosition> trainPositions) {
		return new RealtimeTrainPositionResult(
			RealtimeStatus.FRESH,
			null,
			null,
			receivedAt,
			"seoul-topis",
			"열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.",
			List.copyOf(trainPositions)
		);
	}

	public static RealtimeTrainPositionResult unsupported(String fallbackCode, String message) {
		return new RealtimeTrainPositionResult(
			RealtimeStatus.UNSUPPORTED,
			fallbackCode,
			message,
			null,
			"seoul-topis",
			"열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.",
			List.of()
		);
	}

	public static RealtimeTrainPositionResult unavailable(String fallbackCode) {
		String cause = switch (fallbackCode == null ? "" : fallbackCode) {
			case "PROVIDER_TIMEOUT" -> "실시간 열차 위치 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.";
			case "PROVIDER_QUOTA_EXCEEDED", "PROVIDER_RATE_LIMITED" -> "실시간 열차 위치 조회가 잠시 제한되었습니다. 잠시 후 다시 시도해 주세요.";
			case "EMPTY_PROVIDER_RESULT" -> "지금 확인되는 실시간 열차 위치가 없습니다. 시간표를 확인해 주세요.";
			default -> "실시간 열차 위치를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
		};
		return new RealtimeTrainPositionResult(
			RealtimeStatus.UNAVAILABLE,
			fallbackCode,
			cause,
			null,
			"seoul-topis",
			"열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.",
			List.of()
		);
	}
}
