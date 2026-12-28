part of '../widget_test.dart';

void _registerSearchWidgetTests() {
  test('지원되는 대표 이동 유형은 Journey V3 재검색 대상으로 유지한다', () {
    for (final mobilityType in [
      'STANDARD',
      'SENIOR',
      'LUGGAGE',
      'WHEELCHAIR',
    ]) {
      expect(_favoriteRoute(mobilityType: mobilityType).canReSearch, isTrue);
    }
  });

  testWidgets('즐겨찾기 재검색은 legacy transport scope를 Journey V3에 전달하지 않는다', (
    tester,
  ) async {
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [
        _favoriteRoute(
          mobilityType: 'WHEELCHAIR',
          transportScope: RouteTransportScope.subwayAndItxCheongchun,
        ),
      ],
    );
    final routeDraftController = RouteDraftController();
    routeDraftController.setWaypoint(
      const RouteDraftStation(id: 'station-old-waypoint', nameKo: '기존 경유역'),
    );
    String? restoredMobilityType;
    RouteDraft? restoredDraft;

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: favoriteRouteRepository,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openFavoriteList(
      tester,
      routeDraftController: routeDraftController,
      onOpenRouteSearch: (draft, mobilityType) async {
        restoredDraft = draft;
        restoredMobilityType = mobilityType;
      },
    );
    await tester.tap(find.text('상록수역 → 사당역'));
    await tester.pumpAndSettle();

    expect(restoredMobilityType, 'WHEELCHAIR');
    expect(restoredDraft?.origin?.id, 'station-sangnoksu');
    expect(restoredDraft?.destination?.id, 'station-sadang');
    expect(restoredDraft?.waypoint, isNull);
  });

  testWidgets('역 검색은 검색 버튼 없이 타이핑(디바운스)만으로 결과를 보여준다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    // 버튼 탭·키보드 액션 없이 디바운스 시간만 지나면 검색된다.
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(repository.requestedQueries, ['상록수']);
    expect(find.text('상록수역'), findsOneWidget);
    // 검색창 아래 검색 버튼·노선 필터·전체 노선 진입이 없다.
    expect(find.byKey(const Key('stationSearchSubmitButton')), findsNothing);
    expect(find.text('노선 필터 펼치기'), findsNothing);
    expect(find.text('전체 노선'), findsNothing);
  });

  testWidgets('역 검색은 접근성 표시가 포함된 백엔드 결과를 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      // #2419: in-place 검색은 지도 선택 지역으로 결과를 거르므로
      // fake 지도 지역과 결과 region을 수도권으로 맞춘다.
      networkMapRegionNames: const ['수도권'],
      nextResults: [
        const StationSearchResult(
          id: 'station-sangnoksu',
          nameKo: '상록수',
          nameEn: 'Sangnoksu',
          region: '수도권',
          dataQualityLevel: 'LEVEL_1',
          lastVerifiedAt: '2026-06-12',
          lines: [
            StationSearchLine(
              id: 'seoul-4',
              name: '수도권 4호선',
              color: '#00A5DE',
              stationCode: '448',
            ),
            StationSearchLine(
              id: 'korail-gyeongui-jungang',
              name: '경의중앙선',
              color: '#75C5A1',
              stationCode: 'K232',
            ),
          ],
        ),
      ],
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await tester.tap(find.byKey(const Key('stationSearchButton')));
      await tester.pumpAndSettle();

      expect(
        find.descendant(
          of: find.byType(AppBar),
          matching: find.text('지금은 상록수역·사당역 구간을 안내해요'),
        ),
        findsNothing,
      );
      final searchInput = tester.widget<TextField>(
        find.byKey(const Key('stationSearchInput')),
      );
      expect(searchInput.decoration?.hintText, '역명 검색');
      expect(searchInput.decoration?.hintText, isNot('예: 상록수'));
      expect(find.text('역 이름을 입력해 주세요.'), findsNothing);
      expect(find.bySemanticsLabel('역명 검색'), findsOneWidget);
      expect(find.bySemanticsLabel('역 이름 입력'), findsNothing);
      // #1933 placeholder는 부유 라벨이 아니라 박스 내부 수직 중앙의
      // hintText다. floatingLabelBehavior를 지정하면 실기기에서 hint가
      // 박스 상단 테두리 위로 떠오르는 회귀가 있어 미지정이 계약이다.
      expect(searchInput.decoration?.floatingLabelBehavior, isNull);
      // #2082 실기기 재작업: hint 중앙 정렬은 고유 높이 필드 + Center 위젯으로
      // 얻으며, 실기기(Noto Sans KR)에서는 오프셋 0으로 정합함을 픽셀 판독으로 확인했다
      // (docs/2082-qa, 정본). FlutterTest 테스트 폰트에서는 InputDecorator 중앙
      // 정렬 오차로 hint 중심이 박스 중심에서 십수 px 벗어날 수 있으므로, 여기서는
      // hint가 박스 세로 범위 안에 온전히 들어오는지(=부유 라벨이 아님)를 폰트
      // 메트릭 독립적으로 계약으로 잡는다.
      final searchBoxRect = tester.getRect(
        find.byKey(const Key('heroStationSearchInputBox')),
      );
      final searchHintCenterDy = tester.getCenter(find.text('역명 검색')).dy;
      expect(searchHintCenterDy, greaterThan(searchBoxRect.top));
      expect(searchHintCenterDy, lessThan(searchBoxRect.bottom));
      expect(find.byKey(const Key('stationSearchSubmitButton')), findsNothing);
      // #1933: 홈 in-place 검색 모드에는 주변 역 버튼이 없다(둘러보기 주변 역은
      // 좌측 메뉴로 연다). ≡는 ←로 바뀌고 지역 선택기는 유지된다.
      expect(find.byKey(const Key('nearbyStationSearchButton')), findsNothing);
      expect(
        find.byKey(const Key('networkMapSearchBackButton')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('networkMapMenuButton')), findsNothing);
      expect(find.byKey(const Key('mapRegionTabs')), findsNothing);

      await tester.enterText(
        find.byKey(const Key('stationSearchInput')),
        '상록수',
      );
      await tester.pump();
      // 검색 버튼은 제거됐고, in-place 모드에는 주변 역 버튼이 없다.
      expect(find.byKey(const Key('stationSearchSubmitButton')), findsNothing);
      expect(find.byKey(const Key('nearbyStationSearchButton')), findsNothing);
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await tester.pumpAndSettle();

      // 입력 즉시 검색 + 키보드 검색 액션으로 같은 질의가 두 번 나갈 수 있다.
      expect(repository.requestedQueries, isNotEmpty);
      expect(repository.requestedQueries, everyElement(equals('상록수')));
      // 역이 지나는 노선마다 한 행씩(각 행 우측에 색 배지). '+N' 요약 없음.
      expect(find.byKey(const Key('stationLineBadge-seoul-4')), findsOneWidget);
      expect(
        find.byKey(const Key('stationLineBadge-korail-gyeongui-jungang')),
        findsOneWidget,
      );
      // 부가 텍스트(거리/노선 요약)·지역명은 결과 행에 노출하지 않는다.
      // (상단 지역 선택기 라벨의 '수도권'과는 별개다 — #2419)
      expect(find.text('수도권 4호선, 경의중앙선'), findsNothing);
      expect(
        find.descendant(
          of: find.byKey(
            const Key('stationSearchResult-station-sangnoksu-seoul-4'),
          ),
          matching: find.text('수도권'),
        ),
        findsNothing,
      );
      // 기본 레벨(LEVEL_1) 품질 필러는 목록에서 감춘다(#1477). 시맨틱에는 유지.
      expect(find.text('일부 정보는 확인 중이에요'), findsNothing);
      expect(find.text('출처 확인 필요'), findsNothing);
      expect(find.bySemanticsLabel('검색 결과 2개'), findsOneWidget);
      // 호선별 행은 각각 독립 선택 시맨틱·즐겨찾기 키를 갖는다.
      expect(find.bySemanticsLabel('상록수역, 수도권 4호선, 선택'), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역, 경의중앙선, 선택'), findsOneWidget);
      expect(
        tester.getSemantics(find.bySemanticsLabel('상록수역, 수도권 4호선, 선택')),
        isSemantics(
          label: '상록수역, 수도권 4호선, 선택',
          isButton: true,
          hasTapAction: true,
        ),
      );
      expect(
        find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-4')),
        findsOneWidget,
      );
      expect(
        find.byKey(
          const Key(
            'stationSearchResult-station-sangnoksu-korail-gyeongui-jungang',
          ),
        ),
        findsOneWidget,
      );
      final resultTileSize = tester.getSize(
        find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-4')),
      );
      expect(resultTileSize.height, lessThanOrEqualTo(112));

      final lineBadgeFinder = find.byKey(const Key('stationLineBadge-seoul-4'));
      final lineBadgeSize = tester.getSize(lineBadgeFinder);
      expect(lineBadgeSize.width, 20);
      expect(lineBadgeSize.height, 20);

      expect(
        find.descendant(of: lineBadgeFinder, matching: find.byType(Image)),
        findsNothing,
      );
      final lineBadgeDecoration =
          tester
                  .widget<DecoratedBox>(
                    find.descendant(
                      of: lineBadgeFinder,
                      matching: find.byType(DecoratedBox),
                    ),
                  )
                  .decoration
              as ShapeDecoration;
      expect(lineBadgeDecoration.color, stationLineColor('#009BCE'));
      expect(lineBadgeDecoration.shape, isA<CircleBorder>());
      expect(
        find.descendant(of: lineBadgeFinder, matching: find.text('4')),
        findsOneWidget,
      );

      await tester.enterText(find.byKey(const Key('stationSearchInput')), '');
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('stationSearchSubmitButton')), findsNothing);
      // in-place 모드에는 주변 역 버튼이 없다. 비우면 결과만 사라진다.
      expect(find.byKey(const Key('nearbyStationSearchButton')), findsNothing);
      expect(
        find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-4')),
        findsNothing,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('역 검색 결과 핵심 문구는 시스템 글자 크기에서 한 줄 말줄임으로 고정하지 않는다', (tester) async {
    final longStationName = '김포공항국제선환승센터';
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '김포': [
          StationSearchResult(
            id: 'station-gimpo-airport',
            nameKo: longStationName,
            nameEn: 'gimpo-airport',
            region: '수도권',
            dataQualityLevel: 'LEVEL_1',
            dataSourceType: 'OFFICIAL_FILE',
            lastVerifiedAt: '2026-06-13',
            distanceMeters: 1280,
            lines: const [
              StationSearchLine(
                id: 'seoul-9',
                name: '수도권 9호선 급행',
                color: '#BDB092',
                stationCode: '902',
              ),
              StationSearchLine(
                id: 'airport-railroad',
                name: '공항철도 직통 일반 공용',
                color: '#006D9D',
                stationCode: 'A05',
              ),
            ],
          ),
        ],
      },
    );

    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(textScaler: TextScaler.linear(2.0)),
        child: buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '김포');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    // #1933: 결과 행은 부가 문구·거리 요약 없이 역명만 노출한다. 환승역은 노선마다
    // 한 행씩 펼치므로 역명 Text가 노선 수만큼 있다. 각 행의 역명은 시스템 글자
    // 크기에서도 한 줄 말줄임으로 고정하지 않는다.
    final nameWidgets = find.text('$longStationName역');
    expect(nameWidgets, findsNWidgets(2));
    for (final nameWidget in tester.widgetList<Text>(nameWidgets)) {
      expect(nameWidget.maxLines, isNot(1));
      expect(nameWidget.overflow, isNot(TextOverflow.ellipsis));
    }
    // 노선 요약 부가 문구는 더 이상 행에 렌더링하지 않는다.
    expect(
      find.text('현재 위치에서 1.3km · 수도권 9호선 급행, 공항철도 직통 일반 공용'),
      findsNothing,
    );
    // 품질 문구 "일부 정보는 확인 중이에요"는 별도 semantic label 테스트에서 유지한다.
  });

  testWidgets('#2109 홈 in-place 검색 결과 탭은 역을 지도에서 포커스하고 역 말풍선을 연다', (
    tester,
  ) async {
    // #2109: 홈 노선도 상단바 인플레이스 검색에서는 결과 행에 인라인 출발/도착
    // 역할 버튼을 두지 않는다. 결과 행을 탭하면 상세를 밀지 않고 검색을 닫은 뒤
    // 해당 역을 지도에서 포커스하고 부채꼴 역 말풍선(역 액션 메뉴)를 띄운다. 출발/
    // 도착 지정은 이 역 말풍선로 수렴한다(역할 버튼 IA는 결과 행에서 제거됨).
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: _freshGpsLocationProvider(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    // 결과 행에는 더 이상 인라인 출발/도착 역할 버튼이 없다.
    expect(
      find.byKey(const Key('stationRoleOrigin-station-sangnoksu')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('stationRoleDestination-station-sangnoksu')),
      findsNothing,
    );
    expect(find.bySemanticsLabel('상록수역을 출발역으로 설정'), findsNothing);

    // 결과 행 탭 = 검색 종료 + 역 포커스 + 역 말풍선.
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-2')),
    );
    await tester.pumpAndSettle();

    // 상세 라우트를 밀지 않고 인플레이스 검색이 종료되어 노선도로 돌아온다.
    expect(find.byKey(const Key('stationSearchInput')), findsNothing);
    expect(find.byType(StationDetailScreen), findsNothing);
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    // 포커스한 역의 부채꼴 역 말풍선과 해당 역 하단 정보 패널이 함께 나타난다.
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(find.text('상록수'), findsOneWidget);
  });

  testWidgets('#2200 검색 선택으로 연 주변역 패널 body가 화면 안에 실제 크기로 렌더된다', (tester) async {
    // 오너 QA 회귀 방지(#2207): 툴바(토글)만 뜨고 하단 body(노선 바)가
    // 사라지는 증상을 막는다. 존재만이 아니라 히트테스트 가능한 크기와 화면
    // 안 배치까지 단언한다.
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: _freshGpsLocationProvider(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-2')),
    );
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    final track = find.byKey(const Key('nearbyStationLineBarTrack'));
    expect(track, findsOneWidget);
    final trackSize = tester.getSize(track);
    final trackRect = tester.getRect(track);
    expect(trackSize.width, greaterThan(0), reason: '노선 바 폭이 0이면 body가 붕괴한 것');
    expect(
      trackSize.height,
      greaterThan(0),
      reason: '노선 바 높이가 0이면 body가 붕괴한 것',
    );
    expect(trackRect.top, greaterThanOrEqualTo(0), reason: '노선 바가 화면 위로 벗어남');
    expect(
      trackRect.bottom,
      lessThanOrEqualTo(844),
      reason: '노선 바가 화면 아래로 벗어남',
    );
  });

  testWidgets('#2200 GPS 주변역 패널 body가 화면 안에 실제 크기로 렌더된다', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          distanceMeters: 180,
        ),
      ],
    );
    await _pumpNetworkMapForGpsTest(
      tester,
      repository: repository,
      locationProvider: _freshGpsLocationProvider(),
      realtimeRepository: _RecordingRealtimeRepository(),
    );
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    final track = find.byKey(const Key('nearbyStationLineBarTrack'));
    expect(track, findsOneWidget);
    final trackSize = tester.getSize(track);
    final trackRect = tester.getRect(track);
    expect(trackSize.width, greaterThan(0));
    expect(trackSize.height, greaterThan(0));
    expect(trackRect.top, greaterThanOrEqualTo(0));
    expect(trackRect.bottom, lessThanOrEqualTo(844));
  });

  testWidgets('#2109 검색 선택은 지도에서 직접 선택한 역을 교체한다', (tester) async {
    final repository = FakeStationSearchRepository(
      queryResults: {
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
      networkMapRegionNames: const ['수도권'],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);

    // 지도에서 고른 뒤 교체는 홈 in-place 검색으로 한다(메뉴 검색은 상세로 감).
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '사당');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sadang-seoul-2')),
    );
    await tester.pumpAndSettle();

    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('사당역, 출발 지정됨'), findsOneWidget);
    expect(find.bySemanticsLabel('상록수역, 출발 지정됨'), findsNothing);
  });

  testWidgets('#2109 역 말풍선은 역명 라벨 없이 상세 진입을 제공한다', (tester) async {
    final repository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
      networkMapRegionNames: const ['수도권'],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: _freshGpsLocationProvider(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-2')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.byType(StationDetailScreen), findsNothing);
    expect(find.bySemanticsLabel('상록수역 상세 보기'), findsNothing);
    expect(find.bySemanticsLabel('상세 보기'), findsOneWidget);

    await tester.tap(find.bySemanticsLabel('상세 보기'));
    await tester.pumpAndSettle();

    expect(find.byType(StationDetailScreen), findsNothing);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
      findsOneWidget,
    );
    expect(find.byType(StationDetailBody), findsOneWidget);
  });

  testWidgets('메뉴 역 검색 결과 탭은 상세를 열고 뒤로가면 검색 목록으로 돌아온다', (tester) async {
    final repository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
      networkMapRegionNames: const ['수도권'],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openStationSearchScreenViaMenu(tester);
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sangnoksu-seoul-2')),
    );
    await tester.pumpAndSettle();

    expect(find.byType(StationDetailScreen), findsOneWidget);
    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
    // 검색은 시트 아래(offstage)에 남아 있어야 한다.
    expect(
      find.byKey(const Key('stationSearchScreen'), skipOffstage: false),
      findsOneWidget,
    );
    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);

    await tester.tap(find.byKey(const Key('stationDetailCloseButton')));
    await tester.pumpAndSettle();

    expect(find.byType(StationDetailScreen), findsNothing);
    expect(find.byKey(const Key('stationDetailSheet')), findsNothing);
    expect(find.byKey(const Key('stationSearchScreen')), findsOneWidget);
    expect(find.byKey(const Key('stationSearchInput')), findsOneWidget);
    expect(find.text('상록수'), findsWidgets);
  });

  testWidgets('하단 역 정보 패널의 역 이름을 탭하면 상세로 이동한다', (tester) async {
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
          distanceMeters: 180,
        ),
      ],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: locationProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('nearbyStationLineBarStationName')));
    await tester.pumpAndSettle();

    // #2436: 역 이름 탭은 전체 화면 확장. 상단 실시간/시간표 요약은 유지하고
    // Body는 「지금 열차」중복 없이 아래에 붙는다.
    expect(find.byType(StationDetailScreen), findsNothing);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
      findsOneWidget,
    );
    expect(find.byType(StationDetailBody), findsOneWidget);
    expect(
      find.byKey(const Key('nearbyStationLineBarStationName')),
      findsOneWidget,
    );
    expect(find.text('지금 열차'), findsNothing);

    await tester.tap(find.byKey(const Key('networkMapNearbyPanelCloseButton')));
    await tester.pumpAndSettle();
    expect(find.byType(StationDetailScreen), findsNothing);
    expect(find.byType(StationDetailBody), findsNothing);
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanelExpanded')),
      findsNothing,
    );
  });

  testWidgets('#2109 GPS 패널 뒤 in-place 검색 결과 탭은 해당 역 패널로 교체한다', (tester) async {
    // GPS와 홈 in-place 검색은 역 말풍선·하단 패널 채널로 수렴한다. GPS가 먼저
    // 연 상록수 패널 뒤 사당 검색 결과를 탭하면 같은 패널이 사당 정보로 바뀐다.
    final locationProvider = FakeCurrentLocationProvider(
      location: _freshCurrentLocation(),
      needsPermissionRequest: false,
    );
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
      nearbyResults: [
        _stationResult(
          id: 'station-sangnoksu',
          name: '상록수',
          distanceMeters: 180,
        ),
      ],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: locationProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // GPS는 최근접 역 하나의 역 말풍선과 하단 패널을 함께 연다.
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );

    // 홈 in-place 검색 → 결과 탭.
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '사당');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sadang-seoul-2')),
    );
    await tester.pumpAndSettle();

    // 검색 결과도 같은 단일 역 말풍선로 수렴하고 하단 패널은 사당으로 교체된다.
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(find.text('사당'), findsOneWidget);
    expect(find.text('상록수'), findsNothing);
  });

  testWidgets('#2109 검색 선택 뒤 늦게 끝난 GPS 요청은 선택 역을 덮지 않는다', (tester) async {
    final nearbyCompleter = Completer<List<StationSearchResult>>();
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
      nearbyCompleter: nearbyCompleter,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        locationProvider: _freshGpsLocationProvider(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '사당');
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('stationSearchResult-station-sadang-seoul-2')),
    );
    await tester.pumpAndSettle();
    expect(find.text('사당'), findsOneWidget);

    nearbyCompleter.complete([
      _stationResult(id: 'station-sangnoksu', name: '상록수'),
    ]);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapNearbyStationPanel')),
      findsOneWidget,
    );
    expect(find.text('사당'), findsOneWidget);
    expect(find.text('상록수'), findsNothing);
  });

  testWidgets('#1933 홈 검색바 탭은 같은 화면에서 in-place 검색 모드로 전환한다', (tester) async {
    final repository = FakeStationSearchRepository();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    // 별도 StationSearchScreen 라우트를 밀지 않고 같은 노선도 화면에 머문다.
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byType(StationSearchScreen), findsNothing);
    // ≡ 메뉴 버튼이 ← 뒤로 버튼으로 바뀌고, 지역 선택기는 유지되며, 실제 입력
    // 필드가 나타난다.
    expect(find.byKey(const Key('networkMapMenuButton')), findsNothing);
    expect(find.byKey(const Key('networkMapSearchBackButton')), findsOneWidget);
    expect(find.byKey(const Key('mapRegionTabs')), findsNothing);
    expect(find.byKey(const Key('stationSearchInput')), findsOneWidget);
    // 검색 모드 구분선은 역 검색 화면과 같이 선만(mapChrome 드롭 없음).
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapTopBarDivider')),
        matching: find.byType(CustomPaint),
      ),
      findsNothing,
    );
  });

  testWidgets('#1933 in-place 검색 입력은 디바운스 후 자동완성 결과를 보여준다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권'],
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    // 버튼 탭·키보드 액션 없이 디바운스(300ms)만 지나면 검색된다.
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    expect(repository.requestedQueries, ['상록수']);
    expect(find.text('상록수역'), findsOneWidget);
    // in-place 결과 목록에서도 별도 라우트를 밀지 않는다.
    expect(find.byType(StationSearchScreen), findsNothing);
  });

  testWidgets('#1933 in-place 검색은 ← 또는 시스템 back으로 종료하고 지도로 복귀한다', (
    tester,
  ) async {
    final repository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // 진입 → 타이핑으로 검색 상태를 만든 뒤 ← 버튼으로 종료한다.
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapSearchBackButton')));
    await tester.pumpAndSettle();

    // ≡ 복귀, ← 소멸, 입력 필드 소멸, idle 검색 필드 복귀.
    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapSearchBackButton')), findsNothing);
    expect(find.byKey(const Key('stationSearchInput')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byType(StationSearchScreen), findsNothing);

    // 다시 진입 → 시스템 back(handlePopRoute)으로도 종료된다.
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationSearchInput')), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapSearchBackButton')), findsNothing);
    expect(find.byKey(const Key('stationSearchInput')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
  });

  testWidgets('역 검색 화면에는 내 주변 역 찾기 버튼이 없고 상단바 계약을 유지한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openStationSearchScreenViaMenu(tester);

      final stationSearchScaffold = tester.widget<Scaffold>(
        find.byKey(const Key('stationSearchScreen')),
      );
      expect(
        stationSearchScaffold.backgroundColor,
        EasySubwayAccessibleColors.surface,
      );
      final stationSearchAppBar = tester.widget<Material>(
        find.byKey(const Key('stationSearchAppBar')),
      );
      expect(
        stationSearchAppBar.color,
        EasySubwayAccessibleColors.topBarSurface,
      );
      expect(
        tester
            .getSize(find.byKey(const Key('stationSearchTopBarContent')))
            .height,
        easySubwayTopBarContentHeight,
      );
      expect(
        Theme.of(
          tester.element(find.byKey(const Key('stationSearchScreen'))),
        ).appBarTheme.backgroundColor,
        EasySubwayAccessibleColors.topBarSurface,
      );
      expect(find.text('역 검색'), findsNothing);
      expect(
        find.descendant(
          of: find.byKey(const Key('stationSearchAppBar')),
          matching: find.byKey(const Key('stationSearchInput')),
        ),
        findsOneWidget,
      );
      expect(
        find.descendant(
          of: find.byKey(const Key('stationSearchAppBar')),
          matching: find.byKey(const Key('stationSearchRegionIndicator')),
        ),
        findsNothing,
      );
      expect(
        find.byKey(const Key('stationSearchHeaderDivider')),
        findsOneWidget,
      );
      expect(find.byKey(const Key('nearbyStationSearchButton')), findsNothing);
      expect(find.text('내 주변 역 찾기'), findsNothing);
      expect(find.text('내 주변 역 다시 찾기'), findsNothing);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('역명 검색 빈 결과에는 위치 권한 대안 안내를 보여주지 않는다', (tester) async {
    final repository = FakeStationSearchRepository();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '없는역');
    await tester.pump();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    expect(repository.requestedQueries, isNotEmpty);
    expect(repository.requestedQueries, everyElement(equals('없는역')));
    expect(find.text('검색 결과가 없습니다.'), findsOneWidget);
    expect(find.byKey(const Key('stationSearchEmptyState')), findsOneWidget);
    expect(find.byKey(const Key('stationSearchEmptyImage')), findsOneWidget);
    expect(find.text('역명으로 검색하면 현재 위치를 쓰지 않아도 계속 이용할 수 있습니다.'), findsNothing);
    expect(
      find.bySemanticsLabel('도움말, 역명으로 검색하면 현재 위치를 쓰지 않아도 계속 이용할 수 있습니다.'),
      findsNothing,
    );
  });

  testWidgets('역 검색 결과는 기본 품질 문구를 숨기고 노선별 선택 Semantics를 제공한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      nextResults: [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      networkMapRegionNames: const ['수도권'],
    );
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await _openStationSearchScreenViaMenu(tester);
      await tester.enterText(
        find.byKey(const Key('stationSearchInput')),
        '상록수',
      );
      await tester.pumpAndSettle();
      await tester.testTextInput.receiveAction(TextInputAction.search);
      await tester.pumpAndSettle();

      expect(find.text('일부 정보는 확인 중이에요'), findsNothing);
      expect(find.text('출처 공식 파일'), findsNothing);
      expect(find.text('상록수역'), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역, 수도권 2호선, 선택'), findsOneWidget);
      expect(find.byIcon(Icons.star_border), findsNothing);
      expect(
        find.descendant(
          of: find.byKey(
            const Key('stationSearchResult-station-sangnoksu-seoul-2'),
          ),
          matching: find.byType(IconButton),
        ),
        findsNothing,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('역 검색 결과는 쿼리 하이라이트를 입히고 서버 순서를 그대로 둔다', (tester) async {
    final repository = FakeStationSearchRepository(
      nextResults: [
        _stationResult(id: 'station-gangbyeon', name: '강변'),
        _stationResult(id: 'station-seoul-univ', name: '서울대입구'),
        _stationResult(id: 'station-seoul-forest', name: '서울숲'),
      ],
      networkMapRegionNames: const ['수도권'],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(
          favorites: [
            _favoriteStation(id: 'station-seoul-forest', name: '서울숲'),
          ],
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await _openStationSearchScreenViaMenu(tester);
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '서울');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    final resultOrder = [
      for (final id in [
        'station-gangbyeon',
        'station-seoul-univ',
        'station-seoul-forest',
      ])
        tester
            .getTopLeft(find.byKey(Key('stationSearchResult-$id-seoul-2')))
            .dy,
    ];
    expect(resultOrder[0], lessThan(resultOrder[1]));
    expect(resultOrder[1], lessThan(resultOrder[2]));

    // 쿼리 일치 구간은 브랜드 하이라이트 span을 갖는다.
    final richTexts = tester.widgetList<RichText>(find.byType(RichText));
    final hasHighlight = richTexts.any((rich) {
      var found = false;
      rich.text.visitChildren((span) {
        if (span is TextSpan &&
            span.text == '서울' &&
            span.style?.color ==
                EasySubwayAccessibleColors.searchMatchHighlight) {
          found = true;
        }
        return true;
      });
      return found;
    });
    expect(hasHighlight, isTrue);
  });

  testWidgets('역 검색 결과는 역·호선 쌍마다 한 행으로 서버 순서대로 보인다', (tester) async {
    final sadangLines = const [
      StationSearchLine(
        id: 'seoul-2',
        name: '수도권 2호선',
        color: '#00A84D',
        stationCode: '226',
      ),
      StationSearchLine(
        id: 'seoul-4',
        name: '수도권 4호선',
        color: '#00A5DE',
        stationCode: '433',
      ),
    ];
    final repository = FakeStationSearchRepository(
      nextResults: [
        _stationResult(id: 'station-sadang', name: '사당', lines: sadangLines),
        _stationResult(id: 'station-sangnoksu', name: '상록수'),
      ],
      networkMapRegionNames: const ['수도권'],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await _openStationSearchScreenViaMenu(tester);
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '사');
    await tester.pumpAndSettle();
    await tester.testTextInput.receiveAction(TextInputAction.search);
    await tester.pumpAndSettle();

    double yOf(String key) => tester.getTopLeft(find.byKey(Key(key))).dy;

    expect(
      yOf('stationSearchResult-station-sadang-seoul-2'),
      lessThan(yOf('stationSearchResult-station-sadang-seoul-4')),
    );
    expect(
      yOf('stationSearchResult-station-sadang-seoul-4'),
      lessThan(yOf('stationSearchResult-station-sangnoksu-seoul-2')),
    );
  });
}
