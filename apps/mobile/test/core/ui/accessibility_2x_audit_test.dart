import 'dart:ui' show CheckedState, Tristate;

import 'package:easysubway_mobile/core/external/kakao_map_launcher.dart';
import 'package:easysubway_mobile/features/journey/presentation/journey_search_screen.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_labels_cache.dart';
import 'package:easysubway_mobile/features/network_map/data/network_map_owner_nodes_cache.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_chrome_controls.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/features/stations/application/station_detail_controller.dart';
import 'package:easysubway_mobile/features/stations/domain/station_line.dart';
import 'package:easysubway_mobile/features/stations/domain/station_models.dart';
import 'package:easysubway_mobile/features/stations/domain/station_repositories.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_detail_body.dart';
import 'package:easysubway_mobile/features/stations/presentation/station_timetable_screen.dart';
import 'package:easysubway_mobile/mobile_error_reporter.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';

import '../../support/core_screen_sweep_fixtures.dart';
import '../../support/core_screen_sweep_screens.dart';
import '../../support/full_tap_target_guideline.dart';
import '../../support/ios_text_scale.dart';
import '../../support/journey_result_fixture.dart';

// 2026-08-12 06:00 KST. 화면은 now를 서울 시각으로 바꿔 쓰므로 UTC 순간으로 고정해
// 실행 기기의 시간대(개발 기기 KST, CI UTC)와 무관하게 같은 시간대가 선택된다.
final _timetableNow = DateTime.utc(2026, 8, 11, 21, 0);

class _TestTimetableRepository implements StationTimetableRepository {
  @override
  Future<StationTimetable> loadStationTimetable({
    required String stationId,
    required String lineId,
    required StationTimetableDayType dayType,
    required DateTime referenceDate,
  }) async {
    return StationTimetable(
      stationId: stationId,
      lineId: lineId,
      dayType: dayType,
      directions: const [
        StationTimetableDirection(
          name: '인천공항2터미널·서울역 방면',
          departures: [
            StationTimetableDeparture(
              directionName: '인천공항2터미널·서울역 방면',
              seconds: 6 * 3600 + 10 * 60,
              destination: '인천공항2터미널',
              servicePattern: 'EXPRESS',
            ),
            StationTimetableDeparture(
              directionName: '인천공항2터미널·서울역 방면',
              seconds: 7 * 3600 + 25 * 60,
              destination: '김포공항',
            ),
          ],
        ),
        StationTimetableDirection(
          name: '청량리·덕소 방면',
          departures: [
            StationTimetableDeparture(
              directionName: '청량리·덕소 방면',
              seconds: 6 * 3600 + 15 * 60,
              destination: '팔당',
            ),
          ],
        ),
      ],
    );
  }

  @override
  Future<StationTimetable> loadStationTimetableForDate({
    required String stationId,
    required String lineId,
    required DateTime date,
  }) => loadStationTimetable(
    stationId: stationId,
    lineId: lineId,
    dayType: StationTimetableDayType.weekday,
    referenceDate: date,
  );

  @override
  Future<StationTimetable> loadNextStationTimetable({
    required String stationId,
    required String lineId,
    required DateTime asOf,
    int horizonDays = 1,
  }) => loadStationTimetableForDate(
    stationId: stationId,
    lineId: lineId,
    date: asOf,
  );
}

Future<void> _pumpAt2x(
  WidgetTester tester,
  Widget child, {
  Size size = const Size(360, 800),
}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  await tester.pumpWidget(
    MaterialApp(
      builder: (context, widget) => MediaQuery(
        data: MediaQuery.of(context).copyWith(
          textScaler: const TextScaler.linear(2.0),
          padding: const EdgeInsets.only(top: 24),
        ),
        child: widget!,
      ),
      home: child,
    ),
  );
  await tester.pumpAndSettle();
}

void _expectMinTouchTarget(WidgetTester tester, Finder finder, String label) {
  expect(finder, findsOneWidget, reason: '$label 존재');
  final size = tester.getSize(finder);
  expect(size.width, greaterThanOrEqualTo(48.0), reason: '$label 최소 폭 48dp');
  expect(size.height, greaterThanOrEqualTo(48.0), reason: '$label 최소 높이 48dp');
}

