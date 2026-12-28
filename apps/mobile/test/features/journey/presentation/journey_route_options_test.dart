import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/application/journey_search_controller.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_candidate_cards.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

DateTime _kst(int hour, int minute) =>
    DateTime.utc(2026, 12, 28, hour, minute).subtract(const Duration(hours: 9));

Journey _buildJourney({
  required String id,
  required String lineId,
  required int durationMinutes,
  required int transferCount,
  required int? fareWon,
  JourneyServicePattern pattern = JourneyServicePattern.local,
  List<JourneyAlternativeCategory>? categories,
}) {
  final dep = _kst(9, 5);
  final arr = dep.add(Duration(minutes: durationMinutes));
  return Journey(
    journeyId: id,
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: dep,
    plannedArrivalTime: arr,
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: durationMinutes * 60,
    transferCount: transferCount,
    walkingDistanceMeters: 150,
    timeSource: JourneyTimeSource.timetable,
    accessibility: const JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: true,
      reasonCodes: <String>[],
    ),
    fare: fareWon == null
        ? const JourneyFare(
            status: JourneyFareStatus.unavailable,
            sourceSnapshotIds: <String>[],
          )
        : JourneyFare(
            status: JourneyFareStatus.available,
            adultCardWon: fareWon,
            adultCashWon: fareWon + 100,
            youthCardWon: fareWon,
            youthCashWon: fareWon + 100,
            childCardWon: fareWon ~/ 2,
            childCashWon: fareWon ~/ 2,
            sourceSnapshotIds: const ['fare-snap-1'],
          ),
    legs: [
      JourneyRideLeg(
        lineId: lineId,
        tripId: 'trip-$id',
        directionStationId: 'st-dest',
        fromStationId: 'st-origin',
        toStationId: 'st-dest',
        plannedDepartureTime: dep,
        plannedArrivalTime: arr,
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: pattern,
        stops: [
          JourneyRideStop(
            stationId: 'st-origin',
            plannedArrivalTime: dep,
            plannedDepartureTime: dep,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
          JourneyRideStop(
            stationId: 'st-dest',
            plannedArrivalTime: arr,
            plannedDepartureTime: arr,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
        ],
        alightingCarDoors: const <JourneyAlightingCarDoor>[],
      ),
    ],
    alternativeCategories: categories,
  );
}

class _FakeRouteOptionsRepository implements JourneyRepository {
  final List<JourneySearchRequest> searchRequests = [];
  final List<JourneyProfileRequest> profileRequests = [];
  bool rejectNextAsRouteNotFound = false;

  @override
  Future<JourneySessionResponse> issueSession(
    JourneySessionRequest request,
  ) async {
    return JourneySessionResponse(
      token: 'session-token-1',
      scope: JourneySessionScope.journeyV3,
      issuedAt: _kst(9, 0),
      expiresAt: _kst(9, 10),
    );
  }

  @override
  Future<JourneySearchSuccess> searchJourneys(
    JourneySearchRequest request, {
    required String sessionToken,
  }) async {
    searchRequests.add(request);
    if (rejectNextAsRouteNotFound) {
      final error = JourneyV3Error(
        contractVersion: JourneyErrorContractVersion.journeyErrorV1,
        requestId: request.requestId,
        code: JourneyErrorCode.routeNotFound,
        retryable: false,
        occurredAt: _kst(9, 0),
      );
      throw JourneyRejectedFailure(
        JourneyOperation.searchJourneys,
        statusCode: 422,
        error: error,
        disposition: JourneyErrorDispositions.lookup(
          JourneyOperation.searchJourneys,
          422,
          JourneyErrorCode.routeNotFound,
        ),
      );
    }

    final gtxExcluded = request.excludeLines.contains('line-8604048b6430');
    final expressExcluded = request.excludeExpress;
    final lowestFare = request.farePreference == FarePreference.lowestFare;

    final gtx = _buildJourney(
      id: 'j-gtx',
      lineId: 'line-8604048b6430',
      durationMinutes: 25,
      transferCount: 0,
      fareWon: 3450,
      pattern: JourneyServicePattern.express,
      categories: const [
        JourneyAlternativeCategory.fastest,
        JourneyAlternativeCategory.fewestTransfers,
      ],
    );
    final subway = _buildJourney(
      id: 'j-sub3',
      lineId: 'line-41a8c75ec9d8',
      durationMinutes: 38,
      transferCount: 1,
      fareWon: 1500,
      pattern: JourneyServicePattern.local,
      categories: gtxExcluded || expressExcluded
          ? const [
              JourneyAlternativeCategory.fastest,
              JourneyAlternativeCategory.fewestTransfers,
            ]
          : const <JourneyAlternativeCategory>[],
    );

    final journeys = gtxExcluded || expressExcluded
        ? <Journey>[subway]
        : lowestFare
        ? <Journey>[
            _buildJourney(
              id: 'j-sub3',
              lineId: 'line-41a8c75ec9d8',
              durationMinutes: 38,
              transferCount: 1,
              fareWon: 1500,
              pattern: JourneyServicePattern.local,
              categories: const [JourneyAlternativeCategory.fastest],
            ),
            _buildJourney(
              id: 'j-gtx',
              lineId: 'line-8604048b6430',
              durationMinutes: 25,
              transferCount: 0,
              fareWon: 3450,
              pattern: JourneyServicePattern.express,
              categories: const [JourneyAlternativeCategory.fewestTransfers],
            ),
          ]
        : <Journey>[gtx, subway];

    return JourneySearchSuccess(
      contractVersion: JourneyContractVersion.journeySearchV3,
      requestId: request.requestId,
      queryId: 'q-${searchRequests.length}',
      calculatedAt: _kst(9, 0),
      validUntil: _kst(9, 30),
      effectiveDepartureTime: _kst(9, 0),
      serviceDate: JourneyDate.parse('2026-12-28'),
      serviceTimezone: 'Asia/Seoul',
      serviceDayCutoff: '03:00',
      sourceIdentity: JourneySourceIdentity(
        routeBundleId: 'bundle-1',
        routeBundleSha256: 'a' * 64,
        timetableSnapshotId: 'tt-1',
        accessibilitySnapshotId: 'acc-1',
        realtimeSnapshotId: null,
      ),
      requestPolicy: JourneyRequestPolicy(
        timePolicy: request.timePolicy,
        walkingPace: request.walkingPace,
        mobilityProfile: request.mobilityProfile,
        constraintMode: request.constraintMode,
        maxTransfers: request.maxTransfers,
        alternativeCount: request.alternativeCount,
      ),
      journeys: journeys,
      stairFreeAlternative: const JourneyStairFreeAlternative(
        status: JourneyStairFreeAlternativeStatus.included,
        facilityStatus: JourneyStairFreeFacilityStatus.unobserved,
      ),
    );
  }

  @override
  Future<JourneyProfileSuccess> profileJourneys(
    JourneyProfileRequest request, {
    required String sessionToken,
  }) async {
    profileRequests.add(request);
    if (rejectNextAsRouteNotFound) {
      final error = JourneyV3Error(
        contractVersion: JourneyErrorContractVersion.journeyErrorV1,
        requestId: request.requestId,
        code: JourneyErrorCode.noLastConnection,
        retryable: false,
        occurredAt: _kst(9, 0),
      );
      throw JourneyRejectedFailure(
        JourneyOperation.profileJourneys,
        statusCode: 422,
        error: error,
        disposition: JourneyErrorDispositions.lookup(
          JourneyOperation.profileJourneys,
          422,
          JourneyErrorCode.noLastConnection,
        ),
      );
    }
    final journey = _buildJourney(
      id: 'j-profile-local',
      lineId: 'line-41a8c75ec9d8',
      durationMinutes: 38,
      transferCount: 1,
      fareWon: 1500,
      pattern: JourneyServicePattern.local,
    );
    return JourneyProfileSuccess(
      contractVersion: 'JOURNEY_PROFILE_V1',
      requestId: request.requestId,
      queryId: 'pq-${profileRequests.length}',
      calculatedAt: _kst(9, 0),
      validUntil: _kst(9, 30),
      temporalQuery: request.temporalQuery,
      journeys: [
        JourneyProfileJourneyCandidate(
          journeyId: journey.journeyId,
          readyAt: _kst(9, 0),
          journeyStartTime: _kst(9, 0),
          firstBoardingTime: _kst(9, 5),
          arrivalAtPlatform: _kst(9, 43),
          arrivalAtDestination: _kst(9, 43),
          objectiveTags: const ['FASTEST_ARRIVAL'],
          journey: journey,
        ),
      ],
      serviceDayCutoff: '03:00',
      sourceIdentity: JourneyProfileSourceIdentity(
        routeBundleId: 'bundle-1',
        routeBundleGeneration: 'gen-1',
        routeBundleSha256: 'a' * 64,
        timetableSnapshotId: 'tt-1',
        accessibilitySnapshotId: 'acc-1',
        realtimeSnapshotId: null,
      ),
    );
  }

  @override
  Future<StationTimetableSearchSuccess> searchStationTimetables(
    StationTimetableSearchRequest request, {
    required String sessionToken,
  }) => throw UnimplementedError();
}

class _FakeAttestor implements JourneyV3IntegrityAttestor {
  @override
  Future<String> attest(String requestHash) async => 'integrity-token';
}

void main() {
  test('JourneySearchRequest 직렬화 하위 호환과 제외·선호 필드를 검증한다', () {
    final defaults = JourneySearchRequest(
      requestId: '01J00000000000000000000000',
      originStationId: 'st-a',
      destinationStationId: 'st-b',
      departure: const JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 3,
      alternativeCount: 3,
    );
    expect(defaults.toJson().containsKey('excludeLines'), isFalse);
    expect(defaults.toJson().containsKey('excludeExpress'), isFalse);
    expect(defaults.toJson().containsKey('farePreference'), isFalse);
    expect(defaults.toJson().containsKey('avoidCrowded'), isFalse);

    final withOptions = JourneySearchRequest(
      requestId: '01J00000000000000000000000',
      originStationId: 'st-a',
      destinationStationId: 'st-b',
      departure: const JourneyDepartureNow(),
      timePolicy: TimePolicy.timetableRequired,
      walkingPace: WalkingPace.standard,
      mobilityProfile: MobilityProfile.standard,
      constraintMode: ConstraintMode.none,
      maxTransfers: 3,
      alternativeCount: 3,
      excludeLines: const ['line-8604048b6430'],
      excludeExpress: true,
      farePreference: FarePreference.lowestFare,
    );
    final json = withOptions.toJson();
    expect(json['excludeLines'], ['line-8604048b6430']);
    expect(json['excludeExpress'], isTrue);
    expect(json['farePreference'], 'LOWEST_FARE');

    final parsed = JourneySearchRequest.fromJson(json);
    expect(parsed.excludeLines, ['line-8604048b6430']);
    expect(parsed.excludeExpress, isTrue);
    expect(parsed.farePreference, FarePreference.lowestFare);
  });

  test('computeJourneyCandidateFareDiffs는 운임이 실제로 다를 때만 차액을 계산한다', () {
    final gtx = _buildJourney(
      id: 'j-gtx',
      lineId: 'line-8604048b6430',
      durationMinutes: 25,
      transferCount: 0,
      fareWon: 3450,
    );
    final sub = _buildJourney(
      id: 'j-sub',
      lineId: 'line-41a8c75ec9d8',
      durationMinutes: 38,
      transferCount: 1,
      fareWon: 1500,
    );
    final diffs = computeJourneyCandidateFareDiffs([gtx, sub]);
    expect(diffs['j-sub'], isA<JourneyCandidateFareLowest>());
    expect((diffs['j-gtx']! as JourneyCandidateFareExtra).extraWon, 1950);

    // 같은 운임이면 차액을 만들지 않는다
    final sameA = _buildJourney(
      id: 'a',
      lineId: 'seoul-2',
      durationMinutes: 20,
      transferCount: 0,
      fareWon: 1500,
    );
    final sameB = _buildJourney(
      id: 'b',
      lineId: 'line-41a8c75ec9d8',
      durationMinutes: 24,
      transferCount: 1,
      fareWon: 1500,
    );
    expect(computeJourneyCandidateFareDiffs([sameA, sameB]), isEmpty);

    // 운임 미제공이면 빈 맵
    final unavailable = _buildJourney(
      id: 'u',
      lineId: 'seoul-2',
      durationMinutes: 20,
      transferCount: 0,
      fareWon: null,
    );
    expect(computeJourneyCandidateFareDiffs([gtx, unavailable]), isEmpty);
  });

  testWidgets('경로 결과 화면에서 후보 운임 차이를 보여주고 조건 칩 바는 노출하지 않으며 제외 실패 시 설정 콜백을 연다', (
    tester,
  ) async {
    final repository = _FakeRouteOptionsRepository();
    var openedExcludedSettings = false;

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ko'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: JourneySearchScreen(
          repository: repository,
          attestor: _FakeAttestor(),
          draft: RouteDraft(
            origin: const RouteDraftStation(id: 'st-origin', nameKo: '서울역'),
            destination: const RouteDraftStation(id: 'st-dest', nameKo: '수서'),
            lastModifiedAt: _kst(9, 0),
          ),
          mobilityType: 'STANDARD',
          autoSearchOnReady: true,
          journeyNow: () => _kst(9, 0),
          stationNameResolver: (id) async => switch (id) {
            'st-origin' => '서울역',
            'st-dest' => '수서',
            _ => '역',
          },
          onOpenExcludedLinesSettings: () => openedExcludedSettings = true,
          onShellBackToHome: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(repository.searchRequests, hasLength(1));
    // 후보 카드와 운임 차이(+1,950원 / 최소운임) 표시 확인
    expect(find.byKey(const Key('journey-candidate-cards')), findsOneWidget);
    expect(
      find.byKey(const Key('journey-candidate-fare-diff-j-gtx')),
      findsOneWidget,
    );
    expect(find.text('+1,950원'), findsOneWidget);
    expect(
      find.byKey(const Key('journey-candidate-fare-diff-j-sub3')),
      findsOneWidget,
    );

    // 참조 앱에 없는 최소운임·급행 제외·제외 노선 칩 바는 표시하지 않는다.
    expect(find.byKey(const Key('journey-route-options-bar')), findsNothing);
    expect(find.byKey(const Key('journey-option-fare-lowest')), findsNothing);
    expect(
      find.byKey(const Key('journey-option-exclude-express')),
      findsNothing,
    );
    expect(find.byKey(const Key('journey-option-exclude-lines')), findsNothing);
    expect(find.text('급행 제외'), findsNothing);
    expect(find.text('제외 노선'), findsNothing);

    // 후보 카드 탭으로 대안 선택 확인
    await tester.tap(find.byKey(const Key('journey-candidate-card-j-sub3')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('selected-journey-j-sub3')), findsOneWidget);

    // 설정에서 전달한 제외 노선으로 경로가 없을 때는 제외 노선 변경 버튼으로 설정에 연결된다.
    final excludedRepo = _FakeRouteOptionsRepository()
      ..rejectNextAsRouteNotFound = true;
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ko'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: JourneySearchScreen(
          key: const ValueKey('excluded-failure'),
          repository: excludedRepo,
          attestor: _FakeAttestor(),
          draft: RouteDraft(
            origin: const RouteDraftStation(id: 'st-origin', nameKo: '서울역'),
            destination: const RouteDraftStation(id: 'st-dest', nameKo: '수서'),
            lastModifiedAt: _kst(9, 0),
          ),
          mobilityType: 'STANDARD',
          excludedLineIds: const {'gtxa'},
          autoSearchOnReady: true,
          journeyNow: () => _kst(9, 0),
          stationNameResolver: (id) async => switch (id) {
            'st-origin' => '서울역',
            'st-dest' => '수서',
            _ => '역',
          },
          onOpenExcludedLinesSettings: () => openedExcludedSettings = true,
          onShellBackToHome: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(excludedRepo.searchRequests.last.excludeLines, [
      'line-8604048b6430',
    ]);
    expect(find.byKey(const Key('journey-failure-message')), findsOneWidget);
    expect(find.text('제외한 노선만 이용하는 경로예요. 제외 노선 설정을 변경해 주세요.'), findsOneWidget);
    final adjustButton = find.byKey(
      const Key('journey-failure-adjust-options'),
    );
    expect(adjustButton, findsOneWidget);
    await tester.tap(adjustButton);
    await tester.pumpAndSettle();
    expect(openedExcludedSettings, isTrue);
  });
}
