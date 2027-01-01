import 'dart:io';

import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/ads/ad_slot.dart';
import 'package:easysubway_mobile/features/network_map/domain/network_map_models.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/ui/route_role_dot.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_chrome_controls.dart';
import 'package:easysubway_mobile/features/network_map/presentation/network_map_overlay_inset.dart';
import 'package:easysubway_mobile/features/route_draft/domain/route_draft.dart';
import 'package:easysubway_mobile/search_field.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

Widget _host(Widget child) => MaterialApp(
  home: Scaffold(body: Center(child: child)),
);

class _CollapsedAdBannerSlot extends AdBannerSlot {
  const _CollapsedAdBannerSlot({required super.slotKey});

  @override
  bool get collapses => true;
}

void main() {
  testWidgets('lookup toast는 exact surface와 2-line message를 렌더한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(const NetworkMapLookupToast(message: '가까운 역을 찾지 못했어요')),
    );

    final surface = find.byKey(const Key('networkMapNearbyLookupMessage'));
    expect(surface, findsOneWidget);
    final alignment = tester.widget<Align>(
      find.ancestor(of: surface, matching: find.byType(Align)),
    );
    expect(alignment.alignment, Alignment.center);
    final material = tester.widget<Material>(surface);
    expect(material.color, const Color(0xE62F3437));
    expect(material.elevation, 0);
    expect(material.borderRadius, BorderRadius.circular(8));
    final padding = tester.widget<Padding>(
      find.descendant(of: surface, matching: find.byType(Padding)),
    );
    expect(
      padding.padding,
      const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
    );

    final message = tester.widget<Text>(find.text('가까운 역을 찾지 못했어요'));
    expect(message.maxLines, 2);
    expect(message.overflow, TextOverflow.ellipsis);
    expect(message.textAlign, TextAlign.center);
    expect(
      message.style?.color,
      EasySubwayAccessibleColors.interactionOnPrimary,
    );
    expect(message.style?.fontSize, 15);
    expect(message.style?.fontWeight, EasySubwayFontWeight.regular);
    expect(message.style?.height, 1.2);
  });

  testWidgets(
    'current-location button은 exact circle·Semantics·callback을 보존한다',
    (tester) async {
      var tapCount = 0;
      await tester.pumpWidget(
        _host(NetworkMapCurrentLocationButton(onTap: () => tapCount += 1)),
      );

      final button = find.byKey(const Key('nearbyStationButton'));
      expect(button, findsOneWidget);
      expect(tester.getSize(button), const Size(56, 56));
      final material = tester.widget<Material>(button);
      expect(material.color, EasySubwayAccessibleColors.surfaceDefault);
      expect(material.elevation, 0);
      expect(
        material.shape,
        const CircleBorder(
          side: BorderSide(
            color: EasySubwayAccessibleColors.borderSubtle,
            width: 1,
          ),
        ),
      );
      final icon = tester.widget<AppSvgIcon>(
        find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/current-location.svg',
        ),
      );
      expect(icon.size, 24);
      expect(icon.color, EasySubwayAccessibleColors.contentSecondary);

      final semantics = tester.ensureSemantics();
      expect(find.bySemanticsLabel('현재 위치에서 가장 가까운 역 찾기'), findsOneWidget);
      await tester.tap(button);
      expect(tapCount, 1);
      semantics.dispose();
    },
  );

  testWidgets('search-entry button은 visual·Semantics·callback을 보존한다', (
    tester,
  ) async {
    var tapCount = 0;
    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 200,
          child: NetworkMapSearchEntryButton(onTap: () => tapCount += 1),
        ),
      ),
    );

    final button = find.byKey(const Key('stationSearchButton'));
    final surface = find.byKey(const Key('heroStationSearchButton'));
    expect(button, findsOneWidget);
    expect(surface, findsOneWidget);
    expect(tester.getSize(button).height, EasySubwayTouchTarget.general);
    expect(tester.getSize(surface).height, easySubwaySearchFieldVisualHeight);
    expect(
      find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/search.svg',
      ),
      findsOneWidget,
    );
    expect(find.text('역명 검색'), findsOneWidget);

    final container = tester.widget<Container>(surface);
    expect(
      container.padding,
      const EdgeInsets.symmetric(
        horizontal: easySubwaySearchFieldHorizontalPadding,
      ),
    );
    expect(
      container.decoration,
      BoxDecoration(
        color: EasySubwayAccessibleColors.searchFieldSurface,
        border: Border.all(
          color: easySubwaySearchFieldBorderColor(EasySubwayPalette.light),
          width: easySubwaySearchFieldBorderWidth,
        ),
        borderRadius: easySubwaySearchFieldRadius,
      ),
    );

    final semantics = tester.ensureSemantics();
    expect(find.bySemanticsLabel('역명 검색'), findsOneWidget);
    await tester.tap(button);
    expect(tapCount, 1);
    semantics.dispose();
  });

  testWidgets('search-entry button은 1.3x 글자 확대에서 두 줄로 힌트 전체를 표시한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(1.3)),
          child: Scaffold(
            body: Center(
              child: SizedBox(
                width: 200,
                child: NetworkMapSearchEntryButton(onTap: _noop),
              ),
            ),
          ),
        ),
      ),
    );

    final hint = tester.widget<Text>(find.text('역명 검색'));
    expect(hint.maxLines, 2);
    expect(hint.softWrap, isTrue);
    expect(hint.overflow, TextOverflow.visible);
    final paragraph = tester.renderObject<RenderParagraph>(find.text('역명 검색'));
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchButton'))).height,
      greaterThan(easySubwaySearchFieldVisualHeight),
    );
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'search-entry button은 실기기 Android 비선형 1.0x/1.3x/1.5x 배율에서 힌트를 자르지 않는다',
    (tester) async {
      for (final probe in const [
        (factor: 1.0, scale16: 16.0, scale17: 17.0, maxLines: 1),
        (factor: 1.3, scale16: 20.2, scale17: 20.9, maxLines: 2),
        (factor: 1.5, scale16: 23.0, scale17: 23.5, maxLines: 2),
      ]) {
        await tester.pumpWidget(
          MaterialApp(
            home: MediaQuery(
              data: MediaQueryData(
                textScaler: _MeasuredAndroidTextScaler(
                  factor: probe.factor,
                  scale16: probe.scale16,
                  scale17: probe.scale17,
                ),
              ),
              child: const Scaffold(
                body: Center(
                  child: SizedBox(
                    width: 200,
                    child: NetworkMapSearchEntryButton(onTap: _noop),
                  ),
                ),
              ),
            ),
          ),
        );

        final hint = tester.widget<Text>(find.text('역명 검색'));
        expect(hint.maxLines, probe.maxLines);
        final paragraph = tester.renderObject<RenderParagraph>(
          find.text('역명 검색'),
        );
        expect(paragraph.textScaler.scale(17), probe.scale17);
        if (probe.maxLines == 2) {
          expect(hint.softWrap, isTrue);
          expect(hint.overflow, TextOverflow.visible);
          expect(paragraph.didExceedMaxLines, isFalse);
        } else {
          expect(hint.overflow, TextOverflow.ellipsis);
        }
        expect(tester.takeException(), isNull);
      }
    },
  );

  testWidgets('search-entry button은 1.0x와 1.5x 글자 확대에서 기존 레이아웃을 유지한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(1.0)),
          child: Scaffold(
            body: Center(
              child: SizedBox(
                width: 200,
                child: NetworkMapSearchEntryButton(onTap: _noop),
              ),
            ),
          ),
        ),
      ),
    );

    final defaultHint = tester.widget<Text>(find.text('역명 검색'));
    expect(defaultHint.maxLines, 1);
    expect(defaultHint.overflow, TextOverflow.ellipsis);
    expect(
      tester.getSize(find.byKey(const Key('heroStationSearchButton'))).height,
      easySubwaySearchFieldVisualHeight,
    );

    await tester.pumpWidget(
      const MaterialApp(
        home: MediaQuery(
          data: MediaQueryData(textScaler: TextScaler.linear(1.5)),
          child: Scaffold(
            body: Center(
              child: SizedBox(
                width: 320,
                child: NetworkMapSearchEntryButton(onTap: _noop),
              ),
            ),
          ),
        ),
      ),
    );

    final largeHint = tester.widget<Text>(find.text('역명 검색'));
    expect(largeHint.maxLines, 2);
    expect(largeHint.overflow, TextOverflow.visible);
    final paragraph = tester.renderObject<RenderParagraph>(find.text('역명 검색'));
    expect(paragraph.didExceedMaxLines, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('search-entry button은 72px 미만에서 visual만 compact하다', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        const SizedBox(
          width: 71,
          child: NetworkMapSearchEntryButton(onTap: _noop),
        ),
      ),
    );

    expect(find.byKey(const Key('stationSearchButton')), findsOneWidget);
    expect(find.byKey(const Key('heroStationSearchButton')), findsOneWidget);
    expect(
      find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/search.svg',
      ),
      findsNothing,
    );
    expect(find.text('역명 검색'), findsNothing);
    final semantics = tester.ensureSemantics();
    expect(find.bySemanticsLabel('역명 검색'), findsOneWidget);
    semantics.dispose();
  });

  testWidgets('top-bar shell은 idle 지역 chrome과 draft 전환을 보존한다', (tester) async {
    final draftChanges = ValueNotifier<int>(0);
    var draft = const RouteDraft.empty();
    var menuTapCount = 0;
    var searchTapCount = 0;
    String? selectedRegion;

    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 520,
          child: NetworkMapTopBar(
            regions: const [
              NetworkMapRegion(name: '수도권'),
              NetworkMapRegion(name: '부산권'),
            ],
            selectedRegion: '부산권',
            onMenuTap: () => menuTapCount += 1,
            onSearchTap: () => searchTapCount += 1,
            onRegionSelected: (region) => selectedRegion = region,
            routeDraftListenable: draftChanges,
            routeDraft: () => draft,
            isWaypointRowVisible: () => false,
            onOpenWaypointSlot: _noop,
            onClearOrigin: _noop,
            onClearDestination: _noop,
            onClearWaypoint: _noop,
            onReorderDraft: (_, _) {},
            roleColorForSlot: (_) => Colors.black,
          ),
        ),
      ),
    );

    expect(find.byKey(const Key('networkMapTopBar')), findsOneWidget);
    final topBarMaterial = tester.widget<Material>(
      find.byKey(const Key('networkMapTopBar')),
    );
    expect(topBarMaterial.color, EasySubwayAccessibleColors.primary);
    final regionText = tester.widget<Text>(find.text('부산'));
    expect(
      regionText.style?.color,
      EasySubwayAccessibleColors.interactionOnPrimary,
    );
    final dropdownIcon = tester.widget<AppSvgIcon>(
      find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon &&
            w.assetPath == 'assets/icons/tabler/chevron-down.svg',
      ),
    );
    expect(dropdownIcon.color, EasySubwayAccessibleColors.interactionOnPrimary);
    final menuIcon = tester.widget<AppSvgIcon>(
      find.byWidgetPredicate(
        (w) =>
            w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/menu-2.svg',
      ),
    );
    expect(menuIcon.color, EasySubwayAccessibleColors.interactionOnPrimary);
    expect(find.text('부산'), findsOneWidget);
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
    final semantics = tester.ensureSemantics();
    expect(find.bySemanticsLabel('지역: 부산, 지역 변경'), findsOneWidget);
    await tester.tap(find.byKey(const Key('networkMapMenuButton')));
    await tester.tap(find.byKey(const Key('stationSearchButton')));
    await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('networkMapRegionMenuRow_수도권')));
    await tester.pumpAndSettle();
    expect(menuTapCount, 1);
    expect(searchTapCount, 1);
    expect(selectedRegion, '수도권');

    draft = const RouteDraft(
      origin: RouteDraftStation(
        id: 'station-201',
        nameKo: '시청',
        lineId: 'line-2',
        lineName: '2호선',
        lineColor: '#00A84D',
        stationCode: '201',
      ),
      destination: null,
      lastModifiedAt: null,
    );
    draftChanges.value += 1;
    await tester.pump();

    expect(
      find.byKey(const Key('networkMapRouteDraftOverlay')),
      findsOneWidget,
    );
    expect(find.byType(RouteRoleDot), findsWidgets);
    expect(find.byKey(const Key('stationSearchButton')), findsNothing);
    semantics.dispose();
    draftChanges.dispose();
  });

  testWidgets('비한국어 로케일에서 지역 라벨과 메뉴 표시명을 번역한다', (tester) async {
    final draftChanges = ValueNotifier<int>(0);
    String? selectedRegion;
    addTearDown(draftChanges.dispose);

    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Center(
            child: SizedBox(
              width: 520,
              child: NetworkMapTopBar(
                regions: const [
                  NetworkMapRegion(name: '수도권'),
                  NetworkMapRegion(name: '부산권'),
                ],
                selectedRegion: '수도권',
                onMenuTap: _noop,
                onSearchTap: _noop,
                onRegionSelected: (region) => selectedRegion = region,
                routeDraftListenable: draftChanges,
                routeDraft: () => const RouteDraft.empty(),
                isWaypointRowVisible: () => false,
                onOpenWaypointSlot: _noop,
                onClearOrigin: _noop,
                onClearDestination: _noop,
                onClearWaypoint: _noop,
                onReorderDraft: (_, _) {},
                roleColorForSlot: (_) => Colors.black,
              ),
            ),
          ),
        ),
      ),
    );

    expect(find.text('Capital Area'), findsOneWidget);
    expect(find.text('수도권'), findsNothing);

    await tester.tap(find.byKey(const Key('networkMapRegionDropdown')));
    await tester.pumpAndSettle();
    expect(
      find.byKey(const ValueKey('networkMapRegionMenuRow_수도권')),
      findsOneWidget,
    );
    expect(find.text('Capital Area'), findsWidgets);
    expect(find.text('Busan'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('networkMapRegionMenuRow_부산권')));
    await tester.pumpAndSettle();
    expect(selectedRegion, '부산권');
  });

  testWidgets('top-bar는 실기기 Android 비선형 1.3x 배율에서 검색 버튼을 전폭 둘째 줄로 배치한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        MediaQuery(
          data: const MediaQueryData(
            textScaler: _MeasuredAndroidTextScaler(
              factor: 1.3,
              scale16: 20.2,
              scale17: 20.9,
            ),
          ),
          child: SizedBox(
            width: 384,
            child: NetworkMapTopBar(
              regions: const [
                NetworkMapRegion(name: '수도권'),
                NetworkMapRegion(name: '부산권'),
              ],
              selectedRegion: '수도권',
              onMenuTap: _noop,
              onSearchTap: _noop,
              onRegionSelected: (_) {},
              routeDraftListenable: ValueNotifier<int>(0),
              routeDraft: () => const RouteDraft.empty(),
              isWaypointRowVisible: () => false,
              onOpenWaypointSlot: _noop,
              onClearOrigin: _noop,
              onClearDestination: _noop,
              onClearWaypoint: _noop,
              onReorderDraft: (_, _) {},
              roleColorForSlot: (_) => Colors.black,
            ),
          ),
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    final regionRect = tester.getRect(
      find.byKey(const Key('networkMapRegionDropdown')),
    );
    final searchRect = tester.getRect(
      find.byKey(const Key('stationSearchButton')),
    );
    expect(regionRect.bottom, lessThanOrEqualTo(searchRect.top));
    expect(searchRect.width, greaterThan(340));

    final heroRect = tester.getRect(
      find.byKey(const Key('heroStationSearchButton')),
    );
    final hintParagraph = tester.renderObject<RenderParagraph>(
      find.text('역명 검색'),
    );
    expect(hintParagraph.didExceedMaxLines, isFalse);
    final hintRect = tester.getRect(find.text('역명 검색'));
    expect(hintRect.top, greaterThanOrEqualTo(heroRect.top));
    expect(hintRect.bottom, lessThanOrEqualTo(heroRect.bottom));
  });

  testWidgets('top-bar searchMode는 뒤로가기 버튼과 검색 입력필드를 렌더한다', (tester) async {
    var searchBackCount = 0;
    var submittedQuery = '';
    var clearCount = 0;
    final controller = TextEditingController(text: '강남');
    final focusNode = FocusNode();

    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 520,
          child: NetworkMapTopBar(
            regions: const [NetworkMapRegion(name: '수도권')],
            selectedRegion: '수도권',
            searchMode: true,
            searchQueryController: controller,
            searchFocusNode: focusNode,
            onSearchBack: () => searchBackCount += 1,
            onSearchSubmitted: (q) => submittedQuery = q,
            onSearchClear: () => clearCount += 1,
            onMenuTap: _noop,
            onSearchTap: _noop,
            onRegionSelected: (_) {},
            routeDraftListenable: ValueNotifier(0),
            routeDraft: () => const RouteDraft.empty(),
            isWaypointRowVisible: () => false,
            onOpenWaypointSlot: _noop,
            onClearOrigin: _noop,
            onClearDestination: _noop,
            onClearWaypoint: _noop,
            onReorderDraft: (_, _) {},
            roleColorForSlot: (_) => Colors.black,
          ),
        ),
      ),
    );

    expect(find.byKey(const Key('networkMapSearchBackButton')), findsOneWidget);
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
    expect(backIcon.color, EasySubwayAccessibleColors.onPrimary);
    expect(backIcon.size, 26);
    expect(find.byType(EasySubwaySearchField), findsOneWidget);
    expect(
      tester.widget<Material>(find.byKey(const Key('networkMapTopBar'))).color,
      EasySubwayAccessibleColors.topBarSurface,
    );

    await tester.tap(find.byKey(const Key('networkMapSearchBackButton')));
    expect(searchBackCount, 1);

    await tester.testTextInput.receiveAction(TextInputAction.search);
    expect(submittedQuery, '강남');

    controller.dispose();
    focusNode.dispose();
  });

  testWidgets('top-bar는 SystemUiOverlayStyle.light 상태바를 지정한다', (tester) async {
    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 520,
          child: NetworkMapTopBar(
            regions: const [NetworkMapRegion(name: '수도권')],
            selectedRegion: '수도권',
            onMenuTap: _noop,
            onSearchTap: _noop,
            onRegionSelected: (_) {},
            routeDraftListenable: ValueNotifier(0),
            routeDraft: () => const RouteDraft.empty(),
            isWaypointRowVisible: () => false,
            onOpenWaypointSlot: _noop,
            onClearOrigin: _noop,
            onClearDestination: _noop,
            onClearWaypoint: _noop,
            onReorderDraft: (_, _) {},
            roleColorForSlot: (_) => Colors.black,
          ),
        ),
      ),
    );

    expect(
      find.byWidgetPredicate(
        (w) =>
            w is AnnotatedRegion<SystemUiOverlayStyle> &&
            w.value == SystemUiOverlayStyle.light,
      ),
      findsOneWidget,
    );
  });

  testWidgets(
    'top-bar searchMode는 디자인 토큰 상단바에 맞춰 SystemUiOverlayStyle.light 상태바를 지정한다',
    (tester) async {
      await tester.pumpWidget(
        _host(
          SizedBox(
            width: 520,
            child: NetworkMapTopBar(
              regions: const [NetworkMapRegion(name: '수도권')],
              selectedRegion: '수도권',
              searchMode: true,
              searchQueryController: TextEditingController(),
              searchFocusNode: FocusNode(),
              onSearchBack: _noop,
              onSearchSubmitted: (_) {},
              onSearchClear: _noop,
              onMenuTap: _noop,
              onSearchTap: _noop,
              onRegionSelected: (_) {},
              routeDraftListenable: ValueNotifier(0),
              routeDraft: () => const RouteDraft.empty(),
              isWaypointRowVisible: () => false,
              onOpenWaypointSlot: _noop,
              onClearOrigin: _noop,
              onClearDestination: _noop,
              onClearWaypoint: _noop,
              onReorderDraft: (_, _) {},
              roleColorForSlot: (_) => Colors.black,
            ),
          ),
        ),
      );

      final overlayStyles = tester
          .widgetList<AnnotatedRegion<SystemUiOverlayStyle>>(
            find.byWidgetPredicate(
              (w) => w is AnnotatedRegion<SystemUiOverlayStyle>,
            ),
          )
          .map((region) => region.value);
      expect(overlayStyles, contains(SystemUiOverlayStyle.light));
      expect(overlayStyles, isNot(contains(SystemUiOverlayStyle.dark)));
    },
  );

  testWidgets('chrome 본문은 idle에서 상단바 아래 10dp 겹쳐 시작하고 검색 모드에서는 옅은 띠 아래서 시작한다', (
    tester,
  ) async {
    const statusBarInset = 24.0;

    Widget shell({required bool searchMode}) {
      return MediaQuery(
        data: const MediaQueryData(
          padding: EdgeInsets.only(top: statusBarInset),
        ),
        child: SizedBox(
          width: 400,
          height: 560,
          child: NetworkMapChrome(
            topBar: const SizedBox(height: easySubwayTopBarContentHeight),
            disruptionBanner: null,
            searchMode: searchMode,
            searchBody: const SizedBox(key: Key('mapTopSearchBody')),
            nearbyPanelVisible: false,
            nearbyPanelExpanded: false,
            nearbyPanel: const SizedBox(),
            nearbyLookupMessage: null,
            onCurrentLocationTap: _noop,
            child: const SizedBox(key: Key('mapTopMapBody')),
          ),
        ),
      );
    }

    double topOf(Key key) =>
        tester.getTopLeft(find.byKey(key)).dy -
        tester.getTopLeft(find.byType(NetworkMapChrome)).dy;

    await tester.pumpWidget(_host(shell(searchMode: false)));
    expect(topOf(const Key('mapTopMapBody')), statusBarInset + 60 - 10);

    await tester.pumpWidget(_host(shell(searchMode: true)));
    expect(
      topOf(const Key('mapTopSearchBody')),
      statusBarInset + easySubwayTopBarContentHeight + 1,
    );
  });

  testWidgets('outer chrome shell은 map/search와 overlay 가시성을 보존한다', (
    tester,
  ) async {
    var locationTapCount = 0;

    Widget shell({bool searchMode = false, bool nearbyExpanded = false}) {
      return MediaQuery(
        data: const MediaQueryData(padding: EdgeInsets.only(top: 24)),
        child: SizedBox(
          width: 400,
          height: 560,
          child: NetworkMapChrome(
            topBar: const SizedBox(
              key: Key('networkMapOuterChromeTopBar'),
              height: easySubwayTopBarContentHeight,
            ),
            disruptionBanner: const SizedBox(
              key: Key('networkMapOuterChromeDisruption'),
            ),
            searchMode: searchMode,
            searchBody: const SizedBox(
              key: Key('networkMapOuterChromeSearchBody'),
            ),
            nearbyPanelVisible: true,
            nearbyPanelExpanded: nearbyExpanded,
            nearbyPanel: const SizedBox(
              key: Key('networkMapOuterChromeNearbyPanel'),
            ),
            nearbyLookupMessage: '가까운 역을 찾았어요',
            onCurrentLocationTap: () => locationTapCount += 1,
            child: const SizedBox(key: Key('networkMapOuterChromeMapBody')),
          ),
        ),
      );
    }

    await tester.pumpWidget(_host(shell()));

    expect(
      find.byKey(const Key('networkMapOuterChromeMapBody')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapOuterChromeSearchBody')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('networkMapOuterChromeDisruption')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapOuterChromeNearbyPanel')),
      findsOneWidget,
    );
    expect(find.text('가까운 역을 찾았어요'), findsOneWidget);
    await tester.tap(find.byKey(const Key('nearbyStationButton')));
    expect(locationTapCount, 1);

    await tester.pumpWidget(_host(shell(searchMode: true)));

    expect(find.byKey(const Key('networkMapOuterChromeMapBody')), findsNothing);
    expect(
      find.byKey(const Key('networkMapOuterChromeSearchBody')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapOuterChromeDisruption')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('networkMapOuterChromeNearbyPanel')),
      findsNothing,
    );
    expect(find.text('가까운 역을 찾았어요'), findsNothing);
    expect(find.byKey(const Key('nearbyStationButton')), findsNothing);

    await tester.pumpWidget(_host(shell(nearbyExpanded: true)));

    expect(
      find.byKey(const Key('networkMapOuterChromeNearbyPanel')),
      findsOneWidget,
    );
    expect(find.text('가까운 역을 찾았어요'), findsNothing);
    expect(find.byKey(const Key('nearbyStationButton')), findsNothing);
  });

  testWidgets('disruption banner는 실제 상단바의 줄 수와 상관없이 그 바로 아래에 놓인다', (
    tester,
  ) async {
    const statusBarInset = 24.0;
    const originOnly = RouteDraft(
      origin: RouteDraftStation(id: 'origin', nameKo: '서울'),
      destination: null,
      lastModifiedAt: null,
    );
    // 검색 줄은 상단바 기본 높이이고, 경로 입력 줄이 하나 늘 때마다 입력 줄 높이만큼 커진다.
    double heightOfRows(int rows) =>
        statusBarInset +
        easySubwayTopBarContentHeight +
        (rows - 1) * EasySubwayTouchTarget.iconOnly;
    final cases = <({String name, int rows, RouteDraft draft, bool waypoint})>[
      (
        name: '검색 1줄',
        rows: 1,
        draft: const RouteDraft.empty(),
        waypoint: false,
      ),
      (name: '출발·도착 2줄', rows: 2, draft: originOnly, waypoint: false),
      (name: '출발·경유·도착 3줄', rows: 3, draft: originOnly, waypoint: true),
    ];

    for (final c in cases) {
      await tester.pumpWidget(
        _host(
          MediaQuery(
            data: const MediaQueryData(
              padding: EdgeInsets.only(top: statusBarInset),
            ),
            child: SizedBox(
              width: 400,
              height: 560,
              child: NetworkMapChrome(
                topBar: NetworkMapTopBar(
                  regions: const [NetworkMapRegion(name: '수도권')],
                  selectedRegion: '수도권',
                  onMenuTap: _noop,
                  onSearchTap: _noop,
                  onRegionSelected: (_) {},
                  routeDraftListenable: ValueNotifier(0),
                  routeDraft: () => c.draft,
                  isWaypointRowVisible: () => c.waypoint,
                  onOpenWaypointSlot: _noop,
                  onClearOrigin: _noop,
                  onClearDestination: _noop,
                  onClearWaypoint: _noop,
                  onReorderDraft: (_, _) {},
                  roleColorForSlot: (_) => Colors.black,
                ),
                disruptionBanner: const SizedBox(
                  key: Key('chromeSizedBanner'),
                  height: 48,
                ),
                searchMode: false,
                searchBody: null,
                nearbyPanelVisible: false,
                nearbyPanelExpanded: false,
                nearbyPanel: const SizedBox(),
                nearbyLookupMessage: null,
                onCurrentLocationTap: _noop,
                child: const SizedBox(),
              ),
            ),
          ),
        ),
      );

      final topBar = tester.getRect(find.byKey(const Key('networkMapTopBar')));
      final banner = tester.getRect(find.byKey(const Key('chromeSizedBanner')));
      expect(topBar.height, heightOfRows(c.rows), reason: c.name);
      expect(banner.top, topBar.bottom, reason: c.name);
    }
  });

  testWidgets('top-bar route draft는 좌측 스왑·callback을 보존하고 지역 라벨을 노출하지 않는다', (
    tester,
  ) async {
    var swapCount = 0;
    var addCount = 0;
    var clearOriginCount = 0;
    var pickDestinationCount = 0;

    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 520,
          child: NetworkMapTopBarRouteDraft(
            draft: const RouteDraft(
              origin: RouteDraftStation(
                id: 'origin',
                nameKo: '서울',
                lineId: 'line-1',
                lineName: '1호선',
                lineColor: '#0052A4',
                stationCode: '133',
              ),
              destination: null,
              lastModifiedAt: null,
            ),
            showWaypointRow: false,
            onSwapOriginDestination: () => swapCount += 1,
            onOpenWaypointSlot: () => addCount += 1,
            onClearOrigin: () => clearOriginCount += 1,
            onClearDestination: _noop,
            onClearWaypoint: _noop,
            onReorderDraft: (_, _) {},
            onPickDestination: () => pickDestinationCount += 1,
            roleColorForSlot: (slot) => switch (slot) {
              RouteDraftSlot.origin => Colors.blue,
              RouteDraftSlot.waypoint => Colors.orange,
              RouteDraftSlot.destination => Colors.red,
            },
          ),
        ),
      ),
    );

    expect(
      find.byKey(const Key('networkMapRouteDraftOriginRow')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftDestinationRow')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftWaypointRow')),
      findsNothing,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsOneWidget,
    );
    expect(
      tester
          .widget<RouteRoleDot>(
            find.descendant(
              of: find.byKey(const Key('networkMapRouteDraftOriginRow')),
              matching: find.byType(RouteRoleDot),
            ),
          )
          .color,
      Colors.blue,
    );
    expect(find.text('출발역'), findsNothing);

    final draftSwapIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftSwapButton')),
        matching: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon &&
              w.assetPath == 'assets/icons/tabler/arrows-up-down.svg',
        ),
      ),
    );
    expect(
      draftSwapIcon.color,
      EasySubwayAccessibleColors.interactionOnPrimary,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftRegionLabel')),
      findsNothing,
    );
    expect(find.text('수도권'), findsNothing);
    final draftAddIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
        matching: find.byWidgetPredicate(
          (w) =>
              w is AppSvgIcon && w.assetPath == 'assets/icons/tabler/plus.svg',
        ),
      ),
    );
    expect(draftAddIcon.color, EasySubwayAccessibleColors.interactionOnPrimary);

    final semantics = tester.ensureSemantics();
    expect(find.bySemanticsLabel('지역: 수도권, 변경할 수 없음'), findsNothing);
    expect(find.byTooltip('출발역, 도착역 전환'), findsOneWidget);
    await tester.tap(find.byKey(const Key('networkMapRouteDraftSwapButton')));
    await tester.tap(find.byKey(const Key('networkMapRouteDraftAddWaypoint')));
    await tester.tap(find.byKey(const Key('networkMapRouteDraftClearOrigin')));
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftPickDestination')),
    );
    expect(swapCount, 1);
    expect(addCount, 1);
    expect(clearOriginCount, 1);
    expect(pickDestinationCount, 1);
    semantics.dispose();
  });

  testWidgets('top-bar route draft는 waypoint row와 reorder Semantics를 보존한다', (
    tester,
  ) async {
    var clearWaypointCount = 0;
    var pickWaypointCount = 0;
    final reorderPairs = <(RouteDraftSlot, RouteDraftSlot)>[];

    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 520,
          child: NetworkMapTopBarRouteDraft(
            draft: const RouteDraft(
              origin: RouteDraftStation(id: 'origin', nameKo: '서울'),
              waypoint: RouteDraftStation(id: 'waypoint', nameKo: '시청'),
              destination: null,
              lastModifiedAt: null,
            ),
            showWaypointRow: true,
            onOpenWaypointSlot: _noop,
            onClearOrigin: _noop,
            onClearDestination: _noop,
            onClearWaypoint: () => clearWaypointCount += 1,
            onReorderDraft: (from, to) => reorderPairs.add((from, to)),
            onPickWaypoint: () => pickWaypointCount += 1,
            roleColorForSlot: (_) => Colors.black,
          ),
        ),
      ),
    );

    final originRow = find.byKey(const Key('networkMapRouteDraftOriginRow'));
    expect(originRow, findsOneWidget);
    expect(
      find.byKey(const Key('networkMapRouteDraftWaypointRow')),
      findsOneWidget,
    );
    expect(
      find.byKey(const Key('networkMapRouteDraftAddWaypoint')),
      findsNothing,
    );
    await tester.tap(find.byKey(const Key('networkMapRouteDraftPickWaypoint')));
    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftClearWaypoint')),
    );
    expect(pickWaypointCount, 1);
    expect(clearWaypointCount, 1);

    final reorderSemantics = tester
        .widgetList<Semantics>(
          find.descendant(of: originRow, matching: find.byType(Semantics)),
        )
        .firstWhere(
          (widget) =>
              widget.properties.customSemanticsActions?.keys.any(
                (action) => action.label == '도착역으로 이동',
              ) ??
              false,
        );
    reorderSemantics.properties.customSemanticsActions!.entries
        .firstWhere((entry) => entry.key.label == '도착역으로 이동')
        .value();
    expect(reorderPairs, <(RouteDraftSlot, RouteDraftSlot)>[
      (RouteDraftSlot.origin, RouteDraftSlot.destination),
    ]);
  });

  testWidgets('bottom-ad banner는 공용 슬롯의 안전영역·identity를 보존한다', (tester) async {
    await tester.pumpWidget(
      _host(
        const NetworkMapBottomAdBanner(
          slot: AdBannerSlot(slotKey: Key('networkMapBottomAdBanner')),
        ),
      ),
    );

    final safeArea = tester.widget<SafeArea>(find.byType(SafeArea));
    expect(safeArea.top, isFalse);

    final slot = tester.widget<AdBannerSlot>(find.byType(AdBannerSlot));
    expect(slot.slotKey, const Key('networkMapBottomAdBanner'));
    expect(slot.height, kAdBannerSlotStandardHeight);
    expect(slot.showTopDivider, isTrue);
    expect(slot.child, isNull);
  });

  testWidgets('bottom-ad banner는 접힌 광고 슬롯이면 안전영역을 예약하지 않는다', (tester) async {
    await tester.pumpWidget(
      _host(
        const NetworkMapBottomAdBanner(
          slot: _CollapsedAdBannerSlot(
            slotKey: Key('networkMapBottomAdBanner'),
          ),
        ),
      ),
    );

    expect(find.byType(SafeArea), findsNothing);
    expect(tester.getSize(find.byType(NetworkMapBottomAdBanner)), Size.zero);
  });

  test('root는 direct owner만 소비하고 private compatibility surface가 없다', () {
    final root = File('lib/app/network_map_screen.dart').readAsStringSync();
    final owner = File(
      'lib/features/network_map/presentation/network_map_chrome_controls.dart',
    ).readAsStringSync();
    expect(
      root,
      contains(
        "import '../features/network_map/presentation/network_map_chrome_controls.dart';",
      ),
    );
    expect(root, contains('NetworkMapChrome('));
    expect(root, contains('NetworkMapBottomAdBanner('));
    expect(root, contains('NetworkMapTopBar('));
    expect(root, contains('slot: AdBannerSlot('));
    expect(root, isNot(contains('class _NetworkMapLookupToast')));
    expect(root, isNot(contains('class _NetworkMapCurrentLocationButton')));
    expect(root, isNot(contains('class _NetworkMapSearchField')));
    expect(root, isNot(contains('class _NetworkMapBottomAdBanner')));
    expect(root, isNot(contains('enum _RouteDraftFieldKind')));
    expect(root, isNot(contains('class _NetworkMapTopBarRouteDraft')));
    expect(root, isNot(contains('class _NetworkMapRouteDraftField')));
    expect(root, isNot(contains('class _NetworkMapTopBar')));
    expect(root, isNot(contains('class _NetworkMapChrome')));
    expect(root, isNot(contains('String _displayRegionName(')));
    expect(root, isNot(contains('NetworkMapSearchEntryButton(')));
    expect(root, isNot(contains('NetworkMapTopBarRouteDraft(')));
    expect(owner, contains('class NetworkMapChrome'));
    expect(owner, contains('NetworkMapLookupToast('));
    expect(owner, contains('NetworkMapCurrentLocationButton('));
    expect(owner, contains('class NetworkMapTopBar'));
    expect(owner, contains('NetworkMapSearchEntryButton('));
    expect(owner, contains('class NetworkMapTopBarRouteDraft'));
    expect(
      owner,
      contains("import '../../route_draft/domain/route_draft.dart';"),
    );
    expect(owner, isNot(contains('station_line_badges.dart')));
    expect(owner, isNot(contains('route_draft_controller.dart')));
    expect(owner, isNot(contains("import '../../../design_tokens.dart';")));
  });

  testWidgets('top-bar route draft는 큰 글씨 배율(2.0x)과 드래그 피드백에서도 overflow가 없다', (
    tester,
  ) async {
    await tester.pumpWidget(
      _host(
        MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(2.0)),
          child: SizedBox(
            width: 360,
            child: NetworkMapTopBarRouteDraft(
              draft: const RouteDraft(
                origin: RouteDraftStation(
                  id: 'origin',
                  nameKo: '동대문역사문화공원',
                  lineId: 'seoul-2',
                  lineName: '2호선',
                  lineColor: '#00A84D',
                ),
                destination: null,
                lastModifiedAt: null,
              ),
              showWaypointRow: false,
              onOpenWaypointSlot: _noop,
              onClearOrigin: _noop,
              onClearDestination: _noop,
              onClearWaypoint: _noop,
              onReorderDraft: (_, _) {},
              onPickOrigin: _noop,
              onPickDestination: _noop,
              roleColorForSlot: (_) => Colors.black,
            ),
          ),
        ),
      ),
    );

    expect(tester.takeException(), isNull);
    final originRow = find.byKey(const Key('networkMapRouteDraftOriginRow'));
    final backdropFinder = find.descendant(
      of: originRow,
      matching: find.byWidgetPredicate(
        (widget) =>
            widget is Container &&
            widget.decoration is BoxDecoration &&
            (widget.decoration! as BoxDecoration).color ==
                EasySubwayAccessibleColors.searchFieldSurface,
      ),
    );
    final originTextFinder = find.descendant(
      of: find.byKey(const Key('networkMapRouteDraftPickOrigin')),
      matching: find.byType(Text),
    );
    final backdropRect = tester.getRect(backdropFinder);
    final originTextRect = tester.getRect(originTextFinder);
    expect(backdropRect.top, lessThanOrEqualTo(originTextRect.top - 3.5));
    expect(
      backdropRect.bottom,
      greaterThanOrEqualTo(originTextRect.bottom + 3.5),
    );

    expect(
      find.byKey(const Key('networkMapRouteDraftRegionLabel')),
      findsNothing,
    );

    final gesture = await tester.startGesture(tester.getCenter(originRow));
    await tester.pump(const Duration(milliseconds: 600));
    await gesture.moveBy(const Offset(0, 48));
    await tester.pump();
    expect(tester.takeException(), isNull);
    await gesture.up();
    await tester.pumpAndSettle();
  });

  testWidgets('top-bar route draft는 도착역 지우기와 드래그 순서 변경을 전달한다', (tester) async {
    var clearedDestination = 0;
    final reordered = <(RouteDraftSlot, RouteDraftSlot)>[];

    await tester.pumpWidget(
      _host(
        SizedBox(
          width: 360,
          child: NetworkMapTopBarRouteDraft(
            draft: const RouteDraft(
              origin: RouteDraftStation(
                id: 'origin',
                nameKo: '강남',
                lineId: 'seoul-2',
                lineName: '2호선',
                lineColor: '#00A84D',
              ),
              destination: RouteDraftStation(
                id: 'destination',
                nameKo: '사당',
                lineId: 'seoul-2',
                lineName: '2호선',
                lineColor: '#00A84D',
              ),
              lastModifiedAt: null,
            ),
            showWaypointRow: false,
            onOpenWaypointSlot: _noop,
            onClearOrigin: _noop,
            onClearDestination: () => clearedDestination += 1,
            onClearWaypoint: _noop,
            onReorderDraft: (from, to) => reordered.add((from, to)),
            onPickOrigin: _noop,
            onPickDestination: _noop,
            roleColorForSlot: (_) => Colors.black,
          ),
        ),
      ),
    );

    await tester.tap(
      find.byKey(const Key('networkMapRouteDraftClearDestination')),
    );
    await tester.pump();
    expect(clearedDestination, 1);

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

    expect(reordered, [(RouteDraftSlot.origin, RouteDraftSlot.destination)]);
  });

  testWidgets(
    '하단 시스템 안전영역이 있으면 NetworkMapChrome이 지도 캔버스와 우하단 버튼·토스트를 내비게이션 바 위로 올린다',
    (tester) async {
      tester.view.physicalSize = const Size(390, 844);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      double? measuredBottom;
      Widget buildWithBottomPadding(
        double bottomPadding, {
        double bottomViewPadding = 0,
        bool reserveBottomSafeArea = false,
        bool nearbyPanelVisible = false,
      }) {
        return MaterialApp(
          home: MediaQuery(
            data: MediaQueryData(
              size: const Size(390, 844),
              padding: EdgeInsets.only(top: 24, bottom: bottomPadding),
              viewPadding: EdgeInsets.only(
                top: 24,
                bottom: bottomViewPadding > 0
                    ? bottomViewPadding
                    : bottomPadding,
              ),
            ),
            child: Scaffold(
              body: NetworkMapChrome(
                topBar: const SizedBox(height: 56),
                disruptionBanner: null,
                searchMode: false,
                searchBody: null,
                nearbyPanelVisible: nearbyPanelVisible,
                nearbyPanelExpanded: false,
                nearbyPanel: const SizedBox(height: 180),
                nearbyLookupMessage: '주변 역을 찾고 있어요',
                reserveBottomSafeArea: reserveBottomSafeArea,
                onCurrentLocationTap: _noop,
                onZoomIn: _noop,
                onZoomOut: _noop,
                child: Builder(
                  builder: (context) {
                    measuredBottom = NetworkMapObscuredBottom.of(context);
                    return const SizedBox.expand(
                      key: Key('safeAreaMapCanvasBody'),
                    );
                  },
                ),
              ),
            ),
          ),
        );
      }

      await tester.pumpWidget(buildWithBottomPadding(0));
      await tester.pumpAndSettle();
      final zeroMapBottom = tester
          .getBottomRight(find.byKey(const Key('safeAreaMapCanvasBody')))
          .dy;
      final zeroFabBottom = tester
          .getBottomRight(find.byKey(const Key('nearbyStationButton')))
          .dy;
      final zeroZoomBottom = tester
          .getBottomRight(find.byKey(const Key('networkMapZoomControls')))
          .dy;
      final zeroToastBottom = tester
          .getBottomRight(
            find.byKey(const Key('networkMapNearbyLookupMessage')),
          )
          .dy;
      expect(zeroMapBottom, 844);
      expect(measuredBottom, 0);

      await tester.pumpWidget(buildWithBottomPadding(48));
      await tester.pumpAndSettle();
      final paddedMapBottom = tester
          .getBottomRight(find.byKey(const Key('safeAreaMapCanvasBody')))
          .dy;
      final paddedFabBottom = tester
          .getBottomRight(find.byKey(const Key('nearbyStationButton')))
          .dy;
      final paddedZoomBottom = tester
          .getBottomRight(find.byKey(const Key('networkMapZoomControls')))
          .dy;
      final paddedToastBottom = tester
          .getBottomRight(
            find.byKey(const Key('networkMapNearbyLookupMessage')),
          )
          .dy;
      // 지도 본문 자체가 시스템 내비게이션 바 위(844 - 48 = 796)에서 끝나 역명이
      // 반투명 내비게이션 바 뒤로 깔리지 않고, obscuredBottom 이중 차감도 없다.
      expect(paddedMapBottom, 796);
      expect(measuredBottom, 0);
      expect(zeroFabBottom - paddedFabBottom, 48);
      expect(zeroZoomBottom - paddedZoomBottom, 48);
      expect(zeroToastBottom - paddedToastBottom, 48);

      // reserveBottomSafeArea가 켜지면 viewPadding.bottom(iOS 홈 인디케이터 34dp)도 보존한다.
      await tester.pumpWidget(
        buildWithBottomPadding(
          0,
          bottomViewPadding: 34,
          reserveBottomSafeArea: true,
        ),
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .getBottomRight(find.byKey(const Key('safeAreaMapCanvasBody')))
            .dy,
        810,
      );
      expect(measuredBottom, 0);
      expect(
        zeroFabBottom -
            tester
                .getBottomRight(find.byKey(const Key('nearbyStationButton')))
                .dy,
        34,
      );

      // 주변 역 패널이 열리면 패널 자체 SafeArea가 하단을 덮고 지도는 패널 높이를 obscuredBottom으로 받는다.
      await tester.pumpWidget(
        buildWithBottomPadding(48, nearbyPanelVisible: true),
      );
      await tester.pumpAndSettle();
      expect(
        tester
            .getBottomRight(find.byKey(const Key('safeAreaMapCanvasBody')))
            .dy,
        844,
      );
      expect(measuredBottom, 180);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('역 말풍선이 열려 hideFloatingControls가 켜지면 확대·현위치 버튼을 숨기고 패널은 유지한다', (
    tester,
  ) async {
    Widget build({required bool hideFloatingControls, required bool panel}) {
      return MaterialApp(
        home: MediaQuery(
          data: const MediaQueryData(
            size: Size(390, 844),
            padding: EdgeInsets.only(top: 24, bottom: 48),
            viewPadding: EdgeInsets.only(top: 24, bottom: 48),
          ),
          child: Scaffold(
            body: NetworkMapChrome(
              topBar: const SizedBox(height: 56),
              disruptionBanner: null,
              searchMode: false,
              searchBody: null,
              nearbyPanelVisible: panel,
              nearbyPanelExpanded: false,
              nearbyPanel: const SizedBox(
                key: Key('nearbyPanelProbe'),
                height: 180,
              ),
              nearbyLookupMessage: null,
              hideFloatingControls: hideFloatingControls,
              onCurrentLocationTap: _noop,
              onZoomIn: _noop,
              onZoomOut: _noop,
              child: const SizedBox.expand(),
            ),
          ),
        ),
      );
    }

    await tester.pumpWidget(build(hideFloatingControls: false, panel: true));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapZoomInButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyPanelProbe')), findsOneWidget);

    await tester.pumpWidget(build(hideFloatingControls: true, panel: true));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapZoomInButton')), findsNothing);
    expect(find.byKey(const Key('nearbyStationButton')), findsNothing);
    expect(find.byKey(const Key('nearbyPanelProbe')), findsOneWidget);

    await tester.pumpWidget(build(hideFloatingControls: true, panel: false));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapZoomInButton')), findsNothing);
    expect(find.byKey(const Key('nearbyStationButton')), findsNothing);

    await tester.pumpWidget(build(hideFloatingControls: false, panel: false));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('networkMapZoomInButton')), findsOneWidget);
    expect(find.byKey(const Key('nearbyStationButton')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}

void _noop() {}

/// 실기기 Android 16 비선형 배율 실측값(17sp: 1.0x=17.0, 1.3x=20.9, 1.5x=23.5)을
/// 재현한다. `scale(17)`이 임계값 이하로 낮아지는 회귀를 잡기 위한 테스트용 배율.
class _MeasuredAndroidTextScaler extends TextScaler {
  const _MeasuredAndroidTextScaler({
    required this.factor,
    this.scale16,
    required this.scale17,
  });

  final double factor;
  final double? scale16;
  final double scale17;

  @override
  double scale(double fontSize) {
    if (fontSize == 16 && scale16 != null) {
      return scale16!;
    }
    if (fontSize == 17) {
      return scale17;
    }
    return fontSize * factor;
  }

  @override
  double get textScaleFactor => factor;
}
