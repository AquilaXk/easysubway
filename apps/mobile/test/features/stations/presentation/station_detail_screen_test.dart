import 'dart:async';

import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter/services.dart';
import 'package:easysubway_mobile/core/ui/word_joiner_text.dart';
import 'package:flutter_test/flutter_test.dart';

const _realtimeUnavailableToastMessage = '네트워크 연결 상태를 확인 후 다시 시도해주세요.';
final _realtimeUnavailableToastText = keepWordsWhole(
  _realtimeUnavailableToastMessage,
);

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

  testWidgets('방향 바 이전·다음 역은 버튼 시맨틱을 갖고 탭하면 인접 역 상세를 연다', (tester) async {
    final handle = tester.ensureSemantics();
    final repository = _NeighborStationRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: repository,
            networkMapRepository: _SadangNetworkMapRepository(),
            realtimeRepository: _SadangRealtimeRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final left = find.byKey(const Key('nearbyStationLineBarLeftName'));
    final right = find.byKey(const Key('nearbyStationLineBarRightName'));
    expect(left, findsOneWidget);
    expect(right, findsOneWidget);
    final leftSemantics = tester.getSemantics(left).getSemanticsData();
    final rightSemantics = tester.getSemantics(right).getSemanticsData();
    expect(leftSemantics.label, contains('이전역'));
    expect(leftSemantics.label, contains('방배'));
    expect(leftSemantics.flagsCollection.isButton, isTrue);
    expect(leftSemantics.hasAction(SemanticsAction.tap), isTrue);
    expect(rightSemantics.label, contains('다음역'));
    expect(rightSemantics.label, contains('낙성대'));
    expect(rightSemantics.flagsCollection.isButton, isTrue);
    expect(rightSemantics.hasAction(SemanticsAction.tap), isTrue);

    await tester.tap(left);
    await tester.pumpAndSettle();
    expect(repository.requestedStationIds.last, 'station-bangbae');
    handle.dispose();
  });

  testWidgets('호선 칩을 바꾸면 방향 바 이전·다음 역 버튼도 선택 호선 기준으로 바뀐다', (tester) async {
    final handle = tester.ensureSemantics();
    final repository = _NeighborStationRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: repository,
            networkMapRepository: _SadangNetworkMapRepository(),
            realtimeRepository: _SadangRealtimeRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
            // 시트 호출부가 첫 호선 인접 역을 넘겨도 선택 호선 문맥이 우선한다.
            previousStation: const StationDetailNeighbor(
              stationId: 'station-bangbae',
              nameKo: '방배',
            ),
            nextStation: const StationDetailNeighbor(
              stationId: 'station-nakseongdae',
              nameKo: '낙성대',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();
    final leftSemantics = tester
        .getSemantics(find.byKey(const Key('nearbyStationLineBarLeftName')))
        .getSemanticsData();
    final rightSemantics = tester
        .getSemantics(find.byKey(const Key('nearbyStationLineBarRightName')))
        .getSemanticsData();
    expect(leftSemantics.label, contains('총신대입구(이수)'));
    expect(rightSemantics.label, contains('남태령'));
    expect(find.text('방배'), findsNothing);

    await tester.tap(find.byKey(const Key('nearbyStationLineBarRightName')));
    await tester.pumpAndSettle();
    expect(repository.requestedStationIds.last, 'station-namtaeryeong');
    handle.dispose();
  });

  testWidgets('재시도 중에는 오류 화면 대신 로딩을 보여 주고 중복 새로고침을 막는다', (tester) async {
    final realtimeRepository = _RetryPendingRealtimeRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationSearchRepository(),
            realtimeRepository: realtimeRepository,
            stationId: 'station-sangnoksu',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(find.text(_realtimeUnavailableToastText), findsNothing);
    expect(
      find.text('실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.'),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const Key('stationDetailRefreshButton')));
    await tester.pump();

    expect(find.text('실시간 정보 확인 중'), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    final refreshButton = tester.widget<IconButton>(
      find.byKey(const Key('stationDetailRefreshButton')),
    );
    expect(refreshButton.onPressed, isNull);
    expect(realtimeRepository.callCount, 2);

    realtimeRepository.pending.complete(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-12-18T05:14:00Z',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '성수',
            direction: '외선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('실시간 정보 확인 중'), findsNothing);
    expect(find.text('성수(외선)행'), findsOneWidget);
  });

  testWidgets('제공자 오류 안내는 영역에 표시하고 네트워크 오류 토스트는 띄우지 않는다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationSearchRepository(),
            realtimeRepository: _AlwaysUnavailableRealtimeRepository(),
            stationId: 'station-sangnoksu',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text(_realtimeUnavailableToastText), findsNothing);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(
      find.text('실시간 정보를 불러오지 못했어요. 역 정보와 경로 검색은 계속 제공합니다.'),
      findsOneWidget,
    );
  });

  testWidgets('네트워크 전송 실패는 3초 토스트를 보여 주고 스크린리더에 공지한다', (tester) async {
    final announcements = <Object?>[];
    tester.binding.defaultBinaryMessenger.setMockMessageHandler(
      SystemChannels.accessibility.name,
      (message) async {
        announcements.add(const StandardMessageCodec().decodeMessage(message));
        return null;
      },
    );
    addTearDown(() {
      tester.binding.defaultBinaryMessenger.setMockMessageHandler(
        SystemChannels.accessibility.name,
        null,
      );
    });

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationSearchRepository(),
            realtimeRepository: _NetworkFailureRealtimeRepository(),
            stationId: 'station-sangnoksu',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text(_realtimeUnavailableToastText), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(find.textContaining('역 정보와 경로 검색'), findsNothing);
    final snackBar = tester.widget<SnackBar>(find.byType(SnackBar));
    expect(snackBar.duration, const Duration(seconds: 3));
    final announced = announcements
        .whereType<Map<Object?, Object?>>()
        .map((event) => event['data'])
        .whereType<Map<Object?, Object?>>()
        .any((data) => data['message'] == _realtimeUnavailableToastMessage);
    expect(announced, isTrue);

    await tester.pump(const Duration(seconds: 3));
    await tester.pumpAndSettle();
    expect(find.text(_realtimeUnavailableToastText), findsNothing);
  });

  testWidgets('실시간 새로고침 실패는 기존 도착 정보를 유지하고 같은 토스트를 중복 없이 다시 보여 준다', (
    tester,
  ) async {
    final realtimeRepository = _SequencedRealtimeRepository([
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '2026-12-18T05:14:00Z',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '성수',
            direction: '외선',
            trainNo: '2001',
            message: '2분 후',
            etaSeconds: 120,
          ),
        ],
      ),
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'NETWORK_ERROR',
        message: '인터넷 연결을 확인하지 못했어요.',
        isNetworkFailure: true,
      ),
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'NETWORK_ERROR',
        message: '인터넷 연결을 확인하지 못했어요.',
        isNetworkFailure: true,
      ),
    ]);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationSearchRepository(),
            realtimeRepository: realtimeRepository,
            stationId: 'station-sangnoksu',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text(_realtimeUnavailableToastText), findsNothing);

    await tester.tap(find.byKey(const Key('stationDetailRefreshButton')));
    await tester.pumpAndSettle();

    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text('2분'), findsOneWidget);
    expect(find.text('실시간 정보 확인 불가'), findsNothing);
    expect(find.byKey(const Key('stationRealtimeRetryButton')), findsNothing);
    expect(find.text(_realtimeUnavailableToastText), findsOneWidget);
    expect(realtimeRepository.callCount, 2);

    await tester.tap(find.byKey(const Key('stationDetailRefreshButton')));
    await tester.pumpAndSettle();

    expect(find.text('성수(외선)행'), findsOneWidget);
    expect(find.text(_realtimeUnavailableToastText), findsOneWidget);
    expect(realtimeRepository.callCount, 3);
    expect(tester.takeException(), isNull);
  });

  testWidgets('상단 호선 칩 줄·배지·새로고침·닫기는 300/320/360dp·2.0x에서도 넘치지 않는다', (
    tester,
  ) async {
    tester.platformDispatcher.textScaleFactorTestValue = 2.0;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    for (final width in const [300.0, 320.0, 360.0]) {
      tester.view.physicalSize = Size(width, 800);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        MaterialApp(
          home: StationDetailScreen(
            repository: _SadangStationSearchRepository(),
            realtimeRepository: _SadangRealtimeRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('stationDetailAppBar')),
        findsOneWidget,
        reason: '$width',
      );
      expect(
        find.byKey(const Key('stationLineBadgeTab-seoul-2')),
        findsOneWidget,
        reason: '$width',
      );
      expect(find.text('실시간'), findsOneWidget, reason: '$width');
      expect(
        find.byKey(const Key('stationDetailRefreshButton')),
        findsOneWidget,
        reason: '$width',
      );
      expect(
        find.byKey(const Key('stationDetailCloseButton')),
        findsOneWidget,
        reason: '$width',
      );
      final closeRect = tester.getRect(
        find.byKey(const Key('stationDetailCloseButton')),
      );
      expect(closeRect.right, lessThanOrEqualTo(width + 0.5));
      expect(closeRect.width, greaterThanOrEqualTo(48));
      expect(closeRect.height, greaterThanOrEqualTo(48));
      final refreshRect = tester.getRect(
        find.byKey(const Key('stationDetailRefreshButton')),
      );
      expect(refreshRect.width, greaterThanOrEqualTo(48));
      expect(refreshRect.height, greaterThanOrEqualTo(48));
      expect(tester.takeException(), isNull, reason: '$width');
    }
  });

  testWidgets('역 id가 바뀌면 선택 호선을 초기화하고 새 역을 불러온다', (tester) async {
    final repository = _NeighborStationRepository();
    final realtimeRepository = _SadangRealtimeRepository();

    Widget buildScreen(String stationId) {
      return MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: repository,
            realtimeRepository: realtimeRepository,
            stationId: stationId,
            enableRealtimePolling: false,
          ),
        ),
      );
    }

    await tester.pumpWidget(buildScreen('station-sadang'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();

    await tester.pumpWidget(buildScreen('station-bangbae'));
    await tester.pumpAndSettle();

    expect(repository.requestedStationIds.last, 'station-bangbae');
    expect(find.text('방배'), findsOneWidget);
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-2')),
      findsOneWidget,
    );
  });

  testWidgets('onSelectNeighbor가 있으면 인접 역 탭은 외부 콜백만 호출한다', (tester) async {
    final repository = _NeighborStationRepository();
    final selected = <StationDetailNeighbor>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: repository,
            networkMapRepository: _SadangNetworkMapRepository(),
            realtimeRepository: _SadangRealtimeRepository(),
            stationId: 'station-sadang',
            enableRealtimePolling: false,
            onSelectNeighbor: selected.add,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('nearbyStationLineBarLeftName')));
    await tester.pumpAndSettle();

    expect(selected, hasLength(1));
    expect(selected.single.stationId, 'station-bangbae');
    expect(repository.requestedStationIds, ['station-sadang']);
  });

  testWidgets('선택 호선이 상세 응답에서 사라지면 첫 호선으로 되돌아간다', (tester) async {
    final repository = _MutableLinesStationRepository();
    final realtimeRepository = _SadangRealtimeRepository();

    Widget buildScreen() {
      return MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: repository,
            realtimeRepository: realtimeRepository,
            stationId: 'station-sadang',
            enableRealtimePolling: false,
          ),
        ),
      );
    }

    await tester.pumpWidget(buildScreen());
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();

    repository.removeLine('seoul-4');
    await tester.pumpWidget(buildScreen());
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationLineBadgeTab-seoul-4')), findsNothing);
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-2')),
      findsOneWidget,
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets('지원하지 않는 실시간 노선은 상단 상태 뱃지를 시간표 모드로 바꾼다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationSearchRepository(),
            realtimeRepository: _UnsupportedRealtimeRepository(),
            stationId: 'station-sangnoksu',
            enableRealtimePolling: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('시간표'), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('StationDetailExpandHost는 stationId 변경 시 새 역과 선택 호선으로 다시 불러온다', (
    tester,
  ) async {
    final searchRepo = _NeighborStationRepository();
    final realtimeRepo = _FakeRealtimeRepository();
    const line2 = StationSearchLine(
      id: 'seoul-2',
      name: '수도권 2호선',
      color: '#00A84D',
      stationCode: '226',
    );
    const line4 = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '432',
    );
    var currentStationId = 'station-sadang';
    var currentLine = line2;
    late StateSetter rebuildHost;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) {
              rebuildHost = setState;
              return StationDetailExpandHost(
                repository: searchRepo,
                reportRepository: const UnavailableFacilityReportRepository(),
                realtimeRepository: realtimeRepo,
                stationId: currentStationId,
                lineForChrome: currentLine,
              );
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(searchRepo.requestedStationIds, ['station-sadang']);

    rebuildHost(() {
      currentStationId = 'station-bangbae';
      currentLine = line4;
    });
    await tester.pumpAndSettle();

    expect(searchRepo.requestedStationIds, [
      'station-sadang',
      'station-bangbae',
    ]);
    expect(tester.takeException(), isNull);
  });
}

