import 'dart:async';

import 'package:easysubway_mobile/core/l10n/app_localization_foundation.dart';
import 'package:easysubway_mobile/features/mobility_profile/mobility_profile_policy.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/easy_subway_app_fixture.dart';

const _pushedScreenKey = Key('localizationProbeScreen');

OnboardingState _completedOnboardingState() {
  return const OnboardingState.completed(
    result: OnboardingResult(
      preset: MobilityPreset.slow,
      preferences: OnboardingViewPreferences.defaults(),
    ),
  );
}

/// 앱 루트 navigator 위에 AppBar 화면을 올려 기본 뒤로가기 버튼을 만든다.
Future<BuildContext> _pumpPushedScreen(WidgetTester tester) async {
  final navigatorKey = GlobalKey<NavigatorState>();
  await tester.pumpWidget(
    buildEasySubwayTestApp(
      initialOnboardingState: _completedOnboardingState(),
      navigatorKey: navigatorKey,
    ),
  );
  await tester.pump();

  unawaited(
    navigatorKey.currentState!.push<void>(
      MaterialPageRoute<void>(
        builder: (_) => Scaffold(
          key: _pushedScreenKey,
          appBar: AppBar(title: const Text('probe')),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return tester.element(find.byKey(_pushedScreenKey));
}

void main() {
  testWidgets('MaterialApp은 4개 지원 로케일과 AppLocalizations delegate를 선언한다', (
    tester,
  ) async {
    await _pumpPushedScreen(tester);

    final app = tester.widget<MaterialApp>(find.byType(MaterialApp));
    expect(app.locale, const Locale('ko'));
    expect(app.supportedLocales, AppLocalePolicy.supportedLocales);
    expect(app.supportedLocales, const [
      Locale('ko'),
      Locale('en'),
      Locale('ja'),
      Locale('zh'),
    ]);
    expect(
      app.localizationsDelegates,
      containsAll(<LocalizationsDelegate<dynamic>>[
        AppLocalizations.delegate,
        ...GlobalMaterialLocalizations.delegates,
      ]),
    );
  });

  testWidgets('지원 언어 시스템 로케일이면 첫 실행부터 그 언어로 표시한다', (tester) async {
    for (final (locales, expectedLocale, backTooltip)
        in <(List<Locale>, Locale, String)>[
          (const [Locale('en', 'US')], const Locale('en'), 'Back'),
          (const [Locale('ja', 'JP')], const Locale('ja'), '戻る'),
          (const [Locale('zh', 'CN')], const Locale('zh'), '返回'),
          (const [Locale('ko', 'KR')], const Locale('ko'), '뒤로'),
        ]) {
      tester.platformDispatcher.localesTestValue = locales;
      final context = await _pumpPushedScreen(tester);
      expect(Localizations.localeOf(context), expectedLocale);
      expect(MaterialLocalizations.of(context).backButtonTooltip, backTooltip);
    }
    tester.platformDispatcher.localesTestValue = const [Locale('ko', 'KR')];
  });

  testWidgets('미지원 시스템 언어는 한국어로 폴백한다', (tester) async {
    tester.platformDispatcher.localesTestValue = const [Locale('fr', 'FR')];

    final context = await _pumpPushedScreen(tester);

    expect(Localizations.localeOf(context), const Locale('ko'));
    expect(MaterialLocalizations.of(context).backButtonTooltip, '뒤로');
    tester.platformDispatcher.localesTestValue = const [Locale('ko', 'KR')];
  });

  testWidgets('기본 한국어 로케일에서 뒤로가기 툴팁과 semantics 라벨이 한국어다', (tester) async {
    final semantics = tester.ensureSemantics();

    try {
      await _pumpPushedScreen(tester);

      expect(find.byTooltip('뒤로'), findsOneWidget);
      expect(
        tester.getSemantics(find.byTooltip('뒤로')),
        matchesSemantics(
          label: '뒤로',
          isButton: true,
          isEnabled: true,
          hasEnabledState: true,
          hasTapAction: true,
          hasFocusAction: true,
          isFocusable: true,
          tooltip: '뒤로',
        ),
      );
    } finally {
      semantics.dispose();
    }
  });
}
