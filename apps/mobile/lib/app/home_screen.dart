import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';

import '../features/account/user_data_deletion.dart';
import '../features/account/presentation/user_data_deletion_screen.dart';
import '../features/ads/active_ad_banner.dart';
import '../features/ads/ad_repository.dart';
import '../features/attribution/presentation/data_source_attribution_screen.dart';
import '../features/facility_report/domain/facility_report_result.dart';
import '../features/facility_report/domain/facility_report_target.dart';
import '../features/facility_report/presentation/facility_report_screen.dart';
import '../features/facility_report/presentation/my_facility_reports_screens.dart';
import '../features/favorites/domain/favorite_route.dart';
import '../features/favorites/favorite_facility.dart';
import '../features/favorites/presentation/favorite_home_screen.dart';
import '../features/home_widget/home_widget_link_handler.dart';
import '../features/journey/presentation/journey_search_screen.dart';
import '../features/mobility_profile/mobility_preset_labels.dart';
import '../features/mobility_profile/mobility_preset_picker.dart';
import '../features/mobility_profile/mobility_profile_policy.dart';
import '../features/network_map/application/network_map_region_bridge.dart';
import '../core/l10n/l10n.dart';
import '../features/notifications/presentation/new_notification_bar.dart';
import '../features/notifications/presentation/notification_inbox_screen.dart';
import '../features/onboarding/onboarding.dart';
import '../features/route_draft/application/route_draft_controller.dart';
import '../features/route_draft/domain/route_draft.dart';
import '../features/service_notice/presentation/notice_controller.dart';
import '../features/service_notice/presentation/service_notice_list_screen.dart';
import '../features/settings/presentation/app_settings_screen.dart';
import '../features/settings/presentation/journey_excluded_lines_screen.dart';
import '../features/settings/presentation/service_info_screen.dart';
import '../features/stations/domain/station_models.dart';
import '../features/stations/domain/station_repositories.dart';
import '../features/stations/presentation/station_search_screen.dart';
import '../features/stations/presentation/station_detail_screen.dart';
import '../features/stations/presentation/station_timetable_screen.dart';
import '../features/support/presentation/inquiry_screen.dart';
import '../features/support/support_access.dart';
import '../features/support/presentation/support_access_screen.dart';
import '../features/train_search/presentation/train_search_screen.dart';
import '../mobile_error_reporter.dart';
import 'app_components.dart';
import 'app_dependencies.dart';
import 'app_dependencies_scope.dart';
import 'network_map_screen.dart';

part 'home_screen_actions.dart';
part 'home_screen_navigation.dart';

/// Typed top-level tabs managed by [HomeScreen], replacing legacy magic
/// integer indices (`0`, `2`, `3`, `4`).
enum HomeTab { map, route, saved, more }

WidgetBuilder? _stationDetailBottomAdBuilder(AdRepository? repository) {
  if (repository == null) return null;
  return (_) => ActiveAdBanner(
    key: const Key('stationDetailBottomAdBanner'),
    repository: repository,
    placement: AdPlacement.stationDetailBottom,
  );
}

class HomeScreen extends StatefulWidget {
  HomeScreen({
    required this.supportAccessInfo,
    required this.supportAccessLauncher,
    required this.onUserDataDeleted,
    required this.onMobilityProfileChanged,
    required this.onViewPreferencesChanged,
    required this.recentRoutesFuture,
    this.viewPreferences = const OnboardingViewPreferences.defaults(),
    this.facilityReportDraftTargetStore,
    this.bundledDataPackStale = false,
    this.journeyDeepLinkNotifier,
    String? initialMobilityType,
    super.key,
  }) : initialMobilityType =
           initialMobilityType ??
           mobilityPresetRepresentativeMobilityType(MobilityPreset.standard);

  final SupportAccessInfo supportAccessInfo;
  final SupportAccessLauncher supportAccessLauncher;
  final Future<void> Function(UserDataDeletionResult result)? onUserDataDeleted;
  final Future<void> Function(MobilityPreset preset)? onMobilityProfileChanged;
  final Future<void> Function(OnboardingViewPreferences preferences)
  onViewPreferencesChanged;
  final Future<List<FavoriteRoute>>? recentRoutesFuture;
  final String initialMobilityType;
  final OnboardingViewPreferences viewPreferences;
  final FacilityReportDraftTargetStore? facilityReportDraftTargetStore;
  final bool bundledDataPackStale;
  final ValueNotifier<JourneyDeepLinkRequest?>? journeyDeepLinkNotifier;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  HomeTab _selectedTab = HomeTab.map;

