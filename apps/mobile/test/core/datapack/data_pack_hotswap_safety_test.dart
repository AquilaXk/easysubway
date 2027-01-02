import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:easysubway_mobile/core/datapack/emergency_override_repository.dart';
import 'package:flutter_test/flutter_test.dart';

class _RecordingEmergencyOverrideRepository
    extends EmergencyOverrideRepository {
  _RecordingEmergencyOverrideRepository({
    required super.userDatabase,
    required this.events,
  });

  final List<String> events;

  @override
  Future<void> saveOverride(EmergencyDataPackOverride override) async {
    await super.saveOverride(override);
    events.add('saveOverride:${override.id}-v${override.version}');
  }

  @override
  Future<void> clearOverride() async {
    await super.clearOverride();
    events.add('clearOverride');
  }
}

Future<({List<int> sqliteBytes, List<int> compressedBytes})> _buildPack(
  Directory dir,
  String name,
) async {
  final file = File('${dir.path}/$name.sqlite');
  final db = CatalogDatabase.file(file);
  await db.seedBaselineIfEmpty();
  await db.close();
  final sqliteBytes = await file.readAsBytes();
  return (sqliteBytes: sqliteBytes, compressedBytes: gzip.encode(sqliteBytes));
}

Map<String, Object?> _packEntry({
  required String id,
  required String version,
  required String url,
  required List<int> compressedBytes,
  required List<int> sqliteBytes,
}) {
  final compressedSha = sha256.convert(compressedBytes).toString();
  final sqliteSha = sha256.convert(sqliteBytes).toString();
  final sizeBytes = compressedBytes.length;
  final sig = sha256
      .convert(
        utf8.encode('$id:$version:$compressedSha:$sqliteSha:$sizeBytes'),
      )
      .toString();
  return {
    'id': id,
    'version': version,
    'artifactKind': 'fixture',
    'url': url,
    'sha256': compressedSha,
    'sqliteSha256': sqliteSha,
    'sizeBytes': sizeBytes,
    'signature': {'algorithm': 'sha256-pack-manifest-v2', 'value': sig},
    'sourceInventory': [
      {
        'id': 'fixture-source',
        'owner': 'EasySubway',
        'url': 'https://example.invalid/source',
        'license': 'CC-BY-4.0',
        'licenseStatus': 'redistributable',
        'redistributionAllowed': true,
        'updateFrequency': 'daily',
        'updatedAt': '2026-12-27T00:00:00.000Z',
        'fields': ['stations'],
      },
    ],
    'regionalQualityMetrics': {
      'stationCount': 2,
      'facilityCoverageRatio': 1.0,
      'edgeCount': 1,
      'unknownAccessibilityRatio': 0.0,
    },
    'representativeRouteRegressions': const <Object?>[],
    'representativeRouteRegressionSignature': {
      'algorithm': 'sha256-route-regression-v1',
      'value': '0' * 64,
    },
    'schemaVersion': '1',
    'requiredTables': ['catalog_metadata'],
  };
}

Map<String, Object?> _signedV2Manifest({
  required int releaseSequence,
  required Map<String, Object?> activePack,
  required List<Map<String, Object?>> packs,
  Map<String, Object?>? emergencyOverride,
}) {
  final body = <String, Object?>{
    'manifestVersion': 2,
    'channel': 'production',
    'releaseSequence': releaseSequence,
    'publishedAt': '2026-12-27T00:00:00.000Z',
    'expiresAt': '2027-02-01T00:00:00.000Z',
    'keyId': 'fixture-key-1',
    'ttlSeconds': 1,
    'activePack': activePack,
    'packs': packs,
    'emergencyOverride': ?emergencyOverride,
  };
  final canonical = canonicalDataPackJson(body);
  return {
    ...body,
    'signature': {
      'algorithm': 'sha256-manifest-v2',
      'value': sha256.convert(utf8.encode(canonical)).toString(),
    },
  };
}

