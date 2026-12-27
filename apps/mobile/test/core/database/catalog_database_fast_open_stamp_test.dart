import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_opener.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_file_integrity.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart' as sqlite;

class _FakeBundledAssetBundle extends CachingAssetBundle {
  _FakeBundledAssetBundle({
    required this.indexJson,
    required this.compressedBytes,
  });

  final String indexJson;
  final Uint8List compressedBytes;
  int assetLoadCount = 0;

  @override
  Future<ByteData> load(String key) async {
    if (key == CatalogDatabaseOpener.indexAssetPath) {
      final bytes = Uint8List.fromList(utf8.encode(indexJson));
      return ByteData.sublistView(bytes);
    }
    if (key == 'assets/datapacks/nationwide.sqlite.gz') {
      assetLoadCount++;
      return ByteData.sublistView(compressedBytes);
    }
    throw StateError('Unexpected asset key: $key');
  }
}

Future<Uint8List> _createValidCatalogSqliteBytes({
  String stationId = 'station-sadang',
  bool dropRescuableTable = false,
}) async {
  final dir = await Directory.systemTemp.createTemp('easysubway-pack-seed-');
  try {
    final file = File(p.join(dir.path, 'seed.sqlite'));
    final db = CatalogDatabase.file(file);
    try {
      await db.customStatement(
        "INSERT INTO catalog_metadata(key, value) VALUES ('schemaVersion', '$catalogDatabaseSchemaVersion')",
      );
      await db.customStatement(
        "INSERT INTO stations(id, name_ko, normalized_name, latitude, longitude) "
        "VALUES ('$stationId', '사당', '사당', 37.4765, 126.9816)",
      );
    } finally {
      await db.close();
    }
    if (dropRescuableTable) {
      final raw = sqlite.sqlite3.open(file.path);
      raw.execute('DROP TABLE fare_zones');
      raw.close();
    }
    return await file.readAsBytes();
  } finally {
    await dir.delete(recursive: true);
  }
}

