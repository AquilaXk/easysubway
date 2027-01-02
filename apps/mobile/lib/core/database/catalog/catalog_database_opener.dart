import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import '../../datapack/atomic_file_replace.dart';
import '../../datapack/bundled_data_pack_freshness.dart';
import '../../datapack/catalog_journal_lock.dart';
import '../../datapack/data_pack_file_integrity.dart';
import '../../datapack/data_pack_index.dart';
import '../../datapack/data_pack_update_state.dart';
import '../../datapack/emergency_override_repository.dart';
import 'catalog_database.dart';
import 'catalog_schema_diagnostics.dart';

const int _defaultBundledMaxDecompressedPackBytes = 512 * 1024 * 1024;

class CatalogDatabaseOpener {
  CatalogDatabaseOpener({
    required this.databaseDirectory,
    required this.assetBundle,
    this.emergencyOverrideRepository,
    this.maxDecompressedPackBytes = _defaultBundledMaxDecompressedPackBytes,
    DateTime Function()? now,
  }) : assert(maxDecompressedPackBytes > 0),
       _now = now ?? DateTime.now;

  static const indexAssetPath = 'assets/datapacks/index.json';

  final Directory databaseDirectory;
  final AssetBundle assetBundle;
  final EmergencyOverrideRepository? emergencyOverrideRepository;
  final int maxDecompressedPackBytes;
  final DateTime Function() _now;
  bool _openedBundledDataPack = false;
  bool _openedWithFastOpenStamp = false;
  String _openedArtifactIdentity = '';
  int? _openedGeneration;
  String? _openedExpectedSha256;
  BundledDataPackFreshness? _openedBundledDataPackFreshness;
  DataPackIndex? _openedBundledDataPackIndex;
  int _quickCheckCount = 0;
  int _sha256Count = 0;

  bool get openedBundledDataPack => _openedBundledDataPack;
  bool get openedWithFastOpenStamp => _openedWithFastOpenStamp;
  String get openedArtifactIdentity => _openedArtifactIdentity;
  int? get openedGeneration => _openedGeneration;
  BundledDataPackFreshness? get openedBundledDataPackFreshness =>
      _openedBundledDataPackFreshness;
  DataPackIndex? get openedBundledDataPackIndex => _openedBundledDataPackIndex;

  @visibleForTesting
  int get debugQuickCheckCount => _quickCheckCount;

  @visibleForTesting
  int get debugSha256Count => _sha256Count;

