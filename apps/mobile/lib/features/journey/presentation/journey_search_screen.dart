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
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/route_role_dot.dart';
import '../../../core/ui/subway_tile_group.dart';
import '../application/journey_search_controller.dart';
import '../domain/journey_repository.dart';
import '../domain/transfer_guide.dart';
import '../domain/transfer_guide_key.dart';
import 'journey_departure_choice.dart';
import 'journey_departure_sheet.dart';
import 'journey_get_off_alarm_toggle.dart';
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
    this.getOffAlarmNow,
    this.journeyNow,
    this.hasUnlimitedTransitPass = false,
    this.transferGuideRepository,
    this.onSwapOriginDestination,
    this.onClearWaypoint,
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

  /// 경로 상세의 역 이름 `>`와 `실시간` 칩이 여는 기존 역 상세 화면.
  final ValueChanged<String>? onOpenStation;

  /// 경로 상세의 `시간표` 칩이 여는 기존 역 시간표 화면.
  final ValueChanged<String>? onOpenStationTimetable;
  final JourneyShareInvoker? shareInvoker;
  final GetOffAlarmPort? getOffAlarmController;
  final FavoriteRouteRepository? favoriteRouteRepository;
  final JourneyStationNameResolver? stationNameResolver;
  final DateTime Function()? getOffAlarmNow;
  final DateTime Function()? journeyNow;
  final bool hasUnlimitedTransitPass;

  /// 환승 이동 안내 단계(국토교통부 원문)를 읽는다. null이면 단계를 그리지 않는다.
  final TransferGuideRepository? transferGuideRepository;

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
  bool _showRouteInputAfterResult = false;
  bool _isSavingRoute = false;
  final Map<String, String> _savedFavoriteRouteIds = <String, String>{};
  int _savedRouteSyncGeneration = 0;
  Object? _collapsedResultResponse;
  JourneyDepartureChoice _departure = const JourneyDepartNow();
  JourneyCriterion? _criterion;
  final ScrollController _scrollController = ScrollController();

  final Map<String, String> _resolvedStationNames = {};
  final Set<String> _requestedStationNames = {};
  final Set<String> _expandedRideKeys = {};
  final Set<TransferGuideKey> _expandedTransferGuideKeys = {};

  /// 조회 키(`TransferGuideKey`)별 환승 이동 안내 단계. 조회했는데 행이 없으면 키가 없다.
  /// 여정 ID나 leg 위치가 아니라 조회 키로만 묶어, 다른 환승에 다른 문장이 붙지 않게 한다.
  final Map<TransferGuideKey, List<String>> _transferGuideSteps = {};
  final Set<TransferGuideKey> _requestedTransferGuideKeys = {};

  @override
  void initState() {
    super.initState();
    _draft = widget.draft;
    if (widget.initialWalkingPace != null) {
      _walkingPace = widget.initialWalkingPace!;
    }
    _controller = JourneySearchController(
      repository: widget.repository,
      attestor: widget.attestor,
      sessionProvider: widget.sessionProvider,
      now: widget.journeyNow,
      reportNonFatalError: recordNonFatalError,
      excludedLineIds: widget.excludedLineIds,
    )..addListener(_changed);
    WidgetsBinding.instance.addObserver(this);
    unawaited(_syncSavedRouteState());
  }

  String _favoriteRouteKey(
    String originStationId,
    String destinationStationId,
    String mobilityType,
  ) => '$originStationId\u0000$destinationStationId\u0000$mobilityType';

  String? get _savedFavoriteRouteId {
    final origin = _draft.origin;
    final destination = _draft.destination;
    if (origin == null || destination == null) return null;
    return _savedFavoriteRouteIds[_favoriteRouteKey(
      origin.id,
      destination.id,
      widget.mobilityType,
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
      widget.mobilityType,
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
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('경로 저장을 해제했어요.')));
      } else {
        final routeId = await repository.saveFavoriteRoute(
          originStationId: origin.id,
          destinationStationId: destination.id,
          mobilityType: widget.mobilityType,
        );
        if (!mounted) return;
        setState(() => _savedFavoriteRouteIds[routeKey] = routeId);
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('경로를 저장했어요.')));
      }
    } catch (error, stackTrace) {
      unawaited(recordNonFatalError(error, stackTrace));
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('경로를 저장하지 못했어요.')));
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
    }
    if (oldWidget.initialWalkingPace != widget.initialWalkingPace &&
        widget.initialWalkingPace != null) {
      _walkingPace = widget.initialWalkingPace!;
    }
    if (oldWidget.excludedLineIds != widget.excludedLineIds) {
      _controller.updateExcludedLineIds(widget.excludedLineIds);
    }
    if (draftChanged ||
        oldWidget.favoriteRouteRepository != widget.favoriteRouteRepository ||
        oldWidget.mobilityType != widget.mobilityType) {
      unawaited(_syncSavedRouteState());
    }
  }

  void _resolveStationNames(JourneySearchSuccess response) {
    final resolver = widget.stationNameResolver;
    if (resolver == null) return;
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
          unawaited(
            resolver(stationId)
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
    }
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
      _resolvedStationNames[stationId] ?? '역';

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
    final message = <JourneySearchStatus, String Function()>{
      JourneySearchStatus.searching: () => '경로를 찾고 있어요.',
      JourneySearchStatus.success: () =>
          '경로 ${state.response!.journeys.length}개를 찾았어요.',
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

  JourneyFailureCopy _failureCopyFor(JourneySearchState state) {
    if (state.failure == JourneySearchFailure.allJourneysExcluded) {
      return journeyAllJourneysExcludedFailureCopy;
    }
    return journeyFailureCopy(state.rejection?.disposition);
  }

  Widget _criterionTabs(JourneySearchState state) {
    final response = state.response!;
    final tabs = journeyCriterionTabs(
      response.journeys,
      showStairStatus: journeyShowsStairStatus(response.requestPolicy),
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

  static const _sameOriginDestinationTitle = '출발지와 도착지가 동일합니다.';
  static const _sameOriginDestinationDescription = '확인 후 다시 지정해주세요.';
  static const _duplicateWaypointMessage = '경유역에는 출발역·도착역과 다른 역을 골라 주세요.';

  ({String title, String? description})? _duplicateStationCopy() {
    final origin = _draft.origin;
    final destination = _draft.destination;
    final waypoint = _draft.waypoint;
    if (origin != null && destination != null && origin.id == destination.id) {
      return (
        title: _sameOriginDestinationTitle,
        description: _sameOriginDestinationDescription,
      );
    }
    if (waypoint != null &&
        ((origin != null && waypoint.id == origin.id) ||
            (destination != null && waypoint.id == destination.id))) {
      return (title: _duplicateWaypointMessage, description: null);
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
        duplicateCopy == null && state.status == JourneySearchStatus.success;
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
    // 결과 표시 상태(기본 글자 크기)에서는 출발 시각 바와 다시 찾기 버튼을 한 줄에 두고
    // 상단 조건 영역을 접어 결과 요약과 타임라인이 화면 위쪽부터 드러나게 한다.
    final actionControls = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(height: gap),
        LayoutBuilder(
          builder: (context, constraints) {
            final inlineAction =
                hasResult && !isScaledUp && constraints.maxWidth >= 340;
            if (inlineAction) {
              return Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: _departureBar(
                          enabled: controlsEnabled,
                          snapshot: state.selectedSnapshot,
                          compact: true,
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        key: const Key('journey-search-submit-button'),
                        style: FilledButton.styleFrom(
                          minimumSize: const Size(
                            84,
                            EasySubwayTouchTarget.iconOnly,
                          ),
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          backgroundColor: EasySubwayAccessibleColors.primary,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(
                              EasySubwayRadius.control,
                            ),
                          ),
                        ),
                        onPressed: submitEnabled ? _search : null,
                        child: const Text(
                          '경로 찾기',
                          style: TextStyle(
                            fontSize: 15,
                            fontWeight: EasySubwayFontWeight.emphasis,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _departureBar(
                  enabled: controlsEnabled,
                  snapshot: hasResult ? state.selectedSnapshot : null,
                  compact: hasResult,
                ),
                SizedBox(height: gap),
                FilledButton(
                  key: const Key('journey-search-submit-button'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(48),
                    backgroundColor: EasySubwayAccessibleColors.primary,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(
                        EasySubwayRadius.control,
                      ),
                    ),
                  ),
                  onPressed: submitEnabled ? _search : null,
                  child: const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      AppSvgIcon.tabler(
                        'route',
                        size: 19,
                        color: EasySubwayAccessibleColors.onPrimary,
                      ),
                      SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          '경로 찾기',
                          style: TextStyle(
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
          },
        ),
      ],
    );
    final header = Padding(
      padding: EdgeInsets.fromLTRB(16, hasResult ? 8 : 16, 16, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          routeField,
          if (!collapsedResult) actionControls,
          if (hasResult) ...[const SizedBox(height: 8), _criterionTabs(state)],
        ],
      ),
    );
    final Widget scrollBody;
    if (duplicateCopy != null) {
      scrollBody = _duplicateStationEmptyBody(duplicateCopy);
    } else {
      scrollBody = SingleChildScrollView(
        controller: _scrollController,
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (collapsedResult) actionControls,
            if (state.status == JourneySearchStatus.searching)
              const Center(child: CircularProgressIndicator()),
            if (_isAlarmTransitioning)
              const Center(child: CircularProgressIndicator()),
            if (_alarmTransitionError case final error?)
              Semantics(
                liveRegion: true,
                child: Text(
                  error,
                  key: const Key('journey-alarm-transition-error'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            if (state.status == JourneySearchStatus.failure) ...[
              Builder(
                builder: (context) {
                  final disposition = state.rejection?.disposition;
                  final copy = _failureCopyFor(state);
                  if (copy.offersStandardRoutes) {
                    return Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: JourneyStepFreeUnavailablePanel(
                        copy: copy,
                        onShowStandardRoutes: _isAlarmTransitioning
                            ? null
                            : () => unawaited(_showStandardRoutes()),
                        onReselectStations: widget.onShellBackToHome,
                      ),
                    );
                  }
                  final canRetry =
                      disposition == null ||
                      disposition.retryDisposition != 'FORBIDDEN';
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const SizedBox(height: 8),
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
                      if (canRetry)
                        FilledButton(
                          style: FilledButton.styleFrom(
                            minimumSize: const Size.fromHeight(48),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8),
                            ),
                          ),
                          onPressed: _isAlarmTransitioning ? null : _retry,
                          child: const Text('다시 시도'),
                        )
                      else
                        OutlinedButton(
                          key: const Key('journey-failure-action-button'),
                          style: OutlinedButton.styleFrom(
                            minimumSize: const Size.fromHeight(48),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8),
                            ),
                          ),
                          onPressed: widget.onShellBackToHome,
                          child: const Text('출발·도착역 다시 선택'),
                        ),
                    ],
                  );
                },
              ),
            ],
            if (state.status == JourneySearchStatus.idle &&
                !_isAlarmTransitioning) ...[
              const SizedBox(height: 18),
              _JourneyIdleGuideSection(mobilityType: widget.mobilityType),
            ],
            if (state.status == JourneySearchStatus.success) ...[
              const SizedBox(height: 8),
              if (journeyStairStatusNotices(
                    state.response!.stairFreeAlternative,
                  )
                  case final notices
                  when notices.isNotEmpty &&
                      journeyShowsStairStatus(
                        state.response!.requestPolicy,
                      )) ...[
                JourneyStairStatusNotices(
                  key: const Key('journey-stair-status-notices'),
                  notices: notices,
                ),
                const SizedBox(height: 6),
              ],
              if (state.selectedSnapshot case final snapshot?) ...[
                const SizedBox(height: 2),
                _selectedDetail(snapshot),
              ],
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
      backgroundColor: EasySubwayAccessibleColors.surfaceScaffold,
      appBar: EasySubwayFamilyAppBar(
        backButtonKey: const Key('journeySearchBackButton'),
        onBack: widget.onShellBackToHome,
        title: const Text('경로 찾기'),
        leading: hasResult
            ? IconButton(
                key: const Key('journeySearchBackButton'),
                tooltip: '경로 찾기 닫기',
                onPressed: widget.onShellBackToHome,
                style: IconButton.styleFrom(
                  minimumSize: const Size.square(EasySubwayTouchTarget.general),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: EdgeInsets.zero,
                ),
                icon: const AppSvgIcon.tabler(
                  'x',
                  size: 26,
                  color: EasySubwayAccessibleColors.onPrimary,
                ),
              )
            : null,
        actions: [
          if (hasResult)
            IconButton(
              key: const Key('journey-result-swap-button'),
              tooltip: '출발·도착역 바꾸기',
              onPressed: _isAlarmTransitioning
                  ? null
                  : () => unawaited(_swapOriginAndDestination()),
              style: IconButton.styleFrom(
                minimumSize: const Size.square(EasySubwayTouchTarget.general),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                padding: EdgeInsets.zero,
              ),
              icon: const AppSvgIcon.tabler(
                'arrows-up-down',
                size: 26,
                color: EasySubwayAccessibleColors.onPrimary,
              ),
            ),
        ],
      ),
      body: body,
    );
  }
}

class _JourneyDuplicateStationEmptyState extends StatelessWidget {
  const _JourneyDuplicateStationEmptyState({
    required this.title,
    required this.description,
  });

  final String title;
  final String? description;

  @override
  Widget build(BuildContext context) {
    final semanticLabel = description == null ? title : '$title $description';
    return Semantics(
      key: const Key('journeyDuplicateStationEmptyState'),
      container: true,
      liveRegion: true,
      label: semanticLabel,
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const AppSvgIcon.tabler(
                'alert-circle',
                key: Key('journeyDuplicateStationEmptyIcon'),
                size: 56,
                color: EasySubwayAccessibleColors.disclosure,
              ),
              const SizedBox(height: EasySubwaySpacing.md),
              Text(
                title,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: EasySubwayAccessibleColors.contentPrimary,
                  fontSize: 16,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  height: 1.35,
                ),
              ),
              if (description case final description?)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    description,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      color: EasySubwayAccessibleColors.contentSecondary,
                      fontSize: 14,
                      fontWeight: EasySubwayFontWeight.regular,
                      height: 1.35,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _JourneyIdleGuideSection extends StatelessWidget {
  const _JourneyIdleGuideSection({required this.mobilityType});

  final String mobilityType;

  @override
  Widget build(BuildContext context) {
    final preset =
        mobilityPresetFromRepresentativeMobilityType(mobilityType) ??
        MobilityPreset.standard;
    final profileTitle = switch (preset) {
      MobilityPreset.standard => '일반 경로',
      MobilityPreset.slow => '느린 걸음 맞춤 경로',
      MobilityPreset.noStairs => '계단 없는 이동 경로 우선',
      MobilityPreset.stepFree => '휠체어 이용 동선 우선',
    };
    final profileDescription = switch (preset) {
      MobilityPreset.standard => '가장 빠른 길과 환승이 적은 길을 함께 찾아드려요.',
      MobilityPreset.slow => '환승과 이동 보행 시간을 여유 있게 계산합니다.',
      MobilityPreset.noStairs => '승강기와 경사로 동선을 우선해 경로를 찾습니다.',
      MobilityPreset.stepFree => '승강기·경사로·틈 정보를 우선 안내합니다.',
    };

    return SubwayTileGroup(
      header: '이동 조건',
      children: [
        SubwayTile(
          leadingIconName: mobilityPresetSvgIcon(preset),
          leadingColor: EasySubwayAccessibleColors.interactionPrimary,
          leadingSurfaceColor: EasySubwayAccessibleColors.surfaceBrandChrome,
          title: profileTitle,
          subtitle: profileDescription,
        ),
        const SubwayTile(
          leadingIconName: 'clock',
          leadingColor: EasySubwayAccessibleColors.contentSecondary,
          title: '출발 시각',
          subtitle: '지금 출발, 예약 시각, 막차 기준을 바로 바꿀 수 있어요.',
        ),
      ],
    );
  }
}
