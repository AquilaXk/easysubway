import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/journey/application/journey_search_controller.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_candidate_cards.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_last_train_warning.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_widgets.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/journey_result_fixture.dart';
import '../../../../user_copy_guard.dart';

DateTime _kst(
  int year,
  int month,
  int day,
  int hour,
  int minute, [
  int sec = 0,
]) => DateTime.utc(
  year,
  month,
  day,
  hour,
  minute,
  sec,
).subtract(const Duration(hours: 9));

Journey _journey({
  required String id,
  required DateTime departure,
  int durationMinutes = 20,
  int adultCardWon = 1450,
}) {
  final rideStart = departure.add(const Duration(minutes: 2));
  final arrival = departure.add(Duration(minutes: durationMinutes));
  return Journey(
    journeyId: id,
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: departure,
    plannedArrivalTime: arrival,
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: durationMinutes * 60,
    transferCount: 0,
    walkingDistanceMeters: 120,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: true,
      reasonCodes: <String>[],
    ),
    legs: [
      const JourneyEntryLeg(fromStationId: 'st-gangnam', durationSeconds: 120),
      JourneyRideLeg(
        lineId: 'line-2',
        tripId: 'trip-$id',
        directionStationId: 'st-gyodae',
        fromStationId: 'st-gangnam',
        toStationId: 'st-gyodae',
        plannedDepartureTime: rideStart,
        plannedArrivalTime: arrival.subtract(const Duration(minutes: 1)),
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: JourneyServicePattern.local,
        stops: [
          JourneyRideStop(
            stationId: 'st-gangnam',
            plannedArrivalTime: rideStart,
            plannedDepartureTime: rideStart,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
          JourneyRideStop(
            stationId: 'st-gyodae',
            plannedArrivalTime: arrival.subtract(const Duration(minutes: 1)),
            plannedDepartureTime: arrival.subtract(const Duration(minutes: 1)),
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
        ],
      ),
      const JourneyExitLeg(fromStationId: 'st-gyodae', durationSeconds: 60),
    ],
    fare: JourneyFare(
      status: JourneyFareStatus.available,
      adultCardWon: adultCardWon,
      adultCashWon: adultCardWon + 100,
      sourceSnapshotIds: const <String>['fare-1'],
    ),
    alternativeCategories: const [JourneyAlternativeCategory.fastest],
  );
}

void main() {
  group('warningTier 4단계·신선도·기준 불명 분리', () {
    final freshInfo = JourneyLastConnectionInfo(
      serviceDate: '2026-10-23', // 금요일
      latestFeasibleDeparture: _kst(2026, 10, 23, 23, 55),
      lastConnectionJourneyId: 'j-last',
      calculatedAt: _kst(2026, 10, 23, 23, 40),
      validUntil: _kst(2026, 10, 23, 23, 45),
      scheduleBasis: JourneyLastTrainScheduleBasis.regularOnly,
    );

    test('normal/tight/critical 단계와 인라인 배지 표시 규칙을 분리한다', () {
      final normal = evaluateJourneyLastTrainWarning(
        lastConnection: freshInfo,
        referenceTime: _kst(2026, 10, 23, 23, 15),
        observedAt: _kst(2026, 10, 23, 23, 41),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 20),
        responseServiceDate: '2026-10-23',
      );
      expect(normal, isNotNull);
      expect(normal!.tier, JourneyLastTrainWarningTier.normal);
      expect(normal.showsInlineBadge, isFalse);
      expect(normal.scheduleBasis, JourneyLastTrainScheduleBasis.regularOnly);

      final tight = evaluateJourneyLastTrainWarning(
        lastConnection: freshInfo,
        referenceTime: _kst(2026, 10, 23, 23, 40),
        observedAt: _kst(2026, 10, 23, 23, 41),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 43),
        responseServiceDate: '2026-10-23',
      );
      expect(tight, isNotNull);
      expect(tight!.tier, JourneyLastTrainWarningTier.tight);
      expect(tight.showsInlineBadge, isTrue);

      final critical = evaluateJourneyLastTrainWarning(
        lastConnection: freshInfo,
        referenceTime: _kst(2026, 10, 23, 23, 45),
        observedAt: _kst(2026, 10, 23, 23, 44),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 48),
        responseServiceDate: '2026-10-23',
      );
      expect(critical, isNotNull);
      expect(critical!.tier, JourneyLastTrainWarningTier.critical);
      expect(critical.showsInlineBadge, isTrue);
    });

    test('신선도 만료·갱신 경과는 여유/긴급과 섞지 않고 uncertain으로 분리한다', () {
      // 여유 시간(45분)이어도 validUntil 만료면 normal이 아니라 uncertain이다.
      final staleOtherwiseNormal = evaluateJourneyLastTrainWarning(
        lastConnection: freshInfo,
        referenceTime: _kst(2026, 10, 23, 23, 10),
        observedAt: _kst(2026, 10, 23, 23, 46), // validUntil(23:45) 초과
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 15),
        responseServiceDate: '2026-10-23',
      );
      expect(staleOtherwiseNormal, isNotNull);
      expect(staleOtherwiseNormal!.tier, JourneyLastTrainWarningTier.uncertain);
      expect(
        staleOtherwiseNormal.uncertaintyReason,
        JourneyLastTrainUncertaintyReason.staleData,
      );
      expect(staleOtherwiseNormal.showsInlineBadge, isTrue);

      // 5분 남았어도 validUntil 만료면 critical이 아니라 uncertain이다.
      final staleOtherwiseCritical = evaluateJourneyLastTrainWarning(
        lastConnection: freshInfo,
        referenceTime: _kst(2026, 10, 23, 23, 50),
        observedAt: _kst(2026, 10, 23, 23, 50),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 52),
        responseServiceDate: '2026-10-23',
      );
      expect(
        staleOtherwiseCritical!.tier,
        JourneyLastTrainWarningTier.uncertain,
      );
      expect(
        staleOtherwiseCritical.uncertaintyReason,
        JourneyLastTrainUncertaintyReason.staleData,
      );
    });

    test('운행일 형식 오류·심야 조회 불가는 uncertain으로 분리한다', () {
      final unknownBasis = evaluateJourneyLastTrainWarning(
        lastConnection: JourneyLastConnectionInfo(
          serviceDate: 'invalid-date',
          latestFeasibleDeparture: _kst(2026, 10, 23, 23, 55),
          lastConnectionJourneyId: 'j-last',
        ),
        referenceTime: _kst(2026, 10, 23, 23, 45),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 48),
        responseServiceDate: 'invalid-date',
      );
      expect(unknownBasis, isNotNull);
      expect(unknownBasis!.tier, JourneyLastTrainWarningTier.uncertain);
      expect(
        unknownBasis.uncertaintyReason,
        JourneyLastTrainUncertaintyReason.unknownBasis,
      );
      expect(unknownBasis.scheduleBasis, isNull);

      final unavailable = evaluateJourneyLastTrainWarning(
        lastConnection: null,
        checkStatus: JourneyLastConnectionCheckStatus.unavailable,
        referenceTime: _kst(2026, 10, 23, 23, 45),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 48),
        responseServiceDate: '2026-10-23',
      );
      expect(unavailable, isNotNull);
      expect(unavailable!.tier, JourneyLastTrainWarningTier.uncertain);
      expect(
        unavailable.uncertaintyReason,
        JourneyLastTrainUncertaintyReason.lastConnectionUnavailable,
      );
      expect(unavailable.showsInlineBadge, isTrue);
    });

    test('조정 가능한 임계치 설정(JourneyLastTrainWarningConfig)을 반영한다', () {
      const customConfig = JourneyLastTrainWarningConfig(
        tightThreshold: Duration(minutes: 45),
        criticalThreshold: Duration(minutes: 15),
        maxFreshnessAge: Duration(minutes: 3),
      );
      final info = JourneyLastConnectionInfo(
        serviceDate: '2026-10-23',
        latestFeasibleDeparture: _kst(2026, 10, 23, 23, 55),
        lastConnectionJourneyId: 'j-last',
        calculatedAt: _kst(2026, 10, 23, 23, 15),
        validUntil: _kst(2026, 10, 23, 23, 25),
      );

      final at40 = evaluateJourneyLastTrainWarning(
        lastConnection: info,
        referenceTime: _kst(2026, 10, 23, 23, 15),
        observedAt: _kst(2026, 10, 23, 23, 16),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 18),
        responseServiceDate: '2026-10-23',
        config: customConfig,
      );
      expect(at40!.tier, JourneyLastTrainWarningTier.tight);

      final at12 = evaluateJourneyLastTrainWarning(
        lastConnection: info,
        referenceTime: _kst(2026, 10, 23, 23, 43),
        observedAt: _kst(2026, 10, 23, 23, 16),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 45),
        responseServiceDate: '2026-10-23',
        config: customConfig,
      );
      expect(at12!.tier, JourneyLastTrainWarningTier.critical);

      // calculatedAt 4분 경과 > maxFreshnessAge(3분) -> uncertain
      final agedOut = evaluateJourneyLastTrainWarning(
        lastConnection: info,
        referenceTime: _kst(2026, 10, 23, 23, 43),
        observedAt: _kst(2026, 10, 23, 23, 19),
        selectedJourneyDeparture: _kst(2026, 10, 23, 23, 45),
        responseServiceDate: '2026-10-23',
        config: customConfig,
      );
      expect(agedOut!.tier, JourneyLastTrainWarningTier.uncertain);
      expect(
        agedOut.uncertaintyReason,
        JourneyLastTrainUncertaintyReason.staleData,
      );
    });
  });

  group('scheduleBasis 3종 결정 및 임시 연장 추정 금지', () {
    test(
      '평일·토요일·연말(12/31)도 피드 없으면 regular_only, 일요일·공휴일 캘린더는 holiday_verified',
      () {
        expect(
          resolveJourneyLastTrainScheduleBasis(serviceDate: '2026-10-23'),
          JourneyLastTrainScheduleBasis.regularOnly,
        );
        expect(
          resolveJourneyLastTrainScheduleBasis(serviceDate: '2026-12-31'),
          JourneyLastTrainScheduleBasis.regularOnly,
        );
        expect(
          resolveJourneyLastTrainScheduleBasis(
            serviceDate: '2026-10-11',
          ), // 일요일
          JourneyLastTrainScheduleBasis.holidayVerified,
        );
        expect(
          resolveJourneyLastTrainScheduleBasis(
            serviceDate: '2026-10-09',
            isHolidayCalendarDay: true,
          ),
          JourneyLastTrainScheduleBasis.holidayVerified,
        );
        expect(
          resolveJourneyLastTrainScheduleBasis(
            serviceDate: '2026-12-31',
            hasVerifiedSpecialOverrideFeed: true,
          ),
          JourneyLastTrainScheduleBasis.specialOverride,
        );
        expect(
          resolveJourneyLastTrainScheduleBasis(serviceDate: '2026-02-30'),
          isNull,
        );
        expect(
          JourneyLastTrainScheduleBasis.regularOnly.wireValue,
          'regular_only',
        );
        expect(
          JourneyLastTrainScheduleBasis.holidayVerified.wireValue,
          'holiday_verified',
        );
        expect(
          JourneyLastTrainScheduleBasis.specialOverride.wireValue,
          'special_override',
        );
      },
    );

    test(
      '4개 언어(ko/en/ja/zh)에서 uncertain 사유별 문구와 scheduleBasis 3종 문구가 정합하다',
      () {
        const locales = [
          Locale('ko'),
          Locale('en'),
          Locale('ja'),
          Locale('zh'),
        ];
        for (final locale in locales) {
          final l10n = lookupAppLocalizations(locale);
          for (final basis in JourneyLastTrainScheduleBasis.values) {
            final label = journeyLastTrainScheduleBasisLabel(basis, l10n: l10n);
            expect(label.trim(), isNotEmpty);
          }
          final stale = evaluateJourneyLastTrainWarning(
            lastConnection: JourneyLastConnectionInfo(
              serviceDate: '2026-10-23',
              latestFeasibleDeparture: _kst(2026, 10, 23, 23, 55),
              lastConnectionJourneyId: 'j-last',
              calculatedAt: _kst(2026, 10, 23, 23, 0),
              validUntil: _kst(2026, 10, 23, 23, 5),
            ),
            referenceTime: _kst(2026, 10, 23, 23, 50),
            observedAt: _kst(2026, 10, 23, 23, 50),
            selectedJourneyDeparture: _kst(2026, 10, 23, 23, 52),
            responseServiceDate: '2026-10-23',
            l10n: l10n,
          );
          expect(stale!.tier, JourneyLastTrainWarningTier.uncertain);
          expect(stale.badgeLabel!.trim(), isNotEmpty);
          expect(stale.scheduleBasisLabel!.trim(), isNotEmpty);
          expect(stale.semanticsLabel.trim(), isNotEmpty);

          final unknown = evaluateJourneyLastTrainWarning(
            lastConnection: JourneyLastConnectionInfo(
              serviceDate: 'invalid',
              latestFeasibleDeparture: _kst(2026, 10, 23, 23, 55),
              lastConnectionJourneyId: 'j-last',
            ),
            referenceTime: _kst(2026, 10, 23, 23, 50),
            selectedJourneyDeparture: _kst(2026, 10, 23, 23, 52),
            responseServiceDate: 'invalid',
            l10n: l10n,
          );
          expect(unknown!.tier, JourneyLastTrainWarningTier.uncertain);
          expect(unknown.badgeLabel!.trim(), isNotEmpty);
          expect(unknown.semanticsLabel.trim(), isNotEmpty);

          final unavailable = evaluateJourneyLastTrainWarning(
            lastConnection: null,
            checkStatus: JourneyLastConnectionCheckStatus.unavailable,
            referenceTime: _kst(2026, 10, 23, 23, 50),
            selectedJourneyDeparture: _kst(2026, 10, 23, 23, 52),
            responseServiceDate: '2026-10-23',
            l10n: l10n,
          );
          expect(unavailable!.tier, JourneyLastTrainWarningTier.uncertain);
          expect(unavailable.badgeLabel!.trim(), isNotEmpty);
          expect(unavailable.semanticsLabel.trim(), isNotEmpty);
          expect(stale.semanticsLabel, isNot(equals(unknown.semanticsLabel)));
          expect(
            stale.semanticsLabel,
            isNot(equals(unavailable.semanticsLabel)),
          );
        }
      },
    );
  });

  group('JourneySearchController lastConnectionStatus 전이 검증', () {
    test(
      '주간은 notApplicable, 심야 성공은 verified(calculatedAt/validUntil/basis 포함), 심야 실패·경유지는 unavailable이다',
      () async {
        // 1) 주간 -> notApplicable
        final dayNow = _kst(2026, 10, 23, 14, 0);
        final dayRepo = FixtureJourneyRepository(
          now: dayNow,
          journeys: [
            _journey(id: 'j-day', departure: _kst(2026, 10, 23, 14, 5)),
          ],
          serviceDate: '2026-10-23',
          enableProfile: true,
        );
        final dayController = JourneySearchController(
          repository: dayRepo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => dayNow,
        );
        addTearDown(dayController.dispose);
        await dayController.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-gyodae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        expect(
          dayController.state.lastConnectionStatus,
          JourneyLastConnectionCheckStatus.notApplicable,
        );

        // 2) 심야 성공 -> verified + calculatedAt/validUntil/scheduleBasis 기록
        final nightNow = _kst(2026, 10, 11, 23, 20); // 일요일 -> holidayVerified
        final okRepo = FixtureJourneyRepository(
          now: nightNow,
          journeys: [
            _journey(id: 'j-n1', departure: _kst(2026, 10, 11, 23, 22)),
          ],
          serviceDate: '2026-10-11',
          enableProfile: true,
          profileJourneysResult: [
            _journey(id: 'j-last', departure: _kst(2026, 10, 11, 23, 25)),
          ],
        );
        final okController = JourneySearchController(
          repository: okRepo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => nightNow,
        );
        addTearDown(okController.dispose);
        await okController.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-gyodae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        await okController.pendingLastConnectionCheck;
        expect(
          okController.state.lastConnectionStatus,
          JourneyLastConnectionCheckStatus.verified,
        );
        expect(okController.state.lastConnection?.calculatedAt, nightNow);
        expect(
          okController.state.lastConnection?.validUntil,
          nightNow.add(const Duration(minutes: 5)),
        );
        expect(
          okController.state.lastConnection?.scheduleBasis,
          JourneyLastTrainScheduleBasis.holidayVerified,
        );

        // 3) 심야 실패 -> unavailable
        final failRepo = FixtureJourneyRepository(
          now: nightNow,
          journeys: [
            _journey(id: 'j-n2', departure: _kst(2026, 10, 11, 23, 22)),
          ],
          serviceDate: '2026-10-11',
          enableProfile: true,
          profileError: const JourneyTransportFailure(
            JourneyOperation.profileJourneys,
            'timeout',
          ),
        );
        final failController = JourneySearchController(
          repository: failRepo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => nightNow,
        );
        addTearDown(failController.dispose);
        await failController.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-gyodae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        await failController.pendingLastConnectionCheck;
        expect(
          failController.state.lastConnectionStatus,
          JourneyLastConnectionCheckStatus.unavailable,
        );
        expect(failController.state.lastConnection, isNull);

        // 4) 심야 경유지 -> 프로필 요청 생략 + unavailable
        final viaRepo = FixtureJourneyRepository(
          now: nightNow,
          journeys: [
            _journey(id: 'j-v1', departure: _kst(2026, 10, 11, 23, 22)),
          ],
          serviceDate: '2026-10-11',
          enableProfile: true,
        );
        final viaController = JourneySearchController(
          repository: viaRepo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => nightNow,
        );
        addTearDown(viaController.dispose);
        await viaController.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-gyodae',
            viaStationId: 'st-yangjae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        expect(viaRepo.profileRequests, isEmpty);
        expect(
          viaController.state.lastConnectionStatus,
          JourneyLastConnectionCheckStatus.unavailable,
        );
      },
    );
  });

  group('화면 표시 규칙: 별도 배너 없이 경로 내부 인라인 배지만 표시', () {
    void expectRouteInlineOnly(
      WidgetTester tester, {
      required bool expectSummaryBadge,
      required int expectedCandidateBadges,
    }) {
      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsNothing,
      );
      final candidateBadges = find.descendant(
        of: find.byType(JourneyCandidateCards),
        matching: find.byType(JourneyLastTrainInlineBadge),
      );
      final summaryBadges = find.descendant(
        of: find.byType(JourneyResultSummaryView),
        matching: find.byType(JourneyLastTrainInlineBadge),
      );
      final allBadges = find.byType(JourneyLastTrainInlineBadge);
      expect(candidateBadges, findsNWidgets(expectedCandidateBadges));
      expect(summaryBadges, expectSummaryBadge ? findsOneWidget : findsNothing);
      expect(
        allBadges,
        findsNWidgets(expectedCandidateBadges + (expectSummaryBadge ? 1 : 0)),
      );
      for (final element in allBadges.evaluate()) {
        final badgeFinder = find.byElementPredicate((e) => e == element);
        expect(
          find.descendant(of: badgeFinder, matching: find.byType(AppSvgIcon)),
          findsOneWidget,
        );
        expect(
          find.descendant(of: badgeFinder, matching: find.byType(Text)),
          findsOneWidget,
        );
      }
    }

    Future<void> pumpAndSearch(
      WidgetTester tester, {
      required FixtureJourneyRepository repo,
      required DateTime now,
      Locale locale = const Locale('ko'),
    }) async {
      tester.view.physicalSize = const Size(411, 915) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        MaterialApp(
          locale: locale,
          supportedLocales: AppLocalizations.supportedLocales,
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          theme: ThemeData.light().copyWith(
            extensions: const [EasySubwayPalette.light],
          ),
          home: JourneySearchScreen(
            repository: repo,
            attestor: const FixtureIntegrityAttestor(),
            draft: RouteDraft(
              origin: const RouteDraftStation(
                id: 'st-gangnam',
                nameKo: '강남',
                lineId: 'line-2',
                lineName: '2호선',
              ),
              destination: const RouteDraftStation(
                id: 'st-gyodae',
                nameKo: '교대',
                lineId: 'line-2',
                lineName: '2호선',
              ),
              lastModifiedAt: now,
            ),
            mobilityType: 'STANDARD',
            onShellBackToHome: () {},
            journeyNow: () => now,
            stationNameResolver: (id) async => id == 'st-gangnam' ? '강남' : '교대',
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('journey-search-submit-button')));
      await tester.pumpAndSettle();
    }

    testWidgets('normal(45분 전)은 별도 배너와 경로 인라인 배지 모두 표시하지 않는다', (tester) async {
      final now = _kst(2026, 10, 23, 23, 10);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [
          _journey(id: 'j-1', departure: _kst(2026, 10, 23, 23, 13)),
          _journey(
            id: 'j-2',
            departure: _kst(2026, 10, 23, 23, 16),
            durationMinutes: 24,
            adultCardWon: 1650,
          ),
        ],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _journey(id: 'j-last', departure: _kst(2026, 10, 23, 23, 55)),
        ],
      );
      await pumpAndSearch(tester, repo: repo, now: now);

      expectRouteInlineOnly(
        tester,
        expectSummaryBadge: false,
        expectedCandidateBadges: 0,
      );
      expect(
        find.byKey(const Key('journey-summary-last-train-basis')),
        findsNothing,
      );
      expectNoForbiddenUserCopy(tester);
    });

    testWidgets('tight(15분 전)은 별도 배너 없이 경로 목록·요약에 warning 인라인 배지와 기준을 표시한다', (
      tester,
    ) async {
      final now = _kst(2026, 10, 23, 23, 40);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [
          _journey(id: 'j-1', departure: _kst(2026, 10, 23, 23, 43)),
          _journey(
            id: 'j-2',
            departure: _kst(2026, 10, 23, 23, 46),
            durationMinutes: 24,
          ),
        ],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _journey(id: 'j-last', departure: _kst(2026, 10, 23, 23, 55)),
        ],
      );
      await pumpAndSearch(tester, repo: repo, now: now);

      expectRouteInlineOnly(
        tester,
        expectSummaryBadge: true,
        expectedCandidateBadges: 2,
      );
      expect(
        find.byKey(const Key('journey-candidate-last-train-badge-j-1')),
        findsOneWidget,
      );
      final summaryBadge = find.byKey(
        const Key('journey-summary-last-train-badge'),
      );
      final container = tester.widget<Container>(
        find.descendant(of: summaryBadge, matching: find.byType(Container)),
      );
      final decoration = container.decoration! as ShapeDecoration;
      expect(decoration.color, EasySubwayAccessibleColors.statusWarningSurface);
      expect(find.textContaining('정규 시간표 기준'), findsOneWidget);
      expectNoForbiddenUserCopy(tester);
    });

    testWidgets('critical(5분 전)도 별도 배너 없이 경로 목록·요약에 danger 인라인 배지와 기준을 표시한다', (
      tester,
    ) async {
      final now = _kst(2026, 10, 23, 23, 50);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [
          _journey(id: 'j-1', departure: _kst(2026, 10, 23, 23, 52)),
          _journey(
            id: 'j-2',
            departure: _kst(2026, 10, 23, 23, 54),
            durationMinutes: 24,
          ),
        ],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _journey(id: 'j-last', departure: _kst(2026, 10, 23, 23, 55)),
        ],
      );
      await pumpAndSearch(tester, repo: repo, now: now);

      expectRouteInlineOnly(
        tester,
        expectSummaryBadge: true,
        expectedCandidateBadges: 2,
      );
      expect(
        find.byKey(const Key('journey-candidate-last-train-badge-j-1')),
        findsOneWidget,
      );
      final summaryBadge = find.byKey(
        const Key('journey-summary-last-train-badge'),
      );
      final container = tester.widget<Container>(
        find.descendant(of: summaryBadge, matching: find.byType(Container)),
      );
      final decoration = container.decoration! as ShapeDecoration;
      expect(decoration.color, EasySubwayAccessibleColors.statusDangerSurface);
      expect(find.text('막차 긴급 · 5분 전'), findsNWidgets(3));
      expect(find.textContaining('정규 시간표 기준'), findsOneWidget);
      expectNoForbiddenUserCopy(tester);
    });

    testWidgets(
      'uncertain(보조 막차 조회 실패)도 별도 배너 없이 경로 목록·요약에 info 인라인 배지를 표시한다',
      (tester) async {
        final now = _kst(2026, 10, 23, 23, 45);
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [
            _journey(id: 'j-1', departure: _kst(2026, 10, 23, 23, 48)),
            _journey(
              id: 'j-2',
              departure: _kst(2026, 10, 23, 23, 50),
              durationMinutes: 24,
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
          enableProfile: true,
          profileError: const JourneyTransportFailure(
            JourneyOperation.profileJourneys,
            'timeout',
          ),
        );
        await pumpAndSearch(tester, repo: repo, now: now);

        expectRouteInlineOnly(
          tester,
          expectSummaryBadge: true,
          expectedCandidateBadges: 2,
        );
        expect(
          find.byKey(const Key('journey-candidate-last-train-badge-j-1')),
          findsOneWidget,
        );
        final summaryBadge = find.byKey(
          const Key('journey-summary-last-train-badge'),
        );
        final container = tester.widget<Container>(
          find.descendant(of: summaryBadge, matching: find.byType(Container)),
        );
        final decoration = container.decoration! as ShapeDecoration;
        expect(decoration.color, EasySubwayAccessibleColors.statusInfoSurface);
        expect(find.text('막차 시각 미확인'), findsNWidgets(3));
        expect(find.text('막차 임박'), findsNothing);
        expectNoForbiddenUserCopy(tester);
      },
    );
  });
}
