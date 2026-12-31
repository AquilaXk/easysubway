part of 'station_timetable_screen.dart';

extension _StationTimetableDepartureList on _StationTimetableScreenState {
  Widget _buildDepartureList({
    required List<StationTimetableDirection> visibleDirections,
    required DateTime effectiveNow,
    required bool isToday,
  }) {
    final palette = EasySubwayPalette.of(context);
    if (visibleDirections.length == 2) {
      final leftDirection = visibleDirections[0];
      final rightDirection = visibleDirections[1];

      final leftFiltered = _filterDepartures(leftDirection);
      final rightFiltered = _filterDepartures(rightDirection);

      final leftFirst = leftFiltered.firstOrNull;
      final leftLast = leftFiltered.lastOrNull;
      final rightFirst = rightFiltered.firstOrNull;
      final rightLast = rightFiltered.lastOrNull;

      final leftByHour = <int, List<StationTimetableDeparture>>{};
      for (final dep in leftFiltered) {
        leftByHour.putIfAbsent(_departureToHour(dep), () => []).add(dep);
      }

      final rightByHour = <int, List<StationTimetableDeparture>>{};
      for (final dep in rightFiltered) {
        rightByHour.putIfAbsent(_departureToHour(dep), () => []).add(dep);
      }

      final leftNextDeparture = _findNextDeparture(
        direction: leftDirection,
        isToday: isToday,
        effectiveNow: effectiveNow,
      );
      final rightNextDeparture = _findNextDeparture(
        direction: rightDirection,
        isToday: isToday,
        effectiveNow: effectiveNow,
      );

      final hoursWithDeps = <int>{...leftByHour.keys, ...rightByHour.keys};
      final sortedHours = _sortSubwayHours(hoursWithDeps);

      if (sortedHours.isEmpty) {
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 48),
          child: Center(
            child: Text(
              context.l10n.stationTimetableNoTrains,
              style: TextStyle(
                color: palette.secondaryText,
                fontSize: EasySubwayTypography.bodySmall,
              ),
            ),
          ),
        );
      }

