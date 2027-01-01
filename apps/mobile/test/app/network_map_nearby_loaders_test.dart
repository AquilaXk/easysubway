import 'dart:async';

import 'package:clock/clock.dart';
import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_chrome_controls.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _seoulLine = StationSearchLine(
  id: 'seoul-2',
  name: '수도권 2호선',
  color: '#00A84D',
  stationCode: '222',
);

const _stationGangnam = StationSearchResult(
  id: 'station-gangnam',
  nameKo: '강남',
  nameEn: 'Gangnam',
  region: '수도권',
  dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
  lastVerifiedAt: '2026-09-09',
  lines: [_seoulLine],
);

const _stationYeoksam = StationSearchResult(
  id: 'station-yeoksam',
  nameKo: '역삼',
  nameEn: 'Yeoksam',
  region: '수도권',
  dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
  lastVerifiedAt: '2026-09-09',
  lines: [_seoulLine],
);

const _stationSeomyeon = StationSearchResult(
  id: 'station-seomyeon',
  nameKo: '서면',
  nameEn: 'Seomyeon',
  region: '부산',
  dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
  lastVerifiedAt: '2026-09-09',
  lines: [
    StationSearchLine(
      id: 'busan-1',
      name: '부산 1호선',
      color: '#F06A00',
      stationCode: '119',
    ),
  ],
);

const _stationUnknownRegion = StationSearchResult(
  id: 'station-jeju',
  nameKo: '제주',
  nameEn: 'Jeju',
  region: '제주',
  dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
  lastVerifiedAt: '2026-09-09',
  lines: [_seoulLine],
);

class _FakeNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    return const NetworkMapData(
      regions: [
        NetworkMapRegion(name: '수도권'),
        NetworkMapRegion(name: '부산권'),
      ],
      selectedRegion: '수도권',
      lines: [
        NetworkMapLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          region: '수도권',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'station-gangnam',
          nameKo: '강남',
          nameEn: 'Gangnam',
          region: '수도권',
          lineId: 'seoul-2',
          stationCode: '222',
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
        NetworkMapStation(
          id: 'station-yeoksam',
          nameKo: '역삼',
          nameEn: 'Yeoksam',
          region: '수도권',
          lineId: 'seoul-2',
          stationCode: '221',
          sequence: 2,
          position: NetworkMapPosition(
            x: 180,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test-src',
          ),
        ),
      ],
      edges: [
        NetworkMapEdge(
          id: 'edge-gangnam-yeoksam',
          fromStationId: 'station-gangnam',
          toStationId: 'station-yeoksam',
          lineId: 'seoul-2',
          accessibilityStatus: 'VERIFIED',
          reliabilityScore: 100,
        ),
      ],
      positionSources: [],
    );
  }
}

class _ConfigurableLocationProvider implements CurrentLocationProvider {
  _ConfigurableLocationProvider({
    this.needsPermission = true,
    this.onCurrentLocation,
  });

  final bool needsPermission;
  Future<CurrentLocation> Function()? onCurrentLocation;

  @override
  Future<bool> needsLocationPermissionRequest() async => needsPermission;

  @override
  Future<CurrentLocation> currentLocation() {
    final handler = onCurrentLocation;
    if (handler != null) {
      return handler();
    }
    return Future.value(
      CurrentLocation(
        latitude: 37.4979,
        longitude: 127.0276,
        accuracyMeters: 10,
        measuredAt: clock.now(),
      ),
    );
  }

  @override
  Future<bool> openLocationSettings() async => true;
}

class _ConfigurableStationSearchRepository implements StationSearchRepository {
  _ConfigurableStationSearchRepository({
    this.onSearchNearby,
    this.onSearchStations,
  });

  Future<List<StationSearchResult>> Function(CurrentLocation location)?
  onSearchNearby;
  Future<List<StationSearchResult>> Function(String query)? onSearchStations;

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async {
    final handler = onSearchNearby;
    if (handler != null) {
      return handler(location);
    }
    return const [_stationGangnam];
  }

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async {
    final handler = onSearchStations;
    if (handler != null) {
      return handler(query);
    }
    if (query == '역삼') {
      return const [_stationYeoksam];
    }
    return const [];
  }

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    final station = stationId == _stationYeoksam.id
        ? _stationYeoksam
        : _stationGangnam;
    return StationDetail(
      id: station.id,
      nameKo: station.nameKo,
      nameEn: station.nameEn,
      region: station.region,
      dataQualityLevel: station.dataQualityLevel,
      lastVerifiedAt: station.lastVerifiedAt,
      lines: station.lines,
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];
}

