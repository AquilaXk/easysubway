import 'package:flutter/material.dart';

import '../accessible_design.dart';
import '../core/l10n/app_localization_foundation.dart';
import '../core/l10n/l10n.dart';
import '../core/ui/app_svg_icon.dart';
import '../features/favorites/favorite_facility.dart';

const mainPagePadding = EdgeInsets.fromLTRB(20, 20, 20, 32);
const mainListPagePadding = EdgeInsets.fromLTRB(17, 18, 17, 32);
const _appSectionTitlePadding = EdgeInsets.fromLTRB(1, 22, 1, 11);

const mainThemeControlRadius = BorderRadius.all(Radius.circular(8));

/// 앱 전역 색 있는 상단바(`origin/main` 설정 화면 기준) 규격을 생성하는 공용 AppBar.
///
/// - 일반 모드: [EasySubwayAccessibleColors.primary] 면, [EasySubwayAccessibleColors.onPrimary] 전경,
///   60dp 고정 높이, 좌측 정렬 21sp emphasis 제목, Tabler `arrow-left` 26dp 뒤로가기,
///   [EasySubwayHeaderDivider.mapChrome] 하단 구분선.
/// - 고대비 모드: [AppBarTheme]의 고대비 표면·전경과 1px [EasySubwayAccessibleColors.highContrastText] 구분선을 따른다.
///
/// 상단바는 스크롤에 따라 사라지지 않고 [Scaffold.appBar] 슬롯에 고정한다.
AppBar easySubwayPageAppBar(
  BuildContext context, {
  Key? key,
  required String title,
  Key? dividerKey,
  Key? backButtonKey,
  List<Widget>? actions,
  Widget? leading,
  bool showBackButton = true,
  bool backEnabled = true,
  VoidCallback? onBack,
}) {
  return buildEasySubwayColoredAppBar(
    context,
    key: key,
    titleText: title,
    dividerKey: dividerKey,
    backButtonKey: backButtonKey ?? const Key('easySubwayPageAppBarBack'),
    actions: actions,
    leading: leading,
    showBackButton: showBackButton,
    backEnabled: backEnabled,
    onBack: onBack,
  );
}

/// [easySubwayPageAppBar]와 [EasySubwayFamilyAppBar]가 공유하는 색 있는 상단바 빌더.
AppBar buildEasySubwayColoredAppBar(
  BuildContext context, {
  Key? key,
  String? titleText,
  Widget? titleWidget,
  Key? dividerKey,
  required Key backButtonKey,
  List<Widget>? actions,
  Widget? leading,
  bool showBackButton = true,
  bool backEnabled = true,
  VoidCallback? onBack,
  double toolbarHeight = 60,
}) {
  assert(titleText != null || titleWidget != null);
  final colors = EasySubwayPalette.of(context);
  final highContrast = MediaQuery.highContrastOf(context);
  final appBarTheme = Theme.of(context).appBarTheme;
  final backgroundColor = highContrast
      ? (appBarTheme.backgroundColor ?? colors.surface)
      : colors.topBarSurface;
  final foregroundColor = highContrast
      ? (appBarTheme.foregroundColor ?? colors.highContrastText)
      : colors.topBarForeground;
  final iconTheme = highContrast
      ? (appBarTheme.iconTheme ??
            IconThemeData(color: foregroundColor, size: 26))
      : IconThemeData(color: colors.topBarForeground, size: 26);
  final actionsIconTheme = highContrast
      ? (appBarTheme.actionsIconTheme ??
            IconThemeData(color: foregroundColor, size: 26))
      : IconThemeData(color: colors.topBarForeground, size: 26);
  final fallbackTitleStyle = Theme.of(context).textTheme.titleLarge?.copyWith(
    fontSize: EasySubwayTypography.titleLarge,
    fontWeight: EasySubwayFontWeight.emphasis,
    letterSpacing: -0.3,
  );
  final titleTextStyle =
      (appBarTheme.titleTextStyle ?? fallbackTitleStyle)?.copyWith(
        color: foregroundColor,
      ) ??
      TextStyle(
        color: foregroundColor,
        fontSize: EasySubwayTypography.titleLarge,
        fontWeight: EasySubwayFontWeight.emphasis,
        letterSpacing: -0.3,
      );

  final Widget? resolvedLeading = !showBackButton
      ? null
      : leading ??
            IconButton(
              key: backButtonKey,
              tooltip: context.l10n.commonBack,
              onPressed: backEnabled
                  ? (onBack ?? () => Navigator.of(context).maybePop())
                  : null,
              style: IconButton.styleFrom(
                minimumSize: const Size.square(EasySubwayTouchTarget.general),
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                padding: EdgeInsets.zero,
              ),
              icon: AppSvgIcon.tabler(
                'arrow-left',
                size: 26,
                color: iconTheme.color ?? foregroundColor,
              ),
            );

  return AppBar(
    key: key,
    title: titleWidget ?? Text(titleText!, style: titleTextStyle),
    toolbarHeight: toolbarHeight,
    backgroundColor: backgroundColor,
    foregroundColor: foregroundColor,
    iconTheme: iconTheme,
    actionsIconTheme: actionsIconTheme,
    titleTextStyle: titleTextStyle,
    surfaceTintColor: Colors.transparent,
    elevation: 0,
    scrolledUnderElevation: 0,
    centerTitle: false,
    automaticallyImplyLeading: false,
    leading: resolvedLeading,
    actions: actions,
    flexibleSpace: Align(
      alignment: Alignment.bottomCenter,
      child: highContrast
          ? SizedBox(
              key: dividerKey,
              height: 1,
              width: double.infinity,
              child: ColoredBox(color: colors.highContrastText),
            )
          : EasySubwayHeaderDivider.mapChrome(key: dividerKey),
    ),
  );
}

