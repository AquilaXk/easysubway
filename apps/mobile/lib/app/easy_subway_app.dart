import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../accessible_design.dart';
import '../core/datapack/bundled_data_pack_freshness.dart';
import '../core/error/error_feedback.dart';
import '../core/datapack/data_pack_metered_consent_gate.dart';
import '../core/datapack/data_pack_update_state.dart';
import '../design_tokens.dart';
import '../features/facility_report/presentation/facility_report_screen.dart';
import '../features/favorites/domain/favorite_route.dart';
import '../features/account/presentation/user_data_deletion_screen.dart';
import '../features/facility_report/domain/facility_report_photo.dart';
import '../features/facility_report/domain/facility_report_target.dart';
import '../features/home_widget/home_widget_link_handler.dart';
import '../features/home_widget/next_train_widget_runtime.dart';
import 'home_screen.dart';
import '../features/mobility_profile/mobility_profile_policy.dart';
import '../features/support/support_access.dart';
import '../features/support/presentation/support_access_screen.dart';
import '../legacy_credential_cleanup.dart';
import '../mobile_error_reporter.dart';
import '../features/onboarding/onboarding.dart';
import '../features/account/user_data_deletion.dart';
import '../core/l10n/app_locale_preference.dart';
import '../core/l10n/app_localization_foundation.dart';
import '../core/l10n/l10n.dart';
import '../core/perf/easy_subway_perf.dart';
import 'accessibility_theme.dart';
import 'app_components.dart';
import 'app_dependencies.dart';
import 'app_dependencies_scope.dart';
import 'app_locale_host.dart';
import 'demo_dependencies.dart';

part 'easy_subway_app_theme.dart';
part 'easy_subway_onboarding_state.dart';

const defaultDemoHomeDataEnabled = bool.fromEnvironment(
  'EASYSUBWAY_DEMO_HOME_DATA',
  defaultValue: false,
);

class EasySubwayApp extends StatefulWidget {
  EasySubwayApp({
    required AppDependencies dependencies,
    Future<List<FavoriteRoute>>? recentRoutesFuture,
    LegacyCredentialCleaner legacyCredentialCleaner =
        const NoLegacyCredentialCleaner(),
    OnboardingResultStore? onboardingStore,
    FacilityReportDraftTargetStore? facilityReportDraftTargetStore,
    FacilityReportLostPhotoRestorer? facilityReportLostPhotoRestorer,
    SupportAccessInfo supportAccessInfo =
        const SupportAccessInfo.fromEnvironment(),
    SupportAccessLauncher supportAccessLauncher =
        const UrlLauncherSupportAccessLauncher(),
    DataPackUpdateStateRepository? dataPackUpdateStateRepository,
    Future<void> Function()? onDataPackMeteredConsent,
    Future<void>? dataPackUpdate,
    BundledDataPackFreshness? bundledDataPackFreshness,
    ValueListenable<BundledDataPackFreshness?>?
    bundledDataPackFreshnessListenable,
    bool isUsingBundledDataPack = false,
    OnboardingState initialOnboardingState = const OnboardingState.initial(),
    bool initialOnboardingResolved = false,
    Future<OnboardingResult?>? initialOnboardingResultFuture,
    AppLocalePreferenceStore? localePreferenceStore,
    AppLocaleMode initialLocaleMode = AppLocaleMode.system,
    AppLocaleController? localeController,
    List<Locale> Function()? systemLocalesProvider,
    GlobalKey<NavigatorState>? navigatorKey,
    ValueNotifier<JourneyDeepLinkRequest?>? journeyDeepLinkNotifier,
    Future<void> Function()? clearHomeWidgetData,
    Key? key,
  }) : this._(
         dependencies: dependencies,
         initialOnboardingState: initialOnboardingState,
         initialOnboardingResolved: initialOnboardingResolved,
         initialOnboardingResultFuture: initialOnboardingResultFuture,
         onboardingStore: onboardingStore,
         facilityReportDraftTargetStore: facilityReportDraftTargetStore,
         facilityReportLostPhotoRestorer: facilityReportLostPhotoRestorer,
         legacyCredentialCleaner: legacyCredentialCleaner,
         supportAccessInfo: supportAccessInfo.validatedForBuild(
           isReleaseMode: kReleaseMode,
         ),
         supportAccessLauncher: supportAccessLauncher,
         dataPackUpdateStateRepository: dataPackUpdateStateRepository,
         onDataPackMeteredConsent: onDataPackMeteredConsent,
         dataPackUpdate: dataPackUpdate,
         bundledDataPackFreshness: bundledDataPackFreshness,
         bundledDataPackFreshnessListenable: bundledDataPackFreshnessListenable,
         isUsingBundledDataPack: isUsingBundledDataPack,
         localePreferenceStore: localePreferenceStore,
         initialLocaleMode: initialLocaleMode,
         localeController: localeController,
         systemLocalesProvider: systemLocalesProvider,
         recentRoutesFuture:
             recentRoutesFuture ??
             (defaultDemoHomeDataEnabled
                 ? const DemoFavoriteRouteRepository().listFavoriteRoutes()
                 : null),
         navigatorKey: navigatorKey,
         journeyDeepLinkNotifier: journeyDeepLinkNotifier,
         clearHomeWidgetData: clearHomeWidgetData,
         key: key,
       );

