import 'dart:convert';

import 'package:flutter/material.dart';

import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/station_name_l10n.dart';

/// `station_lines.platform_info` JSON 원천 값. 공식 원천은 승강장 구조·내리는 문
/// 방향·반대편 이동 가능 여부를 `platformType`·`unloadDoor`·`oppositeCrossing`으로,
/// 화장실 개찰구 위치를 `toiletGate`로 담는다. 값이 없거나 해석할 수 없으면 빈 값으로
/// 두고 화면에서 칸을 뺀다.
class StationPlatformInfo {
  const StationPlatformInfo({
    this.platformType = '',
    this.unloadDoor = '',
    this.oppositeCrossing = '',
    this.toiletGate = '',
  });

  factory StationPlatformInfo.fromRaw(Object? raw) {
    if (raw is String) {
      final trimmed = raw.trim();
      if (trimmed.isEmpty) {
        return const StationPlatformInfo();
      }
      try {
        return StationPlatformInfo.fromRaw(jsonDecode(trimmed));
      } catch (_) {
        return const StationPlatformInfo();
      }
    }
    if (raw is Map) {
      return StationPlatformInfo(
        platformType: _trimmedValue(raw['platformType']),
        unloadDoor: _trimmedValue(raw['unloadDoor']),
        oppositeCrossing: _trimmedValue(raw['oppositeCrossing']),
        toiletGate: _trimmedValue(raw['toiletGate']),
      );
    }
    return const StationPlatformInfo();
  }

  final String platformType;
  final String unloadDoor;
  final String oppositeCrossing;
  final String toiletGate;

  bool get isEmpty =>
      platformType.isEmpty &&
      unloadDoor.isEmpty &&
      oppositeCrossing.isEmpty &&
      toiletGate.isEmpty;
}

String _trimmedValue(Object? value) => value is String ? value.trim() : '';

class StationSearchLine {
  const StationSearchLine({
    required this.id,
    required this.name,
    this.nameEn = '',
    this.nameJa = '',
    this.nameZhHans = '',
    required this.color,
    required this.stationCode,
    this.platformInfo = const StationPlatformInfo(),
  });

  factory StationSearchLine.fromJson(Map<String, Object?> json) {
    return StationSearchLine(
      id: _requiredString(json, 'id'),
      name: _requiredString(json, 'name'),
      nameEn: _stringOrEmpty(json, 'nameEn'),
      nameJa: _stringOrEmpty(json, 'nameJa'),
      nameZhHans: _stringOrEmpty(json, 'nameZhHans'),
      color: _requiredString(json, 'color'),
      stationCode: _requiredString(json, 'stationCode'),
      platformInfo: StationPlatformInfo.fromRaw(json['platformInfo']),
    );
  }

  final String id;
  final String name;
  final String nameEn;
  final String nameJa;
  final String nameZhHans;
  final String color;
  final String stationCode;
  final StationPlatformInfo platformInfo;

  String displayNameOf(AppLocalizations l10n) => localizedLineName(
    l10n,
    name,
    lineId: id,
    nameEn: nameEn,
    nameJa: nameJa,
    nameZhHans: nameZhHans,
  );

  String get badgeText => stationLineBadgeText(name);

  String badgeTextOf(AppLocalizations l10n) =>
      stationLineBadgeText(displayNameOf(l10n));

  Color get badgeColor => stationLineColor(color);

  StationLineBadgeStyle? get badgeStyle =>
      stationLineBadgeStyleFor(id: id, name: name);
}

enum StationLineBadgeShape { circle, square }

/// 자체 벡터로 그리는 단일 문자 노선 배지 사양. 기존 번들 표시와 동일한
/// 색상·형태(원 또는 사각)·약칭을 코드로 유지한다.
class StationLineBadgeStyle {
  const StationLineBadgeStyle({
    required this.id,
    required this.colorHex,
    this.shape = StationLineBadgeShape.circle,
  });

  final String id;
  final String colorHex;
  final StationLineBadgeShape shape;

