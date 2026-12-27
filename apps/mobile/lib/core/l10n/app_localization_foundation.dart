import 'package:flutter/material.dart';

/// 앱이 지원하는 표시 언어 로케일(`ko`, `en`, `ja`, `zh`).
enum SupportedAppLocale {
  ko(Locale('ko'), 'ko', '한국어', 'Korean'),
  en(Locale('en'), 'en', 'English', 'English'),
  ja(Locale('ja'), 'ja', '日本語', 'Japanese'),
  zh(Locale('zh'), 'zh', '中文 (简体)', 'Chinese (Simplified)');

  const SupportedAppLocale(
    this.locale,
    this.languageCode,
    this.nativeName,
    this.englishName,
  );

  final Locale locale;
  final String languageCode;

  /// 언어 선택 목록처럼 언어를 그 언어로 표기해야 하는 곳에 쓰는 자국어 이름.
  final String nativeName;

  /// 시맨틱·진단용 영문 이름.
  final String englishName;

  bool get isKorean => this == SupportedAppLocale.ko;
  bool get isEnglish => this == SupportedAppLocale.en;
  bool get isJapanese => this == SupportedAppLocale.ja;
  bool get isChinese => this == SupportedAppLocale.zh;
}

/// 시스템 로케일 목록을 받아 지원 로케일(`ko`, `en`, `ja`, `zh`)을 선택하고
/// 나머지 언어는 제품 정책에 따라 `ko`로 결정론적으로 폴백하는 해석기.
///
/// 중국어는 초기 범위에 간체(`zh`)만 포함한다. 번체 로케일(`zh-Hant`,
/// `zh-TW`/`zh-HK`/`zh-MO`)은 지원하지 않는 것으로 보고 다음 후보나 `ko`로
/// 폴백한다(초기 간체·번체 지원 범위는 QA 미결정 항목).
abstract final class AppLocalePolicy {
  /// 비정상 대량 로케일 목록을 차단하기 위한 후보 수 상한.
  static const int maxLocaleCandidates = 64;

  static const SupportedAppLocale defaultFallbackLocale = SupportedAppLocale.ko;

  static const List<Locale> supportedLocales = <Locale>[
    Locale('ko'),
    Locale('en'),
    Locale('ja'),
    Locale('zh'),
  ];

  /// 기기 시스템 로케일 목록을 순서대로 순회해 첫 번째로 일치하는
  /// `ko`·`en`·`ja`·간체 `zh` 중 하나를 선택한다.
  /// 목록이 비어 있거나 일치하는 언어가 없으면 [defaultFallbackLocale](`ko`)을 반환한다.
  static SupportedAppLocale resolveSystemLocales(List<Locale>? systemLocales) {
    if (systemLocales == null || systemLocales.isEmpty) {
      return defaultFallbackLocale;
    }
    if (systemLocales.length > maxLocaleCandidates) {
      throw ArgumentError.value(
        systemLocales.length,
        'systemLocales',
        'Locale candidate list exceeds budget of $maxLocaleCandidates.',
      );
    }
    for (var i = 0; i < systemLocales.length; i++) {
      final candidate = systemLocales[i];
      final code = candidate.languageCode.toLowerCase();
      final resolved = switch (code) {
        'ko' => SupportedAppLocale.ko,
        'en' => SupportedAppLocale.en,
        'ja' => SupportedAppLocale.ja,
        'zh' => _isTraditionalChinese(candidate) ? null : SupportedAppLocale.zh,
        _ => null,
      };
      if (resolved != null) {
        return resolved;
      }
    }
    return defaultFallbackLocale;
  }

  static bool _isTraditionalChinese(Locale locale) {
    final script = locale.scriptCode?.toLowerCase();
    if (script == 'hant') {
      return true;
    }
    final country = locale.countryCode?.toUpperCase();
    return country == 'TW' || country == 'HK' || country == 'MO';
  }

  /// 단일 [Locale]을 해석한다.
  static SupportedAppLocale resolveLocale(Locale? locale) {
    if (locale == null) {
      return defaultFallbackLocale;
    }
    return resolveSystemLocales(<Locale>[locale]);
  }

  /// `MaterialApp.localeListResolutionCallback`에 직접 연결할 수 있는 콜백.
  static Locale localeListResolutionCallback(
    List<Locale>? locales,
    Iterable<Locale> supportedLocales,
  ) {
    final boundedLocales =
        locales != null && locales.length > maxLocaleCandidates
        ? locales.sublist(0, maxLocaleCandidates)
        : locales;
    final resolved = resolveSystemLocales(boundedLocales).locale;
    for (final supported in supportedLocales) {
      if (supported.languageCode.toLowerCase() == resolved.languageCode) {
        return supported;
      }
    }
    if (supportedLocales.isNotEmpty) {
      return supportedLocales.first;
    }
    return resolved;
  }
}
