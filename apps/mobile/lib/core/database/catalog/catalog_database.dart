import 'dart:io';

import 'package:drift/drift.dart';
import 'package:drift/native.dart';

import 'catalog_schema_diagnostics.dart';
import 'catalog_tables.dart';

part 'catalog_database.g.dart';
part 'catalog_database_rescue.dart';
part 'catalog_database_seed.dart';

const catalogDatabaseSchemaVersion = 20;

/// `transit_feed_info.feed_end_date`의 `YYYYMMDD` 형식 판정.
///
/// 형식을 통과하지 못한 값(`NULL`·`2026-12-31` 등)은 유효기간 비교에서 어떤
/// 기준일에도 참이 될 수 없다. 값 존재 판정과 조립되는 필터가 같은 조건을 써야
/// "행은 있는데 결과만 사라지는" 상태가 생기지 않는다.
const transitFeedEndDateGlob = '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]';

/// drift 선언 밖에서 raw SQL로만 읽는 카탈로그 테이블.
///
/// `@DriftDatabase(tables: [...])`에 없으므로 `allTables`에 잡히지 않는다. 판정 기준집합을
/// drift 선언으로만 잡으면 이 세 테이블의 결측은 게이트도 구제도 거부도 하지 못한 채 통과한다.
/// 그래서 필수 테이블 집합은 `allTables ∪ rawSqlCatalogTableNames`로 잡는다.
///
/// 이 목록의 정본 대조본은 `contracts/datapack/catalog-raw-sql-tables.json`이고,
/// `tools/ci/check-pack-app-schema-parity.mjs`가 앱 소스의 raw SQL을 훑어 두 목록과
/// 실제 코드가 어긋나지 않는지 CI에서 검증한다.
const rawSqlCatalogTableNames = <String>{
  'route_map_positions',
  'route_map_line_tracks',
  'transit_feed_info',
  'station_contacts',
  'transfer_guide_sources',
  'transfer_guide_steps',
};

/// 팩에 없어도 앱이 빈 테이블로 만들어 여는 카탈로그 테이블.
///
/// 팩의 `PRAGMA user_version`이 [catalogDatabaseSchemaVersion]과 같으면 drift는 onCreate도
/// onUpgrade도 돌리지 않는다. 즉 팩이 빠뜨린 테이블은 앱이 만들 기회를 영영 얻지 못한다.
/// 그 결측을 어디까지 메울지는 "빈 테이블이 안전한가"로만 가른다.
///
/// 등재 기준: 그 테이블이 비어 있을 때 해당 기능만 "근거 없음"으로 강등되고, 다른 도메인의
/// 정상 데이터를 필터·JOIN·EXISTS로 소거하지 않아야 한다.
/// - 요금 4테이블: 앱 `lib`에 읽는 쿼리가 없다(경로 화면 요금은 `official_od_fare_quotes`에서
///   온다). 앱이 쓰는 쪽은 수도권 baseline 요금 backfill뿐이라 빈 테이블이 안전하다.
/// - 시설 근거·시설 상태 2테이블: 비면 접근성 근거 없음으로 강등되며, 이는 지금의 결측 가드가
///   이미 만들고 있는 상태와 같다.
/// - 역 내부 경로 2테이블·환승 규칙 1테이블: 앱 `lib`에 읽는 쿼리가 없어 빈 테이블이 어떤
///   조회 결과도 바꾸지 않는다.
/// - 노선도 2테이블: 노선도 화면의 구동 테이블이라 비면 그 화면이 빈 상태가 되지만, 역 검색·
///   경로 탐색·시간표 등 다른 도메인의 정상 데이터는 소거되지 않는다. 결측이면 조회가 아예
///   예외로 죽으므로 빈 테이블 구제가 현행보다 안전하고, 앱에는 이미
///   `_createRouteMapPositionsTable()`·`_createRouteMapLineTracksTable()` 선례가 있다.
///
/// 구제 결과는 조용하지 않아야 한다 — 무엇이 빈 테이블로 대체됐는지
/// [CatalogSchemaDiagnostics]가 세션당 한 번 남긴다.
const rescuableCatalogTableNames = <String>{
  'fare_zones',
  'fare_rules',
  'fare_discounts',
  'station_fare_zones',
  'station_facility_evidence',
  'facility_status_snapshots',
  'station_pathway_nodes',
  'station_pathway_edges',
  'transfer_rules',
  'route_map_positions',
  'route_map_line_tracks',
};

