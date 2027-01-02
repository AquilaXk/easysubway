import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart' show Offset;

import '../../realtime/realtime_repository.dart';
import '../domain/realtime_train_coverage.dart';
import '../domain/realtime_train_projector.dart';

/// 실시간 열차 위치 기본 폴링 주기(서버 TOPIS 일일 한도 보호 + 90초 freshness TTL 정합).
const Duration kRealtimeTrainPollInterval = Duration(seconds: 30);

/// 동일 노선에 대한 최소 재요청 간격(팬 반복 시 쿼터 보호).
const Duration kRealtimeTrainLineCooldown = Duration(seconds: 25);

/// 팬/줌 정지 후 신규 노출 노선을 조회하기 전 디바운스 대기 시간.
const Duration kRealtimeTrainViewportDebounce = Duration(milliseconds: 400);

/// 마지막 성공 스냅샷의 최대 유지 시간(서버 freshness TTL 90초와 정합).
const Duration kRealtimeTrainStaleTtl = Duration(seconds: 90);

/// 한 폴링 사이클에서 동시에 조회하는 최대 노선 수(도심 환승 밀집 구간 쿼터 보호).
const int kRealtimeTrainMaxLinesPerCycle = 3;

/// 가시 노선이 [kRealtimeTrainMaxLinesPerCycle]을 넘을 때 미조회 잔여 노선을 이어서
/// 가져오는 후속 배치 대기 시간(동시 버스트 억제 + 2·4·9호선 기아 방지).
const Duration kRealtimeTrainOverflowBatchDelay = Duration(milliseconds: 1200);

/// 제공기관 쿼터 초과(PROVIDER_QUOTA_EXCEEDED/PROVIDER_RATE_LIMITED) 수신 시
/// 추가 폴링을 멈추는 백오프 시간(서버 quota 서킷 60초와 정합).
const Duration kRealtimeTrainQuotaBackoff = Duration(seconds: 60);

/// 이전 관측 위치에서 새 관측 위치로 보간 전환하기 위한 열차 항목.
class RealtimeTrainTransition {
  const RealtimeTrainTransition({
    required this.fromPosition,
    required this.fromHeadingRadians,
    required this.target,
  });

  final Offset fromPosition;
  final double fromHeadingRadians;
  final ProjectedRealtimeTrain target;

  bool get hasMovement =>
      (fromPosition - target.sourcePosition).distanceSquared > 0.25 ||
      (fromHeadingRadians - target.headingRadians).abs() > 0.01;

  ProjectedRealtimeTrain evaluate(double t) {
    final clamped = t.clamp(0.0, 1.0);
    if (clamped >= 1.0 || !hasMovement) {
      return target;
    }
    return target.copyWith(
      sourcePosition: Offset.lerp(fromPosition, target.sourcePosition, clamped),
      headingRadians: lerpAngleRadians(
        fromHeadingRadians,
        target.headingRadians,
        clamped,
      ),
    );
  }
}

class _CachedRealtimeTrain {
  const _CachedRealtimeTrain({
    required this.train,
    required this.observedAt,
    required this.serverObservedAge,
  });

  final ProjectedRealtimeTrain train;
  final DateTime observedAt;

  /// 서버 수신 시각(`snapshot.receivedAt`)과 제공기관 관측 시각(`providerReceivedAt`)의
  /// 시차(단말기 시계 편향과 무관한 서버 도메인 경과 시간).
  final Duration serverObservedAge;
}

class _LineCacheEntry {
  _LineCacheEntry({
    required this.fetchedAt,
    required this.observedAt,
    required this.trains,
  });

  final DateTime fetchedAt;
  final DateTime observedAt;
  final List<_CachedRealtimeTrain> trains;
}

