import 'dart:async' show unawaited;
import 'dart:convert' show utf8;
import 'dart:typed_data' show Uint8List;

import 'package:flutter/foundation.dart' show compute, visibleForTesting;
import 'package:flutter/services.dart' show AssetBundle, rootBundle;

import '../domain/route_map_owner_nodes.dart';

Future<Map<String, RouteMapOwnerNodesLookup>>? _sharedOwnerNodesByRegionFuture;
bool _hasFailedRetainedNodesPrefetch = false;

Map<String, RouteMapOwnerNodesLookup>? _sharedOwnerNodesByRegionValue;

Object? _sharedOwnerNodesByRegionError;

StackTrace? _sharedOwnerNodesByRegionStackTrace;

Map<String, RouteMapOwnerNodesLookup>? get cachedNetworkMapOwnerNodesByRegion =>
    _sharedOwnerNodesByRegionValue;

Map<String, RouteMapOwnerNodesLookup> _decodeNetworkMapOwnerNodesSidecar(
  Uint8List bytes,
) {
  return routeMapOwnerNodesByRegionFrom(utf8.decode(bytes));
}

Future<Map<String, RouteMapOwnerNodesLookup>> _loadNetworkMapOwnerNodesSidecar({
  AssetBundle? bundle,
  bool retainFailureForConsumer = false,
}) {
  if (_sharedOwnerNodesByRegionError != null) {
    return Future<Map<String, RouteMapOwnerNodesLookup>>.error(
      _sharedOwnerNodesByRegionError!,
      _sharedOwnerNodesByRegionStackTrace,
    );
  }
  final existing = _sharedOwnerNodesByRegionFuture;
  if (existing != null) {
    return existing;
  }
  final activeBundle = bundle ?? rootBundle;
  late final Future<Map<String, RouteMapOwnerNodesLookup>> pending;
  pending = activeBundle
      .load(kRouteMapOwnerNodesAssetPath)
      .then(
        (data) => compute(
          _decodeNetworkMapOwnerNodesSidecar,
          data.buffer.asUint8List(data.offsetInBytes, data.lengthInBytes),
        ),
      )
      .then((byRegion) {
        _sharedOwnerNodesByRegionValue = byRegion;
        _hasFailedRetainedNodesPrefetch = false;
        return byRegion;
      })
      .catchError((Object error, StackTrace stackTrace) {
        if (identical(_sharedOwnerNodesByRegionFuture, pending)) {
          if (retainFailureForConsumer) {
            _hasFailedRetainedNodesPrefetch = true;
          } else {
            _sharedOwnerNodesByRegionFuture = null;
          }
        }
        Error.throwWithStackTrace(error, stackTrace);
      });
  _hasFailedRetainedNodesPrefetch = false;
  _sharedOwnerNodesByRegionFuture = pending;
  return pending;
}

Future<Map<String, RouteMapOwnerNodesLookup>> loadNetworkMapOwnerNodesByRegion({
  @visibleForTesting AssetBundle? bundle,
}) {
  return _loadNetworkMapOwnerNodesSidecar(bundle: bundle);
}

/// 화면 마운트 시점의 선행 로드. 실패해도 첫 캔버스 소비자가 같은 시도의 오류를
/// 리포팅하고 [invalidateNetworkMapOwnerNodesLoad]로 비울 때까지 Future를 유지한다.
void prefetchNetworkMapOwnerNodesSidecar({
  @visibleForTesting AssetBundle? bundle,
}) {
  if (_sharedOwnerNodesByRegionFuture != null ||
      _sharedOwnerNodesByRegionError != null) {
    return;
  }
  unawaited(
    _loadNetworkMapOwnerNodesSidecar(
      bundle: bundle,
      retainFailureForConsumer: true,
    ).catchError(
      (Object _, StackTrace _) => const <String, RouteMapOwnerNodesLookup>{},
    ),
  );
}

void invalidateNetworkMapOwnerNodesLoad() {
  _sharedOwnerNodesByRegionFuture = null;
  _hasFailedRetainedNodesPrefetch = false;
  _sharedOwnerNodesByRegionError = null;
  _sharedOwnerNodesByRegionStackTrace = null;
}

void clearFailedNetworkMapOwnerNodesPrefetch() {
  if (_hasFailedRetainedNodesPrefetch) {
    invalidateNetworkMapOwnerNodesLoad();
  }
}

@visibleForTesting
void resetNetworkMapOwnerNodesCacheForTest() {
  _sharedOwnerNodesByRegionFuture = null;
  _hasFailedRetainedNodesPrefetch = false;
  _sharedOwnerNodesByRegionValue = null;
  _sharedOwnerNodesByRegionError = null;
  _sharedOwnerNodesByRegionStackTrace = null;
}

@visibleForTesting
void primeNetworkMapOwnerNodesCacheForTest(
  Map<String, RouteMapOwnerNodesLookup> byRegion,
) {
  _sharedOwnerNodesByRegionFuture = Future.value(byRegion);
  _sharedOwnerNodesByRegionValue = byRegion;
  _sharedOwnerNodesByRegionError = null;
  _sharedOwnerNodesByRegionStackTrace = null;
}

@visibleForTesting
void primeNetworkMapOwnerNodesCacheErrorForTest(
  Object error, [
  StackTrace? stackTrace,
]) {
  _sharedOwnerNodesByRegionFuture = null;
  _sharedOwnerNodesByRegionValue = null;
  _sharedOwnerNodesByRegionError = error;
  _sharedOwnerNodesByRegionStackTrace = stackTrace;
}
