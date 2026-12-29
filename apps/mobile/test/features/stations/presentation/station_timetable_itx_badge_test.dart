import 'package:clock/clock.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

class _SingleTimetableRepo implements StationTimetableRepository {
  const _SingleTimetableRepo(this.timetable);

  final StationTimetable timetable;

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
  }) async => timetable;

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async => timetable;
}

DateTime _kst(int year, int month, int day, int hour, int minute) =>
    DateTime.utc(
      year,
      month,
      day,
      hour,
      minute,
    ).subtract(const Duration(hours: 9));

StationTimetable _mixedTimetable() {
  return const StationTimetable(
    stationId: 'station-b819702fa7d9',
    lineId: 'line-54a7b980b7c3',
    dayType: StationTimetableDayType.weekday,
    directions: [
      StationTimetableDirection(
        name: '춘천 방면',
        departures: [
          StationTimetableDeparture(
            directionName: '춘천 방면',
            destination: '춘천',
            seconds: 8 * 3600 + 10 * 60,
            servicePattern: 'LOCAL',
            serviceClass: 'SUBWAY',
          ),
          StationTimetableDeparture(
            directionName: '춘천 방면',
            destination: '춘천',
            seconds: 8 * 3600 + 25 * 60,
            servicePattern: 'EXPRESS',
            serviceClass: 'SUBWAY',
          ),
          StationTimetableDeparture(
            directionName: '춘천 방면',
            destination: '춘천',
            seconds: 8 * 3600 + 40 * 60,
            servicePattern: 'EXPRESS',
            serviceClass: 'ITX_CHEONGCHUN',
          ),
        ],
      ),
      StationTimetableDirection(
        name: '용산 방면',
        departures: [
          StationTimetableDeparture(
            directionName: '용산 방면',
            destination: '용산',
            seconds: 8 * 3600 + 50 * 60,
            servicePattern: 'EXPRESS',
            serviceClass: 'ITX_CHEONGCHUN',
          ),
        ],
      ),
    ],
  );
}

void main() {
  const gyeongchunLine = StationSearchLine(
    id: 'line-54a7b980b7c3',
    name: '경춘선',
    color: '#0C8E72',
    stationCode: 'K117',
  );

  testWidgets(
    '역 시간표는 ITX-청춘 출발에 4개 로케일 배지와 TalkBack 라벨을 표시하고 일반·급행 전동차는 유지한다',
    (tester) async {
      const cases = <(Locale, String, String)>[
        (Locale('ko'), 'ITX-청춘', '급행'),
        (Locale('en'), 'ITX-Cheongchun', 'Express'),
        (Locale('ja'), 'ITX-青春', '急行'),
        (Locale('zh'), 'ITX-青春', '急行'),
      ];
      final repo = _SingleTimetableRepo(_mixedTimetable());

      for (final (locale, expectedItx, expectedExpress) in cases) {
        final l10n = lookupAppLocalizations(locale);
        await withClock(Clock.fixed(_kst(2026, 12, 21, 8, 0)), () async {
          final semantics = tester.ensureSemantics();
          try {
            await tester.pumpWidget(
              MaterialApp(
                locale: locale,
                localizationsDelegates: AppLocalizations.localizationsDelegates,
                supportedLocales: AppLocalizations.supportedLocales,
                home: StationTimetableScreen(
                  stationId: 'station-b819702fa7d9',
                  stationName: '청량리',
                  lines: const [gyeongchunLine],
                  repository: repo,
                ),
              ),
            );
            await tester.pumpAndSettle();

            expect(
              find.byKey(const Key('servicePatternItxCheongchunBadge')),
              findsNWidgets(2),
            );
            expect(
              find.byKey(const Key('servicePatternExpressBadge')),
              findsOneWidget,
            );
            expect(find.text('($expectedItx)'), findsNWidgets(2));
            expect(find.text('($expectedExpress)'), findsOneWidget);

            final localDep = _mixedTimetable().directions[0].departures[0];
            final expressDep = _mixedTimetable().directions[0].departures[1];
            final itxDep = _mixedTimetable().directions[0].departures[2];

            expect(
              find.bySemanticsLabel(localDep.semanticLabelOf(l10n)),
              findsOneWidget,
            );
            expect(
              localDep.semanticLabelOf(l10n),
              isNot(contains(expectedItx)),
            );
            expect(
              localDep.semanticLabelOf(l10n),
              isNot(contains(expectedExpress)),
            );

            expect(
              find.bySemanticsLabel(expressDep.semanticLabelOf(l10n)),
              findsOneWidget,
            );
            expect(expressDep.semanticLabelOf(l10n), contains(expectedExpress));
            expect(
              expressDep.semanticLabelOf(l10n),
              isNot(contains(expectedItx)),
            );

            expect(
              find.bySemanticsLabel(itxDep.semanticLabelOf(l10n)),
              findsOneWidget,
            );
            expect(itxDep.semanticLabelOf(l10n), contains(expectedItx));
            expect(
              itxDep.semanticLabelOf(l10n),
              isNot(contains(expectedExpress)),
            );
            expect(tester.takeException(), isNull);
          } finally {
            semantics.dispose();
          }
        });
      }
    },
  );

  testWidgets('2열 시간표와 2.0x 큰 글자 배율에서도 영문 ITX-Cheongchun 배지가 오버플로 없이 표시된다', (
    tester,
  ) async {
    final repo = _SingleTimetableRepo(_mixedTimetable());
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    await withClock(Clock.fixed(_kst(2026, 12, 21, 8, 0)), () async {
      await tester.pumpWidget(
        MaterialApp(
          locale: const Locale('en'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(2.0)),
            child: child!,
          ),
          home: StationTimetableScreen(
            stationId: 'station-b819702fa7d9',
            stationName: '청량리',
            lines: const [gyeongchunLine],
            repository: repo,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('servicePatternItxCheongchunBadge')),
        findsNWidgets(2),
      );
      expect(find.text('(ITX-Cheongchun)'), findsNWidgets(2));
      expect(tester.takeException(), isNull);
    });
  });
}
