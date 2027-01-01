import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart' show kReleaseMode;
import 'package:meta/meta.dart';

import 'atomic_file_replace.dart';
import 'data_pack_client.dart';
import 'data_pack_delta_applier.dart';
import 'data_pack_installer.dart';
import 'data_pack_manifest.dart';
import 'data_pack_update_policy.dart';
import 'data_pack_update_state.dart';
import 'emergency_override_repository.dart';
import 'network_condition_source.dart';

const _dataPackDownloadTimeout = Duration(seconds: 20);
// Heuristic idle stall guard: aborts stalled subway-tunnel streams so Range resume can recover.
const _dataPackStreamIdleTimeout = Duration(seconds: 15);
const _defaultMaxDownloadResumeAttempts = 2;
const _maxDataPackDownloadBytes = 250 * 1024 * 1024;
final _contentRangePattern = RegExp(r'^bytes (\d+)-(\d+)/(\d+)$');

class DataPackUpdater {
  DataPackUpdater({
    required this.client,
    required this.installer,
    this.emergencyOverrideRepository,
    this.activePackId = 'nationwide',
    this.networkConditionSource = const FixedNetworkConditionSource(
      NetworkCondition.unmetered,
    ),
    this.policy = DataPackUpdatePolicyDefaults.policy,
    this.bundledPackExpiresAt,
    this.bundledReleaseSequence,
    this.bundledManifestSha256,
    this.isReleaseMode = kReleaseMode,
    this.downloadTimeout = _dataPackDownloadTimeout,
    this.streamIdleTimeout = _dataPackStreamIdleTimeout,
    this.maxDownloadResumeAttempts = _defaultMaxDownloadResumeAttempts,
    this.maxDeltaPatchBytes = defaultMaxDeltaPatchBytes,
    DataPackDeltaApplier? deltaApplier,
    this.onCurrentPointerActivated,
    HttpClient? httpClient,
    DateTime Function()? now,
  }) : _deltaApplier = deltaApplier ?? ZstdFfiDataPackDeltaApplier(),
       _httpClient = httpClient ?? HttpClient(),
       _ownsHttpClient = httpClient == null,
       _now = now ?? DateTime.now;

  final DataPackClient client;
  final DataPackInstaller installer;
  final EmergencyOverrideRepository? emergencyOverrideRepository;
  final String activePackId;
  final NetworkConditionSource networkConditionSource;
  final DataPackUpdatePolicy policy;
  final DateTime? bundledPackExpiresAt;
  final int? bundledReleaseSequence;
  final String? bundledManifestSha256;
  final bool isReleaseMode;
  final Duration downloadTimeout;
  final Duration streamIdleTimeout;
  final int maxDownloadResumeAttempts;
  final int maxDeltaPatchBytes;
  final DataPackDeltaApplier _deltaApplier;
  final Future<void> Function(InstalledDataPackPointer pointer)?
  onCurrentPointerActivated;
  final HttpClient _httpClient;
  final bool _ownsHttpClient;
  final DateTime Function() _now;
  Future<List<DataPackInstallResult>>? _inFlight;

  void close({bool force = false}) {
    client.close(force: force);
    if (_ownsHttpClient) {
      _httpClient.close(force: force);
    }
  }

  Future<List<DataPackInstallResult>> checkForUpdates({
    UpdateTrigger trigger = UpdateTrigger.appStart,
  }) {
    final inFlight = _inFlight;
    if (inFlight != null) {
      return inFlight;
    }
    final next = _checkForUpdates(trigger: trigger);
    _inFlight = next.whenComplete(() {
      _inFlight = null;
    });
    return _inFlight!;
  }

