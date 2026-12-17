import 'dart:ui' show Tristate;

import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _FakeTimetableRepository implements StationTimetableRepository {
  _FakeTimetableRepository(this.timetable, {this.unreachableFailures = 0});

  final StationTimetable timetable;
  int unreachableFailures;

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async => timetable;

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) async {
    if (unreachableFailures > 0) {
      unreachableFailures--;
      throw const ServerUnreachableException('Network transport failure');
    }
    return timetable;
  }

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async => timetable;
}

const _line = StationSearchLine(
  id: 'seoul-4',
  name: '4호선',
  color: '#00A4E3',
  stationCode: '433',
);

DateTime _kst(int year, int month, int day, int hour, int minute) =>
    DateTime.utc(
      year,
      month,
      day,
      hour,
      minute,
    ).subtract(const Duration(hours: 9));

StationTimetable _timetableWithSeconds(List<int> departureSeconds) {
  return StationTimetable(
    stationId: 'station-sadang',
    lineId: 'seoul-4',
    dayType: StationTimetableDayType.weekday,
    directions: [
      StationTimetableDirection(
        name: '오이도 방면',
        departures: [
          for (final seconds in departureSeconds)
            StationTimetableDeparture(
              directionName: '오이도 방면',
              destination: '오이도',
              seconds: seconds,
            ),
        ],
      ),
    ],
  );
}

