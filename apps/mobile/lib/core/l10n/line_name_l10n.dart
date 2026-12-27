import 'l10n.dart';

/// 공식 일본어·중국어(간체) 노선명 사전 항목.
///
/// 데이터팩 `lines.name_ja`/`name_zh_hans` 열이 비어 있거나 구버전(v19) 팩을
/// 열었을 때 폴백으로 사용한다. `tools/datapack/lib/line-i18n-names.mjs`와
/// 동일한 전국 36개 활성 노선 공식 명칭을 유지한다.
class OfficialLineI18nNames {
  const OfficialLineI18nNames({required this.nameJa, required this.nameZhHans});

  final String nameJa;
  final String nameZhHans;
}

/// 전국 36개 활성 노선의 공식 일본어·중국어(간체) 명칭 표.
const Map<String, OfficialLineI18nNames>
officialLineI18nNamesById = <String, OfficialLineI18nNames>{
  'line-472a81add377': OfficialLineI18nNames(
    nameJa: '首都圏電鉄1号線',
    nameZhHans: '首都圈电铁1号线',
  ),
  'seoul-2': OfficialLineI18nNames(nameJa: 'ソウル地下鉄2号線', nameZhHans: '首尔地铁2号线'),
  'line-41a8c75ec9d8': OfficialLineI18nNames(
    nameJa: '首都圏電鉄3号線',
    nameZhHans: '首都圈电铁3号线',
  ),
  'seoul-4': OfficialLineI18nNames(nameJa: '首都圏電鉄4号線', nameZhHans: '首都圈电铁4号线'),
  'line-80fc4d5350d4': OfficialLineI18nNames(
    nameJa: '首都圏電鉄5号線',
    nameZhHans: '首都圈电铁5号线',
  ),
  'line-3f41718e0833': OfficialLineI18nNames(
    nameJa: 'ソウル地下鉄6号線',
    nameZhHans: '首尔地铁6号线',
  ),
  'line-15b3b8a93259': OfficialLineI18nNames(
    nameJa: 'ソウル地下鉄7号線',
    nameZhHans: '首尔地铁7号线',
  ),
  'line-2b2d9eaa53d0': OfficialLineI18nNames(
    nameJa: '首都圏電鉄8号線',
    nameZhHans: '首都圈电铁8号线',
  ),
  'line-f0e747248a31': OfficialLineI18nNames(
    nameJa: 'ソウル地下鉄9号線',
    nameZhHans: '首尔地铁9号线',
  ),
  'shinbundang': OfficialLineI18nNames(nameJa: '新盆唐線', nameZhHans: '新盆唐线'),
  'line-30886152e4f8': OfficialLineI18nNames(
    nameJa: '牛耳新設線',
    nameZhHans: '牛耳新设线',
  ),
  'line-aefa08ccc0a9': OfficialLineI18nNames(nameJa: '新林線', nameZhHans: '新林线'),
  'line-828f04afc588': OfficialLineI18nNames(
    nameJa: '龍仁軽電鉄',
    nameZhHans: '龙仁轻电铁',
  ),
  'line-62096860ab09': OfficialLineI18nNames(
    nameJa: '議政府軽電鉄',
    nameZhHans: '议政府轻电铁',
  ),
  'line-5500c1600f71': OfficialLineI18nNames(
    nameJa: '金浦ゴールドライン',
    nameZhHans: '金浦黄金线',
  ),
  'line-8604048b6430': OfficialLineI18nNames(
    nameJa: 'GTX-A線',
    nameZhHans: 'GTX-A线',
  ),
  'line-e9e9a5b520a4': OfficialLineI18nNames(
    nameJa: '空港鉄道',
    nameZhHans: '机场铁路',
  ),
  'line-558d0bd8312d': OfficialLineI18nNames(
    nameJa: '水仁・盆唐線',
    nameZhHans: '水仁·盆唐线',
  ),
  'line-6e39be0cb6e2': OfficialLineI18nNames(
    nameJa: '京義・中央線',
    nameZhHans: '京义·中央线',
  ),
  'line-54a7b980b7c3': OfficialLineI18nNames(nameJa: '京春線', nameZhHans: '京春线'),
  'line-e4939a4b4713': OfficialLineI18nNames(nameJa: '京江線', nameZhHans: '京江线'),
  'line-051552e50435': OfficialLineI18nNames(nameJa: '西海線', nameZhHans: '西海线'),
  'line-98718184f016': OfficialLineI18nNames(
    nameJa: '仁川都市鉄道1号線',
    nameZhHans: '仁川地铁1号线',
  ),
  'line-42b5805f3b5a': OfficialLineI18nNames(
    nameJa: '仁川都市鉄道2号線',
    nameZhHans: '仁川地铁2号线',
  ),
  'line-ab1a041f6266': OfficialLineI18nNames(
    nameJa: '釜山都市鉄道1号線',
    nameZhHans: '釜山地铁1号线',
  ),
  'line-eb7b47920390': OfficialLineI18nNames(
    nameJa: '釜山都市鉄道2号線',
    nameZhHans: '釜山地铁2号线',
  ),
  'line-d74614a04530': OfficialLineI18nNames(
    nameJa: '釜山都市鉄道3号線',
    nameZhHans: '釜山地铁3号线',
  ),
  'line-d812a5bc1e5f': OfficialLineI18nNames(
    nameJa: '釜山都市鉄道4号線',
    nameZhHans: '釜山地铁4号线',
  ),
  'line-e4cce88f0d7f': OfficialLineI18nNames(
    nameJa: '釜山-金海軽電鉄',
    nameZhHans: '釜山-金海轻电铁',
  ),
  'line-f52eb59d8497': OfficialLineI18nNames(nameJa: '東海線', nameZhHans: '东海线'),
  'line-5b8d9b05e7e6': OfficialLineI18nNames(
    nameJa: '大邱都市鉄道1号線',
    nameZhHans: '大邱地铁1号线',
  ),
  'line-e2938a4cc492': OfficialLineI18nNames(
    nameJa: '大邱都市鉄道2号線',
    nameZhHans: '大邱地铁2号线',
  ),
  'line-0ffaa95b1b5d': OfficialLineI18nNames(
    nameJa: '大邱都市鉄道3号線',
    nameZhHans: '大邱地铁3号线',
  ),
  'line-8f7ed01f290a': OfficialLineI18nNames(nameJa: '大慶線', nameZhHans: '大庆线'),
  'line-7051a9c2525c': OfficialLineI18nNames(
    nameJa: '大田都市鉄道1号線',
    nameZhHans: '大田地铁1号线',
  ),
  'line-e57a361e8892': OfficialLineI18nNames(
    nameJa: '光州都市鉄道1号線',
    nameZhHans: '光州地铁1号线',
  ),
};

