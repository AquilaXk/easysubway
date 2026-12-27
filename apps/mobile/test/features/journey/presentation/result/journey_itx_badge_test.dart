import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_timeline.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Journey _itxJourney({
  String lineId = itxCheongchunLineId,
  JourneyServicePattern servicePattern = JourneyServicePattern.express,
  JourneyServiceClass? serviceClass,
}) {
  final departure = DateTime.utc(2026, 12, 21, 23, 50);
  final arrival = DateTime.utc(2026, 12, 22, 1, 8);
  return Journey(
    journeyId: 'journey-itx',
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: departure,
    plannedArrivalTime: arrival,
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: 4680,
    transferCount: 0,
    walkingDistanceMeters: 0,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: false,
      reasonCodes: <String>[],
    ),
    legs: <JourneyLeg>[
      JourneyRideLeg(
        lineId: lineId,
        tripId: 'route-line-54a7b980b7c3-up-2007-8',
        directionStationId: 'st-chuncheon',
        fromStationId: 'st-yongsan',
        toStationId: 'st-chuncheon',
        plannedDepartureTime: departure,
        plannedArrivalTime: arrival,
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: servicePattern,
        serviceClass: serviceClass,
        stops: <JourneyRideStop>[
          JourneyRideStop(
            stationId: 'st-yongsan',
            plannedArrivalTime: null,
            plannedDepartureTime: departure,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
          JourneyRideStop(
            stationId: 'st-chuncheon',
            plannedArrivalTime: arrival,
            plannedDepartureTime: null,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
        ],
      ),
    ],
    fare: const JourneyFare(
      status: JourneyFareStatus.unavailable,
      sourceSnapshotIds: <String>[],
    ),
  );
}

void main() {
  testWidgets('경춘선 EXPRESS 승차는 급행 대신 ITX-청춘 배지와 낭독 문구로 표시한다', (tester) async {
    final viewModel = JourneyResultViewModel.fromJourney(
      _itxJourney(),
      stationName: (id) => switch (id) {
        'st-yongsan' => '용산',
        'st-chuncheon' => '춘천',
        _ => id,
      },
    );
    final semantics = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: SingleChildScrollView(
              child: JourneyTimeline(
                nodes: viewModel.timeline,
                isRideExpanded: (_) => false,
                onToggleRide: (_) {},
                boardingExtras: (_) => const SizedBox.shrink(),
                alightingExtras: (_) => const SizedBox.shrink(),
                transferExtras: (_) => const SizedBox.shrink(),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('servicePatternItxCheongchunBadge')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('servicePatternExpressBadge')), findsNothing);
      expect(find.text('ITX-청춘'), findsOneWidget);
      expect(find.text('급행'), findsNothing);
      expect(
        find.bySemanticsLabel(
          RegExp(r'^경춘선 ITX-청춘 춘천역 방면 탑승, 08:50 출발, 1개 역 이동, 78분$'),
        ),
        findsOneWidget,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('ITX-청춘 배지와 낭독 문구가 4개 로케일로 번역된다', (tester) async {
    const cases = <(Locale, String)>[
      (Locale('ko'), 'ITX-청춘'),
      (Locale('en'), 'ITX-Cheongchun'),
      (Locale('ja'), 'ITX-青春'),
      (Locale('zh'), 'ITX-青春'),
    ];
    for (final (locale, expectedLabel) in cases) {
      final l10n = lookupAppLocalizations(locale);
      final viewModel = JourneyResultViewModel.fromJourney(
        _itxJourney(),
        stationName: (id) => switch (id) {
          'st-yongsan' => '용산',
          'st-chuncheon' => '춘천',
          _ => id,
        },
        l10n: l10n,
      );
      final semantics = tester.ensureSemantics();
      try {
        await tester.pumpWidget(
          MaterialApp(
            locale: locale,
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Scaffold(
              body: SingleChildScrollView(
                child: JourneyTimeline(
                  nodes: viewModel.timeline,
                  isRideExpanded: (_) => false,
                  onToggleRide: (_) {},
                  boardingExtras: (_) => const SizedBox.shrink(),
                  alightingExtras: (_) => const SizedBox.shrink(),
                  transferExtras: (_) => const SizedBox.shrink(),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('servicePatternItxCheongchunBadge')),
          findsOneWidget,
        );
        expect(find.text(expectedLabel), findsOneWidget);
        expect(
          find.bySemanticsLabel(RegExp(RegExp.escape(expectedLabel))),
          findsOneWidget,
        );
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    }
  });

  test(
    '서버 serviceClass가 있으면 lineId 추론보다 우선하며 JSON 직렬화 왕복과 Fail-Closed를 유지한다',
    () {
      final explicitItx = _itxJourney(
        lineId: 'seoul-2',
        servicePattern: JourneyServicePattern.local,
        serviceClass: JourneyServiceClass.itxCheongchun,
      );
      final explicitSubway = _itxJourney(
        lineId: itxCheongchunLineId,
        servicePattern: JourneyServicePattern.express,
        serviceClass: JourneyServiceClass.subway,
      );
      final legacyItx = _itxJourney();

      final itxLeg = explicitItx.legs.single as JourneyRideLeg;
      final subwayLeg = explicitSubway.legs.single as JourneyRideLeg;
      final legacyLeg = legacyItx.legs.single as JourneyRideLeg;

      expect(isItxCheongchunRideLeg(itxLeg), isTrue);
      expect(isItxCheongchunRideLeg(subwayLeg), isFalse);
      expect(isItxCheongchunRideLeg(legacyLeg), isTrue);

      final itxJson = itxLeg.toJson();
      expect(itxJson['serviceClass'], 'ITX_CHEONGCHUN');
      expect(
        JourneyRideLeg.fromJson(itxJson).serviceClass,
        JourneyServiceClass.itxCheongchun,
      );

      final subwayJson = subwayLeg.toJson();
      expect(subwayJson['serviceClass'], 'SUBWAY');
      expect(
        JourneyRideLeg.fromJson(subwayJson).serviceClass,
        JourneyServiceClass.subway,
      );

      final legacyJson = legacyLeg.toJson();
      expect(legacyJson.containsKey('serviceClass'), isFalse);
      expect(JourneyRideLeg.fromJson(legacyJson).serviceClass, isNull);

      expect(
        () => JourneyRideLeg.fromJson({...legacyJson, 'serviceClass': null}),
        throwsFormatException,
      );
      expect(
        () => JourneyRideLeg.fromJson({...legacyJson, 'serviceClass': 'KTX'}),
        throwsFormatException,
      );
    },
  );
}
