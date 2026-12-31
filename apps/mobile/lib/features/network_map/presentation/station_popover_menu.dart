import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../design_tokens.dart';
import '../../route_draft/domain/route_draft.dart';

part 'station_popover_layout.dart';
part 'station_popover_painters.dart';

/// 역 팝오버 1.0배 전체형 기준 크기.
const Size kStationPopoverDesignSize = Size(232, 150);

/// 말풍선 아래 꼬리 끝(기준 좌표). 누른 역 노드의 앵커점에 닿게 배치한다.
const Offset kStationPopoverTailTip = Offset(116, 150);

const double _arrowWidth = 16.0;
const double _arrowHeight = 8.0;
const double _arrowBaseRadius = 3.0;
const double _arrowTipRadius = 2.0;
const double _bubbleBorderWidth = 1.2;
const double _highContrastBorderWidth = 1.5;

const double _stackedMaxTextScale = 1.45;
const double _compactStackedMaxTextScale = 1.2;
const double _compactHorizontalMaxTextScale = 1.2;
const double _stackedMaxExpandedWidth = 304.0;
const double _compactStackedMaxWidth = 252.0;
const double _compactHorizontalMaxWidth = 300.0;
const double _compactStripHorizontalPadding = 4.0;
const double _compactStripItemSpacing = 3.0;
const int _compactRoleFlex = 9;
const int _compactRealtimeFlex = 10;
const int _compactTimetableFlex = 14;
const int _compactDetailFlex = 8;

class _RoleTileSpec {
  const _RoleTileSpec({
    required this.slot,
    required this.iconName,
    required this.idleLabel,
    required this.clearLabel,
    required this.idleVerb,
    required this.clearVerb,
    required this.idleIconInk,
    required this.selectedFill,
    required this.selectedInk,
    required this.selectedEdge,
  });

  final RouteDraftSlot slot;
  final String iconName;
  final String idleLabel;
  final String clearLabel;
  final String idleVerb;
  final String clearVerb;
  final Color idleIconInk;
  final Color selectedFill;
  final Color selectedInk;
  final Color selectedEdge;
}

List<_RoleTileSpec> _roleSpecs(BuildContext context, EasySubwayPalette colors) {
  final l10n = context.l10n;
  final origin = l10n.networkMapRouteSlotOrigin;
  final waypoint = l10n.networkMapRouteSlotWaypoint;
  final destination = l10n.networkMapRouteSlotDestination;
  return [
    _RoleTileSpec(
      slot: RouteDraftSlot.origin,
      iconName: 'map-pin',
      idleLabel: origin,
      clearLabel: l10n.networkMapRoleClearLabel(origin),
      idleVerb: l10n.networkMapRoleSetOriginVerb,
      clearVerb: l10n.networkMapRoleClearOriginVerb,
      idleIconInk: EasySubwayFanMenuColors.pinEdgeDeparture,
      selectedFill: EasySubwayFanMenuColors.departure,
      selectedInk: EasySubwayAccessibleColors.interactionOnPrimary,
      selectedEdge: EasySubwayFanMenuColors.pinEdgeDeparture,
    ),
    _RoleTileSpec(
      slot: RouteDraftSlot.waypoint,
      iconName: 'route',
      idleLabel: waypoint,
      clearLabel: l10n.networkMapRoleClearLabel(waypoint),
      idleVerb: l10n.networkMapRoleSetWaypointVerb,
      clearVerb: l10n.networkMapRoleClearWaypointVerb,
      idleIconInk: colors.warn,
      selectedFill: EasySubwayFanMenuColors.waypoint,
      selectedInk: EasySubwayFanMenuColors.ink,
      selectedEdge: EasySubwayFanMenuColors.pinEdgeWaypoint,
    ),
    _RoleTileSpec(
      slot: RouteDraftSlot.destination,
      iconName: 'flag',
      idleLabel: destination,
      clearLabel: l10n.networkMapRoleClearLabel(destination),
      idleVerb: l10n.networkMapRoleSetDestinationVerb,
      clearVerb: l10n.networkMapRoleClearDestinationVerb,
      idleIconInk: EasySubwayFanMenuColors.pinEdgeArrival,
      selectedFill: EasySubwayFanMenuColors.arrival,
      selectedInk: EasySubwayAccessibleColors.interactionOnPrimary,
      selectedEdge: EasySubwayFanMenuColors.pinEdgeArrival,
    ),
  ];
}

