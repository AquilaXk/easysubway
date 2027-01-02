import 'dart:convert';
import 'dart:ffi' as ffi;
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:drift/drift.dart' show driftRuntimeOptions;
import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/app/app_endpoints.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/datapack/canonical_json.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_client.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_delta_applier.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_installer.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_manifest.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_update_state.dart';
import 'package:easysubway_mobile/core/datapack/data_pack_updater.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:sqlite3/sqlite3.dart' as sqlite;

typedef _MallocNative = ffi.Pointer<ffi.Uint8> Function(ffi.Size size);
typedef _MallocDart = ffi.Pointer<ffi.Uint8> Function(int size);
typedef _FreeNative = ffi.Void Function(ffi.Pointer<ffi.Void> ptr);
typedef _FreeDart = void Function(ffi.Pointer<ffi.Void> ptr);
typedef _ZstdCreateCCtxNative = ffi.Pointer<ffi.Void> Function();
typedef _ZstdCreateCCtxDart = ffi.Pointer<ffi.Void> Function();
typedef _ZstdFreeCCtxNative = ffi.Size Function(ffi.Pointer<ffi.Void> cctx);
typedef _ZstdFreeCCtxDart = int Function(ffi.Pointer<ffi.Void> cctx);
typedef _ZstdCompressBoundNative = ffi.Size Function(ffi.Size srcSize);
typedef _ZstdCompressBoundDart = int Function(int srcSize);
typedef _ZstdCompressUsingDictNative =
    ffi.Size Function(
      ffi.Pointer<ffi.Void> cctx,
      ffi.Pointer<ffi.Void> dst,
      ffi.Size dstCapacity,
      ffi.Pointer<ffi.Void> src,
      ffi.Size srcSize,
      ffi.Pointer<ffi.Void> dict,
      ffi.Size dictSize,
      ffi.Int compressionLevel,
    );
typedef _ZstdCompressUsingDictDart =
    int Function(
      ffi.Pointer<ffi.Void> cctx,
      ffi.Pointer<ffi.Void> dst,
      int dstCapacity,
      ffi.Pointer<ffi.Void> src,
      int srcSize,
      ffi.Pointer<ffi.Void> dict,
      int dictSize,
      int compressionLevel,
    );
typedef _ZstdIsErrorNative = ffi.UnsignedInt Function(ffi.Size code);
typedef _ZstdIsErrorDart = int Function(int code);

/// Generates a real `zstd-dictionary-v1` delta patch using `libzstd`
/// (byte-identical codec to `tools/datapack/lib/pack-delta.mjs`).
Uint8List _createZstdDictionaryPatch(
  Uint8List baseBytes,
  Uint8List targetBytes, {
  int level = 10,
}) {
  final zstdLib = tryOpenZstdLibrary(defaultZstdLibraryCandidates);
  if (zstdLib == null) {
    throw StateError('libzstd must be available on host for delta patch tests');
  }
  final processLib = ffi.DynamicLibrary.process();
  final malloc = processLib.lookupFunction<_MallocNative, _MallocDart>(
    'malloc',
  );
  final free = processLib.lookupFunction<_FreeNative, _FreeDart>('free');
  final createCCtx = zstdLib
      .lookupFunction<_ZstdCreateCCtxNative, _ZstdCreateCCtxDart>(
        'ZSTD_createCCtx',
      );
  final freeCCtx = zstdLib
      .lookupFunction<_ZstdFreeCCtxNative, _ZstdFreeCCtxDart>('ZSTD_freeCCtx');
  final compressBound = zstdLib
      .lookupFunction<_ZstdCompressBoundNative, _ZstdCompressBoundDart>(
        'ZSTD_compressBound',
      );
  final compressUsingDict = zstdLib
      .lookupFunction<_ZstdCompressUsingDictNative, _ZstdCompressUsingDictDart>(
        'ZSTD_compress_usingDict',
      );
  final isError = zstdLib.lookupFunction<_ZstdIsErrorNative, _ZstdIsErrorDart>(
    'ZSTD_isError',
  );

  final bound = compressBound(targetBytes.length) + 128;
  final basePtr = malloc(baseBytes.length);
  final targetPtr = malloc(targetBytes.length);
  final dstPtr = malloc(bound);
  final cctx = createCCtx();
  try {
    basePtr.asTypedList(baseBytes.length).setAll(0, baseBytes);
    targetPtr.asTypedList(targetBytes.length).setAll(0, targetBytes);
    final written = compressUsingDict(
      cctx,
      dstPtr.cast(),
      bound,
      targetPtr.cast(),
      targetBytes.length,
      basePtr.cast(),
      baseBytes.length,
      level,
    );
    if (isError(written) != 0) {
      throw StateError('ZSTD_compress_usingDict failed with code $written');
    }
    return Uint8List.fromList(dstPtr.asTypedList(written));
  } finally {
    freeCCtx(cctx);
    free(dstPtr.cast());
    free(targetPtr.cast());
    free(basePtr.cast());
  }
}

Uint8List _createValidCatalogSqliteBytes(
  Directory tempDir,
  String name, {
  required List<(String id, String nameKo)> extraStations,
}) {
  final file = File('${tempDir.path}/$name.sqlite');
  final db = sqlite.sqlite3.open(file.path);
  try {
    db.execute('PRAGMA user_version = $catalogDatabaseSchemaVersion;');
    db.execute(
      'CREATE TABLE catalog_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
    );
    db.execute(
      "INSERT INTO catalog_metadata (key, value) VALUES ('schemaVersion', '1');",
    );
    db.execute(
      'CREATE TABLE stations (id TEXT PRIMARY KEY, name_ko TEXT NOT NULL, region TEXT NOT NULL);',
    );
    final insert = db.prepare(
      'INSERT INTO stations (id, name_ko, region) VALUES (?, ?, ?);',
    );
    for (var i = 0; i < 400; i++) {
      insert.execute([
        'station-${i.toString().padLeft(4, '0')}',
        '테스트역-$i-서울지하철데이터패딩문자열',
        '수도권',
      ]);
    }
    for (final (id, nameKo) in extraStations) {
      insert.execute([id, nameKo, '수도권']);
    }
    insert.close();
  } finally {
    db.close();
  }
  return file.readAsBytesSync();
}

