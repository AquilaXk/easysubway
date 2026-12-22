import 'l10n.dart';

/// 역명을 화면에 표시할 때 현재 로케일의 역 접미사를 붙인다.
///
/// 데이터의 역명이 이미 한국어·일본어·중국어 또는 영문 `Station` 접미사를
/// 포함하면 그대로 둔다.
String localizedStationNameWithSuffix(AppLocalizations l10n, String name) {
  final trimmed = name.trim();
  if (trimmed.isEmpty) {
    return trimmed;
  }
  final lower = trimmed.toLowerCase();
  if (trimmed.endsWith('역') ||
      trimmed.endsWith('駅') ||
      trimmed.endsWith('站') ||
      lower.endsWith('station')) {
    return trimmed;
  }
  final suffix = l10n.stationSuffix;
  final bareSuffix = suffix.trim().toLowerCase();
  if (bareSuffix.isNotEmpty && lower.endsWith(bareSuffix)) {
    return trimmed;
  }
  return '$trimmed$suffix';
}
