import 'package:flutter/material.dart';

import '../../../accessible_design.dart';
import '../../../core/l10n/l10n.dart';
import '../../../core/ui/app_svg_icon.dart';
import '../../../core/ui/line_mark.dart';
import '../../../design_tokens.dart';
import '../../route_draft/domain/route_draft.dart';
import '../../stations/domain/station_line.dart';
import '../domain/network_map_models.dart';
import '../domain/route_map_line_choices.dart';

typedef StationLineBadgesBuilder =
    Widget Function(
      List<StationSearchLine> lines,
      double size,
      double runSpacing,
    );

/// 노선도 캔버스의 비시각 접근성 대안: 노선별 역 목록(순서·환승 요약).
///
/// 스크린리더(TalkBack/VoiceOver)와 스위치 제어 사용자가 수백 개의 지도 노드를
/// 스와이프하지 않고 노선 단위로 역을 탐색해 선택할 수 있다.
Future<void> showNetworkMapAccessibleStationListSheet(
  BuildContext context, {
  required NetworkMapData data,
  String? initialLineId,
  required ValueChanged<NetworkMapStation> onSelectStation,
  required StationLineBadgesBuilder lineBadgesBuilder,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    backgroundColor: EasySubwayPalette.of(context).surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(
        top: Radius.circular(EasySubwayRadius.sheet),
      ),
    ),
    builder: (sheetContext) => _NetworkMapAccessibleStationListSheet(
      data: data,
      initialLineId: initialLineId,
      lineBadgesBuilder: lineBadgesBuilder,
      onSelectStation: (station) {
        Navigator.of(sheetContext).pop();
        onSelectStation(station);
      },
    ),
  );
}

class _NetworkMapAccessibleStationListSheet extends StatefulWidget {
  const _NetworkMapAccessibleStationListSheet({
    required this.data,
    required this.initialLineId,
    required this.onSelectStation,
    required this.lineBadgesBuilder,
  });

  final NetworkMapData data;
  final String? initialLineId;
  final ValueChanged<NetworkMapStation> onSelectStation;
  final StationLineBadgesBuilder lineBadgesBuilder;

  @override
  State<_NetworkMapAccessibleStationListSheet> createState() =>
      _NetworkMapAccessibleStationListSheetState();
}