  Color get color => stationLineColor(colorHex);
}

final _numberedLinePattern = RegExp(r'(\d+)\s*호선');
final _localizedNumberedLinePattern = RegExp(
  r'(?:(\d+)\s*(?:호선|号線|号线)|\bLine\s*(\d+)\b)',
  caseSensitive: false,
);
final _incheonEnLinePattern = RegExp(
  r'\bincheon\s*(?:subway\s*)?(?:line\s*)?([12])\b',
  caseSensitive: false,
);
final _incheonCjkLinePattern = RegExp(r'仁川[^0-9]*([12])\s*(?:号線|号线)');
final _gtxLinePattern = RegExp(r'GTX-[A-Z]', caseSensitive: false);

/// 단일 문자 호선 번호 배지(서울 1~9, 부산 1~4, 대구 1~3, 대전 1, 광주 1)의
/// 자체 벡터 표시 사양을 돌려준다. 다문자 노선이나 미등록 번호 노선은 `null`을
/// 반환해 [LineMark] 알약/기본 원형으로 그린다.
StationLineBadgeStyle? stationLineBadgeStyleFor({
  required String id,
  required String name,
}) {
  final source = '${id.toLowerCase()} ${name.toLowerCase()} $name';
  for (final keyword in _multiCharBadgeKeywords) {
    if (source.contains(keyword)) {
      return null;
    }
  }
  final numberedLine = _numberedLinePattern.firstMatch(name);
  final number = numberedLine?.group(1);
  if (number == null) {
    return null;
  }
  if (_isBusanLine(id: id, name: name)) {
    return _numberedStationLineBadgeStyles['busan_$number'];
  }
  if (source.contains('daegu') || name.contains('대구')) {
    return _numberedStationLineBadgeStyles['daegu_$number'];
  }
  if (source.contains('daejeon') || name.contains('대전')) {
    return _numberedStationLineBadgeStyles['daejeon_$number'];
  }
  if (source.contains('gwangju') || name.contains('광주')) {
    return _numberedStationLineBadgeStyles['gwangju_$number'];
  }
  return _numberedStationLineBadgeStyles['seoul_$number'];
}

// 인천 1·2호선처럼 번호 패턴(\d+호선)을 포함하지만 다문자 배지인 노선을 먼저 제외한다.
const _multiCharBadgeKeywords = <String>[
  '부산김해',
  'busan_gimhae',
  'donghae',
  '동해',
  'gtx-a',
  'gtx_a',
  '경의중앙',
  'gyeongui',
  '수인분당',
  'suin',
  '신분당',
  'shinbundang',
  '공항',
  'airport',
  '인천 1',
  '인천1',
  'incheon_1',
  '인천 2',
  '인천2',
  'incheon_2',
  '의정부',
  'uijeongbu',
  '우이신설',
  'ui_sinseol',
  '김포골드',
  'gimpo',
  '용인에버',
  '에버라인',
  'everline',
  '신림',
  'sillim',
  '경춘',
  'gyeongchun',
  '경강',
  'gyeonggang',
  '서해',
  'seohae',
  '대경',
  'daegyeong',
];