/// 노선도 실시간 열차 위치 조회·캐시·전환 보간 상태 컨트롤러.
///
/// - 현재 뷰포트에 들어온 수도권 지원 노선(최대 19개)만 선택적으로 조회한다.
/// - 배율이 임계 미만이거나 비지원 권역·백그라운드 상태이면 폴링을 중지한다.
/// - `fresh` 응답만 수용하며 `stale`/`unsupported`는 즉시 거부·캐시 제거한다.
/// - `unavailable`/네트워크 예외 시에는 `providerReceivedAt`/`snapshot.receivedAt`
///   실관측 경과 기준 90초(staleTtl) 상한 내 항목만 유지하고 만료 시 제거한다.
class RealtimeTrainController extends ChangeNotifier {
  RealtimeTrainController({
    required this.repository,
    this.pollInterval = kRealtimeTrainPollInterval,
    this.lineCooldown = kRealtimeTrainLineCooldown,
    this.viewportDebounce = kRealtimeTrainViewportDebounce,
    this.staleTtl = kRealtimeTrainStaleTtl,
    this.maxLinesPerCycle = kRealtimeTrainMaxLinesPerCycle,
    this.overflowBatchDelay = kRealtimeTrainOverflowBatchDelay,
    this.quotaBackoff = kRealtimeTrainQuotaBackoff,
    Clock? clockOverride,
  }) : _clock = clockOverride ?? clock;

  final RealtimeTrainPositionRepository repository;
  final Duration pollInterval;
  final Duration lineCooldown;
  final Duration viewportDebounce;
  final Duration staleTtl;
  final int maxLinesPerCycle;
  final Duration overflowBatchDelay;
  final Duration quotaBackoff;
  final Clock _clock;

  RealtimeTrainProjector? _projector;
  bool _active = true;
  bool _visibleByZoom = false;
  String? _priorityLineId;
  DateTime? _quotaBackoffUntil;
  List<RealtimeCoveredLine> _visibleLines = const [];

  final Map<String, _LineCacheEntry> _lineCache = <String, _LineCacheEntry>{};
  final Map<String, DateTime> _lastAttemptAt = <String, DateTime>{};
  final Set<String> _inFlightLines = <String>{};
  final Set<String> _networkFailureLines = <String>{};
  final Map<String, ({Offset position, double heading})> _lastRenderedState =
      <String, ({Offset position, double heading})>{};

  List<RealtimeTrainTransition> _transitions = const [];
  List<ProjectedRealtimeTrain> _settledTargets = const [];
  int _transitionGeneration = 0;
  bool _hasMovementInLatestTransition = false;
  Timer? _pollTimer;
  Timer? _debounceTimer;
  Timer? _overflowTimer;
  bool _disposed = false;
  int _projectorGeneration = 0;

  List<RealtimeTrainTransition> get transitions => _transitions;
  int get transitionGeneration => _transitionGeneration;
  bool get hasMovementInLatestTransition => _hasMovementInLatestTransition;
  bool get isPolling => _pollTimer != null && _pollTimer!.isActive;

  /// 최근 열차 위치 조회에서 전송 계층(네트워크/타임아웃) 실패가 발생한 노선이 있는지.
  bool get hasNetworkFailure => _networkFailureLines.isNotEmpty;

  /// 지정 노선의 최근 열차 위치 조회가 전송 계층(네트워크/타임아웃) 실패였는지.
  bool isLineNetworkFailure(String lineId) =>
      _networkFailureLines.contains(lineId);

  /// 현재 보간 진행률 [t] (0..1)의 열차 목록을 반환한다.
  List<ProjectedRealtimeTrain> evaluateAt(double t) {
    if (_transitions.isEmpty) {
      return const [];
    }
    if (t >= 1.0 || !_hasMovementInLatestTransition) {
      return _settledTargets;
    }
    return [for (final item in _transitions) item.evaluate(t)];
  }

  /// 앱 라이프사이클 또는 화면 가시성 변화 반영.
  void setActive(bool active) {
    if (_disposed || _active == active) {
      return;
    }
    _active = active;
    if (!_active) {
      _stopTimers();
    } else {
      _syncPollingState(immediate: true);
    }
  }

