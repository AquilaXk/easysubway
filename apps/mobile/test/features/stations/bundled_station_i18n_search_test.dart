import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('번들 데이터팩에서 영어·일본어·중국어 역명 검색이 같은 역을 찾는다', () async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-bundled-i18n-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final bytes = await File(
      'assets/datapacks/nationwide.sqlite.gz',
    ).readAsBytes();
    final sqliteFile = File('${directory.path}/nationwide.sqlite');
    await sqliteFile.writeAsBytes(gzip.decode(bytes));
    final database = CatalogDatabase.file(sqliteFile);
    addTearDown(database.close);
    final repository = DriftStationRepository(database: database);

    for (final query in ['Seoul Station', 'ソウル駅', '首尔站']) {
      final results = await repository.searchStations(query);
      final ids = results.map((station) => station.id).toList();
      expect(ids, contains('station-2af75c3d707b'), reason: query);
    }

    final gangnam = await repository.searchStations('カンナム');
    expect(gangnam.map((station) => station.id), contains('station-gangnam'));
    final gangnamZh = await repository.searchStations('江南');
    expect(gangnamZh.map((station) => station.id), contains('station-gangnam'));
    final gangnamEn = await repository.searchStations('Gangnam');
    expect(gangnamEn.map((station) => station.id), contains('station-gangnam'));
  });
}
