import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_handle.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_opener.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/catalog_journal_lock.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:easysubway_mobile/core/datapack/emergency_override_repository.dart';
import 'package:flutter/foundation.dart' show FlutterError;
import 'package:flutter/services.dart';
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
  String name, {
  (String id, String nameKo)? extraStation,
}) async {
  final file = File('${dir.path}/$name.sqlite');
  final db = CatalogDatabase.file(file);
  await db.seedBaselineIfEmpty();
  if (extraStation != null) {
    await db.customStatement(
      "INSERT INTO stations (id, name_ko, name_en, normalized_name, region, latitude, longitude) "
      "VALUES ('${extraStation.$1}', '${extraStation.$2}', '${extraStation.$1}', '${extraStation.$2}', '수도권', 37.5, 127.0)",
    );
  }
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
  Map<String, Object?>? rollout,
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
    'rollout': ?rollout,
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
          events.add(
            'onCurrentPointerActivated:${pointer.id}-v${pointer.version}',
          );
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

  test(
    'heldOut device hot-swaps live CatalogDatabaseHandle on emergencyOverride activation and clearance',
    () async {
      final dir = await Directory.systemTemp.createTemp('heldout-override-');
      addTearDown(() => dir.delete(recursive: true));
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      final v17 = await _buildPack(
        dir,
        'v17',
        extraStation: ('station-v17', '기존팩역'),
      );
      final v18 = await _buildPack(
        dir,
        'v18',
        extraStation: ('station-v18', '긴급오버라이드역'),
      );
      var now = DateTime.utc(2026, 12, 28, 12);

      final catalogDir = Directory('${dir.path}/catalog');
      final installer = DataPackInstaller(
        catalogDirectory: catalogDir,
        userDatabase: userDb,
        now: () => now,
      );
      final v17Install = await installer.install(
        pack: DataPackManifestEntry.fromJson(
          _packEntry(
            id: 'nationwide',
            version: '17',
            url: 'catalog/nationwide-v17.sqlite.gz',
            compressedBytes: v17.compressedBytes,
            sqliteBytes: v17.sqliteBytes,
          ),
          manifestVersion: 2,
        ),
        compressedBytes: v17.compressedBytes,
      );
      expect(v17Install.status, DataPackInstallStatus.installed);

      final handle = CatalogDatabaseHandle(
        CatalogDatabase.file(File(v17Install.pointer!.path)),
        generation: v17Install.pointer!.generation ?? 1,
        artifactIdentity: v17Install.pointer!.path,
      );
      addTearDown(handle.close);

      late Map<String, Object?> manifestJson;
      manifestJson = _signedV2Manifest(
        releaseSequence: 140,
        activePack: {'id': 'nationwide', 'version': '19'},
        emergencyOverride: {
          'id': 'nationwide',
          'version': '18',
          'reason': 'heldout emergency rollback',
        },
        rollout: {'percentage': 0, 'seed': 'heldout-seed'},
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
            compressedBytes: v18.compressedBytes,
            sqliteBytes: v18.sqliteBytes,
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
          default:
            // activePack v19 must never be fetched while heldOut.
            request.response.statusCode = HttpStatus.internalServerError;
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
          events.add(
            'onCurrentPointerActivated:${pointer.id}-v${pointer.version}',
          );
          await hotSwapCatalogDatabaseHandle(
            handle: handle,
            supportDirectory: dir,
            assetBundle: _EmptyAssetBundle(),
            emergencyOverrideRepository: overrideRepo,
            pointer: pointer,
            now: () => now,
          );
        },
      );
      addTearDown(updater.close);

      Future<List<String>> markerStationIds() => handle.withDatabase((
        db,
      ) async {
        final rows = await db
            .customSelect(
              "SELECT id FROM stations WHERE id IN ('station-v17', 'station-v18') ORDER BY id",
            )
            .get();
        return [for (final row in rows) row.read<String>('id')];
      });

      expect(await markerStationIds(), ['station-v17']);
      final genInitial = handle.generation;

      // 1. heldOut + uninstalled activePack + emergencyOverride:
      //    saveOverride must precede live hot-swap to v18.
      await updater.checkForUpdates();
      expect(events, [
        'saveOverride:nationwide-v18',
        'onCurrentPointerActivated:nationwide-v18',
      ]);
      expect(handle.generation, greaterThan(genInitial));
      expect(await markerStationIds(), ['station-v18']);
      final genOverride = handle.generation;

      // 2. Repeating the same emergencyOverride while heldOut must not re-swap.
      events.clear();
      now = now.add(const Duration(seconds: 5));
      manifestJson = _signedV2Manifest(
        releaseSequence: 141,
        activePack: {'id': 'nationwide', 'version': '19'},
        emergencyOverride: {
          'id': 'nationwide',
          'version': '18',
          'reason': 'heldout emergency rollback',
        },
        rollout: {'percentage': 0, 'seed': 'heldout-seed'},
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
            compressedBytes: v18.compressedBytes,
            sqliteBytes: v18.sqliteBytes,
          ),
        ],
      );
      await updater.checkForUpdates();
      expect(events, ['saveOverride:nationwide-v18']);
      expect(handle.generation, genOverride);

      // 3. Clearing emergencyOverride while heldOut:
      //    clearOverride must precede live hot-swap back to v17 with monotonic generation.
      events.clear();
      now = now.add(const Duration(seconds: 5));
      manifestJson = _signedV2Manifest(
        releaseSequence: 142,
        activePack: {'id': 'nationwide', 'version': '19'},
        rollout: {'percentage': 0, 'seed': 'heldout-seed'},
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '19',
            url: 'catalog/nationwide-v19.sqlite.gz',
            compressedBytes: v18.compressedBytes,
            sqliteBytes: v18.sqliteBytes,
          ),
        ],
      );
      await updater.checkForUpdates();
      expect(events, [
        'clearOverride',
        'onCurrentPointerActivated:nationwide-v17',
      ]);
      expect(handle.generation, greaterThan(genOverride));
      expect(await markerStationIds(), ['station-v17']);
    },
  );

  test(
    'CatalogJournalLock excludes concurrent isolates, recovers stale locks, and fails closed on timeout',
    () async {
      final dir = await Directory.systemTemp.createTemp('journal-lock-');
      addTearDown(() => dir.delete(recursive: true));
      final catalogDir = Directory('${dir.path}/catalog')
        ..createSync(recursive: true);
      final traceFile = File('${dir.path}/trace.log')..createSync();

      // 1. Concurrent real isolates (simulating main vs WorkManager headless isolate)
      Future<void> worker(String tag) async {
        for (var i = 0; i < 6; i++) {
          await CatalogJournalLock.withLock(catalogDir, () async {
            traceFile.writeAsStringSync(
              'ENTER:$tag:$i\n',
              mode: FileMode.append,
              flush: true,
            );
            await Future<void>.delayed(const Duration(milliseconds: 5));
            traceFile.writeAsStringSync(
              'EXIT:$tag:$i\n',
              mode: FileMode.append,
              flush: true,
            );
          });
        }
      }

      final isolateDone = ReceivePort();
      await Isolate.spawn(_concurrentIsolateLockWorker, (
        catalogPath: catalogDir.path,
        tracePath: traceFile.path,
        replyPort: isolateDone.sendPort,
      ));
      await Future.wait([worker('main'), isolateDone.first]);
      isolateDone.close();

      final lines = traceFile
          .readAsLinesSync()
          .where((l) => l.isNotEmpty)
          .toList(growable: false);
      expect(lines, hasLength(24));
      for (var i = 0; i < lines.length; i += 2) {
        final enter = lines[i];
        final exit = lines[i + 1];
        expect(enter, startsWith('ENTER:'));
        expect(exit, 'EXIT:${enter.substring('ENTER:'.length)}');
      }

      // 2. Stale lock recovery
      final lockPath = '${catalogDir.path}/${CatalogJournalLock.lockFileName}';
      final nowUtc = DateTime.utc(2026, 12, 28, 12);
      final staleTs = nowUtc
          .subtract(const Duration(minutes: 5))
          .millisecondsSinceEpoch;
      Link(lockPath).createSync('pid=999999;ts=$staleTs;token=dead');
      final recovered = await CatalogJournalLock.withLock(
        catalogDir,
        () async => 'recovered',
        now: () => nowUtc,
      );
      expect(recovered, 'recovered');

      // 3. Fresh lock held beyond acquireTimeout fails closed
      final freshTs = nowUtc.millisecondsSinceEpoch;
      Link(lockPath).createSync('pid=999999;ts=$freshTs;token=live');
      addTearDown(() {
        if (FileSystemEntity.typeSync(lockPath, followLinks: false) !=
            FileSystemEntityType.notFound) {
          Link(lockPath).deleteSync();
        }
      });
      await expectLater(
        CatalogJournalLock.withLock(
          catalogDir,
          () async => 'should-not-run',
          acquireTimeout: const Duration(milliseconds: 60),
          now: () => nowUtc,
        ),
        throwsA(isA<CatalogJournalLockTimeoutException>()),
      );
    },
  );

  test(
    'DataPackUpdater applies bounded exponential backoff when hot-swap fails repeatedly',
    () async {
      final dir = await Directory.systemTemp.createTemp('hotswap-backoff-');
      addTearDown(() => dir.delete(recursive: true));
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      final pack = await _buildPack(dir, 'v20');
      var now = DateTime.utc(2026, 12, 28, 12);
      final manifestJson = _signedV2Manifest(
        releaseSequence: 130,
        activePack: {'id': 'nationwide', 'version': '20'},
        packs: [
          _packEntry(
            id: 'nationwide',
            version: '20',
            url: 'catalog/nationwide-v20.sqlite.gz',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
          ),
        ],
      );

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        if (request.uri.path == '/catalog/current.json') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write(jsonEncode(manifestJson));
        } else if (request.uri.path == '/catalog/nationwide-v20.sqlite.gz') {
          request.response
            ..statusCode = HttpStatus.ok
            ..add(pack.compressedBytes);
        } else {
          request.response.statusCode = HttpStatus.notFound;
        }
        await request.response.close();
      });

      var shouldFailHotSwap = true;
      var hotSwapAttempts = 0;
      final stateRepo = DataPackUpdateStateRepository(
        userDatabase: userDb,
        now: () => now,
      );
      final updater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: stateRepo,
          now: () => now,
        ),
        installer: DataPackInstaller(
          catalogDirectory: Directory('${dir.path}/catalog'),
          userDatabase: userDb,
          now: () => now,
        ),
        now: () => now,
        onCurrentPointerActivated: (_) async {
          hotSwapAttempts++;
          if (shouldFailHotSwap) {
            throw StateError('simulated hot-swap failure');
          }
        },
      );
      addTearDown(updater.close);

      // Failure #1 -> 60s backoff
      await expectLater(updater.checkForUpdates(), throwsStateError);
      var policy = await stateRepo.readPolicyState();
      expect(policy.backoffAttempts, 1);
      expect(policy.backoffUntil, now.add(const Duration(seconds: 60)));

      // Call inside backoff window is skipped (no hot-swap retry)
      now = now.add(const Duration(seconds: 30));
      expect(await updater.checkForUpdates(), isEmpty);
      expect(hotSwapAttempts, 1);

      // Failure #2 after 60s -> 480s backoff
      now = now.add(const Duration(seconds: 31));
      await expectLater(updater.checkForUpdates(), throwsStateError);
      policy = await stateRepo.readPolicyState();
      expect(policy.backoffAttempts, 2);
      expect(policy.backoffUntil, now.add(const Duration(seconds: 480)));

      // Failure #3 -> 3600s backoff (upper bound)
      now = now.add(const Duration(seconds: 481));
      await expectLater(updater.checkForUpdates(), throwsStateError);
      policy = await stateRepo.readPolicyState();
      expect(policy.backoffAttempts, 3);
      expect(policy.backoffUntil, now.add(const Duration(seconds: 3600)));

      // Failure #4 -> stays bounded at 3600s (attempt cap = 3)
      now = now.add(const Duration(seconds: 3601));
      await expectLater(updater.checkForUpdates(), throwsStateError);
      policy = await stateRepo.readPolicyState();
      expect(policy.backoffAttempts, 3);
      expect(policy.backoffUntil, now.add(const Duration(seconds: 3600)));

      // Recovery after backoff clears backoff state cleanly
      shouldFailHotSwap = false;
      now = now.add(const Duration(seconds: 3601));
      final recovered = await updater.checkForUpdates();
      expect(recovered.single.status, DataPackInstallStatus.installed);
      policy = await stateRepo.readPolicyState();
      expect(policy.backoffAttempts, 0);
      expect(policy.backoffUntil, isNull);
    },
  );

  test(
    'concurrent main and background isolate CatalogDatabaseOpener.open() share installed catalog safely during rescue DDL and stamp writes',
    () async {
      final dir = await Directory.systemTemp.createTemp('concurrent-open-');
      addTearDown(() => dir.delete(recursive: true));
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);

      // Build an installed pack missing a rescuable table (transfer_rules) so both
      // isolates must perform rescue DDL + baseline refresh + stamp write on first open.
      final seedFile = File('${dir.path}/seed-rescue.sqlite');
      final seedDb = CatalogDatabase.file(seedFile);
      await seedDb.seedBaselineIfEmpty();
      await seedDb.customStatement('DROP TABLE IF EXISTS transfer_rules');
      await seedDb.close();
      final sqliteBytes = await seedFile.readAsBytes();
      final compressedBytes = gzip.encode(sqliteBytes);

      final catalogDir = Directory('${dir.path}/catalog');
      final installer = DataPackInstaller(
        catalogDirectory: catalogDir,
        userDatabase: userDb,
      );
      final installResult = await installer.install(
        pack: DataPackManifestEntry.fromJson(
          _packEntry(
            id: 'nationwide',
            version: '21',
            url: 'catalog/nationwide-v21.sqlite.gz',
            compressedBytes: compressedBytes,
            sqliteBytes: sqliteBytes,
          ),
          manifestVersion: 2,
        ),
        compressedBytes: compressedBytes,
      );
      expect(installResult.status, DataPackInstallStatus.installed);

      final isolateDone = ReceivePort();
      await Isolate.spawn(_concurrentCatalogOpenerWorker, (
        supportPath: dir.path,
        replyPort: isolateDone.sendPort,
      ));

      final mainOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: _EmptyAssetBundle(),
      );
      final mainDbFuture = mainOpener.open();
      final results = await Future.wait<Object?>([
        mainDbFuture,
        isolateDone.first,
      ]);
      isolateDone.close();

      final mainDb = results[0]! as CatalogDatabase;
      addTearDown(mainDb.close);
      expect(results[1], isTrue);
      final stationCount = await mainDb
          .customSelect('SELECT COUNT(*) AS count FROM stations')
          .getSingle();
      expect(stationCount.read<int>('count'), greaterThan(0));
    },
  );
}

