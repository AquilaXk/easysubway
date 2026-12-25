import '../../../core/format/date_time_labels.dart';
import '../../../core/l10n/l10n.dart';

export '../../../core/format/date_time_labels.dart'
    show journeyCurrentServiceDay, journeySeoulWallTime;

/// 경로 검색의 시간 기준. 서버가 받는 요청 모드(지금 출발, 출발 시각 지정,
/// 도착 시각 지정, 막차)를 둔다.
sealed class JourneyDepartureChoice {
  const JourneyDepartureChoice();
}

final class JourneyDepartNow extends JourneyDepartureChoice {
  const JourneyDepartNow();
}

/// [requestedAt]은 UTC 시각이다.
final class JourneyDepartAt extends JourneyDepartureChoice {
  const JourneyDepartAt(this.requestedAt);

  final DateTime requestedAt;
}

/// [arrivalDeadline]은 UTC 시각이다(서버 `ARRIVE_BY` 프로필 질의).
final class JourneyArriveBy extends JourneyDepartureChoice {
  const JourneyArriveBy(this.arrivalDeadline);

  final DateTime arrivalDeadline;
}

/// [serviceDay]는 서울 날짜를 `DateTime.utc(연, 월, 일)`로 담는다.
final class JourneyLastTrain extends JourneyDepartureChoice {
  const JourneyLastTrain(this.serviceDay);

  final DateTime serviceDay;

  String get serviceDate =>
      '${serviceDay.year.toString().padLeft(4, '0')}-'
      '${serviceDay.month.toString().padLeft(2, '0')}-'
      '${serviceDay.day.toString().padLeft(2, '0')}';
}

const _seoulOffset = Duration(hours: 9);
final _koL10n = lookupAppLocalizations(const Locale('ko'));

String _weekdayShort(AppLocalizations l10n, int weekday) => switch (weekday) {
  DateTime.monday => l10n.weekdayShortMon,
  DateTime.tuesday => l10n.weekdayShortTue,
  DateTime.wednesday => l10n.weekdayShortWed,
  DateTime.thursday => l10n.weekdayShortThu,
  DateTime.friday => l10n.weekdayShortFri,
  DateTime.saturday => l10n.weekdayShortSat,
  _ => l10n.weekdayShortSun,
};

/// 서울 벽시계 값을 UTC 시각으로 바꾼다.
DateTime journeyInstantFromSeoul(DateTime wall) => DateTime.utc(
  wall.year,
  wall.month,
  wall.day,
  wall.hour,
  wall.minute,
).subtract(_seoulOffset);

DateTime _seoulDay(DateTime wall) =>
    DateTime.utc(wall.year, wall.month, wall.day);

/// 오늘·내일, 그 밖에는 `10월 26일(월)`. [day]와 [today]는 서울 날짜다.
String journeyDayLabel(DateTime day, DateTime today, {AppLocalizations? l10n}) {
  final t = l10n ?? _koL10n;
  final offset = _seoulDay(day).difference(_seoulDay(today)).inDays;
  if (offset == 0) return t.journeyToday;
  if (offset == 1) return t.journeyTomorrow;
  return t.journeyMonthDayWeekday(
    day.month,
    day.day,
    _weekdayShort(t, day.weekday),
  );
}

String _clock(DateTime wall) =>
    '${wall.hour.toString().padLeft(2, '0')}:'
    '${wall.minute.toString().padLeft(2, '0')}';

/// 시간 줄 가운데 문구(`오늘 00:36 출발`, `내일 08:05 출발`, `오늘 막차`). 막차의
/// 오늘은 달력 날짜가 아니라 현재 운행일이다(03:00 전은 전날).
String journeyDepartureBarLabel(
  JourneyDepartureChoice choice,
  DateTime now, {
  AppLocalizations? l10n,
}) {
  final t = l10n ?? _koL10n;
  final today = journeySeoulWallTime(now);
  return switch (choice) {
    JourneyDepartNow() => t.journeyDepartureAtLabel(
      t.journeyToday,
      _clock(today),
    ),
    JourneyDepartAt(:final requestedAt) => () {
      final wall = journeySeoulWallTime(requestedAt);
      return t.journeyDepartureAtLabel(
        journeyDayLabel(wall, today, l10n: t),
        _clock(wall),
      );
    }(),
    JourneyArriveBy(:final arrivalDeadline) => () {
      final wall = journeySeoulWallTime(arrivalDeadline);
      return t.journeyArrivalAtLabel(
        journeyDayLabel(wall, today, l10n: t),
        _clock(wall),
      );
    }(),
    JourneyLastTrain(:final serviceDay) => t.journeyLastTrainLabel(
      journeyDayLabel(serviceDay, journeyCurrentServiceDay(now), l10n: t),
    ),
  };
}
