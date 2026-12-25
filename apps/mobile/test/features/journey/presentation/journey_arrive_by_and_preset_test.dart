import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_profile_models.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_departure_choice.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_departure_sheet.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../support/journey_result_fixture.dart';

DateTime _kst(int day, int hour, int minute) => DateTime.utc(
  2026,
  10,
  day,
  hour,
  minute,
).subtract(const Duration(hours: 9));

final _now = _kst(24, 9, 0);

JourneyRideStop _stop(String id, DateTime at) => JourneyRideStop(
  stationId: id,
  plannedArrivalTime: at,
  plannedDepartureTime: at,
  realtimeArrivalTime: null,
  realtimeDepartureTime: null,
);

Journey _sampleJourney() => Journey(
  journeyId: 'j-1',
  status: JourneyStatus.found,
  planSource: JourneyPlanSource.serverTimetableRaptor,
  plannedDepartureTime: _kst(24, 9, 5),
  plannedArrivalTime: _kst(24, 9, 25),
  realtimeDepartureTime: null,
  realtimeArrivalTime: null,
  durationSeconds: 20 * 60,
  transferCount: 0,
  walkingDistanceMeters: 120,
  timeSource: JourneyTimeSource.timetable,
  accessibility: const JourneyAccessibility(
    result: JourneyAccessibilityResult.verified,
    stairFree: true,
    reasonCodes: <String>[],
  ),
  legs: [
    JourneyRideLeg(
      lineId: 'seoul-2',
      tripId: 'trip-2',
      directionStationId: 'st-b',
      fromStationId: 'st-a',
      toStationId: 'st-b',
      plannedDepartureTime: _kst(24, 9, 5),
      plannedArrivalTime: _kst(24, 9, 25),
      realtimeDepartureTime: null,
      realtimeArrivalTime: null,
      servicePattern: JourneyServicePattern.local,
      stops: [_stop('st-a', _kst(24, 9, 5)), _stop('st-b', _kst(24, 9, 25))],
      alightingCarDoors: const <JourneyAlightingCarDoor>[],
    ),
  ],
  fare: const JourneyFare(
    status: JourneyFareStatus.unavailable,
    sourceSnapshotIds: <String>[],
  ),
  alternativeCategories: const <JourneyAlternativeCategory>[],
);

RouteDraft _draft() => RouteDraft(
  origin: const RouteDraftStation(id: 'st-a', nameKo: '강남'),
  destination: const RouteDraftStation(id: 'st-b', nameKo: '시청'),
  lastModifiedAt: _now,
);