  Future<List<DataPackInstallResult>> _checkForUpdates({
    required UpdateTrigger trigger,
  }) async {
    await installer.recoverInstallJournal();
    var policyState = await client.stateRepository.readPolicyState();
    final now = _now().toUtc();
    if (await _shouldSkipCheck(
      trigger: trigger,
      policyState: policyState,
      now: now,
    )) {
      return const [];
    }
    // 사용자가 명시적으로 수락한 다운로드(userConsent)는 실패 backoff 창과
    // 무관하게 즉시 시도한다 — 동의 액션의 무음 실패 금지 (#1910).
    final backoffUntil = policyState.backoffUntil;
    if (trigger != UpdateTrigger.userConsent &&
        backoffUntil != null &&
        now.isBefore(backoffUntil)) {
      return const [];
    }
    final networkCondition = await networkConditionSource.current();
    if (networkCondition == NetworkCondition.offline) {
      return const [];
    }
    policyState = policyState.copyWith(lastCheckAt: now);
    await client.stateRepository.savePolicyState(policyState);

    final DataPackManifestFetchResult manifestResult;
    try {
      manifestResult = await client.fetchManifestIfNeeded();
    } on Object catch (error) {
      await _saveFailure(policyState, now, error);
      rethrow;
    }
    final manifest = manifestResult.manifest;
    if (manifest == null) {
      return const [];
    }
    final preUpdateCurrentPointer = await _readCurrentPointerSafely();
    final seedDecision = _bundledSeedDecision(manifest);
    if (seedDecision != null && preUpdateCurrentPointer == null) {
      developer.log(
        'seedSync=$seedDecision '
        'seed=${bundledReleaseSequence ?? 0} '
        'manifest=${manifest.releaseSequence ?? 0}',
        name: 'DataPackUpdater',
      );
      if (seedDecision == _BundledSeedDecision.matchesSeed) {
        await client.saveManifestCache(manifestResult);
      }
      await client.stateRepository.savePolicyState(
        policyState.copyWith(
          clearBackoff: true,
          clearPendingConsent: true,
          clearLastFailure: true,
        ),
      );
      return const [];
    }

    // rollout 버킷 판정 — salt + seed → sha256 → bucket % 100
    final rollout = manifest.rollout;
    bool isRolloutApplied = true; // rollout 부재 = 100%(항상 채택)
    if (rollout != null) {
      final salt = await client.stateRepository.readOrCreateRolloutSalt();
      isRolloutApplied = rolloutApplies(salt, rollout);
    }
    final rolloutDecision = rollout == null
        ? 'noRollout'
        : isRolloutApplied
        ? 'applied'
        : 'heldOut';
    developer.log('rolloutDecision=$rolloutDecision', name: 'DataPackUpdater');

    final override = manifest.emergencyOverride;
    final protectedVersionsByPackId = <String, Set<String>>{};
    if (preUpdateCurrentPointer != null) {
      _protectVersion(
        protectedVersionsByPackId,
        id: preUpdateCurrentPointer.id,
        version: preUpdateCurrentPointer.version,
      );
    }
    if (override != null) {
      _protectVersion(
        protectedVersionsByPackId,
        id: override.id,
        version: override.version,
      );
    }

    final packBaseUri = _packBaseUriForManifest(client.manifestUri);
    final packs = _packsToInstall(manifest, rolloutApplies: isRolloutApplied);
    if (packs.isNotEmpty &&
        networkCondition == NetworkCondition.metered &&
        trigger != UpdateTrigger.userConsent) {
      await client.stateRepository.savePolicyState(
        policyState.copyWith(pendingConsentBytes: _totalSizeBytes(packs)),
      );
      return const [];
    }
    final results = <DataPackInstallResult>[];
    try {
      for (final pack in packs) {
        final protectedVersions =
            protectedVersionsByPackId[pack.id] ?? const <String>{};
        final deltaResult = await _tryInstallWithDelta(
          manifest: manifest,
          pack: pack,
          packBaseUri: packBaseUri,
          currentPointer: preUpdateCurrentPointer,
          protectedVersions: protectedVersions,
        );
        if (deltaResult != null) {
          results.add(deltaResult);
          continue;
        }
        final uri = packBaseUri.resolve(pack.url.toString());
        final compressedFile = await _downloadToTemporaryFile(uri, pack);
        results.add(
          await installer.installFromCompressedFile(
            pack: pack,
            compressedFile: compressedFile,
            protectedVersions: protectedVersions,
            activateCurrent: false,
          ),
        );
      }
    } on Object catch (error) {
      await _saveFailure(policyState, now, error);
      rethrow;
    }
    if (results.any(
      (result) => result.status != DataPackInstallStatus.installed,
    )) {
      await _saveFailure(policyState, now, 'install');
    }
    if (results.every(
      (result) => result.status == DataPackInstallStatus.installed,
    )) {
      final currentPointer = await _currentPointerForManifest(
        manifest: manifest,
        results: results,
        rolloutApplies: isRolloutApplied,
      );
      if (currentPointer != null) {
        final activated = await installer.activateCurrentPointer(
          currentPointer,
        );
        _protectVersion(
          protectedVersionsByPackId,
          id: activated.id,
          version: activated.version,
        );
        await onCurrentPointerActivated?.call(activated);
      }
      for (final result in results) {
        final pointer = result.pointer;
        if (pointer != null) {
          _protectVersion(
            protectedVersionsByPackId,
            id: pointer.id,
            version: pointer.version,
          );
        }
      }
      for (final packId in packs.map((pack) => pack.id).toSet()) {
        await installer.pruneObsoletePacks(
          packId,
          keepVersionCount: 2,
          protectedVersions:
              protectedVersionsByPackId[packId] ?? const <String>{},
        );
      }
      if (override != null) {
        final installedOverride = await installer.readInstalledPointer(
          id: override.id,
          version: override.version,
          expectedSha256: _manifestSqliteSha256(
            manifest,
            id: override.id,
            version: override.version,
          ),
        );
        if (installedOverride.pointer != null) {
          await emergencyOverrideRepository?.saveOverride(
            EmergencyDataPackOverride(
              id: override.id,
              version: override.version,
              reason: override.reason,
            ),
          );
        } else if (installedOverride.rejection ==
            InstalledDataPackRejection.baselineMissing) {
          // 무결성을 "확인하지 못한" 것은 "확인해 보니 다른" 것과 다르다(#2532).
          // 기준선 없는 기존 설치본 때문에 장애 대응으로 고정해 둔 override를 해제하면
          // 단말이 문제가 있던 활성 팩으로 되돌아간다. 기록은 그대로 두고 신호만 남긴다.
          developer.log(
            'emergencyOverrideRetained=baselineMissing '
            'pack=${override.id}-v${override.version}',
            name: 'DataPackUpdater',
          );
        } else {
          await emergencyOverrideRepository?.clearOverride();
        }
      } else {
        await emergencyOverrideRepository?.clearOverride();
      }
      await client.saveManifestCache(manifestResult);
      await client.stateRepository.savePolicyState(
        policyState.copyWith(
          clearBackoff: true,
          clearPendingConsent: true,
          clearLastFailure: true,
        ),
      );
    }
    return results;
  }

