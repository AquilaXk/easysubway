import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart'
    show listEquals, precisionErrorTolerance;
import 'package:flutter/rendering.dart';

import '../../../../accessible_design.dart';
import '../../../../core/ui/app_svg_icon.dart';
import '../../../../core/ui/line_mark.dart';
import '../../../../core/ui/subway_badge.dart';
import '../../../../design_tokens.dart';
import '../../../stations/domain/station_line.dart';
import 'journey_result_view_model.dart';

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
      decoration: const ShapeDecoration(
        shape: Border(
          bottom: BorderSide(color: EasySubwayAccessibleColors.line),
        ),
      ),
      child: Padding(
        padding: contentPadding,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final isScaledUp = MediaQuery.textScalerOf(context).scale(15) > 22;
            final lastTrainTab = _tab(
              key: const Key('journey-last-train-tab'),
              label: '막차',
              svgIconName: 'clock',
              fontSize: 14,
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

  Widget _tab({
    required Key key,
    required String label,
    required bool selected,
    required VoidCallback? onTap,
    String? svgIconName,
    double fontSize = 15,
  }) {
    final color = selected
        ? EasySubwayAccessibleColors.text
        : EasySubwayAccessibleColors.secondaryText;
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
                color: selected
                    ? EasySubwayAccessibleColors.text
                    : Colors.transparent,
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
    this.trailing,
    super.key,
  });

  final JourneyResultSummary summary;

  /// false면 계단 없는 경로 표시를 하지 않는다(#441 QA).
  final bool showStairStatus;

  /// 요약 첫 줄 오른쪽(경로 저장 별표 등).
  final Widget? trailing;

  static const _number = TextStyle(
    fontSize: 32,
    height: 1.15,
    fontWeight: EasySubwayFontWeight.emphasis,
    color: EasySubwayAccessibleColors.text,
    fontFeatures: [FontFeature.tabularFigures()],
  );
  static const _unit = TextStyle(
    fontSize: 16,
    fontWeight: EasySubwayFontWeight.regular,
    color: EasySubwayAccessibleColors.text,
  );
  static const _meta = TextStyle(
    fontSize: 15,
    height: 1.35,
    color: EasySubwayAccessibleColors.text,
    fontFeatures: [FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    final fare = summary.fareLabel;
    final showStairFree = showStairStatus && summary.isStairFree;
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
                  if (showStairFree) journeyStairFreeCategoryLabel,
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
                                const TextSpan(text: ' ', style: _unit),
                              TextSpan(text: number, style: _number),
                              TextSpan(text: unit, style: _unit),
                            ],
                          ],
                        ),
                      ),
                      const SizedBox(height: EasySubwaySpacing.xs),
                      LayoutBuilder(
                        builder: (context, constraints) {
                          final baseStyle = DefaultTextStyle.of(
                            context,
                          ).style.merge(_meta);
                          final scaler = MediaQuery.textScalerOf(context);
                          final fitsSingleLine = _fitsSummarySingleLine(
                            summary.timesLabel,
                            baseStyle,
                            scaler,
                            constraints.maxWidth,
                          );
                          final timeWidgets = fitsSingleLine
                              ? <Widget>[Text(summary.timesLabel, style: _meta)]
                              : <Widget>[
                                  for (final token
                                      in _nonBreakingSummaryTimeTokens(
                                        summary.timesLabel,
                                      ))
                                    Text(token, style: _meta),
                                ];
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
                                    const SizedBox(
                                      height: 13,
                                      child: VerticalDivider(
                                        width: 1,
                                        color: EasySubwayAccessibleColors.line,
                                      ),
                                    ),
                                    const SizedBox(width: EasySubwaySpacing.sm),
                                    Flexible(child: Text(fare, style: _meta)),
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
        if (showStairFree) ...[
          const SizedBox(height: 8),
          const ExcludeSemantics(
            child: SubwayBadge.good(
              label: journeyStairFreeCategoryLabel,
              iconName: 'wheelchair',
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
    final painter = TextPainter(
      text: TextSpan(text: text, style: style),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      maxLines: 1,
    )..layout();
    final width = painter.width;
    painter.dispose();
    return width <= maxWidth + 0.5;
  }

  static List<String> _nonBreakingSummaryTimeTokens(String timesLabel) {
    final parts = timesLabel.split(' - ');
    if (parts.length == 2) {
      return [
        '${parts[0].replaceAll(' ', '\u00A0')}\u00A0-',
        parts[1].replaceAll(' ', '\u00A0'),
      ];
    }
    return [timesLabel.replaceAll(' ', '\u00A0')];
  }
}

/// 구간 막대. 탑승 구간은 노선색 막대 안에 흰 노선 원과 `N분`, 막대 위에 출발
/// 시각, 아래에 승차역 이름(노선 글자색)을 둔다. 걷는 구간은 연한 회색 캡슐에
/// `N분`을 둔다. 폭은 구간 시간 비율이되 어느 구간도 자기 내용의 최소 폭 아래로
/// 줄이지 않는다. 모두 한 줄에 못 들어가면(큰 글자, 환승이 많을 때) 구간을 다음
/// 줄로 넘긴다.
///
/// 막대 묶음은 OpenTripPlanner otp-react-redux `lib/components/narrative/metro/
/// metro-itinerary-routes.tsx`(MIT)처럼 그림은 스크린리더에서 숨기고 경로 전체를
/// 한 라벨로 읽게 하며, 넘치면 줄을 바꾼다(`flex-wrap: wrap`).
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
    fontSize: 11,
    fontWeight: EasySubwayFontWeight.markGlyph,
    color: EasySubwayColorPrimitives.neutralWhite,
    fontFeatures: [FontFeature.tabularFigures()],
  );
  static const _walkMinutesStyle = TextStyle(
    fontSize: 11,
    fontWeight: EasySubwayFontWeight.regular,
    color: EasySubwayAccessibleColors.contentSecondary,
    fontFeatures: [FontFeature.tabularFigures()],
  );
  static const _timeStyle = TextStyle(
    fontSize: 12,
    height: 1.25,
    color: EasySubwayAccessibleColors.secondaryText,
    fontFeatures: [FontFeature.tabularFigures()],
  );
  static const _stationStyle = TextStyle(
    fontSize: 12,
    height: 1.25,
    fontWeight: EasySubwayFontWeight.emphasis,
  );

  @override
  Widget build(BuildContext context) {
    final scaler = MediaQuery.textScalerOf(context);
    final barHeight = scaler.scale(_barHeight);
    // 걷는 막대를 탑승 막대와 같은 높이에 두려고 출발 시각 줄과 3dp 간격만큼 내린다.
    final timeLine = (TextPainter(
      text: const TextSpan(text: '00:00', style: _timeStyle),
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
          children: [
            for (final (index, segment) in segments.indexed)
              switch (segment.lineId) {
                final lineId? => _ride(segment, lineId, barHeight),
                null => Padding(
                  padding: EdgeInsets.only(top: walkTop),
                  child: _WalkSegmentBar(
                    key: Key('journey-segment-walk-$index'),
                    barHeight: barHeight,
                    minutesLabel: segment.seconds >= 60
                        ? segment.minutesLabel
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

  Widget _ride(JourneyResultSegment segment, String lineId, double barHeight) {
    final color = journeyLineColor(lineId);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(segment.departureTime!, maxLines: 1, style: _timeStyle),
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
                    segment.minutesLabel,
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
          style: _stationStyle.copyWith(color: lineInkOnWhite(color)),
        ),
      ],
    );
  }
}

class _WalkSegmentBar extends StatelessWidget {
  const _WalkSegmentBar({
    required this.barHeight,
    required this.minutesLabel,
    super.key,
  });

  final double barHeight;
  final String? minutesLabel;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: barHeight,
      child: minutesLabel == null
          ? const SizedBox(width: JourneySegmentBar._walkMinWidth)
          : _FitOrHideWalkLabel(
              minWidth: JourneySegmentBar._walkMinWidth,
              child: Text(
                minutesLabel!,
                maxLines: 1,
                softWrap: false,
                textAlign: TextAlign.center,
                style: JourneySegmentBar._walkMinutesStyle,
              ),
            ),
    );
  }
}

class _FitOrHideWalkLabel extends SingleChildRenderObjectWidget {
  const _FitOrHideWalkLabel({required this.minWidth, required super.child});

  final double minWidth;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderFitOrHideWalkLabel(minWidth);

  @override
  void updateRenderObject(
    BuildContext context,
    _RenderFitOrHideWalkLabel renderObject,
  ) {
    renderObject.minWidth = minWidth;
  }
}

class _RenderFitOrHideWalkLabel extends RenderShiftedBox {
  _RenderFitOrHideWalkLabel(this._minWidth) : super(null);

  double _minWidth;
  bool _fits = false;

  set minWidth(double value) {
    if (_minWidth == value) return;
    _minWidth = value;
    markNeedsLayout();
  }

  @override
  double computeMinIntrinsicWidth(double height) => _minWidth;

  @override
  double computeMaxIntrinsicWidth(double height) => _minWidth;

  @override
  double computeMinIntrinsicHeight(double width) =>
      child?.getMinIntrinsicHeight(double.infinity) ?? 0;

  @override
  double computeMaxIntrinsicHeight(double width) =>
      child?.getMaxIntrinsicHeight(double.infinity) ?? 0;

  @override
  void performLayout() {
    size = constraints.constrain(
      Size(_minWidth, constraints.hasBoundedHeight ? constraints.maxHeight : 0),
    );
    final label = child;
    if (label == null) {
      _fits = false;
      return;
    }
    label.layout(BoxConstraints(maxHeight: size.height), parentUsesSize: true);
    final childData = label.parentData! as BoxParentData;
    childData.offset = Offset(
      (size.width - label.size.width) / 2,
      (size.height - label.size.height) / 2,
    );
    _fits = label.size.width + 6.0 <= size.width;
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final label = child;
    if (!_fits || label == null) return;
    final childData = label.parentData! as BoxParentData;
    context.paintChild(label, offset + childData.offset);
  }
}

/// 자식을 가로로 놓되 폭은 [weights] 비율로 남는 폭을 나눠 받고, 자식의 최소 고유
/// 폭 아래로 줄이지 않는다. 최소 폭 합이 줄 폭을 넘으면 최소 폭으로 줄을 바꿔 놓는다.
class _ProportionalWrap extends MultiChildRenderObjectWidget {
  const _ProportionalWrap({
    required this.weights,
    required this.isWalkFlags,
    required this.barHeight,
    required this.walkTop,
    required super.children,
    super.key,
  });

  final List<int> weights;
  final List<bool> isWalkFlags;
  final double barHeight;
  final double walkTop;

  @override
  RenderObject createRenderObject(BuildContext context) =>
      _RenderProportionalWrap(weights, isWalkFlags, barHeight, walkTop);

  @override
  void updateRenderObject(
    BuildContext context,
    _RenderProportionalWrap renderObject,
  ) {
    renderObject
      ..weights = weights
      ..isWalkFlags = isWalkFlags
      ..barHeight = barHeight
      ..walkTop = walkTop;
  }
}

class _ProportionalWrapParentData extends ContainerBoxParentData<RenderBox> {}

class _RenderProportionalWrap extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _ProportionalWrapParentData>,
        RenderBoxContainerDefaultsMixin<
          RenderBox,
          _ProportionalWrapParentData
        > {
  _RenderProportionalWrap(
    this._weights,
    this._isWalkFlags,
    this._barHeight,
    this._walkTop,
  );

  static const _gap = JourneySegmentBar._gap;
  static const _runGap = EasySubwaySpacing.sm;

  List<int> _weights;
  List<bool> _isWalkFlags;
  double _barHeight;
  double _walkTop;

  set weights(List<int> value) {
    if (listEquals(value, _weights)) return;
    _weights = value;
    markNeedsLayout();
  }

  set isWalkFlags(List<bool> value) {
    if (listEquals(value, _isWalkFlags)) return;
    _isWalkFlags = value;
    markNeedsPaint();
  }

  set barHeight(double value) {
    if (_barHeight == value) return;
    _barHeight = value;
    markNeedsPaint();
  }

  set walkTop(double value) {
    if (_walkTop == value) return;
    _walkTop = value;
    markNeedsPaint();
  }

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _ProportionalWrapParentData) {
      child.parentData = _ProportionalWrapParentData();
    }
  }

  List<RenderBox> get _children {
    final children = <RenderBox>[];
    var child = firstChild;
    while (child != null) {
      children.add(child);
      child = childAfter(child);
    }
    return children;
  }

  @override
  void performLayout() {
    final children = _children;
    final maxWidth = constraints.maxWidth;
    final minimums = [
      for (final child in children)
        math.min(maxWidth, child.getMinIntrinsicWidth(double.infinity)),
    ];
    final needed =
        minimums.fold<double>(0, (sum, width) => sum + width) +
        _gap * math.max(0, children.length - 1);
    final fits = needed <= maxWidth;
    final totalWeight = math.max(
      1,
      _weights.fold<int>(0, (sum, weight) => sum + weight),
    );
    final spare = fits ? maxWidth - needed : 0.0;
    var x = 0.0;
    var y = 0.0;
    var runHeight = 0.0;
    var width = 0.0;
    for (var index = 0; index < children.length; index++) {
      final child = children[index];
      final childWidth =
          minimums[index] + spare * _weights[index] / totalWeight;
      if (x > 0 && x + childWidth > maxWidth + precisionErrorTolerance) {
        x = 0;
        y += runHeight + _runGap;
        runHeight = 0;
      }
      child.layout(
        BoxConstraints.tightFor(width: childWidth),
        parentUsesSize: true,
      );
      (child.parentData! as _ProportionalWrapParentData).offset = Offset(x, y);
      x += childWidth + _gap;
      width = math.max(width, x - _gap);
      runHeight = math.max(runHeight, child.size.height);
    }
    size = constraints.constrain(Size(fits ? maxWidth : width, y + runHeight));
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final children = _children;
    final trackPaint = Paint()
      ..color = EasySubwayAccessibleColors.surfaceSubtle;
    final radius = Radius.circular(_barHeight / 2);
    for (var index = 0; index < children.length; index++) {
      if (index >= _isWalkFlags.length || !_isWalkFlags[index]) continue;
      final child = children[index];
      final childOffset =
          (child.parentData! as _ProportionalWrapParentData).offset;
      var left = childOffset.dx;
      var right = childOffset.dx + child.size.width;
      var connectsLeft = false;
      var connectsRight = false;
      if (index > 0) {
        final prev = children[index - 1];
        final prevOffset =
            (prev.parentData! as _ProportionalWrapParentData).offset;
        if ((prevOffset.dy - childOffset.dy).abs() < 1.0) {
          connectsLeft = true;
          if (!_isWalkFlags[index - 1]) {
            left -= math.min(_barHeight / 2, prev.size.width / 2);
          }
        }
      }
      if (index + 1 < children.length) {
        final next = children[index + 1];
        final nextOffset =
            (next.parentData! as _ProportionalWrapParentData).offset;
        if ((nextOffset.dy - childOffset.dy).abs() < 1.0) {
          connectsRight = true;
          if (!_isWalkFlags[index + 1]) {
            right += math.min(_barHeight / 2, next.size.width / 2);
          }
        }
      }
      final top = offset.dy + childOffset.dy + _walkTop;
      final rect = Rect.fromLTRB(
        offset.dx + left,
        top,
        offset.dx + right,
        top + _barHeight,
      );
      context.canvas.drawRRect(
        RRect.fromRectAndCorners(
          rect,
          topLeft: connectsLeft ? Radius.zero : radius,
          bottomLeft: connectsLeft ? Radius.zero : radius,
          topRight: connectsRight ? Radius.zero : radius,
          bottomRight: connectsRight ? Radius.zero : radius,
        ),
        trackPaint,
      );
    }
    defaultPaint(context, offset);
  }
}

/// `오전 12:36 기준 (출발 대기 4시간 35분)` 줄. 위아래 구분선으로 요약과 상세를 나눈다.
class JourneyBasisRow extends StatelessWidget {
  const JourneyBasisRow({
    required this.label,
    this.horizontalPadding = 0,
    super.key,
  });

  final String label;
  final double horizontalPadding;

  static const _style = TextStyle(
    fontSize: 14,
    color: EasySubwayAccessibleColors.mutedText,
    fontFeatures: [FontFeature.tabularFigures()],
  );

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: 1, color: EasySubwayAccessibleColors.line),
        Padding(
          padding: EdgeInsets.symmetric(
            horizontal: horizontalPadding,
            vertical: EasySubwaySpacing.md,
          ),
          child: LayoutBuilder(
            builder: (context, constraints) {
              final scaler = MediaQuery.textScalerOf(context);
              final isScaledUp = scaler.scale(1.0) > 1.01;
              final baseStyle = DefaultTextStyle.of(
                context,
              ).style.merge(_style);
              final fits = JourneyResultSummaryView._fitsSummarySingleLine(
                label,
                baseStyle,
                scaler,
                constraints.maxWidth,
              );
              if (fits || (!isScaledUp && constraints.maxWidth >= 260)) {
                return Text(
                  label,
                  key: const Key('journey-basis-row'),
                  style: _style,
                );
              }
              return Wrap(
                key: const Key('journey-basis-row'),
                spacing: 4,
                runSpacing: 2,
                children: [
                  for (final token in _basisTokens(label))
                    Text(token, style: _style),
                ],
              );
            },
          ),
        ),
        const Divider(height: 1, color: EasySubwayAccessibleColors.line),
      ],
    );
  }

  static List<String> _basisTokens(String label) {
    final parenIdx = label.indexOf(' (');
    if (parenIdx <= 0) {
      return [_bindUnits(label)];
    }
    final prefix = label.substring(0, parenIdx).replaceAll(' ', '\u00A0');
    final suffix = label
        .substring(parenIdx + 1)
        .replaceAll('출발 대기 ', '출발\u00A0대기\u00A0');
    return [prefix, _bindUnits(suffix)];
  }

  static final _durationUnitPattern = RegExp(r'(\d+)\s*(시간|분)');

  static String _bindUnits(String text) {
    return text.replaceAllMapped(
      _durationUnitPattern,
      (match) => '${match.group(1)}\u2060${match.group(2)}',
    );
  }
}

