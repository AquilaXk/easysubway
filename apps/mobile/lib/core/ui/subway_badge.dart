import 'package:flutter/widgets.dart';

import '../../accessible_design.dart';
import '../../design_tokens.dart';
import 'app_svg_icon.dart';

/// 상태·우선순위·환승 정보를 간결하게 표시하는 시맨틱 배지.
enum _SubwayBadgeTone { neutral, primary, good, warn, danger }

class SubwayBadge extends StatelessWidget {
  const SubwayBadge({
    super.key,
    required this.label,
    this.iconName,
    this.backgroundColor,
    this.foregroundColor,
    this.borderColor,
    this.padding = const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    this.fontSize = EasySubwayTypography.caption,
    this.iconSize = 14,
  }) : _tone = _SubwayBadgeTone.neutral;

  const SubwayBadge.primary({
    super.key,
    required this.label,
    this.iconName,
    this.padding = const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    this.fontSize = EasySubwayTypography.caption,
    this.iconSize = 14,
  }) : backgroundColor = null,
       foregroundColor = null,
       borderColor = null,
       _tone = _SubwayBadgeTone.primary;

  const SubwayBadge.good({
    super.key,
    required this.label,
    this.iconName,
    this.padding = const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    this.fontSize = EasySubwayTypography.caption,
    this.iconSize = 14,
  }) : backgroundColor = null,
       foregroundColor = null,
       borderColor = null,
       _tone = _SubwayBadgeTone.good;

  const SubwayBadge.warn({
    super.key,
    required this.label,
    this.iconName,
    this.padding = const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    this.fontSize = EasySubwayTypography.caption,
    this.iconSize = 14,
  }) : backgroundColor = null,
       foregroundColor = null,
       borderColor = null,
       _tone = _SubwayBadgeTone.warn;

  const SubwayBadge.danger({
    super.key,
    required this.label,
    this.iconName,
    this.padding = const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
    this.fontSize = EasySubwayTypography.caption,
    this.iconSize = 14,
  }) : backgroundColor = null,
       foregroundColor = null,
       borderColor = null,
       _tone = _SubwayBadgeTone.danger;

  final String label;
  final String? iconName;
  final Color? backgroundColor;
  final Color? foregroundColor;
  final Color? borderColor;
  final EdgeInsetsGeometry padding;
  final double fontSize;
  final double iconSize;
  final _SubwayBadgeTone _tone;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final resolved = switch (_tone) {
      _SubwayBadgeTone.neutral => (
        colors.surfaceSubtle,
        colors.inkSecondary,
        colors.line,
      ),
      _SubwayBadgeTone.primary => (
        colors.surfaceBrandChrome,
        colors.accent,
        colors.interactionSecondaryBorder,
      ),
      _SubwayBadgeTone.good => (
        colors.statusSuccessSurface,
        colors.good,
        colors.line,
      ),
      _SubwayBadgeTone.warn => (
        colors.statusWarningSurface,
        colors.warn,
        colors.line,
      ),
      _SubwayBadgeTone.danger => (
        colors.statusDangerSurface,
        colors.danger,
        colors.line,
      ),
    };
    final resolvedBackground = backgroundColor ?? resolved.$1;
    final resolvedForeground = foregroundColor ?? resolved.$2;
    final resolvedBorder = borderColor ?? resolved.$3;
    return DecoratedBox(
      decoration: ShapeDecoration(
        color: resolvedBackground,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.control),
          ),
          side: BorderSide(color: resolvedBorder, width: 1),
        ),
      ),
      child: Padding(
        padding: padding,
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (iconName != null) ...[
              AppSvgIcon.tabler(
                iconName!,
                size: iconSize,
                color: resolvedForeground,
              ),
              const SizedBox(width: 4),
            ],
            Flexible(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: fontSize,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: resolvedForeground,
                  height: 1.25,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
