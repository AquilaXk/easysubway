package com.easysubway.realtime.application;

import com.easysubway.realtime.domain.RealtimeArrival;
import com.easysubway.realtime.domain.RealtimeStatus;
import java.util.List;

public record RealtimeArrivalResult(
	RealtimeStatus status,
	String fallbackCode,
	String message,
	String receivedAt,
	String providerId,
	List<RealtimeArrival> arrivals
) {
	public RealtimeArrivalResult {
		arrivals = List.copyOf(arrivals);
	}

	public static RealtimeArrivalResult fresh(String receivedAt, List<RealtimeArrival> arrivals) {
		return new RealtimeArrivalResult(
			RealtimeStatus.FRESH,
			null,
			null,
			receivedAt,
			"seoul-topis",
			List.copyOf(arrivals)
		);
	}

	public static RealtimeArrivalResult unsupported(String fallbackCode, String message) {
		return new RealtimeArrivalResult(
			RealtimeStatus.UNSUPPORTED,
			fallbackCode,
			message,
			null,
			"seoul-topis",
			List.of()
		);
	}

	public static RealtimeArrivalResult unavailable(String fallbackCode) {
		return new RealtimeArrivalResult(
			RealtimeStatus.UNAVAILABLE,
			fallbackCode,
			unavailableMessage(fallbackCode),
			null,
			"seoul-topis",
			List.of()
		);
	}

	private static String unavailableMessage(String fallbackCode) {
		String code = fallbackCode == null ? "" : fallbackCode;
		String cause = switch (code) {
			case "PROVIDER_TIMEOUT" -> "실시간 정보 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.";
			case "PROVIDER_QUOTA_EXCEEDED", "PROVIDER_RATE_LIMITED" -> "실시간 정보 조회가 잠시 제한되었습니다. 잠시 후 다시 시도해 주세요.";
			case "EMPTY_PROVIDER_RESULT" -> "지금 확인되는 실시간 도착 정보가 없습니다. 시간표를 확인해 주세요.";
			default -> "실시간 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
		};
		if ("EMPTY_PROVIDER_RESULT".equals(code)) {
			return cause;
		}
		return cause + " 역 정보와 경로 검색은 계속 이용할 수 있습니다.";
	}
}
