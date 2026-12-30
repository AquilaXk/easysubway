import 'package:easysubway_mobile/core/l10n/l10n.dart';
import 'package:easysubway_mobile/core/l10n/region_name_l10n.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('권역명을 앱 언어로 번역하고 원본 별칭을 정규화한다', () {
    final expected = <String, Map<String, String>>{
      'ko': {
        '수도권': '수도권',
        '부산': '부산',
        '부산권': '부산',
        '대구권': '대구',
        '광주권': '광주',
        '대전권': '대전',
      },
      'en': {
        '수도권': 'Capital Area',
        '부산': 'Busan',
        '부산권': 'Busan',
        '대구권': 'Daegu',
        '광주권': 'Gwangju',
        '대전권': 'Daejeon',
      },
      'ja': {
        '수도권': '首都圏',
        '부산': '釜山',
        '부산권': '釜山',
        '대구권': '大邱',
        '광주권': '光州',
        '대전권': '大田',
      },
      'zh': {
        '수도권': '首都圈',
        '부산': '釜山',
        '부산권': '釜山',
        '대구권': '大邱',
        '광주권': '光州',
        '대전권': '大田',
      },
    };
    for (final locale in expected.entries) {
      final l10n = lookupAppLocalizations(Locale(locale.key));
      for (final region in locale.value.entries) {
        expect(
          localizedRegionName(l10n, region.key),
          region.value,
          reason: '${locale.key}:${region.key}',
        );
      }
    }
  });

  test('알 수 없는 권역명은 원본을 유지한다', () {
    final en = lookupAppLocalizations(const Locale('en'));
    expect(localizedRegionName(en, '제주'), '제주');
  });
}
