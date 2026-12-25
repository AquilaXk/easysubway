part of 'drift_station_repository.dart';

extension _DriftStationSearch on DriftStationRepository {
  /// [region]/[lineId]는 상한 적용 전에 거른다. 완전일치(rank 0)는 상한에
  /// 잘리지 않게 해 동명·정확 질의 누락을 막는다.
  ///
  /// 초성·이름 prefix는 정렬 term 인덱스로 후보를 좁히고, 포함(substring)
  /// 매칭은 기존과 동일한 선형 fallback으로 의미를 보존한다.
  Future<List<StationSearchResult>> _rankSearchStations(
    String query, {
    String? region,
    String? lineId,
  }) {
    return easySubwayPerfTimeAsync('station_search.rank', () async {
      final normalizedQuery = _normalize(query.trim());
      if (normalizedQuery.isEmpty) {
        return const [];
      }
      final stations = await _listStationSummaries();
      if (stations.isEmpty) {
        return const [];
      }
      final prepared = await _ensureSearchIndex(stations);
      final filters = _resolveSearchFilterBitsets(
        prepared,
        region: region,
        lineId: lineId,
      );
      if (filters == null) {
        return const [];
      }

      final visited = prepared.visitedBitset;
      visited.fillRange(0, visited.length, 0);
      final ranked = <({_LocalStationSummary station, int rank})>[];
      void acceptStationIndex(int idx) {
        _acceptIndexedStationCandidate(
          idx,
          stations: stations,
          regionBitset: filters.regionBitset,
          lineBitset: filters.lineBitset,
          normalizedQuery: normalizedQuery,
          ranked: ranked,
        );
      }

      if (_isHangulJamoOnly(normalizedQuery)) {
        prepared.index.collectChosungPrefixIndices(
          _chosungKey(normalizedQuery),
          visited,
          acceptStationIndex,
        );
      } else {
        prepared.index.collectNamePrefixIndices(
          normalizedQuery,
          visited,
          acceptStationIndex,
        );
        _appendSubstringSearchCandidates(
          stations: stations,
          prepared: prepared,
          regionBitset: filters.regionBitset,
          lineBitset: filters.lineBitset,
          normalizedQuery: normalizedQuery,
          ranked: ranked,
        );
      }
      final results = _sortAndLimitRankedStations(ranked);
      if (ranked.length >= _fuzzyFallbackTriggerCount) {
        return results;
      }
      final fuzzyMatches = _collectFuzzyFallbackMatches(
        stations: stations,
        prepared: prepared,
        regionBitset: filters.regionBitset,
        lineBitset: filters.lineBitset,
        normalizedQuery: normalizedQuery,
      );
      if (fuzzyMatches.isEmpty) {
        return results;
      }
      return [
        ...results,
        for (final station in fuzzyMatches) station.toSearchResult(),
      ];
    });
  }

