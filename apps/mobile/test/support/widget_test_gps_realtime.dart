part of '../widget_test.dart';

// Pinned midday KST (2026-07-08 12:00:00 KST) prevents midnight/03:00 rollover flakes.
final DateTime _gpsRealtimeFixedNowUtc = DateTime.utc(2026, 7, 8, 3, 0);

WidgetTesterCallback _withGpsRealtimeClock(WidgetTesterCallback callback) {
  return (tester) =>
      withClock(Clock.fixed(_gpsRealtimeFixedNowUtc), () => callback(tester));
}

void _registerGpsRealtimeWidgetTests() {
  testWidgets('노선도 현재위치 버튼은 최근접 역 역 말풍선과 하단 패널을 보여준다', (tester) async {
    final locationProvider = FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequest: false,
    );
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          distanceMeters: 230,
        ),
      ],
    );

    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: locationProvider,
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    expect(repository.requestedNearbyLimits, [1]);
    expect(locationProvider.requestCount, 1);
    expect(repository.requestedNearbyLocations, hasLength(1));
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(find.text('상록수'), findsOneWidget);
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.byKey(const Key('networkMapBottomAdBanner')), findsNothing);
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('GPS 하단 패널은 환승 호선을 탭으로 구분하고 선택 호선을 재조회한다', (tester) async {
    const lines = [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '222',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '454',
      ),
    ];
    final realtimeRepository = _RecordingRealtimeRepository();
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', lines: lines),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: realtimeRepository,
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(find.text('상록수'), findsOneWidget);
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-2')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('stationLineBadgeTab-seoul-4')),
      findsOneWidget,
    );
    expect(
      tester.getSize(find.byKey(const Key('stationLineBadgeTab-seoul-2'))),
      const Size(48, 48),
    );
    expect(
      tester.getSize(
        find.byKey(const Key('stationLineBadgeIndicator-seoul-2')),
      ),
      const Size(24, 1.5),
    );
    expect(realtimeRepository.queries.last.lineId, 'seoul-2');

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pumpAndSettle();

    expect(realtimeRepository.queries.last.lineId, 'seoul-4');
  });

  testWidgets(
    'GPS 하단 패널 시간표는 같은 방면의 다음 두 열차를 각각 한 줄로 표시한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final secondDeparture = StationTimetableDeparture(
        directionName: '오이도',
        seconds: departure.seconds + 300,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(
                  name: '오이도',
                  departures: [departure, secondDeparture],
                ),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        // 기본 탭은 시간표. 실시간 토글 회귀를 위해 fresh 응답을 둔다.
        realtimeRepository: _FreshRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pumpAndSettle();
      // 2버튼 세그먼트 토글(#2200). 초기 선택은 시간표.
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
        findsOneWidget,
      );

      // 방면 제목은 열당 1개 헤더로 올라가고, 그 아래 두 시각이 각각 한 줄.
      expect(find.text('오이도 방면'), findsOneWidget);
      for (final item in [departure, secondDeparture]) {
        final timeFinder = find.text(item.timeLabel);
        expect(timeFinder, findsOneWidget);
        expect(
          tester.widget<Text>(timeFinder).style?.color,
          EasySubwayAccessibleColors.contentSecondary,
        );
        expect(
          find.bySemanticsLabel(RegExp(RegExp.escape(item.semanticLabel))),
          findsOneWidget,
        );
      }
      expect(
        tester
            .getSize(find.byKey(const Key('networkMapNearbyDataSourceToggle')))
            .height,
        greaterThanOrEqualTo(48),
      );

      // '실시간' 세그먼트를 눌러 전환 후 복귀.
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
    }),
  );

  testWidgets(
    '시간표 선택 중 실시간 prefetch 실패는 선택 상태를 변경하지 않는다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _UnavailableRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pumpAndSettle();

      // #2453: 기본 시간표 탭에서 prefetch unavailable은 탭을 바꾸지 않는다.
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(find.text('오이도 방면'), findsOneWidget);
      expect(find.text(departure.timeLabel), findsOneWidget);
    }),
  );

  testWidgets(
    'GPS 하단 패널은 늦은 실시간 prefetch에도 시간표 선택을 유지한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _HangingRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      // #2453: 기본 시간표 탭은 hanging 실시간과 무관하게 즉시 유지된다.
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(find.text(departure.timeLabel), findsOneWidget);
      expect(
        find.byKey(const Key('networkMapNearbyArrivalLoading')),
        findsNothing,
      );
    }),
  );

  testWidgets('GPS 하단 패널은 조회 완료 전에도 첫 프레임에 시간표 골격과 패널을 표시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    addTearDown(() {
      if (!timetableCompleter.isCompleted) {
        timetableCompleter.complete(
          _stationTimetable(
            StationTimetableDayType.weekday,
            directions: const [],
          ),
        );
      }
    });
    final repository = _HangingTimetableStationRepository(
      completer: timetableCompleter,
      stationDetail: _stationDetail(
        id: 'station-sangnoksu',
        name: '상록수',
        lines: const [
          StationSearchLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            stationCode: '448',
          ),
        ],
      ),
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: const [
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '448',
            ),
          ],
        ),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _HangingRealtimeRepository(),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    // GPS 역 확정 후 공통 오픈이 첫 프레임에 패널을 그린다. settle 금지.
    await tester.pump();
    await tester.pump();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
    expect(
      find.descendant(
        of: panel,
        matching: find.byType(CircularProgressIndicator),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyTimetableSkeleton')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('반월 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('한대앞 방면')),
      findsOneWidget,
    );

    // hanging realtime .timeout(2s) FakeTimer를 dispose 전에 비운다.
    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
  });

  testWidgets('검색 선택은 조회 완료 전에 하단 패널을 표시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    addTearDown(() {
      if (!timetableCompleter.isCompleted) {
        timetableCompleter.complete(
          _stationTimetable(
            StationTimetableDayType.weekday,
            directions: const [],
          ),
        );
      }
    });
    const sangnoksuLines = [
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '448',
      ),
    ];
    final repository = _HangingTimetableStationRepository(
      completer: timetableCompleter,
      stationDetail: _stationDetail(
        id: 'station-sangnoksu',
        name: '상록수',
        lines: sangnoksuLines,
      ),
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '상록수': [
          _stationResult(
            id: 'station-sangnoksu',
            name: '상록수',
            lines: sangnoksuLines,
          ),
        ],
      },
    );
    final searchHistoryRepository = FakeSearchHistoryRepository(const []);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: _freshGpsLocationProvider(),
        searchHistoryRepository: searchHistoryRepository,
        realtimeRepository: _HangingRealtimeRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-4')),
    );
    // 조회 완료 전 첫 프레임: settle 없이 패널·시간표 골격이 보여야 한다.
    await tester.pump();

    expect(searchHistoryRepository.recordedQueries, isNotEmpty);
    expect(searchHistoryRepository.recordedQueries, everyElement('상록수'));
    expect(searchHistoryRepository.recordedRegions, contains('수도권'));

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
    expect(
      find.descendant(
        of: panel,
        matching: find.byType(CircularProgressIndicator),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyTimetableSkeleton')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('상록수')),
      findsOneWidget,
    );

    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
  });

  testWidgets('GPS 하단 패널 시간표는 로컬 조회 전에도 스피너 없이 방면 골격을 표시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    addTearDown(() {
      if (!timetableCompleter.isCompleted) {
        timetableCompleter.complete(
          _stationTimetable(
            StationTimetableDayType.weekday,
            directions: const [],
          ),
        );
      }
    });
    final repository = _sangnoksuHangingTimetableRepository(timetableCompleter);
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      // 기본 탭은 시간표. 시간표만 hanging으로 첫 프레임 골격을 검증한다.
      realtimeRepository: _FreshRealtimeRepository(),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    // 첫 프레임 계약: settle 없이 pump로 시간표 골격이 보여야 한다.
    await tester.pump();
    await tester.pump();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
    expect(
      find.descendant(
        of: panel,
        matching: find.byType(CircularProgressIndicator),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyTimetableLoading')),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyTimetableSkeleton')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('반월 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('한대앞 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('시간표 정보 없음')),
      findsNothing,
    );
    expect(
      find.descendant(of: panel, matching: find.text('-')),
      findsNWidgets(2),
    );
    expect(find.bySemanticsLabel('반월 방면, 불러오는 중'), findsOneWidget);
    expect(find.bySemanticsLabel('한대앞 방면, 불러오는 중'), findsOneWidget);
  });

  testWidgets('GPS 하단 패널 시간표 조회가 실패하면 불러오는 중이 끝나고 정보 없음으로 바뀐다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    final repository = _sangnoksuHangingTimetableRepository(timetableCompleter);
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _FreshRealtimeRepository(),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump();
    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(
      find.descendant(of: panel, matching: find.text('-')),
      findsNWidgets(2),
    );

    timetableCompleter.completeError(
      const StationTimetableUnavailable('timetable-unavailable'),
    );
    await tester.pumpAndSettle();

    expect(
      find.descendant(of: panel, matching: find.text('시간표 정보 없음')),
      findsNWidgets(2),
    );
    expect(find.descendant(of: panel, matching: find.text('-')), findsNothing);
    expect(find.bySemanticsLabel('반월 방면, 불러오는 중'), findsNothing);
    expect(find.bySemanticsLabel('한대앞 방면, 불러오는 중'), findsNothing);
  });

  testWidgets('실시간 탭은 응답 전에도 스피너 없이 방면 골격을 표시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final realtimeCompleter = Completer<RealtimeSnapshot>();
    addTearDown(() {
      if (!realtimeCompleter.isCompleted) {
        realtimeCompleter.complete(const RealtimeSnapshot.unavailable());
      }
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: const [
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '448',
            ),
          ],
        ),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _CompleterRealtimeRepository(realtimeCompleter),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    // GPS 조회는 완료하되 hanging 실시간 Future는 settle하지 않는다.
    await tester.pump();
    await tester.pump();
    // 기본은 시간표이므로 실시간 탭을 명시한 뒤 골격 계약을 검증한다.
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
        matching: find.text('실시간'),
      ),
    );
    await tester.pump();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
    expect(
      find.descendant(
        of: panel,
        matching: find.byType(CircularProgressIndicator),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyArrivalLoading')),
      ),
      findsNothing,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyArrivalSkeleton')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('반월 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('한대앞 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('실시간 정보 없음')),
      findsNothing,
    );
    expect(
      find.descendant(of: panel, matching: find.text('-')),
      findsNWidgets(2),
    );
    expect(find.bySemanticsLabel('반월 방면, 불러오는 중'), findsOneWidget);

    // 실시간 .timeout(2s)이 끝나 응답이 없다고 확정되면 그때 정보 없음을 쓴다.
    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
    expect(
      find.descendant(of: panel, matching: find.text('실시간 정보 없음')),
      findsNWidgets(2),
    );
    expect(find.bySemanticsLabel('반월 방면, 불러오는 중'), findsNothing);
  });

  testWidgets(
    '실시간 성공 후 다시 실시간을 선택하면 직전 도착을 즉시 표시한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _FreshRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pumpAndSettle();
      final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(
        find.descendant(of: panel, matching: find.text('오이도')),
        findsOneWidget,
      );

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      // 첫 프레임: 직전 성공 캐시를 settle 없이 즉시 표시.
      await tester.pump();

      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(
        find.descendant(of: panel, matching: find.text('오이도')),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.byType(CircularProgressIndicator),
        ),
        findsNothing,
      );
    }),
  );

  testWidgets('첫 실시간 선택에서 API가 지연돼도 방면 골격을 즉시 표시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final realtimeCompleter = Completer<RealtimeSnapshot>();
    addTearDown(() {
      if (!realtimeCompleter.isCompleted) {
        realtimeCompleter.complete(const RealtimeSnapshot.unavailable());
      }
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: const [
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '448',
            ),
          ],
        ),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _CompleterRealtimeRepository(realtimeCompleter),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump();

    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
        matching: find.text('실시간'),
      ),
    );
    await tester.pump();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
    expect(
      find.descendant(
        of: panel,
        matching: find.byKey(const Key('networkMapNearbyArrivalSkeleton')),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: panel,
        matching: find.byType(CircularProgressIndicator),
      ),
      findsNothing,
    );
    expect(
      find.descendant(of: panel, matching: find.text('반월 방면')),
      findsOneWidget,
    );
    expect(
      find.descendant(of: panel, matching: find.text('한대앞 방면')),
      findsOneWidget,
    );

    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
  });

  testWidgets(
    '토글 후 이전 채널 요청이 끝나도 시간표 재조회가 고아 in-flight에 막히지 않는다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final secondRealtimeCompleter = Completer<RealtimeSnapshot>();
      final timetableCompleter = Completer<StationTimetable>();
      addTearDown(() {
        if (!secondRealtimeCompleter.isCompleted) {
          secondRealtimeCompleter.complete(
            const RealtimeSnapshot.unavailable(),
          );
        }
        if (!timetableCompleter.isCompleted) {
          timetableCompleter.complete(
            const StationTimetable(
              stationId: 'station-sangnoksu',
              lineId: 'seoul-4',
              dayType: StationTimetableDayType.weekday,
              directions: [],
            ),
          );
        }
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            180,
      );
      final repository = _HangingTimetableStationRepository(
        completer: timetableCompleter,
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [
          _stationResult(
            id: 'station-sangnoksu',
            name: '상록수',
            lines: const [
              StationSearchLine(
                id: 'seoul-4',
                name: '수도권 4호선',
                color: '#00A5DE',
                stationCode: '448',
              ),
            ],
          ),
        ],
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _SequenceRealtimeRepository(
          first: const RealtimeSnapshot.unavailable(),
          second: secondRealtimeCompleter,
        ),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();

      // 오픈 prefetch 실시간 실패는 시간표 탭에서 no-op. 시간표는 hanging.
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);

      // 실시간 토글 → generation 상승 + 실시간만 재조회(두 번째 호출은 hanging).
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pump();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);

      // stale 시간표 완료. 고아 in-flight가 남으면 다음 시간표 토글이 재조회를 막는다.
      timetableCompleter.complete(
        StationTimetable(
          stationId: 'station-sangnoksu',
          lineId: 'seoul-4',
          dayType: StationTimetableDayType.weekday,
          directions: [
            StationTimetableDirection(name: '오이도', departures: [departure]),
          ],
        ),
      );
      await tester.pump();

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pump();
      await tester.pump();

      final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(
        find.descendant(of: panel, matching: find.text(departure.timeLabel)),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: panel,
          matching: find.byType(CircularProgressIndicator),
        ),
        findsNothing,
      );

      // 두 번째 실시간 Future·timeout Timer를 정리한다.
      if (!secondRealtimeCompleter.isCompleted) {
        secondRealtimeCompleter.complete(const RealtimeSnapshot.unavailable());
      }
      await tester.pump(const Duration(seconds: 2));
      await tester.pump();
    }),
  );

  testWidgets(
    '실시간 unavailable 시 시간표로 자동 전환하지 않고 대시 스켈레톤을 유지한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _UnavailableRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pumpAndSettle();

      // 수동 실시간 선택이어도 최신 요청 unavailable이면 시간표로 자동 전환하지 않고 AI 슬롭 없이 대시 스켈레톤을 유지한다.
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(find.text('실시간 도착 정보를 불러올 수 없습니다.'), findsNothing);
      expect(
        find.byKey(const Key('nearbyArrivalPanelSelectTimetableButton')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('networkMapNearbyArrivalSkeleton')),
        findsOneWidget,
      );

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(find.text(departure.timeLabel), findsOneWidget);
    }),
  );

  testWidgets(
    '실시간 empty 시 시간표로 자동 전환하지 않고 대시 스켈레톤을 유지한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _EmptyRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pumpAndSettle();

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(find.text('실시간 도착 정보를 불러올 수 없습니다.'), findsNothing);
      expect(
        find.byKey(const Key('nearbyArrivalPanelSelectTimetableButton')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('networkMapNearbyArrivalSkeleton')),
        findsOneWidget,
      );

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(find.text(departure.timeLabel), findsOneWidget);
    }),
  );

  testWidgets(
    '실시간 timeout 시 시간표로 자동 전환하지 않고 대시 스켈레톤을 유지한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _HangingRealtimeRepository(),
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pump();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);

      // 패널 실시간 timeout 상수(2초)를 실제로 흘려 폴백 없이 실패 상태를 검증한다.
      await tester.pump(const Duration(seconds: 2));
      await tester.pumpAndSettle();

      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(find.text('실시간 도착 정보를 불러올 수 없습니다.'), findsNothing);
      expect(
        find.byKey(const Key('nearbyArrivalPanelSelectTimetableButton')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('networkMapNearbyArrivalSkeleton')),
        findsOneWidget,
      );

      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('시간표'),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(find.text(departure.timeLabel), findsOneWidget);
    }),
  );

  testWidgets(
    '호선을 변경해도 현재 데이터 소스 선택을 유지한다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      // 기본 선택 호선을 4호선으로 두어 인접 방면(반월·한대앞) 골격을 바로 쓸 수 있게 한다.
      const lines = [
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '454',
        ),
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '222',
        ),
      ];
      final line2Completer = Completer<RealtimeSnapshot>();
      final line4Completer = Completer<RealtimeSnapshot>();
      addTearDown(() {
        if (!line2Completer.isCompleted) {
          line2Completer.complete(const RealtimeSnapshot.unavailable());
        }
        if (!line4Completer.isCompleted) {
          line4Completer.complete(const RealtimeSnapshot.unavailable());
        }
      });
      final realtimeRepository = _PerLineCompleterRealtimeRepository({
        'seoul-2': line2Completer,
        'seoul-4': line4Completer,
      });
      final now = journeySeoulWallTime(clock.now());
      final line2Departure = StationTimetableDeparture(
        directionName: '성수',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            180,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: lines,
        ),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [
          _stationResult(id: 'station-sangnoksu', name: '상록수', lines: lines),
        ],
        timetableLineId: 'seoul-2',
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(
                  name: '성수',
                  departures: [line2Departure],
                ),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: realtimeRepository,
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();

      final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
      // 기본 탭 시간표 + 4호선: 시간표 데이터 없음 → 인접 방면 골격.
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(
        find.descendant(of: panel, matching: find.text('반월 방면')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.text('한대앞 방면')),
        findsOneWidget,
      );

      // 2호선으로 바꿔도 시간표 선택 유지. 2호선 시간표가 오면 이전 4호선 전용 도착 텍스트는 없다.
      await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-2')));
      await tester.pump();
      await tester.pumpAndSettle();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(
        find.descendant(
          of: panel,
          matching: find.text(line2Departure.timeLabel),
        ),
        findsOneWidget,
      );

      // 다시 4호선: 시간표 유지 + 이전 호선(2호선) 시간표 시각 미노출 + 새 호선 방면.
      await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
      await tester.pump();
      expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
      expect(
        find.descendant(
          of: panel,
          matching: find.text(line2Departure.timeLabel),
        ),
        findsNothing,
      );
      expect(
        find.descendant(of: panel, matching: find.text('반월 방면')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.text('한대앞 방면')),
        findsOneWidget,
      );

      // 실시간 전환 후 호선 변경해도 실시간 선택 유지, 이전 호선 도착 텍스트 미노출.
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pump();
      line4Completer.complete(
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '방금',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '상록수',
              destination: '오이도',
              direction: '오이도',
              trainNo: '4001',
              message: '곧 도착',
              etaSeconds: 90,
            ),
          ],
        ),
      );
      await tester.pump();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(
        find.descendant(of: panel, matching: find.text('오이도')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-2')));
      await tester.pump();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(find.bySemanticsLabel('시간표 선택됨'), findsNothing);
      expect(
        find.descendant(of: panel, matching: find.text('오이도')),
        findsNothing,
      );

      line2Completer.complete(
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '방금',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-2',
              stationName: '상록수',
              destination: '성수',
              direction: '성수',
              trainNo: '2002',
              message: '곧 도착',
              etaSeconds: 60,
            ),
          ],
        ),
      );
      await tester.pump();
      expect(
        find.descendant(of: panel, matching: find.text('성수')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: panel, matching: find.text('오이도')),
        findsNothing,
      );
    }),
  );

  testWidgets('호선 변경 후 이전 호선의 늦은 실시간 응답을 무시한다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    const lines = [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '222',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '454',
      ),
    ];
    final line2Completer = Completer<RealtimeSnapshot>();
    final line4Completer = Completer<RealtimeSnapshot>();
    addTearDown(() {
      if (!line2Completer.isCompleted) {
        line2Completer.complete(const RealtimeSnapshot.unavailable());
      }
      if (!line4Completer.isCompleted) {
        line4Completer.complete(const RealtimeSnapshot.unavailable());
      }
    });
    final realtimeRepository = _PerLineCompleterRealtimeRepository({
      'seoul-2': line2Completer,
      'seoul-4': line4Completer,
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', lines: lines),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: realtimeRepository,
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump();
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
        matching: find.text('실시간'),
      ),
    );
    await tester.pump();

    await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
    await tester.pump();

    // 이전 호선(2호선)의 늦은 성공 응답은 현재 4호선 패널에 반영되면 안 된다.
    line2Completer.complete(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '방금',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-2',
            stationName: '상록수',
            destination: '성수',
            direction: '성수',
            trainNo: '2002',
            message: '곧 도착',
            etaSeconds: 60,
          ),
        ],
      ),
    );
    await tester.pump();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    expect(find.descendant(of: panel, matching: find.text('성수')), findsNothing);
    expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);

    line4Completer.complete(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '방금',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '오이도',
            direction: '오이도',
            trainNo: '4001',
            message: '곧 도착',
            etaSeconds: 90,
          ),
        ],
      ),
    );
    await tester.pump();

    expect(
      find.descendant(of: panel, matching: find.text('오이도')),
      findsOneWidget,
    );
    expect(find.descendant(of: panel, matching: find.text('성수')), findsNothing);
  });

  testWidgets(
    '이전 호선의 실시간 실패는 현재 호선을 시간표로 전환하지 않는다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      const lines = [
        StationSearchLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          stationCode: '222',
        ),
        StationSearchLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          stationCode: '454',
        ),
      ];
      final line2Completer = Completer<RealtimeSnapshot>();
      final line4Completer = Completer<RealtimeSnapshot>();
      addTearDown(() {
        if (!line2Completer.isCompleted) {
          line2Completer.complete(const RealtimeSnapshot.unavailable());
        }
        if (!line4Completer.isCompleted) {
          line4Completer.complete(const RealtimeSnapshot.unavailable());
        }
      });
      final realtimeRepository = _PerLineCompleterRealtimeRepository({
        'seoul-2': line2Completer,
        'seoul-4': line4Completer,
      });
      final now = journeySeoulWallTime(clock.now());
      final departure = StationTimetableDeparture(
        directionName: '오이도',
        seconds:
            now.hour * Duration.secondsPerHour +
            now.minute * Duration.secondsPerMinute +
            now.second +
            120,
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: lines,
        ),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [
          _stationResult(id: 'station-sangnoksu', name: '상록수', lines: lines),
        ],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(name: '오이도', departures: [departure]),
              ],
            ),
        },
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: realtimeRepository,
      );

      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();
      await tester.tap(
        find.descendant(
          of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
          matching: find.text('실시간'),
        ),
      );
      await tester.pump();

      await tester.tap(find.byKey(const Key('stationLineBadgeTab-seoul-4')));
      await tester.pump();
      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);

      // 이전 호선 실패만 완료한다. 현재 호선(4호선)은 hanging 유지해 timeout 폴백과 구분한다.
      line2Completer.complete(const RealtimeSnapshot.unavailable());
      await tester.pump();

      expect(find.bySemanticsLabel('실시간 선택됨'), findsOneWidget);
      expect(find.bySemanticsLabel('시간표 선택됨'), findsNothing);

      // 현재 호선 hanging .timeout(2s) FakeTimer를 dispose 전에 성공으로 비운다.
      line4Completer.complete(
        const RealtimeSnapshot(
          status: RealtimeSnapshotStatus.fresh,
          receivedAt: '방금',
          arrivals: [
            RealtimeArrival(
              lineId: 'seoul-4',
              stationName: '상록수',
              destination: '오이도',
              direction: '오이도',
              trainNo: '4001',
              message: '곧 도착',
              etaSeconds: 90,
            ),
          ],
        ),
      );
      await tester.pump();
    }),
  );

  testWidgets('패널을 닫은 뒤 완료된 요청은 패널 상태를 변경하지 않는다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final realtimeCompleter = Completer<RealtimeSnapshot>();
    addTearDown(() {
      if (!realtimeCompleter.isCompleted) {
        realtimeCompleter.complete(const RealtimeSnapshot.unavailable());
      }
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          lines: const [
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '448',
            ),
          ],
        ),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _CompleterRealtimeRepository(realtimeCompleter),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump();
    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
        matching: find.text('실시간'),
      ),
    );
    await tester.pump();
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('networkMapNearbyPanelCloseButton')));
    await tester.pump();
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);

    realtimeCompleter.complete(
      const RealtimeSnapshot(
        status: RealtimeSnapshotStatus.fresh,
        receivedAt: '방금',
        arrivals: [
          RealtimeArrival(
            lineId: 'seoul-4',
            stationName: '상록수',
            destination: '오이도',
            direction: '오이도',
            trainNo: '4001',
            message: '곧 도착',
            etaSeconds: 90,
          ),
        ],
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(seconds: 2));
    await tester.pump();

    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    expect(find.text('오이도'), findsNothing);
  });

  testWidgets('닫힌 최근접 패널은 늦은 시간표 typed·generic failure를 모두 무시한다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    const line = StationSearchLine(
      id: 'seoul-4',
      name: '수도권 4호선',
      color: '#00A5DE',
      stationCode: '448',
    );
    final reportedErrors = <FlutterErrorDetails>[];

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      for (final failure in <Object>[
        const StationTimetableUnavailable('TIMETABLE_NOT_COVERED'),
        StateError('server failed'),
      ]) {
        final timetableCompleter = Completer<StationTimetable>();
        final repository = _HangingTimetableStationRepository(
          completer: timetableCompleter,
          stationDetail: _stationDetail(
            id: 'station-sangnoksu',
            name: '상록수',
            lines: const [line],
          ),
          networkMapRegionNames: const ['수도권'],
          nearbyResults: [
            _stationResult(
              id: 'station-sangnoksu',
              name: '상록수',
              lines: const [line],
            ),
          ],
        );
        await _pumpNetworkMapForGpsTest(
          tester,
          repository: repository,
          locationProvider: FakeCurrentLocationProvider(
            location: _freshCurrentLocation(),
            needsPermissionRequest: false,
          ),
          realtimeRepository: _HangingRealtimeRepository(),
        );

        await tester.tap(find.byKey(const Key('nearbyStationButton')));
        await tester.pump();
        await tester.pump();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsOneWidget,
        );
        await tester.tap(
          find.byKey(const Key('networkMapNearbyPanelCloseButton')),
        );
        await tester.pump();
        timetableCompleter.completeError(failure);
        await tester.pump();
        expect(
          find.byKey(const Key('networkMapNearbyStationPanel')),
          findsNothing,
        );
        await tester.pumpWidget(const SizedBox.shrink());
        await tester.pump(const Duration(seconds: 2));
      }
    });
    expect(reportedErrors, hasLength(1));
  });

  testWidgets('최근접 패널이 mount된 현재 시간표 generic failure는 display를 비운다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    final repository = _HangingTimetableStationRepository(
      completer: timetableCompleter,
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );
    final reportedErrors = <FlutterErrorDetails>[];

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: _freshGpsLocationProvider(),
        realtimeRepository: _HangingRealtimeRepository(),
      );
      await tester.tap(find.byKey(const Key('nearbyStationButton')));
      await tester.pump();
      await tester.pump();

      timetableCompleter.completeError(StateError('server failed'));
      await tester.pump();
    });

    expect(reportedErrors, hasLength(1));
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets('unmount된 최근접 패널의 stale typed failure는 state를 건드리지 않는다', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final timetableCompleter = Completer<StationTimetable>();
    final repository = _HangingTimetableStationRepository(
      completer: timetableCompleter,
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );

    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _HangingRealtimeRepository(),
    );
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump();
    await tester.pumpWidget(const SizedBox.shrink());

    timetableCompleter.completeError(
      const StationTimetableUnavailable('TIMETABLE_NOT_COVERED'),
    );
    await tester.pump();

    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    await tester.pump(const Duration(seconds: 2));
  });

  testWidgets(
    '급행 운행 정보는 선택 UI 없이 시간표에 표시된다',
    _withGpsRealtimeClock((tester) async {
      tester.view.physicalSize = const Size(320, 1200);
      tester.view.devicePixelRatio = 1;
      addTearDown(() {
        tester.view.resetPhysicalSize();
        tester.view.resetDevicePixelRatio();
      });
      final semanticsHandle = tester.ensureSemantics();
      final now = journeySeoulWallTime(clock.now());
      final baseSeconds =
          now.hour * Duration.secondsPerHour +
          now.minute * Duration.secondsPerMinute +
          now.second;
      final localDeparture = StationTimetableDeparture(
        directionName: '오이도',
        seconds: baseSeconds + 120,
      );
      final expressDeparture = StationTimetableDeparture(
        directionName: '오이도',
        seconds: baseSeconds + 300,
        servicePattern: 'EXPRESS',
        serviceClass: 'SUBWAY',
      );
      final repository = FakeTimetableStationRepository(
        stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
        networkMapRegionNames: const ['수도권'],
        nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        timetables: {
          for (final dayType in StationTimetableDayType.values)
            dayType: _stationTimetable(
              dayType,
              directions: [
                StationTimetableDirection(
                  name: '오이도',
                  departures: [localDeparture, expressDeparture],
                ),
              ],
            ),
        },
      );

      try {
        await _pumpNetworkMapForGpsTest(
          tester,
          repository: repository,
          locationProvider: _freshGpsLocationProvider(),
          realtimeRepository: _RecordingRealtimeRepository(),
        );

        await tester.tap(find.byKey(const Key('nearbyStationButton')));
        await tester.pumpAndSettle();

        final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
        expect(panel, findsOneWidget);
        expect(find.bySemanticsLabel('시간표 선택됨'), findsOneWidget);
        expect(
          find.descendant(
            of: panel,
            matching: find.byKey(const Key('servicePatternExpressBadge')),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(of: panel, matching: find.text('급행')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: panel, matching: find.text('일반')),
          findsNothing,
        );
        expect(
          find.descendant(
            of: panel,
            matching: find.text(localDeparture.timeLabel),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: panel,
            matching: find.text(expressDeparture.timeLabel),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(
            of: panel,
            matching: find.bySemanticsLabel(RegExp('급행')),
          ),
          findsOneWidget,
        );
        expect(
          find.descendant(of: panel, matching: find.byType(ChoiceChip)),
          findsNothing,
        );
        expect(
          find.descendant(of: panel, matching: find.byType(FilterChip)),
          findsNothing,
        );
        expect(
          find.descendant(of: panel, matching: find.byType(Switch)),
          findsNothing,
        );
      } finally {
        semanticsHandle.dispose();
      }
    }),
  );

  testWidgets('GPS 하단 패널은 열차 정보가 없어도 인접역 두 방면 카드에 정보 없음을 쓴다', (tester) async {
    // #2200 QA: 실시간/시간표 데이터가 전무해도 인접역이 둘이면 "○○ 방면" 제목
    // 두 열 + 1×46 구분선을 유지하고, 데이터 없는 열에는 대시('-')만 그린다.
    final repository = FakeTimetableStationRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      timetables: {
        for (final dayType in StationTimetableDayType.values)
          dayType: _stationTimetable(dayType, directions: const []),
      },
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _RecordingRealtimeRepository(),
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(
      find.descendant(of: panel, matching: find.byType(NearbyDirectionTitle)),
      findsNWidgets(2),
    );
    expect(
      find.descendant(of: panel, matching: find.text('시간표 정보 없음')),
      findsNWidgets(2),
    );
    expect(
      tester
          .widget<Text>(
            find.descendant(of: panel, matching: find.text('시간표 정보 없음')).first,
          )
          .style
          ?.color,
      EasySubwayAccessibleColors.contentMuted,
    );

    await tester.tap(
      find.descendant(
        of: find.byKey(const Key('networkMapNearbyDataSourceToggle')),
        matching: find.text('실시간'),
      ),
    );
    await tester.pumpAndSettle();
    expect(
      find.descendant(of: panel, matching: find.text('실시간 정보 없음')),
      findsNWidgets(2),
    );
  });

  testWidgets('GPS 탭은 지도 직접 선택을 즉시 해제하고 카메라를 유지한다', (tester) async {
    final nearbyCompleter = Completer<List<StationSearchResult>>();
    final repository = FakeStationSearchRepository(
      nearbyCompleter: nearbyCompleter,
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);

    final station = find.byKey(
      const Key('networkMapStation-sangnoksu-seoul-4'),
    );
    await tester.tap(station);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    final stationCenterBeforeGps = tester.getCenter(station);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();

    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.byKey(const Key('networkMapSurface')), findsOneWidget);
    expect(tester.getCenter(station), stationCenterBeforeGps);

    nearbyCompleter.complete(const []);
    await tester.pump();
  });

  testWidgets('GPS 최근접 역은 현재 배율을 유지하고 역만 중앙에 둔다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: _gpsNetworkMapData(
        selectedRegion: '수도권',
        regions: const ['수도권'],
        centerNearestStation: true,
      ),
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);
    final initial = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    final focused = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(focused.scale, initial.scale);
    expectAtVisibleCenter(tester, focused, const Offset(430, 280));

    addTearDown(tester.view.resetPhysicalSize);
    tester.view.physicalSize = const Size(600, 1200);
    await tester.pumpAndSettle();
    final rotated = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(rotated.scale, focused.scale);
    expect(rotated.initialScale, isNot(focused.initialScale));
    expect(rotated.center, focused.center);
  });

  testWidgets('GPS 패널을 닫아도 현재 배율은 유지하고 초기 기준은 다시 계산한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: _gpsNetworkMapData(
        selectedRegion: '수도권',
        regions: const ['수도권'],
        centerNearestStation: true,
      ),
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();
    final focused = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    await tester.tap(find.byKey(const Key('networkMapNearbyPanelCloseButton')));
    await tester.pumpAndSettle();

    final closed = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(closed.scale, focused.scale);
    expect(closed.initialScale, isNot(focused.initialScale));
  });

  testWidgets('GPS 패널과 역 말풍선을 닫으면 다음 layout은 초기 카메라를 다시 계산한다', (tester) async {
    // 가로로 긴 화면에서도 접힌 시트(방면 카드 포함)가 다 보이는 높이로 시작한다.
    tester.view.physicalSize = const Size(1500, 1200);
    addTearDown(tester.view.resetPhysicalSize);
    final repository = FakeStationSearchRepository(
      networkMapData: _gpsNetworkMapData(
        selectedRegion: '수도권',
        regions: const ['수도권'],
        centerNearestStation: true,
      ),
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('networkMapNearbyPanelCloseButton')));
    await tester.pumpAndSettle();
    await _dismissStationPopover(tester);
    final beforeLayoutChange = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;

    tester.view.physicalSize = const Size(600, 1200);
    await tester.pumpAndSettle();

    final afterLayoutChange = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(afterLayoutChange.scale, isNot(beforeLayoutChange.scale));
  });

  testWidgets('GPS 테스트 위치는 위젯 테스트 시계와 동기화된 최신 위치다', (tester) async {
    final location = _freshCurrentLocation();
    expect(location.qualityStatus(), CurrentLocationQualityStatus.freshPrecise);
    expect(location.canUseForNearbySearch(), isTrue);
  });

  testWidgets('GPS 재시도는 이전 오류 메시지와 timer를 즉시 지운다', (tester) async {
    var locationAttempts = 0;
    final locationProvider = FakeCurrentLocationProvider(
      needsPermissionRequest: false,
      locationLoader: () async {
        locationAttempts++;
        if (locationAttempts == 1) {
          throw const CurrentLocationException('현재 위치를 확인하지 못했어요.');
        }
        return _freshCurrentLocation();
      },
    );
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: locationProvider,
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.text('현재 위치를 확인하지 못했어요.'), findsOneWidget);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();
    expect(find.text('현재 위치를 확인하지 못했어요.'), findsNothing);
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);

    await tester.pump(const Duration(seconds: 5));
    expect(find.text('현재 위치를 확인하지 못했어요.'), findsNothing);
  });

  testWidgets('GPS 최근접 역은 표시 지역명을 정규화한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['부산권'],
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, [null]);
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
  });

  testWidgets('GPS 다른 지역 결과는 지도와 역을 검증한 뒤에만 역 말풍선을 연다', (tester) async {
    final busanMap = Completer<NetworkMapData>();
    final viewportRepository = FakeNetworkMapViewportRepository(
      viewports: const {'부산권': Rect.fromLTWH(0, 0, 80, 80)},
    );
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산권'],
      networkMapCompletersByRegion: {'부산권': busanMap},
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: FakeCurrentLocationProvider(
        location: _freshCurrentLocation(),
        needsPermissionRequest: true,
      ),
      viewportRepository: viewportRepository,
    );
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();

    expect(repository.requestedNetworkMapRegions, [null, '부산권']);
    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);

    busanMap.complete(
      _gpsNetworkMapData(selectedRegion: '부산권', regions: const ['수도권', '부산권']),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(viewportRepository.loadedRegions, isNot(contains('부산권')));
    expect(viewportRepository.selectedRegion, '부산권');
    final camera = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(camera.scale, camera.initialScale);
  });

  testWidgets('GPS 지역 지도 load 실패는 역 말풍선을 열지 않는다', (tester) async {
    final busanMap = Completer<NetworkMapData>();
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산권'],
      networkMapCompletersByRegion: {'부산권': busanMap},
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    busanMap.completeError(StateError('부산 지도 load 실패'));
    await tester.pumpAndSettle(const Duration(milliseconds: 16));

    expect(tester.takeException(), isA<StateError>());
    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.text('주변 역을 불러오지 못했어요.'), findsOneWidget);
  });

  testWidgets('GPS 지역 지도에 최근접 역 ID가 없으면 역 말풍선을 열지 않는다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산권'],
      networkMapDataByRegion: {
        '부산권': _gpsNetworkMapData(
          selectedRegion: '부산권',
          regions: const ['수도권', '부산권'],
          includeNearestStation: false,
        ),
      },
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );
    final viewportRepository = FakeNetworkMapViewportRepository();
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      viewportRepository: viewportRepository,
    );

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle(const Duration(milliseconds: 16));

    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.text('주변 역을 불러오지 못했어요.'), findsOneWidget);
    expect(viewportRepository.selectedRegion, '수도권');
  });

  testWidgets('GPS의 오래된 비동기 결과는 일반 지역 전환을 되돌리지 않는다', (tester) async {
    final nearbyCompleter = Completer<List<StationSearchResult>>();
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '대구권', '부산권'],
      nearbyCompleter: nearbyCompleter,
    );
    await _pumpDefaultGpsNetworkMap(tester, repository);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    expect(repository.requestedNetworkMapRegions, [null]);

    await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('networkMapRegionMenuRow_대구권')));
    await tester.pumpAndSettle();
    expect(repository.requestedNetworkMapRegions, [null, '대구권']);

    nearbyCompleter.complete([
      _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
    ]);
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, [null, '대구권']);
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRegionDropdown')),
        matching: find.text('대구'),
      ),
      findsOneWidget,
    );
    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
  });

  testWidgets('GPS 지역 전환은 자동 위치 조회를 다시 시작하지 않는다', (tester) async {
    var permissionChecks = 0;
    final locationProvider = FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequestLoader: () async {
        permissionChecks++;
        return permissionChecks == 1;
      },
    );
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산권'],
      networkMapDataByRegion: {
        '부산권': _gpsNetworkMapData(
          selectedRegion: '부산권',
          regions: const ['수도권', '부산권'],
        ),
      },
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: locationProvider,
      viewportRepository: FakeNetworkMapViewportRepository(),
    );

    expect(locationProvider.permissionCheckCount, 1);
    expect(locationProvider.requestCount, 0);

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, [null, '부산권']);
    expect(locationProvider.permissionCheckCount, 1);
    expect(locationProvider.requestCount, 1);
    expect(repository.requestedNearbyLocations, hasLength(1));
    expect(repository.requestedNearbyLimits, [1]);
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
  });

  testWidgets('노선도 좌측 메뉴 하단에 광고 슬롯이 있다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();

    // debug 빌드에서는 자리 확인용 슬롯이 패널 하단에 렌더링된다.
    // (release에서는 실광고가 없으면 collapse — 노출 규칙은 #1485)
    expect(find.byKey(const Key('networkMapMenuAdBanner')), findsOneWidget);
    final bottomBannerVisibility = tester.widget<Visibility>(
      find.ancestor(
        of: find.byKey(const Key('networkMapBottomAdBanner')),
        matching: find.byType(Visibility),
      ),
    );
    expect(bottomBannerVisibility.visible, isFalse);

    await tester.tapAt(const Offset(10, 400));
    await tester.pumpAndSettle();

    final restoredVisibility = tester.widget<Visibility>(
      find.ancestor(
        of: find.byKey(const Key('networkMapBottomAdBanner')),
        matching: find.byType(Visibility),
      ),
    );
    expect(restoredVisibility.visible, isTrue);
  });

  testWidgets('노선도 chrome은 시스템 글자 크기를 따른다', (tester) async {
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    final locationProvider = FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequest: false,
    );
    final repository = FakeStationSearchRepository(
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          distanceMeters: 230,
        ),
      ],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        locationProvider: locationProvider,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(
      MediaQuery.textScalerOf(
        tester.element(find.byKey(const Key('networkMapRegionDropdown'))),
      ).scale(15),
      closeTo(30, 0.01),
    );
  });

  testWidgets('노선도 현재위치 실패는 하단 패널 대신 임시 메시지만 보여준다', (tester) async {
    final locationProvider = FakeCurrentLocationProvider(
      error: const CurrentLocationException('현재 위치를 확인하지 못했어요.'),
      needsPermissionRequest: false,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        locationProvider: locationProvider,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    expect(find.byKey(const Key('networkMapBottomAdBanner')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyLookupMessage')),
      findsOneWidget,
    );
    expect(find.text('현재 위치를 확인하지 못했어요.'), findsOneWidget);

    await tester.pump(const Duration(seconds: 5));
    await tester.pumpAndSettle();

    expect(find.text('현재 위치를 확인하지 못했어요.'), findsNothing);
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
  });

  testWidgets('노선도는 위치 권한이 이미 있으면 배율을 유지한 viewport를 저장한다', (tester) async {
    final locationProvider = FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequest: false,
    );
    final viewportRepository = FakeNetworkMapViewportRepository();
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          distanceMeters: 230,
        ),
      ],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        locationProvider: locationProvider,
        networkMapViewportRepository: viewportRepository,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(locationProvider.permissionCheckCount, 1);
    expect(locationProvider.requestCount, 1);
    expect(repository.requestedNearbyLocations, hasLength(1));
    expect(viewportRepository.loadedRegions, contains('수도권'));
    expect(viewportRepository.savedViewports['수도권'], isNotNull);
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    final camera = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(camera.scale, camera.initialScale);
  });

  testWidgets('GPS 자동 초기 focus도 타 권역의 읽기 가능한 초기 배율을 쓴다', (tester) async {
    final viewportRepository = FakeNetworkMapViewportRepository(
      viewports: const {'부산권': Rect.fromLTWH(0, 0, 80, 80)},
    );
    final repository = FakeStationSearchRepository(
      networkMapData: _gpsNetworkMapData(
        selectedRegion: '수도권',
        regions: const ['수도권', '부산권'],
      ),
      networkMapDataByRegion: {
        '부산권': _gpsNetworkMapData(
          selectedRegion: '부산권',
          regions: const ['수도권', '부산권'],
          centerNearestStation: true,
        ),
      },
      nearbyResults: [
        _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
      ],
    );

    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      viewportRepository: viewportRepository,
    );

    expect(repository.requestedNetworkMapRegions, [null, '부산권']);
    expect(viewportRepository.loadedRegions, isNot(contains('부산권')));
    expect(viewportRepository.selectedRegion, '부산권');
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    final camera = tester
        .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
        .camera;
    expect(camera.scale, camera.initialScale);
    expectAtVisibleCenter(tester, camera, const Offset(430, 280));
  });

  testWidgets('GPS 자동 타 권역 전환은 부모 지역 라벨도 갱신한다', (tester) async {
    final regionLabels = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(
            networkMapData: _gpsNetworkMapData(
              selectedRegion: '수도권',
              regions: const ['수도권', '부산'],
            ),
            networkMapDataByRegion: {
              '부산': _gpsNetworkMapData(
                selectedRegion: '부산',
                regions: const ['수도권', '부산'],
              ),
            },
            nearbyResults: [
              _stationResult(
                id: 'station-sangnoksu',
                name: '상록수',
                region: '부산',
              ),
            ],
          ),
          routeDraftController: RouteDraftController(),
          viewportRepository: FakeNetworkMapViewportRepository(),
          locationProvider: FakeCurrentLocationProvider(
            location: _freshCurrentLocation(),
            needsPermissionRequest: false,
          ),
          stationSearchRepository: FakeStationSearchRepository(
            nearbyResults: [
              _stationResult(
                id: 'station-sangnoksu',
                name: '상록수',
                region: '부산',
              ),
            ],
          ),
          onOpenStationSearch: (_, _) {},
          onRegionLabelChanged: regionLabels.add,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(regionLabels, contains('부산'));
  });

  testWidgets('GPS 자동 타 권역 응답은 진행 중 생긴 경로 초안을 바꾸지 않는다', (tester) async {
    final nearbyCompleter = Completer<List<StationSearchResult>>();
    final viewportRepository = FakeNetworkMapViewportRepository();
    final repository = FakeStationSearchRepository(
      networkMapData: _gpsNetworkMapData(
        selectedRegion: '수도권',
        regions: const ['수도권', '부산권'],
      ),
      networkMapDataByRegion: {
        '부산권': _gpsNetworkMapData(
          selectedRegion: '부산권',
          regions: const ['수도권', '부산권'],
        ),
      },
      nearbyCompleter: nearbyCompleter,
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      viewportRepository: viewportRepository,
    );
    tester
        .widget<NetworkMapScreen>(find.byType(NetworkMapScreen))
        .routeDraftController
        .setOrigin(const RouteDraftStation(id: 'origin', nameKo: '출발역'));

    nearbyCompleter.complete([
      _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
    ]);
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, [null]);
    expect(viewportRepository.selectedRegion, '수도권');
  });

  testWidgets('GPS 자동·명시 target map load 중 생긴 경로 초안은 지역 전환을 막는다', (
    tester,
  ) async {
    for (final automatic in [true, false]) {
      final busanMap = Completer<NetworkMapData>();
      final viewportRepository = FakeNetworkMapViewportRepository();
      final repository = FakeStationSearchRepository(
        networkMapData: _gpsNetworkMapData(
          selectedRegion: '수도권',
          regions: const ['수도권', '부산권'],
        ),
        networkMapCompletersByRegion: {'부산권': busanMap},
        nearbyResults: [
          _stationResult(id: 'station-sangnoksu', name: '상록수', region: '부산'),
        ],
      );
      await _pumpNetworkMapForGpsTest(
        tester,
        repository: repository,
        locationProvider: FakeCurrentLocationProvider(
          location: _freshCurrentLocation(),
          needsPermissionRequest: !automatic,
        ),
        viewportRepository: viewportRepository,
      );
      if (!automatic) {
        await tester.tap(find.byKey(const Key('nearbyStationButton')));
        await tester.pump();
      }
      expect(repository.requestedNetworkMapRegions, [null, '부산권']);

      tester
          .widget<NetworkMapScreen>(find.byType(NetworkMapScreen))
          .routeDraftController
          .setOrigin(const RouteDraftStation(id: 'origin', nameKo: '출발역'));
      busanMap.complete(
        _gpsNetworkMapData(
          selectedRegion: '부산권',
          regions: const ['수도권', '부산권'],
        ),
      );
      await tester.pumpAndSettle();

      expect(viewportRepository.selectedRegion, '수도권');
      expect(
        find.byKey(const Key('networkMapNearbyStationPanel')),
        findsNothing,
      );
      expect(
        tester
            .widget<RouteMapBasemapView>(find.byType(RouteMapBasemapView))
            .region,
        '수도권',
      );
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    }
  });

  testWidgets('저장 지역을 복원하고 없는 지역은 기본 지역 카메라로 복구한다', (tester) async {
    const fallbackViewport = Rect.fromLTWH(20, 30, 400, 240);
    final viewportRepository = FakeNetworkMapViewportRepository(
      viewports: const {'부산': fallbackViewport},
      selectedRegion: '삭제된 지역',
    );
    final fallbackMap = _gpsNetworkMapData(
      selectedRegion: '부산',
      regions: const ['부산'],
    );
    final repository = FakeStationSearchRepository(
      networkMapData: fallbackMap,
      networkMapDataByRegion: {
        '삭제된 지역': _gpsNetworkMapData(
          selectedRegion: '삭제된 지역',
          regions: const ['부산'],
          includeNearestStation: false,
        ),
      },
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        networkMapViewportRepository: viewportRepository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, ['삭제된 지역', null]);
    expect(viewportRepository.selectedRegion, '부산');
    expect(viewportRepository.loadedRegions, ['부산']);
    expect(find.byType(RouteMapBasemapView), findsOneWidget);
  });

  testWidgets('오래된 지도 load는 최신 선택 지역 preference를 덮지 않는다', (tester) async {
    final busanMap = Completer<NetworkMapData>();
    final daeguMap = Completer<NetworkMapData>();
    final bridge = NetworkMapRegionBridge();
    final viewportRepository = FakeNetworkMapViewportRepository();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(
            networkMapData: _gpsNetworkMapData(
              selectedRegion: '수도권',
              regions: const ['수도권', '부산', '대구'],
            ),
            networkMapCompletersByRegion: {'부산': busanMap, '대구': daeguMap},
          ),
          routeDraftController: RouteDraftController(),
          regionBridge: bridge,
          viewportRepository: viewportRepository,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    bridge.selectRegion('부산');
    await tester.pump();
    bridge.selectRegion('대구');
    await tester.pump();
    daeguMap.complete(
      _gpsNetworkMapData(selectedRegion: '대구', regions: const ['부산', '대구']),
    );
    await tester.pumpAndSettle();
    expect(viewportRepository.selectedRegion, '대구');

    busanMap.complete(
      _gpsNetworkMapData(selectedRegion: '부산', regions: const ['부산', '대구']),
    );
    await tester.pumpAndSettle();

    expect(viewportRepository.selectedRegion, '대구');
  });

  testWidgets('지역 preference 실패는 성공한 지도를 가리지 않는다', (tester) async {
    final errors = <FlutterErrorDetails>[];
    final previousOnError = FlutterError.onError;
    FlutterError.onError = errors.add;
    addTearDown(() => FlutterError.onError = previousOnError);

    for (final viewportRepository in [
      FakeNetworkMapViewportRepository(
        loadSelectedRegionError: StateError('load region'),
      ),
      FakeNetworkMapViewportRepository(
        saveSelectedRegionError: StateError('save region'),
      ),
      FakeNetworkMapViewportRepository(
        loadViewportError: StateError('load viewport'),
      ),
    ]) {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(
            networkMapRegionNames: const ['수도권'],
          ),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          networkMapViewportRepository: viewportRepository,
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byType(RouteMapBasemapView), findsOneWidget);
      expect(find.text('노선도를 불러오지 못했어요'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    }
    expect(errors, hasLength(3));
  });
}
