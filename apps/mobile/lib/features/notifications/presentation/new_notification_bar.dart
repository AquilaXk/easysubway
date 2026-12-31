import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';

/// 노선도 홈 상단바 바로 아래 얹는 통합 신규 알림 안내 바 (오너 스펙 2026-07-16, #2200).
///
/// 운행 공지 projection([hasDisruption])이 있거나 알림함에 새 항목
/// ([hasNotificationItems])이 있으면 전체 너비 바로 안내한다. 둘 다 없으면 빈 공간
/// 없이 사라진다. 바를 누르면 알림함으로 이동한다(단일 탭 경로).
class NewNotificationBar extends StatelessWidget {
  const NewNotificationBar({
    required this.disruptionChanges,
    required this.hasDisruption,
    required this.hasNotificationItems,
    required this.onOpenInbox,
    super.key,
  });

  final Listenable? disruptionChanges;
  final bool Function()? hasDisruption;
  final bool hasNotificationItems;
  final VoidCallback onOpenInbox;

  @override
  Widget build(BuildContext context) {
    final changes = disruptionChanges;
    if (changes == null) {
      return _buildBar(
        context,
        visible: (hasDisruption?.call() ?? false) || hasNotificationItems,
      );
    }
    return ListenableBuilder(
      listenable: changes,
      builder: (context, _) {
        final visible =
            (hasDisruption?.call() ?? false) || hasNotificationItems;
        return _buildBar(context, visible: visible);
      },
    );
  }

  Widget _buildBar(BuildContext context, {required bool visible}) {
    if (!visible) {
      return const SizedBox.shrink();
    }
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    return Semantics(
      button: true,
      label: l10n.notificationNewBarSemantics,
      onTap: onOpenInbox,
      child: ExcludeSemantics(
        child: Material(
          key: const Key('newNotificationBar'),
          color: colors.noticeBarSurface,
          child: InkWell(
            onTap: onOpenInbox,
            splashFactory: NoSplash.splashFactory,
            splashColor: Colors.transparent,
            highlightColor: Colors.transparent,
            child: DecoratedBox(
              decoration: BoxDecoration(
                border: Border(
                  bottom: BorderSide(color: colors.noticeBarBorder),
                ),
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Builder(
                  builder: (context) {
                    final isScaledUp =
                        MediaQuery.textScalerOf(context).scale(15) > 20;
                    return Padding(
                      padding: EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: isScaledUp ? 10 : 8,
                      ),
                      child: Row(
                        children: [
                          AppSvgIcon.tabler(
                            'bell',
                            size: 20,
                            color: colors.noticeBarAccent,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              l10n.notificationNewBarTitle,
                              maxLines: isScaledUp ? null : 1,
                              softWrap: isScaledUp,
                              overflow: isScaledUp
                                  ? TextOverflow.visible
                                  : TextOverflow.ellipsis,
                              style: TextStyle(
                                color: colors.noticeBarText,
                                fontSize: EasySubwayTypography.body,
                                fontWeight: EasySubwayFontWeight.emphasis,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          IntrinsicWidth(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                Text(
                                  l10n.notificationNewBarAction,
                                  style: TextStyle(
                                    color: colors.noticeBarAccent,
                                    fontSize: EasySubwayTypography.label,
                                    fontWeight: EasySubwayFontWeight.emphasis,
                                  ),
                                ),
                                const SizedBox(height: 3),
                                SizedBox(
                                  height: 1,
                                  child: ColoredBox(
                                    color: colors.noticeBarAccent,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