  /// 기존 결과가 적을 때만 자모 편집거리 후보를 거리순으로 모은다.
  /// 64-bit 필터·미방문 비트셋 교집합 + 길이 차 + 64-bit 자모 존재 마스크 하한으로
  /// 비후보를 O(1) 기각하고, 통과 후보만 대역폭 `(2k+1)` Levenshtein DP로 계산한다.
  List<_LocalStationSummary> _collectFuzzyFallbackMatches({
    required List<_LocalStationSummary> stations,
    required _PreparedStationSearchIndex prepared,
    required Uint64List? regionBitset,
    required Uint64List? lineBitset,
    required String normalizedQuery,
  }) {
    final queryJamo = _jamoKey(normalizedQuery);
    final maxDistance = _fuzzyDistanceLimit(queryJamo.length);
    if (maxDistance == 0) {
      return const [];
    }
    final queryMask = _jamoPresenceMask64(queryJamo);
    final previous = Int32List(queryJamo.length + maxDistance + 1);
    final current = Int32List(queryJamo.length + maxDistance + 1);
    final visited = prepared.visitedBitset;
    final count = stations.length;
    final wordCount = visited.length;
    final tailBits = count & 63;
    final lastWordMask = tailBits == 0 ? -1 : (1 << tailBits) - 1;
    final matches = <({_LocalStationSummary station, int distance})>[];
    for (var wordIndex = 0; wordIndex < wordCount; wordIndex++) {
      var mask = ~visited[wordIndex];
      if (regionBitset != null) {
        mask &= regionBitset[wordIndex];
      }
      if (lineBitset != null) {
        mask &= lineBitset[wordIndex];
      }
      if (wordIndex == wordCount - 1) {
        mask &= lastWordMask;
      }
      if (mask == 0) {
        continue;
      }
      final baseIdx = wordIndex << 6;
      while (mask != 0) {
        final lsb = mask & -mask;
        final idx = baseIdx + (lsb < 0 ? 63 : lsb.bitLength - 1);
        mask ^= lsb;
        final station = stations[idx];
        var bestDistance = maxDistance + 1;
        for (final entry in station.jamoTerms) {
          final termJamo = entry.jamo;
          final lengthDelta = termJamo.length - queryJamo.length;
          if (lengthDelta > maxDistance || lengthDelta < -maxDistance) {
            continue;
          }
          // 수학적 하한: 한쪽에만 있는 고유 자모 버킷 수 <= Levenshtein(q, t) (거짓 음성 0).
          if (_exceedsPopcountLimit(queryMask & ~entry.mask64, maxDistance) ||
              _exceedsPopcountLimit(entry.mask64 & ~queryMask, maxDistance)) {
            continue;
          }
          final distance = _boundedJamoDistance(
            queryJamo,
            termJamo,
            maxDistance,
            previous,
            current,
          );
          if (distance < bestDistance) {
            bestDistance = distance;
            if (bestDistance == 0) {
              break;
            }
          }
        }
        if (bestDistance <= maxDistance) {
          matches.add((station: station, distance: bestDistance));
        }
      }
    }
    matches.sort((a, b) {
      final byDistance = a.distance.compareTo(b.distance);
      if (byDistance != 0) {
        return byDistance;
      }
      final byName = a.station.nameKo.compareTo(b.station.nameKo);
      return byName != 0 ? byName : a.station.id.compareTo(b.station.id);
    });
    final resultCount = math.min(matches.length, _maxFuzzyFallbackResults);
    return [for (var i = 0; i < resultCount; i++) matches[i].station];
  }

  ({Uint64List? regionBitset, Uint64List? lineBitset})?
  _resolveSearchFilterBitsets(
    _PreparedStationSearchIndex prepared, {
    required String? region,
    required String? lineId,
  }) {
    final regionFilter = region?.trim() ?? '';
    final regionBitset = regionFilter.isEmpty
        ? null
        : prepared.regionBitsets[normalizeStationRegion(regionFilter)];
    if (regionFilter.isNotEmpty && regionBitset == null) {
      return null;
    }
    final lineFilter = lineId?.trim() ?? '';
    final lineBitset = lineFilter.isEmpty
        ? null
        : prepared.lineBitsets[lineFilter];
    if (lineFilter.isNotEmpty && lineBitset == null) {
      return null;
    }
    return (regionBitset: regionBitset, lineBitset: lineBitset);
  }

  void _acceptIndexedStationCandidate(
    int idx, {
    required List<_LocalStationSummary> stations,
    required Uint64List? regionBitset,
    required Uint64List? lineBitset,
    required String normalizedQuery,
    required List<({_LocalStationSummary station, int rank})> ranked,
  }) {
    if (!_matchesFilterBitsets(idx, regionBitset, lineBitset)) {
      return;
    }
    final station = stations[idx];
    final rank = station.matchRank(normalizedQuery);
    if (rank != null) {
      ranked.add((station: station, rank: rank));
    }
  }

  void _appendSubstringSearchCandidates({
    required List<_LocalStationSummary> stations,
    required _PreparedStationSearchIndex prepared,
    required Uint64List? regionBitset,
    required Uint64List? lineBitset,
    required String normalizedQuery,
    required List<({_LocalStationSummary station, int rank})> ranked,
  }) {
    final queryUnigramBloom = computeSearchUnigramBloom64(normalizedQuery);
    final queryBloom = normalizedQuery.length >= 2
        ? computeSearchBloom64(normalizedQuery)
        : 0;
    final unigramBloom64 = prepared.unigramBloom64;
    final bloom64 = prepared.bloom64;
    final visited = prepared.visitedBitset;
    final count = stations.length;
    final wordCount = visited.length;
    final tailBits = count & 63;
    final lastWordMask = tailBits == 0 ? -1 : (1 << tailBits) - 1;

    // 64-bit 워드 단위로 미방문·필터 교집합 비트만 순회한다.
    // prefix 인덱스에서 이미 rank 0/1이 visited에 기록되므로 여기서 매칭되는 역은 항상 rank 2다.
    for (var wordIndex = 0; wordIndex < wordCount; wordIndex++) {
      var mask = ~visited[wordIndex];
      if (regionBitset != null) {
        mask &= regionBitset[wordIndex];
      }
      if (lineBitset != null) {
        mask &= lineBitset[wordIndex];
      }
      if (wordIndex == wordCount - 1) {
        mask &= lastWordMask;
      }
      if (mask == 0) {
        continue;
      }
      final baseIdx = wordIndex << 6;
      // Dart VM 64-bit signed int의 부호 비트(bit 63)까지 안전하게 순회한다.
      while (mask != 0) {
        final lsb = mask & -mask;
        final idx = baseIdx + (lsb < 0 ? 63 : lsb.bitLength - 1);
        mask ^= lsb;
        if ((unigramBloom64[idx] & queryUnigramBloom) != queryUnigramBloom) {
          continue;
        }
        if (queryBloom != 0 && (bloom64[idx] & queryBloom) != queryBloom) {
          continue;
        }
        final station = stations[idx];
        if (station.hasNormalizedContains(normalizedQuery)) {
          visited[wordIndex] |= lsb;
          ranked.add((station: station, rank: 2));
        }
      }
    }
  }

