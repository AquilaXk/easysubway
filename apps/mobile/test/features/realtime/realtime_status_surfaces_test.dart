import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/network_map_nearby_panel_composition.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_configuration_screen.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/network_map/application/network_map_nearby_panel_state.dart';
import 'package:easysubway_mobile/features/network_map/domain/nearby_adjacent_stations.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/domain/realtime_train_projector.dart';
import 'package:easysubway_mobile/features/network_map/presentation/nearby_data_source_toggle.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_nearby_panel_content.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_nearby_panel_shell.dart';
import 'package:easysubway_mobile/features/network_map/presentation/realtime_train_overlay.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_line_badges.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/korean_test_font.dart';

const _captureDirEnvKey = 'EASYSUBWAY_CAPTURE_DIR';
const _observedAtIso = '2026-12-18T05:14:00Z';
const _congestionAtIso = '2026-12-18T05:15:00Z';

const _line2 = StationSearchLine(
  id: 'seoul-2',
  name: '수도권 2호선',
  color: '#00A84D',
  stationCode: '226',
);
const _line4 = StationSearchLine(
  id: 'seoul-4',
  name: '수도권 4호선',
  color: '#00A5DE',
  stationCode: '433',
);

const _sadangDetail = StationDetail(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-27',
  latitude: 37.4766,
  longitude: 126.9816,
  lines: [_line2, _line4],
);

const _sadangSearchResult = StationSearchResult(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  region: '수도권',
  dataQualityLevel: 'VERIFIED',
  lastVerifiedAt: '2026-12-27',
  lines: [_line2, _line4],
);

const _sadangArrivals = [
  RealtimeArrival(
    lineId: 'seoul-2',
    stationName: '사당',
    destination: '성수(외선)',
    direction: '외선',
    trainNo: '2026',
    message: '전역 출발',
    etaSeconds: 210,
  ),
  RealtimeArrival(
    lineId: 'seoul-2',
    stationName: '사당',
    destination: '성수(내선)',
    direction: '내선',
    trainNo: '2027',
    message: '전역 출발',
    etaSeconds: 436,
  ),
];

String? _captureDir() {
  final dir = Platform.environment[_captureDirEnvKey]?.trim();
  return (dir == null || dir.isEmpty) ? null : dir;
}

Future<void> _maybeCapture(
  WidgetTester tester,
  GlobalKey key,
  String filename,
) async {
  final dir = _captureDir();
  if (dir == null) return;
  await tester.runAsync(() async {
    Directory(dir).createSync(recursive: true);
    final boundary =
        key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 2.0);
    final byteData = await image.toByteData(format: ui.ImageByteFormat.png);
    File('$dir/$filename').writeAsBytesSync(byteData!.buffer.asUint8List());
  });
}

