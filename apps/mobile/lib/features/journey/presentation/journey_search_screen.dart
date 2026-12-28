import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:share_plus/share_plus.dart';

import '../../favorites/domain/favorite_route.dart';
import '../../get_off_alarm/get_off_alarm_port.dart';
import '../../route_draft/domain/route_draft.dart';
import '../../mobility_profile/mobility_preset_labels.dart';
import '../../mobility_profile/mobility_profile_policy.dart';
import '../../../app/easy_subway_family_app_bar.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/route_role_dot.dart';
import '../application/journey_search_controller.dart';
import '../domain/journey_line_options.dart';
import '../domain/journey_repository.dart';
import '../domain/transfer_guide.dart';
import '../domain/transfer_guide_key.dart';
import 'journey_departure_choice.dart';
import 'journey_departure_sheet.dart';
import 'journey_get_off_alarm_toggle.dart';
import 'journey_route_options_sheet.dart';
import 'result/journey_candidate_cards.dart';
import 'result/journey_result_view_model.dart';
import 'result/journey_result_widgets.dart';
import 'result/journey_timeline.dart';
import '../../../generated/journey_v3/journey_v3_contract.dart';
import '../../../core/crashlytics/mobile_crash_reporting.dart';

import '../../../accessible_design.dart';
import '../../../design_tokens.dart';

part 'journey_search_controls.dart';
part 'journey_search_detail_sections.dart';

typedef JourneyShareInvoker = Future<void> Function(String text, Rect origin);

class JourneySearchScreen extends StatefulWidget {
  const JourneySearchScreen({
    required this.repository,
    required this.attestor,
    this.sessionProvider,
    required this.draft,
    required this.mobilityType,
    required this.onShellBackToHome,
    this.initialWalkingPace,
    this.excludedLineIds = const <String>{},
    this.shareInvoker,
    this.getOffAlarmController,
    this.favoriteRouteRepository,
    this.stationNameResolver,
    this.stationNamesResolver,
    this.getOffAlarmNow,
    this.journeyNow,
    this.hasUnlimitedTransitPass = false,
    this.transferGuideRepository,
    this.autoSearchOnReady = false,
    this.onSwapOriginDestination,
    this.onClearWaypoint,
    this.onMobilityPresetChanged,
    this.onExcludedLineIdsChanged,
    this.onOpenStation,
    this.onOpenStationTimetable,
    super.key,
  }) : assert(getOffAlarmController == null || stationNameResolver != null);

  final JourneyRepository repository;
  final JourneyV3IntegrityAttestor attestor;
  final JourneySessionProvider? sessionProvider;
  final RouteDraft draft;
  final String mobilityType;
  final WalkingPace? initialWalkingPace;
  final Set<String> excludedLineIds;
  final VoidCallback onShellBackToHome;
  final VoidCallback? onSwapOriginDestination;
  final VoidCallback? onClearWaypoint;
  final ValueChanged<MobilityPreset>? onMobilityPresetChanged;
  final ValueChanged<List<String>>? onExcludedLineIdsChanged;

  /// 경로 상세의 역 이름 `>`와 `실시간` 칩이 여는 기존 역 상세 화면.
  final ValueChanged<String>? onOpenStation;

  /// 경로 상세의 `시간표` 칩이 여는 기존 역 시간표 화면.
  final ValueChanged<String>? onOpenStationTimetable;
  final JourneyShareInvoker? shareInvoker;
  final GetOffAlarmPort? getOffAlarmController;
  final FavoriteRouteRepository? favoriteRouteRepository;
  final JourneyStationNameResolver? stationNameResolver;
  final JourneyStationNamesResolver? stationNamesResolver;
  final DateTime Function()? getOffAlarmNow;
  final DateTime Function()? journeyNow;
  final bool hasUnlimitedTransitPass;

  /// 환승 이동 안내 단계(국토교통부 원문)를 읽는다. null이면 단계를 그리지 않는다.
  final TransferGuideRepository? transferGuideRepository;

  /// 출발·도착역이 유효하면 진입·변경 시 자동으로 경로를 조회한다.
  final bool autoSearchOnReady;

  @override
  State<JourneySearchScreen> createState() => _JourneySearchScreenState();
}