/// 경로 후보 위의 계단 상태 안내(#441). 안내마다 한 덩어리로 읽힌다.
class JourneyStairStatusNotices extends StatelessWidget {
  const JourneyStairStatusNotices({required this.notices, super.key});

  final List<JourneyStairStatusNotice> notices;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < notices.length; index++) ...[
          if (index > 0) const SizedBox(height: 8),
          _notice(notices[index]),
        ],
      ],
    );
  }

  Widget _notice(JourneyStairStatusNotice notice) {
    const content = EasySubwayAccessibleColors.statusWarningContent;
    return Semantics(
      container: true,
      label: notice.semanticsLabel,
      child: ExcludeSemantics(
        child: Container(
          key: Key('journey-stair-status-${notice.kind.name}'),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: ShapeDecoration(
            color: EasySubwayAccessibleColors.statusWarningSurface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                notice.title,
                style: const TextStyle(
                  fontSize: 14,
                  fontWeight: EasySubwayFontWeight.emphasis,
                  color: content,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                notice.body,
                style: const TextStyle(
                  fontSize: 13,
                  color: EasySubwayAccessibleColors.contentSecondary,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 계단 없는 경로만 요청했는데 그런 경로가 없을 때(422
/// `ACCESSIBILITY_CONSTRAINT_UNSATISFIED`) 사실과 다음 행동을 보여 준다(#441).
class JourneyStepFreeUnavailablePanel extends StatelessWidget {
  const JourneyStepFreeUnavailablePanel({
    required this.copy,
    required this.onShowStandardRoutes,
    required this.onReselectStations,
    super.key,
  });

  final JourneyFailureCopy copy;

  /// null이면 누를 수 없다(알림 전환 중).
  final VoidCallback? onShowStandardRoutes;
  final VoidCallback onReselectStations;

  @override
  Widget build(BuildContext context) {
    final detail = copy.detail;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Semantics(
          container: true,
          label: [copy.message, ?detail].join(' '),
          child: ExcludeSemantics(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  copy.message,
                  key: const Key('journey-failure-message'),
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayAccessibleColors.text,
                  ),
                ),
                if (detail != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    detail,
                    key: const Key('journey-failure-detail'),
                    style: const TextStyle(
                      fontSize: 13,
                      color: EasySubwayAccessibleColors.contentSecondary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        FilledButton(
          key: const Key('journey-show-standard-routes-button'),
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            backgroundColor: EasySubwayAccessibleColors.primary,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          onPressed: onShowStandardRoutes,
          child: const Text('일반 경로 보기'),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          key: const Key('journey-failure-action-button'),
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(48),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            ),
          ),
          onPressed: onReselectStations,
          child: const Text('출발·도착역 다시 선택'),
        ),
      ],
    );
  }
}

/// 환승 노드 아래의 이동 안내 단계(#451). 단계 문장은 원천 문장 그대로이고,
/// 토글에는 단계 수만 적는다. 단계가 없으면 아무것도 그리지 않는다.
class JourneyTransferGuideSteps extends StatelessWidget {
  const JourneyTransferGuideSteps({
    required this.legIndex,
    required this.steps,
    required this.expanded,
    required this.onToggle,
    super.key,
  });

  final int legIndex;
  final List<String> steps;
  final bool expanded;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    if (steps.isEmpty) return const SizedBox.shrink();
    final label = '이동 방법 ${steps.length}단계';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          button: true,
          expanded: expanded,
          label: label,
          onTap: onToggle,
          excludeSemantics: true,
          child: InkWell(
            key: Key('journey-transfer-guide-toggle-$legIndex'),
            onTap: onToggle,
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: Text(
                      label,
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: EasySubwayFontWeight.regular,
                        color: EasySubwayAccessibleColors.secondaryText,
                      ),
                    ),
                  ),
                  const SizedBox(width: 2),
                  AppSvgIcon.tabler(
                    expanded ? 'chevron-up' : 'chevron-down',
                    size: 18,
                    color: EasySubwayAccessibleColors.secondaryText,
                  ),
                ],
              ),
            ),
          ),
        ),
        if (expanded)
          Column(
            key: Key('journey-transfer-guide-steps-$legIndex'),
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final step in steps)
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text(
                    step,
                    style: const TextStyle(
                      fontSize: 14,
                      height: 1.35,
                      color: EasySubwayAccessibleColors.text,
                    ),
                  ),
                ),
            ],
          ),
      ],
    );
  }
}
