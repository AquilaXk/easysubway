import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('64-bit 워드 순회 substring 검색은 후보 수 63·64·65의 마지막 워드 경계를 지킨다', () async {
    const cases = <int, Set<int>>{
      63: {0, 31, 32, 62},
      64: {0, 31, 32, 62, 63},
      65: {0, 31, 32, 62, 63, 64},
    };

    for (final entry in cases.entries) {
      final count = entry.key;
      final boundaryIndices = entry.value;
      final database = CatalogDatabase.memory();
      try {
        await database.customStatement('''
            INSERT INTO operators (id, name_ko, name_en)
            VALUES ('op-word', '테스트공사', 'Test')
          ''');
        await database.customStatement('''
            INSERT INTO lines (id, operator_id, name_ko, name_en, color)
            VALUES ('line-word', 'op-word', '테스트선', 'Test Line', '#0052A4')
          ''');
        for (var i = 0; i < count; i++) {
          final padded = i.toString().padLeft(3, '0');
          final nameKo = boundaryIndices.contains(i)
              ? '가$padded경계타겟'
              : '가$padded일반역';
          await database.customStatement(
            '''
              INSERT INTO stations
                (id, name_ko, name_en, name_sub, normalized_name, region, data_quality_level, data_source_type)
              VALUES (?, ?, '', '', ?, '수도권', 'LEVEL_1', 'OFFICIAL_FILE')
              ''',
            ['st-word-$padded', nameKo, nameKo],
          );
          await database.customStatement(
            '''
              INSERT INTO station_lines (station_id, line_id, station_code, line_sequence)
              VALUES (?, 'line-word', ?, ?)
              ''',
            ['st-word-$padded', padded, i + 1],
          );
        }

        final repository = DriftStationRepository(database: database);
        final results = await repository.searchStationsOnLine(
          '경계타겟',
          'line-word',
          region: '수도권',
        );
        final expectedIds = [
          for (final idx in boundaryIndices.toList()..sort())
            'st-word-${idx.toString().padLeft(3, '0')}',
        ];
        expect(
          results.map((result) => result.id).toList(),
          expectedIds,
          reason: '후보 수 $count의 substring 결과 순서와 집합이 유지되어야 한다',
        );
      } finally {
        await database.close();
      }
    }
  });
}