  Future<CatalogDatabase> open() async {
    _openedBundledDataPack = false;
    _openedWithFastOpenStamp = false;
    _openedArtifactIdentity = '';
    _openedGeneration = null;
    _openedExpectedSha256 = null;
    _openedBundledDataPackFreshness = null;
    _openedBundledDataPackIndex = null;
    _quickCheckCount = 0;
    _sha256Count = 0;
    final installedDatabase = await _openInstalledCurrentDataPack();
    if (installedDatabase != null) {
      if (_openedWithFastOpenStamp) {
        return installedDatabase;
      }
      // 구제 DDL·기준선·스탬프 갱신은 cross-isolate 락 아래에서 직렬화해 메인/WorkManager
      // 동시 열기 시 SQLite 쓰기 경합과 파일 해시 변조를 막는다(WAL은 팩 SHA-256을 바꾸므로 미사용).
      final catalogDirectory = Directory(
        p.join(databaseDirectory.path, 'catalog'),
      );
      await CatalogJournalLock.withLock(catalogDirectory, () async {
        final plan = await installedDatabase.rescueMissingCatalogTables();
        final openedFile = File(_openedArtifactIdentity);
        await _refreshMutatedPackBaseline(
          database: installedDatabase,
          file: openedFile,
          rescued: plan.hasRescuableMissingTables,
        );
        await _writeVerificationStampSafely(
          file: openedFile,
          expectedSha256:
              await readInstalledPackBaseline(openedFile) ??
              _openedExpectedSha256 ??
              '',
          generation: _openedGeneration,
        );
      }, now: _now);
      return installedDatabase;
    }

    final datapackDirectory = Directory(
      p.join(databaseDirectory.path, 'datapacks'),
    );
    await datapackDirectory.create(recursive: true);
    const bundledLockTimeout = Duration(seconds: 30);
    // 번들 팩·freshness 파일 교체와 중단 복구도 cross-isolate 락으로 직렬화한다.
    var index = await CatalogJournalLock.withLock(
      datapackDirectory,
      () async {
        await restoreInterruptedReplacements(datapackDirectory);
        return _installBundledDataPacks(datapackDirectory);
      },
      acquireTimeout: bundledLockTimeout,
      now: _now,
    );

    final targetFile = File(
      p.join(datapackDirectory.path, 'nationwide.sqlite'),
    );
    if (!targetFile.existsSync()) {
      throw StateError('Bundled nationwide catalog database is missing.');
    }
    String? bundledSqliteSha256(DataPackIndex packIndex) {
      for (final entry in packIndex.packs) {
        if (entry.id == 'nationwide') {
          return entry.sqliteSha256;
        }
      }
      return null;
    }

    CatalogDatabase database;
    try {
      database = await _openVerifiedBundledCatalogDatabase(
        targetFile,
        expectedBundledSqliteSha256: bundledSqliteSha256(index),
      );
    } on Object {
      if (!_openedWithFastOpenStamp) {
        rethrow;
      }
      // 스탬프로 빠르게 연 번들 DB가 열기·조회 중 실패하면 스탬프를 폐기하고
      // 전체 SHA-256 재검증·재압축해제로 Fail-Closed 복구한다.
      index = await CatalogJournalLock.withLock(
        datapackDirectory,
        () async {
          await deletePackVerificationStamp(targetFile);
          _openedWithFastOpenStamp = false;
          return _installBundledDataPacks(
            datapackDirectory,
            allowFastOpenStamp: false,
          );
        },
        acquireTimeout: bundledLockTimeout,
        now: _now,
      );
      database = await _openVerifiedBundledCatalogDatabase(
        targetFile,
        expectedBundledSqliteSha256: bundledSqliteSha256(index),
      );
    }
    _openedBundledDataPackFreshness = await CatalogJournalLock.withLock(
      datapackDirectory,
      () => _writeBundledFreshness(datapackDirectory, index),
      now: _now,
    );
    _openedBundledDataPackIndex = index;
    _openedBundledDataPack = true;
    _openedArtifactIdentity = p.normalize(targetFile.absolute.path);
    return database;
  }

  Future<CatalogDatabase> _openVerifiedBundledCatalogDatabase(
    File targetFile, {
    String? expectedBundledSqliteSha256,
  }) async {
    final database = CatalogDatabase.file(targetFile);
    try {
      if (_openedWithFastOpenStamp) {
        // fast-open 스탬프가 schemaVersion·파일 stat·원본 번들 SHA-256을 이미 검증했다.
        // O(1) 존재 확인과 마이그레이션 미실행만 확인하고 이상 시 예외를 던져
        // 호출자의 Fail-Closed 재검증·재압축해제 폴백으로 넘긴다.
        final probe = await database
            .customSelect('SELECT 1 AS ok FROM stations LIMIT 1')
            .getSingleOrNull();
        if (probe == null || database.didRunSchemaMigration) {
          throw StateError('Bundled catalog fast-open verification failed.');
        }
        return database;
      }
      // 번들 경로도 설치 경로와 같은 구제를 거친다(#2527). 번들 팩은 마지막 대안이라
      // 거부할 상위 팩이 없으므로 구제만 하고 강등 판정은 하지 않는다.
      final rescuePlan = await database.rescueMissingCatalogTables();
      final stationCountRow = await database
          .customSelect('SELECT COUNT(*) AS count FROM stations')
          .getSingle();
      if (stationCountRow.read<int>('count') <= 0) {
        throw StateError('Bundled catalog database contains no stations.');
      }
      if (rescuePlan.hasRescuableMissingTables) {
        await deletePackVerificationStamp(targetFile);
      } else if (database.didRunSchemaMigration &&
          expectedBundledSqliteSha256 != null) {
        // 정상 스키마 마이그레이션(예: 번들 user_version 19 → 앱 20)은 앱 자신이
        // 파일을 업그레이드한 결과다. 최종 파일 stat과 원본 번들 sqliteSha256으로
        // 스탬프를 갱신해 다음 콜드 스타트마다 62MB 재압축해제가 반복되지 않게 한다.
        // 번들 교체 시 expectedBundledSqliteSha256이 달라져 자동 무효화된다.
        await _writeVerificationStampSafely(
          file: targetFile,
          expectedSha256: expectedBundledSqliteSha256,
        );
      }
      return database;
    } on Object {
      await database.close();
      rethrow;
    }
  }

