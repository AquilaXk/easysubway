import 'dart:async';

import 'package:flutter/foundation.dart' show VoidCallback;

import 'catalog_database.dart';

/// Holds the active [CatalogDatabase] and supports live atomic hot-swap.
///
/// New reads immediately observe the swapped database while any in-flight reads
/// bound to a previous generation drain safely before the old SQLite handle is
/// closed. Registered listeners are notified synchronously right after the
/// atomic swap so repository caches invalidate before subsequent reads execute.
class CatalogDatabaseHandle {
  CatalogDatabaseHandle(
    CatalogDatabase initialDatabase, {
    int generation = 0,
    String artifactIdentity = '',
  }) : _current = _CatalogDatabaseSlot(
         database: initialDatabase,
         generation: generation,
         artifactIdentity: artifactIdentity,
       );

  _CatalogDatabaseSlot _current;
  final Set<_CatalogDatabaseSlot> _draining = <_CatalogDatabaseSlot>{};
  final Set<VoidCallback> _listeners = <VoidCallback>{};
  bool _closed = false;

  CatalogDatabase get database {
    if (_closed) {
      throw StateError('CatalogDatabaseHandle is closed.');
    }
    return _current.database;
  }

  int get generation => _current.generation;
  String get artifactIdentity => _current.artifactIdentity;
  bool get isClosed => _closed;
  int get activeReadCount => _current.activeReads;
  int get drainingCount => _draining.length;

  void addSwapListener(VoidCallback listener) {
    if (_closed) {
      return;
    }
    _listeners.add(listener);
  }

  void removeSwapListener(VoidCallback listener) {
    _listeners.remove(listener);
  }

  /// Runs [action] against the current [CatalogDatabase], keeping that
  /// generation pinned until [action] finishes so a concurrent [swap] waits for
  /// active reads to drain before closing the replaced database.
  Future<T> withDatabase<T>(
    Future<T> Function(CatalogDatabase database) action,
  ) async {
    if (_closed) {
      throw StateError('CatalogDatabaseHandle is closed.');
    }
    final slot = _current;
    slot.activeReads++;
    try {
      return await action(slot.database);
    } finally {
      slot.activeReads--;
      slot.completeIfDrained();
    }
  }

  /// Atomically switches the active database to [nextDatabase], notifies swap
  /// listeners synchronously so caches invalidate immediately, and then drains
  /// and closes the previous database handle.
  Future<void> swap(
    CatalogDatabase nextDatabase, {
    int? generation,
    String artifactIdentity = '',
  }) async {
    if (_closed) {
      await nextDatabase.close();
      throw StateError('CatalogDatabaseHandle is closed.');
    }
    if (identical(nextDatabase, _current.database)) {
      return;
    }
    final previous = _current;
    _current = _CatalogDatabaseSlot(
      database: nextDatabase,
      generation: generation ?? (previous.generation + 1),
      artifactIdentity: artifactIdentity,
    );
    previous.retired = true;
    _draining.add(previous);
    for (final listener in List<VoidCallback>.of(_listeners)) {
      listener();
    }
    await _drainAndCloseSlot(previous);
  }

  Future<void> close() async {
    if (_closed) {
      return;
    }
    _closed = true;
    _listeners.clear();
    final current = _current;
    current.retired = true;
    final slotsToClose = <_CatalogDatabaseSlot>{..._draining, current};
    await Future.wait(slotsToClose.map(_drainAndCloseSlot));
  }

  Future<void> _drainAndCloseSlot(_CatalogDatabaseSlot slot) {
    return slot.closeFuture ??= () async {
      try {
        await slot.waitUntilDrained();
        await slot.database.close();
      } finally {
        _draining.remove(slot);
      }
    }();
  }
}

class _CatalogDatabaseSlot {
  _CatalogDatabaseSlot({
    required this.database,
    required this.generation,
    required this.artifactIdentity,
  });

  final CatalogDatabase database;
  final int generation;
  final String artifactIdentity;
  int activeReads = 0;
  bool retired = false;
  Completer<void>? _drained;
  Future<void>? closeFuture;

  Future<void> waitUntilDrained() {
    if (activeReads == 0) {
      return Future<void>.value();
    }
    return (_drained ??= Completer<void>()).future;
  }

  void completeIfDrained() {
    if (retired &&
        activeReads == 0 &&
        _drained != null &&
        !_drained!.isCompleted) {
      _drained!.complete();
    }
  }
}

/// Executes [action] with a generation-pinned [CatalogDatabase] lease when
/// [handle] is present, or directly against [database] for static callers.
Future<T> withCatalogDatabase<T>({
  required CatalogDatabaseHandle? handle,
  required CatalogDatabase? database,
  required Future<T> Function(CatalogDatabase db) action,
}) {
  if (handle != null) {
    return handle.withDatabase(action);
  }
  return action(database!);
}
