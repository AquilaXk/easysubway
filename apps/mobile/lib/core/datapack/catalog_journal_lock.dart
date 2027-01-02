import 'dart:async';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'atomic_file_replace.dart';

// Heuristic safety bounds for cross-isolate catalog journal locking.
const Duration defaultCatalogJournalLockTimeout = Duration(seconds: 5);
const Duration defaultCatalogJournalStaleLockAge = Duration(seconds: 30);

class CatalogJournalLockTimeoutException implements Exception {
  const CatalogJournalLockTimeoutException(this.lockPath, this.timeout);

  final String lockPath;
  final Duration timeout;

  @override
  String toString() =>
      'CatalogJournalLockTimeoutException: timed out after '
      '${timeout.inMilliseconds}ms waiting for $lockPath';
}

/// Serializes catalog journal recovery and pointer swaps across both async
/// callers in the same isolate and concurrent isolates (main vs WorkManager).
///
/// POSIX `fcntl` file locks are per-process and do not exclude two Dart
/// isolates inside the same Android process, so cross-isolate mutual exclusion
/// uses atomic symlink creation (`Link.createSync`), falling back to
/// `FileLock.exclusive` only if symlink creation is unsupported.
class CatalogJournalLock {
  CatalogJournalLock._();

  static const String lockFileName = '.catalog.lock';
  static final Map<String, Future<void>> _inIsolateQueues =
      <String, Future<void>>{};

  static Future<T> withLock<T>(
    Directory catalogDirectory,
    Future<T> Function() action, {
    Duration acquireTimeout = defaultCatalogJournalLockTimeout,
    Duration staleLockAge = defaultCatalogJournalStaleLockAge,
    DateTime Function()? now,
  }) {
    final key = p.normalize(catalogDirectory.absolute.path);
    final previous = _inIsolateQueues[key];
    final gate = Completer<void>();
    final tail = gate.future;
    _inIsolateQueues[key] = tail;

    Future<T> run() async {
      if (previous != null) {
        try {
          await previous;
        } catch (_) {
          // A failed predecessor must not wedge subsequent callers.
        }
      }
      try {
        return await _withCrossIsolateLock(
          catalogDirectory,
          action,
          acquireTimeout: acquireTimeout,
          staleLockAge: staleLockAge,
          now: now ?? DateTime.now,
        );
      } finally {
        if (identical(_inIsolateQueues[key], tail)) {
          unawaited(_inIsolateQueues.remove(key));
        }
        if (!gate.isCompleted) {
          gate.complete();
        }
      }
    }

    return run();
  }

  static Future<T> _withCrossIsolateLock<T>(
    Directory catalogDirectory,
    Future<T> Function() action, {
    required Duration acquireTimeout,
    required Duration staleLockAge,
    required DateTime Function() now,
  }) async {
    await catalogDirectory.create(recursive: true);
    final lockPath = p.join(catalogDirectory.path, lockFileName);
    final token = uniqueTempToken();
    final elapsed = Stopwatch()..start();
    var retryDelayMs = 10;

    while (true) {
      final attemptNow = now().toUtc();
      final ownerTag =
          'pid=$pid;ts=${attemptNow.millisecondsSinceEpoch};token=$token';
      try {
        Link(lockPath).createSync(ownerTag);
        try {
          return await action();
        } finally {
          _releaseSymlinkLock(lockPath, ownerTag);
        }
      } on FileSystemException {
        if (!_lockEntryExists(lockPath)) {
          // Symlink creation failed for a non-EEXIST reason (e.g. restricted FS).
          return _withFallbackFileLock(
            p.join(catalogDirectory.path, '$lockFileName.flock'),
            action,
          );
        }
        if (_tryBreakStaleSymlinkLock(lockPath, attemptNow, staleLockAge)) {
          continue;
        }
        if (elapsed.elapsed >= acquireTimeout) {
          throw CatalogJournalLockTimeoutException(lockPath, acquireTimeout);
        }
        await Future<void>.delayed(Duration(milliseconds: retryDelayMs));
        if (retryDelayMs < 50) {
          retryDelayMs = (retryDelayMs * 2).clamp(10, 50);
        }
      }
    }
  }

  static bool _lockEntryExists(String lockPath) {
    return FileSystemEntity.typeSync(lockPath, followLinks: false) !=
        FileSystemEntityType.notFound;
  }

  static bool _tryBreakStaleSymlinkLock(
    String lockPath,
    DateTime nowUtc,
    Duration staleLockAge,
  ) {
    try {
      final link = Link(lockPath);
      final target = link.targetSync();
      final tsMatch = RegExp(r'(?:^|;)ts=(\d+)(?:;|$)').firstMatch(target);
      if (tsMatch == null) {
        return false;
      }
      final createdAtMs = int.tryParse(tsMatch.group(1)!);
      if (createdAtMs == null) {
        return false;
      }
      final ageMs = nowUtc.millisecondsSinceEpoch - createdAtMs;
      if (ageMs < staleLockAge.inMilliseconds) {
        return false;
      }
      if (link.targetSync() == target) {
        link.deleteSync();
        return true;
      }
    } on FileSystemException {
      // Another isolate already released or rotated the lock.
    }
    return false;
  }

  static void _releaseSymlinkLock(String lockPath, String expectedOwnerTag) {
    try {
      final link = Link(lockPath);
      if (link.targetSync() == expectedOwnerTag) {
        link.deleteSync();
      }
    } on FileSystemException {
      // Best-effort cleanup; lock may already be gone.
    }
  }

  static Future<T> _withFallbackFileLock<T>(
    String flockPath,
    Future<T> Function() action,
  ) async {
    final raf = await File(flockPath).open(mode: FileMode.write);
    try {
      await raf.lock(FileLock.exclusive);
      try {
        return await action();
      } finally {
        await raf.unlock();
      }
    } finally {
      await raf.close();
    }
  }
}
