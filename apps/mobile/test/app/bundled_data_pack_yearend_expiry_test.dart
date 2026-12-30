import 'dart:io';

import 'package:easysubway_mobile/app/app_dependencies.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/database/user/user_database.dart';
import 'package:easysubway_mobile/core/datapack/bundled_data_pack_freshness.dart';
import 'package:easysubway_mobile/features/home_widget/next_train_widget_repository.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:easysubway_mobile/features/stations/data/composite_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/data/server_station_timetable_repository.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/bundled_datapack.dart';
import '../support/easy_subway_app_fixture.dart';

OnboardingState _completedOnboardingState() {
  return const OnboardingState.completed(
    result: OnboardingResult(
      preset: MobilityPreset.slow,
      preferences: OnboardingViewPreferences.defaults(),
    ),
  );
}

Future<void> _openServiceInfo(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('networkMapMenuButton')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('networkMapMenuSettingsButton')));
  await tester.pumpAndSettle();
  await tester.scrollUntilVisible(
    find.byKey(const Key('settingsServiceInfoButton')),
    120,
  );
  await tester.ensureVisible(
    find.byKey(const Key('settingsServiceInfoButton')),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('settingsServiceInfoButton')));
  await tester.pumpAndSettle();
}

Future<void> _closeServiceInfoToHome(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('serviceInfoBackButton')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('settingsBackButton')));
  await tester.pumpAndSettle();
}

class _ToggleableFreshness extends BundledDataPackFreshness {
  _ToggleableFreshness({required super.freshnessExpiresAt})
    : super(status: 'FRESH', reasonCode: 'NONE', labelKo: '');

  bool stale = false;

  @override
  bool isStaleAt(DateTime evaluationAt) => stale;
}

class _UnreachableServerTimetableRepository
    implements StationTimetableRepository {
  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) async {
    throw const ServerUnreachableException('offline');
  }

  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    throw const ServerUnreachableException('offline');
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) async {
    throw const ServerUnreachableException('offline');
  }
}

