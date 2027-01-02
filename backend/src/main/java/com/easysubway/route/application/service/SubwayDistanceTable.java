package com.easysubway.route.application.service;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Predicate;

/**
 * 지하철 인접 역 간 거리(미터) 색인.
 *
 * <p>일반 열차는 O(1) 직접 인접 간선 조회를 사용하고, 급행 등 무정차 통과 구간은 같은 노선의
 * 공식 양수 {@code RIDE} 간선 그래프에서 최단 경로 거리를 합산한다. 구간 거리가 원천에 없거나
 * 경로가 끊겨 있거나 중간 통과 역 검증에 실패하면 임의 추정하지 않고 {@code -1}을 돌려준다.</p>
 */
public final class SubwayDistanceTable {

	private static final SubwayDistanceTable EMPTY = new SubwayDistanceTable(Map.of(), Map.of());

	private final Map<String, Integer> edgeDistances;
	private final Map<String, LineGraph> lineGraphs;

	private SubwayDistanceTable(Map<String, Integer> edgeDistances, Map<String, LineGraph> lineGraphs) {
		this.edgeDistances = Map.copyOf(edgeDistances);
		this.lineGraphs = Map.copyOf(lineGraphs);
	}

	public static SubwayDistanceTable empty() {
		return EMPTY;
	}

	public static Builder builder() {
		return new Builder();
	}

	public int distanceMeters(String lineId, String fromStationId, String toStationId) {
		return distanceMeters(lineId, fromStationId, toStationId, null);
	}

	/**
	 * 같은 노선 두 역 사이의 공식 거리를 반환한다.
	 *
	 * <p>직접 인접 간선이 없으면 같은 노선의 공식 양수 {@code RIDE} 간선 최단 경로를 탐색하며,
	 * {@code allowedIntermediateStation}이 주어지면 통과하는 모든 중간 역이 조건을 만족할 때만 거리를 반환한다.</p>
	 */
	public int distanceMeters(
		String lineId,
		String fromStationId,
		String toStationId,
		Predicate<String> allowedIntermediateStation
	) {
		if (lineId == null || fromStationId == null || toStationId == null || fromStationId.equals(toStationId)) {
			return -1;
		}
		int direct = directEdgeDistance(lineId, fromStationId, toStationId);
		if (direct > 0) {
			return direct;
		}
		LineGraph graph = lineGraphs.get(lineId);
		if (graph == null) {
			return -1;
		}
		return graph.shortestPathDistance(fromStationId, toStationId, allowedIntermediateStation);
	}

	public int distanceMeters(String lineId, List<String> stationIds) {
		return distanceMeters(lineId, stationIds, null);
	}

	public int distanceMeters(
		String lineId,
		List<String> stationIds,
		Predicate<String> allowedIntermediateStation
	) {
		if (lineId == null || stationIds == null || stationIds.size() < 2) return -1;
		long total = 0;
		for (int index = 1; index < stationIds.size(); index += 1) {
			int segment = distanceMeters(
				lineId, stationIds.get(index - 1), stationIds.get(index), allowedIntermediateStation);
			if (segment <= 0) return -1;
			total += segment;
			if (total > Integer.MAX_VALUE) return -1;
		}
		return (int) total;
	}

	private int directEdgeDistance(String lineId, String fromStationId, String toStationId) {
		Integer distance = edgeDistances.get(key(lineId, fromStationId, toStationId));
		if (distance == null) {
			distance = edgeDistances.get(key(lineId, toStationId, fromStationId));
		}
		return distance != null && distance > 0 ? distance : -1;
	}

	public int size() {
		return edgeDistances.size();
	}

	public static final class Builder {
		private final Map<String, Integer> edges = new HashMap<>();
		private final Map<String, List<RawEdge>> edgesByLine = new HashMap<>();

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
			if (existing == null) {
				edgesByLine.computeIfAbsent(lineId, ignored -> new ArrayList<>())
					.add(new RawEdge(fromStationId, toStationId, distanceMeters));
			}
			return this;
		}

