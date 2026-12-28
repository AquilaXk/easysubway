import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../../core/l10n/l10n.dart';
import '../domain/facility_status.dart';
import '../../../core/logging/app_logger.dart';
import '../../../mobile_error_reporter.dart';
import '../../network_map/domain/network_map_edge_topology.dart';
import '../../network_map/domain/network_map_models.dart';
import '../../realtime/realtime_repository.dart';
import '../domain/station_direction_context.dart';
import '../domain/station_line.dart';
import '../domain/station_models.dart';
import '../domain/station_repositories.dart';

final _koDetailL10n = lookupAppLocalizations(const Locale('ko'));

/// `station_lines.line_sequence`가 역번호 감소 방향으로 적재된 노선. 방향 바의
/// 이전·다음 역이 역번호가 커지는 방향을 오른쪽에 두도록 좌우를 뒤집는다.
const _reversedDirectionSequenceLineIds = {'seoul-2'};

class StationLayoutSummaryItem {
  const StationLayoutSummaryItem({
    required this.svgIconName,
    required this.text,
  });

  final String svgIconName;
  final String text;
}

extension StationFacilityLayoutPresentation on StationFacilityInfo {
  bool get isLayoutSummaryTarget {
    return switch (type) {
      'ELEVATOR' ||
      'WHEELCHAIR_LIFT' ||
      'RAMP' ||
      'ACCESSIBLE_TOILET' ||
      'NURSING_ROOM' ||
      'CUSTOMER_CENTER' ||
      'STATION_OFFICE' => true,
      _ => false,
    };
  }

  String get layoutSummarySvgIconName {
    return switch (type) {
      'ELEVATOR' => 'elevator',
      'WHEELCHAIR_LIFT' => 'accessible',
      'RAMP' => 'wheelchair',
      'ACCESSIBLE_TOILET' => 'toilet-paper',
      'NURSING_ROOM' => 'baby-carriage',
      'CUSTOMER_CENTER' || 'STATION_OFFICE' => 'headset',
      _ => 'map-pin',
    };
  }

  int get layoutSummaryPriority {
    return switch (type) {
      'ELEVATOR' => 10,
      'WHEELCHAIR_LIFT' => 20,
      'RAMP' => 30,
      'ACCESSIBLE_TOILET' => 40,
      'NURSING_ROOM' => 50,
      'CUSTOMER_CENTER' || 'STATION_OFFICE' => 60,
      _ => 90,
    };
  }
}

enum StationDetailStatus { loading, success, failure }

class StationDetailState {
  const StationDetailState({
    required this.status,
    this.detail,
    this.exits = const [],
    this.facilities = const [],
    this.realtimeSnapshot = const RealtimeSnapshot.unavailable(),
    this.realtimeLineSnapshots = const <String, RealtimeSnapshot>{},
    this.realtimeDirectionContexts = const <String, StationDirectionContext>{},
    this.realtimeStationNamesByKo = const <String, StationNameRecord>{},
    this.message = '',
  });

  const StationDetailState.loading()
    : status = StationDetailStatus.loading,
      detail = null,
      exits = const [],
      facilities = const [],
      realtimeSnapshot = const RealtimeSnapshot.unavailable(),
      realtimeLineSnapshots = const <String, RealtimeSnapshot>{},
      realtimeDirectionContexts = const <String, StationDirectionContext>{},
      realtimeStationNamesByKo = const <String, StationNameRecord>{},
      message = '';

  final StationDetailStatus status;
  final StationDetail? detail;
  final List<StationExitInfo> exits;
  final List<StationFacilityInfo> facilities;
  final RealtimeSnapshot realtimeSnapshot;

  /// 호선 id별로 조회한 실시간 스냅샷. 환승역에서 호선 칩을 바꿀 때 그 호선의
  /// 상태·도착 정보를 그대로 보여 준다.
  final Map<String, RealtimeSnapshot> realtimeLineSnapshots;

  /// 호선 id별 실시간 도착 방면 제목에 쓸 이전·다음 역 문맥.
  final Map<String, StationDirectionContext> realtimeDirectionContexts;

  /// 실시간 도착 행선지·방면 한국어 역명을 언어별로 해석하기 위한 카탈로그 맵.
  final Map<String, StationNameRecord> realtimeStationNamesByKo;
  final String message;

