import 'package:drift/drift.dart';

import '../../../core/database/catalog/catalog_database.dart';
import '../../../core/database/catalog/catalog_database_handle.dart';
import '../../../core/database/user/user_database.dart' as user_db;
import '../../stations/domain/station_models.dart';
import '../../stations/domain/station_line.dart';
import '../../stations/domain/station_repositories.dart';

class DriftSearchHistoryRepository implements SearchHistoryRepository {
  DriftSearchHistoryRepository({
    required this.userDatabase,
    CatalogDatabase? catalogDatabase,
    CatalogDatabaseHandle? catalogDatabaseHandle,
    this.maxEntries = 10,
  }) : _staticCatalogDatabase = catalogDatabase,
       _catalogHandle = catalogDatabaseHandle;

  final user_db.UserDatabase userDatabase;
  final CatalogDatabase? _staticCatalogDatabase;
  final CatalogDatabaseHandle? _catalogHandle;
  CatalogDatabase? get catalogDatabase =>
      _catalogHandle?.database ?? _staticCatalogDatabase;
  final int maxEntries;

  @override
  Future<void> recordSearch(
    String query, {
    String? region,
    String? stationId,
    StationSearchLine? line,
  }) async {
    final trimmed = query.trim();
    if (trimmed.isEmpty) {
      return;
    }
    final normalizedRegion = _normalizeRegion(region);
    // 지역 없는 기록은 지역 필터 목록에 안 보이므로 저장하지 않는다.
    if (normalizedRegion == null || normalizedRegion.isEmpty) {
      return;
    }

    final resolvedStationId = stationId?.trim() ?? '';
    // 지역 변수로 받아 null 승격 — storeLine bool만으로는 필드 접근이 안전하지 않다.
    final resolvedLine = line;
    final resolvedLineId = resolvedLine?.id.trim() ?? '';
    final storeLine =
        resolvedLine != null &&
        resolvedLineId.isNotEmpty &&
        resolvedStationId.isNotEmpty;
    final String? lineName;
    final String? lineColor;
    final String? stationCode;
    if (resolvedLine != null && storeLine) {
      lineName = resolvedLine.name.trim();
      lineColor = resolvedLine.color.trim();
      stationCode = resolvedLine.stationCode.trim();
    } else {
      lineName = null;
      lineColor = null;
      stationCode = null;
    }

    await userDatabase.transaction(() async {
      // 같은 검색어라도 지역이 다르면 별도 행으로 유지한다.
      await userDatabase.customStatement(
        '''
        DELETE FROM search_history
        WHERE query = ?
          AND IFNULL(region, '') = ?
        ''',
        [trimmed, normalizedRegion],
      );
      await userDatabase
          .into(userDatabase.searchHistory)
          .insert(
            user_db.SearchHistoryCompanion.insert(
              query: trimmed,
              region: Value(normalizedRegion),
              stationId: Value(storeLine ? resolvedStationId : null),
              lineId: Value(storeLine ? resolvedLineId : null),
              lineName: Value(lineName),
              lineColor: Value(lineColor),
              stationCode: Value(stationCode),
              searchedAt: DateTime.now().toUtc(),
            ),
          );
      await _pruneUnified();
    });
  }

  @override
  Future<void> recordRouteSearch(RecentRouteSearchEntry entry) async {
    final region = _normalizeRegion(entry.region);
    // 지역이 없는 경로는 지역 필터 목록에 절대 노출되지 않으므로 저장하지 않는다.
    if (region == null || region.isEmpty) {
      return;
    }
    final originId = entry.originStationId.trim();
    final destinationId = entry.destinationStationId.trim();
    if (originId.isEmpty || destinationId.isEmpty) {
      return;
    }
    final waypointId = entry.waypointStationId?.trim();
    final waypointName = entry.waypointStationName?.trim();
    final originLine = _singleStoredLine(entry.originLines);
    final waypointLine = _singleStoredLine(entry.waypointLines);
    final destinationLine = _singleStoredLine(entry.destinationLines);

    await userDatabase.transaction(() async {
      // 같은 경로(출발·경유·도착·지역)는 기존 항목을 지우고 다시 넣어 최신순으로 올린다.
      await userDatabase.customStatement(
        '''
        DELETE FROM route_search_history
        WHERE origin_station_id = ?
          AND destination_station_id = ?
          AND region = ?
          AND IFNULL(waypoint_station_id, '') = ?
        ''',
        [originId, destinationId, region, waypointId ?? ''],
      );
      await userDatabase
          .into(userDatabase.routeSearchHistory)
          .insert(
            user_db.RouteSearchHistoryCompanion.insert(
              originStationId: originId,
              originStationName: entry.originStationName.trim(),
              originLineId: Value(originLine?.id),
              originLineName: Value(originLine?.name),
              originLineColor: Value(originLine?.color),
              originStationCode: Value(originLine?.stationCode),
              waypointStationId: Value(
                waypointId == null || waypointId.isEmpty ? null : waypointId,
              ),
              waypointStationName: Value(
                waypointName == null || waypointName.isEmpty
                    ? null
                    : waypointName,
              ),
              waypointLineId: Value(waypointLine?.id),
              waypointLineName: Value(waypointLine?.name),
              waypointLineColor: Value(waypointLine?.color),
              waypointStationCode: Value(waypointLine?.stationCode),
              destinationStationId: destinationId,
              destinationStationName: entry.destinationStationName.trim(),
              destinationLineId: Value(destinationLine?.id),
              destinationLineName: Value(destinationLine?.name),
              destinationLineColor: Value(destinationLine?.color),
              destinationStationCode: Value(destinationLine?.stationCode),
              region: region,
              searchedAt: DateTime.now().toUtc(),
            ),
          );
      await _pruneUnified();
    });
  }