		public SubwayDistanceTable build() {
			if (edges.isEmpty()) {
				return EMPTY;
			}
			Map<String, LineGraph> graphs = HashMap.newHashMap(edgesByLine.size());
			for (var entry : edgesByLine.entrySet()) {
				graphs.put(entry.getKey(), LineGraph.from(entry.getValue()));
			}
			return new SubwayDistanceTable(edges, graphs);
		}
	}

	private record RawEdge(String from, String to, int distanceMeters) {
	}

	/** 노선별 공식 양수 RIDE 간선 인접 배열 그래프(원시 배열 기반 Dijkstra). */
	private static final class LineGraph {
		private final Map<String, Integer> stationIndex;
		private final String[] stationIds;
		private final int[][] neighborIndices;
		private final int[][] neighborDistances;

		private LineGraph(
			Map<String, Integer> stationIndex,
			String[] stationIds,
			int[][] neighborIndices,
			int[][] neighborDistances
		) {
			this.stationIndex = stationIndex;
			this.stationIds = stationIds;
			this.neighborIndices = neighborIndices;
			this.neighborDistances = neighborDistances;
		}

		static LineGraph from(List<RawEdge> rawEdges) {
			Map<String, Integer> indexMap = new LinkedHashMap<>();
			for (RawEdge edge : rawEdges) {
				indexMap.putIfAbsent(edge.from(), indexMap.size());
				indexMap.putIfAbsent(edge.to(), indexMap.size());
			}
			int count = indexMap.size();
			String[] ids = new String[count];
			for (var entry : indexMap.entrySet()) {
				ids[entry.getValue()] = entry.getKey();
			}
			List<Map<Integer, Integer>> adjacency = new ArrayList<>(count);
			for (int i = 0; i < count; i += 1) {
				adjacency.add(new LinkedHashMap<>());
			}
			// 명시된 방향 간선을 먼저 기록한 뒤, 역방향이 비어 있는 경우에만 대칭 간선을 보충한다.
			for (RawEdge edge : rawEdges) {
				int fromIdx = indexMap.get(edge.from());
				int toIdx = indexMap.get(edge.to());
				if (fromIdx != toIdx) {
					adjacency.get(fromIdx).put(toIdx, edge.distanceMeters());
				}
			}
			for (RawEdge edge : rawEdges) {
				int fromIdx = indexMap.get(edge.from());
				int toIdx = indexMap.get(edge.to());
				if (fromIdx != toIdx) {
					adjacency.get(toIdx).putIfAbsent(fromIdx, edge.distanceMeters());
				}
			}
			int[][] neighbors = new int[count][];
			int[][] distances = new int[count][];
			for (int i = 0; i < count; i += 1) {
				Map<Integer, Integer> map = adjacency.get(i);
				int[] nb = new int[map.size()];
				int[] dist = new int[map.size()];
				int pos = 0;
				for (var entry : map.entrySet()) {
					nb[pos] = entry.getKey();
					dist[pos] = entry.getValue();
					pos += 1;
				}
				neighbors[i] = nb;
				distances[i] = dist;
			}
			return new LineGraph(Map.copyOf(indexMap), ids, neighbors, distances);
		}

		int shortestPathDistance(
			String fromStationId,
			String toStationId,
			Predicate<String> allowedIntermediateStation
		) {
			Integer startObj = stationIndex.get(fromStationId);
			Integer targetObj = stationIndex.get(toStationId);
			if (startObj == null || targetObj == null) {
				return -1;
			}
			int start = startObj;
			int target = targetObj;
			if (start == target) {
				return -1;
			}
			int n = stationIds.length;
			long[] dist = new long[n];
			int[] prev = new int[n];
			boolean[] visited = new boolean[n];
			Arrays.fill(dist, Long.MAX_VALUE);
			Arrays.fill(prev, -1);
			dist[start] = 0L;

			for (int step = 0; step < n; step += 1) {
				int current = -1;
				long best = Long.MAX_VALUE;
				for (int i = 0; i < n; i += 1) {
					if (!visited[i] && dist[i] < best) {
						best = dist[i];
						current = i;
					}
				}
				if (current < 0 || current == target) {
					break;
				}
				visited[current] = true;
				int[] nb = neighborIndices[current];
				int[] nd = neighborDistances[current];
				for (int i = 0; i < nb.length; i += 1) {
					int next = nb[i];
					if (visited[next]) continue;
					long candidate = best + nd[i];
					if (candidate < 0) continue; // long overflow guard
					if (candidate < dist[next]) {
						dist[next] = candidate;
						prev[next] = current;
					}
				}
			}

			long total = dist[target];
			if (total <= 0 || total > Integer.MAX_VALUE) {
				return -1;
			}
			if (allowedIntermediateStation != null) {
				int cursor = prev[target];
				int hops = 0;
				while (cursor != -1 && cursor != start) {
					if (++hops > n || !allowedIntermediateStation.test(stationIds[cursor])) {
						return -1;
					}
					cursor = prev[cursor];
				}
				if (cursor != start) {
					return -1;
				}
			}
			return (int) total;
		}
	}

	private static String key(String lineId, String fromStationId, String toStationId) {
		return lineId + "\u0000" + fromStationId + "\u0000" + toStationId;
	}
}
