import '../format/station_name_format.dart';
import 'l10n.dart';
import 'line_name_l10n.dart';

/// 앱 표시 언어에 맞는 데이터팩 역명을 고른다.
///
/// 데이터팩에 해당 언어 값이 비어 있으면 임의 번역 없이 한국어 원천명을
/// 그대로 돌려준다. [localized]는 실제 데이터팩 값이 있는지 여부다.
({String name, bool localized}) _resolveStationName(
  AppLocalizations l10n, {
  required String nameKo,
  required String nameEn,
  required String nameJa,
  required String nameZhHans,
  required String nameZhHant,
}) {
  final selected = switch (l10n.localeName) {
    'en' => nameEn,
    'ja' => nameJa,
    'zh' => nameZhHans,
    _ => '',
  }.trim();
  if (selected.isNotEmpty) {
    return (name: selected, localized: true);
  }
  return (name: nameKo.trim(), localized: false);
}

/// 데이터팩 역명을 현재 언어로 고른다(접미사 없음).
String localizedStationName(
  AppLocalizations l10n,
  String nameKo, {
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
  String nameZhHant = '',
}) {
  return _resolveStationName(
    l10n,
    nameKo: nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  ).name;
}

/// 역명을 화면에 표시할 때 현재 로케일의 역 접미사를 붙인다.
///
/// 데이터팩에 현재 언어 역명이 있으면 그 값에 로케일 접미사를 붙이고,
/// 없어 한국어로 폴백한 경우에는 한국어 `역` 규칙을 쓴다. 데이터의 역명이
/// 이미 한국어·일본어·중국어 또는 영문 `Station` 접미사를 포함하면 그대로 둔다.
String localizedStationNameWithSuffix(
  AppLocalizations l10n,
  String nameKo, {
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
  String nameZhHant = '',
}) {
  final resolved = _resolveStationName(
    l10n,
    nameKo: nameKo,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
    nameZhHant: nameZhHant,
  );
  final trimmed = resolved.name;
  if (trimmed.isEmpty) {
    return trimmed;
  }
  if (!resolved.localized && _containsHangul(trimmed)) {
    return formatKoreanStationName(trimmed);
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

bool _containsHangul(String value) =>
    RegExp(r'[\uAC00-\uD7A3]').hasMatch(value);

/// 노선명을 현재 언어로 고른다.
///
/// 데이터팩 `lines`의 언어별 열(`name_en`, `name_ja`, `name_zh_hans`)을 우선
/// 사용하고, 일본어·중국어(간체) 열이 비어 있는 구버전 팩은 [lineId] 공식
/// 사전으로 폴백한다. 한국어와 미매핑 노선은 [nameKo]를 유지한다.
String localizedLineName(
  AppLocalizations l10n,
  String nameKo, {
  String lineId = '',
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
}) => resolveLocalizedLineName(
  l10n,
  nameKo,
  lineId: lineId,
  nameEn: nameEn,
  nameJa: nameJa,
  nameZhHans: nameZhHans,
);

/// 시간표 방면명을 현재 언어로 고른다.
///
/// 데이터팩의 언어별 역명 값이 있으면 `X 방면`의 역명을 해당 언어로 교체하고,
/// 없으면 원천 한국어 역명으로 폴백한다.
String localizedStationTimetableDirectionName(
  String rawName,
  AppLocalizations l10n, {
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
  String nameZhHant = '',
}) {
  final trimmed = rawName.trim();
  if (trimmed.isEmpty) {
    return '';
  }
  if (trimmed.endsWith('방면')) {
    final base = trimmed.substring(0, trimmed.length - 2).trim();
    if (base.isEmpty) {
      return trimmed;
    }
    final localizedBase = localizedStationName(
      l10n,
      base,
      nameEn: nameEn,
      nameJa: nameJa,
      nameZhHans: nameZhHans,
      nameZhHant: nameZhHant,
    );
    return l10n.realtimeDirectionToward(localizedBase);
  }
  return switch (trimmed) {
    '상행' => l10n.realtimeDirectionUpbound,
    '하행' => l10n.realtimeDirectionDownbound,
    '내선' => l10n.realtimeDirectionUpInner,
    '외선' => l10n.realtimeDirectionUpOuter,
    _ => trimmed,
  };
}
