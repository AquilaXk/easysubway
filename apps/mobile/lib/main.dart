import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'app/app_bootstrap.dart';
import 'app/app_endpoints.dart';
import 'app/demo_dependencies.dart';
import 'app/easy_subway_app.dart';
import 'app/next_train_widget_timetable_composition.dart';
import 'core/crashlytics/mobile_crash_reporting.dart';
import 'core/external/kakao_map_configuration.dart';
import 'core/perf/easy_subway_perf.dart';
import 'features/ads/active_ad_banner.dart';
import 'features/ads/ad_repository.dart';
import 'features/get_off_alarm/get_off_alarm_controller.dart';
import 'features/home_widget/home_widget_link_handler.dart';
import 'features/home_widget/next_train_widget_repository.dart';
import 'features/home_widget/next_train_widget_runtime.dart'
    as next_train_widget_runtime;
import 'features/facility_report/data/image_picker_facility_report_photo_picker.dart';
import 'features/facility_report/data/secure_facility_report_draft_target_store.dart';
import 'features/facility_report/presentation/facility_report_screen.dart';
import 'features/favorites/domain/favorite_route.dart';
import 'features/favorites/favorite_facility.dart';
import 'features/stations/domain/station_repositories.dart';
import 'features/stations/presentation/station_detail_screen.dart';
import 'legacy_credential_cleanup.dart';
import 'mobile_error_reporter.dart';
import 'features/onboarding/onboarding.dart';

const defaultPushNotificationsEnabled = bool.fromEnvironment(
  'EASYSUBWAY_ENABLE_PUSH_NOTIFICATIONS',
  defaultValue: false,
);

typedef MainCrashReportingInitializer =
    Future<bool> Function({required bool isReleaseMode});
typedef MainAppBootstrapInitializer =
    Future<AppBootstrap> Function({
      required bool enablePushNotifications,
      FavoriteStationRepository? favoriteRepository,
      FavoriteFacilityRepository? favoriteFacilityRepository,
      FavoriteRouteRepository? favoriteRouteRepository,
      SearchHistoryRepository? searchHistoryRepository,
    });
typedef MainNextTrainWidgetStartup =
    Future<void> Function({
      required Future<List<int>> Function() installedWidgetIds,
      required Future<void> Function() registerRefresh,
      required Future<void> Function() cancelRefresh,
      required Future<void> Function(List<int> widgetIds) refresh,
      required void Function(Object error, StackTrace stackTrace) reportError,
    });
typedef MainNextTrainWidgetCallbackInstaller =
    void Function({required Future<bool> Function() runWidgetRefresh});
typedef MainNextTrainWidgetConfigurator =
    Future<void> Function({
      required next_train_widget_runtime.CreateNextTrainWidgetTimetableRepository
      createTimetableRepository,
      required Future<void> Function() initializeAndRegisterRefresh,
    });
typedef MainNextTrainWidgetHeadlessRunner =
    Future<bool> Function({
      required next_train_widget_runtime.CreateNextTrainWidgetTimetableRepository
      createTimetableRepository,
    });

@visibleForTesting
MainCrashReportingInitializer debugMainCrashReportingInitializer =
    initializeMobileCrashReporting;
@visibleForTesting
MainAppBootstrapInitializer debugMainAppBootstrapInitializer =
    AppBootstrap.initialize;
@visibleForTesting
Future<void> Function() debugMainWorkManagerInitializer =
    initializeMainWorkManagerDispatcher;
@visibleForTesting
Future<void> Function(GetOffAlarmController?) debugMainAlarmRestorer =
    restoreGetOffAlarmState;
@visibleForTesting
MainNextTrainWidgetStartup debugMainNextTrainWidgetStartup =
    next_train_widget_runtime.runNextTrainWidgetStartup;
@visibleForTesting
MainNextTrainWidgetCallbackInstaller debugMainNextTrainWidgetCallbackInstaller =
    next_train_widget_runtime.nextTrainWidgetCallbackDispatcher;
