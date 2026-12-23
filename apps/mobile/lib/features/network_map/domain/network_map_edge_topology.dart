import 'dart:collection';

import 'network_map_models.dart';

String _stationLineKey(String stationId, String lineId) => '$stationId:$lineId';

typedef _StationIndex = ({
  Map<String, List<NetworkMapStation>> stationsById,
  Map<String, NetworkMapStation> stationByLineKey,
});

/// 외부에서 원본 버퍼를 변형할 수 없는 불변 리스트.
/// [Expando] 기반 토폴로지 캐시의 안전한 키로 쓴다.
final class _FrozenList<T> extends UnmodifiableListView<T> {
  _FrozenList(Iterable<T> source) : super(List<T>.unmodifiable(source));
}

/// 노선도 역/간선 목록을 불변 스냅샷으로 고정해 토폴로지 캐시를 안전하게 재사용한다.
List<T> freezeNetworkMapList<T>(Iterable<T> items) {
  if (items is _FrozenList<T>) {
    return items;
  }
  return _FrozenList<T>(items);
}

final Expando<_StationIndex> _stationIndexCache = Expando<_StationIndex>(
  'networkMapStationEdgeIndex',
);
final Expando<Map<String, List<NetworkMapEdge>>> _edgesByLineCache =
    Expando<Map<String, List<NetworkMapEdge>>>('networkMapEdgesByLine');

_StationIndex _buildStationIndex(Iterable<NetworkMapStation> stations) {
  final stationsById = <String, List<NetworkMapStation>>{};
  final stationByLineKey = <String, NetworkMapStation>{};
  for (final station in stations) {
    stationsById.putIfAbsent(station.id, () => []).add(station);
    stationByLineKey[_stationLineKey(station.id, station.lineId)] = station;
  }
  return (stationsById: stationsById, stationByLineKey: stationByLineKey);
}

_StationIndex _indexStations(Iterable<NetworkMapStation> stations) {
  if (stations is _FrozenList<NetworkMapStation>) {
    final cached = _stationIndexCache[stations];
    if (cached != null) {
      return cached;
    }
    final built = _buildStationIndex(stations);
    _stationIndexCache[stations] = built;
    return built;
  }
  return _buildStationIndex(stations);
}

Iterable<NetworkMapEdge> _edgesForLine(
  Iterable<NetworkMapEdge> edges,
  String lineId,
) {
  if (edges is _FrozenList<NetworkMapEdge>) {
    var byLine = _edgesByLineCache[edges];
    if (byLine == null) {
      byLine = <String, List<NetworkMapEdge>>{};
      for (final edge in edges) {
        (byLine[edge.lineId] ??= <NetworkMapEdge>[]).add(edge);
      }
      _edgesByLineCache[edges] = byLine;
    }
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
  String? leftNameEn,
  String? leftNameJa,
  String? leftNameZhHans,
  String? leftNameZhHant,
  String? rightName,
  String? rightNameEn,
  String? rightNameJa,
  String? rightNameZhHans,
  String? rightNameZhHant,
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
      leftNameEn: null,
      leftNameJa: null,
      leftNameZhHans: null,
      leftNameZhHant: null,
      rightName: null,
      rightNameEn: null,
      rightNameJa: null,
      rightNameZhHans: null,
      rightNameZhHant: null,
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
    leftNameEn: left?.nameEn,
    leftNameJa: left?.nameJa,
    leftNameZhHans: left?.nameZhHans,
    leftNameZhHant: left?.nameZhHant,
    rightName: right?.nameKo,
    rightNameEn: right?.nameEn,
    rightNameJa: right?.nameJa,
    rightNameZhHans: right?.nameZhHans,
    rightNameZhHant: right?.nameZhHant,
    leftStationId: left?.id,
    rightStationId: right?.id,
  );
}

bool _sameStation(NetworkMapStation? a, NetworkMapStation b) {
  return a != null && a.id == b.id && a.lineId == b.lineId;
}
