part of 'easy_subway_app.dart';

ThemeData _buildEasySubwayTheme({Brightness brightness = Brightness.light}) {
  final isDark = brightness == Brightness.dark;
  final palette = isDark ? EasySubwayPalette.dark : EasySubwayPalette.light;
  final tokens = isDark ? EasySubwayTokens.dark : EasySubwayTokens.light;
  final baseTextTheme = easySubwayTextTheme(
    ThemeData(brightness: brightness, useMaterial3: true).textTheme,
  );

  return ThemeData(
    brightness: brightness,
    // fromSeed 파생색 대신 시그니처 역할색을 명시해 JSON 색 계약을 유지한다.
    colorScheme:
        ColorScheme.fromSeed(
          seedColor: palette.accent,
          brightness: brightness,
        ).copyWith(
          primary: palette.accent,
          onPrimary: palette.onPrimary,
          secondary: palette.interactionSecondarySurface,
          onSecondary: palette.interactionOnBrand,
          secondaryContainer: palette.interactionSecondaryPressedSurface,
          onSecondaryContainer: palette.interactionOnBrand,
          surface: palette.surface,
          onSurface: palette.ink,
          onSurfaceVariant: palette.inkSecondary,
          outline: palette.interactionSecondaryBorder,
          outlineVariant: palette.line,
          error: palette.danger,
          onError: isDark
              ? palette.onPrimary
              : EasySubwayAccessibleColors.interactionOnPrimary,
          errorContainer: palette.statusDangerSurface,
          onErrorContainer: palette.danger,
          surfaceContainerLowest: palette.surface,
          surfaceContainerLow: palette.surface,
          surfaceContainer: palette.surface,
          surfaceContainerHigh: palette.surfaceSubtle,
          surfaceContainerHighest: palette.surfaceSubtle,
        ),
    extensions: [tokens, palette],
    textTheme: baseTextTheme,
    scaffoldBackgroundColor: palette.scaffold,
    // 기본 대화상자 배경은 보랏빛 톤이라 그 위 primary 글자 버튼이 대비
    // 4.5:1에 못 미친다. 앱의 표면 토큰으로 맞춘다(#469).
    dialogTheme: DialogThemeData(
      backgroundColor: palette.surface,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(borderRadius: mainThemeControlRadius),
    ),
    appBarTheme: AppBarTheme(
      centerTitle: false,
      toolbarHeight: 60,
      backgroundColor: palette.topBarSurface,
      foregroundColor: palette.topBarForeground,
      surfaceTintColor: Colors.transparent,
      scrolledUnderElevation: 0,
      elevation: 0,
      iconTheme: IconThemeData(color: palette.topBarForeground, size: 26),
      actionsIconTheme: IconThemeData(
        color: palette.topBarForeground,
        size: 26,
      ),
      titleTextStyle: baseTextTheme.titleLarge?.copyWith(
        color: palette.topBarForeground,
        fontSize: EasySubwayTypography.titleLarge,
        fontWeight: EasySubwayFontWeight.emphasis,
        letterSpacing: -0.3,
      ),
    ),
    // 주 행동(채움)만 강하게: 높이 60, 진한 채움.
    filledButtonTheme: FilledButtonThemeData(
      style:
          FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(EasySubwayTouchTarget.primary),
            shape: const RoundedRectangleBorder(
              borderRadius: mainThemeControlRadius,
            ),
            textStyle: baseTextTheme.labelLarge?.copyWith(
              fontSize: EasySubwayTypography.title,
              fontWeight: EasySubwayFontWeight.emphasis,
            ),
          ).copyWith(
            backgroundColor: WidgetStateProperty.resolveWith(
              (states) => states.contains(WidgetState.pressed)
                  ? palette.accentPressed
                  : null,
            ),
          ),
    ),
    // 보조 행동은 조용하게: 중립 얇은 보더(line 토큰) + primary 텍스트,
    // 높이는 접근성 최소(56). 고대비 대비는 _themeForPreferences에서 보정.
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(EasySubwayTouchTarget.general),
        foregroundColor: palette.interactionOnBrand,
        side: BorderSide(color: palette.interactionSecondaryBorder, width: 1.5),
        shape: const RoundedRectangleBorder(
          borderRadius: mainThemeControlRadius,
        ),
        textStyle: baseTextTheme.labelLarge?.copyWith(
          fontSize: EasySubwayTypography.section,
          fontWeight: EasySubwayFontWeight.regular,
        ),
      ),
    ),
    useMaterial3: true,
  );
}

class EasySubwayScrollBehavior extends MaterialScrollBehavior {
  const EasySubwayScrollBehavior();

  @override
  Widget buildOverscrollIndicator(
    BuildContext context,
    Widget child,
    ScrollableDetails details,
  ) {
    return child;
  }
}

/// 앱 시작 시 온보딩 상태를 복원하는 짧은 구간에 보여주는 화면.
///
/// 예전에는 흰 배경 + 스피너만 떠서 네이티브 스플래시(브랜드)에서 홈으로 가는
/// 사이에 흰 화면이 튀어 첫인상을 해쳤다(#1785). 그래서 브랜드 색(당시 파랑)과
/// 앱 이름을 그대로 잇는 풀스크린 화면을 넣었었다. 이후 #1915에서 색 체계가
/// 파랑에서 차콜로 바뀌면서, 이 풀스크린 화면 자체가 "흰 네이티브 스플래시 →
/// 차콜 화면 → 흰 홈 화면" 순으로 색이 튀는 새로운 플래시 버그가 되었다.
///
/// 지금은 화면을 홈/네이티브 스플래시와 동일한 흰 배경으로 맞추고, 복원이
/// 매우 빠르게 끝나는 일반적인 경우에는 아무 시각 요소도 그리지 않아
/// 지각적으로(perceptually) 아예 보이지 않도록 한다. 복원이 드물게 느려질
/// 때만(300ms 초과) 작은 스피너를 표시해 사용자가 대기 상태를 인지하게 한다.
/// 스크린리더용 안내(Semantics)는 시각 스피너와 무관하게 위젯 빌드 즉시
/// 트리에 존재한다.
class _StartupLoadingScreen extends StatefulWidget {
  const _StartupLoadingScreen();

  @override
  State<_StartupLoadingScreen> createState() => _StartupLoadingScreenState();
}

class _StartupLoadingScreenState extends State<_StartupLoadingScreen> {
  static const _spinnerDelay = Duration(milliseconds: 300);

  Timer? _spinnerDelayTimer;
  bool _showSpinner = false;

  @override
  void initState() {
    super.initState();
    _spinnerDelayTimer = Timer(_spinnerDelay, () {
      if (!mounted) {
        return;
      }
      setState(() {
        _showSpinner = true;
      });
    });
  }

  @override
  void dispose() {
    _spinnerDelayTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    return Scaffold(
      key: const Key('startupLoadingScreen'),
      backgroundColor: colors.surface,
      body: SafeArea(
        child: Center(
          child: Semantics(
            label: context.l10n.startupLoadingLabel,
            liveRegion: true,
            child: ExcludeSemantics(
              child: SizedBox(
                width: 26,
                height: 26,
                child: _showSpinner
                    ? CircularProgressIndicator(
                        strokeWidth: 2.5,
                        valueColor: AlwaysStoppedAnimation<Color>(
                          colors.inkMuted,
                        ),
                      )
                    : null,
              ),
            ),
          ),
        ),
      ),
    );
  }
}