@visibleForTesting
Future<bool> Function() debugMainHeadlessWidgetRefresh =
    runMainHeadlessNextTrainWidgetRefresh;
@visibleForTesting
MainNextTrainWidgetConfigurator debugMainNextTrainWidgetConfigurator =
    next_train_widget_runtime.configureMain;
@visibleForTesting
MainNextTrainWidgetHeadlessRunner debugMainNextTrainWidgetHeadlessRunner =
    next_train_widget_runtime.runHeadlessNextTrainWidgetRefresh;
@visibleForTesting
Stream<Uri?> Function() debugMainHomeWidgetClicks =
    next_train_widget_runtime.homeWidgetClicks;
@visibleForTesting
OnboardingResultStore Function() debugMainOnboardingStoreFactory = () =>
    const SecureOnboardingResultStore();
@visibleForTesting
void Function(Widget) debugMainRunApp = runApp;

WidgetBuilder? _stationDetailBottomAdBuilder(AdRepository? repository) {
  if (repository == null) return null;
  return (_) => ActiveAdBanner(
    key: const Key('stationDetailBottomAdBanner'),
    repository: repository,
    placement: AdPlacement.stationDetailBottom,
  );
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  easySubwayStartupTracker.startSession();
  validateKakaoMapConfiguration(
    nativeAppKey: kakaoMapNativeAppKey,
    isReleaseMode: kReleaseMode,
  );
  installMobileErrorHandlers();
  // Crashlytics(Firebase.initializeApp)는 첫 정보 표시에 불필요하다.
  // 에러 핸들러는 이미 NoopCrashlyticsGateway로 안전 등록됐으므로 runApp()을
  // 직렬 차단하지 않고 즉시 병렬 초기화한다.
  unawaited(
    runStartupCrashReportingInitializer(
      initializer: debugMainCrashReportingInitializer,
      isReleaseMode: kReleaseMode,
      reportError: (error, stackTrace, context) =>
          reportMobileError(error, stackTrace, context: context),
    ),
  );
  registerBundledAssetLicenses();
  validateReleaseBuildFlags(
    isReleaseMode: kReleaseMode,
    demoHomeDataEnabled: defaultDemoHomeDataEnabled,
  );
  // 온보딩 저장소(Keystore) 읽기는 AppBootstrap과 독립이므로 병렬 선행 시작해
  // runApp() 이후 첫 프레임 _StartupLoadingScreen 대기를 줄이거나 제거한다.
  final onboardingStore = debugMainOnboardingStoreFactory();
  var preloadedOnboardingDone = false;
  OnboardingResult? preloadedOnboardingResult;
  final preloadedOnboardingFuture =
      _preloadOnboardingResultSafely(onboardingStore).then((result) {
        preloadedOnboardingResult = result;
        preloadedOnboardingDone = true;
        return result;
      });
  final bootstrap = await easySubwayStartupTracker.measureAsync(
    'bootstrap',
    () => debugMainAppBootstrapInitializer(
      enablePushNotifications: defaultPushNotificationsEnabled,
      favoriteRepository: defaultDemoHomeDataEnabled
          ? const DemoFavoriteStationRepository()
          : null,
      favoriteFacilityRepository: defaultDemoHomeDataEnabled
          ? const DemoFavoriteFacilityRepository()
          : null,
      favoriteRouteRepository: defaultDemoHomeDataEnabled
          ? const DemoFavoriteRouteRepository()
          : null,
      searchHistoryRepository: defaultDemoHomeDataEnabled
          ? DemoSearchHistoryRepository()
          : null,
    ),
  );
  final nextTrainWidgetRepository = NextTrainWidgetRepository(
    catalogDatabase: bootstrap.catalogDatabaseHandle == null
        ? bootstrap.catalogDatabase
        : null,
    catalogDatabaseHandle: bootstrap.catalogDatabaseHandle,
    userDatabase: bootstrap.userDatabase,
    timetableRepository: bootstrap.dependencies.stationTimetableRepository,
  );
  void reportNextTrainWidgetStartupError(Object error, StackTrace stackTrace) {
    reportMobileError(error, stackTrace, context: '홈 위젯 초기화 중 예외가 발생했습니다.');
  }

  final photoPicker = ImagePickerFacilityReportPhotoPicker();
  final navigatorKey = GlobalKey<NavigatorState>();
  final journeyDeepLinkNotifier = ValueNotifier<JourneyDeepLinkRequest?>(null);
  final draftTargetStore = const SecureFacilityReportDraftTargetStore();
  final initialOnboardingState =
      preloadedOnboardingDone && preloadedOnboardingResult != null
      ? OnboardingState.completed(result: preloadedOnboardingResult)
      : const OnboardingState.initial();
  easySubwayStartupTracker.recordMark('run_app');
  WidgetsBinding.instance.addPostFrameCallback((_) {
    easySubwayStartupTracker.recordFirstFrameOnce();
  });
  debugMainRunApp(
    AppBootstrapLifecycle(
      close: () async {
        journeyDeepLinkNotifier.dispose();
        await bootstrap.close();
      },
      resumeDataPackUpdate: () async {
        await bootstrap.resumeDataPackUpdate();
        await next_train_widget_runtime.runNextTrainWidgetOperationSafely(
          operation: () => next_train_widget_runtime.refreshNextTrainWidgets(
            nextTrainWidgetRepository,
          ),
          reportError: (error, stackTrace) => reportMobileError(
            error,
            stackTrace,
            context: '홈 위젯 갱신 중 예외가 발생했습니다.',
          ),
        );
      },
      resumeGetOffAlarmState: () => reconcileGetOffAlarmState(
        bootstrap.dependencies.getOffAlarmController,
      ),
      child: HomeWidgetLinkHandler(
        clicks: debugMainHomeWidgetClicks(),
        navigatorKey: navigatorKey,
        onJourneyDeepLink: (request) {
          journeyDeepLinkNotifier.value = request;
        },
        stationDetailBuilder: (stationId) => StationDetailScreen(
          repository: bootstrap.dependencies.repository,
          reportRepository: bootstrap.dependencies.reportRepository,
          favoriteRepository: bootstrap.dependencies.favoriteRepository,
          bottomAdBuilder: _stationDetailBottomAdBuilder(
            bootstrap.dependencies.adRepository,
          ),
          realtimeRepository: bootstrap.dependencies.realtimeRepository,
          networkMapRepository: bootstrap.dependencies.networkMapRepository,
          timetableRepository:
              bootstrap.dependencies.stationTimetableRepository,
          stationId: stationId,
          facilityReportDraftTargetStore: draftTargetStore,
          onOpenFacilityReport: (target) {
            return navigatorKey.currentState!.push(
              MaterialPageRoute<void>(
                builder: (_) => FacilityReportScreen(
                  repository: bootstrap.dependencies.reportRepository,
                  draftTargetStore: draftTargetStore,
                  target: target,
                ),
              ),
            );
          },
        ),
        child: EasySubwayApp(
          navigatorKey: navigatorKey,
          journeyDeepLinkNotifier: journeyDeepLinkNotifier,
          dependencies: bootstrap.dependencies,
          onboardingStore: onboardingStore,
          initialOnboardingState: initialOnboardingState,
          initialOnboardingResolved: preloadedOnboardingDone,
          initialOnboardingResultFuture: preloadedOnboardingDone
              ? null
              : preloadedOnboardingFuture,
          facilityReportDraftTargetStore: draftTargetStore,
          facilityReportLostPhotoRestorer: photoPicker.retrieveLostPhoto,
          legacyCredentialCleaner: const SecureLegacyCredentialCleaner(),
          dataPackUpdateStateRepository: createDataPackUpdateStateRepository(
            userDatabase: bootstrap.userDatabase,
            endpoints: AppEndpoints.fromEnvironment(),
          ),
          onDataPackMeteredConsent: bootstrap.acceptMeteredDataPackUpdate,
          dataPackUpdate: bootstrap.dataPackUpdate,
          bundledDataPackFreshness: bootstrap.bundledDataPackFreshness,
          bundledDataPackFreshnessListenable:
              bootstrap.bundledDataPackFreshnessListenable,
          isUsingBundledDataPack: bootstrap.isUsingBundledDataPack,
          localePreferenceStore: bootstrap.localePreferenceStore,
          initialLocaleMode: bootstrap.initialLocaleMode,
        ),
      ),
    ),
  );
  // runApp() 이후에 백그라운드 작업 관리자·하차 알림 복원·홈 위젯 초기화를 비동기 실행해
  // 콜드 스타트 첫 프레임 페인트를 막지 않는다. process-wide WorkManager dispatcher를
  // 정확히 1회 먼저 초기화한 뒤 하차 알림 복원과 위젯 startup이 등록만 수행하도록 순서를 지킨다.
  unawaited(
    easySubwayStartupTracker.measureAsync(
      'post_startup_background',
      () => runPostStartupBackgroundTasks(
        initializeWorkManager: debugMainWorkManagerInitializer,
        restoreAlarmState: () => debugMainAlarmRestorer(
          bootstrap.dependencies.getOffAlarmController,
        ),
        runWidgetStartup: () =>
            next_train_widget_runtime.runNextTrainWidgetOperationSafely(
              operation: () => debugMainNextTrainWidgetStartup(
                installedWidgetIds:
                    next_train_widget_runtime.installedNextTrainWidgetIds,
                registerRefresh:
                    next_train_widget_runtime.registerNextTrainWidgetRefresh,
                cancelRefresh:
                    next_train_widget_runtime.cancelNextTrainWidgetRefresh,
                refresh: (widgetIds) =>
                    next_train_widget_runtime.refreshNextTrainWidgets(
                      nextTrainWidgetRepository,
                      widgetIds: widgetIds,
                    ),
                reportError: reportNextTrainWidgetStartupError,
              ),
              reportError: reportNextTrainWidgetStartupError,
            ),
        reportError: (error, stackTrace, context) =>
            reportMobileError(error, stackTrace, context: context),
      ),
    ),
  );
}

