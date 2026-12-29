import 'package:flutter_test/flutter_test.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';

void main() {
  late CatalogDatabase catalogDatabase;
  late UserDatabase userDatabase;
  late NextTrainWidgetRepository repository;

  setUp(() async {
    catalogDatabase = CatalogDatabase.memory();
    userDatabase = UserDatabase.memory();
    await catalogDatabase.customSelect('SELECT 1').get();
    await userDatabase.customSelect('SELECT 1').get();
    repository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: _RecordingServerTimetableFake(),
    );
    await _seedStations(catalogDatabase);
  });

  tearDown(() async {
    await catalogDatabase.close();
    await userDatabase.close();
  });

  test('선택 목록은 서버 시간표와 독립적으로 catalog station-line을 사용한다', () async {
    await _favorite(userDatabase, 'station-sadang');

    final selections = await repository.availableSelections();

    expect(selections.map((item) => '${item.stationId}|${item.lineId}'), [
      'station-sadang|seoul-2',
      'station-sadang|seoul-4',
    ]);
  });

  test('위젯은 NEXT_DEPARTURES 서버 결과를 한 번만 양방향으로 표시한다', () async {
    final now = DateTime.utc(2026, 8, 11, 15, 50);
    final fake = _RecordingServerTimetableFake(
      timetable: _serverTimetable(
        stationId: _sadangLine4.stationId,
        lineId: _sadangLine4.lineId,
        departureAt: DateTime.utc(2026, 8, 11, 16),
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    final data = await serverRepository.load(_sadangLine4, now);

    expect(fake.nextRequests, 1);
    expect(data.status, NextTrainWidgetStatus.available);
    expect(data.directions.map((item) => item.name), ['상록수 방면', '사당 방면']);
    expect(data.directions.first.departureLabel, '01:00');
  });

  test('위젯 방면 라벨은 en/ja/zh로 현지화되고 누락 시 한국어로 폴백한다', () async {
    final now = DateTime.utc(2026, 8, 11, 15, 50);
    final fake = _RecordingServerTimetableFake(
      timetable: StationTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '사당 방면',
            nameEn: 'Sadang',
            nameJa: 'サダン',
            nameZhHans: '舍堂',
            nameZhHant: '舍堂',
            departures: [
              StationTimetableDeparture(
                directionName: '사당 방면',
                seconds: 90000,
                departureAt: DateTime.utc(2026, 8, 11, 16),
              ),
            ],
          ),
          StationTimetableDirection(
            name: '미번역 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '미번역 방면',
                seconds: 90300,
                departureAt: DateTime.utc(2026, 8, 11, 16, 5),
              ),
            ],
          ),
        ],
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    for (final (locale, expectedDirs, expectedStation, expectedLine) in const [
      (Locale('ko'), ['사당 방면', '미번역 방면'], '사당', '수도권 4호선'),
      (Locale('en'), ['To Sadang', 'To 미번역'], 'Sadang', 'Line 4'),
      (Locale('ja'), ['サダン方面', '미번역方面'], 'サダン', '首都圏電鉄4号線'),
      (Locale('zh'), ['开往舍堂方向', '开往미번역方向'], '舍堂', '首都圈电铁4号线'),
    ]) {
      final data = await serverRepository.load(
        _sadangLine4,
        now,
        l10n: lookupAppLocalizations(locale),
      );
      expect(
        data.directions.map((item) => item.name),
        expectedDirs,
        reason: '${locale.toLanguageTag()} directions',
      );
      expect(
        data.selection.stationName,
        expectedStation,
        reason: '${locale.toLanguageTag()} stationName',
      );
      expect(
        data.selection.lineName,
        expectedLine,
        reason: '${locale.toLanguageTag()} lineName',
      );
    }
  });

  test('서버 시간표 실패는 previous data 없이 unavailable이다', () async {
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: _RecordingServerTimetableFake(
        error: StateError('unavailable'),
      ),
    );

    final data = await serverRepository.load(
      _sadangLine4,
      DateTime.utc(2026, 8, 11),
    );

    expect(data.status, NextTrainWidgetStatus.timetableUnavailable);
    expect(data.directions, isEmpty);
  });

  test('대표 station을 찾지 못하면 시간표를 조회하지 않고 unavailable이다', () async {
    final fake = _RecordingServerTimetableFake(
      timetable: _serverTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
        departureAt: DateTime.utc(2026, 8, 11),
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    final data = await serverRepository.load(
      const WidgetStationSelection(
        stationId: 'station-not-found',
        lineId: 'seoul-4',
        stationName: '없는 역',
        lineName: '수도권 4호선',
      ),
      DateTime.utc(2026, 8, 11),
    );

    expect(data.status, NextTrainWidgetStatus.timetableUnavailable);
    expect(fake.nextRequests, 0);
  });

  test('단방향 출발만 있는 종점·server 응답도 available으로 표현한다', () async {
    final fake = _RecordingServerTimetableFake(
      timetable: StationTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [
          StationTimetableDirection(
            name: '상록수 방면',
            departures: [
              StationTimetableDeparture(
                directionName: '상록수 방면',
                seconds: 36000,
                departureAt: DateTime.utc(2026, 8, 11, 1),
              ),
            ],
          ),
        ],
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    final data = await serverRepository.load(
      _sadangLine4,
      DateTime.utc(2026, 8, 11),
    );

    expect(data.status, NextTrainWidgetStatus.available);
    expect(data.directions.map((d) => d.name), ['상록수 방면']);
    expect(data.selection, same(_sadangLine4));
  });

  test('출발 방향이 비어 있으면 server 응답을 unavailable으로 표현한다', () async {
    final fake = _RecordingServerTimetableFake(
      timetable: const StationTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-4',
        dayType: StationTimetableDayType.weekday,
        directions: [],
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    final data = await serverRepository.load(
      _sadangLine4,
      DateTime.utc(2026, 8, 11),
    );

    expect(data.status, NextTrainWidgetStatus.timetableUnavailable);
    expect(data.selection, same(_sadangLine4));
  });

  test('흡수 station ID 즐겨찾기도 대표 station-line으로 선택한다', () async {
    await catalogDatabase.customStatement('''
      INSERT INTO station_aliases (station_id, alias, normalized_alias)
      VALUES ('station-sadang', 'station-sadang-old', 'station-sadang-old')
    ''');
    await _favorite(userDatabase, 'station-sadang-old');

    final selections = await repository.availableSelections();

    expect(selections.map((item) => '${item.stationId}|${item.lineId}'), [
      'station-sadang|seoul-2',
      'station-sadang|seoul-4',
    ]);
  });

  test('흡수 station ID로 저장된 위젯 선택도 대표 ID로 시간표를 조회한다', () async {
    await catalogDatabase.customStatement('''
      INSERT INTO station_aliases (station_id, alias, normalized_alias)
      VALUES ('station-sadang', 'station-sadang-old', 'station-sadang-old')
    ''');
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: _RecordingServerTimetableFake(
        timetable: _serverTimetable(
          stationId: 'station-sadang',
          lineId: 'seoul-4',
          departureAt: DateTime.utc(2026, 7, 9, 20),
        ),
      ),
    );

    final data = await serverRepository.load(
      const WidgetStationSelection(
        stationId: 'station-sadang-old',
        lineId: 'seoul-4',
        stationName: '사당',
        lineName: '수도권 4호선',
      ),
      DateTime.utc(2026, 7, 9, 20),
    );

    expect(data.selection.stationId, 'station-sadang');
    expect(data.status, NextTrainWidgetStatus.available);
  });

  test(
    'availableSelections는 직접 ID·단일 별칭을 배치 해석하고 모호한 별칭·미등록 역은 제외한다',
    () async {
      await catalogDatabase.customStatement('''
      INSERT INTO stations (
        id, name_ko, name_en, name_sub, normalized_name, region,
        data_quality_level, data_source_type
      ) VALUES ('station-isu', '이수', 'Isu', '', '이수', '수도권',
        'LEVEL_2', 'OFFICIAL_FILE')
    ''');
      await catalogDatabase.customStatement('''
      INSERT INTO station_lines (
        station_id, line_id, station_code, line_sequence, platform_info
      ) VALUES ('station-isu', 'seoul-4', '432', 27, '당고개 / 오이도')
    ''');
      await catalogDatabase.customStatement('''
      INSERT INTO station_aliases (station_id, alias, normalized_alias)
      VALUES
        ('station-isu', 'station-isu-legacy', 'station-isu-legacy'),
        ('station-sadang', 'station-ambiguous', 'station-ambiguous'),
        ('station-isu', 'station-ambiguous', 'station-ambiguous')
    ''');
      await _favorite(userDatabase, 'station-sadang');
      await _favorite(userDatabase, 'station-isu-legacy');
      await _favorite(userDatabase, 'station-ambiguous');
      await _favorite(userDatabase, 'station-nonexistent');

      final selections = await repository.availableSelections();

      expect(selections.map((item) => '${item.stationId}|${item.lineId}'), [
        'station-sadang|seoul-2',
        'station-sadang|seoul-4',
        'station-isu|seoul-4',
      ]);
    },
  );

  test('데이터팩 갱신으로 역-노선 연결이 사라지면 서버 호출 없이 unavailable 폴백한다', () async {
    final fake = _RecordingServerTimetableFake(
      timetable: _serverTimetable(
        stationId: 'station-sadang',
        lineId: 'seoul-9',
        departureAt: DateTime.utc(2026, 8, 11, 1),
      ),
    );
    final serverRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: fake,
    );

    final data = await serverRepository.load(
      const WidgetStationSelection(
        stationId: 'station-sadang',
        lineId: 'seoul-9',
        stationName: '사당',
        lineName: '수도권 9호선',
      ),
      DateTime.utc(2026, 8, 11),
    );

    expect(data.status, NextTrainWidgetStatus.timetableUnavailable);
    expect(data.directions, isEmpty);
    expect(fake.nextRequests, 0);
  });

  test('모든 출발 시각이 만료(과거)면 unavailable로 폴백하고 선행 만료 뒤 예정 열차는 선택한다', () async {
    final now = DateTime.utc(2026, 8, 11, 10, 0);
    final allExpiredRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: _RecordingServerTimetableFake(
        timetable: StationTimetable(
          stationId: 'station-sadang',
          lineId: 'seoul-4',
          dayType: StationTimetableDayType.weekday,
          directions: [
            StationTimetableDirection(
              name: '상록수 방면',
              departures: [
                StationTimetableDeparture(
                  directionName: '상록수 방면',
                  seconds: 35700,
                  departureAt: now.subtract(const Duration(minutes: 5)),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    final expiredData = await allExpiredRepository.load(_sadangLine4, now);
    expect(expiredData.status, NextTrainWidgetStatus.timetableUnavailable);
    expect(expiredData.directions, isEmpty);

    final mixedRepository = NextTrainWidgetRepository(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      timetableRepository: _RecordingServerTimetableFake(
        timetable: StationTimetable(
          stationId: 'station-sadang',
          lineId: 'seoul-4',
          dayType: StationTimetableDayType.weekday,
          directions: [
            StationTimetableDirection(
              name: '상록수 방면',
              departures: [
                const StationTimetableDeparture(
                  directionName: '상록수 방면',
                  seconds: 35600,
                ),
                StationTimetableDeparture(
                  directionName: '상록수 방면',
                  seconds: 35940,
                  departureAt: now.subtract(const Duration(minutes: 1)),
                ),
                StationTimetableDeparture(
                  directionName: '상록수 방면',
                  seconds: 36300,
                  departureAt: now.add(const Duration(minutes: 5)),
                ),
              ],
            ),
          ],
        ),
      ),
    );

    final mixedData = await mixedRepository.load(_sadangLine4, now);
    expect(mixedData.status, NextTrainWidgetStatus.available);
    expect(mixedData.directions.map((d) => d.name), ['상록수 방면']);
    expect(mixedData.directions.single.departureLabel, '19:05');
  });
}

const _sadangLine4 = WidgetStationSelection(
  stationId: 'station-sadang',
  lineId: 'seoul-4',
  stationName: '사당',
  lineName: '수도권 4호선',
);

Future<void> _seedStations(CatalogDatabase database) async {
  await database.customStatement('''
    INSERT INTO operators (id, name_ko, name_en)
    VALUES ('seoul-metro', '서울교통공사', 'Seoul Metro')
  ''');
  await database.customStatement('''
    INSERT INTO lines (id, operator_id, name_ko, name_en, color)
    VALUES
      ('seoul-2', 'seoul-metro', '수도권 2호선', 'Line 2', '#00A84D'),
      ('seoul-4', 'seoul-metro', '수도권 4호선', 'Line 4', '#00A5DE')
  ''');
  await database.customStatement('''
    INSERT INTO stations (
      id, name_ko, name_en, name_ja, name_zh_hans, name_sub, normalized_name, region,
      data_quality_level, data_source_type
    ) VALUES ('station-sadang', '사당', 'Sadang', 'サダン', '舍堂', '', '사당', '수도권',
      'LEVEL_2', 'OFFICIAL_FILE')
  ''');
  await database.customStatement('''
    INSERT INTO station_lines (
      station_id, line_id, station_code, line_sequence, platform_info
    ) VALUES
      ('station-sadang', 'seoul-2', '226', 26, '내선 / 외선'),
      ('station-sadang', 'seoul-4', '433', 28, '당고개 / 오이도')
  ''');
}

Future<void> _favorite(UserDatabase database, String stationId) async {
  await database.customStatement(
    'INSERT INTO favorite_stations (station_id, added_at) VALUES (?, ?)',
    [stationId, DateTime.utc(2026, 7, 10).millisecondsSinceEpoch ~/ 1000],
  );
}

class _RecordingServerTimetableFake implements StationTimetableRepository {
  _RecordingServerTimetableFake({this.timetable, this.error});

  final StationTimetable? timetable;
  final Object? error;
  int nextRequests = 0;

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async {
    nextRequests++;
    if (error != null) throw error!;
    return timetable!;
  }

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) => throw UnimplementedError();

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) => throw UnimplementedError();
}

StationTimetable _serverTimetable({
  required String stationId,
  required String lineId,
  required DateTime departureAt,
}) => StationTimetable(
  stationId: stationId,
  lineId: lineId,
  dayType: StationTimetableDayType.weekday,
  directions: [
    StationTimetableDirection(
      name: '상록수 방면',
      departures: [
        StationTimetableDeparture(
          directionName: '상록수 방면',
          seconds: 90000,
          departureAt: departureAt,
        ),
      ],
    ),
    StationTimetableDirection(
      name: '사당 방면',
      departures: [
        StationTimetableDeparture(
          directionName: '사당 방면',
          seconds: 90300,
          departureAt: departureAt.add(const Duration(minutes: 5)),
        ),
      ],
    ),
  ],
);
