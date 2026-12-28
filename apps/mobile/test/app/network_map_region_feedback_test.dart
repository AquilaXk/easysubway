import 'package:clock/clock.dart';
import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/features/network_map/application/network_map_region_bridge.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _CapitalOnlyNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    final isCapital = region == null || region == '수도권' || region == '수도권권';
    if (!isCapital) {
      // 수도권 외 지역은 번들에 없어 데이터가 비어있음
      return const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '부산',
        lines: [],
        stations: [],
        edges: [],
        positionSources: [],
      );
    }
    return const NetworkMapData(
      regions: [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [
        NetworkMapLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A4E3',
          region: '수도권',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'station-sangnoksu',
          nameKo: '상록수',
          nameEn: 'Sangnoksu',
          region: '수도권',
          lineId: 'seoul-4',
          stationCode: '448',
          sequence: 1,
          position: NetworkMapPosition(
            x: 100,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test-src',
          ),
        ),
      ],
      edges: [],
      positionSources: [],
    );
  }
}

class _NationwideNetworkMapRepository
    implements NetworkMapRepository, StationSearchRepository {
  static const _regions = <NetworkMapRegion>[
    NetworkMapRegion(name: '광주권'),
    NetworkMapRegion(name: '대구권'),
    NetworkMapRegion(name: '대전권'),
    NetworkMapRegion(name: '부산권'),
    NetworkMapRegion(name: '수도권'),
  ];

  static String _normalizeRegion(String? region) {
    return switch (region?.trim()) {
      null || '' || '수도권' || '수도권권' => '수도권',
      '부산' || '부산권' => '부산권',
      '대구' || '대구권' => '대구권',
      '광주' || '광주권' => '광주권',
      '대전' || '대전권' => '대전권',
      final other => other,
    };
  }

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    final storedRegion = _normalizeRegion(region);
    final stationId = switch (storedRegion) {
      '부산권' => 'station-seomyeon',
      '대구권' => 'station-banwoldang',
      '광주권' => 'station-sangmu',
      '대전권' => 'station-city-hall',
      _ => 'station-sangnoksu',
    };
    final stationName = switch (storedRegion) {
      '부산권' => '서면',
      '대구권' => '반월당',
      '광주권' => '상무',
      '대전권' => '시청',
      _ => '상록수',
    };
    final lineIdForRegion = switch (storedRegion) {
      '부산권' => 'busan-1',
      '대구권' => 'daegu-1',
      '광주권' => 'gwangju-1',
      '대전권' => 'daejeon-1',
      _ => 'seoul-4',
    };
    return NetworkMapData(
      regions: _regions,
      selectedRegion: storedRegion,
      lines: [
        NetworkMapLine(
          id: lineIdForRegion,
          name: '$storedRegion 1호선',
          color: '#00A4E3',
          region: storedRegion,
        ),
      ],
      stations: [
        NetworkMapStation(
          id: stationId,
          nameKo: stationName,
          nameEn: stationId,
          region: storedRegion,
          lineId: lineIdForRegion,
          stationCode: '101',
          sequence: 1,
          position: const NetworkMapPosition(
            x: 100,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test-src',
          ),
        ),
      ],
      edges: const [],
      positionSources: const [
        NetworkMapPositionSource(
          id: 'test-src',
          name: 'Test source',
          licenseStatus: 'fixture-only',
        ),
      ],
    );
  }

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async {
    return [
      const StationSearchResult(
        id: 'station-sangnoksu',
        nameKo: '상록수',
        nameEn: 'Sangnoksu',
        region: '수도권',
        dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
        lastVerifiedAt: '2026-09-09',
        lines: [
          StationSearchLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A4E3',
            stationCode: '448',
          ),
        ],
      ),
    ];
  }

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];

  @override
  Future<StationDetail> getStationDetail(String stationId) =>
      throw UnimplementedError();

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];
}

class _NoMapDataNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    return NetworkMapData(
      regions: const [],
      selectedRegion: region ?? '수도권',
      lines: const [],
      stations: const [],
      edges: const [],
      positionSources: const [],
    );
  }
}