@visibleForTesting
Future<bool> runStartupCrashReportingInitializer({
  required MainCrashReportingInitializer initializer,
  required bool isReleaseMode,
  required void Function(Object error, StackTrace stackTrace, String context)
  reportError,
}) async {
  try {
    return await easySubwayStartupTracker.measureAsync(
      'crash_reporting',
      () => initializer(isReleaseMode: isReleaseMode),
    );
  } catch (error, stackTrace) {
    reportError(error, stackTrace, '크래시 리포팅 초기화 중 예외가 발생했습니다.');
    return false;
  }
}

Future<OnboardingResult?> _preloadOnboardingResultSafely(
  OnboardingResultStore store,
) async {
  try {
    return await easySubwayStartupTracker.measureAsync(
      'onboarding_restore',
      store.readResult,
    );
  } catch (error, stackTrace) {
    reportMobileError(error, stackTrace, context: '온보딩 설정을 불러오는 중 예외가 발생했습니다.');
    return null;
  }
}

@visibleForTesting
Future<void> runPostStartupBackgroundTasks({
  required Future<void> Function() initializeWorkManager,
  required Future<void> Function() restoreAlarmState,
  required Future<void> Function() runWidgetStartup,
  required void Function(Object error, StackTrace stackTrace, String context)
  reportError,
}) async {
  try {
    await initializeWorkManager();
  } catch (error, stackTrace) {
    reportError(error, stackTrace, '백그라운드 작업 관리자 초기화 중 예외가 발생했습니다.');
  }
  await Future.wait<void>(<Future<void>>[
    restoreAlarmState().catchError((Object error, StackTrace stackTrace) {
      reportError(error, stackTrace, '하차 알림 시작 상태 복원 중 예외가 발생했습니다.');
    }),
    runWidgetStartup().catchError((Object error, StackTrace stackTrace) {
      reportError(error, stackTrace, '홈 위젯 초기화 중 예외가 발생했습니다.');
    }),
  ]);
}

