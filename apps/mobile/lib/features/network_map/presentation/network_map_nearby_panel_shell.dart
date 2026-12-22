import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';

/// 주변역 패널의 공용 chrome과 collapsed/expanded layout을 소유한다.
///
/// 역·노선·실시간·상세 구현은 app composition에서 [lineTabs], [body],
/// [expandedDetail]로 조합한다. 이 shell은 feature
/// layout과 접근성 close action만 유지한다.
class NetworkMapNearbyPanelShell extends StatelessWidget {
  const NetworkMapNearbyPanelShell({
    required this.expanded,
    required this.lineTabs,
    required this.onClose,
    required this.body,
    required this.surfaceColor,
    required this.borderColor,
    required this.contentPrimaryColor,
    this.expandedDetail,
    super.key,
  });

  final bool expanded;
  final List<Widget> lineTabs;
  final VoidCallback onClose;
  final Widget body;
  final Color surfaceColor;
  final Color borderColor;
  final Color contentPrimaryColor;
  final Widget? expandedDetail;

  @override
  Widget build(BuildContext context) {
    final detail = expandedDetail;
    final viewportHeight = MediaQuery.sizeOf(context).height;
    final capCollapsedHeight = !expanded && viewportHeight >= 640;
    final panelBody = capCollapsedHeight
        ? Flexible(
            fit: FlexFit.loose,
            child: SingleChildScrollView(child: body),
          )
        : body;
    final panel = SafeArea(
      top: expanded,
      bottom: true,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: surfaceColor,
          border: expanded ? null : Border(top: BorderSide(color: borderColor)),
        ),
        child: Column(
          mainAxisSize: expanded ? MainAxisSize.max : MainAxisSize.min,
          children: [
            SizedBox(
              height: 52,
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  const SizedBox(width: 14),
                  Expanded(
                    child: SingleChildScrollView(
                      scrollDirection: Axis.horizontal,
                      child: Row(
                        children: [
                          for (final lineTab in lineTabs)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 2),
                              child: lineTab,
                            ),
                        ],
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: IconButton(
                      key: const Key('networkMapNearbyPanelCloseButton'),
                      tooltip: context.l10n.commonClose,
                      onPressed: onClose,
                      constraints: const BoxConstraints.tightFor(
                        width: 48,
                        height: 48,
                      ),
                      padding: EdgeInsets.zero,
                      icon: AppSvgIcon.tabler(
                        'x',
                        color: contentPrimaryColor,
                        size: 24,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                ],
              ),
            ),
            Divider(height: 1, color: borderColor),
            panelBody,
            if (detail != null) ...[
              Divider(height: 1, color: borderColor),
              Expanded(child: detail),
            ],
          ],
        ),
      ),
    );

    final panelMaterial = Material(
      key: const Key('networkMapNearbyStationPanel'),
      color: surfaceColor,
      elevation: 0,
      child: expanded
          ? SizedBox.expand(
              key: const Key('networkMapNearbyStationPanelExpanded'),
              child: panel,
            )
          : capCollapsedHeight
          ? ConstrainedBox(
              constraints: BoxConstraints(maxHeight: viewportHeight * 0.45),
              child: panel,
            )
          : panel,
    );
    if (!expanded) {
      return panelMaterial;
    }
    // 확장 패널이 상태바까지 덮으므로 패널 바탕 밝기에 맞춰 아이콘을 어둡게
    // 또는 밝게 그린다. 흰 패널 위 흰 아이콘으로 시계·신호가 사라지지 않게 한다.
    final overlayStyle =
        ThemeData.estimateBrightnessForColor(surfaceColor) == Brightness.dark
        ? SystemUiOverlayStyle.light
        : SystemUiOverlayStyle.dark;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: overlayStyle,
      child: panelMaterial,
    );
  }
}
