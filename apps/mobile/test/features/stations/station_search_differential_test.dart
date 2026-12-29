import 'dart:io';
import 'dart:math' as math;

import 'package:drift/native.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/bundled_datapack.dart';

/// 번들 전국 943개 역 데이터팩 전체를 대상으로 최적화된 비트마스크/Bloom/대역 DP
/// 검색 결과를 단순 전수(brute-force) 참조 오라클과 교차 검증한다.
void main() {
  test(
    '전국 943개 역에서 비트마스크·1-gram Bloom·대역 퍼지 DP 검색이 전수 오라클과 100% 일치한다',
    () async {
      final workDir = Directory.systemTemp.createTempSync(
        'station-search-diff-',
      );
      addTearDown(() => workDir.deleteSync(recursive: true));
      final packFile = File('${workDir.path}/nationwide.sqlite')
        ..writeAsBytesSync(readBundledDatapackBytes());
      final database = CatalogDatabase(NativeDatabase(packFile));
      addTearDown(database.close);

      final oracleStations = await _loadOracleStations(database);
      expect(oracleStations.length, greaterThanOrEqualTo(900));

      final repository = DriftStationRepository(database: database);
      await repository.warmSearchCache();

      const cases = <({String query, String? region, String? lineId})>[
        // 1-char substring (unigram Bloom 경로)
        (query: '강', region: null, lineId: null),
        (query: '남', region: null, lineId: null),
        (query: '구', region: null, lineId: null),
        (query: '산', region: null, lineId: null),
        (query: 'a', region: null, lineId: null),
        // 2+ char prefix / substring (2-gram Bloom 경로)
        (query: '강남', region: null, lineId: null),
        (query: '구청', region: null, lineId: null),
        (query: '문화', region: null, lineId: null),
        (query: '상록', region: null, lineId: null),
        (query: 'sang', region: null, lineId: null),
        (query: 'seoul', region: null, lineId: null),
        (query: '서울역', region: null, lineId: null),
        // 다국어 역명(영문·일본어·중국어 및 접미사 포함/단독 질의)
        (query: 'Gangnam', region: null, lineId: null),
        (query: 'Gangnam Station', region: null, lineId: null),
        (query: 'Seoul Station', region: null, lineId: null),
        (query: 'カンナム', region: null, lineId: null),
        (query: 'カンナム駅', region: null, lineId: null),
        (query: 'ソウル', region: null, lineId: null),
        (query: 'ソウル駅', region: null, lineId: null),
        (query: '江南', region: null, lineId: null),
        (query: '江南站', region: null, lineId: null),
        (query: '首尔', region: null, lineId: null),
        (query: '首尔站', region: null, lineId: null),
        (query: 'station', region: null, lineId: null),
        (query: '駅', region: null, lineId: null),
        (query: '站', region: null, lineId: null),
        // 초성 질의
        (query: 'ㅅ', region: null, lineId: null),
        (query: 'ㅅㅂ', region: null, lineId: null),
        (query: 'ㄱㄴ', region: null, lineId: null),
        // 지역·노선 필터 + substring/fuzzy
        (query: '구', region: '수도권', lineId: null),
        (query: '구', region: '부산', lineId: null),
        (query: '동', region: '수도권', lineId: 'seoul-2'),
        (query: '산', region: '부산', lineId: 'busan-1'),
        // 퍼지 폴백: 짧은 질의(maxDistance=1) & 긴 질의(maxDistance=2)
        (query: '강넘', region: null, lineId: null),
        (query: '상록슈', region: null, lineId: null),
        (query: '동대문역사문화공언', region: null, lineId: null),
        (query: '없는역xyz', region: null, lineId: null),
        (query: '상록슈', region: '수도권', lineId: 'seoul-4'),
        (query: '강넘', region: '부산', lineId: null),
        // 현대 한글 자모 분해(U+1100/U+1161/U+11A8) -> 퍼지 distance == 0
        (
          query: '\u1100\u1161\u11BC\u1102\u1161\u11B7',
          region: null,
          lineId: null,
        ),
        // 현대 한글 자모 분해 + 비자모 접미('z'): ranked < 3이 보장되어 퍼지 폴백이 U+1161/U+11A8를 실행한다
        (
          query: '\u1109\u1161\u11BC\u1105\u1169\u11A8\u1109\u116Ez',
          region: null,
          lineId: null,
        ),
        // 호환 자모 분해 -> 퍼지 distance == 0
        (query: 'ㄱㅏㅇㄴㅏㅁ', region: null, lineId: null),
      ];

      for (final testCase in cases) {
        final actual = testCase.lineId != null
            ? await repository.searchStationsOnLine(
                testCase.query,
                testCase.lineId!,
                region: testCase.region,
              )
            : await repository.searchStations(
                testCase.query,
                region: testCase.region,
              );
        final expected = _oracleSearch(
          oracleStations,
          testCase.query,
          region: testCase.region,
          lineId: testCase.lineId,
        );
        expect(
          actual.map((s) => s.id).toList(),
          orderedEquals(expected),
          reason:
              'Mismatch for query="${testCase.query}" '
              'region=${testCase.region} lineId=${testCase.lineId}',
        );
      }
    },
  );

  test(
    'station_aliases 공식 별칭·약칭 검색이 오라클과 일치하고 내부 station- ID는 노출하지 않는다',
    () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();
      await database.customStatement('''
        INSERT INTO station_aliases (station_id, alias, normalized_alias)
        VALUES
          ('station-sangnoksu', '안산상록역', '안산상록역'),
          ('station-sangnoksu', 'SNU-Alias', 'snualias'),
          ('station-sangnoksu', '   ', '   '),
          ('station-sangnoksu', 'station-sangnoksu-absorbed', 'stationsangnoksuabsorbed')
      ''');

      final oracleStations = await _loadOracleStations(database);
      final repository = DriftStationRepository(database: database);
      await repository.warmSearchCache();

      for (final query in const [
        '안산상록',
        '안산상록역',
        'ㅇㅅㅅㄹ',
        '상록',
        'snu-alias',
        'snualias',
        'station-sangnoksu-absorbed',
      ]) {
        final actual = await repository.searchStations(query);
        final expected = _oracleSearch(oracleStations, query);
        expect(
          actual.map((s) => s.id).toList(),
          orderedEquals(expected),
          reason: 'Alias mismatch for query="$query"',
        );
      }

      final byKoreanAlias = await repository.searchStations('안산상록');
      expect(byKoreanAlias.first.id, 'station-sangnoksu');
      final byAsciiAlias = await repository.searchStations('snualias');
      expect(byAsciiAlias.first.id, 'station-sangnoksu');
      final byInternalId = await repository.searchStations(
        'station-sangnoksu-absorbed',
      );
      expect(byInternalId, isEmpty);

      // 단일 역 조회 경로에서도 station_aliases 조회가 정상 동작한다.
      final freshRepo = DriftStationRepository(database: database);
      final detail = await freshRepo.getStationDetail('station-sangnoksu');
      expect(detail.id, 'station-sangnoksu');

      // station_aliases 테이블이 없는 구 카탈로그에서도 안전하게 빈 별칭으로 동작한다.
      await database.customStatement('DROP TABLE station_aliases');
      final legacyRepo = DriftStationRepository(database: database);
      final legacyResults = await legacyRepo.searchStations('상록수');
      expect(legacyResults.map((s) => s.id), contains('station-sangnoksu'));
    },
  );
}