  @override
  Future<List<String>> listRecentQueries() async {
    final rows = await userDatabase
        .customSelect(
          '''
          SELECT query
          FROM search_history
          ORDER BY searched_at DESC, id DESC
          LIMIT ?
          ''',
          variables: [Variable.withInt(maxEntries)],
          readsFrom: {userDatabase.searchHistory},
        )
        .get();
    return rows.map((row) => row.read<String>('query')).toList(growable: false);
  }

  @override
  Future<List<RecentSearchEntry>> listRecentEntries({
    String? region,
    int limit = 10,
  }) async {
    if (limit <= 0) {
      return const [];
    }
    final filterRegion = _normalizeRegion(region);
    final hasRegionFilter = filterRegion != null && filterRegion.isNotEmpty;
    final regionVariants = hasRegionFilter
        ? _storedRegionVariants(filterRegion)
        : const <String>[];
    final regionWhere = !hasRegionFilter
        ? ''
        : regionVariants.length == 1
        ? 'WHERE region = ?'
        : 'WHERE region IN (${_placeholders(regionVariants.length)})';
    final queryVariables = <Variable<Object>>[
      for (final variant in regionVariants) Variable.withString(variant),
      Variable.withInt(limit),
    ];

    final (stationRows, routeRows) = await (
      userDatabase
          .customSelect(
            '''
            SELECT query, region, searched_at,
                   station_id, line_id, line_name, line_color, station_code
            FROM search_history
            $regionWhere
            ORDER BY searched_at DESC, id DESC LIMIT ?
            ''',
            variables: queryVariables,
            readsFrom: {userDatabase.searchHistory},
          )
          .get(),
      userDatabase
          .customSelect(
            '''
            SELECT origin_station_id, origin_station_name,
                   origin_line_id, origin_line_name, origin_line_color,
                   origin_station_code,
                   waypoint_station_id, waypoint_station_name,
                   waypoint_line_id, waypoint_line_name, waypoint_line_color,
                   waypoint_station_code,
                   destination_station_id, destination_station_name,
                   destination_line_id, destination_line_name,
                   destination_line_color, destination_station_code,
                   region, searched_at
            FROM route_search_history
            $regionWhere
            ORDER BY searched_at DESC, id DESC LIMIT ?
            ''',
            variables: queryVariables,
            readsFrom: {userDatabase.routeSearchHistory},
          )
          .get(),
    ).wait;

    final entries = <RecentSearchEntry>[];
    final catalogStationIds = <String>{};
    for (final row in stationRows) {
      final rowRegion = row.read<String?>('region');
      final stationId = row.read<String?>('station_id')?.trim();
      final resolvedStationId = (stationId == null || stationId.isEmpty)
          ? null
          : stationId;
      if (resolvedStationId != null) {
        catalogStationIds.add(resolvedStationId);
      }
      entries.add(
        RecentStationSearchEntry(
          query: row.read<String>('query'),
          region: rowRegion,
          searchedAt: row.read<DateTime>('searched_at'),
          stationId: resolvedStationId,
          lines: _linesFromStored(
            lineId: row.read<String?>('line_id'),
            lineName: row.read<String?>('line_name'),
            lineColor: row.read<String?>('line_color'),
            stationCode: row.read<String?>('station_code'),
          ),
        ),
      );
    }
    for (final row in routeRows) {
      final rowRegion = row.read<String>('region');
      final originStationId = row.read<String>('origin_station_id');
      final waypointStationId = row.read<String?>('waypoint_station_id');
      final destinationStationId = row.read<String>('destination_station_id');
      catalogStationIds.add(originStationId);
      if (waypointStationId != null) {
        catalogStationIds.add(waypointStationId);
      }
      catalogStationIds.add(destinationStationId);
      entries.add(
        RecentRouteSearchEntry(
          originStationId: originStationId,
          originStationName: row.read<String>('origin_station_name'),
          originLines: _linesFromStored(
            lineId: row.read<String?>('origin_line_id'),
            lineName: row.read<String?>('origin_line_name'),
            lineColor: row.read<String?>('origin_line_color'),
            stationCode: row.read<String?>('origin_station_code'),
          ),
          waypointStationId: waypointStationId,
          waypointStationName: row.read<String?>('waypoint_station_name'),
          waypointLines: _linesFromStored(
            lineId: row.read<String?>('waypoint_line_id'),
            lineName: row.read<String?>('waypoint_line_name'),
            lineColor: row.read<String?>('waypoint_line_color'),
            stationCode: row.read<String?>('waypoint_station_code'),
          ),
          destinationStationId: destinationStationId,
          destinationStationName: row.read<String>('destination_station_name'),
          destinationLines: _linesFromStored(
            lineId: row.read<String?>('destination_line_id'),
            lineName: row.read<String?>('destination_line_name'),
            lineColor: row.read<String?>('destination_line_color'),
            stationCode: row.read<String?>('destination_station_code'),
          ),
          region: rowRegion,
          searchedAt: row.read<DateTime>('searched_at'),
        ),
      );
    }

    if ((_catalogHandle != null || _staticCatalogDatabase != null) &&
        catalogStationIds.isNotEmpty) {
      final records = await withCatalogDatabase(
        handle: _catalogHandle,
        database: _staticCatalogDatabase,
        action: (catalog) =>
            _loadStationNameRecords(catalog, catalogStationIds),
      );
      for (var i = 0; i < entries.length; i++) {
        final entry = entries[i];
        if (entry is RecentStationSearchEntry && entry.stationId != null) {
          entries[i] = entry.withLocalizedStationName(records[entry.stationId]);
        } else if (entry is RecentRouteSearchEntry) {
          entries[i] = entry.withLocalizedNames(
            origin: records[entry.originStationId],
            waypoint: entry.waypointStationId == null
                ? null
                : records[entry.waypointStationId],
            destination: records[entry.destinationStationId],
          );
        }
      }
    }

    entries.sort((a, b) => b.searchedAt.compareTo(a.searchedAt));
    if (entries.length <= limit) {
      return List<RecentSearchEntry>.unmodifiable(entries);
    }
    return List<RecentSearchEntry>.unmodifiable(entries.sublist(0, limit));
  }

