class JourneyLineOption {
  const JourneyLineOption({
    required this.key,
    required this.label,
    required this.aliases,
  });

  final String key;
  final String label;
  final List<String> aliases;
}

const List<JourneyLineOption> journeyLineOptions = <JourneyLineOption>[
  JourneyLineOption(
    key: '1',
    label: '1호선',
    aliases: ['1', 'line-1', 'line-472a81add377', 'line1'],
  ),
  JourneyLineOption(
    key: '2',
    label: '2호선',
    aliases: ['2', 'line-2', 'seoul-2'],
  ),
  JourneyLineOption(
    key: '3',
    label: '3호선',
    aliases: ['3', 'line-3', 'line-41a8c75ec9d8'],
  ),
  JourneyLineOption(
    key: '4',
    label: '4호선',
    aliases: ['4', 'line-4', 'seoul-4'],
  ),
  JourneyLineOption(
    key: '5',
    label: '5호선',
    aliases: ['5', 'line-5', 'line-80fc4d5350d4'],
  ),
  JourneyLineOption(
    key: '6',
    label: '6호선',
    aliases: ['6', 'line-6', 'line-3f41718e0833'],
  ),
  JourneyLineOption(
    key: '7',
    label: '7호선',
    aliases: ['7', 'line-7', 'line-15b3b8a93259'],
  ),
  JourneyLineOption(
    key: '8',
    label: '8호선',
    aliases: ['8', 'line-8', 'line-2b2d9eaa53d0'],
  ),
  JourneyLineOption(
    key: '9',
    label: '9호선',
    aliases: ['9', 'line-9', 'line-f0e747248a31'],
  ),
  JourneyLineOption(
    key: 'suin-bundang',
    label: '수인분당선',
    aliases: [
      'suin-bundang',
      'suinbundang',
      'line-558d0bd8312d',
      'line-suin-bundang',
    ],
  ),
  JourneyLineOption(
    key: 'gyeongui-jungang',
    label: '경의중앙선',
    aliases: [
      'gyeongui-jungang',
      'gyeongui',
      'gyeonguijungang',
      'line-6e39be0cb6e2',
      'line-gyeongui-jungang',
    ],
  ),
  JourneyLineOption(
    key: 'gyeongchun',
    label: '경춘선',
    aliases: ['gyeongchun', '경춘', 'line-54a7b980b7c3', 'line-gyeongchun'],
  ),
  JourneyLineOption(
    key: 'airport',
    label: '공항철도',
    aliases: ['airport', 'arex', '공항', 'line-e9e9a5b520a4', 'line-airport'],
  ),
  JourneyLineOption(
    key: 'gyeonggang',
    label: '경강선',
    aliases: ['gyeonggang', '경강', 'line-e4939a4b4713', 'line-gyeonggang'],
  ),
  JourneyLineOption(
    key: 'seohae',
    label: '서해선',
    aliases: ['seohae', 'line-051552e50435', 'line-seohae'],
  ),
  JourneyLineOption(
    key: 'shinbundang',
    label: '신분당선',
    aliases: ['shinbundang', 'line-shinbundang'],
  ),
  JourneyLineOption(
    key: 'sillim',
    label: '신림선',
    aliases: ['sillim', 'line-aefa08ccc0a9', 'line-sillim'],
  ),
  JourneyLineOption(
    key: 'ui-sinseol',
    label: '우이신설선',
    aliases: [
      'ui-sinseol',
      'ui',
      'ui-sinseol',
      'line-30886152e4f8',
      'line-ui-sinseol',
    ],
  ),
  JourneyLineOption(
    key: 'everline',
    label: '에버라인',
    aliases: ['everline', 'line-828f04afc588', 'line-everline'],
  ),
  JourneyLineOption(
    key: 'gimpo-gold',
    label: '김포골드라인',
    aliases: ['gimpo-gold', 'gimpo', 'line-5500c1600f71'],
  ),
  JourneyLineOption(
    key: 'gtxa',
    label: 'GTX-A',
    aliases: ['gtxa', 'gtx-a', 'gtx', 'line-8604048b6430'],
  ),
  JourneyLineOption(
    key: 'uijeongbu',
    label: '의정부경전철',
    aliases: ['uijeongbu', '의정부', 'line-62096860ab09'],
  ),
];

/// 노선 ID/슬러그를 카탈로그의 표준 키로 바꾼다. 모르는 값은 정규화된 원문을 쓴다.
String journeyLineCanonicalKey(String lineId) {
  final trimmed = lineId.trim().toLowerCase();
  if (trimmed.isEmpty) {
    return '';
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
  return trimmed;
}

String? journeyLineLabelForKey(String key) {
  for (final option in journeyLineOptions) {
    if (option.key == key) {
      return option.label;
    }
  }
  return null;
}