final class _OracleStation {
  const _OracleStation({
    required this.id,
    required this.nameKo,
    required this.nameEn,
    required this.nameJa,
    required this.nameZhHans,
    required this.nameZhHant,
    required this.nameSub,
    required this.region,
    required this.importanceScore,
    required this.lineIds,
    required this.normalizedTerms,
    required this.chosungTerms,
    required this.jamoTerms,
  });

  final String id;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final String nameSub;
  final String region;
  final double importanceScore;
  final Set<String> lineIds;
  final List<String> normalizedTerms;
  final List<String> chosungTerms;
  final List<List<int>> jamoTerms;
}

Future<List<_OracleStation>> _loadOracleStations(
  CatalogDatabase database,
) async {
  final stationRows = await database.customSelect('''
    SELECT id, name_ko, name_en, name_ja, name_zh_hans, name_zh_hant,
           name_sub, region, importance_score
    FROM stations
    ORDER BY name_ko, id
  ''').get();
  final lineRows = await database.customSelect('''
    SELECT station_id, line_id
    FROM station_lines
  ''').get();
  final linesByStation = <String, Set<String>>{};
  for (final row in lineRows) {
    linesByStation
        .putIfAbsent(row.read<String>('station_id'), () => <String>{})
        .add(row.read<String>('line_id'));
  }
  final aliasRows = await database.customSelect('''
    SELECT sa.station_id, sa.alias, sa.normalized_alias
    FROM station_aliases sa
    WHERE sa.alias NOT LIKE 'station-%'
      AND sa.alias NOT LIKE '%호선%'
      AND NOT EXISTS (
        SELECT 1
        FROM station_lines sl
        WHERE sl.station_id = sa.station_id
          AND sl.station_code = sa.alias
      )
  ''').get();
  final aliasesByStation = <String, List<String>>{};
  for (final row in aliasRows) {
    final list = aliasesByStation.putIfAbsent(
      row.read<String>('station_id'),
      () => <String>[],
    );
    final alias = row.read<String>('alias');
    final normalizedAlias = row.read<String>('normalized_alias');
    if (alias.isNotEmpty) {
      list.add(alias);
    }
    if (normalizedAlias.isNotEmpty && normalizedAlias != alias) {
      list.add(normalizedAlias);
    }
  }

  return [
    for (final row in stationRows)
      () {
        final id = row.read<String>('id');
        final nameKo = row.read<String>('name_ko');
        final nameEn = row.read<String?>('name_en') ?? '';
        final nameJa = row.read<String?>('name_ja') ?? '';
        final nameZhHans = row.read<String?>('name_zh_hans') ?? '';
        final nameZhHant = row.read<String?>('name_zh_hant') ?? '';
        final nameSub = row.read<String?>('name_sub') ?? '';
        final region = row.read<String>('region');
        final importanceScore = row.read<double?>('importance_score') ?? 0.0;
        final terms = <String>[
          ..._koreanTerms(nameKo),
          ..._englishTerms(nameEn),
          ..._japaneseTerms(nameJa),
          ..._chineseTerms(nameZhHans, nameZhHant),
          if (nameSub.isNotEmpty && _norm(nameSub).isNotEmpty) _norm(nameSub),
          ..._aliasTerms(aliasesByStation[id] ?? const []),
        ];
        final chosungs = [
          for (final t in terms)
            if (_chosung(t).isNotEmpty) _chosung(t),
        ];
        final jamos = [for (final t in terms) _jamo(t)];
        return _OracleStation(
          id: id,
          nameKo: nameKo,
          nameEn: nameEn,
          nameJa: nameJa,
          nameZhHans: nameZhHans,
          nameZhHant: nameZhHant,
          nameSub: nameSub,
          region: region,
          importanceScore: importanceScore,
          lineIds: linesByStation[id] ?? const {},
          normalizedTerms: terms,
          chosungTerms: chosungs,
          jamoTerms: jamos,
        );
      }(),
  ];
}

