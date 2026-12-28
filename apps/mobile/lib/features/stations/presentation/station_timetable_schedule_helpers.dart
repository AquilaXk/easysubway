part of 'station_timetable_screen.dart';

extension _StationTimetableScheduleHelpers on _StationTimetableScreenState {
  int _departureToHour(StationTimetableDeparture dep) {
    final h = dep.seconds ~/ Duration.secondsPerHour;
    if (h >= 24 || h < 4) return 24;
    return h;
  }

  int _subwayHourOrder(int hour) {
    return hour < 4 ? hour + 24 : hour;
  }

  List<int> _sortSubwayHours(Iterable<int> hours) {
    final list = hours.toSet().toList();
    list.sort((a, b) {
      return _subwayHourOrder(a).compareTo(_subwayHourOrder(b));
    });
    return list;
  }

  List<int> _buildAvailableHours(StationTimetable? timetable) {
    const defaultHours = [
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      22,
      23,
      24,
    ];
    final hours = <int>{...defaultHours};
    if (timetable != null) {
      for (final dir in timetable.directions) {
        for (final dep in dir.departures) {
          hours.add(_departureToHour(dep));
        }
      }
    }
    return _sortSubwayHours(hours);
  }

  void _scrollToHour(int targetHour, List<int> sortedHours) {
    _updateState(() => _selectedHour = targetHour);
    if (sortedHours.isEmpty) return;

    final bestHour = targetHour;

    final key = _hourKeys[bestHour];
    if (key?.currentContext != null) {
      unawaited(
        Scrollable.ensureVisible(
          key!.currentContext!,
          duration: const Duration(milliseconds: 300),
          curve: Curves.easeInOut,
          alignment: 0.0,
        ),
      );
    }
  }

  /// 첫 진입 시 스크롤할 시간대. 현재 시간대에 출발이 있으면 그대로 쓰고,
  /// 없으면 다음 출발 시간대를, 마지막 출발 뒤이면 마지막 시간대를 고른다.
  int _resolveInitialHour(int currentHour, List<int> sortedHours) {
    if (sortedHours.isEmpty) return currentHour;
    final currentOrder = _subwayHourOrder(currentHour);
    for (final hour in sortedHours) {
      if (_subwayHourOrder(hour) >= currentOrder) return hour;
    }
    return sortedHours.last;
  }

  void _scrollToInitialHour(List<int> sortedHours, DateTime effectiveNow) {
    if (!mounted) return;
    final currentHour = journeySeoulWallTime(effectiveNow).hour;
    final targetHour = _resolveInitialHour(currentHour, sortedHours);
    if (targetHour != _selectedHour) {
      _updateState(() => _selectedHour = targetHour);
    }
    final pillContext = _hourPillKeys[targetHour]?.currentContext;
    if (pillContext != null) {
      unawaited(Scrollable.ensureVisible(pillContext, alignment: 0.0));
    }
    final hourContext = _hourKeys[targetHour]?.currentContext;
    if (hourContext != null) {
      unawaited(Scrollable.ensureVisible(hourContext, alignment: 0.0));
    }
  }

  String _getDefaultTerminusLabel(
    StationTimetableDirection direction,
    AppLocalizations l10n,
  ) {
    final selected = _destinationFilters[direction.name];
    if (selected != null && selected.isNotEmpty) {
      if (selected == _allTerminus) {
        return l10n.stationTimetableAllDestinations;
      }
      return _formatBoundDestinationLabel(selected, l10n);
    }

    final (:base, :qualifier) = _parseDirectionParts(direction.name);
    if (base.isNotEmpty && !_timetableDirectionTokens.contains(base)) {
      final formattedBase = base.endsWith('행')
          ? _formatBoundDestinationLabel(base, l10n)
          : base;
      if (qualifier != null) {
        return '$formattedBase (${_localizeDirectionToken(qualifier, l10n)})';
      }
      return formattedBase;
    }

    final destinations = direction.departures
        .map((d) => d.destination.trim())
        .where((d) => d.isNotEmpty && !_timetableDirectionTokens.contains(d))
        .toSet();
    if (destinations.isNotEmpty) {
      final last = destinations.last;
      return last.endsWith('행')
          ? _formatBoundDestinationLabel(last, l10n)
          : last;
    }
    return l10n.stationTimetableAllDestinations;
  }

