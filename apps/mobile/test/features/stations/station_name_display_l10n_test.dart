import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_realtime_summary.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_recent_search_section.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _localizedApp(Locale locale, Widget child) {
  return MaterialApp(
    locale: locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    home: Scaffold(body: child),
  );
}

void main() {
  group('StationRecentSearchSection 다국어 역명 표시', () {
    for (final (locale, expectedLabel, expectedFree) in const [
      (Locale('en'), 'Gangnam', '강남맛집'),
      (Locale('ja'), 'カンナム', '강남맛집'),
      (Locale('zh'), '江南', '강남맛집'),
      (Locale('ko'), '강남', '강남맛집'),
    ]) {
      testWidgets('${locale.languageCode}에서 최근 역은 번역 역명을 쓰고 자유 검색어는 유지한다', (
        tester,
      ) async {
        String? tappedQuery;
        final now = DateTime.utc(2026, 12, 28, 12);
        await tester.pumpWidget(
          _localizedApp(
            locale,
            StationRecentSearchSection(
              entries: [
                RecentStationSearchEntry(
                  query: '강남',
                  region: '수도권',
                  searchedAt: now,
                  stationId: 'station-gangnam',
                  nameKo: '강남',
                  nameEn: 'Gangnam',
                  nameJa: 'カンナム',
                  nameZhHans: '江南',
                  lines: const [
                    StationSearchLine(
                      id: 'seoul-2',
                      name: '수도권 2호선',
                      nameEn: 'Line 2',
                      color: '#00A84D',
                      stationCode: '222',
                    ),
                  ],
                ),
                RecentStationSearchEntry(
                  query: '강남맛집',
                  region: '수도권',
                  searchedAt: now.subtract(const Duration(minutes: 1)),
                ),
              ],
              enabled: true,
              onStationSelected: (entry) => tappedQuery = entry.query,
              onRouteSelected: (_) {},
              onRemove: (_) {},
              onClearAll: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text(expectedLabel), findsOneWidget);
        expect(find.text(expectedFree), findsOneWidget);

        await tester.tap(find.byKey(const Key('stationRecentSearchQuery-강남')));
        await tester.pumpAndSettle();
        expect(tappedQuery, '강남');
      });
    }
  });

  group('DriftStationTimetableRepository·StationTimetableScreen 다국어 표시', () {
    late CatalogDatabase database;
    late DriftStationTimetableRepository repository;

    setUp(() async {
      database = CatalogDatabase.memory();
      await database.seedBaselineIfEmpty();
      await database.customStatement('''
        UPDATE stations
        SET name_en = 'Sadang', name_ja = 'サダン', name_zh_hans = '舍堂'
        WHERE id = 'station-sadang'
      ''');
      await database.customStatement('''
        UPDATE stations
        SET name_en = 'Sangnoksu', name_ja = 'サンノクス', name_zh_hans = '常绿树'
        WHERE id = 'station-sangnoksu'
      ''');
      await database.customStatement('''
        INSERT INTO stations (id, name_ko, name_en, name_ja, name_zh_hans, normalized_name, region)
        VALUES ('station-jinjeop', '진접', 'Jinjeop', 'チンジョプ', '榛接', '진접', '수도권'),
               ('station-missing-i18n', '미번역역', '', '', '', '미번역역', '수도권')
      ''');
      await database.customStatement('''
        INSERT INTO service_calendars (service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date)
        VALUES ('cal-weekday', 1, 1, 1, 1, 1, 0, 0, '20260101', '20261231')
      ''');
      await database.customStatement('''
        INSERT INTO transit_routes (id, line_id, direction_name)
        VALUES ('route-jinjeop', 'seoul-4', '진접 방면'),
               ('route-missing', 'seoul-4', '미번역역 방면')
      ''');
      await database.customStatement('''
        INSERT INTO transit_trips (id, route_id, service_id, trip_headsign, service_class, service_pattern)
        VALUES ('trip-sadang', 'route-jinjeop', 'cal-weekday', '사당', 'SUBWAY', 'LOCAL'),
               ('trip-jinjeop', 'route-jinjeop', 'cal-weekday', '진접', 'SUBWAY', 'LOCAL'),
               ('trip-missing', 'route-missing', 'cal-weekday', '미번역역', 'SUBWAY', 'LOCAL')
      ''');
      await database.customStatement('''
        INSERT INTO transit_stop_times (trip_id, stop_sequence, station_id, line_id, arrival_seconds, departure_seconds, pickup_type, drop_off_type)
        VALUES ('trip-sadang', 1, 'station-sangnoksu', 'seoul-4', 32400, 32400, 0, 0),
               ('trip-jinjeop', 1, 'station-sangnoksu', 'seoul-4', 33000, 33000, 0, 0),
               ('trip-missing', 1, 'station-sangnoksu', 'seoul-4', 33600, 33600, 0, 0)
      ''');
      repository = DriftStationTimetableRepository(database: database);
    });

    tearDown(() async {
      await database.close();
    });

    test('카탈로그 시간표 조회는 방면·종착역 다국어 필드를 채우고 미번역은 비워 둔다', () async {
      final timetable = await repository.loadStationTimetable(
        stationId: 'station-sangnoksu',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        referenceDate: DateTime.utc(2026, 9, 28),
      );
      final jinjeopDir = timetable.directions.singleWhere(
        (d) => d.name == '진접 방면',
      );
      expect(jinjeopDir.nameEn, 'Jinjeop');
      expect(jinjeopDir.nameJa, 'チンジョプ');
      expect(jinjeopDir.nameZhHans, '榛接');
      final sadangDep = jinjeopDir.departures.singleWhere(
        (d) => d.destination == '사당',
      );
      expect(sadangDep.destinationEn, 'Sadang');
      expect(sadangDep.destinationJa, 'サダン');
      expect(sadangDep.destinationZhHans, '舍堂');

      final missingDir = timetable.directions.singleWhere(
        (d) => d.name == '미번역역 방면',
      );
      expect(missingDir.nameEn, isEmpty);
      expect(missingDir.nameJa, isEmpty);
      expect(missingDir.nameZhHans, isEmpty);
    });

    for (final (
          locale,
          dirLabel,
          defaultTerminusLabel,
          sadangDest,
          jinjeopDest,
          fallbackDir,
        )
        in const [
          (
            Locale('en'),
            'To Jinjeop',
            'Jinjeop',
            'To Sadang',
            'To Jinjeop',
            'To 미번역역',
          ),
          (Locale('ja'), 'チンジョプ方面', 'チンジョプ', 'サダン行き', 'チンジョプ行き', '미번역역方面'),
          (Locale('zh'), '开往榛接方向', '榛接', '开往舍堂', '开往榛接', '开往미번역역方向'),
        ]) {
      testWidgets(
        '${locale.languageCode} 시간표 화면은 방면·행선지·종착역 라벨을 번역하고 미번역은 한국어로 폴백한다',
        (tester) async {
          final timetable = await repository.loadStationTimetable(
            stationId: 'station-sangnoksu',
            lineId: 'seoul-4',
            dayType: StationTimetableDayType.weekday,
            referenceDate: DateTime.utc(2026, 9, 28),
          );
          await tester.pumpWidget(
            _localizedApp(
              locale,
              StationTimetableScreen(
                stationId: 'station-sangnoksu',
                stationName: '상록수',
                stationNameEn: 'Sangnoksu',
                stationNameJa: 'サンノクス',
                stationNameZhHans: '常绿树',
                lines: const [
                  StationSearchLine(
                    id: 'seoul-4',
                    name: '수도권 4호선',
                    nameEn: 'Line 4',
                    color: '#00A5DE',
                    stationCode: '448',
                  ),
                ],
                repository: _StaticTimetableRepository(timetable),
                now: DateTime.utc(2026, 9, 28, 0, 0),
              ),
            ),
          );
          await tester.pumpAndSettle();

          expect(
            find.descendant(
              of: find.byKey(const Key('stationTimetableDirection-진접 방면')),
              matching: find.text(dirLabel),
            ),
            findsOneWidget,
          );
          expect(
            find.descendant(
              of: find.byKey(const Key('stationTimetableTerminusLabel-진접 방면')),
              matching: find.text(defaultTerminusLabel),
            ),
            findsOneWidget,
          );
          expect(
            find.byKey(const Key('stationTimetableTerminusDropdown-진접 방면')),
            findsNothing,
          );
          expect(find.byType(PopupMenuButton<String>), findsNothing);
          expect(
            find.descendant(
              of: find.byKey(const Key('stationTimetableDirection-미번역역 방면')),
              matching: find.text(fallbackDir),
            ),
            findsOneWidget,
          );
          expect(find.text(sadangDest), findsOneWidget);
          expect(find.text(jinjeopDest), findsWidgets);

          await tester.tap(
            find.byKey(const Key('stationTimetableTerminusLabel-진접 방면')),
          );
          await tester.pumpAndSettle();
          expect(
            find.byKey(const Key('stationTimetableTerminusItem-사당')),
            findsNothing,
          );
          expect(find.byType(PopupMenuItem<String>), findsNothing);
          expect(find.text(sadangDest), findsOneWidget);
        },
      );
    }

    testWidgets('en 시간표는 헤더 수직 중앙 정렬·좌우 행 정렬·드롭다운 없는 종착역 라벨을 유지한다', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      const longEn =
          "Sookmyung Women's Univ. (Seoul Metropolitan Office of Education)";
      final baseDate = DateTime.utc(2026, 12, 28);
      final timetable = StationTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '사당 방면',
            nameEn: 'Sadang',
            departures: [
              StationTimetableDeparture(
                directionName: '사당 방면',
                directionNameEn: 'Sadang',
                seconds: 9 * 3600 + 12 * 60,
                departureAt: baseDate.add(
                  const Duration(hours: 9, minutes: 12),
                ),
                destination: '숙대입구',
                destinationEn: longEn,
              ),
              StationTimetableDeparture(
                directionName: '사당 방면',
                directionNameEn: 'Sadang',
                seconds: 9 * 3600 + 20 * 60,
                departureAt: baseDate.add(
                  const Duration(hours: 9, minutes: 20),
                ),
                destination: '서울역',
                destinationEn: 'Seoul Station',
              ),
            ],
          ),
          StationTimetableDirection(
            name: '가천대 방면',
            nameEn: 'Gachon Univ.',
            departures: [
              StationTimetableDeparture(
                directionName: '가천대 방면',
                directionNameEn: 'Gachon Univ.',
                seconds: 9 * 3600 + 15 * 60,
                departureAt: baseDate.add(
                  const Duration(hours: 9, minutes: 15),
                ),
                destination: '가천대',
                destinationEn: 'Gachon Univ.',
              ),
              StationTimetableDeparture(
                directionName: '가천대 방면',
                directionNameEn: 'Gachon Univ.',
                seconds: 9 * 3600 + 22 * 60,
                departureAt: baseDate.add(
                  const Duration(hours: 9, minutes: 22),
                ),
                destination: '서정리',
                destinationEn: 'Seojeong-ri',
              ),
            ],
          ),
        ],
      );

      await tester.pumpWidget(
        _localizedApp(
          const Locale('en'),
          StationTimetableScreen(
            stationId: 'station-sadang',
            stationName: '사당',
            stationNameEn: 'Sadang',
            lines: const [
              StationSearchLine(
                id: 'seoul-4',
                name: '수도권 4호선',
                nameEn: 'Line 4',
                color: '#00A4E3',
                stationCode: '433',
              ),
            ],
            repository: _StaticTimetableRepository(timetable),
            now: DateTime.utc(2026, 12, 28, 0, 0),
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 좌열·우열 두 번째 행(09:20 vs 09:22)의 상단 Y가 일치해야 한다.
      final leftRowTop = tester.getTopLeft(find.text('09:20')).dy;
      final rightRowTop = tester.getTopLeft(find.text('09:22')).dy;
      expect(leftRowTop, closeTo(rightRowTop, 0.5));

      // 방면 헤더 Wrap이 수직 중앙 정렬을 사용해 좌우 방면 영역의 중심 Y가 일치한다.
      final leftHeaderTop = tester
          .getRect(find.byKey(const Key('stationTimetableDirection-사당 방면')))
          .top;
      final leftHeaderBottom = tester
          .getRect(find.byKey(const Key('stationTimetableTerminusLabel-사당 방면')))
          .bottom;
      final rightHeaderTop = tester
          .getRect(find.byKey(const Key('stationTimetableDirection-가천대 방면')))
          .top;
      final rightHeaderBottom = tester
          .getRect(
            find.byKey(const Key('stationTimetableTerminusLabel-가천대 방면')),
          )
          .bottom;
      expect(
        (leftHeaderTop + leftHeaderBottom) / 2,
        closeTo((rightHeaderTop + rightHeaderBottom) / 2, 1.0),
      );
      final leftWrap = tester.widget<Wrap>(
        find
            .ancestor(
              of: find.byKey(const Key('stationTimetableDirection-사당 방면')),
              matching: find.byType(Wrap),
            )
            .first,
      );
      expect(leftWrap.runAlignment, WrapAlignment.center);

      // 종착역은 선택 표시(셰브런)와 메뉴가 없는 일반 라벨이다.
      final leftLabel = find.byKey(
        const Key('stationTimetableTerminusLabel-사당 방면'),
      );
      expect(
        find.descendant(of: leftLabel, matching: find.text('Sadang')),
        findsOneWidget,
      );
      expect(find.byType(PopupMenuButton<String>), findsNothing);
      expect(
        find.byKey(const Key('stationTimetableTerminusDropdown-사당 방면')),
        findsNothing,
      );
      await tester.tap(leftLabel);
      await tester.pumpAndSettle();
      expect(find.byType(PopupMenuItem<String>), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });

  group('StationRealtimeSummary·DriftStationRepository 다국어 표시', () {
    test('DriftStationRepository는 한국어 역명 배치 조회로 다국어 레코드를 반환한다', () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();
      await database.customStatement('''
        UPDATE stations
        SET name_en = 'Sadang', name_ja = 'サダン', name_zh_hans = '舍堂'
        WHERE id = 'station-sadang'
      ''');
      final repo = DriftStationRepository(database: database);
      final map = await repo.findStationNameRecordsByKoreanNames(const [
        '사당행',
        '없는역',
      ], preferredRegion: '수도권');
      expect(map['사당']?.nameEn, 'Sadang');
      expect(map['사당']?.nameJa, 'サダン');
      expect(map['사당']?.nameZhHans, '舍堂');
      expect(map.containsKey('없는역'), isFalse);
    });

    for (final (locale, expectedDest, expectedFallback) in const [
      (Locale('en'), 'To Sadang', 'To 미번역역'),
      (Locale('ja'), 'サダン行き', '미번역역行き'),
      (Locale('zh'), '开往舍堂', '开往미번역역'),
    ]) {
      testWidgets('${locale.languageCode} 실시간 도착 행선지를 카탈로그 역명으로 표시한다', (
        tester,
      ) async {
        await tester.pumpWidget(
          _localizedApp(
            locale,
            const StationRealtimeSummary(
              snapshot: RealtimeSnapshot(
                status: RealtimeSnapshotStatus.fresh,
                receivedAt: '2026-12-28T04:00:00Z',
                arrivals: [
                  RealtimeArrival(
                    lineId: 'seoul-4',
                    stationName: '상록수',
                    destination: '사당',
                    direction: '상행',
                    trainNo: '4001',
                    etaSeconds: 180,
                    message: '3분 후',
                  ),
                  RealtimeArrival(
                    lineId: 'seoul-4',
                    stationName: '상록수',
                    destination: '미번역역',
                    direction: '하행',
                    trainNo: '4002',
                    etaSeconds: 300,
                    message: '5분 후',
                  ),
                ],
              ),
              stationNamesByKo: {
                '사당': StationNameRecord(
                  nameKo: '사당',
                  nameEn: 'Sadang',
                  nameJa: 'サダン',
                  nameZhHans: '舍堂',
                ),
              },
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.text(expectedDest), findsOneWidget);
        expect(find.text(expectedFallback), findsOneWidget);
      });
    }

    testWidgets('좁은 2열 폭을 넘는 다국어 실시간 도착 요약은 1열로 전환해 단역 ETA를 같은 줄에 둔다', (
      tester,
    ) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      await tester.pumpWidget(
        _localizedApp(
          const Locale('en'),
          const Padding(
            padding: EdgeInsets.all(16),
            child: StationRealtimeSummary(
              snapshot: RealtimeSnapshot(
                status: RealtimeSnapshotStatus.fresh,
                receivedAt: '2026-12-28T04:00:00Z',
                arrivals: [
                  RealtimeArrival(
                    lineId: 'seoul-2',
                    stationName: '강남',
                    destination: '사당',
                    direction: '상행',
                    trainNo: '2001',
                    etaSeconds: 180,
                    message: '3분 후',
                  ),
                  RealtimeArrival(
                    lineId: 'seoul-2',
                    stationName: '강남',
                    destination: '숙대입구',
                    direction: '상행',
                    trainNo: '2003',
                    etaSeconds: 300,
                    message: '5분 후',
                  ),
                  RealtimeArrival(
                    lineId: 'seoul-2',
                    stationName: '강남',
                    destination: '가천대',
                    direction: '하행',
                    trainNo: '2002',
                    etaSeconds: 120,
                    message: '2분 후',
                  ),
                ],
              ),
              stationNamesByKo: {
                '사당': StationNameRecord(nameKo: '사당', nameEn: 'Sadang'),
                '숙대입구': StationNameRecord(
                  nameKo: '숙대입구',
                  nameEn:
                      "Sookmyung Women's Univ. (Seoul Metropolitan Office of Education)",
                ),
                '가천대': StationNameRecord(nameKo: '가천대', nameEn: 'Gachon Univ.'),
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('stationRealtimeColumnDivider')),
        findsNothing,
      );
      final destRect = tester.getRect(find.text('To Sadang'));
      final etaRect = tester.getRect(find.text('3 min'));
      expect(destRect.top, closeTo(etaRect.top, 2.0));
      expect(etaRect.left, greaterThan(destRect.right));
      expect(tester.takeException(), isNull);
    });
  });
}

class _StaticTimetableRepository implements StationTimetableRepository {
  const _StaticTimetableRepository(this.timetable);

  final StationTimetable timetable;

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async => timetable;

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
}
