import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/application/journey_search_controller.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_candidate_cards.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/korean_test_font.dart';

const _bundleSha =
    '6712b6d48080bc8f531c47a078ade666b11925962a4d93298517ad561439c67b';
const _fareSnapshotId = 'capital-subway-official-fare-rules-2026-12';

Map<String, Object?> _wireFareAvailable({
  required int adultCardWon,
  required int adultCashWon,
  required int youthCardWon,
  required int youthCashWon,
  required int childCardWon,
  required int childCashWon,
}) => <String, Object?>{
  'status': 'AVAILABLE',
  'adultCardWon': adultCardWon,
  'adultCashWon': adultCashWon,
  'youthCardWon': youthCardWon,
  'youthCashWon': youthCashWon,
  'childCardWon': childCardWon,
  'childCashWon': childCashWon,
  'sourceSnapshotIds': <Object?>[_fareSnapshotId],
};

Map<String, Object?> _wireFareUnavailable() => const <String, Object?>{
  'status': 'UNAVAILABLE',
  'sourceSnapshotIds': <Object?>[],
};

Map<String, Object?> _wireJourney({
  required String journeyId,
  required String lineId,
  required String fromStationId,
  required String toStationId,
  required String servicePattern,
  required List<String> stopStationIds,
  required String plannedDeparture,
  required String plannedArrival,
  required int durationSeconds,
  required int transferCount,
  required Map<String, Object?> fare,
  required List<String> alternativeCategories,
}) => <String, Object?>{
  'journeyId': journeyId,
  'status': 'FOUND',
  'planSource': 'SERVER_TIMETABLE_RAPTOR',
  'plannedDepartureTime': plannedDeparture,
  'plannedArrivalTime': plannedArrival,
  'realtimeDepartureTime': null,
  'realtimeArrivalTime': null,
  'durationSeconds': durationSeconds,
  'transferCount': transferCount,
  'walkingDistanceMeters': transferCount * 120,
  'timeSource': 'TIMETABLE',
  'accessibility': const <String, Object?>{
    'result': 'VERIFIED',
    'stairFree': true,
    'reasonCodes': <Object?>[],
  },
  'fare': fare,
  'legs': <Object?>[
    <String, Object?>{
      'type': 'RIDE',
      'lineId': lineId,
      'tripId': 'trip-$journeyId',
      'directionStationId': toStationId,
      'fromStationId': fromStationId,
      'toStationId': toStationId,
      'servicePattern': servicePattern,
      'serviceClass': 'SUBWAY',
      'plannedDepartureTime': plannedDeparture,
      'plannedArrivalTime': plannedArrival,
      'realtimeDepartureTime': null,
      'realtimeArrivalTime': null,
      'stops': <Object?>[
        for (var i = 0; i < stopStationIds.length; i++)
          <String, Object?>{
            'stationId': stopStationIds[i],
            'plannedArrivalTime': i == 0 ? null : plannedArrival,
            'plannedDepartureTime': i == stopStationIds.length - 1
                ? null
                : plannedDeparture,
            'realtimeArrivalTime': null,
            'realtimeDepartureTime': null,
          },
      ],
      'alightingCarDoors': const <Object?>[],
      'boardingPlatformGaps': const <Object?>[],
      'alightingPlatformGaps': const <Object?>[],
    },
  ],
  'alternativeCategories': alternativeCategories,
};

Map<String, Object?> _wireSearchResponse({
  required String requestId,
  required List<Map<String, Object?>> journeys,
}) => <String, Object?>{
  'contractVersion': 'JOURNEY_SEARCH_V3',
  'requestId': requestId,
  'queryId': 'query-fare-regression',
  'calculatedAt': '2027-01-04T00:00:00Z',
  'validUntil': '2027-01-05T00:00:00Z',
  'effectiveDepartureTime': '2027-01-04T00:00:00Z',
  'serviceDate': '2027-01-04',
  'serviceTimezone': 'Asia/Seoul',
  'serviceDayCutoff': '03:00',
  'sourceIdentity': const <String, Object?>{
    'routeBundleId': 'nationwide-route-bundle-1',
    'routeBundleSha256': _bundleSha,
    'timetableSnapshotId': 'tt-seq260',
    'accessibilitySnapshotId': 'acc-seq260',
    'realtimeSnapshotId': null,
  },
  'requestPolicy': const <String, Object?>{
    'timePolicy': 'TIMETABLE_REQUIRED',
    'walkingPace': 'STANDARD',
    'mobilityProfile': 'STANDARD',
    'constraintMode': 'NONE',
    'maxTransfers': 3,
    'alternativeCount': 3,
  },
  'journeys': journeys,
  'stairFreeAlternative': const <String, Object?>{
    'status': 'INCLUDED',
    'facilityStatus': 'UNOBSERVED',
  },
};

