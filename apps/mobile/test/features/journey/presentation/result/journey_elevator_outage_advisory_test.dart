import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/features/journey/domain/journey_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_elevator_outage_notice.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/journey_result_fixture.dart';
import '../../../../support/korean_test_font.dart';

DateTime _kst(int hour, int minute) =>
    DateTime.utc(2026, 10, 23, hour, minute).subtract(const Duration(hours: 9));

const _stationNames = <String, String>{
  'st-gangnam': '강남',
  'st-gyodae': '교대',
  'st-yangjae': '양재',
};

Future<String> _stationName(String id) async => _stationNames[id] ?? id;

JourneyRideStop _stop(String id, DateTime at) => JourneyRideStop(
  stationId: id,
  plannedArrivalTime: at,
  plannedDepartureTime: at,
  realtimeArrivalTime: null,
  realtimeDepartureTime: null,
);

Journey _journeyWithReasonCodes({
  required String id,
  required List<String> reasonCodes,
  int durationMinutes = 18,
  int adultCardWon = 1450,
  List<JourneyAlternativeCategory> categories = const [
    JourneyAlternativeCategory.fastest,
  ],
}) {
  final departure = _kst(10, 10);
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
    walkingDistanceMeters: 180,
    timeSource: JourneyTimeSource.timetable,
    accessibility: JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: true,
      reasonCodes: reasonCodes,
    ),
    legs: [
      const JourneyEntryLeg(fromStationId: 'st-gangnam', durationSeconds: 120),
      JourneyRideLeg(
        lineId: 'line-2',
        tripId: 'trip-$id',
        directionStationId: 'st-yangjae',
        fromStationId: 'st-gangnam',
        toStationId: 'st-yangjae',
        plannedDepartureTime: rideStart,
        plannedArrivalTime: arrival.subtract(const Duration(minutes: 1)),
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        servicePattern: JourneyServicePattern.local,
        stops: [
          _stop('st-gangnam', rideStart),
          _stop('st-yangjae', arrival.subtract(const Duration(minutes: 1))),
        ],
      ),
      const JourneyExitLeg(fromStationId: 'st-yangjae', durationSeconds: 60),
    ],
    fare: JourneyFare(
      status: JourneyFareStatus.available,
      adultCardWon: adultCardWon,
      adultCashWon: adultCardWon + 100,
      sourceSnapshotIds: const <String>['fare-1'],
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
    lineId: 'line-2',
    lineName: '2호선',
  ),
  lastModifiedAt: now,
);

class _RejectingJourneyRepository extends FixtureJourneyRepository {
  _RejectingJourneyRepository({required super.now, required this.searchError});

  final Object searchError;

  @override
  Future<JourneySearchSuccess> searchJourneys(
    JourneySearchRequest request, {
    required String sessionToken,
  }) async {
    requests.add(request);
    throw searchError;
  }
}

