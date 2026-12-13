enum StationTimetableDayType {
  weekday('평일'),
  saturday('토요일'),
  sundayHoliday('일요일·공휴일');

  const StationTimetableDayType(this.label);

  final String label;
}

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
  String get destinationLabel {
    final trimmed = destination.trim();
    if (trimmed.isEmpty) {
      return '';
    }
    return trimmed.endsWith('행') ? trimmed : '$trimmed행';
  }

  String get semanticLabel {
    final normalized = seconds % Duration.secondsPerDay;
    final hour = normalized ~/ Duration.secondsPerHour;
    final minute =
        (normalized % Duration.secondsPerHour) ~/ Duration.secondsPerMinute;
    final expressLabel = isExpress ? '급행, ' : '';
    final dest = destinationLabel.isNotEmpty ? '$destinationLabel, ' : '';
    return '$directionName, $dest$expressLabel'
        '${hour.toString().padLeft(2, '0')}시 '
        '${minute.toString().padLeft(2, '0')}분 출발';
  }
}

String _clockLabel(int seconds) {
  final normalized = seconds % Duration.secondsPerDay;
  final hour = normalized ~/ Duration.secondsPerHour;
  final minute =
      (normalized % Duration.secondsPerHour) ~/ Duration.secondsPerMinute;
  return '${hour.toString().padLeft(2, '0')}:'
      '${minute.toString().padLeft(2, '0')}';
}
