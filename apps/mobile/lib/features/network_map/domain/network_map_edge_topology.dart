import 'network_map_models.dart';

String _stationLineKey(String stationId, String lineId) => '$stationId:$lineId';

class _CachedStationIndex {
  const _CachedStationIndex({
    required this.length,
    required this.first,
    required this.last,
    required this.stationsById,
    required this.stationByLineKey,
  });

  final int length;
  final NetworkMapStation? first;
  final NetworkMapStation? last;
  final Map<String, List<NetworkMapStation>> stationsById;
  final Map<String, NetworkMapStation> stationByLineKey;
}

class _CachedEdgesByLine {
  const _CachedEdgesByLine({
    required this.length,
    required this.first,
    required this.last,
    required this.byLine,
  });

  final int length;
  final NetworkMapEdge? first;
  final NetworkMapEdge? last;
  final Map<String, List<NetworkMapEdge>> byLine;
}

final Expando<_CachedStationIndex> _stationIndexCache =
    Expando<_CachedStationIndex>('networkMapStationEdgeIndex');
final Expando<_CachedEdgesByLine> _edgesByLineCache =
    Expando<_CachedEdgesByLine>('networkMapEdgesByLine');

({
  Map<String, List<NetworkMapStation>> stationsById,
  Map<String, NetworkMapStation> stationByLineKey,
})
_indexStations(Iterable<NetworkMapStation> stations) {
  if (stations is List<NetworkMapStation>) {
    final cached = _stationIndexCache[stations];
    final len = stations.length;
    if (cached != null &&
        cached.length == len &&
        (len == 0 ||
            (identical(cached.first, stations.first) &&
                identical(cached.last, stations.last)))) {
      return (
        stationsById: cached.stationsById,
        stationByLineKey: cached.stationByLineKey,
      );
    }
    final stationsById = <String, List<NetworkMapStation>>{};
    final stationByLineKey = <String, NetworkMapStation>{};
    for (final station in stations) {
      stationsById.putIfAbsent(station.id, () => []).add(station);
      stationByLineKey[_stationLineKey(station.id, station.lineId)] = station;
    }
    _stationIndexCache[stations] = _CachedStationIndex(
      length: len,
      first: len == 0 ? null : stations.first,
      last: len == 0 ? null : stations.last,
      stationsById: stationsById,
      stationByLineKey: stationByLineKey,
    );
    return (stationsById: stationsById, stationByLineKey: stationByLineKey);
  }
  final stationsById = <String, List<NetworkMapStation>>{};
  final stationByLineKey = <String, NetworkMapStation>{};
  for (final station in stations) {
    stationsById.putIfAbsent(station.id, () => []).add(station);
    stationByLineKey[_stationLineKey(station.id, station.lineId)] = station;
  }
  return (stationsById: stationsById, stationByLineKey: stationByLineKey);
}

Iterable<NetworkMapEdge> _edgesForLine(
  Iterable<NetworkMapEdge> edges,
  String lineId,
) {
  if (edges is List<NetworkMapEdge>) {
    final cached = _edgesByLineCache[edges];
    final len = edges.length;
    if (cached != null &&
        cached.length == len &&
        (len == 0 ||
            (identical(cached.first, edges.first) &&
                identical(cached.last, edges.last)))) {
      return cached.byLine[lineId] ?? const <NetworkMapEdge>[];
    }
    final byLine = <String, List<NetworkMapEdge>>{};
    for (final edge in edges) {
      (byLine[edge.lineId] ??= <NetworkMapEdge>[]).add(edge);
    }
    _edgesByLineCache[edges] = _CachedEdgesByLine(
      length: len,
      first: len == 0 ? null : edges.first,
      last: len == 0 ? null : edges.last,
      byLine: byLine,
    );
    return byLine[lineId] ?? const <NetworkMapEdge>[];
  }
  return edges;
}

NetworkMapStation? networkMapStationForMapEdgeEndpoint({
  required String endpoint,
  required String lineId,
  required Iterable<NetworkMapStation> stations,
}) {
  final index = _indexStations(stations);
  return _stationForEdgeEndpoint(
    endpoint,
    lineId,
    index.stationByLineKey,
    index.stationsById,
  );
}

NetworkMapStation? _stationForEdgeEndpoint(
  String endpoint,
  String lineId,
  Map<String, NetworkMapStation> stationByLineKey,
  Map<String, List<NetworkMapStation>> stationsById,
) {
  final endpointStations = stationsById[endpoint];
  return stationByLineKey[endpoint] ??
      stationByLineKey[_stationLineKey(endpoint, lineId)] ??
      (endpointStations == null || endpointStations.isEmpty
          ? null
          : endpointStations.first);
}

/// 노선도 하단 패널의 이전/다음 역을 카탈로그 topology edge에서 고른다.
({
  String? leftName,
  String? rightName,
  String? leftStationId,
  String? rightStationId,
})
networkMapAdjacentStationPair({
  required Iterable<NetworkMapStation> stations,
  required Iterable<NetworkMapEdge> edges,
  required String stationId,
  String? lineId,
}) {
  final index = _indexStations(stations);
  final selectedStations = index.stationsById[stationId];
  if (selectedStations == null || selectedStations.isEmpty) {
    return (
      leftName: null,
      rightName: null,
      leftStationId: null,
      rightStationId: null,
    );
  }
  final selectedLineId = lineId?.trim();
  final selected = selectedLineId == null || selectedLineId.isEmpty
      ? selectedStations.first
      : selectedStations.firstWhere(
          (station) => station.lineId == selectedLineId,
          orElse: () => selectedStations.first,
        );

  NetworkMapStation? left;
  NetworkMapStation? right;
  for (final edge in _edgesForLine(edges, selected.lineId)) {
    if (edge.lineId != selected.lineId) {
      continue;
    }
    final from = _stationForEdgeEndpoint(
      edge.fromStationId,
      edge.lineId,
      index.stationByLineKey,
      index.stationsById,
    );
    final to = _stationForEdgeEndpoint(
      edge.toStationId,
      edge.lineId,
      index.stationByLineKey,
      index.stationsById,
    );
    NetworkMapStation? candidate;
    if (_sameStation(from, selected)) {
      candidate = to;
    } else if (_sameStation(to, selected)) {
      candidate = from;
    }
    if (candidate == null) {
      continue;
    }
    if (candidate.sequence < selected.sequence) {
      if (left == null || candidate.sequence > left.sequence) {
        left = candidate;
      }
    } else if (candidate.sequence > selected.sequence) {
      if (right == null || candidate.sequence < right.sequence) {
        right = candidate;
      }
    }
  }

  return (
    leftName: left?.nameKo,
    rightName: right?.nameKo,
    leftStationId: left?.id,
    rightStationId: right?.id,
  );
}

bool _sameStation(NetworkMapStation? a, NetworkMapStation b) {
  return a != null && a.id == b.id && a.lineId == b.lineId;
}