  Future<void> _writeVerificationStampSafely({
    required File file,
    required String expectedSha256,
    int? generation,
  }) async {
    if (file.path.isEmpty || !file.existsSync()) {
      return;
    }
    try {
      final stat = file.statSync();
      await writePackVerificationStamp(
        file,
        PackVerificationStamp(
          sizeBytes: stat.size,
          mtimeMs: stat.modified.millisecondsSinceEpoch,
          sha256: normalizedSha256Text(expectedSha256) ?? '',
          schemaVersion: catalogDatabaseSchemaVersion,
          generation: generation,
        ),
      );
    } on FileSystemException {
      // 스탬프를 못 쓰면 다음 열기에서 전체 검증 경로를 탄다(Fail-Closed).
    }
  }

  /// 앱이 연 팩 파일을 스스로 바꿨으면 기대 해시 기준선을 다시 기록한다(#2532).
  ///
  /// 설치 팩 파일은 열기만 해도 내용이 바뀔 수 있다 — 구제 DDL(#2527)과 drift
  /// 마이그레이션(팩 `user_version`이 앱보다 낮을 때)이 그렇다. 기준선을 그대로 두면
  /// 재활성화 해시 대조가 정상 팩을 거부한다. 반대로 대조 시점마다 디스크 값을 그대로
  /// 받아 적으면 기준선이 오염되므로, **앱이 쓴 사실이 확인된 경우에만** 갱신한다.
  /// 갱신 비용(전체 해시 1회)도 그 경우에만 든다.
  ///
  /// 최종 선택된 팩만이 아니라 **판정 과정에서 연 모든 후보**가 대상이다. drift
  /// 마이그레이션은 후보를 판정하려고 던지는 첫 질의에서 이미 실행되므로, 거부돼 닫히는
  /// 후보(known-good 스캔·구제 불가 거부·override 후보)도 파일은 바뀐 채 남는다.
  Future<void> _refreshMutatedPackBaseline({
    required CatalogDatabase database,
    required File file,
    bool rescued = false,
  }) async {
    if (!rescued && !database.didRunSchemaMigration) {
      return;
    }
    if (file.path.isEmpty) {
      return;
    }
    try {
      await writeInstalledPackBaseline(file, await sha256OfFile(file));
    } on FileSystemException {
      // 기준선을 못 쓰면 다음 재활성화가 거부로 닫힌다. 열기 자체는 막지 않는다.
    }
  }

  Future<CatalogDatabase?> _openInstalledCurrentDataPack() async {
    final catalogDirectory = Directory(
      p.join(databaseDirectory.path, 'catalog'),
    );
    final pointerRaw = await _recoverAndReadCurrentPointerJson(
      catalogDirectory,
    );
    final overrideDatabase = await _openEmergencyOverrideDataPack();
    if (overrideDatabase != null) {
      return overrideDatabase;
    }
    if (pointerRaw == null) {
      return null;
    }
    try {
      final decoded = jsonDecode(pointerRaw);
      if (decoded is! Map<String, Object?>) {
        return null;
      }
      final preferredPackId = _pointerPackId(decoded);
      final preferredVersionLimit = _pointerVersionNumber(decoded);
      final generation = decoded['generation'];
      if (generation is int) {
        _openedGeneration = generation;
      } else if (generation is String) {
        _openedGeneration = int.tryParse(generation);
      } else {
        _openedGeneration = null;
      }
      final companionPath = decoded['companionPath'];
      if (companionPath is String && companionPath.isNotEmpty) {
        final companionFile = File(companionPath);
        if (!companionFile.existsSync()) {
          return null;
        }
      }
      final file = _currentDataPackFile(decoded);
      if (file == null) {
        if (preferredPackId == null) {
          return null;
        }
        return _openKnownGoodInstalledDataPack(
          preferredPackId: preferredPackId,
          maximumVersion: preferredVersionLimit,
        );
      }
      if (!file.existsSync()) {
        if (preferredPackId == null) {
          return null;
        }
        return _openKnownGoodInstalledDataPack(
          preferredPackId: preferredPackId,
          maximumVersion: preferredVersionLimit,
        );
      }
      final pointerSha256 = normalizedSha256Text(decoded['sha256'] as String?);
      final database = await _openUsableCatalogDatabase(
        file,
        expectedSha256: pointerSha256,
        generation: _openedGeneration,
      );
      if (database != null || preferredPackId == null) {
        return database;
      }
      _openedGeneration = null;
      return _openKnownGoodInstalledDataPack(
        preferredPackId: preferredPackId,
        maximumVersion: preferredVersionLimit,
      );
    } on Object {
      return null;
    }
  }