/// 없어도 팩을 거부하지 않지만 빈 테이블로 만들어서도 안 되는 카탈로그 테이블.
///
/// - `transit_feed_info`: 빈 테이블을 만들면 시간표 쿼리가 붙이는 유효기간 필터가
///   어떤 기준일에도 참이 될 수 없어 시간표가 전부 사라지므로 구제 대상이 될 수 없다.
///   결측 시 필터를 생략하는 쿼리 가드 대칭화는 [hasTransitFeedValidityWindow]로 지원한다.
/// - `station_contacts`, `transfer_guide_sources`, `transfer_guide_steps`:
///   v19 원천 테이블로, 앱은 `_hasTable(...)` 가드로 없을 때 빈 목록을 반환한다.
///   구번들/구팩에서 결측이어도 차단하거나 빈 테이블을 덮어쓰지 않는다.
const absenceTolerantCatalogTableNames = <String>{
  'transit_feed_info',
  'station_contacts',
  'transfer_guide_sources',
  'transfer_guide_steps',
};

/// 수도권 통합요금 기본거리(10km) 초과분 요금 단계(#1911).
///
/// 10~50km 구간은 5km당 100원씩 8회, 50km 초과 구간은 8km당 100원씩
/// 반복 부과된다(마지막 단계만 반복).
/// `seedBaselineIfEmpty()`와 `_backfillBaselineFareRules()` 양쪽에서
/// 값이 어긋나지 않도록 이 상수 하나만 사용한다.
const capitalIntegratedAdditionalStepsJson =
    '[{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":5000,"cardFare":100,"cashFare":100},'
    '{"distanceMeters":8000,"cardFare":100,"cashFare":100}]';

@DriftDatabase(
  tables: [
    CatalogMetadata,
    Operators,
    Lines,
    Stations,
    StationAliases,
    StationLines,
    ServiceCalendars,
    ServiceCalendarDates,
    TransitRoutes,
    TransitTrips,
    TransitStopTimes,
    TransitFrequencies,
    FareZones,
    FareRules,
    FareDiscounts,
    StationFareZones,
    OfficialOdFareQuotes,
    RouteServiceArtifactEvidence,
    RealtimeProviderLineMappings,
    RealtimeProviderStationMappings,
    NetworkEdges,
    StationExits,
    Facilities,
    StationFacilityEvidence,
    FacilityStatusSnapshots,
    StationAccessibilitySummaries,
    InternalRouteNodes,
    InternalRouteEdges,
    StationPathwayNodes,
    StationPathwayEdges,
    TransferRules,
    DataQualityRecords,
    StationCarDoorHints,
  ],
)
/// The catalog database is replaceable installed-pack state.
///
/// Data pack updates may swap station, route, facility, and quality records,
/// but must not store user-owned favorites, receipts, drafts, or preferences.
class CatalogDatabase extends _$CatalogDatabase {
  CatalogDatabase(super.executor);

  Set<String> _routeNetworkEdgeColumnNames = const {};
  Set<String> _routeFacilityColumnNames = const {};
  Future<String?>? _transitFeedEndDate;
  bool _didRunSchemaMigration = false;

  Set<String> get routeNetworkEdgeColumnNames => _routeNetworkEdgeColumnNames;
  Set<String> get routeFacilityColumnNames => _routeFacilityColumnNames;

