import 'l10n.dart';

/// 데이터의 권역명(`수도권`, `부산권` 등)을 현재 앱 언어 표시명으로 바꾼다.
///
/// 권역 필터·저장 키는 원본 지역명을 그대로 쓰고, 화면에 보이는 라벨에만
/// 이 함수를 적용한다.
String localizedRegionName(AppLocalizations l10n, String region) {
  final normalized = switch (region.trim()) {
    '부산권' => '부산',
    '광주권' => '광주',
    '대구권' => '대구',
    '대전권' => '대전',
    final value => value,
  };
  return switch (normalized) {
    '수도권' => l10n.regionNameCapital,
    '부산' => l10n.regionNameBusan,
    '대구' => l10n.regionNameDaegu,
    '광주' => l10n.regionNameGwangju,
    '대전' => l10n.regionNameDaejeon,
    _ => normalized,
  };
}
