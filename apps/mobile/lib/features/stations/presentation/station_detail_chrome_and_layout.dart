part of 'station_detail_body.dart';

StationSearchLine? _primaryStationLine(StationDetail detail) {
  if (detail.lines.isEmpty) {
    return null;
  }
  return detail.lines.first;
}

class _StationDetailContextChrome extends StatelessWidget {
  const _StationDetailContextChrome({
    required this.detail,
    required this.line,
    required this.onClose,
    required this.previousStation,
    required this.nextStation,
    required this.onSelectNeighbor,
  });

  final StationDetail detail;
  final StationSearchLine? line;
  final VoidCallback? onClose;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;

  Widget _nameWithMark(BuildContext context) {
    final name = Text(
      detail.displayNameOf(context.l10n),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: Theme.of(context).textTheme.titleLarge?.copyWith(
        color: EasySubwayPalette.of(context).text,
        fontWeight: EasySubwayFontWeight.emphasis,
        height: 1.2,
      ),
    );
    final mark = line;
    if (mark == null) {
      return name;
    }
    return NameWithMarks(
      name: name,
      marksFirst: true,
      marks: StationLineBadge(
        line: mark,
        size: 24,
        maxTextScale: lineMarkFixedChromeMaxTextScale,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final hasNeighbors = previousStation != null || nextStation != null;
    return Column(
      key: const Key('stationDetailContextChrome'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(child: _nameWithMark(context)),
            if (onClose != null)
              IconButton(
                key: const Key('stationDetailChromeCloseButton'),
                tooltip: context.l10n.commonClose,
                onPressed: onClose,
                style: IconButton.styleFrom(
                  minimumSize: const Size.square(EasySubwayTouchTarget.general),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: EdgeInsets.zero,
                ),
                icon: AppSvgIcon(
                  'assets/icons/station_close.svg',
                  size: 26,
                  color: EasySubwayPalette.of(context).contentSecondary,
                ),
              ),
          ],
        ),
        if (hasNeighbors) ...[
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _NeighborStationButton(
                  key: const Key('stationDetailPreviousStation'),
                  neighbor: previousStation,
                  alignment: Alignment.centerLeft,
                  onSelectNeighbor: onSelectNeighbor,
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text(
                  detail.displayNameOf(context.l10n),
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: EasySubwayFontWeight.emphasis,
                    color: EasySubwayPalette.of(context).text,
                    height: 1.2,
                  ),
                ),
              ),
              Expanded(
                child: _NeighborStationButton(
                  key: const Key('stationDetailNextStation'),
                  neighbor: nextStation,
                  alignment: Alignment.centerRight,
                  onSelectNeighbor: onSelectNeighbor,
                ),
              ),
            ],
          ),
        ],
      ],
    );
  }
}

class _NeighborStationButton extends StatelessWidget {
  const _NeighborStationButton({
    required this.neighbor,
    required this.alignment,
    required this.onSelectNeighbor,
    super.key,
  });

  final StationDetailNeighbor? neighbor;
  final Alignment alignment;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;

  @override
  Widget build(BuildContext context) {
    final value = neighbor;
    if (value == null) {
      return const SizedBox.shrink();
    }
    final enabled = onSelectNeighbor != null;
    return Align(
      alignment: alignment,
      child: TextButton(
        onPressed: enabled ? () => onSelectNeighbor!(value) : null,
        style: TextButton.styleFrom(
          minimumSize: const Size(48, EasySubwayTouchTarget.general),
          padding: const EdgeInsets.symmetric(horizontal: 8),
          foregroundColor: EasySubwayPalette.of(context).secondaryText,
        ),
        child: Text(
          alignment == Alignment.centerRight
              ? '${value.displayNameOf(context.l10n)} >'
              : '< ${value.displayNameOf(context.l10n)}',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          textAlign: alignment == Alignment.centerRight
              ? TextAlign.right
              : TextAlign.left,
        ),
      ),
    );
  }
}

class _StationDetailDirectionBar extends StatelessWidget {
  const _StationDetailDirectionBar({
    required this.detail,
    required this.line,
    required this.previousStation,
    required this.nextStation,
    required this.previousName,
    required this.nextName,
    required this.onSelectNeighbor,
  });

  final StationDetail detail;
  final StationSearchLine? line;
  final StationDetailNeighbor? previousStation;
  final StationDetailNeighbor? nextStation;
  final String? previousName;
  final String? nextName;
  final ValueChanged<StationDetailNeighbor>? onSelectNeighbor;

  @override
  Widget build(BuildContext context) {
    final prev = previousStation;
    final next = nextStation;
    final onSelect = onSelectNeighbor;
    final markLine = line;
    return Semantics(
      container: true,
      header: true,
      label: detail.semanticLabelOf(context.l10n),
      child: Padding(
        key: const Key('stationDetailDirectionBar'),
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: NearbyStationLineBar(
          leftName: previousName,
          rightName: nextName,
          stationName: detail.localizedNameOf(context.l10n),
          badgeText: markLine?.badgeTextOf(context.l10n) ?? '',
          badgeBuilder: markLine == null
              ? null
              : (diameter) => StationLineBadge(
                  line: markLine,
                  size: diameter,
                  maxTextScale: lineMarkFixedChromeMaxTextScale,
                ),
          line: markLine,
          lineColor:
              markLine?.badgeColor ?? EasySubwayPalette.of(context).primary,
          onLeftNameTap: prev != null && onSelect != null
              ? () => onSelect(prev)
              : null,
          onRightNameTap: next != null && onSelect != null
              ? () => onSelect(next)
              : null,
        ),
      ),
    );
  }
}

class _StationDetailAdaptiveContent extends StatelessWidget {
  const _StationDetailAdaptiveContent({
    required this.primaryChildren,
    required this.detailChildren,
  });

  final List<Widget> primaryChildren;
  final List<Widget> detailChildren;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(
          maxWidth: EasySubwayAdaptiveLayout.largeScreenMaxContentWidth,
        ),
        child: Row(
          key: const Key('stationDetailLargeScreenLayout'),
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              flex: 4,
              child: Column(
                key: const Key('stationDetailPrimaryColumn'),
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: primaryChildren,
              ),
            ),
            const SizedBox(
              width: EasySubwayAdaptiveLayout.largeScreenColumnGap,
            ),
            Expanded(
              flex: 5,
              child: Column(
                key: const Key('stationDetailDetailColumn'),
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: detailChildren,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StationDetailSectionTitle extends StatelessWidget {
  const _StationDetailSectionTitle({required this.title});

  final String title;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      header: true,
      label: title,
      excludeSemantics: true,
      child: Text(
        title,
        style: Theme.of(context).textTheme.titleLarge?.copyWith(
          fontWeight: EasySubwayFontWeight.emphasis,
          color: EasySubwayPalette.of(context).text,
          fontSize: EasySubwayTypography.title,
          letterSpacing: 0,
          height: 1.25,
        ),
      ),
    );
  }
}