List<String> _oracleSearch(
  List<_OracleStation> stations,
  String query, {
  String? region,
  String? lineId,
}) {
  final normalizedQuery = _norm(query.trim());
  if (normalizedQuery.isEmpty) return const [];
  final regionFilter = region?.trim() ?? '';
  final normalizedRegion = regionFilter.isEmpty
      ? ''
      : normalizeStationRegion(regionFilter);
  final lineFilter = lineId?.trim() ?? '';

  bool matchesFilter(_OracleStation s) {
    if (normalizedRegion.isNotEmpty &&
        normalizeStationRegion(s.region) != normalizedRegion) {
      return false;
    }
    if (lineFilter.isNotEmpty && !s.lineIds.contains(lineFilter)) {
      return false;
    }
    return true;
  }

  final isJamoOnly = _isJamoOnly(normalizedQuery);
  final queryChosung = _chosung(normalizedQuery);
  final ranked = <({_OracleStation station, int rank})>[];
  final rankedIds = <String>{};
  void collectForQuery(String targetQuery, {required bool useJamo}) {
    for (final s in stations) {
      if (!matchesFilter(s) || rankedIds.contains(s.id)) continue;
      int? rank;
      if (useJamo) {
        if (queryChosung.isNotEmpty) {
          var prefix = false;
          for (final tc in s.chosungTerms) {
            if (tc == queryChosung) {
              rank = 0;
              break;
            }
            if (tc.startsWith(queryChosung)) prefix = true;
          }
          rank ??= prefix ? 1 : null;
        }
      } else {
        var best = 3;
        for (final t in s.normalizedTerms) {
          if (t == targetQuery) {
            best = 0;
            break;
          }
          if (t.startsWith(targetQuery)) {
            best = 1;
          } else if (best > 2 && t.contains(targetQuery)) {
            best = 2;
          }
        }
        if (best < 3) rank = best;
      }
      if (rank != null) {
        rankedIds.add(s.id);
        ranked.add((station: s, rank: rank));
      }
    }
  }

  collectForQuery(normalizedQuery, useJamo: isJamoOnly);
  if (!isJamoOnly) {
    final strippedQuery = _stripLocalizedQuerySuffix(normalizedQuery);
    if (strippedQuery != null && !ranked.any((e) => e.rank == 0)) {
      collectForQuery(strippedQuery, useJamo: false);
    }
  }
  ranked.sort((a, b) {
    final byRank = a.rank.compareTo(b.rank);
    if (byRank != 0) return byRank;
    final byImportance = b.station.importanceScore.compareTo(
      a.station.importanceScore,
    );
    if (byImportance != 0) return byImportance;
    final byName = a.station.nameKo.compareTo(b.station.nameKo);
    return byName != 0 ? byName : a.station.id.compareTo(b.station.id);
  });
  var exactCount = 0;
  while (exactCount < ranked.length && ranked[exactCount].rank == 0) {
    exactCount++;
  }
  final limit = math.min(ranked.length, math.max(40, exactCount));
  final results = [for (var i = 0; i < limit; i++) ranked[i].station.id];
  if (ranked.length >= 3) {
    return results;
  }

  final excluded = results.toSet();
  final queryJamo = _jamo(normalizedQuery);
  final maxDist = queryJamo.length <= 1 ? 0 : (queryJamo.length <= 6 ? 1 : 2);
  if (maxDist == 0) return results;

  final fuzzy = <({_OracleStation station, int distance})>[];
  for (final s in stations) {
    if (!matchesFilter(s) || excluded.contains(s.id)) continue;
    var best = maxDist + 1;
    for (final termJamo in s.jamoTerms) {
      final d = _fullLevenshtein(queryJamo, termJamo);
      if (d < best) best = d;
    }
    if (best <= maxDist) {
      fuzzy.add((station: s, distance: best));
    }
  }
  fuzzy.sort((a, b) {
    final byDist = a.distance.compareTo(b.distance);
    if (byDist != 0) return byDist;
    final byName = a.station.nameKo.compareTo(b.station.nameKo);
    return byName != 0 ? byName : a.station.id.compareTo(b.station.id);
  });
  return [
    ...results,
    for (var i = 0; i < math.min(fuzzy.length, 5); i++) fuzzy[i].station.id,
  ];
}