      return Column(
        children: [
          for (int idx = 0; idx < sortedHours.length; idx++) ...[
            if (idx > 0) Divider(height: 1, thickness: 1, color: palette.line),
            () {
              final hour = sortedHours[idx];
              final leftList = leftByHour[hour] ?? const [];
              final rightList = rightByHour[hour] ?? const [];
              final rowCount = math.max(leftList.length, rightList.length);

              return Container(
                key: _hourKeys.putIfAbsent(hour, GlobalKey.new),
                child: Column(
                  children: [
                    if (idx > 0) _buildTwoColumnSpacer(palette, height: 8),
                    for (int i = 0; i < rowCount; i++)
                      IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Expanded(
                              child: i < leftList.length
                                  ? _buildDepartureItem(
                                      departure: leftList[i],
                                      direction: leftDirection,
                                      isFirst:
                                          leftList[i] == leftFirst ||
                                          leftList[i] ==
                                              leftDirection.firstDeparture,
                                      isLast:
                                          leftList[i] == leftLast ||
                                          leftList[i] ==
                                              leftDirection.lastDeparture,
                                      isNext:
                                          isToday &&
                                          leftList[i] == leftNextDeparture,
                                      effectiveNow: effectiveNow,
                                    )
                                  : const SizedBox.shrink(),
                            ),
                            VerticalDivider(
                              width: 1,
                              thickness: 1,
                              color: palette.line,
                            ),
                            Expanded(
                              child: i < rightList.length
                                  ? _buildDepartureItem(
                                      departure: rightList[i],
                                      direction: rightDirection,
                                      isFirst:
                                          rightList[i] == rightFirst ||
                                          rightList[i] ==
                                              rightDirection.firstDeparture,
                                      isLast:
                                          rightList[i] == rightLast ||
                                          rightList[i] ==
                                              rightDirection.lastDeparture,
                                      isNext:
                                          isToday &&
                                          rightList[i] == rightNextDeparture,
                                      effectiveNow: effectiveNow,
                                    )
                                  : const SizedBox.shrink(),
                            ),
                          ],
                        ),
                      ),
                    _buildTwoColumnSpacer(palette, height: 8),
                  ],
                ),
              );
            }(),
          ],
          const SizedBox(height: 32),
        ],
      );
    }

    // Single direction full width
    final direction = visibleDirections.first;
    final filtered = _filterDepartures(direction);
    final singleFirst = filtered.firstOrNull;
    final singleLast = filtered.lastOrNull;
    final byHour = <int, List<StationTimetableDeparture>>{};
    for (final dep in filtered) {
      byHour.putIfAbsent(_departureToHour(dep), () => []).add(dep);
    }

    final nextDeparture = _findNextDeparture(
      direction: direction,
      isToday: isToday,
      effectiveNow: effectiveNow,
    );

    final hoursWithDeps = byHour.keys.toSet();
    final sortedHours = _sortSubwayHours(hoursWithDeps);

    if (sortedHours.isEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 48),
        child: Center(
          child: Text(
            context.l10n.stationTimetableNoTrains,
            style: TextStyle(
              color: palette.secondaryText,
              fontSize: EasySubwayTypography.bodySmall,
            ),
          ),
        ),
      );
    }

    return Column(
      children: [
        for (int idx = 0; idx < sortedHours.length; idx++) ...[
          if (idx > 0) Divider(height: 1, thickness: 1, color: palette.line),
          () {
            final hour = sortedHours[idx];
            final list = byHour[hour] ?? const [];

            return Container(
              key: _hourKeys.putIfAbsent(hour, GlobalKey.new),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (idx > 0) const SizedBox(height: 8),
                  for (final dep in list)
                    _buildDepartureItem(
                      departure: dep,
                      direction: direction,
                      isFirst:
                          dep == singleFirst || dep == direction.firstDeparture,
                      isLast:
                          dep == singleLast || dep == direction.lastDeparture,
                      isNext: isToday && dep == nextDeparture,
                      effectiveNow: effectiveNow,
                    ),
                  const SizedBox(height: 8),
                ],
              ),
            );
          }(),
        ],
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _buildTwoColumnSpacer(
    EasySubwayPalette palette, {
    required double height,
  }) {
    return SizedBox(
      height: height,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Expanded(child: SizedBox.shrink()),
          SizedBox(width: 1, child: ColoredBox(color: palette.line)),
          const Expanded(child: SizedBox.shrink()),
        ],
      ),
    );
  }

  Widget _buildDepartureItem({
    required StationTimetableDeparture departure,
    required StationTimetableDirection direction,
    required bool isFirst,
    required bool isLast,
    required bool isNext,
    required DateTime effectiveNow,
  }) {
    final l10n = context.l10n;
    final palette = EasySubwayPalette.of(context);
    final dest = _formatDestinationLabel(departure, direction, l10n);

    return Semantics(
      label: departure.semanticLabelOf(l10n),
      child: ExcludeSemantics(
        child: ColoredBox(
          color: isNext ? palette.statusInfoSurface : palette.surface,
          child: Padding(
            padding: EdgeInsets.symmetric(
              horizontal: MediaQuery.textScalerOf(context).scale(13) > 18
                  ? 10
                  : 16,
              vertical: 9,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 5,
                  runSpacing: 2,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    Text(
                      departure.timeLabel,
                      style: TextStyle(
                        fontSize: EasySubwayTypography.section,
                        fontWeight: EasySubwayFontWeight.emphasis,
                        fontFeatures: const [FontFeature.tabularFigures()],
                        color: palette.text,
                      ),
                    ),
                    if (departure.isItxCheongchun)
                      KeyedSubtree(
                        key: const Key('servicePatternItxCheongchunBadge'),
                        child: Text(
                          '(${l10n.serviceClassItxCheongchun})',
                          style: TextStyle(
                            fontSize: EasySubwayTypography.bodySmall,
                            fontWeight: EasySubwayFontWeight.regular,
                            color: palette.danger,
                          ),
                        ),
                      )
                    else if (departure.isExpress)
                      KeyedSubtree(
                        key: const Key('servicePatternExpressBadge'),
                        child: Text(
                          '(${l10n.stationTimetableFilterExpress})',
                          style: TextStyle(
                            fontSize: EasySubwayTypography.bodySmall,
                            fontWeight: EasySubwayFontWeight.regular,
                            color: palette.danger,
                          ),
                        ),
                      ),
                    if (isFirst)
                      SubwayBadge.primary(
                        label: l10n.stationTimetableFirstTrainBadge,
                        fontSize: EasySubwayTypography.badge,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                      ),
                    if (isLast)
                      SubwayBadge.danger(
                        label: l10n.stationTimetableLastTrainBadge,
                        fontSize: EasySubwayTypography.badge,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                      ),
                  ],
                ),
                if (isNext)
                  Builder(
                    builder: (context) {
                      final countdown = _formatStationDepartureCountdown(
                        departure.seconds,
                        effectiveNow,
                        l10n,
                      );
                      final isImminent = countdown == l10n.realtimeArrivingSoon;
                      final isWarning =
                          !isImminent &&
                          [1, 2, 3].any(
                            (minute) =>
                                countdown ==
                                l10n.stationTimetableCountdownMinutes(minute),
                          );
                      final Color countdownColor = isImminent
                          ? palette.danger
                          : (isWarning ? palette.amber : palette.primary);
                      return Padding(
                        padding: const EdgeInsets.only(top: 3),
                        child: Align(
                          alignment: Alignment.centerLeft,
                          child: FittedBox(
                            fit: BoxFit.scaleDown,
                            alignment: Alignment.centerLeft,
                            child: Text(
                              countdown,
                              maxLines: 1,
                              style: TextStyle(
                                color: countdownColor,
                                fontSize: EasySubwayTypography.label,
                                fontWeight: EasySubwayFontWeight.emphasis,
                                fontFeatures: const [
                                  FontFeature.tabularFigures(),
                                ],
                              ),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                const SizedBox(height: 3),
                Text(
                  dest,
                  style: TextStyle(
                    fontSize: EasySubwayTypography.label,
                    color: palette.secondaryText,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