class AppSectionTitle extends StatelessWidget {
  const AppSectionTitle({required this.title, super.key});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: _appSectionTitlePadding,
      child: Text(
        title,
        style: Theme.of(context).textTheme.titleMedium?.copyWith(
          fontWeight: EasySubwayFontWeight.emphasis,
          color: EasySubwayPalette.of(context).text,
          height: 1.2,
        ),
      ),
    );
  }
}

/// 참조 앱 빈 상태 실측 규격(아이콘 36dp·선 굵기 1.42dp, 간격 12dp, 14sp regular,
/// 상단바 하단 기준 124dp 오프셋, 단일 문구)을 공용으로 쓰는 빈 상태 뷰.
///
/// 설명조 부제를 구조적으로 받지 않는다.
class EasySubwayEmptyState extends StatelessWidget {
  const EasySubwayEmptyState({
    required this.svgAssetPath,
    required this.message,
    this.iconKey,
    this.contentKey,
    super.key,
  });

  // 실측 기준값(SM-A175N, 450dpi, 1dp=2.8125px): 참조 앱 빈 상태 아이콘 101px(35.9dp),
  // 아이콘-텍스트 간격 34px(12.1dp), 텍스트 글리프 높이 35px(14sp regular),
  // 상단바 하단(y=238)→아이콘 상단(y=587) 349px(124.1dp).
  static const iconSize = 36.0;
  static const iconTextGap = 12.0;
  static const topOffset = 124.0;
  static const fontSize = EasySubwayTypography.bodySmall;

  final String svgAssetPath;
  final String message;
  final Key? iconKey;
  final Key? contentKey;

