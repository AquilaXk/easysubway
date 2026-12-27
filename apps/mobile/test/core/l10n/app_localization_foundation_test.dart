import 'package:easysubway_mobile/core/l10n/app_localization_foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AppLocalePolicy 시스템 로케일 해석 및 결정론적 폴백', () {
    test('지원 로케일은 ko·en·ja·zh 네 가지이며 순서가 고정된다', () {
      expect(AppLocalePolicy.supportedLocales, const [
        Locale('ko'),
        Locale('en'),
        Locale('ja'),
        Locale('zh'),
      ]);
      expect(SupportedAppLocale.ko.locale, const Locale('ko'));
      expect(SupportedAppLocale.en.locale, const Locale('en'));
      expect(SupportedAppLocale.ja.locale, const Locale('ja'));
      expect(SupportedAppLocale.zh.locale, const Locale('zh'));
      expect(SupportedAppLocale.ko.isKorean, isTrue);
      expect(SupportedAppLocale.en.isEnglish, isTrue);
      expect(SupportedAppLocale.ja.isJapanese, isTrue);
      expect(SupportedAppLocale.zh.isChinese, isTrue);
    });

    test('시스템 로케일 목록에서 첫 번째로 일치하는 지원 언어를 선택한다', () {
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale('en', 'US'),
          Locale('ko', 'KR'),
        ]),
        SupportedAppLocale.en,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale('ko', 'KR'),
          Locale('en', 'US'),
        ]),
        SupportedAppLocale.ko,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [Locale('ja', 'JP')]),
        SupportedAppLocale.ja,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [Locale('zh', 'CN')]),
        SupportedAppLocale.zh,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
        ]),
        SupportedAppLocale.zh,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale('fr', 'FR'),
          Locale('ja', 'JP'),
          Locale('ko', 'KR'),
        ]),
        SupportedAppLocale.ja,
      );
    });

    test('단일 Locale 해석과 null 폴백이 결정론적으로 동작한다', () {
      expect(AppLocalePolicy.resolveLocale(null), SupportedAppLocale.ko);
      expect(
        AppLocalePolicy.resolveLocale(const Locale('ja', 'JP')),
        SupportedAppLocale.ja,
      );
      expect(
        AppLocalePolicy.resolveLocale(const Locale('zh', 'TW')),
        SupportedAppLocale.ko,
      );
    });

    test('미지원·번체 중국어 로케일만 있으면 한국어로 폴백한다', () {
      expect(AppLocalePolicy.resolveSystemLocales(null), SupportedAppLocale.ko);
      expect(
        AppLocalePolicy.resolveSystemLocales(const []),
        SupportedAppLocale.ko,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale('zh', 'TW'),
          Locale('zh', 'HK'),
          Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
          Locale('fr', 'FR'),
        ]),
        SupportedAppLocale.ko,
      );
      expect(
        AppLocalePolicy.resolveSystemLocales(const [
          Locale('zh', 'TW'),
          Locale('ja', 'JP'),
        ]),
        SupportedAppLocale.ja,
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(const [
          Locale('es', 'ES'),
          Locale('en', 'CA'),
        ], AppLocalePolicy.supportedLocales),
        const Locale('en'),
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(const [
          Locale('ko', 'KR'),
        ], AppLocalePolicy.supportedLocales),
        const Locale('ko'),
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(
          const [Locale('ko')],
          const [Locale('ko', 'KR'), Locale('en')],
        ),
        const Locale('ko', 'KR'),
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(
          const [Locale('fr', 'FR')],
          const [Locale('en'), Locale('ja')],
        ),
        const Locale('en'),
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(const [
          Locale('ko', 'KR'),
        ], const []),
        const Locale('ko'),
      );
      expect(
        AppLocalePolicy.localeListResolutionCallback(
          List<Locale>.filled(
            AppLocalePolicy.maxLocaleCandidates + 1,
            const Locale('ko', 'KR'),
          ),
          AppLocalePolicy.supportedLocales,
        ),
        const Locale('ko'),
      );
    });

    test('로케일 후보 목록이 상한(64개)을 초과하면 Fail-Closed로 거부한다', () {
      final oversized = List<Locale>.filled(
        AppLocalePolicy.maxLocaleCandidates + 1,
        const Locale('en'),
      );
      expect(
        () => AppLocalePolicy.resolveSystemLocales(oversized),
        throwsArgumentError,
      );
    });
  });
}