  /// 이 세션이 연 파일에 drift 스키마 DDL을 실행했는지 여부.
  ///
  /// 팩 `user_version`이 앱보다 낮으면 여는 것만으로 파일 내용이 바뀐다. 열기 경로가
  /// 이 신호로 무결성 기준선 갱신 여부를 판정한다.
  bool get didRunSchemaMigration => _didRunSchemaMigration;

  factory CatalogDatabase.file(File file) {
    return CatalogDatabase(
      NativeDatabase.createInBackground(
        file,
        setup: (database) {
          database.execute('PRAGMA busy_timeout = 5000;');
          database.execute('PRAGMA temp_store = MEMORY;');
          database.execute('PRAGMA mmap_size = 67108864;');
          database.execute('PRAGMA cache_size = -8192;');
        },
      ),
    );
  }

  factory CatalogDatabase.memory() {
    return CatalogDatabase(NativeDatabase.memory());
  }

  @override
  int get schemaVersion => catalogDatabaseSchemaVersion;

  @override
  MigrationStrategy get migration {
    return MigrationStrategy(
      onCreate: (migrator) async {
        _didRunSchemaMigration = true;
        await migrator.createAll();
        await _createRouteMapPositionsTable();
        await _createRouteMapLineTracksTable();
        await _createIndexes();
      },
      onUpgrade: (migrator, from, to) async {
        _didRunSchemaMigration = true;
        if (from < 2) {
          await migrator.createTable(realtimeProviderLineMappings);
          await migrator.createTable(realtimeProviderStationMappings);
          await _createRealtimeProviderIndexes();
        }
        if (from < 3) {
          await _createRouteMapPositionsTable();
        }
        if (from < 4) {
          await _addRouteMapPathColumns();
        }
        if (from < 5) {
          await _addRouteMapLabelPolygonColumn();
        }
        if (from < 6) {
          await _addRelease100ProvenanceColumns();
        }
        if (from < 7) {
          await _addSourceEvidenceProvenanceColumns();
        }
        if (from < 8) {
          await migrator.createTable(stationFacilityEvidence);
        }
        if (from < 9) {
          await migrator.createTable(serviceCalendars);
          await migrator.createTable(serviceCalendarDates);
          await migrator.createTable(transitRoutes);
          await migrator.createTable(transitTrips);
          await migrator.createTable(transitStopTimes);
          await migrator.createTable(transitFrequencies);
          await _createTransitScheduleIndexes();
        }
        if (from < 10) {
          await migrator.createTable(stationPathwayNodes);
          await migrator.createTable(stationPathwayEdges);
          await migrator.createTable(transferRules);
          await _createStationPathwayIndexes();
        }
        if (from < 11) {
          await migrator.createTable(facilityStatusSnapshots);
          await _createFacilityStatusSnapshotIndexes();
        }
        if (from < 12) {
          await _createRouteMapLineTracksTable();
        }
        if (from < 13) {
          await _addStationNameSubColumn();
        }
        if (from < 14) {
          await migrator.createTable(fareZones);
          await migrator.createTable(fareRules);
          await migrator.createTable(fareDiscounts);
          await migrator.createTable(stationFareZones);
        }
        if (from < 15) {
          await _addStationExitMapColumns();
        }
        if (from < 16) {
          await migrator.createTable(stationCarDoorHints);
          await _createStationCarDoorHintIndexes();
        }
        if (from < 17) {
          await migrator.createTable(officialOdFareQuotes);
        }
        if (from < 18) {
          await _addColumnIfTableExists(
            'transit_trips',
            'service_class',
            "TEXT NOT NULL DEFAULT 'SUBWAY'",
          );
          await _addColumnIfTableExists(
            'network_edges',
            'service_class',
            "TEXT NOT NULL DEFAULT 'SUBWAY'",
          );
          await migrator.createTable(routeServiceArtifactEvidence);
        }
        if (from < 19) {
          await _addColumnIfTableExists(
            'station_lines',
            'platform_info',
            "TEXT NOT NULL DEFAULT ''",
          );
          await _addColumnIfTableExists('transit_trips', 'train_no', 'TEXT');
          await _createIndexIfTableExists(
            'station_exits',
            'CREATE INDEX IF NOT EXISTS idx_station_exits_station '
                'ON station_exits(station_id)',
          );
          await _createIndexIfTableExists(
            'data_quality_records',
            'CREATE INDEX IF NOT EXISTS idx_data_quality_records_target '
                'ON data_quality_records(target_id, target_type)',
          );
          await _createIndexIfTableExists(
            'station_aliases',
            'CREATE INDEX IF NOT EXISTS idx_station_aliases_alias '
                'ON station_aliases(alias)',
          );
          await _createIndexIfTableExists(
            'service_calendar_dates',
            'CREATE INDEX IF NOT EXISTS idx_service_calendar_dates_date '
                'ON service_calendar_dates(date)',
          );
        }
        if (from < 20) {
          await _addColumnIfTableExists(
            'lines',
            'name_ja',
            "TEXT NOT NULL DEFAULT ''",
          );
          await _addColumnIfTableExists(
            'lines',
            'name_zh_hans',
            "TEXT NOT NULL DEFAULT ''",
          );
        }
      },
      beforeOpen: (_) async {
        await customStatement('PRAGMA foreign_keys = ON');
        await refreshRouteSchemaCapabilities();
      },
    );
  }