Future<void> _pumpTimetable(
  WidgetTester tester, {
  required StationTimetable timetable,
  required DateTime now,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: StationTimetableScreen(
        stationId: 'station-sadang',
        stationName: '사당',
        lines: const [_line],
        repository: _FakeTimetableRepository(timetable),
        now: now,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Rect _screenRect(WidgetTester tester) {
  final size = tester.view.physicalSize / tester.view.devicePixelRatio;
  return Offset.zero & size;
}

bool _isSelected(WidgetTester tester, String label) {
  return tester
          .getSemantics(find.bySemanticsLabel(label))
          .getSemanticsData()
          .flagsCollection
          .isSelected ==
      Tristate.isTrue;
}

void main() {
  testWidgets('19:28에 진입하면 시간 칩 행과 목록이 19시 위치에서 시작하고 19시 칩이 선택된다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          for (var hour = 5; hour <= 23; hour++) hour * 3600 + 30 * 60,
        ]),
        now: _kst(2026, 7, 6, 19, 28),
      );

      final screen = _screenRect(tester);
      final hourPill = find.text('19시');
      expect(hourPill, findsOneWidget);
      expect(screen.contains(tester.getRect(hourPill).center), isTrue);
      expect(_isSelected(tester, '19시'), isTrue);

      final currentDeparture = find.text('19:30');
      expect(currentDeparture, findsOneWidget);
      expect(screen.contains(tester.getRect(currentDeparture).center), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('05:30')).center),
        isFalse,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('첫차 전 시각이면 첫 시간대로 고정해 스크롤한다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          for (var hour = 6; hour <= 23; hour++) hour * 3600 + 10 * 60,
        ]),
        now: _kst(2026, 7, 6, 5, 10),
      );

      final screen = _screenRect(tester);
      final firstHourPill = find.text('6시');
      expect(screen.contains(tester.getRect(firstHourPill).center), isTrue);
      expect(_isSelected(tester, '6시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('06:10')).center),
        isTrue,
      );
      expect(
        screen.contains(tester.getRect(find.text('23:10')).center),
        isFalse,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('막차 뒤 시각이면 마지막 시간대로 고정해 스크롤한다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          for (var hour = 5; hour <= 22; hour++) hour * 3600 + 40 * 60,
        ]),
        now: _kst(2026, 7, 6, 23, 50),
      );

      final screen = _screenRect(tester);
      final lastHourPill = find.text('22시');
      expect(screen.contains(tester.getRect(lastHourPill).center), isTrue);
      expect(_isSelected(tester, '22시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('22:40')).center),
        isTrue,
      );
      expect(
        screen.contains(tester.getRect(find.text('05:40')).center),
        isFalse,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('현재 시간대 출발이 없으면 다음 출발 시간대로 이동한다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          for (var hour = 5; hour <= 23; hour++)
            if (hour != 19) hour * 3600 + 20 * 60,
        ]),
        now: _kst(2026, 7, 6, 19, 28),
      );

      final screen = _screenRect(tester);
      final nextHourPill = find.text('20시');
      expect(screen.contains(tester.getRect(nextHourPill).center), isTrue);
      expect(_isSelected(tester, '20시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('20:20')).center),
        isTrue,
      );
      expect(
        screen.contains(tester.getRect(find.text('05:20')).center),
        isFalse,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('시간표가 비어 있어도 초기 스크롤과 선택 표시가 예외 없이 끝난다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds(const []),
        now: _kst(2026, 7, 6, 19, 28),
      );

      expect(tester.takeException(), isNull);
      expect(find.text('해당하는 열차가 없습니다'), findsOneWidget);
      final screen = _screenRect(tester);
      final hourPill = find.text('19시');
      expect(screen.contains(tester.getRect(hourPill).center), isTrue);
      expect(_isSelected(tester, '19시'), isTrue);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('첫 진입 스크롤 뒤에도 시간 칩 탭 이동이 유지되고 rebuild로 초기 위치가 되돌아가지 않는다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          for (var hour = 5; hour <= 23; hour++) hour * 3600 + 15 * 60,
        ]),
        now: _kst(2026, 7, 6, 10, 0),
      );

      final screen = _screenRect(tester);
      expect(_isSelected(tester, '10시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('10:15')).center),
        isTrue,
      );
      expect(
        screen.contains(tester.getRect(find.text('05:15')).center),
        isFalse,
      );

      await tester.tap(find.text('12시'));
      await tester.pumpAndSettle();
      expect(_isSelected(tester, '12시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('12:15')).center),
        isTrue,
      );

      await tester.pump(const Duration(seconds: 10));
      expect(_isSelected(tester, '12시'), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('12:15')).center),
        isTrue,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('첫 로드 네트워크 오류 뒤 다시 시도해 성공하면 현재 시각 위치로 스크롤한다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: StationTimetableScreen(
            stationId: 'station-sadang',
            stationName: '사당',
            lines: const [_line],
            repository: _FakeTimetableRepository(
              _timetableWithSeconds([
                for (var hour = 5; hour <= 23; hour++) hour * 3600 + 30 * 60,
              ]),
              unreachableFailures: 1,
            ),
            now: _kst(2026, 7, 6, 19, 28),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('station-timetable-network-error-view')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const Key('station-timetable-retry-button')));
      await tester.pumpAndSettle();

      final screen = _screenRect(tester);
      final currentDeparture = find.text('19:30');
      expect(currentDeparture, findsOneWidget);
      expect(screen.contains(tester.getRect(currentDeparture).center), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('05:30')).center),
        isFalse,
      );
      expect(_isSelected(tester, '19시'), isTrue);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('04시대 진입 시 24시대가 아니라 현재 시각인 04시대 위치로 스크롤한다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpTimetable(
        tester,
        timetable: _timetableWithSeconds([
          30 * 60,
          for (var hour = 4; hour <= 23; hour++) hour * 3600 + 30 * 60,
        ]),
        now: _kst(2026, 7, 6, 4, 28),
      );

      final screen = _screenRect(tester);
      final firstDeparture = find.text('04:30');
      expect(firstDeparture, findsOneWidget);
      expect(screen.contains(tester.getRect(firstDeparture).center), isTrue);
      expect(
        screen.contains(tester.getRect(find.text('00:30')).center),
        isFalse,
      );
      expect(_isSelected(tester, '4시'), isTrue);
    } finally {
      semantics.dispose();
    }
  });
}
