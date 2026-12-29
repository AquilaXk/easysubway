import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/network/api_client.dart';
import 'package:easysubway_mobile/features/journey/application/journey_search_controller.dart';
import 'package:easysubway_mobile/features/journey/data/journey_api_repository.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_last_train_warning.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/journey_result_fixture.dart';
import '../../../../support/korean_test_font.dart';
import '../../../../user_copy_guard.dart';

DateTime _kst(int day, int hour, int minute, [int second = 0]) => DateTime.utc(
  2026,
  10,
  day,
  hour,
  minute,
  second,
).subtract(const Duration(hours: 9));

const _stationNames = <String, String>{
  'st-gangnam': '강남',
  'st-gyodae': '교대',
  'st-yangjae': '양재',
  'st-ogeum': '오금',
};

Future<String> _stationName(String id) async => _stationNames[id] ?? id;

JourneyRideStop _stop(String id, DateTime at) => JourneyRideStop(
  stationId: id,
  plannedArrivalTime: at,
  plannedDepartureTime: at,
  realtimeArrivalTime: null,
  realtimeDepartureTime: null,
);

Journey _lateNightJourney({
  String id = 'j-late-1',
  required DateTime departure,
  int durationMinutes = 25,
  List<JourneyAlternativeCategory> categories = const [
    JourneyAlternativeCategory.fastest,
  ],
}) {
  final rideStart = departure.add(const Duration(minutes: 2));
  final transferArrive = departure.add(const Duration(minutes: 10));
  final transferDepart = departure.add(const Duration(minutes: 15));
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
    transferCount: 1,
    walkingDistanceMeters: 240,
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
        tripId: 'trip-$id-2',
        directionStationId: 'st-gyodae',
        fromStationId: 'st-gangnam',
        toStationId: 'st-gyodae',
        plannedDepartureTime: rideStart,
        plannedArrivalTime: transferArrive,
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: JourneyServicePattern.local,
        stops: [
          _stop('st-gangnam', rideStart),
          _stop('st-gyodae', transferArrive),
        ],
      ),
      const JourneyTransferLeg(
        fromStationId: 'st-gyodae',
        toStationId: 'st-gyodae',
        durationSeconds: 180,
      ),
      JourneyRideLeg(
        lineId: 'line-3',
        tripId: 'trip-$id-3',
        directionStationId: 'st-ogeum',
        fromStationId: 'st-gyodae',
        toStationId: 'st-yangjae',
        plannedDepartureTime: transferDepart,
        plannedArrivalTime: arrival.subtract(const Duration(minutes: 1)),
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: JourneyServicePattern.local,
        stops: [
          _stop('st-gyodae', transferDepart),
          _stop('st-yangjae', arrival.subtract(const Duration(minutes: 1))),
        ],
      ),
      const JourneyExitLeg(fromStationId: 'st-yangjae', durationSeconds: 60),
    ],
    fare: const JourneyFare(
      status: JourneyFareStatus.available,
      adultCardWon: 1450,
      adultCashWon: 1550,
      sourceSnapshotIds: <String>['fare-1'],
    ),
    alternativeCategories: categories,
  );
}

RouteDraft _draft(DateTime now) => RouteDraft(
  origin: const RouteDraftStation(
    id: 'st-gangnam',
    nameKo: '강남',
    lineId: 'line-2',
    lineName: '2호선',
  ),
  destination: const RouteDraftStation(
    id: 'st-yangjae',
    nameKo: '양재',
    lineId: 'line-3',
    lineName: '3호선',
  ),
  lastModifiedAt: now,
);