  Future<void> refreshRouteSchemaCapabilities() async {
    _routeNetworkEdgeColumnNames = await _tableColumnNames('network_edges');
    _routeFacilityColumnNames = await _tableColumnNames('facilities');
  }

  /// 이 카탈로그에서 읽을 수 있는 피드 종료일(`YYYYMMDD`)을 반환한다.
  ///
  /// `transit_feed_info`는 데이터팩만 제공하는 테이블이라 앱 drift 선언에 없다.
  /// 테이블이 없거나, `feed_end_date` 열이 없거나, `YYYYMMDD` 형식 행이 하나도
  /// 없으면(행 0·`NULL`·형식 불일치 포함) "피드 정보 없음"으로 보고 `null`을
  /// 돌려준다. 형식을 통과하지 못한 값은 유효기간 비교에 쓰면 어떤 기준일에도
  /// 참이 될 수 없어, 값이 있다고 보면 결과가 통째로 사라진다.
  ///
  /// 여러 행이 있으면 가장 늦은 종료일을 고른다. 팩 스키마는 단일 행을 강제하지만
  /// 이 함수의 전제는 "앱이 만들지 않은 카탈로그"이므로 판정을 결정적으로 둔다.
  ///
  /// 결과는 이 인스턴스에 캐시한다. 카탈로그 교체는 새 `CatalogDatabase`를 열므로
  /// (`CatalogDatabaseOpener`) 캐시는 설치된 팩 단위로 무효화된다. 조회가 실패하면
  /// 캐시를 비워 다음 호출이 다시 시도한다 — 일시적 SQLite 오류 하나가 인스턴스
  /// 수명 내내 고정되지 않게 한다.
  Future<String?> transitFeedEndDate() async {
    final cached = _transitFeedEndDate;
    if (cached != null) {
      return cached;
    }
    final pending = _readTransitFeedEndDate();
    _transitFeedEndDate = pending;
    try {
      return await pending;
    } on Object {
      _transitFeedEndDate = null;
      rethrow;
    }
  }

  /// 피드 유효기간 필터를 걸 수 있는지 여부를 반환한다.
  ///
  /// `transitFeedEndDate()`가 `null`이면 호출자는 유효기간 필터를 조립하지 않는다.
  Future<bool> hasTransitFeedValidityWindow() async {
    return await transitFeedEndDate() != null;
  }

