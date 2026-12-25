// 역 검색용 정렬 prefix term 인덱스.
// 모든 prefix 조합을 Map으로 펼치지 않고, 정렬된 term 테이블에서
// lower-bound + startsWith 순회로 후보 station id만 모은다.
import 'dart:collection';
import 'dart:typed_data';

enum StationSearchTermKind {
  korean,
  english,
  japanese,
  chinese,
  subname,
  alias,
  chosung,
}

/// 검색 질의 및 정규화 문자열의 64-bit 1-gram(문자 단위) Bloom 필터 서명을 계산한다.
///
/// 1글자 부분일치 질의(`상`, `강` 등)에서도 `(target & query) == query` 비트 연산으로
/// 불일치 대상을 문자열 스캔 전에 O(1)로 기각한다(거짓 음성 0).
int computeSearchUnigramBloom64(String text) {
  final len = text.length;
  var mask = 0;
  for (var i = 0; i < len; i++) {
    final c = text.codeUnitAt(i);
    final h1 = ((c * 31) ^ (c >> 5)) & 63;
    final h2 = ((c * 67) ^ (c >> 8) ^ 29) & 63;
    mask |= (1 << h1) | (1 << h2);
  }
  return mask;
}

/// 검색 질의 및 정규화 문자열의 64-bit 2-gram Bloom 필터 서명을 계산한다.
///
/// 부분일치(`contains`) 스캔 시 `(target.bloom64 & queryBloom) == queryBloom` 비트
/// 연산으로 불일치 대상을 문자열 비교 전에 O(1)로 즉시 기각한다.
/// 길이 2 미만(0·1글자) 문자열에는 2-gram이 없으므로 `0`을 반환해 1글자 부분일치
/// 질의의 거짓 음성(False Negative)을 원천 차단한다.
///
/// 주의: `1 << h1`(`h1 ∈ 0..63`) 시프트는 네이티브 64-bit Dart VM(Android·iOS·
/// macOS·Linux) 전용이다. 웹 JS 타깃은 32-bit 비트 연산으로 잘리므로 웹 지원 시
/// 32-bit×2 워드로 분할해야 한다.
int computeSearchBloom64(String text) {
  final len = text.length;
  if (len < 2) return 0;
  var mask = 0;
  for (var i = 0; i < len - 1; i++) {
    final c1 = text.codeUnitAt(i);
    final c2 = text.codeUnitAt(i + 1);
    // 서로 독립인 홀수 승수·시프트·상수로 두 6-bit 해시를 혼합해 하위 비트 상관을 없앤다.
    final h1 = ((c1 * 31) ^ (c2 * 131) ^ (c1 >> 6) ^ (c2 >> 5)) & 63;
    final h2 = ((c1 * 67) ^ (c2 * 17) ^ (c1 >> 3) ^ (c2 >> 8) ^ 29) & 63;
    mask |= (1 << h1) | (1 << h2);
  }
  return mask;
}

class StationSearchTermEntry implements Comparable<StationSearchTermEntry> {
  const StationSearchTermEntry({
    required this.normalizedKey,
    required this.stationId,
    required this.termKind,
    this.stationIndex = -1,
  });

  final String normalizedKey;
  final String stationId;
  final StationSearchTermKind termKind;
  final int stationIndex;

  @override
  int compareTo(StationSearchTermEntry other) {
    final byKey = normalizedKey.compareTo(other.normalizedKey);
    if (byKey != 0) {
      return byKey;
    }
    return stationId.compareTo(other.stationId);
  }
}

/// 인덱스 구축에 필요한 최소 station 행.
class StationSearchIndexStationRow {
  const StationSearchIndexStationRow({
    required this.stationId,
    required this.koreanTerms,
    required this.englishTerms,
    this.japaneseTerms = const [],
    this.chineseTerms = const [],
    required this.subnameTerms,
    this.aliasTerms = const [],
    required this.chosungTerms,
  });