  bool _matchesFilterBitsets(
    int idx,
    Uint64List? regionBitset,
    Uint64List? lineBitset,
  ) {
    return _matchesFilterBitsetsWord(
      idx >> 6,
      1 << (idx & 63),
      regionBitset,
      lineBitset,
    );
  }

  bool _matchesFilterBitsetsWord(
    int wordIndex,
    int bit,
    Uint64List? regionBitset,
    Uint64List? lineBitset,
  ) {
    if (regionBitset != null && (regionBitset[wordIndex] & bit) == 0) {
      return false;
    }
    if (lineBitset != null && (lineBitset[wordIndex] & bit) == 0) {
      return false;
    }
    return true;
  }

  List<StationSearchResult> _sortAndLimitRankedStations(
    List<({_LocalStationSummary station, int rank})> ranked,
  ) {
    ranked.sort((a, b) {
      final byRank = a.rank.compareTo(b.rank);
      if (byRank != 0) {
        return byRank;
      }
      final byImportance = b.station.importanceScore.compareTo(
        a.station.importanceScore,
      );
      if (byImportance != 0) {
        return byImportance;
      }
      final byName = a.station.nameKo.compareTo(b.station.nameKo);
      return byName != 0 ? byName : a.station.id.compareTo(b.station.id);
    });
    var exactCount = 0;
    while (exactCount < ranked.length && ranked[exactCount].rank == 0) {
      exactCount++;
    }
    final limit = math.min(
      ranked.length,
      math.max(DriftStationRepository._maxSearchResults, exactCount),
    );
    return [for (var i = 0; i < limit; i++) ranked[i].station.toSearchResult()];
  }

  Future<_PreparedStationSearchIndex> _buildSearchIndex(
    List<_LocalStationSummary>? preloaded,
  ) async {
    final stations = preloaded ?? await _listStationSummaries();
    final count = stations.length;
    final wordCount = (count + 63) >> 6;
    final unigramBloom64 = Uint64List(count);
    final bloom64 = Uint64List(count);
    final regionBitsets = <String, Uint64List>{};
    final lineBitsets = <String, Uint64List>{};
    final indexRows = <StationSearchIndexStationRow>[];
    for (var i = 0; i < count; i++) {
      final station = stations[i];
      indexRows.add(station.primeAndBuildIndexRow());
      unigramBloom64[i] = station.unigramBloom64;
      bloom64[i] = station.bloom64;
      final wordIndex = i >> 6;
      final bit = 1 << (i & 63);
      final normalizedRegion = normalizeStationRegion(station.region);
      (regionBitsets[normalizedRegion] ??= Uint64List(wordCount))[wordIndex] |=
          bit;
      for (final line in station.lines) {
        (lineBitsets[line.id] ??= Uint64List(wordCount))[wordIndex] |= bit;
      }
    }
    return easySubwayPerfTimeSync('station_search_index.build', () {
      final index = StationSearchIndex.build(indexRows);
      return _PreparedStationSearchIndex(
        index: index,
        unigramBloom64: unigramBloom64,
        bloom64: bloom64,
        regionBitsets: regionBitsets,
        lineBitsets: lineBitsets,
        visitedBitset: Uint64List(wordCount),
      );
    });
  }