  Future<String?> _readTransitFeedEndDate() async {
    final columnNames = await _tableColumnNames('transit_feed_info');
    if (!columnNames.contains('feed_end_date')) {
      return null;
    }
    final row = await customSelect('''
      SELECT feed_end_date
      FROM transit_feed_info
      WHERE feed_end_date GLOB '$transitFeedEndDateGlob'
      ORDER BY feed_end_date DESC
      LIMIT 1
      ''').getSingleOrNull();
    return row?.read<String>('feed_end_date');
  }

  Future<Set<String>> _tableColumnNames(String tableName) async {
    final rows = await customSelect('PRAGMA table_info($tableName)').get();
    return Set.unmodifiable({for (final row in rows) row.read<String>('name')});
  }

  /// 앱이 팩에 있기를 요구하는 카탈로그 테이블 전체.
  ///
  /// drift 선언만으로는 raw SQL로 읽는 테이블이 빠지므로 [rawSqlCatalogTableNames]를 합친다.
  Set<String> get requiredCatalogTableNames => {
    for (final table in allTables) table.actualTableName,
    ...rawSqlCatalogTableNames,
  };

  /// 팩에 없는 필수 카탈로그 테이블을 구제/허용/거부로 분류한다.
  Future<CatalogSchemaRescuePlan> planCatalogSchemaRescue() =>
      _planCatalogSchemaRescue();

  /// 구제 가능한 결측 테이블을 빈 테이블로 만든다.
  Future<CatalogSchemaRescuePlan> rescueMissingCatalogTables() =>
      _rescueMissingCatalogTables();

  Migrator _newMigrator() => createMigrator();

  Future<void> seedBaselineIfEmpty() => _seedBaselineIfEmpty();

