import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';

/// 노선 바 아래 줄. 왼쪽에 실시간·시간표 토글, 오른쪽에
/// 실시간 수신 시각과 새로고침 버튼을 둔다. 시각([receivedAtLabel])과
/// 새로고침([onRefresh])은 실시간일 때만 넘어온다.
class NearbyPanelControlRow extends StatelessWidget {
  const NearbyPanelControlRow({
    required this.toggle,
    this.receivedAtLabel,
    this.onRefresh,
    super.key,
  });

  final Widget toggle;
  final ({String visible, String spoken})? receivedAtLabel;
  final VoidCallback? onRefresh;

  static TextStyle _timeStyle(EasySubwayPalette colors) => TextStyle(
    color: colors.inkSecondary,
    fontSize: EasySubwayTypography.bodySmall,
    fontWeight: EasySubwayFontWeight.regular,
    fontFeatures: const [FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final time = receivedAtLabel;
    final refresh = onRefresh;
    final timeWidget = time == null
        ? null
        : Semantics(
            label: l10n.journeyBasisLabel(time.spoken),
            excludeSemantics: true,
            child: Text(
              time.visible,
              maxLines: 1,
              softWrap: false,
              textAlign: TextAlign.end,
              style: _timeStyle(colors),
            ),
          );
    final refreshWidget = refresh == null
        ? null
        : IconButton.outlined(
            tooltip: l10n.commonRefresh,
            onPressed: refresh,
            style: IconButton.styleFrom(
              minimumSize: const Size(
                kMinInteractiveDimension,
                kMinInteractiveDimension,
              ),
              backgroundColor: colors.surface,
              side: BorderSide(color: colors.line),
              shape: const RoundedRectangleBorder(
                borderRadius: BorderRadius.all(
                  Radius.circular(EasySubwayRadius.control),
                ),
              ),
              splashFactory: NoSplash.splashFactory,
            ),
            icon: AppSvgIcon.tabler(
              'refresh',
              size: 18,
              color: colors.inkSecondary,
            ),
          );

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: EasySubwaySpacing.lg),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final isScaledUp = MediaQuery.textScalerOf(context).scale(14) >= 22;
          if (!isScaledUp) {
            return Row(
              children: [
                toggle,
                if (timeWidget != null)
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(
                        right: EasySubwaySpacing.sm,
                      ),
                      child: timeWidget,
                    ),
                  )
                else
                  const Spacer(),
                ?refreshWidget,
              ],
            );
          }

          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Expanded(child: toggle),
                  if (refreshWidget != null) ...[
                    const SizedBox(width: EasySubwaySpacing.sm),
                    refreshWidget,
                  ],
                ],
              ),
              if (timeWidget != null)
                Padding(
                  padding: const EdgeInsets.only(top: EasySubwaySpacing.xs),
                  child: Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: timeWidget,
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