  Future<List<SubwayLineOption>> _listLines() async {
    final rows = await database.customSelect('''
          SELECT id, name_ko, name_en, color
          FROM lines
          ORDER BY name_ko
          ''').get();

    return rows
        .map(
          (row) => SubwayLineOption(
            id: row.read<String>('id'),
            name: row.read<String>('name_ko'),
            nameEn: row.read<String?>('name_en') ?? '',
            color: row.read<String>('color'),
            region: _lineRegion(row.read<String>('name_ko')),
            lineCode: _lineCode(row.read<String>('name_ko')),
            active: true,
          ),
        )
        .toList(growable: false);
  }

  Future<List<StationSearchResult>> _searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async {
    if (limit <= 0 || radiusMeters <= 0) {
      return const [];
    }

    final latDelta = radiusMeters / 111000.0;
    final latRad = _degreesToRadians(location.latitude);
    final cosLat = math.cos(latRad).abs();
    final lonDelta = cosLat > 0.01
        ? radiusMeters / (111000.0 * cosLat)
        : radiusMeters / 50000.0;
    final minLat = location.latitude - latDelta;
    final maxLat = location.latitude + latDelta;
    final minLon = location.longitude - lonDelta;
    final maxLon = location.longitude + lonDelta;

    final stations = await _listStationSummaries();
    final nearby =
        stations
            .map((station) {
              final latitude = station.latitude;
              final longitude = station.longitude;
              if (latitude == null || longitude == null) {
                return null;
              }
              if (latitude < minLat ||
                  latitude > maxLat ||
                  longitude < minLon ||
                  longitude > maxLon) {
                return null;
              }
              final distanceMeters = _distanceMeters(
                fromLatitude: location.latitude,
                fromLongitude: location.longitude,
                toLatitude: latitude,
                toLongitude: longitude,
              );
              if (distanceMeters > radiusMeters) {
                return null;
              }
              return MapEntry(station, distanceMeters);
            })
            .whereType<MapEntry<_LocalStationSummary, int>>()
            .toList()
          ..sort((a, b) => a.value.compareTo(b.value));

    return nearby
        .take(limit)
        .map((entry) => entry.key.toSearchResult(distanceMeters: entry.value))
        .toList(growable: false);
  }
}

class _LocalStationSummary {
  _LocalStationSummary({
    required this.id,
    required this.nameKo,
    required this.nameEn,
    this.nameJa = '',
    this.nameZhHans = '',
    this.nameZhHant = '',
    this.importanceScore = 0,
    required this.nameSub,
    required this.region,
    required this.latitude,
    required this.longitude,
    required this.dataQualityLevel,
    required this.dataSourceType,
    required this.lastVerifiedAt,
    required this.lines,
    this.aliases = const [],
  });

  final String id;
  final String nameKo;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String nameZhHant;
  final double importanceScore;
  final String nameSub;
  final String region;
  final double? latitude;
  final double? longitude;
  final String dataQualityLevel;
  final String dataSourceType;
  final String lastVerifiedAt;
  final List<StationSearchLine> lines;
  final List<String> aliases;

  List<String>? _normalizedTermsCache;
  List<String>? _chosungTermsCache;
  List<({Uint32List jamo, int mask64})>? _jamoTermsCache;
  int _unigramBloom64 = 0;
  int _bloom64 = 0;

  /// 검색은 역 이름만 본다(한글명·영문명·일본어명·중국어명·부역명).
  /// `서울역`·`Seoul Station`처럼 `역`/`Station`이 이름에 포함된 역도
  /// 접미사를 뗀 기본 이름으로 정확 일치·초성 일치를 인식한다.
  List<String> get _normalizedTerms => _normalizedTermsCache!;

  /// 정규화 term의 초성 키. 키입력마다 `_chosungKey`를 다시 돌리지 않는다.
  List<String> get _chosungTerms => _chosungTermsCache!;

  /// 퍼지 폴백용 자모 분해 + 64-bit 존재 마스크 캐시. 첫 폴백 때만 만든다.
  List<({Uint32List jamo, int mask64})> get jamoTerms {
    return _jamoTermsCache ??= [
      for (final term in _normalizedTerms)
        () {
          final jamo = _jamoKey(term);
          return (jamo: jamo, mask64: _jamoPresenceMask64(jamo));
        }(),
    ];
  }

  /// 64-bit 1-gram Bloom 서명 캐시.
  int get unigramBloom64 => _unigramBloom64;

  /// 64-bit 2-gram Bloom 서명 캐시.
  int get bloom64 => _bloom64;