  final String stationId;
  final List<String> koreanTerms;
  final List<String> englishTerms;
  final List<String> japaneseTerms;
  final List<String> chineseTerms;
  final List<String> subnameTerms;
  final List<String> aliasTerms;
  final List<String> chosungTerms;
}

class StationSearchIndex {
  StationSearchIndex._({
    required this.sortedKoreanTerms,
    required this.sortedEnglishTerms,
    required this.sortedJapaneseTerms,
    required this.sortedChineseTerms,
    required this.sortedSubnameTerms,
    required this.sortedAliasTerms,
    required this.sortedChosungTerms,
  });

  final List<StationSearchTermEntry> sortedKoreanTerms;
  final List<StationSearchTermEntry> sortedEnglishTerms;
  final List<StationSearchTermEntry> sortedJapaneseTerms;
  final List<StationSearchTermEntry> sortedChineseTerms;
  final List<StationSearchTermEntry> sortedSubnameTerms;
  final List<StationSearchTermEntry> sortedAliasTerms;
  final List<StationSearchTermEntry> sortedChosungTerms;

  factory StationSearchIndex.build(List<StationSearchIndexStationRow> rows) {
    final korean = <StationSearchTermEntry>[];
    final english = <StationSearchTermEntry>[];
    final japanese = <StationSearchTermEntry>[];
    final chinese = <StationSearchTermEntry>[];
    final subname = <StationSearchTermEntry>[];
    final alias = <StationSearchTermEntry>[];
    final chosung = <StationSearchTermEntry>[];

    void addTerms(
      List<String> terms,
      List<StationSearchTermEntry> sink,
      StationSearchTermKind kind,
      String stationId,
      int rowIndex,
    ) {
      for (final term in terms) {
        if (term.isEmpty) {
          continue;
        }
        sink.add(
          StationSearchTermEntry(
            normalizedKey: term,
            stationId: stationId,
            termKind: kind,
            stationIndex: rowIndex,
          ),
        );
      }
    }

    for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      final row = rows[rowIndex];
      addTerms(
        row.koreanTerms,
        korean,
        StationSearchTermKind.korean,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.englishTerms,
        english,
        StationSearchTermKind.english,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.japaneseTerms,
        japanese,
        StationSearchTermKind.japanese,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.chineseTerms,
        chinese,
        StationSearchTermKind.chinese,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.subnameTerms,
        subname,
        StationSearchTermKind.subname,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.aliasTerms,
        alias,
        StationSearchTermKind.alias,
        row.stationId,
        rowIndex,
      );
      addTerms(
        row.chosungTerms,
        chosung,
        StationSearchTermKind.chosung,
        row.stationId,
        rowIndex,
      );
    }

    korean.sort();
    english.sort();
    japanese.sort();
    chinese.sort();
    subname.sort();
    alias.sort();
    chosung.sort();

