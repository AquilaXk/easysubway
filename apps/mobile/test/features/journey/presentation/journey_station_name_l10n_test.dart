import 'package:easysubway_mobile/app/home_screen.dart';
import 'package:easysubway_mobile/core/database/catalog/catalog_database.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/data/drift_station_repository.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/journey_result_fixture.dart';

Future<CatalogDatabase> _createLocalizedCatalog() async {
  final db = CatalogDatabase.memory();
  await db.customStatement('''
    INSERT INTO operators (id, name_ko, name_en)
    VALUES ('seoul-metro', '서울교통공사', 'Seoul Metro')
  ''');
  await db.customStatement('''
    INSERT INTO lines (id, operator_id, name_ko, name_en, name_ja, name_zh_hans, color)
    VALUES
      ('line-2', 'seoul-metro', '수도권 2호선', 'Line 2', '首都圏2号線', '首都圈2号线', '#00A84D'),
      ('line-3', 'seoul-metro', '수도권 3호선', 'Line 3', '首都圏3号線', '首都圈3号线', '#EF7C1C')
  ''');
  await db.customStatement('''
    INSERT INTO stations (
      id, name_ko, name_en, name_ja, name_zh_hans, name_zh_hant,
      name_sub, normalized_name, region, data_quality_level, data_source_type
    ) VALUES
      ('st-gangnam', '강남', 'Gangnam', 'カンナム', '江南', '江南', '', '강남', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
      ('st-sports', '종합운동장', 'Sports Complex', '総合運動場', '综合运动场', '綜合運動場', '', '종합운동장', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
      ('st-gyodae', '교대', 'Gyodae', 'キョデ', '教大', '教大', '', '교대', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
      ('st-ogeum', '오금', 'Ogeum', 'オグム', '梧琴', '梧琴', '', '오금', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
      ('st-yangjae', '양재', 'Yangjae', 'ヤンジェ', '良才', '良才', '', '양재', '수도권', 'LEVEL_1', 'OFFICIAL_FILE'),
      ('st-songhyeon', '송현', 'Songhyeon', '', '', '松峴', '', '송현', '대구권', 'LEVEL_1', 'OFFICIAL_FILE')
  ''');
  return db;
}

RouteDraft _localizedDraft({bool missingTranslationDestination = false}) =>
    RouteDraft(
      origin: const RouteDraftStation(
        id: fixtureOriginStationId,
        nameKo: '강남',
        nameEn: 'Gangnam',
        nameJa: 'カンナム',
        nameZhHans: '江南',
        nameZhHant: '江南',
      ),
      destination: missingTranslationDestination
          ? const RouteDraftStation(
              id: 'st-songhyeon',
              nameKo: '송현',
              nameEn: 'Songhyeon',
              nameZhHant: '松峴',
            )
          : const RouteDraftStation(
              id: fixtureDestinationStationId,
              nameKo: '양재',
              nameEn: 'Yangjae',
              nameJa: 'ヤンジェ',
              nameZhHans: '良才',
              nameZhHant: '良才',
            ),
      lastModifiedAt: DateTime.utc(2026, 12, 29),
    );

