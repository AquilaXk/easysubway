import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqlite3/sqlite3.dart';

void main() {
  Future<DriftStationRepository> openPack({
    required Directory directory,
    String name = 'nationwide',
    bool dropImportanceColumn = false,
  }) async {
    final bytes = await File(
      'assets/datapacks/nationwide.sqlite.gz',
    ).readAsBytes();
    final sqliteFile = File('${directory.path}/$name.sqlite');
    await sqliteFile.writeAsBytes(gzip.decode(bytes));
    if (dropImportanceColumn) {
      final raw = sqlite3.open(sqliteFile.path);
      try {
        raw.execute('ALTER TABLE stations DROP COLUMN importance_score');
      } finally {
        raw.close();
      }
    }
    return DriftStationRepository(database: CatalogDatabase.file(sqliteFile));
  }

  test('번들 데이터팩 검색은 중요도 점수로 같은 rank의 서울역을 1순위로 둔다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-bundled-importance-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final repository = await openPack(directory: directory);
    addTearDown(repository.database.close);

    for (final query in ['ㅅㅇ', 'seoul', '서울']) {
      final results = await repository.searchStations(query);
      expect(results.first.nameKo, '서울역', reason: '$query 1순위');
    }

    final initial = await repository.searchStations('ㅅㅇ');
    expect(
      initial.map((station) => station.nameKo).take(5).toList(),
      containsAllInOrder(['서울역']),
    );
  });

  test('중요도 컬럼이 없는 구버전 번들 데이터팩도 검색한다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-bundled-importance-legacy-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final repository = await openPack(
      directory: directory,
      name: 'nationwide-legacy',
      dropImportanceColumn: true,
    );
    addTearDown(repository.database.close);

    final results = await repository.searchStations('ㅅㅇ');
    final names = results.map((station) => station.nameKo).toList();

    expect(names, contains('서울역'));
    expect(names.length, greaterThanOrEqualTo(3));
    final seoul = await repository.searchStations('seoul');
    expect(seoul.first.nameKo, '서울역');
  });
}
