part of '../widget_test.dart';

void _registerAppShellWidgetTests() {
  testWidgets('홈에서 내 신고 화면으로 이동한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository(
      reports: [
        FacilityReportResult(
          id: 'report-2',
          publicReceiptCode: 'ES-1002',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '출입문이 막혀 있습니다.',
          status: 'ACCEPTED',
          createdAt: _juneFifteenthNineIso,
        ),
        const FacilityReportResult(
          id: 'report-3',
          publicReceiptCode: 'ES-1003',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-2',
          reportType: 'BROKEN',
          description: '이미 접수된 제보입니다.',
          status: 'DUPLICATE',
          createdAt: '2026-06-15T10:00:00',
        ),
      ],
    );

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

    await _openMyReportsScreen(tester);

    expect(find.text('내 제보'), findsOneWidget);
    expect(find.text('반영됨'), findsOneWidget);
    expect(find.text('중복 제보'), findsOneWidget);
    expect(find.byIcon(Icons.content_copy_outlined), findsNothing);
    expect(find.byIcon(Icons.info_outline), findsNothing);
    expect(find.text('출입문이 막혀 있습니다.'), findsOneWidget);
    expect(
      find.bySemanticsLabel(
        '내 제보, 폐쇄, 제보 번호 ES-1002, 반영됨, 출입문이 막혀 있습니다., 6월 15일 09:00 접수',
      ),
      findsOneWidget,
    );
    expect(reportRepository.listMyReportsCount, greaterThanOrEqualTo(1));
  });

  testWidgets('내 신고 항목을 누르면 상세 상태 화면으로 이동한다', (tester) async {
    final reportRepository = FakeFacilityReportRepository(
      reports: [
        FacilityReportResult(
          id: 'report-2',
          publicReceiptCode: 'ES-1002',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '출입문이 막혀 있습니다.',
          status: 'ACCEPTED',
          createdAt: _juneFifteenthNineIso,
        ),
      ],
    );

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

    await _openMyReportsScreen(tester);
    final reportSemantics = tester.getSemantics(
      find.bySemanticsLabel(
        '내 제보, 폐쇄, 제보 번호 ES-1002, 반영됨, 출입문이 막혀 있습니다., 6월 15일 09:00 접수',
      ),
    );
    expect(
      reportSemantics.getSemanticsData().hasAction(SemanticsAction.tap),
      isTrue,
    );

    await tester.tap(find.byKey(const Key('myReport-report-2')));
    await tester.pumpAndSettle();

    expect(find.text('제보 상세'), findsOneWidget);
    expect(find.text('폐쇄'), findsOneWidget);
    expect(find.text('반영됨'), findsOneWidget);
    expect(find.text('제보 번호'), findsOneWidget);
    expect(find.text('ES-1002'), findsOneWidget);
    expect(find.text('report-2'), findsNothing);
    expect(find.text('접수 시각'), findsOneWidget);
    expect(find.text('6월 15일 09:00'), findsOneWidget);
    expect(find.text('출입문이 막혀 있습니다.'), findsOneWidget);
    expect(
      find.bySemanticsLabel('내 제보 상세, 폐쇄, 현재 상태 반영됨, 제보 번호 ES-1002'),
      findsOneWidget,
    );
  });

  testWidgets('내 제보 화면은 loading과 오류 뒤 재시도를 구분한다', (tester) async {
    final repository = FakeFacilityReportRepository()
      ..error = StateError('list failed');

    await tester.pumpWidget(
      MaterialApp(home: MyFacilityReportListScreen(repository: repository)),
    );

    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text(facilityReportListFailureMessage), findsOneWidget);

    repository.error = null;
    await tester.tap(find.byKey(const Key('myReportsRetryButton')));
    await tester.pump();
    expect(find.byType(CircularProgressIndicator), findsOneWidget);
    await tester.pumpAndSettle();

    expect(repository.listMyReportsCount, 2);
    expect(find.text('접수한 제보가 없습니다.'), findsOneWidget);
  });

  testWidgets('내 제보 목록·상세는 빈 설명과 뒤로가기를 보존한다', (tester) async {
    final repository = FakeFacilityReportRepository(
      reports: const [
        FacilityReportResult(
          id: 'report-empty-description',
          publicReceiptCode: 'ES-1004',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '',
          status: 'SUBMITTED',
          createdAt: '2026-06-16T09:00:00',
        ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            key: const Key('openMyReportsForBoundaryTest'),
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) =>
                    MyFacilityReportListScreen(repository: repository),
              ),
            ),
            child: const Text('내 제보 열기'),
          ),
        ),
      ),
    );

    await tester.tap(find.byKey(const Key('openMyReportsForBoundaryTest')));
    await tester.pumpAndSettle();
    expect(find.text('폐쇄'), findsNWidgets(2));

    await tester.tap(find.byKey(const Key('myReportsBackButton')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const Key('openMyReportsForBoundaryTest')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('openMyReportsForBoundaryTest')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('myReport-report-empty-description')),
    );
    await tester.pumpAndSettle();

    expect(find.text('제보 상세'), findsOneWidget);
    expect(find.text('폐쇄'), findsNWidgets(2));
  });

  testWidgets('내 제보 화면은 접수한 제보가 없으면 짧은 빈 상태를 보여준다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: MyFacilityReportListScreen(
          repository: FakeFacilityReportRepository(reports: const []),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('접수한 제보가 없습니다.'), findsOneWidget);
    expect(find.byKey(const Key('myReportsRetryButton')), findsNothing);
  });

  testWidgets('온보딩을 마친 앱 세션은 홈을 바로 보여준다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.text('어떻게 걸으세요?'), findsNothing);
    expect(find.byKey(const Key('bundledDataPackStaleBanner')), findsNothing);
    expect(find.text('저장된 데이터 기준 · 갱신 필요'), findsNothing);
  });

  testWidgets('만료된 bundled datapack은 홈 배너 대신 서비스 정보에 안내한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        bundledDataPackFreshness: BundledDataPackFreshness(
          status: 'STALE',
          freshnessExpiresAt: DateTime.now().toUtc().subtract(
            const Duration(seconds: 1),
          ),
          reasonCode: 'BUNDLED_PACK_EXPIRED',
          labelKo: BundledDataPackFreshness.staleLabelKo,
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('bundledDataPackStaleBanner')), findsNothing);
    expect(find.text('저장된 데이터 기준 · 갱신 필요'), findsNothing);
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapScreen')),
        matching: find.byKey(const Key('bundledDataPackStaleBanner')),
      ),
      findsNothing,
    );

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

    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
    expect(find.text('최신 정보를 확인하려면 인터넷에 연결해 주세요.'), findsOneWidget);
  });

  testWidgets('bundled datapack은 앱 실행 중 expiry 경계를 지나면 서비스 정보 안내로 반영된다', (
    tester,
  ) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        bundledDataPackFreshness: BundledDataPackFreshness(
          status: 'FRESH',
          freshnessExpiresAt: DateTime.now().toUtc().add(
            const Duration(minutes: 5),
          ),
          reasonCode: 'NONE',
          labelKo: '',
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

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
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsNothing);
    await tester.tap(find.byKey(const Key('serviceInfoBackButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('settingsBackButton')));
    await tester.pumpAndSettle();

    await tester.pump(const Duration(minutes: 5, seconds: 1));
    expect(find.byKey(const Key('bundledDataPackStaleBanner')), findsNothing);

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
    expect(find.byKey(const Key('serviceInfoFreshnessNotice')), findsOneWidget);
  });

  testWidgets('만료된 bundled datapack은 경로 검색 탭에도 전역 배너를 띄우지 않는다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        bundledDataPackFreshness: BundledDataPackFreshness(
          status: 'STALE',
          freshnessExpiresAt: DateTime.now().toUtc().subtract(
            const Duration(seconds: 1),
          ),
          reasonCode: 'BUNDLED_PACK_EXPIRED',
          labelKo: BundledDataPackFreshness.staleLabelKo,
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openJourneySearchScreen(tester);

    expect(find.byType(JourneySearchScreen), findsOneWidget);
    expect(find.byKey(const Key('bundledDataPackStaleBanner')), findsNothing);
    expect(find.text('저장된 데이터 기준 · 갱신 필요'), findsNothing);
  });

  testWidgets('release 경로 탭은 Journey V3 화면만 연다', (tester) async {
    final stationRepository = FakeStationSearchRepository();
    final baseDependencies = AppDependencies.resolve(
      repository: stationRepository,
      reportRepository: FakeFacilityReportRepository(),
      networkMapRepository: stationRepository,
      enablePushNotifications: false,
    );
    final alarmController = GetOffAlarmController(
      notifier: _RecordingGetOffAlarmNotifier(),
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
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        dependencies: dependencies,
        initialOnboardingState: _completedOnboardingState(),
      ),
    );

    await _openJourneySearchScreen(tester);

    expect(find.byType(JourneySearchScreen), findsOneWidget);
    final screen = tester.widget<JourneySearchScreen>(
      find.byType(JourneySearchScreen),
    );
    expect(
      screen.repository.runtimeType,
      dependencies.journeyRepository.runtimeType,
    );
    expect(screen.attestor, same(dependencies.journeyAttestor));
    expect(screen.getOffAlarmController, same(alarmController));
    expect(screen.stationNameResolver, isNotNull);
    expect(await screen.stationNameResolver!('station-sadang'), '사당');
  });

  testWidgets('기본 앱은 저장소가 없어도 노선도 중심 첫 화면을 보여준다', (tester) async {
    final reportedErrors = <FlutterErrorDetails>[];

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: FakeFacilityReportRepository(),
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          initialOnboardingState: _completedOnboardingState(),
        ),
      );
      await tester.pumpAndSettle();
    });

    expect(reportedErrors, isEmpty);
    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    final networkMapTopBar = tester.widget<Material>(
      find.byKey(const Key('networkMapTopBar')),
    );
    expect(networkMapTopBar.color, EasySubwayAccessibleColors.primary);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
    expect(find.byKey(const Key('routeSearchButton')), findsNothing);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    expect(find.text('노선도'), findsNothing);
    expect(find.text('역 검색'), findsNothing);
    expect(find.text('길찾기'), findsNothing);
    expect(find.text('저장'), findsNothing);
    expect(find.text('더보기'), findsNothing);
    expect(find.text('시설 알림'), findsNothing);
    expect(find.text('최근 경로'), findsNothing);
  });

  testWidgets('저장 탭은 저장된 경로를 목록에서 보여준다', (tester) async {
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute()],
    );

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
    await tester.pumpAndSettle();

    await _openSavedItemsScreen(tester);

    // 카테고리 진입 없이 경로가 인라인 카드로 바로 보인다(#1569).
    expect(find.text('경로'), findsOneWidget);
    expect(find.text('상록수역 → 사당역'), findsOneWidget);
    expect(
      find.byKey(const Key('favoriteRouteRemoveButton-route-1')),
      findsOneWidget,
    );
    expect(favoriteRouteRepository.listCount, greaterThanOrEqualTo(1));
  });

  testWidgets('저장 탭 빈 상태에서 지하철역 검색하러 가기 탭 시 홈 탭으로 이동하고 검색을 연다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(favorites: const []),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(
          favorites: const [],
        ),
        favoriteRouteRepository: FakeFavoriteRouteRepository(
          favorites: const [],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await _openSavedItemsScreen(tester);
    expect(
      find.byKey(const Key('favoriteHomeSearchStationButton')),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('favoriteHomeSearchStationButton')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('stationSearchScreen')), findsOneWidget);
    expect(find.byKey(const Key('stationSearchInput')), findsOneWidget);
  });

  testWidgets('저장 탭은 복원 불가 경로에 다시 검색 필요를 표시한다', (tester) async {
    final favoriteRouteRepository = FakeFavoriteRouteRepository(
      favorites: [_favoriteRoute(needsResearch: true, lineName: '')],
    );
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
    await tester.pumpAndSettle();

    await _openFavoriteList(tester);

    expect(favoriteRouteRepository.listCount, greaterThanOrEqualTo(1));
    expect(find.text('상록수역 → 사당역'), findsOneWidget);
    expect(find.text('천천히 · 다시 검색 필요'), findsOneWidget);
    expect(
      find.bySemanticsLabel('즐겨찾기 경로, 상록수역에서 사당역까지, 천천히, 다시 검색 필요'),
      findsOneWidget,
    );
  });

  testWidgets('노선도 첫 화면은 하단 광고 위에 지도 조작을 유지한다', (tester) async {
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetViewPadding);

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
    final networkMapScaffold = tester.widget<Scaffold>(
      find.byKey(const Key('networkMapScreen')),
    );
    expect(
      networkMapScaffold.backgroundColor,
      EasySubwayAccessibleColors.surface,
    );
    expect(find.byKey(const Key('networkMapSurface')), findsOneWidget);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
    expect(find.byKey(const Key('networkMapBottomAdBanner')), findsOneWidget);
    // #2068: 노선도는 일반/급행 선택 없는 단일 통합 지도라 운행종별 토글이 없다.
    // #2099 DoD: 노선도에 일반/급행 선택 control과 별도 상태는 0건이다. 일반/급행은
    // 선택 UI가 아니라 실제 운행 정보이므로 노선도 뷰 토글을 두지 않는다.
    expect(
      find.byKey(const Key('networkMapServicePatternToggle')),
      findsNothing,
    );
    expect(find.widgetWithText(InkWell, '급행'), findsNothing);
  });

  testWidgets('온보딩 이동 조건은 경로 검색 기본값으로 이어진다', (tester) async {
    final stationRepository = FakeStationSearchRepository(
      queryResults: {
        '상록수': [_stationResult(id: 'station-sangnoksu', name: '상록수')],
        '사당': [_stationResult(id: 'station-sadang', name: '사당')],
      },
    );
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: stationRepository,
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(
          preset: MobilityPreset.stepFree,
        ),
      ),
    );

    // #1933 요구 3: 노선도 팝오버로 출발·도착을 정하면 온보딩에서 고른 이동 조건
    // (휠체어)이 자동 검색에 그대로 반영된다.
    await _openJourneySearchScreen(tester);

    expect(
      tester
          .widget<JourneySearchScreen>(find.byType(JourneySearchScreen))
          .mobilityType,
      'WHEELCHAIR',
    );
  });

  testWidgets('온보딩 기본 시작 저장 실패는 안내 화면에 머문다', (tester) async {
    final previousOnError = FlutterError.onError;
    FlutterError.onError = (details) {
      if (!details.exceptionAsString().contains('save failed')) {
        previousOnError?.call(details);
      }
    };
    addTearDown(() => FlutterError.onError = previousOnError);
    final onboardingStore = MemoryOnboardingResultStore(
      saveError: StateError('save failed'),
    );

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        onboardingStore: onboardingStore,
      ),
    );
    await tester.pumpAndSettle();

    // #1936: 중간 소개 화면 제거 — 시작 → 프리셋 '이대로 시작' → 권한 '나중에 설정'.
    await tester.tap(find.byKey(const Key('startScreenStartButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('onboardingDoneButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('onboardingPermissionSkipButton')));
    await tester.pumpAndSettle();

    expect(onboardingStore.saveCount, 1);
    expect(onboardingStore.savedResult, isNull);
    // 저장 실패 시 홈으로 넘어가지 않고 온보딩(권한 단계)에 머문다.
    expect(find.byType(HomeScreen), findsNothing);
    expect(find.text('가까운 역을 바로 찾습니다.'), findsOneWidget);
    expect(find.text('설정을 저장하지 못했어요. 다시 시도해 주세요.'), findsOneWidget);
  });

  testWidgets('온보딩 보기 설정은 완료 뒤 홈 UI에 적용된다', (tester) async {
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
            simpleViewEnabled: true,
          ),
        ),
      ),
    );

    final homeContext = tester.element(find.byType(HomeScreen));

    expect(MediaQuery.textScalerOf(homeContext).scale(20), closeTo(20, 0.01));
    final theme = Theme.of(homeContext);
    expect(theme.colorScheme.primary, const Color(0xFF1A1D1E));
    expect(theme.filledButtonTheme.style?.backgroundColor?.resolve({}), isNull);
    expect(
      theme.filledButtonTheme.style?.backgroundColor?.resolve({
        WidgetState.disabled,
      }),
      isNull,
    );
    expect(
      theme.filledButtonTheme.style?.backgroundColor?.resolve({
        WidgetState.pressed,
      }),
      EasySubwayAccessibleColors.highContrastPrimary,
    );
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.text('이동 프로필'), findsNothing);
    expect(find.text('시설 정보'), findsNothing);
    expect(find.text('신고'), findsNothing);
  });

  testWidgets('온보딩은 조건 확인 단계 없이 도움 선택 → 권한 2단계로 끝난다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(home: OnboardingScreen(onCompleted: (_) {})),
    );
    await tester.pumpAndSettle();

    // 1단계: 이동 방식 프리셋 (#1936: 진행은 점 2개로만 표시, 텍스트 카운터 없음)
    expect(find.text('어떻게 걸으세요?'), findsOneWidget);
    expect(find.text('이대로 시작'), findsOneWidget);
    expect(find.text('1 / 2'), findsNothing);
    await tester.tap(find.byKey(const Key('mobilityPresetRow-slow')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('onboardingDoneButton')));
    await tester.pumpAndSettle();

    // 2단계: 권한 — 조건 확인 화면과 옛 CTA는 없다. 알림 provider 미주입이라
    // 알림 요청은 숨고 위치만 남는다(#1579).
    expect(find.text('적용할 조건을 확인하세요'), findsNothing);
    expect(find.text('가까운 역을 바로 찾습니다.'), findsOneWidget);
    expect(find.text('시작하기'), findsOneWidget);
    expect(find.text('선택한 기능 설정하고 시작'), findsNothing);
    expect(find.text('나중에 설정'), findsOneWidget);

    // 뒤로가기 → 프리셋 단계로 복귀.
    await tester.tap(find.byTooltip('이전 단계'));
    await tester.pumpAndSettle();
    expect(find.text('어떻게 걸으세요?'), findsOneWidget);
  });

  testWidgets('노선도 첫 화면은 핵심 이동 행동과 보조 행동을 지도 위에 제공한다', (tester) async {
    final semanticsHandle = tester.ensureSemantics();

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

      expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
      expect(find.text('안녕하세요'), findsNothing);
      expect(find.text('어디로 가시나요?'), findsNothing);
      expect(find.byKey(const Key('routeSearchButton')), findsNothing);
      expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
      expect(find.byKey(const Key('homeRouteDraftPanel')), findsNothing);
      expect(find.text('시설 알림'), findsNothing);
      expect(find.text('주의'), findsNothing);
      expect(find.text('대체 1번 출구'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '대체 길 보기'), findsNothing);

      expect(find.byKey(const Key('homeSecondaryActionsGroup')), findsNothing);
      expect(find.byKey(const Key('homeSettingsActionsGroup')), findsNothing);
      expect(find.byKey(const Key('homeMyInfoActionsGroup')), findsNothing);
      expect(find.byKey(const Key('homeTripControlPanel')), findsNothing);
      expect(find.byKey(const Key('networkMapMenuButton')), findsOneWidget);
      expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
      expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
      expect(find.byKey(const Key('networkMapBottomAdBanner')), findsOneWidget);
      expect(find.widgetWithText(OutlinedButton, '설정'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '이동 조건'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '알림 설정'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '즐겨찾기'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '내 신고'), findsNothing);
      expect(find.widgetWithText(OutlinedButton, '도움말'), findsNothing);
      expect(find.byKey(const Key('networkMapRegionDropdown')), findsOneWidget);
      expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
      expect(find.byKey(const Key('bottomNavHome')), findsNothing);
      expect(find.byKey(const Key('bottomNavMap')), findsNothing);
      expect(find.byKey(const Key('bottomNavRoute')), findsNothing);
      expect(find.byKey(const Key('bottomNavSaved')), findsNothing);
      expect(find.text('즐겨찾기'), findsNothing);
      expect(find.text('저장'), findsNothing);
      expect(find.byKey(const Key('bottomNavMore')), findsNothing);
      expect(find.byKey(const Key('homeHelpActionButton')), findsNothing);
      expect(find.widgetWithText(TextButton, '도움말'), findsNothing);
      expect(find.widgetWithText(FilledButton, '내 신고'), findsNothing);
      expect(find.widgetWithText(FilledButton, '알림 설정'), findsNothing);
      expect(find.text('바로가기'), findsNothing);
      expect(find.text('저장한 곳'), findsNothing);
      expect(find.text('즐겨찾기 경로'), findsNothing);
      expect(find.text('즐겨찾기 역'), findsNothing);
      expect(find.text('즐겨찾기 시설'), findsNothing);
      expect(find.textContaining('빠른 길보다'), findsNothing);
      expect(find.text('이동 조건: 천천히 이동 〉'), findsNothing);
      expect(find.bySemanticsLabel('역명 검색 · 즐겨찾기'), findsOneWidget);
      expect(find.textContaining('휠체어'), findsNothing);

      final stationButtonSize = tester.getSize(
        find.byKey(const Key('stationSearchButton')),
      );
      expect(stationButtonSize.height, greaterThanOrEqualTo(38));

      await tester.tap(find.byKey(const Key('networkMapMenuButton')));
      await tester.pumpAndSettle();
      // #1933 요구 3: 별도 길찾기 폼 페이지를 없앴으므로 좌측 메뉴 "길찾기" 항목은
      // 제거됐다. 역 검색은 그대로 남는다.
      expect(
        find.byKey(const Key('networkMapMenuRouteSearchButton')),
        findsNothing,
      );
      expect(
        find.byKey(const Key('networkMapMenuStationSearchButton')),
        findsOneWidget,
      );
      expect(find.text('최근 경로'), findsNothing);
      expect(find.text('저장한 경로가 없습니다'), findsNothing);
      expect(find.text('경로를 저장하면 현재 시설 상태와 함께 다시 볼 수 있어요.'), findsNothing);

      expect(find.text('이동 프로필'), findsNothing);
      expect(find.text('시설 정보'), findsNothing);
      expect(find.text('신고'), findsNothing);
    } finally {
      semanticsHandle.dispose();
    }
  });

  testWidgets('노선도 메뉴는 256px 폭과 구분선 중심의 간결한 항목을 쓴다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        noticeRepository: _FakeNoticeRepository(
          const ActiveNoticesResult(notices: [], stale: false),
        ),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();

    final panel = find.byKey(const Key('networkMapMenuPanel'));
    expect(tester.getSize(panel).width, 256);
    expect(find.byKey(const Key('networkMapMenuAppIcon')), findsOneWidget);
    expect(
      tester.getSize(find.byKey(const Key('networkMapMenuAppIcon'))),
      const Size.square(44),
    );
    expect(
      tester
          .widget<Image>(find.byKey(const Key('networkMapMenuAppIcon')))
          .excludeFromSemantics,
      isTrue,
    );
    expect(find.byKey(const Key('networkMapMenuNearbyButton')), findsNothing);
    expect(find.text('탐색'), findsNothing);
    expect(find.text('내 정보'), findsNothing);
    expect(find.text('안내'), findsNothing);
    expect(find.text('공지사항'), findsOneWidget);
    expect(
      tester.getSize(find.byKey(const Key('networkMapMenuHeader'))).height,
      60,
    );

    // 노선도·메뉴만 mapChrome 짧은 드롭(참조 앱 페이드 환산). 선 톤은 전 화면 공통.
    final topBarLine = tester.widget<ColoredBox>(
      find.descendant(
        of: find.byKey(const Key('networkMapTopBarDivider')),
        matching: find.byType(ColoredBox),
      ),
    );
    expect(topBarLine.color, easySubwayHeaderDividerColor);
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapTopBarDivider')),
        matching: find.byType(CustomPaint),
      ),
      findsOneWidget,
    );
    expect(easySubwayMapChromeHeaderDropColors, const <Color>[
      Color(0x32000000),
      Color(0x1D000000),
      Color(0x11000000),
      Color(0x07000000),
      Color(0x00000000),
    ]);

    final menuHeaderLine = tester.widget<ColoredBox>(
      find.descendant(
        of: find.byKey(const Key('networkMapMenuHeaderDivider')),
        matching: find.byType(ColoredBox),
      ),
    );
    expect(menuHeaderLine.color, easySubwayHeaderDividerColor);
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapMenuHeaderDivider')),
        matching: find.byType(CustomPaint),
      ),
      findsOneWidget,
    );

    final internalDividers = tester.widgetList<Divider>(
      find.descendant(of: panel, matching: find.byType(Divider)),
    );
    expect(internalDividers, hasLength(2));
    expect(
      internalDividers.map((divider) => divider.color),
      everyElement(EasySubwayAccessibleColors.line),
    );
    expect(
      find.descendant(of: panel, matching: find.byType(Divider)),
      findsNWidgets(2),
    );
  });

  testWidgets('노선도 메뉴에서 기차 검색 화면으로 이동한다', (tester) async {
    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('networkMapMenuTrainSearchButton')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('trainSearchScrollView')), findsOneWidget);
    expect(find.text('기차 조회'), findsOneWidget);
  });

  testWidgets('노선도 첫 화면은 태블릿 landscape에서도 지도와 overlay를 유지한다', (tester) async {
    tester.view.physicalSize = const Size(1280, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      buildEasySubwayTestApp(
        repository: FakeStationSearchRepository(),
        reportRepository: FakeFacilityReportRepository(),
        favoriteRepository: FakeFavoriteStationRepository(),
        favoriteFacilityRepository: FakeFavoriteFacilityRepository(),
        favoriteRouteRepository: FakeFavoriteRouteRepository(
          favorites: [_favoriteRoute()],
        ),
        notificationRepository: FakeNotificationSettingsRepository(),
        initialOnboardingState: _completedOnboardingState(),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('networkMapScreen')), findsOneWidget);
    expect(find.byKey(const Key('networkMapSurface')), findsOneWidget);
    expect(find.byKey(const Key('homeBottomNavigationBar')), findsNothing);
    expect(find.byKey(const Key('routeSearchButton')), findsNothing);
    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
    expect(find.byKey(const Key('homeRecentRouteSection')), findsNothing);

    final surfaceRect = tester.getRect(
      find.byKey(const Key('networkMapSurface')),
    );
    final searchRect = tester.getRect(
      find.byKey(const Key('stationSearchButton')),
    );
    final nearbyButtonRect = tester.getRect(
      find.byKey(const Key('nearbyStationButton')),
    );

    expect(surfaceRect.width, greaterThan(900));
    expect(searchRect.top, lessThan(nearbyButtonRect.top));
    expect(nearbyButtonRect.right, lessThanOrEqualTo(1280));
  });

  testWidgets('홈 상단바에는 알림 아이콘이 없고 신규 알림 바를 탭하면 알림함으로 이동한다', (tester) async {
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

    // 상단바에서 알림 벨 버튼은 영구 제거되고 좌측 지역 선택기·검색창·메뉴로 정돈된다 (#360).
    expect(
      find.descendant(
        of: find.byKey(const Key('networkMapTopBar')),
        matching: find.byIcon(Icons.notifications_none),
      ),
      findsNothing,
    );
    expect(find.byKey(const Key('networkMapRegionDropdown')), findsOneWidget);
    expect(
      tester.getTopLeft(find.byKey(const Key('networkMapRegionDropdown'))).dx,
      lessThan(
        tester.getTopLeft(find.byKey(const Key('stationSearchButton'))).dx,
      ),
    );
    expect(
      tester.getTopLeft(find.byKey(const Key('stationSearchButton'))).dx,
      lessThan(
        tester.getTopLeft(find.byKey(const Key('networkMapMenuButton'))).dx,
      ),
    );

    // 알림이 있을 때는 통합 신규 알림 바(NewNotificationBar)를 탭해 알림함으로 이동한다.
    expect(find.byKey(const Key('newNotificationBar')), findsOneWidget);
    expect(find.text('새로운 알림이 있어요'), findsOneWidget);

    await tester.tap(find.byKey(const Key('newNotificationBar')));
    await tester.pumpAndSettle();

    expect(find.text('알림'), findsOneWidget);
    expect(find.text('새 알림이 없습니다'), findsNothing);
  });

  testWidgets('알림함은 로드 실패를 빈 알림으로 숨기지 않는다', (tester) async {
    final reportedErrors = <FlutterErrorDetails>[];
    final reportRepository = FakeFacilityReportRepository()
      ..error = Exception('network');

    await runWithMobileErrorReporter(reportedErrors.add, () async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: reportRepository,
          favoriteRepository: FakeFavoriteStationRepository(),
          notificationRepository: FakeNotificationSettingsRepository(),
          noticeRepository: _FakeNoticeRepository(
            ActiveNoticesResult(
              notices: [
                ServiceNotice(
                  id: 'n1',
                  scope: NoticeScope.all,
                  title: '지연 안내',
                  body: '운행 지연 안내',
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

      await tester.tap(find.byKey(const Key('newNotificationBar')));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('notificationInboxErrorState')),
        findsOneWidget,
      );
      expect(find.text('알림을 불러오지 못했어요'), findsOneWidget);
      expect(find.text('새 알림이 없습니다'), findsNothing);

      await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
      await tester.pumpAndSettle();

      expect(find.text('알림을 불러오지 못했어요'), findsOneWidget);
      expect(find.text('새 알림이 없습니다'), findsNothing);

      reportRepository.error = null;
      await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
      await tester.pumpAndSettle();

      expect(find.text('알림을 불러오지 못했어요'), findsNothing);
      expect(find.text('새 알림이 없습니다'), findsOneWidget);
    });
    expect(reportedErrors, isNotEmpty);
  });

  testWidgets('알림 바가 없어도 좌측 메뉴의 알림 항목으로 알림함을 연다', (tester) async {
    await _pumpFavoriteNotificationApp(tester);
    expect(find.byKey(const Key('newNotificationBar')), findsNothing);

    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.pumpAndSettle();
    await tester.tap(
      find.byKey(const Key('networkMapMenuNotificationsButton')),
    );
    await tester.pumpAndSettle();

    expect(find.byType(NotificationInboxScreen), findsOneWidget);
    expect(find.text('새 알림이 없습니다'), findsOneWidget);
  });

  testWidgets('조회 실패로 알림 바가 숨어도 메뉴에서 알림함을 열어 다시 시도하면 목록이 보인다', (tester) async {
    final reportedErrors = <FlutterErrorDetails>[];
    final reportRepository = FakeFacilityReportRepository(
      reports: const [
        FacilityReportResult(
          id: 'report-9',
          publicReceiptCode: 'ES-1009',
          stationId: 'station-sangnoksu',
          facilityId: 'facility-sangnoksu-elevator-1',
          reportType: 'CLOSED',
          description: '출입문이 막혀 있습니다.',
          status: 'ACCEPTED',
          createdAt: '2026-06-15T09:00:00',
        ),
      ],
    )..error = Exception('network');

    await runWithMobileErrorReporter(reportedErrors.add, () async {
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
      expect(find.byKey(const Key('newNotificationBar')), findsNothing);
      expect(reportedErrors, isNotEmpty);

      await tester.tap(find.byKey(const Key('networkMapMenuButton')));
      await tester.pumpAndSettle();
      await tester.tap(
        find.byKey(const Key('networkMapMenuNotificationsButton')),
      );
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('notificationInboxErrorState')),
        findsOneWidget,
      );
      expect(find.text('새 알림이 없습니다'), findsNothing);

      reportRepository.error = null;
      await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
      await tester.pumpAndSettle();

      expect(
        find.byKey(const Key('notificationInboxErrorState')),
        findsNothing,
      );
      expect(find.text('반영됨'), findsOneWidget);
      expect(find.text('제보 번호 ES-1009'), findsOneWidget);
      expect(find.text('제보 알림 1건'), findsOneWidget);
    });
  });

  group('알림함 부분 조회 실패', () {
    const reportedAccepted = _inboxAcceptedReport;
    const facilityErrorRow = Key('notificationInboxFacilityErrorRow');
    const reportErrorRow = Key('notificationInboxReportErrorRow');

    Future<void> openInboxFromMenu(
      WidgetTester tester, {
      required FavoriteFacilityRepository facilityRepository,
      required FacilityReportRepository reportRepository,
    }) async {
      await tester.pumpWidget(
        buildEasySubwayTestApp(
          repository: FakeStationSearchRepository(),
          reportRepository: reportRepository,
          favoriteRepository: FakeFavoriteStationRepository(),
          favoriteFacilityRepository: facilityRepository,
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
    }

    testWidgets('제보만 실패하면 시설 항목은 보이고 제보 구역에 오류 행을 보인다', (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      );
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      )..error = Exception('network');

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await openInboxFromMenu(
          tester,
          facilityRepository: facilityRepository,
          reportRepository: reportRepository,
        );

        expect(find.textContaining('1번 출구 엘리베이터'), findsOneWidget);
        expect(find.byKey(reportErrorRow), findsOneWidget);
        expect(find.text('제보를 불러오지 못했어요'), findsOneWidget);
        expect(find.byKey(facilityErrorRow), findsNothing);
        expect(
          find.byKey(const Key('notificationInboxErrorState')),
          findsNothing,
        );

        final facilityLoads = facilityRepository.listCount;
        reportRepository.error = null;
        await tester.tap(
          find.descendant(
            of: find.byKey(reportErrorRow),
            matching: find.widgetWithText(OutlinedButton, '다시 시도'),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(reportErrorRow), findsNothing);
        expect(find.text('제보 번호 ES-1009'), findsOneWidget);
        expect(find.textContaining('1번 출구 엘리베이터'), findsOneWidget);
        expect(facilityRepository.listCount, facilityLoads);
      });
      expect(reportedErrors, isNotEmpty);
    });

    testWidgets('시설만 실패하면 제보 항목은 보이고 시설 구역에 오류 행을 보인다', (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      )..error = Exception('network');
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      );

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await openInboxFromMenu(
          tester,
          facilityRepository: facilityRepository,
          reportRepository: reportRepository,
        );

        expect(find.text('제보 번호 ES-1009'), findsOneWidget);
        expect(find.byKey(facilityErrorRow), findsOneWidget);
        expect(find.text('시설을 불러오지 못했어요'), findsOneWidget);
        expect(find.byKey(reportErrorRow), findsNothing);

        final reportLoads = reportRepository.listMyReportsCount;
        facilityRepository.error = null;
        await tester.tap(
          find.descendant(
            of: find.byKey(facilityErrorRow),
            matching: find.widgetWithText(OutlinedButton, '다시 시도'),
          ),
        );
        await tester.pumpAndSettle();

        expect(find.byKey(facilityErrorRow), findsNothing);
        expect(find.textContaining('1번 출구 엘리베이터'), findsOneWidget);
        expect(find.text('제보 번호 ES-1009'), findsOneWidget);
        expect(reportRepository.listMyReportsCount, reportLoads);
      });
      expect(reportedErrors, isNotEmpty);
    });

    testWidgets('둘 다 실패하면 전체 오류 상태의 다시 시도가 두 구역을 모두 다시 조회한다', (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      )..error = Exception('network');
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      )..error = Exception('network');

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await openInboxFromMenu(
          tester,
          facilityRepository: facilityRepository,
          reportRepository: reportRepository,
        );
        expect(
          find.byKey(const Key('notificationInboxErrorState')),
          findsOneWidget,
        );
        expect(find.byKey(facilityErrorRow), findsNothing);
        expect(find.byKey(reportErrorRow), findsNothing);

        facilityRepository.error = null;
        reportRepository.error = null;
        await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('notificationInboxErrorState')),
          findsNothing,
        );
        expect(find.textContaining('1번 출구 엘리베이터'), findsOneWidget);
        expect(find.text('제보 번호 ES-1009'), findsOneWidget);
      });
    });

    testWidgets('아래로 당겨 새로고침하면 두 구역을 모두 다시 조회한다', (tester) async {
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      );
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      );
      await openInboxFromMenu(
        tester,
        facilityRepository: facilityRepository,
        reportRepository: reportRepository,
      );
      final facilityLoads = facilityRepository.listCount;
      final reportLoads = reportRepository.listMyReportsCount;

      await tester.drag(find.byType(ListView).last, const Offset(0, 300));
      await tester.pumpAndSettle();

      expect(facilityRepository.listCount, facilityLoads + 1);
      expect(reportRepository.listMyReportsCount, reportLoads + 1);
    });

    for (final section in _InboxSectionCase.values) {
      testWidgets('${section.label} 오래된 성공이 새 실패보다 늦게 도착해도 실패로 남는다', (
        tester,
      ) async {
        final reportedErrors = <FlutterErrorDetails>[];
        await runWithMobileErrorReporter(reportedErrors.add, () async {
          final scripted = await section.openWithScriptedLoads(tester);
          final staleLoad = scripted.calls.last;
          await scripted.pullToRefresh(tester);
          final newerLoad = scripted.calls.last;

          newerLoad.completeError(Exception('network'));
          await tester.pumpAndSettle();
          expect(find.byKey(section.errorRowKey), findsOneWidget);

          staleLoad.complete(section.items);
          await tester.pumpAndSettle();

          expect(find.byKey(section.errorRowKey), findsOneWidget);
          expect(find.textContaining(section.itemText), findsNothing);
        });
      });

      testWidgets('${section.label} 오래된 실패가 새 성공보다 늦게 도착해도 목록을 유지한다', (
        tester,
      ) async {
        final reportedErrors = <FlutterErrorDetails>[];
        await runWithMobileErrorReporter(reportedErrors.add, () async {
          final scripted = await section.openWithScriptedLoads(tester);
          final staleLoad = scripted.calls.last;
          await scripted.pullToRefresh(tester);
          final newerLoad = scripted.calls.last;

          newerLoad.complete(section.items);
          await tester.pumpAndSettle();
          expect(find.textContaining(section.itemText), findsOneWidget);

          staleLoad.completeError(Exception('network'));
          await tester.pumpAndSettle();

          expect(find.byKey(section.errorRowKey), findsNothing);
          expect(find.textContaining(section.itemText), findsOneWidget);
        });
      });
    }

    for (final failed in _InboxSectionCase.values) {
      testWidgets('${failed.label}만 실패하고 다른 구역이 0건이면 실패한 구역의 오류 행만 보인다', (
        tester,
      ) async {
        final reportedErrors = <FlutterErrorDetails>[];
        final facilityRepository = FakeFavoriteFacilityRepository();
        final reportRepository = FakeFacilityReportRepository();
        failed.failOn(facilityRepository, reportRepository);

        await runWithMobileErrorReporter(reportedErrors.add, () async {
          await openInboxFromMenu(
            tester,
            facilityRepository: facilityRepository,
            reportRepository: reportRepository,
          );

          expect(find.byKey(failed.errorRowKey), findsOneWidget);
          expect(find.text(failed.errorTitle), findsOneWidget);
          expect(find.byKey(failed.other.errorRowKey), findsNothing);
          expect(
            find.byKey(const Key('notificationInboxErrorState')),
            findsNothing,
          );
          expect(find.text('새 알림이 없습니다'), findsNothing);
        });
      });
    }

    testWidgets('둘 다 실패한 뒤 한쪽만 다시 성공하면 부분 실패 화면으로 바뀐다', (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      )..error = Exception('network');
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      )..error = Exception('network');

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        await openInboxFromMenu(
          tester,
          facilityRepository: facilityRepository,
          reportRepository: reportRepository,
        );
        expect(
          find.byKey(const Key('notificationInboxErrorState')),
          findsOneWidget,
        );

        reportRepository.error = null;
        await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
        await tester.pumpAndSettle();

        expect(
          find.byKey(const Key('notificationInboxErrorState')),
          findsNothing,
        );
        expect(find.byKey(facilityErrorRow), findsOneWidget);
        expect(find.text('제보 번호 ES-1009'), findsOneWidget);
      });
    });

    testWidgets('구역 오류 행의 다시 시도 버튼은 구역명을 포함한 접근성 라벨을 가진다', (tester) async {
      final reportedErrors = <FlutterErrorDetails>[];
      final facilityRepository = FakeFavoriteFacilityRepository(
        favorites: [_favoriteFacility(status: 'USER_REPORTED')],
      )..error = Exception('network');
      final reportRepository = FakeFacilityReportRepository(
        reports: const [reportedAccepted],
      )..error = Exception('network');

      await runWithMobileErrorReporter(reportedErrors.add, () async {
        final semantics = tester.ensureSemantics();
        await openInboxFromMenu(
          tester,
          facilityRepository: facilityRepository,
          reportRepository: reportRepository,
        );
        reportRepository.error = null;
        await tester.tap(find.widgetWithText(OutlinedButton, '다시 시도'));
        await tester.pumpAndSettle();

        expect(find.bySemanticsLabel('시설 다시 시도'), findsOneWidget);
        semantics.dispose();
      });
    });
  });
}