class _JourneySearchScreenState extends State<JourneySearchScreen>
    with WidgetsBindingObserver {
  late final JourneySearchController _controller;
  late RouteDraft _draft;
  JourneySearchStatus _lastAnnouncedStatus = JourneySearchStatus.idle;
  bool _isSharing = false;
  bool _isAlarmTransitioning = false;
  String? _alarmTransitionError;
  WalkingPace _walkingPace = WalkingPace.standard;
  late MobilityPreset _activePreset;
  bool _showRouteInputAfterResult = false;
  bool _isSavingRoute = false;
  final Map<String, String> _savedFavoriteRouteIds = <String, String>{};
  int _savedRouteSyncGeneration = 0;
  Object? _collapsedResultResponse;
  JourneyDepartureChoice _departure = const JourneyDepartNow();
  JourneyCriterion? _criterion;
  late Set<String> _excludedLineIds;
  bool _excludeExpress = false;
  FarePreference _farePreference = FarePreference.balanced;
  final ScrollController _scrollController = ScrollController();

  final Map<String, String> _resolvedStationNames = {};
  final Set<String> _requestedStationNames = {};
  String? _resolvedStationLocale;
  final Set<String> _expandedRideKeys = {};
  final Set<TransferGuideKey> _expandedTransferGuideKeys = {};

  /// 조회 키(`TransferGuideKey`)별 환승 이동 안내 단계. 조회했는데 행이 없으면 키가 없다.
  /// 여정 ID나 leg 위치가 아니라 조회 키로만 묶어, 다른 환승에 다른 문장이 붙지 않게 한다.
  final Map<TransferGuideKey, List<String>> _transferGuideSteps = {};
  final Set<TransferGuideKey> _requestedTransferGuideKeys = {};

  String? _lastAutoSearchedSignature;

  String? _autoSearchSignature() {
    final origin = _draft.origin;
    final destination = _draft.destination;
    final waypoint = _draft.waypoint;
    if (origin == null ||
        destination == null ||
        origin.id == destination.id ||
        (waypoint != null &&
            (waypoint.id == origin.id || waypoint.id == destination.id))) {
      return null;
    }
    return '${origin.id}\u0000${waypoint?.id ?? ''}\u0000${destination.id}';
  }

  void _scheduleAutoSearchIfNeeded() {
    if (!widget.autoSearchOnReady) return;
    final signature = _autoSearchSignature();
    if (signature == null) {
      _lastAutoSearchedSignature = null;
      return;
    }
    if (signature == _lastAutoSearchedSignature) return;
    _lastAutoSearchedSignature = signature;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (_autoSearchSignature() != signature) return;
      unawaited(_runAutoSearch(signature));
    });
  }

  Future<void> _runAutoSearch(String signature) async {
    final started = await _runSearch(_searchCommand());
    if (!started && _lastAutoSearchedSignature == signature) {
      _lastAutoSearchedSignature = null;
    }
  }

  @override
  void initState() {
    super.initState();
    _draft = widget.draft;
    _activePreset =
        mobilityPresetFromRepresentativeMobilityType(widget.mobilityType) ??
        MobilityPreset.standard;
    if (widget.initialWalkingPace != null) {
      _walkingPace = widget.initialWalkingPace!;
    }
    _excludedLineIds = Set<String>.of(widget.excludedLineIds);
    _controller = JourneySearchController(
      repository: widget.repository,
      attestor: widget.attestor,
      sessionProvider: widget.sessionProvider,
      now: widget.journeyNow,
      reportNonFatalError: recordNonFatalError,
      excludedLineIds: _excludedLineIds,
    )..addListener(_changed);
    WidgetsBinding.instance.addObserver(this);
    unawaited(_syncSavedRouteState());
    _scheduleAutoSearchIfNeeded();
  }

  String _favoriteRouteKey(
    String originStationId,
    String destinationStationId,
    String mobilityType,
  ) => '$originStationId\u0000$destinationStationId\u0000$mobilityType';

  String get _activeMobilityType =>
      mobilityPresetRepresentativeMobilityType(_activePreset);

  String? get _savedFavoriteRouteId {
    final origin = _draft.origin;
    final destination = _draft.destination;
    if (origin == null || destination == null) return null;
    return _savedFavoriteRouteIds[_favoriteRouteKey(
      origin.id,
      destination.id,
      _activeMobilityType,
    )];
  }

  bool get _routeSaved => _savedFavoriteRouteId != null;

  Future<void> _syncSavedRouteState() async {
    final repository = widget.favoriteRouteRepository;
    final generation = ++_savedRouteSyncGeneration;
    if (repository == null) {
      _savedFavoriteRouteIds.clear();
      return;
    }
    try {
      final routes = await repository.listFavoriteRoutes();
      if (!mounted || generation != _savedRouteSyncGeneration) return;
      setState(() {
        _savedFavoriteRouteIds.clear();
        for (final route in routes) {
          _savedFavoriteRouteIds.putIfAbsent(
            _favoriteRouteKey(
              route.originStationId,
              route.destinationStationId,
              route.mobilityType,
            ),
            () => route.favoriteRouteId,
          );
        }
      });
    } catch (error, stackTrace) {
      if (generation != _savedRouteSyncGeneration) return;
      unawaited(recordNonFatalError(error, stackTrace));
    }
  }

  Future<void> _toggleSaveRoute() async {
    final repository = widget.favoriteRouteRepository;
    final origin = _draft.origin;
    final destination = _draft.destination;
    if (repository == null ||
        origin == null ||
        destination == null ||
        _isSavingRoute) {
      return;
    }
    final routeKey = _favoriteRouteKey(
      origin.id,
      destination.id,
      _activeMobilityType,
    );
    final existingRouteId = _savedFavoriteRouteIds[routeKey];
    _savedRouteSyncGeneration++;
    setState(() => _isSavingRoute = true);
    try {
      if (existingRouteId != null) {
        await repository.removeFavoriteRoute(existingRouteId);
        if (!mounted) return;
        setState(() {
          if (_savedFavoriteRouteIds[routeKey] == existingRouteId) {
            _savedFavoriteRouteIds.remove(routeKey);
          }
        });
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.journeySaveRemoved)),
        );
      } else {
        final routeId = await repository.saveFavoriteRoute(
          originStationId: origin.id,
          destinationStationId: destination.id,
          mobilityType: _activeMobilityType,
        );
        if (!mounted) return;
        setState(() => _savedFavoriteRouteIds[routeKey] = routeId);
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(context.l10n.journeySaved)));
      }
    } catch (error, stackTrace) {
      unawaited(recordNonFatalError(error, stackTrace));
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(context.l10n.journeySaveFailed)));
      }
    } finally {
      if (mounted) {
        setState(() => _isSavingRoute = false);
      }
    }
  }

  @override
  void didUpdateWidget(covariant JourneySearchScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final draftChanged = oldWidget.draft != widget.draft;
    if (draftChanged) {
      _draft = widget.draft;
      if (_autoSearchSignature() == null) {
        _lastAutoSearchedSignature = null;
        if (_controller.state.status != JourneySearchStatus.idle) {
          _controller.reset();
        }
      }
    }
    if (oldWidget.mobilityType != widget.mobilityType) {
      _activePreset =
          mobilityPresetFromRepresentativeMobilityType(widget.mobilityType) ??
          MobilityPreset.standard;
    }
    if (oldWidget.initialWalkingPace != widget.initialWalkingPace &&
        widget.initialWalkingPace != null) {
      _walkingPace = widget.initialWalkingPace!;
    }
    if (oldWidget.excludedLineIds != widget.excludedLineIds) {
      _excludedLineIds = Set<String>.of(widget.excludedLineIds);
      _controller.updateExcludedLineIds(_excludedLineIds);
    }
    if (draftChanged ||
        oldWidget.favoriteRouteRepository != widget.favoriteRouteRepository ||
        oldWidget.mobilityType != widget.mobilityType) {
      unawaited(_syncSavedRouteState());
    }
    if (draftChanged ||
        oldWidget.autoSearchOnReady != widget.autoSearchOnReady) {
      _scheduleAutoSearchIfNeeded();
    }
  }

  void _resolveStationNames(JourneySearchSuccess response) {
    final resolver = widget.stationNameResolver;
    final batchResolver = widget.stationNamesResolver;
    if (resolver == null && batchResolver == null) return;
    final pendingStationIds = <String>{};
    for (final journey in response.journeys) {
      for (final leg in journey.legs) {
        final stationIds = switch (leg) {
          JourneyEntryLeg(:final fromStationId) => [fromStationId],
          JourneyRideLeg(
            :final fromStationId,
            :final toStationId,
            :final directionStationId,
            :final stops,
          ) =>
            [
              fromStationId,
              toStationId,
              directionStationId,
              for (final stop in stops) stop.stationId,
            ],
          JourneyTransferLeg(:final fromStationId, :final toStationId) => [
            fromStationId,
            toStationId,
          ],
          JourneyExitLeg(:final fromStationId) => [fromStationId],
        };
        for (final stationId in stationIds) {
          if (_resolvedStationNames.containsKey(stationId) ||
              !_requestedStationNames.add(stationId)) {
            continue;
          }
          pendingStationIds.add(stationId);
        }
      }
    }
    if (pendingStationIds.isEmpty) return;
    if (batchResolver != null) {
      _resolveStationNamesBatch(batchResolver, pendingStationIds);
      return;
    }
    for (final stationId in pendingStationIds) {
      unawaited(
        resolver!(stationId)
            .then((name) {
              if (mounted && _resolvedStationNames[stationId] != name) {
                setState(() => _resolvedStationNames[stationId] = name);
              }
            })
            .catchError((Object error, StackTrace stackTrace) {
              // 이름을 확인하지 못하면 원시 ID를 노출하지 않고 '역' 폴백을
              // 유지한다. 다음 검색에서 다시 시도할 수 있게 요청 기록은 지운다.
              _requestedStationNames.remove(stationId);
              unawaited(recordNonFatalError(error, stackTrace));
            }),
      );
    }
  }

  void _resolveStationNamesBatch(
    JourneyStationNamesResolver resolver,
    Set<String> stationIds,
  ) {
    final requestedIds = Set<String>.unmodifiable(stationIds);
    unawaited(
      resolver(requestedIds)
          .then((names) {
            if (!mounted) return;
            var changed = false;
            for (final stationId in requestedIds) {
              final name = names[stationId];
              if (name == null) {
                _requestedStationNames.remove(stationId);
                unawaited(
                  recordNonFatalError(
                    StateError('Station name resolution failed.'),
                    StackTrace.current,
                  ),
                );
                continue;
              }
              if (_resolvedStationNames[stationId] != name) {
                _resolvedStationNames[stationId] = name;
                changed = true;
              }
            }
            if (changed) {
              setState(() {});
            }
          })
          .catchError((Object error, StackTrace stackTrace) {
            _requestedStationNames.removeAll(requestedIds);
            unawaited(recordNonFatalError(error, stackTrace));
          }),
    );
  }

  void _loadTransferGuides(JourneySearchSuccess response) {
    final repository = widget.transferGuideRepository;
    if (repository == null) return;
    for (final journey in response.journeys) {
      for (var index = 0; index < journey.legs.length; index++) {
        final key = transferGuideKeyAt(journey, index);
        if (key == null) continue;
        if (!_requestedTransferGuideKeys.add(key)) continue;
        unawaited(
          repository
              .loadSteps(key)
              .then((steps) {
                if (mounted && steps.isNotEmpty) {
                  setState(() => _transferGuideSteps[key] = steps);
                }
              })
              .catchError((Object error, StackTrace stackTrace) {
                // 조회 실패는 안내 단계가 없는 것과 같은 화면이다. 값을 만들어 채우지 않는다.
                unawaited(recordNonFatalError(error, stackTrace));
              }),
        );
      }
    }
  }

  String _stationName(String stationId) =>
      _resolvedStationNames[stationId] ??
      context.l10n.journeyFallbackStationName;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final locale = context.l10n.localeName;
    final previous = _resolvedStationLocale;
    if (previous == null || previous == locale) {
      _resolvedStationLocale = locale;
      return;
    }
    _resolvedStationLocale = locale;
    _resolvedStationNames.clear();
    _requestedStationNames.clear();
    final response = _controller.state.response;
    if (response != null) {
      _resolveStationNames(response);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    super.didChangeAppLifecycleState(state);
    if (state == AppLifecycleState.resumed) {
      _controller.revalidateFreshness();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.removeListener(_changed);
    _controller.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _changed() {
    if (!mounted) {
      return;
    }
    final state = _controller.state;
    if (state.response case final response?) {
      _resolveStationNames(response);
      _loadTransferGuides(response);
    }
    setState(() {
      if (state.status != JourneySearchStatus.success ||
          !identical(state.response, _collapsedResultResponse)) {
        _showRouteInputAfterResult = false;
      }
      if (state.status == JourneySearchStatus.success) {
        _collapsedResultResponse = state.response;
      }
    });
    if (_lastAnnouncedStatus != JourneySearchStatus.success &&
        state.status == JourneySearchStatus.success &&
        _scrollController.hasClients &&
        _scrollController.offset > 0) {
      _scrollController.jumpTo(0);
    }
    if (state.status == _lastAnnouncedStatus) return;
    _lastAnnouncedStatus = state.status;
    final l10n = context.l10n;
    final message = <JourneySearchStatus, String Function()>{
      JourneySearchStatus.searching: () => l10n.journeySearching,
      JourneySearchStatus.success: () =>
          l10n.journeyFoundCount(state.response!.journeys.length),
      JourneySearchStatus.failure: () {
        final copy = _failureCopyFor(state);
        return [copy.message, ?copy.detail].join(' ');
      },
    }[state.status]?.call();
    if (message != null) {
      unawaited(
        SemanticsService.sendAnnouncement(
          View.of(context),
          message,
          TextDirection.ltr,
        ),
      );
    }
  }

  void _updateState(VoidCallback fn) => setState(fn);

  bool _isExclusionEmptyFailure(JourneySearchState state) {
    if (state.failure == JourneySearchFailure.allJourneysExcluded) {
      return true;
    }
    if (_excludedLineIds.isEmpty && !_excludeExpress) {
      return false;
    }
    final code = state.rejection?.error.code;
    return code == JourneyErrorCode.routeNotFound ||
        code == JourneyErrorCode.noRouteArrivingByDeadline ||
        code == JourneyErrorCode.noLastConnection ||
        code == JourneyErrorCode.noServiceInDepartureWindow;
  }

  JourneyFailureCopy _failureCopyFor(JourneySearchState state) {
    final l10n = context.l10n;
    if (_isExclusionEmptyFailure(state)) {
      return journeyExcludedLinesFailureCopy(l10n);
    }
    return journeyFailureCopy(state.rejection?.disposition, l10n: l10n);
  }

  Widget _criterionTabs(JourneySearchState state) {
    final response = state.response!;
    final tabs = journeyCriterionTabs(
      response.journeys,
      showStairStatus: journeyShowsStairStatus(response.requestPolicy),
      l10n: context.l10n,
    );
    final selectedId = state.selectedJourneyId;
    final selected =
        tabs
            .where(
              (tab) =>
                  tab.criterion == _criterion && tab.journeyId == selectedId,
            )
            .firstOrNull ??
        tabs.where((tab) => tab.journeyId == selectedId).firstOrNull;
    return JourneyCriterionTabBar(
      tabs: tabs,
      selected: selected?.criterion,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: EasySubwaySpacing.lg,
      ),
      onSelect: _isAlarmTransitioning
          ? null
          : (tab) {
              setState(() => _criterion = tab.criterion);
              unawaited(
                _selectJourney(
                  response.journeys.singleWhere(
                    (journey) => journey.journeyId == tab.journeyId,
                  ),
                ),
              );
            },
      lastTrainSelected: _departure is JourneyLastTrain,
      onLastTrain: _isAlarmTransitioning
          ? null
          : () => unawaited(_lastTrainNow()),
    );
  }

  ({String title, String? description})? _duplicateStationCopy() {
    final origin = _draft.origin;
    final destination = _draft.destination;
    final waypoint = _draft.waypoint;
    final l10n = context.l10n;
    if (origin != null && destination != null && origin.id == destination.id) {
      return (
        title: l10n.journeySameOriginTitle,
        description: l10n.journeySameOriginDescription,
      );
    }
    if (waypoint != null &&
        ((origin != null && waypoint.id == origin.id) ||
            (destination != null && waypoint.id == destination.id))) {
      return (title: l10n.journeyDuplicateWaypoint, description: null);
    }
    return null;
  }

  Widget _duplicateStationEmptyBody(
    ({String title, String? description}) copy,
  ) {
    return CustomScrollView(
      controller: _scrollController,
      slivers: [
        SliverFillRemaining(
          hasScrollBody: false,
          child: Center(
            child: _JourneyDuplicateStationEmptyState(
              title: copy.title,
              description: copy.description,
            ),
          ),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final state = _controller.state;
    final origin = _draft.origin;
    final destination = _draft.destination;
    final waypoint = _draft.waypoint;
    final valid =
        origin != null &&
        destination != null &&
        origin.id != destination.id &&
        (waypoint == null ||
            (waypoint.id != origin.id && waypoint.id != destination.id));
    final duplicateCopy = _duplicateStationCopy();
    final controlsEnabled =
        valid &&
        state.status != JourneySearchStatus.searching &&
        !_isAlarmTransitioning;
    final hasResult =
        valid &&
        duplicateCopy == null &&
        state.status == JourneySearchStatus.success;
    final isScaledUp = MediaQuery.textScalerOf(context).scale(15) > 20;
    final submitEnabled = controlsEnabled && _searchCommand() != null;
    final gap = hasResult ? 6.0 : 8.0;
    final collapsedResult = hasResult && !_showRouteInputAfterResult;
    final routeField = collapsedResult
        ? _resultRouteHeader()
        : _routeInputCard(
            context,
            valid,
            waypoint,
            controlsEnabled: controlsEnabled,
            compact: hasResult,
          );
    // 결과 표시 상태에서는 시각 변경·다음열차·막차·스왑이 즉시 재검색하므로 중복 제출 버튼을 두지 않고
    // 출발 시각 바를 가로 전체 폭으로 펼쳐 참조 앱(상단 경로 → 출발 시각 바 → 기준 탭)과 맞춘다.
    final actionControls = collapsedResult
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(height: gap),
              _departureBar(
                enabled: controlsEnabled,
                snapshot: state.selectedSnapshot,
                compact: true,
              ),
              SizedBox(height: gap),
              _mobilityPresetBar(enabled: controlsEnabled),
              SizedBox(height: gap),
              _routeOptionsBar(enabled: controlsEnabled),
            ],
          )
        : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SizedBox(height: gap),
              _departureBar(
                enabled: controlsEnabled,
                snapshot: hasResult ? state.selectedSnapshot : null,
                compact: hasResult,
              ),
              SizedBox(height: gap),
              _mobilityPresetBar(enabled: controlsEnabled),
              SizedBox(height: gap),
              FilledButton(
                key: const Key('journey-search-submit-button'),
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                  backgroundColor: EasySubwayPalette.of(context).primary,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(
                      EasySubwayRadius.control,
                    ),
                  ),
                ),
                onPressed: submitEnabled ? _search : null,
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    AppSvgIcon.tabler(
                      'route',
                      size: 19,
                      color: EasySubwayPalette.of(context).onPrimary,
                    ),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        context.l10n.journeySearchTitle,
                        style: const TextStyle(
                          fontSize: 16,
                          fontWeight: EasySubwayFontWeight.emphasis,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
    final pinActionControls = !isScaledUp;
    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(16, hasResult ? 8 : 16, 16, 0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [routeField, if (pinActionControls) actionControls],
          ),
        ),
        if (hasResult) ...[const SizedBox(height: 4), _criterionTabs(state)],
      ],
    );
    final Widget scrollBody;
    if (duplicateCopy != null) {
      scrollBody = _duplicateStationEmptyBody(duplicateCopy);
    } else {
      scrollBody = SingleChildScrollView(
        controller: _scrollController,
        padding: EdgeInsets.only(bottom: hasResult ? 0 : 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!pinActionControls)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                child: actionControls,
              ),
            if (!collapsedResult && state.status == JourneySearchStatus.idle)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: _routeOptionsBar(enabled: controlsEnabled),
              ),
            if (state.status == JourneySearchStatus.searching)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 32),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (_isAlarmTransitioning)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 16),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (_alarmTransitionError case final error?)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: Semantics(
                  liveRegion: true,
                  child: Text(
                    error,
                    key: const Key('journey-alarm-transition-error'),
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.error,
                    ),
                  ),
                ),
              ),
            if (state.status == JourneySearchStatus.failure) ...[
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                child: Builder(
                  builder: (context) {
                    final disposition = state.rejection?.disposition;
                    final copy = _failureCopyFor(state);
                    if (copy.offersStandardRoutes) {
                      return JourneyStepFreeUnavailablePanel(
                        copy: copy,
                        onShowStandardRoutes: _isAlarmTransitioning
                            ? null
                            : () => unawaited(_showStandardRoutes()),
                        onReselectStations: widget.onShellBackToHome,
                      );
                    }
                    final isExclusionEmpty = _isExclusionEmptyFailure(state);
                    final canRetry =
                        disposition == null ||
                        disposition.retryDisposition != 'FORBIDDEN';
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Text(
                          copy.message,
                          key: const Key('journey-failure-message'),
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: Theme.of(context).colorScheme.error,
                          ),
                        ),
                        const SizedBox(height: 8),
                        if (isExclusionEmpty)
                          OutlinedButton(
                            key: const Key('journey-failure-adjust-options'),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(
                                  EasySubwayRadius.control,
                                ),
                              ),
                            ),
                            onPressed: _isAlarmTransitioning
                                ? null
                                : () => unawaited(_openExcludeLinesSheet()),
                            child: Text(
                              context.l10n.journeyActionAdjustOptions,
                            ),
                          )
                        else if (canRetry)
                          FilledButton(
                            style: FilledButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(
                                  EasySubwayRadius.control,
                                ),
                              ),
                            ),
                            onPressed: _isAlarmTransitioning ? null : _retry,
                            child: Text(context.l10n.commonRetry),
                          )
                        else
                          OutlinedButton(
                            key: const Key('journey-failure-action-button'),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(
                                  EasySubwayRadius.control,
                                ),
                              ),
                            ),
                            onPressed: widget.onShellBackToHome,
                            child: Text(
                              context.l10n.journeyActionChangeStations,
                            ),
                          ),
                      ],
                    );
                  },
                ),
              ),
            ],
            if (state.status == JourneySearchStatus.success) ...[
              if (journeyStairStatusNotices(
                    state.response!.stairFreeAlternative,
                    l10n: context.l10n,
                  )
                  case final notices
                  when notices.isNotEmpty &&
                      journeyShowsStairStatus(state.response!.requestPolicy))
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
                  child: JourneyStairStatusNotices(
                    key: const Key('journey-stair-status-notices'),
                    notices: notices,
                  ),
                ),
              if (state.response!.journeys.length > 1)
                JourneyCandidateCards(
                  journeys: state.response!.journeys,
                  selectedJourneyId: state.selectedJourneyId,
                  showStairStatus: journeyShowsStairStatus(
                    state.response!.requestPolicy,
                  ),
                  onSelect: _isAlarmTransitioning
                      ? null
                      : (journey) => unawaited(_selectJourney(journey)),
                ),
              if (state.selectedSnapshot case final snapshot?)
                _selectedDetail(snapshot),
            ],
          ],
        ),
      );
    }
    final body = SafeArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          header,
          Expanded(child: scrollBody),
        ],
      ),
    );
    return Scaffold(
      backgroundColor: EasySubwayPalette.of(context).surfaceDefault,
      appBar: EasySubwayFamilyAppBar(
        backButtonKey: const Key('journeySearchBackButton'),
        onBack: widget.onShellBackToHome,
        title: Text(context.l10n.journeySearchTitle),
        leading: hasResult
            ? IconButton(
                key: const Key('journeySearchBackButton'),
                tooltip: context.l10n.journeySearchCloseTooltip,
                onPressed: widget.onShellBackToHome,
                style: IconButton.styleFrom(
                  minimumSize: const Size.square(EasySubwayTouchTarget.general),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: EdgeInsets.zero,
                ),
                icon: AppSvgIcon.tabler(
                  'x',
                  size: 26,
                  color: EasySubwayPalette.of(context).topBarForeground,
                ),
              )
            : null,
        actions: [
          if (hasResult)
            IconButton(
              key: const Key('journey-result-swap-button'),
              tooltip: context.l10n.journeySwapStationsTooltip,
              onPressed: _isAlarmTransitioning
                  ? null
                  : () => unawaited(_swapOriginAndDestination()),
              style: IconButton.styleFrom(
                minimumSize: const Size.square(EasySubwayTouchTarget.general),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                padding: EdgeInsets.zero,
              ),
              icon: AppSvgIcon.tabler(
                'arrows-up-down',
                size: 26,
                color: EasySubwayPalette.of(context).topBarForeground,
              ),
            ),
        ],
      ),
      body: body,
    );
  }
}
