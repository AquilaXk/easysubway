import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/accessibility_theme.dart';
import 'package:easysubway_mobile/app/app_components.dart';
import 'package:easysubway_mobile/app/easy_subway_family_app_bar.dart';
import 'package:easysubway_mobile/core/ui/app_svg_icon.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding_preferences.dart';
import 'package:easysubway_mobile/features/settings/presentation/journey_excluded_lines_screen.dart';
import 'package:easysubway_mobile/features/settings/presentation/transfer_walk_time_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  void expectColoredPageAppBar(
    WidgetTester tester, {
    required Finder appBarFinder,
    required String expectedTitle,
    required Key backButtonKey,
  }) {
    final appBar = tester.widget<AppBar>(appBarFinder);
    expect(appBar.toolbarHeight, 60);
    expect(appBar.backgroundColor, EasySubwayAccessibleColors.primary);
    expect(appBar.foregroundColor, EasySubwayAccessibleColors.onPrimary);
    expect(appBar.centerTitle, isFalse);
    expect(appBar.elevation, 0);
    expect(appBar.scrolledUnderElevation, 0);
    expect(appBar.titleTextStyle?.fontSize, 21);
    expect(appBar.titleTextStyle?.fontWeight, EasySubwayFontWeight.emphasis);
    expect(appBar.titleTextStyle?.letterSpacing, -0.3);
    expect(appBar.titleTextStyle?.color, EasySubwayAccessibleColors.onPrimary);
    expect(
      find.descendant(of: appBarFinder, matching: find.text(expectedTitle)),
      findsOneWidget,
    );

    final backIcon = tester.widget<AppSvgIcon>(
      find.descendant(
        of: find.byKey(backButtonKey),
        matching: find.byType(AppSvgIcon),
      ),
    );
    expect(backIcon.assetPath, 'assets/icons/tabler/arrow-left.svg');
    expect(backIcon.size, 26);
    expect(backIcon.color, EasySubwayAccessibleColors.onPrimary);
  }

  testWidgets(
    'easySubwayPageAppBar는 일반 모드에서 파란 브랜드 상단바 규격, 고대비 모드에서 테마 고대비 색을 따른다',
    (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              appBar: easySubwayPageAppBar(
                context,
                key: const Key('testPageAppBar'),
                title: '공지사항',
                dividerKey: const Key('testPageDivider'),
              ),
            ),
          ),
        ),
      );

      expectColoredPageAppBar(
        tester,
        appBarFinder: find.byKey(const Key('testPageAppBar')),
        expectedTitle: '공지사항',
        backButtonKey: const Key('easySubwayPageAppBarBack'),
      );
      expect(
        tester.widget<EasySubwayHeaderDivider>(
          find.byKey(const Key('testPageDivider')),
        ),
        isA<EasySubwayHeaderDivider>(),
      );

      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(highContrast: true),
            child: OnboardingPreferenceScope(
              preferences: const OnboardingViewPreferences(
                largeTextEnabled: false,
                highContrastEnabled: true,
                simpleViewEnabled: false,
              ),
              child: child!,
            ),
          ),
          home: Builder(
            builder: (context) => Scaffold(
              appBar: easySubwayPageAppBar(
                context,
                key: const Key('testPageAppBar'),
                title: '공지사항',
                dividerKey: const Key('testPageDivider'),
              ),
            ),
          ),
        ),
      );

      final hcAppBar = tester.widget<AppBar>(
        find.byKey(const Key('testPageAppBar')),
      );
      expect(hcAppBar.backgroundColor, Colors.white);
      expect(
        hcAppBar.foregroundColor,
        EasySubwayAccessibleColors.highContrastText,
      );
      expect(hcAppBar.toolbarHeight, 60);
      expect(hcAppBar.centerTitle, isFalse);
      final hcDivider = tester.widget<SizedBox>(
        find.byKey(const Key('testPageDivider')),
      );
      expect(
        (hcDivider.child! as ColoredBox).color,
        EasySubwayAccessibleColors.highContrastText,
      );
    },
  );

  testWidgets('EasySubwayFamilyAppBar와 easySubwayPageAppBar는 동일한 규격을 공유한다', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(appBar: EasySubwayFamilyAppBar(title: Text('시설 제보'))),
      ),
    );

    expectColoredPageAppBar(
      tester,
      appBarFinder: find.byType(AppBar),
      expectedTitle: '시설 제보',
      backButtonKey: const Key('easySubwayFamilyAppBarBack'),
    );
  });

  testWidgets('길찾기 제외 노선과 환승 도보 시간 화면도 좌측 정렬 색 있는 상단바 규격을 따른다', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: JourneyExcludedLinesScreen(
          excludedLineIds: const [],
          onChanged: (_) async => true,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expectColoredPageAppBar(
      tester,
      appBarFinder: find.byKey(const Key('journeyExcludedLinesAppBar')),
      expectedTitle: '길찾기 제외 노선',
      backButtonKey: const Key('journeyExcludedLinesBackButton'),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: TransferWalkTimeScreen(
          initialSpeedKmh: 4.0,
          onChanged: (_) async => true,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expectColoredPageAppBar(
      tester,
      appBarFinder: find.byKey(const Key('transferWalkTimeAppBar')),
      expectedTitle: '환승 도보 시간',
      backButtonKey: const Key('transferWalkTimeBackButton'),
    );
  });
}
