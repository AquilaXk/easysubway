import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_direction_context.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_facility_detail_screen.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_realtime_summary.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _station = StationDetail(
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
  ],
);

const _exit = StationExitInfo(
  id: 'exit-1',
  stationId: 'station-sadang',
  exitNumber: '1',
  name: '1번 출구',
  description: '사당역 광장',
  hasElevatorConnection: true,
  hasStairOnlyPath: StairOnlyPathStatus.unknown,
  dataConfidence: 'HIGH',
);

StationFacilityInfo _facility(
  String id, {
  String type = 'ELEVATOR',
  String name = '1번 출구 엘리베이터',
  String description = '9,10번출구사이',
  String status = 'NORMAL',
}) {
  return StationFacilityInfo(
    id: id,
    stationId: _station.id,
    exitId: 'exit-1',
    type: type,
    name: name,
    floorFrom: 'B1',
    floorTo: '1F',
    description: description,
    status: status,
    dataConfidence: 'HIGH',
    lastUpdatedAt: '2026-09-27',
  );
}

Future<void> _pumpBody(
  WidgetTester tester, {
  StationDetail detail = _station,
  List<StationExitInfo> exits = const [_exit],
  List<StationFacilityInfo> facilities = const [],
  Map<String, StationDirectionContext> directionContexts = const {},
  Future<void> Function(FacilityReportTarget)? onOpenFacilityReport,
  StationTimetableRepository? timetableRepository,
}) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(
        body: StationDetailBody(
          state: StationDetailState(
            status: StationDetailStatus.success,
            detail: detail,
            exits: exits,
            facilities: facilities,
            realtimeDirectionContexts: directionContexts,
          ),
          onRetryRealtime: () {},
          onOpenFacilityReport: onOpenFacilityReport ?? (_) async {},
          mapLauncher: const UrlLauncherKakaoMapLauncher(),
          timetableRepository: timetableRepository,
          mapPreviewBuilder:
              ({
                required station,
                required exits,
                required selectedExitId,
                required onOpenSelected,
              }) => const SizedBox(height: 180),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('역 상세 상단에 방향 문맥과 액션을 두고 실시간·역정보·출구정보 순으로 읽힌다', (tester) async {
    await _pumpBody(
      tester,
      facilities: [_facility('ev-1')],
      directionContexts: const {
        'seoul-2': StationDirectionContext(
          previousStation: '방배',
          nextStation: '낙성대',
        ),
      },
    );

    expect(find.byKey(const Key('stationDetailDirectionBar')), findsOneWidget);
    expect(find.text('방배'), findsOneWidget);
    expect(find.text('낙성대'), findsOneWidget);

    final actionBottom = tester
        .getBottomLeft(find.byKey(const Key('stationDetailSetOriginButton')))
        .dy;
    final realtimeTitleTop = tester.getTopLeft(find.text('지금 열차')).dy;
    expect(actionBottom, lessThanOrEqualTo(realtimeTitleTop));

    final realtimeCardTop = tester
        .getTopLeft(find.byType(StationRealtimeSummary))
        .dy;
    final infoTop = tester.getTopLeft(find.text('역정보')).dy;
    final exitTop = tester.getTopLeft(find.text('출구정보')).dy;
    expect(realtimeTitleTop, lessThan(realtimeCardTop));
    expect(realtimeCardTop, lessThan(infoTop));
    expect(infoTop, lessThan(exitTop));
  });

  testWidgets('시설 그리드 항목을 누르면 시설 상세로 가고 시설 제보 버튼은 상세 화면에만 하나 둔다', (
    tester,
  ) async {
    FacilityReportTarget? reported;
    await _pumpBody(
      tester,
      exits: const [],
      facilities: [_facility('ev-1')],
      onOpenFacilityReport: (target) async {
        reported = target;
      },
    );

    expect(find.text('시설 상세 및 고장 신고'), findsNothing);
    expect(find.text('시설 제보'), findsNothing);

    final gridItem = find.byKey(const Key('stationFacilityDetailButton-ev-1'));
    expect(gridItem, findsOneWidget);
    await tester.tap(gridItem);
    await tester.pumpAndSettle();

    expect(find.byType(FacilityDetailScreen), findsOneWidget);
    expect(find.text('9, 10번 출구 사이'), findsOneWidget);
    expect(reported, isNull);

    final reportButton = find.byKey(
      const Key('facilityDetailReportButton-ev-1'),
    );
    expect(reportButton, findsOneWidget);
    await tester.ensureVisible(reportButton);
    await tester.pumpAndSettle();
    await tester.tap(reportButton);
    await tester.pumpAndSettle();

    expect(reported, isNotNull);
    expect(reported!.facilityId, 'ev-1');
  });

  test('시설 위치 원천 설명은 표시할 때 띄어쓰기를 정리한다', () {
    expect(
      _facility('ev-1', description: '9,10번출구사이').locationLabel,
      '9, 10번 출구 사이',
    );
    expect(
      _facility('ev-2', description: '총신대입구방면9-2').locationLabel,
      '총신대입구 방면 9-2',
    );
    expect(
      _facility('ev-3', description: '(1층)표내는곳내반월방향계단옆').locationLabel,
      contains('반월 방향'),
    );
  });

  testWidgets('그리드가 나타내지 않은 시설은 출구·안내 뒤에 압축 목록으로 두고 출구를 밀지 않는다', (
    tester,
  ) async {
    final facilities = [
      _facility('ev-1', name: '1번 출구 엘리베이터', description: '1번 출구 앞'),
      _facility('ev-2', name: '2번 출구 엘리베이터', description: '2번 출구 앞'),
      for (var i = 0; i < 8; i++)
        _facility(
          'toilet-$i',
          type: 'TOILET',
          name: '대합실 화장실 ${i + 1}',
          description: '개찰구 밖 대합실',
        ),
    ];
    await _pumpBody(tester, detail: _station, facilities: facilities);

    final exitTop = tester.getTopLeft(find.text('출구정보')).dy;
    final extraTop = tester
        .getTopLeft(find.byKey(const Key('stationFacilityCard-ev-2')))
        .dy;
    expect(exitTop, lessThan(extraTop));
    expect(find.byKey(const Key('stationFacilityCard-ev-1')), findsNothing);
    expect(
      find.byKey(const Key('stationFacilityCard-toilet-0')),
      findsOneWidget,
    );
  });

  testWidgets('시간표 오류 문구 아래에 넓은 빈 영역을 남기지 않는다', (tester) async {
    await _pumpBody(
      tester,
      facilities: [_facility('ev-1')],
      timetableRepository: const _FailingTimetableRepository(),
    );

    final errorText = find.text('시간표 정보를 불러오지 못했습니다.');
    expect(errorText, findsOneWidget);
    final errorBottom = tester.getBottomLeft(errorText).dy;
    final infoTop = tester.getTopLeft(find.text('역정보')).dy;
    expect(infoTop - errorBottom, lessThan(40));
  });

  testWidgets('실시간 도착 카드는 두 방면일 때 나란히 두 카드로 보여준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: StationRealtimeSummary(
            snapshot: const RealtimeSnapshot(
              status: RealtimeSnapshotStatus.fresh,
              receivedAt: '2026-12-17T13:56:23.828208959Z',
              arrivals: [
                RealtimeArrival(
                  lineId: 'seoul-4',
                  stationName: '상록수',
                  destination: '사당',
                  direction: '상행',
                  trainNo: '4012',
                  message: '전역 도착',
                  etaSeconds: 120,
                ),
                RealtimeArrival(
                  lineId: 'seoul-4',
                  stationName: '상록수',
                  destination: '오이도',
                  direction: '하행',
                  trainNo: '4015',
                  message: '전역 출발',
                  etaSeconds: 720,
                ),
              ],
            ),
            previousStation: '반월',
            nextStation: '한대앞',
            onRetry: () {},
          ),
        ),
      ),
    );

    final leftHeader = tester.getRect(find.text('반월 방면'));
    final rightHeader = tester.getRect(find.text('한대앞 방면'));
    expect(leftHeader.top, closeTo(rightHeader.top, 0.5));
    expect(leftHeader.right, lessThan(rightHeader.left));
  });
}

final class _FailingTimetableRepository implements StationTimetableRepository {
  const _FailingTimetableRepository();

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) {
    throw const ServerConnectionException('서버 연결 실패');
  }
}
