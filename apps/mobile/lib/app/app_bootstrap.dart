import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../features/favorites/favorite_facility.dart';
import '../features/favorites/domain/favorite_route.dart';
import '../mobile_error_reporter.dart';
import '../features/notifications/notification_settings.dart';
import '../features/stations/domain/station_repositories.dart';
import '../core/datapack/data_pack_client.dart';
import '../core/datapack/bundled_data_pack_freshness.dart';
import '../core/datapack/data_pack_installer.dart';
import '../core/datapack/data_pack_update_state.dart';
import '../core/datapack/data_pack_updater.dart';
import '../core/datapack/emergency_override_repository.dart';
import '../core/datapack/network_condition_source.dart';
import '../features/facility_report/domain/facility_report_repository.dart';
import '../features/account/user_data_deletion.dart';
import '../core/database/catalog/catalog_database.dart';
import '../core/database/catalog/catalog_database_handle.dart';
import '../core/database/catalog/catalog_database_opener.dart';
import '../core/database/user/user_database.dart';
import '../core/database/user/user_database_opener.dart';
import 'app_endpoints.dart';
import 'app_dependencies.dart';
import '../core/l10n/app_locale_preference.dart';
import '../core/l10n/drift_app_locale_preference_store.dart';
import '../core/perf/easy_subway_perf.dart';

typedef DataPackUpdateRunner =
    Future<void> Function({
      required Directory supportDirectory,
      required UserDatabase userDatabase,
      required UpdateTrigger trigger,
    });

class AppBootstrap {
  const AppBootstrap({
    required this.dependencies,
    CatalogDatabase? catalogDatabase,
    this.catalogDatabaseHandle,
    required this.userDatabase,
    required this.dataPackUpdate,
    required this.resumeDataPackUpdate,
    required this.acceptMeteredDataPackUpdate,
    required this.bundledDataPackFreshness,
    this.bundledDataPackFreshnessListenable,
    this.isUsingBundledDataPack = false,
    this.closeDataPackUpdater,
    this.localePreferenceStore,
    this.initialLocaleMode = AppLocaleMode.system,
  }) : assert(catalogDatabase != null || catalogDatabaseHandle != null),
       _catalogDatabase = catalogDatabase;

  final AppDependencies dependencies;
  final CatalogDatabase? _catalogDatabase;
  final CatalogDatabaseHandle? catalogDatabaseHandle;
  CatalogDatabase get catalogDatabase =>
      catalogDatabaseHandle?.database ?? _catalogDatabase!;
  final UserDatabase userDatabase;
  final Future<void> dataPackUpdate;
  final Future<void> Function() resumeDataPackUpdate;
  final Future<void> Function() acceptMeteredDataPackUpdate;
  final BundledDataPackFreshness? bundledDataPackFreshness;
  final ValueListenable<BundledDataPackFreshness?>?
  bundledDataPackFreshnessListenable;
  final bool isUsingBundledDataPack;
  final Future<void> Function()? closeDataPackUpdater;
  final AppLocalePreferenceStore? localePreferenceStore;
  final AppLocaleMode initialLocaleMode;