  Future<CatalogDatabase?> _openKnownGoodInstalledDataPack({
    String? preferredPackId,
    int? maximumVersion,
  }) async {
    final catalogDirectory = Directory(
      p.join(databaseDirectory.path, 'catalog'),
    );
    if (!catalogDirectory.existsSync()) {
      return null;
    }
    final candidates = await catalogDirectory
        .list()
        .where((entity) => entity is File)
        .cast<File>()
        .where(
          (file) => RegExp(r'-v\d+\.sqlite$').hasMatch(p.basename(file.path)),
        )
        .where(
          (file) =>
              preferredPackId == null ||
              p.basename(file.path).startsWith('$preferredPackId-v'),
        )
        .where(
          (file) =>
              maximumVersion == null ||
              _installedPackVersion(file) <= maximumVersion,
        )
        .toList();
    candidates.sort((left, right) {
      return _installedPackVersion(
        right,
      ).compareTo(_installedPackVersion(left));
    });
    for (final candidate in candidates) {
      final database = await _openUsableCatalogDatabase(candidate);
      if (database != null) {
        return database;
      }
    }
    return null;
  }

  Future<String?> _recoverAndReadCurrentPointerJson(
    Directory catalogDirectory,
  ) async {
    if (!catalogDirectory.existsSync()) {
      return null;
    }
    return CatalogJournalLock.withLock(catalogDirectory, () async {
      await _recoverCurrentPointerJournalLocked(catalogDirectory);
      final pointer = File(p.join(catalogDirectory.path, 'current.json'));
      if (!pointer.existsSync()) {
        return null;
      }
      return pointer.readAsString();
    }, now: _now);
  }

  Future<void> _recoverCurrentPointerJournalLocked(
    Directory catalogDirectory,
  ) async {
    // pointer·설치 팩·기준선 어느 것이든 교체가 중단됐으면 먼저 정리한다(#2532).
    await restoreInterruptedReplacements(catalogDirectory);
    final journal = File(
      p.join(catalogDirectory.path, 'current.json.installing'),
    );
    if (!journal.existsSync()) {
      return;
    }
    try {
      final decoded = jsonDecode(await journal.readAsString());
      if (decoded is! Map<String, Object?>) {
        await _deleteIfExists(journal);
        return;
      }
      final file = _currentDataPackFile(decoded);
      if (file == null || !file.existsSync()) {
        await _deleteIfExists(journal);
        return;
      }
      final expectedSha256 = decoded['sha256'];
      if (expectedSha256 is String &&
          expectedSha256.isNotEmpty &&
          await sha256OfFile(file) != expectedSha256) {
        await _deleteIfExists(journal);
        return;
      }
      final companionPath = decoded['companionPath'];
      if (companionPath is String && companionPath.isNotEmpty) {
        final companionFile = File(companionPath);
        if (!companionFile.existsSync()) {
          await _deleteIfExists(journal);
          return;
        }
        final expectedCompanionSha = decoded['companionSha256'];
        if (expectedCompanionSha is String &&
            expectedCompanionSha.isNotEmpty &&
            await sha256OfFile(companionFile) != expectedCompanionSha) {
          await _deleteIfExists(journal);
          return;
        }
      }
      await _replaceFile(
        journal,
        File(p.join(catalogDirectory.path, 'current.json')),
      );
    } on Object {
      await _deleteIfExists(journal);
    }
  }

