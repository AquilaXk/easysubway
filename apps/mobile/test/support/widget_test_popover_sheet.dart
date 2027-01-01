part of '../widget_test.dart';

void _registerPopoverSheetWidgetTests() {
  group('#511 역 말풍선과 시트 동작', () {
    Future<_CountingRealtimeRepository> pumpGpsStation(
      WidgetTester tester, {
      bool hangRealtime = false,
      double textScale = 1.0,
    }) async {
      tester.view.physicalSize = const Size(400, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      if (textScale != 1.0) {
        tester.platformDispatcher.textScaleFactorTestValue = textScale;
        addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      }
      final realtime = _CountingRealtimeRepository(hang: hangRealtime);
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: FakeTimetableStationRepository(
          stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          networkMapRegionNames: const ['수도권'],
          nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
          timetables: const {},
        ),
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: realtime,
      );
      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      return realtime;
    }

    testWidgets('큰 글씨에서 역 말풍선이 열린 동안 확대·현위치 버튼을 숨기고 닫으면 되돌린다', (tester) async {
      await pumpGpsStation(tester, textScale: 1.5);
      expect(find.byType(StationPopoverMenu), findsOneWidget);
      expect(find.byKey(const Key('networkMapZoomInButton')), findsNothing);
      expect(find.byKey(const Key('nearbyStationButton')), findsNothing);

      await tester.dragFrom(const Offset(20, 400), const Offset(80, 0));
      await tester.pumpAndSettle();

      expect(find.byType(StationPopoverMenu), findsNothing);
      expect(find.byKey(const Key('networkMapZoomInButton')), findsOneWidget);
      expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('말풍선의 전체 시간표는 역 시간표 화면을 열고 말풍선을 닫는다', (tester) async {
      await pumpGpsStation(tester);
      expect(find.byType(StationPopoverMenu), findsOneWidget);

      await _tapStationPopoverItem(tester, '전체 시간표');
      await tester.pumpAndSettle();

      expect(find.byType(StationTimetableScreen), findsOneWidget);
      expect(
        tester
            .widget<StationTimetableScreen>(find.byType(StationTimetableScreen))
            .stationId,
        'station-sangnoksu',
      );
      Navigator.of(tester.element(find.byType(StationTimetableScreen))).pop();
      await tester.pumpAndSettle();
      expect(find.byType(StationPopoverMenu), findsNothing);
    });

    testWidgets('말풍선의 실시간은 시트를 실시간으로 바꾸고 역 상세로 펼친다', (tester) async {
      await pumpGpsStation(tester);
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);

      await _tapStationPopoverItem(tester, '실시간');
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(
        find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
        findsOneWidget,
      );
      expect(find.byType(StationPopoverMenu), findsNothing);
    });

    testWidgets('방면 카드를 누르면 역 시간표 화면을 연다', (tester) async {
      await pumpGpsStation(tester);
      await tester.pumpAndSettle();

      await tester.tap(find.text('반월 방면'));
      await tester.pumpAndSettle();

      expect(find.byType(StationTimetableScreen), findsOneWidget);
    });

    testWidgets('새로고침은 같은 역·노선의 실시간을 다시 받는다', (tester) async {
      final realtime = await pumpGpsStation(tester);
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pumpAndSettle();
      final beforeRefresh = realtime.calls;

      await tester.tap(find.byTooltip('새로고침'));
      await tester.pumpAndSettle();

      expect(realtime.calls, beforeRefresh + 1);
      expect(realtime.lastStationId, 'station-sangnoksu');
    });

    testWidgets('실시간을 받는 중에는 새로고침을 겹쳐 보내지 않는다', (tester) async {
      final realtime = await pumpGpsStation(tester, hangRealtime: true);
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pump();
      final beforeRefresh = realtime.calls;

      await tester.tap(find.byTooltip('새로고침'));
      await tester.pump();

      expect(realtime.calls, beforeRefresh);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 10));
    });

    testWidgets('캐시가 없고 받는 중도 아닌 실시간 선택은 실시간을 다시 받는다', (tester) async {
      tester.view.physicalSize = const Size(400, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final realtime = _CountingRealtimeRepository(hang: true);
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: FakeTimetableStationRepository(
          stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          networkMapRegionNames: const ['수도권'],
          nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
          timetables: const {},
          timetableError: const StationTimetableUnavailable(
            'TIMETABLE_NOT_COVERED',
          ),
        ),
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: realtime,
      );
      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();
      Future<void> select(String label) async {
        await tester.tap(
          find.descendant(
            of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
            matching: find.text(label),
          ),
        );
        await tester.pump();
      }

      expect(realtime.calls, 1);
      await select('실시간');
      expect(realtime.calls, 1);
      await select('시간표');
      await select('실시간');

      expect(realtime.calls, 2);
      expect(realtime.lastStationId, 'station-sangnoksu');
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(seconds: 10));
    });
  });

  group('#511 역 말풍선 실시간·전체 시간표는 말풍선의 역을 따른다', () {
    final sangnoksu = _stationResult(id: 'station-sangnoksu', name: '상록수');
    final sadang = _stationResult(id: 'station-sadang', name: '사당');

    Finder popoverCell(String label) => find.descendant(
      of: find.byType(StationPopoverMenu),
      matching: find.bySemanticsLabel(label),
    );

    Future<void> pumpMap(
      WidgetTester tester,
      FakeTimetableStationRepository repository,
    ) async {
      tester.view.physicalSize = const Size(400, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _CountingRealtimeRepository(hang: false),
      );
    }

    testWidgets('시트와 같은 역의 말풍선은 전체 시간표로 그 역 시간표를 연다', (tester) async {
      await pumpMap(
        tester,
        FakeTimetableStationRepository(
          stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          networkMapRegionNames: const ['수도권'],
          queryResults: {
            '상록수': [sangnoksu],
          },
          timetables: const {},
        ),
      );
      await _tapStationByLabel(tester, '상록수역');
      await tester.pumpAndSettle();

      expect(popoverCell('전체 시간표'), findsOneWidget);
      expect(popoverCell('실시간'), findsOneWidget);
      await _tapStationPopoverItem(tester, '전체 시간표');
      await tester.pumpAndSettle();

      expect(
        tester
            .widget<StationTimetableScreen>(find.byType(StationTimetableScreen))
            .stationId,
        'station-sangnoksu',
      );
    });

    testWidgets('시트가 바뀌지 않은 채 다른 역 말풍선이 뜨면 실시간·전체 시간표 칸을 두지 않는다', (
      tester,
    ) async {
      await pumpMap(
        tester,
        FakeTimetableStationRepository(
          stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          networkMapRegionNames: const ['수도권'],
          queryResults: {
            '상록수': [sangnoksu],
          },
          timetables: const {},
        ),
      );
      await _tapStationByLabel(tester, '상록수역');
      await tester.pumpAndSettle();

      await _tapStationByLabel(tester, '사당역');
      await tester.pumpAndSettle();

      expect(
        tester
            .widget<StationPopoverMenu>(find.byType(StationPopoverMenu))
            .stationName,
        contains('사당'),
      );
      expect(popoverCell('전체 시간표'), findsNothing);
      expect(popoverCell('실시간'), findsNothing);
      expect(find.byType(StationTimetableScreen), findsNothing);
    });

    testWidgets('말풍선 역을 시트가 아직 받는 중이면 칸이 없다가 시트가 따라오면 그 역을 연다', (tester) async {
      final sadangLookup = Completer<List<StationSearchResult>>();
      addTearDown(() {
        if (!sadangLookup.isCompleted) {
          sadangLookup.complete(const []);
        }
      });
      await pumpMap(
        tester,
        _GatedSearchRepository(
          stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
          networkMapRegionNames: const ['수도권'],
          queryResults: {
            '상록수': [sangnoksu],
          },
          gates: {'사당': sadangLookup},
        ),
      );
      await _tapStationByLabel(tester, '상록수역');
      await tester.pumpAndSettle();
      await _tapStationByLabel(tester, '사당역');
      await tester.pump();

      expect(popoverCell('전체 시간표'), findsNothing);
      expect(popoverCell('실시간'), findsNothing);

      sadangLookup.complete([sadang]);
      await tester.pumpAndSettle();

      expect(popoverCell('전체 시간표'), findsOneWidget);
      await _tapStationPopoverItem(tester, '전체 시간표');
      await tester.pumpAndSettle();
      expect(
        tester
            .widget<StationTimetableScreen>(find.byType(StationTimetableScreen))
            .stationId,
        'station-sadang',
      );
    });
  });
}
