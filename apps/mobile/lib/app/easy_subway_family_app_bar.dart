import 'package:flutter/material.dart';

import '../accessible_design.dart';
import 'app_components.dart';

/// 설정·내 제보와 동일한 패밀리룩 AppBar chrome.
///
/// toolbarHeight 60, [EasySubwayAccessibleColors.topBarSurface], 커스텀 back,
/// [EasySubwayHeaderDivider], elevation 0, surfaceTint transparent.
class EasySubwayFamilyAppBar extends StatelessWidget
    implements PreferredSizeWidget {
  const EasySubwayFamilyAppBar({
    required this.title,
    this.actions,
    this.leading,
    this.onBack,
    this.backButtonKey,
    this.dividerKey,
    this.toolbarHeight = 60,
    super.key,
  });

  final Widget title;
  final List<Widget>? actions;
  final Widget? leading;
  final VoidCallback? onBack;
  final Key? backButtonKey;
  final Key? dividerKey;
  final double toolbarHeight;

  @override
  Size get preferredSize => Size.fromHeight(toolbarHeight);

  @override
  Widget build(BuildContext context) {
    return buildEasySubwayColoredAppBar(
      context,
      titleWidget: title,
      actions: actions,
      leading: leading,
      onBack: onBack,
      backButtonKey: backButtonKey ?? const Key('easySubwayFamilyAppBarBack'),
      dividerKey: dividerKey,
      toolbarHeight: toolbarHeight,
    );
  }
}
