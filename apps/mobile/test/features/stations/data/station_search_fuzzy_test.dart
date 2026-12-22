import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('자모 편집거리 퍼지 폴백은 한 자모 오타 질의로 인접 역을 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _seedSearchFixture(database);
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('강낭');

    expect(results.map((station) => station.nameKo), ['강남']);
  });

  test('긴 역명은 자모 두 개 편집까지 허용해 홍대입구 오타 변형을 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _seedSearchFixture(database);
    final repository = DriftStationRepository(database: database);

    final oneEdit = await repository.searchStations('홍대입궈');
    final twoEdits = await repository.searchStations('홍대잎쿠');

    expect(oneEdit.map((station) => station.nameKo), ['홍대입구']);
    expect(twoEdits.map((station) => station.nameKo), ['홍대입구']);
  });

  test('무관한 질의는 퍼지 폴백에서도 빈 결과를 반환한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _seedSearchFixture(database);
    final repository = DriftStationRepository(database: database);

    expect(await repository.searchStations('ㅋㅋㅋㅋㅋ'), isEmpty);
    expect(await repository.searchStations('zzzzzz'), isEmpty);
  });

  test('퍼지 결과는 기존 검색 결과 뒤에 붙고 기존 결과를 중복하지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _seedSearchFixture(database);
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('상록');

    expect(results.map((station) => station.nameKo), ['상록수', '산록']);
  });

  test('퍼지 폴백도 지역·노선 필터를 지킨다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _seedSearchFixture(database);
    final repository = DriftStationRepository(database: database);

    expect(await repository.searchStations('강낭', region: '부산'), isEmpty);
    expect(await repository.searchStationsOnLine('강낭', 'busan-1'), isEmpty);

    final seoulResults = await repository.searchStationsOnLine('강낭', 'seoul-2');
    expect(seoulResults.map((station) => station.nameKo), ['강남']);
  });

  test('퍼지 폴백 결과 수는 상한을 넘지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await _insertStation(database, id: 'station-ganada', nameKo: '가나다');
    for (final name in ['가나바', '가나사', '가나자', '가나차', '가나카']) {
      await _insertStation(database, id: 'station-$name', nameKo: name);
    }
    for (final name in ['가나타', '가나파', '가나하']) {
      await _insertStation(database, id: 'station-$name', nameKo: name);
    }
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('가나다');

    // 기존 완전일치 1개 뒤에 거리순·이름순 상위 퍼지 결과 5개만 붙는다.
    expect(results.map((station) => station.nameKo), [
      '가나다',
      '가나바',
      '가나사',
      '가나자',
      '가나차',
      '가나카',
    ]);
  });
}

Future<void> _seedSearchFixture(CatalogDatabase database) async {
  await database.customStatement('''
    INSERT INTO operators (id, name_ko, name_en)
    VALUES ('op-search', '테스트공사', 'Test')
  ''');
  await database.customStatement('''
    INSERT INTO lines (id, operator_id, name_ko, name_en, color)
    VALUES
      ('seoul-2', 'op-search', '수도권 2호선', 'Seoul Line 2', '#00A84D'),
      ('busan-1', 'op-search', '부산 1호선', 'Busan Line 1', '#F06A00')
  ''');
  await _insertStation(
    database,
    id: 'station-gangnam',
    nameKo: '강남',
    nameEn: 'Gangnam',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-gangnamgu',
    nameKo: '강남구청',
    nameEn: 'Gangnam-gu Office',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-hongdae',
    nameKo: '홍대입구',
    nameEn: 'Hongik Univ.',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-sangnoksu',
    nameKo: '상록수',
    nameEn: 'Sangnoksu',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-sanrok',
    nameKo: '산록',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-sadang',
    nameKo: '사당',
    nameEn: 'Sadang',
    lineId: 'seoul-2',
  );
  await _insertStation(
    database,
    id: 'station-haeundae',
    nameKo: '해운대',
    nameEn: 'Haeundae',
    region: '부산',
    lineId: 'busan-1',
  );
}

Future<void> _insertStation(
  CatalogDatabase database, {
  required String id,
  required String nameKo,
  String nameEn = '',
  String nameSub = '',
  String region = '수도권',
  String? lineId,
}) async {
  await database.customStatement(
    '''
    INSERT INTO stations
      (id, name_ko, name_en, name_sub, normalized_name, region,
       data_quality_level, data_source_type)
    VALUES (?, ?, ?, ?, ?, ?, 'LEVEL_1', 'OFFICIAL_FILE')
    ''',
    [id, nameKo, nameEn, nameSub, nameKo, region],
  );
  if (lineId != null) {
    await database.customStatement(
      '''
      INSERT INTO station_lines (station_id, line_id, station_code, line_sequence)
      VALUES (?, ?, ?, 1)
      ''',
      [id, lineId, id],
    );
  }
}