  @override
  Future<void> removeSearch(String query, {String? region}) async {
    final trimmed = query.trim();
    if (trimmed.isEmpty) {
      return;
    }
    final normalizedRegion = _normalizeRegion(region);
    if (normalizedRegion == null || normalizedRegion.isEmpty) {
      await userDatabase.customStatement(
        'DELETE FROM search_history WHERE query = ?',
        [trimmed],
      );
      return;
    }
    await userDatabase.customStatement(
      '''
      DELETE FROM search_history
      WHERE query = ?
        AND IFNULL(region, '') = ?
      ''',
      [trimmed, normalizedRegion],
    );
  }

  @override
  Future<void> removeRouteSearch(RecentRouteSearchEntry entry) async {
    final region = _normalizeRegion(entry.region);
    await userDatabase.customStatement(
      '''
      DELETE FROM route_search_history
      WHERE origin_station_id = ?
        AND destination_station_id = ?
        AND region = ?
        AND IFNULL(waypoint_station_id, '') = ?
      ''',
      [
        entry.originStationId.trim(),
        entry.destinationStationId.trim(),
        region ?? '',
        entry.waypointStationId?.trim() ?? '',
      ],
    );
  }

  @override
  Future<void> clearSearches() async {
    await userDatabase.transaction(() async {
      await userDatabase.delete(userDatabase.searchHistory).go();
      await userDatabase.delete(userDatabase.routeSearchHistory).go();
    });
  }

