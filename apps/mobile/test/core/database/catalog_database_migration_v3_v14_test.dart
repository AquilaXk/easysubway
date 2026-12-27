import 'dart:io';

import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart' as sqlite;

/// Creates a realistic legacy catalog database at [version] (3..19) with
/// representative rows so upgrading through every step to
/// [catalogDatabaseSchemaVersion] (20) can be validated end-to-end.
void _seedLegacyCatalogAtVersion(File file, int version) {
  assert(version >= 3 && version <= 19);
  final db = sqlite.sqlite3.open(file.path);
  try {
    db.execute('''
      CREATE TABLE catalog_metadata (
        key TEXT NOT NULL PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER
      )
    ''');
    db.execute(
      "INSERT INTO catalog_metadata(key, value) VALUES ('schemaVersion', '$version')",
    );
    db.execute('''
      CREATE TABLE operators (
        id TEXT NOT NULL PRIMARY KEY,
        name_ko TEXT NOT NULL,
        name_en TEXT NOT NULL DEFAULT ''
      )
    ''');
    db.execute(
      "INSERT INTO operators(id, name_ko) VALUES ('op-seoul', '서울교통공사')",
    );
    db.execute('''
      CREATE TABLE lines (
        id TEXT NOT NULL PRIMARY KEY,
        operator_id TEXT NOT NULL,
        name_ko TEXT NOT NULL,
        name_en TEXT NOT NULL DEFAULT '',
        color_hex TEXT NOT NULL DEFAULT '#00A84D',
        line_type TEXT NOT NULL DEFAULT 'SUBWAY'
      )
    ''');
    db.execute(
      "INSERT INTO lines(id, operator_id, name_ko) VALUES ('seoul-2', 'op-seoul', '2호선')",
    );
    db.execute('''
      CREATE TABLE stations (
        id TEXT NOT NULL PRIMARY KEY,
        name_ko TEXT NOT NULL,
        name_en TEXT NOT NULL DEFAULT '',
        normalized_name TEXT NOT NULL,
        latitude REAL,
        longitude REAL
        ${version >= 13 ? ", name_sub TEXT NOT NULL DEFAULT ''" : ''}
      )
    ''');
    db.execute(
      "INSERT INTO stations(id, name_ko, normalized_name) VALUES ('station-sadang', '사당', '사당')",
    );
    db.execute('''
      CREATE TABLE station_aliases (
        station_id TEXT NOT NULL,
        alias TEXT NOT NULL,
        normalized_alias TEXT NOT NULL
      )
    ''');
    db.execute('''
      CREATE TABLE station_lines (
        station_id TEXT NOT NULL,
        line_id TEXT NOT NULL,
        station_code TEXT NOT NULL DEFAULT '',
        line_sequence INTEGER NOT NULL
        ${version >= 19 ? ", platform_info TEXT NOT NULL DEFAULT ''" : ''}
        , PRIMARY KEY (station_id, line_id)
      )
    ''');
    db.execute(
      "INSERT INTO station_lines(station_id, line_id, station_code, line_sequence) "
      "VALUES ('station-sadang', 'seoul-2', '226', 1)",
    );
    db.execute('''
      CREATE TABLE station_exits (
        id TEXT NOT NULL PRIMARY KEY,
        station_id TEXT NOT NULL,
        exit_number TEXT NOT NULL DEFAULT '1',
        landmark_summary TEXT NOT NULL DEFAULT ''
        ${version >= 15 ? ", latitude REAL, longitude REAL, has_elevator_connection INTEGER NOT NULL DEFAULT 0, source_id TEXT NOT NULL DEFAULT '', source_snapshot_id TEXT NOT NULL DEFAULT '', data_source_type TEXT NOT NULL DEFAULT 'OFFICIAL_FILE', last_verified_at INTEGER" : ''}
      )
    ''');
    db.execute(
      "INSERT INTO station_exits(id, station_id, exit_number) VALUES ('exit-sadang-1', 'station-sadang', '1')",
    );
    db.execute('''
      CREATE TABLE data_quality_records (
        id TEXT NOT NULL PRIMARY KEY,
        target_id TEXT NOT NULL,
        target_type TEXT NOT NULL
      )
    ''');
    db.execute('''
      CREATE TABLE network_edges (
        id TEXT NOT NULL PRIMARY KEY,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL,
        edge_type TEXT NOT NULL DEFAULT 'RIDE'
        ${version >= 6 ? ", source_id TEXT NOT NULL DEFAULT '', provenance_kind TEXT NOT NULL DEFAULT 'UNKNOWN', verification_status TEXT NOT NULL DEFAULT 'UNKNOWN', evidence_hash TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 7 ? ", source_snapshot_id TEXT NOT NULL DEFAULT '', provider_record_hash TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 18 ? ", service_class TEXT NOT NULL DEFAULT 'SUBWAY'" : ''}
      )
    ''');
    db.execute(
      "INSERT INTO network_edges(id, from_node_id, to_node_id) VALUES ('edge-1', 'n1', 'n2')",
    );
    db.execute('''
      CREATE TABLE facilities (
        id TEXT NOT NULL PRIMARY KEY,
        station_id TEXT NOT NULL,
        type TEXT NOT NULL DEFAULT 'ELEVATOR',
        name TEXT NOT NULL DEFAULT '1번 출구 엘리베이터'
        ${version >= 6 ? ", source_id TEXT NOT NULL DEFAULT '', provider_facility_ref TEXT NOT NULL DEFAULT '', provenance_kind TEXT NOT NULL DEFAULT 'UNKNOWN', verified_at INTEGER NOT NULL DEFAULT 0, retrieved_at INTEGER NOT NULL DEFAULT 0, evidence_hash TEXT NOT NULL DEFAULT '', status_meaning TEXT NOT NULL DEFAULT '', operational_status TEXT NOT NULL DEFAULT '', installation_status TEXT NOT NULL DEFAULT '', confidence INTEGER NOT NULL DEFAULT 0" : ''}
        ${version >= 7 ? ", source_snapshot_id TEXT NOT NULL DEFAULT '', provider_record_hash TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 18 ? ", service_class TEXT NOT NULL DEFAULT 'SUBWAY'" : ''}
      )
    ''');
    db.execute(
      "INSERT INTO facilities(id, station_id) VALUES ('fac-1', 'station-sadang')",
    );
    db.execute('''
      CREATE TABLE internal_route_edges (
        id TEXT NOT NULL PRIMARY KEY,
        from_node_id TEXT NOT NULL,
        to_node_id TEXT NOT NULL
        ${version >= 6 ? ", source_id TEXT NOT NULL DEFAULT '', provenance_kind TEXT NOT NULL DEFAULT 'UNKNOWN', verification_status TEXT NOT NULL DEFAULT 'UNKNOWN', facility_id TEXT, last_verified_at INTEGER NOT NULL DEFAULT 0, evidence_hash TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 7 ? ", source_snapshot_id TEXT NOT NULL DEFAULT '', provider_record_hash TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 18 ? ", service_class TEXT NOT NULL DEFAULT 'SUBWAY'" : ''}
      )
    ''');
    db.execute(
      "INSERT INTO internal_route_edges(id, from_node_id, to_node_id) VALUES ('ire-1', 'in1', 'in2')",
    );
    db.execute('''
      CREATE TABLE route_map_positions (
        station_id TEXT NOT NULL,
        line_id TEXT NOT NULL,
        region TEXT NOT NULL DEFAULT '',
        x INTEGER NOT NULL,
        y INTEGER NOT NULL,
        label_dx INTEGER NOT NULL DEFAULT 0,
        label_dy INTEGER NOT NULL DEFAULT 0,
        source_id TEXT NOT NULL DEFAULT 'src',
        source_name TEXT NOT NULL DEFAULT 'src',
        source_url TEXT NOT NULL DEFAULT 'https://example.invalid',
        license TEXT NOT NULL DEFAULT 'CC-BY',
        license_status TEXT NOT NULL DEFAULT 'OK',
        commercial_use_allowed INTEGER NOT NULL DEFAULT 1,
        attribution_required INTEGER NOT NULL DEFAULT 1
        ${version >= 4 ? ", up_path TEXT NOT NULL DEFAULT '', down_path TEXT NOT NULL DEFAULT ''" : ''}
        ${version >= 5 ? ", label_polygon TEXT NOT NULL DEFAULT ''" : ''}
        , PRIMARY KEY (station_id, line_id, region)
      )
    ''');
    db.execute(
      "INSERT INTO route_map_positions(station_id, line_id, region, x, y) "
      "VALUES ('station-sadang', 'seoul-2', 'seoul', 100, 200)",
    );

    if (version >= 8) {
      db.execute(
        'CREATE TABLE station_facility_evidence (id TEXT NOT NULL PRIMARY KEY)',
      );
    }
    if (version >= 9) {
      db.execute(
        'CREATE TABLE service_calendars (service_id TEXT NOT NULL PRIMARY KEY)',
      );
      db.execute(
        'CREATE TABLE service_calendar_dates (service_id TEXT NOT NULL, date TEXT NOT NULL, exception_type INTEGER NOT NULL)',
      );
      db.execute('CREATE TABLE transit_routes (id TEXT NOT NULL PRIMARY KEY)');
      db.execute(
        'CREATE TABLE transit_trips (id TEXT NOT NULL PRIMARY KEY'
        "${version >= 18 ? ", service_class TEXT NOT NULL DEFAULT 'SUBWAY'" : ''}"
        "${version >= 19 ? ', train_no TEXT' : ''})",
      );
      db.execute(
        'CREATE TABLE transit_stop_times (trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, station_id TEXT NOT NULL, line_id TEXT NOT NULL, departure_seconds INTEGER NOT NULL)',
      );
      db.execute(
        'CREATE TABLE transit_frequencies (trip_id TEXT NOT NULL PRIMARY KEY)',
      );
    }
    if (version >= 10) {
      db.execute(
        'CREATE TABLE station_pathway_nodes (id TEXT NOT NULL PRIMARY KEY, station_id TEXT NOT NULL, line_id TEXT NOT NULL, node_type TEXT NOT NULL)',
      );
      db.execute(
        'CREATE TABLE station_pathway_edges (id TEXT NOT NULL PRIMARY KEY, from_node_id TEXT NOT NULL)',
      );
      db.execute(
        'CREATE TABLE transfer_rules (id TEXT NOT NULL PRIMARY KEY, from_station_id TEXT NOT NULL, from_line_id TEXT NOT NULL)',
      );
    }
    if (version >= 11) {
      db.execute(
        'CREATE TABLE facility_status_snapshots (id TEXT NOT NULL PRIMARY KEY, facility_id TEXT NOT NULL, expires_at INTEGER, observed_at INTEGER)',
      );
    }
    if (version >= 12) {
      db.execute('''
        CREATE TABLE route_map_line_tracks (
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
          commercial_use_allowed INTEGER NOT NULL DEFAULT 0,
          attribution_required INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER,
          PRIMARY KEY (region, line_id, track_index)
        )
      ''');
    }
    if (version >= 14) {
      db.execute('CREATE TABLE fare_zones (id TEXT NOT NULL PRIMARY KEY)');
      db.execute('CREATE TABLE fare_rules (id TEXT NOT NULL PRIMARY KEY)');
      db.execute('CREATE TABLE fare_discounts (id TEXT NOT NULL PRIMARY KEY)');
      db.execute(
        'CREATE TABLE station_fare_zones (station_id TEXT NOT NULL PRIMARY KEY)',
      );
    }
    if (version >= 16) {
      db.execute(
        'CREATE TABLE station_car_door_hints (id TEXT NOT NULL PRIMARY KEY, station_id TEXT NOT NULL, line_id TEXT NOT NULL)',
      );
    }
    if (version >= 17) {
      db.execute(
        'CREATE TABLE official_od_fare_quotes (origin_station_id TEXT NOT NULL, destination_station_id TEXT NOT NULL, PRIMARY KEY (origin_station_id, destination_station_id))',
      );
    }
    if (version >= 18) {
      db.execute(
        'CREATE TABLE route_service_artifact_evidence (service_class TEXT NOT NULL PRIMARY KEY)',
      );
    }
    db.execute('PRAGMA user_version = $version');
  } finally {
    db.close();
  }
}

