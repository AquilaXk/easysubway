import 'dart:io';
import 'dart:ui' as ui;

import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_candidate_cards.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../../../support/journey_result_fixture.dart';
import '../../../../support/korean_test_font.dart';
import '../../../../user_copy_guard.dart';

DateTime _kst(int hour, int minute) =>
    DateTime.utc(2026, 10, 6, hour, minute).subtract(const Duration(hours: 9));

Journey _journeyWithTransfers({
  required String id,
  required List<int> transferDurationsSeconds,
  int totalMinutes = 42,
  int? fareWon = 1550,
  bool stairFree = false,
  List<JourneyAlternativeCategory> categories =
      const <JourneyAlternativeCategory>[JourneyAlternativeCategory.fastest],
}) {
  final start = _kst(8, 0);
  final legs = <JourneyLeg>[];
  var cursor = start;
  final stationIds = <String>['st-origin', 'st-seoul', 'st-gotermi', 'st-dest'];
  final lineIds = <String>[
    'line-472a81add377',
    'line-e9e9a5b520a4',
    'line-f0e747248a31',
  ];
  for (var i = 0; i <= transferDurationsSeconds.length; i++) {
    final fromId = stationIds[i];
    final toId = i == transferDurationsSeconds.length
        ? stationIds.last
        : stationIds[i + 1];
    final dep = cursor;
    final arr = dep.add(const Duration(minutes: 10));
    legs.add(
      JourneyRideLeg(
        lineId: lineIds[i % lineIds.length],
        tripId: 'trip-$id-$i',
        directionStationId: toId,
        fromStationId: fromId,
        toStationId: toId,
        servicePattern: JourneyServicePattern.local,
        serviceClass: JourneyServiceClass.subway,
        plannedDepartureTime: dep,
        plannedArrivalTime: arr,
        realtimeDepartureTime: null,
        realtimeArrivalTime: null,
        stops: <JourneyRideStop>[
          JourneyRideStop(
            stationId: fromId,
            plannedArrivalTime: null,
            plannedDepartureTime: dep,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
          JourneyRideStop(
            stationId: toId,
            plannedArrivalTime: arr,
            plannedDepartureTime: null,
            realtimeArrivalTime: null,
            realtimeDepartureTime: null,
          ),
        ],
      ),
    );
    cursor = arr;
    if (i < transferDurationsSeconds.length) {
      final walkSeconds = transferDurationsSeconds[i];
      legs.add(
        JourneyTransferLeg(
          fromStationId: toId,
          toStationId: toId,
          durationSeconds: walkSeconds,
        ),
      );
      cursor = cursor.add(Duration(seconds: walkSeconds + 120));
    }
  }
  return Journey(
    journeyId: id,
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: start,
    plannedArrivalTime: start.add(Duration(minutes: totalMinutes)),
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: totalMinutes * 60,
    transferCount: transferDurationsSeconds.length,
    walkingDistanceMeters: 309,
    timeSource: JourneyTimeSource.timetable,
    accessibility: JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: stairFree,
      reasonCodes: <String>[
        stairFree ? 'ACCESSIBILITY_VERIFIED' : 'ACCESSIBILITY_UNDETERMINED',
      ],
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
            youthCardWon: 900,
            youthCashWon: 1000,
            childCardWon: 550,
            childCashWon: 550,
            sourceSnapshotIds: const <String>['fare-snapshot'],
          ),
    legs: legs,
    alternativeCategories: categories,
  );
}

String _stationName(String id) => switch (id) {
  'st-origin' => '시청',
  'st-seoul' => '서울역',
  'st-gotermi' => '고속터미널',
  'st-dest' => '김포공항',
  _ => id,
};

Future<String> _stationNameAsync(String id) async => _stationName(id);