class _FixedCapitalLocationProvider implements CurrentLocationProvider {
  @override
  Future<bool> needsLocationPermissionRequest() async => false;

  @override
  Future<CurrentLocation> currentLocation() async {
    return CurrentLocation(
      latitude: 37.3028,
      longitude: 126.8664,
      accuracyMeters: 12,
      measuredAt: clock.now(),
    );
  }

  @override
  Future<bool> openLocationSettings() async => true;
}

class _InMemoryViewportRepository implements NetworkMapViewportRepository {
  _InMemoryViewportRepository({this.selectedRegion});

  String? selectedRegion;
  final Map<String, Rect> viewports = <String, Rect>{};

  @override
  Future<String?> loadSelectedRegion() async => selectedRegion;

  @override
  Future<void> saveSelectedRegion(String region) async {
    selectedRegion = region;
  }

  @override
  Future<Rect?> loadViewport(String region) async => viewports[region];

  @override
  Future<void> saveViewport({
    required String region,
    required Rect viewport,
  }) async {
    viewports[region] = viewport;
  }
}

void main() {
  testWidgets('데이터가 없는 지역은 지역 메뉴에 노출하지 않는다', (tester) async {
    final repository = _CapitalOnlyNetworkMapRepository();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: repository,
            routeDraftController: RouteDraftController(),
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('수도권'), findsWidgets);

    await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_수도권')),
      findsOneWidget,
    );
    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_부산')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_대구')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_광주')),
      findsNothing,
    );
    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_대전')),
      findsNothing,
    );
  });

  testWidgets('보유 지역이 비어 있으면 지역 메뉴에 수도권 한 개만 노출한다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: _NoMapDataNetworkMapRepository(),
            routeDraftController: RouteDraftController(),
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('수도권'), findsWidgets);

    await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_수도권')),
      findsOneWidget,
    );
    for (final region in const ['부산', '대구', '광주', '대전']) {
      expect(
        find.byKey(ValueKey('networkMapRegionMenuRow_$region')),
        findsNothing,
      );
    }
  });

  testWidgets('보유 지역이 빈 상태에서 미지원 지역을 요청하면 수도권을 유지하고 안내한다', (tester) async {
    final regionBridge = NetworkMapRegionBridge();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: _NoMapDataNetworkMapRepository(),
            routeDraftController: RouteDraftController(),
            regionBridge: regionBridge,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('수도권'), findsWidgets);

    regionBridge.selectRegion('부산');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('이 지역은 아직 노선도를 제공하지 않아요.'), findsOneWidget);
    expect(find.text('수도권'), findsWidgets);
  });

  testWidgets('지원하지 않는 지역으로 전환하면 결과 중심 안내를 제공한다', (tester) async {
    final repository = _CapitalOnlyNetworkMapRepository();
    final regionBridge = NetworkMapRegionBridge();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: repository,
            routeDraftController: RouteDraftController(),
            regionBridge: regionBridge,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('수도권'), findsWidgets);

    regionBridge.selectRegion('부산');
    // 스낵바는 4초만 보인다. 바탕 타일 굽기가 프레임을 요청하는 동안 pumpAndSettle은
    // 가짜 시계를 그만큼 밀어 스낵바가 사라진 뒤에 돌아오므로, 스낵바가 보이는 짧은
    // 시간만 돌린다.
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('이 지역은 아직 노선도를 제공하지 않아요.'), findsOneWidget);
    expect(find.text('수도권'), findsWidgets);
  });

  testWidgets('위치 권한이 허용되어 현재 위치가 수도권이어도 권역을 전환하면 선택 권역과 저장 상태가 즉시 유지된다', (
    tester,
  ) async {
    primeNetworkMapOwnerLabelsCacheForTest(const {});
    primeNetworkMapOwnerNodesCacheForTest(const {});
    addTearDown(() {
      resetNetworkMapOwnerLabelsCacheForTest();
      resetNetworkMapOwnerNodesCacheForTest();
    });

    final repository = _NationwideNetworkMapRepository();
    final viewportRepository = _InMemoryViewportRepository();
    final regionBridge = NetworkMapRegionBridge();
    final reportedLabels = <String>[];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: repository,
            stationSearchRepository: repository,
            locationProvider: _FixedCapitalLocationProvider(),
            viewportRepository: viewportRepository,
            regionBridge: regionBridge,
            onRegionLabelChanged: reportedLabels.add,
            routeDraftController: RouteDraftController(),
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    for (final (menuRowKey, expectedLabel, expectedStoredRegion) in const [
      ('networkMapRegionMenuRow_부산권', '부산', '부산권'),
      ('networkMapRegionMenuRow_대구권', '대구', '대구권'),
      ('networkMapRegionMenuRow_광주권', '광주', '광주권'),
      ('networkMapRegionMenuRow_대전권', '대전', '대전권'),
    ]) {
      await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey(menuRowKey)));
      await tester.pumpAndSettle();

      expect(
        find.descendant(
          of: find.byKey(const Key('networkMapRegionDropdown')),
          matching: find.text(expectedLabel),
        ),
        findsOneWidget,
      );
      expect(viewportRepository.selectedRegion, expectedStoredRegion);
      expect(reportedLabels.last, expectedLabel);
    }
  });

  testWidgets('저장된 비수도권 권역을 복원한 시작 경로에서 수도권 GPS가 저장 권역을 덮어쓰지 않는다', (
    tester,
  ) async {
    primeNetworkMapOwnerLabelsCacheForTest(const {});
    primeNetworkMapOwnerNodesCacheForTest(const {});
    addTearDown(() {
      resetNetworkMapOwnerLabelsCacheForTest();
      resetNetworkMapOwnerNodesCacheForTest();
    });

    final repository = _NationwideNetworkMapRepository();
    final viewportRepository = _InMemoryViewportRepository(
      selectedRegion: '광주권',
    );
    final reportedLabels = <String>[];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: repository,
            stationSearchRepository: repository,
            locationProvider: _FixedCapitalLocationProvider(),
            viewportRepository: viewportRepository,
            onRegionLabelChanged: reportedLabels.add,
            routeDraftController: RouteDraftController(),
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRegionDropdown')),
        matching: find.text('광주'),
      ),
      findsOneWidget,
    );
    expect(viewportRepository.selectedRegion, '광주권');
    expect(reportedLabels.last, '광주');
  });

  testWidgets('오너 노드 sidecar 로드 실패 시에도 NetworkMapScreen은 정상 초기화된다', (
    tester,
  ) async {
    final repository = _CapitalOnlyNetworkMapRepository();
    final routeDraftController = RouteDraftController();
    final reportedErrors = <FlutterErrorDetails>[];
    primeNetworkMapOwnerLabelsCacheForTest(const {});
    primeNetworkMapOwnerNodesCacheErrorForTest(
      Exception('sidecar load failed'),
    );
    addTearDown(() {
      resetNetworkMapOwnerLabelsCacheForTest();
      resetNetworkMapOwnerNodesCacheForTest();
    });

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: NetworkMapScreen(
              repository: repository,
              routeDraftController: routeDraftController,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    });

    expect(find.text('수도권'), findsWidgets);
    expect(reportedErrors, isNotEmpty);
  });

  testWidgets('노선도 초기 로드 실패 시 오류 화면을 표시하고 다시 시도하면 정상 로드한다', (tester) async {
    final repository = _FailOnceNetworkMapRepository();
    final routeDraftController = RouteDraftController();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NetworkMapScreen(
            repository: repository,
            routeDraftController: routeDraftController,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapRetryButton')), findsOneWidget);
    expect(find.text('노선도를 불러오지 못했어요'), findsOneWidget);
    expect(repository.calls, 1);

    await tester.tap(find.byKey(const Key('networkMapRetryButton')));
    await tester.pumpAndSettle();

    expect(repository.calls, 2);
    expect(find.byKey(const Key('networkMapRetryButton')), findsNothing);
    expect(find.text('수도권'), findsWidgets);
  });
}

class _FailOnceNetworkMapRepository extends _CapitalOnlyNetworkMapRepository {
  int calls = 0;

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    calls += 1;
    if (calls == 1) {
      throw StateError('transient map load failure');
    }
    return super.getNetworkMap(region: region, lineId: lineId);
  }
}
