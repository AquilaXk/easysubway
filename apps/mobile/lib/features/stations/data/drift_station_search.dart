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
      final cacheGeneration = _cacheGeneration;
      final stations = await _listStationSummaries();
      if (stations.isEmpty) {
        return const [];
      }
      final prepared = await _ensureSearchIndex(stations, cacheGeneration);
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
        final strippedQuery = _stripLocalizedStationQuerySuffix(
          normalizedQuery,
        );
        if (strippedQuery != null && !ranked.any((entry) => entry.rank == 0)) {
          void acceptStrippedStationIndex(int idx) {
            _acceptIndexedStationCandidate(
              idx,
              stations: stations,
              regionBitset: filters.regionBitset,
              lineBitset: filters.lineBitset,
              normalizedQuery: strippedQuery,
              ranked: ranked,
            );
          }

          prepared.index.collectNamePrefixIndices(
            strippedQuery,
            visited,
            acceptStrippedStationIndex,
          );
          _appendSubstringSearchCandidates(
            stations: stations,
            prepared: prepared,
            regionBitset: filters.regionBitset,
            lineBitset: filters.lineBitset,
            normalizedQuery: strippedQuery,
            ranked: ranked,
          );
        }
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

  Future<List<SubwayLineOption>> _listLines() {
    return _withCatalogDatabase((db) async {
      final rows = await db.customSelect('''
            SELECT id, name_ko, name_en, name_ja, name_zh_hans, color
            FROM lines
            ORDER BY name_ko
            ''').get();

      return rows
          .map(
            (row) => SubwayLineOption(
              id: row.read<String>('id'),
              name: row.read<String>('name_ko'),
              nameEn: row.read<String?>('name_en') ?? '',
              nameJa: row.read<String?>('name_ja') ?? '',
              nameZhHans: row.read<String?>('name_zh_hans') ?? '',
              color: row.read<String>('color'),
              region: _lineRegion(row.read<String>('name_ko')),
              lineCode: _lineCode(row.read<String>('name_ko')),
              active: true,
            ),
          )
          .toList(growable: false);
    });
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
