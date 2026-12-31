import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../../accessible_design.dart';
import '../../../../core/l10n/l10n.dart';
import '../../../../core/ui/app_svg_icon.dart';
import '../../../../core/ui/line_mark.dart';
import '../../../../design_tokens.dart';
import 'journey_result_view_model.dart';
import 'journey_result_widgets.dart';

part 'journey_timeline_rail.dart';
part 'journey_timeline_station_widgets.dart';

/// 경로 상세의 세로 타임라인. 행마다 왼쪽 선 칸과 오른쪽 내용 칸을 둔다. 선 칸은
/// 탑승 구간이 노선색 굵은 선, 걷는 구간이 회색 점선이고, 승차 단계는 열차 아이콘,
/// 하차 단계는 노선색 정차 링, 도보 행은 점선과 도보 아이콘을 얹는다.
///
/// 행은 선 칸·역 제목·상세 내용 3단 배치로 구성하며, 탑승 구간의 "N개 역 이동"
/// 펼침 행과 정차역 점 목록을 포함한 모든 값은 서버 경로 응답의 [JourneyTimelineNode]만 쓴다.
class JourneyTimeline extends StatelessWidget {
  const JourneyTimeline({
    required this.nodes,
    required this.isRideExpanded,
    required this.onToggleRide,
    required this.boardingExtras,
    required this.alightingExtras,
    required this.transferExtras,
    this.leftPadding = 0.0,
    this.rightPadding = 0.0,
    this.onOpenStation,
    this.onOpenStationTimetable,
    super.key,
  });

  final List<JourneyTimelineNode> nodes;
  final bool Function(int legIndex) isRideExpanded;
  final ValueChanged<int> onToggleRide;

  /// 승차·하차 단계 아래에 붙는 안내(계단 없는 이동의 승강장 틈 등).
  final Widget Function(JourneyRideNode node) boardingExtras;
  final Widget Function(JourneyRideNode node) alightingExtras;

  /// 환승 줄 아래에 붙는 안내(역 밖 환승 배지, 재승차, 환승 이동 안내).
  final Widget Function(JourneyTransferNode node) transferExtras;

  /// 왼쪽 레일 바깥 여백.
  final double leftPadding;

  /// 오른쪽 본문 여백. 행 구분선은 이 여백을 무시하고 오른쪽 끝까지 이어진다.
  final double rightPadding;

  /// 역 이름 `>`와 실시간 칩이 여는 기존 역 화면. null이면 링크를 그리지 않는다.
  final ValueChanged<String>? onOpenStation;

  /// 시간표 칩이 여는 기존 역 시간표 화면. null이면 칩을 그리지 않는다.
  final ValueChanged<String>? onOpenStationTimetable;