void main() {
  testWidgets('역 시간표는 2.0x 글자 확대에서 overflow 없이 48dp 터치 영역과 Semantics를 유지한다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpAt2x(
        tester,
        StationTimetableScreen(
          stationId: 'station-gongdeok',
          stationName: '디지털미디어시티',
          lines: const [
            StationSearchLine(
              id: 'gyeongui',
              name: '경의·중앙선',
              color: '#77C4A3',
              stationCode: 'K316',
            ),
            StationSearchLine(
              id: 'arex',
              name: '공항철도',
              color: '#0090D2',
              stationCode: 'A04',
            ),
          ],
          repository: _TestTimetableRepository(),
          now: _timetableNow,
        ),
      );

      expect(tester.takeException(), isNull);
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableDay-weekday')),
        '평일 탭',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableDay-saturday')),
        '토요일 탭',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableDay-sundayHoliday')),
        '공휴일 라디오',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableBackButton')),
        '뒤로가기 버튼',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableLine-gyeongui')),
        '노선 칩',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableFilter-급행')),
        '급행 체크박스',
      );
      // 정적 방면 헤더가 존재하고 시간 칩·첫·막차 버튼은 없다.
      expect(
        find.byKey(const Key('stationTimetableDirection-인천공항2터미널·서울역 방면')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('stationTimetableFilter-첫·막차')),
        findsNothing,
      );
      expect(find.text('5시'), findsNothing);
      expect(find.text('7시'), findsNothing);

      final weekdaySemantics = tester
          .getSemantics(find.bySemanticsLabel('평일'))
          .getSemanticsData();
      expect(weekdaySemantics.flagsCollection.isButton, isTrue);
      expect(weekdaySemantics.flagsCollection.isSelected, Tristate.isTrue);

      final expressSemantics = tester
          .getSemantics(find.byKey(const Key('stationTimetableFilter-급행')))
          .getSemanticsData();
      expect(expressSemantics.flagsCollection.isButton, isTrue);
      expect(expressSemantics.flagsCollection.isChecked, CheckedState.isFalse);

      await tester.tap(find.byKey(const Key('stationTimetableFilter-급행')));
      await tester.pumpAndSettle();
      expect(
        tester
            .getSemantics(find.byKey(const Key('stationTimetableFilter-급행')))
            .getSemanticsData()
            .flagsCollection
            .isChecked,
        CheckedState.isTrue,
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('역 시간표 1.0x에서는 요일 라디오와 급행 체크박스가 한 줄에 가로로 놓인다', (tester) async {
    tester.view.physicalSize = const Size(412, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        home: StationTimetableScreen(
          stationId: 'station-gangnam',
          stationName: '강남',
          lines: const [
            StationSearchLine(
              id: 'seoul-2',
              name: '2호선',
              color: '#00A84D',
              stationCode: '222',
            ),
          ],
          repository: _TestTimetableRepository(),
          now: _timetableNow,
        ),
      ),
    );
    await tester.pumpAndSettle();

    final weekdayRect = tester.getRect(
      find.byKey(const Key('stationTimetableDay-weekday')),
    );
    final holidayRect = tester.getRect(
      find.byKey(const Key('stationTimetableDay-sundayHoliday')),
    );
    final expressRect = tester.getRect(
      find.byKey(const Key('stationTimetableFilter-급행')),
    );
    expect(find.byKey(const Key('stationTimetableFilter-첫·막차')), findsNothing);
    expect(holidayRect.center.dy, closeTo(weekdayRect.center.dy, 2.0));
    expect(expressRect.center.dy, closeTo(weekdayRect.center.dy, 2.0));
    expect(expressRect.left, greaterThan(holidayRect.right));
  });

  testWidgets('경로 탐색 화면은 2.0x 글자 확대 360dp 폭에서 overflow 없이 48dp 터치 영역을 지킨다', (
    tester,
  ) async {
    final semantics = tester.ensureSemantics();
    try {
      await _pumpAt2x(
        tester,
        JourneySearchScreen(
          repository: FixtureJourneyRepository(),
          attestor: const FixtureIntegrityAttestor(),
          draft: RouteDraft(
            origin: const RouteDraftStation(
              id: fixtureOriginStationId,
              nameKo: '강남',
            ),
            destination: const RouteDraftStation(
              id: fixtureDestinationStationId,
              nameKo: '양재',
            ),
            lastModifiedAt: DateTime.utc(2026, 8, 12),
          ),
          mobilityType: 'STANDARD',
          onShellBackToHome: () {},
          journeyNow: () => DateTime.utc(2026, 8, 12),
        ),
      );
      expect(tester.takeException(), isNull);

      expect(find.byKey(const Key('walking-pace-slow')), findsNothing);
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('journey-departure-bar-time')),
        '출발 시각 버튼',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('journey-departure-bar-next')),
        '다음열차 버튼',
      );

      await tester.tap(find.byKey(const Key('journey-search-submit-button')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);

      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('journey-last-train-tab')),
        '막차 탭',
      );
    } finally {
      semantics.dispose();
    }
  });

  testWidgets(
    '역 상세 상단 액션 줄은 2.0x 글자 확대 360dp 폭에서 overflow 없이 48dp 터치 영역을 지킨다',
    (tester) async {
      await _pumpAt2x(
        tester,
        Scaffold(
          body: StationDetailBody(
            state: const StationDetailState(
              status: StationDetailStatus.success,
              detail: StationDetail(
                id: 'station-seoul',
                nameKo: '서울역',
                nameEn: 'Seoul Station',
                region: '수도권',
                dataQualityLevel: 'LEVEL_1',
                lastVerifiedAt: '2026-09-27',
                latitude: 37.5547,
                longitude: 126.9707,
                lines: [
                  StationSearchLine(
                    id: 'seoul-1',
                    name: '수도권 1호선',
                    color: '#0052A4',
                    stationCode: '133',
                  ),
                ],
              ),
              exits: [],
              facilities: [],
            ),
            onRetryRealtime: () {},
            onOpenFacilityReport: (_) async {},
            mapLauncher: const UrlLauncherKakaoMapLauncher(),
          ),
        ),
      );
      expect(tester.takeException(), isNull);

      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationDetailSetOriginButton')),
        '출발 버튼',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationDetailSetDestinationButton')),
        '도착 버튼',
      );
      _expectMinTouchTarget(
        tester,
        find.byKey(const Key('stationTimetableButton')),
        '시간표 버튼',
      );
    },
  );

  testWidgets('노선도 검색창은 idle·검색 모드 모두 2.0x 글자 확대에서 overflow나 잘림이 없다', (
    tester,
  ) async {
    await _pumpAt2x(
      tester,
      Scaffold(
        body: NetworkMapTopBar(
          regions: const [NetworkMapRegion(name: '수도권')],
          selectedRegion: '수도권',
          onMenuTap: () {},
          onSearchTap: () {},
          onRegionSelected: (_) {},
          routeDraftListenable: ValueNotifier<int>(0),
          routeDraft: () => const RouteDraft.empty(),
          isWaypointRowVisible: () => false,
          onOpenWaypointSlot: () {},
          onClearOrigin: () {},
          onClearDestination: () {},
          onClearWaypoint: () {},
          onReorderDraft: (_, _) {},
          roleColorForSlot: (_) => Colors.black,
        ),
      ),
    );
    expect(tester.takeException(), isNull);

    _expectMinTouchTarget(
      tester,
      find.byKey(const Key('networkMapRegionDropdown')),
      '지역 드롭다운',
    );
    _expectMinTouchTarget(
      tester,
      find.byKey(const Key('stationSearchButton')),
      '노선도 검색 진입 버튼',
    );
    _expectMinTouchTarget(
      tester,
      find.byKey(const Key('networkMapMenuButton')),
      '메뉴 버튼',
    );

    final hintFinder = find.text('역명 검색');
    expect(hintFinder, findsOneWidget);
    final hintParagraph = tester.renderObject<RenderParagraph>(hintFinder);
    expect(hintParagraph.didExceedMaxLines, isFalse);
    final buttonBoxHeight = tester
        .getSize(find.byKey(const Key('heroStationSearchButton')))
        .height;
    expect(
      hintParagraph.textSize.height,
      lessThanOrEqualTo(buttonBoxHeight + 0.01),
    );

    await _pumpAt2x(
      tester,
      Scaffold(
        body: NetworkMapChrome(
          topBar: NetworkMapTopBar(
            regions: const [NetworkMapRegion(name: '수도권')],
            selectedRegion: '수도권',
            onMenuTap: () {},
            onSearchTap: () {},
            searchMode: true,
            onSearchBack: () {},
            onRegionSelected: (_) {},
            routeDraftListenable: ValueNotifier<int>(0),
            routeDraft: () => const RouteDraft.empty(),
            isWaypointRowVisible: () => false,
            onOpenWaypointSlot: () {},
            onClearOrigin: () {},
            onClearDestination: () {},
            onClearWaypoint: () {},
            onReorderDraft: (_, _) {},
            roleColorForSlot: (_) => Colors.black,
          ),
          disruptionBanner: null,
          searchMode: true,
          searchBody: const SizedBox(
            key: Key('auditSearchBody'),
            child: Text('검색 결과 영역'),
          ),
          nearbyPanelVisible: false,
          nearbyPanelExpanded: false,
          nearbyPanel: const SizedBox(),
          nearbyLookupMessage: null,
          onCurrentLocationTap: () {},
          child: const SizedBox(),
        ),
      ),
    );
    expect(tester.takeException(), isNull);

    final searchBarBottom = tester
        .getBottomLeft(
          find.descendant(
            of: find.byKey(const Key('networkMapTopBar')),
            matching: find.byKey(const Key('networkMapTopBarDivider')),
          ),
        )
        .dy;
    final searchBodyTop = tester
        .getTopLeft(find.byKey(const Key('auditSearchBody')))
        .dy;
    expect(searchBodyTop, greaterThanOrEqualTo(searchBarBottom - 0.5));
  });

  group('실기 규격 접근성 스모크 회귀', () {
    const coreScreenNames = <String>[
      '홈(노선도)',
      '좌측 메뉴',
      '역 검색',
      '역 상세(출구 지도 안내)',
      '경로 결과·상세',
      '알림함',
    ];
    final coreScreens = [
      for (final name in coreScreenNames)
        sweepScreens.singleWhere((entry) => entry.name == name),
    ];
    const deviceProfiles = [
      (
        name: 'Android Pixel 7',
        platform: TargetPlatform.android,
        physicalSize: Size(1080, 2400),
        dpr: 2.625,
        padding: FakeViewPadding(top: 63, bottom: 126),
        largeTextLabel: '2.0x',
        largeTextScale: 2.0,
        guideline: androidTapTargetGuideline,
        fullGuideline: FullTapTargetGuideline(androidMinTapTarget),
      ),
      (
        name: 'iOS iPhone 17 Pro',
        platform: TargetPlatform.iOS,
        physicalSize: Size(1206, 2622),
        dpr: 3.0,
        padding: FakeViewPadding(top: 177, bottom: 102),
        largeTextLabel: 'AX5 3.12x',
        largeTextScale: iosAx5TextScale,
        guideline: iOSTapTargetGuideline,
        fullGuideline: FullTapTargetGuideline(iosMinTapTarget),
      ),
    ];

    setUp(() {
      primeNetworkMapOwnerLabelsCacheForTest(const {});
      primeNetworkMapOwnerNodesCacheForTest(const {});
    });
    tearDown(() {
      resetNetworkMapOwnerLabelsCacheForTest();
      resetNetworkMapOwnerNodesCacheForTest();
    });

    Future<void> runProfileSweep(
      WidgetTester tester, {
      required SweepScreen screen,
      required TargetPlatform platform,
      required Size physicalSize,
      required double dpr,
      required FakeViewPadding padding,
      required double textScale,
      required AccessibilityGuideline guideline,
      required AccessibilityGuideline fullGuideline,
      required bool onDevice,
    }) async {
      final semantics = tester.ensureSemantics();
      tester.view.devicePixelRatio = dpr;
      tester.view.physicalSize = physicalSize;
      tester.view.padding = padding;
      tester.platformDispatcher.textScaleFactorTestValue = textScale;
      addTearDown(() {
        tester.view.reset();
        tester.platformDispatcher.clearTextScaleFactorTestValue();
      });

      Future<void> checkScreen() async {
        final navigatorKey = GlobalKey<NavigatorState>();
        const theme = SweepTheme.standard;
        await tester.pumpWidget(
          buildSweepApp(
            navigatorKey: navigatorKey,
            onboardingState: screen.onboardingState(theme),
            stationResults: screen.stationResults,
            inboxLoad: screen.inboxLoad,
            realtimeRepository: SweepRealtimeRepository(),
            onboardingStore: screen.onboardingStore,
            dataPackUpdateStateRepository: screen.dataPackUpdateStateRepository,
          ),
        );
        if (screen.onboardingStore == null) {
          await tester.pumpAndSettle();
        } else {
          await tester.pump();
        }
        await screen.open(
          SweepScreenContext(
            tester: tester,
            navigatorKey: navigatorKey,
            theme: theme,
            onDevice: onDevice,
          ),
        );
        if (screen.name == '역 상세(출구 지도 안내)') {
          await scrollStationDetailTo(tester, screen.shown);
        }
        expect(screen.shown, findsOneWidget);
        if (screen.name == '경로 결과·상세') {
          final nextBox = tester.renderObject<RenderBox>(
            find.byKey(const Key('journey-departure-bar-next')),
          );
          expect(
            nextBox.size.height,
            greaterThanOrEqualTo(platform == TargetPlatform.iOS ? 44.0 : 48.0),
          );
        }
        await expectLater(tester, meetsGuideline(guideline));
        await expectLater(tester, meetsGuideline(fullGuideline));
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
        expect(tester.takeException(), isNull);
      }

      try {
        if (screen.inboxLoad != SweepInboxLoad.normal) {
          final reportedErrors = <FlutterErrorDetails>[];
          final originalOnError = FlutterError.onError;
          FlutterError.onError = reportedErrors.add;
          try {
            await runWithMobileErrorReporter(reportedErrors.add, checkScreen);
          } finally {
            FlutterError.onError = originalOnError;
          }
          expect(reportedErrors, isNotEmpty);
          expect(
            reportedErrors.where(
              (details) => details.exceptionAsString().contains('overflowed'),
            ),
            isEmpty,
          );
        } else {
          await checkScreen();
        }
      } finally {
        semantics.dispose();
      }
    }

    for (final profile in deviceProfiles) {
      for (final screen in coreScreens) {
        testWidgets(
          '${profile.name} ${profile.largeTextLabel} - ${screen.name}는 탭 영역·라벨·overflow 기준을 통과한다',
          variant: TargetPlatformVariant.only(profile.platform),
          (tester) => runProfileSweep(
            tester,
            screen: screen,
            platform: profile.platform,
            physicalSize: profile.physicalSize,
            dpr: profile.dpr,
            padding: profile.padding,
            textScale: profile.largeTextScale,
            guideline: profile.guideline,
            fullGuideline: profile.fullGuideline,
            onDevice: true,
          ),
        );
      }

      for (final screen in sweepScreens) {
        testWidgets(
          '${profile.name} 1.0x - ${screen.name}: 실기 뷰포트에서 열리고 탭 영역·라벨·overflow 기준을 통과한다',
          variant: TargetPlatformVariant.only(profile.platform),
          (tester) => runProfileSweep(
            tester,
            screen: screen,
            platform: profile.platform,
            physicalSize: profile.physicalSize,
            dpr: profile.dpr,
            padding: profile.padding,
            textScale: 1.0,
            guideline: profile.guideline,
            fullGuideline: profile.fullGuideline,
            onDevice: false,
          ),
        );
      }
    }

    testWidgets(
      'verticalScrollableIn은 앞선 가로 Scrollable을 건너뛰고 scrollAndTapEntry는 아래·위 지연 항목을 모두 누른다',
      (tester) async {
        final tapped = <int>[];
        await tester.pumpWidget(
          MaterialApp(
            home: Scaffold(
              key: const Key('mixedScrollContainer'),
              body: Column(
                children: [
                  SizedBox(
                    height: 56,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      children: [
                        for (var i = 0; i < 8; i++)
                          SizedBox(width: 100, child: Text('칩 $i')),
                      ],
                    ),
                  ),
                  Expanded(
                    child: ListView.builder(
                      itemCount: 30,
                      itemBuilder: (context, index) => SizedBox(
                        height: 80,
                        child: TextButton(
                          key: Key('lazyRow-$index'),
                          onPressed: () => tapped.add(index),
                          child: Text('항목 $index'),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
        final verticalScrollable = verticalScrollableIn(
          const Key('mixedScrollContainer'),
        );
        expect(find.byKey(const Key('lazyRow-29')), findsNothing);
        await scrollAndTapEntry(
          tester,
          find.byKey(const Key('lazyRow-29')),
          scrollable: verticalScrollable,
        );
        expect(tapped, [29]);
        // 최하단까지 스크롤하면 0번 항목은 위쪽 cacheExtent 밖으로 언마운트된다.
        expect(find.byKey(const Key('lazyRow-0')), findsNothing);
        await scrollAndTapEntry(
          tester,
          find.byKey(const Key('lazyRow-0')),
          scrollable: verticalScrollable,
        );
        expect(tapped, [29, 0]);
      },
    );
  });
}
