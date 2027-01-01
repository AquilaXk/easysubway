import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:flutter_test/flutter_test.dart';

/// 번들 nationwide 데이터팩의 언어별 역명 커버리지와 검색 동작을 실측한다.
///
/// 일본어·중국어 간체 역명은 공식 원천(KRIC 역사정보)이 준 값만 싣고 원천에
/// 값이 없는 역은 한국어로 폴백한다. 임의 번역으로 빈 칸을 채우지 않는다.
final _hangul = RegExp('[가-힣ㄱ-ㅎ]');
final _kana = RegExp('[\u3040-\u30ff]');

const _languageColumns = <(String, String)>[
  ('ko', 'name_ko'),
  ('en', 'name_en'),
  ('ja', 'name_ja'),
  ('zh', 'name_zh_hans'),
];

void main() {
  late CatalogDatabase database;
  late DriftStationRepository repository;
  late List<Map<String, String>> stations;

  setUpAll(() async {
    final directory = await Directory.systemTemp.createTemp(
      'easysubway-name-l10n-coverage-',
    );
    addTearDown(() => directory.delete(recursive: true));
    final bytes = await File(
      'assets/datapacks/nationwide.sqlite.gz',
    ).readAsBytes();
    final sqliteFile = File('${directory.path}/nationwide.sqlite');
    await sqliteFile.writeAsBytes(gzip.decode(bytes));
    database = CatalogDatabase.file(sqliteFile);
    addTearDown(database.close);
    repository = DriftStationRepository(database: database);
    final rows = await database
        .customSelect(
          'SELECT id, name_ko, name_en, name_ja, name_zh_hans FROM stations',
        )
        .get();
    stations = [
      for (final row in rows)
        {
          'id': row.read<String>('id'),
          'ko': row.read<String>('name_ko'),
          'en': row.read<String>('name_en'),
          'ja': row.read<String>('name_ja'),
          'zh': row.read<String>('name_zh_hans'),
        },
    ];
  });

  test('한국어·영어 역명은 모든 역에 있고 일본어·중국어는 기준선 이상 채워져 있다', () {
    int filled(String language) =>
        stations.where((s) => s[language]!.isNotEmpty).length;

    expect(stations.length, greaterThanOrEqualTo(943));
    expect(filled('ko'), stations.length);
    expect(filled('en'), stations.length);
    // 2026-12-22 KRIC 다국어 스냅샷 반영 기준선(ja 825, zh 820). 줄어들면 실패한다.
    expect(filled('ja'), greaterThanOrEqualTo(825));
    expect(filled('zh'), greaterThanOrEqualTo(820));
  });

  test('외국어 역명 칸에는 한글이 섞이지 않고 중국어 칸에는 가나가 없다', () {
    final violations = <String>[];
    for (final station in stations) {
      for (final language in const ['en', 'ja', 'zh']) {
        final value = station[language]!;
        if (_hangul.hasMatch(value)) {
          violations.add('$language 한글 혼입: ${station['ko']} -> $value');
        }
      }
      if (_kana.hasMatch(station['zh']!)) {
        violations.add('zh 가나 혼입: ${station['ko']} -> ${station['zh']}');
      }
    }
    expect(violations, isEmpty);
  });

  test('언어별 역명을 그대로 검색하면 모든 역이 결과에 나온다', () async {
    final misses = <String>[];
    for (final station in stations) {
      for (final (language, _) in _languageColumns) {
        final name = station[language]!;
        if (name.isEmpty) {
          continue;
        }
        final results = await repository.searchStations(name);
        if (!results.any((result) => result.id == station['id'])) {
          misses.add('$language:$name (${station['id']})');
        }
      }
    }
    expect(misses, isEmpty);
  }, timeout: const Timeout(Duration(minutes: 3)));

  test('대표 질의는 영어·일본어·중국어 표기로 같은 역을 찾는다', () async {
    const expectations = <(String, String)>[
      ('Gangnam', '강남'),
      ('gangnam', '강남'),
      ('Seoul Station', '서울역'),
      ('ソウル駅', '서울역'),
      ('カンナム', '강남'),
      ('江南', '강남'),
      ('首尔站', '서울역'),
      ('海云台', '해운대'),
      ('Banwoldang', '반월당'),
    ];
    for (final (query, expectedKo) in expectations) {
      final results = await repository.searchStations(query);
      expect(
        results.map((result) => result.nameKo),
        contains(expectedKo),
        reason: '질의 "$query"',
      );
    }
    expect(await repository.searchStations('zzzz'), isEmpty);
  });

  test('원천에 일본어·중국어 역명이 없는 역은 한국어 역명으로 폴백한다', () async {
    final ja = lookupAppLocalizations(const Locale('ja'));
    final zh = lookupAppLocalizations(const Locale('zh'));
    final en = lookupAppLocalizations(const Locale('en'));
    final results = await repository.searchStations('Banwoldang');
    final banwoldang = results.firstWhere((r) => r.nameKo == '반월당');

    expect(banwoldang.nameJa, isEmpty);
    expect(banwoldang.nameZhHans, isEmpty);
    expect(banwoldang.localizedNameOf(ja), '반월당');
    expect(banwoldang.localizedNameOf(zh), '반월당');
    expect(banwoldang.localizedNameOf(en), 'Banwoldang');
  });
}