ThemeData _testTheme({bool dark = false}) {
  final palette = dark ? EasySubwayPalette.dark : EasySubwayPalette.light;
  return ThemeData(
    useMaterial3: true,
    brightness: dark ? Brightness.dark : Brightness.light,
    fontFamily: koreanTestFontFamily,
    scaffoldBackgroundColor: palette.surface,
    extensions: [palette],
  );
}

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    if (_captureDir() != null) {
      await loadKoreanTestFont();
    }
  });

  testWidgets('역 상세 5개 실시간 상태와 기준 시각이 상단 배지·본문에서 모두 구분된다', (tester) async {
    tester.view.physicalSize = const Size(390 * 2, 540 * 2);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);

    final states = <(String, RealtimeRepository, String, String?)>[
      ('loading', _PendingRealtimeRepo(), '불러오는 중', null),
      (
        'fresh',
        const _FixedRealtimeRepo(
          RealtimeSnapshot(
            status: RealtimeSnapshotStatus.fresh,
            receivedAt: _observedAtIso,
            arrivals: _sadangArrivals,
          ),
        ),
        '실시간',
        '오후 2:14 기준',
      ),
      (
        'stale',
        const _FixedRealtimeRepo(
          RealtimeSnapshot(
            status: RealtimeSnapshotStatus.stale,
            receivedAt: _observedAtIso,
            arrivals: _sadangArrivals,
          ),
        ),
        '최근 도착 정보',
        '오후 2:14 기준',
      ),
      (
        'unsupported',
        const _FixedRealtimeRepo(
          RealtimeSnapshot(
            status: RealtimeSnapshotStatus.unsupported,
            message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
          ),
        ),
        '시간표',
        null,
      ),
      (
        'unavailable',
        const _FixedRealtimeRepo(RealtimeSnapshot.unavailable()),
        '실시간 정보 없음',
        null,
      ),
    ];

    for (final (name, repo, expectedBadge, expectedBasis) in states) {
      final captureKey = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: captureKey,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: _testTheme(),
            home: StationDetailScreen(
              key: ValueKey('capture-station-detail-$name'),
              repository: const _SadangRepo(),
              networkMapRepository: const _SadangMapRepo(),
              realtimeRepository: repo,
              stationId: 'station-sadang',
              enableRealtimePolling: false,
            ),
          ),
        ),
      );
      if (name == 'loading') {
        await tester.pump();
        await tester.pump();
      } else {
        await tester.pumpAndSettle();
      }

      final badgeFinder = find.byKey(const Key('stationDetailStatusBadge'));
      expect(
        find.descendant(of: badgeFinder, matching: find.text(expectedBadge)),
        findsOneWidget,
        reason: 'station detail badge mismatch for $name',
      );
      if (expectedBasis != null) {
        expect(find.text(expectedBasis), findsOneWidget);
      } else {
        expect(
          find.textContaining('기준'),
          name == 'unsupported' ? findsOneWidget : findsNothing,
        );
      }
      expect(tester.takeException(), isNull);
      await _maybeCapture(tester, captureKey, 'station_detail_$name.png');
    }

    // 다크 모드 stale + 1.5x 큰 글자 캡처 및 오버플로 검증
    for (final (suffix, dark, scale) in const [
      ('stale_dark', true, 1.0),
      ('stale_scale15', false, 1.5),
    ]) {
      final captureKey = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: captureKey,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: _testTheme(dark: dark),
            home: MediaQuery(
              data: MediaQueryData(
                size: const Size(390, 540),
                textScaler: TextScaler.linear(scale),
              ),
              child: const StationDetailScreen(
                key: ValueKey('capture-station-detail-variant'),
                repository: _SadangRepo(),
                networkMapRepository: _SadangMapRepo(),
                realtimeRepository: _FixedRealtimeRepo(
                  RealtimeSnapshot(
                    status: RealtimeSnapshotStatus.stale,
                    receivedAt: _observedAtIso,
                    arrivals: _sadangArrivals,
                  ),
                ),
                stationId: 'station-sadang',
                enableRealtimePolling: false,
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('stationRealtimeStaleLabel')),
        findsOneWidget,
      );
      expect(find.text('오후 2:14 기준'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await _maybeCapture(tester, captureKey, 'station_detail_$suffix.png');
    }
  });

  testWidgets('홈·노선도 하단 주변역 패널 5개 실시간 상태와 기준 시각이 모두 구분된다', (tester) async {
    tester.view.physicalSize = const Size(390 * 2, 340 * 2);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);

    final snapshots = <(String, RealtimeSnapshot, String?, String?)>[
      ('loading', const RealtimeSnapshot.loading(), '-', null),
      (
        'fresh',
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: _observedAtIso,
          arrivals: _sadangArrivals,
        ),
        '4분',
        '오후 2:14',
      ),
      (
        'stale',
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.stale,
          receivedAt: _observedAtIso,
          arrivals: _sadangArrivals,
        ),
        '최근 도착 정보',
        '오후 2:14',
      ),
      (
        'unsupported',
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: '이 역·노선은 실시간 도착 정보를 지원하지 않습니다. 시간표를 확인해 주세요.',
        ),
        '시간표 기준',
        null,
      ),
      ('unavailable', const RealtimeSnapshot.unavailable(), '실시간 정보 없음', null),
    ];

    for (final (name, snapshot, expectedText, expectedClock) in snapshots) {
      final captureKey = GlobalKey();
      await tester.pumpWidget(
        RepaintBoundary(
          key: captureKey,
          child: MaterialApp(
            debugShowCheckedModeBanner: false,
            theme: _testTheme(),
            home: Scaffold(
              backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
              body: Align(
                alignment: Alignment.bottomCenter,
                child: NetworkMapNearbyPanelShell(
                  expanded: false,
                  lineTabs: [
                    StationLineBadgeTab(
                      line: _line2,
                      selected: true,
                      onTap: () {},
                    ),
                    StationLineBadgeTab(
                      line: _line4,
                      selected: false,
                      onTap: () {},
                    ),
                  ],
                  onClose: () {},
                  surfaceColor: EasySubwayPalette.light.surfaceDefault,
                  borderColor: EasySubwayPalette.light.borderSubtle,
                  contentPrimaryColor: EasySubwayPalette.light.contentPrimary,
                  body: NetworkMapNearbyPanelContent(
                    status: NetworkMapNearbyPanelStatus.success,
                    successBuilder: (context) =>
                        buildNetworkMapNearbyPanelSuccessContent(
                          results: const [_sadangSearchResult],
                          realtime: snapshot,
                          selectedLineId: _line2.id,
                          dataSource: NetworkMapNearbyPanelDataSource.realtime,
                          timetable: null,
                          adjacentStations: const NearbyAdjacentStations(
                            leftName: '방배',
                            rightName: '낙성대',
                          ),
                          onOpenTimetable: () {},
                          dataSourceToggle: NearbyDataSourceToggle(
                            isRealtime: true,
                            enabled: true,
                            onToggle: () {},
                          ),
                          onRefreshRealtime: (_, _) {},
                        ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      if (expectedText != null) {
        expect(find.text(expectedText), findsAtLeastNWidgets(1), reason: name);
      }
      if (expectedClock != null) {
        expect(find.text(expectedClock), findsOneWidget, reason: name);
      } else {
        expect(find.text('오후 2:14'), findsNothing, reason: name);
      }
      expect(tester.takeException(), isNull);
      await _maybeCapture(tester, captureKey, 'nearby_panel_$name.png');
    }
  });

  testWidgets('노선도 실시간 열차 팝오버와 칸별 혼잡도 기준 시각 및 위젯 설정 화면을 검증한다', (tester) async {
    tester.view.physicalSize = const Size(390 * 2, 340 * 2);
    tester.view.devicePixelRatio = 2.0;
    addTearDown(tester.view.reset);

    const train = ProjectedRealtimeTrain(
      id: 'seoul-4|4612',
      canonicalLineId: 'seoul-4',
      lineName: '수도권 4호선',
      lineBadgeLabel: '4',
      lineColor: Color(0xFF00A5DE),
      trainNo: '4612',
      stationId: 'st-handaeap',
      stationName: '한대앞',
      destination: '중앙',
      direction: RealtimeTrainDirection.down,
      motionState: RealtimeTrainMotionState.departed,
      sourcePosition: Offset(200, 120),
      headingRadians: 0,
      providerReceivedAt: _observedAtIso,
      sourceNotice: '열차 위치는 GPS가 아니라 운행 정보 기준 위치입니다.',
      isExpress: true,
    );

    final freshCongestion = RealtimeTrainCongestionSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      dataUpdatedAt: _congestionAtIso,
      cars: [
        for (var i = 1; i <= 10; i++)
          RealtimeTrainCarCongestion(
            carNumber: i,
            grade: RealtimeTrainCongestionGrade.values[(i - 1) % 4],
            ratePercent: 30.0 + i * 7,
          ),
      ],
    );

    final popoverKey = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: popoverKey,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: _testTheme(),
          home: Scaffold(
            backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
            body: Center(
              child: SizedBox(
                width: 344,
                child: RealtimeTrainPopover(
                  train: train,
                  congestion: freshCongestion,
                  onClose: () {},
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('오후 2:14 기준'), findsOneWidget);
    expect(find.text('오후 2:15 기준'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await _maybeCapture(tester, popoverKey, 'train_popover_fresh.png');

    // stale 혼잡도는 숨기고 열차 위치 관측 시각만 남긴다.
    final stalePopoverKey = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: stalePopoverKey,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: _testTheme(),
          home: Scaffold(
            backgroundColor: EasySubwayAccessibleColors.scaffoldSurface,
            body: Center(
              child: SizedBox(
                width: 240,
                child: RealtimeTrainPopover(
                  train: train,
                  congestion: RealtimeTrainCongestionSnapshot(
                    status: RealtimeSnapshotStatus.stale,
                    dataUpdatedAt: _congestionAtIso,
                    cars: freshCongestion.cars,
                  ),
                  onClose: () {},
                ),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('realtimeTrainCongestionSection')),
      findsNothing,
    );
    expect(find.text('오후 2:14 기준'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await _maybeCapture(
      tester,
      stalePopoverKey,
      'train_popover_stale_congestion_hidden.png',
    );

    // 홈 위젯 역 선택 화면
    final widgetKey = GlobalKey();
    await tester.pumpWidget(
      RepaintBoundary(
        key: widgetKey,
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: _testTheme(),
          home: NextTrainWidgetConfigurationScreen(
            loadSelections: () async => const [
              WidgetStationSelection(
                stationId: 'station-sadang',
                lineId: 'seoul-2',
                stationName: '사당',
                lineName: '수도권 2호선',
              ),
              WidgetStationSelection(
                stationId: 'station-sadang',
                lineId: 'seoul-4',
                stationName: '사당',
                lineName: '수도권 4호선',
              ),
            ],
            configure: (_) async {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('위젯 역 선택'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await _maybeCapture(tester, widgetKey, 'home_widget_config.png');
  });
}

class _FixedRealtimeRepo implements RealtimeRepository {
  const _FixedRealtimeRepo(this.snapshot);
  final RealtimeSnapshot snapshot;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async =>
      snapshot;
}

class _PendingRealtimeRepo implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) =>
      Completer<RealtimeSnapshot>().future;
}

class _SadangRepo implements StationSearchRepository {
  const _SadangRepo();

  @override
  Future<StationDetail> getStationDetail(String stationId) async =>
      _sadangDetail;

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => const [];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];
}

class _SadangMapRepo implements NetworkMapRepository {
  const _SadangMapRepo();

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    NetworkMapStation st(String id, String nameKo, String lineId, int seq) =>
        NetworkMapStation(
          id: id,
          nameKo: nameKo,
          nameEn: nameKo,
          region: '수도권',
          lineId: lineId,
          stationCode: '$seq',
          sequence: seq,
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
        st('station-nakseongdae', '낙성대', 'seoul-2', 18),
        st('station-sadang', '사당', 'seoul-2', 19),
        st('station-bangbae', '방배', 'seoul-2', 20),
      ],
      edges: const [
        NetworkMapEdge(
          id: 'edge-2a',
          lineId: 'seoul-2',
          fromStationId: 'station-bangbae',
          toStationId: 'station-sadang',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
        NetworkMapEdge(
          id: 'edge-2b',
          lineId: 'seoul-2',
          fromStationId: 'station-sadang',
          toStationId: 'station-nakseongdae',
          accessibilityStatus: 'AVAILABLE',
          reliabilityScore: 100,
        ),
      ],
      positionSources: const [],
    );
  }
}
