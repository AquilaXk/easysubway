import '../../../core/l10n/l10n.dart';
import '../../../core/l10n/line_name_l10n.dart';

class JourneyLineOption {
  const JourneyLineOption({
    required this.key,
    required this.label,
    required this.aliases,
    this.bundleLineId,
    this.nameEn,
  });

  final String key;
  final String label;
  final List<String> aliases;

  /// 서버 경로 번들이 사용하는 정규 `lineId`. 급행 전용 옵션(`1-express`, `9-express`)은 null이다.
  final String? bundleLineId;

  /// 비번호 노선의 공식 영문 명칭. 번호 노선과 급행 옵션은 `l10n` 패턴으로 조합한다.
  final String? nameEn;

  /// 현재 앱 언어로 표시할 노선명.
  String displayLabelOf(AppLocalizations l10n) {
    if (key.endsWith('-express')) {
      final number = key.substring(0, key.length - '-express'.length);
      if (int.tryParse(number) != null) {
        return l10n.journeyExcludedLineExpressName(number);
      }
    }
    if (int.tryParse(key) != null) {
      return l10n.journeyLineNumber(key);
    }
    return switch (l10n.localeName) {
      'en' => nameEn ?? label,
      'ja' => officialLineI18nNamesForId(bundleLineId ?? key)?.nameJa ?? label,
      'zh' =>
        officialLineI18nNamesForId(bundleLineId ?? key)?.nameZhHans ?? label,
      _ => label,
    };
  }
}

