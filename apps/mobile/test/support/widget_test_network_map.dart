part of '../widget_test.dart';

void _registerNetworkMapWidgetTests() {
  testWidgets('노선도 메뉴에는 자료 제공 정보를 노출하지 않는다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    expect(find.text('자료 제공 정보'), findsNothing);
    expect(
      find.byKey(const Key('networkMapMenuDataSourcesButton')),
      findsNothing,
    );
  });

  testWidgets('노선도 지역 메뉴는 선택한 지역으로 지도를 다시 불러온다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산'],
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byType(RouteMapBasemapView), findsOneWidget);
    expect(find.byKey(const Key('networkMapLineFilter')), findsNothing);

    await tester.tap(find.text('수도권'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('부산'));
    await tester.pumpAndSettle();

    expect(repository.requestedNetworkMapRegions, contains('부산'));
    expect(repository.requestedNetworkMapLineIds, isNot(contains('seoul-4')));
    expect(find.bySemanticsLabel('노선: 전체 노선'), findsNothing);
    expect(find.text('부산'), findsOneWidget);
  });

  testWidgets('노선도 지역 메뉴는 흰 표면·구분선·화면 우측 밀착으로 뜬다 (#1933)', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapRegionNames: const ['수도권', '부산'],
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('수도권'));
    await tester.pumpAndSettle();

    final panelFinder = find.byType(EasySubwayRegionMenuPanel);
    expect(panelFinder, findsOneWidget);

    // 트리거 직하단 및 화면 좌측 벽 밀착 검증 (#360).
    final menuRect = tester.getRect(panelFinder);
    expect(menuRect.left, equals(0.0));

    // 표면 스타일: surfaceDefault, elevation 0, 좌측 직각·우측 라운드 8 + subtle 테두리.
    final menuMaterial = tester.widget<Material>(
      find.descendant(of: panelFinder, matching: find.byType(Material)).first,
    );
    expect(menuMaterial.elevation, 0);
    expect(menuMaterial.color, EasySubwayAccessibleColors.surfaceDefault);
    final shape = menuMaterial.shape as RoundedRectangleBorder;
    expect(
      shape.borderRadius,
      const BorderRadius.only(
        topLeft: Radius.zero,
        bottomLeft: Radius.zero,
        topRight: Radius.circular(8),
        bottomRight: Radius.circular(8),
      ),
    );
    expect(shape.side.color, EasySubwayAccessibleColors.borderSubtle);

    // 행 높이 = 드롭다운 터치 타깃(48dp).
    final rowSize = tester.getSize(
      find.byKey(const ValueKey('networkMapRegionMenuRow_부산')),
    );
    expect(rowSize.height, 48.0);
    expect(menuRect.width, greaterThanOrEqualTo(120));

    // 딤 스크림: barrierColor가 투명이 아니라 앱 다이얼로그 관례값과 동일한 딤.
    final dimBarrier = find.byWidgetPredicate(
      (w) => w is ModalBarrier && w.color == const Color(0x99000000),
    );
    expect(dimBarrier, findsOneWidget);

    // 선택 상태: 선택 행(초기=수도권)은 강조 굵기·accent 색상 + 체크마크(✓).
    final selectedRow = find.byKey(
      const ValueKey('networkMapRegionMenuRow_수도권'),
    );
    final busanRow = find.byKey(const ValueKey('networkMapRegionMenuRow_부산'));

    final selectedText = tester.widget<Text>(
      find.descendant(of: selectedRow, matching: find.text('수도권')),
    );
    expect(selectedText.style?.fontSize, 16);
    expect(selectedText.style?.fontWeight, EasySubwayFontWeight.emphasis);
    expect(
      selectedText.style?.color,
      EasySubwayAccessibleColors.interactionPrimary,
    );

    final busanText = tester.widget<Text>(
      find.descendant(of: busanRow, matching: find.text('부산')),
    );
    expect(busanText.style?.fontSize, 16);
    expect(busanText.style?.fontWeight, EasySubwayFontWeight.regular);
    expect(busanText.style?.color, EasySubwayAccessibleColors.listRowText);

    // ✓ 트레일링 체크마크:
    final checkFinder = find.byKey(const Key('regionSelectedCheckmark'));
    expect(checkFinder, findsOneWidget);
    expect(
      find.descendant(of: selectedRow, matching: checkFinder),
      findsOneWidget,
    );
    expect(find.descendant(of: busanRow, matching: checkFinder), findsNothing);

    await tester.tap(find.text('부산'));
    await tester.pumpAndSettle();
  });

  testWidgets('#2082 저장된 지역(부산)으로 로드된 뒤 역 검색을 열면 지역 표시가 부산을 따른다', (
    tester,
  ) async {
    // 회귀 방지: _currentRegionDisplayName이 _selectedRegion(세션 중 지역
    // 선택기를 조작해야만 채워지는 상태)에만 의존하면, 저장된 지역이 부산인
    // 사용자가 재시작 후 지역 선택기를 건드리지 않고 검색을 열 때 '수도권'이
    // 잘못 표시된다. getNetworkMap(region: null) 호출이 저장된 지역(부산)을
    // 반환하도록 페이크를 구성해, 로드 완료 후 지역 표시가 실제 로드된 지역을
    // 따르는지 검증한다.
    String? openedRegionLabel;
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(
            networkMapRegionNames: const ['부산'],
          ),
          routeDraftController: RouteDraftController(),
          onOpenStationSearch: (regionLabel, _) {
            openedRegionLabel = regionLabel;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuStationSearchButton')),
    );
    await tester.pumpAndSettle();

    expect(openedRegionLabel, '부산');
  });

  testWidgets('노선도 로드 실패는 재시도만 보여준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(
            networkMapError: StateError('map failed'),
          ),
          routeDraftController: RouteDraftController(),
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('노선도를 불러오지 못했어요'), findsOneWidget);
    expect(find.byKey(const Key('networkMapRetryButton')), findsOneWidget);
    expect(find.text('역명으로 검색'), findsNothing);
  });

  testWidgets('노선도는 노선 필터 없이 전체 지도에서 역을 선택한다', (tester) async {
    final repository = FakeStationSearchRepository();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    expect(find.byKey(const Key('networkMapLineFilter')), findsNothing);
    expect(find.text('전체 노선'), findsNothing);
    expect(
      find.byKey(const Key('networkMapSelectedLineOverlay')),
      findsNothing,
    );
    expect(repository.requestedNetworkMapLineIds, isNot(contains('seoul-4')));

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverDestinationLabel), findsOneWidget);
  });

  testWidgets('#2200 노선도 역 탭은 역 말풍선과 함께 하단 역 정보 패널을 연다', (tester) async {
    final repository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
      },
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    // 역 말풍선은 그대로 뜬다(기존 동작 보존).
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);

    // 하단 역 정보 패널이 탭한 역 기준으로 함께 열린다.
    final panel = find.byKey(const Key('networkMapNearbyStationPanel'));
    expect(panel, findsOneWidget);
    final track = find.byKey(const Key('nearbyStationLineBarTrack'));
    expect(track, findsOneWidget);
    final trackSize = tester.getSize(track);
    expect(trackSize.width, greaterThan(0));
    expect(trackSize.height, greaterThan(0));
    expect(
      find.descendant(of: panel, matching: find.text('상록수')),
      findsOneWidget,
    );
  });

  testWidgets('#2200 검색 결과가 없는 역 탭은 크래시 없이 역 말풍선만 유지한다', (tester) async {
    // 탭한 역을 StationSearchResult로 해석하지 못하면(데이터 없음) 하단 패널을
    // 열지 않고 기존 역 말풍선 동작을 그대로 유지한다.
    final repository = FakeStationSearchRepository();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.byKey(const Key('networkMapNearbyStationPanel')), findsNothing);
  });

  testWidgets(
    '#2109 검색 채널(focusStationRequestId)로 열린 역 말풍선도 지도 탭과 같은 앵커·패닝 경로를 탄다',
    (tester) async {
      // 회귀 방지: 검색 결과 탭 → focusStationRequestId(null→역 id) 소비 → 팬
      // 메뉴 채널로 수렴할 때, 지도 탭(_selectStation)과 동일하게 역 말풍선이
      // 뜨고 카메라 anti-clip 패닝 콜백
      // (_NetworkMapCanvas.didUpdateWidget)이 예외 없이 도는지 검증한다. 이전엔
      // 패닝이 _selectStation 경로에서만 예약돼 검색 채널로 열린 메뉴는 경계에서
      // 잘린 채 남을 수 있었다. 프로덕션과 같이 마운트 후 prop이 전이되도록 host
      // StatefulWidget으로 감싸 setState로 id를 채운다.
      final controller = RouteDraftController();
      var handled = false;
      await tester.pumpWidget(
        MaterialApp(
          home: _FocusRequestHost(
            repository: FakeStationSearchRepository(),
            routeDraftController: controller,
            onHandled: () => handled = true,
          ),
        ),
      );
      await tester.pumpAndSettle();

      // 초기엔 요청 없음 → 역 말풍선 미표시.
      expect(handled, isFalse);
      expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);

      // 검색 결과 탭을 모사: focusStationRequestId를 역 id로 전이.
      final hostState = tester.state<_FocusRequestHostState>(
        find.byType(_FocusRequestHost),
      );
      hostState.requestFocus('station-sangnoksu');
      await tester.pumpAndSettle();

      // 검색 채널 요청이 소비되고(부모 통지) 역 말풍선이 떴다.
      expect(handled, isTrue);
      expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
      expect(find.bySemanticsLabel('상록수역 상세 보기'), findsNothing);
      expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    },
  );

  testWidgets('노선도 팝오버 출발 선택은 상단바를 출발/도착 입력으로 변신시키고 지우기로 검색바로 돌아온다', (
    tester,
  ) async {
    // #1933 요구 2: 예전엔 검색바 "아래" 별도 카드가 떴다. 이제는 아래 카드 없이
    // 상단바 자체가 출발/도착 2줄 입력으로 변신한다. 이 테스트는 (1) 빈 draft면
    // 상단바가 검색바이고, (2) 출발이 차면 상단바가 draft 입력으로 바뀌며 검색바가
    // 사라지고, (3) 다 비우면 다시 검색바로 돌아옴을 검증한다.
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // draft가 비어 있으면 상단바는 검색바이고 draft 변신은 뜨지 않는다.
    expect(find.byKey(const Key('networkMapRouteDraftOverlay')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);

    // 역 탭 → 팝오버 → "출발" 선택 → 상단바가 출발/도착 입력으로 변신(G1).
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin?.nameKo, '상록수');
    expect(
      find.byKey(const Key('networkMapRouteDraftOverlay')),
      findsOneWidget,
    );
    // 변신했으므로 검색바는 더 이상 상단바에 없다(아래 별도 카드가 아니라 변신).
    expect(find.byKey(const Key('stationSearchButton')), findsNothing);
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.text('상록수역'),
      ),
      findsOneWidget,
    );
    // 역할 점(#509) + 값 영역 플레이스홀더(도착).
    expect(find.text('도착'), findsOneWidget);
    for (final row in [
      'networkMapRouteDraftOriginRow',
      'networkMapRouteDraftDestinationRow',
    ]) {
      expect(
        find.descendant(
          of: find.byKey(Key(row)),
          matching: find.byType(RouteRoleDot),
        ),
        findsOneWidget,
        reason: row,
      );
    }
    // owner spec: 라벨 프리픽스 텍스트와 노드 점 커넥터 컬럼은 제거되고, 두 개의
    // 무채색 채움 필드만 남는다.
    expect(find.text('출발역을 탭하거나 검색'), findsNothing);
    expect(find.text('도착역을 탭하거나 검색'), findsNothing);
    expect(
      find.byKey(const Key('networkMapRouteDraftOriginRow')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftDestinationRow')),
      findsOneWidget,
    );
    // 좌측은 출발/도착 스왑 버튼이고, 지역 라벨은 노출하지 않는다.
    expect(
      find.byKey(const Key('networkMapRouteDraftSwapButton')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftRegionLabel')),
      findsNothing,
    );
    // 채워진 출발 칸은 노선 마크 없이 역명만 보여 준다(#509).
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.byKey(const Key('stationLineBadge-seoul-4')),
      ),
      findsNothing,
    );

    // 출발칸 지우기(✕) → draft에서 출발이 지워지고, 도착도 없으니 상단바는 다시
    // 검색바로 돌아온다.
    await tester.tap(find.byKey(const Key('networkMapRouteDraftClearOrigin')));
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin, isNull);
    expect(find.byKey(const Key('networkMapRouteDraftOverlay')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
  });

  testWidgets('#1948 지정한 출발·경유·도착 역 위에 draft 핀이 뜬다', (tester) async {
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 지정 전에는 어떤 draft 핀도 없다.
    expect(find.byKey(const Key('networkMapDraftPin-origin')), findsNothing);
    expect(find.byKey(const Key('networkMapDraftPin-waypoint')), findsNothing);
    expect(
      find.byKey(const Key('networkMapDraftPin-destination')),
      findsNothing,
    );

    // 역 탭 → 팝오버 → "출발" 선택.
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();

    // 출발 지정 후 출발 핀이 그 역 위에 뜬다.
    expect(find.byKey(const Key('networkMapDraftPin-origin')), findsOneWidget);
    expect(find.bySemanticsLabel('상록수역, 출발 지정됨'), findsOneWidget);
    expect(
      find.byKey(const Key('networkMapDraftPinClear-origin')),
      findsOneWidget,
    );

    // 다른 역 탭 → "경유" 선택 → 경유 핀이 뜬다.
    await tester.tap(find.byKey(const Key('networkMapStation-sadang-seoul-2')));
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverWaypointLabel);
    await tester.pumpAndSettle();

    expect(
      find.byKey(const Key('networkMapDraftPin-waypoint')),
      findsOneWidget,
    );

    // 핀 ✕ 콜백이 출발 슬롯을 비운다(상단바에 가려 hit-test가 막힐 수 있어
    // onTap을 직접 호출해 배선을 검증한다).
    tester
        .widget<GestureDetector>(
          find.byKey(const Key('networkMapDraftPinClear-origin')),
        )
        .onTap!();
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin, isNull);
    expect(find.byKey(const Key('networkMapDraftPin-origin')), findsNothing);
    expect(
      find.byKey(const Key('networkMapDraftPin-waypoint')),
      findsOneWidget,
    );
  });

  testWidgets('#2109 역 말풍선에서 출발 설정한 역을 다시 열어 출발 해제를 누르면 출발이 해제된다', (
    tester,
  ) async {
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 역 탭 → 역 말풍선 → "출발" 선택 → draft.origin 설정 + 메뉴 닫힘.
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin?.nameKo, '상록수');
    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);

    // 같은 역을 다시 탭 → 역 말풍선이 다시 뜬다(출발 섹터는 selected 상태).
    // 주의: 이 시점엔 출발 draft pin이 역 노드 바로 위에 겹쳐 그려져 있어
    // 좌표 tap(tester.tap)이 draft pin의 Material에 가로채인다. 접근성
    // Semantics onTap 경로(_tapStationByLabel)로 직접 활성화한다.
    await _tapStationByLabel(tester, '상록수역');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);

    // 이미 정한 출발 칸은 해제로 읽고, 누르면 해제(clear)되고 set은 일어나지 않는다.
    await _tapStationPopoverItem(tester, _popoverOriginClearLabel);
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin, isNull);
  });

  testWidgets('#2068 역 말풍선 꼬리 팁은 노드 바닥에서 높이 2/3 위에 닿는다', (tester) async {
    // 배선 가드: app/network_map_screen.dart의 역 말풍선 호출부를 _stationPopoverTailAnchorSource에서
    // _stationPopoverAnchorSource(정중앙)로 되돌리면 이 delta가 0이 되어 red가 된다.
    // 기준점은 같은 역의 draft pin이다 — pin은 정중앙 앵커를 그대로 쓰고
    // (_NetworkMapDraftPin: pinTop = anchor.dy - 52, hitPadTop 10 · hitPadBottom 0)
    // 히트박스 하단이 곧 노드 정중앙의 뷰포트 y다.
    // 세로로 넉넉한 서피스: 기본 800x600에서는 역 말풍선이 viewport 하단 클램프에
    // 걸려(maxTop) 앵커 변화가 배치에 반영되지 않는다.
    tester.view.physicalSize = const Size(400, 1200);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();

    // 같은 역을 다시 탭해 역 말풍선을 띄운다(핀은 그대로 남는다). 두 rect는 역 말풍선
    // 노출용 카메라 패닝이 끝난 **같은 프레임**에서 읽어야 한다 — 탭 전에 읽은
    // 핀 위치는 패닝 이전 좌표라 기준점이 어긋난다.
    await _tapStationByLabel(tester, '상록수역');
    await tester.pumpAndSettle();
    final pinRect = tester.getRect(
      find.byKey(const Key('networkMapDraftPin-origin')),
    );
    // 핀 히트박스 = 핀 52 + 상단 10 + 하단 0. 이 전제가 깨지면 기준점이 어긋난다.
    expect(pinRect.height, closeTo(62, 0.001));
    final nodeCenterY = pinRect.bottom;
    final menuRect = tester.getRect(
      find.byKey(const Key('networkMapStationSheet')),
    );
    final tipY =
        menuRect.top +
        menuRect.height *
            (kStationPopoverTailTip.dy / kStationPopoverDesignSize.height);

    // 팁은 노드 정중앙보다 위다(정중앙 앵커로 회귀하면 delta = 0 → red).
    // 팁은 노드 정중앙보다 위다. 이 fixture 실측 이동량은 0.70px
    // (= nodeHeight/6 × camera.scale)이고, 정중앙 앵커로 회귀하면 5.7e-14(=0)로
    // 떨어진다 — 0.25는 그 사이를 양쪽 3배 여유로 가르는 문턱이다.
    expect(
      nodeCenterY - tipY,
      greaterThan(0.25),
      reason: '꼬리 팁이 노드 정중앙($nodeCenterY)에 붙어 있으면 #2068 QA 이동이 배선되지 않은 것이다',
    );
    // 이동량은 노드 크기(height/6) 수준이라 메뉴 높이에 비하면 매우 작다 —
    // 과도한 이동(메뉴가 노드에서 떨어짐)도 함께 막는다.
    expect(nodeCenterY - tipY, lessThan(menuRect.height * 0.1));
  });

  testWidgets('상단 오버레이 출발칸 검색 선택은 지도 탭과 같은 draft로 수렴한다(G4)', (tester) async {
    final routeDraftController = RouteDraftController();
    final pickedSlots = <RouteDraftSlot>[];
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
          // main.dart의 openStationSearchForSlot 대역: 실제 앱에서는 역 검색을 열어
          // 결과 탭 시 같은 controller에 slot을 설정한다. 여기선 그 계약(어떤 slot을
          // 채우려 열렸는지 + 같은 controller로 수렴)만 검증한다.
          onPickStationForSlot: (slot, _, _) {
            pickedSlots.add(slot);
            switch (slot) {
              case RouteDraftSlot.origin:
                routeDraftController.setOrigin(
                  const RouteDraftStation(id: 'gangnam', nameKo: '강남'),
                );
              case RouteDraftSlot.destination:
                routeDraftController.setDestination(
                  const RouteDraftStation(id: 'jamsil', nameKo: '잠실'),
                );
              case RouteDraftSlot.waypoint:
                routeDraftController.setWaypoint(
                  const RouteDraftStation(id: 'seolleung', nameKo: '선릉'),
                );
            }
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 먼저 지도 탭 경로로 출발역을 넣는다 → 오버레이가 뜬다.
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin?.nameKo, '상록수');

    // 도착 칸(검색 진입 버튼)을 탭하면 도착 slot으로 검색이 열린다.
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftPickDestination')),
    );
    await tester.pumpAndSettle();

    // 텍스트 검색으로 넣은 도착이 지도 탭 출발과 같은 오버레이 상태로 수렴한다.
    expect(pickedSlots, [RouteDraftSlot.destination]);
    expect(routeDraftController.draft.origin?.nameKo, '상록수');
    expect(routeDraftController.draft.destination?.nameKo, '잠실');
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftDestinationRow')),
        matching: find.text('잠실역'),
      ),
      findsOneWidget,
    );

    // 반대로 출발 칸도 검색으로 교체 가능(같은 controller로 수렴).
    await tester.tap(find.byKey(const Key('networkMapRouteDraftPickOrigin')));
    await tester.pumpAndSettle();
    expect(pickedSlots, [RouteDraftSlot.destination, RouteDraftSlot.origin]);
    expect(routeDraftController.draft.origin?.nameKo, '강남');
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.text('강남역'),
      ),
      findsOneWidget,
    );

    // 좌측 스왑 버튼으로 출발/도착을 맞바꾼다.
    await tester.tap(find.byKey(const Key('networkMapRouteDraftSwapButton')));
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin?.nameKo, '잠실');
    expect(routeDraftController.draft.destination?.nameKo, '강남');
    await tester.tap(find.byKey(const Key('networkMapRouteDraftSwapButton')));
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin?.nameKo, '강남');
    expect(routeDraftController.draft.destination?.nameKo, '잠실');
  });

  testWidgets('홈 노선도 상단 오버레이 슬롯 검색은 실제 역 검색 화면을 슬롯 모드로 연다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tapAt(
      tester.getCenter(
        find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
      ),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftPickDestination')),
    );
    await tester.pumpAndSettle();

    expect(find.byType(StationSearchScreen), findsOneWidget);
    final screen = tester.widget<StationSearchScreen>(
      find.byType(StationSearchScreen),
    );
    expect(screen.pickSlot, RouteDraftSlot.destination);
  });

  testWidgets('#1948 상단바 경유 추가 진입점 탭은 출발/도착 사이에 경유 행을 넣고 지우면 추가 버튼이 복귀한다', (
    tester,
  ) async {
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
          onPickStationForSlot: (slot, _, _) {
            switch (slot) {
              case RouteDraftSlot.origin:
                routeDraftController.setOrigin(
                  const RouteDraftStation(id: 'gangnam', nameKo: '강남'),
                );
              case RouteDraftSlot.destination:
                routeDraftController.setDestination(
                  const RouteDraftStation(id: 'jamsil', nameKo: '잠실'),
                );
              case RouteDraftSlot.waypoint:
                routeDraftController.setWaypoint(
                  const RouteDraftStation(id: 'seolleung', nameKo: '선릉'),
                );
            }
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 출발만 채워 상단바를 draft로 변신시킨다. '+'는 출발·도착 중 하나일 때만.
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin, isNotNull);
    expect(routeDraftController.draft.destination, isNull);

    expect(
      find.byKey(const Key('networkMapRouteDraftWaypointRow')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsOneWidget,
    );

    // 왼쪽 '+' 탭 → 검색으로 가지 않고 빈 경유 칸만 생긴다.
    await tester.tap(find.byKey(const Key('networkMapRouteDraftAddWaypoint')));
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.waypoint, isNull);
    expect(routeDraftController.isWaypointRowVisible, isTrue);
    expect(
      find.byKey(const Key('networkMapRouteDraftWaypointRow')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsNothing,
    );
    expect(find.text('경유'), findsOneWidget);

    // 경유 칸 탭 → 그때 검색으로 채워진다.
    await tester.tap(find.byKey(const Key('networkMapRouteDraftPickWaypoint')));
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.waypoint?.nameKo, '선릉');

    // 도착도 채우면 경유 행이 출발·도착 사이에 있다.
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftPickDestination')),
    );
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.destination?.nameKo, '잠실');
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftWaypointRow')),
        matching: find.text('선릉역'),
      ),
      findsOneWidget,
    );
    final originDy = tester
        .getTopLeft(find.byKey(const Key('networkMapRouteDraftOriginRow')))
        .dy;
    final waypointDy = tester
        .getTopLeft(find.byKey(const Key('networkMapRouteDraftWaypointRow')))
        .dy;
    final destinationDy = tester
        .getTopLeft(find.byKey(const Key('networkMapRouteDraftDestinationRow')))
        .dy;
    expect(originDy < waypointDy, isTrue);
    expect(waypointDy < destinationDy, isTrue);

    // 경유 칸 ✕ → 경유 행 사라짐. 출발·도착이 둘 다 있으면 '+'는 나오지 않는다.
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftClearWaypoint')),
    );
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.waypoint, isNull);
    expect(routeDraftController.isWaypointRowVisible, isFalse);
    expect(
      find.byKey(const Key('networkMapRouteDraftWaypointRow')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsNothing,
    );

    // 도착을 비우면 다시 한쪽만 남은 상태라 '+'가 복귀한다.
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftClearDestination')),
    );
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.destination, isNull);
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsOneWidget,
    );
  });

  testWidgets('#1985 2행 출발→도착 드래그는 두 값을 맞바꾼다', (tester) async {
    final routeDraftController = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'gangnam', nameKo: '강남'))
      ..setDestination(const RouteDraftStation(id: 'jamsil', nameKo: '잠실'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    final originRow = find.byKey(const Key('networkMapRouteDraftOriginRow'));
    final destinationRow = find.byKey(
      const Key('networkMapRouteDraftDestinationRow'),
    );
    final gesture = await tester.startGesture(tester.getCenter(originRow));
    await tester.pump(const Duration(milliseconds: 600));
    await gesture.moveTo(tester.getCenter(destinationRow));
    await tester.pump();
    await gesture.up();
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin?.id, 'jamsil');
    expect(routeDraftController.draft.destination?.id, 'gangnam');
  });

  testWidgets('#1985 3행 경유→출발 드래그는 두 값을 맞바꾸고 도착을 보존한다', (tester) async {
    final routeDraftController = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'gangnam', nameKo: '강남'))
      ..setDestination(const RouteDraftStation(id: 'jamsil', nameKo: '잠실'))
      ..setWaypoint(const RouteDraftStation(id: 'seolleung', nameKo: '선릉'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    final originRow = find.byKey(const Key('networkMapRouteDraftOriginRow'));
    final waypointRow = find.byKey(
      const Key('networkMapRouteDraftWaypointRow'),
    );
    final gesture = await tester.startGesture(tester.getCenter(waypointRow));
    await tester.pump(const Duration(milliseconds: 600));
    await gesture.moveTo(tester.getCenter(originRow));
    await tester.pump();
    await gesture.up();
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin?.id, 'seolleung');
    expect(routeDraftController.draft.waypoint?.id, 'gangnam');
    expect(routeDraftController.draft.destination?.id, 'jamsil');
  });

  testWidgets('#1985 채워진 행을 빈 행으로 드래그하면 이동한다', (tester) async {
    final routeDraftController = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'gangnam', nameKo: '강남'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    final originRow = find.byKey(const Key('networkMapRouteDraftOriginRow'));
    final destinationRow = find.byKey(
      const Key('networkMapRouteDraftDestinationRow'),
    );
    final gesture = await tester.startGesture(tester.getCenter(originRow));
    await tester.pump(const Duration(milliseconds: 600));
    await gesture.moveTo(tester.getCenter(destinationRow));
    await tester.pump();
    await gesture.up();
    await tester.pumpAndSettle();

    expect(routeDraftController.draft.origin, isNull);
    expect(routeDraftController.draft.destination?.id, 'gangnam');
  });

  testWidgets('#1985 빈 행은 드래그를 시작할 수 없고 채워진 행만 드래그 가능하다', (tester) async {
    final routeDraftController = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'gangnam', nameKo: '강남'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 빈 도착 행 하위에는 드래그 소스가 없다.
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftDestinationRow')),
        matching: find.byType(LongPressDraggable<RouteDraftSlot>),
      ),
      findsNothing,
    );
    // 채워진 출발 행 하위에는 드래그 소스가 있다.
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.byType(LongPressDraggable<RouteDraftSlot>),
      ),
      findsOneWidget,
    );
  });

  testWidgets('#1985 채워진 출발 행은 도착역으로 이동 시맨틱 액션을 제공한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final routeDraftController = RouteDraftController()
      ..setOrigin(const RouteDraftStation(id: 'gangnam', nameKo: '강남'))
      ..setDestination(const RouteDraftStation(id: 'jamsil', nameKo: '잠실'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    final node = tester.getSemantics(
      find
          .descendant(
            of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
            matching: find.byType(Semantics),
          )
          .first,
    );
    final labels = node
        .getSemanticsData()
        .customSemanticsActionIds!
        .map((id) => CustomSemanticsAction.getAction(id)?.label)
        .toList();
    expect(labels, contains('도착역으로 이동'));
    semanticsHandle.dispose();
  });

  testWidgets('#1985 빈 출발 행은 역할 점과 입력 플레이스홀더를 보여 준다', (tester) async {
    final routeDraftController = RouteDraftController()
      ..setDestination(const RouteDraftStation(id: 'jamsil', nameKo: '잠실'));
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 역할은 글자 대신 점으로 보인다(#509).
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.byType(RouteRoleDot),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
        matching: find.text('출발'),
      ),
      findsOneWidget,
    );
  });

  testWidgets('#1948 노선도 말풍선은 [출발][경유][도착] 순서로 경유 탭을 제공하고 닫기 칸이 없다', (
    tester,
  ) async {
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
          onPickStationForSlot: (slot, _, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    // #511: 말풍선 윗줄은 출발·경유·도착이고 닫기 칸은 없다(지도 빈 곳·닫기 동작).
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverWaypointLabel), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverDestinationLabel), findsOneWidget);
    expect(find.bySemanticsLabel('메뉴 닫기'), findsNothing);

    final originDx = tester
        .getRect(find.bySemanticsLabel(_popoverOriginLabel))
        .center
        .dx;
    final waypointDx = tester
        .getRect(find.bySemanticsLabel(_popoverWaypointLabel))
        .center
        .dx;
    final destinationDx = tester
        .getRect(find.bySemanticsLabel(_popoverDestinationLabel))
        .center
        .dx;
    expect(originDx < waypointDx, isTrue);
    expect(waypointDx < destinationDx, isTrue);

    // 경유 탭을 누르면 draft.waypoint가 채워진다.
    await _tapStationPopoverItem(tester, _popoverWaypointLabel);
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.waypoint?.nameKo, '상록수');
  });

  testWidgets('노선도는 노선별 보기 우회 sheet를 노출하지 않는다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    expect(find.byKey(const Key('networkMapListButton')), findsNothing);
    expect(find.byKey(const Key('networkMapListSheet')), findsNothing);
    expect(find.text('노선별로 보기'), findsNothing);
    expect(find.text('노선도별로 보기'), findsNothing);
    expect(find.text('노선별 역 보기'), findsNothing);
    expect(find.text('노선별 목록에서 역을 선택하세요.'), findsNothing);
  });

  testWidgets('운행 공지 disruption은 홈 배너·좌측 메뉴·목록까지 배선된다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        noticeRepository: _FakeNoticeRepository(
          ActiveNoticesResult(
            notices: [
              ServiceNotice(
                id: 'n1',
                scope: NoticeScope.all,
                title: '2호선 강남–역삼 지연 — 우회 경로를 확인하세요',
                body: '상행 지연이 이어지고 있어요.',
                severity: NoticeSeverity.disruption,
                publishedAt: DateTime(2026, 7, 6, 9, 0, 0),
              ),
            ],
            stale: false,
          ),
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // ① 홈 상단 통합 신규 알림 안내 바(disruption이 트리거). 제목이 아니라
    //    통합 안내 문구를 노출한다(#2200 통합형 결정).
    expect(find.byKey(const Key('newNotificationBar')), findsOneWidget);
    expect(find.text('새로운 알림이 있어요'), findsOneWidget);

    // ② 좌측 메뉴 "공지사항" 진입점 → 목록 화면.
    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('networkMapMenuServiceNoticesButton')),
      findsOneWidget,
    );

    await tester.tap(
      find.byKey(const Key('networkMapMenuServiceNoticesButton')),
    );
    await tester.pumpAndSettle();
    expect(find.text('공지사항'), findsOneWidget); // 목록 화면 AppBar 제목.
    expect(find.text('상행 지연이 이어지고 있어요.'), findsNothing);
    await tester.tap(find.text('2호선 강남–역삼 지연 — 우회 경로를 확인하세요'));
    await tester.pumpAndSettle();
    expect(find.text('상행 지연이 이어지고 있어요.'), findsOneWidget);
  });

  testWidgets('알림이 없으면 홈 상단 안내 바를 그리지 않는다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        noticeRepository: _FakeNoticeRepository(
          ActiveNoticesResult(
            notices: [
              ServiceNotice(
                id: 'i1',
                scope: NoticeScope.all,
                title: '정보 공지',
                body: '정보성 안내입니다.',
                severity: NoticeSeverity.info,
                publishedAt: DateTime(2026, 7, 6, 9, 0, 0),
              ),
            ],
            stale: false,
          ),
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // info 공지는 disruption이 아니고 알림함 새 항목도 없으므로 바가 없다.
    expect(find.byKey(const Key('newNotificationBar')), findsNothing);
    expect(find.text('새로운 알림이 있어요'), findsNothing);
  });

  test('노선도 camera revision은 같은 gesture update에서도 단조 증가한다', () {
    const current = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1000, 500),
      viewportSize: Size(250, 125),
      center: Offset(500, 250),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );

    final first = networkMapCameraWithMonotonicRevision(
      current: current,
      next: current.copyWith(center: const Offset(510, 250), revision: 4),
    );
    final second = networkMapCameraWithMonotonicRevision(
      current: first,
      next: current.copyWith(center: const Offset(520, 250), revision: 4),
    );

    expect(first.revision, 4);
    expect(second.revision, 5);
  });

  test('공식 노선도 초기 화면은 중앙 확대 bounds에서 시작한다', () {
    final bounds = networkMapInitialOriginalAssetBounds(
      sourceWidth: 5724,
      sourceHeight: 6516,
    );

    expect(bounds.left, closeTo(1202.04, 0.01));
    expect(bounds.top, closeTo(1368.36, 0.01));
    expect(bounds.width, closeTo(3319.92, 0.01));
    expect(bounds.height, closeTo(3779.28, 0.01));
  });

  test('노선도 gesture renderer commit은 interval, drift, scale 기준으로 제한한다', () {
    const committed = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1000, 500),
      viewportSize: Size(250, 125),
      center: Offset(500, 250),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );

    expect(
      networkMapShouldCommitRendererCamera(
        committed: committed,
        candidate: committed.copyWith(center: const Offset(580, 250)),
        elapsedSinceLastCommit: const Duration(milliseconds: 40),
      ),
      isFalse,
    );
    expect(
      networkMapShouldCommitRendererCamera(
        committed: networkMapOverscannedRendererCamera(committed),
        candidate: networkMapOverscannedRendererCamera(
          committed.copyWith(center: const Offset(560, 250), revision: 4),
        ),
        elapsedSinceLastCommit: const Duration(milliseconds: 40),
      ),
      isFalse,
    );
    expect(
      networkMapShouldCommitRendererCamera(
        committed: committed,
        candidate: committed.copyWith(center: const Offset(1200, 250)),
        elapsedSinceLastCommit: const Duration(milliseconds: 40),
      ),
      isTrue,
    );
    expect(
      networkMapShouldCommitRendererCamera(
        committed: committed,
        candidate: committed.copyWith(scale: 1.75),
        elapsedSinceLastCommit: const Duration(milliseconds: 40),
      ),
      isTrue,
    );
    expect(
      networkMapShouldCommitRendererCamera(
        committed: committed,
        candidate: committed,
        elapsedSinceLastCommit: const Duration(milliseconds: 80),
      ),
      isFalse,
    );
    expect(
      networkMapShouldCommitRendererCamera(
        committed: committed,
        candidate: committed,
        elapsedSinceLastCommit: const Duration(milliseconds: 1100),
      ),
      isTrue,
    );
  });

  test('노선도 renderer transform은 stale viewBox frame을 최신 camera 위치로 보정한다', () {
    const rendererCamera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1000, 500),
      viewportSize: Size(250, 125),
      center: Offset(500, 250),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );
    final visualCamera = rendererCamera.copyWith(
      center: const Offset(550, 250),
      revision: 4,
    );

    final rendererPoint = rendererCamera.sourceToViewportPoint(
      visualCamera.center,
    );
    final transformed = MatrixUtils.transformPoint(
      networkMapRendererFrameTransform(
        rendererCamera: rendererCamera,
        visualCamera: visualCamera,
      ),
      rendererPoint,
    );

    expect(transformed.dx, moreOrLessEquals(125));
    expect(transformed.dy, moreOrLessEquals(62.5));
  });

  test('노선도 renderer transform은 overscan 범위 밖 edge 노출을 피한다', () {
    const visualCamera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 2000, 1000),
      viewportSize: Size(250, 125),
      center: Offset(500, 250),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );
    final rendererCamera = networkMapOverscannedRendererCamera(visualCamera);
    final coveredVisualCamera = visualCamera.copyWith(
      center: const Offset(560, 250),
      revision: 4,
    );
    final uncoveredVisualCamera = visualCamera.copyWith(
      center: const Offset(1200, 250),
      revision: 5,
    );
    final requestedRendererCamera = networkMapOverscannedRendererCamera(
      uncoveredVisualCamera,
    );

    expect(
      networkMapRendererCameraCoversVisual(
        rendererCamera: rendererCamera,
        visualCamera: coveredVisualCamera,
      ),
      isTrue,
    );
    expect(
      networkMapRendererTransformVisualCamera(
        rendererCamera: rendererCamera,
        visualCamera: coveredVisualCamera,
      ),
      same(coveredVisualCamera),
    );
    expect(
      networkMapRendererCameraCoversVisual(
        rendererCamera: rendererCamera,
        visualCamera: uncoveredVisualCamera,
      ),
      isFalse,
    );
    expect(
      networkMapRendererTransformVisualCamera(
        rendererCamera: rendererCamera,
        visualCamera: uncoveredVisualCamera,
      ),
      same(rendererCamera),
    );
    expect(
      networkMapRendererCommitBasisCamera(
        presentedCamera: rendererCamera,
        requestedCamera: requestedRendererCamera,
        visualCamera: uncoveredVisualCamera,
      ),
      same(requestedRendererCamera),
    );
  });

  test('노선도 renderer는 pan reversal 때 stale requested camera를 교체한다', () {
    const visualCamera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 3000, 1500),
      viewportSize: Size(250, 125),
      center: Offset(1500, 750),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );
    final staleRequestedCamera = networkMapOverscannedRendererCamera(
      visualCamera.copyWith(center: const Offset(2700, 750), revision: 4),
    );
    final candidateCamera = networkMapOverscannedRendererCamera(
      visualCamera.copyWith(revision: 5),
    );

    expect(
      networkMapRendererCameraCoversVisual(
        rendererCamera: staleRequestedCamera,
        visualCamera: visualCamera,
      ),
      isFalse,
    );
    expect(
      networkMapRendererCameraForSkippedCommit(
        requestedCamera: staleRequestedCamera,
        candidateCamera: candidateCamera,
        visualCamera: visualCamera,
      ),
      same(candidateCamera),
    );
  });

  test('노선도 renderer는 out-of-order presented revision을 무시한다', () {
    const presentedCamera = MapCameraState(
      sourceBounds: Rect.fromLTWH(0, 0, 1000, 500),
      viewportSize: Size(250, 125),
      center: Offset(500, 250),
      scale: 0.5,
      minScale: 0.1,
      maxScale: 4,
      revision: 3,
    );
    final requestedCamera = presentedCamera.copyWith(
      center: const Offset(560, 250),
      revision: 5,
    );

    expect(
      networkMapShouldAcceptPresentedRendererRevision(
        revision: 4,
        presentedCamera: presentedCamera,
        requestedCamera: requestedCamera,
      ),
      isFalse,
    );
    expect(
      networkMapShouldAcceptPresentedRendererRevision(
        revision: 5,
        presentedCamera: presentedCamera,
        requestedCamera: requestedCamera,
      ),
      isTrue,
    );
    expect(
      networkMapShouldAcceptPresentedRendererRevision(
        revision: 2,
        presentedCamera: presentedCamera,
        requestedCamera: null,
      ),
      isFalse,
    );
  });

  test('공식 노선도 데이터팩 manifest는 앱 번들 asset을 가리킨다', () {
    final manifestFile = File('assets/datapacks/metro_map_pack/manifest.json');
    final manifest =
        jsonDecode(manifestFile.readAsStringSync()) as Map<String, Object?>;
    final requirements =
        manifest['requirements'] as Map<String, Object?>? ?? const {};
    final maps = (manifest['maps'] as List).cast<Map<String, Object?>>();

    expect(manifest['default_display_mode'], 'offline');
    expect(requirements['live_mode_requires_network'], isFalse);
    expect(
      maps.map((map) => map['app_region']),
      containsAll(['수도권', '부산', '광주', '대구', '대전']),
    );
    // [2026-07-11 #1950] 수도권 정본이 오너 자작(self-drawn)으로 전환되어 공개 URL이
    // 없다 — provenance는 리포 내부 경로(internal:) 스킴으로 표기한다. 공식 출처가 있는
    // 지역은 https를 유지한다. 두 스킴 모두 허용한다.
    bool validSourceScheme(String value) =>
        value.startsWith('https://') || value.startsWith('internal:');
    for (final map in maps) {
      final offline = map['offline'] as Map<String, Object?>;
      final path = offline['path'] as String;
      expect(map['source_url'], isA<String>());
      expect(validSourceScheme(map['source_url'] as String), isTrue);
      // [#2068] 하이브리드 바탕층 전환: 오너 자작 SVG를 build-time 컴파일한
      // vector_graphics 바이너리(.vec)를 basemap/으로 번들한다. offline 블록은
      // 이제 실제 번들 .vec를 가리키고 included=true다.
      expect(offline['included'], isTrue);
      expect(path, startsWith('assets/datapacks/metro_map_pack/basemap/'));
      final extension = path.split('.').last.toLowerCase();
      expect(extension, 'vec');
      expect(offline['type'], 'vector-graphics-vec');
      // 가리키는 .vec가 실제로 번들에 존재해야 한다(offline included 계약 강화).
      expect(File(path).existsSync(), isTrue, reason: '$path가 번들에 없다');
      final license = map['license'] as Map<String, Object?>;
      expect(license['name'], isA<String>());
      expect(license['spdx'], isA<String>());
      expect(validSourceScheme(license['url'] as String), isTrue);
      expect(validSourceScheme(license['source_page'] as String), isTrue);
      expect(license['authors'], isA<List<Object?>>());
      expect(license['changes'], isA<String>());
      expect(license['attributionRequired'], isA<bool>());
      expect(license['commercialUseAllowed'], isA<bool>());
      expect(license['derivativeWorkAllowed'], isA<bool>());
      expect(license['redistributionAllowed'], isA<bool>());
      expect(license['reviewStatus'], isA<String>());
    }
    // [2026-07-12 #2011/#1951] 광주 정본이 오너 자작(self-drawn)으로 전환됐다 —
    // 이전 CC-BY-SA 2.0 KR(kiwitree) attribution 계약은 배포 렌더링이 CC-BY-SA
    // SVG 파생이 아니게 되어 자작 기준(attribution 미표시)으로 전환됐다.
    final gwangju = maps.singleWhere((map) => map['id'] == 'gwangju');
    final license = gwangju['license'] as Map<String, Object?>;
    expect(license['spdx'], 'LicenseRef-Self-Drawn');
    expect(
      license['url'],
      'internal:route-map/route-map-defs/svg-sources/easy-subway-gwangju-v3.svg',
    );
    expect(license['reviewStatus'], 'self-drawn-confirmed');
    expect(license['attributionRequired'], isFalse);
  });

  testWidgets('노선도는 카드가 아니라 공식 지도처럼 전면 캔버스로 보인다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(
          networkMapRegionNames: const ['수도권'],
        ),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    final surface = tester.widget<Container>(
      find.byKey(const Key('networkMapSurface')),
    );
    final decoration = surface.decoration as BoxDecoration;
    expect(decoration.color, Colors.white);
    expect(decoration.border, isNull);
    expect(decoration.borderRadius, isNull);
    expect(find.byType(RouteMapBasemapView), findsOneWidget);
    expect(find.byKey(const Key('networkMapPainter')), findsNothing);
  });

  testWidgets('수도권 노선도는 Android에서 구조화 canvas 렌더러로 전체 크기를 채운다', (tester) async {
    debugDefaultTargetPlatformOverride = TargetPlatform.android;
    tester.view.devicePixelRatio = 3;
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(
            networkMapRegionNames: const ['수도권'],
          ),
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

      expect(
        find.byKey(const Key('networkMapInteractiveViewer')),
        findsNothing,
      );
      final renderer = tester.getSize(find.byType(RouteMapBasemapView));
      final surface = tester.getSize(
        find.byKey(const Key('networkMapSurface')),
      );
      expect(renderer.width, surface.width);
      expect(renderer.height, surface.height);
      expect(
        tester.widget(find.byType(RouteMapBasemapView)),
        isA<RouteMapBasemapView>(),
      );
    } finally {
      debugDefaultTargetPlatformOverride = null;
      tester.view.resetDevicePixelRatio();
    }
  });

  testWidgets('광주송정역 native 2D canvas는 중복 semantics 없이 station action을 유지한다', (
    tester,
  ) async {
    final semanticsHandle = tester.ensureSemantics();
    primeNetworkMapOwnerLabelsCacheForTest(const {});
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(
            networkMapRegionNames: const ['광주'],
            networkMapData: const NetworkMapData(
              regions: [NetworkMapRegion(name: '광주')],
              selectedRegion: '광주',
              lines: [
                NetworkMapLine(
                  id: 'gwangju-1',
                  name: '광주 1호선',
                  color: '#009088',
                  region: '광주',
                ),
              ],
              stations: [
                NetworkMapStation(
                  id: 'station-gwangju-songjeong',
                  nameKo: '광주송정역',
                  nameEn: 'Gwangju Songjeong',
                  region: '광주',
                  lineId: 'gwangju-1',
                  stationCode: '100',
                  sequence: 1,
                  position: NetworkMapPosition(
                    x: 160,
                    y: 160,
                    labelDx: 0,
                    labelDy: 0,
                    upPath: '',
                    downPath: '',
                    sourceId: 'task-2571-gwangju-semantics',
                  ),
                ),
              ],
              edges: [],
              positionSources: [
                NetworkMapPositionSource(
                  id: 'task-2571-gwangju-semantics',
                  name: 'Task 2571 Gwangju semantics fixture',
                  licenseStatus: 'fixture-only',
                ),
              ],
              stationLineMemberships: [
                NetworkMapStationLineMembership(
                  stationId: 'station-gwangju-songjeong',
                  lineId: 'gwangju-1',
                ),
              ],
            ),
          ),
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byType(RouteMapBasemapView), findsOneWidget);
      final station = find.bySemanticsLabel('광주송정역');
      expect(station, findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('광주송정역역')), findsNothing);
      expect(
        tester
            .getSemantics(station)
            .getSemanticsData()
            .hasAction(SemanticsAction.tap),
        isTrue,
      );

      tester.semantics.tap(find.semantics.byLabel('광주송정역'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
      expect(find.bySemanticsLabel('광주송정역 메뉴'), findsOneWidget);
      expect(find.bySemanticsLabel(RegExp('광주송정역 역')), findsNothing);
    } finally {
      semanticsHandle.dispose();
      resetNetworkMapOwnerLabelsCacheForTest();
    }
  });

  // #2099 WP2: 노선도의 일반/급행 뷰 토글과 급행 전용 필터 데이터 경로는
  // 제거됐다(일반/급행은 선택 UI가 아니라 실제 운행 정보). 노선도에 선택 control이
  // 0건임은 '노선도 첫 화면은 하단 광고 위에 지도 조작을 유지한다' 테스트가 지킨다.
  testWidgets('노선도는 일반 급행 선택 없이 모든 노선을 함께 표시한다', (tester) async {
    // #2068: 노선도는 단일 통합 지도다. LOCAL/EXPRESS가 섞인 fixture에서도
    // 운행종별 필터 없이 모든 노선·역·edge를 함께 렌더하고, 일반/급행 선택
    // control(토글·selected semantics)은 어느 상태에서도 만들지 않는다.
    final semanticsHandle = tester.ensureSemantics();
    final fixture = _unifiedRouteMapData();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(networkMapData: fixture),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // (a) 단일 통합 basemap 위에 라벨-온리 오버레이만 얹는다. express-only 분기
    // (basemap 없는 경로)는 사라졌다.
    expect(find.byType(RouteMapBasemapView), findsOneWidget);
    final overlay = tester.widget<StructuredRouteMapView>(
      find.byType(StructuredRouteMapView),
    );
    expect(overlay.drawLines, isFalse);
    expect(overlay.drawStationSymbols, isFalse);

    // (a) 입력 NetworkMapData의 노선·역이 필터로 줄지 않는다(개수 불감소).
    expect(
      overlay.map.lines.map((line) => line.lineId).toSet(),
      fixture.lines.map((line) => line.id).toSet(),
    );
    expect(
      overlay.map.stations.length,
      greaterThanOrEqualTo(fixture.stations.length),
    );
    expect(
      overlay.map.stations.map((station) => station.lineId).toSet(),
      fixture.lines.map((line) => line.id).toSet(),
    );

    // (a) edge 양끝 역(일반·급행 각 노선)이 모두 상호작용 대상으로 남는다.
    for (final key in const [
      'networkMapStation-local-a-line-local',
      'networkMapStation-local-b-line-local',
      'networkMapStation-express-a-line-express',
      'networkMapStation-express-b-line-express',
    ]) {
      expect(find.byKey(Key(key)), findsOneWidget);
    }

    // (b)+(c) 어느 상태에서도 운행종별 토글(일반/급행 선택 control)이 트리에
    // 만들어지지 않는다. 토글은 '일반'/'급행' 세그먼트로 렌더됐으므로 그 부재로
    // 토글 미생성을 확인한다(역 라벨 '일반A' 등은 정확 일치가 아니라 무관).
    expect(find.text('일반'), findsNothing);
    expect(find.text('급행'), findsNothing);
    final servicePatternControlLabels = <String>[];
    void collectServicePatternControls(SemanticsNode node) {
      final label = node.getSemanticsData().label;
      if (label == '일반' || label == '급행') {
        servicePatternControlLabels.add(label);
      }
      node.visitChildren((child) {
        collectServicePatternControls(child);
        return true;
      });
    }

    collectServicePatternControls(
      tester.getSemantics(find.byKey(const Key('networkMapScreen'))),
    );
    expect(servicePatternControlLabels, isEmpty);

    semanticsHandle.dispose();
  });

  testWidgets('노선도 viewport 밖 station semantics는 생성하지 않는다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    // #1764 E: 소규모 지역(역 40 이하)은 초기에 전체를 조망하므로 viewport
    // culling이 없다. 밖 역 semantics 미생성(culling)은 대형 지역에서만 유효하므로,
    // 도심에 filler 역을 채워 대형 지역(역 40 초과) 경로로 검증한다.
    final map = NetworkMapData(
      regions: const [NetworkMapRegion(name: '수도권')],
      selectedRegion: '수도권',
      lines: [
        const NetworkMapLine(
          id: 'seoul-4',
          name: '수도권 4호선',
          color: '#00A5DE',
          region: '수도권',
        ),
        const NetworkMapLine(
          id: 'seoul-2',
          name: '수도권 2호선',
          color: '#00A84D',
          region: '수도권',
        ),
      ],
      stations: [
        const NetworkMapStation(
          id: 'station-visible-a',
          nameKo: '보이는역A',
          nameEn: 'Visible A',
          region: '수도권',
          lineId: 'seoul-4',
          stationCode: '401',
          sequence: 1,
          position: NetworkMapPosition(
            x: 5000,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'fixture-route-map-source-capital-review',
          ),
        ),
        const NetworkMapStation(
          id: 'station-visible-a',
          nameKo: '보이는역A',
          nameEn: 'Visible A',
          region: '수도권',
          lineId: 'seoul-2',
          stationCode: '201',
          sequence: 1,
          position: NetworkMapPosition(
            x: 7550,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            labelPolygon:
                '[{"x":7550,"y":80},{"x":7650,"y":80},{"x":7650,"y":120},{"x":7550,"y":120}]',
            upPath: '',
            downPath: '',
            sourceId: 'fixture-route-map-source-capital-review',
          ),
        ),
        const NetworkMapStation(
          id: 'station-geometry-left',
          nameKo: '왼쪽기준',
          nameEn: 'Geometry Left',
          region: '수도권',
          lineId: 'geometry-helper',
          stationCode: '000',
          sequence: 0,
          position: NetworkMapPosition(
            x: 0,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'fixture-route-map-source-capital-review',
          ),
        ),
        const NetworkMapStation(
          id: 'station-geometry-left-b',
          nameKo: '왼쪽기준B',
          nameEn: 'Geometry Left B',
          region: '수도권',
          lineId: 'geometry-helper',
          stationCode: '001',
          sequence: 0,
          position: NetworkMapPosition(
            x: 100,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'fixture-route-map-source-capital-review',
          ),
        ),
        const NetworkMapStation(
          id: 'station-far-a',
          nameKo: '먼역A',
          nameEn: 'Far A',
          region: '수도권',
          lineId: 'seoul-4',
          stationCode: '499',
          sequence: 99,
          position: NetworkMapPosition(
            x: 10000,
            y: 100,
            labelDx: 0,
            labelDy: 0,
            upPath: '',
            downPath: '',
            sourceId: 'fixture-route-map-source-capital-review',
          ),
        ),
        // 도심(x≈4900)에 filler를 채워 역 40 초과 → 대형 지역 culling 경로(#1764 E).
        for (var i = 0; i < 45; i += 1)
          NetworkMapStation(
            id: 'station-filler-$i',
            nameKo: '채움$i',
            nameEn: 'Filler $i',
            region: '수도권',
            lineId: 'geometry-helper',
            stationCode: 'F$i',
            sequence: i,
            position: NetworkMapPosition(
              x: 4900 + i,
              y: 100,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
      ],
      edges: const [],
      positionSources: [
        const NetworkMapPositionSource(
          id: 'fixture-route-map-source-capital-review',
          name: '수도권 노선도 fixture 좌표 확인',
          licenseStatus: 'fixture-only',
        ),
      ],
      stationLineMemberships: [
        const NetworkMapStationLineMembership(
          stationId: 'station-visible-a',
          lineId: 'seoul-4',
        ),
        const NetworkMapStationLineMembership(
          stationId: 'station-visible-a',
          lineId: 'seoul-2',
        ),
        const NetworkMapStationLineMembership(
          stationId: 'station-far-a',
          lineId: 'seoul-4',
        ),
      ],
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(
            networkMapRegionNames: const ['수도권'],
            networkMapData: map,
          ),
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

      // culling(밖 역 semantics 미생성)은 대형 지역 경로에서만 유효하다. filler로
      // 임계를 넘겨 대형 지역임을 명시 단정 — 임계 상향으로 소규모 경로가 되면
      // 이 단정이 깨져 vacuous pass를 막는다(#1764 E).
      expect(
        networkMapUsesWholeRegionInitialView(map.stations.length),
        isFalse,
        reason: 'filler로 대형 지역(전체 조망 아님) 경로를 유지해야 culling이 유효',
      );

      final visibleStation = find.byKey(
        const Key('networkMapStation-visible-a-seoul-4'),
      );
      expect(visibleStation, findsOneWidget);
      expect(
        find.byKey(const Key('networkMapStation-far-a-seoul-4')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('networkMapStation-visible-a-seoul-2')),
        findsNothing,
      );
      expect(find.bySemanticsLabel('먼역A역'), findsNothing);

      final visibleSemantics = tester.getSemantics(visibleStation);
      expect(
        visibleSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );

      final surfaceCenter = tester.getCenter(
        find.byKey(const Key('networkMapSurface')),
      );
      final firstGesture = await tester.startGesture(
        surfaceCenter - const Offset(24, 0),
        pointer: 1,
      );
      final secondGesture = await tester.startGesture(
        surfaceCenter + const Offset(24, 0),
        pointer: 2,
      );
      await firstGesture.moveBy(const Offset(-80, 0));
      await secondGesture.moveBy(const Offset(80, 0));
      await tester.pump();
      expect(visibleStation, findsNothing);

      await firstGesture.cancel();
      await secondGesture.cancel();
      await tester.pumpAndSettle();
      expect(visibleStation, findsOneWidget);

      final restoredSemantics = tester.getSemantics(visibleStation);
      expect(
        restoredSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );

      restoredSemantics.owner!.performAction(
        restoredSemantics.id,
        SemanticsAction.tap,
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
      expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('노선도 역을 누르면 출발 도착 설정 sheet를 보여준다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel('상록수역 메뉴'), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverDestinationLabel), findsOneWidget);
    // #1933 요구 3: 별도 길찾기 폼 페이지를 없앴으므로 팝오버의 "길찾기" 액션도
    // 제거했다. 출발/도착 지정이 곧 흐름이며, 둘 다 차면 자동으로 결과가 열린다.
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapStationSheet')),
        matching: find.text('길찾기'),
      ),
      findsNothing,
    );
    expect(find.bySemanticsLabel('메뉴 닫기'), findsNothing);
  });

  testWidgets('노선도에서 출발을 지정한 뒤 다른 역을 누르면 역 말풍선의 도착 섹터를 쓸 수 있다', (tester) async {
    final routeDraftController = RouteDraftController();
    await tester.pumpWidget(
      MaterialApp(
        home: NetworkMapScreen(
          repository: FakeStationSearchRepository(),
          routeDraftController: routeDraftController,
          onOpenStationSearch: (_, _) {},
          onPickStationForSlot: (slot, _, _) {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(
      find.byKey(const Key('networkMapStation-sangnoksu-seoul-4')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    await _tapStationPopoverItem(tester, _popoverOriginLabel);
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.origin?.nameKo, '상록수');

    await tester.tap(
      find.byKey(const Key('networkMapStation-sadang-seoul-2')),
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();

    // #2109: 출발이 이미 정해진 상태에서 다른 역의 역 말풍선을 열면, 그 역은
    // 어느 슬롯에도 아직 없으므로 도착 섹터가 활성화(dim 아님)돼 탭으로 도착을
    // 지정할 수 있다.
    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    await _tapStationPopoverItem(tester, _popoverDestinationLabel);
    await tester.pumpAndSettle();
    expect(routeDraftController.draft.destination?.nameKo, '사당');
  });

  testWidgets('노선도 역은 스크린리더 tap으로도 설정 sheet를 연다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
      final stationFinder = find.byKey(
        const Key('networkMapStation-sangnoksu-seoul-4'),
      );
      final stationSemantics = tester.getSemantics(stationFinder);
      expect(
        stationSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );

      stationSemantics.owner!.performAction(
        stationSemantics.id,
        SemanticsAction.tap,
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
      expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
      expect(find.bySemanticsLabel(_popoverDestinationLabel), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('노선도 역 좌표가 겹쳐도 탭한 위치에서 가장 가까운 역을 선택한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-6',
            name: '수도권 6호선',
            color: '#CD7C2F',
            region: '수도권',
          ),
          NetworkMapLine(
            id: 'gtx-a',
            name: '수도권 GTX-A',
            color: '#9A4DA3',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-gusan',
            nameKo: '구산',
            nameEn: 'Gusan',
            region: '수도권',
            lineId: 'seoul-6',
            stationCode: '615',
            sequence: 6,
            position: NetworkMapPosition(
              x: 390,
              y: 320,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'qa-wikimedia-seoul-svg-coordinate',
            ),
          ),
          NetworkMapStation(
            id: 'station-yeonsinnae',
            nameKo: '연신내',
            nameEn: 'Yeonsinnae',
            region: '수도권',
            lineId: 'gtx-a',
            stationCode: 'X615',
            sequence: 7,
            position: NetworkMapPosition(
              x: 410,
              y: 320,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'qa-wikimedia-seoul-svg-coordinate',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'qa-wikimedia-seoul-svg-coordinate',
            name: '수도권 SVG 좌표',
            licenseStatus: 'reviewed',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-gusan',
            lineId: 'seoul-6',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-yeonsinnae',
            lineId: 'gtx-a',
          ),
        ],
      ),
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    await tester.tap(
      find.byKey(const Key('networkMapStation-gusan-seoul-6')),
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
  });

  testWidgets('노선도 label polygon 역도 기존 marker 사각형 tap 영역을 유지한다', (
    tester,
  ) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-polygon',
            nameKo: '다각형',
            nameEn: 'Polygon',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '499',
            sequence: 99,
            position: NetworkMapPosition(
              x: 100,
              y: 100,
              labelDx: 0,
              labelDy: 0,
              labelPolygon:
                  '[{"x":180,"y":80},{"x":300,"y":80},{"x":300,"y":120},{"x":180,"y":120}]',
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-polygon',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    final stationTarget = find.byKey(
      const Key('networkMapStation-polygon-seoul-4'),
    );
    final targetRect = tester.getRect(stationTarget);
    await tester.tapAt(targetRect.topLeft + const Offset(47, 32));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
  });

  testWidgets('노선도 역명 label polygon 영역을 탭하면 해당 역을 선택한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-polygon',
            nameKo: '다각형',
            nameEn: 'Polygon',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '499',
            sequence: 99,
            position: NetworkMapPosition(
              x: 100,
              y: 100,
              labelDx: 0,
              labelDy: 0,
              labelPolygon:
                  '[{"x":180,"y":80},{"x":300,"y":80},{"x":300,"y":120},{"x":180,"y":120}]',
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-polygon',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    await tester.tap(
      find.byKey(const Key('networkMapStation-polygon-seoul-4')),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
  });

  testWidgets('노선도 배경을 탭하면 가까운 역 sheet를 열지 않는다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-near',
            nameKo: '가까운역',
            nameEn: 'Near',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '401',
            sequence: 1,
            position: NetworkMapPosition(
              x: 120,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              labelPolygon:
                  '[{"x":300,"y":100},{"x":360,"y":100},{"x":360,"y":140},{"x":300,"y":140}]',
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-near',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    final surfaceRect = tester.getRect(
      find.byKey(const Key('networkMapSurface')),
    );
    await tester.tapAt(surfaceRect.bottomCenter - const Offset(0, 54));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.text('가까운역'), findsNothing);

    await tester.tapAt(surfaceRect.centerRight - const Offset(54, 0));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.text('가까운역'), findsNothing);
  });

  testWidgets('노선도 확대 상태에서도 label 바깥 배경 tap은 sheet를 열지 않는다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-label',
            nameKo: '라벨역',
            nameEn: 'Label',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '402',
            sequence: 2,
            position: NetworkMapPosition(
              x: 120,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-label',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    final surfaceCenter = tester.getCenter(
      find.byKey(const Key('networkMapSurface')),
    );
    final firstGesture = await tester.startGesture(
      surfaceCenter - const Offset(24, 0),
      pointer: 1,
    );
    final secondGesture = await tester.startGesture(
      surfaceCenter + const Offset(24, 0),
      pointer: 2,
    );
    await firstGesture.moveBy(const Offset(-80, 0));
    await secondGesture.moveBy(const Offset(80, 0));
    await tester.pump();
    await firstGesture.up();
    await secondGesture.up();
    await tester.pumpAndSettle();

    final stationRect = tester.getRect(
      find.byKey(const Key('networkMapStation-label-seoul-4')),
    );
    await tester.tapAt(stationRect.bottomCenter + const Offset(0, 30));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsNothing);
    expect(find.text('라벨역'), findsNothing);
  });

  testWidgets('노선도 label과 marker가 겹치면 marker tap 역을 우선 선택한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-a-label',
            nameKo: '가라벨',
            nameEn: 'Label A',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '403',
            sequence: 3,
            position: NetworkMapPosition(
              x: 120,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
          NetworkMapStation(
            id: 'station-b-node',
            nameKo: '나마커',
            nameEn: 'Marker B',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '404',
            sequence: 4,
            position: NetworkMapPosition(
              x: 150,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-a-label',
            lineId: 'seoul-4',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-b-node',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    await tester.tap(find.byKey(const Key('networkMapStation-b-node-seoul-4')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.text('가라벨역'), findsNothing);
  });

  testWidgets('노선도 label끼리 겹치면 tap 위치에 가까운 역을 선택한다', (tester) async {
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-a-far',
            nameKo: '먼역',
            nameEn: 'Far',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '405',
            sequence: 5,
            position: NetworkMapPosition(
              x: 120,
              y: 120,
              labelDx: 0,
              labelDy: 60,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
          NetworkMapStation(
            id: 'station-z-near',
            nameKo: '가까운',
            nameEn: 'Near',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '406',
            sequence: 6,
            position: NetworkMapPosition(
              x: 150,
              y: 120,
              labelDx: 0,
              labelDy: 60,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-a-far',
            lineId: 'seoul-4',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-z-near',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

    final farRect = tester.getRect(
      find.byKey(const Key('networkMapStation-a-far-seoul-4')),
    );
    final nearRect = tester.getRect(
      find.byKey(const Key('networkMapStation-z-near-seoul-4')),
    );
    await tester.tapAt(
      Offset(farRect.right - 2, math.min(farRect.bottom, nearRect.bottom) - 20),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
    expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    expect(find.text('먼역역'), findsNothing);
  });

  testWidgets('노선도 동일 station의 여러 line geometry는 visible semantics를 하나로 묶는다', (
    tester,
  ) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            region: '수도권',
          ),
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-transfer',
            nameKo: '환승',
            nameEn: 'Transfer',
            region: '수도권',
            lineId: 'seoul-2',
            stationCode: '201',
            sequence: 1,
            position: NetworkMapPosition(
              x: 120,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
          NetworkMapStation(
            id: 'station-transfer',
            nameKo: '환승',
            nameEn: 'Transfer',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '401',
            sequence: 2,
            position: NetworkMapPosition(
              x: 180,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-transfer',
            lineId: 'seoul-2',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-transfer',
            lineId: 'seoul-4',
          ),
        ],
      ),
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

      final canonicalStation = find.byKey(
        const Key('networkMapStation-transfer-seoul-2'),
      );
      expect(canonicalStation, findsOneWidget);
      expect(
        find.byKey(const Key('networkMapStation-transfer-seoul-4')),
        findsNothing,
      );
      expect(find.bySemanticsLabel('환승역'), findsOneWidget);

      final stationSemantics = tester.getSemantics(canonicalStation);
      expect(
        stationSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('노선도 동일 station이라도 떨어진 line geometry는 각각 표시한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final repository = FakeStationSearchRepository(
      networkMapData: const NetworkMapData(
        regions: [NetworkMapRegion(name: '수도권')],
        selectedRegion: '수도권',
        lines: [
          NetworkMapLine(
            id: 'seoul-2',
            name: '수도권 2호선',
            color: '#00A84D',
            region: '수도권',
          ),
          NetworkMapLine(
            id: 'seoul-4',
            name: '수도권 4호선',
            color: '#00A5DE',
            region: '수도권',
          ),
        ],
        stations: [
          NetworkMapStation(
            id: 'station-transfer',
            nameKo: '환승',
            nameEn: 'Transfer',
            region: '수도권',
            lineId: 'seoul-2',
            stationCode: '201',
            sequence: 1,
            position: NetworkMapPosition(
              x: 160,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
          NetworkMapStation(
            id: 'station-center',
            nameKo: '중앙',
            nameEn: 'Center',
            region: '수도권',
            lineId: 'seoul-2',
            stationCode: '202',
            sequence: 2,
            position: NetworkMapPosition(
              x: 260,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
          NetworkMapStation(
            id: 'station-transfer',
            nameKo: '환승',
            nameEn: 'Transfer',
            region: '수도권',
            lineId: 'seoul-4',
            stationCode: '401',
            sequence: 3,
            position: NetworkMapPosition(
              x: 360,
              y: 120,
              labelDx: 0,
              labelDy: 0,
              upPath: '',
              downPath: '',
              sourceId: 'fixture-route-map-source-capital-review',
            ),
          ),
        ],
        edges: [],
        positionSources: [
          NetworkMapPositionSource(
            id: 'fixture-route-map-source-capital-review',
            name: '수도권 노선도 fixture 좌표 확인',
            licenseStatus: 'fixture-only',
          ),
        ],
        stationLineMemberships: [
          NetworkMapStationLineMembership(
            stationId: 'station-transfer',
            lineId: 'seoul-2',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-transfer',
            lineId: 'seoul-4',
          ),
          NetworkMapStationLineMembership(
            stationId: 'station-center',
            lineId: 'seoul-2',
          ),
        ],
      ),
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);

      final firstGeometry = find.byKey(
        const Key('networkMapStation-transfer-seoul-2'),
      );
      final secondGeometry = find.byKey(
        const Key('networkMapStation-transfer-seoul-4'),
      );
      expect(firstGeometry, findsOneWidget);
      expect(secondGeometry, findsOneWidget);
      expect(find.bySemanticsLabel('환승역'), findsNWidgets(2));

      await tester.tap(secondGeometry);
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('networkMapStationSheet')), findsOneWidget);
      expect(find.bySemanticsLabel(_popoverOriginLabel), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈 화면은 v3 기준 큰 행동과 짧은 상태 카드로 구성된다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [
            _favoriteFacility(
              status: 'NEEDS_CHECK',
              name: '3번 출구 엘리베이터',
              exitId: 'exit-sangnoksu-3',
              description: '3번 출구 앞',
            ),
          ],
        ),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        recentRoutesFuture: Future.value([_favoriteRoute()]),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byKey(const Key('routeSearchButton')), findsNothing);
    expect(find.byKey(const Key('heroStationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
    expect(find.byKey(const Key('homeHeroCard')), findsNothing);
    expect(find.text('시설 알림'), findsNothing);
    expect(find.text('상록수역 3번 출구 엘리베이터'), findsNothing);
    expect(find.text('주의'), findsNothing);
    expect(find.text('대체 1번 출구'), findsNothing);
    expect(find.widgetWithText(OutlinedButton, '대체 길 보기'), findsNothing);
    final stationHeroButtonSize = tester.getSize(
      find.byKey(const Key('heroStationSearchButton')),
    );
    expect(stationHeroButtonSize.height, greaterThanOrEqualTo(38));
    expect(find.text('최근 경로'), findsNothing);
    expect(find.text('64분'), findsNothing);
    expect(find.textContaining('이동 점수'), findsNothing);
    expect(find.textContaining('정보 신뢰도'), findsNothing);
    expect(find.byKey(const Key('homeSavedItemsCard')), findsNothing);
  });

  testWidgets('홈 즐겨찾기는 여러 시설을 인라인 행으로 나열한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [
            _favoriteFacility(
              status: 'NEEDS_CHECK',
              name: '3번 출구 엘리베이터',
              exitId: 'exit-sangnoksu-3',
              description: '3번 출구 앞',
            ),
            _favoriteFacility(
              status: 'CLOSED',
              name: '2번 출구 엘리베이터',
              exitId: 'exit-sangnoksu-2',
              description: '2번 출구 앞',
            ),
          ],
        ),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설 알림'), findsNothing);
    await _openSavedItemsScreen(tester);
    // 카테고리 진입·알림 카드 없이 시설이 인라인 행으로 바로 보인다(#1569).
    expect(find.text('시설'), findsOneWidget);
    expect(find.text(keepWordsWhole('3번 출구 엘리베이터')), findsOneWidget);
    expect(find.text(keepWordsWhole('2번 출구 엘리베이터')), findsOneWidget);
    expectNoForbiddenUserCopy(tester);
  });

  testWidgets('홈 시설 알림은 주의 상태 시설이 없으면 빈 상태를 보여준다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility()],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설 알림'), findsNothing);
    await _openSavedItemsScreen(tester);
    expect(find.byKey(const Key('favoriteHomeScreen')), findsOneWidget);
    expect(find.text('정상'), findsNothing);
    expect(find.text('주의'), findsNothing);
    expect(find.byKey(const Key('homeSavedItemsCard')), findsNothing);
  });

  testWidgets('홈은 시설 알림과 최근 경로 로드 실패를 인라인 오류 없이 넘긴다', (tester) async {
    final facilityRepository = FakeFavoriteFacilityRepository()
      ..error = const FavoriteFacilityException('시설 알림 실패');
    final routeRepository = FakeFavoriteRouteRepository()
      ..error = const FavoriteRouteException('최근 경로 실패');

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteFacilityRepository: facilityRepository,
        favoriteRouteRepository: routeRepository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.text('시설 알림을 불러오지 못했어요'), findsNothing);
    expect(find.text('최근 경로를 불러오지 못했어요'), findsNothing);
  });
}
