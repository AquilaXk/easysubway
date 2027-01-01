import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/easy_subway_app_fixture.dart';

/// 비한국어 로케일에서 주요 화면의 보이는 문구와 접근성 라벨에 한글이 새지 않는지
/// 훑는다. 한국어 로케일은 같은 수집기가 한글을 실제로 잡는지 확인하는 대조군이다.
final _hangul = RegExp('[가-힣]');

const _menuScreens = <String>[
  'networkMapMenuStationSearchButton',
  'networkMapMenuTrainSearchButton',
  'networkMapMenuSavedButton',
  'networkMapMenuNotificationsButton',
  'networkMapMenuSettingsButton',
];

const _backTooltips = <String, String>{
  'ko': '뒤로',
  'en': 'Back',
  'ja': '戻る',
  'zh': '返回',
};

Set<String> _collectHangul(WidgetTester tester) {
  final found = <String>{};
  void visit(SemanticsNode node) {
    final data = node.getSemanticsData();
    for (final text in [data.label, data.tooltip, data.hint, data.value]) {
      if (_hangul.hasMatch(text)) {
        found.add('semantics: $text');
      }
    }
    node.visitChildren((child) {
      visit(child);
      return true;
    });
  }

  final root =
      tester.binding.rootPipelineOwner.semanticsOwner?.rootSemanticsNode;
  if (root != null) {
    visit(root);
  }
  for (final richText in tester.widgetList<RichText>(find.byType(RichText))) {
    final text = richText.text.toPlainText();
    if (_hangul.hasMatch(text)) {
      found.add('text: $text');
    }
  }
  return found;
}

Future<void> _tapKey(WidgetTester tester, String key) async {
  final finder = find.byKey(Key(key));
  expect(finder, findsWidgets, reason: '$key 위젯이 있어야 한다');
  await tester.ensureVisible(finder.first);
  await tester.tap(finder.first, warnIfMissed: false);
  await tester.pumpAndSettle(const Duration(milliseconds: 100));
}

Future<Map<String, Set<String>>> _sweep(
  WidgetTester tester,
  Locale locale,
) async {
  tester.view.physicalSize = const Size(1080, 2400);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  tester.platformDispatcher.localesTestValue = [locale];
  addTearDown(tester.platformDispatcher.clearLocalesTestValue);

  await tester.pumpWidget(
    buildEasySubwayTestApp(
      initialOnboardingState: const OnboardingState.completed(
        result: OnboardingResult(
          preset: MobilityPreset.slow,
          preferences: OnboardingViewPreferences.defaults(),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle(const Duration(milliseconds: 100));

  final result = <String, Set<String>>{'home': _collectHangul(tester)};
  final back = find.byTooltip(_backTooltips[locale.languageCode]!);
  for (final screen in _menuScreens) {
    await _tapKey(tester, 'networkMapMenuButton');
    await _tapKey(tester, screen);
    final found = _collectHangul(tester);
    final scrollable = find.byType(Scrollable);
    if (scrollable.evaluate().isNotEmpty) {
      for (var i = 0; i < 6; i++) {
        await tester.drag(scrollable.first, const Offset(0, -600));
        await tester.pump(const Duration(milliseconds: 100));
        found.addAll(_collectHangul(tester));
      }
    }
    result[screen] = found;
    for (var i = 0; i < 3; i++) {
      if (find.byKey(const Key('networkMapMenuButton')).evaluate().isNotEmpty) {
        break;
      }
      expect(back, findsWidgets, reason: '$screen 화면에서 돌아갈 수 있어야 한다');
      await tester.tap(back.first, warnIfMissed: false);
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
    }
  }
  return result;
}

void main() {
  for (final locale in const [
    Locale('en', 'US'),
    Locale('ja', 'JP'),
    Locale('zh', 'CN'),
  ]) {
    testWidgets('${locale.languageCode} 로케일 주요 화면에 한글 문구가 새지 않는다', (
      tester,
    ) async {
      final semantics = tester.ensureSemantics();
      try {
        final leaks = await _sweep(tester, locale);
        expect(
          {for (final entry in leaks.entries) entry.key: entry.value.toList()},
          {for (final key in leaks.keys) key: <String>[]},
        );
      } finally {
        semantics.dispose();
      }
    });
  }

  testWidgets('대조군: 한국어 로케일에서는 같은 수집기가 한글을 잡는다', (tester) async {
    final semantics = tester.ensureSemantics();
    try {
      final result = await _sweep(tester, const Locale('ko', 'KR'));
      final total = result.values.fold<int>(0, (sum, set) => sum + set.length);
      expect(total, greaterThan(0));
    } finally {
      semantics.dispose();
    }
  });
}
