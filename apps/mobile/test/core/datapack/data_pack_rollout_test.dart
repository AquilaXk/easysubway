import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:flutter_test/flutter_test.dart';

final _rng = Random(42); // 결정론적

String _randomHex32() => List.generate(
  16,
  (_) => _rng.nextInt(256).toRadixString(16).padLeft(2, '0'),
).join();

void main() {
  group('rollout 버킷 함수', () {
    test('분포: 1만 salt 샘플에서 percentage 근사(±2%p)', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      for (final pct in [10, 50, 90]) {
        var applied = 0;
        for (var i = 0; i < 10000; i++) {
          final salt = _randomHex32();
          if (rolloutApplies(
            salt,
            RolloutManifest(percentage: pct, seed: seed),
          )) {
            applied++;
          }
        }
        expect(
          (applied / 100.0 - pct).abs(),
          lessThan(2.0),
          reason: 'pct=$pct applied=$applied',
        );
      }
    });

    test('판정 안정성: 같은 salt+seed는 불변', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      const salt = 'deadbeef01234567deadbeef01234567';
      final bucket1 = rolloutBucket(salt, seed);
      final bucket2 = rolloutBucket(salt, seed);
      final bucket3 = rolloutBucket(salt, seed);
      expect(bucket1, equals(bucket2));
      expect(bucket2, equals(bucket3));
      expect(bucket1, inInclusiveRange(0, 99));
    });

    test('단조 편입: 10→50%로 올려도 기존 대상은 유지', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      final salts = List.generate(2000, (_) => _randomHex32());
      final at10 = salts
          .where(
            (s) => rolloutApplies(
              s,
              const RolloutManifest(percentage: 10, seed: seed),
            ),
          )
          .toSet();
      final at50 = salts
          .where(
            (s) => rolloutApplies(
              s,
              const RolloutManifest(percentage: 50, seed: seed),
            ),
          )
          .toSet();
      // 10% 대상 ⊆ 50% 대상
      expect(at10.difference(at50), isEmpty);
    });

    test('percentage 0 = 전면 heldOut', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      for (var i = 0; i < 500; i++) {
        final salt = _randomHex32();
        expect(
          rolloutApplies(
            salt,
            const RolloutManifest(percentage: 0, seed: seed),
          ),
          isFalse,
          reason: 'salt=$salt should be heldOut at percentage=0',
        );
      }
    });

    test('rolloutBucket 반환값은 0~99 범위', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      for (var i = 0; i < 200; i++) {
        final salt = _randomHex32();
        final bucket = rolloutBucket(salt, seed);
        expect(bucket, inInclusiveRange(0, 99));
      }
    });

    test('rolloutApplies: percentage 100 = 전면 채택', () {
      const seed = 'abcdef0123456789abcdef0123456789';
      for (var i = 0; i < 500; i++) {
        final salt = _randomHex32();
        expect(
          rolloutApplies(
            salt,
            const RolloutManifest(percentage: 100, seed: seed),
          ),
          isTrue,
          reason: 'salt=$salt should be applied at percentage=100',
        );
      }
    });
  });

  group('same-releaseSequence gradual rollout progression & replay defense', () {
    Future<({List<int> sqliteBytes, List<int> compressedBytes})> buildPack(
      Directory directory,
    ) async {
      final file = File('${directory.path}/seed-rollout.sqlite');
      final db = CatalogDatabase.file(file);
      await db.seedBaselineIfEmpty();
      await db.close();
      final sqliteBytes = await file.readAsBytes();
      return (
        sqliteBytes: sqliteBytes,
        compressedBytes: gzip.encode(sqliteBytes),
      );
    }

    Map<String, Object?> signedRolloutV2Manifest({
      required int releaseSequence,
      required String version,
      required List<int> compressedBytes,
      required List<int> sqliteBytes,
      Map<String, Object?>? rollout,
      String expiresAt = '2027-02-01T00:00:00.000Z',
    }) {
      final compressedSha = sha256.convert(compressedBytes).toString();
      final sqliteSha = sha256.convert(sqliteBytes).toString();
      final sizeBytes = compressedBytes.length;
      final packSig = sha256
          .convert(
            utf8.encode(
              'nationwide:$version:$compressedSha:$sqliteSha:$sizeBytes',
            ),
          )
          .toString();
      final body = <String, Object?>{
        'manifestVersion': 2,
        'channel': 'production',
        'releaseSequence': releaseSequence,
        'publishedAt': '2026-12-27T00:00:00.000Z',
        'expiresAt': expiresAt,
        'keyId': 'fixture-key-1',
        'ttlSeconds': 1,
        'activePack': {'id': 'nationwide', 'version': version},
        'packs': [
          {
            'id': 'nationwide',
            'version': version,
            'artifactKind': 'fixture',
            'url': 'catalog/nationwide-v$version.sqlite.gz',
            'sha256': compressedSha,
            'sqliteSha256': sqliteSha,
            'sizeBytes': sizeBytes,
            'signature': {
              'algorithm': 'sha256-pack-manifest-v2',
              'value': packSig,
            },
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
          },
        ],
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

    String findSeedForBucketRange(
      String salt,
      int minInclusive,
      int maxInclusive,
    ) {
      for (var i = 0; i < 10000; i++) {
        final candidate = 'seed${i.toString().padLeft(28, '0')}';
        final bucket = rolloutBucket(salt, candidate);
        if (bucket >= minInclusive && bucket <= maxInclusive) {
          return candidate;
        }
      }
      throw StateError(
        'Failed to find seed for [$minInclusive, $maxInclusive]',
      );
    }

    test(
      'allows 10% -> 50% -> 100% rollout progression on same releaseSequence and installs when enrolled',
      () async {
        final dir = await Directory.systemTemp.createTemp('rollout-progress-');
        addTearDown(() => dir.delete(recursive: true));
        final userDb = user_db.UserDatabase.memory();
        addTearDown(userDb.close);
        final pack = await buildPack(dir);
        var now = DateTime.utc(2026, 12, 28, 12);

        final stateRepo = DataPackUpdateStateRepository(
          userDatabase: userDb,
          now: () => now,
        );
        final salt = await stateRepo.readOrCreateRolloutSalt();
        // Bucket in [50, 99]: held out at 10% and 50%, enrolled at 100%.
        final seedLate = findSeedForBucketRange(salt, 50, 99);

        late Map<String, Object?> currentManifest;
        currentManifest = signedRolloutV2Manifest(
          releaseSequence: 120,
          version: '25',
          compressedBytes: pack.compressedBytes,
          sqliteBytes: pack.sqliteBytes,
          rollout: {'percentage': 10, 'seed': seedLate},
        );
        final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(server.close);
        server.listen((request) async {
          if (request.uri.path == '/catalog/current.json') {
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentType = ContentType.json
              ..write(jsonEncode(currentManifest));
          } else if (request.uri.path == '/catalog/nationwide-v25.sqlite.gz') {
            request.response
              ..statusCode = HttpStatus.ok
              ..add(pack.compressedBytes);
          } else {
            request.response.statusCode = HttpStatus.notFound;
          }
          await request.response.close();
        });

        final installer = DataPackInstaller(
          catalogDirectory: Directory('${dir.path}/catalog'),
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
          now: () => now,
        );
        addTearDown(updater.close);

        // 10%: held out, no download, state records seq=120 pct=10
        final at10 = await updater.checkForUpdates();
        expect(at10, isEmpty);
        expect(await installer.readCurrentPointer(), isNull);
        final state10 = await stateRepo.readAcceptedManifestState('production');
        expect(state10?.releaseSequence, 120);
        expect(state10?.rolloutPercentage, 10);
        expect(state10?.rolloutSeed, seedLate);

        // 50% on SAME seq=120: accepted without replay error, still held out
        now = now.add(const Duration(seconds: 5));
        currentManifest = signedRolloutV2Manifest(
          releaseSequence: 120,
          version: '25',
          compressedBytes: pack.compressedBytes,
          sqliteBytes: pack.sqliteBytes,
          rollout: {'percentage': 50, 'seed': seedLate},
        );
        final at50 = await updater.checkForUpdates();
        expect(at50, isEmpty);
        expect(await installer.readCurrentPointer(), isNull);
        final state50 = await stateRepo.readAcceptedManifestState('production');
        expect(state50?.releaseSequence, 120);
        expect(state50?.rolloutPercentage, 50);

        // 100% (rollout omitted) on SAME seq=120: enrolled and installed!
        now = now.add(const Duration(seconds: 5));
        currentManifest = signedRolloutV2Manifest(
          releaseSequence: 120,
          version: '25',
          compressedBytes: pack.compressedBytes,
          sqliteBytes: pack.sqliteBytes,
        );
        final at100 = await updater.checkForUpdates();
        expect(at100, hasLength(1));
        expect(at100.single.status, DataPackInstallStatus.installed);
        expect((await installer.readCurrentPointer())?.version, '25');
        final state100 = await stateRepo.readAcceptedManifestState(
          'production',
        );
        expect(state100?.releaseSequence, 120);
        expect(state100?.rolloutPercentage, 100);
        expect(state100?.rolloutSeed, isNull);
      },
    );

    test(
      'rejects same-sequence rollout downgrade, seed swap, payload tamper, and sequence rollback',
      () async {
        final dir = await Directory.systemTemp.createTemp('rollout-defense-');
        addTearDown(() => dir.delete(recursive: true));
        final userDb = user_db.UserDatabase.memory();
        addTearDown(userDb.close);
        final pack = await buildPack(dir);
        final now = DateTime.utc(2026, 12, 28, 12);
        final stateRepo = DataPackUpdateStateRepository(
          userDatabase: userDb,
          now: () => now,
        );

        const seedA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        const seedB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

        final m50 = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 120,
            version: '25',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
            rollout: {'percentage': 50, 'seed': seedA},
          ),
        );
        await stateRepo.saveAcceptedManifestState(m50);

        // 1. Rollout percentage downgrade (50% -> 10%) on same seq -> REJECT
        final m10Downgrade = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 120,
            version: '25',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
            rollout: {'percentage': 10, 'seed': seedA},
          ),
        );
        await expectLater(
          stateRepo.ensureManifestCanBeAccepted(m10Downgrade),
          throwsA(isA<DataPackManifestReplayException>()),
        );

        // 2. Seed swap while raising 50% -> 80% on same seq -> REJECT
        final m80SeedSwap = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 120,
            version: '25',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
            rollout: {'percentage': 80, 'seed': seedB},
          ),
        );
        await expectLater(
          stateRepo.ensureManifestCanBeAccepted(m80SeedSwap),
          throwsA(isA<DataPackManifestReplayException>()),
        );

        // 3. Payload/metadata tamper (changed expiresAt / version) while raising 50% -> 80% -> REJECT
        final m80Tampered = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 120,
            version: '25',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
            rollout: {'percentage': 80, 'seed': seedA},
            expiresAt: '2027-03-01T00:00:00.000Z',
          ),
        );
        await expectLater(
          stateRepo.ensureManifestCanBeAccepted(m80Tampered),
          throwsA(isA<DataPackManifestReplayException>()),
        );

        // 4. Lower sequence rollback (seq=119 < 120) -> REJECT
        final mRollback = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 119,
            version: '24',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
          ),
        );
        await expectLater(
          stateRepo.ensureManifestCanBeAccepted(mRollback),
          throwsA(isA<DataPackManifestReplayException>()),
        );

        // 5. Same-sequence progression to 100% with matching invariant hash succeeds,
        //    then replaying 50% after 100% is strictly rejected.
        final m100 = DataPackManifest.fromJson(
          signedRolloutV2Manifest(
            releaseSequence: 120,
            version: '25',
            compressedBytes: pack.compressedBytes,
            sqliteBytes: pack.sqliteBytes,
          ),
        );
        await stateRepo.saveAcceptedManifestState(m100);
        await expectLater(
          stateRepo.ensureManifestCanBeAccepted(m50),
          throwsA(isA<DataPackManifestReplayException>()),
        );
      },
    );
  });
}
