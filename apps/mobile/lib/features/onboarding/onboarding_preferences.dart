/// 온보딩과 설정이 함께 저장하는 접근성·경로 보기 기본값.
///
/// 글자 크기는 OS `textScaler`를 단일 정본으로 사용하며, 이전 버전 저장본에
/// `largeTextEnabled`·`simpleViewEnabled` 키가 남아 있더라도 역직렬화 시
/// 안전하게 무시한다.
class OnboardingViewPreferences {
  const OnboardingViewPreferences({
    required this.highContrastEnabled,
    this.excludedLineIds = const <String>[],
    this.transferWalkSpeedKmh,
  });

  const OnboardingViewPreferences.defaults()
    : highContrastEnabled = false,
      excludedLineIds = const <String>[],
      transferWalkSpeedKmh = null;

  factory OnboardingViewPreferences.fromJson(Map<String, Object?> json) {
    final highContrastEnabled = json['highContrastEnabled'];
    if (highContrastEnabled is! bool) {
      throw const FormatException('Invalid onboarding preferences payload');
    }
    final rawExcluded = json['excludedLineIds'];
    final excludedLineIds = <String>[];
    if (rawExcluded is List<Object?>) {
      for (final entry in rawExcluded) {
        if (entry is String && entry.trim().isNotEmpty) {
          excludedLineIds.add(entry);
        }
      }
    }
    final rawSpeed = json['transferWalkSpeedKmh'];
    double? transferWalkSpeedKmh;
    if (rawSpeed is num &&
        (rawSpeed == 3.5 || rawSpeed == 4.5 || rawSpeed == 6.0)) {
      transferWalkSpeedKmh = rawSpeed.toDouble();
    }

    return OnboardingViewPreferences(
      highContrastEnabled: highContrastEnabled,
      excludedLineIds: List<String>.unmodifiable(excludedLineIds),
      transferWalkSpeedKmh: transferWalkSpeedKmh,
    );
  }

  final bool highContrastEnabled;

  /// 경로 검색 결과에서 제외할 노선의 표준 키 목록(정렬·중복 없음).
  final List<String> excludedLineIds;

  /// 환승 도보 속도(km/h). null이면 이동 프리셋의 기본 보행 속도를 쓴다.
  final double? transferWalkSpeedKmh;

  OnboardingViewPreferences copyWith({
    bool? highContrastEnabled,
    List<String>? excludedLineIds,
    double? transferWalkSpeedKmh,
  }) {
    return OnboardingViewPreferences(
      highContrastEnabled: highContrastEnabled ?? this.highContrastEnabled,
      excludedLineIds: excludedLineIds ?? this.excludedLineIds,
      transferWalkSpeedKmh: transferWalkSpeedKmh ?? this.transferWalkSpeedKmh,
    );
  }

  Map<String, Object?> toJson() {
    return {
      'highContrastEnabled': highContrastEnabled,
      if (excludedLineIds.isNotEmpty) 'excludedLineIds': excludedLineIds,
      if (transferWalkSpeedKmh != null)
        'transferWalkSpeedKmh': transferWalkSpeedKmh,
    };
  }
}