  String? _pointerPackId(Map<String, Object?> pointer) {
    final id = pointer['id'];
    if (id is String && id.trim().isNotEmpty) {
      return id.trim();
    }
    return null;
  }

  int? _pointerVersionNumber(Map<String, Object?> pointer) {
    final version = pointer['version'];
    if (version is! String || version.trim().isEmpty) {
      return null;
    }
    return int.tryParse(version.trim());
  }

  File? _currentDataPackFile(Map<String, Object?> pointer) {
    final id = pointer['id'];
    final version = pointer['version'];
    if (id is String &&
        id.trim().isNotEmpty &&
        version is String &&
        version.trim().isNotEmpty) {
      return File(
        p.join(
          databaseDirectory.path,
          'catalog',
          '${id.trim()}-v${version.trim()}.sqlite',
        ),
      );
    }

    final path = pointer['path'];
    if (path is String && path.trim().isNotEmpty) {
      return File(path.trim());
    }
    return null;
  }

  Future<CatalogDatabase?> _openEmergencyOverrideDataPack() async {
    final repository = emergencyOverrideRepository;
    if (repository == null) {
      return null;
    }
    try {
      final override = await repository.readOverride();
      if (override == null) {
        return null;
      }
      final file = File(
        p.join(
          databaseDirectory.path,
          'catalog',
          '${override.id}-v${override.version}.sqlite',
        ),
      );
      if (!file.existsSync()) {
        return null;
      }
      return await _openUsableCatalogDatabase(file);
    } on Object {
      return null;
    }
  }

  Future<CatalogDatabase?> _openUsableCatalogDatabase(
    File file, {
    String? expectedSha256,
    int? generation,
  }) async {
    final effectiveExpectedSha256 =
        expectedSha256 ?? await readInstalledPackBaseline(file);
    final fastOpened = await _tryFastOpenInstalledCatalogDatabase(
      file,
      expectedSha256: effectiveExpectedSha256,
      generation: generation,
    );
    if (fastOpened != null) {
      return fastOpened;
    }

    final database = CatalogDatabase.file(file);
    var returned = false;
    var rejected = false;
    try {
      if (!await _isUsableCatalogDatabase(database)) {
        rejected = true;
        return null;
      }
      // 빈 테이블 생성이 안전하지 않은 테이블이 빠져 있으면 이 팩을 열지 않고 known-good
      // 또는 번들로 강등한다(#2527). 판정은 읽기 전용이라 거부한 파일은 그대로 남는다.
      final plan = await database.planCatalogSchemaRescue();
      if (plan.isBlocked) {
        CatalogSchemaDiagnostics.instance.recordPackRejected(
          artifact: p.basename(file.path),
          blockingTableNames: plan.blockingMissingTables,
        );
        rejected = true;
        return null;
      }
      returned = true;
      _openedArtifactIdentity = p.normalize(file.absolute.path);
      _openedExpectedSha256 = effectiveExpectedSha256;
      return database;
    } finally {
      if (!returned) {
        await deletePackVerificationStamp(file);
        // 판정하는 동안 drift 마이그레이션이 이 파일을 바꿨을 수 있다(#2532).
        // 거부한 후보도 기준선을 맞춰 두지 않으면 나중에 영구 거부로 남는다.
        //
        // 판정을 끝내고 거부한 경우에만 갱신한다. 마이그레이션이 예외로 끝난 파일은 어떤
        // 상태인지 알 수 없으므로 그 내용을 새 기대값으로 승격하지 않는다.
        if (rejected) {
          await _refreshMutatedPackBaseline(database: database, file: file);
        }
        await database.close();
      }
    }
  }

