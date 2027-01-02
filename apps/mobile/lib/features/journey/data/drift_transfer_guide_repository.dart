import 'package:drift/drift.dart';

import '../../../core/database/catalog/catalog_database.dart';
import '../../../core/database/catalog/catalog_database_handle.dart';
import '../domain/transfer_guide.dart';

/// 설치된 데이터팩의 `transfer_guide_steps`·`transfer_guide_sources`를 읽는다.
/// 이 표가 생기기 전의 데이터팩에는 표가 없으며, 그때는 행 없음으로 본다.
class DriftTransferGuideRepository implements TransferGuideRepository {
  const DriftTransferGuideRepository({
    CatalogDatabase? database,
    CatalogDatabaseHandle? databaseHandle,
  }) : assert(database != null || databaseHandle != null),
       _database = database,
       _databaseHandle = databaseHandle;

  final CatalogDatabase? _database;
  final CatalogDatabaseHandle? _databaseHandle;
  CatalogDatabase get database => _databaseHandle?.database ?? _database!;

  @override
  Future<List<String>> loadSteps(TransferGuideKey key) {
    return withCatalogDatabase(
      handle: _databaseHandle,
      database: _database,
      action: (db) async {
        if (!await _hasTable(db, 'transfer_guide_steps')) return const [];
        final rows = await db
            .customSelect(
              '''
              SELECT detail FROM transfer_guide_steps
              WHERE station_id = ? AND from_line_id = ?
                AND from_prev_station_id = ? AND to_line_id = ?
                AND to_next_station_id = ?
              ORDER BY step_order
              ''',
              variables: [
                Variable<String>(key.stationId),
                Variable<String>(key.fromLineId),
                Variable<String>(key.fromPrevStationId),
                Variable<String>(key.toLineId),
                Variable<String>(key.toNextStationId),
              ],
            )
            .get();
        return List.unmodifiable([
          for (final row in rows) row.read<String>('detail'),
        ]);
      },
    );
  }

  @override
  Future<List<TransferGuideSource>> loadSources() {
    return withCatalogDatabase(
      handle: _databaseHandle,
      database: _database,
      action: (db) async {
        if (!await _hasTable(db, 'transfer_guide_sources')) return const [];
        final rows = await db.customSelect('''
              SELECT source_snapshot_id, dataset_label, attribution
              FROM transfer_guide_sources
              ORDER BY source_snapshot_id
              ''').get();
        return List.unmodifiable([
          for (final row in rows)
            TransferGuideSource(
              sourceSnapshotId: row.read<String>('source_snapshot_id'),
              datasetLabel: row.read<String>('dataset_label'),
              attribution: row.read<String>('attribution'),
            ),
        ]);
      },
    );
  }

  static final Expando<Map<String, bool>> _tableCacheByDb =
      Expando<Map<String, bool>>('DriftTransferGuideRepository.tableCache');

  Future<bool> _hasTable(CatalogDatabase db, String name) async {
    final cache = _tableCacheByDb[db] ??= <String, bool>{};
    final cached = cache[name];
    if (cached != null) {
      return cached;
    }
    final row = await db
        .customSelect(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
          variables: [Variable<String>(name)],
        )
        .getSingleOrNull();
    final exists = row != null;
    cache[name] = exists;
    return exists;
  }
}
