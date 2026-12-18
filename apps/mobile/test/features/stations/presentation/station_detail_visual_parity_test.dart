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
import 'package:flutter/rendering.dart';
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

const _stationWithGuides = StationDetail(
  id: 'station-sadang',
  nameKo: '사당',
  nameEn: 'Sadang',
  nameSub: '사당역 환승 안내',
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
  contacts: [
    StationContact(
      lineId: 'seoul-2',
      lineName: '수도권 2호선',
      phone: '02-6110-0226',
    ),
  ],
);

const _twoDirectionSnapshot = RealtimeSnapshot(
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
  testWidgets('역 상세는 방향 문맥·액션 뒤 실시간·역정보·출구·역무실 전화·안내·그 밖의 시설·역 안 이동 순으로 읽힌다', (
    tester,
  ) async {
    await _pumpBody(
      tester,
      detail: _stationWithGuides,
      facilities: [
        _facility('ev-1'),
        _facility('ev-2', name: '2번 출구 엘리베이터', description: '2번 출구 앞'),
      ],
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
    final contactTop = tester.getTopLeft(find.text('역무실 전화')).dy;
    final guideTop = tester.getTopLeft(find.text('안내')).dy;
    final extraTop = tester.getTopLeft(find.text('그 밖의 시설')).dy;
    final layoutTop = tester.getTopLeft(find.text('역 안 이동')).dy;
    expect(realtimeTitleTop, lessThan(realtimeCardTop));
    expect(realtimeCardTop, lessThan(infoTop));
    expect(infoTop, lessThan(exitTop));
    expect(exitTop, lessThan(contactTop));
    expect(contactTop, lessThan(guideTop));
    expect(guideTop, lessThan(extraTop));
    expect(extraTop, lessThan(layoutTop));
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

  test('시설 위치 원천 설명은 전국 원천의 출입구·동선 표현까지 표시할 때만 띄어쓴다', () {
    const cases = {
      '9,10번출구사이': '9, 10번 출구 사이',
      '총신대입구방면9-2': '총신대입구 방면 9-2',
      '(1층)표내는곳내반월방향계단옆': '(1층) 표내는곳내반월 방향 계단 옆',
      '(1층)표내는곳내한대앞방향계단옆': '(1층) 표내는곳내한대앞 방향 계단 옆',
      '(1F)1번출입구옆(B1)대합실': '(1F) 1번 출입구 옆 (B1) 대합실',
      '(1F)1번/2번출입구사이엘리베이터,2번출입구옆': '(1F) 1번/2번 출입구 사이 엘리베이터, 2번 출입구 옆',
      '(1F)2번출구앞,건강온누리약국앞(B2)표내는곳내계단옆':
          '(1F) 2번 출구 앞, 건강온누리약국 앞 (B2) 표내는곳내 계단 옆',
      '(1F)1번출구,2번출구사이중앙(2F)3번,4번출구사이십자통로(3F)이디아카페왼쪽':
          '(1F) 1번 출구, 2번 출구 사이 중앙 (2F) 3번, 4번 출구 사이 십자통로 (3F) 이디아카페왼쪽',
    };
    var index = 0;
    for (final entry in cases.entries) {
      final facility = _facility('ev-${index++}', description: entry.key);
      expect(facility.locationLabel, entry.value, reason: entry.key);
      expect(facility.description, entry.key, reason: '원천 설명은 그대로 둔다');
    }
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

  testWidgets('실시간 도착 카드는 두 방면일 때 좌우 카드로 나누고 도착 시간을 오른쪽 정렬로 자르지 않는다', (
    tester,
  ) async {
    await _pumpRealtimeSummary(tester, snapshot: _twoDirectionSnapshot);

    final leftHeader = tester.getRect(find.text('반월 방면'));
    final rightHeader = tester.getRect(find.text('한대앞 방면'));
    expect(leftHeader.top, closeTo(rightHeader.top, 0.5));
    expect(leftHeader.right, lessThan(rightHeader.left));
    expect(find.text('오후 10:56 기준'), findsOneWidget);

    for (final eta in const ['2분 뒤 도착', '12분 뒤 도착']) {
      final etaFinder = find.text(eta);
      expect(etaFinder, findsOneWidget);
      final etaText = tester.widget<Text>(etaFinder);
      expect(etaText.textAlign, TextAlign.right);
      final paragraph = tester.renderObject<RenderParagraph>(etaFinder);
      expect(paragraph.didExceedMaxLines, isFalse);
      final etaRect = tester.getRect(etaFinder);
      final rowRect = tester.getRect(
        find.ancestor(of: etaFinder, matching: find.byType(Row)).first,
      );
      expect(etaRect.left, greaterThanOrEqualTo(rowRect.left));
      expect(etaRect.right, lessThanOrEqualTo(rowRect.right));
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('실시간 도착 카드는 큰 글자(1.3x)에서 단일 카드로 돌아간다', (tester) async {
    await _pumpRealtimeSummary(
      tester,
      snapshot: _twoDirectionSnapshot,
      textScale: 1.3,
    );

    final leftHeader = tester.getRect(find.text('반월 방면'));
    final rightHeader = tester.getRect(find.text('한대앞 방면'));
    expect(leftHeader.left, closeTo(rightHeader.left, 0.5));
    expect(leftHeader.bottom, lessThan(rightHeader.top));
    expect(tester.takeException(), isNull);
  });

  testWidgets('실시간 도착 카드는 3방면 이상이면 단일 카드로 세로 배치한다', (tester) async {
    await _pumpRealtimeSummary(
      tester,
      snapshot: const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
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
            etaSeconds: 240,
          ),
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '상록수',
            destination: '성수',
            direction: '사당 방면',
            trainNo: '2001',
            message: '4분 후',
            etaSeconds: 360,
          ),
        ],
      ),
    );

    final headers = [
      for (final label in const ['반월 방면', '한대앞 방면', '사당 방면'])
        tester.getRect(find.text(label)),
    ];
    expect(headers[0].left, closeTo(headers[1].left, 0.5));
    expect(headers[1].left, closeTo(headers[2].left, 0.5));
    expect(headers[0].bottom, lessThan(headers[1].top));
    expect(headers[1].bottom, lessThan(headers[2].top));
    expect(tester.takeException(), isNull);
  });

  testWidgets('실시간 조회 실패에 도착 행이 2방면 들어와도 단일 카드와 다시 시도 버튼을 유지한다', (
    tester,
  ) async {
    var retried = false;
    await _pumpRealtimeSummary(
      tester,
      snapshot: RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        arrivals: _twoDirectionSnapshot.arrivals,
      ),
      onRetry: () {
        retried = true;
      },
    );

    final leftHeader = tester.getRect(find.text('반월 방면'));
    final rightHeader = tester.getRect(find.text('한대앞 방면'));
    expect(leftHeader.left, closeTo(rightHeader.left, 0.5));
    expect(leftHeader.bottom, lessThan(rightHeader.top));
    expect(find.text('실시간 정보 확인 불가'), findsOneWidget);
    final retryButton = find.byKey(const Key('stationRealtimeRetryButton'));
    expect(retryButton, findsOneWidget);
    await tester.tap(retryButton);
    expect(retried, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('좁은 2열 카드에서 긴 도착 시간 문구도 자르거나 넘치지 않고 오른쪽 정렬한다', (tester) async {
    await _pumpRealtimeSummary(
      tester,
      size: const Size(320, 874),
      snapshot: const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '사당',
            direction: '상행',
            trainNo: '4012',
            message: '',
            etaSeconds: 3900,
          ),
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '오이도',
            direction: '하행',
            trainNo: '4015',
            message: '',
            etaSeconds: 240,
          ),
        ],
      ),
    );

    final etaFinder = find.text('1시간 5분 뒤 도착');
    expect(etaFinder, findsOneWidget);
    final etaText = tester.widget<Text>(etaFinder);
    expect(etaText.textAlign, TextAlign.right);
    expect(etaText.maxLines, isNull);
    expect(etaText.overflow, isNull);
    final paragraph = tester.renderObject<RenderParagraph>(etaFinder);
    expect(paragraph.didExceedMaxLines, isFalse);
    final etaRect = tester.getRect(etaFinder);
    final rowRect = tester.getRect(
      find.ancestor(of: etaFinder, matching: find.byType(Row)).first,
    );
    expect(etaRect.left, greaterThanOrEqualTo(rowRect.left));
    expect(etaRect.right, lessThanOrEqualTo(rowRect.right));
    expect(tester.takeException(), isNull);
  });
}

Future<void> _pumpRealtimeSummary(
  WidgetTester tester, {
  required RealtimeSnapshot snapshot,
  double textScale = 1.0,
  Size size = const Size(402, 874),
  VoidCallback? onRetry,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(
          size: size,
          textScaler: TextScaler.linear(textScale),
        ),
        child: Scaffold(
          body: SingleChildScrollView(
            child: StationRealtimeSummary(
              snapshot: snapshot,
              previousStation: '반월',
              nextStation: '한대앞',
              onRetry: onRetry ?? () {},
            ),
          ),
        ),
      ),
    ),
  );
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