  Future<bool> _shouldSkipCheck({
    required UpdateTrigger trigger,
    required DataPackUpdatePolicyState policyState,
    required DateTime now,
  }) async {
    if (trigger != UpdateTrigger.foregroundResume) {
      return false;
    }
    if (policyState.pendingConsentBytes != null) {
      return false;
    }
    if (policy.expiryUrgentIgnoresMinInterval) {
      final cache = await client.stateRepository.readManifestCache();
      final expiresAt = cache?.expiresAt ?? bundledPackExpiresAt?.toUtc();
      if (expiresAt != null &&
          !expiresAt.isAfter(now.add(policy.expiryUrgentWindow))) {
        return false;
      }
    }
    final lastCheckAt = policyState.lastCheckAt;
    if (lastCheckAt == null) {
      return false;
    }
    return now.isBefore(
      lastCheckAt.add(policy.manifestCheckOnResumeMinInterval),
    );
  }

  Future<void> _saveFailure(
    DataPackUpdatePolicyState state,
    DateTime now,
    Object error,
  ) async {
    final attempts = (state.backoffAttempts + 1).clamp(
      1,
      policy.retryMaxAttemptsPerSession,
    );
    await client.stateRepository.savePolicyState(
      state.copyWith(
        lastCheckAt: now,
        backoffAttempts: attempts,
        backoffUntil: now.add(policy.backoffForAttempt(attempts)),
        lastFailureReason: _failureReason(error),
      ),
    );
  }