/// 활성 수도권 토폴로지의 일반 노선 카탈로그(22개).
const List<JourneyLineOption> journeyLineOptions = <JourneyLineOption>[
  JourneyLineOption(
    key: '1',
    label: '1호선',
    aliases: ['1', 'line-1', 'line-472a81add377', 'line1'],
    bundleLineId: 'line-472a81add377',
  ),
  JourneyLineOption(
    key: '2',
    label: '2호선',
    aliases: ['2', 'line-2', 'seoul-2', 'line2'],
    bundleLineId: 'seoul-2',
  ),
  JourneyLineOption(
    key: '3',
    label: '3호선',
    aliases: ['3', 'line-3', 'line-41a8c75ec9d8', 'line3'],
    bundleLineId: 'line-41a8c75ec9d8',
  ),
  JourneyLineOption(
    key: '4',
    label: '4호선',
    aliases: ['4', 'line-4', 'seoul-4', 'line4'],
    bundleLineId: 'seoul-4',
  ),
  JourneyLineOption(
    key: '5',
    label: '5호선',
    aliases: ['5', 'line-5', 'line-80fc4d5350d4', 'line5'],
    bundleLineId: 'line-80fc4d5350d4',
  ),
  JourneyLineOption(
    key: '6',
    label: '6호선',
    aliases: ['6', 'line-6', 'line-3f41718e0833', 'line6'],
    bundleLineId: 'line-3f41718e0833',
  ),
  JourneyLineOption(
    key: '7',
    label: '7호선',
    aliases: ['7', 'line-7', 'line-15b3b8a93259', 'line7'],
    bundleLineId: 'line-15b3b8a93259',
  ),
  JourneyLineOption(
    key: '8',
    label: '8호선',
    aliases: ['8', 'line-8', 'line-2b2d9eaa53d0', 'line8'],
    bundleLineId: 'line-2b2d9eaa53d0',
  ),
  JourneyLineOption(
    key: '9',
    label: '9호선',
    aliases: ['9', 'line-9', 'line-f0e747248a31', 'line9'],
    bundleLineId: 'line-f0e747248a31',
  ),
  JourneyLineOption(
    key: 'suin-bundang',
    label: '수인분당선',
    nameEn: 'Suin-Bundang Line',
    aliases: [
      'suin-bundang',
      'suinbundang',
      'line-558d0bd8312d',
      'line-suin-bundang',
    ],
    bundleLineId: 'line-558d0bd8312d',
  ),
  JourneyLineOption(
    key: 'gyeongui-jungang',
    label: '경의중앙선',
    nameEn: 'Gyeongui-Jungang Line',
    aliases: [
      'gyeongui-jungang',
      'gyeongui',
      'gyeonguijungang',
      'line-6e39be0cb6e2',
      'line-gyeongui-jungang',
    ],
    bundleLineId: 'line-6e39be0cb6e2',
  ),
  JourneyLineOption(
    key: 'gyeongchun',
    label: '경춘선',
    nameEn: 'Gyeongchun Line',
    aliases: ['gyeongchun', '경춘', 'line-54a7b980b7c3', 'line-gyeongchun'],
    bundleLineId: 'line-54a7b980b7c3',
  ),
  JourneyLineOption(
    key: 'airport',
    label: '공항철도',
    nameEn: 'Airport Railroad',
    aliases: ['airport', 'arex', '공항', 'line-e9e9a5b520a4', 'line-airport'],
    bundleLineId: 'line-e9e9a5b520a4',
  ),
  JourneyLineOption(
    key: 'gyeonggang',
    label: '경강선',
    nameEn: 'Gyeonggang Line',
    aliases: ['gyeonggang', '경강', 'line-e4939a4b4713', 'line-gyeonggang'],
    bundleLineId: 'line-e4939a4b4713',
  ),
  JourneyLineOption(
    key: 'seohae',
    label: '서해선',
    nameEn: 'Seohae Line',
    aliases: ['seohae', 'line-051552e50435', 'line-seohae'],
    bundleLineId: 'line-051552e50435',
  ),
  JourneyLineOption(
    key: 'shinbundang',
    label: '신분당선',
    nameEn: 'Shinbundang Line',
    aliases: ['shinbundang', 'shin-bundang', 'line-shinbundang'],
    bundleLineId: 'shinbundang',
  ),
  JourneyLineOption(
    key: 'sillim',
    label: '신림선',
    nameEn: 'Sillim Line',
    aliases: ['sillim', 'line-aefa08ccc0a9', 'line-sillim'],
    bundleLineId: 'line-aefa08ccc0a9',
  ),
  JourneyLineOption(
    key: 'ui-sinseol',
    label: '우이신설선',
    nameEn: 'Ui-Sinseol LRT',
    aliases: ['ui-sinseol', 'ui', 'line-30886152e4f8', 'line-ui-sinseol'],
    bundleLineId: 'line-30886152e4f8',
  ),
  JourneyLineOption(
    key: 'everline',
    label: '에버라인',
    nameEn: 'Everline',
    aliases: ['everline', 'line-828f04afc588', 'line-everline'],
    bundleLineId: 'line-828f04afc588',
  ),
  JourneyLineOption(
    key: 'gimpo-gold',
    label: '김포골드라인',
    nameEn: 'Gimpo Goldline',
    aliases: ['gimpo-gold', 'gimpo', 'line-5500c1600f71'],
    bundleLineId: 'line-5500c1600f71',
  ),
  JourneyLineOption(
    key: 'gtxa',
    label: 'GTX-A',
    nameEn: 'GTX-A',
    aliases: ['gtxa', 'gtx-a', 'gtx', 'line-8604048b6430'],
    bundleLineId: 'line-8604048b6430',
  ),
  JourneyLineOption(
    key: 'uijeongbu',
    label: '의정부경전철',
    nameEn: 'Uijeongbu LRT',
    aliases: ['uijeongbu', '의정부', 'line-62096860ab09'],
    bundleLineId: 'line-62096860ab09',
  ),
];

/// 참조 화면의 급행열차 섹션에 노출하는 옵션.
const List<JourneyLineOption> journeyExpressLineOptions = <JourneyLineOption>[
  JourneyLineOption(
    key: '1-express',
    label: '1호선 급행',
    aliases: ['1-express', 'line-1-express'],
  ),
  JourneyLineOption(
    key: '9-express',
    label: '9호선 급행',
    aliases: ['9-express', 'line-9-express'],
  ),
];

/// 참조 화면 일반열차 섹션의 노선 키(순서 포함).
const List<String> journeyExcludedLocalLineKeys = <String>[
  'gyeongui-jungang',
  'gyeongchun',
  'airport',
  'shinbundang',
  'gtxa',
];