class _WireFixtureRepository implements JourneyRepository {
  _WireFixtureRepository(this._responseBuilder);

  final Map<String, Object?> Function(JourneySearchRequest request)
  _responseBuilder;

  @override
  Future<JourneySessionResponse> issueSession(
    JourneySessionRequest request,
  ) async => JourneySessionResponse(
    token: 'session-token-fare-regression',
    scope: JourneySessionScope.journeyV3,
    issuedAt: DateTime.utc(2027, 1, 4, 0, 0),
    expiresAt: DateTime.utc(2027, 1, 4, 0, 5),
  );

  @override
  Future<JourneySearchSuccess> searchJourneys(
    JourneySearchRequest request, {
    required String sessionToken,
  }) async => JourneySearchSuccess.fromJson(_responseBuilder(request));

  @override
  Future<JourneyProfileSuccess> profileJourneys(
    JourneyProfileRequest request, {
    required String sessionToken,
  }) => throw UnimplementedError();

  @override
  Future<StationTimetableSearchSuccess> searchStationTimetables(
    StationTimetableSearchRequest request, {
    required String sessionToken,
  }) => throw UnimplementedError();
}

class _StubAttestor implements JourneyV3IntegrityAttestor {
  @override
  Future<String> attest(String requestHash) async => 'token-fare-regression';
}

