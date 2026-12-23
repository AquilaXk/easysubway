part of 'network_map_chrome_controls.dart';

enum _RouteDraftFieldKind { origin, waypoint, destination }

class _NetworkMapRouteDraftField extends StatelessWidget {
  const _NetworkMapRouteDraftField({
    required this.kind,
    required this.slot,
    required this.station,
    required this.onClear,
    required this.reorderTargets,
    required this.onReorder,
    required this.roleColorForSlot,
    this.onPick,
    this.showClearWhenEmpty = false,
  });

  final _RouteDraftFieldKind kind;
  final RouteDraftSlot slot;
  final RouteDraftStation? station;
  final VoidCallback onClear;
  final List<RouteDraftSlot> reorderTargets;
  final void Function(RouteDraftSlot from, RouteDraftSlot to) onReorder;
  final Color Function(RouteDraftSlot slot) roleColorForSlot;
  final VoidCallback? onPick;
  final bool showClearWhenEmpty;

  String _roleLabel(BuildContext context) => _routeSlotLabel(context, slot);
  String _valuePlaceholder(BuildContext context) =>
      _routeSlotShortLabel(context, slot);
  String _searchLabel(BuildContext context) =>
      context.l10n.searchForSlot(_roleLabel(context));

  String get _rowKey => switch (kind) {
    _RouteDraftFieldKind.origin => 'networkMapRouteDraftOriginRow',
    _RouteDraftFieldKind.waypoint => 'networkMapRouteDraftWaypointRow',
    _RouteDraftFieldKind.destination => 'networkMapRouteDraftDestinationRow',
  };

  String get _pickKey => switch (kind) {
    _RouteDraftFieldKind.origin => 'networkMapRouteDraftPickOrigin',
    _RouteDraftFieldKind.waypoint => 'networkMapRouteDraftPickWaypoint',
    _RouteDraftFieldKind.destination => 'networkMapRouteDraftPickDestination',
  };

  String get _clearKey => switch (kind) {
    _RouteDraftFieldKind.origin => 'networkMapRouteDraftClearOrigin',
    _RouteDraftFieldKind.waypoint => 'networkMapRouteDraftClearWaypoint',
    _RouteDraftFieldKind.destination => 'networkMapRouteDraftClearDestination',
  };

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final roleLabel = _roleLabel(context);
    final valuePlaceholder = _valuePlaceholder(context);
    final filled = station != null;
    final filledStation = station;
    final showLineBadge = filledStation != null && filledStation.hasLine;
    final valueText = filled
        ? filledStation!.displayNameOf(l10n)
        : valuePlaceholder;
    final lineNameLabel = showLineBadge
        ? filledStation.lineDisplayNameOf(l10n).trim().isEmpty
              ? null
              : filledStation.lineDisplayNameOf(l10n).trim()
        : null;
    final searchLabel = _searchLabel(context);
    final filledSemanticsCore = lineNameLabel == null
        ? '$roleLabel $valueText'
        : '$roleLabel $lineNameLabel $valueText';
    final pickSemanticsLabel = filled
        ? '$filledSemanticsCore, $searchLabel'
        : '$roleLabel, $valuePlaceholder, $searchLabel';

    // 상용 지하철 서비스의 입력 칸처럼 역할 글자와 노선 마크 없이 역할 점과 역
    // 이름만 둔다(#509). 역할과 노선은 칸의 Semantics 라벨이 읽는다.
    final roleDot = Padding(
      padding: const EdgeInsets.symmetric(horizontal: _roleDotInset),
      child: RouteRoleDot(color: roleColorForSlot(slot)),
    );