Future<void> _pumpScreen(
  WidgetTester tester, {
  required FixtureJourneyRepository repository,
  required DateTime now,
  double textScale = 1.0,
  double width = 411,
  ThemeMode themeMode = ThemeMode.light,
  Locale locale = const Locale('ko'),
}) async {
  tester.view.physicalSize = Size(width, 915) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      key: UniqueKey(),
      locale: locale,
      supportedLocales: AppLocalizations.supportedLocales,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      themeMode: themeMode,
      theme: ThemeData.light().copyWith(
        extensions: const [EasySubwayPalette.light],
      ),
      darkTheme: ThemeData.dark().copyWith(
        extensions: const [EasySubwayPalette.dark],
      ),
      builder: (context, child) => MediaQuery(
        data: MediaQuery.of(
          context,
        ).copyWith(textScaler: TextScaler.linear(textScale)),
        child: child!,
      ),
      home: JourneySearchScreen(
        repository: repository,
        attestor: const FixtureIntegrityAttestor(),
        draft: _draft(now),
        mobilityType: 'STANDARD',
        onShellBackToHome: () {},
        journeyNow: () => now,
        stationNameResolver: _stationName,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _tapSearch(WidgetTester tester) async {
  final submit = find.byKey(const Key('journey-search-submit-button'));
  await tester.ensureVisible(submit);
  await tester.tap(submit);
  await tester.pumpAndSettle();
}

class _ControllableProfileRepository extends FixtureJourneyRepository {
  _ControllableProfileRepository({
    required super.now,
    required super.journeys,
    required super.serviceDate,
    super.profileJourneysResult,
    super.profileError,
  }) : super(enableProfile: true, stairFreeAlternative: null);

  final List<Completer<JourneyProfileSuccess>> pendingProfiles = [];
  bool holdProfile = false;

  @override
  Future<JourneyProfileSuccess> profileJourneys(
    JourneyProfileRequest request, {
    required String sessionToken,
  }) {
    if (!holdProfile) {
      return super.profileJourneys(request, sessionToken: sessionToken);
    }
    profileRequests.add(request);
    final completer = Completer<JourneyProfileSuccess>();
    pendingProfiles.add(completer);
    return completer.future;
  }
}

class _StubApiClient extends ApiClient {
  _StubApiClient(this._response)
    : super(baseUri: Uri.parse('https://api.example.com'));

  final ApiResponse _response;

  @override
  Future<ApiResponse> postJson(
    String path, {
    required Map<String, Object?> body,
    Map<String, String> headers = const {},
  }) async => _response;
}

void main() {
  group('JourneyLastConnectionSummary 계약 파싱 및 검증', () {
    test('LAST_CONNECTION summary round-trip 및 오류 거부(Fail-Closed)', () {
      final summaryJson = <String, Object?>{
        'kind': 'LAST_CONNECTION',
        'latestFeasibleDeparture': '2026-10-23T14:55:00.000Z',
        'lastConnectionJourneyId': 'j-last',
        'saferAlternativeJourneyIds': ['j-safe'],
        'recommendedJourneyIds': ['j-last', 'j-safe'],
      };
      final parsed = JourneyLastConnectionSummary.fromJson(summaryJson);
      expect(
        parsed.latestFeasibleDeparture,
        DateTime.parse('2026-10-23T14:55:00Z'),
      );
      expect(parsed.lastConnectionJourneyId, 'j-last');
      expect(parsed.saferAlternativeJourneyIds, ['j-safe']);
      expect(parsed.recommendedJourneyIds, ['j-last', 'j-safe']);
      expect(parsed.toJson(), summaryJson);

      expect(
        () => JourneyLastConnectionSummary.fromJson({
          ...summaryJson,
          'kind': 'ARRIVE_BY',
        }),
        throwsFormatException,
      );
      expect(
        () => JourneyLastConnectionSummary.fromJson(
          Map<String, Object?>.of(summaryJson)
            ..remove('latestFeasibleDeparture'),
        ),
        throwsFormatException,
      );
      expect(
        () => JourneyLastConnectionSummary.fromJson({
          ...summaryJson,
          'recommendedJourneyIds': <Object?>[],
        }),
        throwsFormatException,
      );
      expect(
        () => JourneyLastConnectionSummary.fromJson({
          ...summaryJson,
          'unknown': true,
        }),
        throwsFormatException,
      );
    });

    test(
      'JourneyApiRepository는 lastConnectionJourneyId가 후보에 없으면 거부한다',
      () async {
        final journey = _lateNightJourney(
          id: 'j-actual',
          departure: _kst(23, 23, 55),
        );
        final body = <String, Object?>{
          'contractVersion': 'JOURNEY_PROFILE_V1',
          'requestId': '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          'queryId': 'q-last-1',
          'calculatedAt': '2026-10-23T14:40:00.000Z',
          'validUntil': '2026-10-23T14:45:00.000Z',
          'temporalQuery': {
            'kind': 'LAST_CONNECTION',
            'serviceDate': '2026-10-23',
          },
          'serviceDays': [
            {
              'serviceDate': '2026-10-23',
              'serviceTimezone': 'Asia/Seoul',
              'serviceDayCutoff': '03:00',
            },
          ],
          'sourceIdentity': {
            'routeBundleId': 'rb-1',
            'routeBundleGeneration': 'gen-1',
            'routeBundleSha256': 'a' * 64,
            'timetableSnapshotId': 'tt-1',
            'accessibilitySnapshotId': 'acc-1',
            'realtimeSnapshotId': null,
          },
          'algorithmIdentity': <String, Object?>{},
          'frontierPolicyIdentity': <String, Object?>{},
          'resourcePolicyIdentity': <String, Object?>{},
          'journeys': [
            {
              'journeyId': 'j-actual',
              'readyAt': journey.plannedDepartureTime.toIso8601String(),
              'journeyStartTime': journey.plannedDepartureTime
                  .toIso8601String(),
              'firstBoardingTime': journey.plannedDepartureTime
                  .add(const Duration(minutes: 2))
                  .toIso8601String(),
              'arrivalAtPlatform': journey.plannedArrivalTime
                  .subtract(const Duration(minutes: 1))
                  .toIso8601String(),
              'arrivalAtDestination': journey.plannedArrivalTime
                  .toIso8601String(),
              'objectiveTags': ['LATEST_DEPARTURE'],
              'journey': journey.toJson(),
            },
          ],
          'summary': {
            'kind': 'LAST_CONNECTION',
            'latestFeasibleDeparture': journey.plannedDepartureTime
                .toIso8601String(),
            'lastConnectionJourneyId': 'j-missing',
            'saferAlternativeJourneyIds': <Object?>[],
            'recommendedJourneyIds': ['j-actual'],
          },
        };
        final repo = JourneyApiRepository(
          _StubApiClient(ApiResponse(statusCode: 200, jsonBody: body)),
        );
        const request = JourneyProfileRequest(
          requestId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
          originStationId: 'st-gangnam',
          destinationStationId: 'st-yangjae',
          temporalQuery: JourneyLastConnectionQuery(serviceDate: '2026-10-23'),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.standard,
          mobilityProfile: MobilityProfile.standard,
          constraintMode: ConstraintMode.none,
          maxTransfers: 3,
          alternativeCount: 3,
        );

        await expectLater(
          repo.profileJourneys(request, sessionToken: 'valid-token'),
          throwsA(isA<JourneyProtocolFailure>()),
        );
      },
    );
  });

  group('evaluateJourneyLastTrainWarning 임계값·경계 검증', () {
    final lastInfo = JourneyLastConnectionInfo(
      serviceDate: '2026-10-23',
      latestFeasibleDeparture: _kst(23, 23, 55),
      lastConnectionJourneyId: 'j-last',
    );

    test('30분 초과·음수·null·운행일 불일치·막차 이후 경로는 경고를 만들지 않는다', () {
      expect(
        evaluateJourneyLastTrainWarning(
          lastConnection: null,
          referenceTime: _kst(23, 23, 40),
          selectedJourneyDeparture: _kst(23, 23, 45),
          responseServiceDate: '2026-10-23',
        ),
        isNull,
      );
      expect(
        evaluateJourneyLastTrainWarning(
          lastConnection: lastInfo,
          referenceTime: _kst(23, 23, 24, 59), // 30분 1초 전
          selectedJourneyDeparture: _kst(23, 23, 30),
          responseServiceDate: '2026-10-23',
        ),
        isNull,
      );
      expect(
        evaluateJourneyLastTrainWarning(
          lastConnection: lastInfo,
          referenceTime: _kst(23, 23, 55, 1), // 이미 1초 경과
          selectedJourneyDeparture: _kst(23, 23, 55),
          responseServiceDate: '2026-10-23',
        ),
        isNull,
      );
      expect(
        evaluateJourneyLastTrainWarning(
          lastConnection: lastInfo,
          referenceTime: _kst(23, 23, 40),
          selectedJourneyDeparture: _kst(23, 23, 45),
          responseServiceDate: '2026-10-24', // 운행일 불일치
        ),
        isNull,
      );
      expect(
        evaluateJourneyLastTrainWarning(
          lastConnection: lastInfo,
          referenceTime: _kst(23, 23, 40),
          selectedJourneyDeparture: _kst(24, 5, 11), // 다음 날 첫차
          responseServiceDate: '2026-10-23',
        ),
        isNull,
      );
    });

    test('30분 이하 warning, 10분 이하 urgent, 1분 미만 곧 출발을 정확히 판정한다', () {
      final at30 = evaluateJourneyLastTrainWarning(
        lastConnection: lastInfo,
        referenceTime: _kst(23, 23, 25),
        selectedJourneyDeparture: _kst(23, 23, 30),
        responseServiceDate: '2026-10-23',
      );
      expect(at30, isNotNull);
      expect(at30!.urgency, JourneyLastTrainUrgency.warning);
      expect(at30.remainingMinutes, 30);
      expect(at30.title, '막차 임박');
      expect(at30.body, '23:55 마지막 출발 · 30분 남음');

      final at10m01s = evaluateJourneyLastTrainWarning(
        lastConnection: lastInfo,
        referenceTime: _kst(23, 23, 44, 59),
        selectedJourneyDeparture: _kst(23, 23, 48),
        responseServiceDate: '2026-10-23',
      );
      expect(at10m01s!.urgency, JourneyLastTrainUrgency.warning);
      expect(at10m01s.remainingMinutes, 10);

      final at10 = evaluateJourneyLastTrainWarning(
        lastConnection: lastInfo,
        referenceTime: _kst(23, 23, 45),
        selectedJourneyDeparture: _kst(23, 23, 48),
        responseServiceDate: '2026-10-23',
      );
      expect(at10!.urgency, JourneyLastTrainUrgency.urgent);
      expect(at10.remainingMinutes, 10);
      expect(at10.body, '23:55 마지막 출발 · 10분 남음');

      final at30s = evaluateJourneyLastTrainWarning(
        lastConnection: lastInfo,
        referenceTime: _kst(23, 23, 54, 30),
        selectedJourneyDeparture: _kst(23, 23, 55),
        responseServiceDate: '2026-10-23',
      );
      expect(at30s!.urgency, JourneyLastTrainUrgency.urgent);
      expect(at30s.remainingMinutes, 0);
      expect(at30s.body, '23:55 마지막 출발 · 곧 출발');
      expect(at30s.semanticsLabel, '막차 임박. 오후 11시 55분 마지막 출발, 곧 출발');

      final atExactZero = evaluateJourneyLastTrainWarning(
        lastConnection: lastInfo,
        referenceTime: _kst(23, 23, 55),
        selectedJourneyDeparture: _kst(23, 23, 55),
        responseServiceDate: '2026-10-23',
      );
      expect(atExactZero, isNotNull);
      expect(atExactZero!.urgency, JourneyLastTrainUrgency.urgent);
      expect(atExactZero.remainingMinutes, 0);
      expect(atExactZero.body, '23:55 마지막 출발 · 곧 출발');
    });

    test('자정 이후 심야 운행일(00:05 → 00:18 막차)과 4개 언어 로컬라이제이션을 지원한다', () {
      final postMidnightInfo = JourneyLastConnectionInfo(
        serviceDate: '2026-10-23',
        latestFeasibleDeparture: _kst(24, 0, 18),
        lastConnectionJourneyId: 'j-post-midnight',
      );
      final ko = evaluateJourneyLastTrainWarning(
        lastConnection: postMidnightInfo,
        referenceTime: _kst(24, 0, 5),
        selectedJourneyDeparture: _kst(24, 0, 10),
        responseServiceDate: '2026-10-23',
        l10n: lookupAppLocalizations(const Locale('ko')),
      );
      expect(ko!.body, '00:18 마지막 출발 · 13분 남음');
      expect(ko.semanticsLabel, '막차 임박. 오전 12시 18분 마지막 출발, 13분 남음');

      final en = evaluateJourneyLastTrainWarning(
        lastConnection: postMidnightInfo,
        referenceTime: _kst(24, 0, 5),
        selectedJourneyDeparture: _kst(24, 0, 10),
        responseServiceDate: '2026-10-23',
        l10n: lookupAppLocalizations(const Locale('en')),
      );
      expect(en!.title, 'Last train soon');
      expect(en.body, 'Last departure 00:18 · 13 min left');
      expect(
        en.semanticsLabel,
        'Last train soon. Last departure at 12:18 AM, 13 minutes left',
      );

      final enOneMinute = evaluateJourneyLastTrainWarning(
        lastConnection: postMidnightInfo,
        referenceTime: _kst(24, 0, 17),
        selectedJourneyDeparture: _kst(24, 0, 18),
        responseServiceDate: '2026-10-23',
        l10n: lookupAppLocalizations(const Locale('en')),
      );
      expect(
        enOneMinute!.semanticsLabel,
        'Last train soon. Last departure at 12:18 AM, 1 minute left',
      );

      final ja = evaluateJourneyLastTrainWarning(
        lastConnection: postMidnightInfo,
        referenceTime: _kst(24, 0, 5),
        selectedJourneyDeparture: _kst(24, 0, 10),
        responseServiceDate: '2026-10-23',
        l10n: lookupAppLocalizations(const Locale('ja')),
      );
      expect(ja!.title, '終電まもなく');
      expect(ja.body, '最終出発 00:18・残り13分');
      expect(ja.semanticsLabel, '終電まもなく。最終出発 午前12時18分、残り13分');

      final zh = evaluateJourneyLastTrainWarning(
        lastConnection: postMidnightInfo,
        referenceTime: _kst(24, 0, 5),
        selectedJourneyDeparture: _kst(24, 0, 10),
        responseServiceDate: '2026-10-23',
        l10n: lookupAppLocalizations(const Locale('zh')),
      );
      expect(zh!.title, '末班车临近');
      expect(zh.body, '末班出发 00:18 · 剩余13分钟');
      expect(zh.semanticsLabel, '末班车临近。末班出发 上午12时18分，剩余13分钟');
    });
  });

  group('JourneySearchController 심야 보조 막차 조회 및 Fail-Closed', () {
    test('심야 일반 검색은 같은 조건으로 보조 LAST_CONNECTION을 조회하고 후보 전환 시 유지한다', () async {
      final now = _kst(23, 23, 40);
      final j1 = _lateNightJourney(id: 'j-1', departure: _kst(23, 23, 43));
      final j2 = _lateNightJourney(
        id: 'j-2',
        departure: _kst(23, 23, 47),
        categories: const [JourneyAlternativeCategory.fewestTransfers],
      );
      final lastJourney = _lateNightJourney(
        id: 'j-last',
        departure: _kst(23, 23, 55),
      );
      final repo = _ControllableProfileRepository(
        now: now,
        journeys: [j1, j2],
        serviceDate: '2026-10-23',
        profileJourneysResult: [lastJourney],
      );
      final controller = JourneySearchController(
        repository: repo,
        attestor: const FixtureIntegrityAttestor(),
        now: () => now,
      );
      addTearDown(controller.dispose);

      await controller.search(
        const JourneySearchCommand(
          originStationId: 'st-gangnam',
          destinationStationId: 'st-yangjae',
          departure: JourneyDepartureNow(),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.slow,
          mobilityProfile: MobilityProfile.noStairs,
          constraintMode: ConstraintMode.requireStepFree,
          maxTransfers: 3,
          alternativeCount: 3,
          excludeExpress: true,
        ),
      );
      await controller.pendingLastConnectionCheck;

      expect(controller.state.status, JourneySearchStatus.success);
      expect(repo.profileRequests, hasLength(1));
      final profileReq = repo.profileRequests.single;
      expect(profileReq.temporalQuery, isA<JourneyLastConnectionQuery>());
      expect(
        (profileReq.temporalQuery as JourneyLastConnectionQuery).serviceDate,
        '2026-10-23',
      );
      expect(profileReq.mobilityProfile, MobilityProfile.noStairs);
      expect(profileReq.constraintMode, ConstraintMode.requireStepFree);
      expect(profileReq.walkingPace, WalkingPace.slow);
      expect(profileReq.excludeExpress, isTrue);
      expect(
        controller.state.lastConnection?.latestFeasibleDeparture,
        _kst(23, 23, 55),
      );

      expect(controller.selectJourney('j-2'), isTrue);
      expect(
        controller.state.lastConnection?.latestFeasibleDeparture,
        _kst(23, 23, 55),
      );
    });

    test('주간 검색·경유지 검색·다음날 첫차는 보조 막차 조회를 생략한다', () async {
      // 1) 주간 14:00
      final midday = _kst(23, 14, 0);
      final middayRepo = _ControllableProfileRepository(
        now: midday,
        journeys: [_lateNightJourney(departure: _kst(23, 14, 5))],
        serviceDate: '2026-10-23',
      );
      final middayController = JourneySearchController(
        repository: middayRepo,
        attestor: const FixtureIntegrityAttestor(),
        now: () => midday,
      );
      addTearDown(middayController.dispose);
      await middayController.search(
        const JourneySearchCommand(
          originStationId: 'st-gangnam',
          destinationStationId: 'st-yangjae',
          departure: JourneyDepartureNow(),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.standard,
          mobilityProfile: MobilityProfile.standard,
          constraintMode: ConstraintMode.none,
          maxTransfers: 3,
          alternativeCount: 3,
        ),
      );
      expect(middayRepo.profileRequests, isEmpty);
      expect(middayController.state.lastConnection, isNull);

      // 2) 심야 경유지 포함 검색 (JourneyProfileRequest에 viaStationId 없음)
      final lateNight = _kst(23, 23, 40);
      final viaRepo = _ControllableProfileRepository(
        now: lateNight,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 45))],
        serviceDate: '2026-10-23',
      );
      final viaController = JourneySearchController(
        repository: viaRepo,
        attestor: const FixtureIntegrityAttestor(),
        now: () => lateNight,
      );
      addTearDown(viaController.dispose);
      await viaController.search(
        const JourneySearchCommand(
          originStationId: 'st-gangnam',
          destinationStationId: 'st-yangjae',
          viaStationId: 'st-gyodae',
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
      expect(viaController.state.lastConnection, isNull);
    });

    test(
      '보조 막차 조회 실패(422·네트워크) 시 경로 결과를 유지하고 lastConnection은 null이다',
      () async {
        final now = _kst(23, 23, 40);
        final repo = _ControllableProfileRepository(
          now: now,
          journeys: [_lateNightJourney(departure: _kst(23, 23, 45))],
          serviceDate: '2026-10-23',
          profileError: const JourneyTransportFailure(
            JourneyOperation.profileJourneys,
            'timeout',
          ),
        );
        final controller = JourneySearchController(
          repository: repo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => now,
        );
        addTearDown(controller.dispose);

        await controller.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-yangjae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        await controller.pendingLastConnectionCheck;

        expect(controller.state.status, JourneySearchStatus.success);
        expect(controller.state.response, isNotNull);
        expect(controller.state.lastConnection, isNull);
      },
    );

    test('이전 검색의 지연된 보조 막차 응답은 새 검색 상태를 오염시키지 않는다', () async {
      final now = _kst(23, 23, 40);
      final firstJourney = _lateNightJourney(
        id: 'j-first',
        departure: _kst(23, 23, 42),
      );
      final repo = _ControllableProfileRepository(
        now: now,
        journeys: [firstJourney],
        serviceDate: '2026-10-23',
      )..holdProfile = true;
      final controller = JourneySearchController(
        repository: repo,
        attestor: const FixtureIntegrityAttestor(),
        now: () => now,
      );
      addTearDown(controller.dispose);

      await controller.search(
        const JourneySearchCommand(
          originStationId: 'st-gangnam',
          destinationStationId: 'st-yangjae',
          departure: JourneyDepartureNow(),
          timePolicy: TimePolicy.timetableRequired,
          walkingPace: WalkingPace.standard,
          mobilityProfile: MobilityProfile.standard,
          constraintMode: ConstraintMode.none,
          maxTransfers: 3,
          alternativeCount: 3,
        ),
      );
      expect(repo.pendingProfiles, hasLength(1));

      // reset 후 이전 in-flight 막차 응답이 뒤늦게 도착해도 무시된다.
      controller.reset();
      repo.pendingProfiles.single.complete(
        buildFixtureJourneyProfileSuccess(
          repo.profileRequests.single,
          journeys: [
            _lateNightJourney(id: 'j-stale-last', departure: _kst(23, 23, 55)),
          ],
          now: now,
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(controller.state.status, JourneySearchStatus.idle);
      expect(controller.state.lastConnection, isNull);
    });

    test(
      '보조 막차 응답이 제외 노선을 포함하면 Fail-Closed로 lastConnection을 채택하지 않는다',
      () async {
        final now = _kst(23, 23, 40);
        final allowedJourney = Journey(
          journeyId: 'j-allowed',
          status: JourneyStatus.found,
          planSource: JourneyPlanSource.serverTimetableRaptor,
          plannedDepartureTime: _kst(23, 23, 43),
          plannedArrivalTime: _kst(23, 23, 53),
          realtimeDepartureTime: null,
          realtimeArrivalTime: null,
          durationSeconds: 600,
          transferCount: 0,
          walkingDistanceMeters: 100,
          timeSource: JourneyTimeSource.timetable,
          accessibility: const JourneyAccessibility(
            result: JourneyAccessibilityResult.verified,
            stairFree: true,
            reasonCodes: <String>[],
          ),
          legs: [
            const JourneyEntryLeg(
              fromStationId: 'st-gangnam',
              durationSeconds: 60,
            ),
            JourneyRideLeg(
              lineId: 'line-2',
              tripId: 'trip-allowed-2',
              directionStationId: 'st-gyodae',
              fromStationId: 'st-gangnam',
              toStationId: 'st-gyodae',
              plannedDepartureTime: _kst(23, 23, 44),
              plannedArrivalTime: _kst(23, 23, 52),
              realtimeDepartureTime: null,
              realtimeArrivalTime: null,
              servicePattern: JourneyServicePattern.local,
              stops: [
                _stop('st-gangnam', _kst(23, 23, 44)),
                _stop('st-gyodae', _kst(23, 23, 52)),
              ],
            ),
            const JourneyExitLeg(
              fromStationId: 'st-gyodae',
              durationSeconds: 60,
            ),
          ],
          fare: const JourneyFare(
            status: JourneyFareStatus.available,
            adultCardWon: 1450,
            adultCashWon: 1550,
            sourceSnapshotIds: <String>['fare-1'],
          ),
          alternativeCategories: const [JourneyAlternativeCategory.fastest],
        );
        // 보조 막차 응답은 제외된 3호선(line-3)을 사용한다.
        final excludedLastJourney = _lateNightJourney(
          id: 'j-last-excluded',
          departure: _kst(23, 23, 55),
        );
        final repo = _ControllableProfileRepository(
          now: now,
          journeys: [allowedJourney],
          serviceDate: '2026-10-23',
          profileJourneysResult: [excludedLastJourney],
        );
        final controller = JourneySearchController(
          repository: repo,
          attestor: const FixtureIntegrityAttestor(),
          now: () => now,
          excludedLineIds: const {'3'},
        );
        addTearDown(controller.dispose);

        await controller.search(
          const JourneySearchCommand(
            originStationId: 'st-gangnam',
            destinationStationId: 'st-yangjae',
            departure: JourneyDepartureNow(),
            timePolicy: TimePolicy.timetableRequired,
            walkingPace: WalkingPace.standard,
            mobilityProfile: MobilityProfile.standard,
            constraintMode: ConstraintMode.none,
            maxTransfers: 3,
            alternativeCount: 3,
          ),
        );
        await controller.pendingLastConnectionCheck;

        expect(controller.state.status, JourneySearchStatus.success);
        expect(controller.state.lastConnection, isNull);
      },
    );
  });

  group('JourneySearchScreen 막차 임박 경고 위젯 동작', () {
    testWidgets('막차 15분 전 경로는 warning 톤 경고 배너와 시맨틱 라벨을 표시한다', (tester) async {
      final semantics = tester.ensureSemantics();
      final now = _kst(23, 23, 40);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 43))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(tester, repository: repo, now: now);
      await _tapSearch(tester);

      final banner = find.byKey(
        const Key('journey-last-train-imminent-banner'),
      );
      expect(banner, findsOneWidget);
      expect(find.text('막차 임박'), findsOneWidget);
      expect(find.text('23:55 마지막 출발 · 15분 남음'), findsOneWidget);
      expect(
        find.bySemanticsLabel('막차 임박. 오후 11시 55분 마지막 출발, 15분 남음'),
        findsOneWidget,
      );
      final container = tester.widget<Container>(
        find.descendant(of: banner, matching: find.byType(Container)),
      );
      final decoration = container.decoration! as ShapeDecoration;
      expect(decoration.color, EasySubwayAccessibleColors.statusWarningSurface);
      expectNoForbiddenUserCopy(tester);
      semantics.dispose();
    });

    testWidgets('막차 5분 전 경로는 danger 톤으로 표시한다', (tester) async {
      final now = _kst(23, 23, 50);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 52))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(tester, repository: repo, now: now);
      await _tapSearch(tester);

      final banner = find.byKey(
        const Key('journey-last-train-imminent-banner'),
      );
      expect(banner, findsOneWidget);
      expect(find.text('23:55 마지막 출발 · 5분 남음'), findsOneWidget);
      final container = tester.widget<Container>(
        find.descendant(of: banner, matching: find.byType(Container)),
      );
      final decoration = container.decoration! as ShapeDecoration;
      expect(decoration.color, EasySubwayAccessibleColors.statusDangerSurface);
    });

    testWidgets('막차 45분 전(여유) 경로는 경고를 표시하지 않는다', (tester) async {
      final now = _kst(23, 23, 10);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 14))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(tester, repository: repo, now: now);
      await _tapSearch(tester);

      expect(find.byKey(const Key('journey-summary')), findsOneWidget);
      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsNothing,
      );
      expect(find.text('막차 임박'), findsNothing);
    });

    testWidgets(
      '막차 조회가 실패(422 NO_LAST_CONNECTION)해도 경로는 정상 표시되고 잘못된 경고를 띄우지 않는다',
      (tester) async {
        final now = _kst(23, 23, 45);
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [_lateNightJourney(departure: _kst(23, 23, 48))],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
          enableProfile: true,
          profileError: JourneyRejectedFailure(
            JourneyOperation.profileJourneys,
            statusCode: 422,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
              code: JourneyErrorCode.noLastConnection,
              retryable: false,
              occurredAt: now,
            ),
            disposition: JourneyErrorDispositions.lookup(
              JourneyOperation.profileJourneys,
              422,
              JourneyErrorCode.noLastConnection,
            ),
          ),
        );

        await _pumpScreen(tester, repository: repo, now: now);
        await _tapSearch(tester);

        expect(find.byKey(const Key('journey-summary')), findsOneWidget);
        expect(
          find.byKey(const Key('journey-last-train-imminent-banner')),
          findsNothing,
        );
        expect(find.text('막차 임박'), findsNothing);
      },
    );

    testWidgets('막차 탭 직접 조회에서 임박(10분 전) 시 경고를 표시한다', (tester) async {
      final lateNow = _kst(23, 23, 45);
      final lateRepo = FixtureJourneyRepository(
        now: lateNow,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 48))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );
      await _pumpScreen(tester, repository: lateRepo, now: lateNow);
      await _tapSearch(tester);
      await tester.tap(find.byKey(const Key('journey-last-train-tab')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsOneWidget,
      );
      expect(find.text('23:55 마지막 출발 · 10분 남음'), findsOneWidget);
    });

    testWidgets('막차 탭 직접 조회라도 주간(여유)이면 경고를 표시하지 않는다', (tester) async {
      final dayNow = _kst(23, 14, 0);
      final dayRepo = FixtureJourneyRepository(
        now: dayNow,
        journeys: [_lateNightJourney(departure: _kst(23, 14, 5))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );
      await _pumpScreen(tester, repository: dayRepo, now: dayNow);
      await _tapSearch(tester);
      await tester.tap(find.byKey(const Key('journey-last-train-tab')));
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('journey-summary')), findsOneWidget);
      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsNothing,
      );
    });

    testWidgets('다크 모드에서도 경고 배너가 다크 팔레트 토큰을 사용한다', (tester) async {
      final now = _kst(23, 23, 50);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 52))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(
        tester,
        repository: repo,
        now: now,
        themeMode: ThemeMode.dark,
      );
      await _tapSearch(tester);

      final banner = find.byKey(
        const Key('journey-last-train-imminent-banner'),
      );
      expect(banner, findsOneWidget);
      final container = tester.widget<Container>(
        find.descendant(of: banner, matching: find.byType(Container)),
      );
      final decoration = container.decoration! as ShapeDecoration;
      expect(decoration.color, EasySubwayDarkColors.statusDangerSurface);
    });

    testWidgets('글자 2.0배 좁은 화면(360dp)에서 막차 임박 경고 배너가 넘치지 않는다', (tester) async {
      final now = _kst(23, 23, 45);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 48))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(
        tester,
        repository: repo,
        now: now,
        textScale: 2.0,
        width: 360,
      );
      await _tapSearch(tester);

      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsOneWidget,
      );
      expect(find.text('23:55 마지막 출발'), findsOneWidget);
      expect(find.text('10\u2060분 남음'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('en/ja/zh 15분 warning 화면에서 막차 배너와 구간 막대가 해당 언어로 렌더된다', (
      tester,
    ) async {
      final now = _kst(23, 23, 40);
      final cases = <({Locale locale, String title, String rideMinutes})>[
        (
          locale: const Locale('en'),
          title: 'Last train soon',
          rideMinutes: '8 min',
        ),
        (locale: const Locale('ja'), title: '終電まもなく', rideMinutes: '8分'),
        (locale: const Locale('zh'), title: '末班车临近', rideMinutes: '8分钟'),
      ];

      for (final c in cases) {
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [_lateNightJourney(departure: _kst(23, 23, 43))],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
          enableProfile: true,
          profileJourneysResult: [
            _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
          ],
        );

        await _pumpScreen(tester, repository: repo, now: now, locale: c.locale);
        await _tapSearch(tester);

        expect(
          find.byKey(const Key('journey-last-train-imminent-banner')),
          findsOneWidget,
        );
        expect(find.text(c.title), findsOneWidget);
        final segmentBar = find.byKey(const Key('journey-segment-bar'));
        expect(
          find.descendant(of: segmentBar, matching: find.text('2')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: segmentBar, matching: find.text('3')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: segmentBar, matching: find.text(c.rideMinutes)),
          findsOneWidget,
        );
        expect(
          find.descendant(of: segmentBar, matching: find.text('8분')),
          findsNothing,
        );
        expect(tester.takeException(), isNull);
      }
    });

    testWidgets('영어 2.0배 좁은 화면(360dp)에서 막차 배너 줄바꿈 시 숫자와 min 사이 공백을 보존한다', (
      tester,
    ) async {
      final now = _kst(23, 23, 45);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [_lateNightJourney(departure: _kst(23, 23, 48))],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );

      await _pumpScreen(
        tester,
        repository: repo,
        now: now,
        textScale: 2.0,
        width: 360,
        locale: const Locale('en'),
      );
      await _tapSearch(tester);

      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsOneWidget,
      );
      expect(find.text('Last departure 23:55'), findsOneWidget);
      expect(find.text('10\u00A0min left'), findsOneWidget);
      expect(find.text('10\u2060min left'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('일본어·중국어 2.0배 좁은 화면(360dp)에서 막차 배너가 넘침 없이 절 단위로 줄바꿈된다', (
      tester,
    ) async {
      final now = _kst(23, 23, 45);
      final cases = <({Locale locale, String firstLine, String secondLine})>[
        (
          locale: const Locale('ja'),
          firstLine: '最終出発 23:55',
          secondLine: '残り10\u2060分',
        ),
        (
          locale: const Locale('zh'),
          firstLine: '末班出发 23:55',
          secondLine: '剩余10\u2060分钟',
        ),
      ];

      for (final c in cases) {
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [_lateNightJourney(departure: _kst(23, 23, 48))],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
          enableProfile: true,
          profileJourneysResult: [
            _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
          ],
        );

        await _pumpScreen(
          tester,
          repository: repo,
          now: now,
          textScale: 2.0,
          width: 360,
          locale: c.locale,
        );
        await _tapSearch(tester);

        expect(
          find.byKey(const Key('journey-last-train-imminent-banner')),
          findsOneWidget,
        );
        expect(find.text(c.firstLine), findsOneWidget);
        expect(find.text(c.secondLine), findsOneWidget);
        expect(tester.takeException(), isNull);
      }
    });

    testWidgets('공휴일 단축 시간표(2026-10-09 23:25 막차) 응답 시 해당 운행일로 임박 경고를 표시한다', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      final holidayNow = _kst(9, 23, 10);
      final repo = FixtureJourneyRepository(
        now: holidayNow,
        journeys: [_lateNightJourney(departure: _kst(9, 23, 13))],
        serviceDate: '2026-10-09',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-holiday-last', departure: _kst(9, 23, 25)),
        ],
      );

      await _pumpScreen(tester, repository: repo, now: holidayNow);
      await _tapSearch(tester);

      expect(repo.profileRequests, hasLength(1));
      expect(
        (repo.profileRequests.single.temporalQuery
                as JourneyLastConnectionQuery)
            .serviceDate,
        '2026-10-09',
      );
      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsOneWidget,
      );
      expect(find.text('23:25 마지막 출발 · 15분 남음'), findsOneWidget);
      expect(
        find.bySemanticsLabel('막차 임박. 오후 11시 25분 마지막 출발, 15분 남음'),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      semantics.dispose();
    });
  });

  group('막차 임박 경고 화면 캡처(EASYSUBWAY_CAPTURE_DIR 지정 시 PNG 저장)', () {
    setUpAll(() async {
      await loadKoreanTestFont();
    });

    Future<void> captureVariant(
      WidgetTester tester, {
      required String filename,
      required DateTime now,
      required List<Journey> journeys,
      double width = 411,
      double textScale = 1.0,
      ThemeMode themeMode = ThemeMode.light,
      Locale locale = const Locale('ko'),
      bool tapLastTrainTab = false,
    }) async {
      final captureDir = Platform.environment['EASYSUBWAY_CAPTURE_DIR'];
      tester.view.physicalSize = Size(width, 915) * 2;
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: journeys,
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
        enableProfile: true,
        profileJourneysResult: [
          _lateNightJourney(id: 'j-last', departure: _kst(23, 23, 55)),
        ],
      );
      final boundaryKey = GlobalKey();
      final stationNames = switch (locale.languageCode) {
        'en' => const {
          'st-gangnam': 'Gangnam',
          'st-gyodae': 'Gyodae',
          'st-yangjae': 'Yangjae',
          'st-ogeum': 'Ogeum',
        },
        _ => _stationNames,
      };
      await tester.pumpWidget(
        RepaintBoundary(
          key: boundaryKey,
          child: MaterialApp(
            key: UniqueKey(),
            debugShowCheckedModeBanner: false,
            locale: locale,
            supportedLocales: AppLocalizations.supportedLocales,
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            themeMode: themeMode,
            theme: ThemeData.light().copyWith(
              textTheme: ThemeData.light().textTheme.apply(
                fontFamily: koreanTestFontFamily,
              ),
              extensions: const [EasySubwayPalette.light],
            ),
            darkTheme: ThemeData.dark().copyWith(
              textTheme: ThemeData.dark().textTheme.apply(
                fontFamily: koreanTestFontFamily,
              ),
              extensions: const [EasySubwayPalette.dark],
            ),
            builder: (context, child) => MediaQuery(
              data: MediaQuery.of(
                context,
              ).copyWith(textScaler: TextScaler.linear(textScale)),
              child: child!,
            ),
            home: JourneySearchScreen(
              repository: repo,
              attestor: const FixtureIntegrityAttestor(),
              draft: RouteDraft(
                origin: const RouteDraftStation(
                  id: 'st-gangnam',
                  nameKo: '강남',
                  nameEn: 'Gangnam',
                  lineId: 'line-2',
                  lineName: '2호선',
                ),
                destination: const RouteDraftStation(
                  id: 'st-yangjae',
                  nameKo: '양재',
                  nameEn: 'Yangjae',
                  lineId: 'line-3',
                  lineName: '3호선',
                ),
                lastModifiedAt: now,
              ),
              mobilityType: 'STANDARD',
              onShellBackToHome: () {},
              journeyNow: () => now,
              stationNameResolver: (id) async => stationNames[id] ?? id,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _tapSearch(tester);
      if (tapLastTrainTab) {
        await tester.tap(find.byKey(const Key('journey-last-train-tab')));
        await tester.pumpAndSettle();
      }
      expect(
        find.byKey(const Key('journey-last-train-imminent-banner')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
      if (captureDir != null && captureDir.isNotEmpty) {
        await tester.runAsync(() async {
          final dir = Directory(captureDir);
          if (!dir.existsSync()) dir.createSync(recursive: true);
          final boundary =
              boundaryKey.currentContext!.findRenderObject()!
                  as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 2.0);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          File(
            '$captureDir/$filename',
          ).writeAsBytesSync(bytes!.buffer.asUint8List());
        });
      }
    }

    testWidgets('경고·긴급·다크·2.0x·막차탭·영어 변형을 검증하고 선택적으로 캡처한다', (tester) async {
      await captureVariant(
        tester,
        filename: '01-ko-light-warning-15m.png',
        now: _kst(23, 23, 40),
        journeys: [
          _lateNightJourney(id: 'j-1', departure: _kst(23, 23, 43)),
          _lateNightJourney(
            id: 'j-2',
            departure: _kst(23, 23, 48),
            durationMinutes: 29,
            categories: const [JourneyAlternativeCategory.fewestTransfers],
          ),
        ],
      );
      await captureVariant(
        tester,
        filename: '02-ko-light-urgent-5m.png',
        now: _kst(23, 23, 50),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 52))],
      );
      await captureVariant(
        tester,
        filename: '03-ko-dark-urgent-5m.png',
        now: _kst(23, 23, 50),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 52))],
        themeMode: ThemeMode.dark,
      );
      await captureVariant(
        tester,
        filename: '04-ko-narrow-360-scale2x-10m.png',
        now: _kst(23, 23, 45),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 48))],
        width: 360,
        textScale: 2.0,
      );
      await captureVariant(
        tester,
        filename: '05-ko-last-train-tab-now-0m.png',
        now: _kst(23, 23, 54, 30),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 55))],
        tapLastTrainTab: true,
      );
      await captureVariant(
        tester,
        filename: '06-en-light-warning-15m.png',
        now: _kst(23, 23, 40),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 43))],
        locale: const Locale('en'),
      );
      await captureVariant(
        tester,
        filename: '07-en-narrow-360-scale2x-10m.png',
        now: _kst(23, 23, 45),
        journeys: [_lateNightJourney(id: 'j-1', departure: _kst(23, 23, 48))],
        width: 360,
        textScale: 2.0,
        locale: const Locale('en'),
      );
    });
  });
}