class _ConfigurableRealtimeRepository implements RealtimeRepository {
  _ConfigurableRealtimeRepository(this.onArrivals);

  final Future<RealtimeSnapshot> Function(RealtimeStationQuery query)
  onArrivals;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) =>
      onArrivals(query);
}

class _ConfigurableTimetableRepository implements StationTimetableRepository {
  _ConfigurableTimetableRepository(this.onLoadForDate);

  final Future<StationTimetable> Function({
    required String stationId,
    required String lineId,
    required DateTime date,
  })
  onLoadForDate;

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) => onLoadForDate(stationId: stationId, lineId: lineId, date: date);

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) => throw UnimplementedError();

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) => throw UnimplementedError();
}

class _InMemoryViewportRepository implements NetworkMapViewportRepository {
  @override
  Future<String?> loadSelectedRegion() async => null;

  @override
  Future<void> saveSelectedRegion(String region) async {}

  @override
  Future<Rect?> loadViewport(String region) async => null;

  @override
  Future<void> saveViewport({
    required String region,
    required Rect viewport,
  }) async {}
}

StationTimetable _sampleTimetable(String stationId) => StationTimetable(
  stationId: stationId,
  lineId: _seoulLine.id,
  dayType: StationTimetableDayType.weekday,
  directions: const [
    StationTimetableDirection(
      name: '내선',
      departures: [
        StationTimetableDeparture(
          directionName: '내선',
          seconds: 36000,
          destination: '성수',
        ),
      ],
    ),
  ],
);

void _primeCaches() {
  primeNetworkMapOwnerLabelsCacheForTest(const {});
  primeNetworkMapOwnerNodesCacheForTest(const {});
  addTearDown(() {
    resetNetworkMapOwnerLabelsCacheForTest();
    resetNetworkMapOwnerNodesCacheForTest();
  });
}

const _sbdLine = StationSearchLine(
  id: 'seoul-sbd',
  name: '신분당선',
  color: '#D4003B',
  stationCode: 'D07',
);

const _stationGangnamTwoLines = StationSearchResult(
  id: 'station-gangnam',
  nameKo: '강남',
  nameEn: 'Gangnam',
  region: '수도권',
  dataQualityLevel: 'VERIFIED_PUBLIC_DATA',
  lastVerifiedAt: '2026-09-09',
  lines: [_sbdLine, _seoulLine],
);

NetworkMapStation _mapStation(
  String id,
  String name,
  String lineId,
  int x, {
  int sequence = 1,
}) => NetworkMapStation(
  id: id,
  nameKo: name,
  nameEn: name,
  region: '수도권',
  lineId: lineId,
  stationCode: '',
  sequence: sequence,
  position: NetworkMapPosition(
    x: x,
    y: 100,
    labelDx: 0,
    labelDy: 0,
    upPath: '',
    downPath: '',
    sourceId: 'test-src',
  ),
);

NetworkMapEdge _mapEdge(
  String id,
  String fromStationId,
  String toStationId,
  String lineId,
) => NetworkMapEdge(
  id: id,
  fromStationId: fromStationId,
  toStationId: toStationId,
  lineId: lineId,
  accessibilityStatus: 'VERIFIED',
  reliabilityScore: 100,
);

class _TwoLineNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    return NetworkMapData(
      regions: const [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: const [
        NetworkMapLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          region: '수도권',
        ),
        NetworkMapLine(
          id: 'seoul-sbd',
          name: '신분당선',
          color: '#D4003B',
          region: '수도권',
        ),
      ],
      stations: [
        _mapStation('station-gangnam', '강남', 'seoul-2', 100, sequence: 2),
        _mapStation('station-gyodae', '교대', 'seoul-2', 20, sequence: 1),
        _mapStation('station-yeoksam', '역삼', 'seoul-2', 180, sequence: 3),
        _mapStation('station-sinnonhyeon', '신논현', 'seoul-sbd', 20),
        _mapStation('station-yangjae', '양재', 'seoul-sbd', 180),
      ],
      edges: [
        _mapEdge(
          'edge-gyodae-gangnam',
          'station-gyodae',
          'station-gangnam',
          'seoul-2',
        ),
        _mapEdge(
          'edge-gangnam-yeoksam',
          'station-gangnam',
          'station-yeoksam',
          'seoul-2',
        ),
        _mapEdge(
          'edge-sinnonhyeon-gangnam',
          'station-sinnonhyeon',
          'station-gangnam',
          'seoul-sbd',
        ),
        _mapEdge(
          'edge-gangnam-yangjae',
          'station-gangnam',
          'station-yangjae',
          'seoul-sbd',
        ),
      ],
      positionSources: const [],
    );
  }
}

