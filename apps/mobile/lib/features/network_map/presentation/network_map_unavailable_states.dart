import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';

class NetworkMapLoadFailure extends StatelessWidget {
  const NetworkMapLoadFailure({required this.onRetry, super.key});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: AccessibleStateCard(
          svgIconName: 'map',
          title: l10n.networkMapLoadFailedTitle,
          subtitle: l10n.networkMapLoadFailedSubtitle,
          actions: [
            FilledButton.icon(
              key: const Key('networkMapRetryButton'),
              onPressed: onRetry,
              icon: AppSvgIcon.tabler(
                'refresh',
                size: 18,
                color: EasySubwayPalette.of(context).onPrimary,
              ),
              label: Text(l10n.commonRetry),
            ),
          ],
        ),
      ),
    );
  }
}

class OriginalRouteMapUnavailable extends StatelessWidget {
  const OriginalRouteMapUnavailable({super.key});

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: EasySubwayPalette.of(context).surfaceDefault,
      child: Center(
        child: Text(
          context.l10n.networkMapLoadFailedTitle,
          style: const TextStyle(
            fontSize: EasySubwayTypography.section,
            fontWeight: EasySubwayFontWeight.emphasis,
          ),
        ),
      ),
    );
  }
}