void main() {
  test('JourneyArriveBy는 도착 시각 라벨을 날짜·시각 규칙에 맞춰 포맷한다', () {
    final l10n = lookupAppLocalizations(const Locale('ko'));
    expect(
      journeyDepartureBarLabel(
        JourneyArriveBy(_kst(24, 9, 45)),
        _now,
        l10n: l10n,
      ),
      '오늘 09:45 도착',
    );
    expect(
      journeyDepartureBarLabel(
        JourneyArriveBy(_kst(25, 14, 15)),
        _now,
        l10n: l10n,
      ),
      '내일 14:15 도착',
    );
    expect(
      journeyDepartureBarLabel(
        JourneyArriveBy(_kst(27, 8, 5)),
        _now,
        l10n: l10n,
      ),
      '10월 27일(화) 08:05 도착',
    );
  });

  testWidgets('출발 시각 시트는 도착 시각 칩 전환과 막차→도착 시각 복귀를 지원한다', (tester) async {
    JourneyDepartureChoice? picked;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                picked = await showJourneyDepartureSheet(
                  context,
                  initial: JourneyArriveBy(_kst(24, 10, 30)),
                  now: _now,
                );
              },
              child: const Text('열기'),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('열기'));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('journey-departure-sheet-mode-arriveBy')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('journey-departure-sheet-hour')),
      findsOneWidget,
    );

    await tester.tap(
      find.byKey(const Key('journey-departure-sheet-mode-lastTrain')),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('journey-departure-sheet-hour')), findsNothing);

    await tester.tap(
      find.byKey(const Key('journey-departure-sheet-mode-arriveBy')),
    );
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('journey-departure-sheet-hour')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('journey-departure-sheet-confirm')));
    await tester.pumpAndSettle();
    expect(picked, isA<JourneyArriveBy>());
    expect((picked! as JourneyArriveBy).arrivalDeadline, _kst(24, 10, 30));
  });

  testWidgets(
    'JourneySearchScreen은 도착 시각 검색(1시간 윈도우 상한 포함), 다음열차 비활성화, 1탭 이동유형 프리셋 전환을 수행한다',
    (tester) async {
      tester.view.physicalSize = const Size(412, 920);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.reset);

      final repository = FixtureJourneyRepository(
        now: _now,
        journeys: [_sampleJourney()],
        serviceDate: '2026-10-24',
        stairFreeAlternative: null,
        enableProfile: true,
      );
      final presetChanges = <MobilityPreset>[];

      await tester.pumpWidget(
        MaterialApp(
          home: JourneySearchScreen(
            repository: repository,
            attestor: const FixtureIntegrityAttestor(),
            draft: _draft(),
            mobilityType: 'STANDARD',
            onShellBackToHome: () {},
            journeyNow: () => _now,
            stationNameResolver: (String id) async =>
                id == 'st-a' ? '강남' : '시청',
            onMobilityPresetChanged: presetChanges.add,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 1) idle 상태에서 1탭 프리셋 전환 (standard -> slow) → 콜백 호출 + 재검색 안 함
      await tester.tap(find.byKey(const Key('journey-mobility-preset-slow')));
      await tester.pumpAndSettle();
      expect(presetChanges, [MobilityPreset.slow]);
      expect(repository.profileRequests, isEmpty);

      // 2) 도착 시각 설정 (+2시간 → 1시간 윈도우로 클램프 검증)
      await tester.tap(find.byKey(const Key('journey-departure-bar-time')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('journey-departure-sheet-mode-arriveBy')),
      );
      await tester.pumpAndSettle();
      await tester.drag(
        find.byKey(const Key('journey-departure-sheet-hour')),
        const Offset(0, -88),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('journey-departure-sheet-confirm')),
      );
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(FilledButton, '경로 찾기'));
      await tester.pumpAndSettle();
      expect(repository.profileRequests, hasLength(1));
      final firstQuery = repository.profileRequests.last.temporalQuery;
      expect(firstQuery, isA<JourneyArriveByQuery>());
      final arriveBy = firstQuery as JourneyArriveByQuery;
      expect(
        arriveBy.arrivalDeadline.difference(arriveBy.earliestReadyAt),
        lessThanOrEqualTo(const Duration(hours: 1)),
      );
      expect(
        arriveBy.arrivalDeadline.difference(arriveBy.earliestReadyAt),
        greaterThan(Duration.zero),
      );
      final nextBtn = tester.widget<TextButton>(
        find.byKey(const Key('journey-departure-bar-next')),
      );
      expect(nextBtn.onPressed, isNull);

      // 3) 결과가 열린 상태에서 1탭 프리셋 전환 (slow -> stepFree) → 즉시 재검색
      await tester.tap(
        find.byKey(const Key('journey-mobility-preset-stepFree')),
      );
      await tester.pumpAndSettle();
      expect(presetChanges, [MobilityPreset.slow, MobilityPreset.stepFree]);
      expect(repository.profileRequests, hasLength(2));
      expect(
        repository.profileRequests.last.mobilityProfile,
        MobilityProfile.stepFree,
      );
      expect(
        repository.profileRequests.last.constraintMode,
        ConstraintMode.requireStepFree,
      );
      expect(repository.profileRequests.last.walkingPace, WalkingPace.standard);

      // 4) 도착 시각이 현재 시각 이하일 때도 안전한 양수 윈도우로 클램프되는지 검증
      await tester.tap(find.byKey(const Key('journey-departure-bar-time')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('journey-departure-sheet-now')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('journey-departure-bar-time')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('journey-departure-sheet-mode-arriveBy')),
      );
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('journey-departure-sheet-confirm')),
      );
      await tester.pumpAndSettle();
      expect(
        repository.profileRequests.last.temporalQuery,
        isA<JourneyArriveByQuery>(),
      );

      // 5) 외부에서 mobilityType prop이 변경되면 didUpdateWidget이 활성 프리셋을 동기화한다.
      await tester.pumpWidget(
        MaterialApp(
          home: JourneySearchScreen(
            repository: repository,
            attestor: const FixtureIntegrityAttestor(),
            draft: _draft(),
            mobilityType: 'SENIOR',
            onShellBackToHome: () {},
            journeyNow: () => _now,
            stationNameResolver: (String id) async =>
                id == 'st-a' ? '강남' : '시청',
            onMobilityPresetChanged: presetChanges.add,
          ),
        ),
      );
      await tester.pumpAndSettle();
      final slowChip = tester.widget<ChoiceChip>(
        find.byKey(const Key('journey-mobility-preset-slow')),
      );
      expect(slowChip.selected, isTrue);
    },
  );
}