  List<StationFacilityInfo> get prioritizedFacilities {
    final sorted = List<StationFacilityInfo>.of(facilities);
    sorted.sort((left, right) {
      // 이동에 영향을 주는 시설 상태를 먼저 보여 사용자가 우회 여부를 빨리 판단하게 한다.
      final priority = left.statusPriority.compareTo(right.statusPriority);
      if (priority != 0) {
        return priority;
      }
      return compareFacilityNaturalOrder(left, right);
    });
    return List.unmodifiable(sorted);
  }

  int get attentionFacilityCount {
    return facilities.where((facility) => facility.needsAttention).length;
  }

  String get facilityAttentionSummary =>
      facilityAttentionSummaryOf(_koDetailL10n);

  String facilityAttentionSummaryOf(AppLocalizations l10n) {
    final count = attentionFacilityCount;
    if (count == 0) {
      return '';
    }
    return buildFacilityAttentionSummary(
      facilities.map((facility) => facility.status),
      l10n,
    );
  }

  String get facilityAttentionSemanticLabel =>
      facilityAttentionSemanticLabelOf(_koDetailL10n);

  String facilityAttentionSemanticLabelOf(AppLocalizations l10n) {
    final count = attentionFacilityCount;
    if (count == 0) {
      return l10n.facilityAttentionNoneState;
    }
    return buildFacilityAttentionSemanticLabel(
      facilities.map((facility) => facility.status),
      l10n,
    );
  }

  List<StationLayoutSummaryItem> get layoutSummaryItems =>
      layoutSummaryItemsOf(_koDetailL10n);

  List<StationLayoutSummaryItem> layoutSummaryItemsOf(AppLocalizations l10n) {
    final items = <StationLayoutSummaryItem>[];
    // 역 전체 구조를 짧게 보여주기 위해 엘리베이터 연결 출구를 우선 시작점으로 삼는다.
    final accessibleExit = exits
        .where((exit) => exit.hasElevatorConnection)
        .firstOrNull;
    final firstExit = exits.isNotEmpty ? exits.first : null;
    final exit = accessibleExit ?? firstExit;
    if (exit != null) {
      items.add(
        StationLayoutSummaryItem(
          svgIconName: 'door-exit',
          text: exit.displayNameOf(l10n),
        ),
      );
    }

    for (final facility in _layoutSummaryFacilities()) {
      items.add(
        StationLayoutSummaryItem(
          svgIconName: facility.layoutSummarySvgIconName,
          text: facility.typeLabelOf(l10n),
        ),
      );
    }

    if (items.isNotEmpty) {
      items.add(
        StationLayoutSummaryItem(
          svgIconName: 'train',
          text: l10n.stationTagPlatform,
        ),
      );
    }
    return List.unmodifiable(items);
  }

  String get layoutSummarySemanticLabel =>
      layoutSummarySemanticLabelOf(_koDetailL10n);

  String layoutSummarySemanticLabelOf(AppLocalizations l10n) {
    final items = layoutSummaryItemsOf(l10n);
    if (items.isEmpty) {
      return l10n.stationLayoutEmpty;
    }
    return l10n.stationLayoutSemantic(
      items.map((item) => item.text).join(', '),
    );
  }

  List<StationFacilityInfo> _layoutSummaryFacilities() {
    final seenTypes = <String>{};
    final summaryFacilities = <StationFacilityInfo>[];
    final candidates = facilities
        .where((facility) => facility.isLayoutSummaryTarget)
        .toList();
    candidates.sort((left, right) {
      // 고장 여부보다 시설 유형 순서를 먼저 고정해 이동 흐름이 매번 같은 순서로 보이게 한다.
      final typePriority = left.layoutSummaryPriority.compareTo(
        right.layoutSummaryPriority,
      );
      if (typePriority != 0) {
        return typePriority;
      }
      final statusPriority = left.statusPriority.compareTo(
        right.statusPriority,
      );
      if (statusPriority != 0) {
        return statusPriority;
      }
      return left.name.compareTo(right.name);
    });

    for (final facility in candidates) {
      if (seenTypes.contains(facility.type)) {
        continue;
      }
      seenTypes.add(facility.type);
      summaryFacilities.add(facility);
      if (summaryFacilities.length == 3) {
        break;
      }
    }
    return summaryFacilities;
  }
}

class StationDetailController extends ChangeNotifier {
  StationDetailController({
    required this.repository,
    this.networkMapRepository,
    this.realtimeRepository,
    this.enableRealtimePolling = true,
    this.realtimePollingInterval = const Duration(seconds: 15),
    DateTime Function()? now,
  }) : _now = now ?? DateTime.now;

