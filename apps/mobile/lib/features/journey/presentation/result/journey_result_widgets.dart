import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart'
    show listEquals, precisionErrorTolerance;
import 'package:flutter/rendering.dart';

import '../../../../accessible_design.dart';
import '../../../../core/l10n/l10n.dart';
import '../../../../core/ui/app_svg_icon.dart';
import '../../../../core/ui/line_mark.dart';
import '../../../../core/ui/subway_badge.dart';
import '../../../../core/ui/word_joiner_text.dart';
import '../../../../design_tokens.dart';
import '../../../stations/domain/station_line.dart';
import 'journey_elevator_outage_notice.dart';
import 'journey_last_train_warning.dart';
import 'journey_result_view_model.dart';

export 'journey_elevator_outage_notice.dart';

part 'journey_result_segment_layout.dart';
part 'journey_result_status_panels.dart';

/// 노선 ID의 대표 색.
Color journeyLineColor(String lineId) =>
    stationLineColor(fallbackLineColorHex(lineId: lineId));

/// 결과 기준 탭(`최단시간`·`최소환승`)과 오른쪽 `막차`. 상용 지하철 서비스처럼
/// 고른 탭은 굵은 글자와 밑줄이고, 탭 줄 아래에 얇은 구분선을 둔다.
class JourneyCriterionTabBar extends StatelessWidget {
  const JourneyCriterionTabBar({
    required this.tabs,
    required this.selected,
    required this.onSelect,
    required this.lastTrainSelected,
    required this.onLastTrain,
    this.contentPadding = EdgeInsets.zero,
    super.key,
  });

  final List<JourneyCriterionTab> tabs;
  final JourneyCriterion? selected;

  /// null이면 탭을 누를 수 없다(알림 전환 중).
  final ValueChanged<JourneyCriterionTab>? onSelect;
  final bool lastTrainSelected;
  final VoidCallback? onLastTrain;

