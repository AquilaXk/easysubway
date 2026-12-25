import 'dart:io';

import 'package:drift/drift.dart' hide isNotNull;
import 'package:drift/native.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_edge_topology.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_direction_context.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/bundled_datapack.dart';

void main() {
  test(
    '전국 943개 역에서 loadStationDirectionContexts가 getNetworkMap + networkMapAdjacentStationPair와 100% 일치한다',
    () async {
      final workDir = Directory.systemTemp.createTempSync(
        'station-direction-diff-',
      );
      addTearDown(() => workDir.deleteSync(recursive: true));
      final packFile = File('${workDir.path}/nationwide.sqlite')
        ..writeAsBytesSync(readBundledDatapackBytes());
      final database = CatalogDatabase(NativeDatabase(packFile));
      addTearDown(database.close);
      final repository = DriftStationRepository(database: database);

      final stationLineRows = await database.customSelect('''
        SELECT sl.station_id, sl.line_id, rmp.region
        FROM station_lines sl
        JOIN route_map_positions rmp
          ON rmp.station_id = sl.station_id
         AND rmp.line_id = sl.line_id
        ORDER BY sl.station_id, sl.line_id
      ''').get();

      final linesByStation = <String, List<String>>{};
      final regionByStation = <String, String>{};
      for (final row in stationLineRows) {
        final stationId = row.read<String>('station_id');
        final lineId = row.read<String>('line_id');
        final region = row.read<String>('region');
        (linesByStation[stationId] ??= <String>[]).add(lineId);
        regionByStation[stationId] = region;
      }
      expect(linesByStation.length, greaterThanOrEqualTo(900));

      final mapsByRegion = <String, NetworkMapData>{};
      for (final region in regionByStation.values.toSet()) {
        mapsByRegion[region] = await repository.getNetworkMap(region: region);
      }

      for (final entry in linesByStation.entries) {
        final stationId = entry.key;
        final lineIds = entry.value;
        final mapData = mapsByRegion[regionByStation[stationId]!]!;
        final actual = await repository.loadStationDirectionContexts(
          stationId: stationId,
          lineIds: lineIds,
        );

        final expected = <String, StationDirectionContext>{};
        for (final lineId in lineIds) {
          final pair = networkMapAdjacentStationPair(
            stations: mapData.stations,
            edges: mapData.edges,
            stationId: stationId,
            lineId: lineId,
          );
          final ctx = StationDirectionContext(
            previousStation: pair.leftName,
            previousStationEn: pair.leftNameEn ?? '',
            previousStationJa: pair.leftNameJa ?? '',
            previousStationZhHans: pair.leftNameZhHans ?? '',
            previousStationZhHant: pair.leftNameZhHant ?? '',
            nextStation: pair.rightName,
            nextStationEn: pair.rightNameEn ?? '',
            nextStationJa: pair.rightNameJa ?? '',
            nextStationZhHans: pair.rightNameZhHans ?? '',
            nextStationZhHant: pair.rightNameZhHant ?? '',
            previousStationId: pair.leftStationId,
            nextStationId: pair.rightStationId,
          );
          if (!ctx.isEmpty) {
            expected[lineId] = ctx;
          }
        }

        expect(
          actual.keys.toSet(),
          expected.keys.toSet(),
          reason: 'Line keys mismatch for $stationId',
        );
        for (final lineId in expected.keys) {
          final a = actual[lineId]!;
          final e = expected[lineId]!;
          expect(
            (
              a.previousStation,
              a.previousStationEn,
              a.previousStationJa,
              a.previousStationZhHans,
              a.previousStationZhHant,
              a.previousStationId,
              a.nextStation,
              a.nextStationEn,
              a.nextStationJa,
              a.nextStationZhHans,
              a.nextStationZhHant,
              a.nextStationId,
            ),
            (
              e.previousStation,
              e.previousStationEn,
              e.previousStationJa,
              e.previousStationZhHans,
              e.previousStationZhHant,
              e.previousStationId,
              e.nextStation,
              e.nextStationEn,
              e.nextStationJa,
              e.nextStationZhHans,
              e.nextStationZhHant,
              e.nextStationId,
            ),
            reason: 'Direction mismatch for $stationId on $lineId',
          );
        }
      }
    },
  );

  test(
    'StationDetailController는 DriftStationRepository 경로에서 노선도 전체를 읽지 않고 seoul-2 역순도 유지한다',
    () async {
      final recorder = _SqlRecorder();
      final database = CatalogDatabase(
        NativeDatabase.memory().interceptWith(recorder),
      );
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();
      await database.customStatement('''
        INSERT INTO stations
          (id, name_ko, name_en, name_sub, normalized_name, region, data_quality_level, data_source_type)
        VALUES
          ('station-bangbae', '방배', 'Bangbae', '', '방배', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
          ('station-nakseongdae', '낙성대', 'Nakseongdae', '', '낙성대', '수도권', 'LEVEL_1', 'OFFICIAL_FILE')
      ''');
      await database.customStatement('''
        INSERT INTO station_lines (station_id, line_id, station_code, line_sequence)
        VALUES
          ('station-bangbae', 'seoul-2', '225', 1),
          ('station-nakseongdae', 'seoul-2', '227', 3)
      ''');
      await database.customStatement('''
        UPDATE station_lines SET line_sequence = 2
        WHERE station_id = 'station-sadang' AND line_id = 'seoul-2'
      ''');
      await database.customStatement('''
        INSERT INTO network_edges
          (id, from_node_id, to_node_id, edge_type, service_class, service_pattern,
           accessibility_status, reliability_score)
        VALUES
          ('e-1', 'station-bangbae:seoul-2', 'station-sadang:seoul-2', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('e-2', 'station-sadang:seoul-2', 'station-nakseongdae:seoul-2', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('e-4', 'station-sangnoksu:seoul-4', 'station-sadang:seoul-4', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100)
      ''');

      final repository = DriftStationRepository(database: database);
      final controller = StationDetailController(
        repository: repository,
        networkMapRepository: repository,
        enableRealtimePolling: false,
      );
      addTearDown(controller.dispose);
      recorder.selects.clear();

      await controller.load('station-sadang');

      // seoul-2는 _reversedDirectionSequenceLineIds 대상이라 좌우가 반전되어야 한다.
      final seoul2 = controller.state.realtimeDirectionContexts['seoul-2']!;
      expect(seoul2.previousStation, '낙성대');
      expect(seoul2.previousStationId, 'station-nakseongdae');
      expect(seoul2.nextStation, '방배');
      expect(seoul2.nextStationId, 'station-bangbae');

      // seoul-4는 단방향(to_node_id) 간선도 정상 인식해야 한다(seedBaselineIfEmpty에서 상록수 sequence > 사당).
      final seoul4 = controller.state.realtimeDirectionContexts['seoul-4']!;
      expect(seoul4.nextStation, '상록수');
      expect(seoul4.nextStationId, 'station-sangnoksu');

      // 노선도 전체 테이블(route_map_positions, route_map_line_tracks)은 절대 조회하지 않는다.
      expect(
        recorder.selects.any((sql) => sql.contains('route_map_positions')),
        isFalse,
      );
      expect(
        recorder.selects.any((sql) => sql.contains('route_map_line_tracks')),
        isFalse,
      );
      expect(
        recorder.selects.where((sql) => sql.contains('FROM network_edges')),
        hasLength(1),
      );
    },
  );

  test(
    'loadStationDirectionContexts는 빈 노선·간선 없음·비정상/교차/자기루프/미등록 역 간선을 안전하게 건너뛴다',
    () async {
      final database = CatalogDatabase.memory();
      addTearDown(database.close);
      await database.seedBaselineIfEmpty();
      await database.customStatement('DELETE FROM network_edges');
      final repository = DriftStationRepository(database: database);

      expect(
        await repository.loadStationDirectionContexts(
          stationId: 'station-sadang',
          lineIds: const ['   '],
        ),
        isEmpty,
      );
      expect(
        await repository.loadStationDirectionContexts(
          stationId: 'station-sadang',
          lineIds: const ['seoul-4'],
        ),
        isEmpty,
      );

      // 비정상 노드, 교차 호선, 자기루프 간선만 있을 때 빈 맵 반환.
      await database.customStatement('''
        INSERT INTO network_edges
          (id, from_node_id, to_node_id, edge_type, service_class, service_pattern,
           accessibility_status, reliability_score)
        VALUES
          ('bad-node', 'station-sadang:seoul-4', 'malformed-node', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('cross-line', 'station-sadang:seoul-4', 'station-sangnoksu:seoul-2', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('self-loop', 'station-sadang:seoul-4', 'station-sadang:seoul-4', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100)
      ''');
      expect(
        await repository.loadStationDirectionContexts(
          stationId: 'station-sadang',
          lineIds: const ['seoul-4'],
        ),
        isEmpty,
      );

      // station_lines에 없는 역으로 향하는 간선(candidate == null) 및 기준 역 미등록(selected == null) 처리.
      await database.customStatement('''
        INSERT INTO network_edges
          (id, from_node_id, to_node_id, edge_type, service_class, service_pattern,
           accessibility_status, reliability_score)
        VALUES
          ('dangling', 'station-sadang:seoul-4', 'station-ghost:seoul-4', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100),
          ('ghost-origin', 'station-ghost-origin:seoul-4', 'station-sadang:seoul-4', 'RIDE', 'SUBWAY', 'LOCAL', 'ACCESSIBLE', 100)
      ''');
      expect(
        await repository.loadStationDirectionContexts(
          stationId: 'station-sadang',
          lineIds: const ['seoul-4'],
        ),
        isEmpty,
      );
      expect(
        await repository.loadStationDirectionContexts(
          stationId: 'station-ghost-origin',
          lineIds: const ['seoul-4'],
        ),
        isEmpty,
      );
    },
  );
}

class _SqlRecorder extends QueryInterceptor {
  final List<String> selects = <String>[];

  @override
  Future<List<Map<String, Object?>>> runSelect(
    QueryExecutor executor,
    String statement,
    List<Object?> args,
  ) {
    selects.add(statement);
    return super.runSelect(executor, statement, args);
  }
}