_FakeBundledAssetBundle _buildFakeBundle(Uint8List sqliteBytes) {
  final compressed = Uint8List.fromList(gzip.encode(sqliteBytes));
  final sqliteSha = sha256.convert(sqliteBytes).toString();
  final compressedSha = sha256.convert(compressed).toString();
  final indexJson = jsonEncode({
    'schemaVersion': 1,
    'builtAt': '2026-12-27T00:00:00.000Z',
    'qualityAsOf': '2026-12-27T00:00:00.000Z',
    'freshnessExpiresAt': '2030-01-01T00:00:00.000Z',
    'sourceSnapshotSetHash': sqliteSha,
    'schemaIdentity': 'catalog-schema-v1',
    'packs': [
      {
        'id': 'nationwide',
        'asset': 'assets/datapacks/nationwide.sqlite.gz',
        'sha256': compressedSha,
        'sqliteSha256': sqliteSha,
        'byteSize': compressed.length,
      },
    ],
  });
  return _FakeBundledAssetBundle(
    indexJson: indexJson,
    compressedBytes: compressed,
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('PackVerificationStamp', () {
    test('직렬화·역직렬화와 stat 대조는 모든 필드를 fail-closed 검증한다', () async {
      final dir = await Directory.systemTemp.createTemp('easysubway-stamp-');
      addTearDown(() => dir.delete(recursive: true));
      final file = File(p.join(dir.path, 'nationwide-v1.sqlite'));
      await file.writeAsBytes(const [1, 2, 3, 4], flush: true);
      final stat = file.statSync();
      final digest = sha256.convert(const [1, 2, 3, 4]).toString();

      final stamp = PackVerificationStamp(
        sizeBytes: stat.size,
        mtimeMs: stat.modified.millisecondsSinceEpoch,
        sha256: digest,
        schemaVersion: catalogDatabaseSchemaVersion,
        generation: 7,
      );
      await writePackVerificationStamp(file, stamp);
      final loaded = await readPackVerificationStamp(file);
      expect(loaded, isNotNull);
      expect(
        loaded!.matchesFileStat(
          stat,
          schemaVersion: catalogDatabaseSchemaVersion,
          expectedSha256: digest.toUpperCase(),
          expectedGeneration: 7,
        ),
        isTrue,
      );
      expect(
        loaded.matchesFileStat(
          stat,
          schemaVersion: catalogDatabaseSchemaVersion + 1,
          expectedSha256: digest,
          expectedGeneration: 7,
        ),
        isFalse,
      );
      expect(
        loaded.matchesFileStat(
          stat,
          schemaVersion: catalogDatabaseSchemaVersion,
          expectedSha256: 'not-a-sha',
          expectedGeneration: 7,
        ),
        isFalse,
      );
      expect(
        loaded.matchesFileStat(
          stat,
          schemaVersion: catalogDatabaseSchemaVersion,
          expectedSha256: digest,
          expectedGeneration: 8,
        ),
        isFalse,
      );
      expect(
        loaded.matchesFileStat(
          dir.statSync(),
          schemaVersion: catalogDatabaseSchemaVersion,
          expectedSha256: digest,
          expectedGeneration: 7,
        ),
        isFalse,
      );

      expect(PackVerificationStamp.tryParse('not json'), isNull);
      expect(PackVerificationStamp.tryParse('[]'), isNull);
      expect(
        PackVerificationStamp.tryParse(
          jsonEncode({
            'sizeBytes': -1,
            'mtimeMs': 1,
            'sha256': '',
            'schemaVersion': 19,
          }),
        ),
        isNull,
      );
      expect(
        PackVerificationStamp.tryParse(
          jsonEncode({
            'sizeBytes': 1,
            'mtimeMs': 1,
            'sha256': 'bad-hash',
            'schemaVersion': 19,
          }),
        ),
        isNull,
      );

      // deleteInstalledPackBaseline은 기준선과 검증 스탬프를 함께 정리한다.
      await writeInstalledPackBaseline(file, digest);
      expect(packVerificationStampFile(file).existsSync(), isTrue);
      await deleteInstalledPackBaseline(file);
      expect(packVerificationStampFile(file).existsSync(), isFalse);
      expect(installedPackBaselineFile(file).existsSync(), isFalse);
    });

    test('스탬프 경로가 디렉터리면 읽기 실패와 쓰기 실패 임시파일 정리를 안전하게 처리한다', () async {
      final dir = await Directory.systemTemp.createTemp('easysubway-stamp-fs-');
      addTearDown(() => dir.delete(recursive: true));
      final file = File(p.join(dir.path, 'pack.sqlite'));
      await file.writeAsBytes(const [1, 2, 3], flush: true);
      final stampDir = Directory(packVerificationStampFile(file).path);
      await stampDir.create();

      expect(await readPackVerificationStamp(file), isNull);
      await expectLater(
        writePackVerificationStamp(
          file,
          const PackVerificationStamp(
            sizeBytes: 3,
            mtimeMs: 1,
            sha256: '',
            schemaVersion: catalogDatabaseSchemaVersion,
          ),
        ),
        throwsA(isA<FileSystemException>()),
      );
      final leftovers = dir
          .listSync()
          .where((entity) => entity.path.endsWith('.installing'))
          .toList();
      expect(leftovers, isEmpty);
    });
  });

  group('CatalogDatabaseOpener fast-open stamp (bundled pack)', () {
    test('최초 열기 후 반복 콜드 오픈·위젯 갱신은 스탬프 히트로 SHA-256을 생략한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-bundled-fast-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);

      final firstOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final firstDb = await firstOpener.open();
      await firstDb.close();
      expect(firstOpener.openedBundledDataPack, isTrue);
      expect(firstOpener.openedWithFastOpenStamp, isFalse);
      expect(firstOpener.debugSha256Count, 0);
      expect(bundle.assetLoadCount, 1);

      // 2차 콜드 오픈 및 15분 주기 헤드리스 위젯 재오픈: 스탬프 히트
      final secondOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final secondDb = await secondOpener.open();
      await secondDb.close();
      expect(secondOpener.openedBundledDataPack, isTrue);
      expect(secondOpener.openedWithFastOpenStamp, isTrue);
      expect(secondOpener.debugSha256Count, 0);
      expect(secondOpener.debugQuickCheckCount, 0);
      expect(bundle.assetLoadCount, 1);
    });

    test('스탬프가 없거나 깨지면 전체 SHA-256 검증 후 스탬프를 복원한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-bundled-miss-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);

      final first = await CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      ).open();
      await first.close();

      final targetFile = File(
        p.join(dir.path, 'datapacks', 'nationwide.sqlite'),
      );
      await packVerificationStampFile(targetFile).writeAsString('{corrupt');

      final secondOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final second = await secondOpener.open();
      await second.close();
      expect(secondOpener.openedWithFastOpenStamp, isFalse);
      expect(secondOpener.debugSha256Count, 1);
      expect(bundle.assetLoadCount, 1);
      expect(await readPackVerificationStamp(targetFile), isNotNull);
    });

    test('동일 크기·mtime으로 변조된 번들 DB는 열기 오류 시 스탬프 폐기 후 재압축해제로 복구한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-bundled-corrupt-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);

      final first = await CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      ).open();
      await first.close();

      final targetFile = File(
        p.join(dir.path, 'datapacks', 'nationwide.sqlite'),
      );
      final originalStat = targetFile.statSync();
      final sqliteSha = sha256.convert(sqliteBytes).toString();
      // 파일 내용을 손상시킨 뒤 동일 stat으로 스탬프를 맞춰 fast-open 내부 열기 오류 폴백을 검증한다.
      await targetFile.writeAsBytes(Uint8List(originalStat.size), flush: true);
      final corruptStat = targetFile.statSync();
      await writePackVerificationStamp(
        targetFile,
        PackVerificationStamp(
          sizeBytes: corruptStat.size,
          mtimeMs: corruptStat.modified.millisecondsSinceEpoch,
          sha256: sqliteSha,
          schemaVersion: catalogDatabaseSchemaVersion,
        ),
      );

      final recoveryOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final recovered = await recoveryOpener.open();
      addTearDown(recovered.close);
      final count = await recovered
          .customSelect('SELECT COUNT(*) AS count FROM stations')
          .getSingle();

      expect(count.read<int>('count'), 1);
      expect(recoveryOpener.openedWithFastOpenStamp, isFalse);
      expect(recoveryOpener.debugSha256Count, 1);
      expect(bundle.assetLoadCount, 2);
    });

    test('스탬프 기록 중 FileSystemException이 나도 열기를 막지 않는다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-bundled-stamp-fail-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);
      final datapackDir = Directory(p.join(dir.path, 'datapacks'));
      await datapackDir.create(recursive: true);
      final targetFile = File(p.join(datapackDir.path, 'nationwide.sqlite'));
      await Directory(packVerificationStampFile(targetFile).path).create();

      final opener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final db = await opener.open();
      await db.close();
      expect(opener.openedBundledDataPack, isTrue);
    });

    test('번들 DB가 구제 DDL로 수정되면 기존 스탬프를 폐기한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-bundled-rescue-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes(
        dropRescuableTable: true,
      );
      final bundle = _buildFakeBundle(sqliteBytes);

      final opener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final db = await opener.open();
      await db.close();

      final targetFile = File(
        p.join(dir.path, 'datapacks', 'nationwide.sqlite'),
      );
      expect(packVerificationStampFile(targetFile).existsSync(), isFalse);
    });
  });

  group('CatalogDatabaseOpener fast-open stamp (installed pack)', () {
    Future<({File packFile, String digest})> writeInstalledPack({
      required Directory dir,
      required Uint8List bytes,
      required int generation,
      String version = '20261227',
    }) async {
      final catalogDir = Directory(p.join(dir.path, 'catalog'));
      await catalogDir.create(recursive: true);
      final packFile = File(
        p.join(catalogDir.path, 'nationwide-v$version.sqlite'),
      );
      await packFile.writeAsBytes(bytes, flush: true);
      final digest = sha256.convert(bytes).toString();
      await writeInstalledPackBaseline(packFile, digest);
      final pointer = File(p.join(catalogDir.path, 'current.json'));
      await pointer.writeAsString(
        jsonEncode({
          'id': 'nationwide',
          'version': version,
          'sha256': digest,
          'generation': generation,
        }),
        flush: true,
      );
      return (packFile: packFile, digest: digest);
    }

    test(
      '설치 팩은 최초 열기에서 quick_check 후 스탬프를 남기고 재오픈에서 quick_check를 생략한다',
      () async {
        final dir = await Directory.systemTemp.createTemp(
          'easysubway-installed-fast-',
        );
        addTearDown(() => dir.delete(recursive: true));
        final sqliteBytes = await _createValidCatalogSqliteBytes();
        final bundle = _buildFakeBundle(sqliteBytes);
        await writeInstalledPack(dir: dir, bytes: sqliteBytes, generation: 11);

        final firstOpener = CatalogDatabaseOpener(
          databaseDirectory: dir,
          assetBundle: bundle,
        );
        final firstDb = await firstOpener.open();
        await firstDb.close();
        expect(firstOpener.openedBundledDataPack, isFalse);
        expect(firstOpener.openedWithFastOpenStamp, isFalse);
        expect(firstOpener.debugQuickCheckCount, 1);
        expect(firstOpener.openedGeneration, 11);

        // 2차 열기(콜드 스타트·위젯 갱신): fast-open 스탬프 히트
        final secondOpener = CatalogDatabaseOpener(
          databaseDirectory: dir,
          assetBundle: bundle,
        );
        final secondDb = await secondOpener.open();
        await secondDb.close();
        expect(secondOpener.openedBundledDataPack, isFalse);
        expect(secondOpener.openedWithFastOpenStamp, isTrue);
        expect(secondOpener.debugQuickCheckCount, 0);
        expect(secondOpener.openedGeneration, 11);
      },
    );

    test('generation 변경 시 스탬프를 무효화하고 전체 quick_check를 다시 실행한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-installed-gen-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);
      final installed = await writeInstalledPack(
        dir: dir,
        bytes: sqliteBytes,
        generation: 1,
      );

      final first = await CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      ).open();
      await first.close();

      // current.json generation을 2로 변경
      final pointer = File(p.join(dir.path, 'catalog', 'current.json'));
      await pointer.writeAsString(
        jsonEncode({
          'id': 'nationwide',
          'version': '20261227',
          'sha256': installed.digest,
          'generation': 2,
        }),
        flush: true,
      );

      final secondOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final second = await secondOpener.open();
      await second.close();
      expect(secondOpener.openedWithFastOpenStamp, isFalse);
      expect(secondOpener.debugQuickCheckCount, 1);
      expect(secondOpener.openedGeneration, 2);
    });

    test('동일 크기·mtime으로 손상된 설치 팩은 스탬프 폐기 후 번들 팩으로 안전 폴백한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-installed-corrupt-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);
      final installed = await writeInstalledPack(
        dir: dir,
        bytes: sqliteBytes,
        generation: 5,
      );

      final first = await CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      ).open();
      await first.close();

      final originalStat = installed.packFile.statSync();
      await installed.packFile.writeAsBytes(
        Uint8List(originalStat.size),
        flush: true,
      );
      final corruptStat = installed.packFile.statSync();
      await writePackVerificationStamp(
        installed.packFile,
        PackVerificationStamp(
          sizeBytes: corruptStat.size,
          mtimeMs: corruptStat.modified.millisecondsSinceEpoch,
          sha256: installed.digest,
          schemaVersion: catalogDatabaseSchemaVersion,
          generation: 5,
        ),
      );

      final fallbackOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final fallbackDb = await fallbackOpener.open();
      addTearDown(fallbackDb.close);
      expect(fallbackOpener.openedBundledDataPack, isTrue);
      expect(
        packVerificationStampFile(installed.packFile).existsSync(),
        isFalse,
      );
    });

    test('fast-open 중 schemaVersion 메타가 사라진 설치 팩은 스탬프를 폐기하고 폴백한다', () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-installed-noschema-',
      );
      addTearDown(() => dir.delete(recursive: true));
      final sqliteBytes = await _createValidCatalogSqliteBytes();
      final bundle = _buildFakeBundle(sqliteBytes);
      final installed = await writeInstalledPack(
        dir: dir,
        bytes: sqliteBytes,
        generation: 6,
      );

      final first = await CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      ).open();
      await first.close();

      final raw = sqlite.sqlite3.open(installed.packFile.path);
      raw.execute("DELETE FROM catalog_metadata WHERE key = 'schemaVersion'");
      raw.close();
      // 파일 크기·mtime을 스탬프와 인위적으로 일치시켜 fast-open 내부 실패 경로를 검증한다.
      final statAfterDelete = installed.packFile.statSync();
      await writePackVerificationStamp(
        installed.packFile,
        PackVerificationStamp(
          sizeBytes: statAfterDelete.size,
          mtimeMs: statAfterDelete.modified.millisecondsSinceEpoch,
          sha256: installed.digest,
          schemaVersion: catalogDatabaseSchemaVersion,
          generation: 6,
        ),
      );

      final fallbackOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundle,
      );
      final fallbackDb = await fallbackOpener.open();
      addTearDown(fallbackDb.close);
      expect(fallbackOpener.openedBundledDataPack, isTrue);
      expect(
        packVerificationStampFile(installed.packFile).existsSync(),
        isFalse,
      );
    });
  });
}