  static Future<AppBootstrap> initialize({
    Directory? databaseDirectory,
    AssetBundle? assetBundle,
    StationSearchRepository? repository,
    FacilityReportRepository? reportRepository,
    FavoriteStationRepository? favoriteRepository,
    FavoriteFacilityRepository? favoriteFacilityRepository,
    FavoriteRouteRepository? favoriteRouteRepository,
    SearchHistoryRepository? searchHistoryRepository,
    NotificationSettingsRepository? notificationRepository,
    NotificationPermissionProvider? notificationPermissionProvider,
    CurrentLocationProvider? locationProvider,
    UserDataDeletionRepository? userDataDeletionRepository,
    DataPackUpdateRunner? dataPackUpdateRunner,
    AppEndpoints? endpoints,
    DateTime Function()? now,
    required bool enablePushNotifications,
  }) async {
    final supportDirectory =
        databaseDirectory ??
        await easySubwayStartupTracker.measureAsync<Directory>(
          'bootstrap.support_dir',
          getApplicationSupportDirectory,
        );
    final userDatabaseDirectory = Directory(
      p.join(supportDirectory.path, 'user'),
    );
    final userDatabase = await easySubwayStartupTracker.measureAsync(
      'bootstrap.user_db',
      () => UserDatabaseOpener(databaseDirectory: userDatabaseDirectory).open(),
    );
    final emergencyOverrideRepository = EmergencyOverrideRepository(
      userDatabase: userDatabase,
    );
    final localePreferenceStore = DriftAppLocalePreferenceStore(
      userDatabase: userDatabase,
    );
    // user.db의 언어 설정 읽기는 catalog DB 열기와 독립이므로 병렬 시작한다.
    final initialLocaleModeFuture = _readInitialLocaleModeSafely(
      localePreferenceStore,
    );

    Future<void>? dataPackUpdate;
    DataPackUpdater? ownedUpdater;
    ValueNotifier<BundledDataPackFreshness?>? bundledDataPackFreshnessNotifier;
    var freshnessNotifierDisposed = false;
    void disposeFreshnessNotifierOnce() {
      if (freshnessNotifierDisposed) {
        return;
      }
      freshnessNotifierDisposed = true;
      bundledDataPackFreshnessNotifier?.dispose();
    }

    try {
      final catalogDatabaseOpener = CatalogDatabaseOpener(
        databaseDirectory: supportDirectory,
        assetBundle: assetBundle ?? rootBundle,
        emergencyOverrideRepository: emergencyOverrideRepository,
        now: now,
      );
      final catalogDatabase = await easySubwayStartupTracker.measureAsync(
        'bootstrap.catalog_db',
        catalogDatabaseOpener.open,
      );
      final catalogDatabaseHandle = CatalogDatabaseHandle(
        catalogDatabase,
        generation: catalogDatabaseOpener.openedGeneration ?? 0,
        artifactIdentity: catalogDatabaseOpener.openedArtifactIdentity,
      );
      final bundledDataPackFreshness = await easySubwayStartupTracker
          .measureAsync(
            'bootstrap.freshness',
            () async => catalogDatabaseOpener.openedBundledDataPack
                ? catalogDatabaseOpener.openedBundledDataPackFreshness ??
                      await BundledDataPackFreshness.read(supportDirectory)
                : await _installedDataPackFreshness(
                    userDatabase,
                    endpoints: endpoints,
                    now: now,
                  ),
          );
      bundledDataPackFreshnessNotifier =
          ValueNotifier<BundledDataPackFreshness?>(bundledDataPackFreshness);
      final dependencies = AppDependencies.resolve(
        repository: repository,
        reportRepository: reportRepository,
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: favoriteFacilityRepository,
        favoriteRouteRepository: favoriteRouteRepository,
        searchHistoryRepository: searchHistoryRepository,
        notificationRepository: notificationRepository,
        notificationPermissionProvider: notificationPermissionProvider,
        locationProvider: locationProvider,
        userDataDeletionRepository: userDataDeletionRepository,
        catalogDatabaseHandle: catalogDatabaseHandle,
        userDatabase: userDatabase,
        userDatabaseDirectory: userDatabaseDirectory,
        enablePushNotifications: enablePushNotifications,
      );
      final runner =
          dataPackUpdateRunner ??
          (({
            required Directory supportDirectory,
            required UserDatabase userDatabase,
            required UpdateTrigger trigger,
          }) async {
            final updater = ownedUpdater ??= _createDefaultDataPackUpdater(
              supportDirectory: supportDirectory,
              userDatabase: userDatabase,
              endpoints: endpoints,
              bundledPackExpiresAt: catalogDatabaseOpener.openedBundledDataPack
                  ? bundledDataPackFreshness?.freshnessExpiresAt
                  : null,
              bundledReleaseSequence:
                  catalogDatabaseOpener.openedBundledDataPack
                  ? catalogDatabaseOpener
                        .openedBundledDataPackIndex
                        ?.bundledReleaseSequence
                  : null,
              bundledManifestSha256: catalogDatabaseOpener.openedBundledDataPack
                  ? catalogDatabaseOpener
                        .openedBundledDataPackIndex
                        ?.bundledManifestSha256
                  : null,
              onCurrentPointerActivated: (pointer) =>
                  hotSwapCatalogDatabaseHandle(
                    handle: catalogDatabaseHandle,
                    supportDirectory: supportDirectory,
                    assetBundle: assetBundle ?? rootBundle,
                    emergencyOverrideRepository: emergencyOverrideRepository,
                    pointer: pointer,
                    now: now,
                  ),
              now: now,
            );
            if (updater == null) {
              return;
            }
            final results = await updater.checkForUpdates(trigger: trigger);
            if (results.any(
              (result) => result.status == DataPackInstallStatus.installed,
            )) {
              final refreshed = await _installedDataPackFreshness(
                userDatabase,
                endpoints: endpoints,
                now: now,
              );
              if (refreshed != null && !freshnessNotifierDisposed) {
                bundledDataPackFreshnessNotifier?.value = refreshed;
              }
            }
          });

      final pendingDataPackUpdates = <Future<void>>{};
      Future<void> trackDataPackUpdate(UpdateTrigger trigger) {
        late final Future<void> tracked;
        tracked = _runDataPackUpdateSafely(
          supportDirectory: supportDirectory,
          userDatabase: userDatabase,
          runner: runner,
          trigger: trigger,
        ).whenComplete(() => pendingDataPackUpdates.remove(tracked));
        pendingDataPackUpdates.add(tracked);
        return tracked;
      }

      // 설치 pointer가 갱신되면 onCurrentPointerActivated를 통해 CatalogDatabaseHandle을
      // 원자 교체해 재시작 없이 새 데이터팩을 즉시 활성화한다.
      dataPackUpdate = trackDataPackUpdate(UpdateTrigger.appStart);

      final initialLocaleMode = await initialLocaleModeFuture;

      return AppBootstrap(
        dependencies: dependencies,
        catalogDatabaseHandle: catalogDatabaseHandle,
        userDatabase: userDatabase,
        dataPackUpdate: dataPackUpdate,
        resumeDataPackUpdate: () =>
            trackDataPackUpdate(UpdateTrigger.foregroundResume),
        acceptMeteredDataPackUpdate: () =>
            trackDataPackUpdate(UpdateTrigger.userConsent),
        bundledDataPackFreshness: bundledDataPackFreshness,
        bundledDataPackFreshnessListenable: bundledDataPackFreshnessNotifier,
        isUsingBundledDataPack: catalogDatabaseOpener.openedBundledDataPack,
        localePreferenceStore: localePreferenceStore,
        initialLocaleMode: initialLocaleMode,
        closeDataPackUpdater: () async {
          while (pendingDataPackUpdates.isNotEmpty) {
            await Future.wait(pendingDataPackUpdates.toList(growable: false));
          }
          ownedUpdater?.close();
          disposeFreshnessNotifierOnce();
        },
      );
    } catch (error, stackTrace) {
      await initialLocaleModeFuture;
      await dataPackUpdate;
      disposeFreshnessNotifierOnce();
      await userDatabase.close();
      Error.throwWithStackTrace(error, stackTrace);
    }
  }