  const EasySubwayApp._({
    required this.dependencies,
    required this.initialOnboardingState,
    required this.initialOnboardingResolved,
    required this.initialOnboardingResultFuture,
    required this.onboardingStore,
    required this.facilityReportDraftTargetStore,
    required this.facilityReportLostPhotoRestorer,
    required this.legacyCredentialCleaner,
    required this.supportAccessInfo,
    required this.supportAccessLauncher,
    required this.dataPackUpdateStateRepository,
    required this.onDataPackMeteredConsent,
    required this.dataPackUpdate,
    required this.bundledDataPackFreshness,
    this.bundledDataPackFreshnessListenable,
    this.isUsingBundledDataPack = false,
    required this.localePreferenceStore,
    required this.initialLocaleMode,
    required this.localeController,
    required this.systemLocalesProvider,
    required this.recentRoutesFuture,
    this.navigatorKey,
    this.journeyDeepLinkNotifier,
    this.clearHomeWidgetData,
    super.key,
  });

  final AppDependencies dependencies;
  final OnboardingState initialOnboardingState;
  final bool initialOnboardingResolved;
  final Future<OnboardingResult?>? initialOnboardingResultFuture;
  final OnboardingResultStore? onboardingStore;
  final FacilityReportDraftTargetStore? facilityReportDraftTargetStore;
  final FacilityReportLostPhotoRestorer? facilityReportLostPhotoRestorer;
  final LegacyCredentialCleaner legacyCredentialCleaner;
  final Future<void> Function()? clearHomeWidgetData;
  final SupportAccessInfo supportAccessInfo;
  final SupportAccessLauncher supportAccessLauncher;
  final DataPackUpdateStateRepository? dataPackUpdateStateRepository;
  final Future<void> Function()? onDataPackMeteredConsent;
  final Future<void>? dataPackUpdate;
  final BundledDataPackFreshness? bundledDataPackFreshness;
  final ValueListenable<BundledDataPackFreshness?>?
  bundledDataPackFreshnessListenable;
  final bool isUsingBundledDataPack;
  final AppLocalePreferenceStore? localePreferenceStore;
  final AppLocaleMode initialLocaleMode;
  final AppLocaleController? localeController;
  final List<Locale> Function()? systemLocalesProvider;
  final Future<List<FavoriteRoute>>? recentRoutesFuture;
  final GlobalKey<NavigatorState>? navigatorKey;
  final ValueNotifier<JourneyDeepLinkRequest?>? journeyDeepLinkNotifier;

  @override
  State<EasySubwayApp> createState() => _EasySubwayAppState();
}

class _EasySubwayAppState extends State<EasySubwayApp> {
  late final ValueNotifier<OnboardingViewPreferences> _viewPreferencesNotifier;

  @override
  void initState() {
    super.initState();
    _viewPreferencesNotifier = ValueNotifier<OnboardingViewPreferences>(
      widget.initialOnboardingState.result?.preferences ??
          const OnboardingViewPreferences.defaults(),
    );
  }

