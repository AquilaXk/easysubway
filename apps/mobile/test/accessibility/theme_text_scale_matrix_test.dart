import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/features/facility_report/domain/facility_report_repository.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_widgets.dart';
import 'package:easysubway_mobile/features/network_map/presentation/station_popover_menu.dart';
import 'package:easysubway_mobile/features/realtime/realtime_repository.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_screen.dart';
import 'package:easysubway_mobile/generated/journey_v3/journey_v3_contract.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/korean_test_font.dart';

typedef _MatrixCase = ({String label, Brightness brightness, double textScale});

const _matrixCases = <_MatrixCase>[
  (label: 'light x 1.0x', brightness: Brightness.light, textScale: 1.0),
  (label: 'light x 2.0x', brightness: Brightness.light, textScale: 2.0),
  (label: 'dark x 1.0x', brightness: Brightness.dark, textScale: 1.0),
  (label: 'dark x 2.0x', brightness: Brightness.dark, textScale: 2.0),
];

const _phoneViewport = Size(390, 844);
const _phoneDpr = 3.0;

void _configureViewport(WidgetTester tester) {
  tester.view.devicePixelRatio = _phoneDpr;
  tester.view.physicalSize = _phoneViewport * _phoneDpr;
  addTearDown(tester.view.reset);
}

Widget _matrixHost({
  required Brightness brightness,
  required double textScale,
  required Widget child,
}) {
  return MaterialApp(
    locale: const Locale('ko'),
    supportedLocales: AppLocalizations.supportedLocales,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    theme: ThemeData(
      brightness: brightness,
      fontFamily: koreanTestFontFamily,
      useMaterial3: true,
    ),
    builder: (context, inner) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
        textScaler: TextScaler.linear(textScale),
        platformBrightness: brightness,
      ),
      child: inner ?? const SizedBox.shrink(),
    ),
    home: Scaffold(body: child),
  );
}

class _MatrixStationRepository implements StationSearchRepository {
  @override
  Future<StationDetail> getStationDetail(String stationId) async {
    return const StationDetail(
      id: 'station-gangnam',
      nameKo: '강남',
      nameEn: 'Gangnam',
      region: '수도권',
      dataQualityLevel: 'VERIFIED',
      lastVerifiedAt: '2026-12-20T00:00:00Z',
      lines: [
        StationSearchLine(
          id: 'line-2',
          name: '2호선',
          color: '#00A84D',
          stationCode: '222',
        ),
        StationSearchLine(
          id: 'line-sinbundang',
          name: '신분당선',
          color: '#D4003B',
          stationCode: 'D07',
        ),
      ],
    );
  }

  @override
  Future<List<StationExitInfo>> listStationExits(String stationId) async {
    return const [
      StationExitInfo(
        id: 'exit-1',
        stationId: 'station-gangnam',
        exitNumber: '1',
        name: '1번 출구',
        description: '역삼세무서 · 강남역 사거리',
        hasElevatorConnection: true,
        hasStairOnlyPath: StairOnlyPathStatus.absent,
        dataConfidence: 'VERIFIED',
      ),
      StationExitInfo(
        id: 'exit-2',
        stationId: 'station-gangnam',
        exitNumber: '2',
        name: '2번 출구',
        description: '강남대로 방면',
        hasElevatorConnection: false,
        hasStairOnlyPath: StairOnlyPathStatus.present,
        dataConfidence: 'VERIFIED',
      ),
    ];
  }

  @override
  Future<List<StationFacilityInfo>> listStationFacilities(
    String stationId,
  ) async {
    return const [
      StationFacilityInfo(
        id: 'fac-el-1',
        stationId: 'station-gangnam',
        exitId: 'exit-1',
        type: 'ELEVATOR',
        name: '1번 출구 승강기',
        floorFrom: 'B1',
        floorTo: '1F',
        description: '개찰구 밖 1번 출구 방향',
        status: 'OPERATING',
        dataConfidence: 'VERIFIED',
        lastUpdatedAt: '2026-12-20T00:00:00Z',
      ),
      StationFacilityInfo(
        id: 'fac-wc-1',
        stationId: 'station-gangnam',
        exitId: '',
        type: 'DISABLED_TOILET',
        name: '장애인 화장실',
        floorFrom: 'B1',
        floorTo: 'B1',
        description: '개찰구 내 중앙 통로',
        status: 'OPERATING',
        dataConfidence: 'VERIFIED',
        lastUpdatedAt: '2026-12-20T00:00:00Z',
      ),
      StationFacilityInfo(
        id: 'fac-lift-1',
        stationId: 'station-gangnam',
        exitId: '',
        type: 'WHEELCHAIR_LIFT',
        name: '환승 통로 리프트',
        floorFrom: 'B1',
        floorTo: 'B2',
        description: '개찰구 내 2호선-신분당선 환승통로',
        status: 'OUT_OF_SERVICE',
        dataConfidence: 'VERIFIED',
        lastUpdatedAt: '2026-12-20T00:00:00Z',
      ),
    ];
  }