    final valueName = Text(
      valueText,
      maxLines: MediaQuery.textScalerOf(context).scale(17) > 18 ? 2 : 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        color: filled
            ? EasySubwayPalette.of(context).text
            : EasySubwayPalette.of(context).mutedText,
        fontSize: filled ? 17 : 15,
        fontWeight: filled
            ? EasySubwayFontWeight.emphasis
            : EasySubwayFontWeight.regular,
        height: 1.2,
      ),
    );
    final valueRow = Padding(
      padding: const EdgeInsets.symmetric(
        vertical: (_draftRowHeight - easySubwaySearchFieldVisualHeight) / 2 + 4,
      ),
      child: Row(children: [Expanded(child: valueName)]),
    );

    final Widget pickArea = onPick == null
        ? Semantics(
            label: filled ? filledSemanticsCore : valuePlaceholder,
            child: ExcludeSemantics(
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: _draftRowHeight),
                child: Center(child: valueRow),
              ),
            ),
          )
        : Semantics(
            button: true,
            label: pickSemanticsLabel,
            onTap: onPick,
            child: ExcludeSemantics(
              child: GestureDetector(
                key: Key(_pickKey),
                behavior: HitTestBehavior.opaque,
                onTap: onPick,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(minHeight: _draftRowHeight),
                  child: Center(child: valueRow),
                ),
              ),
            ),
          );

    // 시각 박스(40dp)는 배경만 그리고, 그 위 행의 입력·지우기 영역이 줄 높이
    // (48dp)만큼 눌려 최소 터치 영역을 채운다.
    final rowContainer = ConstrainedBox(
      constraints: const BoxConstraints(minHeight: _draftRowHeight),
      child: Stack(
        alignment: Alignment.center,
        children: [
          Positioned.fill(
            child: Padding(
              padding: const EdgeInsets.symmetric(
                vertical:
                    (_draftRowHeight - easySubwaySearchFieldVisualHeight) / 2,
              ),
              child: Container(
                decoration: BoxDecoration(
                  color: EasySubwayPalette.of(context).searchFieldSurface,
                  borderRadius: easySubwaySearchFieldRadius,
                  border: Border.all(
                    color: easySubwaySearchFieldBorderColor(
                      EasySubwayPalette.of(context),
                    ),
                    width: easySubwaySearchFieldBorderWidth,
                  ),
                ),
              ),
            ),
          ),
          Row(
            children: [
              roleDot,
              Expanded(
                child: Padding(
                  padding: EdgeInsets.only(
                    left: 0,
                    right: (filled || showClearWhenEmpty) ? 0 : 10,
                  ),
                  child: pickArea,
                ),
              ),
              if (filled || showClearWhenEmpty)
                Semantics(
                  button: true,
                  label: filled
                      ? l10n.networkMapRouteSlotClear(roleLabel)
                      : l10n.networkMapRouteSlotClose(roleLabel),
                  onTap: onClear,
                  child: ExcludeSemantics(
                    child: IconButton(
                      key: Key(_clearKey),
                      onPressed: onClear,
                      style: IconButton.styleFrom(
                        splashFactory: NoSplash.splashFactory,
                        highlightColor: Colors.transparent,
                        backgroundColor: Colors.transparent,
                        elevation: 0,
                        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      ),
                      icon: Container(
                        width: 22,
                        height: 22,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: EasySubwayPalette.of(context).disclosure,
                          shape: BoxShape.circle,
                        ),
                        child: AppSvgIcon.tabler(
                          'x',
                          size: 14,
                          color: EasySubwayPalette.of(context).surface,
                        ),
                      ),
                      constraints: const BoxConstraints(
                        minWidth: _draftRowHeight,
                        minHeight: _draftRowHeight,
                      ),
                      padding: const EdgeInsets.only(right: 4),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );

    Widget content = rowContainer;
    if (filled) {
      content = LongPressDraggable<RouteDraftSlot>(
        data: slot,
        maxSimultaneousDrags: 1,
        dragAnchorStrategy: childDragAnchorStrategy,
        feedback: Material(
          elevation: 0,
          type: MaterialType.transparency,
          child: SizedBox(
            width: 220,
            child: Container(
              constraints: const BoxConstraints(
                minHeight: easySubwaySearchFieldVisualHeight,
              ),
              decoration: BoxDecoration(
                color: EasySubwayPalette.of(context).searchFieldSurface,
                borderRadius: easySubwaySearchFieldRadius,
                border: Border.all(
                  color: easySubwaySearchFieldBorderColor(
                    EasySubwayPalette.of(context),
                  ),
                  width: easySubwaySearchFieldBorderWidth,
                ),
              ),
              alignment: Alignment.centerLeft,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  Text(
                    roleLabel,
                    style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                      color: EasySubwayPalette.of(context).mutedText,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      filledStation!.displayNameOf(l10n),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: EasySubwayPalette.of(context).text,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
        childWhenDragging: Opacity(opacity: 0.4, child: rowContainer),
        child: rowContainer,
      );
      content = Semantics(
        container: true,
        customSemanticsActions: <CustomSemanticsAction, VoidCallback>{
          for (final target in reorderTargets)
            CustomSemanticsAction(
              label: context.l10n.networkMapRouteMoveTo(
                _routeSlotLabel(context, target),
              ),
            ): () =>
                onReorder(slot, target),
        },
        child: content,
      );
    }

    return DragTarget<RouteDraftSlot>(
      key: Key(_rowKey),
      onWillAcceptWithDetails: (details) => details.data != slot,
      onAcceptWithDetails: (details) => onReorder(details.data, slot),
      builder: (context, candidateData, rejectedData) => content,
    );
  }
}