  final StationSearchRepository repository;
  final NetworkMapRepository? networkMapRepository;
  final RealtimeRepository? realtimeRepository;
  final bool enableRealtimePolling;
  final Duration realtimePollingInterval;
  final DateTime Function() _now;

  StationDetailState _state = const StationDetailState.loading();
  AppLocalizations _l10n = _koDetailL10n;
  bool _isDisposed = false;
  String? _selectedLineId;
  final Map<String, DateTime> _lineSnapshotFetchedAt = <String, DateTime>{};

  /// 화면이 현재 로케일의 카탈로그를 주입한다. 직접 생성한 테스트는 한국어로 시작한다.
  set l10n(AppLocalizations value) {
    _l10n = value;
  }

  int _loadGeneration = 0;
  Timer? _realtimePollingTimer;
  Object? _inFlightPollToken;
  bool _isRealtimeRefreshInFlight = false;
  int _realtimeFailureCount = 0;

  StationDetailState get state => _state;
  String? get selectedLineId => _selectedLineId;
  int get realtimeFailureCount => _realtimeFailureCount;
  bool get isRealtimePolling =>
      _realtimePollingTimer != null && _realtimePollingTimer!.isActive;

  Future<void> load(String stationId, {String? initialLineId}) async {
    final generation = ++_loadGeneration;
    stopRealtimePolling();
    _selectedLineId = initialLineId;
    _lineSnapshotFetchedAt.clear();
    _state = const StationDetailState.loading();
    notifyListeners();

    try {
      // 상세 화면은 요약, 출구, 시설을 함께 읽되 느린 네트워크에서 대기 시간이 합산되지 않게 병렬로 요청한다.
      final responses = await Future.wait<Object>([
        repository.getStationDetail(stationId),
        repository.listStationExits(stationId),
        repository.listStationFacilities(stationId),
      ]);
      if (!_isCurrentLoad(generation)) {
        return;
      }
      final detail = responses[0] as StationDetail;
      _state = StationDetailState(
        status: StationDetailStatus.success,
        detail: detail,
        exits: responses[1] as List<StationExitInfo>,
        facilities: responses[2] as List<StationFacilityInfo>,
        realtimeSnapshot: const RealtimeSnapshot.loading(),
      );
      notifyListeners();
      await _refreshRealtimeSnapshot(
        detail,
        generation,
        directionContextsFuture: _resolveRealtimeDirectionContexts(detail),
      );
      if (_isCurrentLoad(generation) && enableRealtimePolling) {
        startRealtimePolling();
      }
      return;
    } on StationSearchException {
      if (!_isCurrentLoad(generation)) {
        return;
      }
      _state = StationDetailState(
        status: StationDetailStatus.failure,
        message: _l10n.stationDetailLoadFailed,
      );
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '역 상세 화면 로드 중 예외가 발생했습니다.');
      if (!_isCurrentLoad(generation)) {
        return;
      }
      _state = StationDetailState(
        status: StationDetailStatus.failure,
        message: _l10n.stationDetailLoadFailed,
      );
    }

