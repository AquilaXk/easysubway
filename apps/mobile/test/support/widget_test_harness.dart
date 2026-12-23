part of '../widget_test.dart';

WidgetBuilder? _stationDetailBottomAdBuilder(AdRepository? repository) {
  if (repository == null) return null;
  return (_) => ActiveAdBanner(
    key: const Key('stationDetailBottomAdBanner'),
    repository: repository,
    placement: AdPlacement.stationDetailBottom,
  );
}

OnboardingState _completedOnboardingState({
  MobilityPreset preset = MobilityPreset.slow,
}) {
  return OnboardingState.completed(
    result: OnboardingResult(
      preset: preset,
      preferences: const OnboardingViewPreferences.defaults(),
    ),
  );
}

OnboardingState _completedOnboardingStateWithPreferences({
  required OnboardingViewPreferences preferences,
  MobilityPreset preset = MobilityPreset.slow,
}) {
  return OnboardingState.completed(
    result: OnboardingResult(preset: preset, preferences: preferences),
  );
}

void _expectSignatureColorScheme(ColorScheme colorScheme) {
  expect(colorScheme.primary, EasySubwayAccessibleColors.interactionPrimary);
  expect(
    colorScheme.onPrimary,
    EasySubwayAccessibleColors.interactionOnPrimary,
  );
  expect(
    colorScheme.secondary,
    EasySubwayAccessibleColors.interactionSecondarySurface,
  );
  expect(
    colorScheme.onSecondary,
    EasySubwayAccessibleColors.interactionOnBrand,
  );
  expect(
    colorScheme.secondaryContainer,
    EasySubwayAccessibleColors.interactionSecondaryPressedSurface,
  );
  expect(
    colorScheme.onSecondaryContainer,
    EasySubwayAccessibleColors.interactionOnBrand,
  );
  expect(colorScheme.surface, EasySubwayAccessibleColors.surfaceDefault);
  expect(colorScheme.onSurface, EasySubwayAccessibleColors.contentPrimary);
  expect(
    colorScheme.onSurfaceVariant,
    EasySubwayAccessibleColors.contentSecondary,
  );
  expect(
    colorScheme.outline,
    EasySubwayAccessibleColors.interactionSecondaryBorder,
  );
  expect(colorScheme.outlineVariant, EasySubwayAccessibleColors.borderSubtle);
  expect(colorScheme.error, EasySubwayAccessibleColors.statusDangerContent);
  expect(colorScheme.onError, EasySubwayAccessibleColors.interactionOnPrimary);
  expect(
    colorScheme.errorContainer,
    EasySubwayAccessibleColors.statusDangerSurface,
  );
  expect(
    colorScheme.onErrorContainer,
    EasySubwayAccessibleColors.statusDangerContent,
  );
}

class _FakeNoticeRepository implements NoticeRepository {
  _FakeNoticeRepository(this._result);

  final ActiveNoticesResult _result;

  @override
  Future<ActiveNoticesResult> activeNotices() async => _result;
}

class _NoInventoryAdApiClient extends ApiClient {
  _NoInventoryAdApiClient()
    : super(baseUri: Uri.parse('https://api.easysubway.example'));

  final paths = <String>[];

  @override
  Future<ApiResponse> getJson(
    String path, {
    Map<String, String> headers = const {},
  }) async {
    paths.add(path);
    return const ApiResponse(statusCode: 204, jsonBody: null);
  }
}