/// 노선도에서 역을 누르면 그 역 바로 위에 뜨는 앵커드 액션 팝오버.
class StationPopoverMenu extends StatelessWidget {
  const StationPopoverMenu({
    required this.width,
    required this.selectedSlots,
    required this.disabledSlots,
    required this.onAction,
    required this.onClose,
    this.onRealtime,
    this.onTimetable,
    this.onDetail,
    this.stationName,
    this.maxHeight,
    this.arrowCenterX,
    super.key,
  });

  final double width;
  final Set<RouteDraftSlot> selectedSlots;
  final Set<RouteDraftSlot> disabledSlots;
  final ValueChanged<RouteDraftSlot> onAction;
  final VoidCallback onClose;
  final VoidCallback? onRealtime;
  final VoidCallback? onTimetable;
  final VoidCallback? onDetail;
  final String? stationName;
  final double? maxHeight;
  final double? arrowCenterX;

  static const _headerStyle = TextStyle(
    fontSize: EasySubwayTypography.label,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.2,
  );

  static const _slotLabelStyle = TextStyle(
    fontSize: EasySubwayTypography.caption,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.15,
  );

  static const _actionLabelStyle = TextStyle(
    fontSize: EasySubwayTypography.label,
    fontWeight: EasySubwayFontWeight.emphasis,
    height: 1.15,
  );