  int _totalSizeBytes(List<DataPackManifestEntry> packs) {
    return packs.fold<int>(0, (total, pack) => total + (pack.sizeBytes ?? 0));
  }

  String _failureReason(Object error) {
    if (error is DataPackClientException) {
      return error.message;
    }
    return error.toString();
  }

  Future<InstalledDataPackPointer?> _readCurrentPointerSafely() async {
    try {
      return await installer.readCurrentPointer();
    } on Object {
      return null;
    }
  }

  _BundledSeedDecision? _bundledSeedDecision(DataPackManifest manifest) {
    final seedSequence = bundledReleaseSequence;
    final seedManifestSha256 = bundledManifestSha256;
    if (seedSequence == null || seedManifestSha256 == null) {
      return null;
    }
    if (!manifest.hasReplayProtection) {
      return null;
    }
    final sequence = manifest.releaseSequence;
    final hash = manifest.manifestHash;
    if (sequence == null || hash == null) {
      return null;
    }
    if (sequence == seedSequence && hash == seedManifestSha256) {
      return _BundledSeedDecision.matchesSeed;
    }
    if (sequence < seedSequence) {
      return _BundledSeedDecision.seedNewer;
    }
    return null;
  }

  List<DataPackManifestEntry> _packsToInstall(
    DataPackManifest manifest, {
    bool rolloutApplies = true,
  }) {
    final activePack = manifest.activePack;
    final override = manifest.emergencyOverride;
    final selectedPacks = manifest.packs
        .where((pack) {
          // emergencyOverride 대상 팩은 rollout과 무관하게 항상 포함
          if (_matchesOverride(pack, override)) return true;
          // rollout 비대상이면 일반 팩 제외
          if (!rolloutApplies) return false;
          final selectedActiveId = activePack?.id ?? activePackId;
          return pack.id == selectedActiveId;
        })
        .toList(growable: false);
    final selectedDependencies = selectedPacks
        .expand((pack) => pack.dependencies)
        .toList(growable: false);
    return manifest.packs
        .where((pack) {
          if (selectedPacks.contains(pack)) {
            return true;
          }
          return selectedDependencies.any(
            (dependency) =>
                dependency.id == pack.id &&
                _versionNumber(dependency.version) ==
                    _versionNumber(pack.version),
          );
        })
        .toList(growable: false);
  }

  Future<InstalledDataPackPointer?> _currentPointerForManifest({
    required DataPackManifest manifest,
    required List<DataPackInstallResult> results,
    bool rolloutApplies = true,
  }) async {
    final activePack = manifest.activePack;
    if (activePack != null) {
      for (final result in results) {
        final pointer = result.pointer;
        if (pointer?.id == activePack.id &&
            _versionNumber(pointer?.version ?? '') ==
                _versionNumber(activePack.version)) {
          return pointer;
        }
      }
      final installedPointer = await installer.readInstalledPointer(
        id: activePack.id,
        version: activePack.version,
        expectedSha256: _manifestSqliteSha256(
          manifest,
          id: activePack.id,
          version: activePack.version,
        ),
      );
      final verifiedPointer = installedPointer.pointer;
      if (verifiedPointer != null) {
        return verifiedPointer;
      }
      // 무결성을 "확인하지 못한" 경우는 override 경로와 같은 기준으로 기존 pointer를
      // 유지한다(#2532). 예외로 올리면 이 블록 밖으로 나가 backoff도 manifest 캐시 저장도
      // 남기지 못해, 매 세션 매니페스트를 다시 받고 팩 전체 해시를 다시 계산한 뒤 같은
      // 예외로 끝나는 상태가 굳는다.
      if (installedPointer.rejection ==
          InstalledDataPackRejection.baselineMissing) {
        developer.log(
          'activePackUnverified=baselineMissing '
          'pack=${activePack.id}-v${activePack.version}',
          name: 'DataPackUpdater',
        );
        return null;
      }
      // heldOut 단말 + activePack 미설치: 예외 대신 null 반환(기존 포인터 유지).
      // rolloutApplied 단말이거나 activePack이 설치된 경우는 이미 위에서 반환.
      if (!rolloutApplies) {
        return null;
      }
      throw const DataPackClientException('사용할 이동 정보를 선택하지 못했어요.');
    }

    if (results.isEmpty) {
      return null;
    }

    InstalledDataPackPointer? selected;
    for (final result in results) {
      final pointer = result.pointer;
      if (pointer == null || pointer.id != activePackId) {
        continue;
      }
      if (selected == null ||
          _versionNumber(pointer.version) > _versionNumber(selected.version)) {
        selected = pointer;
      }
    }
    if (selected == null) {
      throw const DataPackClientException('사용할 이동 정보를 선택하지 못했어요.');
    }
    return selected;
  }

