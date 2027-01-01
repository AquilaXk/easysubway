import '../l10n/l10n.dart';

final _koDateTimeL10n = lookupAppLocalizations(const Locale('ko'));

/// 목록·내역 화면이 공유하는 날짜·시각 표현.
///
/// 올해는 "10월 18일 14:05", 다른 해는 "2025년 10월 18일"로 쓴다. 제보·알림이
/// 같은 규칙을 쓴다. 기준 시각 [now]는 호출자가 주입해 테스트에서 고정할 수 있게
/// 하며, 값과 기준 시각 모두 기기 로컬 시각으로 환산해 비교한다. 공지는
/// [formatNoticeDate]의 "2026-11-30" 표기를 쓴다.
String formatListDateTime(DateTime value, {required DateTime now}) =>
    formatListDateTimeOf(_koDateTimeL10n, value, now: now);

String formatListDateTimeOf(
  AppLocalizations l10n,
  DateTime value, {
  required DateTime now,
}) {
  final local = value.toLocal();
  if (local.year != now.toLocal().year) {
    return l10n.dateTimeYearMonthDay(local.year, local.month, local.day);
  }
  final hour = local.hour.toString().padLeft(2, '0');
  final minute = local.minute.toString().padLeft(2, '0');
  return l10n.dateTimeMonthDayTime(local.month, local.day, hour, minute);
}

/// 공지 발행일. 기기 로컬 날짜를 `2026-11-30` 형식으로 쓴다.
String formatNoticeDate(DateTime value) {
  final local = value.toLocal();
  final year = local.year.toString().padLeft(4, '0');
  final month = local.month.toString().padLeft(2, '0');
  final day = local.day.toString().padLeft(2, '0');
  return '$year-$month-$day';
}

final _offsetPattern = RegExp(r'(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$');

/// 서버가 내려준 시각 문자열을 해석한다. 날짜만 있으면 그 날 UTC 자정이다. 백엔드는 UTC 시계의 LocalDateTime을
/// offset 없이 직렬화하므로 offset이 없으면 UTC로 읽고, 기기 로컬 시각으로 먼저
/// 해석하면 DST 결손 구간이 보정되므로 처음부터 UTC로 파싱한다. 해석할 수 없으면
/// null이다.
DateTime? parseServerDateTime(String raw) {
  final timeIndex = raw.indexOf('T');
  if (timeIndex == -1) {
    return DateTime.tryParse('${raw}T00:00:00Z');
  }
  final hasOffset = _offsetPattern.hasMatch(raw.substring(timeIndex));
  return DateTime.tryParse(hasOffset ? raw : '${raw}Z');
}

/// 서버 시각 문자열을 [formatListDateTime]으로 표시한다. 해석할 수 없으면 null이라
/// 호출자가 그 부분만 생략한다.
String? tryFormatServerDateTime(String raw, {required DateTime now}) =>
    tryFormatServerDateTimeOf(_koDateTimeL10n, raw, now: now);

String? tryFormatServerDateTimeOf(
  AppLocalizations l10n,
  String raw, {
  required DateTime now,
}) {
  final parsed = parseServerDateTime(raw);
  return parsed == null ? null : formatListDateTimeOf(l10n, parsed, now: now);
}

const _seoulOffset = Duration(hours: 9);
const _serviceDayCutoff = Duration(hours: 3);

DateTime _kst(DateTime instant) => instant.toUtc().add(_seoulOffset);

/// 임의 시각 [instant]를 서울 표준시(KST, UTC+9) 벽시계 시각으로 바꾼다.
DateTime journeySeoulWallTime(DateTime instant) {
  final value = _kst(instant);
  return DateTime.utc(
    value.year,
    value.month,
    value.day,
    value.hour,
    value.minute,
    value.second,
  );
}

/// 서울 지하철 운행일 경계(03:00 KST)를 반영한 현재 운행일 날짜.
DateTime journeyCurrentServiceDay(DateTime now) {
  final wall = journeySeoulWallTime(now.subtract(_serviceDayCutoff));
  return DateTime.utc(wall.year, wall.month, wall.day);
}

