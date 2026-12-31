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
    final badgeText = line.badgeTextOf(context.l10n);
    final badgeStyle = isLineMarkCircle(badgeText) ? line.badgeStyle : null;

    if (badgeStyle != null) {
      return _VectorStationLineBadge(
        key: Key('stationLineBadge-${line.id}'),
        label: badgeText,
        style: badgeStyle,
        size: size,
        maxTextScale: maxTextScale,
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

/// 단일 문자 호선 번호 배지의 자체 벡터 렌더러.
///
/// 기존 번들 표시의 시각 비율(외곽 여백 6.25%, 내부 도형 224/256=87.5%,
/// 도형 대비 숫자 높이 53.6% 근사, 서울·대구·대전·광주 원형 및 부산 1~4호선
/// 사각형)과 동일하게 그린다.
class _VectorStationLineBadge extends StatelessWidget {
  const _VectorStationLineBadge({
    required this.label,
    required this.style,
    required this.size,
    required this.maxTextScale,
    super.key,
  });

  final String label;
  final StationLineBadgeStyle style;
  final double size;
  final double? maxTextScale;

  static const _innerScale = 224 / 256;
  static const _digitFontRatio = 0.72;

  @override
  Widget build(BuildContext context) {
    final markSize = scaledLineMarkSize(
      context,
      size,
      maxTextScale: maxTextScale,
    );
    final innerSize = markSize * _innerScale;
    final fontSize = innerSize * _digitFontRatio;
    final shape = style.shape == StationLineBadgeShape.square
        ? const RoundedRectangleBorder()
        : const CircleBorder();

    return SizedBox.square(
      dimension: markSize,
      child: Center(
        child: DecoratedBox(
          decoration: ShapeDecoration(color: style.color, shape: shape),
          child: SizedBox.square(
            dimension: innerSize,
            child: Center(
              child: Text(
                label,
                textAlign: TextAlign.center,
                maxLines: 1,
                textScaler: TextScaler.noScaling,
                style: TextStyle(
                  color: EasySubwayAccessibleColors.interactionOnPrimary,
                  fontSize: fontSize,
                  fontWeight: EasySubwayFontWeight.boldForContrast,
                  height: 1.0,
                ),
              ),
            ),
          ),
        ),
      ),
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
    final isSingleChar = isLineMarkCircle(line.badgeTextOf(context.l10n));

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
          fontSize: EasySubwayTypography.label * (markSize / 32),
          height: 1.0,
        ),
      ),
    );
  }
}