void main() {
  group('주변역 위치 버튼 오류·차단·권역 가드', () {
    testWidgets('위치 제공자 없이 현재 위치 버튼을 누르면 안내 메시지를 표시한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pump();

      expect(find.text('현재 위치를 확인하지 못했어요.'), findsOneWidget);
    });

    testWidgets('위치 품질이 차단된 경우 차단 메시지를 표시한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final locationProvider = _ConfigurableLocationProvider(
        onCurrentLocation: () async => CurrentLocation(
          latitude: 37.4979,
          longitude: 127.0276,
          accuracyMeters: 2500,
          measuredAt: clock.now(),
        ),
      );

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            locationProvider: locationProvider,
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pump();

      expect(find.byType(NetworkMapLookupToast), findsOneWidget);
    });

    testWidgets('경로가 지정된 상태에서 다른 권역 GPS 결과를 받으면 지역 전환을 차단한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      draft.setOrigin(
        const RouteDraftStation(
          id: 'station-gangnam',
          nameKo: '강남',
          lineId: 'seoul-2',
        ),
      );
      final searchRepo = _ConfigurableStationSearchRepository(
        onSearchNearby: (_) async => const [_stationSeomyeon],
      );

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: searchRepo,
            locationProvider: _ConfigurableLocationProvider(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pump();

      expect(find.text('경로를 정한 뒤에는 지역을 바꿀 수 없어요.'), findsOneWidget);
    });

    testWidgets('지도 권역 목록에 없는 권역의 GPS 결과는 실패 안내를 표시한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final searchRepo = _ConfigurableStationSearchRepository(
        onSearchNearby: (_) async => const [_stationUnknownRegion],
      );

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: searchRepo,
            locationProvider: _ConfigurableLocationProvider(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pump();

      expect(find.text('주변 역을 불러오지 못했어요.'), findsOneWidget);
    });

    testWidgets('주변역 검색이 StationSearchException을 던지면 오류 문구를 표시한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final searchRepo = _ConfigurableStationSearchRepository(
        onSearchNearby: (_) async =>
            throw const StationSearchException('오프라인 주변 역 검색 실패'),
      );

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: searchRepo,
            locationProvider: _ConfigurableLocationProvider(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pump();

      expect(find.text('오프라인 주변 역 검색 실패'), findsOneWidget);
    });
  });

  group('초기 자동 주변역 포커스 예외 처리', () {
    testWidgets('초기 위치 조회 CurrentLocationException은 크래시 없이 무시한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      var called = false;

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            viewportRepository: _InMemoryViewportRepository(),
            locationProvider: _ConfigurableLocationProvider(
              needsPermission: false,
              onCurrentLocation: () async {
                called = true;
                throw const CurrentLocationException('위치 서비스 꺼짐');
              },
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(called, isTrue);
      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    });

    testWidgets('초기 주변역 검색 StationSearchException은 크래시 없이 무시한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      var called = false;

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(
              onSearchNearby: (_) async {
                called = true;
                throw const StationSearchException('주변역 검색 불가');
              },
            ),
            viewportRepository: _InMemoryViewportRepository(),
            locationProvider: _ConfigurableLocationProvider(
              needsPermission: false,
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(called, isTrue);
      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    });

    testWidgets('초기 위치 조회 일반 예외는 reportMobileError로 보고한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final locationCompleter = Completer<CurrentLocation>();
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              viewportRepository: _InMemoryViewportRepository(),
              locationProvider: _ConfigurableLocationProvider(
                needsPermission: false,
                onCurrentLocation: () => locationCompleter.future,
              ),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();
        locationCompleter.completeError(StateError('unexpected gps'));
        await tester.pump();
      });

      expect(reported, isNotEmpty);
    });
  });

  group('주변역 실시간·시간표 예외 및 stale/dispose 경합', () {
    testWidgets('실시간 일반 예외는 reportMobileError 후 unavailable로 정리한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final realtimeCompleter = Completer<RealtimeSnapshot>();
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              locationProvider: _ConfigurableLocationProvider(),
              realtimeRepository: _ConfigurableRealtimeRepository(
                (_) => realtimeCompleter.future,
              ),
              timetableRepository: _ConfigurableTimetableRepository(
                ({required stationId, required lineId, required date}) async =>
                    _sampleTimetable(stationId),
              ),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pump();
        realtimeCompleter.completeError(StateError('realtime boom'));
        await tester.pumpAndSettle();
      });

      expect(reported, isNotEmpty);
      expect(
        find.byKey(const Key('networkMapNearbyStationPanel')),
        findsOneWidget,
      );
    });

    testWidgets('실시간 unsupported 응답은 unavailable로 덮어쓰지 않고 시간표 기준으로 구분 표시한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            locationProvider: _ConfigurableLocationProvider(),
            realtimeRepository: _ConfigurableRealtimeRepository(
              (_) async => const RealtimeSnapshot(
                status: RealtimeSnapshotStatus.unsupported,
                message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
              ),
            ),
            timetableRepository: _ConfigurableTimetableRepository(
              ({required stationId, required lineId, required date}) async =>
                  _sampleTimetable(stationId),
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(
          const ValueKey('networkMapNearbyDataSourceToggleSegment-실시간'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('시간표 기준'), findsAtLeastNWidgets(1));
      expect(find.text('실시간 정보 없음'), findsNothing);
    });

    testWidgets('실시간 stale 응답은 도착이 비어도 최근 도착 정보와 기준 시각을 유지한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            locationProvider: _ConfigurableLocationProvider(),
            realtimeRepository: _ConfigurableRealtimeRepository(
              (_) async => const RealtimeSnapshot(
                status: RealtimeSnapshotStatus.stale,
                receivedAt: '2026-12-18T05:14:00Z',
                arrivals: [],
              ),
            ),
            timetableRepository: _ConfigurableTimetableRepository(
              ({required stationId, required lineId, required date}) async =>
                  _sampleTimetable(stationId),
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(
          const ValueKey('networkMapNearbyDataSourceToggleSegment-실시간'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('nearbyArrivalStaleNotice')), findsOneWidget);
      expect(find.text('최근 도착 정보'), findsOneWidget);
      expect(find.text('오후 2:14'), findsOneWidget);
    });

    testWidgets('주변역 실시간 조회 쿼리는 providerLineId를 싣지 않는다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final queries = <RealtimeStationQuery>[];

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            locationProvider: _ConfigurableLocationProvider(),
            realtimeRepository: _ConfigurableRealtimeRepository((query) async {
              queries.add(query);
              return const RealtimeSnapshot(
                status: RealtimeSnapshotStatus.fresh,
                receivedAt: '12:00:00',
                arrivals: [
                  RealtimeArrival(
                    lineId: 'seoul-2',
                    stationName: '강남',
                    destination: '성수',
                    direction: '내선',
                    trainNo: '2001',
                    message: '2분 후',
                    etaSeconds: 120,
                  ),
                ],
              );
            }),
            timetableRepository: _ConfigurableTimetableRepository(
              ({required stationId, required lineId, required date}) async =>
                  _sampleTimetable(stationId),
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();

      expect(queries, isNotEmpty);
      expect(queries.single.stationId, _stationGangnam.id);
      expect(queries.single.lineId, _seoulLine.id);
      expect(queries.single.providerLineId, isNull);
    });

    testWidgets('패널을 닫은 뒤 완료되는 실시간 예외·시간표 성공은 UI를 덮지 않고 in-flight만 정리한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final realtimeCompleter = Completer<RealtimeSnapshot>();
      final timetableCompleter = Completer<StationTimetable>();
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              locationProvider: _ConfigurableLocationProvider(),
              realtimeRepository: _ConfigurableRealtimeRepository(
                (_) => realtimeCompleter.future,
              ),
              timetableRepository: _ConfigurableTimetableRepository(
                ({required stationId, required lineId, required date}) =>
                    timetableCompleter.future,
              ),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pump();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsOneWidget,
        );

        await tester.tap(
          find.byKey(const Key('networkMapNearbyPanelCloseButton')),
        );
        await tester.pump();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsNothing,
        );

        realtimeCompleter.completeError(const RealtimeException('late fail'));
        timetableCompleter.complete(_sampleTimetable(_stationGangnam.id));
        await tester.pump();
      });

      expect(
        find.byKey(const Key('networkMapNearbyStationPanel')),
        findsNothing,
      );
      expect(reported, isEmpty);
    });

    testWidgets('패널을 닫은 뒤 도착하는 실시간 일반 예외는 보고만 하고 패널을 열지 않는다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final realtimeCompleter = Completer<RealtimeSnapshot>();
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              locationProvider: _ConfigurableLocationProvider(),
              realtimeRepository: _ConfigurableRealtimeRepository(
                (_) => realtimeCompleter.future,
              ),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pump();
        await tester.tap(
          find.byKey(const Key('networkMapNearbyPanelCloseButton')),
        );
        await tester.pump();

        realtimeCompleter.completeError(StateError('stale boom'));
        await tester.pump();
      });

      expect(reported, isNotEmpty);
      expect(
        find.byKey(const Key('networkMapNearbyStationPanel')),
        findsNothing,
      );
    });

    testWidgets('화면 dispose 후 완료되는 실시간·시간표 요청은 setState 없이 안전히 종료한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final realtimeCompleter = Completer<RealtimeSnapshot>();
      final timetableCompleter = Completer<StationTimetable>();
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              locationProvider: _ConfigurableLocationProvider(),
              realtimeRepository: _ConfigurableRealtimeRepository(
                (_) => realtimeCompleter.future,
              ),
              timetableRepository: _ConfigurableTimetableRepository(
                ({required stationId, required lineId, required date}) =>
                    timetableCompleter.future,
              ),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pump();

        // 화면을 트리에서 제거해 mounted == false 상태를 만든다.
        await tester.pumpWidget(const MaterialApp(home: SizedBox.shrink()));
        await tester.pump();

        realtimeCompleter.completeError(StateError('disposed realtime'));
        timetableCompleter.completeError(StateError('disposed timetable'));
        await tester.pump();
      });

      expect(reported.length, 2);
    });
  });

  group('주변역 패널 인접역 탭 전환 (_selectNearbyNeighborStation)', () {
    testWidgets('접힌 패널에서 다음역을 탭하면 패널을 확장하며 해당 역으로 전환한다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(),
            locationProvider: _ConfigurableLocationProvider(),
            timetableRepository: _ConfigurableTimetableRepository(
              ({required stationId, required lineId, required date}) async =>
                  _sampleTimetable(stationId),
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
        findsNothing,
      );

      await tester.tap(find.text('역삼'));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('nearbyStationDetailHost-station-yeoksam')),
        findsOneWidget,
      );
    });

    testWidgets('인접역 해석 예외는 reportMobileError로 보고하고 기존 패널을 유지한다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final reported = <FlutterErrorDetails>[];

      await runWithMobileErrorReporter(reported.add, () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(
                onSearchStations: (_) async =>
                    throw StateError('neighbor lookup error'),
              ),
              locationProvider: _ConfigurableLocationProvider(),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pumpAndSettle();
        await tester.tap(find.text('역삼'));
        await tester.pump();
      });

      expect(reported, isNotEmpty);
      expect(
        find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
        findsNothing,
      );
    });

    testWidgets('인접역 해석 중 패널을 닫으면 늦은 응답이 패널을 다시 열지 않는다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final searchCompleter = Completer<List<StationSearchResult>>();

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(
              onSearchStations: (_) => searchCompleter.future,
            ),
            locationProvider: _ConfigurableLocationProvider(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      await tester.tap(find.text('역삼'));
      await tester.pump();

      await tester.tap(
        find.byKey(const Key('networkMapNearbyPanelCloseButton')),
      );
      await tester.pump();

      searchCompleter.complete(const [_stationYeoksam]);
      await tester.pump();

      expect(
        find.byKey(const Key('networkMapNearbyStationPanel')),
        findsNothing,
      );
    });

    testWidgets('인접역 검색 결과가 일치하지 않으면 패널을 전환하지 않는다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _FakeNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(
              onSearchStations: (_) async => const [],
            ),
            locationProvider: _ConfigurableLocationProvider(),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      await tester.tap(find.text('역삼'));
      await tester.pump();

      expect(
        find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
        findsNothing,
      );
    });

    testWidgets('이전 역 시간표의 늦은 ServerConnectionException이 새 역의 시간표를 덮지 않는다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);
      final gangnamTimetable = Completer<StationTimetable>();

      await withClock(Clock.fixed(DateTime.utc(2026, 9, 9, 0, 0)), () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(
                onSearchStations: (_) async => const [_stationYeoksam],
              ),
              locationProvider: _ConfigurableLocationProvider(),
              timetableRepository: _ConfigurableTimetableRepository(({
                required stationId,
                required lineId,
                required date,
              }) {
                if (stationId == _stationGangnam.id) {
                  return gangnamTimetable.future;
                }
                return Future.value(_sampleTimetable(stationId));
              }),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        // 1) 강남 패널 열기 (강남 시간표 요청 pending)
        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pump();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsOneWidget,
        );

        // 2) 인접역(역삼)으로 전환해 역삼 시간표(성수행)가 먼저 표시된다.
        await tester.tap(find.text('역삼'));
        await tester.pumpAndSettle();
        expect(find.textContaining('성수'), findsWidgets);

        // 3) 이전 강남 시간표가 늦게 ServerConnectionException으로 실패해도 역삼 시간표를 유지한다.
        gangnamTimetable.completeError(
          const ServerConnectionException('stale timeout'),
        );
        await tester.pump();
        expect(find.textContaining('성수'), findsWidgets);
      });
    });

    testWidgets('현재 역 시간표가 ServerConnectionException으로 실패하면 시간표 표시를 비운다', (
      tester,
    ) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await withClock(Clock.fixed(DateTime.utc(2026, 9, 9, 0, 0)), () async {
        await tester.pumpWidget(
          MaterialApp(
            home: NetworkMapScreen(
              repository: _FakeNetworkMapRepository(),
              stationSearchRepository: _ConfigurableStationSearchRepository(),
              locationProvider: _ConfigurableLocationProvider(),
              timetableRepository: _ConfigurableTimetableRepository(({
                required stationId,
                required lineId,
                required date,
              }) async {
                throw const ServerConnectionException('active timeout');
              }),
              routeDraftController: draft,
              onOpenStationSearch: (_, _) {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byType(NetworkMapCurrentLocationButton));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsOneWidget,
        );
        expect(find.textContaining('성수'), findsNothing);
      });
    });

    testWidgets('주변역 패널에서 고른 노선 탭을 전체 시간표 초기 노선으로 넘긴다', (tester) async {
      _primeCaches();
      final draft = RouteDraftController();
      addTearDown(draft.dispose);

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _TwoLineNetworkMapRepository(),
            stationSearchRepository: _ConfigurableStationSearchRepository(
              onSearchNearby: (_) async => const [_stationGangnamTwoLines],
            ),
            locationProvider: _ConfigurableLocationProvider(
              needsPermission: false,
            ),
            timetableRepository: _ConfigurableTimetableRepository(
              ({required stationId, required lineId, required date}) async =>
                  StationTimetable(
                    stationId: stationId,
                    lineId: lineId,
                    dayType: StationTimetableDayType.weekday,
                    directions: const [
                      StationTimetableDirection(
                        name: '상행',
                        departures: [
                          StationTimetableDeparture(
                            directionName: '상행',
                            seconds: 36000,
                            destination: '성수',
                          ),
                        ],
                      ),
                    ],
                  ),
            ),
            routeDraftController: draft,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.byType(NetworkMapCurrentLocationButton));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-2')));
      await tester.pumpAndSettle();
      expect(find.text('상행 방면'), findsOneWidget);

      await tester.tap(find.text('상행 방면'));
      await tester.pumpAndSettle();

      final selectedTab = tester.widget<ChoiceChip>(
        find.byKey(const Key('stationTimetableLine-seoul-2')),
      );
      expect(selectedTab.selected, isTrue);
      expect(find.text('교대 방향'), findsOneWidget);
      expect(find.text('신논현 방향'), findsNothing);
    });
  });
}