Journey _songhyeonFallbackJourney(DateTime now) {
  DateTime at(int minutes) => now.add(Duration(minutes: minutes));
  return Journey(
    journeyId: 'journey-fallback',
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: now,
    plannedArrivalTime: at(12),
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: 720,
    transferCount: 0,
    walkingDistanceMeters: 120,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: true,
      reasonCodes: <String>[],
    ),
    legs: <JourneyLeg>[
      const JourneyEntryLeg(
        fromStationId: fixtureOriginStationId,
        durationSeconds: 60,
      ),
      JourneyRideLeg(
        lineId: 'line-2',
        tripId: 'trip-fallback',
        directionStationId: 'st-songhyeon',
        fromStationId: fixtureOriginStationId,
        toStationId: 'st-songhyeon',
        plannedDepartureTime: at(2),
        plannedArrivalTime: at(10),
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: JourneyServicePattern.local,
        stops: <JourneyRideStop>[
          JourneyRideStop(
            stationId: fixtureOriginStationId,
            plannedArrivalTime: null,
            plannedDepartureTime: at(2),
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
          JourneyRideStop(
            stationId: 'st-songhyeon',
            plannedArrivalTime: at(10),
            plannedDepartureTime: null,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
        ],
      ),
      const JourneyExitLeg(fromStationId: 'st-songhyeon', durationSeconds: 60),
    ],
    fare: const JourneyFare(
      status: JourneyFareStatus.unavailable,
      sourceSnapshotIds: <String>[],
    ),
    alternativeCategories: const [JourneyAlternativeCategory.fastest],
  );
}

void main() {
  testWidgets('경로 상세는 ko/en/ja/zh 언어 전환에 따라 출발·환승·방면·중간정차·도착 역명과 공유 문구를 표시한다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(412, 1600);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final db = await _createLocalizedCatalog();
    addTearDown(db.close);
    final stationRepo = DriftStationRepository(database: db);
    final now = DateTime.utc(2026, 12, 29);
    final journeyRepo = FixtureJourneyRepository(now: now);
    final shared = <String>[];
    final localeNotifier = ValueNotifier<Locale>(const Locale('ko'));
    addTearDown(localeNotifier.dispose);

    await tester.pumpWidget(
      ValueListenableBuilder<Locale>(
        valueListenable: localeNotifier,
        builder: (context, locale, _) => MaterialApp(
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Builder(
            builder: (context) => Scaffold(
              body: JourneySearchScreen(
                repository: journeyRepo,
                attestor: const FixtureIntegrityAttestor(),
                draft: _localizedDraft(),
                mobilityType: 'STANDARD',
                onShellBackToHome: () {},
                journeyNow: () => now,
                autoSearchOnReady: true,
                stationNameResolver: journeyAlarmStationNameResolver(
                  stationRepo,
                  l10n: context.l10n,
                ),
                stationNamesResolver: journeyAlarmStationNamesResolver(
                  stationRepo,
                  l10n: context.l10n,
                ),
                shareInvoker: (text, _) async => shared.add(text),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    const cases =
        <
          ({
            Locale locale,
            String origin,
            String transfer,
            String destination,
            String direction2,
            String intermediate,
            String shareArrow,
          })
        >[
          (
            locale: Locale('ko'),
            origin: '강남역',
            transfer: '교대',
            destination: '양재역',
            direction2: '교대역 방면',
            intermediate: '종합운동장역',
            shareArrow: '강남역 → 양재역',
          ),
          (
            locale: Locale('en'),
            origin: 'Gangnam Station',
            transfer: 'Gyodae',
            destination: 'Yangjae Station',
            direction2: 'To Gyodae Station',
            intermediate: 'Sports Complex Station',
            shareArrow: 'Gangnam Station → Yangjae Station',
          ),
          (
            locale: Locale('ja'),
            origin: 'カンナム駅',
            transfer: 'キョデ',
            destination: 'ヤンジェ駅',
            direction2: 'キョデ駅方面',
            intermediate: '総合運動場駅',
            shareArrow: 'カンナム駅 → ヤンジェ駅',
          ),
          (
            locale: Locale('zh'),
            origin: '江南站',
            transfer: '教大',
            destination: '良才站',
            direction2: '开往教大站方向',
            intermediate: '综合运动场站',
            shareArrow: '江南站 → 良才站',
          ),
        ];

    for (final c in cases) {
      localeNotifier.value = c.locale;
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('selected-journey-detail')),
        findsOneWidget,
        reason: '${c.locale.languageCode} detail must be rendered',
      );

      expect(
        find.text(c.origin),
        findsWidgets,
        reason: '${c.locale.languageCode} origin',
      );
      expect(
        find.text(c.destination),
        findsWidgets,
        reason: '${c.locale.languageCode} destination',
      );
      expect(
        find.textContaining(c.transfer),
        findsWidgets,
        reason: '${c.locale.languageCode} transfer',
      );
      expect(
        find.textContaining(c.direction2),
        findsWidgets,
        reason: '${c.locale.languageCode} direction',
      );

      // 중간 정차역 목록을 펼쳐 경유 역명 번역까지 확인한다.
      final stopToggle = find.byKey(const Key('journey-ride-stops-toggle-1'));
      if (stopToggle.evaluate().isNotEmpty &&
          find.text(c.intermediate).evaluate().isEmpty) {
        await tester.ensureVisible(stopToggle);
        await tester.tap(stopToggle);
        await tester.pumpAndSettle();
      }
      expect(
        find.text(c.intermediate),
        findsWidgets,
        reason: '${c.locale.languageCode} intermediate stop',
      );

      final shareLabel = lookupAppLocalizations(c.locale).journeyShare;
      final shareButton = find.widgetWithText(OutlinedButton, shareLabel);
      await tester.ensureVisible(shareButton);
      await tester.tap(shareButton);
      await tester.pump();
      expect(
        shared.last,
        contains(c.shareArrow),
        reason: '${c.locale.languageCode} share text',
      );
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('경로 상세에서 일본어·중국어 역명이 비어 있으면 임의 번역 없이 한국어로 폴백한다', (tester) async {
    tester.view.physicalSize = const Size(412, 1200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final db = await _createLocalizedCatalog();
    addTearDown(db.close);
    final stationRepo = DriftStationRepository(database: db);
    final now = DateTime.utc(2026, 12, 29);
    final journeyRepo = FixtureJourneyRepository(
      now: now,
      journeys: [_songhyeonFallbackJourney(now)],
    );

    for (final locale in const [Locale('ja'), Locale('zh')]) {
      await tester.pumpWidget(
        MaterialApp(
          key: ValueKey('fallback-${locale.languageCode}'),
          locale: locale,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Builder(
            builder: (context) => Scaffold(
              body: JourneySearchScreen(
                repository: journeyRepo,
                attestor: const FixtureIntegrityAttestor(),
                draft: _localizedDraft(missingTranslationDestination: true),
                mobilityType: 'STANDARD',
                onShellBackToHome: () {},
                journeyNow: () => now,
                autoSearchOnReady: true,
                stationNameResolver: journeyAlarmStationNameResolver(
                  stationRepo,
                  l10n: context.l10n,
                ),
                stationNamesResolver: journeyAlarmStationNamesResolver(
                  stationRepo,
                  l10n: context.l10n,
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('selected-journey-detail')),
        findsOneWidget,
        reason: '${locale.languageCode} fallback detail must be rendered',
      );

      expect(
        find.text('송현역'),
        findsWidgets,
        reason: '${locale.languageCode} must fall back to Korean 송현역',
      );
      expect(find.textContaining('Songhyeon'), findsNothing);
      expect(tester.takeException(), isNull);
    }
  });
}
