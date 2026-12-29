part of '../widget_test.dart';

void _registerHomeWidgetTests() {
  testWidgets('홈 신규 알림 바는 확인할 알림이 있으면 안내 문구와 상태를 알려준다', (tester) async {
    final favoriteFacilityRepository = FakeFavoriteFacilityRepository(
      favorites: [_favoriteFacility(status: 'USER_REPORTED')],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: favoriteFacilityRepository,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    // 상단바 벨 버튼은 제거되고, 통합 신규 알림 안내 바가 배너로 표시된다 (#360).
    expect(find.byKey(const Key('newNotificationBar')), findsOneWidget);
    expect(find.text('새로운 알림이 있어요'), findsOneWidget);
    expect(find.bySemanticsLabel('새로운 알림이 있어요, 알림 보기'), findsOneWidget);
    expect(favoriteFacilityRepository.listCount, 1);
  });

  testWidgets('홈은 역 검색에서 돌아오면 알림 상태를 다시 불러온다', (tester) async {
    final reportRepository = FakeFacilityReportRepository();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: reportRepository,
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(reportRepository.listMyReportsCount, 1);

    await tester.tap(find.byKey(const Key('heroStationSearchButton')));
    await tester.pumpAndSettle();
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(reportRepository.listMyReportsCount, greaterThanOrEqualTo(2));
  });

  testWidgets('홈 검색바는 검색 모드에서 48px 페이지 검색 필드로 바뀐다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);

    final idleHeight = tester
        .getSize(find.byKey(const Key('heroStationSearchButton')))
        .height;
    final idleSearchDecoration =
        tester
                .widget<Container>(
                  find.byKey(const Key('heroStationSearchButton')),
                )
                .decoration
            as BoxDecoration;
    expect(
      idleSearchDecoration.color,
      EasySubwayAccessibleColors.searchFieldSurface,
    );

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    final activeHeight = tester
        .getSize(find.byKey(const Key('heroStationSearchInputBox')))
        .height;
    final activeSearchDecoration =
        tester
                .widget<Container>(
                  find.byKey(const Key('heroStationSearchInputBox')),
                )
                .decoration
            as BoxDecoration;

    expect(idleHeight, easySubwaySearchFieldVisualHeight);
    expect(activeHeight, easySubwayPageSearchFieldHeight);
    expect(
      activeSearchDecoration.color,
      EasySubwayAccessibleColors.searchFieldSurface,
    );
    expect(find.text('역명 검색'), findsOneWidget);

    // hint는 부유 라벨이 아니라 박스 내부에 렌더돼야 한다(idle의 '역명 검색'
    // 텍스트처럼 박스 안 중앙 부근). 박스 상단 테두리 위로 떠오르는 부유 라벨
    // 회귀를 막는 것이 핵심 계약이다. #2082 실기기 재작업으로 중앙 정렬을
    // 고유 높이 필드 + Center 위젯으로 얻으면서, FlutterTest 테스트 폰트에서는 hint
    // 중심이 박스 중심에서 십수 px 벗어날 수 있으나(실기기 Noto Sans KR에서는
    // 오프셋 0으로 정합 — docs/2082-qa 픽셀 판독이 정본), hint가 박스 세로 범위
    // 안에 온전히 들어오는지(=부유 라벨이 아님)를 폰트 메트릭 독립적으로 검증한다.
    final activeBoxRect = tester.getRect(
      find.byKey(const Key('heroStationSearchInputBox')),
    );
    final hintCenterDy = tester.getCenter(find.text('역명 검색')).dy;
    expect(hintCenterDy, greaterThan(activeBoxRect.top));
    expect(hintCenterDy, lessThan(activeBoxRect.bottom));

    // 검색어를 입력하면 지우기 버튼이 나타나고, 시각 박스(40px)와 별개로
    // 실제 렌더 크기가 접근성 최소 탭 타깃(48x48) 이상이어야 한다. 버튼이
    // 나타나도 시각 박스 높이는 40px 그대로 유지돼야 한다.
    await tester.enterText(find.byKey(const Key('stationSearchInput')), '상록수');
    await tester.pumpAndSettle();

    // 입력한 편집 텍스트는 시각 박스 안에 렌더돼야 한다. #2082 실기기 재작업:
    // 중앙 정렬을 고유 높이 필드 + Center 위젯으로 얻으며, 실기기(Noto Sans KR)에서
    // 입력 글자·캐럿이 시각 박스 중앙에 오프셋 0으로 정합함을 픽셀 판독으로
    // 확인했다(docs/2082-qa, 정본). FlutterTest 테스트 폰트에서는 InputDecorator
    // 중앙 정렬 오차로 입력 글자 중심이 박스 중심에서 십수 px 벗어날 수 있으므로,
    // 여기서는 입력 글자가 박스 세로 범위 안에 온전히 들어오는지(=상단으로 뜨지
    // 않음)를 폰트 메트릭 독립적으로 계약으로 잡는다.
    final editBoxRect = tester.getRect(
      find.byKey(const Key('heroStationSearchInputBox')),
    );
    final editTextCenterDy = tester.getCenter(find.text('상록수')).dy;
    expect(editTextCenterDy, greaterThan(editBoxRect.top));
    expect(editTextCenterDy, lessThan(editBoxRect.bottom));

    // 세로 중앙 정렬은 레이아웃(Center)으로 달성한다. 편집 텍스트가 여러 줄
    // 필드로 렌더되면 실기기에서 입력 텍스트와 IME 조합 밑줄이 박스 상단에
    // 붙는 회귀가 발생하므로, 단일 줄 필드(maxLines == 1, expands == false)를
    // 계약으로 고정한다.
    final searchField = tester.widget<TextField>(
      find.byKey(const Key('stationSearchInput')),
    );
    expect(searchField.maxLines, 1);
    expect(searchField.expands, isFalse);

    // #2082 재작업: 입력 필드는 고유 높이(글자 줄)로 두고 Center로 시각 박스
    // 중앙에 정렬하되, 바깥 터치타겟 SizedBox(56)와 MergeSemantics로 병합해 입력
    // 필드의 탭 타깃 semantics가 접근성 최소치(≥48)를 유지한다. 그 병합 탭 타깃
    // (=필드를 감싼 터치타겟 SizedBox) 높이가 48 이상인지 계약으로 고정한다.
    final inputTapTarget = find
        .ancestor(
          of: find.byKey(const Key('stationSearchInput')),
          matching: find.byType(SizedBox),
        )
        .first;
    expect(tester.getSize(inputTapTarget).height, greaterThanOrEqualTo(48.0));

    final clearButtonSize = tester.getSize(
      find.ancestor(
        of: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/circle-x.svg',
        ),
        matching: find.byType(IconButton),
      ),
    );
    expect(clearButtonSize.width, greaterThanOrEqualTo(48.0));
    expect(clearButtonSize.height, greaterThanOrEqualTo(48.0));
    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchInputBox'))).height,
      easySubwayPageSearchFieldHeight,
    );
  });

  testWidgets('#2090 공용 검색 필드는 시스템 글자 배율에 비례해 입력 텍스트가 커지고 잘리지 않는다', (
    tester,
  ) async {
    // #2090: 이전 구현은 안쪽 고정 높이(SizedBox 48) tight constraint 탓에
    // textScaler 1.0/2.0/3.0에서 입력 텍스트 렌더 높이가 18px로 고정돼(WCAG
    // 1.4.4 위반) 배율을 키워도 글자가 커지지 않았다. 배율별로 입력 텍스트
    // 렌더 높이가 비례해 커지고 예외·잘림이 없음을 고정한다.
    final measured = <double, double>{};
    for (final scale in const [1.0, 2.0, 3.0]) {
      final controller = TextEditingController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(
        MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(scale)),
          child: MaterialApp(
            home: Scaffold(
              body: Center(
                child: SizedBox(
                  width: 320,
                  child: EasySubwaySearchField(
                    controller: controller,
                    hintText: '역 이름을 입력해 주세요',
                  ),
                ),
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('stationSearchInput')),
        '상록수',
      );
      await tester.pumpAndSettle();

      // 렌더 중 오버플로 등 예외가 없어야 한다(잘림 금지 우선).
      expect(tester.takeException(), isNull, reason: 'scale $scale');

      // 입력 텍스트 렌더 높이가 배율에 비례해 커진다(더 이상 18px 고정 아님).
      final textHeight = tester.getSize(find.text('상록수')).height;
      measured[scale] = textHeight;
    }

    // 배율이 커질수록 입력 텍스트 렌더 높이가 엄격히 증가한다.
    expect(measured[2.0]!, greaterThan(measured[1.0]!));
    expect(measured[3.0]!, greaterThan(measured[2.0]!));
    // 배율에 대략 비례한다(2.0에서 최소 1.5배 이상 커짐 — 고정 18px 회귀 방지).
    expect(measured[2.0]!, greaterThan(measured[1.0]! * 1.5));
  });

  testWidgets('#2003 상단 내비게이션(검색바·메뉴·힌트 텍스트)이 확대된 안 B 치수를 갖는다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);

    // idle 검색바의 시각 박스 높이는 공용 상수와 같아야 한다(#2003 → #2436 40px).
    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchButton'))).height,
      easySubwaySearchFieldVisualHeight,
    );

    // idle 검색바의 힌트 텍스트('지하철역 검색') 폰트 크기는 17이어야 한다.
    final hintText = tester.widget<Text>(
      find.descendant(
        of: find.byKey(const Key('heroStationSearchButton')),
        matching: find.text('역명 검색'),
      ),
    );
    expect(hintText.style?.fontSize, 17);

    // idle 검색바의 검색 아이콘 크기는 22여야 한다.
    final idleSearchIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(const Key('heroStationSearchButton')),
        matching: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/search.svg',
        ),
      ),
    );
    expect(idleSearchIcon.size, 22.0);

    // 상단바 햄버거 메뉴 아이콘 크기는 26이어야 한다.
    final menuIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(const Key('networkMapMenuButton')),
        matching: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/menu-2.svg',
        ),
      ),
    );
    expect(menuIcon.size, 26.0);

    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchInputBox'))).height,
      easySubwayPageSearchFieldHeight,
    );

    // in-place 입력 TextField의 스타일을 검증한다(폰트 크기 17, 본문 굵기). #2082:
    // 입력 style은 hint style과 동일 glyph 메트릭을 갖도록 height를 지정하지
    // 않는다(height 1.2를 주면 hint와 편집 텍스트 glyph 중심이 어긋나 편집
    // 텍스트가 시각 박스 중앙보다 위로 뜬다).
    final activeField = tester.widget<TextField>(
      find.byKey(const Key('stationSearchInput')),
    );
    expect(activeField.style?.fontSize, 17);
    expect(activeField.style?.height, isNull);
    expect(activeField.style?.fontWeight, EasySubwayFontWeight.regular);

    // 검색 모드의 뒤로가기는 디자인 토큰 상단바 위에서 26 크기 화살표다.
    final backIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(const Key('networkMapSearchBackButton')),
        matching: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/arrow-left.svg',
        ),
      ),
    );
    expect(backIcon.size, 26);
    expect(backIcon.color, EasySubwayAccessibleColors.onPrimary);
  });

  testWidgets('노선도 검색 중 타이핑은 지도 chrome을 재빌드하지 않는다', (tester) async {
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

    // 검색 모드로 진입한다(모드 전환은 부모 setState로 chrome이 한 번
    // 재빌드되므로, 진입 직후를 기준선으로 삼는다).
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.pumpAndSettle();

    final baseline = debugNetworkMapChromeBuildCount;

    // 한 글자씩 타이핑하며 매 키 입력마다 pump한다. 지도 chrome(상단바+지도
    // canvas를 감싸는 서브트리)은 키 입력 때문에 재빌드되면 안 된다. 키 입력
    // 회귀 격리(#1915): 재빌드가 검색 필드+결과 서브트리로 국한돼야 한다.
    for (final text in const ['ㅅ', '사', '상', '상ㄹ', '상록', '상록수']) {
      await tester.enterText(find.byKey(const Key('stationSearchInput')), text);
      await tester.pump();
    }

    expect(
      debugNetworkMapChromeBuildCount,
      baseline,
      reason: '키 입력마다 지도 chrome이 재빌드되면 입력 지연이 발생한다.',
    );

    // 디바운스가 흘러 결과가 뜨는지도 확인해 회귀 격리가 기능을 깨지 않았음을
    // 보장한다.
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pumpAndSettle();
    expect(find.text('상록수역'), findsOneWidget);
  });

  testWidgets('알림함 시설 상태는 쉬운 안내와 할 일을 함께 보여준다', (tester) async {
    final reportRepository = FakeFacilityReportRepository(
      reports: [
        const FacilityReportResult(
          id: 'report-2',
          publicReceiptCode: 'ES-1002',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '출입문이 막혀 있습니다.',
          status: 'ACCEPTED',
          createdAt: '2026-06-15T09:00:00',
        ),
        const FacilityReportResult(
          id: 'report-rejected',
          publicReceiptCode: 'ES-REJECTED',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '반려 상태',
          status: 'REJECTED',
          createdAt: '2026-06-15T08:00:00',
        ),
        const FacilityReportResult(
          id: 'report-duplicate',
          publicReceiptCode: 'ES-DUPLICATE',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '중복 상태',
          status: 'DUPLICATE',
          createdAt: '2026-06-15T07:00:00',
        ),
        const FacilityReportResult(
          id: 'report-resolved',
          publicReceiptCode: 'ES-RESOLVED',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '확인 완료 상태',
          status: 'RESOLVED',
          createdAt: '2026-06-15T06:00:00',
        ),
      ],
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: reportRepository,
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility(status: 'UNDER_CONSTRUCTION')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('newNotificationBar')));
    await tester.pumpAndSettle();

    expect(find.text('상록수역 1번 출구 엘리베이터'), findsOneWidget);
    expect(find.text('공사·점검 · 엘리베이터 점검 중'), findsOneWidget);
    expect(find.text('역무원 문의'), findsOneWidget);
    expect(find.text('반려됨'), findsOneWidget);
    expect(find.text('중복 제보'), findsOneWidget);
    expect(find.text('확인 완료'), findsOneWidget);
    expect(find.text('시설 알림 1건, 제보 알림 4건'), findsOneWidget);
    final reportTitle = find.text('반영됨');
    final reportRow = find.ancestor(
      of: reportTitle,
      matching: find.byType(InkWell),
    );
    expect(
      find.ancestor(of: reportTitle, matching: find.byType(Ink)),
      findsOneWidget,
    );
    expect(reportRow, findsOneWidget);
    final notificationRow = find
        .ancestor(of: find.text('상록수역 1번 출구 엘리베이터'), matching: find.byType(Ink))
        .first;
    final notificationDecoration =
        tester.widget<Ink>(notificationRow).decoration! as BoxDecoration;
    expect(notificationDecoration.color, EasySubwayAccessibleColors.amberSoft);
    expect(
      notificationDecoration.border! as Border,
      const Border(
        bottom: BorderSide(color: EasySubwayAccessibleColors.amberBorder),
      ),
    );
    expect(
      tester
          .widget<AppSvgIcon>(
            find.descendant(
              of: notificationRow,
              matching: find.byWidgetPredicate(
                (w) =>
                    w is AppSvgIcon &&
                    w.assetPath == 'assets/icons/tabler/elevator.svg',
              ),
            ),
          )
          .color,
      EasySubwayAccessibleColors.amber,
    );
    expect(
      tester
          .widget<Text>(
            find.descendant(of: notificationRow, matching: find.text('시설')),
          )
          .style
          ?.color,
      EasySubwayAccessibleColors.contentSecondary,
    );
    expect(
      find.bySemanticsLabel(RegExp('공사·점검, .*공식 안내, 역무원 문의')),
      findsOneWidget,
    );
    final rejectedRow = find
        .ancestor(of: find.text('반려됨'), matching: find.byType(Ink))
        .first;
    expect(
      tester.widget<Text>(find.text('반려됨')).style?.color,
      EasySubwayAccessibleColors.red,
    );
    expect(
      tester
          .widget<Text>(
            find.descendant(
              of: rejectedRow,
              matching: find.text('제보 번호 ES-REJECTED'),
            ),
          )
          .style
          ?.color,
      EasySubwayAccessibleColors.red,
    );
    expect(
      tester
          .widget<AppSvgIcon>(
            find.descendant(
              of: rejectedRow,
              matching: find.byWidgetPredicate(
                (w) =>
                    w is AppSvgIcon &&
                    w.assetPath == 'assets/icons/tabler/circle-x.svg',
              ),
            ),
          )
          .color,
      EasySubwayAccessibleColors.red,
    );
    final duplicateRow = find
        .ancestor(of: find.text('중복 제보'), matching: find.byType(Ink))
        .first;
    expect(
      tester.widget<Text>(find.text('중복 제보')).style?.color,
      EasySubwayAccessibleColors.mutedText,
    );
    expect(
      tester
          .widget<AppSvgIcon>(
            find.descendant(
              of: duplicateRow,
              matching: find.byWidgetPredicate(
                (w) =>
                    w is AppSvgIcon &&
                    w.assetPath == 'assets/icons/tabler/circle-x.svg',
              ),
            ),
          )
          .color,
      EasySubwayAccessibleColors.mutedText,
    );
    expect(
      tester.widget<Text>(reportTitle).style?.color,
      EasySubwayAccessibleColors.mintDark,
    );
    expectNoForbiddenUserCopy(tester);

    await tester.tap(reportRow);
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('myReportDetailScreen')), findsOneWidget);
    expect(find.text('제보 상세'), findsOneWidget);
    expect(find.text('ES-1002'), findsOneWidget);

    await tester.tap(find.byKey(const Key('myReportDetailBackButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('알림 설정'));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('notificationSwitch-masterPushAlerts')),
      findsOneWidget,
    );
  });

  testWidgets('알림함 시설 알림 행을 탭하면 관련 역 상세를 연다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );
    final favoriteRepository = FakeFavoriteStationRepository();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility(status: 'UNDER_CONSTRUCTION')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuNotificationsButton')),
    );
    await tester.pumpAndSettle();

    expect(find.text('시설 알림 1건'), findsOneWidget);
    expect(find.byKey(const Key('notificationInboxSummary')), findsOneWidget);
    final facilityRow = find.text('상록수역 1번 출구 엘리베이터');
    expect(
      tester
          .getSemantics(facilityRow)
          .getSemanticsData()
          .hasAction(SemanticsAction.tap),
      isTrue,
    );

    await tester.tap(facilityRow);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
    expect(
      stationRepository.requestedDetailStationIds,
      contains('station-sangnoksu'),
    );
    expect(favoriteRepository.listCount, greaterThan(0));
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 저장'), findsOneWidget);
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsNothing);

    await tester.tap(find.byKey(const Key('stationFavoriteToggleButton')));
    await tester.pumpAndSettle();
    expect(favoriteRepository.savedStationIds, ['station-sangnoksu']);
    expect(favoriteRepository.removedStationIds, isEmpty);
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsOneWidget);
    semanticsHandle.dispose();
  });

  testWidgets('알림함 시설 알림에서 연 역 상세는 저장된 역 즐겨찾기를 해제로 표시한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility(status: 'UNDER_CONSTRUCTION')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuNotificationsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('상록수역 1번 출구 엘리베이터'));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
    expect(favoriteRepository.listCount, greaterThan(0));
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsOneWidget);
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 저장'), findsNothing);
    semanticsHandle.dispose();
  });

  testWidgets('알림함 시설 알림에서 연 역 상세는 즐겨찾기 조회 실패 시 저장 상태를 오표시하지 않는다', (
    tester,
  ) async {
    final semanticsHandle = tester.ensureSemantics();
    final stationRepository = FakeStationSearchRepository(
      stationDetail: _stationDetail(id: 'station-sangnoksu', name: '상록수'),
    );
    final favoriteRepository = FakeFavoriteStationRepository()
      ..error = const FavoriteStationException('즐겨찾기 상태를 확인하지 못했어요.');
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility(status: 'UNDER_CONSTRUCTION')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuNotificationsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('상록수역 1번 출구 엘리베이터'));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
    expect(favoriteRepository.listCount, greaterThan(0));
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 해제'), findsNothing);
    expect(find.bySemanticsLabel('상록수역 즐겨찾기 저장'), findsOneWidget);
    semanticsHandle.dispose();
  });

  testWidgets('홈 노선도 버튼은 v3 노선도 화면을 연다', (tester) async {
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

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byKey(const Key('mapRegionTabs')), findsOneWidget);
    expectNoForbiddenUserCopy(tester);
    expect(find.byKey(const Key('networkMapLineFilter')), findsNothing);
    expect(find.byKey(const Key('networkMapZoomInButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapZoomOutButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapOverviewButton')), findsNothing);
    expect(find.byKey(const Key('networkMapLocateButton')), findsNothing);
    expect(find.byKey(const Key('networkMapListButton')), findsNothing);
    expect(find.byTooltip('지도 전체 보기'), findsNothing);
    expect(find.byTooltip('처음 위치로'), findsNothing);
    expect(find.text('노선별로 보기'), findsNothing);
    expect(find.text('노선도별로 보기'), findsNothing);
    expect(find.byTooltip('전체 보기'), findsNothing);
    expect(find.byTooltip('중심 보기'), findsNothing);
    expect(find.text('노선 목록으로 보기'), findsNothing);
    expect(find.byKey(const Key('networkMapSurface')), findsOneWidget);
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.text('저장'), findsNothing);
    expect(find.text('수도권'), findsOneWidget);
    final regionText = tester.widget<Text>(
      find.descendant(
        of: find.byKey(const Key('mapRegionTabs')),
        matching: find.text('수도권'),
      ),
    );
    // 지역명은 FittedBox 축소 대신 말줄임으로 가독성을 유지한다(#1487).
    expect(regionText.overflow, TextOverflow.ellipsis);
    expect(find.text('전국'), findsNothing);
    expect(
      tester.getSize(find.byKey(const Key('mapRegionTabs'))).height,
      greaterThanOrEqualTo(40),
    );
    expect(find.bySemanticsLabel('지역: 수도권, 지역 변경'), findsOneWidget);
    expect(find.bySemanticsLabel('노선: 전체 노선'), findsNothing);
    expect(find.text('전체 노선'), findsNothing);
    expect(find.byKey(const Key('networkMapInteractiveViewer')), findsNothing);
    expect(find.byType(RouteMapBasemapView), findsOneWidget);

    expect(find.byKey(const Key('networkMapSurface')), findsOneWidget);
    expect(find.byType(RouteMapBasemapView), findsOneWidget);
  });

  testWidgets('홈 shell 즐겨찾기 경로 다시 찾기는 저장된 이동 조건을 유지한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(
          favorites: [_favoriteRoute(mobilityType: 'WHEELCHAIR')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(
          preset: MobilityPreset.slow,
        ),
      ),
    );
    await tester.pumpAndSettle();

    await _openSavedItemsScreen(tester);
    // 경로 행을 탭하면 저장된 이동 조건으로 길찾기 화면이 열린다(#1569).
    await tester.tap(find.text('상록수역 → 사당역'));
    await tester.pumpAndSettle();

    expect(find.byType(JourneySearchScreen), findsOneWidget);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    expect(
      tester
          .widget<JourneySearchScreen>(find.byType(JourneySearchScreen))
          .mobilityType,
      'WHEELCHAIR',
    );
  });

  testWidgets('길찾기 화면에는 이동유형 프리셋 바가 없고 설정 유형을 그대로 쓴다', (tester) async {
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

    await _openJourneySearchScreen(tester);

    expect(find.byKey(const Key('journey-mobility-preset-bar')), findsNothing);
    expect(
      find.byKey(const Key('journey-mobility-preset-stepFree')),
      findsNothing,
    );
    expect(
      tester
          .widget<JourneySearchScreen>(find.byType(JourneySearchScreen))
          .mobilityType,
      'SENIOR',
    );
  });

  testWidgets('노선도에서 출발·도착을 정하면 길찾기 결과 화면으로 전환한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openJourneySearchScreen(tester);

    expect(find.byType(JourneySearchScreen), findsOneWidget);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    final backFinder = find.byKey(const Key('journeySearchBackButton'));
    expect(backFinder, findsOneWidget);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    final backButton = tester.widget<IconButton>(backFinder);
    expect(identical(backButton.onPressed, screen.onShellBackToHome), isTrue);

    await tester.tap(backFinder);
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byKey(const Key('networkMapRouteDraftOverlay')), findsNothing);
  });

  testWidgets('경로 상세의 역 링크·실시간 칩은 역 상세를, 시간표 칩은 역 시간표를 연다', (tester) async {
    final repository = FakeStationSearchRepository();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: repository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openJourneySearchScreen(tester);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );

    screen.onOpenStationTimetable!('station-sadang');
    await tester.pumpAndSettle();
    expect(find.byType(StationTimetableScreen), findsOneWidget);
    expect(
      tester
          .widget<StationTimetableScreen>(find.byType(StationTimetableScreen))
          .stationId,
      'station-sadang',
    );
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    expect(find.byType(StationTimetableScreen), findsNothing);
    expect(find.byType(JourneySearchScreen), findsOneWidget);

    screen.onOpenStation!('station-sadang');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
    expect(repository.requestedDetailStationIds, contains('station-sadang'));
  });

  for (final (name, repository) in <(String, FakeStationSearchRepository)>[
    ('역 조회가 실패하면', _FailingStationDetailRepository()),
    ('조회한 역이 요청한 역과 다르면', FakeStationSearchRepository()),
  ]) {
    testWidgets('경로 상세의 시간표 칩은 $name 안내를 보이고 시간표를 열지 않는다', (tester) async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: repository,
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();
      await _openJourneySearchScreen(tester);
      final screen = tester.widget<JourneySearchScreen>(
        find.byType(JourneySearchScreen),
      );

      screen.onOpenStationTimetable!('station-unknown');
      await tester.pumpAndSettle();

      expect(find.text('역 정보를 불러오지 못했어요.'), findsOneWidget);
      expect(find.byType(StationTimetableScreen), findsNothing);
      expect(find.byType(JourneySearchScreen), findsOneWidget);
    });
  }

  testWidgets('경로 상세의 시간표 칩은 역 조회가 예기치 않게 실패하면 오류를 보고하고 안내를 보인다', (
    tester,
  ) async {
    final reportedErrors = <FlutterErrorDetails>[];
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: _FailingStationDetailRepository(StateError('조회 실패')),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();
    await _openJourneySearchScreen(tester);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      screen.onOpenStationTimetable!('station-sadang');
      await tester.pumpAndSettle();
    });

    expect(reportedErrors.single.exception, isA<StateError>());
    expect(find.text('역 정보를 불러오지 못했어요.'), findsOneWidget);
    expect(find.byType(StationTimetableScreen), findsNothing);
  });

  testWidgets('결과 화면에서 뒤로가기로 홈에 오면 상단바가 빈 검색바로 복귀한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openJourneySearchScreen(tester);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    expect(
      find.descendant(of: find.byType(AppBar), matching: find.text('경로 찾기')),
      findsOneWidget,
    );

    // 결과 화면에서 시스템 뒤로가기로 홈으로 복귀하면, owner 요구사항: 출발·도착
    // draft가 완전히 초기화되어 상단바가 빈 검색바 상태로 돌아와야 한다(둘 다
    // 채워진 채 홈 지도에 머무는 상태가 있으면 안 된다).
    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapRouteDraftOverlay')), findsNothing);
  });
}
