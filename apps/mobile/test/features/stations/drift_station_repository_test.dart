import 'dart:io';

import 'package:drift/drift.dart'
    show ApplyInterceptor, QueryExecutor, QueryInterceptor, Variable;
import 'package:drift/native.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/canonical_station_id.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_tables.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('로컬 역 검색은 초성 ㅅㅇ 질의에서 역명 기준 서울역을 상위에 포함한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.customStatement('''
      INSERT INTO stations
        (id, name_ko, name_en, name_sub, normalized_name, region,
         data_quality_level, data_source_type)
      VALUES
        ('station-seoul', '서울역', 'Seoul Station', '', '서울역', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-sau', '사우', '', '', '사우', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-samyang', '삼양', '', '', '삼양', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-seowon', '서원', '', '', '서원', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-suwon', '수원', '', '', '수원', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-suyu', '수유', '', '', '수유', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-sungui', '숭의', '', '', '숭의', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-siu', '시우', '', '', '시우', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-sinwon', '신원', '', '', '신원', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-gongneung', '공릉', '', '서울과학기술대', '공릉', '수도권', 'LEVEL_1', 'OFFICIAL_FILE')
    ''');
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('ㅅㅇ');
    final names = results.map((station) => station.nameKo).toList();

    expect(names, contains('서울역'));
    expect(names.take(3), contains('서울역'));
  });

  test('로컬 역 검색은 같은 rank 안에서 역 중요도 내림차순으로 동순위를 정렬한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.customStatement('''
      INSERT INTO stations
        (id, name_ko, name_en, name_sub, normalized_name, region,
         data_quality_level, data_source_type, importance_score)
      VALUES
        ('station-seoul', '서울역', 'Seoul Station', '', '서울역', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 255914.286),
        ('station-sau', '사우', '', '', '사우', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 100),
        ('station-samyang', '삼양', '', '', '삼양', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 5056.786),
        ('station-seowon', '서원', '', '', '서원', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 50)
    ''');
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('ㅅㅇ');
    final names = results.map((station) => station.nameKo).toList();

    expect(names, ['서울역', '삼양', '사우', '서원']);
  });

  test('로컬 역 검색은 다른 rank의 순서를 중요도보다 앞세운다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.customStatement('''
      INSERT INTO stations
        (id, name_ko, name_en, name_sub, normalized_name, region,
         data_quality_level, data_source_type, importance_score)
      VALUES
        ('station-seoul', '서울역', 'Seoul Station', '', '서울역', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 1),
        ('station-seoulforest', '서울숲', 'Seoul Forest', '', '서울숲', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 999999),
        ('station-seouldae', '서울대입구', 'Seoul Nat''l Univ.', '', '서울대입구', '수도권', 'LEVEL_1', 'OFFICIAL_FILE', 500000)
    ''');
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('서울');
    final names = results.map((station) => station.nameKo).toList();

    expect(names, ['서울역', '서울숲', '서울대입구']);
  });

  test('로컬 영문 검색 seoul은 서울역을 1순위로 두고 접두 일치를 부분 일치보다 앞세운다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.customStatement('''
      INSERT INTO stations
        (id, name_ko, name_en, name_sub, normalized_name, region,
         data_quality_level, data_source_type)
      VALUES
        ('station-seoul', '서울역', 'Seoul Station', '', '서울역', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-gyeongma', '경마공원', 'Seoul Racecourse Park', '', '경마공원', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-gyodae', '교대', 'Seoul Nat''l Univ. of Education', '', '교대', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-seoulforest', '서울숲', 'Seoul Forest', '', '서울숲', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
        ('station-gangbyeon', '강변', 'Gangbyeon(Dongseoul Bus Terminal)', '', '강변', '수도권', 'LEVEL_1', 'OFFICIAL_FILE')
    ''');
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('seoul');
    final names = results.map((station) => station.nameKo).toList();

    expect(names.first, '서울역');
    expect(names.last, '강변');
    expect(names.indexOf('강변'), greaterThan(names.indexOf('경마공원')));
    expect(names.indexOf('강변'), greaterThan(names.indexOf('서울숲')));
  });

  test('로컬 역 검색은 역명·역 suffix·영문명만으로 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    for (final query in ['상록수', '상록수역', 'Sangnoksu']) {
      final results = await repository.searchStations(query);

      expect(results, hasLength(1), reason: query);
      expect(results.single.id, 'station-sangnoksu', reason: query);
      expect(results.single.nameKo, '상록수', reason: query);
      expect(results.single.lines.single.stationCode, '448', reason: query);
    }
  });

  test('로컬 역 검색은 영어·일본어·중국어 역명으로 같은 역을 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "UPDATE stations SET name_ja = 'サンノクス', name_zh_hans = '常绿树', "
      "name_zh_hant = '常綠樹' WHERE id = 'station-sangnoksu'",
    );
    final repository = DriftStationRepository(database: database);

    for (final query in ['Sangnoksu', 'サンノクス', '常绿树', '常綠樹', '상록수']) {
      final results = await repository.searchStations(query);

      expect(results, hasLength(1), reason: query);
      expect(results.single.id, 'station-sangnoksu', reason: query);
      expect(results.single.nameJa, 'サンノクス', reason: query);
      expect(results.single.nameZhHans, '常绿树', reason: query);
      expect(results.single.nameZhHant, '常綠樹', reason: query);
    }
  });

  test('Stations 테이블은 다국어 역명과 중요도 컬럼 정의를 노출한다', () {
    final table = Stations();

    for (final read in <Object? Function()>[
      () => table.nameJa,
      () => table.nameZhHans,
      () => table.nameZhHant,
      () => table.importanceScore,
    ]) {
      expect(read, throwsUnsupportedError);
    }
  });

  test('StationSearchResult.fromJson은 다국어 역명을 보존한다', () {
    final result = StationSearchResult.fromJson({
      'id': 'station-seoul',
      'nameKo': '서울역',
      'nameEn': 'Seoul Station',
      'nameJa': 'ソウル駅',
      'nameZhHans': '首尔站',
      'nameZhHant': '首爾驛',
      'region': '수도권',
      'dataQualityLevel': 'LEVEL_1',
      'lastVerifiedAt': '2026-12-22',
      'lines': <Object?>[],
    });

    expect(result.nameJa, 'ソウル駅');
    expect(result.nameZhHans, '首尔站');
    expect(result.nameZhHant, '首爾驛');
  });

  test('로컬 역 검색은 초성 질의로 역명 접두를 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES "
      "('station-surisan', '수리산', 'Surisan', '', '수리산', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE'), "
      "('station-sanbon', '산본', 'Sanbon', '', '산본', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE'), "
      "('station-seomyeon', '서면', 'Seomyeon', '', '서면', "
      "'부산', 'LEVEL_1', 'OFFICIAL_FILE')",
    );
    final repository = DriftStationRepository(database: database);

    final byS = await repository.searchStations('ㅅ');
    expect(byS.map((s) => s.nameKo), containsAll(['수리산', '산본', '상록수']));

    final bySb = await repository.searchStations('ㅅㅂ');
    expect(bySb.map((s) => s.nameKo), contains('산본'));
    expect(bySb.map((s) => s.nameKo), isNot(contains('수리산')));

    final busanOnly = await repository.searchStations('ㅅ', region: '부산');
    expect(busanOnly.map((s) => s.nameKo), contains('서면'));
    expect(busanOnly.map((s) => s.region), everyElement('부산'));
  });

  test('로컬 역 검색은 호선명·역번호만으로는 결과를 내지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    for (final query in ['448', '4호선', '4호선 상록수', '수인분당선']) {
      final results = await repository.searchStations(query);

      expect(results, isEmpty, reason: query);
    }
  });

  test('로컬 역 검색은 부역명(name_sub)으로도 역을 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES ('station-gongneung', '공릉', '', '서울과학기술대', '공릉', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
    );
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('서울과학기술대');

    expect(results, hasLength(1));
    expect(results.single.id, 'station-gongneung');
    expect(results.single.nameKo, '공릉');
  });

  test('로컬 역 검색은 빈 값과 결과 없는 검색어를 빈 목록으로 반환한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    for (final query in ['', '   ', '없는역']) {
      final results = await repository.searchStations(query);

      expect(results, isEmpty, reason: query);
    }
  });

  test('로컬 역 검색은 warm 전후·중복 warm에서 결과 집합과 순서가 같다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES "
      "('station-surisan', '수리산', 'Surisan', '', '수리산', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE'), "
      "('station-sanbon', '산본', 'Sanbon', '', '산본', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
    );
    final repository = DriftStationRepository(database: database);

    Future<List<String>> idsFor(String query) async {
      final results = await repository.searchStations(query);
      return results.map((station) => station.id).toList(growable: false);
    }

    final beforeWarm = await idsFor('ㅅ');
    await Future.wait([
      repository.warmSearchCache(),
      repository.warmSearchCache(),
    ]);
    final afterWarm = await idsFor('ㅅ');
    final afterSecondSearch = await idsFor('ㅅ');

    expect(afterWarm, beforeWarm);
    expect(afterSecondSearch, beforeWarm);
    expect(await idsFor('상'), await idsFor('상'));
  });

  test('로컬 역 검색은 중간 문자열(substring) 매칭을 유지한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES "
      "('station-mid-sangnok', '테스트상록중앙', 'MidSangnok', '', "
      "'테스트상록중앙', '수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
    );
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchStations('상록');
    expect(
      results.map((station) => station.id),
      contains('station-mid-sangnok'),
    );
    expect(results.map((station) => station.id), contains('station-sangnoksu'));
  });

  test('로컬 역 검색은 1글자 비초성 부분일치 질의에서도 거짓 음성 없이 역을 찾는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES "
      "('station-gangnam', '강남', 'Gangnam', '', '강남', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE'), "
      "('station-gangnamgu', '강남구청', 'Gangnam-gu Office', '', '강남구청', "
      "'수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
    );
    final repository = DriftStationRepository(database: database);

    final byNam = await repository.searchStations('남');
    expect(
      byNam.map((station) => station.id),
      containsAll(['station-gangnam', 'station-gangnamgu']),
    );

    final byRok = await repository.searchStations('록');
    expect(byRok.map((station) => station.id), contains('station-sangnoksu'));

    final bySu = await repository.searchStations('수');
    expect(bySu.map((station) => station.id), contains('station-sangnoksu'));
  });

  test('로컬 역 검색은 결과 상한 40과 완전일치 예외를 지킨다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final buffer = StringBuffer();
    for (var i = 0; i < 50; i++) {
      if (i > 0) {
        buffer.write(', ');
      }
      final id = 'station-bulk-$i';
      final name = '상테스트$i';
      buffer.write(
        "('$id', '$name', 'Sang$i', '', '$name', "
        "'수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
      );
    }
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES ${buffer.toString()}",
    );
    final repository = DriftStationRepository(database: database);

    final prefixResults = await repository.searchStations('상');
    expect(prefixResults.length, lessThanOrEqualTo(40));

    // 동명 완전일치가 40을 넘어도 잘리지 않는다.
    final exactBuffer = StringBuffer();
    for (var i = 0; i < 45; i++) {
      if (i > 0) {
        exactBuffer.write(', ');
      }
      exactBuffer.write(
        "('station-exact-$i', '동일역명', 'Same$i', '', '동일역명', "
        "'수도권', 'LEVEL_1', 'OFFICIAL_FILE')",
      );
    }
    await database.customStatement(
      "INSERT INTO stations "
      "(id, name_ko, name_en, name_sub, normalized_name, region, "
      "data_quality_level, data_source_type) "
      "VALUES ${exactBuffer.toString()}",
    );
    repository.invalidateStationSummaryCache();
    final exactResults = await repository.searchStations('동일역명');
    expect(exactResults.length, greaterThanOrEqualTo(45));
    expect(exactResults.every((station) => station.nameKo == '동일역명'), isTrue);
  });

  test('노선 필터 검색과 노선 목록은 로컬 라인 매핑을 사용한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final lines = await repository.listLines();
    final line4 = lines.singleWhere((line) => line.id == 'seoul-4');

    expect(line4.name, '수도권 4호선');
    expect(line4.lineCode, '4');
    expect(line4.region, '수도권');
    expect(line4.active, isTrue);

    expect(
      await repository.searchStationsOnLine('상록수', 'seoul-4'),
      hasLength(1),
    );
    expect(await repository.searchStationsOnLine('', 'seoul-4'), isEmpty);
    expect(
      await repository.searchStationsOnLine('상록수', 'unknown-line'),
      isEmpty,
    );
  });

  test('주변 역 검색은 로컬 좌표로 거리순 정렬과 limit을 적용한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchNearbyStations(
      const CurrentLocation(latitude: 37.3028, longitude: 126.8666),
      radiusMeters: 30000,
      limit: 1,
    );

    expect(results, hasLength(1));
    expect(results.single.id, 'station-sangnoksu');
    expect(results.single.distanceMeters, isNotNull);
  });

  test('주변 역 검색은 극지방 좌표(cosLat <= 0.01)에서도 안전하게 바운딩 박스를 계산한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final results = await repository.searchNearbyStations(
      const CurrentLocation(latitude: 89.9, longitude: 0.0),
      radiusMeters: 1000,
      limit: 10,
    );

    expect(results, isEmpty);
  });

  test('노선도 데이터는 label polygon metadata를 보존한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      '''
      UPDATE route_map_positions
      SET label_polygon = ?
      WHERE station_id = ? AND line_id = ? AND region = ?
      ''',
      [
        '[{"x":166,"y":226},{"x":214,"y":226},{"x":214,"y":246},{"x":166,"y":246}]',
        'station-sangnoksu',
        'seoul-4',
        '수도권',
      ],
    );
    final repository = DriftStationRepository(database: database);

    final map = await repository.getNetworkMap(
      region: '수도권',
      lineId: 'seoul-4',
    );
    final sangnoksu = map.stations.singleWhere(
      (station) => station.id == 'station-sangnoksu',
    );

    expect(
      sangnoksu.position.labelPolygon,
      '[{"x":166,"y":226},{"x":214,"y":226},{"x":214,"y":246},{"x":166,"y":246}]',
    );
  });

  test('노선도 데이터는 SQLite REAL 좌표를 int 모델로 반올림한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      UPDATE route_map_positions
      SET x = 1492.231, y = 753.807
      WHERE station_id = 'station-sangnoksu' AND line_id = 'seoul-4'
      ''');
    final repository = DriftStationRepository(database: database);

    final map = await repository.getNetworkMap(
      region: '수도권',
      lineId: 'seoul-4',
    );
    final position = map.stations
        .singleWhere((station) => station.id == 'station-sangnoksu')
        .position;

    expect((position.x, position.y), (1492, 754));
  });

  test('역 상세와 출구, 시설 정보는 로컬 카탈로그의 품질/검증일을 유지한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final detail = await repository.getStationDetail('station-sangnoksu');
    final exits = await repository.listStationExits('station-sangnoksu');
    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    expect(detail.nameKo, '상록수');
    expect(detail.latitude, closeTo(37.3028, 0.001));
    expect(detail.longitude, closeTo(126.8666, 0.001));
    expect(detail.dataQualityLevel, 'LEVEL_2');
    expect(detail.lastVerifiedAt, '2026-06-19');
    expect(exits.single.name, '1번 출구');
    expect(exits.single.latitude, closeTo(37.3021, 0.0001));
    expect(exits.single.longitude, closeTo(126.8661, 0.0001));
    expect(exits.single.hasElevatorConnection, isTrue);
    expect(exits.single.hasStairOnlyPath, StairOnlyPathStatus.unknown);
    expect(exits.single.stairPathLabel, isNull);
    expect(exits.single.lastVerifiedAt, '2026-06-19');
    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    expect(elevator.type, 'ELEVATOR');
    expect(elevator.lastUpdatedAt, '2026-06-19');
  });

  test('역 상세 호선은 정본 팩 station_lines.platform_info JSON을 해석한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final sadang = await repository.getStationDetail('station-sadang');
    final line2 = sadang.lines.singleWhere((line) => line.id == 'seoul-2');
    final line4 = sadang.lines.singleWhere((line) => line.id == 'seoul-4');

    expect(line2.platformInfo.platformType, '상대식');
    expect(line2.platformInfo.unloadDoor, 'RIGHT');
    expect(line2.platformInfo.oppositeCrossing, 'N');
    expect(line2.platformInfo.toiletGate, 'OUTSIDE');
    expect(line4.platformInfo.platformType, '섬식');
    expect(line4.platformInfo.unloadDoor, 'LEFT');
    expect(line4.platformInfo.oppositeCrossing, 'Y');
    expect(line4.platformInfo.toiletGate, 'BOTH');

    final sangnoksu = await repository.getStationDetail('station-sangnoksu');
    final sangnoksu4 = sangnoksu.lines.singleWhere(
      (line) => line.id == 'seoul-4',
    );
    expect(sangnoksu4.platformInfo.platformType, '상대식');
    expect(sangnoksu4.platformInfo.unloadDoor, 'RIGHT');
    expect(sangnoksu4.platformInfo.oppositeCrossing, 'Y');
    expect(sangnoksu4.platformInfo.toiletGate, 'INSIDE');
  });

  test('번들 데이터팩 station_lines.platform_info에 사당·상록수 값이 들어 있다', () async {
    final directory = Directory.systemTemp.createTempSync(
      'bundled-platform-info-',
    );
    addTearDown(() => directory.deleteSync(recursive: true));
    final file = File('${directory.path}/catalog.sqlite')
      ..writeAsBytesSync(
        gzip.decode(
          File('assets/datapacks/nationwide.sqlite.gz').readAsBytesSync(),
        ),
      );
    final database = CatalogDatabase.file(file);
    addTearDown(database.close);
    final repository = DriftStationRepository(database: database);

    final sadang = await repository.getStationDetail('station-sadang');
    final line2 = sadang.lines.singleWhere((entry) => entry.id == 'seoul-2');
    expect(line2.platformInfo.platformType, '상대식');
    expect(line2.platformInfo.unloadDoor, 'RIGHT');
    expect(line2.platformInfo.oppositeCrossing, 'N');
    expect(line2.platformInfo.toiletGate, 'OUTSIDE');
    final line4 = sadang.lines.singleWhere((entry) => entry.id == 'seoul-4');
    expect(line4.platformInfo.platformType, '섬식');
    expect(line4.platformInfo.unloadDoor, 'LEFT');
    expect(line4.platformInfo.oppositeCrossing, 'Y');
    expect(line4.platformInfo.toiletGate, 'BOTH');

    final sangnoksu = await repository.getStationDetail('station-sangnoksu');
    final sangnoksu4 = sangnoksu.lines.singleWhere(
      (line) => line.id == 'seoul-4',
    );
    expect(sangnoksu4.platformInfo.platformType, '상대식');
    expect(sangnoksu4.platformInfo.unloadDoor, 'RIGHT');
    expect(sangnoksu4.platformInfo.oppositeCrossing, 'Y');
    expect(sangnoksu4.platformInfo.toiletGate, 'INSIDE');
  });

  test('StationPlatformInfo는 잘못된 platform_info 값을 빈 값으로 둔다', () {
    for (final raw in <Object?>['', '   ', '내선 / 외선', '{bad json', 42]) {
      final info = StationPlatformInfo.fromRaw(raw);
      expect(info.isEmpty, isTrue, reason: '$raw');
    }
    final parsed = StationPlatformInfo.fromRaw(
      '{"oppositeCrossing":"N","platformType":"상대식","unloadDoor":"RIGHT","toiletGate":"OUTSIDE"}',
    );
    expect(parsed.platformType, '상대식');
    expect(parsed.unloadDoor, 'RIGHT');
    expect(parsed.oppositeCrossing, 'N');
    expect(parsed.toiletGate, 'OUTSIDE');
    expect(parsed.isEmpty, isFalse);
  });

  test('원천의 미설치 기록은 역 시설 목록에 넣지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO facilities (id, station_id, type, name, installation_status)
      VALUES
        ('facility-sangnoksu-lift-absent', 'station-sangnoksu',
         'WHEELCHAIR_LIFT', '상록수역 휠체어리프트 설치 정보', 'NOT_INSTALLED'),
        ('facility-sangnoksu-lift-installed', 'station-sangnoksu',
         'WHEELCHAIR_LIFT', '상록수역 휠체어리프트', 'INSTALLED')
      ''');
    final repository = DriftStationRepository(database: database);

    final facilityIds = (await repository.listStationFacilities(
      'station-sangnoksu',
    )).map((facility) => facility.id);

    expect(facilityIds, contains('facility-sangnoksu-lift-installed'));
    expect(facilityIds, contains('facility-sangnoksu-elevator-1'));
    expect(facilityIds, isNot(contains('facility-sangnoksu-lift-absent')));
  });

  test('미설치 엘리베이터에만 이어진 출구는 엘리베이터 연결로 읽지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO station_exits (id, station_id, exit_number, has_elevator_connection)
      VALUES
        ('exit-sangnoksu-2', 'station-sangnoksu', '2', 0),
        ('exit-sangnoksu-3', 'station-sangnoksu', '3', 0)
      ''');
    await database.customStatement('''
      INSERT INTO facilities (id, station_id, exit_id, type, name, installation_status)
      VALUES
        ('facility-sangnoksu-exit2-elevator-absent', 'station-sangnoksu',
         'exit-sangnoksu-2', 'ELEVATOR', '2번 출구 엘리베이터 설치 정보',
         'NOT_INSTALLED'),
        ('facility-sangnoksu-exit3-elevator', 'station-sangnoksu',
         'exit-sangnoksu-3', 'ELEVATOR', '3번 출구 엘리베이터', 'INSTALLED')
      ''');
    final repository = DriftStationRepository(database: database);

    final exits = await repository.listStationExits('station-sangnoksu');
    final facilityIds = (await repository.listStationFacilities(
      'station-sangnoksu',
    )).map((facility) => facility.id);

    final connected = {
      for (final exit in exits) exit.id: exit.hasElevatorConnection,
    };
    expect(connected['exit-sangnoksu-2'], isFalse);
    expect(connected['exit-sangnoksu-3'], isTrue);
    expect(facilityIds, contains('facility-sangnoksu-exit3-elevator'));
    expect(
      facilityIds,
      isNot(contains('facility-sangnoksu-exit2-elevator-absent')),
    );
  });

  test('역 상세는 모든 노선에서 미설치가 확인된 시설 유형만 없음으로 싣는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO station_facility_evidence (
        station_id, line_id, facility_type, evidence_kind, source_id,
        source_snapshot_id, provider_record_hash, evidence_hash,
        provenance_kind
      )
      VALUES
        ('station-sadang', 'seoul-2', 'WHEELCHAIR_LIFT', 'NOT_EXISTS',
         'src', 'snap', 'p1', 'e1', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-4', 'WHEELCHAIR_LIFT', 'NOT_EXISTS',
         'src', 'snap', 'p2', 'e2', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-2', 'ELEVATOR', 'NOT_EXISTS',
         'src', 'snap', 'p3', 'e3', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-4', 'ELEVATOR', 'EXISTS',
         'src', 'snap', 'p4', 'e4', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-2', 'ESCALATOR', 'NOT_EXISTS',
         'src', 'snap', 'p5', 'e5', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-2', 'ACCESSIBILITY_STATUS_PROBE', 'UNKNOWN',
         'src', 'snap', 'p6', 'e6', 'OFFICIAL_SOURCE'),
        ('station-sadang', 'seoul-4', 'ACCESSIBILITY_STATUS_PROBE', 'UNKNOWN',
         'src', 'snap', 'p7', 'e7', 'OFFICIAL_SOURCE'),
        ('station-sangnoksu', 'seoul-4', 'ESCALATOR', 'NOT_EXISTS',
         'src', 'snap', 'p8', 'e8', 'OFFICIAL_SOURCE')
      ''');
    final repository = DriftStationRepository(database: database);

    final sadang = await repository.getStationDetail('station-sadang');
    final sangnoksu = await repository.getStationDetail('station-sangnoksu');

    expect(sadang.confirmedAbsentFacilityTypes, {'WHEELCHAIR_LIFT'});
    expect(sangnoksu.confirmedAbsentFacilityTypes, {'ESCALATOR'});
  });

  test('흡수된 station ID로 상세·출구·시설을 요청해도 대표 역을 반환한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO station_aliases (station_id, alias, normalized_alias)
      VALUES ('station-sangnoksu', 'station-sangnoksu-old', 'station-sangnoksu-old')
    ''');
    final repository = DriftStationRepository(database: database);

    final detail = await repository.getStationDetail('station-sangnoksu-old');
    final exits = await repository.listStationExits('station-sangnoksu-old');
    final facilities = await repository.listStationFacilities(
      'station-sangnoksu-old',
    );

    expect(detail.id, 'station-sangnoksu');
    expect(exits, isNotEmpty);
    expect(facilities, isNotEmpty);
  });

  test('상록수역 시설은 검증됨, 알 수 없음, 오래됨 현장 상태를 구분한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    final escalator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-escalator-1',
    );
    final toilet = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-accessible-toilet-1',
    );

    expect(elevator.dataConfidence, 'HIGH');
    expect(elevator.statusTitle, isNot(contains('시설 상태가 확인됐어요')));
    expect(elevator.lastUpdatedAt, '2026-06-19');
    expect(escalator.dataConfidence, 'LOW');
    expect(escalator.statusTitle, isNot(contains('최신 상태를 준비 중이에요')));
    expect(toilet.dataConfidence, 'LOW');
    expect(toilet.statusTitle, isNot(contains('최신 상태를 준비 중이에요')));
  });

  test('현장 검증 기록이 없는 시설은 역 기준일이 아니라 시설 자체 검증일을 쓴다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      UPDATE facilities
      SET verified_at = 1781913600
      WHERE id = 'facility-sangnoksu-escalator-1'
    ''');
    final repository = DriftStationRepository(database: database);

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    final escalator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-escalator-1',
    );
    expect(escalator.lastUpdatedAt, '2026-06-20');
  });

  test('상록수역 시설은 최신 현장 검증 record를 선택한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO data_quality_records (
        id,
        target_type,
        target_id,
        quality_level,
        checked_at
      )
      VALUES
        ('quality-facility-elevator-stale-newer', 'facility', 'facility-sangnoksu-elevator-1', 'FIELD_STALE', 1781913600),
        ('quality-facility-elevator-unknown-undated', 'facility', 'facility-sangnoksu-elevator-1', 'FIELD_UNKNOWN', NULL)
      ''');
    final repository = DriftStationRepository(database: database);

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    expect(elevator.dataConfidence, 'LOW');
    expect(elevator.lastUpdatedAt, '2026-06-20');
    expect(elevator.statusTitle, isNot(contains('최신 상태를 준비 중이에요')));
  });

  test('활성 시설 상태 스냅샷의 고장 상태가 역 상세 시설에 반영된다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-sangnoksu-elevator-outage',
      facilityId: 'facility-sangnoksu-elevator-1',
      status: 'BROKEN',
      operationalStatus: 'OUT_OF_SERVICE',
      observedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 3600,
    );
    final repository = DriftStationRepository(database: database);

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    expect(elevator.status, 'OUT_OF_SERVICE');
    expect(elevator.needsAttention, isTrue);
    final escalator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-escalator-1',
    );
    expect(escalator.status, 'UNKNOWN');
    expect(escalator.needsAttention, isFalse);
  });

  test('활성 시설 상태 스냅샷이 정적 고장 상태를 정상으로 되돌린다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      UPDATE facilities
      SET status = 'BROKEN'
      WHERE id = 'facility-sangnoksu-elevator-1'
    ''');
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-sangnoksu-elevator-operating',
      facilityId: 'facility-sangnoksu-elevator-1',
      status: 'NORMAL',
      operationalStatus: 'OPERATING',
      observedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 3600,
    );
    final repository = DriftStationRepository(database: database);

    final elevator =
        (await repository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );

    expect(elevator.status, 'NORMAL');
    expect(elevator.needsAttention, isFalse);
  });

  test('만료된 시설 상태 스냅샷은 정적 상태로 폴백한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-sangnoksu-elevator-expired',
      facilityId: 'facility-sangnoksu-elevator-1',
      status: 'BROKEN',
      operationalStatus: 'OUT_OF_SERVICE',
      observedAt: nowSeconds - 7200,
      expiresAt: nowSeconds - 3600,
    );
    final repository = DriftStationRepository(database: database);

    final elevator =
        (await repository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );

    expect(elevator.status, 'NORMAL');
    expect(elevator.needsAttention, isFalse);
  });

  test('알 수 없는 시설 상태 스냅샷은 기존 정적 주의 상태를 지우지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      UPDATE facilities
      SET status = 'BROKEN', operational_status = 'UNAVAILABLE'
      WHERE id = 'facility-sangnoksu-elevator-1'
    ''');
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-sangnoksu-elevator-unknown',
      facilityId: 'facility-sangnoksu-elevator-1',
      status: 'UNKNOWN',
      operationalStatus: 'CHECK_REQUIRED',
      observedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 3600,
    );
    final repository = DriftStationRepository(database: database);

    final elevator =
        (await repository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );

    expect(elevator.status, 'BROKEN');
    expect(elevator.needsAttention, isTrue);
  });

  test('시설 상태 스냅샷은 운영자 확인과 최신 관측 시각 순으로 선택한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final nowSeconds = DateTime.now().toUtc().millisecondsSinceEpoch ~/ 1000;
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-elevator-operator-override',
      facilityId: 'facility-sangnoksu-elevator-1',
      providerId: 'OPERATOR_OVERRIDE',
      status: 'NORMAL',
      operationalStatus: 'OPERATING',
      observedAt: nowSeconds - 300,
      expiresAt: nowSeconds + 3600,
    );
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-elevator-newer-outage',
      facilityId: 'facility-sangnoksu-elevator-1',
      status: 'BROKEN',
      operationalStatus: 'OUT_OF_SERVICE',
      observedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 3600,
    );
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-escalator-older-outage',
      facilityId: 'facility-sangnoksu-escalator-1',
      status: 'BROKEN',
      operationalStatus: 'OUT_OF_SERVICE',
      observedAt: nowSeconds - 300,
      expiresAt: nowSeconds + 3600,
    );
    await _insertFacilityStatusSnapshot(
      database,
      id: 'snapshot-escalator-newer-normal',
      facilityId: 'facility-sangnoksu-escalator-1',
      status: 'NORMAL',
      operationalStatus: 'OPERATING',
      observedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 3600,
    );
    final repository = DriftStationRepository(database: database);

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );
    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    final escalator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-escalator-1',
    );

    expect(elevator.status, 'NORMAL');
    expect(elevator.needsAttention, isFalse);
    expect(escalator.status, 'NORMAL');
    expect(escalator.needsAttention, isFalse);
  });

  test('시설 상태 스냅샷 테이블이 없으면 정적 시설 상태를 유지한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('DROP TABLE facility_status_snapshots');
    final repository = DriftStationRepository(database: database);

    final elevator =
        (await repository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );

    expect(elevator.status, 'NORMAL');
    expect(elevator.needsAttention, isFalse);
  });

  test('공개 API의 실시간 시설 상태가 정적 시설 상태를 덮어쓴다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final statusRepository = _FakeStationFacilityStatusRepository([
      const StationFacilityStatusInfo(
        facilityId: 'facility-sangnoksu-elevator-1',
        status: 'BROKEN',
        statusOrigin: 'REALTIME',
      ),
      const StationFacilityStatusInfo(
        facilityId: 'facility-sangnoksu-escalator-1',
        status: 'BROKEN',
        statusOrigin: 'STATIC',
      ),
    ]);
    final repository = DriftStationRepository(
      database: database,
      facilityStatusRepository: statusRepository,
    );

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    expect(statusRepository.requestedStationId, 'station-sangnoksu');
    final elevator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-elevator-1',
    );
    expect(elevator.status, 'OUT_OF_SERVICE');
    expect(elevator.needsAttention, isTrue);
    final escalator = facilities.singleWhere(
      (facility) => facility.id == 'facility-sangnoksu-escalator-1',
    );
    expect(escalator.status, 'UNKNOWN');
    expect(escalator.needsAttention, isFalse);
  });

  test('공개 API 호출 실패와 미확인 실시간 상태는 정적 시설 상태로 폴백한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final failingRepository = DriftStationRepository(
      database: database,
      facilityStatusRepository: _ThrowingStationFacilityStatusRepository(),
    );
    final unknownRepository = DriftStationRepository(
      database: database,
      facilityStatusRepository: _FakeStationFacilityStatusRepository([
        const StationFacilityStatusInfo(
          facilityId: 'facility-sangnoksu-elevator-1',
          status: 'UNKNOWN',
          statusOrigin: 'REALTIME',
        ),
      ]),
    );

    final failingElevator =
        (await failingRepository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );
    final unknownElevator =
        (await unknownRepository.listStationFacilities(
          'station-sangnoksu',
        )).singleWhere(
          (facility) => facility.id == 'facility-sangnoksu-elevator-1',
        );

    expect(failingElevator.status, 'NORMAL');
    expect(failingElevator.needsAttention, isFalse);
    expect(unknownElevator.status, 'NORMAL');
    expect(unknownElevator.needsAttention, isFalse);
  });

  test(
    '로컬 ID와 일치하지 않는 실시간 smrt-elev 고장은 기존 시설·출구 오매칭 없이 역 단위 주의 상태로 반영한다',
    () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();
      final repository = DriftStationRepository(
        database: database,
        facilityStatusRepository: _FakeStationFacilityStatusRepository([
          const StationFacilityStatusInfo(
            facilityId: 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4',
            status: 'BROKEN',
            statusOrigin: 'REALTIME',
          ),
          const StationFacilityStatusInfo(
            facilityId: 'smrt-elev:0424:4:1번 출입구',
            status: 'NORMAL',
            statusOrigin: 'REALTIME',
          ),
          const StationFacilityStatusInfo(
            facilityId: 'smrt-elev:0424:4:2번 출입구',
            status: 'UNDER_CONSTRUCTION',
            statusOrigin: 'REALTIME',
          ),
        ]),
      );

      final facilities = await repository.listStationFacilities(
        'station-sangnoksu',
      );

      final localElevator = facilities.singleWhere(
        (facility) => facility.id == 'facility-sangnoksu-elevator-1',
      );
      expect(localElevator.status, 'NORMAL');
      expect(localElevator.needsAttention, isFalse);
      expect(localElevator.exitId, 'exit-sangnoksu-1');

      final brokenRealtime = facilities.singleWhere(
        (facility) => facility.id == 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4',
      );
      expect(brokenRealtime.stationId, 'station-sangnoksu');
      expect(brokenRealtime.type, 'ELEVATOR');
      expect(brokenRealtime.exitId, isEmpty);
      expect(brokenRealtime.name, isEmpty);
      expect(brokenRealtime.description, isEmpty);
      expect(brokenRealtime.status, 'OUT_OF_SERVICE');
      expect(brokenRealtime.needsAttention, isTrue);

      final cautionRealtime = facilities.singleWhere(
        (facility) => facility.id == 'smrt-elev:0424:4:2번 출입구',
      );
      expect(cautionRealtime.type, 'ELEVATOR');
      expect(cautionRealtime.exitId, isEmpty);
      expect(cautionRealtime.status, 'UNDER_CONSTRUCTION');
      expect(cautionRealtime.needsAttention, isTrue);

      expect(
        facilities.where(
          (facility) => facility.id == 'smrt-elev:0424:4:1번 출입구',
        ),
        isEmpty,
      );
    },
  );

  test('미매칭 smrt-elev 정상·미확인·정적 상태는 주의 시설을 추가하지 않는다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(
      database: database,
      facilityStatusRepository: _FakeStationFacilityStatusRepository([
        const StationFacilityStatusInfo(
          facilityId: 'smrt-elev:0424:4:1번 출입구',
          status: 'NORMAL',
          statusOrigin: 'REALTIME',
        ),
        const StationFacilityStatusInfo(
          facilityId: 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4',
          status: 'UNKNOWN',
          statusOrigin: 'REALTIME',
        ),
        const StationFacilityStatusInfo(
          facilityId: 'smrt-elev:0424:4:2번 출입구',
          status: 'BROKEN',
          statusOrigin: 'STATIC',
        ),
      ]),
    );

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    expect(
      facilities.where((facility) => facility.id.startsWith('smrt-elev:')),
      isEmpty,
    );
    expect(facilities.where((facility) => facility.needsAttention), isEmpty);
  });

  test('미매칭 비-smrt-elev 또는 비정규 ID 실시간 고장은 오매칭 방지를 위해 무시한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(
      database: database,
      facilityStatusRepository: _FakeStationFacilityStatusRepository([
        const StationFacilityStatusInfo(
          facilityId: 'facility-unknown-escalator-99',
          status: 'BROKEN',
          statusOrigin: 'REALTIME',
        ),
        const StationFacilityStatusInfo(
          facilityId: 'smrt-elev:invalid-format',
          status: 'BROKEN',
          statusOrigin: 'REALTIME',
        ),
        const StationFacilityStatusInfo(
          facilityId: '   ',
          status: 'BROKEN',
          statusOrigin: 'REALTIME',
        ),
      ]),
    );

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    expect(facilities.where((facility) => facility.needsAttention), isEmpty);
    expect(
      facilities.where(
        (facility) => facility.id == 'facility-unknown-escalator-99',
      ),
      isEmpty,
    );
  });

  test('로컬 시설 행이 비어 있는 역도 실시간 smrt-elev 고장이 있으면 반영한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "DELETE FROM facilities WHERE station_id = 'station-sangnoksu'",
    );
    final repository = DriftStationRepository(
      database: database,
      facilityStatusRepository: _FakeStationFacilityStatusRepository([
        const StationFacilityStatusInfo(
          facilityId: 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4',
          status: 'BROKEN',
          statusOrigin: 'REALTIME',
        ),
      ]),
    );

    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    expect(facilities, hasLength(1));
    expect(facilities.single.id, 'smrt-elev:0424:4:충무로 방면1-1,회현 방면10-4');
    expect(facilities.single.type, 'ELEVATOR');
    expect(facilities.single.status, 'OUT_OF_SERVICE');
    expect(facilities.single.exitId, isEmpty);
  });

  test('존재하지 않는 역 상세 조회는 역 검색 예외를 던진다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    expect(
      () => repository.getStationDetail('non-existent-station'),
      throwsA(isA<StationSearchException>()),
    );
  });

  test('앱 기본 의존성은 catalog DB가 있으면 로컬 역 repository를 사용한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);

    final dependencies = AppDependencies.resolve(
      catalogDatabase: database,
      enablePushNotifications: false,
    );

    expect(dependencies.repository, isA<DriftStationRepository>());
  });

  test('노선도 데이터는 노선별 line track을 track index 순으로 로드한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    // track_index를 일부러 뒤집어 삽입 — ORDER BY track_index 검증.
    await database.customStatement(
      '''
      INSERT INTO route_map_line_tracks
        (region, line_id, track_index, path, svg_color, source_id, source_name,
         source_url, license, license_status, commercial_use_allowed, attribution_required)
      VALUES
        (?, ?, 1, 'M 20 0 L 30 0', '', 's', 'n', 'u', 'l', 'reviewed', 0, 1),
        (?, ?, 0, 'M 0 0 L 10 0', '', 's', 'n', 'u', 'l', 'reviewed', 0, 1)
      ''',
      ['수도권', 'seoul-4', '수도권', 'seoul-4'],
    );
    final repository = DriftStationRepository(database: database);

    final map = await repository.getNetworkMap(
      region: '수도권',
      lineId: 'seoul-4',
    );
    final track = map.lineTracks.singleWhere(
      (track) => track.lineId == 'seoul-4',
    );

    expect(track.paths, ['M 0 0 L 10 0', 'M 20 0 L 30 0']);
  });

  test('station_contacts 테이블이 없어도 역 상세 조회는 빈 연락처 목록을 반환한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);

    final detail = await repository.getStationDetail('station-sangnoksu');

    expect(detail.contacts, isEmpty);
  });

  test('station_contacts 테이블이 있으면 역 상세에 노선 순서대로 역무실 연락처를 매핑한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      CREATE TABLE station_contacts (
        station_id TEXT NOT NULL,
        line_id TEXT NOT NULL,
        phone TEXT NOT NULL,
        phone_raw TEXT NOT NULL,
        source_snapshot_id TEXT NOT NULL,
        PRIMARY KEY (station_id, line_id)
      )
    ''');
    await database.customStatement('''
      INSERT INTO station_contacts (
        station_id, line_id, phone, phone_raw, source_snapshot_id
      )
      VALUES
        ('station-sadang', 'seoul-4', '02-6110-4331', '02-6110-4331', 'snap-1'),
        ('station-sadang', 'seoul-2', '02-6110-2261', '02-6110-2261', 'snap-1'),
        ('station-sangnoksu', 'seoul-4', '031-409-7788', '031-409-7788', 'snap-1')
    ''');
    await database.customStatement('''
      INSERT INTO station_aliases (station_id, alias, normalized_alias)
      VALUES ('station-sangnoksu', 'station-sangnoksu-legacy', 'station-sangnoksu-legacy')
    ''');
    final repository = DriftStationRepository(database: database);

    final sadang = await repository.getStationDetail('station-sadang');
    final sangnoksu = await repository.getStationDetail(
      'station-sangnoksu-legacy',
    );

    expect(sadang.contacts, hasLength(2));
    expect(sadang.contacts[0].lineId, 'seoul-2');
    expect(sadang.contacts[0].lineName, '수도권 2호선');
    expect(sadang.contacts[0].phone, '02-6110-2261');
    expect(sadang.contacts[0].spokenPhone, '02 6110 2261');
    expect(sadang.contacts[1].lineId, 'seoul-4');
    expect(sadang.contacts[1].lineName, '수도권 4호선');
    expect(sadang.contacts[1].phone, '02-6110-4331');
    expect(sadang.contacts[1].spokenPhone, '02 6110 4331');

    expect(sangnoksu.contacts, hasLength(1));
    expect(sangnoksu.contacts.single.lineId, 'seoul-4');
    expect(sangnoksu.contacts.single.lineName, '수도권 4호선');
    expect(sangnoksu.contacts.single.phone, '031-409-7788');
    expect(sangnoksu.contacts.single.spokenPhone, '031 409 7788');
  });

  test('status 컬럼에 NOT_INSTALLED가 기록된 시설도 시설 목록과 출구 엘리베이터 연결에서 제외한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO station_exits (id, station_id, exit_number, has_elevator_connection)
      VALUES ('exit-sangnoksu-4', 'station-sangnoksu', '4', 0)
    ''');
    await database.customStatement('''
      INSERT INTO facilities (id, station_id, exit_id, type, name, status, installation_status)
      VALUES (
        'facility-sangnoksu-exit4-elevator-status-absent',
        'station-sangnoksu',
        'exit-sangnoksu-4',
        'ELEVATOR',
        '4번 출구 미설치 엘리베이터',
        'NOT_INSTALLED',
        ''
      )
    ''');
    final repository = DriftStationRepository(database: database);

    final exits = await repository.listStationExits('station-sangnoksu');
    final facilities = await repository.listStationFacilities(
      'station-sangnoksu',
    );

    final exit4 = exits.singleWhere((exit) => exit.id == 'exit-sangnoksu-4');
    expect(exit4.hasElevatorConnection, isFalse);
    expect(
      facilities.map((facility) => facility.id),
      isNot(contains('facility-sangnoksu-exit4-elevator-status-absent')),
    );
  });

  test('서버 응답 StationDetail.fromJson은 미설치 확인 시설 유형과 역무실 연락처를 보존한다', () {
    final detail = StationDetail.fromJson(const {
      'id': 'station-sadang',
      'nameKo': '사당',
      'nameEn': 'Sadang',
      'nameSub': '',
      'region': '수도권',
      'latitude': 37.4765,
      'longitude': 126.9816,
      'dataQualityLevel': 'LEVEL_1',
      'dataSourceType': 'OFFICIAL_API',
      'lastVerifiedAt': '2026-09-27',
      'lines': [
        {
          'id': 'seoul-2',
          'name': '수도권 2호선',
          'color': '#00A84D',
          'stationCode': '226',
        },
      ],
      'confirmedAbsentFacilityTypes': ['WHEELCHAIR_LIFT', 'ELEVATOR'],
      'contacts': [
        {'lineId': 'seoul-2', 'lineName': '수도권 2호선', 'phone': '02-6110-2261'},
      ],
    });

    expect(
      detail.confirmedAbsentFacilityTypes,
      equals({'WHEELCHAIR_LIFT', 'ELEVATOR'}),
    );
    expect(detail.contacts, hasLength(1));
    expect(detail.contacts.single.lineId, 'seoul-2');
    expect(detail.contacts.single.lineName, '수도권 2호선');
    expect(detail.contacts.single.phone, '02-6110-2261');
  });

  test('getNetworkMap(lineId:)는 line_id 필터를 SQL에 푸시다운하고 환승 소속을 유지한다', () async {
    final recorder = _StationSqlRecordingInterceptor();
    final database = CatalogDatabase(
      NativeDatabase.memory().interceptWith(recorder),
    );
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
        INSERT INTO route_map_line_tracks
          (region, line_id, track_index, path, svg_color, source_id, source_name,
           source_url, license, license_status, commercial_use_allowed, attribution_required)
        VALUES
          ('수도권', 'seoul-4', 0, 'M 0 0 L 10 0', '', 's', 'n', 'u', 'l', 'reviewed', 0, 1),
          ('수도권', 'seoul-2', 0, 'M 5 5 L 15 5', '', 's', 'n', 'u', 'l', 'reviewed', 0, 1)
        ''');
    await database.customStatement('''
        INSERT INTO network_edges
          (id, from_node_id, to_node_id, edge_type, service_class, service_pattern,
           accessibility_status, reliability_score)
        VALUES
          ('edge-4', 'station-sangnoksu:seoul-4', 'station-sadang:seoul-4',
           'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('edge-2', 'station-sadang:seoul-2', 'station-sangnoksu:seoul-2',
           'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100)
        ''');
    final repository = DriftStationRepository(database: database);
    await repository.warmSearchCache();
    recorder.selects.clear();

    final map = await repository.getNetworkMap(
      region: '수도권',
      lineId: 'seoul-4',
    );
    final detail = await repository.getStationDetail('station-sadang');

    expect(detail.id, 'station-sadang');
    expect(
      map.stations.every((station) => station.lineId == 'seoul-4'),
      isTrue,
    );
    expect(map.lineTracks.map((track) => track.lineId), ['seoul-4']);
    expect(map.edges.map((edge) => edge.id), contains('edge-4'));
    expect(map.edges.map((edge) => edge.lineId), everyElement('seoul-4'));
    expect(
      map.stationLineMemberships
          .where((membership) => membership.stationId == 'station-sadang')
          .map((membership) => membership.lineId),
      containsAll(['seoul-2', 'seoul-4']),
    );
    expect(
      recorder.selects.any(
        (sql) =>
            sql.contains('FROM route_map_positions rmp') &&
            sql.contains('sl.line_id = ?'),
      ),
      isTrue,
    );
    expect(
      recorder.selects.any(
        (sql) =>
            sql.contains('FROM route_map_line_tracks') &&
            sql.contains('line_id = ?'),
      ),
      isTrue,
    );
    expect(
      recorder.selects.any(
        (sql) =>
            sql.contains('FROM network_edges') &&
            sql.contains('from_node_id IN (') &&
            !sql.contains('SUBSTR('),
      ),
      isTrue,
    );

    final fullMap = await repository.getNetworkMap(region: '수도권');
    expect(fullMap.edges.map((edge) => edge.id), contains('edge-4'));
    expect(
      fullMap.lineTracks.map((track) => track.lineId),
      containsAll(['seoul-4', 'seoul-2']),
    );
    final defaultRegionMap = await repository.getNetworkMap();
    expect(defaultRegionMap.selectedRegion, '수도권');

    repository.invalidateStationSummaryCache();
    final afterInvalidate = await repository.getStationDetail('station-sadang');
    expect(afterInvalidate.id, 'station-sadang');
  });

  test('getNetworkMap은 지역·소스·소속 조회를 중복 없이 묶고 전국 엣지 풀스캔을 하지 않는다', () async {
    final recorder = _StationSqlRecordingInterceptor();
    final database = CatalogDatabase(
      NativeDatabase.memory().interceptWith(recorder),
    );
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement('''
      INSERT INTO network_edges
        (id, from_node_id, to_node_id, edge_type, service_class, service_pattern,
         accessibility_status, reliability_score)
      VALUES
        ('edge-4', 'station-sangnoksu:seoul-4', 'station-sadang:seoul-4',
         'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100)
    ''');
    final repository = DriftStationRepository(database: database);
    recorder.selects.clear();

    final map = await repository.getNetworkMap(region: '수도권');

    expect(
      recorder.selects.where((sql) => sql.contains('SELECT DISTINCT region')),
      hasLength(1),
    );
    expect(
      recorder.selects.where(
        (sql) => sql.contains('FROM route_map_positions rmp'),
      ),
      hasLength(2),
    );
    final edgeQueries = recorder.selects
        .where((sql) => sql.contains('FROM network_edges'))
        .toList(growable: false);
    expect(edgeQueries, isNotEmpty);
    expect(edgeQueries, everyElement(contains('from_node_id IN (')));
    expect(recorder.selects.length, lessThanOrEqualTo(5));
    expect(map.selectedRegion, '수도권');
    expect(map.edges.map((edge) => edge.id), contains('edge-4'));
    final sourceIds = map.positionSources
        .map((source) => source.id)
        .toList(growable: false);
    expect(sourceIds, orderedEquals([...sourceIds]..sort()));
  });

  test('역 상세의 미설치 시설 판정은 노선 수를 서브쿼리로 다시 세지 않는다', () async {
    final recorder = _StationSqlRecordingInterceptor();
    final database = CatalogDatabase(
      NativeDatabase.memory().interceptWith(recorder),
    );
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);
    recorder.selects.clear();

    final detail = await repository.getStationDetail('station-sadang');

    expect(detail.lines.map((line) => line.id), ['seoul-2', 'seoul-4']);
    final evidenceQueries = recorder.selects
        .where((sql) => sql.contains('station_facility_evidence'))
        .toList(growable: false);
    expect(evidenceQueries, hasLength(1));
    expect(evidenceQueries.single, contains('HAVING COUNT(*) = ?'));
    expect(
      evidenceQueries.single,
      isNot(contains('SELECT COUNT(*) FROM station_lines')),
    );
  });

  test('findStationNamesByIds는 여러 역 이름을 단일 IN 조회로 반환한다', () async {
    final interceptor = _StationSqlRecordingInterceptor();
    final database = CatalogDatabase(
      NativeDatabase.memory().interceptWith(interceptor),
    );
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    final repository = DriftStationRepository(database: database);
    interceptor.selects.clear();

    final names = await repository.findStationNamesByIds([
      'station-sangnoksu',
      'station-sadang',
      'station-missing',
      'station-sadang',
    ]);

    expect(names, {'station-sangnoksu': '상록수', 'station-sadang': '사당'});
    expect(interceptor.selects, hasLength(1));
    expect(interceptor.selects.single, contains('FROM stations WHERE id IN ('));
    expect(interceptor.selects.single, isNot(contains('station_lines')));
  });

  test('findCanonicalStationIds는 빈 입력·다중 청크(>500)·별칭 매핑을 정확히 해석한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();
    await database.customStatement(
      "INSERT INTO station_aliases (station_id, alias, normalized_alias) "
      "VALUES ('station-sangnoksu', 'station-alias-501', 'stationalias501')",
    );

    expect(await database.findCanonicalStationIds(const []), isEmpty);
    final largeBatch = <String>[
      'station-sangnoksu',
      for (var i = 0; i < 510; i++) 'station-missing-$i',
      'station-alias-501',
    ];
    final resolved = await database.findCanonicalStationIds(largeBatch);
    expect(resolved, {'station-sangnoksu'});
  });

  test(
    'station_exits·data_quality_records·route_map_positions 쿼리가 풀스캔 없이 인덱스를 사용한다',
    () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();

      final exitPlanRows = await database
          .customSelect(
            '''
          EXPLAIN QUERY PLAN
          WITH latest_exit_quality AS (
            SELECT q.target_id, q.quality_level, q.checked_at,
                   ROW_NUMBER() OVER (PARTITION BY q.target_id ORDER BY q.checked_at IS NULL, q.checked_at DESC, q.id DESC) AS rn
            FROM data_quality_records q
            JOIN station_exits se ON se.id = q.target_id
            WHERE se.station_id = ?
              AND UPPER(q.target_type) = 'STATION_EXIT'
          ),
          connected_elevator_exits AS (
            SELECT DISTINCT f.exit_id
            FROM facilities f
            JOIN station_exits se ON se.id = f.exit_id
            WHERE f.station_id = ?
              AND se.station_id = ?
              AND UPPER(f.type) = 'ELEVATOR'
          )
          SELECT e.id
          FROM station_exits e
          LEFT JOIN latest_exit_quality q ON q.target_id = e.id AND q.rn = 1
          LEFT JOIN connected_elevator_exits ce ON ce.exit_id = e.id
          WHERE e.station_id = ?
          ''',
            variables: [
              Variable.withString('station-gangnam'),
              Variable.withString('station-gangnam'),
              Variable.withString('station-gangnam'),
              Variable.withString('station-gangnam'),
            ],
          )
          .get();
      final exitPlanDetails = exitPlanRows
          .map((row) => row.read<String>('detail'))
          .toList();
      expect(
        exitPlanDetails.any((d) => d.contains('idx_station_exits_station')),
        isTrue,
        reason:
            'station_exits lookup must use idx_station_exits_station: $exitPlanDetails',
      );
      expect(
        exitPlanDetails.any(
          (d) => d.contains('idx_data_quality_records_target'),
        ),
        isTrue,
        reason:
            'data_quality_records join must use idx_data_quality_records_target: $exitPlanDetails',
      );
      expect(
        exitPlanDetails.any((d) => d.contains('idx_facilities_station')),
        isTrue,
        reason:
            'connected_elevator_exits must use idx_facilities_station: $exitPlanDetails',
      );
      expect(
        exitPlanDetails.any(
          (d) =>
              d.startsWith('SCAN station_exits') ||
              d.startsWith('SCAN data_quality_records') ||
              d.startsWith('SCAN facilities'),
        ),
        isFalse,
        reason:
            'No full table scan allowed on station_exits/data_quality_records/facilities: $exitPlanDetails',
      );
    },
  );

  test('권역 부분일치 필터·현대 한글 자모 초성·비번호 호선 코드·밀리초/마이크로초 검증일을 처리한다', () async {
    final database = CatalogDatabase.memory();
    addTearDown(database.close);
    await database.seedBaselineIfEmpty();

    await database.customStatement('''
        INSERT INTO lines (id, operator_id, name_ko, color)
        VALUES ('shinbundang', 'seoul-metro', '수도권 신분당선', '#D31145')
      ''');
    await database.customStatement('''
        INSERT INTO stations (
          id, name_ko, name_en, name_sub, normalized_name, region,
          latitude, longitude, data_quality_level, data_source_type, last_verified_at
        )
        VALUES (
          'station-busan-haeundae', '해운대', 'Haeundae', '', '해운대', '부산',
          35.1631, 129.1586, 'LEVEL_1', 'PUBLIC_API', 1750000000000
        )
      ''');
    await database.customStatement('''
        INSERT INTO station_exits (
          id, station_id, exit_number, description,
          has_elevator_connection, data_source_type, last_verified_at
        )
        VALUES (
          'exit-haeundae-1', 'station-busan-haeundae', '1', '해수욕장 방면',
          0, 'PUBLIC_API', 1750000000000000
        )
      ''');

    final repository = DriftStationRepository(database: database);

    // 권역 필터가 부분일치(substring) 경로에서 타 권역 역을 제외한다.
    final filteredSeoul = await repository.searchStations('운대', region: '수도권');
    expect(filteredSeoul, isEmpty);
    final filteredBusan = await repository.searchStations('운대', region: '부산');
    expect(filteredBusan.map((station) => station.id), [
      'station-busan-haeundae',
    ]);

    // 현대 초성 자모(U+1100–U+1112: ᄉᄃ)로 '사당'을 검색한다.
    final modernJamo = await repository.searchStations('\u1109\u1103');
    expect(modernJamo.map((station) => station.id), contains('station-sadang'));

    // 번호 없는 노선('수도권 신분당선')의 lineCode가 '신분당'으로 정규화된다.
    final lines = await repository.listLines();
    final shinbundang = lines.firstWhere((line) => line.id == 'shinbundang');
    expect(shinbundang.region, '수도권');
    expect(shinbundang.lineCode, '신분당');

    // 밀리초(13자리)·마이크로초(16자리) epoch 검증일이 UTC YYYY-MM-DD로 변환된다.
    final detail = await repository.getStationDetail('station-busan-haeundae');
    expect(detail.lastVerifiedAt, '2025-06-15');
    final exits = await repository.listStationExits('station-busan-haeundae');
    expect(exits.single.lastVerifiedAt, '2025-06-15');
  });

  test(
    'listStationExits·listStationFacilities 품질 조회는 idx_data_quality_records_target 두 컬럼을 모두 사용하고 대소문자 target_type을 모두 읽는다',
    () async {
      final interceptor = _StationSqlRecordingInterceptor();
      final database = CatalogDatabase(
        NativeDatabase.memory().interceptWith(interceptor),
      );
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();

      await database.customStatement('''
        INSERT INTO station_exits (
          id, station_id, exit_number, description,
          has_elevator_connection, data_source_type, last_verified_at
        )
        VALUES
          ('exit-upper-1', 'station-sadang', '91', '대문자 품질', 0, 'PUBLIC_API', 1750000000),
          ('exit-lower-2', 'station-sadang', '92', '소문자 품질', 0, 'PUBLIC_API', 1750000000)
      ''');
      await database.customStatement('''
        INSERT INTO facilities (
          id, station_id, exit_id, type, name, status, installation_status,
          floor_from, floor_to, description
        )
        VALUES
          ('fac-upper-1', 'station-sadang', 'exit-upper-1', 'ELEVATOR', '대문자 엘리베이터', 'AVAILABLE', 'INSTALLED', 'B1', '1F', ''),
          ('fac-lower-2', 'station-sadang', 'exit-lower-2', 'ELEVATOR', '소문자 엘리베이터', 'AVAILABLE', 'INSTALLED', 'B1', '1F', '')
      ''');
      await database.customStatement('''
        INSERT INTO data_quality_records (id, target_type, target_id, quality_level, checked_at)
        VALUES
          ('q-exit-upper', 'STATION_EXIT', 'exit-upper-1', 'FIELD_VERIFIED', 1750000000),
          ('q-exit-lower', 'station_exit', 'exit-lower-2', 'FIELD_STALE', 1750000000),
          ('q-fac-upper', 'FACILITY', 'fac-upper-1', 'FIELD_VERIFIED', 1750000000),
          ('q-fac-lower', 'facility', 'fac-lower-2', 'FIELD_STALE', 1750000000)
      ''');

      final repository = DriftStationRepository(database: database);
      interceptor.selects.clear();
      final exits = await repository.listStationExits('station-sadang');
      final exitQuery = interceptor.selects.firstWhere(
        (sql) => sql.contains('latest_exit_quality'),
      );
      final exitPlan =
          (await database
                  .customSelect(
                    'EXPLAIN QUERY PLAN $exitQuery',
                    variables: [
                      Variable.withString('station-sadang'),
                      Variable.withString('station-sadang'),
                      Variable.withString('station-sadang'),
                      Variable.withString('station-sadang'),
                    ],
                  )
                  .get())
              .map((row) => row.read<String>('detail'))
              .toList();
      expect(
        exitPlan.any(
          (detail) =>
              detail.contains('idx_data_quality_records_target') &&
              detail.contains('target_id=?') &&
              detail.contains('target_type=?'),
        ),
        isTrue,
        reason:
            'Expected composite (target_id, target_type) index search, got: $exitPlan',
      );
      expect(
        exits.firstWhere((e) => e.id == 'exit-upper-1').fieldValidationStatus,
        'VERIFIED',
      );
      expect(
        exits.firstWhere((e) => e.id == 'exit-lower-2').fieldValidationStatus,
        'STALE',
      );

      interceptor.selects.clear();
      final facilities = await repository.listStationFacilities(
        'station-sadang',
      );
      final facilityQuery = interceptor.selects.firstWhere(
        (sql) => sql.contains('latest_facility_quality'),
      );
      final facilityPlan =
          (await database
                  .customSelect(
                    'EXPLAIN QUERY PLAN $facilityQuery',
                    variables: [
                      Variable.withString('station-sadang'),
                      Variable.withString('station-sadang'),
                    ],
                  )
                  .get())
              .map((row) => row.read<String>('detail'))
              .toList();
      expect(
        facilityPlan.any(
          (detail) =>
              detail.contains('idx_data_quality_records_target') &&
              detail.contains('target_id=?') &&
              detail.contains('target_type=?'),
        ),
        isTrue,
        reason:
            'Expected composite (target_id, target_type) index search, got: $facilityPlan',
      );
      expect(
        facilities
            .firstWhere((f) => f.id == 'fac-upper-1')
            .fieldValidationStatus,
        'VERIFIED',
      );
      expect(
        facilities
            .firstWhere((f) => f.id == 'fac-lower-2')
            .fieldValidationStatus,
        'STALE',
      );
    },
  );

  test(
    '64-bit 워드 순회 substring 검색이 비트 0·31·32·62·63·64·127·128 경계를 정확히 매칭한다',
    () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.customStatement('''
        INSERT INTO operators (id, name_ko, name_en)
        VALUES ('op-bit', '테스트공사', 'Test')
      ''');
      await database.customStatement('''
        INSERT INTO lines (id, operator_id, name_ko, name_en, color)
        VALUES ('line-bit', 'op-bit', '테스트선', 'Test Line', '#0052A4')
      ''');
      const boundaryIndices = {0, 31, 32, 62, 63, 64, 127, 128};
      for (var i = 0; i < 130; i++) {
        final padded = i.toString().padLeft(3, '0');
        final isBoundary = boundaryIndices.contains(i);
        // 접두 매칭을 피하고 substring(rank 2) 경로만 타도록 앞에 고정 접두를 붙인다.
        final nameKo = isBoundary ? '가$padded특수타겟' : '가$padded일반역';
        await database.customStatement(
          '''
          INSERT INTO stations
            (id, name_ko, name_en, name_sub, normalized_name, region, data_quality_level, data_source_type)
          VALUES (?, ?, '', '', ?, '수도권', 'LEVEL_1', 'OFFICIAL_FILE')
          ''',
          ['st-bit-$padded', nameKo, nameKo],
        );
        await database.customStatement(
          '''
          INSERT INTO station_lines (station_id, line_id, station_code, line_sequence)
          VALUES (?, 'line-bit', ?, ?)
          ''',
          ['st-bit-$padded', padded, i + 1],
        );
      }

      final repository = DriftStationRepository(database: database);
      final results = await repository.searchStationsOnLine(
        '특수타겟',
        'line-bit',
        region: '수도권',
      );
      expect(results.map((r) => r.id).toSet(), {
        for (final idx in boundaryIndices)
          'st-bit-${idx.toString().padLeft(3, '0')}',
      });
    },
  );
}

Future<void> _insertFacilityStatusSnapshot(
  CatalogDatabase database, {
  required String id,
  required String facilityId,
  String providerId = 'SEOUL_METRO_FEED',
  required String status,
  required String operationalStatus,
  int confidence = 90,
  required int observedAt,
  int? expiresAt,
}) {
  final expiresAtSql = expiresAt == null ? 'NULL' : '$expiresAt';
  return database.customStatement('''
    INSERT INTO facility_status_snapshots (
      id, facility_id, provider_id, source_id, source_snapshot_id,
      provider_record_hash, evidence_hash, status, operational_status,
      confidence, observed_at, expires_at
    )
    VALUES (
      '$id', '$facilityId', '$providerId', 'source-seoul-metro',
      'source-snapshot-1', 'provider-hash', 'evidence-hash', '$status',
      '$operationalStatus', $confidence, $observedAt, $expiresAtSql
    )
  ''');
}

class _FakeStationFacilityStatusRepository
    implements StationFacilityStatusRepository {
  _FakeStationFacilityStatusRepository(this.statuses);

  final List<StationFacilityStatusInfo> statuses;
  String? requestedStationId;

  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) async {
    requestedStationId = stationId;
    return statuses;
  }
}

class _ThrowingStationFacilityStatusRepository
    implements StationFacilityStatusRepository {
  @override
  Future<List<StationFacilityStatusInfo>> listStationFacilityStatuses(
    String stationId,
  ) async {
    throw const StationFacilityStatusException('역 정보를 불러오지 못했어요.');
  }
}

class _StationSqlRecordingInterceptor extends QueryInterceptor {
  final List<String> selects = <String>[];

  @override
  Future<List<Map<String, Object?>>> runSelect(
    QueryExecutor executor,
    String statement,
    List<Object?> args,
  ) {
    selects.add(statement);
    return super.runSelect(executor, statement, args);
  }
}