  /// 하단 구분선은 전체 폭으로 두고 탭 목록 좌우에만 여백을 준다.
  final EdgeInsetsGeometry contentPadding;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: ShapeDecoration(
        shape: Border(
          bottom: BorderSide(color: EasySubwayPalette.of(context).line),
        ),
      ),
      child: Padding(
        padding: contentPadding,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final isScaledUp = MediaQuery.textScalerOf(context).scale(15) > 22;
            final lastTrainTab = _tab(
              context,
              key: const Key('journey-last-train-tab'),
              label: context.l10n.journeyLastTrainTab,
              svgIconName: 'clock',
              fontSize: EasySubwayTypography.bodySmall,
              selected: lastTrainSelected,
              onTap: onLastTrain,
            );
            if (isScaledUp || constraints.maxWidth < 300) {
              return SizedBox(
                width: double.infinity,
                child: Wrap(
                  spacing: EasySubwaySpacing.md,
                  runSpacing: EasySubwaySpacing.xs,
                  crossAxisAlignment: WrapCrossAlignment.end,
                  children: [
                    for (final tab in tabs)
                      _tab(
                        context,
                        key: Key('journey-criterion-${tab.criterion.name}'),
                        label: tab.label,
                        selected: tab.criterion == selected,
                        onTap: switch (onSelect) {
                          final select? => () => select(tab),
                          null => null,
                        },
                      ),
                    lastTrainTab,
                  ],
                ),
              );
            }
            final innerSpacing = constraints.maxWidth >= 320
                ? EasySubwaySpacing.lg
                : EasySubwaySpacing.sm;
            return Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: Wrap(
                    spacing: innerSpacing,
                    children: [
                      for (final tab in tabs)
                        _tab(
                          context,
                          key: Key('journey-criterion-${tab.criterion.name}'),
                          label: tab.label,
                          selected: tab.criterion == selected,
                          onTap: switch (onSelect) {
                            final select? => () => select(tab),
                            null => null,
                          },
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: EasySubwaySpacing.sm),
                lastTrainTab,
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _tab(
    BuildContext context, {
    required Key key,
    required String label,
    required bool selected,
    required VoidCallback? onTap,
    String? svgIconName,
    double fontSize = EasySubwayTypography.body,
  }) {
    final colors = EasySubwayPalette.of(context);
    final color = selected ? colors.ink : colors.inkSecondary;
    return Semantics(
      button: true,
      selected: selected,
      label: label,
      onTap: onTap,
      excludeSemantics: true,
      child: InkWell(
        key: key,
        onTap: onTap,
        child: DecoratedBox(
          decoration: ShapeDecoration(
            shape: Border(
              bottom: BorderSide(
                color: selected ? colors.ink : Colors.transparent,
                width: _selectedUnderline,
              ),
            ),
          ),
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minWidth: EasySubwayTouchTarget.iconOnly,
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.xs,
              ),
              child: Align(
                widthFactor: 1,
                heightFactor: 1,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (svgIconName != null) ...[
                      AppSvgIcon.tabler(svgIconName, size: 16, color: color),
                      const SizedBox(width: EasySubwaySpacing.xs),
                    ],
                    Flexible(
                      child: Text(
                        label,
                        style: TextStyle(
                          fontSize: fontSize,
                          fontWeight: selected
                              ? EasySubwayFontWeight.emphasis
                              : EasySubwayFontWeight.regular,
                          color: color,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  static const _selectedUnderline = 2.5;
}

/// 요약: 큰 총시간(`2시간 17분`, 숫자만 크게), 그 아래 `오전 5:11 - 오전 7:28 | 카드 2,850원`.
/// 운임이 없으면 운임 칸을 숨긴다.
class JourneyResultSummaryView extends StatelessWidget {
  const JourneyResultSummaryView({
    required this.summary,
    required this.showStairStatus,
    this.lastTrainWarning,
    this.trailing,
    super.key,
  });

  final JourneyResultSummary summary;

  /// false면 계단 없는 경로 표시를 하지 않는다(#441 QA).
  final bool showStairStatus;

  /// `tight` 단계일 때 요약 카드에 인라인 배지·시간표 기준 문구를 표시한다.
  final JourneyLastTrainWarning? lastTrainWarning;

  /// 요약 첫 줄 오른쪽(경로 저장 별표 등).
  final Widget? trailing;

  static TextStyle _number(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.hero,
    height: 1.15,
    fontWeight: EasySubwayFontWeight.emphasis,
    color: colors.ink,
    fontFeatures: [const FontFeature.tabularFigures()],
  );
  static TextStyle _unit(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.section,
    fontWeight: EasySubwayFontWeight.regular,
    color: colors.ink,
  );
  static TextStyle _meta(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.body,
    height: 1.35,
    color: colors.ink,
    fontFeatures: [const FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final numberStyle = _number(colors);
    final unitStyle = _unit(colors);
    final metaStyle = _meta(colors);
    final fare = summary.fareLabel;
    final stairFreeLabel = context.l10n.journeyCriterionStairFree;
    final showStairFree = showStairStatus && summary.isStairFree;
    final longTransferLabel = summary.longTransferLabel;
    final inlineLastTrainWarning =
        lastTrainWarning != null &&
            lastTrainWarning!.showsInlineBadge &&
            !lastTrainWarning!.showsDetailBanner
        ? lastTrainWarning
        : null;
    return Column(
      key: const Key('journey-summary'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Semantics(
                label: [
                  summary.semanticsLabel,
                  if (showStairFree) stairFreeLabel,
                  if (inlineLastTrainWarning != null)
                    inlineLastTrainWarning.semanticsLabel,
                ].join(', '),
                child: ExcludeSemantics(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text.rich(
                        TextSpan(
                          children: [
                            for (final (index, (number, unit))
                                in summary.durationParts.indexed) ...[
                              if (index > 0)
                                TextSpan(text: ' ', style: unitStyle),
                              TextSpan(text: number, style: numberStyle),
                              TextSpan(text: unit, style: unitStyle),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(height: EasySubwaySpacing.xs),
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final baseStyle = DefaultTextStyle.of(
                            context,
                          ).style.merge(metaStyle);
                          final scaler = MediaQuery.textScalerOf(context);
                          final maxWidth = constraints.maxWidth;
                          final timesWidth = _measureSummaryTextWidth(
                            summary.timesLabel,
                            baseStyle,
                            scaler,
                          );
                          final fitsSingleLine =
                              !maxWidth.isFinite ||
                              maxWidth <= 0 ||
                              timesWidth <= maxWidth + 0.5;
                          final timeTokens = fitsSingleLine
                              ? <String>[summary.timesLabel]
                              : _nonBreakingSummaryTimeTokens(
                                  summary.timesLabel,
                                );
                          final timeWidgets = <Widget>[
                            for (final token in timeTokens)
                              Text(token, style: metaStyle),
                          ];
                          final lastTimeWidth = fitsSingleLine
                              ? timesWidth
                              : _measureSummaryTextWidth(
                                  timeTokens.last,
                                  baseStyle,
                                  scaler,
                                );
                          final showFareDivider =
                              fare != null &&
                              (!maxWidth.isFinite ||
                                  lastTimeWidth +
                                          EasySubwaySpacing.sm * 2 +
                                          1 +
                                          _measureSummaryTextWidth(
                                            fare,
                                            baseStyle,
                                            scaler,
                                          ) <=
                                      maxWidth);
                          if (fare != null && !showFareDivider) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  spacing: EasySubwaySpacing.sm,
                                  runSpacing: EasySubwaySpacing.xs,
                                  children: timeWidgets,
                                ),
                                const SizedBox(height: EasySubwaySpacing.xs),
                                Text(fare, style: metaStyle),
                              ],
                            );
                          }
                          return Wrap(
                            crossAxisAlignment: WrapCrossAlignment.center,
                            spacing: EasySubwaySpacing.sm,
                            runSpacing: EasySubwaySpacing.xs,
                            children: [
                              ...timeWidgets,
                              if (fare != null)
                                Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    SizedBox(
                                      height: 13,
                                      child: VerticalDivider(
                                        width: 1,
                                        color: colors.line,
                                      ),
                                    ),
                                    const SizedBox(width: EasySubwaySpacing.sm),
                                    Flexible(
                                      child: Text(fare, style: metaStyle),
                                    ),
                                  ],
                                ),
                            ],
                          );
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
            ?trailing,
          ],
        ),
        if (showStairFree ||
            longTransferLabel != null ||
            inlineLastTrainWarning != null) ...[
          const SizedBox(height: 8),
          ExcludeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    if (showStairFree)
                      SubwayBadge.good(
                        label: stairFreeLabel,
                        iconName: 'wheelchair',
                      ),
                    if (longTransferLabel != null)
                      SubwayBadge.warn(
                        key: const Key('journey-long-transfer-badge'),
                        label: longTransferLabel,
                        iconName: 'walk',
                      ),
                    if (inlineLastTrainWarning != null)
                      JourneyLastTrainInlineBadge(
                        key: const Key('journey-summary-last-train-badge'),
                        warning: inlineLastTrainWarning,
                      ),
                  ],
                ),
                if (inlineLastTrainWarning?.scheduleBasisLabel
                    case final basisLabel?) ...[
                  const SizedBox(height: 4),
                  Row(
                    key: const Key('journey-summary-last-train-basis'),
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(
                        height:
                            MediaQuery.textScalerOf(
                              context,
                            ).scale(EasySubwayTypography.caption) *
                            1.3,
                        child: Center(
                          child: AppSvgIcon.tabler(
                            'calendar',
                            size: 14,
                            color: colors.inkSecondary,
                          ),
                        ),
                      ),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          basisLabel,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.caption,
                            color: colors.inkSecondary,
                            height: 1.3,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }

  static bool _fitsSummarySingleLine(
    String text,
    TextStyle style,
    TextScaler scaler,
    double maxWidth,
  ) {
    if (!maxWidth.isFinite || maxWidth <= 0) {
      return true;
    }
    return _measureSummaryTextWidth(text, style, scaler) <= maxWidth + 0.5;
  }

  static double _measureSummaryTextWidth(
    String text,
    TextStyle style,
    TextScaler scaler,
  ) {
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width;
  }

  static List<String> _nonBreakingSummaryTimeTokens(String timesLabel) {
    final parts = timesLabel.split(' - ');
    return [
      for (var i = 0; i < parts.length; i++)
        '${parts[i].replaceAll(' ', '\u00A0')}${i + 1 < parts.length ? '\u00A0-' : ''}',
    ];
  }
}

/// 구간 막대. 탑승 구간은 노선색 막대 안에 흰 노선 원과 `N분`, 막대 위에 출발
/// 시각, 아래에 승차역 이름(노선 글자색)을 둔다. 걷는 구간은 연한 회색 캡슐에
/// `N분`을 둔다. 폭은 구간 시간 비율이되 어느 구간도 자기 내용의 최소 폭 아래로
/// 줄이지 않는다. 모두 한 줄에 못 들어가면(큰 글자, 환승이 많을 때) 구간을 다음
/// 줄로 넘긴다.
///
/// 시각 막대 묶음은 스크린리더에서 숨기고 경로 전체를 단일 시맨틱 라벨로 읽게 하며,
/// 가로 폭이 부족하면 다음 줄로 줄바꿈한다.
class JourneySegmentBar extends StatelessWidget {
  const JourneySegmentBar({
    required this.segments,
    required this.semanticsLabel,
    super.key,
  });

  final List<JourneyResultSegment> segments;
  final String semanticsLabel;

  static const double _walkMinWidth = 10;
  static const double _gap = 0;
  static const double _barHeight = 18;

  static const _minutesStyle = TextStyle(
    fontSize: EasySubwayTypography.micro,
    fontWeight: EasySubwayFontWeight.markGlyph,
    color: EasySubwayColorPrimitives.neutralWhite,
    fontFeatures: [FontFeature.tabularFigures()],
  );
  static TextStyle _walkMinutesStyle(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.micro,
    fontWeight: EasySubwayFontWeight.regular,
    color: colors.inkSecondary,
    fontFeatures: [const FontFeature.tabularFigures()],
  );
  static TextStyle _timeStyle(EasySubwayPalette colors) => TextStyle(
    fontSize: EasySubwayTypography.caption,
    height: 1.25,
    color: colors.inkSecondary,
    fontFeatures: [const FontFeature.tabularFigures()],
  );
  static const _stationStyle = TextStyle(
    fontSize: EasySubwayTypography.caption,
    height: 1.25,
    fontWeight: EasySubwayFontWeight.emphasis,
  );

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final scaler = MediaQuery.textScalerOf(context);
    final barHeight = scaler.scale(_barHeight);
    // 걷는 막대를 탑승 막대와 같은 높이에 두려고 출발 시각 줄과 3dp 간격만큼 내린다.
    final timeLine = (TextPainter(
      text: TextSpan(text: '00:00', style: _timeStyle(colors)),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      maxLines: 1,
    )..layout());
    final walkTop = timeLine.height + _barVerticalGap;
    timeLine.dispose();
    return Semantics(
      label: semanticsLabel,
      child: ExcludeSemantics(
        child: _ProportionalWrap(
          key: const Key('journey-segment-bar'),
          weights: [for (final segment in segments) segment.seconds],
          isWalkFlags: [for (final segment in segments) segment.lineId == null],
          barHeight: barHeight,
          walkTop: walkTop,
          trackColor: colors.surfaceSubtle,
          children: [
            for (final (index, segment) in segments.indexed)
              switch (segment.lineId) {
                final lineId? => _ride(
                  segment,
                  lineId,
                  barHeight,
                  colors,
                  l10n,
                ),
                null => Padding(
                  padding: EdgeInsets.only(top: walkTop),
                  child: _WalkSegmentBar(
                    key: Key('journey-segment-walk-$index'),
                    barHeight: barHeight,
                    minutesLabel: segment.seconds >= 60
                        ? segment.minutesLabelWith(l10n)
                        : null,
                  ),
                ),
              },
          ],
        ),
      ),
    );
  }

  static const double _barVerticalGap = 3;

  Widget _ride(
    JourneyResultSegment segment,
    String lineId,
    double barHeight,
    EasySubwayPalette colors,
    AppLocalizations l10n,
  ) {
    final color = journeyLineColor(lineId);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(segment.departureTime!, maxLines: 1, style: _timeStyle(colors)),
        const SizedBox(height: _barVerticalGap),
        Container(
          height: barHeight,
          decoration: ShapeDecoration(
            color: color,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(barHeight / 2),
            ),
          ),
          child: Row(
            children: [
              LineMark(
                label: segment.lineMarkLabel!,
                color: color,
                size: barHeight,
                maxTextScale: 1,
                onLineColor: true,
              ),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(left: 2.0, right: 5.0),
                  child: Text(
                    segment.minutesLabelWith(l10n),
                    maxLines: 1,
                    softWrap: false,
                    textAlign: TextAlign.center,
                    style: _minutesStyle,
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: _barVerticalGap),
        Text(
          segment.boardingStationName!,
          maxLines: 1,
          softWrap: false,
          overflow: TextOverflow.ellipsis,
          style: _stationStyle.copyWith(
            color: lineInkOnSurface(color, colors.surface),
          ),
        ),
      ],
    );
  }
}