  Future<CatalogDatabase?> _tryFastOpenInstalledCatalogDatabase(
    File file, {
    required String? expectedSha256,
    required int? generation,
  }) async {
    final stamp = await readPackVerificationStamp(file);
    if (stamp == null) {
      return null;
    }
    final stat = file.statSync();
    if (!stamp.matchesFileStat(
      stat,
      schemaVersion: catalogDatabaseSchemaVersion,
      expectedSha256: expectedSha256,
      expectedGeneration: generation,
    )) {
      return null;
    }
    final database = CatalogDatabase.file(file);
    try {
      final hasSchemaVersion = await _hasCatalogSchemaVersion(database);
      if (!hasSchemaVersion || database.didRunSchemaMigration) {
        await database.close();
        await deletePackVerificationStamp(file);
        return null;
      }
      _openedWithFastOpenStamp = true;
      _openedArtifactIdentity = p.normalize(file.absolute.path);
      _openedExpectedSha256 = expectedSha256;
      return database;
    } on Object {
      await database.close();
      await deletePackVerificationStamp(file);
      return null;
    }
  }

  Future<bool> _hasCatalogSchemaVersion(CatalogDatabase database) async {
    final schemaVersion = await database
        .customSelect(
          "SELECT value FROM catalog_metadata WHERE key = 'schemaVersion'",
        )
        .getSingleOrNull();
    return schemaVersion != null;
  }

  Future<bool> _isUsableCatalogDatabase(CatalogDatabase database) async {
    _quickCheckCount++;
    final quickCheck = await database.customSelect('PRAGMA quick_check').get();
    if (quickCheck.any((row) => row.data.values.first != 'ok')) {
      return false;
    }
    return _hasCatalogSchemaVersion(database);
  }

  Future<DataPackIndex> _installBundledDataPacks(
    Directory datapackDirectory, {
    bool allowFastOpenStamp = true,
  }) async {
    final rawIndex = await assetBundle.loadString(indexAssetPath);
    final decoded = jsonDecode(rawIndex);
    if (decoded is! Map<String, Object?>) {
      throw const FormatException('Invalid data pack index.');
    }
    final index = DataPackIndex.fromJson(decoded);

    for (final pack in index.packs) {
      await _installDataPack(
        pack,
        datapackDirectory,
        allowFastOpenStamp: allowFastOpenStamp,
      );
    }
    return index;
  }