  /// 노선도 데이터·뷰포트·배율 변화를 반영한다.
  void updateContext({
    required RealtimeTrainProjector projector,
    required bool visibleByZoom,
    required List<RealtimeCoveredLine> visibleLines,
    String? priorityLineId,
  }) {
    if (_disposed) {
      return;
    }
    final projectorChanged = !identical(_projector, projector);
    var needsTransitionRebuild = false;
    if (projectorChanged) {
      final regionChanged =
          _projector != null &&
          _projector!.selectedRegion != projector.selectedRegion;
      _projector = projector;
      _projectorGeneration++;
      if (regionChanged) {
        _lineCache.clear();
        _lastAttemptAt.clear();
        _networkFailureLines.clear();
        _lastRenderedState.clear();
        needsTransitionRebuild = true;
      }
    }

    final zoomBecameVisible = !_visibleByZoom && visibleByZoom;
    _visibleByZoom = visibleByZoom;
    _priorityLineId = priorityLineId;

    final nextLineIds = _prioritizedLines(visibleLines, priorityLineId);
    final linesChanged = !_sameLineList(_visibleLines, nextLineIds);
    _visibleLines = nextLineIds;

    if (!_visibleByZoom || !projector.hasCoverage || _visibleLines.isEmpty) {
      _stopTimers();
      if (needsTransitionRebuild || (linesChanged && _transitions.isNotEmpty)) {
        _rebuildTransitions(notify: true);
      }
      return;
    }

    if (needsTransitionRebuild || (linesChanged && _lineCache.isNotEmpty)) {
      _rebuildTransitions(notify: true);
    }

    if (!_active) {
      return;
    }

    if (zoomBecameVisible || projectorChanged) {
      _syncPollingState(immediate: true);
    } else if (linesChanged) {
      _scheduleDebouncedFetch();
    } else if (_pollTimer == null) {
      _syncPollingState(immediate: false);
    }
  }

  /// 현재 노출 노선을 즉시 새로고침한다(테스트·수동 트리거 겸용).
  Future<void> refreshNow({bool ignoreCooldown = false}) async {
    if (_disposed ||
        !_active ||
        !_visibleByZoom ||
        _projector == null ||
        !_projector!.hasCoverage ||
        _visibleLines.isEmpty) {
      return;
    }
    final now = _clock.now();
    _evictStaleEntries(now);
    if (_isInQuotaBackoff(now)) {
      return;
    }

    final eligible = <RealtimeCoveredLine>[];
    for (final line in _visibleLines) {
      if (_inFlightLines.contains(line.lineId)) {
        continue;
      }
      if (!ignoreCooldown) {
        final lastAttempt = _lastAttemptAt[line.lineId];
        if (lastAttempt != null && now.difference(lastAttempt) < lineCooldown) {
          continue;
        }
      }
      eligible.add(line);
    }
    if (eligible.isEmpty) {
      return;
    }

    // 선택 노선 -> 미조회 노선 -> 가장 오래 전에 조회한 노선(LRU) 순으로 정렬해
    // 가시 노선이 maxLinesPerCycle을 초과해도 특정 노선(예: seoul-2·seoul-4)이
    // 영구 기아에 빠지지 않도록 보장한다.
    eligible.sort((a, b) {
      final aPriority = a.lineId == _priorityLineId ? 0 : 1;
      final bPriority = b.lineId == _priorityLineId ? 0 : 1;
      if (aPriority != bPriority) return aPriority.compareTo(bPriority);
      final aLast = _lastAttemptAt[a.lineId];
      final bLast = _lastAttemptAt[b.lineId];
      if (aLast == null && bLast != null) return -1;
      if (aLast != null && bLast == null) return 1;
      if (aLast != null && bLast != null) {
        final timeCmp = aLast.compareTo(bLast);
        if (timeCmp != 0) return timeCmp;
      }
      return a.lineId.compareTo(b.lineId);
    });

    final targets = eligible.take(maxLinesPerCycle).toList(growable: false);
    final hasRemainingUnseen = eligible
        .skip(maxLinesPerCycle)
        .any((line) => _lastAttemptAt[line.lineId] == null);

    final generation = _projectorGeneration;
    final changedFlags = await Future.wait([
      for (final line in targets) _fetchLine(line, generation),
    ]);
    if (!_disposed &&
        generation == _projectorGeneration &&
        changedFlags.any((changed) => changed)) {
      _rebuildTransitions(notify: true);
    }
    if (hasRemainingUnseen &&
        !_disposed &&
        _active &&
        _visibleByZoom &&
        !_isInQuotaBackoff(_clock.now()) &&
        generation == _projectorGeneration) {
      _scheduleOverflowBatchFetch();
    }
  }