  @override
  Future<List<StationSearchResult>> searchNearbyStations(
    CurrentLocation location, {
    int radiusMeters = 2000,
    int limit = 10,
  }) async => const [];

  @override
  Future<List<StationSearchResult>> searchStations(
    String query, {
    String? region,
  }) async => const [];
}

class _MatrixRealtimeRepository implements RealtimeRepository {
  int callCount = 0;

  @override
  Future<RealtimeSnapshot> arrivals(RealtimeStationQuery query) async {
    callCount++;
    return const RealtimeSnapshot(
      status: RealtimeSnapshotStatus.fresh,
      receivedAt: '2026-12-27T09:00:00Z',
      arrivals: [
        RealtimeArrival(
          lineId: 'line-2',
          stationName: '강남',
          destination: '성수',
          direction: '내선',
          trainNo: '2001',
          message: '2분 후 도착',
          etaSeconds: 120,
        ),
      ],
    );
  }
}

Journey _sampleJourney(
  String id,
  int minutes,
  int transfers,
  List<JourneyAlternativeCategory> categories, {
  bool stairFree = false,
}) {
  return Journey(
    journeyId: id,
    status: JourneyStatus.found,
    planSource: JourneyPlanSource.serverTimetableRaptor,
    plannedDepartureTime: DateTime.utc(2026, 12, 27, 9, 0),
    plannedArrivalTime: DateTime.utc(2026, 12, 27, 9, minutes),
    realtimeDepartureTime: null,
    realtimeArrivalTime: null,
    durationSeconds: minutes * 60,
    transferCount: transfers,
    walkingDistanceMeters: 120,
    timeSource: JourneyTimeSource.timetable,
    accessibility: JourneyAccessibility(
      result: JourneyAccessibilityResult.verified,
      stairFree: stairFree,
      reasonCodes: const <String>[],
    ),
    legs: const <JourneyLeg>[
      JourneyEntryLeg(fromStationId: 'station-sadang', durationSeconds: 60),
    ],
    fare: const JourneyFare(
      status: JourneyFareStatus.unavailable,
      sourceSnapshotIds: <String>[],
    ),
    alternativeCategories: categories,
  );
}

