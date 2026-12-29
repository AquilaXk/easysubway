import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';

Future<({Directory dir, CatalogDatabase db, DriftStationRepository repo})>
_openBundledRepository() async {
  final directory = await Directory.systemTemp.createTemp(
    'easysubway-bundled-i18n-',
  );
  final bytes = await File(
    'assets/datapacks/nationwide.sqlite.gz',
  ).readAsBytes();
  final sqliteFile = File('${directory.path}/nationwide.sqlite');
  await sqliteFile.writeAsBytes(gzip.decode(bytes));
  final database = CatalogDatabase.file(sqliteFile);
  final repository = DriftStationRepository(database: database);
  return (dir: directory, db: database, repo: repository);
}

void main() {
  test('번들 데이터팩에서 영어·일본어·중국어 역명 검색과 접미사 포함 질의가 같은 역을 찾는다', () async {
    final env = await _openBundledRepository();
    addTearDown(() async {
      await env.db.close();
      await env.dir.delete(recursive: true);
    });
    final repository = env.repo;

    for (final query in const [
      'Seoul Station',
      'seoul station',
      'seoul',
      'ソウル駅',
      'ソウル',
      '首尔站',
      '首尔',
      '首爾驛',
      '首爾',
    ]) {
      final results = await repository.searchStations(query);
      expect(
        results.map((station) => station.id),
        contains('station-2af75c3d707b'),
        reason: 'Seoul Station query="$query"',
      );
      expect(
        results.first.id,
        'station-2af75c3d707b',
        reason: 'exact match rank-0 for query="$query"',
      );
    }

    for (final query in const [
      'Gangnam',
      'gangnam',
      'Gangnam Station',
      'gangnam station',
      'カンナム',
      'カンナム駅',
      '江南',
      '江南站',
    ]) {
      final results = await repository.searchStations(query);
      expect(
        results,
        isNotEmpty,
        reason: 'Gangnam query="$query" must return matches',
      );
      expect(
        results.first.id,
        'station-gangnam',
        reason: 'Gangnam must rank first for query="$query"',
      );
    }

    // 부분 영문·일본어·중국어 질의도 매칭된다.
    final gangPartial = await repository.searchStations('gang');
    expect(gangPartial.map((s) => s.id), contains('station-gangnam'));

    // 접미사 단독 질의가 무관한 일반 역(Gangnam)을 오염시키지 않는다.
    for (final suffixOnly in const ['station', '駅', '站']) {
      final suffixResults = await repository.searchStations(suffixOnly);
      expect(
        suffixResults.map((s) => s.id),
        isNot(contains('station-gangnam')),
        reason: 'suffix-only query="$suffixOnly" must not strip to empty',
      );
    }
  });

  test('번들 데이터팩 다국어 역명 검색은 권역 필터를 지킨다', () async {
    final env = await _openBundledRepository();
    addTearDown(() async {
      await env.db.close();
      await env.dir.delete(recursive: true);
    });
    final repository = env.repo;

    final busanSeomyeon = await repository.searchStations(
      'Seomyeon',
      region: '부산권',
    );
    expect(busanSeomyeon, isNotEmpty);
    expect(busanSeomyeon.every((s) => s.region == '부산권'), isTrue);
    expect(busanSeomyeon.first.nameKo, '서면');

    final busanSeomyeonStation = await repository.searchStations(
      'Seomyeon Station',
      region: '부산권',
    );
    expect(busanSeomyeonStation, isNotEmpty);
    expect(busanSeomyeonStation.first.nameKo, '서면');

    final capitalSeomyeon = await repository.searchStations(
      'Seomyeon',
      region: '수도권',
    );
    expect(capitalSeomyeon.where((s) => s.nameKo == '서면'), isEmpty);
  });
}
