import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../accessible_design.dart';
import '../design_tokens.dart';
import '../features/onboarding/onboarding.dart';

class OnboardingPreferenceScope extends StatelessWidget {
  const OnboardingPreferenceScope({
    required this.preferences,
    required this.child,
    this.applyPlatformBoldText = true,
    super.key,
  });

  final OnboardingViewPreferences preferences;
  final Widget child;
  final bool applyPlatformBoldText;

  @override
  Widget build(BuildContext context) {
    final mediaQuery = MediaQuery.of(context);
    final preferenceTheme = _themeForPreferences(
      Theme.of(context),
      preferences,
    );

    return MediaQuery(
      data: mediaQuery.copyWith(
        highContrast:
            preferences.highContrastEnabled || mediaQuery.highContrast,
      ),
      child: Theme(
        data: applyPlatformBoldText
            ? _themeForPlatformAccessibility(preferenceTheme, mediaQuery)
            : preferenceTheme,
        child: child,
      ),
    );
  }
}

ThemeData _themeForPreferences(
  ThemeData baseTheme,
  OnboardingViewPreferences preferences,
) {
  if (!preferences.highContrastEnabled) {
    return baseTheme;
  }

  final isDark = baseTheme.brightness == Brightness.dark;
  final basePalette =
      baseTheme.extension<EasySubwayPalette>() ??
      (isDark ? EasySubwayPalette.dark : EasySubwayPalette.light);
  const white = EasySubwayColorPrimitives.neutralWhite;
  const black = EasySubwayAccessibleColors.highContrastText;
  final surface = isDark ? black : white;
  final ink = isDark ? white : black;
  final secondary = isDark
      ? EasySubwayDarkColors.highContrastSecondary
      : EasySubwayAccessibleColors.highContrastSecondary;
  final primary = isDark
      ? EasySubwayDarkColors.highContrastPrimary
      : EasySubwayAccessibleColors.highContrastPrimary;
  final onPrimary = isDark ? black : white;
  // 라이트 고대비는 기존 화면 토큰(흰 표면·연회색 스캐폴드)을 유지하고,
  // 다크 고대비만 검은 표면·흰 잉크로 뒤집는다.
  final palette = isDark
      ? basePalette.copyWith(
          ink: ink,
          inkSecondary: ink,
          inkMuted: secondary,
          line: ink,
          surface: surface,
          scaffold: surface,
          accent: primary,
          accentPressed: primary,
          onPrimary: onPrimary,
          onLine: white,
          surfaceSubtle: surface,
          surfaceBrandChrome: surface,
          surfaceBrand: surface,
          surfaceBrandStrong: surface,
          surfaceSignature: surface,
          interactionSecondarySurface: surface,
          interactionSecondaryBorder: ink,
          interactionOnBrand: primary,
          interactionOnSignatureBorder: primary,
          focusDefault: primary,
          focusOnSignature: primary,
          decorativeDivider: ink,
          topBarSurface: surface,
          topBarForeground: ink,
          highContrastText: ink,
          highContrastPrimary: primary,
          highContrastSecondary: secondary,
        )
      : basePalette;
  final colorScheme = baseTheme.colorScheme.copyWith(
    brightness: isDark ? Brightness.dark : Brightness.light,
    primary: primary,
    onPrimary: onPrimary,
    secondary: secondary,
    onSecondary: isDark ? black : white,
    surface: surface,
    onSurface: ink,
    outline: ink,
    outlineVariant: ink,
    error: basePalette.danger,
    onError: onPrimary,
    errorContainer: basePalette.statusDangerSurface,
    onErrorContainer: basePalette.danger,
  );

  return baseTheme.copyWith(
    colorScheme: colorScheme,
    extensions: [
      baseTheme.extension<EasySubwayTokens>() ??
          (isDark ? EasySubwayTokens.dark : EasySubwayTokens.light),
      palette,
    ],
    scaffoldBackgroundColor: surface,
    appBarTheme: baseTheme.appBarTheme.copyWith(
      backgroundColor: surface,
      foregroundColor: ink,
      iconTheme: IconThemeData(color: ink, size: 26),
      actionsIconTheme: IconThemeData(color: ink, size: 26),
      titleTextStyle: baseTheme.appBarTheme.titleTextStyle?.copyWith(
        color: ink,
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: baseTheme.filledButtonTheme.style?.copyWith(
        backgroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.pressed) ? primary : null,
        ),
      ),
    ),
    // 보조 버튼이 중립 보더로 바뀌었으므로 고대비에서 보더·텍스트 대비를 보정.
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: baseTheme.outlinedButtonTheme.style?.copyWith(
        foregroundColor: WidgetStatePropertyAll(primary),
        side: WidgetStatePropertyAll(BorderSide(color: ink, width: 1.5)),
      ),
    ),
  );
}