  Future<void> _installDataPack(
    DataPackIndexEntry pack,
    Directory datapackDirectory, {
    bool allowFastOpenStamp = true,
  }) async {
    final id = pack.id;
    final asset = pack.asset;
    if (!asset.startsWith('assets/') ||
        asset.contains('..') ||
        asset.contains(r'\')) {
      throw FormatException('Invalid bundled data pack asset path: $asset');
    }
    final expectedCompressedSha256 = pack.sha256;
    final expectedSqliteSha256 = pack.sqliteSha256;

    final target = File(p.join(datapackDirectory.path, '$id.sqlite'));
    if (target.existsSync()) {
      if (allowFastOpenStamp) {
        final stamp = await readPackVerificationStamp(target);
        final stat = target.statSync();
        if (stamp != null &&
            stamp.matchesFileStat(
              stat,
              schemaVersion: catalogDatabaseSchemaVersion,
              expectedSha256: expectedSqliteSha256,
            )) {
          _openedWithFastOpenStamp = true;
          return;
        }
      }
      // 번들 팩도 전량 적재 대신 스트리밍으로 판정한다 — 스탬프 미스·불일치 시
      // 전체 스트리밍 SHA-256으로 검증하고 통과하면 새 스탬프를 기록한다(#2532).
      _sha256Count++;
      if (await sha256OfFile(target) == expectedSqliteSha256) {
        await _writeVerificationStampSafely(
          file: target,
          expectedSha256: expectedSqliteSha256,
        );
        return;
      }
    }

    final byteData = await assetBundle.load(asset);
    final compressedBytes = byteData.buffer.asUint8List(
      byteData.offsetInBytes,
      byteData.lengthInBytes,
    );
    final maxBytes = maxDecompressedPackBytes;
    final transferableCompressed = TransferableTypedData.fromList([
      compressedBytes,
    ]);
    final temporary = File('${target.path}.${uniqueTempToken()}.installing');
    try {
      final temporaryPath = temporary.path;
      await Isolate.run(() {
        final compressed = transferableCompressed.materialize().asUint8List();
        if (sha256.convert(compressed).toString() != expectedCompressedSha256) {
          throw const FormatException('Data pack checksum mismatch.');
        }
        final writer = File(temporaryPath).openSync(mode: FileMode.writeOnly);
        final digestSink = _Sha256AccumulatorSink();
        final shaInput = sha256.startChunkedConversion(digestSink);
        var totalBytes = 0;
        final fileSink = _StreamDecompressToFileSink(
          onChunk: (chunk) {
            totalBytes += chunk.length;
            if (totalBytes > maxBytes) {
              throw FormatException(
                'Decompressed data pack exceeds $maxBytes bytes.',
              );
            }
            writer.writeFromSync(chunk);
            shaInput.add(chunk);
          },
        );
        try {
          final gzipInput = gzip.decoder.startChunkedConversion(fileSink);
          gzipInput.add(compressed);
          gzipInput.close();
          writer.flushSync();
          shaInput.close();
        } finally {
          writer.closeSync();
        }
        if (digestSink.value != expectedSqliteSha256) {
          throw const FormatException('Data pack sqlite checksum mismatch.');
        }
      });
      await replaceFileAtomically(temporary: temporary, target: target);
      await _writeVerificationStampSafely(
        file: target,
        expectedSha256: expectedSqliteSha256,
      );
    } finally {
      await _deleteIfExists(temporary);
    }
  }

  Future<BundledDataPackFreshness> _writeBundledFreshness(
    Directory datapackDirectory,
    DataPackIndex index,
  ) async {
    final evaluationAt = _now().toUtc();
    final freshness = evaluateDataPackFreshness(
      evaluationAt: evaluationAt,
      freshnessExpiresAt: index.freshnessExpiresAt,
    );
    final stale = freshness == DataPackFreshnessState.stale;
    final model = BundledDataPackFreshness(
      status: stale ? 'STALE' : 'FRESH',
      freshnessExpiresAt: index.freshnessExpiresAt.toUtc(),
      reasonCode: stale ? 'BUNDLED_PACK_EXPIRED' : 'NONE',
      labelKo: stale ? BundledDataPackFreshness.staleLabelKo : '',
    );
    final payload =
        '${jsonEncode({'status': model.status, 'freshnessExpiresAt': index.freshnessExpiresAt.toIso8601String(), 'reasonCode': model.reasonCode, 'labelKo': model.labelKo})}\n';
    final target = File(
      p.join(datapackDirectory.path, 'bundled-freshness.json'),
    );
    if (target.existsSync()) {
      try {
        if (await target.readAsString() == payload) {
          return model;
        }
      } on FileSystemException {
        // 읽기 실패 시 새로 원자 교체해 복구한다.
      }
    }
    final temporary = File('${target.path}.${uniqueTempToken()}.installing');
    try {
      await temporary.writeAsString(payload, flush: true);
      await _replaceFile(temporary, target);
    } finally {
      await _deleteIfExists(temporary);
    }
    return model;
  }

  Future<void> _replaceFile(File temporary, File target) async {
    await replaceFileAtomically(temporary: temporary, target: target);
  }
}

Future<void> _deleteIfExists(File file) async {
  if (file.existsSync()) {
    await file.delete();
  }
}

int _installedPackVersion(File file) {
  final match = RegExp(r'-v(\d+)\.sqlite$').firstMatch(p.basename(file.path));
  if (match == null) {
    return 0;
  }
  return int.tryParse(match.group(1)!) ?? 0;
}

class _Sha256AccumulatorSink implements Sink<Digest> {
  String value = '';

  @override
  void add(Digest data) {
    value = data.toString();
  }

  @override
  void close() {}
}

class _StreamDecompressToFileSink implements Sink<List<int>> {
  _StreamDecompressToFileSink({required this.onChunk});

  final void Function(List<int> chunk) onChunk;

  @override
  void add(List<int> chunk) => onChunk(chunk);

  @override
  void close() {}
}