    notifyListeners();
  }

  // 상단 새로고침에서 실시간만 다시 조회한다. 현재 역 상세는 유지한 채
  // 실시간을 로딩 상태로 되돌리고, 실패하면 직전 도착 데이터를 복원한다.
  Future<void> retryRealtime() async {
    final detail = _state.detail;
    if (_isDisposed || detail == null || _isRealtimeRefreshInFlight) {
      return;
    }
    final generation = _loadGeneration;
    _isRealtimeRefreshInFlight = true;
    stopRealtimePolling();
    _lineSnapshotFetchedAt.clear();
    final previous = _state;
    final hasRetainedArrivals = _hasRealtimeArrivals(
      previous.realtimeSnapshot,
      previous.realtimeLineSnapshots,
    );
    _state = StationDetailState(
      status: _state.status,
      detail: detail,
      exits: _state.exits,
      facilities: _state.facilities,
      realtimeSnapshot: const RealtimeSnapshot.loading(),
      realtimeLineSnapshots: const <String, RealtimeSnapshot>{},
      realtimeDirectionContexts: _state.realtimeDirectionContexts,
      message: _state.message,
    );
    notifyListeners();
    try {
      await _refreshRealtimeSnapshot(
        detail,
        generation,
        retainedSnapshot: hasRetainedArrivals
            ? previous.realtimeSnapshot
            : null,
        retainedLineSnapshots: hasRetainedArrivals
            ? previous.realtimeLineSnapshots
            : null,
      );
    } finally {
      _isRealtimeRefreshInFlight = false;
    }
    if (_isCurrentLoad(generation) && enableRealtimePolling) {
      startRealtimePolling();
    }
  }

  void startRealtimePolling({Duration? interval}) {
    stopRealtimePolling();
    _realtimePollingTimer = Timer.periodic(
      interval ?? realtimePollingInterval,
      (_) {
        final detail = _state.detail;
        if (detail != null && !_isDisposed) {
          unawaited(_pollRealtimeSnapshot(detail, _loadGeneration));
        }
      },
    );
  }

  void stopRealtimePolling() {
    _realtimePollingTimer?.cancel();
    _realtimePollingTimer = null;
    _inFlightPollToken = null;
  }

  /// 사용자가 환승역에서 호선 탭을 바꿀 때 선택 호선을 갱신한다.
  /// 캐시가 폴링 주기 안에 있으면 네트워크 호출을 생략하고, 없거나 만료됐으면
  /// 해당 호선만 즉시 재조회해 캐시에 반영한다.
  Future<void> selectLine(String lineId) async {
    if (_isDisposed || _selectedLineId == lineId) {
      return;
    }
    _selectedLineId = lineId;
    final detail = _state.detail;
    final repository = realtimeRepository;
    if (detail == null || repository == null) {
      return;
    }
    StationSearchLine? targetLine;
    for (final line in detail.lines) {
      if (line.id == lineId) {
        targetLine = line;
        break;
      }
    }
    if (targetLine == null) {
      return;
    }
    final fetchedAt = _lineSnapshotFetchedAt[targetLine.id];
    if (fetchedAt != null &&
        _state.realtimeLineSnapshots.containsKey(targetLine.id) &&
        _now().difference(fetchedAt) < realtimePollingInterval) {
      return;
    }
    final generation = _loadGeneration;
    final snapshot = await _loadLineRealtimeSnapshot(
      repository,
      detail,
      targetLine,
    );
    if (!_isCurrentLoad(generation) || _state.detail?.id != detail.id) {
      return;
    }
    _lineSnapshotFetchedAt[targetLine.id] = _now();
    _applySingleLineRealtimeSnapshot(detail, targetLine.id, snapshot);
  }

  Future<void> _pollRealtimeSnapshot(
    StationDetail detail,
    int generation,
  ) async {
    if (_isDisposed ||
        _inFlightPollToken != null ||
        !_isCurrentLoad(generation)) {
      return;
    }
    final repository = realtimeRepository;
    final selectedLine = _resolveSelectedLine(detail);
    if (repository == null || selectedLine == null) {
      return;
    }
    final pollToken = Object();
    _inFlightPollToken = pollToken;
    try {
      final snapshot = await _loadLineRealtimeSnapshot(
        repository,
        detail,
        selectedLine,
      );
      if (!_isCurrentLoad(generation) || _state.detail?.id != detail.id) {
        return;
      }
      _lineSnapshotFetchedAt[selectedLine.id] = _now();
      if (snapshot.status == RealtimeSnapshotStatus.fresh ||
          snapshot.status == RealtimeSnapshotStatus.stale) {
        final extraNames = await _resolveRealtimeStationNamesByKo(detail, [
          snapshot,
        ]);
        if (!_isCurrentLoad(generation) || _state.detail?.id != detail.id) {
          return;
        }
        _applySingleLineRealtimeSnapshot(
          detail,
          selectedLine.id,
          snapshot,
          extraStationNamesByKo: extraNames,
        );
      }
    } catch (_) {
      // Periodic background polling fails silently.
    } finally {
      if (identical(_inFlightPollToken, pollToken)) {
        _inFlightPollToken = null;
      }
    }
  }

  StationSearchLine? _resolveSelectedLine(StationDetail detail) {
    if (detail.lines.isEmpty) {
      return null;
    }
    final selectedId = _selectedLineId;
    if (selectedId != null) {
      for (final line in detail.lines) {
        if (line.id == selectedId) {
          return line;
        }
      }
    }
    return detail.lines.first;
  }

  void _applySingleLineRealtimeSnapshot(
    StationDetail detail,
    String lineId,
    RealtimeSnapshot snapshot, {
    Map<String, StationNameRecord> extraStationNamesByKo = const {},
  }) {
    final byLine = <String, RealtimeSnapshot>{
      ..._state.realtimeLineSnapshots,
      lineId: snapshot,
    };
    final orderedSnapshots = [
      for (final line in detail.lines)
        if (byLine.containsKey(line.id)) byLine[line.id]!,
    ];
    final mergedNames = extraStationNamesByKo.isEmpty
        ? _state.realtimeStationNamesByKo
        : Map<String, StationNameRecord>.unmodifiable({
            ..._state.realtimeStationNamesByKo,
            ...extraStationNamesByKo,
          });
    _state = StationDetailState(
      status: _state.status,
      detail: _state.detail,
      exits: _state.exits,
      facilities: _state.facilities,
      realtimeSnapshot: _mergeLineRealtimeSnapshots(orderedSnapshots),
      realtimeLineSnapshots: Map<String, RealtimeSnapshot>.unmodifiable(byLine),
      realtimeDirectionContexts: _state.realtimeDirectionContexts,
      realtimeStationNamesByKo: mergedNames,
      message: _state.message,
    );
    notifyListeners();
  }

  Future<void> _refreshRealtimeSnapshot(
    StationDetail detail,
    int generation, {
    Future<Map<String, StationDirectionContext>>? directionContextsFuture,
    RealtimeSnapshot? retainedSnapshot,
    Map<String, RealtimeSnapshot>? retainedLineSnapshots,
  }) async {
    final realtimeFuture = _loadRealtimeSnapshots(detail);
    final directionContexts = directionContextsFuture == null
        ? _state.realtimeDirectionContexts
        : await directionContextsFuture;
    final realtime = await realtimeFuture;
    if (!_isCurrentLoad(generation) || _state.detail?.id != detail.id) {
      return;
    }
    final failed =
        realtimeRepository != null &&
        realtime.merged.status == RealtimeSnapshotStatus.unavailable &&
        realtime.merged.isNetworkFailure;
    final retainedLines =
        retainedLineSnapshots ?? const <String, RealtimeSnapshot>{};
    final preserve =
        failed &&
        retainedSnapshot != null &&
        _hasRealtimeArrivals(retainedSnapshot, retainedLines);
    if (failed) _realtimeFailureCount++;
    final effectiveMerged = preserve
        ? retainedSnapshot.asStale()
        : realtime.merged;
    final effectiveByLine = preserve
        ? Map<String, RealtimeSnapshot>.unmodifiable(
            retainedLines.map((k, v) => MapEntry(k, v.asStale())),
          )
        : realtime.byLine;
    final stationNamesByKo = await _resolveRealtimeStationNamesByKo(detail, [
      effectiveMerged,
      ...effectiveByLine.values,
    ]);
    if (!_isCurrentLoad(generation) || _state.detail?.id != detail.id) {
      return;
    }
    final fetchedAt = _now();
    for (final lineId in realtime.byLine.keys) {
      _lineSnapshotFetchedAt[lineId] = fetchedAt;
    }
    _state = StationDetailState(
      status: _state.status,
      detail: _state.detail,
      exits: _state.exits,
      facilities: _state.facilities,
      realtimeSnapshot: effectiveMerged,
      realtimeLineSnapshots: effectiveByLine,
      realtimeDirectionContexts: directionContexts,
      realtimeStationNamesByKo: stationNamesByKo.isEmpty
          ? _state.realtimeStationNamesByKo
          : Map<String, StationNameRecord>.unmodifiable({
              ..._state.realtimeStationNamesByKo,
              ...stationNamesByKo,
            }),
      message: _state.message,
    );
    notifyListeners();
  }

  Future<Map<String, StationNameRecord>> _resolveRealtimeStationNamesByKo(
    StationDetail detail,
    Iterable<RealtimeSnapshot> snapshots,
  ) async {
    final lookup = repository;
    if (lookup is! StationLocalizedNameByKoreanRepository) {
      return const <String, StationNameRecord>{};
    }
    final rawNames = <String>{};
    for (final snapshot in snapshots) {
      for (final arrival in snapshot.arrivals) {
        final destination = arrival.destination.trim();
        if (destination.isNotEmpty) {
          rawNames.add(destination);
        }
        final direction = arrival.direction.trim();
        if (direction.isNotEmpty) {
          rawNames.add(direction);
        }
      }
    }
    if (rawNames.isEmpty) {
      return const <String, StationNameRecord>{};
    }
    try {
      return await (lookup as StationLocalizedNameByKoreanRepository)
          .findStationNameRecordsByKoreanNames(
            rawNames,
            preferredRegion: detail.region,
          );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '실시간 도착 역명 다국어 조회 중 예외가 발생했습니다.',
      );
      return const <String, StationNameRecord>{};
    }
  }

  bool _hasRealtimeArrivals(
    RealtimeSnapshot snapshot,
    Map<String, RealtimeSnapshot> byLine,
  ) {
    return snapshot.arrivals.isNotEmpty ||
        byLine.values.any((snapshot) => snapshot.arrivals.isNotEmpty);
  }

  /// 노선도 저장소의 역·간선 메타데이터로 호선별 이전·다음 역 문맥을 보완한다.
  /// 문맥을 얻지 못하면 빈 맵을 돌려주고 화면은 행선지 기준 제목으로 대체한다.
  Future<Map<String, StationDirectionContext>>
  _resolveRealtimeDirectionContexts(StationDetail detail) async {
    final repository = networkMapRepository;
    if (repository == null || detail.lines.isEmpty) {
      return const <String, StationDirectionContext>{};
    }
    try {
      if (repository is StationDirectionContextRepository) {
        final rawContexts =
            await (repository as StationDirectionContextRepository)
                .loadStationDirectionContexts(
                  stationId: detail.id,
                  lineIds: [for (final line in detail.lines) line.id],
                );
        final contexts = <String, StationDirectionContext>{};
        for (final entry in rawContexts.entries) {
          final context = _reversedDirectionSequenceLineIds.contains(entry.key)
              ? entry.value.reversed()
              : entry.value;
          if (!context.isEmpty) {
            contexts[entry.key] = context;
          }
        }
        return Map.unmodifiable(contexts);
      }
      final region = detail.region.trim();
      final mapData = await repository.getNetworkMap(
        region: region.isEmpty ? null : region,
      );
      final contexts = <String, StationDirectionContext>{};
      for (final line in detail.lines) {
        final pair = networkMapAdjacentStationPair(
          stations: mapData.stations,
          edges: mapData.edges,
          stationId: detail.id,
          lineId: line.id,
        );
        final reverse = _reversedDirectionSequenceLineIds.contains(line.id);
        final context = StationDirectionContext(
          previousStation: reverse ? pair.rightName : pair.leftName,
          previousStationEn:
              (reverse ? pair.rightNameEn : pair.leftNameEn) ?? '',
          previousStationJa:
              (reverse ? pair.rightNameJa : pair.leftNameJa) ?? '',
          previousStationZhHans:
              (reverse ? pair.rightNameZhHans : pair.leftNameZhHans) ?? '',
          previousStationZhHant:
              (reverse ? pair.rightNameZhHant : pair.leftNameZhHant) ?? '',
          nextStation: reverse ? pair.leftName : pair.rightName,
          nextStationEn: (reverse ? pair.leftNameEn : pair.rightNameEn) ?? '',
          nextStationJa: (reverse ? pair.leftNameJa : pair.rightNameJa) ?? '',
          nextStationZhHans:
              (reverse ? pair.leftNameZhHans : pair.rightNameZhHans) ?? '',
          nextStationZhHant:
              (reverse ? pair.leftNameZhHant : pair.rightNameZhHant) ?? '',
          previousStationId: reverse ? pair.rightStationId : pair.leftStationId,
          nextStationId: reverse ? pair.leftStationId : pair.rightStationId,
        );
        if (!context.isEmpty) {
          contexts[line.id] = context;
        }
      }
      return Map.unmodifiable(contexts);
    } catch (error, stackTrace) {
      appLog.w(
        '역 상세 방향 문맥 조회에 실패해 방면 제목을 행선지 기준으로 표시합니다.',
        error: error,
        stackTrace: stackTrace,
      );
      return const <String, StationDirectionContext>{};
    }
  }

  bool _isCurrentLoad(int generation) {
    return !_isDisposed && generation == _loadGeneration;
  }

  Future<({RealtimeSnapshot merged, Map<String, RealtimeSnapshot> byLine})>
  _loadRealtimeSnapshots(StationDetail detail) async {
    final repository = realtimeRepository;
    if (repository == null) {
      return (
        merged: RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unavailable,
          fallbackCode: 'PROVIDER_ERROR',
          message: _l10n.realtimeSummaryWithMessage(
            _l10n.realtimeInfoUnavailable,
          ),
        ),
        byLine: const <String, RealtimeSnapshot>{},
      );
    }
    if (detail.lines.isEmpty) {
      return (
        merged: RealtimeSnapshot(
          status: RealtimeSnapshotStatus.unsupported,
          message: _l10n.realtimeServiceUnsupportedMessage,
          receivedAt: '',
          arrivals: const [],
        ),
        byLine: const <String, RealtimeSnapshot>{},
      );
    }
    // 환승역은 첫 호선이 제공기관 미지원일 수 있으므로 역에 속한 모든 호선을 조회해 합친다.
    final snapshots = await Future.wait(
      detail.lines.map(
        (line) => _loadLineRealtimeSnapshot(repository, detail, line),
      ),
    );
    final byLine = <String, RealtimeSnapshot>{
      for (var i = 0; i < detail.lines.length; i++)
        detail.lines[i].id: snapshots[i],
    };
    return (
      merged: _mergeLineRealtimeSnapshots(snapshots),
      byLine: Map<String, RealtimeSnapshot>.unmodifiable(byLine),
    );
  }

  Future<RealtimeSnapshot> _loadLineRealtimeSnapshot(
    RealtimeRepository repository,
    StationDetail detail,
    StationSearchLine line,
  ) async {
    try {
      return await repository.arrivals(
        RealtimeStationQuery(
          stationId: detail.id,
          lineId: line.id,
          stationQueryName: detail.nameKo,
        ),
      );
    } on RealtimeException catch (error) {
      final networkFailure = error.isNetworkFailure;
      return RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: networkFailure ? 'NETWORK_ERROR' : 'PROVIDER_ERROR',
        message: _l10n.realtimeSummaryWithMessage(error.messageOf(_l10n)),
        isNetworkFailure: networkFailure,
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역 상세 실시간 열차 조회 중 예외가 발생했습니다.',
      );
      return RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: 'PROVIDER_ERROR',
        message: _l10n.realtimeSummaryWithMessage(
          _l10n.realtimeInfoUnavailable,
        ),
      );
    }
  }

  RealtimeSnapshot _mergeLineRealtimeSnapshots(
    List<RealtimeSnapshot> snapshots,
  ) {
    final live = snapshots
        .where(
          (snapshot) =>
              snapshot.status == RealtimeSnapshotStatus.fresh ||
              snapshot.status == RealtimeSnapshotStatus.stale,
        )
        .toList(growable: false);
    if (live.isNotEmpty) {
      final hasFresh = live.any(
        (snapshot) => snapshot.status == RealtimeSnapshotStatus.fresh,
      );
      // 일부 호선만 최신이면 오래된 호선 도착을 최신 응답으로 섞지 않는다.
      final effective = hasFresh
          ? live.where(
              (snapshot) => snapshot.status == RealtimeSnapshotStatus.fresh,
            )
          : live;
      final arrivals = [for (final snapshot in effective) ...snapshot.arrivals];
      final receivedAt = effective
          .map((snapshot) => snapshot.receivedAt)
          .where((value) => value.isNotEmpty)
          .fold<String>(
            '',
            (latest, value) => value.compareTo(latest) > 0 ? value : latest,
          );
      return RealtimeSnapshot(
        status: hasFresh
            ? RealtimeSnapshotStatus.fresh
            : RealtimeSnapshotStatus.stale,
        receivedAt: receivedAt,
        arrivals: arrivals,
      );
    }

    final unavailableSnapshots = snapshots
        .where(
          (snapshot) => snapshot.status == RealtimeSnapshotStatus.unavailable,
        )
        .toList(growable: false);
    final unavailable = unavailableSnapshots.firstOrNull;
    if (unavailable != null) {
      final networkFailure = unavailableSnapshots.any(
        (snapshot) => snapshot.isNetworkFailure,
      );
      return RealtimeSnapshot(
        status: RealtimeSnapshotStatus.unavailable,
        fallbackCode: unavailable.fallbackCode.isEmpty
            ? 'PROVIDER_ERROR'
            : unavailable.fallbackCode,
        message: unavailable.message.trim().isEmpty
            ? _l10n.realtimeSummaryWithMessage(_l10n.realtimeInfoUnavailable)
            : unavailable.messageOf(_l10n),
        isNetworkFailure: networkFailure,
      );
    }

    final unsupportedMessage = snapshots
        .map((snapshot) => snapshot.message.trim())
        .firstWhere((message) => message.isNotEmpty, orElse: () => '');
    return RealtimeSnapshot(
      status: RealtimeSnapshotStatus.unsupported,
      message: unsupportedMessage.isEmpty
          ? _l10n.realtimeServiceUnsupportedMessage
          : unsupportedMessage,
    );
  }

  @override
  void dispose() {
    stopRealtimePolling();
    _isDisposed = true;
    super.dispose();
  }
}