@visibleForTesting
void registerBundledAssetLicenses() {
  LicenseRegistry.addLicense(() async* {
    yield const LicenseEntryWithLineBreaks(
      ['empty-recent-search-warning-illustration'],
      '''
Empty recent-search warning illustration
Source: https://www.svgrepo.com/svg/501793/warning
Upstream: https://github.com/instructure/instructure-ui (@instructure/ui-icons)
License: MIT License
Copyright (c) 2015 Instructure, Inc.
License URL: https://www.svgrepo.com/page/licensing/#MIT
Changes: converted from SVG to PNG and colorized for EasySubway.

MIT License

Copyright (c) 2015 Instructure, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
''',
    );
    yield const LicenseEntryWithLineBreaks(
      ['flatbush'],
      '''
ISC License

Copyright (c) 2022, Vladimir Agafonkin
Source: https://github.com/mourner/flatbush (v4.4.0)

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
''',
    );
    yield const LicenseEntryWithLineBreaks(
      ['tabler-icons'],
      '''
MIT License

Copyright (c) 2020-2026 Paweł Kuna
Source: https://github.com/tabler/tabler-icons (v3.53.0)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
''',
    );
  });
}

@pragma('vm:entry-point')
Future<void> configureMain() => debugMainNextTrainWidgetConfigurator(
  createTimetableRepository: createNextTrainWidgetTimetableRepository,
  initializeAndRegisterRefresh: initializeAndRegisterNextTrainWidgetRefresh,
);