  /// 설정 탭 뒤로가기용. 직전에 보던 탭(없으면 홈).
  HomeTab? _previousTab;
  late String _mobilityType;
  late WalkingPace _walkingPace;
  String? _routeTabMobilityType;
  RouteTransportScope _routeTabTransportScope = RouteTransportScope.subway;
  late final RouteDraftController _routeDraftController;
  AppDependencies? _boundDependencies;
  Future<bool> _hasNotificationItemsFuture = Future<bool>.value(false);
  NoticeController? _noticeController;
  bool _observingLifecycle = false;

  AppDependencies get _dependencies =>
      _boundDependencies ?? AppDependenciesScope.of(context);

  /// #1933 C: 출발·도착이 모두 채워진 draft 조합의 서명. 노선도 위 오버레이(지도 탭·
  /// 역 검색 어느 경로든)에서 둘 다 채워지면 별도 버튼 없이 결과 타임라인으로 자동
  /// 연결한다. 같은 조합으로는 한 번만 자동 전환하고, 사용자가 한쪽을 지우거나 바꿔
  /// 다시 완성하면 서명이 달라져 새로 전환한다.
  String? _autoRoutedDraftSignature;
  Timer? _autoRouteDebounce;
  int _journeyDeepLinkGeneration = 0;

  /// 풀페이지 역 검색 ↔ 홈 노선도 지역 동기화용.
  final NetworkMapRegionBridge _mapRegionBridge = NetworkMapRegionBridge();

  /// #2419 Fix: 노선도의 현재 지역 표시명. 노선 탭이 draft(출발/도착) 역의
  /// 지역 폴백으로 써서 최근 경로 기록이 항상 스킵되던 결함을 고친다.
  String _currentRegionLabel = '수도권';

  void _updateHomeState(VoidCallback fn) => setState(fn);

