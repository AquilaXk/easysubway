import '../../../core/l10n/l10n.dart';

final _koTrainDurationL10n = lookupAppLocalizations(const Locale('ko'));

/// 기차 소요시간 표기 포맷터.
///
/// `2:01` 같은 시:분 콜론 형식 대신 한국어 단위(`소요시간 2시간 10분`,
/// 1시간 미만 `소요시간 45분`, 정각 `소요시간 2시간`)로 표기한다.
/// 0분 이하 또는 결측(`null`)은 추정 표기하지 않고 `null`을 반환한다(fail-closed).
abstract final class TrainDurationFormatter {
  /// 분 단위 소요시간을 `45분`, `2시간`, `2시간 10분` 본문으로 변환한다.
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatBody(int? minutes) =>
      formatBodyOf(minutes, _koTrainDurationL10n);

  static String? formatBodyOf(int? minutes, AppLocalizations l10n) {
    if (minutes == null || minutes < 1) return null;
    final hours = minutes ~/ 60;
    final remain = minutes % 60;
    if (hours == 0) return l10n.trainDurationMinutes(remain);
    if (remain == 0) return l10n.trainDurationHours(hours);
    return l10n.trainDurationHoursMinutes(hours, remain);
  }

  /// 화면 표기용 라벨(`소요시간 2시간 10분`, `소요시간 45분`, `소요시간 2시간`).
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatLabel(int? minutes) =>
      formatLabelOf(minutes, _koTrainDurationL10n);

  static String? formatLabelOf(int? minutes, AppLocalizations l10n) {
    final body = formatBodyOf(minutes, l10n);
    return body == null ? null : l10n.trainDurationLabel(body);
  }

  /// 스크린리더 낭독용 문자열(`2시간 10분 소요`).
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatSemantics(int? minutes) =>
      formatSemanticsOf(minutes, _koTrainDurationL10n);

  static String? formatSemanticsOf(int? minutes, AppLocalizations l10n) {
    final body = formatBodyOf(minutes, l10n);
    return body == null ? null : l10n.trainDurationSemantics(body);
  }
}
