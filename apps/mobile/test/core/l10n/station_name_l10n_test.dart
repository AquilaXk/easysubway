import 'package:easysubway_mobile/core/format/station_name_format.dart';
import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/l10n/station_name_l10n.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final ko = lookupAppLocalizations(const Locale('ko'));
  final en = lookupAppLocalizations(const Locale('en'));
  final ja = lookupAppLocalizations(const Locale('ja'));
  final zh = lookupAppLocalizations(const Locale('zh'));

  test('언어별 데이터팩 역명 필드를 고르고 역 접미사를 맞춘다', () {
    expect(
      localizedStationNameWithSuffix(
        ko,
        '서울',
        nameEn: 'Seoul Station',
        nameJa: 'ソウル駅',
        nameZhHans: '首尔站',
        nameZhHant: '首爾驛',
      ),
      '서울역',
    );
    expect(
      localizedStationNameWithSuffix(
        en,
        '서울',
        nameEn: 'Seoul Station',
        nameJa: 'ソウル駅',
        nameZhHans: '首尔站',
      ),
      'Seoul Station',
    );
    expect(
      localizedStationNameWithSuffix(
        en,
        '강남',
        nameEn: 'Gangnam',
        nameJa: 'カンナム',
        nameZhHans: '江南',
      ),
      'Gangnam Station',
    );
    expect(
      localizedStationNameWithSuffix(en, 'Seoul Station'),
      'Seoul Station',
    );
    expect(
      localizedStationNameWithSuffix(
        ja,
        '강남',
        nameEn: 'Gangnam',
        nameJa: 'カンナム',
        nameZhHans: '江南',
      ),
      'カンナム駅',
    );
    expect(localizedStationNameWithSuffix(ja, '서울', nameJa: 'ソウル駅'), 'ソウル駅');
    expect(
      localizedStationNameWithSuffix(
        zh,
        '강남',
        nameEn: 'Gangnam',
        nameJa: 'カンナム',
        nameZhHans: '江南',
      ),
      '江南站',
    );
    expect(localizedStationNameWithSuffix(zh, '首尔站'), '首尔站');
  });

  test('원천에 없는 언어는 임의 번역 없이 한국어 역명으로 폴백한다', () {
    expect(
      localizedStationNameWithSuffix(
        en,
        '송현',
        nameEn: '',
        nameJa: '',
        nameZhHans: '',
        nameZhHant: '松峴',
      ),
      '송현역',
    );
    expect(
      localizedStationNameWithSuffix(
        ja,
        '송현',
        nameEn: 'Songhyeon',
        nameJa: '',
        nameZhHans: '',
      ),
      '송현역',
    );
    expect(
      localizedStationNameWithSuffix(
        zh,
        '송현',
        nameEn: 'Songhyeon',
        nameJa: '',
        nameZhHans: '',
      ),
      '송현역',
    );
    expect(
      localizedStationNameWithSuffix(ko, '서울', nameEn: 'Seoul Station'),
      '서울역',
    );
    expect(localizedStationNameWithSuffix(en, '상록수역'), '상록수역');
  });

  test('노선명은 데이터팩 name_en이 있을 때만 영어로 표시하고 없으면 한국어로 둔다', () {
    expect(
      localizedLineName(en, '수도권 2호선', nameEn: 'Seoul Subway Line 2'),
      'Seoul Subway Line 2',
    );
    expect(localizedLineName(en, '수도권 2호선', nameEn: ''), '수도권 2호선');
    expect(localizedLineName(ja, '수도권 2호선', nameEn: 'Line 2'), '수도권 2호선');
    expect(localizedLineName(zh, '수도권 2호선', nameEn: 'Line 2'), '수도권 2호선');
    expect(localizedLineName(ko, '수도권 2호선', nameEn: 'Line 2'), '수도권 2호선');
  });

  test('기존 한국어 역명 정규화는 그대로 유지한다', () {
    expect(formatKoreanStationName('서울'), '서울역');
    expect(formatKoreanStationName('서울역'), '서울역');
  });
}