  /// 서명된 매니페스트가 선언한 설치 파일 기대 해시(#2532).
  ///
  /// 이미 설치된 팩을 다시 가리킬 때 쓰는 기준값이다. 매니페스트가 그 버전을 더 이상 담지
  /// 않으면(예: 설치본만 남은 롤백 대상) `null`이고, 단말에 기록된 기준선으로 판정한다.
  String? _manifestSqliteSha256(
    DataPackManifest manifest, {
    required String id,
    required String version,
  }) {
    for (final pack in manifest.packs) {
      if (pack.id == id &&
          _versionNumber(pack.version) == _versionNumber(version)) {
        return pack.sqliteSha256;
      }
    }
    return null;
  }

  Uri _packBaseUriForManifest(Uri manifestUri) {
    final manifestDirectory = manifestUri.resolve('./');
    final pathSegments = manifestUri.pathSegments;
    if (pathSegments.length >= 2 &&
        pathSegments[pathSegments.length - 2] == 'catalog' &&
        pathSegments.last == 'current.json') {
      return manifestDirectory.resolve('../');
    }
    return manifestDirectory;
  }

  Future<File> _downloadToTemporaryFile(
    Uri uri,
    DataPackManifestEntry pack,
  ) async {
    if (!isAllowedDataPackTransportUri(uri, isReleaseMode: isReleaseMode)) {
      throw const DataPackClientException('안전하지 않은 다운로드 주소입니다.');
    }
    final expectedSizeBytes = pack.sizeBytes;
    final maxBytes = expectedSizeBytes ?? _maxDataPackDownloadBytes;
    final directory = await installer.catalogDirectory.create(recursive: true);
    final shaPrefix = pack.compressedSha256.substring(0, 12);
    final partFile = File(
      '${directory.path}/${pack.id}-v${pack.version}.$shaPrefix.sqlite.gz.part',
    );
    final metaFile = File('${partFile.path}.meta');

    for (var attempt = 0; ; attempt++) {
      var existingBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
      var storedValidator = _readResumeValidator(metaFile);
      if (existingBytes > maxBytes ||
          (existingBytes > 0 && storedValidator == null)) {
        await _deleteIfExists(partFile);
        await _deleteIfExists(metaFile);
        existingBytes = 0;
        storedValidator = null;
      }

      final request = await _httpClient.getUrl(uri).timeout(downloadTimeout);
      request.followRedirects = false;
      final resuming = existingBytes > 0 && storedValidator != null;
      if (resuming) {
        request.headers.set(HttpHeaders.rangeHeader, 'bytes=$existingBytes-');
        request.headers.set(HttpHeaders.ifRangeHeader, storedValidator);
      }

      final response = await request.close().timeout(downloadTimeout);
      if (response.statusCode == HttpStatus.requestedRangeNotSatisfiable) {
        await response.drain<void>().timeout(downloadTimeout);
        await _deleteIfExists(partFile);
        await _deleteIfExists(metaFile);
        if (attempt < maxDownloadResumeAttempts) {
          continue;
        }
        throw const DataPackClientException('이동 정보를 내려받지 못했어요.');
      }

      final FileMode fileMode;
      var received = 0;
      if (response.statusCode == HttpStatus.partialContent) {
        final range = _parseContentRange(
          response.headers.value(HttpHeaders.contentRangeHeader),
        );
        if (!resuming || range == null || range.start != existingBytes) {
          await response.drain<void>().timeout(downloadTimeout);
          await _deleteIfExists(partFile);
          await _deleteIfExists(metaFile);
          throw const DataPackClientException('이동 정보를 내려받지 못했어요.');
        }
        if (range.total > maxBytes || range.total > _maxDataPackDownloadBytes) {
          await response.drain<void>().timeout(downloadTimeout);
          await _deleteIfExists(partFile);
          await _deleteIfExists(metaFile);
          throw const DataPackClientException('이동 정보 파일이 너무 큽니다.');
        }
        fileMode = FileMode.append;
        received = existingBytes;
      } else if (response.statusCode == HttpStatus.ok) {
        final contentLength = response.contentLength;
        if (contentLength > maxBytes ||
            contentLength > _maxDataPackDownloadBytes) {
          await response.drain<void>().timeout(downloadTimeout);
          await _deleteIfExists(partFile);
          await _deleteIfExists(metaFile);
          throw const DataPackClientException('이동 정보 파일이 너무 큽니다.');
        }
        final validator = _extractResumeValidator(response.headers);
        if (validator != null) {
          await metaFile.writeAsString(validator);
        } else {
          await _deleteIfExists(metaFile);
        }
        fileMode = FileMode.write;
      } else {
        await response.drain<void>().timeout(downloadTimeout);
        throw const DataPackClientException('이동 정보를 내려받지 못했어요.');
      }

      final sink = partFile.openWrite(mode: fileMode);
      var exceededLimit = false;
      try {
        await for (final chunk in response.timeout(streamIdleTimeout)) {
          received += chunk.length;
          if (received > maxBytes || received > _maxDataPackDownloadBytes) {
            exceededLimit = true;
            throw const DataPackClientException('이동 정보 파일이 너무 큽니다.');
          }
          sink.add(chunk);
        }
        await sink.flush();
        await sink.close();
      } on Object catch (primaryError) {
        await _closeSinkQuietly(sink);
        final canPreservePartial =
            !exceededLimit &&
            _isResumableStreamError(primaryError) &&
            partFile.existsSync() &&
            partFile.lengthSync() > 0 &&
            _readResumeValidator(metaFile) != null;
        if (canPreservePartial) {
          if (attempt < maxDownloadResumeAttempts) {
            continue;
          }
          rethrow;
        }
        await _deleteIfExists(partFile);
        await _deleteIfExists(metaFile);
        rethrow;
      }

      if (expectedSizeBytes != null &&
          received < expectedSizeBytes &&
          attempt < maxDownloadResumeAttempts &&
          received > 0 &&
          _readResumeValidator(metaFile) != null) {
        continue;
      }

      final temporary = File(
        '${directory.path}/${pack.id}-v${pack.version}.${uniqueTempToken()}.sqlite.gz.downloading',
      );
      await partFile.rename(temporary.path);
      await _deleteIfExists(metaFile);
      return temporary;
    }
  }