  Future<bool> _fetchLine(RealtimeCoveredLine line, int generation) async {
    final projector = _projector;
    if (_disposed || projector == null || generation != _projectorGeneration) {
      return false;
    }
    _inFlightLines.add(line.lineId);
    _lastAttemptAt[line.lineId] = _clock.now();
    try {
      final snapshot = await repository.trainPositions(
        RealtimeTrainPositionQuery(
          lineId: line.lineId,
          providerLineId: line.providerLineId,
          lineName: line.providerLineName,
        ),
      );
      if (_disposed || generation != _projectorGeneration) {
        return false;
      }
      if (snapshot.isNetworkFailure) {
        _networkFailureLines.add(line.lineId);
      } else {
        _networkFailureLines.remove(line.lineId);
      }
      if (snapshot.status == RealtimeSnapshotStatus.fresh) {
        _quotaBackoffUntil = null;
        final nowUtc = _clock.now().toUtc();
        DateTime? snapshotObservedAt;
        if (snapshot.receivedAt.trim().isNotEmpty) {
          snapshotObservedAt = _parseRealtimeTimestamp(snapshot.receivedAt);
          if (snapshotObservedAt == null) {
            return _lineCache.remove(line.lineId) != null;
          }
        }
        final projected = projector.projectLine(
          canonicalLineId: line.lineId,
          snapshot: snapshot,
        );
        final cachedTrains = <_CachedRealtimeTrain>[];
        DateTime? earliestTrainObservedAt;
        for (final train in projected) {
          DateTime? trainObservedAt;
          if (train.providerReceivedAt.trim().isNotEmpty) {
            trainObservedAt = _parseRealtimeTimestamp(train.providerReceivedAt);
            if (trainObservedAt == null) {
              continue;
            }
          }
          final observedAt = _earlierObservedAt(
            trainObservedAt,
            snapshotObservedAt,
          );
          if (observedAt == null) {
            // 실관측 시각(providerReceivedAt·snapshot.receivedAt)이 모두 없으면
            // 클라이언트 시계로 추정하지 않고 폐기한다(Fail-Closed).
            continue;
          }
          final serverObservedAge =
              snapshotObservedAt != null &&
                  trainObservedAt != null &&
                  snapshotObservedAt.isAfter(trainObservedAt)
              ? snapshotObservedAt.difference(trainObservedAt)
              : Duration.zero;
          if (_isExpired(
            nowUtc: nowUtc,
            fetchedAtUtc: nowUtc,
            observedAtUtc: observedAt,
            serverObservedAge: serverObservedAge,
          )) {
            continue;
          }
          if (earliestTrainObservedAt == null ||
              observedAt.isBefore(earliestTrainObservedAt)) {
            earliestTrainObservedAt = observedAt;
          }
          cachedTrains.add(
            _CachedRealtimeTrain(
              train: train,
              observedAt: observedAt,
              serverObservedAge: serverObservedAge,
            ),
          );
        }
        final entryObservedAt = snapshotObservedAt ?? earliestTrainObservedAt;
        if (entryObservedAt == null) {
          return _lineCache.remove(line.lineId) != null;
        }
        if (cachedTrains.isEmpty &&
            _isExpired(
              nowUtc: nowUtc,
              fetchedAtUtc: nowUtc,
              observedAtUtc: entryObservedAt,
            )) {
          return _lineCache.remove(line.lineId) != null;
        }
        _lineCache[line.lineId] = _LineCacheEntry(
          fetchedAt: nowUtc,
          observedAt: entryObservedAt,
          trains: List<_CachedRealtimeTrain>.unmodifiable(cachedTrains),
        );
        return true;
      } else if (snapshot.status == RealtimeSnapshotStatus.stale ||
          snapshot.status == RealtimeSnapshotStatus.unsupported) {
        return _lineCache.remove(line.lineId) != null;
      } else if (_isQuotaLimitedSnapshot(snapshot)) {
        _quotaBackoffUntil = _clock.now().add(quotaBackoff);
        _overflowTimer?.cancel();
        _overflowTimer = null;
      }
      return _pruneExpiredLineEntry(line.lineId, _clock.now().toUtc());
    } on RealtimeException catch (error) {
      if (error.isNetworkFailure) {
        _networkFailureLines.add(line.lineId);
      } else {
        _networkFailureLines.remove(line.lineId);
      }
      // 네트워크 일시 실패는 앱 흐름을 막지 않되, 실관측 시각 기준 만료 항목은 즉시 제거한다.
      return _pruneExpiredLineEntry(line.lineId, _clock.now().toUtc());
    } catch (_) {
      _networkFailureLines.remove(line.lineId);
      // 네트워크 일시 실패는 앱 흐름을 막지 않되, 실관측 시각 기준 만료 항목은 즉시 제거한다.
      return _pruneExpiredLineEntry(line.lineId, _clock.now().toUtc());
    } finally {
      _inFlightLines.remove(line.lineId);
    }
  }