  @override
  Widget build(BuildContext context) {
    final colors = EasySubwayPalette.of(context);
    final scaler = MediaQuery.textScalerOf(context);
    final isScaledUp = scaler.scale(16) > 22;
    final railWidth = _railWidth(
      DefaultTextStyle.of(context).style,
      scaler,
      colors,
    );
    final railGap = isScaledUp ? 6.0 : 10.0;
    return LayoutBuilder(
      builder: (context, constraints) {
        final contentWidth = constraints.hasBoundedWidth
            ? math.max(
                0.0,
                constraints.maxWidth -
                    leftPadding -
                    railWidth -
                    railGap -
                    rightPadding,
              )
            : (MediaQuery.maybeSizeOf(context)?.width ?? 390.0) -
                  leftPadding -
                  railWidth -
                  railGap -
                  rightPadding;
        final rows = <Widget>[];
        for (var index = 0; index < nodes.length; index++) {
          final node = nodes[index];
          final previous = index > 0 ? nodes[index - 1] : null;
          final next = index + 1 < nodes.length ? nodes[index + 1] : null;
          rows.add(
            KeyedSubtree(
              key: Key('selected-journey-leg-${node.legIndex}'),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: switch (node) {
                  JourneyRideNode() => _rideRows(
                    context,
                    node,
                    railWidth: railWidth,
                    railGap: railGap,
                    contentWidth: contentWidth,
                    arrivesFromWalk:
                        previous != null && previous is! JourneyRideNode,
                    leavesOnWalk: next != null && next is! JourneyRideNode,
                    isFirst: index == 0,
                  ),
                  JourneyTransferNode() => [
                    _row(
                      context,
                      railWidth: railWidth,
                      railGap: railGap,
                      rail: _RailSpec.walk(colors.inkMuted),
                      showDivider: true,
                      topPadding: 14.0,
                      bottomPadding: 14.0,
                      content: _transferContent(
                        context,
                        node,
                        contentWidth: contentWidth,
                      ),
                    ),
                  ],
                  JourneyDepartureNode(
                    :final stationHeading,
                    :final departureTime,
                    :final walkLabel,
                    :final semanticsLabel,
                  ) =>
                    [
                      _row(
                        context,
                        railWidth: railWidth,
                        railGap: railGap,
                        rail: _RailSpec(
                          below: _Track.walk(colors.inkMuted),
                          marker: _StepMarker.endpoint(
                            svgIconName: 'map-pin',
                            color: EasySubwayFanMenuColors.pinEdgeDeparture,
                            time: departureTime,
                          ),
                        ),
                        showDivider: index > 0,
                        topPadding: 15.0,
                        bottomPadding: 14.0,
                        content: _endpointWalkContent(
                          context,
                          contentWidth: contentWidth,
                          stationTitle: context.l10n
                              .journeyTimelineDepartureTitle(stationHeading),
                          walkLabel: walkLabel,
                          semanticsLabel: semanticsLabel,
                        ),
                      ),
                    ],
                  JourneyArrivalNode(
                    :final stationHeading,
                    :final arrivalTime,
                    :final walkLabel,
                    :final semanticsLabel,
                  ) =>
                    [
                      _row(
                        context,
                        railWidth: railWidth,
                        railGap: railGap,
                        rail: _RailSpec(
                          above: _Track.walk(colors.inkMuted),
                          marker: _StepMarker.endpoint(
                            svgIconName: 'flag',
                            color: EasySubwayFanMenuColors.pinEdgeArrival,
                            time: arrivalTime,
                          ),
                        ),
                        showDivider: index > 0,
                        topPadding: 15.0,
                        bottomPadding: 14.0,
                        content: _endpointWalkContent(
                          context,
                          contentWidth: contentWidth,
                          stationTitle: context.l10n
                              .journeyTimelineArrivalTitle(stationHeading),
                          walkLabel: walkLabel,
                          semanticsLabel: semanticsLabel,
                        ),
                      ),
                    ],
                },
              ),
            ),
          );
        }
        return Column(
          key: const Key('journey-timeline'),
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: rows,
        );
      },
    );
  }

  Widget _walkTextBlock(
    BuildContext context,
    String walkLabel, {
    required double contentWidth,
    String? waitLabel,
    bool emphasizeMinutes = false,
  }) {
    final colors = EasySubwayPalette.of(context);
    final secondaryStyle = _secondaryStyle(colors);
    final scaler = MediaQuery.textScalerOf(context);
    final baseStyle = DefaultTextStyle.of(context).style.merge(secondaryStyle);
    final fitsWalk = _fitsTimelineSingleLine(
      walkLabel,
      baseStyle,
      scaler,
      contentWidth,
    );
    final Widget displayWalk;
    if (fitsWalk) {
      displayWalk = emphasizeMinutes
          ? _walkRichText(walkLabel, colors)
          : Text(walkLabel, style: secondaryStyle);
    } else {
      displayWalk = Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final token in _splitWalkTokens(walkLabel))
            emphasizeMinutes
                ? _walkRichText(token, colors)
                : Text(token, style: secondaryStyle),
        ],
      );
    }
    final displayWait = waitLabel == null
        ? null
        : (_fitsTimelineSingleLine(waitLabel, baseStyle, scaler, contentWidth)
              ? waitLabel
              : _bindWalkTokens(waitLabel));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        displayWalk,
        if (displayWait != null) ...[
          const SizedBox(height: 2),
          Text(displayWait, style: secondaryStyle),
        ],
      ],
    );
  }

  static Widget _walkRichText(String text, EasySubwayPalette colors) {
    final match = _walkMinutePattern.firstMatch(text);
    final start = match?.start ?? text.length;
    final end = match?.end ?? text.length;
    return Text.rich(
      TextSpan(
        style: _secondaryStyle(colors),
        children: [
          if (start > 0) TextSpan(text: text.substring(0, start)),
          if (end > start)
            TextSpan(
              text: text.substring(start, end),
              style: _emphasisBodyStyle(colors),
            ),
          if (end < text.length) TextSpan(text: text.substring(end)),
        ],
      ),
    );
  }

  static bool _fitsTimelineSingleLine(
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

  static List<String> _splitWalkTokens(String text) {
    final idx = text.indexOf(' 도보 ');
    if (idx > 0) {
      return [text.substring(0, idx), _bindWalkTokens(text.substring(idx + 1))];
    }
    return [_bindWalkTokens(text)];
  }

  static final _walkMinutePattern = RegExp(r'(\d+)\s*분');
  static final _durationUnitPattern = RegExp(r'(\d+)\s*(시간|분)');

  static String _bindWalkTokens(String text) {
    return text
        .replaceAll('도보 ', '도보\u00A0')
        .replaceAll('환승 대기 ', '환승\u00A0대기\u00A0')
        .replaceAllMapped(
          _walkMinutePattern,
          (match) => '${match.group(1)}\u2060분',
        );
  }

  Widget _endpointWalkContent(
    BuildContext context, {
    required double contentWidth,
    required String stationTitle,
    required String walkLabel,
    required String semanticsLabel,
  }) {
    final colors = EasySubwayPalette.of(context);
    return Semantics(
      label: semanticsLabel,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              stationTitle,
              style: _bodyStyle(
                colors,
              ).copyWith(fontWeight: EasySubwayFontWeight.emphasis),
            ),
            const SizedBox(height: 2),
            _walkTextBlock(context, walkLabel, contentWidth: contentWidth),
          ],
        ),
      ),
    );
  }

  List<Widget> _rideRows(
    BuildContext context,
    JourneyRideNode node, {
    required double railWidth,
    required double railGap,
    required double contentWidth,
    required bool arrivesFromWalk,
    required bool leavesOnWalk,
    required bool isFirst,
  }) {
    final colors = EasySubwayPalette.of(context);
    final lineColor = journeyLineColor(node.lineId);
    final ride = _Track.solid(lineColor);
    final expanded = isRideExpanded(node.legIndex);
    final stationTapTop = onOpenStation != null ? 2.0 : 15.0;
    final stopCount = node.intermediateStops.length;
    return [
      _row(
        context,
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(
          above: arrivesFromWalk ? _Track.walk(colors.inkMuted) : null,
          below: ride,
          marker: _StepMarker.boarding(
            color: lineColor,
            time: node.departureTime,
          ),
        ),
        showDivider: !isFirst,
        topPadding: stationTapTop,
        bottomPadding: 14.0,
        content: _boardingContent(
          context,
          node,
          lineColor,
          contentWidth: contentWidth,
        ),
      ),
      _row(
        context,
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(above: ride, below: ride),
        showDivider: true,
        topPadding: 2.0,
        bottomPadding: expanded && stopCount > 0 ? 0.0 : 2.0,
        content: _stopsToggle(node, expanded, contentWidth: contentWidth),
      ),
      if (expanded)
        for (var i = 0; i < stopCount; i++)
          _row(
            context,
            railWidth: railWidth,
            railGap: railGap,
            rail: _RailSpec(above: ride, below: ride, stopDot: true),
            topPadding: i == 0 ? 0.0 : 4.0,
            bottomPadding: i == stopCount - 1 ? 12.0 : 4.0,
            content: _stopContent(context, node.intermediateStops[i]),
          ),
      _row(
        context,
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(
          above: ride,
          below: leavesOnWalk ? _Track.walk(colors.inkMuted) : null,
          marker: _StepMarker.alighting(
            color: colors.inkMuted,
            time: node.arrivalTime,
          ),
        ),
        showDivider: true,
        topPadding: stationTapTop,
        bottomPadding: 14.0,
        content: _alightingContent(context, node),
      ),
    ];
  }

  Widget _boardingContent(
    BuildContext context,
    JourneyRideNode node,
    Color lineColor, {
    required double contentWidth,
  }) {
    final colors = EasySubwayPalette.of(context);
    final bodyStyle = _bodyStyle(colors);
    final scaler = MediaQuery.textScalerOf(context);
    final bodyBaseStyle = DefaultTextStyle.of(context).style.merge(bodyStyle);
    final isScaledUp = scaler.scale(16) > 22;
    final hasChips = onOpenStation != null || onOpenStationTimetable != null;
    final inlineChips = hasChips && !isScaledUp && contentWidth >= 240;
    const inlineChipAlignment = Alignment(0, -0.4);
    final l10n = context.l10n;
    final chips = <Widget>[
      if (onOpenStation case final open?)
        _StationChip(
          key: Key('journey-ride-realtime-${node.legIndex}'),
          label: l10n.stationDetailBadgeRealtime,
          semanticsLabel: l10n.journeyTimelineRealtimeSemantics(
            node.boardingHeading,
          ),
          pillAlignment: inlineChips ? inlineChipAlignment : Alignment.center,
          onPressed: () => open(node.boardingStationId),
        ),
      if (onOpenStationTimetable case final open?)
        _StationChip(
          key: Key('journey-ride-timetable-${node.legIndex}'),
          label: l10n.stationDetailBadgeTimetable,
          semanticsLabel: l10n.journeyTimelineTimetableSemantics(
            node.boardingHeading,
          ),
          pillAlignment: inlineChips ? inlineChipAlignment : Alignment.center,
          onPressed: () => open(node.boardingStationId),
        ),
    ];
    final infoWidth = inlineChips
        ? math.max(0.0, contentWidth - chips.length * 64.0 - 8.0)
        : contentWidth;
    final infoLineCount =
        (node.directionLabel != null ? 1 : 0) +
        (node.isExpress ? 1 : 0) +
        node.carDoorLines.length;
    final infoColumn = Semantics(
      label: node.semanticsLabel,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (node.directionLabel case final direction?)
              Text(direction, style: bodyStyle),
            if (node.isItxCheongchun)
              _itxCheongchunBadge(context, colors)
            else if (node.isExpress)
              Text(l10n.journeyExpressBadge, style: _expressStyle(colors)),
            for (final line in node.carDoorLines)
              _carDoorLine(
                line,
                colors: colors,
                baseStyle: bodyBaseStyle,
                scaler: scaler,
                contentWidth: infoWidth,
              ),
          ],
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationHeading(
          key: Key('journey-ride-heading-${node.legIndex}'),
          lineName: node.lineName,
          lineInk: lineInkOnSurface(lineColor, colors.surface),
          stationHeading: node.boardingHeading,
          semanticsLabel: '${node.lineName} ${node.boardingHeading}',
          onTap: _openStation(node.boardingStationId),
        ),
        if (onOpenStation == null) const SizedBox(height: EasySubwaySpacing.xs),
        if (inlineChips)
          Row(
            crossAxisAlignment: infoLineCount > 1
                ? CrossAxisAlignment.end
                : CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Padding(
                  padding: infoLineCount > 1
                      ? const EdgeInsets.only(bottom: 14)
                      : const EdgeInsets.only(top: 10),
                  child: infoColumn,
                ),
              ),
              const SizedBox(width: EasySubwaySpacing.sm),
              for (var i = 0; i < chips.length; i++) ...[
                if (i > 0) const SizedBox(width: 6),
                chips[i],
              ],
            ],
          )
        else
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.end,
            spacing: EasySubwaySpacing.sm,
            runSpacing: EasySubwaySpacing.sm,
            children: [
              infoColumn,
              if (chips.isNotEmpty)
                Wrap(
                  spacing: EasySubwaySpacing.sm,
                  runSpacing: EasySubwaySpacing.xs,
                  children: chips,
                ),
            ],
          ),
        boardingExtras(node),
        if (!inlineChips) const SizedBox(height: 10),
        _TrainCard(node: node),
      ],
    );
  }

  Widget _itxCheongchunBadge(BuildContext context, EasySubwayPalette colors) {
    return ExcludeSemantics(
      child: Container(
        key: const Key('servicePatternItxCheongchunBadge'),
        decoration: ShapeDecoration(
          color: colors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(EasySubwayRadius.control),
            side: BorderSide(color: colors.line),
          ),
        ),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        child: Text(
          context.l10n.serviceClassItxCheongchun,
          style: Theme.of(context).textTheme.labelLarge?.copyWith(
            fontWeight: EasySubwayFontWeight.emphasis,
            color: colors.secondaryText,
            height: 1.2,
          ),
        ),
      ),
    );
  }

  static Widget _carDoorLine(
    String line, {
    required EasySubwayPalette colors,
    required TextStyle baseStyle,
    required TextScaler scaler,
    required double contentWidth,
  }) {
    final bodyStyle = _bodyStyle(colors);
    if (_fitsTimelineSingleLine(line, baseStyle, scaler, contentWidth)) {
      return Text(line, style: bodyStyle);
    }
    return Wrap(
      spacing: 4,
      children: [
        for (final token in _carDoorTokens(line)) Text(token, style: bodyStyle),
      ],
    );
  }

  static List<String> _carDoorTokens(String line) {
    const marker = ' 가까운 문: ';
    final idx = line.indexOf(marker);
    if (idx > 0) {
      return [
        line.substring(0, idx).replaceAll(' ', '\u00A0'),
        line.substring(idx + 1).replaceAll(' ', '\u00A0'),
      ];
    }
    return [line.replaceAll(' ', '\u00A0')];
  }

  Widget _stopsToggle(
    JourneyRideNode node,
    bool expanded, {
    required double contentWidth,
  }) {
    return Builder(
      builder: (context) {
        final colors = EasySubwayPalette.of(context);
        final secondaryStyle = _secondaryStyle(colors);
        final emphasisStyle = _emphasisBodyStyle(colors);
        final scaler = MediaQuery.textScalerOf(context);
        final baseStyle = DefaultTextStyle.of(
          context,
        ).style.merge(secondaryStyle);
        final hasChevron = node.intermediateStops.isNotEmpty;
        final maxLabelWidth = hasChevron ? contentWidth - 18.0 : contentWidth;
        final fits = _fitsTimelineSingleLine(
          node.stopToggleLabel,
          baseStyle,
          scaler,
          maxLabelWidth,
        );
        final chevron = hasChevron
            ? AppSvgIcon.tabler(
                expanded ? 'chevron-up' : 'chevron-down',
                size: 15,
                color: colors.ink,
              )
            : null;
        final Widget content;
        if (fits) {
          final text = Text.rich(
            TextSpan(
              children: [
                TextSpan(
                  text: context.l10n.journeyStopCount(node.stopCount),
                  style: secondaryStyle,
                ),
                TextSpan(text: ' · ', style: _mutedDotStyle(colors)),
                TextSpan(
                  text: context.l10n.journeyRideMinutes(node.rideMinutes),
                  style: emphasisStyle,
                ),
              ],
            ),
          );
          content = chevron == null
              ? text
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(child: text),
                    const SizedBox(width: 2),
                    chevron,
                  ],
                );
        } else {
          final tokens = _stopToggleTokens(node.stopToggleLabel);
          content = Wrap(
            spacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (var i = 0; i < tokens.length; i++)
                if (chevron != null && i == tokens.length - 1)
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(child: Text(tokens[i], style: emphasisStyle)),
                      const SizedBox(width: 2),
                      chevron,
                    ],
                  )
                else
                  Text(
                    tokens[i],
                    style: i == tokens.length - 1
                        ? emphasisStyle
                        : secondaryStyle,
                  ),
            ],
          );
        }
        if (!hasChevron) {
          return ExcludeSemantics(child: content);
        }
        void toggle() => onToggleRide(node.legIndex);
        return Semantics(
          button: true,
          expanded: expanded,
          label: node.stopToggleLabel,
          onTap: toggle,
          excludeSemantics: true,
          child: InkWell(
            key: Key('journey-ride-stops-toggle-${node.legIndex}'),
            onTap: toggle,
            child: ConstrainedBox(
              constraints: const BoxConstraints(
                minHeight: EasySubwayTouchTarget.iconOnly,
              ),
              child: Align(
                alignment: AlignmentDirectional.centerStart,
                widthFactor: 1,
                heightFactor: 1,
                child: content,
              ),
            ),
          ),
        );
      },
    );
  }

  static List<String> _stopToggleTokens(String text) {
    final bound = text.replaceAllMapped(
      _durationUnitPattern,
      (match) => '${match.group(1)}\u2060${match.group(2)}',
    );
    final idx = bound.indexOf(' · ');
    if (idx > 0) {
      return ['${bound.substring(0, idx)}\u00A0·', bound.substring(idx + 3)];
    }
    return [bound];
  }

  Widget _stopContent(BuildContext context, JourneyIntermediateStop stop) {
    final colors = EasySubwayPalette.of(context);
    return MergeSemantics(
      child: Wrap(
        spacing: EasySubwaySpacing.sm,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (stop.time case final time?)
            Text(time, style: _stopTimeStyle(colors)),
          Text(stop.heading, style: _bodyStyle(colors)),
        ],
      ),
    );
  }

  Widget _alightingContent(BuildContext context, JourneyRideNode node) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationHeading(
          key: Key('journey-alight-heading-${node.legIndex}'),
          stationHeading: node.alightingHeading,
          semanticsLabel: context.l10n.journeyTimelineAlightingSemantics(
            node.alightingHeading,
            node.arrivalTime,
          ),
          onTap: _openStation(node.alightingStationId),
        ),
        alightingExtras(node),
      ],
    );
  }

  Widget _transferContent(
    BuildContext context,
    JourneyTransferNode node, {
    required double contentWidth,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          label: node.semanticsLabel,
          child: ExcludeSemantics(
            child: _walkTextBlock(
              context,
              node.walkLabel,
              contentWidth: contentWidth,
              waitLabel: node.waitLabel,
              emphasizeMinutes: true,
            ),
          ),
        ),
        transferExtras(node),
      ],
    );
  }

  VoidCallback? _openStation(String stationId) => switch (onOpenStation) {
    final open? => () => open(stationId),
    null => null,
  };

  Widget _row(
    BuildContext context, {
    required double railWidth,
    required _RailSpec rail,
    required Widget content,
    double railGap = 10.0,
    bool showDivider = false,
    double contentPadding = EasySubwaySpacing.md,
    double? topPadding,
    double? bottomPadding,
  }) {
    final resolvedTop = topPadding ?? contentPadding;
    final resolvedBottom = bottomPadding ?? contentPadding;
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (leftPadding > 0) SizedBox(width: leftPadding),
          SizedBox(
            width: railWidth,
            child: ExcludeSemantics(child: _Rail(spec: rail)),
          ),
          SizedBox(width: railGap),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (showDivider)
                  Divider(
                    height: 1,
                    thickness: 1,
                    color: EasySubwayPalette.of(context).line,
                  ),
                Padding(
                  padding: EdgeInsets.only(
                    top: resolvedTop,
                    bottom: resolvedBottom,
                    right: rightPadding,
                  ),
                  child: content,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  static double _railWidth(
    TextStyle baseStyle,
    TextScaler scaler,
    EasySubwayPalette colors,
  ) {
    final painter = TextPainter(
      text: TextSpan(text: '00:00', style: baseStyle.merge(_chipStyle(colors))),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      maxLines: 1,
    )..layout();
    final width = painter.width + _chipHorizontalPadding * 2 + 2;
    painter.dispose();
    return math.max(_minRailWidth, width);
  }
}

const _minRailWidth = 44.0;
const _chipHorizontalPadding = 4.0;
const _markerDiameter = 28.0;
const _rideTrackWidth = 6.0;
const _walkDotRadius = 2.2;
const _walkDotGap = 8.5;
const _stopDotRadius = 2.0;

TextStyle _bodyTextStyle(Color color) => TextStyle(
  fontSize: EasySubwayTypography.bodySmall,
  height: 1.4,
  color: color,
);
TextStyle _bodyStyle(EasySubwayPalette colors) => _bodyTextStyle(colors.ink);
TextStyle _emphasisBodyStyle(EasySubwayPalette colors) =>
    _bodyTextStyle(colors.ink).copyWith(
      fontWeight: EasySubwayFontWeight.emphasis,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
TextStyle _secondaryStyle(EasySubwayPalette colors) =>
    _bodyTextStyle(colors.inkSecondary);
TextStyle _mutedDotStyle(EasySubwayPalette colors) =>
    _bodyTextStyle(colors.inkMuted);
TextStyle _stopTimeStyle(EasySubwayPalette colors) => TextStyle(
  fontSize: EasySubwayTypography.label,
  height: 1.4,
  color: colors.inkSecondary,
  fontFeatures: const [FontFeature.tabularFigures()],
);
TextStyle _expressStyle(EasySubwayPalette colors) => TextStyle(
  fontSize: EasySubwayTypography.bodySmall,
  height: 1.4,
  fontWeight: EasySubwayFontWeight.emphasis,
  color: colors.danger,
);
TextStyle _chipStyle(EasySubwayPalette colors) => TextStyle(
  fontSize: EasySubwayTypography.micro,
  height: 1.2,
  color: colors.inkSecondary,
  fontFeatures: const [FontFeature.tabularFigures()],
);
