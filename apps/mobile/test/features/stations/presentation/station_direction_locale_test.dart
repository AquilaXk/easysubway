import 'package:clock/clock.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _line = StationSearchLine(
  id: 'seoul-2',
  name: '수도권 2호선',
  nameEn: 'Seoul Subway Line 2',
  color: '#00A84D',
  stationCode: '212',
);

const _detail = StationDetail(
  id: 'station-center',
  nameKo: '가운데',
  nameEn: 'Center',
  region: '수도권',
  dataQualityLevel: 'LEVEL_1',
  lastVerifiedAt: '2026-12-22',
  lines: [_line],
);

const _neighbors = (
  previous: StationDetailNeighbor(
    stationId: 'station-konkuk',
    nameKo: '건대입구',
    nameEn: 'Konkuk Univ.',
  ),
  next: StationDetailNeighbor(
    stationId: 'station-hanyang',
    nameKo: '한양대',
    nameEn: 'Hanyang Univ.',
  ),
);

const _mixedDirectionSnapshot = RealtimeSnapshot(
  status: RealtimeSnapshotStatus.fresh,
  receivedAt: '2026-12-22T00:01:00Z',
  arrivals: [
    RealtimeArrival(
      lineId: 'seoul-2',
      stationName: '가운데',
      destination: '성수',
      direction: '건대입구 방면',
      trainNo: 'A1',
      message: '',
      etaSeconds: 120,
    ),
    RealtimeArrival(
      lineId: 'seoul-2',
      stationName: '가운데',
      destination: '신도림',
      direction: '상행',
      trainNo: 'A2',
      message: '',
      etaSeconds: 240,
    ),
  ],
);

const _singleDirectionTimetable = StationTimetable(
  stationId: 'station-center',
  lineId: 'seoul-2',
  dayType: StationTimetableDayType.weekday,
  directions: [
    StationTimetableDirection(
      name: '한양대 방면',
      departures: [
        StationTimetableDeparture(
          directionName: '한양대 방면',
          seconds: 11 * 3600,
          destination: '성수',
        ),
      ],
    ),
  ],
);

class _FakeTimetableRepository implements StationTimetableRepository {
  const _FakeTimetableRepository();

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async => _singleDirectionTimetable;

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) async => _singleDirectionTimetable;

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async => _singleDirectionTimetable;
}

Future<void> _pumpDetailBody(
  WidgetTester tester, {
  StationTimetableRepository? timetableRepository,
}) async {
  tester.view.physicalSize = const Size(800, 2400);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('en'),
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      home: Scaffold(
        body: StationDetailBody(
          state: const StationDetailState(
            status: StationDetailStatus.success,
            detail: _detail,
            exits: [],
            facilities: [],
            realtimeSnapshot: _mixedDirectionSnapshot,
          ),
          previousStation: _neighbors.previous,
          nextStation: _neighbors.next,
          onRetryRealtime: () {},
          onOpenFacilityReport: (_) async {},
          timetableRepository: timetableRepository,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  final en = lookupAppLocalizations(const Locale('en'));

  testWidgets('영어 로케일 역 상세 실시간 요약은 번역된 인접역과 원천 방면을 함께 묶는다', (tester) async {
    await _pumpDetailBody(tester);

    expect(find.byKey(const Key('stationRealtimeColumnDivider')), findsNothing);
    expect(find.text(en.realtimeDirectionBound('성수')), findsOneWidget);
    expect(find.text(en.realtimeDirectionBound('신도림')), findsOneWidget);
  });

  testWidgets('영어 로케일 역 상세에서 연 시간표 화면은 원천 방면을 번역된 인접역 이름으로 표시한다', (
    tester,
  ) async {
    await withClock(Clock.fixed(DateTime.utc(2026, 12, 22, 1)), () async {
      await _pumpDetailBody(
        tester,
        timetableRepository: const _FakeTimetableRepository(),
      );

      await tester.tap(find.byKey(const Key('stationTimetableButton')));
      await tester.pumpAndSettle();

      expect(find.byType(StationTimetableScreen), findsOneWidget);
      expect(
        find.text(en.realtimeDirectionToward('Hanyang Univ.')),
        findsWidgets,
      );
      expect(
        find.text(en.realtimeDirectionToward('Konkuk Univ.')),
        findsNothing,
      );
    });
  });
}