  List<StationTimetableDeparture> _filterDepartures(
    StationTimetableDirection direction,
  ) {
    var list = direction.departures;

    final destFilter = _destinationFilters[direction.name];
    if (destFilter != null &&
        destFilter.isNotEmpty &&
        destFilter != _allTerminus) {
      final cleanFilter = destFilter.replaceAll('행', '').trim();
      list = list.where((dep) {
        final d = dep.destination.trim();
        final rawLabel = dep.destinationLabel.trim();
        return d == destFilter ||
            rawLabel == destFilter ||
            d.replaceAll('행', '').trim() == cleanFilter ||
            rawLabel.replaceAll('행', '').trim() == cleanFilter;
      }).toList();
    }

    if (_filterExpress) {
      list = list.where((dep) => dep.isExpress).toList();
    }

    if (_filterFirstLast && list.isNotEmpty) {
      list = {list.first, list.last}.toList();
    }

    return list;
  }

  StationTimetableDeparture? _findNextDeparture({
    required StationTimetableDirection direction,
    required bool isToday,
    required DateTime effectiveNow,
  }) {
    if (!isToday || direction.departures.isEmpty) return null;
    final wall = journeySeoulWallTime(effectiveNow);
    final currentSeconds =
        wall.hour * Duration.secondsPerHour +
        wall.minute * Duration.secondsPerMinute +
        wall.second;
    final isLateNight = wall.hour < 4;
    final lateNightServiceSeconds = Duration.secondsPerDay + currentSeconds;

    final nextIndex = isLateNight
        ? direction.departures.indexWhere(
            (dep) => _isLateNightCandidate(
              dep.seconds,
              currentSeconds,
              lateNightServiceSeconds,
            ),
          )
        : direction.departures.indexWhere(
            (dep) => dep.seconds >= currentSeconds,
          );

    if (nextIndex == -1) return null;
    return direction.departures[nextIndex];
  }

  Set<StationTimetableDeparture> _findPastDepartures({
    required StationTimetableDirection direction,
    required bool isToday,
    required DateTime effectiveNow,
    required StationTimetableDeparture? nextDeparture,
  }) {
    if (!isToday || nextDeparture == null) return const {};
    final nextIndex = direction.departures.indexOf(nextDeparture);
    if (nextIndex <= 0) return const {};
    return direction.departures.sublist(0, nextIndex).toSet();
  }

  String _formatDestinationLabel(
    StationTimetableDeparture departure,
    StationTimetableDirection direction,
    AppLocalizations l10n,
  ) {
    final rawDestination = departure.destination.trim();
    if (rawDestination.isNotEmpty) {
      if (_timetableDirectionTokens.contains(rawDestination)) {
        return _localizeDirectionToken(rawDestination, l10n);
      }
      return departure.destinationLabelOf(l10n);
    }
    final (:base, :qualifier) = _parseDirectionParts(direction.name);
    if (base.isNotEmpty) {
      if (_timetableDirectionTokens.contains(base)) {
        return _localizeDirectionToken(base, l10n);
      }
      if (base.contains('순환')) {
        return base;
      }
      final localizedBase = direction.localizedDirectionBaseOf(l10n);
      final resolvedBase = localizedBase.endsWith('행')
          ? localizedBase.substring(0, localizedBase.length - 1)
          : localizedBase;
      final label = qualifier != null
          ? '$resolvedBase (${_localizeDirectionToken(qualifier, l10n)})'
          : resolvedBase;
      return _formatBoundDestinationLabel(label, l10n);
    }
    return l10n.realtimeTrainFallback;
  }
}

StationTimetableDayType _todayTimetableDayType(DateTime now) {
  final serviceDay = journeyCurrentServiceDay(now);
  return switch (serviceDay.weekday) {
    DateTime.saturday => StationTimetableDayType.saturday,
    DateTime.sunday => StationTimetableDayType.sundayHoliday,
    _ => StationTimetableDayType.weekday,
  };
}

