import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_widgets.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/korean_test_font.dart';

JourneyResultSummary _sampleSummary() {
  final journey = Journey(
    journeyId: 'j-fare-divider',
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: DateTime.utc(2027, 1, 2, 14, 55), // 23:55 KST
    plannedArrivalTime: DateTime.utc(2027, 1, 2, 15, 20), // 00:20 KST
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: 25 * 60,
    transferCount: 1,
    walkingDistanceMeters: 180,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: false,
      reasonCodes: <String>[],
    ),
    fare: const JourneyFare(
      status: JourneyFareStatus.available,
      adultCardWon: 1550,
      adultCashWon: 1650,
      sourceSnapshotIds: <String>['fare-1'],
    ),
    legs: const <JourneyLeg>[
      JourneyEntryLeg(fromStationId: 'origin', durationSeconds: 120),
    ],
  );
  return JourneyResultViewModel.fromJourney(
    journey,
    stationName: (id) => id,
  ).summary;
}

Future<void> _pumpSummary(
  WidgetTester tester, {
  required double width,
  required double textScale,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: ThemeData(fontFamily: koreanTestFontFamily),
      home: MediaQuery(
        data: MediaQueryData(
          size: Size(width, 400),
          textScaler: TextScaler.linear(textScale),
        ),
        child: Scaffold(
          body: SizedBox(
            width: width,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: JourneyResultSummaryView(
                summary: _sampleSummary(),
                showStairStatus: false,
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(loadKoreanTestFont);

  testWidgets('1.0x 기본 배율에서는 시간과 운임이 한 줄에 놓이고 구분선을 표시한다', (tester) async {
    await _pumpSummary(tester, width: 360, textScale: 1.0);

    final summaryFinder = find.byKey(const Key('journey-summary'));
    final timeFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('오후 11:55 - 오전 12:20'),
    );
    final fareFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('카드 1,550원'),
    );
    final dividerFinder = find.descendant(
      of: summaryFinder,
      matching: find.byType(VerticalDivider),
    );

    expect(timeFinder, findsOneWidget);
    expect(fareFinder, findsOneWidget);
    expect(dividerFinder, findsOneWidget);

    final timeRect = tester.getRect(timeFinder);
    final dividerRect = tester.getRect(dividerFinder);
    final fareRect = tester.getRect(fareFinder);
    expect(dividerRect.left, greaterThan(timeRect.right));
    expect(fareRect.left, greaterThan(dividerRect.right));
    expect((fareRect.top - timeRect.top).abs(), lessThan(4));
  });

  testWidgets('2.0x 큰 글씨에서 운임이 다음 줄로 내려가면 구분선 조각을 남기지 않고 왼쪽 정렬한다', (
    tester,
  ) async {
    await _pumpSummary(tester, width: 360, textScale: 2.0);

    final summaryFinder = find.byKey(const Key('journey-summary'));
    final timeFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('오후 11:55 - 오전 12:20'),
    );
    final fareFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('카드 1,550원'),
    );
    final dividerFinder = find.descendant(
      of: summaryFinder,
      matching: find.byType(VerticalDivider),
    );

    expect(timeFinder, findsOneWidget);
    expect(fareFinder, findsOneWidget);
    expect(dividerFinder, findsNothing);

    final timeRect = tester.getRect(timeFinder);
    final fareRect = tester.getRect(fareFinder);
    expect(fareRect.top, greaterThanOrEqualTo(timeRect.bottom));
    expect((fareRect.left - timeRect.left).abs(), lessThan(0.5));
  });

  testWidgets('좁은 폭에서 시간도 2줄로 줄바꿈되고 운임이 마지막 시간과 같은 줄에 들어가면 구분선을 유지한다', (
    tester,
  ) async {
    // 2.0x에서 '오후 11:55 - 오전 12:20'은 320dp 폭에 못 들어가 2줄로 나뉘고,
    // 둘째 줄 '오전 12:20' + '|' + '카드 1,550원'은 함께 들어간다.
    await _pumpSummary(tester, width: 320, textScale: 2.0);

    final summaryFinder = find.byKey(const Key('journey-summary'));
    final arrivalFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('오전\u00A012:20'),
    );
    final fareFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('카드 1,550원'),
    );
    final dividerFinder = find.descendant(
      of: summaryFinder,
      matching: find.byType(VerticalDivider),
    );

    expect(arrivalFinder, findsOneWidget);
    expect(fareFinder, findsOneWidget);
    final arrivalRect = tester.getRect(arrivalFinder);
    final fareRect = tester.getRect(fareFinder);
    if ((fareRect.top - arrivalRect.top).abs() < 4) {
      expect(dividerFinder, findsOneWidget);
      final dividerRect = tester.getRect(dividerFinder);
      expect(dividerRect.left, greaterThan(arrivalRect.right));
      expect(fareRect.left, greaterThan(dividerRect.right));
    } else {
      expect(dividerFinder, findsNothing);
      expect((fareRect.left - arrivalRect.left).abs(), lessThan(0.5));
    }
  });

  testWidgets('아주 좁은 폭에서 시간 2줄 아래에 운임이 단독 3줄로 내려가면 구분선을 생략한다', (tester) async {
    await _pumpSummary(tester, width: 220, textScale: 2.0);

    final summaryFinder = find.byKey(const Key('journey-summary'));
    final arrivalFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('오전\u00A012:20'),
    );
    final fareFinder = find.descendant(
      of: summaryFinder,
      matching: find.text('카드 1,550원'),
    );
    final dividerFinder = find.descendant(
      of: summaryFinder,
      matching: find.byType(VerticalDivider),
    );

    expect(arrivalFinder, findsOneWidget);
    expect(fareFinder, findsOneWidget);
    expect(dividerFinder, findsNothing);

    final arrivalRect = tester.getRect(arrivalFinder);
    final fareRect = tester.getRect(fareFinder);
    expect(fareRect.top, greaterThanOrEqualTo(arrivalRect.bottom));
    expect((fareRect.left - arrivalRect.left).abs(), lessThan(0.5));
  });
}
