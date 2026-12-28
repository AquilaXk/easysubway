part of 'station_timetable_screen.dart';

extension _StationTimetableDepartureList on _StationTimetableScreenState {
  Widget _buildDepartureList({
    required List<StationTimetableDirection> visibleDirections,
    required List<int> availableHours,
    required DateTime effectiveNow,
    required bool isToday,
  }) {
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
      final leftPastDepartures = _findPastDepartures(
        direction: leftDirection,
        isToday: isToday,
        effectiveNow: effectiveNow,
        nextDeparture: leftNextDeparture,
      );

      final rightNextDeparture = _findNextDeparture(
        direction: rightDirection,
        isToday: isToday,
        effectiveNow: effectiveNow,
      );
      final rightPastDepartures = _findPastDepartures(
        direction: rightDirection,
        isToday: isToday,
        effectiveNow: effectiveNow,
        nextDeparture: rightNextDeparture,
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
                color: EasySubwayPalette.of(context).secondaryText,
                fontSize: 14,
              ),
            ),
          ),
        );
      }

      return Column(
        children: [
          for (int idx = 0; idx < sortedHours.length; idx++) ...[
            if (idx > 0)
              Divider(
                height: 1,
                thickness: 1,
                color: EasySubwayPalette.of(context).line,
              ),
            () {
              final hour = sortedHours[idx];
              final leftList = leftByHour[hour] ?? const [];
              final rightList = rightByHour[hour] ?? const [];

              final rowCount = math.max(leftList.length, rightList.length);
              final palette = EasySubwayPalette.of(context);

              return Container(
                key: _hourKeys.putIfAbsent(hour, GlobalKey.new),
                child: Column(
                  children: [
                    for (int i = 0; i < rowCount; i++) ...[
                      if (i > 0)
                        SizedBox(
                          height: 1,
                          child: Row(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Expanded(
                                child: ColoredBox(
                                  color: i < leftList.length
                                      ? palette.surfaceSubtle
                                      : Colors.transparent,
                                ),
                              ),
                              SizedBox(
                                width: 1,
                                child: ColoredBox(color: palette.line),
                              ),
                              Expanded(
                                child: ColoredBox(
                                  color: i < rightList.length
                                      ? palette.surfaceSubtle
                                      : Colors.transparent,
                                ),
                              ),
                            ],
                          ),
                        ),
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
                                      isPast:
                                          isToday &&
                                          leftPastDepartures.contains(
                                            leftList[i],
                                          ),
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
                                      isPast:
                                          isToday &&
                                          rightPastDepartures.contains(
                                            rightList[i],
                                          ),
                                      effectiveNow: effectiveNow,
                                    )
                                  : const SizedBox.shrink(),
                            ),
                          ],
                        ),
                      ),
                    ],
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
    final pastDepartures = _findPastDepartures(
      direction: direction,
      isToday: isToday,
      effectiveNow: effectiveNow,
      nextDeparture: nextDeparture,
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
              color: EasySubwayPalette.of(context).secondaryText,
              fontSize: 14,
            ),
          ),
        ),
      );
    }

    return Column(
      children: [
        for (int idx = 0; idx < sortedHours.length; idx++) ...[
          if (idx > 0)
            Divider(
              height: 1,
              thickness: 1,
              color: EasySubwayPalette.of(context).line,
            ),
          () {
            final hour = sortedHours[idx];
            final list = byHour[hour] ?? const [];

            return Container(
              key: _hourKeys.putIfAbsent(hour, GlobalKey.new),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (int i = 0; i < list.length; i++) ...[
                    if (i > 0)
                      Divider(
                        height: 1,
                        thickness: 1,
                        color: EasySubwayPalette.of(context).surfaceSubtle,
                      ),
                    _buildDepartureItem(
                      departure: list[i],
                      direction: direction,
                      isFirst:
                          list[i] == singleFirst ||
                          list[i] == direction.firstDeparture,
                      isLast:
                          list[i] == singleLast ||
                          list[i] == direction.lastDeparture,
                      isNext: isToday && list[i] == nextDeparture,
                      isPast: isToday && pastDepartures.contains(list[i]),
                      effectiveNow: effectiveNow,
                    ),
                  ],
                ],
              ),
            );
          }(),
        ],
        const SizedBox(height: 32),
      ],
    );
  }

  Widget _buildDepartureItem({
    required StationTimetableDeparture departure,
    required StationTimetableDirection direction,
    required bool isFirst,
    required bool isLast,
    required bool isNext,
    required bool isPast,
    required DateTime effectiveNow,
  }) {
    final l10n = context.l10n;
    final dest = _formatDestinationLabel(departure, direction, l10n);

    return Semantics(
      label: departure.semanticLabelOf(l10n),
      child: ExcludeSemantics(
        child: ColoredBox(
          color: isNext
              ? EasySubwayPalette.of(context).surfaceBrandChrome
              : EasySubwayPalette.of(context).surface,
          child: Padding(
            padding: EdgeInsets.symmetric(
              horizontal: MediaQuery.textScalerOf(context).scale(13) > 18
                  ? 10
                  : 16,
              vertical: 11,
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
                        fontSize: 16,
                        fontWeight: isNext
                            ? EasySubwayFontWeight.emphasis
                            : EasySubwayFontWeight.regular,
                        fontFeatures: const [FontFeature.tabularFigures()],
                        color: isNext
                            ? EasySubwayPalette.of(context).primary
                            : isPast
                            ? EasySubwayPalette.of(context).mutedText
                            : EasySubwayPalette.of(context).text,
                      ),
                    ),
                    if (isFirst)
                      SubwayBadge.primary(
                        label: l10n.stationTimetableFirstTrainBadge,
                        fontSize: 10,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                      ),
                    if (isLast)
                      SubwayBadge.danger(
                        label: l10n.stationTimetableLastTrainBadge,
                        fontSize: 10,
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 2,
                        ),
                      ),
                    if (departure.isItxCheongchun)
                      const ServicePatternBadge.itxCheongchun()
                    else if (departure.isExpress)
                      ServicePatternBadge(departure: departure),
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
                          ? EasySubwayColorPrimitives.statusDanger
                          : (isWarning
                                ? EasySubwayPalette.of(context).amber
                                : EasySubwayPalette.of(context).primary);
                      final FontWeight countdownWeight =
                          (isImminent || isWarning)
                          ? EasySubwayFontWeight.emphasis
                          : EasySubwayFontWeight.emphasis;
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
                                fontSize: 13,
                                fontWeight: countdownWeight,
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
                    fontSize: 13,
                    color: isPast
                        ? EasySubwayPalette.of(context).mutedText
                        : EasySubwayPalette.of(context).secondaryText,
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