const _numberedStationLineBadgeStyles = <String, StationLineBadgeStyle>{
  'busan_1': StationLineBadgeStyle(
    id: 'busan_1',
    colorHex: '#F06A00',
    shape: StationLineBadgeShape.square,
  ),
  'busan_2': StationLineBadgeStyle(
    id: 'busan_2',
    colorHex: '#81BF48',
    shape: StationLineBadgeShape.square,
  ),
  'busan_3': StationLineBadgeStyle(
    id: 'busan_3',
    colorHex: '#BB8C00',
    shape: StationLineBadgeShape.square,
  ),
  'busan_4': StationLineBadgeStyle(
    id: 'busan_4',
    colorHex: '#217DCB',
    shape: StationLineBadgeShape.square,
  ),
  'daegu_1': StationLineBadgeStyle(id: 'daegu_1', colorHex: '#EE265B'),
  'daegu_2': StationLineBadgeStyle(id: 'daegu_2', colorHex: '#00B794'),
  'daegu_3': StationLineBadgeStyle(id: 'daegu_3', colorHex: '#FDC400'),
  'daejeon_1': StationLineBadgeStyle(id: 'daejeon_1', colorHex: '#007448'),
  'gwangju_1': StationLineBadgeStyle(id: 'gwangju_1', colorHex: '#009088'),
  'seoul_1': StationLineBadgeStyle(id: 'seoul_1', colorHex: '#004A85'),
  'seoul_2': StationLineBadgeStyle(id: 'seoul_2', colorHex: '#00A23F'),
  'seoul_3': StationLineBadgeStyle(id: 'seoul_3', colorHex: '#ED6C00'),
  'seoul_4': StationLineBadgeStyle(id: 'seoul_4', colorHex: '#009BCE'),
  'seoul_5': StationLineBadgeStyle(id: 'seoul_5', colorHex: '#794698'),
  'seoul_6': StationLineBadgeStyle(id: 'seoul_6', colorHex: '#7C4932'),
  'seoul_7': StationLineBadgeStyle(id: 'seoul_7', colorHex: '#6E7E31'),
  'seoul_8': StationLineBadgeStyle(id: 'seoul_8', colorHex: '#D11D70'),
  'seoul_9': StationLineBadgeStyle(id: 'seoul_9', colorHex: '#A49D87'),
};

String stationLineBadgeText(String name) {
  const knownBadgeLabels = <String, String>{
    '경의중앙': '경의중앙',
    '수인분당': '수인분당',
    '신분당': '신분당',
    '인천 1': '인천1',
    '인천1': '인천1',
    '인천 2': '인천2',
    '인천2': '인천2',
    '공항': '공항철도',
    '의정부': '의정부',
    '우이신설': '우이신설',
    '신림': '신림',
    '에버라인': '에버라인',
    '김포골드': '김포골드',
    '부산김해': '부산김해',
    '대경': '대경',
    '金浦ゴールド': '金浦',
    '金浦黄金': '金浦',
    '釜山-金海': '釜山金海',
  };
  for (final entry in knownBadgeLabels.entries) {
    if (name.contains(entry.key)) {
      return entry.value;
    }
  }

  final incheonEnMatch = _incheonEnLinePattern.firstMatch(name);
  if (incheonEnMatch != null) {
    return 'I${incheonEnMatch.group(1)}';
  }
  final incheonCjkMatch = _incheonCjkLinePattern.firstMatch(name);
  if (incheonCjkMatch != null) {
    return '仁川${incheonCjkMatch.group(1)}';
  }

  final gtxMatch = _gtxLinePattern.firstMatch(name);
  if (gtxMatch != null) {
    return gtxMatch.group(0)!.toUpperCase();
  }

  final lower = _normalizeDashCodeUnits(name).toLowerCase();
  const knownEnglishBadgeLabels = <String, String>{
    'airport railroad': 'AREX',
    'arex': 'AREX',
    'shinbundang': 'DX',
    'suin-bundang': 'SB',
    'suin bundang': 'SB',
    'gyeongui': 'GJ',
    'gyeongchun': 'GC',
    'gyeonggang': 'KG',
    'seohae': 'Seohae',
    'sillim': 'Sillim',
    'ui-sinseol': 'Ui',
    'ui sinseol': 'Ui',
    'everline': 'Ever',
    'gimpo': 'Gimpo',
    'uijeongbu': 'U-Line',
    'busan-gimhae': 'BGL',
    'busan gimhae': 'BGL',
    'donghae': 'DH',
    'daegyeong': 'DG',
  };
  for (final entry in knownEnglishBadgeLabels.entries) {
    if (lower.contains(entry.key)) {
      return entry.value;
    }
  }

  final numberedLine = _localizedNumberedLinePattern.firstMatch(name);
  if (numberedLine != null) {
    return numberedLine.group(1) ?? numberedLine.group(2) ?? name;
  }

  final compactName = _normalizeDashCodeUnits(name)
      .replaceAll('수도권 ', '')
      .replaceAll('광역 ', '')
      .replaceAll('도시철도 ', '')
      .replaceAll('대구 ', '')
      .replaceAll('부산 ', '')
      .replaceAll('대전 ', '')
      .replaceAll('광주 ', '')
      .replaceAll('경전철', '')
      .replaceAll('軽電鉄', '')
      .replaceAll('轻电铁', '')
      .replaceAll('선', '')
      .replaceAll('線', '')
      .replaceAll('线', '')
      .replaceAll('・', '')
      .replaceAll('·', '')
      .replaceAll('-', '')
      .trim();
  if (compactName.length <= 4) {
    return compactName;
  }
  return compactName.substring(0, 4);
}