Map<String, Object?> _fixturePackEntry({
  required String id,
  required String version,
  required String url,
  required Uint8List compressedBytes,
  required Uint8List sqliteBytes,
}) {
  final compressedSha = sha256.convert(compressedBytes).toString();
  final sqliteSha = sha256.convert(sqliteBytes).toString();
  final sizeBytes = compressedBytes.length;
  final packSigPayload = '$id:$version:$compressedSha:$sqliteSha:$sizeBytes';
  return {
    'id': id,
    'version': version,
    'artifactKind': 'fixture',
    'url': url,
    'sha256': compressedSha,
    'sqliteSha256': sqliteSha,
    'sizeBytes': sizeBytes,
    'signature': {
      'algorithm': 'sha256-pack-manifest-v2',
      'value': sha256.convert(utf8.encode(packSigPayload)).toString(),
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
      'stationCount': 400,
      'facilityCoverageRatio': 1.0,
      'edgeCount': 10,
      'unknownAccessibilityRatio': 0.0,
    },
    'representativeRouteRegressions': const <Object?>[],
    'representativeRouteRegressionSignature': {
      'algorithm': 'sha256-route-regression-v1',
      'value': '0' * 64,
    },
    'schemaVersion': '1',
    'requiredTables': ['catalog_metadata', 'stations'],
    'minimumTableRows': {'stations': 400},
  };
}