Future<void> _openFavoriteList(
  WidgetTester tester, {
  Key? tabKey,
  RouteDraftController? routeDraftController,
  Future<void> Function(RouteDraft draft, String mobilityType)?
  onOpenRouteSearch,
}) async {
  final homeContext = tester.element(find.byType(HomeScreen));
  final home = tester.widget<HomeScreen>(find.byType(HomeScreen));
  final draftController = routeDraftController ?? RouteDraftController();
  unawaited(
    Navigator.of(homeContext).push(
      MaterialPageRoute<void>(
        builder: (favoriteContext) => FavoriteHomeScreen(
          favoriteRepository: home.favoriteRepository,
          favoriteFacilityRepository: home.favoriteFacilityRepository,
          favoriteRouteRepository: home.favoriteRouteRepository,
          onOpenStationDetail: (favorite) async {
            await showStationDetailSheet<void>(
              context: favoriteContext,
              repository: home.repository,
              reportRepository: home.reportRepository,
              favoriteRepository: home.favoriteRepository,
              bottomAdBuilder: _stationDetailBottomAdBuilder(home.adRepository),
              realtimeRepository: home.realtimeRepository,
              stationId: favorite.stationId,
              facilityReportDraftTargetStore:
                  home.facilityReportDraftTargetStore,
              routeDraftController: draftController,
              initiallyFavorite: true,
            );
          },
          onOpenFacilityReport: (target) async {
            await Navigator.of(favoriteContext).push(
              MaterialPageRoute<void>(
                builder: (_) => FacilityReportScreen(
                  repository: home.reportRepository,
                  draftTargetStore: home.facilityReportDraftTargetStore,
                  target: target,
                ),
              ),
            );
          },
          onOpenFavoriteRoute: (favorite) async {
            draftController.clear();
            draftController.setOrigin(
              RouteDraftStation(
                id: favorite.originStationId,
                nameKo: favorite.originStationName,
              ),
            );
            draftController.setDestination(
              RouteDraftStation(
                id: favorite.destinationStationId,
                nameKo: favorite.destinationStationName,
              ),
            );
            Navigator.of(favoriteContext).popUntil((route) => route.isFirst);
            if (onOpenRouteSearch != null) {
              await onOpenRouteSearch(
                draftController.draft,
                favorite.mobilityType,
              );
            }
          },
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  // 즐겨찾기 홈은 단일 리스트라 카테고리 진입 탭이 없다. 항목이 바로 보인다(#1569).
}

Future<void> _pumpStationDetailForTest(
  WidgetTester tester, {
  required StationSearchRepository repository,
  required FacilityReportRepository reportRepository,
  String stationId = 'station-sangnoksu',
  FavoriteStationRepository? favoriteRepository,
  AdRepository? adRepository,
  RealtimeRepository? realtimeRepository,
  bool? initiallyFavorite,
  FacilityReportDraftTargetStore? facilityReportDraftTargetStore,
  RouteDraftController? routeDraftController,
  Future<void> Function(FacilityReportTarget target)? onOpenFacilityReport,
  KakaoMapLauncher mapLauncher = const UrlLauncherKakaoMapLauncher(),
  bool settle = true,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Builder(
        builder: (context) => StationDetailScreen(
          repository: repository,
          reportRepository: reportRepository,
          stationId: stationId,
          favoriteRepository: favoriteRepository,
          bottomAdBuilder: _stationDetailBottomAdBuilder(adRepository),
          realtimeRepository: realtimeRepository,
          initiallyFavorite: initiallyFavorite,
          facilityReportDraftTargetStore: facilityReportDraftTargetStore,
          routeDraftController: routeDraftController,
          onOpenFacilityReport:
              onOpenFacilityReport ??
              (target) {
                return Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => FacilityReportScreen(
                      repository: reportRepository,
                      draftTargetStore: facilityReportDraftTargetStore,
                      target: target,
                    ),
                  ),
                );
              },
          mapLauncher: mapLauncher,
        ),
      ),
    ),
  );
  if (settle) {
    await tester.pumpAndSettle();
  } else {
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pump();
  }
}

Future<void> _openFacilityDetailFromStation(
  WidgetTester tester,
  String facilityId,
) async {
  var target = find.byKey(Key('stationFacilityCard-$facilityId'));
  if (target.evaluate().isEmpty) {
    final summary = find.byKey(const Key('stationFacilitySummaryItem-엘리베이터'));
    await tester.scrollUntilVisible(
      summary,
      120,
      scrollable: find.byType(Scrollable).last,
    );
    await tester.ensureVisible(summary);
    await tester.pumpAndSettle();
    await tester.tap(summary);
    await tester.pumpAndSettle();
    target = find.byKey(Key('stationFacilityCard-$facilityId'));
    if (target.evaluate().isEmpty) {
      return;
    }
  }
  if (target.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      target,
      120,
      scrollable: find.byType(Scrollable).last,
    );
  }
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
  await tester.tap(target);
  await tester.pumpAndSettle();
}

Future<void> _openFacilityReportFromStation(
  WidgetTester tester,
  String facilityId,
) async {
  await _openFacilityDetailFromStation(tester, facilityId);
  final reportButton = find.byKey(
    Key('facilityDetailReportButton-$facilityId'),
  );
  if (reportButton.evaluate().isEmpty) {
    await tester.scrollUntilVisible(
      reportButton,
      120,
      scrollable: find.byType(Scrollable).last,
    );
  }
  await tester.ensureVisible(reportButton);
  await tester.pumpAndSettle();
  await tester.tap(reportButton);
  await tester.pumpAndSettle();
}

