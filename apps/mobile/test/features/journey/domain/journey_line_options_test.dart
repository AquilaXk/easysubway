import 'package:easysubway_mobile/features/journey/domain/journey_line_options.dart';
import 'package:easysubway_mobile/features/journey/presentation/result/journey_result_view_model.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('활성 토폴로지 22개 노선과 주요 별칭을 표준 키로 정규화한다', () {
    expect(journeyLineOptions, hasLength(22));
    expect(
      journeyLineOptions.map((option) => option.key).toSet(),
      hasLength(22),
    );

    for (final option in journeyLineOptions) {
      expect(
        journeyLineCanonicalKey(option.key),
        option.key,
        reason: 'key ${option.key}',
      );
      for (final alias in option.aliases) {
        expect(
          journeyLineCanonicalKey(alias),
          option.key,
          reason: 'alias $alias',
        );
      }
    }

    const topologyHashAliases = <String, String>{
      'line-472a81add377': '1',
      'seoul-2': '2',
      'line-41a8c75ec9d8': '3',
      'seoul-4': '4',
      'line-80fc4d5350d4': '5',
      'line-3f41718e0833': '6',
      'line-15b3b8a93259': '7',
      'line-2b2d9eaa53d0': '8',
      'line-f0e747248a31': '9',
      'line-558d0bd8312d': 'suin-bundang',
      'line-6e39be0cb6e2': 'gyeongui-jungang',
      'line-54a7b980b7c3': 'gyeongchun',
      'line-e9e9a5b520a4': 'airport',
      'line-e4939a4b4713': 'gyeonggang',
      'line-051552e50435': 'seohae',
      'shinbundang': 'shinbundang',
      'line-aefa08ccc0a9': 'sillim',
      'line-30886152e4f8': 'ui-sinseol',
      'line-828f04afc588': 'everline',
      'line-5500c1600f71': 'gimpo-gold',
      'line-8604048b6430': 'gtxa',
      'line-62096860ab09': 'uijeongbu',
    };
    expect(topologyHashAliases, hasLength(22));
    for (final entry in topologyHashAliases.entries) {
      expect(journeyLineCanonicalKey(entry.key), entry.value);
    }

    for (final slug in const [
      'line1',
      'line2',
      'line3',
      'line4',
      'line5',
      'line6',
      'line7',
      'line8',
      'line9',
      'suinbundang',
      'gyeongui',
      'gyeongchun',
      'airport',
      'gyeonggang',
      'seohae',
      'shinbundang',
      'sillim',
      'ui',
      'everline',
      'gimpo',
      'gtxa',
      'uijeongbu',
    ]) {
      expect(journeyLineCanonicalKey(slug), isNotNull, reason: slug);
    }
  });

  test('카탈로그 밖 lineId는 null로 반환해 조용히 원문 매칭하지 않는다', () {
    expect(journeyLineCanonicalKey('line-98718184f016'), isNull);
    expect(journeyLineCanonicalKey('line-42b5805f3b5a'), isNull);
    expect(journeyLineCanonicalKey('unknown-line'), isNull);
    expect(journeyLineCanonicalKey('   '), isNull);
    expect(journeyLineCanonicalKey('01'), '1');
    expect(journeyLineCanonicalKey('99'), isNull);
    expect(
      const UnmappedJourneyLineId('line-98718184f016').toString(),
      'UnmappedJourneyLineId(line-98718184f016)',
    );
  });

  test('급행 옵션은 급행 leg에만 적용되고 일반 노선 선택은 급행도 제외한다', () {
    expect(journeyExpressLineOptions.map((option) => option.key), [
      '1-express',
      '9-express',
    ]);
    expect(journeyLineLabelForKey('1-express'), '1호선 급행');
    expect(journeyLineLabelForKey('9-express'), '9호선 급행');

    expect(
      journeyLineIsExcluded(
        canonicalKey: '1',
        isExpress: true,
        excludedLineIds: const {'1-express'},
      ),
      isTrue,
    );
    expect(
      journeyLineIsExcluded(
        canonicalKey: '1',
        isExpress: false,
        excludedLineIds: const {'1-express'},
      ),
      isFalse,
    );
    expect(
      journeyLineIsExcluded(
        canonicalKey: '1',
        isExpress: true,
        excludedLineIds: const {'1'},
      ),
      isTrue,
    );
    expect(
      journeyLineIsExcluded(
        canonicalKey: '2',
        isExpress: true,
        excludedLineIds: const {'1-express'},
      ),
      isFalse,
    );
    expect(
      journeyLineIsExcluded(
        canonicalKey: '9',
        isExpress: true,
        excludedLineIds: const {'9-express'},
      ),
      isTrue,
    );
  });

  test('journeyWireExcludeLines는 표준 키를 서버 번들 lineId로 변환하고 급행 전용 키는 제외한다', () {
    expect(journeyWireExcludeLines(const {'gtxa', 'shinbundang', 'airport'}), [
      'line-8604048b6430',
      'line-e9e9a5b520a4',
      'shinbundang',
    ]);
    expect(journeyWireExcludeLines(const {'1-express', '9-express'}), isEmpty);
    expect(journeyWireExcludeLines(const {'gtxa', 'line-8604048b6430', '  '}), [
      'line-8604048b6430',
    ]);
    expect(journeyWireExcludeLines(const {'line-custom'}), ['line-custom']);
  });

  test('모든 제외 노선 옵션과 journeyLineName이 en/ja/zh 로케일로 현지화된다', () {
    final en = lookupAppLocalizations(const Locale('en'));
    final ja = lookupAppLocalizations(const Locale('ja'));
    final zh = lookupAppLocalizations(const Locale('zh'));

    expect(journeyLineLabelForKey('1-express', l10n: en), 'Line 1 Express');
    expect(journeyLineLabelForKey('9-express', l10n: en), 'Line 9 Express');
    expect(journeyLineLabelForKey('1-express', l10n: ja), '1号線 急行');
    expect(journeyLineLabelForKey('9-express', l10n: zh), '9号线 急行');

    expect(
      journeyLineLabelForKey('gyeongui-jungang', l10n: en),
      'Gyeongui–Jungang Line',
    );
    expect(journeyLineLabelForKey('airport', l10n: en), 'Airport Railroad');
    expect(journeyLineLabelForKey('shinbundang', l10n: en), 'Shinbundang Line');
    expect(journeyLineLabelForKey('airport', l10n: ja), '空港鉄道');
    expect(journeyLineLabelForKey('airport', l10n: zh), '机场铁路');

    expect(journeyLineName('shinbundang', l10n: en), 'Shinbundang Line');
    expect(journeyLineName('line-e9e9a5b520a4', l10n: en), 'Airport Railroad');
    expect(journeyLineName('line-472a81add377', l10n: en), 'Line 1');
    expect(journeyLineName('line-8604048b6430', l10n: en), 'GTX-A');

    // 비한국어 로케일에서 한국어 문자가 남는 옵션이 없다.
    final hangul = RegExp(r'[\uAC00-\uD7A3]');
    for (final l10n in [en, ja, zh]) {
      for (final option in [
        ...journeyExpressLineOptions,
        ...journeyLineOptions,
      ]) {
        final localized = option.displayLabelOf(l10n);
        expect(
          hangul.hasMatch(localized),
          isFalse,
          reason: '${l10n.localeName} ${option.key} -> $localized',
        );
      }
    }
  });
}
