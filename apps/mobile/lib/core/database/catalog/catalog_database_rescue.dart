part of 'catalog_database.dart';

/// 팩에 없는 필수 카탈로그 테이블을 처리 방식별로 나눈 결과.
class CatalogSchemaRescuePlan {
  const CatalogSchemaRescuePlan({
    required this.rescuableMissingTables,
    required this.toleratedMissingTables,
    required this.blockingMissingTables,
  });

  /// 빈 테이블로 만들어도 안전한 결측 테이블.
  final Set<String> rescuableMissingTables;

  /// 만들지 않고 그대로 두는 결측 테이블([absenceTolerantCatalogTableNames]).
  final Set<String> toleratedMissingTables;

  /// 빈 테이블 생성이 안전하지 않아 팩 자체를 거부해야 하는 결측 테이블.
  final Set<String> blockingMissingTables;

  bool get isBlocked => blockingMissingTables.isNotEmpty;

  bool get hasRescuableMissingTables => rescuableMissingTables.isNotEmpty;
}

extension _CatalogDatabaseRescue on CatalogDatabase {
  /// 팩에 없는 필수 카탈로그 테이블을 구제/허용/거부로 분류한다.
  ///
  /// 읽기 전용이다. 호출자가 이 팩을 활성화할지 먼저 판정하고, 활성화가 확정된 뒤에만
  /// [rescueMissingCatalogTables]로 실제 DDL을 실행한다.
  Future<CatalogSchemaRescuePlan> _planCatalogSchemaRescue() async {
    final rows = await customSelect(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).get();
    final present = {for (final row in rows) row.read<String>('name')};
    final rescuable = <String>{};
    final tolerated = <String>{};
    final blocking = <String>{};
    for (final name in requiredCatalogTableNames) {
      if (present.contains(name)) {
        continue;
      }
      if (rescuableCatalogTableNames.contains(name)) {
        rescuable.add(name);
      } else if (absenceTolerantCatalogTableNames.contains(name)) {
        tolerated.add(name);
      } else {
        blocking.add(name);
      }
    }
    return CatalogSchemaRescuePlan(
      rescuableMissingTables: rescuable,
      toleratedMissingTables: tolerated,
      blockingMissingTables: blocking,
    );
  }

  /// 구제 가능한 결측 테이블을 빈 테이블로 만든다.
  ///
  /// 번들 경로와 설치 경로 양쪽에서 같은 함수를 호출한다. 구제 불가 결측이 함께 있어도
  /// 구제 가능분은 만든다 — 무관한 테이블 하나의 결측이 요금 테이블 생성과 그 뒤의 baseline
  /// 요금 backfill까지 함께 끄던 결합을 만들지 않기 위해서다. 팩을 거부할지는 호출자가
  /// [planCatalogSchemaRescue]로 따로 판정한다.
  ///
  /// 결측이 없으면 sqlite_master 조회 한 번으로 끝나므로 반복 호출해도 비용이 없다.
  Future<CatalogSchemaRescuePlan> _rescueMissingCatalogTables() async {
    final plan = await planCatalogSchemaRescue();
    if (!plan.hasRescuableMissingTables) {
      return plan;
    }
    final migrator = _newMigrator();
    for (final table in allTables) {
      if (!plan.rescuableMissingTables.contains(table.actualTableName)) {
        continue;
      }
      await migrator.createTable(table);
    }
    await _createRescuedRawSqlTables(plan.rescuableMissingTables);
    await _createRescuedTableIndexes(plan.rescuableMissingTables);
    // 접근성 근거가 빈 테이블로 대체된 상태를 관측 가능하게 남긴다.
    CatalogSchemaDiagnostics.instance.recordSchemaRescue(
      plan.rescuableMissingTables,
    );
    return plan;
  }

  Future<void> _createRescuedRawSqlTables(Set<String> tableNames) async {
    if (tableNames.contains('route_map_positions')) {
      await _createRouteMapPositionsTable();
    }
    if (tableNames.contains('route_map_line_tracks')) {
      await _createRouteMapLineTracksTable();
    }
  }

  /// 구제한 테이블에는 `onCreate`가 그 테이블에 만들어 주는 인덱스만 만든다.
  ///
  /// `route_map_line_tracks`는 `onCreate`도 인덱스를 만들지 않으므로 여기서도 만들지 않는다.
  /// 팩 스키마 원본이 선언한 `idx_route_map_line_tracks_region_line` 결측은 팩 재빌드로 푼다.
  Future<void> _createRescuedTableIndexes(Set<String> tableNames) async {
    if (tableNames.contains('station_facility_evidence')) {
      await _createStationFacilityEvidenceIndexes();
    }
    if (tableNames.contains('facility_status_snapshots')) {
      await _createFacilityStatusSnapshotIndexes();
    }
    if (tableNames.contains('station_pathway_nodes')) {
      await _createStationPathwayNodeIndexes();
    }
    if (tableNames.contains('station_pathway_edges')) {
      await _createStationPathwayEdgeIndexes();
    }
    if (tableNames.contains('transfer_rules')) {
      await _createTransferRuleIndexes();
    }
    if (tableNames.contains('route_map_positions')) {
      await _createRouteMapPositionIndexes();
    }
  }
}