class _StationTimetableEmptyMessage extends StatelessWidget {
  const _StationTimetableEmptyMessage({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Text(
      message,
      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
        color: EasySubwayPalette.of(context).secondaryText,
        height: 1.35,
      ),
    );
  }
}

bool _isLateNightCandidate(
  int seconds,
  int currentSeconds,
  int lateNightServiceSeconds,
) {
  if (seconds >= Duration.secondsPerDay) {
    return seconds >= lateNightServiceSeconds;
  }
  return seconds >= currentSeconds &&
      (seconds - currentSeconds <= 2 * Duration.secondsPerHour ||
          seconds < 4 * Duration.secondsPerHour);
}

String _formatStationDepartureCountdown(
  int seconds,
  DateTime now,
  AppLocalizations l10n,
) {
  final wall = journeySeoulWallTime(now);
  final currentSeconds =
      wall.hour * Duration.secondsPerHour +
      wall.minute * Duration.secondsPerMinute +
      wall.second;
  final isLateNight = wall.hour < 4;
  final lateNightServiceSeconds = Duration.secondsPerDay + currentSeconds;

  final int diffSeconds;
  if (isLateNight && seconds >= Duration.secondsPerDay) {
    diffSeconds = seconds - lateNightServiceSeconds;
  } else {
    diffSeconds = seconds - currentSeconds;
  }

  if (diffSeconds < 60) {
    return l10n.realtimeArrivingSoon;
  }
  final minutes = (diffSeconds / 60).round();
  if (minutes <= 0) {
    return l10n.realtimeArrivingSoon;
  }
  if (minutes < 60) {
    return l10n.stationTimetableCountdownMinutes(minutes);
  }
  final hours = minutes ~/ 60;
  final remMin = minutes % 60;
  return remMin == 0
      ? l10n.stationTimetableCountdownHours(hours)
      : l10n.stationTimetableCountdownHoursMinutes(hours, remMin);
}

String formatStationDirectionName(
  String rawName, {
  String? previousStation,
  String? nextStation,
  String? previousStationDisplayName,
  String? nextStationDisplayName,
  String? fallbackStationDisplayName,
  int? directionIndex,
  AppLocalizations? l10n,
}) {
  final labels = l10n ?? lookupAppLocalizations(const Locale('ko'));
  final clean = rawName.trim();
  final prev = previousStation?.trim();
  final next = nextStation?.trim();
  final prevDisplay = _displayStationName(previousStationDisplayName, prev);
  final nextDisplay = _displayStationName(nextStationDisplayName, next);

  // 1. Direct match with adjacent station names
  if (prev != null && prev.isNotEmpty && clean.contains(prev)) {
    return labels.realtimeDirectionToward(prevDisplay ?? prev);
  }
  if (next != null && next.isNotEmpty && clean.contains(next)) {
    return labels.realtimeDirectionToward(nextDisplay ?? next);
  }

  // 2. Generic transit tokens (상행/상선/내선 vs 하행/하선/외선)
  final isUpboundToken =
      clean.contains('상행') ||
      clean.contains('상선') ||
      clean.contains('내선') ||
      clean.contains('내선순환');

  final isDownboundToken =
      clean.contains('하행') ||
      clean.contains('하선') ||
      clean.contains('외선') ||
      clean.contains('외선순환');

  if (isUpboundToken && prev != null && prev.isNotEmpty) {
    return labels.realtimeDirectionToward(prevDisplay ?? prev);
  }
  if (isDownboundToken && next != null && next.isNotEmpty) {
    return labels.realtimeDirectionToward(nextDisplay ?? next);
  }

  // 3. Fallback based on 2-column index (0 = Upbound / Previous, 1 = Downbound / Next)
  if (directionIndex == 0 &&
      prev != null &&
      prev.isNotEmpty &&
      !isDownboundToken) {
    return labels.realtimeDirectionToward(prevDisplay ?? prev);
  }
  if (directionIndex == 1 &&
      next != null &&
      next.isNotEmpty &&
      !isUpboundToken) {
    return labels.realtimeDirectionToward(nextDisplay ?? next);
  }

  // 4. Terminal stations where only one neighbor station exists
  if (prev != null &&
      prev.isNotEmpty &&
      (next == null || next.isEmpty) &&
      !isDownboundToken) {
    return labels.realtimeDirectionToward(prevDisplay ?? prev);
  }
  if (next != null &&
      next.isNotEmpty &&
      (prev == null || prev.isEmpty) &&
      !isUpboundToken) {
    return labels.realtimeDirectionToward(nextDisplay ?? next);
  }

  if (clean.isEmpty) {
    return '';
  }

  final (:base, :qualifier) = _parseDirectionParts(clean);
  if (base.isEmpty) {
    return '';
  }
  final localizedBase =
      _displayStationName(fallbackStationDisplayName, base) ?? base;
  final toward = labels.realtimeDirectionToward(
    _localizeDirectionToken(localizedBase, labels),
  );
  if (qualifier != null) {
    return '$toward (${_localizeDirectionToken(qualifier, labels)})';
  }
  return toward;
}