const Map<String, String> _lineSlugToCanonicalId = <String, String>{
  '1': 'line-472a81add377',
  '2': 'seoul-2',
  '3': 'line-41a8c75ec9d8',
  '4': 'seoul-4',
  '5': 'line-80fc4d5350d4',
  '6': 'line-3f41718e0833',
  '7': 'line-15b3b8a93259',
  '8': 'line-2b2d9eaa53d0',
  '9': 'line-f0e747248a31',
  'shinbundang': 'shinbundang',
  'shin-bundang': 'shinbundang',
  'ui-sinseol': 'line-30886152e4f8',
  'ui': 'line-30886152e4f8',
  'sillim': 'line-aefa08ccc0a9',
  'everline': 'line-828f04afc588',
  'uijeongbu': 'line-62096860ab09',
  'gimpo-gold': 'line-5500c1600f71',
  'gimpo': 'line-5500c1600f71',
  'gtxa': 'line-8604048b6430',
  'gtx-a': 'line-8604048b6430',
  'airport': 'line-e9e9a5b520a4',
  'arex': 'line-e9e9a5b520a4',
  'suin-bundang': 'line-558d0bd8312d',
  'suinbundang': 'line-558d0bd8312d',
  'gyeongui-jungang': 'line-6e39be0cb6e2',
  'gyeongui': 'line-6e39be0cb6e2',
  'gyeonguijungang': 'line-6e39be0cb6e2',
  'gyeongchun': 'line-54a7b980b7c3',
  'gyeonggang': 'line-e4939a4b4713',
  'seohae': 'line-051552e50435',
};

final _lineSlugPrefixPattern = RegExp(r'^(?:line-|seoul-|korail-)');

/// 카탈로그 노선 ID 또는 Journey V3 슬러그로 공식 일본어·중국어(간체) 명칭을 찾는다.
OfficialLineI18nNames? officialLineI18nNamesForId(String lineId) {
  final trimmed = lineId.trim();
  if (trimmed.isEmpty) {
    return null;
  }
  final direct = officialLineI18nNamesById[trimmed];
  if (direct != null) {
    return direct;
  }
  final normalized = trimmed.toLowerCase();
  final lowerDirect = officialLineI18nNamesById[normalized];
  if (lowerDirect != null) {
    return lowerDirect;
  }
  final stripped = normalized.replaceFirst(_lineSlugPrefixPattern, '');
  final canonicalId = _lineSlugToCanonicalId[stripped];
  return canonicalId == null ? null : officialLineI18nNamesById[canonicalId];
}

/// 일본어(`ja`)·중국어 간체(`zh`) 로케일에서 노선 ID의 공식 명칭을 돌려준다.
///
/// 한국어(`ko`)·영어(`en`)나 미등록 노선 ID는 `null`을 반환해 기존 동작을 유지한다.
String? localizedOfficialLineNameForId(AppLocalizations l10n, String lineId) {
  final entry = officialLineI18nNamesForId(lineId);
  if (entry == null) {
    return null;
  }
  return switch (l10n.localeName) {
    'ja' => entry.nameJa,
    'zh' => entry.nameZhHans,
    _ => null,
  };
}

/// 노선명을 현재 로케일로 고른다.
///
/// 카탈로그 DB의 `name_ja`/`name_zh_hans` 값을 최우선으로 쓰고, 구버전(v19) 팩 등
/// 값이 비어 있을 때만 [lineId] 기반 공식 사전으로 폴백한다. 한국어(`ko`)와
/// 영어(`en`)는 기존 동작을 100% 유지한다.
String resolveLocalizedLineName(
  AppLocalizations l10n,
  String nameKo, {
  String lineId = '',
  String nameEn = '',
  String nameJa = '',
  String nameZhHans = '',
}) {
  final selected = switch (l10n.localeName) {
    'en' => nameEn.trim(),
    'ja' =>
      nameJa.trim().isNotEmpty
          ? nameJa.trim()
          : (officialLineI18nNamesForId(lineId)?.nameJa ?? ''),
    'zh' =>
      nameZhHans.trim().isNotEmpty
          ? nameZhHans.trim()
          : (officialLineI18nNamesForId(lineId)?.nameZhHans ?? ''),
    _ => '',
  };
  return selected.isNotEmpty ? selected : nameKo.trim();
}