int _fullLevenshtein(List<int> a, List<int> b) {
  final m = a.length;
  final n = b.length;
  final dp = List.generate(m + 1, (_) => List<int>.filled(n + 1, 0));
  for (var i = 0; i <= m; i++) {
    dp[i][0] = i;
  }
  for (var j = 0; j <= n; j++) {
    dp[0][j] = j;
  }
  for (var i = 1; i <= m; i++) {
    for (var j = 1; j <= n; j++) {
      final cost = a[i - 1] == b[j - 1] ? 0 : 1;
      dp[i][j] = math.min(
        math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1),
        dp[i - 1][j - 1] + cost,
      );
    }
  }
  return dp[m][n];
}

final _ws = RegExp(r'\s+');
String _norm(String v) => v.toLowerCase().replaceAll(_ws, '').trim();

List<String> _koreanTerms(String nameKo) {
  final n = _norm(nameKo);
  if (n.isEmpty) return const [];
  if (n.endsWith('역') && n.length > 1) return [n, n.substring(0, n.length - 1)];
  return [n, '$n역'];
}

List<String> _englishTerms(String nameEn) {
  final n = _norm(nameEn);
  if (n.isEmpty) return const [];
  const suffix = 'station';
  if (n.length > suffix.length && n.endsWith(suffix)) {
    final base = n.substring(0, n.length - suffix.length);
    if (base.isNotEmpty) return [n, base];
  }
  return [n];
}

List<String> _japaneseTerms(String nameJa) {
  final n = _norm(nameJa);
  if (n.isEmpty) return const [];
  if (n.endsWith('駅') && n.length > 1) {
    return [n, n.substring(0, n.length - 1)];
  }
  return [n];
}