void main() {
  test(
    'DataPackUpdater persists and clears emergencyOverride BEFORE invoking onCurrentPointerActivated',
    () async {
      final dir = await Directory.systemTemp.createTemp('override-order-');
      addTearDown(() => dir.delete(recursive: true));
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      final v18 = await _buildPack(dir, 'v18');
      final v19 = await _buildPack(dir, 'v19');
      var now = DateTime.utc(2026, 12, 28, 12);

      late Map<String, Object?> manifestJson;
      manifestJson = _signedV2Manifest(
        releaseSequence: 120,
        activePack: {'id': 'nationwide', 'version': '19'},
        emergencyOverride: {
          'id': 'nationwide',
          'version': '18',
          'reason': 'emergency rollback',
        },
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '18',
            url: 'catalog/nationwide-v18.sqlite.gz',
            compressedBytes: v18.compressedBytes,
            sqliteBytes: v18.sqliteBytes,
          ),
          _packEntry(
            id: 'nationwide',
            version: '19',
            url: 'catalog/nationwide-v19.sqlite.gz',
            compressedBytes: v19.compressedBytes,
            sqliteBytes: v19.sqliteBytes,
          ),
        ],
      );

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        switch (request.uri.path) {
          case '/catalog/current.json':
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentType = ContentType.json
              ..write(jsonEncode(manifestJson));
          case '/catalog/nationwide-v18.sqlite.gz':
            request.response
              ..statusCode = HttpStatus.ok
              ..add(v18.compressedBytes);
          case '/catalog/nationwide-v19.sqlite.gz':
            request.response
              ..statusCode = HttpStatus.ok
              ..add(v19.compressedBytes);
          default:
            request.response.statusCode = HttpStatus.notFound;
        }
        await request.response.close();
      });

      final events = <String>[];
      final overrideRepo = _RecordingEmergencyOverrideRepository(
        userDatabase: userDb,
        events: events,
      );
      final stateRepo = DataPackUpdateStateRepository(
        userDatabase: userDb,
        now: () => now,
      );
      final installer = DataPackInstaller(
        catalogDirectory: Directory('${dir.path}/catalog'),
        userDatabase: userDb,
        now: () => now,
      );

      EmergencyDataPackOverride? overrideObservedDuringHotSwap;
      final updater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: stateRepo,
          now: () => now,
        ),
        installer: installer,
        emergencyOverrideRepository: overrideRepo,
        now: () => now,
        onCurrentPointerActivated: (pointer) async {
          overrideObservedDuringHotSwap = await overrideRepo.readOverride();
          events.add('onCurrentPointerActivated:${pointer.id}-v${pointer.version}');
        },
      );
      addTearDown(updater.close);

      // 1. Applying manifest WITH emergencyOverride: saveOverride MUST precede hot-swap
      await updater.checkForUpdates();
      expect(events, [
        'saveOverride:nationwide-v18',
        'onCurrentPointerActivated:nationwide-v19',
      ]);
      expect(overrideObservedDuringHotSwap?.version, '18');

      // 2. Next manifest CLEARS emergencyOverride: clearOverride MUST precede hot-swap
      events.clear();
      overrideObservedDuringHotSwap = const EmergencyDataPackOverride(
        id: 'stale',
        version: '0',
        reason: 'sentinel',
      );
      now = now.add(const Duration(seconds: 5));
      manifestJson = _signedV2Manifest(
        releaseSequence: 121,
        activePack: {'id': 'nationwide', 'version': '19'},
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '19',
            url: 'catalog/nationwide-v19.sqlite.gz',
            compressedBytes: v19.compressedBytes,
            sqliteBytes: v19.sqliteBytes,
          ),
        ],
      );
      await updater.checkForUpdates();
      expect(events, [
        'clearOverride',
        'onCurrentPointerActivated:nationwide-v19',
      ]);
      expect(overrideObservedDuringHotSwap, isNull);
    },
  );
}