const _timetableDirectionTokens = {
  '상행',
  '하행',
  '상선',
  '하선',
  '내선',
  '외선',
  '순환',
  '내선순환',
  '외선순환',
};

final _directionQualifierPattern = RegExp(r'^(.*?)(?:\s*\(([^()]+)\))?$');
final _towardTokenPattern = RegExp(r'\s*방면\s*');

({String base, String? qualifier}) _parseDirectionParts(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) {
    return (base: '', qualifier: null);
  }
  final match = _directionQualifierPattern.firstMatch(trimmed);
  final head = (match?.group(1) ?? trimmed)
      .replaceAll(_towardTokenPattern, ' ')
      .trim();
  final rawQualifier = match
      ?.group(2)
      ?.replaceAll(_towardTokenPattern, ' ')
      .trim();
  final qualifier = (rawQualifier != null && rawQualifier.isNotEmpty)
      ? rawQualifier
      : null;
  if (head.isEmpty && qualifier != null) {
    return (base: qualifier, qualifier: null);
  }
  return (base: head, qualifier: qualifier);
}

String _formatBoundDestinationLabel(String raw, AppLocalizations l10n) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) {
    return '';
  }
  if (_timetableDirectionTokens.contains(trimmed)) {
    return _localizeDirectionToken(trimmed, l10n);
  }
  final base = trimmed.endsWith('행')
      ? trimmed.substring(0, trimmed.length - 1)
      : trimmed;
  return l10n.realtimeDirectionBound(base);
}

String _localizeDirectionToken(String token, AppLocalizations l10n) {
  final isKorean = l10n.localeName == 'ko';
  return switch (token) {
    '상행' => l10n.realtimeDirectionUpbound,
    '하행' => l10n.realtimeDirectionDownbound,
    '내선' => l10n.realtimeDirectionUpInner,
    '외선' => l10n.realtimeDirectionUpOuter,
    '상선' => isKorean ? token : l10n.realtimeDirectionUpbound,
    '하선' => isKorean ? token : l10n.realtimeDirectionDownbound,
    '내선순환' => isKorean ? token : l10n.realtimeDirectionUpInner,
    '외선순환' => isKorean ? token : l10n.realtimeDirectionUpOuter,
    _ => token,
  };
}

String? _displayStationName(String? displayName, String? rawName) {
  final display = displayName?.trim();
  if (display != null && display.isNotEmpty) {
    return display;
  }
  return rawName;
}

Color _parseLineColor(String? colorStr) {
  if (colorStr == null || colorStr.isEmpty) {
    return EasySubwayAccessibleColors.contentPrimary;
  }
  try {
    final hex = colorStr.replaceAll('#', '');
    return Color(int.parse(hex.length == 6 ? '0xFF$hex' : '0x$hex'));
  } on FormatException {
    return EasySubwayAccessibleColors.contentPrimary;
  }
}

String _formatLineName(String raw) {
  return raw.replaceFirst(RegExp(r'^(수도권\s*|서울\s*)'), '');
}