List<String> _chineseTerms(String nameZhHans, String nameZhHant) {
  final out = <String>[];
  final seen = <String>{};
  for (final raw in [nameZhHans, nameZhHant]) {
    final n = _norm(raw);
    if (n.isEmpty) continue;
    if (seen.add(n)) out.add(n);
    if ((n.endsWith('站') || n.endsWith('驛')) && n.length > 1) {
      final base = n.substring(0, n.length - 1);
      if (seen.add(base)) out.add(base);
    }
  }
  return out;
}

String? _stripLocalizedQuerySuffix(String n) {
  const englishSuffix = 'station';
  if (n.length > englishSuffix.length && n.endsWith(englishSuffix)) {
    return n.substring(0, n.length - englishSuffix.length);
  }
  if (n.length > 1 && (n.endsWith('駅') || n.endsWith('站') || n.endsWith('驛'))) {
    return n.substring(0, n.length - 1);
  }
  return null;
}

List<String> _aliasTerms(List<String> aliases) {
  if (aliases.isEmpty) return const [];
  final out = <String>[];
  final seen = <String>{};
  for (final raw in aliases) {
    final n = _norm(raw);
    if (n.isEmpty) continue;
    if (seen.add(n)) out.add(n);
    if (n.endsWith('역') &&
        n.length > 1 &&
        n.runes.any((r) => r >= 0xAC00 && r <= 0xD7A3)) {
      final base = n.substring(0, n.length - 1);
      if (seen.add(base)) out.add(base);
    }
  }
  return out;
}

bool _isJamoOnly(String v) {
  if (v.isEmpty) return false;
  return v.runes.every(
    (r) =>
        (r >= 0x3131 && r <= 0x318E) ||
        (r >= 0x1100 && r <= 0x11FF) ||
        (r >= 0xA960 && r <= 0xA97F) ||
        (r >= 0xD7B0 && r <= 0xD7FF),
  );
}

const _cho = [
  0x3131,
  0x3132,
  0x3134,
  0x3137,
  0x3138,
  0x3139,
  0x3141,
  0x3142,
  0x3143,
  0x3145,
  0x3146,
  0x3147,
  0x3148,
  0x3149,
  0x314A,
  0x314B,
  0x314C,
  0x314D,
  0x314E,
];
const _jung = [
  0x314F,
  0x3150,
  0x3151,
  0x3152,
  0x3153,
  0x3154,
  0x3155,
  0x3156,
  0x3157,
  0x3158,
  0x3159,
  0x315A,
  0x315B,
  0x315C,
  0x315D,
  0x315E,
  0x315F,
  0x3160,
  0x3161,
  0x3162,
  0x3163,
];
const _jong = [
  0,
  0x3131,
  0x3132,
  0x3133,
  0x3134,
  0x3135,
  0x3136,
  0x3137,
  0x3139,
  0x313A,
  0x313B,
  0x313C,
  0x313D,
  0x313E,
  0x313F,
  0x3140,
  0x3141,
  0x3142,
  0x3144,
  0x3145,
  0x3146,
  0x3147,
  0x3148,
  0x314A,
  0x314B,
  0x314C,
  0x314D,
  0x314E,
];

String _chosung(String v) {
  final buf = StringBuffer();
  for (final r in v.runes) {
    if (r >= 0xAC00 && r <= 0xD7A3) {
      buf.writeCharCode(_cho[(r - 0xAC00) ~/ 588]);
    } else if (r >= 0x3131 && r <= 0x314E) {
      buf.writeCharCode(r);
    } else if (r >= 0x1100 && r <= 0x1112) {
      buf.writeCharCode(_cho[r - 0x1100]);
    }
  }
  return buf.toString();
}

List<int> _jamo(String v) {
  final out = <int>[];
  for (final r in v.runes) {
    if (r >= 0xAC00 && r <= 0xD7A3) {
      final s = r - 0xAC00;
      out.add(_cho[s ~/ 588]);
      out.add(_jung[(s % 588) ~/ 28]);
      if (s % 28 != 0) out.add(_jong[s % 28]);
    } else if (r >= 0x3131 && r <= 0x318E) {
      out.add(r);
    } else if (r >= 0x1100 && r <= 0x1112) {
      out.add(_cho[r - 0x1100]);
    } else if (r >= 0x1161 && r <= 0x1175) {
      out.add(_jung[r - 0x1161]);
    } else if (r >= 0x11A8 && r <= 0x11C2) {
      out.add(_jong[r - 0x11A8 + 1]);
    } else {
      out.add(r);
    }
  }
  return out;
}
