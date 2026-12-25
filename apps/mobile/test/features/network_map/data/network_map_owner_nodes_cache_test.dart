import 'dart:convert' show utf8;
import 'dart:typed_data' show ByteData, Uint8List;

import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/route_map_owner_nodes.dart';
import 'package:flutter/services.dart' show CachingAssetBundle;
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('network_map_owner_nodes_cache', () {
    tearDown(resetNetworkMapOwnerNodesCacheForTest);

    test('cache state management works correctly', () {
      expect(cachedNetworkMapOwnerNodesByRegion, isNull);

      final mockLookup = RouteMapOwnerNodesLookup(
        entries: const [
          RouteMapOwnerNodeEntry(
            stationId: 's1',
            lineId: 'l1',
            name: '역1',
            x: 10,
            y: 20,
          ),
        ],
      );
      final mockData = {'수도권': mockLookup};

      primeNetworkMapOwnerNodesCacheForTest(mockData);
      expect(cachedNetworkMapOwnerNodesByRegion, isNotNull);
      expect(cachedNetworkMapOwnerNodesByRegion?['수도권']?.entries.length, 1);

      invalidateNetworkMapOwnerNodesLoad();
      expect(cachedNetworkMapOwnerNodesByRegion, isNotNull);

      resetNetworkMapOwnerNodesCacheForTest();
      expect(cachedNetworkMapOwnerNodesByRegion, isNull);

      primeNetworkMapOwnerNodesCacheErrorForTest(Exception('primed error'));
      expect(cachedNetworkMapOwnerNodesByRegion, isNull);
      expect(loadNetworkMapOwnerNodesByRegion(), throwsA(isA<Exception>()));
    });

    test(
      'loadNetworkMapOwnerNodesByRegion parses asset pack correctly',
      () async {
        final byRegion = await loadNetworkMapOwnerNodesByRegion();
        expect(byRegion, isNotEmpty);
        expect(byRegion.containsKey('seoul'), isTrue);
        expect(byRegion['seoul']!.isNotEmpty, isTrue);
        expect(cachedNetworkMapOwnerNodesByRegion, isNotNull);

        // Subsequent call reuses cached future
        final cachedAgain = await loadNetworkMapOwnerNodesByRegion();
        expect(identical(byRegion, cachedAgain), isTrue);
      },
    );

    test('노드 캐시 로드 실패 시 공유 Future를 비워 다음 호출에서 복구된다', () async {
      final failing = _FlakyAssetBundle(fail: true, payload: '{}');
      await expectLater(
        loadNetworkMapOwnerNodesByRegion(bundle: failing),
        throwsStateError,
      );

      final recovering = _FlakyAssetBundle(
        fail: false,
        payload:
            '{"regions":{"seoul":[{"stationId":"s1","lineId":"l1","name":"역1","x":1,"y":2}]}}',
      );
      final loaded = await loadNetworkMapOwnerNodesByRegion(bundle: recovering);
      expect(loaded['seoul']?.entries.length, 1);
    });

    test('노드 선행 로드 실패는 첫 소비자가 같은 실패를 관찰하고 invalidate 뒤 다음 호출에서 복구된다', () async {
      final failing = _FlakyAssetBundle(fail: true, payload: '{}');
      prefetchNetworkMapOwnerNodesSidecar(bundle: failing);
      prefetchNetworkMapOwnerNodesSidecar(bundle: failing);
      await expectLater(
        loadNetworkMapOwnerNodesByRegion(bundle: failing),
        throwsStateError,
      );
      expect(failing.loadCount, 1);

      invalidateNetworkMapOwnerNodesLoad();
      final recovering = _FlakyAssetBundle(
        fail: false,
        payload:
            '{"regions":{"seoul":[{"stationId":"s1","lineId":"l1","name":"역1","x":1,"y":2}]}}',
      );
      final loaded = await loadNetworkMapOwnerNodesByRegion(bundle: recovering);
      expect(recovering.loadCount, 1);
      expect(loaded['seoul']?.entries.length, 1);
    });

    test(
      '노드 선행 로드 실패 후 소비 전 dispose되면 clearFailedNetworkMapOwnerNodesPrefetch가 비운다',
      () async {
        final failing = _FlakyAssetBundle(fail: true, payload: '{}');
        prefetchNetworkMapOwnerNodesSidecar(bundle: failing);
        await Future<void>.delayed(Duration.zero);
        clearFailedNetworkMapOwnerNodesPrefetch();

        final recovering = _FlakyAssetBundle(
          fail: false,
          payload:
              '{"regions":{"seoul":[{"stationId":"s1","lineId":"l1","name":"역1","x":1,"y":2}]}}',
        );
        final loaded = await loadNetworkMapOwnerNodesByRegion(
          bundle: recovering,
        );
        expect(recovering.loadCount, 1);
        expect(loaded['seoul']?.entries.length, 1);
      },
    );
  });

  group('network_map_owner_labels_cache', () {
    tearDown(resetNetworkMapOwnerLabelsCacheForTest);

    test('라벨·로고 장애물 캐시는 동일 Map을 재사용하고 실패 후 다음 호출에서 재시도한다', () async {
      final failing = _FlakyAssetBundle(fail: true, payload: '{}');
      await expectLater(
        loadNetworkMapOwnerLabelsByRegion(bundle: failing),
        throwsStateError,
      );

      const validSidecar = '''
      {
        "regions": {
          "seoul": [
            {"station": "시청", "role": "transfer", "x": 10.0, "y": 20.0, "anchor": "start", "fontSizePx": 13.0}
          ]
        },
        "logoObstacles": {
          "seoul": [{"x": 100, "y": 200, "halfWidth": 10, "halfHeight": 5}]
        }
      }
      ''';
      final recovering = _FlakyAssetBundle(fail: false, payload: validSidecar);
      final logosBefore = await loadNetworkMapOwnerLogoObstacleRectsByRegion(
        bundle: recovering,
      );
      final logosAfter = await loadNetworkMapOwnerLogoObstacleRectsByRegion(
        bundle: recovering,
      );
      final labels = await loadNetworkMapOwnerLabelsByRegion(
        bundle: recovering,
      );
      expect(recovering.loadCount, 1);
      expect(identical(logosBefore, logosAfter), isTrue);
      expect(
        identical(logosBefore, cachedNetworkMapOwnerLogoObstaclesByRegion),
        isTrue,
      );
      expect(labels['seoul']?['시청']?.single.role, 'transfer');
    });

    test('라벨 선행 로드 실패는 첫 소비자와 공유해 중복 로드를 막고 invalidate 뒤 복구된다', () async {
      final failing = _FlakyAssetBundle(fail: true, payload: '{}');
      prefetchNetworkMapOwnerLabelsSidecar(bundle: failing);
      prefetchNetworkMapOwnerLabelsSidecar(bundle: failing);
      await expectLater(
        loadNetworkMapOwnerLabelsByRegion(bundle: failing),
        throwsStateError,
      );
      await expectLater(
        loadNetworkMapOwnerLogoObstacleRectsByRegion(bundle: failing),
        throwsStateError,
      );
      expect(failing.loadCount, 1);

      invalidateNetworkMapOwnerLabelsLoad();
      const validSidecar = '''
      {
        "regions": {
          "seoul": [
            {"station": "시청", "role": "transfer", "x": 10.0, "y": 20.0, "anchor": "start", "fontSizePx": 13.0}
          ]
        },
        "logoObstacles": {
          "seoul": [{"x": 100, "y": 200, "halfWidth": 10, "halfHeight": 5}]
        }
      }
      ''';
      final recovering = _FlakyAssetBundle(fail: false, payload: validSidecar);
      final labels = await loadNetworkMapOwnerLabelsByRegion(
        bundle: recovering,
      );
      expect(recovering.loadCount, 1);
      expect(labels['seoul']?['시청']?.single.role, 'transfer');
    });

    test(
      '라벨 선행 로드 실패 후 소비 전 dispose되면 clearFailedNetworkMapOwnerLabelsPrefetch가 비운다',
      () async {
        final failing = _FlakyAssetBundle(fail: true, payload: '{}');
        prefetchNetworkMapOwnerLabelsSidecar(bundle: failing);
        await Future<void>.delayed(Duration.zero);
        clearFailedNetworkMapOwnerLabelsPrefetch();

        const validSidecar = '''
      {
        "regions": {
          "seoul": [
            {"station": "시청", "role": "transfer", "x": 10.0, "y": 20.0, "anchor": "start", "fontSizePx": 13.0}
          ]
        },
        "logoObstacles": {
          "seoul": [{"x": 100, "y": 200, "halfWidth": 10, "halfHeight": 5}]
        }
      }
      ''';
        final recovering = _FlakyAssetBundle(
          fail: false,
          payload: validSidecar,
        );
        final labels = await loadNetworkMapOwnerLabelsByRegion(
          bundle: recovering,
        );
        expect(recovering.loadCount, 1);
        expect(labels['seoul']?['시청']?.single.role, 'transfer');
      },
    );

    test('기본 rootBundle 경로로 번들 라벨·로고 장애물 sidecar를 로드한다', () async {
      final labels = await loadNetworkMapOwnerLabelsByRegion();
      final logos = await loadNetworkMapOwnerLogoObstacleRectsByRegion();
      expect(labels['seoul'], isNotEmpty);
      expect(logos, isNotEmpty);
    });
  });
}

class _FlakyAssetBundle extends CachingAssetBundle {
  _FlakyAssetBundle({required this.fail, required this.payload});

  final bool fail;
  final String payload;
  int loadCount = 0;

  @override
  Future<ByteData> load(String key) async {
    loadCount++;
    if (fail) {
      throw StateError('transient bundle failure');
    }
    return ByteData.sublistView(Uint8List.fromList(utf8.encode(payload)));
  }
}