  void _syncPollingState({required bool immediate}) {
    _stopTimers();
    if (_disposed ||
        !_active ||
        !_visibleByZoom ||
        _projector == null ||
        !_projector!.hasCoverage ||
        _visibleLines.isEmpty) {
      return;
    }
    _pollTimer = Timer.periodic(pollInterval, (_) {
      unawaited(refreshNow());
    });
    if (immediate) {
      unawaited(refreshNow());
    }
  }

  void _scheduleDebouncedFetch() {
    _debounceTimer?.cancel();
    _debounceTimer = Timer(viewportDebounce, () {
      if (_disposed || !_active || !_visibleByZoom) {
        return;
      }
      if (_pollTimer == null) {
        _syncPollingState(immediate: true);
      } else {
        unawaited(refreshNow());
      }
    });
  }

  void _scheduleOverflowBatchFetch() {
    if (_overflowTimer?.isActive ?? false) {
      return;
    }
    _overflowTimer = Timer(overflowBatchDelay, () {
      _overflowTimer = null;
      if (_disposed || !_active || !_visibleByZoom) {
        return;
      }
      unawaited(refreshNow());
    });
  }

  bool _isInQuotaBackoff(DateTime now) {
    final until = _quotaBackoffUntil;
    return until != null && now.isBefore(until);
  }

  static bool _isQuotaLimitedSnapshot(RealtimeTrainPositionSnapshot snapshot) {
    return snapshot.status == RealtimeSnapshotStatus.unavailable &&
        (snapshot.fallbackCode == 'PROVIDER_QUOTA_EXCEEDED' ||
            snapshot.fallbackCode == 'PROVIDER_RATE_LIMITED');
  }

  void _stopTimers() {
    _pollTimer?.cancel();
    _pollTimer = null;
    _debounceTimer?.cancel();
    _debounceTimer = null;
    _overflowTimer?.cancel();
    _overflowTimer = null;
  }