  /// 역·경로를 합친 통합 목록이 [maxEntries]를 넘으면 오래된 것부터 지운다.
  Future<void> _pruneUnified() async {
    await userDatabase.transaction(() async {
      // 지역 없는 레거시 행(v3 마이그레이션 이전에 생긴 것 등)이 남아 있으면
      // 통합 prune 슬롯을 차지해 정상 행을 밀어내므로 먼저 지운다.
      await userDatabase.customStatement('''
            DELETE FROM search_history WHERE region IS NULL OR TRIM(region) = ''
            ''');
      if (maxEntries <= 0) {
        await userDatabase.customStatement('DELETE FROM search_history');
        await userDatabase.customStatement('DELETE FROM route_search_history');
        return;
      }
      // 상위 maxEntries 행은 유지되므로 station 먼저 제거해도
      // 이어지는 route OVERFLOW 위치는 변하지 않는다.
      await userDatabase.customStatement(
        '''
        DELETE FROM search_history
        WHERE id IN (
          SELECT id FROM (
            SELECT id, 'station' AS kind, searched_at FROM search_history
            UNION ALL
            SELECT id, 'route' AS kind, searched_at FROM route_search_history
            ORDER BY searched_at DESC, id DESC, kind ASC
            LIMIT -1 OFFSET ?
          )
          WHERE kind = 'station'
        )
        ''',
        [maxEntries],
      );
      await userDatabase.customStatement(
        '''
        DELETE FROM route_search_history
        WHERE id IN (
          SELECT id FROM (
            SELECT id, 'station' AS kind, searched_at FROM search_history
            UNION ALL
            SELECT id, 'route' AS kind, searched_at FROM route_search_history
            ORDER BY searched_at DESC, id DESC, kind ASC
            LIMIT -1 OFFSET ?
          )
          WHERE kind = 'route'
        )
        ''',
        [maxEntries],
      );
    });
  }

  List<String> _storedRegionVariants(String normalizedRegion) {
    return switch (normalizedRegion) {
      '부산' => const ['부산', '부산권'],
      '광주' => const ['광주', '광주권'],
      '대구' => const ['대구', '대구권'],
      '대전' => const ['대전', '대전권'],
      _ => [normalizedRegion],
    };
  }

  String? _normalizeRegion(String? region) {
    final trimmed = region?.trim();
    if (trimmed == null || trimmed.isEmpty) {
      return null;
    }
    return normalizeStationRegion(trimmed);
  }

  String _placeholders(int count) => List.filled(count, '?').join(', ');

  Future<Map<String, StationNameRecord>> _loadStationNameRecords(
    CatalogDatabase catalog,
    Set<String> stationIds,
  ) async {
    if (stationIds.isEmpty) {
      return const <String, StationNameRecord>{};
    }
    final records = <String, StationNameRecord>{};
    final ids = stationIds.toList(growable: false);
    for (var start = 0; start < ids.length; start += 500) {
      final end = start + 500 > ids.length ? ids.length : start + 500;
      final chunk = ids.sublist(start, end);
      final rows = await catalog
          .customSelect(
            '''
            SELECT id, name_ko, name_en, name_ja, name_zh_hans, name_zh_hant
            FROM stations
            WHERE id IN (${_placeholders(chunk.length)})
            ''',
            variables: [for (final id in chunk) Variable.withString(id)],
            readsFrom: {catalog.stations},
          )
          .get();
      for (final row in rows) {
        final nameKo = row.read<String?>('name_ko') ?? '';
        if (nameKo.trim().isEmpty) {
          continue;
        }
        records[row.read<String>('id')] = StationNameRecord(
          nameKo: nameKo,
          nameEn: row.read<String?>('name_en') ?? '',
          nameJa: row.read<String?>('name_ja') ?? '',
          nameZhHans: row.read<String?>('name_zh_hans') ?? '',
          nameZhHant: row.read<String?>('name_zh_hant') ?? '',
        );
      }
    }
    return records;
  }
}

List<StationSearchLine> _linesFromStored({
  String? lineId,
  String? lineName,
  String? lineColor,
  String? stationCode,
}) {
  final id = lineId?.trim() ?? '';
  if (id.isEmpty) {
    return const [];
  }
  final name = lineName?.trim() ?? '';
  return [
    StationSearchLine(
      id: id,
      name: name.isEmpty ? id : name,
      color: lineColor?.trim() ?? '',
      stationCode: stationCode?.trim() ?? '',
    ),
  ];
}

StationSearchLine? _singleStoredLine(List<StationSearchLine> lines) {
  if (lines.length != 1) {
    return null;
  }
  final line = lines.first;
  if (line.id.trim().isEmpty) {
    return null;
  }
  return line;
}