  /// Selects a matching delta entry for [pack] against [currentPointer],
  /// downloads and applies the delta patch, and installs the reconstructed
  /// SQLite file. Any mismatch, bound violation, decompression error, or
  /// network error returns `null` so the caller fails closed to full download.
  Future<DataPackInstallResult?> _tryInstallWithDelta({
    required DataPackManifest manifest,
    required DataPackManifestEntry pack,
    required Uri packBaseUri,
    required InstalledDataPackPointer? currentPointer,
    required Set<String> protectedVersions,
  }) async {
    if (manifest.deltas.isEmpty ||
        currentPointer == null ||
        currentPointer.id != pack.id) {
      return null;
    }
    final baseSha256 = currentPointer.sha256;
    if (baseSha256 == null || baseSha256.isEmpty) {
      return null;
    }
    final baseFile = File(currentPointer.path);
    if (!baseFile.existsSync()) {
      return null;
    }
    final delta = _selectMatchingDelta(
      deltas: manifest.deltas,
      fromPackSha256: baseSha256,
      targetPackSha256: pack.sqliteSha256,
      fullPackSizeBytes: pack.sizeBytes,
    );
    if (delta == null) {
      return null;
    }
    final directory = await installer.catalogDirectory.create(recursive: true);
    final patchFile = File(
      '${directory.path}/${pack.id}-v${pack.version}.${uniqueTempToken()}.delta.tmp',
    );
    final patchedSqliteFile = File(
      '${directory.path}/${pack.id}-v${pack.version}.${uniqueTempToken()}.sqlite.tmp',
    );
    try {
      final deltaUri = packBaseUri.resolve(delta.patchPath.toString());
      final downloaded = await _downloadDeltaPatchToFile(
        uri: deltaUri,
        delta: delta,
        destination: patchFile,
      );
      if (!downloaded) {
        return null;
      }
      final applied = await _deltaApplier.applyDelta(
        basePackFile: baseFile,
        patchFile: patchFile,
        outputFile: patchedSqliteFile,
        delta: delta,
      );
      switch (applied) {
        case DataPackDeltaApplyFailure(:final reason, :final message):
          developer.log(
            'deltaFallback=${reason.name} pack=${pack.id}-v${pack.version} msg=$message',
            name: 'DataPackUpdater',
          );
          return null;
        case DataPackDeltaApplySuccess(:final targetFile):
          final installResult = await installer.installFromSqliteFile(
            pack: pack,
            sqliteFile: targetFile,
            protectedVersions: protectedVersions,
            activateCurrent: false,
          );
          if (installResult.status != DataPackInstallStatus.installed) {
            developer.log(
              'deltaFallback=installRejected(${installResult.reason?.name}) pack=${pack.id}-v${pack.version}',
              name: 'DataPackUpdater',
            );
            return null;
          }
          return installResult;
      }
    } on Object catch (error) {
      developer.log(
        'deltaFallback=exception pack=${pack.id}-v${pack.version} error=$error',
        name: 'DataPackUpdater',
      );
      return null;
    } finally {
      await _deleteIfExists(patchFile);
      await _deleteIfExists(patchedSqliteFile);
    }
  }

