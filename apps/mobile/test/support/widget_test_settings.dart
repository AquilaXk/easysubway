part of '../widget_test.dart';

void _registerSettingsWidgetTests() {
  testWidgets('노선도 좌측 메뉴에서 설정 화면으로 들어갈 수 있다', (tester) async {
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
    expect(
      find.byKey(const Key('networkMapMenuSettingsButton')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('networkMapMenuSettingsButton')));
    await tester.pumpAndSettle();

    expect(find.byType(AppSettingsScreen), findsOneWidget);
    expect(find.byKey(const Key('settingsBackButton')), findsOneWidget);
  });

  testWidgets('서비스 정보의 정보제공처는 실제 Home composition으로 출처 화면을 연다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);

    await _openSettingsScreen(tester);
    await tester.scrollUntilVisible(
      find.byKey(const Key('settingsServiceInfoButton')),
      120,
    );
    await tester.ensureVisible(
      find.byKey(const Key('settingsServiceInfoButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('settingsServiceInfoButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('dataSourceAttributionItem')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(
      find.byKey(const Key('dataSourceAttributionScreen')),
      findsOneWidget,
    );
  });

  testWidgets('설정 뒤로가기는 직전 탭(홈)으로 돌아간다', (tester) async {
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
    await tester.tap(find.byKey(const Key('networkMapMenuSettingsButton')));
    await tester.pumpAndSettle();
    expect(find.byType(AppSettingsScreen), findsOneWidget);

    await tester.tap(find.byKey(const Key('settingsBackButton')));
    await tester.pumpAndSettle();

    expect(find.byType(AppSettingsScreen), findsNothing);
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
  });

  testWidgets('도움말 뒤로가기는 설정으로 돌아간다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);

    await _openSupportAccessScreen(tester);
    expect(find.byKey(const Key('supportAccessScreen')), findsOneWidget);

    await tester.tap(find.byKey(const Key('supportAccessBackButton')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('supportAccessScreen')), findsNothing);
    expect(find.byType(AppSettingsScreen), findsOneWidget);
  });

  testWidgets('홈 이동 조건 pill은 모든 프리셋에 맞는 표시명을 보여준다', (tester) async {
    for (final preset in MobilityPreset.values) {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          key: ValueKey('home-preset-${preset.name}'),
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(preset: preset),
        ),
      );
      await tester.pumpAndSettle();

      await _openSettingsScreen(tester);

      expect(find.text(mobilityPresetDisplayName(preset)), findsWidgets);
    }
  });

  testWidgets('홈 핵심 행동은 좁은 화면과 시스템 글자 크기에서도 터치 기준을 지킨다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 3.2;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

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

    expect(EasySubwayTouchTarget.iconOnly, 48);
    expect(EasySubwayTouchTarget.general, 56);
    expect(EasySubwayTouchTarget.primary, 60);
    expect(find.text('바로가기'), findsNothing);
    expect(find.byKey(const Key('homeHelpActionButton')), findsNothing);
    expect(
      tester.getSize(find.byKey(const Key('networkMapMenuButton'))).height,
      greaterThanOrEqualTo(40),
    );
    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchButton'))).height,
      greaterThanOrEqualTo(38),
    );
    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('homeProfilePill')), findsNothing);
  });

  testWidgets('홈 최근 경로 역명은 말줄임으로 자르지 않는다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        recentRoutesFuture: Future.value([_favoriteRoute()]),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('homeRecentRouteCard')), findsNothing);
    expect(find.text('최근 경로'), findsNothing);
  });

  testWidgets('홈 대화면은 시스템 고대비와 200% 글자에서 핵심 CTA를 유지한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    tester.view.physicalSize = const Size(900, 800);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    tester.platformDispatcher.accessibilityFeaturesTestValue =
        const FakeAccessibilityFeatures(highContrast: true);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingStateWithPreferences(
            preferences: const OnboardingViewPreferences(
              largeTextEnabled: false,
              highContrastEnabled: false,
              simpleViewEnabled: false,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      final homeContext = tester.element(find.byType(HomeScreen));
      expect(MediaQuery.of(homeContext).highContrast, isTrue);
      expect(tester.takeException(), isNull);
      expect(find.byKey(const Key('homeLargeScreenLayout')), findsNothing);
      expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
      expect(find.byKey(const Key('heroStationSearchButton')), findsOneWidget);
      expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈 200% 글자 screenshot smoke는 핵심 CTA 렌더 이미지를 만든다', (tester) async {
    final screenshotKey = GlobalKey();
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

    await tester.pumpWidget(
      RepaintBoundary(
        key: screenshotKey,
        child: buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingStateWithPreferences(
            preferences: const OnboardingViewPreferences(
              largeTextEnabled: false,
              highContrastEnabled: true,
              simpleViewEnabled: false,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('heroStationSearchButton')), findsOneWidget);

    final boundary =
        screenshotKey.currentContext!.findRenderObject()
            as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: 1);
    addTearDown(image.dispose);
    expect(image.width, 390);
    expect(image.height, 844);
  });

  testWidgets('홈 즐겨찾기는 저장한 경로를 인라인 카드로 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(
            favorites: [_favoriteRoute()],
          ),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();

      await _openSavedItemsScreen(tester);

      // 카테고리 진입 없이 경로가 인라인 카드로 바로 보인다(#1569).
      expect(find.text('경로'), findsOneWidget);
      expect(find.text('상록수역 → 사당역'), findsOneWidget);
      expect(find.text('저장한 경로가 없습니다'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈은 저장 경로 재조회 실패를 즐겨찾기 카드로 표시하지 않는다', (tester) async {
    final favoriteRouteRepository = FakeFavoriteRouteRepository()
      ..error = const FavoriteRouteException('즐겨찾기 경로를 불러오지 못했어요.');

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteRouteRepository: favoriteRouteRepository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openJourneySearchScreen(tester);
    expect(find.byType(JourneySearchScreen), findsOneWidget);

    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();

    expect(find.text('즐겨찾기한 경로를 불러오지 못했어요'), findsNothing);
    expect(find.widgetWithText(OutlinedButton, '즐겨찾기 경로 보기'), findsNothing);
  });

  testWidgets('설정 화면은 교통약자 사용 맥락별 섹션과 기존 설정 진입점을 제공한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingStateWithPreferences(
            preferences: const OnboardingViewPreferences(
              largeTextEnabled: false,
              highContrastEnabled: true,
              simpleViewEnabled: false,
            ),
          ),
        ),
      );

      await _openSettingsScreen(tester);

      settingsActionSemantics(String label) {
        return tester.getSemantics(
          find.byWidgetPredicate(
            (widget) => widget is Semantics && widget.properties.label == label,
          ),
        );
      }

      expect(
        find.descendant(of: find.byType(AppBar), matching: find.text('설정')),
        findsOneWidget,
      );
      expect(find.text('더보기'), findsNothing);
      final settingsAppBar = tester.widget<AppBar>(
        find.byKey(const Key('settingsAppBar')),
      );
      expect(settingsAppBar.toolbarHeight, 60);
      expect(settingsAppBar.backgroundColor, Colors.white);
      expect(
        settingsAppBar.foregroundColor,
        EasySubwayAccessibleColors.highContrastText,
      );
      expect(settingsAppBar.centerTitle, isFalse);
      expect(find.byKey(const Key('settingsHeaderDivider')), findsOneWidget);
      final readingHeader = tester.widget<ColoredBox>(
        find.byKey(const Key('settingsSectionHeader-화면 및 접근성')),
      );
      expect(readingHeader.color, EasySubwayAccessibleColors.scaffoldSurface);
      final settingsSectionDividers = tester.widgetList<Divider>(
        find.descendant(
          of: find.byKey(const Key('settingsScreen')),
          matching: find.byType(Divider),
        ),
      );
      final contentDividers = settingsSectionDividers
          .where((divider) => divider.color == EasySubwayAccessibleColors.line)
          .toList();
      expect(contentDividers, hasLength(4));
      expect(
        contentDividers,
        everyElement(predicate<Divider>((divider) => divider.key == null)),
      );
      expect(find.byIcon(Icons.directions_walk), findsNothing);
      expect(find.byIcon(Icons.visibility_outlined), findsNothing);
      expect(find.byIcon(Icons.contrast), findsNothing);
      expect(find.byIcon(Icons.receipt_long_outlined), findsNothing);
      expect(find.byIcon(Icons.info_outline), findsNothing);
      expect(find.byIcon(Icons.help_outline), findsNothing);
      expect(find.text('화면·접근성 설정'), findsNothing);
      expect(find.text('이동 조건'), findsOneWidget);
      expect(find.text('화면 및 접근성'), findsOneWidget);
      expect(find.text('길찾기 설정'), findsOneWidget);
      expect(
        find.byKey(const Key('settingsSectionHeader-길찾기 설정')),
        findsOneWidget,
      );
      expect(find.text('경로 찾기'), findsNothing);
      // '저장된 안내'(인터넷 없이 이용·데이터 출처) 섹션은 제거됐다(#1570).
      expect(find.text('저장된 안내'), findsNothing);
      expect(find.text('천천히'), findsWidgets);
      expect(find.text('큰 글자'), findsNothing);
      expect(find.text('고대비'), findsOneWidget);
      expect(find.text('간편 보기'), findsOneWidget);
      expect(
        EasySubwayAccessibleColors.brandSignature,
        const Color(0xFF5C6BC0),
      );
      expect(
        EasySubwayAccessibleColors.brandSignatureMedium,
        const Color(0xFF7480D2),
      );
      expect(
        EasySubwayAccessibleColors.brandSignatureSoft,
        const Color(0xFFE2E5FD),
      );
      expect(
        EasySubwayAccessibleColors.brandSignatureSurface,
        const Color(0xFFB4BCFB),
      );
      final activeSettingsSwitch = tester
          .widgetList<Switch>(
            find.descendant(
              of: find.byKey(const Key('settingsScreen')),
              matching: find.byType(Switch),
            ),
          )
          .singleWhere((widget) => widget.value);
      expect(
        activeSettingsSwitch.activeTrackColor,
        EasySubwayAccessibleColors.brandSignature,
      );
      expect(find.textContaining('데이터팩'), findsNothing);
      expect(find.textContaining('실기기 QA'), findsNothing);
      expect(find.byKey(const Key('mobilityProfileButton')), findsOneWidget);
      expect(
        settingsActionSemantics(
          '천천히',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      expect(
        settingsActionSemantics(
          '간편 보기, 꺼짐, 두 번 탭해 켜기',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      expect(
        settingsActionSemantics(
          '고대비, 켜짐, 두 번 탭해 끄기',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      await tester.tap(find.byKey(const Key('mobilityProfileButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('mobilityPresetRow-stepFree')));
      await tester.pumpAndSettle();

      expect(find.text('휠체어 이용'), findsWidgets);

      await tester.scrollUntilVisible(
        find.byKey(const Key('notificationSettingsButton')),
        160,
      );
      await tester.pumpAndSettle();

      expect(find.text('알림'), findsOneWidget);
      expect(find.text('내 활동'), findsOneWidget);
      expect(find.text('서비스 정보 및 도움말'), findsOneWidget);
      expect(
        find.byKey(const Key('settingsSection-help-privacy')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('notificationSettingsButton')),
        findsOneWidget,
      );
      // 오프라인·데이터 출처 진입점은 더보기에서 제거됐다(#1570).
      expect(find.byKey(const Key('offlineDataSettingsButton')), findsNothing);
      expect(
        find.byKey(const Key('dataSourceAttributionSettingsButton')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('settingsServiceInfoButton')),
        findsOneWidget,
      );
      expect(
        find.byKey(const Key('settingsSupportPrivacyButton')),
        findsOneWidget,
      );
      expect(
        settingsActionSemantics(
          '서비스 정보',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      expect(
        settingsActionSemantics(
          '알림 설정',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      // 자명한 행은 부가설명 없이 제목만 시맨틱에 담는다(#1570·#1572).
      expect(
        settingsActionSemantics(
          '도움말',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      expect(
        settingsActionSemantics(
          '문의하기',
        ).getSemanticsData().hasAction(SemanticsAction.tap),
        isTrue,
      );
      expect(find.byKey(const Key('settingsInquiryButton')), findsOneWidget);
      expect(find.byKey(const Key('settingsBackButton')), findsOneWidget);
      expectNoForbiddenUserCopy(tester);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));

      await tester.scrollUntilVisible(
        find.byKey(const Key('settingsServiceInfoButton')),
        120,
      );
      await tester.tap(find.byKey(const Key('settingsServiceInfoButton')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('serviceInfoScreen')), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  // #444 리뷰 F1: CI canary 같은 내부 운영용 원천은 사용자 데이터 출처 목록에서
  // 빼고, 렌더된 카드 제목·행 전체에 내부 용어가 없음을 고정한다(#443 금지어 일부).
  testWidgets('데이터 출처 카드 제목과 행에는 내부 운영용 원천과 내부 용어가 없다', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(800, 200000);
    addTearDown(tester.view.reset);
    final manifest =
        jsonDecode(
              File(
                'assets/datapacks/metro_map_pack/manifest.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    final inventory =
        jsonDecode(
              File('assets/datapacks/source-inventory.json').readAsStringSync(),
            )
            as Map<String, Object?>;
    final sources = (inventory['sources']! as List)
        .cast<Map<String, Object?>>();
    // 실제 자산에 CI canary 원천이 있어야 이 테스트가 의미가 있다.
    final canary = sources.singleWhere(
      (source) => source['id'] == 'seoul-metro-official-od-fare-canary',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: DataSourceAttributionScreen(
          initialManifest: manifest,
          initialInventory: inventory,
        ),
      ),
    );
    await tester.pumpAndSettle();

    final rendered = <String>[
      for (final text in tester.widgetList<Text>(find.byType(Text))) ?text.data,
      for (final semantics in tester.widgetList<Semantics>(
        find.byType(Semantics),
      ))
        ?semantics.properties.label,
    ];
    expect(rendered, contains('서울교통공사 실시간운임정보'));
    expect(rendered, isNot(contains(canary['displayName'])));
    expect(rendered, isNot(contains(canary['userDisplayName'])));
    const forbidden = <String>[
      'canary',
      '검증',
      'pilot',
      '파일럿',
      '계단회피',
      '무단차',
      '미확정',
      'STEP_FREE',
      'UNDETERMINED',
    ];
    for (final value in rendered) {
      for (final word in forbidden) {
        expect(value, isNot(contains(word)), reason: '"$word" in "$value"');
      }
    }
  });

  // #441·#443 QA: 값이 없는 항목은 내부 판정 용어(미확정)나 "정보 없음" 대신
  // 항목째 숨긴다.
  testWidgets('데이터 출처 화면은 값이 없는 항목을 숨긴다', (tester) async {
    final manifest =
        jsonDecode(
              File(
                'assets/datapacks/metro_map_pack/manifest.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    final maps = (manifest['maps'] as List).cast<Map<String, Object?>>();
    final license = Map<String, Object?>.of(
      maps.first['license']! as Map<String, Object?>,
    )..remove('date');
    manifest['maps'] = [
      {...maps.first, 'license': license},
    ];

    await tester.pumpWidget(
      MaterialApp(
        home: DataSourceAttributionScreen(
          initialManifest: manifest,
          initialInventory: const {'sources': <Object?>[]},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('수도권 노선도'), findsOneWidget);
    expect(find.text('기준일'), findsNothing);
    expect(find.text('정보 없음'), findsNothing);
    expect(find.text('미기록'), findsNothing);
    expect(find.textContaining('미확정'), findsNothing);
  });

  testWidgets('데이터 출처 화면은 자료 카드의 이용 조건과 출처 표기를 보여 준다', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(800, 4000);
    addTearDown(tester.view.reset);
    final manifest =
        jsonDecode(
              File(
                'assets/datapacks/metro_map_pack/manifest.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    final inventory =
        jsonDecode(
              File('assets/datapacks/source-inventory.json').readAsStringSync(),
            )
            as Map<String, Object?>;
    final source = (inventory['sources']! as List)
        .cast<Map<String, Object?>>()
        .firstWhere(
          (source) => source['id'] == 'busan-transportation-route-topology',
        );
    final license = source['license']! as Map<String, Object?>;

    await tester.pumpWidget(
      MaterialApp(
        home: DataSourceAttributionScreen(
          initialManifest: manifest,
          initialInventory: {
            'sources': [source],
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('출처 표기'), 160);
    expect(find.text('이용 조건'), findsOneWidget);
    expect(find.text('${license['name']}'), findsOneWidget);
    expect(find.text('출처 표기'), findsOneWidget);
    expect(find.text('${license['attribution']}'), findsOneWidget);
  });

  testWidgets('노선도 카드는 출처 표기가 필요한 자료일 때 출처 표기를 보여 준다', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(800, 4000);
    addTearDown(tester.view.reset);
    final manifest =
        jsonDecode(
              File(
                'assets/datapacks/metro_map_pack/manifest.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    final maps = (manifest['maps'] as List).cast<Map<String, Object?>>();
    Future<void> pumpWith(bool required) async {
      final license =
          Map<String, Object?>.of(
              maps.first['license']! as Map<String, Object?>,
            )
            ..['attributionRequired'] = required
            ..['authors'] = ['홍길동']
            ..['name'] = '테스트 이용허락';
      await tester.pumpWidget(
        MaterialApp(
          home: DataSourceAttributionScreen(
            key: ValueKey(required),
            initialManifest: {
              ...manifest,
              'maps': [
                {...maps.first, 'license': license},
              ],
            },
            initialInventory: const {'sources': <Object?>[]},
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    await pumpWith(true);
    expect(find.text('출처 표기'), findsOneWidget);
    expect(find.text('홍길동, 테스트 이용허락'), findsOneWidget);

    await pumpWith(false);
    expect(find.text('출처 표기'), findsNothing);
  });

  testWidgets('데이터 출처 화면은 displayName 대신 userDisplayName을 카드 제목으로 직접 표시한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: DataSourceAttributionScreen(
          initialManifest: <String, Object?>{'maps': <Object?>[]},
          initialInventory: <String, Object?>{
            'sources': <Object?>[
              <String, Object?>{
                'sourceId': 'TEST-SOURCE',
                'displayName': '국토교통부_도시철도 전체노선 대구 1호선 membership admission',
                'userDisplayName': '국토교통부 도시철도 전체노선 대구 1호선',
                'provider': '국토교통부',
                'license': <String, Object?>{'type': '공공누리 1유형'},
                'status': 'collected_and_built',
                'requiredAttribution': '국토교통부 제공 공공데이터',
              },
            ],
          },
        ),
      ),
    );
    await tester.pump();

    expect(find.text('국토교통부 도시철도 전체노선 대구 1호선'), findsOneWidget);
    expect(find.text('국토교통부_도시철도 전체노선 대구 1호선'), findsNothing);
    expect(find.textContaining('membership admission'), findsNothing);
  });

  testWidgets('데이터 및 지도 출처 화면은 manifest와 source inventory를 보여준다', (
    tester,
  ) async {
    final manifest =
        jsonDecode(
              File(
                'assets/datapacks/metro_map_pack/manifest.json',
              ).readAsStringSync(),
            )
            as Map<String, Object?>;
    final inventory =
        jsonDecode(
              File('assets/datapacks/source-inventory.json').readAsStringSync(),
            )
            as Map<String, Object?>;

    await tester.pumpWidget(
      MaterialApp(
        home: DataSourceAttributionScreen(
          initialManifest: manifest,
          initialInventory: inventory,
        ),
      ),
    );
    await tester.pump();

    expect(
      find.byKey(const Key('dataSourceAttributionScreen')),
      findsOneWidget,
    );
    expect(find.text('데이터 및 지도 출처'), findsOneWidget);
    expect(find.byType(Scrollable), findsOneWidget);
    expect(find.text('자료 안내'), findsOneWidget);
    expect(find.text('지도와 길·시설 안내는 공식·공개 자료 기준입니다.'), findsOneWidget);
    // 내부 거버넌스 언어(pilot·"~보장한다고 말하지 않아요")는 사용자 화면에
    // 노출하지 않는다(#1765).
    expect(find.textContaining('pilot'), findsNothing);
    expect(find.textContaining('보장한다고 말하지 않아요'), findsNothing);
    // #443: 내부 품질 기준(Level·근거 비율)은 사용자 화면에 두지 않는다.
    expect(find.textContaining('Level'), findsNothing);
    expect(find.text('품질 지표'), findsNothing);
    expect(find.textContaining('근거'), findsNothing);
    expect(find.textContaining('상록수'), findsNothing);
    expect(find.textContaining('asset'), findsNothing);

    final maps = (manifest['maps'] as List).cast<Map<String, Object?>>();
    final sources = (inventory['sources'] as List).cast<Map<String, Object?>>();

    expect(maps.map((map) => map['app_region']), contains('수도권'));
    expect(sources, isNotEmpty);

    // #1701: 서울교통공사 환승역거리 소요시간·빠른하차·환승 이동경로 3건 출처가 화면에 표기된다.
    // source-inventory.json에 이미 존재하는 항목이 필터 없이 렌더링됨을 고정한다.
    // 각 출처 카드는 제목과 '제공 기관' 행에 userDisplayName/requiredAttribution을 렌더링하므로 단일 매치를
    // 요구하는 scrollUntilVisible 대신 리스트를 직접 드래그해 lazy 항목을 노출시킨 뒤 확인한다.
    // 항목 탐색 전 매번 리스트를 최상단으로 리셋해 렌더 순서에 의존하지 않게 한다.
    final sourceScrollable = find.byType(Scrollable);
    final sourceScrollState = tester.state<ScrollableState>(sourceScrollable);
    for (final displayName in const [
      '환승 이동경로',
      '서울교통공사 빠른하차정보',
      '서울교통공사 환승역거리 소요시간',
    ]) {
      sourceScrollState.position.jumpTo(
        sourceScrollState.position.minScrollExtent,
      );
      await tester.pumpAndSettle();

      final finder = find.text(displayName);
      while (finder.evaluate().isEmpty) {
        final position = sourceScrollState.position;
        if (position.pixels >= position.maxScrollExtent) break;
        final previousOffset = position.pixels;
        await tester.drag(sourceScrollable, const Offset(0, -300));
        await tester.pumpAndSettle();
        if (position.pixels <= previousOffset) break;
      }
      expect(finder, findsOneWidget);
    }
    sourceScrollState.position.jumpTo(
      sourceScrollState.position.maxScrollExtent,
    );
    await tester.pumpAndSettle();
    expect(
      find.text('국토교통부_철도역 환승 이동경로 정보', skipOffstage: false),
      findsNothing,
    );
  });

  testWidgets('설정 화면 보기 옵션은 변경값을 저장하고 다시 실행해도 유지한다', (tester) async {
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    expect(find.byKey(const Key('largeTextSettingsButton')), findsNothing);
    expect(find.text('큰 글자'), findsNothing);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('simpleViewSettingsButton')));
    await tester.pumpAndSettle();

    expect(onboardingStore.saveCount, 2);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isTrue,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isFalse);
    expect(find.text('큰 글자'), findsNothing);
    expect(
      find.bySemanticsLabel(RegExp('고대비, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp('간편 보기, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );
    await tester.binding.handlePopRoute();
    await tester.pumpAndSettle();
    final homeContext = tester.element(find.byType(HomeScreen));
    expect(MediaQuery.textScalerOf(homeContext).scale(20), closeTo(20, 0.01));

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpAndSettle();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    expect(find.byKey(const Key('largeTextSettingsButton')), findsNothing);
    expect(find.text('큰 글자'), findsNothing);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    expect(
      find.bySemanticsLabel(RegExp('고대비, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp('간편 보기, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );
  });

  testWidgets('설정 화면 보기 옵션 저장 실패는 이전 값으로 되돌린다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveError: StateError('save failed'),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pumpAndSettle();

    expect(onboardingStore.saveCount, 1);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isFalse,
    );
    expect(
      find.bySemanticsLabel(RegExp('고대비, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );
    expect(find.text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('설정 화면 이동 조건 저장 실패는 이전 조건으로 되돌린다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences.defaults(),
      ),
      saveError: StateError('save failed'),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.tap(find.byKey(const Key('mobilityProfileButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('mobilityPresetRow-stepFree')));
    await tester.pumpAndSettle();

    expect(onboardingStore.saveCount, 1);
    // 저장 실패로 이전 프리셋(천천히)으로 되돌아간다 — 새 프리셋(휠체어 이용)은 저장되지 않는다.
    expect(find.text('이동 조건을 저장하지 못했어요. 이전 조건으로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('설정 화면 이동 조건 1-tap 세그먼트 버튼으로 보행 속도와 시설 제약을 직접 변경한다', (
    tester,
  ) async {
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.standard,
        preferences: OnboardingViewPreferences.defaults(),
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);

    // 기본: 보통 걸음, 일반 (계단 포함)
    expect(find.byKey(const Key('settingsHeroBlock-mobility')), findsOneWidget);
    expect(find.byKey(const Key('walkingSpeedSegment-slow')), findsOneWidget);
    expect(
      find.byKey(const Key('walkingSpeedSegment-standard')),
      findsOneWidget,
    );
    expect(find.byKey(const Key('walkingSpeedSegment-fast')), findsOneWidget);
    expect(find.byKey(const Key('facilitySegment-standard')), findsOneWidget);
    expect(find.byKey(const Key('facilitySegment-noStairs')), findsOneWidget);
    expect(find.byKey(const Key('facilitySegment-stepFree')), findsOneWidget);

    // 1. 느린 걸음 탭
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-slow')));
    await tester.pumpAndSettle();
    expect(find.text('천천히 조건으로 변경했습니다'), findsOneWidget);
    expect(onboardingStore.savedResult?.preset, MobilityPreset.slow);

    // 2. 빠른 걸음 탭 -> 요약 제목이 "빠른 걸음"으로 표시되고 standard 프리셋으로 저장됨
    await tester.tap(find.byKey(const Key('walkingSpeedSegment-fast')));
    await tester.pumpAndSettle();
    expect(find.text('보통 걸음 조건으로 변경했습니다'), findsOneWidget);
    expect(onboardingStore.savedResult?.preset, MobilityPreset.standard);
    expect(find.text('빠른 걸음'), findsWidgets);

    // 3. 계단 없이 탭
    await tester.tap(find.byKey(const Key('facilitySegment-noStairs')));
    await tester.pumpAndSettle();
    expect(find.text('계단 없이 조건으로 변경했습니다'), findsOneWidget);
    expect(onboardingStore.savedResult?.preset, MobilityPreset.noStairs);

    // 4. 휠체어·유모차 탭
    await tester.tap(find.byKey(const Key('facilitySegment-stepFree')));
    await tester.pumpAndSettle();
    expect(find.text('휠체어 이용 조건으로 변경했습니다'), findsOneWidget);
    expect(onboardingStore.savedResult?.preset, MobilityPreset.stepFree);
  });

  testWidgets('설정 화면 이동 조건 세그먼트 버튼 저장 실패는 이전 선택으로 되돌린다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.standard,
        preferences: OnboardingViewPreferences.defaults(),
      ),
      saveError: StateError('save failed'),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);

    await tester.tap(find.byKey(const Key('facilitySegment-stepFree')));
    await tester.pumpAndSettle();

    expect(find.text('이동 조건을 저장하지 못했어요. 이전 조건으로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('설정 화면 보기 옵션은 빠른 연속 변경에서도 마지막 값을 저장한다', (tester) async {
    final firstSave = Completer<void>();
    final latestSave = Completer<void>();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveCompleters: [firstSave, latestSave],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('simpleViewSettingsButton')));
    await tester.pump();

    expect(onboardingStore.saveCount, 1);
    expect(find.text('큰 글자'), findsNothing);
    expect(
      find.bySemanticsLabel(RegExp('고대비, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp('간편 보기, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );

    firstSave.complete();
    await tester.pump();
    expect(onboardingStore.saveCount, 2);
    latestSave.complete();
    await tester.pumpAndSettle();

    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isTrue,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isFalse);
  });

  testWidgets('설정 화면 보기 옵션 첫 저장 실패 뒤에도 마지막 값을 유지한다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('first save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final firstSave = Completer<void>();
    final latestSave = Completer<void>();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveCompleters: [firstSave, latestSave],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('simpleViewSettingsButton')));
    await tester.pump();

    firstSave.completeError(StateError('first save failed'));
    await tester.pump();
    expect(onboardingStore.saveCount, 2);
    latestSave.complete();
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isTrue,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isFalse);
    expect(find.text('큰 글자'), findsNothing);
    expect(
      find.bySemanticsLabel(RegExp('고대비, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp('간편 보기, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );
    expect(find.text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'), findsNothing);
  });

  testWidgets('설정 화면 보기 옵션 마지막 queued 저장 실패는 마지막 변경만 되돌린다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('latest save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final firstSave = Completer<void>();
    final latestSave = Completer<void>();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveCompleters: [firstSave, latestSave],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('simpleViewSettingsButton')));
    await tester.pump();

    firstSave.complete();
    await tester.pump();
    expect(onboardingStore.saveCount, 2);
    latestSave.completeError(StateError('latest save failed'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isTrue,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isTrue);
    expect(find.text('큰 글자'), findsNothing);
    expect(
      find.bySemanticsLabel(RegExp('고대비, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(
      find.bySemanticsLabel(RegExp('간편 보기, 켜짐, .*두 번 탭해 끄기')),
      findsOneWidget,
    );
    expect(find.text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('설정 화면 보기 옵션 연속 저장 실패는 마지막 저장값으로 되돌린다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      final exception = details.exceptionAsString();
      if (!exception.contains('first save failed') &&
          !exception.contains('latest save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final firstSave = Completer<void>();
    final latestSave = Completer<void>();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveCompleters: [firstSave, latestSave],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('simpleViewSettingsButton')));
    await tester.pump();

    firstSave.completeError(StateError('first save failed'));
    await tester.pump();
    expect(onboardingStore.saveCount, 2);
    latestSave.completeError(StateError('latest save failed'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isFalse,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isTrue);
    expect(find.text('큰 글자'), findsNothing);
    expect(
      find.bySemanticsLabel(RegExp('고대비, 꺼짐, .*두 번 탭해 켜기')),
      findsOneWidget,
    );
    expect(find.text('설정을 저장하지 못했어요. 이전 값으로 되돌렸어요.'), findsOneWidget);
  });

  testWidgets('설정 화면 보기 옵션 저장 중 이동 조건을 바꿔도 마지막 결과를 유지한다', (tester) async {
    final firstSave = Completer<void>();
    final latestSave = Completer<void>();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: const OnboardingResult(
        preset: MobilityPreset.slow,
        preferences: OnboardingViewPreferences(
          largeTextEnabled: false,
          highContrastEnabled: false,
          simpleViewEnabled: true,
        ),
      ),
      saveCompleters: [firstSave, latestSave],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);
    await tester.ensureVisible(
      find.byKey(const Key('simpleViewSettingsButton')),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('highContrastSettingsButton')));
    await tester.pump();
    expect(onboardingStore.saveCount, 1);

    await tester.scrollUntilVisible(
      find.byKey(const Key('mobilityProfileButton')),
      -160,
    );
    await tester.pump();
    await tester.tap(find.byKey(const Key('mobilityProfileButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('mobilityPresetRow-stepFree')));
    await tester.pumpAndSettle();

    expect(onboardingStore.saveCount, 1);

    firstSave.complete();
    await tester.pump();
    expect(onboardingStore.saveCount, 2);
    latestSave.complete();
    await tester.pumpAndSettle();

    expect(onboardingStore.savedResult?.preset, MobilityPreset.stepFree);
    expect(find.text('휠체어 이용'), findsWidgets);
    expect(onboardingStore.savedResult?.preferences.largeTextEnabled, isFalse);
    expect(
      onboardingStore.savedResult?.preferences.highContrastEnabled,
      isTrue,
    );
    expect(onboardingStore.savedResult?.preferences.simpleViewEnabled, isTrue);
  });

  testWidgets('설정 화면 보기 옵션은 시스템 글자 크기에서도 스위치를 조작할 수 있다', (tester) async {
    tester.view.physicalSize = const Size(320, 1200);
    tester.view.devicePixelRatio = 1;
    tester.platformDispatcher.textScaleFactorTestValue = 2;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      tester.platformDispatcher.clearTextScaleFactorTestValue();
    });

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        initialOnboardingState: _completedOnboardingStateWithPreferences(
          preferences: const OnboardingViewPreferences(
            largeTextEnabled: false,
            highContrastEnabled: true,
            simpleViewEnabled: false,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await _openSettingsScreen(tester);

    expect(find.byKey(const Key('largeTextSettingsButton')), findsNothing);
    expect(find.text('큰 글자'), findsNothing);
    expect(find.byKey(const Key('highContrastSettingsButton')), findsOneWidget);
    expect(find.byKey(const Key('simpleViewSettingsButton')), findsOneWidget);
    // 알림 미구현 고지 섹션은 제거됐다(#1570). 알림 저장소가 없으면 섹션 자체가 없다.
    expect(find.byKey(const Key('settingsSection-notification')), findsNothing);
    expect(find.text('알림은 아직 사용할 수 없어요'), findsNothing);
    expect(find.textContaining('실기기 QA'), findsNothing);
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
    await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
  });

  testWidgets('홈 이동 조건 요약은 현재 프리셋과 변경 결과를 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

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

    expect(find.byKey(const Key('homeTripControlPanel')), findsNothing);
    await _openSettingsScreen(tester);

    expect(find.text('천천히'), findsWidgets);

    await _openMobilityProfileFromSettings(tester);
    await tester.tap(find.byKey(const Key('mobilityPresetRow-standard')));
    await tester.pumpAndSettle();
    expect(find.text('보통 걸음'), findsWidgets);

    await _openMobilityProfileFromSettings(tester);
    await tester.tap(find.byKey(const Key('mobilityPresetRow-stepFree')));
    await tester.pumpAndSettle();
    expect(find.text('휠체어 이용'), findsWidgets);
    semanticsHandle.dispose();
  });

  testWidgets('홈 즐겨찾기는 하나의 진입점에서 탭 목록을 바로 보여준다', (tester) async {
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );
    final favoriteFacilityRepository = FakeFavoriteFacilityRepository(
      favorites: [_favoriteFacility()],
    );
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute()],
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: favoriteFacilityRepository,
        favoriteRouteRepository: favoriteRouteRepository,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('favoritesButton')), findsNothing);
    expect(find.byKey(const Key('favoriteRoutesButton')), findsNothing);
    expect(find.byKey(const Key('favoriteStationsButton')), findsNothing);
    expect(find.byKey(const Key('favoriteFacilitiesButton')), findsNothing);

    await _openSavedItemsScreen(tester);

    expect(find.byKey(const Key('favoriteHomeScreen')), findsOneWidget);
    // 카테고리 카드·개수 없이 저장 항목이 섹션별로 바로 나열된다(#1569).
    expect(find.byKey(const Key('favoriteHomeStationsButton')), findsNothing);
    expect(find.byKey(const Key('favoriteHomeFacilitiesButton')), findsNothing);
    expect(find.byKey(const Key('favoriteHomeRoutesButton')), findsNothing);
    expect(find.text('역'), findsOneWidget);
    expect(find.text('경로'), findsOneWidget);
    expect(find.text('시설'), findsOneWidget);
    expect(find.text('상록수역'), findsWidgets);
    expect(favoriteRepository.listCount, greaterThanOrEqualTo(1));
    expect(favoriteFacilityRepository.listCount, greaterThanOrEqualTo(1));
    expect(favoriteRouteRepository.listCount, greaterThanOrEqualTo(1));
    expect(find.byKey(const Key('favoriteRoutesButton')), findsNothing);
    expect(find.byKey(const Key('favoriteStationsButton')), findsNothing);
    expect(find.byKey(const Key('favoriteFacilitiesButton')), findsNothing);
  });

  testWidgets('즐겨찾기 홈 새로고침 실패는 오류 상태로 끝나고 예외를 흘리지 않는다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('favorite failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final favoriteRepository = FakeFavoriteStationRepository()
      ..error = StateError('favorite failed');

    await tester.pumpWidget(
      MaterialApp(
        home: FavoriteHomeScreen(
          favoriteRepository: favoriteRepository,
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          onOpenStationDetail: (_) async {},
          onOpenFacilityReport: (_) async {},
          onOpenFavoriteRoute: (_) async {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('favoriteHomeErrorState')), findsOneWidget);
    await tester.drag(find.byType(ListView), const Offset(0, 420));
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));

    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('favoriteHomeErrorState')), findsOneWidget);
    expect(favoriteRepository.listCount, greaterThanOrEqualTo(2));
  });

  testWidgets('즐겨찾기 하위 화면 복귀 새로고침 실패는 오류 상태로 끝난다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('favorite failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );

    final navigatorKey = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigatorKey,
        home: FavoriteHomeScreen(
          favoriteRepository: favoriteRepository,
          favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          onOpenStationDetail: (favorite) async {
            await showStationDetailSheet<void>(
              context: navigatorKey.currentContext!,
              repository: FakeStationSearchRepository(),
              reportRepository: FakeFacilityReportRepository(),
              favoriteRepository: favoriteRepository,
              realtimeRepository: const UnavailableRealtimeRepository(),
              stationId: favorite.stationId,
              initiallyFavorite: true,
            );
          },
          onOpenFacilityReport: (_) async {},
          onOpenFavoriteRoute: (_) async {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    // 역 행 → 상세 화면(하위)로 진입 후 복귀 시 새로고침이 실패하면 오류 상태(#1569).
    await tester.tap(
      find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
    );
    await tester.pumpAndSettle();
    favoriteRepository.error = StateError('favorite failed');
    await tester.tap(find.byKey(const Key('stationDetailCloseButton')));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('favoriteHomeErrorState')), findsOneWidget);
    expect(favoriteRepository.listCount, greaterThanOrEqualTo(2));
  });

  testWidgets('홈은 도움말에서 삭제 요청과 문의 경로를 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          supportAccessInfo: const SupportAccessInfo(
            privacyPolicyUrl: 'https://easysubway.example/privacy',
            supportEmail: 'support@easysubway.example',
            dataDeletionEmail: 'privacy@easysubway.example',
            securityEmail: 'security@easysubway.example',
          ),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openSupportAccessScreen(tester);

      expect(find.text('도움말'), findsOneWidget);
      expect(find.text('도움말 및 문의'), findsNothing);
      expect(find.text('도움말·문의'), findsNothing);
      expect(find.byKey(const Key('supportAccessBackButton')), findsOneWidget);
      expect(
        find.byKey(const Key('supportAccessHeaderDivider')),
        findsOneWidget,
      );
      expect(find.text('개인정보처리방침'), findsNothing);
      expect(find.byKey(const Key('supportAccessItem')), findsNothing);
      expect(find.byKey(const Key('securityContactAccessItem')), findsNothing);

      await tester.scrollUntilVisible(
        find.byKey(const Key('dataDeletionAccessItem')),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.pumpAndSettle();
      expect(find.text('내 정보 삭제 요청'), findsOneWidget);

      final deletionButtonSize = tester.getSize(
        find.byKey(const Key('dataDeletionAccessItem')),
      );

      expect(deletionButtonSize.height, greaterThanOrEqualTo(60));
      final deletionSemantics = tester
          .getSemantics(find.byKey(const Key('dataDeletionAccessItem')))
          .getSemanticsData();
      expect(
        deletionSemantics.label,
        '내 정보 삭제 요청, 이메일 보내기, privacy@easysubway.example',
      );
      expect(deletionSemantics.hasAction(SemanticsAction.tap), isTrue);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('도움말은 개인정보 처리방침 진입점을 서비스 정보로 분리한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          supportAccessInfo: const SupportAccessInfo(
            privacyPolicyUrl: 'https://easysubway.example/privacy',
            supportEmail: 'support@easysubway.example',
            dataDeletionEmail: 'privacy@easysubway.example',
          ),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openSupportAccessScreen(tester);

      expect(find.byKey(const Key('privacyDataUseSummary')), findsNothing);
      expect(find.text('개인정보 사용 안내'), findsNothing);
      expect(find.text('현재 위치는 가까운 역 찾기와 시설 제보 위치 확인에만 사용됩니다.'), findsNothing);
      expect(find.text('법으로 꼭 필요한 기록은 정해진 기간 동안만 보관합니다.'), findsNothing);
      expect(find.text('개인정보처리방침'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('도움말에는 이동 전 책임 고지를 두지 않는다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          supportAccessInfo: const SupportAccessInfo(
            privacyPolicyUrl: 'https://easysubway.example/privacy',
            supportEmail: 'support@easysubway.example',
            dataDeletionEmail: 'privacy@easysubway.example',
          ),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openSupportAccessScreen(tester);

      // #443 QA: 책임 고지는 도움말 본문에 두지 않는다(이용약관 쪽에서만 안내).
      expect(find.text('이동 전 살펴보기'), findsNothing);
      expect(find.byKey(const Key('safetyDataNotice')), findsNothing);
      expect(find.textContaining('보장하지 않'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('문의하기는 일반·보안 유형을 선택해 메일로 보낸다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final launcher = RecordingSupportAccessLauncher();
    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          supportAccessLauncher: launcher,
          supportAccessInfo: const SupportAccessInfo(
            privacyPolicyUrl: 'https://easysubway.example/privacy',
            supportEmail: 'support@easysubway.example',
            dataDeletionEmail: 'privacy@easysubway.example',
            securityEmail: 'security@easysubway.example',
          ),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openInquiryScreen(tester);

      expect(find.byType(InquiryScreen), findsOneWidget);
      expect(find.byKey(const Key('inquiryBackButton')), findsOneWidget);
      expect(find.text('일반 문의'), findsOneWidget);
      expect(find.text('보안 문의'), findsOneWidget);
      expect(find.textContaining('취약점'), findsNothing);
      expect(find.textContaining('계정 접근'), findsNothing);

      await tester.enterText(
        find.byKey(const Key('inquiryBodyField')),
        '경로 안내가 잘 안 보여요.',
      );
      await tester.enterText(
        find.byKey(const Key('inquirySubjectField')),
        '앱 사용 문의',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('inquirySendButton')));
      await tester.pumpAndSettle();

      expect(launcher.openedUris, hasLength(1));
      expect(launcher.openedUris.single.scheme, 'mailto');
      expect(launcher.openedUris.single.path, 'support@easysubway.example');
      expect(
        launcher.openedUris.single.query,
        contains(Uri.encodeQueryComponent('앱 사용 문의')),
      );

      launcher.openedUris.clear();
      await tester.tap(find.byKey(const Key('inquiryKindSecurity')));
      await tester.pumpAndSettle();
      expect(find.text('보안 문의 안내'), findsOneWidget);
      expect(find.text('앱 보안이나 개인정보가 걱정되면 문의로 알려주세요.'), findsOneWidget);
      expect(
        find.text('위치, 제보 사진, 알림, 개인정보 관련 걱정도 함께 보내 주세요.'),
        findsOneWidget,
      );
      expect(find.byKey(const Key('securityContactNotice')), findsOneWidget);

      await tester.enterText(
        find.byKey(const Key('inquiryBodyField')),
        '위치 사용이 걱정됩니다.',
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('inquirySendButton')));
      await tester.pumpAndSettle();

      expect(launcher.openedUris.single.scheme, 'mailto');
      expect(launcher.openedUris.single.path, 'security@easysubway.example');
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('설정에서 문의하기 화면으로 들어간다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        supportAccessInfo: const SupportAccessInfo(
          privacyPolicyUrl: 'https://easysubway.example/privacy',
          supportEmail: 'support@easysubway.example',
          dataDeletionEmail: 'privacy@easysubway.example',
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openInquiryScreen(tester);
    expect(find.byType(InquiryScreen), findsOneWidget);
    expect(find.text('메일로 보내기'), findsOneWidget);
  });

  testWidgets('도움말은 앱 안에서 데이터 삭제를 재확인하고 로컬 상태를 정리한다', (tester) async {
    final deletionRepository = FakeUserDataDeletionRepository();
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: _completedOnboardingState().result,
    );
    final draftTargetStore = MemoryFacilityReportDraftTargetStore(
      const FacilityReportTarget(
        stationId: 'station-1',
        stationName: '상록수',
        facilityId: 'facility-1',
        facilityName: '1번 엘리베이터',
        facilityType: 'ELEVATOR',
        facilityTypeLabel: '엘리베이터',
        facilityStatus: 'NORMAL',
        facilityStatusLabel: '정상',
      ),
    );
    final legacyCredentialStorage = FakeSecureKeyValueStorage()
      ..values[SecureLegacyCredentialCleaner.legacyAuthCredentialsKey] =
          'legacy-token-payload';

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        userDataDeletionRepository: deletionRepository,
        legacyCredentialCleaner: SecureLegacyCredentialCleaner(
          storage: legacyCredentialStorage,
        ),
        onboardingStore: onboardingStore,
        facilityReportDraftTargetStore: draftTargetStore,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openSupportAccessScreen(tester);
    await tester.scrollUntilVisible(
      find.byKey(const Key('dataDeletionAccessItem')),
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.tap(find.byKey(const Key('dataDeletionAccessItem')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('dataDeletionStartButton')), findsOneWidget);
    expect(find.text('이 기기의 앱 정보 삭제'), findsWidgets);
    expect(find.textContaining('즐겨찾기, 최근 검색, 이동 조건, 화면 설정'), findsOneWidget);
    expect(find.text('이미 보낸 시설 제보와 사진은 그대로 남아요.'), findsOneWidget);
    expect(find.text('삭제 후에는 되돌릴 수 없어요.'), findsOneWidget);
    expect(find.textContaining('로그인 정보'), findsNothing);
    expect(find.textContaining('익명화'), findsNothing);

    await tester.tap(find.byKey(const Key('dataDeletionStartButton')));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsOneWidget);
    expect(find.text('정말 삭제할까요?'), findsOneWidget);
    expect(find.textContaining('인증 정보'), findsNothing);
    expect(find.text('이 기기의 즐겨찾기·최근 검색·설정이 지워지고 되돌릴 수 없어요.'), findsOneWidget);

    await tester.tap(find.widgetWithText(OutlinedButton, '취소'));
    await tester.pumpAndSettle();
    expect(find.byType(AlertDialog), findsNothing);
    expect(deletionRepository.deleteCount, 0);

    await tester.tap(find.byKey(const Key('dataDeletionStartButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('dataDeletionConfirmButton')));
    await tester.pumpAndSettle();

    expect(deletionRepository.deleteCount, 1);
    expect(find.text('삭제 완료'), findsOneWidget);
    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);
    expect(find.text('앱이 처음 사용하는 상태로 돌아갑니다.'), findsOneWidget);
    expect(find.text('노선도와 역 정보는 계속 제공합니다'), findsOneWidget);
    // 내부 처리 카테고리 카운트·시스템 독백은 결과 화면에서 사라진다(#1580).
    expect(find.textContaining('개 삭제'), findsNothing);
    expect(find.textContaining('건 삭제'), findsNothing);
    expect(find.textContaining('누구의 정보인지 알 수 없게'), findsNothing);
    expect(
      find.byKey(const Key('dataDeletionResultRow-favoriteStations')),
      findsNothing,
    );
    expect(find.textContaining('연결 정보'), findsNothing);
    expect(find.textContaining('익명화'), findsNothing);
    expect(find.textContaining('local-user'), findsNothing);
    expectNoForbiddenUserCopy(tester);

    await tester.tap(find.byKey(const Key('dataDeletionResultStartButton')));
    await tester.pumpAndSettle();

    expect(
      legacyCredentialStorage.deletedKeys,
      contains(SecureLegacyCredentialCleaner.legacyAuthCredentialsKey),
    );
    expect(
      legacyCredentialStorage.values,
      isNot(contains(SecureLegacyCredentialCleaner.legacyAuthCredentialsKey)),
    );
    expect(onboardingStore.savedResult, isNull);
    expect(draftTargetStore.target, isNull);
    expect(find.byKey(const Key('startScreenStartButton')), findsOneWidget);
  });

  testWidgets('데이터 삭제 후 하차 알림·홈 위젯 정리를 실행하고 정리 예외가 나도 완료 화면으로 전환한다', (
    tester,
  ) async {
    Future<void> runDeletion({
      required Future<void> Function() clearHomeWidgetData,
      required _RecordingGetOffAlarmNotifier alarmNotifier,
      OnboardingResultStore? onboardingStore,
      FacilityReportDraftTargetStore? facilityReportDraftTargetStore,
    }) async {
      final stationRepository = FakeStationSearchRepository();
      final baseDependencies = AppDependencies.resolve(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        userDataDeletionRepository: FakeUserDataDeletionRepository(),
        networkMapRepository: stationRepository,
        enablePushNotifications: false,
      );
      final alarmController = GetOffAlarmController(
        notifier: alarmNotifier,
        permissionGate: _StubExactAlarmPermissionGate(),
        notificationPermissionProvider: FakeNotificationPermissionProvider(
          nextStatus: NotificationPermissionStatus.granted,
        ),
        repository: _MemoryGetOffAlarmStateRepository(),
      );
      addTearDown(alarmController.dispose);
      final dependencies = AppDependencies(
        repository: baseDependencies.repository,
        reportRepository: baseDependencies.reportRepository,
        favoriteRepository: baseDependencies.favoriteRepository,
        favoriteFacilityRepository: baseDependencies.favoriteFacilityRepository,
        favoriteRouteRepository: baseDependencies.favoriteRouteRepository,
        searchHistoryRepository: baseDependencies.searchHistoryRepository,
        networkMapRepository: baseDependencies.networkMapRepository,
        networkMapViewportRepository:
            baseDependencies.networkMapViewportRepository,
        realtimeRepository: baseDependencies.realtimeRepository,
        notificationRepository: baseDependencies.notificationRepository,
        notificationPermissionProvider:
            baseDependencies.notificationPermissionProvider,
        locationProvider: baseDependencies.locationProvider,
        trainSearchRepository: baseDependencies.trainSearchRepository,
        userDataDeletionRepository: baseDependencies.userDataDeletionRepository,
        getOffAlarmController: alarmController,
        noticeRepository: baseDependencies.noticeRepository,
        adRepository: baseDependencies.adRepository,
        journeyRepositoryFactory: baseDependencies.journeyRepositoryFactory,
        journeyAttestor: baseDependencies.journeyAttestor,
        journeySessionProvider: baseDependencies.journeySessionProvider,
        stationTimetableRepository: baseDependencies.stationTimetableRepository,
        transferGuideRepository: baseDependencies.transferGuideRepository,
      );

      await tester.pumpWidget(
        KeyedSubtree(
          key: UniqueKey(),
          child: buildEasySubwayTestApp(
            dependencies: dependencies,
            onboardingStore: onboardingStore,
            facilityReportDraftTargetStore: facilityReportDraftTargetStore,
            clearHomeWidgetData: clearHomeWidgetData,
            initialOnboardingState: _completedOnboardingState(),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await _openSupportAccessScreen(tester);
      await tester.scrollUntilVisible(
        find.byKey(const Key('dataDeletionAccessItem')),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.tap(find.byKey(const Key('dataDeletionAccessItem')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('dataDeletionStartButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('dataDeletionConfirmButton')));
      await tester.pumpAndSettle();
    }

    final alarmNotifier = _RecordingGetOffAlarmNotifier();
    var widgetClearCalls = 0;
    await runDeletion(
      alarmNotifier: alarmNotifier,
      clearHomeWidgetData: () async {
        widgetClearCalls += 1;
      },
    );
    expect(alarmNotifier.cancelCalls, greaterThanOrEqualTo(1));
    expect(widgetClearCalls, 1);
    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);

    final onboardingErrorNotifier = _RecordingGetOffAlarmNotifier();
    var onboardingErrorWidgetClears = 0;
    await runDeletion(
      alarmNotifier: onboardingErrorNotifier,
      onboardingStore: MemoryOnboardingResultStore(
        initialResult: _completedOnboardingState().result,
        clearError: StateError('onboarding clear failure'),
      ),
      clearHomeWidgetData: () async {
        onboardingErrorWidgetClears += 1;
      },
    );
    expect(tester.takeException(), isA<StateError>());
    expect(onboardingErrorNotifier.cancelCalls, greaterThanOrEqualTo(1));
    expect(onboardingErrorWidgetClears, 1);
    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);

    final draftTargetErrorNotifier = _RecordingGetOffAlarmNotifier();
    var draftTargetErrorWidgetClears = 0;
    await runDeletion(
      alarmNotifier: draftTargetErrorNotifier,
      facilityReportDraftTargetStore: MemoryFacilityReportDraftTargetStore()
        ..throwOnClear = true,
      clearHomeWidgetData: () async {
        draftTargetErrorWidgetClears += 1;
      },
    );
    expect(tester.takeException(), isA<StateError>());
    expect(draftTargetErrorNotifier.cancelCalls, greaterThanOrEqualTo(1));
    expect(draftTargetErrorWidgetClears, 1);
    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);

    final failingAlarmNotifier = _RecordingGetOffAlarmNotifier();
    await runDeletion(
      alarmNotifier: failingAlarmNotifier,
      clearHomeWidgetData: () =>
          Future<void>.error(StateError('cleanup failure')),
    );
    expect(tester.takeException(), isA<StateError>());
    expect(failingAlarmNotifier.cancelCalls, greaterThanOrEqualTo(1));
    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);
  });

  testWidgets('데이터 삭제 결과 시작 버튼은 Android 시스템 내비게이션 바와 여백을 둔다', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetViewPadding);

    await tester.pumpWidget(
      MaterialApp(home: UserDataDeletionResultScreen(onRestart: () {})),
    );

    final screenBottom =
        tester.view.physicalSize.height / tester.view.devicePixelRatio;
    final buttonRect = tester.getRect(
      find.byKey(const Key('dataDeletionResultStartButton')),
    );

    expect(screenBottom - buttonRect.bottom, greaterThanOrEqualTo(66));
  });

  testWidgets('데이터 삭제 결과는 완료 안내와 다음 행동만 보여준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(home: UserDataDeletionResultScreen(onRestart: () {})),
    );

    expect(find.text('내 정보가 삭제됐어요'), findsOneWidget);
    expect(find.text('노선도와 역 정보는 계속 제공합니다'), findsOneWidget);
    expect(
      find.byKey(const Key('dataDeletionResultStartButton')),
      findsOneWidget,
    );
    // 내부 처리 카테고리·시스템 독백은 노출하지 않는다(#1580).
    expect(find.text('삭제 결과'), findsNothing);
    expect(find.text('알림 설정은 이미 비어 있어요'), findsNothing);
    expect(find.textContaining('누구의 정보인지 알 수 없게'), findsNothing);
    expectNoForbiddenUserCopy(tester);
  });

  testWidgets('도움말은 원격 삭제 저장소에서 서버 삭제 범위를 유지해 안내한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final deletionRepository = UserDataDeletionApiRepository(
      baseUri: Uri.parse('https://api.easysubway.example'),
      authProvider: const NoAuthorizationHeaderProvider(),
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          userDataDeletionRepository: deletionRepository,
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openSupportAccessScreen(tester);

      // 개인정보 요약 불릿은 제거됐다(처리방침 링크로 위임).
      expect(find.byKey(const Key('privacyDataUseSummary')), findsNothing);

      await tester.scrollUntilVisible(
        find.byKey(const Key('dataDeletionAccessItem')),
        120,
        scrollable: find.byType(Scrollable).last,
      );
      await tester.tap(find.byKey(const Key('dataDeletionAccessItem')));
      await tester.pumpAndSettle();

      expect(find.text('보낸 정보 삭제'), findsWidgets);
      expect(
        find.text('보낸 제보와 사진, 즐겨찾기, 이동 조건이 삭제되거나 익명 처리돼요.'),
        findsOneWidget,
      );
      expect(find.text('삭제 후에는 되돌릴 수 없어요.'), findsOneWidget);
      expect(find.textContaining('이미 보낸 시설 제보'), findsNothing);

      await tester.tap(find.byKey(const Key('dataDeletionStartButton')));
      await tester.pumpAndSettle();

      expect(find.byType(AlertDialog), findsOneWidget);
      expect(find.text('보낸 정보와 설정이 삭제·익명 처리되고 되돌릴 수 없어요.'), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('데이터 삭제 실패 시 로컬 상태를 유지하고 오류를 안내한다', (tester) async {
    final deletionRepository = FakeUserDataDeletionRepository(
      error: const UserDataDeletionException(
        '정보 삭제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.',
      ),
    );
    final onboardingStore = MemoryOnboardingResultStore(
      initialResult: _completedOnboardingState().result,
    );
    final draftTargetStore = MemoryFacilityReportDraftTargetStore(
      const FacilityReportTarget(
        stationId: 'station-1',
        stationName: '상록수',
        facilityId: 'facility-1',
        facilityName: '1번 엘리베이터',
        facilityType: 'ELEVATOR',
        facilityTypeLabel: '엘리베이터',
        facilityStatus: 'NORMAL',
        facilityStatusLabel: '정상',
      ),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        userDataDeletionRepository: deletionRepository,
        onboardingStore: onboardingStore,
        facilityReportDraftTargetStore: draftTargetStore,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openSupportAccessScreen(tester);
    await tester.scrollUntilVisible(
      find.byKey(const Key('dataDeletionAccessItem')),
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.tap(find.byKey(const Key('dataDeletionAccessItem')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('dataDeletionStartButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('dataDeletionConfirmButton')));
    await tester.pumpAndSettle();

    expect(deletionRepository.deleteCount, 1);
    expect(onboardingStore.savedResult, isNotNull);
    expect(draftTargetStore.target, isNotNull);
    expect(find.text('정보 삭제를 완료하지 못했어요. 잠시 후 다시 시도해 주세요.'), findsOneWidget);
  });

  testWidgets('도움말은 연결값이 비어 있으면 항목을 숨기고 준비 중 문구를 내보내지 않는다', (tester) async {
    final launcher = RecordingSupportAccessLauncher();

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        supportAccessLauncher: launcher,
        supportAccessInfo: const SupportAccessInfo(
          privacyPolicyUrl: '',
          supportEmail: '',
          dataDeletionEmail: '',
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openSupportAccessScreen(tester);

    // 연결값이 없으면 '준비 중' 문구 대신 항목 자체를 숨긴다.
    expect(find.text('아직 준비 중이에요'), findsNothing);
    expect(find.byKey(const Key('privacyPolicyAccessItem')), findsNothing);
    expect(find.byKey(const Key('dataDeletionAccessItem')), findsNothing);
    expect(find.byKey(const Key('supportAccessItem')), findsNothing);
    expect(find.byKey(const Key('securityContactAccessItem')), findsNothing);
    expect(launcher.openedUris, isEmpty);
  });

  testWidgets('문의하기는 메일 주소가 없어도 유형을 보여주고 보내기는 비활성화한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        supportAccessInfo: const SupportAccessInfo(
          privacyPolicyUrl: '',
          supportEmail: '',
          dataDeletionEmail: '',
          securityEmail: '',
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openInquiryScreen(tester);
    expect(find.text('일반 문의'), findsOneWidget);
    expect(find.text('보안 문의'), findsOneWidget);
    expect(find.text('제목'), findsOneWidget);
    expect(find.text('내용 *'), findsOneWidget);
    expect(
      find.byKey(const Key('inquiryEmailMissingNotice'), skipOffstage: false),
      findsOneWidget,
    );
    expect(
      find.text(
        '지금은 문의 메일을 보낼 주소를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
        skipOffstage: false,
      ),
      findsOneWidget,
    );
    expect(find.byKey(const Key('inquirySendButton')), findsOneWidget);
    final sendButton = tester.widget<FilledButton>(
      find.byKey(const Key('inquirySendButton')),
    );
    expect(sendButton.onPressed, isNull);
  });

  testWidgets('문의하기는 메일 앱 연결 실패를 짧게 안내한다', (tester) async {
    final launcher = RecordingSupportAccessLauncher(openResult: false);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        supportAccessLauncher: launcher,
        supportAccessInfo: const SupportAccessInfo(
          privacyPolicyUrl: 'https://easysubway.example/privacy',
          supportEmail: 'support@easysubway.example',
          dataDeletionEmail: 'privacy@easysubway.example',
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openInquiryScreen(tester);
    await tester.enterText(
      find.byKey(const Key('inquiryBodyField')),
      '연결 실패 안내를 확인합니다.',
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('inquirySendButton')));
    await tester.pump();

    expect(
      find.text('메일 앱을 열 수 없어요. 직접 보내 주세요: support@easysubway.example'),
      findsOneWidget,
    );
  });

  testWidgets('알림 설정 화면은 현재 설정을 불러오고 바꾼 값을 저장한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final notificationRepository = FakeNotificationSettingsRepository();

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: notificationRepository,
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openNotificationSettings(tester);

      expect(find.text('알림 설정'), findsOneWidget);
      expect(find.text('이용 및 시설 알림'), findsOneWidget);
      expect(find.text('공지 및 서비스 안내'), findsOneWidget);
      expect(find.text('역 시설 알림'), findsOneWidget);
      expect(find.text('경로 시설 알림'), findsOneWidget);
      expect(find.text('제보 진행 알림'), findsNothing);
      expect(find.text('정보 갱신 알림'), findsNothing);
      expect(find.text('최신 안내 알림'), findsOneWidget);
      expect(find.bySemanticsLabel('역 시설 알림 켜짐'), findsOneWidget);
      expect(find.bySemanticsLabel('경로 시설 알림 꺼짐'), findsOneWidget);

      await tester.tap(
        find.byKey(const Key('notificationSwitch-favoriteRouteFacilityAlerts')),
      );
      await tester.tap(
        find.byKey(const Key('notificationSwitch-dataQualityAlerts')),
      );
      await tester.pump(const Duration(milliseconds: 350));
      await tester.pumpAndSettle();

      expect(notificationRepository.savedSettings, hasLength(1));
      expect(
        notificationRepository.savedSettings.single.favoriteRouteFacilityAlerts,
        isTrue,
      );
      expect(
        notificationRepository.savedSettings.single.dataQualityAlerts,
        isTrue,
      );
      expect(
        notificationRepository.savedSettings.single.reportStatusAlerts,
        isTrue,
      );
      expect(find.textContaining('자동으로 저장'), findsNothing);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('알림 설정 화면은 기기 알림 권한을 사용자 확인 뒤 요청한다', (tester) async {
    final notificationPermissionProvider = FakeNotificationPermissionProvider(
      nextStatus: NotificationPermissionStatus.granted,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        notificationPermissionProvider: notificationPermissionProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openNotificationSettings(tester);

    await tester.tap(find.byKey(const Key('notificationPermissionButton')));
    await tester.pumpAndSettle();

    expect(find.text('알림 받기'), findsOneWidget);
    expect(
      find.text('즐겨찾는 역과 경로의 시설 변경, 제보 진행 상황, 최신 안내를 알립니다. 알림은 설정에서 변경합니다.'),
      findsOneWidget,
    );
    expect(notificationPermissionProvider.requestCount, 0);

    await tester.tap(find.text('켜기'));
    await tester.pumpAndSettle();

    expect(notificationPermissionProvider.requestCount, 1);
    expect(find.text('기기 알림이 켜졌습니다.'), findsNothing);
    expect(find.text('알림이 켜졌어요.'), findsOneWidget);
    expect(find.bySemanticsLabel('알림이 켜졌어요.'), findsOneWidget);
  });

  testWidgets('알림 설정 화면은 기기 알림 권한 거부를 짧게 안내한다', (tester) async {
    final notificationPermissionProvider = FakeNotificationPermissionProvider(
      nextStatus: NotificationPermissionStatus.denied,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        notificationPermissionProvider: notificationPermissionProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openNotificationSettings(tester);
    await tester.tap(find.byKey(const Key('notificationPermissionButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('켜기'));
    await tester.pumpAndSettle();

    expect(notificationPermissionProvider.requestCount, 1);
    expect(find.text('기기 알림 권한을 켜 주세요.'), findsNothing);
    expect(find.text('휴대전화 설정에서 알림을 허용해 주세요.'), findsOneWidget);
    expect(find.bySemanticsLabel('휴대전화 설정에서 알림을 허용해 주세요.'), findsOneWidget);
    expect(find.text('기기 알림 설정과 네트워크 상태를 확인한 뒤 다시 시도해 주세요.'), findsNothing);
  });

  testWidgets('알림 설정 화면은 기기 알림 실패 도움말을 안내한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final notificationPermissionProvider = FakeNotificationPermissionProvider(
      nextStatus: NotificationPermissionStatus.denied,
      error: const NotificationSettingsException('알림을 켜지 못했어요.'),
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          notificationPermissionProvider: notificationPermissionProvider,
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openNotificationSettings(tester);
      await tester.tap(find.byKey(const Key('notificationPermissionButton')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('켜기'));
      await tester.pumpAndSettle();

      expect(notificationPermissionProvider.requestCount, 1);
      expect(find.text('기기 알림 등록을 마치지 못했어요.'), findsNothing);
      expect(find.text('알림을 켜지 못했어요.'), findsOneWidget);
      expect(
        find.text('휴대전화 알림 설정과 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'),
        findsOneWidget,
      );
      expect(
        find.bySemanticsLabel('도움말, 휴대전화 알림 설정과 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'),
        findsOneWidget,
      );
      expect(
        tester.getSemantics(
          find.byKey(const Key('notificationRegistrationFailureNextAction')),
        ),
        isSemantics(
          label: '도움말, 휴대전화 알림 설정과 인터넷 연결을 확인한 뒤 다시 시도해 주세요.',
          isLiveRegion: true,
        ),
      );
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈 즐겨찾기는 즐겨찾기한 역을 큰 목록으로 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: favoriteRepository,
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openFavoriteList(
        tester,
        tabKey: const Key('favoriteStationsTabButton'),
      );

      // 카테고리 진입 없이 역이 인라인 행으로 바로 보인다(#1569).
      expect(find.text('즐겨찾기한 역'), findsNothing);
      expect(find.text('역'), findsOneWidget);
      expect(find.text('상록수역'), findsOneWidget);
      expect(find.text('수도권 4호선'), findsOneWidget);
      expect(find.text('일부 정보는 확인 중이에요'), findsNothing);
      // 목록 행의 상세·출발/도착 액션은 상세 화면(즐겨찾기 토글 포함)으로 옮겨졌다.
      expect(find.widgetWithText(OutlinedButton, '출발지로 설정'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '역 상세 보기'), findsNothing);
      expect(
        find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
        findsOneWidget,
      );
      expect(find.bySemanticsLabel('즐겨찾기 역, 상록수역, 수도권 4호선'), findsOneWidget);
      expect(find.text('출처 공식 파일'), findsNothing);

      final tileSize = tester.getSize(
        find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
      );
      expect(tileSize.height, greaterThanOrEqualTo(44));

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('실제 Home 즐겨찾기 역 행은 즐겨찾기 상태의 역 상세 시트를 연다', (tester) async {
    final favoriteRepository = FakeFavoriteStationRepository(
      favorites: [_favoriteStation(id: 'station-sangnoksu', name: '상록수')],
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: favoriteRepository,
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openSavedItemsScreen(tester);
    await tester.tap(
      find.byKey(const Key('favoriteHomeStationRow-station-sangnoksu')),
    );
    await tester.pumpAndSettle();

    final detail = tester.widget<StationDetailScreen>(
      find.byType(StationDetailScreen),
    );
    expect(detail.stationId, 'station-sangnoksu');
    expect(detail.initiallyFavorite, isTrue);
    expect(detail.routeDraftController, isNotNull);
    expect(detail.onOpenFacilityReport, isNotNull);
    expect(find.byKey(const Key('stationDetailSheet')), findsOneWidget);
  });

  testWidgets('홈 즐겨찾기 시설은 즐겨찾기한 시설을 큰 목록으로 보여준다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final favoriteFacilityRepository = FakeFavoriteFacilityRepository(
      favorites: [_favoriteFacility()],
    );

    try {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: favoriteFacilityRepository,
          favoriteRouteRepository: FakeFavoriteRouteRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );

      await _openFavoriteList(
        tester,
        tabKey: const Key('favoriteFacilitiesTabButton'),
      );

      // 시설도 카테고리 진입 없이 인라인 행으로 흡수됐다(#1569).
      expect(find.text('즐겨찾기한 시설'), findsNothing);
      expect(find.text('시설'), findsOneWidget);
      expect(find.text(keepWordsWhole('1번 출구 엘리베이터')), findsOneWidget);
      expect(find.text('상록수역'), findsOneWidget);
      expect(find.text('정보 신뢰도 높음'), findsNothing);
      expect(find.text('출처 공식 파일'), findsNothing);
      expect(find.widgetWithText(TextButton, '시설 제보'), findsOneWidget);
      expect(
        find.byKey(
          const Key(
            'favoriteFacilityReportButton-facility-sangnoksu-elevator-1',
          ),
        ),
        findsOneWidget,
      );
      expectNoForbiddenUserCopy(tester);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('홈 즐겨찾기 시설 제보는 위치 권한을 확인하거나 요청하지 않는다', (tester) async {
    final favoriteFacilityRepository = FakeFavoriteFacilityRepository(
      favorites: [_favoriteFacility()],
    );
    final locationProvider = FakeCurrentLocationProvider(
      needsPermissionRequest: true,
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: favoriteFacilityRepository,
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        locationProvider: locationProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openFavoriteList(
      tester,
      tabKey: const Key('favoriteFacilitiesTabButton'),
    );
    await tester.tap(find.widgetWithText(TextButton, '시설 제보'));
    await tester.pumpAndSettle();

    expect(locationProvider.permissionCheckCount, 0);
    expect(locationProvider.requestCount, 0);
    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );
    expect(find.text('현재 위치 첨부 (선택)'), findsNothing);
  });

  testWidgets('실제 Home 즐겨찾기 시설 제보는 위치 첨부 없이 대상을 연결한다', (tester) async {
    final locationProvider = FakeCurrentLocationProvider();
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: [_favoriteFacility()],
        ),
        favoriteRouteRepository: FakeFavoriteRouteRepository(),
        locationProvider: locationProvider,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openSavedItemsScreen(tester);
    await tester.tap(
      find.byKey(
        const Key('favoriteFacilityReportButton-facility-sangnoksu-elevator-1'),
      ),
    );
    await tester.pumpAndSettle();

    final reportScreen = tester.widget<FacilityReportScreen>(
      find.byType(FacilityReportScreen),
    );
    expect(reportScreen.target.stationId, 'station-sangnoksu');
    expect(reportScreen.target.facilityId, 'facility-sangnoksu-elevator-1');
    expect(locationProvider.permissionCheckCount, 0);
    expect(locationProvider.requestCount, 0);
    expect(
      find.byKey(const Key('facilityReportAttachLocationButton')),
      findsNothing,
    );
  });

  testWidgets('홈 즐겨찾기 경로는 즐겨찾기한 경로를 큰 목록으로 보여주고 삭제한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute()],
    );
    final routeDraftController = RouteDraftController();
    RouteDraft? searchAgainDraft;
    String? searchAgainMobilityType;

    try {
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
          searchAgainDraft = draft;
          searchAgainMobilityType = mobilityType;
        },
      );

      // 경로가 인라인 카드로 바로 보인다(#1569). 카테고리·하위 목록 화면 없음.
      expect(find.text('즐겨찾기한 경로'), findsNothing);
      expect(find.text('경로'), findsOneWidget);
      expect(find.text('상록수역 → 사당역'), findsOneWidget);
      expect(find.text('다시 찾으면 자세히 볼 수 있어요'), findsNothing);
      expect(
        find.byKey(const Key('favoriteRouteRemoveButton-route-1')),
        findsOneWidget,
      );

      // 행 탭 → 저장된 출발/도착·이동 조건으로 다시 길찾기.
      await tester.tap(find.text('상록수역 → 사당역'));
      await tester.pumpAndSettle();

      expect(searchAgainDraft?.origin?.id, 'station-sangnoksu');
      expect(searchAgainDraft?.origin?.nameKo, '상록수');
      expect(searchAgainDraft?.destination?.id, 'station-sadang');
      expect(searchAgainDraft?.destination?.nameKo, '사당');
      expect(searchAgainMobilityType, 'SENIOR');

      await _openFavoriteList(
        tester,
        routeDraftController: routeDraftController,
        onOpenRouteSearch: (draft, mobilityType) async {
          searchAgainDraft = draft;
          searchAgainMobilityType = mobilityType;
        },
      );

      // 오른쪽 삭제 아이콘 → 확인 다이얼로그 없이 바로 삭제하고 리스트를 갱신한다.
      await tester.tap(
        find.byKey(const Key('favoriteRouteRemoveButton-route-1')),
      );
      await tester.pumpAndSettle();

      expect(favoriteRouteRepository.removedFavoriteRouteIds, ['route-1']);
      expect(find.text('즐겨찾기한 항목이 없습니다.'), findsOneWidget);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('즐겨찾기 경로 다시 찾기는 저장된 이동 조건으로 연다', (tester) async {
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute(mobilityType: 'WHEELCHAIR')],
    );
    final routeDraftController = RouteDraftController();
    RouteDraft? searchAgainDraft;
    String? searchAgainMobilityType;

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: favoriteRouteRepository,
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(
          preset: MobilityPreset.slow,
        ),
      ),
    );

    await _openFavoriteList(
      tester,
      routeDraftController: routeDraftController,
      onOpenRouteSearch: (draft, mobilityType) async {
        searchAgainDraft = draft;
        searchAgainMobilityType = mobilityType;
      },
    );

    await tester.tap(find.text('상록수역 → 사당역'));
    await tester.pumpAndSettle();

    expect(searchAgainDraft?.origin?.id, 'station-sangnoksu');
    expect(searchAgainDraft?.destination?.id, 'station-sadang');
    expect(searchAgainMobilityType, 'WHEELCHAIR');
  });

  testWidgets('알 수 없는 저장 이동 조건은 Journey V3 재검색을 시작하지 않는다', (tester) async {
    final routeDraftController = RouteDraftController();
    var searchCount = 0;

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(
          favorites: [_favoriteRoute(mobilityType: 'UNKNOWN_PROFILE')],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openFavoriteList(
      tester,
      routeDraftController: routeDraftController,
      onOpenRouteSearch: (_, _) async {
        searchCount++;
      },
    );
    await tester.tap(find.text('상록수역 → 사당역'));
    await tester.pumpAndSettle();

    expect(searchCount, 0);
    expect(routeDraftController.draft, const RouteDraft.empty());
  });

  testWidgets('알 수 없는 저장 이동 조건도 보조기기 삭제 동작으로 제거할 수 있다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();
    final routeDraftController = RouteDraftController();
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute(mobilityType: 'UNKNOWN_PROFILE')],
    );
    var searchCount = 0;

    try {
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
        onOpenRouteSearch: (_, _) async {
          searchCount++;
        },
      );

      const deleteLabel =
          '상록수역에서 사당역까지, 수도권 4호선, 이동 조건을 다시 선택해 주세요, 즐겨찾기 경로 삭제';
      final deleteAction = find.bySemanticsLabel(deleteLabel);
      expect(deleteAction, findsOneWidget);
      expect(
        tester
            .getSemantics(deleteAction)
            .getSemanticsData()
            .hasAction(SemanticsAction.tap),
        isTrue,
      );

      tester.semantics.tap(find.semantics.byLabel(deleteLabel));
      await tester.pumpAndSettle();

      expect(favoriteRouteRepository.removedFavoriteRouteIds, ['route-1']);
      expect(searchCount, 0);
      expect(routeDraftController.draft, const RouteDraft.empty());
    } finally {
      semanticsHandle.dispose();
    }
  });
}