Future<void> _pumpNetworkMapForGpsTest(
  WidgetTester tester, {
  required FakeStationSearchRepository repository,
  required CurrentLocationProvider locationProvider,
  NetworkMapViewportRepository? viewportRepository,
  RealtimeRepository? realtimeRepository,
}) async {
  await tester.pumpWidget(
    buildEasySubwayTestApp(
      repository: repository,
      reportRepository: FakeFacilityReportRepository(),
      favoriteRepository: FakeFavoriteStationRepository(),
      locationProvider: locationProvider,
      networkMapViewportRepository: viewportRepository,
      realtimeRepository: realtimeRepository,
      initialOnboardingState: _completedOnboardingState(),
    ),
  );
  await tester.pumpAndSettle();
}

// #511: 노선도에서 역을 누르면 역 위에 어두운 말풍선이 뜬다. 칸은 낭독 라벨로
// 찾고 접근성 tap 액션으로 누른다. 이미 정한 칸은 `출발역 해제`처럼 읽는다.
const _popoverOriginLabel = '출발역으로 설정';
const _popoverOriginClearLabel = '출발역 해제';
const _popoverWaypointLabel = '경유지로 추가';
const _popoverDestinationLabel = '도착역으로 설정';

/// 역 말풍선의 칸을 접근성 Semantics onTap 액션으로 누른다. 노선도 상단바 등
/// 다른 오버레이가 좌표를 가로채는 문제 없이 칸을 누른 효과를 낸다.
Future<void> _tapStationPopoverItem(WidgetTester tester, String label) async {
  final handle = tester.ensureSemantics();
  await tester.pump();
  tester.semantics.tap(find.semantics.byLabel(label));
  handle.dispose();
  await tester.pump();
}

/// 역 말풍선을 스크린리더의 닫기 동작으로 닫는다. 말풍선에는 닫기 칸이 없다.
Future<void> _dismissStationPopover(WidgetTester tester) async {
  final handle = tester.ensureSemantics();
  await tester.pump();
  final node = tester.getSemantics(find.byType(StationPopoverMenu));
  node.owner!.performAction(node.id, SemanticsAction.dismiss);
  handle.dispose();
  await tester.pump();
}

/// 역 노드를 접근성 Semantics onTap 액션으로 탭한다(NetworkMapStationHitTarget의
/// Semantics(button: true, label: station.displayName, onTap: ...)를 사용).
/// draft pin이 지정된 역은 pin이 노드 바로 위에 겹쳐 그려져 좌표 tap(tester.tap)이
/// pin의 Material에 가로채이므로, 역 재탭 시나리오는 좌표 대신 이 경로를 쓴다.
Future<void> _tapStationByLabel(WidgetTester tester, String label) async {
  final handle = tester.ensureSemantics();
  await tester.pump();
  tester.semantics.tap(find.semantics.byLabel(label));
  handle.dispose();
  await tester.pump();
}

/// #2109: 풀페이지 검색 결과 탭이 focusStationRequestId(null→역 id)를 전이시키는
/// 프로덕션 시퀀스를 모사하기 위한 host. NetworkMapScreen을 마운트한 뒤 setState로
/// id를 채워 부모 didUpdateWidget → 역 말풍선 채널 수렴 경로를 태운다.
class _FocusRequestHost extends StatefulWidget {
  const _FocusRequestHost({
    required this.repository,
    required this.routeDraftController,
    required this.onHandled,
  });

  final NetworkMapRepository repository;
  final RouteDraftController routeDraftController;
  final VoidCallback onHandled;

  @override
  State<_FocusRequestHost> createState() => _FocusRequestHostState();
}

class _FocusRequestHostState extends State<_FocusRequestHost> {
  String? _requestId;

  void requestFocus(String stationId) {
    setState(() => _requestId = stationId);
  }

  @override
  Widget build(BuildContext context) {
    return NetworkMapScreen(
      repository: widget.repository,
      routeDraftController: widget.routeDraftController,
      onOpenStationSearch: (_, _) {},
      focusStationRequestId: _requestId,
      onFocusStationRequestHandled: () {
        widget.onHandled();
        setState(() => _requestId = null);
      },
    );
  }
}

