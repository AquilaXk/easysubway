import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/app/easy_subway_app.dart';
import 'package:easysubway_mobile/app/network_map_screen.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database_opener.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/core/perf/easy_subway_perf.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/network_map/data/drift_network_map_viewport_repository.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:easysubway_mobile/features/route_draft/application/route_draft_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/main.dart' as app;
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart' as sqlite;

class _InMemoryOnboardingStore implements OnboardingResultStore {
  _InMemoryOnboardingStore({this.initialResult});

  OnboardingResult? initialResult;
  int readCount = 0;

  @override
  Future<OnboardingResult?> readResult() async {
    readCount++;
    return initialResult;
  }

  @override
  Future<void> saveResult(OnboardingResult result) async {
    initialResult = result;
  }

  @override
  Future<void> clearResult() async {
    initialResult = null;
  }
}

class _StubLocationProvider implements CurrentLocationProvider {
  @override
  Future<CurrentLocation> currentLocation() async {
    return const CurrentLocation(latitude: 37.5665, longitude: 126.9780);
  }

  @override
  Future<bool> needsLocationPermissionRequest() async => true;

  @override
  Future<bool> openLocationSettings() async => false;
}

class _BlockingSaveViewportRepository implements NetworkMapViewportRepository {
  _BlockingSaveViewportRepository({required this.saveGate});

  final Completer<void> saveGate;
  int saveCalls = 0;

  @override
  Future<String?> loadSelectedRegion() async => null;

  @override
  Future<Rect?> loadViewport(String region) async => null;

  @override
  Future<void> saveSelectedRegion(String region) async {
    saveCalls++;
    await saveGate.future;
  }

  @override
  Future<void> saveViewport({
    required String region,
    required Rect viewport,
  }) async {}
}

class _MinimalNetworkMapRepository implements NetworkMapRepository {
  @override
  Future<NetworkMapData> getNetworkMap({String? region, String? lineId}) async {
    return const NetworkMapData(
      regions: [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [
        NetworkMapLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          region: '수도권',
        ),
      ],
      stations: [
        NetworkMapStation(
          id: 'station-gangnam',
          nameKo: '강남',
          nameEn: 'Gangnam',
          region: '수도권',
          lineId: 'seoul-2',
          stationCode: '222',
          sequence: 1,
          position: NetworkMapPosition(
            x: 100,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'test',
          ),
        ),
      ],
      edges: [],
      positionSources: [],
    );
  }
}

class _MemoryBundledAssetBundle extends CachingAssetBundle {
  _MemoryBundledAssetBundle({
    required this.indexJson,
    required this.assetPath,
    required this.compressedBytes,
  });

  final String indexJson;
  final String assetPath;
  final Uint8List compressedBytes;
  int assetLoadCount = 0;

  @override
  Future<ByteData> load(String key) async {
    if (key == CatalogDatabaseOpener.indexAssetPath) {
      final bytes = Uint8List.fromList(utf8.encode(indexJson));
      return ByteData.sublistView(bytes);
    }
    if (key == assetPath) {
      assetLoadCount++;
      return ByteData.sublistView(compressedBytes);
    }
    throw StateError('Unexpected asset key: $key');
  }
}

Map<String, Object?> _loadColdStartBudgetPolicy() {
  final file = File('release/cold-start-budget.json');
  expect(
    file.existsSync(),
    isTrue,
    reason: 'Single-source cold-start budget policy must exist.',
  );
  return jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
}

double _percentile(List<double> values, double q) {
  final sorted = values.toList()..sort();
  final idx = ((sorted.length - 1) * q).ceil().clamp(0, sorted.length - 1);
  return sorted[idx];
}

double _median(List<double> values) {
  final sorted = values.toList()..sort();
  final mid = sorted.length ~/ 2;
  if (sorted.length.isOdd) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2.0;
}