@pragma('vm:entry-point')
void nextTrainWidgetCallbackDispatcher() {
  debugMainNextTrainWidgetCallbackInstaller(
    runWidgetRefresh: debugMainHeadlessWidgetRefresh,
  );
}

Future<bool> runMainHeadlessNextTrainWidgetRefresh() {
  return debugMainNextTrainWidgetHeadlessRunner(
    createTimetableRepository: createNextTrainWidgetTimetableRepository,
  );
}

Future<void> initializeMainWorkManagerDispatcher() {
  return next_train_widget_runtime.initializeWorkManagerDispatcher(
    callbackDispatcher: nextTrainWidgetCallbackDispatcher,
  );
}

Future<void> initializeAndRegisterNextTrainWidgetRefresh() {
  return next_train_widget_runtime.initializeAndRegisterNextTrainWidgetRefresh(
    callbackDispatcher: nextTrainWidgetCallbackDispatcher,
  );
}

@visibleForTesting
Future<void> restoreGetOffAlarmState(GetOffAlarmController? controller) async {
  try {
    await controller?.restore();
  } catch (error, stackTrace) {
    reportMobileError(
      error,
      stackTrace,
      context: '하차 알림 시작 상태 복원 중 예외가 발생했습니다.',
    );
  }
}

@visibleForTesting
Future<void> reconcileGetOffAlarmState(
  GetOffAlarmController? controller,
) async {
  try {
    await controller?.reconcile();
  } catch (error, stackTrace) {
    reportMobileError(
      error,
      stackTrace,
      context: '하차 알림 foreground 상태 재조정 중 예외가 발생했습니다.',
    );
  }
}

void validateReleaseBuildFlags({
  required bool isReleaseMode,
  required bool demoHomeDataEnabled,
}) {
  if (isReleaseMode && demoHomeDataEnabled) {
    throw StateError('EASYSUBWAY_DEMO_HOME_DATA is not allowed in release.');
  }
}
