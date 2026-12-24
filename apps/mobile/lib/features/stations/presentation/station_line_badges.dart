import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/line_mark.dart';
import '../../../design_tokens.dart';
import '../domain/station_line.dart';

class StationLineBadges extends StatelessWidget {
  const StationLineBadges({
    required this.lines,
    this.size = 40,
    this.maxBadgeCount,
    this.runSpacing = 8,
    this.maxTextScale,
    super.key,
  });

  final List<StationSearchLine> lines;
  final double size;
  final int? maxBadgeCount;
  final double runSpacing;
  final double? maxTextScale;

  @override
  Widget build(BuildContext context) {
    if (lines.isEmpty) {
      return const SizedBox.shrink();
    }

    final maxCount = maxBadgeCount;
    final shouldCollapse = maxCount != null && lines.length > maxCount;
    final visibleLineCount = shouldCollapse
        ? (maxCount - 1).clamp(1, lines.length).toInt()
        : lines.length;
    final hiddenLineCount = lines.length - visibleLineCount;

    return Wrap(
      spacing: 8,
      runSpacing: runSpacing,
      children: [
        for (final line in lines.take(visibleLineCount))
          StationLineBadge(line: line, size: size, maxTextScale: maxTextScale),
        if (hiddenLineCount > 0)
          _StationLineOverflowBadge(
            count: hiddenLineCount,
            size: size,
            maxTextScale: maxTextScale,
          ),
      ],
    );
  }
}

class StationLineBadge extends StatelessWidget {
  const StationLineBadge({
    required this.line,
    this.size = 40,
    this.maxTextScale,
    super.key,
  });

  final StationSearchLine line;
  final double size;
  final double? maxTextScale;

  @override
  Widget build(BuildContext context) {
    final badgeText = line.badgeText;
    final assetPath = line.badgeAssetPath;

    if (isLineMarkCircle(badgeText) && assetPath != null) {
      final markSize = scaledLineMarkSize(
        context,
        size,
        maxTextScale: maxTextScale,
      );
      final cachePx = (markSize * MediaQuery.devicePixelRatioOf(context))
          .round();
      Widget buildFallbackMark() => LineMark(
        label: badgeText,
        color: line.badgeColor,
        size: size,
        maxTextScale: maxTextScale,
      );
      final image = Image.asset(
        assetPath,
        width: markSize,
        height: markSize,
        fit: BoxFit.contain,
        filterQuality: FilterQuality.medium,
        cacheWidth: cachePx,
        cacheHeight: cachePx,
        frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
          if (wasSynchronouslyLoaded || frame != null) {
            return child;
          }
          return buildFallbackMark();
        },
        errorBuilder: (context, error, stackTrace) => buildFallbackMark(),
      );
      return SizedBox(
        key: Key('stationLineBadge-${line.id}'),
        width: markSize,
        height: markSize,
        child: stationLineBadgeNeedsRoundedCorners(assetPath)
            ? ClipRRect(
                borderRadius: BorderRadius.all(
                  Radius.circular(markSize * 0.16),
                ),
                child: image,
              )
            : image,
      );
    }

    return LineMark(
      key: Key('stationLineBadge-${line.id}'),
      label: badgeText,
      color: line.badgeColor,
      size: size,
      maxTextScale: maxTextScale,
    );
  }
}

/// 호선 선택 탭. [StationLineBadge]와 동일 마크에 선택 밑줄만 얹는다. 탭 줄 높이가
/// 48로 정해져 있어 마크는 [lineMarkFixedChromeMaxTextScale]에서 멈춘다.
class StationLineBadgeTab extends StatelessWidget {
  const StationLineBadgeTab({
    required this.line,
    required this.selected,
    required this.onTap,
    this.size = 32,
    super.key,
  });

  final StationSearchLine line;
  final bool selected;
  final VoidCallback onTap;
  final double size;

  @override
  Widget build(BuildContext context) {
    final isSingleChar = isLineMarkCircle(line.badgeText);

    return Semantics(
      button: true,
      selected: selected,
      label: context.l10n.stationLineSelectSemantics(
        line.displayNameOf(context.l10n),
      ),
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        key: Key('stationLineBadgeTab-${line.id}'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(EasySubwayRadius.control),
        child: SizedBox(
          height: 48,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minWidth: 48),
            child: Padding(
              padding: EdgeInsets.symmetric(horizontal: isSingleChar ? 4 : 8),
              child: Stack(
                alignment: Alignment.center,
                children: [
                  Center(
                    child: StationLineBadge(
                      line: line,
                      size: size,
                      maxTextScale: lineMarkFixedChromeMaxTextScale,
                    ),
                  ),
                  Positioned(
                    bottom: 0,
                    // 참조 앱 선택 밑줄 실측(62×4px)에 맞춘 24×1.5dp.
                    child: SizedBox(
                      key: Key('stationLineBadgeIndicator-${line.id}'),
                      width: isSingleChar ? 24 : 44,
                      height: 1.5,
                      child: DecoratedBox(
                        decoration: ShapeDecoration(
                          color: selected
                              ? EasySubwayPalette.of(context).secondaryText
                              : Colors.transparent,
                          shape: const RoundedRectangleBorder(
                            borderRadius: BorderRadius.all(
                              Radius.circular(EasySubwayRadius.control),
                            ),
                          ),
                        ),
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

class _StationLineOverflowBadge extends StatelessWidget {
  const _StationLineOverflowBadge({
    required this.count,
    required this.size,
    required this.maxTextScale,
  });

  final int count;
  final double size;
  final double? maxTextScale;

  @override
  Widget build(BuildContext context) {
    final markSize = scaledLineMarkSize(
      context,
      size,
      maxTextScale: maxTextScale,
    );
    return Container(
      key: const Key('stationLineBadgeOverflow'),
      width: markSize,
      height: markSize,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: EasySubwayPalette.of(context).scaffoldSurface,
        shape: BoxShape.circle,
        border: Border.all(color: EasySubwayPalette.of(context).line),
      ),
      child: Text(
        '+$count',
        textAlign: TextAlign.center,
        textScaler: TextScaler.noScaling,
        style: Theme.of(context).textTheme.labelLarge?.copyWith(
          fontWeight: EasySubwayFontWeight.emphasis,
          color: EasySubwayPalette.of(context).mutedText,
          fontSize: 13 * (markSize / 32),
          height: 1.0,
        ),
      ),
    );
  }
}