  Future<void> _createIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_stations_normalized_name '
      'ON stations(normalized_name)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_aliases_alias '
      'ON station_aliases(alias)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_lines_line_sequence '
      'ON station_lines(line_id, line_sequence)',
    );
    await _createTransitScheduleIndexes();
    await _createRealtimeProviderIndexes();
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_network_edges_from_node '
      'ON network_edges(from_node_id)',
    );
    await _createRouteMapPositionIndexes();
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_facilities_station '
      'ON facilities(station_id)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_exits_station '
      'ON station_exits(station_id)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_data_quality_records_target '
      'ON data_quality_records(target_id, target_type)',
    );
    await _createFacilityStatusSnapshotIndexes();
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_internal_route_edges_from '
      'ON internal_route_edges(from_node_id)',
    );
    await _createStationPathwayIndexes();
    await _createStationCarDoorHintIndexes();
  }

  Future<void> _createRouteMapPositionIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_route_map_positions_region_line '
      'ON route_map_positions(region, line_id)',
    );
  }

  Future<void> _createStationCarDoorHintIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_car_door_hints_station '
      'ON station_car_door_hints(station_id, line_id)',
    );
  }

  Future<void> _createRealtimeProviderIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_realtime_provider_stations_internal '
      'ON realtime_provider_station_mappings(station_id, line_id)',
    );
  }

  Future<void> _createTransitScheduleIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_service_calendar_dates_date '
      'ON service_calendar_dates(date)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_transit_stop_times_station_line_departure '
      'ON transit_stop_times(station_id, line_id, departure_seconds)',
    );
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_transit_trips_route_service_pattern '
      'ON transit_trips(route_id, service_id, service_pattern)',
    );
  }

  Future<void> _createStationPathwayIndexes() async {
    await _createStationPathwayNodeIndexes();
    await _createStationPathwayEdgeIndexes();
    await _createTransferRuleIndexes();
  }

  Future<void> _createStationPathwayNodeIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_pathway_nodes_station '
      'ON station_pathway_nodes(station_id, line_id, node_type)',
    );
  }

  Future<void> _createStationPathwayEdgeIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_station_pathway_edges_from '
      'ON station_pathway_edges(from_node_id)',
    );
  }

  Future<void> _createTransferRuleIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_transfer_rules_from_line '
      'ON transfer_rules(from_station_id, from_line_id)',
    );
  }

  Future<void> _createRouteMapPositionsTable() async {
    await customStatement('''
      CREATE TABLE IF NOT EXISTS route_map_positions (
        station_id TEXT NOT NULL,
        line_id TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT '',
        x INTEGER NOT NULL CHECK (x >= 0),
        y INTEGER NOT NULL CHECK (y >= 0),
        label_dx INTEGER NOT NULL DEFAULT 0,
        label_dy INTEGER NOT NULL DEFAULT 0,
        label_polygon TEXT NOT NULL DEFAULT '',
        up_path TEXT NOT NULL DEFAULT '',
        down_path TEXT NOT NULL DEFAULT '',
        source_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        license TEXT NOT NULL,
        license_status TEXT NOT NULL,
        commercial_use_allowed INTEGER NOT NULL DEFAULT 0 CHECK (commercial_use_allowed IN (0, 1)),
        attribution_required INTEGER NOT NULL DEFAULT 1 CHECK (attribution_required IN (0, 1)),
        reviewed_at INTEGER,
        updated_at INTEGER,
        PRIMARY KEY (station_id, line_id, region),
        FOREIGN KEY (station_id, line_id)
          REFERENCES station_lines(station_id, line_id)
      )
      ''');
  }

  /// 노선별 실제 track polyline(#1638). apply-route-map-line-tracks 스키마와 동일.
  /// 구팩(테이블 없음)에서도 열리도록 IF NOT EXISTS로 만든다.
  Future<void> _createRouteMapLineTracksTable() async {
    await customStatement('''
      CREATE TABLE IF NOT EXISTS route_map_line_tracks (
        region TEXT NOT NULL,
        line_id TEXT NOT NULL,
        track_index INTEGER NOT NULL,
        path TEXT NOT NULL,
        svg_color TEXT NOT NULL DEFAULT '',
        source_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        license TEXT NOT NULL,
        license_status TEXT NOT NULL,
        commercial_use_allowed INTEGER NOT NULL DEFAULT 0 CHECK (commercial_use_allowed IN (0, 1)),
        attribution_required INTEGER NOT NULL DEFAULT 1 CHECK (attribution_required IN (0, 1)),
        updated_at INTEGER,
        PRIMARY KEY (region, line_id, track_index),
        FOREIGN KEY (line_id) REFERENCES lines(id)
      )
      ''');
  }

  Future<void> _createFacilityStatusSnapshotIndexes() async {
    await customStatement(
      'CREATE INDEX IF NOT EXISTS idx_facility_status_snapshots_facility '
      'ON facility_status_snapshots(facility_id, expires_at, observed_at)',
    );
  }

  Future<void> _addRouteMapPathColumns() async {
    await _addRouteMapLabelPolygonColumn();
    await _addColumnIfMissing(
      'route_map_positions',
      'up_path',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'route_map_positions',
      'down_path',
      "TEXT NOT NULL DEFAULT ''",
    );
  }

  Future<void> _addRouteMapLabelPolygonColumn() async {
    await _addColumnIfMissing(
      'route_map_positions',
      'label_polygon',
      "TEXT NOT NULL DEFAULT ''",
    );
  }

  // 부역명 필드(#1789 P0.2). 구팩(name_sub 없음)에서도 열리도록 idempotent.
  Future<void> _addStationNameSubColumn() async {
    await _addColumnIfMissing(
      'stations',
      'name_sub',
      "TEXT NOT NULL DEFAULT ''",
    );
  }

  Future<void> _addStationExitMapColumns() async {
    await _addColumnIfMissing('station_exits', 'latitude', 'REAL');
    await _addColumnIfMissing('station_exits', 'longitude', 'REAL');
    await _addColumnIfMissing(
      'station_exits',
      'has_elevator_connection',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await _addColumnIfMissing(
      'station_exits',
      'source_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'station_exits',
      'source_snapshot_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'station_exits',
      'data_source_type',
      "TEXT NOT NULL DEFAULT 'OFFICIAL_FILE'",
    );
    await _addColumnIfMissing('station_exits', 'last_verified_at', 'INTEGER');
  }

  Future<void> _addRelease100ProvenanceColumns() async {
    await _addColumnIfMissing(
      'network_edges',
      'source_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'network_edges',
      'provenance_kind',
      "TEXT NOT NULL DEFAULT 'UNKNOWN'",
    );
    await _addColumnIfMissing(
      'network_edges',
      'verification_status',
      "TEXT NOT NULL DEFAULT 'UNKNOWN'",
    );
    await _addColumnIfMissing(
      'network_edges',
      'evidence_hash',
      "TEXT NOT NULL DEFAULT ''",
    );

    await _addColumnIfMissing(
      'facilities',
      'source_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'provider_facility_ref',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'provenance_kind',
      "TEXT NOT NULL DEFAULT 'UNKNOWN'",
    );
    await _addColumnIfMissing(
      'facilities',
      'verified_at',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await _addColumnIfMissing(
      'facilities',
      'retrieved_at',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await _addColumnIfMissing(
      'facilities',
      'evidence_hash',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'status_meaning',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'operational_status',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'installation_status',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'confidence',
      'INTEGER NOT NULL DEFAULT 0',
    );

    await _addColumnIfMissing(
      'internal_route_edges',
      'source_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'internal_route_edges',
      'provenance_kind',
      "TEXT NOT NULL DEFAULT 'UNKNOWN'",
    );
    await _addColumnIfMissing(
      'internal_route_edges',
      'verification_status',
      "TEXT NOT NULL DEFAULT 'UNKNOWN'",
    );
    await _addColumnIfMissing('internal_route_edges', 'facility_id', 'TEXT');
    await _addColumnIfMissing(
      'internal_route_edges',
      'last_verified_at',
      'INTEGER NOT NULL DEFAULT 0',
    );
    await _addColumnIfMissing(
      'internal_route_edges',
      'evidence_hash',
      "TEXT NOT NULL DEFAULT ''",
    );
  }

  Future<void> _addSourceEvidenceProvenanceColumns() async {
    await _addColumnIfMissing(
      'network_edges',
      'source_snapshot_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'network_edges',
      'provider_record_hash',
      "TEXT NOT NULL DEFAULT ''",
    );

    await _addColumnIfMissing(
      'facilities',
      'source_snapshot_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'facilities',
      'provider_record_hash',
      "TEXT NOT NULL DEFAULT ''",
    );

    await _addColumnIfMissing(
      'internal_route_edges',
      'source_snapshot_id',
      "TEXT NOT NULL DEFAULT ''",
    );
    await _addColumnIfMissing(
      'internal_route_edges',
      'provider_record_hash',
      "TEXT NOT NULL DEFAULT ''",
    );
  }

  Future<void> _addColumnIfMissing(
    String tableName,
    String columnName,
    String definition,
  ) async {
    final existing = await customSelect('PRAGMA table_info($tableName)').get();
    if (existing.any((row) => row.read<String>('name') == columnName)) {
      return;
    }
    await customStatement(
      'ALTER TABLE $tableName ADD COLUMN $columnName $definition',
    );
  }

  Future<void> _addColumnIfTableExists(
    String tableName,
    String columnName,
    String definition,
  ) async {
    final table = await customSelect(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      variables: [Variable<String>(tableName)],
    ).getSingleOrNull();
    if (table == null) {
      return;
    }
    await _addColumnIfMissing(tableName, columnName, definition);
  }

  Future<void> _createIndexIfTableExists(
    String tableName,
    String statement,
  ) async {
    final table = await customSelect(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      variables: [Variable<String>(tableName)],
    ).getSingleOrNull();
    if (table == null) {
      return;
    }
    await customStatement(statement);
  }
}

String _catalogNodeId(String stationId, String lineId) => '$stationId:$lineId';