void main() {
  testWidgets('만료된 번들 팩 상태에서 OTA 핫스왑으로 신선한 매니페스트가 반영되면 서비스 정보 경고가 즉시 해제된다', (
    tester,
  ) async {
    final freshnessNotifier = ValueNotifier<BundledDataPackFreshness?>(
      BundledDataPackFreshness(
        status: 'STALE',
        freshnessExpiresAt: DateTime.now().toUtc().subtract(
          const Duration(minutes: 1),
        ),
        reasonCode: 'BUNDLED_PACK_EXPIRED',
        labelKo: BundledDataPackFreshness.staleLabelKo,
      ),
    );
    addTearDown(freshnessNotifier.dispose);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        bundledDataPackFreshness: freshnessNotifier.value,
        bundledDataPackFreshnessListenable: freshnessNotifier,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    await _closeServiceInfoToHome(tester);

    freshnessNotifier.value = BundledDataPackFreshness.fromExpiry(
      freshnessExpiresAt: DateTime.now().toUtc().add(const Duration(days: 7)),
      staleReasonCode: 'PACK_PUBLISH_FRESHNESS_EXPIRED',
    );
    await tester.pumpAndSettle();

    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
  });

  testWidgets('만료 임박 번들 팩이 OTA 핫스왑으로 더 긴 만료 시각을 받으면 이전 만료 타이머가 경고를 띄우지 않는다', (
    tester,
  ) async {
    final freshnessNotifier = ValueNotifier<BundledDataPackFreshness?>(
      BundledDataPackFreshness(
        status: 'FRESH',
        freshnessExpiresAt: DateTime.now().toUtc().add(
          const Duration(minutes: 5),
        ),
        reasonCode: 'NONE',
        labelKo: '',
      ),
    );
    addTearDown(freshnessNotifier.dispose);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        bundledDataPackFreshness: freshnessNotifier.value,
        bundledDataPackFreshnessListenable: freshnessNotifier,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    freshnessNotifier.value = BundledDataPackFreshness.fromExpiry(
      freshnessExpiresAt: DateTime.now().toUtc().add(const Duration(days: 30)),
      staleReasonCode: 'PACK_PUBLISH_FRESHNESS_EXPIRED',
    );
    await tester.pump(const Duration(minutes: 6));

    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
  });

  testWidgets('번들 신선도 listenable이 교체되면 이전 구독을 해제하고 새 구독을 따른다', (tester) async {
    final now = DateTime.now().toUtc();
    final stale = BundledDataPackFreshness(
      status: 'STALE',
      freshnessExpiresAt: now.subtract(const Duration(minutes: 1)),
      reasonCode: 'BUNDLED_PACK_EXPIRED',
      labelKo: BundledDataPackFreshness.staleLabelKo,
    );
    final fresh = BundledDataPackFreshness.fromExpiry(
      freshnessExpiresAt: now.add(const Duration(days: 7)),
      staleReasonCode: 'PACK_PUBLISH_FRESHNESS_EXPIRED',
    );
    final first = ValueNotifier<BundledDataPackFreshness?>(stale);
    final second = ValueNotifier<BundledDataPackFreshness?>(fresh);
    addTearDown(first.dispose);
    addTearDown(second.dispose);
    final dependencies = AppDependencies.resolve(
      enablePushNotifications: false,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        bundledDataPackFreshness: first.value,
        bundledDataPackFreshnessListenable: first,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    await _closeServiceInfoToHome(tester);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        bundledDataPackFreshness: second.value,
        bundledDataPackFreshnessListenable: second,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
    await _closeServiceInfoToHome(tester);

    first.value = BundledDataPackFreshness(
      status: 'STALE',
      freshnessExpiresAt: now.subtract(const Duration(minutes: 2)),
      reasonCode: 'BUNDLED_PACK_EXPIRED',
      labelKo: BundledDataPackFreshness.staleLabelKo,
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
    await _closeServiceInfoToHome(tester);

    second.value = BundledDataPackFreshness(
      status: 'STALE',
      freshnessExpiresAt: now.subtract(const Duration(minutes: 3)),
      reasonCode: 'BUNDLED_PACK_EXPIRED',
      labelKo: BundledDataPackFreshness.staleLabelKo,
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
  });

  testWidgets('번들 신선도 값이 바뀌면 didUpdateWidget에서 상태를 동기화한다', (tester) async {
    final now = DateTime.now().toUtc();
    final stale = BundledDataPackFreshness(
      status: 'STALE',
      freshnessExpiresAt: now.subtract(const Duration(minutes: 1)),
      reasonCode: 'BUNDLED_PACK_EXPIRED',
      labelKo: BundledDataPackFreshness.staleLabelKo,
    );
    final fresh = BundledDataPackFreshness.fromExpiry(
      freshnessExpiresAt: now.add(const Duration(days: 7)),
      staleReasonCode: 'PACK_PUBLISH_FRESHNESS_EXPIRED',
    );
    final dependencies = AppDependencies.resolve(
      enablePushNotifications: false,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        bundledDataPackFreshness: stale,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    await _closeServiceInfoToHome(tester);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        bundledDataPackFreshness: fresh,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
  });

  testWidgets('앱이 resumed되면 현재 번들 신선도를 다시 반영한다', (tester) async {
    final freshness = _ToggleableFreshness(
      freshnessExpiresAt: DateTime.now().toUtc().add(const Duration(days: 7)),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        bundledDataPackFreshness: freshness,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
    await _closeServiceInfoToHome(tester);

    freshness.stale = true;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    await _closeServiceInfoToHome(tester);

    freshness.stale = false;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
  });

  testWidgets('번들 신선도 listenable이 null이 되면 stale 상태와 lifecycle 관찰을 해제한다', (
    tester,
  ) async {
    final stale = BundledDataPackFreshness(
      status: 'STALE',
      freshnessExpiresAt: DateTime.now().toUtc().subtract(
        const Duration(minutes: 1),
      ),
      reasonCode: 'BUNDLED_PACK_EXPIRED',
      labelKo: BundledDataPackFreshness.staleLabelKo,
    );
    final notifier = ValueNotifier<BundledDataPackFreshness?>(stale);
    addTearDown(notifier.dispose);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        bundledDataPackFreshnessListenable: notifier,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    await _closeServiceInfoToHome(tester);

    notifier.value = null;
    await tester.pumpAndSettle();
    await _openServiceInfo(tester);
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
    await _closeServiceInfoToHome(tester);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  group('번들 nationwide.sqlite.gz 피드 종료일 경계 Fail-Closed 동작', () {
    late Directory tempDir;
    late CatalogDatabase catalogDatabase;
    late UserDatabase userDatabase;
    late String sampleStationId;
    late String sampleLineId;
    late String sampleStationName;
    late String sampleLineName;
    late String feedEndDateKey;
    late DateTime feedEndDate;
    late DateTime dayAfterFeedEndDate;

    DateTime kstWallTime(DateTime seoulDate, int hour) {
      return DateTime.utc(
        seoulDate.year,
        seoulDate.month,
        seoulDate.day,
        hour,
      ).subtract(const Duration(hours: 9));
    }

    setUpAll(() async {
      tempDir = await Directory.systemTemp.createTemp(
        'easysubway-yearend-bundled-',
      );
      final sqliteFile = File('${tempDir.path}/nationwide.sqlite');
      final compressed = await File(bundledDatapackAssetPath).readAsBytes();
      await sqliteFile.writeAsBytes(gzip.decode(compressed), flush: true);
      catalogDatabase = CatalogDatabase.file(sqliteFile);
      userDatabase = UserDatabase.memory();

      final row = await catalogDatabase.customSelect('''
            SELECT st.station_id, st.line_id, s.name_ko AS station_name, l.name_ko AS line_name
            FROM transit_stop_times st
            JOIN stations s ON s.id = st.station_id
            JOIN lines l ON l.id = st.line_id
            WHERE st.pickup_type = 0
            LIMIT 1
          ''').getSingle();
      sampleStationId = row.read<String>('station_id');
      sampleLineId = row.read<String>('line_id');
      sampleStationName = row.read<String>('station_name');
      sampleLineName = row.read<String>('line_name');

      final feedEndDateRow = await catalogDatabase.customSelect('''
            SELECT feed_end_date
            FROM transit_feed_info
            WHERE feed_end_date GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
            ORDER BY feed_end_date DESC
            LIMIT 1
          ''').getSingleOrNull();
      feedEndDateKey = feedEndDateRow?.read<String>('feed_end_date') ?? '';
      expect(
        feedEndDateKey,
        matches(RegExp(r'^\d{8}$')),
        reason: '번들 팩은 YYYYMMDD 형식의 transit_feed_info.feed_end_date를 제공해야 한다',
      );
      final calendarEndDateRow = await catalogDatabase.customSelect('''
            SELECT MAX(end_date) AS max_end_date
            FROM service_calendars
          ''').getSingle();
      expect(
        calendarEndDateRow.read<String?>('max_end_date'),
        feedEndDateKey,
        reason: '번들 service_calendars 최종 종료일은 feed_end_date와 일치해야 한다',
      );
      feedEndDate = DateTime.utc(
        int.parse(feedEndDateKey.substring(0, 4)),
        int.parse(feedEndDateKey.substring(4, 6)),
        int.parse(feedEndDateKey.substring(6, 8)),
      );
      dayAfterFeedEndDate = feedEndDate.add(const Duration(days: 1));
    });

    tearDownAll(() async {
      await catalogDatabase.close();
      await userDatabase.close();
      if (tempDir.existsSync()) {
        await tempDir.delete(recursive: true);
      }
    });

    test(
      '번들 피드 종료일 당일에는 오프라인 시간표를 정상 조회하고 다음 날에는 TIMETABLE_NOT_COVERED로 Fail-Closed 거부한다',
      () async {
        final repo = DriftStationTimetableRepository(database: catalogDatabase);

        // 피드 종료일 12:00 KST — feed_end_date 이내
        final lastCoveredDay = await repo.loadStationTimetableForDate(
          stationId: sampleStationId,
          lineId: sampleLineId,
          date: kstWallTime(feedEndDate, 12),
        );
        expect(lastCoveredDay.isAvailable, isTrue);
        expect(lastCoveredDay.isOfflineFallback, isTrue);

        // 피드 종료일 다음 날 09:00 KST — feed_end_date 초과
        await expectLater(
          () => repo.loadStationTimetableForDate(
            stationId: sampleStationId,
            lineId: sampleLineId,
            date: kstWallTime(dayAfterFeedEndDate, 9),
          ),
          throwsA(
            isA<StationTimetableUnavailable>().having(
              (error) => error.reason,
              'reason',
              'TIMETABLE_NOT_COVERED',
            ),
          ),
        );

        // 피드 종료일 다음 날 03:00 KST — 다음 열차 조회도 다음 날 영업일이므로 거부
        await expectLater(
          () => repo.loadNextStationTimetable(
            stationId: sampleStationId,
            lineId: sampleLineId,
            asOf: kstWallTime(dayAfterFeedEndDate, 3),
          ),
          throwsA(
            isA<StationTimetableUnavailable>().having(
              (error) => error.reason,
              'reason',
              'TIMETABLE_NOT_COVERED',
            ),
          ),
        );
      },
    );

    test(
      '오프라인 상태에서 피드 종료일 다음 날 조회 시 Composite는 ServerUnreachableException을 재전파하고 홈 위젯은 unavailable로 마감한다',
      () async {
        final local = DriftStationTimetableRepository(
          database: catalogDatabase,
        );
        final composite = CompositeStationTimetableRepository(
          serverRepository: _UnreachableServerTimetableRepository(),
          localRepository: local,
        );

        await expectLater(
          () => composite.loadStationTimetableForDate(
            stationId: sampleStationId,
            lineId: sampleLineId,
            date: kstWallTime(dayAfterFeedEndDate, 9),
          ),
          throwsA(isA<ServerUnreachableException>()),
        );

        final widgetRepo = NextTrainWidgetRepository(
          catalogDatabase: catalogDatabase,
          userDatabase: userDatabase,
          timetableRepository: composite,
        );
        final widgetData = await widgetRepo.load(
          WidgetStationSelection(
            stationId: sampleStationId,
            lineId: sampleLineId,
            stationName: sampleStationName,
            lineName: sampleLineName,
          ),
          kstWallTime(dayAfterFeedEndDate, 9),
        );
        expect(widgetData.status, NextTrainWidgetStatus.timetableUnavailable);
        expect(widgetData.directions, isEmpty);
      },
    );
  });
}