  @override
  void initState() {
    super.initState();
    _mobilityType = widget.initialMobilityType;
    final initialPreset =
        mobilityPresetFromRepresentativeMobilityType(
          widget.initialMobilityType,
        ) ??
        MobilityPreset.standard;
    final savedTransferWalkSpeed = widget.viewPreferences.transferWalkSpeedKmh;
    _walkingPace = savedTransferWalkSpeed == null
        ? walkingPaceFromPreset(initialPreset)
        : walkingPaceFromSpeedKmh(savedTransferWalkSpeed);
    _routeDraftController = RouteDraftController();
    _routeDraftController.addListener(_handleRouteDraftChanged);
    final journeyDeepLinkNotifier = widget.journeyDeepLinkNotifier;
    if (journeyDeepLinkNotifier != null) {
      journeyDeepLinkNotifier.addListener(_handleJourneyDeepLinkChanged);
      if (journeyDeepLinkNotifier.value != null) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          _handleJourneyDeepLinkChanged();
        });
      }
    }
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final nextDependencies = AppDependenciesScope.of(context);
    if (identical(nextDependencies, _boundDependencies)) {
      return;
    }
    _boundDependencies = nextDependencies;
    final facilitiesFuture = _loadNotificationFacilities();
    _hasNotificationItemsFuture = _loadHasNotificationItems(facilitiesFuture);
    _noticeController?.dispose();
    _noticeController = null;
    final noticeRepository = nextDependencies.noticeRepository;
    if (noticeRepository != null) {
      final alertDispatcher = nextDependencies.serviceDisruptionAlertDispatcher;
      final controller = NoticeController(
        repository: noticeRepository,
        onActiveNoticesRefreshed: alertDispatcher?.processNotices,
      );
      _noticeController = controller;
      // 앱 시작 시 최초 조회. 이후 조회는 포그라운드 복귀 트리거에서만 일어난다
      // (별도 폴링 주기를 신설하지 않는다).
      unawaited(controller.refresh());
      if (!_observingLifecycle) {
        WidgetsBinding.instance.addObserver(this);
        _observingLifecycle = true;
      }
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    super.didChangeAppLifecycleState(state);
    if (state == AppLifecycleState.resumed) {
      unawaited(_noticeController?.refresh());
    }
  }

  @override
  void dispose() {
    if (_observingLifecycle) {
      WidgetsBinding.instance.removeObserver(this);
      _observingLifecycle = false;
    }
    _noticeController?.dispose();
    _autoRouteDebounce?.cancel();
    widget.journeyDeepLinkNotifier?.removeListener(
      _handleJourneyDeepLinkChanged,
    );
    _routeDraftController.removeListener(_handleRouteDraftChanged);
    _routeDraftController.dispose();
    super.dispose();
  }

  /// draft가 바뀔 때마다 호출된다. 출발·도착이 모두 채워지면 결과 탭으로 자동
  /// 전환한다. 지도 탭·역 검색이 draft를 여러 번 갱신할 수 있으므로 짧게 debounce해
  /// 마지막 상태로만 전환하고, 같은 조합으로는 중복 전환하지 않는다.
  void _handleRouteDraftChanged() {
    final draft = _routeDraftController.draft;
    final origin = draft.origin;
    final destination = draft.destination;
    if (origin == null || destination == null) {
      // 한쪽이라도 비면 서명을 초기화해, 다시 완성했을 때 재전환되게 한다.
      _autoRoutedDraftSignature = null;
      _autoRouteDebounce?.cancel();
      return;
    }
    final waypoint = draft.waypoint;
    final signature = waypoint == null
        ? '${origin.id} ${destination.id}'
        : '${origin.id} ${waypoint.id} ${destination.id}';
    if (signature == _autoRoutedDraftSignature) {
      return;
    }
    _autoRoutedDraftSignature = signature;
    _autoRouteDebounce?.cancel();
    _autoRouteDebounce = Timer(const Duration(milliseconds: 120), () {
      if (!mounted) {
        return;
      }
      // 이미 결과 탭이면 setState만으로도 화면이 최신 draft로 다시 빌드되며
      // JourneySearchScreen이 자동 검색을 이어간다.
      if (_selectedTab != HomeTab.route) {
        setState(() {
          _routeTabMobilityType = _mobilityType;
          _routeTabTransportScope = RouteTransportScope.subway;
          _selectTab(HomeTab.route);
        });
      } else {
        setState(() {});
      }
      // 자동 전환을 화면 낭독기에 알린다(포커스는 옮기지 않는다).
      unawaited(
        SemanticsService.sendAnnouncement(
          View.of(context),
          context.l10n.homeAutoRouteAnnouncement,
          Directionality.of(context),
        ),
      );
    });
  }

  @override
  void didUpdateWidget(HomeScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (_mobilityType == oldWidget.initialMobilityType &&
        widget.initialMobilityType != oldWidget.initialMobilityType) {
      _mobilityType = widget.initialMobilityType;
    }
    if (widget.journeyDeepLinkNotifier != oldWidget.journeyDeepLinkNotifier) {
      oldWidget.journeyDeepLinkNotifier?.removeListener(
        _handleJourneyDeepLinkChanged,
      );
      final journeyDeepLinkNotifier = widget.journeyDeepLinkNotifier;
      if (journeyDeepLinkNotifier != null) {
        journeyDeepLinkNotifier.addListener(_handleJourneyDeepLinkChanged);
        if (journeyDeepLinkNotifier.value != null) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            _handleJourneyDeepLinkChanged();
          });
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final dependencies = _dependencies;
    final repository = dependencies.repository;
    final reportRepository = dependencies.reportRepository;
    final favoriteRepository = dependencies.favoriteRepository;
    final favoriteFacilityRepository = dependencies.favoriteFacilityRepository;
    final favoriteRouteRepository = dependencies.favoriteRouteRepository;
    final adRepository = dependencies.adRepository;
    final searchHistoryRepository = dependencies.searchHistoryRepository;
    final networkMapRepository = dependencies.networkMapRepository;
    final realtimeRepository = dependencies.realtimeRepository;
    final notificationRepository = dependencies.notificationRepository;
    final notificationPermissionProvider =
        dependencies.notificationPermissionProvider;
    final locationProvider = dependencies.locationProvider;
    final facilityReportDraftTargetStore =
        widget.facilityReportDraftTargetStore;
    final initialMobilityType = _mobilityType;
    final currentPreset =
        mobilityPresetFromRepresentativeMobilityType(_mobilityType) ??
        MobilityPreset.standard;

    void openHomeTab() {
      if (_selectedTab == HomeTab.map) {
        return;
      }
      setState(() {
        _selectTab(HomeTab.map);
      });
    }

    void closeRouteTab() {
      _routeDraftController.clear();
      openHomeTab();
    }

    void openRouteTab([
      String? mobilityType,
      RouteTransportScope transportScope = RouteTransportScope.subway,
    ]) {
      final nextMobilityType = mobilityType ?? initialMobilityType;
      if (_selectedTab == HomeTab.route &&
          _routeTabMobilityType == nextMobilityType &&
          _routeTabTransportScope == transportScope) {
        return;
      }
      setState(() {
        _routeTabMobilityType = nextMobilityType;
        _routeTabTransportScope = transportScope;
        _selectTab(HomeTab.route);
      });
    }

    void openMoreTab() {
      if (_selectedTab == HomeTab.more) {
        return;
      }
      setState(() {
        _selectTab(HomeTab.more);
      });
    }

    void openSavedTab() {
      if (favoriteRepository == null &&
          favoriteFacilityRepository == null &&
          favoriteRouteRepository == null) {
        openMoreTab();
        return;
      }
      if (_selectedTab == HomeTab.saved) {
        return;
      }
      setState(() {
        _selectTab(HomeTab.saved);
      });
    }

    void openPreviousTabOrHome() {
      final previous = _previousTab;
      setState(() {
        _selectedTab = (previous != null && previous != _selectedTab)
            ? previous
            : HomeTab.map;
      });
    }

    Future<void> refreshHomeState() async {
      final facilitiesFuture = _loadNotificationFacilities();
      final hasNotificationItemsFuture = _loadHasNotificationItems(
        facilitiesFuture,
      );
      setState(() {
        _hasNotificationItemsFuture = hasNotificationItemsFuture;
      });
      try {
        await Future.wait<void>([
          if (facilitiesFuture != null) facilitiesFuture.then((_) {}),
          hasNotificationItemsFuture.then((_) {}),
        ]);
      } catch (error, stackTrace) {
        (error, stackTrace);
        // FutureBuilder가 오류 상태를 표시하므로 refresh callback은 정상 종료한다.
      }
    }

    Future<void> openStationSearch(String regionLabel) async {
      // 메뉴 역 검색: 결과 탭은 검색 화면이 상세를 push한다(목록 유지).
      // 노선도 부채는 홈 in-place 검색 전용이다.
      await Navigator.of(context).push<void>(
        MaterialPageRoute<void>(
          builder: (_) => StationSearchScreen(
            repository: repository,
            reportRepository: reportRepository,
            favoriteRepository: favoriteRepository,
            bottomAdBuilder: _stationDetailBottomAdBuilder(adRepository),
            searchHistoryRepository: searchHistoryRepository,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            onOpenFacilityReport: openFacilityReport,
            realtimeRepository: realtimeRepository,
            networkMapRepository: networkMapRepository,
            timetableRepository: dependencies.stationTimetableRepository,
            routeDraftController: _routeDraftController,
            regionLabel: regionLabel,
            onRegionChanged: _mapRegionBridge.selectRegion,
          ),
        ),
      );
      if (!context.mounted) {
        return;
      }
      await refreshHomeState();
    }

    // G4: 노선도 상단 오버레이의 출발/도착 칸 탭 → 기존 역 검색을 "칸 채우기" 모드로
    // 연다. 결과 한 번 탭 = 지도 탭과 같은 _routeDraftController로 수렴한 뒤 닫힌다.
    Future<void> openStationSearchForSlot(
      RouteDraftSlot slot,
      String regionLabel,
    ) async {
      await Navigator.of(context).push(
        MaterialPageRoute<RouteDraftStation>(
          builder: (_) => StationSearchScreen(
            repository: repository,
            reportRepository: reportRepository,
            favoriteRepository: favoriteRepository,
            searchHistoryRepository: searchHistoryRepository,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            onOpenFacilityReport: openFacilityReport,
            realtimeRepository: realtimeRepository,
            networkMapRepository: networkMapRepository,
            timetableRepository: dependencies.stationTimetableRepository,
            routeDraftController: _routeDraftController,
            pickSlot: slot,
            regionLabel: regionLabel,
            onRegionChanged: _mapRegionBridge.selectRegion,
          ),
        ),
      );
      if (!context.mounted) {
        return;
      }
      await refreshHomeState();
    }

    final noticeController = _noticeController;

    Widget rootTab(Widget child) {
      return PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (didPop) {
            return;
          }
          switch (_selectedTab) {
            case HomeTab.map:
              return;
            case HomeTab.route:
              closeRouteTab();
            case HomeTab.more:
              // 설정 탭은 AppBar 뒤로가기와 같이 직전 탭(없으면 홈)으로 돌아간다.
              openPreviousTabOrHome();
            case HomeTab.saved:
              openHomeTab();
          }
        },
        child: child,
      );
    }

    final isMapTab = _selectedTab == HomeTab.map;
    final Widget? activeSecondaryTab = switch (_selectedTab) {
      HomeTab.map => null,
      HomeTab.route => JourneySearchScreen(
        repository: dependencies.journeyRepository,
        attestor: dependencies.journeyAttestor,
        sessionProvider: dependencies.journeySessionProvider,
        draft: _routeDraftController.draft,
        autoSearchOnReady: true,
        onSwapOriginDestination: _routeDraftController.swapOriginDestination,
        onClearWaypoint: _routeDraftController.clearWaypoint,
        mobilityType: _routeTabMobilityType ?? initialMobilityType,
        initialWalkingPace: _walkingPace,
        excludedLineIds: widget.viewPreferences.excludedLineIds.toSet(),
        onOpenExcludedLinesSettings: () => unawaited(
          Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => JourneyExcludedLinesScreen(
                excludedLineIds: widget.viewPreferences.excludedLineIds,
                onChanged: (excludedLineIds) async {
                  await widget.onViewPreferencesChanged(
                    widget.viewPreferences.copyWith(
                      excludedLineIds: excludedLineIds,
                    ),
                  );
                  return true;
                },
              ),
            ),
          ),
        ),
        onShellBackToHome: closeRouteTab,
        getOffAlarmController: dependencies.getOffAlarmController,
        favoriteRouteRepository: favoriteRouteRepository,
        stationNameResolver: journeyAlarmStationNameResolver(
          repository,
          l10n: context.l10n,
        ),
        stationNamesResolver: journeyAlarmStationNamesResolver(
          repository,
          l10n: context.l10n,
        ),
        transferGuideRepository: dependencies.transferGuideRepository,
        onOpenStation: (stationId) => unawaited(
          showStationDetailSheet<void>(
            context: context,
            repository: repository,
            reportRepository: reportRepository,
            favoriteRepository: favoriteRepository,
            favoriteFacilityRepository: favoriteFacilityRepository,
            bottomAdBuilder: _stationDetailBottomAdBuilder(adRepository),
            realtimeRepository: realtimeRepository,
            networkMapRepository: networkMapRepository,
            timetableRepository: dependencies.stationTimetableRepository,
            stationId: stationId,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            onOpenFacilityReport: openFacilityReport,
          ),
        ),
        onOpenStationTimetable: (stationId) =>
            unawaited(_openStationTimetable(stationId)),
      ),
      HomeTab.saved => FavoriteHomeScreen(
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: favoriteFacilityRepository,
        favoriteRouteRepository: favoriteRouteRepository,
        onOpenStationDetail: (favorite) async {
          await showStationDetailSheet<void>(
            context: context,
            repository: repository,
            reportRepository: reportRepository,
            favoriteRepository: favoriteRepository,
            favoriteFacilityRepository: favoriteFacilityRepository,
            bottomAdBuilder: _stationDetailBottomAdBuilder(adRepository),
            realtimeRepository: realtimeRepository,
            networkMapRepository: networkMapRepository,
            timetableRepository: dependencies.stationTimetableRepository,
            stationId: favorite.stationId,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            routeDraftController: _routeDraftController,
            onOpenFacilityReport: openFacilityReport,
            initiallyFavorite: true,
          );
        },
        onOpenFacilityReport: openFacilityReport,
        onOpenFavoriteRoute: (favorite) async {
          if (!favorite.canReSearch) {
            return;
          }
          _routeDraftController.clear();
          _routeDraftController.setOrigin(
            RouteDraftStation(
              id: favorite.originStationId,
              nameKo: favorite.originStationName,
              nameEn: favorite.originStationNameEn,
              nameJa: favorite.originStationNameJa,
              nameZhHans: favorite.originStationNameZhHans,
              nameZhHant: favorite.originStationNameZhHant,
            ),
          );
          _routeDraftController.setDestination(
            RouteDraftStation(
              id: favorite.destinationStationId,
              nameKo: favorite.destinationStationName,
              nameEn: favorite.destinationStationNameEn,
              nameJa: favorite.destinationStationNameJa,
              nameZhHans: favorite.destinationStationNameZhHans,
              nameZhHant: favorite.destinationStationNameZhHant,
            ),
          );
          Navigator.of(context).popUntil((route) => route.isFirst);
          openRouteTab(favorite.mobilityType);
        },
        onShellBack: openPreviousTabOrHome,
        onSearchStation: () {
          openHomeTab();
          unawaited(openStationSearch(_currentRegionLabel));
        },
      ),
      HomeTab.more => AppSettingsScreen(
        currentPreset: currentPreset,
        initialWalkingPace: _walkingPace,
        viewPreferences: widget.viewPreferences,
        notificationRepository: notificationRepository,
        notificationPermissionProvider: notificationPermissionProvider,
        onViewPreferencesChanged: widget.onViewPreferencesChanged,
        onOpenMobilityProfile: _openMobilityProfile,
        onPresetChanged: _applyMobilityPreset,
        onWalkingPaceChanged: (pace) {
          setState(() {
            _walkingPace = pace;
          });
        },
        onOpenSupportAccess: _openSupportAccess,
        onOpenInquiry: _openInquiry,
        onOpenServiceInfo: _openServiceInfo,
        onOpenMyReports: _openMyReports,
        onShellBack: openPreviousTabOrHome,
      ),
    };

    return rootTab(
      Stack(
        fit: StackFit.expand,
        children: [
          Offstage(
            offstage: !isMapTab,
            child: HeroMode(
              enabled: isMapTab,
              child: ExcludeFocus(
                excluding: !isMapTab,
                child: TickerMode(
                  enabled: isMapTab,
                  child: NetworkMapScreen(
                    repository: networkMapRepository,
                    routeDraftController: _routeDraftController,
                    regionBridge: _mapRegionBridge,
                    onOpenStationSearch: (regionLabel, _) =>
                        unawaited(openStationSearch(regionLabel)),
                    onStationSearchClosed: () => unawaited(refreshHomeState()),
                    onPickStationForSlot: (slot, regionLabel, _) =>
                        unawaited(openStationSearchForSlot(slot, regionLabel)),
                    stationSearchRepository: repository,
                    timetableRepository:
                        dependencies.stationTimetableRepository,
                    reportRepository: reportRepository,
                    favoriteRepository: favoriteRepository,
                    favoriteFacilityRepository: favoriteFacilityRepository,
                    adRepository: adRepository,
                    searchHistoryRepository: searchHistoryRepository,
                    facilityReportDraftTargetStore:
                        facilityReportDraftTargetStore,
                    onOpenFacilityReport: openFacilityReport,
                    locationProvider: locationProvider,
                    viewportRepository:
                        dependencies.networkMapViewportRepository,
                    realtimeRepository: realtimeRepository,
                    onOpenSavedItems: openSavedTab,
                    onOpenTrainSearch: _openTrainSearch,
                    onOpenSettings: openMoreTab,
                    onOpenNotificationInbox: _openNotificationInbox,
                    onOpenServiceNotices: noticeController == null
                        ? null
                        : _openServiceNotices,
                    disruptionBanner:
                        (noticeController == null &&
                            notificationRepository == null)
                        ? null
                        : FutureBuilder<bool>(
                            future: _hasNotificationItemsFuture,
                            builder: (context, snapshot) {
                              return NewNotificationBar(
                                disruptionChanges: noticeController,
                                hasDisruption: noticeController == null
                                    ? null
                                    : () =>
                                          noticeController.topDisruption !=
                                          null,
                                hasNotificationItems: snapshot.data ?? false,
                                onOpenInbox: _openNotificationInbox,
                              );
                            },
                          ),
                    onRegionLabelChanged: (regionLabel) {
                      if (regionLabel == _currentRegionLabel) {
                        return;
                      }
                      setState(() => _currentRegionLabel = regionLabel);
                    },
                  ),
                ),
              ),
            ),
          ),
          ?activeSecondaryTab,
        ],
      ),
    );
  }
}
