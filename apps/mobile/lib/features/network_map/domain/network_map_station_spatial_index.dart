import 'dart:typed_data';

import 'package:flutter/widgets.dart';

import 'flatbush_spatial_index.dart';
import 'network_map_models.dart';

/// 2D 정수 격자 좌표 `(gx, gy)`를 64비트 정수로 패킹한다.
int packRouteMapGridKey(int gx, int gy) => (gx << 32) | (gy & 0xFFFFFFFF);

class NetworkMapStationSpatialIndex {
  NetworkMapStationSpatialIndex._({
    required this.stations,
    required this.flatbush,
    required this._sourceBounds,
    required this._scratchBitset,
  });

  static final empty = NetworkMapStationSpatialIndex._(
    stations: const [],
    flatbush: FlatbushSpatialIndex.empty,
    sourceBounds: Float64List(0),
    scratchBitset: Uint64List(0),
  );

  final List<NetworkMapStation> stations;
  final FlatbushSpatialIndex flatbush;
  final Float64List _sourceBounds;
  final Uint64List _scratchBitset;

  factory NetworkMapStationSpatialIndex.fromStations(
    List<NetworkMapStation> stations, {
    required Rect Function(NetworkMapStation station) sourceBoundsForStation,
    required String Function(NetworkMapStation station) stationKeyFor,
  }) {
    if (stations.isEmpty) {
      return empty;
    }

    final uniqueStations = <NetworkMapStation>[];
    final keyToIndex = <String, int>{};
    for (var index = 0; index < stations.length; index += 1) {
      final station = stations[index];
      final key = stationKeyFor(station);
      final existing = keyToIndex[key];
      if (existing != null) {
        uniqueStations[existing] = station;
      } else {
        keyToIndex[key] = uniqueStations.length;
        uniqueStations.add(station);
      }
    }

    final count = uniqueStations.length;
    final flatbush = FlatbushSpatialIndex(count);
    final sourceBounds = Float64List(count * 4);
    for (var index = 0; index < count; index += 1) {
      final bounds = sourceBoundsForStation(uniqueStations[index]);
      final offset = index << 2;
      sourceBounds[offset] = bounds.left;
      sourceBounds[offset + 1] = bounds.top;
      sourceBounds[offset + 2] = bounds.right;
      sourceBounds[offset + 3] = bounds.bottom;
      flatbush.add(bounds.left, bounds.top, bounds.right, bounds.bottom);
    }
    flatbush.finish();

    return NetworkMapStationSpatialIndex._(
      stations: List.unmodifiable(uniqueStations),
      flatbush: flatbush,
      sourceBounds: sourceBounds,
      scratchBitset: Uint64List((count + 63) >> 6),
    );
  }

  double boundsLeftAt(int index) => _sourceBounds[index << 2];
  double boundsTopAt(int index) => _sourceBounds[(index << 2) + 1];
  double boundsRightAt(int index) => _sourceBounds[(index << 2) + 2];
  double boundsBottomAt(int index) => _sourceBounds[(index << 2) + 3];

  /// [sourceBounds]와 교차하는 역을 원래 입력 순서로 무할당 콜백 순회한다.
  void forEachInRect(
    Rect sourceBounds,
    void Function(int index, NetworkMapStation station) onHit,
  ) {
    if (stations.isEmpty || sourceBounds.isEmpty) {
      return;
    }

    final bitset = _scratchBitset;
    bitset.fillRange(0, bitset.length, 0);
    flatbush.searchWithBitset(
      sourceBounds.left,
      sourceBounds.top,
      sourceBounds.right,
      sourceBounds.bottom,
      bitset,
    );

    FlatbushSpatialIndex.scanBits(bitset, (index) {
      onHit(index, stations[index]);
    });
  }

  List<NetworkMapStation> query(Rect sourceBounds) {
    if (stations.isEmpty || sourceBounds.isEmpty) {
      return const [];
    }

    final result = <NetworkMapStation>[];
    forEachInRect(sourceBounds, (_, station) {
      result.add(station);
    });
    return result;
  }
}