const Set<String> _journeyExpressLineBaseKeys = <String>{'1', '9'};

/// 카탈로그에 없는 응답 노선 ID를 조용히 지나치지 않기 위한 진단 오류.
class UnmappedJourneyLineId implements Exception {
  const UnmappedJourneyLineId(this.lineId);

  final String lineId;

  @override
  String toString() => 'UnmappedJourneyLineId($lineId)';
}

/// 노선 ID/슬러그를 카탈로그의 표준 키로 바꾼다.
///
/// 카탈로그에 없는 값은 `null`을 반환해 호출부가 미매핑을 명시적으로
/// 진단하게 한다. 정규화된 원문을 그대로 반환해 우연히 제외 매칭되는 경로를
/// 만들지 않는다.
String? journeyLineCanonicalKey(String lineId) {
  final trimmed = lineId.trim().toLowerCase();
  if (trimmed.isEmpty) {
    return null;
  }
  for (final option in journeyLineOptions) {
    if (option.key == trimmed) {
      return option.key;
    }
    for (final alias in option.aliases) {
      if (alias.toLowerCase() == trimmed) {
        return option.key;
      }
    }
  }
  final numeric = int.tryParse(trimmed);
  if (numeric != null) {
    for (final option in journeyLineOptions) {
      if (option.key == '$numeric') {
        return option.key;
      }
    }
  }
  return null;
}

String? journeyLineLabelForKey(String key, {AppLocalizations? l10n}) {
  final option = journeyLineOptionForKey(key);
  if (option == null) {
    return null;
  }
  return l10n == null ? option.label : option.displayLabelOf(l10n);
}

JourneyLineOption? journeyLineOptionForKey(String key) {
  for (final option in journeyLineOptions) {
    if (option.key == key) {
      return option;
    }
  }
  for (final option in journeyExpressLineOptions) {
    if (option.key == key) {
      return option;
    }
  }
  return null;
}

/// 표준 키와 급행 여부가 제외 선택에 해당하는지 판단한다.
///
/// 급행 옵션(`1-express`, `9-express`)은 해당 노선의 급행 leg에만 적용된다.
/// 일반 노선 옵션(`1`, `9`)은 같은 노선의 일반·급행 leg 모두 제외한다.
bool journeyLineIsExcluded({
  required String canonicalKey,
  required bool isExpress,
  required Set<String> excludedLineIds,
}) {
  if (excludedLineIds.contains(canonicalKey)) {
    return true;
  }
  if (!isExpress || !_journeyExpressLineBaseKeys.contains(canonicalKey)) {
    return false;
  }
  return excludedLineIds.contains('$canonicalKey-express');
}

/// 앱 설정/화면의 제외 노선 키 집합을 서버 `excludeLines` 와이어 ID 목록으로 변환한다.
///
/// - 일반 노선 표준 키(예: `gtxa`, `airport`)는 서버 번들 `lineId`(예: `line-8604048b6430`)로 변환한다.
/// - 노선별 급행 전용 옵션(`1-express`, `9-express`)은 해당 노선의 완행까지 막지 않도록
///   `excludeLines`에 넣지 않고 응답 후필터 또는 `excludeExpress`로 처리한다.
/// - 이미 비어 있지 않은 원시 `lineId`가 들어오면 중복을 제거해 그대로 전달한다.
List<String> journeyWireExcludeLines(Iterable<String> excludedLineIds) {
  final wire = <String>{};
  for (final raw in excludedLineIds) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) continue;
    final option = journeyLineOptionForKey(trimmed);
    if (option != null) {
      if (option.bundleLineId != null) {
        wire.add(option.bundleLineId!);
      }
      continue;
    }
    final canonical = journeyLineCanonicalKey(trimmed);
    if (canonical != null) {
      final canonicalOption = journeyLineOptionForKey(canonical);
      if (canonicalOption?.bundleLineId != null) {
        wire.add(canonicalOption!.bundleLineId!);
        continue;
      }
    }
    wire.add(trimmed);
  }
  final result = wire.toList()..sort();
  return List<String>.unmodifiable(result);
}