Future<void> _pumpScreen(
  WidgetTester tester, {
  required FixtureJourneyRepository repository,
  required DateTime now,
  String mobilityType = 'STANDARD',
  Locale locale = const Locale('ko'),
  ThemeMode themeMode = ThemeMode.light,
  double width = 360,
  double textScale = 1.0,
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
        textTheme: ThemeData.light().textTheme.apply(fontFamily: 'NanumGothic'),
        extensions: const [EasySubwayPalette.light],
      ),
      darkTheme: ThemeData.dark().copyWith(
        textTheme: ThemeData.dark().textTheme.apply(fontFamily: 'NanumGothic'),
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
        mobilityType: mobilityType,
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

void main() {
  setUpAll(loadKoreanTestFont);

  group('journeyElevatorOutageNotice 단위 계약', () {
    test('고장 코드가 없으면 null, 출발·환승·도착 조합 7종을 정확히 분류한다', () {
      expect(journeyElevatorOutageNotice(const []), isNull);
      expect(
        journeyElevatorOutageNotice(const ['ACCESSIBILITY_VERIFIED']),
        isNull,
      );

      final origin = journeyElevatorOutageNotice(const [
        journeyReasonOriginElevatorOutOfService,
      ])!;
      expect(origin.scope, JourneyElevatorOutageScope.origin);
      expect(origin.title, '출발역 엘리베이터 점검 중이에요');

      final transfer = journeyElevatorOutageNotice(const [
        journeyReasonTransferElevatorOutOfService,
      ])!;
      expect(transfer.scope, JourneyElevatorOutageScope.transfer);
      expect(transfer.title, '환승역 엘리베이터 점검 중이에요');

      final dest = journeyElevatorOutageNotice(const [
        journeyReasonDestinationElevatorOutOfService,
      ])!;
      expect(dest.scope, JourneyElevatorOutageScope.destination);
      expect(dest.title, '도착역 엘리베이터 점검 중이에요');

      final both = journeyElevatorOutageNotice(const [
        journeyReasonOriginElevatorOutOfService,
        journeyReasonDestinationElevatorOutOfService,
      ])!;
      expect(both.scope, JourneyElevatorOutageScope.both);
      expect(both.title, '출발·도착역 엘리베이터 점검 중이에요');

      final originTransfer = journeyElevatorOutageNotice(const [
        journeyReasonOriginElevatorOutOfService,
        journeyReasonTransferElevatorOutOfService,
      ])!;
      expect(originTransfer.scope, JourneyElevatorOutageScope.originTransfer);
      expect(originTransfer.title, '출발·환승역 엘리베이터 점검 중이에요');

      final transferDest = journeyElevatorOutageNotice(const [
        journeyReasonTransferElevatorOutOfService,
        journeyReasonDestinationElevatorOutOfService,
      ])!;
      expect(
        transferDest.scope,
        JourneyElevatorOutageScope.transferDestination,
      );
      expect(transferDest.title, '환승·도착역 엘리베이터 점검 중이에요');

      final all = journeyElevatorOutageNotice(const [
        journeyReasonOriginElevatorOutOfService,
        journeyReasonTransferElevatorOutOfService,
        journeyReasonDestinationElevatorOutOfService,
      ])!;
      expect(all.scope, JourneyElevatorOutageScope.all);
      expect(all.title, '출발·환승·도착역 엘리베이터 점검 중이에요');
      expect(all.body, '출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.');
      expect(all.semanticsLabel, '${all.title}. ${all.body}');
    });

    test('중복·무관·대소문자 불일치 코드가 섞여도 정확한 조합만 판정한다', () {
      expect(
        journeyElevatorOutageNotice(const [
          'origin_elevator_out_of_service',
          'TRANSFER_ELEVATOR_OUT_OF_SERVICE_V2',
          'DESTINATION_ELEVATOR',
        ]),
        isNull,
      );

      final deduplicated = journeyElevatorOutageNotice(const [
        'ACCESSIBILITY_VERIFIED',
        journeyReasonDestinationElevatorOutOfService,
        journeyReasonOriginElevatorOutOfService,
        journeyReasonTransferElevatorOutOfService,
        journeyReasonTransferElevatorOutOfService,
        'UNKNOWN_REASON_CODE',
      ])!;
      expect(deduplicated.scope, JourneyElevatorOutageScope.all);
      expect(deduplicated.title, '출발·환승·도착역 엘리베이터 점검 중이에요');
      expect(
        deduplicated.semanticsLabel,
        '출발·환승·도착역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
      );

      final originTransfer = journeyElevatorOutageNotice(const [
        journeyReasonTransferElevatorOutOfService,
        'OTHER_CODE',
        journeyReasonOriginElevatorOutOfService,
      ])!;
      expect(originTransfer.scope, JourneyElevatorOutageScope.originTransfer);

      final transferDestination = journeyElevatorOutageNotice(const [
        journeyReasonDestinationElevatorOutOfService,
        journeyReasonTransferElevatorOutOfService,
      ])!;
      expect(
        transferDestination.scope,
        JourneyElevatorOutageScope.transferDestination,
      );
    });

    test('en/ja/zh 4개 언어 문구를 7개 조합 빠짐없이 제공한다', () {
      final cases =
          <
            ({
              Locale locale,
              String origin,
              String transfer,
              String dest,
              String both,
              String originTransfer,
              String transferDest,
              String all,
            })
          >[
            (
              locale: const Locale('en'),
              origin: 'Origin station elevator out of service',
              transfer: 'Transfer station elevator out of service',
              dest: 'Destination station elevator out of service',
              both: 'Origin and destination elevators out of service',
              originTransfer: 'Origin and transfer elevators out of service',
              transferDest: 'Transfer and destination elevators out of service',
              all: 'Origin, transfer, and destination elevators out of service',
            ),
            (
              locale: const Locale('ja'),
              origin: '出発駅のエレベーターが点検中です',
              transfer: '乗換駅のエレベーターが点検中です',
              dest: '到着駅のエレベーターが点検中です',
              both: '出発・到着駅のエレベーターが点検中です',
              originTransfer: '出発・乗換駅のエレベーターが点検中です',
              transferDest: '乗換・到着駅のエレベーターが点検中です',
              all: '出発・乗換・到着駅のエレベーターが点検中です',
            ),
            (
              locale: const Locale('zh'),
              origin: '出发站电梯正在检修',
              transfer: '换乘站电梯正在检修',
              dest: '到达站电梯正在检修',
              both: '出发站和到达站电梯正在检修',
              originTransfer: '出发站和换乘站电梯正在检修',
              transferDest: '换乘站和到达站电梯正在检修',
              all: '出发站、换乘站和到达站电梯正在检修',
            ),
          ];
      for (final c in cases) {
        final l10n = lookupAppLocalizations(c.locale);
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonOriginElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.origin,
        );
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonTransferElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.transfer,
        );
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonDestinationElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.dest,
        );
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonOriginElevatorOutOfService,
            journeyReasonDestinationElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.both,
        );
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonOriginElevatorOutOfService,
            journeyReasonTransferElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.originTransfer,
        );
        expect(
          journeyElevatorOutageNotice(const [
            journeyReasonTransferElevatorOutOfService,
            journeyReasonDestinationElevatorOutOfService,
          ], l10n: l10n)!.title,
          c.transferDest,
        );
        final allNotice = journeyElevatorOutageNotice(const [
          journeyReasonOriginElevatorOutOfService,
          journeyReasonTransferElevatorOutOfService,
          journeyReasonDestinationElevatorOutOfService,
        ], l10n: l10n)!;
        expect(allNotice.title, c.all);
        expect(allNotice.body, l10n.journeyElevatorOutageBody);
        expect(
          allNotice.semanticsLabel,
          '${c.all}. ${l10n.journeyElevatorOutageBody}',
        );
      }
    });
  });

  group('JourneySearchScreen 실시간 엘리베이터 고장 안내 배너', () {
    testWidgets('고장 코드가 없으면 배너를 표시하지 않고, 출발·도착·양쪽 코드에 맞춰 배너와 시맨틱을 노출한다', (
      tester,
    ) async {
      final now = _kst(10, 5);
      final cleanRepo = FixtureJourneyRepository(
        now: now,
        journeys: [
          _journeyWithReasonCodes(id: 'j-clean', reasonCodes: const []),
        ],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
      );
      await _pumpScreen(tester, repository: cleanRepo, now: now);
      await _tapSearch(tester);
      expect(
        find.byKey(const Key('journey-elevator-outage-banner')),
        findsNothing,
      );

      final semantics = tester.ensureSemantics();
      try {
        final outageRepo = FixtureJourneyRepository(
          now: now,
          journeys: [
            _journeyWithReasonCodes(
              id: 'j-both',
              reasonCodes: const [
                journeyReasonOriginElevatorOutOfService,
                journeyReasonDestinationElevatorOutOfService,
              ],
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
        );
        await _pumpScreen(tester, repository: outageRepo, now: now);
        await _tapSearch(tester);

        final banner = find.byKey(const Key('journey-elevator-outage-banner'));
        expect(banner, findsOneWidget);
        expect(
          find.byKey(const Key('journey-elevator-outage-both')),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(banner).label,
          '출발·도착역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
        );
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    });

    testWidgets('대안 경로 카드를 전환하면 선택된 경로의 고장 코드에 따라 배너가 갱신된다', (tester) async {
      final now = _kst(10, 5);
      final repo = FixtureJourneyRepository(
        now: now,
        journeys: [
          _journeyWithReasonCodes(
            id: 'j-outage',
            durationMinutes: 18,
            adultCardWon: 2450,
            reasonCodes: const [journeyReasonOriginElevatorOutOfService],
            categories: const [JourneyAlternativeCategory.fastest],
          ),
          _journeyWithReasonCodes(
            id: 'j-clear',
            durationMinutes: 22,
            adultCardWon: 1450,
            reasonCodes: const [],
            categories: const [JourneyAlternativeCategory.fewestTransfers],
          ),
        ],
        serviceDate: '2026-10-23',
        stairFreeAlternative: null,
      );

      await _pumpScreen(tester, repository: repo, now: now);
      await _tapSearch(tester);

      expect(
        find.byKey(const Key('journey-elevator-outage-origin')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const Key('journey-candidate-card-j-clear')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('journey-elevator-outage-banner')),
        findsNothing,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('환승역 고장 경로와 정상 환승 대안 카드를 전환하면 배너가 갱신된다', (tester) async {
      final now = _kst(10, 5);
      final semantics = tester.ensureSemantics();
      try {
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [
            _journeyWithReasonCodes(
              id: 'j-transfer-outage',
              durationMinutes: 18,
              adultCardWon: 2450,
              reasonCodes: const [journeyReasonTransferElevatorOutOfService],
              categories: const [JourneyAlternativeCategory.fastest],
            ),
            _journeyWithReasonCodes(
              id: 'j-transfer-clear',
              durationMinutes: 22,
              adultCardWon: 1450,
              reasonCodes: const [],
              categories: const [JourneyAlternativeCategory.fewestTransfers],
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
        );

        await _pumpScreen(tester, repository: repo, now: now);
        await _tapSearch(tester);

        final banner = find.byKey(const Key('journey-elevator-outage-banner'));
        expect(banner, findsOneWidget);
        expect(
          find.byKey(const Key('journey-elevator-outage-transfer')),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(banner).label,
          '환승역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
        );

        await tester.tap(
          find.byKey(const Key('journey-candidate-card-j-transfer-clear')),
        );
        await tester.pumpAndSettle();

        expect(banner, findsNothing);
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    });

    testWidgets('출발·환승 및 환승·도착 복합 고장 코드 배너와 시맨틱을 노출한다', (tester) async {
      final now = _kst(10, 5);
      final semantics = tester.ensureSemantics();
      try {
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [
            _journeyWithReasonCodes(
              id: 'j-origin-transfer',
              durationMinutes: 18,
              adultCardWon: 2450,
              reasonCodes: const [
                journeyReasonOriginElevatorOutOfService,
                journeyReasonTransferElevatorOutOfService,
              ],
              categories: const [JourneyAlternativeCategory.fastest],
            ),
            _journeyWithReasonCodes(
              id: 'j-transfer-dest',
              durationMinutes: 22,
              adultCardWon: 1450,
              reasonCodes: const [
                journeyReasonTransferElevatorOutOfService,
                journeyReasonDestinationElevatorOutOfService,
              ],
              categories: const [JourneyAlternativeCategory.fewestTransfers],
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
        );

        await _pumpScreen(tester, repository: repo, now: now);
        await _tapSearch(tester);

        final banner = find.byKey(const Key('journey-elevator-outage-banner'));
        expect(banner, findsOneWidget);
        expect(
          find.byKey(const Key('journey-elevator-outage-originTransfer')),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(banner).label,
          '출발·환승역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
        );

        await tester.tap(
          find.byKey(const Key('journey-candidate-card-j-transfer-dest')),
        );
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('journey-elevator-outage-transferDestination')),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(banner).label,
          '환승·도착역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
        );
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    });

    testWidgets('360dp 2.0x 다크모드와 en/ja/zh 로케일에서 overflow 없이 렌더된다', (
      tester,
    ) async {
      final now = _kst(10, 5);
      const locales = <({Locale locale, String expectedTitle})>[
        (locale: Locale('ko'), expectedTitle: '출발·환승·도착역 엘리베이터 점검 중이에요'),
        (
          locale: Locale('en'),
          expectedTitle:
              'Origin, transfer, and destination elevators out of service',
        ),
        (locale: Locale('ja'), expectedTitle: '出発・乗換・到着駅のエレベーターが点検中です'),
        (locale: Locale('zh'), expectedTitle: '出发站、换乘站和到达站电梯正在检修'),
      ];

      for (final c in locales) {
        final repo = FixtureJourneyRepository(
          now: now,
          journeys: [
            _journeyWithReasonCodes(
              id: 'j-${c.locale.languageCode}',
              reasonCodes: const [
                journeyReasonOriginElevatorOutOfService,
                journeyReasonTransferElevatorOutOfService,
                journeyReasonDestinationElevatorOutOfService,
              ],
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
        );
        await _pumpScreen(
          tester,
          repository: repo,
          now: now,
          locale: c.locale,
          themeMode: ThemeMode.dark,
          width: 360,
          textScale: 2.0,
        );
        await _tapSearch(tester);

        expect(
          find.byKey(const Key('journey-elevator-outage-all')),
          findsOneWidget,
        );
        final semantics = tester.ensureSemantics();
        expect(
          tester
              .getSemantics(
                find.byKey(const Key('journey-elevator-outage-banner')),
              )
              .label,
          contains(c.expectedTitle),
        );
        semantics.dispose();
        expect(tester.takeException(), isNull);
      }
    });

    testWidgets(
      '무단차(WHEELCHAIR) 요청이 503 FACILITY_STATUS_UNAVAILABLE를 받으면 fail-closed 문구를 노출하고 일반 경로 폴백을 제공하지 않는다',
      (tester) async {
        final now = _kst(10, 5);
        final disposition = JourneyErrorDispositions.lookup(
          JourneyOperation.searchJourneys,
          503,
          JourneyErrorCode.facilityStatusUnavailable,
        );
        final repo = _RejectingJourneyRepository(
          now: now,
          searchError: JourneyRejectedFailure(
            JourneyOperation.searchJourneys,
            statusCode: 503,
            error: JourneyV3Error(
              contractVersion: JourneyErrorContractVersion.journeyErrorV1,
              requestId: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
              code: JourneyErrorCode.facilityStatusUnavailable,
              retryable: true,
              occurredAt: now,
            ),
            disposition: disposition,
          ),
        );

        await _pumpScreen(
          tester,
          repository: repo,
          now: now,
          mobilityType: 'WHEELCHAIR',
        );
        await _tapSearch(tester);

        expect(repo.requests, hasLength(1));
        expect(repo.requests.single.mobilityProfile, MobilityProfile.stepFree);
        expect(
          repo.requests.single.constraintMode,
          ConstraintMode.requireStepFree,
        );
        expect(find.text('시설 가동 정보를 확인할 수 없어요.'), findsOneWidget);
        expect(find.text('일반 경로 보기'), findsNothing);
        expect(
          find.byKey(const Key('journey-elevator-outage-banner')),
          findsNothing,
        );
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets('프로필 검색(막차) 응답의 출발·환승 엘리베이터 고장 코드도 배너와 시맨틱으로 노출된다', (
      tester,
    ) async {
      final now = _kst(10, 5);
      final semantics = tester.ensureSemantics();
      try {
        final repo = FixtureJourneyRepository(
          now: now,
          enableProfile: true,
          journeys: [
            _journeyWithReasonCodes(id: 'j-point-clear', reasonCodes: const []),
          ],
          profileJourneysResult: [
            _journeyWithReasonCodes(
              id: 'j-last-outage',
              reasonCodes: const [
                journeyReasonOriginElevatorOutOfService,
                journeyReasonTransferElevatorOutOfService,
              ],
            ),
          ],
          serviceDate: '2026-10-23',
          stairFreeAlternative: null,
        );

        await _pumpScreen(
          tester,
          repository: repo,
          now: now,
          mobilityType: 'WHEELCHAIR',
        );
        await _tapSearch(tester);
        expect(
          find.byKey(const Key('journey-elevator-outage-banner')),
          findsNothing,
        );

        await tester.tap(find.byKey(const Key('journey-last-train-tab')));
        await tester.pumpAndSettle();

        expect(repo.profileRequests, hasLength(1));
        expect(
          repo.profileRequests.single.mobilityProfile,
          MobilityProfile.stepFree,
        );
        expect(
          repo.profileRequests.single.constraintMode,
          ConstraintMode.requireStepFree,
        );
        final banner = find.byKey(const Key('journey-elevator-outage-banner'));
        expect(banner, findsOneWidget);
        expect(
          find.byKey(const Key('journey-elevator-outage-originTransfer')),
          findsOneWidget,
        );
        expect(
          tester.getSemantics(banner).label,
          '출발·환승역 엘리베이터 점검 중이에요. 출발 전 역 상세에서 다른 출구와 승강기 상태를 확인해 주세요.',
        );
        expect(tester.takeException(), isNull);
      } finally {
        semantics.dispose();
      }
    });
  });
}