  DataPackDeltaEntry? _selectMatchingDelta({
    required List<DataPackDeltaEntry> deltas,
    required String fromPackSha256,
    required String targetPackSha256,
    required int? fullPackSizeBytes,
  }) {
    for (final delta in deltas) {
      if (delta.fromPackSha256 != fromPackSha256 ||
          delta.targetPackSha256 != targetPackSha256) {
        continue;
      }
      if (delta.patchSizeBytes > maxDeltaPatchBytes) {
        continue;
      }
      if (fullPackSizeBytes != null &&
          delta.patchSizeBytes >= fullPackSizeBytes) {
        continue;
      }
      return delta;
    }
    return null;
  }

  Future<bool> _downloadDeltaPatchToFile({
    required Uri uri,
    required DataPackDeltaEntry delta,
    required File destination,
  }) async {
    if (!isAllowedDataPackTransportUri(uri, isReleaseMode: isReleaseMode)) {
      return false;
    }
    final maxBytes = delta.patchSizeBytes;
    final request = await _httpClient.getUrl(uri).timeout(downloadTimeout);
    request.followRedirects = false;
    final response = await request.close().timeout(downloadTimeout);
    if (response.statusCode != HttpStatus.ok) {
      await response.drain<void>().timeout(downloadTimeout);
      return false;
    }
    if (response.contentLength > maxBytes) {
      await response.drain<void>().timeout(downloadTimeout);
      return false;
    }
    final sink = destination.openWrite(mode: FileMode.write);
    var received = 0;
    try {
      await for (final chunk in response.timeout(streamIdleTimeout)) {
        received += chunk.length;
        if (received > maxBytes) {
          await _closeSinkQuietly(sink);
          return false;
        }
        sink.add(chunk);
      }
      await sink.flush();
      await sink.close();
      return received == delta.patchSizeBytes;
    } on Object {
      await _closeSinkQuietly(sink);
      return false;
    }
  }
}