/// 서울 표준시(KST) `HH:mm`.
String kstTime(DateTime instant) {
  final value = _kst(instant);
  return '${value.hour.toString().padLeft(2, '0')}:'
      '${value.minute.toString().padLeft(2, '0')}';
}

const _hoursPerHalfDay = 12;

(String, int) _halfDayHour(DateTime instant, AppLocalizations l10n) {
  final hour = _kst(instant).hour;
  final twelve = hour % _hoursPerHalfDay == 0
      ? _hoursPerHalfDay
      : hour % _hoursPerHalfDay;
  return (
    hour < _hoursPerHalfDay ? l10n.timePeriodAm : l10n.timePeriodPm,
    twelve,
  );
}

/// 서울 표준시 12시간제 `오전 5:11`. 자정 시는 `오전 12:36`이다.
String kstClock(DateTime instant) => kstClockOf(_koDateTimeL10n, instant);

String kstClockOf(AppLocalizations l10n, DateTime instant) {
  final (half, hour) = _halfDayHour(instant, l10n);
  return l10n.clockHourMinute(
    half,
    hour,
    _kst(instant).minute.toString().padLeft(2, '0'),
  );
}

/// 스크린리더용 `오전 5시 11분`.
String kstSpokenClock(DateTime instant) =>
    kstSpokenClockOf(_koDateTimeL10n, instant);

String kstSpokenClockOf(AppLocalizations l10n, DateTime instant) {
  final (half, hour) = _halfDayHour(instant, l10n);
  final minute = _kst(instant).minute;
  return l10n.spokenClockHourMinute(
    half,
    hour,
    l10n.localeName.startsWith('en')
        ? minute.toString().padLeft(2, '0')
        : '$minute',
  );
}

/// 실시간 수신 시각 문자열을 KST 12시간제 표시·낭독 라벨로 바꾼다.
///
/// 홈 주변역 패널과 역 상세 실시간 카드가 같은 규칙을 쓴다. 비어 있거나
/// 해석할 수 없으면 null이라 호출자가 그 줄을 숨긴다.
({String visible, String spoken})? formatRealtimeReceivedAt(
  String rawReceivedAt,
) => formatRealtimeReceivedAtOf(_koDateTimeL10n, rawReceivedAt);

({String visible, String spoken})? formatRealtimeReceivedAtOf(
  AppLocalizations l10n,
  String rawReceivedAt,
) {
  final received = parseServerDateTime(rawReceivedAt.trim());
  if (received == null) {
    return null;
  }
  return (
    visible: kstClockOf(l10n, received),
    spoken: kstSpokenClockOf(l10n, received),
  );
}

/// 목록 행 끝의 짧은 날짜. 올해는 `10. 24.`, 다른 해는 `2025. 12. 31.`이다.
String formatShortDate(DateTime value, {required DateTime now}) =>
    formatShortDateOf(_koDateTimeL10n, value, now: now);

String formatShortDateOf(
  AppLocalizations l10n,
  DateTime value, {
  required DateTime now,
}) {
  final local = value.toLocal();
  if (local.year == now.toLocal().year) {
    return l10n.dateTimeShortMonthDay(local.month, local.day);
  }
  return l10n.dateTimeShortYearMonthDay(local.year, local.month, local.day);
}

/// [formatShortDate]의 스크린리더 표현. 올해는 `10월 24일`, 다른 해는
/// `2025년 12월 31일`이다.
String formatSpokenDate(DateTime value, {required DateTime now}) =>
    formatSpokenDateOf(_koDateTimeL10n, value, now: now);

String formatSpokenDateOf(
  AppLocalizations l10n,
  DateTime value, {
  required DateTime now,
}) {
  final local = value.toLocal();
  return local.year == now.toLocal().year
      ? l10n.dateTimeSpokenMonthDay(local.month, local.day)
      : l10n.dateTimeSpokenYearMonthDay(local.year, local.month, local.day);
}
