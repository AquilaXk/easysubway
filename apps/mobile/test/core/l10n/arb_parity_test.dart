import 'dart:convert';
import 'dart:io';

import 'package:easysubway_mobile/generated/l10n/app_localizations_en.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations_ja.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations_ko.dart';
import 'package:easysubway_mobile/generated/l10n/app_localizations_zh.dart';
import 'package:flutter_test/flutter_test.dart';

const _locales = ['ko', 'en', 'ja', 'zh'];

Map<String, Object?> _readArb(String locale) {
  final file = File('lib/l10n/app_$locale.arb');
  if (!file.existsSync()) {
    throw StateError('${file.path} missing');
  }
  return jsonDecode(file.readAsStringSync()) as Map<String, Object?>;
}

Set<String> _messageKeys(Map<String, Object?> arb) =>
    arb.keys.where((key) => !key.startsWith('@')).toSet();

Set<String> _placeholdersIn(String value) => RegExp(
  r'\{([a-zA-Z0-9_]+)\}',
).allMatches(value).map((match) => match.group(1)!).toSet();

void main() {
  group('ARB 4개 언어 패리티', () {
    late final Map<String, Map<String, Object?>> arbs;

    setUpAll(() {
      arbs = {for (final locale in _locales) locale: _readArb(locale)};
    });

    test('ko 템플릿과 en·ja·zh 키 집합이 완전히 일치한다', () {
      final templateKeys = _messageKeys(arbs['ko']!);
      expect(templateKeys, isNotEmpty);
      for (final locale in const ['en', 'ja', 'zh']) {
        final keys = _messageKeys(arbs[locale]!);
        expect(
          keys.difference(templateKeys),
          isEmpty,
          reason: '$locale has keys missing from ko template',
        );
        expect(
          templateKeys.difference(keys),
          isEmpty,
          reason: '$locale is missing template keys',
        );
      }
    });

    test('모든 값이 비어 있지 않고 로케일별 플레이스홀더 집합이 같다', () {
      for (final locale in _locales) {
        final arb = arbs[locale]!;
        for (final entry in arb.entries) {
          if (entry.key.startsWith('@')) continue;
          expect(
            entry.value,
            isA<String>(),
            reason: '$locale ${entry.key} must be a string',
          );
          expect(
            (entry.value as String).trim(),
            isNotEmpty,
            reason: '$locale ${entry.key} is empty',
          );
        }
      }
      for (final key in _messageKeys(arbs['ko']!)) {
        final expected = _placeholdersIn(arbs['ko']![key] as String);
        for (final locale in const ['en', 'ja', 'zh']) {
          expect(
            _placeholdersIn(arbs[locale]![key] as String),
            expected,
            reason: '$locale $key placeholder mismatch',
          );
        }
        final metadata = arbs['ko']!['@$key'];
        if (metadata is Map<String, Object?>) {
          final declared = (metadata['placeholders'] as Map?)?.keys
              .cast<String>()
              .toSet();
          if (declared != null) {
            expect(
              expected,
              declared,
              reason: '$key placeholders metadata mismatch',
            );
          }
        }
      }
      expect(arbs['ko']!['@@locale'], 'ko');
      expect(arbs['en']!['@@locale'], 'en');
      expect(arbs['ja']!['@@locale'], 'ja');
      expect(arbs['zh']!['@@locale'], 'zh');
    });

    test('지원 언어 이름은 각 언어에서 자국어 표기를 유지한다', () {
      for (final locale in _locales) {
        final arb = arbs[locale]!;
        expect(arb['languageNativeKorean'], '한국어');
        expect(arb['languageNativeEnglish'], 'English');
        expect(arb['languageNativeJapanese'], '日本語');
        expect(arb['languageNativeChineseSimplified'], '中文 (简体)');
      }
    });

    test('홍보·보장성 금지 문구가 번역에 들어가지 않는다', () {
      const banned = ['100%', '완벽', '모든 역', '항상', '보장', 'perfect', 'always'];
      for (final locale in _locales) {
        for (final entry in arbs[locale]!.entries) {
          if (entry.key.startsWith('@')) continue;
          final value = (entry.value as String).toLowerCase();
          for (final term in banned) {
            expect(
              value,
              isNot(contains(term.toLowerCase())),
              reason: '$locale ${entry.key} contains banned claim "$term"',
            );
          }
        }
      }
    });
    test('수량 키는 영어 단복수 ICU plural과 한국어·일본어·중국어 일관성을 지킨다', () {
      final en = AppLocalizationsEn();
      final ko = AppLocalizationsKo();
      final ja = AppLocalizationsJa();
      final zh = AppLocalizationsZh();

      expect(en.searchResultCount(1), '1 search result');
      expect(en.searchResultCount(3), '3 search results');
      expect(ko.searchResultCount(1), '검색 결과 1개');
      expect(ja.searchResultCount(1), '検索結果1件');
      expect(zh.searchResultCount(1), '1个搜索结果');

      expect(en.journeyFoundCount(1), 'Found 1 route.');
      expect(en.journeyFoundCount(2), 'Found 2 routes.');
      expect(ko.journeyFoundCount(1), '경로 1개를 찾았어요.');

      expect(en.journeyTransferCount(1), '1 transfer');
      expect(en.journeyTransferCount(2), '2 transfers');
      expect(ko.journeyTransferCount(1), '환승 1회');

      expect(en.journeyStopCount(1), '1 stop');
      expect(en.journeyStopCount(5), '5 stops');
      expect(ko.journeyStopCount(1), '1개 역 이동');

      expect(en.journeyStopCountWithMinutes(1, 3), '1 stop · 3 min');
      expect(en.journeyStopCountWithMinutes(4, 10), '4 stops · 10 min');
      expect(ko.journeyStopCountWithMinutes(1, 3), '1개 역 이동 · 3분');

      expect(en.stationVerifiedDaysAgo(1), '1 day ago');
      expect(en.stationVerifiedDaysAgo(4), '4 days ago');
      expect(ko.stationVerifiedDaysAgo(1), '1일 전');

      expect(en.stationVerifiedWeeksAgo(1), '1 week ago');
      expect(en.stationVerifiedWeeksAgo(2), '2 weeks ago');
      expect(ko.stationVerifiedWeeksAgo(1), '1주 전');

      expect(en.trainSearchArrivalDaysLater(1, '00:15'), '1 day later 00:15');
      expect(en.trainSearchArrivalDaysLater(2, '00:15'), '2 days later 00:15');
      expect(ko.trainSearchArrivalDaysLater(1, '00:15'), '1일 후 00:15');

      expect(en.trainSearchTrainCount(1), '1 train');
      expect(en.trainSearchTrainCount(6), '6 trains');
      expect(ko.trainSearchTrainCount(1), '1편');
    });
  });
}
