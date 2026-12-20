import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../../accessible_design.dart';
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
/// 행 구조는 OpenTripPlanner otp-ui `packages/itinerary-body/src/ItineraryBody/
/// place-row.tsx`(MIT)의 LineColumn·PlaceHeader·PlaceDetails 배치와, 같은 저장소
/// `TransitLegBody/index.tsx`·`intermediate-stops.tsx`의 "N개 역 이동" 펼침 행과
/// 정차역 점 목록을 따른다. 값은 서버 경로 응답에서 온 [JourneyTimelineNode]만 쓴다.
class JourneyTimeline extends StatelessWidget {
  const JourneyTimeline({
    required this.nodes,
    required this.isRideExpanded,
    required this.onToggleRide,
    required this.boardingExtras,
    required this.alightingExtras,
    required this.transferExtras,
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

  /// 역 이름 `>`와 실시간 칩이 여는 기존 역 화면. null이면 링크를 그리지 않는다.
  final ValueChanged<String>? onOpenStation;

  /// 시간표 칩이 여는 기존 역 시간표 화면. null이면 칩을 그리지 않는다.
  final ValueChanged<String>? onOpenStationTimetable;

  @override
  Widget build(BuildContext context) {
    final scaler = MediaQuery.textScalerOf(context);
    final isScaledUp = scaler.scale(16) > 22;
    final railWidth = _railWidth(DefaultTextStyle.of(context).style, scaler);
    final railGap = isScaledUp ? 6.0 : 10.0;
    return LayoutBuilder(
      builder: (context, constraints) {
        final contentWidth = constraints.hasBoundedWidth
            ? math.max(0.0, constraints.maxWidth - railWidth - railGap)
            : (MediaQuery.maybeSizeOf(context)?.width ?? 390.0) -
                  railWidth -
                  railGap -
                  48.0;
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
                      railWidth: railWidth,
                      railGap: railGap,
                      rail: const _RailSpec.walk(),
                      showDivider: true,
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
                        railWidth: railWidth,
                        railGap: railGap,
                        rail: _RailSpec(
                          below: const _Track.walk(),
                          marker: _StepMarker.endpoint(
                            svgIconName: 'map-pin',
                            color: EasySubwayFanMenuColors.pinEdgeDeparture,
                            time: departureTime,
                          ),
                        ),
                        showDivider: index > 0,
                        topPadding: 19.0,
                        content: _endpointWalkContent(
                          context,
                          contentWidth: contentWidth,
                          stationTitle: '$stationHeading 출발',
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
                        railWidth: railWidth,
                        railGap: railGap,
                        rail: _RailSpec(
                          above: const _Track.walk(),
                          marker: _StepMarker.endpoint(
                            svgIconName: 'flag',
                            color: EasySubwayFanMenuColors.pinEdgeArrival,
                            time: arrivalTime,
                          ),
                        ),
                        showDivider: index > 0,
                        topPadding: 19.0,
                        content: _endpointWalkContent(
                          context,
                          contentWidth: contentWidth,
                          stationTitle: '$stationHeading 도착',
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

  Widget _scaledWalkRow(
    BuildContext context,
    String walkLabel, {
    required double contentWidth,
    String? waitLabel,
  }) {
    final scaler = MediaQuery.textScalerOf(context);
    final fontSize = scaler.scale(_secondaryStyle.fontSize!);
    final desiredIconSize = fontSize.clamp(16.0, 22.0);
    final baseStyle = DefaultTextStyle.of(context).style.merge(_secondaryStyle);
    final available = contentWidth;
    final iconSize = fontSize > 36.0
        ? 14.0
        : available < desiredIconSize + 24.0
        ? math.min(desiredIconSize, math.max(12.0, available - 6.0))
        : desiredIconSize;
    final gap = iconSize < 16.0 ? 4.0 : 5.0;
    final lineHeight = fontSize * (_secondaryStyle.height ?? 1.5);
    final topPad = math.max(0.0, (lineHeight - iconSize) / 2);
    final textMaxWidth = available - iconSize - gap;
    final displayWalk =
        _fitsTimelineSingleLine(walkLabel, baseStyle, scaler, textMaxWidth)
        ? Text(walkLabel, style: _secondaryStyle)
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final token in _splitWalkTokens(walkLabel))
                Text(token, style: _secondaryStyle),
            ],
          );
    final displayWait = waitLabel == null
        ? null
        : (_fitsTimelineSingleLine(waitLabel, baseStyle, scaler, textMaxWidth)
              ? waitLabel
              : _bindWalkTokens(waitLabel));
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: EdgeInsets.only(top: topPad),
          child: AppSvgIcon.tabler(
            'walk',
            size: iconSize,
            color: EasySubwayAccessibleColors.contentSecondary,
          ),
        ),
        SizedBox(width: gap),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              displayWalk,
              if (displayWait != null)
                Text(displayWait, style: _secondaryStyle),
            ],
          ),
        ),
      ],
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
    return Semantics(
      label: semanticsLabel,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              stationTitle,
              style: _bodyStyle.copyWith(
                fontWeight: EasySubwayFontWeight.emphasis,
              ),
            ),
            const SizedBox(height: 2),
            _scaledWalkRow(context, walkLabel, contentWidth: contentWidth),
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
    final lineColor = journeyLineColor(node.lineId);
    final ride = _Track.solid(lineColor);
    final expanded = isRideExpanded(node.legIndex);
    final stationTapTop = onOpenStation != null ? 7.0 : 19.0;
    return [
      _row(
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(
          above: arrivesFromWalk ? const _Track.walk() : null,
          below: ride,
          marker: _StepMarker.boarding(
            svgIconName: 'train',
            color: lineColor,
            time: node.departureTime,
          ),
        ),
        showDivider: !isFirst,
        topPadding: stationTapTop,
        bottomPadding: EasySubwaySpacing.sm,
        content: _boardingContent(
          context,
          node,
          lineColor,
          contentWidth: contentWidth,
        ),
      ),
      _row(
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(above: ride, below: ride),
        showDivider: true,
        topPadding: EasySubwaySpacing.xs,
        bottomPadding: EasySubwaySpacing.xs,
        content: _stopsToggle(node, expanded, contentWidth: contentWidth),
      ),
      if (expanded)
        for (final stop in node.intermediateStops)
          _row(
            railWidth: railWidth,
            railGap: railGap,
            rail: _RailSpec(above: ride, below: ride, stopDot: true),
            contentPadding: EasySubwaySpacing.xs,
            content: _stopContent(stop),
          ),
      _row(
        railWidth: railWidth,
        railGap: railGap,
        rail: _RailSpec(
          above: ride,
          below: leavesOnWalk ? const _Track.walk() : null,
          marker: _StepMarker.alighting(
            color: lineColor,
            time: node.arrivalTime,
          ),
        ),
        showDivider: true,
        topPadding: stationTapTop,
        content: _alightingContent(node),
      ),
    ];
  }

  Widget _boardingContent(
    BuildContext context,
    JourneyRideNode node,
    Color lineColor, {
    required double contentWidth,
  }) {
    final scaler = MediaQuery.textScalerOf(context);
    final bodyBaseStyle = DefaultTextStyle.of(context).style.merge(_bodyStyle);
    final chips = <Widget>[
      if (onOpenStation case final open?)
        _StationChip(
          key: Key('journey-ride-realtime-${node.legIndex}'),
          label: '실시간',
          semanticsLabel: '${node.boardingHeading} 실시간 도착 정보',
          onPressed: () => open(node.boardingStationId),
        ),
      if (onOpenStationTimetable case final open?)
        _StationChip(
          key: Key('journey-ride-timetable-${node.legIndex}'),
          label: '시간표',
          semanticsLabel: '${node.boardingHeading} 시간표',
          onPressed: () => open(node.boardingStationId),
        ),
    ];
    final isScaledUp = scaler.scale(16) > 22;
    final inlineChips = chips.isNotEmpty && !isScaledUp && contentWidth >= 240;
    final infoWidth = inlineChips
        ? math.max(0.0, contentWidth - chips.length * 64.0 - 8.0)
        : contentWidth;
    final infoColumn = Semantics(
      label: node.semanticsLabel,
      child: ExcludeSemantics(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (node.directionLabel case final direction?)
              Text(direction, style: _bodyStyle),
            if (node.isExpress) const Text('급행', style: _expressStyle),
            for (final line in node.carDoorLines)
              _carDoorLine(
                line,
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
          lineInk: lineInkOnWhite(lineColor),
          stationHeading: node.boardingHeading,
          semanticsLabel: '${node.lineName} ${node.boardingHeading}',
          onTap: _openStation(node.boardingStationId),
        ),
        const SizedBox(height: EasySubwaySpacing.xs),
        if (inlineChips)
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Expanded(child: infoColumn),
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
        const SizedBox(height: EasySubwaySpacing.sm),
        _TrainCard(node: node),
      ],
    );
  }

  static Widget _carDoorLine(
    String line, {
    required TextStyle baseStyle,
    required TextScaler scaler,
    required double contentWidth,
  }) {
    if (_fitsTimelineSingleLine(line, baseStyle, scaler, contentWidth)) {
      return Text(line, style: _bodyStyle);
    }
    return Wrap(
      spacing: 4,
      children: [
        for (final token in _carDoorTokens(line))
          Text(token, style: _bodyStyle),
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
        final scaler = MediaQuery.textScalerOf(context);
        final baseStyle = DefaultTextStyle.of(
          context,
        ).style.merge(_secondaryStyle);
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
                size: 18,
                color: EasySubwayAccessibleColors.secondaryText,
              )
            : null;
        final Widget content;
        if (fits) {
          final text = Text(node.stopToggleLabel, style: _secondaryStyle);
          content = chevron == null
              ? text
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(child: text),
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
                      Flexible(child: Text(tokens[i], style: _secondaryStyle)),
                      chevron,
                    ],
                  )
                else
                  Text(tokens[i], style: _secondaryStyle),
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

  Widget _stopContent(JourneyIntermediateStop stop) {
    return MergeSemantics(
      child: Wrap(
        spacing: EasySubwaySpacing.md,
        children: [
          if (stop.time case final time?)
            Text(
              time,
              style: _secondaryStyle.copyWith(
                fontFeatures: const [FontFeature.tabularFigures()],
              ),
            ),
          Text(stop.heading, style: _bodyStyle),
        ],
      ),
    );
  }

  Widget _alightingContent(JourneyRideNode node) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _StationHeading(
          key: Key('journey-alight-heading-${node.legIndex}'),
          stationHeading: node.alightingHeading,
          semanticsLabel: '${node.alightingHeading} 하차, ${node.arrivalTime} 도착',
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
            child: _scaledWalkRow(
              context,
              node.walkLabel,
              contentWidth: contentWidth,
              waitLabel: node.waitLabel,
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

  Widget _row({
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
                  const Divider(
                    height: 1,
                    thickness: 1,
                    color: EasySubwayAccessibleColors.line,
                  ),
                Padding(
                  padding: EdgeInsets.only(
                    top: resolvedTop,
                    bottom: resolvedBottom,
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

  static double _railWidth(TextStyle baseStyle, TextScaler scaler) {
    final painter = TextPainter(
      text: TextSpan(text: '00:00', style: baseStyle.merge(_chipStyle)),
      textDirection: TextDirection.ltr,
      textScaler: scaler,
      maxLines: 1,
    )..layout();
    final width = painter.width + _chipHorizontalPadding * 2 + 2;
    painter.dispose();
    return math.max(_minRailWidth, width);
  }
}

const _minRailWidth = 52.0;
const _chipHorizontalPadding = 6.0;
const _markerDiameter = 30.0;
const _rideTrackWidth = 8.0;
const _walkDotRadius = 3.0;
const _walkDotGap = 10.0;
const _stopDotRadius = 4.0;

const _bodyStyle = TextStyle(
  fontSize: 16,
  height: 1.5,
  color: EasySubwayAccessibleColors.text,
);
const _secondaryStyle = TextStyle(
  fontSize: 16,
  height: 1.5,
  color: EasySubwayAccessibleColors.secondaryText,
);
const _expressStyle = TextStyle(
  fontSize: 16,
  height: 1.5,
  fontWeight: EasySubwayFontWeight.emphasis,
  color: EasySubwayAccessibleColors.statusDangerContent,
);
const _chipStyle = TextStyle(
  fontSize: 13,
  color: EasySubwayAccessibleColors.text,
  fontFeatures: [FontFeature.tabularFigures()],
);