  @override
  void dispose() {
    _viewPreferencesNotifier.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AppDependenciesScope(
      dependencies: widget.dependencies,
      child: AppLocaleHost(
        store: widget.localePreferenceStore,
        initialMode: widget.initialLocaleMode,
        controller: widget.localeController,
        systemLocalesProvider: widget.systemLocalesProvider,
        builder: (context, localeController) =>
            ValueListenableBuilder<OnboardingViewPreferences>(
              valueListenable: _viewPreferencesNotifier,
              builder: (context, livePreferences, homeChild) => MaterialApp(
                navigatorKey: widget.navigatorKey,
                onGenerateTitle: (context) => context.l10n.appTitle,
                locale: localeController.locale,
                supportedLocales: AppLocalePolicy.supportedLocales,
                localizationsDelegates: AppLocalizations.localizationsDelegates,
                debugShowCheckedModeBanner: false,
                scrollBehavior: const EasySubwayScrollBehavior(),
                theme: _buildEasySubwayTheme(),
                darkTheme: _buildEasySubwayTheme(brightness: Brightness.dark),
                themeMode: switch (livePreferences.themeMode) {
                  AppThemeMode.system => ThemeMode.system,
                  AppThemeMode.light => ThemeMode.light,
                  AppThemeMode.dark => ThemeMode.dark,
                },
                builder: (context, child) {
                  if (!livePreferences.highContrastEnabled) {
                    return child ?? const SizedBox.shrink();
                  }
                  return OnboardingPreferenceScope(
                    preferences: livePreferences,
                    applyPlatformBoldText: false,
                    child: child ?? const SizedBox.shrink(),
                  );
                },
                home: homeChild,
              ),
              child: DataPackMeteredConsentGate(
                stateRepository: widget.dataPackUpdateStateRepository,
                onAccept: widget.onDataPackMeteredConsent,
                recheckAfter: widget.dataPackUpdate,
                child: _EasySubwayHome(
                  initialOnboardingState: widget.initialOnboardingState,
                  initialOnboardingResolved: widget.initialOnboardingResolved,
                  initialOnboardingResultFuture:
                      widget.initialOnboardingResultFuture,
                  viewPreferencesNotifier: _viewPreferencesNotifier,
                  onboardingStore: widget.onboardingStore,
                  facilityReportDraftTargetStore:
                      widget.facilityReportDraftTargetStore,
                  facilityReportLostPhotoRestorer:
                      widget.facilityReportLostPhotoRestorer,
                  legacyCredentialCleaner: widget.legacyCredentialCleaner,
                  clearHomeWidgetData: widget.clearHomeWidgetData,
                  supportAccessInfo: widget.supportAccessInfo,
                  supportAccessLauncher: widget.supportAccessLauncher,
                  recentRoutesFuture: widget.recentRoutesFuture,
                  bundledDataPackFreshness: widget.bundledDataPackFreshness,
                  bundledDataPackFreshnessListenable:
                      widget.bundledDataPackFreshnessListenable,
                  isUsingBundledDataPack: widget.isUsingBundledDataPack,
                  journeyDeepLinkNotifier: widget.journeyDeepLinkNotifier,
                ),
              ),
            ),
      ),
    );
  }
}

class _EasySubwayHome extends StatefulWidget {
  const _EasySubwayHome({
    required this.initialOnboardingState,
    required this.initialOnboardingResolved,
    required this.initialOnboardingResultFuture,
    required this.viewPreferencesNotifier,
    required this.onboardingStore,
    required this.facilityReportDraftTargetStore,
    required this.facilityReportLostPhotoRestorer,
    required this.legacyCredentialCleaner,
    required this.supportAccessInfo,
    required this.supportAccessLauncher,
    required this.recentRoutesFuture,
    required this.bundledDataPackFreshness,
    this.bundledDataPackFreshnessListenable,
    this.isUsingBundledDataPack = false,
    this.journeyDeepLinkNotifier,
    this.clearHomeWidgetData,
  });

  final OnboardingState initialOnboardingState;
  final bool initialOnboardingResolved;
  final Future<OnboardingResult?>? initialOnboardingResultFuture;
  final ValueNotifier<OnboardingViewPreferences> viewPreferencesNotifier;
  final OnboardingResultStore? onboardingStore;
  final FacilityReportDraftTargetStore? facilityReportDraftTargetStore;
  final FacilityReportLostPhotoRestorer? facilityReportLostPhotoRestorer;
  final LegacyCredentialCleaner legacyCredentialCleaner;
  final Future<void> Function()? clearHomeWidgetData;
  final SupportAccessInfo supportAccessInfo;
  final SupportAccessLauncher supportAccessLauncher;
  final Future<List<FavoriteRoute>>? recentRoutesFuture;
  final BundledDataPackFreshness? bundledDataPackFreshness;
  final ValueListenable<BundledDataPackFreshness?>?
  bundledDataPackFreshnessListenable;
  final bool isUsingBundledDataPack;
  final ValueNotifier<JourneyDeepLinkRequest?>? journeyDeepLinkNotifier;

  @override
  State<_EasySubwayHome> createState() => _EasySubwayHomeState();
}