  static Future<AppLocaleMode> _readInitialLocaleModeSafely(
    AppLocalePreferenceStore store,
  ) async {
    try {
      return await easySubwayStartupTracker.measureAsync(
        'bootstrap.locale',
        store.readMode,
      );
    } catch (error, stackTrace) {
      reportMobileError(
        error,
        stackTrace,
        context: '저장된 앱 언어 설정을 읽지 못해 시스템 언어 따르기로 시작합니다.',
      );
      return AppLocaleMode.system;
    }
  }

  Future<void> close() async {
    Object? firstError;
    StackTrace? firstStackTrace;

    Future<void> closeResource(Future<void> Function() close) async {
      try {
        await close();
      } catch (error, stackTrace) {
        firstError ??= error;
        firstStackTrace ??= stackTrace;
      }
    }

    await closeResource(() => dataPackUpdate);
    final closeUpdater = closeDataPackUpdater;
    if (closeUpdater != null) {
      await closeResource(closeUpdater);
    }
    await closeResource(() async => dependencies.close());
    await closeResource(
      () => catalogDatabaseHandle?.close() ?? catalogDatabase.close(),
    );
    await closeResource(userDatabase.close);
    if (firstError != null) {
      Error.throwWithStackTrace(firstError!, firstStackTrace!);
    }
  }
}

