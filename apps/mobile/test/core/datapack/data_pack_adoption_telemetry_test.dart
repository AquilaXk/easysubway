import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_adoption_telemetry.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_delta_applier.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:easysubway_mobile/core/datapack/network_condition_source.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'DataPackAdoptionCounters persists across increments and rejects bad JSON',
    () async {
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final repo = DataPackUpdateStateRepository(
        userDatabase: userDb,
        now: () => DateTime.utc(2026, 7, 1, 12),
      );

      expect(await repo.readAdoptionCounters(), DataPackAdoptionCounters.empty);

      await repo.recordAdoptionPath(DataPackAdoptionPath.seedSync);
      await repo.recordAdoptionPath(DataPackAdoptionPath.delta);
      await repo.recordAdoptionPath(DataPackAdoptionPath.full);
      final counters = await repo.recordAdoptionPath(
        DataPackAdoptionPath.stale,
      );

      expect(
        counters,
        const DataPackAdoptionCounters(
          seedSync: 1,
          delta: 1,
          full: 1,
          stale: 1,
        ),
      );
      expect(counters.total, 4);
      expect(
        counters.hashCode,
        equals(
          const DataPackAdoptionCounters(
            seedSync: 1,
            delta: 1,
            full: 1,
            stale: 1,
          ).hashCode,
        ),
      );
      expect(
        DataPackAdoptionCounters.fromJson(const {
          'seedSync': -5,
          'delta': 'bad',
          'full': 2,
          'stale': 0,
        }),
        const DataPackAdoptionCounters(full: 2),
      );

      await userDb.customStatement(
        "UPDATE data_pack_update_state SET value = '{invalid' WHERE key = 'datapack_adoption_counters'",
      );
      expect(await repo.readAdoptionCounters(), DataPackAdoptionCounters.empty);
    },
  );

  test(
    'DataPackUpdater records non-identifying seedSync, delta, full, and stale telemetry with zero PII',
    () async {
      final tempDir = await Directory.systemTemp.createTemp(
        'easysubway_adoption_telemetry_',
      );
      addTearDown(() async {
        if (tempDir.existsSync()) {
          await tempDir.delete(recursive: true);
        }
      });

      final packV1 = await _buildPack(tempDir, 'v1');
      final packV2 = await _buildPack(tempDir, 'v2');
      final packV3 = await _buildPack(tempDir, 'v3');
      final deltaPatchBytes = utf8.encode('fake-delta-v2-to-v3');
      final deltaPatchSha = sha256.convert(deltaPatchBytes).toString();
      final v2Sha = sha256.convert(packV2.sqliteBytes).toString();
      final v3Sha = sha256.convert(packV3.sqliteBytes).toString();

      var now = DateTime.utc(2026, 7, 1, 12);
      Map<String, Object?> currentManifest = const {};
      var failManifest = false;

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));
      server.listen((request) async {
        if (request.uri.path == '/catalog/current.json') {
          if (failManifest) {
            request.response.statusCode = HttpStatus.internalServerError;
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.set(
              HttpHeaders.etagHeader,
              '"seq-${currentManifest['releaseSequence']}"',
            )
            ..write(jsonEncode(currentManifest));
          await request.response.close();
          return;
        }
        if (request.uri.path == '/packs/v1.sqlite.gz') {
          request.response
            ..statusCode = HttpStatus.ok
            ..add(packV1.compressedBytes);
          await request.response.close();
          return;
        }
        if (request.uri.path == '/packs/v2.sqlite.gz') {
          request.response
            ..statusCode = HttpStatus.ok
            ..add(packV2.compressedBytes);
          await request.response.close();
          return;
        }
        if (request.uri.path == '/packs/v3.sqlite.gz') {
          request.response
            ..statusCode = HttpStatus.ok
            ..add(packV3.compressedBytes);
          await request.response.close();
          return;
        }
        if (request.uri.path == '/deltas/v2-v3.zst') {
          request.response
            ..statusCode = HttpStatus.ok
            ..add(deltaPatchBytes);
          await request.response.close();
          return;
        }
        request.response.statusCode = HttpStatus.notFound;
        await request.response.close();
      });

      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final stateRepo = DataPackUpdateStateRepository(
        userDatabase: userDb,
        now: () => now,
      );
      final rolloutSalt = await stateRepo.readOrCreateRolloutSalt();
      final events = <DataPackAdoptionEvent>[];

      // 1) seedSync path: remote manifest matches bundled seed sequence & hash.
      currentManifest = _signedV2Manifest(
        releaseSequence: 10,
        publishedAt: DateTime.utc(2026, 7, 1),
        expiresAt: DateTime.utc(2026, 7, 30),
        ttlSeconds: 1,
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '1',
            url: 'packs/v1.sqlite.gz',
            compressedBytes: packV1.compressedBytes,
            sqliteBytes: packV1.sqliteBytes,
          ),
        ],
        activePack: const {'id': 'nationwide', 'version': '1'},
      );
      final parsedSeedManifest = DataPackManifest.fromJson(currentManifest);

      final seedUpdater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: stateRepo,
          now: () => now,
        ),
        installer: DataPackInstaller(
          catalogDirectory: Directory('${tempDir.path}/catalog'),
          userDatabase: userDb,
          now: () => now,
        ),
        bundledReleaseSequence: 10,
        bundledManifestSha256: parsedSeedManifest.manifestHash,
        bundledPackExpiresAt: DateTime.utc(2026, 7, 30),
        onAdoptionEvent: events.add,
        now: () => now,
      );
      addTearDown(seedUpdater.close);
      await seedUpdater.checkForUpdates(trigger: UpdateTrigger.appStart);
      expect(events.map((e) => e.path), [DataPackAdoptionPath.seedSync]);

      // 2) full download path: newer sequence v2 downloads full pack.
      now = now.add(const Duration(seconds: 5));
      currentManifest = _signedV2Manifest(
        releaseSequence: 11,
        publishedAt: DateTime.utc(2026, 7, 1),
        expiresAt: DateTime.utc(2026, 7, 30),
        ttlSeconds: 1,
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '2',
            url: 'packs/v2.sqlite.gz',
            compressedBytes: packV2.compressedBytes,
            sqliteBytes: packV2.sqliteBytes,
          ),
        ],
        activePack: const {'id': 'nationwide', 'version': '2'},
      );
      final fullResults = await seedUpdater.checkForUpdates(
        trigger: UpdateTrigger.appStart,
      );
      expect(fullResults, hasLength(1));
      expect(events.last.path, DataPackAdoptionPath.full);
      expect(events.last.releaseSequence, 11);

      // 3) delta patch path: v2 -> v3 applies delta without full download.
      now = now.add(const Duration(seconds: 5));
      currentManifest = _signedV2Manifest(
        releaseSequence: 12,
        publishedAt: DateTime.utc(2026, 7, 1),
        expiresAt: DateTime.utc(2026, 7, 30),
        ttlSeconds: 1,
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '3',
            url: 'packs/v3.sqlite.gz',
            compressedBytes: packV3.compressedBytes,
            sqliteBytes: packV3.sqliteBytes,
          ),
        ],
        deltas: [
          {
            'fromReleaseSequence': 11,
            'fromPackSha256': v2Sha,
            'targetPackSha256': v3Sha,
            'patchPath': 'deltas/v2-v3.zst',
            'patchSha256': deltaPatchSha,
            'patchSizeBytes': deltaPatchBytes.length,
          },
        ],
        activePack: const {'id': 'nationwide', 'version': '3'},
      );
      final deltaUpdater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: stateRepo,
          now: () => now,
        ),
        installer: DataPackInstaller(
          catalogDirectory: Directory('${tempDir.path}/catalog'),
          userDatabase: userDb,
          now: () => now,
        ),
        deltaApplier: _StubDeltaApplier(
          outputBytes: packV3.sqliteBytes,
          targetSha256: v3Sha,
        ),
        onAdoptionEvent: events.add,
        now: () => now,
      );
      addTearDown(deltaUpdater.close);
      final deltaResults = await deltaUpdater.checkForUpdates(
        trigger: UpdateTrigger.appStart,
      );
      expect(deltaResults, hasLength(1));
      expect(events.last.path, DataPackAdoptionPath.delta);
      expect(events.last.releaseSequence, 12);

      // 4) stale path: after hard expiry, offline check, rollout heldOut, and failed fetch emit stale.
      now = DateTime.utc(2026, 8, 5, 12);
      final offlineUpdater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: stateRepo,
          now: () => now,
        ),
        installer: DataPackInstaller(
          catalogDirectory: Directory('${tempDir.path}/catalog'),
          userDatabase: userDb,
          now: () => now,
        ),
        networkConditionSource: const FixedNetworkConditionSource(
          NetworkCondition.offline,
        ),
        onAdoptionEvent: events.add,
        now: () => now,
      );
      addTearDown(offlineUpdater.close);
      await offlineUpdater.checkForUpdates(trigger: UpdateTrigger.appStart);
      expect(events.last.path, DataPackAdoptionPath.stale);
      expect(events.last.softTtlStage, DataPackSoftTtlStage.hardExpired);

      // Rollout 0% heldOut while local cache is hard-expired emits stale.
      currentManifest = _signedV2Manifest(
        releaseSequence: 13,
        publishedAt: DateTime.utc(2026, 8, 1),
        expiresAt: DateTime.utc(2026, 9, 1),
        ttlSeconds: 1,
        rollout: const {'percentage': 0, 'seed': 'seed-13'},
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '3',
            url: 'packs/v3.sqlite.gz',
            compressedBytes: packV3.compressedBytes,
            sqliteBytes: packV3.sqliteBytes,
          ),
        ],
        activePack: const {'id': 'nationwide', 'version': '3'},
      );
      await deltaUpdater.checkForUpdates(trigger: UpdateTrigger.appStart);
      expect(events.last.path, DataPackAdoptionPath.stale);
      expect(events.last.releaseSequence, 13);

      // Failed manifest fetch after hard expiry also emits stale.
      now = DateTime.utc(2026, 9, 5, 12);
      failManifest = true;
      await expectLater(
        deltaUpdater.checkForUpdates(trigger: UpdateTrigger.appStart),
        throwsA(isA<DataPackClientException>()),
      );
      expect(events.last.path, DataPackAdoptionPath.stale);

      final persistedCounters = await stateRepo.readAdoptionCounters();
      expect(
        persistedCounters,
        const DataPackAdoptionCounters(
          seedSync: 1,
          delta: 1,
          full: 1,
          stale: 3,
        ),
      );

      // Privacy invariant: serialized events and counters must NEVER leak PII or rolloutSalt.
      final allowedEventKeys = {
        'path',
        'trigger',
        'recordedAtUtc',
        'releaseSequence',
        'softTtlStage',
      };
      for (final event in events) {
        final json = event.toJson();
        expect(json.keys.every(allowedEventKeys.contains), isTrue);
        final encoded = jsonEncode(json);
        expect(encoded, isNot(contains(rolloutSalt)));
        expect(encoded, isNot(contains('deviceId')));
        expect(encoded, isNot(contains('userId')));
      }
      expect(
        jsonEncode(persistedCounters.toJson()),
        isNot(contains(rolloutSalt)),
      );
    },
  );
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
      .convert(utf8.encode('$id:$version:$compressedSha:$sqliteSha:$sizeBytes'))
      .toString();
  return {
    'id': id,
    'version': version,
    'artifactKind': 'fixture',
    'url': url,
    'sha256': compressedSha,
    'sqliteSha256': sqliteSha,
    'sizeBytes': sizeBytes,
    'schemaVersion': '1',
    'requiredTables': const ['catalog_metadata'],
    'signature': {'algorithm': 'sha256-pack-manifest-v2', 'value': sig},
  };
}