  /// 역명 정규화·초성·Bloom 서명·인덱스 행을 단일 패스로 1회만 구축한다.
  StationSearchIndexStationRow primeAndBuildIndexRow() {
    final korean = _koreanNameSearchTerms(nameKo);
    final english = _englishNameSearchTerms(nameEn);
    final normJa = _normalize(nameJa);
    final japanese = normJa.isEmpty ? const <String>[] : <String>[normJa];
    final normZhHans = _normalize(nameZhHans);
    final normZhHant = _normalize(nameZhHant);
    final chinese = <String>[
      if (normZhHans.isNotEmpty) normZhHans,
      if (normZhHant.isNotEmpty) normZhHant,
    ];
    final normSub = nameSub.isEmpty ? '' : _normalize(nameSub);
    final subname = normSub.isEmpty ? const <String>[] : <String>[normSub];
    final aliasTerms = _aliasSearchTerms(aliases);

    if (_normalizedTermsCache == null) {
      final normalizedTerms = <String>[
        ...korean,
        ...english,
        ...japanese,
        ...chinese,
        ...subname,
        ...aliasTerms,
      ];
      _normalizedTermsCache = List<String>.unmodifiable(normalizedTerms);
      final chosungTerms = <String>[];
      var uMask = 0;
      var bMask = 0;
      for (final term in normalizedTerms) {
        final chosung = _chosungKey(term);
        if (chosung.isNotEmpty) {
          chosungTerms.add(chosung);
        }
        uMask |= computeSearchUnigramBloom64(term);
        bMask |= computeSearchBloom64(term);
      }
      _chosungTermsCache = List<String>.unmodifiable(chosungTerms);
      _unigramBloom64 = uMask;
      _bloom64 = bMask;
    }

    return StationSearchIndexStationRow(
      stationId: id,
      koreanTerms: korean,
      englishTerms: english,
      japaneseTerms: japanese,
      chineseTerms: chinese,
      subnameTerms: subname,
      aliasTerms: aliasTerms,
      chosungTerms: _chosungTerms,
    );
  }

  /// substring fallback용. chosung·rank 계산 없이 정규화 term 포함만 본다.
  bool hasNormalizedContains(String normalizedQuery) {
    if (normalizedQuery.isEmpty) {
      return false;
    }
    for (final term in _normalizedTerms) {
      if (term.contains(normalizedQuery)) {
        return true;
      }
    }
    return false;
  }

  /// 낮을수록 우선. 0=완전일치, 1=접두, 2=포함. 미매칭은 null.
  /// 초성 질의(`ㅅ`, `ㅅㅂ`)는 역명 초성 접두/완전일치로 매칭한다.
  int? matchRank(String normalizedQuery) {
    return _matchNormalizedTermRank(normalizedQuery) ??
        _matchChosungRank(normalizedQuery);
  }

  int? _matchNormalizedTermRank(String normalizedQuery) {
    var best = 3;
    for (final term in _normalizedTerms) {
      if (term == normalizedQuery) {
        return 0;
      }
      if (term.startsWith(normalizedQuery)) {
        best = 1;
      } else if (best > 2 && term.contains(normalizedQuery)) {
        best = 2;
      }
    }
    return best < 3 ? best : null;
  }

  int? _matchChosungRank(String normalizedQuery) {
    final queryChosung = _chosungKey(normalizedQuery);
    if (queryChosung.isEmpty || !_isHangulJamoOnly(normalizedQuery)) {
      return null;
    }
    var hasPrefixMatch = false;
    for (final termChosung in _chosungTerms) {
      if (termChosung == queryChosung) {
        return 0;
      }
      if (termChosung.startsWith(queryChosung)) {
        hasPrefixMatch = true;
      }
    }
    return hasPrefixMatch ? 1 : null;
  }

  StationSearchResult toSearchResult({int? distanceMeters}) {
    return StationSearchResult(
      id: id,
      nameKo: nameKo,
      nameEn: nameEn,
      nameJa: nameJa,
      nameZhHans: nameZhHans,
      nameZhHant: nameZhHant,
      nameSub: nameSub,
      region: region,
      dataQualityLevel: dataQualityLevel,
      dataSourceType: dataSourceType,
      lastVerifiedAt: lastVerifiedAt,
      distanceMeters: distanceMeters,
      lines: List.unmodifiable(lines),
    );
  }
}

final _whitespacePattern = RegExp(r'\s+');

/// 기존 결과가 이 수보다 적을 때만 퍼지 폴백을 붙인다.
const _fuzzyFallbackTriggerCount = 3;

/// 퍼지 폴백이 추가로 붙일 수 있는 최대 역 수.
const _maxFuzzyFallbackResults = 5;