    return StationSearchIndex._(
      sortedKoreanTerms: UnmodifiableListView(korean),
      sortedEnglishTerms: UnmodifiableListView(english),
      sortedJapaneseTerms: UnmodifiableListView(japanese),
      sortedChineseTerms: UnmodifiableListView(chinese),
      sortedSubnameTerms: UnmodifiableListView(subname),
      sortedAliasTerms: UnmodifiableListView(alias),
      sortedChosungTerms: UnmodifiableListView(chosung),
    );
  }

  /// [query]로 시작하는 term의 station id를 중복 없이 모은다.
  void collectPrefixMatches(
    List<StationSearchTermEntry> sortedTerms,
    String query,
    Set<String> sink,
  ) {
    if (query.isEmpty || sortedTerms.isEmpty) {
      return;
    }
    final start = _lowerBound(sortedTerms, query);
    if (start >= sortedTerms.length) {
      return;
    }
    for (var i = start; i < sortedTerms.length; i++) {
      final entry = sortedTerms[i];
      if (!entry.normalizedKey.startsWith(query)) {
        break;
      }
      sink.add(entry.stationId);
    }
  }

  void collectChosungPrefixInto(String query, Set<String> sink) {
    collectPrefixMatches(sortedChosungTerms, query, sink);
  }

  void collectNamePrefixInto(String query, Set<String> sink) {
    if (query.isEmpty) {
      return;
    }
    collectPrefixMatches(sortedKoreanTerms, query, sink);
    collectPrefixMatches(sortedEnglishTerms, query, sink);
    collectPrefixMatches(sortedJapaneseTerms, query, sink);
    collectPrefixMatches(sortedChineseTerms, query, sink);
    collectPrefixMatches(sortedSubnameTerms, query, sink);
    collectPrefixMatches(sortedAliasTerms, query, sink);
  }

  /// [query]로 시작하는 term의 정수 station 인덱스를 [visitedBitset]으로
  /// 중복 제거하며 단일 패스로 [onMatch]에 전달한다(문자열 해시·Set 할당 없음).
  void collectPrefixIndices(
    List<StationSearchTermEntry> sortedTerms,
    String query,
    Uint64List visitedBitset,
    void Function(int stationIndex) onMatch,
  ) {
    if (query.isEmpty || sortedTerms.isEmpty) {
      return;
    }
    final start = _lowerBound(sortedTerms, query);
    if (start >= sortedTerms.length) {
      return;
    }
    for (var i = start; i < sortedTerms.length; i++) {
      final entry = sortedTerms[i];
      if (!entry.normalizedKey.startsWith(query)) {
        break;
      }
      final idx = entry.stationIndex;
      if (idx < 0) {
        continue;
      }
      final wordIndex = idx >> 6;
      final bit = 1 << (idx & 63);
      if ((visitedBitset[wordIndex] & bit) == 0) {
        visitedBitset[wordIndex] |= bit;
        onMatch(idx);
      }
    }
  }

  void collectChosungPrefixIndices(
    String query,
    Uint64List visitedBitset,
    void Function(int stationIndex) onMatch,
  ) {
    collectPrefixIndices(sortedChosungTerms, query, visitedBitset, onMatch);
  }

  void collectNamePrefixIndices(
    String query,
    Uint64List visitedBitset,
    void Function(int stationIndex) onMatch,
  ) {
    if (query.isEmpty) {
      return;
    }
    collectPrefixIndices(sortedKoreanTerms, query, visitedBitset, onMatch);
    collectPrefixIndices(sortedEnglishTerms, query, visitedBitset, onMatch);
    collectPrefixIndices(sortedJapaneseTerms, query, visitedBitset, onMatch);
    collectPrefixIndices(sortedChineseTerms, query, visitedBitset, onMatch);
    collectPrefixIndices(sortedSubnameTerms, query, visitedBitset, onMatch);
    collectPrefixIndices(sortedAliasTerms, query, visitedBitset, onMatch);
  }

  Set<String> lookupPrefix(
    List<StationSearchTermEntry> sortedTerms,
    String query,
  ) {
    if (query.isEmpty || sortedTerms.isEmpty) {
      return const {};
    }
    final ids = <String>{};
    collectPrefixMatches(sortedTerms, query, ids);
    return ids;
  }

  Set<String> lookupChosungPrefix(String query) =>
      lookupPrefix(sortedChosungTerms, query);

  Set<String> lookupNamePrefix(String query) {
    if (query.isEmpty) {
      return const {};
    }
    final ids = <String>{};
    collectNamePrefixInto(query, ids);
    return ids;
  }
}

int _lowerBound(List<StationSearchTermEntry> sorted, String query) {
  var low = 0;
  var high = sorted.length;
  while (low < high) {
    final mid = low + ((high - low) >> 1);
    if (sorted[mid].normalizedKey.compareTo(query) < 0) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low;
}
