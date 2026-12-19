/// 온보딩과 설정이 함께 저장하는 접근성 보기 기본값.
class OnboardingViewPreferences {
  const OnboardingViewPreferences({
    required this.largeTextEnabled,
    required this.highContrastEnabled,
    required this.simpleViewEnabled,
    this.excludedLineIds = const <String>[],
    this.transferWalkSpeedKmh,
  });

  const OnboardingViewPreferences.defaults()
    : largeTextEnabled = false,
      highContrastEnabled = false,
      simpleViewEnabled = true,
      excludedLineIds = const <String>[],
      transferWalkSpeedKmh = null;

  factory OnboardingViewPreferences.fromJson(Map<String, Object?> json) {
    final largeTextEnabled = json['largeTextEnabled'];
    final highContrastEnabled = json['highContrastEnabled'];
    final simpleViewEnabled = json['simpleViewEnabled'];
    if (largeTextEnabled is! bool ||
        highContrastEnabled is! bool ||
        simpleViewEnabled is! bool) {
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
      largeTextEnabled: largeTextEnabled,
      highContrastEnabled: highContrastEnabled,
      simpleViewEnabled: simpleViewEnabled,
      excludedLineIds: List<String>.unmodifiable(excludedLineIds),
      transferWalkSpeedKmh: transferWalkSpeedKmh,
    );
  }

  final bool largeTextEnabled;
  final bool highContrastEnabled;
  final bool simpleViewEnabled;

  /// 경로 검색 결과에서 제외할 노선의 표준 키 목록(정렬·중복 없음).
  final List<String> excludedLineIds;

  /// 환승 도보 속도(km/h). null이면 이동 프리셋의 기본 보행 속도를 쓴다.
  final double? transferWalkSpeedKmh;

  OnboardingViewPreferences copyWith({
    bool? largeTextEnabled,
    bool? highContrastEnabled,
    bool? simpleViewEnabled,
    List<String>? excludedLineIds,
    double? transferWalkSpeedKmh,
  }) {
    return OnboardingViewPreferences(
      largeTextEnabled: largeTextEnabled ?? this.largeTextEnabled,
      highContrastEnabled: highContrastEnabled ?? this.highContrastEnabled,
      simpleViewEnabled: simpleViewEnabled ?? this.simpleViewEnabled,
      excludedLineIds: excludedLineIds ?? this.excludedLineIds,
      transferWalkSpeedKmh: transferWalkSpeedKmh ?? this.transferWalkSpeedKmh,
    );
  }

  Map<String, Object?> toJson() {
    return {
      'largeTextEnabled': largeTextEnabled,
      'highContrastEnabled': highContrastEnabled,
      'simpleViewEnabled': simpleViewEnabled,
      if (excludedLineIds.isNotEmpty) 'excludedLineIds': excludedLineIds,
      if (transferWalkSpeedKmh != null)
        'transferWalkSpeedKmh': transferWalkSpeedKmh,
    };
  }
}