  @override
  Widget build(BuildContext context) {
    final name = stationName?.trim() ?? '';
    final hasStationName = name.isNotEmpty;
    final realtime = onRealtime;
    final timetable = onTimetable;
    final detail = onDetail;
    final hasStationActions =
        realtime != null || timetable != null || detail != null;
    final highContrast = MediaQuery.highContrastOf(context);
    final rawTextScale = MediaQuery.textScalerOf(context).scale(1.0);
    final baseTextStyle = DefaultTextStyle.of(context).style;
    final metrics = stationPopoverLayoutMetrics(
      maxWidth: width,
      maxHeight: maxHeight,
      textScale: rawTextScale,
      hasStationName: hasStationName,
      hasRealtime: realtime != null,
      hasTimetable: timetable != null,
      hasDetail: detail != null,
      baseTextStyle: baseTextStyle,
    );
    final mode = metrics.mode;
    final showVisualHeader =
        hasStationName &&
        mode != StationPopoverLayoutMode.compactStacked &&
        mode != StationPopoverLayoutMode.ultraCompact;
    final isCompactStacked = mode == StationPopoverLayoutMode.compactStacked;
    final colors = EasySubwayPalette.of(context);
    final roleSpecs = _roleSpecs(context, colors);

    final borderColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).interactionSecondaryBorder;
    final borderWidth = highContrast
        ? _highContrastBorderWidth
        : _bubbleBorderWidth;
    final dividerColor = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).borderSubtle;
    final primaryInk = highContrast
        ? EasySubwayPalette.of(context).highContrastText
        : EasySubwayPalette.of(context).contentPrimary;

    final Widget cardContent;
    if (mode == StationPopoverLayoutMode.stacked || isCompactStacked) {
      final roleIconSize = isCompactStacked
          ? 16.0
          : 16.0 * (1.0 + (metrics.effectiveTextScale - 1.0) * 0.35);
      cardContent = Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (showVisualHeader) ...[
            _buildHeader(name, primaryInk, verticalPadding: 7),
            Divider(height: 1, thickness: 1, color: dividerColor),
          ],
          Padding(
            padding: EdgeInsets.all(isCompactStacked ? 4 : 6),
            child: Row(
              children: [
                for (var i = 0; i < roleSpecs.length; i++) ...[
                  if (i > 0) const SizedBox(width: 4),
                  Expanded(
                    child: _buildRoleTile(
                      roleSpecs[i],
                      colors: colors,
                      highContrast: highContrast,
                      iconSize: roleIconSize,
                      compactMode: isCompactStacked,
                      allowTwoLines: false,
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (hasStationActions) ...[
            Divider(height: 1, thickness: 1, color: dividerColor),
            _buildStationActionRow(
              context,
              colors: colors,
              realtime: realtime,
              timetable: timetable,
              detail: detail,
              dividerColor: dividerColor,
              primaryInk: primaryInk,
              highContrast: highContrast,
            ),
          ],
        ],
      );
    } else {
      cardContent = Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (showVisualHeader) ...[
            _buildHeader(name, primaryInk, verticalPadding: 4),
            Divider(height: 1, thickness: 1, color: dividerColor),
          ],
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 4),
            child: _buildCompactHorizontalStrip(
              context,
              colors: colors,
              highContrast: highContrast,
              primaryInk: primaryInk,
              realtime: realtime,
              timetable: timetable,
              detail: detail,
            ),
          ),
        ],
      );
    }

    return Semantics(
      container: true,
      liveRegion: true,
      label: hasStationName
          ? context.l10n.networkMapStationMenuSemantics(name)
          : null,
      onDismiss: onClose,
      child: SizedBox(
        width: width,
        child: MediaQuery(
          data: MediaQuery.of(
            context,
          ).copyWith(textScaler: TextScaler.linear(metrics.effectiveTextScale)),
          child: Material(
            type: MaterialType.transparency,
            elevation: 0,
            child: Stack(
              clipBehavior: Clip.none,
              children: [
                Positioned.fill(
                  child: GestureDetector(
                    excludeFromSemantics: true,
                    behavior: HitTestBehavior.opaque,
                    onTap: onClose,
                    child: const SizedBox.expand(),
                  ),
                ),
                ClipPath(
                  clipper: _StationPopoverBubbleClipper(
                    arrowCenterX: arrowCenterX,
                  ),
                  child: GestureDetector(
                    excludeFromSemantics: true,
                    behavior: HitTestBehavior.opaque,
                    onTap: () {},
                    child: CustomPaint(
                      painter: _StationPopoverBubbleFillPainter(
                        fillColor: EasySubwayPalette.of(context).surfaceDefault,
                        arrowCenterX: arrowCenterX,
                      ),
                      foregroundPainter: _StationPopoverBubbleBorderPainter(
                        borderColor: borderColor,
                        borderWidth: borderWidth,
                        arrowCenterX: arrowCenterX,
                      ),
                      child: Padding(
                        padding: const EdgeInsets.only(bottom: _arrowHeight),
                        child: ClipRRect(
                          borderRadius: const BorderRadius.all(
                            Radius.circular(EasySubwayRadius.card),
                          ),
                          child: cardContent,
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
    );
  }

  Widget _buildHeader(
    String name,
    Color primaryInk, {
    required double verticalPadding,
  }) {
    return ExcludeSemantics(
      child: Padding(
        padding: EdgeInsets.symmetric(
          horizontal: 12,
          vertical: verticalPadding,
        ),
        child: Text(
          name,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          textAlign: TextAlign.center,
          style: _headerStyle.copyWith(color: primaryInk),
        ),
      ),
    );
  }

  Widget _buildCompactHorizontalStrip(
    BuildContext context, {
    required EasySubwayPalette colors,
    required bool highContrast,
    required Color primaryInk,
    required VoidCallback? realtime,
    required VoidCallback? timetable,
    required VoidCallback? detail,
  }) {
    final l10n = context.l10n;
    final items = <({int flex, Widget child})>[
      for (final spec in _roleSpecs(context, colors))
        (
          flex: _compactRoleFlex,
          child: _buildRoleTile(
            spec,
            colors: colors,
            highContrast: highContrast,
            iconSize: 15.0,
            compactMode: true,
            allowTwoLines: true,
          ),
        ),
      if (realtime != null)
        (
          flex: _compactRealtimeFlex,
          child: _buildCompactActionTile(
            colors: colors,
            iconName: 'clock',
            label: l10n.networkMapPopoverRealtime,
            onTap: realtime,
            highContrast: highContrast,
            primaryInk: primaryInk,
          ),
        ),
      if (timetable != null)
        (
          flex: _compactTimetableFlex,
          child: _buildCompactActionTile(
            colors: colors,
            iconName: 'calendar',
            label: l10n.networkMapPopoverTimetable,
            onTap: timetable,
            highContrast: highContrast,
            primaryInk: primaryInk,
          ),
        ),
      if (detail != null)
        (
          flex: _compactDetailFlex,
          child: _buildCompactActionTile(
            colors: colors,
            iconName: 'info-circle',
            label: l10n.networkMapPopoverDetail,
            semanticsLabel: l10n.networkMapPopoverDetailSemantics,
            onTap: detail,
            highContrast: highContrast,
            primaryInk: primaryInk,
          ),
        ),
    ];
    final spacingWidth =
        math.max(0, items.length - 1) * _compactStripItemSpacing;
    final availableItemWidth = math.max(
      0.0,
      width - _compactStripHorizontalPadding * 2 - spacingWidth,
    );
    final minItemWidth = EasySubwayTouchTarget.iconOnly;
    final itemWidths = List<double>.filled(items.length, minItemWidth);
    if (availableItemWidth >= items.length * minItemWidth) {
      final locked = List<bool>.filled(items.length, false);
      var remainingWidth = availableItemWidth;
      var remainingFlex = items.fold<int>(0, (sum, item) => sum + item.flex);
      while (true) {
        var newlyLocked = false;
        for (var i = 0; i < items.length; i++) {
          if (locked[i]) {
            continue;
          }
          final proportionalWidth =
              remainingWidth * items[i].flex / remainingFlex;
          if (proportionalWidth < minItemWidth - 0.001) {
            locked[i] = true;
            remainingWidth -= minItemWidth;
            remainingFlex -= items[i].flex;
            newlyLocked = true;
          }
        }
        if (!newlyLocked) {
          break;
        }
      }
      for (var i = 0; i < items.length; i++) {
        if (!locked[i]) {
          itemWidths[i] = remainingWidth * items[i].flex / remainingFlex;
        }
      }
    }

    final row = IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (var i = 0; i < items.length; i++) ...[
            if (i > 0) const SizedBox(width: _compactStripItemSpacing),
            SizedBox(width: itemWidths[i], child: items[i].child),
          ],
        ],
      ),
    );
    if (availableItemWidth + 0.001 < items.length * minItemWidth) {
      return SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: row,
      );
    }
    return row;
  }

  Widget _buildRoleTile(
    _RoleTileSpec spec, {
    required EasySubwayPalette colors,
    required bool highContrast,
    required double iconSize,
    required bool compactMode,
    required bool allowTwoLines,
  }) {
    final selected = selectedSlots.contains(spec.slot);
    final disabled = disabledSlots.contains(spec.slot);
    final label = selected ? spec.clearLabel : spec.idleLabel;
    final spoken = selected ? spec.clearVerb : spec.idleVerb;
    final palette = _RoleTilePalette.resolve(
      spec,
      selected: selected,
      disabled: disabled,
      highContrast: highContrast,
      colors: colors,
    );

    final tileVisual = Material(
      color: palette.fillColor,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: const BorderRadius.all(
          Radius.circular(EasySubwayRadius.control),
        ),
        side: BorderSide(
          color: palette.borderColor,
          width: palette.borderWidth,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        splashFactory: NoSplash.splashFactory,
        splashColor: Colors.transparent,
        highlightColor: Colors.transparent,
        hoverColor: Colors.transparent,
        onTap: disabled ? null : () => onAction(spec.slot),
        child: ConstrainedBox(
          constraints: const BoxConstraints(
            minHeight: EasySubwayTouchTarget.iconOnly,
          ),
          child: Padding(
            padding: EdgeInsets.symmetric(
              horizontal: 2,
              vertical: compactMode ? 4 : 6,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                AppSvgIcon.tabler(
                  spec.iconName,
                  size: iconSize,
                  color: palette.iconColor,
                ),
                SizedBox(height: compactMode ? 2 : 3),
                _fittedLabel(
                  label,
                  style: _slotLabelStyle.copyWith(color: palette.textColor),
                  maxLines: allowTwoLines ? 2 : 1,
                ),
              ],
            ),
          ),
        ),
      ),
    );

    return Semantics(
      button: true,
      enabled: !disabled,
      label: spoken,
      onTap: disabled ? null : () => onAction(spec.slot),
      excludeSemantics: true,
      child: disabled
          ? Opacity(
              opacity: EasySubwayFanMenuColors.disabledOpacity,
              child: tileVisual,
            )
          : tileVisual,
    );
  }

  Widget _buildCompactActionTile({
    required EasySubwayPalette colors,
    required String iconName,
    required String label,
    String? semanticsLabel,
    required VoidCallback onTap,
    required bool highContrast,
    required Color primaryInk,
  }) {
    final borderColor = highContrast
        ? colors.highContrastText
        : colors.borderSubtle;
    final iconColor = highContrast
        ? colors.highContrastText
        : colors.interactionOnBrand;

    return Semantics(
      button: true,
      enabled: true,
      label: semanticsLabel ?? label,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        color: colors.surfaceDefault,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.control),
          ),
          side: BorderSide(
            color: borderColor,
            width: highContrast ? _highContrastBorderWidth : 1.0,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          splashFactory: NoSplash.splashFactory,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          hoverColor: Colors.transparent,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2, vertical: 4),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  AppSvgIcon.tabler(iconName, size: 15, color: iconColor),
                  const SizedBox(height: 2),
                  Text(
                    label,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    textAlign: TextAlign.center,
                    style: _slotLabelStyle.copyWith(color: primaryInk),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildStationActionRow(
    BuildContext context, {
    required EasySubwayPalette colors,
    required VoidCallback? realtime,
    required VoidCallback? timetable,
    required VoidCallback? detail,
    required Color dividerColor,
    required Color primaryInk,
    required bool highContrast,
  }) {
    final l10n = context.l10n;
    final hasDetail = detail != null;
    final actions = <Widget>[];
    void addAction({required int flex, required Widget child}) {
      if (actions.isNotEmpty) {
        actions.add(
          VerticalDivider(
            width: 1,
            thickness: 1,
            indent: 10,
            endIndent: 10,
            color: dividerColor,
          ),
        );
      }
      actions.add(Expanded(flex: flex, child: child));
    }

    if (realtime != null) {
      addAction(
        flex: hasDetail ? 9 : 1,
        child: _buildStationAction(
          colors: colors,
          iconName: 'clock',
          label: l10n.networkMapPopoverRealtime,
          onTap: realtime,
          primaryInk: primaryInk,
          highContrast: highContrast,
        ),
      );
    }
    if (timetable != null) {
      addAction(
        flex: hasDetail ? 13 : 1,
        child: _buildStationAction(
          colors: colors,
          iconName: 'calendar',
          label: l10n.networkMapPopoverTimetable,
          onTap: timetable,
          primaryInk: primaryInk,
          highContrast: highContrast,
        ),
      );
    }
    if (detail != null) {
      addAction(
        flex: 8,
        child: _buildStationAction(
          colors: colors,
          iconName: 'info-circle',
          label: l10n.networkMapPopoverDetail,
          semanticsLabel: l10n.networkMapPopoverDetailSemantics,
          onTap: detail,
          primaryInk: primaryInk,
          highContrast: highContrast,
        ),
      );
    }

    return ColoredBox(
      color: colors.surfaceDefault,
      child: IntrinsicHeight(child: Row(children: actions)),
    );
  }

  Widget _buildStationAction({
    required EasySubwayPalette colors,
    required String iconName,
    required String label,
    String? semanticsLabel,
    required VoidCallback onTap,
    required Color primaryInk,
    required bool highContrast,
  }) {
    return Semantics(
      button: true,
      enabled: true,
      label: semanticsLabel ?? label,
      onTap: onTap,
      excludeSemantics: true,
      child: Material(
        type: MaterialType.transparency,
        elevation: 0,
        child: InkWell(
          splashFactory: NoSplash.splashFactory,
          splashColor: Colors.transparent,
          highlightColor: Colors.transparent,
          hoverColor: Colors.transparent,
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(
              minHeight: EasySubwayTouchTarget.iconOnly,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: EasySubwaySpacing.xs,
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                mainAxisSize: MainAxisSize.min,
                children: [
                  AppSvgIcon.tabler(
                    iconName,
                    size: 15,
                    color: highContrast
                        ? colors.highContrastText
                        : colors.interactionOnBrand,
                  ),
                  const SizedBox(width: 5),
                  Flexible(
                    child: _fittedLabel(
                      label,
                      style: _actionLabelStyle.copyWith(color: primaryInk),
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

  Widget _fittedLabel(
    String label, {
    required TextStyle style,
    int maxLines = 1,
  }) {
    return FittedBox(
      fit: BoxFit.scaleDown,
      child: Text(
        label,
        maxLines: maxLines,
        textAlign: TextAlign.center,
        style: style,
      ),
    );
  }
}

/// 둥근 카드 본체와 하단 필렛 삼각 꼬리를 하나의 닫힌 외곽선 [Path]로 만든다.
///
/// 하단 꼬리 꼭짓점은 `(clampedCenterX, size.height)`에 맞닿으며,
/// 밑변과 꼭짓점 접합부는 원호 필렛(`_arrowBaseRadius`, `_arrowTipRadius`)으로
/// 연속 연결한다.
@visibleForTesting
Path buildStationPopoverBubblePath(Size size, {double? arrowCenterX}) {
  final cardWidth = size.width;
  final cardHeight = math.max(0.0, size.height - _arrowHeight);
  final cornerRadius = math.min(
    EasySubwayRadius.card,
    math.min(cardWidth, cardHeight) / 2,
  );

  final halfBase = _arrowWidth / 2;
  final pointerHeight = _arrowHeight;
  final flankLength = math.sqrt(
    halfBase * halfBase + pointerHeight * pointerHeight,
  );

  // 밑변 접합부 원호 필렛 접선 거리: r_b * tan(alpha / 2) = r_b * h / (hyp + half)
  final baseFilletOffset =
      _arrowBaseRadius * pointerHeight / (flankLength + halfBase);
  final minAnchorX = cornerRadius + halfBase + baseFilletOffset;
  final maxAnchorX = cardWidth - cornerRadius - halfBase - baseFilletOffset;
  final requestedAnchorX = arrowCenterX ?? (cardWidth / 2);
  final anchorX = maxAnchorX >= minAnchorX
      ? requestedAnchorX.clamp(minAnchorX, maxAnchorX).toDouble()
      : cardWidth / 2;

  // 좌측 밑변(-halfBase, 0)에서 꼭짓점(0, pointerHeight)으로 향하는 단위 벡터
  final unitFlank = Offset(halfBase / flankLength, pointerHeight / flankLength);
  final tipApex = Offset(anchorX, cardHeight + pointerHeight);

  // 꼭짓점 원호 필렛 접선 거리: r_t * tan(alpha) = r_t * h / half
  final tipFilletOffset = _arrowTipRadius * pointerHeight / halfBase;
  final tipLeft = tipApex - unitFlank * tipFilletOffset;
  final tipRight = Offset(2 * anchorX - tipLeft.dx, tipLeft.dy);

  final baseLeft =
      Offset(anchorX - halfBase, cardHeight) + unitFlank * baseFilletOffset;
  final baseRight = Offset(2 * anchorX - baseLeft.dx, baseLeft.dy);

  final leftJoinX = math.max(
    cornerRadius,
    anchorX - halfBase - baseFilletOffset,
  );
  final rightJoinX = math.min(
    cardWidth - cornerRadius,
    anchorX + halfBase + baseFilletOffset,
  );

  final cardCorner = Radius.circular(cornerRadius);
  const baseFillet = Radius.circular(_arrowBaseRadius);
  const tipFillet = Radius.circular(_arrowTipRadius);

  return Path()
    ..moveTo(cornerRadius, 0)
    ..lineTo(cardWidth - cornerRadius, 0)
    ..arcToPoint(Offset(cardWidth, cornerRadius), radius: cardCorner)
    ..lineTo(cardWidth, cardHeight - cornerRadius)
    ..arcToPoint(
      Offset(cardWidth - cornerRadius, cardHeight),
      radius: cardCorner,
    )
    ..lineTo(rightJoinX, cardHeight)
    ..arcToPoint(baseRight, radius: baseFillet, clockwise: false)
    ..lineTo(tipRight.dx, tipRight.dy)
    ..arcToPoint(tipLeft, radius: tipFillet)
    ..lineTo(baseLeft.dx, baseLeft.dy)
    ..arcToPoint(
      Offset(leftJoinX, cardHeight),
      radius: baseFillet,
      clockwise: false,
    )
    ..lineTo(cornerRadius, cardHeight)
    ..arcToPoint(Offset(0, cardHeight - cornerRadius), radius: cardCorner)
    ..lineTo(0, cornerRadius)
    ..arcToPoint(Offset(cornerRadius, 0), radius: cardCorner)
    ..close();
}
