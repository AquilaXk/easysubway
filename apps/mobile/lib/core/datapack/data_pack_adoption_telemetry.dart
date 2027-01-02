import 'dart:developer' as developer;

import 'data_pack_update_policy.dart';
import 'data_pack_update_state.dart';

/// Non-identifying OTA adoption path for datapack update checks.
enum DataPackAdoptionPath { seedSync, delta, full, stale }

/// Privacy-safe telemetry event emitted when a datapack update check resolves
/// to an adoption path (`seedSync`, `delta`, `full`, or `stale`).
///
/// Contains zero PII, device identifiers, or rollout salt.
class DataPackAdoptionEvent {
  const DataPackAdoptionEvent({
    required this.path,
    required this.trigger,
    required this.recordedAt,
    this.releaseSequence,
    this.softTtlStage,
  });

  final DataPackAdoptionPath path;
  final UpdateTrigger trigger;
  final DateTime recordedAt;
  final int? releaseSequence;
  final DataPackSoftTtlStage? softTtlStage;

  Map<String, Object?> toJson() => {
    'path': path.name,
    'trigger': trigger.name,
    'recordedAtUtc': recordedAt.toUtc().toIso8601String(),
    if (releaseSequence != null) 'releaseSequence': releaseSequence,
    if (softTtlStage != null) 'softTtlStage': softTtlStage!.name,
  };
}

/// Persistent local counters for non-identifying datapack adoption paths.
class DataPackAdoptionCounters {
  const DataPackAdoptionCounters({
    this.seedSync = 0,
    this.delta = 0,
    this.full = 0,
    this.stale = 0,
  });

  factory DataPackAdoptionCounters.fromJson(Map<String, Object?> json) {
    return DataPackAdoptionCounters(
      seedSync: _nonNegativeCounter(json['seedSync']),
      delta: _nonNegativeCounter(json['delta']),
      full: _nonNegativeCounter(json['full']),
      stale: _nonNegativeCounter(json['stale']),
    );
  }

  static const DataPackAdoptionCounters empty = DataPackAdoptionCounters();

  final int seedSync;
  final int delta;
  final int full;
  final int stale;

  int get total => seedSync + delta + full + stale;

  DataPackAdoptionCounters increment(DataPackAdoptionPath path) {
    return switch (path) {
      DataPackAdoptionPath.seedSync => DataPackAdoptionCounters(
        seedSync: seedSync + 1,
        delta: delta,
        full: full,
        stale: stale,
      ),
      DataPackAdoptionPath.delta => DataPackAdoptionCounters(
        seedSync: seedSync,
        delta: delta + 1,
        full: full,
        stale: stale,
      ),
      DataPackAdoptionPath.full => DataPackAdoptionCounters(
        seedSync: seedSync,
        delta: delta,
        full: full + 1,
        stale: stale,
      ),
      DataPackAdoptionPath.stale => DataPackAdoptionCounters(
        seedSync: seedSync,
        delta: delta,
        full: full,
        stale: stale + 1,
      ),
    };
  }

  Map<String, int> toJson() => {
    'seedSync': seedSync,
    'delta': delta,
    'full': full,
    'stale': stale,
  };

  @override
  bool operator ==(Object other) {
    return other is DataPackAdoptionCounters &&
        other.seedSync == seedSync &&
        other.delta == delta &&
        other.full == full &&
        other.stale == stale;
  }

  @override
  int get hashCode => Object.hash(seedSync, delta, full, stale);
}

typedef DataPackAdoptionEventSink = void Function(DataPackAdoptionEvent event);

Future<void> recordDataPackAdoption({
  required DataPackUpdateStateRepository stateRepository,
  required DataPackAdoptionPath path,
  required UpdateTrigger trigger,
  required DateTime now,
  int? releaseSequence,
  DataPackSoftTtlStage? softTtlStage,
  DataPackAdoptionEventSink? onAdoptionEvent,
}) async {
  final recordedAt = now.toUtc();
  await stateRepository.recordAdoptionPath(path, recordedAt: recordedAt);
  final event = DataPackAdoptionEvent(
    path: path,
    trigger: trigger,
    recordedAt: recordedAt,
    releaseSequence: releaseSequence,
    softTtlStage: softTtlStage,
  );
  developer.log(
    'adoptionPath=${path.name} trigger=${trigger.name} '
    'seq=${releaseSequence ?? 0} '
    'stage=${softTtlStage?.name ?? 'unknown'}',
    name: 'DataPackUpdater',
  );
  onAdoptionEvent?.call(event);
}

Future<void> recordStaleAdoptionIfHardExpired({
  required DataPackUpdateStateRepository stateRepository,
  required UpdateTrigger trigger,
  required DateTime now,
  DateTime? bundledPackExpiresAt,
  Duration softWindow = defaultDataPackSoftTtlWindow,
  int? releaseSequence,
  DataPackAdoptionEventSink? onAdoptionEvent,
}) async {
  final cache = await stateRepository.readManifestCache();
  final expiresAt = cache?.expiresAt ?? bundledPackExpiresAt?.toUtc();
  if (expiresAt == null) {
    return;
  }
  final stage = evaluateDataPackSoftTtlStage(
    evaluationAt: now,
    freshnessExpiresAt: expiresAt,
    softExpiresAt: cache?.softExpiresAt,
    softWindow: softWindow,
  );
  if (stage != DataPackSoftTtlStage.hardExpired) {
    return;
  }
  await recordDataPackAdoption(
    stateRepository: stateRepository,
    path: DataPackAdoptionPath.stale,
    trigger: trigger,
    now: now,
    releaseSequence: releaseSequence,
    softTtlStage: stage,
    onAdoptionEvent: onAdoptionEvent,
  );
}

int _nonNegativeCounter(Object? value) {
  if (value is int && value > 0) {
    return value;
  }
  return 0;
}
