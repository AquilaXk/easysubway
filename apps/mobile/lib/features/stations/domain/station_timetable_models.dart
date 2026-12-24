import '../../../core/l10n/l10n.dart';

enum StationTimetableDayType {
  weekday,
  saturday,
  sundayHoliday;

  String get label => labelOf(_koL10n);

  String labelOf(AppLocalizations l10n) => switch (this) {
    StationTimetableDayType.weekday => l10n.stationTimetableWeekday,
    StationTimetableDayType.saturday => l10n.stationTimetableSaturday,
    StationTimetableDayType.sundayHoliday => l10n.stationTimetableSundayHoliday,
  };
}

final _koL10n = lookupAppLocalizations(const Locale('ko'));

class StationTimetable {
  const StationTimetable({
    required this.stationId,
    required this.lineId,
    required this.dayType,
    required this.directions,
    this.isOfflineFallback = false,
    this.serviceDate,
  });

  final String stationId;
  final String lineId;
  final StationTimetableDayType dayType;
  final List<StationTimetableDirection> directions;
  final bool isOfflineFallback;

  /// 서버가 이 시간표를 판정한 서비스일(`YYYY-MM-DD`). 서버가 날짜로 답한
  /// 시간표에만 있다.
  final String? serviceDate;

  bool get isAvailable => directions.isNotEmpty;

  StationTimetable copyWith({
    String? stationId,
    String? lineId,
    StationTimetableDayType? dayType,
    List<StationTimetableDirection>? directions,
    bool? isOfflineFallback,
  }) {
    return StationTimetable(
      stationId: stationId ?? this.stationId,
      lineId: lineId ?? this.lineId,
      dayType: dayType ?? this.dayType,
      directions: directions ?? this.directions,
      isOfflineFallback: isOfflineFallback ?? this.isOfflineFallback,
      serviceDate: serviceDate,
    );
  }
}

class StationTimetableDirection {
  const StationTimetableDirection({
    required this.name,
    required this.departures,
  });

  final String name;
  final List<StationTimetableDeparture> departures;

  StationTimetableDeparture get firstDeparture => departures.first;

  StationTimetableDeparture get lastDeparture => departures.last;
}

class StationTimetableDeparture {
  const StationTimetableDeparture({
    required this.directionName,
    required this.seconds,
    this.departureAt,
    this.destination = '',
    this.servicePattern = 'LOCAL',
    this.serviceClass = 'SUBWAY',
  });

  final String directionName;
  final int seconds;
  final DateTime? departureAt;
  final String destination;

  /// 운행종별(예: `LOCAL`·`EXPRESS`). 선택 컨트롤이 아니라 실제 운행 정보다.
  final String servicePattern;

  /// 운행 클래스(예: `SUBWAY`).
  final String serviceClass;

  /// 지하철 급행 운행 여부. 이 값이 참일 때만 `급행` 배지를 노출한다.
  bool get isExpress => serviceClass == 'SUBWAY' && servicePattern == 'EXPRESS';

  String get timeLabel {
    return _clockLabel(seconds);
  }

  /// 열차 종착역 행선지 라벨 (예: '사당행', '진접행').
  String get destinationLabel => destinationLabelOf(_koL10n);

  String destinationLabelOf(AppLocalizations l10n) {
    final trimmed = destination.trim();
    if (trimmed.isEmpty) {
      return '';
    }
    final base = trimmed.endsWith('행')
        ? trimmed.substring(0, trimmed.length - 1)
        : trimmed;
    return l10n.realtimeDirectionBound(base);
  }

  String localizedDirectionNameOf(AppLocalizations l10n) =>
      localizedStationTimetableDirectionName(directionName, l10n);

  String get semanticLabel => semanticLabelOf(_koL10n);

  String semanticLabelOf(AppLocalizations l10n) {
    final normalized = seconds % Duration.secondsPerDay;
    final hour = (normalized ~/ Duration.secondsPerHour).toString().padLeft(
      2,
      '0',
    );
    final minute =
        ((normalized % Duration.secondsPerHour) ~/ Duration.secondsPerMinute)
            .toString()
            .padLeft(2, '0');
    final time = l10n.stationTimetableDepartureTime(hour, minute);
    final dest = destinationLabelOf(l10n);
    return [
      localizedDirectionNameOf(l10n),
      if (dest.isNotEmpty) dest,
      if (isExpress) l10n.stationTimetableFilterExpress,
      time,
    ].join(', ');
  }
}

String localizedStationTimetableDirectionName(
  String rawName,
  AppLocalizations l10n,
) {
  final trimmed = rawName.trim();
  if (trimmed.isEmpty) {
    return '';
  }
  if (trimmed.endsWith('방면')) {
    final base = trimmed.substring(0, trimmed.length - 2).trim();
    return base.isEmpty ? trimmed : l10n.realtimeDirectionToward(base);
  }
  return switch (trimmed) {
    '상행' => l10n.realtimeDirectionUpbound,
    '하행' => l10n.realtimeDirectionDownbound,
    '내선' => l10n.realtimeDirectionUpInner,
    '외선' => l10n.realtimeDirectionUpOuter,
    _ => trimmed,
  };
}

String _clockLabel(int seconds) {
  final normalized = seconds % Duration.secondsPerDay;
  final hour = normalized ~/ Duration.secondsPerHour;
  final minute =
      (normalized % Duration.secondsPerHour) ~/ Duration.secondsPerMinute;
  return '${hour.toString().padLeft(2, '0')}:'
      '${minute.toString().padLeft(2, '0')}';
}
