import 'dart:async';

import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('StationDetailScreen은 앱 라이프사이클 변화 시 실시간 폴링을 중단 및 재개한다', (
    tester,
  ) async {
    final searchRepo = _FakeStationSearchRepository();
    const reportRepo = UnavailableFacilityReportRepository();
    final realtimeRepo = _FakeRealtimeRepository();

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: searchRepo,
            reportRepository: reportRepo,
            realtimeRepository: realtimeRepo,
            stationId: 'station-sangnoksu',
          ),
        ),
      ),
    );

    // Initial load
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationDetailAppBar')), findsOneWidget);
    expect(find.text('상록수'), findsOneWidget);

    // Lifecycle paused -> stop polling
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();

    // Lifecycle inactive -> stop polling
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();

    // Lifecycle hidden -> stop polling
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    await tester.pump();

    // Lifecycle resumed -> resume polling
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
  });

  testWidgets(
    'showStationDetailSheet는 Android edge-to-edge 상태바 상단 inset을 보존해 AppBar가 겹치지 않는다',
    (tester) async {
      const dpr = 3.0;
      const statusBarHeight = 38.0;
      tester.view.devicePixelRatio = dpr;
      tester.view.physicalSize = const Size(390 * dpr, 844 * dpr);
      tester.view.padding = const FakeViewPadding(top: statusBarHeight * dpr);
      tester.view.viewPadding = const FakeViewPadding(
        top: statusBarHeight * dpr,
      );
      addTearDown(tester.view.reset);

      final searchRepo = _FakeStationSearchRepository();
      const reportRepo = UnavailableFacilityReportRepository();
      final realtimeRepo = _FakeRealtimeRepository();

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            // AppBar가 있는 화면의 body(예: 경로 찾기·역 검색) 안에서 호출해
            // 호출 측 context의 상단 padding이 이미 제거된 실제 기기 조건을 재현한다.
            appBar: AppBar(title: const Text('경로 찾기')),
            body: Builder(
              builder: (bodyContext) {
                return Center(
                  child: ElevatedButton(
                    onPressed: () {
                      unawaited(
                        showStationDetailSheet<void>(
                          context: bodyContext,
                          repository: searchRepo,
                          reportRepository: reportRepo,
                          realtimeRepository: realtimeRepo,
                          stationId: 'station-sangnoksu',
                        ),
                      );
                    },
                    child: const Text('열기'),
                  ),
                );
              },
            ),
          ),
        ),
      );

      await tester.tap(find.text('열기'));
      await tester.pumpAndSettle();

      final appBarRect = tester.getRect(
        find.byKey(const Key('stationDetailAppBar')),
      );
      final closeButtonRect = tester.getRect(
        find.byKey(const Key('stationDetailCloseButton')),
      );
      final refreshButtonRect = tester.getRect(
        find.byKey(const Key('stationDetailRefreshButton')),
      );
      final stationNameRect = tester.getRect(find.text('상록수'));

      // AppBar 배경은 상태바 뒤(y=0)부터 시작하고, 툴바 버튼·역명은 상태바 아래에 배치돼야 한다.
      expect(appBarRect.top, 0.0);
      expect(appBarRect.height, greaterThanOrEqualTo(statusBarHeight + 56.0));
      expect(closeButtonRect.top, greaterThanOrEqualTo(statusBarHeight));
      expect(refreshButtonRect.top, greaterThanOrEqualTo(statusBarHeight));
      expect(stationNameRect.top, greaterThanOrEqualTo(statusBarHeight));
    },
  );

  testWidgets('StationDetailScreen은 노선도 저장소의 호선별 옆 역 문맥으로 방면 제목을 보완한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _SadangStationSearchRepository(),
            networkMapRepository: _SadangNetworkMapRepository(),
            realtimeRepository: _SadangRealtimeRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('방배'), findsOneWidget);
    expect(find.text('낙성대'), findsOneWidget);
    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text('신도림(내선)행'), findsOneWidget);
    expect(find.text('외선 방면'), findsNothing);
    expect(find.text('내선 방면'), findsNothing);
    expect(find.text('상행 방면'), findsNothing);
    expect(find.text('하행 방면'), findsNothing);

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();
    expect(find.text('총신대입구(이수)'), findsOneWidget);
    expect(find.text('남태령'), findsOneWidget);
    expect(find.text('오이도행'), findsOneWidget);
    expect(find.text('불암산행'), findsOneWidget);
  });
}

