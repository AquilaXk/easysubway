import 'dart:convert' show jsonDecode, utf8;
import 'dart:typed_data' show Uint8List;
import 'dart:ui' show Rect;

import 'package:flutter/foundation.dart' show compute, visibleForTesting;
import 'package:flutter/services.dart' show rootBundle;

import '../domain/route_map_owner_labels.dart';

// 5권역 결합 sidecar는 process 생애주기 동안 바뀌지 않으므로 한 번의 Future를
// 공유한다. 로드 실패 시 Future만 비워 다음 마운트에서 재시도한다.
Future<
  ({
    Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> labels,
    Map<String, List<List<double>>> logoRects,
  })
>?
_sharedSidecarFuture;

// 완료된 값은 캔버스 첫 build가 동기로 읽어 초기 카메라 줌 팝을 피한다.
Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>?
_sharedOwnerLabelsByRegionValue;
Map<String, List<Rect>>? _sharedOwnerLogoObstaclesByRegionValue;

Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>?
get cachedNetworkMapOwnerLabelsByRegion => _sharedOwnerLabelsByRegionValue;

Map<String, List<Rect>>? get cachedNetworkMapOwnerLogoObstaclesByRegion =>
    _sharedOwnerLogoObstaclesByRegionValue;

({
  Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> labels,
  Map<String, List<List<double>>> logoRects,
})
_decodeNetworkMapOwnerLabelsSidecar(Uint8List bytes) {
  final json = utf8.decode(bytes);
  return (
    labels: routeMapOwnerLabelsByRegionFrom(json),
    logoRects: _decodeLogoObstacleRectsByRegion(json),
  );
}

Map<String, List<List<double>>> _decodeLogoObstacleRectsByRegion(
  String sidecarJson,
) {
  final decoded = jsonDecode(sidecarJson);
  if (decoded is! Map) {
    return const {};
  }
  final obstacles = decoded['logoObstacles'];
  if (obstacles is! Map) {
    return const {};
  }
  final result = <String, List<List<double>>>{};
  for (final entry in obstacles.entries) {
    final regionId = entry.key;
    final list = entry.value;
    if (regionId is! String || list is! List) {
      continue;
    }
    final rects = <List<double>>[];
    for (final raw in list) {
      if (raw is! Map) {
        continue;
      }
      final x = raw['x'];
      final y = raw['y'];
      final halfWidth = raw['halfWidth'];
      final halfHeight = raw['halfHeight'];
      if (x is! num || y is! num || halfWidth is! num || halfHeight is! num) {
        continue;
      }
      rects.add([
        x.toDouble() - halfWidth.toDouble(),
        y.toDouble() - halfHeight.toDouble(),
        x.toDouble() + halfWidth.toDouble(),
        y.toDouble() + halfHeight.toDouble(),
      ]);
    }
    result[regionId] = rects;
  }
  return result;
}

Future<
  ({
    Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> labels,
    Map<String, List<List<double>>> logoRects,
  })
>
_loadNetworkMapOwnerSidecar() {
  // 바이트만 읽고(rootBundle.load는 compute를 타지 않는다) 디코드·파싱 전체를
  // 한 번의 worker isolate로 넘겨 UI isolate에는 결과 대입만 남긴다.
  return _sharedSidecarFuture ??= rootBundle
      .load(kRouteMapOwnerLabelsAssetPath)
      .then(
        (data) => compute(
          _decodeNetworkMapOwnerLabelsSidecar,
          data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
        ),
      )
      .then((payload) {
        _sharedOwnerLabelsByRegionValue = payload.labels;
        _sharedOwnerLogoObstaclesByRegionValue = {
          for (final entry in payload.logoRects.entries)
            entry.key: [
              for (final r in entry.value)
                Rect.fromLTRB(r[0], r[1], r[2], r[3]),
            ],
        };
        return payload;
      });
}

Future<Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>>
loadNetworkMapOwnerLabelsByRegion() {
  return _loadNetworkMapOwnerSidecar().then((payload) => payload.labels);
}

Future<Map<String, List<Rect>>> loadNetworkMapOwnerLogoObstacleRectsByRegion() {
  return _loadNetworkMapOwnerSidecar().then(
    (payload) => {
      for (final entry in payload.logoRects.entries)
        entry.key: [
          for (final r in entry.value) Rect.fromLTRB(r[0], r[1], r[2], r[3]),
        ],
    },
  );
}

void invalidateNetworkMapOwnerLabelsLoad() {
  _sharedSidecarFuture = null;
}

@visibleForTesting
void resetNetworkMapOwnerLabelsCacheForTest() {
  _sharedSidecarFuture = null;
  _sharedOwnerLabelsByRegionValue = null;
  _sharedOwnerLogoObstaclesByRegionValue = null;
}

@visibleForTesting
void primeNetworkMapOwnerLabelsCacheForTest(
  Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> byRegion,
) {
  _sharedOwnerLabelsByRegionValue = byRegion;
  _sharedOwnerLogoObstaclesByRegionValue = const {};
  _sharedSidecarFuture = Future.value((
    labels: byRegion,
    logoRects: const <String, List<List<double>>>{},
  ));
}

@visibleForTesting
void primeNetworkMapOwnerLogoObstaclesCacheForTest(
  Map<String, List<Rect>> byRegion,
) {
  _sharedOwnerLogoObstaclesByRegionValue = byRegion;
}
