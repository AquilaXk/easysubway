import 'package:easysubway_mobile/accessible_design.dart';
import 'package:easysubway_mobile/app/accessibility_theme.dart';
import 'package:easysubway_mobile/design_tokens.dart';
import 'package:easysubway_mobile/features/onboarding/onboarding.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
    '라이트 고대비 모드는 EasySubwayPalette와 EasySubwayTokens에 순흑 잉크·강한 테두리·고대비 프라이머리를 적용한다',
    (tester) async {
      late EasySubwayPalette palette;
      late EasySubwayTokens tokens;
      late ThemeData theme;

      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.light().copyWith(
            extensions: const <ThemeExtension<dynamic>>[
              EasySubwayTokens.light,
              EasySubwayPalette.light,
            ],
            filledButtonTheme: FilledButtonThemeData(
              style: FilledButton.styleFrom(),
            ),
            outlinedButtonTheme: OutlinedButtonThemeData(
              style: OutlinedButton.styleFrom(),
            ),
          ),
          home: OnboardingPreferenceScope(
            preferences: const OnboardingViewPreferences(
              highContrastEnabled: true,
            ),
            child: Builder(
              builder: (context) {
                palette = EasySubwayPalette.of(context);
                tokens = Theme.of(context).extension<EasySubwayTokens>()!;
                theme = Theme.of(context);
                return Scaffold(
                  body: Column(
                    children: [
                      FilledButton(onPressed: () {}, child: const Text('확인')),
                      OutlinedButton(onPressed: () {}, child: const Text('보조')),
                    ],
                  ),
                );
              },
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(palette.ink, EasySubwayAccessibleColors.highContrastText);
      expect(palette.line, EasySubwayAccessibleColors.highContrastText);
      expect(palette.surface, EasySubwayColorPrimitives.neutralWhite);
      expect(palette.scaffold, EasySubwayColorPrimitives.neutralWhite);
      expect(palette.accent, EasySubwayAccessibleColors.highContrastPrimary);
      expect(
        palette.accentPressed,
        EasySubwayAccessibleColors.highContrastText,
      );
      expect(palette.onPrimary, EasySubwayColorPrimitives.neutralWhite);
      expect(
        palette.topBarSurface,
        EasySubwayAccessibleColors.highContrastPrimary,
      );
      expect(palette.topBarForeground, EasySubwayColorPrimitives.neutralWhite);
      expect(
        palette.inkMuted,
        EasySubwayAccessibleColors.highContrastSecondary,
      );

      expect(tokens.ink, EasySubwayAccessibleColors.highContrastText);
      expect(tokens.line, EasySubwayAccessibleColors.highContrastText);
      expect(tokens.surface, EasySubwayColorPrimitives.neutralWhite);
      expect(tokens.accent, EasySubwayAccessibleColors.highContrastPrimary);

      final pressedBg = theme.filledButtonTheme.style?.backgroundColor?.resolve(
        {WidgetState.pressed},
      );
      expect(pressedBg, EasySubwayAccessibleColors.highContrastPrimary);
      final normalBg = theme.filledButtonTheme.style?.backgroundColor?.resolve(
        const <WidgetState>{},
      );
      expect(normalBg, isNull);
    },
  );

  testWidgets('다크 고대비 모드는 순흑 표면·순백 잉크·다크 고대비 프라이머리를 적용한다', (tester) async {
    late EasySubwayPalette palette;
    late EasySubwayTokens tokens;

    await tester.pumpWidget(
      MaterialApp(
        theme: ThemeData.dark(),
        home: OnboardingPreferenceScope(
          preferences: const OnboardingViewPreferences(
            highContrastEnabled: true,
          ),
          child: Builder(
            builder: (context) {
              palette = EasySubwayPalette.of(context);
              tokens = Theme.of(context).extension<EasySubwayTokens>()!;
              return const Scaffold(body: SizedBox.shrink());
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(palette.surface, EasySubwayAccessibleColors.highContrastText);
    expect(palette.ink, EasySubwayColorPrimitives.neutralWhite);
    expect(palette.accent, EasySubwayDarkColors.highContrastPrimary);
    expect(palette.accentPressed, EasySubwayDarkColors.highContrastPrimary);
    expect(palette.onPrimary, EasySubwayAccessibleColors.highContrastText);
    expect(palette.topBarSurface, EasySubwayAccessibleColors.highContrastText);
    expect(palette.topBarForeground, EasySubwayColorPrimitives.neutralWhite);
    expect(tokens.surface, EasySubwayAccessibleColors.highContrastText);
    expect(tokens.ink, EasySubwayColorPrimitives.neutralWhite);
  });

  test(
    'OnboardingViewPreferences는 레거시 largeTextEnabled/simpleViewEnabled JSON을 무해하게 읽고 간결히 직렬화한다',
    () {
      const prefs = OnboardingViewPreferences(highContrastEnabled: true);
      expect(prefs.toJson(), const {'highContrastEnabled': true});
      expect(
        prefs.copyWith(highContrastEnabled: false).highContrastEnabled,
        isFalse,
      );
      expect(prefs.copyWith().highContrastEnabled, isTrue);

      final decoded = OnboardingViewPreferences.fromJson(const {
        'largeTextEnabled': true,
        'simpleViewEnabled': true,
        'highContrastEnabled': true,
      });
      expect(decoded.highContrastEnabled, isTrue);

      expect(
        () => OnboardingViewPreferences.fromJson(const {
          'highContrastEnabled': 'bad',
        }),
        throwsFormatException,
      );
    },
  );
}
