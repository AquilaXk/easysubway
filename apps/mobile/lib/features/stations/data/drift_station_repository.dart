import 'dart:math' as math;
import 'dart:typed_data';

import 'package:drift/drift.dart';

import '../../../core/database/catalog/canonical_station_id.dart';
import '../../../core/database/catalog/catalog_database.dart';
import '../../../core/database/catalog/catalog_database_handle.dart';
import '../../../core/perf/easy_subway_perf.dart';
import '../../network_map/domain/network_map_edge_topology.dart';
import '../../network_map/domain/network_map_models.dart';
import '../domain/station_direction_context.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';
import 'station_search_index.dart';

part 'drift_station_details.dart';
part 'drift_station_search.dart';
part 'drift_station_search_matching.dart';

class DriftStationRepository
    implements
        StationSearchRepository,
        StationNameBatchRepository,
        StationLocalizedNameBatchRepository,
        StationLocalizedNameByKoreanRepository,
        StationDirectionContextRepository,
        StationSearchCache,
        StationLineFilterRepository,
        NetworkMapRepository {
  DriftStationRepository({
    CatalogDatabase? database,
    CatalogDatabaseHandle? databaseHandle,
    this.facilityStatusRepository,
  }) : assert(database != null || databaseHandle != null),
       _database = database,
       _databaseHandle = databaseHandle {
    _databaseHandle?.addSwapListener(invalidateStationSummaryCache);
  }

  /// 짧은 검색어가 전 역을 펼치면 목록·배지 빌드가 메인 스레드를 막는다.
  static const _maxSearchResults = 40;

  final CatalogDatabase? _database;
  final CatalogDatabaseHandle? _databaseHandle;
  final StationFacilityStatusRepository? facilityStatusRepository;
  CatalogDatabase get database => _databaseHandle?.database ?? _database!;
  Future<T> _withCatalogDatabase<T>(
    Future<T> Function(CatalogDatabase db) action,
  ) => withCatalogDatabase(
    handle: _databaseHandle,
    database: _database,
    action: action,
  );
  bool _isCurrentCatalogDatabase(CatalogDatabase db) =>
      _databaseHandle == null ||
      (!_databaseHandle.isClosed && identical(_databaseHandle.database, db));
  Future<List<_LocalStationSummary>>? _stationSummaryCache;
  Future<_PreparedStationSearchIndex>? _searchIndexFuture;
  Map<String, _LocalStationSummary>? _stationByIdCache;
  final Map<String, bool> _tableExistsCache = <String, bool>{};
  Set<String>? _stationColumnsCache;
  int _cacheGeneration = 0;

  void dispose() {
    _databaseHandle?.removeSwapListener(invalidateStationSummaryCache);
  }

  void invalidateStationSummaryCache() {
    _cacheGeneration++;
    _stationSummaryCache = null;
    _searchIndexFuture = null;
    _stationByIdCache = null;
    _stationColumnsCache = null;
    _tableExistsCache.clear();
  }

  @override
  Future<void> warmSearchCache() async {
    await _ensureSearchIndex();
  }

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) {
    return _rankSearchStations(query, region: region);
  }

  Future<_PreparedStationSearchIndex> _ensureSearchIndex([
    List<_LocalStationSummary>? preloaded,
    int? expectedGeneration,
  ]) async {
    if (expectedGeneration != null && expectedGeneration != _cacheGeneration) {
      return _buildSearchIndex(preloaded);
    }
    final existing = _searchIndexFuture;
    if (existing != null) {
      try {
        return await existing;
      } catch (error, stackTrace) {
        // 실패한 Future는 영구 캐시하지 않고 재시도한다.
        easySubwayPerfLog(
          'station_search_index warm retry after failure: $error\n$stackTrace',
        );
        if (identical(_searchIndexFuture, existing)) {
          _searchIndexFuture = null;
        }
      }
    }

    final startGeneration = _cacheGeneration;
    final future = _buildSearchIndex(preloaded);
    _searchIndexFuture = future;
    try {
      return await future;
    } catch (error, stackTrace) {
      if (identical(_searchIndexFuture, future) &&
          _cacheGeneration == startGeneration) {
        _searchIndexFuture = null;
      }
      Error.throwWithStackTrace(error, stackTrace);
    }
  }

  @override
  Future<List<StationSearchResult>> searchStationsOnLine(
    String query,
    String lineId, {
    String? region,
  }) {
    return _rankSearchStations(query, region: region, lineId: lineId);
  }

  @override
  Future<List<SubwayLineOption>> listLines() => _listLines();

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) {
    return _searchNearbyStations(
      location,
      radiusMeters: radiusMeters,
      limit: limit,
    );
  }

  @override
  Future<StationDetail> getStationDetail(String stationId) =>
      _getStationDetail(stationId);

  @override
  Future<Map<String, StationDirectionContext>> loadStationDirectionContexts({
    required String stationId,
    required Iterable<String> lineIds,
  }) => _loadStationDirectionContexts(stationId: stationId, lineIds: lineIds);

  @override
  Future<Map<String, String>> findStationNamesByIds(
    Iterable<String> stationIds,
  ) => _findStationNamesByIds(stationIds);

  @override
  Future<Map<String, StationNameRecord>> findStationNameRecordsByIds(
    Iterable<String> stationIds,
  ) => _findStationNameRecordsByIds(stationIds);

  @override
  Future<Map<String, StationNameRecord>> findStationNameRecordsByKoreanNames(
    Iterable<String> koreanNames, {
    String? preferredRegion,
  }) async {
    final targetKeys = <String>{
      for (final raw in koreanNames)
        if (normalizeKoreanStationLookupKey(raw) case final key
            when key.isNotEmpty)
          key,
    };
    if (targetKeys.isEmpty) {
      return const <String, StationNameRecord>{};
    }
    final summaries = await _listStationSummaries();
    final candidates = <({String region, StationNameRecord record})>[];
    for (final summary in summaries) {
      final key = normalizeKoreanStationLookupKey(summary.nameKo);
      if (!targetKeys.contains(key)) {
        continue;
      }
      candidates.add((
        region: summary.region,
        record: StationNameRecord(
          nameKo: summary.nameKo,
          nameEn: summary.nameEn,
          nameJa: summary.nameJa,
          nameZhHans: summary.nameZhHans,
          nameZhHant: summary.nameZhHant,
        ),
      ));
    }
    return selectUnambiguousStationRecordsByKoreanName(
      candidates,
      preferredRegion: preferredRegion,
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) =>
      _listStationExits(stationId);

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(String stationId) =>
      _listStationFacilities(stationId);

  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) {
    return _withCatalogDatabase((db) async {
      final regions = await _networkMapRegions(db);
      final trimmedRegion = region?.trim();
      final selectedRegion = (trimmedRegion != null && trimmedRegion.isNotEmpty)
          ? _storedNetworkMapRegion(trimmedRegion)
          : (regions.isEmpty ? '수도권' : regions.first.name);
      final lineRows = await db
          .customSelect(
            '''
            SELECT DISTINCT l.id, l.name_ko, l.name_en, l.name_ja, l.name_zh_hans, l.color, COALESCE(rmp.region, s.region, '') AS region
            FROM route_map_positions rmp
            JOIN station_lines sl
              ON sl.station_id = rmp.station_id
             AND sl.line_id = rmp.line_id
            JOIN lines l ON l.id = sl.line_id
            JOIN stations s ON s.id = sl.station_id
            WHERE rmp.region = ?
            ORDER BY l.name_ko
            ''',
            variables: [Variable.withString(selectedRegion)],
          )
          .get();
      final lines = lineRows
          .map(
            (row) => NetworkMapLine(
              id: row.read<String>('id'),
              name: row.read<String>('name_ko'),
              nameEn: row.read<String?>('name_en') ?? '',
              nameJa: row.read<String?>('name_ja') ?? '',
              nameZhHans: row.read<String?>('name_zh_hans') ?? '',
              color: row.read<String>('color'),
              region: row.read<String>('region'),
            ),
          )
          .toList(growable: false);
      final requestedLineId = lineId?.trim();
      final hasLineFilter =
          requestedLineId != null && requestedLineId.isNotEmpty;
      final selectedLineIds = hasLineFilter
          ? {
              for (final line in lines)
                if (line.id == requestedLineId) line.id,
            }
          : {for (final line in lines) line.id};

      final stations = <NetworkMapStation>[];
      final stationLineMemberships = <NetworkMapStationLineMembership>[];
      final positionSourcesByKey = <String, NetworkMapPositionSource>{};
      if (!hasLineFilter || selectedLineIds.isNotEmpty) {
        final stationRows = await db
            .customSelect(
              '''
              SELECT
                s.id,
                s.name_ko,
                s.name_en,
                s.name_ja,
                s.name_zh_hans,
                s.name_zh_hant,
                s.region,
                sl.line_id,
                sl.station_code,
                sl.line_sequence,
                rmp.x,
                rmp.y,
                rmp.label_dx,
                rmp.label_dy,
                rmp.label_polygon,
                rmp.up_path,
                rmp.down_path,
                rmp.source_id,
                rmp.source_name,
                rmp.license_status
              FROM route_map_positions rmp
              JOIN station_lines sl
                ON sl.station_id = rmp.station_id
               AND sl.line_id = rmp.line_id
              JOIN stations s ON s.id = rmp.station_id
              WHERE rmp.region = ?${hasLineFilter ? ' AND sl.line_id = ?' : ''}
              ORDER BY sl.line_id, sl.line_sequence
              ''',
              variables: [
                Variable.withString(selectedRegion),
                if (hasLineFilter) Variable.withString(requestedLineId),
              ],
            )
            .get();
        for (final row in stationRows) {
          final stationId = row.read<String>('id');
          final rowLineId = row.read<String>('line_id');
          final sourceId = row.read<String>('source_id');
          if (!hasLineFilter) {
            final sourceName = row.read<String>('source_name');
            final licenseStatus = row.read<String>('license_status');
            positionSourcesByKey.putIfAbsent(
              '$sourceId\x00$sourceName\x00$licenseStatus',
              () => NetworkMapPositionSource(
                id: sourceId,
                name: sourceName,
                licenseStatus: licenseStatus,
              ),
            );
            stationLineMemberships.add(
              NetworkMapStationLineMembership(
                stationId: stationId,
                lineId: rowLineId,
              ),
            );
            if (!selectedLineIds.contains(rowLineId)) {
              continue;
            }
          }
          final labelPolygon = row.read<String>('label_polygon');
          stations.add(
            NetworkMapStation(
              id: stationId,
              nameKo: row.read<String>('name_ko'),
              nameEn: row.read<String>('name_en'),
              nameJa: row.read<String?>('name_ja') ?? '',
              nameZhHans: row.read<String?>('name_zh_hans') ?? '',
              nameZhHant: row.read<String?>('name_zh_hant') ?? '',
              region: row.read<String>('region'),
              lineId: rowLineId,
              stationCode: row.read<String>('station_code'),
              sequence: row.read<int>('line_sequence'),
              position: NetworkMapPosition(
                x: (row.data['x'] as num).round(),
                y: (row.data['y'] as num).round(),
                labelDx: row.read<int>('label_dx'),
                labelDy: row.read<int>('label_dy'),
                labelPolygon: labelPolygon,
                upPath: row.read<String>('up_path'),
                downPath: row.read<String>('down_path'),
                sourceId: sourceId,
                parsedLabelPolygon: parseRouteMapLabelPolygonData(labelPolygon),
              ),
            ),
          );
        }
      }
      final List<NetworkMapPositionSource> positionSources;
      if (hasLineFilter) {
        stationLineMemberships.addAll(
          await _networkMapStationLineMemberships(db, selectedRegion),
        );
        positionSources = await _networkMapPositionSources(db, selectedRegion);
      } else {
        final sortedSources = positionSourcesByKey.values.toList(
          growable: false,
        )..sort((a, b) => a.id.compareTo(b.id));
        positionSources = List<NetworkMapPositionSource>.unmodifiable(
          sortedSources,
        );
      }
      final edgesFuture = _networkMapRideEdges(
        db,
        stations: stations,
        selectedLineIds: selectedLineIds,
        filterLineId: hasLineFilter ? requestedLineId : null,
      );
      final lineTracksFuture = _networkMapLineTracks(
        db,
        selectedRegion,
        selectedLineIds,
        filterLineId: hasLineFilter ? requestedLineId : null,
      );
      return NetworkMapData(
        regions: regions,
        selectedRegion: selectedRegion,
        lines: lines,
        stations: freezeNetworkMapList(stations),
        edges: freezeNetworkMapList(await edgesFuture),
        positionSources: positionSources,
        stationLineMemberships:
            List<NetworkMapStationLineMembership>.unmodifiable(
              stationLineMemberships,
            ),
        lineTracks: await lineTracksFuture,
      );
    });
  }

  Future<List<NetworkMapStationLineMembership>>
  _networkMapStationLineMemberships(CatalogDatabase db, String region) async {
    final rows = await db
        .customSelect(
          '''
          SELECT rmp.station_id AS id, sl.line_id
          FROM route_map_positions rmp
          JOIN station_lines sl
            ON sl.station_id = rmp.station_id
           AND sl.line_id = rmp.line_id
          WHERE rmp.region = ?
          ORDER BY sl.line_id, sl.line_sequence
          ''',
          variables: [Variable.withString(region)],
        )
        .get();
    return [
      for (final row in rows)
        NetworkMapStationLineMembership(
          stationId: row.read<String>('id'),
          lineId: row.read<String>('line_id'),
        ),
    ];
  }

  /// route_map_line_tracks에서 노선별 track path를 track_index 순으로 로드한다(#1638).
  /// 선택 노선 필터를 반영하고, 구팩(테이블 없음)은 빈 목록을 반환한다.
  Future<List<NetworkMapLineTrack>> _networkMapLineTracks(
    CatalogDatabase db,
    String region,
    Set<String> selectedLineIds, {
    String? filterLineId,
  }) async {
    if (selectedLineIds.isEmpty) {
      return const [];
    }
    final hasLineFilter = filterLineId != null && filterLineId.isNotEmpty;
    final rows = await db
        .customSelect(
          '''
          SELECT line_id, path
          FROM route_map_line_tracks
          WHERE region = ?${hasLineFilter ? ' AND line_id = ?' : ''}
          ORDER BY line_id, track_index
          ''',
          variables: [
            Variable.withString(region),
            if (hasLineFilter) Variable.withString(filterLineId),
          ],
        )
        .get();
    final pathsByLine = <String, List<String>>{};
    for (final row in rows) {
      final lineId = row.read<String>('line_id');
      if (!selectedLineIds.contains(lineId)) {
        continue;
      }
      pathsByLine
          .putIfAbsent(lineId, () => <String>[])
          .add(row.read<String>('path'));
    }
    return [
      for (final entry in pathsByLine.entries)
        NetworkMapLineTrack(lineId: entry.key, paths: entry.value),
    ];
  }

  Future<List<NetworkMapRegion>> _networkMapRegions(CatalogDatabase db) async {
    final rows = await db.customSelect('''
      SELECT DISTINCT region
      FROM route_map_positions
      WHERE region <> ''
      ORDER BY CASE region WHEN '전국' THEN 0 WHEN '수도권' THEN 1 ELSE 2 END, region
      ''').get();
    return rows
        .map((row) => NetworkMapRegion(name: row.read<String>('region')))
        .toList(growable: false);
  }

  Future<List<NetworkMapPositionSource>> _networkMapPositionSources(
    CatalogDatabase db,
    String region,
  ) async {
    final rows = await db
        .customSelect(
          '''
          SELECT source_id, source_name, license_status
          FROM route_map_positions
          WHERE region = ?
          GROUP BY source_id, source_name, license_status
          ORDER BY source_id
          ''',
          variables: [Variable.withString(region)],
        )
        .get();
    return rows
        .map(
          (row) => NetworkMapPositionSource(
            id: row.read<String>('source_id'),
            name: row.read<String>('source_name'),
            licenseStatus: row.read<String>('license_status'),
          ),
        )
        .toList(growable: false);
  }

  /// 패널 앞·뒤 역은 `line_sequence` 체인/좌표 휴리스틱이 아니라
  /// 카탈로그 `network_edges` LOCAL SUBWAY RIDE만 쓴다.
  Future<List<NetworkMapEdge>> _networkMapRideEdges(
    CatalogDatabase db, {
    required List<NetworkMapStation> stations,
    required Set<String> selectedLineIds,
    String? filterLineId,
  }) async {
    if (stations.isEmpty || selectedLineIds.isEmpty) {
      return const [];
    }
    final hasLineFilter = filterLineId != null && filterLineId.isNotEmpty;
    final stationKeys = {
      for (final station in stations) _mapStationKey(station),
    };
    final targetFromNodes = hasLineFilter
        ? [
            for (final key in stationKeys)
              if (_lineIdFromNetworkNode(key) == filterLineId) key,
          ]
        : stationKeys.toList(growable: false);
    if (targetFromNodes.isEmpty) {
      return const [];
    }
    final rows = <QueryRow>[];
    const chunkSize = 500;
    for (var start = 0; start < targetFromNodes.length; start += chunkSize) {
      final chunk = targetFromNodes.sublist(
        start,
        math.min(start + chunkSize, targetFromNodes.length),
      );
      final placeholders = List.filled(chunk.length, '?').join(',');
      final chunkRows = await db
          .customSelect(
            '''
        SELECT
          id,
          from_node_id,
          to_node_id,
          accessibility_status,
          reliability_score
        FROM network_edges
        WHERE from_node_id IN ($placeholders)
          AND edge_type = 'RIDE'
          AND UPPER(COALESCE(service_class, 'SUBWAY')) = 'SUBWAY'
          AND UPPER(COALESCE(NULLIF(service_pattern, ''), 'LOCAL')) = 'LOCAL'
        ''',
            variables: [
              for (final nodeId in chunk) Variable.withString(nodeId),
            ],
          )
          .get();
      rows.addAll(chunkRows);
    }
    final edges = <NetworkMapEdge>[];
    for (final row in rows) {
      final fromNodeId = row.read<String>('from_node_id');
      final toNodeId = row.read<String>('to_node_id');
      final fromLineId = _lineIdFromNetworkNode(fromNodeId);
      final toLineId = _lineIdFromNetworkNode(toNodeId);
      if (fromLineId == null ||
          toLineId == null ||
          fromLineId != toLineId ||
          !selectedLineIds.contains(fromLineId)) {
        continue;
      }
      if (!stationKeys.contains(fromNodeId) ||
          !stationKeys.contains(toNodeId)) {
        continue;
      }
      edges.add(
        NetworkMapEdge(
          id: row.read<String>('id'),
          lineId: fromLineId,
          fromStationId: fromNodeId,
          toStationId: toNodeId,
          accessibilityStatus:
              row.read<String?>('accessibility_status') ?? 'UNKNOWN',
          reliabilityScore: row.read<int?>('reliability_score') ?? 100,
        ),
      );
    }
    return edges;
  }

  Future<_LocalStationSummary?> _getStationSummaryWith(
    CatalogDatabase db,
    String stationId,
  ) async {
    final summaries = await _listStationSummariesWith(db, stationId: stationId);
    return summaries.isEmpty ? null : summaries.single;
  }

  Future<List<_LocalStationSummary>> _listStationSummaries({
    String? stationId,
  }) {
    if (stationId == null) {
      return _stationSummaryCache ??= _withCatalogDatabase(
        (db) => _readStationSummariesWith(db),
      );
    }
    return _withCatalogDatabase(
      (db) => _listStationSummariesWith(db, stationId: stationId),
    );
  }

  Future<List<_LocalStationSummary>> _listStationSummariesWith(
    CatalogDatabase db, {
    required String stationId,
  }) async {
    final canonicalId = await db.resolveCanonicalStationId(stationId);
    final cached = _stationSummaryCache;
    if (cached != null && _isCurrentCatalogDatabase(db)) {
      final cachedStations = await cached;
      if (_isCurrentCatalogDatabase(db)) {
        final byId = _stationByIdCache ??= {
          for (final summary in cachedStations) summary.id: summary,
        };
        final match = byId[canonicalId];
        return match == null ? const [] : [match];
      }
    }

    return _readStationSummariesWith(db, stationId: canonicalId);
  }

  Future<Set<String>> _stationColumns(CatalogDatabase db) async {
    if (_isCurrentCatalogDatabase(db)) {
      final cached = _stationColumnsCache;
      if (cached != null) {
        return cached;
      }
    }
    final columns = await db.customSelect('PRAGMA table_info(stations)').get();
    final names = {for (final row in columns) row.read<String>('name')};
    if (_isCurrentCatalogDatabase(db)) {
      _stationColumnsCache = names;
    }
    return names;
  }

  Future<List<_LocalStationSummary>> _readStationSummariesWith(
    CatalogDatabase db, {
    String? stationId,
  }) async {
    final stationFilter = stationId == null ? '' : 'WHERE s.id = ?';
    final stationColumns = await _stationColumns(db);
    final nameJaColumn = stationColumns.contains('name_ja')
        ? 's.name_ja AS name_ja'
        : "'' AS name_ja";
    final nameZhHansColumn = stationColumns.contains('name_zh_hans')
        ? 's.name_zh_hans AS name_zh_hans'
        : "'' AS name_zh_hans";
    final nameZhHantColumn = stationColumns.contains('name_zh_hant')
        ? 's.name_zh_hant AS name_zh_hant'
        : "'' AS name_zh_hant";
    final importanceScoreColumn = stationColumns.contains('importance_score')
        ? 's.importance_score AS importance_score'
        : '0.0 AS importance_score';
    final rows = await db
        .customSelect(
          '''
          SELECT
            s.id,
            s.name_ko,
            s.name_en,
            $nameJaColumn,
            $nameZhHansColumn,
            $nameZhHantColumn,
            $importanceScoreColumn,
            s.name_sub,
            s.region,
            s.latitude,
            s.longitude,
            s.data_quality_level,
            s.data_source_type,
            CAST(s.last_verified_at AS INTEGER) AS last_verified_at_value,
            l.id AS line_id,
            l.name_ko AS line_name,
            l.name_en AS line_name_en,
            l.name_ja AS line_name_ja,
            l.name_zh_hans AS line_name_zh_hans,
            l.color AS line_color,
            sl.station_code,
            sl.platform_info
          FROM stations s
          LEFT JOIN station_lines sl ON sl.station_id = s.id
          LEFT JOIN lines l ON l.id = sl.line_id
          $stationFilter
          ORDER BY s.name_ko, sl.line_sequence
          ''',
          variables: [if (stationId != null) Variable.withString(stationId)],
        )
        .get();

    final aliasesByStation = await _readStationAliases(
      db,
      stationId: stationId,
    );
    final summaries = <String, _LocalStationSummary>{};
    for (final row in rows) {
      final stationId = row.read<String>('id');
      final summary = summaries.putIfAbsent(
        stationId,
        () => _LocalStationSummary(
          id: stationId,
          nameKo: row.read<String>('name_ko'),
          nameEn: row.read<String?>('name_en') ?? '',
          nameJa: row.read<String?>('name_ja') ?? '',
          nameZhHans: row.read<String?>('name_zh_hans') ?? '',
          nameZhHant: row.read<String?>('name_zh_hant') ?? '',
          importanceScore: row.read<double?>('importance_score') ?? 0,
          nameSub: row.read<String?>('name_sub') ?? '',
          region: row.read<String>('region'),
          latitude: row.read<double?>('latitude'),
          longitude: row.read<double?>('longitude'),
          dataQualityLevel: row.read<String>('data_quality_level'),
          dataSourceType: row.read<String?>('data_source_type') ?? '',
          lastVerifiedAt: _dateLabelFromEpoch(
            row.read<int?>('last_verified_at_value'),
          ),
          lines: [],
          aliases: aliasesByStation[stationId] ?? const [],
        ),
      );

      final lineId = row.read<String?>('line_id');
      if (lineId != null) {
        summary.lines.add(
          StationSearchLine(
            id: lineId,
            name: row.read<String>('line_name'),
            nameEn: row.read<String?>('line_name_en') ?? '',
            nameJa: row.read<String?>('line_name_ja') ?? '',
            nameZhHans: row.read<String?>('line_name_zh_hans') ?? '',
            color: row.read<String>('line_color'),
            stationCode: row.read<String>('station_code'),
            platformInfo: StationPlatformInfo.fromRaw(
              row.read<String?>('platform_info'),
            ),
          ),
        );
      }
    }

    return summaries.values.toList(growable: false);
  }

  Future<Map<String, List<String>>> _readStationAliases(
    CatalogDatabase db, {
    String? stationId,
  }) async {
    if (!await _hasTable(db, 'station_aliases')) {
      return const {};
    }
    final stationFilter = stationId == null ? '' : ' AND sa.station_id = ?';
    final rows = await db
        .customSelect(
          '''
          SELECT sa.station_id, sa.alias, sa.normalized_alias
          FROM station_aliases sa
          WHERE sa.alias NOT LIKE 'station-%'
            AND sa.alias NOT LIKE '%호선%'
            AND NOT EXISTS (
              SELECT 1
              FROM station_lines sl
              WHERE sl.station_id = sa.station_id
                AND sl.station_code = sa.alias
            )$stationFilter
          ''',
          variables: [if (stationId != null) Variable.withString(stationId)],
        )
        .get();
    final aliasesByStation = <String, List<String>>{};
    for (final row in rows) {
      final id = row.read<String>('station_id');
      final list = aliasesByStation.putIfAbsent(id, () => <String>[]);
      final alias = row.read<String>('alias');
      final normalizedAlias = row.read<String>('normalized_alias');
      if (alias.isNotEmpty) {
        list.add(alias);
      }
      if (normalizedAlias.isNotEmpty && normalizedAlias != alias) {
        list.add(normalizedAlias);
      }
    }
    return aliasesByStation;
  }
}

String _mapStationKey(NetworkMapStation station) =>
    '${station.id}:${station.lineId}';

String? _lineIdFromNetworkNode(String nodeId) {
  final separator = nodeId.indexOf(':');
  if (separator <= 0 || separator >= nodeId.length - 1) {
    return null;
  }
  return nodeId.substring(separator + 1);
}

({String stationId, String lineId})? _splitNetworkNode(String nodeId) {
  final separator = nodeId.indexOf(':');
  if (separator <= 0 || separator >= nodeId.length - 1) {
    return null;
  }
  return (
    stationId: nodeId.substring(0, separator),
    lineId: nodeId.substring(separator + 1),
  );
}

String _storedNetworkMapRegion(String region) {
  return switch (region) {
    '부산' => '부산권',
    '광주' => '광주권',
    '대구' => '대구권',
    '대전' => '대전권',
    _ => region,
  };
}