/// #1933 요구 3: 별도 길찾기 폼 페이지를 없앴다. 노선도 홈에서 결과 화면에 이르는
/// 정당한 흐름은 "역 탭 팝오버로 출발·도착 지정 → 자동 결과"뿐이다. 이 헬퍼는 기본
/// 노선도(상록수/사당)에서 그 흐름을 그대로 태워 결과 탭까지 데려간다.
Future<void> _openJourneySearchScreen(
  WidgetTester tester, {
  String originStationKey = 'networkMapStation-sangnoksu-seoul-4',
  String destinationStationKey = 'networkMapStation-sadang-seoul-2',
}) async {
  // 노선도(지도·역)가 렌더될 때까지 기다린 뒤 역을 탭한다.
  await tester.pumpAndSettle();
  await tester.tapAt(tester.getCenter(find.byKey(Key(originStationKey))));
  await tester.pumpAndSettle();
  await _tapStationPopoverItem(tester, _popoverOriginLabel);
  await tester.pumpAndSettle();
  await tester.tapAt(tester.getCenter(find.byKey(Key(destinationStationKey))));
  await tester.pumpAndSettle();
  await _tapStationPopoverItem(tester, _popoverDestinationLabel);
  // 출발·도착이 모두 차면 셸이 자동으로 결과 타임라인 탭으로 전환한다. 전환은
  // 120ms 디바운스 Timer로 예약되므로 프레임만 도는 pumpAndSettle 전에 Timer를
  // 흘려보낸다.
  await tester.pump(const Duration(milliseconds: 200));
  await tester.pumpAndSettle();
}

Future<void> _openSavedItemsScreen(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('networkMapMenuButton')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('networkMapMenuSavedButton')));
  await tester.pumpAndSettle();
}

/// #1933: 홈 노선도 상단바의 인플레이스 검색은 결과 탭 시 역을 지도에서 포커스하고
/// 하단 팝오버를 띄운다(상세를 열지 않는다). 역 상세/시설 화면을 열려면 좌측 메뉴의
/// "역 검색"으로 탭 진입형 [StationSearchScreen]을 연다(정상 탭 = 상세 열기 유지).
Future<void> _openStationSearchScreenViaMenu(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('networkMapMenuButton')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('networkMapMenuStationSearchButton')));
  await tester.pumpAndSettle();
}

Future<void> _openSettingsScreen(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('networkMapMenuButton')));
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('networkMapMenuSettingsButton')));
  await tester.pumpAndSettle();
}

Future<void> _openMyReportsScreen(WidgetTester tester) async {
  await _openSettingsScreen(tester);
  await tester.scrollUntilVisible(
    find.byKey(const Key('myReportsSettingsButton')),
    160,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('myReportsSettingsButton')));
  await tester.pumpAndSettle();
}

Future<void> _openMobilityProfileFromSettings(WidgetTester tester) async {
  if (find.byKey(const Key('mobilityProfileButton')).evaluate().isEmpty) {
    await _openSettingsScreen(tester);
  }
  await tester.tap(find.byKey(const Key('mobilityProfileButton')));
  await tester.pumpAndSettle();
}

Future<void> _openNotificationSettings(WidgetTester tester) async {
  await _openSettingsScreen(tester);
  await tester.scrollUntilVisible(
    find.byKey(const Key('notificationSettingsButton')),
    160,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('notificationSettingsButton')));
  await tester.pumpAndSettle();
}

Future<void> _openSupportAccessScreen(WidgetTester tester) async {
  await _openSettingsScreen(tester);
  await tester.scrollUntilVisible(
    find.byKey(const Key('settingsSupportPrivacyButton')),
    160,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('settingsSupportPrivacyButton')));
  await tester.pumpAndSettle();
}

Future<void> _openInquiryScreen(WidgetTester tester) async {
  await _openSettingsScreen(tester);
  await tester.scrollUntilVisible(
    find.byKey(const Key('settingsInquiryButton')),
    160,
  );
  await tester.pumpAndSettle();
  await tester.tap(find.byKey(const Key('settingsInquiryButton')));
  await tester.pumpAndSettle();
}

Future<void> _pumpFavoriteNotificationApp(WidgetTester tester) async {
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
}

Future<void> _pumpDefaultGpsNetworkMap(
  WidgetTester tester,
  FakeStationSearchRepository repository,
) {
  return _pumpNetworkMapForGpsTest(
    tester,
    repository: repository,
    locationProvider: _freshGpsLocationProvider(),
  );
}

/// 올해 6월 15일 09:00(기기 로컬)을 서버 UTC 형식으로 만든다. 연도와 시간대에 관계없이
/// 화면이 "6월 15일 09:00"로 읽는다.
final _juneFifteenthNineIso = DateTime(
  DateTime.now().year,
  6,
  15,
  9,
).toUtc().toIso8601String();
