import 'package:flutter/material.dart';

import '../../accessible_design.dart';
import '../../design_tokens.dart';
import 'app_svg_icon.dart';

/// 관련 작업·설정·정보 항목을 1px 테두리와 내부 구분선으로 묶는 그룹 타일.
class SubwayTileGroup extends StatelessWidget {
  const SubwayTileGroup({super.key, this.header, required this.children});

  final String? header;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      mainAxisSize: MainAxisSize.min,
      children: [
        if (header != null)
          Padding(
            padding: const EdgeInsets.only(bottom: EasySubwaySpacing.sm),
            child: Text(
              header!,
              style: TextStyle(
                fontSize: EasySubwayTypography.label,
                fontWeight: EasySubwayFontWeight.emphasis,
                color: EasySubwayPalette.of(context).contentSecondary,
              ),
            ),
          ),
        Material(
          color: EasySubwayPalette.of(context).surfaceDefault,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: const BorderRadius.all(
              Radius.circular(EasySubwayRadius.card),
            ),
            side: BorderSide(
              color: EasySubwayPalette.of(context).borderSubtle,
              width: 1,
            ),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: [
              for (var i = 0; i < children.length; i++) ...[
                if (i > 0)
                  Divider(
                    height: 1,
                    thickness: 1,
                    indent: EasySubwaySpacing.lg,
                    endIndent: EasySubwaySpacing.lg,
                    color: EasySubwayPalette.of(context).borderSubtle,
                  ),
                children[i],
              ],
            ],
          ),
        ),
      ],
    );
  }
}

/// 설정·알림 설정 계열 화면이 공유하는 섹션 제목.
///
/// Flutter `textContrastGuideline`은 글자 경계를 4dp 넓힌 영역의 색 빈도로 글자색을
/// 추정하므로, 제목 아래 카드 테두리가 그 영역에 들어오지 않게 하단 여백을 8dp로 둔다.
class SubwaySettingsSectionHeader extends StatelessWidget {
  const SubwaySettingsSectionHeader({
    required this.title,
    this.topPadding = EasySubwaySpacing.lg,
    this.boxKey,
    super.key,
  });

  final String title;
  final double topPadding;
  final Key? boxKey;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      key: boxKey,
      color: EasySubwayPalette.of(context).scaffoldSurface,
      child: SizedBox(
        width: double.infinity,
        child: Padding(
          padding: EdgeInsets.fromLTRB(
            20,
            topPadding,
            20,
            EasySubwaySpacing.sm,
          ),
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: EasySubwayPalette.of(context).secondaryText,
                fontWeight: EasySubwayFontWeight.emphasis,
                height: 1.25,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 설정·알림 설정 화면이 공유하는 스위치 컨트롤.
///
/// 일반 모드에서는 외곽선을 숨겨 참조 앱과 동일한 깔끔한 필 트랙을 유지하고,
/// 고대비 모드에서는 1.5dp 외곽선으로 경계를 강조한다.
class SubwaySwitch extends StatelessWidget {
  const SubwaySwitch({required this.value, required this.onChanged, super.key});

  final bool value;
  final ValueChanged<bool>? onChanged;

  @override
  Widget build(BuildContext context) {
    final highContrast = MediaQuery.highContrastOf(context);
    return Switch(
      value: value,
      onChanged: onChanged,
      activeThumbColor: EasySubwayAccessibleColors.interactionOnPrimary,
      activeTrackColor: EasySubwayPalette.of(context).switchActiveTrack,
      inactiveThumbColor: EasySubwayAccessibleColors.interactionOnPrimary,
      inactiveTrackColor: EasySubwayPalette.of(context).switchInactiveTrack,
      trackOutlineColor: WidgetStatePropertyAll(
        highContrast
            ? EasySubwayPalette.of(context).highContrastText
            : Colors.transparent,
      ),
      trackOutlineWidth: WidgetStatePropertyAll(highContrast ? 1.5 : 0),
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
    );
  }
}

/// [SubwayTileGroup] 내부의 단일 터치 가능/표시용 타일 행.
class SubwayTile extends StatelessWidget {
  const SubwayTile({
    super.key,
    required this.title,
    this.subtitle,
    this.leadingIconName,
    this.leadingColor,
    this.leadingSurfaceColor,
    this.trailing,
    this.onTap,
    this.showChevron = true,
    this.enabled = true,
  });

  final String title;
  final String? subtitle;
  final String? leadingIconName;
  final Color? leadingColor;
  final Color? leadingSurfaceColor;
  final Widget? trailing;
  final VoidCallback? onTap;
  final bool showChevron;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final isScaledUp = MediaQuery.textScalerOf(context).scale(15) > 22;
    final horizontalPadding = isScaledUp
        ? EasySubwaySpacing.md
        : EasySubwaySpacing.lg;
    final badgePadding = isScaledUp ? 6.0 : 8.0;
    final leadingGap = isScaledUp ? EasySubwaySpacing.sm : EasySubwaySpacing.md;
    final effectiveOnTap = enabled ? onTap : null;
    final titleColor = enabled
        ? EasySubwayPalette.of(context).contentPrimary
        : EasySubwayPalette.of(context).contentMuted;
    final subtitleColor = enabled
        ? EasySubwayPalette.of(context).contentSecondary
        : EasySubwayPalette.of(context).contentMuted;
    final rowContent = ConstrainedBox(
      constraints: const BoxConstraints(
        minHeight: EasySubwayTouchTarget.general,
      ),
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: horizontalPadding,
          vertical: EasySubwaySpacing.md,
        ),
        child: Row(
          children: [
            if (leadingIconName != null) ...[
              DecoratedBox(
                decoration: ShapeDecoration(
                  color:
                      leadingSurfaceColor ??
                      EasySubwayPalette.of(context).surfaceSubtle,
                  shape: const RoundedRectangleBorder(
                    borderRadius: BorderRadius.all(
                      Radius.circular(EasySubwayRadius.control),
                    ),
                  ),
                ),
                child: Padding(
                  padding: EdgeInsets.all(badgePadding),
                  child: AppSvgIcon.tabler(
                    leadingIconName!,
                    size: 18,
                    color:
                        leadingColor ??
                        EasySubwayPalette.of(context).interactionPrimary,
                  ),
                ),
              ),
              SizedBox(width: leadingGap),
            ],
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    title,
                    style: TextStyle(
                      fontSize: EasySubwayTypography.body,
                      fontWeight: EasySubwayFontWeight.emphasis,
                      color: titleColor,
                      height: 1.3,
                    ),
                  ),
                  if (subtitle != null && subtitle!.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text(
                      subtitle!,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.label,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: subtitleColor,
                        height: 1.35,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            if (trailing != null) ...[
              const SizedBox(width: EasySubwaySpacing.md),
              trailing!,
            ] else if (effectiveOnTap != null && showChevron) ...[
              const SizedBox(width: EasySubwaySpacing.sm),
              AppSvgIcon.tabler(
                'chevron-right',
                size: 18,
                color: EasySubwayPalette.of(context).contentMuted,
              ),
            ],
          ],
        ),
      ),
    );

    if (effectiveOnTap == null) {
      return rowContent;
    }

    return Semantics(
      button: true,
      child: InkWell(
        onTap: effectiveOnTap,
        splashColor: Colors.transparent,
        highlightColor: Colors.transparent,
        splashFactory: NoSplash.splashFactory,
        child: rowContent,
      ),
    );
  }
}