void main() {
  group('CatalogDatabase intermediate schema upgrades v3..v19 -> v20', () {
    for (var fromVersion = 3; fromVersion <= 19; fromVersion++) {
      test(
        'schema v$fromVersion을 v$catalogDatabaseSchemaVersion로 데이터 손실 없이 업그레이드한다',
        () async {
          final dir = await Directory.systemTemp.createTemp(
            'easysubway-catalog-v$fromVersion-',
          );
          addTearDown(() => dir.delete(recursive: true));
          final file = File(p.join(dir.path, 'catalog.sqlite'));
          _seedLegacyCatalogAtVersion(file, fromVersion);

          final database = CatalogDatabase.file(file);
          addTearDown(database.close);

          // 첫 쿼리로 Drift 마이그레이션을 실행한다.
          final userVersionRow = await database
              .customSelect('PRAGMA user_version')
              .getSingle();
          expect(
            userVersionRow.read<int>('user_version'),
            catalogDatabaseSchemaVersion,
          );
          expect(database.didRunSchemaMigration, isTrue);

          // 기존 레코드가 보존되었는지 확인한다.
          final station = await database
              .customSelect(
                "SELECT id, name_ko, name_sub FROM stations WHERE id = 'station-sadang'",
              )
              .getSingle();
          expect(station.read<String>('name_ko'), '사당');
          expect(station.read<String>('name_sub'), '');

          final position = await database
              .customSelect(
                "SELECT label_polygon, up_path, down_path FROM route_map_positions "
                "WHERE station_id = 'station-sadang'",
              )
              .getSingle();
          expect(position.read<String>('label_polygon'), '');
          expect(position.read<String>('up_path'), '');
          expect(position.read<String>('down_path'), '');

          final edge = await database
              .customSelect(
                "SELECT provenance_kind, source_snapshot_id, service_class "
                "FROM network_edges WHERE id = 'edge-1'",
              )
              .getSingle();
          expect(edge.read<String>('provenance_kind'), 'UNKNOWN');
          expect(edge.read<String>('source_snapshot_id'), '');
          expect(edge.read<String>('service_class'), 'SUBWAY');

          final exit = await database
              .customSelect(
                "SELECT has_elevator_connection, data_source_type FROM station_exits "
                "WHERE id = 'exit-sadang-1'",
              )
              .getSingle();
          expect(exit.read<int>('has_elevator_connection'), 0);
          expect(exit.read<String>('data_source_type'), 'OFFICIAL_FILE');

          final stationLine = await database
              .customSelect(
                "SELECT platform_info FROM station_lines WHERE station_id = 'station-sadang'",
              )
              .getSingle();
          expect(stationLine.read<String>('platform_info'), '');

          final line = await database
              .customSelect(
                "SELECT name_ko, name_ja, name_zh_hans FROM lines WHERE id = 'seoul-2'",
              )
              .getSingle();
          expect(line.read<String>('name_ko'), '2호선');
          expect(line.read<String>('name_ja'), '');
          expect(line.read<String>('name_zh_hans'), '');

          // 중간 버전에서 생성되는 모든 테이블이 존재하는지 확인한다.
          final tableRows = await database
              .customSelect(
                "SELECT name FROM sqlite_master WHERE type = 'table'",
              )
              .get();
          final tables = tableRows
              .map((row) => row.read<String>('name'))
              .toSet();
          expect(
            tables,
            containsAll({
              'station_facility_evidence',
              'service_calendars',
              'service_calendar_dates',
              'transit_routes',
              'transit_trips',
              'transit_stop_times',
              'transit_frequencies',
              'station_pathway_nodes',
              'station_pathway_edges',
              'transfer_rules',
              'facility_status_snapshots',
              'route_map_line_tracks',
              'fare_zones',
              'fare_rules',
              'fare_discounts',
              'station_fare_zones',
              'station_car_door_hints',
              'official_od_fare_quotes',
              'route_service_artifact_evidence',
            }),
          );

          final integrity = await database
              .customSelect('PRAGMA integrity_check')
              .getSingle();
          expect(integrity.data.values.first, 'ok');
        },
      );
    }
  });
}