void main() {
  setUpAll(() async {
    await loadKoreanTestFont();
  });
  group('긴 환승 기준값 및 뷰모델 판정', () {
    test('359초는 일반 환승, 360초(6분)부터 긴 환승으로 경계값을 고정한다', () {
      expect(longTransferWalkThresholdSeconds, 360);
      expect(isLongTransferWalkSeconds(0), isFalse);
      expect(isLongTransferWalkSeconds(305), isFalse);
      expect(isLongTransferWalkSeconds(359), isFalse);
      expect(isLongTransferWalkSeconds(360), isTrue);
      expect(isLongTransferWalkSeconds(533), isTrue);
      expect(isLongTransferWalkSeconds(956), isTrue);

      final below = JourneyResultViewModel.fromJourney(
        _journeyWithTransfers(id: 'j-359', transferDurationsSeconds: [359]),
        stationName: _stationName,
      );
      expect(below.summary.longTransferLabel, isNull);
      expect(
        (below.timeline[1] as JourneyTransferNode).isLongTransfer,
        isFalse,
      );

      final atThreshold = JourneyResultViewModel.fromJourney(
        _journeyWithTransfers(id: 'j-360', transferDurationsSeconds: [360]),
        stationName: _stationName,
      );
      expect(atThreshold.summary.longTransferLabel, '긴 환승 · 도보 6분');
      final transferNode = atThreshold.timeline[1] as JourneyTransferNode;
      expect(transferNode.isLongTransfer, isTrue);
      expect(transferNode.semanticsLabel, contains('긴 환승'));
    });

    test('복수 환승이 있으면 가장 긴 환승 도보 시간을 요약 카드 배지에 반영한다', () {
      // 고속터미널 7↔9(533초=9분)과 서울역 1→공항(956초=16분)
      final journey = _journeyWithTransfers(
        id: 'j-multi',
        transferDurationsSeconds: [533, 956],
      );
      expect(longestLongTransferWalkSeconds(journey), 956);
      final vm = JourneyResultViewModel.fromJourney(
        journey,
        stationName: _stationName,
      );
      expect(vm.summary.longTransferLabel, '긴 환승 · 도보 16분');
      expect(vm.summary.semanticsLabel, contains('긴 환승 · 도보 16분'));
    });

    test('4개 언어 로케일에서 긴 환승 배지 문구를 생성한다', () {
      final journey = _journeyWithTransfers(
        id: 'j-seoul',
        transferDurationsSeconds: [956],
      );
      const expected = <String, String>{
        'ko': '긴 환승 · 도보 16분',
        'en': 'Long transfer · Walk 16 min',
        'ja': '長い乗換・徒歩16分',
        'zh': '长距离换乘·步行16分钟',
      };
      for (final entry in expected.entries) {
        final l10n = lookupAppLocalizations(Locale(entry.key));
        expect(
          journeyLongTransferWalkBadgeLabel(journey, l10n: l10n),
          entry.value,
          reason: entry.key,
        );
      }
    });
  });

  group('경로 카드·타임라인 긴 환승 표시 위젯', () {
    testWidgets('긴 환승 경로는 요약 카드·대안 카드·타임라인 모두에 배지를 표시하고 359초는 숨긴다', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      try {
        final longJourney = _journeyWithTransfers(
          id: 'j-long-seoul',
          transferDurationsSeconds: [956],
          totalMinutes: 48,
          fareWon: 1550,
          stairFree: true,
          categories: const [JourneyAlternativeCategory.fastest],
        );
        final shortJourney = _journeyWithTransfers(
          id: 'j-short-359',
          transferDurationsSeconds: [359],
          totalMinutes: 52,
          fareWon: 2950,
          categories: const [JourneyAlternativeCategory.fewestTransfers],
        );
        final repository = FixtureJourneyRepository(
          now: _kst(8, 0),
          serviceDate: '2026-10-06',
          journeys: [longJourney, shortJourney],
        );

        await tester.pumpWidget(
          MaterialApp(
            locale: const Locale('ko'),
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: JourneySearchScreen(
              repository: repository,
              attestor: const FixtureIntegrityAttestor(),
              draft: RouteDraft(
                origin: const RouteDraftStation(id: 'st-origin', nameKo: '시청'),
                destination: const RouteDraftStation(
                  id: 'st-dest',
                  nameKo: '김포공항',
                ),
                lastModifiedAt: _kst(8, 0),
              ),
              mobilityType: 'WHEELCHAIR',
              autoSearchOnReady: true,
              journeyNow: () => _kst(8, 0),
              stationNameResolver: _stationNameAsync,
              onShellBackToHome: () {},
            ),
          ),
        );
        await tester.pumpAndSettle();

        // 1. 선택된 긴 환승 경로: 요약 카드 + 대안 카드 + 타임라인 배지 확인
        expect(
          find.byKey(const Key('journey-candidate-cards')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('journey-candidate-long-transfer-j-long-seoul')),
          findsOneWidget,
        );
        expect(
          find.byKey(const Key('journey-candidate-long-transfer-j-short-359')),
          findsNothing,
        );
        expect(
          find.byKey(const Key('journey-long-transfer-badge')),
          findsOneWidget,
        );
        expect(find.byKey(const Key('long-transfer-badge-1')), findsOneWidget);
        expect(find.text('긴 환승 · 도보 16분'), findsNWidgets(2));
        expect(find.text('긴 환승'), findsOneWidget);
        expectNoForbiddenUserCopy(tester);

        // 2. 359초 대안 카드 선택 시 요약 카드·타임라인 배지가 사라진다
        await tester.tap(
          find.byKey(const Key('journey-candidate-card-j-short-359')),
        );
        await tester.pumpAndSettle();
        expect(
          find.byKey(const Key('journey-long-transfer-badge')),
          findsNothing,
        );
        expect(find.byKey(const Key('long-transfer-badge-1')), findsNothing);
      } finally {
        semantics.dispose();
      }
    });

    testWidgets('좁은 화면(320dp)·확대 글자(1.6x)에서 대안 카드·요약 카드 오버플로 없이 렌더링한다', (
      tester,
    ) async {
      tester.view.devicePixelRatio = 2.0;
      tester.view.physicalSize = const Size(640, 1600);
      addTearDown(tester.view.reset);

      final longJourney = _journeyWithTransfers(
        id: 'j-gotermi',
        transferDurationsSeconds: [533],
        totalMinutes: 41,
        fareWon: 1550,
        stairFree: true,
        categories: const [JourneyAlternativeCategory.fastest],
      );
      final fastExpensiveJourney = _journeyWithTransfers(
        id: 'j-gtx',
        transferDurationsSeconds: [240],
        totalMinutes: 30,
        fareWon: 3500,
        categories: const [JourneyAlternativeCategory.fewestTransfers],
      );
      final repository = FixtureJourneyRepository(
        now: _kst(8, 0),
        serviceDate: '2026-10-06',
        journeys: [longJourney, fastExpensiveJourney],
      );

      const boundaryKey = ValueKey('long-transfer-capture-boundary');
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(fontFamily: koreanTestFontFamily),
          locale: const Locale('ko'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(
              context,
            ).copyWith(textScaler: const TextScaler.linear(1.6)),
            child: child!,
          ),
          home: RepaintBoundary(
            key: boundaryKey,
            child: JourneySearchScreen(
              repository: repository,
              attestor: const FixtureIntegrityAttestor(),
              draft: RouteDraft(
                origin: const RouteDraftStation(id: 'st-origin', nameKo: '시청'),
                destination: const RouteDraftStation(
                  id: 'st-dest',
                  nameKo: '김포공항',
                ),
                lastModifiedAt: _kst(8, 0),
              ),
              mobilityType: 'WHEELCHAIR',
              autoSearchOnReady: true,
              journeyNow: () => _kst(8, 0),
              stationNameResolver: _stationNameAsync,
              onShellBackToHome: () {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(
        find.byKey(const Key('journey-long-transfer-badge')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('journey-candidate-long-transfer-j-gotermi')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('long-transfer-badge-1')), findsOneWidget);
      expectNoForbiddenUserCopy(tester);

      final captureDir = Platform.environment['EASYSUBWAY_CAPTURE_DIR'];
      if (captureDir != null && captureDir.isNotEmpty) {
        await tester.runAsync(() async {
          final dir = Directory(captureDir);
          if (!dir.existsSync()) dir.createSync(recursive: true);
          final boundary =
              tester.renderObject(find.byKey(boundaryKey))
                  as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 2.0);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          File(
            '$captureDir/route-card-long-transfer-scaled160.png',
          ).writeAsBytesSync(bytes!.buffer.asUint8List());
        });
      }
    });

    testWidgets('표준 390dp 화면에서 긴 환승 경로 카드·타임라인을 캡처 및 검증한다', (tester) async {
      tester.view.devicePixelRatio = 3.0;
      tester.view.physicalSize = const Size(1170, 2532);
      addTearDown(tester.view.reset);

      final longJourney = _journeyWithTransfers(
        id: 'j-seoul-arex',
        transferDurationsSeconds: [956],
        totalMinutes: 46,
        fareWon: 1550,
        stairFree: true,
        categories: const [JourneyAlternativeCategory.fastest],
      );
      final altJourney = _journeyWithTransfers(
        id: 'j-alt-short',
        transferDurationsSeconds: [180],
        totalMinutes: 51,
        fareWon: 2950,
        categories: const [JourneyAlternativeCategory.fewestTransfers],
      );
      final repository = FixtureJourneyRepository(
        now: _kst(8, 0),
        serviceDate: '2026-10-06',
        journeys: [longJourney, altJourney],
      );

      const boundaryKey = ValueKey('long-transfer-standard-capture-boundary');
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData(fontFamily: koreanTestFontFamily),
          locale: const Locale('ko'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: RepaintBoundary(
            key: boundaryKey,
            child: JourneySearchScreen(
              repository: repository,
              attestor: const FixtureIntegrityAttestor(),
              draft: RouteDraft(
                origin: const RouteDraftStation(id: 'st-origin', nameKo: '시청'),
                destination: const RouteDraftStation(
                  id: 'st-dest',
                  nameKo: '김포공항',
                ),
                lastModifiedAt: _kst(8, 0),
              ),
              mobilityType: 'WHEELCHAIR',
              autoSearchOnReady: true,
              journeyNow: () => _kst(8, 0),
              stationNameResolver: _stationNameAsync,
              onShellBackToHome: () {},
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(find.byType(JourneyCandidateCards), findsOneWidget);
      expect(
        find.byKey(const Key('journey-long-transfer-badge')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('long-transfer-badge-1')), findsOneWidget);
      expectNoForbiddenUserCopy(tester);

      final captureDir = Platform.environment['EASYSUBWAY_CAPTURE_DIR'];
      if (captureDir != null && captureDir.isNotEmpty) {
        await tester.runAsync(() async {
          final dir = Directory(captureDir);
          if (!dir.existsSync()) dir.createSync(recursive: true);
          final boundary =
              tester.renderObject(find.byKey(boundaryKey))
                  as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 2.0);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          File(
            '$captureDir/route-card-long-transfer-standard390.png',
          ).writeAsBytesSync(bytes!.buffer.asUint8List());
        });

        await tester.ensureVisible(
          find.byKey(const Key('long-transfer-badge-1')),
        );
        await tester.pumpAndSettle();
        await tester.runAsync(() async {
          final boundary =
              tester.renderObject(find.byKey(boundaryKey))
                  as RenderRepaintBoundary;
          final image = await boundary.toImage(pixelRatio: 2.0);
          final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
          image.dispose();
          File(
            '$captureDir/route-card-long-transfer-timeline390.png',
          ).writeAsBytesSync(bytes!.buffer.asUint8List());
        });
      }
    });
  });
}
