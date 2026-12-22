package com.easysubway.realtime.domain;

/**
 * 실시간 열차 칸별 혼잡도 조회를 제공하는 서울교통공사 노선과 공공데이터포털 오퍼레이션.
 *
 * <p>응답의 {@code lineId}는 EasySubway 내부 노선 식별자이며, 제공기관 노선 번호·노선명과 함께
 * 같은 노선을 식별한다. 지원 범위 밖 노선은 조회 자체를 하지 않는다.
 */
public enum TrainCongestionLine {
	LINE_2("seoul-2", "1002", "2호선", "getLine2"),
	LINE_4("seoul-4", "1004", "4호선", "getLine4"),
	LINE_5("line-80fc4d5350d4", "1005", "5호선", "getLine5"),
	LINE_7("line-15b3b8a93259", "1007", "7호선", "getLine7");

	private final String lineId;
	private final String providerLineId;
	private final String lineName;
	private final String operation;

	TrainCongestionLine(String lineId, String providerLineId, String lineName, String operation) {
		this.lineId = lineId;
		this.providerLineId = providerLineId;
		this.lineName = lineName;
		this.operation = operation;
	}

	public String lineId() {
		return lineId;
	}

	public String providerLineId() {
		return providerLineId;
	}

	public String lineName() {
		return lineName;
	}

	public String operation() {
		return operation;
	}

	/**
	 * 요청의 내부 노선 ID·제공기관 노선 ID·노선명 중 하나로 지원 노선을 찾는다.
	 * 어느 값도 지원 노선과 일치하지 않으면 빈 값을 반환해 호출자가 UNSUPPORTED로 닫는다.
	 */
	public static TrainCongestionLine resolve(String lineId, String providerLineId, String lineName) {
		TrainCongestionLine byLineId = resolveLineId(lineId);
		if (byLineId != null) {
			return byLineId;
		}
		TrainCongestionLine byProviderLineId = resolveProviderLineId(providerLineId);
		if (byProviderLineId != null) {
			return byProviderLineId;
		}
		return resolveLineName(lineName);
	}

	private static TrainCongestionLine resolveLineId(String raw) {
		String value = clean(raw);
		if (value.isEmpty()) {
			return null;
		}
		for (TrainCongestionLine line : values()) {
			if (value.equals(line.lineId)
				|| value.equals(line.providerLineId)
				|| value.equals(line.lineName)
				|| value.equals(lineNameNumber(line.lineName))) {
				return line;
			}
		}
		return null;
	}

	private static TrainCongestionLine resolveProviderLineId(String raw) {
		String value = clean(raw);
		if (value.isEmpty()) {
			return null;
		}
		for (TrainCongestionLine line : values()) {
			if (value.equals(line.providerLineId)) {
				return line;
			}
		}
		return null;
	}

	private static TrainCongestionLine resolveLineName(String raw) {
		String value = clean(raw);
		if (value.isEmpty()) {
			return null;
		}
		for (TrainCongestionLine line : values()) {
			if (value.equals(line.lineName) || value.endsWith(" " + line.lineName) || value.endsWith(line.lineName)) {
				return line;
			}
		}
		return null;
	}

	private static String lineNameNumber(String lineName) {
		return lineName.substring(0, lineName.length() - "호선".length());
	}

	private static String clean(String raw) {
		return raw == null ? "" : raw.trim();
	}
}
