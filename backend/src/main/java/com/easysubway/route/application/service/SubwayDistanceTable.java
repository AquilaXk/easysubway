package com.easysubway.route.application.service;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** 지하철 인접 역 간 거리(미터) 색인. 구간 거리가 원천에 없으면 임의 추정하지 않고 -1을 돌려준다. */
public final class SubwayDistanceTable {

	private static final SubwayDistanceTable EMPTY = new SubwayDistanceTable(Map.of());

	private final Map<String, Integer> edgeDistances;

	private SubwayDistanceTable(Map<String, Integer> edgeDistances) {
		this.edgeDistances = Map.copyOf(edgeDistances);
	}

	public static SubwayDistanceTable empty() {
		return EMPTY;
	}

	public static Builder builder() {
		return new Builder();
	}

	public int distanceMeters(String lineId, String fromStationId, String toStationId) {
		if (lineId == null || fromStationId == null || toStationId == null) return -1;
		Integer distance = edgeDistances.get(key(lineId, fromStationId, toStationId));
		if (distance == null) {
			distance = edgeDistances.get(key(lineId, toStationId, fromStationId));
		}
		return distance != null && distance > 0 ? distance : -1;
	}

	public int distanceMeters(String lineId, List<String> stationIds) {
		if (lineId == null || stationIds == null || stationIds.size() < 2) return -1;
		long total = 0;
		for (int index = 1; index < stationIds.size(); index += 1) {
			int segment = distanceMeters(lineId, stationIds.get(index - 1), stationIds.get(index));
			if (segment <= 0) return -1;
			total += segment;
			if (total > Integer.MAX_VALUE) return -1;
		}
		return (int) total;
	}

	public int size() {
		return edgeDistances.size();
	}

	public static final class Builder {
		private final Map<String, Integer> edges = new HashMap<>();

		private Builder() {
		}

		public Builder add(String lineId, String fromStationId, String toStationId, int distanceMeters) {
			Objects.requireNonNull(lineId, "lineId");
			Objects.requireNonNull(fromStationId, "fromStationId");
			Objects.requireNonNull(toStationId, "toStationId");
			if (distanceMeters <= 0) return this;
			String key = key(lineId, fromStationId, toStationId);
			Integer existing = edges.putIfAbsent(key, distanceMeters);
			if (existing != null && existing != distanceMeters) {
				throw new IllegalArgumentException("conflicting subway distance for edge: " + key);
			}
			return this;
		}

		public SubwayDistanceTable build() {
			return new SubwayDistanceTable(edges);
		}
	}

	private static String key(String lineId, String fromStationId, String toStationId) {
		return lineId + "\u0000" + fromStationId + "\u0000" + toStationId;
	}
}