enum StationFavoriteToggleStatus { checking, ready, saving, removing, failure }

class StationFavoriteToggleState {
  const StationFavoriteToggleState({
    required this.status,
    required this.isFavorite,
    this.message = '',
  });

  const StationFavoriteToggleState.ready({required this.isFavorite})
    : status = StationFavoriteToggleStatus.ready,
      message = '';

  const StationFavoriteToggleState.checking({required this.isFavorite})
    : status = StationFavoriteToggleStatus.checking,
      message = '';

  final StationFavoriteToggleStatus status;
  final bool isFavorite;
  final String message;

  bool get isBusy {
    return status == StationFavoriteToggleStatus.checking ||
        status == StationFavoriteToggleStatus.saving ||
        status == StationFavoriteToggleStatus.removing;
  }

  bool get isChanging {
    return status == StationFavoriteToggleStatus.saving ||
        status == StationFavoriteToggleStatus.removing;
  }
}

class StationFavoriteToggleController extends ChangeNotifier {
  StationFavoriteToggleController({
    required this.repository,
    required this.stationId,
    bool initiallyFavorite = false,
    bool initiallyChecking = false,
  }) : _state = initiallyChecking
           ? StationFavoriteToggleState.checking(isFavorite: initiallyFavorite)
           : StationFavoriteToggleState.ready(isFavorite: initiallyFavorite);