/// 음절 초성 인덱스(0–18) → 호환 자모 코드유닛.
const _hangulChoseongCodeUnits = <int>[
  0x3131, // ㄱ
  0x3132, // ㄲ
  0x3134, // ㄴ
  0x3137, // ㄷ
  0x3138, // ㄸ
  0x3139, // ㄹ
  0x3141, // ㅁ
  0x3142, // ㅂ
  0x3143, // ㅃ
  0x3145, // ㅅ
  0x3146, // ㅆ
  0x3147, // ㅇ
  0x3148, // ㅈ
  0x3149, // ㅉ
  0x314A, // ㅊ
  0x314B, // ㅋ
  0x314C, // ㅌ
  0x314D, // ㅍ
  0x314E, // ㅎ
];

/// 음절 중성 인덱스(0–20) → 호환 자모 코드유닛.
const _hangulJungseongCodeUnits = <int>[
  0x314F, // ㅏ
  0x3150, // ㅐ
  0x3151, // ㅑ
  0x3152, // ㅒ
  0x3153, // ㅓ
  0x3154, // ㅔ
  0x3155, // ㅕ
  0x3156, // ㅖ
  0x3157, // ㅗ
  0x3158, // ㅘ
  0x3159, // ㅙ
  0x315A, // ㅚ
  0x315B, // ㅛ
  0x315C, // ㅜ
  0x315D, // ㅝ
  0x315E, // ㅞ
  0x315F, // ㅟ
  0x3160, // ㅠ
  0x3161, // ㅡ
  0x3162, // ㅢ
  0x3163, // ㅣ
];

/// 음절 종성 인덱스(0–27) → 호환 자모 코드유닛(0은 종성 없음).
const _hangulJongseongCodeUnits = <int>[
  0,
  0x3131, // ㄱ
  0x3132, // ㄲ
  0x3133, // ㄳ
  0x3134, // ㄴ
  0x3135, // ㄵ
  0x3136, // ㄶ
  0x3137, // ㄷ
  0x3139, // ㄹ
  0x313A, // ㄺ
  0x313B, // ㄻ
  0x313C, // ㄼ
  0x313D, // ㄽ
  0x313E, // ㄾ
  0x313F, // ㄿ
  0x3140, // ㅀ
  0x3141, // ㅁ
  0x3142, // ㅂ
  0x3144, // ㅄ
  0x3145, // ㅅ
  0x3146, // ㅆ
  0x3147, // ㅇ
  0x3148, // ㅈ
  0x314A, // ㅊ
  0x314B, // ㅋ
  0x314C, // ㅌ
  0x314D, // ㅍ
  0x314E, // ㅎ
];

String _normalize(String value) {
  return value.toLowerCase().replaceAll(_whitespacePattern, '').trim();
}

/// 한글 역명 검색 term. 이름에 이미 `역`이 있으면 뗀 기본 이름을,
/// 없으면 `역`을 붙인 이름을 함께 둬 `서울`·`서울역` 질의 모두 같은 역을 찾는다.
List<String> _koreanNameSearchTerms(String nameKo) {
  final normalized = _normalize(nameKo);
  if (normalized.isEmpty) {
    return const [];
  }
  if (normalized.endsWith('역') && normalized.length > 1) {
    return [normalized, normalized.substring(0, normalized.length - 1)];
  }
  return [normalized, '$normalized역'];
}

/// 영문 역명 검색 term. 끝의 `Station`을 뗀 기본 이름도 함께 둬
/// `Seoul Station`이 `seoul` 정확 일치로 최상위에 오게 한다.
List<String> _englishNameSearchTerms(String nameEn) {
  final normalized = _normalize(nameEn);
  if (normalized.isEmpty) {
    return const [];
  }
  const stationSuffix = 'station';
  if (normalized.length > stationSuffix.length &&
      normalized.endsWith(stationSuffix)) {
    final base = normalized.substring(
      0,
      normalized.length - stationSuffix.length,
    );
    if (base.isNotEmpty) {
      return [normalized, base];
    }
  }
  return [normalized];
}

/// 공식 별칭·구 역명·약칭 검색 term. 한글 별칭 끝의 `역`을 뗀 형태도 함께 색인해
/// `옛이름`과 `옛이름역` 질의 모두 정확 일치로 찾는다.
List<String> _aliasSearchTerms(List<String> aliases) {
  if (aliases.isEmpty) {
    return const [];
  }
  final terms = <String>[];
  final seen = <String>{};
  for (final raw in aliases) {
    final normalized = _normalize(raw);
    if (normalized.isEmpty) {
      continue;
    }
    if (seen.add(normalized)) {
      terms.add(normalized);
    }
    if (normalized.endsWith('역') &&
        normalized.length > 1 &&
        _containsHangulSyllable(normalized)) {
      final base = normalized.substring(0, normalized.length - 1);
      if (seen.add(base)) {
        terms.add(base);
      }
    }
  }
  return terms;
}