class _EasySubwayHomeState extends State<_EasySubwayHome>
    with WidgetsBindingObserver {
  // 저장소가 없는 테스트/프리뷰에서도 같은 앱 세션에서는 온보딩 완료 상태를 유지한다.
  late OnboardingState _onboardingState = widget.initialOnboardingState;
  late bool _loadingOnboardingState =
      !widget.initialOnboardingResolved &&
      (widget.initialOnboardingResultFuture != null ||
          widget.onboardingStore != null) &&
      !widget.initialOnboardingState.isCompleted;
  bool _startScreenDismissed = false;
  bool _pendingFacilityReportPhotoRecoveryStarted = false;
  bool _savingOnboardingResult = false;
  OnboardingResult? _pendingOnboardingResult;
  final _pendingOnboardingSaveCompleters = <Completer<void>>[];
  late OnboardingResult? _lastPersistedOnboardingResult =
      widget.initialOnboardingState.result;
  UserDataDeletionResult? _dataDeletionResult;
  Timer? _bundledFreshnessTimer;
  bool _bundledDataPackStale = false;
  bool _observingLifecycle = false;

  void _updateHomeState(VoidCallback fn) => setState(fn);

  BundledDataPackFreshness? get _currentBundledFreshness =>
      widget.bundledDataPackFreshnessListenable?.value ??
      widget.bundledDataPackFreshness;

  @override
  void initState() {
    super.initState();
    widget.bundledDataPackFreshnessListenable?.addListener(
      _handleBundledFreshnessChanged,
    );
    _syncBundledFreshness(updateState: false);
    unawaited(_clearLegacyCredentialsOnStartup());
    if (_loadingOnboardingState) {
      unawaited(_restoreOnboardingState());
    }
    _schedulePendingFacilityReportPhotoRecovery();
  }

  @override
  void didUpdateWidget(covariant _EasySubwayHome oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.bundledDataPackFreshnessListenable !=
        widget.bundledDataPackFreshnessListenable) {
      oldWidget.bundledDataPackFreshnessListenable?.removeListener(
        _handleBundledFreshnessChanged,
      );
      widget.bundledDataPackFreshnessListenable?.addListener(
        _handleBundledFreshnessChanged,
      );
    }
    if (oldWidget.bundledDataPackFreshnessListenable !=
            widget.bundledDataPackFreshnessListenable ||
        oldWidget.bundledDataPackFreshness != widget.bundledDataPackFreshness) {
      _syncBundledFreshness(updateState: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loadingOnboardingState) {
      // 스플래시와 홈 사이에 색이 튀지 않도록 흰 배경을 그대로 이어가며, 복원이
      // 빠르게 끝나는 일반적인 경우에는 스피너조차 그리지 않는다(#1785, #1915).
      return const _StartupLoadingScreen();
    }

    final dataDeletionResult = _dataDeletionResult;
    if (dataDeletionResult != null) {
      return UserDataDeletionResultScreen(
        onRestart: () {
          setState(() {
            _dataDeletionResult = null;
          });
        },
      );
    }

    if (!_onboardingState.isCompleted) {
      if (!_startScreenDismissed) {
        return StartScreen(
          onStart: () {
            setState(() {
              _startScreenDismissed = true;
            });
          },
        );
      }
      // #1936: 장황한 중간 소개 화면(OnboardingIntroScreen)을 제거했다. 시작 화면
      // 다음은 곧바로 이동 방식 프리셋 → 권한 단계로 이어진다.
      final dependencies = AppDependenciesScope.of(context);
      return OnboardingScreen(
        locationProvider: dependencies.locationProvider,
        notificationPermissionProvider:
            dependencies.notificationPermissionProvider,
        onCompleted: (result) async {
          await _completeOnboarding(result);
        },
      );
    }

    final onboardingResult = _onboardingState.result;
    final preferences =
        onboardingResult?.preferences ??
        const OnboardingViewPreferences.defaults();

    final home = OnboardingPreferenceScope(
      preferences: preferences,
      child: HomeScreen(
        initialMobilityType: onboardingResult?.mobilityType,
        viewPreferences: preferences,
        facilityReportDraftTargetStore: widget.facilityReportDraftTargetStore,
        supportAccessInfo: widget.supportAccessInfo,
        supportAccessLauncher: widget.supportAccessLauncher,
        recentRoutesFuture: widget.recentRoutesFuture,
        bundledDataPackStale: _bundledDataPackStale,
        journeyDeepLinkNotifier: widget.journeyDeepLinkNotifier,
        onUserDataDeleted: _handleUserDataDeleted,
        onMobilityProfileChanged: _saveMobilityProfile,
        onViewPreferencesChanged: _saveViewPreferences,
      ),
    );

    return home;
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _syncBundledFreshness(updateState: true);
    }
  }

  @override
  void dispose() {
    _bundledFreshnessTimer?.cancel();
    widget.bundledDataPackFreshnessListenable?.removeListener(
      _handleBundledFreshnessChanged,
    );
    if (_observingLifecycle) {
      WidgetsBinding.instance.removeObserver(this);
      _observingLifecycle = false;
    }
    super.dispose();
  }

  void _handleBundledFreshnessChanged() {
    _syncBundledFreshness(updateState: true);
  }

  void _syncBundledFreshness({required bool updateState}) {
    final freshness = _currentBundledFreshness;
    if (freshness == null) {
      _bundledFreshnessTimer?.cancel();
      _bundledFreshnessTimer = null;
      if (_observingLifecycle) {
        WidgetsBinding.instance.removeObserver(this);
        _observingLifecycle = false;
      }
      if (_bundledDataPackStale) {
        if (updateState && mounted) {
          setState(() {
            _bundledDataPackStale = false;
          });
        } else {
          _bundledDataPackStale = false;
        }
      }
      return;
    }
    if (!_observingLifecycle) {
      WidgetsBinding.instance.addObserver(this);
      _observingLifecycle = true;
    }
    final now = DateTime.now().toUtc();
    final stale = freshness.isStaleAt(now);
    if (stale != _bundledDataPackStale) {
      if (updateState && mounted) {
        setState(() {
          _bundledDataPackStale = stale;
        });
      } else {
        _bundledDataPackStale = stale;
      }
    }
    _scheduleBundledFreshnessExpiry(freshness, now);
  }

  void _scheduleBundledFreshnessExpiry(
    BundledDataPackFreshness freshness,
    DateTime now,
  ) {
    _bundledFreshnessTimer?.cancel();
    _bundledFreshnessTimer = null;
    if (_bundledDataPackStale) {
      return;
    }
    final delay = freshness.freshnessExpiresAt.toUtc().difference(now);
    if (delay <= Duration.zero) {
      _syncBundledFreshness(updateState: true);
      return;
    }
    _bundledFreshnessTimer = Timer(delay, () {
      if (!mounted || _bundledDataPackStale) {
        return;
      }
      setState(() {
        _bundledDataPackStale = true;
      });
    });
  }

  void _schedulePendingFacilityReportPhotoRecovery() {
    if (_pendingFacilityReportPhotoRecoveryStarted) {
      return;
    }
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_recoverPendingFacilityReportPhoto());
    });
  }

  Future<void> _recoverPendingFacilityReportPhoto() async {
    if (!mounted ||
        _pendingFacilityReportPhotoRecoveryStarted ||
        _loadingOnboardingState ||
        !_onboardingState.isCompleted) {
      return;
    }

    final draftTargetStore = widget.facilityReportDraftTargetStore;
    final lostPhotoRestorer = widget.facilityReportLostPhotoRestorer;
    if (draftTargetStore == null || lostPhotoRestorer == null) {
      return;
    }
    _pendingFacilityReportPhotoRecoveryStarted = true;

    FacilityReportTarget? target;
    FacilityReportPhotoAttachment? photoAttachment;
    try {
      target = await draftTargetStore.readTarget();
      if (target == null) {
        return;
      }

      photoAttachment = await lostPhotoRestorer();
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '앱 시작 시 시설 제보 사진 복구 중 예외가 발생했습니다.',
      );
      await _clearFacilityReportDraftTargetQuietly(draftTargetStore);
      return;
    }

    await _clearFacilityReportDraftTargetQuietly(draftTargetStore);

    if (!mounted || photoAttachment == null) {
      return;
    }

    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => FacilityReportScreen(
            repository: AppDependenciesScope.of(context).reportRepository,
            target: target!,
            draftTargetStore: draftTargetStore,
            initialPhotoAttachment: photoAttachment,
          ),
        ),
      ),
    );
  }

  Future<void> _clearFacilityReportDraftTargetQuietly(
    FacilityReportDraftTargetStore draftTargetStore,
  ) async {
    try {
      await draftTargetStore.clearTarget();
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '시설 제보 사진 복구 대상 정리 중 예외가 발생했습니다.',
      );
    }
  }
}