class _NetworkMapAccessibleStationListSheetState
    extends State<_NetworkMapAccessibleStationListSheet> {
  late final List<RouteMapLineChoice> _lineChoices;
  late final Map<String, NetworkMapLine> _lineById;
  late final Map<String, List<String>> _lineIdsByStationId;
  String? _selectedLineId;

  @override
  void initState() {
    super.initState();
    _lineChoices = routeMapLineChoices(widget.data.lines);
    _lineById = {for (final line in widget.data.lines) line.id: line};
    _lineIdsByStationId = _buildStationLineIndex(widget.data);
    final initial = widget.initialLineId;
    if (initial != null &&
        _lineChoices.any((choice) => choice.lineId == initial)) {
      _selectedLineId = initial;
    } else {
      _selectedLineId = _lineChoices.firstOrNull?.lineId;
    }
  }

  static Map<String, List<String>> _buildStationLineIndex(NetworkMapData data) {
    final map = <String, Set<String>>{};
    for (final station in data.stations) {
      if (station.lineId.isNotEmpty) {
        (map[station.id] ??= <String>{}).add(station.lineId);
      }
    }
    for (final membership in data.stationLineMemberships) {
      if (membership.lineId.isNotEmpty) {
        (map[membership.stationId] ??= <String>{}).add(membership.lineId);
      }
    }
    return {for (final entry in map.entries) entry.key: entry.value.toList()};
  }

  List<NetworkMapStation> _orderedStationsForLine(String? lineId) {
    if (lineId == null) {
      return const [];
    }
    final byId = <String, NetworkMapStation>{};
    for (final station in widget.data.stations) {
      if (station.lineId == lineId) {
        byId.putIfAbsent(station.id, () => station);
      }
    }
    final stations = byId.values.toList();
    stations.sort((a, b) {
      final bySeq = a.sequence.compareTo(b.sequence);
      return bySeq != 0 ? bySeq : a.nameKo.compareTo(b.nameKo);
    });
    return stations;
  }

  List<StationSearchLine> _stationLines(NetworkMapStation station) {
    final stationLineIds = _lineIdsByStationId[station.id];
    if (stationLineIds == null || stationLineIds.isEmpty) {
      return const [];
    }
    final ids = stationLineIds.toSet();
    return [
      for (final choice in _lineChoices)
        if (ids.contains(choice.lineId))
          if (_lineById[choice.lineId] case final line?)
            StationSearchLine(
              id: line.id,
              name: line.name,
              nameEn: line.nameEn,
              nameJa: line.nameJa,
              nameZhHans: line.nameZhHans,
              color: line.color,
              stationCode: '',
            ),
    ];
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final highContrast = MediaQuery.highContrastOf(context);
    final selectedChipBg = highContrast
        ? colors.primary
        : colors.surfaceBrandChrome;
    final selectedChipFg = highContrast
        ? colors.onPrimary
        : colors.interactionOnBrand;
    final selectedLineId = _selectedLineId;
    final stations = _orderedStationsForLine(selectedLineId);
    final selectedLine = selectedLineId == null
        ? null
        : _lineById[selectedLineId];
    final selectedLineColor = selectedLine == null
        ? colors.primary
        : stationLineColor(selectedLine.color);
    return SafeArea(
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.sizeOf(context).height * 0.82,
        ),
        child: Column(
          key: const Key('networkMapAccessibleStationListSheet'),
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(
                EasySubwaySpacing.lg,
                EasySubwaySpacing.sm,
                EasySubwaySpacing.xs,
                EasySubwaySpacing.sm,
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Semantics(
                      header: true,
                      child: Text(
                        l10n.networkMapStationListTitle,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.title,
                          fontWeight: EasySubwayFontWeight.emphasis,
                          color: colors.ink,
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    key: const Key('networkMapStationListCloseButton'),
                    tooltip: l10n.commonClose,
                    style: IconButton.styleFrom(
                      minimumSize: const Size.square(
                        EasySubwayTouchTarget.iconOnly,
                      ),
                    ),
                    onPressed: () => Navigator.of(context).pop(),
                    icon: AppSvgIcon.tabler(
                      'x',
                      size: 20,
                      color: colors.secondaryText,
                    ),
                  ),
                ],
              ),
            ),
            Divider(height: 1, thickness: 1, color: colors.line),
            if (_lineChoices.isNotEmpty)
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(
                  horizontal: EasySubwaySpacing.lg,
                  vertical: EasySubwaySpacing.sm,
                ),
                child: Row(
                  children: [
                    for (final (index, choice) in _lineChoices.indexed) ...[
                      if (index > 0)
                        const SizedBox(width: EasySubwaySpacing.sm),
                      ChoiceChip(
                        key: Key('stationListLineChip-${choice.lineId}'),
                        showCheckmark: false,
                        selected: choice.lineId == selectedLineId,
                        onSelected: (_) {
                          setState(() => _selectedLineId = choice.lineId);
                        },
                        backgroundColor: colors.surface,
                        selectedColor: selectedChipBg,
                        materialTapTargetSize: MaterialTapTargetSize.padded,
                        shape: RoundedRectangleBorder(
                          borderRadius: const BorderRadius.all(
                            Radius.circular(EasySubwayRadius.control),
                          ),
                          side: BorderSide(
                            color: choice.lineId == selectedLineId
                                ? colors.primary
                                : colors.line,
                            width: choice.lineId == selectedLineId
                                ? (highContrast ? 2 : 1.5)
                                : 1,
                          ),
                        ),
                        label: Text(
                          choice.displayNameOf(l10n),
                          style: TextStyle(
                            fontSize: EasySubwayTypography.bodySmall,
                            fontWeight: choice.lineId == selectedLineId
                                ? EasySubwayFontWeight.emphasis
                                : EasySubwayFontWeight.regular,
                            color: choice.lineId == selectedLineId
                                ? selectedChipFg
                                : colors.ink,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            Divider(height: 1, thickness: 1, color: colors.line),
            Flexible(
              child: stations.isEmpty
                  ? Padding(
                      padding: const EdgeInsets.all(EasySubwaySpacing.xl),
                      child: Text(
                        l10n.networkMapStationListEmpty,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: EasySubwayTypography.body,
                          color: colors.secondaryText,
                        ),
                      ),
                    )
                  : ListView.separated(
                      key: const Key('networkMapAccessibleStationListView'),
                      shrinkWrap: true,
                      padding: const EdgeInsets.symmetric(
                        vertical: EasySubwaySpacing.xs,
                      ),
                      itemCount: stations.length,
                      separatorBuilder: (_, _) =>
                          Divider(height: 1, thickness: 1, color: colors.line),
                      itemBuilder: (context, index) {
                        final station = stations[index];
                        final name = station.localizedNameOf(l10n);
                        final stationLines = _stationLines(station);
                        final transferLines = stationLines.length > 1
                            ? stationLines
                            : const <StationSearchLine>[];
                        final semanticLabel = [
                          name,
                          for (final line in transferLines)
                            line.displayNameOf(l10n),
                        ].join(', ');
                        return InkWell(
                          key: Key('stationListRow-${station.id}'),
                          onTap: () => widget.onSelectStation(station),
                          child: Semantics(
                            button: true,
                            label: semanticLabel,
                            child: ExcludeSemantics(
                              child: ConstrainedBox(
                                constraints: const BoxConstraints(
                                  minHeight: EasySubwayTouchTarget.iconOnly,
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: EasySubwaySpacing.lg,
                                    vertical: EasySubwaySpacing.md,
                                  ),
                                  child: Row(
                                    children: [
                                      LineMark(
                                        label: station.stationCode.isNotEmpty
                                            ? station.stationCode
                                            : '${index + 1}',
                                        color: lineInkOnWhite(
                                          selectedLineColor,
                                        ),
                                        size: 24,
                                      ),
                                      const SizedBox(
                                        width: EasySubwaySpacing.md,
                                      ),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              name,
                                              style: TextStyle(
                                                fontSize: EasySubwayTypography
                                                    .section,
                                                fontWeight: EasySubwayFontWeight
                                                    .emphasis,
                                                color: colors.ink,
                                              ),
                                            ),
                                            if (transferLines.isNotEmpty) ...[
                                              const SizedBox(height: 4),
                                              widget.lineBadgesBuilder(
                                                transferLines,
                                                lineMarkDefaultSize,
                                                4,
                                              ),
                                            ],
                                          ],
                                        ),
                                      ),
                                      AppSvgIcon.tabler(
                                        'chevron-right',
                                        size: 18,
                                        color: colors.disclosure,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 큰 글씨(`textScale >= 1.75`)에서 좁은 말풍선 대신 표시하는 풀폭 접근성 액션 시트.
///
/// 글자 배율을 클램프하지 않고 OS `textScaler`를 그대로 적용하며, 모든 액션 버튼이
/// 48dp 이상 터치 영역을 확보한다.
class StationAccessibleActionSheet extends StatelessWidget {
  const StationAccessibleActionSheet({
    required this.stationName,
    required this.selectedSlots,
    required this.disabledSlots,
    required this.onAction,
    required this.onClose,
    required this.maxHeight,
    this.onRealtime,
    this.onTimetable,
    this.onDetail,
    super.key,
  });

  final String stationName;
  final Set<RouteDraftSlot> selectedSlots;
  final Set<RouteDraftSlot> disabledSlots;
  final ValueChanged<RouteDraftSlot> onAction;
  final VoidCallback onClose;
  final double maxHeight;
  final VoidCallback? onRealtime;
  final VoidCallback? onTimetable;
  final VoidCallback? onDetail;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = EasySubwayPalette.of(context);
    final roleItems = <(RouteDraftSlot, String, String, String)>[
      (
        RouteDraftSlot.origin,
        'map-pin',
        selectedSlots.contains(RouteDraftSlot.origin)
            ? l10n.networkMapRoleClearLabel(l10n.networkMapRouteSlotOrigin)
            : l10n.networkMapRouteSlotOrigin,
        selectedSlots.contains(RouteDraftSlot.origin)
            ? l10n.networkMapRoleClearOriginVerb
            : l10n.networkMapRoleSetOriginVerb,
      ),
      (
        RouteDraftSlot.waypoint,
        'route',
        selectedSlots.contains(RouteDraftSlot.waypoint)
            ? l10n.networkMapRoleClearLabel(l10n.networkMapRouteSlotWaypoint)
            : l10n.networkMapRouteSlotWaypoint,
        selectedSlots.contains(RouteDraftSlot.waypoint)
            ? l10n.networkMapRoleClearWaypointVerb
            : l10n.networkMapRoleSetWaypointVerb,
      ),
      (
        RouteDraftSlot.destination,
        'flag',
        selectedSlots.contains(RouteDraftSlot.destination)
            ? l10n.networkMapRoleClearLabel(l10n.networkMapRouteSlotDestination)
            : l10n.networkMapRouteSlotDestination,
        selectedSlots.contains(RouteDraftSlot.destination)
            ? l10n.networkMapRoleClearDestinationVerb
            : l10n.networkMapRoleSetDestinationVerb,
      ),
    ];
    final stationActions = <(String, String, String, VoidCallback)>[
      if (onRealtime case final callback?)
        (
          'clock',
          l10n.networkMapPopoverRealtime,
          l10n.networkMapPopoverRealtime,
          callback,
        ),
      if (onTimetable case final callback?)
        (
          'calendar',
          l10n.networkMapPopoverTimetable,
          l10n.networkMapPopoverTimetable,
          callback,
        ),
      if (onDetail case final callback?)
        (
          'info-circle',
          l10n.networkMapPopoverDetail,
          l10n.networkMapPopoverDetailSemantics,
          callback,
        ),
    ];
    return Semantics(
      container: true,
      liveRegion: true,
      label: l10n.networkMapStationMenuSemantics(stationName),
      onDismiss: onClose,
      child: Material(
        key: const Key('stationAccessibleActionSheet'),
        color: colors.surface,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(EasySubwayRadius.sheet),
          ),
          side: BorderSide(color: colors.line, width: 1.5),
        ),
        clipBehavior: Clip.antiAlias,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: maxHeight),
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(EasySubwaySpacing.md),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Semantics(
                        header: true,
                        child: Text(
                          stationName,
                          style: TextStyle(
                            fontSize: EasySubwayTypography.section,
                            fontWeight: EasySubwayFontWeight.emphasis,
                            color: colors.ink,
                          ),
                        ),
                      ),
                    ),
                    IconButton(
                      key: const Key('stationAccessibleActionSheetClose'),
                      tooltip: l10n.commonClose,
                      style: IconButton.styleFrom(
                        minimumSize: const Size.square(
                          EasySubwayTouchTarget.iconOnly,
                        ),
                      ),
                      onPressed: onClose,
                      icon: AppSvgIcon.tabler(
                        'x',
                        size: 20,
                        color: colors.secondaryText,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: EasySubwaySpacing.sm),
                Wrap(
                  spacing: EasySubwaySpacing.sm,
                  runSpacing: EasySubwaySpacing.sm,
                  children: [
                    for (final (slot, icon, label, spoken) in roleItems)
                      Builder(
                        builder: (context) {
                          final highContrast = MediaQuery.highContrastOf(
                            context,
                          );
                          final isSelected = selectedSlots.contains(slot);
                          final isDisabled = disabledSlots.contains(slot);
                          final selectedBg = highContrast
                              ? colors.primary
                              : colors.surfaceBrandChrome;
                          final selectedFg = highContrast
                              ? colors.onPrimary
                              : colors.interactionOnBrand;
                          final iconColor = isDisabled
                              ? colors.inkMuted.withValues(alpha: 0.45)
                              : isSelected
                              ? selectedFg
                              : colors.secondaryText;
                          return OutlinedButton.icon(
                            key: Key('stationAccessibleAction-${slot.name}'),
                            style: OutlinedButton.styleFrom(
                              minimumSize: const Size(
                                EasySubwayTouchTarget.iconOnly,
                                EasySubwayTouchTarget.iconOnly,
                              ),
                              backgroundColor: isSelected
                                  ? selectedBg
                                  : colors.surface,
                              foregroundColor: isSelected
                                  ? selectedFg
                                  : colors.ink,
                              side: BorderSide(
                                color: isDisabled
                                    ? colors.line
                                    : isSelected
                                    ? colors.primary
                                    : colors.line,
                                width: isSelected && highContrast ? 2 : 1,
                              ),
                            ),
                            onPressed: isDisabled ? null : () => onAction(slot),
                            icon: ExcludeSemantics(
                              child: AppSvgIcon.tabler(
                                icon,
                                size: 18,
                                color: iconColor,
                              ),
                            ),
                            label: Semantics(
                              label: spoken,
                              child: ExcludeSemantics(child: Text(label)),
                            ),
                          );
                        },
                      ),
                  ],
                ),
                if (stationActions.isNotEmpty) ...[
                  const SizedBox(height: EasySubwaySpacing.sm),
                  Divider(height: 1, thickness: 1, color: colors.line),
                  const SizedBox(height: EasySubwaySpacing.sm),
                  Wrap(
                    spacing: EasySubwaySpacing.sm,
                    runSpacing: EasySubwaySpacing.sm,
                    children: [
                      for (final (icon, label, spoken, callback)
                          in stationActions)
                        FilledButton.tonalIcon(
                          style: FilledButton.styleFrom(
                            minimumSize: const Size(
                              EasySubwayTouchTarget.iconOnly,
                              EasySubwayTouchTarget.iconOnly,
                            ),
                            backgroundColor: colors.surfaceSubtle,
                            foregroundColor: colors.ink,
                          ),
                          onPressed: callback,
                          icon: ExcludeSemantics(
                            child: AppSvgIcon.tabler(
                              icon,
                              size: 18,
                              color: colors.primary,
                            ),
                          ),
                          label: Semantics(
                            label: spoken,
                            child: ExcludeSemantics(child: Text(label)),
                          ),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