bool _containsHangulSyllable(String value) {
  for (final rune in value.runes) {
    if (rune >= 0xAC00 && rune <= 0xD7A3) {
      return true;
    }
  }
  return false;
}

/// 질의 자모 수에 비례한 편집거리 허용치. 너무 짧은 질의는 퍼지 대상에서 뺀다.
int _fuzzyDistanceLimit(int jamoLength) {
  if (jamoLength <= 1) {
    return 0;
  }
  return jamoLength <= 6 ? 1 : 2;
}

/// 음절을 초·중·종성 호환 자모로 펼치고, 현대 자모는 호환 자모로 맞춘다.
/// 영문·숫자 등은 코드포인트 그대로 둬 자모 단위 거리 비교에 쓴다.
Uint32List _jamoKey(String value) {
  final jamo = <int>[];
  for (final rune in value.runes) {
    if (rune >= 0xAC00 && rune <= 0xD7A3) {
      final syllableIndex = rune - 0xAC00;
      jamo.add(_hangulChoseongCodeUnits[syllableIndex ~/ 588]);
      jamo.add(_hangulJungseongCodeUnits[(syllableIndex % 588) ~/ 28]);
      final jongseongIndex = syllableIndex % 28;
      if (jongseongIndex != 0) {
        jamo.add(_hangulJongseongCodeUnits[jongseongIndex]);
      }
      continue;
    }
    if (rune >= 0x3131 && rune <= 0x318E) {
      jamo.add(rune);
      continue;
    }
    if (rune >= 0x1100 && rune <= 0x1112) {
      jamo.add(_hangulChoseongCodeUnits[rune - 0x1100]);
      continue;
    }
    if (rune >= 0x1161 && rune <= 0x1175) {
      jamo.add(_hangulJungseongCodeUnits[rune - 0x1161]);
      continue;
    }
    if (rune >= 0x11A8 && rune <= 0x11C2) {
      jamo.add(_hangulJongseongCodeUnits[rune - 0x11A8 + 1]);
      continue;
    }
    jamo.add(rune);
  }
  return Uint32List.fromList(jamo);
}

/// 자모 시퀀스의 64-bit 존재 마스크.
/// 호환 자모 `0x3131..0x3163`(51개)은 충돌 없이 비트 `0..50`에 직사상하고,
/// 그 외 코드포인트는 `0..63` 비트로 해시한다.
int _jamoPresenceMask64(Uint32List jamo) {
  var mask = 0;
  for (var i = 0; i < jamo.length; i++) {
    final code = jamo[i];
    final bit = (code >= 0x3131 && code <= 0x3163)
        ? (code - 0x3131)
        : ((code * 31) ^ (code >> 5)) & 63;
    mask |= 1 << bit;
  }
  return mask;
}

/// [bits]의 설정 비트 수(popcount)가 [limit](1 또는 2)을 초과하는지 O(1)로 판정한다.
bool _exceedsPopcountLimit(int bits, int limit) {
  if (bits == 0) {
    return false;
  }
  final rem1 = bits & (bits - 1);
  if (limit == 1) {
    return rem1 != 0;
  }
  return (rem1 & (rem1 - 1)) != 0;
}

