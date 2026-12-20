/// 기차 소요시간 표기 포맷터.
///
/// `2:01` 같은 시:분 콜론 형식 대신 한국어 단위(`소요시간 2시간 10분`,
/// 1시간 미만 `소요시간 45분`, 정각 `소요시간 2시간`)로 표기한다.
/// 0분 이하 또는 결측(`null`)은 추정 표기하지 않고 `null`을 반환한다(fail-closed).
abstract final class TrainDurationFormatter {
  /// 분 단위 소요시간을 `45분`, `2시간`, `2시간 10분` 본문으로 변환한다.
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatBody(int? minutes) {
    if (minutes == null || minutes < 1) return null;
    final hours = minutes ~/ 60;
    final remain = minutes % 60;
    if (hours == 0) return '$remain분';
    if (remain == 0) return '$hours시간';
    return '$hours시간 $remain분';
  }

  /// 화면 표기용 라벨(`소요시간 2시간 10분`, `소요시간 45분`, `소요시간 2시간`).
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatLabel(int? minutes) {
    final body = formatBody(minutes);
    return body == null ? null : '소요시간 $body';
  }

  /// 스크린리더 낭독용 문자열(`2시간 10분 소요`).
  /// 0 이하 또는 `null`이면 `null`을 반환한다.
  static String? formatSemantics(int? minutes) {
    final body = formatBody(minutes);
    return body == null ? null : '$body 소요';
  }
}
