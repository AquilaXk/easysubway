import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _station = StationDetail(
  id: 'station-gangnam',
  nameKo: '강남',
  nameEn: 'Gangnam',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-20',
  lines: [
    StationSearchLine(
      id: 'seoul-2',
      name: '2호선',
      color: '#3CB44A',
      stationCode: '222',
    ),
  ],
);

const _exit1 = StationExitInfo(
  id: 'exit-gangnam-1',
  stationId: 'station-gangnam',
  exitNumber: '1',
  name: '1번 출구',
  description: '테헤란로 방면',
  hasElevatorConnection: true,
  hasStairOnlyPath: StairOnlyPathStatus.absent,
  dataConfidence: 'HIGH',
);

const _exit2 = StationExitInfo(
  id: 'exit-gangnam-2',
  stationId: 'station-gangnam',
  exitNumber: '2',
  name: '2번 출구',
  description: '역삼 방면',
  hasElevatorConnection: false,
  hasStairOnlyPath: StairOnlyPathStatus.unknown,
  dataConfidence: 'HIGH',
);

const _exit3 = StationExitInfo(
  id: 'exit-gangnam-3',
  stationId: 'station-gangnam',
  exitNumber: '3',
  name: '3번 출구',
  description: '서초 방면',
  hasElevatorConnection: true,
  hasStairOnlyPath: StairOnlyPathStatus.absent,
  dataConfidence: 'HIGH',
);

StationFacilityInfo _facility({
  required String id,
  required String type,
  required String name,
  String exitId = '',
  String floorFrom = 'B1',
  String floorTo = '1F',
  String description = '개찰구 앞',
  String status = 'NORMAL',
}) {
  return StationFacilityInfo(
    id: id,
    stationId: _station.id,
    exitId: exitId,
    type: type,
    name: name,
    floorFrom: floorFrom,
    floorTo: floorTo,
    description: description,
    status: status,
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-12-20',
  );
}

class _FakeStationRepository implements StationSearchRepository {
  _FakeStationRepository(this.facilities, this.exits);

  final List<StationFacilityInfo> facilities;
  final List<StationExitInfo> exits;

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

  @override
  Future<StationDetail> getStationDetail(String stationId) async => _station;

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async =>
      exits;

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async => facilities;
}

void main() {
  testWidgets(
    '출구 카드는 facilities.exit_id로 확인된 출구에만 엘리베이터·리프트 배지와 고장/주의 경고를 노출한다(Fail-Closed)',
    (tester) async {
      tester.view.physicalSize = const Size(412, 1600);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final facilities = [
        _facility(
          id: 'ev-broken',
          type: 'ELEVATOR',
          name: '1번 출구 엘리베이터',
          exitId: _exit1.id,
          status: 'BROKEN',
        ),
        _facility(
          id: 'lift-1',
          type: 'WHEELCHAIR_LIFT',
          name: '1번 출구 휠체어 리프트',
          exitId: _exit1.id,
          status: 'NORMAL',
        ),
        _facility(
          id: 'ev-caution',
          type: 'ELEVATOR',
          name: '3번 출구 엘리베이터',
          exitId: _exit3.id,
          status: 'UNDER_CONSTRUCTION',
        ),
      ];

      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: StationDetailBody(
              state: StationDetailState(
                status: StationDetailStatus.success,
                detail: _station,
                exits: const [_exit1, _exit2, _exit3],
                facilities: facilities,
              ),
              onRetryRealtime: () {},
              onOpenFacilityReport: (_) async {},
              mapLauncher: const UrlLauncherKakaoMapLauncher(),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final exit1Badges = find.byKey(
        const Key('stationExitVerifiedBadges-exit-gangnam-1'),
      );
      expect(exit1Badges, findsOneWidget);
      expect(
        find.descendant(of: exit1Badges, matching: find.text('엘리베이터')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: exit1Badges, matching: find.text('휠체어 리프트')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('stationExitOutageAlert-exit-gangnam-1')),
        findsOneWidget,
      );

      // 2번 출구: exit_id 일치 시설 없음 → 배지·경고 모두 미표시
      await tester.tap(find.bySemanticsLabel('1번 출구, 출구 목록 열기'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('2번 출구').last);
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('stationExitVerifiedBadges-exit-gangnam-2')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('stationExitOutageAlert-exit-gangnam-2')),
        findsNothing,
      );

      // 3번 출구: 엘리베이터 점검 중(caution) 경고
      await tester.tap(find.bySemanticsLabel('2번 출구, 출구 목록 열기'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('3번 출구').last);
      await tester.pumpAndSettle();
      expect(
        find.byKey(const Key('stationExitVerifiedBadges-exit-gangnam-3')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('stationExitOutageAlert-exit-gangnam-3')),
        findsOneWidget,
      );
      expect(find.text('출구 승강기: 점검 중'), findsOneWidget);
    },
  );

  testWidgets('시설 목록은 참조 앱처럼 정적이며 에스컬레이터·경사로와 상세 시트·즐겨찾기·제보 진입을 두지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(412, 2200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    FacilityReportTarget? reported;

    final facilities = [
      _facility(
        id: 'ev-normal',
        type: 'ELEVATOR',
        name: '1번 출구 엘리베이터',
        exitId: _exit1.id,
        status: 'NORMAL',
      ),
      _facility(
        id: 'ev-broken',
        type: 'ELEVATOR',
        name: '2번 출구 엘리베이터',
        exitId: _exit2.id,
        status: 'BROKEN',
      ),
      _facility(
        id: 'esc-1',
        type: 'ESCALATOR',
        name: '상행 에스컬레이터',
        status: 'NORMAL',
      ),
      _facility(
        id: 'ramp-1',
        type: 'RAMP',
        name: '1번 출구 경사로',
        exitId: _exit1.id,
        status: 'NORMAL',
      ),
    ];

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationDetailScreen(
            repository: _FakeStationRepository(facilities, const [
              _exit1,
              _exit2,
              _exit3,
            ]),
            stationId: _station.id,
            onOpenFacilityReport: (target) async {
              reported = target;
            },
            mapLauncher: const UrlLauncherKakaoMapLauncher(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final summary = find.byKey(const Key('stationFacilitySummary'));
    expect(summary, findsOneWidget);
    final summaryText = tester
        .widget<Text>(summary)
        .textSpan!
        .toPlainText()
        .replaceAll('\u2060', '');
    expect(summaryText, '엘리베이터 고장');
    expect(summaryText, isNot(contains('에스컬레이터')));
    expect(summaryText, isNot(contains('경사로')));
    expect(find.text('편의시설'), findsNothing);
    expect(find.text('교통약자정보'), findsNothing);
    expect(find.text('역 안 이동'), findsNothing);

    await tester.scrollUntilVisible(
      summary,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.pumpAndSettle();
    await tester.tap(summary);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationFacilityDetailSheet')), findsNothing);
    expect(
      find.byKey(const Key('stationFacilityFavoriteButton-ev-normal')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('stationFacilityReportButton-ev-normal')),
      findsNothing,
    );
    expect(reported, isNull);
  });
}