ThemeData _themeForPlatformAccessibility(
  ThemeData baseTheme,
  MediaQueryData mediaQuery,
) {
  if (!mediaQuery.boldText) {
    return baseTheme;
  }

  return baseTheme.copyWith(
    textTheme: _boldTextTheme(baseTheme.textTheme),
    primaryTextTheme: _boldTextTheme(baseTheme.primaryTextTheme),
    appBarTheme: baseTheme.appBarTheme.copyWith(
      titleTextStyle: _boldTextStyle(baseTheme.appBarTheme.titleTextStyle),
      toolbarTextStyle: _boldTextStyle(baseTheme.appBarTheme.toolbarTextStyle),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: _boldButtonTextStyle(baseTheme.filledButtonTheme.style),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: _boldButtonTextStyle(baseTheme.outlinedButtonTheme.style),
    ),
    textButtonTheme: TextButtonThemeData(
      style: _boldButtonTextStyle(baseTheme.textButtonTheme.style),
    ),
  );
}

TextTheme _boldTextTheme(TextTheme textTheme) {
  return textTheme.copyWith(
    displayLarge: _boldTextStyle(textTheme.displayLarge),
    displayMedium: _boldTextStyle(textTheme.displayMedium),
    displaySmall: _boldTextStyle(textTheme.displaySmall),
    headlineLarge: _boldTextStyle(textTheme.headlineLarge),
    headlineMedium: _boldTextStyle(textTheme.headlineMedium),
    headlineSmall: _boldTextStyle(textTheme.headlineSmall),
    titleLarge: _boldTextStyle(textTheme.titleLarge),
    titleMedium: _boldTextStyle(textTheme.titleMedium),
    titleSmall: _boldTextStyle(textTheme.titleSmall),
    bodyLarge: _boldTextStyle(textTheme.bodyLarge),
    bodyMedium: _boldTextStyle(textTheme.bodyMedium),
    bodySmall: _boldTextStyle(textTheme.bodySmall),
    labelLarge: _boldTextStyle(textTheme.labelLarge),
    labelMedium: _boldTextStyle(textTheme.labelMedium),
    labelSmall: _boldTextStyle(textTheme.labelSmall),
  );
}

ButtonStyle _boldButtonTextStyle(ButtonStyle? baseStyle) {
  return (baseStyle ?? const ButtonStyle()).copyWith(
    textStyle: WidgetStateProperty.resolveWith((states) {
      return _boldTextStyle(baseStyle?.textStyle?.resolve(states));
    }),
  );
}

TextStyle _boldTextStyle(TextStyle? style) {
  final currentWeight = style?.fontWeight ?? FontWeight.w400;
  final currentIndex = FontWeight.values.indexOf(currentWeight);
  final minimumBoldIndex = FontWeight.values.indexOf(FontWeight.w700);
  final nextIndex = math.min(
    FontWeight.values.length - 1,
    math.max(currentIndex + 2, minimumBoldIndex),
  );
  return (style ?? const TextStyle()).copyWith(
    fontWeight: FontWeight.values[nextIndex],
  );
}