String _normalizeDashCodeUnits(String value) {
  final buffer = StringBuffer();
  for (final codeUnit in value.codeUnits) {
    if ((codeUnit >= 0x2012 && codeUnit <= 0x2015) || codeUnit == 0x2212) {
      buffer.write('-');
    } else {
      buffer.writeCharCode(codeUnit);
    }
  }
  return buffer.toString();
}

bool _isBusanLine({required String id, required String name}) {
  final normalizedId = id.toLowerCase();
  return name.contains('부산') ||
      name.contains('부산김해') ||
      name.contains('동해') ||
      normalizedId.contains('busan') ||
      normalizedId.contains('humetro') ||
      normalizedId.contains('bgl') ||
      normalizedId.contains('donghae');
}

final _hexColorPattern = RegExp(r'^#?([0-9a-fA-F]{6})$');

Color stationLineColor(String color) {
  final match = _hexColorPattern.firstMatch(color.trim());
  if (match != null) {
    return Color(0xFF000000 | int.parse(match.group(1)!, radix: 16));
  }
  throw FormatException('Invalid line color hex: $color');
}

/// 카탈로그 색이 없을 때 노선 이름·식별자로 추정하는 노선색 단일 소스.
///
/// 화면별로 흩어져 있던 노선색 매핑을 이 한 곳으로 모은다. 실제 노선색은
/// 카탈로그 데이터([StationSearchLine.color])를 우선 사용하고, 값이 없을 때만
/// 이 폴백을 쓴다.
const _lineColorFallbacks = <String, String>{
  '1호선': '#0052A4',
  '2호선': '#00A84D',
  '3호선': '#EF7C1C',
  '4호선': '#00A5DE',
  '5호선': '#996CAC',
  '6호선': '#CD7C2F',
  '7호선': '#747F00',
  '8호선': '#E6186C',
  '9호선': '#BDB092',
  '경의중앙선': '#77C4A3',
  '수인분당선': '#F5A200',
  '신분당선': '#D4003B',
  '공항철도': '#0090D2',
};

/// 브랜드 액센트 폴백(노선 추정 실패 시).
const String stationLineFallbackBrandHex = '#006D77';

/// 노선 이름/식별자로 표준 노선색 hex를 찾는다. 매칭 실패 시 브랜드 액센트.
String fallbackLineColorHex({String? lineId, String? lineName}) {
  final name = lineName ?? '';
  final id = (lineId ?? '').toLowerCase();
  for (final entry in _lineColorFallbacks.entries) {
    final key = entry.key;
    if (name.contains(key)) {
      return entry.value;
    }
    final numeric = key.replaceAll('호선', '');
    if (numeric != key && numeric.isNotEmpty && id.contains(numeric)) {
      return entry.value;
    }
  }
  return stationLineFallbackBrandHex;
}

String _requiredString(Map<String, Object?> json, String key) {
  final value = json[key];
  if (value is String && value.trim().isNotEmpty) {
    return value;
  }
  throw FormatException('Missing required station field: $key');
}

String _stringOrEmpty(Map<String, Object?> json, String key) {
  final value = json[key];
  return value is String ? value : '';
}
