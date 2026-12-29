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
      ['bootstrap-icons'],
      '''
Bootstrap Icons (airplane-fill)
Source: https://github.com/twbs/icons (icons/airplane-fill.svg)
License: MIT License
Copyright (c) 2019-2024 The Bootstrap Authors
Changes: embedded in the route-map SVG sources and compiled into the distributed basemap .vec files for EasySubway.

The MIT License (MIT)

Copyright (c) 2019-2024 The Bootstrap Authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
''',
    );
    yield const LicenseEntryWithLineBreaks(
      ['material-design-icons'],
      '''
Material Design Icons (directions_subway)
Source: https://github.com/google/material-design-icons (src/maps/directions_subway/materialicons/24px.svg)
License: Apache License, Version 2.0
Copyright: Google LLC
Changes: recolored with currentColor and removed empty background path for EasySubway.

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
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