Future<void> _concurrentCatalogOpenerWorker(
  ({String supportPath, SendPort replyPort}) args,
) async {
  try {
    final opener = CatalogDatabaseOpener(
      databaseDirectory: Directory(args.supportPath),
      assetBundle: _EmptyAssetBundle(),
    );
    final db = await opener.open();
    try {
      final row = await db
          .customSelect('SELECT COUNT(*) AS count FROM stations')
          .getSingle();
      args.replyPort.send(row.read<int>('count') > 0);
    } finally {
      await db.close();
    }
  } on Object catch (error) {
    args.replyPort.send('error: $error');
  }
}

Future<void> _concurrentIsolateLockWorker(
  ({String catalogPath, String tracePath, SendPort replyPort}) args,
) async {
  final catalogDir = Directory(args.catalogPath);
  final traceFile = File(args.tracePath);
  for (var i = 0; i < 6; i++) {
    await CatalogJournalLock.withLock(catalogDir, () async {
      traceFile.writeAsStringSync(
        'ENTER:worker:$i\n',
        mode: FileMode.append,
        flush: true,
      );
      await Future<void>.delayed(const Duration(milliseconds: 5));
      traceFile.writeAsStringSync(
        'EXIT:worker:$i\n',
        mode: FileMode.append,
        flush: true,
      );
    });
  }
  args.replyPort.send(true);
}

class _EmptyAssetBundle extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) =>
      Future<ByteData>.error(FlutterError('Missing asset: $key'));
}