  @override
  Widget build(BuildContext context) {
    final tone = EasySubwayPalette.of(context).mutedText;
    return Align(
      key: contentKey,
      alignment: Alignment.topCenter,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, topOffset, 24, 24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AppSvgIcon(svgAssetPath, key: iconKey, size: iconSize, color: tone),
            const SizedBox(height: iconTextGap),
            Text(
              message,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: tone,
                fontSize: fontSize,
                fontWeight: EasySubwayFontWeight.regular,
                height: 1.35,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

bool isFacilityAlert(FavoriteFacility facility) {
  return facility.needsAttention;
}

class HomeStateCard extends StatelessWidget {
  const HomeStateCard({
    this.icon,
    this.svgIconName,
    required this.title,
    required this.subtitle,
    this.actionLabel,
    this.actionSemanticsLabel,
    this.onAction,
    super.key,
  }) : assert(icon != null || svgIconName != null);

  final IconData? icon;
  final String? svgIconName;
  final String title;
  final String subtitle;
  final String? actionLabel;

  /// 같은 화면에 다시 시도 버튼이 여럿일 때 스크린리더가 구분하도록 버튼에 붙이는 라벨.
  final String? actionSemanticsLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final actionLabel = this.actionLabel;
    final actionSemanticsLabel = this.actionSemanticsLabel;
    return AppCard(
      showBorder: true,
      child: AccessibleStateCard(
        icon: icon,
        svgIconName: svgIconName,
        title: title,
        subtitle: subtitle,
        actions: [
          if (actionLabel != null && onAction != null)
            OutlinedButton.icon(
              onPressed: onAction,
              icon: const AppSvgIcon.tabler('refresh', size: 18),
              label: actionSemanticsLabel == null
                  ? Text(actionLabel)
                  : Semantics(
                      label: actionSemanticsLabel,
                      excludeSemantics: true,
                      child: Text(actionLabel),
                    ),
            ),
        ],
      ),
    );
  }
}

class AppCard extends StatelessWidget {
  const AppCard({
    required this.child,
    this.backgroundColor,
    this.borderColor,
    this.showBorder = true,
    super.key,
  });

  final Widget child;
  final Color? backgroundColor;
  final Color? borderColor;
  final bool showBorder;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    // 최소 그림자 원칙: 그림자 대신 얇은 보더로 카드를 구분한다.
    return Card(
      margin: EdgeInsets.zero,
      color: backgroundColor ?? colors.surface,
      elevation: 0,
      shadowColor: colors.cardShadow,
      shape: RoundedRectangleBorder(
        side: showBorder
            ? BorderSide(color: borderColor ?? colors.line)
            : BorderSide.none,
        borderRadius: BorderRadius.circular(8),
      ),
      clipBehavior: Clip.antiAlias,
      child: Padding(padding: const EdgeInsets.all(16), child: child),
    );
  }
}

class AppInfoRow extends StatelessWidget {
  const AppInfoRow({
    this.icon,
    this.svgIconName,
    required this.iconColor,
    required this.title,
    this.subtitle,
    super.key,
  }) : assert(icon != null || svgIconName != null);

  final IconData? icon;
  final String? svgIconName;
  final Color iconColor;
  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final subtitle = this.subtitle;
    final leading = SizedBox(
      width: 32,
      height: 32,
      child: Center(
        child: svgIconName != null
            ? AppSvgIcon.tabler(svgIconName!, color: iconColor, size: 22)
            : Icon(icon, color: iconColor, size: 22),
      ),
    );
    final content = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: TextStyle(
            color: EasySubwayPalette.of(context).text,
            fontSize: EasySubwayTypography.body,
            fontWeight: EasySubwayFontWeight.emphasis,
            height: 1.25,
          ),
        ),
        if (subtitle != null && subtitle.isNotEmpty) ...[
          const SizedBox(height: 3),
          Text(
            subtitle,
            style: TextStyle(
              color: EasySubwayPalette.of(context).mutedText,
              fontSize: EasySubwayTypography.caption,
              fontWeight: EasySubwayFontWeight.regular,
              height: 1.4,
            ),
          ),
        ],
      ],
    );
    return Row(
      children: [
        leading,
        const SizedBox(width: 12),
        Expanded(child: content),
      ],
    );
  }
}

class FeatureTile extends StatelessWidget {
  const FeatureTile({
    required this.icon,
    required this.title,
    required this.semanticLabel,
    super.key,
  });

  final IconData icon;
  final String title;
  final String semanticLabel;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;

    return MergeSemantics(
      child: Semantics(
        label: semanticLabel,
        child: ExcludeSemantics(
          child: Card(
            margin: const EdgeInsets.only(bottom: 12),
            color: EasySubwayPalette.of(context).surfaceDefault,
            elevation: 0,
            shape: RoundedRectangleBorder(
              borderRadius: mainThemeControlRadius,
              side: BorderSide(color: EasySubwayPalette.of(context).line),
            ),
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Icon(icon, color: colorScheme.primary, size: 32),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Text(
                      title,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayPalette.of(context).text,
                        height: 1.35,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 앱 기본 폴백 로케일과 지원 로케일 계약.
const appLocale = Locale('ko', 'KR');
const appDefaultLocale = Locale('ko');
const appSupportedLocales = AppLocalePolicy.supportedLocales;
const appLocalizationsDelegates = AppLocalizations.localizationsDelegates;