  final FavoriteStationRepository repository;
  final String stationId;

  StationFavoriteToggleState _state;
  AppLocalizations _l10n = _koDetailL10n;
  bool _isDisposed = false;

  /// 화면이 현재 로케일의 카탈로그를 주입한다.
  set l10n(AppLocalizations value) {
    _l10n = value;
  }

  StationFavoriteToggleState get state => _state;

  Future<void> load() async {
    if (_state.isChanging) {
      return;
    }

    _emitState(
      StationFavoriteToggleState.checking(isFavorite: _state.isFavorite),
    );

    try {
      final favorites = await repository.listFavoriteStations();
      final isFavorite = favorites.any(
        (favorite) => favorite.stationId == stationId,
      );
      _emitState(StationFavoriteToggleState.ready(isFavorite: isFavorite));
    } on FavoriteStationException catch (error) {
      _emitFailure(error.messageOf(_l10n));
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '역 즐겨찾기 상태 확인 중 예외가 발생했습니다.',
      );
      _emitFailure(_l10n.stationFavoriteCheckFailed);
    }
  }

  Future<void> save() async {
    if (_state.isBusy) {
      return;
    }

    _emitState(
      StationFavoriteToggleState(
        status: StationFavoriteToggleStatus.saving,
        isFavorite: _state.isFavorite,
      ),
    );

    try {
      await repository.saveFavoriteStation(stationId);
      _emitState(
        StationFavoriteToggleState(
          status: StationFavoriteToggleStatus.ready,
          isFavorite: true,
          message: _l10n.stationFavoriteSavedMessage,
        ),
      );
    } on FavoriteStationException catch (error) {
      _emitFailure(error.messageOf(_l10n));
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '역 즐겨찾기 저장 중 예외가 발생했습니다.');
      _emitFailure(_l10n.stationFavoriteChangeFailed);
    }
  }

  Future<void> remove() async {
    if (_state.isBusy) {
      return;
    }

    _emitState(
      StationFavoriteToggleState(
        status: StationFavoriteToggleStatus.removing,
        isFavorite: _state.isFavorite,
      ),
    );

    try {
      await repository.removeFavoriteStation(stationId);
      _emitState(
        StationFavoriteToggleState(
          status: StationFavoriteToggleStatus.ready,
          isFavorite: false,
          message: _l10n.stationFavoriteRemovedMessage,
        ),
      );
    } on FavoriteStationException catch (error) {
      _emitFailure(error.messageOf(_l10n));
    } catch (error, stackTrace) {
      reportMobileError(error, stackTrace, context: '역 즐겨찾기 해제 중 예외가 발생했습니다.');
      _emitFailure(_l10n.stationFavoriteChangeFailed);
    }
  }

  void _emitFailure(String message) {
    _emitState(
      StationFavoriteToggleState(
        status: StationFavoriteToggleStatus.failure,
        isFavorite: _state.isFavorite,
        message: message,
      ),
    );
  }

  void _emitState(StationFavoriteToggleState nextState) {
    if (_isDisposed) {
      return;
    }
    _state = nextState;
    notifyListeners();
  }

  @override
  void dispose() {
    _isDisposed = true;
    super.dispose();
  }
}