Future<Uint8List> _buildSchemaV19BundledSqliteBytes() async {
  final dir = await Directory.systemTemp.createTemp('easysubway-v19-seed-');
  try {
    final file = File(p.join(dir.path, 'seed.sqlite'));
    final db = CatalogDatabase.file(file);
    await db.seedBaselineIfEmpty();
    await db.close();
    // 실제 번들 nationwide.sqlite.gz(user_version=19)와 동일하게 버전을 19로 설정.
    final raw = sqlite.sqlite3.open(file.path);
    raw.execute('PRAGMA user_version = 19');
    raw.close();
    return await file.readAsBytes();
  } finally {
    await dir.delete(recursive: true);
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('콜드 스타트 재방문 호스트 파이프라인(실제 62MB 번들)이 단일 정본 상한을 지킨다', () async {
    final policy = _loadColdStartBudgetPolicy();
    final hostPolicy = policy['hostPipeline']! as Map<String, Object?>;
    final isCi = Platform.environment['CI'] != null;
    final envBudget =
        hostPolicy[isCi ? 'ci' : 'local']! as Map<String, Object?>;
    final warmupRuns = hostPolicy['warmupRuns']! as int;
    final measuredRuns = hostPolicy['sampleCount']! as int;
    final totalMedianMaxMs = (envBudget['totalMedianMaxMs']! as num).toDouble();
    final catalogDbMedianMaxMs = (envBudget['catalogDbMedianMaxMs']! as num)
        .toDouble();

    final dir = await Directory.systemTemp.createTemp(
      'easysubway-cold-budget-',
    );
    addTearDown(() async {
      easySubwayStartupTracker.setDebugForceEnabled(false);
      easySubwayStartupTracker.resetForTest();
      if (dir.existsSync()) {
        await dir.delete(recursive: true);
      }
    });

    // 1회차 설치(번들 압축 해제 + v19->v20 마이그레이션 + 스탬프 갱신 + 저장 지역 시드).
    final seed = await AppBootstrap.initialize(
      databaseDirectory: dir,
      assetBundle: rootBundle,
      locationProvider: _StubLocationProvider(),
      enablePushNotifications: false,
      dataPackUpdateRunner:
          ({
            required supportDirectory,
            required userDatabase,
            required trigger,
          }) async {},
    );
    final seedViewportRepo = DriftNetworkMapViewportRepository(
      userDatabase: seed.userDatabase,
    );
    await seedViewportRepo.saveSelectedRegion('수도권');
    await seed.close();

    final onboardingResult = const OnboardingResult(
      preset: MobilityPreset.standard,
      preferences: OnboardingViewPreferences.defaults(),
    );

    final totalPipelineMs = <double>[];
    final bootstrapMs = <double>[];
    final userDbMs = <double>[];
    final catalogDbMs = <double>[];
    final freshnessMs = <double>[];
    final localeMs = <double>[];
    final mapQueryMs = <double>[];

    easySubwayStartupTracker.setDebugForceEnabled(true);

    for (var run = 0; run < warmupRuns + measuredRuns; run++) {
      easySubwayStartupTracker.resetForTest();
      easySubwayStartupTracker.startSession();
      final onboardingStore = _InMemoryOnboardingStore(
        initialResult: onboardingResult,
      );

      final sw = Stopwatch()..start();
      // 프로덕션 main()과 동일하게 onboardingStore 읽기를 AppBootstrap과 병렬 선행 시작한다.
      final preloadedOnboardingFuture = easySubwayStartupTracker.measureAsync(
        'onboarding_restore',
        onboardingStore.readResult,
      );
      final bootstrap = await easySubwayStartupTracker.measureAsync(
        'bootstrap',
        () => AppBootstrap.initialize(
          databaseDirectory: dir,
          assetBundle: rootBundle,
          locationProvider: _StubLocationProvider(),
          enablePushNotifications: false,
          dataPackUpdateRunner:
              ({
                required supportDirectory,
                required userDatabase,
                required trigger,
              }) async {},
        ),
      );
      final restoredOnboarding = await preloadedOnboardingFuture;
      expect(restoredOnboarding, isNotNull);

      // 프로덕션 _loadMap()과 동일하게 savedRegion 로드 후 getNetworkMap과 loadViewport를 병렬 실행한다.
      final mapData = await easySubwayStartupTracker.measureAsync(
        'map_load',
        () async {
          final viewportRepo =
              bootstrap.dependencies.networkMapViewportRepository!;
          final savedRegion = await viewportRepo.loadSelectedRegion();
          final viewportFuture = savedRegion == null
              ? Future<Rect?>.value(null)
              : viewportRepo.loadViewport(savedRegion);
          final data = await bootstrap.dependencies.networkMapRepository
              .getNetworkMap(region: savedRegion);
          await viewportFuture;
          return data;
        },
      );
      sw.stop();

      expect(mapData.stations, isNotEmpty);

      if (run >= warmupRuns) {
        totalPipelineMs.add(sw.elapsedMicroseconds / 1000.0);
        bootstrapMs.add(
          easySubwayStartupTracker.lastSpan('bootstrap')?.elapsedMs ?? 0,
        );
        userDbMs.add(
          easySubwayStartupTracker.lastSpan('bootstrap.user_db')?.elapsedMs ??
              0,
        );
        catalogDbMs.add(
          easySubwayStartupTracker
                  .lastSpan('bootstrap.catalog_db')
                  ?.elapsedMs ??
              0,
        );
        freshnessMs.add(
          easySubwayStartupTracker.lastSpan('bootstrap.freshness')?.elapsedMs ??
              0,
        );
        localeMs.add(
          easySubwayStartupTracker.lastSpan('bootstrap.locale')?.elapsedMs ?? 0,
        );
        mapQueryMs.add(
          easySubwayStartupTracker.lastSpan('map_load')?.elapsedMs ?? 0,
        );
      }

      await bootstrap.close();
    }

    final medianTotal = _median(totalPipelineMs);
    final p95Total = _percentile(totalPipelineMs, 0.95);
    final medianCatalogDb = _median(catalogDbMs);

    // ignore: avoid_print
    print(
      '[cold_start_gate env=${isCi ? 'ci' : 'local'} n=$measuredRuns] '
      'total: median=${medianTotal.toStringAsFixed(2)}ms (budget<=${totalMedianMaxMs.toStringAsFixed(0)}ms) '
      'p95=${p95Total.toStringAsFixed(2)}ms | '
      'bootstrap=${_median(bootstrapMs).toStringAsFixed(2)}ms '
      '(user_db=${_median(userDbMs).toStringAsFixed(2)}ms, '
      'catalog_db=${medianCatalogDb.toStringAsFixed(2)}ms budget<=${catalogDbMedianMaxMs.toStringAsFixed(0)}ms, '
      'freshness=${_median(freshnessMs).toStringAsFixed(2)}ms, '
      'locale=${_median(localeMs).toStringAsFixed(2)}ms) | '
      'map_load=${_median(mapQueryMs).toStringAsFixed(2)}ms',
    );

    expect(
      medianCatalogDb,
      lessThanOrEqualTo(catalogDbMedianMaxMs),
      reason:
          'catalog_db 중앙값(${medianCatalogDb.toStringAsFixed(2)}ms)이 '
          '상한(${catalogDbMedianMaxMs}ms)을 초과했다. 번들 fast-open 스탬프 회귀 여부를 확인하라.',
    );
    expect(
      medianTotal,
      lessThanOrEqualTo(totalMedianMaxMs),
      reason:
          '콜드 스타트 파이프라인 중앙값(${medianTotal.toStringAsFixed(2)}ms)이 '
          '상한(${totalMedianMaxMs}ms)을 초과했다.',
    );
  });

  test(
    '번들 DB 정상 스키마 마이그레이션(v19->v20) 후에도 2회차 콜드 오픈은 스탬프 히트하고 번들 교체 시 재설치한다',
    () async {
      final dir = await Directory.systemTemp.createTemp(
        'easysubway-v19-stamp-',
      );
      addTearDown(() => dir.delete(recursive: true));

      final v19Bytes = await _buildSchemaV19BundledSqliteBytes();
      final compressedV1 = Uint8List.fromList(gzip.encode(v19Bytes));
      final compressedShaV1 = sha256.convert(compressedV1).toString();
      final sqliteShaV1 = sha256.convert(v19Bytes).toString();
      final indexV1 = jsonEncode({
        'schemaVersion': 1,
        'builtAt': '2026-12-28T00:00:00.000Z',
        'qualityAsOf': '2026-12-28T00:00:00.000Z',
        'freshnessExpiresAt': '2030-01-01T00:00:00.000Z',
        'sourceSnapshotSetHash': sqliteShaV1,
        'schemaIdentity': 'catalog-schema-v1',
        'packs': [
          {
            'id': 'nationwide',
            'asset': 'assets/datapacks/nationwide.sqlite.gz',
            'sha256': compressedShaV1,
            'sqliteSha256': sqliteShaV1,
            'byteSize': compressedV1.length,
          },
        ],
      });
      final bundleV1 = _MemoryBundledAssetBundle(
        indexJson: indexV1,
        assetPath: 'assets/datapacks/nationwide.sqlite.gz',
        compressedBytes: compressedV1,
      );

      final firstOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundleV1,
      );
      final firstDb = await firstOpener.open();
      await firstDb.close();
      expect(firstOpener.openedBundledDataPack, isTrue);
      expect(firstOpener.openedWithFastOpenStamp, isFalse);
      expect(firstOpener.openedBundledDataPackFreshness, isNotNull);
      expect(bundleV1.assetLoadCount, 1);

      // 2회차: 마이그레이션 완료 후 갱신된 스탬프로 fast-open 히트 (재압축해제/SHA-256 0회).
      final secondOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundleV1,
      );
      final secondDb = await secondOpener.open();
      await secondDb.close();
      expect(secondOpener.openedBundledDataPack, isTrue);
      expect(secondOpener.openedWithFastOpenStamp, isTrue);
      expect(secondOpener.debugSha256Count, 0);
      expect(bundleV1.assetLoadCount, 1);

      // 번들 index의 sqliteSha256이 새 릴리즈로 바뀌면 스탬프가 자동 무효화돼 새 번들을 재설치한다.
      final freshV20File = File(p.join(dir.path, 'v20-new.sqlite'));
      final freshDb = CatalogDatabase.file(freshV20File);
      await freshDb.seedBaselineIfEmpty();
      await freshDb.close();
      final v20Bytes = await freshV20File.readAsBytes();
      final compressedV2 = Uint8List.fromList(gzip.encode(v20Bytes));
      final sqliteShaV2 = sha256.convert(v20Bytes).toString();
      final indexV2 = jsonEncode({
        'schemaVersion': 1,
        'builtAt': '2026-12-29T00:00:00.000Z',
        'qualityAsOf': '2026-12-29T00:00:00.000Z',
        'freshnessExpiresAt': '2030-02-01T00:00:00.000Z',
        'sourceSnapshotSetHash': sqliteShaV2,
        'schemaIdentity': 'catalog-schema-v1',
        'packs': [
          {
            'id': 'nationwide',
            'asset': 'assets/datapacks/nationwide.sqlite.gz',
            'sha256': sha256.convert(compressedV2).toString(),
            'sqliteSha256': sqliteShaV2,
            'byteSize': compressedV2.length,
          },
        ],
      });
      final bundleV2 = _MemoryBundledAssetBundle(
        indexJson: indexV2,
        assetPath: 'assets/datapacks/nationwide.sqlite.gz',
        compressedBytes: compressedV2,
      );
      final upgradedOpener = CatalogDatabaseOpener(
        databaseDirectory: dir,
        assetBundle: bundleV2,
      );
      final upgradedDb = await upgradedOpener.open();
      await upgradedDb.close();
      expect(upgradedOpener.openedWithFastOpenStamp, isFalse);
      expect(bundleV2.assetLoadCount, 1);
    },
  );

  testWidgets(
    'main()은 Crashlytics·WorkManager·알람 복원을 직렬 대기하지 않고 온보딩을 병렬 선행 로드한다',
    (tester) async {
      final catalogDatabase = CatalogDatabase.memory();
      final userDatabase = user_db.UserDatabase.memory();
      final dependencies = AppDependencies.resolve(
        catalogDatabase: catalogDatabase,
        userDatabase: userDatabase,
        locationProvider: _StubLocationProvider(),
        apiBaseUri: () => null,
        enablePushNotifications: false,
      );
      final bootstrap = AppBootstrap(
        dependencies: dependencies,
        catalogDatabase: catalogDatabase,
        userDatabase: userDatabase,
        dataPackUpdate: Future<void>.value(),
        resumeDataPackUpdate: () async {},
        acceptMeteredDataPackUpdate: () async {},
        bundledDataPackFreshness: null,
      );

      final previousFlutterError = FlutterError.onError;
      final previousPlatformError = PlatformDispatcher.instance.onError;
      final previousCrashInitializer = app.debugMainCrashReportingInitializer;
      final previousBootstrapInitializer = app.debugMainAppBootstrapInitializer;
      final previousWorkManagerInitializer =
          app.debugMainWorkManagerInitializer;
      final previousAlarmRestorer = app.debugMainAlarmRestorer;
      final previousWidgetStartup = app.debugMainNextTrainWidgetStartup;
      final previousClicks = app.debugMainHomeWidgetClicks;
      final previousOnboardingFactory = app.debugMainOnboardingStoreFactory;
      final previousRunApp = app.debugMainRunApp;

      final crashGate = Completer<bool>();
      final workManagerGate = Completer<void>();
      final alarmGate = Completer<void>();
      final widgetGate = Completer<void>();
      final onboardingStore = _InMemoryOnboardingStore(
        initialResult: const OnboardingResult(
          preset: MobilityPreset.standard,
          preferences: OnboardingViewPreferences.defaults(),
        ),
      );
      late Widget rootWidget;

      addTearDown(() async {
        easySubwayStartupTracker.setDebugForceEnabled(false);
        easySubwayStartupTracker.resetForTest();
        FlutterError.onError = previousFlutterError;
        PlatformDispatcher.instance.onError = previousPlatformError;
        app.debugMainCrashReportingInitializer = previousCrashInitializer;
        app.debugMainAppBootstrapInitializer = previousBootstrapInitializer;
        app.debugMainWorkManagerInitializer = previousWorkManagerInitializer;
        app.debugMainAlarmRestorer = previousAlarmRestorer;
        app.debugMainNextTrainWidgetStartup = previousWidgetStartup;
        app.debugMainHomeWidgetClicks = previousClicks;
        app.debugMainOnboardingStoreFactory = previousOnboardingFactory;
        app.debugMainRunApp = previousRunApp;
        if (!crashGate.isCompleted) crashGate.complete(true);
        if (!workManagerGate.isCompleted) workManagerGate.complete();
        if (!alarmGate.isCompleted) alarmGate.complete();
        if (!widgetGate.isCompleted) widgetGate.complete();
        await catalogDatabase.close();
        await userDatabase.close();
      });

      easySubwayStartupTracker.setDebugForceEnabled(true);
      easySubwayStartupTracker.resetForTest();

      app.debugMainCrashReportingInitializer = ({required isReleaseMode}) =>
          crashGate.future;
      app.debugMainOnboardingStoreFactory = () => onboardingStore;
      app.debugMainAppBootstrapInitializer =
          ({
            required enablePushNotifications,
            favoriteRepository,
            favoriteFacilityRepository,
            favoriteRouteRepository,
            searchHistoryRepository,
          }) async {
            // AppBootstrap 실행 시점에 온보딩 읽기가 이미 병렬 시작돼 있어야 한다.
            expect(onboardingStore.readCount, 1);
            return bootstrap;
          };
      app.debugMainWorkManagerInitializer = () => workManagerGate.future;
      app.debugMainAlarmRestorer = (_) => alarmGate.future;
      app.debugMainNextTrainWidgetStartup =
          ({
            required installedWidgetIds,
            required registerRefresh,
            required cancelRefresh,
            required refresh,
            required reportError,
          }) => widgetGate.future;
      app.debugMainHomeWidgetClicks = () => const Stream<Uri?>.empty();
      app.debugMainRunApp = (widget) {
        rootWidget = widget;
      };

      final reported = <FlutterErrorDetails>[];
      await runWithMobileErrorReporter(reported.add, app.main);

      // Crashlytics·WorkManager·알람·위젯 초기화가 미완료여도 runApp()은 차단 없이 끝난다.
      expect(crashGate.isCompleted, isFalse);
      expect(workManagerGate.isCompleted, isFalse);
      expect(alarmGate.isCompleted, isFalse);
      expect(widgetGate.isCompleted, isFalse);

      final lifecycle = rootWidget as AppBootstrapLifecycle;
      final easyApp = (lifecycle.child as dynamic).child as EasySubwayApp;
      // 선행 병렬 읽기가 완료됐으므로 첫 프레임부터 온보딩 로딩 스킵 상태여야 한다.
      expect(easyApp.initialOnboardingResolved, isTrue);
      expect(easyApp.initialOnboardingState.isCompleted, isTrue);
      expect(easySubwayStartupTracker.lastSpan('main_start'), isNotNull);
      expect(easySubwayStartupTracker.lastSpan('bootstrap'), isNotNull);
      expect(easySubwayStartupTracker.lastSpan('run_app'), isNotNull);
      expect(reported, isEmpty);

      crashGate.complete(true);
      workManagerGate.complete();
      alarmGate.complete();
      widgetGate.complete();
      await tester.pump();
      expect(easySubwayStartupTracker.lastSpan('crash_reporting'), isNotNull);
      expect(
        easySubwayStartupTracker.lastSpan('post_startup_background'),
        isNotNull,
      );
      await lifecycle.close();
    },
  );

  testWidgets(
    'NetworkMapScreen은 saveSelectedRegion 완료를 기다리지 않고 첫 노선도와 first_info_displayed를 기록한다',
    (tester) async {
      final saveGate = Completer<void>();
      final viewportRepo = _BlockingSaveViewportRepository(saveGate: saveGate);
      final draftController = RouteDraftController();
      addTearDown(() {
        easySubwayStartupTracker.setDebugForceEnabled(false);
        easySubwayStartupTracker.resetForTest();
        if (!saveGate.isCompleted) saveGate.complete();
        draftController.dispose();
      });

      easySubwayStartupTracker.setDebugForceEnabled(true);
      easySubwayStartupTracker.resetForTest();
      easySubwayStartupTracker.startSession();

      await tester.pumpWidget(
        MaterialApp(
          home: NetworkMapScreen(
            repository: _MinimalNetworkMapRepository(),
            routeDraftController: draftController,
            viewportRepository: viewportRepo,
            onOpenStationSearch: (_, _) {},
          ),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      // saveSelectedRegion이 아직 끝나지 않았는데도 첫 정보 표시 마커가 기록돼야 한다.
      expect(viewportRepo.saveCalls, 1);
      expect(saveGate.isCompleted, isFalse);
      expect(easySubwayStartupTracker.hasFirstInfoDisplayed, isTrue);
      final firstInfo = easySubwayStartupTracker.lastSpan(
        'first_info_displayed',
      )!;
      expect(firstInfo.details['surface'], 'route_map');
      expect(
        firstInfo.toLogLine(),
        contains('easySubwayStartup phase=first_info_displayed'),
      );
      expect(firstInfo.toLogLine(), contains('surface=route_map'));
    },
  );
}