Future<void> _pumpJourneyScreen(
  WidgetTester tester, {
  required RouteDraft draft,
  required Map<String, String> stationNames,
  required Map<String, Object?> Function(JourneySearchRequest request)
  wireResponse,
  double width = 390,
  double textScale = 1.0,
}) async {
  tester.view.physicalSize = Size(width, 844);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    MaterialApp(
      locale: const Locale('ko'),
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      theme: ThemeData(fontFamily: koreanTestFontFamily),
      home: MediaQuery(
        data: MediaQueryData(
          size: Size(width, 844),
          textScaler: TextScaler.linear(textScale),
        ),
        child: JourneySearchScreen(
          key: UniqueKey(),
          repository: _WireFixtureRepository(wireResponse),
          attestor: _StubAttestor(),
          draft: draft,
          mobilityType: 'STANDARD',
          onShellBackToHome: () {},
          journeyNow: () => DateTime.utc(2027, 1, 4, 0, 0),
          stationNamesResolver: (ids) async => {
            for (final id in ids) id: stationNames[id] ?? id,
          },
          autoSearchOnReady: true,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  setUpAll(loadKoreanTestFont);

  testWidgets('강남→홍대입구 백엔드 와이어 JSON(1,850원)이 파싱되어 카드 1,850원 단일 총액으로 표시된다', (
    tester,
  ) async {
    const gangnam = RouteDraftStation(
      id: 'station-gangnam',
      nameKo: '강남',
      lineId: 'seoul-2',
    );
    const hongdae = RouteDraftStation(
      id: 'station-0f50a307ac33',
      nameKo: '홍대입구',
      lineId: 'seoul-2',
    );

    await _pumpJourneyScreen(
      tester,
      draft: RouteDraft(
        origin: gangnam,
        destination: hongdae,
        lastModifiedAt: DateTime.utc(2027, 1, 4),
      ),
      stationNames: const {
        'station-gangnam': '강남',
        'station-sadang': '사당',
        'station-0f50a307ac33': '홍대입구',
      },
      wireResponse: (req) => _wireSearchResponse(
        requestId: req.requestId,
        journeys: [
          _wireJourney(
            journeyId: 'j-gangnam-hongdae',
            lineId: 'seoul-2',
            fromStationId: 'station-gangnam',
            toStationId: 'station-0f50a307ac33',
            servicePattern: 'LOCAL',
            stopStationIds: const [
              'station-gangnam',
              'station-sadang',
              'station-0f50a307ac33',
            ],
            plannedDeparture: '2027-01-04T00:02:00Z',
            plannedArrival: '2027-01-04T00:44:00Z',
            durationSeconds: 42 * 60,
            transferCount: 0,
            fare: _wireFareAvailable(
              adultCardWon: 1850,
              adultCashWon: 1950,
              youthCardWon: 1140,
              youthCashWon: 1950,
              childCardWon: 700,
              childCashWon: 700,
            ),
            alternativeCategories: const [
              'FASTEST',
              'FEWEST_TRANSFERS',
              'STAIR_FREE',
            ],
          ),
        ],
      ),
    );

    final summary = find.byKey(const Key('journey-summary'));
    expect(summary, findsOneWidget);
    expect(
      find.descendant(of: summary, matching: find.text('카드 1,850원')),
      findsOneWidget,
    );
    // 현금/청소년/어린이 등 다중 운임을 중복 노출하지 않고 카드 단일 총액만 표시한다.
    expect(find.textContaining('1,950'), findsNothing);
    expect(find.textContaining('1,140'), findsNothing);
  });

  testWidgets('9호선 급행 신논현→여의도는 UNAVAILABLE일 때 숨기고 AVAILABLE(1,650원)일 때 표시한다', (
    tester,
  ) async {
    const sinnonhyeon = RouteDraftStation(
      id: 'station-7ab006406857',
      nameKo: '신논현',
      lineId: 'line-f0e747248a31',
    );
    const yeouido = RouteDraftStation(
      id: 'station-b2cbb36a5868',
      nameKo: '여의도',
      lineId: 'line-f0e747248a31',
    );
    const names = {
      'station-7ab006406857': '신논현',
      'station-18a5f1c674d8': '고속터미널',
      'station-e95f8616788c': '동작',
      'station-3abacea8104e': '노량진',
      'station-b2cbb36a5868': '여의도',
    };
    const stops = [
      'station-7ab006406857',
      'station-18a5f1c674d8',
      'station-e95f8616788c',
      'station-3abacea8104e',
      'station-b2cbb36a5868',
    ];

    // 수정 전(UNAVAILABLE): 임의 추정하지 않고 운임 영역을 숨긴다.
    await _pumpJourneyScreen(
      tester,
      draft: RouteDraft(
        origin: sinnonhyeon,
        destination: yeouido,
        lastModifiedAt: DateTime.utc(2027, 1, 4),
      ),
      stationNames: names,
      wireResponse: (req) => _wireSearchResponse(
        requestId: req.requestId,
        journeys: [
          _wireJourney(
            journeyId: 'j-line9-express-before',
            lineId: 'line-f0e747248a31',
            fromStationId: sinnonhyeon.id,
            toStationId: yeouido.id,
            servicePattern: 'EXPRESS',
            stopStationIds: stops,
            plannedDeparture: '2027-01-04T00:02:00Z',
            plannedArrival: '2027-01-04T00:22:00Z',
            durationSeconds: 20 * 60,
            transferCount: 0,
            fare: _wireFareUnavailable(),
            alternativeCategories: const [
              'FASTEST',
              'FEWEST_TRANSFERS',
              'STAIR_FREE',
            ],
          ),
        ],
      ),
    );
    expect(find.textContaining('카드 '), findsNothing);

    // 수정 후(AVAILABLE 1,650원): 카드 1,650원 표시 복원.
    await _pumpJourneyScreen(
      tester,
      draft: RouteDraft(
        origin: sinnonhyeon,
        destination: yeouido,
        lastModifiedAt: DateTime.utc(2027, 1, 4),
      ),
      stationNames: names,
      wireResponse: (req) => _wireSearchResponse(
        requestId: req.requestId,
        journeys: [
          _wireJourney(
            journeyId: 'j-line9-express-after',
            lineId: 'line-f0e747248a31',
            fromStationId: sinnonhyeon.id,
            toStationId: yeouido.id,
            servicePattern: 'EXPRESS',
            stopStationIds: stops,
            plannedDeparture: '2027-01-04T00:02:00Z',
            plannedArrival: '2027-01-04T00:22:00Z',
            durationSeconds: 20 * 60,
            transferCount: 0,
            fare: _wireFareAvailable(
              adultCardWon: 1650,
              adultCashWon: 1750,
              youthCardWon: 980,
              youthCashWon: 1750,
              childCardWon: 600,
              childCashWon: 600,
            ),
            alternativeCategories: const [
              'FASTEST',
              'FEWEST_TRANSFERS',
              'STAIR_FREE',
            ],
          ),
        ],
      ),
    );
    final summary = find.byKey(const Key('journey-summary'));
    expect(
      find.descendant(of: summary, matching: find.text('카드 1,650원')),
      findsOneWidget,
    );
  });

  testWidgets('급행 포함 대안 후보들의 운임이 복원되면 후보 카드의 최저 운임 및 차액 배지가 함께 표시된다', (
    tester,
  ) async {
    const gangnam = RouteDraftStation(
      id: 'station-gangnam',
      nameKo: '강남',
      lineId: 'seoul-2',
    );
    const gimpo = RouteDraftStation(
      id: 'station-1f38f0831cb1',
      nameKo: '김포공항',
      lineId: 'line-f0e747248a31',
    );

    await _pumpJourneyScreen(
      tester,
      draft: RouteDraft(
        origin: gangnam,
        destination: gimpo,
        lastModifiedAt: DateTime.utc(2027, 1, 4),
      ),
      stationNames: const {
        'station-gangnam': '강남',
        'station-1f38f0831cb1': '김포공항',
      },
      wireResponse: (req) => _wireSearchResponse(
        requestId: req.requestId,
        journeys: [
          _wireJourney(
            journeyId: 'j-gimpo-express',
            lineId: 'line-f0e747248a31',
            fromStationId: gangnam.id,
            toStationId: gimpo.id,
            servicePattern: 'EXPRESS',
            stopStationIds: [gangnam.id, gimpo.id],
            plannedDeparture: '2027-01-04T00:02:00Z',
            plannedArrival: '2027-01-04T00:56:00Z',
            durationSeconds: 54 * 60,
            transferCount: 2,
            fare: _wireFareAvailable(
              adultCardWon: 1850,
              adultCashWon: 1950,
              youthCardWon: 1140,
              youthCashWon: 1950,
              childCardWon: 700,
              childCashWon: 700,
            ),
            alternativeCategories: const ['FASTEST'],
          ),
          _wireJourney(
            journeyId: 'j-gimpo-local',
            lineId: 'seoul-2',
            fromStationId: gangnam.id,
            toStationId: gimpo.id,
            servicePattern: 'LOCAL',
            stopStationIds: [gangnam.id, gimpo.id],
            plannedDeparture: '2027-01-04T00:02:00Z',
            plannedArrival: '2027-01-04T01:04:00Z',
            durationSeconds: 62 * 60,
            transferCount: 1,
            fare: _wireFareAvailable(
              adultCardWon: 1950,
              adultCashWon: 2050,
              youthCardWon: 1220,
              youthCashWon: 2050,
              childCardWon: 750,
              childCashWon: 750,
            ),
            alternativeCategories: const ['FEWEST_TRANSFERS'],
          ),
        ],
      ),
    );

    expect(find.byType(JourneyCandidateCards), findsOneWidget);
    expect(find.byKey(const Key('journey-candidate-cards')), findsOneWidget);
    expect(
      find.byKey(const Key('journey-candidate-fare-diff-j-gimpo-express')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('journey-candidate-fare-diff-j-gimpo-local')),
      findsOneWidget,
    );
    expect(find.text('카드 1,850원'), findsAtLeastNWidgets(1));
    expect(find.text('카드 1,950원'), findsOneWidget);
  });
}