Map<String, Object?> _signedV2Manifest({
  required int releaseSequence,
  required DateTime publishedAt,
  required DateTime expiresAt,
  required int ttlSeconds,
  required List<Map<String, Object?>> packs,
  required Map<String, Object?> activePack,
  List<Map<String, Object?>>? deltas,
  Map<String, Object?>? rollout,
}) {
  final body = <String, Object?>{
    'manifestVersion': 2,
    'channel': 'production',
    'releaseSequence': releaseSequence,
    'publishedAt': publishedAt.toUtc().toIso8601String(),
    'expiresAt': expiresAt.toUtc().toIso8601String(),
    'keyId': 'dev-v1',
    'ttlSeconds': ttlSeconds,
    'activePack': activePack,
    'packs': packs,
    if (deltas != null) 'deltas': deltas,
    if (rollout != null) 'rollout': rollout,
  };
  final sig = sha256
      .convert(utf8.encode(canonicalDataPackJson(body)))
      .toString();
  return {
    ...body,
    'signature': {'algorithm': 'sha256-manifest-v2', 'value': sig},
  };
}

class _StubDeltaApplier implements DataPackDeltaApplier {
  _StubDeltaApplier({required this.outputBytes, required this.targetSha256});

  final List<int> outputBytes;
  final String targetSha256;

  @override
  Future<DataPackDeltaApplyResult> applyDelta({
    required File basePackFile,
    required File patchFile,
    required File outputFile,
    required DataPackDeltaEntry delta,
  }) async {
    await outputFile.writeAsBytes(outputBytes, flush: true);
    return DataPackDeltaApplySuccess(
      targetFile: outputFile,
      targetSha256: targetSha256,
      targetSizeBytes: outputBytes.length,
    );
  }
}