/// 대역폭 `(2 * maxDistance + 1)`과 행 최솟값 조기 종료를 적용한 Levenshtein 거리.
/// [previous]·[current]는 질의마다 한 번 할당한 `Int32List`를 후보 간 재사용한다.
int _boundedJamoDistance(
  Uint32List query,
  Uint32List term,
  int maxDistance,
  Int32List previous,
  Int32List current,
) {
  final queryLength = query.length;
  final termLength = term.length;
  final sentinel = maxDistance + 1;
  var prev = previous;
  var curr = current;
  final initEnd = math.min(termLength, maxDistance);
  for (var j = 0; j <= initEnd; j++) {
    prev[j] = j;
  }
  if (initEnd < termLength) {
    prev[initEnd + 1] = sentinel;
  }
  for (var i = 1; i <= queryLength; i++) {
    final bandStart = i > maxDistance ? i - maxDistance : 1;
    final bandEnd = math.min(termLength, i + maxDistance);
    curr[bandStart - 1] = bandStart == 1 ? i : sentinel;
    var rowMinimum = sentinel;
    final queryJamo = query[i - 1];
    for (var j = bandStart; j <= bandEnd; j++) {
      final substitutionCost = queryJamo == term[j - 1] ? 0 : 1;
      var value = prev[j] + 1;
      final deletionCost = curr[j - 1] + 1;
      if (deletionCost < value) {
        value = deletionCost;
      }
      final substitution = prev[j - 1] + substitutionCost;
      if (substitution < value) {
        value = substitution;
      }
      curr[j] = value;
      if (value < rowMinimum) {
        rowMinimum = value;
      }
    }
    if (rowMinimum > maxDistance) {
      return sentinel;
    }
    if (bandEnd < termLength) {
      curr[bandEnd + 1] = sentinel;
    }
    final swap = prev;
    prev = curr;
    curr = swap;
  }
  return prev[termLength];
}

bool _isHangulJamoRune(int rune) {
  return (rune >= 0x3131 && rune <= 0x318E) ||
      (rune >= 0x1100 && rune <= 0x11FF) ||
      (rune >= 0xA960 && rune <= 0xA97F) ||
      (rune >= 0xD7B0 && rune <= 0xD7FF);
}

bool _isHangulJamoOnly(String value) {
  if (value.isEmpty) {
    return false;
  }
  return value.runes.every(_isHangulJamoRune);
}

/// 음절·자모를 호환 초성 문자열로 펼친다. 영문 등은 건너뛴다.
String _chosungKey(String value) {
  final buffer = StringBuffer();
  for (final rune in value.runes) {
    if (rune >= 0xAC00 && rune <= 0xD7A3) {
      buffer.writeCharCode(_hangulChoseongCodeUnits[(rune - 0xAC00) ~/ 588]);
      continue;
    }
    // 호환 자모 초성만 유지(중·종성은 초성 질의에 쓰지 않음).
    if (rune >= 0x3131 && rune <= 0x314E) {
      buffer.writeCharCode(rune);
      continue;
    }
    // 현대 초성 jamo (U+1100–U+1112)
    if (rune >= 0x1100 && rune <= 0x1112) {
      buffer.writeCharCode(_hangulChoseongCodeUnits[rune - 0x1100]);
    }
  }
  return buffer.toString();
}

String _lineSearchName(String lineName) {
  return lineName.replaceAll('수도권 ', '').replaceAll('광역 ', '').trim();
}

final _numberedLinePattern = RegExp(r'(\d+)\s*호선');

String _lineCode(String lineName) {
  final numberedLine = _numberedLinePattern.firstMatch(lineName);
  if (numberedLine != null) {
    return numberedLine.group(1) ?? '';
  }
  return _lineSearchName(lineName).replaceAll('선', '');
}

String _lineRegion(String lineName) {
  for (final region in const ['수도권', '부산', '대구', '대전', '광주']) {
    if (lineName.startsWith(region)) {
      return region;
    }
  }
  return '수도권';
}

int _distanceMeters({
  required double fromLatitude,
  required double fromLongitude,
  required double toLatitude,
  required double toLongitude,
}) {
  const earthRadiusMeters = 6371000.0;
  final fromLatRad = _degreesToRadians(fromLatitude);
  final toLatRad = _degreesToRadians(toLatitude);
  final deltaLat = _degreesToRadians(toLatitude - fromLatitude);
  final deltaLon = _degreesToRadians(toLongitude - fromLongitude);

  final haversine =
      math.sin(deltaLat / 2) * math.sin(deltaLat / 2) +
      math.cos(fromLatRad) *
          math.cos(toLatRad) *
          math.sin(deltaLon / 2) *
          math.sin(deltaLon / 2);
  return (earthRadiusMeters *
          2 *
          math.atan2(math.sqrt(haversine), math.sqrt(1 - haversine)))
      .round();
}

double _degreesToRadians(double degrees) {
  return degrees * math.pi / 180;
}

final class _PreparedStationSearchIndex {
  const _PreparedStationSearchIndex({
    required this.index,
    required this.unigramBloom64,
    required this.bloom64,
    required this.regionBitsets,
    required this.lineBitsets,
    required this.visitedBitset,
  });

  final StationSearchIndex index;
  final Uint64List unigramBloom64;
  final Uint64List bloom64;
  final Map<String, Uint64List> regionBitsets;
  final Map<String, Uint64List> lineBitsets;
  final Uint64List visitedBitset;
}