enum UpdateTrigger { appStart, foregroundResume, userConsent }

enum _BundledSeedDecision { matchesSeed, seedNewer }

Future<void> _closeSinkQuietly(IOSink sink) async {
  try {
    await sink.flush();
  } catch (_) {}
  try {
    await sink.close();
  } catch (_) {}
}

String? _extractResumeValidator(HttpHeaders headers) {
  final etag = headers.value(HttpHeaders.etagHeader)?.trim();
  if (etag != null && etag.isNotEmpty) {
    return etag;
  }
  final lastModified = headers.value(HttpHeaders.lastModifiedHeader)?.trim();
  if (lastModified != null && lastModified.isNotEmpty) {
    return lastModified;
  }
  return null;
}

String? _readResumeValidator(File metaFile) {
  if (!metaFile.existsSync()) {
    return null;
  }
  final value = metaFile.readAsStringSync().trim();
  return value.isEmpty ? null : value;
}

({int start, int end, int total})? _parseContentRange(String? rawValue) {
  final trimmed = rawValue?.trim();
  if (trimmed == null) {
    return null;
  }
  final match = _contentRangePattern.firstMatch(trimmed);
  if (match == null) {
    return null;
  }
  final start = int.parse(match.group(1)!);
  final end = int.parse(match.group(2)!);
  final total = int.parse(match.group(3)!);
  if (end < start || end >= total) {
    return null;
  }
  return (start: start, end: end, total: total);
}

bool _isResumableStreamError(Object error) {
  return error is TimeoutException ||
      error is SocketException ||
      error is HttpException;
}

Future<void> _deleteIfExists(File file) async {
  if (file.existsSync()) {
    await file.delete();
  }
}

int _versionNumber(String version) {
  return int.tryParse(version) ?? 0;
}

bool _matchesOverride(
  DataPackManifestEntry pack,
  EmergencyOverrideManifest? override,
) {
  return override != null &&
      pack.id == override.id &&
      _versionNumber(pack.version) == _versionNumber(override.version);
}

void _protectVersion(
  Map<String, Set<String>> protectedVersionsByPackId, {
  required String id,
  required String version,
}) {
  protectedVersionsByPackId
      .putIfAbsent(id, () => <String>{})
      .add(_normalizedVersion(version));
}

String _normalizedVersion(String version) {
  return _versionNumber(version).toString();
}

/// salt + seed → sha256 → 첫 8 hex 자리를 정수로 파싱 → % 100 → 0~99 버킷.
///
/// 버킷은 seed에만 의존하므로 percentage와 독립적이다. percentage를 올려도
/// 기존 버킷이 변하지 않아 단조 편입(monotonic enrollment)이 자동 성립한다.
@visibleForTesting
int rolloutBucket(String salt, String seed) {
  final digest = sha256.convert(utf8.encode('$salt:$seed')).toString();
  return int.parse(digest.substring(0, 8), radix: 16) % 100;
}

/// [rolloutBucket] 결과가 [r.percentage] 미만이면 채택(true), 그렇지 않으면 보류(false).
///
/// percentage == 0 이면 항상 false(전면 heldOut = kill switch).
/// percentage == 100 이면 항상 true(전면 채택).
@visibleForTesting
bool rolloutApplies(String salt, RolloutManifest r) {
  return rolloutBucket(salt, r.seed) < r.percentage;
}