/// 데이터팩 수락 상태 저장소는 이 한 곳에서만 만든다 (이슈 #2531).
///
/// 수락 순번 하한은 생성자 optional 인자라, 생성 지점이 흩어지면 어느 한 곳이 조용히
/// 하한 없이 만들어져도 컴파일도 테스트도 그대로 통과한다. 조립을 여기로 모아
/// `AppEndpoints`가 판정한 하한을 항상 주입하고, 이 배선은
/// `data_pack_manifest_acceptance_policy_test.dart`가 실행으로 확인한다.
DataPackUpdateStateRepository createDataPackUpdateStateRepository({
  required UserDatabase userDatabase,
  required AppEndpoints endpoints,
  DateTime Function()? now,
}) {
  return DataPackUpdateStateRepository(
    userDatabase: userDatabase,
    minimumReleaseSequence: endpoints.dataPackMinimumReleaseSequence,
    now: now,
  );
}

Future<BundledDataPackFreshness?> _installedDataPackFreshness(
  UserDatabase userDatabase, {
  AppEndpoints? endpoints,
  DateTime Function()? now,
}) async {
  final cache = await createDataPackUpdateStateRepository(
    userDatabase: userDatabase,
    endpoints: endpoints ?? AppEndpoints.fromEnvironment(),
    now: now,
  ).readManifestCache();
  final expiresAt = cache?.expiresAt;
  if (expiresAt == null) {
    return null;
  }
  return BundledDataPackFreshness.fromExpiry(
    freshnessExpiresAt: expiresAt,
    staleReasonCode: 'PACK_PUBLISH_FRESHNESS_EXPIRED',
    evaluationAt: now?.call(),
  );
}

Future<void> _runDataPackUpdateSafely({
  required Directory supportDirectory,
  required UserDatabase userDatabase,
  required DataPackUpdateRunner runner,
  required UpdateTrigger trigger,
}) async {
  try {
    await runner(
      supportDirectory: supportDirectory,
      userDatabase: userDatabase,
      trigger: trigger,
    );
  } catch (error, stackTrace) {
    reportMobileError(
      error,
      stackTrace,
      context: '이동 정보 업데이트 확인 중 예외가 발생했습니다.',
    );
  }
}

/// 공개키 미주입·형식 오류 신호는 세션당 한 번만 올린다. 업데이트 확인은 앱 시작과
/// foreground 복귀마다 도는데, 원인이 빌드 구성이라 반복 보고는 같은 사실만 늘린다.
bool _reportedBlockedDataPackUpdate = false;