Map<String, Object?> _signedV2Manifest({
  required int releaseSequence,
  required List<Map<String, Object?>> packs,
  List<Map<String, Object?>>? deltas,
  String channel = 'production',
  String publishedAt = '2026-12-27T00:00:00.000Z',
  String expiresAt = '2027-01-27T00:00:00.000Z',
}) {
  final body = <String, Object?>{
    'manifestVersion': 2,
    'channel': channel,
    'releaseSequence': releaseSequence,
    'publishedAt': publishedAt,
    'expiresAt': expiresAt,
    'keyId': 'fixture-key-1',
    'ttlSeconds': 60,
    'activePack': {'id': packs.first['id'], 'version': packs.first['version']},
    'packs': packs,
    'deltas': ?deltas,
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

class _StubDeltaApplier implements DataPackDeltaApplier {
  _StubDeltaApplier(this._handler);

  final Future<DataPackDeltaApplyResult> Function({
    required File basePackFile,
    required File patchFile,
    required File outputFile,
    required DataPackDeltaEntry delta,
  })
  _handler;

  @override
  Future<DataPackDeltaApplyResult> applyDelta({
    required File basePackFile,
    required File patchFile,
    required File outputFile,
    required DataPackDeltaEntry delta,
  }) => _handler(
    basePackFile: basePackFile,
    patchFile: patchFile,
    outputFile: outputFile,
    delta: delta,
  );
}

void main() {
  setUpAll(() {
    driftRuntimeOptions.dontWarnAboutMultipleDatabases = true;
  });

  group('DataPackManifest optional deltas[] parsing', () {
    test('omitted deltas remains backward-compatible with empty list', () {
      final tempDir = Directory.systemTemp.createTempSync('delta-manifest-');
      addTearDown(() => tempDir.deleteSync(recursive: true));
      final sqliteBytes = _createValidCatalogSqliteBytes(
        tempDir,
        'v1',
        extraStations: const [],
      );
      final gzBytes = Uint8List.fromList(gzip.encode(sqliteBytes));
      final manifest = DataPackManifest.fromJson(
        _signedV2Manifest(
          releaseSequence: 10,
          packs: [
            _fixturePackEntry(
              id: 'nationwide',
              version: '10',
              url: 'catalog/nationwide-v10.sqlite.gz',
              compressedBytes: gzBytes,
              sqliteBytes: sqliteBytes,
            ),
          ],
        ),
      );
      expect(manifest.deltas, isEmpty);
    });

    test('parses valid deltas[] entries and rejects malformed inputs', () {
      final tempDir = Directory.systemTemp.createTempSync('delta-manifest-2-');
      addTearDown(() => tempDir.deleteSync(recursive: true));
      final sqliteBytes = _createValidCatalogSqliteBytes(
        tempDir,
        'v2',
        extraStations: const [],
      );
      final gzBytes = Uint8List.fromList(gzip.encode(sqliteBytes));
      final pack = _fixturePackEntry(
        id: 'nationwide',
        version: '11',
        url: 'catalog/nationwide-v11.sqlite.gz',
        compressedBytes: gzBytes,
        sqliteBytes: sqliteBytes,
      );

      final valid = DataPackManifest.fromJson(
        _signedV2Manifest(
          releaseSequence: 11,
          packs: [pack],
          deltas: [
            {
              'fromReleaseSequence': 10,
              'fromPackSha256': 'a' * 64,
              'patchPath': 'catalog/deltas/nationwide-10-to-11.zst',
              'patchSha256': 'b' * 64,
              'patchSizeBytes': 1024,
              'targetPackSha256': 'c' * 64,
            },
            {
              'fromReleaseSequence': 9,
              'fromPackSha256': 'd' * 64,
              'patchPath': 'catalog/deltas/nationwide-9-to-11.zst',
              'patchSha256': 'e' * 64,
              'patchSizeBytes': 2048,
              'targetPackSha256': 'f' * 64,
              'codec': 'zstd-patch-from-cli-v1',
            },
          ],
        ),
      );
      expect(valid.deltas, hasLength(2));
      expect(valid.deltas.first.fromReleaseSequence, 10);
      expect(valid.deltas.first.codec, defaultDataPackDeltaCodec);
      expect(valid.deltas.last.codec, 'zstd-patch-from-cli-v1');

      // Non-list deltas
      expect(
        () => DataPackManifest.fromJson({
          ..._signedV2Manifest(releaseSequence: 11, packs: [pack]),
          'deltas': 'not-a-list',
        }),
        throwsFormatException,
      );

      // Too many deltas (>32)
      final tooMany = List.generate(
        maxManifestDeltaEntries + 1,
        (i) => {
          'fromReleaseSequence': i + 1,
          'fromPackSha256': 'a' * 64,
          'patchPath': 'catalog/deltas/p$i.zst',
          'patchSha256': 'b' * 64,
          'patchSizeBytes': 128,
          'targetPackSha256': 'c' * 64,
        },
      );
      expect(
        () => DataPackManifest.fromJson(
          _signedV2Manifest(
            releaseSequence: 11,
            packs: [pack],
            deltas: tooMany,
          ),
        ),
        throwsFormatException,
      );

      // Non-map delta entry
      expect(
        () => DataPackManifest.fromJson(
          _signedV2Manifest(releaseSequence: 11, packs: [pack])
            ..['deltas'] = ['invalid'],
        ),
        throwsFormatException,
      );

      // Invalid codec
      expect(
        () => DataPackDeltaEntry.fromJson({
          'fromReleaseSequence': 10,
          'fromPackSha256': 'a' * 64,
          'patchPath': 'catalog/deltas/p.zst',
          'patchSha256': 'b' * 64,
          'patchSizeBytes': 128,
          'targetPackSha256': 'c' * 64,
          'codec': 'unknown-codec',
        }),
        throwsFormatException,
      );

      // Invalid sha256
      expect(
        () => DataPackDeltaEntry.fromJson({
          'fromReleaseSequence': 10,
          'fromPackSha256': 'NOT_HEX',
          'patchPath': 'catalog/deltas/p.zst',
          'patchSha256': 'b' * 64,
          'patchSizeBytes': 128,
          'targetPackSha256': 'c' * 64,
        }),
        throwsFormatException,
      );

      // Path traversal rejected
      expect(
        () => DataPackDeltaEntry.fromJson({
          'fromReleaseSequence': 10,
          'fromPackSha256': 'a' * 64,
          'patchPath': '../escape.zst',
          'patchSha256': 'b' * 64,
          'patchSizeBytes': 128,
          'targetPackSha256': 'c' * 64,
        }),
        throwsFormatException,
      );
    });
  });

  group('ZstdFfiDataPackDeltaApplier', () {
    test(
      'applies valid zstd dictionary patch and covers all fail-closed checks',
      () async {
        final dir = await Directory.systemTemp.createTemp(
          'zstd-delta-applier-',
        );
        addTearDown(() => dir.delete(recursive: true));

        final v1Bytes = _createValidCatalogSqliteBytes(
          dir,
          'v1',
          extraStations: const [],
        );
        final v2Bytes = _createValidCatalogSqliteBytes(
          dir,
          'v2',
          extraStations: const [('station-9001', '신규델타역')],
        );
        final patchBytes = _createZstdDictionaryPatch(v1Bytes, v2Bytes);
        expect(patchBytes.length, lessThan(v2Bytes.length ~/ 3));

        final baseFile = File('${dir.path}/base.sqlite')
          ..writeAsBytesSync(v1Bytes);
        final patchFile = File('${dir.path}/delta.zst')
          ..writeAsBytesSync(patchBytes);
        final outFile = File('${dir.path}/out.sqlite');

        final delta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: sha256.convert(v1Bytes).toString(),
          patchPath: Uri.parse('catalog/deltas/1-to-2.zst'),
          patchSha256: sha256.convert(patchBytes).toString(),
          patchSizeBytes: patchBytes.length,
          targetPackSha256: sha256.convert(v2Bytes).toString(),
        );

        final applier = ZstdFfiDataPackDeltaApplier();
        final ok = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(ok, isA<DataPackDeltaApplySuccess>());
        final success = ok as DataPackDeltaApplySuccess;
        expect(success.targetSha256, delta.targetPackSha256);
        expect(success.targetSizeBytes, v2Bytes.length);
        expect(outFile.readAsBytesSync(), equals(v2Bytes));

        // Unsupported codec
        final badCodec = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: DataPackDeltaEntry(
            fromReleaseSequence: 1,
            fromPackSha256: delta.fromPackSha256,
            patchPath: delta.patchPath,
            patchSha256: delta.patchSha256,
            patchSizeBytes: delta.patchSizeBytes,
            targetPackSha256: delta.targetPackSha256,
            codec: 'unsupported',
          ),
        );
        expect(
          (badCodec as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.unsupportedCodec,
        );

        // Missing base file
        final missingBase = await applier.applyDelta(
          basePackFile: File('${dir.path}/missing.sqlite'),
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (missingBase as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.baseMissing,
        );

        // Base limit exceeded
        final tinyBaseCap = ZstdFfiDataPackDeltaApplier(maxBasePackBytes: 16);
        final baseOverCap = await tinyBaseCap.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (baseOverCap as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.baseLimitExceeded,
        );

        // Missing patch file
        final missingPatch = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: File('${dir.path}/missing.zst'),
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (missingPatch as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.patchMissing,
        );

        // Patch limit exceeded
        final tinyPatchCap = ZstdFfiDataPackDeltaApplier(maxPatchBytes: 4);
        final patchOverCap = await tinyPatchCap.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (patchOverCap as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.patchLimitExceeded,
        );

        // Patch size mismatch
        final wrongSizeDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: delta.fromPackSha256,
          patchPath: delta.patchPath,
          patchSha256: delta.patchSha256,
          patchSizeBytes: delta.patchSizeBytes + 1,
          targetPackSha256: delta.targetPackSha256,
        );
        final patchSizeMismatch = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: wrongSizeDelta,
        );
        expect(
          (patchSizeMismatch as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.patchSizeMismatch,
        );

        // Base SHA-256 mismatch
        final wrongBaseDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: '0' * 64,
          patchPath: delta.patchPath,
          patchSha256: delta.patchSha256,
          patchSizeBytes: delta.patchSizeBytes,
          targetPackSha256: delta.targetPackSha256,
        );
        final baseMismatch = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: wrongBaseDelta,
        );
        expect(
          (baseMismatch as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.baseSha256Mismatch,
        );

        // Patch SHA-256 mismatch
        final wrongPatchShaDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: delta.fromPackSha256,
          patchPath: delta.patchPath,
          patchSha256: '0' * 64,
          patchSizeBytes: delta.patchSizeBytes,
          targetPackSha256: delta.targetPackSha256,
        );
        final patchMismatch = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: wrongPatchShaDelta,
        );
        expect(
          (patchMismatch as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.patchSha256Mismatch,
        );

        // Codec unavailable (libzstd missing)
        final noLibApplier = ZstdFfiDataPackDeltaApplier(
          libraryCandidates: const ['nonexistent_zstd_library_for_test.so'],
        );
        final unavailable = await noLibApplier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (unavailable as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.codecUnavailable,
        );

        // Output limit exceeded (decompression bomb defense)
        final smallOutCap = ZstdFfiDataPackDeltaApplier(
          maxOutputBytes: v2Bytes.length - 1,
        );
        final outputOverCap = await smallOutCap.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: delta,
        );
        expect(
          (outputOverCap as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.outputLimitExceeded,
        );

        // Invalid Zstd frame header
        final garbage = Uint8List.fromList(
          utf8.encode('not-a-valid-zstd-frame'),
        );
        final garbageFile = File('${dir.path}/garbage.zst')
          ..writeAsBytesSync(garbage);
        final garbageDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: delta.fromPackSha256,
          patchPath: delta.patchPath,
          patchSha256: sha256.convert(garbage).toString(),
          patchSizeBytes: garbage.length,
          targetPackSha256: delta.targetPackSha256,
        );
        final invalidHeader = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: garbageFile,
          outputFile: outFile,
          delta: garbageDelta,
        );
        expect(
          (invalidHeader as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.decompressFailed,
        );

        // Corrupted compressed payload with intact zstd header -> decompressFailed
        final tampered = Uint8List.fromList(patchBytes);
        tampered[tampered.length - 1] ^= 0xff;
        tampered[tampered.length - 2] ^= 0xff;
        final tamperedFile = File('${dir.path}/tampered.zst')
          ..writeAsBytesSync(tampered);
        final tamperedDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: delta.fromPackSha256,
          patchPath: delta.patchPath,
          patchSha256: sha256.convert(tampered).toString(),
          patchSizeBytes: tampered.length,
          targetPackSha256: delta.targetPackSha256,
        );
        final corruptStream = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: tamperedFile,
          outputFile: outFile,
          delta: tamperedDelta,
        );
        expect(
          (corruptStream as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.decompressFailed,
        );

        // Target SHA-256 mismatch after valid decompression
        final wrongTargetDelta = DataPackDeltaEntry(
          fromReleaseSequence: 1,
          fromPackSha256: delta.fromPackSha256,
          patchPath: delta.patchPath,
          patchSha256: delta.patchSha256,
          patchSizeBytes: delta.patchSizeBytes,
          targetPackSha256: '0' * 64,
        );
        final targetMismatch = await applier.applyDelta(
          basePackFile: baseFile,
          patchFile: patchFile,
          outputFile: outFile,
          delta: wrongTargetDelta,
        );
        expect(
          (targetMismatch as DataPackDeltaApplyFailure).reason,
          DataPackDeltaFailureReason.targetSha256Mismatch,
        );
      },
    );
  });

  group('DataPackUpdater delta download & fail-closed full fallback', () {
    Future<
      ({
        Directory dir,
        Directory catalogDir,
        user_db.UserDatabase userDb,
        DataPackInstaller installer,
        Uint8List v1Sqlite,
        Uint8List v2Sqlite,
        Uint8List v2Gz,
        Uint8List patchBytes,
      })
    >
    prepareFixture(String prefix) async {
      final dir = await Directory.systemTemp.createTemp(prefix);
      addTearDown(() => dir.delete(recursive: true));
      final userDb = user_db.UserDatabase.memory();
      addTearDown(userDb.close);
      final catalogDir = Directory('${dir.path}/catalog')
        ..createSync(recursive: true);
      final v1Sqlite = _createValidCatalogSqliteBytes(
        dir,
        'base-v1',
        extraStations: const [],
      );
      final v2Sqlite = _createValidCatalogSqliteBytes(
        dir,
        'target-v2',
        extraStations: const [('station-9999', '델타추가역')],
      );
      final v2Gz = Uint8List.fromList(gzip.encode(v2Sqlite));
      final patchBytes = _createZstdDictionaryPatch(v1Sqlite, v2Sqlite);

      final v1File = File('${catalogDir.path}/nationwide-v1.sqlite')
        ..writeAsBytesSync(v1Sqlite);
      final v1Sha = sha256.convert(v1Sqlite).toString();
      await File('${catalogDir.path}/current.json').writeAsString(
        jsonEncode({
          'id': 'nationwide',
          'version': '1',
          'path': v1File.path,
          'sha256': v1Sha,
          'generation': 1,
        }),
      );
      final installer = DataPackInstaller(
        catalogDirectory: catalogDir,
        userDatabase: userDb,
      );
      return (
        dir: dir,
        catalogDir: catalogDir,
        userDb: userDb,
        installer: installer,
        v1Sqlite: v1Sqlite,
        v2Sqlite: v2Sqlite,
        v2Gz: v2Gz,
        patchBytes: patchBytes,
      );
    }

    test(
      'downloads and applies delta patch without requesting full pack and notifies activation',
      () async {
        final fx = await prepareFixture('updater-delta-hit-');
        final requestedPaths = <String>[];
        final v1Sha = sha256.convert(fx.v1Sqlite).toString();
        final v2Sha = sha256.convert(fx.v2Sqlite).toString();
        final patchSha = sha256.convert(fx.patchBytes).toString();

        final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(server.close);
        server.listen((request) async {
          requestedPaths.add(request.uri.path);
          if (request.uri.path == '/catalog/current.json') {
            final manifest = _signedV2Manifest(
              releaseSequence: 2,
              packs: [
                _fixturePackEntry(
                  id: 'nationwide',
                  version: '2',
                  url: 'catalog/nationwide-v2.sqlite.gz',
                  compressedBytes: fx.v2Gz,
                  sqliteBytes: fx.v2Sqlite,
                ),
              ],
              deltas: [
                {
                  'fromReleaseSequence': 1,
                  'fromPackSha256': v1Sha,
                  'patchPath': 'catalog/deltas/v1-to-v2.zst',
                  'patchSha256': patchSha,
                  'patchSizeBytes': fx.patchBytes.length,
                  'targetPackSha256': v2Sha,
                },
              ],
            );
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentType = ContentType.json
              ..write(jsonEncode(manifest));
            await request.response.close();
            return;
          }
          if (request.uri.path == '/catalog/deltas/v1-to-v2.zst') {
            request.response
              ..statusCode = HttpStatus.ok
              ..headers.contentLength = fx.patchBytes.length
              ..add(fx.patchBytes);
            await request.response.close();
            return;
          }
          request.response.statusCode = HttpStatus.notFound;
          await request.response.close();
        });

        InstalledDataPackPointer? activatedPointer;
        final stateRepo = DataPackUpdateStateRepository(
          userDatabase: fx.userDb,
          now: () => DateTime.utc(2026, 12, 27, 12),
        );
        final updater = DataPackUpdater(
          client: DataPackClient(
            manifestUri: Uri.parse(
              'http://${server.address.host}:${server.port}/catalog/current.json',
            ),
            stateRepository: stateRepo,
            now: () => DateTime.utc(2026, 12, 27, 12),
          ),
          installer: fx.installer,
          now: () => DateTime.utc(2026, 12, 27, 12),
          onCurrentPointerActivated: (pointer) async {
            activatedPointer = pointer;
          },
        );
        addTearDown(updater.close);

        final results = await updater.checkForUpdates();
        expect(results, hasLength(1));
        expect(results.single.status, DataPackInstallStatus.installed);
        expect(requestedPaths, [
          '/catalog/current.json',
          '/catalog/deltas/v1-to-v2.zst',
        ]);
        expect(
          requestedPaths,
          isNot(contains('/catalog/nationwide-v2.sqlite.gz')),
        );
        expect(activatedPointer?.version, '2');
        expect(activatedPointer?.sha256, v2Sha);
        expect(activatedPointer?.generation, 2);
        final installedBytes = File(activatedPointer!.path).readAsBytesSync();
        expect(installedBytes, equals(fx.v2Sqlite));
      },
    );

    test('falls back to full pack on corrupted/hash-mismatched delta', () async {
      final fx = await prepareFixture('updater-delta-corrupt-');
      final requestedPaths = <String>[];
      final v1Sha = sha256.convert(fx.v1Sqlite).toString();
      final v2Sha = sha256.convert(fx.v2Sqlite).toString();
      final patchSha = sha256.convert(fx.patchBytes).toString();
      final corruptedPatch = Uint8List.fromList(fx.patchBytes);
      corruptedPatch[0] ^= 0xff;

      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(server.close);
      server.listen((request) async {
        requestedPaths.add(request.uri.path);
        if (request.uri.path == '/catalog/current.json') {
          final manifest = _signedV2Manifest(
            releaseSequence: 2,
            packs: [
              _fixturePackEntry(
                id: 'nationwide',
                version: '2',
                url: 'catalog/nationwide-v2.sqlite.gz',
                compressedBytes: fx.v2Gz,
                sqliteBytes: fx.v2Sqlite,
              ),
            ],
            deltas: [
              {
                'fromReleaseSequence': 1,
                'fromPackSha256': v1Sha,
                'patchPath': 'catalog/deltas/v1-to-v2.zst',
                'patchSha256': patchSha,
                'patchSizeBytes': fx.patchBytes.length,
                'targetPackSha256': v2Sha,
              },
            ],
          );
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentType = ContentType.json
            ..write(jsonEncode(manifest));
          await request.response.close();
          return;
        }
        if (request.uri.path == '/catalog/deltas/v1-to-v2.zst') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentLength = corruptedPatch.length
            ..add(corruptedPatch);
          await request.response.close();
          return;
        }
        if (request.uri.path == '/catalog/nationwide-v2.sqlite.gz') {
          request.response
            ..statusCode = HttpStatus.ok
            ..headers.contentLength = fx.v2Gz.length
            ..add(fx.v2Gz);
          await request.response.close();
          return;
        }
        request.response.statusCode = HttpStatus.notFound;
        await request.response.close();
      });

      final updater = DataPackUpdater(
        client: DataPackClient(
          manifestUri: Uri.parse(
            'http://${server.address.host}:${server.port}/catalog/current.json',
          ),
          stateRepository: DataPackUpdateStateRepository(
            userDatabase: fx.userDb,
            now: () => DateTime.utc(2026, 12, 27, 12),
          ),
          now: () => DateTime.utc(2026, 12, 27, 12),
        ),
        installer: fx.installer,
        now: () => DateTime.utc(2026, 12, 27, 12),
      );
      addTearDown(updater.close);

      final results = await updater.checkForUpdates();
      expect(results.single.status, DataPackInstallStatus.installed);
      expect(requestedPaths, [
        '/catalog/current.json',
        '/catalog/deltas/v1-to-v2.zst',
        '/catalog/nationwide-v2.sqlite.gz',
      ]);
    });

    test(
      'rejects oversized delta (cap, Content-Length, streamed bytes, >= full size) and falls back cleanly',
      () async {
        // 1. Declared patchSizeBytes exceeds maxDeltaPatchBytes -> skips delta immediately
        final fx1 = await prepareFixture('updater-delta-overcap-');
        final paths1 = <String>[];
        final v1Sha = sha256.convert(fx1.v1Sqlite).toString();
        final v2Sha = sha256.convert(fx1.v2Sqlite).toString();
        final patchSha = sha256.convert(fx1.patchBytes).toString();

        final server1 = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(server1.close);
        server1.listen((request) async {
          paths1.add(request.uri.path);
          if (request.uri.path == '/catalog/current.json') {
            request.response
              ..statusCode = HttpStatus.ok
              ..write(
                jsonEncode(
                  _signedV2Manifest(
                    releaseSequence: 2,
                    packs: [
                      _fixturePackEntry(
                        id: 'nationwide',
                        version: '2',
                        url: 'catalog/nationwide-v2.sqlite.gz',
                        compressedBytes: fx1.v2Gz,
                        sqliteBytes: fx1.v2Sqlite,
                      ),
                    ],
                    deltas: [
                      // Non-matching delta first to exercise skip branch
                      {
                        'fromReleaseSequence': 1,
                        'fromPackSha256': '0' * 64,
                        'patchPath': 'catalog/deltas/other.zst',
                        'patchSha256': patchSha,
                        'patchSizeBytes': 128,
                        'targetPackSha256': v2Sha,
                      },
                      // Matching delta larger than maxDeltaPatchBytes
                      {
                        'fromReleaseSequence': 1,
                        'fromPackSha256': v1Sha,
                        'patchPath': 'catalog/deltas/too-large.zst',
                        'patchSha256': patchSha,
                        'patchSizeBytes': fx1.patchBytes.length,
                        'targetPackSha256': v2Sha,
                      },
                    ],
                  ),
                ),
              );
            await request.response.close();
            return;
          }
          request.response
            ..statusCode = HttpStatus.ok
            ..add(fx1.v2Gz);
          await request.response.close();
        });

        final updater1 = DataPackUpdater(
          client: DataPackClient(
            manifestUri: Uri.parse(
              'http://${server1.address.host}:${server1.port}/catalog/current.json',
            ),
            stateRepository: DataPackUpdateStateRepository(
              userDatabase: fx1.userDb,
              now: () => DateTime.utc(2026, 12, 27, 12),
            ),
            now: () => DateTime.utc(2026, 12, 27, 12),
          ),
          installer: fx1.installer,
          maxDeltaPatchBytes: fx1.patchBytes.length - 1,
          now: () => DateTime.utc(2026, 12, 27, 12),
        );
        addTearDown(updater1.close);
        final res1 = await updater1.checkForUpdates();
        expect(res1.single.status, DataPackInstallStatus.installed);
        expect(paths1, [
          '/catalog/current.json',
          '/catalog/nationwide-v2.sqlite.gz',
        ]);

        // 2. Server returns Content-Length > declared patchSizeBytes, then chunked overflow, then HTTP 500
        for (final mode in [
          'contentLengthOverflow',
          'streamOverflow',
          'http500',
          'deltaSizeGeFull',
        ]) {
          final fx = await prepareFixture('updater-delta-$mode-');
          final reqPaths = <String>[];
          final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
          addTearDown(server.close);
          server.listen((request) async {
            reqPaths.add(request.uri.path);
            if (request.uri.path == '/catalog/current.json') {
              final declaredSize = mode == 'deltaSizeGeFull'
                  ? fx.v2Gz.length
                  : fx.patchBytes.length;
              request.response
                ..statusCode = HttpStatus.ok
                ..write(
                  jsonEncode(
                    _signedV2Manifest(
                      releaseSequence: 2,
                      packs: [
                        _fixturePackEntry(
                          id: 'nationwide',
                          version: '2',
                          url: 'catalog/nationwide-v2.sqlite.gz',
                          compressedBytes: fx.v2Gz,
                          sqliteBytes: fx.v2Sqlite,
                        ),
                      ],
                      deltas: [
                        {
                          'fromReleaseSequence': 1,
                          'fromPackSha256': sha256
                              .convert(fx.v1Sqlite)
                              .toString(),
                          'patchPath': 'catalog/deltas/v1-to-v2.zst',
                          'patchSha256': sha256
                              .convert(fx.patchBytes)
                              .toString(),
                          'patchSizeBytes': declaredSize,
                          'targetPackSha256': sha256
                              .convert(fx.v2Sqlite)
                              .toString(),
                        },
                      ],
                    ),
                  ),
                );
              await request.response.close();
              return;
            }
            if (request.uri.path == '/catalog/deltas/v1-to-v2.zst') {
              if (mode == 'http500') {
                request.response.statusCode = HttpStatus.internalServerError;
                await request.response.close();
                return;
              }
              final oversized = Uint8List(fx.patchBytes.length + 64);
              if (mode == 'contentLengthOverflow') {
                request.response
                  ..statusCode = HttpStatus.ok
                  ..headers.contentLength = oversized.length
                  ..add(oversized);
                await request.response.close();
                return;
              }
              // Chunked transfer with unknown Content-Length exceeding patchSizeBytes
              request.response
                ..statusCode = HttpStatus.ok
                ..headers.chunkedTransferEncoding = true
                ..add(oversized);
              await request.response.close();
              return;
            }
            request.response
              ..statusCode = HttpStatus.ok
              ..add(fx.v2Gz);
            await request.response.close();
          });

          final updater = DataPackUpdater(
            client: DataPackClient(
              manifestUri: Uri.parse(
                'http://${server.address.host}:${server.port}/catalog/current.json',
              ),
              stateRepository: DataPackUpdateStateRepository(
                userDatabase: fx.userDb,
                now: () => DateTime.utc(2026, 12, 27, 12),
              ),
              now: () => DateTime.utc(2026, 12, 27, 12),
            ),
            installer: fx.installer,
            now: () => DateTime.utc(2026, 12, 27, 12),
          );
          addTearDown(updater.close);
          final res = await updater.checkForUpdates();
          expect(res.single.status, DataPackInstallStatus.installed);
          expect(reqPaths, contains('/catalog/nationwide-v2.sqlite.gz'));
        }
      },
    );

    test(
      'falls back to full pack when delta applier throws, returns invalid sqlite, or base pack missing',
      () async {
        // 1. Applier produces non-sqlite file matching fake target -> installer rejects -> fallback to full
        for (final mode in [
          'applierRejectSqlite',
          'applierThrows',
          'baseMissing',
          'baseNoSha',
          'streamError',
        ]) {
          final fx = await prepareFixture('updater-delta-edge-$mode-');
          final reqPaths = <String>[];
          if (mode == 'baseMissing') {
            File('${fx.catalogDir.path}/nationwide-v1.sqlite').deleteSync();
          } else if (mode == 'baseNoSha') {
            await File('${fx.catalogDir.path}/current.json').writeAsString(
              jsonEncode({
                'id': 'nationwide',
                'version': '1',
                'path': '${fx.catalogDir.path}/nationwide-v1.sqlite',
              }),
            );
          }
          final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
          addTearDown(server.close);
          server.listen((request) async {
            reqPaths.add(request.uri.path);
            if (request.uri.path == '/catalog/current.json') {
              request.response
                ..statusCode = HttpStatus.ok
                ..write(
                  jsonEncode(
                    _signedV2Manifest(
                      releaseSequence: 2,
                      packs: [
                        _fixturePackEntry(
                          id: 'nationwide',
                          version: '2',
                          url: 'catalog/nationwide-v2.sqlite.gz',
                          compressedBytes: fx.v2Gz,
                          sqliteBytes: fx.v2Sqlite,
                        ),
                      ],
                      deltas: [
                        {
                          'fromReleaseSequence': 1,
                          'fromPackSha256': sha256
                              .convert(fx.v1Sqlite)
                              .toString(),
                          'patchPath': 'catalog/deltas/v1-to-v2.zst',
                          'patchSha256': sha256
                              .convert(fx.patchBytes)
                              .toString(),
                          'patchSizeBytes': fx.patchBytes.length,
                          'targetPackSha256': sha256
                              .convert(fx.v2Sqlite)
                              .toString(),
                        },
                      ],
                    ),
                  ),
                );
              await request.response.close();
              return;
            }
            if (request.uri.path == '/catalog/deltas/v1-to-v2.zst') {
              if (mode == 'streamError') {
                final socket = await request.response.detachSocket(
                  writeHeaders: false,
                );
                socket.write(
                  'HTTP/1.1 200 OK\r\nContent-Length: ${fx.patchBytes.length}\r\n\r\nabcd',
                );
                await socket.flush();
                socket.destroy();
                return;
              }
              request.response
                ..statusCode = HttpStatus.ok
                ..add(fx.patchBytes);
              await request.response.close();
              return;
            }
            request.response
              ..statusCode = HttpStatus.ok
              ..add(fx.v2Gz);
            await request.response.close();
          });

          final applier = switch (mode) {
            'applierRejectSqlite' => _StubDeltaApplier(({
              required basePackFile,
              required patchFile,
              required outputFile,
              required delta,
            }) async {
              await outputFile.writeAsString('not-a-valid-sqlite-file');
              return DataPackDeltaApplySuccess(
                targetFile: outputFile,
                targetSha256: delta.targetPackSha256,
                targetSizeBytes: 23,
              );
            }),
            'applierThrows' => _StubDeltaApplier(({
              required basePackFile,
              required patchFile,
              required outputFile,
              required delta,
            }) async {
              throw StateError('simulated applier crash');
            }),
            _ => null,
          };

          final updater = DataPackUpdater(
            client: DataPackClient(
              manifestUri: Uri.parse(
                'http://${server.address.host}:${server.port}/catalog/current.json',
              ),
              stateRepository: DataPackUpdateStateRepository(
                userDatabase: fx.userDb,
                now: () => DateTime.utc(2026, 12, 27, 12),
              ),
              now: () => DateTime.utc(2026, 12, 27, 12),
            ),
            installer: fx.installer,
            deltaApplier: applier,
            now: () => DateTime.utc(2026, 12, 27, 12),
          );
          addTearDown(updater.close);
          final res = await updater.checkForUpdates();
          expect(res.single.status, DataPackInstallStatus.installed);
          expect(reqPaths, contains('/catalog/nationwide-v2.sqlite.gz'));
        }
      },
    );

    test(
      'blocks unsafe http delta URI in release mode and cleans delta partials',
      () async {
        final fx = await prepareFixture('updater-delta-release-http-');
        final staleDelta = File('${fx.catalogDir.path}/stale.delta.tmp')
          ..writeAsStringSync('stale');
        await fx.installer.cleanStalePartials();
        expect(staleDelta.existsSync(), isFalse);

        // Unsafe http delta URL in releaseMode fails closed on delta download
        final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(server.close);
        server.listen((request) async {
          request.response
            ..statusCode = HttpStatus.ok
            ..write(
              jsonEncode(
                _signedV2Manifest(
                  releaseSequence: 2,
                  packs: [
                    _fixturePackEntry(
                      id: 'nationwide',
                      version: '2',
                      url: 'catalog/nationwide-v2.sqlite.gz',
                      compressedBytes: fx.v2Gz,
                      sqliteBytes: fx.v2Sqlite,
                    ),
                  ],
                  deltas: [
                    {
                      'fromReleaseSequence': 1,
                      'fromPackSha256': sha256.convert(fx.v1Sqlite).toString(),
                      'patchPath': 'catalog/deltas/v1-to-v2.zst',
                      'patchSha256': sha256.convert(fx.patchBytes).toString(),
                      'patchSizeBytes': fx.patchBytes.length,
                      'targetPackSha256': sha256
                          .convert(fx.v2Sqlite)
                          .toString(),
                    },
                  ],
                ),
              ),
            );
          await request.response.close();
        });

        final updater = DataPackUpdater(
          client: DataPackClient(
            manifestUri: Uri.parse(
              'http://${server.address.host}:${server.port}/catalog/current.json',
            ),
            stateRepository: DataPackUpdateStateRepository(
              userDatabase: fx.userDb,
              now: () => DateTime.utc(2026, 12, 27, 12),
            ),
            now: () => DateTime.utc(2026, 12, 27, 12),
          ),
          installer: fx.installer,
          isReleaseMode: true,
          now: () => DateTime.utc(2026, 12, 27, 12),
        );
        addTearDown(updater.close);
        // Delta download rejects http in release mode, falls back to full pack
        // which also rejects http in release mode with DataPackClientException.
        await expectLater(
          updater.checkForUpdates(),
          throwsA(isA<DataPackClientException>()),
        );
      },
    );

    test(
      'AppBootstrap default updater hot-swaps CatalogDatabaseHandle on pointer activation',
      () async {
        TestWidgetsFlutterBinding.ensureInitialized();
        final supportDir = Directory.systemTemp.createTempSync(
          'easysubway_bootstrap_hotswap_',
        );
        addTearDown(() {
          if (supportDir.existsSync()) {
            supportDir.deleteSync(recursive: true);
          }
        });
        final v2Sqlite = _createValidCatalogSqliteBytes(
          supportDir,
          'boot-v2',
          extraStations: const [('station-hotswap-v2', '핫스왑역')],
        );
        final v2Gz = Uint8List.fromList(gzip.encode(v2Sqlite));

        final manifestJson = jsonEncode(
          _signedV2Manifest(
            releaseSequence: 999999,
            channel: 'dev',
            // Already past wall clock so any unpinned DateTime.now() fails immediately.
            publishedAt: '2025-12-27T00:00:00.000Z',
            expiresAt: '2026-01-27T00:00:00.000Z',
            packs: [
              _fixturePackEntry(
                id: 'nationwide',
                version: '999999',
                url: 'catalog/nationwide-v999999.sqlite.gz',
                compressedBytes: v2Gz,
                sqliteBytes: v2Sqlite,
              ),
            ],
          ),
        );
        final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
        addTearDown(server.close);
        server.listen((request) async {
          if (request.uri.path == '/catalog/current.json') {
            request.response
              ..statusCode = HttpStatus.ok
              ..write(manifestJson);
          } else if (request.uri.path ==
              '/catalog/nationwide-v999999.sqlite.gz') {
            request.response
              ..statusCode = HttpStatus.ok
              ..add(v2Gz);
          } else {
            request.response.statusCode = HttpStatus.notFound;
          }
          await request.response.close();
        });

        final previousOverrides = HttpOverrides.current;
        HttpOverrides.global = null;
        addTearDown(() => HttpOverrides.global = previousOverrides);
        const connectivityChannel = MethodChannel(
          'dev.fluttercommunity.plus/connectivity',
        );
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(
              connectivityChannel,
              (_) async => const <String>['wifi'],
            );
        addTearDown(
          () => TestDefaultBinaryMessengerBinding
              .instance
              .defaultBinaryMessenger
              .setMockMethodCallHandler(connectivityChannel, null),
        );

        final reportedErrors = <Object>[];
        await runWithMobileErrorReporter(
          (details) => reportedErrors.add(details.exception),
          () async {
            final pinnedNow = DateTime.utc(2025, 12, 27, 12);
            final bootstrap = await AppBootstrap.initialize(
              databaseDirectory: supportDir,
              endpoints: AppEndpoints(
                dataPackBaseUrl: 'http://${server.address.host}:${server.port}',
                dataPackSigningPublicKeyModulus: '',
                dataPackSigningPublicKeyExponent: '',
                dataPackChannel: 'dev',
              ),
              now: () => pinnedNow,
              enablePushNotifications: false,
            );
            addTearDown(() async {
              await bootstrap.closeDataPackUpdater?.call();
              bootstrap.dependencies.close();
              await bootstrap.catalogDatabaseHandle?.close();
              await bootstrap.userDatabase.close();
            });

            final initialDb = bootstrap.catalogDatabase;
            await bootstrap.dataPackUpdate;

            expect(
              reportedErrors,
              isEmpty,
              reason: 'Unexpected update errors: $reportedErrors',
            );
            expect(bootstrap.catalogDatabaseHandle!.generation, greaterThan(0));
            expect(identical(bootstrap.catalogDatabase, initialDb), isFalse);
            final refreshedFreshness =
                bootstrap.bundledDataPackFreshnessListenable?.value;
            expect(refreshedFreshness, isNotNull);
            expect(refreshedFreshness!.status, 'FRESH');
            expect(
              refreshedFreshness.freshnessExpiresAt,
              DateTime.utc(2026, 1, 27),
            );
          },
        );
      },
    );
  });
}