class _FakeStationSearchRepository implements StationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return const StationDetail(
      id: 'station-sangnoksu',
      nameKo: '상록수',
      nameEn: 'Sangnoksu',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.302,
      longitude: 126.865,
      lines: [
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '450',
        ),
      ],
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async {
    return const [
      StationExitInfo(
        id: 'exit-1',
        stationId: 'station-sangnoksu',
        exitNumber: '1',
        name: '1번 출구',
        description: '상록수역 광장',
        hasElevatorConnection: true,
        hasStairOnlyPath: StairOnlyPathStatus.unknown,
        dataConfidence: 'HIGH',
        lastVerifiedAt: '2026-09-27',
      ),
    ];
  }

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async {
    return const [];
  }

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => [];
}

class _FakeRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: '12:00:00',
      arrivals: [],
    );
  }
}

class _SadangStationSearchRepository extends _FakeStationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return const StationDetail(
      id: 'station-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.476,
      longitude: 126.981,
      lines: [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '226',
        ),
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '433',
        ),
      ],
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];
}

class _SadangRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    final arrivals = switch (query.lineId) {
      'seoul-2' => const [
        RealtimeArrival(
          lineId: 'seoul-2',
          stationName: '사당',
          destination: '성수',
          direction: '외선',
          trainNo: '2001',
          message: '2분 후',
          etaSeconds: 120,
        ),
        RealtimeArrival(
          lineId: 'seoul-2',
          stationName: '사당',
          destination: '신도림',
          direction: '내선',
          trainNo: '2002',
          message: '4분 후',
          etaSeconds: 240,
        ),
      ],
      _ => const [
        RealtimeArrival(
          lineId: 'seoul-4',
          stationName: '사당',
          destination: '오이도',
          direction: '하행',
          trainNo: '4003',
          message: '6분 후',
          etaSeconds: 360,
        ),
        RealtimeArrival(
          lineId: 'seoul-4',
          stationName: '사당',
          destination: '불암산',
          direction: '상행',
          trainNo: '4004',
          message: '8분 후',
          etaSeconds: 480,
        ),
      ],
    };
    return RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: '2026-12-17T13:56:23.828208959Z',
      arrivals: arrivals,
    );
  }
}

class _SadangNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    NetworkMapStation station({
      required String id,
      required String nameKo,
      required String lineId,
      required int sequence,
    }) {
      return NetworkMapStation(
        id: id,
        nameKo: nameKo,
        nameEn: nameKo,
        region: '수도권',
        lineId: lineId,
        stationCode: '$sequence',
        sequence: sequence,
        position: const NetworkMapPosition(
          x: 0,
          y: 0,
          labelDx: 0,
          labelDy: 0,
          upPath: '',
          downPath: '',
          sourceId: 'fixture',
        ),
      );
    }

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
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          region: '수도권',
        ),
      ],
      stations: [
        station(
          id: 'station-bangbae',
          nameKo: '방배',
          lineId: 'seoul-2',
          sequence: 20,
        ),
        station(
          id: 'station-sadang',
          nameKo: '사당',
          lineId: 'seoul-2',
          sequence: 19,
        ),
        station(
          id: 'station-nakseongdae',
          nameKo: '낙성대',
          lineId: 'seoul-2',
          sequence: 18,
        ),
        station(
          id: 'station-sadang',
          nameKo: '사당',
          lineId: 'seoul-4',
          sequence: 28,
        ),
        station(
          id: 'station-namtaeryeong',
          nameKo: '남태령',
          lineId: 'seoul-4',
          sequence: 29,
        ),
        station(
          id: 'station-chongsin',
          nameKo: '총신대입구(이수)',
          lineId: 'seoul-4',
          sequence: 27,
        ),
      ],
      edges: const [
        NetworkMapEdge(
          id: 'edge-2-prev',
          lineId: 'seoul-2',
          fromStationId: 'station-bangbae',
          toStationId: 'station-sadang',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-2-next',
          lineId: 'seoul-2',
          fromStationId: 'station-sadang',
          toStationId: 'station-nakseongdae',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-4-prev',
          lineId: 'seoul-4',
          fromStationId: 'station-namtaeryeong',
          toStationId: 'station-sadang',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-4-next',
          lineId: 'seoul-4',
          fromStationId: 'station-sadang',
          toStationId: 'station-chongsin',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
      ],
      positionSources: const [],
    );
  }
}