DataPackUpdater? _createDefaultDataPackUpdater({
  required Directory supportDirectory,
  required UserDatabase userDatabase,
  AppEndpoints? endpoints,
  DateTime? bundledPackExpiresAt,
  int? bundledReleaseSequence,
  String? bundledManifestSha256,
  Future<void> Function(InstalledDataPackPointer pointer)?
  onCurrentPointerActivated,
  DateTime Function()? now,
}) {
  final resolvedEndpoints = endpoints ?? AppEndpoints.fromEnvironment();
  // production 빌드에 서명 공개키가 없으면 봉투 서명이 자기해시 대조로 강등돼 발신자
  // 인증이 사라진다(#2532). base URL만 보고 진행하지 않고 여기서 닫는다.
  final decision = resolvedEndpoints.dataPackUpdateStartDecision;
  if (decision != DataPackUpdateStartDecision.start) {
    final message = decision.blockedDiagnosticMessage;
    if (message != null && !_reportedBlockedDataPackUpdate) {
      _reportedBlockedDataPackUpdate = true;
      reportMobileError(
        StateError(message),
        StackTrace.current,
        context: '이동 정보 업데이트를 시작하지 않았습니다.',
      );
    }
    return null;
  }
  final manifestUri = resolvedEndpoints.dataPackManifestUri;
  if (manifestUri == null) {
    return null;
  }
  final stateRepository = createDataPackUpdateStateRepository(
    userDatabase: userDatabase,
    endpoints: resolvedEndpoints,
    now: now,
  );
  final catalogDirectory = Directory(p.join(supportDirectory.path, 'catalog'));
  return DataPackUpdater(
    client: DataPackClient(
      manifestUri: manifestUri,
      stateRepository: stateRepository,
      productionSigningPublicKeys:
          resolvedEndpoints.productionDataPackSigningPublicKeys,
      expectedManifestChannel: resolvedEndpoints.expectedDataPackChannel,
      isReleaseMode: resolvedEndpoints.isReleaseMode,
      now: now,
    ),
    installer: DataPackInstaller(
      catalogDirectory: catalogDirectory,
      userDatabase: userDatabase,
      now: now,
    ),
    emergencyOverrideRepository: EmergencyOverrideRepository(
      userDatabase: userDatabase,
    ),
    bundledPackExpiresAt: bundledPackExpiresAt,
    bundledReleaseSequence: bundledReleaseSequence,
    bundledManifestSha256: bundledManifestSha256,
    networkConditionSource: ConnectivityNetworkConditionSource(),
    onCurrentPointerActivated: onCurrentPointerActivated,
    isReleaseMode: resolvedEndpoints.isReleaseMode,
    now: now,
  );
}

/// Re-opens the newly activated catalog pack and atomically swaps it into
/// [handle] so live queries and caches reflect the update without app restart.
Future<void> hotSwapCatalogDatabaseHandle({
  required CatalogDatabaseHandle handle,
  required Directory supportDirectory,
  required AssetBundle assetBundle,
  required EmergencyOverrideRepository emergencyOverrideRepository,
  required InstalledDataPackPointer pointer,
  DateTime Function()? now,
}) async {
  if (handle.isClosed) {
    return;
  }
  final opener = CatalogDatabaseOpener(
    databaseDirectory: supportDirectory,
    assetBundle: assetBundle,
    emergencyOverrideRepository: emergencyOverrideRepository,
    now: now,
  );
  final reopened = await opener.open();
  final requestedGeneration = pointer.generation ?? opener.openedGeneration;
  final nextGeneration =
      requestedGeneration != null && requestedGeneration > handle.generation
      ? requestedGeneration
      : handle.generation + 1;
  await handle.swap(
    reopened,
    generation: nextGeneration,
    artifactIdentity: opener.openedArtifactIdentity,
  );
}

class AppBootstrapLifecycle extends StatefulWidget {
  const AppBootstrapLifecycle({
    required this.close,
    required this.child,
    this.resumeDataPackUpdate,
    this.resumeGetOffAlarmState,
    super.key,
  });

  final Future<void> Function() close;
  final Future<void> Function()? resumeDataPackUpdate;
  final Future<void> Function()? resumeGetOffAlarmState;
  final Widget child;

  @override
  State<AppBootstrapLifecycle> createState() => _AppBootstrapLifecycleState();
}

class _AppBootstrapLifecycleState extends State<AppBootstrapLifecycle>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      final resumeDataPackUpdate = widget.resumeDataPackUpdate;
      if (resumeDataPackUpdate != null) {
        unawaited(resumeDataPackUpdate());
      }
      final resumeGetOffAlarmState = widget.resumeGetOffAlarmState;
      if (resumeGetOffAlarmState != null) {
        unawaited(resumeGetOffAlarmState());
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(widget.close());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return widget.child;
  }
}
