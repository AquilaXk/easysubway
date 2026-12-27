import 'dart:async';

import 'package:easysubway_mobile/app/app_bootstrap.dart';
import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/app/easy_subway_app.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart'
    as user_db;
import 'package:easysubway_mobile/features/ads/active_ad_banner.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_target.dart';
import 'package:easysubway_mobile/features/facility_report/presentation/facility_report_screen.dart';
import 'package:easysubway_mobile/features/home_widget/home_widget_link_handler.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:easysubway_mobile/main.dart' as app;
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test(
    'widget entrypoints는 production dependency를 같은 delegate에 전달한다',
    () async {
      final previousConfigure = app.debugMainNextTrainWidgetConfigurator;
      final previousHeadless = app.debugMainNextTrainWidgetHeadlessRunner;
      final calls = <String>[];
      addTearDown(() {
        app.debugMainNextTrainWidgetConfigurator = previousConfigure;
        app.debugMainNextTrainWidgetHeadlessRunner = previousHeadless;
      });
      app.debugMainNextTrainWidgetConfigurator =
          ({
            required createTimetableRepository,
            required initializeAndRegisterRefresh,
          }) async {
            calls.add('configure');
          };
      app.debugMainNextTrainWidgetHeadlessRunner =
          ({required createTimetableRepository}) async {
            calls.add('headless');
            return true;
          };

      await app.configureMain();
      expect(await app.runMainHeadlessNextTrainWidgetRefresh(), isTrue);
      await app.initializeMainWorkManagerDispatcher();
      await app.initializeAndRegisterNextTrainWidgetRefresh();

      expect(calls, ['configure', 'headless']);
    },
  );

  testWidgets('production main은 홈 위젯 역 상세·시설 제보 composition을 그대로 배선한다', (
    tester,
  ) async {
    final catalogDatabase = CatalogDatabase.memory();
    final userDatabase = user_db.UserDatabase.memory();
    final locationProvider = _MutableCurrentLocationProvider();
    final dependencies = AppDependencies.resolve(
      catalogDatabase: catalogDatabase,
      userDatabase: userDatabase,
      locationProvider: locationProvider,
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
    final previousWorkManagerInitializer = app.debugMainWorkManagerInitializer;
    final previousAlarmRestorer = app.debugMainAlarmRestorer;
    final previousWidgetStartup = app.debugMainNextTrainWidgetStartup;
    final previousClicks = app.debugMainHomeWidgetClicks;
    final previousRunApp = app.debugMainRunApp;
    final workManagerGate = Completer<void>();
    final alarmRestoreGate = Completer<void>();
    final widgetStartupCompleter = Completer<void>();
    final startupOrder = <String>[];
    final startupError = StateError('test widget startup error');
    final reportedErrors = <FlutterErrorDetails>[];
    late Widget root;
    addTearDown(() async {
      FlutterError.onError = previousFlutterError;
      PlatformDispatcher.instance.onError = previousPlatformError;
      app.debugMainCrashReportingInitializer = previousCrashInitializer;
      app.debugMainAppBootstrapInitializer = previousBootstrapInitializer;
      app.debugMainWorkManagerInitializer = previousWorkManagerInitializer;
      app.debugMainAlarmRestorer = previousAlarmRestorer;
      app.debugMainNextTrainWidgetStartup = previousWidgetStartup;
      app.debugMainHomeWidgetClicks = previousClicks;
      app.debugMainRunApp = previousRunApp;
      if (!workManagerGate.isCompleted) {
        workManagerGate.complete();
      }
      if (!alarmRestoreGate.isCompleted) {
        alarmRestoreGate.complete();
      }
      if (!widgetStartupCompleter.isCompleted) {
        widgetStartupCompleter.complete();
      }
      await catalogDatabase.close();
      await userDatabase.close();
    });

    app.debugMainCrashReportingInitializer = ({required isReleaseMode}) async =>
        true;
    app.debugMainAppBootstrapInitializer =
        ({
          required enablePushNotifications,
          favoriteRepository,
          favoriteFacilityRepository,
          favoriteRouteRepository,
          searchHistoryRepository,
        }) async => bootstrap;
    app.debugMainWorkManagerInitializer = () async {
      startupOrder.add('workManager:start');
      await workManagerGate.future;
      startupOrder.add('workManager:done');
      throw StateError('test workmanager error');
    };
    app.debugMainAlarmRestorer = (_) async {
      startupOrder.add('alarmRestore');
      await alarmRestoreGate.future;
    };
    app.debugMainNextTrainWidgetStartup =
        ({
          required installedWidgetIds,
          required registerRefresh,
          required cancelRefresh,
          required refresh,
          required reportError,
        }) async {
          startupOrder.add('widgetStartup');
          await refresh(const <int>[]);
          reportError(startupError, StackTrace.current);
          await widgetStartupCompleter.future;
        };
    app.debugMainHomeWidgetClicks = () => const Stream<Uri?>.empty();
    app.debugMainRunApp = (widget) {
      startupOrder.add('runApp');
      root = widget;
    };

    await runWithMobileErrorReporter(reportedErrors.add, app.main);

    // runApp은 WorkManager·하차알림 복원 완료를 기다리지 않고 즉시 실행된다.
    expect(startupOrder.first, 'runApp');
    expect(workManagerGate.isCompleted, isFalse);
    expect(alarmRestoreGate.isCompleted, isFalse);
    expect(widgetStartupCompleter.isCompleted, isFalse);

    workManagerGate.complete();
    await tester.pump();
    expect(
      startupOrder,
      containsAllInOrder(['runApp', 'workManager:done', 'alarmRestore']),
    );
    expect(
      startupOrder,
      containsAllInOrder(['runApp', 'workManager:done', 'widgetStartup']),
    );
    expect(reportedErrors, hasLength(2));
    expect(
      reportedErrors.first.context?.toDescription(),
      '백그라운드 작업 관리자 초기화 중 예외가 발생했습니다.',
    );
    expect(reportedErrors.last.exception, same(startupError));
    expect(
      reportedErrors.last.context?.toDescription(),
      '홈 위젯 초기화 중 예외가 발생했습니다.',
    );
    final lifecycle = root as AppBootstrapLifecycle;
    final linkHandler = lifecycle.child as HomeWidgetLinkHandler;
    final easySubwayApp = linkHandler.child as EasySubwayApp;
    const journeyRequest = JourneyDeepLinkRequest(
      originStationId: 'station-sadang',
      destinationStationId: 'station-gangnam',
    );
    expect(linkHandler.onJourneyDeepLink, isNotNull);
    linkHandler.onJourneyDeepLink!(journeyRequest);
    expect(easySubwayApp.journeyDeepLinkNotifier?.value, same(journeyRequest));
    final detail =
        linkHandler.stationDetailBuilder('station-sangnoksu')
            as StationDetailScreen;
    late BuildContext context;
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: linkHandler.navigatorKey,
        home: Builder(
          builder: (builderContext) {
            context = builderContext;
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    expect(detail.stationId, 'station-sangnoksu');
    expect(detail.repository, same(dependencies.repository));
    expect(detail.reportRepository, same(dependencies.reportRepository));
    expect(detail.bottomAdBuilder!(context), isA<ActiveAdBanner>());

    const target = FacilityReportTarget(
      stationId: 'station-sangnoksu',
      stationName: '상록수',
      facilityId: 'elevator-1',
      facilityName: '1번 출구 엘리베이터',
      facilityType: 'ELEVATOR',
      facilityTypeLabel: '엘리베이터',
      facilityStatus: 'NORMAL',
      facilityStatusLabel: '운행 중',
    );
    final pushed = detail.onOpenFacilityReport!(target);
    await tester.pumpAndSettle();
    final reportScreen = tester.widget<FacilityReportScreen>(
      find.byType(FacilityReportScreen),
    );
    expect(reportScreen.target, same(target));
    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );
    linkHandler.navigatorKey.currentState!.pop();
    await tester.pumpAndSettle();
    await pushed;
    await lifecycle.close();
  });

  test(
    'runPostStartupBackgroundTasks는 각 단계 예외를 삼키고 reportError로 전달한다',
    () async {
      final contexts = <String>[];
      final workManagerError = StateError('workmanager failed');
      final alarmError = StateError('alarm failed');
      final widgetError = StateError('widget failed');

      await app.runPostStartupBackgroundTasks(
        initializeWorkManager: () async => throw workManagerError,
        restoreAlarmState: () async => throw alarmError,
        runWidgetStartup: () async => throw widgetError,
        reportError: (error, stackTrace, context) {
          contexts.add('$context:${error.toString()}');
        },
      );

      expect(contexts, [
        '백그라운드 작업 관리자 초기화 중 예외가 발생했습니다.:Bad state: workmanager failed',
        '하차 알림 시작 상태 복원 중 예외가 발생했습니다.:Bad state: alarm failed',
        '홈 위젯 초기화 중 예외가 발생했습니다.:Bad state: widget failed',
      ]);
    },
  );
}

class _MutableCurrentLocationProvider implements CurrentLocationProvider {
  @override
  Future<CurrentLocation> currentLocation() async {
    return const CurrentLocation(latitude: 37.321, longitude: 126.831);
  }

  @override
  Future<bool> needsLocationPermissionRequest() async => false;

  @override
  Future<bool> openLocationSettings() async => true;
}