  static final RegExp _iso8601TimestampWithOffsetPattern = RegExp(
    r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:[Zz]|[+-]\d{2}:?\d{2})$',
  );

  DateTime? _parseRealtimeTimestamp(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty ||
        !_iso8601TimestampWithOffsetPattern.hasMatch(trimmed)) {
      return null;
    }
    return DateTime.tryParse(trimmed)?.toUtc();
  }

  DateTime? _earlierObservedAt(
    DateTime? trainObservedAt,
    DateTime? snapshotObservedAt,
  ) {
    if (trainObservedAt != null && snapshotObservedAt != null) {
      return trainObservedAt.isBefore(snapshotObservedAt)
          ? trainObservedAt
          : snapshotObservedAt;
    }
    return trainObservedAt ?? snapshotObservedAt;
  }

  bool _isExpired({
    required DateTime nowUtc,
    required DateTime fetchedAtUtc,
    required DateTime observedAtUtc,
    Duration serverObservedAge = Duration.zero,
  }) {
    final clientElapsed = nowUtc.difference(fetchedAtUtc);
    if (clientElapsed.isNegative || clientElapsed > staleTtl) {
      return true;
    }
    if (serverObservedAge + clientElapsed > staleTtl) {
      return true;
    }
    return nowUtc.difference(observedAtUtc) > staleTtl;
  }

  bool _pruneExpiredLineEntry(String lineId, DateTime nowUtc) {
    final entry = _lineCache[lineId];
    if (entry == null) {
      return false;
    }
    if (entry.trains.isEmpty) {
      if (_isExpired(
        nowUtc: nowUtc,
        fetchedAtUtc: entry.fetchedAt,
        observedAtUtc: entry.observedAt,
      )) {
        _lineCache.remove(lineId);
        return true;
      }
      return false;
    }
    final remaining = <_CachedRealtimeTrain>[];
    for (final item in entry.trains) {
      if (!_isExpired(
        nowUtc: nowUtc,
        fetchedAtUtc: entry.fetchedAt,
        observedAtUtc: item.observedAt,
        serverObservedAge: item.serverObservedAge,
      )) {
        remaining.add(item);
      }
    }
    if (remaining.length == entry.trains.length) {
      return false;
    }
    if (remaining.isEmpty) {
      _lineCache.remove(lineId);
    } else {
      _lineCache[lineId] = _LineCacheEntry(
        fetchedAt: entry.fetchedAt,
        observedAt: entry.observedAt,
        trains: List<_CachedRealtimeTrain>.unmodifiable(remaining),
      );
    }
    return true;
  }

  void _evictStaleEntries(DateTime now) {
    final nowUtc = now.toUtc();
    var changed = false;
    for (final lineId in List<String>.of(_lineCache.keys)) {
      if (_pruneExpiredLineEntry(lineId, nowUtc)) {
        changed = true;
      }
    }
    if (changed) {
      _rebuildTransitions(notify: true);
    }
  }

  void _rebuildTransitions({required bool notify}) {
    final nowUtc = _clock.now().toUtc();
    final visibleIds = {for (final line in _visibleLines) line.lineId};
    final nextTransitions = <RealtimeTrainTransition>[];
    final nextRendered = <String, ({Offset position, double heading})>{};
    var hasMovement = false;

    for (final entry in _lineCache.entries) {
      if (!visibleIds.contains(entry.key)) {
        continue;
      }
      for (final cached in entry.value.trains) {
        if (_isExpired(
          nowUtc: nowUtc,
          fetchedAtUtc: entry.value.fetchedAt,
          observedAtUtc: cached.observedAt,
          serverObservedAge: cached.serverObservedAge,
        )) {
          continue;
        }
        final train = cached.train;
        final previous = _lastRenderedState[train.id];
        final transition = RealtimeTrainTransition(
          fromPosition: previous?.position ?? train.sourcePosition,
          fromHeadingRadians: previous?.heading ?? train.headingRadians,
          target: train,
        );
        if (transition.hasMovement) {
          hasMovement = true;
        }
        nextTransitions.add(transition);
        nextRendered[train.id] = (
          position: train.sourcePosition,
          heading: train.headingRadians,
        );
      }
    }

    _lastRenderedState
      ..clear()
      ..addAll(nextRendered);
    _transitions = List<RealtimeTrainTransition>.unmodifiable(nextTransitions);
    _settledTargets = nextTransitions.isEmpty
        ? const []
        : List<ProjectedRealtimeTrain>.unmodifiable([
            for (final item in nextTransitions) item.target,
          ]);
    _hasMovementInLatestTransition = hasMovement;
    _transitionGeneration++;
    if (notify && !_disposed) {
      notifyListeners();
    }
  }

  List<RealtimeCoveredLine> _prioritizedLines(
    List<RealtimeCoveredLine> visibleLines,
    String? priorityLineId,
  ) {
    if (visibleLines.isEmpty) {
      return const [];
    }
    final sorted = List<RealtimeCoveredLine>.of(visibleLines)
      ..sort((a, b) {
        if (priorityLineId != null) {
          if (a.lineId == priorityLineId && b.lineId != priorityLineId) {
            return -1;
          }
          if (b.lineId == priorityLineId && a.lineId != priorityLineId) {
            return 1;
          }
        }
        return a.lineId.compareTo(b.lineId);
      });
    return List<RealtimeCoveredLine>.unmodifiable(sorted);
  }

  bool _sameLineList(List<RealtimeCoveredLine> a, List<RealtimeCoveredLine> b) {
    if (a.length != b.length) return false;
    for (var i = 0; i < a.length; i += 1) {
      if (a[i].lineId != b[i].lineId) return false;
    }
    return true;
  }

  @override
  void dispose() {
    _disposed = true;
    _stopTimers();
    super.dispose();
  }
}
