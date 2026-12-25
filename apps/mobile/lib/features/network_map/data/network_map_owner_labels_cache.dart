import 'dart:async' show unawaited;
import 'dart:convert' show utf8;
import 'dart:typed_data' show Uint8List;
import 'dart:ui' show Rect;

import 'package:flutter/foundation.dart' show compute, visibleForTesting;
import 'package:flutter/services.dart' show AssetBundle, rootBundle;

import '../domain/route_map_owner_labels.dart';

typedef _DecodedOwnerLabelsSidecar = ({
  Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> labels,
  Map<String, List<Rect>> logoObstacles,
});

// 5권역 결합 sidecar는 process 생애주기 동안 바뀌지 않으므로 한 번의 Future를
// 공유한다. 로드 실패 시 Future만 비워 다음 마운트에서 재시도한다.
Future<_DecodedOwnerLabelsSidecar>? _sharedSidecarFuture;
bool _hasFailedRetainedSidecarPrefetch = false;

// 완료된 값은 캔버스 첫 build가 동기로 읽어 초기 카메라 줌 팝을 피한다.
Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>?
_sharedOwnerLabelsByRegionValue;
Map<String, List<Rect>>? _sharedOwnerLogoObstaclesByRegionValue;

Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>?
get cachedNetworkMapOwnerLabelsByRegion => _sharedOwnerLabelsByRegionValue;

Map<String, List<Rect>>? get cachedNetworkMapOwnerLogoObstaclesByRegion =>
    _sharedOwnerLogoObstaclesByRegionValue;

_DecodedOwnerLabelsSidecar _decodeNetworkMapOwnerLabelsSidecar(
  Uint8List bytes,
) {
  return parseRouteMapOwnerLabelsSidecarFrom(utf8.decode(bytes));
}

Future<_DecodedOwnerLabelsSidecar> _loadNetworkMapOwnerSidecar({
  AssetBundle? bundle,
  bool clearOnError = true,
}) {
  final existing = _sharedSidecarFuture;
  if (existing != null) {
    return existing;
  }
  // 바이트만 읽고(rootBundle.load는 compute를 타지 않는다) 디코드·파싱 전체를
  // 한 번의 worker isolate로 넘겨 UI isolate에는 결과 대입만 남긴다.
  final activeBundle = bundle ?? rootBundle;
  late final Future<_DecodedOwnerLabelsSidecar> pending;
  pending = activeBundle
      .load(kRouteMapOwnerLabelsAssetPath)
      .then(
        (data) => compute(
          _decodeNetworkMapOwnerLabelsSidecar,
          data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
        ),
      )
      .then((payload) {
        _sharedOwnerLabelsByRegionValue = payload.labels;
        _sharedOwnerLogoObstaclesByRegionValue = payload.logoObstacles;
        _hasFailedRetainedSidecarPrefetch = false;
        return payload;
      })
      .catchError((Object error, StackTrace stackTrace) {
        if (identical(_sharedSidecarFuture, pending)) {
          if (clearOnError) {
            _sharedSidecarFuture = null;
          } else {
            _hasFailedRetainedSidecarPrefetch = true;
          }
        }
        Error.throwWithStackTrace(error, stackTrace);
      });
  _hasFailedRetainedSidecarPrefetch = false;
  _sharedSidecarFuture = pending;
  return pending;
}

/// 화면 마운트 선행 로드용 진입점.
/// 실패 시 공유 Future를 즉시 비우지 않아 곧이어 마운트되는 캔버스가 동일 시도의
/// 결과를 받아 1회만 보고·무효화하도록 보장한다.
Future<Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>>
prefetchNetworkMapOwnerLabelsByRegion({
  @visibleForTesting AssetBundle? bundle,
}) {
  return _loadNetworkMapOwnerSidecar(
    bundle: bundle,
    clearOnError: false,
  ).then((payload) => payload.labels);
}

/// 화면 마운트 시점의 선행 로드 래퍼.
/// 이미 진행 중이거나 실패가 유지된 Future가 있으면 중복 호출을 생략하고,
/// 실패해도 첫 캔버스 소비자가 같은 시도의 오류를 리포팅·무효화하거나
/// [clearFailedNetworkMapOwnerLabelsPrefetch]가 비울 때까지 Future를 유지한다.
void prefetchNetworkMapOwnerLabelsSidecar({
  @visibleForTesting AssetBundle? bundle,
}) {
  if (_sharedSidecarFuture != null) {
    return;
  }
  unawaited(
    prefetchNetworkMapOwnerLabelsByRegion(bundle: bundle).catchError(
      (Object _, StackTrace _) =>
          const <String, Map<String, List<RouteMapOwnerLabelEntry>>>{},
    ),
  );
}

Future<Map<String, Map<String, List<RouteMapOwnerLabelEntry>>>>
loadNetworkMapOwnerLabelsByRegion({@visibleForTesting AssetBundle? bundle}) {
  return _loadNetworkMapOwnerSidecar(
    bundle: bundle,
  ).then((payload) => payload.labels);
}

Future<Map<String, List<Rect>>> loadNetworkMapOwnerLogoObstacleRectsByRegion({
  @visibleForTesting AssetBundle? bundle,
}) {
  final cached = _sharedOwnerLogoObstaclesByRegionValue;
  if (cached != null) {
    return Future<Map<String, List<Rect>>>.value(cached);
  }
  return _loadNetworkMapOwnerSidecar(
    bundle: bundle,
  ).then((payload) => payload.logoObstacles);
}

void invalidateNetworkMapOwnerLabelsLoad() {
  _sharedSidecarFuture = null;
  _hasFailedRetainedSidecarPrefetch = false;
}

void clearFailedNetworkMapOwnerLabelsPrefetch() {
  if (_hasFailedRetainedSidecarPrefetch) {
    invalidateNetworkMapOwnerLabelsLoad();
  }
}

@visibleForTesting
void resetNetworkMapOwnerLabelsCacheForTest() {
  _sharedSidecarFuture = null;
  _hasFailedRetainedSidecarPrefetch = false;
  _sharedOwnerLabelsByRegionValue = null;
  _sharedOwnerLogoObstaclesByRegionValue = null;
}

@visibleForTesting
void primeNetworkMapOwnerLabelsCacheForTest(
  Map<String, Map<String, List<RouteMapOwnerLabelEntry>>> byRegion,
) {
  _sharedOwnerLabelsByRegionValue = byRegion;
  _sharedOwnerLogoObstaclesByRegionValue = const <String, List<Rect>>{};
  _sharedSidecarFuture = Future.value((
    labels: byRegion,
    logoObstacles: const <String, List<Rect>>{},
  ));
}

@visibleForTesting
void primeNetworkMapOwnerLogoObstaclesCacheForTest(
  Map<String, List<Rect>> byRegion,
) {
  _sharedOwnerLogoObstaclesByRegionValue = byRegion;
}