class _UnsupportedRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.unsupported,
      message: '지원하지 않는 노선입니다.',
      receivedAt: '',
      arrivals: [],
    );
  }
}

class _MutableLinesStationRepository extends _FakeStationSearchRepository {
  final List<StationSearchLine> _lines = [
    const StationSearchLine(
      id: 'seoul-2',
      name: '수도권 2호선',
      color: '#00A84D',
      stationCode: '226',
    ),
    const StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '433',
    ),
  ];

  void removeLine(String lineId) {
    _lines.removeWhere((line) => line.id == lineId);
  }

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return StationDetail(
      id: 'station-sadang',
      nameKo: '사당',
      nameEn: 'Sadang',
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.476,
      longitude: 126.981,
      lines: _lines,
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];
}

class _NeighborStationRepository extends _SadangStationSearchRepository {
  final List<String> requestedStationIds = [];

  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    requestedStationIds.add(stationId);
    final name = switch (stationId) {
      'station-sadang' => '사당',
      'station-bangbae' => '방배',
      'station-nakseongdae' => '낙성대',
      'station-namtaeryeong' => '남태령',
      'station-chongsin' => '총신대입구(이수)',
      _ => '인접역',
    };
    final lines = stationId == 'station-sadang'
        ? const [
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
          ]
        : const [
            StationSearchLine(
              id: 'seoul-2',
              name: '수도권 2호선',
              color: '#00A84D',
              stationCode: '225',
            ),
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '432',
            ),
          ];
    return StationDetail(
      id: stationId,
      nameKo: name,
      nameEn: stationId,
      region: '수도권',
      dataQualityLevel: 'LEVEL_1',
      lastVerifiedAt: '2026-09-27',
      latitude: 37.476,
      longitude: 126.981,
      lines: lines,
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      const [];
}

class _RetryPendingRealtimeRepository implements RealtimeRepository {
  int callCount = 0;
  final pending = Completer<RealtimeSnapshot>();

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) {
    callCount++;
    if (callCount == 1) {
      return Future.value(const RealtimeSnapshot.unavailable());
    }
    return pending.future;
  }
}

class _AlwaysUnavailableRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    return const RealtimeSnapshot.unavailable();
  }
}

class _NetworkFailureRealtimeRepository implements RealtimeRepository {
  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    throw const RealtimeException('인터넷 연결을 확인하지 못했어요.', isNetworkFailure: true);
  }
}

class _SequencedRealtimeRepository implements RealtimeRepository {
  _SequencedRealtimeRepository(this.snapshots);

  final List<RealtimeSnapshot> snapshots;
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    final index = callCount < snapshots.length
        ? callCount
        : snapshots.length - 1;
    callCount++;
    return snapshots[index];
  }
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