void main() {
  setUpAll(() async {
    await loadKoreanTestFont();
  });

  group(
    'station_detail accessibility & theme matrix (light/dark x 1.0x/2.0x)',
    () {
      for (final item in _matrixCases) {
        testWidgets(
          'renders without overflow and preserves semantics (${item.label})',
          (tester) async {
            _configureViewport(tester);
            final semantics = tester.ensureSemantics();
            try {
              final realtimeRepo = _MatrixRealtimeRepository();
              await tester.pumpWidget(
                _matrixHost(
                  brightness: item.brightness,
                  textScale: item.textScale,
                  child: StationDetailScreen(
                    repository: _MatrixStationRepository(),
                    reportRepository:
                        const UnavailableFacilityReportRepository(),
                    realtimeRepository: realtimeRepo,
                    stationId: 'station-gangnam',
                    enableRealtimePolling: false,
                  ),
                ),
              );
              await tester.pumpAndSettle();

              expect(
                find.byKey(const Key('stationDetailAppBar')),
                findsOneWidget,
              );
              expect(find.text('강남'), findsOneWidget);
              final refreshSize = tester.getSize(
                find.byKey(const Key('stationDetailRefreshButton')),
              );
              expect(refreshSize.width, greaterThanOrEqualTo(48));
              expect(refreshSize.height, greaterThanOrEqualTo(48));

              final callsBeforeRefresh = realtimeRepo.callCount;
              await tester.tap(
                find.byKey(const Key('stationDetailRefreshButton')),
              );
              await tester.pumpAndSettle();
              expect(realtimeRepo.callCount, greaterThan(callsBeforeRefresh));

              expect(tester.takeException(), isNull);
            } finally {
              semantics.dispose();
            }
          },
        );
      }
    },
  );

  group(
    'journey_result accessibility & theme matrix (light/dark x 1.0x/2.0x)',
    () {
      for (final item in _matrixCases) {
        testWidgets(
          'renders notices, tabs, 422 panel, and transfer guide cleanly (${item.label})',
          (tester) async {
            _configureViewport(tester);
            final semantics = tester.ensureSemantics();
            try {
              var selectedCriterion = JourneyCriterion.fastest;
              var expanded = false;
              var standardRoutesTapped = false;
              final tabs = journeyCriterionTabs(showStairStatus: true, [
                _sampleJourney('a', 28, 1, [
                  JourneyAlternativeCategory.fastest,
                ]),
                _sampleJourney('b', 33, 0, [
                  JourneyAlternativeCategory.fewestTransfers,
                ]),
                _sampleJourney('c', 38, 0, [
                  JourneyAlternativeCategory.stairFree,
                ], stairFree: true),
              ]);
              final notices = journeyStairStatusNotices(
                const JourneyStairFreeAlternative(
                  status: JourneyStairFreeAlternativeStatus.notFound,
                  facilityStatus: JourneyStairFreeFacilityStatus.applied,
                ),
              );

              await tester.pumpWidget(
                _matrixHost(
                  brightness: item.brightness,
                  textScale: item.textScale,
                  child: StatefulBuilder(
                    builder: (context, setState) => SingleChildScrollView(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          JourneyCriterionTabBar(
                            tabs: tabs,
                            selected: selectedCriterion,
                            onSelect: (next) => setState(
                              () => selectedCriterion = next.criterion,
                            ),
                            lastTrainSelected: false,
                            onLastTrain: () {},
                          ),
                          const SizedBox(height: 12),
                          JourneyStairStatusNotices(notices: notices),
                          const SizedBox(height: 12),
                          JourneyTransferGuideSteps(
                            legIndex: 1,
                            steps: const ['1) 엘리베이터 이용', '2) 지하 2층 환승통로 이동'],
                            expanded: expanded,
                            onToggle: () =>
                                setState(() => expanded = !expanded),
                          ),
                          const SizedBox(height: 12),
                          JourneyStepFreeUnavailablePanel(
                            copy: journeyFailureCopy(
                              JourneyErrorDispositions.lookup(
                                JourneyOperation.searchJourneys,
                                422,
                                JourneyErrorCode
                                    .accessibilityConstraintUnsatisfied,
                              ),
                            ),
                            onShowStandardRoutes: () =>
                                setState(() => standardRoutesTapped = true),
                            onReselectStations: () {},
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              );
              await tester.pumpAndSettle();

              final toggleFinder = find.byKey(
                const Key('journey-transfer-guide-toggle-1'),
              );
              expect(
                tester.getSize(toggleFinder).height,
                greaterThanOrEqualTo(48),
              );
              await tester.ensureVisible(toggleFinder);
              await tester.tap(toggleFinder);
              await tester.pumpAndSettle();
              expect(expanded, isTrue);
              expect(find.text('1) 엘리베이터 이용'), findsOneWidget);

              final standardBtn = find.byKey(
                const Key('journey-show-standard-routes-button'),
              );
              expect(
                tester.getSize(standardBtn).height,
                greaterThanOrEqualTo(48),
              );
              await tester.ensureVisible(standardBtn);
              await tester.tap(standardBtn);
              await tester.pumpAndSettle();
              expect(standardRoutesTapped, isTrue);

              expect(tester.takeException(), isNull);
            } finally {
              semantics.dispose();
            }
          },
        );
      }
    },
  );

  group(
    'network_map popover accessibility & theme matrix (light/dark x 1.0x/2.0x)',
    () {
      for (final item in _matrixCases) {
        testWidgets(
          'renders popover cleanly and handles slot actions (${item.label})',
          (tester) async {
            _configureViewport(tester);
            final semantics = tester.ensureSemantics();
            try {
              final tappedActions = <RouteDraftSlot>[];
              var realtimeTapped = false;
              var timetableTapped = false;
              var detailTapped = false;

              await tester.pumpWidget(
                _matrixHost(
                  brightness: item.brightness,
                  textScale: item.textScale,
                  child: Center(
                    child: SingleChildScrollView(
                      child: StationPopoverMenu(
                        width: item.textScale > 1.5 ? 320 : 232,
                        stationName: '강남역',
                        selectedSlots: const {RouteDraftSlot.origin},
                        disabledSlots: const {RouteDraftSlot.destination},
                        onAction: tappedActions.add,
                        onClose: () {},
                        onRealtime: () => realtimeTapped = true,
                        onTimetable: () => timetableTapped = true,
                        onDetail: () => detailTapped = true,
                      ),
                    ),
                  ),
                ),
              );
              await tester.pumpAndSettle();

              expect(find.text('강남역'), findsOneWidget);

              final l10n = AppLocalizations.of(
                tester.element(find.byType(StationPopoverMenu)),
              );
              final originTile = find.text(
                l10n.networkMapRoleClearLabel(l10n.networkMapRouteSlotOrigin),
              );
              final destinationTile = find.text(
                l10n.networkMapRouteSlotDestination,
              );
              final realtimeTile = find.text(l10n.networkMapPopoverRealtime);
              final timetableTile = find.text(l10n.networkMapPopoverTimetable);
              final detailTile = find.text(l10n.networkMapPopoverDetail);

              await tester.tap(originTile);
              await tester.tap(destinationTile);
              await tester.tap(realtimeTile);
              await tester.tap(timetableTile);
              await tester.tap(detailTile);
              await tester.pumpAndSettle();

              expect(tappedActions, [RouteDraftSlot.origin]);
              expect(realtimeTapped, isTrue);
              expect(timetableTapped, isTrue);
              expect(detailTapped, isTrue);

              expect(tester.takeException(), isNull);
            } finally {
              semantics.dispose();
            }
          },
        );
      }
    },
  );
}
