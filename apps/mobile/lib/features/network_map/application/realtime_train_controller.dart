import 'dart:async';

import 'package:clock/clock.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/painting.dart' show Offset;

import '../../realtime/realtime_repository.dart';
import '../domain/realtime_train_coverage.dart';
import '../domain/realtime_train_projector.dart';

/// 실시간 열차 위치 기본 폴링 주기(서버 캐시 TTL 20초·역 상세 폴링 15초와 정합).
const Duration kRealtimeTrainPollInterval = Duration(seconds: 15);

/// 동일 노선에 대한 최소 재요청 간격(팬 반복 시 쿼터 보호).
const Duration kRealtimeTrainLineCooldown = Duration(seconds: 12);

/// 팬/줌 정지 후 신규 노출 노선을 조회하기 전 디바운스 대기 시간.
const Duration kRealtimeTrainViewportDebounce = Duration(milliseconds: 400);

/// 마지막 성공 스냅샷의 최대 유지 시간(서버 freshness TTL 90초와 정합).
const Duration kRealtimeTrainStaleTtl = Duration(seconds: 90);

/// 한 폴링 사이클에서 동시에 조회하는 최대 노선 수(도심 환승 밀집 구간 쿼터 보호).
const int kRealtimeTrainMaxLinesPerCycle = 6;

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

class _LineCacheEntry {
  _LineCacheEntry({required this.fetchedAt, required this.trains});

  final DateTime fetchedAt;
  final List<ProjectedRealtimeTrain> trains;
}

/// 노선도 실시간 열차 위치 조회·캐시·전환 보간 상태 컨트롤러.
///
/// - 현재 뷰포트에 들어온 수도권 지원 노선(최대 19개)만 선택적으로 조회한다.
/// - 배율이 임계 미만이거나 비지원 권역·백그라운드 상태이면 폴링을 중지한다.
/// - 일시 실패 시 90초 freshness 범위 내 직전 정상 스냅샷을 유지하고, 만료 시 제거한다.
class RealtimeTrainController extends ChangeNotifier {
  RealtimeTrainController({
    required this.repository,
    this.pollInterval = kRealtimeTrainPollInterval,
    this.lineCooldown = kRealtimeTrainLineCooldown,
    this.viewportDebounce = kRealtimeTrainViewportDebounce,
    this.staleTtl = kRealtimeTrainStaleTtl,
    this.maxLinesPerCycle = kRealtimeTrainMaxLinesPerCycle,
    Clock? clockOverride,
  }) : _clock = clockOverride ?? clock;

  final RealtimeTrainPositionRepository repository;
  final Duration pollInterval;
  final Duration lineCooldown;
  final Duration viewportDebounce;
  final Duration staleTtl;
  final int maxLinesPerCycle;
  final Clock _clock;

  RealtimeTrainProjector? _projector;
  bool _active = true;
  bool _visibleByZoom = false;
  List<RealtimeCoveredLine> _visibleLines = const [];

  final Map<String, _LineCacheEntry> _lineCache = <String, _LineCacheEntry>{};
  final Map<String, DateTime> _lastAttemptAt = <String, DateTime>{};
  final Set<String> _inFlightLines = <String>{};
  final Map<String, ({Offset position, double heading})> _lastRenderedState =
      <String, ({Offset position, double heading})>{};

  List<RealtimeTrainTransition> _transitions = const [];
  int _transitionGeneration = 0;
  bool _hasMovementInLatestTransition = false;
  Timer? _pollTimer;
  Timer? _debounceTimer;
  bool _disposed = false;
  int _projectorGeneration = 0;

  List<RealtimeTrainTransition> get transitions => _transitions;
  int get transitionGeneration => _transitionGeneration;
  bool get hasMovementInLatestTransition => _hasMovementInLatestTransition;
  bool get isPolling => _pollTimer != null && _pollTimer!.isActive;

  /// 현재 보간 진행률 [t] (0..1)의 열차 목록을 반환한다.
  List<ProjectedRealtimeTrain> evaluateAt(double t) {
    if (_transitions.isEmpty) {
      return const [];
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
    if (projectorChanged) {
      final regionChanged =
          _projector?.selectedRegion != projector.selectedRegion;
      _projector = projector;
      _projectorGeneration++;
      if (regionChanged) {
        _lineCache.clear();
        _lastAttemptAt.clear();
        _lastRenderedState.clear();
        _rebuildTransitions(notify: true);
      }
    }

    final zoomBecameVisible = !_visibleByZoom && visibleByZoom;
    _visibleByZoom = visibleByZoom;

    final nextLineIds = _prioritizedLines(visibleLines, priorityLineId);
    final linesChanged = !_sameLineList(_visibleLines, nextLineIds);
    _visibleLines = nextLineIds;

    if (!_visibleByZoom || !projector.hasCoverage || _visibleLines.isEmpty) {
      _stopTimers();
      return;
    }

    if (linesChanged) {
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

    final targets = <RealtimeCoveredLine>[];
    for (final line in _visibleLines) {
      if (targets.length >= maxLinesPerCycle) {
        break;
      }
      if (_inFlightLines.contains(line.lineId)) {
        continue;
      }
      if (!ignoreCooldown) {
        final lastAttempt = _lastAttemptAt[line.lineId];
        if (lastAttempt != null && now.difference(lastAttempt) < lineCooldown) {
          continue;
        }
      }
      targets.add(line);
    }
    if (targets.isEmpty) {
      return;
    }

    final generation = _projectorGeneration;
    await Future.wait([
      for (final line in targets) _fetchLine(line, generation),
    ]);
  }

  Future<void> _fetchLine(RealtimeCoveredLine line, int generation) async {
    final projector = _projector;
    if (_disposed || projector == null || generation != _projectorGeneration) {
      return;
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
        return;
      }
      if (snapshot.status == RealtimeSnapshotStatus.fresh ||
          snapshot.status == RealtimeSnapshotStatus.stale) {
        final projected = projector.projectLine(
          canonicalLineId: line.lineId,
          snapshot: snapshot,
        );
        _lineCache[line.lineId] = _LineCacheEntry(
          fetchedAt: _clock.now(),
          trains: projected,
        );
        _rebuildTransitions(notify: true);
      } else if (snapshot.status == RealtimeSnapshotStatus.unsupported) {
        if (_lineCache.remove(line.lineId) != null) {
          _rebuildTransitions(notify: true);
        }
      }
    } catch (_) {
      // 네트워크 일시 실패는 앱 흐름을 막지 않고 90초 내 직전 정상 상태를 유지한다.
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

  void _stopTimers() {
    _pollTimer?.cancel();
    _pollTimer = null;
    _debounceTimer?.cancel();
    _debounceTimer = null;
  }

  void _evictStaleEntries(DateTime now) {
    final removed = <String>[];
    _lineCache.removeWhere((lineId, entry) {
      final stale = now.difference(entry.fetchedAt) > staleTtl;
      if (stale) {
        removed.add(lineId);
      }
      return stale;
    });
    if (removed.isNotEmpty) {
      _rebuildTransitions(notify: true);
    }
  }

  void _rebuildTransitions({required bool notify}) {
    final now = _clock.now();
    final visibleIds = {for (final line in _visibleLines) line.lineId};
    final nextTransitions = <RealtimeTrainTransition>[];
    final nextRendered = <String, ({Offset position, double heading})>{};
    var hasMovement = false;

    for (final entry in _lineCache.entries) {
      if (!visibleIds.contains(entry.key)) {
        continue;
      }
      if (now.difference(entry.value.fetchedAt) > staleTtl) {
        continue;
      }
      for (final train in entry.value.trains) {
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
