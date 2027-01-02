import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:isolate';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'data_pack_client.dart';
import 'data_pack_file_integrity.dart';
import 'data_pack_manifest.dart';

// 데이터팩 다운로드·이어받기 보조 함수. DataPackUpdater/DataPackInstaller 전용이다.
final _contentRangePattern = RegExp(r'^bytes (\d+)-(\d+)/(\d+)$');

// Heuristic retention window for cross-session resumable .part/.part.meta pairs.
const Duration defaultStalePartialRetention = Duration(hours: 24);

Future<void> closeSinkQuietly(IOSink sink) async {
  try {
    await sink.flush();
  } catch (_) {}
  try {
    await sink.close();
  } catch (_) {}
}

String? extractResumeValidator(HttpHeaders headers) {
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

String? readResumeValidator(File metaFile) {
  if (!metaFile.existsSync()) {
    return null;
  }
  final value = metaFile.readAsStringSync().trim();
  return value.isEmpty ? null : value;
}

({int start, int end, int total})? parseContentRange(String? rawValue) {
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

bool isResumableStreamError(Object error) {
  return error is TimeoutException ||
      error is SocketException ||
      error is HttpException;
}

bool isUnrecoverableDownloadStatus(int statusCode) {
  return statusCode >= 400 && statusCode < 500;
}

Future<void> deleteIfExists(File file) async {
  if (file.existsSync()) {
    await file.delete();
  }
}

int compareDataPackVersions(String a, String b) {
  final aParts = a.split('.');
  final bParts = b.split('.');
  final len = aParts.length > bParts.length ? aParts.length : bParts.length;
  for (var i = 0; i < len; i++) {
    final aPart = i < aParts.length ? aParts[i] : '0';
    final bPart = i < bParts.length ? bParts[i] : '0';
    final aInt = int.tryParse(aPart);
    final bInt = int.tryParse(bPart);
    final cmp = (aInt != null && bInt != null)
        ? aInt.compareTo(bInt)
        : aPart.compareTo(bPart);
    if (cmp != 0) return cmp;
  }
  return a.compareTo(b);
}

bool _containsDataPackVersion(Set<String> versions, String versionText) {
  if (versions.contains(versionText)) {
    return true;
  }
  final parsedInt = int.tryParse(versionText);
  return parsedInt != null && versions.contains(parsedInt.toString());
}

String? _partialVersionText(String filePath, String packId) {
  final pattern = RegExp(
    '^${RegExp.escape(packId)}-v([0-9]+(?:\\.[0-9A-Za-z_]+)*?)'
    '(?:\\.[0-9a-fA-F]{12})?\\.sqlite(?:\\.gz)?\\.part(?:\\.meta)?\$',
  );
  return pattern.firstMatch(p.basename(filePath))?.group(1);
}

/// Removes `.part` and `.meta` residuals for [packId] that belong to versions
/// already installed or superseded by [highestKeptVersion], while preserving
/// newer in-progress versions and uninstalled [protectedVersions].
Future<void> pruneObsoletePackPartials(
  Directory catalogDirectory, {
  required String packId,
  required Set<String> installedVersions,
  required String? highestKeptVersion,
  required Set<String> protectedVersions,
}) async {
  if (!catalogDirectory.existsSync()) {
    return;
  }
  await for (final entity in catalogDirectory.list()) {
    if (entity is! File) continue;
    final versionText = _partialVersionText(entity.path, packId);
    if (versionText == null) continue;
    final isInstalled = _containsDataPackVersion(
      installedVersions,
      versionText,
    );
    final isProtected = _containsDataPackVersion(
      protectedVersions,
      versionText,
    );
    final isSuperseded =
        highestKeptVersion != null &&
        compareDataPackVersions(versionText, highestKeptVersion) <= 0;
    if (isInstalled || (isSuperseded && !isProtected)) {
      await _safeDeleteQuietly(entity);
    }
  }
}

/// Removes older-version or mismatched-hash `.part`/`.meta` residuals for
/// [packId] before starting a download for [targetVersion], while keeping the
/// active target [keepPartPath]/[keepMetaPath] and any [protectedVersions].
Future<void> pruneSupersededPackPartialsForTarget(
  Directory catalogDirectory, {
  required String packId,
  required String targetVersion,
  required String keepPartPath,
  required String keepMetaPath,
  Set<String> protectedVersions = const {},
}) async {
  if (!catalogDirectory.existsSync()) {
    return;
  }
  await for (final entity in catalogDirectory.list()) {
    if (entity is! File) continue;
    if (entity.path == keepPartPath || entity.path == keepMetaPath) continue;
    final versionText = _partialVersionText(entity.path, packId);
    if (versionText == null) continue;
    final cmp = compareDataPackVersions(versionText, targetVersion);
    if (cmp == 0 ||
        (cmp < 0 &&
            !_containsDataPackVersion(protectedVersions, versionText))) {
      await _safeDeleteQuietly(entity);
    }
  }
}

Uri packBaseUriForManifest(Uri manifestUri) {
  final manifestDirectory = manifestUri.resolve('./');
  final pathSegments = manifestUri.pathSegments;
  if (pathSegments.length >= 2 &&
      pathSegments[pathSegments.length - 2] == 'catalog' &&
      pathSegments.last == 'current.json') {
    return manifestDirectory.resolve('../');
  }
  return manifestDirectory;
}

/// Cleans transient install files (`.tmp`, `.downloading`, etc.) and sweeps
/// orphaned or expired `.part` / `.meta` download residuals without breaking
/// fresh in-progress Range-resumable `.part` + `.part.meta` pairs.
Future<void> sweepCatalogTempAndPartials(
  Directory catalogDirectory, {
  required DateTime nowUtc,
  Duration stalePartialRetention = defaultStalePartialRetention,
  bool includeAllPartials = false,
}) async {
  final entities = await catalogDirectory.list().toList();
  final partFiles = <String, File>{};
  final metaFiles = <String, File>{};
  for (final entity in entities) {
    if (entity is! File) continue;
    final name = p.basename(entity.path);
    if (name.endsWith('.tmp') ||
        name.endsWith('.downloading') ||
        name.endsWith('.gz.tmp') ||
        name.endsWith('.delta.tmp') ||
        name.endsWith('.sqlite.tmp')) {
      await _safeDeleteQuietly(entity);
      continue;
    }
    if (name.endsWith('.part')) {
      partFiles[entity.path] = entity;
    } else if (name.endsWith('.meta')) {
      metaFiles[entity.path] = entity;
    }
  }

  if (includeAllPartials) {
    for (final file in [...partFiles.values, ...metaFiles.values]) {
      await _safeDeleteQuietly(file);
    }
    return;
  }

  final cutoff = nowUtc.subtract(stalePartialRetention);
  for (final entry in partFiles.entries) {
    final partPath = entry.key;
    final partFile = entry.value;
    final metaPath = '$partPath.meta';
    final metaFile = metaFiles.remove(metaPath);
    final validator = metaFile == null ? null : readResumeValidator(metaFile);
    final isExpired =
        partFile.existsSync() &&
        partFile.lastModifiedSync().toUtc().isBefore(cutoff);
    if (metaFile == null || validator == null || isExpired) {
      await _safeDeleteQuietly(partFile);
      if (metaFile != null) {
        await _safeDeleteQuietly(metaFile);
      }
    }
  }
  // Delete any remaining orphaned .meta files that have no matching .part file.
  for (final orphanMeta in metaFiles.values) {
    await _safeDeleteQuietly(orphanMeta);
  }
}

Future<void> _safeDeleteQuietly(File file) async {
  try {
    if (file.existsSync()) {
      await file.delete();
    }
  } on FileSystemException {
    // Best-effort sweep; ignore races with concurrent cleanup.
  }
}

DataPackDeltaEntry? selectMatchingDeltaEntry({
  required List<DataPackDeltaEntry> deltas,
  required String fromPackSha256,
  required String targetPackSha256,
  required int? fullPackSizeBytes,
  required int maxDeltaPatchBytes,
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

Future<bool> downloadDeltaPatchToFile({
  required HttpClient httpClient,
  required Uri uri,
  required DataPackDeltaEntry delta,
  required File destination,
  required bool isReleaseMode,
  required Duration downloadTimeout,
  required Duration streamIdleTimeout,
}) async {
  if (!isAllowedDataPackTransportUri(uri, isReleaseMode: isReleaseMode)) {
    return false;
  }
  final maxBytes = delta.patchSizeBytes;
  final request = await httpClient.getUrl(uri).timeout(downloadTimeout);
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
        await closeSinkQuietly(sink);
        return false;
      }
      sink.add(chunk);
    }
    await sink.flush();
    await sink.close();
    return received == delta.patchSizeBytes;
  } on Object {
    await closeSinkQuietly(sink);
    return false;
  }
}

int dataPackVersionNumber(String version) => int.tryParse(version) ?? 0;

bool matchesEmergencyOverride(
  DataPackManifestEntry pack,
  EmergencyOverrideManifest? override,
) {
  return override != null &&
      pack.id == override.id &&
      dataPackVersionNumber(pack.version) ==
          dataPackVersionNumber(override.version);
}

void protectDataPackVersion(
  Map<String, Set<String>> protectedVersionsByPackId, {
  required String id,
  required String version,
}) {
  protectedVersionsByPackId
      .putIfAbsent(id, () => <String>{})
      .add(dataPackVersionNumber(version).toString());
}

Future<String?> inflateGzipToFile({
  required File compressedFile,
  required File targetFile,
  required int maxOutputBytes,
}) {
  final compressedPath = compressedFile.path;
  final targetPath = targetFile.path;
  return Isolate.run(() {
    final output = Sha256DigestSink();
    final hashInput = sha256.startChunkedConversion(output);
    final reader = File(compressedPath).openSync();
    final writer = File(targetPath).openSync(mode: FileMode.writeOnly);
    final decompressSink = _InflateToFileSink(
      writer: writer,
      hashInput: hashInput,
      maxOutputBytes: maxOutputBytes,
    );
    try {
      final gzipInput = gzip.decoder.startChunkedConversion(decompressSink);
      const chunkSize = 64 * 1024;
      while (true) {
        final chunk = reader.readSync(chunkSize);
        if (chunk.isEmpty) {
          break;
        }
        gzipInput.add(chunk);
      }
      gzipInput.close();
      writer.flushSync();
      hashInput.close();
      return output.value.toString();
    } on _MaxOutputBytesExceededException {
      hashInput.close();
      return null;
    } on FormatException {
      hashInput.close();
      return null;
    } finally {
      reader.closeSync();
      writer.closeSync();
    }
  });
}

class _MaxOutputBytesExceededException implements Exception {
  const _MaxOutputBytesExceededException();
}

class _InflateToFileSink implements Sink<List<int>> {
  _InflateToFileSink({
    required this.writer,
    required this.hashInput,
    required this.maxOutputBytes,
  });

  final RandomAccessFile writer;
  final Sink<List<int>> hashInput;
  final int maxOutputBytes;
  int _totalBytes = 0;

  @override
  void add(List<int> chunk) {
    _totalBytes += chunk.length;
    if (_totalBytes > maxOutputBytes) {
      throw const _MaxOutputBytesExceededException();
    }
    hashInput.add(chunk);
    writer.writeFromSync(chunk);
  }

  @override
  void close() {}
}

/// salt + seed → sha256 → 첫 8 hex 자리를 정수로 파싱 → % 100 → 0~99 버킷.
///
/// 버킷은 seed에만 의존하므로 percentage와 독립적이다. percentage를 올려도
/// 기존 버킷이 변하지 않아 단조 편입(monotonic enrollment)이 자동 성립한다.
int rolloutBucket(String salt, String seed) {
  final digest = sha256.convert(utf8.encode('$salt:$seed')).toString();
  return int.parse(digest.substring(0, 8), radix: 16) % 100;
}

/// [rolloutBucket] 결과가 [r.percentage] 미만이면 채택(true), 그렇지 않으면 보류(false).
///
/// percentage == 0 이면 항상 false(전면 heldOut = kill switch).
/// percentage == 100 이면 항상 true(전면 채택).
bool rolloutApplies(String salt, RolloutManifest r) {
  return rolloutBucket(salt, r.seed) < r.percentage;
}
